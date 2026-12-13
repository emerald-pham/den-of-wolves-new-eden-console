// #530: one committed command waits for a free heavy-run slot and a one-minute load under the
// limit, runs the suite at low priority and releases the slot on every exit, so a lane makes one
// call instead of polling `uptime` and `sleep` by hand.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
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

// #530 review N6: a slot whose owner was killed (SIGKILL) stays taken, and nothing removes another
// lane's slot. A waiter must therefore show the coordinator which owner is dead, and waiters must be
// served in the order they arrived.
async function deadPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => child.on('exit', resolve));
  return child.pid;
}

test('while waiting, it logs each slot\'s owner line and whether that owner process is alive', async () => {
  const { dir, slotsDir } = fixture();
  const dead = await deadPid();
  mkdirSync(join(slotsDir, 'slot-1'));
  writeFileSync(join(slotsDir, 'slot-1', 'owner'), `lane-dead full npm test 2026-12-09T00:00:00.000Z pid ${dead}\n`);
  mkdirSync(join(slotsDir, 'slot-2'));
  writeFileSync(join(slotsDir, 'slot-2', 'owner'), `lane-live rules 2026-12-09T00:00:00.000Z pid ${process.pid}\n`);
  const lines = [];
  const out = join(dir, 'ran');
  const run = runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, out),
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-v', readLoad: () => 1, log: line => lines.push(line) });
  await until('the waiter reports the slots', () => lines.some(line => line.includes('slot-2')));
  rmSync(join(slotsDir, 'slot-2'), { recursive: true });
  assert.equal(await run, 0);
  const report = lines.join('\n');
  assert.match(report, new RegExp(`slot-1: lane-dead full npm test .*pid ${dead}.*process ${dead} is not running`),
    'The dead owner is named, with its process shown as not running.');
  assert.match(report, new RegExp(`slot-2: lane-live rules .*pid ${process.pid}.*process ${process.pid} is running`),
    'A live owner is shown as running.');
  assert.doesNotMatch(report, new RegExp(`process ${process.pid} is not running`));
  assert.equal(existsSync(join(slotsDir, 'slot-1', 'owner')), true, 'The dead owner\'s slot is left for the coordinator.');
});

test('waiters are served first in, first out', async () => {
  const { dir, slotsDir } = fixture();
  mkdirSync(join(slotsDir, 'slot-1'));
  writeFileSync(join(slotsDir, 'slot-1', 'owner'), `other lane slot-1 pid ${process.pid}\n`);
  const order = join(dir, 'order');
  writeFileSync(order, '');
  const append = name => nodeCommand(`const fs = require('node:fs'); fs.appendFileSync(process.argv[1], '${name}');
    setTimeout(() => {}, 100);`, order);
  // The first waiter checks rarely and the second often, so without a queue the second would win.
  const first = runHeavy({ ...append('A'), slotsDir, slots: 1, maxLoad: 8, pollMs: 300, label: 'lane-first',
    readLoad: () => 1, log: quiet });
  await delay(100);
  const second = runHeavy({ ...append('B'), slotsDir, slots: 1, maxLoad: 8, pollMs: 10, label: 'lane-second',
    readLoad: () => 1, log: quiet });
  await delay(100);
  rmSync(join(slotsDir, 'slot-1'), { recursive: true });
  assert.deepEqual(await Promise.all([first, second]), [0, 0]);
  assert.equal(readFileSync(order, 'utf8'), 'AB', 'The earlier waiter runs first.');
  assert.deepEqual(readdirSync(slotsDir), [], 'Neither waiter leaves anything behind.');
});

test('a waiter killed while waiting does not hold up the queue', async () => {
  const { dir, slotsDir } = fixture();
  mkdirSync(join(slotsDir, 'slot-1'));
  const killed = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--slots', '1', '--label', 'lane-killed',
    '--max-load', '1000', '--poll-seconds', '0.02', '--', process.execPath, '-e', ''], { stdio: 'ignore' });
  const gone = new Promise(resolve => killed.on('exit', resolve));
  await delay(300);
  killed.kill('SIGKILL');
  await gone;
  rmSync(join(slotsDir, 'slot-1'), { recursive: true });
  const out = join(dir, 'ran');
  const started = Date.now();
  const code = await runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, out),
    slotsDir, slots: 1, maxLoad: 8, pollMs: 20, label: 'lane-after', readLoad: () => 1, log: quiet });
  assert.equal(code, 0);
  assert.equal(existsSync(out), true);
  assert.ok(Date.now() - started < 5_000, 'The dead waiter is passed over at once.');
  assert.deepEqual(readdirSync(slotsDir), []);
});

