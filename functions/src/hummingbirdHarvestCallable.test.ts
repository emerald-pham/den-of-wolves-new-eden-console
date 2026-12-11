import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const cryptoMock = vi.hoisted(() => ({ randomInt: vi.fn(), randomUUID: vi.fn() }));
vi.mock('node:crypto', () => cryptoMock);

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: { path },
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  // A fleet-group collection read answers with every stored group (#647).
  const collection = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map(snapshot) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? collection(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'shuttleCargo.hummingbird') {
        current.shuttleCargo = { ...(current.shuttleCargo as Fields ?? {}), hummingbird: value };
      } else current[key] = value;
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, update, set }));
  return { documents, get, update, set, runTransaction, db: { doc: ref, collection: ref, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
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

import { allocateHummingbirdHarvest, rollHummingbirdHarvest } from './index';

const rollRequest = {
  sessionId: 's1', requestId: 'hummingbird-roll-1', expectedRevision: 0,
};

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function resetFixture(): void {
  mock.documents.clear();
  mock.get.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  mock.runTransaction.mockClear();
  mock.runTransaction.mockImplementation(async (callback) => callback({
    get: mock.get, update: mock.update, set: mock.set,
  }));
  cryptoMock.randomInt.mockReset();
  cryptoMock.randomUUID.mockReset();
  cryptoMock.randomInt.mockReturnValueOnce(2).mockReturnValueOnce(5);
  put('sessions/s1', {
    phase: 'active', currentTurn: 1,
    activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleFuelled: { hummingbird: true },
    shuttleCargo: { hummingbird: { food: 3, water: 4 } },
    turnPhase: {
      turn: 1, teamPhaseEndsAt: new Date(Date.now() - 2_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 60_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shipResources: { quellon: { food: 10, water: 8, fuel: 3, ore: 0, materials: 0, securityTeams: 2 } },
  });
  put('sessions/s1/players/u1', {
    uid: 'u1', role: 'player', connected: true, assignedRoleId: 'quellon-explorer',
    activeConsoleRoleId: 'quellon-explorer', replacementRoleId: null, fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['u1'],
  });
}

beforeEach(resetFixture);

function dockHummingbirdWithPeer(): void {
  const session = mock.documents.get('sessions/s1')!;
  session.activeVesselIds = ['quellon', 'aegis'];
  session.shuttleDockings = [{ shuttleId: 'hummingbird', shipId: 'aegis', dockedAt: 'SESSION START' }];
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['quellon', 'aegis'];
}

function settleCandidateVessel(shipId: string): void {
  mock.documents.get('sessions/s1')!.candidateVesselOutcomes = {
    [shipId]: {
      code: 'O', groupId: 'fleet-1', shipId, sourceId: 'candidate-o-3131', cycle: 1, outcome: 'crossed',
    },
  };
}

function settleExplorer(): void {
  mock.documents.get('sessions/s1/players/u1')!.candidateDisposition = {
    code: 'O', outcome: 'crossed', cycle: 1,
  };
}

it('denies a fresh Hummingbird harvest roll before RNG when Quellon is in mutiny', async () => {
  mock.documents.get('sessions/s1')!.shipUnrest = { quellon: 8 };
  await expect(rollHummingbirdHarvest.run(request(rollRequest)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/hummingbirdHarvests/u1')).toBe(false);
});

// #691: the fixture is cycle 1. Before any maintenance step the session holds no shuttle fuel
// record. Harvesting needs fuel, so the roll is refused before any dice, and says it needs fuel.
it('refuses a Hummingbird harvest roll for want of fuel before any maintenance stored a fuel record (#691)', async () => {
  delete mock.documents.get('sessions/s1')!.shuttleFuelled;
  await expect(rollHummingbirdHarvest.run(request(rollRequest))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Hummingbird must be fuelled during the Team Phase first.',
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// #647: a scout taxi carried the Explorer to AEGIS's part, where Hummingbird is docked; Quellon stayed behind.
it('refuses a Hummingbird harvest roll from a console a scout taxi carried into another part of a split fleet (#647)', async () => {
  dockHummingbirdWithPeer();
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['quellon'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', {
    id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['u1'], memberShipIds: { u1: 'aegis' },
  });
  mock.documents.get('sessions/s1/players/u1')!.fleetGroupId = 'fleet-2';
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'hummingbird-remote-console' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rolls private server dice once and replays the exact roll without new randomness', async () => {
  const first = await rollHummingbirdHarvest.run(request(rollRequest));
  expect(first).toMatchObject({
    status: 'committed', harvest: { status: 'pending', rolls: [2, 5], revision: 1, hostShipId: 'quellon' },
  });
  expect(cryptoMock.randomInt).toHaveBeenCalledTimes(2);
  cryptoMock.randomInt.mockClear();
  mock.documents.get('sessions/s1')!.turnPhase = {
    turn: 1, teamPhaseEndsAt: new Date(Date.now() - 2_000).toISOString(),
    openAirspaceEndsAt: new Date(Date.now() - 1_000).toISOString(),
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };

  const replay = await rollHummingbirdHarvest.run(request(rollRequest));
  expect(replay).toMatchObject({ status: 'replayed', harvest: { rolls: [2, 5], revision: 1 } });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toMatchObject({
    status: 'pending', rolls: [2, 5], ownerUid: 'u1',
  });
});

it.each(['explorer', 'quellon', 'aegis'] as const)(
  'denies a fresh Hummingbird roll when the %s authority has settled', async (scope) => {
    dockHummingbirdWithPeer();
    if (scope === 'explorer') settleExplorer();
    else settleCandidateVessel(scope);
    cryptoMock.randomInt.mockClear(); mock.set.mockClear(); mock.update.mockClear();

    await expect(rollHummingbirdHarvest.run(request({
      ...rollRequest, requestId: `settled-${scope}-roll`,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has('sessions/s1/hummingbirdHarvests/u1')).toBe(false);
    expect(mock.documents.has(`sessions/s1/hummingbirdHarvestRequests/settled-${scope}-roll`)).toBe(false);
  },
);

it.each(['quellon', 'aegis'] as const)(
  'rechecks %s settlement in the Hummingbird roll effect transaction', async (settledShipId) => {
    dockHummingbirdWithPeer();
    let transactionCount = 0;
    mock.runTransaction.mockImplementation(async (callback) => {
      transactionCount += 1;
      if (transactionCount === 2) settleCandidateVessel(settledShipId);
      return callback({ get: mock.get, update: mock.update, set: mock.set });
    });
    mock.set.mockClear(); mock.update.mockClear();

    await expect(rollHummingbirdHarvest.run(request({
      ...rollRequest, requestId: `settled-between-tx-${settledShipId}`,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(transactionCount).toBe(2);
    expect(mock.documents.has('sessions/s1/hummingbirdHarvests/u1')).toBe(false);
    expect(mock.documents.has(`sessions/s1/hummingbirdHarvestRequests/settled-between-tx-${settledShipId}`))
      .toBe(false);
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  },
);

it('replays the exact committed Hummingbird roll after Quellon settles', async () => {
  dockHummingbirdWithPeer();
  await rollHummingbirdHarvest.run(request(rollRequest));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  settleCandidateVessel('quellon');
  settleExplorer();
  cryptoMock.randomInt.mockClear();

  await expect(rollHummingbirdHarvest.run(request(rollRequest))).resolves.toMatchObject({
    status: 'replayed', harvest: { status: 'pending', rolls: [2, 5], revision: 1 },
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('allocates only Hummingbird cargo, leaves host resources unchanged, and replays once', async () => {
  await rollHummingbirdHarvest.run(request(rollRequest));
  const result = await allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'hummingbird-allocate-1', expectedRevision: 1, foodDieIndex: 0,
  }));
  expect(result).toMatchObject({
    status: 'committed', cargo: { food: 5, water: 9 },
    harvest: { status: 'resolved', food: 2, water: 5, foodDieIndex: 0, revision: 2 },
  });
  expect(mock.documents.get('sessions/s1')?.shipResources).toEqual({
    quellon: { food: 10, water: 8, fuel: 3, ore: 0, materials: 0, securityTeams: 2 },
  });
  const writesAfterCommit = mock.update.mock.calls.length + mock.set.mock.calls.length;
  const replay = await allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'hummingbird-allocate-1', expectedRevision: 1, foodDieIndex: 0,
  }));
  expect(replay).toMatchObject({ status: 'replayed', cargo: { food: 5, water: 9 } });
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writesAfterCommit);
  cryptoMock.randomInt.mockClear();
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'second-after-resolve' })))
    .resolves.toMatchObject({ status: 'stale', harvest: { status: 'resolved', revision: 2 } });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writesAfterCommit);
});

it.each(['explorer', 'quellon', 'aegis'] as const)(
  'rejects a fresh Hummingbird allocation when the %s authority has settled', async (scope) => {
    dockHummingbirdWithPeer();
    await rollHummingbirdHarvest.run(request(rollRequest));
    if (scope === 'explorer') settleExplorer();
    else settleCandidateVessel(scope);
    const cargoBefore = structuredClone(mock.documents.get('sessions/s1')!.shuttleCargo);
    const harvestBefore = structuredClone(mock.documents.get('sessions/s1/hummingbirdHarvests/u1'));
    const writesBefore = mock.update.mock.calls.length + mock.set.mock.calls.length;
    const requestId = `settled-${scope}-allocation`;

    await expect(allocateHummingbirdHarvest.run(request({
      sessionId: 's1', requestId, expectedRevision: 1, foodDieIndex: 0,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writesBefore);
    expect(mock.documents.get('sessions/s1')!.shuttleCargo).toEqual(cargoBefore);
    expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toEqual(harvestBefore);
    expect(mock.documents.has(`sessions/s1/hummingbirdHarvestRequests/${requestId}`)).toBe(false);
  },
);

it('replays the exact committed Hummingbird allocation after Quellon settles', async () => {
  dockHummingbirdWithPeer();
  await rollHummingbirdHarvest.run(request(rollRequest));
  const allocation = {
    sessionId: 's1', requestId: 'hummingbird-allocate-1', expectedRevision: 1, foodDieIndex: 0,
  };
  await allocateHummingbirdHarvest.run(request(allocation));
  const writes = mock.update.mock.calls.length + mock.set.mock.calls.length;
  settleCandidateVessel('quellon');
  settleExplorer();

  await expect(allocateHummingbirdHarvest.run(request(allocation))).resolves.toMatchObject({
    status: 'replayed', cargo: { food: 5, water: 9 },
  });
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
});

it('fails closed on malformed candidate vessel availability before rolling', async () => {
  mock.documents.get('sessions/s1')!.candidateVesselOutcomes = {
    quellon: { code: 'O', groupId: 'fleet-1', shipId: 'quellon', sourceId: 'candidate-o-3131', cycle: 1 },
  };
  cryptoMock.randomInt.mockClear(); mock.set.mockClear(); mock.update.mockClear();

  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'malformed-settlement' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/hummingbirdHarvests/u1')).toBe(false);
  expect(mock.documents.has('sessions/s1/hummingbirdHarvestRequests/malformed-settlement')).toBe(false);
});

it('denies wrong actor, wrong phase, stale docking, and a second same-turn harvest without writes', async () => {
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'stale-initial', expectedRevision: 4 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toBeUndefined();
  await expect(rollHummingbirdHarvest.run(request(rollRequest, 'u2')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  mock.documents.get('sessions/s1/players/u1')!.activeConsoleRoleId = 'quellon-captain';
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'wrong-role' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  mock.documents.get('sessions/s1/players/u1')!.activeConsoleRoleId = 'quellon-explorer';
  mock.documents.get('sessions/s1')!.turnPhase = { airspace: { state: 'restricted' } };
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'wrong-phase' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1')!.turnPhase = {
    airspace: { state: 'lifted', tickerActive: true, pressAccess: false }, turn: 1,
    teamPhaseEndsAt: new Date(Date.now() - 2_000).toISOString(),
    openAirspaceEndsAt: new Date(Date.now() + 60_000).toISOString(),
  };
  await rollHummingbirdHarvest.run(request(rollRequest));
  mock.documents.get('sessions/s1')!.shuttleDockings = [
    { shuttleId: 'hummingbird', shipId: 'dione', dockedAt: 'NOW' },
  ];
  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'stale-docking', expectedRevision: 1, foodDieIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1')!.shuttleDockings = [
    { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'NOW' },
  ];
  cryptoMock.randomInt.mockClear();
  const writes = mock.update.mock.calls.length + mock.set.mock.calls.length;
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'second-roll' })))
    .resolves.toMatchObject({ status: 'stale', harvest: { status: 'pending', revision: 1 } });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
});

// #651: a Wolf attack on one part of a split fleet restricts the one session
// airspace; the scouting-phase gate reads the spared part's open airspace.
function declareSplitAttack(targetGroupVesselIds: unknown): void {
  (mock.documents.get('sessions/s1')!.turnPhase as Fields).airspace =
    { state: 'restricted', tickerActive: true, pressAccess: false };
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', attackId: 'attack-1', turn: 1, airspaceLocked: true,
    targetGroupId: 'fleet-9', targetGroupVesselIds,
  });
}

it('rolls and allocates a Hummingbird harvest in the part of a split fleet a Wolf attack spares (#651)', async () => {
  declareSplitAttack(['aegis']);
  await expect(rollHummingbirdHarvest.run(request(rollRequest)))
    .resolves.toMatchObject({ status: 'committed', harvest: { status: 'pending', hostShipId: 'quellon' } });
  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'hummingbird-allocate-1', expectedRevision: 1, foodDieIndex: 0,
  }))).resolves.toMatchObject({ status: 'committed', harvest: { status: 'resolved' } });
});

