// #610: a native proof's teardown is bounded and always stops the dev server it
// started, even when an earlier step (for example the session's recursive
// delete) never settles.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { boundedTeardown, stopProcessGroup } from './proof-teardown.mjs';

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

test('a step that never settles is abandoned at its bound and the later steps still run', async () => {
  const ran = [];
  const started = Date.now();
  const report = await boundedTeardown([
    { name: 'recursiveDelete', timeoutMs: 50, run: () => new Promise(() => {}) },
    { name: 'throws', timeoutMs: 50, run: async () => { ran.push('throws'); throw new Error('close failed'); } },
    { name: 'stop dev server', timeoutMs: 50, run: async () => { ran.push('stop'); } },
  ]);
  assert.ok(Date.now() - started < 1_000, 'The hung step is abandoned at its bound.');
  assert.deepEqual(ran, ['throws', 'stop']);
  assert.deepEqual(report.map(({ name, outcome }) => [name, outcome]), [
    ['recursiveDelete', 'timeout'], ['throws', 'error'], ['stop dev server', 'ok'],
  ]);
  assert.match(report[1].error, /close failed/);
});

test('a dev server process group that ignores SIGTERM is killed', { skip: process.platform === 'win32' }, async () => {
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"],
    { detached: true, stdio: 'ignore' });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.ok(alive(child.pid));

  const result = await stopProcessGroup(child, { graceMs: 200, killMs: 2_000 });

  assert.equal(result.exited, true);
  assert.equal(result.signal, 'SIGKILL');
  assert.equal(alive(child.pid), false, 'No orphan is left holding the port.');
});
