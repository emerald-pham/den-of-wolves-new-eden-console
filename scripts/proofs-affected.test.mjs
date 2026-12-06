import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { affectedRunners, analyseChange, formatReport } from './proofs-affected.mjs';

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
  const diff = await editInside('functions/src/actionAdmission.ts', /^ {2}getWolfRangeActionChoice: \{/);
  const result = await analyseChange({ root, diff, readOld: readCurrent });
  assert.ok(result.callables.includes('getWolfRangeActionChoice'));
  assert.ok(!result.callables.includes('claimSeat'), 'claimSeat reads the table but not this row');
  assert.ok(result.runners.some(({ runner }) => runner === SPARSE_BASE));
});

// A fixture repository: a projection a changed callable writes is changed; one
// it only reads is not.
async function fixtureRepository(files) {
  const directory = await mkdtemp(join(tmpdir(), 'proofs-affected-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(directory, path, '..'), { recursive: true });
    await writeFile(join(directory, path), text);
  }
  return directory;
}

test('a runner that reads a projection the changed code writes is listed, and one that reads only what it reads is not', async () => {
  const index = [
    "import { db } from './db';",
    'function attackWindowRef(sessionId: string) {',
    '  return db.doc(`sessions/${sessionId}/wolfAttackWindow/current`);',
    '}',
    'export const onAttackChange = trigger(async (sessionId: string) => {',
    '  const group = await db.doc(`sessions/${sessionId}/fleetGroups/fleet-1`).get();',
    '  const windowRef = attackWindowRef(sessionId);',
    '  await windowRef.set({ open: group.exists });',
    '});',
    '',
  ].join('\n');
  const repository = await fixtureRepository({
    'functions/src/db.ts': 'export const db = {} as any;\n',
    'functions/src/index.ts': index,
    'scripts/test-reads-window.emulator.mjs': "await db.doc(`sessions/${id}/wolfAttackWindow/current`).get();\n",
    'scripts/test-reads-group.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/fleet-1`).get();\n",
  });
  const diff = [
    'diff --git a/functions/src/index.ts b/functions/src/index.ts',
    '--- a/functions/src/index.ts', '+++ b/functions/src/index.ts',
    '@@ -8 +8 @@', '-  await windowRef.set({ open: true });', '+  await windowRef.set({ open: group.exists });', '',
  ].join('\n');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.runners, [{ runner: 'scripts/test-reads-window.emulator.mjs', reasons: ['reads wolfAttackWindow'] }]);
});

test('a write to one serverState document does not list runners that read only another', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'export const refreshWing = trigger(async (sessionId: string) => {',
      '  await db.doc(`sessions/${sessionId}/serverState/pdfEscortWing`).set({ ready: true });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-wing.emulator.mjs': "await db.doc(`sessions/${id}/serverState/pdfEscortWing`).get();\n",
    'scripts/test-reads-navigation.emulator.mjs': "await db.doc(`sessions/${id}/serverState/navigation`).get();\n",
  });
  const diff = [
    'diff --git a/functions/src/index.ts b/functions/src/index.ts',
    '--- a/functions/src/index.ts', '+++ b/functions/src/index.ts',
    '@@ -2 +2 @@', '-  await db.doc(`sessions/${sessionId}/serverState/pdfEscortWing`).set({});',
    '+  await db.doc(`sessions/${sessionId}/serverState/pdfEscortWing`).set({ ready: true });', '',
  ].join('\n');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.runners, [{ runner: 'scripts/test-reads-wing.emulator.mjs', reasons: ['reads pdfEscortWing'] }]);
});

test('npm run proofs:affected -- <base> prints the report for the change since that base', () => {
  const output = execFileSync('npm', ['run', '--silent', 'proofs:affected', '--', 'HEAD'], { cwd: root, encoding: 'utf8' });
  assert.match(output, /^Native proofs affected since HEAD \(merge base [0-9a-f]{12}, working tree included\):/);
  assert.match(output, /Rerun each listed runner, or waive it with a reason/);
});

