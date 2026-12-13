// Lists open pull requests into `main` that will not land without help.
// Labelled `automerge`: the automerge workflow waits when their latest
// `verify` was cancelled or failed, or their head is behind `main`. A cancelled
// run never re-fires the workflow, so #504 once sat labelled for four days with
// nothing reporting it. With GitHub's native auto-merge on: only a latest
// `verify` that finished without success stalls them, because the `main`
// ruleset does not require an up-to-date branch.
//
// It reads GitHub through one read-only GraphQL query (one point of the
// GraphQL budget, none of the REST quota the tracker spends) and never writes.
// Any GitHub error degrades to a one-line warning so the local coordination
// status still prints.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AUTOMERGE_LABEL, MERGE_BASE, latestRun } from './automerge-decision.mjs';

const execFileAsync = promisify(execFile);

export const STALLED_AUTOMERGE_HEADING = '## Stalled automerge pull requests';
const VERIFY = 'verify';
const GITHUB_TIMEOUT_MS = 20_000;

// Every open pull request into main, with its labels and native auto-merge
// state, so one query covers both ways of landing. `headRef.compare(headRef:
// "main")` compares main against the pull request head, so its `aheadBy` is
// the number of main commits the head lacks.
export const STALLED_AUTOMERGE_QUERY = `query StalledAutomerge($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, baseRefName: "${MERGE_BASE}", first: 50, orderBy: {field: CREATED_AT, direction: ASC}) {
      totalCount
      nodes {
        number title url isDraft baseRefName headRefOid
        labels(first: 20) { nodes { name } }
        autoMergeRequest { enabledAt }
        headRef { compare(headRef: "${MERGE_BASE}") { aheadBy } }
        commits(last: 1) { nodes { commit { oid
          checkSuites(first: 20) { nodes {
            app { slug }
            workflowRun { databaseId url }
            checkRuns(first: 20, filterBy: {checkName: "${VERIFY}"}) { nodes { name status conclusion startedAt databaseId } }
          } }
        } } }
      }
    }
  }
}`;

const lower = (value) => (typeof value === 'string' ? value.toLowerCase() : value);

// GraphQL check runs in the REST shape automerge-decision reads, each with the
// workflow run that produced it.
function verifyRuns(pullRequest) {
  const commit = pullRequest?.commits?.nodes?.at(-1)?.commit;
  return (commit?.checkSuites?.nodes ?? []).flatMap((suite) => (suite?.checkRuns?.nodes ?? []).map((run) => ({
    id: run?.databaseId,
    name: run?.name,
    head_sha: commit.oid,
    status: lower(run?.status),
    conclusion: lower(run?.conclusion),
    started_at: run?.startedAt,
    app: { slug: suite?.app?.slug },
    workflowRun: suite?.workflowRun,
  })));
}

const RERUN_CONCLUSIONS = new Set(['cancelled', 'timed_out', 'stale', 'startup_failure']);

function verifyStall(run) {
  const workflowRun = run.workflowRun?.databaseId;
  const action = RERUN_CONCLUSIONS.has(run.conclusion)
    ? (workflowRun ? `re-run it: gh run rerun ${workflowRun}` : 'push a commit or re-run CI to start a new verify run')
    : `fix the failing verify step and push${workflowRun ? `, or re-run a flaky failure: gh run rerun ${workflowRun} --failed` : ''}` +
      // Since #530 verify always runs over its jobs, so a cancelled run fails it.
      `; if its "Verification incomplete" log lists a job cancelled (superseded, cancelled or timed out), re-run it: ${
        workflowRun ? `gh run rerun ${workflowRun}` : 'push a commit or re-run CI'}`;
  return { problem: `verify concluded ${run.conclusion}`, action };
}

const hasAutomergeLabel = (pullRequest) =>
  (pullRequest?.labels?.nodes ?? []).some((label) => label?.name === AUTOMERGE_LABEL);

/**
 * The stalled pull requests in the status query's GraphQL `data`. A pull
 * request whose latest verify is queued or running is never stalled; one into
 * another branch, a draft, or one with neither the `automerge` label nor
 * native auto-merge is not waiting to merge. Only a labelled pull request is
 * stalled by a head behind main.
 * @returns {{ number: number, title: string, url: string, problems: string[], actions: string[] }[]}
 */
