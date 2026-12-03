import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { deploymentBatches, deployFirebaseSurfaces } from './deploy-firebase-surfaces.mjs';
import * as deploymentTargets from './deployment-targets.mjs';
import {
  deploymentInputProblems, listDefaultCodebaseFunctions, PRIVATE_FUNCTIONS, PUBLIC_FUNCTIONS, verificationOptions,
  verifyDeployment,
} from './verify-deployment.mjs';

const namedTargets = count => Array.from({ length: count }, (_, index) => 'functions:callable' + index);
const project = 'demo-deploy-batches';

// #639: Firestore rules land before any Function, so a key the new Functions
// start writing is already accepted by the rules members read it through, and
// Hosting lands last, after every backend update has succeeded.
test('the complete 216-name release lands its rules first, then bounded Function batches, then Hosting', () => {
  const functions = namedTargets(216);
  const batches = deploymentBatches(['hosting', 'firestore', ...functions].join(','));
  assert.equal(batches.length, 24);
  assert.deepEqual(batches[0], ['firestore']);
  assert.ok(batches.slice(1, -1).every(batch => batch.length <= 10));
  assert.deepEqual(batches.slice(1, -1).flat(), functions);
  assert.deepEqual(batches.at(-1), ['hosting']);
});

test('a failed rules deployment publishes no Function and no Hosting', async () => {
  const calls = [];
  await assert.rejects(deployFirebaseSurfaces({ project,
    deployOnly: ['hosting', 'firestore', ...namedTargets(3)].join(','), log: () => {},
    run: async (command, args) => {
      calls.push(args[args.indexOf('--only') + 1]);
      throw new Error('rules compilation failed');
    } }), /rules compilation failed/);
  assert.deepEqual(calls, ['firestore']);
});

test('broad, duplicate, malformed and empty selectors fail before any deployment', async () => {
  for (const deployOnly of ['', 'functions', 'functions:callable0,functions',
    'functions:callable0,functions:callable0', 'hosting,', 'storage',
    'functions:callable0;echo bad', 'functions:codebase:callable0']) {
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly,
      run: async () => { calls += 1; }, log: () => {} }));
    assert.equal(calls, 0);
  }
});

test('surface-only releases land rules before Hosting with explicit pinned CLI controls', async () => {
  const calls = [];
  await deployFirebaseSurfaces({ project, deployOnly: 'hosting,firestore',
    run: async (...args) => { calls.push(args); }, log: () => {} });
  assert.deepEqual(calls, ['firestore', 'hosting'].map(only => ['npx', ['--yes', 'firebase-tools@15.29.0', 'deploy',
    '--project', project, '--only', only, '--non-interactive', '--force']]));
});

test('the next batch waits for the prior provider deployment to finish', async () => {
  const calls = [];
  let finishFirst;
  const first = new Promise(resolve => { finishFirst = resolve; });
  const release = deployFirebaseSurfaces({ project,
    deployOnly: namedTargets(11).join(','), log: () => {},
    run: async (command, args) => {
      calls.push({ command, selector: args[args.indexOf('--only') + 1] });
      if (calls.length === 1) await first;
    } });
  assert.equal(calls.length, 1);
  finishFirst();
  await release;
  assert.deepEqual(calls.map(call => call.selector.split(',').length), [10, 1]);
});

test('a failed Function batch stops the release before later Functions or Hosting publish', async () => {
  const calls = [];
  await assert.rejects(deployFirebaseSurfaces({ project,
    deployOnly: [...namedTargets(21), 'hosting', 'firestore'].join(','), log: () => {},
    run: async (command, args) => {
      calls.push(args[args.indexOf('--only') + 1]);
      if (calls.length === 3) throw new Error('provider 429');
    } }), /provider 429/);
  assert.equal(calls.length, 3);
  assert.equal(calls[0], 'firestore');
  assert.ok(calls.every(selector => !selector.includes('hosting')));
});

test('invalid project input is rejected without invoking the CLI', async () => {
  let calls = 0;
  await assert.rejects(deployFirebaseSurfaces({ project: '--unsafe', deployOnly: 'hosting',
    run: async () => { calls += 1; }, log: () => {} }), /project ID/);
  assert.equal(calls, 0);
});

