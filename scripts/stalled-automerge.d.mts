/** The one read the coordination status makes of GitHub. */
export interface AutomergeStatusGitHub {
  /** The GraphQL `data` of the stalled-automerge status query. */
  readOpenAutomergePullRequests(): Promise<unknown>;
  /** `owner/name`, used to spell the unblock commands. */
  readonly repository?: string;
}

export const STALLED_AUTOMERGE_HEADING: string;
export const STALLED_AUTOMERGE_QUERY: string;

export interface StalledAutomergePullRequest {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly problems: readonly string[];
  readonly actions: readonly string[];
}

export function findStalledAutomergePullRequests(data: unknown, repository?: string): StalledAutomergePullRequest[];
export function formatStalledAutomergeSection(input: { readonly github: AutomergeStatusGitHub }): Promise<string>;
export function repositoryFromOriginUrl(originUrl: string): string;
export function githubGraphqlCli(options?: { readonly cwd?: string }): AutomergeStatusGitHub;
