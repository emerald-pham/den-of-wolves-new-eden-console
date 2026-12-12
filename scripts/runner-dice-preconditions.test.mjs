import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as preconditions from './runner-dice-preconditions.mjs';

const { fighterCountDrift, fullRationsLostToStorageDamage, hostDestroyedByAttack, hostDestroyedByAttackReceipt,
  secondJumpBlockedByCombatAlone } = preconditions;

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

// #596 review N4: a destroyed host is a dice miss only when the attack's own receipt dealt the
// destruction, so a session that wrongly marks a surviving host destroyed fails instead of retrying.
test('a host is destroyed by the attack only when the session and the attack receipt both record it', () => {
  const shipDamage = { dione: { destroyed: true, damagedSystemIds: [] } };
  const receipt = { fleetDamage: [
    { target: 'aegis', amount: 1, state: { destroyed: false } },
    { target: 'dione', amount: 3, state: { destroyed: true } }] };
  assert.equal(hostDestroyedByAttackReceipt(shipDamage, receipt, 'dione'), true);
});

test('a session that marks the host destroyed without the receipt destroying it is no miss', () => {
  const shipDamage = { dione: { destroyed: true, damagedSystemIds: [] } };
  assert.equal(hostDestroyedByAttackReceipt(shipDamage, { fleetDamage: [{ target: 'dione', amount: 2, state: { destroyed: false } }] }, 'dione'), false,
    'The receipt shows the Dione surviving its damage.');
  assert.equal(hostDestroyedByAttackReceipt(shipDamage, { fleetDamage: [{ target: 'aegis', amount: 3, state: { destroyed: true } }] }, 'dione'), false,
    'The receipt destroyed another ship.');
  assert.equal(hostDestroyedByAttackReceipt(shipDamage, { fleetDamage: [] }, 'dione'), false, 'The receipt damaged no ship.');
  assert.equal(hostDestroyedByAttackReceipt(shipDamage, undefined, 'dione'), false, 'There is no receipt to read.');
});

test('a receipt that destroys the host while the session records it intact is no miss', () => {
  const receipt = { fleetDamage: [{ target: 'dione', amount: 3, state: { destroyed: true } }] };
  assert.equal(hostDestroyedByAttackReceipt({ dione: { destroyed: false, damagedSystemIds: [] } }, receipt, 'dione'), false);
  assert.equal(hostDestroyedByAttackReceipt(undefined, receipt, 'dione'), false);
});

// PC09 composed r3 attempt 8 (0.5.98 lane run): the attack drew the AEGIS Storage card, and
// next-Team maintenance halves stores before the printed full rations.
test('full rations lost only to the Storage halving the dice dealt are a miss; any other shortfall is a failure', () => {
  const rations = { food: 6, water: 4 };
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['storage', 'construction-bay'],
    resources: { food: 10, water: 20 }, rations }), true, 'Ten food covers six, but the halving leaves five.');
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['storage'],
    resources: { food: 11, water: 20 }, rations }), false, 'Eleven food loses five and still covers six.');
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['storage'],
    resources: { food: 12, water: 8 }, rations }), false, 'Halved stores that still cover full rations are no miss.');
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['construction-bay'],
    resources: { food: 5, water: 20 }, rations }), false, 'Short stores without Storage damage are a failure.');
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['storage'],
    resources: { food: 4, water: 20 }, rations }), false, 'Stores already short before the halving are a failure.');
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['storage'],
    resources: { food: 20, water: 6 }, rations }), true, 'Water halved below the ration counts too.');
});

// #530 re-check R1: Storage damage is what makes a ration shortfall a miss.
test('the same stores without Storage damage are no ration miss', () => {
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: ['construction-bay'],
    resources: { food: 10, water: 20 }, rations: { food: 6, water: 4 } }), false);
  assert.equal(fullRationsLostToStorageDamage({ damagedSystemIds: undefined,
    resources: { food: 10, water: 20 }, rations: { food: 6, water: 4 } }), false);
});

