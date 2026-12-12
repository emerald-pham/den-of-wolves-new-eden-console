import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { load } from 'js-yaml';
import { REQUIRED_CHECKS } from './automerge-decision.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const workflowsDirectory = resolve(root, '.github/workflows');
const automergePath = resolve(workflowsDirectory, 'automerge.yml');
const readWorkflow = (file) => load(readFileSync(resolve(workflowsDirectory, file), 'utf8'));
const automerge = () => {
  assert.ok(existsSync(automergePath), '.github/workflows/automerge.yml must exist');
  return load(readFileSync(automergePath, 'utf8'));
};
// js-yaml reads the bare `on:` key as the boolean true.
const triggers = (workflow) => workflow.on ?? workflow[true];

const HEAD = 'a'.repeat(40);

/**
 * Run one workflow step's shell against a fake `gh` that answers from canned
 * GitHub API responses (piped through the real `jq` for `--jq`) and records
 * every call. `failures` maps "METHOD path" to an API error that exits 1.
 * Returns the recorded calls, the step's $GITHUB_OUTPUT and its exit status.
 */
function runStep(step, { env = {}, responses = {}, failures = {}, allowFailure = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dow-automerge-step-'));
  try {
    const calls = join(directory, 'calls.jsonl');
    const output = join(directory, 'output');
    const responsesFile = join(directory, 'responses.json');
    writeFileSync(calls, '');
    writeFileSync(output, '');
    writeFileSync(responsesFile, JSON.stringify({ responses, failures }));
    const gh = join(directory, 'gh');
    writeFileSync(gh, `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
if (args[0] !== 'api') process.exit(0);
const valued = new Set(['--method', '-X', '--jq', '-q', '-f', '-F', '--field', '--raw-field', '--repo', '-R']);
let path; let jq; let method = 'GET';
for (let index = 1; index < args.length; index += 1) {
  if (args[index] === '--jq' || args[index] === '-q') jq = args[index + 1];
  if (args[index] === '--method' || args[index] === '-X') method = args[index + 1];
  if (valued.has(args[index])) { index += 1; continue; }
  if (!args[index].startsWith('-')) path = args[index];
}
const { responses, failures } = JSON.parse(readFileSync(${JSON.stringify(responsesFile)}, 'utf8'));
const failure = failures[method + ' ' + path.split('?')[0]];
if (failure !== undefined) { process.stderr.write('gh: ' + failure + '\\n'); process.exit(1); }
const key = Object.keys(responses).find((candidate) => path.split('?')[0] === candidate);
const body = key === undefined ? {} : responses[key];
if (jq === undefined) { process.stdout.write(JSON.stringify(body)); process.exit(0); }
const filtered = spawnSync('jq', ['-r', '-c', jq], { input: JSON.stringify(body), encoding: 'utf8', env: process.env });
process.stdout.write(filtered.stdout); process.stderr.write(filtered.stderr);
process.exit(filtered.status ?? 1);
`);
    chmodSync(gh, 0o755);
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
      cwd: root,
      env: {
        ...process.env,
        PATH: `${directory}:${dirname(process.execPath)}:${process.env.PATH}`,
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: directory,
        ...env,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) throw result.error;
    if (result.status !== 0 && !allowFailure) throw new Error(`step exited ${result.status}: ${result.stderr}`);
    return {
      status: result.status,
      calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
      output: readFileSync(output, 'utf8'),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function pullRequest(overrides = {}) {
  return { number: 42, state: 'open', draft: false, labels: [{ name: 'automerge' }], base: { ref: 'main' }, head: { sha: HEAD }, ...overrides };
}

const passingCheckRuns = REQUIRED_CHECKS.map((name, index) => ({
  id: index + 1, name, head_sha: HEAD, status: 'completed', conclusion: 'success',
  started_at: '2026-11-14T12:00:00Z', app: { slug: 'github-actions' },
}));

function apiResponses(pull, files = [{ filename: 'src/App.tsx', status: 'modified' }]) {
  return {
    [`repos/owner/console/commits/${HEAD}/pulls`]: [pull],
    'repos/owner/console/pulls/42': pull,
    'repos/owner/console/pulls/42/files': files,
    [`repos/owner/console/commits/${HEAD}/check-runs`]: { total_count: passingCheckRuns.length, check_runs: passingCheckRuns },
  };
}

const workflowRunEnv = { REPOSITORY: 'owner/console', EVENT_NAME: 'workflow_run', PR_NUMBER: '', RUN_HEAD_SHA: HEAD };
const mergeStep = () => automerge().jobs.merge.steps.find((step) => step.id === 'merge');
const mergeCalls = (calls) => calls.filter((args) => args.includes('PUT') && args.some((arg) => /pulls\/\d+\/merge$/.test(arg)));

test('automerge re-evaluates on the label and whenever a workflow reporting a required check completes', () => {
  const on = triggers(automerge());
  assert.ok(on.pull_request_target.types.includes('labeled'), 'adding the label after the checks pass must merge');
  assert.ok(on.pull_request_target.types.includes('ready_for_review'));
  assert.equal(on.pull_request, undefined, 'pull request code must never define the merging workflow');
  assert.deepEqual(on.workflow_run.types, ['completed']);

  const reporting = new Map();
  for (const file of readdirSync(workflowsDirectory).filter((name) => /\.ya?ml$/.test(name) && name !== 'automerge.yml')) {
    const workflow = readWorkflow(file);
    if (!triggers(workflow)?.pull_request) continue;
    for (const check of REQUIRED_CHECKS) if (workflow.jobs?.[check]) reporting.set(check, workflow.name);
  }
  assert.deepEqual([...reporting.keys()].sort(), [...REQUIRED_CHECKS].sort(), 'every required check has a pull request workflow');
  assert.deepEqual([...on.workflow_run.workflows].sort(), [...new Set(reporting.values())].sort());
});

/** GitHub reads a property of a missing object as null; so does `?.`. */
function nullSafe(expression) {
  return expression.replace(/\.(?=[A-Za-z_])/g, '?.').replace(/\[(\d+)\]/g, '?.[$1]');
}

/**
 * Evaluate a job `if:` for one event. The expressions used here are JavaScript
 * once GitHub's `.*.name` object filter becomes a map; `contains` and `toJSON`
 * follow GitHub's array membership and two-space JSON output.
 */
function jobRuns(condition, github, { needs = {}, steps = {}, neededJobsSucceeded = true } = {}) {
  let expression = nullSafe(condition.replace(/\.\*\.([\w.]+)/g, '.map((item) => item.$1)'));
  // GitHub applies success() unless the condition calls a status function.
  if (!/\b(?:always|success|failure|cancelled)\(\)/.test(expression)) expression = `success() && (${expression})`;
  return Boolean(runInNewContext(expression, {
    github,
    needs,
    steps,
    always: () => true,
    success: () => neededJobsSucceeded,
    failure: () => !neededJobsSucceeded,
    cancelled: () => false,
    contains: (haystack, needle) => haystack.includes(needle),
    toJSON: (value) => JSON.stringify(value, null, 2),
  }, { timeout: 1000 }));
}

test('the merge job starts a runner only for events that can lead to a merge', async (t) => {
  const condition = automerge().jobs.merge.if;
  const labelled = (labels, ref = 'main') => ({ event_name: 'pull_request_target', event: { pull_request: { base: { ref }, labels: labels.map((name) => ({ name })) } } });
  const completed = (conclusion, pullRequests) => ({ event_name: 'workflow_run', event: { workflow_run: { conclusion, pull_requests: pullRequests } } });
  const intoMain = { number: 42, base: { ref: 'main' } };
  for (const [label, github, expected] of [
    ['the automerge label on a pull request into main', labelled(['tooling', 'automerge']), true],
    ['another label', labelled(['tooling']), false],
    ['the label on a pull request into another branch', labelled(['automerge'], 'integration/site-access'), false],
    ['a successful run for a pull request into main', completed('success', [intoMain]), true],
    ['a successful run for a pull request into another branch', completed('success', [{ number: 43, base: { ref: 'integration/site-access' } }]), false],
    ['a successful run whose commit is shared by a pull request into another branch and one into main',
      completed('success', [{ number: 43, base: { ref: 'integration/site-access' } }, intoMain]), true],
    ['a failed run', completed('failure', [intoMain]), false],
    ['a successful run with no pull request', completed('success', []), false],
  ]) {
    await t.test(label, () => assert.equal(jobRuns(condition, github), expected));
  }
});

test('automerge holds only the permissions each job needs and never checks out pull request code', () => {
  const workflow = automerge();
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(workflow.jobs.merge.permissions, { checks: 'read', contents: 'write', 'pull-requests': 'write' });
  assert.deepEqual(workflow.jobs.deploy.permissions, { actions: 'write' });
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      if (!String(step.uses ?? '').startsWith('actions/checkout@')) continue;
      assert.equal(step.with?.ref, 'main', 'only the trusted default branch is checked out');
      assert.equal(step.with?.['persist-credentials'], false);
    }
  }
});

test('automerge runs one evaluation at a time for each head branch, whichever event or shared pull request started it', () => {
  const { group } = automerge().concurrency;
  const evaluate = (github) => group.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expression) => String(runInNewContext(nullSafe(expression), { github }, { timeout: 1000 })));
  const labelled = (number, ref) => ({ run_id: 1, event: { pull_request: { number, head: { ref, sha: HEAD } } } });
  // A workflow run lists every pull request whose head is its commit, in no
  // promised order; here the integration pull request comes first.
  const completed = (branch, numbers) => ({ run_id: 2, event: { workflow_run: { head_branch: branch, head_sha: HEAD, pull_requests: numbers.map((number) => ({ number })) } } });
  assert.equal(evaluate(labelled(42, 'fix/topic')), evaluate(completed('fix/topic', [50, 42])));
  assert.notEqual(evaluate(labelled(42, 'fix/topic')), evaluate(labelled(43, 'fix/other')));
});

