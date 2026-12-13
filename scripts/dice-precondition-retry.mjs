// Bounded fresh-session retry for native runners whose later claims need a dice
// outcome the server rolls (#530).
//
// Random results stay server-side: no client or test chooses or seeds a die.
// A runner that needs, say, the Capybara to survive its first attack, or two
// open fighter slots after combat, therefore cannot force that outcome. When an
// attempt's dice miss the precondition, the runner throws a
// `DicePreconditionMiss` (with the dice it saw) before it asserts any claim that
// depends on the precondition; this helper records the attempt as "precondition
// not met" and runs a fresh attempt in a new session, up to `maxAttempts`.
// Every claim is asserted only on the attempt where the precondition holds. Any
// other failure, a failed claim included, ends the run at once. If no attempt
// meets the precondition, the run fails: a miss is never a pass.
//
// Runners that hold browsers, or that start a whole emulator row per run, retry
// as fresh child processes instead (`retryInFreshProcesses`): the parent names
// a miss file in the child's environment, the child writes its miss there
// (`recordDicePreconditionMiss`) and exits non-zero, and only a miss file the
// child wrote in this attempt makes the attempt a precondition miss.

import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CLEANUP_INCOMPLETE_PATH_ENV } from './proof-teardown.mjs';

/** Thrown by an attempt whose server dice did not meet the precondition its later claims need. */
export class DicePreconditionMiss extends Error {
  constructor(precondition, dice) {
    super(`precondition not met: ${precondition}`);
    this.name = 'DicePreconditionMiss';
    this.code = 'DICE_PRECONDITION_NOT_MET';
    this.precondition = precondition;
    this.dice = dice;
  }
}

export const isDicePreconditionMiss = (error) => error?.code === 'DICE_PRECONDITION_NOT_MET';

/**
 * Runs `attempt(number)` until one returns, retrying only dice precondition
 * misses, at most `maxAttempts` times.
 *
 * @param {{ label: string, maxAttempts: number, attempt: (number: number) => Promise<unknown>,
 *   isMiss?: (error: unknown) => boolean, onMiss?: (entry: object) => unknown }} options
 * @returns {Promise<{ result: unknown, attempts: object[] }>} the passing attempt's result and every attempt.
 */
export async function retryOnDicePreconditionMiss({ label, maxAttempts, attempt, isMiss = isDicePreconditionMiss, onMiss }) {
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error(`${label}: maxAttempts must be a stated positive whole number.`);
  }
  const attempts = [];
  for (let number = 1; number <= maxAttempts; number += 1) {
    let result;
    try {
      result = await attempt(number);
    } catch (error) {
      if (!isMiss(error)) {
        if (error && typeof error === 'object') {
          error.attempts = [...attempts, { attempt: number, status: 'failed', message: String(error.message ?? error) }];
        }
        throw error;
      }
      const entry = { attempt: number, status: 'precondition not met', precondition: error.precondition, dice: error.dice };
      attempts.push(entry);
      await onMiss?.(entry);
      continue;
    }
    attempts.push({ attempt: number, status: 'precondition met' });
    return { result, attempts };
  }
  const preconditions = [...new Set(attempts.map(({ precondition }) => precondition))].join('; ');
  const error = new Error(`${label}: no attempt of ${maxAttempts} met its dice precondition (${preconditions}); ` +
    'each attempt is recorded as precondition not met, and the run fails.');
  error.code = 'DICE_PRECONDITION_NEVER_MET';
  error.attempts = attempts;
  throw error;
}

/** The environment a parent gives each fresh-process attempt. */
export const ATTEMPT_ENV = 'DICE_PRECONDITION_ATTEMPT';
export const MISS_PATH_ENV = 'DICE_PRECONDITION_MISS_PATH';
export const FAILURE_PATH_ENV = 'DICE_PRECONDITION_FAILURE_PATH';

/** This process's attempt number when a fresh-process parent started it, else null. */
export const freshProcessAttempt = (env = process.env) => (env[MISS_PATH_ENV] ? Number(env[ATTEMPT_ENV]) : null);

/**
 * Child side: writes a dice precondition miss to the file the parent named.
 * Returns false (and writes nothing) for any other error, or when no parent
 * named a file, so a failed claim stays a failure.
 */
export async function recordDicePreconditionMiss(error, env = process.env) {
  if (!isDicePreconditionMiss(error) && env[FAILURE_PATH_ENV]) {
    // Not a miss: leave the parent this attempt's own failure message for its attempt log.
    await writeFile(env[FAILURE_PATH_ENV], `${JSON.stringify({ message: String(error?.message ?? error) }, null, 2)}\n`)
      .catch(() => {});
  }
  if (!isDicePreconditionMiss(error) || !env[MISS_PATH_ENV]) return false;
  await writeFile(env[MISS_PATH_ENV], `${JSON.stringify({ precondition: error.precondition, dice: error.dice }, null, 2)}\n`);
  return true;
}