// #530 re-check R4: a fighter-slot shortfall is a miss only when each wing's stored count is
// its launch count less its locked Short Range dice of 2 or less (the server's loss rule).
const die = (wing, range, index, roll) => ({ actionId: `aegis-${wing}-wing-${range === 'short-range' ? 'short' : 'medium'}-${index}`,
  sourceId: `aegis-${wing}-wing`, range, rolls: [roll] });
// PC09 composed r3 attempt 1 (0.5.98 lane run).
const R3_ATTEMPT_1 = [
  { range: 'long-range', dice: [] },
  { range: 'medium-range', dice: [die('alpha', 'medium-range', 0, 2)] },
  { range: 'short-range', dice: [die('alpha', 'short-range', 0, 6), die('alpha', 'short-range', 1, 4),
    die('alpha', 'short-range', 2, 4), die('alpha', 'short-range', 3, 1), die('bravo', 'short-range', 0, 6),
    { actionId: 'pdf-escort-wing-short-0', sourceId: 'pdf-escort-wing', range: 'short-range', rolls: [1] }] },
];
const launched = { 'fighter-wing-alpha': { count: 4 }, 'fighter-wing-bravo': { count: 4 } };

test('stored fighter counts that match the locked Short Range dice show no drift', () => {
  assert.deepEqual(fighterCountDrift({ launched, ranges: R3_ATTEMPT_1,
    stored: { 'fighter-wing-alpha': { count: 3, revision: 1 }, 'fighter-wing-bravo': { count: 4, revision: 0 } } }), []);
});

test('a stored count the locked dice do not explain is drift, named per wing', () => {
  // The Alpha die of 1 must cost a fighter; a count still at 4 is bookkeeping, not dice.
  assert.deepEqual(fighterCountDrift({ launched, ranges: R3_ATTEMPT_1,
    stored: { 'fighter-wing-alpha': { count: 4 }, 'fighter-wing-bravo': { count: 3 } } }), [
    { wingId: 'fighter-wing-alpha', launched: 4, lowShortDice: 1, expected: 3, stored: 4 },
    { wingId: 'fighter-wing-bravo', launched: 4, lowShortDice: 0, expected: 4, stored: 3 },
  ]);
  assert.deepEqual(fighterCountDrift({ launched, ranges: R3_ATTEMPT_1, stored: {} }).map(({ wingId }) => wingId),
    ['fighter-wing-alpha', 'fighter-wing-bravo'], 'An unread stored count is drift.');
});

test('a locked Short Range 2 costs a fighter and a 3 does not', () => {
  const ranges = [{ range: 'short-range', dice: [die('alpha', 'short-range', 0, 2), die('alpha', 'short-range', 1, 3),
    die('bravo', 'short-range', 0, 3)] }];
  assert.deepEqual(fighterCountDrift({ launched, ranges,
    stored: { 'fighter-wing-alpha': { count: 3 }, 'fighter-wing-bravo': { count: 4 } } }), []);
  assert.equal(fighterCountDrift({ launched, ranges,
    stored: { 'fighter-wing-alpha': { count: 4 }, 'fighter-wing-bravo': { count: 4 } } }).length, 1);
});

// #530 (0.5.99 Capybara default r1): the Icebreaker's cycle 2 riot step destroyed it after five
// committed maintenance steps, and the runner sent a sixth. A ship is out between steps only when
// the session records it destroyed and the step the runner just sent drew that destruction.
const RIOT_REQUEST = '6b1f0c2e-1d0a-4c3e-9a51-2f0d8f4b7c11';
const ICEBREAKER_RIOT_DRAWS = [
  { shipId: 'icebreaker', requestId: '0e8f6a7d-3c2b-4a19-8f5e-7d6c5b4a3921', type: 'ship-damage', systemId: 'hydroponics', recycled: false },
  { shipId: 'icebreaker', requestId: RIOT_REQUEST, type: 'ship-destroyed' },
];

test('a ship destroyed by the maintenance step just sent is out between steps', () => {
  assert.equal(preconditions.shipDestroyedByMaintenanceStep?.({ shipDamage: { icebreaker: { destroyed: true, damagedSystemIds: [] } },
    damageDraws: ICEBREAKER_RIOT_DRAWS, shipId: 'icebreaker', requestId: RIOT_REQUEST, action: 'riot' }), true);
});