// Emulator proofs that run through a wrapper: the wrapper starts Vitest with a
// config whose `include` names the proof bodies, which reach callables
// through `.ts` harnesses and the client modules under `src/`.
const editLine = (path, line, before, after) => [
  `diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
  `@@ -${line} +${line} @@`, `-${before}`, `+${after}`, '',
].join('\n');

async function wrappedProofRepository(extra = {}) {
  return fixtureRepository({
    'functions/src/index.ts': [
      'export const joinSession = onCall(async () => {',
      '  return 1;',
      '});',
      'export const resumeSession = onCall(async () => {',
      '  return 2;',
      '});',
      '',
    ].join('\n'),
    'scripts/test-wrapped.emulator.mjs': "const command = ['npx', 'vitest', 'run', '--config', 'scripts/wrapped.vitest.config.mjs'];\n",
    'scripts/wrapped.vitest.config.mjs': "export default { test: { include: ['tests/reconnect/**/*.emulator.test.ts'] } };\n",
    'tests/reconnect/seat.emulator.test.ts': "import { join } from './harness';\nawait join();\n",
    'tests/reconnect/harness.ts': "export const join = () => call('joinSession', {});\n",
    'tests/reconnect/resume.emulator.test.ts': "import { resume } from '@/lib/resume';\nawait resume();\n",
    'src/lib/resume.ts': "export const resume = () => httpsCallable(functions, 'resumeSession')({});\n",
    'scripts/test-unrelated.emulator.mjs': "await call('someOtherCallable', {});\n",
    ...extra,
  });
}

test('a wrapper runner is listed when a proof body its Vitest config includes calls a changed callable through a .ts harness', async () => {
  const repository = await wrappedProofRepository();
  const diff = editLine('functions/src/index.ts', 2, '  return 0;', '  return 1;');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.runners, [{ runner: 'scripts/test-wrapped.emulator.mjs', reasons: ['calls joinSession'] }]);
});

test('a wrapper runner is listed when a proof body reaches a changed callable through a client module it imports', async () => {
  const repository = await wrappedProofRepository();
  const diff = editLine('functions/src/index.ts', 5, '  return 0;', '  return 2;');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.runners, [{ runner: 'scripts/test-wrapped.emulator.mjs', reasons: ['calls resumeSession'] }]);
});

test('a companion emulator proof is a runner, listed when the rules change', async () => {
  const repository = await wrappedProofRepository({
    'firestore.rules': "rules_version = '2';\n",
    'companion/boundary.emulator.mjs': "await getDocs(collection(db, 'castingWorkspaces'));\n",
  });
  const diff = editLine('firestore.rules', 1, "rules_version = '1';", "rules_version = '2';");
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.ok(result.runners.some(({ runner }) => runner === 'companion/boundary.emulator.mjs'), JSON.stringify(result.runners));
});

test('an emulator proof no runner includes is reported as not analysed and must be rerun, never silently dropped', async () => {
  const repository = await wrappedProofRepository({
    'tests/orphan/lost.emulator.test.ts': "await call('joinSession', {});\n",
  });
  const diff = editLine('functions/src/index.ts', 2, '  return 0;', '  return 1;');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.uncreditedProofs, ['tests/orphan/lost.emulator.test.ts']);
  const report = formatReport({ base: 'base', mergeBase: '0'.repeat(40), result });
  assert.match(report, /no runner found.*rerun each by hand[^\n]*\n {2}tests\/orphan\/lost\.emulator\.test\.ts/is);
});

test('a row edit still lists the proofs whose cases enumerate the whole keyed table', async () => {
  const repository = await fixtureRepository({
    'functions/src/admission.ts': [
      'export const ADMISSION = {',
      '  claimSeat: {',
      "    actor: ['member'],",
      '  },',
      '  joinSession: {',
      "    actor: ['anyone'],",
      '  },',
      '};',
      '',
    ].join('\n'),
    'functions/src/index.ts': [
      "import { ADMISSION } from './admission';",
      'export const claimSeat = onCall(async () => ADMISSION.claimSeat);',
      'export const joinSession = onCall(async () => ADMISSION.joinSession);',
      '',
    ].join('\n'),
    'functions/src/testing/receiptCases.ts': [
      "import { ADMISSION } from '../admission';",
      'export const receiptCases = () => Object.keys(ADMISSION).map((name) => ({ name }));',
      '',
    ].join('\n'),
    'functions/src/receipt.emulator.test.ts': "import { receiptCases } from './testing/receiptCases';\nfor (const each of receiptCases()) run(each);\n",
    'scripts/test-receipt.emulator.mjs': "const command = ['npx', 'vitest', 'run', '--config', 'scripts/receipt-emulator.vitest.config.mjs'];\n",
    'scripts/receipt-emulator.vitest.config.mjs': "export default { test: { include: ['functions/src/**/*.emulator.test.ts'] } };\n",
  });
  const diff = editLine('functions/src/admission.ts', 3, "    actor: ['anyone'],", "    actor: ['member'],");
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.callables, ['claimSeat'], 'row precision keeps joinSession out');
  assert.deepEqual(result.runners.map(({ runner }) => runner), [
    'functions/src/receipt.emulator.test.ts',
    'scripts/test-receipt.emulator.mjs',
  ]);
});

test('a projection the changed code writes through a returned write plan is changed', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'export const releaseSeat = onCall(async (sessionId: string, seatId: string) => {',
      '  const seatRef = db.doc(`sessions/${sessionId}/seats/${seatId}`);',
      '  return runCommand({',
      '    plan: async () => ({',
      "      writes: [{ kind: 'update', reference: seatRef, fields: { status: 'open' } }],",
      '    }),',
      '  });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-seats.emulator.mjs': "await db.doc(`sessions/${id}/seats/${seat}`).get();\n",
    'scripts/test-reads-other.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/one`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 5,
    "      writes: [{ kind: 'update', reference: seatRef, fields: {} }],",
    "      writes: [{ kind: 'update', reference: seatRef, fields: { status: 'open' } }],");
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.ok(result.projections.includes('seats'), JSON.stringify(result.projections));
  assert.deepEqual(result.runners, [{ runner: 'scripts/test-reads-seats.emulator.mjs', reasons: ['reads seats'] }]);
});

