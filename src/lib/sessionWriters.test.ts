import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Session reconciliation decides what the client session holds. Its store
// wiring is the only application code allowed to call the store's session
// setters; every other writer hands an event to it instead. Tests and the
// shared test harness may still seed the store directly. This is a cheap
// source scan: it finds each setter however it is reached (called, passed,
// destructured or aliased), not a type-level proof.

const SESSION_WRITERS = [
  { name: 'setSession/setIdentity', pattern: /\bset(?:Session|Identity)\b/ },
  {
    name: 'useSessionStore.setState',
    pattern: /\buseSessionStore\s*\.\s*setState\b|\{[^}]*\bsetState\b[^}]*\}\s*=\s*useSessionStore\b/,
  },
  { name: 'setVoyage33MovementProjection', pattern: /\bsetVoyage33MovementProjection\b/ },
] as const;

/** The reconciliation wiring: every write it makes was decided by `reconcileSession`. */
const ALLOWED = [
  `${join('src', 'lib', 'sessionDispatch.ts')} setSession/setIdentity`,
  `${join('src', 'lib', 'sessionListener.ts')} setVoyage33MovementProjection`,
];

function applicationSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return path === join('src', 'test') ? [] : applicationSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('client session writers', () => {
  it('only the session reconciliation wiring reaches the store session setters', () => {
    const writers = applicationSources('src').flatMap((path) => {
      if (path === join('src', 'store', 'useSessionStore.ts')) return [];
      const source = readFileSync(path, 'utf8');
      return SESSION_WRITERS.filter(({ pattern }) => pattern.test(source)).map(({ name }) => `${path} ${name}`);
    });

    expect(writers).toEqual(ALLOWED);
  });
});
