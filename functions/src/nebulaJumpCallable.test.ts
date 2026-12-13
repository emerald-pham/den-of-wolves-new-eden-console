import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const clone = <T>(value: T): T => value === undefined ? value : structuredClone(value);
  const documents = new Map<string, Fields>();
  const setPath = (target: Fields, field: string, value: unknown) => {
    const parts = field.split('.');
    let cursor = target;
    for (const part of parts.slice(0, -1)) {
      const child = cursor[part];
      cursor[part] = typeof child === 'object' && child !== null && !Array.isArray(child) ? child : {};
      cursor = cursor[part] as Fields;
    }
    if (value === 'delete-field') delete cursor[parts.at(-1)!];
    else cursor[parts.at(-1)!] = clone(value);
  };
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: { path, id: path.split('/').at(-1) ?? '' },
      get: (field: string) => field.split('.').reduce<unknown>((value, key) =>
        typeof value === 'object' && value !== null ? (value as Fields)[key] : undefined, clone(fields)),
      data: () => clone(fields),
    };
  };
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const collection = (path: string) => ({ path, id: path.split('/').at(-1) ?? '', collection: true });
  const read = async (target: { path: string; collection?: boolean }) => {
    if (!target.collection) return snapshot(target.path);
    const prefix = `${target.path}/`;
    return { docs: [...documents.keys()].filter((path) =>
      path.startsWith(prefix) && !path.slice(prefix.length).includes('/')).sort().map(snapshot) };
  };
  const randomInt = vi.fn<(min: number, max: number) => number>(() => 1);
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => {
    const pending: Array<() => void> = [];
    let wrote = false;
    const tx = {
      get: async (target: { path: string; collection?: boolean }) => {
        if (wrote) throw new Error('Firestore transactions require all reads to be executed before all writes.');
        return read(target);
      },
      set: (target: { path: string }, fields: Fields, options?: { merge?: boolean }) => {
        wrote = true;
        pending.push(() => {
          const next = options?.merge ? clone(documents.get(target.path) ?? {}) : {};
          for (const [field, value] of Object.entries(fields)) setPath(next, field, value);
          documents.set(target.path, next);
        });
        return tx;
      },
      update: (target: { path: string }, fields: Fields) => {
        wrote = true;
        pending.push(() => {
          const current = documents.get(target.path);
          if (!current) throw new Error(`No document to update: ${target.path}`);
          const next = clone(current);
          for (const [field, value] of Object.entries(fields)) setPath(next, field, value);
          documents.set(target.path, next);
        });
        return tx;
      },
      create: (target: { path: string }, fields: Fields) => {
        wrote = true;
        pending.push(() => {
          if (documents.has(target.path)) throw new Error('already exists');
          documents.set(target.path, clone(fields));
        });
        return tx;
      },
      delete: (target: { path: string }) => {
        wrote = true;
        pending.push(() => documents.delete(target.path));
        return tx;
      },
    };
    const result = await callback(tx);
    for (const apply of pending) apply();
    return result;
  });
  return { documents, randomInt, runTransaction, db: { doc: ref, collection, runTransaction } };
});

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomInt: mock.randomInt };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { delete: () => 'delete-field', serverTimestamp: () => 'server-time' },
  // A class, so the member session read's `instanceof Timestamp` checks run (#613 loss face).
  Timestamp: class Timestamp { static now() { return { toMillis: () => Date.now() }; } },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { attemptNebulaJump, getCurrentMemberSession, getNebulaJumpWorkspace, jumpShip } from './index';
import { sessionDebriefProjection } from './sessionDebrief';

const NEBULA = '0408'; // Chart A Deep Nebula (O).

function call(data: Fields, uid: string) {
  return { data, auth: { uid } } as CallableRequest<Fields>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, structuredClone(fields));
}

function discovered(): Fields {
  return { candidateDiscovery: { code: 'O', title: 'Deep Nebula', source: 'arrival', cycle: 3, sourceId: 'jump-1' } };
}

function provision(): void {
  const now = new Date();
  put('sessions/s1', {
    phase: 'active', currentTurn: 4, chartId: 'A', chartSelectionLocked: true, configurationLocked: true,
    activeVesselIds: ['aegis', 'dione'], activeRoleIds: ['admiral', 'dione-captain'],
    // A whole phase clock: #679 refuses an ordinary jump when the deadline cannot be read.
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shipResources: {
      aegis: { ore: 0, fuel: 10, food: 8, water: 6, materials: 1, securityTeams: 9 },
      dione: { ore: 0, fuel: 10, food: 8, water: 6, materials: 1, securityTeams: 9 },
    },
    shipSurvivors: { aegis: 3_000, dione: 90_000 },
    maintenanceCycles: {
      aegis: { turn: 4, step: 0, charges: ['jump-drive'], results: {} },
      dione: { turn: 4, step: 0, charges: ['jump-drive'], results: {} },
    },
    shipDamage: {}, shipJumpStates: {}, vesselActionRevisions: { aegis: 2, dione: 5 },
  });
  put('sessions/s1/serverState/navigation', {
    revision: 7,
    shipGalacticCoordinates: { aegis: NEBULA, dione: NEBULA },
    shipNavigationLogs: { aegis: [], dione: [] },
    systemHistory: { aegis: { [NEBULA]: discovered() }, dione: { [NEBULA]: discovered() } },
    scoutedCoordinatesByShip: {}, pursuitGroups: { 'fleet-1': 3 },
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['admiral-1', 'dione-1'],
  });
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-bridge', { uid: 'gm-1', connected: true, lastSeenAt: now });
  put('sessions/s1/players/admiral-1', {
    uid: 'admiral-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral',
  });
  put('sessions/s1/players/dione-1', {
    uid: 'dione-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'dione-captain', seatId: 'dione-captain', activeConsoleRoleId: 'dione-captain',
  });
}

function scoutMarker(requestId: string, fields: Fields = {}): void {
  put(`sessions/s1/deepNebulaScans/${requestId}`, {
    type: 'deep-nebula-scan', sessionId: 's1', requestId, cycle: 3, shipId: 'shepherd',
    targetCoordinate: NEBULA, ...fields,
  });
}

beforeEach(() => {
  mock.documents.clear();
  mock.randomInt.mockReset();
  mock.randomInt.mockImplementation(() => 1);
  provision();
});

describe('Deep Nebula scouting (N1.1)', () => {
  it('counts each qualifying committed Nebula scout once for the facilitator and never for players', async () => {
    scoutMarker('scan-1');
    scoutMarker('scan-2', { targetCoordinate: '1380' });
    scoutMarker('scan-3', { requestId: 'someone-else' });
    scoutMarker('scan-4', { cycle: 5 });
    scoutMarker('scan-5', { sessionId: 'other-session' });
    scoutMarker('scan-6', { cycle: 4 });

    const gm = await getNebulaJumpWorkspace.run(call(
      { sessionId: 's1', instanceId: 'gm-bridge', groupId: 'fleet-1' }, 'gm-1'));
    expect(gm).toMatchObject({ coordinate: NEBULA, private: { scoutModifier: 2, priorLosses: 0, threshold: 9 } });

    const player = await getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'admiral-1'));
    expect(player).toMatchObject({ type: 'nebula-jump-workspace', coordinate: NEBULA, groupId: 'fleet-1' });
    expect(player).not.toHaveProperty('private');
    expect(JSON.stringify(player)).not.toMatch(/scout|modifier|threshold|die|total/i);
  });
});

function attempt(uid: string, fields: Fields = {}) {
  return attemptNebulaJump.run(call({
    sessionId: 's1', shipId: 'aegis', requestId: 'nebula-aegis-1', expectedRevision: 2, ...fields,
  }, uid));
}