// #530 review N8: a suite's own children (Vitest workers under `npm test`, emulators under a runner)
// must stop before the slot is released, not only the process heavy-run started.
/** A suite that starts one worker, writes the worker's process number, then idles or exits. */
const suiteWithWorker = (pidFile, { suiteExits = false, workerIgnoresTerm = false } = {}) => nodeCommand(`
  const { spawn } = require('node:child_process');
  const worker = spawn(process.execPath, ['-e', ${JSON.stringify(
    `${workerIgnoresTerm ? "process.on('SIGTERM', () => {});" : ''} setInterval(() => {}, 1000);`)}],
    { stdio: 'ignore' });
  require('node:fs').writeFileSync(process.argv[1], String(worker.pid));
  ${suiteExits ? 'worker.unref(); process.exit(0);' : 'setInterval(() => {}, 1000);'}`, pidFile);

test('an interrupt stops the suite\'s own workers before the slot is released', async () => {
  const { dir, slotsDir } = fixture();
  const pidFile = join(dir, 'worker.pid');
  const suite = suiteWithWorker(pidFile);
  const wrapper = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--label', 'lane-g', '--max-load', '1000',
    '--poll-seconds', '0.02', '--', suite.command, ...suite.args], { stdio: 'ignore' });
  const exited = new Promise(resolve => wrapper.on('exit', (code, signal) => resolve({ code, signal })));
  await until('the worker starts', () => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '');
  const workerPid = Number(readFileSync(pidFile, 'utf8'));
  wrapper.kill('SIGINT');
  try {
    assert.deepEqual(await exited, { code: 130, signal: null });
    assert.equal(processAlive(workerPid), false, 'The worker is gone by the time the slot is released.');
    assert.deepEqual(readdirSync(slotsDir), []);
  } finally {
    if (processAlive(workerPid)) process.kill(workerPid, 'SIGKILL');
  }
});

test('workers a suite leaves running are stopped, even one that ignores SIGTERM, before the slot is released', async () => {
  for (const workerIgnoresTerm of [false, true]) {
    const { dir, slotsDir } = fixture();
    const pidFile = join(dir, 'worker.pid');
    let workerPid = null;
    try {
      const code = await runHeavy({ ...suiteWithWorker(pidFile, { suiteExits: true, workerIgnoresTerm }),
        slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-o', readLoad: () => 1, log: quiet, stopGraceMs: 300 });
      workerPid = Number(readFileSync(pidFile, 'utf8'));
      assert.equal(code, 0, 'The suite\'s own exit code is kept.');
      assert.equal(processAlive(workerPid), false, `The leftover worker is stopped (ignores SIGTERM: ${workerIgnoresTerm}).`);
      assert.deepEqual(readdirSync(slotsDir), []);
    } finally {
      if (workerPid && processAlive(workerPid)) process.kill(workerPid, 'SIGKILL');
    }
  }
});

// #530 review of the lane (N-4, N-5): a stale ticket must not stall the queue, and a label must not
// change how an owner line or ticket is read.
const ticketFor = (pid, sequence = 1, ageMs = 60_000) =>
  `waiting-${String(Date.now() - ageMs).padStart(15, '0')}-${pid}-${String(sequence).padStart(6, '0')}`;
const startOf = pid => execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim();
/** A test-owned signal source, so a waiter that stalls can be stopped instead of hanging the suite. */
const signalSource = () => ({ listeners: {}, on(signal, listener) { this.listeners[signal] = listener; }, off() {} });

test('an empty ticket left by a dead process does not stall the queue (review probe P1)', async () => {
  const { dir, slotsDir } = fixture();
  writeFileSync(join(slotsDir, ticketFor(await deadPid())), '');
  const out = join(dir, 'ran');
  const signals = signalSource();
  const run = runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, out),
    slotsDir, slots: 1, maxLoad: 8, pollMs: 50, label: 'lane-after-empty', readLoad: () => 1, log: quiet, signals });
  const outcome = await Promise.race([run.then(code => ({ code })), delay(3_000).then(() => ({ stalled: true }))]);
  if (outcome.stalled) { signals.listeners.SIGINT?.(); await run; }
  assert.deepEqual(outcome, { code: 0 }, 'The waiter runs at once behind a dead empty ticket.');
  assert.equal(existsSync(out), true);
  assert.deepEqual(readdirSync(slotsDir), [], 'The dead empty ticket is removed.');
});

