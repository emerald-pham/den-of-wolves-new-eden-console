import { repairDronesAction } from './repairDronesAbility';
import type { ActionSpec } from './commandClient';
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

/** One Warrior Repair Drones request for the command module. */
export function warriorRepairDronesAction(
  command: WarriorRepairDronesCommand,
): ActionSpec<WarriorRepairDronesResult> {
  return repairDronesAction('warrior', command) as ActionSpec<WarriorRepairDronesResult>;
}
