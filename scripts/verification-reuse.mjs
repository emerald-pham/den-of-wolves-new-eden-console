#!/usr/bin/env node
// Decides whether Deploy may reuse a passed pull request verification instead
// of running its own exact-commit verification of the merge commit.
//
// Reuse is allowed only when all of these hold; anything else, including any
// GitHub API error, runs the full exact-commit verification:
// - the deployment is not a manual one, and its commit is a two-parent merge;
// - the newest CI run for the pull request head (the merge's second parent)
//   is a completed, successful pull_request run;
// - that run recorded the commit it tested (GitHub's test merge of the pull
//   request head), GitHub reports that commit's tree as the recorded one, and
//   that tree is the merge commit's tree;
// - every required check passed: `verify` in that run, and closing-keywords
//   and deploy-targets in the newest PR body run for the same head;
// - each job verify needs (VERIFICATION_JOBS) passed exactly once in that run;
// - every gate the exact-commit run would need ran and passed in the job that
//   runs it (verificationJobFor), except the sub-second, tree-only checks in
//   STEPS_DEPLOY_RERUNS_ON_REUSE, which a pull request run may skip and Deploy then
//   runs itself at the exact commit;
// - the build artifacts the deployment downloads are still held by that run,
//   and stay held for at least another hour.
//
// The decision uses only Node built-ins, so the runner's own Node serves.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIRED_CHECKS } from './automerge-decision.mjs';

export const CI_WORKFLOW = 'ci.yml';
export const PR_BODY_WORKFLOW = 'pr-body.yml';
export const TESTED_TREE_ARTIFACT_PREFIX = 'verified-tree-';
const TESTED_TREE_ARTIFACT = /^verified-tree-([0-9a-f]{40}(?:[0-9a-f]{24})?)-([0-9a-f]{40}(?:[0-9a-f]{24})?)$/;
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// Deploy downloads the reused artifacts after the verify and deploy jobs start,
// so an artifact must stay retained at least this long after the decision.
export const ARTIFACT_RETENTION_MARGIN_MS = 60 * 60 * 1000;

// A pull request run skips these unless the pull request changed a roadmap or
// documentation file, while an exact-commit run always runs them. They read
// only the tree and finish in about a second, so Deploy runs them at the exact
// commit whenever it reuses a run.
export const STEPS_DEPLOY_RERUNS_ON_REUSE = Object.freeze([
  'Check prompt catalog and generated views',
  'Validate documentation',
]);

// Since #530 verify's steps run in three parallel jobs, and verify, the
// required check, passes only when all three passed on the tree it records.
export const VERIFICATION_JOBS = Object.freeze(['verify-core', 'verify-large-text', 'verify-ticker']);
const STEP_JOBS = Object.freeze({
  'Console large-text rendered check': 'verify-large-text',
  'Browser ticker smoke': 'verify-ticker',
});

/** The pull request CI job that runs a gate step; every other one runs in verify-core. */
export function verificationJobFor(step) {
  return STEP_JOBS[step] ?? 'verify-core';
}

// The verification steps an exact-commit run always runs, in CI order.
const ALWAYS = [
  'Typography release-gate contract',
  'Bounded proof-tool contract preflight',
  'PT2A Base consumer contracts',
  'Branch cleanup safeguards',
  'Firebase deployment batching contract',
  'Local CI handoff contract',
  'Automerge contracts',
  'Tooling script contracts',
  'Check prompt catalog and generated views',
  'Validate documentation',
  'Validate runtime threat model',
  'Lint',
  'Lint scripts',
];

