import {
  SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP,
  SERVICE_SHUTTLE_REPAIR_COST,
  parseServiceShuttleRepairLedger,
  resolveServiceShuttleRepair,
  type ServiceShuttleRepairHostEntry,
  type ServiceShuttleRepairLedger,
} from './serviceShuttleRepair';

/** Philia's console repairs: the shared service shuttle repair, owned by the dione-engineer. */
const PHILIA = Object.freeze({ shuttleId: 'philia', ownerRoleId: 'dione-engineer', name: 'Philia' });

export const PHILIA_REPAIR_COST = SERVICE_SHUTTLE_REPAIR_COST;
export const PHILIA_MAX_CONSOLES_PER_SHIP = SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP;
export type PhiliaRepairHostEntry = ServiceShuttleRepairHostEntry;
export type PhiliaRepairLedger = ServiceShuttleRepairLedger;

export const parsePhiliaRepairLedger = parseServiceShuttleRepairLedger;

export function resolvePhiliaRepair(
  input: Parameters<typeof resolveServiceShuttleRepair>[1],
): ReturnType<typeof resolveServiceShuttleRepair> {
  return resolveServiceShuttleRepair(PHILIA, input);
}