function session(): Fields {
  return mock.documents.get('sessions/s1')!;
}

function patchSession(fields: Fields): void {
  put('sessions/s1', { ...session(), ...fields });
}

describe('Deep Nebula jump attempt (N1.2)', () => {
  it('spends the long-jump fuel and charge, rolls on the server and shows the crew only the outcome', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 4);

    const reply = await attempt('admiral-1');

    expect(mock.randomInt).toHaveBeenCalledWith(1, 7);
    expect(reply).toMatchObject({
      status: 'committed', sessionId: 's1', requestId: 'nebula-aegis-1', shipId: 'aegis',
      outcome: 'reached', fuelSpent: 6, remainingFuel: 4, cycle: 4,
    });
    expect(JSON.stringify(reply)).not.toMatch(/scout|modifier|threshold|die|total|priorLoss/i);
    expect(session()).toMatchObject({
      shipResources: { aegis: { fuel: 4 } },
      maintenanceCycles: { aegis: { charges: [] } },
      shipJumpStates: { aegis: { lastJumpTurn: 4 } },
      vesselActionRevisions: { aegis: 3 },
    });
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { aegis: {
        shipId: 'aegis', groupId: 'fleet-1', coordinate: NEBULA, requestId: 'nebula-aegis-1', actorUid: 'admiral-1',
        cycle: 4, outcome: 'reached', die: 4, scoutModifier: 5, priorLosses: 0, total: 9, threshold: 9,
        fuelSpent: 6, remainingFuel: 4,
      } },
    });
    const player = await getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'dione-1'));
    expect(player).toMatchObject({ ships: [
      { shipId: 'aegis', status: 'reached', result: { outcome: 'reached', fuelSpent: 6, cycle: 4 } },
      { shipId: 'dione', status: 'awaiting', canAttempt: true, fuelCost: 8, revision: 5 },
    ] });
    expect(session().phase).toBe('active');
  });

  it.each([
    ['another ship\'s crew', 'dione-1', () => undefined, 'permission-denied'],
    ['a Team Phase attempt', 'admiral-1', () => patchSession({
      turnPhase: { turn: 4, airspace: { state: 'restricted', tickerActive: false, pressAccess: false } },
    }), 'failed-precondition'],
    ['a ship away from the Nebula', 'admiral-1', () => put('sessions/s1/serverState/navigation', {
      ...mock.documents.get('sessions/s1/serverState/navigation'),
      shipGalacticCoordinates: { aegis: '1964', dione: NEBULA },
    }), 'failed-precondition'],
    ['an uncharged Jump Drive', 'admiral-1', () => patchSession({
      maintenanceCycles: { aegis: { turn: 4, step: 0, charges: [], results: {} } },
    }), 'failed-precondition'],
    ['a damaged Jump Drive', 'admiral-1', () => patchSession({
      shipDamage: { aegis: { damagedSystemIds: ['jump-drive'], destroyed: false } },
    }), 'failed-precondition'],
    ['too little fuel for the long jump', 'admiral-1', () => patchSession({
      shipResources: { aegis: { ore: 0, fuel: 5, food: 8, water: 6, materials: 1, securityTeams: 9 } },
    }), 'failed-precondition'],
    ['a ship that already jumped this cycle', 'admiral-1', () => patchSession({
      shipJumpStates: { aegis: { lastJumpTurn: 4 } },
    }), 'failed-precondition'],
  ])('refuses %s without rolling or spending', async (_label, uid, arrange, code) => {
    arrange();
    const before = structuredClone(session());
    await expect(attempt(uid)).rejects.toMatchObject({ code });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(before);
    expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
  });
});

describe('Deep Nebula ship loss (N1.3)', () => {
  it('loses the ship once, closes its crew\'s console and gives the next ship the loss bonus', async () => {
    mock.randomInt.mockImplementation(() => 2);

    const reply = await attempt('admiral-1');

    expect(reply).toMatchObject({ status: 'committed', shipId: 'aegis', outcome: 'lost', fuelSpent: 6, remainingFuel: 4 });
    expect(JSON.stringify(reply)).not.toMatch(/scout|modifier|threshold|die|total|priorLoss/i);
    expect(session()).toMatchObject({
      phase: 'active',
      shipDamage: { aegis: { destroyed: true } },
      shipSurvivors: { aegis: 0, dione: 90_000 },
      shipResources: { aegis: { fuel: 4 } },
    });
    expect(mock.documents.get('sessions/s1/players/admiral-1')).toMatchObject({
      activeConsoleRoleId: null, escapeState: { status: 'pending', shipId: 'aegis' },
    });
    expect(mock.documents.get('sessions/s1/players/dione-1')).toMatchObject({ activeConsoleRoleId: 'dione-captain' });
    expect(mock.documents.get('sessions/s1/players/dione-1')).not.toHaveProperty('escapeState');

    // The lost ship's former crew cannot open another attempt.
    await expect(attempt('admiral-1', { requestId: 'nebula-aegis-2', expectedRevision: 3 }))
      .rejects.toMatchObject({ code: 'permission-denied' });

    const gm = await getNebulaJumpWorkspace.run(call(
      { sessionId: 's1', instanceId: 'gm-bridge', groupId: 'fleet-1' }, 'gm-1'));
    expect(gm).toMatchObject({ private: { priorLosses: 1 }, ships: [
      { shipId: 'aegis', status: 'lost', result: { outcome: 'lost', fuelSpent: 6, cycle: 4 } },
      { shipId: 'dione', status: 'awaiting', canAttempt: true },
    ] });

    // Die 6 + 0 scouting + 1 earlier loss = 7: the bonus counts, but once.
    mock.randomInt.mockImplementation(() => 6);
    await attemptNebulaJump.run(call({
      sessionId: 's1', shipId: 'dione', requestId: 'nebula-dione-1', expectedRevision: 5,
    }, 'dione-1'));
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { dione: { die: 6, scoutModifier: 0, priorLosses: 1, total: 7, outcome: 'lost' } },
    });
  });
});

// PC10.8 capy2: a shuttle docked at a ship lost in the Nebula takes the same
// destroyed-host route as any destroyed ship's craft (#611), so the fleet can
// still reach its next Team Phase. Found in the same-session Capybara run.
describe('A ship lost in the Nebula hands its docked craft to the destroyed-host route', () => {
  it('keeps a held shuttle with its holder, off the lost ship\'s dockings', async () => {
    patchSession({
      activeRoleIds: ['admiral', 'executive-officer', 'dione-captain'],
      shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' }],
      shuttleControl: {
        pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo-1', holderUid: 'xo-1', revision: 3 },
      },
    });
    put('sessions/s1/players/xo-1', {
      uid: 'xo-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
      assignedRoleId: 'executive-officer', seatId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    });
    mock.randomInt.mockImplementation(() => 2);

    await expect(attempt('admiral-1')).resolves.toMatchObject({ status: 'committed', outcome: 'lost' });

    expect(session().shuttleDockings).toEqual([]);
    expect(session().retainedShuttles).toEqual({
      pallas: expect.objectContaining({ status: 'retained', shuttleId: 'pallas', ownerRoleId: 'executive-officer',
        holderUid: 'xo-1', destroyedHostShipId: 'aegis', controlRevision: 3 }),
    });
  });
});

