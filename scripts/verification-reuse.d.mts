export const CI_WORKFLOW: string;
export const PR_BODY_WORKFLOW: string;
export const TESTED_TREE_ARTIFACT_PREFIX: string;
export const ARTIFACT_RETENTION_MARGIN_MS: number;
export const STEPS_DEPLOY_RERUNS_ON_REUSE: readonly string[];
/** The pull request CI jobs the required verify job needs (#530). */
export const VERIFICATION_JOBS: readonly string[];

/** The pull request CI job that runs a gate step. */
export function verificationJobFor(step: string): string;

export interface ReuseGates {
  readonly targets: string;
  readonly ticker: boolean;
  readonly font: boolean;
  readonly render: boolean;
  readonly unit: boolean;
  readonly webBuild: boolean;
  readonly bundle: boolean;
}

/** The GitHub REST reads the decision makes; each returns the API's JSON shape. */
export interface ReuseGitHub {
  getCommit(sha: string): unknown;
  listWorkflowRuns(workflow: string, headSha: string): readonly unknown[];
  listJobs(runId: number): readonly unknown[];
  listArtifacts(runId: number): readonly unknown[];
}

export interface ReuseDecision {
  readonly reuse: boolean;
  readonly reason: string;
  readonly runId?: number;
}

export function exactCommitRequirements(gates: ReuseGates): { steps: string[]; artifacts: string[] };

export function evaluateVerificationReuse(input: {
  readonly github: ReuseGitHub;
  readonly mergeSha: string;
  readonly manual: boolean;
  readonly gates: ReuseGates;
  /** The decision's clock in epoch milliseconds; defaults to now. */
  readonly now?: number;
}): ReuseDecision;

export function formatReuseOutputs(decision: ReuseDecision): string;

export function githubCli(repository: string): ReuseGitHub;