// #551: a manual full deployment names every Function in source, so a Function
// still deployed in production but gone from source is deleted, not left live.
const sourceFunctions = 'hosting,functions:callable0,functions:callable1';
// #551 review S2: the listing reports every default-codebase Function and
// whether the Firebase CLI deployed it.
const cliDeployed = (...names) => names.map(name => ({ name, firebaseManaged: true }));
const deleteCall = name => ['npx', '--yes', 'firebase-tools@15.29.0', 'functions:delete', 'default:' + name,
  '--region', 'us-central1', '--project', project, '--force'];

test('a manual full deployment deletes a deployed Function missing from source before it deploys', async () => {
  const calls = [];
  await deployFirebaseSurfaces({ project, deployOnly: sourceFunctions, deleteFunctionsMissingFromSource: true,
    listDeployedFunctions: async ({ projectId }) => {
      assert.equal(projectId, project);
      return cliDeployed('callable0', 'vulnerableCallable', 'callable1');
    },
    run: async (command, args) => { calls.push([command, ...args]); }, log: () => {} });
  assert.deepEqual(calls[0], deleteCall('vulnerableCallable'));
  assert.deepEqual(calls.slice(1).map(call => call[call.indexOf('--only') + 1]),
    ['functions:callable0,functions:callable1', 'hosting']);
});

test('a manual full deployment that cannot list production deploys nothing', async () => {
  let calls = 0;
  await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: sourceFunctions,
    deleteFunctionsMissingFromSource: true,
    listDeployedFunctions: async () => { throw new Error('gcloud functions list failed'); },
    run: async () => { calls += 1; }, log: () => {} }), /gcloud functions list failed/);
  assert.equal(calls, 0);
});

test('deletion of Functions missing from source needs a plan that names the source Functions', async () => {
  let listed = 0;
  let calls = 0;
  await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: 'hosting,firestore',
    deleteFunctionsMissingFromSource: true,
    listDeployedFunctions: async () => { listed += 1; return cliDeployed('callable0'); },
    run: async () => { calls += 1; }, log: () => {} }), /names no Function/);
  assert.deepEqual([listed, calls], [0, 0]);
});

// #553 narrowed this from every automatic release to one that removes nothing.
test('an automatic release that removes no Function never lists or deletes production Functions', async () => {
  const calls = [];
  await deployFirebaseSurfaces({ project, deployOnly: sourceFunctions,
    listDeployedFunctions: async () => { throw new Error('an automatic release listed production'); },
    run: async (command, args) => { calls.push(args); }, log: () => {} });
  assert.ok(calls.every(args => !args.includes('functions:delete')));
  assert.equal(calls.length, 2);
});

// #553: the pinned CLI refuses `--only functions:<name>` once the name is gone
// from source, so an automatic release deletes its removed Functions by name first.
test('an automatic release deletes the Functions its range removed before its named batches, never naming them', async () => {
  const calls = [];
  await deployFirebaseSurfaces({ project, deployOnly: sourceFunctions, deleteFunctions: ['retiredCallable', 'neverDeployed'],
    listDeployedFunctions: async () => cliDeployed('callable0', 'callable1', 'retiredCallable', 'olderOrphan'),
    run: async (command, args) => { calls.push([command, ...args]); }, log: () => {} });
  assert.deepEqual(calls[0], deleteCall('retiredCallable'));
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(call => !call[call.indexOf('--only') + 1].includes('retiredCallable')));
});

test('an automatic deletion plan that cannot list production, or contradicts its own batches, deploys nothing', async () => {
  for (const [label, options, error] of [
    ['a failed listing', { deleteFunctions: ['retiredCallable'],
      listDeployedFunctions: async () => { throw new Error('gcloud functions list failed'); } }, /gcloud functions list failed/],
    ['an empty plan', { deleteFunctions: [], listDeployedFunctions: async () => cliDeployed('retiredCallable') }, /names no Function/],
    ['a name it also deploys', { deleteFunctions: ['callable0'], listDeployedFunctions: async () => cliDeployed('callable0') }, /callable0/],
  ]) {
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: sourceFunctions, ...options,
      run: async () => { calls += 1; }, log: () => {} }), error, label);
    assert.equal(calls, 0, label);
  }
});

