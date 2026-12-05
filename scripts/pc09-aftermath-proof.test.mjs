import assert from 'node:assert/strict';
import test from 'node:test';
import { attackDiceMisses, finalizationAudienceThreatCounts, fighterCapacitySlotsAvailable, fighterBuildCapacityBlocker,
  normalizeFinalizationReceipt, onlyDicePreconditionsMissing } from './pc09-aftermath-proof.mjs';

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