it('still refuses a Hummingbird roll before RNG in the attacked part of a split fleet (#651)', async () => {
  declareSplitAttack(['quellon']);
  cryptoMock.randomInt.mockClear();
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'held-part' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Coordination Phase/) });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toBeUndefined();
});

// Batch A risk review 4, S1: coverage for an existing guard. The allocation's
// registry row admits Wolf attacks, so its own Scouting gate is the only check
// that holds a roll drawn in open airspace once an attack restricts the part.
it('refuses to allocate a pending roll once a Wolf attack holds the host\'s part of a split fleet (#651)', async () => {
  await expect(rollHummingbirdHarvest.run(request(rollRequest)))
    .resolves.toMatchObject({ status: 'committed', harvest: { status: 'pending', hostShipId: 'quellon' } });
  const pending = structuredClone(mock.documents.get('sessions/s1/hummingbirdHarvests/u1'));
  declareSplitAttack(['quellon']);

  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'held-part-allocation', expectedRevision: 1, foodDieIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Coordination Phase/) });
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toEqual(pending);
  expect(mock.documents.has('sessions/s1/commandReceipts/held-part-allocation')).toBe(false);
});

it('checks the action phase before sampling or writing a new roll', async () => {
  mock.documents.get('sessions/s1')!.turnPhase = { airspace: { state: 'restricted' } };
  cryptoMock.randomInt.mockClear();

  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'outside-phase' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toBeUndefined();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/outside-phase')).toBeUndefined();
});