test('the listing reports default-codebase Functions and which ones the Firebase CLI deployed', async () => {
  const resource = name => 'projects/' + project + '/locations/us-central1/functions/' + name;
  const inventory = [
    { name: resource('callable0'), state: 'ACTIVE', labels: { 'deployment-tool': 'cli-firebase' } },
    { name: resource('callable1'), state: 'ACTIVE',
      labels: { 'deployment-tool': 'cli-firebase', 'firebase-functions-codebase': 'default' } },
    { name: resource('otherCodebase'), state: 'ACTIVE',
      labels: { 'deployment-tool': 'cli-firebase', 'firebase-functions-codebase': 'tools' } },
    { name: resource('extensionTask'), state: 'ACTIVE', labels: { 'deployment-tool': 'extensions' } },
    { name: resource('consoleMade'), state: 'ACTIVE' },
  ];
  const commands = [];
  const functions = await listDefaultCodebaseFunctions({ projectId: project,
    runCommand: async (command, args) => { commands.push([command, ...args]); return JSON.stringify(inventory); } });
  assert.deepEqual(functions, [
    { name: 'callable0', firebaseManaged: true },
    { name: 'callable1', firebaseManaged: true },
    { name: 'extensionTask', firebaseManaged: false },
    { name: 'consoleMade', firebaseManaged: false },
  ]);
  assert.deepEqual(commands, [['gcloud', 'functions', 'list', '--v2', '--project=' + project,
    '--regions=us-central1', '--format=json']]);
});

test('only Functions the Firebase CLI deployed are deleted as missing from source', async () => {
  const calls = [];
  await deployFirebaseSurfaces({ project, deployOnly: sourceFunctions, deleteFunctionsMissingFromSource: true,
    listDeployedFunctions: async () => [...cliDeployed('callable0', 'callable1', 'orphan'),
      { name: 'extensionTask', firebaseManaged: false }],
    run: async (command, args) => { calls.push([command, ...args]); }, log: () => {} });
  assert.deepEqual(calls.filter(call => call.includes('functions:delete')), [deleteCall('orphan')]);
});

// functions:delete reads a bare `default` as the whole default codebase, and
// any name X as X and every X-* Function, whatever their labels.
test('the name default is never deployed or deleted as a Function', async () => {
  assert.throws(() => deploymentBatches('hosting,functions:default'), /Only unique Hosting/);
  for (const options of [
    { deleteFunctions: ['default'] },
    { deleteFunctionsMissingFromSource: true },
  ]) {
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: sourceFunctions, ...options,
      listDeployedFunctions: async () => cliDeployed('callable0', 'callable1', 'default'),
      run: async () => { calls += 1; }, log: () => {} }), /default/);
    assert.equal(calls, 0);
  }
});

test('a Function whose name prefixes another deployed Function is not deleted', async () => {
  for (const options of [
    { deleteFunctions: ['retiredCallable'] },
    { deleteFunctionsMissingFromSource: true },
  ]) {
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: sourceFunctions, ...options,
      listDeployedFunctions: async () => [...cliDeployed('callable0', 'callable1', 'retiredCallable'),
        { name: 'retiredCallable-legacy', firebaseManaged: false }],
      run: async () => { calls += 1; }, log: () => {} }), /retiredCallable-legacy/);
    assert.equal(calls, 0);
  }
});

test('main uses batching and retains verified artifacts, WIF, and strict revision verification', () => {
  const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8');
  assert.match(workflow, /node scripts\/deploy-firebase-surfaces\.mjs/);
  assert.match(workflow, /CI_VERIFIED_ARTIFACTS: '1'/);
  assert.match(workflow, /google-github-actions\/auth@v3/);
  assert.match(workflow, /--function-revisions-file/);
  assert.match(readFileSync('.github/workflows/ci.yml', 'utf8'),
    /node --test scripts\/deploy-firebase-surfaces\.test\.mjs/);
});

