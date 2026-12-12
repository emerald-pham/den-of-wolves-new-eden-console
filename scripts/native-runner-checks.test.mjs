// #530 (0.6.0 S9 follow-ups): native runner checks that must fail as assertions with evidence, and
// must not race the browser's own record of a reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertMaliadesMemberRead, awaitRecordedSuccess, awaitRequestsAnswered, liftReplyLag, maliadesMemberReadProblem,
  deleteTreeInPasses, memberReadHold, teardownProblem, recordRunnerFailure, singleOpenCommitProblem, singleWriteProblem, startPausableProxy }
  from './native-runner-checks.mjs';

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

// #530 review N9: the PC09 diagnostics branch reads Firestore and writes a file before the named
// assertion. If either fails, the run must still fail on the named assertion, and failure.json must
// carry it rather than the diagnostics error.
test('a failing diagnostics read or write never replaces the named Maliades assertion in failure.json', async () => {
  const { mkdtemp, readFile, writeFile, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'dow-pc09-failure-'));
  try {
    for (const [cause, recordDiagnostics] of [
      ['a failing Firestore read', async () => { throw new Error('14 UNAVAILABLE: Firestore read failed'); }],
      ['a failing writeFile', async () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); }],
    ]) {
      let failure;
      try {
        await assertMaliadesMemberRead({ session: { pdfEscortWing: {} } }, { recordDiagnostics });
        assert.fail('A read without the Maliades state must fail.');
      } catch (error) {
        failure = error;
      }
      assert.equal(failure.name, 'AssertionError', `${cause}: the claim still fails as an assertion.`);
      assert.match(failure.message, /no maliadesState/, `${cause}: the named assertion survives.`);
      const failurePath = join(dir, 'pc09.json.failure.json');
      // The catch block's own state read can fail the same way; failure.json is written regardless.
      await recordRunnerFailure({ error: failure,
        readState: async () => { throw new Error('14 UNAVAILABLE: Firestore read failed'); },
        writeJson: async (path, value) => {
          if (path === failurePath) await writeFile(path, `${JSON.stringify(value)}\n`);
          else throw new Error('EACCES: permission denied');
        },
        paths: { privateState: join(dir, 'pc09.json.private-state.json'), failure: failurePath },
        fields: state => ({ step: state?.currentStep }) });
      const written = JSON.parse(await readFile(failurePath, 'utf8'));
      assert.match(written.message, /no maliadesState/, `${cause}: failure.json carries the named assertion.`);
      assert.match(written.stateReadError, /UNAVAILABLE/, 'The failed state read is recorded beside it.');
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the diagnostics run only for a failing read, and receive the named problem', async () => {
  const seen = [];
  await assertMaliadesMemberRead({ session: { maliadesState: { type: 'maliades-operational-view' } } },
    { recordDiagnostics: async problem => { seen.push(problem); } });
  assert.deepEqual(seen, [], 'A good read records no diagnostics.');
  await assert.rejects(assertMaliadesMemberRead({ session: {} },
    { recordDiagnostics: async problem => { seen.push(problem); } }), /no maliadesState/);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /no maliadesState/);
});

test('a failure record keeps the private state when it can be read and written', async () => {
  const written = new Map();
  await recordRunnerFailure({ error: new Error('boom'), readState: async () => ({ currentStep: 'short-range' }),
    writeJson: async (path, value) => { written.set(path, value); },
    paths: { privateState: 'state.json', failure: 'failure.json' }, fields: state => ({ step: state?.currentStep }) });
  assert.deepEqual(written.get('state.json'), { state: { currentStep: 'short-range' } });
  assert.equal(written.get('failure.json').message, 'boom');
  assert.equal(written.get('failure.json').step, 'short-range');
  assert.equal(written.get('failure.json').stateReadError, null);
});

// #530 review N10: the P.D.F. dice-miss test moved, unchanged, to runner-dice-preconditions.test.mjs
// with its predicate (0.6.3, review N-9), where review N-8 (a) adds a recorded loss with every die 3 or more.

// #530 review N3: two members can both call beginOpenAirspacePhase. Once every call has its reply,
// the per-turn open event and the turn phase must be the ones first observed: a second commit in the
// same turn rewrites the event (tx.set) and would otherwise go unseen.
const requestsAndReplies = (label, requests, responses) => ({ label, callableRequests: requests, callableResponses: responses });