test('a projection a helper in another module writes is changed when its caller changes', async () => {
  const repository = await fixtureRepository({
    'functions/src/audit.ts': [
      'export async function recordAudit(tx: Tx, sessionId: string) {',
      '  tx.set(db.doc(`sessions/${sessionId}/auditTrail/latest`), { at: 1 });',
      '}',
      '',
    ].join('\n'),
    'functions/src/index.ts': [
      "import { recordAudit } from './audit';",
      'export const kickPlayer = onCall(async (tx: Tx, sessionId: string) => {',
      '  await recordAudit(tx, sessionId);',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-audit.emulator.mjs': "await db.doc(`sessions/${id}/auditTrail/latest`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 3, '  await recordAudit(tx, "x");', '  await recordAudit(tx, sessionId);');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.ok(result.projections.includes('auditTrail'), JSON.stringify(result.projections));
  assert.ok(result.runners.some(({ runner, reasons }) => runner === 'scripts/test-reads-audit.emulator.mjs' && reasons.includes('reads auditTrail')),
    JSON.stringify(result.runners));
});

const reportFor = (result) => formatReport({ base: 'base', mergeBase: '0'.repeat(40), result: {
  callables: [], projections: [], modules: [], runners: [], unanalysed: [], uncreditedProofs: [], ...result,
} });

test('the report asks for a browser-member judgement only for client files and server changes, not for harness files', () => {
  const harnessOnly = reportFor({ unanalysed: ['scripts/emulator-resource-registry.mjs'] });
  assert.match(harnessOnly, /Not analysed \(1\)[^\n]*\n {2}scripts\/emulator-resource-registry\.mjs/);
  assert.doesNotMatch(harnessOnly, /browser-member/i);

  const serverOnly = reportFor({ callables: ['joinSession'] });
  assert.match(serverOnly, /browser-member/i);

  const client = reportFor({ unanalysed: ['src/App.tsx'] });
  assert.match(client, /browser-member[^\n]*\n {2}src\/App\.tsx/i);
});

// Risk review 2, S8: a write the tool cannot trace must never close the report
// with a silent "none".
test('a write through a path-string helper, composed from another helper, lists the runner that reads that document', async () => {
  const repository = await fixtureRepository({
    'functions/src/choices.ts': [
      'function choicesPath(sessionId: string): string {',
      '  return `sessions/${sessionId}/reclamationChoices`;',
      '}',
      'export function choicePath(sessionId: string, id: string): string {',
      '  return `${choicesPath(sessionId)}/${id}`;',
      '}',
      '',
    ].join('\n'),
    'functions/src/index.ts': [
      "import { choicePath } from './choices';",
      'export const chooseReclamation = onCall(async (tx: Tx, sessionId: string, id: string) => {',
      '  tx.set(db.doc(choicePath(sessionId, id)), { chosen: true });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-choices.emulator.mjs': "await db.doc(`sessions/${id}/reclamationChoices/${choice}`).get();\n",
    'scripts/test-reads-other.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/one`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 3, '  tx.set(db.doc(choicePath(sessionId, id)), {});',
    '  tx.set(db.doc(choicePath(sessionId, id)), { chosen: true });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.ok(result.projections.includes('reclamationChoices'), JSON.stringify(result.projections));
  assert.ok(result.runners.some(({ runner, reasons }) => runner === 'scripts/test-reads-choices.emulator.mjs'
    && reasons.includes('reads reclamationChoices')), JSON.stringify(result.runners));
  assert.deepEqual(result.notAnalysedWrites, []);
});

test('a write reference the tool cannot resolve is printed as not analysed with its declaration and file, never as a bare none', async () => {
  const repository = await fixtureRepository({
    'functions/src/writer.ts': [
      'export function writeAt(tx: Tx, path: string) {',
      '  tx.set(db.doc(path), { at: 1 });',
      '}',
      '',
    ].join('\n'),
    'functions/src/index.ts': [
      "import { writeAt } from './writer';",
      'export const stampRecord = onCall(async (tx: Tx, path: string) => writeAt(tx, path));',
      '',
    ].join('\n'),
    'scripts/test-reads-other.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/one`).get();\n",
  });
  const diff = editLine('functions/src/writer.ts', 2, '  tx.set(db.doc(path), {});', '  tx.set(db.doc(path), { at: 1 });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'writeAt', file: 'functions/src/writer.ts' }]);
  const report = formatReport({ base: 'base', mergeBase: '0'.repeat(40), result });
  assert.match(report, /Not analysed — must rerun or waive[^\n]*\n {2}functions\/src\/writer\.ts writeAt: /);
  assert.doesNotMatch(report, /:\n\n {2}none\n/);
});

test('a scheduler or trigger that writes the session document is printed as not analysed, since no runner calls it by name', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      "export const expireStaleSessions = onSchedule('* * * * *', async (sessionId: string) => {",
      '  await db.doc(`sessions/${sessionId}`).update({ phase: "closed" });',
      '});',
      'export const joinSession = onCall(async (sessionId: string) => {',
      '  await db.doc(`sessions/${sessionId}`).update({ joined: true });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-session.emulator.mjs': "await db.doc(`sessions/${id}`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 2, '  await db.doc(`sessions/${sessionId}`).update({});',
    '  await db.doc(`sessions/${sessionId}`).update({ phase: "closed" });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'expireStaleSessions', file: 'functions/src/index.ts' }]);
  const report = formatReport({ base: 'base', mergeBase: '0'.repeat(40), result });
  assert.match(report, /Not analysed — must rerun or waive[^\n]*\n {2}functions\/src\/index\.ts expireStaleSessions: [^\n]*sessions/);
});

// Risk review 3, S11: each write shape below used to print nothing for its unresolved part.
test('a write whose path falls back to a literal (`a ?? b`) is traced through the literal and printed as partly resolved', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'export const recordReceipt = onCall(async (tx: Tx, input: Input, sessionId: string, id: string) => {',
      '  tx.set(db.doc(input.receiptPath ?? `sessions/${sessionId}/commandReceipts/${id}`), { done: true });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-receipts.emulator.mjs': "await db.doc(`sessions/${id}/commandReceipts/${request}`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 2,
    '  tx.set(db.doc(input.receiptPath ?? `sessions/${sessionId}/commandReceipts/${id}`), {});',
    '  tx.set(db.doc(input.receiptPath ?? `sessions/${sessionId}/commandReceipts/${id}`), { done: true });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.ok(result.runners.some(({ runner }) => runner === 'scripts/test-reads-receipts.emulator.mjs'), JSON.stringify(result.runners));
  // The caller-supplied side (`input.receiptPath`) names a document no runner
  // can be traced to, so the write is printed as well as traced.
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'recordReceipt', file: 'functions/src/index.ts' }]);
  assert.match(result.notAnalysedWrites[0].reason, /input\.receiptPath[^\n]*partly resolved/);
});

test('a write whose path is chosen by `a ? b : c` with one unresolvable side is traced through the literal and printed as partly resolved', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'export const recordReceipt = onCall(async (tx: Tx, input: Input, sessionId: string, id: string) => {',
      '  tx.set(db.doc(input.custom ? input.receiptPath : `sessions/${sessionId}/commandReceipts/${id}`), { done: true });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-receipts.emulator.mjs': "await db.doc(`sessions/${id}/commandReceipts/${request}`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 2,
    '  tx.set(db.doc(input.custom ? input.receiptPath : `sessions/${sessionId}/commandReceipts/${id}`), {});',
    '  tx.set(db.doc(input.custom ? input.receiptPath : `sessions/${sessionId}/commandReceipts/${id}`), { done: true });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.ok(result.runners.some(({ runner }) => runner === 'scripts/test-reads-receipts.emulator.mjs'), JSON.stringify(result.runners));
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'recordReceipt', file: 'functions/src/index.ts' }]);
  assert.match(result.notAnalysedWrites[0].reason, /input\.receiptPath[^\n]*partly resolved/);
});

