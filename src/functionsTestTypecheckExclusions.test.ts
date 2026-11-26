// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const CONFIG = resolve(process.cwd(), 'scripts/tsconfig.functions-tests.json');

// The Functions test type-check excludes files that failed it when it was
// introduced (#529). Lower this when #532 or #533 clear files from the list;
// never raise it: a new type error is fixed, not excluded.
const MAX_EXCLUSIONS = 55;

function readExclusions(): string[] {
  const { config, error } = ts.parseConfigFileTextToJson(CONFIG, readFileSync(CONFIG, 'utf8'));
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return (config as { exclude?: string[] }).exclude ?? [];
}

// A cheap ratchet on the exclusion list, without running tsc: the list only
// shrinks, stays sorted so additions show in review, and names no stale path.
describe('Functions test type-check exclusions', () => {
  const exclusions = readExclusions();

  it('names only files that exist', () => {
    const missing = exclusions.filter(path => !existsSync(resolve(dirname(CONFIG), path)));
    expect(missing).toEqual([]);
  });

  it('keeps the list sorted', () => {
    expect(exclusions).toEqual([...exclusions].sort());
  });

  it('never grows past the ratchet', () => {
    expect(exclusions.length).toBeLessThanOrEqual(MAX_EXCLUSIONS);
  });
});
