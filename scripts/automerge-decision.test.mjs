import assert from 'node:assert/strict';
import test from 'node:test';
import { decideAutomerge } from './automerge-decision.mjs';

const HEAD = 'a'.repeat(40);

/** A pull request as `GET /repos/{owner}/{repo}/pulls/{number}` returns it. */
function pullRequest(overrides = {}) {
  return {
    number: 42,
    state: 'open',
    draft: false,
    labels: [{ name: 'automerge' }],
    base: { ref: 'main' },
    head: { sha: HEAD },
    ...overrides,
  };
}

/** One check run as `GET /repos/{owner}/{repo}/commits/{sha}/check-runs` returns it. */
function checkRun(name, overrides = {}) {
  return {
    id: 1,
    name,
    head_sha: HEAD,
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-11-14T12:00:00Z',
    app: { slug: 'github-actions' },
    ...overrides,
  };
}

const passingChecks = () => [checkRun('verify'), checkRun('closing-keywords'), checkRun('deploy-targets')];

test('a labelled pull request whose three required checks passed on its head commit is merged', () => {
  assert.deepEqual(decideAutomerge({ pullRequest: pullRequest(), checkRuns: passingChecks() }).merge, true);
});

test('a pull request without the automerge label is not merged', () => {
  const decision = decideAutomerge({
    pullRequest: pullRequest({ labels: [{ name: 'tooling' }] }),
    checkRuns: passingChecks(),
  });
  assert.equal(decision.merge, false);
  assert.match(decision.reason, /automerge/);
});
