import { repairWithDrones } from './repairDronesAbility';
import type {
  RepairDronesCommand,
  RepairDronesCommittedResult,
  RepairDronesStaleResult,
} from './repairDronesAbility';

/** Warrior binding of the shared Repair Drones ability; its values live in `src/data/vessels/warrior.ts`. */

export type WarriorRepairDronesCommand = RepairDronesCommand;

export interface WarriorRepairDronesCommittedResult extends RepairDronesCommittedResult {
  readonly materialsSpent: 6;
}

export type WarriorRepairDronesStaleResult = RepairDronesStaleResult;

export type WarriorRepairDronesResult =
  | WarriorRepairDronesCommittedResult
  | WarriorRepairDronesStaleResult;

export async function repairWithWarriorDrones(
  command: WarriorRepairDronesCommand,
): Promise<WarriorRepairDronesResult> {
  return await repairWithDrones('warrior', command) as WarriorRepairDronesResult;
}
