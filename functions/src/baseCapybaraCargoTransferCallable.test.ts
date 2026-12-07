import { beforeEach, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { emptySmallShipState } from './smallShip';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path });
  const collection = (path: string) => ({ path, collection: true });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: ref(path),
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const get = vi.fn(async (target: { path: string; collection?: boolean }) => {
    if (target.collection) {
      const prefix = `${target.path}/`;
      const docs = [...documents.keys()]
        .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
        .map(snapshot);
      return { docs, size: docs.length };
    }
    return snapshot(target.path);
  });
  const writePath = (target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [dottedPath, value] of Object.entries(fields)) {
      const path = dottedPath.split('.');
      let cursor = current;
      for (const part of path.slice(0, -1)) {
        const nested = cursor[part];
        cursor[part] = typeof nested === 'object' && nested !== null && !Array.isArray(nested)
          ? { ...(nested as Fields) } : {};
        cursor = cursor[part] as Fields;
      }
      cursor[path.at(-1)!] = value;
    }
    documents.set(target.path, current);
  };
  const update = vi.fn(writePath);
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const db = {
    doc: ref,
    collection,
    runTransaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
      callback({ get, update, set })),
  };
  return { documents, get, update, set, db };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: Date) {}
    static fromDate(value: Date) { return new MockTimestamp(value); }
    static now() { return new MockTimestamp(new Date()); }
    toDate() { return this.value; }
  },
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
  onCall: (_options: unknown, handler: (request: unknown) => unknown) => ({ run: handler }),
}));

import { transferBaseCapybaraCargo } from './baseCapybaraCargoTransferCallable';
import { coordinationWindowCases } from './testing/coordinationWindowCases';
import { pursuitEmergencyPauseCases } from './testing/pursuitEmergencyPauseCases';

const command = {
  sessionId: 's1', requestId: 'cargo-1', expectedCycle: 4, expectedRevision: 0,
  expectedHostShipId: 'aegis', expectedDockingRevision: 2,
  resourceId: 'materials', direction: 'load', amount: 1,
};
const request = (data: Fields, uid = 'captain') =>
  ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

function session(): Fields {
  return {
    phase: 'active', currentTurn: 4,
    turnPhase: {
      turn: 4,
      teamPhaseEndsAt: '2099-09-24T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    expansion: 'base', capybaraEnabled: true,
    activeVesselIds: ['aegis'],
    smallShipStates: {
      'capybara-small': {
        ...emptySmallShipState('capybara-small', 'aegis'), dockingRevision: 2,
      },
    },
    shipResources: {
      aegis: { ore: 7, fuel: 6, food: 5, water: 4, materials: 3, securityTeams: 2 },
    },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
  };
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  mock.db.runTransaction.mockClear();
  put('sessions/s1', session());
  put('sessions/s1/players/captain', {
    sessionId: 's1', role: 'player', connected: true,
    replacementRoleId: 'capybara-small-captain', activeConsoleRoleId: null, seatId: null,
  });
  put('sessions/s1/players/other', {
    sessionId: 's1', role: 'player', connected: true,
    replacementRoleId: null, activeConsoleRoleId: null,
  });
});

it('moves one legal cargo type atomically between the docked host and base Capybara', async () => {
  await expect(transferBaseCapybaraCargo.run(request(command))).resolves.toEqual({
    status: 'committed', sessionId: 's1', requestId: 'cargo-1', cycle: 4,
    hostShipId: 'aegis', resourceId: 'materials', direction: 'load', amount: 1,
    cargoRevision: 1,
  });

  expect(mock.documents.get('sessions/s1')).toMatchObject({
    baseCapybaraCargo: {
      revision: 1,
      inventory: { securityTeams: 0, ore: 0, fuel: 0, food: 0, water: 0, materials: 1 },
    },
    shipResources: { aegis: { materials: 2 } },
  });
  expect(mock.documents.get('sessions/s1')?.activeVesselIds).toEqual(['aegis']);
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.set).toHaveBeenCalledTimes(1);
  expect(mock.set).toHaveBeenCalledWith(
    { path: 'sessions/s1/commandReceipts/cargo-1' }, expect.objectContaining({
      fingerprint: expect.objectContaining({ action: 'transfer-base-capybara-cargo', actorUid: 'captain' }),
      result: expect.objectContaining({ status: 'committed', cargoRevision: 1 }),
    }),
  );
  expect([...mock.documents.keys()].some((path) => path.includes('/events/'))).toBe(false);
});

