import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import {
  availableEndeavourFieldUpgradeOptions,
  endeavourFieldUpgradeAction,
  prepareEndeavourFieldUpgrade,
} from './endeavourFieldUpgradeService';
import type { EndeavourResearchWorkspace } from './endeavourResearchService';
import type { GameSession, ShuttleControlEntry } from '@/types/game';

const control: ShuttleControlEntry = {
  shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist',
  holderUid: 'scientist', revision: 4,
};

const workspace: EndeavourResearchWorkspace = {
  status: 'ready', sessionId: 's1', cycle: 3, researchRevision: 2,
  cadence: { cycle: 3, revision: 2, choices: [] },
  progress: { reactor: 1, 'jump-drive': 0, 'advanced-hydroponics': 0, 'water-reclamation': 0 },
  tracks: [
    { trackId: 'reactor', name: 'Reactor', crossedBoxes: 1, totalBoxes: 5, currentMaterialCost: 7, complete: false },
    { trackId: 'jump-drive', name: 'Jump Drive', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 14, complete: false },
    { trackId: 'advanced-hydroponics', name: 'Advanced Hydroponics', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 18, complete: false },
    { trackId: 'water-reclamation', name: 'Water Reclamation', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 8, complete: false },
  ],
  shepherdOre: 10,
  fieldUpgradeState: { upgradeRevision: 6, targetsUsedThisCycle: 0 },
};

const purchaseState = {
  status: 'ready' as const, sessionId: 's1', cycle: 3, researchRevision: 2,
  upgradeRevision: 6, targetsUsedThisCycle: 0,
} as const;

let requestSequence = 0;

// Replies echo the request id of the request they answer (see `answer`).
const reply = {
  status: 'committed', sessionId: 's1', shuttleId: 'endeavour',
  cycle: 3, upgradeRevision: 7,
  appliedTargets: [{ shipId: 'shepherd', systemId: 'reactor' }],
};

const staleReply = (patch: Record<string, unknown> = {}) => ({
  status: 'stale', sessionId: 's1', shuttleId: 'endeavour',
  targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  expectedControlRevision: 4, currentControlRevision: 5,
  expectedUpgradeRevision: 6, currentUpgradeRevision: 7,
  expectedCycle: 3, currentCycle: 3,
  ...patch,
});

/** The in-memory server answers with `body`, echoing the request id unless the body names another. */
function answer(body: Record<string, unknown>) {
  transport.handle((_callable, payload) => ({ requestId: payload.requestId, ...body }));
}

function deferAnswer(): (body: Record<string, unknown>) => void {
  let finish!: (body: Record<string, unknown>) => void;
  transport.handle((_callable, payload) => new Promise((resolve) => {
    finish = (body) => resolve({ requestId: payload.requestId, ...body });
  }));
  return (body) => finish(body);
}

type PurchaseInput = Parameters<typeof prepareEndeavourFieldUpgrade>[0];
const purchase = (input: PurchaseInput) => client.send(endeavourFieldUpgradeAction(prepareEndeavourFieldUpgrade(input)));

function makeSession(overrides: Partial<GameSession> = {}): GameSession {
  return {
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    currentTurn: 3, activeRoleIds: ['shepherd-scientist', 'admiral'],
    activeVesselIds: ['shepherd', 'aegis', 'quellon'],
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'now' }],
    shuttleControl: { endeavour: control }, shuttleFuelled: { endeavour: false },
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-24T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: false, pressAccess: false },
    },
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['shepherd', 'aegis', 'quellon'],
      knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shipUpgrades: { shepherd: [], aegis: [], quellon: [] },
    createdAt: '', updatedAt: '',
    ...overrides,
  };
}

function setScientist(session = makeSession()): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'scientist', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: null,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

let transport: InMemoryCommandTransport;
let client: CommandClient;

beforeEach(() => {
  requestSequence = 0;
  transport = createInMemoryCommandTransport();
  client = createCommandClient(transport, () => `request-${++requestSequence}`);
  answer(reply);
  setScientist();
});

it('offers only current-group active, canonical, not-yet-upgraded consoles at the private current research cost', () => {
  const session = makeSession({
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['shepherd', 'aegis', 'quellon', 'dione'],
      knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    activeVesselIds: ['shepherd', 'aegis', 'quellon'],
    shipUpgrades: { shepherd: ['jump-drive'], aegis: [], quellon: [] },
  });
  const options = availableEndeavourFieldUpgradeOptions(session, 'fleet-1', workspace);

  expect(options).toContainEqual(expect.objectContaining({
    shipId: 'shepherd', systemId: 'reactor', trackId: 'reactor', materialCost: 7,
  }));
  expect(options).toContainEqual(expect.objectContaining({
    shipId: 'shepherd', systemId: 'advanced-hydroponics-ii',
    trackId: 'advanced-hydroponics',
  }));
  expect(options.some((option) => option.shipId === 'shepherd' && option.systemId === 'jump-drive')).toBe(false);
  expect(options.some((option) => option.shipId === 'dione')).toBe(false);
  expect(options.some((option) => option.systemId === 'storage' || option.systemId === 'shuttle-bay')).toBe(false);
  const legacySession = { ...session };
  delete legacySession.activeVesselIds;
  expect(availableEndeavourFieldUpgradeOptions(legacySession, 'fleet-1', workspace)).toEqual([]);
});

