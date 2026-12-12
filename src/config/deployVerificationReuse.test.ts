import { describe, expect, it } from 'vitest';
import {
  evaluateVerificationReuse,
  exactCommitRequirements,
  formatReuseOutputs,
  VERIFICATION_JOBS,
  verificationJobFor,
  type ReuseGates,
  type ReuseGitHub,
} from '../../scripts/verification-reuse.mjs';

// Deploy may skip its own exact-commit verification only when a pull request
// CI run already verified the identical tree with every gate the exact-commit
// run would have needed. Everything else runs the full verification.

const MERGE = '1'.repeat(40);
const MAIN_BEFORE = '2'.repeat(40);
const PR_HEAD = '3'.repeat(40);
const TEST_MERGE = '4'.repeat(40);
const TREE = 'a'.repeat(40);
const OTHER_TREE = 'b'.repeat(40);
const CI_RUN = 101;
const PR_BODY_RUN = 201;

// The steps of a real pull request run (#499's CI run), with the conclusions it
// reported: no Firestore, Functions or render work, and the roadmap and
// documentation checks skipped because the pull request changed no roadmap or
// documentation file. Since #530 (0.6.4) the run reports them from three
// parallel jobs, and verify records the tested tree once all three passed.
type StepList = Array<[string, string]>;
const PROLOGUE: StepList = [
  ['Set up job', 'success'],
  ['Run actions/checkout@v7', 'success'],
  ['Attach exact-SHA verification branch', 'success'],
  ['Name the checked-out tree', 'success'],
  ['Run actions/setup-node@v7', 'success'],
  ['Identify changed paths', 'success'],
];
const PR_CORE_STEPS: StepList = [
  ...PROLOGUE,
  ['Install locked root dependencies for release contracts', 'success'],
  ['Typography release-gate contract', 'success'],
  ['Bounded proof-tool contract preflight', 'success'],
  ['PT2A Base consumer contracts', 'success'],
  ['Branch cleanup safeguards', 'success'],
  ['Firebase deployment batching contract', 'success'],
  ['Local CI handoff contract', 'success'],
  ['Automerge contracts', 'success'],
  ['Tooling script contracts', 'success'],
  ['Check prompt catalog and generated views', 'skipped'],
  ['Check GitHub tracker consumers', 'skipped'],
  ['Validate documentation', 'skipped'],
  ['Validate runtime threat model', 'success'],
  ['Run actions/setup-java@v5', 'skipped'],
  ['Run npm ci --prefix functions --prefer-offline --no-audit', 'success'],
  ['Lint', 'success'],
  // #617 added this gate after #499's run; a run of the current workflow reports it.
  ['Lint scripts', 'success'],
  ['Unit tests', 'success'],
  ['Install Playwright Chromium for proof-tool browser smoke', 'skipped'],
  ['Functions tests', 'skipped'],
  ['Firestore security-rule tests', 'skipped'],
  ['Build web', 'success'],
  ['Check built site-access gate', 'success'],
  ['Console font consistency', 'success'],
  ['Install rendered typography browser', 'success'],
  ['Fleetwide Red Alert selector browser smoke', 'success'],
  ['PT2A Base consumer browser checks', 'success'],
  ['Computed-style typography gate', 'success'],
  ['Production-built cycle briefing typography', 'success'],
  ['Site access browser gate', 'success'],
  ['Console notices rendered check', 'success'],
  ['Upload rendered typography evidence', 'skipped'],
  ['Install render baseline browser', 'skipped'],
  ['Render-performance baselines', 'skipped'],
  ['Upload render-performance evidence', 'skipped'],
  ['Check web bundle size', 'success'],
  ['Build functions', 'skipped'],
  // #625 added this Functions gate after #499's run; a run of the current workflow reports it.
  ['PC10.1 native emulator proofs', 'skipped'],
  ['Upload web build artifact', 'success'],
  ['Verify Functions runtime artifact', 'skipped'],
  ['Upload Functions build artifact', 'skipped'],
  ['Complete job', 'success'],
];
const PR_LARGE_TEXT_STEPS: StepList = [
  ...PROLOGUE,
  ['Install locked root dependencies', 'success'],
  ['Install Functions dependencies for the web build', 'success'],
  ['Build web', 'success'],
  ['Install rendered typography browser', 'success'],
  // #547 added this gate after #499's run; a run of the current workflow reports it.
  ['Console large-text rendered check', 'success'],
  ['Upload console large-text evidence', 'skipped'],
  ['Complete job', 'success'],
];
const PR_TICKER_STEPS: StepList = [
  ...PROLOGUE,
  ['Install locked root dependencies', 'success'],
  ['Install ticker smoke browser', 'success'],
  ['Browser ticker smoke', 'success'],
  ['Upload ticker smoke failure screenshots', 'skipped'],
  ['Complete job', 'success'],
];
const PR_VERIFY_STEPS: StepList = [
  ['Set up job', 'success'],
  ['Run actions/checkout@v7', 'success'],
  ['Record the tested tree for Deploy', 'success'],
  ['Require every verification job to pass on this tree', 'success'],
  ['Upload tested tree record for Deploy', 'success'],
  ['Complete job', 'success'],
];
type RunSteps = Record<'verify' | 'verify-core' | 'verify-large-text' | 'verify-ticker', StepList>;
const PR_RUN_STEPS: RunSteps = {
  verify: PR_VERIFY_STEPS,
  'verify-core': PR_CORE_STEPS,
  'verify-large-text': PR_LARGE_TEXT_STEPS,
  'verify-ticker': PR_TICKER_STEPS,
};

