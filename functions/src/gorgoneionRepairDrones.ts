import type { ActorScope } from './actionMetadata';
import { isResourceShipId, type ShipResourceInventory } from './resources';
import { replacementRoleFor } from './replacementRoles';
import type { ShipDamageState } from './shipDamage';
import { PUBLIC_SHIP_SYSTEM_IDS } from './publicShipSystems';
import {
  exactKeys,
  repairDronesRecord as record,
  requireCanonicalHostInventory,
  requireCanonicalRepairDronesCraft,
  requireRepairableHostDamage,
  requireRepairDronesCharged,
  requireRepairDronesCoordination,
  requireRepairDronesUnusedThisCycle,
} from './repairDrones';

// Source: DoWNE Printer - A4 Card Duplex, base v1.1 PDF
// (downe-home-printing-a4-double-sided-v1.1.pdf, SHA-256
// be57154c140155210e7a32827e4a93067326fb85414640641d413f52d437ba86),
// printed Gorgoneion card p. 23 and Gorgoneion Captain Role Guide p. 24.
const ROLE_ID = 'gorgoneion-captain' as const;
const REPAIR_COST = 3;
const WORDING = Object.freeze({
  craft: 'Gorgoneion', drones: 'Repair Drones', craftDrones: 'Gorgoneion Repair Drones',
});

export interface GorgoneionRepairDronesState {
  readonly cycle: number;
  readonly revision: number;
  readonly hostShipId: string;
  readonly systemId: string;
}

export function parseGorgoneionRepairDronesState(value: unknown): GorgoneionRepairDronesState | null {
  if (value === undefined) return Object.freeze({ cycle: 0, revision: 0, hostShipId: '', systemId: '' });
  const raw = record(value);
  if (!raw || !exactKeys(raw, ['cycle', 'hostShipId', 'revision', 'systemId']) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      (raw.revision as number) > (raw.cycle as number) ||
      typeof raw.hostShipId !== 'string' || !isResourceShipId(raw.hostShipId) ||
      typeof raw.systemId !== 'string' ||
      !(PUBLIC_SHIP_SYSTEM_IDS[raw.hostShipId] ?? []).includes(raw.systemId)) return null;
  return Object.freeze({
    cycle: raw.cycle as number,
    revision: raw.revision as number,
    hostShipId: raw.hostShipId,
    systemId: raw.systemId,
  });
}

/** Resolve Gorgoneion's one-per-cycle repair-drone action without persistence. */
export function resolveGorgoneionRepairDrones(input: Readonly<{
  actorRoleId: unknown;
  actorScope: ActorScope;
  currentCycle: number;
  expectedRevision: number;
  turnPhase: unknown;
  smallShipState: unknown;
  hostResources: unknown;
  hostDamage: ShipDamageState;
  systemId: unknown;
  state: unknown;
}>): Readonly<{
  hostShipId: string;
  repairedSystemId: string;
  hostResources: ShipResourceInventory;
  hostDamage: ShipDamageState;
  state: GorgoneionRepairDronesState;
}> {
  const printedRole = replacementRoleFor(ROLE_ID);
  if (!printedRole || printedRole.kind !== 'extra-ship' || printedRole.vesselId !== 'gorgoneion' ||
      input.actorScope !== 'player' || input.actorRoleId !== ROLE_ID) {
    throw new Error('Only the active Gorgoneion Captain may use Repair Drones.');
  }
  requireRepairDronesCoordination(input.turnPhase, input.currentCycle, WORDING);

  const smallShipState = requireCanonicalRepairDronesCraft(input.smallShipState, 'gorgoneion', WORDING);
  if (smallShipState.id !== 'gorgoneion') throw new Error('Only Gorgoneion has these Repair Drones.');
  const hostShipId = smallShipState.hostShipId;
  if (!hostShipId) throw new Error('Gorgoneion Repair Drones require one docked host.');
  if (!isResourceShipId(hostShipId)) throw new Error('Gorgoneion is not docked with an eligible host.');
  requireRepairDronesCharged(smallShipState, input.currentCycle, WORDING);
  const hostResources = requireCanonicalHostInventory(input.hostResources, hostShipId);

  const damage = input.hostDamage;
  const eligibleConsoles = requireRepairableHostDamage(damage, hostShipId);
  if (typeof input.systemId !== 'string' || !eligibleConsoles.has(input.systemId) ||
      !damage.damagedSystemIds.includes(input.systemId)) {
    throw new Error('Choose one damaged console on the docked host.');
  }
  if (hostResources.materials < REPAIR_COST) {
    throw new Error('Repair Drones require three host materials.');
  }

  const state = requireRepairDronesUnusedThisCycle(
    parseGorgoneionRepairDronesState(input.state), input.expectedRevision, input.currentCycle, WORDING);

  return Object.freeze({
    hostShipId,
    repairedSystemId: input.systemId,
    hostResources: Object.freeze({ ...hostResources, materials: hostResources.materials - REPAIR_COST }),
    hostDamage: Object.freeze({
      ...damage,
      damagedSystemIds: Object.freeze(damage.damagedSystemIds.filter((id) => id !== input.systemId)),
    }),
    state: Object.freeze({
      cycle: input.currentCycle,
      revision: state.revision + 1,
      hostShipId,
      systemId: input.systemId,
    }),
  });
}
