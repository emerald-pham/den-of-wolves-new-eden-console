import type { EmergencyJumpDestination, GameSession } from '@/types/game';

export interface EmergencyJumpConsoleDestinations {
  readonly destinations: readonly EmergencyJumpDestination[];
  /** The crew member's own list, which applies the Level 5 Planet only to systems the ship knows. */
  readonly fromCrewChart: boolean;
}

/**
 * #665: the emergency destinations a ship's Jump Drive shows. A crew member reads their own ship's
 * list. The facilitator reads the labelled-chart list only for a ship whose part the open window
 * names (review 9 N6): the server refuses an emergency jump for any other ship.
 */
export function emergencyJumpConsoleDestinations(
  session: GameSession | null | undefined,
  shipId: string,
): EmergencyJumpConsoleDestinations | undefined {
  if (!session) return undefined;
  if (session.playerDiscovery?.shipId === shipId) {
    const own = session.playerDiscovery.emergencyJumpDestinations;
    return own ? { destinations: own, fromCrewChart: true } : undefined;
  }
  const groupId = session.shipFleetGroupIds?.[shipId];
  const destinations = session.pursuitEmergencyDestinations?.[shipId];
  if (!destinations || !groupId || !session.pursuitEmergencyWindowAuthority?.groupIds.includes(groupId)) return undefined;
  return { destinations, fromCrewChart: false };
}
