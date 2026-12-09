export interface LaneEvidenceSection { name: string; status: 'PASS' | 'FAIL' | 'SKIPPED'; lines: string[] }
export interface LaneEvidence { ok: boolean; sections: LaneEvidenceSection[]; text: string }
export function isTestPath(path: string): boolean;
export function words(text: string): string[];
export function resolveLibrary(options: { root: string; library?: string; env?: Record<string, string | undefined> }):
  Promise<{ path: string; from: string } | null>;
export function laneEvidence(options: { root: string; base: string; library?: string; env?: Record<string, string | undefined> }):
  Promise<LaneEvidence>;
