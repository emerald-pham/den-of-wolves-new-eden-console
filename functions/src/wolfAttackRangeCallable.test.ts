import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firestoreEvent } from './testing/requests';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { firstTurnWolfAttackComposition } from './wolfAttackComposition';
import { wolfThreatComposition } from './wolfThreatProtocol';
import { wolfAttackCompositionForRule } from './wolfAttackPreparation';
import { CORE_WOLF_TARGET_RING, EXPANDED_WOLF_TARGET_RING } from './wolfCombatMath';
import { resolveLockedWolfRange, resolveWolfRange, resolveWolfTargeting, wolfCombatRoster, type WolfCombatShip } from './wolfCombatMath';
import { projectWolfAttackMemberView } from './wolfAttackAudience';

type Fields = Record<string, unknown>;

const testState = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const snapshot = (path: string) => {
    const value = documents.get(path);
    return { exists: value !== undefined, id: path.split('/').at(-1) ?? '', ref: { path },
      get: (field: string) => value?.[field], data: () => value };
  };
  const querySnapshot = (path: string) => ({ docs: [...documents.keys()]
    .filter((candidate) => candidate.startsWith(`${path}/`) &&
      !candidate.slice(path.length + 1).includes('/')).map(snapshot) });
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
  const remove = vi.fn((target: { path: string }) => documents.delete(target.path));
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '', get: async () => snapshot(path) });
  const collection = (path: string) => ({ path, get: async () => querySnapshot(path) });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, update, delete: remove }));
  return { documents, get, set, update, remove, runTransaction, db: { doc: ref, collection, runTransaction } };
});

const entropy = vi.hoisted(() => ({ randomInt: vi.fn() }));
vi.mock('node:crypto', async (importOriginal) => ({ ...await importOriginal(), ...entropy }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => testState.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  // #596 (0.6.3, R2-N4): a class, so a player's stored lease reads through `instanceof`; `now()` is unchanged.
  Timestamp: class Timestamp {
    static now() { return { toMillis: () => Date.now() }; }
    constructor(private readonly millis: number) {}
    toDate() { return new Date(this.millis); }
    toMillis() { return this.millis; }
  },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string) { super(message); } },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/firestore', () => ({
  onDocumentWritten: (_path: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }) }));

import {
  getWolfEscortRangeActionChoice,
  commitWolfEscortRangeActionChoice,
  getAegisEnrichedWarheadChoice,
  getAegisCommandAndControl,
  commitAegisEnrichedWarheadChoice,
  assignWolfRangeTargets,
  getAegisFighterWingLaunch,
  getWolfFighterRangeActionChoice,
  commitWolfFighterRangeActionChoice,
  launchAegisFighterWing,
  passWolfFighterLaunchChoice,
  commitWolfRangeActionChoice,
  getWolfRangeSupportActionChoice,
  commitWolfRangeSupportActionChoice,
  advanceWolfAttackLifecycle,
  getWolfRangeActionChoice,
  getWolfBoardingDefenceChoice,
  commitWolfBoardingDefenceChoice,
  getWolfBoardingSpecialChoice,
  commitWolfBoardingSpecialChoice,
  getWolfForceFieldChoice,
  commitWolfForceFieldChoice,
  applyWolfCommanderRangeTargetAdjustment,
  getWolfCommanderRangeTargetDial,
  getPdfFighterAceCombatView,
  getPdfFighterAcePermissionView,
  grantPdfFighterAcePermission,
  commitPdfFighterAceCombat,
  applyAegisCommandAndControl,
  passAegisCommandAndControl,
  launchPdfEscortWing as launchPdfEscortWingCommand,
  launchDioneMaliades,
  releaseWolfRangeLock,
} from './index';
import { initialFighterWingCounts } from './fighterWings';
import { beginPdfEscortWingAttack, initialPdfEscortWingState, launchPdfEscortWing } from './pdfEscortWingState';
import { initialMaliadesState, launchMaliades } from './maliadesState';
import { projectPdfEscortWingMemberView } from './pdfEscortWingProjection';
import { recommendedRoleIds } from './roleConfiguration';
import { planFleetTaxiTransfer } from './fleetGroupOperations';

const targeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => 0);

function request(data: Record<string, unknown>, uid = 'xo-1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function put(path: string, fields: Fields): void { testState.documents.set(path, { ...fields }); }

function resetFixture(): void {
  testState.documents.clear();
  testState.get.mockClear();
  testState.set.mockClear();
  testState.update.mockClear();
  testState.remove.mockClear();
  testState.runTransaction.mockClear();
  entropy.randomInt.mockReset().mockImplementation(() => 5);
  const roster = wolfCombatRoster(targeting);
  put('sessions/s1', {
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    activeRoleIds: ['executive-officer'],
    turnPhase: { turn: 1, teamPhaseEndsAt: '2026-10-02T12:00:00.000Z', openAirspaceEndsAt: '2026-10-02T12:10:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    maintenanceCycles: { aegis: { turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' },
      charges: ['missile-launchers', 'point-defence-lasers'], refuelled: [] } },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    shipUpgrades: { aegis: ['missile-launchers'] },
  });
  put('sessions/s1/players/xo-1', { uid: 'xo-1', role: 'player', connected: true,
    assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1'], memberShipIds: { 'xo-1': 'aegis' },
  });
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', currentStep: 'long-range', airspaceLocked: true,
    turn: 1, revision: 4, attackId: 'wolf-attack-test-1', deadlineAt: '2026-10-02T12:10:00.000Z',
    commanderRerollIndexes: [],
    preparation: { turn: 1, revision: 1, shipIds: [...firstTurnWolfAttackComposition().shipIds],
      targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting', targeting },
    combatRoster: roster,
    privateNotes: 'never returned to AEGIS',
  });
}

beforeEach(resetFixture);

function admitEscortRange(): void {
  const session = testState.documents.get('sessions/s1')!;
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const attackId = attack.attackId as string;
  const pdf = launchPdfEscortWing(beginPdfEscortWingAttack(initialPdfEscortWingState(), {
    expectedRevision: 0, attackId, attackCycle: 1,
  }), { expectedRevision: 0, launchAllowed: true, bayCharged: true, bayDamaged: false });
  const maliades = launchMaliades(initialMaliadesState(), { expectedRevision: 0, attackId, attackCycle: 1, launchAllowed: true });
  put('sessions/s1/serverState/pdfEscortWing', { ...pdf });
  put('sessions/s1', { ...session, maliadesState: maliades,
    activeRoleIds: ['executive-officer', 'refinery-124-pdf-colonel', 'dione-engineer'],
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'engineer-1', holderUid: 'engineer-1', revision: 0 } },
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false }, dione: { damagedSystemIds: [], destroyed: false } } });
  for (const [uid, roleId] of [['colonel-1', 'refinery-124-pdf-colonel'], ['engineer-1', 'dione-engineer']]) {
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true,
      assignedRoleId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1' });
  }
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: ['xo-1', 'colonel-1', 'engineer-1'],
    memberShipIds: { 'xo-1': 'aegis', 'colonel-1': 'refinery-124', 'engineer-1': 'dione' } });
  const targetSnapshot = (attack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'medium-range',
    battleTableCraftActions: [{ craftId: 'pdf-escort-fighter-wing', kind: 'fighter-wing', ownerRoleId: 'refinery-124-pdf-colonel' },
      { craftId: 'maliades', kind: 'shuttle', ownerRoleId: 'dione-engineer' }],
    launchedCraftIds: ['pdf-escort-fighter-wing', 'maliades'],
    fighterLaunchChoices: Object.fromEntries(['pdf-escort-fighter-wing', 'maliades'].map((sourceId) => [sourceId, {
      type: 'wolf-fighter-launch-choice', status: 'launched', sourceId, attackId, turn: 1, revision: 4,
      actorUid: sourceId === 'maliades' ? 'engineer-1' : 'colonel-1',
      actorRoleId: sourceId === 'maliades' ? 'dione-engineer' : 'refinery-124-pdf-colonel', requestId: `launch-${sourceId}`,
    }])),
    rangeReceipts: [{ range: 'long-range', targetSnapshot, targetShifts: [], dice: [], assignments: [],
      unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
      destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) }] });
}

it('records one private Commander target adjustment bound to the current attack and range', async () => {
  const attackPath = 'sessions/s1/wolfAttackState/current';
  const attack = testState.documents.get(attackPath)!;
  put(attackPath, { ...attack, currentStep: 'long-range' });
  put('sessions/s1/players/wolf-commander', {
    uid: 'wolf-commander', role: 'player', connected: true, replacementRoleId: 'wolf-commander',
  });

  const result = await applyWolfCommanderRangeTargetAdjustment.run(request({
    sessionId: 's1', requestId: 'commander-shift-long', attackId: attack.attackId,
    expectedTurn: 1, expectedRevision: 4, range: 'long-range', rosterIndex: 0, delta: 1,
  }, 'wolf-commander'));
  expect(result).toMatchObject({
    status: 'committed', type: 'wolf-commander-range-target-adjustment',
    turn: 1, attackId: attack.attackId, revision: 5, range: 'long-range', rosterIndex: 0,
    fromTarget: 'aegis', toTarget: 'dione', fromTargetNumber: 1, toTargetNumber: 2, delta: 1,
  });
  expect((testState.documents.get(attackPath)!.commanderRangeAdjustments as Fields)['long-range']).toMatchObject({
    attackId: attack.attackId, range: 'long-range', rosterIndex: 0,
    instanceId: '0:wolf-fighter-wing', shipId: 'wolf-fighter-wing',
    fromTarget: 'aegis', toTarget: 'dione', actorUid: 'wolf-commander',
  });
  expect(testState.documents.get(`${attackPath}/audit/commander-shift-long`)).toMatchObject({
    type: 'wolf-commander-range-target-adjustment', actorRoleId: 'wolf-commander',
    attackId: attack.attackId, range: 'long-range',
  });
  expect(testState.documents.get('sessions/s1/wolfAttackAudience/current')).toBeUndefined();
});

it('returns a private selected-group dial only to the current Wolf Commander', async () => {
  const attackPath = 'sessions/s1/wolfAttackState/current';
  const attack = testState.documents.get(attackPath)!;
  put(attackPath, {
    ...attack,
    currentStep: 'long-range',
    targetGroupId: 'fleet-1',
    targetGroupVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
  });
  put('sessions/s1/players/wolf-commander', {
    uid: 'wolf-commander', role: 'player', connected: true, replacementRoleId: 'wolf-commander',
  });
  put('sessions/s1/players/other', { uid: 'other', role: 'player', connected: true });
  const dial = await getWolfCommanderRangeTargetDial.run(request({ sessionId: 's1' }, 'wolf-commander'));
  expect(dial).toMatchObject({
    type: 'wolf-commander-range-target-dial-view', sessionId: 's1', attackId: attack.attackId,
    turn: 1, revision: 4, range: 'long-range', targetGroupId: 'fleet-1',
    adjustmentUsed: false,
  });
  expect(dial.ring).toEqual(CORE_WOLF_TARGET_RING.map((targetId, index) => ({ targetId, targetNumber: index + 1 })));
  expect(dial.ships).toContainEqual(expect.objectContaining({
    rosterIndex: 0, shipId: 'wolf-fighter-wing', currentTarget: 'aegis', currentTargetNumber: 1,
  }));
  expect(dial.ships).toHaveLength(firstTurnWolfAttackComposition().shipIds.length);
  expect(JSON.stringify(dial)).not.toMatch(/privateNotes|calculationReceipt|combatRoster/);
  await expect(getWolfCommanderRangeTargetDial.run(request({ sessionId: 's1' }, 'other')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(getWolfCommanderRangeTargetDial.run(request({ sessionId: 's1' }, 'xo-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('rejects a duplicate range use, stale attack, wrong role, and client-authored target outcome', async () => {
  const attackPath = 'sessions/s1/wolfAttackState/current';
  const attack = testState.documents.get(attackPath)!;
  put(attackPath, { ...attack, currentStep: 'long-range' });
  put('sessions/s1/players/wolf-commander', {
    uid: 'wolf-commander', role: 'player', connected: true, replacementRoleId: 'wolf-commander',
  });
  put('sessions/s1/players/old-wolf', {
    uid: 'old-wolf', role: 'player', connected: true, assignedRoleId: 'wolf-commander',
  });
  const payload = {
    sessionId: 's1', requestId: 'commander-shift-once', attackId: attack.attackId,
    expectedTurn: 1, expectedRevision: 4, range: 'long-range', rosterIndex: 0, delta: -1,
  };
  await applyWolfCommanderRangeTargetAdjustment.run(request(payload, 'wolf-commander'));
  const saved = testState.documents.get(attackPath)!;
  const writeCount = testState.set.mock.calls.length;
  await expect(applyWolfCommanderRangeTargetAdjustment.run(request({
    ...payload, requestId: 'commander-shift-repeat', expectedRevision: 5,
  }, 'wolf-commander'))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(applyWolfCommanderRangeTargetAdjustment.run(request({
    ...payload, requestId: 'commander-shift-stale', attackId: 'stale-attack', expectedRevision: 5,
  }, 'wolf-commander'))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(applyWolfCommanderRangeTargetAdjustment.run(request({
    ...payload, requestId: 'commander-shift-old-role', expectedRevision: 5,
  }, 'old-wolf'))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(applyWolfCommanderRangeTargetAdjustment.run(request({
    ...payload, requestId: 'commander-shift-forged', target: 'dione',
  }, 'wolf-commander'))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(testState.documents.get(attackPath)).toEqual(saved);
  expect(testState.set.mock.calls.length).toBe(writeCount);
});

function admitRangeSupportChoices(): void {
  const session = testState.documents.get('sessions/s1')!;
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const supportTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, EXPANDED_WOLF_TARGET_RING, () => 0);
  const supportRoster = wolfCombatRoster(supportTargeting);
  const targetSnapshot = supportRoster
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyReceipt = (range: string) => ({ range, targetSnapshot, targetShifts: [], dice: [], assignments: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) });
  put('sessions/s1', { ...session,
    activeVesselIds: [...(session.activeVesselIds as string[]), 'capybara'],
    expansion: 'capybara', playerCount: 19,
    activeRoleIds: ['executive-officer', 'icebreaker-miner', 'capybara-recycler', 'gorgoneion-captain'],
    shuttleFuelled: { highwall: true, boa: false },
    shuttleDockings: [
      { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: '2026-10-02T12:00:00.000Z' },
      { shuttleId: 'boa', shipId: 'capybara', dockedAt: '2026-10-02T12:00:00.000Z' },
    ],
    shuttleControl: {
      highwall: { shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'miner-1', holderUid: 'miner-1', revision: 2 },
      boa: { shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'recycler-1', holderUid: 'recycler-1', revision: 3 },
    },
    shuttleCargo: { boa: { scrap: 3 } }, capybaraEnabled: true,
    smallShipStates: { gorgoneion: { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1000, unrest: 0, cycle: { step: 5, revision: 4, results: { '4': 'Reactor charged.' },
        charges: ['missile-array'], turn: 1 } } },
  });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    vesselIds: [...(group.vesselIds as string[]), 'capybara'],
    memberUids: ['xo-1', 'miner-1', 'recycler-1', 'gorg-captain-1'],
    memberShipIds: { 'xo-1': 'aegis', 'miner-1': 'icebreaker', 'recycler-1': 'capybara', 'gorg-captain-1': 'aegis' },
  });
  put('sessions/s1/players/miner-1', { uid: 'miner-1', role: 'player', connected: true,
    assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/recycler-1', { uid: 'recycler-1', role: 'player', connected: true,
    assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/gorg-captain-1', { uid: 'gorg-captain-1', role: 'player', connected: true,
    assignedRoleId: 'gorgoneion-captain', replacementRoleId: 'gorgoneion-captain', fleetGroupId: 'fleet-1' });
  const emptyLong = emptyReceipt('long-range');
  const emptyMedium = emptyReceipt('medium-range');
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'short-range', revision: 7,
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      targeting: supportTargeting }, combatRoster: supportRoster,
    battleTableCraftActions: [
      { craftId: 'highwall', kind: 'shuttle', ownerRoleId: 'icebreaker-miner' },
      { craftId: 'boa', kind: 'shuttle', ownerRoleId: 'capybara-recycler' },
    ], rangeReceipts: [emptyLong, emptyMedium] });
}

it('returns only safe escort contacts and operational durability to the assigned current role', async () => {
  admitEscortRange();
  const pdf = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range' }, 'colonel-1'));
  expect(pdf).toMatchObject({ type: 'wolf-fighter-range-action-view', wingId: 'pdf-escort-fighter-wing',
    wingLabel: 'P.D.F. Escort Fighter Wing', launched: true, fighters: [{ fighterIndex: 0 }, { fighterIndex: 1 }, { fighterIndex: 2 }, { fighterIndex: 3 }] });
  expect(Object.keys(pdf).sort()).toEqual(['type', 'sessionId', 'attackId', 'turn', 'revision', 'wingId', 'wingLabel', 'range', 'choiceStatus', 'fighters', 'targets', 'launched'].sort());
  expect(pdf.targets[0]).toEqual({ instanceId: 'contact-1', label: 'Wolf contact 1', targetNumber: 1 });
  const m = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: 'maliades', range: 'medium-range' }, 'engineer-1'));
  expect(m).toMatchObject({ type: 'dione-maliades-range-action-view', damage: 0, destroyed: false, launched: true });
  expect(JSON.stringify(m)).not.toMatch(/privateNotes|wolf-ship|mediumAction|selfDamage|dice/);
  await expect(getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: 'maliades', range: 'medium-range' }, 'xo-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('commits fixed escort actions once, resolves no early dice, and rejects stale, forged and changed-authority requests', async () => {
  admitEscortRange();
  entropy.randomInt.mockClear();
  const payload = { sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range',
    requestId: 'escort-medium-test', expectedTurn: 1, expectedRevision: 4,
    actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }] };
  const result = await commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1'));
  expect(result).toMatchObject({ type: 'wolf-escort-range-action-choice', status: 'committed', sourceId: 'pdf-escort-fighter-wing', actionCount: 1, revision: 5 });
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')?.escortRangeChoices)
    .toMatchObject({ 'medium-range': { 'pdf-escort-fighter-wing': { actions: [{ fighterIndex: 0, kind: 'attack', targetInstanceId: wolfCombatRoster(targeting)[0]!.instanceId }] } } });
  await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1'))).resolves.toMatchObject({ status: 'replayed', revision: 5 });
  await expect(commitWolfEscortRangeActionChoice.run(request({ ...payload, requestId: 'escort-medium-stale' }, 'colonel-1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(commitWolfEscortRangeActionChoice.run(request({ ...payload, requestId: 'escort-medium-forged', dice: [6] }, 'colonel-1'))).rejects.toMatchObject({ code: 'invalid-argument' });
  const colonel = testState.documents.get('sessions/s1/players/colonel-1')!;
  put('sessions/s1/players/colonel-1', { ...colonel, assignedRoleId: 'refinery-124-engineer' });
  await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1'))).rejects.toMatchObject({ code: 'permission-denied' });
});

it('requires current Maliades custody and rejects duplicate attack/shift targets without any writes', async () => {
  admitEscortRange();
  const payload = { sessionId: 's1', sourceId: 'maliades', range: 'medium-range', requestId: 'maliades-range-test', expectedTurn: 1, expectedRevision: 4,
    actions: [{ kind: 'attack', targetContactId: 'contact-1' }, { kind: 'target-shift', targetContactId: 'contact-1', shift: -1 }] };
  await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'engineer-1'))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(testState.update).not.toHaveBeenCalled();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shuttleControl: { maliades: { ...(session.shuttleControl as Record<string, Fields>).maliades, holderUid: 'xo-1', revision: 1 } } });
  await expect(getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: 'maliades', range: 'medium-range' }, 'engineer-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(testState.update).not.toHaveBeenCalled();
});

it('joins committed PDF and Maliades Medium attacks into one EO lock and one range receipt', async () => {
  admitEscortRange();
  entropy.randomInt.mockClear();
  const pdfView = await getWolfEscortRangeActionChoice.run(request({
    sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range',
  }, 'colonel-1'));
  const pdfChoice = await commitWolfEscortRangeActionChoice.run(request({
    sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range', requestId: 'pdf-medium-aggregate',
    expectedTurn: 1, expectedRevision: pdfView.revision,
    actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }],
  }, 'colonel-1'));
  expect(pdfChoice).toMatchObject({ choiceStatus: 'pending-resolution', actionCount: 1 });
  expect(entropy.randomInt).not.toHaveBeenCalled();

  const maliadesView = await getWolfEscortRangeActionChoice.run(request({
    sessionId: 's1', sourceId: 'maliades', range: 'medium-range',
  }, 'engineer-1'));
  const maliadesChoice = await commitWolfEscortRangeActionChoice.run(request({
    sessionId: 's1', sourceId: 'maliades', range: 'medium-range', requestId: 'maliades-medium-aggregate',
    expectedTurn: 1, expectedRevision: maliadesView.revision,
    actions: [{ kind: 'attack', targetContactId: 'contact-2' }],
  }, 'engineer-1'));
  expect(maliadesChoice).toMatchObject({ choiceStatus: 'pending-resolution', actionCount: 1 });
  expect(entropy.randomInt).not.toHaveBeenCalled();

  const eoView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }, 'xo-1'));
  expect(eoView.eligibleActions.map(({ actionId }: { actionId: string }) => actionId)).not.toEqual(expect.arrayContaining([
    'pdf-escort-wing-medium-0', 'maliades-medium-0',
  ]));
  const committed = await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'eo-medium-aggregate', expectedTurn: 1, expectedRevision: eoView.revision,
    range: 'medium-range', actionIds: [],
  }, 'xo-1'));
  expect(committed).toMatchObject({ choiceStatus: 'passed', currentStep: 'short-range' });
  expect(committed.hitSlots.map(({ actionId }: { actionId: string }) => actionId)).toEqual([
    'pdf-escort-wing-medium-0', 'maliades-medium-0',
  ]);
  expect(entropy.randomInt).toHaveBeenCalledTimes(2);
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(attack.rangeReceipts).toMatchObject([
    expect.objectContaining({ range: 'long-range' }),
    expect.objectContaining({ range: 'medium-range', dice: [
      expect.objectContaining({ actionId: 'pdf-escort-wing-medium-0', rolls: [6], successes: 1 }),
      expect.objectContaining({ actionId: 'maliades-medium-0', rolls: [6], successes: 1 }),
    ] }),
  ]);
  expect(testState.documents.get('sessions/s1/serverState/pdfEscortWing'))
    .toMatchObject({ mediumResolved: true, losses: 0 });
  expect(testState.documents.get('sessions/s1')?.maliadesState)
    .toMatchObject({ medium: { attack: { targetId: expect.any(String), hit: true } }, damage: 0 });
});

it('lets the current Wing Commander launch each charged, operational AEGIS bay independently', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha', 'fighter-bay-bravo'] } },
    fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const view = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(view).toMatchObject({ type: 'aegis-fighter-wing-launch-view', wingId: 'fighter-wing-alpha',
    fighters: 4, launched: false, eligible: true });
  expect(view).not.toHaveProperty('reason');
  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'xo-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });

  const launched = await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'launch-alpha-1',
    expectedTurn: 1, expectedRevision: view.revision, expectedWingRevision: view.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(launched).toMatchObject({ status: 'committed', wingId: 'fighter-wing-alpha', launched: true });
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.aegisFighterWingState).toMatchObject({
    attackId: 'wolf-attack-test-1', cycle: 1,
    wings: {
      'fighter-wing-alpha': { fighters: 4, launched: true },
      'fighter-wing-bravo': { fighters: 4, launched: false },
    },
  });
  const replay = await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'launch-alpha-1',
    expectedTurn: 1, expectedRevision: view.revision, expectedWingRevision: view.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(replay).toMatchObject({ status: 'replayed', launched: true });
  expect(state.revision).toBe(5);
});

it('keeps a committed Bravo launch readable as launched after targeting while a passed Alpha stays passed', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha', 'fighter-bay-bravo'] } },
    fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });

  await expect(passWolfFighterLaunchChoice.run(request({ sessionId: 's1', requestId: 'pass-alpha-1',
    sourceId: 'fighter-wing-alpha', expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 }, 'wc-1')))
    .resolves.toMatchObject({ status: 'committed', sourceId: 'fighter-wing-alpha', choiceStatus: 'passed', revision: 5 });
  const bravo = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-bravo' }, 'wc-1'));
  expect(bravo).toMatchObject({ wingId: 'fighter-wing-bravo', eligible: true, launched: false, revision: 5 });
  await expect(launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'launch-bravo-1',
    expectedTurn: 1, expectedRevision: bravo.revision, expectedWingRevision: bravo.wingRevision,
    wingId: 'fighter-wing-bravo' }, 'wc-1'))).resolves.toMatchObject({
    status: 'committed', wingId: 'fighter-wing-bravo', launched: true, eligible: false, reason: 'already-launched',
    revision: 6, wingRevision: bravo.wingRevision + 1,
  });

  const launchedState = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...launchedState, currentStep: 'long-range' });

  const bravoAfterTargeting = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-bravo' }, 'wc-1'));
  expect(bravoAfterTargeting).toEqual({
    type: 'aegis-fighter-wing-launch-view', sessionId: 's1', wingId: 'fighter-wing-bravo', turn: 1,
    attackId: 'wolf-attack-test-1', revision: launchedState.revision, wingRevision: bravo.wingRevision + 1, fighters: 4,
    launched: true, eligible: false, choiceStatus: 'launched', reason: 'waiting',
  });
  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .resolves.toMatchObject({ launched: false, eligible: false, choiceStatus: 'passed', reason: 'waiting' });
});

it('commits an explicit Short subset for a launched wing without drawing its rolls early', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session,
    activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha', 'fighter-bay-bravo'],
    } },
    fighterWingCounts: initialFighterWingCounts(),
  });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const launched = await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'launch-alpha-short',
    expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0, wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(launched).toMatchObject({ launched: true });
  const stateAfterLaunch = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...stateAfterLaunch, currentStep: 'short-range' });
  const roster = stateAfterLaunch.combatRoster as Array<Fields>;
  const startSnapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  put('sessions/s1/wolfAttackState/current', {
    ...testState.documents.get('sessions/s1/wolfAttackState/current'),
    rangeReceipts: ['long-range', 'medium-range'].map((range) => ({
      range, targetSnapshot: startSnapshot, targetShifts: [], dice: [], assignments: [],
      unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
      destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])),
    })),
  });

  const view = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'short-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(view).toMatchObject({ type: 'wolf-fighter-range-action-view', range: 'short-range',
    wingId: 'fighter-wing-alpha', fighters: [{ fighterIndex: 0 }, { fighterIndex: 1 }, { fighterIndex: 2 }, { fighterIndex: 3 }] });
  await expect(getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'short-range',
    sourceId: 'fighter-wing-alpha' }, 'xo-1'))).rejects.toMatchObject({ code: 'permission-denied' });
  const randomCallsBeforeChoice = entropy.randomInt.mock.calls.length;
  await expect(commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'alpha-short-duplicate',
    expectedTurn: 1, expectedRevision: view.revision, range: 'short-range', sourceId: 'fighter-wing-alpha',
    fighterIndexes: [0, 0] }, 'wc-1'))).rejects.toMatchObject({ code: 'invalid-argument' });
  const result = await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'alpha-short-subset',
    expectedTurn: 1, expectedRevision: view.revision, range: 'short-range', sourceId: 'fighter-wing-alpha',
    fighterIndexes: [0, 2] }, 'wc-1'));
  expect(result).toMatchObject({ status: 'committed', choiceStatus: 'pending-resolution', selectedFighterIndexes: [0, 2] });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')?.fighterRangeChoices)
    .toMatchObject({ 'short-range': { 'fighter-wing-alpha': { fighterIndexes: [0, 2] } } });
  expect(entropy.randomInt).toHaveBeenCalledTimes(randomCallsBeforeChoice);
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')?.currentStep).toBe('short-range');
  const revisionAfterChoice = testState.documents.get('sessions/s1/wolfAttackState/current')?.revision;
  await expect(commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'alpha-short-subset',
    expectedTurn: 1, expectedRevision: view.revision, range: 'short-range', sourceId: 'fighter-wing-alpha',
    fighterIndexes: [0, 2] }, 'wc-1'))).resolves.toMatchObject({ status: 'replayed', selectedFighterIndexes: [0, 2] });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')?.revision).toBe(revisionAfterChoice);
  expect(entropy.randomInt).toHaveBeenCalledTimes(randomCallsBeforeChoice);
});

it('resolves an explicit whole-wing Medium pass without dice and advances the range', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha'],
    } },
    fighterWingCounts: initialFighterWingCounts(),
  });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });

  const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  const launch = await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'medium-pass-launch',
    expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(launch).toMatchObject({ status: 'committed', launched: true });

  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (launchedAttack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'medium-range',
    rangeReceipts: [emptyLongReceipt] });
  const view = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  entropy.randomInt.mockClear();
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'medium-pass-choice',
    expectedTurn: 1, expectedRevision: view.revision, range: 'medium-range', sourceId: 'fighter-wing-alpha',
    actions: [] }, 'wc-1'));

  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(resolved.currentStep).toBe('short-range');
  expect((resolved.aegisFighterWingState as Fields).wings).toMatchObject({
    'fighter-wing-alpha': { mediumResolved: true, fighters: 4, losses: 0 },
  });
  expect((resolved.rangeReceipts as Array<Fields>).at(-1)).toMatchObject({ range: 'medium-range', dice: [],
    assignments: [], targetShifts: [] });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

it('rolls committed fighter Medium attacks against the chosen Wolf contact and records the receipt', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields, charges: ['fighter-bay-alpha'],
    } }, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'medium-attack-launch',
    expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));

  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (launchedAttack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'medium-range',
    rangeReceipts: [emptyLongReceipt] });
  const view = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  entropy.randomInt.mockClear().mockReturnValue(5);
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'medium-attack-choice',
    expectedTurn: 1, expectedRevision: view.revision, range: 'medium-range', sourceId: 'fighter-wing-alpha',
    actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: view.targets[0]!.instanceId }] }, 'wc-1'));

  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(resolved.currentStep).toBe('short-range');
  expect((resolved.combatRoster as Array<Fields>)[0]).toMatchObject({ damageTaken: 1, destroyed: true });
  expect((resolved.rangeReceipts as Array<Fields>).at(-1)).toMatchObject({
    range: 'medium-range',
    dice: [{ actionId: 'aegis-alpha-wing-medium-0', sourceId: 'aegis-alpha-wing', rolls: [6], successes: 1, damage: 1 }],
    assignments: [{ actionId: 'aegis-alpha-wing-medium-0', targetInstanceIds: [(resolved.combatRoster as Array<Fields>)[0]!.instanceId] }],
    damageByInstance: { [(resolved.combatRoster as Array<{ instanceId: string }>)[0]!.instanceId]: 1 },
  });
  expect(entropy.randomInt).toHaveBeenCalledTimes(1);
});

it('replays two independently chosen Medium shifts on one Wolf contact in source order', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha', 'fighter-bay-bravo'],
    } }, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  for (const wingId of ['fighter-wing-alpha', 'fighter-wing-bravo'] as const) {
    const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId }, 'wc-1'));
    await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: `shift-launch-${wingId}`,
      expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
      wingId }, 'wc-1'));
  }
  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (launchedAttack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'medium-range',
    rangeReceipts: [emptyLongReceipt] });

  const alphaView = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'shift-alpha',
    expectedTurn: 1, expectedRevision: alphaView.revision, range: 'medium-range', sourceId: 'fighter-wing-alpha',
    actions: [{ fighterIndex: 0, kind: 'target-shift', targetContactId: alphaView.targets[0]!.instanceId, shift: -1 }],
  }, 'wc-1'));
  const bravoView = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-bravo' }, 'wc-1'));
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'shift-bravo',
    expectedTurn: 1, expectedRevision: bravoView.revision, range: 'medium-range', sourceId: 'fighter-wing-bravo',
    actions: [{ fighterIndex: 0, kind: 'target-shift', targetContactId: bravoView.targets[0]!.instanceId, shift: 1 }],
  }, 'wc-1'));

  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (resolved.rangeReceipts as Array<Fields>).at(-1)!;
  expect(resolved.currentStep).toBe('short-range');
  expect((resolved.combatRoster as Array<Fields>)[0]!.target).toBe('aegis');
  expect(receipt.targetSnapshot).toHaveLength((resolved.combatRoster as Array<Fields>).length);
  expect((receipt.targetSnapshot as Array<Fields>)[0]!.target).toBe('aegis');
  expect(receipt.targetShifts).toEqual([
    { sourceId: 'aegis-alpha-wing', choiceIndex: 0, rosterIndex: 0, shift: -1, fromDie: 1, toDie: 0 },
    { sourceId: 'aegis-bravo-wing', choiceIndex: 0, rosterIndex: 0, shift: 1, fromDie: 0, toDie: 7 },
  ]);
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

it('applies the Wing Commander Medium target and shift choices inside the EO range transaction', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha'],
    } }, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'eo-medium-wing-launch',
    expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));

  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (launchedAttack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'medium-range',
    rangeReceipts: [emptyLongReceipt] });

  const fighterView = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  const attackedContact = fighterView.targets[0]!.instanceId;
  const chosenTarget = (testState.documents.get('sessions/s1/wolfAttackState/current')!.combatRoster as Array<{ instanceId: string; target: string }>)[
    Number(attackedContact.replace('contact-', '')) - 1]!;
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'eo-medium-wing-choice',
    expectedTurn: 1, expectedRevision: fighterView.revision, range: 'medium-range', sourceId: 'fighter-wing-alpha',
    actions: [
      { fighterIndex: 0, kind: 'attack', targetContactId: attackedContact },
      { fighterIndex: 1, kind: 'target-shift', targetContactId: attackedContact, shift: 1 },
    ] }, 'wc-1'));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.currentStep).toBe('medium-range');

  const eoView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const weaponActionId = 'aegis-missile-launchers-medium';
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'eo-medium-weapons-lock',
    expectedTurn: 1, expectedRevision: eoView.revision, range: 'medium-range', actionIds: [weaponActionId] }));
  expect(locked).toMatchObject({ hitSlots: [
    { actionId: weaponActionId, count: 5 },
  ] });
  expect(locked).toMatchObject({ choiceStatus: 'targets-required', currentStep: 'medium-range' });
  const targetView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const assigned = await assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'eo-medium-weapons-assign',
    expectedTurn: 1, expectedRevision: targetView.revision, range: 'medium-range', assignments: [
      { actionId: weaponActionId, contactIds: ['contact-1', 'contact-2', 'contact-3', 'contact-4', 'contact-5'] },
    ] }));
  expect(assigned).toMatchObject({ currentStep: 'short-range', committedContacts: 6 });
  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (resolved.rangeReceipts as Array<Fields>).at(-1)!;
  expect(resolved.currentStep).toBe('short-range');
  expect(receipt.dice).toEqual(expect.arrayContaining([
    expect.objectContaining({ actionId: 'aegis-alpha-wing-medium-0', sourceId: 'aegis-alpha-wing', rolls: [6], successes: 1, damage: 1 }),
    expect.objectContaining({ actionId: weaponActionId, sourceId: 'aegis-missile-launchers', successes: 5, damage: 5 }),
  ]));
  expect(receipt).toMatchObject({
    assignments: expect.arrayContaining([
      { actionId: 'aegis-alpha-wing-medium-0', targetInstanceIds: [chosenTarget.instanceId] },
      expect.objectContaining({ actionId: weaponActionId, targetInstanceIds: expect.arrayContaining([chosenTarget.instanceId]) }),
    ]),
    targetShifts: [{ sourceId: 'aegis-alpha-wing', choiceIndex: 1, rosterIndex: Number(attackedContact.replace('contact-', '')) - 1,
      shift: 1 }],
  });
  const resolvedTarget = (resolved.combatRoster as Array<Fields>).find(({ instanceId }) => instanceId === chosenTarget.instanceId)!;
  expect(resolvedTarget).toMatchObject({ damageTaken: 2 });
  expect(resolvedTarget.target).not.toBe(chosenTarget.target);
  const memberResults = resolved.memberResults as Array<Fields>;
  expect(memberResults.find(({ sourceId }) => sourceId === 'aegis-alpha-wing')).toMatchObject({
    targetId: resolvedTarget.target, effect: 'Alpha Fighter Wing attack hit', outcome: { damage: 1 },
  });
  expect(memberResults.find(({ sourceId, contactReference }) => sourceId === 'aegis-missile-launchers' &&
    contactReference === `Wolf contact ${Number(attackedContact.replace('contact-', ''))}`)).toMatchObject({
    targetId: resolvedTarget.target, effect: 'medium range AEGIS weapon hit', outcome: { damage: 1 },
  });
  expect(entropy.randomInt).toHaveBeenCalledTimes(6);
});

