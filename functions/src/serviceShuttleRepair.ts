import type { ShuttleControlEntry } from './shuttleControl';
import type { AuthoritativeShuttleDocking } from './shuttleDocking';
import type { ShipDamageState } from './shipDamage';
import { isResourceShipId } from './resources';
import { ShuttleUseRefusal } from './shuttleFuel';

/** Materials per repaired console, printed the same for both service shuttles. */
export const SERVICE_SHUTTLE_REPAIR_COST = 4;
export const SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP = 2;

/** The vessel a service shuttle repair belongs to: its typed shuttle, owner role and name. */
export interface ServiceShuttleRepairVessel {
  readonly shuttleId: string;
  readonly ownerRoleId: string;
  /** The name players see in each refusal. */
  readonly name: string;
}

export interface ServiceShuttleRepairHostEntry {
  readonly shipId: string;
  readonly systemIds: readonly string[];
}

export interface ServiceShuttleRepairLedger {
  readonly cycle: number;
  readonly revision: number;
  readonly hosts: readonly ServiceShuttleRepairHostEntry[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function parseServiceShuttleRepairLedger(value: unknown): ServiceShuttleRepairLedger | null {
  if (value === undefined) return { cycle: 0, revision: 0, hosts: [] };
  const raw = record(value);
  if (!raw || Object.keys(raw).some((key) => !['cycle', 'revision', 'hosts'].includes(key)) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Array.isArray(raw.hosts) || raw.hosts.length < 1 || raw.hosts.length > 2) return null;
  const hosts: ServiceShuttleRepairHostEntry[] = [];
  for (const host of raw.hosts) {
    const entry = record(host);
    if (!entry || Object.keys(entry).some((key) => !['shipId', 'systemIds'].includes(key)) ||
        typeof entry.shipId !== 'string' || !isResourceShipId(entry.shipId) ||
        !Array.isArray(entry.systemIds) || entry.systemIds.length < 1 ||
        entry.systemIds.length > SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP ||
        entry.systemIds.some((id) => typeof id !== 'string' || id.length === 0) ||
        new Set(entry.systemIds).size !== entry.systemIds.length ||
        hosts.some((candidate) => candidate.shipId === entry.shipId)) return null;
    hosts.push({ shipId: entry.shipId, systemIds: entry.systemIds as string[] });
  }
  return { cycle: raw.cycle as number, revision: raw.revision as number, hosts };
}

export function resolveServiceShuttleRepair(vessel: ServiceShuttleRepairVessel, input: Readonly<{
  actorUid: string;
  currentCycle: number;
  expectedControlRevision: number;
  expectedRepairRevision: number;
  systemIds: readonly string[];
  control: ShuttleControlEntry;
  dockings: readonly AuthoritativeShuttleDocking[];
  fuelled: boolean;
  damage: ShipDamageState;
  materials: number;
  knownSystemIds: readonly string[];
  ledger: ServiceShuttleRepairLedger;
}>): Readonly<{
  hostShipId: string;
  damage: ShipDamageState;
  materials: number;
  ledger: ServiceShuttleRepairLedger;
  repairedSystemIds: readonly string[];
}> {
  if (input.control.shuttleId !== vessel.shuttleId ||
      input.control.ownerRoleId !== vessel.ownerRoleId ||
      input.control.holderUid !== input.actorUid) {
    throw new Error(`Only the current ${vessel.name} holder may repair consoles.`);
  }
  if (input.control.revision !== input.expectedControlRevision) {
    throw new Error(`${vessel.name} control changed; refresh before repairing.`);
  }
  if (!Number.isSafeInteger(input.currentCycle) || input.currentCycle < 1) {
    throw new Error(`A numbered cycle is required for ${vessel.name} repairs.`);
  }
  if (input.ledger.revision !== input.expectedRepairRevision) {
    throw new Error(`${vessel.name} repair history changed; refresh before repairing.`);
  }
  if (input.ledger.revision >= Number.MAX_SAFE_INTEGER || input.ledger.cycle > input.currentCycle) {
    throw new Error(`${vessel.name} repair history is outside the safe cycle range.`);
  }
  if (input.systemIds.length < 1 || input.systemIds.length > SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP ||
      input.systemIds.some((id) => typeof id !== 'string' || id.length === 0) ||
      new Set(input.systemIds).size !== input.systemIds.length) {
    throw new Error('Choose one or two different damaged consoles.');
  }
  const currentDockings = input.dockings.filter((docking) => docking.shuttleId === vessel.shuttleId);
  if (currentDockings.length !== 1) {
    throw new Error(`${vessel.name} repairs require one authoritative docked host.`);
  }
  const hostShipId = currentDockings[0]!.shipId;
  if (input.damage.destroyed) throw new Error(`A destroyed ship cannot receive ${vessel.name} repairs.`);
  const known = new Set(input.knownSystemIds);
  const damaged = new Set(input.damage.damagedSystemIds);
  if (input.systemIds.some((id) => !known.has(id) || !damaged.has(id))) {
    throw new Error('Choose only damaged consoles on the docked host.');
  }
  const priorHosts = input.ledger.cycle === input.currentCycle ? input.ledger.hosts : [];
  const priorHost = priorHosts.find((entry) => entry.shipId === hostShipId);
  const repairedOnHost = priorHost?.systemIds ?? [];
  if (repairedOnHost.length + input.systemIds.length > SERVICE_SHUTTLE_MAX_CONSOLES_PER_SHIP) {
    throw new Error(`${vessel.name} may repair at most two consoles on one ship each cycle.`);
  }
  // 0.6.4 (691-A2, 0.6.3 risk review N4): only the second ship needs fuel; a third is refused fuelled or not.
  if (!priorHost && priorHosts.length === 1 && !input.fuelled) {
    throw new ShuttleUseRefusal('shuttle-not-fuelled', `Fuel ${vessel.name} before repairing a second ship this cycle.`);
  }
  if (!priorHost && priorHosts.length >= 2) {
    throw new Error(`${vessel.name} may repair at most two ships each cycle.`);
  }
  const cost = input.systemIds.length * SERVICE_SHUTTLE_REPAIR_COST;
  if (!Number.isSafeInteger(input.materials) || input.materials < cost) {
    throw new Error(`The docked host needs ${cost} materials for this repair.`);
  }
  const nextHost = { shipId: hostShipId, systemIds: [...repairedOnHost, ...input.systemIds] };
  return {
    hostShipId,
    damage: {
      ...input.damage,
      damagedSystemIds: input.damage.damagedSystemIds.filter((id) => !input.systemIds.includes(id)),
    },
    materials: input.materials - cost,
    repairedSystemIds: [...input.systemIds],
    ledger: {
      cycle: input.currentCycle,
      revision: input.ledger.revision + 1,
      hosts: priorHost
        ? priorHosts.map((entry) => entry.shipId === hostShipId ? nextHost : entry)
        : [...priorHosts, nextHost],
    },
  };
}
