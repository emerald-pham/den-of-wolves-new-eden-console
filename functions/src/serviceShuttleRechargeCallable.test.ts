import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => { const fields = documents.get(path); return {
    exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path),
    get: (field: string) => fields?.[field], data: () => fields,
  }; };
  // #645: a fleet-group collection read returns every stored part.
  const groupDocs = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(snapshot) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? groupDocs(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      const [root, child] = key.split('.');
      if (child && ['maintenanceCycles', 'serviceShuttleRecharges', 'shipResources', 'vesselActionRevisions'].includes(root!)) {
        current[root!] = { ...((current[root!] as Fields | undefined) ?? {}), [child]: value };
      } else current[key] = value;
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, set, update }));
  return { documents, get, set, update, db: { doc: ref, collection: ref, runTransaction } };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: class MockTimestamp { constructor(private readonly value: Date) {} static now() { return new MockTimestamp(new Date()); } toDate() { return this.value; } toMillis() { return this.value.getTime(); } },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); } },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_s: string, h: (event: unknown) => unknown) => ({ run: h }) }));

import { rechargeHostConsoleFromShuttle } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';

const command = {
  sessionId: 's1', requestId: 'recharge-1', shuttleId: 'condor', consoleId: 'hydroponics',
  expectedControlRevision: 2, expectedMaintenanceRevision: 7, expectedCycle: 3,
  expectedHostShipId: 'quellon',
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 3, activeRoleIds: ['quellon-engineer'], activeVesselIds: ['quellon'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'now' }],
    shuttleControl: { condor: {
      shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleFuelled: { condor: true }, serviceShuttleRecharges: {},
    maintenanceCycles: { quellon: {
      step: 0, revision: 7, turn: 3, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['condor'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { quellon: { damagedSystemIds: [], destroyed: false } },
    shipResources: {
      quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 },
    },
    shipUnrest: { quellon: 0 }, shipSurvivors: { quellon: 30_000 },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'quellon-engineer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/owner', {
    role: 'player', connected: true, assignedRoleId: 'quellon-engineer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['holder', 'owner'],
  });
});

it('atomically appends one host charge, records the cycle use, and replays without another write', async () => {
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'condor', hostShipId: 'quellon',
    consoleId: 'hydroponics', cycle: 3, maintenanceRevision: 9, rechargeRevision: 1,
    immediate: true, message: 'Hydroponics: spent 1 water, generated 3 food.',
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    maintenanceCycles: { quellon: { revision: 9, charges: ['jump-drive'] } },
    shipResources: { quellon: { food: 13, water: 7 } },
    serviceShuttleRecharges: {
      condor: { cycle: 3, hostShipId: 'quellon', consoleId: 'hydroponics', revision: 1 },
    },
  });
  expect(mock.documents.get('sessions/s1/events/service-recharge-recharge-1')).toMatchObject({
    type: 'service-shuttle-recharge', shuttleId: 'condor',
    hostShipId: 'quellon', consoleId: 'hydroponics', immediate: true,
    message: 'Hydroponics: spent 1 water, generated 3 food.',
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  const currentSession = mock.documents.get('sessions/s1')!;
  currentSession.currentTurn = 4;
  currentSession.turnPhase = {
    ...(currentSession.turnPhase as Fields), turn: 4,
    airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
  };
  currentSession.maintenanceCycles = { quellon: {
    ...((currentSession.maintenanceCycles as Fields).quellon as Fields), turn: 4, revision: 10,
  } };
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, productionScrap: true })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('advances the vessel action revision of the Quellon host only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { quellon: 4, aegis: 9 };
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ quellon: 5, aegis: 9 });
});

