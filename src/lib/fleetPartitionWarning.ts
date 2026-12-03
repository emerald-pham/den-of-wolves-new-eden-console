import type { GameSession } from '@/types/game';

/**
 * The fleet groups whose ships in play sit in more than one system, read from the
 * facilitator's projection (#655). It mirrors the server's cycle hold (#646): a
 * destroyed ship or one whose fleet actions have closed does not count. The
 * server hold stays the authority; this only warns before Advance.
 */
export function unconfirmedFleetPartitionGroupIds(
  session: Pick<GameSession, 'shipFleetGroupIds' | 'shipGalacticCoordinates' | 'activeVesselIds' |
    'shipDamage' | 'shipActionClosures'> | null | undefined,
): readonly string[] {
  const groups = session?.shipFleetGroupIds;
  const coordinates = session?.shipGalacticCoordinates;
  if (!groups || !coordinates) return [];
  const systemsByGroup = new Map<string, Set<string | undefined>>();
  for (const [shipId, groupId] of Object.entries(groups)) {
    if (session.activeVesselIds && !session.activeVesselIds.includes(shipId)) continue;
    if (session.shipDamage?.[shipId]?.destroyed === true || session.shipActionClosures?.[shipId]) continue;
    const systems = systemsByGroup.get(groupId) ?? new Set<string | undefined>();
    systems.add(coordinates[shipId]);
    systemsByGroup.set(groupId, systems);
  }
  return [...systemsByGroup].filter(([, systems]) => systems.size > 1).map(([groupId]) => groupId).sort();
}
