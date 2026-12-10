import { beforeEach, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';
const mock = vi.hoisted(() => {
  class MockTimestamp {
    constructor(private readonly millis = Date.now()) {}
    toDate() { return new Date(this.millis); }
    static now() { return new MockTimestamp(); }
  }
  return {
    get: vi.fn(), set: vi.fn(), update: vi.fn(), post: 'dione-engineer', full: true, currentTurn: 1,
    phase: 'active',
    activeRoleIds: undefined as readonly string[] | undefined,
    seatId: null as string | null,
    pressEnabled: true,
    usedShipIds: [] as readonly string[],
    Timestamp: MockTimestamp,
  };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({ doc: (path: string) => path,
    collection: (path: string) => ({ path, doc: () => `${path}/event`, where: () => ({ path }) }),
    runTransaction: (callback: (tx: unknown) => unknown) => callback({ get: mock.get, set: mock.set, create: mock.set, delete: vi.fn(), update: mock.update }) }),
  FieldValue: { serverTimestamp: () => 'now', arrayUnion: (...values: unknown[]) => values },
  Timestamp: mock.Timestamp,
}));
import { popShipConfetti } from './index';
const data = { sessionId: 's1', shipId: 'dione', roleId: 'dione-captain' };
beforeEach(() => {
  mock.post = 'dione-engineer'; mock.full = true; mock.currentTurn = 1; mock.activeRoleIds = undefined;
  mock.phase = 'active';
  mock.seatId = null;
  mock.pressEnabled = true;
  mock.usedShipIds = [];
  mock.set.mockReset(); mock.update.mockReset();
  mock.get.mockImplementation(async (ref: string | { path: string }) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) return { docs: (mock.full ? ['dione-engineer', 'dione-captain', 'dione-president'] : [mock.post]).map((post, id) => ({ id: String(id), exists: true, get: (key: string) => ({ role: 'player', connected: true, activeConsoleRoleId: post, lastSeenAt: new mock.Timestamp() } as Record<string, unknown>)[key] })) };
    const fields: Record<string, unknown> = path.includes('/players/') ?
      {
        role: 'player', connected: true, activeConsoleRoleId: mock.post,
        assignedRoleId: null, seatId: mock.seatId, lastSeenAt: new mock.Timestamp(),
      } :
      { phase: mock.phase, currentTurn: mock.currentTurn, activeRoleIds: mock.activeRoleIds, pressEnabled: mock.pressEnabled, confettiUsedShipIds: mock.usedShipIds };
    return { exists: !path.includes('/shipConfetti/'), get: (key: string) => fields[key] };
  });
});
it('denies forging a captain console while the full crew is connected', async () => {
  await expect(popShipConfetti.run(callableRequest(data, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('freezes ship confetti during endgame evaluation', async () => {
  mock.phase = 'debrief';
  // #660: a console that may fire it (a short crew's captain relief), since a
  // read-only console is refused for the console before the game's phase.
  mock.full = false;

  await expect(popShipConfetti.run(callableRequest(data, 'u1')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/endgame evaluation/) });
  expect(mock.set).not.toHaveBeenCalled();
});
it('permits captain console relief while short staffed but never from another ship', async () => {
  mock.full = false;
  await expect(popShipConfetti.run(callableRequest(data, 'u1'))).resolves.toBeDefined();
  const eventWrite = mock.set.mock.calls.find(([path]) => String(path).includes('/events/'));
  expect(eventWrite?.[1]).toMatchObject({ type: 'ship-confetti', actorUid: 'u1' });
  mock.post = 'capybara-captain'; mock.set.mockClear();
  await expect(popShipConfetti.run(callableRequest(data, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('revokes a ship dispenser when the operator role is removed from the live roster', async () => {
  mock.full = false;
  mock.activeRoleIds = ['dione-captain'];

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-engineer' }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies a stale personal console role even when it could otherwise cover a short crew', async () => {
  mock.full = false;
  mock.post = 'dione-engineer';
  mock.activeRoleIds = ['dione-captain'];

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-captain' }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('discards an officer approval after that officer changes its active role', async () => {
  mock.post = 'dione-engineer';
  mock.get.mockImplementation(async (ref: string | { path: string }) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) {
      return {
        docs: [
          { id: 'u1', exists: true, get: (key: string) => ({
            role: 'player', connected: true, activeConsoleRoleId: 'dione-president',
            lastSeenAt: new mock.Timestamp(),
          } as Record<string, unknown>)[key] },
          { id: 'u2', exists: true, get: (key: string) => ({
            role: 'player', connected: true, activeConsoleRoleId: 'dione-engineer',
            lastSeenAt: new mock.Timestamp(),
          } as Record<string, unknown>)[key] },
        ],
      };
    }
    if (path.includes('/shipConfettiApprovals/')) {
      return {
        exists: true,
        get: (key: string) => key === 'approvals'
          ? [{ uid: 'u1', roleId: 'dione-engineer' }]
          : undefined,
      };
    }
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: 'player', connected: true, activeConsoleRoleId: mock.post, lastSeenAt: new mock.Timestamp() }
      : { currentTurn: mock.currentTurn, activeRoleIds: mock.activeRoleIds };
    return {
      exists: !path.includes('/shipConfetti/'),
      get: (key: string) => fields[key],
    };
  });

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-engineer' }, 'u2'))).resolves.toMatchObject({
    status: 'awaiting-officer',
  });
  expect(mock.set.mock.calls.some(([, value]) =>
    (value as { approvals?: unknown[] } | undefined)?.approvals?.[0],
  )).toBe(true);
});

it('rejects a spent dispenser before creating another officer approval', async () => {
  mock.usedShipIds = ['dione'];

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-engineer' }, 'u1'))).rejects.toMatchObject({ code: 'already-exists' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not disclose a spent dispenser to a player without current authority', async () => {
  mock.full = false;
  mock.post = 'dione-engineer';
  mock.activeRoleIds = ['dione-captain'];
  mock.usedShipIds = ['dione'];

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-engineer' }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not count an observer role as a connected officer for a one-shot override', async () => {
  mock.post = 'dione-engineer';
  mock.get.mockImplementation(async (ref: string | { path: string }) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) {
      return {
        docs: [
          { id: 'u1', exists: true, get: (key: string) => ({
            role: 'observer', connected: true, activeConsoleRoleId: 'dione-president',
            lastSeenAt: new mock.Timestamp(),
          } as Record<string, unknown>)[key] },
          { id: 'u2', exists: true, get: (key: string) => ({
            role: 'player', connected: true, activeConsoleRoleId: 'dione-engineer',
            lastSeenAt: new mock.Timestamp(),
          } as Record<string, unknown>)[key] },
        ],
      };
    }
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: 'player', connected: true, activeConsoleRoleId: mock.post, lastSeenAt: new mock.Timestamp() }
      : { currentTurn: mock.currentTurn, activeRoleIds: mock.activeRoleIds, confettiUsedShipIds: mock.usedShipIds };
    return {
      exists: !path.includes('/shipConfetti/') && !path.includes('/shipConfettiApprovals/'),
      get: (key: string) => fields[key],
    };
  });

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-engineer' }, 'u2'))).resolves.toMatchObject({ status: 'fired' });
});

it('does not let a stale connected officer block a ship dispenser approval', async () => {
  mock.full = true;
  mock.get.mockImplementation(async (ref: string | { path: string }) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) {
      return {
        docs: [
          { id: 'u1', exists: true, get: (key: string) => ({ role: 'player', connected: true, activeConsoleRoleId: 'dione-engineer', lastSeenAt: new mock.Timestamp() } as Record<string, unknown>)[key] },
          { id: 'u2', exists: true, get: (key: string) => ({ role: 'player', connected: true, activeConsoleRoleId: 'dione-president', lastSeenAt: new mock.Timestamp(Date.now() - 60_000) } as Record<string, unknown>)[key] },
        ],
      };
    }
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: 'player', connected: true, activeConsoleRoleId: 'dione-engineer', lastSeenAt: new mock.Timestamp() }
      : { currentTurn: mock.currentTurn, activeRoleIds: mock.activeRoleIds };
    return { exists: !path.includes('/shipConfetti/'), get: (key: string) => fields[key] };
  });

  await expect(popShipConfetti.run(callableRequest({ ...data, roleId: 'dione-engineer' }, 'u1')))
    .resolves.toMatchObject({ status: 'fired' });
});

it('allows an entitled bridge dispenser at Turn 0 without an Iris gate', async () => {
  mock.currentTurn = 0;
  mock.full = false;

  await expect(popShipConfetti.run(callableRequest(data, 'u1')))
    .resolves.toMatchObject({ shipId: 'dione', status: 'fired' });
  expect(mock.set).toHaveBeenCalled();
});

it('denies the Press dispenser when Press is disabled without changing its history', async () => {
  mock.post = 'press-officer';
  mock.full = false;
  mock.pressEnabled = false;

  await expect(popShipConfetti.run(callableRequest({ sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer', requestId: 'press-1' }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not let an enabled Press dispenser be forged by a connected non-Press member', async () => {
  mock.full = false;
  mock.post = 'admiral';
  mock.activeRoleIds = ['admiral'];

  await expect(popShipConfetti.run(callableRequest({ sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer', requestId: 'press-1' }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not let a Press console fire while its actor still holds a core seat', async () => {
  mock.full = false;
  mock.post = 'press-officer';
  mock.seatId = 'admiral';

  await expect(popShipConfetti.run(callableRequest({
      sessionId: 's1', shipId: 'snn-press-shuttle',
      roleId: 'press-officer', requestId: 'press-core-seat',
    }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a Press request without firing twice and rejects another actor', async () => {
  mock.post = 'press-officer';
  mock.full = false;
  let legacyCollision = false;
  const receipts = new Map<string, Record<string, unknown>>();
  const get = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) return { docs: [] };
    if (path.includes('/commandReceipts/')) {
      const value = receipts.get(path);
      return { exists: Boolean(value), get: (key: string) => value?.[key] };
    }
    if (path.includes('/events/')) return { exists: legacyCollision, get: () => undefined };
    if (path !== 'sessions/s1' && !path.includes('/players/') && !path.includes('/shipConfetti')) {
      return { exists: false, get: () => undefined };
    }
    return get(ref);
  });
  mock.set.mockImplementation((path, value) => {
    if (String(path).includes('/commandReceipts/')) receipts.set(String(path), value);
  });
  const press = { sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer', requestId: 'press-retry-1' };
  const first = await popShipConfetti.run(callableRequest(press, 'u1'));
  const writes = mock.set.mock.calls.length;
  await expect(popShipConfetti.run(callableRequest(press, 'u1'))).resolves.toEqual(first);
  expect(mock.set).toHaveBeenCalledTimes(writes);
  await expect(popShipConfetti.run(callableRequest(press, 'u2')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).toHaveBeenCalledTimes(writes);
  legacyCollision = true;
  await expect(popShipConfetti.run(callableRequest({ ...press, requestId: 'legacy-collision' }, 'u1')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/legacy command/i) });
  expect(mock.set).toHaveBeenCalledTimes(writes);
});

it.each([
  ['Press Officer', 'Only the active Press Officer may fire this dispenser.', () => {
    // A connected, fresh Admiral who does not hold the Press console.
    mock.full = false; mock.post = 'admiral'; mock.activeRoleIds = ['admiral'];
    return { sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer', requestId: 'non-holder-first' };
  }],
  ['read-only crew console', 'This console is read only with the current crew.', () => {
    // A connected, fresh Dione Engineer naming the Captain console while the full crew is connected.
    mock.full = true; mock.post = 'dione-engineer';
    return data;
  }],
] as const)('refuses a non-holder\'s first request with the %s refusal it always gave', async (_label, message, arrange) => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; authorize/the step still refuses a non-holder.
  const request = arrange();

  await expect(popShipConfetti.run(callableRequest(request, 'u1')))
    .rejects.toMatchObject({ code: 'permission-denied', message });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// A ship's dispenser is fired from that ship's table: while the fleet is split,
// a player a scout taxi carried to another part cannot fire it (#647).
it('refuses a ship dispenser in another part of a split fleet (#647)', async () => {
  mock.full = false;
  const unsplit = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref: string | { path: string }) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path === 'sessions/s1/fleetGroups') {
      return { docs: [
        { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['crew-d'] },
        { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['u1'] },
      ].map(group => ({ id: group.id, exists: true, data: () => group, get: (key: string) => (group as Record<string, unknown>)[key] })) };
    }
    const snapshot = await unsplit(ref);
    if (path !== 'sessions/s1') return snapshot;
    return { ...snapshot, get: (key: string) => key === 'fleetPartitionRevision' ? 1 : snapshot.get(key) };
  });

  await expect(popShipConfetti.run(callableRequest(data, 'u1')))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled();
});

// #660: a dispenser admits its console and part of the fleet before the live
// game and pause, and the Press dispenser's exact retry replays before them.
const confettiClosed: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['a pursuit emergency pause', { pursuitEmergencyWindow: {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 1, openedAt: '2026-09-06T12:00:00.000Z' } }],
  ['endgame evaluation', { phase: 'debrief' }],
];
function closeConfettiSession(fields: Record<string, unknown>, split = false): void {
  const open = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref: string | { path: string }) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (split && path === 'sessions/s1/fleetGroups') {
      return { docs: [
        { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['crew-d'] },
        { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['u1'] },
      ].map(group => ({ id: group.id, exists: true, data: () => group, get: (key: string) => (group as Record<string, unknown>)[key] })) };
    }
    const snapshot = await open(ref);
    if (path !== 'sessions/s1') return snapshot;
    const extra: Record<string, unknown> = { ...fields, ...(split ? { fleetPartitionRevision: 1 } : {}) };
    return { ...snapshot, get: (key: string) => key in extra ? extra[key] : snapshot.get(key) };
  });
}

it.each(confettiClosed)('refuses a ship dispenser in another part of a split fleet for the part during %s (#660)', async (_label, fields) => {
  mock.full = false;
  closeConfettiSession(fields, true);
  await expect(popShipConfetti.run(callableRequest(data, 'u1')))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each(confettiClosed)('refuses a read-only crew console for the console during %s (#660)', async (_label, fields) => {
  closeConfettiSession(fields);
  await expect(popShipConfetti.run(callableRequest(data, 'u1')))
    .rejects.toMatchObject({ code: 'permission-denied', message: 'This console is read only with the current crew.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each(confettiClosed)('replays a committed Press dispenser request during %s, and refuses a new one (#660)', async (_label, fields) => {
  mock.post = 'press-officer';
  mock.full = false;
  const receipts = new Map<string, Record<string, unknown>>();
  const get = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) return { docs: [] };
    if (path.includes('/commandReceipts/')) {
      const value = receipts.get(path);
      return { exists: Boolean(value), get: (key: string) => value?.[key] };
    }
    if (path !== 'sessions/s1' && !path.includes('/players/') && !path.includes('/shipConfetti')) {
      return { exists: false, get: () => undefined };
    }
    return get(ref);
  });
  mock.set.mockImplementation((path, value) => {
    if (String(path).includes('/commandReceipts/')) receipts.set(String(path), value);
  });
  const press = { sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer', requestId: 'press-closed-1' };
  const first = await popShipConfetti.run(callableRequest(press, 'u1'));
  expect(first).toEqual({ shipId: 'snn-press-shuttle', status: 'fired' });
  closeConfettiSession(fields);
  const writes = mock.set.mock.calls.length;
  const updates = mock.update.mock.calls.length;
  await expect(popShipConfetti.run(callableRequest(press, 'u1'))).resolves.toEqual(first);
  await expect(popShipConfetti.run(callableRequest({ ...press, requestId: 'press-closed-2' }, 'u1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).toHaveBeenCalledTimes(writes);
  expect(mock.update).toHaveBeenCalledTimes(updates);
});

// #660 census N2: the spent-dispenser check runs after the exact replay (preconditions), so a committed Press
// request reads back with every dispenser, the Press shuttle's included, recorded as used, and writes nothing.
// The Press dispenser is reusable, so a new Press request still fires: the spent check never refuses it, and
// a one-use ship dispenser keeps no receipt to replay.
it('replays a committed Press dispenser request once the used-dispenser record names it, and a new one still fires (#660)', async () => {
  mock.post = 'press-officer';
  mock.full = false;
  const receipts = new Map<string, Record<string, unknown>>();
  const get = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref) => {
    const path = typeof ref === 'string' ? ref : ref.path;
    if (path.endsWith('/players')) return { docs: [] };
    if (path.includes('/commandReceipts/')) {
      const value = receipts.get(path);
      return { exists: Boolean(value), get: (key: string) => value?.[key] };
    }
    if (path !== 'sessions/s1' && !path.includes('/players/') && !path.includes('/shipConfetti')) {
      return { exists: false, get: () => undefined };
    }
    return get(ref);
  });
  mock.set.mockImplementation((path, value) => {
    if (String(path).includes('/commandReceipts/')) receipts.set(String(path), value);
  });
  const press = { sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer', requestId: 'press-spent-1' };
  const first = await popShipConfetti.run(callableRequest(press, 'u1'));
  expect(first).toEqual({ shipId: 'snn-press-shuttle', status: 'fired' });
  mock.usedShipIds = ['snn-press-shuttle', 'dione', 'capybara'];
  const writes = mock.set.mock.calls.length;
  const updates = mock.update.mock.calls.length;
  await expect(popShipConfetti.run(callableRequest(press, 'u1'))).resolves.toEqual(first);
  expect(mock.set).toHaveBeenCalledTimes(writes);
  expect(mock.update).toHaveBeenCalledTimes(updates);
  await expect(popShipConfetti.run(callableRequest({ ...press, requestId: 'press-spent-2' }, 'u1')))
    .resolves.toEqual({ shipId: 'snn-press-shuttle', status: 'fired' });
});
