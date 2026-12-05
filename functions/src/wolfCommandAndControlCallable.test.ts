import { beforeEach, expect, it, vi } from 'vitest';
import { firestoreEvent } from './testing/requests';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { firstTurnWolfAttackComposition } from './wolfAttackComposition';
import { CORE_WOLF_TARGET_RING, resolveWolfTargeting } from './wolfCombatMath';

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
  const querySnapshot = (path: string) => ({
    docs: [...documents.keys()]
      .filter((candidate) => candidate.startsWith(`${path}/`) &&
        !candidate.slice(path.length + 1).includes('/'))
      .map((candidate) => snapshot(candidate)),
  });
  const ref = (path: string) => ({
    path,
    id: path.split('/').at(-1) ?? '',
    get: async () => snapshot(path),
  });
  const collection = (path: string) => ({ path, get: async () => querySnapshot(path) });
  const get = vi.fn(async (target: { path: string }) =>
    target.path.endsWith('/players') || target.path.endsWith('/fleetGroups')
      ? querySnapshot(target.path) : snapshot(target.path));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const remove = vi.fn((target: { path: string }) => documents.delete(target.path));
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, update, set, delete: remove }));
  return { documents, get, update, set, remove, runTransaction, db: { doc: ref, collection, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  // A class, so presence checks can tell a stored lease (`instanceof Timestamp`) from a stale value.
  Timestamp: class MockTimestamp { static now() { return { toMillis: () => Date.now() }; } },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import {
  advanceWolfAttackToLongRange,
  applyAegisCommandAndControl,
  applyWolfCommanderTargetRerolls,
  advanceWolfAttackLifecycle,
  finishWolfCommanderTargetingRerolls,
  getAegisCommandAndControl,
  launchDioneMaliades,
  passAegisCommandAndControl,
  recheckWolfAttackHold,
} from './index';

const firstTurnCards = [
  ...Array<string>(10).fill('wolf-fighter-wing'),
  ...Array<string>(5).fill('wolf-assault-transport'),
];
const targeting = resolveWolfTargeting(
  firstTurnWolfAttackComposition(), {}, CORE_WOLF_TARGET_RING, () => 1,
);

function request(data: Record<string, unknown>, uid = 'xo-1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function player(uid: string, fields: Fields = {}): void {
  const record: Fields = { uid, role: 'player', connected: true, ...fields };
  put(`sessions/s1/players/${uid}`, record);
  const roleId = record.activeConsoleRoleId ?? record.assignedRoleId;
  if (roleId !== 'executive-officer') return;
  const groupId = typeof record.fleetGroupId === 'string' ? record.fleetGroupId : 'fleet-1';
  const current = mock.documents.get(`sessions/s1/fleetGroups/${groupId}`) ?? {
    id: groupId,
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: [], memberShipIds: {},
  };
  put(`sessions/s1/players/${uid}`, { ...record, fleetGroupId: groupId });
  put(`sessions/s1/fleetGroups/${groupId}`, {
    ...current,
    memberUids: [...new Set([...(current.memberUids as string[]), uid])],
    memberShipIds: { ...(current.memberShipIds as Record<string, string>), [uid]: 'aegis' },
  });
}

function attackState(fields: Fields = {}): void {
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', currentStep: 'targeting', airspaceLocked: true,
    turn: 1, revision: 1, attackId: 'wolf-attack-test-1', commanderRerollIndexes: [],
    preparation: {
      turn: 1, revision: 1, shipIds: firstTurnCards, targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: ['aegis-command-and-control'], notes: 'private GM note',
    },
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting', targeting },
    ...fields,
  });
}

function session(fields: Fields = {}): void {
  put('sessions/s1', {
    phase: 'active', currentTurn: 1,
    activeRoleIds: ['executive-officer', 'wolf-commander'],
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    maintenanceCycles: {
      aegis: {
        turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' },
        charges: ['command-and-control'], refuelled: [],
      },
    },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    ...fields,
  });
}

function currentGame(options: { readonly commander?: boolean; readonly connected?: boolean } = {}): void {
  mock.documents.clear();
  session();
  attackState();
  player('xo-1', {
    assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
  });
  if (options.commander !== false) {
    player('commander-1', {
      replacementRoleId: 'wolf-commander', connected: options.connected ?? true,
    });
  }
}

function makeMaliadesLaunchable(): void {
  const sessionFields = mock.documents.get('sessions/s1')!;
  const stateFields = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  mock.documents.set('sessions/s1', {
    ...sessionFields,
    activeRoleIds: [...(sessionFields.activeRoleIds as string[]), 'dione-engineer'],
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2026-01-01T00:00:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:10:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    maintenanceCycles: {
      ...(sessionFields.maintenanceCycles as Fields),
      dione: {
        turn: 1, step: 7, revision: 4,
        results: { '5': 'Reactor powered up. Charged 1/4 consoles.' },
        charges: ['fighter-bay'], refuelled: [],
      },
    },
    shipDamage: {
      ...(sessionFields.shipDamage as Fields),
      dione: { damagedSystemIds: [], destroyed: false },
    },
  });
  mock.documents.set('sessions/s1/wolfAttackState/current', {
    ...stateFields,
    battleTableCraftActions: [
      { craftId: 'maliades', kind: 'shuttle', ownerRoleId: 'dione-engineer' },
    ],
    launchedCraftIds: [],
  });
  player('dione-1', {
    assignedRoleId: 'dione-engineer', seatId: 'dione-engineer',
    activeConsoleRoleId: 'dione-engineer',
  });
}