test('an empty ticket from a live process holds the queue, and the waiting log names it', async () => {
  const { dir, slotsDir } = fixture();
  const ahead = ticketFor(process.pid);
  writeFileSync(join(slotsDir, ahead), '');
  const lines = [];
  const out = join(dir, 'ran');
  const run = runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, out),
    slotsDir, slots: 1, maxLoad: 8, pollMs: 20, label: 'lane-behind', readLoad: () => 1, log: line => lines.push(line) });
  await until('the waiter reports the waiter ahead', () => lines.some(line => line.includes('ahead')));
  await delay(200);
  assert.equal(existsSync(out), false, 'A live waiter ahead, still writing its ticket, keeps its place.');
  rmSync(join(slotsDir, ahead));
  assert.equal(await run, 0);
  assert.match(lines.join('\n'), new RegExp(`${ahead}.*process ${process.pid} is running`),
    'The ticket ahead is named, with its process.');
});

test('a live owner whose label contains " started " and " pid N" is reported as running (review probe P2)', async () => {
  const { dir, slotsDir } = fixture();
  mkdirSync(join(slotsDir, 'slot-1'));
  writeFileSync(join(slotsDir, 'slot-1', 'owner'),
    `lane re started pid 1 tests 2026-12-09T00:00:00.000Z pid ${process.pid} started ${startOf(process.pid)}\n`);
  const lines = [];
  const run = runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, join(dir, 'ran')),
    slotsDir, slots: 1, maxLoad: 8, pollMs: 20, label: 'lane-p2', readLoad: () => 1, log: line => lines.push(line) });
  await until('the waiter reports the slot', () => lines.some(line => line.includes('slot-1:')));
  rmSync(join(slotsDir, 'slot-1'), { recursive: true });
  assert.equal(await run, 0);
  const report = lines.join('\n');
  assert.match(report, new RegExp(`slot-1: lane re started pid 1 tests .*\\(process ${process.pid} is running\\)`));
  assert.doesNotMatch(report, /is not running|process 1 /);
});

test('a live earlier waiter whose label contains " started " and " pid N" keeps its place (review probe P3)', async () => {
  const { dir, slotsDir } = fixture();
  mkdirSync(join(slotsDir, 'slot-1'));
  writeFileSync(join(slotsDir, 'slot-1', 'owner'), `other lane slot-1 pid ${process.pid}\n`);
  const order = join(dir, 'order');
  writeFileSync(order, '');
  const append = name => nodeCommand(`require('node:fs').appendFileSync(process.argv[1], '${name}')`, order);
  const first = runHeavy({ ...append('A'), slotsDir, slots: 1, maxLoad: 8, pollMs: 300,
    label: 'lane started first pid 1', readLoad: () => 1, log: quiet });
  await delay(100);
  const secondLines = [];
  const second = runHeavy({ ...append('B'), slotsDir, slots: 1, maxLoad: 8, pollMs: 10, label: 'lane-second',
    readLoad: () => 1, log: line => secondLines.push(line) });
  await delay(100);
  rmSync(join(slotsDir, 'slot-1'), { recursive: true });
  assert.deepEqual(await Promise.all([first, second]), [0, 0]);
  assert.equal(readFileSync(order, 'utf8'), 'AB', 'The earlier waiter runs first.');
  assert.equal(secondLines.some(line => line.includes('passed over')), false, 'The live waiter is not passed over.');
});

