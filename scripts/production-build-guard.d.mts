import type { Plugin } from 'vite';
export interface ProductionBuildInput { command: string; env: Record<string, string | undefined> }
export function productionBuildRefusal(input: ProductionBuildInput): string | null;
export interface BuildTarget { projectId: string; useEmulators: boolean; castingEnabled: boolean }
export const BUILD_TARGET_FILE: 'build-target.json';
export function buildTarget(env: Record<string, string | undefined>): BuildTarget;
export function productionBuildGuardPlugin(): Plugin;
