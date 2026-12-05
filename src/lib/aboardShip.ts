import { findShip, type Ship } from '@/data/ships';
import { useSessionStore } from '@/store/useSessionStore';
import type { Player, PlayerDiscoveryProjection } from '@/types/game';

/** The ship a member is aboard when it is not their console's own ship, with what they know of it. */
export interface VisitedShip {
  readonly ship: Ship;
  readonly coordinate: string | undefined;
}

/**
 * #645 SP-O2: a taxi passenger's own ship is in another part of the fleet. The server names the ship
 * they are aboard (their berth) in their own discovery projection, so their console shows that ship
 * where it describes where they are. It is only that ship when the projection is for the member's own
 * part, names a ship of that part, and that part does not hold the console's own ship.
 */
export function visitedShipAboard(
  me: Pick<Player, 'role' | 'fleetGroupId'> | null | undefined,
  discovery: PlayerDiscoveryProjection | undefined,
  consoleShipId: string | undefined,
): VisitedShip | undefined {
  if (me?.role !== 'player' || !me.fleetGroupId || !consoleShipId || discovery?.groupId !== me.fleetGroupId ||
      !discovery.shipId || discovery.shipId === consoleShipId ||
      discovery.fleetGroupVesselIds?.includes(discovery.shipId) !== true ||
      discovery.fleetGroupVesselIds.includes(consoleShipId)) return undefined;
  const ship = findShip(discovery.shipId);
  return ship ? { ship, coordinate: discovery.currentCoordinate } : undefined;
}

export function useVisitedShipAboard(consoleShipId: string | undefined): VisitedShip | undefined {
  const me = useSessionStore((state) => state.me);
  const discovery = useSessionStore((state) => state.session?.playerDiscovery);
  return visitedShipAboard(me, discovery, consoleShipId);
}