// #530 review N-8 (b): the interrupt itself reaches the suite's workers, not only the direct child.
// Each records the signal it got; a worker reached only by the leftover sweep would record SIGTERM.
test('an interrupt is sent to the whole group, so each worker gets the interrupt itself', async () => {
  const { dir, slotsDir } = fixture();
  const pidFile = join(dir, 'worker.pid');
  const signalFile = join(dir, 'worker.signal');
  const workerSource = `const fs = require('node:fs'); fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { fs.writeFileSync(${JSON.stringify(signalFile)}, signal); process.exit(0); });
    setInterval(() => {}, 1000);`;
  const suiteSource = `const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(workerSource)}], { stdio: 'ignore' });
    process.on('SIGINT', () => setTimeout(() => process.exit(130), 300)); setInterval(() => {}, 1000);`;
  const wrapper = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--label', 'lane-n8b', '--max-load', '1000',
    '--poll-seconds', '0.02', '--', process.execPath, '-e', suiteSource], { stdio: 'ignore' });
  const exited = new Promise(resolve => wrapper.on('exit', (code, signal) => resolve({ code, signal })));
  await until('the worker starts', () => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '');
  const workerPid = Number(readFileSync(pidFile, 'utf8'));
  wrapper.kill('SIGINT');
  try {
    assert.deepEqual(await exited, { code: 130, signal: null });
    assert.equal(readFileSync(signalFile, 'utf8'), 'SIGINT', 'The worker got the interrupt, not the leftover SIGTERM.');
  } finally {
    if (processAlive(workerPid)) process.kill(workerPid, 'SIGKILL');
  }
});

// 0.6.3 (0.6.2 release finding: two release runs exited 127 because the script a nested command
// named was missing, which read like a test result). A missing command, a script a command names in
// any of its arguments, or a file given with --requires stops the run before it takes a slot, with
// exit 127 and a message that says this is not a test result.
test('a script named inside a nested command string that is missing exits 127 before taking a slot', async () => {
  const { dir, slotsDir } = fixture();
  const lines = [];
  const missing = join(dir, 'scratch', 'inner.sh');
  const ran = join(dir, 'ran');
  const code = await runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, ran, `zsh ${missing} --row 3`),
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-manifest', readLoad: () => 1, log: line => lines.push(line) });
  assert.equal(code, 127);
  assert.equal(existsSync(ran), false, 'The command did not run.');
  assert.deepEqual(readdirSync(slotsDir), [], 'No slot or ticket was taken.');
  assert.match(lines.join('\n'), new RegExp(`not a test result.*${missing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 's'));
});

// 0.6.4 (#530, 0.6.3 lesson): the missing-file check split every argument on whitespace, so a script
// whose own path holds a space was reported missing and the run exited 127 with no slot taken. Each
// argument is checked whole before it is split into the words of a nested command.
test('a script whose path contains a space runs, and is not reported missing', async () => {
  const { dir, slotsDir } = fixture();
  const folder = join(dir, 'Minimal Viable Product');
  mkdirSync(folder);
  const script = join(folder, 'runner.mjs');
  const ran = join(dir, 'ran');
  writeFileSync(script, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(ran)}, 'ran');\n`);
  const lines = [];
  const code = await runHeavy({ command: process.execPath, args: [script], slotsDir, slots: 2, maxLoad: 8, pollMs: 20,
    label: 'lane-space', readLoad: () => 1, log: line => lines.push(line) });
  assert.equal(code, 0, `The run started; it logged: ${lines.join(' | ')}`);
  assert.equal(readFileSync(ran, 'utf8'), 'ran');
  assert.doesNotMatch(lines.join('\n'), /not a test result/);
});

// Pin (passes on the base): a missing script whose path holds a space must still stop the run, so
// checking each argument whole cannot let a missing path through.
test('a missing script whose path contains a space still exits 127 before taking a slot', async () => {
  const { dir, slotsDir } = fixture();
  const lines = [];
  const missing = join(dir, 'Minimal Viable Product', 'absent.mjs');
  const code = await runHeavy({ command: process.execPath, args: [missing], slotsDir, slots: 2, maxLoad: 8, pollMs: 20,
    label: 'lane-space', readLoad: () => 1, log: line => lines.push(line) });
  assert.equal(code, 127);
  assert.deepEqual(readdirSync(slotsDir), [], 'No slot or ticket was taken.');
  assert.match(lines.join('\n'), /not a test result.*absent\.mjs/s);
});