/** #645: the Dione Engineer's berth aboard the Dione, as at the start of a game, so they may launch Maliades. */
function berthDioneEngineerAboardDione(): void {
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  mock.documents.set('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), 'dione-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'dione-1': 'dione' } });
  mock.documents.set('sessions/s1/players/dione-1', { ...mock.documents.get('sessions/s1/players/dione-1')!,
    fleetGroupId: 'fleet-1' });
}

beforeEach(() => {
  currentGame();
  mock.get.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  mock.runTransaction.mockClear();
});

it('does not offer or apply AEGIS Command and Control while AEGIS is in mutiny', async () => {
  mock.documents.get('sessions/s1')!.shipUnrest = { aegis: 8 };
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'cnc-mutiny', expectedTurn: 1, expectedRevision: 1, rosterIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires a committed Commander finish even when the assigned Commander is disconnected', async () => {
  currentGame({ connected: false });
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    eligible: false, commanderAssigned: true, rerollsFinalized: false,
    reason: 'commander-pending', targets: [],
  });
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-pending', expectedTurn: 1, expectedRevision: 1, rosterIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 1 });
  expect([...mock.documents.keys()].some((path) => path.includes('redirect-pending'))).toBe(false);
});

it('finishes an empty Commander reroll window and consumes its exact private receipt in C&C', async () => {
  const finished = await finishWolfCommanderTargetingRerolls.run(request({
    sessionId: 's1', requestId: 'finish-1', expectedTurn: 1, expectedRevision: 1,
  }, 'commander-1'));
  expect(finished).toMatchObject({
    status: 'committed', type: 'wolf-commander-targeting-finish', turn: 1, revision: 2,
    view: { rerollsFinalized: true, eligibleRerollIndexes: [] },
  });
  expect(JSON.stringify(finished)).not.toMatch(/initialDie|finalDie|rerollDie|targetingReceipt|private GM note/);
  expect(mock.documents.get('sessions/s1/wolfAttackState/current/audit/finish-1')).toMatchObject({
    type: 'wolf-commander-targeting-finish', actorUid: 'commander-1', requestId: 'finish-1',
    turn: 1, revision: 2,
  });

  const redirected = await applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-1', expectedTurn: 1, expectedRevision: 2, rosterIndex: 2,
  }));
  expect(redirected).toMatchObject({
    status: 'committed', type: 'aegis-command-and-control-result',
    revision: 3, rosterIndex: 2, shipId: 'wolf-fighter-wing', commanderCompletion: 'finished',
    view: { eligible: false, reason: 'already-used', redirectedShipId: 'wolf-fighter-wing', targets: [] },
  });
  expect(JSON.stringify(redirected)).not.toMatch(/initialDie|finalDie|rerollDie|targetingReceipt|private GM note/);
  const stored = mock.documents.get('sessions/s1/wolfAttackState/current');
  expect(stored?.commanderRerollCompletion).toMatchObject({
    status: 'finished', turn: 1, actorUid: 'commander-1', requestId: 'finish-1', revision: 2,
  });
  expect(stored?.commandAndControl).toMatchObject({
    turn: 1, revision: 3, actorUid: 'xo-1', requestId: 'redirect-1', rosterIndex: 2,
    shipId: 'wolf-fighter-wing', commanderCompletion: 'finished',
  });
  const receipt = (stored?.calculationReceipt as { targeting: { rolls: { target: string; modifiers: string[] }[] } }).targeting;
  expect(receipt.rolls[2]).toMatchObject({
    target: 'aegis', modifiers: ['command-and-control-redirect'],
  });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current/audit/redirect-1')).toMatchObject({
    type: 'aegis-command-and-control-redirect', actorRoleId: 'executive-officer',
    commanderCompletion: 'finished', rosterIndex: 2, shipId: 'wolf-fighter-wing',
  });
});

it('preserves an authorized C&C redirect when the facilitator closes targeting', async () => {
  const deadlineAt = new Date(Date.now() + 60_000).toISOString();
  currentGame();
  session({
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-24T19:45:00.000Z',
      openAirspaceEndsAt: deadlineAt,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
  attackState({ deadlineAt });
  player('gm-1', { role: 'gm' });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });

  await finishWolfCommanderTargetingRerolls.run(request({
    sessionId: 's1', requestId: 'finish-before-advance', expectedTurn: 1, expectedRevision: 1,
  }, 'commander-1'));
  await applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-before-advance', expectedTurn: 1,
    expectedRevision: 2, rosterIndex: 2,
  }));

  await expect(advanceWolfAttackToLongRange.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'advance-after-redirect',
    expectedTurn: 1, expectedRevision: 3,
    reason: 'Recover after the Commander and AEGIS choices committed.', dangerConfirmed: true,
  }, 'gm-1'))).resolves.toMatchObject({
    status: 'committed', previousStep: 'targeting', currentStep: 'long-range',
    revision: 4, deadlineAt,
  });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range', revision: 4, deadlineAt,
  });
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.commandAndControl).toMatchObject({
    turn: 1, revision: 3, shipId: 'wolf-fighter-wing', commanderCompletion: 'finished',
  });
  expect((state.calculationReceipt as Fields).targeting).toMatchObject({
    rolls: expect.arrayContaining([
      expect.objectContaining({ rosterIndex: 2, target: 'aegis', modifiers: ['command-and-control-redirect'] }),
    ]),
  });
});