const invalidHummingbirdCycles = [
  ['a phase clock from an earlier cycle', () => {
    mock.documents.get('sessions/s1')!.currentTurn = 2;
  }],
  ['a non-active lifecycle', () => {
    mock.documents.get('sessions/s1')!.phase = 'briefing';
  }],
] as const;

it.each(invalidHummingbirdCycles)('blocks a fresh roll with %s before sampling or writing', async (_label, invalidate) => {
  invalidate();
  cryptoMock.randomInt.mockClear(); mock.set.mockClear(); mock.update.mockClear();

  await expect(rollHummingbirdHarvest.run(request({
    ...rollRequest, requestId: `invalid-cycle-${String(_label).replaceAll(' ', '-')}`,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(`sessions/s1/hummingbirdHarvestRequests/invalid-cycle-${String(_label).replaceAll(' ', '-')}`))
    .toBeUndefined();
});

it.each(invalidHummingbirdCycles)('does not reveal a private stale roll with %s', async (_label, invalidate) => {
  invalidate();
  const currentTurn = mock.documents.get('sessions/s1')!.currentTurn as number;
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: currentTurn, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'private-roll', createdAt: '2026-09-27T12:00:00.000Z',
  });
  const requestId = `invalid-cycle-stale-roll-${String(_label).replaceAll(' ', '-')}`;
  mock.set.mockClear(); mock.update.mockClear(); cryptoMock.randomInt.mockClear(); mock.get.mockClear();

  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.get.mock.calls.some(([target]) => target.path.includes('/hummingbirdHarvests/'))).toBe(false);
  expect(mock.documents.get(`sessions/s1/hummingbirdHarvestRequests/${requestId}`)).toBeUndefined();
});

