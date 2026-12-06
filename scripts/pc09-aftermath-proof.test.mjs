import assert from 'node:assert/strict';
import test from 'node:test';
import { attackDiceMisses, finalizationAudienceThreatCounts, fighterCapacitySlotsAvailable, fighterBuildCapacityBlocker,
  normalizeFinalizationReceipt, onlyDicePreconditionsMissing, ordinaryBranchBlockers } from './pc09-aftermath-proof.mjs';

test('authenticated finalization comparison equates omitted and empty optional result collections', () => {
  const legacy = {
    boarding: undefined,
    returningInstanceIds: undefined,
    ranges: [{ rolls: undefined, targetShifts: undefined, unusedHitsByAction: undefined,
      assignments: [{ targetInstanceIds: undefined }] }],
    survivingWolfShips: [],
  };
  const persisted = {
    boarding: [],
    returningInstanceIds: [],
    ranges: [{ rolls: [], targetShifts: [], unusedHitsByAction: [],
      assignments: [{ targetInstanceIds: [] }] }],
    survivingWolfShips: [],
  };
  assert.deepEqual(normalizeFinalizationReceipt(persisted), normalizeFinalizationReceipt(legacy));
});

test('receipt comparison preserves empty survivor lists as meaningful authority', () => {
  assert.notDeepEqual(
    normalizeFinalizationReceipt({ survivingWolfShips: [] }),
    normalizeFinalizationReceipt({}),
  );
});

test('audience count comparison treats an omitted optional return list as zero', () => {
  assert.deepEqual(finalizationAudienceThreatCounts({
    survivingWolfShips: [{ instanceId: 'wolf-1', shipId: 'wolf-cruiser', target: 'aegis' }],
  }), { remainingThreatCount: 1, returningThreatCount: 0 });
  assert.deepEqual(finalizationAudienceThreatCounts({
    survivingWolfShips: [], returningInstanceIds: ['wolf-1'],
  }), { remainingThreatCount: 0, returningThreatCount: 1 });
});

test('fighter-build preflight counts legal open wing slots before advancing the Team', () => {
  assert.equal(fighterCapacitySlotsAvailable({ alpha: { count: 3 }, bravo: { count: 2 } }, 3), 1);
  assert.equal(fighterCapacitySlotsAvailable({ alpha: { count: 3 }, bravo: { count: 3 } }, 3), 0);
});

test('too few open fighter slots is an attack-dice precondition miss that names what it found', () => {
  assert.deepEqual(fighterBuildCapacityBlocker({ availableSlots: 1, requiredSlots: 2 }), {
    branch: 'fighter-build', reason: 'needs 2 authentic open capacity slots before advancing; found 1',
    precondition: 'attack-dice',
  });
  assert.equal(fighterBuildCapacityBlocker({ availableSlots: 2, requiredSlots: 2 }), null);
  assert.equal(fighterBuildCapacityBlocker({ availableSlots: 0, requiredSlots: 1 }).reason,
    'needs 1 authentic open capacity slot before advancing; found 0');
});

test('a blocked aftermath is a dice miss only when every blocker is an attack-dice precondition', () => {
  const blocked = (blockers) => Object.assign(new Error('blocked'), { code: 'PC09_ORDINARY_BRANCH_MISSING', blockers });
  const dice = fighterBuildCapacityBlocker({ availableSlots: 0, requiredSlots: 2 });
  assert.equal(onlyDicePreconditionsMissing(blocked([dice])), true);
  assert.equal(onlyDicePreconditionsMissing(blocked([dice,
    { branch: 'fighter-build', reason: 'a connected current Wing Commander is required' }])), false);
  assert.equal(onlyDicePreconditionsMissing(blocked([])), false);
  assert.equal(onlyDicePreconditionsMissing(Object.assign(new Error('other'), { blockers: [dice] })), false);
  assert.equal(onlyDicePreconditionsMissing(undefined), false);
});

// Rows as the server's fleet damage receipt records them.
const row = (target, amount, { casualties = 0, destroyed = false, survivorsLost = 0 } = {}) => ({
  target, amount, state: { destroyed },
  draws: Array.from({ length: Math.max(1, casualties) }, (_, index) => ({ casualty: index < casualties })),
  populationBefore: 10, population: 10 - survivorsLost,
});