test('automerge uses the runner\'s own Node and runs every piped step with pipefail', () => {
  const workflow = automerge();
  for (const [name, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      assert.ok(!String(step.uses ?? '').startsWith('actions/setup-node@'), `${name} needs no Node setup; the decision uses only Node built-ins`);
      if (!/\|/.test(step.run ?? '')) continue;
      const shell = step.shell ?? job.defaults?.run?.shell ?? workflow.defaults?.run?.shell;
      assert.equal(shell, 'bash', `${step.name ?? step.id} runs as bash with pipefail`);
    }
  }
});

test('a labelled pull request with passing checks is merged with a merge commit pinned to its head', () => {
  const { calls, output } = runStep(mergeStep(), { env: workflowRunEnv, responses: apiResponses(pullRequest()) });
  const merges = mergeCalls(calls);
  assert.equal(merges.length, 1);
  assert.ok(merges[0].includes('repos/owner/console/pulls/42/merge'));
  assert.ok(merges[0].includes('merge_method=merge'));
  assert.ok(merges[0].includes(`sha=${HEAD}`));
  assert.match(output, /^merged=true$/m);
});

test('an unlabelled pull request is left unmerged', () => {
  const { calls, output } = runStep(mergeStep(), {
    env: workflowRunEnv,
    responses: apiResponses(pullRequest({ labels: [{ name: 'tooling' }] })),
  });
  assert.deepEqual(mergeCalls(calls), []);
  assert.match(output, /^merged=false$/m);
});

test('a labelled pull request that changes a workflow file is left for the owner to merge', () => {
  const { calls, output } = runStep(mergeStep(), {
    env: workflowRunEnv,
    responses: apiResponses(pullRequest(), [{ filename: '.github/workflows/ci.yml', status: 'modified' }]),
  });
  assert.deepEqual(mergeCalls(calls), []);
  assert.match(output, /^merged=false$/m);
});

function twoPullRequestResponses() {
  const second = pullRequest({ number: 43 });
  return {
    ...apiResponses(pullRequest()),
    [`repos/owner/console/commits/${HEAD}/pulls`]: [pullRequest(), second],
    'repos/owner/console/pulls/43': second,
    'repos/owner/console/pulls/43/files': [{ filename: 'src/App.tsx', status: 'modified' }],
  };
}

test('a merge is recorded as soon as it succeeds, so a later failure in the same run still starts Deploy', () => {
  const { status, output } = runStep(mergeStep(), {
    env: workflowRunEnv,
    responses: twoPullRequestResponses(),
    failures: { 'PUT repos/owner/console/pulls/43/merge': 'Base branch was modified (HTTP 405)', 'GET repos/owner/console/pulls/43/merge': 'Not Found (HTTP 404)' },
    allowFailure: true,
  });
  assert.notEqual(status, 0, 'a merge that failed and did not happen fails the run');
  assert.match(output, /^merged=true$/m);
  assert.doesNotMatch(output, /^merged=false$/m);
  const condition = automerge().jobs.deploy.if;
  assert.equal(jobRuns(condition, {}, { needs: { merge: { outputs: { merged: 'true' } } }, neededJobsSucceeded: false }), true);
  assert.equal(jobRuns(condition, {}, { needs: { merge: { outputs: { merged: 'false' } } }, neededJobsSucceeded: false }), false);
});

test('a pull request another run already merged is skipped, not a failure, and still starts Deploy in case that merge response was lost', () => {
  const { status, output } = runStep(mergeStep(), {
    env: workflowRunEnv,
    responses: apiResponses(pullRequest()),
    failures: { 'PUT repos/owner/console/pulls/42/merge': 'Pull Request is not mergeable (HTTP 405)' },
    allowFailure: true,
  });
  assert.equal(status, 0);
  assert.match(output, /^merged=true$/m);
});

test('a merge starts Deploy on main, because merges by the workflow token fire no push workflows', () => {
  const job = automerge().jobs.deploy;
  assert.deepEqual([job.needs].flat(), ['merge']);
  assert.equal(jobRuns(job.if, {}, { needs: { merge: { outputs: { merged: 'true' } } } }), true);
  assert.equal(jobRuns(job.if, {}, { needs: { merge: { outputs: { merged: 'false' } } } }), false);
  const { calls } = runStep(job.steps.at(-1), { env: { REPOSITORY: 'owner/console' } });
  assert.deepEqual(calls, [['workflow', 'run', 'deploy.yml', '--repo', 'owner/console', '--ref', 'main', '-f', 'after_automerge=true']]);
});

