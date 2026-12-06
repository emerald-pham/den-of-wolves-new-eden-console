import assert from 'node:assert/strict';
import test from 'node:test';
import { hostDestroyedByAttack, secondJumpBlockedByCombatAlone } from './runner-dice-preconditions.mjs';

// #530 review F1: the native runners' miss-or-failure decisions, as pure functions.

// PC10.8 STAYS r1 (0.5.98 lane run): every ship that stayed, as the runner recorded it.
const STAYS_R1_STAYED = [
  { shipId: 'aegis', reason: 'jump-drive-damaged', fuel: 2, cost: 2 },
  { shipId: 'dione', reason: 'jump-drive-damaged', fuel: 1, cost: 2 },
  { shipId: 'icebreaker', reason: 'jump-drive-damaged', fuel: 1, cost: 3 },
  { shipId: 'shepherd', reason: 'destroyed', fuel: 1, cost: 3 },
  { shipId: 'quellon', reason: 'jump-drive-uncharged', fuel: 1, cost: 2 },
  { shipId: 'refinery-124', reason: 'jump-drive-damaged', fuel: 15, cost: 2 },
  { shipId: 'capybara', reason: 'fuel-short', fuel: 0, cost: 3 },
];
const STAYS_R1_MAINTENANCE = [
  { shipId: 'aegis', skippedDamaged: ['jump-drive'] }, { shipId: 'dione', skippedDamaged: ['jump-drive'] },
  { shipId: 'icebreaker', skippedDamaged: ['jump-drive', 'hydroponics'] }, { shipId: 'shepherd' },
  { shipId: 'quellon', skippedDamaged: ['jump-drive', 'water-production', 'hydroponics'] },
  { shipId: 'refinery-124', skippedDamaged: ['jump-drive'] }, { shipId: 'capybara', skippedDamaged: [] },
];
const decide = (overrides = {}) => secondJumpBlockedByCombatAlone({ ships: [], stayed: STAYS_R1_STAYED,
  cycleTwoMaintenance: STAYS_R1_MAINTENANCE, capybaraStays: true, ...overrides });
const replace = (shipId, row) => STAYS_R1_STAYED.map((entry) => (entry.shipId === shipId ? { ...entry, ...row } : entry));

test('the STAYS r1 fleet, held back by combat alone while the Capybara stays by choice, is a dice miss', () => {
  assert.equal(decide(), true);
});

test('in the default run the Capybara is not excused: its fuel shortfall is a failure', () => {
  assert.equal(decide({ capybaraStays: false }), false);
});

test('a fuel shortfall, a crew escape or an undamaged uncharged drive on any other ship is a failure', () => {
  assert.equal(decide({ stayed: replace('refinery-124', { reason: 'fuel-short' }) }), false);
  assert.equal(decide({ stayed: replace('dione', { reason: 'crew-escaped' }) }), false);
  assert.equal(decide({ stayed: replace('quellon', { reason: 'jump-drive-uncharged' }),
    cycleTwoMaintenance: STAYS_R1_MAINTENANCE.map((entry) => (entry.shipId === 'quellon'
      ? { shipId: 'quellon', skippedDamaged: ['hydroponics'] } : entry)) }), false);
});

test('a second jump with any ship able to go is never a miss', () => {
  assert.equal(decide({ ships: ['refinery-124'] }), false);
});

test('a host is destroyed only when the session records it destroyed', () => {
  const shipDamage = { dione: { destroyed: true, damagedSystemIds: [] }, aegis: { destroyed: false, damagedSystemIds: ['reactor'] } };
  assert.equal(hostDestroyedByAttack(shipDamage, 'dione'), true);
  assert.equal(hostDestroyedByAttack(shipDamage, 'aegis'), false);
  assert.equal(hostDestroyedByAttack(shipDamage, 'quellon'), false, 'An unread host is a failure for the claims to report, not a miss.');
  assert.equal(hostDestroyedByAttack(undefined, 'dione'), false);
});