test('a write through a snapshot\'s `.ref` or a reference parameter is printed as not analysed, never dropped', async () => {
  const repository = await fixtureRepository({
    'functions/src/holders.ts': [
      'export function releaseHolder(tx: Tx, holder: DocumentReference) {',
      '  tx.update(holder, { held: false });',
      '}',
      'export function clearHolder(holder: DocumentReference) {',
      '  return holder.delete();',
      '}',
      '',
    ].join('\n'),
    'functions/src/index.ts': [
      "import { clearHolder, releaseHolder } from './holders';",
      'export const releaseSeat = onCall(async (tx: Tx, sessionId: string) => {',
      '  const seat = await tx.get(db.doc(`sessions/${sessionId}/seats/helm`));',
      "  tx.update(seat.ref, { status: 'open' });",
      '});',
      'export const resetHolder = onCall(async (tx: Tx, holder: DocumentReference) => {',
      '  releaseHolder(tx, holder);',
      '  await clearHolder(holder);',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-other.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/one`).get();\n",
  });
  const diff = [
    editLine('functions/src/holders.ts', 2, '  tx.update(holder, {});', '  tx.update(holder, { held: false });'),
    editLine('functions/src/holders.ts', 5, '  return holder.set({});', '  return holder.delete();').split('\n').slice(3).join('\n'),
    editLine('functions/src/index.ts', 4, '  tx.update(seat.ref, {});', "  tx.update(seat.ref, { status: 'open' });"),
  ].join('');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })), [
    { declaration: 'clearHolder', file: 'functions/src/holders.ts' },
    { declaration: 'releaseHolder', file: 'functions/src/holders.ts' },
    { declaration: 'releaseSeat', file: 'functions/src/index.ts' },
  ]);
  assert.match(result.notAnalysedWrites[2].reason, /seat\.ref/);
  const report = formatReport({ base: 'base', mergeBase: '0'.repeat(40), result });
  assert.match(report, /Not analysed — must rerun or waive \(3\)/);
});

test('a write through a bare-name reference helper is traced through its path argument, and printed when nothing resolves', async () => {
  const repository = await fixtureRepository({
    'functions/src/dismantling.ts': [
      'function doc(db: Db, path: string): DocumentReference {',
      '  return db.doc(path) as DocumentReference;',
      '}',
      'function inboxPath(sessionId: string, shipId: string): string {',
      "  return 'sessions/' + sessionId + '/dismantlingInboxes/' + shipId;",
      '}',
      'export function createDismantlingCallables(db: Db) {',
      '  return {',
      '    notifyTarget: onCall(async (tx: Tx, sessionId: string, shipId: string) => {',
      '      tx.set(doc(db, inboxPath(sessionId, shipId)), { seen: false });',
      '    }),',
      '    stampRecord: onCall(async (tx: Tx, input: Input) => {',
      '      tx.set(doc(db, input.path), { at: 1 });',
      '    }),',
      '  };',
      '}',
      '',
    ].join('\n'),
    'scripts/test-reads-inbox.emulator.mjs': "await db.doc(`sessions/${id}/dismantlingInboxes/${ship}`).get();\n",
    'scripts/test-reads-other.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/one`).get();\n",
  });
  const diff = [
    editLine('functions/src/dismantling.ts', 10, '      tx.set(doc(db, inboxPath(sessionId, shipId)), {});',
      '      tx.set(doc(db, inboxPath(sessionId, shipId)), { seen: false });'),
    editLine('functions/src/dismantling.ts', 13, '      tx.set(doc(db, input.path), {});', '      tx.set(doc(db, input.path), { at: 1 });')
      .split('\n').slice(3).join('\n'),
  ].join('');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.runners.map(({ runner }) => runner), ['scripts/test-reads-inbox.emulator.mjs']);
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'createDismantlingCallables', file: 'functions/src/dismantling.ts' }]);
  assert.match(result.notAnalysedWrites[0].reason, /doc\(db, input\.path\)/);
});