export function findStalledAutomergePullRequests(data, repository) {
  const nodes = data?.repository?.pullRequests?.nodes;
  if (!Array.isArray(nodes)) throw new Error('GitHub returned no pull request list');
  const stalled = [];
  for (const pullRequest of nodes) {
    if (!pullRequest || pullRequest.isDraft || pullRequest.baseRefName !== MERGE_BASE) continue;
    const labelled = hasAutomergeLabel(pullRequest);
    if (!labelled && !pullRequest.autoMergeRequest) continue;
    const run = latestRun(verifyRuns(pullRequest), VERIFY, pullRequest.headRefOid);
    if (run && run.status !== 'completed') continue;
    const problems = [];
    const actions = [];
    if (run && run.conclusion !== 'success') {
      const stall = verifyStall(run);
      problems.push(stall.problem);
      actions.push(stall.action);
    }
    const behind = labelled ? Number(pullRequest.headRef?.compare?.aheadBy ?? 0) : 0;
    if (behind > 0) {
      problems.push(`head is ${behind} ${behind === 1 ? 'commit' : 'commits'} behind ${MERGE_BASE}`);
      actions.push(`update it from ${MERGE_BASE}: gh api -X PUT repos/${repository ?? '<owner>/<repo>'}/pulls/${pullRequest.number}/update-branch`);
    }
    if (problems.length) {
      stalled.push({ number: pullRequest.number, title: String(pullRequest.title ?? ''), url: String(pullRequest.url ?? ''), problems, actions });
    }
  }
  return stalled;
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

/**
 * The status report section. Reads GitHub once through `github` and turns any
 * failure into a single warning line.
 * @param {{ github: { readOpenAutomergePullRequests(): Promise<unknown>, repository?: string } }} input
 */
export async function formatStalledAutomergeSection({ github }) {
  const lines = [STALLED_AUTOMERGE_HEADING];
  try {
    const stalled = findStalledAutomergePullRequests(await github.readOpenAutomergePullRequests(), github.repository);
    if (!stalled.length) lines.push('- none');
    for (const pullRequest of stalled) {
      lines.push(`- #${pullRequest.number} ${oneLine(pullRequest.title)} — ${pullRequest.problems.join('; ')}`);
      lines.push(`  ${pullRequest.url}`);
      for (const action of pullRequest.actions) lines.push(`  unblock: ${action}`);
    }
  } catch (error) {
    lines.push(`- warning: could not check automerge pull requests on GitHub: ${oneLine(error instanceof Error ? error.message : error)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** `owner/name` from a GitHub SSH or HTTPS remote URL. */
export function repositoryFromOriginUrl(originUrl) {
  const match = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(originUrl).trim());
  if (!match) throw new Error(`origin ${oneLine(originUrl)} is not a GitHub repository`);
  return `${match[1]}/${match[2]}`;
}

/** The real reader: the `origin` repository through `gh api graphql`. */
export function githubGraphqlCli({ cwd = process.cwd() } = {}) {
  let repository;
  const resolveRepository = async () => {
    repository ??= repositoryFromOriginUrl((await execFileAsync('git', ['remote', 'get-url', 'origin'], { cwd })).stdout);
    return repository;
  };
  return {
    get repository() { return repository; },
    async readOpenAutomergePullRequests() {
      const [owner, name] = (await resolveRepository()).split('/');
      let stdout;
      try {
        ({ stdout } = await execFileAsync('gh', [
          'api', 'graphql', '-f', `query=${STALLED_AUTOMERGE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`,
        ], { cwd, timeout: GITHUB_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }));
      } catch (error) {
        // The failed command line would repeat the whole query; report gh's own words.
        const reason = error?.killed ? `gh timed out after ${GITHUB_TIMEOUT_MS / 1000}s` :
          error?.code === 'ENOENT' ? 'the gh CLI is not installed' :
            oneLine(error?.stderr || '').slice(0, 300) || `gh exited with ${error?.code}`;
        throw new Error(reason);
      }
      const body = JSON.parse(stdout);
      if (Array.isArray(body?.errors) && body.errors.length) {
        throw new Error(body.errors.map((error) => error?.message).join('; '));
      }
      return body?.data;
    },
  };
}
