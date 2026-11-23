import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// #468/#487: the client command module's callable transport is the only client
// code that calls the Firebase Functions SDK; everything else sends through
// its transport port. `firebase.ts` only creates the SDK instance. Tests and
// the shared test harness may still mock the SDK. This is a cheap source scan,
// not a type-level proof.

const SDK_IMPORT = /from\s+['"]firebase\/functions['"]|import\(\s*['"]firebase\/functions['"]\s*\)/;

const ALLOWED = [
  join('src', 'lib', 'callableCommandTransport.ts'),
  join('src', 'lib', 'firebase.ts'),
];

function applicationSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return path === join('src', 'test') ? [] : applicationSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

it('only the command transport calls the Functions SDK', () => {
  const callers = applicationSources('src')
    .filter((path) => SDK_IMPORT.test(readFileSync(path, 'utf8')))
    .sort();

  expect(callers).toEqual([...ALLOWED].sort());
});
