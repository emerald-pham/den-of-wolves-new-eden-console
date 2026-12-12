import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  coordinationStatusReport,
  type AutomergeStatusGitHub,
} from '../../scripts/emulator-resource-registry.mjs';
import { STALLED_AUTOMERGE_QUERY } from '../../scripts/stalled-automerge.mjs';

// #504 sat labelled `automerge` for four days after its `verify` run was
// cancelled, because a cancelled run never re-fires the automerge workflow and
// nothing reported it. `npm run coordination:status` now lists such pull
// requests with the action that unblocks each one, from one read-only GitHub
// query that these tests stub.

const HEAD = 'c'.repeat(40);
const CI_RUN = 19_500_000_001;

interface PullRequestFixture {
  readonly number?: number;
  readonly verify?: { status: string; conclusion: string | null } | null;
  /** `headRef.compare(headRef: "main").aheadBy`: the main commits the head lacks. */
  readonly aheadBy?: number;
  /**
   * How the pull request is set to land: the `automerge` label (the default),
   * GitHub's native auto-merge, or neither.
   */
  readonly landing?: 'label' | 'native' | 'none';
}

/** One open pull request as the status query's GraphQL response returns it. */
function pullRequest({ number = 504, verify = { status: 'COMPLETED', conclusion: 'SUCCESS' }, aheadBy = 0, landing = 'label' }: PullRequestFixture = {}) {
  return {
    number,
    title: `Candidate ${number}`,
    url: `https://github.com/emerald-pham/den-of-wolves-new-eden-console/pull/${number}`,
    isDraft: false,
    baseRefName: 'main',
    labels: { nodes: landing === 'label' ? [{ name: 'documentation' }, { name: 'automerge' }] : [{ name: 'documentation' }] },
    autoMergeRequest: landing === 'native' ? { enabledAt: '2026-11-30T09:00:00Z' } : null,
    headRefOid: HEAD,
    // `behindBy` is a decoy: the head's own commits, which never make it stale.
    headRef: { compare: { aheadBy, behindBy: 3 } },
    commits: {
      nodes: [{
        commit: {
          oid: HEAD,
          checkSuites: {
            nodes: [{
              app: { slug: 'github-actions' },
              workflowRun: { databaseId: CI_RUN, url: `https://github.com/emerald-pham/den-of-wolves-new-eden-console/actions/runs/${CI_RUN}` },
              checkRuns: {
                nodes: verify ? [{
                  name: 'verify',
                  status: verify.status,
                  conclusion: verify.conclusion,
                  startedAt: '2026-11-19T10:00:00Z',
                  databaseId: 7,
                }] : [],
              },
            }],
          },
        },
      }],
    },
  };
}

function github(...pullRequests: ReturnType<typeof pullRequest>[]): AutomergeStatusGitHub {
  return {
    readOpenAutomergePullRequests: async () => ({
      repository: { pullRequests: { totalCount: pullRequests.length, nodes: pullRequests } },
    }),
  };
}

function section(report: string): string {
  const start = report.indexOf('## Stalled automerge pull requests');
  expect(start).toBeGreaterThanOrEqual(0);
  return report.slice(start);
}

