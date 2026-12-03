import type { ConfiguredEmulatorSlot, PrunedEmulatorRow, SkippedEmulatorSlot } from './emulator-resource-registry.mjs';

export function configureEmulatorSlot(options?: {
  readonly slot?: number | undefined;
  readonly repositoryDirectory?: string;
  readonly coordinationPath?: string;
  readonly portCheck?: (port: number) => Promise<boolean>;
  readonly write?: (path: string, content: string) => Promise<void>;
}): Promise<{
  readonly configuration: ConfiguredEmulatorSlot;
  readonly localFirebaseConfigPath: string;
  readonly localEnvironmentPath: string;
  readonly coordinationPath: string;
  readonly skipped: readonly SkippedEmulatorSlot[];
  readonly pruned: readonly PrunedEmulatorRow[];
}>;

export function releaseEmulatorRow(options?: {
  readonly repositoryDirectory?: string;
  readonly worktree?: string;
  readonly coordinationPath?: string;
}): Promise<readonly PrunedEmulatorRow[]>;
