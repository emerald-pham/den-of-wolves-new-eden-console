import type { Plugin } from 'vite';
export interface ProductionBuildInput {
  command: string; env: Record<string, string | undefined>; root: string; outDir: string; write?: boolean | null;
}
export function productionBuildRefusal(input: ProductionBuildInput): string | null;
export function productionBuildGuardPlugin(): Plugin;
