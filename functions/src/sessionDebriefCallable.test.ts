import { beforeEach, describe, expect, it } from 'vitest';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { createSessionDebriefCommands } from './sessionDebriefCallable';

/**
 * In-memory Firestore boundary. Transactions run one at a time against the
 * committed store (Firestore's serializable outcome) and buffer writes until
 * the callback returns. `contendNext` aborts the next attempt after its reads,
 * so the callback runs again exactly as a contended Firestore transaction does.
 */
let store: Map<string, Record<string, unknown>>;
let contendNext = 0;
let queue: Promise<unknown> = Promise.resolve();
const snapshot = (path: string): DocumentSnapshot => {
  const value = store.get(path);
  return { id: path.split('/').at(-1), exists: value !== undefined, data: () => value && structuredClone(value),
    get: (key: string) => value && structuredClone(value[key]) } as unknown as DocumentSnapshot;
};
const db = {
  doc: (path: string) => ({ path }),
  runTransaction: <T>(callback: (tx: unknown) => Promise<T>): Promise<T> => {
    const run = async (): Promise<T> => {
      for (;;) {
        const writes = new Map<string, Record<string, unknown> | null>();
        const tx = {
          get: async ({ path }: { path: string }) => snapshot(path),
          update: ({ path }: { path: string }, patch: Record<string, unknown>) => {
            writes.set(path, { ...(writes.get(path) ?? store.get(path)), ...patch });
          },
          create: ({ path }: { path: string }, value: Record<string, unknown>) => {
            if (store.has(path) || writes.has(path)) throw new Error(`already exists: ${path}`);
            writes.set(path, value);
          },
        };
        const result = await callback(tx);
        if (contendNext > 0) { contendNext -= 1; continue; }
        for (const [path, value] of writes) if (value) store.set(path, value);
        return result;
      }
    };
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  },
} as unknown as Firestore;

const liveInstances = new Set(['u1:bridge', 'u2:cic']);
const commands = createSessionDebriefCommands({
  db,
  isLiveGmInstance: (instance, player, uid) => instance.exists && player.exists &&
    player.get('role') === 'gm' && liveInstances.has(`${uid}:${instance.id}`),
});
const call = (data: unknown, uid: string | null = 'u1') => ({ data, ...(uid ? { auth: { uid } } : {}) });
const failure = {
  type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 5,
  navigationRevision: 9, occurredAt: '2026-10-05T12:00:00.000Z',
};
const survivorOutcome = {
  type: 'survivor-outcome', cycle: 5, occurredAt: '2026-10-05T12:00:00.000Z',
  fleetShipPopulation: 100, survivingShipPopulation: 100, evacuatedPopulation: 0,
  escapePodCapacity: 0, lostPopulation: 0, smallVesselPopulation: 0,
  admittedVesselPopulation: 0, finalSurvivors: 100,
  survivingShipIds: ['aegis'], lostOrDestroyedShipIds: [],
};

beforeEach(() => {
  contendNext = 0;
  store = new Map(Object.entries({
    'sessions/s1': { phase: 'failure', activeVesselIds: ['aegis'], gameOutcome: failure, survivorOutcome },
    'sessions/s1/players/u1': { role: 'gm', connected: true },
    'sessions/s1/players/u2': { role: 'gm', connected: true },
    'sessions/s1/players/crew': { role: 'player', connected: true },
    'sessions/s1/gmInstances/bridge': { uid: 'u1' },
    'sessions/s1/gmInstances/cic': { uid: 'u2' },
  }));
});

