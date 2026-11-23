import { repairWithDrones } from './repairDronesAbility';
import type { RepairDronesCommand } from './repairDronesAbility';

/** Gorgoneion binding of the shared Repair Drones ability; its values live in `src/data/vessels/gorgoneion.ts`. */

export interface GorgoneionRepairDronesCommand extends Omit<RepairDronesCommand, 'systemIds'> {
  readonly systemId: string;
}

export interface GorgoneionRepairDronesCommittedResult {
  readonly status: 'committed' | 'replayed';
  readonly hostShipId: string;
  readonly systemId: string;
  readonly materialsSpent: 3;
  readonly materialsRemaining: number;
  readonly cycle: number;
  readonly repairRevision: number;
}

export interface GorgoneionRepairDronesStaleResult {
  readonly status: 'stale';
  readonly hostShipId: string;
  readonly systemId: string;
  readonly cycle: number;
  readonly repairCycle: number;
  readonly repairRevision: number;
}

export type GorgoneionRepairDronesResult =
  | GorgoneionRepairDronesCommittedResult
  | GorgoneionRepairDronesStaleResult;

export async function repairWithGorgoneionDrones(
  command: GorgoneionRepairDronesCommand,
): Promise<GorgoneionRepairDronesResult> {
  const { systemId, ...rest } = command;
  const { systemIds, ...result } = await repairWithDrones('gorgoneion', { ...rest, systemIds: [systemId] });
  return { ...result, systemId: systemIds[0] as string } as GorgoneionRepairDronesResult;
}
