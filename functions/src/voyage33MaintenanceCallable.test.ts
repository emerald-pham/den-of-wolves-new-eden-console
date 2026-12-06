import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { emptyVoyage33MaintenanceState } from './voyage33Maintenance';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), set: vi.fn(),
  receipts: {} as Record<string, Record<string, unknown>>,
  session: {} as Record<string, unknown>,
  beforeTransaction: undefined as (() => void) | undefined, transactions: 0,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: async (callback: (tx: unknown) => unknown) => {
      mock.transactions += 1;
      mock.beforeTransaction?.();
      return callback({ get: mock.get, update: mock.update, set: mock.set });
    },
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import { runVoyage33Maintenance } from './index';

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function snapshot(fields: Record<string, unknown>, exists = true) {
  return { exists, get: (key: string) => fields[key], ref: { path: 'unused' } };
}

const base = {
  sessionId: 's1', shipId: 'voyage-33-0', instanceId: 'gm1',
  requestId: 'voyage-maint-1', action: 'begin', expectedRevision: 0, expectedDockingRevision: 0, expectedCycle: 1,
};

beforeEach(() => {
  mock.session = {
    activeVesselIds: ['aegis'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'restricted' } },
    voyage33Admission: {
      type: 'voyage-admission', sessionId: 's1', id: 'voyage-33-0', status: 'admitted',
      crisisId: 'approach-1', crisisRevision: 2, population: 40_000, unrest: 0, hostShipId: null,
      commitments: { requiresHostDocking: true, hostProvidesResources: true, maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1 },
    },
    voyage33Maintenance: emptyVoyage33MaintenanceState('aegis'),
    shipResources: { aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 } },
  };
  mock.receipts = {};
  mock.transactions = 0; mock.beforeTransaction = undefined;
  mock.get.mockReset();
  mock.update.mockReset();
  mock.set.mockReset();
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/voyage33MaintenanceRequests/')) {
      const fields = mock.receipts[path];
      return fields ? snapshot(fields) : snapshot({}, false);
    }
    if (path.includes('/players/')) return snapshot({ role: 'gm', connected: true });
    if (path.includes('/gmInstances/')) return snapshot({ uid: 'u1', connected: true, lastSeenAt: new Date() });
    return snapshot(mock.session);
  });
});

it('requires the admitted identity and atomically spends a host resource ledger', async () => {
  await expect(runVoyage33Maintenance.run(request(base))).resolves.toMatchObject({
    status: 'committed', shipId: 'voyage-33-0', hostShipId: 'aegis',
    cycle: { step: 1, revision: 1 }, actorUid: 'u1', vesselId: 'voyage-33-0',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    voyage33Maintenance: expect.objectContaining({ id: 'voyage-33-0', hostShipId: 'aegis' }),
  }));
  expect(mock.set).toHaveBeenCalledWith(expect.stringContaining('/voyage33MaintenanceRequests/voyage-maint-1'),
    expect.objectContaining({
      serverRolls: null,
      fingerprint: expect.objectContaining({ expectedDockingRevision: 0 }),
      reply: expect.objectContaining({ status: 'committed' }),
    }));
});