/**
 * Run a step's shell with stub commands that record their arguments instead of
 * running. Returns each recorded call as [command, ...args] and $GITHUB_OUTPUT.
 */
function runWithStubs(run, { env = {}, stubs = [] } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dow-deploy-step-'));
  try {
    const calls = join(directory, 'calls.jsonl');
    const output = join(directory, 'output');
    writeFileSync(calls, '');
    writeFileSync(output, '');
    for (const name of stubs) {
      const stub = join(directory, name);
      writeFileSync(stub, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify([${JSON.stringify(name)}, ...process.argv.slice(2)]) + '\\n');\n`);
      chmodSync(stub, 0o755);
    }
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', run], {
      cwd: root,
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, GITHUB_OUTPUT: output, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return {
      calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
      output: readFileSync(output, 'utf8'),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Evaluate a `${{ }}` expression whose operators read the same in JavaScript. */
function expressionValue(expression, contexts) {
  const body = String(expression).replace(/^\$\{\{\s*|\s*\}\}$/g, '');
  return runInNewContext(body, contexts, { timeout: 1000 });
}

test('Deploy decides once whether a run is a manual full deployment, reading the dispatch input as a boolean', async (t) => {
  const source = readFileSync(resolve(workflowsDirectory, 'deploy.yml'), 'utf8');
  const deploy = load(source);
  const input = triggers(deploy).workflow_dispatch?.inputs?.after_automerge;
  assert.equal(input?.type, 'boolean', 'Deploy declares an after_automerge dispatch input');
  assert.equal(input.default, false, 'an owner dispatch stays a manual full deployment by default');

  const expression = deploy.env?.MANUAL_DEPLOY;
  assert.ok(expression, 'Deploy computes MANUAL_DEPLOY once, at workflow level');
  // The workflow_dispatch `inputs` context holds a boolean input as a boolean.
  for (const [label, github, inputs, expected] of [
    ['a push to main', { event_name: 'push' }, {}, false],
    ['an owner dispatch', { event_name: 'workflow_dispatch' }, { after_automerge: false }, true],
    ['an automerge dispatch', { event_name: 'workflow_dispatch' }, { after_automerge: true }, false],
    ['an automerge dispatch whose input arrives as a string', { event_name: 'workflow_dispatch' }, { after_automerge: 'true' }, false],
  ]) {
    await t.test(label, () => assert.equal(Boolean(expressionValue(expression, { github, inputs })), expected));
  }
  assert.deepEqual(source.split('\n').filter((line) => line.includes('inputs.after_automerge')).map((line) => line.trim().split(':')[0]),
    ['MANUAL_DEPLOY'], 'no step repeats the manual-deployment check');
  for (const job of Object.values(deploy.jobs)) {
    for (const step of job.steps ?? []) {
      assert.ok(!/workflow_dispatch/.test(step.run ?? ''), `${step.name ?? step.id} reads MANUAL_DEPLOY instead of the event name`);
    }
  }
});

test('Deploy treats an automerge dispatch like a push to main, not a manual full deployment', async (t) => {
  const deploy = readWorkflow('deploy.yml');
  const steps = deploy.jobs['determine-targets'].steps;
  const step = (id) => steps.find((candidate) => candidate.id === id);

  const baselineGh = { 'repos/owner/console/actions/workflows/deploy.yml/runs': { workflow_runs: [{ id: 7, head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'success' }] },
    'repos/owner/console/actions/runs/7/jobs': { jobs: [{ name: 'deploy', conclusion: 'success' }] } };
  const baselineFor = (manual) => runStep(step('baseline'), {
    env: { MANUAL_DEPLOY: String(manual), REPOSITORY: 'owner/console' },
    responses: baselineGh,
  }).output;
  await t.test('the deployment baseline is searched for an automerge dispatch', () => {
    assert.match(baselineFor(false), new RegExp(`^base_sha=${'b'.repeat(40)}$`, 'm'));
  });
  await t.test('an owner dispatch keeps the manual empty baseline', () => {
    assert.match(baselineFor(true), /^base_sha=$/m);
  });

  const manualFlag = (manual) => {
    const [call] = runWithStubs(step('targets').run, { env: { MANUAL_DEPLOY: String(manual) }, stubs: ['node'] }).calls;
    return call[call.indexOf('--manual') + 1];
  };
  await t.test('an automerge dispatch selects targets incrementally', () => assert.equal(manualFlag(false), 'false'));
  await t.test('an owner dispatch still deploys every surface', () => assert.equal(manualFlag(true), 'true'));

  const deployStep = deploy.jobs.deploy.steps.find((candidate) => candidate.name === 'Deploy affected Firebase surfaces');
  // A baseline that is not an ancestor of main makes the selector emit every
  // surface; the batching helper then refuses its broad Functions selector.
  const deployCommands = (manual, deployOnly = 'hosting,firestore,functions') => runWithStubs(deployStep.run, {
    env: { MANUAL_DEPLOY: String(manual), DEPLOY_ONLY: deployOnly, FIREBASE_PROJECT_ID: 'project' },
    stubs: ['npx', 'node'],
  }).calls;
  await t.test('an automerge dispatch never reaches the forced full deployment', () => {
    const calls = deployCommands(false);
    assert.ok(calls.every((call) => !call.includes('--force')));
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['node', 'scripts/deploy-firebase-surfaces.mjs']]);
    // #551: only an owner's full deployment deletes Functions missing from source.
    assert.ok(calls.every((call) => !call.includes('--delete-functions-missing-from-source')));
  });
  // #553: an automerge release whose range removed a Function deletes it by name.
  await t.test('an automerge dispatch deletes the Functions its range removed, and only those', () => {
    assert.equal(deploy.jobs['determine-targets'].outputs.delete_functions, '${{ steps.targets.outputs.delete_functions }}');
    assert.equal(deployStep.env.DELETE_FUNCTIONS, '${{ needs.determine-targets.outputs.delete_functions }}');
    const run = (manual, deleteFunctions) => runWithStubs(deployStep.run, {
      env: { MANUAL_DEPLOY: String(manual), DEPLOY_ONLY: 'hosting', DELETE_FUNCTIONS: deleteFunctions, FIREBASE_PROJECT_ID: 'project' },
      stubs: ['npx', 'node'],
    }).calls;
    assert.deepEqual(run(false, 'retiredCallable'),
      [['node', 'scripts/deploy-firebase-surfaces.mjs', 'project', 'hosting', '--delete-functions', 'retiredCallable']]);
    assert.deepEqual(run(false, ''), [['node', 'scripts/deploy-firebase-surfaces.mjs', 'project', 'hosting']]);
  });
  // #521: an owner's full deployment takes the helper's Hosting dist checks
  // and ten-Function batches too; no direct CLI call goes around them.
  await t.test('an owner dispatch deploys through the batching helper, never the CLI directly', () => {
    const named = 'hosting,firestore,functions:loadCargo,functions:rollDice';
    // #551: it also deletes Functions still deployed but gone from source.
    const prune = '--delete-functions-missing-from-source';
    assert.deepEqual(deployCommands(true, named), [['node', 'scripts/deploy-firebase-surfaces.mjs', 'project', named, prune]]);
    assert.deepEqual(deployCommands(true), [['node', 'scripts/deploy-firebase-surfaces.mjs', 'project', 'hosting,firestore,functions', prune]]);
  });
});

test('CI runs the automerge contracts on every verification', () => {
  const steps = readWorkflow('ci.yml').jobs['verify-core'].steps;
  const contracts = steps.find((step) => step.name === 'Automerge contracts');
  assert.ok(contracts, 'the verify-core job has an Automerge contracts step');
  assert.equal(contracts.run, 'node --test scripts/automerge-decision.test.mjs scripts/automerge-workflow.test.mjs');
  assert.equal(contracts.if, undefined, 'the contracts run whatever paths changed');
  const install = steps.findIndex((step) => step.name === 'Install locked root dependencies for release contracts');
  assert.ok(install >= 0 && steps.indexOf(contracts) > install, 'js-yaml is installed before the contracts run');
});

// #530: verify's steps run in verify-core, except the console large-text check
// (verify-large-text) and the browser ticker smoke (verify-ticker).
const verifySteps = () => readWorkflow('ci.yml').jobs['verify-core'].steps;
const largeTextSteps = () => readWorkflow('ci.yml').jobs['verify-large-text'].steps;
const typographyScope = (typography) => ({ change_scope: { outputs: { typography: String(typography) } } });

test('CI keeps rendered typography evidence only from failed runs, within private-repository artifact storage', async (t) => {
  // GitHub Free gives a private repository 500 MB of artifact storage, and one
  // run's typography evidence is 29 to 59 MB; once storage is full every upload
  // fails, including the web-dist and functions-lib artifacts Deploy needs.
  const upload = verifySteps().find((step) => step.name === 'Upload rendered typography evidence');
  assert.ok(upload, 'the verify job still uploads typography evidence when it is needed');
  for (const [label, typography, succeeded, expected] of [
    ['a passing typography run', true, true, false],
    ['a failing typography run', true, false, true],
    ['a run without typography', false, false, false],
  ]) {
    await t.test(label, () => assert.equal(jobRuns(upload.if, {}, { steps: typographyScope(typography), neededJobsSucceeded: succeeded }), expected));
  }
  assert.equal(upload.with['retention-days'], 1, 'failure evidence is kept for one day');
});

test('CI checks the site access gate on the same built web candidate as the typography gate', () => {
  const steps = verifySteps();
  const index = (name) => steps.findIndex((step) => step.name === name);
  const gate = steps.find((step) => step.run === 'npm run test:site-access:browser');
  assert.ok(gate, 'the verify job runs the site access browser check');
  assert.equal(gate.if, steps[index('Computed-style typography gate')].if, 'it runs whenever the typography gate runs');
  assert.ok(steps.indexOf(gate) > index('Build web'), 'it runs against the dist this job built');
  assert.ok(steps.indexOf(gate) > index('Install rendered typography browser'), 'Chromium is installed first');
});

// #547: #450's rendered check loads console pages at 390x844 with a 32 px root
// font and fails on clipped headings, telemetry or controls.
test('CI runs the console large-text check on its built candidate whenever a range can affect styles or console components', async (t) => {
  const { classifyRiskGates, formatRiskGateOutputs } = await import('./risk-gates.mjs');
  const steps = largeTextSteps();
  const index = (name) => steps.findIndex((step) => step.name === name);
  const check = steps.find((step) => /scripts\/console-large-text\.browser\.test\.mjs/.test(step.run ?? ''));
  assert.ok(check, 'the verify-large-text job runs the console large-text check');
  const changeScope = (files) => ({ change_scope: { outputs: Object.fromEntries(
    formatRiskGateOutputs(classifyRiskGates(files)).split('\n').map((line) => line.split('='))) } });
  for (const [label, files, expected] of [
    ['a global stylesheet change', ['src/index.css'], true],
    ['a console component change', ['src/components/SmallShipJumpPanel.tsx'], true],
    ['a Functions-only change', ['functions/src/index.ts'], false],
    ['a documentation-only change', ['docs/AESTHETICS.md'], false],
  ]) {
    await t.test(label, () => assert.equal(jobRuns(check.if, {}, { steps: changeScope(files) }), expected));
  }
  assert.ok(steps.indexOf(check) > index('Build web'), 'it runs against the dist this job built');
  assert.ok(steps.indexOf(check) > index('Install rendered typography browser'), 'Chromium is installed first');
  // npm run test:console-text:browser rebuilds dist without VITE_CASTING_ENABLED,
  // unlike the candidate verify-core builds and uploads for Deploy.
  assert.doesNotMatch(check.run, /npm run (?:build|test:console-text:browser)\b/, 'it does not rebuild the dist without Casting');
});

// #547 (scope addition): #550's rendered check that the connection-error and
// airspace notices stack without overlapping at phone, desktop and short landscape.
test('CI runs the console notices check whenever it runs the console large-text check', () => {
  const packageScripts = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).scripts;
  // It serves source through Vite, so it neither needs nor rebuilds the uploaded dist.
  assert.equal(packageScripts['test:console-notices:browser'], 'node --test scripts/console-notices.browser.test.mjs');
  const steps = verifySteps();
  const index = (name) => steps.findIndex((step) => step.name === name);
  const check = steps.find((step) => step.run === 'npm run test:console-notices:browser');
  assert.ok(check, 'the verify-core job runs the console notices check');
  const largeText = largeTextSteps().find((step) => step.name === 'Console large-text rendered check');
  assert.equal(check.if, largeText.if, 'it runs whenever the large-text check runs');
  assert.ok(steps.indexOf(check) > index('Install rendered typography browser'), 'Chromium is installed first');
});

// Deploy may reuse a passed pull request verification of the identical tree
// (scripts/verification-reuse.mjs decides). These contracts pin the wiring.
const reuseModule = () => import('./verification-reuse.mjs');
const deployWorkflow = () => readWorkflow('deploy.yml');
const determineSteps = () => deployWorkflow().jobs['determine-targets'].steps;
/** GitHub reads `needs.determine-targets` as one job id; JavaScript needs brackets. */
const hyphenatedJobs = (expression) => String(expression).replace(/\.([A-Za-z_]\w*(?:-\w+)+)/g, "['$1']");

const REUSE_MERGE = '1'.repeat(40);
const REUSE_MAIN = '2'.repeat(40);
const REUSE_HEAD = '3'.repeat(40);
const REUSE_TEST_MERGE = '4'.repeat(40);
const REUSE_TREE = 'a'.repeat(40);
const ALWAYS_PASSING = [
  'Typography release-gate contract', 'Bounded proof-tool contract preflight', 'PT2A Base consumer contracts',
  'Branch cleanup safeguards', 'Firebase deployment batching contract', 'Local CI handoff contract',
  'Automerge contracts', 'Tooling script contracts', 'Validate runtime threat model', 'Lint', 'Lint scripts',
];

function reuseResponses() {
  const prRun = (id) => ({ id, head_sha: REUSE_HEAD, event: 'pull_request', status: 'completed', conclusion: 'success',
    run_attempt: 1, created_at: '2026-11-20T14:02:32Z', html_url: `https://github.com/owner/console/actions/runs/${id}` });
  return {
    [`repos/owner/console/git/commits/${REUSE_MERGE}`]: { sha: REUSE_MERGE, tree: { sha: REUSE_TREE }, parents: [{ sha: REUSE_MAIN }, { sha: REUSE_HEAD }] },
    [`repos/owner/console/git/commits/${REUSE_TEST_MERGE}`]: { sha: REUSE_TEST_MERGE, tree: { sha: REUSE_TREE }, parents: [{ sha: REUSE_MAIN }, { sha: REUSE_HEAD }] },
    'repos/owner/console/actions/workflows/ci.yml/runs': { total_count: 1, workflow_runs: [prRun(101)] },
    'repos/owner/console/actions/workflows/pr-body.yml/runs': { total_count: 1, workflow_runs: [prRun(201)] },
    'repos/owner/console/actions/runs/101/jobs': { total_count: 4, jobs: [
      { id: 9001, name: 'verify', head_sha: REUSE_HEAD, status: 'completed', conclusion: 'success', steps: [] },
      { id: 9002, name: 'verify-core', head_sha: REUSE_HEAD, status: 'completed', conclusion: 'success',
        steps: [...ALWAYS_PASSING, 'Check prompt catalog and generated views', 'Validate documentation'].map((name, index) => ({ name, number: index + 1, status: 'completed',
          conclusion: ALWAYS_PASSING.includes(name) ? 'success' : 'skipped' })) },
      { id: 9003, name: 'verify-large-text', head_sha: REUSE_HEAD, status: 'completed', conclusion: 'success', steps: [] },
      { id: 9004, name: 'verify-ticker', head_sha: REUSE_HEAD, status: 'completed', conclusion: 'success', steps: [] }] },
    'repos/owner/console/actions/runs/201/jobs': { total_count: 2, jobs: [
      { id: 9101, name: 'closing-keywords', status: 'completed', conclusion: 'success', steps: [] },
      { id: 9102, name: 'deploy-targets', status: 'completed', conclusion: 'success', steps: [] }] },
    'repos/owner/console/actions/runs/101/artifacts': { total_count: 1, artifacts: [
      { id: 1, name: `verified-tree-${REUSE_TEST_MERGE}-${REUSE_TREE}`, expired: false,
        expires_at: new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString() }] },
  };
}

const reuseEnv = (overrides = {}) => ({
  REPOSITORY: 'owner/console', GH_TOKEN: 'token', MANUAL_DEPLOY: 'false', COMMIT_SHA: REUSE_MERGE,
  TARGETS: '', TICKER: 'false', FONT: 'false', RENDER: 'false', UNIT: 'false', WEB_BUILD: 'false', BUNDLE: 'false',
  ...overrides,
});

test('Deploy asks the reuse decision after selecting targets, and logs the run it reuses', async (t) => {
  const steps = determineSteps();
  const step = steps.find((candidate) => candidate.id === 'reuse');
  assert.ok(step, 'determine-targets has a reuse decision step');
  assert.ok(steps.indexOf(step) > steps.findIndex((candidate) => candidate.id === 'targets'), 'it reads the selected targets and gates');
  assert.match(step.run, /node scripts\/verification-reuse\.mjs/);
  for (const [variable, output] of [['TARGETS', 'targets'], ['TICKER', 'ticker'], ['FONT', 'font'], ['RENDER', 'render'],
    ['UNIT', 'unit'], ['WEB_BUILD', 'web_build'], ['BUNDLE', 'bundle']]) {
    assert.equal(step.env[variable], `\${{ steps.targets.outputs.${output} }}`, `${variable} comes from the target selection`);
  }
  assert.equal(step.env.COMMIT_SHA, '${{ github.sha }}');

  await t.test('a matching pull request run is reused and named in the log', () => {
    const { output } = runStep(step, { env: reuseEnv(), responses: reuseResponses() });
    assert.match(output, /^reuse=true$/m);
    assert.match(output, /^run_id=101$/m);
    assert.match(output, /^reason=.*actions\/runs\/101/m);
  });
  await t.test('a GitHub API error falls back to full verification without failing the job', () => {
    const { status, output } = runStep(step, { env: reuseEnv(), responses: reuseResponses(),
      failures: { [`GET repos/owner/console/git/commits/${REUSE_MERGE}`]: 'Server Error (HTTP 502)' } });
    assert.equal(status, 0);
    assert.match(output, /^reuse=false$/m);
  });
  await t.test('a manual deployment never reuses, and asks GitHub nothing about pull requests', () => {
    const { calls, output } = runStep(step, { env: reuseEnv({ MANUAL_DEPLOY: 'true' }), responses: reuseResponses() });
    assert.match(output, /^reuse=false$/m);
    assert.deepEqual(calls.filter((args) => args[0] === 'api'), []);
  });
});

test('Deploy skips its exact-commit verification only when the decision reuses a run', async (t) => {
  const deploy = deployWorkflow();
  const outputs = deploy.jobs['determine-targets'].outputs;
  assert.equal(outputs.reuse_verification, '${{ steps.reuse.outputs.reuse }}');
  assert.equal(outputs.reused_run_id, '${{ steps.reuse.outputs.run_id }}');
  const condition = hyphenatedJobs(deploy.jobs.verify.if);
  const targets = (reuse) => ({ 'determine-targets': { outputs: { current_tip: 'true', has_targets: 'true', verification_required: 'true', reuse_verification: reuse } } });
  for (const [label, reuse, expected] of [
    ['no reuse', 'false', true],
    ['no decision', '', true],
    ['a reused pull request verification', 'true', false],
  ]) {
    await t.test(label, () => assert.equal(jobRuns(condition, {}, { needs: targets(reuse) }), expected));
  }
});

test('Deploy deploys after a passed verification or an approved reuse, and never after a failure', async (t) => {
  const deploy = deployWorkflow();
  const condition = hyphenatedJobs(deploy.jobs.deploy.if);
  assert.deepEqual([deploy.jobs.deploy.needs].flat(), ['determine-targets', 'verify']);
  const needs = ({ targets = 'success', verify, reuse, hasTargets = 'true' }) => ({
    'determine-targets': { result: targets, outputs: { current_tip: 'true', has_targets: hasTargets, reuse_verification: reuse } },
    verify: { result: verify },
  });
  for (const [label, input, expected] of [
    ['a passed exact-commit verification', { verify: 'success', reuse: 'false' }, true],
    ['a reused pull request verification', { verify: 'skipped', reuse: 'true' }, true],
    ['a skipped verification without reuse', { verify: 'skipped', reuse: 'false' }, false],
    ['a skipped verification with no decision', { verify: 'skipped', reuse: '' }, false],
    ['a failed verification', { verify: 'failure', reuse: 'false' }, false],
    ['a failed verification despite a reuse output', { verify: 'failure', reuse: 'true' }, false],
    ['a failed target selection', { targets: 'failure', verify: 'skipped', reuse: 'true' }, false],
    ['nothing to deploy', { verify: 'skipped', reuse: 'true', hasTargets: 'false' }, false],
  ]) {
    await t.test(label, () => assert.equal(jobRuns(condition, {}, { needs: needs(input), neededJobsSucceeded: input.verify === 'success' }), expected));
  }
});

test('Deploy downloads build artifacts from the reused run, and from its own run without cross-run parameters', async (t) => {
  const downloads = deployWorkflow().jobs.deploy.steps.filter((step) => String(step.uses ?? '').startsWith('actions/download-artifact@'));
  assert.deepEqual([...new Set(downloads.map((step) => step.with.name))], ['web-dist', 'functions-lib']);
  const contexts = (reuse) => ({
    github: { run_id: 555, token: 'workflow-token' },
    needs: { 'determine-targets': { outputs: { targets: 'hosting,functions', reuse_verification: reuse, reused_run_id: reuse === 'true' ? '101' : '' } } },
  });
  const running = (name, reuse) => downloads.filter((step) => step.with.name === name)
    .filter((step) => jobRuns(hyphenatedJobs(step.if), contexts(reuse).github, { needs: contexts(reuse).needs }));
  for (const name of ['web-dist', 'functions-lib']) {
    await t.test(`${name} after its own verification`, () => {
      const steps = running(name, 'false');
      assert.equal(steps.length, 1, 'exactly one download runs');
      assert.deepEqual(Object.keys(steps[0].with).sort(), ['name', 'path'], 'it reads its own run with no run-id or github-token');
    });
    for (const reuse of ['', 'yes']) {
      await t.test(`${name} with reuse output ${JSON.stringify(reuse)}`, () => {
        const steps = running(name, reuse);
        assert.equal(steps.length, 1, 'anything but an approved reuse reads its own run');
        assert.deepEqual(Object.keys(steps[0].with).sort(), ['name', 'path']);
      });
    }
    await t.test(`${name} after a reuse`, () => {
      const steps = running(name, 'true');
      assert.equal(steps.length, 1, 'exactly one download runs');
      assert.equal(String(expressionValue(hyphenatedJobs(steps[0].with['run-id']), contexts('true'))), '101');
      assert.equal(expressionValue(hyphenatedJobs(steps[0].with['github-token']), contexts('true')), 'workflow-token');
      const own = downloads.find((step) => step.with.name === name && !('run-id' in step.with));
      assert.equal(own.with.path, steps[0].with.path, 'both downloads fill the same path');
    });
  }
});

const REUSE_MARKER = 'Record approved pull request verification reuse';

test('Deploy marks an approved reuse with a final determine-targets step that runs only then', () => {
  const steps = determineSteps();
  const marker = steps.at(-1);
  assert.equal(marker.name, REUSE_MARKER);
  assert.equal(marker.if, "steps.reuse.outputs.reuse == 'true'");
});

test('a deployment that reused an exact-tree verification counts as the next verification baseline', async (t) => {
  const step = determineSteps().find((candidate) => candidate.id === 'verification-baseline');
  const job = (name, conclusion, steps = []) => ({ name, status: 'completed', conclusion,
    steps: steps.map(([stepName, stepConclusion], index) => ({ name: stepName, number: index + 1, status: 'completed', conclusion: stepConclusion })) });
  const reuseRun = (marker, { targets = 'success', verify = 'skipped' } = {}) => [
    job('determine-targets', targets, [['Decide whether a passed pull request verification covers this commit', 'success'], [REUSE_MARKER, marker]]),
    ...(verify === 'skipped' ? [job('verify', 'skipped')] : [job('verify / verify', verify)]),
    job('deploy', 'success'),
  ];
  const baseline = (newest) => {
    const { output } = runStep(step, {
      env: { REPOSITORY: 'owner/console', GH_TOKEN: 'token', MANUAL_DEPLOY: 'false' },
      responses: {
        'repos/owner/console/actions/workflows/deploy.yml/runs': { workflow_runs: [
          { id: 2, head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'success' },
          { id: 1, head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'success' },
        ] },
        'repos/owner/console/actions/runs/2/jobs': { jobs: newest },
        'repos/owner/console/actions/runs/1/jobs': { jobs: [job('determine-targets', 'success'), job('verify / verify', 'success'), job('deploy', 'success')] },
      },
    });
    return /^base_sha=(.*)$/m.exec(output)?.[1];
  };
  await t.test('an approved reuse', () => assert.equal(baseline(reuseRun('success')), 'b'.repeat(40)));
  await t.test('a skipped verification without an approved reuse', () => assert.equal(baseline(reuseRun('skipped')), 'a'.repeat(40)));
  await t.test('an approved reuse whose target job failed', () => assert.equal(baseline(reuseRun('success', { targets: 'failure' })), 'a'.repeat(40)));
  await t.test('an approved reuse beside a failed verification', () => assert.equal(baseline(reuseRun('success', { verify: 'failure' })), 'a'.repeat(40)));
});

test('Deploy runs at the exact commit the checks a reused pull request run may have skipped', async () => {
  const { STEPS_DEPLOY_RERUNS_ON_REUSE } = await reuseModule();
  const steps = determineSteps();
  const after = steps.findIndex((step) => step.id === 'reuse');
  assert.ok(after >= 0, 'determine-targets has a reuse decision step');
  const reused = steps.slice(after + 1).filter((step) => step.if === "steps.reuse.outputs.reuse == 'true'");
  const install = reused.findIndex((step) => step.run === 'npm ci --prefer-offline --no-audit');
  assert.ok(install >= 0, 'root dependencies are installed for the checks');
  assert.ok(STEPS_DEPLOY_RERUNS_ON_REUSE.length > 0);
  for (const name of STEPS_DEPLOY_RERUNS_ON_REUSE) {
    const ciStep = verifySteps().find((step) => step.name === name);
    assert.ok(ciStep, `${name} is a CI verify step`);
    const index = reused.findIndex((step) => step.run === ciStep.run);
    assert.ok(index > install, `Deploy runs ${ciStep.run} after installing dependencies when it reuses a run`);
  }
  assert.equal(deployWorkflow().jobs['determine-targets'].permissions, undefined, 'the job keeps the workflow read-only permissions');
  assert.deepEqual(deployWorkflow().permissions, { actions: 'read', contents: 'read' });
});

// #530: verify is the required check. Its work runs in three parallel jobs, and
// verify records the tested tree only once all three passed on that tree.
const VERIFICATION_JOB_NAMES = ['verify-core', 'verify-large-text', 'verify-ticker'];
const ciJobsOf = () => readWorkflow('ci.yml').jobs;
const gateStep = (steps = ciJobsOf().verify.steps) => steps.find((step) => step.name === 'Require every verification job to pass on this tree');
/** A job `if:` may wrap its expression in `${{ }}`. */
const bareExpression = (condition) => String(condition).replace(/^\$\{\{\s*|\s*\}\}$/g, '');

test('pull request CI records the tree it tested, and uploads the record only after every verification job passed', () => {
  const steps = ciJobsOf().verify.steps;
  const record = steps.find((step) => step.id === 'tested_tree');
  assert.ok(record, 'the verify job records its tested tree');
  assert.equal(record.if, "github.event_name == 'pull_request'");
  assert.equal(steps.indexOf(record), 1, 'the record is taken right after checkout');
  assert.ok(steps.every((step) => !/\b(?:npm|npx|node)\b/.test(step.run ?? '')), 'verify installs and runs no pull request code');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).trim();
  const { output } = runStep(record);
  assert.match(output, new RegExp(`^commit=${head}$`, 'm'));
  assert.match(output, new RegExp(`^tree=${tree}$`, 'm'));

  assert.ok(steps.indexOf(gateStep(steps)) > steps.indexOf(record), 'verify checks its jobs after recording the tree');
  const upload = steps.at(-1);
  assert.match(String(upload.uses), /^actions\/upload-artifact@v7$/);
  assert.equal(upload.if, "github.event_name == 'pull_request'", 'Deploy exact-commit runs upload no record');
  assert.equal(upload.with.name, 'verified-tree-${{ steps.tested_tree.outputs.commit }}-${{ steps.tested_tree.outputs.tree }}');
  assert.equal(upload.with.path, '${{ runner.temp }}/verified-tree.txt');
  assert.match(record.run, /\$RUNNER_TEMP\/verified-tree\.txt/);
  assert.equal(upload.with['retention-days'], 1, 'the record lives as long as the web-dist artifact it vouches for');
  assert.equal(upload.with['if-no-files-found'], 'error');
});

test('verify runs whatever its jobs concluded, and passes only when all three passed on its own tree', async (t) => {
  const jobs = ciJobsOf();
  // A job skipped by its condition reports success to the main ruleset.
  assert.equal(jobRuns(bareExpression(jobs.verify.if), { event_name: 'pull_request' }, { neededJobsSucceeded: false }), true,
    'verify still runs, and fails, when a job it needs failed or was cancelled');
  for (const name of VERIFICATION_JOB_NAMES) {
    const named = jobs[name].steps.find((step) => step.id === 'checked_out_tree');
    assert.ok(named, `${name} names the tree it checked out`);
    const { output } = runStep(named);
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).trim();
    assert.equal(output, `tree=${tree}\n`, `${name} reports its checked-out tree`);
  }

  const step = gateStep();
  assert.equal(step.env.VERIFICATION_JOBS, '${{ toJSON(needs) }}', 'the gate reads every job verify needs');
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).trim();
  const needs = (overrides = {}) => JSON.stringify(Object.fromEntries(VERIFICATION_JOB_NAMES.map((name) =>
    [name, { result: 'success', outputs: { tree }, ...overrides[name] }])), null, 2);
  const gate = (json) => runStep(step, { env: { VERIFICATION_JOBS: json }, allowFailure: true }).status;
  await t.test('all three passed on this tree', () => assert.equal(gate(needs()), 0));
  for (const name of VERIFICATION_JOB_NAMES) {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      await t.test(`${name} ${result}`, () => assert.notEqual(gate(needs({ [name]: { result } })), 0));
    }
    await t.test(`${name} passed on another tree`, () => assert.notEqual(gate(needs({ [name]: { outputs: { tree: 'b'.repeat(40) } } })), 0));
    await t.test(`${name} reported no tree`, () => assert.notEqual(gate(needs({ [name]: { outputs: {} } })), 0));
  }
  await t.test('no job results at all', () => assert.notEqual(gate('{}'), 0));
});

