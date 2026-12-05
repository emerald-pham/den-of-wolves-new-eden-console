import type { WolfAttackMemberResult } from '@/types/game';

/**
 * The records the server commits with the resolution itself, all stamped with its commit time
 * (functions/src/index.ts, Wolf attack resolution). Aftermath lines come later; lapse lines may not.
 */
const RESOLUTION_SOURCES: ReadonlySet<string> = new Set(['wolf-boarding', 'wolf-attack-damage', 'gorgoneion-force-field']);

/** When the resolution committed, from the view's own resolution records; none means no time is shown. */
export function wolfAttackResolutionTime(results: readonly WolfAttackMemberResult[]): string | null {
  const times = results.filter(({ sourceId }) => RESOLUTION_SOURCES.has(sourceId)).map(({ serverTime }) => serverTime)
    .filter((time) => Number.isFinite(Date.parse(time)));
  return times.length ? times.reduce((latest, time) => Date.parse(time) > Date.parse(latest) ? time : latest) : null;
}
