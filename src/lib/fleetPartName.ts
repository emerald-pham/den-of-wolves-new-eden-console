import { SHIPS, findVessel } from '@/data/ships';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import type { GameSession } from '@/types/game';

/** "AEGIS and Dione": a part's ships in the order given, by their printed names. */
export function fleetPartShipNames(shipIds: readonly string[]): string {
  const names = shipIds.map((id) => findVessel(id)?.name ?? id);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * Table parity (A3): a member names a split part by its ships, never by the
 * internal group id. Undefined part ships mean the reader sees the whole fleet;
 * no ships mean a member held for placement, who belongs to no part yet (#654).
 */
export function fleetPartHeading(partShipIds: readonly string[] | undefined): string {
  if (!partShipIds) return 'The whole fleet';
  return partShipIds.length === 0 ? 'Waiting for the facilitator to place you in the fleet'
    : `Your part of the fleet: ${fleetPartShipNames(partShipIds)}`;
}

/**
 * #645: a member's audience in a sentence: "your part of the fleet" while the fleet is split,
 * otherwise "the whole fleet". Member copy never says "fleet group" (lexicon).
 */
export function readerFleetAudience(split: boolean): string {
  return split ? 'your part of the fleet' : 'the whole fleet';
}

/** Ships in the catalog's order, then any the catalog does not know, as given. */
function inCatalogOrder(shipIds: readonly string[]): readonly string[] {
  return [...SHIPS.map((ship) => ship.id).filter((id) => shipIds.includes(id)),
    ...shipIds.filter((id) => !SHIPS.some((ship) => ship.id === id))];
}

type FleetGroupPart = { readonly kind: 'whole' } | { readonly kind: 'unknown' }
  | { readonly kind: 'ships'; readonly shipIds: readonly string[] };

function fleetGroupPart(
  groupId: string,
  shipFleetGroupIds: Readonly<Record<string, string>> | undefined,
  activeVesselIds: readonly string[] | undefined,
): FleetGroupPart {
  const inPlay = Object.keys(shipFleetGroupIds ?? {})
    .filter((shipId) => !activeVesselIds || activeVesselIds.includes(shipId));
  const part = inPlay.filter((shipId) => shipFleetGroupIds?.[shipId] === groupId);
  if (part.length === 0) return { kind: 'unknown' };
  if (part.length === inPlay.length) return { kind: 'whole' };
  return { kind: 'ships', shipIds: inCatalogOrder(part) };
}

/**
 * The facilitator's name for a fleet group (#617 P6): "Part with AEGIS and Dione" by its ships
 * now, "Whole fleet" when it holds every ship in play, and "Part of the fleet" when no ship in
 * play is in it. Never the internal group id.
 */
export function fleetGroupPartName(
  groupId: string,
  shipFleetGroupIds: Readonly<Record<string, string>> | undefined,
  activeVesselIds: readonly string[] | undefined,
): string {
  const part = fleetGroupPart(groupId, shipFleetGroupIds, activeVesselIds);
  if (part.kind === 'unknown') return 'Part of the fleet';
  return part.kind === 'whole' ? 'Whole fleet' : `Part with ${fleetPartShipNames(part.shipIds)}`;
}

/**
 * The same name inside a facilitator sentence (#645): "the part with AEGIS and Dione",
 * "the whole fleet", or "a part of the fleet" when no ship in play is in it.
 */
export function fleetGroupPartPhrase(
  groupId: string,
  shipFleetGroupIds: Readonly<Record<string, string>> | undefined,
  activeVesselIds: readonly string[] | undefined,
): string {
  const part = fleetGroupPart(groupId, shipFleetGroupIds, activeVesselIds);
  if (part.kind === 'unknown') return 'a part of the fleet';
  return part.kind === 'whole' ? 'the whole fleet' : `the part with ${fleetPartShipNames(part.shipIds)}`;
}

/**
 * A fleet group named for whoever reads it (#645), never by its internal id. The facilitator
 * reads any part by its ships (`fleetGroupPartName`). A member reads "The whole fleet" while it
 * is not split, and their own part by its ships while it is. Across a split, another part's
 * ships are not the member's to know (table parity), so it reads "Another part of the fleet".
 */
export function fleetGroupReaderName(
  groupId: string,
  session: Pick<GameSession, 'activeVesselIds' | 'fleetPartitionRevision' | 'broadcastAudience' | 'memberSessionScope'
    | 'shipFleetGroupIds'> | null | undefined,
  reader: Readonly<{ isGm: boolean; fleetGroupId?: string | null | undefined }>,
): string {
  if (reader.isGm) return fleetGroupPartName(groupId, session?.shipFleetGroupIds, session?.activeVesselIds);
  const part = readerFleetPartShipIds(session);
  if (!part) return 'The whole fleet';
  if (groupId !== reader.fleetGroupId || part.length === 0) return 'Another part of the fleet';
  return `Your part of the fleet: ${fleetPartShipNames(part)}`;
}

/**
 * The facilitator's name for a part given its ships (#672): "Part with AEGIS and Dione" in the
 * catalog's ship order, "Whole fleet" when the part holds every ship in play, and "Part of the
 * fleet" when it holds none.
 */
export function fleetPartNameFromShips(partShipIds: readonly string[], wholeFleet: boolean): string {
  if (partShipIds.length === 0) return 'Part of the fleet';
  if (wholeFleet) return 'Whole fleet';
  return `Part with ${fleetPartShipNames(inCatalogOrder(partShipIds))}`;
}