test('a collection named by a single-segment helper inside a structural path is traced', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'function recordsCollection(kind: string): string {',
      "  return kind === 'alpha' ? 'alphaRecords' : 'betaRecords';",
      '}',
      'export const writeRecord = onCall(async (tx: Tx, sessionId: string, kind: string, id: string) => {',
      '  tx.set(db.doc(`sessions/${sessionId}/${recordsCollection(kind)}/${id}`), { at: 1 });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-alpha.emulator.mjs': "await db.doc(`sessions/${id}/alphaRecords/${record}`).get();\n",
    'scripts/test-reads-other.emulator.mjs': "await db.doc(`sessions/${id}/fleetGroups/one`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 5,
    '  tx.set(db.doc(`sessions/${sessionId}/${recordsCollection(kind)}/${id}`), {});',
    '  tx.set(db.doc(`sessions/${sessionId}/${recordsCollection(kind)}/${id}`), { at: 1 });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.runners.map(({ runner }) => runner), ['scripts/test-reads-alpha.emulator.mjs']);
});

test('a scheduler built through a two-level factory that writes the session document is printed as not analysed', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'function scheduleEvery(schedule: string, run: Handler) {',
      '  return onSchedule(schedule, run);',
      '}',
      'function createSweeper(run: Handler) {',
      "  return scheduleEvery('* * * * *', run);",
      '}',
      'export const sweepSessions = createSweeper(async (sessionId: string) => {',
      '  await db.doc(`sessions/${sessionId}`).update({ swept: true });',
      '});',
      '',
    ].join('\n'),
    'scripts/test-reads-session.emulator.mjs': "await db.doc(`sessions/${id}`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 8, '  await db.doc(`sessions/${sessionId}`).update({});',
    '  await db.doc(`sessions/${sessionId}`).update({ swept: true });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'sweepSessions', file: 'functions/src/index.ts' }]);
  assert.match(result.notAnalysedWrites[0].reason, /scheduler or trigger/);
});

