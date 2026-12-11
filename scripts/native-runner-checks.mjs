// #530 (0.6.0 S9 follow-ups): native runner checks that fail as named assertions with evidence,
// and never race the browser's own record of a reply.
import { AssertionError } from 'node:assert';
import { connect, createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

/**
 * PC09 authenticated recovery: the Executive Officer's member read must carry the Maliades state,
 * and it must not carry dice rolls. Returns null when the read meets both, or the failure to report.
 */
export function maliadesMemberReadProblem(member) {
  const session = member?.session;
  if (!session || typeof session !== 'object') return 'The member read returned no session.';
  if (session.maliadesState === undefined) {
    return 'The member read carries no maliadesState, so the Maliades durability allowlist cannot be checked.';
  }
  if (JSON.stringify(session.maliadesState).includes('rolls')) return 'The member maliadesState discloses dice rolls.';
  return null;
}

/**
 * Wait until at least one member's browser has recorded a 200 reply to `name`, sent at or after
 * `since`. Two members can call at once; their transactions contend, and the session can show the
 * result before either browser records its reply, so a single read of the replies races. Either
 * member may be the one that succeeds. Fails with the replies seen if none succeeds in time.
 */
export async function awaitRecordedSuccess(members, { name, since, timeoutMs = 60_000, pollMs = 250 }) {
  const read = () => members.flatMap(member => member.callableResponses
    .filter(reply => reply.name === name && reply.at >= since)
    .map(reply => ({ member: member.label, at: reply.at, httpStatus: reply.httpStatus, error: reply.error ?? null })));
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const replies = read();
    const openedBy = replies.filter(reply => reply.httpStatus === 200).map(reply => reply.member);
    if (openedBy.length > 0) return { openedBy, replies };
    if (Date.now() >= deadline) {
      throw new AssertionError({ message: `No returning member recorded a 200 reply to ${name} within ${timeoutMs} ms ` +
        `of the check; replies seen: ${JSON.stringify(replies)}` });
    }
    await delay(pollMs);
  }
}

/**
 * PC09 (review N9): fail the Maliades member-read claim as its named assertion. `recordDiagnostics`
 * runs only for a failing read and gets the problem; if it throws (a Firestore read or a file write),
 * the assertion still names the problem, with the diagnostics error beside it.
 */
export async function assertMaliadesMemberRead(member, { recordDiagnostics }) {
  const problem = maliadesMemberReadProblem(member);
  if (!problem) return;
  let diagnosticsError = null;
  try { await recordDiagnostics(problem); } catch (error) { diagnosticsError = error; }
  throw new AssertionError({ message: diagnosticsError
    ? `${problem} (The diagnostics could not be recorded: ${diagnosticsError.message ?? diagnosticsError})`
    : problem });
}

/**
 * Write a runner's failure record. A state read or private-state write that fails is recorded beside
 * the failure and never stops `paths.failure` from carrying `error.message`.
 */
export async function recordRunnerFailure({ error, readState, writeJson, paths, fields = () => ({}) }) {
  let state, stateReadError = null, privateStateWriteError = null;
  try { state = await readState(); } catch (cause) { stateReadError = String(cause?.message ?? cause); }
  if (state) {
    try { await writeJson(paths.privateState, { state }); } catch (cause) {
      privateStateWriteError = String(cause?.message ?? cause);
    }
  }
  await writeJson(paths.failure, { message: error?.message ?? String(error), ...fields(state),
    stateReadError, privateStateWriteError });
  return state;
}

/**
 * PC09 (review N10): P.D.F. Short Range destroys a fighter only on a die of 1 or 2. True only when
 * the wing recorded no loss and the range receipt holds at least one P.D.F. Short die, every one of
 * which spared its fighter: the server's own dice explain the zero. Anything else is a failure.
 */
export function pdfShortDiceSparedEveryFighter({ losses, shortReceipt }) {
  const dice = (shortReceipt?.dice ?? []).filter(die => typeof die?.actionId === 'string' &&
    die.actionId.startsWith('pdf-escort-wing-short-'));
  return losses === 0 && dice.length > 0 && dice.every(die => Array.isArray(die.rolls) && die.rolls.length === 1 &&
    Number.isSafeInteger(die.rolls[0]) && die.rolls[0] >= 3 && die.rolls[0] <= 6);
}

/**
 * PC10.3 (review N3): wait until every `name` request each member's browser sent at or after `since`
 * has its recorded reply (a reply carries the time its request was sent as `sentAt`). Fails with the
 * unanswered requests after `timeoutMs`.
 */