it('preserves a Commander finish across an unrelated Maliades revision before C&C', async () => {
  const finished = await finishWolfCommanderTargetingRerolls.run(request({
    sessionId: 's1', requestId: 'finish-before-maliades', expectedTurn: 1, expectedRevision: 1,
  }, 'commander-1'));
  expect(finished.revision).toBe(2);
  makeMaliadesLaunchable();
  berthDioneEngineerAboardDione();

  await expect(launchDioneMaliades.run(request({
    sessionId: 's1', requestId: 'maliades-after-finish', expectedTurn: 1, expectedRevision: 2,
  }, 'dione-1'))).resolves.toMatchObject({ status: 'committed', revision: 3 });

  const redirected = await applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-after-maliades', expectedTurn: 1,
    expectedRevision: 3, rosterIndex: 0,
  }));
  expect(redirected).toMatchObject({ revision: 4, commanderCompletion: 'finished' });
  expect(await getAegisCommandAndControl.run(request({ sessionId: 's1' }))).toMatchObject({
    revision: 4, eligible: false, rerollsFinalized: true,
    reason: 'already-used', redirectedShipId: 'wolf-fighter-wing',
  });
});

it('retains a no-Commander redirect when the final Maliades launch automatically advances to Long Range', async () => {
  currentGame({ commander: false });
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-before-maliades', expectedTurn: 1,
    expectedRevision: 1, rosterIndex: 0,
  }))).resolves.toMatchObject({ revision: 2, commanderCompletion: 'no-commander' });
  makeMaliadesLaunchable();
  berthDioneEngineerAboardDione();

  await expect(launchDioneMaliades.run(request({
    sessionId: 's1', requestId: 'maliades-after-no-commander', expectedTurn: 1, expectedRevision: 2,
  }, 'dione-1'))).resolves.toMatchObject({ status: 'committed', revision: 3 });
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    revision: 4, eligible: false, rerollsFinalized: false, reason: 'not-targeting',
  });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    revision: 4, currentStep: 'long-range',
    commandAndControl: { revision: 2, shipId: 'wolf-fighter-wing', actorUid: 'xo-1',
      requestId: 'redirect-before-maliades', commanderCompletion: 'no-commander' },
    commanderRerollCompletion: { status: 'no-commander', revision: 2, actorUid: 'xo-1' },
  });
});

it('writes auditable no-Commander completion only from actual player assignments', async () => {
  currentGame({ commander: false });
  const view = await getAegisCommandAndControl.run(request({ sessionId: 's1' }));
  expect(view).toMatchObject({
    eligible: true, commanderAssigned: false, rerollsFinalized: false,
    targets: expect.arrayContaining([{ rosterIndex: 0, shipId: 'wolf-fighter-wing' }]),
  });
  expect(view.targets).toHaveLength(15);
  expect(JSON.stringify(view)).not.toMatch(/initialDie|finalDie|rerollDie|targetingReceipt|private GM note/);
  const result = await applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-no-commander', expectedTurn: 1,
    expectedRevision: 1, rosterIndex: 0,
  }));
  expect(result).toMatchObject({ commanderCompletion: 'no-commander', rosterIndex: 0 });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    revision: 2,
    commanderRerollCompletion: {
      status: 'no-commander', turn: 1, actorUid: 'xo-1', requestId: 'redirect-no-commander', revision: 2,
    },
  });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current/audit/redirect-no-commander')).toMatchObject({
    commanderCompletion: 'no-commander', actorUid: 'xo-1',
  });
});

it('lets the current EO explicitly pass optional C&C and automatically advances targeting', async () => {
  currentGame({ commander: false });
  session({
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-10-03T12:00:00.000Z',
      openAirspaceEndsAt: '2026-10-03T12:10:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
  const originalReceipt = structuredClone(mock.documents.get('sessions/s1/wolfAttackState/current')?.calculationReceipt);
  const data = {
    sessionId: 's1', requestId: 'pass-cnc-1', expectedTurn: 1, expectedRevision: 1,
  };

  const view = await getAegisCommandAndControl.run(request({ sessionId: 's1' }));
  expect(view.eligible).toBe(true);
  expect(view.targets).toHaveLength(15);
  const passed = await passAegisCommandAndControl.run(request(data));
  expect(passed).toMatchObject({
    status: 'committed', type: 'aegis-command-and-control-pass-result',
    sessionId: 's1', requestId: 'pass-cnc-1', turn: 1, revision: 2,
    commanderCompletion: 'no-commander',
    view: { eligible: false, reason: 'passed', targets: [] },
  });
  expect(passed).not.toHaveProperty('shipId');
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    revision: 2,
    commandAndControlPass: {
      action: 'pass', turn: 1, revision: 2, actorUid: 'xo-1',
      actorRoleId: 'executive-officer', requestId: 'pass-cnc-1', commanderCompletion: 'no-commander',
    },
  });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current/audit/pass-cnc-1')).toMatchObject({
    type: 'aegis-command-and-control-pass', actorUid: 'xo-1', actorRoleId: 'executive-officer',
    requestId: 'pass-cnc-1', turn: 1, revision: 2, action: 'pass',
  });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')?.calculationReceipt).toEqual(originalReceipt);
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    eligible: false, reason: 'passed', targets: [],
  });

  const replay = await passAegisCommandAndControl.run(request(data));
  expect(replay).toEqual(passed);
  await expect(passAegisCommandAndControl.run(request({ ...data, expectedRevision: 2 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range', revision: 3,
    targetingCompletion: { commandAndControl: 'passed' },
  });
});

