import { repairDronesAction } from './repairDronesAbility';
import type { ActionSpec } from './commandClient';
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

/** One Gorgoneion Repair Drones request for the command module; its single console travels on `systemId`. */
export function gorgoneionRepairDronesAction(
  command: GorgoneionRepairDronesCommand,
): ActionSpec<GorgoneionRepairDronesResult> {
  const { systemId, ...rest } = command;
  const spec = repairDronesAction('gorgoneion', { ...rest, systemIds: [systemId] });
  return {
    ...spec,
    parseReply: (data, request) => {
      const reply = spec.parseReply(data, request);
      if (!reply) return undefined;
      const { systemIds, ...result } = reply;
      return { ...result, systemId: systemIds[0] as string } as GorgoneionRepairDronesResult;
    },
  };
}
