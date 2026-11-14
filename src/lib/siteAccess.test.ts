import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasSiteUnlock,
  recordSiteUnlock,
  resolveSiteAccess,
  SITE_ACCESS_FORCE_STORAGE_KEY,
  sitePasswordMatches,
} from './siteAccess';
import siteAccessFixture from '@/test/siteAccessFixture.json';

// Test-only passwords. Each hash was computed independently with Node's
// crypto module, never with the module under test.
const TEST_PASSWORD_HASH = siteAccessFixture.passwordHash; // "wolf pack 7"
const LONG_PASSWORD_HASH = '485760915a80a8e7569917892908328e931e7fa5c2d34129f9496eb3acd21a6d';
const ACCENTED_PASSWORD_HASH = 'eaeeb2a47798b31b95d81616c325d229f2af59341da5808c798e3b2b33d368ed'; // "rûche des loups"
// The configured site password hash, pinned here so that changing the site
// password is a deliberate edit to both the source and this test.
const CONFIGURED_HASH = 'b9718bc2f857531bd6c2484a7b64206118b2620b743af0857f6a45e4658d786e';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

function throwingStorage(): Storage {
  const fail = () => { throw new Error('storage blocked'); };
  return { length: 0, clear: fail, getItem: fail, key: fail, removeItem: fail, setItem: fail };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('site password matching', () => {
  it('accepts the site password regardless of letter case and surrounding spaces', () => {
    expect(sitePasswordMatches('wolf pack 7', TEST_PASSWORD_HASH)).toBe(true);
    expect(sitePasswordMatches('  WOLF Pack 7 \t', TEST_PASSWORD_HASH)).toBe(true);
  });

  it('rejects a wrong, empty or inner-space-changed password', () => {
    expect(sitePasswordMatches('wolf pack 8', TEST_PASSWORD_HASH)).toBe(false);
    expect(sitePasswordMatches('wolfpack 7', TEST_PASSWORD_HASH)).toBe(false);
    expect(sitePasswordMatches('', TEST_PASSWORD_HASH)).toBe(false);
    expect(sitePasswordMatches('   ', TEST_PASSWORD_HASH)).toBe(false);
  });

  it('matches long and non-ASCII passwords', () => {
    expect(sitePasswordMatches(
      'The long site password for the New Eden console fleet, which spans more than one block',
      LONG_PASSWORD_HASH,
    )).toBe(true);
    expect(sitePasswordMatches('Rûche des loups', ACCENTED_PASSWORD_HASH)).toBe(true);
  });

  it('works in an insecure context where crypto.subtle is missing', () => {
    vi.stubGlobal('crypto', {});
    expect(sitePasswordMatches('Wolf Pack 7', TEST_PASSWORD_HASH)).toBe(true);
  });

  it('checks against the configured site password hash by default', () => {
    expect(sitePasswordMatches('wolf pack 7')).toBe(false);
    expect(resolveSiteAccess({ hostname: 'console.example.web.app', dev: false }).passwordHash)
      .toBe(CONFIGURED_HASH);
  });
});

describe('site unlock record', () => {
  it('survives on the browser for the same configured hash', () => {
    const storage = memoryStorage();
    expect(hasSiteUnlock(storage, TEST_PASSWORD_HASH)).toBe(false);
    recordSiteUnlock(storage, TEST_PASSWORD_HASH);
    expect(hasSiteUnlock(storage, TEST_PASSWORD_HASH)).toBe(true);
  });

  it('locks the browser again when the configured hash changes', () => {
    const storage = memoryStorage();
    recordSiteUnlock(storage, TEST_PASSWORD_HASH);
    expect(hasSiteUnlock(storage, LONG_PASSWORD_HASH)).toBe(false);
  });

  it('treats blocked or missing storage as locked without throwing', () => {
    expect(() => recordSiteUnlock(throwingStorage(), TEST_PASSWORD_HASH)).not.toThrow();
    expect(hasSiteUnlock(throwingStorage(), TEST_PASSWORD_HASH)).toBe(false);
    expect(hasSiteUnlock(undefined, TEST_PASSWORD_HASH)).toBe(false);
  });
});

describe('where the site gate is active', () => {
  it('is active on the deployed site and on a LAN preview of a production build', () => {
    for (const hostname of ['console.example.web.app', 'console.example.firebaseapp.com', '192.168.1.20']) {
      expect(resolveSiteAccess({ hostname, dev: false })).toEqual({
        active: true, passwordHash: CONFIGURED_HASH,
      });
    }
  });

  it('is inactive on loopback addresses', () => {
    for (const hostname of ['localhost', '127.0.0.1', '127.0.0.2', '[::1]', '::1', 'app.localhost']) {
      expect(resolveSiteAccess({ hostname, dev: false }).active).toBe(false);
    }
  });

  it('is inactive in Vite dev mode, even on a LAN address', () => {
    expect(resolveSiteAccess({ hostname: '192.168.1.20', dev: true }).active).toBe(false);
  });

  it('can be forced on locally with a test password hash', () => {
    const storage = memoryStorage();
    storage.setItem(SITE_ACCESS_FORCE_STORAGE_KEY, TEST_PASSWORD_HASH);
    expect(resolveSiteAccess({ hostname: '127.0.0.1', dev: true, storage })).toEqual({
      active: true, passwordHash: TEST_PASSWORD_HASH,
    });
  });

  it('ignores the force switch away from loopback and ignores a malformed switch', () => {
    const storage = memoryStorage();
    storage.setItem(SITE_ACCESS_FORCE_STORAGE_KEY, TEST_PASSWORD_HASH);
    expect(resolveSiteAccess({ hostname: 'console.example.web.app', dev: false, storage })).toEqual({
      active: true, passwordHash: CONFIGURED_HASH,
    });
    storage.setItem(SITE_ACCESS_FORCE_STORAGE_KEY, 'on');
    expect(resolveSiteAccess({ hostname: 'localhost', dev: false, storage }).active).toBe(false);
    expect(resolveSiteAccess({ hostname: 'localhost', dev: false, storage: throwingStorage() }).active)
      .toBe(false);
  });
});