// b2fix4 finding 2: the craft custody check ran after the die, so a lost roll
// that hit a custody refusal was thrown away, leaked the hidden loss and was
// rolled again. The check now runs before any roll, whatever the die would be.
describe('A ship whose docked craft has a broken custody record is refused before the Nebula roll', () => {
  for (const [die, outcome] of [[2, 'lost'], [5, 'reached']] as const) {
    it(`refuses without rolling when the die would have ${outcome}`, async () => {
      for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
      patchSession({
        activeRoleIds: ['admiral', 'executive-officer', 'dione-captain'],
        shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' }],
        shuttleControl: {
          pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'ghost', holderUid: 'ghost', revision: 3 },
        },
      });
      mock.randomInt.mockImplementation(() => die);
      const before = structuredClone(session());

      await expect(attempt('admiral-1')).rejects.toThrow(/Pallas custody record does not match/);

      expect(mock.randomInt).not.toHaveBeenCalled();
      expect(session()).toEqual(before);
      expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
    });
  }
});

// #630 (absorbing #632): a loss marks every crew member of the ship for
// escape, which a malformed escape record refuses. That check runs before the
// roll too, so the refusal never reveals a loss or discards a die.
describe('A crew member with a malformed escape record is refused before the Nebula roll', () => {
  for (const [die, outcome] of [[2, 'lost'], [5, 'reached']] as const) {
    it(`refuses without rolling, naming no one, when the die would have ${outcome}`, async () => {
      for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
      patchSession({ activeRoleIds: ['admiral', 'executive-officer', 'dione-captain'] });
      put('sessions/s1/players/xo-1', {
        uid: 'xo-1', role: 'player', connected: true, fleetGroupId: 'fleet-1', displayName: 'Kara',
        assignedRoleId: 'executive-officer', seatId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
        escapeState: { status: 'pending' },
      });
      mock.randomInt.mockImplementation(() => die);
      const before = structuredClone(session());

      // 0.6.4 (release 0.6.3 security review N6): the raw text names no crew member and no ship.
      const refusal = await attempt('admiral-1').catch((cause: unknown) => cause);
      expect(refusal).toMatchObject({ message: expect.stringMatching(/^A crew member's escape record cannot be read/) });
      expect((refusal as Error).message).not.toMatch(/Kara|aegis/i);

      expect(mock.randomInt).not.toHaveBeenCalled();
      expect(session()).toEqual(before);
      expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
    });
  }
});

function attemptDione(fields: Fields = {}) {
  return attemptNebulaJump.run(call({
    sessionId: 's1', shipId: 'dione', requestId: 'nebula-dione-1', expectedRevision: 5, ...fields,
  }, 'dione-1'));
}

describe('Deep Nebula threshold and fleet success (N2.1)', () => {
  it('lets a later ship reach New Eden on current scouting plus the earlier loss and closes the game as a success', async () => {
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    // Die 6 + 2 scouting + 1 earlier loss = 9.
    mock.randomInt.mockImplementation(() => 6);

    const reply = await attemptDione();

    expect(reply).toMatchObject({ status: 'committed', shipId: 'dione', outcome: 'reached', fuelSpent: 8, remainingFuel: 2 });
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { dione: { die: 6, scoutModifier: 2, priorLosses: 1, total: 9, outcome: 'reached' } },
    });
    const committed = session();
    expect(committed).toMatchObject({
      phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'O', cycle: 4 },
      survivorOutcome: {
        type: 'survivor-outcome', cycle: 4, survivingShipIds: ['dione'], lostOrDestroyedShipIds: ['aegis'],
        survivingShipPopulation: 90_000, evacuatedPopulation: 0, finalSurvivors: 90_000,
      },
    });
    expect(Object.keys(committed.gameOutcome as Fields).sort())
      .toEqual(['candidateCode', 'cause', 'cycle', 'occurredAt', 'result', 'type']);
    expect(committed).not.toHaveProperty('turnPhase');
  });

  it('keeps play open while another fleet group has not settled at the Nebula', async () => {
    patchSession({ activeVesselIds: ['aegis', 'dione', 'icebreaker'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [] });
    mock.randomInt.mockImplementation(() => 6);
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    scoutMarker('scan-3');
    await attempt('admiral-1');
    await attemptDione();
    expect(session()).toMatchObject({ phase: 'active' });
    expect(session()).not.toHaveProperty('gameOutcome');
  });

  it('ends an all-lost Nebula fleet with the existing total-fleet-loss outcome and no pod survivors', async () => {
    mock.randomInt.mockImplementation(() => 1);
    await attempt('admiral-1');
    await attemptDione();
    expect(session()).toMatchObject({
      phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 4 },
      survivorOutcome: { survivingShipIds: [], lostOrDestroyedShipIds: ['aegis', 'dione'], finalSurvivors: 0 },
    });
  });
});

function nextCoordinationCycle(): void {
  patchSession({
    currentTurn: 5,
    // #679: a well-formed phase clock, as the server always stores; an ordinary jump reads its deadline.
    turnPhase: {
      turn: 5, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    maintenanceCycles: {
      aegis: { turn: 5, step: 0, charges: ['jump-drive'], results: {} },
      dione: { turn: 5, step: 0, charges: ['jump-drive'], results: {} },
    },
  });
}

describe('Deep Nebula repeat lock (N2.2)', () => {
  it('returns a successful ship\'s original result to a later fresh attempt without a roll or fuel', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);
    await attempt('admiral-1');
    nextCoordinationCycle();
    mock.randomInt.mockClear();
    const sessionBefore = structuredClone(session());
    const attemptsBefore = structuredClone(mock.documents.get('sessions/s1/serverState/nebulaJumps'));

    const again = await attempt('admiral-1', { requestId: 'nebula-aegis-2', expectedRevision: 3 });

    expect(again).toMatchObject({
      status: 'recovered', requestId: 'nebula-aegis-2', shipId: 'aegis', outcome: 'reached', fuelSpent: 6, cycle: 4,
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(sessionBefore);
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toEqual(attemptsBefore);
  });

  it('answers a same-cycle repeat with the original result and no roll', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);
    await attempt('admiral-1');
    mock.randomInt.mockClear();
    await expect(attempt('admiral-1', { requestId: 'nebula-aegis-2', expectedRevision: 3 }))
      .resolves.toMatchObject({ status: 'recovered', outcome: 'reached', cycle: 4, remainingFuel: 4 });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('gives a facilitator a lost ship\'s original result without a second loss or fuel payment', async () => {
    mock.randomInt.mockImplementation(() => 1);
    await attempt('admiral-1');
    put('sessions/s1/gmInstances/gm-bridge/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'gm-bridge', uid: 'gm-1', shipId: 'aegis',
    });
    nextCoordinationCycle();
    mock.randomInt.mockClear();
    const sessionBefore = structuredClone(session());
    const crewBefore = structuredClone(mock.documents.get('sessions/s1/players/admiral-1'));

    const again = await attempt('gm-1', { requestId: 'gm-nebula-aegis', expectedRevision: 3, instanceId: 'gm-bridge' });

    expect(again).toMatchObject({ status: 'recovered', shipId: 'aegis', outcome: 'lost', fuelSpent: 6, cycle: 4 });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(sessionBefore);
    expect(mock.documents.get('sessions/s1/players/admiral-1')).toEqual(crewBefore);
  });

  it('returns a stale reply, not a roll, for an attempt against an older ship revision', async () => {
    mock.randomInt.mockImplementation(() => 6);
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    await attempt('admiral-1');
    nextCoordinationCycle();
    mock.randomInt.mockClear();
    await expect(attempt('admiral-1', { requestId: 'nebula-aegis-old', expectedRevision: 2 }))
      .resolves.toMatchObject({ status: 'stale', currentRevision: 3 });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });
});

function reconnect(uid: string): void {
  const path = `sessions/s1/players/${uid}`;
  put(path, { ...mock.documents.get(path), connected: false });
  put(path, { ...mock.documents.get(path), connected: true });
}

