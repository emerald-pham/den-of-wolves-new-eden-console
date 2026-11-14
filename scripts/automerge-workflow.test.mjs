import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
 * every call. Returns the recorded calls and the step's $GITHUB_OUTPUT.
 */
function runStep(step, { env = {}, responses = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dow-automerge-step-'));
  try {
    const calls = join(directory, 'calls.jsonl');
    const output = join(directory, 'output');
    const responsesFile = join(directory, 'responses.json');
    writeFileSync(calls, '');
    writeFileSync(output, '');
    writeFileSync(responsesFile, JSON.stringify(responses));
    const gh = join(directory, 'gh');
    writeFileSync(gh, `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
if (args[0] !== 'api') process.exit(0);
const valued = new Set(['--method', '-X', '--jq', '-q', '-f', '-F', '--field', '--raw-field', '--repo', '-R']);
let path; let jq;
for (let index = 1; index < args.length; index += 1) {
  if (args[index] === '--jq' || args[index] === '-q') jq = args[index + 1];
  if (valued.has(args[index])) { index += 1; continue; }
  if (!args[index].startsWith('-')) path = args[index];
}
const responses = JSON.parse(readFileSync(${JSON.stringify(responsesFile)}, 'utf8'));
const key = Object.keys(responses).find((candidate) => path.split('?')[0] === candidate);
const body = key === undefined ? {} : responses[key];
if (jq === undefined) { process.stdout.write(JSON.stringify(body)); process.exit(0); }
const filtered = spawnSync('jq', ['-r', '-c', jq], { input: JSON.stringify(body), encoding: 'utf8', env: process.env });
process.stdout.write(filtered.stdout); process.stderr.write(filtered.stderr);
process.exit(filtered.status ?? 1);
`);
    chmodSync(gh, 0o755);
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
      cwd: root,
      env: {
        ...process.env,
        PATH: `${directory}:${dirname(process.execPath)}:${process.env.PATH}`,
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: directory,
        ...env,
      },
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
const mergeCalls = (calls) => calls.filter((args) => args.some((arg) => /pulls\/\d+\/merge$/.test(arg)));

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

/**
 * Evaluate a job `if:` for one event. The expressions used here are JavaScript
 * once GitHub's `.*.name` object filter becomes a map; `contains` and `toJSON`
 * follow GitHub's array membership and two-space JSON output.
 */
function jobRuns(condition, github) {
  const expression = condition.replace(/\.\*\.(\w+)/g, '.map((item) => item.$1)');
  return Boolean(runInNewContext(expression, {
    github,
    contains: (haystack, needle) => haystack.includes(needle),
    toJSON: (value) => JSON.stringify(value, null, 2),
  }, { timeout: 1000 }));
}

test('the merge job starts a runner only for events that can lead to a merge', async (t) => {
  const condition = automerge().jobs.merge.if;
  const labelled = (labels, ref = 'main') => ({ event_name: 'pull_request_target', event: { pull_request: { base: { ref }, labels: labels.map((name) => ({ name })) } } });
  const completed = (conclusion, pullRequests) => ({ event_name: 'workflow_run', event: { workflow_run: { conclusion, pull_requests: pullRequests } } });
  for (const [label, github, expected] of [
    ['the automerge label on a pull request into main', labelled(['tooling', 'automerge']), true],
    ['another label', labelled(['tooling']), false],
    ['the label on a pull request into another branch', labelled(['automerge'], 'integration/site-access'), false],
    ['a successful run for a pull request', completed('success', [{ number: 42 }]), true],
    ['a failed run', completed('failure', [{ number: 42 }]), false],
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

test('a merge starts Deploy on main, because merges by the workflow token fire no push workflows', () => {
  const job = automerge().jobs.deploy;
  assert.deepEqual([job.needs].flat(), ['merge']);
  assert.equal(job.if, "needs.merge.outputs.merged == 'true'");
  const { calls } = runStep(job.steps.at(-1), { env: { REPOSITORY: 'owner/console' } });
  assert.deepEqual(calls, [['workflow', 'run', 'deploy.yml', '--repo', 'owner/console', '--ref', 'main', '-f', 'after_automerge=true']]);
});

test('Deploy treats an automerge dispatch like a push to main, not a manual full deployment', async (t) => {
  const deploy = readWorkflow('deploy.yml');
  const input = triggers(deploy).workflow_dispatch?.inputs?.after_automerge;
  assert.equal(input?.type, 'boolean', 'Deploy declares an after_automerge dispatch input');
  assert.equal(input.default, false, 'an owner dispatch stays a manual full deployment by default');
  const steps = deploy.jobs['determine-targets'].steps;
  const step = (id) => steps.find((candidate) => candidate.id === id);
  for (const id of ['baseline', 'verification-baseline', 'targets']) {
    assert.equal(step(id).env.AFTER_AUTOMERGE, '${{ inputs.after_automerge == true }}', `${id} reads the dispatch input`);
  }

  const baselineGh = { 'repos/owner/console/actions/workflows/deploy.yml/runs': { workflow_runs: [{ id: 7, head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'success' }] },
    'repos/owner/console/actions/runs/7/jobs': { jobs: [{ name: 'deploy', conclusion: 'success' }] } };
  const baselineFor = (afterAutomerge) => runStep(step('baseline'), {
    env: { EVENT_NAME: 'workflow_dispatch', AFTER_AUTOMERGE: String(afterAutomerge), REPOSITORY: 'owner/console' },
    responses: baselineGh,
  }).output;
  await t.test('the deployment baseline is searched for an automerge dispatch', () => {
    assert.match(baselineFor(true), new RegExp(`^base_sha=${'b'.repeat(40)}$`, 'm'));
  });
  await t.test('an owner dispatch keeps the manual empty baseline', () => {
    assert.match(baselineFor(false), /^base_sha=$/m);
  });

  const manualFlag = (afterAutomerge) => {
    const directory = mkdtempSync(join(tmpdir(), 'dow-deploy-targets-'));
    try {
      const node = join(directory, 'node');
      writeFileSync(node, '#!/bin/sh\nprintf "%s\\n" "$@"\n');
      chmodSync(node, 0o755);
      const output = join(directory, 'output');
      execFileSync('bash', ['-e', '-o', 'pipefail', '-c', step('targets').run], {
        cwd: root,
        env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, GITHUB_OUTPUT: output,
          EVENT_NAME: 'workflow_dispatch', AFTER_AUTOMERGE: String(afterAutomerge) },
      });
      const printed = readFileSync(output, 'utf8').split('\n');
      return printed[printed.indexOf('--manual') + 1];
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  };
  await t.test('an automerge dispatch selects targets incrementally', () => assert.equal(manualFlag(true), 'false'));
  await t.test('an owner dispatch still deploys every surface', () => assert.equal(manualFlag(false), 'true'));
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