it('does not infer an assigned Commander from the enabled-role list', async () => {
  currentGame({ commander: false });
  const enabled = mock.documents.get('sessions/s1')!;
  expect(enabled.activeRoleIds).toContain('wolf-commander');
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'no-assignment-is-not-an-error', expectedTurn: 1,
    expectedRevision: 1, rosterIndex: 0,
  }))).resolves.toMatchObject({ commanderCompletion: 'no-commander' });
});

it('does not grant C&C read access to a player without the bound Executive Officer post', async () => {
  currentGame();
  player('intruder', { assignedRoleId: 'admiral', activeConsoleRoleId: 'executive-officer' });
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }, 'intruder')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('requires the finish request to match the current revision', async () => {
  await expect(finishWolfCommanderTargetingRerolls.run(request({
    sessionId: 's1', requestId: 'stale-finish', expectedTurn: 1, expectedRevision: 2,
  }, 'commander-1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 1 });
  expect([...mock.documents.keys()].some((path) => path.includes('stale-finish'))).toBe(false);
});

it('rejects rerolls after finish and rejects a stale C&C revision without mutating the receipt', async () => {
  await finishWolfCommanderTargetingRerolls.run(request({
    sessionId: 's1', requestId: 'finish-1', expectedTurn: 1, expectedRevision: 1,
  }, 'commander-1'));
  await expect(applyWolfCommanderTargetRerolls.run(request({
    sessionId: 's1', requestId: 'reroll-after-finish', expectedTurn: 1,
    expectedRevision: 2, rosterIndexes: [1],
  }, 'commander-1'))).rejects.toMatchObject({ code: 'failed-precondition' });

  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'stale-redirect', expectedTurn: 1, expectedRevision: 1, rosterIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 2 });
});

it('replays the same redirect exactly once and rejects a reused request id with different input', async () => {
  currentGame({ commander: false });
  const data = {
    sessionId: 's1', requestId: 'redirect-once', expectedTurn: 1, expectedRevision: 1, rosterIndex: 0,
  };
  const first = await applyAegisCommandAndControl.run(request(data));
  const replay = await applyAegisCommandAndControl.run(request(data));
  expect(replay).toEqual(first);
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 2 });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current/audit/redirect-once')).toMatchObject({
    type: 'aegis-command-and-control-redirect', revision: 2,
  });

  await expect(applyAegisCommandAndControl.run(request({ ...data, rosterIndex: 1 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 2 });
  expect((mock.documents.get('sessions/s1/wolfAttackState/current')?.calculationReceipt as {
    targeting: { rolls: { modifiers: string[] }[] };
  }).targeting.rolls.filter((roll) => roll.modifiers.includes('command-and-control-redirect'))).toHaveLength(1);
});

it('rejects a malformed replay result with receipt-only or private fields', async () => {
  currentGame({ commander: false });
  const data = {
    sessionId: 's1', requestId: 'redirect-corrupt-replay', expectedTurn: 1, expectedRevision: 1, rosterIndex: 0,
  };
  const first = await applyAegisCommandAndControl.run(request(data));
  const receiptPath = 'sessions/s1/commandReceipts/redirect-corrupt-replay';
  const receipt = mock.documents.get(receiptPath)!;
  mock.documents.set(receiptPath, {
    ...receipt,
    result: { ...(first as Fields), targetingReceipt: { rolls: [{ finalDie: 6, target: 'dione' }] } },
  });

  await expect(applyAegisCommandAndControl.run(request(data)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 2 });
});

