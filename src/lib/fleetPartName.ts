import { SHIPS, findVessel } from '@/data/ships';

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
 * The facilitator's name for a fleet group (#617 P6): "Part with AEGIS and Dione" by its ships
 * now, "Whole fleet" when it holds every ship in play, and "Part of the fleet" when no ship in
 * play is in it. Never the internal group id.
 */
export function fleetGroupPartName(
  groupId: string,
  shipFleetGroupIds: Readonly<Record<string, string>> | undefined,
  activeVesselIds: readonly string[] | undefined,
): string {
  const inPlay = Object.keys(shipFleetGroupIds ?? {})
    .filter((shipId) => !activeVesselIds || activeVesselIds.includes(shipId));
  const part = inPlay.filter((shipId) => shipFleetGroupIds?.[shipId] === groupId);
  return fleetPartNameFromShips(part, part.length > 0 && part.length === inPlay.length);
}

/**
 * The facilitator's name for a part given its ships (#672): "Part with AEGIS and Dione" in the
 * catalog's ship order, "Whole fleet" when the part holds every ship in play, and "Part of the
 * fleet" when it holds none.
 */
export function fleetPartNameFromShips(partShipIds: readonly string[], wholeFleet: boolean): string {
  if (partShipIds.length === 0) return 'Part of the fleet';
  if (wholeFleet) return 'Whole fleet';
  const ordered = [...SHIPS.map((ship) => ship.id).filter((id) => partShipIds.includes(id)),
    ...partShipIds.filter((id) => !SHIPS.some((ship) => ship.id === id))];
  return `Part with ${fleetPartShipNames(ordered)}`;
}
