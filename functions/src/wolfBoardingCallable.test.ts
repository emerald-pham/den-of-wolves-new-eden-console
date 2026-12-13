import { beforeEach, expect, it, vi } from 'vitest';
import { firestoreEvent } from './testing/requests';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { firstTurnWolfAttackComposition } from './wolfAttackComposition';
import { EXPANDED_WOLF_TARGET_RING, resolveWolfTargeting, wolfCombatRoster } from './wolfCombatMath';
import { SHIP_DAMAGE_DECKS } from './shipDamage';
import { initialShuttleDockingsForRoles, initialShuttleVisitsForDockings } from './shuttlecraft';
import { craftStartingManifestForSetup } from './craftOwnership';

type Fields = Record<string, unknown>;
const testState = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const snapshot = (path: string) => {
    const value = documents.get(path);
    return { exists: value !== undefined, id: path.split('/').at(-1) ?? '', ref: { path },
      get: (field: string) => value?.[field], data: () => value };
  };
  const querySnapshot = (path: string) => ({ docs: [...documents.keys()]
    .filter((candidate) => candidate.startsWith(`${path}/`) && !candidate.slice(path.length + 1).includes('/'))
    .map(snapshot) });
  const get = vi.fn(async (target: { path: string }) =>
    target.path.endsWith('/players') || target.path.endsWith('/fleetGroups') || target.path.endsWith('/gmInstances')
      ? querySnapshot(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const value = { ...(documents.get(target.path) ?? {}) };
    for (const [path, field] of Object.entries(fields)) {
      const parts = path.split('.');
      let cursor = value;
      for (const part of parts.slice(0, -1)) {
        const nested = cursor[part];
        cursor[part] = { ...(nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : {}) };
        cursor = cursor[part] as Fields;
      }
      cursor[parts.at(-1)!] = field;
    }
    documents.set(target.path, value);
  });
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '', get: async () => snapshot(path) });
  const remove = vi.fn((target: { path: string }) => documents.delete(target.path));
  const collection = (path: string) => ({ path, get: async () => querySnapshot(path) });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, create: set, update, delete: remove }));
  return { documents, get, set, update, remove, runTransaction, db: { doc: ref, collection, runTransaction } };
});
const entropy = vi.hoisted(() => ({ randomInt: vi.fn() }));
vi.mock('node:crypto', async (importOriginal) => ({ ...await importOriginal(), ...entropy }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => testState.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'field-delete' },
  // A class, so presence checks can tell a stored lease (`instanceof Timestamp`) from a stale value.
  Timestamp: class MockTimestamp { static now() { return { toMillis: () => Date.now() }; } } }));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/firestore', () => ({ onDocumentWritten: (_path: string, handler: (event: unknown) => unknown) => ({ run: handler }) }));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }) }));

import {
  adjustShipResource,
  advanceWolfAttackLifecycle,
  applyShipCounterSteps,
  commitWolfBoardingDefenceChoice,
  commitWolfBoardingSpecialChoice,
  getBoardingSecurityTeamLocations,
  getWolfBoardingDefenceChoice,
  getWolfBoardingSpecialChoice,
  recheckWolfAttackHold,
  settleWolfBoarding,
  submitWolfSupplySabotage,
  syncWolfAttackAudienceProjection,
  transferShuttleControlCommand,
} from './index';
import { advanceMaintenance } from './maintenance';

const targeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => 0);
function request(data: Record<string, unknown>, uid = 'commander-1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}
function put(path: string, fields: Fields) { testState.documents.set(path, { ...fields }); }

beforeEach(() => {
  testState.documents.clear();
  testState.get.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.runTransaction.mockClear();
  testState.remove.mockClear();
  entropy.randomInt.mockReset().mockReturnValue(5);
  put('sessions/s1', {
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    activeRoleIds: ['executive-officer'],
    turnPhase: { turn: 1, teamPhaseEndsAt: '2026-10-03T12:10:00.000Z', openAirspaceEndsAt: '2026-10-03T12:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    shipResources: { aegis: { securityTeams: 4 } }, shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    shuttleFuelled: { pallas: true },
  });
  put('sessions/s1/players/xo-1', { uid: 'xo-1', role: 'player', connected: true,
    assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/commander-1', { uid: 'commander-1', role: 'player', connected: true,
    replacementRoleId: 'wolf-commander', replacementStatus: null });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'],
    memberUids: ['xo-1'], memberShipIds: { 'xo-1': 'aegis' } });
  const roster = wolfCombatRoster(targeting);
  const targets = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'];
  const emptyRange = (range: string, snapshot = roster) => ({ range,
    targetSnapshot: snapshot.map(({ instanceId, target }) => ({ instanceId, target })),
    targetShifts: [], dice: [], assignments: [], unusedHitsByAction: [],
    damageByInstance: {}, destroyedInstanceIds: [], destructionDamageByTarget: Object.fromEntries(targets.map((id) => [id, 0])) });
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', currentStep: 'boarding', airspaceLocked: true,
    turn: 1, revision: 10, attackId: 'wolf-attack-test-1', deadlineAt: '2026-10-03T12:20:00.000Z',
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting', targeting },
    combatRoster: roster, rangeReceipts: [emptyRange('long-range'), emptyRange('medium-range'), emptyRange('short-range')],
    boardingDefenceChoices: {}, privateNotes: 'never return this field',
  });
});

it('offers and commits the Commander choice only to the assigned Commander with revision-bound replay', async () => {
  const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));
  expect(view).toMatchObject({ type: 'wolf-boarding-special-choice-view', turn: 1, revision: 10,
    choice: { kind: 'commander', targets: [{ targetShipId: 'aegis', boardingParties: 20 }] } });
  expect(view).not.toHaveProperty('privateNotes');
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1')))
    .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable' });

  const payload = { sessionId: 's1', requestId: 'commander-board-1', expectedTurn: 1, expectedRevision: 10,
    choice: { kind: 'commander', targetShipId: 'aegis' } };
  const committed = await commitWolfBoardingSpecialChoice.run(request(payload));
  expect(committed).toMatchObject({ status: 'committed', type: 'wolf-boarding-special-choice', revision: 11 });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ boardingCommanderChoice: { targetShipId: 'aegis', actorUid: 'commander-1' } });
  expect(await commitWolfBoardingSpecialChoice.run(request(payload))).toEqual(committed);
  await expect(commitWolfBoardingSpecialChoice.run(request({ ...payload, requestId: 'not-commander' }, 'xo-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('uses the committed Medium target shift for current boarding target choices', async () => {
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  const roster = state.combatRoster as ReturnType<typeof wolfCombatRoster>;
  const beforeMedium = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const medium = {
    range: 'medium-range',
    targetSnapshot: beforeMedium,
    targetShifts: [{ sourceId: 'maliades' as const, choiceIndex: 0, rosterIndex: 10,
      shift: 1 as const, fromDie: 1, toDie: 2 }],
  };
  const shiftedRoster = roster.map((ship, index) => index === 10 ? { ...ship, target: 'dione' as const } : ship);
  const afterMedium = shiftedRoster.map(({ instanceId, target }) => ({ instanceId, target }));
  const short = { range: 'short-range', targetSnapshot: afterMedium, targetShifts: [] };
  testState.documents.set(statePath, {
    ...state, combatRoster: shiftedRoster,
    rangeReceipts: [
      { range: 'long-range', targetSnapshot: beforeMedium, targetShifts: [] },
      medium, short,
    ],
  });

  const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));

  expect(view).toMatchObject({ choice: { kind: 'commander', targets: [
    { targetShipId: 'aegis', boardingParties: 16 },
    { targetShipId: 'dione', boardingParties: 4 },
  ] } });
});

it('removes a kicked Commander from the current boarding authority instead of leaving their choice open', async () => {
  const commander = testState.documents.get('sessions/s1/players/commander-1')!;
  put('sessions/s1/players/commander-1', { ...commander, kickedAt: '2026-10-03T12:00:00.000Z' });

  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'commander-1')))
    .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable', reason: 'not-your-choice' });
});

it('auto-records zero-team defence only when no current target-crew actor remains', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: [] });
  const xo = testState.documents.get('sessions/s1/players/xo-1')!;
  put('sessions/s1/players/xo-1', { ...xo, replacementStatus: 'awaiting-re-role' });
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...state, boardingCommanderChoice: {
    targetShipId: null, actorUid: 'commander-1', actorRoleId: 'wolf-commander',
    requestId: 'commander-no-lead', turn: 1, revision: 9,
  } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ revision: 11, boardingDefenceChoices: { aegis: {
      type: 'wolf-boarding-defence-choice', status: 'unavailable', reason: 'no-current-crew-actor',
      targetShipId: 'aegis', securityTeams: 0, actorUid: 'server', actorRoleId: 'server',
    } } });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/wolf-no-boarding-defence-aegis-1'))
    .toMatchObject({ type: 'wolf-boarding-defence-unavailable', reason: 'no-current-crew-actor',
      targetShipId: 'aegis', securityTeams: 0 });
  expect((testState.documents.get('sessions/s1')!.shipResources as Fields).aegis)
    .toMatchObject({ securityTeams: 4 });
});

it('does not turn a kicked Rosal Militia Leader into a pending special actor', async () => {
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  put(statePath, { ...state, boardingCommanderChoice: {
    targetShipId: null, actorUid: 'commander-1', actorRoleId: 'wolf-commander',
    requestId: 'commander-no-lead', turn: 1, revision: 9,
  }, boardingRelocationChoices: { pallas: { target: 'aegis' } } });
  put('sessions/s1/players/militia-1', { uid: 'militia-1', role: 'player', connected: true,
    replacementRoleId: 'rosal-militia-leader', replacementStatus: null, fleetGroupId: 'fleet-1' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), 'militia-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'militia-1': 'aegis' } });
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'militia-target-defence',
    expectedTurn: 1, expectedRevision: 10, targetShipId: 'aegis', securityTeams: 0 }, 'xo-1'));
  const militia = testState.documents.get('sessions/s1/players/militia-1')!;
  put('sessions/s1/players/militia-1', { ...militia, kickedAt: '2026-10-03T12:00:00.000Z' });

  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'militia-1')))
    .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable', reason: 'automatic-progress-pending' });
});

const sessionPath = 'sessions/s1';
const attackPath = `${sessionPath}/wolfAttackState/current`;
function fields(path: string): Fields { return testState.documents.get(path)!; }
function patch(path: string, delta: Fields) { put(path, { ...fields(path), ...delta }); }
function completeBoardingFixture() {
  const hosts = fields(sessionPath).activeVesselIds as string[];
  patch(sessionPath, { setupRevision: 4,
    shuttleControl: { pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer',
      ownerUid: 'xo-1', holderUid: 'xo-1', revision: 0 } },
    shipDamage: Object.fromEntries(hosts.map(host => [host, { damagedSystemIds: [], destroyed: false }])),
    shipSurvivors: { aegis: 2500, dione: 100000, icebreaker: 40000, quellon: 30000, shepherd: 30000, 'refinery-124': 20000 },
    shipUnrest: Object.fromEntries(hosts.map(host => [host, 0])),
  });
  patch(attackPath, { rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map(receipt => ({ ...receipt,
    destructionDamageByTarget: Object.fromEntries(EXPANDED_WOLF_TARGET_RING.map(host => [host, 0])) })) });
}
function seatMilitia() {
  put(`${sessionPath}/players/militia-1`, { uid: 'militia-1', role: 'player', connected: true,
    assignedRoleId: 'shepherd-scientist', replacementRoleId: 'rosal-militia-leader',
    replacementStatus: null, seatId: null, activeConsoleRoleId: null, fleetGroupId: 'fleet-1' });
  const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
  patch(groupPath, { memberUids: ['xo-1', 'militia-1'],
    memberShipIds: { 'xo-1': 'aegis', 'militia-1': 'aegis' } });
}
async function special(uid: string, choice: Fields, requestId: string, instanceId?: string) {
  const payload = { sessionId: 's1', requestId, expectedTurn: 1, expectedRevision: fields(attackPath).revision,
    choice, ...(instanceId ? { instanceId } : {}) };
  const result = await commitWolfBoardingSpecialChoice.run(request(payload, uid));
  return { uid, payload, result };
}
async function skipCommanderAndRelocation() {
  await special('commander-1', { kind: 'commander', targetShipId: null }, 'review-no-commander');
  const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1'));
  if (view.type !== 'wolf-boarding-special-choice-view' || view.choice.kind !== 'relocation') throw new Error('Expected relocation');
  await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
    expectedControlRevision: view.choice.controlRevision }, 'review-no-relocation');
}
async function crewDefence(securityTeams: number) {
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'review-crew-defence',
    expectedTurn: 1, expectedRevision: fields(attackPath).revision, targetShipId: 'aegis', securityTeams }, 'xo-1'));
}
const specialCases = ['commander', 'relocation', 'militia', 'aegis-reroll', 'pallas-reroll', 'commander-ruling'] as const;
async function commitSpecialFixture(kind: typeof specialCases[number]) {
  completeBoardingFixture();
  if (kind === 'commander') return special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'review-commander');
  if (kind === 'relocation') {
    await special('commander-1', { kind: 'commander', targetShipId: null }, 'review-no-commander');
    return special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: 'dione',
      expectedControlRevision: 0 }, 'review-relocation');
  }
  if (kind === 'commander-ruling') {
    patch(sessionPath, { shipResources: { aegis: { securityTeams: 22 } } });
    await special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'review-commander');
    await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
      expectedControlRevision: 0 }, 'review-no-relocation');
    await crewDefence(22);
  } else {
    if (kind === 'militia') seatMilitia();
    await skipCommanderAndRelocation();
    await crewDefence(kind === 'militia' ? 0 : 2);
    if (kind === 'militia') return special('militia-1', { kind: 'militia', targetShipId: 'aegis',
      militiaDoubleTeams: true, militiaFrontLineDice: 1 }, 'review-militia');
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const eoChoice = { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: kind === 'aegis-reroll' ? [0] : [] };
  const eo = await special('xo-1', eoChoice, 'review-eo-reroll');
  if (kind === 'aegis-reroll') return eo;
  const pallas = await special('xo-1', { kind: 'reroll', source: 'pallas', targetShipId: 'aegis',
    dieIndexes: kind === 'pallas-reroll' ? [0] : [] }, 'review-pallas-reroll');
  if (kind === 'pallas-reroll') return pallas;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
  put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  return special('gm-1', { kind: 'commander-ruling', targetShipId: 'aegis', rulingText: 'Explicit current ruling.' },
    'review-commander-ruling', 'gm-instance');
}
function noAdditionalWrites(before: Fields[], draws: number) {
  expect([...testState.documents.values()]).toEqual(before);
  expect(entropy.randomInt.mock.calls.length).toBe(draws);
}

it.each(specialCases)('R1 preserves authorized %s exact replay after its stage closes', async kind => {
  const committed = await commitSpecialFixture(kind);
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, committed.uid))).resolves.toEqual(committed.result);
  noAdditionalWrites(before, draws);
});

it.each(specialCases)('R1 denies %s receipt replay after current role revocation', async kind => {
  const committed = await commitSpecialFixture(kind);
  patch(`${sessionPath}/players/${committed.uid}`, kind === 'commander-ruling'
    ? { role: 'player' } : { assignedRoleId: null, activeConsoleRoleId: null,
      replacementRoleId: null, replacementStatus: 'awaiting-re-role' });
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, committed.uid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  noAdditionalWrites(before, draws);
});

it.each(specialCases.flatMap(kind => ['later-cycle', 'different-attack'].map(change => ({ kind, change }))))(
  'R1 denies $kind replay in $change despite an intact saved receipt', async ({ kind, change }) => {
    const committed = await commitSpecialFixture(kind);
    if (change === 'later-cycle') { patch(sessionPath, { currentTurn: 2 }); patch(attackPath, { turn: 2 }); }
    else patch(attackPath, { attackId: 'wolf-different-current-attack' });
    const before = structuredClone([...testState.documents.values()]);
    const draws = entropy.randomInt.mock.calls.length;
    await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, committed.uid)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    noAdditionalWrites(before, draws);
  },
);

it.each(['aegis-reroll', 'militia'] as const)('R1 denies %s replay after the actor leaves its authoritative berth', async kind => {
  const committed = await commitSpecialFixture(kind);
  const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
  patch(groupPath, { vesselIds: ['aegis', 'dione'], memberShipIds: {
    ...(fields(groupPath).memberShipIds as Fields), [committed.uid]: 'dione' } });
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, committed.uid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  noAdditionalWrites(before, draws);
});

it.each(['relocation', 'pallas-reroll'] as const)('R1 denies %s replay after holder custody revision changes', async kind => {
  const committed = await commitSpecialFixture(kind);
  const control = fields(sessionPath).shuttleControl as Record<string, Fields> | undefined;
  patch(sessionPath, { shuttleControl: { ...control, pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer',
    ownerUid: 'xo-1', holderUid: 'commander-1', revision: (control?.pallas?.revision as number ?? 0) + 1 } } });
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, committed.uid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  noAdditionalWrites(before, draws);
});

async function colonelChepuRelocationFixture() {
  completeBoardingFixture();
  const control = fields(sessionPath).shuttleControl as Record<string, Fields>;
  patch(sessionPath, { activeRoleIds: ['executive-officer', 'refinery-124-pdf-colonel'],
    shuttleFuelled: { pallas: true, chepu: true },
    shuttleControl: { ...control, chepu: { shuttleId: 'chepu', ownerRoleId: 'refinery-124-pdf-colonel',
      ownerUid: 'colonel-1', holderUid: 'colonel-1', revision: 0 } } });
  put(`${sessionPath}/players/colonel-1`, { uid: 'colonel-1', role: 'player', connected: true,
    assignedRoleId: 'refinery-124-pdf-colonel', activeConsoleRoleId: 'refinery-124-pdf-colonel', fleetGroupId: 'fleet-2' });
  put(`${sessionPath}/players/engineer-1`, { uid: 'engineer-1', role: 'player', connected: true,
    assignedRoleId: 'refinery-124-engineer', activeConsoleRoleId: 'refinery-124-engineer', fleetGroupId: 'fleet-2' });
  put(`${sessionPath}/fleetGroups/fleet-2`, { id: 'fleet-2', vesselIds: ['refinery-124'],
    memberUids: ['colonel-1', 'engineer-1'], memberShipIds: { 'colonel-1': 'refinery-124', 'engineer-1': 'refinery-124' } });
  await special('commander-1', { kind: 'commander', targetShipId: null }, 'review-no-commander');
  await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
    expectedControlRevision: 0 }, 'review-no-pallas-relocation');
}
function chepuVisits(): string[][] {
  return (fields(sessionPath).shuttleVisitLog as Fields[] | undefined ?? [])
    .filter(({ shuttleId }) => shuttleId === 'chepu').map(({ action, shipId }) => [String(action), String(shipId)]);
}

it('offers the Chepu boarding relocation only to the Colonel holder and commits it exactly once', async () => {
  await colonelChepuRelocationFixture();
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'engineer-1')))
    .resolves.toEqual({ type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'not-your-choice' });
  // The Pallas holder sees only its own committed stay, never the Chepu choice.
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1'))).resolves.toEqual({
    type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'not-your-choice',
    committedRelocation: { turn: 1, craftId: 'pallas', selectedHostId: null, hostShipId: 'aegis' },
  });
  const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'colonel-1'));
  expect(view).toMatchObject({ type: 'wolf-boarding-special-choice-view', choice: { kind: 'relocation', craftId: 'chepu',
    currentHostId: 'refinery-124', fuelled: true, controlRevision: 0 } });
  expect(view).not.toHaveProperty('privateNotes');
  if (view.type !== 'wolf-boarding-special-choice-view' || view.choice.kind !== 'relocation') throw new Error('Expected relocation');
  expect(view.choice.legalHostIds).toContain('dione');

  const choice = { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione', expectedControlRevision: 0 };
  const beforeDenied = structuredClone([...testState.documents.values()]);
  for (const uid of ['xo-1', 'engineer-1']) {
    await expect(special(uid, choice, `not-colonel-${uid}`)).rejects.toMatchObject({ code: 'failed-precondition' });
  }
  expect([...testState.documents.values()]).toEqual(beforeDenied);
  const visitsBefore = chepuVisits();

  const committed = await special('colonel-1', choice, 'colonel-chepu-relocation');
  expect(committed.result).toMatchObject({ status: 'committed', type: 'wolf-boarding-special-choice',
    requestId: 'colonel-chepu-relocation', choiceKind: 'relocation', revision: (committed.payload.expectedRevision as number) + 1 });
  expect((fields(sessionPath).shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'chepu'))
    .toMatchObject({ shipId: 'dione' });
  expect(chepuVisits()).toEqual([...visitsBefore, ['departed', 'refinery-124'], ['docked', 'dione']]);
  expect((fields(attackPath).boardingRelocationChoices as Fields).chepu).toMatchObject({ actorUid: 'colonel-1',
    requestId: 'colonel-chepu-relocation', hostBefore: 'refinery-124', hostAfter: 'dione' });

  // A lost reply retried with the same request replays the committed receipt without moving Chepu again.
  const afterCommit = structuredClone([...testState.documents.values()]);
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, 'colonel-1'))).resolves.toEqual(committed.result);
  expect([...testState.documents.values()]).toEqual(afterCommit);
  // A different request for the already-committed revision is stale and changes nothing.
  await expect(commitWolfBoardingSpecialChoice.run(request({ ...committed.payload, requestId: 'colonel-chepu-second' }, 'colonel-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents.values()]).toEqual(afterCommit);
});

it('refuses a Chepu relocation sent with an out-of-date control revision and changes nothing', async () => {
  await colonelChepuRelocationFixture();
  const before = structuredClone([...testState.documents.values()]);
  await expect(special('colonel-1', { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione',
    expectedControlRevision: 1 }, 'colonel-chepu-stale-control')).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The current shuttle holder, host, or revision changed.',
  });
  expect([...testState.documents.values()]).toEqual(before);
});

// 0.6.3 (#691 item 5): the relocation reads fuel through the shared reader. The relocation stage opens
// only for a fuelled craft, so a record that turns malformed or unfuelled after the view is refused
// (by the stage or the read), and nothing changes.
it.each([
  ['a list', []],
  ['a non-boolean Chepu entry', { pallas: true, chepu: 'yes' }],
  ['text', 'fuelled'],
  ['Chepu unfuelled', { pallas: true, chepu: false }],
  // 0.6.4 (0.6.3 lane risk review N5.1): the one input whose reading the shared reader changed. A missing record
  // reads as nothing fuelled, so the relocation stage never opened and the craft stays where it is.
  ['missing', undefined],
])('still refuses a Chepu relocation when the fuel record is %s, changing nothing (#691)', async (_label, stored) => {
  await colonelChepuRelocationFixture();
  patch(sessionPath, { shuttleFuelled: stored });
  const before = structuredClone([...testState.documents.values()]);
  await expect(special('colonel-1', { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione',
    expectedControlRevision: 0 }, 'colonel-chepu-fuel-changed')).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents.values()]).toEqual(before);
});

it('shows only the committing Colonel the committed Chepu relocation and its host for the current attack', async () => {
  await colonelChepuRelocationFixture();
  const committed = await special('colonel-1', { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione',
    expectedControlRevision: 0 }, 'colonel-chepu-committed-view');
  const before = structuredClone([...testState.documents.values()]);
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'colonel-1'))).resolves.toEqual({
    type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'not-your-choice',
    committedRelocation: { turn: committed.result.turn, craftId: 'chepu', selectedHostId: 'dione', hostShipId: 'dione' },
  });
  // Another crew member on the same ship never receives the Colonel's private result.
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'engineer-1')))
    .resolves.toEqual({ type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'not-your-choice' });
  expect([...testState.documents.values()]).toEqual(before);

  // A ledger from a different attack is never presented as the current result.
  patch(attackPath, { attackId: 'wolf-different-current-attack' });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'colonel-1')))
    .resolves.not.toHaveProperty('committedRelocation');
});