it('rejects a malformed Commander finish replay with extra private receipt fields', async () => {
  const data = {
    sessionId: 's1', requestId: 'finish-malformed-replay', expectedTurn: 1, expectedRevision: 1,
  };
  const first = await finishWolfCommanderTargetingRerolls.run(request(data, 'commander-1'));
  const receiptPath = 'sessions/s1/commandReceipts/finish-malformed-replay';
  const stored = mock.documents.get(receiptPath)!;
  mock.documents.set(receiptPath, {
    ...stored,
    result: {
      ...(first as Fields),
      view: {
        ...(first as Fields).view as Fields,
        rolls: [{ rosterIndex: 0, shipId: 'wolf-fighter-wing', die: 2, target: 'dione', initialDie: 5 }],
      },
    },
  });

  await expect(finishWolfCommanderTargetingRerolls.run(request(data, 'commander-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  mock.documents.set(receiptPath, {
    ...stored,
    result: { ...(first as Fields), calculationReceipt: { targeting: [{ finalDie: 6 }] } },
  });
  await expect(finishWolfCommanderTargetingRerolls.run(request(data, 'commander-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 2 });
});

it('fails closed when a same-turn C&C marker has no matching private targeting receipt', async () => {
  attackState({ commandAndControl: {
    turn: 1, revision: 2, actorUid: 'xo-1', actorRoleId: 'executive-officer',
    requestId: 'missing-redirect', rosterIndex: 0, shipId: 'wolf-fighter-wing',
    commanderCompletion: 'no-commander',
  }, commanderRerollCompletion: {
    status: 'no-commander', turn: 1, revision: 2, actorUid: 'xo-1', requestId: 'missing-redirect',
  } });
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it.each([
  ['uncharged', { maintenanceCycles: { aegis: {
    turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [],
  } } }],
  ['damaged', { shipDamage: { aegis: { damagedSystemIds: ['command-and-control'], destroyed: false } } }],
  ['unknown damage', { shipDamage: { aegis: { damagedSystemIds: [], destroyed: 'unknown' } } }],
])('rejects C&C while AEGIS is %s', async (_label, sessionFields) => {
  currentGame({ commander: false });
  session(sessionFields);
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'blocked-redirect', expectedTurn: 1, expectedRevision: 1, rosterIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 1 });
});

it('rejects a spoofed C&C outcome instead of accepting a client target or die', async () => {
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'spoofed', expectedTurn: 1, expectedRevision: 1,
    rosterIndex: 0, target: 'aegis', die: 1,
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
});


it('keeps an explicit C&C pass terminal before the automatic stage trigger runs', async () => {
  currentGame({ commander: false });
  await passAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'terminal-cnc-pass', expectedTurn: 1, expectedRevision: 1,
  }));
  const before = structuredClone([...mock.documents]);
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'redirect-after-pass', expectedTurn: 1, expectedRevision: 2, rosterIndex: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...mock.documents]).toEqual(before);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  { name: 'never run', dione: undefined },
  { name: 'last run in an earlier cycle', dione: { turn: 0, step: 0, revision: 4, completedAt: '2026-01-01T00:00:00.000Z',
    results: { '5': 'Reactor powered up. Charged 1/4 consoles.', '7': 'Maintenance cycle complete.' },
    charges: ['fighter-bay'], refuelled: [] } },
  { name: 'begun but not yet past the reactor', dione: { turn: 1, step: 2, revision: 5, results: {},
    charges: [], refuelled: [] } },
])('#596 targeting records Maliades unavailable and reaches Long Range when Dione maintenance was $name', async ({ dione }) => {
  currentGame({ commander: false });
  makeMaliadesLaunchable();
  // The Dione Engineer is aboard Dione, so the launch decision has a current owner.
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  mock.documents.set('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), 'dione-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'dione-1': 'dione' } });
  mock.documents.set('sessions/s1/players/dione-1', { ...mock.documents.get('sessions/s1/players/dione-1')!,
    fleetGroupId: 'fleet-1' });
  const sessionFields = mock.documents.get('sessions/s1')!;
  const otherCycles = { ...(sessionFields.maintenanceCycles as Fields) };
  delete otherCycles.dione;
  mock.documents.set('sessions/s1', { ...sessionFields,
    maintenanceCycles: dione === undefined ? otherCycles : { ...otherCycles, dione } });
  await passAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'pass-cnc-596', expectedTurn: 1, expectedRevision: 1,
  }));

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range',
    fighterLaunchChoices: { maliades: { status: 'unavailable', actorUid: 'server', reason: 'uncharged' } },
  });
});

it('#611 holds targeting on a malformed Dione maintenance record and tells the facilitator how to continue', async () => {
  currentGame({ commander: false });
  makeMaliadesLaunchable();
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  mock.documents.set('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), 'dione-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'dione-1': 'dione' } });
  mock.documents.set('sessions/s1/players/dione-1', { ...mock.documents.get('sessions/s1/players/dione-1')!,
    fleetGroupId: 'fleet-1' });
  const sessionFields = mock.documents.get('sessions/s1')!;
  // A charge ledger that is not a list: genuinely malformed, so it still fails closed.
  mock.documents.set('sessions/s1', { ...sessionFields, maintenanceCycles: {
    ...(sessionFields.maintenanceCycles as Fields),
    dione: { turn: 1, step: 7, revision: 9, results: { '5': 'Reactor powered up.' }, charges: 'fighter-bay', refuelled: [] },
  } });
  await passAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'pass-cnc-611', expectedTurn: 1, expectedRevision: 1,
  }));

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = structuredClone(mock.documents.get('sessions/s1/wolfAttackState/current')!);
  // The hold is recorded once; another trigger run writes nothing new.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toEqual(held);
  expect(state.currentStep).toBe('targeting');
  expect(state.resolutionBlocker).toMatchObject({
    revision: state.revision, turn: 1, step: 'targeting',
    message: expect.stringMatching(/Dione maintenance/),
    remedy: expect.stringMatching(/Attack progress recovery/),
  });
});