it.each(invalidHummingbirdCycles)('does not reveal a private stale allocation with %s', async (_label, invalidate) => {
  invalidate();
  const currentTurn = mock.documents.get('sessions/s1')!.currentTurn as number;
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: currentTurn, hostShipId: 'quellon', revision: 2,
    status: 'resolved', rolls: [2, 5], foodDieIndex: 0, food: 2, water: 5,
    requestId: 'private-allocation', createdAt: '2026-09-27T12:00:00.000Z',
    resolvedAt: '2026-09-27T12:01:00.000Z',
  });
  const requestId = `invalid-cycle-stale-allocation-${String(_label).replaceAll(' ', '-')}`;
  const cargoBefore = structuredClone(mock.documents.get('sessions/s1')!.shuttleCargo);
  mock.set.mockClear(); mock.update.mockClear(); mock.get.mockClear();

  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId, expectedRevision: 1, foodDieIndex: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.get.mock.calls.some(([target]) => target.path.includes('/hummingbirdHarvests/'))).toBe(false);
  expect(mock.documents.get('sessions/s1')!.shuttleCargo).toEqual(cargoBefore);
  expect(mock.documents.get(`sessions/s1/hummingbirdHarvestRequests/${requestId}`)).toBeUndefined();
});

it('rejects a new scouting roll when the authoritative phase clock is absent without sampling or writing', async () => {
  delete mock.documents.get('sessions/s1')!.turnPhase;
  cryptoMock.randomInt.mockClear();

  await expect(rollHummingbirdHarvest.run(request({
    ...rollRequest, requestId: 'missing-phase-clock',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/no current server phase/i),
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toBeUndefined();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/missing-phase-clock')).toBeUndefined();
});

it('checks the action phase before allocating a pending roll', async () => {
  await rollHummingbirdHarvest.run(request(rollRequest));
  const writesBefore = mock.update.mock.calls.length + mock.set.mock.calls.length;
  const cargoBefore = mock.documents.get('sessions/s1')?.shuttleCargo;
  mock.documents.get('sessions/s1')!.turnPhase = { airspace: { state: 'restricted' } };

  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'outside-phase-allocation', expectedRevision: 1, foodDieIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update.mock.calls.length + mock.set.mock.calls.length).toBe(writesBefore);
  expect(mock.documents.get('sessions/s1')?.shuttleCargo).toEqual(cargoBefore);
});

it.each([
  ['missing dockedAt', (row: Record<string, unknown>) => { delete row.dockedAt; }],
  ['blank dockedAt', (row: Record<string, unknown>) => { row.dockedAt = '  '; }],
  ['in transit', (row: Record<string, unknown>) => { row.inTransit = true; }],
  ['duplicate Hummingbird row', (row: Record<string, unknown>, rows: unknown[]) => { rows.push({ ...row }); }],
] as const)('rejects a Hummingbird docking row with %s before writing or rolling', async (_label, mutate) => {
  const session = mock.documents.get('sessions/s1')!;
  const rows = session.shuttleDockings as unknown[];
  const row = { ...(rows[0] as Record<string, unknown>) };
  mutate(row, rows);
  rows[0] = row;
  cryptoMock.randomInt.mockClear();

  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: `malformed-${String(_label).replaceAll(' ', '-')}` })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toBeUndefined();
});

