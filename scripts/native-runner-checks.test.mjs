// #530 (0.6.0 S9 follow-ups): native runner checks that must fail as assertions with evidence, and
// must not race the browser's own record of a reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awaitRecordedSuccess, maliadesMemberReadProblem } from './native-runner-checks.mjs';

// PC09 authenticated recovery, line 562: `JSON.stringify(undefined).includes` threw a TypeError when the
// Executive Officer's member read had no `maliadesState`. Absent, or carrying dice, is a failed claim.
test('a member read without the Maliades state is a named failure, not a crash', () => {
  assert.match(maliadesMemberReadProblem({ session: { pdfEscortWing: {} } }), /no maliadesState/);
  assert.match(maliadesMemberReadProblem({ session: { maliadesState: undefined } }), /no maliadesState/);
  assert.match(maliadesMemberReadProblem({}), /no session/);
  assert.match(maliadesMemberReadProblem(undefined), /no session/);
});

test('a member Maliades state that carries dice rolls is a failure; the operational view passes', () => {
  assert.match(maliadesMemberReadProblem({ session: { maliadesState: { type: 'maliades-state',
    medium: { rolls: [4, 6] } } } }), /rolls/);
  assert.equal(maliadesMemberReadProblem({ session: { maliadesState: {
    type: 'maliades-operational-view', revision: 3, attackId: 'attack-1', attackCycle: 2, launched: true,
    damage: 1, destroyed: false, mediumResolved: true, shortResolved: true } } }), null);
});

// PC10.3 all-player disconnect, subtest 2: two members call beginOpenAirspacePhase at once; the
// transactions contend for seconds, and Firestore shows the airspace lifted before either browser
// records its 200. The check waits for a recorded success from either member.
const member = (label, responses = []) => ({ label, callableResponses: responses });

test('a success recorded after the check starts is found, whichever member wins', async () => {
  const explorer = member('quellon-explorer'), miner = member('icebreaker-miner');
  setTimeout(() => miner.callableResponses.push({ name: 'beginOpenAirspacePhase', at: 2_000, httpStatus: 200, error: null }), 60);
  setTimeout(() => explorer.callableResponses.push({ name: 'beginOpenAirspacePhase', at: 2_100, httpStatus: 400,
    error: { status: 'FAILED_PRECONDITION', message: 'already open' } }), 90);
  const result = await awaitRecordedSuccess([explorer, miner], { name: 'beginOpenAirspacePhase', since: 1_000,
    timeoutMs: 2_000, pollMs: 10 });
  assert.deepEqual(result.openedBy, ['icebreaker-miner']);
});

test('only a 200 reply to the named callable, sent since the handoff began, counts', async () => {
  const explorer = member('quellon-explorer', [
    { name: 'beginOpenAirspacePhase', at: 500, httpStatus: 200, error: null },
    { name: 'refreshPresence', at: 1_500, httpStatus: 200, error: null },
    { name: 'beginOpenAirspacePhase', at: 1_600, httpStatus: 500, error: { status: 'INTERNAL' } },
  ]);
  await assert.rejects(awaitRecordedSuccess([explorer], { name: 'beginOpenAirspacePhase', since: 1_000,
    timeoutMs: 120, pollMs: 10 }), (error) => {
    assert.equal(error.name, 'AssertionError');
    assert.match(error.message, /No returning member recorded a 200 reply to beginOpenAirspacePhase/);
    assert.match(error.message, /"httpStatus":500/, 'The replies seen are named in the failure.');
    return true;
  });
});

test('both members already recorded as openers are both reported', async () => {
  const ok = { name: 'beginOpenAirspacePhase', at: 1_200, httpStatus: 200, error: null };
  const result = await awaitRecordedSuccess([member('a', [ok]), member('b', [ok])], { name: 'beginOpenAirspacePhase',
    since: 1_000, timeoutMs: 100, pollMs: 10 });
  assert.deepEqual(result.openedBy, ['a', 'b']);
  assert.equal(result.replies.length, 2);
});