it('submits the current Scientist, cycle, control revision, server purchase revision, and selected targets', async () => {
  const targets = [{ shipId: 'shepherd', systemId: 'reactor' }];
  await expect(purchase({ workspace, purchaseState, targets })).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'committed', cycle: 3, upgradeRevision: 7, appliedTargets: targets,
  } });

  expect(transport.calls).toEqual([{ callable: 'upgradeEndeavourFieldTargets', payload: {
    sessionId: 's1', requestId: 'request-1', expectedHostShipId: 'shepherd',
    expectedControlRevision: 4, expectedUpgradeRevision: 6, expectedCycle: 3, targets,
  } }]);
});

it('accepts only an exact request-bound stale CAS envelope without private purchase data', async () => {
  answer(staleReply());
  await expect(purchase({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).resolves.toEqual({ kind: 'reply', reply: { ...staleReply(), requestId: 'request-1' } });

  const badReplies = [
    staleReply({ requestId: 'another-request' }),
    staleReply({ sessionId: 'another-session' }),
    staleReply({ targets: [{ shipId: 'aegis', systemId: 'reactor' }] }),
    staleReply({ expectedControlRevision: 3 }),
    staleReply({ expectedUpgradeRevision: 5 }),
    staleReply({ expectedCycle: 2 }),
    staleReply({ currentControlRevision: 3 }),
    staleReply({ currentUpgradeRevision: 5 }),
    staleReply({ currentCycle: 2 }),
    staleReply({ currentControlRevision: 4, currentUpgradeRevision: 6 }),
    staleReply({ materialsByShip: { shepherd: 0 } }),
    staleReply({ holderUid: 'private-holder' }),
    staleReply({ fleetGroupVesselIds: ['shepherd', 'aegis'] }),
    staleReply({ hostShipId: 'shepherd' }),
    staleReply({ privateResearch: { reactor: 2 } }),
    staleReply({ researchProgress: { reactor: 2 } }),
    staleReply({ ledger: { revision: 7 } }),
  ];
  for (const body of badReplies) {
    answer(body);
    // An unreadable reply leaves the outcome uncertain.
    await expect(purchase({
      workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
    })).resolves.toMatchObject({ kind: 'error', error: { code: 'unknown' } });
  }
});

it('rejects mismatched research snapshots, foreign targets, duplicate targets, and quota overflow before calling', () => {
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState: { ...purchaseState, researchRevision: 1 },
    targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).toThrow(/research pricing changed/i);
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'dione', systemId: 'reactor' }],
  })).toThrow('Choose target consoles from ships travelling with you.');
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [
      { shipId: 'shepherd', systemId: 'reactor' }, { shipId: 'shepherd', systemId: 'reactor' },
    ],
  })).toThrow(/distinct/i);
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState: { ...purchaseState, targetsUsedThisCycle: 1 },
    targets: [
      { shipId: 'shepherd', systemId: 'reactor' },
      { shipId: 'shepherd', systemId: 'water-reclamation' },
    ],
  })).toThrow(/remaining Endeavour upgrades/i);
  expect(transport.calls).toEqual([]);
});

it('rejects stale session authority before dispatch and after a delayed callable reply', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).toThrow(/Reconnect/i);
  expect(transport.calls).toEqual([]);

  setScientist();
  const finish = deferAnswer();
  const result = purchase({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  });
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  });
  finish(reply);
  await expect(result).resolves.toMatchObject({ kind: 'error' });
});

it('accepts a stale reply that arrives after the newer server snapshot without rolling the snapshot back', async () => {
  const finish = deferAnswer();
  const pending = purchase({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  });
  setScientist(makeSession({
    currentTurn: 4,
    shuttleControl: { endeavour: { ...control, revision: 5 } },
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-24T12:30:00.000Z',
      openAirspaceEndsAt: '2099-09-24T12:45:00.000Z',
      airspace: { state: 'lifted', tickerActive: false, pressAccess: false },
    },
  }));
  finish(staleReply({ currentControlRevision: 5, currentCycle: 4 }));
  await expect(pending).resolves.toMatchObject({ kind: 'reply', reply: { currentControlRevision: 5, currentCycle: 4 } });
  expect(useSessionStore.getState().session).toMatchObject({
    currentTurn: 4, shuttleControl: { endeavour: { revision: 5 } },
  });
});