it('shows the Colonel a committed Chepu stay at its unchanged host', async () => {
  await colonelChepuRelocationFixture();
  const committed = await special('colonel-1', { kind: 'relocation', craftId: 'chepu', targetShipId: null,
    expectedControlRevision: 0 }, 'colonel-chepu-committed-stay');
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'colonel-1'))).resolves.toMatchObject({
    type: 'wolf-boarding-special-choice-unavailable',
    committedRelocation: { turn: committed.result.turn, craftId: 'chepu', selectedHostId: null, hostShipId: 'refinery-124' },
  });
});

it('stops showing a committed relocation once the reader no longer holds that craft', async () => {
  await colonelChepuRelocationFixture();
  await special('colonel-1', { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione',
    expectedControlRevision: 0 }, 'colonel-chepu-handed-off');
  const control = fields(sessionPath).shuttleControl as Record<string, Fields>;
  patch(sessionPath, { shuttleControl: { ...control, chepu: { ...control.chepu, holderUid: 'engineer-1',
    revision: (control.chepu!.revision as number) + 1 } } });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'colonel-1')))
    .resolves.not.toHaveProperty('committedRelocation');
  // The new holder never receives the previous holder's committed result either.
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'engineer-1')))
    .resolves.not.toHaveProperty('committedRelocation');
});

it('denies the Colonel Chepu receipt replay after Chepu custody changes', async () => {
  await colonelChepuRelocationFixture();
  const committed = await special('colonel-1', { kind: 'relocation', craftId: 'chepu', targetShipId: null,
    expectedControlRevision: 0 }, 'colonel-chepu-stay');
  const control = fields(sessionPath).shuttleControl as Record<string, Fields>;
  patch(sessionPath, { shuttleControl: { ...control, chepu: { ...control.chepu, holderUid: 'engineer-1',
    revision: (control.chepu!.revision as number) + 1 } } });
  const before = structuredClone([...testState.documents.values()]);
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, 'colonel-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect([...testState.documents.values()]).toEqual(before);
});