it('commits a fighter-only Medium target shift in the EO pass receipt', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha'],
    } }, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'eo-shift-only-wing-launch',
    expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));

  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (launchedAttack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'medium-range',
    rangeReceipts: [emptyLongReceipt] });
  const fighterView = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  const shiftedContact = fighterView.targets[0]!.instanceId;
  const shiftedIndex = Number(shiftedContact.replace('contact-', '')) - 1;
  const startingTarget = (testState.documents.get('sessions/s1/wolfAttackState/current')!.combatRoster as Array<Fields>)[
    shiftedIndex]!.target;
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'eo-shift-only-wing-choice',
    expectedTurn: 1, expectedRevision: fighterView.revision, range: 'medium-range', sourceId: 'fighter-wing-alpha',
    actions: [{ fighterIndex: 0, kind: 'target-shift', targetContactId: shiftedContact, shift: 1 }],
  }, 'wc-1'));

  const eoView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const passed = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'eo-shift-only-pass',
    expectedTurn: 1, expectedRevision: eoView.revision, range: 'medium-range', actionIds: [] }));
  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (resolved.rangeReceipts as Array<Fields>).at(-1)!;
  expect(passed.choiceStatus).toBe('passed');
  expect(receipt).toMatchObject({ range: 'medium-range', dice: [], assignments: [], targetShifts: [
    { sourceId: 'aegis-alpha-wing', choiceIndex: 0, rosterIndex: shiftedIndex, shift: 1 },
  ] });
  expect((resolved.combatRoster as Array<Fields>)[shiftedIndex]!.target).not.toBe(startingTarget);
});

it('keeps a launched wing pending at Medium Range while its assigned commander is disconnected', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields, charges: ['fighter-bay-alpha'],
    } }, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'offline-medium-launch',
    expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));

  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (launchedAttack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'medium-range',
    rangeReceipts: [emptyLongReceipt] });
  const commander = testState.documents.get('sessions/s1/players/wc-1')!;
  put('sessions/s1/players/wc-1', { ...commander, connected: false });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'medium-range', rangeReceipts: [expect.objectContaining({ range: 'long-range' })],
  });
});

it('holds completed targeting until each eligible AEGIS Fighter Bay is launched or passed', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha', 'fighter-bay-bravo'] } },
    fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'targeting',
  });
});

it.each([undefined, { aegis: { turn: 1, step: 7, revision: 2, results: {},
  charges: ['fighter-bay-alpha', 'fighter-bay-bravo'], refuelled: [] } }])(
  'reports destroyed AEGIS bays unavailable in a later cycle without requiring new maintenance: %j', async maintenanceCycles => {
    const session = testState.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, currentTurn: 2, activeRoleIds: ['wing-commander'], maintenanceCycles,
      turnPhase: { ...(session.turnPhase as Fields), turn: 2 }, fighterWingCounts: initialFighterWingCounts(),
      shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } } });
    const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    put('sessions/s1/wolfAttackState/current', { ...attack, turn: 2, currentStep: 'targeting',
      preparation: { ...(attack.preparation as Fields), turn: 2 },
      calculationReceipt: { ...(attack.calculationReceipt as Fields), turn: 2 } });
    put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
      assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
    const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
    put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: ['wc-1'], memberShipIds: { 'wc-1': 'aegis' } });
    for (const wingId of ['fighter-wing-alpha', 'fighter-wing-bravo']) {
      await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId }, 'wc-1')))
        .resolves.toMatchObject({ eligible: false, launched: false, reason: 'destroyed' });
      await expect(launchAegisFighterWing.run(request({ sessionId: 's1', wingId, requestId: `wrecked-${wingId}`,
        expectedTurn: 2, expectedRevision: 4, expectedWingRevision: 0 }, 'wc-1')))
        .rejects.toMatchObject({ code: 'failed-precondition' });
    }
    expect(entropy.randomInt).not.toHaveBeenCalled();
    expect(testState.update).not.toHaveBeenCalled();
    expect(testState.set).not.toHaveBeenCalled();
  });

it('auto-advances a destroyed AEGIS past ranges before current-cycle maintenance exists', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, currentTurn: 2, activeRoleIds: [], maintenanceCycles: {},
    turnPhase: { ...(session.turnPhase as Fields), turn: 2 },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } } });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, turn: 2, currentStep: 'long-range', revision: 4,
    preparation: { ...(attack.preparation as Fields), turn: 2 },
    calculationReceipt: { ...(attack.calculationReceipt as Fields), turn: 2 } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'medium-range', revision: 5,
    rangeDecisions: { 'long-range': { status: 'auto-passed', range: 'long-range' } },
  });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/auto-long-range-2'))
    .toMatchObject({ type: 'wolf-range-automatic-no-action', range: 'long-range', toStep: 'medium-range' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

it('keeps an assigned offline Wing Commander choice pending and accepts a reconnect retry', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session,
    activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      turn: 1, step: 7, revision: 3, results: { '5': 'Reactor powered up.' },
      charges: ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha', 'fighter-bay-bravo'], refuelled: [],
    } },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    fighterWingCounts: initialFighterWingCounts(),
  });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting', revision: 4 });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: false,
    assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: null,
    fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'targeting', revision: 4,
  });
  expect((testState.documents.get('sessions/s1/wolfAttackState/current')!.fighterLaunchChoices as Fields | undefined)?.['fighter-wing-alpha'])
    .toBeUndefined();

  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    fleetGroupId: 'fleet-1' });
  const view = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(view).toMatchObject({ eligible: true, launched: false, revision: 4, wingRevision: 0 });
  const payload = { sessionId: 's1', requestId: 'reconnect-launch-alpha', expectedTurn: 1,
    expectedRevision: 4, expectedWingRevision: 0, wingId: 'fighter-wing-alpha' };
  await expect(launchAegisFighterWing.run(request(payload, 'wc-1'))).resolves.toMatchObject({
    status: 'committed', choiceStatus: 'launched', launched: true,
  });
  await expect(launchAegisFighterWing.run(request(payload, 'wc-1'))).resolves.toMatchObject({
    status: 'replayed', choiceStatus: 'launched', launched: true,
  });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'targeting', fighterLaunchChoices: {
      'fighter-wing-alpha': { sourceId: 'fighter-wing-alpha', status: 'launched', actorUid: 'wc-1' },
    },
  });
});

function wingCommanderWithOnlyAlphaCharged(): void {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session,
    activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      turn: 1, step: 7, revision: 3, results: { '5': 'Reactor powered up.' },
      charges: ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha'], refuelled: [],
    } },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    fighterWingCounts: initialFighterWingCounts(),
  });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting', revision: 4 });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
}

it('accepts a fighter launch read just before the server made another source\'s automatic choice (#601)', async () => {
  wingCommanderWithOnlyAlphaCharged();
  const view = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  expect(view).toMatchObject({ eligible: true, revision: 4 });

  // The uncharged Bravo bay cannot launch, so the server records its choice
  // automatically. Nothing the Wing Commander was shown about Alpha changed.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    revision: 5, fighterLaunchChoices: { 'fighter-wing-bravo': { status: 'unavailable', actorUid: 'server' } },
  });

  const payload = { sessionId: 's1', requestId: 'alpha-after-auto-bravo', expectedTurn: 1,
    expectedRevision: 4, expectedWingRevision: view.wingRevision, wingId: 'fighter-wing-alpha' };
  await expect(launchAegisFighterWing.run(request(payload, 'wc-1'))).resolves.toMatchObject({
    status: 'committed', choiceStatus: 'launched', revision: 6,
  });
  // The exact retry is still a replay of that one launch.
  await expect(launchAegisFighterWing.run(request(payload, 'wc-1'))).resolves.toMatchObject({
    status: 'replayed', choiceStatus: 'launched',
  });
});

it('still refuses a fighter choice when its own source or another player changed the attack (#601)', async () => {
  wingCommanderWithOnlyAlphaCharged();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  // Bravo itself was decided automatically: a pass composed before that is stale.
  await expect(passWolfFighterLaunchChoice.run(request({ sessionId: 's1', requestId: 'bravo-pass-after-auto',
    sourceId: 'fighter-wing-bravo', expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 }, 'wc-1')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/stale.*refresh/i) });

  // A revision a player committed is never treated as an automatic choice.
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, revision: 6 });
  await expect(launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'alpha-after-player-change',
    expectedTurn: 1, expectedRevision: 5, expectedWingRevision: 0, wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/stale.*refresh/i) });
});

it('refuses a fighter choice composed before an automatic record of a real launch (server review 14)', async () => {
  wingCommanderWithOnlyAlphaCharged();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  // The server's automatic record for Bravo is a recovered real launch, not an unavailable bay.
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const choices = attack.fighterLaunchChoices as Record<string, Fields>;
  put('sessions/s1/wolfAttackState/current', { ...attack, fighterLaunchChoices: { ...choices,
    'fighter-wing-bravo': { ...choices['fighter-wing-bravo'], status: 'launched',
      reason: 'recovered-authoritative-launch' } } });

  await expect(launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'alpha-after-auto-launch',
    expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0, wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/stale.*refresh/i) });
});

it('locks the selected Short fighter subset with the EO range pass and applies losses once', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields, charges: ['fighter-bay-alpha'],
    } }, fighterWingCounts: initialFighterWingCounts() });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: ['xo-1', 'wc-1'],
    memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  put('sessions/s1/wolfAttackState/current', {
    ...testState.documents.get('sessions/s1/wolfAttackState/current')!, currentStep: 'targeting',
  });
  const launchView = await getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1'));
  await launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'launch-alpha-short-batch',
    expectedTurn: 1, expectedRevision: launchView.revision, expectedWingRevision: launchView.wingRevision,
    wingId: 'fighter-wing-alpha' }, 'wc-1'));

  const launchedAttack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const roster = launchedAttack.combatRoster as Array<Fields>;
  const targetSnapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyReceipt = (range: string) => ({ range, targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) });
  put('sessions/s1/wolfAttackState/current', { ...launchedAttack, currentStep: 'short-range',
    rangeReceipts: [emptyReceipt('long-range'), emptyReceipt('medium-range')] });
  const ready = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'short-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', requestId: 'select-alpha-short-subset',
    expectedTurn: 1, expectedRevision: ready.revision, range: 'short-range', sourceId: 'fighter-wing-alpha',
    fighterIndexes: [0, 1, 2],
  }, 'wc-1'));
  const choiceRevision = (testState.documents.get('sessions/s1/wolfAttackState/current')!.revision as number);
  entropy.randomInt.mockReset().mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValueOnce(2);
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'lock-alpha-short-subset',
    expectedTurn: 1, expectedRevision: choiceRevision, range: 'short-range', actionIds: [],
  }));
  expect(locked).toMatchObject({ choiceStatus: 'targets-required', hitSlots: [
    { actionId: 'aegis-alpha-wing-short-0', count: 0 },
    { actionId: 'aegis-alpha-wing-short-1', count: 0 },
    { actionId: 'aegis-alpha-wing-short-2', count: 1 },
  ] });
  const lockedState = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const assigned = await assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'assign-alpha-short-subset',
    expectedTurn: 1, expectedRevision: locked.revision, range: 'short-range', assignments: [
      { actionId: 'aegis-alpha-wing-short-0', contactIds: [] },
      { actionId: 'aegis-alpha-wing-short-1', contactIds: [] },
      { actionId: 'aegis-alpha-wing-short-2', contactIds: ['contact-1'] },
    ],
  }));
  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (resolved.rangeReceipts as Array<Fields>).at(-1)!;
  expect(assigned).toMatchObject({ currentStep: 'boarding', committedContacts: 1 });
  expect(receipt).toMatchObject({
    dice: [
      { actionId: 'aegis-alpha-wing-short-0', rolls: [1], successes: 0, damage: 0 },
      { actionId: 'aegis-alpha-wing-short-1', rolls: [2], successes: 0, damage: 0 },
      { actionId: 'aegis-alpha-wing-short-2', rolls: [3], successes: 1, damage: 1 },
    ],
    assignments: [
      { actionId: 'aegis-alpha-wing-short-0', targetInstanceIds: [] },
      { actionId: 'aegis-alpha-wing-short-1', targetInstanceIds: [] },
      { actionId: 'aegis-alpha-wing-short-2', targetInstanceIds: [roster[0]!.instanceId] },
    ],
  });
  expect(resolved.aegisFighterWingState).toMatchObject({
    wings: { 'fighter-wing-alpha': { fighters: 2, losses: 2, shortResolved: true } },
  });
  expect(testState.documents.get('sessions/s1')!.fighterWingCounts).toMatchObject({
    'fighter-wing-alpha': { count: 2, revision: 1 },
    'fighter-wing-bravo': { count: 4, revision: 0 },
  });
  expect(entropy.randomInt).toHaveBeenCalledTimes(3);
  expect(lockedState.rangeDecisions).toMatchObject({ 'short-range': { actionIds: [
    'aegis-alpha-wing-short-0', 'aegis-alpha-wing-short-1', 'aegis-alpha-wing-short-2',
  ] } });
});

it('returns only current source-derived actions and opaque target contacts to the entitled Executive Officer', async () => {
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view).toMatchObject({
    type: 'wolf-range-action-choice-view', sessionId: 's1', turn: 1, revision: 4,
    range: 'long-range', currentStep: 'long-range', choiceStatus: 'pending',
    eligibleActions: [{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers', range: 'long-range' }],
  });
  expect(view).not.toHaveProperty('privateNotes');
  expect(view).not.toHaveProperty('targeting');
  expect(view).not.toHaveProperty('combatRoster');
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }, 'other')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('publishes a private GM decision summary with configured-but-disconnected roles distinct from unavailable actions', async () => {
  put('sessions/s1/players/wolf-commander-1', {
    uid: 'wolf-commander-1', role: 'player', replacementRoleId: 'wolf-commander', connected: false,
  });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    decisionSummary: {
      commander: { status: 'pending', actors: [{ uid: 'wolf-commander-1', connected: false }] },
      commandAndControl: { status: 'waiting-for-commander', reason: 'waiting-for-commander' },
      forceField: { status: 'not-needed' },
    },
  });
  const summary = testState.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummary as Fields;
  expect(summary).not.toHaveProperty('rolls');
  expect(summary).not.toHaveProperty('composition');
});

it('denies the EO range projection after the current berth moves away from AEGIS', async () => {
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberShipIds: { 'xo-1': 'dione' } });

  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('denies use/pass writes after the EO has taxied away from AEGIS', async () => {
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberShipIds: { 'xo-1': 'dione' } });

  await expect(commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'taxied-eo-pass', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: [],
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(testState.documents.has('sessions/s1/commandReceipts/taxied-eo-pass')).toBe(false);
});

it('locks one server-generated Long Range attack once and assigns it without rerolling', async () => {
  const choice = await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-1', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  expect(choice).toMatchObject({ status: 'committed', choiceStatus: 'targets-required', hitSlots: [{ actionId: 'aegis-missile-launchers-long', count: 1 }] });
  expect(choice).not.toHaveProperty('rolls');
  expect(entropy.randomInt).not.toHaveBeenCalled();

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.rangeDecisions).toMatchObject({
    'long-range': { status: 'locked', actionIds: ['aegis-missile-launchers-long'], lock: { range: 'long-range' } },
  });
  const lockedRevision = state.revision as number;
  const applied = await assignWolfRangeTargets.run(request({
    sessionId: 's1', requestId: 'target-long-1', expectedTurn: 1, expectedRevision: lockedRevision,
    range: 'long-range', assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }],
  }));
  expect(applied).toMatchObject({ status: 'committed', type: 'wolf-range-target-assignment', currentStep: 'medium-range' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
  const after = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(after.rangeReceipts).toEqual(expect.arrayContaining([expect.objectContaining({ range: 'long-range' })]));
  expect(after.revision).toBe(lockedRevision + 1);
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/target-long-1'))
    .toMatchObject({ type: 'wolf-range-target-assignment', fromStep: 'long-range', toStep: 'medium-range' });
});

// 635-A2: the Battle Sheet changes hands after its dice were locked. The rules
// roll a range's damage and then choose targets, so the new operator chooses
// the targets for the dice already rolled, as the former one would have.
it('#635 lets the new Battle Sheet operator assign the dice a former operator locked', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-635-handover', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  testState.documents.delete('sessions/s1/players/xo-1');
  put('sessions/s1/players/xo-2', { uid: 'xo-2', role: 'player', connected: true,
    assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-1' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: ['xo-2'], memberShipIds: { 'xo-2': 'aegis' } });

  // The range waits on the new operator, so the facilitator sees no hold and cannot release it.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const waiting = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(waiting.decisionSummary).toMatchObject({ range: { range: 'long-range', status: 'targets-required' } });
  expect((waiting.decisionSummary as { range: Fields }).range).not.toHaveProperty('reason');
  await expect(releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-while-operated', expectedTurn: 1,
    expectedRevision: waiting.revision as number, range: 'long-range',
  }, 'gm-1'))).rejects.toMatchObject({ code: 'failed-precondition',
    message: expect.stringMatching(/locked range/i) });

  const assigned = await assignWolfRangeTargets.run(request({
    sessionId: 's1', requestId: 'new-operator-assign', expectedTurn: 1, expectedRevision: waiting.revision as number,
    range: 'long-range', assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }],
  }, 'xo-2'));
  expect(assigned).toMatchObject({ status: 'committed', fromStep: 'long-range', currentStep: 'medium-range',
    committedContacts: 1 });
  // The dice already rolled land; none is drawn again.
  expect(entropy.randomInt).not.toHaveBeenCalled();
  const after = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(after.rangeReceipts).toEqual([expect.objectContaining({ range: 'long-range',
    assignments: [{ actionId: 'aegis-missile-launchers-long', targetInstanceIds: [expect.any(String)] }] })]);
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/new-operator-assign'))
    .toMatchObject({ type: 'wolf-range-target-assignment', actorUid: 'xo-2', actorRoleId: 'executive-officer',
      lockActorUid: 'xo-1' });
});

// 635-A2: when nobody operates the Battle Sheet, nobody can choose targets, so
// the facilitator's release resolves the locked dice with no targets.
it('#635 lets the facilitator release a range whose locked dice nobody operates the Battle Sheet to assign', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-635', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  const lockedRevision = testState.documents.get('sessions/s1/wolfAttackState/current')!.revision as number;
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  const release = (uid: string, requestId: string, expectedRevision = lockedRevision) => releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId, expectedTurn: 1, expectedRevision, range: 'long-range',
  }, uid));

  // While the locking operator still operates the Battle Sheet, the facilitator cannot take the choice away.
  await expect(release('gm-1', 'release-too-early')).rejects.toMatchObject({ code: 'failed-precondition' });

  // The operator leaves and nobody else operates the Battle Sheet.
  testState.documents.delete('sessions/s1/players/xo-1');
  put('sessions/s1/players/crew-1', { uid: 'crew-1', role: 'player', connected: true });

  // The facilitator's attack summary names the hold.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(held.decisionSummary).toMatchObject({
    range: { range: 'long-range', status: 'targets-required', reason: 'lock-holder-not-operator' },
  });
  const heldRevision = held.revision as number;

  // Only a verified facilitator releases it.
  await expect(release('crew-1', 'release-by-player', heldRevision))
    .rejects.toMatchObject({ code: 'permission-denied' });
  const released = await release('gm-1', 'release-635', heldRevision);
  expect(released).toMatchObject({ status: 'committed', fromStep: 'long-range', currentStep: 'medium-range',
    committedContacts: 0 });
  // The locked dice resolve with no target assignment, and no die is drawn again.
  expect(entropy.randomInt).not.toHaveBeenCalled();
  const after = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(after.currentStep).toBe('medium-range');
  expect(after.combatRoster).toEqual(held.combatRoster);
  expect(after.rangeReceipts).toEqual([expect.objectContaining({ range: 'long-range',
    assignments: [{ actionId: 'aegis-missile-launchers-long', targetInstanceIds: [] }],
    destroyedInstanceIds: [] })]);
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/release-635'))
    .toMatchObject({ type: 'wolf-range-lock-release', actorUid: 'gm-1', fromStep: 'long-range', toStep: 'medium-range',
      lockActorUid: 'xo-1' });
});

// Table parity C3: at the table everyone sees the AEGIS dice. When the facilitator
// releases a range nobody can assign, the attacked part is told how many locked
// AEGIS hits went unassigned, and why, instead of the hits vanishing silently.
it('#635 tells the attacked part how many locked AEGIS hits a range release left unassigned', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-c3', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  const locked = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const hits = (locked.hitSlots as Array<{ actionId: string; count: number }>)
    .find(({ actionId }) => actionId === 'aegis-missile-launchers-long')!.count;
  expect(hits).toBeGreaterThan(0);
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  testState.documents.delete('sessions/s1/players/xo-1');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  await releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-c3', expectedTurn: 1,
    expectedRevision: held.revision as number, range: 'long-range',
  }, 'gm-1'));

  const view = projectWolfAttackMemberView({ sessionId: 's1',
    state: testState.documents.get('sessions/s1/wolfAttackState/current'), serverTime: new Date().toISOString() });
  expect(view.results).toEqual([expect.objectContaining({
    range: 'long', sourceId: 'aegis-missile-launchers', targetId: null,
    contactReference: 'No Battle Sheet operator',
    effect: `${hits} locked AEGIS ${hits === 1 ? 'hit' : 'hits'} unassigned`,
    outcome: { damage: 0 },
  })]);
});

// 635-A2 (batch C risk review 2, R2-S1): Settings → Release role clears only
// the console, so the Executive Officer keeps the seat and still operates the
// Battle Sheet under #628. The choice of targets stays theirs: the facilitator
// cannot discard the rolled hits while they could return and assign them.
it('#635 refuses the range release while the seated operator who locked it has released the console', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-635-away', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  const seated = testState.documents.get('sessions/s1/players/xo-1')!;
  const awayFromConsole: Fields = { ...seated };
  delete awayFromConsole.activeConsoleRoleId;
  put('sessions/s1/players/xo-1', awayFromConsole);

  // The facilitator's summary names who holds the dice and that they are away
  // (batch C risk review 3, R3-S1), and the release is refused.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const waiting = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(waiting.decisionSummary).toMatchObject({ range: { range: 'long-range', status: 'targets-required',
    actors: [{ uid: 'xo-1', connected: true }], reason: 'lock-holder-away' } });
  await expect(releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-while-away', expectedTurn: 1,
    expectedRevision: waiting.revision as number, range: 'long-range',
  }, 'gm-1'))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'No locked range is waiting without a Battle Sheet operator.' });
  expect(testState.documents.has('sessions/s1/wolfAttackState/current/audit/release-while-away')).toBe(false);

  // The Executive Officer returns to the console and assigns the dice they rolled.
  put('sessions/s1/players/xo-1', seated);
  const assigned = await assignWolfRangeTargets.run(request({
    sessionId: 's1', requestId: 'returned-operator-assign', expectedTurn: 1,
    expectedRevision: waiting.revision as number,
    range: 'long-range', assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }],
  }));
  expect(assigned).toMatchObject({ status: 'committed', fromStep: 'long-range', committedContacts: 1 });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// 635-A2 (batch C risk review 3, R3-S1 and R3-N1): presence expiry keeps a
// valid seat and console binding, so a disconnected Executive Officer still
// holds the Battle Sheet and the release stays refused. The facilitator's
// summary names them and their absence. Kick refuses a disconnected player, so
// the facilitator's way forward is a replacement role: it frees the seat, the
// hold becomes the release's, and the release commits.
it('#635 names a disconnected seated operator who holds locked dice until a replacement role frees the release', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-635-offline', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  const seated = testState.documents.get('sessions/s1/players/xo-1')!;
  put('sessions/s1/players/xo-1', { ...seated, connected: false });
  const release = (requestId: string, expectedRevision: number) => releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId, expectedTurn: 1, expectedRevision, range: 'long-range',
  }, 'gm-1'));

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const waiting = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(waiting.decisionSummary).toMatchObject({ range: { range: 'long-range', status: 'targets-required',
    actors: [{ uid: 'xo-1', connected: false }], reason: 'lock-holder-away' } });
  await expect(release('release-while-offline', waiting.revision as number)).rejects.toMatchObject({
    code: 'failed-precondition', message: 'No locked range is waiting without a Battle Sheet operator.' });

  // The facilitator records the player removed and assigns a replacement role;
  // the assignment writes these fields to the player record.
  put('sessions/s1/players/xo-1', { ...seated, connected: false, replacementRoleId: 'comms-officer',
    replacementStatus: null, activeConsoleRoleId: null, seatId: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(held.decisionSummary).toMatchObject({ range: { range: 'long-range', status: 'targets-required',
    actors: [], reason: 'lock-holder-not-operator' } });
  await expect(release('release-after-replacement', held.revision as number)).resolves.toMatchObject({
    status: 'committed', fromStep: 'long-range', currentStep: 'medium-range', committedContacts: 0 });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// 635-A2 (batch C risk review 2, R2-S2): coverage for an existing guard. Only
// the player who locked the dice assigns them while they still operate the
// Battle Sheet; a second admitted operator of the same role is refused.
it('#635 refuses a second operator the dice another current operator locked', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-635-second', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  const lockedRevision = testState.documents.get('sessions/s1/wolfAttackState/current')!.revision as number;
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  seatAegisPlayer('xo-2', 'executive-officer');
  const assign = (uid: string, requestId: string) => assignWolfRangeTargets.run(request({
    sessionId: 's1', requestId, expectedTurn: 1, expectedRevision: lockedRevision, range: 'long-range',
    assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }],
  }, uid));

  await expect(assign('xo-2', 'second-operator-assign')).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'Commit the AEGIS use/pass choice before assigning targets.' });
  expect(testState.documents.has('sessions/s1/commandReceipts/second-operator-assign')).toBe(false);
  await expect(releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-while-locker-operates', expectedTurn: 1,
    expectedRevision: lockedRevision, range: 'long-range',
  }, 'gm-1'))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'No locked range is waiting without a Battle Sheet operator.' });

  await expect(assign('xo-1', 'locker-assign')).resolves.toMatchObject({ status: 'committed', committedContacts: 1 });
  const audit = testState.documents.get('sessions/s1/wolfAttackState/current/audit/locker-assign')!;
  expect(audit).toMatchObject({ type: 'wolf-range-target-assignment', actorUid: 'xo-1' });
  expect(audit).not.toHaveProperty('lockActorUid');
});

it('reconstructs a partially selected Medium Range lock after an entitled reconnect', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (attack.combatRoster as Array<{ instanceId: string; target: string }>).map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyLongReceipt = { range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', {
    ...attack, currentStep: 'medium-range', revision: 4, rangeReceipts: [emptyLongReceipt],
  });
  const initial = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(initial).toMatchObject({ eligibleActions: [
    { actionId: 'aegis-missile-launchers-medium' },
    { actionId: 'aegis-point-defence-lasers-medium' },
  ] });

  const locked = await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-medium-missiles-only', expectedTurn: 1, expectedRevision: 4,
    range: 'medium-range', actionIds: ['aegis-missile-launchers-medium'],
  }));
  expect(locked).toMatchObject({ choiceStatus: 'targets-required', hitSlots: [
    { actionId: 'aegis-missile-launchers-medium', count: 5 },
  ] });

  const reconnected = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(reconnected).toMatchObject({
    choiceStatus: 'targets-required',
    hitSlots: [{ actionId: 'aegis-missile-launchers-medium', count: 5 }],
  });
  expect(reconnected.hitSlots).not.toContainEqual(expect.objectContaining({ actionId: 'aegis-point-defence-lasers-medium' }));
});

it('rejects a range receipt whose pre-range target snapshot breaks target progression', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const roster = attack.combatRoster as Array<{ instanceId: string; target: string }>;
  const targetSnapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  targetSnapshot[0] = { ...targetSnapshot[0]!, target: targetSnapshot[0]!.target === 'aegis' ? 'dione' : 'aegis' };
  put('sessions/s1/wolfAttackState/current', {
    ...attack, currentStep: 'medium-range', revision: 4,
    rangeReceipts: [{ range: 'long-range', targetSnapshot, dice: [], assignments: [], targetShifts: [],
      unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
      destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) }],
  });

  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('accepts a contiguous legacy range prefix but rejects legacy receipts after a new snapshot', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (attack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const legacyLongReceipt = { range: 'long-range', dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) };
  const newLongReceipt = { ...legacyLongReceipt, targetSnapshot };
  const newMediumReceipt = { ...newLongReceipt, range: 'medium-range' };
  const legacyMediumReceipt = { ...legacyLongReceipt, range: 'medium-range' };

  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'short-range', revision: 4,
    rangeReceipts: [legacyLongReceipt, newMediumReceipt] });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    range: 'short-range', currentStep: 'short-range',
  });

  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'short-range', revision: 4,
    rangeReceipts: [newLongReceipt, legacyMediumReceipt] });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('caps excess server hits at the live distinct contacts and preserves the private full-hit receipt', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (attack.combatRoster as Array<{ instanceId: string; target: string }>).map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyRangeReceipt = (range: string) => ({ range, targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) });
  const roster = (attack.combatRoster as Array<Record<string, unknown>>).map((ship, index) => ({
    ...ship, destroyed: index !== 10,
  }));
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'medium-range', revision: 4, combatRoster: roster,
    rangeReceipts: [emptyRangeReceipt('long-range')] });

  const lock = await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-medium-overflow', expectedTurn: 1, expectedRevision: 4,
    range: 'medium-range', actionIds: ['aegis-missile-launchers-medium'],
  }));
  expect(lock.hitSlots).toEqual([{ actionId: 'aegis-missile-launchers-medium', count: 5, damagePerHit: 1 }]);
  const committed = await assignWolfRangeTargets.run(request({
    sessionId: 's1', requestId: 'assign-medium-overflow', expectedTurn: 1, expectedRevision: lock.revision,
    range: 'medium-range', assignments: [{ actionId: 'aegis-missile-launchers-medium', contactIds: ['contact-11'] }],
  }));

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (state.rangeReceipts as Array<Record<string, unknown>>).find(({ range }) => range === 'medium-range')!;
  expect(committed).toMatchObject({ currentStep: 'short-range', committedContacts: 1 });
  expect(receipt).toMatchObject({
    dice: [{ actionId: 'aegis-missile-launchers-medium', rolls: [6, 6, 6, 6, 6], successes: 5, damage: 5 }],
    assignments: [{ actionId: 'aegis-missile-launchers-medium', targetInstanceIds: ['10:wolf-assault-transport'] }],
    damageByInstance: { '10:wolf-assault-transport': 1 },
    unusedHitsByAction: [{ actionId: 'aegis-missile-launchers-medium', count: 4 }],
  });
  expect(entropy.randomInt).toHaveBeenCalledTimes(5);
});

it('commits an empty target assignment when Short Range has no legal live contacts', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (attack.combatRoster as Array<{ instanceId: string; target: string }>).map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyRangeReceipt = (range: string) => ({ range, targetSnapshot, dice: [], assignments: [], targetShifts: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map((target) => [target, 0])) });
  const roster = (attack.combatRoster as Array<Record<string, unknown>>).map((ship) => ({ ...ship, destroyed: true }));
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'short-range', revision: 4, combatRoster: roster,
    rangeReceipts: [emptyRangeReceipt('long-range'), emptyRangeReceipt('medium-range')] });

  const choice = await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-short-no-contact', expectedTurn: 1, expectedRevision: 4,
    range: 'short-range', actionIds: ['aegis-point-defence-lasers-short'],
  }));
  expect(choice.hitSlots).toEqual([{ actionId: 'aegis-point-defence-lasers-short', count: 2, damagePerHit: 1 }]);
  const committed = await assignWolfRangeTargets.run(request({
    sessionId: 's1', requestId: 'assign-short-no-contact', expectedTurn: 1, expectedRevision: choice.revision,
    range: 'short-range', assignments: [{ actionId: 'aegis-point-defence-lasers-short', contactIds: [] }],
  }));

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (state.rangeReceipts as Array<Record<string, unknown>>).find(({ range }) => range === 'short-range')!;
  expect(committed).toMatchObject({ currentStep: 'boarding', committedContacts: 0 });
  expect(receipt).toMatchObject({
    dice: [{ actionId: 'aegis-point-defence-lasers-short', rolls: [6, 6], successes: 2, damage: 2 }],
    assignments: [{ actionId: 'aegis-point-defence-lasers-short', targetInstanceIds: [] }],
    damageByInstance: {},
    unusedHitsByAction: [{ actionId: 'aegis-point-defence-lasers-short', count: 2 }],
  });
});

it('records an explicit range pass in the final receipt and member-safe results', async () => {
  const pass = await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'pass-long-1', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: [],
  }));
  expect(pass).toMatchObject({ status: 'committed', choiceStatus: 'passed' });
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.rangeReceipts).toEqual(expect.arrayContaining([expect.objectContaining({
    range: 'long-range', dice: [], assignments: [],
  })]));
  expect(state.memberResults).toEqual(expect.arrayContaining([expect.objectContaining({
    status: 'committed', range: 'long-range', sourceId: 'aegis-weapons',
    effect: 'AEGIS passed Long Range weapons', outcome: { damage: 0, destroyed: false },
  })]));
});

it('records an explicit pass, rejects stale/wrong-phase/wrong-actor writes, and honors pause', async () => {
  await expect(commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'stale-long', expectedTurn: 1, expectedRevision: 3,
    range: 'long-range', actionIds: [],
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'wrong-range', expectedTurn: 1, expectedRevision: 4,
    range: 'medium-range', actionIds: [],
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'wrong-user', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: [],
  }, 'other'))).rejects.toMatchObject({ code: 'permission-denied' });

  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, turnPhase: { ...session.turnPhase as Fields,
    timerPause: { reason: 'turn-interstitial', pausedAt: '2026-10-02T12:00:00.000Z', remainingMs: 5000 } } });
  await expect(commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'paused-long', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: [],
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(testState.documents.has('sessions/s1/commandReceipts/paused-long')).toBe(false);
});

it('opens Long Range automatically when targeting has no Commander and no available C&C choice', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting', revision: 4 });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range', revision: 5,
    commanderRerollCompletion: { status: 'no-commander', turn: 1, revision: 5, actorUid: 'server',
      requestId: 'wolf-no-commander-1' },
  });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/auto-targeting-1'))
    .toMatchObject({ type: 'wolf-attack-targeting-auto-advance', fromStep: 'targeting', toStep: 'long-range' });
});

it('continues a real five-ship targeting receipt into automatic unavailable EO ranges', async () => {
  const ring = CORE_WOLF_TARGET_RING.filter(target => target !== 'dione');
  const fiveTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, ring, () => 0);
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, playerCount: 8, expansion: 'base', dioneEnabled: false,
    activeVesselIds: [...ring], activeRoleIds: [] });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: [...ring], memberUids: ['xo-1'], memberShipIds: { 'xo-1': 'aegis' } });
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...state, currentStep: 'targeting', revision: 4,
    calculationReceipt: { ...state.calculationReceipt as Fields, targeting: fiveTargeting }, combatRoster: wolfCombatRoster(fiveTargeting) });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range', revision: 5 });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const continued = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(continued).toMatchObject({ currentStep: 'medium-range', revision: 6,
    rangeDecisions: { 'long-range': { status: 'unavailable', reason: 'no-configured-executive-officer' } } });
  expect(projectWolfAttackMemberView({ sessionId: 's1', state: continued, serverTime: new Date().toISOString() }).results).toHaveLength(1);
});

it('does not run automatic attack progression through any current session pause', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting', revision: 4 });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, turnPhase: { ...session.turnPhase as Fields,
    timerPause: { reason: 'turn-interstitial', pausedAt: '2026-10-02T12:00:00.000Z', remainingMs: 5000 } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ currentStep: 'targeting', revision: 4 });
});

it('marks a charged range unavailable and continues when the fleet configuration has no Executive Officer', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'long-range', revision: 4 });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: [] });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'medium-range', revision: 5,
    rangeDecisions: { 'long-range': { status: 'unavailable', reason: 'no-configured-executive-officer' } } });
  expect(testState.documents.get('sessions/s1')!.maintenanceCycles).toMatchObject({
    aegis: { charges: ['missile-launchers', 'point-defence-lasers'] },
  });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/auto-long-range-1'))
    .toMatchObject({ type: 'wolf-range-automatic-unavailable', range: 'long-range', toStep: 'medium-range' });
  expect(state.rangeReceipts).toMatchObject([
    { range: 'long-range', dice: [], assignments: [], targetShifts: [], unusedHitsByAction: [] },
  ]);
  expect(projectWolfAttackMemberView({ sessionId: 's1', state, serverTime: new Date().toISOString() }).results)
    .toEqual([expect.objectContaining({ outcome: { damage: 0 }, effect: expect.stringMatching(/unavailable/i) })]);
});

it('keeps a charged range pending while the configured Executive Officer is disconnected', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'long-range', revision: 4 });
  const player = testState.documents.get('sessions/s1/players/xo-1')!;
  put('sessions/s1/players/xo-1', { ...player, connected: false });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ currentStep: 'long-range', revision: 4 });
});

it('does not leave charged Command and Control ownerless when no Executive Officer is configured', async () => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting', revision: 4 });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: [], maintenanceCycles: {
    ...session.maintenanceCycles as Fields,
    aegis: { ...((session.maintenanceCycles as Fields).aegis as Fields), charges: ['command-and-control'] },
  } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range', revision: 5,
    targetingCompletion: { commandAndControl: 'unavailable' },
  });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/auto-targeting-1'))
    .toMatchObject({ commandAndControl: 'unavailable', reason: 'no-configured-executive-officer' });
  expect(testState.documents.get('sessions/s1')!.maintenanceCycles).toMatchObject({
    aegis: { charges: ['command-and-control'] },
  });
});