it('uses a fresh request ID and current control and upgrade CAS after an authorized stale reply', async () => {
  answer(staleReply());
  await expect(purchase({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).resolves.toMatchObject({ kind: 'reply', reply: { status: 'stale', requestId: 'request-1' } });

  const newerWorkspace = {
    ...workspace, fieldUpgradeState: { upgradeRevision: 7, targetsUsedThisCycle: 0 },
  };
  const newerPurchaseState = { ...purchaseState, upgradeRevision: 7 };
  setScientist(makeSession({
    shuttleControl: { endeavour: { ...control, revision: 5 } },
  }));
  answer({ ...reply, upgradeRevision: 8 });
  await expect(purchase({
    workspace: newerWorkspace, purchaseState: newerPurchaseState,
    targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).resolves.toMatchObject({ kind: 'reply', reply: { status: 'committed', requestId: 'request-2', upgradeRevision: 8 } });
  expect(transport.calls[1]?.payload).toEqual({
    sessionId: 's1', requestId: 'request-2', expectedHostShipId: 'shepherd',
    expectedControlRevision: 5, expectedUpgradeRevision: 7, expectedCycle: 3,
    targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  });
});

it('keeps an uncertain request ID and payload for an explicit exact retry after a newer snapshot', async () => {
  transport.handle(() => { throw Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' }); });
  const attempt = prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  });
  await expect(client.send(endeavourFieldUpgradeAction(attempt)))
    .resolves.toMatchObject({ kind: 'error', error: { code: 'deadline-exceeded' } });

  setScientist(makeSession({
    currentTurn: 4,
    shuttleControl: { endeavour: { ...control, revision: 5 } },
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-24T12:30:00.000Z',
      openAirspaceEndsAt: '2099-09-24T12:45:00.000Z',
      airspace: { state: 'lifted', tickerActive: false, pressAccess: false },
    },
  }));
  answer(staleReply({ currentControlRevision: 5, currentCycle: 4 }));
  await expect(client.send(endeavourFieldUpgradeAction(attempt)))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'stale', currentCycle: 4 } });
  expect(transport.calls.map((call) => call.payload)).toEqual([0, 1].map(() => ({
    sessionId: 's1', requestId: 'request-1', expectedHostShipId: 'shepherd',
    expectedControlRevision: 4, expectedUpgradeRevision: 6, expectedCycle: 3,
    targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })));
});

it('refuses the exact retry once a different Scientist holds Endeavour', () => {
  const attempt = prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  });
  setScientist(makeSession({ shuttleControl: { endeavour: { ...control, holderUid: 'other' } } }));
  expect(() => endeavourFieldUpgradeAction(attempt)).toThrow(/authority changed/i);
  expect(transport.calls).toEqual([]);
});

it.each([
  ['Scientist role', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  })],
  ['fleet group', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, fleetGroupId: 'fleet-2',
  })],
  ['replacement identity', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementRoleId: 'warrior-captain',
  })],
  ['conflicting core seat', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, seatId: 'shepherd-engineer',
  })],
  ['holder', () => setScientist(makeSession({
    shuttleControl: { endeavour: { ...control, holderUid: 'other' } },
  }))],
  ['host', () => setScientist(makeSession({
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'aegis', dockedAt: 'now' }],
  }))],
  ['Coordination phase', () => setScientist(makeSession({ turnPhase: {
    turn: 3, teamPhaseEndsAt: '2099-09-24T12:00:00.000Z',
    openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  } }))],
])('rejects a delayed stale reply after %s authority changes', async (_label, changeAuthority) => {
  const finish = deferAnswer();
  const pending = purchase({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  });
  changeAuthority();
  finish(staleReply());
  await expect(pending).resolves.toMatchObject({ kind: 'error' });
});

it('does not dispatch outside the live Coordination window or to a non-holder', () => {
  setScientist(makeSession({ turnPhase: {
    turn: 3, teamPhaseEndsAt: '2099-09-24T12:00:00.000Z',
    openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  } }));
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).toThrow(/live Coordination window/i);

  setScientist();
  useSessionStore.getState().setIdentity(useSessionStore.getState().session!, {
    ...useSessionStore.getState().me!, uid: 'other',
  });
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).toThrow(/current Shepherd Scientist/i);
  expect(transport.calls).toEqual([]);
});

it('fails closed on malformed private purchase state and malformed callable replies', async () => {
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState: { ...purchaseState, upgradeRevision: -1 },
    targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).toThrow(/research pricing changed/i);
  expect(transport.calls).toEqual([]);

  answer({ ...reply, materialCost: 7 });
  await expect(purchase({
    workspace, purchaseState, targets: [{ shipId: 'shepherd', systemId: 'reactor' }],
  })).resolves.toMatchObject({ kind: 'error', error: { code: 'unknown' } });
});

// #645 round 3: a member's guidance names the ships travelling with them, never a fleet group.
it('asks for target consoles on ships travelling with the Scientist without saying fleet group', () => {
  expect(() => prepareEndeavourFieldUpgrade({
    workspace, purchaseState, targets: [{ shipId: 'dione', systemId: 'reactor' }],
  })).toThrow('Choose target consoles from ships travelling with you.');
});
