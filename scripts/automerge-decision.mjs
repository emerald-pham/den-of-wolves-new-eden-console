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

  for (const name of REQUIRED_CHECKS) {
    const passed = (checkRuns ?? []).some((run) => run?.name === name && run.conclusion === 'success');
    if (!passed) return skip(`Required check ${name} has not passed.`);
  }
  return { merge: true, reason: `All required checks passed on ${pullRequest.head.sha}.` };
}