it('fails closed on malformed cargo without changing the harvest receipt', async () => {
  mock.documents.get('sessions/s1')!.shuttleCargo = { hummingbird: { ore: 2 } };
  await rollHummingbirdHarvest.run(request(rollRequest));
  const before = { ...(mock.documents.get('sessions/s1/hummingbirdHarvests/u1') ?? {}) };
  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'malformed-cargo', expectedRevision: 1, foodDieIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toEqual(before);
  expect(mock.update).not.toHaveBeenCalled();

  resetFixture();
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u2', turn: 1, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'foreign-roll', createdAt: '2026-09-12T00:00:00.000Z',
  });
  cryptoMock.randomInt.mockClear();
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'foreign-state' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
});

it('uses the current active docking host and denies a removed host before writing', async () => {
  mock.documents.get('sessions/s1')!.activeVesselIds = ['quellon', 'dione'];
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['quellon', 'dione'];
  mock.documents.get('sessions/s1')!.shuttleDockings = [
    { shuttleId: 'hummingbird', shipId: 'dione', dockedAt: 'NOW' },
  ];
  const currentHost = await rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'dione-roll' }));
  expect(currentHost).toMatchObject({ harvest: { hostShipId: 'dione' } });

  resetFixture();
  mock.documents.get('sessions/s1')!.shuttleDockings = [
    { shuttleId: 'hummingbird', shipId: 'dione', dockedAt: 'NOW' },
  ];
  await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'removed-host' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/hummingbirdHarvests/u1')).toBeUndefined();
});