it('unloads only held cargo to the current host and replays without a second write', async () => {
  const seededSession = mock.documents.get('sessions/s1')!;
  seededSession.baseCapybaraCargo = {
    revision: 8,
    inventory: { securityTeams: 0, ore: 0, fuel: 0, food: 0, water: 0, materials: 3 },
  };
  const unload = { ...command, requestId: 'cargo-unload', expectedRevision: 8, direction: 'unload', amount: 2 };
  const committed = await transferBaseCapybaraCargo.run(request(unload)) as Fields;
  expect(committed).toMatchObject({ status: 'committed', cargoRevision: 9, hostShipId: 'aegis' });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    baseCapybaraCargo: { revision: 9, inventory: { materials: 1 } },
    shipResources: { aegis: { materials: 5 } },
  });

  const writes = mock.update.mock.calls.length + mock.set.mock.calls.length;
  const currentSession = mock.documents.get('sessions/s1')!;
  currentSession.smallShipStates = {
    'capybara-small': {
      ...emptySmallShipState('capybara-small', 'aegis'), dockingRevision: 2, unrest: 8,
      mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
    },
  };
  await expect(transferBaseCapybaraCargo.run(request(unload))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writes);

  await expect(transferBaseCapybaraCargo.run(request({
    ...unload, requestId: 'cargo-locked', expectedRevision: 9, amount: 1,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/mutiny.*new captain/i),
  });
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
});