// Risk review 4, N18: a sibling factory that reaches the same factory deeper
// must not hide the shallower route to a scheduler within three factories.
test('a scheduler reached within three factories is printed as not analysed even when a sibling factory reaches the same factory first', async () => {
  const repository = await fixtureRepository({
    'functions/src/index.ts': [
      'function scheduleEvery(schedule: string, run: Handler) {',
      '  return onSchedule(schedule, run);',
      '}',
      'function scheduleSweep(run: Handler) {',
      "  return scheduleEvery('* * * * *', run);",
      '}',
      'function createSweeper(run: Handler) {',
      '  return scheduleSweep(run);',
      '}',
      'function withSweepLogging(run: Handler) {',
      '  return createSweeper(run);',
      '}',
      'export const sweepSessions = withSweepLogging(createSweeper(async (sessionId: string) => {',
      '  await db.doc(`sessions/${sessionId}`).update({ swept: true });',
      '}));',
      '',
    ].join('\n'),
    'scripts/test-reads-session.emulator.mjs': "await db.doc(`sessions/${id}`).get();\n",
  });
  const diff = editLine('functions/src/index.ts', 14, '  await db.doc(`sessions/${sessionId}`).update({});',
    '  await db.doc(`sessions/${sessionId}`).update({ swept: true });');
  const result = await analyseChange({ root: repository, diff, readOld: async () => null });
  assert.deepEqual(result.notAnalysedWrites.map(({ declaration, file }) => ({ declaration, file })),
    [{ declaration: 'sweepSessions', file: 'functions/src/index.ts' }]);
  assert.match(result.notAnalysedWrites[0].reason, /scheduler or trigger/);
});

