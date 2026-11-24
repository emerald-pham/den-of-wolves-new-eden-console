import type { AutomergeStatusGitHub } from './emulator-resource-registry.mjs';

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