describe('Deep Nebula recovery after reconnect (Y2)', () => {
  it('Y2.1 returns the original actor the same committed loss and later-ship bonus without a new roll or loss', async () => {
    mock.randomInt.mockImplementation(() => 3);
    const committed = await attempt('admiral-1');
    reconnect('admiral-1');
    mock.randomInt.mockClear();
    const sessionBefore = structuredClone(session());
    const crewBefore = structuredClone(mock.documents.get('sessions/s1/players/admiral-1'));
    const attemptsBefore = structuredClone(mock.documents.get('sessions/s1/serverState/nebulaJumps'));

    const replay = await attempt('admiral-1');

    expect(replay).toEqual({ ...committed, status: 'replayed' });
    expect(replay).toMatchObject({ outcome: 'lost', fuelSpent: 6, remainingFuel: 4 });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(sessionBefore);
    expect(mock.documents.get('sessions/s1/players/admiral-1')).toEqual(crewBefore);
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toEqual(attemptsBefore);
    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'admiral-1'))).resolves.toMatchObject({
      ships: [{ shipId: 'aegis', status: 'lost', result: { outcome: 'lost', fuelSpent: 6, cycle: 4 } },
        { shipId: 'dione', status: 'awaiting' }],
    });
    // The same request id cannot be borrowed by another crew.
    await expect(attemptNebulaJump.run(call({
      sessionId: 's1', shipId: 'aegis', requestId: 'nebula-aegis-1', expectedRevision: 2,
    }, 'dione-1'))).rejects.toMatchObject({ code: 'permission-denied' });
    // The later ship still receives exactly one earlier-loss bonus.
    mock.randomInt.mockImplementation(() => 6);
    await attemptDione();
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { dione: { priorLosses: 1, total: 7 } },
    });
  });

  it('Y2.2 returns the original actor the same success after the game closed and keeps the ship barred', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);
    await attempt('admiral-1');
    const committed = await attemptDione();
    expect(session()).toMatchObject({ phase: 'debrief' });
    reconnect('dione-1');
    mock.randomInt.mockClear();
    const sessionBefore = structuredClone(session());

    await expect(attemptDione()).resolves.toEqual({ ...committed, status: 'replayed' });
    await expect(attemptDione({ requestId: 'nebula-dione-2', expectedRevision: 6 }))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(sessionBefore);
    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'dione-1'))).resolves.toMatchObject({
      ships: [
        { shipId: 'aegis', status: 'reached', canAttempt: false },
        { shipId: 'dione', status: 'reached', canAttempt: false, result: { outcome: 'reached', fuelSpent: 8, cycle: 4 } },
      ],
    });
  });
});

describe('A ship that reached New Eden stops taking fleet actions (#580)', () => {
  function jump(shipId: string, uid: string, expectedRevision: number) {
    return jumpShip.run(call({
      sessionId: 's1', shipId, destination: '4888', requestId: `jump-${shipId}-5`, expectedRevision,
    }, uid));
  }

  it('refuses the arrived ship\'s next jump on the server while a ship still in the fleet jumps', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);
    await attempt('admiral-1');
    nextCoordinationCycle();
    // An ordinary jump checks that every session member belongs to one fleet group.
    put('sessions/s1/players/gm-1', { ...mock.documents.get('sessions/s1/players/gm-1'), fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['admiral-1', 'dione-1', 'gm-1'],
    });
    const before = structuredClone(session());

    await expect(jump('aegis', 'admiral-1', 3)).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/),
    });
    expect(session()).toEqual(before);

    await expect(jump('dione', 'dione-1', 5)).resolves.toMatchObject({ status: 'jumped', shipId: 'dione' });
  });
});

describe('A ship lost in the Nebula is counted truthfully (#581)', () => {
  it('counts the lost ship\'s people as lost in the survivor outcome, with no escape pods', async () => {
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    // Die 6 + 2 scouting + 1 earlier loss = 9: DIONE reaches and the game closes.
    mock.randomInt.mockImplementation(() => 6);
    await attemptDione();

    expect(session()).toMatchObject({
      phase: 'debrief',
      survivorOutcome: {
        fleetShipPopulation: 93_000, survivingShipPopulation: 90_000, evacuatedPopulation: 0,
        escapePodCapacity: 0, lostPopulation: 3_000, finalSurvivors: 90_000,
        survivingShipIds: ['dione'], lostOrDestroyedShipIds: ['aegis'],
      },
    });
  });

  it('counts every lost ship\'s people when the whole fleet is lost in the Nebula', async () => {
    mock.randomInt.mockImplementation(() => 1);
    await attempt('admiral-1');
    await attemptDione();

    expect(session()).toMatchObject({
      phase: 'debrief',
      survivorOutcome: { fleetShipPopulation: 93_000, lostPopulation: 93_000, evacuatedPopulation: 0, finalSurvivors: 0 },
    });
  });
});

describe('The Deep Nebula follows the selected Deluxe edition (#586)', () => {
  function deluxe(): void {
    put('sessions/s1/serverState/candidates', { revision: 1, edition: 'deluxe', sites: {} });
  }

  it('reaches New Eden at eight under Deluxe, where Home would need nine', async () => {
    deluxe();
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    mock.randomInt.mockImplementation(() => 6);

    await expect(attempt('admiral-1')).resolves.toMatchObject({ status: 'committed', outcome: 'reached' });
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { aegis: { die: 6, scoutModifier: 2, priorLosses: 0, total: 8, threshold: 8, outcome: 'reached' } },
    });
  });

  it('gives a later ship no bonus for an earlier loss under Deluxe', async () => {
    deluxe();
    scoutMarker('scan-1');
    mock.randomInt.mockImplementation(() => 1);
    await attempt('admiral-1');
    mock.randomInt.mockImplementation(() => 6);

    await attemptDione();

    // Die 6 + 1 scouting = 7: an earlier-loss bonus would have made it 8.
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { dione: { die: 6, scoutModifier: 1, priorLosses: 0, total: 7, threshold: 8, outcome: 'lost' } },
    });
  });

  it('tells the crew which edition applies and the facilitator its threshold, without private totals', async () => {
    deluxe();
    const player = await getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'admiral-1'));
    expect(player).toMatchObject({ edition: 'deluxe' });
    expect(JSON.stringify(player)).not.toMatch(/scout|modifier|threshold|die|total/i);
    const gm = await getNebulaJumpWorkspace.run(call(
      { sessionId: 's1', instanceId: 'gm-bridge', groupId: 'fleet-1' }, 'gm-1'));
    expect(gm).toMatchObject({ edition: 'deluxe', private: { threshold: 8 } });
  });

  it('keeps the edition a server choice that an attempt cannot carry', async () => {
    await expect(attempt('admiral-1', { edition: 'deluxe' })).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});

