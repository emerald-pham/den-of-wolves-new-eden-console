// #610: bounded teardown for native emulator proofs. A proof's after() hook
// must finish, and must stop the dev server it started, even when an earlier
// step (a browser close, the session's recursive delete) never settles.
import { setTimeout as delay } from 'node:timers/promises';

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
