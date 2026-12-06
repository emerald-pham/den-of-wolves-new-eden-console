import { beforeEach, expect, it, vi } from 'vitest';
import { firestoreEvent } from './testing/requests';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { firstTurnWolfAttackComposition } from './wolfAttackComposition';
import { EXPANDED_WOLF_TARGET_RING, resolveWolfTargeting, wolfCombatRoster } from './wolfCombatMath';
import { initialFighterWingCounts } from './fighterWings';
import { beginPdfEscortWingAttack, initialPdfEscortWingState } from './pdfEscortWingState';
import { initialMaliadesState } from './maliadesState';
import { recommendedRoleIds } from './roleConfiguration';

// #648: while the fleet is split, a Wolf attack is fought only by the part it
// attacks. A defender whose ship is in the other part has no choice to make,
// the attack never waits for it, and its commands are refused.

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
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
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
  advanceWolfAttackLifecycle,
  commitWolfBoardingDefenceChoice,
  commitWolfEscortRangeActionChoice,
  commitWolfRangeActionChoice,
  commitWolfRangeSupportActionChoice,
  getAegisCommandAndControl,
  getAegisEnrichedWarheadChoice,
  getAegisFighterWingLaunch,
  getDioneMaliadesLaunch,
  getPdfEscortWingLaunch,
  getPdfFighterAceCombatView,
  getPdfFighterAcePermissionView,
  getWolfBoardingDefenceChoice,
  getWolfEscortRangeActionChoice,
  getWolfFighterRangeActionChoice,
  getWolfRangeActionChoice,
  getWolfRangeSupportActionChoice,
  launchAegisFighterWing,
  launchDioneMaliades,
  launchPdfEscortWing,
} from './index';

const ATTACK = 'sessions/s1/wolfAttackState/current';
/** The attacked part. Every other active ship is in the second part. */
const ATTACKED_SHIPS = ['icebreaker', 'quellon', 'shepherd'];

function request(data: Record<string, unknown>, uid = 'xo-1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function put(path: string, fields: Fields): void { testState.documents.set(path, { ...fields }); }
function read(path: string): Fields { return testState.documents.get(path)!; }

function berth(uid: string, roleId: string, shipId: string, fields: Fields = {}): void {
  put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, assignedRoleId: roleId,
    seatId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1', ...fields });
  const group = read('sessions/s1/fleetGroups/fleet-1');
  put('sessions/s1/fleetGroups/fleet-1', { ...group,
    memberUids: [...new Set([...(group.memberUids as string[]), uid])],
    memberShipIds: { ...(group.memberShipIds as Fields), [uid]: shipId } });
}

beforeEach(() => {
  testState.documents.clear();
  for (const mock of [testState.get, testState.set, testState.update, testState.remove, testState.runTransaction]) {
    mock.mockClear();
  }
  entropy.randomInt.mockReset().mockImplementation(() => 5);
  const ships = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'];
  put('sessions/s1', {
    phase: 'active', currentTurn: 1, activeVesselIds: ships, activeRoleIds: ['executive-officer'],
    turnPhase: { turn: 1, teamPhaseEndsAt: '2026-10-02T12:00:00.000Z', openAirspaceEndsAt: '2026-10-02T12:10:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    maintenanceCycles: { aegis: { turn: 1, step: 7, revision: 2, results: { '5': 'Reactor powered up.' },
      charges: ['missile-launchers', 'point-defence-lasers'], refuelled: [] } },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    shipUpgrades: { aegis: ['missile-launchers'] },
  });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ships, memberUids: [], memberShipIds: {} });
  berth('xo-1', 'executive-officer', 'aegis');
  const targeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => 0);
  put(ATTACK, {
    type: 'wolf-attack-state', status: 'declared', currentStep: 'long-range', airspaceLocked: true,
    turn: 1, revision: 4, attackId: 'wolf-attack-split-1', deadlineAt: '2026-10-02T12:10:00.000Z',
    commanderRerollIndexes: [],
    preparation: { turn: 1, revision: 1, shipIds: [...firstTurnWolfAttackComposition().shipIds],
      targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting', targeting },
    combatRoster: wolfCombatRoster(targeting),
  });
});

/**
 * Split the fleet as `confirmFleetPartition` stores it: `fleet-1` holds the
 * attacked ships, `fleet-2` every other active ship, and each player keeps
 * their berth. The attack is the one declared against `fleet-1`, with the
 * target ring and receipts of that part only. Like `confirmFleetPartition`, it
 * stamps the session's `fleetPartitionRevision`, so part admission really runs.
 */
function splitFleet(attackedShips: readonly string[] = ATTACKED_SHIPS): void {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, fleetPartitionRevision: Number(session.fleetPartitionRevision ?? 0) + 1 });
  const groupPaths = [...testState.documents.keys()].filter((path) => path.startsWith('sessions/s1/fleetGroups/'));
  const berths: Record<string, string> = Object.assign({}, ...groupPaths.map((path) => read(path).memberShipIds as Fields));
  for (const path of groupPaths) testState.documents.delete(path);
  const active = read('sessions/s1').activeVesselIds as string[];
  const attacked = active.filter((id) => attackedShips.includes(id));
  const other = active.filter((id) => !attackedShips.includes(id));
  for (const [groupId, vesselIds] of [['fleet-1', attacked], ['fleet-2', other]] as const) {
    const members = Object.entries(berths).filter(([, shipId]) => vesselIds.includes(shipId));
    put(`sessions/s1/fleetGroups/${groupId}`, { id: groupId, vesselIds: [...vesselIds],
      memberUids: members.map(([uid]) => uid), memberShipIds: Object.fromEntries(members) });
    for (const [uid] of members) {
      put(`sessions/s1/players/${uid}`, { ...read(`sessions/s1/players/${uid}`), fleetGroupId: groupId });
    }
  }
  const ring = EXPANDED_WOLF_TARGET_RING.filter((id) => attacked.includes(id));
  const targeting = resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, ring, () => 0);
  const roster = wolfCombatRoster(targeting);
  const attack = read(ATTACK);
  const targetSnapshot = roster.map(({ instanceId, target }) => ({ instanceId, target }));
  const emptyReceipt = (range: unknown) => ({ range, targetSnapshot, targetShifts: [], dice: [], assignments: [],
    unusedHitsByAction: [], damageByInstance: {}, destroyedInstanceIds: [],
    destructionDamageByTarget: Object.fromEntries(ring.map((target) => [target, 0])) });
  put(ATTACK, { ...attack, targetGroupId: 'fleet-1', targetGroupVesselIds: attacked,
    calculationReceipt: { ...(attack.calculationReceipt as Fields), targeting },
    combatRoster: roster,
    ...(Array.isArray(attack.rangeReceipts)
      ? { rangeReceipts: (attack.rangeReceipts as Fields[]).map(({ range }) => emptyReceipt(range)) } : {}) });
}