test('a destroyed ship whose destruction the step just sent did not draw is no dice outcome', () => {
  const decide = (overrides) => preconditions.shipDestroyedByMaintenanceStep?.({
    shipDamage: { icebreaker: { destroyed: true, damagedSystemIds: [] } }, damageDraws: ICEBREAKER_RIOT_DRAWS,
    shipId: 'icebreaker', requestId: RIOT_REQUEST, action: 'riot', ...overrides });
  assert.equal(decide({ requestId: '0e8f6a7d-3c2b-4a19-8f5e-7d6c5b4a3921' }), false, 'That step drew ordinary damage, not the loss.');
  assert.equal(decide({ damageDraws: [ICEBREAKER_RIOT_DRAWS[0]] }), false, 'No step recorded the destruction.');
  assert.equal(decide({ damageDraws: [{ ...ICEBREAKER_RIOT_DRAWS[1], shipId: 'dione' }] }), false, 'The draw destroyed another ship.');
  assert.equal(decide({ shipDamage: { icebreaker: { destroyed: false, damagedSystemIds: [] } } }), false,
    'The session still records the ship intact.');
  assert.equal(decide({ shipDamage: undefined }), false, 'An unread ship is not a miss.');
});

// #530 (0.5.99 split Wolf attack r1): a cycle 2 maintenance hazard damaged Quellon's Shuttle Bay,
// so the Hummingbird the split proof flies could not be refuelled there. That is a dice miss only
// when the server's damage draw for one of the maintenance steps the runner sent dealt the bay.
const QUELLON_STEPS = ['5d0c1b2a-3e4f-4a5b-8c6d-7e8f9a0b1c2d', '9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a'];
const QUELLON_DRAWS = [{ shipId: 'quellon', requestId: QUELLON_STEPS[0], type: 'ship-damage', card: '3♠',
  systemId: 'shuttle-bay', systemName: 'Shuttle Bay', recycled: false }];
const bayDecision = (overrides) => preconditions.systemDamagedByMaintenanceDraw?.({ shipDamage: { quellon: { destroyed: false,
  damagedSystemIds: ['shuttle-bay'] } }, damageDraws: QUELLON_DRAWS, shipId: 'quellon', systemId: 'shuttle-bay',
steps: [{ action: 'begin', requestId: QUELLON_STEPS[0] }, { action: 'riot', requestId: QUELLON_STEPS[1] }], ...overrides });

test('a system the damage draw of a maintenance step the runner sent dealt is lost to the dice', () => {
  assert.equal(bayDecision(), true);
});

test('a damaged system no step of the runner drew, or a draw the ship absorbed, is no dice outcome', () => {
  assert.equal(bayDecision({ damageDraws: [] }), false, 'No draw dealt it: the damage came another way.');
  assert.equal(bayDecision({ damageDraws: [{ ...QUELLON_DRAWS[0], requestId: undefined }] }), false,
    'A draw no maintenance step recorded (a facilitator or attack draw) is not this maintenance.');
  assert.equal(bayDecision({ steps: [{ action: 'riot', requestId: QUELLON_STEPS[1] }] }), false, 'Another step drew it.');
  assert.equal(bayDecision({ damageDraws: [{ ...QUELLON_DRAWS[0], recycled: true }] }), false, 'The draw was absorbed.');
  assert.equal(bayDecision({ damageDraws: [{ ...QUELLON_DRAWS[0], shipId: 'dione' }] }), false, 'The draw hit another ship.');
  assert.equal(bayDecision({ damageDraws: [{ ...QUELLON_DRAWS[0], systemId: 'hydroponics' }] }), false, 'The draw hit another system.');
  assert.equal(bayDecision({ shipDamage: { quellon: { destroyed: false, damagedSystemIds: [] } } }), false,
    'The session holds the system intact.');
});

