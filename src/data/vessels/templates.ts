import type { ConsoleRole, ConsoleShipId } from '@/data/roles';
import type { ResourceId, ShipResourceInventory } from '@/data/resources';
import type { ShipPopulationTrack } from '@/data/shipPopulation';
import type { ShuttleDocking, ShuttleVisit } from '@/types/game';
import type { RoleId, ShuttleId, SupplementalVesselId, VesselId } from '@/types/identifiers';

export type ShipOrigin = 'earth' | 'colonies';

export interface ShipIdentity {
  readonly id: VesselId;
  readonly name: string;
  readonly vesselType: string;
  readonly nation: string;
  readonly nationShort: string;
  readonly origin: ShipOrigin;
  readonly description: string;
  readonly flag: string;
  readonly color: string;
  readonly dradisColor?: string;
  readonly secondaryColor?: string;
}

export type MaintenanceStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface VesselCapacity {
  readonly length: string;
  readonly tonnage: number;
  readonly crewCapacity: number;
  readonly passengerCapacity: number;
}

export interface PrintedVesselStatistics {
  /** Small ships and the approaching vessel have no independent crew/passenger capacity. */
  readonly capacity: VesselCapacity | null;
  readonly population: number;
  readonly jumpCosts: {
    readonly short: number;
    readonly medium: number;
    readonly long: number;
  };
  readonly reactorCapacity: number;
  readonly maintenanceSteps: readonly MaintenanceStep[];
}

export interface FullPrintedVesselStatistics extends PrintedVesselStatistics {
  readonly capacity: VesselCapacity;
}

export interface ShipSystem {
  readonly id: string;
  readonly name: string;
  readonly effect: string;
  readonly timing?: 1 | 5 | 6 | 7 | 'ftl' | 'combat' | 'passive';
  /** Stable server lookup key; card identities remain server-only. */
  readonly consoleMetadataKey?: string;
}

export interface Ship extends ShipIdentity {
  readonly printedStatistics: FullPrintedVesselStatistics;
  readonly systems?: readonly ShipSystem[];
  readonly maintenance?: {
    readonly reactor: number;
    readonly jump: readonly number[];
    readonly food: readonly number[];
    readonly water: readonly number[];
  };
  readonly id: Exclude<ConsoleShipId, 'press' | 'joint-engineering-union'>;
  readonly roles: readonly ConsoleRole[];
  readonly workspace: 'scaffold' | 'aegis';
  readonly resources: ShipResourceInventory;
  readonly initialSurvivors: number;
  readonly populationTrack?: ShipPopulationTrack;
  readonly specifications: {
    readonly length: string;
    readonly tonnage: number;
    readonly crewCapacity: number;
    readonly passengerCapacity: number;
  };
}

export function defineShip(
  definition: Omit<Ship, 'workspace' | 'roles' | 'printedStatistics'> &
    Partial<Pick<Ship, 'workspace'>> & {
    readonly roles: readonly Omit<ConsoleRole, 'shipId'>[];
    readonly printedStatistics?: FullPrintedVesselStatistics;
  },
): Ship {
  const maintenance = definition.maintenance;
  const maintenanceStepCount = Math.max(6, ...(definition.systems ?? [])
    .map(system => typeof system.timing === 'number' ? system.timing : 0));
  const printedStatistics: FullPrintedVesselStatistics = definition.printedStatistics ?? {
    capacity: definition.specifications,
    population: definition.initialSurvivors,
    jumpCosts: {
      short: maintenance?.jump[0] ?? 0,
      medium: maintenance?.jump[1] ?? 0,
      long: maintenance?.jump[2] ?? 0,
    },
    reactorCapacity: maintenance?.reactor ?? 0,
    maintenanceSteps: Array.from({ length: maintenanceStepCount }, (_, index) => index + 1) as MaintenanceStep[],
  };
  return {
    workspace: 'scaffold',
    ...definition,
    ...(definition.systems === undefined ? {} : {
      systems: definition.systems.map((system) => ({
        ...system,
        consoleMetadataKey: system.consoleMetadataKey ?? `${definition.id}:${system.id}`,
      })),
    }),
    printedStatistics,
    roles: definition.roles.map((role) => ({ ...role, shipId: definition.id })),
  };
}

/**
 * Opt-in printed Repair Drones ability for a small ship. The shared
 * `repairDronesAbility` module reads it; the server callable stays the
 * authority for cost, charge and damage.
 */
export interface RepairDronesAbility {
  readonly callable: 'repairWarriorWithDrones' | 'repairGorgoneionWithDrones';
  /** Printed host materials spent by one use. */
  readonly materialsSpent: number;
  /** Printed console limit; one console travels on the `systemId` wire field, more on `systemIds`. */
  readonly maxConsoles: 1 | 2;
}

export type SupplementalVesselKind = 'small-ship' | 'voyage';
export type SupplementalVesselAvailability = 'base-small' | 'approaching-vessel';

export interface SupplementalVesselSystem {
  readonly id: string;
  readonly name: string;
  readonly phase: ShuttleOperationPhase;
  readonly charge: 'reactor';
  readonly effect: string;
  readonly action:
    | {
        readonly status: 'unavailable';
        readonly reason: string;
        readonly followOnPrompts: readonly string[];
      }
    | {
        readonly status: 'live-below';
        readonly reason: string;
      };
}

/**
 * Supplemental registrations keep optional vessels separate from full fleet
 * ships while their role, resources, and live systems are introduced in scope.
 */
export interface SupplementalVessel extends ShipIdentity {
  readonly id: SupplementalVesselId;
  readonly kind: SupplementalVesselKind;
  readonly availability: SupplementalVesselAvailability;
  readonly printedStatistics: PrintedVesselStatistics;
  readonly systems?: readonly SupplementalVesselSystem[];
  readonly repairDrones?: RepairDronesAbility;
}