it('does not replay a committed receipt after holder, group, or host authority changes', async () => {
  await rechargeHostConsoleFromShuttle.run(request(command));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleControl = { ...(session.shuttleControl as Fields), condor: {
    ...((session.shuttleControl as Fields).condor as Fields), holderUid: 'owner',
  } };
  await expect(rechargeHostConsoleFromShuttle.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleControl = { ...(session.shuttleControl as Fields), condor: {
    ...((session.shuttleControl as Fields).condor as Fields), holderUid: 'holder',
  } };
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['owner'];
  await expect(rechargeHostConsoleFromShuttle.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['holder', 'owner'];
  session.shuttleDockings = [{ shuttleId: 'condor', shipId: 'shepherd', dockedAt: 'now' }];
  await expect(rechargeHostConsoleFromShuttle.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('rejects a second recharge in the same cycle without another host charge', async () => {
  await rechargeHostConsoleFromShuttle.run(request(command));
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: 'recharge-2', consoleId: 'water-production', expectedMaintenanceRevision: 9,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    maintenanceCycles: { quellon: { charges: ['jump-drive'] } },
  });
});

it('keeps deferred consoles charged without an immediate resource mutation', async () => {
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: 'jump-charge', consoleId: 'water-production-ii',
  }))).resolves.toMatchObject({ immediate: true });
  const resourcesAfterImmediate = (mock.documents.get('sessions/s1')!.shipResources as Fields).quellon;
  expect(resourcesAfterImmediate).toMatchObject({ water: 20 });

  mock.documents.get('sessions/s1')!.serviceShuttleRecharges = {};
  mock.documents.get('sessions/s1')!.maintenanceCycles = { quellon: {
    step: 0, revision: 9, turn: 3, results: { '7': 'Maintenance cycle complete.' },
    charges: [], refuelled: ['condor'], completedAt: '2026-09-21T12:00:00.000Z',
  } };
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: 'jump-deferred', consoleId: 'jump-drive', expectedMaintenanceRevision: 9,
  }))).resolves.toMatchObject({ immediate: false, message: 'Jump Drive charged.' });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    maintenanceCycles: { quellon: { revision: 10, charges: ['jump-drive'] } },
    shipResources: { quellon: resourcesAfterImmediate },
  });
});