// #624: the attack lifecycle runs only on attack and player writes, so fixing a
// targeting hold's cause on the session record did not release it. The
// facilitator's Re-check runs the lifecycle at once; only a verified
// facilitator may, and only while a hold stands at the current revision.
it('#624 releases a targeting hold when the facilitator re-checks it after its cause is fixed', async () => {
  currentGame({ commander: false });
  makeMaliadesLaunchable();
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  mock.documents.set('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), 'dione-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'dione-1': 'dione' } });
  mock.documents.set('sessions/s1/players/dione-1', { ...mock.documents.get('sessions/s1/players/dione-1')!,
    fleetGroupId: 'fleet-1' });
  const sessionFields = mock.documents.get('sessions/s1')!;
  const dione = { turn: 1, step: 7, revision: 9, results: { '5': 'Reactor powered up.' }, refuelled: [] };
  mock.documents.set('sessions/s1', { ...sessionFields, maintenanceCycles: {
    ...(sessionFields.maintenanceCycles as Fields), dione: { ...dione, charges: 'fighter-bay' },
  } });
  await passAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'pass-cnc-624', expectedTurn: 1, expectedRevision: 1,
  }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = structuredClone(mock.documents.get('sessions/s1/wolfAttackState/current')!);
  expect(held).toMatchObject({ currentStep: 'targeting', resolutionBlocker: { step: 'targeting' } });
  player('gm-1', { role: 'gm' });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });

  // Only a verified facilitator may re-check; a refusal and a re-check with the cause unfixed change nothing.
  await expect(recheckWolfAttackHold.run(request({ sessionId: 's1', instanceId: 'gm-1',
    expectedRevision: held.revision }, 'xo-1'))).rejects.toMatchObject({ code: 'permission-denied',
    message: expect.stringMatching(/active facilitator instance/i) });
  await expect(recheckWolfAttackHold.run(request({ sessionId: 's1', instanceId: 'gm-1',
    expectedRevision: held.revision }, 'gm-1'))).resolves.toMatchObject({ status: 'held' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toEqual(held);

  // The cause is corrected out of band; the re-check releases the hold.
  const fixed = mock.documents.get('sessions/s1')!;
  mock.documents.set('sessions/s1', { ...fixed, maintenanceCycles: {
    ...(fixed.maintenanceCycles as Fields), dione: { ...dione, charges: [] },
  } });
  await expect(recheckWolfAttackHold.run(request({ sessionId: 's1', instanceId: 'gm-1',
    expectedRevision: held.revision }, 'gm-1'))).resolves.toMatchObject({ status: 'released' });
  const released = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(released.revision).toBeGreaterThan(held.revision as number);
  expect((released.resolutionBlocker as Fields | undefined)?.revision).not.toBe(released.revision);
  // That attack write fires the lifecycle trigger in production, which finishes targeting.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.currentStep).not.toBe('targeting');
});

it.each([
  ['uncharged', { maintenanceCycles: { aegis: {
    turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [],
  } } }],
  ['damaged', { shipDamage: { aegis: { damagedSystemIds: ['command-and-control'], destroyed: false } } }],
] as const)('#627 after targeting, the facilitator summary says C&C was %s while the Executive Officer is aboard',
  async (reason, sessionFields) => {
    currentGame({ commander: false });
    session({ ...sessionFields, turnPhase: {
      turn: 1, teamPhaseEndsAt: '2026-01-01T00:00:00.000Z', openAirspaceEndsAt: '2026-01-01T00:10:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    } });
    for (let run = 0; run < 3; run += 1) await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
    expect(state.currentStep).not.toBe('targeting');
    expect((state.decisionSummary as Fields | undefined)?.commandAndControl).toMatchObject({
      status: 'unavailable', reason,
    });
  });

// #629: a targeting completion records `undamaged` only when C&C was charged, undamaged and
// operated with nothing to redirect: the attack had no targets. The current writer never reaches
// it (a receipt needs at least one roll), so the record is a stored or earlier one; the summary
// must still name it truthfully.
it('#629 after targeting, the facilitator summary says C&C had no targets for an undamaged completion', async () => {
  currentGame({ commander: false });
  attackState({ currentStep: 'long-range', revision: 2,
    targetingCompletion: { turn: 1, revision: 2, status: 'no-commander', commandAndControl: 'undamaged' } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect((state.decisionSummary as Fields | undefined)?.commandAndControl).toMatchObject({
    status: 'not-needed', reason: 'no-targets',
  });
});

// #628 owner decision (2026-12-01): the Admiral operates the AEGIS Battle Sheet
// whenever no Executive Officer is seated.
function seatAdmiral(): void {
  put('sessions/s1/players/admiral-1', { uid: 'admiral-1', role: 'player', connected: true,
    assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1' });
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), 'admiral-1'],
    memberShipIds: { ...(group.memberShipIds as Record<string, string>), 'admiral-1': 'aegis' } });
}

function noExecutiveOfficerSeated(): void {
  mock.documents.delete('sessions/s1/players/xo-1');
  session({ activeRoleIds: ['admiral', 'wolf-commander'] });
}

async function finishCommander(): Promise<void> {
  await finishWolfCommanderTargetingRerolls.run(request({
    sessionId: 's1', requestId: 'finish-628', expectedTurn: 1, expectedRevision: 1,
  }, 'commander-1'));
}

it('lets the seated Admiral redirect with Command and Control when no Executive Officer is seated (#628)', async () => {
  seatAdmiral();
  noExecutiveOfficerSeated();
  await finishCommander();
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }, 'admiral-1')))
    .resolves.toMatchObject({ eligible: true });
  await applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'admiral-redirect', expectedTurn: 1, expectedRevision: 2, rosterIndex: 2,
  }, 'admiral-1'));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')?.commandAndControl).toMatchObject({
    actorUid: 'admiral-1', actorRoleId: 'admiral', rosterIndex: 2 });
});

it('lets the Admiral pass Command and Control when no Executive Officer is seated (#628)', async () => {
  seatAdmiral();
  noExecutiveOfficerSeated();
  await finishCommander();
  await passAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'admiral-pass', expectedTurn: 1, expectedRevision: 2,
  }, 'admiral-1'));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')?.commandAndControlPass).toMatchObject({
    actorUid: 'admiral-1', actorRoleId: 'admiral' });
});