// That pull request's release: Hosting, with the unit, ticker, font, web build
// and bundle gates the release range selected, and no render gate.
const HOSTING_GATES: ReuseGates = {
  targets: 'hosting',
  ticker: true,
  font: true,
  render: false,
  unit: true,
  webBuild: true,
  bundle: true,
};

interface Scenario {
  commits: Record<string, { tree: { sha: string }; parents: Array<{ sha: string }> }>;
  runs: Record<string, unknown[]>;
  jobs: Record<number, unknown[]>;
  artifacts: Record<number, unknown[]>;
  failing?: string;
}

function run(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    head_sha: PR_HEAD,
    event: 'pull_request',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at: '2026-11-20T14:02:32Z',
    html_url: `https://github.com/owner/console/actions/runs/${id}`,
    ...overrides,
  };
}

function ciJob(id: number, name: string, steps: StepList, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    head_sha: PR_HEAD,
    status: 'completed',
    conclusion: 'success',
    steps: steps.map(([step, conclusion], index) => ({ name: step, number: index + 1, status: 'completed', conclusion })),
    ...overrides,
  };
}

/** The CI run's jobs, with each job's steps and any per-job overrides. */
function prJobs(steps: RunSteps = PR_RUN_STEPS, overrides: Partial<Record<keyof RunSteps, Record<string, unknown>>> = {}) {
  return [
    ...(Object.keys(steps) as Array<keyof RunSteps>).map((name, index) => ciJob(9001 + index, name, steps[name], overrides[name])),
    { id: 9008, name: 'exact-sha-browser-gates', status: 'completed', conclusion: 'skipped', steps: [] },
    { id: 9009, name: 'exact-sha-render-gate', status: 'completed', conclusion: 'skipped', steps: [] },
  ];
}

// The decision's clock, and an expiry a full day of retention away from it.
const NOW = Date.parse('2026-11-20T14:30:00Z');
const RETAINED_UNTIL = '2026-11-21T14:20:00Z';

/** `expiresAt: null` leaves out the expiry time. */
function artifact(name: string, expired = false, expiresAt: string | null = RETAINED_UNTIL) {
  return {
    id: name.length, name, expired, workflow_run: { id: CI_RUN, head_sha: PR_HEAD },
    ...(expiresAt === null ? {} : { expires_at: expiresAt }),
  };
}