it('does not wait for, or accept, AEGIS weapons from the other part of a split fleet', async () => {
  // Control: in one fleet, Long Range waits for the Executive Officer's charged AEGIS weapons.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(read(ATTACK)).toMatchObject({ currentStep: 'long-range', revision: 4 });

  splitFleet();
  await expect(getWolfRangeActionChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(commitWolfRangeActionChoice.run(request({ sessionId: 's1', requestId: 'other-part-long',
    expectedTurn: 1, expectedRevision: 4, range: 'long-range', actionIds: ['aegis-missile-launchers-long'] })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(read(ATTACK).rangeDecisions).toBeUndefined();

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = read(ATTACK);
  expect(state).toMatchObject({ currentStep: 'medium-range',
    rangeDecisions: { 'long-range': { weaponActionIds: [] } } });
  expect((state.rangeDecisions as Record<string, Fields>)['long-range']!.status).not.toBe('unavailable');
  expect(JSON.stringify(state.memberResults ?? [])).not.toContain('AEGIS');
});

it('completes targeting without the AEGIS fighter bays, warheads or Command and Control of the other part', async () => {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'command-and-control', 'fighter-bay-alpha', 'fighter-bay-bravo'] } },
    shipResources: { aegis: { ore: 9, fuel: 4 } },
    fighterWingCounts: initialFighterWingCounts() });
  put(ATTACK, { ...read(ATTACK), currentStep: 'targeting' });
  berth('wc-1', 'wing-commander', 'aegis');
  splitFleet();

  await expect(getAegisFighterWingLaunch.run(request({ sessionId: 's1', wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(launchAegisFighterWing.run(request({ sessionId: 's1', requestId: 'other-part-launch',
    expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0, wingId: 'fighter-wing-alpha' }, 'wc-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(getAegisCommandAndControl.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(getAegisEnrichedWarheadChoice.run(request({ sessionId: 's1' })))
    .rejects.toMatchObject({ code: 'permission-denied' });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = read(ATTACK);
  expect(state).toMatchObject({ currentStep: 'long-range', targetingCompletion: { commandAndControl: 'unavailable' } });
  const launches = (state.fighterLaunchChoices ?? {}) as Fields;
  expect(launches['fighter-wing-alpha']).toBeUndefined();
  expect(launches['fighter-wing-bravo']).toBeUndefined();
  expect((read('sessions/s1').shipResources as Record<string, Fields>).aegis).toMatchObject({ ore: 9 });
});

it('completes targeting without the P.D.F. escort wing or Maliades of the other part', async () => {
  const session = read('sessions/s1');
  const attackId = read(ATTACK).attackId as string;
  put('sessions/s1/serverState/pdfEscortWing', { ...beginPdfEscortWingAttack(initialPdfEscortWingState(), {
    expectedRevision: 0, attackId, attackCycle: 1 }) });
  put('sessions/s1', { ...session, maliadesState: initialMaliadesState(), activeRoleIds: [...recommendedRoleIds(13)],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), 'refinery-124': { turn: 1, step: 0, revision: 9,
      results: { '5': 'Reactor powered up.', '7': 'Maintenance cycle complete.' }, charges: ['fighter-bay'], refuelled: [],
      completedAt: '2026-09-22T12:00:00.000Z' } },
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'engineer-1',
      holderUid: 'engineer-1', revision: 0 } },
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false },
      dione: { damagedSystemIds: [], destroyed: false } } });
  berth('colonel-1', 'refinery-124-pdf-colonel', 'refinery-124');
  berth('engineer-1', 'dione-engineer', 'dione');
  put(ATTACK, { ...read(ATTACK), currentStep: 'targeting',
    battleTableCraftActions: [{ craftId: 'pdf-escort-fighter-wing', kind: 'fighter-wing', ownerRoleId: 'refinery-124-pdf-colonel' },
      { craftId: 'maliades', kind: 'shuttle', ownerRoleId: 'dione-engineer' }] });
  splitFleet();

  await expect(getPdfEscortWingLaunch.run(request({ sessionId: 's1' }, 'colonel-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(getDioneMaliadesLaunch.run(request({ sessionId: 's1' }, 'engineer-1')))
    .rejects.toMatchObject({ code: 'permission-denied' });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  const state = read(ATTACK);
  expect(state).toMatchObject({ currentStep: 'long-range' });
  const launches = (state.fighterLaunchChoices ?? {}) as Fields;
  expect(launches['pdf-escort-fighter-wing']).toBeUndefined();
  expect(launches.maliades).toBeUndefined();
});

it('lets only the attacked part\'s support craft hold a range', async () => {
  const session = read('sessions/s1');
  // The Highwall is docked at the Icebreaker (attacked); the Boa at the Capybara and the
  // Gorgoneion at AEGIS are in the other part.
  put('sessions/s1', { ...session,
    activeVesselIds: [...(session.activeVesselIds as string[]), 'capybara'], expansion: 'capybara', playerCount: 19,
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
        charges: ['missile-array'], turn: 1 } } } });
  put('sessions/s1/fleetGroups/fleet-1', { ...read('sessions/s1/fleetGroups/fleet-1'),
    vesselIds: [...(read('sessions/s1').activeVesselIds as string[])] });
  berth('miner-1', 'icebreaker-miner', 'icebreaker');
  berth('recycler-1', 'capybara-recycler', 'capybara');
  berth('gorg-captain-1', 'gorgoneion-captain', 'aegis', { seatId: null, activeConsoleRoleId: null,
    replacementRoleId: 'gorgoneion-captain' });
  put(ATTACK, { ...read(ATTACK), currentStep: 'short-range', revision: 7,
    battleTableCraftActions: [
      { craftId: 'highwall', kind: 'shuttle', ownerRoleId: 'icebreaker-miner' },
      { craftId: 'boa', kind: 'shuttle', ownerRoleId: 'capybara-recycler' },
    ], rangeReceipts: [{ range: 'long-range' }, { range: 'medium-range' }] });
  splitFleet();

  for (const [sourceId, uid] of [['boa', 'recycler-1'], ['gorgoneion-missile-array', 'gorg-captain-1']] as const) {
    await expect(commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId, range: 'short-range',
      requestId: `other-part-${sourceId}`, expectedTurn: 1, expectedRevision: 7, use: false }, uid)))
      .rejects.toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
  }
  // The attacked part's Highwall still holds the range until its Miner chooses.
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(read(ATTACK)).toMatchObject({ currentStep: 'short-range', revision: 7 });
  const view = await getWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall',
    range: 'short-range' }, 'miner-1'));
  await commitWolfRangeSupportActionChoice.run(request({ sessionId: 's1', sourceId: 'highwall', range: 'short-range',
    requestId: 'pass-highwall', expectedTurn: 1, expectedRevision: view.revision, use: false }, 'miner-1'));

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  expect(read(ATTACK)).toMatchObject({ currentStep: 'boarding' });
  const supportChoices = (read(ATTACK).rangeSupportChoices as Record<string, Fields>)['short-range']!;
  expect(Object.keys(supportChoices)).toEqual(['highwall']);
});