// #521 retired the owner dispatch's direct CLI path: every deployment, manual
// or automatic, now takes this helper's dist checks and Function batches.
test('no Deploy path calls the Firebase CLI around the helper\'s dist checks and batches', () => {
  const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8');
  assert.match(workflow, /^ {2}MANUAL_DEPLOY: \$\{\{ github\.event_name == 'workflow_dispatch' /m);
  assert.doesNotMatch(workflow, /firebase-tools@[^\s]+ deploy/);
});

// Builds the real Casting entry the way `npm run build` does, for the project
// the release deploys to, with only the casting flag (and, when asked, the
// project or the emulators) varied, so each check reads genuine built output.
async function castingDist(directory, castingFlag, { projectId = project, emulators } = {}) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const names = ['VITE_CASTING_ENABLED', 'VITE_USE_EMULATORS', 'VITE_FIREBASE_PROJECT_ID'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  process.env.VITE_CASTING_ENABLED = castingFlag;
  process.env.VITE_FIREBASE_PROJECT_ID = projectId;
  if (emulators === undefined) delete process.env.VITE_USE_EMULATORS; else process.env.VITE_USE_EMULATORS = emulators;
  try {
    await build({ root, envDir: directory, logLevel: 'silent', build: { outDir: join(directory, 'dist'),
      emptyOutDir: true, rollupOptions: { input: join(root, 'casting/index.html') } } });
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  return join(directory, 'dist');
}

test('a Hosting release refuses a dist built with Casting unpublished, before any deployment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dow-casting-off-'));
  try {
    const distDirectory = await castingDist(directory, '0');
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: 'functions:callable0,hosting',
      distDirectory, run: async () => { calls += 1; }, log: () => {} }), /VITE_CASTING_ENABLED=1/);
    assert.equal(calls, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('CI\'s dist, built with the casting flag, deploys Hosting', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dow-casting-on-'));
  try {
    const distDirectory = await castingDist(directory, '1');
    const calls = [];
    await deployFirebaseSurfaces({ project, deployOnly: 'hosting', distDirectory,
      run: async (...args) => { calls.push(args[1][args[1].indexOf('--only') + 1]); }, log: () => {} });
    assert.deepEqual(calls, ['hosting']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a release without Hosting needs no built dist', async () => {
  const calls = [];
  await deployFirebaseSurfaces({ project, deployOnly: 'firestore', distDirectory: join(tmpdir(), 'dow-no-dist-here'),
    run: async (...args) => { calls.push(args); }, log: () => {} });
  assert.equal(calls.length, 1);
});

test('the deploy command checks the Hosting directory it publishes', () => {
  assert.match(readFileSync('scripts/deploy-firebase-surfaces.mjs', 'utf8'),
    /deployFirebaseSurfaces\(\{[^}]*distDirectory: 'dist'/);
});

test('a Hosting release refuses a dist built for another project, before any deployment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dow-other-project-'));
  try {
    const distDirectory = await castingDist(directory, '1', { projectId: 'demo-other-project' });
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: 'hosting', distDirectory,
      run: async () => { calls += 1; }, log: () => {} }), /built for demo-other-project, not demo-deploy-batches/);
    assert.equal(calls, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a Hosting release refuses a demo- dist wired to the emulators, before any deployment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dow-emulator-dist-'));
  try {
    const distDirectory = await castingDist(directory, '1', { emulators: '1' });
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: 'hosting', distDirectory,
      run: async () => { calls += 1; }, log: () => {} }), /VITE_USE_EMULATORS=1/);
    assert.equal(calls, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a Hosting release refuses a dist with no build target record', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dow-unrecorded-dist-'));
  try {
    const distDirectory = await castingDist(directory, '1');
    await rm(join(distDirectory, 'build-target.json'), { force: true });
    let calls = 0;
    await assert.rejects(deployFirebaseSurfaces({ project, deployOnly: 'hosting', distDirectory,
      run: async () => { calls += 1; }, log: () => {} }), /build-target\.json/);
    assert.equal(calls, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

// #558, absorbed by #639: a removal deleted in a failed run and then reverted
// is never re-created, because the revert range does not name it. Post-deploy
// verification checks every Function source exports against the one
// production listing it already reads.
function productionListing(names) {
  const commands = [];
  const runCommand = async (command, args) => {
    commands.push([command, ...args]);
    if (args[0] === 'functions' && args[1] === 'list') {
      return JSON.stringify(names.map(name => ({
        name: 'projects/' + project + '/locations/us-central1/functions/' + name, state: 'ACTIVE',
        serviceConfig: { service: 'projects/' + project + '/locations/us-central1/services/' + name.toLowerCase() },
      })));
    }
    if (args[0] === 'run' && args[2] === 'get-iam-policy') {
      return JSON.stringify({ bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }] });
    }
    throw new Error('Unexpected command: ' + args.join(' '));
  };
  return { runCommand, listings: () => commands.filter(call => call[2] === 'list').length };
}

