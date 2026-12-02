import type { RiskGateProfile } from './risk-gates.mjs';

export const ALL_DEPLOYMENT_TARGETS: readonly ['hosting', 'firestore', 'functions'];

export type DeploymentTarget = (typeof ALL_DEPLOYMENT_TARGETS)[number];

export interface DeploymentTargetClassification {
  readonly targets: readonly DeploymentTarget[];
  readonly deployOnly?: string;
  readonly deleteFunctions?: readonly string[];
  readonly unknownFiles: readonly string[];
  readonly ignoredFiles: readonly string[];
  readonly riskGates: RiskGateProfile;
}

export interface DeploymentRangeClassification extends DeploymentTargetClassification {
  readonly currentTip: boolean;
  readonly staleRun: boolean;
  readonly baselineAncestry: boolean;
  readonly verificationBaselineAncestry: boolean;
  readonly deployOnly?: string;
  readonly deleteFunctions?: readonly string[];
}

export function classifyChangedFiles(
  files: readonly string[],
  options?: {
    readonly manual?: boolean;
    readonly versionMetadataOnly?: boolean;
    /** Both revisions of package.json when it changed; only the exact tracker command aliases deploy nothing. */
    readonly packageJsonChange?: { readonly beforePackage: unknown; readonly afterPackage: unknown };
    /** Both revisions of firebase.json when it changed; its changed top-level sections choose the targets. */
    readonly firebaseJsonChange?: { readonly beforeFirebase: unknown; readonly afterFirebase: unknown };
  },
): DeploymentTargetClassification;

export function classifyDeploymentRange(options: {
  readonly before?: string;
  readonly verificationBefore?: string;
  readonly after?: string;
  readonly currentMainTip?: string;
  readonly manual?: boolean;
  readonly changedFiles?: readonly string[];
  readonly verificationChangedFiles?: readonly string[];
  readonly versionMetadataOnly?: boolean;
  readonly verificationVersionMetadataOnly?: boolean;
  readonly cwd?: string;
  readonly isAncestor?: (before: string, after: string) => boolean;
  /** Source of a file at a revision for the Functions reach analysis; git by default. */
  readonly sourceAtRevision?: (revision: string, filePath: string) => string | null | undefined;
  /** Receives each selected Function with one reason it was selected. */
  readonly explain?: (functionName: string, reason: string) => void;
}): DeploymentRangeClassification;

export function deploymentPlan(options: Parameters<typeof deploymentSelector>[0]): {
  readonly deployOnly: string;
  /** Functions the range removed from the entrypoint; Deploy deletes them by name. */
  readonly deleteFunctions: readonly string[];
};

export function deploymentSelector(options: {
  readonly before?: string;
  readonly after?: string;
  readonly files?: readonly string[];
  readonly targets?: readonly string[];
  readonly cwd?: string;
  readonly manual?: boolean;
  /** Source of a file at a revision; null, undefined or '' when it is absent. */
  readonly sourceAtRevision?: (revision: string, filePath: string) => string | null | undefined;
  readonly isAncestor?: (ancestor: string, descendant: string) => boolean;
  readonly filesSinceBaseline?: readonly string[];
  /** Both revisions of firebase.json when it changed; when absent the selector reads them itself. */
  readonly firebaseJsonChange?: { readonly beforeFirebase: unknown; readonly afterFirebase: unknown };
  /** Receives each selected Function with one reason it was selected. */
  readonly explain?: (functionName: string, reason: string) => void;
}): string;

/** Every Function the entrypoint exports at a revision, sorted. */
export function exportedFunctionNamesAt(revision: string, options?: {
  readonly cwd?: string;
  readonly sourceAtRevision?: (revision: string, filePath: string) => string | null | undefined;
}): string[];

export function formatGitHubOutputs(result: DeploymentTargetClassification): string;
