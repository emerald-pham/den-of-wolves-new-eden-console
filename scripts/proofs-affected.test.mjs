import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { affectedRunners, analyseChange } from './proofs-affected.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SPARSE_BASE = 'scripts/test-pc10-7-base-sparse.emulator.mjs';

// Fixture runner sources: the runner calls a callable through a shared harness
// it imports, the way the native proofs drive callables by name.
const fixtureSources = {
  'scripts/test-alpha.emulator.mjs': [
    "import { drive } from './alpha-harness.mjs';",
    "await drive('getWolfRangeActionChoice');",
  ].join('\n'),
  'scripts/alpha-harness.mjs': "export const drive = (name) => name; await call('submitWolfRangeAction', {});",
  'scripts/test-beta.emulator.mjs': "await call('joinSession', {}); // getWolfRangeActionChoiceLater is not this callable",
  'scripts/test-gamma.emulator.mjs': "const snap = await db.doc(`sessions/${id}/wolfAttackWindow/current`).get();",
};

test('a runner that calls a changed callable through its harness is listed, and one that does not is not', () => {
  const result = affectedRunners({
    callables: ['submitWolfRangeAction'],
    sources: fixtureSources,
  });
  assert.deepEqual(result.map(({ runner }) => runner), ['scripts/test-alpha.emulator.mjs']);
});

test('a runner that reads a changed projection document is listed', () => {
  const result = affectedRunners({
    projections: ['wolfAttackWindow'],
    sources: fixtureSources,
  });
  assert.deepEqual(result, [{ runner: 'scripts/test-gamma.emulator.mjs', reasons: ['reads wolfAttackWindow'] }]);
});

test('a runner whose own source or imported harness changed is listed', () => {
  const result = affectedRunners({
    changedFiles: ['scripts/alpha-harness.mjs', 'src/App.tsx'],
    sources: fixtureSources,
  });
  assert.deepEqual(result, [{ runner: 'scripts/test-alpha.emulator.mjs', reasons: ['changed scripts/alpha-harness.mjs'] }]);
});

test('a runner that loads a changed Functions module, compiled or from source, is listed', () => {
  const sources = {
    'scripts/test-delta.emulator.mjs': "const { jumpFuelCost } = require('../functions/lib/jumpDrive.js');",
    'functions/src/reader.emulator.test.ts': "import { createReader } from './memberSessionCallable';",
    'scripts/test-epsilon.emulator.mjs': "const { recommendedRoleIds } = require('../functions/lib/roleConfiguration.js');",
  };
  const result = affectedRunners({
    modules: ['functions/src/jumpDrive.ts', 'functions/src/memberSessionCallable.ts'],
    sources,
  });
  assert.deepEqual(result, [
    { runner: 'functions/src/reader.emulator.test.ts', reasons: ['loads functions/src/memberSessionCallable.ts'] },
    { runner: 'scripts/test-delta.emulator.mjs', reasons: ['loads functions/src/jumpDrive.ts'] },
  ]);
});

// Acceptance against the real repository: a one-line edit inside a declaration
// in the current tree, as `git diff -U0` would report it.
async function editInside(path, declaration) {
  const lines = (await readFile(join(root, path), 'utf8')).split('\n');
  const at = lines.findIndex((line) => declaration.test(line));
  assert.ok(at >= 0, `${declaration} is declared in ${path}`);
  const line = at + 2; // the first line of its body, 1-based
  return [
    `diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
    `@@ -${line} +${line} @@`, `-${lines[line - 1]}`, '+  // edited', '',
  ].join('\n');
}
const readCurrent = (path) => readFile(join(root, path), 'utf8').catch(() => null);

test('a change to getWolfRangeActionChoice lists the sparse Base runner', async () => {
  const diff = await editInside('functions/src/index.ts', /^export const getWolfRangeActionChoice\b/);
  const result = await analyseChange({ root, diff, readOld: readCurrent });
  assert.ok(result.callables.includes('getWolfRangeActionChoice'));
  const sparse = result.runners.find(({ runner }) => runner === SPARSE_BASE);
  assert.ok(sparse?.reasons.includes('calls getWolfRangeActionChoice'), JSON.stringify(sparse));
});

test('a change to the helper that names the Battle Sheet operator lists the sparse Base runner, as #628 should have', async () => {
  const diff = await editInside('functions/src/index.ts', /^function aegisBattleSheetOperatorRoleId\(/);
  const result = await analyseChange({ root, diff, readOld: readCurrent });
  const sparse = result.runners.find(({ runner }) => runner === SPARSE_BASE);
  assert.ok(sparse?.reasons.includes('calls getWolfRangeActionChoice'), JSON.stringify(sparse));
});

test('a change in a module the callable imports lists the callable and its runner', async () => {
  const diff = await editInside('functions/src/requestGuards.ts', /^export function requireSessionRequest\b/);
  const result = await analyseChange({ root, diff, readOld: readCurrent });
  assert.ok(result.callables.includes('getWolfRangeActionChoice'));
  assert.ok(result.runners.some(({ runner }) => runner === SPARSE_BASE));
});

test('a change to one row of a table keyed by callable name changes that callable, not every reader of the table', async () => {
  const diff = await editInside('functions/src/actionAdmission.ts', /^  getWolfRangeActionChoice: \{/);
  const result = await analyseChange({ root, diff, readOld: readCurrent });
  assert.ok(result.callables.includes('getWolfRangeActionChoice'));
  assert.ok(!result.callables.includes('claimSeat'), 'claimSeat reads the table but not this row');
  assert.ok(result.runners.some(({ runner }) => runner === SPARSE_BASE));
});