// Steps that run in an exact-commit verification but gate nothing themselves.
const NON_GATE_VERIFY_STEPS = new Set([
  'Attach exact-SHA verification branch',
  'Name the checked-out tree',
  'Record the tested tree for Deploy',
  'Require every verification job to pass on this tree',
  'Identify changed paths',
  'Install locked root dependencies for release contracts',
  'Install locked root dependencies',
  'Install Functions dependencies for the web build',
  'Install Playwright Chromium for proof-tool browser smoke',
  'Install rendered typography browser',
  'Install render baseline browser',
  'Install ticker smoke browser',
  'Upload rendered typography evidence',
  'Upload console large-text evidence',
  'Upload render-performance evidence',
  'Upload ticker smoke failure screenshots',
  'Upload tested tree record for Deploy',
]);
const UNNAMED_SETUP_RUNS = new Set(['npm ci --prefix functions --prefer-offline --no-audit']);

test('the reuse decision requires exactly the gates an exact-commit CI run would run, in the jobs that run them', async (t) => {
  const { exactCommitRequirements, VERIFICATION_JOBS, verificationJobFor } = await reuseModule();
  const ci = readWorkflow('ci.yml');
  assert.deepEqual(Object.keys(ci.jobs).sort(), ['exact-sha-browser-gates', 'exact-sha-render-gate', 'verify', ...VERIFICATION_JOB_NAMES],
    'a new CI job must be mapped into the reuse decision');
  assert.deepEqual([...VERIFICATION_JOBS].sort(), VERIFICATION_JOB_NAMES, 'the decision reads every job verify needs');
  assert.deepEqual([ci.jobs.verify.needs].flat().sort(), VERIFICATION_JOB_NAMES);
  const scopeStep = ci.jobs['verify-core'].steps.find((step) => step.id === 'change_scope');
  const runOf = (steps, name) => steps.find((step) => step.name === name)?.run;
  assert.equal(runOf(ci.jobs['exact-sha-browser-gates'].steps, 'Browser ticker smoke'), runOf(ci.jobs['verify-ticker'].steps, 'Browser ticker smoke'));
  assert.equal(runOf(ci.jobs['exact-sha-render-gate'].steps, 'Render-performance baselines'), runOf(ci.jobs['verify-core'].steps, 'Render-performance baselines'));
  // The large-text job rebuilds the web candidate for its check; verify-core's Build web is the gate.
  const jobSetup = { 'verify-large-text': new Set(['Build web']) };
  for (const job of VERIFICATION_JOB_NAMES) {
    for (const step of ci.jobs[job].steps.filter((candidate) => !candidate.name)) {
      assert.ok(step.uses || UNNAMED_SETUP_RUNS.has(step.run), `an unnamed step in ${job} is setup, not a gate: ${step.run}`);
    }
    for (const step of ci.jobs[job].steps.filter((candidate) => candidate.name && !NON_GATE_VERIFY_STEPS.has(candidate.name))) {
      if (jobSetup[job]?.has(step.name)) continue;
      assert.equal(verificationJobFor(step.name), job, `the decision reads ${step.name} from ${job}`);
    }
  }
  for (const gates of [
    { targets: '', ticker: false, font: false, render: false, unit: false, webBuild: false, bundle: false },
    { targets: 'hosting', ticker: true, font: true, render: false, unit: true, webBuild: true, bundle: true },
    { targets: 'hosting,firestore,functions', ticker: false, font: false, render: true, unit: false, webBuild: false, bundle: true },
    { targets: 'firestore', ticker: true, font: true, render: false, unit: true, webBuild: true, bundle: false },
  ]) {
    await t.test(`targets "${gates.targets}"`, () => {
      // Deploy calls CI with these inputs (deploy.yml `verify` job `with:`).
      const inputs = {
        exact_head_commit: true,
        deployment_targets: gates.targets,
        ticker_required: gates.ticker,
        font_required: gates.font,
        typography_required: gates.targets.includes('hosting'),
        render_required: gates.render,
        unit_required: gates.unit,
        web_build_required: gates.webBuild,
        bundle_required: gates.bundle,
      };
      const { output } = runStep(scopeStep, { env: {
        EXACT_HEAD_COMMIT: 'true', DEPLOYMENT_TARGETS: inputs.deployment_targets,
        TICKER_REQUIRED: String(inputs.ticker_required), FONT_REQUIRED: String(inputs.font_required),
        TYPOGRAPHY_REQUIRED: String(inputs.typography_required), RENDER_REQUIRED: String(inputs.render_required),
        UNIT_REQUIRED: String(inputs.unit_required), WEB_BUILD_REQUIRED: String(inputs.web_build_required),
        BUNDLE_REQUIRED: String(inputs.bundle_required),
      } });
      const scope = Object.fromEntries(output.trim().split('\n').map((line) => line.split('=')));
      const contexts = { steps: { change_scope: { outputs: scope } } };
      const running = VERIFICATION_JOB_NAMES.flatMap((job) => ci.jobs[job].steps
        .filter((step) => step.name && !NON_GATE_VERIFY_STEPS.has(step.name) && !jobSetup[job]?.has(step.name))
        .filter((step) => step.if === undefined || jobRuns(step.if, { event_name: 'push' }, contexts))
        .map((step) => step.name));
      // The exact-commit jobs run the scripts the unsharded pull request steps run.
      const jobRunsFor = (job) => Boolean(expressionValue(ci.jobs[job].if, { inputs }));
      if (jobRunsFor('exact-sha-browser-gates')) running.push('Browser ticker smoke');
      if (jobRunsFor('exact-sha-render-gate')) running.push('Render-performance baselines');
      assert.deepEqual([...exactCommitRequirements(gates).steps].sort(), running.sort());
    });
  }
});

