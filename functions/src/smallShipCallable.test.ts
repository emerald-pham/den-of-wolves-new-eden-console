import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { emptySmallShipState } from './smallShip';
import { navigationStateDocumentPath } from './navigationProjection';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), set: vi.fn(),
  role: 'gm', owner: 'u1', connected: true,
  replacementRoleId: null as string | null, activeConsoleRoleId: null as string | null,
  session: {} as Record<string, unknown>,
  receipts: {} as Record<string, Record<string, unknown>>,
  navigation: {} as Record<string, unknown>,
  smallMovements: {} as Record<string, Record<string, unknown>>,
  fleetGroups: [] as Record<string, unknown>[],
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: async (callback: (tx: unknown) => unknown) => callback({
      get: mock.get, update: mock.update, set: mock.set,
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import { jumpSmallShip, runSmallShipMaintenance, runVulcanAdditionalLabour, setSmallShipDocking } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function snapshot(fields: Record<string, unknown>, exists = true) {
  return { exists, get: (key: string) => fields[key], data: () => fields };
}

const dockingBase = {
  sessionId: 's1', smallShipId: 'gorgoneion', hostShipId: 'aegis', docked: true,
  instanceId: 'gm1', requestId: 'dock-1', expectedRevision: 0,
};

const maintenanceBase = {
  sessionId: 's1', smallShipId: 'gorgoneion', instanceId: 'gm1',
  requestId: 'maint-1', action: 'begin', expectedRevision: 0,
};

beforeEach(() => {
  mock.role = 'gm';
  mock.owner = 'u1';
  mock.connected = true;
  mock.replacementRoleId = null;
  mock.activeConsoleRoleId = null;
  mock.session = {
    activeVesselIds: ['aegis'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'restricted' } },
    expansion: 'base', capybaraEnabled: true,
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
    },
    smallShipStates: {},
  };
  mock.receipts = {};
  mock.navigation = {
    revision: 5,
    shipGalacticCoordinates: { aegis: '0000', dione: '5143' },
    shipNavigationLogs: {},
  };
  mock.smallMovements = {};
  mock.fleetGroups = [];
  mock.get.mockReset();
  mock.update.mockReset();
  mock.set.mockReset();
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/smallShipRequests/') || path.includes('/vulcanLabourRequests/')) {
      const fields = mock.receipts[path];
      return fields ? snapshot(fields) : snapshot({}, false);
    }
    if (path === navigationStateDocumentPath('s1')) return snapshot(mock.navigation);
    if (path === 'sessions/s1/fleetGroups') return { docs: mock.fleetGroups.map((group) => snapshot(group)) };
    if (path.includes('/smallShipMovements/')) {
      const fields = mock.smallMovements[path];
      return fields ? snapshot(fields) : snapshot({}, false);
    }
    if (path.includes('/players/')) {
      return snapshot({
        role: mock.role, connected: mock.connected,
        replacementRoleId: mock.replacementRoleId, activeConsoleRoleId: mock.activeConsoleRoleId,
      });
    }
    if (path.includes('/gmInstances/')) {
      return snapshot({ uid: mock.owner, connected: mock.connected, lastSeenAt: new Date() });
    }
    return snapshot(mock.session);
  });
});

describe('jumpSmallShip admission through the main file\'s Captain authority (#481)', () => {
  // The row declares no actor path ([[]]), so the Captain authority index.ts
  // injects is the whole admission; it must refuse before any receipt is read.
  const jump = {
    sessionId: 's1', smallShipId: 'gorgoneion', hostShipId: 'aegis', instanceId: 'gm1',
    destination: '5143', expectedOrigin: '0000', requestId: 'jump-1', expectedMovementRevision: 0,
    expectedDockingRevision: 1, expectedCycleRevision: 8,
  };
  const receiptReads = () => mock.get.mock.calls.filter(([path]) => String(path).includes('/commandReceipts/'));

  it('refuses a verified GM, who may not jump the craft, before any receipt is read', async () => {
    await expect(jumpSmallShip.run(request(jump))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the entitled small-craft Captain may jump this vessel.',
    });
    expect(receiptReads()).toEqual([]);
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a player who is not the craft\'s Captain before any receipt is read', async () => {
    mock.role = 'player';
    await expect(jumpSmallShip.run(request({ ...jump, instanceId: undefined }))).rejects.toMatchObject({
      code: 'permission-denied', message: 'The active Gorgoneion Captain replacement role is required.',
    });
    expect(receiptReads()).toEqual([]);
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  // #681: a player reads this refusal, so it names the facilitator, not the GM.
  it('tells a disconnected member that an active Captain or facilitator is required', async () => {
    mock.role = 'player';
    mock.connected = false;
    await expect(jumpSmallShip.run(request({ ...jump, instanceId: undefined }))).rejects.toMatchObject({
      code: 'permission-denied', message: 'An active small-craft Captain or facilitator is required.',
    });
  });
});

// #681: players read these admission refusals, so they name the facilitator, not the GM.
it('tells a disconnected member small-craft maintenance needs an active Captain or facilitator', async () => {
  mock.role = 'player';
  mock.connected = false;
  await expect(runSmallShipMaintenance.run(request({ ...maintenanceBase, instanceId: undefined }))).rejects.toMatchObject({
    code: 'permission-denied', message: 'An active small-craft Captain or facilitator is required.',
  });
});

it('tells a disconnected member Additional Labour needs an active Vulcan Captain or facilitator', async () => {
  mock.role = 'player';
  mock.connected = false;
  await expect(runVulcanAdditionalLabour.run(request({
    sessionId: 's1', requestId: 'vulcan-labour-disconnected', expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
  }))).rejects.toMatchObject({
    code: 'permission-denied', message: 'An active Vulcan Captain or facilitator is required.',
  });
});

it('atomically docks a known small ship with an active core host', async () => {
  await expect(setSmallShipDocking.run(request(dockingBase))).resolves.toMatchObject({
    status: 'committed', smallShipId: 'gorgoneion', hostShipId: 'aegis', committedRevision: 1,
    actorUid: 'u1', actorRoleId: null, vesselId: 'gorgoneion',
    turn: 1, phase: 'active', revision: 1, idempotencyKey: 'dock-1',
    auditId: 'small-ship-docking-dock-1',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'smallShipStates.gorgoneion': expect.objectContaining({ hostShipId: 'aegis', dockingRevision: 1 }),
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/smallShipMovements/gorgoneion', expect.objectContaining({
    type: 'small-ship-movement', coordinate: '0000', revision: 0,
  }));
});

it('records the live host coordinate and invalidates movement context when a docked craft undocks', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.smallShipStates = {
    gorgoneion: { ...emptySmallShipState('gorgoneion', 'aegis'), dockingRevision: 1 },
  };
  (mock.navigation.shipGalacticCoordinates as Record<string, string>).aegis = '5143';
  mock.smallMovements['sessions/s1/smallShipMovements/gorgoneion'] = {
    type: 'small-ship-movement', sessionId: 's1', smallShipId: 'gorgoneion',
    coordinate: '0000', revision: 0, lastJumpTurn: null, captainArrivalsByUid: {},
  };

  await expect(setSmallShipDocking.run(request({
    ...dockingBase, docked: false, hostShipId: null, expectedRevision: 1, requestId: 'dock-undock-current-fix',
  }))).resolves.toMatchObject({ status: 'committed', docked: false, committedRevision: 2 });
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/smallShipMovements/gorgoneion', expect.objectContaining({
    coordinate: '5143', revision: 1,
  }));
});