function openBoardingFixture(targetingReceipt = targeting): void {
  const targets = [...EXPANDED_WOLF_TARGET_RING];
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const roster = wolfCombatRoster(targetingReceipt);
  const targetSnapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyRange = (range: string) => ({ range, targetSnapshot, dice: [], assignments: [], targetShifts: [], unusedHitsByAction: [],
    damageByInstance: {}, destroyedInstanceIds: [], destructionDamageByTarget: Object.fromEntries(targets.map((id) => [id, 0])) });
  const current = new Date();
  const future = (milliseconds: number) => new Date(current.getTime() + milliseconds).toISOString();
  put('sessions/s1', {
    ...testState.documents.get('sessions/s1'),
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 4 },
      dione: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
    },
    shipSurvivors: { aegis: 2500, dione: 100000, icebreaker: 40000, quellon: 30000, shepherd: 30000, 'refinery-124': 20000 },
    shipDamage: Object.fromEntries(targets.map((id) => [id, { damagedSystemIds: [], destroyed: false }])),
    shipUnrest: Object.fromEntries(targets.map((id) => [id, 0])),
    turnPhase: { turn: 1, teamPhaseEndsAt: future(-1000), openAirspaceEndsAt: future(300000),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
  });
  put('sessions/s1/wolfAttackState/current', {
    ...attack, currentStep: 'boarding', revision: 10,
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      targeting: targetingReceipt },
    combatRoster: roster,
    rangeReceipts: [
      emptyRange('long-range'), emptyRange('medium-range'), emptyRange('short-range'),
    ],
    rangeDecisions: Object.fromEntries(['long-range', 'medium-range', 'short-range'].map((range) => [range, { status: 'committed' }])),
    boardingDefenceChoices: {},
  });
}

it('commits only the target ship crew boarding choice, reserves teams, then auto-resolves and reopens once', async () => {
  openBoardingFixture();
  const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }));
  expect(view).toMatchObject({ type: 'wolf-boarding-defence-choice-view', turn: 1, revision: 10,
    targetShipId: 'aegis', boardingParties: 20, availableSecurityTeams: 4, choiceStatus: 'pending' });
  expect(view).not.toHaveProperty('combatRoster');
  expect(view).not.toHaveProperty('rolls');

  await expect(commitWolfBoardingDefenceChoice.run(request({
    sessionId: 's1', requestId: 'boarding-wrong-actor', expectedTurn: 1, expectedRevision: 10,
    targetShipId: 'dione', securityTeams: 2,
  }, 'not-seated'))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(commitWolfBoardingDefenceChoice.run(request({
    sessionId: 's1', requestId: 'boarding-stale', expectedTurn: 1, expectedRevision: 9,
    targetShipId: 'aegis', securityTeams: 2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });

  const payload = { sessionId: 's1', requestId: 'boarding-aegis-1', expectedTurn: 1,
    expectedRevision: 10, targetShipId: 'aegis', securityTeams: 2 };
  const committed = await commitWolfBoardingDefenceChoice.run(request(payload));
  expect(committed).toMatchObject({ type: 'wolf-boarding-defence-choice', revision: 11,
    targetShipId: 'aegis', securityTeams: 2, currentStep: 'boarding' });
  expect((testState.documents.get('sessions/s1')!.shipResources as Fields).aegis)
    .toMatchObject({ securityTeams: 2 });
  expect(await commitWolfBoardingDefenceChoice.run(request(payload))).toEqual(committed);

  const priorOpenDeadline = ((testState.documents.get('sessions/s1')!.turnPhase as Fields).openAirspaceEndsAt);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const lockedState = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(lockedState).toMatchObject({ status: 'declared', currentStep: 'boarding', revision: 12,
    boardingLockedDefence: [{ target: 'aegis', lockedRolls: [6, 6] }] });
  const rerollView = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));
  expect(rerollView).toMatchObject({ type: 'wolf-boarding-special-choice-view', revision: 12,
    choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dice: [
      { dieIndex: 0, value: 6 }, { dieIndex: 1, value: 6 },
    ] } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'boarding-aegis-reroll-pass',
    expectedTurn: 1, expectedRevision: 12,
    choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] } }));
  const pallasView = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));
  expect(pallasView).toMatchObject({ type: 'wolf-boarding-special-choice-view', revision: 13,
    choice: { kind: 'reroll', source: 'pallas', targetShipId: 'aegis',
      dice: [{ dieIndex: 0, value: 6 }, { dieIndex: 1, value: 6 }], alreadyRerolled: [] } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'boarding-pallas-reroll-one',
    expectedTurn: 1, expectedRevision: 13,
    choice: { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [0] } }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const session = testState.documents.get('sessions/s1')!;
  expect(state).toMatchObject({ status: 'resolved', currentStep: 'resolved', airspaceLocked: false,
    parkingReleaseCondition: 'normal-movement-reopened', calculationReceipt: { type: 'wolf-combat-calculation',
      boarding: [{ target: 'aegis', boardingParties: 20, securityTeams: 2, survivingBoardingParties: 18 }] } });
  expect(session.turnPhase).toMatchObject({ turn: 1, airspace: { state: 'lifted', tickerActive: true } });
  expect((session.turnPhase as Fields).openAirspaceEndsAt).toBe(priorOpenDeadline);
  expect((session.shipResources as Fields).aegis).toMatchObject({ securityTeams: 4 });
  expect(testState.documents.has('sessions/s1/events/wolf-attack-airspace-reopened-1')).toBe(true);
  const revision = state.revision;
  const drawCount = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.revision).toBe(revision);
  expect(entropy.randomInt).toHaveBeenCalledTimes(drawCount);
});

it('finalizes a source reroll on its own target when another attacked target follows', async () => {
  let targetingDraw = 0;
  const twoTargetReceipt = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, CORE_WOLF_TARGET_RING,
    () => targetingDraw++ === 10 ? 1 : 0);
  openBoardingFixture(twoTargetReceipt);
  put('sessions/s1/players/commander-1', {
    uid: 'commander-1', role: 'player', connected: true, replacementRoleId: 'wolf-commander',
  });
  put('sessions/s1/players/dione-crew', {
    uid: 'dione-crew', role: 'player', connected: true, assignedRoleId: 'dione-captain',
    activeConsoleRoleId: 'dione-captain', seatId: 'dione-captain', fleetGroupId: 'fleet-1',
  });
  const fleetGroup = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', {
    ...fleetGroup, memberUids: [...(fleetGroup.memberUids as string[]), 'dione-crew'],
    memberShipIds: { ...(fleetGroup.memberShipIds as Fields), 'dione-crew': 'dione' },
  });

  const commanderView = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'commander-1'));
  expect(commanderView).toMatchObject({ choice: { kind: 'commander', targets: [
    { targetShipId: 'aegis' }, { targetShipId: 'dione' },
  ] } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'multi-target-commander',
    expectedTurn: 1, expectedRevision: 10, choice: { kind: 'commander', targetShipId: 'aegis' },
  }, 'commander-1'));

  for (const { targetShipId, uid } of [
    { targetShipId: 'aegis', uid: 'xo-1' }, { targetShipId: 'dione', uid: 'dione-crew' },
  ]) {
    const defence = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, uid));
    expect(defence).toMatchObject({ type: 'wolf-boarding-defence-choice-view', targetShipId, choiceStatus: 'pending' });
    await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1',
      requestId: `multi-target-defence-${targetShipId}`, expectedTurn: 1, expectedRevision: defence.revision,
      targetShipId, securityTeams: 1,
    }, uid));
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const aegisReroll = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1'));
  expect(aegisReroll).toMatchObject({ choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis' } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'multi-target-aegis-pass',
    expectedTurn: 1, expectedRevision: aegisReroll.revision,
    choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] },
  }));
  const pallasReroll = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'xo-1'));
  expect(pallasReroll).toMatchObject({ choice: { kind: 'reroll', source: 'pallas', targetShipId: 'aegis' } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'multi-target-pallas-pass',
    expectedTurn: 1, expectedRevision: pallasReroll.revision,
    choice: { kind: 'reroll', source: 'pallas', targetShipId: 'aegis', dieIndexes: [] },
  }));

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ status: 'resolved', currentStep: 'resolved', airspaceLocked: false,
    calculationReceipt: { boarding: [
      expect.objectContaining({ target: 'aegis' }), expect.objectContaining({ target: 'dione' }),
    ] },
  });
});

it('finalizes the four-target max-team defence with Pallas rerolls at its relocated host', async () => {
  // Reproduce the committed dice pattern from the authenticated stall report,
  // with local actor identities and newly generated native range receipts.
  const targetingDice = [1, 6, 5, 4, 2, 4, 3, 3, 2, 6, 2, 2, 4, 6, 1, 2];
  let targetingDraw = 0;
  const receipt = resolveWolfTargeting(firstTurnWolfAttackComposition(), {
    commanderRerollIndexes: [0],
  }, CORE_WOLF_TARGET_RING, () => targetingDice[targetingDraw++]! - 1);
  openBoardingFixture(receipt);
  const statePath = 'sessions/s1/wolfAttackState/current';
  const before = testState.documents.get(statePath)!;
  const ranged = resolveWolfRange('long-range', [{
    actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
    range: 'long-range', fixedDamage: 2, maxTargets: 1,
  }], [{ actionId: 'aegis-missile-launchers-long', targetInstanceIds: ['0:wolf-fighter-wing'] }],
  before.combatRoster as ReturnType<typeof wolfCombatRoster>);
  const beforeRanges = before.rangeReceipts as Array<Fields>;
  const afterSnapshot = ranged.roster.map(({ instanceId, target }) => ({ instanceId, target }));
  put(statePath, { ...before, combatRoster: ranged.roster,
    rangeReceipts: [ranged.receipt, ...beforeRanges.slice(1).map((range) => ({
      ...range, targetSnapshot: afterSnapshot,
    }))],
  });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shuttleFuelled: { pallas: true },
    shuttleControl: { pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer',
      ownerUid: 'xo-1', holderUid: 'xo-1', revision: 0 } },
    shipResources: { ...(session.shipResources as Fields),
      aegis: { securityTeams: 9 }, dione: { securityTeams: 2 },
      quellon: { securityTeams: 2 }, 'refinery-124': { securityTeams: 6 },
    },
  });
  put('sessions/s1/players/commander-1', {
    uid: 'commander-1', role: 'player', connected: true, replacementRoleId: 'wolf-commander',
  });
  const crew = [
    ['dione-crew', 'dione'], ['quellon-crew', 'quellon'], ['refinery-crew', 'refinery-124'],
  ] as const;
  for (const [uid, target] of crew) {
    const roleId = target === 'refinery-124' ? 'refinery-124-superintendent' : `${target}-captain`;
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true,
      assignedRoleId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1' });
  }
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...(group.memberUids as string[]), ...crew.map(([uid]) => uid)],
    memberShipIds: { ...(group.memberShipIds as Fields), ...Object.fromEntries(crew) },
  });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'four-target-commander',
    expectedTurn: 1, expectedRevision: 10, choice: { kind: 'commander', targetShipId: 'aegis' },
  }, 'commander-1'));
  const relocation = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));
  expect(relocation).toMatchObject({ choice: { kind: 'relocation', craftId: 'pallas' } });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'four-target-pallas-move',
    expectedTurn: 1, expectedRevision: relocation.revision,
    choice: { kind: 'relocation', craftId: 'pallas', targetShipId: 'dione',
      expectedControlRevision: relocation.choice.controlRevision },
  }));
  for (const [uid, target, securityTeams] of [
    ['xo-1', 'aegis', 9], ['dione-crew', 'dione', 2],
    ['quellon-crew', 'quellon', 2], ['refinery-crew', 'refinery-124', 6],
  ] as const) {
    const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, uid));
    expect(view).toMatchObject({ targetShipId: target, availableSecurityTeams: securityTeams });
    await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: `four-target-defence-${target}`,
      expectedTurn: 1, expectedRevision: view.revision, targetShipId: target, securityTeams }, uid));
  }
  entropy.randomInt.mockReset().mockReturnValue(0);
  for (const die of [4, 1, 3, 2, 2, 1, 5, 2, 6, 2, 3, 4, 5, 5, 5, 3, 5, 5, 4, 2, 3, 1, 3, 6]) {
    entropy.randomInt.mockReturnValueOnce(die - 1);
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  for (const [source, targetShipId, dieIndexes] of [
    ['aegis', 'aegis', [0, 1, 2]], ['pallas', 'dione', [0, 1]],
  ] as const) {
    const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));
    expect(view).toMatchObject({ choice: { kind: 'reroll', source, targetShipId } });
    await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: `four-target-${source}-reroll`,
      expectedTurn: 1, expectedRevision: view.revision, choice: { kind: 'reroll', source, targetShipId, dieIndexes } }));
  }
  expect(await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' })))
    .toMatchObject({ reason: 'no-special-choice' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const resolved = testState.documents.get(statePath)!;
  expect(resolved).toMatchObject({ status: 'resolved', currentStep: 'resolved', airspaceLocked: false,
    calculationReceipt: { boarding: [
      expect.objectContaining({ target: 'aegis', survivingBoardingParties: 4,
        rerolls: [{ source: 'aegis', dieIndexes: [0, 1, 2], rolls: [2, 3, 1] }] }),
      expect.objectContaining({ target: 'dione', survivingBoardingParties: 7,
        rerolls: [{ source: 'pallas', dieIndexes: [0, 1], rolls: [3, 6] }] }),
      expect.objectContaining({ target: 'quellon', survivingBoardingParties: 2, rerolls: [] }),
      expect.objectContaining({ target: 'refinery-124', survivingBoardingParties: 0, rerolls: [] }),
    ], returningInstanceIds: Array.from({ length: 9 }, (_, index) => `${index + 1}:wolf-fighter-wing`) },
  });
  expect(resolved).not.toHaveProperty('boardingCommanderRulingRequiredTarget');
  expect(resolved).not.toHaveProperty('resolutionBlocker');
  const finalAudit = testState.documents.get(`${statePath}/audit/wolf-finalized-1`);
  const drawCount = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get(`${statePath}/audit/wolf-finalized-1`)).toEqual(finalAudit);
  expect(entropy.randomInt).toHaveBeenCalledTimes(drawCount);
});

it('keeps boarding pending through disconnect and scopes the projection to the current mapped berth', async () => {
  openBoardingFixture();
  const player = testState.documents.get('sessions/s1/players/xo-1')!;
  put('sessions/s1/players/xo-1', { ...player, connected: false });
  await expect(getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ currentStep: 'boarding', revision: 10, boardingDefenceChoices: {} });
  put('sessions/s1/players/xo-1', player);
  expect(await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' })))
    .toMatchObject({ type: 'wolf-boarding-defence-choice-view', choiceStatus: 'pending' });
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'boarding-after-reconnect',
    expectedTurn: 1, expectedRevision: 10, targetShipId: 'aegis', securityTeams: 1 }));
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberShipIds: {} });
  await expect(getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberShipIds: { 'xo-1': 'dione' } });
  const otherBerth = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }));
  expect(otherBerth).toMatchObject({ type: 'wolf-boarding-defence-choice-unavailable', reason: 'no-boarders' });
  expect(otherBerth).not.toHaveProperty('availableSecurityTeams');
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ currentStep: 'boarding', boardingDefenceChoices: {} });
});

it('reads casualty alert audiences before any final boarding write under Firestore transaction ordering', async () => {
  openBoardingFixture();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shipSurvivors: { ...(session.shipSurvivors as Fields), aegis: 250 } });
  entropy.randomInt.mockReturnValue(0);
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'boarding-alert-order',
    expectedTurn: 1, expectedRevision: 10, targetShipId: 'aegis', securityTeams: 0 }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  testState.runTransaction.mockImplementationOnce(async (callback: (tx: unknown) => unknown) => {
    let wrote = false;
    return callback({
      get: async (target: { path: string }) => {
        if (wrote) throw new Error('Firestore transactions require all reads before all writes.');
        if (target.path.endsWith('/gmInstances')) return { docs: [{ id: 'gm-current' }] };
        return testState.get(target);
      },
      set: (target: { path: string }, fields: Fields) => { wrote = true; testState.set(target, fields); },
      update: (target: { path: string }, fields: Fields) => { wrote = true; testState.update(target, fields); },
      delete: (target: { path: string }) => { wrote = true; testState.remove(target); },
    });
  });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ status: 'resolved', currentStep: 'resolved', airspaceLocked: false });
  expect(testState.documents.get('sessions/s1')).toMatchObject({
    turnPhase: { airspace: { state: 'lifted' } },
    populationAlerts: { aegis: { targetGmInstanceIds: ['gm-current'] } },
  });
});

async function resolveBoardingWithOpenWindowEndingIn(milliseconds: number): Promise<Fields> {
  openBoardingFixture();
  entropy.randomInt.mockReturnValue(0);
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'boarding-window',
    expectedTurn: 1, expectedRevision: 10, targetShipId: 'aegis', securityTeams: 0 }));
  // Automatic resolution continues after the crew's last choice, so it can
  // finish on either side of the open window's deadline.
  const session = testState.documents.get('sessions/s1')!;
  const openAirspaceEndsAt = Date.now() + milliseconds;
  put('sessions/s1', { ...session, turnPhase: { ...session.turnPhase as Fields,
    teamPhaseEndsAt: new Date(openAirspaceEndsAt - 600000).toISOString(),
    openAirspaceEndsAt: new Date(openAirspaceEndsAt).toISOString() } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ status: 'resolved', airspaceLocked: false });
  return testState.documents.get('sessions/s1')!;
}

it('announces AIRSPACE OPEN when a Wolf attack resolves inside the open window', async () => {
  const session = await resolveBoardingWithOpenWindowEndingIn(300000);
  expect(session).toMatchObject({
    turnPhase: { airspace: { state: 'lifted' } },
    fleetTicker: { current: { sourceId: 'wolf-attack-airspace-reopened:1', text: 'AIRSPACE CONTROL // AIRSPACE OPEN' } },
  });
});

it('keeps AIRSPACE CLOSED when a Wolf attack resolves after the open window has ended', async () => {
  const session = await resolveBoardingWithOpenWindowEndingIn(-60000);
  expect(session).toMatchObject({
    turnPhase: { airspace: { state: 'lifted' } },
    fleetTicker: { current: { sourceId: 'airspace:1:restricted', text: 'AIRSPACE CONTROL // AIRSPACE CLOSED' } },
  });
  const { queued } = session.fleetTicker as { queued: Array<{ text: string }> };
  expect(queued.map(({ text }) => text)).not.toContain('AIRSPACE CONTROL // AIRSPACE OPEN');
});

it('bounds the boarding choice by current resources and holds it during a session pause', async () => {
  openBoardingFixture();
  await expect(commitWolfBoardingDefenceChoice.run(request({
    sessionId: 's1', requestId: 'too-many-teams', expectedTurn: 1, expectedRevision: 10,
    targetShipId: 'aegis', securityTeams: 5,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, turnPhase: { ...session.turnPhase as Fields,
    timerPause: { reason: 'turn-interstitial', pausedAt: '2026-10-02T12:00:00.000Z', remainingMs: 5000 } } });
  await expect(getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect((testState.documents.get('sessions/s1')!.shipResources as Fields).aegis)
    .toMatchObject({ securityTeams: 4 });
});

function openForceFieldFixture(): void {
  const session = testState.documents.get('sessions/s1')!;
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const composition = firstTurnWolfAttackComposition();
  const turnPhase = session.turnPhase as Fields;
  put('sessions/s1', {
    ...session,
    activeRoleIds: [],
    turnPhase: { ...turnPhase, airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1, population: 1_000, unrest: 0,
        cycle: { step: 4, revision: 2, results: { '4': 'Reactor charged.' }, charges: ['force-field-projector'], turn: 1 },
      },
    },
  });
  put('sessions/s1/players/gorg-1', {
    uid: 'gorg-1', role: 'player', connected: true, replacementRoleId: 'gorgoneion-captain',
    replacementStatus: null, activeConsoleRoleId: null, seatId: null, fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: [...CORE_WOLF_TARGET_RING], memberUids: ['gorg-1'],
    memberShipIds: { 'gorg-1': 'aegis' },
  });
  put('sessions/s1/wolfAttackState/current', {
    ...attack, currentStep: 'targeting', revision: 4,
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'pre-target-force-field',
      generatedAt: '2026-10-03T11:00:00.000Z', targetRing: [...CORE_WOLF_TARGET_RING],
      pursuitPressure: {
        navigationRevision: 1, targetGroupId: 'fleet-1', targetGroupValue: 2,
        groupValues: { 'fleet-1': 2 },
      },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts },
        damageCapacity: composition.damageCapacity },
    },
    forceFieldChoice: {
      status: 'pending', turn: 1, revision: 4, hostShipId: 'aegis', dockingRevision: 1,
      configuredCaptainUid: 'gorg-1',
    },
  });
}

it('requires the current Gorgoneion Captain to choose or pass before targeting rolls are exposed', async () => {
  openForceFieldFixture();
  const view = await getWolfForceFieldChoice.run(request({ sessionId: 's1' }, 'gorg-1'));
  expect(view).toMatchObject({
    type: 'wolf-force-field-choice-view', turn: 1, revision: 4, attackId: 'wolf-attack-test-1',
    hostShipId: 'aegis', dockingRevision: 1, choiceStatus: 'pending',
    targetShipIds: CORE_WOLF_TARGET_RING,
  });
  expect(view).not.toHaveProperty('targeting');
  expect(view).not.toHaveProperty('rolls');
  await expect(getWolfForceFieldChoice.run(request({ sessionId: 's1' }, 'xo-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });

  const payload = { sessionId: 's1', requestId: 'force-field-use', expectedTurn: 1,
    expectedRevision: 4, targetShipId: 'aegis' };
  const result = await commitWolfForceFieldChoice.run(request(payload, 'gorg-1'));
  expect(result).toMatchObject({ type: 'wolf-force-field-choice', status: 'committed', turn: 1,
    revision: 5, targetShipId: 'aegis', choiceStatus: 'selected' });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ currentStep: 'targeting', calculationReceipt: { step: 'pre-target-force-field' },
      forceFieldChoice: { status: 'selected', targetShipId: 'aegis', actorUid: 'gorg-1' } });
  expect(await commitWolfForceFieldChoice.run(request(payload, 'gorg-1'))).toEqual(result);
});

it('records an explicit Force Field pass and denies stale or lost-host writes', async () => {
  openForceFieldFixture();
  await expect(commitWolfForceFieldChoice.run(request({ sessionId: 's1', requestId: 'force-stale',
    expectedTurn: 1, expectedRevision: 3, targetShipId: null }, 'gorg-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: [...CORE_WOLF_TARGET_RING], memberUids: ['gorg-1'], memberShipIds: { 'gorg-1': 'dione' },
  });
  await expect(commitWolfForceFieldChoice.run(request({ sessionId: 's1', requestId: 'force-lost-host',
    expectedTurn: 1, expectedRevision: 4, targetShipId: 'aegis' }, 'gorg-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: [...CORE_WOLF_TARGET_RING], memberUids: ['gorg-1'], memberShipIds: { 'gorg-1': 'aegis' },
  });
  const result = await commitWolfForceFieldChoice.run(request({ sessionId: 's1', requestId: 'force-pass',
    expectedTurn: 1, expectedRevision: 4, targetShipId: null }, 'gorg-1'));
  expect(result).toMatchObject({ choiceStatus: 'passed', targetShipId: null, revision: 5 });
});

it('limits Force Field targets to active ships in the current Captain group', async () => {
  openForceFieldFixture();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', {
    ...attack,
    preparation: { ...attack.preparation as Fields, notes: 'private facilitator text',
      modifiers: ['gorgoneion-force-field-projector'] },
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gorg-1'],
    memberShipIds: { 'gorg-1': 'aegis' }, privateCoordinates: { aegis: 'secret-local-position' },
  });
  put('sessions/s1/fleetGroups/fleet-2', {
    id: 'fleet-2', vesselIds: ['icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['other-group-player'], memberShipIds: { 'other-group-player': 'icebreaker' },
    privateCoordinates: { icebreaker: 'secret-remote-position' },
  });

  const view = await getWolfForceFieldChoice.run(request({ sessionId: 's1' }, 'gorg-1'));
  expect(view).toMatchObject({ fleetGroupId: 'fleet-1', hostShipId: 'aegis', targetShipIds: ['aegis', 'dione'] });
  expect(JSON.stringify(view)).not.toContain('icebreaker');
  expect(JSON.stringify(view)).not.toContain('secret-remote-position');
  expect(JSON.stringify(view)).not.toContain('private facilitator text');

  await expect(commitWolfForceFieldChoice.run(request({
    sessionId: 's1', requestId: 'cross-group-force-field', expectedTurn: 1,
    expectedRevision: 4, targetShipId: 'icebreaker',
  }, 'gorg-1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(testState.documents.has('sessions/s1/commandReceipts/cross-group-force-field')).toBe(false);
});

it.each([
  ['explicit small-ship destruction marker', { destroyed: true }],
  ['explicit damaged-system marker', { damagedSystemIds: ['force-field-projector'] }],
])('fails closed on an unsupported %s without spending or fabricating a projector use', async (_label, marker) => {
  openForceFieldFixture();
  const session = testState.documents.get('sessions/s1')!;
  const smallShips = session.smallShipStates as Fields;
  const gorgoneion = smallShips.gorgoneion as Fields;
  put('sessions/s1', {
    ...session,
    smallShipStates: { ...smallShips, gorgoneion: { ...gorgoneion, ...marker } },
  });

  await expect(commitWolfForceFieldChoice.run(request({
    sessionId: 's1', requestId: `unsupported-force-field-${_label.replaceAll(' ', '-')}`,
    expectedTurn: 1, expectedRevision: 4, targetShipId: 'aegis',
  }, 'gorg-1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current'))
    .toMatchObject({ forceFieldChoice: { status: 'pending' } });
});

it('checks current Captain group authority before replaying an unchanged Force Field request', async () => {
  openForceFieldFixture();
  const payload = { sessionId: 's1', requestId: 'force-field-replay-after-move', expectedTurn: 1,
    expectedRevision: 4, targetShipId: 'aegis' };
  const committed = await commitWolfForceFieldChoice.run(request(payload, 'gorg-1'));
  expect(committed).toMatchObject({ choiceStatus: 'selected', targetShipId: 'aegis' });

  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: [...CORE_WOLF_TARGET_RING], memberUids: ['gorg-1'],
    memberShipIds: { 'gorg-1': 'dione' },
  });
  await expect(commitWolfForceFieldChoice.run(request(payload, 'gorg-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it.each(['targeting', 'long-range', 'resolved'])('replays a committed Captain choice after automatic %s progression without new writes or dice', async (step) => {
  openForceFieldFixture();
  const payload = { sessionId: 's1', requestId: `force-retry-${step}`, expectedTurn: 1,
    expectedRevision: 4, targetShipId: 'aegis' };
  const committed = await commitWolfForceFieldChoice.run(request(payload, 'gorg-1'));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const progressed = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...progressed, currentStep: step,
    status: step === 'resolved' ? 'resolved' : 'declared', airspaceLocked: step !== 'resolved' });
  const savedDocuments = structuredClone([...testState.documents]);
  const drawCount = entropy.randomInt.mock.calls.length;
  testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();

  expect(await commitWolfForceFieldChoice.run(request(payload, 'gorg-1'))).toEqual(committed);
  expect([...testState.documents]).toEqual(savedDocuments);
  expect(entropy.randomInt).toHaveBeenCalledTimes(drawCount);
  expect(testState.set).not.toHaveBeenCalled(); expect(testState.update).not.toHaveBeenCalled();
  expect(testState.remove).not.toHaveBeenCalled();

  await expect(commitWolfForceFieldChoice.run(request({ ...payload, requestId: `new-${step}` }, 'gorg-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberShipIds: { 'gorg-1': 'dione' } });
  await expect(commitWolfForceFieldChoice.run(request(payload, 'gorg-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('rolls targeting once after the committed Captain choice and continues from the server receipt', async () => {
  openForceFieldFixture();
  const payload = { sessionId: 's1', requestId: 'force-field-auto-targeting', expectedTurn: 1,
    expectedRevision: 4, targetShipId: 'aegis' };
  await commitWolfForceFieldChoice.run(request(payload, 'gorg-1'));

  const chosen = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(chosen).toMatchObject({ currentStep: 'targeting', revision: 5,
    calculationReceipt: { step: 'pre-target-force-field' },
    forceFieldChoice: { status: 'selected', targetShipId: 'aegis' } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const targeted = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(targeted).toMatchObject({ currentStep: 'targeting', revision: 6,
    calculationReceipt: { step: 'targeting', targeting: { ring: CORE_WOLF_TARGET_RING } },
    forceFieldChoice: { status: 'selected', targetShipId: 'aegis' } });
  const targetingReceipt = (targeted.calculationReceipt as Fields).targeting;
  const drawCount = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const afterProgress = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect((afterProgress.calculationReceipt as Fields).targeting).toEqual(targetingReceipt);
  expect(entropy.randomInt).toHaveBeenCalledTimes(drawCount);
});


function enrichedWarheadFixture(ore = 9): void {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shipResources: { aegis: { ore, fuel: 4 } } });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
}

it('offers Enriched Warheads only at attack start without exposing private dice or roster', async () => {
  enrichedWarheadFixture();
  const view = await getAegisEnrichedWarheadChoice.run(request({ sessionId: 's1' }));
  expect(view).toEqual({ type: 'aegis-enriched-warhead-view', sessionId: 's1', attackId: 'wolf-attack-test-1',
    turn: 1, revision: 4, choiceStatus: 'pending', eligible: true, oreCost: 5 });
  expect(JSON.stringify(view)).not.toMatch(/rolls|privateNotes|combatRoster|damageTaken/);
});

it('charges Enriched Warheads once, preserves an exact retry and improves this attack Long Range', async () => {
  enrichedWarheadFixture();
  const payload = { sessionId: 's1', requestId: 'enrich-1', expectedTurn: 1, expectedRevision: 4, choice: 'enrich' };
  const result = await commitAegisEnrichedWarheadChoice.run(request(payload));
  expect(result).toMatchObject({ status: 'committed', requestId: 'enrich-1', revision: 5,
    view: { choiceStatus: 'enriched', eligible: false } });
  expect(testState.documents.get('sessions/s1')!.shipResources).toMatchObject({ aegis: { ore: 4, fuel: 4 } });
  expect(await commitAegisEnrichedWarheadChoice.run(request(payload))).toEqual(result);
  expect(testState.documents.get('sessions/s1')!.shipResources).toMatchObject({ aegis: { ore: 4 } });
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...state, currentStep: 'long-range' });
  await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'enriched-long',
    expectedTurn: 1, expectedRevision: 5, range: 'long-range', actionIds: ['aegis-missile-launchers-long'] }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.rangeDecisions).toMatchObject({
    'long-range': { lock: { dice: [{ damage: 4 }] } } });
  expect(testState.documents.get('sessions/s1')!.shipResources).toMatchObject({ aegis: { ore: 4 } });
});

it('rejects insufficient Enriched Warhead funds and a stale or foreign-role purchase without writes', async () => {
  enrichedWarheadFixture(4);
  const payload = { sessionId: 's1', requestId: 'enrich-denied', expectedTurn: 1, expectedRevision: 4, choice: 'enrich' };
  expect(await getAegisEnrichedWarheadChoice.run(request({ sessionId: 's1' }))).toMatchObject({
    eligible: false, choiceStatus: 'unavailable' });
  await expect(commitAegisEnrichedWarheadChoice.run(request(payload))).rejects.toMatchObject({ code: 'failed-precondition' });
  enrichedWarheadFixture(9);
  await expect(commitAegisEnrichedWarheadChoice.run(request({ ...payload, expectedRevision: 3 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(commitAegisEnrichedWarheadChoice.run(request(payload, 'wrong-role')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(testState.update).not.toHaveBeenCalled();
});

it('offers current Highwall, Gorgoneion and Boa choices through private actor views with Short Wing-first contacts', async () => {
  admitRangeSupportChoices();
  const highwall = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1'));
  expect(highwall).toMatchObject({ type: 'wolf-range-support-action-choice-view', sourceId: 'highwall',
    actorRoleId: 'icebreaker-miner', eligible: true, actionAvailable: true, choiceStatus: 'pending' });
  const gorgoneion = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'gorgoneion-missile-array', range: 'short-range' }, 'gorg-captain-1'));
  expect(gorgoneion).toMatchObject({ sourceId: 'gorgoneion-missile-array', actorRoleId: 'gorgoneion-captain',
    eligible: true, actionAvailable: true, choiceStatus: 'pending' });
  const boa = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'boa', range: 'short-range' }, 'recycler-1'));
  expect(boa).toMatchObject({ sourceId: 'boa', actorRoleId: 'capybara-recycler', eligible: true,
    actionAvailable: true, scrapAvailable: 3, choiceStatus: 'pending' });
  expect(boa.contacts.slice(0, 10).every((contact: Fields) => contact.available)).toBe(true);
  expect(boa.contacts.slice(10).every((contact: Fields) => !contact.available)).toBe(true);
  for (const view of [highwall, gorgoneion, boa]) {
    expect(Object.keys(view).sort()).toEqual([
      'type', 'sessionId', 'attackId', 'turn', 'revision', 'range', 'sourceId', 'actorRoleId',
      'choiceStatus', 'eligible', 'actionAvailable', 'deadlineAt', 'contacts',
      ...(view.sourceId === 'boa' ? ['scrapAvailable'] : []),
    ].sort());
    expect(view).not.toHaveProperty('combatRoster');
    expect(view).not.toHaveProperty('targetInstanceIds');
    expect(view).not.toHaveProperty('dice');
    expect(view).not.toHaveProperty('privateNotes');
  }
  await expect(getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'boa', range: 'short-range' }, 'xo-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

// #691: a cycle-1 Wolf attack can come before any maintenance step stored a shuttle fuel record.
// An unfuelled Highwall stays at the battle table without an attack; it is not malformed state.
it('offers an unfuelled Highwall no attack, rather than refusing, before any maintenance stored a fuel record (#691)', async () => {
  admitRangeSupportChoices();
  const session = testState.documents.get('sessions/s1')!;
  delete session.shuttleFuelled;
  const highwall = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1'));
  expect(highwall).toMatchObject({ sourceId: 'highwall', actorRoleId: 'icebreaker-miner', eligible: true,
    actionAvailable: false });
  session.shuttleFuelled = [];
  await expect(getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleFuelled = { highwall: 'yes' };
  await expect(getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'The Highwall fuel authority is malformed.' });
  expect(testState.update).not.toHaveBeenCalled();
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// #691 risk review S1: the range itself, not only the view. With no fuel record the unfuelled Highwall's
// holder passes, the EO locks Short range with no Highwall hit slot, and assignment reaches Boarding.
it('runs a cycle-1 Short range past an unfuelled Highwall to Boarding before any maintenance stored a fuel record (#691)', async () => {
  admitRangeSupportChoices();
  delete testState.documents.get('sessions/s1')!.shuttleFuelled;
  const highwallView = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1'));
  await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range',
    requestId: 'highwall-short-pass', expectedTurn: 1, expectedRevision: highwallView.revision, use: false }, 'miner-1')))
    .resolves.toMatchObject({ status: 'committed', choiceStatus: 'passed', actionCount: 0 });
  const gorgView = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'gorgoneion-missile-array', range: 'short-range' }, 'gorg-captain-1'));
  await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'gorgoneion-missile-array', range: 'short-range',
    requestId: 'gorg-short-use', expectedTurn: 1, expectedRevision: gorgView.revision, use: true }, 'gorg-captain-1'));
  const boaView = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'boa', range: 'short-range' }, 'recycler-1'));
  await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'boa', range: 'short-range', requestId: 'boa-short-use',
    expectedTurn: 1, expectedRevision: boaView.revision, use: true, targetContactId: 'contact-1' }, 'recycler-1'));
  const eo = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'eo-unfuelled-short-lock',
    expectedTurn: 1, expectedRevision: eo.revision, range: 'short-range', actionIds: [] }));
  expect(locked.hitSlots.map((slot: { actionId: string }) => slot.actionId)).not.toContain('highwall-short-range');
  const assignmentView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const assigned = await assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'eo-unfuelled-short-assign',
    expectedTurn: 1, expectedRevision: assignmentView.revision, range: 'short-range',
    assignments: assignmentView.hitSlots.map((slot: { actionId: string; count: number }) => ({ actionId: slot.actionId,
      contactIds: ['contact-3', 'contact-4', 'contact-5'].slice(0, slot.count) })),
  }));
  expect(assigned).toMatchObject({ currentStep: 'boarding' });
});

// #660 risk review 1, S2: a caller with no player record hears the holder
// refusal before the session phase, a pursuit pause or the open attack range.
it.each(['highwall', 'gorgoneion-missile-array', 'boa'] as const)(
  'refuses a stranger the %s support choice with one refusal in the lobby, with no attack, at an open range and in a pursuit pause (#660)',
  async (sourceId) => {
    admitRangeSupportChoices();
    const session = testState.documents.get('sessions/s1')!;
    const attackPath = 'sessions/s1/wolfAttackState/current';
    const ask = () => getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId, range: 'short-range' }, 'stranger'));
    const refusal = { code: 'permission-denied', message: `The current ${sourceId} support holder is required.` };

    await expect(ask()).rejects.toMatchObject(refusal);
    put('sessions/s1', { ...session, pursuitEmergencyWindow: { type: 'pursuit-emergency-window',
      status: 'awaiting-gm-decision', cycle: 1, openedAt: '2026-10-02T12:05:00.000Z' } });
    await expect(ask()).rejects.toMatchObject(refusal);
    put('sessions/s1', session);
    testState.documents.delete(attackPath);
    await expect(ask()).rejects.toMatchObject(refusal);
    put('sessions/s1', { ...session, phase: 'lobby' });
    await expect(ask()).rejects.toMatchObject(refusal);
    expect(testState.update).not.toHaveBeenCalled();
    expect(testState.set).not.toHaveBeenCalled();
  });

