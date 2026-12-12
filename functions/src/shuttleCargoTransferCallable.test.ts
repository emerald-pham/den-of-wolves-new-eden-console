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
      if (child && (root === 'shipResources' || root === 'shuttleCargo' || root === 'vesselActionRevisions')) {
        current[root] = { ...((current[root] as Fields | undefined) ?? {}), [child]: value };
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
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string) { super(message); } },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_s: string, h: (event: unknown) => unknown) => ({ run: h }) }));

import { transferShuttleCargoCommand } from './index';
import { pursuitEmergencyPauseCases } from './testing/pursuitEmergencyPauseCases';

const command = {
  sessionId: 's1', requestId: 'cargo-1', shuttleId: 'hummingbird', resourceId: 'food',
  direction: 'load', amount: 2, expectedControlRevision: 0,
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 1,
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2099-09-06T12:05:00.000Z', openAirspaceEndsAt: '2099-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'now' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'owner',
      holderUid: 'holder', revision: 0,
    } },
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 0 } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/owner', {
    role: 'player', connected: true, assignedRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['holder', 'owner'] });
});

it('moves cargo across both ledgers once and replays without another write', async () => {
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({
    status: 'committed', hostShipId: 'quellon', shipAmount: 8, shuttleAmount: 3,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: { quellon: expect.objectContaining({ food: 8 }) },
    shuttleCargo: { hummingbird: expect.objectContaining({ food: 3 }) },
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('advances the vessel action revision of the Quellon host only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { quellon: 4, aegis: 9 };
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ quellon: 5, aegis: 9 });
});

it('moves Macaw Scrap between the current host and Macaw atomically', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['capybara-captain', 'capybara-recycler'];
  session.activeVesselIds = ['capybara'];
  session.shuttleDockings = [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'now' }];
  session.shuttleControl = { macaw: {
    shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: 'holder',
    holderUid: 'holder', revision: 0,
  } };
  session.shipResources = { capybara: {
    ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3,
  } };
  session.shuttleCargo = { macaw: { scrap: 1 } };
  mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'capybara-captain';
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['capybara'];

  const macawCommand = { ...command, requestId: 'macaw-scrap', shuttleId: 'macaw', resourceId: 'scrap', amount: 2 };
  await expect(transferShuttleCargoCommand.run(request(macawCommand))).resolves.toMatchObject({
    status: 'committed', hostShipId: 'capybara', shipAmount: 1, shuttleAmount: 3,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: { capybara: expect.objectContaining({ scrap: 1 }) },
    shuttleCargo: { macaw: expect.objectContaining({ scrap: 3 }) },
  });
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.set.mock.calls.map(([target]) => (target as { path: string }).path).sort()).toEqual([
    'sessions/s1/actionAuditDetails/macaw-scrap', 'sessions/s1/actionAudits/macaw-scrap',
    'sessions/s1/commandReceipts/macaw-scrap',
  ]);
});

it('moves Boa Scrap, and only Scrap, between the Capybara and the Boa atomically', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['capybara-captain', 'capybara-recycler'];
  session.activeVesselIds = ['capybara'];
  session.shuttleDockings = [{ shuttleId: 'boa', shipId: 'capybara', dockedAt: 'now' }];
  session.shuttleControl = { boa: {
    shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder', holderUid: 'holder', revision: 0,
  } };
  session.shipResources = { capybara: {
    ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3,
  } };
  session.shuttleCargo = { boa: { scrap: 2 } };
  mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'capybara-recycler';
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['capybara'];

  const boaCommand = { ...command, requestId: 'boa-scrap', shuttleId: 'boa', resourceId: 'scrap',
    direction: 'unload', amount: 2 };
  await expect(transferShuttleCargoCommand.run(request(boaCommand))).resolves.toMatchObject({
    status: 'committed', hostShipId: 'capybara', shipAmount: 5, shuttleAmount: 0,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: { capybara: expect.objectContaining({ scrap: 5 }) },
    shuttleCargo: { boa: expect.objectContaining({ scrap: 0 }) },
  });
  await expect(transferShuttleCargoCommand.run(request({ ...boaCommand, requestId: 'boa-food',
    resourceId: 'food', direction: 'load' }))).rejects.toMatchObject({ code: expect.any(String) });
});