it('allows re-docking only at the craft’s current coordinate without moving its authority', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.smallShipStates = {
    gorgoneion: { ...emptySmallShipState('gorgoneion'), dockingRevision: 2 },
  };
  (mock.navigation.shipGalacticCoordinates as Record<string, string>).aegis = '5143';
  mock.smallMovements['sessions/s1/smallShipMovements/gorgoneion'] = {
    type: 'small-ship-movement', sessionId: 's1', smallShipId: 'gorgoneion',
    coordinate: '5143', revision: 1, lastJumpTurn: 2, captainArrivalsByUid: { u1: ['0000', '5143'] },
  };

  await expect(setSmallShipDocking.run(request({
    ...dockingBase, hostShipId: 'aegis', expectedRevision: 2, requestId: 'dock-same-coordinate',
  }))).resolves.toMatchObject({ status: 'committed', hostShipId: 'aegis', committedRevision: 3 });
  expect(mock.set).not.toHaveBeenCalledWith('sessions/s1/smallShipMovements/gorgoneion', expect.anything());
});

it('keeps legacy sessions on the base Capybara mode when expansion is absent', async () => {
  delete mock.session.expansion;
  await expect(setSmallShipDocking.run(request({
    ...dockingBase, smallShipId: 'capybara-small', requestId: 'dock-legacy-base',
  }))).resolves.toMatchObject({ status: 'committed', smallShipId: 'capybara-small' });
});

