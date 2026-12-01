import assert from 'node:assert/strict';
// Main-native subset of the preserved candidate readiness suite (4fb46e458):
// candidate-only live-attack/Base modules are not imported here.
import test from 'node:test';

// Native timing/authority counterexamples only; no browser, Auth or gameplay credit.
const moduleUnderTest = async () => {
  const module = await import('./pc10-combat-choice-readiness.mjs').catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
    throw error;
  });
  assert.equal(typeof module.waitForWolfChoiceReadiness, 'function', 'Expose the bounded current choice wait.');
  return module;
};
const actor = (change = {}) => ({ hasAuth: true, sameActor: true, sessionId: 'native-session',
  uidHash: 'native-executive', profileRoleId: 'executive-officer', assignedRoleId: 'executive-officer',
  activeConsoleRoleId: 'executive-officer', playerRole: 'player', phase: 'active', cycle: 1,
  connection: 'live', freshness: 'server', ...change });
const attack = (change = {}) => ({ sessionId: 'native-session', attackId: 'native-attack',
  turn: 1, revision: 4, status: 'declared', currentStep: 'targeting', ...change });
const choice = (change = {}) => ({ sessionId: 'native-session', attackId: 'native-attack',
  turn: 1, revision: 4, eligible: true, choiceStatus: 'pending', ...change });

function waitFixture({ paints = [{ status: 'eligible', reason: 'Current offered pass is enabled.' }],
  actorRead = () => actor(), attackRead = () => attack(), choiceRead = () => choice(), deadlineAt = 60_000 } = {}) {
  let time = 0, paintReads = 0, choiceReads = 0, attackReads = 0;
  return { counters: () => ({ time, paintReads, choiceReads, attackReads }), options: {
    original: actor(), expected: attack(), timeoutMs: 60_000, deadlineAt,
    now: () => time, wait: async () => { time += 200; },
    inspectActor: async () => actorRead(),
    inspectAttack: async () => { attackReads++; return attackRead(); },
    readChoice: async () => { choiceReads++; return choiceRead(); },
    inspectPaint: async () => paints[Math.min(paintReads++, paints.length - 1)],
  } };
}

test('delayed member/private read/control paint stays on one original actor until the current choice is offered', async () => {
  const { waitForWolfChoiceReadiness } = await moduleUnderTest();
  const f = waitFixture({ paints: [{ status: 'pending', reason: 'Panel not mounted.' },
    { status: 'pending', reason: 'Checking current authority.' },
    { status: 'pending', reason: 'Current pass still disabled.' },
    { status: 'eligible', reason: 'Current offered pass is enabled.' }] });
  const result = await waitForWolfChoiceReadiness(f.options);
  assert.equal(result.status, 'eligible'); assert.equal(result.expected.revision, 4);
  assert.deepEqual(f.counters(), { time: 600, paintReads: 4, choiceReads: 1, attackReads: 2 });
});

// Attempt 5: declaration/GM listener revision 1 preceded the ordinary
// Wing read at revision 2. A newer reply is never an accepted choice.
function newerSourceFixture({ sourceChange = {}, actorChange = {}, gmChange = {}, late = false } = {}) {
  const f = waitFixture({ choiceRead: () => choice({ revision: 5 }) });
  const originalGm = actor({ uidHash: 'native-gm', profileRoleId: 'gm', playerRole: 'gm',
    assignedRoleId: null, activeConsoleRoleId: null, instanceId: 'original-instance', gmInstanceOwned: true });
  let reinspected = false, time = 0;
  const reads = [];
  return { f, reads, options: { ...f.options, originalGm,
    now: () => time,
    inspectActor: async () => actor(reinspected ? actorChange : {}),
    inspectGm: async () => ({ ...originalGm, ...(reinspected ? gmChange : {}) }),
    inspectAttack: async options => {
      reads.push(options);
      if (!options?.serverOnly) return attack();
      reinspected = true;
      if (late) time = 60_000;
      return attack({ type: 'wolf-attack-state', revision: 5, airspaceLocked: true, ...sourceChange });
    },
  } };
}

test('a newer original actor reply retires the obsolete choice only after one independent server source reinspection', async () => {
  const { waitForWolfChoiceReadiness } = await moduleUnderTest();
  const f = newerSourceFixture();
  const result = await waitForWolfChoiceReadiness(f.options);
  assert.equal(result.status, 'source-changed');
  assert.deepEqual(result.expected, attack(), 'Do not replace the original expected tuple with the private reply.');
  assert.equal(result.gameplayCredit, false);
  assert.equal(result.choice, undefined);
  assert.equal(f.f.counters().paintReads, 0);
  assert.equal(f.f.counters().choiceReads, 1);
  assert.equal(f.reads.filter(value => value?.serverOnly === true).length, 1);
  const reinspection = f.reads.find(value => value?.serverOnly === true);
  assert.equal(reinspection.singleDocument, true, 'Newer-choice progress uses the single-fetch adapter mode.');
  assert.deepEqual(reinspection.expectedAuthorityAtRead, {
    actor: { sameAccount: true, sameRole: true, sameSession: true, sameTurn: true, liveServer: true },
    gm: { sameAccount: true, sameInstance: true, sameSession: true, sameTurn: true, liveServer: true },
  }, 'The exact authority checks preceding the read must also accompany its diagnostic outcome.');
});

test('newer private replies cannot retire a choice on unproved, foreign, regressed, malformed or late source data', async () => {
  const { waitForWolfChoiceReadiness } = await moduleUnderTest();
  for (const sourceChange of [{ revision: 4 }, { revision: 3 }, { revision: undefined },
    { attackId: 'foreign' }, { sessionId: 'foreign' }, { turn: 2 }, { type: 'foreign' },
    { status: 'due' }, { currentStep: 'unknown' }, { airspaceLocked: false }]) {
    const f = newerSourceFixture({ sourceChange });
    await assert.rejects(waitForWolfChoiceReadiness(f.options));
    assert.equal(f.f.counters().paintReads, 0);
  }
  const late = newerSourceFixture({ late: true });
  await assert.rejects(waitForWolfChoiceReadiness(late.options), /deadline/);
});

test('newer-source reinspection preserves original actor audience, GM lease and live freshness after the read', async () => {
  const { waitForWolfChoiceReadiness } = await moduleUnderTest();
  for (const actorChange of [{ uidHash: 'foreign' }, { fleetGroupId: 'foreign' }, { cycle: 2 },
    { activeConsoleRoleId: 'admiral' }, { identityHydrationRevision: 8 }, { freshness: 'cache' }]) {
    const f = newerSourceFixture({ actorChange });
    await assert.rejects(waitForWolfChoiceReadiness(f.options));
    assert.equal(f.f.counters().paintReads, 0);
  }
  for (const gmChange of [{ uidHash: 'foreign' }, { instanceId: 'foreign' },
    { gmInstanceOwned: false }, { playerRole: 'player' }, { freshness: 'cache' }]) {
    const f = newerSourceFixture({ gmChange });
    await assert.rejects(waitForWolfChoiceReadiness(f.options));
    assert.equal(f.f.counters().paintReads, 0);
  }
});