test('a file given with --requires that is missing exits 127 before taking a slot; present files run', async () => {
  const { dir, slotsDir } = fixture();
  const present = join(dir, 'present.sh');
  writeFileSync(present, 'true\n');
  const lines = [];
  const missingCode = await runHeavy({ ...nodeCommand('process.exit(0)'), requires: [present, join(dir, 'absent.mjs')],
    slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-requires', readLoad: () => 1, log: line => lines.push(line) });
  assert.equal(missingCode, 127);
  assert.match(lines.join('\n'), /not a test result.*absent\.mjs/s);
  assert.deepEqual(readdirSync(slotsDir), []);
  const ran = join(dir, 'ran');
  const code = await runHeavy({ ...nodeCommand(`require('node:fs').writeFileSync(process.argv[1], 'ran')`, ran, `zsh ${present}`),
    requires: [present], slotsDir, slots: 2, maxLoad: 8, pollMs: 20, label: 'lane-requires', readLoad: () => 1, log: quiet });
  assert.equal(code, 0);
  assert.equal(readFileSync(ran, 'utf8'), 'ran');
});

test('a bare command not on the PATH exits 127 before taking a slot, and the CLI takes --requires more than once', async () => {
  const { dir, slotsDir } = fixture();
  const lines = [];
  const code = await runHeavy({ command: 'dow-no-such-command-686', args: [], slotsDir, slots: 2, maxLoad: 8, pollMs: 20,
    label: 'lane-path', readLoad: () => 1, log: line => lines.push(line) });
  assert.equal(code, 127);
  assert.match(lines.join('\n'), /not a test result.*dow-no-such-command-686/s);
  assert.deepEqual(readdirSync(slotsDir), []);
  const present = join(dir, 'present.mjs');
  writeFileSync(present, '');
  const cli = spawn(process.execPath, [CLI, '--slots-dir', slotsDir, '--requires', present, '--requires', join(dir, 'gone.sh'),
    '--label', 'lane-cli', '--', process.execPath, '-e', ''], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  cli.stderr.on('data', chunk => { stderr += chunk; });
  const exit = await new Promise(resolve => cli.on('exit', resolve));
  assert.equal(exit, 127);
  assert.match(stderr, /gone\.sh/);
  assert.doesNotMatch(stderr, /present\.mjs/);
});

// #530 review N-6 (the handback's follow-up): the slot's owner line names the suite's process group,
// so after a SIGKILL of the wrapper the coordinator can stop what the suite left running.
test('the owner line names the suite\'s process group, and the waiting log reports it', async () => {
  const { dir, slotsDir } = fixture();
  const out = join(dir, 'out.json');
  const code = await runHeavy({
    ...nodeCommand(`const fs = require('node:fs');
      const deadline = Date.now() + 5000; let owner = '';
      while (Date.now() < deadline && !/ group \\d+$/.test(owner.trim())) owner = fs.readFileSync(process.argv[1] + '/slot-1/owner', 'utf8');
      fs.writeFileSync(process.argv[2], JSON.stringify({ owner, pid: process.pid }));`, slotsDir, out),
    slotsDir, slots: 1, maxLoad: 8, pollMs: 20, label: 'lane-group', readLoad: () => 1, log: quiet });
  assert.equal(code, 0);
  const seen = JSON.parse(readFileSync(out, 'utf8'));
  assert.match(seen.owner.trim(), new RegExp(` pid ${process.pid}( started .+)? group ${seen.pid}$`),
    'The group is the suite\'s own process, which leads it.');
  const busy = join(slotsDir, 'slot-1');
  mkdirSync(busy);
  writeFileSync(join(busy, 'owner'), `lane-dead 2026-12-11T00:00:00.000Z pid ${await deadPid()} group 4242\n`);
  const lines = [];
  const waiting = runHeavy({ ...nodeCommand(''), slotsDir, slots: 1, maxLoad: 8, pollMs: 20, label: 'lane-wait',
    readLoad: () => 1, log: line => lines.push(line), signals: { on() {}, off() {} } });
  await until('the waiting log names the group', () => /group 4242/.test(lines.join('\n')) && /suite group 4242/.test(lines.join('\n')));
  rmSync(busy, { recursive: true, force: true });
  assert.equal(await waiting, 0);
});
