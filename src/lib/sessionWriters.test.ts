import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Session reconciliation decides what the client session holds. Its store
// wiring is the only application code allowed to call the store's session
// setters; every other writer hands an event to it instead. Tests and the
// shared test harness may still seed the store directly.

const SESSION_WIRING = 'src/lib/sessionDispatch.ts';

function applicationSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return path === join('src', 'test') ? [] : applicationSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('client session writers', () => {
  it('only the session reconciliation wiring calls the store session setters', () => {
    const writers = applicationSources('src').filter((path) => {
      if (path === join('src', 'store', 'useSessionStore.ts')) return false;
      const source = readFileSync(path, 'utf8');
      return /\bset(?:Session|Identity)\b(?!\s*:)/.test(source) || /useSessionStore\.setState\(/.test(source);
    });

    expect(writers).toEqual([SESSION_WIRING]);
  });
});