describe('A Nebula ending freezes the explained debrief (E1 consumer)', () => {
  it('commits the success through the terminal debrief with each ship\'s long jump for its entitled readers', async () => {
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    mock.randomInt.mockImplementation(() => 6);
    await attemptDione();

    const committed = session();
    expect(committed).toMatchObject({ phase: 'debrief', debriefSnapshot: { source: 'candidate', result: 'success' } });
    const member = sessionDebriefProjection(committed.debriefSnapshot, { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'] });
    expect(member).toMatchObject({ candidate: { code: 'O', groups: [{
      requirements: [{ id: 'O-requirements', status: 'met' }],
      rolls: [{ id: 'aegis', result: 'failure' }, { id: 'dione', result: 'success' },
        { id: 'aegis-die', face: 2, result: 'failure' }, { id: 'dione-die', face: 6, result: 'success' }],
      losses: [{ shipId: 'aegis', reason: 'lost-in-nebula' }],
      path: [
        { action: 'nebula-jump', result: 'lost', shipId: 'aegis', fuelSpent: 6 },
        { action: 'nebula-jump', result: 'reached', shipId: 'dione', fuelSpent: 8 },
      ],
    }] } });
    // 613-A-parity: each die was rolled in the open, so its face is the group's to read; the bonus is not.
    expect(JSON.stringify(member)).not.toMatch(/scout|modifier|threshold|total/i);
    const gm = sessionDebriefProjection(committed.debriefSnapshot, { groupId: 'gm', vesselIds: [], gm: true });
    expect(gm).toMatchObject({ candidate: { groups: [{ groupId: 'fleet-1', rolls: expect.arrayContaining([
      { id: 'aegis-die', face: 2, result: 'failure', audience: 'members' },
      { id: 'dione-die', face: 6, result: 'success', audience: 'members' },
    ]) }] } });
    expect(sessionDebriefProjection(committed.debriefSnapshot, { groupId: 'fleet-2', vesselIds: [] })?.candidate)
      .toEqual({ code: 'O', groups: [] });
  });

  it('commits an all-lost Nebula fleet as the explained total fleet loss', async () => {
    mock.randomInt.mockImplementation(() => 1);
    await attempt('admiral-1');
    await attemptDione();

    expect(session()).toMatchObject({ phase: 'debrief', debriefSnapshot: { source: 'candidate', result: 'failure',
      cause: 'total-fleet-loss', candidate: { code: 'O', groups: [{ losses: [
        { shipId: 'aegis', reason: 'lost-in-nebula' }, { shipId: 'dione', reason: 'lost-in-nebula' },
      ] }] } } });
  });
});

describe('Deep Nebula losses across fleet groups (retained from the candidate planner)', () => {
  it('lets an earlier loss from another fleet group help a later ship there, without showing that group\'s ship', async () => {
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['dione-1'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['admiral-1'] });
    put('sessions/s1/players/admiral-1', { ...mock.documents.get('sessions/s1/players/admiral-1'), fleetGroupId: 'fleet-2' });
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    mock.randomInt.mockImplementation(() => 6);

    // Die 6 + 2 scouting + 1 loss from the other group = 9.
    await expect(attemptDione()).resolves.toMatchObject({ outcome: 'reached' });
    expect(mock.documents.get('sessions/s1/serverState/nebulaJumps')).toMatchObject({
      attempts: { aegis: { groupId: 'fleet-2' }, dione: { groupId: 'fleet-1', priorLosses: 1, total: 9 } },
    });
    const view = await getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'dione-1'));
    expect(JSON.stringify(view)).not.toMatch(/aegis|priorLoss|scout/i);
  });
});

describe('A ship that reached New Eden by the Nebula is out of play on the shared guard row (#587)', () => {
  it('records the Nebula as how the ship arrived, on the same row the Ring writes', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);

    await attempt('admiral-1');

    expect(session().shipActionClosures).toEqual({ aegis: { reason: 'reached-new-eden', via: 'nebula', cycle: 4 } });
  });
});

describe('No ship leaves play while a Wolf attack is unresolved (#594)', () => {
  it('holds the Deep Nebula long jump during a declared attack with no roll, fuel or closure', async () => {
    put('sessions/s1/wolfAttackState/current', { type: 'wolf-attack-state', status: 'declared',
      currentStep: 'targeting', airspaceLocked: true, turn: 4, revision: 1, attackId: 'wolf-attack-594' });
    const before = structuredClone(session());

    await expect(attempt('admiral-1')).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/Wolf attack/) });
    expect(session()).toEqual(before);
    expect(mock.randomInt).not.toHaveBeenCalled();
  });
});

describe('A fleet that reaches New Eden by more than one route settles once (server review 1)', () => {
  /** A second fleet group whose one ship, ICEBREAKER, already settled elsewhere. */
  function settledElsewhere(sessionFields: Fields): void {
    patchSession({ activeVesselIds: ['aegis', 'dione', 'icebreaker'], ...sessionFields });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [] });
  }
  const crossedAtRing = { code: 'N', groupId: 'fleet-2', shipId: 'icebreaker', sourceId: 'ring-icebreaker',
    cycle: 4, outcome: 'crossed' };

  it('ends in success when the last ships reach New Eden by the Nebula after another group crossed the Ring', async () => {
    settledElsewhere({
      candidateVesselOutcomes: { icebreaker: crossedAtRing },
      shipActionClosures: { icebreaker: { reason: 'reached-new-eden', via: 'ring', cycle: 4 } },
    });
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);

    await attempt('admiral-1');
    await attemptDione();

    expect(session()).toMatchObject({ phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', cycle: 4 } });
  });

  it('names the Ring and keeps its crossing when the Nebula loses the last ships after another group crossed it (srvfix3 finding 2)', async () => {
    // Fleet 2's Icebreaker crossed the Ring; fleet 1's AEGIS and Dione are then lost in the Nebula.
    settledElsewhere({
      candidateVesselOutcomes: { icebreaker: crossedAtRing },
      shipActionClosures: { icebreaker: { reason: 'reached-new-eden', via: 'ring', cycle: 4 } },
    });
    mock.randomInt.mockImplementation(() => 1);

    await attempt('admiral-1');
    await expect(attemptDione()).resolves.toMatchObject({ outcome: 'lost',
      gameOutcome: { result: 'success', candidateCode: 'N' } });

    const outcome = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 4 };
    expect(session()).toMatchObject({ phase: 'debrief', gameOutcome: outcome,
      debriefSnapshot: { source: 'candidate', result: 'success', candidate: { code: 'N' } },
      survivorOutcome: { survivingShipIds: ['icebreaker'], lostOrDestroyedShipIds: ['aegis', 'dione'] } });
    const groups = (session().debriefSnapshot as { candidate: { groups: Array<{ groupId: string }> } }).candidate.groups;
    expect(groups.map(({ groupId }) => groupId).sort()).toEqual(['fleet-1', 'fleet-2']);
    expect(groups.find(({ groupId }) => groupId === 'fleet-1')).toMatchObject({
      path: [{ action: 'nebula-jump', result: 'lost', shipId: 'aegis' }, { action: 'nebula-jump', result: 'lost', shipId: 'dione' }],
      losses: [{ shipId: 'aegis', reason: 'lost-in-nebula' }, { shipId: 'dione', reason: 'lost-in-nebula' }] });
    // Fleet 2's members read their own Ring crossing.
    expect(sessionDebriefProjection(session().debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['icebreaker'] }))
      .toMatchObject({ candidate: { code: 'N', groups: [{
        requirements: [{ id: 'N-requirements', status: 'met' }],
        path: [{ action: 'ring-passage', result: 'crossed', shipId: 'icebreaker' }] }] } });
  });

  it('counts a ship the Station took a Reactor from as settled, so the Nebula arrivals end the game', async () => {
    settledElsewhere({ shipActionClosures: { icebreaker: { reason: 'reactor-given-to-station', cycle: 3 } } });
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);

    await attempt('admiral-1');
    await attemptDione();

    expect(session()).toMatchObject({ phase: 'debrief', gameOutcome: { result: 'success', cause: 'candidate-complete' } });
  });

  it('ends as a fleet loss, not an error or an open game, when the Nebula loses every ship the Ring left behind elsewhere', async () => {
    settledElsewhere({ candidateVesselOutcomes: { icebreaker: { ...crossedAtRing, outcome: 'left-behind' } } });
    mock.randomInt.mockImplementation(() => 1);

    await attempt('admiral-1');
    await attemptDione();

    expect(session()).toMatchObject({ phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 4 } });
  });

  it('ends as the explained fleet loss, not an error, when the Nebula loses the last ships while a Reactor ship stays at the Station (follow-up review 1, #609)', async () => {
    settledElsewhere({ shipActionClosures: { icebreaker: { reason: 'reactor-given-to-station', cycle: 3 } } });
    mock.randomInt.mockImplementation(() => 1);

    await attempt('admiral-1');
    await attemptDione();

    // #609: the Station never activated, so the Icebreaker, which gave it its Reactor, is stranded and its
    // people count as lost. With no survivor left, the Nebula ending freezes its explained fleet loss,
    // which explains the Icebreaker's Station route and its loss to fleet 2.
    expect(session()).toMatchObject({ phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 4 },
      survivorOutcome: { cycle: 4, survivingShipIds: [], lostOrDestroyedShipIds: ['aegis', 'dione', 'icebreaker'] },
      debriefSnapshot: { source: 'candidate', result: 'failure', candidate: { code: 'O' } } });
    expect(sessionDebriefProjection(session().debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['icebreaker'] }))
      .toMatchObject({ candidate: { groups: [{
        requirements: [{ id: 'P-liberation', status: 'met' }, { id: 'P-reactor-charge-18', status: 'unmet' }],
        path: [{ action: 'contribute-reactor', result: 'completed', shipId: 'icebreaker' }],
        losses: [{ shipId: 'icebreaker', reason: 'reactor-given-to-station' }] }] } });
    expect(session()).not.toHaveProperty('turnPhase');
  });

  it('does not count a stored cannibalised Reactor outcome as reaching New Eden (follow-up review 2)', async () => {
    // A Reactor given to a Station that never activated: the ship is settled, not an arrival.
    settledElsewhere({ candidateVesselOutcomes: { icebreaker: { code: 'P', groupId: 'fleet-2', shipId: 'icebreaker',
      sourceId: 'reactor-icebreaker', cycle: 3, outcome: 'cannibalised' } } });
    mock.randomInt.mockImplementation(() => 1);

    await attempt('admiral-1');
    await attemptDione();

    expect(session()).toMatchObject({ phase: 'failure',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 4 } });
  });

  it('counts a ship the Ring left behind as a survivor once it reaches New Eden by the Nebula', async () => {
    patchSession({
      candidateVesselOutcomes: {
        aegis: { code: 'N', groupId: 'fleet-1', shipId: 'aegis', sourceId: 'ring-aegis', cycle: 3, outcome: 'crossed' },
        dione: { code: 'N', groupId: 'fleet-1', shipId: 'dione', sourceId: 'ring-sabotage', cycle: 3, outcome: 'left-behind' },
      },
      shipActionClosures: { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } },
    });
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);

    await attemptDione();

    expect(session()).toMatchObject({ phase: 'debrief', survivorOutcome: {
      survivingShipIds: ['aegis', 'dione'], lostOrDestroyedShipIds: [], lostPopulation: 0, finalSurvivors: 93_000 } });
  });
});