// The run the first push Deploy after the split reads: a pull request run of this
// ci.yml, built from the workflow itself, for a release that needs every moved check.
test('the first push Deploy after the split reuses the pull request run of the split workflow', async (t) => {
  const { evaluateVerificationReuse } = await reuseModule();
  const { classifyRiskGates, formatRiskGateOutputs } = await import('./risk-gates.mjs');
  const { classifyChangedFiles } = await import('./deployment-targets.mjs');
  const files = ['src/index.css', 'functions/src/index.ts', 'firestore.rules'];
  const scope = { ...Object.fromEntries(formatRiskGateOutputs(classifyRiskGates(files)).split('\n').map((line) => line.split('='))),
    exact_head_commit: 'false' };
  const selected = classifyChangedFiles(files);
  const gates = { targets: selected.targets.join(','), ticker: selected.riskGates.ticker, font: selected.riskGates.font,
    render: selected.riskGates.render, unit: selected.riskGates.unit, webBuild: selected.riskGates.webBuild, bundle: selected.riskGates.bundle };
  assert.equal(gates.targets, 'hosting,firestore,functions');
  assert.ok(gates.ticker && gates.font && gates.render && scope.typography === 'true', 'the release needs both moved checks');

  const ci = readWorkflow('ci.yml');
  const github = { event_name: 'pull_request' };
  const prJobs = (edit = () => {}) => {
    const jobs = Object.entries(ci.jobs).map(([name, job], index) => {
      const runs = job.if === undefined || (name === 'verify' ? jobRuns(bareExpression(job.if), github) : Boolean(expressionValue(job.if, { inputs: {} })));
      return { id: 9000 + index, name, status: 'completed', conclusion: runs ? 'success' : 'skipped',
        steps: runs ? job.steps.filter((step) => step.name).map((step, number) => ({ name: step.name, number: number + 1, status: 'completed',
          conclusion: step.if === undefined || jobRuns(step.if, github, { steps: { change_scope: { outputs: scope } } }) ? 'success' : 'skipped' })) : [] };
    });
    edit(jobs);
    return jobs;
  };
  const head = REUSE_HEAD;
  const run = { id: 101, head_sha: head, event: 'pull_request', status: 'completed', conclusion: 'success', run_attempt: 1,
    created_at: '2026-12-12T12:00:00Z', html_url: 'https://github.com/owner/console/actions/runs/101' };
  const fake = (jobs) => ({
    getCommit: (sha) => ({ sha, tree: { sha: REUSE_TREE }, parents: [{ sha: REUSE_MAIN }, { sha: head }] }),
    listWorkflowRuns: (workflow) => [{ ...run, id: workflow === 'ci.yml' ? 101 : 201 }],
    listJobs: (runId) => runId === 101 ? jobs : [
      { id: 9101, name: 'closing-keywords', status: 'completed', conclusion: 'success', steps: [] },
      { id: 9102, name: 'deploy-targets', status: 'completed', conclusion: 'success', steps: [] }],
    listArtifacts: () => [`verified-tree-${REUSE_TEST_MERGE}-${REUSE_TREE}`, 'web-dist', 'functions-lib']
      .map((name, id) => ({ id, name, expired: false, expires_at: '2026-12-13T12:00:00Z' })),
  });
  const decide = (jobs) => evaluateVerificationReuse({ github: fake(jobs), mergeSha: REUSE_MERGE, manual: false, gates,
    now: Date.parse('2026-12-12T13:00:00Z') });

  await t.test('a passed run is reused', () => {
    const decision = decide(prJobs());
    assert.equal(decision.reuse, true, decision.reason);
    assert.equal(decision.runId, 101);
  });
  for (const [label, edit, named] of [
    ['the large-text job failed', (jobs) => { jobs.find((job) => job.name === 'verify-large-text').conclusion = 'failure'; }, 'verify-large-text'],
    ['the ticker job is missing', (jobs) => { jobs.splice(jobs.findIndex((job) => job.name === 'verify-ticker'), 1); }, 'verify-ticker'],
    ['the large-text check was skipped', (jobs) => {
      jobs.find((job) => job.name === 'verify-large-text').steps.find((step) => step.name === 'Console large-text rendered check').conclusion = 'skipped';
    }, 'Console large-text rendered check'],
  ]) {
    await t.test(label, () => {
      const decision = decide(prJobs(edit));
      assert.equal(decision.reuse, false);
      assert.match(decision.reason, new RegExp(named));
    });
  }
});