export type RegisteredVessel = Ship | SupplementalVessel;

export function defineSupplementalVessel(definition: SupplementalVessel): SupplementalVessel {
  return { ...definition };
}

export type ShuttleCapability = 'newspaper-confetti' | 'press-dispatches';

/** GM-controlled craft only become available when the GM enables their owner role. */
export type ShuttleAvailability = 'standard' | 'gm-controlled';

export type ShuttleOperationPhase = 'Team' | 'Coordination' | 'Away mission' | 'Wolf attack';
export type WolfAttackCraftRole = 'battle-table' | 'park-only';
export type WolfBoardingCraftSupport =
  | 'security-teams'
  | 'security-teams+pallas-reroll+fuelled-relocation'
  | 'security-teams+fuelled-relocation';

/** Printed away-mission support, kept distinct from unlisted shuttle abilities. */
export type AwayMissionSupport =
  | { readonly participation: 'not-printed'; readonly bonuses?: never }
  | {
      readonly participation: 'permitted';
      readonly bonuses?: Readonly<Partial<Record<'exploration' | 'searchAndRescue' | 'salvage', number>>>;
    };

/**
 * Printed permissioned-dismantling reward: damage one console on the docked
 * ship, with a ship player's permission, instead of repairing. Engineering
 * craft add materials to the dismantled ship; the Macaw adds Scrap to the
 * Capybara ledger (PC10-C1). The server remains the authority for the grant.
 */
export type ShuttleDismantlingReward =
  | { readonly resource: 'materials'; readonly amount: 3; readonly recipient: 'target-ship' }
  | { readonly resource: 'scrap'; readonly amount: 1; readonly recipient: 'capybara' };

/**
 * Opt-in printed console Repair ability for an engineering shuttle. The shared
 * `consoleRepairAbility` module reads it; the owner role and home ship come
 * from `captainRoleId`, and the server callable stays the authority.
 */
export interface ConsoleRepairAbility {
  readonly callable: 'repairConsolesFromPhilia' | 'repairConsolesFromBlacksmith';
  /** Session ledger that records this craft's repairs in the current cycle. */
  readonly ledger: 'philiaRepairs' | 'blacksmithRepairs';
  readonly maxConsolesPerShip: 2;
  /** A second host ship needs the craft to be fuelled. */
  readonly maxHostShipsPerCycle: 2;
  /**
   * Who may repair: only a player on the owner's console, or any current
   * holder. Mirrors the callable's actor check.
   */
  readonly operator: 'owner-console' | 'current-holder';
  /** Treat a ledger stamped beyond the current cycle as unavailable. */
  readonly rejectsFutureLedgerCycle: boolean;
  /** Player-facing refusal when the current holder, dock or Coordination window no longer authorize repair. */
  readonly authorityRefusal: string;
}

/** Printed operational rule shown in the shared shuttle role workspace. */
export interface ShuttleOperation {
  readonly name: string;
  readonly phase: ShuttleOperationPhase;
  readonly effect: string;
  /** Optional player-facing copy when a printed action remains owned by a later prompt. */
  readonly surfaceEffect?: string;
}

export interface Shuttlecraft {
  readonly id: ShuttleId;
  readonly name: string;
  readonly shortName: string;
  readonly consoleName: string;
  readonly operator: string;
  readonly operatorShort: string;
  readonly vesselType: string;
  readonly description: string;
  readonly captainRoleId: RoleId;
  readonly availability: ShuttleAvailability;
  /** Printed range-combat eligibility; boarding support remains park-only. */
  readonly wolfAttackRole: WolfAttackCraftRole;
  /** Printed boarding ability used by the server to derive host support. */
  readonly boardingSupport?: WolfBoardingCraftSupport;
  readonly consoleClass?: string;
  readonly mark?: string;
  /** The ship-system id that controls launch eligibility, when applicable. */
  readonly launchSystemId?: string;
  readonly capabilities: readonly ShuttleCapability[];
  readonly operations: readonly ShuttleOperation[];
  readonly awayMission?: AwayMissionSupport;
  /** The source-aligned resource IDs a future transfer resolver must allow. */
  readonly cargoTransferTypes?: readonly ResourceId[];
  /** The printed cargo rule shown in the shared shuttle role workspace. */
  readonly cargoTransfer?: string;
  /** Present only on craft whose printed sheet allows permissioned dismantling. */
  readonly dismantlingReward?: ShuttleDismantlingReward;
  /** Present only on craft whose printed sheet has the console Repair operation. */
  readonly consoleRepair?: ConsoleRepairAbility;
  readonly dockingEntrance?: 'press';
  readonly dockingPort?: string;
  readonly initialDocking?: Omit<ShuttleDocking, 'shuttleId'>;
  readonly initialVisit?: Omit<ShuttleVisit, 'shuttleId'>;
}

export function defineShuttle(
  definition: Omit<Shuttlecraft, 'availability' | 'wolfAttackRole' | 'capabilities' | 'operations' | 'initialVisit'> &
    Partial<Pick<Shuttlecraft, 'availability' | 'wolfAttackRole' | 'capabilities' | 'operations' | 'initialVisit'>>,
): Shuttlecraft {
  const initialVisit = definition.initialVisit ?? (definition.initialDocking
    ? {
      id: `${definition.id}-initial-${definition.initialDocking.shipId}-docking`,
      shipId: definition.initialDocking.shipId,
      action: 'docked' as const,
      occurredAt: definition.initialDocking.dockedAt,
    }
    : undefined);
  return {
    availability: 'standard',
    wolfAttackRole: 'park-only',
    capabilities: [],
    operations: [],
    ...definition,
    ...(initialVisit ? { initialVisit } : {}),
  };
}
