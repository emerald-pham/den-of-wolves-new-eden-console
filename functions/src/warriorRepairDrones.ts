import type { ActorScope } from './actionMetadata';
import { isExtraShipAdmitted } from './extraShipAdmission';
import { isResourceShipId, type ShipResourceInventory } from './resources';
import { replacementRoleFor } from './replacementRoles';
import type { ShipDamageState } from './shipDamage';
import {
  exactKeys,
  repairableConsoleIds,
  repairDronesRecord as record,
  requireCanonicalHostInventory,
  requireCanonicalRepairDronesCraft,
  requireRepairableHostDamage,
  requireRepairDronesCharged,
  requireRepairDronesCoordination,
  requireRepairDronesUnusedThisCycle,
} from './repairDrones';

const ROLE_ID = 'warrior-captain' as const;
const SMALL_SHIP_ID = 'warrior' as const;
const REPAIR_COST = 6;
const WORDING = Object.freeze({
  craft: 'Warrior', drones: 'Warrior Repair Drones', craftDrones: 'Warrior Repair Drones',
});

export interface WarriorRepairDronesState {
  readonly cycle: number;
  readonly revision: number;
  readonly hostShipId: string;
  readonly systemIds: readonly string[];
}

export function parseWarriorRepairDronesState(value: unknown): WarriorRepairDronesState | null {
  if (value === undefined) return Object.freeze({
    cycle: 0, revision: 0, hostShipId: '', systemIds: Object.freeze([]),
  });
  const raw = record(value);
  if (!raw || !exactKeys(raw, ['cycle', 'hostShipId', 'revision', 'systemIds']) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      (raw.revision as number) > (raw.cycle as number) ||
      typeof raw.hostShipId !== 'string' || !isResourceShipId(raw.hostShipId) ||
      !Array.isArray(raw.systemIds) || raw.systemIds.length < 1 || raw.systemIds.length > 2 ||
      raw.systemIds.some((id) => typeof id !== 'string') ||
      new Set(raw.systemIds).size !== raw.systemIds.length ||
      raw.systemIds.some((id) => !repairableConsoleIds(raw.hostShipId as string).has(id as string))) return null;
  return Object.freeze({
    cycle: raw.cycle as number,
    revision: raw.revision as number,
    hostShipId: raw.hostShipId,
    systemIds: Object.freeze([...(raw.systemIds as string[])]),
  });
}

/** Resolve Warrior's charged, one-per-cycle repair-drone action without persistence. */
export function resolveWarriorRepairDrones(input: Readonly<{
  actorUid: unknown;
  activeRoleHolderUid: unknown;
  actorRoleId: unknown;
  actorScope: ActorScope;
  currentCycle: number;
  expectedRevision: number;
  turnPhase: unknown;
  /** Canonical core roster; optional ships are admitted from their dock state. */
  activeVesselIds: unknown;
  smallShipStates: unknown;
  expansion?: unknown;
  capybaraEnabled?: unknown;
  hostResources: unknown;
  hostDamage: ShipDamageState;
  systemIds: unknown;
  state: unknown;
}>): Readonly<{
  hostShipId: string;
  repairedSystemIds: readonly string[];
  hostResources: ShipResourceInventory;
  hostDamage: ShipDamageState;
  state: WarriorRepairDronesState;
}> {
  const printedRole = replacementRoleFor(ROLE_ID);
  if (!printedRole || printedRole.kind !== 'extra-ship' || printedRole.vesselId !== SMALL_SHIP_ID ||
      input.actorScope !== 'player' || input.actorRoleId !== ROLE_ID ||
      typeof input.actorUid !== 'string' || input.actorUid.length === 0 ||
      input.activeRoleHolderUid !== input.actorUid) {
    throw new Error('Only the current Warrior Captain may use Repair Drones.');
  }
  requireRepairDronesCoordination(input.turnPhase, input.currentCycle, WORDING);

  if (!Array.isArray(input.activeVesselIds) || input.activeVesselIds.length === 0 ||
      input.activeVesselIds.some((id) => typeof id !== 'string' || !isResourceShipId(id)) ||
      new Set(input.activeVesselIds).size !== input.activeVesselIds.length ||
      input.activeVesselIds.includes(SMALL_SHIP_ID)) {
    throw new Error('The active core vessel authority is malformed.');
  }
  const smallShipStates = record(input.smallShipStates);
  const smallShipState = requireCanonicalRepairDronesCraft(smallShipStates?.[SMALL_SHIP_ID], SMALL_SHIP_ID, WORDING);
  const hostShipId = smallShipState.hostShipId;
  if (!hostShipId) throw new Error('Warrior Repair Drones require one docked host.');
  if (!isResourceShipId(hostShipId) || !input.activeVesselIds.includes(hostShipId)) {
    throw new Error('Warrior is not docked with an active eligible host.');
  }
  if (!isExtraShipAdmitted({
    smallShipId: SMALL_SHIP_ID,
    activeVesselIds: input.activeVesselIds,
    smallShipStates: input.smallShipStates,
    expansion: input.expansion,
    capybaraEnabled: input.capybaraEnabled,
  })) {
    throw new Error('Repair Drones require Warrior admission from current host docking.');
  }
  requireRepairDronesCharged(smallShipState, input.currentCycle, WORDING);
  const hostResources = requireCanonicalHostInventory(input.hostResources, hostShipId);

  const damage = input.hostDamage;
  const eligibleConsoles = requireRepairableHostDamage(damage, hostShipId);
  if (!Array.isArray(input.systemIds) || input.systemIds.length < 1 || input.systemIds.length > 2 ||
      input.systemIds.some((id) => typeof id !== 'string') ||
      new Set(input.systemIds).size !== input.systemIds.length ||
      input.systemIds.some((id) => !eligibleConsoles.has(id as string) ||
        !damage.damagedSystemIds.includes(id as string))) {
    throw new Error('Choose one or two distinct damaged consoles on the docked host.');
  }
  if (hostResources.materials < REPAIR_COST) {
    throw new Error('Warrior Repair Drones require six host materials.');
  }

  const state = requireRepairDronesUnusedThisCycle(
    parseWarriorRepairDronesState(input.state), input.expectedRevision, input.currentCycle, WORDING);

  const repairedSystemIds = Object.freeze([...(input.systemIds as string[])]);
  const repairedSet = new Set(repairedSystemIds);
  return Object.freeze({
    hostShipId,
    repairedSystemIds,
    hostResources: Object.freeze({ ...hostResources, materials: hostResources.materials - REPAIR_COST }),
    hostDamage: Object.freeze({
      ...damage,
      damagedSystemIds: Object.freeze(damage.damagedSystemIds.filter((id) => !repairedSet.has(id))),
    }),
    state: Object.freeze({
      cycle: input.currentCycle,
      revision: state.revision + 1,
      hostShipId,
      systemIds: repairedSystemIds,
    }),
  });
}
