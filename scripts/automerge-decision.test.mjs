import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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

function withVerify(...verifyRuns) {
  return [...verifyRuns, checkRun('closing-keywords'), checkRun('deploy-targets')];
}

test('a failed, missing or unfinished required check blocks the merge', async (t) => {
  for (const [label, checkRuns] of [
    ['failed', withVerify(checkRun('verify', { conclusion: 'failure' }))],
    ['missing', withVerify()],
    ['in progress', withVerify(checkRun('verify', { status: 'in_progress', conclusion: null }))],
    ['skipped only', withVerify(checkRun('verify', { conclusion: 'skipped' }))],
    ['passed on another commit', withVerify(checkRun('verify', { head_sha: 'b'.repeat(40) }))],
    ['reported by another app', withVerify(checkRun('verify', { app: { slug: 'someone-elses-app' } }))],
  ]) {
    await t.test(label, () => {
      const decision = decideAutomerge({ pullRequest: pullRequest(), checkRuns });
      assert.equal(decision.merge, false);
      assert.match(decision.reason, /verify/);
    });
  }
});

test('the most recent non-skipped run of a required check decides it', async (t) => {
  const older = { id: 1, started_at: '2026-11-14T12:00:00Z' };
  const newer = { id: 2, started_at: '2026-11-14T12:05:00Z' };
  await t.test('a rerun passes after a cancelled run', () => {
    const checkRuns = withVerify(checkRun('verify', { ...older, conclusion: 'cancelled' }), checkRun('verify', newer));
    assert.equal(decideAutomerge({ pullRequest: pullRequest(), checkRuns }).merge, true);
  });
  await t.test('a later failure overrides an earlier pass', () => {
    const checkRuns = withVerify(checkRun('verify', older), checkRun('verify', { ...newer, conclusion: 'failure' }));
    assert.equal(decideAutomerge({ pullRequest: pullRequest(), checkRuns }).merge, false);
  });
  await t.test('a later skipped branch run does not hide the pull request pass', () => {
    const checkRuns = withVerify(checkRun('verify', older), checkRun('verify', { ...newer, conclusion: 'skipped' }));
    assert.equal(decideAutomerge({ pullRequest: pullRequest(), checkRuns }).merge, true);
  });
});

test('a draft, closed, or non-main pull request is not merged', async (t) => {
  for (const [label, overrides, reason] of [
    ['draft', { draft: true }, /draft/],
    ['closed', { state: 'closed' }, /closed/],
    ['already merged', { state: 'closed', merged: true }, /closed/],
    ['into an integration branch', { base: { ref: 'integration/site-access' } }, /main/],
  ]) {
    await t.test(label, () => {
      const decision = decideAutomerge({ pullRequest: pullRequest(overrides), checkRuns: passingChecks() });
      assert.equal(decision.merge, false);
      assert.match(decision.reason, reason);
    });
  }
});

test('the command reads the gathered API responses and prints the decision as step outputs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dow-automerge-decision-'));
  try {
    const pullRequestFile = join(directory, 'pull-request.json');
    const checkRunsFile = join(directory, 'check-runs.json');
    writeFileSync(pullRequestFile, JSON.stringify(pullRequest()));
    writeFileSync(checkRunsFile, JSON.stringify(passingChecks()));
    const run = (checks) => {
      writeFileSync(checkRunsFile, JSON.stringify(checks));
      return execFileSync(process.execPath, [
        fileURLToPath(new URL('./automerge-decision.mjs', import.meta.url)), '--pull-request', pullRequestFile, '--check-runs', checkRunsFile,
      ], { encoding: 'utf8' });
    };
    assert.match(run(passingChecks()), /^merge=true$/m);
    const blocked = run([checkRun('verify')]);
    assert.match(blocked, /^merge=false$/m);
    assert.match(blocked, /^reason=Required check closing-keywords has not run on a{40}\.$/m);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
