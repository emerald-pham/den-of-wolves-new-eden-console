import assert from 'node:assert/strict';
import { mkdir, mkdtemp as makeTemporaryFolder, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach } from 'node:test';
import { DicePreconditionMiss, recordDicePreconditionMiss, retryInFreshProcesses,
  retryOnDicePreconditionMiss, spawnScriptAttempt, supersedeAttemptArtifacts } from './dice-precondition-retry.mjs';

// #530 item 12: every temporary folder a case makes is removed when that case ends.
const made = [];
const mkdtemp = async prefix => {
  const folder = await makeTemporaryFolder(prefix);
  made.push(folder);
  return folder;
};
afterEach(async () => {
  await Promise.all(made.splice(0).map(folder => rm(folder, { recursive: true, force: true })));
});

test('the first attempt whose dice meet the precondition proves the claims, and each earlier miss is recorded with its dice', async () => {
  const sessions = [];
  const outcome = await retryOnDicePreconditionMiss({
    label: 'fixture', maxAttempts: 4,
    attempt: async (number) => {
      sessions.push(`session-${number}`);
      if (number < 3) throw new DicePreconditionMiss('the Capybara survives attack 1', { damage: 8 + number });
      return 'claims proved';
    },
  });
  assert.equal(outcome.result, 'claims proved');
  assert.deepEqual(sessions, ['session-1', 'session-2', 'session-3']);
  assert.deepEqual(outcome.attempts, [
    { attempt: 1, status: 'precondition not met', precondition: 'the Capybara survives attack 1', dice: { damage: 9 } },
    { attempt: 2, status: 'precondition not met', precondition: 'the Capybara survives attack 1', dice: { damage: 10 } },
    { attempt: 3, status: 'precondition met' },
  ]);
});

test('a failed claim fails the run at once: it is never retried as a precondition miss', async () => {
  let calls = 0;
  await assert.rejects(retryOnDicePreconditionMiss({
    label: 'fixture', maxAttempts: 4,
    attempt: async () => { calls += 1; throw new assert.AssertionError({ message: 'scrap was not debited' }); },
  }), (error) => {
    assert.equal(error.message, 'scrap was not debited');
    assert.deepEqual(error.attempts, [{ attempt: 1, status: 'failed', message: 'scrap was not debited' }]);
    return true;
  });
  assert.equal(calls, 1);
});

test('when no attempt within the cap meets the precondition the run fails, never passes', async () => {
  let calls = 0;
  await assert.rejects(retryOnDicePreconditionMiss({
    label: 'PC09 fighter-build', maxAttempts: 3,
    attempt: async () => { calls += 1; throw new DicePreconditionMiss('2 open fighter slots', { found: 0 }); },
  }), (error) => {
    assert.equal(error.code, 'DICE_PRECONDITION_NEVER_MET');
    assert.match(error.message, /PC09 fighter-build: no attempt of 3 met its dice precondition \(2 open fighter slots\)/);
    assert.equal(error.attempts.length, 3);
    assert.ok(error.attempts.every(({ status }) => status === 'precondition not met'));
    return true;
  });
  assert.equal(calls, 3);
});

test('the cap must be a stated positive whole number', async () => {
  for (const maxAttempts of [0, 1.5, undefined, Infinity]) {
    await assert.rejects(retryOnDicePreconditionMiss({ label: 'fixture', maxAttempts, attempt: async () => 1 }),
      /maxAttempts/);
  }
});

test('a caller can name its own miss, such as a proof module\'s dice-only blockers', async () => {
  const blocked = Object.assign(new Error('blocked'), { code: 'BLOCKED', precondition: 'two casualties', dice: [3, 4] });
  const outcome = await retryOnDicePreconditionMiss({
    label: 'fixture', maxAttempts: 2, isMiss: (error) => error.code === 'BLOCKED',
    attempt: async (number) => { if (number === 1) throw blocked; return 'ok'; },
  });
  assert.equal(outcome.result, 'ok');
  assert.deepEqual(outcome.attempts[0], { attempt: 1, status: 'precondition not met', precondition: 'two casualties', dice: [3, 4] });
});