it('refuses the Admiral Command and Control while an Executive Officer is seated (#628)', async () => {
  seatAdmiral();
  await finishCommander();
  mock.update.mockClear();
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }, 'admiral-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(applyAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'admiral-redirect-xo', expectedTurn: 1, expectedRevision: 2, rosterIndex: 2,
  }, 'admiral-1'))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(passAegisCommandAndControl.run(request({
    sessionId: 's1', requestId: 'admiral-pass-xo', expectedTurn: 1, expectedRevision: 2,
  }, 'admiral-1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('waits for the Admiral\'s charged Command and Control choice before Long Range with no Executive Officer seated (#628)', async () => {
  seatAdmiral();
  noExecutiveOfficerSeated();
  await finishCommander();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'targeting',
    decisionSummary: { battleSheetOperator: 'admiral',
      commandAndControl: { status: 'pending', actors: [{ uid: 'admiral-1', connected: true }] } },
  });
});

// #596 (596-A3, 0.5.97 boarding-lapse): Command and Control at targeting follows the same seat rule as
// the other Battle Sheet choices. An operator whose seat the server opened after the lease lapsed is
// not waited for; one the server still seats keeps the choice (R2).
function targetingClock(): void {
  session({
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2026-10-03T12:00:00.000Z', openAirspaceEndsAt: '2026-10-03T12:10:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
}
it('goes on to Long Range without Command and Control once the server opened the seat of the EO whose lease lapsed (#596)', async () => {
  currentGame({ commander: false });
  targetingClock();
  put('sessions/s1/players/xo-1', { ...mock.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range',
    targetingCompletion: { commandAndControl: 'unavailable', reason: 'no-current-executive-officer' },
  });
});
// #596 review N8: table parity. Command and Control the lapsed operator could still have used is a choice
// lost to a lapse, so every member reads a line for it, as for the other lost choices.
it('tells the table that Command and Control was lost to a lapse, and only when it was still there to use (#596 review N8)', async () => {
  const lapseOperator = () => {
    put('sessions/s1/players/xo-1', { ...mock.documents.get('sessions/s1/players/xo-1')!, connected: false });
    put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  };
  currentGame({ commander: false });
  targetingClock();
  lapseOperator();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'long-range' });
  expect(state.memberResults).toEqual([expect.objectContaining({ status: 'committed', range: 'targeting',
    sourceId: 'targeting-lapse-command-and-control', targetId: null, bearing: null,
    contactReference: 'AEGIS Battle Sheet',
    effect: 'Command and Control unused; the Executive Officer lost their fleet link before choosing it',
    outcome: {} })]);

  // Uncharged, there was nothing to lose: no line.
  currentGame({ commander: false });
  targetingClock();
  const uncharged = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...uncharged, maintenanceCycles: { aegis: {
    ...(uncharged.maintenanceCycles as Record<string, Fields>).aegis, charges: [] } } });
  lapseOperator();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.memberResults).toBeUndefined();
});
// #596 re-check RC-N4: a line says an operator lost their fleet link only when there was one. With no
// operator at all, Command and Control and Enriched Warheads were never anyone's to lose. A
// characterization, not test-first.
it('writes no lapse line for Command and Control or Enriched Warheads when no operator exists at all (#596 re-check RC-N4)', async () => {
  const purchasable = () => {
    const fields = mock.documents.get('sessions/s1')!;
    put('sessions/s1', { ...fields, shipResources: { aegis: { ore: 9, fuel: 4 } }, maintenanceCycles: { aegis: {
      ...(fields.maintenanceCycles as Record<string, Fields>).aegis, charges: ['command-and-control', 'missile-launchers'] } } });
  };
  // Control: with a lapsed operator, both choices were there to use, so both lines are written.
  currentGame({ commander: false });
  targetingClock();
  purchasable();
  put('sessions/s1/players/xo-1', { ...mock.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range' });
  expect((mock.documents.get('sessions/s1/wolfAttackState/current')!.memberResults as Fields[])
    .map(({ sourceId }) => sourceId)).toEqual(['targeting-lapse-enriched-warheads', 'targeting-lapse-command-and-control']);

  // No Executive Officer is seated, so the Admiral's role operates the Battle Sheet, and nobody holds it.
  currentGame({ commander: false });
  targetingClock();
  purchasable();
  mock.documents.delete('sessions/s1/players/xo-1');
  const roles = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...roles, activeRoleIds: [...roles.activeRoleIds as string[], 'admiral'] });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
    targetingCompletion: { commandAndControl: 'unavailable' } });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.memberResults).toBeUndefined();
});
it('keeps targeting waiting for the Command and Control of an offline EO whose seat the server still holds (#596)', async () => {
  currentGame({ commander: false });
  targetingClock();
  put('sessions/s1/players/xo-1', { ...mock.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'targeting' });
});

