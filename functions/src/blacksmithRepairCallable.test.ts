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
  // #645: a fleet-group collection read returns every stored part.
  const groupDocs = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(snapshot) });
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

import { repairConsolesFromBlacksmith } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { coordinationWindowCases } from './testing/coordinationWindowCases';

const command = {
  sessionId: 's1', requestId: 'repair-1', expectedControlRevision: 2,
  expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'icebreaker',
  systemIds: ['reactor', 'storage'],
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 3,
    activeRoleIds: ['icebreaker-engineer'], activeVesselIds: ['icebreaker'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'now' }],
    shuttleControl: { blacksmith: {
      shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleFuelled: { blacksmith: true },
    shipDamage: { icebreaker: { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false } },
    shipResources: { icebreaker: {
      ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2,
    } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-engineer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['icebreaker'], memberUids: ['holder'],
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
    await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has(`sessions/s1/commandReceipts/${requestId}`)).toBe(false);
  }
});

it('rejects a replay receipt whose result is not exactly bound to the repair request', async () => {
  put('sessions/s1/commandReceipts/repair-1', {
    fingerprint: {
      action: 'blacksmith-repair', sessionId: 's1', requestId: 'repair-1',
      actorUid: 'holder', instanceId: null, expectedRevision: 0,
      payload: {
        expectedControlRevision: 2, expectedCycle: 3, hostShipId: 'icebreaker',
        systemIds: ['reactor', 'storage'],
      },
    },
    result: {
      status: 'committed', sessionId: 's1', requestId: 'repair-1', shuttleId: 'blacksmith',
      hostShipId: 'dione', systemIds: ['reactor', 'storage'], materialsRemaining: 4,
      cycle: 3, repairRevision: 1,
    },
  });
  await expect(repairConsolesFromBlacksmith.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('atomically spends materials, repairs selected consoles, records the cycle, and replays once', async () => {
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'blacksmith', hostShipId: 'icebreaker',
    systemIds: ['reactor', 'storage'], materialsRemaining: 4, cycle: 3, repairRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipDamage: { icebreaker: { damagedSystemIds: ['jump-drive'], destroyed: false } },
    shipResources: { icebreaker: { materials: 4 } },
    blacksmithRepairs: {
      cycle: 3, revision: 1,
      hosts: [{ shipId: 'icebreaker', systemIds: ['reactor', 'storage'] }],
    },
  });
  expect(mock.documents.get('sessions/s1/events/blacksmith-repair-repair-1')).toMatchObject({
    type: 'blacksmith-repair', shuttleId: 'blacksmith', hostShipId: 'icebreaker',
    systemIds: ['reactor', 'storage'], materialsSpent: 8,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('advances the vessel action revision of the Icebreaker host only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { icebreaker: 4, aegis: 9 };
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ icebreaker: 5, aegis: 9 });
});

it('canonicalizes a reverse-order selection so an exact retry replays without writes', async () => {
  const reverse = { ...command, requestId: 'repair-reverse', systemIds: ['storage', 'reactor'] };
  await expect(repairConsolesFromBlacksmith.run(request(reverse))).resolves.toMatchObject({
    status: 'committed', systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromBlacksmith.run(request(reverse))).resolves.toMatchObject({
    status: 'replayed', systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('returns a request-bound stale envelope for an eligible repair without writing anything', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Fields;
  (control.blacksmith as Fields).revision = 3;

  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId: 'repair-1', shuttleId: 'blacksmith',
    expectedHostShipId: 'icebreaker', systemIds: ['reactor', 'storage'],
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRepairRevision: 0, currentRepairRevision: 0,
    expectedCycle: 3, currentCycle: 3,
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/repair-1')).toBe(false);
  expect(mock.documents.has('sessions/s1/events/blacksmith-repair-repair-1')).toBe(false);
});

it.each([
  ['control revision', (session: Fields) => {
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }, { ...command, requestId: 'stale-control' }],
  ['repair revision', (session: Fields) => {
    session.blacksmithRepairs = {
      cycle: 3, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }],
    };
  }, { ...command, requestId: 'stale-repair' }],
  ['cycle', (session: Fields) => {
    session.currentTurn = 4;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 4 };
  }, { ...command, requestId: 'stale-cycle', expectedCycle: 2 }],
])('returns a no-write stale envelope when only the %s advanced and the repair remains eligible', async (_label, change, data) => {
  change(mock.documents.get('sessions/s1')!);
  await expect(repairConsolesFromBlacksmith.run(request(data))).resolves.toMatchObject({
    status: 'stale', sessionId: 's1', requestId: data.requestId, shuttleId: 'blacksmith',
    expectedHostShipId: 'icebreaker', systemIds: ['reactor', 'storage'],
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/commandReceipts/${data.requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/events/blacksmith-repair-${data.requestId}`)).toBe(false);
});

it.each([
  ['foreign actor', 'other', command, () => {}],
  ['future control revision', 'holder', { ...command, requestId: 'future-control', expectedControlRevision: 3 }, () => {}],
  ['future repair revision', 'holder', { ...command, requestId: 'future-repair', expectedRepairRevision: 1 }, () => {}],
  ['future cycle', 'holder', { ...command, requestId: 'future-cycle', expectedCycle: 4 }, () => {}],
  ['former holder', 'holder', { ...command, requestId: 'former-holder' }, (session: Fields) => {
    ((session.shuttleControl as Fields).blacksmith as Fields).holderUid = 'other';
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['lost group membership', 'holder', { ...command, requestId: 'lost-group' }, (session: Fields, group: Fields) => {
    void session;
    group.memberUids = ['other'];
  }],
  ['changed dock', 'holder', { ...command, requestId: 'changed-dock' }, (session: Fields) => {
    session.shuttleDockings = [{ shuttleId: 'blacksmith', shipId: 'aegis', dockedAt: 'now' }];
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['selection no longer damaged', 'holder', { ...command, requestId: 'repaired-selection' }, (session: Fields) => {
    (session.shipDamage as Fields).icebreaker = { damagedSystemIds: ['jump-drive'], destroyed: false };
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['destroyed host', 'holder', { ...command, requestId: 'destroyed-host' }, (session: Fields) => {
    (session.shipDamage as Fields).icebreaker = { damagedSystemIds: ['reactor', 'storage'], destroyed: true };
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['insufficient materials', 'holder', { ...command, requestId: 'insufficient-materials' }, (session: Fields) => {
    (session.shipResources as Fields).icebreaker = { ore: 0, fuel: 4, food: 11, water: 9, materials: 7 };
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['exhausted host quota', 'holder', { ...command, requestId: 'host-quota' }, (session: Fields) => {
    session.blacksmithRepairs = {
      cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['jump-drive'] }],
    };
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['missing second-host fuel', 'holder', { ...command, requestId: 'second-host-fuel' }, (session: Fields) => {
    session.blacksmithRepairs = {
      cycle: 3, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }],
    };
    (session.shuttleFuelled as Fields).blacksmith = false;
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
  ['future repair ledger', 'holder', { ...command, requestId: 'future-ledger' }, (session: Fields) => {
    session.blacksmithRepairs = {
      cycle: 4, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['jump-drive'] }],
    };
    ((session.shuttleControl as Fields).blacksmith as Fields).revision = 3;
  }],
])('withholds stale data after %s and makes no writes', async (_label, uid, data, change) => {
  const session = mock.documents.get('sessions/s1')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  change(session, group);
  await expect(repairConsolesFromBlacksmith.run(request(data, uid)))
    .rejects.toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/commandReceipts/${data.requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/events/blacksmith-repair-${data.requestId}`)).toBe(false);
});

it('rejects Team Phase, insufficient materials, and malformed repair history without mutation', async () => {
  const session = mock.documents.get('sessions/s1')!;
  (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId: 'team' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  (session.turnPhase as Fields).airspace = { state: 'lifted', tickerActive: true, pressAccess: true };
  session.shipResources = { icebreaker: {
    ore: 0, fuel: 4, food: 11, water: 9, materials: 7, securityTeams: 2,
  } };
  await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId: 'poor' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shipResources = { icebreaker: {
    ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2,
  } };
  session.blacksmithRepairs = { cycle: 3, revision: 1, hosts: 'invalid' };
  await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId: 'malformed' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['paused-spent', { timerPause: { window: 'open', remainingMs: 0, pausedAt: '2099-09-21T12:01:00.000Z' } }],
  ['expired', { openAirspaceEndsAt: '2000-01-01T00:00:00.000Z' }],
])('rejects a %s Coordination window without mutation', async (_label, phasePatch) => {
  const session = mock.documents.get('sessions/s1')!;
  session.turnPhase = { ...(session.turnPhase as Fields), ...phasePatch };
  await expect(repairConsolesFromBlacksmith.run(request({
    ...command, requestId: `window-${_label}`,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

const blacksmithAuditPath = 'sessions/s1/actionAudits/repair-1';
const blacksmithAuditPaths = () => [...mock.documents.keys()].filter((path) => path.includes('/actionAudits/'));

it('records one attributable Blacksmith repair audit that replay never rewrites', async () => {
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'committed', repairRevision: 1 });
  expect(mock.documents.get(blacksmithAuditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'icebreaker-engineer',
    action: 'blacksmith-repair', phase: 'active', requestId: 'repair-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(blacksmithAuditPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'replayed', repairRevision: 1 });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(blacksmithAuditPath)).toBe(audit);
});

it('writes no Blacksmith repair audit for a denied actor', async () => {
  await expect(repairConsolesFromBlacksmith.run(request(command, 'stranger'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(blacksmithAuditPaths()).toEqual([]);
});

it('fails closed on an orphaned Blacksmith repair audit or a mismatched audit on replay', async () => {
  put(blacksmithAuditPath, { action: 'blacksmith-repair' });
  await expect(repairConsolesFromBlacksmith.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(blacksmithAuditPath);
  await repairConsolesFromBlacksmith.run(request(command));
  mock.documents.get(blacksmithAuditPath)!.revision = 2;
  await expect(repairConsolesFromBlacksmith.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/repair-1';
  const committed = await repairConsolesFromBlacksmith.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'blacksmith-repair', requestId: 'repair-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'] }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/repair-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(repairConsolesFromBlacksmith.run(request(command, 'stranger'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

// #481: the holder is checked by a new command's domain step, not the declared
// row, so a caller who does not hold the craft is refused on a first request.
it('refuses a first Blacksmith repair request from a caller who does not hold the craft, writing nothing', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Fields;
  session.shuttleControl = { ...control, blacksmith: { ...control.blacksmith as Fields, holderUid: 'someone-else' } };
  await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId: 'first-from-non-holder' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'Only the current Blacksmith holder may repair consoles.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/first-from-non-holder')).toBe(false);
});

it('replays a Blacksmith repair receipt as the previous release stored it, never backfilling its receipt-bound audit', async () => {
  // Stored by the previous release (main 33e8c2f60) for this exact repair.
  const committedReply = {
    status: 'committed', sessionId: 's1', requestId: 'repair-previous-release', shuttleId: 'blacksmith',
    hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'], materialsRemaining: 4, cycle: 3, repairRevision: 1,
  };
  const receiptPath = 'sessions/s1/commandReceipts/repair-previous-release';
  const auditPath = 'sessions/s1/actionAudits/repair-previous-release';
  const detailPath = 'sessions/s1/actionAuditDetails/repair-previous-release';
  const previousRelease = {
    reply: committedReply,
    replayReply: { ...committedReply, status: 'replayed' },
    session: {
      ...mock.documents.get('sessions/s1')!,
      shipDamage: { icebreaker: { damagedSystemIds: ['jump-drive'], destroyed: false } },
      shipResources: { icebreaker: { ore: 0, fuel: 4, food: 11, water: 9, materials: 4, securityTeams: 2 } },
      blacksmithRepairs: { cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor', 'storage'] }] },
      updatedAt: 'server-time',
    },
    event: {
      sessionId: 's1', actorUid: 'holder', actorRoleId: 'icebreaker-engineer', turn: 3, phase: 'active',
      type: 'blacksmith-repair', requestId: 'repair-previous-release', revision: 1,
      serverTime: '2026-11-26T12:47:54.629Z', visibility: 'member', createdAt: 'server-time',
      shuttleId: 'blacksmith', hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'], materialsSpent: 8,
    },
    receiptDocuments: {
      [receiptPath]: {
        fingerprint: {
          action: 'blacksmith-repair', sessionId: 's1', requestId: 'repair-previous-release', actorUid: 'holder',
          instanceId: null, expectedRevision: 0,
          payload: { expectedControlRevision: 2, expectedCycle: 3, hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'] },
        },
        result: committedReply,
        createdAt: 'server-time',
      },
      [auditPath]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'icebreaker-engineer',
        action: 'blacksmith-repair', phase: 'active', requestId: 'repair-previous-release', revision: 1,
        outcome: 'committed', resolutionSource: 'server-rules', redactionPolicy: 'action-audit-metadata-only-v1',
        createdAt: 'server-time',
      },
      [detailPath]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'blacksmith-repair',
        requestId: 'repair-previous-release', revision: 1, resolutionSource: 'server-rules', audience: 'facilitator',
        choice: { expectedControlRevision: 2, expectedCycle: 3, hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'] },
        result: committedReply,
        redactionPolicy: 'action-audit-gm-detail-v1',
        createdAt: 'server-time',
      },
    } as Record<string, Fields>,
  };
  const repair = request({ ...command, requestId: 'repair-previous-release' });

  // A repair committed now stores the same receipt, audit and facilitator detail.
  await expect(repairConsolesFromBlacksmith.run(repair)).resolves.toEqual(previousRelease.reply);
  for (const [path, fields] of Object.entries(previousRelease.receiptDocuments)) {
    expect(mock.documents.get(path)).toEqual(fields);
  }

  const seedPreviousRelease = () => {
    put('sessions/s1', previousRelease.session);
    put('sessions/s1/events/blacksmith-repair-repair-previous-release', previousRelease.event);
    for (const [path, fields] of Object.entries(previousRelease.receiptDocuments)) put(path, structuredClone(fields));
  };
  seedPreviousRelease();
  let stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromBlacksmith.run(repair)).resolves.toEqual(previousRelease.replayReply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);

  // Without its audit, the receipt replays and invents neither the audit nor the detail.
  seedPreviousRelease();
  mock.documents.delete(auditPath);
  mock.documents.delete(detailPath);
  stored = JSON.stringify([...mock.documents]);
  await expect(repairConsolesFromBlacksmith.run(repair)).resolves.toEqual(previousRelease.replayReply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

it('backfills a Blacksmith repair receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/repair-1';
  await repairConsolesFromBlacksmith.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'repair-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(repairConsolesFromBlacksmith.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// Blacksmith reads the phase of its dock, icebreaker in fleet-1; fleet-2 holds aegis.
describe('a Blacksmith repair while a Wolf attack holds one part of a split fleet (#651)', () => {
  const dockPart = { id: 'fleet-1', vesselIds: ['icebreaker'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['aegis'] };
  function declareSplitAttack(target: typeof dockPart): void {
    const session = mock.documents.get('sessions/s1')!;
    session.activeVesselIds = ['icebreaker', 'aegis'];
    session.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }

  it.each([
    ['commits when the attack holds the other part', otherPart, undefined],
    ['refuses when the attack holds the dock\'s part', dockPart, 'Transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    declareSplitAttack(target);
    const run = repairConsolesFromBlacksmith.run(request(command));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed' });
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

// #645 (craft-part-check review N5): the Blacksmith repair checks its docked host against the
// holder's own part of a split fleet through the shared part rule, and says so in the crew's words.
const SHUTTLE_AWAY = 'Your shuttle is docked with another part of the fleet. Use it there once a scout taxi carries you across, or once the fleet rejoins.';

it('refuses, in the crew\'s words, a Blacksmith repair while it is docked with the other part of a split fleet (#645)', async () => {
  splitParts([
    { id: 'fleet-1', vesselIds: ['icebreaker'], memberUids: ['holder'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'] },
  ], ['icebreaker', 'aegis'], 'aegis', 'blacksmith');
  await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId: 'cross-part', expectedHostShipId: 'aegis' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('repairs from a Blacksmith docked in the holder\'s own part of a split fleet (#645)', async () => {
  splitParts([
    { id: 'fleet-1', vesselIds: ['icebreaker'], memberUids: ['holder'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'] },
  ], ['icebreaker', 'aegis'], 'icebreaker', 'blacksmith');
  await expect(repairConsolesFromBlacksmith.run(request({ ...command, requestId: 'same-part' })))
    .resolves.toMatchObject({ status: 'committed', hostShipId: 'icebreaker' });
});

// #679 round 7: the hold-aware Coordination window, shared with the other timed console callables.
coordinationWindowCases({
  name: 'Blacksmith repair', mock,
  run: (data, uid) => repairConsolesFromBlacksmith.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
// By the table, an unfuelled Blacksmith repairs one ship; fuel only adds a second.
describe('before any maintenance stored a shuttle fuel record (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it('commits an unfuelled Blacksmith repair on its first ship in cycle 1', async () => {
    await expect(repairConsolesFromBlacksmith.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'], cycle: 1,
    });
    expect(mock.documents.get('sessions/s1')!.blacksmithRepairs).toMatchObject({
      cycle: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor', 'storage'] }],
    });
  });

  it('still refuses a second ship in the same cycle because it needs fuel', async () => {
    mock.documents.get('sessions/s1')!.blacksmithRepairs = {
      cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }],
    };
    await expect(repairConsolesFromBlacksmith.run(request({ ...cycleOneCommand, expectedRepairRevision: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/before repairing a second ship/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['text', 'fuelled'],
    ['a non-boolean entry', { blacksmith: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(repairConsolesFromBlacksmith.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): a race past the console's fuel gate reaches this refusal, so it carries the
// shuttle-not-fuelled reason and the client shows its fuel line, never the generic one. A wrong actor
// is refused first, without the reason; nothing is written either way.
describe('the Blacksmith fuel refusal names fuel (#691)', () => {
  const secondShip = { ...command, requestId: 'unfuelled-second', expectedCycle: 1, expectedRepairRevision: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { blacksmith: false };
    session.blacksmithRepairs = { cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }] };
  });

  it('refuses an unfuelled second ship with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(repairConsolesFromBlacksmith.run(request(secondShip))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await repairConsolesFromBlacksmith.run(request(secondShip, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
  // 0.6.4 (release 0.6.3 security review N1, mutant M7 in shuttleRuleRejected): a shuttle-rule refusal that is not
  // about fuel carries no reason, so the client shows the plain conflict line, never the fuel line.
  it.each([
    ['a fuelled', true],
    ['an unfuelled', false],
  ] as const)('refuses %s Blacksmith a third ship without any refusal reason and writes nothing', async (_label, fuelled) => {
    const session = mock.documents.get('sessions/s1')!;
    session.shuttleFuelled = { blacksmith: fuelled };
    session.blacksmithRepairs = { cycle: 1, revision: 1, hosts: [
      { shipId: 'aegis', systemIds: ['reactor'] }, { shipId: 'dione', systemIds: ['reactor'] },
    ] };
    const refusal = await repairConsolesFromBlacksmith.run(request(secondShip)).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/at most two ships/),
      details: { commandError: 'conflict' } });
    expect((refusal as { details?: { reason?: unknown } }).details).not.toHaveProperty('reason');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
