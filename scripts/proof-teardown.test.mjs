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

// 0.6.4 (#530, 0.6.3 release F1): PC09 composed attack attempt 2 hung for 39 minutes in its own
// `finally` (`f.cleanup()`, `f.db.terminate()`, kept alive by a `setInterval`) after its result was
// recorded. A runner's cleanup goes through one shared helper: every step bounded, and a step that
// stalls or throws (a lost delete) is reported as CLEANUP_INCOMPLETE with exit code 1, never a pass.
test('a cleanup step that stalls or throws is CLEANUP_INCOMPLETE, exit code 1, with an exit armed; a clean one is left alone', async () => {
  const { settleCleanup } = await import('./proof-teardown.mjs');
  const exits = [], logs = [], timers = [];
  const host = { exitCode: undefined, exit: code => exits.push(code) };
  const setTimer = (run, ms) => { timers.push(ms); run(); return { unref() {} }; };
  const clean = await settleCleanup([{ name: 'session cleanup', timeoutMs: 50, run: async () => {} }],
    { host, setTimer, log: line => logs.push(line) });
  assert.equal(clean.problem, null);
  assert.equal(host.exitCode, undefined);
  assert.deepEqual([exits, timers, logs], [[], [], []]);

  const stalled = await settleCleanup([
    { name: 'session cleanup', timeoutMs: 50, run: () => new Promise(() => {}) },
    { name: 'firestore terminate', timeoutMs: 50, run: async () => { throw new Error('lost delete'); } },
    { name: 'browser close', timeoutMs: 50, run: async () => {} },
  ], { host, setTimer, log: line => logs.push(line) });
  assert.match(stalled.problem, /session cleanup timed out after \d+ ms; firestore terminate failed after \d+ ms: lost delete/);
  assert.deepEqual(stalled.report.map(step => step.outcome), ['timeout', 'error', 'ok']);
  assert.equal(host.exitCode, 1);
  assert.deepEqual(exits, [1]);
  assert.deepEqual(timers, [10_000]);
  assert.ok(logs.some(line => /^CLEANUP_INCOMPLETE: .*session cleanup timed out/.test(line)), logs.join('\n'));
});

