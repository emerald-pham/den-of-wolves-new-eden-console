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

/**
 * #645 review N1: where a reading of the console's own ship stands while its reader is aboard a ship of
 * another part, and what brings it back. The member session holds none of that ship's state, so a card says
 * this in place of a printed default that would read as current.
 */
export function awayFromConsoleShip(visited: VisitedShip, consoleShipName: string): string {
  return `aboard the ${visited.ship.name} // shown again when the ${consoleShipName} is in your part of the fleet`;
}

/** Where the console ship's readings stand for a taxi passenger (`awayFromConsoleShip`), or undefined for its crew. */
export function useAwayFromConsoleShip(consoleShipId: string | undefined, consoleShipName: string): string | undefined {
  const visited = useVisitedShipAboard(consoleShipId);
  return visited ? awayFromConsoleShip(visited, consoleShipName) : undefined;
}

/** A system card's condition: the console ship's own, or unavailable while its reader is aboard another part's ship. */
export function systemCondition(visited: VisitedShip | undefined, consoleShipName: string, damaged: boolean): string {
  if (visited) return `Unavailable ${awayFromConsoleShip(visited, consoleShipName)}`;
  return damaged ? 'Damaged' : 'Operational';
}