it.each([
  ['foreign holder', 'owner', command],
  ['future custody CAS', 'holder', { ...command, requestId: 'future-control', expectedControlRevision: 3 }],
  ['future maintenance CAS', 'holder', { ...command, requestId: 'future-maintenance', expectedMaintenanceRevision: 8 }],
  ['future cycle', 'holder', { ...command, requestId: 'future-cycle', expectedCycle: 4 }],
] as const)('rejects %s without mutation', async (_label, uid, data) => {
  await expect(rechargeHostConsoleFromShuttle.run(request(data, uid)))
    .rejects.toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['control', 'control-advanced', (session: Fields) => {
    session.shuttleControl = { ...(session.shuttleControl as Fields), condor: {
      ...((session.shuttleControl as Fields).condor as Fields), revision: 3,
    } };
  }, { currentControlRevision: 3, currentMaintenanceRevision: 7, currentCycle: 3 }],
  ['maintenance', 'maintenance-advanced', (session: Fields) => {
    session.maintenanceCycles = { quellon: {
      ...((session.maintenanceCycles as Fields).quellon as Fields), revision: 8,
    } };
  }, { currentControlRevision: 2, currentMaintenanceRevision: 8, currentCycle: 3 }],
] as const)('returns a bound read-only stale envelope for an eligible %s change', async (
  _label, requestId, advance, current,
) => {
  const session = mock.documents.get('sessions/s1')!;
  advance(session);
  const data = { ...command, requestId };
  await expect(rechargeHostConsoleFromShuttle.run(request(data))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId, actorUid: 'holder',
    shuttleId: 'condor', expectedHostShipId: 'quellon', hostShipId: 'quellon',
    consoleId: 'hydroponics',
    expectedControlRevision: 2, currentControlRevision: current.currentControlRevision,
    expectedMaintenanceRevision: 7, currentMaintenanceRevision: current.currentMaintenanceRevision,
    expectedCycle: 3, currentCycle: current.currentCycle,
    productionScrap: null, productionOreAmount: null,
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/events/service-recharge-${requestId}`)).toBe(false);
});

it('fails closed when the Coordination cycle changes before stale recovery', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.currentTurn = 4;
  session.turnPhase = { ...(session.turnPhase as Fields), turn: 4 };
  session.maintenanceCycles = { quellon: {
    ...((session.maintenanceCycles as Fields).quellon as Fields), turn: 4, revision: 8,
  } };

  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'cycle-advanced' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/events/service-recharge-cycle-advanced')).toBe(false);
  expect(mock.documents.has('sessions/s1/commandReceipts/cycle-advanced')).toBe(false);
});

it('does not reveal a stale envelope after holder, group, dock, fuel, or target eligibility changes', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = (session.shuttleControl as Fields).condor as Fields;
  session.shuttleControl = { condor: { ...control, revision: 3, holderUid: 'owner' } };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'holder-moved' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  session.shuttleControl = { condor: { ...control, revision: 3 } };
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['owner'];
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'group-moved' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['holder', 'owner'];

  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: 'host-moved', expectedHostShipId: 'shepherd',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleFuelled = { condor: false };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'fuel-lost' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleFuelled = { condor: true };
  session.shipDamage = { quellon: { damagedSystemIds: ['hydroponics'], destroyed: false } };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'target-damaged' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects Team Phase, missing fuel, damaged targets, transit, and foreign-group hosts', async () => {
  const session = mock.documents.get('sessions/s1')!;
  (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'team' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  (session.turnPhase as Fields).airspace = { state: 'lifted', tickerActive: true, pressAccess: true };
  session.shuttleFuelled = { condor: false };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'fuel' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleFuelled = { condor: true };
  session.shipDamage = { quellon: { damagedSystemIds: ['hydroponics'], destroyed: false } };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'damage' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shipDamage = { quellon: { damagedSystemIds: [], destroyed: false } };
  session.shuttleDockings = [];
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'transit' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleDockings = [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'now' }];
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = [];
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'foreign-host' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each(['lobby', 'casting', 'briefing'] as const)(
  'rejects stale Coordination state during %s without mutation',
  async (phase) => {
    mock.documents.get('sessions/s1')!.phase = phase;
    await expect(rechargeHostConsoleFromShuttle.run(request({
      ...command, requestId: `inactive-${phase}`,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  },
);

it.each([
  { damagedSystemIds: 'hydroponics', destroyed: false },
  { damagedSystemIds: [], destroyed: 'true' },
])('rejects malformed present host damage without mutation', async (damage) => {
  mock.documents.get('sessions/s1')!.shipDamage = { quellon: damage };
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: `malformed-damage-${String(damage.destroyed)}`,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['missing resource root', undefined],
  ['missing host ledger', {}],
  ['partial host ledger', { quellon: { food: 10 } }],
  ['extra host field', {
    quellon: {
      ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2, bonus: 99,
    },
  }],
] as const)('rejects %s without minting fallback resources', async (label, resources) => {
  mock.documents.get('sessions/s1')!.shipResources = resources;
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: `resources-${label.replaceAll(' ', '-')}`,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  null,
  { quellon: 'hydroponics' },
  { quellon: ['invented-console'] },
  { quellon: ['hydroponics', 'hydroponics'] },
  { quellon: [{ id: 'hydroponics' }] },
])('rejects malformed present upgrade state without mutation', async (upgrades) => {
  mock.documents.get('sessions/s1')!.shipUpgrades = upgrades;
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: 'upgrade-malformed',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

const auditPath = 'sessions/s1/actionAudits/recharge-1';

it('pairs one committed recharge result with one private audit that replay never rewrites', async () => {
  await rechargeHostConsoleFromShuttle.run(request(command));
  expect(mock.documents.get(auditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'quellon-engineer',
    action: 'service-shuttle-recharge', phase: 'active', requestId: 'recharge-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(auditPath);
  const resources = (mock.documents.get('sessions/s1')!.shipResources as Fields).quellon;
  mock.set.mockClear(); mock.update.mockClear();
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({
    status: 'replayed', rechargeRevision: 1, message: 'Hydroponics: spent 1 water, generated 3 food.',
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(auditPath)).toBe(audit);
  expect((mock.documents.get('sessions/s1')!.shipResources as Fields).quellon).toBe(resources);
});

it('writes no recharge audit for a denied actor, a stale envelope, or a rejected second recharge', async () => {
  await expect(rechargeHostConsoleFromShuttle.run(request(command, 'owner'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleControl = { ...(session.shuttleControl as Fields), condor: {
    ...((session.shuttleControl as Fields).condor as Fields), revision: 3,
  } };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'stale-1' })))
    .resolves.toMatchObject({ status: 'stale' });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAudits/'))).toBe(false);

  await rechargeHostConsoleFromShuttle.run(request({ ...command, expectedControlRevision: 3 }));
  await expect(rechargeHostConsoleFromShuttle.run(request({
    ...command, requestId: 'recharge-2', consoleId: 'water-production', expectedControlRevision: 3,
    expectedMaintenanceRevision: 9,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...mock.documents.keys()].filter((path) => path.includes('/actionAudits/'))).toEqual([auditPath]);
});

it('fails closed on an orphaned recharge audit or a mismatched audit on replay', async () => {
  put(auditPath, { action: 'service-shuttle-recharge' });
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(auditPath);
  await rechargeHostConsoleFromShuttle.run(request(command));
  mock.documents.get(auditPath)!.revision = 2;
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/recharge-1';
  const committed = await rechargeHostConsoleFromShuttle.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'service-shuttle-recharge', requestId: 'recharge-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ shuttleId: 'condor', consoleId: 'hydroponics', expectedHostShipId: 'quellon' }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/recharge-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(rechargeHostConsoleFromShuttle.run(request(command, 'owner'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

// #481: the holder is checked by a new command's domain step, not the declared
// row, so a caller who does not hold the craft is refused on a first request.
it('refuses a first console recharge request from a caller who does not hold the craft, writing nothing', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Fields;
  session.shuttleControl = { ...control, condor: { ...control.condor as Fields, holderUid: 'someone-else' } };
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'first-from-non-holder' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'Only the current service-shuttle holder may recharge a console.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/first-from-non-holder')).toBe(false);
});

// #115 / J1.3 (provisional reading: the service-shuttle recharge): a recharge
// committed before the action kept its facilitator detail gains it on replay.
it('backfills a recharge receipt committed without its facilitator detail once from the bound receipt on replay', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/recharge-1';
  await rechargeHostConsoleFromShuttle.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  mock.documents.delete(detailPath);
  mock.set.mockClear(); mock.update.mockClear();

  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.map(([target]) => (target as { path: string }).path)).toEqual([detailPath]);
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);

  mock.set.mockClear();
  await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// recharge reads the phase of the craft's dock, Quellon in fleet-1; AEGIS is
// in fleet-2.
describe('a console recharge while a Wolf attack holds one part of a split fleet (#651)', () => {
  const quellonPart = { id: 'fleet-1', vesselIds: ['quellon'] };
  const aegisPart = { id: 'fleet-2', vesselIds: ['aegis'] };
  function declareSplitAttack(target: typeof quellonPart): void {
    const session = mock.documents.get('sessions/s1')!;
    session.activeVesselIds = ['quellon', 'aegis'];
    session.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-2', { ...aegisPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }

  it.each([
    ['commits when the attack holds the other part', aegisPart, undefined],
    ['refuses when the attack holds the dock\'s part', quellonPart,
      'Transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    declareSplitAttack(target);
    const run = rechargeHostConsoleFromShuttle.run(request(command));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed', hostShipId: 'quellon' });
    } else {
      await expect(run).rejects.toMatchObject({ code: 'failed-precondition', message: refusal });
      expect(mock.update).not.toHaveBeenCalled();
    }
  });
});

/** #645: split the fleet: the holder's part and the other part, each a stored fleet group. */
function splitParts(parts: readonly Fields[], activeVesselIds: readonly string[], dockShipId: string, shuttleId: string): void {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: [...activeVesselIds],
    shuttleDockings: [{ shuttleId, shipId: dockShipId, dockedAt: 'now' }] });
  for (const part of parts) put(`sessions/s1/fleetGroups/${part.id as string}`, part);
}

// #645 (craft-part-check review N5): the host recharge checks the shuttle's docked host against the
// holder's own part of a split fleet through the shared part rule, and says so in the crew's words.
const SHUTTLE_AWAY = 'Your shuttle is docked with another part of the fleet. Use it there once a scout taxi carries you across, or once the fleet rejoins.';

it('refuses, in the crew\'s words, a recharge from a shuttle docked with the other part of a split fleet (#645)', async () => {
  splitParts([
    { id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['holder', 'owner'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'] },
  ], ['quellon', 'aegis'], 'aegis', 'condor');
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'cross-part', expectedHostShipId: 'aegis' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('recharges from a shuttle docked in the holder\'s own part of a split fleet (#645)', async () => {
  splitParts([
    { id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['holder', 'owner'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'] },
  ], ['quellon', 'aegis'], 'quellon', 'condor');
  await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'same-part' })))
    .resolves.toMatchObject({ status: 'committed', hostShipId: 'quellon' });
});

// #679 round 4: the stored airspace stays lifted after the Coordination deadline
// until the facilitator advances the cycle, so the server clock closes a recharge.
describe('rechargeHostConsoleFromShuttle closes with the Coordination deadline (#679)', () => {
  afterEach(() => vi.useRealTimers());

  function clockAt(instant: string, timerPause?: Fields): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mock.documents.get('sessions/s1')!.turnPhase = {
      turn: 3, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z', openAirspaceEndsAt: '2026-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      ...(timerPause ? { timerPause } : {}),
    };
  }

  it.each([
    ['exactly at the deadline', '2026-09-21T12:15:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-21T12:20:00.000Z'],
  ])('refuses a recharge that arrives %s without any write', async (_label, instant) => {
    clockAt(instant);
    await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'late-recharge' })))
      .rejects.toMatchObject({
        code: 'failed-precondition', message: 'Transfer is only available during Coordination Phase.',
      });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('still refuses a caller outside the session after the deadline, writing nothing', async () => {
    clockAt('2026-09-21T12:20:00.000Z');
    await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'late-stranger' }, 'stranger')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('commits a millisecond before the deadline with every read before the first write, and replays it exactly after the deadline', async () => {
    clockAt('2026-09-21T12:14:59.999Z');
    await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'committed' });
    const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
    expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);

    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    vi.setSystemTime(new Date('2026-09-21T12:20:00.000Z'));
    await expect(rechargeHostConsoleFromShuttle.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });

  it('keeps a recharge open while a hold freezes time left past the old deadline', async () => {
    clockAt('2026-09-21T12:40:00.000Z', { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-21T12:10:00.000Z' });
    await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'held-recharge' })))
      .resolves.toMatchObject({ status: 'committed' });
  });

  // Review R4-N1: a lifted phase with no readable clock, the shape stored before #679, is closed.
  it('refuses a recharge when the stored phase has no readable clock, writing nothing', async () => {
    mock.documents.get('sessions/s1')!.turnPhase = { turn: 3, airspace: { state: 'lifted' } };
    await expect(rechargeHostConsoleFromShuttle.run(request({ ...command, requestId: 'clockless-recharge' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Transfer is only available during Coordination Phase.',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
// By the table, a service shuttle recharges a console only when fuelled, so it is refused, and the
// refusal names the missing fuel rather than unavailable state.
describe('before any maintenance stored a shuttle fuel record (#691)', () => {
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.maintenanceCycles = { quellon: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } };
    delete session.shuttleFuelled;
  });

  it('refuses a recharge because the service shuttle is not fuelled', async () => {
    await expect(rechargeHostConsoleFromShuttle.run(request({
      ...command, requestId: 'cycle-one', expectedCycle: 1, expectedMaintenanceRevision: 0,
    }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Fuel this service shuttle before recharging a console.',
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean entry', { condor: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(rechargeHostConsoleFromShuttle.run(request({
      ...command, requestId: 'cycle-one', expectedCycle: 1, expectedMaintenanceRevision: 0,
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/state is unavailable/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): the recharge fuel refusal carries the shuttle-not-fuelled reason, so the client shows
// its fuel line. The seeded cycle-1 record stores the shuttle as unfuelled. A wrong actor is refused
// first, without the reason; nothing is written either way.
describe('the service-shuttle recharge fuel refusal names fuel (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'unfuelled', expectedCycle: 1, expectedMaintenanceRevision: 0 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.maintenanceCycles = { quellon: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } };
    session.shuttleFuelled = { condor: false };
  });

  it('refuses an unfuelled recharge with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(rechargeHostConsoleFromShuttle.run(request(cycleOneCommand))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await rechargeHostConsoleFromShuttle.run(request(cycleOneCommand, 'stranger'))
      .catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
