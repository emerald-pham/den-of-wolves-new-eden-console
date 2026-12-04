// Types for scripts/pc10-runner-table-choices.mjs (#530). The runners inject the
// compiled app helpers (functions/lib); the Functions tests inject their sources.

export interface PursuitNavigation {
  readonly shipGalacticCoordinates: Readonly<Record<string, string>>;
  readonly pursuitGroups: Readonly<Record<string, number>>;
  readonly pursuitGroupDistances?: Readonly<Record<string, number>>;
}

export interface RunnerFleetGroup {
  readonly id: string;
  readonly vesselIds: readonly string[];
}

/** The app's own helpers the choices read; the runners pass functions/lib, the tests pass functions/src. */
export interface RunnerTableApp {
  readonly STAR_CHART_COORDINATES: readonly string[];
  jumpDistanceBetween(origin: string, destination: string): number | null;
  jumpLengthBetween(origin: string, destination: string): 'short' | 'medium' | 'long' | null;
  jumpFuelCost(shipId: string, length: 'short' | 'medium' | 'long', upgraded: boolean): number;
  organiserSitesForChart(chart: 'A' | 'B' | 'C'): Readonly<Record<string, { readonly code: string }>>;
  adjustPursuitForMovement(navigation: PursuitNavigation, fleetGroups: readonly RunnerFleetGroup[], shipId: string,
    destination: string, chart: 'A' | 'B' | 'C', origin: string, leftPlay?: (shipId: string) => boolean): PursuitNavigation;
  advancePursuitForCycle(navigation: PursuitNavigation, fleetGroups: readonly RunnerFleetGroup[], chart: 'A' | 'B' | 'C',
    leftPlayGroupIds?: ReadonlySet<string>, leftPlay?: (shipId: string) => boolean): PursuitNavigation;
  shipPursuitValue(navigation: PursuitNavigation, group: RunnerFleetGroup, shipId: string): number | undefined;
  isShipInMutiny(record: unknown, unrest: number): boolean;
  parseShipMutiny(value: unknown): unknown;
  shipActionClosureRefusal(raw: unknown, shipId: string): string | undefined;
  fleetGroupLeftPlay(raw: unknown, vesselIds: readonly string[], destroyed?: (shipId: string) => boolean): boolean;
}

/** The session fields the choices read: damage, unrest, mutinies and closures. */
export interface RunnerSessionState {
  readonly shipDamage?: Readonly<Record<string, { readonly destroyed?: boolean } | undefined>>;
  readonly shipUnrest?: Readonly<Record<string, number | undefined>>;
  readonly shipMutinies?: Readonly<Record<string, unknown>>;
  readonly shipActionClosures?: unknown;
}

export interface RunnerCrewRecord {
  readonly escapeState?: { readonly status?: string } | null;
}

export const AVOIDED_SITE_CODES: readonly string[];

export function shipLeftPlay(session: RunnerSessionState, app: RunnerTableApp): (shipId: string) => boolean;

export function shipActionBlocker(
  input: { readonly session: RunnerSessionState; readonly shipId: string; readonly crew?: RunnerCrewRecord | null },
  app: RunnerTableApp,
): string | null;

export function planFuelFerry(
  input: {
    readonly session: RunnerSessionState;
    readonly amount: number;
    readonly source: { readonly shipId: string; readonly crew?: RunnerCrewRecord | null };
    readonly target: { readonly shipId: string; readonly crew?: RunnerCrewRecord | null };
  },
  app: RunnerTableApp,
): { readonly amount: number } | { readonly skipped: string };

export interface EmergencyJumpPlan {
  readonly destination: string | null;
  readonly unanswerable: readonly string[];
  readonly stranded: readonly { readonly groupId: string; readonly shipId: string }[];
  readonly jumps: readonly { readonly groupId: string; readonly shipId: string; readonly origin: string; readonly destination: string }[];
  readonly pursuitAfter: Readonly<Record<string, number>>;
}

export function chooseEmergencyJumps(
  input: {
    readonly navigation: PursuitNavigation;
    readonly fleetGroups: readonly RunnerFleetGroup[];
    readonly eligibleByGroup: Readonly<Record<string, readonly string[]>>;
    readonly chart: 'A' | 'B' | 'C';
    readonly leftPlay: (shipId: string) => boolean;
  },
  app: RunnerTableApp,
): EmergencyJumpPlan;

export interface FleetDestinationChoice {
  readonly destination: string;
  readonly finalPursuit: number;
  readonly reachesLimitAt: number | null;
  readonly stay: { readonly finalPursuit: number; readonly reachesLimitAt: number | null };
}

export function chooseFleetDestination(
  input: {
    readonly navigation: PursuitNavigation;
    readonly fleetGroups: readonly RunnerFleetGroup[];
    readonly shipIds: readonly string[];
    readonly fuel: Readonly<Record<string, number>>;
    readonly upgraded?: Readonly<Record<string, boolean>>;
    readonly cycle: number;
    readonly turnLimit: number;
    readonly chart: 'A' | 'B' | 'C';
    readonly leftPlay: (shipId: string) => boolean;
  },
  app: RunnerTableApp,
): FleetDestinationChoice | null;