it('does not hold boarding for a Pallas relocation from the other part', async () => {
  const session = read('sessions/s1');
  const targets = [...EXPANDED_WOLF_TARGET_RING];
  put('sessions/s1', { ...session,
    shipResources: { icebreaker: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 3 } },
    shipSurvivors: { aegis: 2500, dione: 100000, icebreaker: 40000, quellon: 30000, shepherd: 30000, 'refinery-124': 20000 },
    shipDamage: Object.fromEntries(targets.map((id) => [id, { damagedSystemIds: [], destroyed: false }])),
    shipUnrest: Object.fromEntries(targets.map((id) => [id, 0])),
    turnPhase: { turn: 1, teamPhaseEndsAt: new Date(Date.now() - 1000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 300000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    shuttleFuelled: { pallas: true },
    shuttleControl: { pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer',
      ownerUid: 'xo-1', holderUid: 'xo-1', revision: 0 } } });
  berth('ice-captain-1', 'icebreaker-captain', 'icebreaker');
  put(ATTACK, { ...read(ATTACK), currentStep: 'boarding', revision: 10,
    rangeReceipts: [{ range: 'long-range' }, { range: 'medium-range' }, { range: 'short-range' }],
    rangeDecisions: Object.fromEntries(['long-range', 'medium-range', 'short-range']
      .map((range) => [range, { status: 'committed' }])),
    boardingDefenceChoices: {} });
  splitFleet();

  const view = await getWolfBoardingDefenceChoice.run(request({ sessionId: 's1' }, 'ice-captain-1'));
  expect(view).toMatchObject({ targetShipId: 'icebreaker', choiceStatus: 'pending' });
  await commitWolfBoardingDefenceChoice.run(request({ sessionId: 's1', requestId: 'icebreaker-defence',
    expectedTurn: 1, expectedRevision: view.revision, targetShipId: 'icebreaker', securityTeams: 1 }, 'ice-captain-1'));
  expect(read(ATTACK).boardingRelocationChoices).toBeUndefined();
});

it('tells the facilitator that AEGIS is in the other part, not that it has no operator (#655)', async () => {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'command-and-control'] } } });
  put(ATTACK, { ...read(ATTACK), currentStep: 'targeting' });
  splitFleet();

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const summary = read(ATTACK).decisionSummary as Record<string, Fields>;
  expect(summary.commandAndControl).toMatchObject({ status: 'unavailable', reason: 'aegis-in-other-part' });
  expect(JSON.stringify(summary)).not.toContain('no-current-executive-officer');
});

// Risk review 2 N4: a malformed part list is not a part. It still refuses defenders
// (fail closed), but the facilitator is not told AEGIS is in another part.
it('does not name AEGIS as in another part when the attack\'s part list is malformed', async () => {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer'],
    maintenanceCycles: { aegis: { ...(session.maintenanceCycles as Fields).aegis as Fields,
      charges: ['missile-launchers', 'point-defence-lasers', 'command-and-control'] } } });
  put(ATTACK, { ...read(ATTACK), currentStep: 'targeting', targetGroupVesselIds: null });

  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));
  await advanceWolfAttackLifecycle.run(firestoreEvent({ sessionId: 's1' }));

  const summary = read(ATTACK).decisionSummary as Record<string, Fields>;
  expect(summary.commandAndControl).toMatchObject({ status: 'unavailable', reason: 'no-current-executive-officer' });
});

// #645 (craft-part-check review S2): the Fighter Ace views follow the #648 audience rule. An
// AEGIS Wing Commander and a Fighter Ace aboard Refinery 124 in the part the attack spares read
// nothing of the other part's attack: not its id, cycle revision, range or contacts.
function sparedAceAndWingCommander(ace = true): void {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    fighterWingCounts: initialFighterWingCounts(),
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false } } });
  berth('wc-1', 'wing-commander', 'aegis');
  if (ace) {
    berth('ace-1', 'admiral', 'refinery-124', { seatId: null, activeConsoleRoleId: null,
      replacementRoleId: 'pdf-fighter-ace', replacementStatus: null });
  }
  splitFleet();
}