it('accepts an admitted replacement Gorgoneion Captain outside the core setup role roster', async () => {
  admitRangeSupportChoices();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session,
    activeRoleIds: (session.activeRoleIds as string[]).filter(id => id !== 'gorgoneion-captain'),
  });
  const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1',
    sourceId: 'gorgoneion-missile-array', range: 'short-range' }, 'gorg-captain-1'));
  expect(view).toMatchObject({ eligible: true, actionAvailable: true, actorRoleId: 'gorgoneion-captain' });
  const payload = { sessionId: 's1', requestId: 'ordinary-extra-captain-pass', expectedTurn: 1,
    expectedRevision: view.revision, sourceId: 'gorgoneion-missile-array', range: 'short-range', use: false };
  await commitWolfRangeSupportActionChoice.run(request(payload, 'gorg-captain-1'));
  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'gorg-captain-1')))
    .resolves.toMatchObject({ status: 'replayed', choiceStatus: 'passed' });
  const captain = testState.documents.get('sessions/s1/players/gorg-captain-1')!;
  put('sessions/s1/players/gorg-captain-1', { ...captain, replacementRoleId: null });
  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'gorg-captain-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

it('holds an entitled disconnected range-source owner until reconnect and a fresh explicit pass', async () => {
  admitRangeSupportChoices();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shuttleFuelled: { highwall: true, boa: false },
    shuttleCargo: { boa: { scrap: 0 } },
    smallShipStates: { gorgoneion: { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1000, unrest: 0, cycle: { step: 5, revision: 4, results: { '4': 'Reactor charged.' }, charges: [], turn: 1 } } },
  });
  const miner = testState.documents.get('sessions/s1/players/miner-1')!;
  put('sessions/s1/players/miner-1', { ...miner, connected: false, activeConsoleRoleId: undefined });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range' });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')?.rangeDecisions).toBeUndefined();
  await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range',
    requestId: 'offline-highwall', expectedTurn: 1, expectedRevision: 7, use: false }, 'miner-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  put('sessions/s1/players/miner-1', { ...miner, connected: true, activeConsoleRoleId: 'icebreaker-miner' });
  const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1'));
  await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range',
    requestId: 'reconnected-highwall-pass', expectedTurn: 1, expectedRevision: view.revision, use: false }, 'miner-1')))
    .resolves.toMatchObject({ status: 'committed', choiceStatus: 'passed' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

it('combines source choices in one locked range and guides Short Wing coverage after fixed Boa damage', async () => {
  admitRangeSupportChoices();
  const highwallView = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range' }, 'miner-1'));
  await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range',
    requestId: 'highwall-short-use', expectedTurn: 1, expectedRevision: highwallView.revision, use: true }, 'miner-1'));
  const gorgView = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'gorgoneion-missile-array', range: 'short-range' }, 'gorg-captain-1'));
  await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'gorgoneion-missile-array', range: 'short-range',
    requestId: 'gorg-short-use', expectedTurn: 1, expectedRevision: gorgView.revision, use: true }, 'gorg-captain-1'));
  const boaView = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'boa', range: 'short-range' }, 'recycler-1'));
  const payload = { sessionId: 's1', sourceId: 'boa', range: 'short-range', requestId: 'boa-short-use',
    expectedTurn: 1, expectedRevision: boaView.revision, use: true, targetContactId: 'contact-1' };
  await commitWolfRangeSupportActionChoice.run(request(payload, 'recycler-1'));
  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'recycler-1'))).resolves.toMatchObject({ status: 'replayed' });
  expect(testState.documents.get('sessions/s1')?.shuttleCargo).toMatchObject({ boa: { scrap: 2 } });
  expect(entropy.randomInt).not.toHaveBeenCalled();

  const eo = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'eo-support-short-lock',
    expectedTurn: 1, expectedRevision: eo.revision, range: 'short-range', actionIds: [] }));
  expect(locked).toMatchObject({ choiceStatus: 'targets-required', hitSlots: [
    { actionId: 'highwall-short-range', count: 1, damagePerHit: 3 },
    { actionId: 'gorgoneion-missile-array-short', count: 3, damagePerHit: 1 },
  ] });
  expect(entropy.randomInt).toHaveBeenCalledTimes(4);
  const assignmentView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(assignmentView.hitSlots).toEqual(locked.hitSlots);
  expect(assignmentView.contacts[0]).toMatchObject({ contactId: 'contact-1', available: true, requiredCoverageDamage: 0 });
  expect(assignmentView.contacts[1]).toMatchObject({ contactId: 'contact-2', available: true, requiredCoverageDamage: 1 });
  expect(assignmentView.contacts[10]).toMatchObject({ contactId: 'contact-11', available: true, requiredCoverageDamage: null });
  const lockedDice = (testState.documents.get('sessions/s1/wolfAttackState/current')!.rangeDecisions as
    Record<string, { lock: { dice: Fields[] } }>)['short-range']!.lock.dice;
  expect(lockedDice).toContainEqual(expect.objectContaining({ actionId: 'boa-short-range', successes: 1 }));
  const assigned = await assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'ordinary-support-short-assign',
    expectedTurn: 1, expectedRevision: assignmentView.revision, range: 'short-range',
    assignments: assignmentView.hitSlots.map((slot: { actionId: string }) => ({ actionId: slot.actionId,
      contactIds: slot.actionId === 'highwall-short-range' ? ['contact-2'] : ['contact-3', 'contact-4', 'contact-5'] })),
  }));
  expect(assigned).toMatchObject({ currentStep: 'boarding' });
  const resolved = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const rangeReceipt = (resolved.rangeReceipts as Array<Fields>).at(-1)!;
  expect(rangeReceipt.dice).toEqual(lockedDice.map(die => ({ actionId: die.actionId, sourceId: die.sourceId,
    range: die.range, rolls: die.rolls, successes: die.successes, damage: die.damage })));
  expect(rangeReceipt.assignments).toContainEqual(expect.objectContaining({ actionId: 'boa-short-range',
    targetInstanceIds: [(resolved.combatRoster as Array<Fields>)[0]!.instanceId] }));
  expect(entropy.randomInt).toHaveBeenCalledTimes(4);
  expect(testState.documents.get('sessions/s1')!.shuttleCargo).toMatchObject({ boa: { scrap: 2 } });
});

async function commitSupportMisses(): Promise<unknown[]> {
  admitRangeSupportChoices();
  for (const [sourceId, uid] of [
    ['highwall', 'miner-1'], ['gorgoneion-missile-array', 'gorg-captain-1'], ['boa', 'recycler-1'],
  ] as const) {
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range', requestId: `miss-${sourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use: sourceId !== 'boa' }, uid));
  }
  entropy.randomInt.mockReturnValue(0);
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1',
    requestId: 'support-misses-lock', expectedTurn: 1, expectedRevision: view.revision,
    range: 'short-range', actionIds: [] }));
  expect(locked.hitSlots).toEqual([
    { actionId: 'highwall-short-range', count: 0, damagePerHit: 3 },
    { actionId: 'gorgoneion-missile-array-short', count: 0, damagePerHit: 1 },
  ]);
  await assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'support-misses-assign',
    expectedTurn: 1, expectedRevision: locked.revision, range: 'short-range',
    assignments: locked.hitSlots.map(({ actionId }: { actionId: string }) => ({ actionId, contactIds: [] })) }));
  expect(entropy.randomInt).toHaveBeenCalledTimes(4);
  return testState.documents.get('sessions/s1/wolfAttackState/current')!.memberResults as unknown[];
}

async function finishBoardingNormally(requestIdPrefix: string): Promise<void> {
  const defenceView = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }));
  if (defenceView.reason !== 'no-boarders') {
    await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: `${requestIdPrefix}-defence`,
      expectedTurn: 1, expectedRevision: defenceView.revision, targetShipId: 'aegis', securityTeams: 0 }));
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  if (testState.documents.get('sessions/s1/wolfAttackState/current')?.status === 'resolved') return;
  for (let index = 0; index < 8; index += 1) {
    const view = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }));
    if (view.reason === 'no-special-choice') break;
    expect(view.choice).toMatchObject({ kind: 'reroll', source: expect.any(String) });
    const choice = view.choice as Fields;
    await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: `${requestIdPrefix}-pass-${index}`,
      expectedTurn: 1, expectedRevision: view.revision,
      choice: { kind: 'reroll', source: choice.source, targetShipId: choice.targetShipId, dieIndexes: [] } }));
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
}

it('projects actual support misses after the shared lock and zero-hit assignment', async () => {
  const results = await commitSupportMisses();
  expect(results).toEqual([
    expect.objectContaining({ sourceId: 'highwall', targetId: null, outcome: { damage: 0 } }),
    expect.objectContaining({ sourceId: 'gorgoneion-missile-array', targetId: null, outcome: { damage: 0 } }),
  ]);
  const view = projectWolfAttackMemberView({ sessionId: 's1',
    state: testState.documents.get('sessions/s1/wolfAttackState/current'), serverTime: new Date().toISOString() });
  expect(view.results).toHaveLength(2);
  expect(JSON.stringify(view)).not.toMatch(/rolls|actorUid|combatRoster|calculationReceipt/);
});

it('atomically finalizes boarding and reopens once with actual prior support misses', async () => {
  const misses = await commitSupportMisses();
  resetFixture();
  openBoardingFixture();
  const statePath = 'sessions/s1/wolfAttackState/current';
  put(statePath, { ...testState.documents.get(statePath), memberResults: misses });
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'miss-boarding-defence',
    expectedTurn: 1, expectedRevision: 10, targetShipId: 'aegis', securityTeams: 0 }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const resolved = testState.documents.get(statePath)!;
  expect(resolved).toMatchObject({ status: 'resolved', currentStep: 'resolved', airspaceLocked: false });
  expect(testState.documents.get('sessions/s1')).toMatchObject({ turnPhase: { airspace: { state: 'lifted' } } });
  const audience = testState.documents.get('sessions/s1/wolfAttackAudience/current')!;
  expect(audience).toMatchObject({ status: 'resolved', currentStep: 'resolved', results: expect.arrayContaining([
    expect.objectContaining({ sourceId: 'highwall', targetId: null, outcome: { damage: 0 } }),
    expect.objectContaining({ sourceId: 'gorgoneion-missile-array', targetId: null, outcome: { damage: 0 } }),
  ]) });
  expect(JSON.stringify(audience)).not.toMatch(/rolls|actorUid|combatRoster|calculationReceipt/);
  const finalAudit = testState.documents.get(`${statePath}/audit/wolf-finalized-1`);
  const draws = entropy.randomInt.mock.calls.length;
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get(`${statePath}/audit/wolf-finalized-1`)).toEqual(finalAudit);
  expect(testState.documents.get('sessions/s1/wolfAttackAudience/current')).toEqual(audience);
  expect(entropy.randomInt).toHaveBeenCalledTimes(draws);
});

it('automatically opens and restages the exact surviving P Station force in the finalization transaction', async () => {
  const composition = wolfThreatComposition('P', ['wolf-battlestation', ...firstTurnWolfAttackComposition().shipIds]);
  const pTargeting = resolveWolfTargeting(composition, {}, EXPANDED_WOLF_TARGET_RING, () => 0);
  openBoardingFixture(pTargeting);
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, expansion: 'capybara', capybaraEnabled: true, playerCount: 19,
    activeVesselIds: [...session.activeVesselIds as string[], 'capybara'] });
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  const roster = state.combatRoster as WolfCombatShip[];
  const snapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const zeroDamage = (range: 'medium-range' | 'short-range') => ({ range, targetSnapshot: snapshot, targetShifts: [],
    dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(EXPANDED_WOLF_TARGET_RING.map((target) => [target, 0])) });
  const targetIds = roster.slice(0, -1).map(({ instanceId }) => instanceId);
  const longAction = { actionId: 'long-destroy-first-fifteen', sourceId: 'test-long-action', range: 'long-range' as const,
    dice: { count: targetIds.length, sides: 6, successAt: 1, damagePerSuccess: 99 }, maxTargets: targetIds.length };
  const long = resolveLockedWolfRange({ range: 'long-range', actions: [longAction], roster,
    locked: { range: 'long-range', dice: [{ actionId: longAction.actionId, sourceId: longAction.sourceId,
      range: 'long-range', rolls: Array.from({ length: targetIds.length }, () => 1), successes: targetIds.length,
      damage: targetIds.length * 99, damagePerHit: 99 }] },
    assignments: [{ actionId: longAction.actionId, targetInstanceIds: targetIds }] });
  const marker = { type: 'p-station-sequence', sequenceId: 'wolf-p-station-transition-1', groupId: 'fleet-1',
    chart: 'B', coordinate: '1964', stationId: 'P', sourceTransitionId: 'transition-1', sourceCycle: 1, attackNumber: 1 };
  const repeatContext = { type: 'p-station-repeat', sequenceId: marker.sequenceId, groupId: marker.groupId,
    chart: marker.chart, coordinate: marker.coordinate, stationId: marker.stationId,
    sourceTransitionId: marker.sourceTransitionId, sourceCycle: marker.sourceCycle,
    parentAttackId: 'wolf-attack-test-1', parentAttackNumber: 1, parentTurn: 1, nextAttackNumber: 2 };
  put(statePath, { ...state, announcementId: state.attackId, attackNumber: 1,
    preparationRevision: 2, preparation: { ...(state.preparation as Fields), revision: 2,
      shipIds: composition.shipIds, compositionKind: 'P', targetGroupId: 'fleet-1' },
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1', pStationSequence: marker,
    combatRoster: long.roster, rangeReceipts: [long.receipt, zeroDamage('medium-range'), zeroDamage('short-range')] });
  put('sessions/s1/wolfAttackWindow/current', { status: 'resolved', turn: 1, revision: 5,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1' });
  put('sessions/s1/wolfAttackPreparation/current', { turn: 1, revision: 2,
    shipIds: composition.shipIds, targetMode: 'pre-rolled', targetAssignments: [],
    modifiers: [], notes: '', compositionKind: 'P', targetGroupId: 'fleet-1' });
  entropy.randomInt.mockReturnValue(0);

  await finishBoardingNormally('p-repeat-survivor');

  const finalized = testState.documents.get(statePath)!;
  const survivingWolfShips = (finalized.calculationReceipt as Fields).survivingWolfShips as Array<Fields>;
  expect(finalized).toMatchObject({ status: 'resolved', currentStep: 'resolved', attackNumber: 1,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1', pStationSequence: marker,
    pStationRepeat: expect.objectContaining({ status: 'repeat', context: repeatContext }) });
  expect(survivingWolfShips).toHaveLength(1);
  expect(survivingWolfShips[0]).toMatchObject({ instanceId: roster.at(-1)!.instanceId, shipId: 'wolf-assault-transport' });
  expect(testState.documents.get(`${statePath}/audit/wolf-finalized-1`)).toMatchObject({
    pStationSequence: marker, survivingWolfShips,
    pStationRepeat: expect.objectContaining({ status: 'repeat', sequenceId: marker.sequenceId,
      context: repeatContext,
      sourceInstanceIds: [roster.at(-1)!.instanceId], nextAttackNumber: 2 }),
  });
  expect(finalized.pStationRepeat).toEqual(
    (testState.documents.get(`${statePath}/audit/wolf-finalized-1`) as Fields).pStationRepeat,
  );
  expect(testState.documents.get('sessions/s1/wolfAttackWindow/current')).toMatchObject({
    status: 'due', turn: 1, revision: 6, targetGroupId: 'fleet-1', threatSiteCode: 'P',
    threatSourceId: 'arrival-transition-1',
  });
  expect(testState.documents.get('sessions/s1/wolfAttackPreparation/current')).toMatchObject({
    turn: 1, revision: 3, shipIds: ['wolf-assault-transport'], compositionKind: 'p-station-repeat',
    targetGroupId: 'fleet-1',
  });
  expect(testState.documents.get('sessions/s1/wolfAttackPreparation/current/audit/p-station-repeat-wolf-attack-test-1'))
    .toMatchObject({ action: 'p-station-survivors-restaged', sourceAttackId: 'wolf-attack-test-1',
      sourceInstanceIds: [roster.at(-1)!.instanceId], actorUid: 'server' });
  // Surviving Wolves keep the Station occupied: no liberation is recorded.
  expect(testState.documents.has('sessions/s1/serverState/ancientStation')).toBe(false);
});

it('stops the P Station repeat without opening a due window when no Wolf ships survive', async () => {
  const composition = wolfThreatComposition('P', ['wolf-battlestation', ...firstTurnWolfAttackComposition().shipIds]);
  const pTargeting = resolveWolfTargeting(composition, {}, EXPANDED_WOLF_TARGET_RING, () => 0);
  openBoardingFixture(pTargeting);
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, expansion: 'capybara', capybaraEnabled: true, playerCount: 19,
    activeVesselIds: [...session.activeVesselIds as string[], 'capybara'] });
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  const roster = state.combatRoster as WolfCombatShip[];
  const snapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyRange = (range: 'medium-range' | 'short-range') => ({ range, targetSnapshot: snapshot, targetShifts: [],
    dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(EXPANDED_WOLF_TARGET_RING.map((target) => [target, 0])) });
  const targetIds = roster.map(({ instanceId }) => instanceId);
  const longAction = { actionId: 'long-destroy-all', sourceId: 'test-long-action', range: 'long-range' as const,
    dice: { count: targetIds.length, sides: 6, successAt: 1, damagePerSuccess: 99 }, maxTargets: targetIds.length };
  const long = resolveLockedWolfRange({ range: 'long-range', actions: [longAction], roster,
    locked: { range: 'long-range', dice: [{ actionId: longAction.actionId, sourceId: longAction.sourceId,
      range: 'long-range', rolls: Array.from({ length: targetIds.length }, () => 1), successes: targetIds.length,
      damage: targetIds.length * 99, damagePerHit: 99 }] },
    assignments: [{ actionId: longAction.actionId, targetInstanceIds: targetIds }] });
  const marker = { type: 'p-station-sequence', sequenceId: 'wolf-p-station-transition-1', groupId: 'fleet-1',
    chart: 'B', coordinate: '1964', stationId: 'P', sourceTransitionId: 'transition-1', sourceCycle: 1, attackNumber: 1 };
  put(statePath, { ...state, announcementId: state.attackId, attackNumber: 1,
    preparationRevision: 2, preparation: { ...(state.preparation as Fields), revision: 2,
      shipIds: composition.shipIds, compositionKind: 'P', targetGroupId: 'fleet-1' },
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1', pStationSequence: marker,
    combatRoster: long.roster, rangeReceipts: [long.receipt, emptyRange('medium-range'), emptyRange('short-range')] });
  put('sessions/s1/wolfAttackWindow/current', { status: 'resolved', turn: 1, revision: 5,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1' });
  put('sessions/s1/wolfAttackPreparation/current', { turn: 1, revision: 2,
    shipIds: composition.shipIds, targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '',
    compositionKind: 'P', targetGroupId: 'fleet-1' });
  entropy.randomInt.mockReturnValue(0);

  await finishBoardingNormally('p-repeat-empty');

  expect(testState.documents.get(statePath)).toMatchObject({ status: 'resolved', calculationReceipt: {
    survivingWolfShips: [], returningInstanceIds: [],
  } });
  expect(testState.documents.get('sessions/s1/wolfAttackWindow/current')).toMatchObject({
    status: 'resolved', turn: 1, revision: 5,
  });
  expect(testState.documents.get('sessions/s1/wolfAttackPreparation/current')).toMatchObject({
    revision: 2, compositionKind: 'P', shipIds: composition.shipIds,
  });
  expect(testState.documents.get(`${statePath}/audit/wolf-finalized-1`)).toMatchObject({
    pStationRepeat: expect.objectContaining({ status: 'stopped', sequenceId: marker.sequenceId }),
  });
  expect(testState.documents.has('sessions/s1/wolfAttackPreparation/current/audit/p-station-repeat-wolf-attack-test-1'))
    .toBe(false);
});

it('liberates the Ancient Space Station exactly once when its last Wolf force is destroyed', async () => {
  const composition = wolfThreatComposition('P', ['wolf-battlestation', ...firstTurnWolfAttackComposition().shipIds]);
  const pTargeting = resolveWolfTargeting(composition, {}, EXPANDED_WOLF_TARGET_RING, () => 0);
  openBoardingFixture(pTargeting);
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, chartSelectionLocked: true, chartId: 'B', expansion: 'capybara',
    capybaraEnabled: true, playerCount: 19, activeVesselIds: [...session.activeVesselIds as string[], 'capybara'] });
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  const roster = state.combatRoster as WolfCombatShip[];
  const snapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyRange = (range: 'medium-range' | 'short-range') => ({ range, targetSnapshot: snapshot, targetShifts: [],
    dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(EXPANDED_WOLF_TARGET_RING.map((target) => [target, 0])) });
  const targetIds = roster.map(({ instanceId }) => instanceId);
  const longAction = { actionId: 'long-destroy-all', sourceId: 'test-long-action', range: 'long-range' as const,
    dice: { count: targetIds.length, sides: 6, successAt: 1, damagePerSuccess: 99 }, maxTargets: targetIds.length };
  const long = resolveLockedWolfRange({ range: 'long-range', actions: [longAction], roster,
    locked: { range: 'long-range', dice: [{ actionId: longAction.actionId, sourceId: longAction.sourceId,
      range: 'long-range', rolls: Array.from({ length: targetIds.length }, () => 1), successes: targetIds.length,
      damage: targetIds.length * 99, damagePerHit: 99 }] },
    assignments: [{ actionId: longAction.actionId, targetInstanceIds: targetIds }] });
  const marker = { type: 'p-station-sequence', sequenceId: 'wolf-p-station-transition-1', groupId: 'fleet-1',
    chart: 'B', coordinate: '1964', stationId: 'P', sourceTransitionId: 'transition-1', sourceCycle: 1, attackNumber: 1 };
  put(statePath, { ...state, announcementId: state.attackId, attackNumber: 1,
    preparationRevision: 2, preparation: { ...(state.preparation as Fields), revision: 2,
      shipIds: composition.shipIds, compositionKind: 'P', targetGroupId: 'fleet-1' },
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1', pStationSequence: marker,
    combatRoster: long.roster, rangeReceipts: [long.receipt, emptyRange('medium-range'), emptyRange('short-range')] });
  put('sessions/s1/wolfAttackWindow/current', { status: 'resolved', turn: 1, revision: 5,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1' });
  put('sessions/s1/wolfAttackPreparation/current', { turn: 1, revision: 2,
    shipIds: composition.shipIds, targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '',
    compositionKind: 'P', targetGroupId: 'fleet-1' });
  const pressureEntry = {
    type: 'wolf-base-arrival-pressure', status: 'operational', groupId: 'fleet-1', chart: 'B',
    coordinate: '1964', siteCode: 'P', sourceShipId: 'aegis', sourceTransitionId: 'transition-1',
    cycle: 1, revision: 1, attackStatus: 'scheduled', arrivalTiming: 'immediate',
    minimumBattleStations: 1, minimumOtherShipDamage: 20,
    missionAccess: 'blockedWhileWolfForcesRemain', recurringUntil: ['allWolfForcesDestroyed'],
  };
  const pressurePath = 'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1';
  put(pressurePath, { type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', chart: 'B', revision: 1,
    entries: [pressureEntry] });
  const schedulePath = 'sessions/s1/wolfAttackPressure/arrival-transition-1';
  put(schedulePath, { type: 'wolf-base-arrival-pressure-schedule', status: 'scheduled', sessionId: 's1',
    groupId: 'fleet-1', chart: 'B', coordinate: '1964', siteCode: 'P', sourceShipId: 'aegis',
    sourceTransitionId: 'transition-1', sourceCycle: 1, arrivalTiming: 'immediate',
    minimumBattleStations: 1, minimumOtherShipDamage: 20,
    recurringUntil: ['allWolfForcesDestroyed'], missionAccess: 'blockedWhileWolfForcesRemain' });
  entropy.randomInt.mockReturnValue(0);

  await finishBoardingNormally('p-liberation');

  const stationPath = 'sessions/s1/serverState/ancientStation';
  const liberated = testState.documents.get(stationPath);
  expect(liberated).toMatchObject({
    type: 'ancient-station-state', sessionId: 's1', chart: 'B', coordinate: '1964', groupId: 'fleet-1',
    liberation: { sequenceId: marker.sequenceId, sourceAttackId: state.attackId,
      sourceTransitionId: 'transition-1', cycle: 1, liberatedAt: expect.any(String) },
  });
  // The arrival's Wolf forces are gone: its source can no longer start an attack
  // and missions at the Station are no longer blocked.
  expect(testState.documents.get(pressurePath)).toMatchObject({ revision: 2, entries: [
    { ...pressureEntry, status: 'cleared', endedBy: 'allWolfForcesDestroyed', revision: 2 },
  ] });
  expect(testState.documents.get(schedulePath)).toMatchObject({ status: 'cleared' });

  // Rerunning the lifecycle after finalization records no second liberation.
  const pressureAfter = structuredClone(testState.documents.get(pressurePath));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get(stationPath)).toEqual(liberated);
  expect(testState.documents.get(pressurePath)).toEqual(pressureAfter);
});

// #599: Station survivors keep their damage across repeated Station attacks.
// Rule source (den-of-wolves-new-eden skill, P — Ancient Space Station): Wolves
// left standing keep attacking straight away, and only stop once none remain.
// The Battlestation (6 damage) cannot be hurt at short range, so a fleet that
// can put at most 4 on it in one attack could never liberate the Station if
// its damage reset between attacks.
function stationLongRange(
  roster: readonly WolfCombatShip[],
  battlestationDamage: number,
): ReturnType<typeof resolveLockedWolfRange> {
  const battlestationId = roster.find(({ shipId }) => shipId === 'wolf-battlestation')!.instanceId;
  const escortIds = roster.filter(({ instanceId }) => instanceId !== battlestationId).map(({ instanceId }) => instanceId);
  const actions = [
    ...(escortIds.length > 0 ? [{ actionId: 'long-destroy-escorts', sourceId: 'test-long-action', range: 'long-range' as const,
      dice: { count: escortIds.length, sides: 6, successAt: 1, damagePerSuccess: 99 }, maxTargets: escortIds.length }] : []),
    { actionId: 'long-hit-battlestation', sourceId: 'test-long-missile', range: 'long-range' as const,
      dice: { count: 1, sides: 6, successAt: 1, damagePerSuccess: battlestationDamage }, maxTargets: 1 },
  ];
  return resolveLockedWolfRange({ range: 'long-range', actions, roster,
    locked: { range: 'long-range', dice: actions.map((action) => ({ actionId: action.actionId, sourceId: action.sourceId,
      range: 'long-range' as const, rolls: Array.from({ length: action.dice.count }, () => 1),
      successes: action.dice.count, damage: action.dice.count * action.dice.damagePerSuccess,
      damagePerHit: action.dice.damagePerSuccess })) },
    assignments: actions.map((action) => ({ actionId: action.actionId,
      targetInstanceIds: action.actionId === 'long-hit-battlestation' ? [battlestationId] : escortIds })) });
}

function stationEmptyRange(roster: readonly WolfCombatShip[], range: 'medium-range' | 'short-range') {
  return { range, targetSnapshot: roster.map(({ instanceId, target }) => ({ instanceId, target })), targetShifts: [],
    dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(EXPANDED_WOLF_TARGET_RING.map((target) => [target, 0])) };
}

function stationSessionAndSource(): Readonly<{ pressurePath: string; schedulePath: string }> {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, chartSelectionLocked: true, chartId: 'B', expansion: 'capybara',
    capybaraEnabled: true, playerCount: 19, activeVesselIds: [...session.activeVesselIds as string[], 'capybara'] });
  const pressurePath = 'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1';
  put(pressurePath, { type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', chart: 'B', revision: 1,
    entries: [{
      type: 'wolf-base-arrival-pressure', status: 'operational', groupId: 'fleet-1', chart: 'B',
      coordinate: '1964', siteCode: 'P', sourceShipId: 'aegis', sourceTransitionId: 'transition-1',
      cycle: 1, revision: 1, attackStatus: 'scheduled', arrivalTiming: 'immediate',
      minimumBattleStations: 1, minimumOtherShipDamage: 20,
      missionAccess: 'blockedWhileWolfForcesRemain', recurringUntil: ['allWolfForcesDestroyed'],
    }] });
  const schedulePath = 'sessions/s1/wolfAttackPressure/arrival-transition-1';
  put(schedulePath, { type: 'wolf-base-arrival-pressure-schedule', status: 'scheduled', sessionId: 's1',
    groupId: 'fleet-1', chart: 'B', coordinate: '1964', siteCode: 'P', sourceShipId: 'aegis',
    sourceTransitionId: 'transition-1', sourceCycle: 1, arrivalTiming: 'immediate',
    minimumBattleStations: 1, minimumOtherShipDamage: 20,
    recurringUntil: ['allWolfForcesDestroyed'], missionAccess: 'blockedWhileWolfForcesRemain' });
  return { pressurePath, schedulePath };
}

const stationMarker = (attackNumber: number) => ({ type: 'p-station-sequence',
  sequenceId: 'wolf-p-station-transition-1', groupId: 'fleet-1', chart: 'B', coordinate: '1964', stationId: 'P',
  sourceTransitionId: 'transition-1', sourceCycle: 1, attackNumber });

it('records the surviving Station Battlestation damage for the restaged repeat', async () => {
  const composition = wolfThreatComposition('P', ['wolf-battlestation', ...firstTurnWolfAttackComposition().shipIds]);
  const pTargeting = resolveWolfTargeting(composition, {}, EXPANDED_WOLF_TARGET_RING, () => 0);
  openBoardingFixture(pTargeting);
  stationSessionAndSource();
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  const roster = state.combatRoster as WolfCombatShip[];
  // Attack 1: every escort is destroyed and the Battlestation takes 4 of its 6.
  const long = stationLongRange(roster, 4);
  put(statePath, { ...state, announcementId: state.attackId, attackNumber: 1,
    preparationRevision: 2, preparation: { ...(state.preparation as Fields), revision: 2,
      shipIds: composition.shipIds, compositionKind: 'P', targetGroupId: 'fleet-1' },
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1',
    pStationSequence: stationMarker(1), combatRoster: long.roster,
    rangeReceipts: [long.receipt, stationEmptyRange(roster, 'medium-range'), stationEmptyRange(roster, 'short-range')] });
  put('sessions/s1/wolfAttackWindow/current', { status: 'resolved', turn: 1, revision: 5,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1' });
  put('sessions/s1/wolfAttackPreparation/current', { turn: 1, revision: 2,
    shipIds: composition.shipIds, targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '',
    compositionKind: 'P', targetGroupId: 'fleet-1' });
  entropy.randomInt.mockReturnValue(0);

  await finishBoardingNormally('p-damaged-survivor');

  const finalized = testState.documents.get(statePath)!;
  expect(finalized).toMatchObject({ status: 'resolved', pStationRepeat: { status: 'repeat',
    survivors: [{ instanceId: '0:wolf-battlestation', shipId: 'wolf-battlestation' }], carriedDamage: [4] } });
  expect(testState.documents.get(`${statePath}/audit/wolf-finalized-1`)).toMatchObject({
    pStationRepeat: finalized.pStationRepeat,
  });
  expect(testState.documents.get('sessions/s1/wolfAttackPreparation/current')).toMatchObject({
    shipIds: ['wolf-battlestation'], compositionKind: 'p-station-repeat',
  });
  expect(testState.documents.has('sessions/s1/serverState/ancientStation')).toBe(false);
});

it('destroys the damaged Battlestation in the Station repeat and liberates the Station', async () => {
  const composition = wolfAttackCompositionForRule(1, ['wolf-battlestation'],
    { kind: 'p-station-repeat', targetGroupId: 'fleet-1' });
  const pTargeting = resolveWolfTargeting(composition, {}, EXPANDED_WOLF_TARGET_RING, () => 0);
  openBoardingFixture(pTargeting);
  const { pressurePath, schedulePath } = stationSessionAndSource();
  const statePath = 'sessions/s1/wolfAttackState/current';
  const state = testState.documents.get(statePath)!;
  // The repeat was declared carrying the Battlestation's 4 damage from attack 1.
  const carried = (state.combatRoster as WolfCombatShip[]).map((ship) => ({ ...ship, damageTaken: 4 }));
  // Two more damage at long range reaches its capacity of 6.
  const long = stationLongRange(carried, 2);
  expect(long.receipt.destroyedInstanceIds).toEqual(['0:wolf-battlestation']);
  put(statePath, { ...state, announcementId: state.attackId, attackNumber: 2,
    previousAttackId: 'wolf-attack-station-1',
    carryover: { sourceAttackId: 'wolf-attack-station-1', sourceTurn: 1,
      sourceInstanceIds: ['0:wolf-battlestation'], rosterInstanceIds: ['0:wolf-battlestation'] },
    preparationRevision: 3, preparation: { ...(state.preparation as Fields), revision: 3,
      shipIds: ['wolf-battlestation'], compositionKind: 'p-station-repeat', targetGroupId: 'fleet-1' },
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1',
    pStationSequence: stationMarker(2), pStationCarriedDamage: [4], combatRoster: long.roster,
    rangeReceipts: [long.receipt, stationEmptyRange(carried, 'medium-range'), stationEmptyRange(carried, 'short-range')] });
  put('sessions/s1/wolfAttackWindow/current', { status: 'resolved', turn: 1, revision: 6,
    targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: 'arrival-transition-1' });
  put('sessions/s1/wolfAttackPreparation/current', { turn: 1, revision: 3,
    shipIds: ['wolf-battlestation'], targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '',
    compositionKind: 'p-station-repeat', targetGroupId: 'fleet-1' });
  entropy.randomInt.mockReturnValue(0);

  await finishBoardingNormally('p-repeat-liberation');

  expect(testState.documents.get(statePath)).toMatchObject({ status: 'resolved',
    calculationReceipt: { survivingWolfShips: [] }, pStationRepeat: { status: 'stopped' } });
  expect(testState.documents.get('sessions/s1/serverState/ancientStation')).toMatchObject({
    type: 'ancient-station-state', groupId: 'fleet-1',
    liberation: { sequenceId: 'wolf-p-station-transition-1', sourceAttackId: state.attackId, cycle: 1 },
  });
  expect(testState.documents.get(pressurePath)).toMatchObject({ entries: [
    expect.objectContaining({ status: 'cleared', endedBy: 'allWolfForcesDestroyed' }),
  ] });
  expect(testState.documents.get(schedulePath)).toMatchObject({ status: 'cleared' });
});

it('rechecks the current support holder before returning an exact replay', async () => {
  admitRangeSupportChoices();
  const view = await getWolfRangeSupportActionChoice.run(request({
    sessionId: 's1', sourceId: 'highwall', range: 'short-range',
  }, 'miner-1'));
  const payload = { sessionId: 's1', requestId: 'highwall-bound-replay', expectedTurn: 1,
    expectedRevision: view.revision, sourceId: 'highwall', range: 'short-range', use: true };
  await commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1'));
  const actor = testState.documents.get('sessions/s1/players/miner-1')!;
  put('sessions/s1/players/miner-1', { ...actor, replacementStatus: 'replaced' });

  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('does not replay a support choice after the session advances to another cycle', async () => {
  admitRangeSupportChoices();
  const view = await getWolfRangeSupportActionChoice.run(request({
    sessionId: 's1', sourceId: 'highwall', range: 'short-range',
  }, 'miner-1'));
  const payload = { sessionId: 's1', requestId: 'highwall-old-cycle-replay', expectedTurn: 1,
    expectedRevision: view.revision, sourceId: 'highwall', range: 'short-range', use: true };
  await commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1'));
  const updateCount = testState.update.mock.calls.length;
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, currentTurn: 2 });

  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(testState.update).toHaveBeenCalledTimes(updateCount);
});

it('keeps a committed Highwall action applicable after its committed holder is removed', async () => {
  admitRangeSupportChoices();
  for (const [sourceId, uid, use] of [
    ['highwall', 'miner-1', true],
    ['gorgoneion-missile-array', 'gorg-captain-1', true],
    ['boa', 'recycler-1', false],
  ] as const) {
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range', requestId: `holder-removed-${sourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use }, uid));
  }
  const miner = testState.documents.get('sessions/s1/players/miner-1')!;
  put('sessions/s1/players/miner-1', { ...miner, replacementStatus: 'kicked' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: ['xo-1', 'recycler-1', 'gorg-captain-1'],
    memberShipIds: { 'xo-1': 'aegis', 'recycler-1': 'capybara', 'gorg-captain-1': 'aegis' },
  });

  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));

  expect(view.eligibleActions).toContainEqual(expect.objectContaining({
    actionId: 'highwall-short-range', sourceId: 'highwall',
  }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')?.rangeSupportChoices)
    .toMatchObject({ 'short-range': { highwall: { choice: 'used', actorUid: 'miner-1' } } });
});

it('does not replay a support choice after current shuttle custody changes revision', async () => {
  admitRangeSupportChoices();
  const view = await getWolfRangeSupportActionChoice.run(request({
    sessionId: 's1', sourceId: 'highwall', range: 'short-range',
  }, 'miner-1'));
  const payload = { sessionId: 's1', requestId: 'highwall-custody-revision-replay', expectedTurn: 1,
    expectedRevision: view.revision, sourceId: 'highwall', range: 'short-range', use: true };
  await commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1'));
  const updateCount = testState.update.mock.calls.length;
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shuttleControl: { ...(session.shuttleControl as Fields),
    highwall: { ...(session.shuttleControl as Fields).highwall as Fields, revision: 3 } } });

  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(testState.update).toHaveBeenCalledTimes(updateCount);
});