// Native runners outside `test-*.emulator.mjs` (#657): the HTTP runners and the
// entry scripts built on the shared emulator session factory, which drive the
// same callables (the factory clears the cycle 1 briefing by default).
const factorySources = {
  'scripts/pc07-authenticated-session.mjs': [
    'export async function createPc07AuthenticatedSession(name, count, { clearBriefing = true } = {}) {',
    "  if (clearBriefing) await call('clearTurnAdvanceInterstitial', {});",
    '}',
  ].join('\n'),
  'scripts/pc09-omega-proof.mjs': [
    "import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';",
    "await createPc07AuthenticatedSession('omega');",
  ].join('\n'),
  'scripts/pc09-omega-proof.test.mjs': "import { omega } from './pc09-omega-proof.mjs';\n",
  'scripts/omega-driver.mjs': "import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';\nexport const drive = () => createPc07AuthenticatedSession('drive');\n",
  'scripts/omega-render.mjs': "import { drive } from './omega-driver.mjs';\nawait drive();\n",
  'scripts/test-zeta-http.mjs': "await call('joinSession', {});\n",
  'scripts/unrelated-tool.mjs': "await call('clearTurnAdvanceInterstitial', {});\n",
};

test('an HTTP runner (scripts/test-*-http.mjs) that calls a changed callable is listed', () => {
  const result = affectedRunners({ callables: ['joinSession'], sources: factorySources });
  assert.deepEqual(result, [{ runner: 'scripts/test-zeta-http.mjs', reasons: ['calls joinSession'] }]);
});

test('an entry script built on createPc07AuthenticatedSession is a runner, but the factory, a helper another script imports, a unit test and an unrelated tool are not', () => {
  const result = affectedRunners({ callables: ['clearTurnAdvanceInterstitial'], sources: factorySources });
  assert.deepEqual(result.map(({ runner }) => runner), ['scripts/omega-render.mjs', 'scripts/pc09-omega-proof.mjs']);
});

test('a change to clearTurnAdvanceInterstitial lists the runners outside test-*.emulator.mjs that reach it', async () => {
  const diff = await editInside('functions/src/index.ts', /^export const clearTurnAdvanceInterstitial\b/);
  const result = await analyseChange({ root, diff, readOld: readCurrent });
  assert.ok(result.callables.includes('clearTurnAdvanceInterstitial'));
  const listed = new Set(result.runners.map(({ runner }) => runner));
  for (const runner of [
    'scripts/test-pc07-navigation-http.mjs',
    'scripts/test-pc08-union-shuttle-proof.mjs',
    'scripts/pc09-p-station-producer-auth-proof.mjs',
    'scripts/test-pc07-normal-ui.mjs',
    'scripts/test-pc09-wolf-agent-detector-http.mjs',
    'scripts/test-pc09-composed-attack-http.mjs',
  ]) assert.ok(listed.has(runner), `${runner} is listed: ${JSON.stringify([...listed])}`);
  assert.ok(!listed.has('scripts/pc07-authenticated-session.mjs'), 'the factory module is not a runner');
});