function passingScenario(): Scenario {
  return {
    commits: {
      [MERGE]: { tree: { sha: TREE }, parents: [{ sha: MAIN_BEFORE }, { sha: PR_HEAD }] },
      [TEST_MERGE]: { tree: { sha: TREE }, parents: [{ sha: MAIN_BEFORE }, { sha: PR_HEAD }] },
    },
    runs: {
      [`ci.yml ${PR_HEAD}`]: [run(CI_RUN)],
      [`pr-body.yml ${PR_HEAD}`]: [run(PR_BODY_RUN)],
    },
    jobs: {
      [CI_RUN]: prJobs(),
      [PR_BODY_RUN]: [
        { id: 9101, name: 'closing-keywords', status: 'completed', conclusion: 'success', steps: [] },
        { id: 9102, name: 'deploy-targets', status: 'completed', conclusion: 'success', steps: [] },
      ],
    },
    artifacts: {
      [CI_RUN]: [artifact(`verified-tree-${TEST_MERGE}-${TREE}`), artifact('web-dist')],
    },
  };
}

function fakeGitHub(scenario: Scenario): ReuseGitHub {
  const fail = (call: string) => {
    if (scenario.failing && call.startsWith(scenario.failing)) throw new Error(`HTTP 502 for ${call}`);
  };
  return {
    getCommit(sha) {
      fail(`getCommit ${sha}`);
      const commit = scenario.commits[sha];
      if (!commit) throw new Error(`Not Found (HTTP 404): commit ${sha}`);
      return { sha, ...commit };
    },
    listWorkflowRuns(workflow, headSha) {
      fail(`listWorkflowRuns ${workflow}`);
      return scenario.runs[`${workflow} ${headSha}`] ?? [];
    },
    listJobs(runId) {
      fail(`listJobs ${runId}`);
      return scenario.jobs[runId] ?? [];
    },
    listArtifacts(runId) {
      fail(`listArtifacts ${runId}`);
      return scenario.artifacts[runId] ?? [];
    },
  };
}

function decide(edit: (scenario: Scenario) => void = () => {}, {
  gates = HOSTING_GATES,
  manual = false,
}: { gates?: ReuseGates; manual?: boolean } = {}) {
  const scenario = passingScenario();
  edit(scenario);
  return evaluateVerificationReuse({ github: fakeGitHub(scenario), mergeSha: MERGE, manual, gates, now: NOW });
}

/** Every job's steps, with each step of this name given this conclusion. */
function replaceStep(name: string, conclusion: string, steps: RunSteps = PR_RUN_STEPS): RunSteps {
  return Object.fromEntries(Object.entries(steps).map(([job, list]) =>
    [job, list.map(([step, current]) => [step, step === name ? conclusion : current])])) as RunSteps;
}

function withoutStep(name: string): RunSteps {
  return Object.fromEntries(Object.entries(PR_RUN_STEPS).map(([job, list]) =>
    [job, list.filter(([step]) => step !== name)])) as RunSteps;
}