it('shows a Fighter Ace aboard Refinery 124 in the spared part none of the other part\'s attack (#645)', async () => {
  sparedAceAndWingCommander();
  await expect(getPdfFighterAceCombatView.run(request({ sessionId: 's1' }, 'ace-1'))).resolves.toEqual({
    type: 'pdf-fighter-ace-combat-view', sessionId: 's1', status: 'waiting',
    attackId: null, turn: 1, revision: 0, range: null, actionUsed: false, targets: [], fighterSources: [] });
});

it('refuses the Fighter Ace permission view to a Wing Commander whose AEGIS the attack spares (#645)', async () => {
  // With no current Ace beside them, the view never reached a check that knows the attack's part.
  sparedAceAndWingCommander(false);
  await expect(getPdfFighterAcePermissionView.run(request({ sessionId: 's1', sourceId: 'fighter-wing-alpha' }, 'wc-1')))
    .rejects.toMatchObject({ code: 'permission-denied',
      message: 'Only ships in the attacked part of the fleet can defend this attack.' });
});

it('shows the AEGIS fighter range view only to the part the attack targets (#645)', async () => {
  // The same Wing Commander and Medium Range, split twice: first with AEGIS in the attacked part
  // (control), then in the part the attack spares.
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    fighterWingCounts: initialFighterWingCounts() });
  berth('wc-1', 'wing-commander', 'aegis');
  put(ATTACK, { ...read(ATTACK), currentStep: 'medium-range', rangeReceipts: [{ range: 'long-range' }] });
  const ask = () => getWolfFighterRangeActionChoice.run(request({ sessionId: 's1', range: 'medium-range',
    sourceId: 'fighter-wing-alpha' }, 'wc-1'));

  splitFleet(['aegis', ...ATTACKED_SHIPS]);
  await expect(ask()).resolves.toMatchObject({ sessionId: 's1', turn: 1, revision: 4 });

  splitFleet();
  const saved = structuredClone([...testState.documents]);
  await expect(ask()).rejects.toMatchObject({ code: 'permission-denied',
    message: 'Only ships in the attacked part of the fleet can defend this attack.' });
  expect([...testState.documents]).toEqual(saved);
});

// #645 (risk review M1): an attack declared on AEGIS's part, with Fighter Wing Alpha launched. The
// Wing Commander's Fighter Ace permission view is decided from their own part only: whether
// Refinery 124 is there, and whether a Fighter Ace is ready aboard it. Nothing about the other
// part's players, or whether they are connected, reaches the reason.
function attackedWingCommanderWithAlphaLaunched(): void {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, activeRoleIds: ['executive-officer', 'wing-commander'],
    fighterWingCounts: initialFighterWingCounts(),
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false } } });
  berth('wc-1', 'wing-commander', 'aegis');
  const attack = read(ATTACK);
  put(ATTACK, { ...attack, currentStep: 'medium-range', rangeReceipts: [{ range: 'long-range' }],
    aegisFighterWingState: { type: 'aegis-fighter-wing-combat-state', attackId: attack.attackId, cycle: 1, revision: 1,
      wings: { 'fighter-wing-alpha': { fighters: 4, launched: true, mediumResolved: false, shortResolved: false, losses: 0 },
        'fighter-wing-bravo': { fighters: 4, launched: false, mediumResolved: false, shortResolved: false, losses: 0 } } },
    fighterLaunchChoices: { 'fighter-wing-alpha': { type: 'wolf-fighter-launch-choice', status: 'launched',
      sourceId: 'fighter-wing-alpha', attackId: attack.attackId, turn: 1, revision: 4, actorUid: 'wc-1',
      actorRoleId: 'wing-commander', requestId: 'alpha-launch' } } });
}

async function wingCommanderAceReasonsAsTheOtherPartsAceComesAndGoes(): Promise<string[]> {
  const view = async () => {
    const result = await getPdfFighterAcePermissionView.run(request({ sessionId: 's1',
      sourceId: 'fighter-wing-alpha' }, 'wc-1')) as Fields;
    return `${result.status} / ${result.reason}`;
  };
  const ace = () => read('sessions/s1/players/ace-1');
  const reasons = [await view()];
  put('sessions/s1/players/ace-1', { ...ace(), connected: false });
  reasons.push(await view());
  put('sessions/s1/players/ace-1', { ...ace(), connected: true });
  reasons.push(await view());
  testState.documents.delete('sessions/s1/players/ace-1');
  reasons.push(await view());
  return reasons;
}

it('tells the Wing Commander only that Refinery 124 is in the other part, whatever its Fighter Ace is doing (#645)', async () => {
  attackedWingCommanderWithAlphaLaunched();
  berth('ace-1', 'admiral', 'refinery-124', { seatId: null, activeConsoleRoleId: null,
    replacementRoleId: 'pdf-fighter-ace', replacementStatus: null });
  splitFleet(['aegis', ...ATTACKED_SHIPS]);
  expect(await wingCommanderAceReasonsAsTheOtherPartsAceComesAndGoes())
    .toEqual(Array(4).fill('waiting / refinery-124-in-other-part'));
});

it('tells the Wing Commander only that no Fighter Ace is ready aboard their part\'s Refinery 124, whatever the other part\'s Ace is doing (#645)', async () => {
  attackedWingCommanderWithAlphaLaunched();
  berth('ace-1', 'admiral', 'dione', { seatId: null, activeConsoleRoleId: null,
    replacementRoleId: 'pdf-fighter-ace', replacementStatus: null });
  splitFleet(['aegis', 'refinery-124', ...ATTACKED_SHIPS]);
  expect(await wingCommanderAceReasonsAsTheOtherPartsAceComesAndGoes())
    .toEqual(Array(4).fill('waiting / current-ace-unavailable'));
});

