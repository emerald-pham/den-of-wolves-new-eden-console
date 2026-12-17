import { describe, expect, it } from 'vitest';
import { GM_ACCESS_TIMEOUT_MS, checkGmAccessPassword, isGmAccessActive } from './gmAccess';

// Test-only passphrase. Its digest was computed independently with
// `printf '%s' 'test-gm-passphrase' | shasum -a 256`, never with gmAccess.ts.
const TEST_PASSWORD = 'test-gm-passphrase';
const TEST_CONFIG = {
  passwordSha256: '6bf3552f42035f58d855c076cc36110a5b817a2f36a6da926697c8e5d7d06632',
};

describe('GM access password', () => {
  it('accepts only the password whose digest the server config holds', () => {
    expect(checkGmAccessPassword(TEST_PASSWORD, TEST_CONFIG)).toBe('accepted');
    expect(checkGmAccessPassword('not-the-password', TEST_CONFIG)).toBe('rejected');
    expect(checkGmAccessPassword('', TEST_CONFIG)).toBe('rejected');
    expect(checkGmAccessPassword(null, TEST_CONFIG)).toBe('rejected');
  });

  it('refuses every password when the server config is missing or malformed', () => {
    for (const config of [
      undefined,
      null,
      {},
      { passwordSha256: '' },
      { passwordSha256: 'not-a-digest' },
      { passwordSha256: TEST_CONFIG.passwordSha256.slice(1) },
      { passwordSha256: `${TEST_CONFIG.passwordSha256}00` },
      { passwordSha256: ` ${TEST_CONFIG.passwordSha256}` },
      { passwordSha256: TEST_CONFIG.passwordSha256.toUpperCase() },
      { passwordSha256: 42 },
    ]) {
      expect(checkGmAccessPassword(TEST_PASSWORD, config)).toBe('unconfigured');
    }
  });

  it('expires remembered GM access after the safety window', () => {
    const authenticatedAt = Date.now();
    expect(isGmAccessActive({ toMillis: () => authenticatedAt }, authenticatedAt + 1)).toBe(true);
    expect(isGmAccessActive(
      { toMillis: () => authenticatedAt },
      authenticatedAt + GM_ACCESS_TIMEOUT_MS,
    )).toBe(false);
  });
});


it('remembers server GM authorization for seven days and rejects future or invalid stamps', () => {
  const stamp = Date.parse('2026-10-01T00:00:00.000Z');
  expect(GM_ACCESS_TIMEOUT_MS).toBe(7 * 24 * 60 * 60 * 1000);
  expect(isGmAccessActive(stamp, stamp + 6 * 24 * 60 * 60 * 1000)).toBe(true);
  expect(isGmAccessActive(stamp, stamp + 7 * 24 * 60 * 60 * 1000)).toBe(false);
  expect(isGmAccessActive(stamp, stamp - 1)).toBe(false);
  expect(isGmAccessActive(NaN, stamp)).toBe(false);
});
