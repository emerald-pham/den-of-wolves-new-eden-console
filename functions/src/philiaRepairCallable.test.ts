import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => { const fields = documents.get(path); return {
    exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path),
    get: (field: string) => fields?.[field], data: () => fields,
  }; };
  // #647: a fleet-group collection read returns every stored part.
  const groupDocs = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map((key) => snapshot(key)) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? groupDocs(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [path, value] of Object.entries(fields)) {
      const parts = path.split('.');
      if (parts.length === 1) current[path] = value;
      else {
        let cursor = current;
        for (let index = 0; index < parts.length - 1; index += 1) {
          const key = parts[index]!;
          cursor[key] = { ...((cursor[key] as Fields | undefined) ?? {}) };
          cursor = cursor[key] as Fields;
        }
        cursor[parts.at(-1)!] = value;
      }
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

import { repairConsolesFromPhilia } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { coordinationWindowCases } from './testing/coordinationWindowCases';
import { planFleetTaxiTransfer } from './fleetGroupOperations';
import type { FleetGroupRecord } from './fleetGroups';

const command = {
  sessionId: 's1', requestId: 'repair-1', expectedControlRevision: 2,
  expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'dione',
  systemIds: ['reactor', 'storage'],
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 3,
    activeRoleIds: ['dione-engineer'], activeVesselIds: ['dione'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'now' }],
    shuttleControl: { philia: {
      shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleFuelled: { philia: true },
    shipDamage: { dione: { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false } },
    shipResources: { dione: {
      ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2,
    } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'dione-engineer',
    activeConsoleRoleId: 'dione-engineer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['dione'], memberUids: ['holder'],
  });
});

