#!/usr/bin/env node
// Decides whether the automerge workflow may merge one pull request.
//
// GitHub Free does not enforce the `main` ruleset on a private repository and
// offers no native auto-merge there, so this decision replaces both: merge only
// a pull request that carries the `automerge` label once every check the
// ruleset requires has passed on its exact head commit.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const AUTOMERGE_LABEL = 'automerge';
export const MERGE_BASE = 'main';
export const REQUIRED_CHECKS = Object.freeze(['verify', 'closing-keywords', 'deploy-targets']);
// The workflow token cannot hold the Workflows permission, so GitHub refuses
// its merge of any pull request that adds, changes or removes a workflow file.
export const WORKFLOWS_DIRECTORY = '.github/workflows/';

function skip(reason) {
  return { merge: false, reason };
}

/**
 * @param {{ pullRequest: object, checkRuns: object[], files: object[] }} input
 *   `pullRequest`, `checkRuns` and the pull request's changed `files` use the
 *   GitHub REST API shapes.
 * @returns {{ merge: boolean, reason: string }}
 */
export function decideAutomerge({ pullRequest, checkRuns, files }) {
  if (pullRequest?.state !== 'open') return skip(`The pull request is ${pullRequest?.state ?? 'unknown'}, not open.`);
  if (pullRequest.draft) return skip('The pull request is a draft.');
  if (pullRequest.base?.ref !== MERGE_BASE) {
    return skip(`The pull request targets ${pullRequest.base?.ref ?? 'an unknown branch'}, not ${MERGE_BASE}.`);
  }
  const labels = (pullRequest?.labels ?? []).map((label) => label?.name);
  if (!labels.includes(AUTOMERGE_LABEL)) return skip(`The pull request has no ${AUTOMERGE_LABEL} label.`);

  const headSha = pullRequest.head?.sha;
  for (const name of REQUIRED_CHECKS) {
    const run = latestRun(checkRuns, name, headSha);
    if (!run) return skip(`Required check ${name} has not run on ${headSha}.`);
    if (run.status !== 'completed') return skip(`Required check ${name} is still ${run.status}.`);
    if (run.conclusion !== 'success') return skip(`Required check ${name} concluded ${run.conclusion}.`);
  }
  if (!Array.isArray(files)) return skip('The pull request\'s changed files are unknown.');
  const workflowFile = files.flatMap((file) => [file?.filename, file?.previous_filename])
    .find((path) => typeof path === 'string' && path.startsWith(WORKFLOWS_DIRECTORY));
  if (workflowFile) {
    return skip(`The pull request changes the workflow file ${workflowFile}, which the workflow token cannot merge; the owner merges it.`);
  }
  return { merge: true, reason: `All required checks passed on ${headSha}.` };
}

// A check reruns as a new run with the same name, and a job whose `if:` was
// false reports a skipped run. The newest run that was not skipped is the one
// that counts; only GitHub Actions may report it. The coordination status
// report reads a stalled `verify` the same way.
export function latestRun(checkRuns, name, headSha) {
  const runs = (checkRuns ?? []).filter((run) => run?.name === name &&
    run.head_sha === headSha &&
    run.app?.slug === 'github-actions' &&
    run.conclusion !== 'skipped');
  runs.sort((left, right) => String(left.started_at ?? '').localeCompare(String(right.started_at ?? '')) ||
    Number(left.id ?? 0) - Number(right.id ?? 0));
  return runs.at(-1);
}

function requiredOption(argv, name) {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  if (!value) throw new Error('Usage: automerge-decision.mjs --pull-request <file> --check-runs <file> --files <file>');
  return value;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const decision = decideAutomerge({
    pullRequest: JSON.parse(readFileSync(requiredOption(argv, '--pull-request'), 'utf8')),
    checkRuns: JSON.parse(readFileSync(requiredOption(argv, '--check-runs'), 'utf8')),
    files: JSON.parse(readFileSync(requiredOption(argv, '--files'), 'utf8')),
  });
  // One line each, so the output can be appended to $GITHUB_OUTPUT as is.
  process.stdout.write(`merge=${decision.merge}\nreason=${decision.reason.replace(/[\r\n]+/g, ' ')}\n`);
}
