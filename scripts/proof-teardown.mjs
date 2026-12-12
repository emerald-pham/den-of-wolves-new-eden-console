// #610: bounded teardown for native emulator proofs. A proof's after() hook
// must finish, and must stop the dev server it started, even when an earlier
// step (a browser close, the session's recursive delete) never settles.
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** The file a parent names for a child's incomplete cleanup (0.6.4, #530). */
export const CLEANUP_INCOMPLETE_PATH_ENV = 'PROOF_CLEANUP_INCOMPLETE_PATH';

/**
 * Run each teardown step in order, each raced against its own bound. A step
 * that throws or times out is reported and the next step still runs; nothing
 * here throws, so a later step such as stopping the dev server always runs.
 */
export async function boundedTeardown(steps, { log = () => {} } = {}) {
  const report = [];
  for (const { name, run, timeoutMs } of steps) {
    const started = Date.now();
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
    let outcome, error;
    try {
      outcome = await Promise.race([Promise.resolve().then(run).then(() => 'ok'), timeout]);
    } catch (cause) {
      outcome = 'error';
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      clearTimeout(timer);
    }
    const entry = { name, outcome, ms: Date.now() - started, ...(error ? { error } : {}) };
    if (outcome !== 'ok') log(`teardown: ${name} ${outcome}${error ? `: ${error}` : ''} after ${entry.ms} ms`);
    report.push(entry);
  }
  return report;
}

/**
 * Stop a detached child's whole process group: SIGTERM, then SIGKILL if it has
 * not exited within `graceMs`. Returns whether it exited and the last signal.
 */
export async function stopProcessGroup(child, { graceMs = 5_000, killMs = 5_000 } = {}) {
  if (child.exitCode !== null || child.signalCode !== null) return { exited: true, signal: null };
  const exited = new Promise(resolveExit => child.once('exit', () => resolveExit(true)));
  const signal = name => {
    try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, name); } catch { /* already gone */ }
  };
  signal('SIGTERM');
  if (await Promise.race([exited, delay(graceMs, false)])) return { exited: true, signal: 'SIGTERM' };
  signal('SIGKILL');
  const killed = await Promise.race([exited, delay(killMs, false)]);
  return { exited: killed, signal: 'SIGKILL' };
}

/**
 * Null when every bounded teardown step (`boundedTeardown`) finished, or the failure naming each step
 * that timed out or threw, with how long it ran (#530; moved here from the PC10.3 casting session in
 * 0.6.4, which still exports it).
 */
export function teardownProblem(report) {
  if (!Array.isArray(report) || report.length === 0) return 'no teardown steps ran';
  const stalled = report.filter(step => step.outcome !== 'ok').map(step => step.outcome === 'timeout'
    ? `${step.name} timed out after ${step.ms} ms`
    : `${step.name} failed after ${step.ms} ms${step.error ? `: ${step.error}` : ''}`);
  return stalled.length ? `Teardown did not finish: ${stalled.join('; ')}.` : null;
}

/**
 * A runner's cleanup (0.6.4, #530; 0.6.3 release F1): run `steps` through `boundedTeardown`, each
 * raced against its own bound. When a step timed out or threw (a stalled emulator delete, a lost
 * delete), print `CLEANUP_INCOMPLETE: <problem>`, set the exit code to 1 and arm an unref'd exit, so a
 * handle the abandoned step left open cannot keep the run alive and the run never ends as a pass. Call
 * it in the runner's `finally`; a body error still propagates after it. Returns the step report and
 * the problem, or null.
 */
export async function settleCleanup(steps, {
  host = process, log = line => console.error(line), setTimer = setTimeout, exitAfterMs = 10_000, env = process.env,
} = {}) {
  const report = await boundedTeardown(steps, { log });
  const problem = teardownProblem(report);
  if (problem) {
    log(`CLEANUP_INCOMPLETE: ${problem}`);
    // A fresh-process parent (dice-precondition-retry.mjs) names this file, so an attempt that also
    // recorded a dice miss is not retried to a pass.
    if (env[CLEANUP_INCOMPLETE_PATH_ENV]) {
      await writeFile(env[CLEANUP_INCOMPLETE_PATH_ENV], `${JSON.stringify({ problem }, null, 2)}\n`).catch(error => log(String(error)));
    }
    host.exitCode = 1;
    setTimer(() => host.exit(1), exitAfterMs).unref?.();
  }
  return { report, problem };
}

/**
 * A render's teardown (0.6.4, #530, NAW N7): `settleCleanup` over `steps`, with the step report kept in
 * `evidence.teardown`. A lost step is recorded as `evidence.cleanupProblem` and turns a passing
 * `evidence.result` into `CLEANUP_INCOMPLETE: …`, so a render that calls `process.exit(0)` after a
 * pass cannot end clean; a failing result keeps its own reason. Returns the problem, or null.
 */
export async function settleRenderCleanup(evidence, steps, options = {}) {
  const { report, problem } = await settleCleanup(steps, options);
  evidence.teardown = report;
  if (problem) {
    evidence.cleanupProblem = problem;
    if (evidence.result === 'pass') evidence.result = `CLEANUP_INCOMPLETE: ${problem}`;
  }
  return problem;
}