it('returns a same-cycle stale roll envelope before drawing dice or writing a request receipt', async () => {
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: 1, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'earlier-roll', createdAt: '2026-09-27T12:00:00.000Z',
  });
  cryptoMock.randomInt.mockClear();
  mock.set.mockClear(); mock.update.mockClear();

  await expect(rollHummingbirdHarvest.run(request({
    ...rollRequest, requestId: 'stale-roll', expectedRevision: 0,
  }))).resolves.toEqual({
    status: 'stale', requestId: 'stale-roll', sessionId: 's1',
    harvest: expect.objectContaining({
      sessionId: 's1', ownerUid: 'u1', turn: 1, hostShipId: 'quellon',
      revision: 1, status: 'pending', rolls: [2, 5], requestId: 'earlier-roll',
    }),
    actorUid: 'u1', actorRoleId: 'quellon-explorer', vesselId: 'hummingbird',
    hostShipId: 'quellon', turn: 1, phase: 'active', revision: 1,
    idempotencyKey: 'stale-roll', auditId: 'hummingbird-harvest-stale-roll',
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/stale-roll')).toBeUndefined();
});

it('returns the newer same-cycle private roll after the second CAS loses, then safely repeats the exact stale request', async () => {
  cryptoMock.randomInt.mockReset().mockImplementationOnce(() => {
    put('sessions/s1/hummingbirdHarvests/u1', {
      sessionId: 's1', ownerUid: 'u1', turn: 1, hostShipId: 'quellon', revision: 1,
      status: 'pending', rolls: [3, 4], requestId: 'concurrent-roll', createdAt: '2026-09-27T12:00:00.000Z',
    });
    return 6;
  }).mockReturnValueOnce(1);
  mock.set.mockClear(); mock.update.mockClear();
  const data = { ...rollRequest, requestId: 'race-lost-roll' };

  const stale = await rollHummingbirdHarvest.run(request(data));
  expect(stale).toMatchObject({
    status: 'stale', requestId: 'race-lost-roll',
    harvest: { status: 'pending', revision: 1, rolls: [3, 4], requestId: 'concurrent-roll' },
  });
  expect(cryptoMock.randomInt).toHaveBeenCalledTimes(2);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/race-lost-roll')).toBeUndefined();

  cryptoMock.randomInt.mockClear();
  await expect(rollHummingbirdHarvest.run(request(data))).resolves.toEqual(stale);
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('returns a same-cycle stale allocation envelope without changing cargo or writing a receipt', async () => {
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: 1, hostShipId: 'quellon', revision: 2,
    status: 'resolved', rolls: [2, 5], foodDieIndex: 0, food: 2, water: 5,
    requestId: 'prior-allocation', createdAt: '2026-09-27T12:00:00.000Z',
    resolvedAt: '2026-09-27T12:01:00.000Z',
  });
  mock.set.mockClear(); mock.update.mockClear();
  const cargoBefore = structuredClone(mock.documents.get('sessions/s1')!.shuttleCargo);

  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'stale-allocation', expectedRevision: 1, foodDieIndex: 1,
  }))).resolves.toMatchObject({
    status: 'stale', requestId: 'stale-allocation', sessionId: 's1',
    harvest: { revision: 2, status: 'resolved', rolls: [2, 5], foodDieIndex: 0, food: 2, water: 5 },
    actorUid: 'u1', actorRoleId: 'quellon-explorer', vesselId: 'hummingbird',
    hostShipId: 'quellon', turn: 1, phase: 'active', revision: 2,
    idempotencyKey: 'stale-allocation', auditId: 'hummingbird-harvest-stale-allocation',
  });
  expect(mock.documents.get('sessions/s1')!.shuttleCargo).toEqual(cargoBefore);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/stale-allocation')).toBeUndefined();
});

