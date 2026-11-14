#!/usr/bin/env node
// Decides whether the automerge workflow may merge one pull request.
//
// GitHub Free does not enforce the `main` ruleset on a private repository and
// offers no native auto-merge there, so this decision replaces both: merge only
// a pull request that carries the `automerge` label once every check the
// ruleset requires has passed on its exact head commit.

export const AUTOMERGE_LABEL = 'automerge';
export const REQUIRED_CHECKS = Object.freeze(['verify', 'closing-keywords', 'deploy-targets']);

function skip(reason) {
  return { merge: false, reason };
}

/**
 * @param {{ pullRequest: object, checkRuns: object[] }} input
 *   `pullRequest` and `checkRuns` use the GitHub REST API shapes.
 * @returns {{ merge: boolean, reason: string }}
 */
export function decideAutomerge({ pullRequest, checkRuns }) {
  const labels = (pullRequest?.labels ?? []).map((label) => label?.name);
  if (!labels.includes(AUTOMERGE_LABEL)) return skip(`The pull request has no ${AUTOMERGE_LABEL} label.`);

  const headSha = pullRequest.head?.sha;
  for (const name of REQUIRED_CHECKS) {
    const run = latestRun(checkRuns, name, headSha);
    if (!run) return skip(`Required check ${name} has not run on ${headSha}.`);
    if (run.status !== 'completed') return skip(`Required check ${name} is still ${run.status}.`);
    if (run.conclusion !== 'success') return skip(`Required check ${name} concluded ${run.conclusion}.`);
  }
  return { merge: true, reason: `All required checks passed on ${headSha}.` };
}

// A check reruns as a new run with the same name, and a branch run can be
// skipped beside the pull request run for the same commit. The newest run that
// was not skipped is the one that counts; only GitHub Actions may report it.
function latestRun(checkRuns, name, headSha) {
  const runs = (checkRuns ?? []).filter((run) => run?.name === name &&
    run.head_sha === headSha &&
    run.app?.slug === 'github-actions' &&
    run.conclusion !== 'skipped');
  runs.sort((left, right) => String(left.started_at ?? '').localeCompare(String(right.started_at ?? '')) ||
    Number(left.id ?? 0) - Number(right.id ?? 0));
  return runs.at(-1);
}
