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

export function readSitePasswordHash(source: string): string;

export function captureFunctionRevisions(options: {
  readonly functionNames: string;
  readonly projectId: string;
  readonly region?: string;
  readonly runCommand?: (command: string, args: readonly string[]) => Promise<string>;
}): Promise<Record<string, string>>;