it.each([
  ['another actor', (): void => undefined, 'u2', 'permission-denied'],
  ['wrong console role', () => {
    mock.documents.get('sessions/s1/players/u1')!.activeConsoleRoleId = 'quellon-captain';
  }, 'u1', 'permission-denied'],
  ['missing fleet-group membership', () => {
    mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = [];
  }, 'u1', 'failed-precondition'],
  ['host outside fleet group', () => {
    mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['dione'];
  }, 'u1', 'failed-precondition'],
  ['wrong dock', () => {
    mock.documents.get('sessions/s1')!.shuttleDockings = [
      { shuttleId: 'hummingbird', shipId: 'dione', dockedAt: 'NOW' },
    ];
  }, 'u1', 'failed-precondition'],
  ['closed airspace phase', () => {
    mock.documents.get('sessions/s1')!.turnPhase = { turn: 1, airspace: { state: 'restricted' } };
  }, 'u1', 'failed-precondition'],
] as const)('does not return private stale receipt data without current %s authority', async (_label, alter, uid, code) => {
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: 1, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'private-roll', createdAt: '2026-09-27T12:00:00.000Z',
  });
  alter();
  mock.set.mockClear(); mock.update.mockClear(); cryptoMock.randomInt.mockClear();

  await expect(rollHummingbirdHarvest.run(request({
    ...rollRequest, requestId: `unauthorized-${String(_label).replaceAll(' ', '-')}`,
  }, uid))).rejects.toMatchObject({ code });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.get.mock.calls.some(([target]) => target.path.includes('/hummingbirdHarvests/'))).toBe(false);
  expect(mock.documents.get(`sessions/s1/hummingbirdHarvestRequests/unauthorized-${String(_label).replaceAll(' ', '-')}`))
    .toBeUndefined();
});