// #530 round 2 (review N3): only the begin (hazard) and riot maintenance steps draw ship damage, so
// a destruction or a damaged system recorded for any other step is a product failure, not dice.
test('a loss recorded for a maintenance step that draws no damage is no dice outcome', () => {
  assert.equal(preconditions.shipDestroyedByMaintenanceStep?.({ shipDamage: { icebreaker: { destroyed: true, damagedSystemIds: [] } },
    damageDraws: ICEBREAKER_RIOT_DRAWS, shipId: 'icebreaker', requestId: RIOT_REQUEST, action: 'storage' }), false,
  'Storage draws no damage.');
  assert.equal(preconditions.shipDestroyedByMaintenanceStep?.({ shipDamage: { icebreaker: { destroyed: true, damagedSystemIds: [] } },
    damageDraws: ICEBREAKER_RIOT_DRAWS, shipId: 'icebreaker', requestId: RIOT_REQUEST }), false, 'An unnamed step explains nothing.');
  assert.equal(bayDecision({ steps: [{ action: 'storage', requestId: QUELLON_STEPS[0] }] }), false,
    'A Shuttle Bay draw recorded for storage is not the dice.');
  assert.equal(bayDecision({ steps: [{ action: 'begin', requestId: QUELLON_STEPS[0] }] }), true, 'The begin hazard draws.');
});

// #530 (0.5.99 PC08 boarding r1): the first attack's casualty draws took the AEGIS from 2500
// survivors to none, the server raised the AEGIS ship alert, and cycle 3 maintenance was refused
// until a facilitator acknowledges it. That is a dice miss only when the attack's own receipt shows
// the casualties that raise that alert.
const AEGIS_R1_RECEIPT = { fleetDamage: [{ target: 'aegis', amount: 8, populationBefore: 2500, population: 0,
  state: { destroyed: false, damagedSystemIds: ['fighter-bay-bravo', 'construction-bay', 'storage'] },
  draws: [
    { destroyed: false, recycled: false, casualty: true, card: { card: '2♥', systemId: 'fighter-bay-bravo' } },
    { destroyed: false, recycled: false, casualty: true, card: { card: 'J♥', systemId: 'construction-bay' } },
    { destroyed: false, recycled: false, casualty: true, card: { card: '8♥', systemId: 'storage' } },
  ] }] };
const AEGIS_ALERT = { shipId: 'aegis', shipName: 'AEGIS', targetGmInstanceIds: ['gm-instance'], createdAt: '2026-12-06T22:10:00.000Z' };
// AEGIS prints one population threshold, 0 (SHIP_POPULATION_TRACKS); emptying it lifts unrest to 8 or more.
const alertDecision = (overrides) => preconditions.shipAlertRaisedByAttackReceipt?.({
  populationAlerts: { aegis: { ...AEGIS_ALERT, population: 0 } }, unrestAlerts: { aegis: AEGIS_ALERT },
  receipt: AEGIS_R1_RECEIPT, shipId: 'aegis', populationThresholds: [0], shipUnrest: 8, ...overrides });

test('a ship alert the attack receipt\'s own casualties raised is a dice outcome', () => {
  assert.equal(alertDecision(), true);
  assert.equal(alertDecision({ unrestAlerts: {} }), true, 'The population alert alone, at the receipt\'s population.');
  assert.equal(alertDecision({ populationAlerts: {} }), true, 'The unrest alert alone, for a ship the attack emptied.');
});

test('a ship alert the attack receipt does not account for is no dice outcome', () => {
  assert.equal(alertDecision({ populationAlerts: {}, unrestAlerts: {} }), false, 'No alert holds maintenance.');
  assert.equal(alertDecision({ shipId: 'dione', populationAlerts: { dione: { ...AEGIS_ALERT, shipId: 'dione', population: 0 } } }),
    false, 'The receipt holds no casualties for that ship.');
  assert.equal(alertDecision({ receipt: undefined }), false, 'No receipt was read.');
  const noCasualty = { fleetDamage: [{ ...AEGIS_R1_RECEIPT.fleetDamage[0], population: 2500,
    draws: AEGIS_R1_RECEIPT.fleetDamage[0].draws.map((draw) => ({ ...draw, casualty: false })) }] };
  assert.equal(alertDecision({ receipt: noCasualty }), false, 'The attack killed no one aboard.');
  assert.equal(alertDecision({ populationAlerts: { aegis: { ...AEGIS_ALERT, population: 1200 } }, unrestAlerts: {} }), false,
    'A population alert at another count came from elsewhere.');
  const survivors = { fleetDamage: [{ ...AEGIS_R1_RECEIPT.fleetDamage[0], population: 1500 }] };
  assert.equal(alertDecision({ receipt: survivors, populationAlerts: {} }), false,
    'The attack raises an unrest alert only by emptying the ship.');
});