// Runners with browsers or a whole emulator row per run retry as fresh child
// processes: the child records a miss in a file the parent names, then exits.

test('fresh-process attempts: a child that records a miss is rerun, and the parent writes every attempt', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  const seen = [];
  const attempts = await retryInFreshProcesses({
    label: 'Capybara', maxAttempts: 3, directory,
    run: async ({ attempt, env }) => {
      seen.push(env);
      if (attempt === 1) {
        const written = await recordDicePreconditionMiss(
          new DicePreconditionMiss('the Capybara survives attack 1', { damage: 12 }), env);
        assert.equal(written, true);
        throw new Error('child exited with code 1');
      }
    },
  });
  assert.deepEqual(seen.map((env) => env.DICE_PRECONDITION_ATTEMPT), ['1', '2']);
  assert.deepEqual(attempts, [
    { attempt: 1, status: 'precondition not met', precondition: 'the Capybara survives attack 1', dice: { damage: 12 } },
    { attempt: 2, status: 'precondition met' },
  ]);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'dice-precondition-attempts.json'), 'utf8')),
    { label: 'Capybara', maxAttempts: 3, result: 'precondition met', attempts });
});

test('fresh-process attempts: a child that fails without recording a miss fails the run at once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  let runs = 0;
  await assert.rejects(retryInFreshProcesses({
    label: 'composed', maxAttempts: 3, directory,
    run: async () => { runs += 1; throw new Error('child exited with code 1'); },
  }), /child exited with code 1/);
  assert.equal(runs, 1);
  const summary = JSON.parse(await readFile(join(directory, 'dice-precondition-attempts.json'), 'utf8'));
  assert.equal(summary.result, 'failed');
});

test('fresh-process attempts: a stale miss file from an earlier run never counts as this attempt\'s miss', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  await writeFile(join(directory, 'dice-precondition-miss.attempt-1.json'), JSON.stringify({ precondition: 'old', dice: {} }));
  await assert.rejects(retryInFreshProcesses({
    label: 'composed', maxAttempts: 3, directory,
    run: async () => { throw new Error('a claim failed'); },
  }), /a claim failed/);
});

test('fresh-process attempts: no attempt within the cap meeting the precondition fails the run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  await assert.rejects(retryInFreshProcesses({
    label: 'Capybara', maxAttempts: 2, directory,
    run: async ({ env }) => {
      await recordDicePreconditionMiss(new DicePreconditionMiss('the Capybara survives', { damage: 9 }), env);
      throw new Error('child exited with code 1');
    },
  }), (error) => error.code === 'DICE_PRECONDITION_NEVER_MET' && error.attempts.length === 2);
  const summary = JSON.parse(await readFile(join(directory, 'dice-precondition-attempts.json'), 'utf8'));
  assert.equal(summary.result, 'precondition never met');
});

test('a child records only a dice miss, and only when its parent named a miss file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  const env = { DICE_PRECONDITION_ATTEMPT: '1', DICE_PRECONDITION_MISS_PATH: join(directory, 'miss.json') };
  assert.equal(await recordDicePreconditionMiss(new Error('a claim failed'), env), false);
  assert.equal(await recordDicePreconditionMiss(new DicePreconditionMiss('x', {}), {}), false);
  await assert.rejects(readFile(join(directory, 'miss.json'), 'utf8'), { code: 'ENOENT' });
});

test('fresh-process attempts: a child that records a miss but exits 0 fails the run, never passes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  await assert.rejects(retryInFreshProcesses({
    label: 'composed', maxAttempts: 3, directory,
    run: async ({ env }) => {
      await recordDicePreconditionMiss(new DicePreconditionMiss('two open fighter slots', { found: 1 }), env);
    },
  }), /recorded a dice precondition miss but exited 0/);
});