it('requires a fresh live source console to commit an otherwise valid support choice', async () => {
  admitRangeSupportChoices();
  const actor = testState.documents.get('sessions/s1/players/miner-1')!;
  put('sessions/s1/players/miner-1', { ...actor, activeConsoleRoleId: null });
  await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall',
    range: 'short-range', requestId: 'highwall-away-console', expectedTurn: 1, expectedRevision: 7,
    use: true }, 'miner-1'))).rejects.toMatchObject({ code: 'permission-denied' });
});

it('rejects a malformed support replay receipt without exposing added fields', async () => {
  admitRangeSupportChoices();
  const view = await getWolfRangeSupportActionChoice.run(request({
    sessionId: 's1', sourceId: 'highwall', range: 'short-range',
  }, 'miner-1'));
  const payload = { sessionId: 's1', requestId: 'highwall-shape-replay', expectedTurn: 1,
    expectedRevision: view.revision, sourceId: 'highwall', range: 'short-range', use: true };
  await commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1'));
  const receiptPath = 'sessions/s1/commandReceipts/highwall-shape-replay';
  const receipt = testState.documents.get(receiptPath)!;
  put(receiptPath, { ...receipt, result: { ...(receipt.result as Fields), privateReceipt: 'must-not-leak' } });

  await expect(commitWolfRangeSupportActionChoice.run(request(payload, 'miner-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps an offline entitled Executive Officer Enriched Warhead choice pending', async () => {
  enrichedWarheadFixture();
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, connected: false });
  for (let index = 0; index < 4; index += 1) await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'targeting',
    decisionSummary: { enrichedWarheads: { status: 'pending', actors: [{ uid: 'xo-1', connected: false }] } } });
});

it('passes Enriched Warheads with no cost and cannot enrich after Long Range begins', async () => {
  enrichedWarheadFixture();
  await commitAegisEnrichedWarheadChoice.run(request({ sessionId: 's1', requestId: 'enrich-pass',
    expectedTurn: 1, expectedRevision: 4, choice: 'pass' }));
  expect(testState.documents.get('sessions/s1')!.shipResources).toMatchObject({ aegis: { ore: 9 } });
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...state, currentStep: 'medium-range' });
  await expect(commitAegisEnrichedWarheadChoice.run(request({ sessionId: 's1', requestId: 'enrich-late',
    expectedTurn: 1, expectedRevision: 5, choice: 'enrich' }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('rejects a forged Enriched Warhead marker before returning range actions', async () => {
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...state, enrichedWarheads: {
    status: 'enriched', attackId: 'different-attack', turn: 1, oreCost: 0 } });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it.each([
  ['wrong printed role', { actorRoleId: 'wing-commander' }],
  ['empty actor identity', { actorUid: '' }],
  ['unrecognized receipt field', { dice: [6] }],
])('rejects an otherwise attack-bound Enriched Warhead marker with %s', async (_label, invalid) => {
  enrichedWarheadFixture();
  await commitAegisEnrichedWarheadChoice.run(request({ sessionId: 's1', requestId: 'enrich-marker-bound',
    expectedTurn: 1, expectedRevision: 4, choice: 'enrich' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...state, currentStep: 'long-range',
    enrichedWarheads: { ...(state.enrichedWarheads as Fields), ...invalid } });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it.each([
  ['unrecognized status', { status: 'forged' }],
  ['mismatched action count', { actionCount: 4 }],
  ['mismatched revision', { revision: 90 }],
  ['unrecognized resolution status', { choiceStatus: 'resolved' }],
  ['unrecognized receipt field', { dice: [6] }],
])('rejects a fingerprint-matching Escort replay with %s without consuming another die', async (_label, invalid) => {
  admitEscortRange();
  const payload = { sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range',
    requestId: 'escort-replay-bound', expectedTurn: 1, expectedRevision: 4,
    actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }] };
  await commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1'));
  const path = 'sessions/s1/commandReceipts/escort-replay-bound';
  const receipt = testState.documents.get(path)!;
  put(path, { ...receipt, result: { ...(receipt.result as Fields), ...invalid } });
  entropy.randomInt.mockClear();
  testState.update.mockClear();
  await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(testState.update).not.toHaveBeenCalled();
});

it('publishes each assigned support hit once with its printed source label', async () => {
  admitRangeSupportChoices();
  for (const [sourceId, uid] of [
    ['highwall', 'miner-1'], ['gorgoneion-missile-array', 'gorg-captain-1'], ['boa', 'recycler-1'],
  ] as const) {
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range', requestId: `support-results-${sourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use: sourceId !== 'boa' }, uid));
  }
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1',
    requestId: 'support-results-lock', expectedTurn: 1, expectedRevision: view.revision,
    range: 'short-range', actionIds: [] }));
  const payload = { sessionId: 's1', requestId: 'support-results-assign', expectedTurn: 1,
    expectedRevision: locked.revision, range: 'short-range', assignments: locked.hitSlots.map((slot: { actionId: string }) => ({
      actionId: slot.actionId, contactIds: slot.actionId === 'highwall-short-range'
        ? ['contact-1'] : ['contact-2', 'contact-3', 'contact-4'],
    })) };
  const committed = await assignWolfRangeTargets.run(request(payload));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const results = (state.memberResults as Fields[]).filter(row =>
    row.sourceId === 'highwall' || row.sourceId === 'gorgoneion-missile-array');
  expect(results.map(row => ({ sourceId: row.sourceId, effect: row.effect }))).toEqual([
    { sourceId: 'highwall', effect: 'Highwall Cannon hit' },
    ...Array.from({ length: 3 }, () => ({ sourceId: 'gorgoneion-missile-array', effect: 'Gorgoneion Missile Array hit' })),
  ]);
  expect(results.map(row => (row.outcome as Fields).damage)).toEqual([3, 1, 1, 1]);
  const saved = structuredClone([...testState.documents]);
  expect(await assignWolfRangeTargets.run(request(payload))).toEqual(committed);
  expect([...testState.documents]).toEqual(saved);
});

it('publishes each PDF Short editable hit once with its printed source label', async () => {
  admitEscortRange();
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    const view = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range' }, uid));
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range',
      requestId: `review-${sourceId}-medium-pass`, expectedTurn: 1, expectedRevision: view.revision, actions: [] }, uid));
  }
  const medium = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'review-medium-eo-pass', expectedTurn: 1,
    expectedRevision: medium.revision, range: 'medium-range', actionIds: [] }));
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    const view = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'short-range' }, uid));
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'short-range',
      requestId: `review-${sourceId}-short`, expectedTurn: 1, expectedRevision: view.revision,
      ...(sourceId === 'maliades' ? { targetContactIds: [] } : { fighterIndexes: [0, 1] }) }, uid));
  }
  const short = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  entropy.randomInt.mockReset().mockReturnValueOnce(0).mockReturnValueOnce(5);
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'review-short-eo-pass', expectedTurn: 1,
    expectedRevision: short.revision, range: 'short-range', actionIds: [] }));
  expect(locked).toMatchObject({ choiceStatus: 'targets-required', hitSlots: [
    { actionId: 'pdf-escort-wing-short-0', count: 0 }, { actionId: 'pdf-escort-wing-short-1', count: 1 },
  ] });
  const payload = { sessionId: 's1', requestId: 'review-short-pdf-assign', expectedTurn: 1,
    expectedRevision: locked.revision, range: 'short-range', assignments: [
      { actionId: 'pdf-escort-wing-short-0', contactIds: [] },
      { actionId: 'pdf-escort-wing-short-1', contactIds: ['contact-1'] },
    ] };
  const committed = await assignWolfRangeTargets.run(request(payload));
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const receipt = (attack.rangeReceipts as Fields[]).at(-1)!;
  expect(receipt).toMatchObject({ dice: [
    { actionId: 'pdf-escort-wing-short-0', successes: 0, damage: 0, rolls: [1] },
    { actionId: 'pdf-escort-wing-short-1', successes: 1, damage: 1, rolls: [6] },
  ] });
  const results = (attack.memberResults as Fields[]).filter(result => result.sourceId === 'pdf-escort-wing' && result.range === 'short-range');
  const member = projectWolfAttackMemberView({ sessionId: 's1', state: attack, serverTime: new Date().toISOString() });
  const safeResults = member.results.filter(result => result.sourceId === 'pdf-escort-wing' && result.range === 'short');
  expect(safeResults).toHaveLength(1);
  expect(results).toEqual([expect.objectContaining({ effect: 'PDF Escort Wing attack hit', outcome: { damage: 1, destroyed: true } })]);
  expect(projectPdfEscortWingMemberView(testState.documents.get('sessions/s1/serverState/pdfEscortWing')))
    .toMatchObject({ fighters: 3, losses: 1, shortResolved: true, shortRollCount: 2 });
  expect(testState.documents.get('sessions/s1')!.pdfEscortWing).toEqual({
    type: 'pdf-escort-fighter-wing-view', revision: 3, cycle: 1, capacity: 4, fighters: 3,
    launched: true, mediumResolved: true, mediumActionCount: 0, shortResolved: true, shortRollCount: 2, losses: 1,
  });
  const saved = structuredClone([...testState.documents]);
  const draws = entropy.randomInt.mock.calls.length;
  expect(await assignWolfRangeTargets.run(request(payload))).toEqual(committed);
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).toHaveBeenCalledTimes(draws);
});

const reviewReplayKinds = ['enriched', 'fighter-launch', 'fighter-range', 'fighter-pass'] as const;
type ReviewReplayKind = typeof reviewReplayKinds[number];

async function commitReviewReplayChoice(kind: ReviewReplayKind) {
  if (kind === 'enriched') {
    enrichedWarheadFixture();
    const payload = { sessionId: 's1', requestId: 'review-enriched-replay', expectedTurn: 1,
      expectedRevision: 4, choice: 'enrich' };
    const replay = () => commitAegisEnrichedWarheadChoice.run(request(payload));
    return { committed: await replay(), replay };
  }
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    fighterWingCounts: initialFighterWingCounts(),
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), aegis: {
      ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha', 'fighter-bay-bravo'],
    } } });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: ['xo-1', 'wc-1'],
    memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  if (kind === 'fighter-pass') {
    const payload = { sessionId: 's1', requestId: 'review-fighter-pass-replay', sourceId: 'fighter-wing-alpha',
      expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 };
    const replay = () => passWolfFighterLaunchChoice.run(request(payload, 'wc-1'));
    return { committed: await replay(), replay };
  }
  const launchPayload = { sessionId: 's1', requestId: 'review-fighter-launch-replay', wingId: 'fighter-wing-alpha',
    expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 };
  const launchReplay = () => launchAegisFighterWing.run(request(launchPayload, 'wc-1'));
  const launch = await launchReplay();
  if (kind === 'fighter-launch') return { committed: launch, replay: launchReplay };
  const current = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (current.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  put('sessions/s1/wolfAttackState/current', { ...current, currentStep: 'short-range',
    rangeReceipts: ['long-range', 'medium-range'].map(range => ({ range, targetSnapshot, targetShifts: [],
      dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
      destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map(target => [target, 0])),
    })) });
  const payload = { sessionId: 's1', requestId: 'review-fighter-range-replay', sourceId: 'fighter-wing-alpha',
    expectedTurn: 1, expectedRevision: current.revision, range: 'short-range', fighterIndexes: [0, 2] };
  const replay = () => commitWolfFighterRangeActionChoice.run(request(payload, 'wc-1'));
  return { committed: await replay(), replay };
}

it.each(reviewReplayKinds.flatMap(kind => ['session-cycle', 'attack-cycle', 'attack-identity']
  .map(drift => ({ kind, drift }))))('rejects a saved $kind receipt after $drift changes', async ({ kind, drift }) => {
  const { replay } = await commitReviewReplayChoice(kind);
  const session = testState.documents.get('sessions/s1')!;
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  if (drift === 'session-cycle') put('sessions/s1', { ...session, currentTurn: 2,
    turnPhase: { ...(session.turnPhase as Fields), turn: 2 } });
  else put('sessions/s1/wolfAttackState/current', { ...attack,
    ...(drift === 'attack-cycle' ? { turn: 2 } : { attackId: 'wolf-attack-replacement-same-cycle' }) });
  const saved = structuredClone([...testState.documents]);
  entropy.randomInt.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  await expect(replay()).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(testState.set).not.toHaveBeenCalled(); expect(testState.update).not.toHaveBeenCalled();
  expect(testState.remove).not.toHaveBeenCalled();
});

it.each(reviewReplayKinds)('keeps an authorized %s exact retry after its attack resolves', async kind => {
  const { committed, replay } = await commitReviewReplayChoice(kind);
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, status: 'resolved', currentStep: 'resolved', airspaceLocked: false });
  const saved = structuredClone([...testState.documents]);
  entropy.randomInt.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  expect(await replay()).toEqual({ ...committed, status: kind === 'enriched' ? 'committed' : 'replayed' });
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(testState.set).not.toHaveBeenCalled(); expect(testState.update).not.toHaveBeenCalled();
  expect(testState.remove).not.toHaveBeenCalled();
});

const attackReplayDrifts = ['session-cycle', 'attack-cycle', 'attack-id'] as const;
type AttackReplayDrift = typeof attackReplayDrifts[number];

function driftCurrentAttackForReplay(drift: AttackReplayDrift): void {
  const session = testState.documents.get('sessions/s1')!;
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  if (drift === 'session-cycle') {
    put('sessions/s1', { ...session, currentTurn: 2,
      turnPhase: { ...(session.turnPhase as Fields), turn: 2 } });
  } else {
    put('sessions/s1/wolfAttackState/current', { ...attack,
      ...(drift === 'attack-cycle' ? { turn: 2 } : { attackId: 'wolf-attack-replacement-same-cycle' }) });
  }
}

it.each(attackReplayDrifts)('rejects a saved EO range pass after its %s changes, while preserving same-attack retries', async drift => {
  admitEscortRange();
  const escortView = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1',
    sourceId: 'pdf-escort-fighter-wing', range: 'medium-range' }, 'colonel-1'));
  await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', requestId: `pdf-pass-replay-${drift}`,
    expectedTurn: 1, expectedRevision: escortView.revision, sourceId: 'pdf-escort-fighter-wing',
    range: 'medium-range', actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }] }, 'colonel-1'));
  const maliadesView = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1',
    sourceId: 'maliades', range: 'medium-range' }, 'engineer-1'));
  await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', requestId: `maliades-pass-replay-${drift}`,
    expectedTurn: 1, expectedRevision: maliadesView.revision, sourceId: 'maliades',
    range: 'medium-range', actions: [] }, 'engineer-1'));
  const eoView = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(eoView).toMatchObject({ type: 'wolf-range-action-choice-view', range: 'medium-range', revision: expect.any(Number) });
  const payload = { sessionId: 's1', requestId: `eo-pass-replay-${drift}`, expectedTurn: 1,
    expectedRevision: eoView.revision, range: 'medium-range', actionIds: [] };
  const replay = () => commitWolfRangeActionChoice.run(request(payload));
  const committed = await replay();
  expect(await replay()).toEqual(committed);

  driftCurrentAttackForReplay(drift);
  const saved = structuredClone([...testState.documents]);
  const draws = entropy.randomInt.mock.calls.length;
  entropy.randomInt.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  await expect(replay()).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(draws).toBeGreaterThan(0);
  expect(testState.set).not.toHaveBeenCalled(); expect(testState.update).not.toHaveBeenCalled();
  expect(testState.remove).not.toHaveBeenCalled();
});

it.each(attackReplayDrifts)('rejects a saved EO target assignment after its %s changes, without redrawing dice', async drift => {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const targetSnapshot = (attack.combatRoster as Array<{ instanceId: string; target: string }>)
    .map(({ instanceId, target }) => ({ instanceId, target }));
  const longReceipt = { range: 'long-range', targetSnapshot, targetShifts: [], dice: [], assignments: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map(target => [target, 0])) };
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'medium-range', rangeReceipts: [longReceipt] });
  const lock = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: `eo-lock-${drift}`,
    expectedTurn: 1, expectedRevision: 4, range: 'medium-range', actionIds: ['aegis-missile-launchers-medium'] }));
  const payload = { sessionId: 's1', requestId: `eo-assignment-${drift}`, expectedTurn: 1,
    expectedRevision: lock.revision, range: 'medium-range',
    assignments: [{ actionId: 'aegis-missile-launchers-medium', contactIds:
      Array.from({ length: lock.hitSlots[0]?.count ?? 0 }, (_, index) => `contact-${index + 1}`) }] };
  const replay = () => assignWolfRangeTargets.run(request(payload));
  const committed = await replay();
  expect(await replay()).toEqual(committed);

  driftCurrentAttackForReplay(drift);
  const saved = structuredClone([...testState.documents]);
  const draws = entropy.randomInt.mock.calls.length;
  entropy.randomInt.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  await expect(replay()).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(draws).toBeGreaterThan(0);
  expect(testState.set).not.toHaveBeenCalled(); expect(testState.update).not.toHaveBeenCalled();
  expect(testState.remove).not.toHaveBeenCalled();
});

it.each(attackReplayDrifts)('rejects a saved boarding crew choice after its %s changes, without reserving teams twice', async drift => {
  openBoardingFixture();
  const payload = { sessionId: 's1', requestId: `boarding-choice-${drift}`, expectedTurn: 1,
    expectedRevision: 10, targetShipId: 'aegis', securityTeams: 2 };
  const replay = () => commitWolfBoardingDefenceChoice.run(request(payload));
  const committed = await replay();
  expect(await replay()).toEqual(committed);

  driftCurrentAttackForReplay(drift);
  const saved = structuredClone([...testState.documents]);
  entropy.randomInt.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  await expect(replay()).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(testState.set).not.toHaveBeenCalled(); expect(testState.update).not.toHaveBeenCalled();
  expect(testState.remove).not.toHaveBeenCalled();
});

it.each(['missing', 'actor', 'request', 'range', 'revision'])(
  'rejects fighter range receipt replay with a %s committed choice binding', async drift => {
    const { replay } = await commitReviewReplayChoice('fighter-range');
    const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    const all = attack.fighterRangeChoices as Fields;
    const current = all['short-range'] as Fields;
    const choice = current['fighter-wing-alpha'] as Fields;
    const changed = drift === 'missing' ? {} : { 'fighter-wing-alpha': { ...choice,
      ...(drift === 'actor' ? { actorUid: 'another-commander' }
        : drift === 'request' ? { requestId: 'another-request' }
          : drift === 'range' ? { range: 'medium-range' } : { revision: 900 }),
    } };
    put('sessions/s1/wolfAttackState/current', { ...attack,
      fighterRangeChoices: { ...all, 'short-range': changed } });
    const saved = structuredClone([...testState.documents]);
    await expect(replay()).rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...testState.documents]).toEqual(saved);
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

it('keeps the next live range available after a canonical Ace Medium hit and target shift', async () => {
  const f = admitCommittedMediumAceForProgression();
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .resolves.toMatchObject({ range: 'short-range', contacts: expect.arrayContaining([
      expect.objectContaining({ contactId: 'contact-11', targetShipId: 'dione' }),
    ]) });
  const state = testState.documents.get(f.path)!;
  put(f.path, { ...state, fighterAcePermissions: { [f.permission.sourceId]: { ...f.permission, attackId: 'old-attack' } } });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

/** Actual source-officer/Ace handlers share the ordinary live range fixture. */
function admitCurrentAce(sourceId = 'pdf-escort-fighter-wing', range = 'medium-range') {
  admitEscortRange();
  const path = 'sessions/s1/wolfAttackState/current';
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: [...session.activeRoleIds as string[], 'wing-commander'],
    fighterWingCounts: initialFighterWingCounts() });
  put('sessions/s1/players/ace-current', { uid: 'ace-current', role: 'player', connected: true,
    replacementRoleId: 'pdf-fighter-ace', replacementStatus: null, activeConsoleRoleId: null,
    fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/wolf-commander', { uid: 'wolf-commander', role: 'player', connected: true,
    replacementRoleId: 'wolf-commander', activeConsoleRoleId: null, fleetGroupId: 'fleet-1' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...group.memberUids as string[], 'ace-current', 'wc-1', 'wolf-commander'],
    memberShipIds: { ...group.memberShipIds as Fields, 'ace-current': 'refinery-124', 'wc-1': 'aegis', 'wolf-commander': 'aegis' } });
  const attack = testState.documents.get(path)!;
  const snapshot = (attack.combatRoster as Array<Fields>).map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyRange = (atRange: string) => ({ range: atRange, targetSnapshot: snapshot, targetShifts: [],
    dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(CORE_WOLF_TARGET_RING.map(target => [target, 0])) });
  put(path, { ...attack, currentStep: range,
    ...(range === 'long-range' ? { rangeReceipts: [] } : {}),
    ...(range === 'short-range' ? { rangeReceipts: [emptyRange('long-range'), emptyRange('medium-range')] } : {}),
    aegisFighterWingState: { type: 'aegis-fighter-wing-combat-state', attackId: attack.attackId, cycle: 1, revision: 1,
      wings: { 'fighter-wing-alpha': { fighters: 4, launched: true, mediumResolved: range === 'short-range', shortResolved: false, losses: 0 },
        'fighter-wing-bravo': { fighters: 4, launched: false, mediumResolved: false, shortResolved: false, losses: 0 } } },
    fighterLaunchChoices: { ...attack.fighterLaunchChoices as Fields, 'fighter-wing-alpha': {
      type: 'wolf-fighter-launch-choice', status: 'launched', sourceId: 'fighter-wing-alpha',
      attackId: attack.attackId, turn: 1, revision: 4, actorUid: 'wc-1', actorRoleId: 'wing-commander', requestId: 'ace-alpha-launch',
    } } });
  const permissionPayload = () => ({ sessionId: 's1', requestId: `ace-permission-${sourceId}`,
    attackId: attack.attackId, expectedRevision: testState.documents.get(path)!.revision, sourceId, fighterIndex: 0 });
  return { path, sourceId, officer: sourceId === 'pdf-escort-fighter-wing' ? 'colonel-1' : 'wc-1',
    permissionPayload, actionPayload: () => ({ sessionId: 's1', requestId: `ace-action-${sourceId}`,
      attackId: attack.attackId, expectedRevision: testState.documents.get(path)!.revision,
      targetId: 'contact-11', range: range.replace('-range', ''), sourceId, fighterIndex: 0,
      permissionRequestId: `ace-permission-${sourceId}`, permissionRevision: 1 }) };
}

// Owner ruling 2026-11-05: the Wing Commander may grant Ace permission through the range steps until the Ace has acted.
it.each(['long-range', 'medium-range', 'short-range'])('lets the Wing Commander grant Fighter Ace permission at %s', async range => {
  const f = admitCurrentAce('fighter-wing-alpha', range);
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).resolves.toMatchObject({
    status: 'committed', sourceId: 'fighter-wing-alpha', actorRoleId: 'wing-commander', fighterIndex: 0,
  });
});

it('refuses Fighter Ace permission from a console a scout taxi carried into another part of a split fleet (#647)', async () => {
  // #647: the Wing Commander now stands aboard Shepherd in fleet-2; the Wing Commander console stayed with AEGIS in fleet-1.
  const f = admitCurrentAce('fighter-wing-alpha');
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, fleetPartitionRevision: 1 });
  put('sessions/s1/players/wc-1', { ...testState.documents.get('sessions/s1/players/wc-1')!, fleetGroupId: 'fleet-2' });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  const berths = Object.fromEntries(Object.entries(group.memberShipIds as Record<string, string>)
    .filter(([uid]) => uid !== 'wc-1'));
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    vesselIds: (group.vesselIds as string[]).filter((shipId) => shipId !== 'shepherd'),
    memberUids: (group.memberUids as string[]).filter((uid) => uid !== 'wc-1'), memberShipIds: berths });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['wc-1'],
    memberShipIds: { 'wc-1': 'shepherd' } });
  const saved = structuredClone([...testState.documents]);
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).rejects.toMatchObject({
    code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/),
  });
  expect([...testState.documents]).toEqual(saved);
});

// #645 (from #647): the Fighter Ace permission checks the Wing Commander's own part of a split
// fleet directly, for the source ship and for the Fighter Ace who would fly the fighter.
// The refusal speaks only of the officer's own part (#645 risk review M1): Refinery 124 in another
// part, or no Fighter Ace aboard Refinery 124 in this part. Neither says where an Ace is, so the
// other part's players stay unseen. Each states what permission needs, not a wait (re-check R-S1),
// so it stays true once Refinery 124 is lost.
const ACE_HOST_AWAY = 'Refinery 124 is with another part of the fleet. Fighter Ace permission needs ' +
  'Refinery 124 in your part of the fleet.';
const ACE_NOT_IN_PART = 'No Fighter Ace is aboard Refinery 124 in your part of the fleet. Fighter Ace ' +
  'permission needs a Fighter Ace aboard Refinery 124.';
function splitAceFleet(otherPart: Fields): void {
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, fleetPartitionRevision: 1 });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  const otherVessels = otherPart.vesselIds as string[];
  const otherMembers = otherPart.memberUids as string[];
  const vesselIds = (group.vesselIds as string[]).filter((shipId) => !otherVessels.includes(shipId));
  put('sessions/s1/fleetGroups/fleet-1', { ...group, vesselIds,
    memberUids: (group.memberUids as string[]).filter((uid) => !otherMembers.includes(uid)),
    memberShipIds: Object.fromEntries(Object.entries(group.memberShipIds as Record<string, string>)
      .filter(([uid]) => !otherMembers.includes(uid))) });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', ...otherPart });
  for (const uid of otherMembers) {
    const player = testState.documents.get(`sessions/s1/players/${uid}`);
    if (player) put(`sessions/s1/players/${uid}`, { ...player, fleetGroupId: 'fleet-2' });
  }
}

it('lets the Wing Commander grant Fighter Ace permission to an Ace in the same part of a split fleet (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['icebreaker'], memberUids: [] });
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).resolves.toMatchObject({
    status: 'committed', sourceId: 'fighter-wing-alpha', actorRoleId: 'wing-commander',
  });
});

it('refuses, in the crew\'s words, Fighter Ace permission while Refinery 124 is in the other part of a split fleet (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['refinery-124'], memberUids: ['ace-current', 'colonel-1'],
    memberShipIds: { 'ace-current': 'refinery-124', 'colonel-1': 'refinery-124' } });
  const saved = structuredClone([...testState.documents]);
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).rejects.toMatchObject({
    code: 'permission-denied', message: ACE_HOST_AWAY,
  });
  expect([...testState.documents]).toEqual(saved);
});

it('grants Fighter Ace permission once a scout taxi carries the Ace aboard Refinery 124 in the Wing Commander\'s part, and not before (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['shepherd'], memberUids: ['ace-current', 'pilot'],
    memberShipIds: { 'ace-current': 'shepherd', pilot: 'shepherd' } });
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).rejects.toMatchObject({
    code: 'permission-denied', message: ACE_NOT_IN_PART,
  });
  const groups = ['fleet-1', 'fleet-2'].map((id) => testState.documents.get(`sessions/s1/fleetGroups/${id}`)!) as never[];
  const taxi = planFleetTaxiTransfer({ actorUid: 'pilot', groups, sourceGroupId: 'fleet-2', targetGroupId: 'fleet-1',
    anchorShipId: 'shepherd', targetShipId: 'refinery-124', payload: { kind: 'players', playerUids: ['ace-current'] },
    passengers: [{ uid: 'ace-current', groupId: 'fleet-2', hostShipId: 'shepherd', connected: true }] });
  for (const group of taxi.groups) put(`sessions/s1/fleetGroups/${group.id}`, { ...group });
  put('sessions/s1/players/ace-current', { ...testState.documents.get('sessions/s1/players/ace-current')!,
    fleetGroupId: taxi.targetGroupId });
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).resolves.toMatchObject({
    status: 'committed', sourceId: 'fighter-wing-alpha',
  });
});

// #645 (craft-part-check review S2): the permission view keeps the attack to the officer's own part.
it('refuses the Fighter Ace permission view to a Wing Commander a scout taxi carried into another part of a split fleet (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['shepherd'], memberUids: ['wc-1'], memberShipIds: { 'wc-1': 'shepherd' } });
  await expect(getPdfFighterAcePermissionView.run(request({ sessionId: 's1', sourceId: 'fighter-wing-alpha' }, f.officer)))
    .rejects.toMatchObject({ code: 'permission-denied',
      message: 'Your console’s ship is with another part of the fleet. Take a scout taxi back aboard to use it.' });
});

it('tells the Wing Commander Refinery 124 is in another part of a split fleet, not where a Fighter Ace is (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['refinery-124'], memberUids: ['ace-current', 'colonel-1'],
    memberShipIds: { 'ace-current': 'refinery-124', 'colonel-1': 'refinery-124' } });
  await expect(getPdfFighterAcePermissionView.run(request({ sessionId: 's1', sourceId: 'fighter-wing-alpha' }, f.officer)))
    .resolves.toMatchObject({ status: 'waiting', reason: 'refinery-124-in-other-part', availableFighterIndexes: [] });
});

// #645 (risk review M1): with Refinery 124 in the Wing Commander's part and the Ace in the other
// part (case a), the view says only that no Fighter Ace is ready aboard Refinery 124.
it('tells the Wing Commander no Fighter Ace is ready aboard Refinery 124 when the Ace is in the other part (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['shepherd'], memberUids: ['ace-current', 'pilot'],
    memberShipIds: { 'ace-current': 'shepherd', pilot: 'shepherd' } });
  await expect(getPdfFighterAcePermissionView.run(request({ sessionId: 's1', sourceId: 'fighter-wing-alpha' }, f.officer)))
    .resolves.toMatchObject({ status: 'waiting', reason: 'current-ace-unavailable', availableFighterIndexes: [] });
});

// #645 (risk review M1, mutant R1-M27): an Ace in the Wing Commander's own part who is away from
// Refinery 124 does not count as aboard it, so the grant gets the own-part refusal.
it('refuses Fighter Ace permission while the Ace in the Wing Commander\'s part is away from Refinery 124 (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  splitAceFleet({ vesselIds: ['icebreaker'], memberUids: [] });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberShipIds: { ...group.memberShipIds as Fields, 'ace-current': 'shepherd' } });
  const saved = structuredClone([...testState.documents]);
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))).rejects.toMatchObject({
    code: 'permission-denied', message: ACE_NOT_IN_PART,
  });
  expect([...testState.documents]).toEqual(saved);
});

// #645 (risk review M1): the grant's refusal is decided from the Wing Commander's own part, so it is
// the same whether the other part's Ace is connected, disconnected or gone.
it('refuses Fighter Ace permission in the same words whatever the other part\'s Ace is doing (#645)', async () => {
  for (const [otherPart, words] of [
    [{ vesselIds: ['refinery-124'], memberUids: ['ace-current', 'colonel-1'],
      memberShipIds: { 'ace-current': 'refinery-124', 'colonel-1': 'refinery-124' } }, ACE_HOST_AWAY],
    [{ vesselIds: ['shepherd'], memberUids: ['ace-current', 'pilot'],
      memberShipIds: { 'ace-current': 'shepherd', pilot: 'shepherd' } }, ACE_NOT_IN_PART],
  ] as const) {
    resetFixture();
    const f = admitCurrentAce('fighter-wing-alpha');
    splitAceFleet(otherPart);
    const ace = () => testState.documents.get('sessions/s1/players/ace-current')!;
    const refusal = async () => grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer))
      .then(() => 'granted', (error: { code?: string; message?: string }) => `${error.code}: ${error.message}`);
    const connected = await refusal();
    put('sessions/s1/players/ace-current', { ...ace(), connected: false });
    const disconnected = await refusal();
    put('sessions/s1/players/ace-current', { ...ace(), connected: true });
    const reconnected = await refusal();
    testState.documents.delete('sessions/s1/players/ace-current');
    const gone = await refusal();
    expect([connected, disconnected, reconnected, gone]).toEqual(Array(4).fill(`permission-denied: ${words}`));
  }
});

it('refuses a further Wing Commander Ace permission once the Ace has acted in this attack', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  await commitPdfFighterAceCombat.run(request(f.actionPayload(), 'ace-current'));
  const saved = structuredClone([...testState.documents]);
  await expect(grantPdfFighterAcePermission.run(request({ ...f.permissionPayload(), requestId: 'ace-permission-after-action',
    fighterIndex: 1 }, f.officer))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/already acted/i) });
  expect([...testState.documents]).toEqual(saved);
});

it('captures the earlier Commander adjustment in the actual Ace action and preserves the next range', async () => {
  const f = admitCurrentAce();
  await applyWolfCommanderRangeTargetAdjustment.run(request({ sessionId: 's1', requestId: 'commander-before-real-ace',
    attackId: 'wolf-attack-test-1', expectedTurn: 1, expectedRevision: 4, range: 'medium-range', rosterIndex: 10, delta: 1 }, 'wolf-commander'));
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  await commitPdfFighterAceCombat.run(request({ ...f.actionPayload(), targetShift: 1 }, 'ace-current'));
  const state = testState.documents.get(f.path)!;
  expect((state.pdfFighterAceAction as Fields).rosterBefore).toMatchObject([
    ...Array.from({ length: 10 }, () => expect.anything()), expect.objectContaining({ target: 'dione' }),
    ...Array.from({ length: targeting.rolls.length - 11 }, () => expect.anything()),
  ]);
  expect((state.combatRoster as Array<Fields>)[10]).toMatchObject({ target: 'icebreaker', damageTaken: 1 });
  await expect(getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: f.sourceId, range: 'medium-range' }, f.officer)))
    .resolves.toMatchObject({ range: 'medium-range', targets: expect.arrayContaining([
      expect.objectContaining({ instanceId: 'contact-11', targetNumber: 3 }),
    ]) });
  for (const [sourceId, uid] of [['fighter-wing-alpha', 'wc-1'], ['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    const handler = sourceId === 'fighter-wing-alpha' ? commitWolfFighterRangeActionChoice : commitWolfEscortRangeActionChoice;
    await handler.run(request({ sessionId: 's1', sourceId, range: 'medium-range', requestId: `ordered-pass-${sourceId}`,
      expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision, actions: [] }, uid));
  }
  await expect(commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'ordered-medium-lock', expectedTurn: 1,
    expectedRevision: testState.documents.get(f.path)!.revision, range: 'medium-range', actionIds: [] })))
    .resolves.toMatchObject({ currentStep: 'short-range' });
  await expect(getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: f.sourceId, range: 'short-range' }, f.officer)))
    .resolves.toMatchObject({ range: 'short-range', fighters: [{ fighterIndex: 0 }, { fighterIndex: 1 }, { fighterIndex: 2 }, { fighterIndex: 3 }] });
});