// The verification steps each exact-commit gate runs, in CI order. The ticker and
// render gates run at the exact commit as separate jobs (the ticker one in
// shards); a pull request runs the same scripts unsharded in its verify jobs.
const GATED = [
  ['unit', 'Unit tests'],
  ['functions', 'Functions tests'],
  ['firestore', 'Firestore security-rule tests'],
  ['webBuild', 'Build web'],
  ['webBuild', 'Check built site-access gate'],
  ['font', 'Console font consistency'],
  ['unit', 'Fleetwide Red Alert selector browser smoke'],
  ['unit', 'PT2A Base consumer browser checks'],
  ['typography', 'Computed-style typography gate'],
  ['typography', 'Production-built cycle briefing typography'],
  ['typography', 'Site access browser gate'],
  ['typography', 'Console large-text rendered check'],
  ['typography', 'Console notices rendered check'],
  ['ticker', 'Browser ticker smoke'],
  ['render', 'Render-performance baselines'],
  ['bundle', 'Check web bundle size'],
  ['functions', 'Build functions'],
  ['functions', 'PC10.1 native emulator proofs'],
  ['webBuild', 'Upload web build artifact'],
  ['functions', 'Verify Functions runtime artifact'],
  ['functions', 'Upload Functions build artifact'],
];

const GATE_NAMES = ['ticker', 'font', 'render', 'unit', 'webBuild', 'bundle'];

function surfaces(targets) {
  const list = String(targets).split(',').map((target) => target.trim());
  return { hosting: list.includes('hosting'), functions: list.includes('functions'), firestore: list.includes('firestore') };
}

/**
 * The verify steps and deployment artifacts an exact-commit verification needs
 * for Deploy's selected targets and gates. Mirrors ci.yml's exact-commit scope:
 * a Hosting release always builds and runs the font and typography gates.
 */
export function exactCommitRequirements(gates) {
  const { hosting, functions, firestore } = surfaces(gates.targets);
  const active = {
    unit: gates.unit,
    functions,
    firestore,
    webBuild: hosting || gates.webBuild,
    font: hosting || gates.font,
    typography: hosting,
    ticker: gates.ticker,
    render: gates.render,
    bundle: gates.bundle,
  };
  return {
    steps: [...ALWAYS, ...GATED.filter(([gate]) => active[gate]).map(([, step]) => step)],
    artifacts: [...(hosting ? ['web-dist'] : []), ...(functions ? ['functions-lib'] : [])],
  };
}

function refuse(reason) {
  return { reuse: false, reason: `${reason} Deploy runs full exact-commit verification.` };
}

// Newest by creation time, then by id.
function newest(runs) {
  return [...runs].sort((left, right) => String(left.created_at ?? '').localeCompare(String(right.created_at ?? '')) ||
    Number(left.id ?? 0) - Number(right.id ?? 0)).at(-1);
}

function newestPullRequestRun(github, workflow, headSha) {
  const runs = (github.listWorkflowRuns(workflow, headSha) ?? [])
    .filter((run) => run?.event === 'pull_request' && run.head_sha === headSha);
  return newest(runs);
}

function describeRun(run) {
  return `${run.html_url ?? `run ${run.id}`} (run ${run.id}, attempt ${run.run_attempt ?? 1})`;
}

/**
 * @param {{
 *   github: { getCommit(sha: string): any, listWorkflowRuns(workflow: string, headSha: string): any[],
 *     listJobs(runId: number): any[], listArtifacts(runId: number): any[] },
 *   mergeSha: string, manual: boolean, gates: object,
 * }} input
 * @returns {{ reuse: boolean, reason: string, runId?: number }}
 */
export function evaluateVerificationReuse({ github, mergeSha, manual, gates, now = Date.now() }) {
  try {
    return decide({ github, mergeSha, manual, gates, now });
  } catch (error) {
    return refuse(`The reuse evidence could not be read: ${error instanceof Error ? error.message : String(error)}.`);
  }
}

// Retained, with a known expiry far enough away; a missing or unreadable
// expiry time counts as about to expire.
function retainedLongEnough(artifact, now) {
  if (!artifact || artifact.expired !== false) return false;
  const expiresAt = Date.parse(String(artifact.expires_at ?? ''));
  return Number.isFinite(expiresAt) && expiresAt - now >= ARTIFACT_RETENTION_MARGIN_MS;
}