test('a Deploy verification of the split workflow counts as the next verification baseline only when every job passed', async (t) => {
  const step = determineSteps().find((candidate) => candidate.id === 'verification-baseline');
  const job = (name, conclusion) => ({ name, status: 'completed', conclusion, steps: [] });
  const split = (overrides = {}) => ['verify / verify', ...VERIFICATION_JOB_NAMES.map((name) => `verify / ${name}`),
    'verify / exact-sha-browser-gates', 'verify / exact-sha-render-gate']
    .map((name) => job(name, overrides[name] ?? (name.includes('exact-sha') ? 'skipped' : 'success')));
  const baseline = (newest) => {
    const { output } = runStep(step, {
      env: { REPOSITORY: 'owner/console', GH_TOKEN: 'token', MANUAL_DEPLOY: 'false' },
      responses: {
        'repos/owner/console/actions/workflows/deploy.yml/runs': { workflow_runs: [
          { id: 2, head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'failure' },
          { id: 1, head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'success' },
        ] },
        'repos/owner/console/actions/runs/2/jobs': { jobs: [job('determine-targets', 'success'), ...newest, job('deploy', 'success')] },
        'repos/owner/console/actions/runs/1/jobs': { jobs: [job('determine-targets', 'success'), job('verify / verify', 'success'), job('deploy', 'success')] },
      },
    });
    return /^base_sha=(.*)$/m.exec(output)?.[1];
  };
  await t.test('every job passed', () => assert.equal(baseline(split()), 'b'.repeat(40)));
  for (const name of VERIFICATION_JOB_NAMES) {
    await t.test(`${name} failed`, () => assert.equal(baseline(split({ [`verify / ${name}`]: 'failure', 'verify / verify': 'failure' })), 'a'.repeat(40)));
  }
});