it('replays an exact request without spending the host a second time', async () => {
  await runVoyage33Maintenance.run(request(base));
  const receipt = mock.set.mock.calls.find(([path]) => String(path).includes('/voyage33MaintenanceRequests/'))?.[1] as Record<string, unknown>;
  mock.receipts['sessions/s1/voyage33MaintenanceRequests/voyage-maint-1'] = receipt;
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.voyage33Maintenance = {
    ...emptyVoyage33MaintenanceState('dione'), dockingRevision: 1, unrest: 8,
    mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
  };
  mock.update.mockReset();
  mock.set.mockReset();
  await expect(runVoyage33Maintenance.run(request(base))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  await expect(runVoyage33Maintenance.run(request({
    ...base, requestId: 'voyage-maint-locked', expectedDockingRevision: 1,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/mutiny.*crew captain/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('logs a Voyage 33-0 riot population loss atomically and does not repeat it on replay', async () => {
  const state = emptyVoyage33MaintenanceState('aegis');
  mock.session.voyage33Maintenance = {
    ...state, population: 10_000, unrest: 10,
    mutiny: {
      status: 'resolved', revision: 1, triggerUnrest: 8, triggeredAt: 'earlier',
      recoveredAt: 'earlier', recoveryRequestId: 'earlier-recovery', reduction: 2,
    },
    cycle: { ...state.cycle, step: 3, revision: 3, turn: 1 },
  };
  const riot = { ...base, action: 'riot', expectedRevision: 3, requestId: 'voyage-riot' };
  const result = await runVoyage33Maintenance.run(request(riot));
  const population = (result as { result: { state: { population: number } } }).result.state.population;
  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressWrites).toHaveLength(1);
  expect(pressWrites[0]?.[1]).toMatchObject({
    type: 'survivor-change', sourceId: 'voyage-33-maintenance:voyage-riot',
    cause: 'voyage-33-maintenance', vesselId: 'voyage-33-0', cycle: 1,
    fromPopulation: 10_000, toPopulation: population,
  });
  expect(pressWrites[0]?.[1]).not.toHaveProperty('actorUid');

  const receiptPath = 'sessions/s1/voyage33MaintenanceRequests/voyage-riot';
  mock.receipts[receiptPath] = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.set.mockReset();
  mock.update.mockReset();
  await expect(runVoyage33Maintenance.run(request(riot))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('returns a stale result before reading a new host ledger when docking changed at the same cycle revision', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.voyage33Maintenance = { ...emptyVoyage33MaintenanceState('dione'), dockingRevision: 1 };
  Object.defineProperty(mock.session, 'shipResources', {
    configurable: true,
    get: () => { throw new Error('host ledger read before docking CAS'); },
  });
  await expect(runVoyage33Maintenance.run(request(base))).resolves.toMatchObject({
    status: 'stale', expectedDockingRevision: 0, currentDockingRevision: 1, currentRevision: 0,
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith(expect.stringContaining('/voyage33MaintenanceRequests/voyage-maint-1'),
    expect.objectContaining({ reply: expect.objectContaining({ status: 'stale', currentDockingRevision: 1 }) }));
});

it('returns a stale result for a changed maintenance cycle and rejects a docking revision conflict', async () => {
  const state = emptyVoyage33MaintenanceState('aegis');
  mock.session.voyage33Maintenance = {
    ...state, cycle: { ...state.cycle, revision: 1, step: 1 },
  };
  await expect(runVoyage33Maintenance.run(request(base))).resolves.toMatchObject({
    status: 'stale', expectedRevision: 0, currentRevision: 1, currentDockingRevision: 0,
  });
  mock.receipts['sessions/s1/voyage33MaintenanceRequests/voyage-maint-1'] =
    mock.set.mock.calls.find(([path]) => String(path).includes('/voyage33MaintenanceRequests/'))?.[1] as Record<string, unknown>;
  await expect(runVoyage33Maintenance.run(request({ ...base, expectedDockingRevision: 1 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('rejects maintenance when admission or the host-backed state is missing', async () => {
  delete mock.session.voyage33Admission;
  await expect(runVoyage33Maintenance.run(request(base))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.session.voyage33Admission = { status: 'admitted' };
  mock.session.voyage33Maintenance = emptyVoyage33MaintenanceState(null);
  await expect(runVoyage33Maintenance.run(request({ ...base, requestId: 'voyage-maint-2' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('rejects fresh maintenance without an authoritative phase clock before writes', async () => {
  delete mock.session.turnPhase;

  await expect(runVoyage33Maintenance.run(request({
    ...base, requestId: 'missing-phase-clock',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/no current server phase/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});


it('rejects a captured-cycle command when advance occurs between preflight and final mutation, with zero writes', async () => {
  mock.beforeTransaction = () => {
    if (mock.transactions === 2) {
      mock.session.currentTurn = 2;
      mock.session.turnPhase = { turn: 2, airspace: { state: 'restricted' } };
    }
  };
  await expect(runVoyage33Maintenance.run(request(base))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.transactions).toBe(2);
  expect(mock.update).not.toHaveBeenCalled(); expect(mock.set).not.toHaveBeenCalled();
});

it('confirms an obsolete absent request without a docked host or any writes', async () => {
  mock.session.currentTurn = 2;
  mock.session.voyage33Maintenance = emptyVoyage33MaintenanceState(null);
  await expect(runVoyage33Maintenance.run(request({ ...base, reconcileOnly: true }))).resolves.toMatchObject({
    status: 'absent', sessionId: 's1', requestId: base.requestId, actorUid: 'u1', instanceId: 'gm1',
    expectedCycle: 1, currentCycle: 2, expectedRevision: 0, expectedDockingRevision: 0, action: 'begin',
  });
  expect(mock.update).not.toHaveBeenCalled(); expect(mock.set).not.toHaveBeenCalled();
});

it('does not certify absence while the captured cycle can still commit', async () => {
  await expect(runVoyage33Maintenance.run(request({ ...base, reconcileOnly: true }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled(); expect(mock.set).not.toHaveBeenCalled();
});

it('reconciles an exact committed receipt before obsolete-cycle checks and rejects changed-cycle reuse', async () => {
  await runVoyage33Maintenance.run(request(base));
  mock.receipts['sessions/s1/voyage33MaintenanceRequests/voyage-maint-1'] = mock.set.mock.calls.find(([path]) => String(path).includes('/voyage33MaintenanceRequests/'))?.[1];
  mock.session.currentTurn = 2;
  mock.session.voyage33Maintenance = emptyVoyage33MaintenanceState(null);
  mock.set.mockReset(); mock.update.mockReset();
  await expect(runVoyage33Maintenance.run(request({ ...base, reconcileOnly: true }))).resolves.toMatchObject({ status: 'replayed', currentTurn: 1 });
  await expect(runVoyage33Maintenance.run(request({ ...base, expectedCycle: 2, reconcileOnly: true }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled(); expect(mock.set).not.toHaveBeenCalled();
});

it('requires the original live GM instance for receipt reconciliation', async () => {
  mock.session.currentTurn = 2;
  const get = mock.get.getMockImplementation()!;
  mock.get.mockImplementation((path: string) => path.includes('/gmInstances/') ? snapshot({ uid: 'other', connected: true, lastSeenAt: new Date() }) : get(path));
  await expect(runVoyage33Maintenance.run(request({ ...base, reconcileOnly: true }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled(); expect(mock.set).not.toHaveBeenCalled();
});

it('refuses reconciliation to an escaping player with the reconcile wording, as for any non-GM (#481)', async () => {
  mock.session.currentTurn = 2;
  const get = mock.get.getMockImplementation()!;
  mock.get.mockImplementation((path: string) => path.includes('/players/')
    ? snapshot({ role: 'player', connected: true,
      escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'e1', revision: 1 } })
    : get(path));
  await expect(runVoyage33Maintenance.run(request({ ...base, reconcileOnly: true }))).rejects.toMatchObject({
    code: 'permission-denied', message: 'An active GM instance is required to reconcile maintenance.',
  });
  expect(mock.update).not.toHaveBeenCalled(); expect(mock.set).not.toHaveBeenCalled();
});

it('finishes preserved earlier maintenance using the current command cycle', async () => {
  const state = emptyVoyage33MaintenanceState('aegis');
  mock.session.currentTurn = 2; mock.session.turnPhase = { turn: 2, airspace: { state: 'restricted' } };
  mock.session.voyage33Maintenance = { ...state, cycle: { ...state.cycle, turn: 1, step: 2, revision: 2, rationBonus: 9 } };
  await expect(runVoyage33Maintenance.run(request({ ...base, expectedCycle: 2, action: 'unrest', expectedRevision: 2 }))).resolves.toMatchObject({ status: 'committed', currentTurn: 2, cycle: { turn: 1, step: 3 } });
});

it('replays a Voyage 33-0 maintenance receipt as the previous release (0.5.87) stored it', async () => {
  // Captured from release 0.5.87: voyage33MaintenanceRequests/{requestId}, with
  // its own fingerprint spread beside it, the reply under `reply`, and the event
  // and dice it committed with.
  const cycle0587 = {
    step: 1, revision: 1, results: {}, charges: [], turn: 1, rationBonus: 0, chargingSkipped: false,
    startedAt: '2026-11-26T12:00:00.000Z',
  };
  const state0587 = {
    id: 'voyage-33-0', hostShipId: 'aegis', dockingRevision: 0, population: 40000, unrest: 0, cycle: cycle0587,
  };
  const hostResources0587 = { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 };
  const reply0587 = {
    ...cycle0587,
    status: 'committed', requestId: 'voyage-maint-1', sessionId: 's1', shipId: 'voyage-33-0', hostShipId: 'aegis',
    action: 'begin', expectedRevision: 0, committedRevision: 1, expectedDockingRevision: 0,
    currentDockingRevision: 0, currentTurn: 1, serverTime: '2026-11-26T12:00:00.000Z', cycle: cycle0587,
    result: { state: state0587, hostResources: hostResources0587 },
    actorUid: 'u1', actorRoleId: null, vesselId: 'voyage-33-0', phase: 'active',
    idempotencyKey: 'voyage-maint-1', auditId: 'voyage-33-maintenance-voyage-maint-1',
  };
  const fingerprint0587 = {
    kind: 'maintenance', sessionId: 's1', actorUid: 'u1', instanceId: 'gm1', expectedRevision: 0,
    expectedDockingRevision: 0, expectedCycle: 1, action: 'begin', foodLevel: null, waterLevel: null, consoles: [],
  };
  const receipt0587 = {
    ...fingerprint0587, requestId: 'voyage-maint-1', fingerprint: fingerprint0587, reply: reply0587,
    eventId: 'voyage33-maintenance-voyage-maint-1', serverRolls: null, createdAt: 'server-time',
  };
  const event0587 = {
    sessionId: 's1', actorUid: 'u1', actorRoleId: null, turn: 1, phase: 'active', type: 'maintenance',
    requestId: 'voyage-maint-1', revision: 1, serverTime: '2026-11-26T12:00:00.000Z', visibility: 'member',
    createdAt: 'server-time', shipId: 'voyage-33-0', shipName: 'Voyage 33-0', action: 'begin', results: {},
  };
  const receiptPath = 'sessions/s1/voyage33MaintenanceRequests/voyage-maint-1';
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-11-26T12:00:00.000Z'));
    await expect(runVoyage33Maintenance.run(request(base))).resolves.toEqual(reply0587);
    expect(Object.fromEntries(mock.set.mock.calls)).toEqual({
      [receiptPath]: receipt0587,
      'sessions/s1/events/voyage33-maintenance-voyage-maint-1': event0587,
    });

    // The session as 0.5.87's commit left it, with 0.5.87's stored receipt.
    mock.set.mockReset();
    mock.update.mockReset();
    mock.session.voyage33Maintenance = structuredClone(state0587);
    mock.session.shipResources = { aegis: { ...hostResources0587 } };
    mock.receipts[receiptPath] = structuredClone(receipt0587);
    vi.setSystemTime(new Date('2026-11-26T12:30:00.000Z'));
    // 0.5.87's own replay reply, for a retry and for a reconciliation alike.
    await expect(runVoyage33Maintenance.run(request(base))).resolves.toEqual({ ...reply0587, status: 'replayed' });
    await expect(runVoyage33Maintenance.run(request({ ...base, reconcileOnly: true })))
      .resolves.toEqual({ ...reply0587, status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// While the fleet is split, the Press reads an entry only while its audience
// ship is in the Press part (#649). Voyage 33-0 is in no part, so its survivor
// news is tagged at write time with the ship it is docked at (#654).
it('tags a Voyage 33-0 Press entry with the ship it is docked at (#654)', async () => {
  const state = emptyVoyage33MaintenanceState('aegis');
  mock.session.voyage33Maintenance = {
    ...state, population: 10_000, unrest: 10,
    mutiny: {
      status: 'resolved', revision: 1, triggerUnrest: 8, triggeredAt: 'earlier',
      recoveredAt: 'earlier', recoveryRequestId: 'earlier-recovery', reduction: 2,
    },
    cycle: { ...state.cycle, step: 3, revision: 3, turn: 1 },
  };
  await runVoyage33Maintenance.run(request({ ...base, action: 'riot', expectedRevision: 3, requestId: 'tagged-voyage-riot' }));

  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressWrites).toHaveLength(1);
  expect(pressWrites[0]?.[1]).toMatchObject({ vesselId: 'voyage-33-0', audienceShipId: 'aegis' });
});

it('advances the vessel action revision of the Voyage 33-0 host ship only (#623)', async () => {
  const state = emptyVoyage33MaintenanceState('aegis');
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.shipResources = {
    aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
    dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
  };
  mock.session.voyage33Maintenance = { ...state, cycle: { ...state.cycle, step: 1, revision: 1, turn: 1 } };
  mock.session.vesselActionRevisions = { aegis: 4, dione: 9 };
  await expect(runVoyage33Maintenance.run(request({
    ...base, action: 'rations', expectedRevision: 1, requestId: 'voyage-vessel-revision', foodLevel: 1, waterLevel: 1,
  }))).resolves.toMatchObject({ status: 'committed', hostShipId: 'aegis' });
  const stored = { aegis: 4, dione: 9 } as Record<string, number>;
  for (const [path, patch] of mock.update.mock.calls as Array<[string, Record<string, unknown>]>) {
    if (path !== 'sessions/s1') continue;
    expect(patch['shipResources.aegis']).not.toEqual({ ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 });
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith('vesselActionRevisions.')) stored[key.slice('vesselActionRevisions.'.length)] = value as number;
    }
  }
  expect(stored).toEqual({ aegis: 5, dione: 9 });
});

// #681 round 3: the mutiny refusal names the facilitator, like every other mutiny refusal.
it('refuses fresh Voyage 33-0 maintenance in mutiny until the facilitator confirms a new crew captain', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.voyage33Maintenance = {
    ...emptyVoyage33MaintenanceState('dione'), dockingRevision: 1, unrest: 8,
    mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
  };
  await expect(runVoyage33Maintenance.run(request({ ...base, requestId: 'voyage-maint-mutiny', expectedDockingRevision: 1 })))
    .rejects.toMatchObject({ code: 'failed-precondition',
      message: 'Voyage 33-0 is in mutiny and stays out of use until the facilitator confirms a new crew captain.' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