describe('Deploy reuse of a passed pull request verification', () => {
  it('reuses the pull request CI run that verified the identical merge tree, and names it', () => {
    const decision = decide();
    expect(decision.reuse).toBe(true);
    expect(decision.runId).toBe(CI_RUN);
    expect(decision.reason).toContain(`https://github.com/owner/console/actions/runs/${CI_RUN}`);
    expect(decision.reason).toContain(TREE);
  });

  it('reuses a run whose roadmap and documentation checks were skipped, because Deploy runs those itself', () => {
    expect(decide().reuse).toBe(true);
  });

  it('never reuses for a manual deployment, even with a matching run', () => {
    const decision = decide(() => {}, { manual: true });
    expect(decision).toMatchObject({ reuse: false });
    expect(decision.reason).toMatch(/manual/i);
  });

  it('does not reuse when the deployed commit is not a two-parent merge commit', () => {
    const decision = decide((scenario) => {
      scenario.commits[MERGE] = { tree: { sha: TREE }, parents: [{ sha: MAIN_BEFORE }] };
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toMatch(/merge commit/i);
  });

  it('does not reuse when the pull request head has no CI run', () => {
    const decision = decide((scenario) => { scenario.runs[`ci.yml ${PR_HEAD}`] = []; });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toMatch(/no pull request CI run/i);
  });

  it('ignores CI runs that were not pull request runs for that head', () => {
    const decision = decide((scenario) => {
      scenario.runs[`ci.yml ${PR_HEAD}`] = [run(CI_RUN, { event: 'workflow_dispatch' }), run(CI_RUN + 1, { head_sha: MAIN_BEFORE })];
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toMatch(/no pull request CI run/i);
  });

  it('does not reuse an older pass when the newest CI run for the head failed or is still running', () => {
    for (const newest of [run(CI_RUN + 5, { conclusion: 'failure', created_at: '2026-11-20T15:00:00Z' }),
      run(CI_RUN + 5, { status: 'in_progress', conclusion: null, created_at: '2026-11-20T15:00:00Z' })]) {
      const decision = decide((scenario) => { scenario.runs[`ci.yml ${PR_HEAD}`] = [run(CI_RUN), newest]; });
      expect(decision.reuse).toBe(false);
      expect(decision.reason).toContain(String(CI_RUN + 5));
    }
  });

  it('does not reuse when the verify job did not pass', () => {
    const decision = decide((scenario) => {
      scenario.jobs[CI_RUN] = prJobs(PR_RUN_STEPS, { verify: { conclusion: 'failure' } });
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toMatch(/verify/);
  });

  it('does not reuse unless each verification job passed exactly once (#530)', () => {
    expect([...VERIFICATION_JOBS].sort()).toEqual(['verify-core', 'verify-large-text', 'verify-ticker']);
    for (const job of VERIFICATION_JOBS) {
      const cases: Array<[string, (scenario: Scenario) => void]> = [
        ['failed', (scenario) => { scenario.jobs[CI_RUN] = prJobs(PR_RUN_STEPS, { [job]: { conclusion: 'failure' } }); }],
        ['cancelled', (scenario) => { scenario.jobs[CI_RUN] = prJobs(PR_RUN_STEPS, { [job]: { conclusion: 'cancelled' } }); }],
        ['skipped', (scenario) => { scenario.jobs[CI_RUN] = prJobs(PR_RUN_STEPS, { [job]: { conclusion: 'skipped' } }); }],
        ['still running', (scenario) => { scenario.jobs[CI_RUN] = prJobs(PR_RUN_STEPS, { [job]: { status: 'in_progress', conclusion: null } }); }],
        ['missing', (scenario) => { scenario.jobs[CI_RUN] = prJobs().filter((candidate) => candidate.name !== job); }],
        ['reported twice', (scenario) => { scenario.jobs[CI_RUN] = [...prJobs(), ciJob(9010, job, PR_RUN_STEPS[job as keyof RunSteps])]; }],
      ];
      for (const [label, edit] of cases) {
        const decision = decide(edit);
        expect(decision.reuse, `${job} ${label}`).toBe(false);
        expect(decision.reason, `${job} ${label}`).toContain(job);
      }
    }
  });

  it('reads each gate from the job that runs it, so a run of the single-job workflow is not reused (#530)', () => {
    expect(verificationJobFor('Console large-text rendered check')).toBe('verify-large-text');
    expect(verificationJobFor('Browser ticker smoke')).toBe('verify-ticker');
    expect(verificationJobFor('Unit tests')).toBe('verify-core');
    // A gate reported only by another job does not count.
    const moved = decide((scenario) => {
      const steps = replaceStep('Console large-text rendered check', 'skipped');
      steps['verify-core'] = [...steps['verify-core'], ['Console large-text rendered check', 'success']];
      scenario.jobs[CI_RUN] = prJobs(steps);
    });
    expect(moved.reuse).toBe(false);
    expect(moved.reason).toContain('Console large-text rendered check');
    // 0.6.3's single verify job, with every step it ran and the record it uploaded.
    const single = decide((scenario) => {
      scenario.jobs[CI_RUN] = [ciJob(9001, 'verify', [...PR_CORE_STEPS, ...PR_LARGE_TEXT_STEPS.slice(-3, -2),
        ...PR_TICKER_STEPS.slice(-3, -2), ['Upload tested tree record for Deploy', 'success']])];
    });
    expect(single.reuse).toBe(false);
    expect(single.reason).toContain('verify-core');
  });

  it('does not reuse when a gate the exact-commit run needs was skipped in the pull request run', () => {
    for (const [step, gates] of [
      ['Browser ticker smoke', HOSTING_GATES],
      ['Computed-style typography gate', HOSTING_GATES],
      ['Site access browser gate', HOSTING_GATES],
      ['Console large-text rendered check', HOSTING_GATES],
      ['Console notices rendered check', HOSTING_GATES],
      ['Unit tests', HOSTING_GATES],
      ['Lint', HOSTING_GATES],
      ['Lint scripts', HOSTING_GATES],
      ['Render-performance baselines', { ...HOSTING_GATES, render: true }],
      ['Functions tests', { ...HOSTING_GATES, targets: 'hosting,functions' }],
      ['PC10.1 native emulator proofs', { ...HOSTING_GATES, targets: 'hosting,functions' }],
      ['Firestore security-rule tests', { ...HOSTING_GATES, targets: 'hosting,firestore' }],
    ] as Array<[string, ReuseGates]>) {
      const decision = decide((scenario) => {
        scenario.jobs[CI_RUN] = prJobs(replaceStep(step, 'skipped'));
        scenario.artifacts[CI_RUN]!.push(artifact('functions-lib'));
      }, { gates });
      expect(decision.reuse, step).toBe(false);
      expect(decision.reason, step).toContain(step);
    }
  });

  it('does not reuse a run of the workflow from before the Lint scripts gate, which never reported it', () => {
    for (const gates of [HOSTING_GATES, { ...HOSTING_GATES, targets: '' }]) {
      const decision = decide((scenario) => {
        scenario.jobs[CI_RUN] = prJobs(withoutStep('Lint scripts'));
      }, { gates });
      expect(decision.reuse).toBe(false);
      expect(decision.reason).toContain('Lint scripts');
    }
  });

  it('still reuses when a skipped gate is one the release does not need', () => {
    const decision = decide((scenario) => {
      scenario.jobs[CI_RUN] = prJobs(replaceStep('Browser ticker smoke', 'skipped'));
    }, { gates: { ...HOSTING_GATES, ticker: false } });
    expect(decision.reuse).toBe(true);
  });

  it('does not reuse when the run has no tested-tree record, or only an expired one', () => {
    for (const records of [[], [artifact(`verified-tree-${TEST_MERGE}-${TREE}`, true)]]) {
      const decision = decide((scenario) => { scenario.artifacts[CI_RUN] = [...records, artifact('web-dist')]; });
      expect(decision.reuse).toBe(false);
      expect(decision.reason).toMatch(/tested-tree record/i);
    }
  });

  it('does not reuse when the run carries two different tested-tree records', () => {
    const decision = decide((scenario) => {
      scenario.artifacts[CI_RUN]!.push(artifact(`verified-tree-${TEST_MERGE}-${OTHER_TREE}`));
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toMatch(/tested-tree record/i);
  });

  it('does not reuse a run whose only tested-tree record names another tree', () => {
    const decision = decide((scenario) => {
      scenario.artifacts[CI_RUN] = [artifact(`verified-tree-${TEST_MERGE}-${OTHER_TREE}`), artifact('web-dist')];
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toContain(OTHER_TREE);
  });

  it('does not reuse when main moved after the pull request run, so the merged tree differs', () => {
    const decision = decide((scenario) => {
      scenario.commits[MERGE] = { tree: { sha: OTHER_TREE }, parents: [{ sha: MAIN_BEFORE }, { sha: PR_HEAD }] };
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toContain(OTHER_TREE);
  });

  it('does not reuse when GitHub reports a different tree for the recorded commit', () => {
    const decision = decide((scenario) => {
      scenario.commits[TEST_MERGE] = { tree: { sha: OTHER_TREE }, parents: [{ sha: MAIN_BEFORE }, { sha: PR_HEAD }] };
    });
    expect(decision.reuse).toBe(false);
  });

  it('does not reuse when the recorded commit is not a merge of the pull request head', () => {
    const decision = decide((scenario) => {
      scenario.commits[TEST_MERGE] = { tree: { sha: TREE }, parents: [{ sha: MAIN_BEFORE }, { sha: '5'.repeat(40) }] };
    });
    expect(decision.reuse).toBe(false);
    expect(decision.reason).toContain(PR_HEAD);
  });

  it('does not reuse when a build artifact the deployment needs is missing or expired', () => {
    const hosting = decide((scenario) => {
      scenario.artifacts[CI_RUN] = [artifact(`verified-tree-${TEST_MERGE}-${TREE}`), artifact('web-dist', true)];
    });
    expect(hosting.reuse).toBe(false);
    expect(hosting.reason).toContain('web-dist');

    const functions = decide((scenario) => {
      let steps = PR_RUN_STEPS;
      for (const name of ['Functions tests', 'Build functions', 'PC10.1 native emulator proofs',
        'Verify Functions runtime artifact', 'Upload Functions build artifact']) steps = replaceStep(name, 'success', steps);
      scenario.jobs[CI_RUN] = prJobs(steps);
    }, { gates: { ...HOSTING_GATES, targets: 'hosting,functions' } });
    expect(functions.reuse).toBe(false);
    expect(functions.reason).toContain('functions-lib');
  });

  it('does not reuse an artifact that could expire before Deploy downloads it', () => {
    const soon = '2026-11-20T15:20:00Z';
    for (const [label, artifacts, named] of [
      ['web-dist expires within the hour', [artifact(`verified-tree-${TEST_MERGE}-${TREE}`), artifact('web-dist', false, soon)], 'web-dist'],
      ['the tested-tree record expires within the hour', [artifact(`verified-tree-${TEST_MERGE}-${TREE}`, false, soon), artifact('web-dist')], 'tested-tree record'],
      ['web-dist has no expiry time', [artifact(`verified-tree-${TEST_MERGE}-${TREE}`), artifact('web-dist', false, null)], 'web-dist'],
    ] as const) {
      const decision = decide((scenario) => { scenario.artifacts[CI_RUN] = [...artifacts]; });
      expect(decision.reuse, label).toBe(false);
      expect(decision.reason, label).toContain(named);
    }
    const lastHour = decide((scenario) => {
      scenario.artifacts[CI_RUN] = [artifact(`verified-tree-${TEST_MERGE}-${TREE}`), artifact('web-dist', false, '2026-11-20T15:30:00Z')];
    });
    expect(lastHour.reuse).toBe(true);
  });

  it('does not reuse unless the newest pull request body run passed closing-keywords and deploy-targets', () => {
    const cases: Array<[string, (scenario: Scenario) => void]> = [
      ['closing-keywords', (scenario) => { scenario.runs[`pr-body.yml ${PR_HEAD}`] = []; }],
      ['closing-keywords', (scenario) => {
        scenario.jobs[PR_BODY_RUN] = [
          { id: 9101, name: 'closing-keywords', status: 'completed', conclusion: 'failure', steps: [] },
          { id: 9102, name: 'deploy-targets', status: 'completed', conclusion: 'success', steps: [] },
        ];
      }],
      ['deploy-targets', (scenario) => {
        scenario.jobs[PR_BODY_RUN] = [{ id: 9101, name: 'closing-keywords', status: 'completed', conclusion: 'success', steps: [] }];
      }],
      [String(PR_BODY_RUN + 1), (scenario) => {
        scenario.runs[`pr-body.yml ${PR_HEAD}`] = [run(PR_BODY_RUN),
          run(PR_BODY_RUN + 1, { conclusion: 'failure', created_at: '2026-11-20T15:00:00Z' })];
      }],
    ];
    for (const [named, edit] of cases) {
      const decision = decide(edit);
      expect(decision.reuse, named).toBe(false);
      expect(decision.reason, named).toContain(named);
    }
  });

  it('fails closed on any GitHub API error', () => {
    for (const failing of ['getCommit', 'listWorkflowRuns ci.yml', 'listJobs', 'listArtifacts', 'listWorkflowRuns pr-body.yml']) {
      const decision = decide((scenario) => { scenario.failing = failing; });
      expect(decision.reuse, failing).toBe(false);
      expect(decision.reason, failing).toContain('HTTP 502');
    }
  });

  it('fails closed on a gate value that is not a boolean', () => {
    const decision = decide(() => {}, { gates: { ...HOSTING_GATES, ticker: 'yes' as unknown as boolean } });
    expect(decision.reuse).toBe(false);
  });
});

describe('the gates an exact-commit verification needs', () => {
  it('needs the web build, font and every typography gate for any Hosting release', () => {
    const { steps, artifacts } = exactCommitRequirements({ targets: 'hosting', ticker: false, font: false, render: false, unit: false, webBuild: false, bundle: false });
    expect(steps).toEqual(expect.arrayContaining([
      'Build web',
      'Check built site-access gate',
      'Upload web build artifact',
      'Console font consistency',
      'Computed-style typography gate',
      'Production-built cycle briefing typography',
      'Site access browser gate',
      'Console large-text rendered check',
      'Console notices rendered check',
    ]));
    expect(steps).not.toContain('Unit tests');
    expect(artifacts).toEqual(['web-dist']);
  });

  it('needs the Functions and Firestore gates and artifact for those surfaces', () => {
    const { steps, artifacts } = exactCommitRequirements({ targets: 'hosting,firestore,functions', ticker: false, font: false, render: false, unit: false, webBuild: false, bundle: false });
    expect(steps).toEqual(expect.arrayContaining([
      'Functions tests',
      'Build functions',
      'Verify Functions runtime artifact',
      'Upload Functions build artifact',
      'Firestore security-rule tests',
    ]));
    expect(artifacts).toEqual(['web-dist', 'functions-lib']);
  });

  it('maps the sharded ticker and render gates to the unsharded pull request steps', () => {
    const { steps } = exactCommitRequirements({ targets: '', ticker: true, font: false, render: true, unit: true, webBuild: false, bundle: true });
    expect(steps).toEqual(expect.arrayContaining([
      'Browser ticker smoke',
      'Render-performance baselines',
      'Unit tests',
      'Fleetwide Red Alert selector browser smoke',
      'PT2A Base consumer browser checks',
      'Check web bundle size',
    ]));
    expect(steps).not.toContain('Computed-style typography gate');
  });
});

describe('Deploy outputs for the reuse decision', () => {
  it('writes one line each, so a reason cannot inject another output', () => {
    expect(formatReuseOutputs({ reuse: false, reason: 'line one\nreuse=true' })).toBe(
      'reuse=false\nrun_id=\nreason=line one reuse=true\n',
    );
    expect(formatReuseOutputs({ reuse: true, runId: CI_RUN, reason: 'Reusing.' })).toBe(
      `reuse=true\nrun_id=${CI_RUN}\nreason=Reusing.\n`,
    );
  });
});