describe('coordination status lists stalled automerge pull requests', () => {
  let directory: string;
  let filePath: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'stalled-automerge-'));
    filePath = join(directory, 'coordination.json');
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('lists a pull request whose latest verify was cancelled, with the rerun that unblocks it', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(pullRequest({ verify: { status: 'COMPLETED', conclusion: 'CANCELLED' } })),
    });

    const stalled = section(report);
    expect(stalled).toContain('#504');
    expect(stalled).toContain('verify concluded cancelled');
    expect(stalled).toContain(`gh run rerun ${CI_RUN}`);
  });

  it('lists a failed verify and a head behind main, each with its own unblock action', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(
        pullRequest({ number: 601, verify: { status: 'COMPLETED', conclusion: 'FAILURE' } }),
        pullRequest({ number: 602, aheadBy: 4 }),
      ),
    });

    const stalled = section(report);
    expect(stalled).toMatch(/#601[^\n]*verify concluded failure/);
    expect(stalled).toMatch(/#601[\s\S]*fix the failing verify step and push/i);
    expect(stalled).toMatch(/#602[^\n]*4 commits behind main/);
    expect(stalled).toMatch(/#602[\s\S]*update-branch/);
  });

  it('does not list a pull request that passed or is still running', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(
        pullRequest({ number: 701 }),
        pullRequest({ number: 702, verify: { status: 'IN_PROGRESS', conclusion: null } }),
        pullRequest({ number: 703, verify: { status: 'QUEUED', conclusion: null }, aheadBy: 2 }),
      ),
    });

    const stalled = section(report);
    expect(stalled).not.toMatch(/#70[123]/);
    expect(stalled).toContain('- none');
  });

  it('degrades a GitHub error to a one-line warning and still prints the local status', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: { readOpenAutomergePullRequests: async () => { throw new Error('HTTP 502: Bad Gateway\nretry later'); } },
    });

    expect(report).toContain('## Active work');
    const stalled = section(report);
    const warnings = stalled.split('\n').filter((line) => line.includes('Bad Gateway'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^- warning: /);
  });

  it('skips GitHub entirely when the status command is run with --no-github', () => {
    // eslint-disable-next-line no-restricted-syntax -- one offline status run, under 0.5 s
    const stdout = execFileSync(process.execPath, ['scripts/emulator-resource-registry.mjs', 'status', '--no-github'], {
      encoding: 'utf8',
      env: { ...process.env, CODEX_COORDINATION_FILE: filePath, PATH: '' },
    });

    expect(section(stdout)).toMatch(/^- skipped \(--no-github\)$/m);
  });

  it('lists a pull request waiting on native auto-merge whose latest verify was cancelled or failed', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(
        pullRequest({ number: 801, landing: 'native', verify: { status: 'COMPLETED', conclusion: 'CANCELLED' } }),
        pullRequest({ number: 802, landing: 'native', verify: { status: 'COMPLETED', conclusion: 'FAILURE' } }),
      ),
    });

    const stalled = section(report);
    expect(stalled).toMatch(/#801[^\n]*verify concluded cancelled/);
    expect(stalled).toMatch(/#801[\s\S]*gh run rerun 19500000001\n/);
    expect(stalled).toMatch(/#802[^\n]*verify concluded failure/);
    expect(stalled).toMatch(/#802[\s\S]*fix the failing verify step and push/i);
  });

  it('does not list a native auto-merge pull request only for being behind main, which native auto-merge still merges', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(
        pullRequest({ number: 811, landing: 'native', aheadBy: 5 }),
        pullRequest({ number: 812, landing: 'native', aheadBy: 5, verify: { status: 'COMPLETED', conclusion: 'FAILURE' } }),
      ),
    });

    const stalled = section(report);
    expect(stalled).not.toContain('#811');
    expect(stalled).toMatch(/#812[^\n]*verify concluded failure/);
    expect(stalled).not.toMatch(/behind main|update-branch/);
  });

  it('does not list an open pull request that neither carries the label nor has native auto-merge on', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(pullRequest({ number: 821, landing: 'none', aheadBy: 2, verify: { status: 'COMPLETED', conclusion: 'FAILURE' } })),
    });

    const stalled = section(report);
    expect(stalled).not.toContain('#821');
    expect(stalled).toContain('- none');
  });

  it('asks GitHub for every open pull request into main with its labels and native auto-merge state', () => {
    expect(STALLED_AUTOMERGE_QUERY).toMatch(/baseRefName:\s*"main"/);
    expect(STALLED_AUTOMERGE_QUERY).not.toMatch(/labels:\s*\[/);
    expect(STALLED_AUTOMERGE_QUERY).toMatch(/labels\(first: \d+\)\s*\{\s*nodes\s*\{\s*name\s*\}\s*\}/);
    expect(STALLED_AUTOMERGE_QUERY).toMatch(/autoMergeRequest\s*\{\s*enabledAt\s*\}/);
  });

  // Since #530 (0.6.4) verify always runs over its three jobs, so a superseded,
  // cancelled or timed-out run reports a failed verify ("Verification
  // incomplete") rather than a cancelled one (lane 6 risk review S1).
  it('tells a failed verify to re-run when its gate lists a job cancelled, superseded or timed out', async () => {
    const report = await coordinationStatusReport({
      filePath,
      github: github(pullRequest({ number: 901, landing: 'native', verify: { status: 'COMPLETED', conclusion: 'FAILURE' } })),
    });

    const stalled = section(report);
    expect(stalled).toMatch(/#901[^\n]*verify concluded failure/);
    expect(stalled).toMatch(/#901[\s\S]*fix the failing verify step and push/i);
    expect(stalled).toMatch(/#901[\s\S]*Verification incomplete[^\n]*cancelled[^\n]*re-run it: gh run rerun 19500000001\b/);
  });

  it('reads GitHub through a single query operation, never a mutation', () => {
    expect(STALLED_AUTOMERGE_QUERY.trimStart()).toMatch(/^query\b/);
    expect(STALLED_AUTOMERGE_QUERY).not.toMatch(/\bmutation\b/);
  });
});