it.each(['pdf-escort-fighter-wing', 'fighter-wing-alpha'])('excludes the surviving Ace fighter from ordinary %s range actions', async sourceId => {
  const f = admitCurrentAce(sourceId);
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  await commitPdfFighterAceCombat.run(request(f.actionPayload(), 'ace-current'));
  const read = sourceId === 'pdf-escort-fighter-wing' ? getWolfEscortRangeActionChoice : getWolfFighterRangeActionChoice;
  const commit = sourceId === 'pdf-escort-fighter-wing' ? commitWolfEscortRangeActionChoice : commitWolfFighterRangeActionChoice;
  const view = await read.run(request({ sessionId: 's1', sourceId, range: 'medium-range' }, f.officer));
  expect(view.fighters.map(({ fighterIndex }: { fighterIndex: number }) => fighterIndex)).toEqual([1, 2, 3]);
  const saved = structuredClone([...testState.documents]);
  await expect(commit.run(request({ sessionId: 's1', requestId: 'double-spend-ace-fighter', sourceId,
    expectedTurn: 1, expectedRevision: view.revision, range: 'medium-range',
    actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-11' }] }, f.officer)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
});

// Batch D risk review 3, N1: a Commander dial stays private until its range commits.
// A Fighter Ace acting after the dial persists a roster that already carries it,
// so the attacked part must still see the contact's committed target until then.
it('keeps a pending Commander dial off the attacked part\'s contact cards after a Fighter Ace acts (N1)', async () => {
  const f = admitCurrentAce();
  const project = () => projectWolfAttackMemberView({ sessionId: 's1',
    state: testState.documents.get(f.path), serverTime: new Date().toISOString() });
  const committedTarget = project().contacts?.[10]?.targetShipId;
  expect(committedTarget).toEqual(expect.any(String));
  const dial = await applyWolfCommanderRangeTargetAdjustment.run(request({ sessionId: 's1', requestId: 'commander-before-ace-n1',
    attackId: 'wolf-attack-test-1', expectedTurn: 1, expectedRevision: 4, range: 'medium-range', rosterIndex: 10, delta: 1 }, 'wolf-commander'));
  expect(dial.toTarget).not.toBe(committedTarget);
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  await commitPdfFighterAceCombat.run(request(f.actionPayload(), 'ace-current'));
  expect((testState.documents.get(f.path)!.combatRoster as Array<Fields>)[10]).toMatchObject({ target: dial.toTarget });

  const afterAce = project();
  expect(afterAce.contacts?.[10]).toMatchObject({ contactId: 'contact-11', targetShipId: committedTarget });
  expect(JSON.stringify(afterAce)).not.toMatch(/commander-before-ace-n1|wolf-commander/);

  for (const [sourceId, uid] of [['fighter-wing-alpha', 'wc-1'], ['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    const handler = sourceId === 'fighter-wing-alpha' ? commitWolfFighterRangeActionChoice : commitWolfEscortRangeActionChoice;
    await handler.run(request({ sessionId: 's1', sourceId, range: 'medium-range', requestId: `n1-pass-${sourceId}`,
      expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision, actions: [] }, uid));
  }
  await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'n1-medium-lock', expectedTurn: 1,
    expectedRevision: testState.documents.get(f.path)!.revision, range: 'medium-range', actionIds: [] }));
  expect(project().contacts?.[10]).toMatchObject({ contactId: 'contact-11', targetShipId: dial.toTarget });
});

it('rejects an Ace action using a fighter already committed to ordinary range combat', async () => {
  const f = admitCurrentAce();
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', requestId: 'ordinary-before-ace',
    expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision, sourceId: f.sourceId,
    range: 'medium-range', actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-11' }] }, f.officer));
  const saved = structuredClone([...testState.documents]);
  await expect(commitPdfFighterAceCombat.run(request(f.actionPayload(), 'ace-current')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
});

it('persists one Ace loss and three ordinary AEGIS Short losses without charging the Ace loss twice', async () => {
  const f = admitCurrentAce('fighter-wing-alpha', 'short-range');
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  const payload = { ...f.actionPayload(), extraTargetId: 'contact-11' };
  await expect(commitPdfFighterAceCombat.run(request(payload, 'ace-current')))
    .resolves.toMatchObject({ fighterDestroyed: true, escaped: true, aceDied: false });
  expect(testState.documents.get('sessions/s1')!.fighterWingCounts).toMatchObject({ 'fighter-wing-alpha': { count: 3, revision: 1 } });
  const view = await getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', sourceId: f.sourceId, range: 'short-range' }, f.officer));
  expect(view.fighters.map(({ fighterIndex }: { fighterIndex: number }) => fighterIndex)).toEqual([0, 1, 2]);
  await commitWolfFighterRangeActionChoice.run(request({ sessionId: 's1', sourceId: f.sourceId,
    requestId: 'remaining-alpha-short', expectedTurn: 1, expectedRevision: view.revision, range: 'short-range', fighterIndexes: [0, 1, 2] }, f.officer));
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, requestId: `ace-short-pass-${sourceId}`,
      expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision, range: 'short-range',
      ...(sourceId === 'maliades' ? { targetContactIds: [] } : { fighterIndexes: [] }) }, uid));
  }
  entropy.randomInt.mockReset().mockReturnValue(0);
  const lock = { sessionId: 's1', requestId: 'ace-short-lock', expectedTurn: 1,
    expectedRevision: testState.documents.get(f.path)!.revision, range: 'short-range', actionIds: [] };
  const locked = await commitWolfRangeActionChoice.run(request(lock));
  expect(locked).toMatchObject({ choiceStatus: 'targets-required' });
  await expect(assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'ace-short-assign',
    expectedTurn: 1, expectedRevision: locked.revision, range: 'short-range',
    assignments: locked.hitSlots.map(({ actionId }: { actionId: string }) => ({ actionId, contactIds: [] })) })))
    .resolves.toMatchObject({ currentStep: 'boarding' });
  expect(testState.documents.get('sessions/s1')!.fighterWingCounts).toMatchObject({
    'fighter-wing-alpha': { count: 0, revision: 2 }, 'fighter-wing-bravo': { count: 4, revision: 0 } });
  const saved = structuredClone([...testState.documents]);
  await expect(commitWolfRangeActionChoice.run(request(lock))).resolves.toEqual(locked);
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).toHaveBeenCalledTimes(3);
});

it('rejects future Commander revisions before the Ace captures a malformed combat ledger', async () => {
  const f = admitCurrentAce();
  await applyWolfCommanderRangeTargetAdjustment.run(request({ sessionId: 's1', requestId: 'commander-future-ace',
    attackId: 'wolf-attack-test-1', expectedTurn: 1, expectedRevision: 4, range: 'medium-range', rosterIndex: 10, delta: 1 }, 'wolf-commander'));
  const state = testState.documents.get(f.path)!;
  const all = state.commanderRangeAdjustments as Fields;
  put(f.path, { ...state, commanderRangeAdjustments: { ...all, 'medium-range': { ...all['medium-range'] as Fields, revision: 99 } } });
  await expect(getPdfFighterAceCombatView.run(request({ sessionId: 's1' }, 'ace-current')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it.each(['permission', 'action'])('rejects an old Ace %s retry after the current attack identity changes', async kind => {
  const f = admitCurrentAce();
  const permission = f.permissionPayload();
  await grantPdfFighterAcePermission.run(request(permission, f.officer));
  const action = f.actionPayload();
  if (kind === 'action') await commitPdfFighterAceCombat.run(request(action, 'ace-current'));
  const state = testState.documents.get(f.path)!;
  put(f.path, { ...state, attackId: 'new-attack-same-cycle' });
  const saved = structuredClone([...testState.documents]);
  const handler = kind === 'permission' ? grantPdfFighterAcePermission : commitPdfFighterAceCombat;
  await expect(handler.run(request(kind === 'permission' ? permission : action, kind === 'permission' ? f.officer : 'ace-current')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents]).toEqual(saved);
});

it('acknowledges the same committed fatal Ace action without rolling or applying death and losses again', async () => {
  const f = admitCurrentAce('fighter-wing-alpha', 'long-range');
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  entropy.randomInt.mockReset().mockReturnValue(1);
  const payload = { ...f.actionPayload(), targetId: 'contact-1' };
  const committed = await commitPdfFighterAceCombat.run(request(payload, 'ace-current'));
  expect(committed).toMatchObject({ aceDied: true, fighterDestroyed: true });
  expect(testState.documents.get('sessions/s1/players/ace-current')).toMatchObject({ replacementStatus: 'awaiting-re-role' });
  const saved = structuredClone([...testState.documents]);
  await expect(commitPdfFighterAceCombat.run(request(payload, 'ace-current'))).resolves.toEqual({ ...committed, status: 'replayed' });
  expect([...testState.documents]).toEqual(saved);
  expect(entropy.randomInt).toHaveBeenCalledTimes(3);
});

// #481: an escaping player who is not on the action's console hears the console
// refusal, as these actions always answered, and never the escape refusal first.
const escaping = { status: 'pending', shipId: 'aegis', destructionEventId: 'damage-destroyed-aegis', revision: 8 };

it.each([
  ['launchAegisFighterWing', () => launchAegisFighterWing, { sessionId: 's1', requestId: 'escape-launch', expectedTurn: 1,
    expectedRevision: 4, expectedWingRevision: 0, wingId: 'fighter-wing-alpha' }, 'The active AEGIS Wing Commander console is required.'],
  ['commitAegisEnrichedWarheadChoice', () => commitAegisEnrichedWarheadChoice, { sessionId: 's1', requestId: 'escape-enrich',
    expectedTurn: 1, expectedRevision: 4, choice: 'enrich' }, 'The active AEGIS Executive Officer console is required.'],
  ['applyAegisCommandAndControl', () => applyAegisCommandAndControl, { sessionId: 's1', requestId: 'escape-cnc',
    expectedTurn: 1, expectedRevision: 4, rosterIndex: 0 }, 'The active AEGIS Executive Officer console is required.'],
  ['passAegisCommandAndControl', () => passAegisCommandAndControl, { sessionId: 's1', requestId: 'escape-cnc-pass',
    expectedTurn: 1, expectedRevision: 4 }, 'The active AEGIS Executive Officer console is required.'],
  ['launchPdfEscortWing', () => launchPdfEscortWingCommand, { sessionId: 's1', requestId: 'escape-pdf', expectedTurn: 1,
    expectedRevision: 4, expectedWingRevision: 0 }, 'The active P.D.F. Colonel console is required.'],
  ['launchDioneMaliades', () => launchDioneMaliades, { sessionId: 's1', requestId: 'escape-maliades', expectedTurn: 1,
    expectedRevision: 4 }, 'The active Dione Engineer console is required.'],
] as const)('%s refuses an escaping caller off its console with the console refusal', async (_name, handler, data, message) => {
  put('sessions/s1/players/escaper', { uid: 'escaper', role: 'player', connected: true, assignedRoleId: 'quartermaster',
    activeConsoleRoleId: null, fleetGroupId: 'fleet-1', escapeState: escaping });
  const saved = structuredClone([...testState.documents]);
  await expect(handler().run(request(data, 'escaper'))).rejects.toMatchObject({ code: 'permission-denied', message });
  expect([...testState.documents]).toEqual(saved);
});

it('refuses an escaping non-Captain the Gorgoneion support choice with the Captain refusal, as before the module', async () => {
  // Escape never applied to the Gorgoneion Missile Array source (#480 risk review 2, S1).
  admitRangeSupportChoices();
  const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1',
    sourceId: 'gorgoneion-missile-array', range: 'short-range' }, 'gorg-captain-1'));
  const payload = { sessionId: 's1', requestId: 'escaping-gorg-support', expectedTurn: 1,
    expectedRevision: view.revision, sourceId: 'gorgoneion-missile-array', range: 'short-range', use: false };
  const miner = testState.documents.get('sessions/s1/players/miner-1')!;
  put('sessions/s1/players/miner-1', { ...miner, escapeState: escaping });
  const captain = testState.documents.get('sessions/s1/players/gorg-captain-1')!;
  put('sessions/s1/players/gorg-captain-1', { ...captain, escapeState: escaping, replacementStatus: 'awaiting-role' });
  const saved = structuredClone([...testState.documents]);

  for (const uid of ['miner-1', 'gorg-captain-1']) {
    await expect(commitWolfRangeSupportActionChoice.run(request(payload, uid))).rejects.toMatchObject({
      code: 'permission-denied', message: 'The current Gorgoneion Captain replacement is required.',
    });
  }
  expect([...testState.documents]).toEqual(saved);
});

it('still refuses an escaping shuttle holder the support choice with the escape refusal', async () => {
  admitRangeSupportChoices();
  const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall',
    range: 'short-range' }, 'miner-1'));
  const miner = testState.documents.get('sessions/s1/players/miner-1')!;
  put('sessions/s1/players/miner-1', { ...miner, escapeState: escaping });
  const saved = structuredClone([...testState.documents]);
  await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall',
    range: 'short-range', requestId: 'escaping-highwall-support', expectedTurn: 1,
    expectedRevision: view.revision, use: false }, 'miner-1'))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Flee the destroyed ship before taking another ship action.',
  });
  expect([...testState.documents]).toEqual(saved);
});

it('refuses an escaping source officer off the console with the console refusal before granting Ace permission', async () => {
  const f = admitCurrentAce();
  put('sessions/s1/players/escaper', { uid: 'escaper', role: 'player', connected: true, assignedRoleId: 'quartermaster',
    activeConsoleRoleId: null, fleetGroupId: 'fleet-1', escapeState: escaping });
  await expect(grantPdfFighterAcePermission.run(request(f.permissionPayload(), 'escaper'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'The active P.D.F. Colonel console is required.',
  });
});

it('refuses an escaping Ace with the unique-Ace refusal, and still reads back an action committed before escaping', async () => {
  const f = admitCurrentAce();
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  const ace = testState.documents.get('sessions/s1/players/ace-current')!;
  const payload = f.actionPayload();
  put('sessions/s1/players/ace-current', { ...ace, escapeState: escaping });
  await expect(commitPdfFighterAceCombat.run(request(payload, 'ace-current'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only the unique current P.D.F. Fighter Ace may take this action.',
  });

  put('sessions/s1/players/ace-current', ace);
  const committed = await commitPdfFighterAceCombat.run(request(payload, 'ace-current'));
  const current = testState.documents.get('sessions/s1/players/ace-current')!;
  put('sessions/s1/players/ace-current', { ...current, escapeState: escaping });
  await expect(commitPdfFighterAceCombat.run(request(payload, 'ace-current')))
    .resolves.toEqual({ ...committed, status: 'replayed' });
});

// #480 risk review 2b, SF1: the escape transition clears the console, so an
// escaping caller of a Wolf range action is off its console and hears the
// console refusal, as on origin/main; an escaping holder still hears the escape.
const wolfRangeEscapeCases = [
  ['commitWolfRangeActionChoice', () => commitWolfRangeActionChoice, { sessionId: 's1', requestId: 'escape-range',
    expectedTurn: 1, expectedRevision: 4, range: 'long-range', actionIds: [] }, 'executive-officer',
  'The active AEGIS Executive Officer console is required.'],
  ['assignWolfRangeTargets', () => assignWolfRangeTargets, { sessionId: 's1', requestId: 'escape-assign',
    expectedTurn: 1, expectedRevision: 4, range: 'medium-range',
    assignments: [{ actionId: 'aegis-missile-launchers', contactIds: ['contact-1'] }] }, 'executive-officer',
  'The active AEGIS Executive Officer console is required.'],
  ['commitWolfFighterRangeActionChoice', () => commitWolfFighterRangeActionChoice, { sessionId: 's1',
    requestId: 'escape-fighter-range', expectedTurn: 1, expectedRevision: 4, range: 'short-range',
    sourceId: 'fighter-wing-alpha', fighterIndexes: [0] }, 'wing-commander',
  'The active AEGIS Wing Commander console is required.'],
  ['commitWolfEscortRangeActionChoice', () => commitWolfEscortRangeActionChoice, { sessionId: 's1',
    requestId: 'escape-escort-range', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range', expectedTurn: 1,
    expectedRevision: 4, actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }] },
  'refinery-124-pdf-colonel', 'The active P.D.F. Colonel console is required.'],
  ['passWolfFighterLaunchChoice', () => passWolfFighterLaunchChoice, { sessionId: 's1', requestId: 'escape-launch-pass',
    sourceId: 'maliades', expectedTurn: 1, expectedRevision: 4 }, 'dione-engineer',
  'The active Dione Engineer console is required.'],
] as const;

it.each(wolfRangeEscapeCases)('%s refuses an escaping caller, whose console the escape cleared, with the console refusal',
  async (_name, handler, data, roleId, message) => {
    put('sessions/s1/players/escaper', { uid: 'escaper', role: 'player', connected: true, assignedRoleId: roleId,
      activeConsoleRoleId: null, fleetGroupId: 'fleet-1', escapeState: escaping });
    const saved = structuredClone([...testState.documents]);
    await expect(handler().run(request(data, 'escaper'))).rejects.toMatchObject({ code: 'permission-denied', message });
    expect([...testState.documents]).toEqual(saved);
  });

it.each(wolfRangeEscapeCases)('%s still refuses an escaping caller holding its console with the escape refusal',
  async (_name, handler, data, roleId) => {
    put('sessions/s1/players/escaper', { uid: 'escaper', role: 'player', connected: true, assignedRoleId: roleId,
      activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1', escapeState: escaping });
    const saved = structuredClone([...testState.documents]);
    await expect(handler().run(request(data, 'escaper'))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Flee the destroyed ship before taking another ship action.',
    });
    expect([...testState.documents]).toEqual(saved);
  });

it.each(['ring', 'nebula'] as const)(
  'keeps a resolved attack\'s declared target ring readable after a ship reaches New Eden by the %s later that cycle (#594)',
  async (via) => {
    const f = admitCurrentAce();
    const attack = testState.documents.get(f.path)!;
    put(f.path, { ...attack, status: 'resolved', currentStep: 'resolved', airspaceLocked: false,
      calculationReceipt: { ...attack.calculationReceipt as Fields, type: 'wolf-combat-calculation', step: 'resolved' } });
    const session = testState.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, turnPhase: { ...session.turnPhase as Fields,
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true } } });
    const declared = await getPdfFighterAceCombatView.run(request({ sessionId: 's1' }, 'ace-current'));

    // The attack is over and movement reopened: the Shepherd now reaches New Eden in the same cycle.
    put('sessions/s1', { ...testState.documents.get('sessions/s1')!,
      shipActionClosures: { shepherd: { reason: 'reached-new-eden', via, cycle: 1 } } });
    await expect(getPdfFighterAceCombatView.run(request({ sessionId: 's1' }, 'ace-current'))).resolves.toEqual(declared);
  },
);

// #628 owner decision (2026-12-01): the Admiral operates the AEGIS Battle Sheet
// whenever no Executive Officer is seated; while one is seated, only the
// Executive Officer may.
function seatAegisPlayer(uid: string, roleId: string, fields: Fields = {}): void {
  put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, assignedRoleId: roleId,
    seatId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1', ...fields });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...new Set([...(group.memberUids as string[]), uid])],
    memberShipIds: { ...(group.memberShipIds as Fields), [uid]: 'aegis' } });
}

/** A 12-player table: no Executive Officer seat; the Admiral and Wing Commander are aboard AEGIS. */
function admiralOperatesBattleSheet(): void {
  testState.documents.delete('sessions/s1/players/xo-1');
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: [], memberShipIds: {} });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['admiral', 'wing-commander'] });
  seatAegisPlayer('admiral-1', 'admiral');
  seatAegisPlayer('wc-1', 'wing-commander');
}

function lockLongRange(uid: string, requestId: string) {
  return commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId, expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'] }, uid));
}

it('lets the seated Admiral read, lock and assign AEGIS Long Range fire when no Executive Officer is seated (#628)', async () => {
  admiralOperatesBattleSheet();
  expect(await getWolfRangeActionChoice.run(request({ sessionId: 's1' }, 'admiral-1'))).toMatchObject({
    type: 'wolf-range-action-choice-view', range: 'long-range', choiceStatus: 'pending',
    eligibleActions: [{ actionId: 'aegis-missile-launchers-long' }] });
  expect(await lockLongRange('admiral-1', 'admiral-long-lock')).toMatchObject({ choiceStatus: 'targets-required' });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.rangeDecisions).toMatchObject({
    'long-range': { status: 'locked', actorUid: 'admiral-1', actorRoleId: 'admiral' } });
  const applied = await assignWolfRangeTargets.run(request({ sessionId: 's1', requestId: 'admiral-long-assign',
    expectedTurn: 1, expectedRevision: 5, range: 'long-range',
    assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }] }, 'admiral-1'));
  expect(applied).toMatchObject({ status: 'committed', currentStep: 'medium-range' });
});

it('refuses the Admiral every Battle Sheet range action while an Executive Officer is seated, even away from the console (#628)', async () => {
  seatAegisPlayer('admiral-1', 'admiral');
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!,
    connected: false, activeConsoleRoleId: null });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }, 'admiral-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(lockLongRange('admiral-1', 'admiral-while-xo-seated'))
    .rejects.toMatchObject({ code: 'permission-denied', message: 'The active AEGIS Executive Officer console is required.' });
  expect(testState.documents.has('sessions/s1/commandReceipts/admiral-while-xo-seated')).toBe(false);
  expect(testState.update).not.toHaveBeenCalled();
});

it('treats a claimed Executive Officer seat record as seated even with no bound player record (#628)', async () => {
  admiralOperatesBattleSheet();
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-elsewhere' });
  await expect(lockLongRange('admiral-1', 'admiral-claimed-seat')).rejects.toMatchObject({ code: 'permission-denied' });
  expect(testState.update).not.toHaveBeenCalled();
});

it('refuses any other AEGIS role the Battle Sheet when the Admiral operates it (#628)', async () => {
  admiralOperatesBattleSheet();
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }, 'wc-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(lockLongRange('wc-1', 'wing-commander-battle-sheet'))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/Admiral/) });
  await expect(commitAegisEnrichedWarheadChoice.run(request({ sessionId: 's1', requestId: 'wc-warheads',
    expectedTurn: 1, expectedRevision: 4, choice: 'pass' }, 'wc-1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(testState.update).not.toHaveBeenCalled();
});

// #660 risk review 1, S3: a caller who is not an active player hears one fixed
// Battle Sheet refusal, so it cannot learn whether an Executive Officer is
// seated; a member off the console still hears which console operates it now.
const battleSheetCallables = [
  ['getAegisCommandAndControl', () => getAegisCommandAndControl, { sessionId: 's1' }],
  ['applyAegisCommandAndControl', () => applyAegisCommandAndControl, { sessionId: 's1', requestId: 'sheet-cnc',
    expectedTurn: 1, expectedRevision: 4, rosterIndex: 0 }],
  ['passAegisCommandAndControl', () => passAegisCommandAndControl, { sessionId: 's1', requestId: 'sheet-cnc-pass',
    expectedTurn: 1, expectedRevision: 4 }],
  ['getAegisEnrichedWarheadChoice', () => getAegisEnrichedWarheadChoice, { sessionId: 's1' }],
  ['commitAegisEnrichedWarheadChoice', () => commitAegisEnrichedWarheadChoice, { sessionId: 's1',
    requestId: 'sheet-enrich', expectedTurn: 1, expectedRevision: 4, choice: 'pass' }],
  ['getWolfRangeActionChoice', () => getWolfRangeActionChoice, { sessionId: 's1' }],
  ['commitWolfRangeActionChoice', () => commitWolfRangeActionChoice, { sessionId: 's1', requestId: 'sheet-range',
    expectedTurn: 1, expectedRevision: 4, range: 'long-range', actionIds: [] }],
  ['assignWolfRangeTargets', () => assignWolfRangeTargets, { sessionId: 's1', requestId: 'sheet-assign',
    expectedTurn: 1, expectedRevision: 4, range: 'long-range',
    assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }] }],
  ['commitWolfBoardingSpecialChoice', () => commitWolfBoardingSpecialChoice, { sessionId: 's1',
    requestId: 'sheet-reroll', expectedTurn: 1, expectedRevision: 4,
    choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] } }],
] as const;

const battleSheetOutsiders = [
  ['a caller with no player record', 'stranger', undefined],
  ['a kicked former member', 'former-member', { uid: 'former-member', role: 'player', connected: true,
    assignedRoleId: 'quartermaster', fleetGroupId: 'fleet-1', kickedAt: '2026-10-02T11:00:00.000Z' }],
  ['a disconnected member', 'away-member', { uid: 'away-member', role: 'player', connected: false,
    assignedRoleId: 'quartermaster', fleetGroupId: 'fleet-1' }],
] as const;

it.each(battleSheetCallables.flatMap(([name, handler, data]) =>
  battleSheetOutsiders.map(([who, uid, record]) => [name, who, handler, data, uid, record] as const)))(
  '%s refuses %s with one refusal whether or not an Executive Officer is seated (#660)',
  async (name, _who, handler, data, uid, record) => {
    if (record) put(`sessions/s1/players/${uid}`, record);
    const refusalWithExecutiveOfficer = await handler().run(request(data, uid)).then(() => undefined, (error: Error & { code: string }) =>
      ({ code: error.code, message: error.message }));
    admiralOperatesBattleSheet();
    const refusalWithAdmiral = await handler().run(request(data, uid)).then(() => undefined, (error: Error & { code: string }) =>
      ({ code: error.code, message: error.message }));
    expect(refusalWithExecutiveOfficer).toEqual({ code: 'permission-denied',
      message: name === 'commitWolfBoardingSpecialChoice' && !record ? 'Join the session first.'
        : 'The active AEGIS Battle Sheet console is required.' });
    expect(refusalWithAdmiral).toEqual(refusalWithExecutiveOfficer);
    expect(testState.update).not.toHaveBeenCalled();
  });

it.each(battleSheetCallables.filter(([name]) => name !== 'commitWolfBoardingSpecialChoice'))(
  '%s still tells a member off the console which console operates the Battle Sheet now (#660)',
  async (_name, handler, data) => {
    seatAegisPlayer('wc-1', 'wing-commander');
    await expect(handler().run(request(data, 'wc-1'))).rejects.toMatchObject({ code: 'permission-denied',
      message: 'The active AEGIS Executive Officer console is required.' });
    admiralOperatesBattleSheet();
    await expect(handler().run(request(data, 'wc-1'))).rejects.toMatchObject({ code: 'permission-denied',
      message: 'The active AEGIS Admiral console is required while no Executive Officer is seated.' });
    expect(testState.update).not.toHaveBeenCalled();
  });

it('hands the Battle Sheet to the Admiral once the Executive Officer seat is vacated mid-attack (#628)', async () => {
  seatAegisPlayer('admiral-1', 'admiral');
  await expect(lockLongRange('admiral-1', 'admiral-before-vacancy')).rejects.toMatchObject({ code: 'permission-denied' });
  // The Executive Officer died in an earlier boarding: their seat is open and they await a new role.
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!,
    replacementRoleId: null, replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null });
  expect(await lockLongRange('admiral-1', 'admiral-after-vacancy')).toMatchObject({ choiceStatus: 'targets-required' });
});

// 635-A2 (supersedes the hold this case asserted under 635-A1): the seated
// Executive Officer now operates the Battle Sheet and assigns the hits the
// Admiral already rolled; the Admiral no longer can.
it('lets a newly seated Executive Officer assign the hits the Admiral locked before targets were assigned (#628, 635-A2)', async () => {
  admiralOperatesBattleSheet();
  await lockLongRange('admiral-1', 'admiral-lock-then-seat');
  seatAegisPlayer('xo-1', 'executive-officer');
  const assign = (uid: string, requestId: string) => assignWolfRangeTargets.run(request({ sessionId: 's1', requestId,
    expectedTurn: 1, expectedRevision: 5, range: 'long-range',
    assignments: [{ actionId: 'aegis-missile-launchers-long', contactIds: ['contact-1'] }] }, uid));
  await expect(assign('admiral-1', 'admiral-assign-after-seat')).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(assign('xo-1', 'xo-assign-admiral-lock')).resolves.toMatchObject({ status: 'committed',
    currentStep: 'medium-range', committedContacts: 1 });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/xo-assign-admiral-lock'))
    .toMatchObject({ actorUid: 'xo-1', actorRoleId: 'executive-officer', lockActorUid: 'admiral-1' });
});

it('lets the Admiral buy enriched warheads with no Executive Officer seated and records the Admiral as the buyer (#628)', async () => {
  admiralOperatesBattleSheet();
  enrichedWarheadFixture();
  expect(await getAegisEnrichedWarheadChoice.run(request({ sessionId: 's1' }, 'admiral-1')))
    .toMatchObject({ choiceStatus: 'pending', eligible: true });
  await commitAegisEnrichedWarheadChoice.run(request({ sessionId: 's1', requestId: 'admiral-enrich',
    expectedTurn: 1, expectedRevision: 4, choice: 'enrich' }, 'admiral-1'));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.enrichedWarheads)
    .toMatchObject({ status: 'enriched', actorUid: 'admiral-1', actorRoleId: 'admiral' });
});

it('waits for the Admiral at a charged range and names the Admiral as the Battle Sheet operator (#628)', async () => {
  admiralOperatesBattleSheet();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'long-range', revision: 4,
    decisionSummary: { battleSheetOperator: 'admiral',
      range: { range: 'long-range', status: 'pending', actors: [{ uid: 'admiral-1', connected: true }] } },
  });
});

it('names the Executive Officer as the Battle Sheet operator while one is seated (#628)', async () => {
  seatAegisPlayer('admiral-1', 'admiral');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    decisionSummary: { battleSheetOperator: 'executive-officer',
      range: { actors: [{ uid: 'xo-1', connected: true }] } },
  });
});

it('marks AEGIS weapons unavailable, naming the Admiral, when neither an Executive Officer nor the Admiral is aboard (#628)', async () => {
  admiralOperatesBattleSheet();
  testState.documents.delete('sessions/s1/players/admiral-1');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'medium-range',
    rangeDecisions: { 'long-range': { status: 'unavailable', reason: 'no-current-admiral' } } });
  expect(projectWolfAttackMemberView({ sessionId: 's1', state, serverTime: new Date().toISOString() }).results)
    .toEqual([expect.objectContaining({ effect: 'AEGIS Long Range weapons unavailable; no Admiral aboard AEGIS can choose them' })]);
});

it('offers the AEGIS boarding reroll to the Admiral when no Executive Officer is seated, and to no other role (#628)', async () => {
  openBoardingFixture();
  admiralOperatesBattleSheet();
  const defence = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'admiral-1'));
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'admiral-boarding-defence',
    expectedTurn: 1, expectedRevision: defence.revision, targetShipId: 'aegis', securityTeams: 2 }, 'admiral-1'));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const rerollView = await getWolfBoardingSpecialChoice.run(request({ sessionId: 's1' }, 'admiral-1'));
  expect(rerollView).toMatchObject({ choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis' } });
  const pass = { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] };
  await expect(commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'wc-aegis-reroll',
    expectedTurn: 1, expectedRevision: rerollView.revision, choice: pass }, 'wc-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await commitWolfBoardingSpecialChoice.run(request({ sessionId: 's1', requestId: 'admiral-aegis-reroll',
    expectedTurn: 1, expectedRevision: rerollView.revision, choice: pass }, 'admiral-1'));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.boardingRerollChoices)
    .toMatchObject({ aegis: expect.anything() });
});

// Independent risk review of #628: assignReplacementRole clears seatId and
// activeConsoleRoleId but keeps assignedRoleId and the AEGIS berth, so a
// re-roled player must stop counting as the Battle Sheet operator or owner.
function reRoleAegisPlayer(uid: string, replacementRoleId: string): void {
  put(`sessions/s1/players/${uid}`, { ...testState.documents.get(`sessions/s1/players/${uid}`)!,
    replacementRoleId, replacementStatus: null, activeConsoleRoleId: null, seatId: null });
}

it('lets AEGIS Long Range become unavailable when the only Admiral at a 12-player table took a replacement role', async () => {
  admiralOperatesBattleSheet();
  reRoleAegisPlayer('admiral-1', 'comms-officer');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    rangeDecisions: { 'long-range': { status: 'unavailable', reason: 'no-current-admiral' } } });
});

it('does not wait at targeting for an Enriched Warheads choice from an Admiral who took a replacement role', async () => {
  admiralOperatesBattleSheet();
  enrichedWarheadFixture();
  reRoleAegisPlayer('admiral-1', 'comms-officer');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  // The warhead hold returns before any other targeting progress, so past it
  // the server records the uncharged fighter bays' automatic choices.
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ revision: 5,
    decisionSummary: { battleSheetOperator: 'admiral', enrichedWarheads: { status: 'unavailable', actors: [] } } });
});

it('hands the Battle Sheet to the Admiral once the Executive Officer took a replacement role', async () => {
  seatAegisPlayer('admiral-1', 'admiral');
  reRoleAegisPlayer('xo-1', 'comms-officer');
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  expect(await lockLongRange('admiral-1', 'admiral-after-xo-re-role')).toMatchObject({ choiceStatus: 'targets-required' });
});

// #634: a replacement role also ends a player's ownership of the Wing
// Commander, P.D.F. Colonel and Dione Engineer fighter launch choices; the
// attack then treats that seat as vacant instead of waiting for it.
function escortSourcesAwaitingLaunch(): void {
  const session = testState.documents.get('sessions/s1')!;
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const attackId = attack.attackId as string;
  put('sessions/s1/serverState/pdfEscortWing', { ...beginPdfEscortWingAttack(initialPdfEscortWingState(), {
    expectedRevision: 0, attackId, attackCycle: 1 }) });
  // A 13-player table: the printed preset seats the P.D.F. Colonel and the Dione Engineer.
  put('sessions/s1', { ...session, maliadesState: initialMaliadesState(),
    activeRoleIds: [...recommendedRoleIds(13)],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), 'refinery-124': { turn: 1, step: 0, revision: 9,
      results: { '5': 'Reactor powered up.', '7': 'Maintenance cycle complete.' }, charges: ['fighter-bay'], refuelled: [],
      completedAt: '2026-09-22T12:00:00.000Z' } },
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'engineer-1', holderUid: 'engineer-1', revision: 0 } },
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false }, dione: { damagedSystemIds: [], destroyed: false } } });
  for (const [uid, roleId] of [['colonel-1', 'refinery-124-pdf-colonel'], ['engineer-1', 'dione-engineer']]) {
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true,
      assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1' });
  }
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: ['xo-1', 'colonel-1', 'engineer-1'],
    memberShipIds: { 'xo-1': 'aegis', 'colonel-1': 'refinery-124', 'engineer-1': 'dione' } });
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting',
    battleTableCraftActions: [{ craftId: 'pdf-escort-fighter-wing', kind: 'fighter-wing', ownerRoleId: 'refinery-124-pdf-colonel' },
      { craftId: 'maliades', kind: 'shuttle', ownerRoleId: 'dione-engineer' }] });
}

function fighterLaunchChoice(sourceId: string): Fields | undefined {
  const choices = testState.documents.get('sessions/s1/wolfAttackState/current')!.fighterLaunchChoices as
    Record<string, Fields> | undefined;
  return choices?.[sourceId];
}

it('treats the Wing Commander seat as vacant for fighter launches once its player took a replacement role (#634)', async () => {
  wingCommanderWithOnlyAlphaCharged();
  reRoleAegisPlayer('wc-1', 'comms-officer');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fighterLaunchChoice('fighter-wing-alpha'))
    .toMatchObject({ status: 'unavailable', actorUid: 'server', reason: 'no-current-role-owner' });
});

it('treats the P.D.F. Colonel seat as vacant for the escort wing launch once its player took a replacement role (#634)', async () => {
  escortSourcesAwaitingLaunch();
  reRoleAegisPlayer('colonel-1', 'comms-officer');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fighterLaunchChoice('pdf-escort-fighter-wing'))
    .toMatchObject({ status: 'unavailable', actorUid: 'server', reason: 'no-current-role-owner' });
});

it('treats the Dione Engineer seat as vacant for the Maliades launch once its player took a replacement role (#634)', async () => {
  escortSourcesAwaitingLaunch();
  reRoleAegisPlayer('engineer-1', 'comms-officer');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(fighterLaunchChoice('maliades'))
    .toMatchObject({ status: 'unavailable', actorUid: 'server', reason: 'no-current-role-owner' });
});

// #596 (596-A1): the range no longer waits for an Admiral who released the
// console, so the absence is named on the recorded range decision instead of
// on a pending summary that never ends.
it('names a configured Admiral away from the AEGIS console as absent, not unconfigured, in the range summary (#628 review nit)', async () => {
  admiralOperatesBattleSheet();
  put('sessions/s1/players/admiral-1', { ...testState.documents.get('sessions/s1/players/admiral-1')!,
    activeConsoleRoleId: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    rangeDecisions: { 'long-range': { status: 'unavailable', reason: 'no-current-admiral' } } });
});

// #596 (596-A1): a range treats the Battle Sheet operator as targeting does.
// Releasing the console is the operator's own step away from the Battle
// Sheet, so the range goes on without the AEGIS weapons and says why. A
// dropped connection or a hidden tab keeps the console, so it keeps the choice.
it.each([
  { operator: 'Admiral', uid: 'admiral-1', setup: admiralOperatesBattleSheet, reason: 'no-current-admiral' },
  { operator: 'Executive Officer', uid: 'xo-1', setup: () => seatAegisPlayer('admiral-1', 'admiral'),
    reason: 'no-current-executive-officer' },
] as const)('goes on without the AEGIS weapons once the $operator releases the console during a range (#596)',
  async ({ operator, uid, setup, reason }) => {
    setup();
    put(`sessions/s1/players/${uid}`, { ...testState.documents.get(`sessions/s1/players/${uid}`)!,
      activeConsoleRoleId: null });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    expect(state).toMatchObject({ currentStep: 'medium-range',
      rangeDecisions: { 'long-range': { status: 'unavailable', actorUid: 'server', weaponActionIds: [], reason } } });
    expect(projectWolfAttackMemberView({ sessionId: 's1', state, serverTime: new Date().toISOString() }).results)
      .toEqual([expect.objectContaining({
        effect: `AEGIS Long Range weapons unavailable; the ${operator} left the AEGIS console before choosing them` })]);
  });

it.each([
  { operator: 'Admiral', uid: 'admiral-1', setup: admiralOperatesBattleSheet },
  { operator: 'Executive Officer', uid: 'xo-1', setup: () => undefined },
] as const)('keeps a range waiting for an offline $operator who still holds the console (#596)', async ({ uid, setup }) => {
  setup();
  put(`sessions/s1/players/${uid}`, { ...testState.documents.get(`sessions/s1/players/${uid}`)!, connected: false });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
    decisionSummary: { range: { range: 'long-range', status: 'pending', actors: [{ uid, connected: false }] } } });
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.rangeDecisions).toBeUndefined();
});

