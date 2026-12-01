import { phaseFromTurnPhase } from './actionMetadata';
import { INITIAL_SHIP_RESOURCES, type ShipResourceInventory } from './resources';
import { parseSmallShipState, SMALL_SHIP_RULES } from './smallShip';
import type { ShipDamageState } from './shipDamage';
import { PUBLIC_SHIP_SYSTEM_IDS } from './publicShipSystems';

/**
 * The steps Warrior's and Gorgoneion's Repair Drones share. Each vessel's own
 * module keeps its typed exceptions (who may act, admission, how many consoles,
 * the cost and its ledger shape) and passes its own wording in.
 */

export type SmallShipState = NonNullable<ReturnType<typeof parseSmallShipState>>;

/** How a vessel names its Repair Drones in each shared refusal. */
export type RepairDronesWording = Readonly<{
  /** The craft, as in "The Warrior state is malformed." */
  craft: string;
  /** The ability, as in "Warrior Repair Drones" or "Repair Drones". */
  drones: string;
  /** The ability in the Coordination, maintenance and charge refusals. */
  craftDrones: string;
}>;

export const repairDronesRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;

export function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

/** The host's consoles Repair Drones may repair: every public system but passive armour. */
export function repairableConsoleIds(hostShipId: string): ReadonlySet<string> {
  return new Set((PUBLIC_SHIP_SYSTEM_IDS[hostShipId] ?? [])
    .filter((systemId) => !systemId.startsWith('armoured-hull')));
}

/** Refuse anything but the current cycle's Coordination. */
export function requireRepairDronesCoordination(
  turnPhase: unknown,
  currentCycle: number,
  wording: RepairDronesWording,
): void {
  const phase = phaseFromTurnPhase(turnPhase);
  if (phase === 'unknown') throw new Error('The current server phase is unavailable for Repair Drones.');
  if (phase !== 'coordination') throw new Error(`${wording.craftDrones} are available only during Coordination.`);
  const rawPhase = repairDronesRecord(turnPhase);
  if (!Number.isSafeInteger(currentCycle) || currentCycle < 1 || !rawPhase || rawPhase.turn !== currentCycle) {
    throw new Error('Repair Drones require the current cycle authority.');
  }
}

/** The craft's stored state, refused unless it has exactly the canonical shape. */
export function requireCanonicalRepairDronesCraft(
  value: unknown,
  smallShipId: keyof typeof SMALL_SHIP_RULES,
  wording: RepairDronesWording,
): SmallShipState {
  const raw = repairDronesRecord(value);
  const cycle = repairDronesRecord(raw?.cycle);
  const results = repairDronesRecord(cycle?.results);
  if (!raw || !exactKeys(raw, ['cycle', 'dockingRevision', 'hostShipId', 'id', 'population', 'unrest']) ||
      !cycle || Object.keys(cycle).some((key) => ![
        'step', 'revision', 'results', 'charges', 'turn', 'rationBonus',
        'chargingSkipped', 'startedAt', 'completedAt',
      ].includes(key)) || !results || Object.entries(results).some(([key, result]) =>
        !/^[1-5]$/.test(key) || typeof result !== 'string') ||
      !Array.isArray(cycle.charges) || cycle.charges.some((charge) =>
        typeof charge !== 'string' || charge.length === 0) ||
      new Set(cycle.charges).size !== cycle.charges.length ||
      cycle.charges.length > SMALL_SHIP_RULES[smallShipId].reactorCapacity) {
    throw new Error(`The ${wording.craft} state is malformed.`);
  }
  const parsed = parseSmallShipState(value, smallShipId);
  if (!parsed) throw new Error(`The ${wording.craft} state is malformed.`);
  return parsed;
}

/** Require this cycle's completed Team maintenance with Repair Drones charged. */
export function requireRepairDronesCharged(
  smallShipState: SmallShipState,
  currentCycle: number,
  wording: RepairDronesWording,
): void {
  const teamMaintenanceClosed = smallShipState.cycle.step === 0 &&
    typeof smallShipState.cycle.completedAt === 'string' && smallShipState.cycle.completedAt.length > 0;
  const teamMaintenanceOpenAtFinalStep = smallShipState.cycle.step === 5 &&
    smallShipState.cycle.completedAt === undefined;
  if (smallShipState.cycle.turn !== currentCycle ||
      (!teamMaintenanceClosed && !teamMaintenanceOpenAtFinalStep) ||
      !exactKeys(smallShipState.cycle.results, ['1', '2', '3', '4']) ||
      smallShipState.cycle.chargingSkipped !== false ||
      typeof smallShipState.cycle.startedAt !== 'string' ||
      smallShipState.cycle.startedAt.length === 0) {
    throw new Error(`${wording.craftDrones} require current completed Team maintenance.`);
  }
  if (!smallShipState.cycle.charges.includes('repair-drones')) {
    throw new Error(`${wording.craftDrones} must be charged.`);
  }
}

/** The docked host's inventory, refused unless it has exactly its canonical fields. */
export function requireCanonicalHostInventory(value: unknown, hostShipId: string): ShipResourceInventory {
  const raw = repairDronesRecord(value);
  const initial = INITIAL_SHIP_RESOURCES[hostShipId];
  const keys = initial && 'scrap' in initial
    ? ['food', 'fuel', 'materials', 'ore', 'scrap', 'securityTeams', 'water']
    : ['food', 'fuel', 'materials', 'ore', 'securityTeams', 'water'];
  if (!raw || !initial || !exactKeys(raw, keys) || Object.values(raw).some((amount) =>
    !Number.isSafeInteger(amount) || (amount as number) < 0)) {
    throw new Error('The host resource authority is malformed.');
  }
  return value as ShipResourceInventory;
}

/** Require well-formed damage on a host that is not destroyed; returns the consoles it may repair. */
export function requireRepairableHostDamage(damage: ShipDamageState, hostShipId: string): ReadonlySet<string> {
  const damageRaw = repairDronesRecord(damage);
  const knownSystems = new Set(PUBLIC_SHIP_SYSTEM_IDS[hostShipId] ?? []);
  if (!damageRaw || !exactKeys(damageRaw, ['damagedSystemIds', 'destroyed']) ||
      typeof damage.destroyed !== 'boolean' || !Array.isArray(damage.damagedSystemIds) ||
      damage.damagedSystemIds.some((id) => typeof id !== 'string' || !knownSystems.has(id)) ||
      new Set(damage.damagedSystemIds).size !== damage.damagedSystemIds.length) {
    throw new Error('The host damage authority is malformed.');
  }
  if (damage.destroyed) throw new Error('A destroyed host cannot receive Repair Drones.');
  return repairableConsoleIds(hostShipId);
}

/** Require the expected ledger revision and a first use this cycle. */
export function requireRepairDronesUnusedThisCycle(
  state: Readonly<{ cycle: number; revision: number }> | null,
  expectedRevision: number,
  currentCycle: number,
  wording: RepairDronesWording,
): Readonly<{ cycle: number; revision: number }> {
  if (!state) throw new Error(`The ${wording.drones} state is malformed.`);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== state.revision) {
    throw new Error(`${wording.drones} changed; refresh before repairing.`);
  }
  if (state.revision >= Number.MAX_SAFE_INTEGER) throw new Error(`${wording.drones} revision cannot advance safely.`);
  if (state.cycle > currentCycle) throw new Error(`${wording.drones} state is ahead of the current cycle.`);
  if (state.cycle === currentCycle) throw new Error(`${wording.drones} may be used only once per cycle.`);
  return state;
}