it('keeps the unresolved previous-cycle roll fail-closed without returning its dice', async () => {
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: 0, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'old-cycle-roll', createdAt: '2026-09-27T12:00:00.000Z',
  });
  cryptoMock.randomInt.mockClear(); mock.set.mockClear(); mock.update.mockClear();

  await expect(rollHummingbirdHarvest.run(request({
    ...rollRequest, requestId: 'new-cycle-roll', expectedRevision: 1,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/previous Hummingbird harvest/i),
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/new-cycle-roll')).toBeUndefined();
});

it('keeps previous-cycle pending allocation fail-closed without returning the old dice', async () => {
  put('sessions/s1/hummingbirdHarvests/u1', {
    sessionId: 's1', ownerUid: 'u1', turn: 0, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'old-cycle-roll', createdAt: '2026-09-27T12:00:00.000Z',
  });
  mock.set.mockClear(); mock.update.mockClear();
  const cargoBefore = structuredClone(mock.documents.get('sessions/s1')!.shuttleCargo);

  await expect(allocateHummingbirdHarvest.run(request({
    sessionId: 's1', requestId: 'new-cycle-allocation', expectedRevision: 1, foodDieIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1')!.shuttleCargo).toEqual(cargoBefore);
  expect(mock.documents.get('sessions/s1/hummingbirdHarvestRequests/new-cycle-allocation')).toBeUndefined();
});

it('replays a Hummingbird harvest roll receipt as the previous release (0.5.87) stored it', async () => {
  // Release 0.5.87 stored this for this exact roll of [2, 5]: its own receipt document, the
  // fingerprint fields beside the fingerprint, the reply under `reply`, and the server rolls.
  const storedAt = '2026-11-26T16:27:37.220Z';
  const fingerprint = {
    kind: 'roll', sessionId: 's1', actorUid: 'u1', expectedRevision: 0, hostShipId: 'quellon', turn: 1,
  };
  const harvest = {
    sessionId: 's1', ownerUid: 'u1', turn: 1, hostShipId: 'quellon', revision: 1, status: 'pending',
    rolls: [2, 5], requestId: 'hummingbird-roll-1', createdAt: storedAt,
  };
  const storedReply = {
    status: 'committed', requestId: 'hummingbird-roll-1', sessionId: 's1', harvest,
    actorUid: 'u1', actorRoleId: 'quellon-explorer', vesselId: 'hummingbird', hostShipId: 'quellon', turn: 1,
    phase: 'active', revision: 1, idempotencyKey: 'hummingbird-roll-1',
    auditId: 'hummingbird-harvest-hummingbird-roll-1',
  };
  const storedReceipt = {
    ...fingerprint, fingerprint, requestId: 'hummingbird-roll-1', reply: storedReply, serverRolls: [2, 5],
    createdAt: 'server-time',
  };
  const receiptPath = 'sessions/s1/hummingbirdHarvestRequests/hummingbird-roll-1';
  const harvestPath = 'sessions/s1/hummingbirdHarvests/u1';
  // The harness clock cannot reproduce the stored harvest time, so a fresh roll matches it by pattern.
  const freshAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const freshReply = { ...storedReply, harvest: { ...harvest, createdAt: freshAt } };

  // A fresh roll on this branch stores the same receipt.
  await expect(rollHummingbirdHarvest.run(request(rollRequest))).resolves.toEqual(freshReply);
  expect(mock.documents.get(receiptPath)).toEqual({ ...storedReceipt, reply: freshReply });

  // The state 0.5.87's roll left, with its receipt.
  resetFixture();
  put(harvestPath, { ...harvest, updatedAt: 'server-time' });
  put(receiptPath, structuredClone(storedReceipt));
  const stored = JSON.stringify([...mock.documents]);
  cryptoMock.randomInt.mockClear();

  // 0.5.87 answered its own retry with the stored reply marked replayed, drew no die and wrote nothing.
  await expect(rollHummingbirdHarvest.run(request(rollRequest)))
    .resolves.toEqual({ ...storedReply, status: 'replayed' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

// #679 round 4: the stored airspace stays lifted after the Coordination deadline
// until the facilitator advances the cycle, so the server clock closes a new
// Hummingbird harvest roll before any dice are drawn. An exact replay of a roll
// committed in time still replays its dice.
describe('rollHummingbirdHarvest closes a new roll with the Coordination deadline (#679)', () => {
  afterEach(() => vi.useRealTimers());

  function clockAt(instant: string, timerPause?: Fields): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mock.documents.get('sessions/s1')!.turnPhase = {
      turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      ...(timerPause ? { timerPause } : {}),
    };
  }

  it.each([
    ['exactly at the deadline', '2026-09-06T12:20:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-06T12:25:00.000Z'],
  ])('refuses a roll that arrives %s before drawing dice or writing', async (_label, instant) => {
    clockAt(instant);
    await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'late-roll' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'scouting is only available during Coordination Phase.',
    });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('still refuses another player after the deadline before drawing dice or writing', async () => {
    clockAt('2026-09-06T12:25:00.000Z');
    await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'late-stranger' }, 'u2')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('commits a millisecond before the deadline with every read before the first write, and replays the dice after the deadline', async () => {
    clockAt('2026-09-06T12:19:59.999Z');
    await expect(rollHummingbirdHarvest.run(request(rollRequest))).resolves.toMatchObject({
      status: 'committed', harvest: { rolls: [2, 5] },
    });
    const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
    expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);

    cryptoMock.randomInt.mockClear();
    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    vi.setSystemTime(new Date('2026-09-06T12:25:00.000Z'));
    await expect(rollHummingbirdHarvest.run(request(rollRequest))).resolves.toMatchObject({
      status: 'replayed', harvest: { rolls: [2, 5] },
    });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });

  it('refuses to store dice when the deadline passes between the roll check and its effect transaction', async () => {
    clockAt('2026-09-06T12:19:59.999Z');
    let transactionCount = 0;
    mock.runTransaction.mockImplementation(async (callback) => {
      transactionCount += 1;
      if (transactionCount === 2) vi.setSystemTime(new Date('2026-09-06T12:20:00.000Z'));
      return callback({ get: mock.get, update: mock.update, set: mock.set });
    });
    await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'late-effect' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'scouting is only available during Coordination Phase.',
    });
    expect(transactionCount).toBe(2);
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has('sessions/s1/hummingbirdHarvests/u1')).toBe(false);
  });

  it('keeps a roll open while a hold freezes time left past the old deadline', async () => {
    clockAt('2026-09-06T12:40:00.000Z', { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T12:15:00.000Z' });
    await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'held-roll' })))
      .resolves.toMatchObject({ status: 'committed' });
  });

  // Review R4-N1: a lifted phase with no readable clock, the shape stored before #679, is closed.
  it('refuses a roll when the stored phase has no readable clock, writing nothing', async () => {
    mock.documents.get('sessions/s1')!.turnPhase = { turn: 1, airspace: { state: 'lifted' } };
    await expect(rollHummingbirdHarvest.run(request({ ...rollRequest, requestId: 'clockless-roll' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'scouting is only available during Coordination Phase.',
    });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): the harvest fuel refusal carries the shuttle-not-fuelled reason, so the client shows
// its fuel line. The seeded cycle-1 record stores the Hummingbird as unfuelled. A wrong actor is
// refused first, without the reason; no dice are rolled and nothing is written.
describe('the Hummingbird harvest fuel refusal names fuel (#691)', () => {
  beforeEach(() => { mock.documents.get('sessions/s1')!.shuttleFuelled = { hummingbird: false }; });

  it('refuses an unfuelled harvest with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(rollHummingbirdHarvest.run(request(rollRequest))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await rollHummingbirdHarvest.run(request(rollRequest, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
