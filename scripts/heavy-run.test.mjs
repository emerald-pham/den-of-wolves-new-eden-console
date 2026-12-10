// #530: one committed command waits for a free heavy-run slot and a one-minute load under the
// limit, runs the suite at low priority and releases the slot on every exit, so a lane makes one
// call instead of polling `uptime` and `sleep` by hand.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { runHeavy } from './heavy-run.mjs';

const CLI = fileURLToPath(new URL('./heavy-run.mjs', import.meta.url));
const fixtures = [];
after(() => { for (const dir of fixtures) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'dow-heavy-run-'));
  fixtures.push(dir);
  const slotsDir = join(dir, 'slots');
  mkdirSync(slotsDir);
  return { dir, slotsDir };
}

/** A node one-liner as the heavy command. */
const nodeCommand = (source, ...args) => ({ command: process.execPath, args: ['-e', source, ...args] });
const quiet = () => {};

async function until(description, ready, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ready()) return;
    await delay(20);
  }
  throw new Error(`Timed out: ${description}`);
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

test('runs the command at the lowest priority while holding a labelled slot, then releases it', async () => {
  const { dir, slotsDir } = fixture();
  const out = join(dir, 'out.json');
  const code = await runHeavy({
    ...nodeCommand(`const fs = require('node:fs'), os = require('node:os');
      const slots = fs.readdirSync(process.argv[1]);
      fs.writeFileSync(process.argv[2], JSON.stringify({ priority: os.getPriority(), slots,
        owner: fs.readFileSync(process.argv[1] + '/' + slots[0] + '/owner', 'utf8') }));`, slotsDir, out),
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-x full npm test', readLoad: () => 1, log: quiet,
  });
  assert.equal(code, 0);
  const seen = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(seen.priority, 19, 'The suite runs under nice 19.');
  assert.deepEqual(seen.slots, ['slot-1'], 'The run held exactly one slot.');
  assert.match(seen.owner, /^lane-x full npm test /, 'The slot names its owner.');
  assert.deepEqual(readdirSync(slotsDir), [], 'The slot is released after a passing run.');
});

test('waits while every slot is taken, never touches another lane\'s slot, and runs once one is freed', async () => {
  const { dir, slotsDir } = fixture();
  for (const slot of ['slot-1', 'slot-2']) {
    mkdirSync(join(slotsDir, slot));
    writeFileSync(join(slotsDir, slot, 'owner'), `other lane ${slot}\n`);
  }
  const out = join(dir, 'ran');
  const run = runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, out),
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-y', readLoad: () => 1, log: quiet });
  await delay(300);
  assert.equal(existsSync(out), false, 'Nothing runs while both slots are taken.');
  rmSync(join(slotsDir, 'slot-2'), { recursive: true });
  assert.equal(await run, 0);
  assert.equal(existsSync(out), true);
  assert.deepEqual(readdirSync(slotsDir), ['slot-1'], 'The other lane\'s slot is untouched and ours is gone.');
  assert.equal(readFileSync(join(slotsDir, 'slot-1', 'owner'), 'utf8'), 'other lane slot-1\n');
});

test('waits until the one-minute load is under the limit before it starts the command', async () => {
  const { dir, slotsDir } = fixture();
  const out = join(dir, 'ran');
  const loads = [12, 8, 7.9];
  const readings = [];
  const code = await runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, out),
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-z', log: quiet,
    readLoad: () => {
      readings.push({ started: existsSync(out), slotHeld: readdirSync(slotsDir).length === 1 });
      return loads.shift() ?? 1;
    } });
  assert.equal(code, 0);
  assert.equal(readings.length, 3, 'A load of 12, then exactly 8, are both too high; 7.9 starts the run.');
  assert.deepEqual(readings.map(r => r.started), [false, false, false], 'The command starts only after the load drops.');
  assert.deepEqual(readings.map(r => r.slotHeld), [true, true, true], 'The slot is held while waiting for the load.');
  assert.equal(existsSync(out), true);
  assert.deepEqual(readdirSync(slotsDir), []);
});