describe('No ship leaves play while a pursuit emergency decision is open (server review 2, #607)', () => {
  it('refuses the Deep Nebula long jump with no roll, fuel or closure while the window is open', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    patchSession({ pursuitEmergencyWindow: { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision',
      cycle: 4, openedAt: '2026-12-01T12:00:00.000Z' } });
    const before = structuredClone(session());

    await expect(attempt('admiral-1')).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/decides whether to offer an emergency jump/) });
    expect(session()).toEqual(before);
    expect(mock.randomInt).not.toHaveBeenCalled();
  });
});

describe('Only a ship\'s own Nebula result answers a closed ship (server review 7)', () => {
  it('refuses a Ring-crossed ship\'s long jump with no roll, fuel or second closure', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    patchSession({ shipActionClosures: { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } } });
    const before = structuredClone(session());

    await expect(attempt('admiral-1')).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect(session()).toEqual(before);
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
  });
});

describe('A mixed-route ending explains every route and names the first arrival (#609)', () => {
  const RING = '6798'; // Chart A Ancient Jump Ring (N).
  /** Fleet 2's Icebreaker crossed a repaired Ring in cycle 3 and fleet 2 sabotaged it, as production records it. */
  function ringCrossedFirst(): void {
    patchSession({
      activeVesselIds: ['aegis', 'dione', 'icebreaker'],
      candidateVesselOutcomes: { icebreaker: { code: 'N', groupId: 'fleet-2', shipId: 'icebreaker',
        sourceId: 'ring-icebreaker', cycle: 3, outcome: 'crossed' } },
      shipActionClosures: { icebreaker: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } },
    });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [] });
    put('sessions/s1/serverState/candidates', { revision: 9, edition: 'home', sites: { [RING]: {
      code: 'N', coordinate: RING, groupId: 'fleet-2', materials: 10,
      researchIds: ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'], shuttleId: 'philia',
      repairedAt: '2026-11-30T10:00:00.000Z', sabotagedAt: '2026-11-30T10:30:00.000Z', reactors: {},
      ships: { icebreaker: { type: 'candidate-action-result', status: 'committed', sessionId: 's1',
        requestId: 'ring-icebreaker', revision: 8, code: 'N', action: 'ring-passage',
        summary: 'Ring passage committed. Five fuel spent; the ship reached safety.', outcome: 'crossed',
        fuelSpent: 5, remainingFuel: 4 } },
      completed: { type: 'candidate-group-outcome', result: 'success', candidateCode: 'N', groupId: 'fleet-2', cycle: 3,
        occurredAt: '2026-11-30T10:30:00.000Z', sourceId: 'ring-sabotage', successfulShipIds: ['icebreaker'],
        leftBehindShipIds: [] },
    } } });
  }

  it('names the Ring when the Nebula arrivals settle a fleet whose first arrival crossed the Ring, and explains both routes', async () => {
    ringCrossedFirst();
    for (const id of ['scan-1', 'scan-2', 'scan-3']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);

    await attempt('admiral-1');
    await expect(attemptDione()).resolves.toMatchObject({ outcome: 'reached',
      gameOutcome: { result: 'success', candidateCode: 'N' } });

    expect(session()).toMatchObject({ phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 4 },
      debriefSnapshot: { source: 'candidate', candidate: { code: 'N' } } });
    // Fleet 2's members read their whole Ring route; fleet 1's members read their own long jumps.
    expect(sessionDebriefProjection(session().debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['icebreaker'] }))
      .toMatchObject({ candidate: { code: 'N', groups: [{
        requirements: [{ id: 'N-requirements', status: 'met' }],
        path: [{ action: 'ring-repair', result: 'completed' },
          { action: 'ring-passage', result: 'crossed', shipId: 'icebreaker', fuelSpent: 5 },
          { action: 'sabotage-ring', result: 'completed' }],
        humanCalls: [{ id: 'ring-far-side-sabotage', cycle: 3 }] }] } });
    const fleet1 = sessionDebriefProjection(session().debriefSnapshot, { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'] });
    expect(fleet1).toMatchObject({ candidate: { groups: [{
      requirements: [{ id: 'O-requirements', status: 'met' }],
      rolls: [{ id: 'aegis', result: 'success' }, { id: 'dione', result: 'success' },
        { id: 'aegis-die', face: 6, result: 'success' }, { id: 'dione-die', face: 6, result: 'success' }],
      path: [{ action: 'nebula-jump', result: 'reached', shipId: 'aegis', fuelSpent: 6 },
        { action: 'nebula-jump', result: 'reached', shipId: 'dione', fuelSpent: 8 }] }] } });
    expect(JSON.stringify(fleet1)).not.toMatch(/icebreaker/);
    // 613-A-parity: fleet 1 rolled its dice in the open; the Ring group read none of them.
    expect(fleet1).toMatchObject({ candidate: { groups: [{ rolls: expect.arrayContaining([
      { id: 'aegis-die', face: 6, result: 'success' }, { id: 'dione-die', face: 6, result: 'success' }]) }] } });
    const ringGroup = sessionDebriefProjection(session().debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['icebreaker'] });
    expect(JSON.stringify(ringGroup)).not.toMatch(/aegis|dione|"face"/);
    const gm = sessionDebriefProjection(session().debriefSnapshot, { groupId: 'gm', vesselIds: [], gm: true });
    expect(gm).toMatchObject({ candidate: { groups: expect.arrayContaining([expect.objectContaining({ groupId: 'fleet-1',
      rolls: expect.arrayContaining([{ id: 'aegis-die', face: 6, result: 'success', audience: 'members' },
        { id: 'dione-die', face: 6, result: 'success', audience: 'members' }]) })]) } });
  });
});

