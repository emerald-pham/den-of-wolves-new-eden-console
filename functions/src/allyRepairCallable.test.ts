import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';
import { coordinationWindowCases } from './testing/coordinationWindowCases';
import { pursuitEmergencyPauseCases } from './testing/pursuitEmergencyPauseCases';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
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
  const get = vi.fn(async (target: { path: string }) => snapshot(target.path));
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
  return { documents, get, set, update, db: { doc: ref, runTransaction } };
});

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: Date) {}
    static fromDate(value: Date) { return new MockTimestamp(value); }
    toDate() { return this.value; }
  },
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (optionsOrHandler: unknown, maybeHandler?: (request: unknown) => unknown) => ({
    run: maybeHandler ?? optionsOrHandler,
  }),
}));

import { Timestamp } from 'firebase-admin/firestore';
import { repairConsolesFromAlly } from './allyRepairCallable';

const command = {
  sessionId: 's1', requestId: 'ally-repair-1', expectedControlRevision: 2,
  expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'shepherd',
  systemIds: ['reactor', 'storage'],
};
const request = (data: Fields, uid = 'holder') => callableRequest(data, uid);
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });
const baseSession = () => ({
  phase: 'active', currentTurn: 3,
  activeRoleIds: ['joint-engineering-shepherd-icebreaker'],
  activeVesselIds: ['shepherd', 'icebreaker'],
  turnPhase: {
    turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
    openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  },
  shuttleDockings: [{ shuttleId: 'ally', shipId: 'shepherd', dockedAt: 'facilitator-set' }],
  shuttleControl: { ally: {
    shuttleId: 'ally', ownerRoleId: 'joint-engineering-shepherd-icebreaker',
    ownerUid: 'union-owner', holderUid: 'holder', revision: 2,
  } },
  shuttleFuelled: { ally: true },
  shipDamage: {
    shepherd: { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false },
    icebreaker: { damagedSystemIds: ['reactor', 'storage'], destroyed: false },
  },
  shipResources: {
    shepherd: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12, securityTeams: 2 },
    icebreaker: { ore: 0, fuel: 4, food: 11, water: 9, materials: 8, securityTeams: 2 },
  },
});
const basePlayer = () => ({
  role: 'player', connected: true, assignedRoleId: 'joint-engineering-shepherd-icebreaker',
  activeConsoleRoleId: 'joint-engineering-shepherd-icebreaker', fleetGroupId: 'fleet-1',
});
const baseGroup = () => ({
  id: 'fleet-1', vesselIds: ['shepherd', 'icebreaker'], memberUids: ['holder'],
});
const resetFixture = () => {
  mock.documents.clear();
  mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear(); mock.db.runTransaction.mockClear();
  put('sessions/s1', baseSession());
  put('sessions/s1/players/holder', basePlayer());
  put('sessions/s1/fleetGroups/fleet-1', baseGroup());
};

beforeEach(resetFixture);