test('releases the slot after a failing run and returns the suite\'s own exit code', async () => {
  const { slotsDir } = fixture();
  const code = await runHeavy({ ...nodeCommand('process.exit(3)'),
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-f', readLoad: () => 1, log: quiet });
  assert.equal(code, 3);
  assert.deepEqual(readdirSync(slotsDir), [], 'A failure still releases the slot.');
});

test('releases the slot when the command cannot start', async () => {
  const { dir, slotsDir } = fixture();
  const code = await runHeavy({ command: join(dir, 'no-such-command'), args: [],
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-m', readLoad: () => 1, log: quiet });
  assert.notEqual(code, 0);
  assert.deepEqual(readdirSync(slotsDir), []);
});

test('an interrupt during the run stops the suite, releases the slot and exits 130', async () => {
  const { dir, slotsDir } = fixture();
  const pidFile = join(dir, 'child.pid');
  const wrapper = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--label', 'lane-i', '--max-load', '1000',
    '--poll-seconds', '0.02', '--', process.execPath, '-e',
    `require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);`, pidFile],
  { stdio: 'ignore' });
  const exited = new Promise(resolve => wrapper.on('exit', (code, signal) => resolve({ code, signal })));
  await until('the suite starts', () => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '');
  const childPid = Number(readFileSync(pidFile, 'utf8'));
  assert.equal(readdirSync(slotsDir).length, 1, 'The slot is held while the suite runs.');
  wrapper.kill('SIGINT');
  assert.deepEqual(await exited, { code: 130, signal: null });
  assert.deepEqual(readdirSync(slotsDir), [], 'An interrupt releases the slot.');
  await until('the interrupted suite exits', () => !processAlive(childPid));
});

test('an interrupt while waiting for a slot exits without running and leaves other lanes\' slots alone', async () => {
  const { dir, slotsDir } = fixture();
  for (const slot of ['slot-1', 'slot-2']) mkdirSync(join(slotsDir, slot));
  const out = join(dir, 'ran');
  const wrapper = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--label', 'lane-w', '--max-load', '1000',
    '--poll-seconds', '0.02', '--', process.execPath, '-e', `require('node:fs').writeFileSync(process.argv[1], 'ran')`, out],
  { stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise(resolve => wrapper.on('exit', (code, signal) => resolve({ code, signal })));
  await delay(300);
  wrapper.kill('SIGTERM');
  assert.deepEqual(await exited, { code: 143, signal: null });
  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(slotsDir).sort(), ['slot-1', 'slot-2']);
});

// #530 review N7: the documented exit paths, pinned. A command that cannot start exits 127 (the code
// `nice` itself uses), and a SIGHUP stops the suite like SIGINT and SIGTERM do.
test('a command that cannot start exits 127 and releases the slot', async () => {
  const { dir, slotsDir } = fixture();
  const code = await runHeavy({ command: join(dir, 'no-such-command'), args: [],
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-127', readLoad: () => 1, log: quiet });
  assert.equal(code, 127, 'The header and the policy document exit 127 for a command that cannot start.');
  assert.deepEqual(readdirSync(slotsDir), []);
});

test('a SIGHUP during the run stops the suite, releases the slot and exits 129', async () => {
  const { dir, slotsDir } = fixture();
  const pidFile = join(dir, 'child.pid');
  const wrapper = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--label', 'lane-h', '--max-load', '1000',
    '--poll-seconds', '0.02', '--', process.execPath, '-e',
    `require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);`, pidFile],
  { stdio: 'ignore' });
  const exited = new Promise(resolve => wrapper.on('exit', (code, signal) => resolve({ code, signal })));
  await until('the suite starts', () => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '');
  const childPid = Number(readFileSync(pidFile, 'utf8'));
  assert.equal(readdirSync(slotsDir).length, 1, 'The slot is held while the suite runs.');
  wrapper.kill('SIGHUP');
  assert.deepEqual(await exited, { code: 129, signal: null });
  assert.deepEqual(readdirSync(slotsDir), [], 'A hangup releases the slot.');
  await until('the hung-up suite exits', () => !processAlive(childPid));
});
