import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import {
  boaRecyclingCommandFingerprint,
  isBoaRecyclingCallableReply,
  parseBoaRecyclingCallableCommand,
} from './boaRecyclingCallable';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return { exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path),
      get: (field: string) => fields?.[field], data: () => fields };
  };
  // A fleet-group collection read answers with every stored group (#647).
  const collection = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map(snapshot) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? collection(target.path) : snapshot(target.path));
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

import { recycleWithBoa } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { coordinationWindowCases } from './testing/coordinationWindowCases';

const command = {
  sessionId: 's1', requestId: 'boa-recycling-1', recipeId: 'food',
  expectedControlRevision: 2, expectedRecyclingRevision: 0,
  expectedCycle: 3, expectedHostShipId: 'aegis',
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

function seedState(): void {
  put('sessions/s1', {
    phase: 'active', currentTurn: 3,
    activeRoleIds: ['capybara-captain', 'capybara-recycler'],
    activeVesselIds: ['capybara', 'aegis'],
    turnPhase: { turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
    shuttleDockings: [
      { shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'now' },
      { shuttleId: 'boa', shipId: 'aegis', dockedAt: 'later' },
    ],
    shuttleControl: {
      macaw: { shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: 'captain', holderUid: 'captain', revision: 0 },
      boa: { shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder', holderUid: 'holder', revision: 2 },
    },
    shuttleFuelled: { macaw: false, boa: true },
    shipResources: {
      capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 },
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 },
    },
    shuttleCargo: { boa: { scrap: 3 }, macaw: { scrap: 2 } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'capybara-recycler', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['capybara', 'aegis'], memberUids: ['holder'],
  });
}

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  seedState();
});

it('parses only a complete printed Boa recycling command and binds replay to the actor', () => {
  expect(parseBoaRecyclingCallableCommand(command)).toEqual(command);
  expect(parseBoaRecyclingCallableCommand({ ...command, unexpected: true })).toBeNull();
  expect(parseBoaRecyclingCallableCommand({ ...command, recipeId: 'securityTeams' })).toBeNull();
  const parsed = parseBoaRecyclingCallableCommand(command)!;
  expect(boaRecyclingCommandFingerprint('holder', parsed)).toMatchObject({
    action: 'boa-recycling', actorUid: 'holder', expectedRevision: 0,
    payload: { recipeId: 'food', expectedCycle: 3, hostShipId: 'aegis' },
  });
});