describe('E1.2 enter debrief once under competing requests', () => {
  it('freezes an authoritative failure into one immutable debrief and replays the original result', async () => {
    const first = await commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'begin-1' }));
    expect(first).toEqual({ phase: 'debrief', committed: true, cycle: 5, result: 'failure' });
    const frozen = store.get('sessions/s1')!;
    expect(frozen.phase).toBe('debrief');
    expect(frozen.debriefSnapshot).toMatchObject({ source: 'failure-review', result: 'failure', cause: 'pursuit-limit',
      cycle: 5, outcome: { cause: 'pursuit-limit', navigationRevision: 9 }, survivorOutcome });

    const replay = await commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'begin-1' }));
    expect(replay).toEqual(first);
    expect(store.get('sessions/s1')!.debriefSnapshot).toEqual(frozen.debriefSnapshot);
  });

  it('commits exactly one debrief when two live GMs race, with one actor-bound receipt each', async () => {
    const [a, b] = await Promise.all([
      commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'race-a' }, 'u1')),
      commands.begin(call({ sessionId: 's1', instanceId: 'cic', requestId: 'race-b' }, 'u2')),
    ]);
    expect([a.committed, b.committed].sort()).toEqual([false, true]);
    expect(a.cycle).toBe(5);
    expect(b.result).toBe('failure');
    const committedAt = (store.get('sessions/s1')!.debriefSnapshot as { committedAt: string }).committedAt;
    expect(store.get('sessions/s1/debriefActions/race-a')).toMatchObject({ actorUid: 'u1', instanceId: 'bridge', action: 'begin' });
    expect(store.get('sessions/s1/debriefActions/race-b')).toMatchObject({ actorUid: 'u2', instanceId: 'cic', action: 'begin' });

    // A late retry of either request returns its own original result and cannot refreeze.
    expect(await commands.begin(call({ sessionId: 's1', instanceId: 'cic', requestId: 'race-b' }, 'u2'))).toEqual(b);
    expect((store.get('sessions/s1')!.debriefSnapshot as { committedAt: string }).committedAt).toBe(committedAt);
  });

  it('does not double-commit when Firestore retries the transaction callback', async () => {
    contendNext = 1;
    const result = await commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'contended' }));
    expect(result).toEqual({ phase: 'debrief', committed: true, cycle: 5, result: 'failure' });
    expect(store.get('sessions/s1')!.phase).toBe('debrief');
  });

  it('denies unsigned, malformed, non-GM, stale-instance and borrowed requests without writes', async () => {
    const before = structuredClone(store.get('sessions/s1'));
    const valid = { sessionId: 's1', instanceId: 'bridge', requestId: 'deny-1' };
    await expect(commands.begin(call(valid, null))).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(commands.begin(call({ ...valid, phase: 'debrief' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(commands.begin(call({ ...valid, requestId: 'a/b' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(commands.begin(call(valid, 'crew'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(commands.begin(call({ ...valid, instanceId: 'cic' }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
    liveInstances.delete('u1:bridge');
    await expect(commands.begin(call(valid, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
    liveInstances.add('u1:bridge');
    expect(store.get('sessions/s1')).toEqual(before);
    expect(store.has('sessions/s1/debriefActions/deny-1')).toBe(false);

    await commands.begin(call(valid, 'u1'));
    await expect(commands.begin(call({ ...valid, instanceId: 'cic' }, 'u2'))).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('refuses to enter debrief before an authoritative failure exists', async () => {
    store.set('sessions/s1', { phase: 'active', activeVesselIds: ['aegis'] });
    await expect(commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'early' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.get('sessions/s1')!.phase).toBe('active');
    store.set('sessions/s1', { phase: 'failure', activeVesselIds: ['aegis'], gameOutcome: { ...failure, cycle: 'five' } });
    await expect(commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'malformed' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.get('sessions/s1')!.phase).toBe('failure');
  });
});

describe('E2.1 close the session authoritatively', () => {
  async function enterDebrief() {
    await commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'begin' }));
    return structuredClone(store.get('sessions/s1')!.debriefSnapshot);
  }

  it('lets a live GM close the committed debrief once and replays the original closure', async () => {
    const frozen = await enterDebrief();
    const closed = await commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-1' }));
    expect(closed).toEqual({ phase: 'closed', committed: true, cycle: 5, result: 'failure' });
    expect(store.get('sessions/s1')).toMatchObject({ phase: 'closed', debriefSnapshot: frozen });
    expect(await commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-1' }))).toEqual(closed);
  });

  it('commits one closure when two live GMs race and keeps the frozen result byte-for-byte', async () => {
    const frozen = await enterDebrief();
    const [a, b] = await Promise.all([
      commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-a' }, 'u1')),
      commands.close(call({ sessionId: 's1', instanceId: 'cic', requestId: 'close-b' }, 'u2')),
    ]);
    expect([a.committed, b.committed].sort()).toEqual([false, true]);
    expect(store.get('sessions/s1')!.debriefSnapshot).toEqual(frozen);
    expect(store.get('sessions/s1/debriefActions/close-a')).toMatchObject({ actorUid: 'u1', action: 'close' });
    expect(store.get('sessions/s1/debriefActions/close-b')).toMatchObject({ actorUid: 'u2', action: 'close' });
  });

  it('refuses closure before a committed debrief and from non-GM or borrowed actors', async () => {
    await expect(commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-early' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.get('sessions/s1')!.phase).toBe('failure');
    await enterDebrief();
    await expect(commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-crew' }, 'crew')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-borrow' }, 'u2')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    // A begin receipt cannot be replayed as a close.
    await expect(commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'begin' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.get('sessions/s1')!.phase).toBe('debrief');
  });

  it('rejects any new debrief entry once closed', async () => {
    await enterDebrief();
    await commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'close-1' }));
    await expect(commands.begin(call({ sessionId: 's1', instanceId: 'cic', requestId: 'late-begin' }, 'u2')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.get('sessions/s1')!.phase).toBe('closed');
  });
});

describe('E1.2 enter debrief once from a committed candidate success', () => {
  const stationEnding = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
    cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z' };

  it('freezes the committed success once under competing GMs and can then close it', async () => {
    store.set('sessions/s1', { phase: 'success', activeVesselIds: ['aegis'], gameOutcome: stationEnding });
    const [a, b] = await Promise.all([
      commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'success-a' }, 'u1')),
      commands.begin(call({ sessionId: 's1', instanceId: 'cic', requestId: 'success-b' }, 'u2')),
    ]);
    expect([a.committed, b.committed].sort()).toEqual([false, true]);
    expect(a).toMatchObject({ phase: 'debrief', cycle: 2, result: 'success' });
    expect(store.get('sessions/s1')).toMatchObject({ phase: 'debrief', debriefSnapshot: {
      source: 'success-review', result: 'success', cause: 'candidate-complete', cycle: 2, outcome: stationEnding } });
    expect(await commands.close(call({ sessionId: 's1', instanceId: 'bridge', requestId: 'success-close' })))
      .toEqual({ phase: 'closed', committed: true, cycle: 2, result: 'success' });
  });

  it('refuses to freeze a success phase whose committed outcome is not a valid candidate success', async () => {
    for (const gameOutcome of [undefined, { ...stationEnding, candidateCode: 'Q' }, { ...stationEnding, result: 'failure' }]) {
      store.set('sessions/s1', { phase: 'success', activeVesselIds: ['aegis'], gameOutcome });
      await expect(commands.begin(call({ sessionId: 's1', instanceId: 'bridge', requestId: `bad-${String(gameOutcome?.candidateCode)}-${String(gameOutcome?.result)}` })))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expect(store.get('sessions/s1')!.phase).toBe('success');
    }
  });
});