// 613-A-parity: at the table each ship rolls its Deep Nebula die in the open,
// in front of its fleet; only the scouting bonus the facilitator accrued stays
// secret until the jump (Away Mission booklet, O — Deep Nebula, facilitator
// note). The crew and the rest of its fleet group read each committed face;
// the hidden bonus, the earlier-loss count and the total never reach them, and
// a reader outside the fleet group reads nothing.
describe('Each ship rolls its Deep Nebula die in the open (613-A-parity)', () => {
  const HIDDEN = /scout|modifier|threshold|total|priorLoss/i;

  it('tells the jumping crew its own die face with the outcome, never the hidden bonus', async () => {
    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 4);

    const reply = await attempt('admiral-1');

    expect(reply).toMatchObject({ status: 'committed', shipId: 'aegis', outcome: 'reached', face: 4 });
    expect(JSON.stringify(reply)).not.toMatch(HIDDEN);
    // A later retry by the same crew hears the same committed face again.
    const recovered = await attempt('admiral-1', { requestId: 'nebula-aegis-2', expectedRevision: 3 });
    expect(recovered).toMatchObject({ status: 'recovered', outcome: 'reached', face: 4 });
    expect(JSON.stringify(recovered)).not.toMatch(HIDDEN);
  });

  it('shows every ship of the fleet group each committed face, as the room sees it, without the hidden bonus', async () => {
    scoutMarker('scan-1');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');

    const otherShip = await getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'dione-1'));
    expect(otherShip).toMatchObject({ ships: [
      { shipId: 'aegis', status: 'lost', result: { outcome: 'lost', face: 2, fuelSpent: 6, cycle: 4 } },
      { shipId: 'dione', status: 'awaiting' },
    ] });
    expect(otherShip).not.toHaveProperty('private');
    expect(JSON.stringify(otherShip)).not.toMatch(HIDDEN);
  });

  it('gives a player outside the fleet group, or outside the session, nothing', async () => {
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: [], memberUids: ['outsider-1'] });
    put('sessions/s1/players/outsider-1', {
      uid: 'outsider-1', role: 'player', connected: true, fleetGroupId: 'fleet-2',
      assignedRoleId: 'quellon-captain', seatId: 'quellon-captain', activeConsoleRoleId: 'quellon-captain',
    });

    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'outsider-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1', groupId: 'fleet-1' }, 'outsider-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'stranger-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });

  // S7 (risk review 2): a player who joined mid-split with no role waits in
  // fleet 1 only as a holding place (#649/#654) and belongs to no part, so they
  // read none of its faces; fleet 1's placed crew still read them.
  it('gives a member held for placement mid-split no face, while the placed crew still reads it', async () => {
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    put('sessions/s1', { ...mock.documents.get('sessions/s1'), fleetPartitionRevision: 1 });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['admiral-1', 'dione-1', 'newcomer-1'],
    });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: [], memberUids: [] });
    put('sessions/s1/players/newcomer-1', {
      uid: 'newcomer-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
      assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null,
    });

    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'newcomer-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'dione-1'))).resolves.toMatchObject({
      ships: [{ shipId: 'aegis', result: { outcome: 'lost', face: 2 } }, { shipId: 'dione' }] });
  });

  it('keeps each open face in its fleet group\'s debrief, and only there', async () => {
    scoutMarker('scan-1');
    scoutMarker('scan-2');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    mock.randomInt.mockImplementation(() => 6);
    await attemptDione();

    const debrief = session().debriefSnapshot;
    const member = sessionDebriefProjection(debrief, { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'] });
    expect(member).toMatchObject({ candidate: { groups: [{ rolls: expect.arrayContaining([
      { id: 'aegis-die', face: 2, result: 'failure' }, { id: 'dione-die', face: 6, result: 'success' },
    ]) }] } });
    expect(JSON.stringify(member)).not.toMatch(HIDDEN);
    expect(sessionDebriefProjection(debrief, { groupId: 'fleet-2', vesselIds: ['quellon'] })?.candidate)
      .toEqual({ code: 'O', groups: [] });
  });
});

// #613 loss face: once its ship is lost, the crew's console shows the loss
// screen, which reads the member session, not the Nebula panel. That read
// carries the crew's own open face, never the hidden calculation.
describe('The crew of a ship lost in the Nebula reads the face that lost it (#613)', () => {
  const SECRET = /scout|modifier|threshold|total|priorLoss|"die"/i;
  const memberRead = async (uid: string) =>
    ((await getCurrentMemberSession.run(call({ sessionId: 's1' }, uid))) as { session: Fields }).session;

  it('gives the lost ship\'s crew its own face and printed rules edition, with no secret field', async () => {
    scoutMarker('scan-1');
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');

    const lostCrew = await memberRead('admiral-1');
    expect(lostCrew.currentMemberNebulaLoss).toEqual({ shipId: 'aegis', face: 2, edition: 'home' });
    expect(JSON.stringify(lostCrew.currentMemberNebulaLoss)).not.toMatch(SECRET);
  });

  it('names the Deluxe edition the loss was rolled under', async () => {
    put('sessions/s1/serverState/candidates', { edition: 'deluxe' });
    mock.randomInt.mockImplementation(() => 3);
    await attempt('admiral-1');

    expect((await memberRead('admiral-1')).currentMemberNebulaLoss)
      .toEqual({ shipId: 'aegis', face: 3, edition: 'deluxe' });
  });

  it('gives no loss face to a crew whose ship is still in play, or reached New Eden', async () => {
    mock.randomInt.mockImplementation(() => 2);
    await attempt('admiral-1');
    expect(await memberRead('dione-1')).not.toHaveProperty('currentMemberNebulaLoss');

    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5', 'scan-6', 'scan-7']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 6);
    await attemptDione();
    expect(await memberRead('dione-1')).not.toHaveProperty('currentMemberNebulaLoss');
  });
});