// #645 (risk review S1): the P.D.F. Colonel's and Dione Engineer's escort range view follows the
// #648 audience rule, as every other defender view does. An escort owner whose host ship the attack
// spares reads nothing of the other part's attack: not its id, revision, range or contacts.
function escortOwnersAtMediumRange(): void {
  const session = read('sessions/s1');
  const attackId = read(ATTACK).attackId as string;
  put('sessions/s1/serverState/pdfEscortWing', { ...beginPdfEscortWingAttack(initialPdfEscortWingState(), {
    expectedRevision: 0, attackId, attackCycle: 1 }) });
  put('sessions/s1', { ...session, maliadesState: initialMaliadesState(), activeRoleIds: [...recommendedRoleIds(13)],
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'engineer-1',
      holderUid: 'engineer-1', revision: 0 } },
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false },
      dione: { damagedSystemIds: [], destroyed: false } } });
  berth('colonel-1', 'refinery-124-pdf-colonel', 'refinery-124');
  berth('engineer-1', 'dione-engineer', 'dione');
  put(ATTACK, { ...read(ATTACK), currentStep: 'medium-range', rangeReceipts: [{ range: 'long-range' }] });
}
const escortView = (sourceId: string, uid: string) => getWolfEscortRangeActionChoice.run(request({ sessionId: 's1',
  sourceId, range: 'medium-range' }, uid));

it('shows the escort range view only to escort owners whose ship the attack targets (#645)', async () => {
  const session = read('sessions/s1');
  const attackId = read(ATTACK).attackId as string;
  put('sessions/s1/serverState/pdfEscortWing', { ...beginPdfEscortWingAttack(initialPdfEscortWingState(), {
    expectedRevision: 0, attackId, attackCycle: 1 }) });
  put('sessions/s1', { ...session, maliadesState: initialMaliadesState(), activeRoleIds: [...recommendedRoleIds(13)],
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'engineer-1',
      holderUid: 'engineer-1', revision: 0 } },
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false },
      dione: { damagedSystemIds: [], destroyed: false } } });
  berth('colonel-1', 'refinery-124-pdf-colonel', 'refinery-124');
  berth('engineer-1', 'dione-engineer', 'dione');
  put(ATTACK, { ...read(ATTACK), currentStep: 'medium-range', rangeReceipts: [{ range: 'long-range' }] });
  const ask = (sourceId: string, uid: string) => getWolfEscortRangeActionChoice.run(request({ sessionId: 's1', sourceId,
    range: 'medium-range' }, uid));
  const commit = (sourceId: string, uid: string) => commitWolfEscortRangeActionChoice.run(request({ sessionId: 's1',
    sourceId, range: 'medium-range', requestId: `spared-${sourceId}`, expectedTurn: 1, expectedRevision: 4,
    actions: [] }, uid));

  // Control: both escort hosts in the attacked part read the attack.
  splitFleet(['refinery-124', 'dione', ...ATTACKED_SHIPS]);
  await expect(ask('pdf-escort-fighter-wing', 'colonel-1')).resolves.toMatchObject({ sessionId: 's1', attackId, revision: 4 });
  await expect(ask('maliades', 'engineer-1')).resolves.toMatchObject({ sessionId: 's1', attackId, revision: 4 });

  // Both escort hosts in the part the attack spares: refused, with nothing written.
  splitFleet();
  const saved = structuredClone([...testState.documents]);
  const spared = { code: 'permission-denied', message: 'Only ships in the attacked part of the fleet can defend this attack.' };
  await expect(ask('pdf-escort-fighter-wing', 'colonel-1')).rejects.toMatchObject(spared);
  await expect(ask('maliades', 'engineer-1')).rejects.toMatchObject(spared);
  await expect(commit('pdf-escort-fighter-wing', 'colonel-1')).rejects.toMatchObject(spared);
  await expect(commit('maliades', 'engineer-1')).rejects.toMatchObject(spared);
  expect([...testState.documents]).toEqual(saved);
});

// #645 (risk review S2, probe P5): AEGIS and Refinery 124 may fall in different parts. The Ace's
// combat view follows Refinery 124 and the Wing Commander's permission view follows AEGIS, each
// from its own ship, for every production-shaped combination.
function aceAndWingCommanderSplit(attackedShips: readonly string[], aceShipId = 'refinery-124'): void {
  attackedWingCommanderWithAlphaLaunched();
  berth('ace-1', 'admiral', aceShipId, { seatId: null, activeConsoleRoleId: null,
    replacementRoleId: 'pdf-fighter-ace', replacementStatus: null });
  splitFleet(attackedShips);
}
const aceCombatView = () => getPdfFighterAceCombatView.run(request({ sessionId: 's1' }, 'ace-1')) as Promise<Fields>;
const wingCommanderAceView = () => getPdfFighterAcePermissionView.run(request({ sessionId: 's1',
  sourceId: 'fighter-wing-alpha' }, 'wc-1')) as Promise<Fields>;
const SPARED_DEFENDER = { code: 'permission-denied', message: 'Only ships in the attacked part of the fleet can defend this attack.' };

it('shows the Fighter Ace the attack on Refinery 124\'s part, and refuses the Wing Commander whose AEGIS it spares (#645)', async () => {
  aceAndWingCommanderSplit(['refinery-124', ...ATTACKED_SHIPS]);
  const combat = await aceCombatView();
  expect(combat).toMatchObject({ attackId: read(ATTACK).attackId, revision: 4, range: 'medium' });
  expect((combat.targets as unknown[]).length).toBeGreaterThan(0);
  await expect(wingCommanderAceView()).rejects.toMatchObject(SPARED_DEFENDER);
});