// #596 (596-A2): a range never waits on an operator whose seat the server
// already opened. The presence sweep opens a seat only once the holder's 45 s
// lease lapsed, so the range then goes on without the AEGIS weapons, as after
// a release, and the fleet (and the operator, on return) reads why. A drop
// inside the lease, or before the sweep, keeps the seat and the choice.
it.each([
  { operator: 'Admiral', uid: 'admiral-1', roleId: 'admiral', setup: admiralOperatesBattleSheet, reason: 'no-current-admiral' },
  { operator: 'Executive Officer', uid: 'xo-1', roleId: 'executive-officer', setup: () => undefined,
    reason: 'no-current-executive-officer' },
] as const)('goes on without the AEGIS weapons once the server opened the seat of an offline $operator whose lease lapsed (#596 596-A2)',
  async ({ operator, uid, roleId, setup, reason }) => {
    setup();
    put(`sessions/s1/players/${uid}`, { ...testState.documents.get(`sessions/s1/players/${uid}`)!, connected: false });
    put(`sessions/s1/seats/${roleId}`, { roleId, status: 'open', holderUid: null, claimedAt: null });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    expect(state).toMatchObject({ currentStep: 'medium-range',
      rangeDecisions: { 'long-range': { status: 'unavailable', actorUid: 'server', weaponActionIds: [], reason } } });
    expect(projectWolfAttackMemberView({ sessionId: 's1', state, serverTime: new Date().toISOString() }).results)
      .toEqual([expect.objectContaining({
        effect: `AEGIS Long Range weapons unavailable; the ${operator} lost their fleet link before choosing them` })]);
  });

it.each([
  { operator: 'Admiral', uid: 'admiral-1', roleId: 'admiral', setup: admiralOperatesBattleSheet },
  { operator: 'Executive Officer', uid: 'xo-1', roleId: 'executive-officer', setup: () => undefined },
] as const)('keeps a range waiting for an offline $operator whose seat the server still holds (#596 596-A2)',
  async ({ uid, roleId, setup }) => {
    setup();
    put(`sessions/s1/players/${uid}`, { ...testState.documents.get(`sessions/s1/players/${uid}`)!, connected: false });
    put(`sessions/s1/seats/${roleId}`, { roleId, status: 'claimed', holderUid: uid });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
      decisionSummary: { range: { range: 'long-range', status: 'pending', actors: [{ uid, connected: false }] } } });
  });

// #596 review S4: the #628 review nit, in a range that still waits. While a
// support holder's choice keeps the range open, a seated Admiral away from the
// AEGIS console is named as absent, not as an Admiral the fleet never had.
it('names a seated Admiral away from the console as absent while another range choice is pending (#596 review S4)', async () => {
  admitRangeSupportChoices();
  testState.documents.delete('sessions/s1/players/xo-1');
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: (group.memberUids as string[]).filter((uid) => uid !== 'xo-1'),
    memberShipIds: Object.fromEntries(Object.entries(group.memberShipIds as Fields).filter(([uid]) => uid !== 'xo-1')) });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['admiral', 'icebreaker-miner', 'capybara-recycler', 'gorgoneion-captain'] });
  seatAegisPlayer('admiral-1', 'admiral', { activeConsoleRoleId: null });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'short-range',
    decisionSummary: { battleSheetOperator: 'admiral',
      range: { range: 'short-range', status: 'pending', actors: [], reason: 'no-current-admiral' } } });
  expect((state.rangeDecisions as Fields | undefined)?.['short-range']).toBeUndefined();
});

// #596 (596-A2): while a support choice keeps the range open, an operator whose
// seat the server opened after their lease lapsed is not named as the one the
// range waits for, so the facilitator is never pointed at them.
it('names an Admiral whose seat the server opened after their lease lapsed as absent while another range choice is pending (#596 596-A2)', async () => {
  admitRangeSupportChoices();
  testState.documents.delete('sessions/s1/players/xo-1');
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: (group.memberUids as string[]).filter((uid) => uid !== 'xo-1'),
    memberShipIds: Object.fromEntries(Object.entries(group.memberShipIds as Fields).filter(([uid]) => uid !== 'xo-1')) });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['admiral', 'icebreaker-miner', 'capybara-recycler', 'gorgoneion-captain'] });
  seatAegisPlayer('admiral-1', 'admiral', { connected: false });
  put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'open', holderUid: null, claimedAt: null });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'short-range',
    decisionSummary: { battleSheetOperator: 'admiral',
      range: { range: 'short-range', status: 'pending', actors: [], reason: 'no-current-admiral' } } });
});

// #596 (596-A3, review R-S1): locked dice wait on their holder only while the
// server still holds the holder's seat. Once the presence sweep opened it after
// the lease lapsed, nobody holds the Battle Sheet for them, as after a
// replacement role, so the facilitator's Release range opens and commits.
it.each([
  { seat: 'opened by the server', status: 'open', holderUid: null, reason: 'lock-holder-not-operator', actors: [] },
  { seat: 'still held', status: 'claimed', holderUid: 'xo-1', reason: 'lock-holder-away',
    actors: [{ uid: 'xo-1', connected: false }] },
] as const)('names an offline lock holder whose seat is $seat as $reason (#596 596-A3)',
  async ({ status, holderUid, reason, actors }) => {
    await commitWolfRangeActionChoice.run(request({
      sessionId: 's1', requestId: `lock-long-596-${status}`, expectedTurn: 1, expectedRevision: 4,
      range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
    }));
    const seated = testState.documents.get('sessions/s1/players/xo-1')!;
    put('sessions/s1/players/xo-1', { ...seated, connected: false });
    put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status, holderUid,
      ...(status === 'open' ? { claimedAt: null } : {}) });

    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

    expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
      rangeDecisions: { 'long-range': { status: 'locked', actorUid: 'xo-1' } },
      decisionSummary: { range: { range: 'long-range', status: 'targets-required', actors, reason } } });
  });

it('releases dice locked by an operator whose seat the server opened after their lease lapsed (#596 596-A3)', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-596-lapsed', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  put('sessions/s1/players/gm-1', { uid: 'gm-1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm-1', connected: true, lastSeenAt: new Date() });
  const seated = testState.documents.get('sessions/s1/players/xo-1')!;
  // What expireStalePlayers writes once the lease lapsed: offline, binding and console kept, seat opened.
  put('sessions/s1/players/xo-1', { ...seated, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const held = testState.documents.get('sessions/s1/wolfAttackState/current')!;

  await expect(releaseWolfRangeLock.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-after-lapse', expectedTurn: 1,
    expectedRevision: held.revision as number, range: 'long-range',
  }, 'gm-1'))).resolves.toMatchObject({
    status: 'committed', fromStep: 'long-range', currentStep: 'medium-range', committedContacts: 0 });
  expect(entropy.randomInt).not.toHaveBeenCalled();
});

// #596 (596-A3, review N6): the Enriched Warheads choice waits on an offline
// Executive Officer only while the server still holds their seat. Once the
// presence sweep opened it after the lease lapsed, targeting stops waiting.
it.each([
  { seat: 'opened by the server', status: 'open', holderUid: null, step: 'long-range',
    expected: { status: 'unavailable', actors: [] } },
  { seat: 'still held', status: 'claimed', holderUid: 'xo-1', step: 'targeting',
    expected: { status: 'pending', actors: [{ uid: 'xo-1', connected: false }] } },
] as const)('reads the Enriched Warheads choice of an offline EO whose seat is $seat as $expected.status (#596 596-A3)',
  async ({ status, holderUid, step, expected }) => {
    enrichedWarheadFixture();
    put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, connected: false });
    put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status, holderUid,
      ...(status === 'open' ? { claimedAt: null } : {}) });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    // Past the warhead hold, this fixture's uncharged sources pass and targeting goes on to Long Range.
    expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: step,
      decisionSummary: { enrichedWarheads: expected } });
  });

// #596 review N8: table parity. Enriched Warheads the lapsed operator could still have bought are a
// choice lost to a lapse, so every member reads a line for them, as for the other lost choices.
it('tells the table that Enriched Warheads were lost to a lapse (#596 review N8)', async () => {
  enrichedWarheadFixture();
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'long-range' });
  expect((state.memberResults as Record<string, unknown>[] | undefined ?? [])
    .filter(({ sourceId }) => String(sourceId).startsWith('targeting-lapse-'))).toEqual([expect.objectContaining({
    status: 'committed', range: 'targeting', sourceId: 'targeting-lapse-enriched-warheads', targetId: null,
    bearing: null, contactReference: 'AEGIS Battle Sheet',
    effect: 'Enriched Warheads unused; the Executive Officer lost their fleet link before choosing them',
    outcome: {} })]);
});

// #638: a Highwall or Boa range choice waits on the shuttle's custody holder
// only while that holder has no replacement role. A re-roled holder can no
// longer open the source console, so the support action has no current owner.
it.each([
  { sourceId: 'highwall', holderUid: 'miner-1', others: [['gorgoneion-missile-array', 'gorg-captain-1'], ['boa', 'recycler-1']] },
  { sourceId: 'boa', holderUid: 'recycler-1', others: [['highwall', 'miner-1'], ['gorgoneion-missile-array', 'gorg-captain-1']] },
] as const)('stops waiting on a $sourceId custody holder who took a replacement role (#638)', async ({ sourceId, holderUid, others }) => {
  admitRangeSupportChoices();
  for (const [otherSourceId, uid] of others) {
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: otherSourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: otherSourceId,
      range: 'short-range', requestId: `pass-${otherSourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use: false }, uid));
  }
  // Control: a holder with no replacement role still holds the range open.
  expect(await getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .toMatchObject({ type: 'wolf-range-action-choice-unavailable', reason: 'waiting' });

  reRoleAegisPlayer(holderUid, 'comms-officer');
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view).not.toMatchObject({ reason: 'waiting' });
  const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: `${sourceId}-re-roled-lock`,
    expectedTurn: 1, expectedRevision: view.revision, range: 'short-range', actionIds: [] }));
  expect(locked).toMatchObject({ currentStep: 'boarding' });
  expect(testState.documents.get(`sessions/s1/wolfAttackState/current/audit/${sourceId}-re-roled-lock`))
    .toMatchObject({ automaticSourceIds: [sourceId] });
});

// The shared owner predicate also decides the escort range owners: a re-roled
// P.D.F. Colonel no longer holds the escort wing's range choice open.
it('stops waiting on a launched escort wing range choice once the P.D.F. Colonel took a replacement role', async () => {
  admitEscortRange();
  const maliadesView = await getWolfEscortRangeActionChoice.run(request({
    sessionId: 's1', sourceId: 'maliades', range: 'medium-range' }, 'engineer-1'));
  await commitWolfEscortRangeActionChoice.run(request({
    sessionId: 's1', sourceId: 'maliades', range: 'medium-range', requestId: 'maliades-medium-before-re-role',
    expectedTurn: 1, expectedRevision: maliadesView.revision, actions: [{ kind: 'attack', targetContactId: 'contact-2' }],
  }, 'engineer-1'));
  // Control: a Colonel with no replacement role still holds the range open.
  expect(await getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .toMatchObject({ type: 'wolf-range-action-choice-unavailable', reason: 'waiting' });

  reRoleAegisPlayer('colonel-1', 'comms-officer');
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view).not.toMatchObject({ reason: 'waiting' });
  await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'escort-re-roled-lock',
    expectedTurn: 1, expectedRevision: view.revision, range: 'medium-range', actionIds: [] }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/escort-re-roled-lock'))
    .toMatchObject({ automaticSourceIds: ['pdf-escort-fighter-wing'] });
});

// #640: shuttle custody can pass to any connected player, but only the
// shuttle owner's console can commit its range choice. The range waits on a
// custody holder only while that holder is bound to the owner console.
function passOtherSupportSources(others: readonly (readonly [string, string])[]): Promise<void> {
  return others.reduce(async (previous, [otherSourceId, uid]) => {
    await previous;
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: otherSourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: otherSourceId,
      range: 'short-range', requestId: `pass-${otherSourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use: false }, uid));
  }, Promise.resolve());
}

function handShuttleTo(sourceId: 'highwall' | 'boa', holderUid: string): void {
  const session = testState.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Record<string, Fields>;
  put('sessions/s1', { ...session, shuttleControl: { ...control,
    [sourceId]: { ...control[sourceId], holderUid, revision: (control[sourceId]!.revision as number) + 1 } } });
}

it.each([
  { sourceId: 'highwall', ownerUid: 'miner-1', holderUid: 'ice-captain-1', holderRoleId: 'icebreaker-captain',
    hostShipId: 'icebreaker', others: [['gorgoneion-missile-array', 'gorg-captain-1'], ['boa', 'recycler-1']] },
  { sourceId: 'boa', ownerUid: 'recycler-1', holderUid: 'capy-captain-1', holderRoleId: 'capybara-captain',
    hostShipId: 'capybara', others: [['highwall', 'miner-1'], ['gorgoneion-missile-array', 'gorg-captain-1']] },
] as const)('stops waiting on a $sourceId custody holder who is not bound to its owner console (#640)',
  async ({ sourceId, ownerUid, holderUid, holderRoleId, hostShipId, others }) => {
    admitRangeSupportChoices();
    await passOtherSupportSources(others);
    // Control: an owner-role holder away from the console is still waited for.
    put(`sessions/s1/players/${ownerUid}`, { ...testState.documents.get(`sessions/s1/players/${ownerUid}`)!,
      activeConsoleRoleId: null });
    expect(await getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
      .toMatchObject({ type: 'wolf-range-action-choice-unavailable', reason: 'waiting' });

    put(`sessions/s1/players/${holderUid}`, { uid: holderUid, role: 'player', connected: true,
      assignedRoleId: holderRoleId, seatId: holderRoleId, activeConsoleRoleId: holderRoleId, fleetGroupId: 'fleet-1' });
    const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
    put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: [...(group.memberUids as string[]), holderUid],
      memberShipIds: { ...(group.memberShipIds as Fields), [holderUid]: hostShipId } });
    handShuttleTo(sourceId, holderUid);
    // The holder cannot open the owner console, so the source has no current owner.
    await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range', requestId: `${sourceId}-holder-pass`, expectedTurn: 1, expectedRevision: 7,
      use: false }, holderUid))).rejects.toMatchObject({ code: 'permission-denied' });
    const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
    expect(view).not.toMatchObject({ reason: 'waiting' });
    const locked = await commitWolfRangeActionChoice.run(request({ sessionId: 's1',
      requestId: `${sourceId}-off-console-holder-lock`, expectedTurn: 1, expectedRevision: view.revision,
      range: 'short-range', actionIds: [] }));
    expect(locked).toMatchObject({ currentStep: 'boarding' });
    expect(testState.documents.get(`sessions/s1/wolfAttackState/current/audit/${sourceId}-off-console-holder-lock`))
      .toMatchObject({ automaticSourceIds: [sourceId] });
  });

it('still waits on the Icebreaker Miner holding a Highwall docked at Dione (#640)', async () => {
  admitRangeSupportChoices();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shuttleDockings: [
    { shuttleId: 'highwall', shipId: 'dione', dockedAt: '2026-10-02T12:00:00.000Z' },
    { shuttleId: 'boa', shipId: 'capybara', dockedAt: '2026-10-02T12:00:00.000Z' },
  ] });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberShipIds: { ...(group.memberShipIds as Fields), 'miner-1': 'dione' } });
  await passOtherSupportSources([['gorgoneion-missile-array', 'gorg-captain-1'], ['boa', 'recycler-1']]);
  expect(await getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .toMatchObject({ type: 'wolf-range-action-choice-unavailable', reason: 'waiting' });
  const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall',
    range: 'short-range' }, 'miner-1'));
  expect(view).toMatchObject({ eligible: true, actorRoleId: 'icebreaker-miner' });
});

// The shared owner predicate also decides the AEGIS fighter range owner: a
// re-roled Wing Commander no longer holds a launched wing's range choice open.
it('stops waiting on a launched AEGIS wing range choice once the Wing Commander took a replacement role', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range',
      requestId: `pass-${sourceId}`, expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision,
      actions: [] }, uid));
  }
  // Control: a Wing Commander with no replacement role still holds the range open.
  expect(await getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .toMatchObject({ type: 'wolf-range-action-choice-unavailable', reason: 'waiting' });

  reRoleAegisPlayer('wc-1', 'comms-officer');
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view).not.toMatchObject({ reason: 'waiting' });
  await commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'wing-re-roled-lock',
    expectedTurn: 1, expectedRevision: view.revision, range: 'medium-range', actionIds: [] }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current/audit/wing-re-roled-lock'))
    .toMatchObject({ automaticSourceIds: expect.arrayContaining(['fighter-wing-alpha']) });
});

// The shared owner predicate also decides the Ace source commander. Console
// activation refuses a re-roled player today, so this models a stored record
// that kept the Wing Commander console after the replacement: the Ace action
// must still refuse that commander's earlier permission.
it('refuses a Fighter Ace action whose source Wing Commander took a replacement role after granting permission', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  put('sessions/s1/players/wc-1', { ...testState.documents.get('sessions/s1/players/wc-1')!,
    replacementRoleId: 'comms-officer', replacementStatus: null });
  const saved = structuredClone([...testState.documents]);
  await expect(commitPdfFighterAceCombat.run(request(f.actionPayload(), 'ace-current')))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/source commander/i) });
  expect([...testState.documents]).toEqual(saved);
});

// #659 C3-L: through the real range callables, the attacked part's projection shows
// the contact cards from declaration and the AEGIS dice only once they are locked.
it('#659 the attacked part sees contact cards before the lock and the locked faces only after it', async () => {
  const before = projectWolfAttackMemberView({ sessionId: 's1',
    state: testState.documents.get('sessions/s1/wolfAttackState/current'), serverTime: new Date().toISOString() });
  expect(before.contacts?.[0]).toEqual({ contactId: 'contact-1', wolfShipId: 'wolf-fighter-wing',
    targetShipId: expect.any(String), damageCapacity: 1, damageLeft: 1, destroyed: false,
    rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'no-effect' } } });
  expect(before.contacts).toHaveLength(15);
  expect(before).not.toHaveProperty('lockedDice');

  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-659', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  const after = projectWolfAttackMemberView({ sessionId: 's1',
    state: testState.documents.get('sessions/s1/wolfAttackState/current'), serverTime: new Date().toISOString() });
  expect(after.lockedDice).toEqual([{ range: 'long', dice: [{ actionId: 'aegis-missile-launchers-long',
    sourceId: 'aegis-missile-launchers', faces: [], hits: 1, damagePerHit: 3 }] }]);
  expect(JSON.stringify(after)).not.toMatch(/xo-1|lock-long-659/);
});

// #659 E4: the operator's range view carries each weapon's dice, threshold and
// damage, and the reason a Battle Sheet weapon is not offered now.
it('#659 tells the operator each weapon\'s profile and why a Battle Sheet weapon is not offered', async () => {
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view.eligibleActions).toEqual([{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
    range: 'long-range', fixedDamage: 3, maxTargets: 1 }]);
  expect(view.unavailableWeapons).toEqual([{ sourceId: 'aegis-point-defence-lasers', reason: 'no-action-at-range' }]);

  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: {
    ...(session.maintenanceCycles as Fields).aegis as Fields, charges: [] } } });
  const uncharged = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(uncharged.eligibleActions).toEqual([]);
  expect(uncharged.unavailableWeapons).toEqual([
    { sourceId: 'aegis-missile-launchers', reason: 'uncharged' },
    { sourceId: 'aegis-point-defence-lasers', reason: 'no-action-at-range' },
  ]);
});

// #596 (range-wait review N3; 0.5.97 boarding-lapse): a range with no AEGIS weapon actions still waits
// for the Battle Sheet operator to aim the support weapons the holders used. The facilitator is told
// that, not that the server is committing progress; an operator whose seat the server opened after
// their lease lapsed is not waited for.
async function useSupportWeaponsAtShortRange(): Promise<void> {
  admitRangeSupportChoices();
  // No charged AEGIS weapon: the range has no AEGIS weapon actions of its own.
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { ...session.maintenanceCycles as Fields,
    aegis: { turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [] } } });
  for (const [sourceId, uid] of [
    ['highwall', 'miner-1'], ['gorgoneion-missile-array', 'gorg-captain-1'], ['boa', 'recycler-1'],
  ] as const) {
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range', requestId: `n3-${sourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use: sourceId !== 'boa' }, uid));
  }
}
it('tells the facilitator a support-only range waits for the operator to aim the support weapons (#596 review N3)', async () => {
  await useSupportWeaponsAtShortRange();
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'claimed', holderUid: 'xo-1' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    // A GM tab built before 0.5.97 rejects an unknown summary reason, so the stored summary keeps the reason
    // it knows and the support wait travels beside it, where older tabs ignore it.
    decisionSummary: { range: { range: 'short-range', status: 'pending', actionCount: 0,
      reason: 'automatic-progress-pending', actors: [{ uid: 'xo-1', connected: false }] } },
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-targets-pending' } });
});
// #596 (0.6.1): a support-only range that waits for a support holder, not the Battle Sheet operator, names
// that holder and their craft beside the summary instead of reading as automatic progress.
it('names the support holder a support-only range waits for (#596)', async () => {
  admitRangeSupportChoices();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { ...session.maintenanceCycles as Fields,
    aegis: { turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [] } } });
  // The Miner and the Gorgoneion Captain choose; the Recycler has not chosen for the Boa yet.
  for (const [sourceId, uid] of [['highwall', 'miner-1'], ['gorgoneion-missile-array', 'gorg-captain-1']] as const) {
    const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range' }, uid));
    await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId,
      range: 'short-range', requestId: `wait-${sourceId}`, expectedTurn: 1,
      expectedRevision: view.revision, use: true }, uid));
  }
  put('sessions/s1/players/recycler-1', { ...testState.documents.get('sessions/s1/players/recycler-1')!, connected: false });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummary: { range: { range: 'short-range', status: 'pending', actionCount: 0,
      reason: 'automatic-progress-pending' } },
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-choices-pending',
      holders: [{ uid: 'recycler-1', connected: false, sourceId: 'boa' }] } });
});

// #596 (0.6.1): a support choice record the server cannot read holds the range; the facilitator is told so
// beside the summary, instead of the summary reading automatic progress while nothing moves.
it('tells the facilitator a range is held on a support choice record it cannot read (#596)', async () => {
  await useSupportWeaponsAtShortRange();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack,
    rangeSupportChoices: { ...(attack.rangeSupportChoices as Fields), 'short-range': 'not a choice map' } });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-record-unreadable' } });
});
it('goes on past a support-only range once the server opened the seat of the operator whose lease lapsed (#596 review N3)', async () => {
  await useSupportWeaponsAtShortRange();
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, connected: false });
  put('sessions/s1/seats/executive-officer', { roleId: 'executive-officer', status: 'open', holderUid: null, claimedAt: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'boarding' });
});

// #645 (0.5.99, 645-WC-A1 reading (c)): when the Wolf agent the Cult leader's card names dies as the Fighter Ace,
// they await a re-role and hold no role, so the card's role becomes null in the same transaction (the leader then
// reads the name alone). The card keeps its revision; the reply, the combat audit and the facilitator record
// learn nothing about the card.
const cultCardPath = 'sessions/s1/wolfCultIntelligence/cult-holder';
const cultCurrentPath = 'sessions/s1/wolfCultIntelligence/current';
function seedCultCard(agentUid: string, agentRoleId: string | null) {
  put(cultCurrentPath, { type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'cult-holder',
    visibleToUids: ['gm-1'], revision: 3, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid,
    codeWord: 'NIGHTFALL', label: 'WOLF INTEL' });
  put(cultCardPath, { type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'cult-holder',
    visibleToUids: ['cult-holder'], revision: 3, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid,
    agentDisplayName: 'Bea', agentRoleId, codeWord: 'NIGHTFALL', label: 'WOLF INTEL' });
}
const cultCardWrites = () => [...testState.set.mock.calls, ...testState.update.mock.calls, ...testState.remove.mock.calls]
  .filter(([ref]) => String((ref as { path: string }).path).startsWith('sessions/s1/wolfCultIntelligence/'));
async function fatalAceAction(seedAgent: string) {
  const f = admitCurrentAce('fighter-wing-alpha', 'long-range');
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  seedCultCard(seedAgent, seedAgent === 'ace-current' ? 'pdf-fighter-ace' : 'refinery-124-pdf-colonel');
  testState.get.mockClear(); testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  entropy.randomInt.mockReset().mockReturnValue(1);
  return { ...f, payload: { ...f.actionPayload(), targetId: 'contact-1' } };
}

it('clears the Cult card\'s role when the named Wolf agent dies as the Fighter Ace, reading before writing (#645)', async () => {
  const f = await fatalAceAction('ace-current');
  const card = structuredClone(testState.documents.get(cultCardPath));
  const facilitatorRecord = structuredClone(testState.documents.get(cultCurrentPath));

  const committed = await commitPdfFighterAceCombat.run(request(f.payload, 'ace-current'));

  expect(committed).toMatchObject({ status: 'committed', aceDied: true });
  expect(Object.keys(committed).sort()).toEqual(['aceDied', 'attackId', 'damage', 'escaped', 'fighterDestroyed',
    'fighterIndex', 'range', 'requestId', 'results', 'revision', 'sessionId', 'sourceId', 'status', 'targetDestroyed',
    'targetId', 'turn', 'type']);
  expect(testState.documents.get('sessions/s1/players/ace-current')).toMatchObject({ replacementStatus: 'awaiting-re-role' });
  expect(testState.documents.get(cultCardPath)).toEqual({ ...card, agentRoleId: null });
  expect(testState.documents.get(cultCurrentPath)).toEqual(facilitatorRecord);
  expect(cultCardWrites()).toEqual([[expect.objectContaining({ path: cultCardPath }), { agentRoleId: null }]]);
  const lastRead = Math.max(...testState.get.mock.invocationCallOrder);
  const firstWrite = Math.min(...testState.set.mock.invocationCallOrder, ...testState.update.mock.invocationCallOrder,
    ...testState.remove.mock.invocationCallOrder);
  expect(lastRead).toBeLessThan(firstWrite);
  const others = JSON.stringify([committed, ...testState.set.mock.calls, ...testState.update.mock.calls]
    .filter((call) => !Array.isArray(call) || (call[0] as { path: string }).path !== cultCardPath));
  for (const secret of ['cult-holder', 'NIGHTFALL', 'agentRoleId', 'agentDisplayName', 'wolfCult', '4454']) {
    expect(others).not.toContain(secret);
  }
});

it('leaves a Cult card that names someone else untouched when the Fighter Ace dies (#645)', async () => {
  const f = await fatalAceAction('colonel-1');
  const card = structuredClone(testState.documents.get(cultCardPath));

  await expect(commitPdfFighterAceCombat.run(request(f.payload, 'ace-current'))).resolves.toMatchObject({ aceDied: true });

  expect(testState.documents.get(cultCardPath)).toEqual(card);
  expect(cultCardWrites()).toEqual([]);
});

it('refuses the fatal Ace action from another player and leaves the Cult card untouched (#645)', async () => {
  const f = await fatalAceAction('ace-current');
  const saved = structuredClone([...testState.documents]);

  await expect(commitPdfFighterAceCombat.run(request(f.payload, 'wc-1'))).rejects.toMatchObject({ code: 'permission-denied' });

  expect([...testState.documents]).toEqual(saved);
  expect(cultCardWrites()).toEqual([]);
});

// Review 645 (0.5.99) S1: the card's role is cleared only by a death; the named agent who escapes as the Fighter
// Ace (the short-range two-target action) keeps their role, and so does the card.
it('leaves the Cult card when the named Wolf agent escapes as the Fighter Ace (#645)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha', 'short-range');
  await grantPdfFighterAcePermission.run(request(f.permissionPayload(), f.officer));
  seedCultCard('ace-current', 'pdf-fighter-ace');
  const card = structuredClone(testState.documents.get(cultCardPath));
  testState.set.mockClear(); testState.update.mockClear(); testState.remove.mockClear();
  await expect(commitPdfFighterAceCombat.run(request({ ...f.actionPayload(), extraTargetId: 'contact-11' }, 'ace-current')))
    .resolves.toMatchObject({ status: 'committed', escaped: true, aceDied: false });
  expect(testState.documents.get('sessions/s1/players/ace-current')).toMatchObject({ replacementRoleId: 'pdf-fighter-ace' });
  expect(testState.documents.get(cultCardPath)).toEqual(card);
  expect(cultCardWrites()).toEqual([]);
});

// Review 645 (0.5.99) N1: the Ace transaction reads the Cult record only once the caller is admitted, so a refused
// caller's round trip never touches it (no timing hint that a card naming them exists).
it('reads no Wolf Cult record for a caller the Fighter Ace action refuses (#645)', async () => {
  const f = await fatalAceAction('ace-current');

  await expect(commitPdfFighterAceCombat.run(request(f.payload, 'wc-1'))).rejects.toMatchObject({ code: 'permission-denied' });

  expect(testState.get.mock.calls.filter(([ref]) =>
    String((ref as { path: string }).path).includes('/wolfCultIntelligence/'))).toEqual([]);
});

it.each([
  ['a pursuit emergency pause', { pursuitEmergencyWindow: {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 1, openedAt: '2026-09-06T12:00:00.000Z' } }],
  ['endgame evaluation', { phase: 'failure' }],
] as const)('replays a committed AEGIS fighter pass during %s, and refuses a new one (#660)', async (_label, fields) => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha', 'fighter-bay-bravo'] } },
    fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const payload = { sessionId: 's1', requestId: 'closed-pass-alpha', sourceId: 'fighter-wing-alpha',
    expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 };
  const committed = await passWolfFighterLaunchChoice.run(request(payload, 'wc-1'));
  expect(committed).toMatchObject({ status: 'committed', choiceStatus: 'passed', revision: 5 });
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, ...fields });
  const before = structuredClone([...testState.documents]);
  await expect(passWolfFighterLaunchChoice.run(request(payload, 'wc-1'))).resolves.toEqual({ ...committed, status: 'replayed' });
  await expect(passWolfFighterLaunchChoice.run(request({ ...payload, requestId: 'closed-pass-bravo',
    sourceId: 'fighter-wing-bravo', expectedRevision: 5 }, 'wc-1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect([...testState.documents].filter(([path]) => !path.includes('/wolfAttackProgress')))
    .toEqual(before.filter(([path]) => !path.includes('/wolfAttackProgress')));
});

// #660 census N1: AEGIS usability runs after the exact replay (6bdfa1607). A committed pass reads back once
// AEGIS is in mutiny, and a fresh pass for the other wing, not yet passed, is refused with the mutiny line.
it('replays a committed AEGIS fighter pass once AEGIS is in mutiny, and refuses a fresh one with the mutiny line (#660)', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['fighter-bay-alpha', 'fighter-bay-bravo'] } },
    fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
  const payload = { sessionId: 's1', requestId: 'mutiny-pass-alpha', sourceId: 'fighter-wing-alpha',
    expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 };
  const committed = await passWolfFighterLaunchChoice.run(request(payload, 'wc-1'));
  expect(committed).toMatchObject({ status: 'committed', choiceStatus: 'passed', revision: 5 });
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, shipUnrest: { aegis: 8 } });
  const before = structuredClone([...testState.documents]);
  await expect(passWolfFighterLaunchChoice.run(request(payload, 'wc-1'))).resolves.toEqual({ ...committed, status: 'replayed' });
  await expect(passWolfFighterLaunchChoice.run(request({ ...payload, requestId: 'mutiny-pass-bravo',
    sourceId: 'fighter-wing-bravo', expectedRevision: 5 }, 'wc-1'))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'This ship is in mutiny and stays out of use until the facilitator installs a new captain.' });
  expect([...testState.documents].filter(([path]) => !path.includes('/wolfAttackProgress')))
    .toEqual(before.filter(([path]) => !path.includes('/wolfAttackProgress')));
});

// #596 (596-A12): a console's charge lasts only the cycle its reactor gave it,
// so AEGIS with no maintenance this cycle has no charged console. Targeting
// records each AEGIS fighter bay as uncharged and goes on, instead of holding
// with "Correct the record named above" for a record nobody has to correct.
it('#596 goes on from targeting when AEGIS ran no maintenance this cycle, with its fighter bays uncharged', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: {}, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });

  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .resolves.toMatchObject({ eligible: false, reason: 'uncharged' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.resolutionBlocker).toBeUndefined();
  expect(state.fighterLaunchChoices).toMatchObject({
    'fighter-wing-alpha': { status: 'unavailable', reason: 'uncharged' },
    'fighter-wing-bravo': { status: 'unavailable', reason: 'uncharged' },
  });
  expect(state.currentStep).toBe('long-range');
});

// #596 (596-A12): the same reading at a range. With no AEGIS maintenance this
// cycle the Battle Sheet weapons are uncharged, the operator is told so, and the
// range goes on; before, the range's own read refused and the attack sat at
// Long Range with no message to anyone.
it('#596 goes on past a range when AEGIS ran no maintenance this cycle, with its weapons uncharged', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: {} });

  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view.eligibleActions).toEqual([]);
  expect(view.unavailableWeapons).toEqual([
    { sourceId: 'aegis-missile-launchers', reason: 'uncharged' },
    { sourceId: 'aegis-point-defence-lasers', reason: 'no-action-at-range' },
  ]);
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    currentStep: 'medium-range', rangeDecisions: { 'long-range': { status: 'auto-passed' } },
  });
});

// #596 (596-A12): a present AEGIS maintenance record that does not read, or one
// dated after the current cycle, still refuses: it fails closed, as before.
it('#596 still refuses a range when the AEGIS maintenance record is from a later cycle', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: {
    ...(session.maintenanceCycles as Fields).aegis as Fields, turn: 2 } } });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toThrow(/AEGIS maintenance authority/);
});

// #660 census 3: the escort's host usability is checked after the exact replay. A committed
// choice reads back after its host goes into mutiny; a new one is refused with the mutiny line;
// a caller who is not the escort owner is refused for the console whatever the host's state.
describe('commitWolfEscortRangeActionChoice checks its host after the exact replay (#660)', () => {
  const mutiny = { code: 'failed-precondition',
    message: 'This ship is in mutiny and stays out of use until the facilitator installs a new captain.' };
  const sources = [
    ['pdf-escort-fighter-wing', 'colonel-1', 'refinery-124', { actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }] }],
    ['maliades', 'engineer-1', 'dione', { actions: [{ kind: 'attack', targetContactId: 'contact-1' }] }],
  ] as const;
  const mutinyOf = (shipId: string) => put('sessions/s1', { ...testState.documents.get('sessions/s1')!, shipUnrest: { [shipId]: 8 } });

  it.each(sources)('replays a committed %s choice after its host goes into mutiny, and refuses a new one with the mutiny line',
    async (sourceId, uid, hostShipId, choice) => {
      admitEscortRange();
      const payload = { sessionId: 's1', sourceId, range: 'medium-range', requestId: `escort-660-${sourceId}`,
        expectedTurn: 1, expectedRevision: 4, ...choice };
      const committed = await commitWolfEscortRangeActionChoice.run(request(payload, uid));
      expect(committed).toMatchObject({ status: 'committed', revision: 5 });
      mutinyOf(hostShipId);
      const saved = structuredClone([...testState.documents]);
      await expect(commitWolfEscortRangeActionChoice.run(request(payload, uid)))
        .resolves.toEqual({ ...committed, status: 'replayed' });
      await expect(commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'short-range',
        requestId: `escort-660-new-${sourceId}`, expectedTurn: 1, expectedRevision: 5,
        ...(sourceId === 'maliades' ? { targetContactIds: [] } : { fighterIndexes: [] }) }, uid)))
        .rejects.toMatchObject(mutiny);
      expect([...testState.documents]).toEqual(saved);
    });

  it.each(sources)('refuses the %s choice from another role for the console whether or not its host is in mutiny',
    async (sourceId, _uid, hostShipId, choice) => {
      admitEscortRange();
      const payload = { sessionId: 's1', sourceId, range: 'medium-range', requestId: `escort-660-xo-${sourceId}`,
        expectedTurn: 1, expectedRevision: 4, ...choice };
      const saved = structuredClone([...testState.documents]);
      const calm = await commitWolfEscortRangeActionChoice.run(request(payload, 'xo-1')).catch((error: unknown) => error);
      expect(calm).toMatchObject({ code: 'permission-denied' });
      mutinyOf(hostShipId);
      await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'xo-1')))
        .rejects.toMatchObject({ code: 'permission-denied', message: (calm as Error).message });
      const session = { ...testState.documents.get('sessions/s1')! };
      delete session.shipUnrest;
      put('sessions/s1', session);
      expect([...testState.documents]).toEqual(saved);
    });
});

// #660 census 3 (risk review B2): the escort view keeps its own host check now that it left the
// shared owner authority, so the owner's view of a host in mutiny is refused with the mutiny line.
it.each([
  ['pdf-escort-fighter-wing', 'colonel-1', 'refinery-124'],
  ['maliades', 'engineer-1', 'dione'],
] as const)('refuses the %s escort view while its host is in mutiny (#660)', async (sourceId, uid, hostShipId) => {
  admitEscortRange();
  await expect(getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range' }, uid)))
    .resolves.toMatchObject({ attackId: 'wolf-attack-test-1', launched: true });
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, shipUnrest: { [hostShipId]: 8 } });
  await expect(getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range' }, uid)))
    .rejects.toMatchObject({ code: 'failed-precondition',
      message: 'This ship is in mutiny and stays out of use until the facilitator installs a new captain.' });
});

