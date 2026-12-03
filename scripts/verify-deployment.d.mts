export const PUBLIC_FUNCTIONS: readonly [
  'triggerDradisContact',
  'startSinglePlayerDemo',
  'repairConsolesFromBlacksmith',
];
export const PUBLIC_INVOKER_ROLES: readonly ['roles/run.invoker'];

export interface DeploymentVerificationResult {
  readonly hosting: boolean;
  readonly firestore: boolean;
  readonly functions: boolean;
}

export interface DeploymentFetchResponse {
  readonly ok: boolean;
  readonly status?: number;
  readonly headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

export interface DeploymentVerificationOptions {
  readonly targets: string | readonly string[];
  readonly projectId: string;
  readonly expectedVersion: string;
  readonly hostingUrl?: string;
  readonly region?: string;
  readonly functionNames?: string;
  /** Every Function source exports; each must appear in the production listing. */
  readonly exportedFunctionNames?: readonly string[];
  readonly previousFunctionRevisions?: Readonly<Record<string, string>>;
  /** When set with a Hosting target, proves the site gate and noindex headers. */
  readonly expectedSitePasswordHash?: string;
  readonly fetchImpl?: (
    input: string,
    init: { readonly cache: 'no-store' },
  ) => Promise<DeploymentFetchResponse>;
  readonly runCommand?: (command: string, args: readonly string[]) => Promise<string>;
}

export function verifyDeployment(
  options: DeploymentVerificationOptions,
): Promise<DeploymentVerificationResult>;

export const SITE_ACCESS_SOURCE: 'src/lib/siteAccess.ts';

export const SITE_ACCESS_CHUNK: 'siteAccess';

export interface HostingConfiguration {
  readonly cleanUrls?: boolean;
  readonly headers?: ReadonlyArray<{ readonly source: string; readonly headers?: ReadonlyArray<{ readonly key: string; readonly value: string }> }>;
  readonly rewrites?: ReadonlyArray<{ readonly source: string; readonly destination: string }>;
}

export function builtSiteFetch(options: {
  readonly distDirectory: string;
  readonly hosting: HostingConfiguration;
}): (input: string) => Promise<DeploymentFetchResponse>;

export function verifyBuiltSiteGate(options: {
  readonly distDirectory: string;
  readonly expectedSitePasswordHash: string;
  readonly firebaseConfigPath?: string | URL;
}): Promise<void>;

export function readSitePasswordHash(source: string): string;

export function captureFunctionRevisions(options: {
  readonly functionNames: string;
  readonly projectId: string;
  readonly region?: string;
  readonly runCommand?: (command: string, args: readonly string[]) => Promise<string>;
}): Promise<Record<string, string>>;
