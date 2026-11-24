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
}

/** One open pull request as the status query's GraphQL response returns it. */
function pullRequest({ number = 504, verify = { status: 'COMPLETED', conclusion: 'SUCCESS' }, aheadBy = 0 }: PullRequestFixture = {}) {
  return {
    number,
    title: `Candidate ${number}`,
    url: `https://github.com/emerald-pham/den-of-wolves-new-eden-console/pull/${number}`,
    isDraft: false,
    baseRefName: 'main',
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

  it('reads GitHub through a single query operation, never a mutation', () => {
    expect(STALLED_AUTOMERGE_QUERY.trimStart()).toMatch(/^query\b/);
    expect(STALLED_AUTOMERGE_QUERY).not.toMatch(/\bmutation\b/);
  });
});