// #660 risk review NB3: a stored Escort reply reads back only for the attack and cycle it was
// committed in. Under another attack id, or once the session has moved to a later cycle, the
// exact retry finds no replayable result and rolls nothing.
it.each<[string, () => void]>([
  ['another attack', () => put('sessions/s1/wolfAttackState/current', {
    ...testState.documents.get('sessions/s1/wolfAttackState/current')!, attackId: 'attack-660-later' })],
  ['a later cycle', () => put('sessions/s1', { ...testState.documents.get('sessions/s1')!, currentTurn: 2 })],
])('refuses to replay a committed Escort choice in %s (#660)', async (_label, arrange) => {
  admitEscortRange();
  const payload = { sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', range: 'medium-range',
    requestId: 'escort-660-bound', expectedTurn: 1, expectedRevision: 4,
    actions: [{ fighterIndex: 0, kind: 'attack', targetContactId: 'contact-1' }] };
  await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1')))
    .resolves.toMatchObject({ status: 'committed' });
  arrange();
  entropy.randomInt.mockClear();
  testState.update.mockClear();
  await expect(commitWolfEscortRangeActionChoice.run(request(payload, 'colonel-1'))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'This Escort range choice request has no replayable result.' });
  expect(entropy.randomInt).not.toHaveBeenCalled();
  expect(testState.update).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------------------------------------
// #596 (0.6.1 risk review B3): regression pins adopted from the review's probe rows. They pass on the round-1
// fix and kill the charge and note mutants its own rows missed (MA2, MA3, MA5, MA6, MA8, MA9, MN5, MN8, MN10).
// ---------------------------------------------------------------------------------------------------------
const r2AegisCycle = { turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' },
  charges: ['missile-launchers', 'point-defence-lasers'], refuelled: [] };
const r2UndatedCycle = Object.fromEntries(Object.entries(r2AegisCycle).filter(([key]) => key !== 'turn'));
const r2RefusedRecords = [
  ['an undated AEGIS record', { aegis: r2UndatedCycle }],
  ['a maintenance root that is not a record', 'corrupt'],
  ['an AEGIS record that does not read', { aegis: { ...r2AegisCycle, charges: 'missile-launchers' } }],
  ['an AEGIS record from a later cycle', { aegis: { ...r2AegisCycle, turn: 2 } }],
] as const;

/** The targeting fixture of "#596 goes on from targeting…", with a chosen maintenance root. */
function r2TargetingWith(maintenanceCycles: unknown): void {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles, fighterWingCounts: initialFighterWingCounts() });
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'targeting' });
  put('sessions/s1/players/wc-1', { uid: 'wc-1', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['xo-1', 'wc-1'], memberShipIds: { 'xo-1': 'aegis', 'wc-1': 'aegis' } });
}

it.each(r2RefusedRecords)('#596 still refuses the range read with %s', async (_name, maintenanceCycles) => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }))).rejects.toThrow(/AEGIS maintenance authority/);
});

it.each(r2RefusedRecords)('#596 still refuses the AEGIS fighter-bay view at targeting with %s', async (_name, maintenanceCycles) => {
  r2TargetingWith(maintenanceCycles);
  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .rejects.toThrow(/Current AEGIS bay charge and damage authority/);
});

it('#596 charges nothing this cycle from an earlier-cycle AEGIS record that still lists charges', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, turn: 0 } } });
  const view = await getWolfRangeActionChoice.run(request({ sessionId: 's1' }));
  expect(view.eligibleActions).toEqual([]);
  expect(view.unavailableWeapons).toContainEqual({ sourceId: 'aegis-missile-launchers', reason: 'uncharged' });
});

it('#596 goes on from targeting with an earlier-cycle AEGIS record whose charges the turn end cleared', async () => {
  r2TargetingWith({ aegis: { ...r2AegisCycle, turn: 0, charges: [] } });
  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .resolves.toMatchObject({ eligible: false, reason: 'uncharged' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.resolutionBlocker).toBeUndefined();
  expect(state.currentStep).toBe('long-range');
});

it('#596 still launches a fighter bay charged this cycle', async () => {
  r2TargetingWith({ aegis: { ...r2AegisCycle, charges: ['fighter-bay-alpha'] } });
  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .resolves.toMatchObject({ eligible: true });
});

it('#596 still refuses the range read for a destroyed AEGIS whose maintenance record does not read', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } },
    maintenanceCycles: { aegis: { ...r2AegisCycle, charges: 'missile-launchers' } } });
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' }))).rejects.toThrow(/AEGIS maintenance authority/);
});

// The stored summary keeps only what a 0.6.0 GM tab's strict parser reads, and the member view carries no note.
const R2_OLD_RANGE_KEYS = ['range', 'status', 'actors', 'actionCount', 'selectedActionCount', 'reason'];
const R2_OLD_RANGE_REASONS = ['automatic-progress-pending', 'no-configured-executive-officer', 'no-configured-admiral',
  'no-current-executive-officer', 'no-current-admiral', 'malformed-current-range', 'aegis-in-other-part',
  'lock-holder-not-operator', 'lock-holder-away', 'support-targets-pending'];
function r2ExpectOldTabSummaryAndNoMemberNote(): void {
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const range = (state.decisionSummary as Fields).range as Fields;
  expect(Object.keys(range).filter((key) => !R2_OLD_RANGE_KEYS.includes(key))).toEqual([]);
  expect(range.reason === undefined || R2_OLD_RANGE_REASONS.includes(String(range.reason))).toBe(true);
  const view = JSON.stringify(projectWolfAttackMemberView({ sessionId: 's1', state, serverTime: new Date().toISOString() }));
  expect(view).not.toMatch(/support-choices-pending|support-record-unreadable|holders|supportNote|decisionSummaryRangeReason/);
  const stored = testState.documents.get('sessions/s1/wolfAttackAudience/current');
  if (stored) expect(JSON.stringify(stored)).not.toMatch(/support-choices-pending|support-record-unreadable|holders/);
}

it('#596 keeps the stored summary readable by 0.6.0 GM tabs and the note out of the member view (support choices pending)', async () => {
  admitRangeSupportChoices();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { ...session.maintenanceCycles as Fields,
    aegis: { turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [] } } });
  put('sessions/s1/players/recycler-1', { ...testState.documents.get('sessions/s1/players/recycler-1')!, connected: false });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    decisionSummaryRangeReason: { reason: 'support-choices-pending' } });
  r2ExpectOldTabSummaryAndNoMemberNote();
});

it('#596 keeps the stored summary readable by 0.6.0 GM tabs and the note out of the member view (support record unreadable)', async () => {
  await useSupportWeaponsAtShortRange();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack,
    rangeSupportChoices: { ...(attack.rangeSupportChoices as Fields), 'short-range': 'not a choice map' } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    decisionSummaryRangeReason: { reason: 'support-record-unreadable' } });
  r2ExpectOldTabSummaryAndNoMemberNote();
});

it('#596 names the Dione Engineer a Medium Range waits for once the P.D.F. Colonel has chosen', async () => {
  admitEscortRange();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  const view = await getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: 'pdf-escort-fighter-wing',
    range: 'medium-range' }, 'colonel-1'));
  await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId: 'pdf-escort-fighter-wing',
    range: 'medium-range', requestId: 'r2-n3b-pdf', expectedTurn: 1, expectedRevision: view.revision, actions: [] }, 'colonel-1'));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-choices-pending',
      holders: [{ uid: 'engineer-1', connected: true, sourceId: 'maliades' }] } });
});

it('#596 names the Wing Commander a support-only Medium Range waits for, for a launched AEGIS wing', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range',
      requestId: `r2-n4-${sourceId}`, expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision,
      actions: [] }, uid));
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-choices-pending',
      holders: [{ uid: 'wc-1', connected: true, sourceId: 'fighter-wing-alpha' }] } });
});

it('#596 tells the facilitator a range is held on one malformed support choice', async () => {
  await useSupportWeaponsAtShortRange();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const choices = attack.rangeSupportChoices as Fields;
  put('sessions/s1/wolfAttackState/current', { ...attack, rangeSupportChoices: { ...choices,
    'short-range': { ...(choices['short-range'] as Fields), highwall: 'not a choice' } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-record-unreadable' } });
});

// #596 (0.6.1 risk review B4): only a support choice record that does not read is named so. Other support state the
// range cannot settle (a Maliades state that does not read, two current Recyclers, which casting fixes) is no
// support choice record, and the "no facilitator control corrects it" copy would be false for it.
it.each([
  ['a Maliades state that does not read', () => {
    put('sessions/s1', { ...testState.documents.get('sessions/s1')!, maliadesState: 'corrupt' });
  }],
  ['two current Recyclers', () => {
    put('sessions/s1/players/recycler-2', { ...testState.documents.get('sessions/s1/players/recycler-1')!, uid: 'recycler-2' });
    const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
    put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: [...(group.memberUids as string[]), 'recycler-2'],
      memberShipIds: { ...(group.memberShipIds as Fields), 'recycler-2': 'capybara' } });
  }],
] as const)('#596 does not name %s as a support choice record that holds the range', async (_name, arrange) => {
  await useSupportWeaponsAtShortRange();
  arrange();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('short-range');
  expect((state.decisionSummaryRangeReason as Fields | null | undefined)?.reason).not.toBe('support-record-unreadable');
});

// #596 (0.6.2, the 0.6.1 review's N2): the escort and fighter waits name every holder the range waits on, not
// only the first source that waits (probe N3: the P.D.F. Colonel was named and the Dione Engineer hidden).
it('#596 names both the P.D.F. Colonel and the Dione Engineer a Medium Range waits for', async () => {
  admitEscortRange();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-choices-pending',
      holders: [{ uid: 'colonel-1', connected: true, sourceId: 'pdf-escort-fighter-wing' },
        { uid: 'engineer-1', connected: true, sourceId: 'maliades' }] } });
});

it('#596 names the Wing Commander for each launched AEGIS wing a Medium Range waits for', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  const attack = testState.documents.get(f.path)!;
  const wingState = attack.aegisFighterWingState as Fields;
  put(f.path, { ...attack,
    aegisFighterWingState: { ...wingState, wings: { ...(wingState.wings as Fields),
      'fighter-wing-bravo': { fighters: 4, launched: true, mediumResolved: false, shortResolved: false, losses: 0 } } },
    fighterLaunchChoices: { ...attack.fighterLaunchChoices as Fields, 'fighter-wing-bravo': {
      type: 'wolf-fighter-launch-choice', status: 'launched', sourceId: 'fighter-wing-bravo',
      attackId: attack.attackId, turn: 1, revision: 4, actorUid: 'wc-1', actorRoleId: 'wing-commander',
      requestId: 'ace-bravo-launch' } } });
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range',
      requestId: `n2-${sourceId}`, expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision,
      actions: [] }, uid));
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-choices-pending',
      holders: [{ uid: 'wc-1', connected: true, sourceId: 'fighter-wing-alpha' },
        { uid: 'wc-1', connected: true, sourceId: 'fighter-wing-bravo' }] } });
});

// #596 (0.6.2, the 0.6.1 review's N3 and B4): a range held on a record the server cannot read, or on support it
// cannot match to one holder, tells the facilitator what holds it. Before, the range held with no message or with
// the general automatic-progress reason.
it.each(r2RefusedRecords)('#596 names the AEGIS maintenance record that holds a range: %s', async (_name, maintenanceCycles) => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
    decisionSummaryRangeReason: { range: 'long-range', reason: 'aegis-maintenance-unreadable' } });
});

it('#596 names the two current Recyclers a range cannot tell apart', async () => {
  await useSupportWeaponsAtShortRange();
  put('sessions/s1/players/recycler-2', { ...testState.documents.get('sessions/s1/players/recycler-1')!, uid: 'recycler-2',
    connected: false });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: [...(group.memberUids as string[]), 'recycler-2'],
    memberShipIds: { ...(group.memberShipIds as Fields), 'recycler-2': 'capybara' } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'capybara-recycler',
      holders: [{ uid: 'recycler-1', connected: true }, { uid: 'recycler-2', connected: false }] } });
});

it('#596 names a Maliades state that does not read as what holds a range', async () => {
  await useSupportWeaponsAtShortRange();
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, maliadesState: 'corrupt' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-state-unreadable', sourceId: 'maliades' } });
});

it('#596 names an AEGIS fighter-wing state that does not read as what holds a range', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  put(f.path, { ...testState.documents.get(f.path)!, aegisFighterWingState: 'corrupt' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-state-unreadable',
      sourceId: 'aegis-fighter-wings' } });
});

it('#596 names a P.D.F. Escort Fighter Wing state that does not read as what holds a range', async () => {
  admitEscortRange();
  put('sessions/s1/serverState/pdfEscortWing', { corrupt: true });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-state-unreadable',
      sourceId: 'pdf-escort-fighter-wing' } });
});

// #596 round 2 (risk review N1, probe N3a): a shared-role hold names only a role whose source takes part in the range,
// as the range reads it: the P.D.F. Colonel and Dione Engineer at Medium and Short Range, the Icebreaker Miner and
// Capybara Recycler only while their craft is registered for the battle table. Two Gorgoneion Captains hold each range
// below; a role that takes no part must not be named as the cause. 0.6.3: the Captains themselves are now named.
function secondPlayerAs(uid: string, base: string, shipId: string): void {
  put(`sessions/s1/players/${uid}`, { ...testState.documents.get(`sessions/s1/players/${base}`)!, uid });
  const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: [...(group.memberUids as string[]), uid],
    memberShipIds: { ...(group.memberShipIds as Fields), [uid]: shipId } });
}

it('#596 names no Dione Engineers as what holds Long Range, where no escort acts', async () => {
  admitRangeSupportChoices();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'long-range', rangeReceipts: [] });
  secondPlayerAs('gorg-captain-2', 'gorg-captain-1', 'aegis');
  for (const uid of ['engineer-1', 'engineer-2']) {
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, assignedRoleId: 'dione-engineer',
      activeConsoleRoleId: 'dione-engineer', fleetGroupId: 'fleet-1' });
    const group = testState.documents.get('sessions/s1/fleetGroups/fleet-1')!;
    put('sessions/s1/fleetGroups/fleet-1', { ...group, memberUids: [...(group.memberUids as string[]), uid],
      memberShipIds: { ...(group.memberShipIds as Fields), [uid]: 'dione' } });
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('long-range');
  // 0.6.3 (#596 item 3): the two Gorgoneion Captains that hold this range are now named; this row still pins
  // that nothing else is.
  expect(state.decisionSummaryRangeReason).toMatchObject({ reason: 'support-holder-ambiguous', roleId: 'gorgoneion-captain' });
});

it('#596 names no Recyclers whose Boa is not registered for the battle table', async () => {
  await useSupportWeaponsAtShortRange();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, battleTableCraftActions:
    (attack.battleTableCraftActions as Fields[]).filter((action) => action.craftId !== 'boa') });
  secondPlayerAs('gorg-captain-2', 'gorg-captain-1', 'aegis');
  secondPlayerAs('recycler-2', 'recycler-1', 'capybara');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('short-range');
  // 0.6.3 (#596 item 3): the two Gorgoneion Captains that hold this range are now named; this row still pins
  // that nothing else is.
  expect(state.decisionSummaryRangeReason).toMatchObject({ reason: 'support-holder-ambiguous', roleId: 'gorgoneion-captain' });
});

// ---------------------------------------------------------------------------------------------------------
// #596 round 2 (risk review N3): regression pins for the held-range notes' guards. They pass on the round-1 and
// round-2 code and kill the review's surviving mutants RN2a/b/c (a role dropped from the shared-role list), RN4
// (the maintenance note ignoring unreadable AEGIS damage), RN5 (the maintenance note for an attack that does not
// defend AEGIS) and RN7 (a later AEGIS wing that already chose still named).
// ---------------------------------------------------------------------------------------------------------
it('#596 names the two current Icebreaker Miners a range cannot tell apart (regression pin)', async () => {
  await useSupportWeaponsAtShortRange();
  secondPlayerAs('miner-2', 'miner-1', 'icebreaker');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'icebreaker-miner',
      holders: [{ uid: 'miner-1', connected: true }, { uid: 'miner-2', connected: true }] } });
});

it.each([
  ['P.D.F. Colonels', 'refinery-124-pdf-colonel', 'colonel-1', 'refinery-124'],
  ['Dione Engineers', 'dione-engineer', 'engineer-1', 'dione'],
] as const)('#596 names the two current %s a Medium Range cannot tell apart (regression pin)',
  async (_name, roleId, uid, shipId) => {
    admitEscortRange();
    const session = testState.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
    secondPlayerAs(`${uid}-b`, uid, shipId);
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
      decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-holder-ambiguous', roleId,
        holders: [{ uid, connected: true }, { uid: `${uid}-b`, connected: true }] } });
  });

it('#596 names no AEGIS maintenance record while the AEGIS damage record cannot be read (regression pin)', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: r2UndatedCycle },
    shipDamage: { ...(session.shipDamage as Fields), aegis: 'corrupt' } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('long-range');
  expect((state.decisionSummaryRangeReason as Fields | undefined)?.reason).not.toBe('aegis-maintenance-unreadable');
});

it('#596 names no AEGIS maintenance record for an attack on a part of a split fleet without AEGIS (regression pin)',
  async () => {
    const session = testState.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, maintenanceCycles: { aegis: r2UndatedCycle } });
    const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    put('sessions/s1/wolfAttackState/current', { ...attack, targetGroupVesselIds: ['dione'] });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    expect((state.decisionSummaryRangeReason as Fields | undefined)?.reason).not.toBe('aegis-maintenance-unreadable');
  });

it('#596 names no Wing Commander for a later AEGIS wing that already chose (regression pin)', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  const attack = testState.documents.get(f.path)!;
  const wingState = attack.aegisFighterWingState as Fields;
  const rangeChoices = isRecordValue(attack.fighterRangeChoices) ? attack.fighterRangeChoices : {};
  put(f.path, { ...attack,
    aegisFighterWingState: { ...wingState, wings: { ...(wingState.wings as Fields),
      'fighter-wing-bravo': { fighters: 4, launched: true, mediumResolved: false, shortResolved: false, losses: 0 } } },
    fighterLaunchChoices: { ...attack.fighterLaunchChoices as Fields, 'fighter-wing-bravo': {
      type: 'wolf-fighter-launch-choice', status: 'launched', sourceId: 'fighter-wing-bravo',
      attackId: attack.attackId, turn: 1, revision: 4, actorUid: 'wc-1', actorRoleId: 'wing-commander',
      requestId: 'ace-bravo-launch' } },
    fighterRangeChoices: { ...rangeChoices, 'medium-range': {
      ...(isRecordValue(rangeChoices['medium-range']) ? rangeChoices['medium-range'] : {}),
      'fighter-wing-bravo': { type: 'wolf-fighter-range-action-choice', status: 'committed',
        sourceId: 'fighter-wing-bravo', range: 'medium-range', turn: 1, attackId: attack.attackId, actions: [] } } } });
  for (const [sourceId, uid] of [['pdf-escort-fighter-wing', 'colonel-1'], ['maliades', 'engineer-1']]) {
    await commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId, range: 'medium-range',
      requestId: `rn7-${sourceId}`, expectedTurn: 1, expectedRevision: testState.documents.get(f.path)!.revision,
      actions: [] }, uid));
  }
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-choices-pending',
      holders: [{ uid: 'wc-1', connected: true, sourceId: 'fighter-wing-alpha' }] } });
});

function isRecordValue(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// #596 round 2 (the lane's MH6, risk review N3): no Maliades or fighter-wing state takes part at Long Range, so one
// that does not read is not named as what holds it. Two Gorgoneion Captains (which name nothing) hold the range.
it('#596 names no Maliades state as what holds Long Range (regression pin)', async () => {
  admitRangeSupportChoices();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'long-range', rangeReceipts: [] });
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, maliadesState: 'corrupt' });
  secondPlayerAs('gorg-captain-2', 'gorg-captain-1', 'aegis');
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('long-range');
  // 0.6.3 (#596 item 3): the two Gorgoneion Captains that hold this range are now named; this row still pins
  // that nothing else is.
  expect(state.decisionSummaryRangeReason).toMatchObject({ reason: 'support-holder-ambiguous', roleId: 'gorgoneion-captain' });
});

// ---------------------------------------------------------------------------------------------------------
// #596 (0.6.3, the 0.6.2 release security review's N1): one player escape record that does not read stopped the
// facilitator's Wolf decision summary at Medium and Short Range. The summary's owner lookups read every player's
// escape record and threw on that one, so the reconcile threw and the facilitator saw the summary from before.
// The summary now keeps going and names the escape record as what holds the range, with its own remedy.
// ---------------------------------------------------------------------------------------------------------
function putUnreadableEscapeRecord(uid = 'bystander-1'): void {
  put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, fleetGroupId: 'fleet-1',
    escapeState: 'corrupt' });
}

it('#596 keeps the Medium Range decision summary and names an escape record that does not read', async () => {
  admitEscortRange();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummary: { range: { range: 'medium-range', status: 'pending' } },
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'escape-record-unreadable',
      holders: [{ uid: 'bystander-1', connected: true }] } });
});

it('#596 keeps the Short Range decision summary when an escape record does not read beside two Recyclers', async () => {
  await useSupportWeaponsAtShortRange();
  secondPlayerAs('recycler-2', 'recycler-1', 'capybara');
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'short-range',
    decisionSummary: { range: { range: 'short-range', status: 'pending' } } });
  expect((state.decisionSummaryRangeReason as Fields).range).toBe('short-range');
});

it('#596 keeps the decision summary of a split-fleet attack without AEGIS when an escape record does not read',
  async () => {
    admitEscortRange();
    // The attacked part holds Dione and Refinery 124, not AEGIS, so the attack's receipt uses that part's ring.
    const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    const splitTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, ['dione', 'refinery-124'], () => 0);
    const splitRoster = wolfCombatRoster(splitTargeting);
    put('sessions/s1/wolfAttackState/current', { ...attack, targetGroupId: 'fleet-1',
      targetGroupVesselIds: ['dione', 'refinery-124'],
      calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
        targeting: splitTargeting }, combatRoster: splitRoster,
      rangeReceipts: [{ range: 'long-range', targetSnapshot: splitRoster.map(({ instanceId, target }) => ({ instanceId, target })),
        targetShifts: [], dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
        destructionDamageByTarget: { dione: 0, 'refinery-124': 0 } }] });
    putUnreadableEscapeRecord();
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
      decisionSummary: { range: { range: 'medium-range', status: 'pending' } },
      decisionSummaryRangeReason: { range: 'medium-range', reason: 'escape-record-unreadable',
        holders: [{ uid: 'bystander-1', connected: true }] } });
  });

it('#596 keeps the Long Range decision summary when an escape record does not read', async () => {
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({
    decisionSummary: { range: { range: 'long-range' } } });
});

it('#596 names an escape record that does not read as what holds Long Range', async () => {
  putUnreadableEscapeRecord();
  // Lane risk review N2: with the operator at the console and dice to aim, their own commands resolve the range, so
  // the record holds it only once nobody at the console still has a choice to make.
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, activeConsoleRoleId: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
    decisionSummaryRangeReason: { range: 'long-range', reason: 'escape-record-unreadable',
      holders: [{ uid: 'bystander-1', connected: true }] } });
});

it('#596 names no escape record once the range it would hold has gone on (regression pin)', async () => {
  putUnreadableEscapeRecord();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, rangeDecisions: { 'long-range': { status: 'passed' } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const note = testState.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummaryRangeReason as Fields | null;
  expect(note?.reason).not.toBe('escape-record-unreadable');
});

// Lane risk review N2: the escape-record note names a record only where it holds the range. The operator at the console
// with dice to aim resolves the range with their own commands, and a record the operator lookup skips holds nothing.
it('#596 names no escape record while the operator at the console still has dice to aim', async () => {
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'long-range',
    decisionSummary: { range: { range: 'long-range', status: 'pending', actors: [{ uid: 'xo-1' }] } } });
  expect((state.decisionSummaryRangeReason as Fields | null)?.reason).not.toBe('escape-record-unreadable');
});

it.each([
  ['a player awaiting a re-role', { replacementStatus: 'awaiting-re-role' }],
  ['a Wolf Commander', { replacementRoleId: 'wolf-commander' }],
] as const)('#596 names no escape record the operator lookup never reads: %s', async (_case, fields) => {
  put('sessions/s1/players/bystander-1', { uid: 'bystander-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
    escapeState: 'corrupt', ...fields });
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, activeConsoleRoleId: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const note = testState.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummaryRangeReason as Fields | null;
  expect(note?.reason).not.toBe('escape-record-unreadable');
});

// Round 2 mutant N2-B: beside a record that holds the range, a record the lookup skips is still not named.
it('#596 names only the escape record the operator lookup reads, beside one it never reads', async () => {
  putUnreadableEscapeRecord();
  put('sessions/s1/players/rerole-1', { uid: 'rerole-1', role: 'player', connected: true, fleetGroupId: 'fleet-1',
    escapeState: 'corrupt', replacementStatus: 'awaiting-re-role' });
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, activeConsoleRoleId: null });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummaryRangeReason).toMatchObject({
    range: 'long-range', reason: 'escape-record-unreadable', holders: [{ uid: 'bystander-1', connected: true }] });
});

// Round 2 re-read N7 (mutants M-OA, M-OA4): the operator at the console stops the note only while they can still
// resolve the range themselves. With nothing left to aim, the record holds the range and is named (probe P4n); an
// operator whose own record does not read cannot act, so that record is named (probe P4x).
it('#596 names the escape record while the operator at the console has nothing left to aim', async () => {
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
    decisionSummary: { range: { range: 'long-range', status: 'pending', actionCount: 0 } },
    decisionSummaryRangeReason: { range: 'long-range', reason: 'escape-record-unreadable',
      holders: [{ uid: 'bystander-1', connected: true }] } });
});

it('#596 names the operator\'s own escape record while they are at the console and it does not read', async () => {
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, escapeState: 'corrupt' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'long-range',
    decisionSummaryRangeReason: { range: 'long-range', reason: 'escape-record-unreadable',
      holders: [{ uid: 'xo-1', connected: true }] } });
  // Their own commands are refused on that record, so the range waits on it, not on them.
  await expect(commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'n7-own-record',
    expectedTurn: 1, expectedRevision: state.revision as number, range: 'long-range',
    actionIds: ['aegis-missile-launchers-long'] }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

// Lane risk review N1: locked dice whose operator left the console with an escape record that does not read. The
// facilitator's release reads that record and is refused, so the summary names the record, not a missing operator,
// and never offers Release range.
it('#596 names the escape record, not a missing operator, for locked dice whose operator record does not read', async () => {
  await commitWolfRangeActionChoice.run(request({
    sessionId: 's1', requestId: 'lock-long-n1', expectedTurn: 1, expectedRevision: 4,
    range: 'long-range', actionIds: ['aegis-missile-launchers-long'],
  }));
  put('sessions/s1/players/xo-1', { ...testState.documents.get('sessions/s1/players/xo-1')!, activeConsoleRoleId: null,
    escapeState: 'corrupt' });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state).toMatchObject({ currentStep: 'long-range',
    decisionSummary: { range: { range: 'long-range', status: 'targets-required' } },
    decisionSummaryRangeReason: { range: 'long-range', reason: 'escape-record-unreadable',
      holders: [{ uid: 'xo-1', connected: true }] } });
  expect(((state.decisionSummary as Fields).range as Fields).reason).not.toBe('lock-holder-not-operator');
});

// ---------------------------------------------------------------------------------------------------------
// #596 (0.6.3, items 3 and 4; 596-A13): every other cause that holds a range is named. Two Gorgoneion Captains are named
// with each one's presence, as the other shared roles are. A launched craft or wing whose launch choice is missing or
// does not match, a Maliades with no custody entry, a support choice that no longer matches its holder or host, and an
// AEGIS damage or upgrade record that does not read each name their cause, where before they named nothing.
// ---------------------------------------------------------------------------------------------------------
it('#596 names the two Gorgoneion Captains a range cannot tell apart', async () => {
  await useSupportWeaponsAtShortRange();
  secondPlayerAs('gorg-captain-2', 'gorg-captain-1', 'aegis');
  put('sessions/s1/players/gorg-captain-2', { ...testState.documents.get('sessions/s1/players/gorg-captain-2')!,
    connected: false });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'gorgoneion-captain',
      holders: [{ uid: 'gorg-captain-1', connected: true }, { uid: 'gorg-captain-2', connected: false }] } });
});

it('#596 names no Gorgoneion Captains while the Gorgoneion has no host (regression pin)', async () => {
  await useSupportWeaponsAtShortRange();
  secondPlayerAs('gorg-captain-2', 'gorg-captain-1', 'aegis');
  const session = testState.documents.get('sessions/s1')!;
  const states = session.smallShipStates as Fields;
  put('sessions/s1', { ...session, smallShipStates: { ...states,
    gorgoneion: { ...(states.gorgoneion as Fields), hostShipId: null } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const note = testState.documents.get('sessions/s1/wolfAttackState/current')!.decisionSummaryRangeReason as Fields | null;
  expect(note?.roleId).not.toBe('gorgoneion-captain');
});

function escortRangeWithoutAegisWeapons(): void {
  admitEscortRange();
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, maintenanceCycles: { aegis: { ...r2AegisCycle, charges: [] } } });
}

it.each(['maliades', 'pdf-escort-fighter-wing'] as const)(
  '#596 names a launched %s whose launch choice is missing as what holds the range', async (sourceId) => {
    escortRangeWithoutAegisWeapons();
    const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
    put('sessions/s1/wolfAttackState/current', { ...attack, fighterLaunchChoices: Object.fromEntries(
      Object.entries(attack.fighterLaunchChoices as Fields).filter(([key]) => key !== sourceId)) });
    await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
    expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
      decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-launch-unrecorded', sourceId } });
  });

it('#596 names a launched Maliades whose launch choice is from another cycle as what holds the range', async () => {
  escortRangeWithoutAegisWeapons();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const choices = attack.fighterLaunchChoices as Fields;
  put('sessions/s1/wolfAttackState/current', { ...attack, fighterLaunchChoices: { ...choices,
    maliades: { ...(choices.maliades as Fields), turn: 0 } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-launch-unrecorded', sourceId: 'maliades' } });
});

it('#596 names a launched AEGIS wing whose launch choice is missing as what holds the range', async () => {
  const f = admitCurrentAce('fighter-wing-alpha');
  const attack = testState.documents.get(f.path)!;
  put(f.path, { ...attack, fighterLaunchChoices: Object.fromEntries(
    Object.entries(attack.fighterLaunchChoices as Fields).filter(([key]) => key !== 'fighter-wing-alpha')) });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-launch-unrecorded',
      sourceId: 'fighter-wing-alpha' } });
});

it('#596 names a launched Maliades with no custody entry as what holds the range', async () => {
  escortRangeWithoutAegisWeapons();
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, shuttleControl: {} });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'medium-range',
    decisionSummaryRangeReason: { range: 'medium-range', reason: 'support-custody-missing', sourceId: 'maliades' } });
});

it('#596 names a support choice that no longer matches its craft\'s custody as what holds the range', async () => {
  await useSupportWeaponsAtShortRange();
  const session = testState.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Fields;
  put('sessions/s1', { ...session, shuttleControl: { ...control,
    highwall: { ...(control.highwall as Fields), revision: 9 } } });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'short-range',
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-choice-mismatch', sourceId: 'highwall' } });
});

it.each([
  ['damage', 'aegis-damage-unreadable', { shipDamage: { aegis: 'corrupt' } }],
  ['upgrade', 'aegis-upgrades-unreadable', { shipUpgrades: { aegis: 'corrupt' } }],
] as const)('#596 names an AEGIS %s record that does not read as what holds the range', async (_name, reason, fields) => {
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, ...fields });
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(testState.documents.get('sessions/s1/wolfAttackState/current')).toMatchObject({ currentStep: 'long-range',
    decisionSummaryRangeReason: { range: 'long-range', reason } });
});

// ---------------------------------------------------------------------------------------------------------
// #596 (0.6.3, the 0.6.2 risk review's R2-N3 and R2-N4): pins for the shared-role note's gates. Two Recyclers share
// the role in each row below, beside two Gorgoneion Captains; a Recycler role the range does not read must not be
// named, so the note names the Captains. Each row kills one surviving mutant: the active-role (RG3), owner-role (RG5)
// and shuttle-kind (RG6) checks. With the Capybara not an active vessel the summary computes no range note in any
// state these fixtures could build, so the active-vessel check (RG4) stays unpinned (see the 0.6.3 handback). The
// last row reads a holder's presence from their lease.
// ---------------------------------------------------------------------------------------------------------
// The fixture is not a React hook; the alias keeps the hooks lint rule from reading its "use" name as one.
const supportWeaponsAtShortRange = useSupportWeaponsAtShortRange;
async function recyclersBesideTwoCaptains(change: () => void): Promise<Fields> {
  await supportWeaponsAtShortRange();
  secondPlayerAs('gorg-captain-2', 'gorg-captain-1', 'aegis');
  secondPlayerAs('recycler-2', 'recycler-1', 'capybara');
  change();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('short-range');
  return state.decisionSummaryRangeReason as Fields;
}

function changeBoaAction(patch: Fields): void {
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, battleTableCraftActions:
    (attack.battleTableCraftActions as Fields[]).map((action) => action.craftId === 'boa' ? { ...action, ...patch } : action) });
}

it('#596 names the two Recyclers while their Boa is registered (gate baseline)', async () => {
  await expect(recyclersBesideTwoCaptains(() => undefined)).resolves.toMatchObject({ roleId: 'capybara-recycler' });
});

it.each([
  ['the Recycler role is not active (RG3)', () => {
    const session = testState.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, activeRoleIds: (session.activeRoleIds as string[]).filter((id) => id !== 'capybara-recycler') });
  }],
  ['the Boa is registered under another owner role (RG5)', () => changeBoaAction({ ownerRoleId: 'icebreaker-miner' })],
  ['the Boa is registered as another kind (RG6)', () => changeBoaAction({ kind: 'small-ship' })],
] as const)('#596 names no Recyclers while %s', async (_name, change) => {
  await expect(recyclersBesideTwoCaptains(change)).resolves.toMatchObject({ roleId: 'gorgoneion-captain' });
});

it('#596 reads a holder whose presence lease lapsed as reconnect pending (R2-N4)', async () => {
  const { Timestamp } = await import('firebase-admin/firestore') as unknown as {
    Timestamp: new (millis: number) => unknown };
  await expect(recyclersBesideTwoCaptains(() => {
    put('sessions/s1/players/recycler-2', { ...testState.documents.get('sessions/s1/players/recycler-2')!,
      connected: true, lastSeenAt: new Timestamp(Date.now() - 60 * 60 * 1000) });
  })).resolves.toMatchObject({ roleId: 'capybara-recycler',
    holders: [{ uid: 'recycler-1', connected: true }, { uid: 'recycler-2', connected: false }] });
});

// 0.6.3 lane risk review N3 (mutant M-LR): the Gorgoneion Captains row above now returns before the Long Range gate, so
// this row pins the gate again. With no Captains, a Maliades state the range does not read at Long Range is never named;
// the escape record that does not read is.
it('#596 names no Maliades state at Long Range, beside an escape record that does not read (regression pin)', async () => {
  admitRangeSupportChoices();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  put('sessions/s1/wolfAttackState/current', { ...attack, currentStep: 'long-range', rangeReceipts: [] });
  put('sessions/s1', { ...testState.documents.get('sessions/s1')!, maliadesState: 'corrupt' });
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.currentStep).toBe('long-range');
  expect(state.decisionSummaryRangeReason).toMatchObject({ reason: 'escape-record-unreadable' });
});

// 0.6.3 lane risk review N4 (mutant RH2): two Gorgoneion Captains are named only where the attack defends their host. In a
// split fleet whose attacked part does not hold the Gorgoneion's host, the escape record that does not read is named.
it('#596 names no Gorgoneion Captains whose host is in the other part of a split fleet', async () => {
  admitEscortRange();
  const attack = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  const splitTargeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, ['dione', 'refinery-124'], () => 0);
  const splitRoster = wolfCombatRoster(splitTargeting);
  put('sessions/s1/wolfAttackState/current', { ...attack, targetGroupId: 'fleet-1',
    targetGroupVesselIds: ['dione', 'refinery-124'],
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      targeting: splitTargeting }, combatRoster: splitRoster,
    rangeReceipts: [{ range: 'long-range', targetSnapshot: splitRoster.map(({ instanceId, target }) => ({ instanceId, target })),
      targetShifts: [], dice: [], assignments: [], unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
      destructionDamageByTarget: { dione: 0, 'refinery-124': 0 } }] });
  const session = testState.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeVesselIds: [...(session.activeVesselIds as string[]), 'capybara'],
    expansion: 'capybara', capybaraEnabled: true, playerCount: 19,
    smallShipStates: { gorgoneion: { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1000, unrest: 0, cycle: { step: 5, revision: 4, results: { '4': 'Reactor charged.' },
        charges: ['missile-array'], turn: 1 } } } });
  for (const uid of ['gorg-captain-1', 'gorg-captain-2']) {
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true,
      assignedRoleId: 'gorgoneion-captain', replacementRoleId: 'gorgoneion-captain', fleetGroupId: 'fleet-1' });
  }
  putUnreadableEscapeRecord();
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = testState.documents.get('sessions/s1/wolfAttackState/current')!;
  expect(state.decisionSummaryRangeReason).toMatchObject({ reason: 'escape-record-unreadable' });
  expect((state.decisionSummaryRangeReason as Fields).roleId).toBeUndefined();
});