test('a runner whose finally cleanup stalls with a live handle exits 1 and says CLEANUP_INCOMPLETE, instead of hanging', { skip: process.platform === 'win32' }, async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'dow-cleanup-'));
  try {
    const runner = join(dir, 'runner.mjs');
    await writeFile(runner, `import { settleCleanup } from ${JSON.stringify(new URL('./proof-teardown.mjs', import.meta.url).href)};
try {
  console.log('result: dice miss recorded');
} finally {
  await settleCleanup([
    // A stalled emulator delete that keeps a handle open, like f.cleanup() in PC09 attempt 2.
    { name: 'session cleanup', timeoutMs: 200, run: () => new Promise(() => { setInterval(() => {}, 1000); }) },
    { name: 'firestore terminate', timeoutMs: 200, run: async () => {} },
  ], { exitAfterMs: 300 });
}
`);
    const child = spawn(process.execPath, [runner], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const started = Date.now();
    const code = await Promise.race([new Promise(resolve => child.on('exit', resolve)),
      new Promise(resolve => setTimeout(() => { child.kill('SIGKILL'); resolve('hung'); }, 10_000))]);
    assert.equal(code, 1, `The runner ended ${code} after ${Date.now() - started} ms:\n${output}`);
    assert.match(output, /CLEANUP_INCOMPLETE: Teardown did not finish: session cleanup timed out/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** The text of each `finally { … }` block in `source`, matched by braces (strings and comments are not parsed). */
function finallyBlocks(source) {
  const blocks = [];
  for (const match of source.matchAll(/\bfinally\s*\{/g)) {
    let depth = 0, end = match.index + match[0].length - 1;
    for (; end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}' && --depth === 0) break;
    }
    blocks.push(source.slice(match.index, end + 1));
  }
  return blocks;
}

// 0.6.4 (#530): every PC09, PC10 and PC11 runner whose `finally` deletes its session or ends its
// Firestore client (the steps that stalled in 0.6.3) bounds and reports them through the shared helper
// (settleCleanup, or the PC10.3 pair boundedTeardown and settleTeardown), so none can hang or swallow a
// lost delete. PC11's launcher and proof bound their own cleanup under the allocation cap and report
// PC11_*_CLEANUP_INCOMPLETE with a non-zero exit.
test('every PC09, PC10 and PC11 runner bounds the session delete and Firestore terminate in its finally', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const scripts = new URL('./', import.meta.url);
  const runners = (await readdir(scripts)).filter(name => /^(?:test-)?pc(?:09|10|11)[-.].*\.mjs$/.test(name) &&
    !/\.test\.mjs$|\.proof-bundle\.mjs$/.test(name));
  assert.ok(runners.length > 40, `Found only ${runners.length} PC09 to PC11 scripts.`);
  const unbounded = [];
  for (const name of runners.sort()) {
    const source = await readFile(new URL(name, scripts), 'utf8');
    for (const block of finallyBlocks(source)) {
      if (!/\.cleanup\(|recursiveDelete\(|\.terminate\(/.test(block)) continue;
      if (/\bsettleCleanup\(|\bboundedTeardown\(/.test(block)) continue;
      unbounded.push(name);
      break;
    }
  }
  assert.deepEqual(unbounded, []);
});

// 0.6.4 (#530, NAW N7): the Blacksmith, 681, range-wait and attack-stalls renders wrote evidence.json
// before their bounded teardown, ignored its result and called process.exit(0) after a pass, so a lost
// teardown ended clean. A render's teardown goes through settleRenderCleanup: a lost step turns a
// passing result into CLEANUP_INCOMPLETE (a failing result keeps its own reason) and the evidence
// records the teardown.
test('a render whose teardown is lost no longer passes; a failing render keeps its own reason', async () => {
  const { settleRenderCleanup } = await import('./proof-teardown.mjs');
  const quiet = { log: () => {}, setTimer: () => ({ unref() {} }) };
  const passed = { result: 'pass' };
  const host = { exitCode: undefined, exit() {} };
  const problem = await settleRenderCleanup(passed, [
    { name: 'session 0 cleanup', timeoutMs: 50, run: () => new Promise(() => {}) },
    { name: 'stop dev server', timeoutMs: 50, run: async () => {} },
  ], { ...quiet, host });
  assert.match(problem, /session 0 cleanup timed out/);
  assert.match(passed.result, /^CLEANUP_INCOMPLETE: Teardown did not finish: session 0 cleanup timed out/);
  assert.equal(passed.cleanupProblem, problem);
  assert.deepEqual(passed.teardown.map(step => step.outcome), ['timeout', 'ok']);
  assert.equal(host.exitCode, 1);

  const failed = { result: 'fail: the line was covered' };
  await settleRenderCleanup(failed, [{ name: 'chromium.close', timeoutMs: 50, run: async () => { throw new Error('closed'); } }],
    { ...quiet, host: { exitCode: undefined, exit() {} } });
  assert.equal(failed.result, 'fail: the line was covered');
  assert.match(failed.cleanupProblem, /chromium\.close failed after \d+ ms: closed/);

  const clean = { result: 'pass' };
  assert.equal(await settleRenderCleanup(clean, [{ name: 'stop dev server', timeoutMs: 50, run: async () => {} }], quiet), null);
  assert.equal(clean.result, 'pass');
  assert.equal(clean.cleanupProblem, undefined);
});

test('the Blacksmith, 681, range-wait and attack-stalls renders settle their teardown before the result and rewrite the evidence after it', async () => {
  const { readFile } = await import('node:fs/promises');
  const renders = ['prompt-620-render-blacksmith.mjs', 'prompt-681-gm-wolf-clue-render.mjs', 'prompt-596-range-wait-render.mjs',
    'prompt-596-attack-stalls-render.mjs'];
  const problems = [];
  for (const name of renders) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    const tail = source.slice(source.lastIndexOf('} finally {'));
    const settled = tail.indexOf('await settleRenderCleanup(evidence,');
    if (settled < 0) { problems.push(`${name}: the teardown result is not settled into the evidence`); continue; }
    if (!/writeFile\(join\(directory, 'evidence\.json'\)/.test(tail.slice(settled))) {
      problems.push(`${name}: evidence.json is not written after the teardown`);
    }
    if (tail.indexOf("assert.equal(evidence.result, 'pass'") < settled) problems.push(`${name}: the result is asserted before the teardown`);
  }
  assert.deepEqual(problems, []);
});

// 0.6.4 (#530, review F2): the list above named four renders, so seven more could still run
// boundedTeardown, drop its report and exit 0 after a lost cleanup. This rule reads every render and
// geometry harness: none calls boundedTeardown itself, and each one that settles its teardown does it
// before the result, rewrites evidence.json after it and asserts the result after it, so a lost
// teardown step turns a pass into CLEANUP_INCOMPLETE and the render exits non-zero.
// The 692 rate-limit render is converted after lane 3's #692 change to that file merges (0.6.4 plan).
const AWAITING_CALL_SITE = ['prompt-692-render-ratelimit-wait.mjs'];
test('every render that tears down through proof-teardown settles it before the result, so a lost step fails the render', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const names = (await readdir(new URL('.', import.meta.url)))
    .filter((name) => /^prompt-.*(?:render|geometry).*\.mjs$/.test(name) && !/\.test\.mjs$/.test(name)).sort();
  assert.ok(names.length > 30, 'the rule reads the render and geometry harnesses');
  const problems = [];
  const settling = [];
  for (const name of names) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    if (/\bboundedTeardown\(/.test(source) && !AWAITING_CALL_SITE.includes(name)) {
      problems.push(`${name}: calls boundedTeardown and keeps only its report; settle it with settleRenderCleanup`);
    }
    if (!/\bsettleRenderCleanup\(/.test(source)) continue;
    settling.push(name);
    const tail = source.slice(source.lastIndexOf('} finally {'));
    const settled = tail.indexOf('await settleRenderCleanup(evidence,');
    if (settled < 0) { problems.push(`${name}: the teardown is not settled into the evidence in the last finally`); continue; }
    if (!/writeFile\(join\(directory, 'evidence\.json'\)/.test(tail.slice(settled))) {
      problems.push(`${name}: evidence.json is not written after the teardown`);
    }
    const asserted = tail.indexOf("assert.equal(evidence.result, 'pass'");
    if (asserted < settled) problems.push(`${name}: the result is not asserted after the teardown`);
  }
  assert.deepEqual(problems, []);
  for (const name of ['prompt-596-boarding-lapse-render.mjs', 'prompt-596-boarding-settlement-render.mjs',
    'prompt-596-docked-craft-panel-render.mjs', 'prompt-596-gm-range-section-render.mjs', 'prompt-666-render-note-relay.mjs',
    'prompt-691-render-refusals.mjs']) {
    assert.ok(settling.includes(name), `${name} settles its teardown`);
  }
});