// #530 round 2 (review N1): the server raises a population alert only on a printed threshold and an
// unrest alert only at unrest 8 or more, so an alert off those is no dice outcome.
test('a ship alert off the printed population threshold, or an unrest alert below 8, is no dice outcome', () => {
  const offTrack = { fleetDamage: [{ ...AEGIS_R1_RECEIPT.fleetDamage[0], population: 1500 }] };
  assert.equal(alertDecision({ receipt: offTrack, populationAlerts: { aegis: { ...AEGIS_ALERT, population: 1500 } },
    unrestAlerts: {} }), false, 'AEGIS prints no threshold at 1500.');
  assert.equal(alertDecision({ populationAlerts: {}, shipUnrest: 7 }), false, 'An unrest alert needs unrest of 8 or more.');
  assert.equal(alertDecision({ populationAlerts: {}, shipUnrest: undefined }), false, 'Unread unrest explains no alert.');
  assert.equal(alertDecision({ unrestAlerts: {}, populationThresholds: undefined }), false,
    'Unread thresholds explain no population alert.');
});

// #530 (0.5.99 PC09 aftermath r2): the Macaw and Boa start docked at the Capybara, and the attack
// left the Capybara the first qualifying scrap host, so the runner asked to fly the Macaw to the
// ship it already docks at, which the server rightly refuses. The runner reads where a craft docks.
const START_DOCKINGS = [{ shuttleId: 'macaw', shipId: 'capybara' }, { shuttleId: 'boa', shipId: 'capybara' },
  { shuttleId: 'starlight', shipId: 'aegis' }];

test('a craft docks at the one ship its single docking names', () => {
  assert.equal(preconditions.shuttleDockedAt?.(START_DOCKINGS, 'macaw'), 'capybara');
  assert.equal(preconditions.shuttleDockedAt?.(START_DOCKINGS, 'starlight'), 'aegis');
});

test('a craft with no docking, or more than one, docks at no ship the runner may skip a route to', () => {
  assert.equal(preconditions.shuttleDockedAt?.(START_DOCKINGS, 'pallas'), null, 'In transit or not in the fleet.');
  assert.equal(preconditions.shuttleDockedAt?.([...START_DOCKINGS, { shuttleId: 'macaw', shipId: 'dione' }], 'macaw'), null,
    'Two dockings name no single dock.');
  assert.equal(preconditions.shuttleDockedAt?.(undefined, 'macaw'), null, 'No dockings were read.');
});