// #596 (596-A3, 0.5.97 boarding-lapse): a Wolf Commander the presence sweep marked disconnected does not
// hold targeting. Their rerolls are recorded unused, final, with a line every member reads. A
// Commander the sweep has not reached keeps the window (R2).
it('records the Wolf Commander targeting rerolls unused once the server marked the Commander disconnected, and their return cannot reopen them (#596)', async () => {
  currentGame({ connected: false });
  targetingClock();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.commanderRerollCompletion).toEqual({ status: 'finished', turn: 1, revision: 2, actorUid: 'server',
    requestId: 'wolf-commander-rerolls-lapsed-1' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current/audit/wolf-commander-rerolls-lapsed-1')).toMatchObject({
    type: 'wolf-commander-targeting-unavailable', turn: 1, revision: 2, actorUid: 'server',
    reason: 'commander-lapsed', lapsedUids: ['commander-1'],
  });
  expect(state.memberResults).toEqual([expect.objectContaining({ status: 'committed', range: 'targeting',
    sourceId: 'targeting-lapse-commander-rerolls', targetId: null, bearing: null, contactReference: 'Wolf Commander',
    effect: 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them',
    outcome: {} })]);
  // The member projection of this line is pinned in wolfAttackAudience.test.ts.
  // The Executive Officer's Command and Control no longer waits for the Commander.
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    rerollsFinalized: true });
  // The Commander comes back: the window stays closed and nothing changes.
  put('sessions/s1/players/commander-1', { ...mock.documents.get('sessions/s1/players/commander-1')!, connected: true });
  await expect(finishWolfCommanderTargetingRerolls.run(request({ sessionId: 's1', requestId: 'finish-late',
    expectedTurn: 1, expectedRevision: 2 }, 'commander-1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.commanderRerollCompletion)
    .toMatchObject({ actorUid: 'server' });
  // The facilitator summary reads the lost rerolls as unavailable, naming no Commander as still choosing.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummary).toMatchObject({
    commander: { status: 'unavailable', actors: [] } });
});
// #596 review S4: a Commander who rerolled some dice before lapsing did not leave the rerolls unused.
it('tells the table the rest of the Wolf Commander targeting rerolls went unused after a partial reroll (#596 review S4)', async () => {
  currentGame({ connected: true });
  targetingClock();
  await expect(applyWolfCommanderTargetRerolls.run(request({ sessionId: 's1', requestId: 'reroll-before-lapse',
    expectedTurn: 1, expectedRevision: 1, rosterIndexes: [1] }, 'commander-1')))
    .resolves.toMatchObject({ status: 'committed' });
  put('sessions/s1/players/commander-1', { ...mock.documents.get('sessions/s1/players/commander-1')!, connected: false });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.commanderRerollIndexes).toEqual([1]);
  expect(state.commanderRerollCompletion).toMatchObject({ status: 'finished', actorUid: 'server' });
  expect(state.memberResults).toEqual([expect.objectContaining({ sourceId: 'targeting-lapse-commander-rerolls',
    effect: 'The rest of the Wolf Commander targeting rerolls went unused; the Commander lost their fleet link before choosing them' })]);
});
it('keeps targeting waiting for a Wolf Commander the server has not marked disconnected (#596)', async () => {
  currentGame({ connected: true });
  targetingClock();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'targeting', revision: 1 });
  expect(state.commanderRerollCompletion).toBeUndefined();
});
// #596 review N1 and N2: R2 for the Wolf Commander. Characterizations, not test-first.
it('keeps targeting waiting for a Wolf Commander whose lease lapsed until the sweep marks them disconnected (#596 review N1)', async () => {
  currentGame({ connected: true });
  targetingClock();
  put('sessions/s1/players/commander-1', { ...mock.documents.get('sessions/s1/players/commander-1')!,
    lastSeenAt: new Date(Date.now() - 600_000) });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'targeting', revision: 1 });
  expect(state.commanderRerollCompletion).toBeUndefined();
});
it('keeps targeting waiting while one of two Wolf Commanders is still current (#596 review N2)', async () => {
  currentGame({ connected: false });
  targetingClock();
  player('commander-2', { replacementRoleId: 'wolf-commander' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'targeting', revision: 1 });
  expect(state.commanderRerollCompletion).toBeUndefined();
  expect(state.memberResults).toBeUndefined();
});

// #596 review N5: the facilitator summary reads only the server's own lapse marker as lost rerolls.
// Characterizations, not test-first.
it('reads a Commander finish as committed even under the request id the server uses for a lapse (#596 review N5)', async () => {
  currentGame({ connected: true });
  targetingClock();
  await finishWolfCommanderTargetingRerolls.run(request({ sessionId: 's1', requestId: 'wolf-commander-rerolls-lapsed-1',
    expectedTurn: 1, expectedRevision: 1 }, 'commander-1'));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummary).toMatchObject({
    commander: { status: 'committed', actors: [{ uid: 'commander-1' }] } });
});
it('reads the server marker for a table with no Commander as no Commander, not as lost rerolls (#596 review N5)', async () => {
  currentGame({ commander: false });
  targetingClock();
  put('sessions/s1/players/xo-1', { ...mock.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.commanderRerollCompletion).toMatchObject({ status: 'no-commander', actorUid: 'server' });
  expect((state.decisionSummary as Fields).commander).toMatchObject({ status: 'no-commander', actors: [] });
});
it('names no lapsed operator under Command and Control in the facilitator summary once it is recorded unavailable (#596)', async () => {
  currentGame({ commander: false });
  targetingClock();
  put('sessions/s1/players/xo-1', { ...mock.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = mock.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'long-range',
    targetingCompletion: { commandAndControl: 'unavailable', reason: 'no-current-executive-officer' } });
  expect((state.decisionSummary as Fields).commandAndControl).toEqual({ status: 'unavailable', actors: [],
    reason: 'no-current-executive-officer' });
});
it('reads everything before it records the lapsed Commander rerolls unused (#596)', async () => {
  currentGame({ connected: false });
  targetingClock();
  mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear(); mock.remove.mockClear();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(mock.documents.get('sessions/s1/wolfAttackState/current')!.commanderRerollCompletion)
    .toMatchObject({ actorUid: 'server' });
  const lastRead = Math.max(...mock.get.mock.invocationCallOrder);
  const firstWrite = Math.min(...[mock.set, mock.update, mock.remove].flatMap((write) => write.mock.invocationCallOrder));
  expect(lastRead).toBeLessThan(firstWrite);
});
