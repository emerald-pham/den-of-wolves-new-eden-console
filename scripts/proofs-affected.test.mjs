import assert from 'node:assert/strict';
import test from 'node:test';
import { affectedRunners } from './proofs-affected.mjs';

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