// #530 (0.5.99 review): a host the session records destroyed is a dice miss only when the attack
// receipt destroyed it, as the PC08 composed runner checks for the Dione. Every runner that turns
// a destroyed host into a miss must make that same receipt check, so a ship lost any other way
// fails instead of being retried away.
test('every runner that reads a destroyed host as a dice miss checks the attack receipt destroyed it', async () => {
  const directory = dirname(fileURLToPath(import.meta.url));
  const runners = (await readdir(directory)).filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs') &&
    name !== 'runner-dice-preconditions.mjs');
  const unguarded = [];
  for (const name of runners) {
    const text = await readFile(join(directory, name), 'utf8');
    if (/\bhostDestroyedByAttack\(/.test(text) && !/\bhostDestroyedByAttackReceipt\(/.test(text)) unguarded.push(name);
  }
  assert.deepEqual(unguarded, []);
});

// #530 (0.5.99 PC09 aftermath r1): the server's asynchronous attack lifecycle step committed while
// the Wing Commander's first launch was in flight, so the launch was refused as a stale view. A
// player reads the refusal, refreshes and launches again; the runner may do the same only when the
// refusal is exactly a stale view and the attack has since moved past the revision it showed.
const STALE_LAUNCH = { status: 400, error: { status: 'FAILED_PRECONDITION',
  message: 'The AEGIS Fighter Wing launch view is stale. Refresh the current Wolf attack.',
  details: { commandError: 'stale-revision' } } };

test('a launch refused as stale after the attack moved past the view it showed may be read again', () => {
  assert.equal(preconditions.launchViewSuperseded?.({ reply: STALE_LAUNCH, viewRevision: 7, attackRevision: 8 }), true);
});

test('any other launch refusal, or a stale refusal the attack revision does not explain, is a failure', () => {
  const decide = (overrides) => preconditions.launchViewSuperseded?.({ reply: STALE_LAUNCH, viewRevision: 7,
    attackRevision: 8, ...overrides });
  assert.equal(decide({ attackRevision: 7 }), false, 'The attack has not moved: the view was not superseded.');
  assert.equal(decide({ attackRevision: undefined }), false, 'An unread attack explains nothing.');
  assert.equal(decide({ reply: { status: 200, result: { status: 'launched' } } }), false, 'The launch was accepted.');
  assert.equal(decide({ reply: { ...STALE_LAUNCH, error: { ...STALE_LAUNCH.error, details: { commandError: 'not-authorized' } } } }),
    false, 'Another refusal.');
  assert.equal(decide({ reply: { status: 403, error: { status: 'PERMISSION_DENIED', message: 'The active AEGIS Wing Commander console is required.' } } }),
    false, 'A denial is never a stale view.');
});

// #530 review N10, moved here from native-runner-checks.test.mjs with its predicate (0.6.3, review
// N-9): P.D.F. Short Range destroys a fighter only on a die of 1 or 2, so four fighters all rolling 3
// or more is a legal 0-loss outcome (about one run in five). That is a dice miss for the runner,
// which needs losses for its durable-loss claim; zero losses with a destroying die is not.
const pdfShortReceipt = rolls => ({ range: 'short-range', dice: [
  ...rolls.map((roll, index) => ({ actionId: `pdf-escort-wing-short-${index}`, sourceId: 'pdf-escort-wing',
    range: 'short-range', rolls: [roll], successes: roll >= 3 ? 1 : 0, damage: roll >= 3 ? 1 : 0 })),
  { actionId: 'aegis-missile-launchers-short', sourceId: 'aegis-missile-launchers', range: 'short-range', rolls: [1, 2],
    successes: 0, damage: 0 },
] });

test('zero P.D.F. losses is a dice miss only when every P.D.F. Short die spared its fighter', () => {
  const { pdfShortDiceSparedEveryFighter } = preconditions;
  assert.equal(pdfShortDiceSparedEveryFighter({ losses: 0, shortReceipt: pdfShortReceipt([3, 4, 6, 5]) }), true);
  assert.equal(pdfShortDiceSparedEveryFighter({ losses: 0, shortReceipt: pdfShortReceipt([3, 2, 6, 5]) }), false,
    'A destroying die with no recorded loss is a failure, not a miss.');
  assert.equal(pdfShortDiceSparedEveryFighter({ losses: 1, shortReceipt: pdfShortReceipt([3, 2, 6, 5]) }), false);
  assert.equal(pdfShortDiceSparedEveryFighter({ losses: 0, shortReceipt: pdfShortReceipt([]) }), false,
    'No P.D.F. Short die at all is a failure, not a miss.');
  assert.equal(pdfShortDiceSparedEveryFighter({ losses: 0, shortReceipt: undefined }), false);
  // Review N-8 (a): a recorded loss is never a miss, even when every die read 3 or more.
  assert.equal(pdfShortDiceSparedEveryFighter({ losses: 1, shortReceipt: pdfShortReceipt([3, 4, 6, 5]) }), false,
    'A recorded loss is not a dice miss, whatever the dice read.');
});
