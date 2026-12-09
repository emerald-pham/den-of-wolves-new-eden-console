import { findShip, type Ship } from '@/data/ships';
import { useSessionStore } from '@/store/useSessionStore';
import type { Player, PlayerDiscoveryProjection } from '@/types/game';
import { awayFromBerth, consoleShipElsewhere, useAwayFromConsoleShip, type MemberHeaderPart } from '@/lib/passengerBerth';

/**
 * A reader of a console whose ship is in another part of the fleet: the ship they are aboard, with what they know
 * of it, or no ship for a reader aboard no ship of their own (#645 0.6.1), who knows no position.
 */
export interface VisitedShip {
  readonly ship: Ship | undefined;
  readonly coordinate: string | undefined;
}

/** #645 SP-O2: the ship a taxi passenger is aboard (`visitedBerthId`), or none (`consoleShipElsewhere`). */
export function visitedShipAboard(
  me: Pick<Player, 'role' | 'fleetGroupId'> | null | undefined,
  discovery: PlayerDiscoveryProjection | undefined,
  consoleShipId: string | undefined,
  header?: MemberHeaderPart | null,
): VisitedShip | undefined {
  const elsewhere = consoleShipElsewhere(me, discovery, consoleShipId, header);
  if (!elsewhere) return undefined;
  const ship = findShip(elsewhere.berthId);
  return ship ? { ship, coordinate: discovery?.currentCoordinate } : { ship: undefined, coordinate: undefined };
}

export function useVisitedShipAboard(consoleShipId: string | undefined): VisitedShip | undefined {
  const me = useSessionStore((state) => state.me);
  const session = useSessionStore((state) => state.session);
  return visitedShipAboard(me, session?.playerDiscovery, consoleShipId, session);
}

/**
 * #645 review N1: where a reading of the console's own ship stands while its reader is aboard a ship of
 * another part, and what brings it back. The member session holds none of that ship's state, so a card says
 * this in place of a printed default that would read as current.
 */
export function awayFromConsoleShip(visited: VisitedShip, consoleShipName: string): string {
  return awayFromBerth(visited.ship?.name, consoleShipName);
}

/** Where the console ship's readings stand for a taxi passenger, or undefined for its crew (`passengerBerth`). */
export { useAwayFromConsoleShip };

/** A system card's condition: the console ship's own, or unavailable while its reader is aboard another part's ship. */
export function systemCondition(visited: VisitedShip | undefined, consoleShipName: string, damaged: boolean): string {
  if (visited) return `Unavailable ${awayFromConsoleShip(visited, consoleShipName)}`;
  return damaged ? 'Damaged' : 'Operational';
}
