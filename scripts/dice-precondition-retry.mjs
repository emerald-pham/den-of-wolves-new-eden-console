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