test('the check waits until every request since the handoff has its reply', async () => {
  const explorer = requestsAndReplies('quellon-explorer',
    [{ name: 'beginOpenAirspacePhase', at: 900 }, { name: 'beginOpenAirspacePhase', at: 1_100 }],
    [{ name: 'beginOpenAirspacePhase', at: 950, sentAt: 900, httpStatus: 200 }]);
  const miner = requestsAndReplies('icebreaker-miner', [{ name: 'beginOpenAirspacePhase', at: 1_200 }], []);
  setTimeout(() => miner.callableResponses.push({ name: 'beginOpenAirspacePhase', at: 1_400, sentAt: 1_200, httpStatus: 200 }), 40);
  setTimeout(() => explorer.callableResponses.push({ name: 'beginOpenAirspacePhase', at: 1_500, sentAt: 1_100, httpStatus: 200 }), 80);
  const started = Date.now();
  const result = await awaitRequestsAnswered([explorer, miner], { name: 'beginOpenAirspacePhase', since: 1_000,
    timeoutMs: 2_000, pollMs: 5 });
  assert.ok(Date.now() - started >= 70, 'It waited for the last reply.');
  assert.equal(result.requests.length, 2, 'Only requests sent since the handoff count.');
});

test('a request with no reply fails the wait with the unanswered requests', async () => {
  const explorer = requestsAndReplies('quellon-explorer', [{ name: 'beginOpenAirspacePhase', at: 1_100 }],
    [{ name: 'beginOpenAirspacePhase', at: 1_050, sentAt: 900, httpStatus: 200 }]);
  await assert.rejects(awaitRequestsAnswered([explorer], { name: 'beginOpenAirspacePhase', since: 1_000,
    timeoutMs: 60, pollMs: 5 }), error => {
    assert.equal(error.name, 'AssertionError');
    assert.match(error.message, /quellon-explorer/);
    assert.match(error.message, /1100/);
    return true;
  });
});

test('a rewritten open event or turn phase after every reply is a named failure', () => {
  const phase = { turn: 2, airspace: { state: 'lifted', pressAccess: true }, openAirspaceEndsAt: '2026-12-10T00:10:00.000Z' };
  const event = { type: 'airspace-opened', serverTime: '2026-12-10T00:00:00.000Z', transition: 'restricted-to-lifted' };
  assert.equal(singleOpenCommitProblem({ firstEvent: event, laterEvent: { ...event }, liftedPhase: phase,
    laterPhase: structuredClone(phase) }), null);
  assert.match(singleOpenCommitProblem({ firstEvent: event, laterEvent: { ...event, serverTime: '2026-12-10T00:00:01.000Z' },
    liftedPhase: phase, laterPhase: phase }), /serverTime/);
  assert.match(singleOpenCommitProblem({ firstEvent: event, laterEvent: event, liftedPhase: phase,
    laterPhase: { ...phase, openAirspaceEndsAt: '2026-12-10T00:10:01.000Z' } }), /turnPhase/);
  assert.match(singleOpenCommitProblem({ firstEvent: undefined, laterEvent: event, liftedPhase: phase, laterPhase: phase }),
    /no airspace-opened event/);
});

// #530 review N4: the evidence records when the lift was seen and when the handoff began, and warns,
// without failing, when the first recorded success lags the lift by more than a few seconds.
test('the lift-to-reply lag is recorded, with a warning only above the bound', () => {
  const replies = [{ member: 'a', at: 10_400, httpStatus: 409 }, { member: 'b', at: 10_900, httpStatus: 200 }];
  assert.deepEqual(liftReplyLag({ handoffStart: 1_000, liftObservedAt: 10_000, replies }),
    { handoffStart: 1_000, liftObservedAt: 10_000, firstSuccessAt: 10_900, lagMs: 900, warning: null });
  const slow = liftReplyLag({ handoffStart: 1_000, liftObservedAt: 10_000, replies: [{ member: 'b', at: 16_000, httpStatus: 200 }] });
  assert.equal(slow.lagMs, 6_000);
  assert.match(slow.warning, /6000 ms/);
});