// #645 M1: an ended role (awaiting a re-role, or the Wolf Commander, who serves no vessel)
// no longer serves the part, so the server refuses it the part's Deep Nebula workspace, and the
// refusal names no coordinate or ship of that part (#660).
describe('An ended role reads no part\'s Deep Nebula workspace (#645)', () => {
  function seedEnded(fields: Fields): void {
    put('sessions/s1/players/ended-1', { uid: 'ended-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
      assignedRoleId: 'dione-captain', seatId: null, activeConsoleRoleId: null, ...fields });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'dione'],
      memberUids: ['admiral-1', 'dione-1', 'ended-1'] });
  }

  it.each([
    ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('refuses a member who is %s, naming none of the part\'s details', async (_state, fields) => {
    seedEnded(fields);

    const outcome = await getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'ended-1'))
      .then((workspace: unknown) => ({ read: workspace }), (error: { code: string; message: string }) => error);

    expect(outcome).toMatchObject({ code: 'permission-denied' });
    expect(JSON.stringify(outcome)).not.toMatch(new RegExp(`${NEBULA}|aegis|dione`, 'i'));
    // #645 N5: the mocked HttpsError's message is not enumerable, so the line above never sees it.
    const { message } = outcome as { message?: unknown };
    expect(message).toBe('Deep Nebula results are only for roles that serve a ship.');
    expect(String(message)).not.toMatch(new RegExp(`${NEBULA}|aegis|dione`, 'i'));
  });

  it('still gives the serving crew of the same part its workspace', async () => {
    seedEnded({ replacementRoleId: 'wolf-commander' });

    await expect(getNebulaJumpWorkspace.run(call({ sessionId: 's1' }, 'dione-1')))
      .resolves.toMatchObject({ ships: [{ shipId: 'aegis' }, { shipId: 'dione' }] });
  });
});

// #679: the stored airspace stays lifted after the Coordination deadline until the
// facilitator advances the cycle, so an ordinary player Nebula jump closes by the server clock.
describe('attemptNebulaJump closes an ordinary player attempt with the Coordination deadline (#679)', () => {
  afterEach(() => vi.useRealTimers());

  function clockAt(instant: string, timerPause?: Fields): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    patchSession({ turnPhase: {
      turn: 4, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      ...(timerPause ? { timerPause } : {}),
    } });
  }

  function readyToReach(): void {
    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 4);
  }

  it.each([
    ['exactly at the deadline', '2026-09-06T12:20:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-06T12:25:00.000Z'],
  ])('refuses a player attempt that arrives %s without a roll or write', async (_label, instant) => {
    readyToReach();
    clockAt(instant);
    const before = structuredClone(session());
    await expect(attempt('admiral-1')).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Jump is only available during Coordination Phase.',
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(before);
    expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
  });

  // #660 census 1: the crew rule still runs after the receipt, so a crew member who lost the
  // ship reads back their attempt, but a new command meets it before the phase and deadline.
  it('refuses another ship\'s crew inside the window and after the deadline without a roll or write', async () => {
    readyToReach();
    clockAt('2026-09-06T12:19:59.999Z');
    const before = structuredClone(session());
    await expect(attempt('dione-1')).rejects.toMatchObject({ code: 'permission-denied' });
    clockAt('2026-09-06T12:25:00.000Z');
    await expect(attempt('dione-1', { requestId: 'dione-late-nebula' })).rejects.toMatchObject({
      code: 'permission-denied', message: 'An active role aboard this ship is required.',
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session().shipJumpStates).toEqual(before.shipJumpStates);
    expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
  });

  it('commits a player attempt inside the server transaction a millisecond before the deadline', async () => {
    readyToReach();
    clockAt('2026-09-06T12:19:59.999Z');
    await expect(attempt('admiral-1')).resolves.toMatchObject({ status: 'committed', outcome: 'reached' });
    expect(session()).toMatchObject({ shipJumpStates: { aegis: { lastJumpTurn: 4 } } });
  });

  it('keeps a player attempt open while a hold freezes time left past the old deadline', async () => {
    readyToReach();
    clockAt('2026-09-06T12:40:00.000Z',
      { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T12:15:00.000Z' });
    await expect(attempt('admiral-1')).resolves.toMatchObject({ status: 'committed', outcome: 'reached' });
  });

  it('leaves the facilitator\'s attempt unchanged after the deadline', async () => {
    readyToReach();
    put('sessions/s1/gmInstances/gm-bridge/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'gm-bridge', uid: 'gm-1', shipId: 'aegis',
    });
    clockAt('2026-09-06T12:25:00.000Z');
    await expect(attempt('gm-1', { requestId: 'gm-late-nebula', instanceId: 'gm-bridge' }))
      .resolves.toMatchObject({ status: 'committed', outcome: 'reached' });
  });
});

// #660 census 1: the crew and part admission answers before the phase, the deadline, the pause,
// the ship's state or the Wolf attack hold, so a caller outside the ship's crew, or outside its
// part of a split fleet, learns none of them. An exact retry still replays its committed attempt.
describe('attemptNebulaJump refuses an outsider for the crew or part before anything else (#660)', () => {
  const crewRefusal = { code: 'permission-denied', message: 'An active role aboard this ship is required.' };
  const partRefusal = { code: 'permission-denied',
    message: 'Your console’s ship is with another part of the fleet. Take a scout taxi back aboard to use it.' };

  function splitAdmiralAway(): void {
    // The Admiral was carried to the Dione's part; the AEGIS stays in the other part.
    patchSession({ fleetPartitionRevision: 1 });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [] });
    put('sessions/s1/fleetGroups/fleet-2', {
      id: 'fleet-2', vesselIds: ['dione'], memberUids: ['admiral-1', 'dione-1'],
    });
    for (const uid of ['admiral-1', 'dione-1']) {
      put(`sessions/s1/players/${uid}`, { ...mock.documents.get(`sessions/s1/players/${uid}`), fleetGroupId: 'fleet-2' });
    }
  }

  const conditions: Array<[string, () => void]> = [
    ['an open Coordination window', () => undefined],
    ['Team Phase', () => patchSession({
      turnPhase: { turn: 4, airspace: { state: 'restricted', tickerActive: false, pressAccess: false } },
    })],
    ['a passed Coordination deadline', () => patchSession({
      turnPhase: {
        turn: 4, teamPhaseEndsAt: '2026-01-01T12:05:00.000Z', openAirspaceEndsAt: '2026-01-01T12:20:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
    })],
    ['a pursuit emergency pause', () => patchSession({ pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 4, openedAt: '2026-12-01T12:00:00.000Z',
    } })],
    ['the game in debrief', () => patchSession({ phase: 'debrief' })],
    ['the AEGIS in mutiny', () => patchSession({ shipUnrest: { aegis: 8 } })],
    ['a declared Wolf attack', () => put('sessions/s1/wolfAttackState/current', {
      type: 'wolf-attack-state', status: 'declared', currentStep: 'targeting', airspaceLocked: true, turn: 4,
      revision: 1, attackId: 'wolf-attack-660',
    })],
  ];

  it.each(conditions)('refuses another ship\'s crew for the crew during %s, without a roll or write', async (_label, arrange) => {
    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
    arrange();
    const before = structuredClone(session());
    await expect(attempt('dione-1')).rejects.toMatchObject(crewRefusal);
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(before);
    expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
  });

  it.each(conditions)('refuses the AEGIS crew in another part for the part during %s, without a roll or write', async (_label, arrange) => {
    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
    splitAdmiralAway();
    arrange();
    const before = structuredClone(session());
    await expect(attempt('admiral-1')).rejects.toMatchObject(partRefusal);
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(before);
    expect(mock.documents.has('sessions/s1/serverState/nebulaJumps')).toBe(false);
  });

  it.each(conditions.slice(1))('replays the crew\'s exact retry of a committed attempt during %s', async (_label, arrange) => {
    for (const id of ['scan-1', 'scan-2', 'scan-3', 'scan-4', 'scan-5']) scoutMarker(id);
    mock.randomInt.mockImplementation(() => 4);
    const committed = await attempt('admiral-1');
    expect(committed).toMatchObject({ status: 'committed', outcome: 'reached' });
    arrange();
    mock.randomInt.mockClear();
    const before = structuredClone(session());
    await expect(attempt('admiral-1')).resolves.toEqual({ ...committed, status: 'replayed' });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(session()).toEqual(before);
  });
});