test('attack dice that leave every branch an outcome miss none of them', () => {
  const rows = [row('aegis', 4, { casualties: 1, survivorsLost: 1 }), row('dione', 3, { casualties: 1 })];
  const sessionBefore = { shipDamage: { aegis: { destroyed: false, damagedSystemIds: ['construction-bay'] } } };
  assert.deepEqual(attackDiceMisses({ rows, sessionBefore, damageTotal: 7 }), []);
});

test('attack dice that leave no qualifying outcome name each branch they starve, and nothing else', () => {
  const rows = [row('aegis', 2, { casualties: 1 }), row('dione', 5, { destroyed: true, casualties: 2, survivorsLost: 3 })];
  const sessionBefore = { shipDamage: { aegis: { destroyed: false, damagedSystemIds: [] },
    dione: { destroyed: true, damagedSystemIds: ['reactor'] } } };
  // Dione's destroyed crew still changed a survivor count, so Press has its outcome.
  assert.deepEqual(attackDiceMisses({ rows, sessionBefore, damageTotal: 7 }),
    ['doctor', 'macaw-scrap', 'boa-scrap', 'macaw-repair']);
  assert.deepEqual(attackDiceMisses({ rows: [], sessionBefore: {}, damageTotal: 0 }),
    ['doctor', 'warrior-salvage', 'macaw-scrap', 'boa-scrap', 'macaw-repair', 'press-publication']);
});

test('one ship with three damage is a Macaw Scrap outcome but not a second, distinct Boa one', () => {
  const rows = [row('aegis', 3, { casualties: 1, survivorsLost: 1 }), row('dione', 1, { casualties: 1 })];
  const sessionBefore = { shipDamage: { aegis: { destroyed: false, damagedSystemIds: ['reactor'] } } };
  assert.deepEqual(attackDiceMisses({ rows, sessionBefore, damageTotal: 4 }), ['boa-scrap']);
});

// #530 review F1: how the proof decides between a dice miss and a failure. A blocker is an
// attack-dice miss only when the attack's own receipt lacks that branch's outcome; docking,
// windows, stores and actors stay failures, so a retry can never hide them.
const NOW = Date.parse('2026-12-05T20:00:00Z');
const ALL_BRANCHES = ['doctor', 'warrior-salvage', 'macaw-scrap', 'boa-scrap', 'macaw-repair',
  'press-publication', 'member-audience', 'fighter-build'];
const actor = (roleId) => ({ roleId, localId: `${roleId}-uid` });
function facts({ rows, damage, dockings, requested = ALL_BRANCHES, actors = {}, windowEndsAt, scrap = 2,
  fighterSlots = { availableSlots: 2, requiredSlots: 2 }, nextTeamTransition = true, damageTotal = 7 } = {}) {
  return {
    requested, damageTotal, now: NOW, nextTeamTransition, fighterSlots,
    rows: rows ?? [row('aegis', 4, { casualties: 1, survivorsLost: 1 }), row('dione', 3, { casualties: 1 })],
    sessionBefore: {
      currentTurn: 2, activeVesselIds: ['aegis', 'dione', 'quellon'],
      shipDamage: damage ?? { aegis: { destroyed: false, damagedSystemIds: ['construction-bay'] },
        dione: { destroyed: false, damagedSystemIds: ['reactor'] } },
      shipResources: { aegis: { food: 5, water: 5 }, dione: { food: 5, water: 5 }, quellon: { food: 5, water: 5 },
        capybara: { scrap } },
      smallShipStates: { warrior: { hostShipId: 'aegis', cycle: { turn: 2, charges: ['salvage-drones'] }, unrest: 0 } },
      shuttleDockings: dockings ?? [{ shuttleId: 'macaw', shipId: 'aegis' }, { shuttleId: 'boa', shipId: 'dione' }],
      turnPhase: { airspace: { state: 'lifted' }, openAirspaceEndsAt: windowEndsAt ?? new Date(NOW + 60_000).toISOString() },
    },
    actorAllocations: { doctor: actor('doctor'), warrior: actor('warrior-captain'), macaw: actor('capybara-captain'),
      boa: actor('capybara-recycler'), press: actor('press-officer'), wingCommander: actor('wing-commander'), ...actors },
  };
}
const blocked = (blockers) => Object.assign(new Error('blocked'), { code: 'PC09_ORDINARY_BRANCH_MISSING', blockers });
const tags = (blockers) => blockers.map(({ branch, precondition }) => [branch, precondition ?? 'failure']);

