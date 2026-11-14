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
  // surface; only an owner dispatch may then take the forced full deployment.
  const deployCommands = (manual) => runWithStubs(deployStep.run, {
    env: { MANUAL_DEPLOY: String(manual), DEPLOY_ONLY: 'hosting,firestore,functions', FIREBASE_PROJECT_ID: 'project' },
    stubs: ['npx', 'node'],
  }).calls;
  await t.test('an automerge dispatch never reaches the forced full deployment', () => {
    const calls = deployCommands(false);
    assert.ok(calls.every((call) => !call.includes('--force')));
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [['node', 'scripts/deploy-firebase-surfaces.mjs']]);
  });
  await t.test('an owner dispatch keeps the forced full deployment', () => {
    const calls = deployCommands(true);
    assert.deepEqual(calls.map((call) => call[0]), ['npx']);
    assert.ok(calls[0].includes('--force'));
  });
});

test('CI runs the automerge contracts on every verification', () => {
  const steps = readWorkflow('ci.yml').jobs.verify.steps;
  const contracts = steps.find((step) => step.name === 'Automerge contracts');
  assert.ok(contracts, 'the verify job has an Automerge contracts step');
  assert.equal(contracts.run, 'node --test scripts/automerge-decision.test.mjs scripts/automerge-workflow.test.mjs');
  assert.equal(contracts.if, undefined, 'the contracts run whatever paths changed');
  const install = steps.findIndex((step) => step.name === 'Install locked root dependencies for release contracts');
  assert.ok(install >= 0 && steps.indexOf(contracts) > install, 'js-yaml is installed before the contracts run');
});

const verifySteps = () => readWorkflow('ci.yml').jobs.verify.steps;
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
