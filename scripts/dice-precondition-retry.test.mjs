import assert from 'node:assert/strict';
import test from 'node:test';
import { DicePreconditionMiss, retryOnDicePreconditionMiss } from './dice-precondition-retry.mjs';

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