// #530 review N1 and N2: the Blacksmith render shows its stale-repair recovery against an emulator
// row. The reply to a stale repair must reach the page while its live listener still shows the older
// projection, as on a slow listener. A proxy in front of the Firestore emulator holds what the server
// sends while paused, with the connection open (no error, so no demotion), and delivers it in order
// on resume; what the page sends always reaches the server.
test('a paused proxy holds the server\'s bytes without closing the connection, then delivers them in order', async () => {
  const net = await import('node:net');
  const received = [];
  const upstream = net.createServer(socket => {
    socket.write('hello;');
    socket.on('data', chunk => {
      received.push(chunk.toString());
      socket.write('pong-1;');
      socket.write('pong-2;');
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const proxy = await startPausableProxy({ upstreamPort: upstream.address().port });
  const client = net.connect(proxy.port, '127.0.0.1');
  let seen = '';
  let closed = false;
  client.on('data', chunk => { seen += chunk.toString(); });
  client.on('close', () => { closed = true; });
  try {
    const until = async (description, ready) => {
      const deadline = Date.now() + 2_000;
      while (!ready()) {
        if (Date.now() > deadline) throw new Error(`Timed out: ${description}`);
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    };
    await until('the greeting arrives', () => seen === 'hello;');
    proxy.pause();
    client.write('ping');
    await until('the server receives the ping while paused', () => received.join('') === 'ping');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(seen, 'hello;', 'Nothing the server sent while paused reaches the client.');
    assert.equal(closed, false, 'The held connection stays open.');
    assert.ok(proxy.heldBytes() > 0);
    proxy.resume();
    await until('the held replies arrive', () => seen === 'hello;pong-1;pong-2;');
    assert.equal(proxy.heldBytes(), 0);
  } finally {
    client.destroy();
    await proxy.close();
    await new Promise(resolve => upstream.close(resolve));
  }
});

// #530 review N-1: a missing serverTime on both reads is not "unchanged", and a second commit that
// landed before the runner's first read still shows: Firestore keeps a document's createTime when a
// later `set` overwrites it, so an event written once has createTime equal to updateTime.
test('an open event without a serverTime string is a named failure, even when both reads agree', () => {
  const phase = { turn: 2, airspace: { state: 'lifted' } };
  const event = { type: 'airspace-opened', transition: 'restricted-to-lifted' };
  assert.match(singleOpenCommitProblem({ firstEvent: event, laterEvent: { ...event }, liftedPhase: phase, laterPhase: phase }),
    /serverTime/);
  assert.match(singleOpenCommitProblem({ firstEvent: { ...event, serverTime: 5 }, laterEvent: { ...event, serverTime: 5 },
    liftedPhase: phase, laterPhase: phase }), /serverTime/);
});

test('an open event overwritten at any time after it was created is a named failure', () => {
  assert.equal(singleWriteProblem({ createTime: '2026-12-10T00:00:00.123456Z', updateTime: '2026-12-10T00:00:00.123456Z' }), null);
  assert.match(singleWriteProblem({ createTime: '2026-12-10T00:00:00.123456Z', updateTime: '2026-12-10T00:00:00.170000Z' }),
    /overwritten.*00:00:00.123456Z.*00:00:00.170000Z/);
  assert.match(singleWriteProblem({ createTime: undefined, updateTime: undefined }), /write times/);
  assert.match(singleWriteProblem(undefined), /write times/);
});

// #530 review R2-1: the Blacksmith render's hold on current-member reads is capped at 12 s, so a held
// read is never timed out by the app. If the cap, not the runner, released the hold, the checks that
// ran "while held" may have run after the read was delivered, so they prove nothing.
const manualTimer = () => {
  const timers = [];
  return { timers, setTimer: (run, ms) => { const timer = { run, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; } };
};

test('a member-read hold that its cap released is a named problem; one the runner released is not', async () => {
  const capped = manualTimer();
  const hold = memberReadHold({ capMs: 12_000, setTimer: capped.setTimer, clearTimer: capped.clearTimer });
  assert.equal(capped.timers[0].ms, 12_000);
  assert.equal(hold.capProblem(), null, 'Nothing has released the hold yet.');
  capped.timers[0].run();
  await hold.released;
  assert.match(hold.capProblem(), /12 s cap released/);

  const runner = manualTimer();
  const released = memberReadHold({ capMs: 12_000, setTimer: runner.setTimer, clearTimer: runner.clearTimer });
  released.release();
  await released.released;
  assert.equal(runner.timers[0].cleared, true, 'Releasing the hold clears its cap.');
  assert.equal(released.capProblem(), null);
});

// #530 review R2-2: the wait for a held read carrying the newer revision names what every held read
// carried, null for a reply that could not be parsed.
test('the held-read timeout names the revision each held read carried, null for one that could not be parsed', () => {
  const quiet = manualTimer();
  const hold = memberReadHold({ capMs: 12_000, setTimer: quiet.setTimer, clearTimer: quiet.clearTimer });
  hold.serverRevision = 4;
  hold.seen(3);
  hold.seen(null);
  hold.seen(0);
  const message = hold.waitMessage(11_000);
  assert.match(message, /repair revision 4/);
  assert.match(message, /within 11 s/);
  assert.match(message, /3 reads seen, carrying revisions \[3,null,0\]/);
});

// #530 (0.6.1 proof gap): the PC10.3 reconnect runner passed all three subtests, then its teardown hung
// for 30 minutes and 3.5 hours, with member navigation reads still running in the Functions emulator
// while the session was deleted. A teardown step that does not finish is a named failure, not a hang.
test('a teardown whose steps all finished is clean; a step that timed out or threw is named with its bound', () => {
  assert.equal(teardownProblem([{ name: 'browser.close', outcome: 'ok', ms: 400 }, { name: 'session cleanup', outcome: 'ok', ms: 1100 }]), null);
  const problem = teardownProblem([
    { name: 'browser.close', outcome: 'ok', ms: 400 },
    { name: 'session cleanup', outcome: 'timeout', ms: 120_004 },
    { name: 'firestore terminate', outcome: 'error', ms: 3, error: 'The client has already been terminated' },
  ]);
  assert.match(problem, /session cleanup timed out after 120004 ms/);
  assert.match(problem, /firestore terminate failed after 3 ms: The client has already been terminated/);
  assert.doesNotMatch(problem, /browser\.close/);
  assert.match(teardownProblem([]), /no teardown steps ran/);
});

// #530 (PC10.3 teardown, reproduced on demand in 0.6.2): with member navigation reads in flight, the
// emulator aborted one of recursiveDelete's deletes ("10 ABORTED: Transaction lock timeout") in a full
// 20-write batch. BulkWriter queued the retry, but flush() had already run, so the retry was never
// sent: no operation pending, 0% CPU, and recursiveDelete never settled. The cleanup must not depend on
// BulkWriter's own retries: each pass refuses them, so a failed delete fails the pass, and a later pass
// deletes what is left.
const fakeFirestore = (outcomes) => {
  const writers = [];
  return { writers, passes: () => writers.length,
    bulkWriter() {
      const writer = { closed: false, retries: undefined,
        onWriteError(handler) { writer.retries = handler({ code: 10, failedAttempts: 1 }); },
        close: async () => { writer.closed = true; } };
      writers.push(writer);
      return writer;
    },
    recursiveDelete: async (ref, writer) => {
      assert.equal(ref, 'sessions/s1');
      assert.equal(writer, writers.at(-1), 'Each pass deletes through its own writer.');
      const outcome = outcomes.shift();
      if (outcome) throw new Error(outcome);
    } };
};

test('a session tree is deleted in passes that refuse BulkWriter retries, and a failed pass is followed by another', async () => {
  const db = fakeFirestore(['1 delete failed. The last delete failed with: 10 ABORTED: Transaction lock timeout.', undefined]);
  const result = await deleteTreeInPasses(db, 'sessions/s1', { passes: 3, pauseMs: 1 });
  assert.equal(db.passes(), 2);
  assert.deepEqual(db.writers.map(writer => writer.retries), [false, false], 'No pass lets BulkWriter retry a failed delete.');
  assert.ok(db.writers.every(writer => writer.closed), 'Every pass closes its writer.');
  assert.equal(result.passes, 2);
  assert.match(result.failures[0], /pass 1: .*Transaction lock timeout/);
});

test('a session tree still not deleted after the last pass is a named failure', async () => {
  const db = fakeFirestore(['10 ABORTED', '10 ABORTED']);
  await assert.rejects(deleteTreeInPasses(db, 'sessions/s1', { passes: 2, pauseMs: 1 }),
    /sessions\/s1 was not deleted after 2 passes: pass 1: 10 ABORTED; pass 2: 10 ABORTED/);
});

// 0.6.3 (#530 items 8 and 9; 530-flake N1 and N2): the PC10.3 teardown helpers live with the casting
// session. A delete that reports success but leaves the session tree behind is a failure; the run's
// exit code is set inside the after hook's finally, so an evidence-write error cannot skip it; and
// every PC10.3 browser runner deletes its session through them, never through recursiveDelete with
// BulkWriter's own retries.
const castingSession = await import('./pc10-3-casting-session.mjs');

const sessionRef = ({ exists = false, collections = [] } = {}) => ({ path: 'sessions/s1',
  get: async () => ({ exists }), listCollections: async () => collections.map(id => ({ id })) });
const deletingFirestore = (outcomes) => ({ writers: [],
  bulkWriter() {
    const writer = { onWriteError(handler) { writer.retries = handler({ code: 10, failedAttempts: 1 }); }, close: async () => {} };
    this.writers.push(writer);
    return writer;
  },
  // A planted lost retry: a writer that lets BulkWriter retry never settles, as in 0.6.2.
  recursiveDelete(ref, writer) {
    if (!writer || writer.retries !== false) return new Promise(() => {});
    const outcome = outcomes.shift();
    return outcome ? Promise.reject(new Error(outcome)) : Promise.resolve();
  } });

test('the casting session owns the PC10.3 teardown helpers, and the runner checks still export them', () => {
  assert.equal(typeof castingSession.deleteTreeInPasses, 'function');
  assert.equal(typeof castingSession.teardownProblem, 'function');
  assert.equal(deleteTreeInPasses, castingSession.deleteTreeInPasses);
  assert.equal(teardownProblem, castingSession.teardownProblem);
});

test('a session tree delete that loses a retry is finished by a later pass, and the tree is checked empty', async () => {
  const db = deletingFirestore(['10 ABORTED: Transaction lock timeout', undefined]);
  const result = await castingSession.deleteSessionTree(db, sessionRef(), { passes: 3, pauseMs: 1 });
  assert.equal(result.passes, 2);
  assert.deepEqual(db.writers.map(writer => writer.retries), [false, false]);
  assert.deepEqual(result.left, { exists: false, collections: [] });
});

test('a session tree delete that reports success but leaves the session or a subcollection is a named failure', async () => {
  await assert.rejects(castingSession.deleteSessionTree(deletingFirestore([undefined]), sessionRef({ exists: true }), { pauseMs: 1 }),
    /sessions\/s1 still exists after its delete/);
  await assert.rejects(castingSession.deleteSessionTree(deletingFirestore([undefined]),
    sessionRef({ collections: ['players', 'events'] }), { pauseMs: 1 }), /sessions\/s1 still has players, events after its delete/);
});

test('settling a teardown sets the exit code and arms an exit when a step did not finish, and leaves a clean run alone', () => {
  const exits = [];
  const host = { exitCode: undefined, exit: code => exits.push(code) };
  const timers = [];
  const setTimer = (run, ms) => { timers.push(ms); run(); return { unref() {} }; };
  assert.equal(castingSession.settleTeardown([{ name: 'session cleanup', outcome: 'ok', ms: 5 }], { host, setTimer }), null);
  assert.equal(host.exitCode, undefined);
  const problem = castingSession.settleTeardown([{ name: 'session cleanup', outcome: 'timeout', ms: 60_001 }], { host, setTimer });
  assert.match(problem, /session cleanup timed out after 60001 ms/);
  assert.equal(host.exitCode, 1);
  assert.deepEqual(timers, [10_000]);
  assert.deepEqual(exits, [1]);
});

test('every PC10.3 browser runner and the casting session delete the session through the bounded helpers', async () => {
  const { readFile } = await import('node:fs/promises');
  const runners = ['reconnect', 'station-loss', 'attack-reconnect', 'all-player-disconnect', 'mission-reconnect', 'role-reassignment'];
  const problems = [];
  for (const runner of runners) {
    const source = await readFile(new URL(`./test-pc10-3-${runner}.emulator.mjs`, import.meta.url), 'utf8');
    if (/recursiveDelete\(/.test(source)) problems.push(`${runner} calls recursiveDelete itself`);
    if (!/\bboundedTeardown\(/.test(source)) problems.push(`${runner} does not bound its teardown steps`);
    if (!/\bsettleTeardown\(/.test(source)) problems.push(`${runner} does not settle its teardown inside the finally`);
    if (!/\bdeleteSessionTree\(|\bf\?\.cleanup\(\)/.test(source)) problems.push(`${runner} does not delete its session tree in passes`);
    const finallyBlock = source.slice(source.indexOf('} finally {', source.indexOf('after(async')));
    if (!/settleTeardown\(/.test(finallyBlock.slice(0, finallyBlock.indexOf('\n      }\n')))) {
      problems.push(`${runner} settles its teardown outside the after hook's finally`);
    }
  }
  const casting = await readFile(new URL('./pc10-3-casting-session.mjs', import.meta.url), 'utf8');
  if (/db\.recursiveDelete\(session\)/.test(casting)) problems.push('the casting session deletes with BulkWriter retries');
  assert.deepEqual(problems, []);
});

// 0.6.4 (#530, 0.6.3 release F4): PC10.8 Capybara sparse exceeded its 2 s resumed-window allowance
// while resumeSession took 2 to 3 s, and recorded nothing before asserting, so the overshoot was never
// known. The resume figures are recorded first; the allowance itself is unchanged.
test('the resumed window record names the shift and the overshoot past the held remainder and its allowance', async () => {
  const { resumedWindowRecord } = await import('./native-runner-checks.mjs');
  const record = resumedWindowRecord({ teamPhaseEndsAt: '2026-12-12T10:00:00.000Z', resumedTeamPhaseEndsAt: '2026-12-12T10:01:42.500Z',
    healedAt: Date.parse('2026-12-12T10:00:10.000Z'), remainingMs: 90_000, allowanceMs: 2_000 });
  assert.deepEqual(record, { shiftMs: 102_500, resumedWindowMs: 92_500, remainingMs: 90_000, allowanceMs: 2_000,
    overshootMs: 500, withinAllowance: false, resumedTeamPhaseEndsAt: '2026-12-12T10:01:42.500Z' });
  assert.equal(resumedWindowRecord({ teamPhaseEndsAt: '2026-12-12T10:00:00.000Z', resumedTeamPhaseEndsAt: '2026-12-12T10:01:41.000Z',
    healedAt: Date.parse('2026-12-12T10:00:10.000Z'), remainingMs: 90_000, allowanceMs: 2_000 }).overshootMs, 0);
});

test('the Capybara sparse runner records the resume figures before it asserts the allowance', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./test-pc10-8-capybara-sparse.emulator.mjs', import.meta.url), 'utf8');
  const recorded = source.indexOf('evidence.resume = resumedWindowRecord(');
  const asserted = source.indexOf("'The resumed window is the held remainder, not a restart.'");
  assert.ok(recorded > 0, 'The runner records the resume with resumedWindowRecord.');
  assert.ok(asserted > recorded, 'The record is written before the allowance is asserted.');
});

// 0.6.4 (#530, NAW N6): node:test (Node 22) reports a throwing describe-level after hook as "not ok"
// and still exits 0. In each PC10.3 browser runner the main evidence write sits in the after hook's
// try; if it threw while the teardown was clean, the run exited 0 with no evidence file. Each hook
// sets the exit code before rethrowing.
test('every PC10.3 browser runner fails the run when its after hook cannot write its evidence', async () => {
  const { readFile } = await import('node:fs/promises');
  const runners = ['reconnect', 'station-loss', 'attack-reconnect', 'all-player-disconnect', 'mission-reconnect', 'role-reassignment'];
  const problems = [];
  for (const runner of runners) {
    const source = await readFile(new URL(`./test-pc10-3-${runner}.emulator.mjs`, import.meta.url), 'utf8');
    const hook = source.slice(source.indexOf('after(async'));
    const body = hook.slice(0, hook.indexOf('} finally {'));
    if (!/writeFile\(/.test(body)) problems.push(`${runner}: no evidence write before the finally`);
    if (!/\} catch \(error\) \{\s*process\.exitCode = 1;\s*throw error;\s*$/.test(body)) {
      problems.push(`${runner}: the evidence write does not set the exit code before rethrowing`);
    }
  }
  assert.deepEqual(problems, []);
});

// 0.6.4 (#530, #596 lane follow-up 5): PC10.7 Battle Sheet Admiral read the facilitator summary once,
// right after the launches, and once found it still null (a race with the summary trigger). It waits
// for the summary to name the Battle Sheet operator, then asserts that it is the Admiral.
test('the PC10.7 Battle Sheet runner waits for the facilitator summary before it asserts the operator', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./test-pc10-7-battlesheet-admiral.emulator.mjs', import.meta.url), 'utf8');
  const waited = source.search(/await driver\.until\(\s*s\s*=>\s*s\?\.decisionSummary\?\.battleSheetOperator/);
  const asserted = source.indexOf("'The facilitator summary names the Admiral.'");
  assert.ok(waited > 0, 'The runner waits for the summary to name an operator.');
  assert.ok(asserted > waited, 'The operator is asserted after the wait.');
});
