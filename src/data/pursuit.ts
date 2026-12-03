import type { OrganiserSiteProjection, PursuitSiteRule } from '@/types/game';

export const MAX_PURSUIT = 10;

export type PursuitStatus = 'tracked' | 'critical' | 'surrounded';

/** Accept only a server-authored value that fits the printed pursuit track. */
export function authoritativePursuitValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= 0 && value <= MAX_PURSUIT
    ? value
    : undefined;
}

/** Read the printed shortest-route depth from the shared galactic map. */
export function pursuitDistanceForCoordinate(_coordinate: string, entitledDistance = 0): number {
  return Number.isFinite(entitledDistance) && entitledDistance >= 0 ? entitledDistance : 0;
}

export function pursuitStatusForScore(score: number): PursuitStatus {
  if (score >= MAX_PURSUIT) return 'surrounded';
  if (score >= 8) return 'critical';
  return 'tracked';
}

/**
 * #655: the facilitator's per-ship tracker reads the printed rule from the
 * organiser chart, as the server does for each player's own projection: code I
 * holds pursuit while every ship of the group is there; a jump into code G does
 * not reduce it.
 */
export function pursuitSiteRuleForShip(shipId: string, view: {
  readonly organiserSites?: Readonly<Record<string, OrganiserSiteProjection>> | undefined;
  readonly shipFleetGroupIds?: Readonly<Record<string, string>> | undefined;
  readonly shipGalacticCoordinates?: Readonly<Record<string, string>> | undefined;
}): PursuitSiteRule | undefined {
  const { organiserSites, shipFleetGroupIds, shipGalacticCoordinates } = view;
  const groupId = shipFleetGroupIds?.[shipId];
  if (!organiserSites || !shipFleetGroupIds || groupId === undefined) return undefined;
  const codeAt = (id: string) => organiserSites[shipGalacticCoordinates?.[id] ?? '']?.code;
  const group = Object.entries(shipFleetGroupIds).flatMap(([id, group]) => group === groupId ? [id] : []);
  if (group.every((id) => codeAt(id) === 'I')) return 'holds';
  return codeAt(shipId) === 'G' ? 'no-reduction' : undefined;
}