it('shows the Fighter Ace aboard a spared Refinery 124 no attack, and tells AEGIS\'s Wing Commander Refinery 124 is in the other part (#645)', async () => {
  aceAndWingCommanderSplit(['aegis', ...ATTACKED_SHIPS]);
  await expect(aceCombatView()).resolves.toMatchObject({ attackId: null, revision: 0, range: null, targets: [] });
  await expect(wingCommanderAceView()).resolves.toMatchObject({ attackId: read(ATTACK).attackId, status: 'waiting',
    reason: 'refinery-124-in-other-part', availableFighterIndexes: [] });
});

it('lets the Wing Commander authorize the Fighter Ace when the attack targets AEGIS and Refinery 124 together (#645)', async () => {
  aceAndWingCommanderSplit(['aegis', 'refinery-124', ...ATTACKED_SHIPS]);
  const combat = await aceCombatView();
  expect(combat).toMatchObject({ attackId: read(ATTACK).attackId, revision: 4, range: 'medium' });
  expect((combat.targets as unknown[]).length).toBeGreaterThan(0);
  await expect(wingCommanderAceView()).resolves.toMatchObject({ status: 'ready', reason: null,
    availableFighterIndexes: [0, 1, 2, 3] });
});

it('shows neither the Fighter Ace nor the Wing Commander an attack that spares AEGIS and Refinery 124 (#645)', async () => {
  aceAndWingCommanderSplit([...ATTACKED_SHIPS]);
  await expect(aceCombatView()).resolves.toMatchObject({ attackId: null, revision: 0, range: null, targets: [] });
  await expect(wingCommanderAceView()).rejects.toMatchObject(SPARED_DEFENDER);
});

it('tells the Wing Commander no Fighter Ace is ready while the Ace in their own part is away from Refinery 124 (#645)', async () => {
  // Probe P2's state after a scout taxi: the Ace is in the Wing Commander's part, aboard another ship.
  aceAndWingCommanderSplit(['aegis', 'refinery-124', ...ATTACKED_SHIPS], 'shepherd');
  await expect(wingCommanderAceView()).resolves.toMatchObject({ status: 'waiting', reason: 'current-ace-unavailable',
    availableFighterIndexes: [] });
});

// #645 (parity mismatch 2): the Fighter Bay is worked at Refinery 124's table. Like the PDF pass,
// the launch and its view admit the P.D.F. Colonel only while aboard Refinery 124 in its part of the fleet.
const PDF_COLONEL = 'refinery-124-pdf-colonel';
const AWAY_FROM_HOST = { code: 'permission-denied', message: 'The fighter launch owner must be aboard the current host ship.' };

function pdfColonelAtTargeting(colonelShipId: string): void {
  const session = read('sessions/s1');
  const attackId = read(ATTACK).attackId as string;
  put('sessions/s1/serverState/pdfEscortWing', { ...beginPdfEscortWingAttack(initialPdfEscortWingState(), {
    expectedRevision: 0, attackId, attackCycle: 1 }) });
  put('sessions/s1', { ...session, activeRoleIds: [...recommendedRoleIds(13)],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), 'refinery-124': { turn: 1, step: 0, revision: 9,
      results: { '5': 'Reactor powered up.', '7': 'Maintenance cycle complete.' }, charges: ['fighter-bay'], refuelled: [],
      completedAt: '2026-09-22T12:00:00.000Z' } },
    shipDamage: { ...(session.shipDamage as Fields), 'refinery-124': { damagedSystemIds: [], destroyed: false } } });
  berth('colonel-1', PDF_COLONEL, colonelShipId);
  put(ATTACK, { ...read(ATTACK), currentStep: 'targeting',
    battleTableCraftActions: [{ craftId: 'pdf-escort-fighter-wing', kind: 'fighter-wing', ownerRoleId: PDF_COLONEL }] });
}

const pdfLaunchView = (uid = 'colonel-1') => getPdfEscortWingLaunch.run(request({ sessionId: 's1' }, uid));
const pdfLaunch = (requestId: string, uid = 'colonel-1') => launchPdfEscortWing.run(request({ sessionId: 's1',
  requestId, expectedTurn: 1, expectedRevision: 4, expectedWingRevision: 0 }, uid));

it.each([
  ['taxied off to the Dione in one fleet', () => pdfColonelAtTargeting('dione')],
  ['in a part holding the Dione while the attacked part holds Refinery 124', () => {
    pdfColonelAtTargeting('dione');
    splitFleet(['refinery-124', ...ATTACKED_SHIPS]);
  }],
] as const)('refuses the P.D.F. Escort Wing launch and its view to a Colonel %s (#645)', async (_label, arrange) => {
  arrange();
  const saved = structuredClone([...testState.documents]);
  await expect(pdfLaunchView()).rejects.toMatchObject(AWAY_FROM_HOST);
  await expect(pdfLaunch('away-pdf-launch')).rejects.toMatchObject(AWAY_FROM_HOST);
  // A retry of the same request id is refused the same way, and nothing is written either time.
  await expect(pdfLaunch('away-pdf-launch')).rejects.toMatchObject(AWAY_FROM_HOST);
  expect([...testState.documents]).toEqual(saved);
});

it('still launches the P.D.F. Escort Wing for a Colonel aboard Refinery 124 in the attacked part (#645)', async () => {
  pdfColonelAtTargeting('refinery-124');
  splitFleet(['refinery-124', ...ATTACKED_SHIPS]);
  await expect(pdfLaunchView()).resolves.toMatchObject({ revision: 4, wingRevision: 0, eligible: true });
  await expect(pdfLaunch('aboard-pdf-launch')).resolves.toMatchObject({ status: 'committed', launched: true, revision: 5 });
  expect(read(ATTACK)).toMatchObject({ launchedCraftIds: ['pdf-escort-fighter-wing'] });
});

