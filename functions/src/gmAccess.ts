import { createHash, timingSafeEqual } from 'node:crypto';

export const GM_ACCESS_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The shared GM password lives only in this server-only Firestore document,
 * never in the repository: `{ passwordSha256: <64 lowercase hex characters> }`.
 * Firestore rules deny every client read and write of `serverConfig`, so only
 * Cloud Functions can see the digest. The owner sets it in the Firebase console.
 */
export const GM_ACCESS_CONFIG_PATH = 'serverConfig/gmAccess';

export type GmAccessPasswordCheck = 'accepted' | 'rejected' | 'unconfigured';

const SHA256_HEX = /^[0-9a-f]{64}$/;

function configuredDigest(config: unknown): Buffer | null {
  if (typeof config !== 'object' || config === null) return null;
  const value = (config as { passwordSha256?: unknown }).passwordSha256;
  return typeof value === 'string' && SHA256_HEX.test(value)
    ? Buffer.from(value, 'hex')
    : null;
}

/**
 * Check a submitted GM password against the server config document's data.
 * A missing or malformed config is `unconfigured`, so every login fails closed.
 */
export function checkGmAccessPassword(password: unknown, config: unknown): GmAccessPasswordCheck {
  const expected = configuredDigest(config);
  if (!expected) return 'unconfigured';
  if (typeof password !== 'string' || password.length === 0) return 'rejected';
  const digest = createHash('sha256').update(password, 'utf8').digest();
  return timingSafeEqual(digest, expected) ? 'accepted' : 'rejected';
}

function timestampMillis(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value !== 'object' || value === null) return null;
  if ('toMillis' in value && typeof value.toMillis === 'function') {
    const millis = value.toMillis();
    return typeof millis === 'number' ? millis : null;
  }
  if ('toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date ? date.getTime() : null;
  }
  return null;
}

export function isGmAccessActive(value: unknown, now = Date.now()): boolean {
  const authenticatedAt = timestampMillis(value);
  return authenticatedAt !== null && Number.isFinite(authenticatedAt) &&
    now >= authenticatedAt && now - authenticatedAt < GM_ACCESS_TIMEOUT_MS;
}