export async function awaitRequestsAnswered(members, { name, since, timeoutMs = 60_000, pollMs = 250 }) {
  const read = () => members.map(member => {
    const requests = member.callableRequests.filter(request => request.name === name && request.at >= since)
      .map(request => request.at);
    const answered = member.callableResponses.filter(reply => reply.name === name && Number.isFinite(reply.sentAt) &&
      reply.sentAt >= since).map(reply => reply.sentAt);
    const unanswered = [...requests];
    for (const sentAt of answered) {
      const index = unanswered.indexOf(sentAt);
      if (index !== -1) unanswered.splice(index, 1);
    }
    return { member: member.label, requests, unanswered };
  });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = read();
    if (state.every(entry => entry.unanswered.length === 0)) {
      return { requests: state.flatMap(entry => entry.requests.map(at => ({ member: entry.member, at }))) };
    }
    if (Date.now() >= deadline) {
      throw new AssertionError({ message: `Some ${name} requests sent since ${since} had no recorded reply within ` +
        `${timeoutMs} ms: ${JSON.stringify(state.filter(entry => entry.unanswered.length > 0))}` });
    }
    await delay(pollMs);
  }
}

/**
 * PC10.3 (review N3): after every open request has its reply, the per-turn open event must still
 * carry the serverTime first observed, and the turn phase must be the one observed at the lift. A
 * second commit of the transition in the same turn rewrites both. Returns null, or the failure.
 */
export function singleOpenCommitProblem({ firstEvent, laterEvent, liftedPhase, laterPhase }) {
  if (!firstEvent || !laterEvent) return 'There is no airspace-opened event for this turn to compare.';
  if (typeof firstEvent.serverTime !== 'string' || typeof laterEvent.serverTime !== 'string') {
    return `The airspace-opened event has no serverTime string to compare (${JSON.stringify(firstEvent.serverTime)}, ` +
      `${JSON.stringify(laterEvent.serverTime)}).`;
  }
  if (firstEvent.serverTime !== laterEvent.serverTime) {
    return `The airspace-opened event was rewritten: serverTime ${firstEvent.serverTime} became ${laterEvent.serverTime}.`;
  }
  if (!isDeepStrictEqual(liftedPhase, laterPhase)) {
    return `The turnPhase was rewritten after the lift: ${JSON.stringify(liftedPhase)} became ${JSON.stringify(laterPhase)}.`;
  }
  return null;
}

/**
 * PC10.3 (review N-1): the open event was written once. Firestore keeps a document's create time when
 * a later `set` overwrites it, so any second commit, even one before the runner's first read, leaves
 * the update time later than the create time. Give both as exact strings (seconds.nanoseconds).
 */
export function singleWriteProblem(times) {
  const { createTime, updateTime } = times ?? {};
  if (typeof createTime !== 'string' || typeof updateTime !== 'string') {
    return 'The airspace-opened event has no write times to compare.';
  }
  return createTime === updateTime ? null
    : `The airspace-opened event was overwritten after it was created: createTime ${createTime}, updateTime ${updateTime}.`;
}

/**
 * PC10.3 (review N4): how long after the lift was observed the first recorded success arrived. A lag
 * above `warnAboveMs` is a warning for the evidence, never a failure.
 */
export function liftReplyLag({ handoffStart, liftObservedAt, replies, warnAboveMs = 5_000 }) {
  const successes = replies.filter(reply => reply.httpStatus === 200).map(reply => reply.at);
  const firstSuccessAt = successes.length ? Math.min(...successes) : null;
  const lagMs = firstSuccessAt === null ? null : firstSuccessAt - liftObservedAt;
  return { handoffStart, liftObservedAt, firstSuccessAt, lagMs,
    warning: lagMs !== null && lagMs > warnAboveMs
      ? `The first recorded beginOpenAirspacePhase success came ${lagMs} ms after the lift was observed ` +
        `(more than ${warnAboveMs} ms).` : null };
}

/**
 * Render checks (review N1 and N2): a TCP proxy to `upstreamPort` whose server-to-client bytes can be
 * held. While paused, everything the server sends is kept, in order, with every connection left open,
 * so the client sees a quiet listener rather than an error; `resume` delivers it. What the client
 * sends always reaches the server.
 */
export async function startPausableProxy({ upstreamPort, host = '127.0.0.1' }) {
  let paused = false;
  const pipes = new Set();
  const server = createServer(client => {
    const upstream = connect(upstreamPort, host);
    const pipe = { client, upstream, held: [] };
    pipes.add(pipe);
    client.on('data', chunk => upstream.write(chunk));
    upstream.on('data', chunk => { if (paused || pipe.held.length) pipe.held.push(chunk); else client.write(chunk); });
    const end = () => { pipes.delete(pipe); client.destroy(); upstream.destroy(); };
    client.on('close', end);
    upstream.on('close', () => { if (!pipe.held.length) end(); else pipe.closeAfterFlush = true; });
    client.on('error', end);
    upstream.on('error', end);
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolvePromise);
  });
  return {
    port: server.address().port,
    pause() { paused = true; },
    resume() {
      paused = false;
      for (const pipe of pipes) {
        for (const chunk of pipe.held.splice(0)) pipe.client.write(chunk);
        if (pipe.closeAfterFlush) pipe.client.end();
      }
    },
    heldBytes: () => [...pipes].reduce((sum, pipe) => sum + pipe.held.reduce((total, chunk) => total + chunk.length, 0), 0),
    close: () => new Promise(resolvePromise => {
      for (const pipe of pipes) { pipe.client.destroy(); pipe.upstream.destroy(); }
      server.close(() => resolvePromise());
    }),
  };
}