it('atomically spends the current docked host food, adds one Boa Scrap, records the cycle, and replays once', async () => {
  await expect(recycleWithBoa.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'boa', hostShipId: 'aegis', recipeId: 'food',
    resourceId: 'food', resourceCost: 6, hostResourceRemaining: 2,
    scrapRemaining: 4, cycle: 3, recyclingRevision: 1, exchangesThisCycle: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: {
      capybara: { scrap: 3 },
      aegis: { food: 2, fuel: 4, water: 6, materials: 1, securityTeams: 9 },
    },
    shuttleCargo: { boa: { scrap: 4 }, macaw: { scrap: 2 } },
    boaRecycling: { cycle: 3, revision: 1, exchangesThisCycle: 1 },
  });
  expect(mock.documents.get('sessions/s1/events/boa-recycling-boa-recycling-1')).toMatchObject({
    type: 'boa-recycling', shuttleId: 'boa', hostShipId: 'aegis',
    recipeId: 'food', resourceId: 'food', resourceCost: 6, scrapAwarded: 1,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(recycleWithBoa.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it.each([
  ['foreign holder', 'stranger', command],
  ['wrong role', 'holder', { ...command, requestId: 'wrong-role', _actorRole: 'capybara-captain' }],
])('rejects %s without mutation', async (_label, uid, data) => {
  if ('_actorRole' in data) {
    mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'capybara-captain';
    const clean = Object.fromEntries(Object.entries(data).filter(([key]) => key !== '_actorRole'));
    await expect(recycleWithBoa.run(request(clean, uid))).rejects.toMatchObject({ code: 'permission-denied' });
  } else {
    await expect(recycleWithBoa.run(request(data, uid))).rejects.toMatchObject({ code: 'permission-denied' });
  }
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// #647: a scout taxi carried the Recycler and Boa to AEGIS's part; Capybara stayed behind.
it('advances the vessel action revision of the Aegis host only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { aegis: 4, capybara: 9 };
  await expect(recycleWithBoa.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ aegis: 5, capybara: 9 });
});

it('refuses Boa recycling from a console a scout taxi carried into another part of a split fleet (#647)', async () => {
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['capybara'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', {
    id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['holder'], memberShipIds: { holder: 'aegis' },
  });
  mock.documents.get('sessions/s1/players/holder')!.fleetGroupId = 'fleet-2';
  await expect(recycleWithBoa.run(request({ ...command, requestId: 'boa-remote-console' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses a non-holder\'s first request with the Boa-holder conflict it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; the step still refuses a non-holder.
  // The Recycler still owns Boa but has handed its control to a connected fleet-mate.
  ((mock.documents.get('sessions/s1')!.shuttleControl as Fields).boa as Fields).holderUid = 'borrower';
  put('sessions/s1/players/borrower', {
    role: 'player', connected: true, assignedRoleId: 'capybara-captain', fleetGroupId: 'fleet-1',
  });
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['holder', 'borrower'];
  await expect(recycleWithBoa.run(request({ ...command, requestId: 'non-holder' }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Only the current Capybara Recycler holding Boa may recycle resources.',
  });
  expect(mock.documents.has('sessions/s1/commandReceipts/non-holder')).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['fuelled', (session: Fields) => { (session.shuttleFuelled as Fields).boa = false; }],
  ['current host', (session: Fields) => { (session.shuttleDockings as Fields[])[1]!.shipId = 'capybara'; }],
  ['host group', (_session: Fields, group: Fields) => { group.vesselIds = ['capybara']; }],
  ['Coordination window', (session: Fields) => { ((session.turnPhase as Fields).airspace as Fields).state = 'restricted'; }],
  ['recycling quota', (session: Fields) => { session.boaRecycling = { cycle: 3, revision: 2, exchangesThisCycle: 2 }; }],
  ['host balance', (session: Fields) => { ((session.shipResources as Fields).aegis as Fields).food = 5; }],
  ['Boa cargo shape', (session: Fields) => { (session.shuttleCargo as Fields).boa = { food: 1 }; }],
])('fails closed for invalid %s before writing any part of the transaction', async (_label, mutate) => {
  const session = mock.documents.get('sessions/s1')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  mutate(session, group);
  await expect(recycleWithBoa.run(request(command))).rejects.toMatchObject({
    code: expect.stringMatching(/failed-precondition|permission-denied/),
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['control revision', 'stale-control', { expectedControlRevision: 1 }, undefined],
  ['recycling ledger revision', 'stale-ledger', { expectedRecyclingRevision: 0 }, {
    boaRecycling: { cycle: 3, revision: 1, exchangesThisCycle: 1 },
  }],
  ['cycle', 'stale-cycle', { expectedCycle: 2 }, { currentTurn: 4 }],
])('returns minimal request-bound stale state for a changed %s without writing a receipt, event, or inventory', async (
  _label,
  requestId,
  commandPatch,
  sessionPatch,
) => {
  seedState();
  if (sessionPatch) Object.assign(mock.documents.get('sessions/s1')!, sessionPatch);
  if (requestId === 'stale-cycle') {
    (mock.documents.get('sessions/s1')!.turnPhase as Fields).turn = 4;
  }
  const staleCommand = { ...command, requestId, ...commandPatch };
  const raw = mock.documents.get('sessions/s1')!;
  const ledger = raw.boaRecycling as Fields | undefined;
  const currentCycle = raw.currentTurn as number;
  const result = await recycleWithBoa.run(request(staleCommand)) as Fields;

  expect(result).toEqual({
    status: 'stale', sessionId: 's1', requestId, shuttleId: 'boa',
    recipeId: 'food', expectedHostShipId: 'aegis',
    expectedControlRevision: staleCommand.expectedControlRevision,
    currentControlRevision: 2,
    expectedRecyclingRevision: staleCommand.expectedRecyclingRevision,
    currentRecyclingRevision: ledger?.revision ?? 0,
    expectedCycle: staleCommand.expectedCycle,
    currentCycle,
  });
  expect(Object.keys(result).sort()).toEqual([
    'currentControlRevision', 'currentCycle', 'currentRecyclingRevision',
    'expectedControlRevision', 'expectedCycle', 'expectedHostShipId',
    'expectedRecyclingRevision', 'recipeId', 'requestId', 'sessionId', 'shuttleId', 'status',
  ].sort());
  expect(result).not.toHaveProperty('holderUid');
  expect(result).not.toHaveProperty('fleetGroupId');
  expect(result).not.toHaveProperty('resources');
  expect(result).not.toHaveProperty('scrapRemaining');
  expect(result).not.toHaveProperty('hostResourceRemaining');
  expect(mock.documents.has(`sessions/s1/commandReceipts/${requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/events/boa-recycling-${requestId}`)).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['Recycler role is lost', () => { mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'capybara-captain'; }],
  ['Boa holder changes', () => { ((mock.documents.get('sessions/s1')!.shuttleControl as Fields).boa as Fields).holderUid = 'other'; }],
  ['fleet-group membership is lost', () => { mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = []; }],
  ['the docked host changes', () => { (mock.documents.get('sessions/s1')!.shuttleDockings as Fields[])[1]!.shipId = 'capybara'; }],
])('does not return stale retry state after %s', async (_label, changeAuthority) => {
  changeAuthority();
  await expect(recycleWithBoa.run(request({ ...command, expectedControlRevision: 1 })))
    .rejects.toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
  expect(mock.documents.has(`sessions/s1/commandReceipts/${command.requestId}`)).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('accepts a reply only when every committed field matches the request fingerprint', () => {
  const fingerprint = boaRecyclingCommandFingerprint('holder', parseBoaRecyclingCallableCommand(command)!);
  const reply = {
    status: 'committed', sessionId: 's1', requestId: command.requestId, shuttleId: 'boa',
    hostShipId: 'aegis', recipeId: 'food', resourceId: 'food', resourceCost: 6,
    hostResourceRemaining: 2, scrapRemaining: 4, cycle: 3,
    recyclingRevision: 1, exchangesThisCycle: 1,
  };
  expect(isBoaRecyclingCallableReply(reply, fingerprint)).toBe(true);
  expect(isBoaRecyclingCallableReply({ ...reply, scrapRemaining: -1 }, fingerprint)).toBe(false);
  expect(isBoaRecyclingCallableReply({ ...reply, hostShipId: 'capybara' }, fingerprint)).toBe(false);
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// Boa reads the phase of its dock, aegis in fleet-1; fleet-2 holds icebreaker.
describe('Boa recycling while a Wolf attack holds one part of a split fleet (#651)', () => {
  const dockPart = { id: 'fleet-1', vesselIds: ['capybara', 'aegis'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['icebreaker'] };
  function declareSplitAttack(target: typeof dockPart): void {
    const session = mock.documents.get('sessions/s1')!;
    session.activeVesselIds = ['capybara', 'aegis', 'icebreaker'];
    session.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }

  it.each([
    ['commits when the attack holds the other part', otherPart, undefined],
    ['refuses when the attack holds the dock\'s part', dockPart, 'transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    declareSplitAttack(target);
    const run = recycleWithBoa.run(request(command));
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
  name: 'Boa recycling', mock,
  run: (data, uid) => recycleWithBoa.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
// The Boa recycles only when fuelled, so it is refused, and the refusal names the missing fuel
// rather than unavailable state.
describe('before any maintenance stored a shuttle fuel record (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it('refuses recycling because the Boa is not fuelled', async () => {
    await expect(recycleWithBoa.run(request(cycleOneCommand))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Fuel the Boa during the Team Phase before recycling.',
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean entry', { boa: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(recycleWithBoa.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/state is unavailable/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): the Boa's fuel refusal carries the shuttle-not-fuelled reason, so the client shows its
// fuel line. The seeded cycle-1 record stores the Boa as unfuelled. A wrong actor is refused first,
// without the reason; nothing is written either way.
describe('the Boa fuel refusal names fuel (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'unfuelled', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { boa: false };
  });

  it('refuses an unfuelled Boa with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(recycleWithBoa.run(request(cycleOneCommand))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await recycleWithBoa.run(request(cycleOneCommand, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: 'permission-denied' });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