it('rejects every legacy M1 request namespace collision before any write', async () => {
  const requestId = 'repair-legacy-collision';
  const legacyPaths = [
    `sessions/s1/setupMutationRequests/${requestId}`,
    `sessions/s1/gmResponsibilityRequests/${requestId}`,
    `sessions/s1/seatMutationRequests/${requestId}`,
    `sessions/s1/loyaltyAssignmentRequests/${requestId}`,
    `sessionStartRequests/s1_${requestId}`,
    `sessions/s1/events/setup-confirm-${requestId}`,
    `sessions/s1/events/gm-responsibility-${requestId}`,
    `sessions/s1/events/start-${requestId}`,
    `sessions/s1/events/seat-claim-${requestId}`,
    `sessions/s1/events/seat-release-${requestId}`,
    `sessions/s1/events/${requestId}`,
    `sessions/s1/events/press-availability-${requestId}`,
  ];
  const baseSession = { ...mock.documents.get('sessions/s1')! };
  const basePlayer = { ...mock.documents.get('sessions/s1/players/holder')! };
  const baseGroup = { ...mock.documents.get('sessions/s1/fleetGroups/fleet-1')! };

  for (const path of legacyPaths) {
    mock.documents.clear(); mock.set.mockClear(); mock.update.mockClear();
    put('sessions/s1', baseSession);
    put('sessions/s1/players/holder', basePlayer);
    put('sessions/s1/fleetGroups/fleet-1', baseGroup);
    put(path, { legacy: true });
    await expect(repairConsolesFromPhilia.run(request({ ...command, requestId })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has(`sessions/s1/commandReceipts/${requestId}`)).toBe(false);
  }
});

it('rejects a replay receipt whose result is not exactly bound to the repair request', async () => {
  put('sessions/s1/commandReceipts/repair-1', {
    fingerprint: {
      action: 'philia-repair', sessionId: 's1', requestId: 'repair-1',
      actorUid: 'holder', instanceId: null, expectedRevision: 0,
      payload: {
        expectedControlRevision: 2, expectedCycle: 3, hostShipId: 'dione',
        systemIds: ['reactor', 'storage'],
      },
    },
    result: {
      status: 'committed', sessionId: 's1', requestId: 'repair-1', shuttleId: 'philia',
      hostShipId: 'aegis', systemIds: ['reactor', 'storage'], materialsRemaining: 4,
      cycle: 3, repairRevision: 1,
    },
  });
  await expect(repairConsolesFromPhilia.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('atomically spends materials, repairs selected consoles, records the cycle, and replays once', async () => {
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'philia', hostShipId: 'dione',
    systemIds: ['reactor', 'storage'], materialsRemaining: 4, cycle: 3, repairRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipDamage: { dione: { damagedSystemIds: ['jump-drive'], destroyed: false } },
    shipResources: { dione: { materials: 4 } },
    philiaRepairs: {
      cycle: 3, revision: 1,
      hosts: [{ shipId: 'dione', systemIds: ['reactor', 'storage'] }],
    },
  });
  expect(mock.documents.get('sessions/s1/events/philia-repair-repair-1')).toMatchObject({
    type: 'philia-repair', shuttleId: 'philia', hostShipId: 'dione',
    systemIds: ['reactor', 'storage'], materialsSpent: 8,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('advances the vessel action revision of the Dione host only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { dione: 4, aegis: 9 };
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ dione: 5, aegis: 9 });
});

it('canonicalizes a reverse-order selection so an exact retry replays without writes', async () => {
  const reverse = { ...command, requestId: 'repair-reverse', systemIds: ['storage', 'reactor'] };
  await expect(repairConsolesFromPhilia.run(request(reverse))).resolves.toMatchObject({
    status: 'committed', systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromPhilia.run(request(reverse))).resolves.toMatchObject({
    status: 'replayed', systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('requires server-recorded fuel for a second eligible ship and caps the cycle at two ships', async () => {
  let session = mock.documents.get('sessions/s1')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  session.activeVesselIds = ['dione', 'aegis', 'shepherd'];
  group.vesselIds = ['dione', 'aegis', 'shepherd'];
  session.shipDamage = {
    dione: { damagedSystemIds: ['reactor', 'storage'], destroyed: false },
    aegis: { damagedSystemIds: ['reactor'], destroyed: false },
    shepherd: { damagedSystemIds: ['reactor'], destroyed: false },
  };
  session.shipResources = {
    dione: { ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2 },
    aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 4, securityTeams: 9 },
    shepherd: { ore: 0, fuel: 4, food: 10, water: 8, materials: 4, securityTeams: 2 },
  };
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({
    hostShipId: 'dione', repairRevision: 1,
  });
  session = mock.documents.get('sessions/s1')!;

  session.shuttleDockings = [{ shuttleId: 'philia', shipId: 'aegis', dockedAt: 'now' }];
  session.shuttleFuelled = { philia: false };
  const secondShipCommand = {
    ...command, requestId: 'second-ship', expectedRepairRevision: 1,
    expectedHostShipId: 'aegis', systemIds: ['reactor'],
  };
  const writesBeforeFuelFailure = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromPhilia.run(request(secondShipCommand)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writesBeforeFuelFailure);

  session.shuttleFuelled = { philia: true };
  await expect(repairConsolesFromPhilia.run(request(secondShipCommand))).resolves.toMatchObject({
    hostShipId: 'aegis', repairRevision: 2,
  });
  session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [{ shuttleId: 'philia', shipId: 'shepherd', dockedAt: 'now' }];
  await expect(repairConsolesFromPhilia.run(request({
    ...secondShipCommand, requestId: 'third-ship', expectedRepairRevision: 2,
    expectedHostShipId: 'shepherd',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('rejects unknown client fields and holders outside the authoritative fleet group', async () => {
  await expect(repairConsolesFromPhilia.run(request({ ...command, fuelled: true })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  group.memberUids = ['someone-else'];
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'foreign-group' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['control', (session: Fields) => {
    session.shuttleControl = { philia: {
      shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 3,
    } };
    return { ...command, requestId: 'stale-control', expectedControlRevision: 2 };
  }],
  ['repair ledger', (session: Fields) => {
    session.philiaRepairs = { cycle: 3, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['jump-drive'] }] };
    return { ...command, requestId: 'stale-repair', expectedRepairRevision: 0, systemIds: ['reactor'] };
  }],
  ['Coordination cycle', (session: Fields) => {
    session.currentTurn = 4;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 4 };
    return { ...command, requestId: 'stale-cycle', expectedCycle: 3, systemIds: ['reactor'] };
  }],
])('returns a minimal no-write stale envelope for an entitled holder with a stale %s', async (_label, prepare) => {
  const session = mock.documents.get('sessions/s1')!;
  const data = prepare(session);
  const result = await repairConsolesFromPhilia.run(request(data));
  expect(result).toEqual({
    status: 'stale', sessionId: 's1', requestId: data.requestId, shuttleId: 'philia',
    expectedHostShipId: 'dione', systemIds: [...data.systemIds].sort(),
    expectedControlRevision: data.expectedControlRevision,
    currentControlRevision: session.shuttleControl instanceof Object
      ? ((session.shuttleControl as Fields).philia as Fields).revision
      : 2,
    expectedRepairRevision: data.expectedRepairRevision,
    currentRepairRevision: (session.philiaRepairs as Fields | undefined)?.revision ?? 0,
    expectedCycle: data.expectedCycle, currentCycle: session.currentTurn,
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/commandReceipts/${data.requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/events/philia-repair-${data.requestId}`)).toBe(false);
  expect(JSON.stringify(result)).not.toContain('holder');
  expect(JSON.stringify(result)).not.toContain('fleet-1');
  expect(JSON.stringify(result)).not.toContain('materials');
});

it.each([
  ['unknown active role', (session: Fields) => {
    session.activeRoleIds = ['dione-engineer', 'unknown-role'];
    return session;
  }],
  ['inactive role', (session: Fields, actor: Fields) => {
    actor.assignedRoleId = 'dione-captain';
    actor.activeConsoleRoleId = 'dione-captain';
    return session;
  }],
  ['lost holder authority', (session: Fields) => {
    session.shuttleControl = { philia: {
      shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'other', revision: 3,
    } };
    return session;
  }],
  ['lost fleet group membership', (session: Fields, actor: Fields, group: Fields) => {
    group.memberUids = ['someone-else'];
    return session;
  }],
  ['moved dock', (session: Fields) => {
    session.shuttleDockings = [{ shuttleId: 'philia', shipId: 'aegis', dockedAt: 'now' }];
    return session;
  }],
  ['ambiguous dock', (session: Fields) => {
    session.shuttleDockings = [
      { shuttleId: 'philia', shipId: 'dione', dockedAt: 'now' },
      { shuttleId: 'philia', shipId: 'dione', dockedAt: 'again' },
    ];
    return session;
  }],
  ['closed Coordination', (session: Fields) => {
    (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
    return session;
  }],
])('fails closed without a stale reply after %s', async (_label, prepare) => {
  const session = mock.documents.get('sessions/s1')!;
  const actor = mock.documents.get('sessions/s1/players/holder')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  prepare(session, actor, group);
  session.shuttleControl = { philia: {
    shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner',
    holderUid: (session.shuttleControl as Fields | undefined)?.philia
      ? ((session.shuttleControl as Fields).philia as Fields).holderUid : 'holder',
    revision: 3,
  } };
  await expect(repairConsolesFromPhilia.run(request({
    ...command, requestId: `authority-${_label.replaceAll(' ', '-')}`,
  }))).rejects.toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a foreign actor before disclosing stale repair state', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleControl = { philia: {
    shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'holder', revision: 3,
  } };
  await expect(repairConsolesFromPhilia.run(request({
    ...command, requestId: 'foreign-holder-stale',
  }, 'other'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects Team Phase, insufficient materials, and malformed repair history without mutation', async () => {
  const session = mock.documents.get('sessions/s1')!;
  (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'team' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  (session.turnPhase as Fields).airspace = { state: 'lifted', tickerActive: true, pressAccess: true };
  session.shipResources = { dione: {
    ore: 0, fuel: 4, food: 11, water: 9, materials: 7, securityTeams: 2,
  } };
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'poor' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shipResources = { dione: {
    ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2,
  } };
  session.philiaRepairs = { cycle: 3, revision: 1, hosts: 'invalid' };
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'malformed' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['paused-spent', { timerPause: { window: 'open', remainingMs: 0, pausedAt: '2099-09-21T12:01:00.000Z' } }],
  ['expired', { openAirspaceEndsAt: '2000-01-01T00:00:00.000Z' }],
])('rejects a %s Coordination window without mutation', async (_label, phasePatch) => {
  const session = mock.documents.get('sessions/s1')!;
  session.turnPhase = { ...(session.turnPhase as Fields), ...phasePatch };
  await expect(repairConsolesFromPhilia.run(request({
    ...command, requestId: `window-${_label}`,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

const philiaAuditPath = 'sessions/s1/actionAudits/repair-1';
const philiaAuditPaths = () => [...mock.documents.keys()].filter((path) => path.includes('/actionAudits/'));

it('records one attributable Philia repair audit that replay never rewrites', async () => {
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'committed', repairRevision: 1 });
  expect(mock.documents.get(philiaAuditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'dione-engineer',
    action: 'philia-repair', phase: 'active', requestId: 'repair-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(philiaAuditPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'replayed', repairRevision: 1 });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(philiaAuditPath)).toBe(audit);
});

it('writes no Philia repair audit for a denied actor', async () => {
  await expect(repairConsolesFromPhilia.run(request(command, 'stranger'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(philiaAuditPaths()).toEqual([]);
});

it('fails closed on an orphaned Philia repair audit or a mismatched audit on replay', async () => {
  put(philiaAuditPath, { action: 'philia-repair' });
  await expect(repairConsolesFromPhilia.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(philiaAuditPath);
  await repairConsolesFromPhilia.run(request(command));
  mock.documents.get(philiaAuditPath)!.revision = 2;
  await expect(repairConsolesFromPhilia.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/repair-1';
  const committed = await repairConsolesFromPhilia.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'philia-repair', requestId: 'repair-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ hostShipId: 'dione', systemIds: ['reactor', 'storage'] }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/repair-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(repairConsolesFromPhilia.run(request(command, 'stranger'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

it('refuses an escaping caller off the Engineer console with the console refusal, as before', async () => {
  put('sessions/s1/players/escaper', {
    role: 'player', connected: true, assignedRoleId: 'dione-captain', activeConsoleRoleId: null, fleetGroupId: 'fleet-1',
    escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 8 },
  });
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'escaping-off-console' }, 'escaper')))
    .rejects.toMatchObject({ code: 'permission-denied', message: 'The active Dione Engineer console is required.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('#582 refuses a Philia the Ring repair consumed, telling the crew why, without mutation', async () => {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shuttleDockings: [],
    candidateCraftReservations: { philia: { code: 'N', groupId: 'fleet-1', coordinate: '6798',
      sourceId: 'ring-shuttle', cycle: 3 } } });
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'consumed' })))
    .rejects.toMatchObject({ code: 'failed-precondition',
      message: 'This Engineering Shuttle was used to repair the Ancient Jump Ring and cannot act again.' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

// #647: a scout taxi carried the Dione Engineer into AEGIS's part; Dione stayed in the other part.
it('refuses a Philia repair from a Dione Engineer console a scout taxi carried into another part of a split fleet (#647)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['dione', 'aegis'],
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'aegis', dockedAt: 'now' }],
    shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
    shipResources: { ...session.shipResources as Fields,
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 12, securityTeams: 9 } } });
  put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, fleetGroupId: 'fleet-2' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['holder'],
    memberShipIds: { holder: 'aegis' } });
  await expect(repairConsolesFromPhilia.run(request({ ...command, requestId: 'cross-part',
    expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

// #645 (from #647): the repair checks the holder's own part of a split fleet directly, for the
// Dione Engineer console and for the Philia's docked host ship.
describe('a Philia repair checks the holder\'s own part of a split fleet (#645)', () => {
  const SHUTTLE_AWAY = 'Your shuttle is docked with another part of the fleet. Its repairs wait until the fleet rejoins.';
  function splitFleet(dockShipId: string, holderGroupId: string, parts: readonly (Fields | FleetGroupRecord)[]): void {
    const session = mock.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['dione', 'aegis', 'shepherd'],
      shuttleDockings: [{ shuttleId: 'philia', shipId: dockShipId, dockedAt: 'now' }],
      shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
      shipResources: { ...session.shipResources as Fields,
        aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 12, securityTeams: 9 } } });
    put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, fleetGroupId: holderGroupId });
    for (const part of parts) put(`sessions/s1/fleetGroups/${part.id as string}`, { ...part } as Fields);
  }
  const aegisRepair = { ...command, requestId: 'split-repair', expectedHostShipId: 'aegis', systemIds: ['reactor'] };

  it('commits for a holder in the same part as Dione and the Philia\'s host', async () => {
    splitFleet('aegis', 'fleet-1', [
      { id: 'fleet-1', vesselIds: ['dione', 'aegis'], memberUids: ['holder'], memberShipIds: { holder: 'dione' } },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['crew-2'], memberShipIds: { 'crew-2': 'shepherd' } },
    ]);
    await expect(repairConsolesFromPhilia.run(request(aegisRepair))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'aegis', systemIds: ['reactor'],
    });
    expect(mock.documents.get('sessions/s1')).toMatchObject({ shipResources: { aegis: { materials: 8 } } });
  });

  it('refuses, in the crew\'s words, a Philia docked with the other part while the holder stands with Dione', async () => {
    splitFleet('aegis', 'fleet-1', [
      { id: 'fleet-1', vesselIds: ['dione', 'shepherd'], memberUids: ['holder'], memberShipIds: { holder: 'dione' } },
      { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'], memberShipIds: { 'crew-2': 'aegis' } },
    ]);
    await expect(repairConsolesFromPhilia.run(request(aegisRepair)))
      .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  // Craft-part-check review N2: the part check reads the authoritative dock, never the client's
  // expectedHostShipId. A request naming a ship in the holder's part is refused for the real dock.
  it('refuses a Philia docked with the other part even when the request names a host in the holder\'s part', async () => {
    splitFleet('aegis', 'fleet-1', [
      { id: 'fleet-1', vesselIds: ['dione', 'shepherd'], memberUids: ['holder'], memberShipIds: { holder: 'dione' } },
      { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'], memberShipIds: { 'crew-2': 'aegis' } },
    ]);
    await expect(repairConsolesFromPhilia.run(request({ ...aegisRepair, requestId: 'spoofed-host', expectedHostShipId: 'shepherd' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('commits once a scout taxi carries the holder back aboard Dione, and not before', async () => {
    const before: FleetGroupRecord[] = [
      { id: 'fleet-1', vesselIds: ['dione', 'aegis'], memberUids: ['crew-1'], memberShipIds: { 'crew-1': 'dione' } },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['pilot', 'holder'],
        memberShipIds: { pilot: 'shepherd', holder: 'shepherd' } },
    ];
    splitFleet('aegis', 'fleet-2', before);
    await expect(repairConsolesFromPhilia.run(request({ ...aegisRepair, requestId: 'before-taxi' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    const taxi = planFleetTaxiTransfer({ actorUid: 'pilot', groups: before, sourceGroupId: 'fleet-2',
      targetGroupId: 'fleet-1', anchorShipId: 'shepherd', targetShipId: 'dione',
      payload: { kind: 'players', playerUids: ['holder'] },
      passengers: [{ uid: 'holder', groupId: 'fleet-2', hostShipId: 'shepherd', connected: true }] });
    splitFleet('aegis', taxi.targetGroupId, taxi.groups);
    await expect(repairConsolesFromPhilia.run(request(aegisRepair))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'aegis',
    });
  });
});

it('backfills a Philia repair receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/repair-1';
  await repairConsolesFromPhilia.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'repair-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(repairConsolesFromPhilia.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// Philia reads the phase of its dock, dione in fleet-1; fleet-2 holds aegis.
describe('a Philia repair while a Wolf attack holds one part of a split fleet (#651)', () => {
  const dockPart = { id: 'fleet-1', vesselIds: ['dione'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['aegis'] };
  function declareSplitAttack(target: typeof dockPart): void {
    const session = mock.documents.get('sessions/s1')!;
    session.activeVesselIds = ['dione', 'aegis'];
    session.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }

  it.each([
    ['commits when the attack holds the other part', otherPart, undefined],
    ['refuses when the attack holds the dock\'s part', dockPart, 'Transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    declareSplitAttack(target);
    const run = repairConsolesFromPhilia.run(request(command));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed' });
    } else {
      await expect(run).rejects.toMatchObject({ code: 'failed-precondition', message: refusal });
      expect(mock.update).not.toHaveBeenCalled();
    }
  });
});

// #679 round 7: the hold-aware Coordination window, shared with the other timed console callables.
coordinationWindowCases({
  name: 'Philia repair', mock,
  run: (data, uid) => repairConsolesFromPhilia.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record, and
// until the Philia's host reaches its Reactor step the record has no Philia entry. By the table, an
// unfuelled Philia repairs one ship; fuel only adds a second.
describe('before maintenance stored the Philia\'s fuel (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it.each([
    ['no fuel record at all', undefined],
    ['a fuel record with no Philia entry', { blacksmith: true }],
  ])('commits an unfuelled Philia repair on its first ship with %s', async (_label, stored) => {
    if (stored !== undefined) mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(repairConsolesFromPhilia.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'dione', systemIds: ['reactor', 'storage'], cycle: 1,
    });
  });

  it('still refuses a second ship in the same cycle because it needs fuel', async () => {
    mock.documents.get('sessions/s1')!.philiaRepairs = {
      cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }],
    };
    await expect(repairConsolesFromPhilia.run(request({ ...cycleOneCommand, expectedRepairRevision: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/before repairing a second ship/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean Philia entry', { philia: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(repairConsolesFromPhilia.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): a race past the console's fuel gate reaches this refusal, so it carries the
// shuttle-not-fuelled reason and the client shows its fuel line, never the generic one. A wrong actor
// is refused first, without the reason; nothing is written either way.
describe('the Philia fuel refusal names fuel (#691)', () => {
  const secondShip = { ...command, requestId: 'unfuelled-second', expectedCycle: 1, expectedRepairRevision: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { philia: false };
    session.philiaRepairs = { cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }] };
  });

  it('refuses an unfuelled second ship with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(repairConsolesFromPhilia.run(request(secondShip))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await repairConsolesFromPhilia.run(request(secondShip, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