/**
 * Blacksmith render (review R2-1 and R2-2): the hold on a member's current-member reads. `committed`
 * settles once the runner knows the server's newer repair revision (`serverRevision`); `released`
 * settles when the runner releases the hold, or when its cap does, so a held read never reaches the
 * app's own read timeout. `seen` records the repair revision each held read carried (null when its
 * reply could not be parsed). `capProblem` names a release by the cap, after which checks made "while
 * held" prove nothing; `waitMessage` names what every held read carried.
 */
export function memberReadHold({ capMs, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let markCommitted, markReleased, capFired = false;
  const revisions = [];
  const hold = {
    serverRevision: Infinity,
    newer: [],
    revisions,
    committed: new Promise(resolvePromise => { markCommitted = resolvePromise; }),
    released: new Promise(resolvePromise => { markReleased = resolvePromise; }),
    commit: () => markCommitted(),
    release: () => { clearTimer(cap); markReleased(); },
    seen: revision => { revisions.push(revision); },
    capProblem: () => capFired
      ? `the ${capMs / 1000} s cap released the held member reads before the checks made while they were held had finished`
      : null,
    waitMessage: withinMs => `No current-member read carrying repair revision ${hold.serverRevision} was held within `
      + `${withinMs / 1000} s of the hold starting (${revisions.length} reads seen, carrying revisions ${JSON.stringify(revisions)}).`,
  };
  const cap = setTimer(() => { capFired = true; markReleased(); }, capMs);
  return hold;
}

/**
 * PC10.3 reconnect teardown (#530, the 0.6.1 proof gap): null when every bounded teardown step
 * (`boundedTeardown` in proof-teardown.mjs) finished, or the failure naming each step that timed out
 * or threw, with how long it ran.
 */
export function teardownProblem(report) {
  if (!Array.isArray(report) || report.length === 0) return 'no teardown steps ran';
  const stalled = report.filter(step => step.outcome !== 'ok').map(step => step.outcome === 'timeout'
    ? `${step.name} timed out after ${step.ms} ms`
    : `${step.name} failed after ${step.ms} ms${step.error ? `: ${step.error}` : ''}`);
  return stalled.length ? `Teardown did not finish: ${stalled.join('; ')}.` : null;
}

/**
 * PC10.3 reconnect teardown: wait until every callable request each member's browser sent has its
 * reply (`callableResponses`, matched by `sentAt`) or its failure (`callableFailures`) recorded, so no
 * browser read is still running on the server when the session is deleted. Fails naming the open
 * requests after `timeoutMs`.
 */
export async function awaitBrowsersQuiet(members, { timeoutMs = 60_000, pollMs = 250 } = {}) {
  const read = () => members.map(member => {
    const open = member.callableRequests.map(request => ({ name: request.name, at: request.at }));
    for (const closed of [...member.callableResponses, ...(member.callableFailures ?? [])]) {
      const index = open.findIndex(request => request.name === closed.name && request.at === closed.sentAt);
      if (index !== -1) open.splice(index, 1);
    }
    return { member: member.label, requests: member.callableRequests.length, open };
  });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = read();
    if (state.every(entry => entry.open.length === 0)) {
      return { requests: state.reduce((sum, entry) => sum + entry.requests, 0) };
    }
    if (Date.now() >= deadline) {
      throw new AssertionError({ message: `Browser callable requests were still open after ${timeoutMs} ms: ` +
        `${JSON.stringify(state.filter(entry => entry.open.length > 0).map(({ member, open }) => ({ member, open })))}` });
    }
    await delay(pollMs);
  }
}

/**
 * PC10.3 reconnect teardown (#530): delete `ref` and everything under it in up to `passes` passes of
 * `recursiveDelete`, each through its own BulkWriter that refuses to retry a failed write. With
 * firebase-admin's own retries, a delete the emulator aborted (lock timeout) in a full batch was
 * re-queued after flush() had run and never sent, so recursiveDelete never settled. Here a failed
 * delete fails its pass; after `pauseMs` the next pass finds and deletes whatever is left. Fails naming
 * every pass's error when the last pass fails.
 */
export async function deleteTreeInPasses(db, ref, { passes = 5, pauseMs = 2_000 } = {}) {
  const failures = [];
  for (let pass = 1; pass <= passes; pass += 1) {
    const writer = db.bulkWriter();
    writer.onWriteError(() => false);
    try {
      await db.recursiveDelete(ref, writer);
      return { passes: pass, failures };
    } catch (error) {
      failures.push(`pass ${pass}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await writer.close().catch(() => {});
    }
    if (pass < passes) await delay(pauseMs);
  }
  const path = typeof ref === 'string' ? ref : ref.path;
  throw new AssertionError({ message: `${path} was not deleted after ${passes} passes: ${failures.join('; ')}` });
}
