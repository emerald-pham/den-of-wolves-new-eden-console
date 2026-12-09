import { shipDisplayName, type ShipNameId } from '@/data/shipNames';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player, PlayerDiscoveryProjection } from '@/types/game';
import { readerFleetPartShipIds } from '@/lib/fleetPart';

/**
 * #645 SP-O2: a taxi passenger's own ship is in another part of the fleet. The server names the ship
 * they are aboard (their berth) in their own discovery projection. It is only that ship when the projection is
 * for the member's own part, names a full ship of that part, and that part does not hold the console's own ship.
 * Kept free of the vessel definitions (and their flag images) so a light control can use it.
 */
export function visitedBerthId(
  me: Pick<Player, 'role' | 'fleetGroupId'> | null | undefined,
  discovery: PlayerDiscoveryProjection | undefined,
  consoleShipId: string | undefined,
): ShipNameId | undefined {
  if (me?.role !== 'player' || !me.fleetGroupId || !consoleShipId || discovery?.groupId !== me.fleetGroupId ||
      !discovery.shipId || discovery.shipId === consoleShipId ||
      discovery.fleetGroupVesselIds?.includes(discovery.shipId) !== true ||
      discovery.fleetGroupVesselIds.includes(consoleShipId) || !shipDisplayName(discovery.shipId)) return undefined;
  return discovery.shipId as ShipNameId;
}

/**
 * #645 (0.6.1): the console's full ship is outside the reader's own part of the fleet, so the member session holds
 * none of its state. `berthId` names the ship the reader is aboard (`visitedBerthId`); it is absent for a reader
 * aboard no ship of their own (a Joint Engineering Union engineer, the Press holder), whom the server names no berth.
 * A craft console keeps the berth reading alone. Undefined for its crew, for the facilitator, and while the reader's
 * part is not known. The client stores no discovery projection for a reader with no ship (`projectedShipShown`), so
 * their part is the member header's (`readerFleetPartShipIds`), read only while its scope is the reader's own group.
 */
export type MemberHeaderPart = Pick<GameSession,
  'activeVesselIds' | 'fleetPartitionRevision' | 'broadcastAudience' | 'memberSessionScope'>;

export function consoleShipElsewhere(
  me: Pick<Player, 'role' | 'fleetGroupId'> | null | undefined,
  discovery: PlayerDiscoveryProjection | undefined,
  consoleShipId: string | undefined,
  header?: MemberHeaderPart | null,
): { readonly berthId?: ShipNameId } | undefined {
  const berthId = visitedBerthId(me, discovery, consoleShipId);
  if (berthId) return { berthId };
  if (me?.role !== 'player' || !me.fleetGroupId || !consoleShipId || !shipDisplayName(consoleShipId)) return undefined;
  const part = discovery?.groupId === me.fleetGroupId ? discovery.fleetGroupVesselIds
    : header?.memberSessionScope?.groupId === me.fleetGroupId ? readerFleetPartShipIds(header) : undefined;
  return part && part.length > 0 && !part.includes(consoleShipId) ? {} : undefined;
}

/**
 * Where a reading of the console's ship stands while its reader is aboard the named ship of another part, or,
 * with no berth, reads it from another part of the fleet.
 */
export function awayFromBerth(berthName: string | undefined, consoleShipName: string): string {
  return `${berthName ? `aboard the ${berthName}` : 'from another part of the fleet'} // shown again when the ${
    consoleShipName} is in your part of the fleet`;
}

/** Where the console ship's readings stand for a reader in another part (`consoleShipElsewhere`), or undefined for its crew. */
export function useAwayFromConsoleShip(consoleShipId: string | undefined, consoleShipName: string): string | undefined {
  const me = useSessionStore((state) => state.me);
  const session = useSessionStore((state) => state.session);
  const elsewhere = consoleShipElsewhere(me, session?.playerDiscovery, consoleShipId, session);
  return elsewhere ? awayFromBerth(elsewhere.berthId && shipDisplayName(elsewhere.berthId), consoleShipName) : undefined;
}

/**
 * #645 round 4: a fighter launch is ordered only from aboard its host ship (the server checks the owner's berth,
 * not their part). Where the launch stands for a member whose berth is another ship: the other-part wording when
 * the host is in another part, else that the launch is ordered from aboard the host. Undefined for its crew, and
 * whenever the member's own berth is not known.
 */
export function launchAwayFromHost(
  me: Pick<Player, 'role' | 'fleetGroupId'> | null | undefined,
  discovery: PlayerDiscoveryProjection | undefined,
  hostShipId: string,
  hostName: string,
): string | undefined {
  if (me?.role !== 'player' || !me.fleetGroupId || discovery?.groupId !== me.fleetGroupId ||
      !discovery.shipId || discovery.shipId === hostShipId) return undefined;
  const berthName = shipDisplayName(discovery.shipId);
  if (!berthName) return undefined;
  return visitedBerthId(me, discovery, hostShipId)
    ? awayFromBerth(berthName, hostName)
    : `aboard the ${berthName} // the launch is ordered from aboard the ${hostName}`;
}

export function useLaunchAwayFromHost(hostShipId: string, hostName: string): string | undefined {
  const me = useSessionStore((state) => state.me);
  const discovery = useSessionStore((state) => state.session?.playerDiscovery);
  return launchAwayFromHost(me, discovery, hostShipId, hostName);
}