function decide({ github, mergeSha, manual, gates, now }) {
  if (manual !== false) return refuse('A manual deployment never reuses a pull request verification.');
  if (typeof gates?.targets !== 'string' || GATE_NAMES.some((name) => typeof gates[name] !== 'boolean')) {
    return refuse('The selected gates are incomplete or not booleans.');
  }
  if (!OBJECT_ID.test(String(mergeSha))) return refuse(`The deployed commit ${mergeSha} is not a commit id.`);

  const merge = github.getCommit(mergeSha);
  const mergeParents = (merge?.parents ?? []).map((parent) => parent?.sha);
  if (mergeParents.length !== 2) {
    return refuse(`${mergeSha} is not a two-parent merge commit, so no pull request run tested its tree.`);
  }
  const mergeTree = merge.tree?.sha;
  const headSha = mergeParents[1];
  if (!OBJECT_ID.test(String(mergeTree)) || !OBJECT_ID.test(String(headSha))) {
    return refuse(`GitHub returned no tree or parent for ${mergeSha}.`);
  }

  const ciRun = newestPullRequestRun(github, CI_WORKFLOW, headSha);
  if (!ciRun) return refuse(`There is no pull request CI run for the merged head ${headSha}.`);
  if (ciRun.status !== 'completed' || ciRun.conclusion !== 'success') {
    return refuse(`The newest pull request CI run for ${headSha}, ${describeRun(ciRun)}, is ${ciRun.status} with conclusion ${ciRun.conclusion}.`);
  }
  const ciJobs = github.listJobs(ciRun.id) ?? [];

  const prBodyRun = newestPullRequestRun(github, PR_BODY_WORKFLOW, headSha);
  if (prBodyRun && (prBodyRun.status !== 'completed' || prBodyRun.conclusion !== 'success')) {
    return refuse(`The newest PR body run for ${headSha}, ${describeRun(prBodyRun)}, is ${prBodyRun.status} with conclusion ${prBodyRun.conclusion}.`);
  }
  const prBodyJobs = prBodyRun ? github.listJobs(prBodyRun.id) ?? [] : [];
  for (const check of REQUIRED_CHECKS) {
    const jobs = [...ciJobs, ...prBodyJobs].filter((job) => job?.name === check);
    if (jobs.length !== 1 || jobs[0].status !== 'completed' || jobs[0].conclusion !== 'success') {
      return refuse(`Required check ${check} did not pass exactly once in the newest pull request runs for ${headSha}.`);
    }
  }

  const verificationJobs = new Map();
  for (const name of VERIFICATION_JOBS) {
    const jobs = ciJobs.filter((job) => job?.name === name);
    if (jobs.length !== 1 || jobs[0].status !== 'completed' || jobs[0].conclusion !== 'success') {
      return refuse(`${describeRun(ciRun)} did not pass its ${name} job exactly once.`);
    }
    verificationJobs.set(name, jobs[0]);
  }
  const { steps: required, artifacts: neededArtifacts } = exactCommitRequirements(gates);
  const missing = required.filter((name) => !STEPS_DEPLOY_RERUNS_ON_REUSE.includes(name)).filter((name) => {
    const steps = (verificationJobs.get(verificationJobFor(name)).steps ?? []).filter((step) => step?.name === name);
    return steps.length !== 1 || steps[0].conclusion !== 'success';
  });
  if (missing.length > 0) {
    return refuse(`${describeRun(ciRun)} did not pass every gate this release needs: ${missing.join(', ')}.`);
  }

  if (!Number.isFinite(now)) return refuse('The decision has no valid clock.');
  const artifacts = (github.listArtifacts(ciRun.id) ?? []).filter((artifact) => retainedLongEnough(artifact, now));
  const records = [...new Set(artifacts.map((artifact) => artifact.name)
    .filter((name) => String(name).startsWith(TESTED_TREE_ARTIFACT_PREFIX)))];
  const record = records.length === 1 ? TESTED_TREE_ARTIFACT.exec(records[0]) : null;
  if (!record) {
    return refuse(`${describeRun(ciRun)} holds ${records.length === 0 ? 'no' : 'more than one'} tested-tree record retained for at least another hour.`);
  }
  const [, testedSha, recordedTree] = record;
  if (recordedTree !== mergeTree) {
    return refuse(`${describeRun(ciRun)} tested tree ${recordedTree}, but ${mergeSha} has tree ${mergeTree}.`);
  }
  const tested = github.getCommit(testedSha);
  if (tested?.tree?.sha !== recordedTree) {
    return refuse(`GitHub reports tree ${tested?.tree?.sha} for the tested commit ${testedSha}, not the recorded ${recordedTree}.`);
  }
  if (!(tested.parents ?? []).some((parent) => parent?.sha === headSha)) {
    return refuse(`The tested commit ${testedSha} is not a merge of the pull request head ${headSha}.`);
  }

  const unavailable = neededArtifacts.filter((name) => !artifacts.some((artifact) => artifact.name === name));
  if (unavailable.length > 0) {
    return refuse(`${describeRun(ciRun)} does not hold the deployment artifact ${unavailable.join(', ')} for at least another hour.`);
  }

  return {
    reuse: true,
    runId: ciRun.id,
    reason: `Reusing pull request verification ${describeRun(ciRun)}: it tested ${testedSha} with tree ${mergeTree}, ` +
      `the same tree as ${mergeSha}, and passed every gate this release needs.`,
  };
}

