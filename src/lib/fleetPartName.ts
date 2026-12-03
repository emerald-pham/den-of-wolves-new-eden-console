import { findVessel } from '@/data/ships';

/** "AEGIS and Dione": a part's ships in the order given, by their printed names. */
export function fleetPartShipNames(shipIds: readonly string[]): string {
  const names = shipIds.map((id) => findVessel(id)?.name ?? id);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * Table parity (A3): a member names a split part by its ships, never by the
 * internal group id. Undefined part ships mean the reader sees the whole fleet.
 */
export function fleetPartHeading(partShipIds: readonly string[] | undefined): string {
  return partShipIds ? `Your part of the fleet: ${fleetPartShipNames(partShipIds)}` : 'The whole fleet';
}