it.each([
  ['foreign holder', 'owner', command],
  ['forbidden type', 'holder', { ...command, requestId: 'ore', resourceId: 'ore' }],
  ['negative amount', 'holder', { ...command, requestId: 'negative', amount: -1 }],
] as const)('rejects %s without mutation', async (_label, uid, data) => {
  await expect(transferShuttleCargoCommand.run(request(data, uid))).rejects.toMatchObject({
    code: expect.stringMatching(/invalid-argument|permission-denied|failed-precondition/),
  });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('returns only target-bound current control revision for the still-authorized holder without a receipt or ledger write', async () => {
  const stale = {
    ...command, requestId: 'stale-control', expectedControlRevision: 0,
  };
  mock.documents.get('sessions/s1')!.shuttleControl = { hummingbird: {
    shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'owner',
    holderUid: 'holder', revision: 1,
  } };

  await expect(transferShuttleCargoCommand.run(request(stale))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId: 'stale-control', shuttleId: 'hummingbird',
    hostShipId: 'quellon', resourceId: 'food', direction: 'load', amount: 2,
    expectedControlRevision: 0, currentControlRevision: 1,
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect([...mock.documents.keys()].some((path) => path.includes('commandReceipts'))).toBe(false);
});

it('does not disclose a stale revision after the actor loses current shuttle-holder authority', async () => {
  mock.documents.get('sessions/s1')!.shuttleControl = { hummingbird: {
    shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'owner',
    holderUid: 'owner', revision: 1,
  } };

  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'lost-holder',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects cargo movement outside the live Coordination phase without mutation', async () => {
  mock.documents.get('sessions/s1')!.turnPhase = {
    turn: 1, airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };

  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'wrong-phase',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet restricts the one session
// airspace, but the other part keeps its open airspace until the window closes.
const splitAttackPhase = (openForMs = 600_000) => ({
  turn: 1, teamPhaseEndsAt: new Date(Date.now() - 60_000).toISOString(),
  openAirspaceEndsAt: new Date(Date.now() + openForMs).toISOString(),
  airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
});
const declaredAttack = (fields: Fields = {}) => ({
  type: 'wolf-attack-state', status: 'declared', attackId: 'attack-1', turn: 1,
  airspaceLocked: true, targetGroupId: 'fleet-2', targetGroupVesselIds: ['aegis'], ...fields,
});

it('keeps cargo moving in the part of a split fleet a Wolf attack spares', async () => {
  mock.documents.get('sessions/s1')!.turnPhase = splitAttackPhase();
  put('sessions/s1/wolfAttackState/current', declaredAttack());

  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'spared-part',
  }))).resolves.toMatchObject({ status: 'committed', hostShipId: 'quellon', shipAmount: 8, shuttleAmount: 3 });
});

it.each([
  ['the attacked part', { attack: { targetGroupVesselIds: ['quellon', 'aegis'] } }],
  ['an attack with no stored part', { attack: { targetGroupVesselIds: undefined } }],
  ['a malformed part', { attack: { targetGroupVesselIds: 'aegis' } }],
  ['an attack from an earlier cycle', { attack: { turn: 0 } }],
  ['a closed airspace window', { openForMs: -1_000 }],
] as const)('still refuses cargo during a Wolf attack for %s without mutation', async (_case, variant) => {
  mock.documents.get('sessions/s1')!.turnPhase = splitAttackPhase('openForMs' in variant ? variant.openForMs : undefined);
  const attack: Fields = declaredAttack('attack' in variant ? variant.attack : {});
  for (const [key, value] of Object.entries(attack)) if (value === undefined) delete attack[key];
  put('sessions/s1/wolfAttackState/current', attack);

  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'held-part',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects cargo movement when the authoritative phase clock is absent without mutation', async () => {
  delete mock.documents.get('sessions/s1')!.turnPhase;

  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'missing-phase-clock',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/no current server phase/i),
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects transit, cross-group host, and insufficient inventory without mutation', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [];
  await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'transit' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleDockings = [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'now' }];
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = [];
  await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'foreign' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['quellon'];
  await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'short', amount: 11 }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('rejects missing authoritative ship inventory without restoring seeded resources', async () => {
  mock.documents.get('sessions/s1')!.shipResources = {};
  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'missing-inventory',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a stale player fleet-group pointer after canonical membership is removed', async () => {
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['owner'];
  await expect(transferShuttleCargoCommand.run(request({
    ...command, requestId: 'removed-member',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('lets the Colonel holding Chepu move only security teams with its Refinery host once', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['refinery-124-pdf-colonel'];
  session.activeVesselIds = ['refinery-124'];
  session.shuttleDockings = [{ shuttleId: 'chepu', shipId: 'refinery-124', dockedAt: 'now' }];
  session.shuttleControl = { chepu: {
    shuttleId: 'chepu', ownerRoleId: 'refinery-124-pdf-colonel', ownerUid: 'holder',
    holderUid: 'holder', revision: 2,
  } };
  session.shipResources = { 'refinery-124': {
    ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 4,
  } };
  session.shuttleCargo = { chepu: { securityTeams: 1 } };
  mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'refinery-124-pdf-colonel';
  mock.documents.get('sessions/s1/players/owner')!.assignedRoleId = 'refinery-124-pdf-colonel';
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['refinery-124'];
  const chepuCommand = {
    ...command, requestId: 'chepu-teams', shuttleId: 'chepu', resourceId: 'securityTeams',
    amount: 2, expectedControlRevision: 2,
  };

  for (const [uid, data, message] of [
    ['owner', { ...chepuCommand, requestId: 'chepu-not-holder' }, /current shuttle holder/i],
    ['holder', { ...chepuCommand, requestId: 'chepu-food', resourceId: 'food' }, /printed cargo rule/i],
  ] as const) {
    await expect(transferShuttleCargoCommand.run(request(data, uid))).rejects.toMatchObject({
      code: expect.stringMatching(/invalid-argument|permission-denied|failed-precondition/),
      message: expect.stringMatching(message),
    });
  }
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();

  await expect(transferShuttleCargoCommand.run(request(chepuCommand))).resolves.toMatchObject({
    status: 'committed', hostShipId: 'refinery-124', resourceId: 'securityTeams',
    shipAmount: 2, shuttleAmount: 3,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: { 'refinery-124': expect.objectContaining({ securityTeams: 2, food: 10 }) },
    shuttleCargo: { chepu: { securityTeams: 3 } },
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(transferShuttleCargoCommand.run(request(chepuCommand))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shuttleCargo: { chepu: { securityTeams: 3 } },
  });
});

const auditPath = 'sessions/s1/actionAudits/cargo-1';

it('records one attributable cargo audit with its original actor, request, phase and revision', async () => {
  await transferShuttleCargoCommand.run(request(command));
  expect(mock.documents.get(auditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'quellon-explorer',
    action: 'shuttle-cargo-transfer', phase: 'active', requestId: 'cargo-1', revision: 0,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(auditPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(auditPath)).toBe(audit);
});

it('attributes a replacement holder\'s cargo audit to the replacement role it now plays', async () => {
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'quellon-explorer', replacementRoleId: 'comms-officer',
    activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1',
  });
  await transferShuttleCargoCommand.run(request(command));
  expect(mock.documents.get(auditPath)).toMatchObject({ actorUid: 'holder', actorRoleId: 'comms-officer' });
});

it('writes no cargo audit for a denied actor or a stale control revision', async () => {
  await expect(transferShuttleCargoCommand.run(request(command, 'owner'))).rejects.toMatchObject({
    code: expect.any(String),
  });
  mock.documents.get('sessions/s1')!.shuttleControl = { hummingbird: {
    shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'owner',
    holderUid: 'holder', revision: 1,
  } };
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'stale' });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAudits/'))).toBe(false);
});

it('fails closed on an orphaned cargo audit or a mismatched audit on replay', async () => {
  put(auditPath, { action: 'shuttle-cargo-transfer' });
  await expect(transferShuttleCargoCommand.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(auditPath);
  await transferShuttleCargoCommand.run(request(command));
  mock.documents.get(auditPath)!.actorUid = 'owner';
  await expect(transferShuttleCargoCommand.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('replays a receipt that predates standardized audits without inventing its metadata', async () => {
  await transferShuttleCargoCommand.run(request(command));
  mock.documents.delete(auditPath);
  mock.set.mockClear();
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.has(auditPath)).toBe(false);
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/cargo-1';
  const committed = await transferShuttleCargoCommand.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'shuttle-cargo-transfer', requestId: 'cargo-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 2 }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/cargo-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(transferShuttleCargoCommand.run(request(command, 'owner'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

// #481: the holder is checked by a new command's domain step, not the declared
// row, so a caller who does not hold the craft is refused on a first request.
it('refuses a first cargo transfer request from a caller who does not hold the craft, writing nothing', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Fields;
  session.shuttleControl = { ...control, hummingbird: { ...control.hummingbird as Fields, holderUid: 'someone-else' } };
  await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'first-from-non-holder' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'Only the current shuttle holder may transfer its cargo.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/first-from-non-holder')).toBe(false);
});

it('backfills a shuttle cargo transfer receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/cargo-1';
  await transferShuttleCargoCommand.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'cargo-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

/** #645: split the fleet: the holder's part and the other part, each a stored fleet group. */
function splitParts(parts: readonly Fields[], activeVesselIds: readonly string[], dockShipId: string, shuttleId: string): void {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: [...activeVesselIds],
    shuttleDockings: [{ shuttleId, shipId: dockShipId, dockedAt: 'now' }] });
  for (const part of parts) put(`sessions/s1/fleetGroups/${part.id as string}`, part);
}

// #645 (craft-part-check review N5): the cargo transfer checks the shuttle's docked host against the
// holder's own part of a split fleet through the shared part rule, and says so in the crew's words.
const SHUTTLE_AWAY = 'Your shuttle is docked with another part of the fleet. Use it there once a scout taxi carries you across, or once the fleet rejoins.';

it('refuses, in the crew\'s words, cargo for a shuttle docked with the other part of a split fleet (#645)', async () => {
  splitParts([
    { id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['holder', 'owner'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'] },
  ], ['quellon', 'aegis'], 'aegis', 'hummingbird');
  const session = mock.documents.get('sessions/s1')!;
  session.shipResources = { ...session.shipResources as Fields,
    aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 } };
  await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'cross-part' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('moves cargo for a shuttle docked in the holder\'s own part of a split fleet (#645)', async () => {
  splitParts([
    { id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['holder', 'owner'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'] },
  ], ['quellon', 'aegis'], 'quellon', 'hummingbird');
  await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'same-part' })))
    .resolves.toMatchObject({ status: 'committed', hostShipId: 'quellon' });
});

// #679 round 4: the stored airspace stays lifted after the Coordination deadline
// until the facilitator advances the cycle, so the server clock closes a cargo transfer.
describe('transferShuttleCargoCommand closes with the Coordination deadline (#679)', () => {
  afterEach(() => vi.useRealTimers());

  function clockAt(instant: string, timerPause?: Fields): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mock.documents.get('sessions/s1')!.turnPhase = {
      turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      ...(timerPause ? { timerPause } : {}),
    };
  }

  it.each([
    ['exactly at the deadline', '2026-09-06T12:20:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-06T12:25:00.000Z'],
  ])('refuses a transfer that arrives %s without any write', async (_label, instant) => {
    clockAt(instant);
    await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'late-cargo' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Transfer is only available during Coordination Phase.',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('still refuses a caller outside the session after the deadline, writing nothing', async () => {
    clockAt('2026-09-06T12:25:00.000Z');
    await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'late-stranger' }, 'stranger')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('commits a millisecond before the deadline with every read before the first write, and replays it exactly after the deadline', async () => {
    clockAt('2026-09-06T12:19:59.999Z');
    await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'committed' });
    const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
    expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);

    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    vi.setSystemTime(new Date('2026-09-06T12:25:00.000Z'));
    await expect(transferShuttleCargoCommand.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });

  it('keeps a transfer open while a hold freezes time left past the old deadline', async () => {
    clockAt('2026-09-06T12:40:00.000Z', { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T12:15:00.000Z' });
    await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'held-cargo' })))
      .resolves.toMatchObject({ status: 'committed' });
  });

  // Review R4-N1: a lifted phase with no readable clock, the shape stored before #679, is closed.
  it('refuses a transfer when the stored phase has no readable clock, writing nothing', async () => {
    mock.documents.get('sessions/s1')!.turnPhase = { turn: 1, airspace: { state: 'lifted' } };
    await expect(transferShuttleCargoCommand.run(request({ ...command, requestId: 'clockless-cargo' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Transfer is only available during Coordination Phase.',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

// #679 round 11: the server already pauses a new cargo transfer for a pursuit emergency through
// requireActionPhase; these rows guard that, with the wrong actor and the exact replay.
pursuitEmergencyPauseCases({
  name: 'Shuttle cargo transfer', mock,
  run: (data, uid) => transferShuttleCargoCommand.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});