it.each(['expired', 'disconnected', 'foreign-holder'])('R1 rejects saved private GM ruling under a %s lease', async change => {
  const committed = await commitSpecialFixture('commander-ruling');
  patch(`${sessionPath}/gmInstances/gm-instance`, change === 'expired' ? { lastSeenAt: new Date(Date.now() - 600_000) }
    : change === 'disconnected' ? { connected: false } : { uid: 'another-gm' });
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await expect(commitWolfBoardingSpecialChoice.run(request(committed.payload, committed.uid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  noAdditionalWrites(before, draws);
});

async function pendingEoFixture() {
  completeBoardingFixture();
  await skipCommanderAndRelocation();
  await crewDefence(2);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  patch(attackPath, { boardingRerollChoices: { pallas: { source: 'pallas', targetShipId: 'aegis', dieIndexes: [],
    rolls: [], actorUid: 'xo-1', requestId: 'review-pallas-pass', turn: 1, revision: fields(attackPath).revision } } });
}
it.each([{ activeConsoleRoleId: null }, { activeConsoleRoleId: 'admiral' }, { connected: false }])(
  'R2 retains assigned EO reroll entitlement under %j', async delta => {
    await pendingEoFixture();
    patch(`${sessionPath}/players/xo-1`, delta);
    const before = structuredClone(fields(attackPath));
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding', revision: before.revision });
    expect(fields(attackPath)).not.toHaveProperty('calculationReceipt.boarding');
    await expect(commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'review-away-eo',
      expectedTurn: 1, expectedRevision: before.revision,
      choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] } }, 'xo-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
  },
);
// #596 (596-A3, review R-S1): R2 keeps the reroll for an Executive Officer the
// server still seats, offline or off the console. Once the presence sweep opened
// their seat after the lease lapsed, nobody holds the Battle Sheet for them, so
// the AEGIS reroll is recorded unavailable and boarding resolves.
it('records the AEGIS reroll unavailable once the server opened the seat of an EO whose lease lapsed (#596 596-A3)', async () => {
  await pendingEoFixture();
  patch(`${sessionPath}/players/xo-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({
    boardingRerollAvailability: { aegis: { status: 'unavailable', reason: 'no-current-executive-officer' } } });
});
// #596 (596-A3): the Pallas is owned by the Executive Officer's role, so an EO whose
// seat the server opened would otherwise stall boarding at the Pallas reroll instead.
it('resolves boarding without the Pallas reroll of an EO whose seat the server opened (#596 596-A3)', async () => {
  completeBoardingFixture();
  await skipCommanderAndRelocation();
  await crewDefence(2);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).not.toHaveProperty('boardingRerollChoices.pallas');
  patch(`${sessionPath}/players/xo-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({
    boardingRerollAvailability: { aegis: { status: 'unavailable', reason: 'no-current-executive-officer' } } });
});
// #596 (596-A3, review S1): Firestore refuses a transaction read after a write, so the skipped
// reroll is recorded only after the reconcile's last read, also when boarding finalizes in that run.
it.each(['finalizes', 'waits for the ruling'] as const)(
  'records a skipped reroll after every read when boarding %s in the same run (#596 596-A3)', async (outcome) => {
    completeBoardingFixture();
    if (outcome === 'waits for the ruling') {
      patch(sessionPath, { shipResources: { aegis: { securityTeams: 22 } } });
      await special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'review-commander');
      await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
        expectedControlRevision: 0 }, 'review-no-relocation');
      await crewDefence(22);
    } else {
      // A boarding casualty that empties AEGIS raises an alert, whose audience finalization reads.
      patch(sessionPath, { shipSurvivors: { ...fields(sessionPath).shipSurvivors as Fields, aegis: 1 },
        shipUnrest: { ...fields(sessionPath).shipUnrest as Fields, aegis: 7 } });
      entropy.randomInt.mockReturnValue(0);
      await skipCommanderAndRelocation();
      await crewDefence(2);
    }
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    patch(`${sessionPath}/players/xo-1`, { connected: false });
    testState.documents.set(`${sessionPath}/seats/executive-officer`,
      { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
    testState.get.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject(outcome === 'finalizes' ? { status: 'resolved' }
      : { status: 'declared', boardingCommanderRulingRequiredTarget: 'aegis',
        boardingRerollChoices: { aegis: { status: 'unavailable' }, pallas: { status: 'unavailable' } } });
    const lastRead = Math.max(...testState.get.mock.invocationCallOrder);
    const firstWrite = Math.min(...[testState.set, testState.update, testState.remove]
      .flatMap((write) => write.mock.invocationCallOrder));
    expect(lastRead).toBeLessThan(firstWrite);
  });
// #596 (596-A3, review S1): once boarding moved past an EO whose seat the server opened, the
// EO's return does not reopen their rerolls ahead of the facilitator ruling it already asked for.
it('keeps the facilitator ruling open when an EO whose seat the server opened returns after boarding moved on (#596 596-A3)', async () => {
  completeBoardingFixture();
  patch(sessionPath, { shipResources: { aegis: { securityTeams: 22 } } });
  await special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'review-commander');
  await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
    expectedControlRevision: 0 }, 'review-no-relocation');
  await crewDefence(22);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
  patch(`${sessionPath}/players/xo-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', boardingCommanderRulingRequiredTarget: 'aegis' });
  // #596 review RC-N2 pin: each skip leaves a server audit record naming the source, the reason and the lapsed EO.
  expect(fields(`${attackPath}/audit/wolf-boarding-reroll-unavailable-aegis-1`)).toMatchObject({
    type: 'wolf-boarding-reroll-unavailable', source: 'aegis', reason: 'no-current-executive-officer', lapsedUid: 'xo-1' });
  expect(fields(`${attackPath}/audit/wolf-boarding-reroll-unavailable-pallas-1`)).toMatchObject({
    type: 'wolf-boarding-reroll-unavailable', source: 'pallas', reason: 'pallas-holder-lapsed', lapsedUid: 'xo-1' });

  // The EO comes back and reclaims the seat (#597) while the ruling waits.
  patch(`${sessionPath}/players/xo-1`, { connected: true });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1')))
    .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable' });
  put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
  put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  const ruling = await special('gm-1', { kind: 'commander-ruling', targetShipId: 'aegis',
    rulingText: 'Explicit current ruling.' }, 'review-commander-ruling', 'gm-instance');
  expect(ruling.result).toMatchObject({ status: 'committed', choiceKind: 'commander-ruling' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({
    boardingRerollAvailability: { aegis: { status: 'unavailable', reason: 'no-current-executive-officer' } } });
});
// #596 review RC-N2 pin, a characterization (not test-first): with no Executive Officer seated the
// Admiral operates the Battle Sheet (#628), so their lapse records the AEGIS skip for the Admiral.
// With no Executive Officer, the Pallas is not in play.
it('records the skipped AEGIS reroll of an Admiral who operates the Battle Sheet and whose seat the server opened (#596 review RC-N2 pin)', async () => {
  completeBoardingFixture();
  patch(`${sessionPath}/players/xo-1`, { assignedRoleId: null });
  put(`${sessionPath}/players/admiral-1`, { uid: 'admiral-1', role: 'player', connected: true,
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1' });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { memberUids: ['xo-1', 'admiral-1'],
    memberShipIds: { 'xo-1': 'aegis', 'admiral-1': 'aegis' } });
  await special('commander-1', { kind: 'commander', targetShipId: null }, 'review-no-commander');
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'review-crew-defence',
    expectedTurn: 1, expectedRevision: fields(attackPath).revision, targetShipId: 'aegis', securityTeams: 2 }, 'admiral-1'));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
  patch(`${sessionPath}/players/admiral-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/admiral`,
    { roleId: 'admiral', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect(fields(`${attackPath}/audit/wolf-boarding-reroll-unavailable-aegis-1`)).toMatchObject({
    type: 'wolf-boarding-reroll-unavailable', source: 'aegis', reason: 'no-current-admiral', lapsedUid: 'admiral-1' });
});
it('keeps the AEGIS reroll for an offline EO whose seat the server still holds (#596 596-A3)', async () => {
  await pendingEoFixture();
  patch(`${sessionPath}/players/xo-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
  const before = structuredClone(fields(attackPath));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding', revision: before.revision });
  expect(fields(attackPath)).not.toHaveProperty('calculationReceipt.boarding');
});
// #596 review S2: review-added pins, characterizations of the 596-A3 code (not test-first).
// The Pallas skip names only a lapsed operator, and the special-choice callables read the seat.
function pallasPilotFixture() {
  completeBoardingFixture();
  put(`${sessionPath}/players/pilot-1`, { uid: 'pilot-1', role: 'player', connected: true,
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1' });
  const control = fields(sessionPath).shuttleControl as Record<string, Fields>;
  patch(sessionPath, { shuttleControl: { ...control, pallas: { ...control.pallas, holderUid: 'pilot-1', revision: 1 } } });
}
async function pilotBoardingToRerolls() {
  await special('commander-1', { kind: 'commander', targetShipId: null }, 'review-no-commander');
  await special('pilot-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
    expectedControlRevision: 1 }, 'review-no-relocation');
  await crewDefence(2);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
}
it('offers and admits the Pallas reroll of a current holder after the server opened the EO seat (#596 review S2 pin)', async () => {
  pallasPilotFixture();
  await pilotBoardingToRerolls();
  patch(`${sessionPath}/players/xo-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'pilot-1'))).resolves.toMatchObject({
    type: 'wolf-boarding-special-choice-view', choice: { kind: 'reroll', source: 'pallas', targetShipId: 'aegis' } });
  const pallas = await special('pilot-1', { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [0] },
    'review-pilot-pallas-reroll');
  expect(pallas.result).toMatchObject({ status: 'committed', choiceKind: 'reroll' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
});
it('waits for the Pallas reroll of a holder outside the operator role who drops offline (#596 review S2 pin)', async () => {
  pallasPilotFixture();
  await pilotBoardingToRerolls();
  await special('xo-1', { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] }, 'review-eo-reroll');
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
  patch(`${sessionPath}/players/pilot-1`, { connected: false });
  const before = structuredClone(fields(attackPath));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding', revision: before.revision });
  expect(fields(attackPath)).not.toHaveProperty('boardingRerollChoices.pallas');
});
it('waits for the Pallas reroll of an offline EO whose seat the server still holds (#596 review S2 pin)', async () => {
  completeBoardingFixture();
  await skipCommanderAndRelocation();
  await crewDefence(2);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await special('xo-1', { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] }, 'review-eo-reroll');
  patch(`${sessionPath}/players/xo-1`, { connected: false });
  testState.documents.set(`${sessionPath}/seats/executive-officer`,
    { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
  const before = structuredClone(fields(attackPath));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding', revision: before.revision });
  expect(fields(attackPath)).not.toHaveProperty('boardingRerollChoices.pallas');
});
it.each(['removed', 'kicked', 'replaced', 'wrong-berth'].flatMap(change => [false, true].map(rerolled => ({ change, rerolled }))))(
  'R2 audits $change EO as unavailable while preserving prior Pallas reroll=$rerolled', async ({ change, rerolled }) => {
  await pendingEoFixture();
  if (rerolled) patch(attackPath, { boardingRerollChoices: { pallas: { source: 'pallas', targetShipId: 'aegis',
    dieIndexes: [0], rolls: [6], actorUid: 'xo-1', requestId: 'review-pallas-pass', turn: 1,
    revision: fields(attackPath).revision } } });
  const committedPallas = structuredClone((fields(attackPath).boardingRerollChoices as Fields).pallas);
  if (change === 'wrong-berth') patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'], memberShipIds: { 'xo-1': 'dione' } });
  else patch(`${sessionPath}/players/xo-1`, change === 'removed' ? { assignedRoleId: null }
    : change === 'kicked' ? { kickedAt: '2026-10-03T12:00:00.000Z' } : { replacementRoleId: 'doctor' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  // #628: a removed, kicked or re-roled Executive Officer leaves the seat vacant, so the
  // Admiral operates the Battle Sheet; with no Admiral aboard, the reason names the Admiral.
  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({
    boardingRerollAvailability: { aegis: { status: 'unavailable', reason: change === 'wrong-berth'
      ? 'no-current-executive-officer' : 'no-current-admiral' } } });
  expect((fields(attackPath).boardingRerollChoices as Fields).pallas).toEqual(committedPallas);
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  noAdditionalWrites(before, draws);
});

it.each([20, 21, 22])('R3 uses Commander-adjusted parties for the Militia boundary with %i teams', async teams => {
  completeBoardingFixture();
  seatMilitia();
  patch(sessionPath, { shipResources: { aegis: { securityTeams: teams } } });
  await special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'review-commander');
  await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
    expectedControlRevision: 0 }, 'review-no-relocation');
  await crewDefence(1);
  const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'militia-1'));
  expect(view).toMatchObject({ choice: { kind: 'militia', boardingParties: 22, doubleDiceAvailable: teams < 22 } });
  const commit = () => special('militia-1', { kind: 'militia', targetShipId: 'aegis',
    militiaDoubleTeams: true, militiaFrontLineDice: 0 }, 'review-double-militia');
  if (teams < 22) await expect(commit()).resolves.toMatchObject({ result: { status: 'committed' } });
  else await expect(commit()).rejects.toMatchObject({ code: 'failed-precondition' });
});

async function militiaDeathFixture(frontLineDice = 1, rerollToSurvive = false, stopBeforeLock = false) {
  completeBoardingFixture();
  seatMilitia();
  const targeting = resolveWolfTargeting({ ...firstTurnWolfAttackComposition(), shipIds: ['wolf-assault-transport'] }, {}, undefined, () => 0);
  const roster = wolfCombatRoster(targeting);
  patch(attackPath, { combatRoster: roster,
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting', targeting },
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map(receipt => ({ ...receipt,
      targetSnapshot: roster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await skipCommanderAndRelocation();
  await crewDefence(0);
  const militia = await special('militia-1', { kind: 'militia', targetShipId: 'aegis', militiaDoubleTeams: false,
    militiaFrontLineDice: frontLineDice }, 'review-militia-front-line');
  put(`${sessionPath}/roleBriefs/militia-1`, { ownerUid: 'militia-1', roleId: 'rosal-militia-leader' });
  put(`${sessionPath}/playerDiscoveries/militia-1`, { ownerUid: 'militia-1', roleId: 'rosal-militia-leader' });
  put(`${sessionPath}/replacementEligibility/militia-1`, { sessionId: 's1', targetUid: 'militia-1', eligible: false,
    reason: 'removed', revision: 3, consumedByRequestId: 'earlier-assignment' });
  put(`${sessionPath}/secrets/loyalty-militia-1`, { ownerUid: 'militia-1', unchangedHistoricalLoyalty: true });
  entropy.randomInt.mockReturnValue(0);
  if (stopBeforeLock) return militia;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath).resolutionBlocker).toBeUndefined();
  if (frontLineDice > 0) {
    if (rerollToSurvive) entropy.randomInt.mockReturnValue(5);
    await special('xo-1', { kind: 'reroll', source: 'aegis', targetShipId: 'aegis',
      dieIndexes: rerollToSurvive ? [0] : [] }, 'review-death-eo-pass');
    await special('xo-1', { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [] }, 'review-death-pallas-pass');
  }
  return militia;
}
it('R4 atomically consumes the committed front-line death through the existing re-role state and private audit once', async () => {
  const militia = await militiaDeathFixture();
  const historicalLoyalty = structuredClone(fields(`${sessionPath}/secrets/loyalty-militia-1`));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ militiaLeaderKilled: true }] } });
  expect(fields(`${sessionPath}/players/militia-1`)).toMatchObject({ assignedRoleId: 'shepherd-scientist',
    replacementRoleId: null, replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null });
  expect(fields(sessionPath)).toMatchObject({ setupRevision: 5 });
  expect(fields(`${sessionPath}/replacementEligibility/militia-1`)).toMatchObject({ reason: 'dead', eligible: true, revision: 4,
    actorUid: 'server', source: 'wolf-boarding', attackId: 'wolf-attack-test-1', targetShipId: 'aegis' });
  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({ characterDeaths: [{ actorUid: 'militia-1',
    roleId: 'rosal-militia-leader', choiceRequestId: 'review-militia-front-line', reason: 'front-line-die-one' }] });
  expect(testState.documents.has(`${sessionPath}/roleBriefs/militia-1`)).toBe(false);
  expect(testState.documents.has(`${sessionPath}/playerDiscoveries/militia-1`)).toBe(false);
  expect(fields(`${sessionPath}/secrets/loyalty-militia-1`)).toEqual(historicalLoyalty);
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  noAdditionalWrites(before, draws);
  await expect(commitWolfBoardingSpecialChoice.run(request(militia.payload, militia.uid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it.each([
  { name: 'removed character', delta: { replacementRoleId: null, replacementStatus: 'awaiting-re-role' } },
  { name: 'another character', delta: { replacementRoleId: 'gorgoneion-captain', replacementStatus: null } },
].flatMap(change => ['before-lock', 'after-lock'].map(stage => ({ ...change, stage }))))(
  'R4 resolves the committed death after $name at $stage without revoking later authority', async ({ delta, stage }) => {
  await militiaDeathFixture(1, false, stage === 'before-lock');
  patch(`${sessionPath}/players/militia-1`, delta);
  const player = structuredClone(fields(`${sessionPath}/players/militia-1`));
  const eligibility = structuredClone(fields(`${sessionPath}/replacementEligibility/militia-1`));
  const setup = fields(sessionPath).setupRevision;
  if (stage === 'before-lock') {
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await special('xo-1', { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] }, 'review-death-eo-pass');
    await special('xo-1', { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [] }, 'review-death-pallas-pass');
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ militiaLeaderKilled: true }] } });
  expect(fields(`${sessionPath}/players/militia-1`)).toEqual(player);
  expect(fields(`${sessionPath}/replacementEligibility/militia-1`)).toEqual(eligibility);
  expect(fields(sessionPath).setupRevision).toEqual(setup);
  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({ characterDeaths: [{
    actorUid: 'militia-1', roleId: 'rosal-militia-leader', authorityRevoked: false,
  }] });
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  noAdditionalWrites(before, draws);
});

it.each([
  { name: 'attack', invalid: { attackId: 'another-attack' } },
  { name: 'cycle', invalid: { turn: 2 } },
  { name: 'role', invalid: { actorRoleId: 'gorgoneion-captain' } },
  { name: 'request', invalid: { requestId: '' } },
])('R4 rejects a removed holder historical choice with invalid $name binding', async ({ invalid }) => {
  await militiaDeathFixture();
  patch(`${sessionPath}/players/militia-1`, { replacementRoleId: null, replacementStatus: 'awaiting-re-role' });
  const choices = fields(attackPath).boardingMilitiaChoices as Record<string, Fields>;
  patch(attackPath, { boardingMilitiaChoices: { ...choices, aegis: { ...choices.aegis, ...invalid } } });
  const mechanics = () => Object.fromEntries(['combatRoster', 'boardingLockedDefence',
    'boardingMilitiaChoices', 'boardingRerollChoices', 'calculationReceipt']
    .map(key => [key, fields(attackPath)[key]]));
  const before = structuredClone(mechanics());
  const player = structuredClone(fields(`${sessionPath}/players/militia-1`));
  const eligibility = structuredClone(fields(`${sessionPath}/replacementEligibility/militia-1`));
  const draws = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath).status).toBe('declared');
  expect(mechanics()).toEqual(before);
  expect(fields(`${sessionPath}/players/militia-1`)).toEqual(player);
  expect(fields(`${sessionPath}/replacementEligibility/militia-1`)).toEqual(eligibility);
  expect(entropy.randomInt.mock.calls.length).toBe(draws);
});

it.each([{ frontLineDice: 0, rerollToSurvive: false }, { frontLineDice: 1, rerollToSurvive: true }])(
  'R4 leaves a living Militia character assigned for %j', async options => {
    await militiaDeathFixture(options.frontLineDice, options.rerollToSurvive);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ militiaLeaderKilled: false }] } });
    expect(fields(`${sessionPath}/players/militia-1`)).toMatchObject({ replacementRoleId: 'rosal-militia-leader', replacementStatus: null });
    expect(fields(`${sessionPath}/replacementEligibility/militia-1`)).toMatchObject({ eligible: false, revision: 3 });
    expect(fields(sessionPath)).toMatchObject({ setupRevision: 4 });
  },
);

it('advances the vessel action revision of the defending target ship only when its crew commits Security Teams (#623)', async () => {
  completeBoardingFixture();
  await skipCommanderAndRelocation();
  patch(sessionPath, { vesselActionRevisions: { aegis: 4, dione: 9 } });

  await crewDefence(1);

  expect(fields(sessionPath).shipResources).toEqual({ aegis: { securityTeams: 3 } });
  expect(fields(sessionPath).vesselActionRevisions).toEqual({ aegis: 5, dione: 9 });
});

it('advances the vessel action revision of a boarded ship whose Security Teams finalization returns, and no other (#623)', async () => {
  await commitSpecialFixture('commander-ruling');
  patch(sessionPath, { vesselActionRevisions: { aegis: 4, dione: 9 } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'review-commander', expectedTurn: 1,
    expectedRevision: 10, choice: { kind: 'commander', targetShipId: 'aegis' } }));

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect(fields(sessionPath).shipResources).toEqual({ aegis: { securityTeams: 22 } });
  expect(fields(sessionPath).vesselActionRevisions).toEqual({ aegis: 5, dione: 9 });
});

it('R1 preserves current Commander and private GM exact receipts after actual automatic finalization', async () => {
  const ruling = await commitSpecialFixture('commander-ruling');
  const commanderPayload = { sessionId: 's1', requestId: 'review-commander', expectedTurn: 1, expectedRevision: 10,
    choice: { kind: 'commander', targetShipId: 'aegis' } };
  const commanderResult = await commitWolfBoardingSpecialChoice.run(request(commanderPayload));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  const before = structuredClone([...testState.documents.values()]);
  const draws = entropy.randomInt.mock.calls.length;
  await expect(commitWolfBoardingSpecialChoice.run(request(ruling.payload, ruling.uid))).resolves.toEqual(ruling.result);
  await expect(commitWolfBoardingSpecialChoice.run(request(commanderPayload))).resolves.toEqual(commanderResult);
  noAdditionalWrites(before, draws);
});

it('persists the validated P Station sequence marker with the immutable survivor receipt', async () => {
  const marker = { type: 'p-station-sequence', sequenceId: 'wolf-p-station-transition-p-1', groupId: 'fleet-1',
    chart: 'B', coordinate: '1964', stationId: 'P', sourceTransitionId: 'transition-p-1',
    sourceCycle: 1, attackNumber: 1 };
  const ruling = await commitSpecialFixture('commander-ruling');
  // The marker must belong to a real P source and a legally prepared entry force.
  // Preserve the prior boarding choices while adding its non-boarding Battlestation.
  const pShipIds = [...firstTurnWolfAttackComposition().shipIds, 'wolf-battlestation'];
  const pTargeting = resolveWolfTargeting({ ...firstTurnWolfAttackComposition(), shipIds: pShipIds } as Parameters<typeof resolveWolfTargeting>[0], {}, undefined, () => 0);
  const pRoster = wolfCombatRoster(pTargeting);
  const oldRanges = fields(attackPath).rangeReceipts as Fields[];
  const preparation = { turn: 1, revision: 2, shipIds: pShipIds, targetMode: 'pre-rolled',
    targetAssignments: [], modifiers: [], notes: '', compositionKind: 'P', targetGroupId: 'fleet-1' };
  patch(attackPath, { pStationSequence: marker, targetGroupId: 'fleet-1', threatSiteCode: 'P',
    threatSourceId: 'arrival-transition-p-1', attackNumber: 1, preparationRevision: 2, preparation,
    combatRoster: pRoster,
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting', targeting: pTargeting },
    rangeReceipts: oldRanges.map(range => ({ ...range,
      targetSnapshot: pRoster.map(({ instanceId, target }) => ({ instanceId, target })) })),
  });
  put('sessions/s1/wolfAttackWindow/current', { status: 'resolved', turn: 1, revision: 5,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-p-1' });
  put('sessions/s1/wolfAttackPreparation/current', preparation);

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({
    pStationSequence: marker,
    survivingWolfShips: expect.any(Array),
    receipt: { survivingWolfShips: expect.any(Array) },
  });
  expect(fields(`${attackPath}/audit/wolf-finalized-1`).pStationSequence).toEqual(marker);
  expect(ruling.result).toMatchObject({ status: 'committed' });
});

it('holds finalization when its P Station sequence marker names another attack number', async () => {
  const ruling = await commitSpecialFixture('commander-ruling');
  patch(attackPath, { pStationSequence: { type: 'p-station-sequence', sequenceId: 'sequence-1',
    groupId: 'fleet-1', chart: 'New Eden', coordinate: 'P-1', stationId: 'P',
    sourceTransitionId: 'transition-p-1', sourceCycle: 1, attackNumber: 2 } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding' });
  expect(testState.documents.has(`${attackPath}/audit/wolf-finalized-1`)).toBe(false);
  expect(ruling.result).toMatchObject({ status: 'committed' });
});

function admitCommittedMediumAceForProgression() {
  const path = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(path)!;
  const initial = wolfCombatRoster(targeting);
  const permission = { type: 'pdf-fighter-ace-permission', attackId: state.attackId, turn: 1,
    sourceId: 'pdf-escort-fighter-wing', fighterIndex: 0, aceUid: 'ace-progress', actorUid: 'colonel-progress',
    actorRoleId: 'refinery-124-pdf-colonel', requestId: 'ace-progress-permission', revision: 2 };
  const source = { sourceId: permission.sourceId, fighters: 4, losses: 0, revision: 1,
    durableRevision: 1, launched: true, attackId: state.attackId, cycle: 1 };
  const action = { type: 'pdf-fighter-ace-action', attackId: state.attackId, turn: 1, revision: 4,
    requestId: 'ace-progress-action', actorUid: permission.aceUid, actorRoleId: 'pdf-fighter-ace', fighterUid: permission.aceUid,
    sourceId: permission.sourceId, fighterIndex: 0, permissionActor: permission,
    permissionActorUid: permission.actorUid, permissionActorRoleId: permission.actorRoleId,
    permissionRequestId: permission.requestId, permissionRevision: permission.revision,
    range: 'medium', submittedTargetId: 'contact-11', extraTargetId: null, submittedTargetShift: 1,
    resolvedTargetShift: { instanceId: initial[10]!.instanceId, from: 1, to: 2, shift: 1 },
    rosterBefore: initial, targetResults: [{ instanceId: initial[10]!.instanceId, shipId: 'wolf-assault-transport', damage: 1, destroyed: false }],
    sourceStateBefore: source, sourceStateAfter: { ...source },
    outcome: { damage: 1, targetDestroyed: false, fighterDestroyed: false, aceDied: false, escaped: false },
    rolls: [], committedAt: '2026-10-04T12:00:00.000Z' };
  const after = initial.map((ship, index) => index === 10 ? { ...ship, target: 'dione' as const, damageTaken: 1 } : ship);
  const emptyRange = (range: string, roster = initial) => ({ range,
    targetSnapshot: roster.map(({ instanceId, target }) => ({ instanceId, target })),
    targetShifts: [], dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(['aegis','dione','icebreaker','quellon','shepherd','refinery-124','capybara'].map(target => [target, 0])) });
  put(path, { ...state, currentStep: 'short-range', revision: 10, combatRoster: after,
    pdfFighterAceAction: action, fighterAcePermissions: { [permission.sourceId]: permission },
    rangeReceipts: [emptyRange('long-range'), emptyRange('medium-range', after)] });
  return { path, permission, action, after, emptyRange };
}

it('uses the canonical Ace Medium shift for boarding and rejects a stale source permission', async () => {
  const f = admitCommittedMediumAceForProgression();
  const state = testState.documents.get(f.path)!;
  put(f.path, { ...state, currentStep: 'boarding', rangeReceipts: [
    ...(state.rangeReceipts as Fields[]), f.emptyRange('short-range', f.after),
  ] });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    choice: { kind: 'commander', targets: [
      { targetShipId: 'aegis', boardingParties: 16 }, { targetShipId: 'dione', boardingParties: 4 },
    ] },
  });
  const live = testState.documents.get(f.path)!;
  put(f.path, { ...live, fighterAcePermissions: { [f.permission.sourceId]: { ...f.permission, attackId: 'old-attack' } } });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('#596 finalizes a boarding that destroys Dione while it carries the SNN Press shuttle no Press Officer holds', async () => {
  // The first Wolf Fighter Wing rolls 2 (Dione); every other ship rolls 1 (AEGIS).
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  expect(dioneRoster.filter(({ target }) => target === 'dione')).toHaveLength(1);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  // Every Dione damage card is already drawn, so one more combat draw destroys it.
  const dioneDeck = SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    shipDamage: { ...damage, dione: { damagedSystemIds: dioneDeck, destroyed: false } },
    // An 18-player roster without the optional Press Officer: the Press shuttle
    // starts at Dione and nobody holds it.
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleVisitLog: [
      { id: 'initial-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
    ],
  });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath).resolutionBlocker).toBeUndefined();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect((session.shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: true });
  // Nobody can fly the unheld craft out, and nobody gains it: it is parked on the
  // nearest living ship of Dione's fleet group, with no new custody.
  expect(session.shuttleDockings).toEqual([
    { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' }),
  ]);
  expect(session.shuttleControl).not.toHaveProperty('snn-press-shuttle');
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('snn-press-shuttle');
  expect((session.shuttleVisitLog as Fields[]).filter(({ shuttleId }) => shuttleId === 'snn-press-shuttle')
    .map(({ action, shipId }) => [action, shipId])).toEqual([['docked', 'dione'], ['departed', 'dione'], ['docked', 'aegis']]);
});

// #596 (596-A11, corrected in the 0.6.1 risk review B2): a Press Officer who
// took the SNN Press shuttle and then left before 0.6.2 keeps their player
// record with no role or seat and no Leave marker, which reads the same as a
// player who merely dropped, so the destruction cannot treat them as gone: the
// custody no longer matches the printed owner's role and the boarding holds,
// naming the craft and the facilitator's custody remedy. A Leave since 0.6.2
// writes the marker, and the craft parks instead (the rows after
// dioneBoardingWithPressShuttle).
it('#596 holds a boarding that destroys Dione while it carries the SNN Press shuttle of a Press Officer who left with no Leave marker, naming the craft', async () => {
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    shipDamage: { ...damage, dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId),
      destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleVisitLog: [
      { id: 'initial-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleControl: {
      pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo-1', holderUid: 'xo-1', revision: 0 },
      'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
        ownerUid: 'press-1', holderUid: 'press-1', revision: 1 },
    },
  });
  // What disconnectFromSession leaves after an explicit Leave: still a player
  // record, but with no role, seat or console and no connection.
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: false,
    assignedRoleId: null, seatId: null, activeConsoleRoleId: null, replacementRoleId: null, fleetGroupId: 'fleet-1' });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding',
    resolutionBlocker: { step: 'boarding', message: expect.stringContaining('The SNN Press Shuttle custody record does not match') } });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: false });
});

// #596 (596-A11, corrected in the 0.6.1 risk review B2): the same Leave by the
// printed owner, after they handed the craft to another player, cannot be told
// from a drop either, so the custody still does not match and the boarding
// holds with the same remedy.
it('#596 holds a boarding that destroys Dione while the Press Officer who owns the SNN Press shuttle left and another player holds it', async () => {
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    shipDamage: { ...damage, dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId),
      destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleVisitLog: [
      { id: 'initial-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleControl: {
      pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo-1', holderUid: 'xo-1', revision: 0 },
      'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
        ownerUid: 'press-1', holderUid: 'xo-1', revision: 2 },
    },
  });
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: false,
    assignedRoleId: null, seatId: null, activeConsoleRoleId: null, replacementRoleId: null, fleetGroupId: 'fleet-1' });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'declared', currentStep: 'boarding',
    resolutionBlocker: { step: 'boarding', message: expect.stringContaining('The SNN Press Shuttle custody record does not match') } });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: false });
});

// R5R-B1: a Wolf attack that destroys two ships settles each ship's own craft.
// The Starlight aboard AEGIS still names the former Wing Commander, who became
// Admiral in a recorded AEGIS captain swap. Its holder survives, so it leaves
// in retained custody under the current Wing Commander. Dione's later
// settlement must not write the Starlight's earlier custody back over that.
// (The Starlight carries no boarding support, so boarding itself does not read
// its custody before the ships are destroyed.)
it('#630 keeps a healed craft\'s control and retained records together when the attack also destroys a later ship', async () => {
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['admiral', 'wing-commander'],
    shipDamage: { ...damage,
      aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: false },
      dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId), destroyed: false } },
    shipMutinies: { aegis: { status: 'resolved', revision: 2, triggerUnrest: 8, triggeredAt: '2026-10-03T11:00:00.000Z',
      reduction: 2, recoveryRequestId: 'mutiny-recovery', recoveredAt: '2026-10-03T11:01:00.000Z' } },
    shipCommandCaptains: { aegis: 'former-wing' },
    shuttleDockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleVisitLog: [
      { id: 'initial-starlight', shuttleId: 'starlight', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleControl: { starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'former-wing', holderUid: 'former-wing', revision: 0,
    } },
  });
  // The former Wing Commander now commands as Admiral; the former Admiral is Wing Commander.
  put(`${sessionPath}/players/former-wing`, { uid: 'former-wing', role: 'player', connected: true,
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1' });
  put(`${sessionPath}/players/former-admiral`, { uid: 'former-admiral', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione', 'icebreaker'],
    memberUids: ['xo-1', 'former-wing', 'former-admiral'],
    memberShipIds: { 'xo-1': 'aegis', 'former-wing': 'aegis', 'former-admiral': 'aegis' } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath).resolutionBlocker).toBeUndefined();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect(session.shipDamage as Record<string, Fields>).toMatchObject({ aegis: { destroyed: true }, dione: { destroyed: true } });
  const control = (session.shuttleControl as Record<string, Fields>).starlight!;
  const retained = (session.retainedShuttles as Record<string, Fields>).starlight!;
  expect(control).toEqual({ shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'former-admiral',
    holderUid: 'former-admiral', revision: 1 });
  expect(retained).toMatchObject({ status: 'retained', shuttleId: 'starlight', ownerRoleId: 'wing-commander',
    destroyedHostShipId: 'aegis' });
  expect({ holderUid: retained.holderUid, controlRevision: retained.controlRevision })
    .toEqual({ holderUid: control.holderUid, controlRevision: control.revision });
});

// R5R-B1 follow-up: a craft lost with an earlier target stays lost. Each target
// settles only its own craft, so a later target's map, read from the same
// session, cannot write the lost craft's old custody back.
it('#630 keeps a craft lost with an earlier target out of custody when the attack also destroys a later ship', async () => {
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['admiral', 'wing-commander'],
    shipDamage: { ...damage,
      aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: false },
      dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleVisitLog: [
      { id: 'initial-starlight', shuttleId: 'starlight', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
    ],
    // The Wing Commander who held the Starlight has left the session, so nobody holds it.
    shuttleControl: { starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'gone', holderUid: 'gone', revision: 2,
    } },
  });
  put(`${sessionPath}/players/gone`, { uid: 'gone', role: 'player', connected: false, assignedRoleId: 'wing-commander',
    activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1', kickedAt: '2026-10-03T12:00:00.000Z' });
  // AEGIS and Dione are the whole fleet group, so neither craft has a living ship to park on.
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath).resolutionBlocker).toBeUndefined();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect(session.shipDamage as Record<string, Fields>).toMatchObject({ aegis: { destroyed: true }, dione: { destroyed: true } });
  expect(Object.keys(session.lostShuttles as Fields).sort()).toEqual(['snn-press-shuttle', 'starlight']);
  expect(session.shuttleControl ?? {}).not.toHaveProperty('starlight');
  expect(session.shuttleControl ?? {}).not.toHaveProperty('snn-press-shuttle');
  expect(session.shuttleDockings).toEqual([]);
});

it('#611 holds a boarding whose destroyed ship carries a craft with a forged custody record, and tells the facilitator', async () => {
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const dioneDeck = SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    shipDamage: { ...damage, dione: { damagedSystemIds: dioneDeck, destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    // A custody record naming a uid that never joined this session is not a
    // departure: it fails closed in every destruction path.
    shuttleControl: { ...(fields(sessionPath).shuttleControl as Fields), 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'ghost', holderUid: 'ghost', revision: 1,
    } },
  });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = structuredClone(fields(attackPath));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toEqual(held);
  expect(held).toMatchObject({ status: 'declared', currentStep: 'boarding' });
  expect(held.resolutionBlocker).toMatchObject({
    revision: held.revision, turn: 1, step: 'boarding',
    message: expect.stringMatching(/SNN Press Shuttle/),
    // #624: no Press Officer is seated, so a handoff is refused; the facilitator's reclaim is the remedy.
    remedy: expect.stringMatching(/Reclaim control/),
  });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: false });
});

// b2srvfix finding 2: a boarding hold must keep the damage the server drew.
// The hold's own write re-fires the trigger; drawing again there (or on an
// at-least-once redelivery) could hold on a destroying draw and then resolve
// on a surviving one.
it('keeps the drawn damage when the craft custody of a destroyed ship holds the boarding, and resolves with it after the fix', async () => {
  await commitSpecialFixture('commander-ruling');
  // AEGIS has one Armoured Hull card (recycled while another card remains) and
  // Storage left, so whether this attack destroys it depends on the dice.
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  const controlBefore = structuredClone(fields(sessionPath).shuttleControl as Fields);
  patch(sessionPath, {
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    // A custody record naming a uid that never joined this session fails closed.
    shuttleControl: { ...controlBefore, 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'ghost', holderUid: 'ghost', revision: 1,
    } },
  });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });
  // Destroying dice: Storage first, then the last Armoured Hull, then the catastrophe.
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = structuredClone(fields(attackPath));
  expect(held).toMatchObject({ status: 'declared', currentStep: 'boarding',
    resolutionBlocker: { step: 'boarding', message: expect.stringMatching(/SNN Press Shuttle/) } });

  // Surviving dice: always the recycled Armoured Hull. The re-run the hold
  // triggers must neither redraw nor resolve.
  entropy.randomInt.mockImplementation(() => 0);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toEqual(held);
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: false });

  // The facilitator fixes the custody; the attack resolves with the damage first drawn.
  const fixedControl = { ...(fields(sessionPath).shuttleControl as Fields) };
  delete fixedControl['snn-press-shuttle'];
  patch(sessionPath, { shuttleControl: fixedControl });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
});

// b2srvfix finding 6: the remedy for a custody hold is a Shuttle control
// transfer, which writes only the session document. The facilitator can make
// it while the hold stands, and the hold is re-checked then, not left until
// some later attack or player change.
it('finishes a custody-held boarding as soon as the facilitator reclaims the craft for its owner', async () => {
  await commitSpecialFixture('commander-ruling');
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: true,
    assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
  const group = fields(`${sessionPath}/fleetGroups/fleet-1`);
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'],
    memberUids: [...(group.memberUids as string[]), 'press-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'press-1': 'aegis' } });
  // AEGIS has one Armoured Hull card and Storage left; these dice destroy it.
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['executive-officer', 'press-officer'],
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    // The Press shuttle belongs to the Press Officer, but its custody names the Wolf Commander as owner.
    shuttleControl: { ...(fields(sessionPath).shuttleControl as Fields), 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'commander-1',
      holderUid: 'commander-1', revision: 2 } },
  });
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  // A Wolf attack runs in Team phase, when players cannot transfer craft: the
  // remedy names the one who can.
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
    remedy: expect.stringMatching(/facilitator uses Hand off control/) } });

  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-reclaim-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'reclaim', expectedRevision: 2 }, 'gm-1'));

  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
});

it('#603 keeps boarding open after the Ring repair consumed a boarding-support shuttle, and refuses a docked consumed one', async () => {
  const roles = ['executive-officer', 'shepherd-engineer'];
  const initial = initialShuttleDockingsForRoles(roles);
  expect(initial.map(({ shuttleId }) => shuttleId)).toContain('black-sheep');
  const consumed = { 'black-sheep': { code: 'N', groupId: 'fleet-1', coordinate: '0412', sourceId: 'ring-shuttle', cycle: 1 } };
  // The Ring commit removes the consumed shuttle's dock and keeps its earlier visits.
  patch(sessionPath, { activeRoleIds: roles, shuttleVisitLog: initialShuttleVisitsForDockings(initial),
    shuttleDockings: initial.filter(({ shuttleId }) => shuttleId !== 'black-sheep'), candidateCraftReservations: consumed });

  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    type: 'wolf-boarding-special-choice-view', choice: { kind: 'commander' } });

  patch(sessionPath, { shuttleDockings: initial });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('shows the facilitator a malformed carried-damage roster instead of an undamaged one (server review 15)', async () => {
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = structuredClone(testState.documents.get(statePath)!);
  delete state.combatRoster;
  // A Station repeat whose carried damage does not fit its targeting (one entry per ship is required).
  put(statePath, { ...state, pStationCarriedDamage: [99] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect((testState.documents.get(statePath)!.decisionSummary as Fields).boarding)
    .toEqual({ status: 'pending', reason: 'malformed-combat-roster', targets: [] });
});

it('ends the game as a Nebula success when Wolf finalization destroys the last open ship (follow-up review 1)', async () => {
  // As #596: one Wolf Fighter Wing targets Dione, everything else the AEGIS.
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const dioneDeck = SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  // The AEGIS reached New Eden by the Nebula this cycle (it stays in the declared ring) and
  // every other ship but the Dione was destroyed earlier, so the Dione is the last ship in play.
  const destroyed = { damagedSystemIds: [], destroyed: true };
  patch(sessionPath, {
    shipDamage: { ...damage, dione: { damagedSystemIds: dioneDeck, destroyed: false },
      icebreaker: destroyed, quellon: destroyed, shepherd: destroyed, 'refinery-124': destroyed },
    shipActionClosures: { aegis: { reason: 'reached-new-eden', via: 'nebula', cycle: 1 } },
  });
  // The rest of the fleet is fleet 2, on its fleet-group document as production stores it (srvfix3 finding 1).
  put(`${sessionPath}/fleetGroups/fleet-2`, { id: 'fleet-2',
    vesselIds: ['dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'], memberUids: [] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect((session.shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: true });
  const outcome = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'O', cycle: 1 };
  expect(session).toMatchObject({ phase: 'debrief', gameOutcome: outcome,
    debriefSnapshot: { source: 'candidate', result: 'success', candidate: { code: 'O' } },
    survivorOutcome: { survivingShipIds: ['aegis'],
      lostOrDestroyedShipIds: ['dione', 'icebreaker', 'quellon', 'refinery-124', 'shepherd'] } });
  expect(session.turnPhase).toBe('field-delete');
  const groups = (session.debriefSnapshot as { candidate: { groups: Array<{ groupId: string; losses: Array<{ shipId: string }> }> } }).candidate.groups;
  expect(groups.map(({ groupId }) => groupId).sort()).toEqual(['fleet-1', 'fleet-2']);
  expect(groups.find(({ groupId }) => groupId === 'fleet-1')).toMatchObject({
    requirements: [{ id: 'O-requirements', status: 'met' }],
    path: [{ action: 'nebula-jump', result: 'reached', shipId: 'aegis' }], losses: [] });
  expect((groups.find(({ groupId }) => groupId === 'fleet-2')?.losses ?? [])
    .map(({ shipId }) => shipId).sort()).toEqual(['dione', 'icebreaker', 'quellon', 'refinery-124', 'shepherd']);
});

// b2fix3 finding 1: the held draw is reused while the inputs the draw itself
// uses are unchanged. Ordinary Team-phase play during the hold (another
// ship's maintenance, a clock pause and resume) must not draw again; a change
// to a ring target's own damage or population still must.
async function holdOnDestroyingDraw(): Promise<void> {
  await commitSpecialFixture('commander-ruling');
  // AEGIS has one Armoured Hull card and Storage left; these dice destroy it.
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  const controlBefore = structuredClone(fields(sessionPath).shuttleControl as Fields);
  patch(sessionPath, {
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleControl: { ...controlBefore, 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'ghost', holderUid: 'ghost', revision: 1,
    } },
  });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
  expect(fields(attackPath).heldFinalization).toBeDefined();
}

async function fixCustodyWithSurvivingDice(): Promise<void> {
  // Surviving dice: a fresh draw would always recycle the Armoured Hull.
  entropy.randomInt.mockImplementation(() => 0);
  const fixedControl = { ...(fields(sessionPath).shuttleControl as Fields) };
  delete fixedControl['snn-press-shuttle'];
  patch(sessionPath, { shuttleControl: fixedControl });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
}

it('keeps the held destroying draw when another ship changes its own stores during the hold', async () => {
  await holdOnDestroyingDraw();
  // Maintenance is admitted during a Wolf attack. Stores are not a draw input
  // (every active ship is in this fixture's ring, so population would be).
  const resources = fields(sessionPath).shipResources as Record<string, Fields>;
  patch(sessionPath, { shipResources: { ...resources, dione: { fuel: 3 } } });
  await fixCustodyWithSurvivingDice();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
});

it('keeps the held destroying draw when a clock pause and resume moves the phase deadlines during the hold', async () => {
  await holdOnDestroyingDraw();
  // What resuming a paused turn leaves: both deadlines move by the pause.
  const phase = fields(sessionPath).turnPhase as Fields;
  patch(sessionPath, { turnPhase: { ...phase, teamPhaseEndsAt: '2026-10-03T12:12:00.000Z',
    openAirspaceEndsAt: '2026-10-03T12:22:00.000Z' } });
  await fixCustodyWithSurvivingDice();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
});

it('draws again when a ring target\'s own population changes during the hold', async () => {
  await holdOnDestroyingDraw();
  const survivors = fields(sessionPath).shipSurvivors as Record<string, number> | undefined;
  patch(sessionPath, { shipSurvivors: { ...(survivors ?? {}), aegis: 2000 } });
  await fixCustodyWithSurvivingDice();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: false });
});

it('draws again when a ring target\'s own damage changes during the hold', async () => {
  await holdOnDestroyingDraw();
  // AEGIS is repaired back to two Armoured Hull cards and Storage.
  const aegisLeft = new Set(['armoured-hull-i', 'armoured-hull-ii', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, { shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!
    .map(({ systemId }) => systemId).filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } } });
  await fixCustodyWithSurvivingDice();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: false });
});

// b2fix3 finding 2: the facilitator's Team-phase transfer during a custody
// hold is the hold's remedy, so it is admitted only for a craft aboard a ship
// the held draw destroys. Any other craft keeps the Coordination-only rule.
async function holdWithRealPressOfficer(withEndeavour = false): Promise<void> {
  await commitSpecialFixture('commander-ruling');
  // Optionally the Shepherd Scientist's Endeavour, a park-only craft with no
  // boarding role, docked at Shepherd, which this attack does not destroy.
  if (withEndeavour) put(`${sessionPath}/players/sci-1`, { uid: 'sci-1', role: 'player', connected: true,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1' });
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: true,
    assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
  const group = fields(`${sessionPath}/fleetGroups/fleet-1`);
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'],
    memberUids: [...(group.memberUids as string[]), 'press-1', ...(withEndeavour ? ['sci-1'] : [])],
    memberShipIds: { ...(group.memberShipIds as Fields), 'press-1': 'aegis',
      ...(withEndeavour ? { 'sci-1': 'dione' } : {}) } });
  // AEGIS has one Armoured Hull card and Storage left; these dice destroy it.
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['executive-officer', 'press-officer', ...(withEndeavour ? ['shepherd-scientist'] : [])],
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      ...(withEndeavour ? [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: '2026-10-03T12:00:00.000Z' }] : []),
    ],
    // The Press shuttle belongs to the Press Officer, but its custody names the Wolf Commander as owner.
    shuttleControl: { ...(fields(sessionPath).shuttleControl as Fields), 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'commander-1',
      holderUid: 'commander-1', revision: 2 } },
  });
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
}

it('refuses the facilitator a Team-phase handoff of a craft that is not aboard a ship the held draw destroys', async () => {
  await holdWithRealPressOfficer(true);
  const attackBefore = structuredClone(fields(attackPath));
  const controlBefore = structuredClone(fields(sessionPath).shuttleControl);
  const dockingsBefore = structuredClone(fields(sessionPath).shuttleDockings);
  await expect(transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-endeavour',
    instanceId: 'gm-instance', shuttleId: 'endeavour', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 0 }, 'gm-1')))
    .rejects.toThrow(/only available during Coordination Phase/);
  expect(fields(sessionPath).shuttleControl).toEqual(controlBefore);
  expect(fields(sessionPath).shuttleDockings).toEqual(dockingsBefore);
  expect(fields(attackPath)).toEqual(attackBefore);
});

it('lets the facilitator clear the hold by handing the held craft to its printed owner', async () => {
  await holdWithRealPressOfficer();
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 2 }, 'gm-1'));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
});

// #624: with no Press Officer seated, the Press shuttle has no printed owner to
// hand it back to, so neither a reclaim nor a handoff could fix a custody record
// naming someone else. The facilitator's Reclaim control now leaves it unheld,
// as a craft with an unseated owner starts, which clears the hold.
it('lets the facilitator clear a hold on a craft whose printed owner is unseated by reclaiming it', async () => {
  await commitSpecialFixture('commander-ruling');
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['executive-officer', 'press-officer'],
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    // No Press Officer is seated; the Press shuttle custody names the Wolf Commander.
    shuttleControl: { ...(fields(sessionPath).shuttleControl as Fields), 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'commander-1',
      holderUid: 'commander-1', revision: 2 } },
  });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
  const blocker = fields(attackPath).resolutionBlocker as Fields;
  expect(`${String(blocker.message)} ${String(blocker.remedy)}`).toMatch(/Reclaim control/);
  entropy.randomInt.mockReset().mockReturnValue(0);

  await expect(transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-reclaim-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'reclaim', expectedRevision: 2 }, 'gm-1')))
    .resolves.toMatchObject({ status: 'committed', action: 'reclaim' });
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
  // Unheld, the Press shuttle parks on Dione, the living ship of AEGIS's fleet group.
  expect(fields(sessionPath).shuttleControl as Fields).not.toHaveProperty('snn-press-shuttle');
  expect((fields(sessionPath).shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'snn-press-shuttle'))
    .toMatchObject({ shipId: 'dione' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// b2fix3 finding 4: Shuttle control hides Reclaim control while the holder is
// the stored owner, and in Team phase only the facilitator may transfer, so
// the hold names the facilitator's Hand off control and whom it may reach.
it('tells the facilitator to clear a custody hold with Hand off control, never an owner reclaim', async () => {
  await holdWithRealPressOfficer();
  const blocker = fields(attackPath).resolutionBlocker as Fields;
  expect(blocker.message).toMatch(/facilitator use Hand off control in Shuttle control/);
  // b2fix4 finding 1: name exactly whom the handoff may reach. b2fix5 R1: during the
  // hold the handoff changes custody only, so the texts say the craft stays where it is.
  expect(blocker.message).toMatch(/give it to a connected player in its printed owner's fleet group\. The craft stays docked where it is\./);
  expect(blocker.remedy).toMatch(/facilitator uses Hand off control to give it to a connected player in its printed owner's fleet group, which is allowed while this hold stands\. The craft stays docked where it is/);
  expect(`${String(blocker.message)} ${String(blocker.remedy)}`).not.toMatch(/docks at that player's ship/);
  expect(`${String(blocker.message)} ${String(blocker.remedy)}`).not.toMatch(/reclaim/i);
});

// b2fix4 finding 1: a handoff that moves a craft to the holder's ship must
// write the matching departed and docked visits. Without them every boarding
// read refused the craft's location, so a held attack could never finish.
function storeVisitLogForCurrentDockings(): void {
  patch(sessionPath, { shuttleVisitLog: initialShuttleVisitsForDockings(
    fields(sessionPath).shuttleDockings as Parameters<typeof initialShuttleVisitsForDockings>[0]) });
}
function visitsOf(shuttleId: string): string[][] {
  return (fields(sessionPath).shuttleVisitLog as Fields[])
    .filter((visit) => visit.shuttleId === shuttleId).map(({ action, shipId }) => [String(action), String(shipId)]);
}

// b2fix5 R1: a remedy handoff during the hold changes custody only. Moving the
// craft would change the boarding inputs the held draw was made with.
it('keeps a support craft docked on the held ship when the facilitator hands it off, and finishes the attack', async () => {
  await holdWithRealPressOfficer(true);
  storeVisitLogForCurrentDockings();
  // The Pallas is aboard AEGIS, which the held draw destroys, so this remedy
  // handoff is admitted; the Pallas stays docked at AEGIS.
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-pallas',
    instanceId: 'gm-instance', shuttleId: 'pallas', action: 'handoff', targetUid: 'sci-1',
    expectedRevision: 0 }, 'gm-1'));
  expect((fields(sessionPath).shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'pallas'))
    .toMatchObject({ shipId: 'aegis' });
  expect(visitsOf('pallas')).toEqual([['docked', 'aegis']]);
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1')))
    .resolves.toMatchObject({ sessionId: 's1' });
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 2 }, 'gm-1'));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
});

it('lets the new holder relocate a support craft at boarding after an ordinary Coordination-phase handoff', async () => {
  completeBoardingFixture();
  put(`${sessionPath}/players/sci-1`, { uid: 'sci-1', role: 'player', connected: true,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1' });
  const group = fields(`${sessionPath}/fleetGroups/fleet-1`);
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione', 'shepherd'],
    memberUids: [...(group.memberUids as string[]), 'sci-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'sci-1': 'shepherd' } });
  patch(sessionPath, { activeRoleIds: ['executive-officer', 'shepherd-scientist'],
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'SESSION START' },
    ] });
  storeVisitLogForCurrentDockings();
  // Coordination Phase of the same cycle, before the attack: the Executive
  // Officer hands the Pallas to the Shepherd Scientist.
  const attack = structuredClone(fields(attackPath));
  const teamPhase = structuredClone(fields(sessionPath).turnPhase as Fields);
  testState.documents.delete(attackPath);
  patch(sessionPath, { turnPhase: { turn: 1, airspace: { state: 'lifted', tickerActive: true, pressAccess: true } } });
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'xo-handoff-pallas',
    shuttleId: 'pallas', action: 'handoff', targetUid: 'sci-1', expectedRevision: 0 }, 'xo-1'));
  expect(visitsOf('pallas')).toEqual([['docked', 'aegis'], ['departed', 'aegis'], ['docked', 'shepherd']]);
  // Team Phase: the Wolf attack reaches boarding.
  patch(sessionPath, { turnPhase: teamPhase });
  put(attackPath, attack);
  await special('commander-1', { kind: 'commander', targetShipId: null }, 'coordination-no-commander');
  const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'sci-1'));
  expect(view).toMatchObject({ type: 'wolf-boarding-special-choice-view',
    choice: { kind: 'relocation', craftId: 'pallas', currentHostId: 'shepherd', controlRevision: 1 } });
  const moved = await special('sci-1', { kind: 'relocation', craftId: 'pallas', targetShipId: 'dione',
    expectedControlRevision: 1 }, 'coordination-pallas-relocation');
  expect(moved.result).toMatchObject({ status: 'committed', choiceKind: 'relocation' });
  expect(visitsOf('pallas')).toEqual([['docked', 'aegis'], ['departed', 'aegis'], ['docked', 'shepherd'],
    ['departed', 'shepherd'], ['docked', 'dione']]);
});

// b2fix4 finding 7: only the destruction paths outside a Wolf attack name the
// Coordination Phase; a custody hold admits the facilitator's handoff now.
it('does not send the facilitator to the Coordination Phase to clear a Wolf custody hold', async () => {
  await holdWithRealPressOfficer();
  const blocker = fields(attackPath).resolutionBlocker as Fields;
  expect(`${String(blocker.message)} ${String(blocker.remedy)}`).not.toMatch(/Coordination Phase/);
  expect(blocker.message).toMatch(/Have the facilitator use Hand off control in Shuttle control/);
});

// b2fix5 R1 (the reviewer's probe): with no Pallas reroll committed, the
// boarding inputs read the Pallas from its live dock. A remedy handoff that
// moved it would change the held draw's inputs and draw again.
async function holdWithUnpinnedPallas(): Promise<void> {
  completeBoardingFixture();
  for (const [uid, roleId] of [['press-1', 'press-officer'], ['sci-1', 'shepherd-scientist']] as const) {
    put(`${sessionPath}/players/${uid}`, { uid, role: 'player', connected: true,
      assignedRoleId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1' });
  }
  const group = fields(`${sessionPath}/fleetGroups/fleet-1`);
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione', 'shepherd'],
    memberUids: [...(group.memberUids as string[]), 'press-1', 'sci-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'press-1': 'aegis', 'sci-1': 'shepherd' } });
  // AEGIS has one Armoured Hull card and Storage left; these dice destroy it.
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['executive-officer', 'press-officer', 'shepherd-scientist'],
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    // The Press shuttle belongs to the Press Officer, but its custody names the Wolf Commander as owner.
    shuttleControl: { ...(fields(sessionPath).shuttleControl as Fields), 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'commander-1',
      holderUid: 'commander-1', revision: 2 } },
  });
  storeVisitLogForCurrentDockings();
  // The Pallas stays put and AEGIS commits 0 defence teams, so no reroll pins the Pallas.
  await skipCommanderAndRelocation();
  await crewDefence(0);
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
  expect(fields(attackPath).heldFinalization).toBeDefined();
  put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
  put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  // From here a fresh draw would always recycle the Armoured Hull and AEGIS would survive.
  entropy.randomInt.mockReset().mockReturnValue(0);
}

it('finishes on the held draw after the facilitator hands an unpinned Pallas to a player on another ship', async () => {
  await holdWithUnpinnedPallas();
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-pallas',
    instanceId: 'gm-instance', shuttleId: 'pallas', action: 'handoff', targetUid: 'sci-1',
    expectedRevision: 0 }, 'gm-1'));
  // Custody changes; the Pallas stays docked at AEGIS and no visit is written.
  expect((fields(sessionPath).shuttleControl as Record<string, Fields>).pallas).toMatchObject({ holderUid: 'sci-1' });
  expect((fields(sessionPath).shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'pallas'))
    .toMatchObject({ shipId: 'aegis' });
  expect(visitsOf('pallas')).toEqual([['docked', 'aegis']]);
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });

  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 2 }, 'gm-1'));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// b2fix5 R2: the broken craft is itself a boarding-support craft. Its ghost
// holder leaves the Pallas out of support, so boarding completes and the draw
// is held. Handing it to the Press Officer aboard AEGIS gives it a real holder,
// which must not re-open boarding (a Pallas relocation) or change the draw.
async function holdWithGhostHeldPallas(alsoBreakPress = false): Promise<void> {
  completeBoardingFixture();
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: true,
    assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
  const group = fields(`${sessionPath}/fleetGroups/fleet-1`);
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'],
    memberUids: [...(group.memberUids as string[]), 'press-1'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'press-1': 'aegis' } });
  const aegisLeft = new Set(['armoured-hull-i', 'storage']);
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    activeRoleIds: ['executive-officer', 'press-officer'],
    shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleControl: {
      pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo-1',
        holderUid: 'ghost', revision: 3 },
      ...(alsoBreakPress ? { 'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
        ownerUid: 'commander-1', holderUid: 'commander-1', revision: 2 } } : {}),
    },
  });
  storeVisitLogForCurrentDockings();
  await special('commander-1', { kind: 'commander', targetShipId: null }, 'ghost-no-commander');
  // The ghost-held Pallas is no boarding support, so no relocation is offered.
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1')))
    .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable' });
  await crewDefence(0);
  entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
  expect(fields(attackPath).heldFinalization).toBeDefined();
  put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
  put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  // From here a fresh draw would always recycle the Armoured Hull and AEGIS would survive.
  entropy.randomInt.mockReset().mockReturnValue(0);
}

it('finishes on the held draw when the remedy gives a ghost-held support craft a real holder', async () => {
  await holdWithGhostHeldPallas();
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-ghost-pallas',
    instanceId: 'gm-instance', shuttleId: 'pallas', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 3 }, 'gm-1'));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
  expect(fields(attackPath).boardingRelocationChoices ?? {}).not.toHaveProperty('pallas');
  expect(visitsOf('pallas')).toEqual([['docked', 'aegis']]);
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

it('offers no boarding choice while the hold stands after a remedy gives a support craft a real holder', async () => {
  await holdWithGhostHeldPallas(true);
  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-ghost-pallas',
    instanceId: 'gm-instance', shuttleId: 'pallas', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 3 }, 'gm-1'));
  // The Press shuttle custody is still broken, so the hold stands.
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
  await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'press-1')))
    .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable' });
  await expect(special('press-1', { kind: 'relocation', craftId: 'pallas', targetShipId: 'dione',
    expectedControlRevision: 4 }, 'press-pallas-relocation')).rejects.toBeDefined();
  expect((fields(sessionPath).shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'pallas'))
    .toMatchObject({ shipId: 'aegis' });

  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'handoff', targetUid: 'press-1',
    expectedRevision: 2 }, 'gm-1'));
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  expect((fields(sessionPath).shipDamage as Record<string, Fields>).aegis).toMatchObject({ destroyed: true });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// #624: a malformed shuttle manifest, custody or retained record stopped the
// boarding read before any hold was recorded, so the attack sat declared and
// the facilitator saw nothing. Each such stall now records a visible hold with
// its cause and remedy.
describe('#624 a boarding stalled on a malformed craft record shows the facilitator a hold', () => {
  const malformed: ReadonlyArray<readonly [string, () => void]> = [
    ['a duplicated docking row', () => patch(sessionPath, { shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'pallas', shipId: 'dione', dockedAt: 'SESSION START' },
    ] })],
    ['a docking row with no docking time', () => patch(sessionPath, { shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '' },
    ] })],
    ['a malformed retained-craft record', () => patch(sessionPath, { retainedShuttles: { pallas: 'lost' } })],
    ['a malformed custody record', () => patch(sessionPath, { shuttleControl: { pallas: { holderUid: 7 } } })],
  ];
  it.each(malformed)('records the hold for %s', async (_label, corrupt) => {
    completeBoardingFixture();
    corrupt();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const attack = fields(attackPath);
    expect(attack).toMatchObject({ status: 'declared', currentStep: 'boarding',
      resolutionBlocker: { step: 'boarding', revision: attack.revision,
        message: expect.stringMatching(/\S/), remedy: expect.stringMatching(/\S/) } });
  });
});

// #624 (absorbing #633): a boarding-support craft whose custody names the
// wrong printed owner stalled boarding silently, and the facilitator's
// Team-phase remedy was refused. It now records a visible custody hold, which
// admits the facilitator's handoff; boarding then carries on. (Shuttle control
// offers Reclaim control only while the holder differs from the stored owner,
// which here are the same wrong player, so the remedy is Hand off control.)
it('#624 holds on a support craft whose custody names the wrong printed owner, and the facilitator handoff clears it', async () => {
  completeBoardingFixture();
  patch(sessionPath, {
    shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' }],
    shuttleControl: { pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer',
      ownerUid: 'commander-1', holderUid: 'commander-1', revision: 3 } },
  });
  storeVisitLogForCurrentDockings();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
    message: expect.stringMatching(/Pallas/), remedy: expect.stringMatching(/Hand off control/) } });

  put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
  put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  await expect(transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-handoff-pallas-owner',
    instanceId: 'gm-instance', shuttleId: 'pallas', action: 'handoff', targetUid: 'xo-1', expectedRevision: 3 }, 'gm-1')))
    .resolves.toMatchObject({ status: 'committed', holderUid: 'xo-1', ownerUid: 'xo-1' });
  // The craft stays where it is, and boarding offers its choices again.
  expect((fields(sessionPath).shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'pallas'))
    .toMatchObject({ shipId: 'aegis' });
  const attack = fields(attackPath);
  expect(attack.status).toBe('declared');
  expect((attack.resolutionBlocker as Fields | undefined)?.revision).not.toBe(attack.revision);
  await skipCommanderAndRelocation();
});

// #596 (596-A3, review N3; release 0.5.97 lane boarding-lapse): a player whose seat the presence
// sweep opened after the 45 s lease lapsed never stalls a Wolf boarding. The special boarding abilities
// are optional in the printed rules and none covers an absent player, so the lapsed player's choice is
// recorded as not taken, nobody takes it for them, and their return cannot reopen it. Defence is the
// ship's Security Teams defending, so a crew that all lapsed defends with every available team
// (review S2, provisional pending the owner's ruling).
describe('#596 boarding choices of a player whose seat the server opened', () => {
  function lapse(uid: string, seatId?: string) {
    patch(`${sessionPath}/players/${uid}`, { connected: false });
    if (seatId) testState.documents.set(`${sessionPath}/seats/${seatId}`,
      { roleId: seatId, status: 'open', holderUid: null, claimedAt: null });
  }
  function seatAegisCrew() {
    put(`${sessionPath}/players/crew-1`, { uid: 'crew-1', role: 'player', connected: true,
      assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
    const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
    patch(groupPath, { memberUids: [...fields(groupPath).memberUids as string[], 'crew-1'],
      memberShipIds: { ...fields(groupPath).memberShipIds as Fields, 'crew-1': 'aegis' } });
  }

  it('goes on past the fuelled Pallas relocation of an EO whose seat the server opened, and the EO cannot reopen it', async () => {
    completeBoardingFixture();
    seatAegisCrew();
    await special('commander-1', { kind: 'commander', targetShipId: null }, 'review-no-commander');
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ boardingRelocationChoices: { pallas: {
      target: null, status: 'unavailable', reason: 'holder-lapsed', actorUid: 'server', lapsedUid: 'xo-1',
      hostBefore: 'aegis', hostAfter: 'aegis' } } });
    expect((fields(sessionPath).shuttleDockings as Fields[] | undefined ?? [])
      .find(({ shuttleId }) => shuttleId === 'pallas')?.shipId ?? 'aegis').toBe('aegis');
    // The current crew now chooses the defence; the EO's return does not reopen the relocation.
    await expect(commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'crew-defence-after-lapse',
      expectedTurn: 1, expectedRevision: fields(attackPath).revision, targetShipId: 'aegis', securityTeams: 2 }, 'crew-1')))
      .resolves.toMatchObject({ status: 'committed' });
    patch(`${sessionPath}/players/xo-1`, { connected: true });
    testState.documents.set(`${sessionPath}/seats/executive-officer`,
      { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
    await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1')))
      .resolves.not.toMatchObject({ choice: { kind: 'relocation' } });
  });

  it('records no Commander-led boarding for a Wolf Commander the server marked disconnected, and their return cannot reopen it', async () => {
    completeBoardingFixture();
    lapse('commander-1');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ boardingCommanderChoice: { targetShipId: null, status: 'unavailable',
      reason: 'commander-lapsed', actorUid: 'server', actorRoleId: 'wolf-commander', lapsedUid: 'commander-1' } });
    await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1')))
      .resolves.toMatchObject({ choice: { kind: 'relocation' } });
    patch(`${sessionPath}/players/commander-1`, { connected: true });
    await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'commander-1')))
      .resolves.toMatchObject({ type: 'wolf-boarding-special-choice-unavailable' });
  });

  it('records the Rosal Militia Leader dice unused for a leader the server marked disconnected, and locks the defence', async () => {
    completeBoardingFixture();
    seatMilitia();
    await skipCommanderAndRelocation();
    await crewDefence(0);
    lapse('militia-1');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ boardingMilitiaChoices: { aegis: { targetShipId: 'aegis',
      militiaDoubleTeams: false, militiaFrontLineDice: 0, status: 'unavailable', reason: 'militia-leader-lapsed',
      actorUid: 'server', lapsedUid: 'militia-1' } } });
    expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
    patch(`${sessionPath}/players/militia-1`, { connected: true });
    await expect(getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'militia-1')))
      .resolves.not.toMatchObject({ choice: { kind: 'militia' } });
  });

  // #596 review S2 (provisional, pending the owner's ruling on #596): the sources frame defence as the
  // boarded ship's Security Teams defending it, and defending with fewer is the crew's choice. They say
  // nothing about an absent crew, so we reason that a crew that all lapsed made no such choice and the
  // ship defends with every available team rather than none.
  it('defends with every available Security Team when every crew member of the boarded ship had their seat opened by the server', async () => {
    completeBoardingFixture();
    await skipCommanderAndRelocation();
    // #596 re-check RC-N3: the inventory change advances AEGIS's vessel revision, as a crew commit does (#623).
    const revisionBefore = Number((fields(sessionPath).vesselActionRevisions as Fields | undefined)?.aegis ?? 0);
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(Number((fields(sessionPath).vesselActionRevisions as Fields | undefined)?.aegis))
      .toBeGreaterThan(revisionBefore);
    expect(fields(attackPath)).toMatchObject({ boardingDefenceChoices: { aegis: {
      type: 'wolf-boarding-defence-choice', status: 'defaulted', reason: 'crew-lapsed', targetShipId: 'aegis',
      securityTeams: 4, availableBefore: 4, actorUid: 'server', actorRoleId: 'server', lapsedUids: ['xo-1'],
      requestId: 'wolf-boarding-defence-crew-lapsed-aegis-1' } } });
    expect(fields(`${attackPath}/audit/wolf-boarding-defence-crew-lapsed-aegis-1`)).toMatchObject({
      type: 'wolf-boarding-defence-defaulted', reason: 'crew-lapsed', targetShipId: 'aegis', securityTeams: 4,
      availableBefore: 4, availableAfter: 0, actorUid: 'server', lapsedUids: ['xo-1'] });
    // The teams leave the ship's inventory as a crew commit does, and boarding goes on with them.
    expect((fields(sessionPath).shipResources as Fields).aegis).toMatchObject({ securityTeams: 0 });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
    expect((fields(attackPath).boardingLockedDefence as Fields[])[0]).toMatchObject({ target: 'aegis' });
  });

  // #596 review S3: the table reads every boarding choice lost to a lapse, in the attack results that the
  // member attack view and the GM console show, as soon as it is recorded and in the resolved attack.
  const lapseLines = (path: string, key: 'memberResults' | 'results' | 'lapseResults' = 'memberResults') =>
    ((fields(path)[key] ?? []) as Fields[]).filter(({ sourceId }) => String(sourceId).startsWith('boarding-lapse-'))
      .map(({ sourceId, targetId, effect }) => ({ sourceId, targetId, effect }));
  const aegisLine = { sourceId: 'boarding-lapse-aegis-reroll', targetId: 'aegis',
    effect: 'AEGIS boarding reroll unavailable; the Executive Officer lost their fleet link before choosing it' };
  const pallasLine = { sourceId: 'boarding-lapse-pallas-reroll', targetId: 'aegis',
    effect: 'Pallas boarding reroll unavailable; its holder lost their fleet link before choosing it' };

  it('tells the table that the AEGIS and Pallas rerolls were lost to a lapse when boarding resolves in the same run', async () => {
    completeBoardingFixture();
    await skipCommanderAndRelocation();
    await crewDefence(2);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(lapseLines(attackPath)).toEqual([aegisLine, pallasLine]);
    expect(lapseLines(`${sessionPath}/wolfAttackAudience/current`, 'results')).toEqual([aegisLine, pallasLine]);
  });

  it('tells the table about the lost rerolls while boarding still waits, and once in the resolved attack', async () => {
    completeBoardingFixture();
    patch(sessionPath, { shipResources: { aegis: { securityTeams: 22 } } });
    await special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'review-commander');
    await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
      expectedControlRevision: 0 }, 'review-no-relocation');
    await crewDefence(22);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ status: 'declared', boardingCommanderRulingRequiredTarget: 'aegis' });
    expect(lapseLines(attackPath)).toEqual([aegisLine, pallasLine]);
    put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
    put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
    await special('gm-1', { kind: 'commander-ruling', targetShipId: 'aegis', rulingText: 'Explicit current ruling.' },
      'review-commander-ruling', 'gm-instance');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(lapseLines(attackPath)).toEqual([aegisLine, pallasLine]);
  });

  it('tells the table that the Commander, the Pallas relocation, the Militia Leader and the crew defence were lost to lapses', async () => {
    completeBoardingFixture();
    seatMilitia();
    lapse('commander-1');
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(lapseLines(attackPath)).toEqual([
      { sourceId: 'boarding-lapse-commander', targetId: null,
        effect: 'Wolf Commander did not lead the boarding; the Commander lost their fleet link before choosing' },
      { sourceId: 'boarding-lapse-pallas-relocation', targetId: 'aegis',
        effect: 'Pallas stayed docked; its holder lost their fleet link before choosing a relocation' },
    ]);
    // The Militia Leader aboard still defends for the ship, then lapses before using their own dice.
    await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'militia-crew-defence',
      expectedTurn: 1, expectedRevision: fields(attackPath).revision, targetShipId: 'aegis', securityTeams: 0 }, 'militia-1'));
    lapse('militia-1');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(lapseLines(attackPath).at(-1)).toEqual({ sourceId: 'boarding-lapse-militia', targetId: 'aegis',
      effect: 'Rosal Militia Leader dice unused; the Militia Leader lost their fleet link before choosing them' });
  });

  it('names no target for a Commander lead that never happened, and every member reads the line', async () => {
    completeBoardingFixture();
    lapse('commander-1');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const line = { sourceId: 'boarding-lapse-commander', targetId: null,
      effect: 'Wolf Commander did not lead the boarding; the Commander lost their fleet link before choosing' };
    expect(lapseLines(attackPath)).toEqual([line]);
    // The attack is still declared, so the member projection comes from its own trigger.
    await syncWolfAttackAudienceProjection.run(firestoreEvent({ sessionId: 's1' }));
    expect(lapseLines(`${sessionPath}/wolfAttackAudience/current`, 'lapseResults')).toEqual([line]);
  });

  it('tells the table that every available Security Team defended a ship whose crew all lost their fleet link', async () => {
    completeBoardingFixture();
    await skipCommanderAndRelocation();
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(lapseLines(attackPath)).toEqual([{ sourceId: 'boarding-lapse-defence', targetId: 'aegis',
      effect: 'All 4 available Security Teams defended; the crew aboard lost their fleet link before choosing' }]);
  });

  // #596 review S1: the seat rule covers every core role holder, not only the Battle Sheet operator.
  // Characterizations of the widened rule, not test-first.
  it('drops a crew member who never operated the Battle Sheet once the server opened their seat (#596 review S1)', async () => {
    completeBoardingFixture();
    seatAegisCrew();
    await skipCommanderAndRelocation();
    lapse('crew-1', 'wing-commander');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ decisionSummary: { boarding: { status: 'pending',
      targets: [{ targetShipId: 'aegis', status: 'pending', actors: [{ uid: 'xo-1' }] }] } } });
    // With the operator's seat opened too, nobody aboard is current and the ship's teams defend.
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const defence = (fields(attackPath).boardingDefenceChoices as Record<string, Fields>).aegis!;
    expect(defence).toMatchObject({ status: 'defaulted', reason: 'crew-lapsed' });
    expect([...defence.lapsedUids as string[]].sort()).toEqual(['crew-1', 'xo-1']);
  });
  it('counts a crew member lapsed once another player claimed their opened seat, and not while they hold it (#596 review S1)', async () => {
    completeBoardingFixture();
    seatAegisCrew();
    await skipCommanderAndRelocation();
    patch(`${sessionPath}/players/crew-1`, { connected: false });
    testState.documents.set(`${sessionPath}/seats/wing-commander`,
      { roleId: 'wing-commander', status: 'claimed', holderUid: 'crew-1' });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ decisionSummary: { boarding: { targets: [{
      actors: [{ uid: 'xo-1' }, { uid: 'crew-1', connected: false }] }] } } });
    testState.documents.set(`${sessionPath}/seats/wing-commander`,
      { roleId: 'wing-commander', status: 'claimed', holderUid: 'crew-2' });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ decisionSummary: { boarding: { targets: [{
      actors: [{ uid: 'xo-1' }] }] } } });
  });
  it('skips the fuelled Chepu relocation of a Colonel whose seat the server opened (#596 review S1)', async () => {
    await colonelChepuRelocationFixture();
    lapse('colonel-1', 'refinery-124-pdf-colonel');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ boardingRelocationChoices: { chepu: { target: null,
      status: 'unavailable', reason: 'holder-lapsed', actorUid: 'server', lapsedUid: 'colonel-1',
      hostBefore: 'refinery-124', hostAfter: 'refinery-124' } } });
  });

  // #596 review N1: R2 for a replacement-role holder. A Commander whose lease lapsed keeps the choice
  // until the presence sweep marks them disconnected. A characterization, not test-first.
  it('keeps the Commander lead open for a Wolf Commander whose lease lapsed until the sweep marks them disconnected (#596 review N1)', async () => {
    completeBoardingFixture();
    patch(`${sessionPath}/players/commander-1`, { lastSeenAt: new Date(Date.now() - 600_000) });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath).boardingCommanderChoice).toBeUndefined();
    expect(lapseLines(attackPath)).toEqual([]);
  });

  // #596 review N4: when boarding resolves in the run that finds the lapse, the resolved attack keeps
  // its results and only the audit records the lost rerolls. A characterization, not test-first.
  it('writes only audits for rerolls lost in the run that resolves boarding, and keeps the resolved results (#596 review N4)', async () => {
    completeBoardingFixture();
    await skipCommanderAndRelocation();
    await crewDefence(2);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const attack = fields(attackPath);
    expect(attack).toMatchObject({ status: 'resolved' });
    expect((attack.boardingRerollChoices as Fields | undefined)?.aegis).toBeUndefined();
    expect((attack.boardingRerollChoices as Fields | undefined)?.pallas).toBeUndefined();
    expect(fields(`${attackPath}/audit/wolf-boarding-reroll-unavailable-aegis-1`)).toMatchObject({
      type: 'wolf-boarding-reroll-unavailable', reason: 'no-current-executive-officer', lapsedUid: 'xo-1' });
    const boardingResults = (attack.memberResults as Fields[]).filter(({ range, sourceId }) =>
      range === 'boarding' && !String(sourceId).startsWith('boarding-lapse-'));
    expect(boardingResults.length).toBeGreaterThan(0);
  });

  it('names only the current crew in the GM summary while one crew member aboard had their seat opened', async () => {
    completeBoardingFixture();
    seatAegisCrew();
    await skipCommanderAndRelocation();
    lapse('xo-1', 'executive-officer');
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ decisionSummary: { boarding: { status: 'pending',
      targets: [{ targetShipId: 'aegis', status: 'pending', actors: [{ uid: 'crew-1', connected: true }] }] } } });
  });

  // Firestore refuses a transaction read after a write. The lapse reads (each lapsed player's seat) come
  // first, and the skip records come after the defence step's own write. A characterization, not test-first.
  it('reads every lapsed seat before any write when it records skipped choices and a crew-less defence in one run', async () => {
    completeBoardingFixture();
    lapse('commander-1');
    lapse('xo-1', 'executive-officer');
    testState.get.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ boardingCommanderChoice: { status: 'unavailable' },
      boardingRelocationChoices: { pallas: { status: 'unavailable' } },
      boardingDefenceChoices: { aegis: { reason: 'crew-lapsed' } } });
    expect(testState.get.mock.calls.map(([target]) => (target as { path: string }).path))
      .toContain(`${sessionPath}/seats/executive-officer`);
    const lastRead = Math.max(...testState.get.mock.invocationCallOrder);
    const firstWrite = Math.min(...[testState.set, testState.update, testState.remove]
      .flatMap((write) => write.mock.invocationCallOrder));
    expect(lastRead).toBeLessThan(firstWrite);
  });
});

// #645 (0.5.99, 645-WC-A1 reading (c)): when the Wolf agent the Cult leader's card names dies at the front line as
// the Rosal Militia Leader, they await a re-role and hold no role, so the card's role becomes null in the same
// transaction (the leader then reads the name alone). The card keeps its revision; the attack, its audit and the
// facilitator record learn nothing about the card.
describe('the Wolf Cult card follows an agent killed in a boarding', () => {
  const cardPath = `${sessionPath}/wolfCultIntelligence/cult-holder`;
  const currentPath = `${sessionPath}/wolfCultIntelligence/current`;
  function seedCultCard(agentUid: string, agentRoleId: string | null) {
    put(currentPath, { type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'cult-holder',
      visibleToUids: ['gm-1'], revision: 3, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid,
      codeWord: 'NIGHTFALL', label: 'WOLF INTEL' });
    put(cardPath, { type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'cult-holder',
      visibleToUids: ['cult-holder'], revision: 3, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid,
      agentDisplayName: 'Bea', agentRoleId, codeWord: 'NIGHTFALL', label: 'WOLF INTEL' });
  }
  const cardWrites = () => [...testState.set.mock.calls, ...testState.update.mock.calls, ...testState.remove.mock.calls]
    .filter(([ref]) => String((ref as { path: string }).path).startsWith(`${sessionPath}/wolfCultIntelligence/`));
  const clearCalls = () => {
    testState.get.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
    testState.runTransaction.mockClear();
  };
  // Each transaction of the run reads everything before its first write.
  function expectEachTransactionReadsBeforeWriting() {
    const starts = [...testState.runTransaction.mock.invocationCallOrder, Number.POSITIVE_INFINITY];
    const writes = [testState.set, testState.update, testState.remove].flatMap((write) => write.mock.invocationCallOrder);
    expect(writes.length).toBeGreaterThan(0);
    for (const [index, start] of starts.slice(0, -1).entries()) {
      const end = starts[index + 1]!;
      const reads = testState.get.mock.invocationCallOrder.filter((order) => order > start && order < end);
      const inside = writes.filter((order) => order > start && order < end);
      if (reads.length > 0 && inside.length > 0) expect(Math.max(...reads)).toBeLessThan(Math.min(...inside));
    }
  }

  it('clears the card\'s role when the named Wolf agent dies at the front line, reading before writing', async () => {
    await militiaDeathFixture();
    seedCultCard('militia-1', 'rosal-militia-leader');
    const card = structuredClone(fields(cardPath));
    const facilitatorRecord = structuredClone(fields(currentPath));
    clearCalls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ militiaLeaderKilled: true }] } });
    expect(fields(`${sessionPath}/players/militia-1`)).toMatchObject({ replacementStatus: 'awaiting-re-role' });
    expect(fields(cardPath)).toEqual({ ...card, agentRoleId: null });
    expect(fields(currentPath)).toEqual(facilitatorRecord);
    expect(cardWrites()).toEqual([[expect.objectContaining({ path: cardPath }), { agentRoleId: null }]]);
    expectEachTransactionReadsBeforeWriting();
    const others = JSON.stringify([...testState.set.mock.calls, ...testState.update.mock.calls]
      .filter(([ref]) => (ref as { path: string }).path !== cardPath));
    for (const secret of ['cult-holder', 'NIGHTFALL', 'agentRoleId', 'agentDisplayName', 'wolfCult', '4454']) {
      expect(others).not.toContain(secret);
    }
  });

  it('leaves a card that names someone else untouched by a front-line death', async () => {
    await militiaDeathFixture();
    seedCultCard('xo-1', 'executive-officer');
    const card = structuredClone(fields(cardPath));
    clearCalls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ militiaLeaderKilled: true }] } });
    expect(fields(cardPath)).toEqual(card);
    expect(cardWrites()).toEqual([]);
  });

  // Review 645 (0.5.99) S1: a front-line death resolved after the agent took another character revokes nothing,
  // so the card keeps that character.
  it('keeps the card when the dead Militia Leader already holds another character', async () => {
    await militiaDeathFixture();
    patch(`${sessionPath}/players/militia-1`, { replacementRoleId: 'gorgoneion-captain', replacementStatus: null });
    seedCultCard('militia-1', 'gorgoneion-captain');
    const card = structuredClone(fields(cardPath));
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ militiaLeaderKilled: true }] } });
    expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({ characterDeaths: [{
      actorUid: 'militia-1', authorityRevoked: false }] });
    expect(fields(cardPath)).toEqual(card);
  });

  it('refuses the Militia choice from another player, so only the server resolves the death', async () => {
    await militiaDeathFixture(1, false, true);
    seedCultCard('militia-1', 'rosal-militia-leader');
    const saved = structuredClone([...testState.documents]);
    clearCalls();

    await expect(special('xo-1', { kind: 'militia', targetShipId: 'aegis', militiaDoubleTeams: false,
      militiaFrontLineDice: 1 }, 'cult-wrong-actor-militia')).rejects.toMatchObject({ code: 'permission-denied' });

    expect([...testState.documents]).toEqual(saved);
    expect(cardWrites()).toEqual([]);
  });
});

// #596 (596-A4..A7): a ship's boarding defence may use the Security Teams carried by a craft docked at it. The
// crew chooses how many from each holder, the server deducts them from that holder in the commit transaction,
// and losses come back off the holder whose team died. The crew's offer is the facilitator's own count.
describe('#596 Security Teams of craft docked at the boarded ship', () => {
  const roles = ['admiral', 'executive-officer', 'dione-engineer', 'icebreaker-captain', 'quellon-captain',
    'shepherd-captain', 'refinery-124-captain'];
  const manifestPath = `${sessionPath}/craftOwnership/manifest`;
  const cargo = (shuttleId: string) => ((fields(sessionPath).shuttleCargo as Record<string, Fields>)[shuttleId] ?? {});
  const shipTeams = (shipId: string) => ((fields(sessionPath).shipResources as Record<string, Fields>)[shipId])!.securityTeams;
  /** AEGIS 4 teams, Dione 2; the Philia carries 3 and is docked at `philiaHost`; the Pallas stays at AEGIS. */
  function dockedCraftFixture(philiaHost: 'aegis' | 'dione' = 'aegis') {
    completeBoardingFixture();
    const start = initialShuttleDockingsForRoles(roles);
    const visits = [...initialShuttleVisitsForDockings(start), ...philiaHost === 'aegis' ? [
      { id: 'philia-departed-dione', shuttleId: 'philia', shipId: 'dione', action: 'departed', occurredAt: '2026-10-03T11:00:00.000Z' },
      { id: 'philia-docked-aegis', shuttleId: 'philia', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T11:00:01.000Z' },
    ] : []];
    patch(sessionPath, {
      activeRoleIds: roles,
      shipResources: { aegis: { securityTeams: 4 }, dione: { securityTeams: 2 }, icebreaker: { securityTeams: 0 },
        quellon: { securityTeams: 0 }, shepherd: { securityTeams: 0 }, 'refinery-124': { securityTeams: 0 } },
      shuttleDockings: start.map((docking) => docking.shuttleId === 'philia'
        ? { ...docking, shipId: philiaHost, dockedAt: '2026-10-03T11:00:01.000Z' } : docking),
      shuttleVisitLog: visits,
      shuttleCargo: { philia: { securityTeams: 3, food: 1 } },
    });
    put(manifestPath, { vesselMode: 'none', startingCraft: craftStartingManifestForSetup(roles, 'none', start) });
    put(`${sessionPath}/players/gm-1`, { uid: 'gm-1', role: 'gm', connected: true });
    put(`${sessionPath}/gmInstances/gm-instance`, { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  }
  function seatDioneCrew() {
    put(`${sessionPath}/players/dione-1`, { uid: 'dione-1', role: 'player', connected: true,
      assignedRoleId: 'dione-engineer', activeConsoleRoleId: 'dione-engineer', fleetGroupId: 'fleet-1' });
    const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
    patch(groupPath, { vesselIds: ['aegis', 'dione'], memberUids: [...fields(groupPath).memberUids as string[], 'dione-1'],
      memberShipIds: { ...fields(groupPath).memberShipIds as Fields, 'dione-1': 'dione' } });
    patch(sessionPath, { shuttleControl: { ...fields(sessionPath).shuttleControl as Fields,
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'dione-1', holderUid: 'dione-1', revision: 0 } } });
  }
  const defencePayload = (extra: Fields = {}) => ({ sessionId: 's1', requestId: 'craft-defence-1', expectedTurn: 1,
    expectedRevision: fields(attackPath).revision, targetShipId: 'aegis', securityTeams: 2,
    craftSecurityTeams: { philia: 2 }, ...extra });
  const snapshotDocs = () => structuredClone([...testState.documents]);
  async function passBoardingRerolls() {
    await special('xo-1', { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] }, 'craft-eo-reroll');
    await special('xo-1', { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [] }, 'craft-pallas-reroll');
  }
  /** The Rosal Militia Leader aboard the AEGIS, with the records a front-line death reads. */
  function militiaAboard() {
    seatMilitia();
    put(`${sessionPath}/roleBriefs/militia-1`, { ownerUid: 'militia-1', roleId: 'rosal-militia-leader' });
    put(`${sessionPath}/playerDiscoveries/militia-1`, { ownerUid: 'militia-1', roleId: 'rosal-militia-leader' });
    put(`${sessionPath}/replacementEligibility/militia-1`, { sessionId: 's1', targetUid: 'militia-1', eligible: false,
      reason: 'removed', revision: 3, consumedByRequestId: 'earlier-assignment' });
    put(`${sessionPath}/secrets/loyalty-militia-1`, { ownerUid: 'militia-1', unchangedHistoricalLoyalty: true });
  }
  const aegisOwnTeams = (teams: number) => patch(sessionPath, { shipResources: {
    ...fields(sessionPath).shipResources as Fields, aegis: { securityTeams: teams } } });
  const militiaView = async () => (await getWolfBoardingSpecialChoice.run(
    request({ sessionId: 's1' }, 'militia-1')) as { choice: Fields }).choice;
  const militiaRisk = (militiaFrontLineDice: number) => special('militia-1', { kind: 'militia', targetShipId: 'aegis',
    militiaDoubleTeams: false, militiaFrontLineDice }, 'craft-militia');
  /** The next defence dice, as faces 1 to 6, in the order the lock draws them. */
  const nextDice = (...faces: number[]) => faces.forEach((face) => entropy.randomInt.mockReturnValueOnce(face - 1));
  /** The Dione Engineer, the Philia's printed owner, holds a Wolf agent card. */
  function dioneEngineerIsWolf() {
    put(`${sessionPath}/secrets/loyalty-dione-1`, {
      visibleToUids: ['dione-1'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } });
    put(`${sessionPath}/secrets/wolf-assignment`, {
      visibleToUids: ['gm-1'], payload: { type: 'wolf-assignment', roleIds: ['dione-engineer'] } });
    put(`${sessionPath}/loyaltyCensus/current`, { type: 'loyalty-census', revision: 4,
      entries: [{ uid: 'dione-1', kind: 'wolf-agent', suspicion: 0, note: '' }] });
  }
  const sabotagePhiliaTeams = () => submitWolfSupplySabotage.run(request({ sessionId: 's1',
    requestId: 'wolf-supply-1', expectedCycle: 1, shuttleId: 'philia', resourceId: 'securityTeams' }, 'dione-1'));

  it('offers the crew the docked craft teams beside the ship\'s own, in the facilitator\'s count', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();

    const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'xo-1'));
    const facilitator = await getBoardingSecurityTeamLocations.run(
      request({ sessionId: 's1', instanceId: 'gm-instance' }, 'gm-1'));

    expect(view).toMatchObject({ type: 'wolf-boarding-defence-choice-view', targetShipId: 'aegis',
      availableSecurityTeams: 4, dockedCraftSecurityTeams: [{ shuttleId: 'philia', securityTeams: 3 }] });
    expect(facilitator.ships).toContainEqual({ shipId: 'aegis', shipSecurityTeams: 4, boardingEligibleTeams: 7 });
  });

  it('offers no craft teams for a craft docked at another ship', async () => {
    dockedCraftFixture('dione');
    await skipCommanderAndRelocation();

    const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'xo-1'));

    expect(view).toMatchObject({ availableSecurityTeams: 4 });
    expect(view).not.toHaveProperty('dockedCraftSecurityTeams');
  });

  it('commits teams from the ship and from the craft docked at it, taking each from its own holder', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();

    const committed = await commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'xo-1'));

    expect(committed).toMatchObject({ status: 'committed', securityTeams: 2, craftSecurityTeams: { philia: 2 } });
    expect(shipTeams('aegis')).toBe(2);
    expect(cargo('philia')).toEqual({ securityTeams: 1, food: 1 });
    expect(fields(attackPath)).toMatchObject({ boardingDefenceChoices: { aegis: {
      securityTeams: 4, availableBefore: 7, shipSecurityTeams: 2, shipAvailableBefore: 4,
      craftSecurityTeams: { philia: 2 }, craftAvailableBefore: { philia: 3 } } } });
  });

  it('replays the exact craft commit without a second deduction, and refuses the same request with other craft teams', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    const payload = defencePayload();
    const committed = await commitWolfBoardingDefenceChoice.run(request(payload, 'xo-1'));
    const before = snapshotDocs();

    await expect(commitWolfBoardingDefenceChoice.run(request(payload, 'xo-1'))).resolves.toEqual(committed);
    expect([...testState.documents]).toEqual(before);
    await expect(commitWolfBoardingDefenceChoice.run(request({ ...payload, craftSecurityTeams: { philia: 1 } }, 'xo-1')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(before);
  });

  it('refuses craft teams from a craft docked at another ship, and changes nothing', async () => {
    dockedCraftFixture('dione');
    await skipCommanderAndRelocation();
    const before = snapshotDocs();
    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(before);
  });

  it('refuses more teams than the docked craft carries, and changes nothing', async () => {
    dockedCraftFixture('aegis');
    await skipCommanderAndRelocation();
    const docked = snapshotDocs();
    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 4 } }), 'xo-1')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(docked);
  });

  it('refuses craft teams from a craft docked in the other part of a split fleet', async () => {
    dockedCraftFixture('dione');
    seatDioneCrew();
    patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis'],
      memberUids: ['xo-1'], memberShipIds: { 'xo-1': 'aegis' } });
    put(`${sessionPath}/fleetGroups/fleet-2`, { id: 'fleet-2', vesselIds: ['dione'],
      memberUids: ['dione-1'], memberShipIds: { 'dione-1': 'dione' } });
    patch(`${sessionPath}/players/dione-1`, { fleetGroupId: 'fleet-2' });
    await skipCommanderAndRelocation();
    const before = snapshotDocs();

    await expect(getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'xo-1')))
      .resolves.not.toHaveProperty('dockedCraftSecurityTeams');
    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(before);
  });

  it('refuses another ship\'s crew and a player with no berth, and changes nothing', async () => {
    dockedCraftFixture();
    seatDioneCrew();
    await skipCommanderAndRelocation();
    const before = snapshotDocs();

    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'dione-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'commander-1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect([...testState.documents]).toEqual(before);
  });

  it('reads everything before its first write when it commits craft teams', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    testState.get.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();

    await commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'xo-1'));

    expect(testState.get.mock.calls.map(([target]) => (target as { path: string }).path)).toContain(manifestPath);
    const lastRead = Math.max(...testState.get.mock.invocationCallOrder);
    const firstWrite = Math.min(...[testState.set, testState.update, testState.remove]
      .flatMap((write) => write.mock.invocationCallOrder));
    expect(lastRead).toBeLessThan(firstWrite);
  });

  it('returns surviving teams to each holder and takes a craft team\'s loss off the craft', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'xo-1'));
    // Defence dice in team order: the AEGIS's two teams, then the Philia's two. The Philia's first team rolls a 1.
    entropy.randomInt.mockReturnValueOnce(5).mockReturnValueOnce(5).mockReturnValueOnce(0).mockReturnValueOnce(5);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect((fields(attackPath).boardingLockedDefence as Fields[])[0]).toMatchObject({ lockedRolls: [6, 6, 1, 6] });
    await special('xo-1', { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] }, 'craft-eo-reroll');
    await special('xo-1', { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [] }, 'craft-pallas-reroll');

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(shipTeams('aegis')).toBe(4);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  // Round 2 (review M2): this row pinned a silent hold. A craft's ledger may change after the commit without
  // holding boarding, since the committed teams already left it.
  it('goes on when a committed craft\'s ledger changes after the commit, and returns its survivors to it', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'xo-1'));
    patch(sessionPath, { shuttleCargo: { philia: { securityTeams: 3, food: 1 } } });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(cargo('philia')).toEqual({ securityTeams: 5, food: 1 });
  });

  it('defends with the ship\'s and the docked craft\'s teams when the whole crew lost their fleet link', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    patch(`${sessionPath}/players/xo-1`, { connected: false });
    testState.documents.set(`${sessionPath}/seats/executive-officer`,
      { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ boardingDefenceChoices: { aegis: { status: 'defaulted',
      reason: 'crew-lapsed', securityTeams: 7, availableBefore: 7, shipSecurityTeams: 4,
      craftSecurityTeams: { philia: 3 } } } });
    expect(shipTeams('aegis')).toBe(0);
    expect(cargo('philia')).toEqual({ securityTeams: 0, food: 1 });
  });

  // Round 2 (review S1, 596-A8): the Militia Leader counts the ship's own teams and the craft teams the crew
  // committed. Craft teams kept back stay out of the fight.
  it('counts only the committed craft teams toward the Militia Leader\'s dice when the crew keeps a craft\'s teams back', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(1);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: {} }), 'xo-1'));

    const view = await militiaView();

    expect(view).toMatchObject({ kind: 'militia', availableSecurityTeams: 1, selectedSecurityTeams: 1,
      maxFrontLineDice: 1, doubleDiceAvailable: (view.boardingParties as number) > 1 });
    const before = snapshotDocs();
    await expect(militiaRisk(2)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(before);
  });

  it('counts the craft teams the crew committed toward the Militia Leader\'s dice', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(1);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 2 } }), 'xo-1'));

    const view = await militiaView();

    expect(view).toMatchObject({ availableSecurityTeams: 3, selectedSecurityTeams: 3, maxFrontLineDice: 3,
      doubleDiceAvailable: (view.boardingParties as number) > 3 });
  });

  it('resolves a Militia front-line 1 with a docked craft\'s teams kept back, taking it off the ship and leaving the craft whole', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(1);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: {} }), 'xo-1'));
    await militiaRisk(1);
    nextDice(1, 1);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect((fields(attackPath).boardingLockedDefence as Fields[])[0]).toMatchObject({ lockedRolls: [1, 1] });
    await passBoardingRerolls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{
      target: 'aegis', securityCasualties: 1, militiaLeaderKilled: true }] } });
    expect(shipTeams('aegis')).toBe(0);
    expect(cargo('philia')).toEqual({ securityTeams: 3, food: 1 });
  });

  it('resolves Militia front-line 1s with committed craft teams, the ship\'s own teams first and then the craft\'s survivors', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(1);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 2 } }), 'xo-1'));
    await militiaRisk(3);
    // The AEGIS team, the Philia's two teams, then three front-line dice.
    nextDice(6, 1, 6, 1, 1, 1);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{
      target: 'aegis', securityCasualties: 3, militiaLeaderKilled: true }] } });
    expect(shipTeams('aegis')).toBe(0);
    expect(cargo('philia')).toEqual({ securityTeams: 1, food: 1 });
  });

  // Round 2 (review M2): a docked craft's ledger may change during the attack without holding boarding.
  it('resolves after a Wolf supply sabotage of a docked craft whose teams the crew kept back', async () => {
    dockedCraftFixture();
    seatDioneCrew();
    dioneEngineerIsWolf();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: {} }), 'xo-1'));
    await expect(sabotagePhiliaTeams()).resolves.toMatchObject({ status: 'committed', remainingAmount: 2 });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(fields(attackPath)).not.toHaveProperty('resolutionBlocker');
    expect(shipTeams('aegis')).toBe(4);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  it('resolves after a Wolf supply sabotage of a committed craft once the dice are locked', async () => {
    dockedCraftFixture();
    seatDioneCrew();
    dioneEngineerIsWolf();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
    await expect(sabotagePhiliaTeams()).resolves.toMatchObject({ status: 'committed', remainingAmount: 1 });
    await passBoardingRerolls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  it('resolves after a damaged-storage maintenance step halves a committed craft\'s ledger', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 4,
      craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    // The cargo the maintenance callable writes when the AEGIS storage is damaged.
    const halved = advanceMaintenance({
      shipId: 'aegis', cycle: { step: 1, revision: 1, results: {}, charges: [], refuelled: [], turn: 1 },
      currentTurn: 1, expectedRevision: 1, action: 'storage',
      resources: { ore: 0, fuel: 0, food: 0, water: 0, materials: 0, securityTeams: 0 },
      damage: { damagedSystemIds: ['storage'], destroyed: false }, unrest: 0, population: 10,
      dockings: [{ shipId: 'aegis', shuttleId: 'philia' }],
      cargo: { philia: { securityTeams: 2, food: 1 } }, fuelled: {}, rolls: [], entropy: 0,
      now: '2026-10-03T12:00:00.000Z',
    });
    expect(halved.cargo.philia).toEqual({ securityTeams: 1, food: 1 });
    patch(sessionPath, { shuttleCargo: halved.cargo });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(shipTeams('aegis')).toBe(4);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  it('shows the facilitator a hold, keeping the dice drawn, when the ship\'s teams fall below the Militia losses', async () => {
    dockedCraftFixture('dione');
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: {} }), 'xo-1'));
    await militiaRisk(3);
    nextDice(1, 1, 1, 1);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();
    // The AEGIS's three held-back teams are taken away after the dice lock.
    aegisOwnTeams(0);

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
      revision: held.revision, message: expect.stringContaining('AEGIS'), remedy: expect.stringContaining('Re-check') } });
    expect(held).toHaveProperty('heldFinalization');
    expect([...testState.documents.keys()].some((path) => path.startsWith(`${attackPath}/audit/wolf-attack-held-boarding-`)))
      .toBe(true);
    const draws = entropy.randomInt.mock.calls.length;
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(fields(attackPath).revision).toBe(held.revision);

    aegisOwnTeams(3);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{
      securityCasualties: 4, militiaLeaderKilled: true }] } });
    expect(entropy.randomInt.mock.calls.length).toBe(draws);
    expect(shipTeams('aegis')).toBe(0);
  });

  it('shows the facilitator a hold when a committed craft\'s Security Teams record cannot be read', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    patch(sessionPath, { shuttleCargo: { philia: { securityTeams: 'two', food: 1 } } });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const held = fields(attackPath);
    expect(held).not.toHaveProperty('boardingLockedDefence');
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding', revision: held.revision,
      message: expect.stringContaining('Security Teams'), remedy: expect.any(String) } });
  });

  it.each(['before', 'after'] as const)('shows the facilitator a hold when the stored defence split is malformed %s the dice lock', async (when) => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    const corrupt = () => {
      const choices = fields(attackPath).boardingDefenceChoices as Record<string, Fields>;
      patch(attackPath, { boardingDefenceChoices: { aegis: { ...choices.aegis, craftAvailableBefore: { philia: 'three' } } } });
    };
    if (when === 'after') {
      await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
      expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
      await passBoardingRerolls();
    }
    corrupt();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding', revision: held.revision,
      message: expect.any(String), remedy: expect.any(String) } });
  });

  // Round 2 (review S3): a crew offered a docked craft that commits none of its teams keeps the holder split.
  it('resolves when the crew commits none of a docked craft\'s teams, and the craft keeps them', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: {} }), 'xo-1'));
    expect(fields(attackPath)).toMatchObject({ boardingDefenceChoices: { aegis: { securityTeams: 2, availableBefore: 7,
      shipSecurityTeams: 2, shipAvailableBefore: 4, craftSecurityTeams: {}, craftAvailableBefore: { philia: 3 } } } });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(shipTeams('aegis')).toBe(4);
    expect(cargo('philia')).toEqual({ securityTeams: 3, food: 1 });
  });

  // Round 2 (review N3): the upper bound of a craft's offer is every team it carries.
  it('lets the crew commit every team a docked craft carries', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();

    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 3 } }), 'xo-1')))
      .resolves.toMatchObject({ status: 'committed', craftSecurityTeams: { philia: 3 } });
    expect(cargo('philia')).toEqual({ securityTeams: 0, food: 1 });
  });

  // Round 2 (review N1): a crew offered only the ship's own teams because the craft records cannot be read is
  // told why, and a commit naming a craft's teams says the same.
  it('tells the crew the craft records cannot be read when a craft docked at the ship carries teams', async () => {
    dockedCraftFixture();
    testState.documents.delete(manifestPath);
    await skipCommanderAndRelocation();

    const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'xo-1'));

    expect(view).toMatchObject({ availableSecurityTeams: 4, craftSecurityTeamsUnavailable: true });
    expect(view).not.toHaveProperty('dockedCraftSecurityTeams');
    const before = snapshotDocs();
    await expect(commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1')))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/craft records cannot be read/i) });
    expect([...testState.documents]).toEqual(before);
  });

  it('says nothing about craft records when no craft docked at the ship carries teams', async () => {
    dockedCraftFixture('dione');
    testState.documents.delete(manifestPath);
    await skipCommanderAndRelocation();

    const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'xo-1'));

    expect(view).not.toHaveProperty('craftSecurityTeamsUnavailable');
  });

  // Round 2 (review S4a): the table reads each holder's dice and losses, and the receipt keeps each die's holder.
  it('tells the table each holder\'s dice and losses, and keeps each die\'s holder with the boarding receipt', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(1);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 2 } }), 'xo-1'));
    await militiaRisk(3);
    nextDice(6, 1, 6, 1, 1, 1);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const state = fields(attackPath);
    const lines = (state.memberResults as Fields[]).filter((line) => String(line.sourceId).startsWith('boarding-holder-'));
    expect(lines).toEqual([
      expect.objectContaining({ range: 'boarding', sourceId: 'boarding-holder-aegis', targetId: 'aegis',
        effect: 'AEGIS: 1 Security Team defended, die 6; 1 lost (1 to the Militia front line)',
        outcome: { securityCasualties: 1 } }),
      expect.objectContaining({ sourceId: 'boarding-holder-philia', targetId: 'aegis',
        effect: 'F.S. Philia, docked at the AEGIS: 2 Security Teams defended, dice 1, 6; 2 lost (1 to the Militia front line)',
        outcome: { securityCasualties: 2 } }),
      expect.objectContaining({ sourceId: 'boarding-holder-front-line', targetId: 'aegis',
        effect: 'Rosal Militia Leader front line: dice 1, 1, 1', outcome: {} }),
    ]);
    const holders = { aegis: { dice: ['ship', 'philia', 'philia', 'front-line', 'front-line', 'front-line'],
      losses: { ship: 1, philia: 2 } } };
    expect(state.boardingTeamHolders).toEqual(holders);
    expect(fields(`${attackPath}/audit/wolf-finalized-1`)).toMatchObject({ boardingTeamHolders: holders });
  });

  it('adds no holder lines to a boarding the ship defended with its own teams alone', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: {} }), 'xo-1'));
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    await passBoardingRerolls();

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const state = fields(attackPath);
    expect(state).toMatchObject({ status: 'resolved' });
    expect((state.memberResults as Fields[]).some((line) => String(line.sourceId).startsWith('boarding-holder-'))).toBe(false);
    expect(state).not.toHaveProperty('boardingTeamHolders');
  });

  // #596 round 3 (review R2-S1): teams the facilitator adds to the boarded ship after the crew commits were not aboard
  // when the defence was set, so the front line never reaches them, even with craft teams committed and losses capped.
  const recheck = (expectedRevision: number) => recheckWolfAttackHold.run(request({ sessionId: 's1',
    instanceId: 'gm-instance', expectedRevision }, 'gm-1'));
  const lifecycle = () => advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  it('resolves when the facilitator raises the ship\'s own teams after a commit with craft teams, losses at the Militia cap', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(1);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 2 } }), 'xo-1'));
    await militiaRisk(3);
    nextDice(1, 1, 1, 1, 1, 1);
    await lifecycle();
    await passBoardingRerolls();
    aegisOwnTeams(2);
    await lifecycle();

    const state = fields(attackPath);
    expect(state).not.toHaveProperty('resolutionBlocker');
    expect(state).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ securityCasualties: 3 }] } });
    expect(state.boardingTeamHolders).toEqual({ aegis: { dice: ['ship', 'philia', 'philia', 'front-line', 'front-line',
      'front-line'], losses: { ship: 1, philia: 2 } } });
    expect(shipTeams('aegis')).toBe(2);
    expect(cargo('philia')).toEqual({ securityTeams: 1, food: 1 });
  });

  it('resolves when the facilitator adds back more teams than the shortfall hold asks for, keeping the dice drawn', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(2);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(3);
    nextDice(1, 1, 1, 1, 1);
    await lifecycle();
    await passBoardingRerolls();
    aegisOwnTeams(0);
    await lifecycle();
    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
      remedy: expect.stringContaining('Add at least 1 Security Team back to the AEGIS') } });
    const draws = entropy.randomInt.mock.calls.length;

    aegisOwnTeams(2);
    await expect(recheck(held.revision as number)).resolves.toMatchObject({ status: 'released' });

    // The released hold's record stays behind at its older revision, as for any lifted hold.
    const state = fields(attackPath);
    expect(state).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ securityCasualties: 3 }] } });
    expect((state.resolutionBlocker as Fields).revision).toBeLessThan(state.revision as number);
    expect(entropy.randomInt.mock.calls.length).toBe(draws);
    // The kept-back AEGIS team falls to the front line; the second team added back survives.
    expect(shipTeams('aegis')).toBe(1);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  // #596 round 3 (review R2-S2), a guard of the 596-A8 reading: the Militia Leader counts the ship's own teams,
  // committed or kept aboard, and the front line takes the kept-aboard ship teams, never a craft's kept-back teams.
  it('counts the ship\'s own kept-aboard teams for the Militia and loses them at the front line, leaving a kept-back craft whole', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(2);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: {} }), 'xo-1'));
    expect(await militiaView()).toMatchObject({ availableSecurityTeams: 2, maxFrontLineDice: 2 });
    await militiaRisk(2);
    nextDice(1, 1, 1);
    await lifecycle();
    await passBoardingRerolls();
    await lifecycle();

    expect(fields(attackPath)).toMatchObject({ status: 'resolved',
      calculationReceipt: { boarding: [{ securityCasualties: 2 }] } });
    expect(shipTeams('aegis')).toBe(0);
    expect(cargo('philia')).toEqual({ securityTeams: 3, food: 1 });
  });

  // #596 round 3 (review N2): each boarding hold's remedy names what the facilitator does in the app. A ship record
  // the resource controls set never offers a settlement; since 0.6.0 (596-A9) a record no control corrects names
  // Settle boarding, the facilitator's table settlement.
  const unreadableTeams = (holder: 'aegis' | 'philia') => holder === 'aegis'
    ? patch(sessionPath, { shipResources: { ...fields(sessionPath).shipResources as Fields, aegis: { securityTeams: 'three' } } })
    : patch(sessionPath, { shuttleCargo: { philia: { securityTeams: 'two', food: 1 } } });
  const raiseAegisTeams = () => adjustShipResource.run(request({ sessionId: 's1', instanceId: 'gm-instance',
    shipId: 'aegis', resourceId: 'securityTeams', delta: 1, requestId: 'n2-raise-aegis-teams',
    expectedRevision: ((fields(sessionPath).vesselActionRevisions as Fields | undefined)?.aegis as number | undefined) ?? 0 },
    'gm-1') as Parameters<typeof adjustShipResource.run>[0]);

  it.each(['before', 'after'] as const)('holds on an unreadable AEGIS Security Teams record %s the dice lock, names the facilitator resource controls, and resumes when the facilitator sets the teams', async (when) => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    if (when === 'after') {
      await lifecycle();
      expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
      await passBoardingRerolls();
    }
    unreadableTeams('aegis');

    await lifecycle();

    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding', revision: held.revision,
      message: expect.stringContaining('The current AEGIS Security Teams record cannot be read'),
      remedy: expect.stringContaining('the facilitator resource controls, then use Re-check attack') } });
    expect((held.resolutionBlocker as Fields).remedy).not.toMatch(/settle/i);

    await raiseAegisTeams();
    await expect(recheck(held.revision as number)).resolves.toMatchObject({ status: 'released' });
    if (when === 'before') await lifecycle();
    expect(fields(attackPath)).toHaveProperty(when === 'before' ? 'boardingLockedDefence' : 'calculationReceipt');
  });

  it('holds on an unreadable Philia cargo Security Teams record, names the craft, and says no facilitator control corrects it', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    unreadableTeams('philia');

    await lifecycle();

    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
      message: expect.stringContaining('The Philia Security Teams record cannot be read'),
      remedy: expect.stringContaining('No facilitator control in the app corrects this record') } });
    expect((held.resolutionBlocker as Fields).remedy).toContain('Re-check attack');
    expect((held.resolutionBlocker as Fields).remedy).toContain('Settle boarding');
  });

  it('holds on an unreadable Philia cargo record while finishing a held boarding, names the craft, and keeps the dice drawn', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(2);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(3);
    nextDice(1, 1, 1, 1, 1);
    await lifecycle();
    await passBoardingRerolls();
    aegisOwnTeams(0);
    await lifecycle();
    const shortfall = fields(attackPath);
    expect(shortfall).toHaveProperty('heldFinalization');
    const draws = entropy.randomInt.mock.calls.length;
    aegisOwnTeams(2);
    unreadableTeams('philia');

    await recheck(shortfall.revision as number).catch(() => undefined);
    await lifecycle();

    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
      message: expect.stringContaining('The Philia Security Teams record cannot be read'),
      remedy: expect.stringContaining('No facilitator control in the app corrects this record') } });
    expect((held.resolutionBlocker as Fields).remedy).toContain('Settle boarding');
    expect(entropy.randomInt.mock.calls.length).toBe(draws);
  });

  it.each(['before', 'after'] as const)('says no facilitator control corrects a malformed stored defence split %s the dice lock', async (when) => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    if (when === 'after') {
      await lifecycle();
      await passBoardingRerolls();
    }
    const choices = fields(attackPath).boardingDefenceChoices as Record<string, Fields>;
    patch(attackPath, { boardingDefenceChoices: { aegis: { ...choices.aegis, craftAvailableBefore: { philia: 'three' } } } });

    await lifecycle();

    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding',
      message: expect.stringContaining('The AEGIS boarding defence record does not add up'),
      remedy: expect.stringContaining('No facilitator control in the app corrects this record') } });
    expect((held.resolutionBlocker as Fields).remedy).toContain('Settle boarding');
  });

  // #596 round 4 (review R3-S1), from the reviewer's R3-UI-LOCK and R3-UI-FINAL rows: the ship-record remedy, driven
  // through applyShipCounterSteps, the callable the GM console's Fleet resource controls send.
  let consoleRequest = 0;
  const consoleTeamSteps = (...steps: Array<1 | -1>) => applyShipCounterSteps.run(request({ sessionId: 's1',
    instanceId: 'gm-instance', shipId: 'aegis', counter: 'resource', resourceId: 'securityTeams', steps,
    requestId: `console-team-steps-${++consoleRequest}`,
    expectedRevision: ((fields(sessionPath).vesselActionRevisions as Fields | undefined)?.aegis as number | undefined) ?? 0 },
  'gm-1') as Parameters<typeof applyShipCounterSteps.run>[0]);
  const shipRecordRemedy = 'Set the AEGIS\'s Security Teams with the facilitator resource controls, then use Re-check attack.';

  it('holds on an unreadable AEGIS record before the dice lock until the console\'s resource controls set it, then Re-check attack releases', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    unreadableTeams('aegis');
    await lifecycle();
    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { revision: held.revision,
      message: 'The current AEGIS Security Teams record cannot be read, so boarding cannot continue.',
      remedy: shipRecordRemedy } });
    await expect(recheck(held.revision as number)).resolves.toMatchObject({ status: 'held' });

    await consoleTeamSteps(1, 1);
    expect(shipTeams('aegis')).toBe(2);
    await expect(recheck(held.revision as number)).resolves.toMatchObject({ status: 'released' });
    await lifecycle();

    expect(fields(attackPath)).toHaveProperty('boardingLockedDefence');
  });

  it('holds on an unreadable AEGIS record while finishing a held draw until the console\'s resource controls set it, keeping the dice drawn', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(2);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(3);
    nextDice(1, 1, 1, 1, 1);
    await lifecycle();
    await passBoardingRerolls();
    aegisOwnTeams(0);
    await lifecycle();
    const shortfall = fields(attackPath);
    expect(shortfall).toMatchObject({ status: 'declared',
      resolutionBlocker: { remedy: expect.stringContaining('Add at least 1 Security Team back to the AEGIS') } });
    const receipt = (shortfall.heldFinalization as Fields).receipt;
    const draws = entropy.randomInt.mock.calls.length;
    unreadableTeams('aegis');
    await expect(recheck(shortfall.revision as number)).resolves.toMatchObject({ status: 'held' });
    const held = fields(attackPath);
    expect(held).toMatchObject({ status: 'declared', resolutionBlocker: { revision: held.revision,
      message: 'The current AEGIS Security Teams record cannot be read, so boarding cannot finish.',
      remedy: `${shipRecordRemedy} The dice already drawn are kept.` } });

    await consoleTeamSteps(1);
    expect(shipTeams('aegis')).toBe(1);
    await expect(recheck(held.revision as number)).resolves.toMatchObject({ status: 'released' });

    const done = fields(attackPath);
    expect(done).toMatchObject({ status: 'resolved' });
    expect(done.calculationReceipt).toEqual(receipt);
    expect(entropy.randomInt.mock.calls.length).toBe(draws);
    // A released hold's record stays behind at an older revision, so no current hold shows.
    expect((done.resolutionBlocker as Fields).revision).toBeLessThan(done.revision as number);
    expect(shipTeams('aegis')).toBe(0);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  // #596 (0.6.0, 596-A9): a boarding held on a record no facilitator control corrects is settled from the table's
  // result by a verified facilitator, so a Wolf attack never stays held at boarding.
  const tableReason = 'The Philia cargo record is unreadable, so the boarding was resolved at the battle table.';
  let settlementRequest = 0;
  const settlementPayload = (targets: Fields[], extra: Fields = {}): Fields => ({ sessionId: 's1',
    instanceId: 'gm-instance', requestId: `table-settlement-${++settlementRequest}`,
    expectedRevision: fields(attackPath).revision, reason: tableReason, targets, ...extra });
  const settle = (payload: Fields, uid = 'gm-1') =>
    settleWolfBoarding.run(request(payload, uid) as Parameters<typeof settleWolfBoarding.run>[0]);
  // The Philia committed 1 of its 3 teams and kept 2 aboard, so the table can leave it with 2 or 3 (round 2, MF2).
  const aegisResult: Fields = { targetShipId: 'aegis', survivingBoardingParties: 2, securityTeams: 3,
    craftSecurityTeams: { philia: 2 } };
  /** The crew commits 2 AEGIS and 1 Philia teams; the Philia cargo record then cannot be read before the lock. */
  async function philiaRecordHeldBeforeLock(): Promise<Fields> {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    unreadableTeams('philia');
    await lifecycle();
    return fields(attackPath);
  }

  it('offers the facilitator a table settlement of every boarded ship when no facilitator control corrects the held record', async () => {
    const held = await philiaRecordHeldBeforeLock();

    expect(held.resolutionBlocker).toMatchObject({ step: 'boarding', revision: held.revision,
      cause: 'boarding-stored-record',
      message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
      remedy: expect.stringContaining('Settle boarding'),
      // Round 2 (review MF1): only the craft whose teams the defence committed; the Pallas committed none.
      settlementTargets: [{ targetShipId: 'aegis', boardingParties: 20, craftIds: ['philia'] }] });
  });

  it('offers no table settlement for a ship record the facilitator resource controls set, and refuses one', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    unreadableTeams('aegis');
    await lifecycle();
    const held = fields(attackPath);
    expect(held.resolutionBlocker).toMatchObject({ remedy: expect.stringContaining('facilitator resource controls') });
    expect(held.resolutionBlocker).not.toHaveProperty('cause');
    expect(held.resolutionBlocker).not.toHaveProperty('settlementTargets');
    const before = snapshotDocs();

    await expect(settle(settlementPayload([aegisResult]))).rejects.toMatchObject({ code: 'failed-precondition' });

    expect([...testState.documents]).toEqual(before);
  });

  it('refuses a settlement while no boarding hold waits for one, and changes nothing', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    const before = snapshotDocs();

    await expect(settle(settlementPayload([aegisResult]))).rejects.toMatchObject({ code: 'failed-precondition' });

    expect([...testState.documents]).toEqual(before);
  });

  it('settles a boarding held before the dice lock from the table result, and the attack resolves from it', async () => {
    const held = await philiaRecordHeldBeforeLock();
    const payload = settlementPayload([aegisResult]);

    const reply = await settle(payload);

    expect(reply).toMatchObject({ status: 'committed', type: 'wolf-boarding-settlement', sessionId: 's1',
      requestId: payload.requestId, attackId: 'wolf-attack-test-1', turn: 1, revision: (held.revision as number) + 1 });
    const state = fields(attackPath);
    // Round 2 (review S2): the settled row counts the Security Teams the settlement lost, AEGIS 4 to 3 and Philia 3 to 2.
    expect(state).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ target: 'aegis',
      boardingParties: 20, rolls: [], securityCasualties: 2, boarderCasualties: 18, survivingBoardingParties: 2,
      damage: 2, settledByFacilitator: true }] } });
    expect(state.boardingSettlement).toMatchObject({ type: 'wolf-boarding-settlement', requestId: payload.requestId,
      actorUid: 'gm-1', reason: tableReason,
      holdMessage: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
      targets: [{ targetShipId: 'aegis', boardingParties: 20, survivingBoardingParties: 2, boarderCasualties: 18,
        damage: 2, securityTeamsBefore: 2, securityTeamsAfter: 3, militiaLeaderKilled: false,
        craft: [{ shuttleId: 'philia', securityTeamsBefore: null, securityTeamsAfter: 2 }] }] });
    expect(shipTeams('aegis')).toBe(3);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
    expect(fields(`${attackPath}/audit/${payload.requestId as string}`)).toMatchObject({
      type: 'wolf-boarding-settled', actorUid: 'gm-1', reason: tableReason });
    expect(state.memberResults).toContainEqual(expect.objectContaining({ status: 'committed', range: 'boarding',
      sourceId: 'wolf-boarding', targetId: 'aegis',
      effect: '2 surviving parties deal damage; the facilitator settled this boarding at the table: 2 Security Teams lost',
      outcome: { damage: 2, survivingBoardingParties: 2, securityCasualties: 2, boarderCasualties: 18 } }));
  });

  it('settles a boarding held while finishing a drawn result, replacing the held draw', async () => {
    dockedCraftFixture();
    militiaAboard();
    aegisOwnTeams(2);
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 1, craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(3);
    nextDice(1, 1, 1, 1, 1);
    await lifecycle();
    await passBoardingRerolls();
    aegisOwnTeams(0);
    await lifecycle();
    const shortfall = fields(attackPath);
    const drawn = (shortfall.heldFinalization as Fields).receipt;
    aegisOwnTeams(2);
    unreadableTeams('philia');
    await recheck(shortfall.revision as number).catch(() => undefined);
    await lifecycle();
    expect(fields(attackPath).resolutionBlocker).toMatchObject({ cause: 'boarding-stored-record',
      message: 'The Philia Security Teams record cannot be read, so boarding cannot finish.' });
    const payload = settlementPayload([{ targetShipId: 'aegis', survivingBoardingParties: 1, securityTeams: 1,
      craftSecurityTeams: { philia: 2 } }]);

    await expect(settle(payload)).resolves.toMatchObject({ status: 'committed' });

    const state = fields(attackPath);
    expect(state).toMatchObject({ status: 'resolved', boardingSettlement: { replacedHeldDraw: true },
      calculationReceipt: { boarding: [{ target: 'aegis', survivingBoardingParties: 1, militiaLeaderKilled: false,
        settledByFacilitator: true }] } });
    // The harness keeps a deleted field as its delete sentinel, so this reads that no held draw remains.
    expect(state.heldFinalization).not.toEqual(expect.objectContaining({ receipt: drawn }));
    expect(fields(`${attackPath}/audit/${payload.requestId as string}`)).toMatchObject({ discardedHeldReceipt: drawn });
    expect(shipTeams('aegis')).toBe(1);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  it('refuses the settlement to everyone but a verified facilitator, and changes nothing', async () => {
    await philiaRecordHeldBeforeLock();
    const payload = settlementPayload([aegisResult]);
    const before = snapshotDocs();

    await expect(settle(payload, 'xo-1')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(settle(payload, 'commander-1')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(settle({ ...payload, instanceId: 'another-instance' }, 'gm-1'))
      .rejects.toMatchObject({ code: 'permission-denied' });

    expect([...testState.documents]).toEqual(before);
  });

  it('replays the exact settlement without writing again, and refuses the same request id with another result', async () => {
    await philiaRecordHeldBeforeLock();
    const payload = settlementPayload([aegisResult]);
    const committed = await settle(payload);
    const after = snapshotDocs();

    await expect(settle(payload)).resolves.toEqual(committed);
    expect([...testState.documents]).toEqual(after);
    await expect(settle({ ...payload, targets: [{ ...aegisResult, survivingBoardingParties: 3 }] }))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(after);
  });

  it('reads everything before its first write, and writes the ledgers, the settlement and its audit in its own transaction', async () => {
    await philiaRecordHeldBeforeLock();
    const payload = settlementPayload([aegisResult]);
    const steps: string[] = [];
    testState.runTransaction.mockImplementationOnce(async (callback: (tx: unknown) => unknown) => callback({
      get: async (target: { path: string }) => { steps.push(`read ${target.path}`); return testState.get(target); },
      set: (target: { path: string }, value: Fields) => { steps.push(`write ${target.path}`); testState.set(target, value); },
      create: (target: { path: string }, value: Fields) => { steps.push(`write ${target.path}`); testState.set(target, value); },
      update: (target: { path: string }, value: Fields) => { steps.push(`write ${target.path}`); testState.update(target, value); },
      delete: (target: { path: string }) => { steps.push(`write ${target.path}`); testState.remove(target); },
    }));

    await settle(payload);

    const firstWrite = steps.findIndex((step) => step.startsWith('write'));
    expect(firstWrite).toBeGreaterThan(0);
    expect(steps.slice(firstWrite).every((step) => step.startsWith('write'))).toBe(true);
    expect(steps).toEqual(expect.arrayContaining([`write ${sessionPath}`, `write ${attackPath}`,
      `write ${attackPath}/audit/${payload.requestId as string}`]));
  });

  it('refuses a result that leaves out a boarded ship, names a ship not boarded, leaves more parties than boarded or names a craft docked elsewhere', async () => {
    await philiaRecordHeldBeforeLock();
    const elsewhere = (fields(sessionPath).shuttleDockings as Fields[])
      .find((docking) => docking.shipId !== 'aegis')!.shuttleId as string;
    const before = snapshotDocs();

    for (const targets of [
      [aegisResult, { targetShipId: 'dione', survivingBoardingParties: 0, securityTeams: 2 }],
      [{ ...aegisResult, survivingBoardingParties: 21 }],
      [{ ...aegisResult, craftSecurityTeams: { [elsewhere]: 1 } }],
    ]) {
      await expect(settle(settlementPayload(targets))).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    for (const payload of [
      settlementPayload([]),
      settlementPayload([{ ...aegisResult, securityTeams: -1 }]),
      settlementPayload([aegisResult], { reason: '   ' }),
      settlementPayload([aegisResult], { verdict: 'extra field' }),
    ]) {
      await expect(settle(payload)).rejects.toMatchObject({ code: 'invalid-argument' });
    }

    expect([...testState.documents]).toEqual(before);
  });

  // #596 (0.6.2; the 0.6.0 release security review's N2, probe PS2 and mutants MS3, MS3b, MS6). Regression pins,
  // not test-first: they pass on the current code. Before them, only the source-level policy test pinned the
  // settlement's game, pause and closed-session gate, and nothing pinned its docked-craft check.
  it.each([
    ['a pursuit emergency pause', { pursuitEmergencyWindow: { type: 'pursuit-emergency-window',
      status: 'awaiting-gm-decision', cycle: 1, openedAt: '2026-09-06T12:00:00.000Z' } }],
    ['endgame evaluation', { phase: 'debrief' }],
    ['a closed session', { phase: 'closed' }],
  ])('pin: refuses a new settlement during %s, and writes nothing', async (_label, closed) => {
    await philiaRecordHeldBeforeLock();
    patch(sessionPath, closed as Fields);
    const payload = settlementPayload([aegisResult]);
    const before = snapshotDocs();
    await expect(settle(payload)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(before);
  });

  it('pin: refuses a craft docked at another ship as not docked at the boarded ship, before reading the offer', async () => {
    await philiaRecordHeldBeforeLock();
    const elsewhere = (fields(sessionPath).shuttleDockings as Fields[])
      .find((docking) => docking.shipId !== 'aegis')!.shuttleId as string;
    const before = snapshotDocs();
    await expect(settle(settlementPayload([{ ...aegisResult, craftSecurityTeams: { philia: 2, [elsewhere]: 1 } }])))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/ is not docked at the /) });
    expect([...testState.documents]).toEqual(before);
  });

  it('records a Militia Leader front-line death in a settlement where they chose front-line dice', async () => {
    dockedCraftFixture();
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(1);
    unreadableTeams('philia');
    await lifecycle();

    await settle(settlementPayload([{ ...aegisResult, militiaLeaderKilled: true }]));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{
      target: 'aegis', militiaLeaderKilled: true, settledByFacilitator: true }] } });
    expect(fields(`${sessionPath}/replacementEligibility/militia-1`)).toMatchObject({ eligible: true });
  });

  it('refuses a front-line death in a settlement where the Militia Leader chose no front-line dice', async () => {
    dockedCraftFixture();
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(0);
    unreadableTeams('philia');
    await lifecycle();
    const before = snapshotDocs();

    await expect(settle(settlementPayload([{ ...aegisResult, militiaLeaderKilled: true }])))
      .rejects.toMatchObject({ code: 'failed-precondition' });

    expect([...testState.documents]).toEqual(before);
  });

  // #596 round 2 (review MF1): a settlement changes only the craft whose teams the defence committed or, when the
  // committed split cannot be read, a docked craft whose printed cargo carries Security Teams. A Security Teams entry
  // on any other craft would leave the fleet's Security Team authority unreadable for the rest of the game.
  const locations = () => getBoardingSecurityTeamLocations.run(
    request({ sessionId: 's1', instanceId: 'gm-instance' }, 'gm-1'));
  /** With the Wing Commander seated, the Starlight, which carries no cargo, is docked at the AEGIS too. */
  function starlightAtAegisFixture() {
    dockedCraftFixture();
    const withWing = [...roles, 'wing-commander'];
    const start = initialShuttleDockingsForRoles(withWing);
    patch(sessionPath, {
      activeRoleIds: withWing,
      shuttleDockings: start.map((docking) => docking.shuttleId === 'philia'
        ? { ...docking, shipId: 'aegis', dockedAt: '2026-10-03T11:00:01.000Z' } : docking),
      shuttleVisitLog: [...initialShuttleVisitsForDockings(start),
        { id: 'philia-departed-dione', shuttleId: 'philia', shipId: 'dione', action: 'departed', occurredAt: '2026-10-03T11:00:00.000Z' },
        { id: 'philia-docked-aegis', shuttleId: 'philia', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T11:00:01.000Z' }],
    });
    put(manifestPath, { vesselMode: 'none', startingCraft: craftStartingManifestForSetup(withWing, 'none', start) });
  }
  /** The crew commits 2 AEGIS and 1 Philia teams with the Starlight docked; the Philia record then cannot be read. */
  async function starlightHeld(): Promise<Fields> {
    starlightAtAegisFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    unreadableTeams('philia');
    await lifecycle();
    return fields(attackPath);
  }

  it('offers a settlement of only the craft the defence committed, never a docked craft that carries no Security Teams', async () => {
    const held = await starlightHeld();

    expect(held.resolutionBlocker).toMatchObject({ cause: 'boarding-stored-record',
      settlementTargets: [{ targetShipId: 'aegis', craftIds: ['philia'] }] });
  });

  it('refuses a settlement naming a docked craft the defence did not commit or that carries no Security Teams, and changes nothing', async () => {
    await starlightHeld();
    const before = snapshotDocs();

    for (const craftSecurityTeams of [{ philia: 2, starlight: 0 }, { philia: 2, pallas: 0 }]) {
      await expect(settle(settlementPayload([{ ...aegisResult, craftSecurityTeams }])))
        .rejects.toMatchObject({ code: 'failed-precondition' });
    }

    expect([...testState.documents]).toEqual(before);
  });

  it('leaves the facilitator\'s Security Team locations readable after a settlement', async () => {
    starlightAtAegisFixture();
    await expect(locations()).resolves.toMatchObject({ ships: expect.any(Array) });
    await starlightHeld();

    await settle(settlementPayload([aegisResult]));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    await expect(locations()).resolves.toMatchObject({ ships: expect.any(Array) });
  });

  it('offers, when the committed split cannot be read, only the docked craft whose printed cargo carries Security Teams', async () => {
    starlightAtAegisFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    const choices = fields(attackPath).boardingDefenceChoices as Record<string, Fields>;
    patch(attackPath, { boardingDefenceChoices: { aegis: { ...choices.aegis, craftAvailableBefore: { philia: 'three' } } } });

    await lifecycle();

    expect(fields(attackPath).resolutionBlocker).toMatchObject({ cause: 'boarding-stored-record',
      settlementTargets: [{ targetShipId: 'aegis', craftIds: ['pallas', 'philia'] }] });
  });

  // #596 round 2 (review MF2): a settlement never creates Security Teams, moves them between holders or loses teams a
  // holder kept back, except the ship's own to the Militia Leader's front-line dice. Each holder is bounded by what
  // the server reads: its teams now, the teams it committed and, for the ship, the front-line dice. Only a holder
  // nothing bounds accepts any count, and the settlement and its audit mark it unbounded.
  it('shows the facilitator each holder\'s teams now, its committed teams and its bounds with the settlement offer', async () => {
    const held = await philiaRecordHeldBeforeLock();

    expect((held.resolutionBlocker as Fields).settlementTargets).toEqual([{ targetShipId: 'aegis', boardingParties: 20,
      craftIds: ['philia'], holders: [
        { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 2, max: 4, allReturned: 4, bounded: true },
        { kind: 'craft', id: 'philia', teamsNow: null, committed: 1, min: 2, max: 3, allReturned: 3, bounded: true },
      ] }]);
  });

  it('refuses Security Teams after that create teams, lose teams kept aboard or leave a committed craft out, names the holder and its range, and changes nothing', async () => {
    await philiaRecordHeldBeforeLock();
    const before = snapshotDocs();

    for (const [result, refusal] of [
      [{ ...aegisResult, securityTeams: 50, craftSecurityTeams: { philia: 99 } }, /AEGIS[^.]*2 to 4 Security Teams/],
      [{ ...aegisResult, securityTeams: 5 }, /AEGIS[^.]*2 to 4 Security Teams/],
      [{ ...aegisResult, securityTeams: 1 }, /AEGIS[^.]*2 to 4 Security Teams/],
      [{ ...aegisResult, craftSecurityTeams: { philia: 4 } }, /Philia[^.]*2 to 3 Security Teams/],
      [{ ...aegisResult, craftSecurityTeams: { philia: 1 } }, /Philia[^.]*2 to 3 Security Teams/],
      [{ targetShipId: 'aegis', survivingBoardingParties: 2, securityTeams: 3 }, /Philia/],
    ] as const) {
      await expect(settle(settlementPayload([result]))).rejects.toMatchObject({ code: 'failed-precondition',
        message: expect.stringMatching(refusal) });
    }

    expect([...testState.documents]).toEqual(before);
  });

  it('accepts the top of the AEGIS bounds and the bottom of the Philia\'s, and records each holder\'s bounds in the settlement and its audit', async () => {
    await philiaRecordHeldBeforeLock();
    const payload = settlementPayload([{ ...aegisResult, securityTeams: 4, craftSecurityTeams: { philia: 2 } }]);

    await expect(settle(payload)).resolves.toMatchObject({ status: 'committed' });

    const recorded = { targetShipId: 'aegis', securityTeamsBefore: 2, securityTeamsCommitted: 2, securityTeamsMin: 2,
      securityTeamsMax: 4, securityTeamsBounded: true, securityTeamsAfter: 4,
      craft: [{ shuttleId: 'philia', securityTeamsBefore: null, securityTeamsCommitted: 1, securityTeamsMin: 2,
        securityTeamsMax: 3, securityTeamsBounded: true, securityTeamsAfter: 2 }] };
    expect(fields(attackPath).boardingSettlement).toMatchObject({ targets: [recorded] });
    expect(fields(`${attackPath}/audit/${payload.requestId as string}`)).toMatchObject({ targets: [recorded] });
    expect(shipTeams('aegis')).toBe(4);
    expect(cargo('philia')).toEqual({ securityTeams: 2, food: 1 });
  });

  it('accepts the bottom of the AEGIS bounds and the top of the Philia\'s, every committed Philia team back aboard', async () => {
    await philiaRecordHeldBeforeLock();

    await expect(settle(settlementPayload([{ ...aegisResult, securityTeams: 2, craftSecurityTeams: { philia: 3 } }])))
      .resolves.toMatchObject({ status: 'committed' });

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(shipTeams('aegis')).toBe(2);
    expect(cargo('philia')).toEqual({ securityTeams: 3, food: 1 });
  });

  it('lets a settlement lose the AEGIS teams kept aboard only to the Militia Leader\'s front-line dice', async () => {
    dockedCraftFixture();
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(1);
    unreadableTeams('philia');
    await lifecycle();
    expect((fields(attackPath).resolutionBlocker as Fields).settlementTargets).toMatchObject([{ holders: [
      { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 1, max: 4, bounded: true }, { id: 'philia' }] }]);
    const before = snapshotDocs();

    await expect(settle(settlementPayload([{ ...aegisResult, securityTeams: 0 }])))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/AEGIS[^.]*1 to 4 Security Teams/) });
    expect([...testState.documents]).toEqual(before);

    await settle(settlementPayload([{ ...aegisResult, securityTeams: 1, militiaLeaderKilled: true }]));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(shipTeams('aegis')).toBe(1);
  });

  it('accepts any count for a holder nothing bounds, keeps the teams aboard it can read, and marks it unbounded in the settlement and its audit', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    const choices = fields(attackPath).boardingDefenceChoices as Record<string, Fields>;
    patch(attackPath, { boardingDefenceChoices: { aegis: { ...choices.aegis, craftAvailableBefore: { philia: 'three' } } } });
    unreadableTeams('philia');
    await lifecycle();
    expect((fields(attackPath).resolutionBlocker as Fields).settlementTargets).toEqual([{ targetShipId: 'aegis',
      boardingParties: 20, craftIds: ['pallas', 'philia'], holders: [
        { kind: 'ship', id: 'aegis', teamsNow: 2, committed: null, min: 2, max: 99, allReturned: null, bounded: false },
        { kind: 'craft', id: 'pallas', teamsNow: 0, committed: null, min: 0, max: 99, allReturned: null, bounded: false },
        { kind: 'craft', id: 'philia', teamsNow: null, committed: null, min: 0, max: 99, allReturned: null, bounded: false },
      ] }]);
    const before = snapshotDocs();
    await expect(settle(settlementPayload([{ ...aegisResult, securityTeams: 1, craftSecurityTeams: { pallas: 0, philia: 3 } }])))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/AEGIS[^.]*2 to 99 Security Teams/) });
    expect([...testState.documents]).toEqual(before);
    const payload = settlementPayload([{ ...aegisResult, securityTeams: 4, craftSecurityTeams: { pallas: 0, philia: 3 } }]);

    await settle(payload);

    const recorded = { securityTeamsBounded: false, securityTeamsMin: 2, securityTeamsMax: 99, securityTeamsAfter: 4,
      craft: [{ shuttleId: 'pallas', securityTeamsBounded: false, securityTeamsAfter: 0 },
        { shuttleId: 'philia', securityTeamsBounded: false, securityTeamsMin: 0, securityTeamsMax: 99, securityTeamsAfter: 3 }] };
    expect(fields(attackPath)).toMatchObject({ status: 'resolved', boardingSettlement: { targets: [recorded] } });
    expect(fields(`${attackPath}/audit/${payload.requestId as string}`)).toMatchObject({ targets: [recorded] });
    expect(cargo('philia')).toEqual({ securityTeams: 3, food: 1 });
  });

  // #596 round 2 (review S2): a settled boarding says what it did to each holder's Security Teams, on the receipt row
  // and in the attack results every member reads, and names a Militia front-line death settled at the table.
  const settledLines = () => (fields(attackPath).memberResults as Fields[])
    .filter((line) => typeof line.sourceId === 'string' && (line.sourceId as string).startsWith('boarding-holder-'));

  it('records each holder\'s settled Security Teams on the receipt row and tells the table what changed', async () => {
    await philiaRecordHeldBeforeLock();

    await settle(settlementPayload([aegisResult]));

    expect(fields(attackPath).calculationReceipt).toMatchObject({ boarding: [{ target: 'aegis', securityTeams: 3,
      securityCasualties: 2, frontLineDice: 0, militiaLeaderKilled: false, settledByFacilitator: true,
      settledSecurityTeams: [{ holder: 'ship', committed: 2, before: 4, after: 3 },
        { holder: 'philia', committed: 1, before: 3, after: 2 }] }] });
    expect(settledLines()).toEqual([
      expect.objectContaining({ sourceId: 'boarding-holder-aegis', targetId: 'aegis',
        contactReference: 'AEGIS Security Teams', outcome: { securityCasualties: 1 },
        effect: 'AEGIS: Security Teams 4 before the boarding, 3 after, settled at the table' }),
      expect.objectContaining({ sourceId: 'boarding-holder-philia', targetId: 'aegis',
        contactReference: 'F.S. Philia Security Teams', outcome: { securityCasualties: 1 },
        effect: 'F.S. Philia, docked at the AEGIS: Security Teams 3 before the boarding, 2 after, settled at the table' }),
    ]);
  });

  it('adds no holder line for a holder the settlement left as it was before the boarding', async () => {
    await philiaRecordHeldBeforeLock();

    await settle(settlementPayload([{ ...aegisResult, securityTeams: 4, craftSecurityTeams: { philia: 3 } }]));

    expect(settledLines()).toEqual([]);
    expect((fields(attackPath).memberResults as Fields[])).toContainEqual(expect.objectContaining({
      sourceId: 'wolf-boarding', effect: '2 surviving parties deal damage; the facilitator settled this boarding at ' +
        'the table: no Security Teams lost' }));
  });

  it('records the Militia Leader\'s front-line dice and death on a settled receipt row and in the attack results', async () => {
    dockedCraftFixture();
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(1);
    unreadableTeams('philia');
    await lifecycle();

    await settle(settlementPayload([{ ...aegisResult, securityTeams: 1, militiaLeaderKilled: true }]));

    expect(fields(attackPath).calculationReceipt).toMatchObject({ boarding: [{ target: 'aegis', frontLineDice: 1,
      militiaLeaderKilled: true, securityCasualties: 4,
      settledSecurityTeams: [{ holder: 'ship', before: 4, after: 1 }, { holder: 'philia', before: 3, after: 2 }] }] });
    expect(settledLines()).toContainEqual(expect.objectContaining({ sourceId: 'boarding-holder-front-line',
      contactReference: 'Rosal Militia Leader',
      effect: 'Rosal Militia Leader front line: 1 die, settled at the table; the Militia Leader died on the front line' }));
  });

  it('says a holder whose count before the boarding cannot be read ends with the count the table left it', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    const choices = fields(attackPath).boardingDefenceChoices as Record<string, Fields>;
    patch(attackPath, { boardingDefenceChoices: { aegis: { ...choices.aegis, craftAvailableBefore: { philia: 'three' } } } });
    unreadableTeams('philia');
    await lifecycle();

    await settle(settlementPayload([{ ...aegisResult, securityTeams: 4, craftSecurityTeams: { pallas: 0, philia: 3 } }]));

    expect(fields(attackPath).calculationReceipt).toMatchObject({ boarding: [{ settledSecurityTeams: [
      { holder: 'ship', committed: null, before: null, after: 4 }, { holder: 'pallas', committed: null, before: null, after: 0 },
      { holder: 'philia', committed: null, before: null, after: 3 }] }] });
    expect((fields(attackPath).memberResults as Fields[])).toContainEqual(expect.objectContaining({
      sourceId: 'wolf-boarding', effect: '2 surviving parties deal damage; the facilitator settled this boarding at ' +
        'the table and set each Security Team count the table reached',
      outcome: { damage: 2, survivingBoardingParties: 2, boarderCasualties: 18 } }));
    expect(settledLines()).toContainEqual(expect.objectContaining({ sourceId: 'boarding-holder-philia', outcome: {},
      effect: 'F.S. Philia, docked at the AEGIS: 3 Security Teams after the boarding, settled at the table' }));
  });

  // #596 round 3 (re-check R2-N2): an unreadable Militia choice widens only the AEGIS lower bound, by up to 3
  // front-line dice, and keeps its top at every committed team back aboard (the reviewer's probe P12, lifted).
  it('lets an unreadable Militia choice reach every AEGIS team kept aboard, keeps the AEGIS top bound and marks it unbounded', async () => {
    dockedCraftFixture();
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(1);
    const militia = fields(attackPath).boardingMilitiaChoices as Record<string, Fields>;
    patch(attackPath, { boardingMilitiaChoices: { aegis: { ...militia.aegis, militiaFrontLineDice: 'one' } } });
    unreadableTeams('philia');
    await lifecycle();
    expect((fields(attackPath).resolutionBlocker as Fields).settlementTargets).toMatchObject([{ holders: [
      { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 0, max: 4, allReturned: 4, bounded: false },
      { id: 'philia', bounded: true }] }]);
    const before = snapshotDocs();

    await expect(settle(settlementPayload([{ ...aegisResult, securityTeams: 5 }])))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/AEGIS[^.]*0 to 4 Security Teams/) });
    expect([...testState.documents]).toEqual(before);
    await settle(settlementPayload([{ ...aegisResult, securityTeams: 0 }]));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', boardingSettlement: { targets: [{
      securityTeamsMin: 0, securityTeamsMax: 4, securityTeamsBounded: false, securityTeamsAfter: 0 }] } });
    expect(shipTeams('aegis')).toBe(0);
  });

  // #596 round 3 (re-check R2-N2): teams added to the AEGIS after the commit stay out of the front line's reach.
  it('keeps AEGIS teams added after the commit out of the Militia front line\'s reach', async () => {
    dockedCraftFixture();
    militiaAboard();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ securityTeams: 3, craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    await militiaRisk(2);
    aegisOwnTeams(3);
    unreadableTeams('philia');
    await lifecycle();
    expect((fields(attackPath).resolutionBlocker as Fields).settlementTargets).toMatchObject([{ holders: [
      { kind: 'ship', id: 'aegis', teamsNow: 3, committed: 3, min: 2, max: 6, bounded: true }, { id: 'philia' }] }]);
    const before = snapshotDocs();

    await expect(settle(settlementPayload([{ ...aegisResult, securityTeams: 1 }])))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/AEGIS[^.]*2 to 6 Security Teams/) });
    expect([...testState.documents]).toEqual(before);
    await settle(settlementPayload([{ ...aegisResult, securityTeams: 2 }]));

    expect(shipTeams('aegis')).toBe(2);
  });

  // #596 round 2 (review S3): the settlement's authority checks each have a row of their own. The first three are the
  // reviewer's probes P5, P7 and P6, lifted as rows.
  it('refuses a settlement at a stale or a future revision of the attack, and changes nothing', async () => {
    const held = await philiaRecordHeldBeforeLock();
    const before = snapshotDocs();

    for (const expectedRevision of [(held.revision as number) - 1, (held.revision as number) + 1]) {
      await expect(settle(settlementPayload([aegisResult], { expectedRevision })))
        .rejects.toMatchObject({ code: 'failed-precondition' });
    }

    expect([...testState.documents]).toEqual(before);
  });

  it('refuses a settlement once the held record reads again and the boarding moved on past the hold, and changes nothing', async () => {
    const held = await philiaRecordHeldBeforeLock();
    patch(sessionPath, { shuttleCargo: { philia: { securityTeams: 2, food: 1 } } });
    await recheck(held.revision as number);
    const moved = fields(attackPath);
    expect(moved.status).toBe('declared');
    expect(moved.resolutionBlocker).toMatchObject({ cause: 'boarding-stored-record' });
    expect((moved.resolutionBlocker as Fields).revision).toBeLessThan(moved.revision as number);
    const before = snapshotDocs();

    await expect(settle(settlementPayload([aegisResult]))).rejects.toMatchObject({ code: 'failed-precondition' });

    expect([...testState.documents]).toEqual(before);
  });

  it('offers and accepts the Wolf Commander\'s 2 extra parties in a Commander-led boarding, and refuses one more', async () => {
    dockedCraftFixture();
    await special('commander-1', { kind: 'commander', targetShipId: 'aegis' }, 'settle-commander');
    const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1'));
    if (view.type !== 'wolf-boarding-special-choice-view' || view.choice.kind !== 'relocation') throw new Error('Expected relocation');
    await special('xo-1', { kind: 'relocation', craftId: 'pallas', targetShipId: null,
      expectedControlRevision: view.choice.controlRevision }, 'settle-no-relocation');
    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: { philia: 1 } }), 'xo-1'));
    unreadableTeams('philia');
    await lifecycle();
    expect(fields(attackPath).resolutionBlocker).toMatchObject({ cause: 'boarding-stored-record',
      settlementTargets: [{ targetShipId: 'aegis', boardingParties: 22 }] });
    const before = snapshotDocs();

    await expect(settle(settlementPayload([{ ...aegisResult, survivingBoardingParties: 23 }])))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(before);
    await settle(settlementPayload([{ ...aegisResult, survivingBoardingParties: 22 }]));

    expect(fields(attackPath)).toMatchObject({ status: 'resolved', calculationReceipt: { boarding: [{ target: 'aegis',
      boardingParties: 22, survivingBoardingParties: 22, damage: 22, settledByFacilitator: true }] } });
  });

  it('advances the AEGIS action revision with the settlement, so a resource step sent before it is refused', async () => {
    await philiaRecordHeldBeforeLock();
    const revisionBefore = ((fields(sessionPath).vesselActionRevisions as Fields | undefined)?.aegis as number | undefined) ?? 0;

    await settle(settlementPayload([aegisResult]));

    expect(((fields(sessionPath).vesselActionRevisions as Fields).aegis as number)).toBeGreaterThan(revisionBefore);
    await expect(adjustShipResource.run(request({ sessionId: 's1', instanceId: 'gm-instance', shipId: 'aegis',
      resourceId: 'securityTeams', delta: 1, requestId: 'settle-stale-resource-step', expectedRevision: revisionBefore },
    'gm-1') as Parameters<typeof adjustShipResource.run>[0])).resolves.toMatchObject({ status: 'stale' });
    expect(shipTeams('aegis')).toBe(3);
  });

  // #596 (risk review S4b): the craft's holder is told when the host crew commits its teams to a boarding defence,
  // and how many came back, on the craft's own record, which reaches whoever reads the craft.
  const boardingNotice = (shuttleId: string) =>
    ((fields(sessionPath).shuttleBoardingDefence ?? {}) as Record<string, Fields>)[shuttleId];

  it('tells the craft\'s holder its teams went to the boarded ship\'s defence, then how many came back', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    await commitWolfBoardingDefenceChoice.run(request(defencePayload(), 'xo-1'));

    expect(boardingNotice('philia')).toMatchObject({ attackId: 'wolf-attack-test-1', turn: 1, shipId: 'aegis',
      committed: 2, status: 'committed' });
    expect(boardingNotice('pallas')).toBeUndefined();

    // Defence dice in team order: the AEGIS's two teams, then the Philia's two. The Philia's first team rolls a 1.
    nextDice(6, 6, 1, 6);
    await lifecycle();
    await passBoardingRerolls();
    await lifecycle();

    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    expect(boardingNotice('philia')).toMatchObject({ attackId: 'wolf-attack-test-1', turn: 1, shipId: 'aegis',
      committed: 2, status: 'resolved', lost: 1, returned: 1, securityTeamsAfter: 2 });
  });

  it('tells no craft\'s holder anything when the crew commits none of its teams', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();

    await commitWolfBoardingDefenceChoice.run(request(defencePayload({ craftSecurityTeams: {} }), 'xo-1'));

    expect(fields(sessionPath)).not.toHaveProperty('shuttleBoardingDefence');
  });

  it('tells the craft\'s holder its teams defended when the whole crew lost their fleet link', async () => {
    dockedCraftFixture();
    await skipCommanderAndRelocation();
    patch(`${sessionPath}/players/xo-1`, { connected: false });
    testState.documents.set(`${sessionPath}/seats/executive-officer`,
      { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });

    await lifecycle();

    expect(boardingNotice('philia')).toMatchObject({ attackId: 'wolf-attack-test-1', turn: 1, shipId: 'aegis',
      committed: 3, status: 'committed' });
  });

  it('tells the craft\'s holder the facilitator settled the boarding at the table, and its teams after', async () => {
    await philiaRecordHeldBeforeLock();

    await settle(settlementPayload([aegisResult]));

    expect(boardingNotice('philia')).toMatchObject({ attackId: 'wolf-attack-test-1', turn: 1, shipId: 'aegis',
      committed: 1, status: 'settled', securityTeamsAfter: 2 });
  });
});

// #596 (0.6.1 risk review B2): the hold's own remedy may hand a craft to a connected player waiting for a seat. When
// that player then drops, the lease sweep writes only `connected: false`, which reads the same as a Leave; the craft
// stays retained with them when the draw destroys its host. Adopted from the review's probe row C9, corrected.
it('#596 keeps a craft the hold remedy handed to a player waiting for a seat, who then dropped, in their retained custody',
  async () => {
    await holdWithRealPressOfficer(true);
    put(`${sessionPath}/players/wait-1`, { uid: 'wait-1', role: 'player', connected: true, seatId: null,
      activeConsoleRoleId: null, fleetGroupId: 'fleet-1' });
    await expect(transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'r2-c9-pallas',
      instanceId: 'gm-instance', shuttleId: 'pallas', action: 'handoff', targetUid: 'wait-1', expectedRevision: 0 }, 'gm-1')))
      .resolves.toMatchObject({ status: 'committed' });
    expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
    patch(`${sessionPath}/players/wait-1`, { connected: false });
    await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'r2-c9-press',
      instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'handoff', targetUid: 'press-1',
      expectedRevision: 2 }, 'gm-1'));
    expect(fields(attackPath)).toMatchObject({ status: 'resolved' });
    const session = fields(sessionPath);
    expect((session.shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'pallas')).toBeUndefined();
    expect((session.retainedShuttles as Fields | undefined)?.pallas).toMatchObject({ status: 'retained', holderUid: 'wait-1' });
  });

// #596 (0.6.2, 596-A11 on the Leave marker): a player who used Leave and has not come back carries the
// server's Leave marker for the connection they left at. A boarding that destroys Dione with the SNN Press
// shuttle aboard then completes: a craft the departed player held is unheld and parks on the nearest living
// ship of the group; a craft whose departed printed owner handed it to someone stays with that holder.
const LEFT = { role: 'player', connected: false, connectionGeneration: 2, leftSessionGeneration: 2,
  assignedRoleId: null, seatId: null, activeConsoleRoleId: null, replacementRoleId: null, fleetGroupId: 'fleet-1' };
async function dioneBoardingWithPressShuttle(pressControl: Fields) {
  let die = 0;
  const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
  const dioneRoster = wolfCombatRoster(dioneTargeting);
  patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
    step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
    rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
      targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
  await commitSpecialFixture('commander-ruling');
  const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
  patch(sessionPath, {
    shipDamage: { ...damage, dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId),
      destroyed: false } },
    shuttleDockings: [
      { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleVisitLog: [
      { id: 'initial-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
    ],
    shuttleControl: {
      pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo-1', holderUid: 'xo-1', revision: 0 },
      'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ...pressControl },
    },
  });
  patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });
}

it('#596 completes a boarding that destroys Dione with the SNN Press shuttle of a Press Officer who used Leave, parking it', async () => {
  await dioneBoardingWithPressShuttle({ ownerUid: 'press-1', holderUid: 'press-1', revision: 1 });
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', ...LEFT });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath).resolutionBlocker).toBeUndefined();
  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect((session.shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: true });
  expect(session.shuttleDockings).toEqual([
    { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' }),
  ]);
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('snn-press-shuttle');
});

it('#596 completes a boarding that destroys Dione while the Press Officer who owns the SNN Press shuttle used Leave, leaving it with its holder', async () => {
  await dioneBoardingWithPressShuttle({ ownerUid: 'press-1', holderUid: 'xo-1', revision: 2 });
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', ...LEFT });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect((session.shipDamage as Record<string, Fields>).dione).toMatchObject({ destroyed: true });
  expect((session.retainedShuttles as Record<string, Fields>)['snn-press-shuttle'])
    .toMatchObject({ status: 'retained', holderUid: 'xo-1', destroyedHostShipId: 'dione' });
});

// R2-N1 (the 0.6.1 re-check's probe R4): the departed player only held the craft; its printed owner is seated.
// In 0.6.0 the craft left with the departed holder, out of everyone's reach. Now it is unheld and parks.
it('#596 parks the SNN Press shuttle a departed non-owner held when Dione is destroyed, with its Press Officer seated', async () => {
  await dioneBoardingWithPressShuttle({ ownerUid: 'press-1', holderUid: 'left-1', revision: 3 });
  patch(sessionPath, { activeRoleIds: ['executive-officer', 'press-officer'] });
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: true,
    assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
  put(`${sessionPath}/players/left-1`, { uid: 'left-1', ...LEFT });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(fields(attackPath)).toMatchObject({ status: 'resolved', currentStep: 'resolved' });
  const session = fields(sessionPath);
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('snn-press-shuttle');
  expect(session.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' })]));
});

// R2-N1: after the departed non-owner's craft parks, the facilitator's Reclaim control hands it back to its
// seated printed owner.
it('#596 lets the facilitator reclaim the parked SNN Press shuttle of a departed non-owner for its seated Press Officer', async () => {
  await dioneBoardingWithPressShuttle({ ownerUid: 'press-1', holderUid: 'left-1', revision: 3 });
  patch(sessionPath, { activeRoleIds: ['executive-officer', 'press-officer'] });
  put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: true,
    assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
  put(`${sessionPath}/players/left-1`, { uid: 'left-1', ...LEFT });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const revision = ((fields(sessionPath).shuttleControl as Record<string, Fields>)['snn-press-shuttle']!.revision) as number;

  await transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-reclaim-parked-press',
    instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'reclaim', expectedRevision: revision }, 'gm-1'));

  expect((fields(sessionPath).shuttleControl as Record<string, Fields>)['snn-press-shuttle'])
    .toMatchObject({ ownerUid: 'press-1', holderUid: 'press-1' });
});

// R2-N1 (regression pin, recording what the lane found): a craft retained from a destroyed host has no dock,
// and every Shuttle control transfer moves a docked craft, so the facilitator cannot reclaim a retained craft,
// whoever holds it. The Leave marker's remedy is that a destruction no longer retains a craft with a holder who
// left: it parks, and the facilitator can reclaim it (the row above). A craft retained with a holder who left
// afterwards stays with them, as with any holder, and is theirs again if they rejoin. The transfer refuses and
// writes nothing.
it.each([
  ['who used Leave', LEFT],
  ['who is connected', { role: 'player', connected: true, fleetGroupId: 'fleet-1' }],
])('#596 refuses the facilitator a reclaim of a retained craft whose holder %s, writing nothing (regression pin)',
  async (_name, holderFields) => {
    await dioneBoardingWithPressShuttle({ ownerUid: 'press-1', holderUid: 'left-1', revision: 3 });
    const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
    // The Coordination Phase, when a facilitator's Shuttle control transfer is open outside a hold.
    patch(sessionPath, { activeRoleIds: ['executive-officer', 'press-officer'],
      turnPhase: { ...(fields(sessionPath).turnPhase as Fields),
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
      shipDamage: { ...damage, dione: { damagedSystemIds: [], destroyed: true } },
      shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' }],
      retainedShuttles: { 'snn-press-shuttle': { status: 'retained', shuttleId: 'snn-press-shuttle',
        ownerRoleId: 'press-officer', holderUid: 'left-1', destroyedHostShipId: 'dione', controlRevision: 3,
        retainedAt: '2026-10-03T12:05:00.000Z' } } });
    patch(attackPath, { status: 'resolved', currentStep: 'resolved' });
    put(`${sessionPath}/players/press-1`, { uid: 'press-1', role: 'player', connected: true,
      assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
    put(`${sessionPath}/players/left-1`, { uid: 'left-1', ...holderFields });
    const before = JSON.stringify(fields(sessionPath));

    await expect(transferShuttleControlCommand.run(request({ sessionId: 's1', requestId: 'gm-reclaim-retained-press',
      instanceId: 'gm-instance', shuttleId: 'snn-press-shuttle', action: 'reclaim', expectedRevision: 3 }, 'gm-1')))
      .rejects.toMatchObject({ code: 'failed-precondition', message: 'The shuttle has no unique current dock.' });
    expect(JSON.stringify(fields(sessionPath))).toBe(before);
  });

// #596 round 2 (risk review N4): regression pins for two custody edges a player who used Leave reaches only in a
// rare state, a departed record that still names a role (Leave keeps it while a replacement is pending). They pass
// on the lane's code and kill the review's surviving mutants RM10 and RM14.
const LEFT_KEEPING_ROLE = (roleId: string) => ({ role: 'player', connected: false, connectionGeneration: 2,
  leftSessionGeneration: 2, assignedRoleId: roleId, replacementStatus: 'pending', fleetGroupId: 'fleet-1' });

it('#596 keeps a recorded AEGIS captain swap from handing the Starlight to a Wing Commander who used Leave (regression pin)',
  async () => {
    let die = 0;
    const dioneTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => (die++ === 0 ? 1 : 0));
    const dioneRoster = wolfCombatRoster(dioneTargeting);
    patch(attackPath, { calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1,
      step: 'targeting', targeting: dioneTargeting }, combatRoster: dioneRoster,
      rangeReceipts: (fields(attackPath).rangeReceipts as Fields[]).map((range) => ({ ...range,
        targetSnapshot: dioneRoster.map(({ instanceId, target }) => ({ instanceId, target })) })) });
    await commitSpecialFixture('commander-ruling');
    const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
    patch(sessionPath, {
      activeRoleIds: ['admiral', 'wing-commander'],
      shipDamage: { ...damage,
        aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: false },
        dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId), destroyed: false } },
      shipMutinies: { aegis: { status: 'resolved', revision: 2, triggerUnrest: 8, triggeredAt: '2026-10-03T11:00:00.000Z',
        reduction: 2, recoveryRequestId: 'mutiny-recovery', recoveredAt: '2026-10-03T11:01:00.000Z' } },
      shipCommandCaptains: { aegis: 'former-wing' },
      shuttleDockings: [
        { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
        { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z' },
      ],
      shuttleVisitLog: [
        { id: 'initial-starlight', shuttleId: 'starlight', shipId: 'aegis', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
        { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' },
      ],
      shuttleControl: { starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'former-wing', holderUid: 'former-wing', revision: 0,
      } },
    });
    // The former Wing Commander now commands as Admiral; the former Admiral, now Wing Commander, used Leave.
    put(`${sessionPath}/players/former-wing`, { uid: 'former-wing', role: 'player', connected: true,
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1' });
    put(`${sessionPath}/players/former-admiral`, { uid: 'former-admiral', ...LEFT_KEEPING_ROLE('wing-commander') });
    patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione', 'icebreaker'],
      memberUids: ['xo-1', 'former-wing', 'former-admiral'],
      memberShipIds: { 'xo-1': 'aegis', 'former-wing': 'aegis', 'former-admiral': 'aegis' } });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    const session = fields(sessionPath);
    expect((session.shuttleControl as Record<string, Fields> | undefined)?.starlight?.holderUid).not.toBe('former-admiral');
    expect((session.retainedShuttles as Record<string, Fields> | undefined)?.starlight?.holderUid).not.toBe('former-admiral');
  });

it('#596 still names Reclaim control for a craft whose printed owner\'s role only a player who used Leave names (regression pin)',
  async () => {
    await commitSpecialFixture('commander-ruling');
    const aegisLeft = new Set(['armoured-hull-i', 'storage']);
    const damage = fields(sessionPath).shipDamage as Record<string, Fields>;
    patch(sessionPath, {
      activeRoleIds: ['executive-officer', 'press-officer'],
      shipDamage: { ...damage, aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
        .filter((systemId) => !aegisLeft.has(systemId)), destroyed: false } },
      shuttleDockings: [
        { shuttleId: 'pallas', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
        { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: '2026-10-03T12:00:00.000Z' },
      ],
      shuttleControl: { ...(fields(sessionPath).shuttleControl as Fields), 'snn-press-shuttle': {
        shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'commander-1',
        holderUid: 'commander-1', revision: 2 } },
    });
    put(`${sessionPath}/players/left-press`, { uid: 'left-press', ...LEFT_KEEPING_ROLE('press-officer') });
    patch(`${sessionPath}/fleetGroups/fleet-1`, { vesselIds: ['aegis', 'dione'] });
    entropy.randomInt.mockImplementation((_min: number, upperBound?: number) => (upperBound ?? 1) - 1);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    entropy.randomInt.mockReset().mockReturnValue(0);
    expect(fields(attackPath)).toMatchObject({ status: 'declared', resolutionBlocker: { step: 'boarding' } });
    const blocker = fields(attackPath).resolutionBlocker as Fields;
    expect(`${String(blocker.message)} ${String(blocker.remedy)}`).toMatch(/Reclaim control/);
    expect(`${String(blocker.message)} ${String(blocker.remedy)}`).not.toMatch(/Hand off control/);
  });