it('still answers a Fighter Ace aboard Refinery 124 with the P.D.F. Colonel console refusal (#645)', async () => {
  pdfColonelAtTargeting('refinery-124');
  berth('ace-1', 'admiral', 'refinery-124', { seatId: null, activeConsoleRoleId: null,
    replacementRoleId: 'pdf-fighter-ace', replacementStatus: null });
  const saved = structuredClone([...testState.documents]);
  const consoleRefusal = { code: 'permission-denied', message: 'The active P.D.F. Colonel console is required.' };
  await expect(pdfLaunchView('ace-1')).rejects.toMatchObject(consoleRefusal);
  await expect(pdfLaunch('ace-pdf-launch', 'ace-1')).rejects.toMatchObject(consoleRefusal);
  expect([...testState.documents]).toEqual(saved);
});

// #645 (re-check R-S2, probe R1-P1b): Refinery 124 and Dione may fall in different parts. Each escort
// owner follows their own host ship, so a check keyed on the wrong ship would leak to one owner and
// hide the attack from the other.
it('shows the escort range view to the Colonel of an attacked Refinery 124, not the Engineer of a spared Dione (#645)', async () => {
  escortOwnersAtMediumRange();
  splitFleet(['refinery-124', ...ATTACKED_SHIPS]);
  const saved = structuredClone([...testState.documents]);
  await expect(escortView('pdf-escort-fighter-wing', 'colonel-1')).resolves.toMatchObject({ sessionId: 's1',
    attackId: read(ATTACK).attackId, revision: 4 });
  await expect(escortView('maliades', 'engineer-1')).rejects.toMatchObject(SPARED_DEFENDER);
  expect([...testState.documents]).toEqual(saved);
});

it('shows the escort range view to the Engineer of an attacked Dione, not the Colonel of a spared Refinery 124 (#645)', async () => {
  escortOwnersAtMediumRange();
  splitFleet(['dione', ...ATTACKED_SHIPS]);
  const saved = structuredClone([...testState.documents]);
  await expect(escortView('maliades', 'engineer-1')).resolves.toMatchObject({ sessionId: 's1',
    attackId: read(ATTACK).attackId, revision: 4 });
  await expect(escortView('pdf-escort-fighter-wing', 'colonel-1')).rejects.toMatchObject(SPARED_DEFENDER);
  expect([...testState.documents]).toEqual(saved);
});

// #645 (round 2, the same gap): Maliades launches from the Dione's 10♦ bay, at the Dione's table. Like the
// Maliades pass, the launch and its view admit the Dione Engineer only while aboard the Dione in its part.
function dioneEngineerAtTargeting(engineerShipId: string): void {
  const session = read('sessions/s1');
  put('sessions/s1', { ...session, maliadesState: initialMaliadesState(), activeRoleIds: [...recommendedRoleIds(13)],
    maintenanceCycles: { ...(session.maintenanceCycles as Fields), dione: { turn: 1, step: 7, revision: 4,
      results: { '5': 'Reactor powered up.' }, charges: ['fighter-bay'], refuelled: [] } },
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'engineer-1',
      holderUid: 'engineer-1', revision: 0 } },
    shipDamage: { ...(session.shipDamage as Fields), dione: { damagedSystemIds: [], destroyed: false } } });
  berth('engineer-1', 'dione-engineer', engineerShipId);
  put(ATTACK, { ...read(ATTACK), currentStep: 'targeting',
    battleTableCraftActions: [{ craftId: 'maliades', kind: 'shuttle', ownerRoleId: 'dione-engineer' }] });
}

const maliadesLaunchView = (uid = 'engineer-1') => getDioneMaliadesLaunch.run(request({ sessionId: 's1' }, uid));
const maliadesLaunch = (requestId: string, uid = 'engineer-1') => launchDioneMaliades.run(request({ sessionId: 's1',
  requestId, expectedTurn: 1, expectedRevision: 4 }, uid));

it.each([
  ['taxied off to Refinery 124 in one fleet', () => dioneEngineerAtTargeting('refinery-124')],
  ['in a part holding Refinery 124 while the attacked part holds the Dione', () => {
    dioneEngineerAtTargeting('refinery-124');
    splitFleet(['dione', ...ATTACKED_SHIPS]);
  }],
] as const)('refuses the Maliades launch and its view to a Dione Engineer %s (#645)', async (_label, arrange) => {
  arrange();
  const saved = structuredClone([...testState.documents]);
  await expect(maliadesLaunchView()).rejects.toMatchObject(AWAY_FROM_HOST);
  await expect(maliadesLaunch('away-maliades-launch')).rejects.toMatchObject(AWAY_FROM_HOST);
  // A retry of the same request id is refused the same way, and nothing is written either time.
  await expect(maliadesLaunch('away-maliades-launch')).rejects.toMatchObject(AWAY_FROM_HOST);
  expect([...testState.documents]).toEqual(saved);
});

it('still launches Maliades for a Dione Engineer aboard the Dione in the attacked part (#645)', async () => {
  dioneEngineerAtTargeting('dione');
  splitFleet(['dione', ...ATTACKED_SHIPS]);
  await expect(maliadesLaunchView()).resolves.toMatchObject({ revision: 4, eligible: true });
  await expect(maliadesLaunch('aboard-maliades-launch')).resolves.toMatchObject({ status: 'committed', launched: true,
    revision: 5 });
  expect(read(ATTACK)).toMatchObject({ launchedCraftIds: ['maliades'] });
});

it('still answers a caller off the Dione Engineer console with the console refusal, even away from the Dione (#645)', async () => {
  dioneEngineerAtTargeting('dione');
  berth('other-1', 'refinery-124-engineer', 'refinery-124');
  const saved = structuredClone([...testState.documents]);
  const consoleRefusal = { code: 'permission-denied', message: 'The active Dione Engineer console is required.' };
  await expect(maliadesLaunchView('other-1')).rejects.toMatchObject(consoleRefusal);
  await expect(maliadesLaunch('off-console-maliades-launch', 'other-1')).rejects.toMatchObject(consoleRefusal);
  expect([...testState.documents]).toEqual(saved);
});