it.each([
  ['non-player', { role: 'gm' }],
  ['disconnected player', { connected: false }],
  ['historical Captain', { replacementRoleId: 'gorgoneion-captain' }],
  ['pending replacement Captain', { replacementStatus: 'awaiting-re-role' }],
  ['conflicting active console', { activeConsoleRoleId: 'admiral' }],
  ['replacement Captain with a core seat', { seatId: 'admiral' }],
  ['replacement Captain with missing seat authority', { seatId: undefined }],
] as const)('denies a %s before any ledger write', async (_label, patch) => {
  Object.assign(mock.documents.get('sessions/s1/players/captain')!, patch);
  await expect(transferBaseCapybaraCargo.run(request(command))).rejects.toMatchObject({
    code: 'permission-denied',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('fails closed if duplicate replacement-role custody exists', async () => {
  put('sessions/s1/players/second-captain', {
    sessionId: 's1', role: 'player', connected: true,
    replacementRoleId: 'capybara-small-captain', activeConsoleRoleId: null,
  });
  await expect(transferBaseCapybaraCargo.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  ['inactive session', (stored: Fields) => { stored.phase = 'debrief'; }],
  ['wrong mode', (stored: Fields) => { stored.expansion = 'capybara'; }],
  ['disabled base Capybara', (stored: Fields) => { stored.capybaraEnabled = false; }],
  ['unknown mode', (stored: Fields) => { delete stored.expansion; }],
  ['Team phase', (stored: Fields) => { stored.turnPhase = { turn: 4, airspace: { state: 'restricted' } }; }],
  ['unknown phase', (stored: Fields) => { delete stored.turnPhase; }],
  ['expired Coordination window', (stored: Fields) => {
    (stored.turnPhase as Fields).openAirspaceEndsAt = '2000-01-01T00:00:00.000Z';
  }],
  ['paused Coordination window with no time left', (stored: Fields) => {
    (stored.turnPhase as Fields).timerPause = {
      window: 'open', remainingMs: 0, pausedAt: '2099-09-24T12:01:00.000Z',
    };
  }],
  ['malformed Coordination clock', (stored: Fields) => {
    (stored.turnPhase as Fields).openAirspaceEndsAt = 'not-a-timestamp';
  }],
  ['stale cycle', (stored: Fields) => { stored.currentTurn = 5; }],
  ['old request cycle', (stored: Fields) => {
    stored.currentTurn = 5;
    stored.turnPhase = { turn: 5, airspace: { state: 'lifted' } };
  }],
  ['inactive host vessel', (stored: Fields) => { stored.activeVesselIds = ['dione']; }],
  ['mixed expansion ship', (stored: Fields) => { stored.activeVesselIds = ['aegis', 'capybara']; }],
  ['malformed active-vessel list', (stored: Fields) => { stored.activeVesselIds = ['aegis', 'rogue']; }],
  ['Capybara inserted into core roster', (stored: Fields) => { stored.activeVesselIds = ['aegis', 'capybara-small']; }],
  ['missing Capybara state', (stored: Fields) => { stored.smallShipStates = {}; }],
  ['undocked small ship', (stored: Fields) => {
    stored.smallShipStates = { 'capybara-small': emptySmallShipState('capybara-small') };
  }],
  ['malformed Capybara state', (stored: Fields) => {
    (stored.smallShipStates as Fields)['capybara-small'] = {
      ...(stored.smallShipStates as Fields)['capybara-small'] as Fields,
      unrecognizedAdmissionField: true,
    };
  }],
  ['malformed sibling small-ship state', (stored: Fields) => {
    (stored.smallShipStates as Fields).warrior = { id: 'warrior', hostShipId: 'aegis' };
  }],
  ['stale dock expectation', (stored: Fields) => {
    (stored.smallShipStates as Fields)['capybara-small'] = {
      ...(stored.smallShipStates as Fields)['capybara-small'] as Fields,
      dockingRevision: 3,
    };
  }],
  ['missing host inventory', (stored: Fields) => { stored.shipResources = {}; }],
  ['destroyed docked host', (stored: Fields) => {
    (stored.shipDamage as Fields).aegis = { damagedSystemIds: [], destroyed: true };
  }],
  ['missing docked-host damage', (stored: Fields) => { stored.shipDamage = {}; }],
  ['malformed docked-host damage', (stored: Fields) => {
    (stored.shipDamage as Fields).aegis = { damagedSystemIds: ['rogue-system'], destroyed: false };
  }],
  ['malformed host inventory', (stored: Fields) => {
    (stored.shipResources as Fields).aegis = { ore: 7, fuel: 6, food: 5, water: 4, materials: 3, securityTeams: 2, scrap: 0 };
  }],
] as const)('rejects %s before mutation', async (_label, change) => {
  change(mock.documents.get('sessions/s1')!);
  await expect(transferBaseCapybaraCargo.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('returns a minimal request-bound stale revision without mutation or a receipt', async () => {
  const currentSession = mock.documents.get('sessions/s1')!;
  currentSession.baseCapybaraCargo = {
    revision: 1,
    inventory: { securityTeams: 0, ore: 0, fuel: 0, food: 0, water: 0, materials: 1 },
  };
  const before = structuredClone(currentSession);
  const staleCommand = { ...command, requestId: 'stale', expectedRevision: 0 };

  await expect(transferBaseCapybaraCargo.run(request(staleCommand))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId: 'stale',
    expectedCycle: 4, currentCycle: 4,
    expectedHostShipId: 'aegis', currentHostShipId: 'aegis',
    expectedDockingRevision: 2, currentDockingRevision: 2,
    resourceId: 'materials', direction: 'load', amount: 1,
    expectedRevision: 0, currentCargoRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toEqual(before);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  ['ended session phase', (stored: Fields) => { stored.phase = 'debrief'; }, () => {}],
  ['changed cycle', (stored: Fields) => {
    stored.currentTurn = 5;
    (stored.turnPhase as Fields).turn = 5;
  }, () => {}],
  ['closed Coordination', (stored: Fields) => {
    (stored.turnPhase as Fields).airspace = { state: 'restricted' };
  }, () => {}],
  ['changed host', (stored: Fields) => {
    ((stored.smallShipStates as Fields)['capybara-small'] as Fields).hostShipId = 'dione';
  }, () => {}],
  ['changed docking revision', (stored: Fields) => {
    ((stored.smallShipStates as Fields)['capybara-small'] as Fields).dockingRevision = 3;
  }, () => {}],
  ['changed vessel mode', (stored: Fields) => { stored.expansion = 'capybara'; }, () => {}],
  ['unadmitted base Capybara', (stored: Fields) => { stored.activeVesselIds = []; }, () => {}],
  ['unavailable source amount', (stored: Fields) => {
    ((stored.shipResources as Fields).aegis as Fields).materials = 0;
  }, () => {}],
  ['unavailable destination capacity', (stored: Fields) => {
    ((stored.baseCapybaraCargo as Fields).inventory as Fields).materials = Number.MAX_SAFE_INTEGER;
  }, () => {}],
  ['destroyed host', (stored: Fields) => {
    ((stored.shipDamage as Fields).aegis as Fields).destroyed = true;
  }, () => {}],
  ['changed Captain role', () => {}, (actor: Fields) => { actor.replacementRoleId = 'gorgoneion-captain'; }],
] as const)('fails closed for a stale request when %s', async (_label, changeSession, changeActor) => {
  const currentSession = mock.documents.get('sessions/s1')!;
  currentSession.baseCapybaraCargo = {
    revision: 1,
    inventory: { securityTeams: 0, ore: 0, fuel: 0, food: 0, water: 0, materials: 1 },
  };
  changeSession(currentSession);
  changeActor(mock.documents.get('sessions/s1/players/captain')!);
  const before = structuredClone(currentSession);

  await expect(transferBaseCapybaraCargo.run(request({ ...command, requestId: 'stale', expectedRevision: 0 })))
    .rejects.toMatchObject({ code: expect.stringMatching(/failed-precondition|permission-denied/) });
  expect(mock.documents.get('sessions/s1')).toEqual(before);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects future revisions and overdraw without persisting a partial ledger', async () => {
  await expect(transferBaseCapybaraCargo.run(request({ ...command, requestId: 'future', expectedRevision: 1 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(transferBaseCapybaraCargo.run(request({ ...command, requestId: 'overdraw', amount: 4 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects cross-actor and payload collisions without exposing a result', async () => {
  await transferBaseCapybaraCargo.run(request(command));
  const changed = { ...command, direction: 'unload', amount: 1 };
  await expect(transferBaseCapybaraCargo.run(request(changed))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  await expect(transferBaseCapybaraCargo.run(request(command, 'other'))).rejects.toMatchObject({
    code: 'permission-denied',
  });
  const writes = mock.update.mock.calls.length + mock.set.mock.calls.length;
  expect(writes).toBe(2);
});

it('fails closed on an existing malformed shared command receipt', async () => {
  put('sessions/s1/commandReceipts/cargo-1', { fingerprint: 'malformed', result: { secret: true } });
  await expect(transferBaseCapybaraCargo.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('fails closed when a matching receipt contains a result for a different transfer', async () => {
  await transferBaseCapybaraCargo.run(request(command));
  const receipt = mock.documents.get('sessions/s1/commandReceipts/cargo-1')!;
  (receipt.result as Fields).amount = 2;
  const writes = mock.update.mock.calls.length + mock.set.mock.calls.length;
  await expect(transferBaseCapybaraCargo.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
});

it.each([
  ['unknown resource', { resourceId: 'scrap' }],
  ['fractional amount', { amount: 1.5 }],
  ['zero amount', { amount: 0 }],
  ['invalid direction', { direction: 'sideways' }],
  ['invalid docking revision', { expectedDockingRevision: -1 }],
] as const)('rejects %s before starting a transaction', async (_label, patch) => {
  await expect(transferBaseCapybaraCargo.run(request({ ...command, ...patch }))).rejects.toMatchObject({
    code: 'invalid-argument',
  });
  expect(mock.db.runTransaction).not.toHaveBeenCalled();
});

it.each([
  ['an escaping base Capybara Captain', { escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'destroyed-1', revision: 2, fleeRequestId: 'flee-1' } }],
  ['a kicked base Capybara Captain', { kickedAt: 'kicked' }],
  ['a disconnected base Capybara Captain', { connected: false }],
  ['a base Capybara Captain with stale presence', { lastSeenAt: Timestamp.fromDate(new Date(Date.now() - 60_000)) }],
] as const)('refuses %s before writing', async (_label, change) => {
  Object.assign(mock.documents.get('sessions/s1/players/captain')!, change);
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(transferBaseCapybaraCargo.run(request(command))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only the connected current base Capybara Captain may transfer cargo.',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('refuses a non-holder\'s first request with the base Capybara Captain refusal it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; authorize/the step still refuses a non-holder.
  put('sessions/s1/players/doctor-holder', {
    sessionId: 's1', role: 'player', connected: true, lastSeenAt: Timestamp.fromDate(new Date()),
    assignedRoleId: 'doctor', replacementRoleId: null, seatId: 'doctor', activeConsoleRoleId: 'doctor',
  });

  await expect(transferBaseCapybaraCargo.run(request({ ...command, requestId: 'non-holder-first' }, 'doctor-holder')))
    .rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the connected current base Capybara Captain may transfer cargo.',
    });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/non-holder-first')).toBe(false);
});

// The Capybara Captain moves cargo only from the docked host's part of a split
// fleet: a scout taxi that carried the Captain away leaves the hold behind (#647).
it('refuses Cargo Transfer from a Captain in another part of a split fleet than the docked craft (#647)', async () => {
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['other'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['captain'] });

  await expect(transferBaseCapybaraCargo.run(request(command)))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('advances the vessel action revision of the cargo host only (#623)', async () => {
  (mock.documents.get('sessions/s1') as Fields).vesselActionRevisions = { aegis: 4, dione: 9 };
  await expect(transferBaseCapybaraCargo.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')?.vesselActionRevisions).toEqual({ aegis: 5, dione: 9 });
});

// #679 round 7: the hold-aware Coordination window, shared with the other timed console callables.
coordinationWindowCases({
  name: 'Base Capybara cargo transfer', mock,
  run: (data, uid) => transferBaseCapybaraCargo.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #679 round 11: the pursuit emergency pause refuses a new request as every other crew action does.
pursuitEmergencyPauseCases({
  name: 'Base Capybara cargo transfer', mock,
  run: (data, uid) => transferBaseCapybaraCargo.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});