// A real child script, as the runners spawn themselves: attempt 1 misses its
// dice precondition; attempt 2 meets it and then passes or fails its claim.
async function childScript(directory, claimHolds) {
  const helper = new URL('./dice-precondition-retry.mjs', import.meta.url).href;
  const path = join(directory, 'child.mjs');
  await writeFile(path, [
    `import { DicePreconditionMiss, freshProcessAttempt, recordDicePreconditionMiss } from ${JSON.stringify(helper)};`,
    'try {',
    "  if (freshProcessAttempt() === 1) throw new DicePreconditionMiss('the Capybara survives attack 1', { damage: 12 });",
    `  if (!${claimHolds}) throw new Error('claim failed: scrap was not debited');`,
    '} catch (error) {',
    '  await recordDicePreconditionMiss(error);',
    '  process.exitCode = 1;',
    '}',
    '',
  ].join('\n'));
  return path;
}

test('real child processes: a miss on attempt 1 is retried, and attempt 2 passes when its claim holds', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  const script = await childScript(directory, true);
  const attempts = await retryInFreshProcesses({ label: 'child', maxAttempts: 3, directory,
    run: ({ env }) => spawnScriptAttempt(script, env) });
  assert.deepEqual(attempts.map(({ status }) => status), ['precondition not met', 'precondition met']);
});

// 0.6.4 (#530, 0.6.3 release F1): PC09 composed attack attempt 2 recorded its dice miss, then hung in
// its own cleanup; once stopped, the parent took the miss and passed on attempt 3. An attempt whose
// cleanup was incomplete fails the run, even when it also recorded a miss.
test('real child processes: an attempt that records a miss but leaves its cleanup incomplete fails the run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  const helper = new URL('./dice-precondition-retry.mjs', import.meta.url).href;
  const teardown = new URL('./proof-teardown.mjs', import.meta.url).href;
  const script = join(directory, 'child.mjs');
  await writeFile(script, [
    `import { DicePreconditionMiss, freshProcessAttempt, recordDicePreconditionMiss } from ${JSON.stringify(helper)};`,
    `import { settleCleanup } from ${JSON.stringify(teardown)};`,
    'try {',
    "  if (freshProcessAttempt() === 1) throw new DicePreconditionMiss('two open fighter slots', { found: 1 });",
    '} catch (error) {',
    '  await recordDicePreconditionMiss(error);',
    '  process.exitCode = 1;',
    '} finally {',
    "  if (freshProcessAttempt() === 1) await settleCleanup([{ name: 'session cleanup', timeoutMs: 100, run: () => new Promise(() => {}) }],",
    '    { exitAfterMs: 200 });',
    '}',
    '',
  ].join('\n'));
  await assert.rejects(retryInFreshProcesses({ label: 'composed', maxAttempts: 3, directory,
    run: ({ env }) => spawnScriptAttempt(script, env) }), (error) => {
    assert.match(error.message, /attempt 1 left its cleanup incomplete: Teardown did not finish: session cleanup timed out/);
    return true;
  });
  const summary = JSON.parse(await readFile(join(directory, 'dice-precondition-attempts.json'), 'utf8'));
  assert.equal(summary.result, 'failed');
});

test('real child processes: a failed claim on the attempt that meets the precondition fails the run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  const script = await childScript(directory, false);
  await assert.rejects(retryInFreshProcesses({ label: 'child', maxAttempts: 3, directory,
    run: ({ env }) => spawnScriptAttempt(script, env) }), (error) => {
    assert.match(error.message, /exited with code 1/);
    assert.deepEqual(error.attempts.map(({ status }) => status), ['precondition not met', 'failed']);
    return true;
  });
});