test('a release whose production listing lacks an exported Function fails verification and names it', async () => {
  const production = productionListing([...PUBLIC_FUNCTIONS, 'callable0']);
  await assert.rejects(verifyDeployment({ targets: 'functions', projectId: project, expectedVersion: '0.0.0',
    exportedFunctionNames: [...PUBLIC_FUNCTIONS, 'callable0', 'retiredCallable', 'lostCallable'],
    runCommand: production.runCommand }),
  { message: 'Exported Functions missing from production: lostCallable, retiredCallable.' });
  assert.equal(production.listings(), 1);
});

test('a release where every exported Function exists passes with one production listing', async () => {
  const production = productionListing([...PUBLIC_FUNCTIONS, 'callable0', 'consoleMade']);
  assert.deepEqual(await verifyDeployment({ targets: 'functions', projectId: project, expectedVersion: '0.0.0',
    exportedFunctionNames: [...PUBLIC_FUNCTIONS, 'callable0'], runCommand: production.runCommand }),
  { hosting: false, firestore: false, functions: true });
  assert.equal(production.listings(), 1);
});

test('the verifier reads the exported Functions from the source it deploys', () => {
  const exported = deploymentTargets.exportedFunctionNamesAt('HEAD');
  for (const name of [...PUBLIC_FUNCTIONS, ...PRIVATE_FUNCTIONS]) assert.ok(exported.includes(name), name);
  assert.deepEqual(exported, [...exported].sort());
  // The command-line options the Deploy workflow passes become these verifier options.
  const cli = { targets: 'hosting, functions', project, version: '0.0.0', 'function-names': 'callable0' };
  assert.deepEqual(verificationOptions(cli).exportedFunctionNames, exported);
  assert.equal(verificationOptions({ ...cli, targets: 'hosting,firestore' }).exportedFunctionNames, undefined);
});

// A verifier run that names nothing to verify must not report a green deployment.
test('the verifier refuses to pass with no inputs and names what is missing', () => {
  const run = spawnSync(process.execPath, ['scripts/verify-deployment.mjs'], { encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.doesNotMatch(run.stdout, /passed/i);
  assert.match(run.stderr, /Missing required deployment inputs: --targets, --project, --version\./);
});

test('the verifier refuses incomplete inputs before reading production', () => {
  const run = args => spawnSync(process.execPath, ['scripts/verify-deployment.mjs', ...args], { encoding: 'utf8' });
  const cases = [
    [['--targets', 'hosting', '--project', '', '--version', '1.0.0'], /Missing required deployment inputs: --project\./],
    [['--targets', 'hosting,storage', '--project', project, '--version', '1.0.0'], /Unknown deployment targets: storage\./],
    [['--targets', 'functions', '--project', project, '--version', '1.0.0', '--function-names', 'callable0'],
      /Missing required deployment inputs: --function-revisions-file\./],
    [['--capture-functions', 'callable0', '--project', project], /Missing required deployment inputs: --output\./],
  ];
  for (const [args, message] of cases) {
    const result = run(args);
    assert.notEqual(result.status, 0, args.join(' '));
    assert.doesNotMatch(result.stdout, /passed|captured/i, args.join(' '));
    assert.match(result.stderr, message, args.join(' '));
  }
});

test('every real caller of the verifier supplies the inputs its mode requires', () => {
  // .github/workflows/ci.yml and scripts/local-ci-handoff.mjs
  assert.deepEqual(deploymentInputProblems({ 'built-dist': 'dist' }), []);
  // deploy.yml "Capture selected Function revisions" and the README manual deployment
  assert.deepEqual(deploymentInputProblems({ 'capture-functions': 'a,b', project, output: '/tmp/revisions.json' }), []);
  // deploy.yml "Verify deployed surfaces", without and with named Functions
  const verify = { targets: 'hosting,firestore', project, version: '1.0.0' };
  assert.deepEqual(deploymentInputProblems(verify), []);
  assert.deepEqual(deploymentInputProblems({ ...verify, targets: 'hosting,firestore,functions',
    'function-names': 'a,b', 'function-revisions-file': '/tmp/revisions.json' }), []);
});