it('rejects re-docking a jumped craft to a host at a different live coordinate', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.smallShipStates = {
    gorgoneion: { ...emptySmallShipState('gorgoneion'), dockingRevision: 2 },
  };
  mock.smallMovements['sessions/s1/smallShipMovements/gorgoneion'] = {
    type: 'small-ship-movement', sessionId: 's1', smallShipId: 'gorgoneion',
    coordinate: '0000', revision: 1, lastJumpTurn: 2, captainArrivalsByUid: { u1: ['0000'] },
  };

  await expect(setSmallShipDocking.run(request({
    ...dockingBase, hostShipId: 'dione', expectedRevision: 2, requestId: 'dock-away-craft',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses re-docking an attached craft at a host in another part of a split fleet (#647)', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.fleetPartitionRevision = 1;
  mock.session.smallShipStates = {
    warrior: { ...emptySmallShipState('warrior', 'aegis'), dockingRevision: 1 },
  };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] },
  ];
  await expect(setSmallShipDocking.run(request({
    ...dockingBase, smallShipId: 'warrior', hostShipId: 'dione', expectedRevision: 1, requestId: 'dock-split',
  }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects arbitrary hosts, non-GM docking, and malformed present state', async () => {
  await expect(setSmallShipDocking.run(request({ ...dockingBase, hostShipId: 'capybara', requestId: 'dock-bad-host' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.role = 'player';
  await expect(setSmallShipDocking.run(request({ ...dockingBase, requestId: 'dock-player' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  mock.role = 'gm';
  mock.session.smallShipStates = { gorgoneion: { ...emptySmallShipState('gorgoneion'), population: 'spoofed' } };
  await expect(setSmallShipDocking.run(request({ ...dockingBase, requestId: 'dock-malformed' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not reveal a stale revision to a non-GM member', async () => {
  mock.role = 'player';
  await expect(setSmallShipDocking.run(request({
    ...dockingBase, expectedRevision: 4, requestId: 'dock-stale-player',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('accepts the domain maximum small-ship console list and rejects malformed ids before preflight', async () => {
  const reactorState = emptySmallShipState('gorgoneion', 'aegis');
  reactorState.cycle = { ...reactorState.cycle, step: 4, revision: 4, turn: 1 };
  mock.session.smallShipStates = { gorgoneion: reactorState };
  const consoles = ['command-console', 'reactor-console'];

  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, action: 'reactor', expectedRevision: 4,
    requestId: 'small-ship-reactor-capacity', consoles,
  }))).resolves.toMatchObject({
    status: 'committed', action: 'reactor', committedRevision: 5,
    cycle: { charges: consoles },
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'smallShipStates.gorgoneion': expect.objectContaining({
      cycle: expect.objectContaining({ charges: consoles }),
    }),
  }));

  mock.get.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, action: 'reactor', expectedRevision: 4,
    requestId: 'small-ship-long-console', consoles: ['a'.repeat(129)],
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, action: 'reactor', expectedRevision: 4,
    requestId: 'small-ship-too-many-consoles',
    consoles: ['console-a', 'console-b', 'console-c'],
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.get).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays an undock with its explicit null host target', async () => {
  mock.session.smallShipStates = {
    gorgoneion: { ...emptySmallShipState('gorgoneion', 'aegis'), dockingRevision: 1 },
  };
  const undock = {
    ...dockingBase, docked: false, hostShipId: null, expectedRevision: 1,
    requestId: 'dock-undock',
  };
  await expect(setSmallShipDocking.run(request(undock))).resolves.toMatchObject({
    status: 'committed', docked: false, hostShipId: null, committedRevision: 2,
  });
  const receiptPath = 'sessions/s1/smallShipRequests/dock-undock';
  const receipt = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  mock.session.smallShipStates = {
    gorgoneion: { ...emptySmallShipState('gorgoneion'), dockingRevision: 2 },
  };
  mock.session.turnPhase = {
    turn: 1,
    teamPhaseEndsAt: '2026-09-12T17:00:00.000Z',
    openAirspaceEndsAt: '2026-09-12T18:00:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };
  mock.set.mockReset();
  await expect(setSmallShipDocking.run(request(undock))).resolves.toMatchObject({ status: 'replayed', docked: false });
  expect(mock.set).not.toHaveBeenCalled();
});

it('runs maintenance against only the docked host ledger and persists a replay receipt', async () => {
  mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
  await expect(runSmallShipMaintenance.run(request(maintenanceBase))).resolves.toMatchObject({
    status: 'committed', action: 'begin', committedRevision: 1,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'smallShipStates.gorgoneion': expect.objectContaining({ hostShipId: 'aegis', cycle: expect.objectContaining({ step: 1 }) }),
    'shipResources.aegis': expect.objectContaining({ food: 8, water: 6 }),
  }));
  const receiptCall = mock.set.mock.calls.find(([path]) => String(path).includes('/smallShipRequests/'));
  expect(receiptCall?.[1]).toEqual(expect.objectContaining({ reply: expect.objectContaining({ status: 'committed' }) }));
});

it('commits the Jump Drive and Repair Drones together in one authorized GM reactor transaction', async () => {
  const state = emptySmallShipState('gorgoneion', 'aegis');
  mock.session.smallShipStates = {
    gorgoneion: {
      ...state,
      dockingRevision: 1,
      cycle: {
        step: 4, revision: 4, turn: 1, rationBonus: 0, chargingSkipped: false,
        results: { '1': 'Rations complete.', '2': 'Unrest resolved.', '3': 'Population check complete.' },
        charges: [],
      },
    },
  };

  const command = {
    ...maintenanceBase,
    requestId: 'gorg-jump-repair-combined',
    action: 'reactor',
    expectedRevision: 4,
    consoles: ['jump-drive', 'repair-drones'],
  };
  const reply = await runSmallShipMaintenance.run(request(command));

  expect(reply).toMatchObject({
    status: 'committed', action: 'reactor', expectedRevision: 4, committedRevision: 5,
    cycle: { step: 5, revision: 5, charges: ['jump-drive', 'repair-drones'] },
  });
  const update = mock.update.mock.calls.find(([path]) => path === 'sessions/s1');
  expect(update?.[1]).toEqual(expect.objectContaining({
    'smallShipStates.gorgoneion': expect.objectContaining({
      cycle: expect.objectContaining({ step: 5, revision: 5, charges: ['jump-drive', 'repair-drones'] }),
    }),
    'shipResources.aegis': expect.objectContaining({ fuel: 4, materials: 1, food: 8, water: 6 }),
  }));
  const receipt = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/smallShipRequests/gorg-jump-repair-combined');
  expect(receipt?.[1]).toMatchObject({
    fingerprint: expect.objectContaining({ action: 'reactor', expectedRevision: 4, consoles: ['jump-drive', 'repair-drones'] }),
    reply: expect.objectContaining({ status: 'committed', committedRevision: 5 }),
  });
});

// #679: a player's Team action reads the Team deadline and fails closed without a
// whole phase clock, so player-path maintenance fixtures carry a far-future one.
const wholeTeamClock = () => ({
  turn: 1, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z',
  airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
});

it('binds small-ship maintenance to the live craft Captain instead of a host console', async () => {
  mock.session.turnPhase = wholeTeamClock();
  mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
  mock.role = 'player';
  mock.replacementRoleId = 'gorgoneion-captain';

  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, instanceId: undefined, requestId: 'craft-captain-maintenance',
  }))).resolves.toMatchObject({ status: 'committed', action: 'begin' });

  mock.update.mockReset();
  mock.set.mockReset();
  mock.replacementRoleId = null;
  mock.activeConsoleRoleId = 'aegis-admiral';
  mock.session.activeRoleIds = ['aegis-admiral'];
  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, instanceId: undefined, requestId: 'host-console-maintenance',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('logs a small-ship riot population loss atomically and does not repeat it on replay', async () => {
  const baseState = emptySmallShipState('gorgoneion', 'aegis');
  mock.session.smallShipStates = {
    gorgoneion: {
      ...baseState, population: 1_000, unrest: 10,
      mutiny: {
        status: 'resolved', revision: 1, triggerUnrest: 8, triggeredAt: 'earlier',
        recoveredAt: 'earlier', recoveryRequestId: 'earlier-recovery', reduction: 2,
      },
      cycle: { ...baseState.cycle, step: 3, revision: 3, turn: 1 },
    },
  };
  const riot = { ...maintenanceBase, action: 'riot', expectedRevision: 3, requestId: 'small-riot' };
  const result = await runSmallShipMaintenance.run(request(riot));
  expect(result).toMatchObject({ status: 'committed', result: { state: { population: expect.any(Number) } } });
  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressWrites).toHaveLength(1);
  expect(pressWrites[0]?.[1]).toMatchObject({
    type: 'survivor-change', sourceId: 'small-ship-maintenance:small-riot',
    cause: 'small-ship-maintenance', vesselId: 'gorgoneion', cycle: 1,
    fromPopulation: 1_000,
    toPopulation: (result as { result: { state: { population: number } } }).result.state.population,
  });
  expect(pressWrites[0]?.[1]).not.toHaveProperty('actorUid');

  const receiptPath = 'sessions/s1/smallShipRequests/small-riot';
  mock.receipts[receiptPath] = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.set.mockReset();
  mock.update.mockReset();
  await expect(runSmallShipMaintenance.run(request(riot))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects fresh small-ship maintenance without an authoritative phase clock before writes', async () => {
  mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
  delete mock.session.turnPhase;

  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, requestId: 'missing-phase-clock',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/no current server phase/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a completed command after mutiny while fresh maintenance and docking stay locked', async () => {
  mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
  await runSmallShipMaintenance.run(request(maintenanceBase));
  const receiptPath = 'sessions/s1/smallShipRequests/maint-1';
  const receipt = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  mock.session.smallShipStates = {
    gorgoneion: {
      ...emptySmallShipState('gorgoneion', 'aegis'), unrest: 8,
      mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
    },
  };
  mock.update.mockReset();
  mock.set.mockReset();
  await expect(runSmallShipMaintenance.run(request(maintenanceBase))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, requestId: 'maint-locked',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/mutiny.*new captain/i),
  });
  mock.session.turnPhase = { turn: 1, airspace: { state: 'lifted' } };
  await expect(setSmallShipDocking.run(request({
    ...dockingBase, requestId: 'dock-locked',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/mutiny.*new captain/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('returns stale without consuming the host ledger', async () => {
  const baseState = emptySmallShipState('gorgoneion', 'aegis');
  const state = { ...baseState, cycle: { ...baseState.cycle, revision: 1 } };
  mock.session.smallShipStates = { gorgoneion: state };
  await expect(runSmallShipMaintenance.run(request(maintenanceBase))).resolves.toMatchObject({
    status: 'stale', currentRevision: 1,
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('runs base Capybara production atomically against the host with authority, replay, stale, and resource guards', async () => {
  const baseState = emptySmallShipState('capybara-small', 'aegis');
  const productionState = {
    ...baseState,
    cycle: {
      ...baseState.cycle, step: 5, revision: 5, turn: 1,
      charges: ['water-reclimator', 'hydroponics'],
    },
  };
  mock.session = {
    activeVesselIds: ['aegis'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'restricted' } },
    expansion: 'base', capybaraEnabled: true,
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 3, water: 2, materials: 1, securityTeams: 2 },
    },
    smallShipStates: { 'capybara-small': productionState },
  };
  const waterRequest = {
    ...maintenanceBase, smallShipId: 'capybara-small', action: 'production',
    expectedRevision: 5, requestId: 'capybara-small-water', productionConsoleId: 'water-reclimator',
  };
  await expect(runSmallShipMaintenance.run(request(waterRequest))).resolves.toMatchObject({
    status: 'committed', action: 'production', committedRevision: 6,
    result: { hostResources: { food: 3, water: 6 } },
    cycle: { step: 5, charges: ['hydroponics'], results: { '5': expect.stringContaining('generated 4 water') } },
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis': expect.objectContaining({ food: 3, water: 6 }),
  }));

  const receiptPath = 'sessions/s1/smallShipRequests/capybara-small-water';
  const receipt = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  mock.update.mockReset();
  mock.set.mockReset();
  await expect(runSmallShipMaintenance.run(request(waterRequest))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.session.smallShipStates = {
    'capybara-small': {
      ...productionState,
      cycle: { ...productionState.cycle, revision: 6, charges: ['hydroponics'] },
    },
  };
  mock.session.shipResources = {
    aegis: { ore: 0, fuel: 4, food: 3, water: 6, materials: 1, securityTeams: 2 },
  };
  mock.update.mockReset();
  await expect(runSmallShipMaintenance.run(request({
    ...waterRequest, requestId: 'capybara-small-hydroponics', expectedRevision: 6,
    productionConsoleId: 'hydroponics',
  }))).resolves.toMatchObject({
    status: 'committed', committedRevision: 7,
    result: { hostResources: { food: 7, water: 5 } },
    cycle: { step: 5, charges: [], results: { '5': expect.stringContaining('generated 4 food') } },
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis': expect.objectContaining({ food: 7, water: 5 }),
  }));

  mock.session.smallShipStates = {
    'capybara-small': {
      ...productionState,
      cycle: { ...productionState.cycle, revision: 7, charges: [] },
    },
  };
  mock.session.shipResources = {
    aegis: { ore: 0, fuel: 4, food: 7, water: 5, materials: 1, securityTeams: 2 },
  };
  mock.update.mockReset();
  await expect(runSmallShipMaintenance.run(request({
    ...waterRequest, requestId: 'capybara-small-stale', expectedRevision: 5,
    productionConsoleId: 'hydroponics',
  }))).resolves.toMatchObject({ status: 'stale', currentRevision: 7 });
  expect(mock.update).not.toHaveBeenCalled();

  mock.set.mockReset();
  mock.session.smallShipStates = {
    'capybara-small': {
      ...productionState,
      cycle: { ...productionState.cycle, revision: 6, charges: ['hydroponics'] },
    },
  };
  mock.session.shipResources = {
    aegis: { ore: 0, fuel: 4, food: 3, water: 0, materials: 1, securityTeams: 2 },
  };
  await expect(runSmallShipMaintenance.run(request({
    ...waterRequest, requestId: 'capybara-small-no-water', expectedRevision: 6,
    productionConsoleId: 'hydroponics',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.role = 'player';
  await expect(runSmallShipMaintenance.run(request({
    ...waterRequest, requestId: 'capybara-small-wrong-actor', expectedRevision: 6,
    productionConsoleId: 'hydroponics',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.role = 'gm';
  mock.session.expansion = 'capybara';
  await expect(runSmallShipMaintenance.run(request({
    ...waterRequest, requestId: 'capybara-small-expansion', expectedRevision: 6,
    productionConsoleId: 'hydroponics',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('runs the charged base Capybara Fuel Processor against the host ore and fuel ledger', async () => {
  const baseState = emptySmallShipState('capybara-small', 'aegis');
  const productionState = {
    ...baseState,
    cycle: {
      ...baseState.cycle, step: 5, revision: 5, turn: 1,
      charges: ['fuel-processor'],
    },
  };
  mock.session = {
    activeVesselIds: ['aegis'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'restricted' } },
    expansion: 'base', capybaraEnabled: true,
    shipResources: {
      aegis: { ore: 7, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
    },
    smallShipStates: { 'capybara-small': productionState },
  };
  const processorRequest = {
    ...maintenanceBase, smallShipId: 'capybara-small', action: 'production',
    expectedRevision: 5, requestId: 'capybara-small-fuel',
    productionConsoleId: 'fuel-processor', productionOreAmount: 5,
  };
  await expect(runSmallShipMaintenance.run(request(processorRequest))).resolves.toMatchObject({
    status: 'committed', committedRevision: 6,
    result: { hostResources: { ore: 2, fuel: 9 } },
    cycle: { step: 5, charges: [], results: { '5': expect.stringContaining('spent 5 ore, generated 5 fuel') } },
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis': expect.objectContaining({ ore: 2, fuel: 9 }),
  }));

  const receiptPath = 'sessions/s1/smallShipRequests/capybara-small-fuel';
  const receipt = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  mock.update.mockReset();
  mock.set.mockReset();
  await expect(runSmallShipMaintenance.run(request(processorRequest))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.session.smallShipStates = {
    'capybara-small': {
      ...productionState,
      cycle: { ...productionState.cycle, revision: 6 },
    },
  };
  mock.session.shipResources = {
    aegis: { ore: 4, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
  };
  mock.update.mockReset();
  await expect(runSmallShipMaintenance.run(request({
    ...processorRequest, requestId: 'capybara-small-fuel-insufficient', expectedRevision: 6,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.session.smallShipStates = {
    'capybara-small': {
      ...productionState,
      cycle: { ...productionState.cycle, revision: 6, charges: [] },
    },
  };
  await expect(runSmallShipMaintenance.run(request({
    ...processorRequest, requestId: 'capybara-small-fuel-uncharged', expectedRevision: 6,
    productionOreAmount: 2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.session.smallShipStates = {
    'capybara-small': {
      ...productionState,
      cycle: { ...productionState.cycle, revision: 6, charges: ['fuel-processor'] },
    },
  };
  await expect(runSmallShipMaintenance.run(request({
    ...processorRequest, requestId: 'capybara-small-fuel-invalid', expectedRevision: 6,
    productionOreAmount: 6,
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('runs Vulcan Additional Labour atomically for two independent charges, immediate production, CAS, replay, and authority', async () => {
  const vulcan = {
    ...emptySmallShipState('vulcan', 'aegis'),
    cycle: {
      step: 5, revision: 0, turn: 1, results: {},
      charges: ['additional-labour-1', 'additional-labour-2'],
    },
  };
  mock.session = {
    activeVesselIds: ['aegis', 'dione'], phase: 'active', currentTurn: 1,
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2099-09-06T12:05:00.000Z', openAirspaceEndsAt: '2099-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
      dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
    },
    shipDamage: {},
    smallShipStates: { vulcan },
    maintenanceCycles: {
      dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] },
    },
  };
  const first = {
    sessionId: 's1', requestId: 'vulcan-labour-1', instanceId: 'gm1',
    expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
  };
  await expect(runVulcanAdditionalLabour.run(request(first))).resolves.toMatchObject({
    status: 'committed', immediate: true, committedRevision: 1,
    targetCommittedRevision: 1, targetShipId: 'dione', targetConsoleId: 'hydroponics',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'smallShipStates.vulcan.cycle': expect.objectContaining({ charges: ['additional-labour-2'] }),
    'maintenanceCycles.dione': expect.objectContaining({ charges: [] }),
    'shipResources.dione': expect.objectContaining({ food: 5, water: 3 }),
  }));

  const receiptPath = 'sessions/s1/vulcanLabourRequests/vulcan-labour-1';
  const receipt = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  mock.update.mockReset();
  mock.set.mockReset();
  await expect(runVulcanAdditionalLabour.run(request(first))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.session.smallShipStates = {
    vulcan: {
      ...vulcan, unrest: 8,
      cycle: { ...vulcan.cycle, revision: 1, charges: ['additional-labour-2'] },
      mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
    },
  };
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-locked', expectedRevision: 1,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/mutiny.*new captain/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.session.smallShipStates = {
    vulcan: { ...vulcan, cycle: { ...vulcan.cycle, revision: 1, charges: ['additional-labour-2'] } },
  };
  mock.session.maintenanceCycles = {
    dione: { step: 0, revision: 1, results: { '5': 'Hydroponics: spent 1 water, generated 3 food.' }, charges: [], refuelled: [] },
    aegis: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] },
  };
  mock.update.mockReset();
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-2', expectedRevision: 1, targetExpectedRevision: 0,
    targetShipId: 'aegis', targetConsoleId: 'jump-drive', sourceConsoleId: 'additional-labour-2',
  }))).resolves.toMatchObject({ status: 'committed', immediate: false, committedRevision: 2 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'smallShipStates.vulcan.cycle': expect.objectContaining({ charges: [] }),
    'maintenanceCycles.aegis': expect.objectContaining({ charges: ['jump-drive'] }),
  }));

  mock.session.smallShipStates = {
    vulcan: { ...vulcan, cycle: { ...vulcan.cycle, revision: 2, charges: [] } },
  };
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-stale', expectedRevision: 1, targetExpectedRevision: 0,
  }))).resolves.toMatchObject({ status: 'stale', currentRevision: 2 });
  expect(mock.update).toHaveBeenCalledTimes(1);

  mock.role = 'player';
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-player', expectedRevision: 2,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  mock.replacementRoleId = 'vulcan-captain';
  mock.session.smallShipStates = {
    vulcan: { ...vulcan, cycle: { ...vulcan.cycle, revision: 2, charges: ['additional-labour-1'] } },
  };
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-replacement', expectedRevision: 2,
    targetShipId: 'aegis', targetConsoleId: 'jump-drive', sourceConsoleId: 'additional-labour-1',
  }))).resolves.toMatchObject({ status: 'committed', immediate: false, committedRevision: 3 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'smallShipStates.vulcan.cycle': expect.objectContaining({ charges: [] }),
  }));
  mock.replacementRoleId = 'warrior-captain';
  mock.session.smallShipStates = {
    vulcan: { ...vulcan, cycle: { ...vulcan.cycle, revision: 3, charges: ['additional-labour-2'] } },
  };
  mock.update.mockReset();
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-revoked-replacement', expectedRevision: 3,
    targetShipId: 'aegis', targetConsoleId: 'jump-drive', sourceConsoleId: 'additional-labour-2',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  mock.replacementRoleId = 'vulcan-captain';
  mock.activeConsoleRoleId = 'aegis-admiral';
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-mismatched-console', expectedRevision: 3,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  mock.activeConsoleRoleId = null;
  mock.role = 'gm';
  mock.session.turnPhase = { turn: 1, airspace: { state: 'restricted' } };
  await expect(runVulcanAdditionalLabour.run(request({
    ...first, requestId: 'vulcan-labour-team', expectedRevision: 2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('runs upgraded Fuel Refinery through Additional Labour with a replay-bound ore amount', async () => {
  const vulcan = {
    ...emptySmallShipState('vulcan', 'aegis'),
    cycle: {
      step: 5, revision: 0, turn: 1, results: {}, charges: ['additional-labour-1'],
    },
  };
  mock.session = {
    activeVesselIds: ['aegis', 'refinery-124'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'lifted' } },
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
      'refinery-124': { ore: 15, fuel: 5, food: 9, water: 4, materials: 0, securityTeams: 6 },
    },
    shipDamage: {}, shipUpgrades: { 'refinery-124': ['fuel-refinery-ii'] },
    smallShipStates: { vulcan },
    maintenanceCycles: {
      'refinery-124': { step: 0, revision: 0, results: {}, charges: [], refuelled: [] },
    },
  };
  const command = {
    sessionId: 's1', requestId: 'vulcan-refinery', instanceId: 'gm1',
    expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'refinery-124',
    targetConsoleId: 'fuel-refinery-ii', productionOreAmount: 15,
  };
  await expect(runVulcanAdditionalLabour.run(request(command))).resolves.toMatchObject({
    status: 'committed', immediate: true, message: expect.stringContaining('spent 15 ore'),
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.refinery-124': expect.objectContaining({ ore: 0, fuel: 20 }),
  }));
  const receiptPath = 'sessions/s1/vulcanLabourRequests/vulcan-refinery';
  const receipt = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  await expect(runVulcanAdditionalLabour.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  await expect(runVulcanAdditionalLabour.run(request({
    ...command, productionOreAmount: 14,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/request id/i) });
});

for (const smallShipId of ['gorgoneion', 'capybara-small'] as const) {
  for (const hasMovement of [true, false]) {
    it(`rejects remote re-docking of attached ${smallShipId} using live host position (stored authority ${hasMovement})`, async () => {
      mock.session.activeVesselIds = ['aegis', 'dione'];
      mock.session.smallShipStates = {
        [smallShipId]: { ...emptySmallShipState(smallShipId, 'aegis'), dockingRevision: 1 },
      };
      mock.navigation.shipGalacticCoordinates = { aegis: '1413', dione: '0000' };
      if (hasMovement) mock.smallMovements[`sessions/s1/smallShipMovements/${smallShipId}`] = {
        type: 'small-ship-movement', sessionId: 's1', smallShipId,
        coordinate: '0000', revision: 0, lastJumpTurn: null, captainArrivalsByUid: {},
      };
      await expect(setSmallShipDocking.run(request({
        ...dockingBase, smallShipId, hostShipId: 'dione', expectedRevision: 1,
        requestId: `dock-remote-${smallShipId}-${hasMovement}`,
      }))).rejects.toMatchObject({ code: 'failed-precondition' });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
    });
  }
  it(`allows attached ${smallShipId} to change hosts only at their live common position`, async () => {
    mock.session.activeVesselIds = ['aegis', 'dione'];
    mock.session.smallShipStates = {
      [smallShipId]: { ...emptySmallShipState(smallShipId, 'aegis'), dockingRevision: 1 },
    };
    mock.navigation.shipGalacticCoordinates = { aegis: '1413', dione: '1413' };
    mock.smallMovements[`sessions/s1/smallShipMovements/${smallShipId}`] = {
      type: 'small-ship-movement', sessionId: 's1', smallShipId,
      coordinate: '0000', revision: 0, lastJumpTurn: null, captainArrivalsByUid: {},
    };
    await expect(setSmallShipDocking.run(request({
      ...dockingBase, smallShipId, hostShipId: 'dione', expectedRevision: 1,
      requestId: `dock-co-located-${smallShipId}`,
    }))).resolves.toMatchObject({ status: 'committed', hostShipId: 'dione', committedRevision: 2 });
  });
}

it('does not invent a new coordinate for an established detached craft with missing movement authority', async () => {
  mock.session.smallShipStates = {
    gorgoneion: { ...emptySmallShipState('gorgoneion'), dockingRevision: 2 },
  };
  await expect(setSmallShipDocking.run(request({
    ...dockingBase, expectedRevision: 2, requestId: 'dock-detached-missing-authority',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a small-craft maintenance receipt as the previous release (0.5.87) stored it', async () => {
  // Captured from release 0.5.87: the receipt at smallShipRequests/{requestId}
  // keeps its own fingerprint, spread beside it, the reply under `reply`, and
  // the event and dice it committed with.
  const cycle0587 = {
    step: 1, revision: 1, results: {}, charges: [], turn: 1, rationBonus: 0, chargingSkipped: false,
    startedAt: '2026-11-26T12:00:00.000Z',
  };
  const state0587 = {
    id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 0, population: 1000, unrest: 0, cycle: cycle0587,
  };
  const hostResources0587 = { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 };
  const reply0587 = {
    ...cycle0587,
    status: 'committed', requestId: 'maint-1', sessionId: 's1', smallShipId: 'gorgoneion', hostShipId: 'aegis',
    action: 'begin', expectedRevision: 0, committedRevision: 1, currentTurn: 1,
    serverTime: '2026-11-26T12:00:00.000Z', cycle: cycle0587,
    result: { state: state0587, hostResources: hostResources0587 },
    actorUid: 'u1', actorRoleId: null, vesselId: 'gorgoneion', phase: 'active',
    idempotencyKey: 'maint-1', auditId: 'small-ship-maintenance-maint-1',
  };
  const fingerprint0587 = {
    kind: 'maintenance', sessionId: 's1', smallShipId: 'gorgoneion', actorUid: 'u1', instanceId: 'gm1',
    expectedRevision: 0, action: 'begin', foodLevel: null, waterLevel: null, consoles: [],
  };
  const receipt0587 = {
    ...fingerprint0587, requestId: 'maint-1', fingerprint: fingerprint0587, reply: reply0587,
    eventId: 'small-maintenance-maint-1', serverRolls: null, createdAt: 'server-time',
  };
  const event0587 = {
    sessionId: 's1', actorUid: 'u1', actorRoleId: null, turn: 1, phase: 'active', type: 'maintenance',
    requestId: 'maint-1', revision: 1, serverTime: '2026-11-26T12:00:00.000Z', visibility: 'member',
    createdAt: 'server-time', shipId: 'gorgoneion', shipName: 'Gorgoneion', action: 'begin', results: {},
  };
  const receiptPath = 'sessions/s1/smallShipRequests/maint-1';
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-11-26T12:00:00.000Z'));
    mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
    await expect(runSmallShipMaintenance.run(request(maintenanceBase))).resolves.toEqual(reply0587);
    expect(Object.fromEntries(mock.set.mock.calls)).toEqual({
      [receiptPath]: receipt0587,
      'sessions/s1/events/small-maintenance-maint-1': event0587,
    });

    // The session as 0.5.87's commit left it, with 0.5.87's stored receipt.
    mock.set.mockReset();
    mock.update.mockReset();
    mock.session.smallShipStates = { gorgoneion: structuredClone(state0587) };
    mock.session.shipResources = { aegis: { ...hostResources0587 } };
    mock.receipts[receiptPath] = structuredClone(receipt0587);
    vi.setSystemTime(new Date('2026-11-26T12:30:00.000Z'));
    // 0.5.87's own replay reply: the stored reply, marked replayed.
    await expect(runSmallShipMaintenance.run(request(maintenanceBase)))
      .resolves.toEqual({ ...reply0587, status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('replays a Vulcan Additional Labour receipt as the previous release (0.5.87) stored it', async () => {
  const vulcan = {
    ...emptySmallShipState('vulcan', 'aegis'),
    cycle: { step: 5, revision: 0, turn: 1, results: {}, charges: ['additional-labour-1', 'additional-labour-2'] },
  };
  const command = {
    sessionId: 's1', requestId: 'vulcan-labour-1', instanceId: 'gm1',
    expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
  };
  // Captured from release 0.5.87: vulcanLabourRequests/{requestId}, with its
  // own fingerprint spread beside it, the reply under `reply` and its event id.
  const vulcanCycle0587 = { step: 5, revision: 1, results: {}, charges: ['additional-labour-2'], turn: 1 };
  const reply0587 = {
    status: 'committed', sessionId: 's1', requestId: 'vulcan-labour-1',
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
    immediate: true, message: 'Hydroponics: spent 1 water, generated 3 food.',
    expectedRevision: 0, committedRevision: 1, targetExpectedRevision: 0, targetCommittedRevision: 1,
    currentTurn: 1, serverTime: '2026-11-26T12:00:00.000Z', cycle: vulcanCycle0587,
    actorUid: 'u1', actorRoleId: null, vesselId: 'vulcan', hostShipId: 'aegis', turn: 1, phase: 'active',
    revision: 1, idempotencyKey: 'vulcan-labour-1', auditId: 'vulcan-additional-labour-vulcan-labour-1',
  };
  const fingerprint0587 = {
    kind: 'additional-labour', sessionId: 's1', actorUid: 'u1', instanceId: 'gm1',
    expectedRevision: 0, targetExpectedRevision: 0, sourceConsoleId: 'additional-labour-1',
    targetShipId: 'dione', targetConsoleId: 'hydroponics', productionScrap: null, productionOreAmount: null,
  };
  const receipt0587 = {
    ...fingerprint0587, requestId: 'vulcan-labour-1', fingerprint: fingerprint0587, reply: reply0587,
    eventId: 'vulcan-additional-labour-vulcan-labour-1', createdAt: 'server-time',
  };
  const event0587 = {
    sessionId: 's1', actorUid: 'u1', actorRoleId: null, turn: 1, phase: 'active', type: 'maintenance',
    requestId: 'vulcan-labour-1', revision: 1, serverTime: '2026-11-26T12:00:00.000Z', visibility: 'member',
    createdAt: 'server-time', shipId: 'vulcan', shipName: 'Vulcan', action: 'additional-labour',
    results: { '5': 'Hydroponics: spent 1 water, generated 3 food.' },
  };
  const receiptPath = 'sessions/s1/vulcanLabourRequests/vulcan-labour-1';
  const session = () => ({
    activeVesselIds: ['aegis', 'dione'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'lifted' } },
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
      dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
    },
    shipDamage: {},
    smallShipStates: { vulcan: structuredClone(vulcan) },
    maintenanceCycles: { dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-11-26T12:00:00.000Z'));
    mock.session = session();
    await expect(runVulcanAdditionalLabour.run(request(command))).resolves.toEqual(reply0587);
    expect(Object.fromEntries(mock.set.mock.calls)).toEqual({
      [receiptPath]: receipt0587,
      'sessions/s1/events/vulcan-additional-labour-vulcan-labour-1': event0587,
    });

    // The session as 0.5.87's commit left it, with 0.5.87's stored receipt.
    mock.set.mockReset();
    mock.update.mockReset();
    mock.session = session();
    mock.session.smallShipStates = { vulcan: { ...structuredClone(vulcan), cycle: structuredClone(vulcanCycle0587) } };
    mock.session.maintenanceCycles = {
      dione: {
        step: 0, revision: 1, results: { '5': 'Hydroponics: spent 1 water, generated 3 food.' },
        charges: [], refuelled: [],
      },
    };
    (mock.session.shipResources as Record<string, unknown>).dione =
      { ore: 0, fuel: 3, food: 5, water: 3, materials: 0, securityTeams: 2 };
    mock.receipts[receiptPath] = structuredClone(receipt0587);
    vi.setSystemTime(new Date('2026-11-26T12:30:00.000Z'));
    // 0.5.87's own replay reply: the stored reply, marked replayed.
    await expect(runVulcanAdditionalLabour.run(request(command)))
      .resolves.toEqual({ ...reply0587, status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// A craft Captain commands the craft only from the part of the fleet the craft
// is docked in (#647). A scout taxi that carried the Captain away leaves the
// craft's console behind; the facilitator stays exempt.
describe('small-craft Captain consoles in a split fleet (#647)', () => {
  const splitWithCaptainAt = (captainShipId: 'aegis' | 'dione') => {
    mock.session.fleetPartitionRevision = 1;
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: captainShipId === 'aegis' ? ['u1'] : ['crew-a'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: captainShipId === 'dione' ? ['u1'] : ['crew-d'] },
    ];
  };

  beforeEach(() => {
    mock.role = 'player';
    mock.session.activeVesselIds = ['aegis', 'dione'];
  });

  it('refuses small-ship maintenance from a Captain in another part than the docked craft', async () => {
    mock.replacementRoleId = 'gorgoneion-captain';
    mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
    splitWithCaptainAt('dione');

    await expect(runSmallShipMaintenance.run(request({
      ...maintenanceBase, instanceId: undefined, requestId: 'split-maintenance',
    }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('keeps small-ship maintenance working for a Captain in the craft\'s own part', async () => {
    mock.session.turnPhase = wholeTeamClock();
    mock.replacementRoleId = 'gorgoneion-captain';
    mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
    splitWithCaptainAt('aegis');

    await expect(runSmallShipMaintenance.run(request({
      ...maintenanceBase, instanceId: undefined, requestId: 'split-maintenance-same-part',
    }))).resolves.toMatchObject({ status: 'committed', action: 'begin' });
  });

  const vulcanSession = () => {
    mock.replacementRoleId = 'vulcan-captain';
    mock.session = {
      ...mock.session,
      turnPhase: { turn: 1, airspace: { state: 'lifted' } },
      shipResources: {
        aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
        dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
      },
      shipDamage: {},
      smallShipStates: { vulcan: {
        ...emptySmallShipState('vulcan', 'aegis'),
        cycle: { step: 5, revision: 0, turn: 1, results: {}, charges: ['additional-labour-1'] },
      } },
      maintenanceCycles: {
        aegis: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] },
        dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] },
      },
    };
  };
  const labour = {
    sessionId: 's1', requestId: 'split-labour', expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'aegis', targetConsoleId: 'jump-drive',
  };

  it('refuses Vulcan Additional Labour from a Captain in another part than the docked craft', async () => {
    vulcanSession();
    splitWithCaptainAt('dione');

    await expect(runVulcanAdditionalLabour.run(request(labour)))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('refuses Vulcan Additional Labour aimed at a ship in another part of the fleet', async () => {
    vulcanSession();
    splitWithCaptainAt('aegis');

    await expect(runVulcanAdditionalLabour.run(request({ ...labour, targetShipId: 'dione', targetConsoleId: 'hydroponics' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  // #651: a Wolf attack on one part holds only that part. The labour reads the
  // phase of Vulcan's host, AEGIS in fleet-1, and of its target.
  const declareSplitAttack = (target: { id: string; vesselIds: readonly string[] }) => {
    mock.session.turnPhase = attackRestrictedTurnPhase(1);
    const attack = declaredSplitAttack(1, target);
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (path: string) =>
      path === wolfAttackStatePath('s1') ? snapshot(attack) : base(path));
  };
  const phaseRefusal = 'Transfer is only available during Coordination Phase.';

  it('runs Vulcan Additional Labour in the part a Wolf attack spares, and not in the attacked part (#651)', async () => {
    vulcanSession();
    splitWithCaptainAt('aegis');
    declareSplitAttack({ id: 'fleet-2', vesselIds: ['dione'] });
    await expect(runVulcanAdditionalLabour.run(request(labour))).resolves.toMatchObject({ status: 'committed' });

    mock.update.mockClear(); mock.set.mockClear();
    vulcanSession();
    declareSplitAttack({ id: 'fleet-1', vesselIds: ['aegis'] });
    await expect(runVulcanAdditionalLabour.run(request({ ...labour, requestId: 'held-labour' })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: phaseRefusal });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('refuses the facilitator\'s Vulcan Additional Labour aimed into the attacked part from a spared host (#651)', async () => {
    vulcanSession();
    mock.role = 'gm';
    splitWithCaptainAt('aegis');
    declareSplitAttack({ id: 'fleet-2', vesselIds: ['dione'] });
    await expect(runVulcanAdditionalLabour.run(request({
      ...labour, instanceId: 'gm1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: phaseRefusal });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

// While the fleet is split, the Press reads an entry only while its audience
// ship is in the Press part (#649). A small craft is in no part, so its
// survivor news is tagged at write time with the ship it is docked at (#654).
it('tags a small craft\'s Press entry with the ship it is docked at (#654)', async () => {
  const baseState = emptySmallShipState('gorgoneion', 'aegis');
  mock.session.smallShipStates = {
    gorgoneion: {
      ...baseState, population: 1_000, unrest: 10,
      mutiny: {
        status: 'resolved', revision: 1, triggerUnrest: 8, triggeredAt: 'earlier',
        recoveredAt: 'earlier', recoveryRequestId: 'earlier-recovery', reduction: 2,
      },
      cycle: { ...baseState.cycle, step: 3, revision: 3, turn: 1 },
    },
  };
  await runSmallShipMaintenance.run(request({ ...maintenanceBase, action: 'riot', expectedRevision: 3, requestId: 'tagged-riot' }));

  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressWrites).toHaveLength(1);
  expect(pressWrites[0]?.[1]).toMatchObject({ vesselId: 'gorgoneion', audienceShipId: 'aegis' });
});

// #660: a caller with no player record learns nothing about the session's
// small-ship mode, stored craft state or active hosts; the membership refusal comes first.
describe('setSmallShipDocking refuses a non-member before the session\'s mode or craft state (#660)', () => {
  beforeEach(() => {
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (path: string) => path === 'sessions/s1/players/outsider'
      ? snapshot({}, false)
      : base(path));
  });

  const cases: ReadonlyArray<readonly [string, () => void, Readonly<Record<string, unknown>>]> = [
    ['an enabled craft', () => undefined, {}],
    ['the expansion Capybara mode', () => { mock.session.expansion = 'capybara'; }, { smallShipId: 'capybara-small' }],
    ['a disabled base Capybara', () => { mock.session.capybaraEnabled = false; }, { smallShipId: 'capybara-small' }],
    ['malformed stored craft state', () => {
      mock.session.smallShipStates = { gorgoneion: { ...emptySmallShipState('gorgoneion'), population: 'spoofed' } };
    }, {}],
    ['a host that is not active', () => undefined, { hostShipId: 'dione' }],
  ];
  it.each(cases)('during %s', async (_label, arrange, patch) => {
    arrange();
    await expect(setSmallShipDocking.run(request({
      ...dockingBase, requestId: 'dock-outsider', ...patch,
    }, 'outsider'))).rejects.toMatchObject({ code: 'permission-denied', message: 'Join the session first.' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

// #660 (0.6.0): the craft's mode check runs after the exact replay, so a docking
// committed under one mode still reads back; a new one is refused, and a member
// who is not the facilitator is refused first, whatever the mode.
describe('setSmallShipDocking checks the craft\'s mode after its replay (#660)', () => {
  const dock = { ...dockingBase, smallShipId: 'capybara-small', requestId: 'dock-mode-replay' };
  const disableBaseCapybara: ReadonlyArray<readonly [string, () => void]> = [
    ['the expansion Capybara mode', () => { mock.session.expansion = 'capybara'; }],
    ['a disabled base Capybara', () => { mock.session.capybaraEnabled = false; }],
  ];

  it.each(disableBaseCapybara)('replays a committed docking exactly during %s, writing nothing', async (_label, arrange) => {
    await expect(setSmallShipDocking.run(request(dock))).resolves.toMatchObject({ status: 'committed', smallShipId: 'capybara-small' });
    const receiptPath = 'sessions/s1/smallShipRequests/dock-mode-replay';
    mock.receipts[receiptPath] = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
    mock.session.smallShipStates = { 'capybara-small': { ...emptySmallShipState('capybara-small', 'aegis'), dockingRevision: 1 } };
    arrange();
    mock.set.mockReset();
    mock.update.mockReset();
    await expect(setSmallShipDocking.run(request(dock))).resolves.toMatchObject({ status: 'replayed', smallShipId: 'capybara-small' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it.each(disableBaseCapybara)('refuses a new docking with the mode line during %s, writing nothing', async (_label, arrange) => {
    arrange();
    await expect(setSmallShipDocking.run(request({ ...dock, requestId: 'dock-mode-new' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Base Capybara is unavailable when the expansion Capybara is selected or disabled.',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it.each(disableBaseCapybara)('refuses a player who is not the facilitator during %s, writing nothing', async (_label, arrange) => {
    arrange();
    mock.role = 'player';
    await expect(setSmallShipDocking.run(request({ ...dock, requestId: 'dock-mode-player' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

// #623: the vessel action revisions the committed session write leaves stored.
function storedVesselRevisions(seed: Record<string, number>): Record<string, number> {
  const stored = { ...seed };
  for (const [path, patch] of mock.update.mock.calls as Array<[string, Record<string, unknown>]>) {
    if (path !== 'sessions/s1') continue;
    if (patch.vesselActionRevisions && typeof patch.vesselActionRevisions === 'object') {
      Object.assign(stored, patch.vesselActionRevisions);
    }
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith('vesselActionRevisions.')) stored[key.slice('vesselActionRevisions.'.length)] = value as number;
    }
  }
  return stored;
}

it('advances the vessel action revision of the small craft\'s host ship only (#623)', async () => {
  const baseState = emptySmallShipState('capybara-small', 'aegis');
  const revisions = { aegis: 4, dione: 9 };
  mock.session = {
    activeVesselIds: ['aegis', 'dione'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'restricted' } },
    expansion: 'base', capybaraEnabled: true,
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 3, water: 2, materials: 1, securityTeams: 2 },
      dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
    },
    smallShipStates: { 'capybara-small': {
      ...baseState,
      cycle: { ...baseState.cycle, step: 5, revision: 5, turn: 1, charges: ['water-reclimator', 'hydroponics'] },
    } },
    vesselActionRevisions: revisions,
  };
  await expect(runSmallShipMaintenance.run(request({
    ...maintenanceBase, smallShipId: 'capybara-small', action: 'production',
    expectedRevision: 5, requestId: 'capybara-small-vessel-revision', productionConsoleId: 'water-reclimator',
  }))).resolves.toMatchObject({ status: 'committed', result: { hostResources: { water: 6 } } });
  expect(storedVesselRevisions(revisions)).toEqual({ aegis: 5, dione: 9 });
});

it('advances the vessel action revision of the Additional Labour target ship only (#623)', async () => {
  const revisions = { aegis: 9, dione: 4 };
  mock.session = {
    activeVesselIds: ['aegis', 'dione'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, airspace: { state: 'lifted' } },
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
      dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
    },
    shipDamage: {},
    smallShipStates: { vulcan: {
      ...emptySmallShipState('vulcan', 'aegis'),
      cycle: { step: 5, revision: 0, turn: 1, results: {}, charges: ['additional-labour-1', 'additional-labour-2'] },
    } },
    maintenanceCycles: { dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } },
    vesselActionRevisions: revisions,
  };
  await expect(runVulcanAdditionalLabour.run(request({
    sessionId: 's1', requestId: 'vulcan-labour-vessel-revision', instanceId: 'gm1',
    expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
  }))).resolves.toMatchObject({ status: 'committed', targetShipId: 'dione' });
  expect(storedVesselRevisions(revisions)).toEqual({ aegis: 9, dione: 5 });
});

// #679: small-craft maintenance is a Team action. The stored airspace stays
// restricted after the Team deadline until something lifts it, so the server clock
// closes a Captain's maintenance start.
it('refuses a Captain\'s late small-craft maintenance start after the Team deadline without writing (#679)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:07:00.000Z'));
  try {
    mock.session.smallShipStates = { gorgoneion: emptySmallShipState('gorgoneion', 'aegis') };
    mock.session.turnPhase = {
      turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    };
    mock.role = 'player';
    mock.replacementRoleId = 'gorgoneion-captain';
    await expect(runSmallShipMaintenance.run(request({
      ...maintenanceBase, instanceId: undefined, requestId: 'craft-captain-late',
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: 'Maintenance is only available during Team Phase.' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// #679 round 4: the stored airspace stays lifted after the Coordination deadline
// until the facilitator advances the cycle, so the server clock closes a new
// Vulcan Additional Labour order from the Vulcan Captain. The facilitator's
// path is unchanged, and an exact replay of an order committed in time replays.
describe('runVulcanAdditionalLabour closes a player order with the Coordination deadline (#679)', () => {
  afterEach(() => vi.useRealTimers());
  const labour = {
    sessionId: 's1', requestId: 'timed-labour', expectedRevision: 0, targetExpectedRevision: 0,
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'hydroponics',
  };

  function clockAt(instant: string, timerPause?: Record<string, unknown>): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mock.role = 'player';
    mock.replacementRoleId = 'vulcan-captain';
    mock.session = {
      activeVesselIds: ['aegis', 'dione'], phase: 'active', currentTurn: 1,
      turnPhase: {
        turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
        ...(timerPause ? { timerPause } : {}),
      },
      shipResources: {
        aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
        dione: { ore: 0, fuel: 3, food: 2, water: 4, materials: 0, securityTeams: 2 },
      },
      shipDamage: {},
      smallShipStates: {
        vulcan: {
          ...emptySmallShipState('vulcan', 'aegis'),
          cycle: { step: 5, revision: 0, turn: 1, results: {}, charges: ['additional-labour-1'] },
        },
      },
      maintenanceCycles: { dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } },
    };
  }

  it.each([
    ['exactly at the deadline', '2026-09-06T12:20:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-06T12:25:00.000Z'],
  ])('refuses a Captain order that arrives %s without any write', async (_label, instant) => {
    clockAt(instant);
    await expect(runVulcanAdditionalLabour.run(request({ ...labour, requestId: 'late-labour' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Transfer is only available during Coordination Phase.',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('still refuses another vessel\'s Captain after the deadline, writing nothing', async () => {
    clockAt('2026-09-06T12:25:00.000Z');
    mock.replacementRoleId = 'warrior-captain';
    await expect(runVulcanAdditionalLabour.run(request({ ...labour, requestId: 'late-foreign' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('leaves the facilitator\'s order open after the deadline', async () => {
    clockAt('2026-09-06T12:25:00.000Z');
    mock.role = 'gm';
    mock.replacementRoleId = null;
    await expect(runVulcanAdditionalLabour.run(request({ ...labour, requestId: 'late-gm', instanceId: 'gm1' })))
      .resolves.toMatchObject({ status: 'committed' });
  });

  it('commits a millisecond before the deadline with every read before the first write, and replays it exactly after the deadline', async () => {
    clockAt('2026-09-06T12:19:59.999Z');
    await expect(runVulcanAdditionalLabour.run(request(labour))).resolves.toMatchObject({ status: 'committed' });
    const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
    expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);

    const receiptPath = 'sessions/s1/vulcanLabourRequests/timed-labour';
    mock.receipts[receiptPath] = mock.set.mock.calls.find(([path]) => path === receiptPath)?.[1] as Record<string, unknown>;
    mock.update.mockClear();
    mock.set.mockClear();
    vi.setSystemTime(new Date('2026-09-06T12:25:00.000Z'));
    await expect(runVulcanAdditionalLabour.run(request(labour))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('keeps a Captain order open while a hold freezes time left past the old deadline', async () => {
    clockAt('2026-09-06T12:40:00.000Z', { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T12:15:00.000Z' });
    await expect(runVulcanAdditionalLabour.run(request({ ...labour, requestId: 'held-labour' })))
      .resolves.toMatchObject({ status: 'committed' });
  });

  // Review R4-N1: a lifted phase with no readable clock, the shape stored before #679, is closed.
  it('refuses a Captain order when the stored phase has no readable clock, writing nothing', async () => {
    clockAt('2026-09-06T12:10:00.000Z');
    mock.session.turnPhase = { turn: 1, airspace: { state: 'lifted' } };
    await expect(runVulcanAdditionalLabour.run(request({ ...labour, requestId: 'clockless-labour' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Transfer is only available during Coordination Phase.',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});