test('an attack that gives every branch its outcome, with every actor and window ready, blocks nothing', () => {
  const { blockers, selectedDoctorShips, scrapTargets, repairHostShipId } = ordinaryBranchBlockers(facts());
  assert.deepEqual(blockers, []);
  assert.deepEqual(selectedDoctorShips, ['aegis', 'dione']);
  assert.deepEqual(scrapTargets, { macaw: 'aegis', boa: 'dione' });
  assert.equal(repairHostShipId, 'aegis');
});

test('the 0.5.97 aftermath r1 shape: a Macaw routed away from the only Scrap ship is a failure, the fighter slots a miss', () => {
  // Quellon took the only 3+ damage, but the runner docked the Macaw at the AEGIS for its repair.
  const { blockers } = ordinaryBranchBlockers(facts({ requested: ['macaw-scrap', 'fighter-build'],
    rows: [row('aegis', 1, { casualties: 1 }), row('quellon', 5, { casualties: 1, survivorsLost: 1 })],
    dockings: [{ shuttleId: 'macaw', shipId: 'aegis' }, { shuttleId: 'boa', shipId: 'dione' }],
    fighterSlots: { availableSlots: 1, requiredSlots: 2 } }));
  assert.deepEqual(tags(blockers), [['macaw-scrap', 'failure'], ['fighter-build', 'attack-dice']]);
  assert.equal(onlyDicePreconditionsMissing(blocked(blockers)), false, 'The routing conflict must fail, never retry.');
});

test('dice that leave no ship with three damage starve both Scrap branches, and that alone is a miss', () => {
  const { blockers } = ordinaryBranchBlockers(facts({ requested: ['macaw-scrap', 'boa-scrap'],
    rows: [row('aegis', 2, { casualties: 1, survivorsLost: 1 }), row('dione', 2, { casualties: 1 })] }));
  assert.deepEqual(tags(blockers), [['macaw-scrap', 'attack-dice'], ['boa-scrap', 'attack-dice']]);
  assert.equal(onlyDicePreconditionsMissing(blocked(blockers)), true);
});

test('a closed repair window is a failure even when the dice damaged a host', () => {
  const { blockers } = ordinaryBranchBlockers(facts({ requested: ['macaw-repair'],
    windowEndsAt: new Date(NOW - 1).toISOString() }));
  assert.deepEqual(tags(blockers), [['macaw-repair', 'failure']]);
});

test('missing actors, stores or wiring are failures whatever the dice did', () => {
  const noActors = ordinaryBranchBlockers(facts({ actors: { doctor: undefined, warrior: undefined, macaw: undefined,
    boa: undefined, press: undefined, wingCommander: undefined } })).blockers;
  assert.ok(noActors.length >= 7);
  assert.deepEqual(noActors.filter(({ precondition }) => precondition), [], 'No actor blocker is a dice miss.');
  const starvedStores = facts({ requested: ['doctor'] });
  starvedStores.sessionBefore.shipResources.dione = { food: 0, water: 0 };
  starvedStores.sessionBefore.shipResources.aegis = { food: 0, water: 0 };
  assert.deepEqual(tags(ordinaryBranchBlockers(starvedStores).blockers), [['doctor', 'failure']]);
  assert.deepEqual(tags(ordinaryBranchBlockers(facts({ requested: ['fighter-build'], nextTeamTransition: false })).blockers),
    [['fighter-build', 'failure']]);
  assert.deepEqual(tags(ordinaryBranchBlockers(facts({ requested: ['macaw-repair'], scrap: 0 })).blockers),
    [['macaw-repair', 'failure']]);
});

test('each branch the dice starved is a miss, and only those', () => {
  const { blockers } = ordinaryBranchBlockers(facts({ damageTotal: 0,
    rows: [row('aegis', 0), row('dione', 0)],
    damage: { aegis: { destroyed: false, damagedSystemIds: [] }, dione: { destroyed: false, damagedSystemIds: [] } } }));
  assert.deepEqual(tags(blockers), [['doctor', 'attack-dice'], ['warrior-salvage', 'attack-dice'],
    ['macaw-scrap', 'attack-dice'], ['boa-scrap', 'attack-dice'], ['macaw-repair', 'attack-dice'],
    ['press-publication', 'attack-dice']]);
});
