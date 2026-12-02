import {
  SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP,
  SERVICE_SHUTTLE_REPAIR_COST,
  parseServiceShuttleRepairLedger,
  resolveServiceShuttleRepair,
  type ServiceShuttleRepairHostEntry,
  type ServiceShuttleRepairLedger,
} from './serviceShuttleRepair';

/** Blacksmith's console repairs: the shared service shuttle repair, owned by the icebreaker-engineer. */
const BLACKSMITH = Object.freeze({ shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', name: 'Blacksmith' });

export const BLACKSMITH_REPAIR_COST = SERVICE_SHUTTLE_REPAIR_COST;
export const BLACKSMITH_MAX_CONSOLES_PER_SHIP = SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP;
export type BlacksmithRepairHostEntry = ServiceShuttleRepairHostEntry;
export type BlacksmithRepairLedger = ServiceShuttleRepairLedger;

export const parseBlacksmithRepairLedger = parseServiceShuttleRepairLedger;

export function resolveBlacksmithRepair(
  input: Parameters<typeof resolveServiceShuttleRepair>[1],
): ReturnType<typeof resolveServiceShuttleRepair> {
  return resolveServiceShuttleRepair(BLACKSMITH, input);
}