it('atomically repairs the facilitator-set Ally host, exposes only the outcome, and replays once', async () => {
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toEqual({
    status: 'committed', sessionId: 's1', requestId: 'ally-repair-1', shuttleId: 'ally',
    hostShipId: 'shepherd', systemIds: ['reactor', 'storage'], materialsRemaining: 4,
    cycle: 3, repairRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipDamage: { shepherd: { damagedSystemIds: ['jump-drive'], destroyed: false } },
    shipResources: { shepherd: { materials: 4 } },
    allyRepairs: { cycle: 3, revision: 1, hosts: [{ shipId: 'shepherd', systemIds: ['reactor', 'storage'] }] },
  });
  const receipt = mock.documents.get('sessions/s1/commandReceipts/ally-repair-1');
  expect(receipt?.fingerprint).toMatchObject({ action: 'ally-repair', actorUid: 'holder' });
  expect(receipt?.result).not.toHaveProperty('ownerUid');
  expect(receipt?.result).not.toHaveProperty('holderUid');
  expect(receipt?.result).not.toHaveProperty('fleetGroupId');
  expect(mock.documents.get('sessions/s1/events/ally-repair-ally-repair-1')).toMatchObject({
    type: 'ally-repair',
    visibility: 'member',
    shuttleId: 'ally', hostShipId: 'shepherd',
    systemIds: ['reactor', 'storage'], materialsSpent: 8,
  });
  expect(mock.documents.get('sessions/s1/events/ally-repair-ally-repair-1'))
    .not.toHaveProperty('actorUid');

  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  (mock.documents.get('sessions/s1') as Fields).phase = 'debrief';
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('canonicalizes selection order into a stable receipt fingerprint', async () => {
  const reverse = { ...command, requestId: 'ally-repair-reverse', systemIds: ['storage', 'reactor'] };
  await expect(repairConsolesFromAlly.run(request(reverse))).resolves.toMatchObject({
    status: 'committed', systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromAlly.run(request(reverse))).resolves.toMatchObject({
    status: 'replayed', systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('requires server-recorded Ally fuel for a second Union ship', async () => {
  await repairConsolesFromAlly.run(request({ ...command, systemIds: ['reactor'] }));
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [{ shuttleId: 'ally', shipId: 'icebreaker', dockedAt: 'later' }];
  session.shuttleFuelled = { ally: false };
  const secondHost = {
    ...command, requestId: 'ally-second-host', expectedRepairRevision: 1,
    expectedHostShipId: 'icebreaker', systemIds: ['storage'],
  };
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromAlly.run(request(secondHost)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  session.shuttleFuelled = { ally: true };
  await expect(repairConsolesFromAlly.run(request(secondHost))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'ally', hostShipId: 'icebreaker', repairRevision: 2,
  });
});

it.each([
  ['stale control revision', { ...command, expectedControlRevision: 1 }, undefined],
  ['stale repair revision', command, {
    cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['jump-drive'] }],
  }],
] as const)('returns a minimal no-write stale envelope for a still-authorized %s retry', async (_label, staleCommand, ledger) => {
  if (ledger) (mock.documents.get('sessions/s1') as Fields).allyRepairs = ledger;
  const beforeSession = structuredClone(mock.documents.get('sessions/s1'));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromAlly.run(request(staleCommand))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId: 'ally-repair-1', shuttleId: 'ally',
    expectedHostShipId: 'shepherd', systemIds: ['reactor', 'storage'],
    expectedControlRevision: staleCommand.expectedControlRevision, currentControlRevision: 2,
    expectedRepairRevision: staleCommand.expectedRepairRevision,
    currentRepairRevision: ledger ? 1 : 0,
    expectedCycle: 3, currentCycle: 3,
  });
  expect(mock.documents.get('sessions/s1')).toEqual(beforeSession);
  expect(mock.documents.has('sessions/s1/commandReceipts/ally-repair-1')).toBe(false);
  expect(mock.documents.has('sessions/s1/events/ally-repair-ally-repair-1')).toBe(false);
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

type AuthorityDocuments = { session: Fields; player: Fields; group: Fields };
type AuthorityChange = (documents: AuthorityDocuments) => void;
const authorityChanges: readonly [string, AuthorityChange, string][] = [
  ['holder changed', ({ session }) => {
    (session.shuttleControl as Fields).ally = {
      shuttleId: 'ally', ownerRoleId: 'joint-engineering-shepherd-icebreaker',
      ownerUid: 'union-owner', holderUid: 'someone-else', revision: 3,
    };
  }, 'permission-denied'],
  ['fleet-group membership changed', ({ group }) => {
    group.memberUids = ['someone-else'];
  }, 'permission-denied'],
];
it.each(authorityChanges)('does not return stale revisions after %s', async (_label, changeAuthority, code) => {
  const session = mock.documents.get('sessions/s1')!;
  const player = mock.documents.get('sessions/s1/players/holder')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  changeAuthority({ session, player, group });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromAlly.run(request({ ...command, expectedControlRevision: 1 })))
    .rejects.toMatchObject({ code });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it.each([
  ['copied craft field', { request: { shuttleId: 'philia' }, code: 'invalid-argument' }],
  ['wrong active role', { player: { assignedRoleId: 'dione-engineer' }, code: 'permission-denied' }],
  ['removed Union role', { session: { activeRoleIds: ['dione-engineer'] }, code: 'permission-denied' }],
  ['wrong Ally holder', { session: { shuttleControl: { ally: {
    shuttleId: 'ally', ownerRoleId: 'joint-engineering-shepherd-icebreaker',
    ownerUid: 'union-owner', holderUid: 'someone-else', revision: 2,
  } } }, code: 'permission-denied' }],
  ['copied Philia identity under Ally key', { session: { shuttleControl: { ally: {
    shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'holder', revision: 2,
  } } }, code: 'permission-denied' }],
  ['host outside Union pairing', { session: { shuttleDockings: [{ shuttleId: 'ally', shipId: 'dione', dockedAt: 'bad' }] } }],
  ['host outside fleet group', { group: { vesselIds: ['icebreaker'] }, code: 'permission-denied' }],
  ['stale host expectation', { request: { expectedHostShipId: 'icebreaker' } }],
  ['future control revision', { request: { expectedControlRevision: 3 } }],
  ['future repair revision', { request: { expectedRepairRevision: 1 } }],
  ['missing live coordination window', { session: { turnPhase: { state: 'restricted' } } }],
  ['malformed server fuel', { session: { shuttleFuelled: { ally: 'yes' } } }],
  ['malformed server repair history', { session: { allyRepairs: { cycle: 3, revision: -1, hosts: [] } } }],
  ['unknown host damage-deck id', { request: { systemIds: ['not-a-damage-card'] } }],
] as const)('rejects %s before writing', async (_label, change) => {
  const session = mock.documents.get('sessions/s1')!;
  const player = mock.documents.get('sessions/s1/players/holder')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  const requestData = { ...command };
  if ('session' in change) Object.assign(session, change.session);
  if ('player' in change) Object.assign(player, change.player);
  if ('group' in change) Object.assign(group, change.group);
  if ('request' in change) Object.assign(requestData, change.request);
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromAlly.run(request(requestData))).rejects.toMatchObject({
    code: 'code' in change ? change.code : 'failed-precondition',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('rejects cross-action receipts and legacy request namespaces before mutation', async () => {
  put('sessions/s1/commandReceipts/ally-repair-1', {
    fingerprint: {
      action: 'philia-repair', sessionId: 's1', requestId: 'ally-repair-1', actorUid: 'holder',
      instanceId: null, expectedRevision: 0, payload: {},
    },
    result: {},
  });
  await expect(repairConsolesFromAlly.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.delete('sessions/s1/commandReceipts/ally-repair-1');
  put('sessions/s1/events/setup-confirm-ally-repair-1', { legacy: true });
  await expect(repairConsolesFromAlly.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects an unbound Ally repair event without revealing it through a replay', async () => {
  put('sessions/s1/events/ally-repair-ally-repair-1', { type: 'ally-repair', actorUid: 'holder' });
  await expect(repairConsolesFromAlly.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

const allyAuditPath = 'sessions/s1/actionAudits/ally-repair-1';
const allyAuditPaths = () => [...mock.documents.keys()].filter((path) => path.includes('/actionAudits/'));

it('records one attributable Ally repair audit that replay never rewrites', async () => {
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'committed', repairRevision: 1 });
  expect(mock.documents.get(allyAuditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'joint-engineering-shepherd-icebreaker',
    action: 'ally-repair', phase: 'active', requestId: 'ally-repair-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(allyAuditPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'replayed', repairRevision: 1 });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(allyAuditPath)).toBe(audit);
});

it('writes no Ally repair audit for a denied actor', async () => {
  await expect(repairConsolesFromAlly.run(request(command, 'stranger'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(allyAuditPaths()).toEqual([]);
});

it('fails closed on an orphaned Ally repair audit or a mismatched audit on replay', async () => {
  put(allyAuditPath, { action: 'ally-repair' });
  await expect(repairConsolesFromAlly.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(allyAuditPath);
  await repairConsolesFromAlly.run(request(command));
  mock.documents.get(allyAuditPath)!.revision = 2;
  await expect(repairConsolesFromAlly.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/ally-repair-1';
  const committed = await repairConsolesFromAlly.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'ally-repair', requestId: 'ally-repair-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ hostShipId: 'shepherd', systemIds: ['reactor', 'storage'] }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/ally-repair-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(repairConsolesFromAlly.run(request(command, 'stranger'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

const fled = { status: 'fled', shipId: 'shepherd', destructionEventId: 'destroyed-1', revision: 2, fleeRequestId: 'flee-1' };
it.each([
  ['an escaping holder', { escapeState: fled }],
  ['a kicked holder', { kickedAt: 'kicked' }],
  ['a disconnected holder', { connected: false }],
  ['a holder with stale presence', { lastSeenAt: Timestamp.fromDate(new Date(Date.now() - 60_000)) }],
  ['an observer holding the Ally', { role: 'observer' }],
] as const)('refuses %s before writing', async (_label, change) => {
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, change);
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairConsolesFromAlly.run(request(command))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('refuses an unsigned caller before reading the session', async () => {
  await expect(repairConsolesFromAlly.run(callableRequest(command)))
    .rejects.toMatchObject({ code: 'unauthenticated', message: 'Sign in before repairing consoles.' });
  expect(mock.db.runTransaction).not.toHaveBeenCalled();
});

it('backfills a Ally repair receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/ally-repair-1';
  await repairConsolesFromAlly.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'ally-repair-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('advances the vessel action revision of the Ally host only (#623)', async () => {
  (mock.documents.get('sessions/s1') as Fields).vesselActionRevisions = { shepherd: 4, icebreaker: 9 };
  await expect(repairConsolesFromAlly.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')?.vesselActionRevisions).toEqual({ shepherd: 5, icebreaker: 9 });
});

coordinationWindowCases({
  name: 'Ally repair', mock,
  run: (data, uid) => repairConsolesFromAlly.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #679 round 11: the pursuit emergency pause refuses a new request as every other crew action does.
pursuitEmergencyPauseCases({
  name: 'Ally repair', mock,
  run: (data, uid) => repairConsolesFromAlly.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record, and
// until the Ally's host reaches its Reactor step the record has no Ally entry. By the table, an
// unfuelled Ally repairs one ship; fuel only adds a second.
describe('before maintenance stored the Ally\'s fuel (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it.each([
    ['no fuel record at all', undefined],
    ['a fuel record with no Ally entry', { blacksmith: true }],
  ])('commits an unfuelled Ally repair on its first ship with %s', async (_label, stored) => {
    if (stored !== undefined) mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(repairConsolesFromAlly.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'shepherd', systemIds: ['reactor', 'storage'], cycle: 1,
    });
  });

  it('still refuses a second ship in the same cycle because it needs fuel', async () => {
    mock.documents.get('sessions/s1')!.allyRepairs = {
      cycle: 1, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }],
    };
    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    await expect(repairConsolesFromAlly.run(request({ ...cycleOneCommand, expectedRepairRevision: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/before repairing a second ship/) });
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });

  it.each([
    ['a list', []],
    ['a non-boolean Ally entry', { ally: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    await expect(repairConsolesFromAlly.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });
});

// 0.6.3 (#691): a race can reach the fuel refusal after the console enabled a second ship, so the
// refusal carries the shuttle-not-fuelled reason and the client shows its fuel line, never the
// generic line. A wrong actor learns nothing about fuel, and nothing is written either way.
describe('the Ally fuel refusal names fuel (#691)', () => {
  const secondHost = {
    ...command, requestId: 'ally-unfuelled-second', expectedRepairRevision: 1,
    expectedHostShipId: 'icebreaker', systemIds: ['storage'],
  };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.allyRepairs = { cycle: 3, revision: 1, hosts: [{ shipId: 'shepherd', systemIds: ['reactor'] }] };
    session.shuttleDockings = [{ shuttleId: 'ally', shipId: 'icebreaker', dockedAt: 'later' }];
    session.shuttleFuelled = { ally: false };
  });

  it('refuses an unfuelled second ship with the shuttle-not-fuelled reason and writes nothing', async () => {
    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    await expect(repairConsolesFromAlly.run(request(secondHost))).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
    const refusal = await repairConsolesFromAlly.run(request(secondHost, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  });

  it('does not call a fuelled Ally\'s spent two-ship allowance a fuel refusal', async () => {
    mock.documents.get('sessions/s1')!.allyRepairs = { cycle: 3, revision: 1,
      hosts: [{ shipId: 'shepherd', systemIds: ['reactor'] }, { shipId: 'icebreaker', systemIds: ['reactor'] }] };
    mock.documents.get('sessions/s1')!.shuttleFuelled = { ally: true };
    const refusal = await repairConsolesFromAlly.run(request({ ...secondHost, systemIds: ['reactor'] }))
      .catch((cause: unknown) => cause);
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
  });
});