// #645 (risk review S2): the member session shows a reader only their own part's mutiny and closures.
// An owner in the other part hears the berth refusal from both views, never whether the host is in mutiny.
it.each([
  ['P.D.F. Colonel', 'refinery-124', () => {
    pdfColonelAtTargeting('dione');
    splitFleet(['refinery-124', ...ATTACKED_SHIPS]);
  }, () => pdfLaunchView(), () => pdfLaunch('mutiny-away-pdf')],
  ['Dione Engineer', 'dione', () => {
    dioneEngineerAtTargeting('refinery-124');
    splitFleet(['dione', ...ATTACKED_SHIPS]);
  }, () => maliadesLaunchView(), () => maliadesLaunch('mutiny-away-maliades')],
] as const)('tells a %s in the other part only that they are away, not that their host is in mutiny (#645)',
  async (_owner, hostId, arrange, view, launch) => {
    arrange();
    put('sessions/s1', { ...read('sessions/s1'), shipUnrest: { [hostId]: 8 } });
    await expect(launch()).rejects.toMatchObject(AWAY_FROM_HOST);
    await expect(view()).rejects.toMatchObject(AWAY_FROM_HOST);
  });

// #645 (risk review S1, N3): coverage the launches lacked. Each test pins one check the head already makes.
const PENDING_RE_ROLE = { code: 'failed-precondition', message: 'A facilitator must assign your new role before you can take another ship action.' };

/** Move one member into another part, berthed on the given ship, as a scout taxi stores it. */
function taxiMember(uid: string, groupId: string, shipId: string): void {
  for (const path of [...testState.documents.keys()].filter((key) => key.startsWith('sessions/s1/fleetGroups/'))) {
    const group = read(path);
    const memberShipIds = Object.fromEntries(Object.entries((group.memberShipIds ?? {}) as Fields)
      .filter(([member]) => member !== uid));
    const memberUids = (group.memberUids as string[]).filter((member) => member !== uid);
    put(path, path.endsWith(`/${groupId}`)
      ? { ...group, memberUids: [...memberUids, uid], memberShipIds: { ...memberShipIds, [uid]: shipId } }
      : { ...group, memberUids, memberShipIds });
  }
  put(`sessions/s1/players/${uid}`, { ...read(`sessions/s1/players/${uid}`), fleetGroupId: groupId });
}

it.each([
  ['P.D.F. Escort Wing', 'colonel-1', 'dione', () => {
    pdfColonelAtTargeting('refinery-124');
    splitFleet(['refinery-124', ...ATTACKED_SHIPS]);
  }, () => pdfLaunch('replay-after-taxi-pdf')],
  ['Maliades', 'engineer-1', 'refinery-124', () => {
    dioneEngineerAtTargeting('dione');
    splitFleet(['dione', ...ATTACKED_SHIPS]);
  }, () => maliadesLaunch('replay-after-taxi-maliades')],
] as const)('does not replay a committed %s launch to its owner once taxied to the other part (#645)',
  async (_craft, uid, awayShipId, arrange, launch) => {
    arrange();
    await expect(launch()).resolves.toMatchObject({ status: 'committed', launched: true });
    taxiMember(uid, 'fleet-2', awayShipId);
    const saved = structuredClone([...testState.documents]);
    await expect(launch()).rejects.toMatchObject(AWAY_FROM_HOST);
    expect([...testState.documents]).toEqual(saved);
  });

it.each([
  ['P.D.F. Escort Wing', () => pdfColonelAtTargeting('refinery-124'), () => pdfLaunchView(),
    () => pdfLaunch('spared-host-pdf')],
  ['Maliades', () => dioneEngineerAtTargeting('dione'), () => maliadesLaunchView(),
    () => maliadesLaunch('spared-host-maliades')],
] as const)('refuses the %s launch and its view to an owner aboard a host the attack spares (#648, #645)',
  async (_craft, arrange, view, launch) => {
    arrange();
    splitFleet();
    const saved = structuredClone([...testState.documents]);
    await expect(view()).rejects.toMatchObject(SPARED_DEFENDER);
    await expect(launch()).rejects.toMatchObject(SPARED_DEFENDER);
    expect([...testState.documents]).toEqual(saved);
  });

it.each([
  ['aboard their host', 'refinery-124', 'dione'],
  ['away from their host', 'dione', 'refinery-124'],
] as const)('refuses both launches to an owner awaiting a re-role, %s, with the re-role refusal (#645)',
  async (_label, colonelShipId, engineerShipId) => {
    pdfColonelAtTargeting(colonelShipId);
    put('sessions/s1/players/colonel-1', { ...read('sessions/s1/players/colonel-1'), replacementStatus: 'awaiting-re-role' });
    const savedPdf = structuredClone([...testState.documents]);
    await expect(pdfLaunch('re-role-pdf')).rejects.toMatchObject(PENDING_RE_ROLE);
    expect([...testState.documents]).toEqual(savedPdf);
    dioneEngineerAtTargeting(engineerShipId);
    put('sessions/s1/players/engineer-1', { ...read('sessions/s1/players/engineer-1'), replacementStatus: 'awaiting-re-role' });
    const savedMaliades = structuredClone([...testState.documents]);
    await expect(maliadesLaunch('re-role-maliades')).rejects.toMatchObject(PENDING_RE_ROLE);
    expect([...testState.documents]).toEqual(savedMaliades);
  });

it('still answers a Fighter Ace away from Refinery 124 with the P.D.F. Colonel console refusal (#645)', async () => {
  pdfColonelAtTargeting('refinery-124');
  berth('ace-1', 'admiral', 'dione', { seatId: null, activeConsoleRoleId: null,
    replacementRoleId: 'pdf-fighter-ace', replacementStatus: null });
  const saved = structuredClone([...testState.documents]);
  const consoleRefusal = { code: 'permission-denied', message: 'The active P.D.F. Colonel console is required.' };
  await expect(pdfLaunchView('ace-1')).rejects.toMatchObject(consoleRefusal);
  await expect(pdfLaunch('ace-away-pdf-launch', 'ace-1')).rejects.toMatchObject(consoleRefusal);
  expect([...testState.documents]).toEqual(saved);
});