// #530 review F6: a pass after a retry must not leave an earlier attempt's failure files beside it.
test('a missed attempt\'s failure files move into its own attempt folder; other evidence stays', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  for (const name of ['failure.png', 'failure-captain.png', 'pc09-aftermath-proof.blocked.json', 'result.json.failure.json',
    'result.json.private-state.json', 'evidence.attempt-1.precondition-not-met.json', 'evidence.json', 'normal-phone.png']) {
    await writeFile(join(directory, name), '{}');
  }
  await mkdir(join(directory, 'nested'));
  const folder = await supersedeAttemptArtifacts({ directory, attempt: 1 });
  assert.equal(folder, join(directory, 'attempt-1-precondition-not-met'));
  assert.deepEqual((await readdir(directory)).sort(), ['attempt-1-precondition-not-met', 'evidence.json', 'nested', 'normal-phone.png']);
  assert.deepEqual((await readdir(folder)).sort(), ['evidence.attempt-1.precondition-not-met.json', 'failure-captain.png', 'failure.png',
    'pc09-aftermath-proof.blocked.json', 'result.json.failure.json', 'result.json.private-state.json']);
  assert.equal(await supersedeAttemptArtifacts({ directory, attempt: 2 }), null, 'Nothing to supersede makes no folder.');
});

test('fresh-process attempts: a pass after a miss leaves no stale failure beside the passing evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  await retryInFreshProcesses({ label: 'Capybara', maxAttempts: 3, directory,
    run: async ({ attempt, env }) => {
      if (attempt === 1) {
        await writeFile(join(directory, 'failure-captain.png'), 'x');
        await writeFile(join(directory, 'pc09-aftermath-proof.blocked.json'), '{}');
        await recordDicePreconditionMiss(new DicePreconditionMiss('the Capybara survives attack 1', { damage: 9 }), env);
        throw new Error('npx exited with code 1.');
      }
      await writeFile(join(directory, 'evidence.json'), '{"result":"passed"}');
    } });
  assert.deepEqual((await readdir(directory)).sort(),
    ['attempt-1-precondition-not-met', 'dice-precondition-attempts.json', 'evidence.json']);
  assert.deepEqual((await readdir(join(directory, 'attempt-1-precondition-not-met'))).sort(),
    ['dice-precondition-miss.attempt-1.json', 'failure-captain.png', 'pc09-aftermath-proof.blocked.json']);
});

// #530 review F5: the attempt log names why a child failed, not only its exit code.
test('real child processes: the attempt log carries the failed child\'s own message', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dice-retry-'));
  const script = await childScript(directory, false);
  await assert.rejects(retryInFreshProcesses({ label: 'child', maxAttempts: 3, directory,
    run: ({ env }) => spawnScriptAttempt(script, env) }), /claim failed: scrap was not debited/);
  const summary = JSON.parse(await readFile(join(directory, 'dice-precondition-attempts.json'), 'utf8'));
  assert.equal(summary.result, 'failed');
  assert.match(summary.attempts[1].message, /exited with code 1.*claim failed: scrap was not debited/s);
});

// 0.6.3 (#530 item 12): each case removes the dice-retry folder it made when it ends. The cases run
// in a child test process whose TMPDIR is a fresh folder, which must be empty of them afterwards.
test('every case removes its dice-retry folder when it ends', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { fileURLToPath } = await import('node:url');
  const fresh = await mkdtemp(join(tmpdir(), 'dice-retry-cleanup-'));
  // Without the outer runner's NODE_TEST_CONTEXT, the child runs as a test run of its own.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ['--test', '--test-reporter', 'tap', '--test-name-pattern',
      '^(fresh-process|real child|a child records|a missed)', fileURLToPath(import.meta.url)], { env: { ...env, TMPDIR: fresh } });
    assert.ok(Number(/# pass (\d+)/.exec(stdout)?.[1]) >= 10, 'The cases that make a folder ran in the child.');
    assert.match(stdout, /# fail 0\b/);
    assert.deepEqual((await readdir(fresh)).filter(name => name.startsWith('dice-retry-')), []);
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
});