/**
 * Parent side: runs `run({ attempt, env })`, which starts one fresh child with
 * `env` added and throws when the child fails, at most `maxAttempts` times. An
 * attempt is a precondition miss only when its child wrote this attempt's miss
 * file. Writes every attempt to `directory/dice-precondition-attempts.json`.
 *
 * @returns {Promise<object[]>} every attempt, the passing one last.
 */
export async function retryInFreshProcesses({ label, maxAttempts, directory, run }) {
  await mkdir(directory, { recursive: true });
  const summaryPath = join(directory, 'dice-precondition-attempts.json');
  const summarise = (result, attempts) => writeFile(summaryPath,
    `${JSON.stringify({ label, maxAttempts, result, attempts }, null, 2)}\n`);
  try {
    const { attempts } = await retryOnDicePreconditionMiss({
      label, maxAttempts,
      attempt: async (attempt) => {
        const missPath = join(directory, `dice-precondition-miss.attempt-${attempt}.json`);
        const failurePath = join(directory, `dice-precondition-failure.attempt-${attempt}.json`);
        const cleanupPath = join(directory, `cleanup-incomplete.attempt-${attempt}.json`);
        await rm(missPath, { force: true });
        await rm(failurePath, { force: true });
        await rm(cleanupPath, { force: true });
        // 0.6.4 (#530, 0.6.3 release F1): an attempt whose cleanup was incomplete fails the run, even when it
        // also recorded a dice miss, so a stalled delete is never retried to a pass.
        const cleanupIncomplete = async () => {
          const record = await readFile(cleanupPath, 'utf8').then(JSON.parse, () => null);
          if (record) throw new Error(`${label}: attempt ${attempt} left its cleanup incomplete: ${record.problem}`);
        };
        try {
          await run({ attempt, env: { [ATTEMPT_ENV]: String(attempt), [MISS_PATH_ENV]: missPath,
            [FAILURE_PATH_ENV]: failurePath, [CLEANUP_INCOMPLETE_PATH_ENV]: cleanupPath } });
        } catch (error) {
          await cleanupIncomplete();
          let miss;
          try { miss = JSON.parse(await readFile(missPath, 'utf8')); } catch {
            const failure = await readFile(failurePath, 'utf8').then(JSON.parse, () => null);
            await rm(failurePath, { force: true });
            if (!failure?.message) throw error;
            throw Object.assign(new Error(`${error.message} The child failed: ${failure.message}`, { cause: error }),
              error.code ? { code: error.code } : {});
          }
          await supersedeAttemptArtifacts({ directory, attempt });
          throw new DicePreconditionMiss(miss.precondition, miss.dice);
        }
        await cleanupIncomplete();
        await rm(failurePath, { force: true });
        const recorded = await readFile(missPath, 'utf8').then(() => true, () => false);
        if (recorded) throw new Error(`${label}: attempt ${attempt} recorded a dice precondition miss but exited 0.`);
      },
      onMiss: ({ attempt, precondition }) => console.log(`[dice] ${label}: attempt ${attempt} of ${maxAttempts}, ` +
        `precondition not met (${precondition}); starting a fresh attempt.`),
    });
    await summarise('precondition met', attempts);
    return attempts;
  } catch (error) {
    await summarise(error.code === 'DICE_PRECONDITION_NEVER_MET' ? 'precondition never met' : 'failed', error.attempts ?? []);
    throw error;
  }
}

/** The files a failed attempt leaves that would read as a failure beside a later pass. */
export const isAttemptFailureArtifact = (name) => /^failure([-.]|$)/.test(name) || name.endsWith('.blocked.json') ||
  name.endsWith('.failure.json') || name.endsWith('.private-state.json') || name.endsWith('.precondition-not-met.json') ||
  /^dice-precondition-miss\.attempt-\d+\.json$/.test(name);

/**
 * Moves a missed attempt's failure files out of the evidence directory into
 * `attempt-N-precondition-not-met/`, so a later passing attempt's evidence never
 * sits beside a stale failure. Returns that folder, or null when nothing moved.
 */
export async function supersedeAttemptArtifacts({ directory, attempt, isArtifact = isAttemptFailureArtifact }) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((entry) => entry.isFile() && isArtifact(entry.name)).map(({ name }) => name);
  if (!names.length) return null;
  const folder = join(directory, `attempt-${attempt}-precondition-not-met`);
  await mkdir(folder, { recursive: true });
  for (const name of names) await rename(join(directory, name), join(folder, name));
  return folder;
}

/** Runs this script again as a child with `env` added; resolves on exit 0, else rejects. */
export function spawnScriptAttempt(scriptPath, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [...process.execArgv, scriptPath],
      { stdio: 'inherit', env: { ...process.env, ...env } });
    child.once('error', rejectPromise);
    child.once('exit', (code, signal) => (code === 0 && signal === null ? resolvePromise()
      : rejectPromise(new Error(`${scriptPath} exited with ${signal ?? `code ${code}`}.`))));
  });
}