/** One line each, so the output can be appended to $GITHUB_OUTPUT as is. */
export function formatReuseOutputs(decision) {
  return [
    `reuse=${decision.reuse === true}`,
    `run_id=${decision.reuse === true ? decision.runId ?? '' : ''}`,
    `reason=${String(decision.reason ?? '').replace(/[\r\n]+/g, ' ')}`,
  ].join('\n') + '\n';
}

function ghApi(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}

// Every listing must be complete: a partial page could hide a newer run.
function complete(body, key, what) {
  const items = body?.[key];
  if (!Array.isArray(items)) throw new Error(`GitHub returned no ${what}`);
  if (typeof body.total_count === 'number' && body.total_count > items.length) {
    throw new Error(`GitHub listed ${items.length} of ${body.total_count} ${what}`);
  }
  return items;
}

/** The GitHub REST calls the decision reads, through the workflow token. */
export function githubCli(repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repository))) throw new Error(`Invalid repository: ${repository}`);
  const id = (value) => {
    if (!OBJECT_ID.test(String(value))) throw new Error(`Invalid commit id: ${value}`);
    return value;
  };
  const runId = (value) => {
    if (!Number.isSafeInteger(Number(value)) || Number(value) <= 0) throw new Error(`Invalid run id: ${value}`);
    return Number(value);
  };
  return {
    getCommit: (sha) => ghApi(`repos/${repository}/git/commits/${id(sha)}`),
    listWorkflowRuns: (workflow, headSha) => complete(ghApi(
      `repos/${repository}/actions/workflows/${workflow}/runs?head_sha=${id(headSha)}&event=pull_request&per_page=100`,
    ), 'workflow_runs', `${workflow} runs`),
    listJobs: (run) => complete(ghApi(`repos/${repository}/actions/runs/${runId(run)}/jobs?filter=latest&per_page=100`), 'jobs', 'jobs'),
    listArtifacts: (run) => complete(ghApi(`repos/${repository}/actions/runs/${runId(run)}/artifacts?per_page=100`), 'artifacts', 'artifacts'),
  };
}

function parseBoolean(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith('--') || argv[index + 1] === undefined) throw new Error('Usage: verification-reuse.mjs --merge-commit <sha> --manual true|false --targets <list> --ticker --font --render --unit --web-build --bundle <true|false>');
    options[argv[index].slice(2)] = argv[index + 1];
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let decision;
  try {
    const options = parseOptions(process.argv.slice(2));
    const manual = parseBoolean(options.manual);
    decision = manual === false
      ? evaluateVerificationReuse({
        github: githubCli(process.env.REPOSITORY),
        mergeSha: options['merge-commit'],
        manual,
        gates: {
          targets: options.targets,
          ticker: parseBoolean(options.ticker),
          font: parseBoolean(options.font),
          render: parseBoolean(options.render),
          unit: parseBoolean(options.unit),
          webBuild: parseBoolean(options['web-build']),
          bundle: parseBoolean(options.bundle),
        },
      })
      : refuse('A manual deployment never reuses a pull request verification.');
  } catch (error) {
    decision = refuse(`The reuse decision could not run: ${error instanceof Error ? error.message : String(error)}.`);
  }
  process.stdout.write(formatReuseOutputs(decision));
}
