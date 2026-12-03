import { findVessel } from '@/data/ships';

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
