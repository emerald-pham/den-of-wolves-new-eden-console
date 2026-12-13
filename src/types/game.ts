import type { AwayMissionPublicState } from '../lib/awayMissionLifecycleService';
import type { ShipCounterRulingNote, ShipCounterRulingNotes } from '../../functions/src/counterRulingNotes';
export type { ShipCounterRulingNote, ShipCounterRulingNotes };
import type { MaliadesOperationalView } from '../../functions/src/maliadesOperationalView';
/**
 * Shared shapes for the companion console.
 *
 * These are deliberately minimal -- enough to describe a session, its seats and
 * its players -- so that the ~40 interlocking game tables can be added as their
 * own modules under `src/types/` without reshaping the session model.
 */

import type {
  EntityId,
  EntityKind,
  EventId,
  GroupId,
  PlayerId,
  RoleId,
  SeatId,
  SessionId,
  ShuttleId,
  SupplementalVesselId,
  VesselId,
} from './identifiers';
import type { PresidentialElectionProjection, PresidentialOfficesProjection } from './presidentialElection';
import type { ResourceId } from '@/data/resources';
import type { CrisisStateName } from './crisis';

export type {
  AnyEntityId,
  AttackId,
  ConsoleId,
  EntityId,
  EntityKind,
  EntityIdByKind,
  EventId,
  GroupId,
  MissionId,
  PlayerId,
  RoleId,
  SeatId,
  SessionId,
  ShuttleId,
  SupplementalVesselId,
  VesselId,
} from './identifiers';

/** Legacy unqualified ID for data that predates the typed identity boundary. */
export type Id = string;

/** Identity-only contracts for tables that do not yet have persisted models. */
export interface EntityIdentitySnapshot<K extends EntityKind> {
  readonly id: EntityId<K>;
}

export type Group = EntityIdentitySnapshot<'group'>;
export type Mission = EntityIdentitySnapshot<'mission'>;
export type Attack = EntityIdentitySnapshot<'attack'>;
export type Console = EntityIdentitySnapshot<'console'>;

export type AnyEntityIdentitySnapshot = EntityIdentitySnapshot<EntityKind>;

/** ISO-8601 instant, as written by the server. */
export type Timestamp = string;

export type SessionPhase =
  | 'lobby'
  | 'casting'
  | 'briefing'
  | 'active'
  | 'success'
  | 'failure'
  | 'debrief'
  | 'closed'
  | 'retained-empty';

export type SessionChartId = 'A' | 'B' | 'C';
export type SessionExpansionMode = 'base' | 'capybara' | 'none';

/** Public server-owned admission state for the optional Voyage 33-0 vessel. */
export interface Voyage33Admission {
  readonly type: 'voyage-admission';
  readonly sessionId: SessionId;
  readonly id: 'voyage-33-0';
  readonly status: 'admitted';
  readonly crisisId: string;
  readonly crisisRevision: number;
  readonly population: 40_000;
  readonly unrest: 0;
  /** Host selection and resource spending belong to later docking/maintenance paths. */
  readonly hostShipId: null;
  readonly commitments: {
    readonly requiresHostDocking: true;
    readonly hostProvidesResources: true;
    readonly maintenanceSteps: readonly [1, 2, 3, 4];
    readonly maxConsoleCharges: 1;
  };
}

/** Public movement receipt state for admitted Voyage 33-0. */
export interface Voyage33MovementState {
  readonly id: 'voyage-33-0';
  readonly coordinate: GalacticCoordinate;
  readonly revision: number;
  readonly jumpState: Readonly<{
    readonly lastJumpTurn?: number;
    readonly integrityLockedUntil?: Timestamp;
    readonly emergencyJumpUsed?: boolean;
    readonly lastFailureRequestId?: string;
  }>;
}

export type GalacticCoordinate = string;
export type ShipGalacticCoordinates = Readonly<Record<string, GalacticCoordinate>>;

export type ShipNavigationEventType = 'self-jump' | 'ship-jump-away' | 'ship-jump-arrival';

export interface ShipNavigationLogEntry {
  readonly id: EventId;
  /** The ship whose bridge receives this entry. */
  readonly shipId: VesselId;
  readonly type: ShipNavigationEventType;
  readonly origin: GalacticCoordinate;
  readonly destination: GalacticCoordinate;
  /** Present for a notification about another ship's jump. */
  readonly subjectShipId?: VesselId;
  readonly subjectShipName?: string;
  /** A GM relocation is deliberately visible as an error on the moved ship. */
  readonly navigationalError?: boolean;
  readonly occurredAt: Timestamp;
  /** YYYY.DDD.HHMMSS, calculated from the server's UTC clock. */
  readonly stardate: string;
}

export type ShipNavigationLogs = Readonly<Record<string, readonly ShipNavigationLogEntry[]>>;
export type ShipConsoleLocks = Readonly<Record<string, boolean>>;

/** Server-authored history identity; category owners add meaning later. */
export interface SystemHistoryEvent {
  readonly id: string;
  readonly occurredAt: Timestamp;
}

export interface CandidateDiscovery extends SystemHistoryEvent {
  readonly code: 'N' | 'O' | 'P';
  readonly title: string;
  readonly source: 'arrival' | 'scout';
}

/** Facilitator-only Cycle 6 marker; plan guidance and contents stay private. */
export interface CandidatePlanCheckpoint {
  readonly cycle: 6;
  readonly planExists: boolean;
  readonly checkedAt: Timestamp;
}

/** Durable state for one printed system, scoped to the entitled ship. */
export interface SystemHistoryEntry {
  readonly coordinate: GalacticCoordinate;
  readonly discovery?: SystemHistoryEvent;
  readonly candidateDiscovery?: CandidateDiscovery;
  readonly attempts: readonly SystemHistoryEvent[];
  readonly hazards: readonly SystemHistoryEvent[];
  readonly rewards: readonly SystemHistoryEvent[];
  readonly clearedThreats: readonly SystemHistoryEvent[];
  readonly candidateProgress: readonly SystemHistoryEvent[];
}

export type SystemHistoryForShip = Readonly<Record<string, SystemHistoryEntry>>;
export type SystemHistory = Readonly<Record<string, SystemHistoryForShip>>;

export type NewEdenCandidateCode = 'N' | 'O' | 'P';

/** The only candidate identity fields exposed to an entitled fleet member. */
export interface CandidateReveal {
  readonly code: NewEdenCandidateCode;
  readonly title: string;
}

/** A current fleet group's member-safe candidate view, separate from ship history. */
export interface CurrentGroupCandidateRevealProjection {
  readonly groupId: GroupId;
  readonly candidateReveals: readonly CandidateReveal[];
  readonly revision: number;
}

/**
 * Table parity C1: one recalculation of the reader's own part's pursuit score, as a calculation receipt
 * (mirrors `functions/src/navigationProjection.ts` `PursuitGroupChange`).
 */
export interface PursuitGroupChange {
  readonly cause: 'cycle' | 'jump' | 'split';
  readonly scoreBefore: number;
  readonly scoreAfter: number;
  readonly distanceBefore: number;
  readonly distanceAfter: number;
  readonly cycleRise: 0 | 2;
  readonly hold?: 'ion-nebula' | 'no-ship-in-play';
  readonly shipLeftPlay?: true;
  readonly levelFivePlanet?: true;
}

/** Server-owned navigation knowledge for one entitled player/ship view. */
export interface PlayerDiscoveryProjection {
  /** Entitled current group craft IDs only; no private mission identifiers. */
  readonly missionCommittedCraftIds?: readonly string[];
  readonly groupId: GroupId;
  /** Server-owned vessel membership for this player's current fleet group. */
  readonly fleetGroupVesselIds?: readonly VesselId[];
  readonly shipId?: VesselId;
  readonly currentCoordinate?: GalacticCoordinate;
  readonly knownCoordinates: readonly GalacticCoordinate[];
  /** Opaque browser node ID to the coordinates this player is entitled to see. */
  readonly knownSystems: Readonly<Record<string, GalacticCoordinate>>;
  readonly pursuitDistance: number;
  /** Server-owned pursuit value for this member's current fleet group only. */
  readonly pursuitValue?: number;
  /** Table parity C1: this member's own part's last pursuit recalculation. */
  readonly pursuitChange?: PursuitGroupChange;
  /**
   * #655: the printed chart rule changing this member's own group's pursuit now:
   * `holds` while every ship of it is in the Ion Nebula, `no-reduction` while this
   * ship is at the Level 5 Planet. Server-owned.
   */
  readonly pursuitSiteRule?: PursuitSiteRule;
  /**
   * #665: while this member's own ship is at pursuit 10, each system an emergency jump
   * can reach and the pursuit that jump would leave this ship at. Server-owned.
   */
  readonly emergencyJumpDestinations?: readonly EmergencyJumpDestination[];
  readonly navigationLogs: readonly ShipNavigationLogEntry[];
  readonly systemHistory?: SystemHistoryForShip;
  /** Arrival-derived N/O/P identities discovered by this player's current group. */
  readonly candidateReveals?: readonly CandidateReveal[];
  readonly revision: number;
}

export type PursuitSiteRule = 'holds' | 'no-reduction';

/** One system an emergency jump can reach, and the pursuit it would leave the jumping ship at (#665). */
export interface EmergencyJumpDestination {
  readonly coordinate: GalacticCoordinate;
  readonly pursuitValue: number;
}

export interface OrganiserSiteProjection {
  readonly code: string;
  readonly name: string;
  readonly candidate: boolean;
  readonly summary: string;
}

export interface ShipJumpState {
  /** The numbered turn in which this ship last completed a jump. */
  readonly lastJumpTurn?: number;
  /** Server expiry for a bad-coordinate integrity lockout. */
  readonly integrityLockedUntil?: Timestamp;
  readonly emergencyJumpUsed?: boolean;
  readonly lastFailureRequestId?: string;
}

export type ShipJumpStates = Readonly<Record<string, ShipJumpState>>;

export interface ShipJumpTransition {
  readonly id: EventId;
  readonly shipId: VesselId;
  readonly origin: GalacticCoordinate;
  readonly destination: GalacticCoordinate;
  readonly occurredAt: Timestamp;
}

export type ShipJumpTransitions = Readonly<Record<string, ShipJumpTransition>>;

export type AirspaceWindow = 'restricted' | 'open';

/** A server-owned hold freezes the active window, never the client clock. */
export interface TurnTimerPause {
  /** Absent on legacy and deliberate GM emergency holds. */
  readonly reason?: 'empty-session' | 'turn-interstitial';
  readonly window: AirspaceWindow;
  readonly remainingMs: number;
  readonly pausedAt: Timestamp;
}

export interface ShipResourceValues {
  readonly ore: number;
  readonly fuel: number;
  readonly food: number;
  readonly water: number;
  readonly materials: number;
  readonly securityTeams: number;
  readonly scrap?: number;
}
export type ShipResources = Readonly<Record<string, ShipResourceValues>>;

export type VipCardId =
  | 'party-deck'
  | 'spa-deck'
  | 'gaming-deck'
  | 'casino-deck'
  | 'theatre-deck'
  | 'restaurant-deck'
  | 'art-deck'
  | 'family-fun-deck'
  | 'theme-park-deck';
export type VipCardName =
  | 'Party Deck'
  | 'Spa Deck'
  | 'Gaming Deck'
  | 'Casino Deck'
  | 'Theatre Deck'
  | 'Restaurant Deck'
  | 'Art Deck'
  | 'Family Fun Deck'
  | 'Theme Park Deck';

export interface VipCard {
  readonly id: VipCardId;
  readonly name: VipCardName;
  readonly status: 'available' | 'spent';
}

export interface VipHand {
  readonly sessionId: SessionId;
  readonly ownerUid: PlayerId;
  readonly revision: number;
  readonly cards: readonly VipCard[];
}

export type AwayMissionHandPhase =
  | 'awaiting-card-selection'
  | 'discarding'
  | 'assignment-ready'
  | 'assigning'
  | 'assignments-complete'
  | 'facilitator-cards-added'
  | 'resolved'
  | 'complete';

export interface MissionOpportunity {
  readonly type: 'mission-opportunity';
  readonly status: 'available';
  readonly sessionId: SessionId;
  readonly id: string;
  readonly groupId: GroupId;
  readonly chart: SessionChartId;
  readonly coordinate: GalacticCoordinate;
  readonly siteCode: string;
  readonly sourceShipId: VesselId;
  readonly sourceTransitionId: string;
  readonly sourceCycle: number;
}

export interface AwayMissionStartSnapshot {
  readonly type: 'away-mission-start-snapshot';
  readonly sessionId: SessionId;
  readonly opportunityId: string;
  readonly missionId: string;
  readonly groupId: GroupId;
  readonly chart: SessionChartId;
  readonly coordinate: GalacticCoordinate;
  readonly siteCode: string;
  readonly sourceShipId: VesselId;
  readonly sourceTransitionId: string;
  readonly sourceCycle: number;
  readonly missionLeader: Readonly<{ uid: PlayerId; roleId: RoleId }>;
  readonly actorUid: PlayerId;
  readonly instanceId: string;
  readonly requestId: string;
  readonly source: Readonly<{
    readonly assumptionId: 'PC04-A1';
    playerGuide: string;
    facilitatorGuide: string;
    a4CardPack: string;
    ruleId: string;
  }>;
  readonly inputs: Readonly<{
    expectedSetupRevision: number;
    expectedPhaseRevision: number;
    expectedCycle: number;
    /** Source-authorized craft currently available to carry this group to the mission. */
    availableCarrierCraftIds: readonly string[];
    participantSnapshots: readonly Readonly<{
      uid: PlayerId;
      roleId: RoleId;
    }>[];
    missionLeaderUid: PlayerId;
  }>;
  readonly modifiers: readonly string[];
  readonly outcome: string;
  readonly stateDelta: Readonly<Record<string, unknown>>;
  readonly revisions: Readonly<Record<string, unknown>>;
  readonly replay: Readonly<Record<string, unknown>>;
  readonly recovery: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

/** Server-owned metadata used to discover the participant's private hand. */
export interface AwayMissionHandPointer {
  readonly lifecyclePublicState?: AwayMissionPublicState;
  readonly sessionId: SessionId;
  readonly participantUid: PlayerId;
  readonly missionId: string;
  readonly handId: string;
  readonly phase: AwayMissionHandPhase;
  readonly revision: number;
  readonly discarded: boolean;
  readonly groupId?: GroupId;
  readonly chart?: SessionChartId;
  readonly coordinate?: GalacticCoordinate;
  readonly siteCode?: string;
  readonly sourceCycle?: number;
  readonly participantCount?: number;
  readonly missionLeaderUid?: PlayerId;
  readonly missionLeaderRoleId?: RoleId;
}

/** The single mission card visible only to its participant or facilitator. */
export interface AwayMissionHand {
  readonly sessionId: SessionId;
  readonly participantUid: PlayerId;
  readonly missionId: string;
  readonly handId: string;
  readonly cardId: string;
  readonly rank: string;
  readonly suit: 'hearts' | 'diamonds' | 'clubs';
  readonly value: number;
  readonly discarded: boolean;
}

export interface ShipDamageState {
  readonly damagedSystemIds: readonly string[];
  readonly destroyed: boolean;
}

export type ShipDamage = Readonly<Record<string, ShipDamageState>>;

export interface FighterWingCountState {
  readonly count: number;
  readonly revision: number;
}

export type FighterWingCounts = Readonly<Record<string, FighterWingCountState>>;

export interface UnrestAlert {
  readonly shipId: VesselId;
  readonly shipName: string;
  readonly targetGmInstanceIds: readonly string[];
  readonly createdAt: Timestamp;
}

export interface PopulationAlert extends UnrestAlert {
  readonly population: number;
}

export interface MaintenanceCycle {
  readonly step: number;
  readonly revision: number;
  readonly results: Readonly<Record<string, string>>;
  readonly charges: readonly string[];
  readonly refuelled: readonly string[];
  readonly turn?: number;
  readonly rationBonus?: number;
  readonly unrestRolls?: readonly [number, number];
  readonly unrestBeforeCheck?: number;
  readonly startedAt?: Timestamp;
  readonly completedAt?: Timestamp;
  /** Links a damage-causing step to the shared record for the card that was drawn. */
  readonly damageDrawId?: Id;
}

/** Server-owned state for an optional base-game small ship while docked. */
export interface SmallShipMaintenanceCycle {
  readonly step: number;
  readonly revision: number;
  readonly results: Readonly<Record<string, string>>;
  readonly charges: readonly string[];
  readonly turn?: number;
  readonly rationBonus?: number;
  readonly chargingSkipped?: boolean;
  readonly startedAt?: Timestamp;
  readonly completedAt?: Timestamp;
}

export type SmallShipId = 'gorgoneion' | 'capybara-small' | 'warrior' | 'vulcan';

export interface ShipMutinyState {
  readonly status: 'active' | 'resolved';
  readonly revision: number;
  readonly triggerUnrest: number;
  readonly triggeredAt: string;
  readonly reduction?: number;
  readonly recoveryRequestId?: string;
  readonly recoveredAt?: string;
}

export interface SmallShipState {
  readonly id: SmallShipId;
  readonly hostShipId: VesselId | null;
  readonly dockingRevision: number;
  readonly population: number;
  readonly unrest: number;
  readonly mutiny?: ShipMutinyState;
  readonly cycle: SmallShipMaintenanceCycle;
}

/** Public six-resource cargo ledger for the admitted base small-ship Capybara. */
export interface BaseCapybaraCargoState {
  readonly revision: number;
  readonly inventory: Readonly<{
    securityTeams: number;
    ore: number;
    fuel: number;
    food: number;
    water: number;
    materials: number;
  }>;
}

/** Server-owned maintenance state for the admitted Voyage 33-0 vessel. */
export interface Voyage33MaintenanceState {
  readonly id: 'voyage-33-0';
  readonly hostShipId: VesselId | null;
  readonly dockingRevision: number;
  readonly population: number;
  readonly unrest: number;
  readonly mutiny?: ShipMutinyState;
  readonly cycle: SmallShipMaintenanceCycle;
}

export interface PressDispatch {
  readonly id: string;
  readonly text: string;
}

export interface PressDispatchState {
  readonly dispatches: readonly PressDispatch[];
  readonly revision: number;
}

export type FleetTickerSource = 'automatic' | 'admiral' | 'press';
export type FleetTickerTone = 'danger' | 'normal';
export type FleetTickerGap = 'standard' | 'long';

export interface FleetTickerMessage {
  readonly id: string;
  readonly sequence: number;
  readonly source: FleetTickerSource;
  readonly priority: number;
  readonly text: string;
  readonly tone: FleetTickerTone;
  readonly gap: FleetTickerGap;
  readonly sourceId?: string;
  readonly passCount?: number;
  /** Server expiry for finite notices; visual tails may finish after this deadline. */
  readonly expiresAt?: Timestamp;
  readonly createdAt: Timestamp;
}

export interface FleetTickerDismissal {
  readonly id: string;
  readonly sequence: number;
  readonly revision: number;
  readonly dismissedAt: Timestamp;
}

export interface FleetTickerState {
  readonly revision: number;
  readonly nextSequence: number;
  readonly replayCursor: number;
  readonly current: FleetTickerMessage | null;
  readonly queued: readonly FleetTickerMessage[];
  readonly draining: readonly FleetTickerMessage[];
  readonly dismissed: readonly FleetTickerDismissal[];
}

/** Facilitator-only marker for the approximate first Wolf-attack window. */
export type WolfAttackWindowStatus = 'due' | 'resolved' | 'deferred';
export type WolfAttackThreatSiteCode = 'L' | 'M' | 'P' | 'commander';

export interface WolfAttackWindow {
  readonly status: WolfAttackWindowStatus;
  /** The numbered turn in which the facilitator should handle this window. */
  readonly turn: number;
  readonly revision: number;
  readonly targetGroupId?: GroupId;
  readonly threatSiteCode?: WolfAttackThreatSiteCode;
  readonly threatSourceId?: string;
}

/** Facilitator-only Wolf preparation; combat outcomes remain server-owned by later prompts. */
export type WolfAttackTargetMode = 'manual' | 'pre-rolled';
export type WolfAttackPreparationModifierId =
  | 'wolf-commander-target-reroll'
  | 'aegis-command-and-control'
  | 'gorgoneion-force-field-projector'
  | 'enriched-warheads'
  | 'pallas-boarding-rerolls'
  | 'chepu-boarding-support'
  | 'engineering-service-shuttle-support'
  | 'aegis-boarding-rerolls'
  | 'rosal-militia-leader'
  | 'wolf-commander-boarding-lead';

export interface WolfAttackPreparationTargetAssignment {
  readonly cardIndex: number;
  readonly targetShipId: string;
}

export type WolfAttackTargetId =
  | 'aegis' | 'dione' | 'icebreaker' | 'quellon' | 'shepherd' | 'refinery-124' | 'capybara';

export interface WolfAttackPreparation {
  readonly turn: number;
  readonly revision: number;
  readonly shipIds: readonly string[];
  readonly targetMode: WolfAttackTargetMode;
  readonly targetAssignments: readonly WolfAttackPreparationTargetAssignment[];
  readonly modifiers: readonly WolfAttackPreparationModifierId[];
  readonly notes: string;
}

export interface WolfAttackDoctorMitigation {
  readonly shipId: string;
  readonly casualtiesBefore: number;
  readonly casualtiesAfter: number;
  readonly casualtiesPrevented: number;
  readonly foodSpent: number;
  readonly waterSpent: number;
}

export interface WolfAttackAftermathLedger {
  readonly doctor?: Readonly<{
    action: 'doctor';
    actorUid: string;
    actorRoleId: 'doctor';
    turn: number;
    selectedShipIds: readonly string[];
    mitigated: readonly WolfAttackDoctorMitigation[];
    committedAt: string;
  }>;
  readonly warriorSalvage?: Readonly<{
    action: 'warrior-salvage';
    actorUid: string;
    actorRoleId: 'warrior-captain';
    turn: number;
    hostShipId: string;
    damageDice: readonly number[];
    materialsGained: number;
    committedAt: string;
  }>;
  readonly scrapClaims?: Readonly<Record<string, Readonly<{
    shuttleId: 'macaw' | 'boa';
    actorUid: string;
    actorRoleId: 'capybara-captain' | 'capybara-recycler';
    requestId: string;
    scrap: 1;
    committedAt: string;
  }>>>;
}

/** GM-only attack view, including its private calculation and audit inputs. */
export interface WolfAttackDeclarationState {
  readonly status: 'declared' | 'resolved';
  readonly turn: number;
  readonly attackNumber?: number;
  readonly previousAttackId?: string;
  readonly carryover?: Readonly<{
    sourceAttackId: string;
    sourceTurn: number;
    sourceInstanceIds: readonly string[];
    rosterInstanceIds: readonly string[];
  }>;
  readonly revision: number;
  readonly preparationRevision: number;
  readonly currentStep: 'targeting' | 'long-range' | 'medium-range' | 'short-range' | 'boarding' | 'resolved';
  readonly deadlineAt: string;
  readonly airspaceLocked: boolean;
  readonly parkingReleaseCondition?: 'normal-movement-reopened';
  readonly parkedCraftIds: readonly string[];
  readonly launchedCraftIds: readonly string[];
  readonly attackId?: string;
  readonly preparation?: WolfAttackPreparation;
  readonly calculationReceipt?: unknown;
  readonly aftermath?: WolfAttackAftermathLedger;
  readonly forceFieldChoice?: WolfForceFieldPrivateStatus;
  readonly decisionSummary?: WolfAttackDecisionSummary;
  /** #611: why an automatic attack step is held, while it is the current revision. */
  readonly resolutionBlocker?: WolfAttackResolutionBlocker;
  /** #596 round 2 (review S2): the facilitator's table settlement of this attack's boarding. */
  readonly boardingSettlement?: WolfBoardingSettlementRecord;
  /** #596 (0.6.2): what holds the current pending range, read from the server's note beside the summary. */
  readonly rangeHold?: WolfRangeHold;
  /**
   * #596 (range-wait review N3): committed support at the current range whose
   * hits the Battle Sheet operator assigns, because it has no fixed target.
   */
  readonly rangeSupportAssignments?: readonly WolfRangeAssignedSupportSourceId[];
  /**
   * #596 (range-wait re-check R-N3): each committed range where the AEGIS
   * weapons fired, with the hits their locked dice scored.
   */
  readonly aegisWeaponsFired?: readonly Readonly<{ range: WolfAttackRange; hits: number }>[];
  readonly memberResults?: readonly unknown[];
  /**
   * #596 (596-A3): boarding locked AEGIS defence dice and no AEGIS reroll is
   * recorded yet, so boarding waits for the Battle Sheet operator (R2).
   */
  readonly pendingAegisBoardingReroll?: Readonly<{ lockedDice: number }>;
}

/** Support whose range hits the AEGIS Battle Sheet operator assigns (#596). */
export type WolfRangeAssignedSupportSourceId = 'highwall' | 'gorgoneion-missile-array' | 'aegis-alpha-wing' |
  'aegis-bravo-wing' | 'pdf-escort-wing';

export interface WolfAttackResolutionBlocker {
  readonly revision: number;
  readonly turn: number;
  readonly step?: 'targeting' | 'boarding';
  readonly message: string;
  readonly remedy?: string;
  /** #596 (596-A9): a boarding hold the facilitator may settle at the table. */
  readonly cause?: 'boarding-stored-record';
  /** #596 (596-A9): every boarded ship the settlement gives a result for, with the craft docked at it. */
  readonly settlementTargets?: readonly WolfBoardingSettlementTarget[];
}

/** #596 (596-A9): one boarded ship of a settleable boarding hold. */
export interface WolfBoardingSettlementTarget {
  readonly targetShipId: string;
  /** The parties that boarded it, the Wolf Commander's two included. */
  readonly boardingParties: number;
  readonly craftIds: readonly string[];
  /** #596 round 2 (review MF2, MF3): the ship, then each offered craft, with its counts and bounds. */
  readonly holders: readonly WolfBoardingSettlementHolder[];
}

/**
 * #596 round 2 (review MF2, MF3): one holder a settlement sets: its teams aboard now and committed (null where the
 * record cannot be read), the Security Teams after the server accepts, and every committed team back aboard.
 */
export interface WolfBoardingSettlementHolder {
  readonly kind: 'ship' | 'craft';
  readonly id: string;
  readonly teamsNow: number | null;
  readonly committed: number | null;
  readonly min: number;
  readonly max: number;
  readonly allReturned: number | null;
  /** False where a record the bounds need cannot be read, so the server accepts up to 99. */
  readonly bounded: boolean;
}

/** #596 round 2 (review S2): the facilitator's stored table settlement, for the facilitator's receipt. */
export interface WolfBoardingSettlementRecord {
  readonly attackId: string;
  readonly turn: number;
  readonly actorUid: string;
  readonly reason: string;
  readonly settledAt: string;
  readonly replacedHeldDraw: boolean;
  readonly targets: readonly Readonly<{
    targetShipId: string;
    boardingParties: number;
    survivingBoardingParties: number;
    damage: number;
    militiaLeaderKilled: boolean;
    /** Each holder's Security Teams: `before` is every committed team back aboard, null where it cannot be read. */
    holders: readonly Readonly<{
      kind: 'ship' | 'craft'; id: string; committed: number | null; before: number | null; after: number;
      bounded: boolean;
    }>[];
  }>[];
}

/** #596 (risk review S4b): a craft's Security Teams in the current Wolf attack's boarding defence. */
export interface ShuttleBoardingDefenceNotice {
  readonly attackId: string;
  readonly turn: number;
  /** The boarded ship the craft was docked at. */
  readonly shipId: string;
  readonly committed: number;
  readonly status: 'committed' | 'resolved' | 'settled';
  readonly lost?: number;
  readonly returned?: number;
  /** The craft's Security Teams after the boarding; null when they could not be read. */
  readonly securityTeamsAfter?: number | null;
  readonly updatedAt: string;
}

export interface WolfForceFieldPrivateStatus {
  readonly status: 'pending' | 'selected' | 'passed' | 'unavailable';
  readonly turn: number;
  readonly revision: number;
  readonly configuredCaptainUid?: string;
  readonly hostShipId?: string;
  readonly dockingRevision?: number;
  readonly fleetGroupId?: string;
  readonly targetShipId?: WolfAttackTargetId | null;
  readonly actorUid?: string;
  readonly requestId?: string;
  readonly committedAt?: string;
  readonly unavailableReason?: 'no-current-captain' | 'ambiguous-current-captain' |
    'gorgoneion-not-admitted' | 'projector-not-ready' | 'captain-berth-unavailable';
  readonly determinedAt?: string;
}

/**
 * #596 (0.6.2): a support role a range reads one current holder for. A replacement role settles each one but the
 * Gorgoneion Captain (0.6.3), which is itself a replacement role.
 */
export type WolfRangeSupportRoleId = 'icebreaker-miner' | 'capybara-recycler' | 'refinery-124-pdf-colonel' |
  'dione-engineer' | 'gorgoneion-captain';

/** #596 (0.6.2): a support state a range reads before it can resolve. */
export type WolfRangeHeldStateId = 'maliades' | 'pdf-escort-fighter-wing' | 'aegis-fighter-wings';

/**
 * #596 (0.6.2, the 0.6.1 review's N3, B4 and R2-N2): what holds a pending Wolf range: a support choice record or
 * the AEGIS maintenance record that does not read, a support state that does not read, or a support role two or
 * more current players hold.
 */
export type WolfRangeHold = Readonly<{ range: WolfAttackRange } & (
  | { reason: 'support-record-unreadable' }
  | { reason: 'aegis-maintenance-unreadable' }
  | { reason: 'support-state-unreadable'; sourceId: WolfRangeHeldStateId }
  | { reason: 'support-holder-ambiguous'; roleId: WolfRangeSupportRoleId;
    holders: readonly Readonly<{ uid: string; connected: boolean }>[] }
  /** 0.6.3 (release security review N1): each player whose escape record does not read. */
  | { reason: 'escape-record-unreadable'; holders: readonly Readonly<{ uid: string; connected: boolean }>[] }
  /** 0.6.3 (#596 item 4): a launched craft or wing whose launch choice is missing or does not match. */
  | { reason: 'support-launch-unrecorded'; sourceId: 'fighter-wing-alpha' | 'fighter-wing-bravo' |
    'pdf-escort-fighter-wing' | 'maliades' }
  /** 0.6.3 (#596 item 4): a launched Maliades with no custody entry. */
  | { reason: 'support-custody-missing'; sourceId: 'maliades' }
  /** 0.6.3 (#596 item 4): a support choice that no longer matches its holder, host or source. */
  | { reason: 'support-choice-mismatch'; sourceId: 'highwall' | 'gorgoneion-missile-array' | 'boa' }
  /** 0.6.3 (#596 item 4): the AEGIS damage or upgrade record the range reads. */
  | { reason: 'aegis-damage-unreadable' } | { reason: 'aegis-upgrades-unreadable' }
)>;

/** #596 (0.6.1): a craft or weapon whose holder a Wolf range can wait for. */
export type WolfRangeWaitingSourceId = 'highwall' | 'gorgoneion-missile-array' | 'boa' | 'fighter-wing-alpha' |
  'fighter-wing-bravo' | 'pdf-escort-fighter-wing' | 'maliades';

export interface WolfAttackDecisionSummary {
  /**
   * #628: who operates the AEGIS Battle Sheet: the seated Executive Officer,
   * or the Admiral while no Executive Officer is seated.
   */
  readonly battleSheetOperator?: 'executive-officer' | 'admiral';
  readonly enrichedWarheads?: Readonly<{
    status: 'pending' | 'enriched' | 'passed' | 'unavailable';
    actors: readonly WolfAttackDecisionActor[];
  }>;
  readonly commander: Readonly<{
    status: 'pending' | 'committed' | 'no-commander' | 'unavailable' | 'waiting-for-force-field';
    actors: readonly WolfAttackDecisionActor[];
    reason?: 'no-configured-commander' | 'waiting-for-force-field' | 'missing-targeting-receipt';
    completionRevision?: number;
  }>;
  readonly commandAndControl: Readonly<{
    status: 'pending' | 'redirected' | 'passed' | 'unavailable' | 'not-needed' |
      'waiting-for-commander' | 'waiting-for-force-field';
    actors: readonly WolfAttackDecisionActor[];
    reason?: 'no-configured-executive-officer' | 'executive-officer-disconnected' |
      'no-current-executive-officer' | 'waiting-for-commander' | 'waiting-for-force-field' |
      'no-targets' | 'uncharged' | 'damaged' | 'damage-unknown' |
      'no-configured-admiral' | 'no-current-admiral' | 'admiral-disconnected' |
      /** #655: AEGIS is in the other part of a split fleet. */
      'aegis-in-other-part';
  }>;
  readonly forceField: Readonly<{
    status: 'pending' | 'selected' | 'passed' | 'unavailable' | 'not-needed';
    actor?: WolfAttackDecisionActor;
    reason?: WolfForceFieldPrivateStatus['unavailableReason'] | 'not-recorded';
    targetShipId?: WolfAttackTargetId | null;
  }>;
  readonly range?: Readonly<{
    range: WolfAttackRange;
    status: 'pending' | 'targets-required' | 'committed' | 'passed' | 'unavailable' | 'auto-passed';
    actors: readonly WolfAttackDecisionActor[];
    actionCount?: number;
    selectedActionCount?: number;
    reason?: 'automatic-progress-pending' | 'no-configured-executive-officer' | 'no-configured-admiral' |
      'no-current-executive-officer' | 'no-current-admiral' | 'malformed-current-range' | 'aegis-in-other-part' |
      /** #635: the dice were locked by someone who no longer operates the Battle Sheet. */
      'lock-holder-not-operator' |
      /** #635 (R3-S1): a seated operator who is away or offline still holds the locked dice. */
      'lock-holder-away' |
      /** #596: a range with no AEGIS dice waits for the operator to aim the support weapons. */
      'support-targets-pending' |
      /** #596 (0.6.1): a range with no AEGIS dice waits for support holders to make their own choices. */
      'support-choices-pending' |
      /** #596 (0.6.1): a support choice record the server cannot read holds the range. */
      'support-record-unreadable' |
      /** #596 (0.6.2): the AEGIS maintenance record, a support state, or a shared support role holds the range. */
      'aegis-maintenance-unreadable' | 'support-state-unreadable' | 'support-holder-ambiguous' |
      /** #596 (0.6.3): an escape record, a launch choice, craft custody, a support choice or an AEGIS record. */
      'escape-record-unreadable' | 'support-launch-unrecorded' | 'support-custody-missing' |
      'support-choice-mismatch' | 'aegis-damage-unreadable' | 'aegis-upgrades-unreadable';
    /** #596 (0.6.1): with 'support-choices-pending', each holder the range waits for and their craft or weapon. */
    supportHolders?: readonly Readonly<{ uid: string; connected: boolean; sourceId: WolfRangeWaitingSourceId }>[];
  }>;
  readonly boarding?: Readonly<{
    status: 'pending' | 'resolved';
    /** The server could not read a well-formed Wolf combat roster for this attack. */
    reason?: 'malformed-combat-roster';
    targets: readonly Readonly<{
      targetShipId: WolfAttackTargetId;
      status: 'pending' | 'committed' | 'unavailable';
      actors: readonly WolfAttackDecisionActor[];
      boardingParties: number;
      securityTeams?: number;
      reason?: 'no-current-crew-actor';
    }>[];
  }>;
}

export interface WolfAttackDecisionActor {
  readonly uid: string;
  /** Fresh server presence as of the last decision-summary reconciliation. */
  readonly connected: boolean;
}

/** Stable member-safe Wolf-attack endpoint; private dice and composition never cross this shape. */
export interface WolfAttackMemberResult {
  /** `targeting` carries only a targeting choice lost to a lapse (#596). */
  readonly range: 'long' | 'medium' | 'short' | 'boarding' | 'targeting';
  readonly sourceId: string;
  readonly targetId: string | null;
  readonly bearing: number | null;
  readonly contactReference: string;
  readonly effect: string;
  readonly outcome: Readonly<Record<string, number | boolean | string | null>>;
  readonly serverTime: string;
}

export interface WolfAttackMemberView {
  readonly type: 'wolf-attack-member-view';
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly status: 'declared' | 'resolved';
  readonly phase: 'active';
  readonly currentStep: 'targeting' | 'long-range' | 'medium-range' | 'short-range' | 'boarding' | 'resolved';
  readonly range: 'long' | 'medium' | 'short' | null;
  readonly deadlineAt: string;
  readonly serverTime: string;
  readonly visibility: 'members';
  /** #628 review R3: the console the server lets operate the AEGIS Battle Sheet, while declared. */
  readonly battleSheetOperator?: 'executive-officer' | 'admiral';
  /** Aggregate only; never disclose surviving Wolf classes, IDs, or targets. */
  readonly remainingThreatCount?: number;
  readonly returningThreatCount?: number;
  readonly redaction: readonly [
    'composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state',
  ];
  readonly results: readonly WolfAttackMemberResult[];
  /** #596: lapse lines older tabs cannot read (no target, or at Targeting); they drop this field. */
  readonly lapseResults?: readonly WolfAttackMemberResult[];
  /** #659 E5: the Wolf ship cards, published to the attacked part while declared; targetless before Targeting (N5). */
  readonly contacts?: readonly WolfAttackMemberContact[];
  /** #659 C3-L: the faces of each range locked so far, while declared; never before a lock. */
  readonly lockedDice?: readonly WolfAttackMemberLockedRange[];
}

export type WolfAttackContactDestructionEffect =
  | Readonly<{ kind: 'no-effect' }>
  | Readonly<{ kind: 'target-damage'; amount: number }>
  | Readonly<{ kind: 'cannot-take-damage' }>;

export interface WolfAttackMemberContact {
  readonly contactId: string;
  readonly wolfShipId: string;
  /** Absent on every card before Targeting, while the Force Field is chosen (batch D N5). */
  readonly targetShipId?: string;
  readonly damageCapacity: number;
  readonly damageLeft: number;
  readonly destroyed: boolean;
  readonly rangeEffect?: Readonly<{ canBeDamaged: boolean; ifDestroyed: WolfAttackContactDestructionEffect }>;
}

export interface WolfAttackMemberLockedRoll {
  readonly actionId: string;
  readonly sourceId: string;
  readonly faces: readonly number[];
  readonly hits: number;
  readonly damagePerHit: number;
}

export interface WolfAttackMemberLockedRange {
  readonly range: 'long' | 'medium' | 'short';
  readonly dice: readonly WolfAttackMemberLockedRoll[];
}

export type WolfAttackRange = 'long-range' | 'medium-range' | 'short-range';

/** #659 E4: a range action as the operator chooses it, with its dice or fixed damage. */
export type WolfRangeActionOption = Readonly<{
  actionId: string;
  sourceId: string;
  range: WolfAttackRange;
  dice?: Readonly<{ count: number; successAt: number; damagePerHit: number }>;
  fixedDamage?: number;
  maxTargets?: number;
}>;

/** #659 E4: why an AEGIS Battle Sheet weapon is not offered now. */
export type WolfRangeWeaponUnavailable = Readonly<{
  sourceId: 'aegis-missile-launchers' | 'aegis-point-defence-lasers';
  reason: 'no-action-at-range' | 'uncharged' | 'damaged' | 'destroyed';
}>;

/** Executive Officer-only safe range view; it contains no dice faces or force composition. */
export interface WolfRangeActionChoiceView {
  readonly type: 'wolf-range-action-choice-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly currentStep: WolfAttackRange;
  readonly range: WolfAttackRange;
  readonly choiceStatus: 'pending' | 'targets-required' | 'committed';
  readonly deadlineAt: string;
  readonly eligibleActions: readonly WolfRangeActionOption[];
  /** #659 E4: absent from an older server. */
  readonly unavailableWeapons?: readonly WolfRangeWeaponUnavailable[];
  readonly hitSlots: readonly Readonly<{ actionId: string; count: number; damagePerHit?: number }>[];
  readonly contacts: readonly Readonly<{
    contactId: string; targetShipId: string; available: boolean; requiredCoverageDamage?: number | null;
  }>[];
}

export type WolfRangeActionChoiceReadResult = WolfRangeActionChoiceView | Readonly<{
  type: 'wolf-range-action-choice-unavailable';
  sessionId: string;
  reason: 'not-in-range' | 'waiting';
}>;

export interface WolfRangeActionChoiceResult {
  readonly status: 'committed';
  readonly type: 'wolf-range-action-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly range: WolfAttackRange;
  readonly currentStep: 'targeting' | 'long-range' | 'medium-range' | 'short-range' | 'boarding' | 'resolved';
  readonly choiceStatus: 'targets-required' | 'passed';
  readonly hitSlots: readonly Readonly<{ actionId: string; count: number; damagePerHit?: number }>[];
}

export type WolfRangeSupportSourceId = 'highwall' | 'gorgoneion-missile-array' | 'boa';

export interface WolfRangeSupportActionChoiceView {
  readonly type: 'wolf-range-support-action-choice-view';
  readonly sessionId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly range: WolfAttackRange;
  readonly sourceId: WolfRangeSupportSourceId;
  readonly actorRoleId: string;
  readonly choiceStatus: 'pending' | 'used' | 'passed';
  readonly eligible: boolean;
  readonly actionAvailable: boolean;
  readonly scrapAvailable?: number;
  readonly deadlineAt: string;
  readonly contacts: readonly Readonly<{ contactId: string; targetShipId: string; available: boolean }>[];
}

export interface WolfRangeSupportActionChoiceResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'wolf-range-support-action-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly range: WolfAttackRange;
  readonly sourceId: WolfRangeSupportSourceId;
  readonly choiceStatus: 'used' | 'passed';
  readonly actionCount: number;
}

export interface WolfRangeTargetAssignmentResult {
  readonly status: 'committed';
  readonly type: 'wolf-range-target-assignment';
  readonly sessionId: string;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly fromStep: WolfAttackRange;
  readonly currentStep: 'medium-range' | 'short-range' | 'boarding';
  readonly committedContacts: number;
}

export interface WolfForceFieldChoiceView {
  readonly type: 'wolf-force-field-choice-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly attackId: string;
  readonly hostShipId: string;
  readonly dockingRevision: number;
  readonly fleetGroupId: string;
  readonly choiceStatus: 'pending' | 'selected' | 'passed';
  readonly targetShipIds: readonly WolfAttackTargetId[];
  readonly targetShipId?: WolfAttackTargetId | null;
  readonly deadlineAt: string;
}

export type WolfForceFieldChoiceReadResult = WolfForceFieldChoiceView | Readonly<{
  type: 'wolf-force-field-choice-unavailable';
  sessionId: string;
  reason: 'no-current-captain' | 'ambiguous-current-captain' | 'gorgoneion-not-admitted' |
    'projector-not-ready' | 'captain-berth-unavailable';
}>;

export interface WolfForceFieldChoiceResult {
  readonly status: 'committed';
  readonly type: 'wolf-force-field-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly targetShipId: WolfAttackTargetId | null;
  readonly choiceStatus: 'selected' | 'passed';
  readonly currentStep: 'targeting';
}

export interface WolfBoardingDefenceChoiceView {
  readonly type: 'wolf-boarding-defence-choice-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly targetShipId: WolfAttackTargetId;
  readonly boardingParties: number;
  readonly availableSecurityTeams: number;
  readonly choiceStatus: 'pending' | 'committed';
  readonly chosenSecurityTeams?: number;
  /** #596: craft docked at this ship that carry Security Teams the crew may add; absent when none. */
  readonly dockedCraftSecurityTeams?: readonly Readonly<{ shuttleId: string; securityTeams: number }>[];
  /** #596 review N1: the craft records cannot be read, so only the ship's own teams are offered; absent otherwise. */
  readonly craftSecurityTeamsUnavailable?: true;
  readonly deadlineAt: string;
}

export type WolfBoardingDefenceChoiceReadResult = WolfBoardingDefenceChoiceView | Readonly<{
  type: 'wolf-boarding-defence-choice-unavailable';
  sessionId: string;
  reason: 'no-boarders' | 'not-your-choice';
}>;

export interface WolfBoardingDefenceChoiceResult {
  readonly status: 'committed';
  readonly type: 'wolf-boarding-defence-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly targetShipId: WolfAttackTargetId;
  readonly securityTeams: number;
  /** #596: teams committed from each docked craft; absent when none. */
  readonly craftSecurityTeams?: Readonly<Record<string, number>>;
  readonly currentStep: 'boarding';
}

export type WolfFighterLaunchChoiceStatus = 'launched' | 'passed' | 'unavailable';
export type WolfFighterLaunchChoiceSourceId =
  | 'fighter-wing-alpha'
  | 'fighter-wing-bravo'
  | 'pdf-escort-fighter-wing'
  | 'maliades';

export interface WolfFighterLaunchChoiceResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'wolf-fighter-launch-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly attackId: string;
  readonly sourceId: WolfFighterLaunchChoiceSourceId;
  readonly turn: number;
  readonly revision: number;
  readonly choiceStatus: 'passed';
}

export type WolfBoardingSpecialChoiceCommand =
  | Readonly<{ kind: 'commander'; targetShipId: WolfAttackTargetId | null }>
  | Readonly<{ kind: 'relocation'; craftId: 'pallas' | 'chepu'; targetShipId: WolfAttackTargetId | null;
      expectedControlRevision: number }>
  | Readonly<{ kind: 'militia'; targetShipId: WolfAttackTargetId; militiaDoubleTeams: boolean;
      militiaFrontLineDice: number }>
  | Readonly<{ kind: 'reroll'; source: 'aegis' | 'pallas'; targetShipId: WolfAttackTargetId;
      dieIndexes: readonly number[] }>
  | Readonly<{ kind: 'commander-ruling'; targetShipId: WolfAttackTargetId; rulingText: string }>;

export type WolfBoardingSpecialChoiceView = Readonly<{
  type: 'wolf-boarding-special-choice-view'; sessionId: string; turn: number; revision: number;
  choice:
    | Readonly<{ kind: 'commander'; targets: readonly Readonly<{
        targetShipId: WolfAttackTargetId; boardingParties: number;
      }>[] }>
    | Readonly<{ kind: 'relocation'; craftId: 'pallas' | 'chepu'; currentHostId: WolfAttackTargetId;
        fuelled: boolean; controlRevision: number; legalHostIds: readonly WolfAttackTargetId[] }>
    | Readonly<{ kind: 'militia'; targetShipId: WolfAttackTargetId; boardingParties: number;
        availableSecurityTeams: number; selectedSecurityTeams: number; maxFrontLineDice: number;
        doubleDiceAvailable: boolean }>
    | Readonly<{ kind: 'reroll'; source: 'aegis' | 'pallas'; targetShipId: WolfAttackTargetId;
        dice: readonly Readonly<{ targetShipId: WolfAttackTargetId; dieIndex: number; value: number }>[];
        alreadyRerolled: readonly Readonly<{ targetShipId: WolfAttackTargetId; dieIndex: number }>[];
        maxRerolls: 3 }>
    | Readonly<{ kind: 'commander-ruling'; targetShipId: WolfAttackTargetId;
        condition: 'All Commander-led Wolf Boarding Parties were destroyed.' }>;
}>;

/** The reader's own committed boarding shuttle relocation for the current attack cycle. */
export type WolfBoardingCommittedRelocation = Readonly<{
  turn: number; craftId: 'pallas' | 'chepu';
  selectedHostId: WolfAttackTargetId | null; hostShipId: WolfAttackTargetId;
}>;

export type WolfBoardingSpecialChoiceReadResult = WolfBoardingSpecialChoiceView | Readonly<{
  type: 'wolf-boarding-special-choice-unavailable'; sessionId: string;
  reason: 'not-your-choice' | 'automatic-progress-pending' | 'no-special-choice';
  committedRelocation?: WolfBoardingCommittedRelocation;
}>;

export interface WolfBoardingSpecialChoiceResult {
  readonly status: 'committed';
  readonly type: 'wolf-boarding-special-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly currentStep: 'boarding';
  readonly choiceKind: WolfBoardingSpecialChoiceCommand['kind'];
  readonly rerolledValues?: readonly number[];
}

export type DioneMaliadesLaunchReason =
  | 'waiting'
  | 'uncharged'
  | 'damaged'
  | 'destroyed'
  | 'already-launched'
  | 'passed';

export interface DioneMaliadesLaunchView {
  readonly type: 'dione-maliades-launch-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly launched: boolean;
  readonly eligible: boolean;
  readonly choiceStatus?: WolfFighterLaunchChoiceStatus;
  readonly reason?: DioneMaliadesLaunchReason;
}

export interface DioneMaliadesLaunchResult extends DioneMaliadesLaunchView {
  readonly status: 'committed' | 'replayed';
  readonly requestId: string;
}

export type PdfEscortWingLaunchReason =
  | 'waiting'
  | 'uncharged'
  | 'damaged'
  | 'destroyed'
  | 'no-fighters'
  | 'already-launched'
  | 'passed';

export interface PdfEscortWingLaunchView {
  readonly type: 'pdf-escort-wing-launch-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly wingRevision: number;
  readonly launched: boolean;
  readonly eligible: boolean;
  readonly choiceStatus?: WolfFighterLaunchChoiceStatus;
  readonly reason?: PdfEscortWingLaunchReason;
}

export interface PdfEscortWingLaunchResult extends PdfEscortWingLaunchView {
  readonly status: 'committed' | 'replayed';
  readonly requestId: string;
}

export type AegisFighterWingLaunchReason =
  | 'waiting' | 'uncharged' | 'damaged' | 'destroyed' | 'no-fighters' | 'already-launched' | 'passed';

export interface AegisFighterWingLaunchView {
  readonly type: 'aegis-fighter-wing-launch-view';
  readonly sessionId: string;
  readonly wingId: 'fighter-wing-alpha' | 'fighter-wing-bravo';
  readonly turn: number;
  readonly attackId: string;
  readonly revision: number;
  readonly wingRevision: number;
  readonly fighters: number;
  readonly launched: boolean;
  readonly eligible: boolean;
  readonly choiceStatus?: WolfFighterLaunchChoiceStatus;
  readonly reason?: AegisFighterWingLaunchReason;
}

export interface AegisFighterWingLaunchResult extends AegisFighterWingLaunchView {
  readonly status: 'committed' | 'replayed';
  readonly requestId: string;
}

export type WolfFighterRangeSourceId = 'fighter-wing-alpha' | 'fighter-wing-bravo';
export type WolfFighterMediumChoice = Readonly<{
  fighterIndex: number;
  targetInstanceId: string;
}> & (
  | Readonly<{ kind: 'attack' }>
  | Readonly<{ kind: 'target-shift'; shift: -1 | 1 }>
);

export interface WolfFighterRangeActionView {
  readonly type: 'wolf-fighter-range-action-view';
  readonly sessionId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly wingId: WolfFighterRangeSourceId;
  readonly wingLabel: string;
  readonly range: 'medium-range' | 'short-range';
  readonly choiceStatus: 'pending' | 'committed';
  readonly fighters: readonly Readonly<{ fighterIndex: number }>[];
  readonly targets: readonly Readonly<{ instanceId: string; label: string; targetNumber: number }>[];
  readonly launched: boolean;
  readonly selectedFighterIndexes?: readonly number[];
}

export interface WolfFighterRangeActionResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'wolf-fighter-range-action-choice';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly range: 'medium-range' | 'short-range';
  readonly wingId: WolfFighterRangeSourceId;
  readonly choiceStatus: 'pending-resolution';
  readonly selectedFighterIndexes: readonly number[];
  readonly actionCount: number;
}

/** Public callable receipt for the GM declaration control. */
export interface WolfAttackDeclarationResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'wolf-attack-declaration';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly currentStep: 'targeting';
  readonly deadlineAt: string;
  readonly airspaceLocked: true;
  readonly parkedCraftCount: number;
  readonly announcementId: string;
}

/** Commander-only filtered targeting projection; the server receipt remains GM-only. */
export interface WolfCommanderTargetingViewRoll {
  readonly rosterIndex: number;
  readonly shipId: string;
  readonly die: number;
  readonly target: string;
}

export interface WolfCommanderTargetingView {
  readonly type: 'wolf-commander-targeting-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly currentStep: 'targeting';
  readonly rerollsFinalized: boolean;
  readonly rolls: readonly WolfCommanderTargetingViewRoll[];
  readonly eligibleRerollIndexes: readonly number[];
  readonly rerolledIndexes: readonly number[];
}

export type AegisCommandAndControlReason =
  | 'waiting'
  | 'not-targeting'
  | 'commander-pending'
  | 'uncharged'
  | 'damaged'
  | 'damage-unknown'
  | 'already-used'
  | 'passed'
  | 'no-targets';

export interface AegisCommandAndControlTarget {
  readonly rosterIndex: number;
  readonly shipId: string;
}

/** Executive Officer safe view; server dice and current Wolf targets stay private. */
export interface AegisCommandAndControlView {
  readonly type: 'aegis-command-and-control-view';
  readonly sessionId: string;
  readonly turn: number;
  readonly revision: number;
  readonly eligible: boolean;
  readonly commanderAssigned: boolean;
  readonly rerollsFinalized: boolean;
  readonly reason?: AegisCommandAndControlReason;
  readonly targets: readonly AegisCommandAndControlTarget[];
  readonly redirectedShipId?: string;
}

export interface AegisCommandAndControlResult {
  readonly status: 'committed';
  readonly type: 'aegis-command-and-control-result';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly rosterIndex: number;
  readonly shipId: string;
  readonly commanderCompletion: 'finished' | 'no-commander';
  readonly view: AegisCommandAndControlView;
}

/** Current Executive Officer explicitly declined the optional redirect. */
export interface AegisCommandAndControlPassResult {
  readonly status: 'committed';
  readonly type: 'aegis-command-and-control-pass-result';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly commanderCompletion: 'finished' | 'no-commander';
  readonly view: AegisCommandAndControlView;
}

/** The shared real-time window that starts with every numbered turn. */
export interface TurnPhase {
  readonly turn: number;
  /** End of the team window: ten minutes on Turn 1, five minutes afterward. */
  readonly teamPhaseEndsAt: Timestamp;
  /** End of the coordination window: twenty minutes on Turn 1, fifteen afterward. */
  readonly openAirspaceEndsAt: Timestamp;
  readonly airspace: {
    readonly state: 'restricted' | 'lifted';
    /** Stays true until AEGIS or Press publishes newer fleet-broadcast copy. */
    readonly tickerActive: boolean;
    /** AEGIS may grant this exception to non-affiliated SNN vessels during restriction. */
    readonly pressAccess: boolean;
  };
  /** Present during a GM emergency hold or an automatic empty-session hold. */
  readonly timerPause?: TurnTimerPause;
}

/** One complete server-owned turn entity, retained beside legacy clock fields. */
export type TurnStatePhase = 'team' | 'coordination';

export interface TurnState {
  readonly currentTurn: number;
  readonly maxTurn: 6 | 7 | 8;
  readonly phase: TurnStatePhase;
  readonly phaseRevision: number;
  readonly startedAt: Timestamp;
  readonly endsAt: Timestamp;
}

export interface TeamStartFormalAnnouncement {
  readonly id: string;
  readonly kind: 'binding-resolution' | 'presidential-election';
  readonly title: string;
  readonly details: string;
  readonly decidedCycle: number;
}

export interface TurnStartAnnouncement {
  readonly turn: number;
  readonly survivorPopulation: number;
  /** Increments when the GM deliberately replays this transmission. */
  readonly revision?: number;
  /** Public formal outcomes attached to this Team-start transmission. */
  readonly formalAnnouncements?: readonly TeamStartFormalAnnouncement[];
  /** When a regular briefing is skipped, deliver any required formal outcomes alone. */
  readonly formalOnly?: boolean;
}

export type AdmiralDirectiveKind = 'fleet-policy' | 'defence-coordination';

export interface AdmiralDirective {
  readonly id: string;
  readonly kind: AdmiralDirectiveKind;
  readonly text: string;
  readonly cycle: number;
  readonly publishedAt: string;
}

export interface AdmiralDirectiveState {
  readonly revision: number;
  readonly entries: readonly AdmiralDirective[];
}

export type PresidentActionKind =
  | 'fleet-policy' | 'crisis' | 'political-capital' | 'address' | 'visit' | 'election';

export interface PresidentActionRecord {
  readonly id: string;
  readonly kind: PresidentActionKind;
  readonly text: string;
  readonly cycle: number;
  readonly recordedAt: string;
}

export interface PresidentWorkspaceState {
  readonly revision: number;
  readonly entries: readonly PresidentActionRecord[];
}

export type PoliticalCapitalAction = 'gain' | 'spend';

export interface PoliticalCapitalEntry {
  readonly id: string;
  readonly action: PoliticalCapitalAction;
  readonly amount: 1;
  readonly balanceAfter: number;
  readonly crisisId: string;
  readonly crisisRevision: number;
  readonly crisisTitle: string;
  readonly cycle: number;
  readonly recordedAt: string;
}

export interface PoliticalCapitalState {
  readonly revision: number;
  readonly balance: number;
  readonly entries: readonly PoliticalCapitalEntry[];
}

export interface ResolvedCrisisOutcome {
  readonly crisisId: string;
  readonly revision: number;
  readonly title: string;
  /** Whether the source award increased political capital under the eight-point cap. */
  readonly capitalApplied?: boolean;
  readonly capitalDelta?: 0 | 1;
}

/** A browser-local GM replay; it is intentionally never persisted or shared. */
export interface TurnStartReplay {
  readonly sessionId: SessionId;
  readonly turn: number;
  readonly survivorPopulation: number;
  readonly token: number;
}

/** The server-authoritative setup tuple and its derived core vessel projection. */
export interface SessionSetup {
  readonly playerCount: number;
  readonly chartId: SessionChartId;
  readonly expansion: SessionExpansionMode;
  readonly turnLimit: 6 | 7 | 8;
  readonly dioneEnabled: boolean;
  readonly capybaraEnabled: boolean;
  readonly universalArbourEnabled: boolean;
  readonly wolfCultEnabled: boolean;
  readonly activeRoleIds: readonly RoleId[];
  readonly activeVesselIds: readonly VesselId[];
}

/** Public, privacy-safe terminal result committed by server authority. */
export interface PursuitFailureOutcome {
  readonly type: 'game-outcome';
  readonly result: 'failure';
  readonly cause: 'pursuit-limit';
  readonly cycle: number;
  readonly navigationRevision: number;
  readonly occurredAt: Timestamp;
}

/** Member-safe pause marker while the facilitator decides whether to offer a pursuit emergency. */
export interface PursuitEmergencyWindow {
  readonly type: 'pursuit-emergency-window';
  readonly status: 'awaiting-gm-decision' | 'offered';
  readonly cycle: number;
  readonly openedAt: Timestamp;
}

/** Facilitator-only authority for the current pursuit emergency decision. */
export interface PursuitEmergencyWindowAuthority extends PursuitEmergencyWindow {
  readonly navigationRevision: number;
  readonly groupIds: readonly GroupId[];
}

export interface TotalFleetLossOutcome {
  readonly type: 'game-outcome';
  readonly result: 'failure';
  readonly cause: 'total-fleet-loss';
  readonly cycle: number;
  readonly occurredAt: Timestamp;
}

/** Member-safe committed candidate ending, such as an activated New Eden Station. */
export interface CandidateSuccessOutcome {
  readonly type: 'game-outcome';
  readonly result: 'success';
  readonly cause: 'candidate-complete';
  readonly candidateCode: NewEdenCandidateCode;
  readonly cycle: number;
  readonly occurredAt: Timestamp;
}

export type GameOutcome = PursuitFailureOutcome | TotalFleetLossOutcome | CandidateSuccessOutcome;

/** A committed candidate route step in the immutable debrief explanation. */
export interface CandidateDebriefPathStep {
  readonly action: 'ring-repair' | 'ring-passage' | 'sabotage-ring' | 'nebula-jump' |
    'station-liberation' | 'contribute-reactor' | 'station-activation';
  readonly result: 'completed' | 'crossed' | 'reached' | 'lost' | 'left-behind' | 'activated';
  readonly shipId?: VesselId;
  readonly fuelSpent?: number;
  readonly capacity?: number;
  /** Present only in a facilitator view; marks a GM-only audit entry. */
  readonly audience?: 'members' | 'gm';
}

/** Entitled, immutable explanation frozen by the server at the one terminal transition. */
export interface SessionDebriefSnapshot {
  readonly type: 'session-debrief';
  readonly version: 1;
  readonly source: 'candidate' | 'final-cycle' | 'failure-review' | 'success-review';
  readonly result: 'success' | 'failure' | 'completed';
  readonly cause: 'candidate-complete' | 'pursuit-limit' | 'total-fleet-loss' | 'final-cycle';
  readonly cycle: number;
  readonly occurredAt: Timestamp;
  readonly committedAt: Timestamp;
  readonly outcome?: {
    readonly type: 'game-outcome';
    readonly result: 'success' | 'failure';
    readonly cause: 'candidate-complete' | 'pursuit-limit' | 'total-fleet-loss';
    readonly candidateCode?: 'N' | 'O' | 'P';
    readonly navigationRevision?: number;
    readonly cycle: number;
    readonly occurredAt: Timestamp;
  };
  readonly survivorOutcome?: SurvivorOutcome;
  readonly candidate?: {
    readonly code: 'N' | 'O' | 'P';
    readonly groups: readonly {
      /** Present only in a facilitator view. */
      readonly groupId?: string;
      readonly requirements: readonly { readonly id: string; readonly status: 'met' | 'unmet' }[];
      readonly rolls: readonly { readonly id: string; readonly face?: number; readonly result: 'success' | 'failure';
        readonly audience?: 'members' | 'gm' }[];
      readonly losses: readonly { readonly shipId: VesselId; readonly reason: string; readonly audience?: 'members' | 'gm' }[];
      readonly humanCalls: readonly { readonly id: string; readonly cycle: number; readonly audience?: 'members' | 'gm' }[];
      readonly path?: readonly CandidateDebriefPathStep[];
    }[];
  };
}

/** Public server-owned custody of a printed shuttle. */
export interface ShuttleControlEntry {
  readonly shuttleId: ShuttleId;
  readonly ownerRoleId: RoleId;
  readonly ownerUid: PlayerId;
  readonly holderUid: PlayerId;
  readonly revision: number;
}

/** Server-owned per-craft survivor movement used to enforce the cycle cap. */
export interface ShuttleEvacuationLedgerEntry {
  readonly cycle: number;
  readonly moved: number;
  readonly revision: number;
}

/** One service-shuttle console charge, retained to enforce its cycle limit. */
export interface ServiceShuttleRechargeEntry {
  readonly cycle: number;
  readonly redacted?: true;
  readonly hostShipId: VesselId | '';
  readonly consoleId: string;
  readonly revision: number;
}

/** Member-only current usage receipt with previous foreign host details withheld. */
export interface RedactedCraftUse {
  readonly cycle: number;
  readonly revision: number;
  readonly redacted: true;
}

export interface BlacksmithRepairLedger {
  readonly cycle: number;
  readonly revision: number;
  /** Current member usage count, including redacted foreign hosts. */
  readonly totalHostsUsed?: number;
  readonly hosts: readonly Readonly<{
    readonly shipId: VesselId;
    readonly systemIds: readonly string[];
  }>[];
}

export interface PhiliaRepairLedger {
  readonly cycle: number;
  readonly revision: number;
  /** Member receipts preserve the global craft usage without foreign host details. */
  readonly totalHostsUsed?: number;
  readonly hosts: readonly Readonly<{
    readonly shipId: VesselId;
    readonly systemIds: readonly string[];
  }>[];
}

export interface MacawRepairLedger {
  readonly cycle: number;
  readonly revision: number;
  /** Current member usage count, including redacted foreign hosts. */
  readonly totalHostsUsed?: number;
  readonly hosts: readonly Readonly<{
    readonly shipId: VesselId;
    readonly systemIds: readonly string[];
  }>[];
}

/** Server-owned Boa exchange count and replay revision for the current cycle. */
export interface BoaRecyclingLedger {
  readonly cycle: number;
  readonly revision: number;
  readonly exchangesThisCycle: number;
}

export interface ChacauRepairLedger {
  readonly cycle: number;
  readonly revision: number;
  /** Current member usage count, including redacted foreign hosts. */
  readonly totalHostsUsed?: number;
  readonly hosts: readonly Readonly<{
    readonly shipId: VesselId;
    readonly systemIds: readonly string[];
  }>[];
}

export interface AllyRepairLedger {
  readonly cycle: number;
  readonly revision: number;
  /** Current member usage count, including redacted foreign hosts. */
  readonly totalHostsUsed?: number;
  readonly hosts: readonly Readonly<{
    readonly shipId: VesselId;
    readonly systemIds: readonly string[];
  }>[];
}

export interface MaliadesStateRecord {
  readonly revision: number;
  readonly attackId: string | null;
  readonly attackCycle: number | null;
  readonly launched: boolean;
  readonly damage: 0 | 1 | 2 | 3;
  readonly destroyed: boolean;
  readonly medium: Readonly<{
    readonly targetShift: Readonly<{ readonly targetId: string; readonly shift: -1 | 1 }> | null;
    readonly attack: Readonly<{
      readonly targetId: string;
      readonly die: number;
      readonly hit: boolean;
      readonly selfDamage: number;
    }> | null;
  }> | null;
  readonly short: Readonly<{
    readonly rolls: readonly Readonly<{
      readonly targetId: string;
      readonly die: number;
      readonly hit: boolean;
      readonly selfDamage: number;
    }>[];
    readonly selfDamage: number;
  }> | null;
}

/** Server-owned Gorgoneion Repair Drones use and replay revision for one cycle. */
export interface GorgoneionRepairDronesState {
  readonly cycle: number;
  readonly redacted?: true;
  readonly revision: number;
  readonly hostShipId: VesselId | '';
  readonly systemId: string;
}

/** Server-owned Warrior Repair Drones use and replay revision for one cycle. */
export interface WarriorRepairDronesState {
  readonly cycle: number;
  readonly redacted?: true;
  readonly revision: number;
  readonly hostShipId: VesselId | '';
  readonly systemIds: readonly string[];
}

/** A surviving shuttle released from a destroyed host and held until redocking. */
/** One attack's Scrap pickup at a damaged ship, pending until a Capybara shuttle collects it. */
export interface AttackScrapPickup {
  readonly attackId: string;
  readonly turn: number;
  readonly destroyed: boolean;
}

/** #630: a craft no player held, lost with its destroyed ship; facilitator-only. */
export interface LostShuttleEntry {
  readonly shuttleId: ShuttleId;
  readonly destroyedHostShipId: VesselId;
  readonly lostAt: string;
}

export interface RetainedShuttleEntry {
  readonly status: 'retained';
  readonly shuttleId: ShuttleId;
  readonly ownerRoleId: RoleId;
  readonly holderUid: PlayerId;
  readonly destroyedHostShipId: VesselId;
  readonly controlRevision: number;
  readonly retainedAt: Timestamp;
}

export interface QuarantineDockingAcceptance {
  readonly shipId: VesselId;
  readonly shuttleId: ShuttleId;
  readonly cycle: number;
  readonly requestId: string;
  readonly acceptedAt: Timestamp;
}

/** Facilitator-authorized docking restriction; ordinary communication remains available. */
export interface QuarantineDockingState {
  readonly type: 'quarantine-docking';
  readonly status: 'active' | 'released';
  readonly crisisId: string;
  readonly crisisRevision: number;
  readonly revision: number;
  readonly affectedShipIds: readonly VesselId[];
  readonly acceptedByShip: Readonly<Record<string, QuarantineDockingAcceptance>>;
  readonly communications: 'allowed';
}

/** A server-authorized departure awaiting the physical transit transition. */
export interface ShuttleDepartureRequestState {
  readonly status: 'requested';
  readonly requestId: string;
  readonly shuttleId: ShuttleId;
  readonly holderUid: PlayerId;
  readonly fleetGroupId: GroupId;
  readonly originShipId: VesselId;
  readonly destinationShipId: VesselId;
  readonly cycle: number;
  readonly controlRevision: number;
  readonly requestedAt: Timestamp;
}

export interface ShuttleWorldPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Member-readable current-leg transit projection. */
export interface ShuttleTransitState extends Omit<ShuttleDepartureRequestState, 'status' | 'originShipId'> {
  readonly status: 'in-transit';
  readonly transitRequestId: string;
  readonly revision: number;
  readonly currentPosition: ShuttleWorldPoint;
  readonly destinationPosition: ShuttleWorldPoint;
  readonly velocity: ShuttleWorldPoint;
  readonly departedAt: Timestamp;
  readonly arrivesAt: Timestamp;
}

export type ShuttleMovementState = ShuttleDepartureRequestState | ShuttleTransitState;

/** Public terminal population result calculated from authoritative ledgers. */
export interface SurvivorOutcome {
  readonly type: 'survivor-outcome';
  readonly cycle: number;
  readonly occurredAt: Timestamp;
  readonly fleetShipPopulation: number;
  readonly survivingShipPopulation: number;
  readonly evacuatedPopulation: number;
  readonly escapePodCapacity: number;
  readonly lostPopulation: number;
  readonly smallVesselPopulation: number;
  readonly admittedVesselPopulation: number;
  readonly finalSurvivors: number;
  readonly survivingShipIds: readonly VesselId[];
  readonly lostOrDestroyedShipIds: readonly VesselId[];
}

/** Server-authored member view of the PDF Escort Wing's current state. */
export interface PdfEscortWingMemberView {
  readonly type: 'pdf-escort-fighter-wing-view';
  readonly revision: number;
  readonly cycle: number | null;
  readonly capacity: 4;
  readonly fighters: number;
  readonly launched: boolean;
  readonly mediumResolved: boolean;
  readonly mediumActionCount: number;
  readonly shortResolved: boolean;
  readonly shortRollCount: number;
  readonly losses: number;
}

export interface GameSession {
  /** Server-filtered current read; legacy defaults must not widen this operational subset. */
  readonly memberSessionScope?: { readonly groupId: string; readonly vesselIds: readonly string[]; readonly craftIds: readonly string[] };
  /**
   * #623: the member read's per-part change signal, a digest of exactly what
   * this reader receives without the root's write time. Absent on facilitator
   * and listener reads, which fall back to `updatedAt`.
   */
  readonly memberSessionCursor?: string;
  readonly fleetPartitionRevision?: number;
  /** Server-owned Cycle 1 cap for the optional single-player Demo. */
  readonly singlePlayerDemo?: {
    readonly status: 'active' | 'complete';
    readonly finalCycle: 1;
  };
  /** Shared game turn advanced by an active GM; new sessions begin at Turn 0. */
  readonly currentTurn?: number;
  /** Complete server-owned turn entity; legacy clock fields remain supported. */
  readonly turnState?: TurnState;
  /** The most recently authorized fleet-status transmission for a turn start. */
  readonly turnStartAnnouncement?: TurnStartAnnouncement;
  /** Current server-authorized real-time phase and airspace directive. */
  readonly turnPhase?: TurnPhase;
  readonly fleetRedAlert?: {
    readonly active: boolean;
    readonly revision: number;
    readonly text?: string;
    /** ISO-8601 instant for the last raised alert, used to enforce cooldown policy. */
    readonly raisedAt?: string;
  };
  /** Public, role-authored policy and defence coordination from AEGIS. */
  readonly admiralDirectives?: AdmiralDirectiveState;
  /** Public audit record authored through the bounded Dione President console. */
  readonly presidentWorkspace?: PresidentWorkspaceState;
  /** Server-owned President resource ledger. Every entry is tied to an exact resolved crisis. */
  readonly politicalCapital?: PoliticalCapitalState;
  /** Latest server-recorded crisis resolution available to the President ledger. */
  readonly resolvedCrisisOutcome?: ResolvedCrisisOutcome;
  /** Public policy and aggregate result; individual presidential ballots remain private. */
  readonly presidentialElection?: PresidentialElectionProjection;
  /** Current elected office holders, independent from station seats and ship roles. */
  readonly presidentialOffices?: PresidentialOfficesProjection;
  /** Computed by the authenticated member-session projection, never stored on the public session root. */
  readonly currentMemberIsPresident?: boolean;
  /** Actor-scoped receipt status; never includes the actor's selected candidates. */
  readonly currentMemberBallotSubmitted?: boolean;
  /**
   * Actor-scoped: the die face the reader's own ship rolled in the open when it
   * was lost in the Deep Nebula, and the printed rules edition (613-A-parity).
   * Never the hidden scouting bonus, earlier losses or total.
   */
  readonly currentMemberNebulaLoss?: MemberNebulaLoss;
  /** GM-controlled presentation state for the shared end-of-session finale. */
  readonly debriefMode?: {
    readonly active: boolean;
    readonly revision: number;
  };
  readonly gameOutcome?: GameOutcome;
  readonly survivorOutcome?: SurvivorOutcome;
  /** Server-frozen, audience-filtered debrief explanation. */
  readonly debriefSnapshot?: SessionDebriefSnapshot;
  readonly pressDispatch?: PressDispatchState;
  readonly fleetTicker?: FleetTickerState;
  /**
   * Present only while the fleet is split: the vessels in the reader's part,
   * which are the only ones its Press dispatches and ticker broadcasts reach.
   */
  readonly broadcastAudience?: { readonly vesselIds: readonly string[] };
  readonly maintenanceCycles?: Readonly<Record<string, MaintenanceCycle>>;
  /** Optional small-ship state; resources are always borrowed from hostShipId. */
  readonly smallShipStates?: Readonly<Partial<Record<SmallShipId, SmallShipState>>>;
  /** Visible only while the canonical base Capybara has valid server admission. */
  readonly baseCapybaraCargo?: BaseCapybaraCargoState;
  readonly shuttleCargo?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly shuttleFuelled?: Readonly<Record<string, boolean>>;
  readonly shuttleControl?: Readonly<Record<string, ShuttleControlEntry>>;
  readonly shuttleEvacuations?: Readonly<Record<string, ShuttleEvacuationLedgerEntry>>;
  readonly serviceShuttleRecharges?: Readonly<Record<string, ServiceShuttleRechargeEntry | RedactedCraftUse>>;
  /** #596 (risk review S4b): each craft's latest boarding defence, for whoever reads the craft. */
  readonly shuttleBoardingDefence?: Readonly<Record<string, ShuttleBoardingDefenceNotice>>;
  readonly blacksmithRepairs?: BlacksmithRepairLedger;
  readonly philiaRepairs?: PhiliaRepairLedger;
  readonly macawRepairs?: MacawRepairLedger;
  readonly boaRecycling?: BoaRecyclingLedger | null;
  readonly chacauRepairs?: ChacauRepairLedger;
  readonly allyRepairs?: AllyRepairLedger;
  /** Current or legacy-default Gorgoneion repair history; null means malformed. */
  readonly gorgoneionRepairDrones?: GorgoneionRepairDronesState | RedactedCraftUse | null;
  /** Current or legacy-default Warrior repair history; null means malformed. */
  readonly warriorRepairDrones?: WarriorRepairDronesState | RedactedCraftUse | null;
  readonly maliadesState?: MaliadesStateRecord | MaliadesOperationalView;
  readonly highwallMining?: HighwallMiningState;
  readonly retainedShuttles?: Readonly<Record<string, RetainedShuttleEntry>>;
  /** #630: craft lost with destroyed ships, from the GM-only session document. */
  readonly lostShuttles?: Readonly<Record<string, LostShuttleEntry>>;
  /**
   * #620 (table parity C4): the facilitator's public note on a counter ruling, by ship and counter
   * key (resource id, 'unrest' or 'population'). A member reads only its own part's ships.
   */
  readonly shipCounterRulingNotes?: ShipCounterRulingNotes;
  /**
   * Facilitator-only deal-preview flag: mission opportunities with a pending
   * Boa reclamation choice. It never names the chosen task, and member
   * projections never carry it.
   */
  readonly boaReclamationPending?: Readonly<Record<string, true>>;
  /** Uncollected attack Scrap pickups carried past their attack, keyed by the damaged ship. */
  readonly attackScrapPickups?: Readonly<Record<string, readonly AttackScrapPickup[]>>;
  readonly quarantineDocking?: QuarantineDockingState;
  readonly shipUpgrades?: Readonly<Record<string, readonly string[]>>;
  readonly shipSurvivors?: Readonly<Record<string, number>>;
  readonly populationAlerts?: Readonly<Record<string, PopulationAlert>>;
  readonly id: SessionId;
  readonly name: string;
  /** Short human-shareable code players type to join. */
  readonly joinCode: string;
  readonly phase: SessionPhase;
  /** Immutable setup choices captured before casting begins. */
  readonly playerCount?: number;
  readonly chartId?: SessionChartId;
  readonly expansion?: SessionExpansionMode;
  readonly turnLimit?: 6 | 7 | 8;
  readonly configurationLocked?: boolean;
  /** GM-confirmed chart-only lock; roster setup remains editable before start. */
  readonly setupConfirmed?: boolean;
  readonly chartSelectionLocked?: boolean;
  readonly setupRevision?: number;
  /** One canonical server-validated configuration tuple. */
  readonly setup?: SessionSetup;
  /** Derived counted vessels for the canonical active core roster. */
  readonly activeVesselIds?: readonly VesselId[];
  /** Server-admitted optional vessels; these do not grant a core role or seat. */
  readonly admittedVesselIds?: readonly SupplementalVesselId[];
  /** Public state for an admitted Voyage 33-0; host selection remains unset until docking. */
  readonly voyage33Admission?: Voyage33Admission;
  /** Public server-owned movement state for admitted Voyage 33-0; never part of the core roster. */
  readonly voyage33Movement?: Voyage33MovementState;
  /** Public maintenance state for an admitted Voyage 33-0; docking belongs to P251. */
  readonly voyage33Maintenance?: Voyage33MaintenanceState;
  /** Configurable ship availability; absent legacy values are treated as enabled. */
  readonly capybaraEnabled?: boolean;
  readonly dioneEnabled?: boolean;
  /** Public setup switches; loyalty assignments remain private. */
  readonly universalArbourEnabled?: boolean;
  readonly wolfCultEnabled?: boolean;
  /** Optional New Eden Console extension; absent legacy values are treated as enabled. */
  readonly pressEnabled?: boolean;
  /** Member-readable occupancy projection; the holder identity stays private. */
  readonly pressClaimed?: boolean;
  /** Server-owned CAS revision for Press availability changes. */
  readonly pressAvailabilityRevision?: number;
  /** Four-digit system code for every fleet ship; legacy sessions begin at 0000. */
  readonly shipGalacticCoordinates?: ShipGalacticCoordinates;
  /** Server-authored navigation events, newest first, by receiving ship. */
  readonly shipNavigationLogs?: ShipNavigationLogs;
  /** The authenticated player's server-owned discovery entitlement. */
  readonly playerDiscovery?: PlayerDiscoveryProjection;
  /** Ephemeral current server revision from the live facilitator-only navigation projection. */
  readonly gmNavigationRevision?: number;
  /** Group-scoped candidate view; it remains available without a claimed ship role. */
  readonly currentGroupCandidateReveals?: CurrentGroupCandidateRevealProjection;
  /** Facilitator-only organiser lookup received from the protected projection. */
  readonly organiserSites?: Readonly<Record<string, OrganiserSiteProjection>>;
  /** Facilitator-only coordinate mapping for the opaque map topology. */
  readonly organiserSystems?: Readonly<Record<string, GalacticCoordinate>>;
  /** Facilitator-only complete system history across active ships. */
  readonly organiserSystemHistory?: SystemHistory;
  /** Facilitator-only marker for whether a candidate plan exists by Cycle 6. */
  readonly candidatePlanCheckpoint?: CandidatePlanCheckpoint;
  /** Server-authored pursuit depth for the current entitled ship/fleet view. */
  readonly pursuitDistance?: number;
  /** Server-authorized travel lock state, by ship. */
  readonly shipConsoleLocks?: ShipConsoleLocks;
  /** Revision cursor shared by vessel actions without a narrower domain revision. */
  readonly vesselActionRevisions?: Readonly<Record<string, number>>;
  /** Server-authorized jump integrity and once-per-turn state, by ship. */
  readonly shipJumpStates?: ShipJumpStates;
  /** Latest completed jump, used for fleetwide presentation and DRADIS blackout. */
  readonly shipJumpTransitions?: ShipJumpTransitions;
  /** Server-owned pursuit value per initial fleet group. */
  readonly pursuitGroups?: Readonly<Record<string, number>>;
  /** #620: each part's last pursuit recalculation, from the facilitator's projection only. */
  readonly pursuitPartReceipts?: Readonly<Record<string, PursuitGroupChange>>;
  /** Active-GM decision gate for the printed optional pursuit emergency jump. */
  readonly pursuitEmergencyWindow?: PursuitEmergencyWindow;
  /**
   * 655-A-parity: the whole fleet is paused while the facilitator rules on a
   * pursuit emergency in another part of a split fleet. A boolean only: parts may
   * not communicate, so the reader never learns that part, its ships or its score.
   */
  readonly fleetPausedForRulingElsewhere?: true;
  /** Facilitator-only decision authority received from the protected organiser projection. */
  readonly pursuitEmergencyWindowAuthority?: PursuitEmergencyWindowAuthority;
  /** #665: facilitator-only, each ship at pursuit 10 and the pursuit each emergency destination leaves it at. */
  readonly pursuitEmergencyDestinations?: Readonly<Record<string, readonly EmergencyJumpDestination[]>>;
  /** Facilitator-only server mapping from each plotted ship to its fleet group. */
  readonly shipFleetGroupIds?: Readonly<Record<string, GroupId>>;
  /** Facilitator-only pursuit depth by plotted ship. */
  readonly pursuitDistances?: Readonly<Record<string, number>>;
  /** Shared resource stock by fleet ship; legacy sessions use the printed starting stock. */
  readonly shipResources?: ShipResources;
  /** Drawn damage cards by ship; absent legacy sessions begin with an intact deck. */
  readonly shipDamage?: ShipDamage;
  /** Server-owned live fighter totals; absent legacy entries remain unavailable. */
  readonly fighterWingCounts?: FighterWingCounts;
  /** Member-safe PDF Escort Wing status; action details remain server-owned. */
  readonly pdfEscortWing?: PdfEscortWingMemberView;
  /** Per-ship unrest ranges from 0–10; the physical-style dial fails above 7. */
  readonly shipUnrest?: Readonly<Record<string, number>>;
  readonly shipMutinies?: Readonly<Record<string, ShipMutinyState>>;
  /** Server-owned closure of a ship's fleet actions, such as a ship that reached New Eden. */
  readonly shipActionClosures?: Readonly<Record<string, ShipActionClosure>>;
  /** Threshold alerts awaiting acknowledgement by the GM instances active when triggered. */
  readonly unrestAlerts?: Readonly<Record<string, UnrestAlert>>;
  /** Locks subsequent GM claims while at least one GM remains present. */
  readonly gmControlsLocked?: boolean;
  /** Playable role ids currently offered by role selection. */
  readonly activeRoleIds?: readonly RoleId[];
  readonly shuttleDockings?: readonly ShuttleDocking[];
  readonly shuttleVisitLog?: readonly ShuttleVisit[];
  /** Fleet ships whose one-shot bridge dispenser has already been fired. */
  readonly confettiUsedShipIds?: readonly VesselId[];
  /** Latest server-authorized manual DRADIS contact; automatic traffic derives from createdAt. */
  readonly dradisContactTriggeredAt?: Timestamp;
  /** uid of the facilitator who may elevate others. */
  /** Legacy retained-empty sessions may omit the facilitator identity. */
  readonly ownerUid?: PlayerId;
  readonly createdAt: Timestamp;
  readonly updatedAt: Timestamp;
}

export interface HighwallMiningOperation {
  readonly requestId: string;
  readonly resource: 'materials' | 'ore';
  readonly rolls: readonly number[];
  readonly amount: number;
}

export interface HighwallMiningState {
  readonly cycle: number;
  readonly revision: number;
  readonly operations: readonly HighwallMiningOperation[];
}

/** GM-private receipt returned by the authoritative ordinary start transaction. */
export interface SetupReceipt {
  readonly source: string;
  readonly playerCount: number;
  readonly mode: string;
  readonly rosterIds: readonly RoleId[];
  readonly pressEligibility: Readonly<Record<string, unknown>>;
  readonly excludedGmCount: number;
  readonly wolfCount: 1 | 2;
  readonly wolfRule: string;
  readonly selectedWolfRoleIds: readonly RoleId[];
  readonly eligibleRoleIds: readonly RoleId[];
  readonly roleOwnedCraft?: readonly RoleOwnedCraftRecord[];
  readonly orderedModifiers: readonly unknown[];
  readonly resultCount: number;
  readonly loyaltySource: 'automatic-default' | 'explicit-preserved';
  readonly request: Readonly<Record<string, unknown>>;
  readonly expectedSetupRevision: number;
  readonly committedSetupRevision: number;
  readonly actorUid: PlayerId;
  readonly serverTime: string;
  readonly event: string;
}

/** Facilitator-only role assignment selected during authoritative game setup. */
export interface WolfAssignment {
  readonly roleIds: readonly RoleId[];
}

export interface RoleOwnedCraftRecord {
  readonly id: string;
  readonly kind: 'shuttle' | 'fighter-wing';
  readonly ownerRoleId: RoleId;
}

export interface PrivateLoyalty {
  readonly kind: string;
  readonly suspicion: number | null;
  readonly partnerUid?: PlayerId;
  /** Server-authored role named by a reciprocal Friend card. */
  readonly partnerRoleId?: RoleId;
  /** Server-owned marker after the Android holder voluntarily discloses proof. */
  readonly proofRevealed?: boolean;
}

/** Current private Intelligence Agent report; hidden truth and roll stay server-only. */
export interface IntelligenceInvestigation {
  readonly type: 'intelligence-investigation';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly investigatorUid: PlayerId;
  readonly targetUid: PlayerId;
  readonly targetDisplayName: string;
  readonly reportedWolf: boolean;
  /** Present for investigations committed after suspicion mutation shipped. */
  readonly suspicion?: number;
}

/** Facilitator-authored Wolf Cult intelligence, private to the current Cult holder. */
export interface WolfCultIntelligence {
  readonly sessionId: SessionId;
  readonly recipientUid: PlayerId;
  readonly revision: number;
  readonly fortressCoordinate: GalacticCoordinate;
  readonly suppliesCoordinate: GalacticCoordinate;
  readonly agentUid: PlayerId;
  /** #645: the other Wolf agent's name, as the server recorded it at delivery; null when not recorded. */
  readonly agentDisplayName?: string | null;
  /** #645: the other Wolf agent's printed role at delivery; null when not recorded or unknown. */
  readonly agentRoleId?: RoleId | null;
  readonly codeWord: string;
  readonly label: 'WOLF INTEL';
}

export type ArbourVisionKind = 'location' | 'danger' | 'suspicion';

/** Facilitator-authored Universal Arbour call, private to its current holder. */
export interface ArbourVision {
  readonly sessionId: SessionId;
  readonly recipientUid: PlayerId;
  readonly revision: number;
  readonly kind: ArbourVisionKind;
  readonly text: string;
  readonly label: 'FACILITATOR CALL';
}

export type FacilitatorRuleCallAudience = 'gm-only' | 'selected-player';

/** Durable facilitator adjudication, separate from random or dice results. */
export interface FacilitatorRuleCall {
  readonly sessionId: SessionId;
  readonly callId: string;
  readonly revision: number;
  readonly ambiguity: string;
  readonly source: string;
  readonly decision: string;
  readonly audience: FacilitatorRuleCallAudience;
  readonly recipientUid?: PlayerId;
  readonly actorUid?: PlayerId;
  /** Server timestamp is absent from a selected-player projection by design. */
  readonly createdAt?: string;
  readonly supersedesCallId?: string;
  readonly supersededByCallId?: string;
  readonly label: 'FACILITATOR RULE CALL';
}

/** Server-owned role-private projection for the authenticated player only. */
export interface RoleBrief {
  readonly assignmentUid: PlayerId;
  readonly roleId: RoleId;
  readonly roleName: string;
  readonly vesselName: string;
  readonly text: string;
  readonly commonRules: string;
  /** Source-defined Voyage 33-0 motivation, visible only in this private brief. */
  readonly voyage33Motivation?: string;
  /** Server-derived craft allowlist for this role only. */
  readonly ownedCraftIds?: readonly string[];
  readonly setupRevision: number;
}

/** Exact current-role private view for the Commissar action. */
export interface CommissarPurgeAuthority {
  readonly sessionId: SessionId;
  readonly role: 'captain' | 'commissar';
  readonly revision: number;
  readonly captainRoleId?: string;
  readonly shipId?: VesselId;
  readonly consented?: boolean;
  readonly consentTurn?: number;
  readonly consentVesselRevision?: number;
  /** #623: the ship's unrest and survivors at consent; absent on a consent stored before 0.5.93. */
  readonly consentUnrest?: number;
  readonly consentSurvivors?: number;
  readonly usedThisTurn?: boolean;
  readonly consents?: Readonly<Record<string, {
    readonly turn: number;
    readonly captainRoleId: string;
    readonly vesselRevision: number;
    readonly unrest?: number;
    readonly survivors?: number;
  }>>;
  readonly ledger?: Readonly<Record<string, {
    readonly turn: number;
    readonly revision: number;
  }>>;
}

/** Facilitator-only projection of the current private loyalty cards. */
export interface LoyaltyCensusEntry {
  readonly uid: PlayerId;
  readonly kind: string;
  readonly suspicion: number | null;
  /** Optional facilitator annotation; never included in member projections. */
  readonly note?: string;
}

export interface LoyaltyCensus {
  readonly revision: number;
  readonly entries: readonly LoyaltyCensusEntry[];
}

/** Server-calculated facilitator-only arrest guidance; it never contains suspicion. */
export interface ArrestPosseCalculation {
  readonly type: 'arrest-posse-calculation';
  readonly sessionId: SessionId;
  readonly revision: number;
  readonly requestId: string;
  readonly targetUid: PlayerId;
  readonly defenders: number;
  readonly adjustment?: -1 | 1;
  readonly requiredPlayers: number;
  readonly censusRevision: number;
}

/** Facilitator-only attendance result; suspicion and private causes never enter it. */
export interface ArrestPosseOutcome {
  readonly status: 'committed';
  readonly type: 'arrest-posse-outcome';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly targetUid: PlayerId;
  readonly requiredPlayers: number;
  readonly presentPlayers: number;
  readonly outcome: 'arrested' | 'not-arrested';
  readonly deadlineCycle?: number;
}

/** Investigator-only detector result; hidden loyalty and accuracy never appear here. */
export interface WolfAgentDetectorReport {
  readonly type: 'wolf-agent-detector-test';
  readonly status: 'committed';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly investigatorUid: PlayerId;
  readonly targetUid: PlayerId;
  readonly targetDisplayName: string;
  readonly reportedWolf: boolean;
}

export interface WolfAgentDetectorState {
  readonly cycle: number;
  readonly revision: number;
  readonly testsUsed: number;
}

export type ArrestCaseStatus = 'pending-resolution' | 'not-arrested' | 'released' |
  'executed' | 'facilitator-resolution';

/** Latest server-owned GM-only prisoner state, keyed by the target UID. */
export interface ArrestCase {
  readonly type: 'arrest-case';
  readonly sessionId: SessionId;
  readonly targetUid: PlayerId;
  readonly status: ArrestCaseStatus;
  readonly outcome: 'arrested' | 'not-arrested';
  readonly turn: number;
  readonly revision: number;
  readonly requiredPlayers: number;
  readonly presentPlayers: number;
  readonly deadlineCycle?: number;
  readonly ruling?: string;
  readonly requestId?: string;
  readonly updatedAt?: string;
}

export type ArrestPrisonerDisposition = 'released' | 'executed' | 'facilitator-resolution';

export interface ArrestCaseDispositionResult {
  readonly status: 'committed';
  readonly type: 'arrest-case-disposition';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly targetUid: PlayerId;
  readonly turn: number;
  readonly revision: number;
  readonly deadlineCycle: number;
  readonly deadlineMet: boolean;
  readonly disposition: ArrestPrisonerDisposition;
  readonly setupRevision: number;
  readonly replacementEligibilityRevision?: number;
  readonly ruling?: string;
}

export type PdfFighterAceSourceId =
  | 'fighter-wing-alpha'
  | 'fighter-wing-bravo'
  | 'pdf-escort-fighter-wing';
export type PdfFighterAceRange = 'long' | 'medium' | 'short';

/** Opaque, actor-filtered combat view for the current replacement Ace. */
export interface PdfFighterAceCombatView {
  readonly status: 'ready' | 'waiting';
  readonly type: 'pdf-fighter-ace-combat-view';
  readonly sessionId: SessionId;
  readonly attackId: string | null;
  readonly turn: number;
  readonly revision: number;
  readonly range: PdfFighterAceRange | null;
  readonly actionUsed: boolean;
  readonly targets: readonly Readonly<{ targetId: string; label: string; available: boolean }>[];
  readonly fighterSources: readonly Readonly<{
    id: PdfFighterAceSourceId;
    label: string;
    fighters: number;
    fighterIndex: number;
    permissionRequestId: string;
    permissionRevision: number;
  }>[];
}

/** A source officer sees only their launched source and slots eligible for permission. */
export interface PdfFighterAcePermissionView {
  readonly type: 'pdf-fighter-ace-permission-view';
  readonly sessionId: SessionId;
  readonly attackId: string | null;
  readonly turn: number;
  readonly revision: number;
  readonly range: PdfFighterAceRange | null;
  readonly sourceId: PdfFighterAceSourceId;
  readonly sourceLabel: string;
  readonly status: 'ready' | 'waiting' | 'granted' | 'closed';
  readonly reason: string | null;
  readonly fighters: number;
  readonly availableFighterIndexes: readonly number[];
}

export interface PdfFighterAcePermissionResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'pdf-fighter-ace-permission';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly sourceId: PdfFighterAceSourceId;
  readonly fighterIndex: number;
  readonly permissionRevision: number;
  readonly actorRoleId: 'wing-commander' | 'refinery-124-pdf-colonel';
}

/** Member-safe target result; target ids name opaque attack contacts only. */
export interface PdfFighterAcePublicTargetResult {
  readonly targetId: string;
  readonly damage: number;
  readonly destroyed: boolean;
}

export interface PdfFighterAceCombatResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'pdf-fighter-ace-combat';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly range: PdfFighterAceRange;
  readonly sourceId: PdfFighterAceSourceId;
  readonly fighterIndex: number;
  readonly targetId: string;
  readonly damage: number;
  readonly targetDestroyed: boolean;
  readonly results: readonly PdfFighterAcePublicTargetResult[];
  readonly fighterDestroyed: boolean;
  readonly aceDied: boolean;
  readonly escaped: boolean;
  readonly targetShift?: Readonly<{ from: number; to: number; shift: -1 | 1 }>;
}

export type WolfClueTier =
  | 'none'
  | 'natural-change'
  | 'wolf-activity'
  | 'wolf-activity-hint'
  | 'strong-hint'
  | 'traitor-name';

/** Latest facilitator-only result of a Wolf suspicion threshold roll. */
export interface WolfClueDisclosure {
  readonly revision: number;
  readonly actorUid: PlayerId;
  readonly action: 'sabotage-console' | 'sabotage-supplies' | 'homing-beacon' | 'provide-intel';
  readonly cycle: number;
  readonly requestId: string;
  readonly oldSuspicion: number;
  readonly increment: number;
  readonly newSuspicion: number;
  readonly roll: number;
  readonly total: number;
  readonly clueTier: WolfClueTier;
  readonly facilitatorInstruction: string;
  readonly createdAt?: string;
}

/** Latest complete facilitator-only record of a committed Wolf action. */
export interface WolfActionReceipt {
  readonly type: 'wolf-action-receipt';
  readonly status: 'committed';
  readonly action: 'sabotage-console' | 'sabotage-supplies' | 'homing-beacon' | 'provide-intel';
  readonly projectionRevision: number;
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly cycle: number;
  readonly actorUid: PlayerId;
  readonly actorRoleId: RoleId;
  readonly vesselId?: ShuttleId;
  readonly phase: 'active';
  readonly revision: number;
  readonly idempotencyKey: string;
  readonly auditId: string;
  readonly resourceId?: string;
  readonly destroyedAmount?: number;
  readonly remainingAmount?: number;
  readonly message?: string;
  readonly groupId?: string;
  readonly coordinate?: string;
  readonly dueCycle?: number;
  readonly arrivalTiming?: 'after-cycle-start';
  readonly visitId?: string;
  readonly targetShipId?: VesselId;
  readonly targetSystemId?: string;
  readonly targetSystemName?: string;
  readonly mode?: 'random' | 'chosen';
  readonly oldSuspicion: number;
  readonly suspicionIncrement: number;
  readonly newSuspicion: number;
  readonly roll: number;
  readonly total: number;
  readonly clueTier: WolfClueTier;
  readonly facilitatorInstruction: string;
  readonly createdAt?: string;
}

/** Durable facilitator-only audit entry for one suspicion change and disclosure roll. */
export interface WolfSuspicionHistoryEntry {
  readonly type: 'wolf-suspicion-history';
  readonly status: 'committed';
  readonly action: 'sabotage-console' | 'sabotage-supplies' | 'homing-beacon' | 'provide-intel';
  readonly source: 'wolf-console-sabotage' | 'wolf-supply-sabotage' | 'wolf-homing-beacon' | 'wolf-intelligence';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly cycle: number;
  readonly actorUid: PlayerId;
  readonly actorRoleId: RoleId;
  readonly visitId?: string;
  readonly targetShipId?: VesselId;
  readonly targetSystemId?: string;
  readonly targetSystemName?: string;
  readonly mode?: 'random' | 'chosen';
  readonly shuttleId?: ShuttleId;
  readonly resourceId?: ResourceId;
  readonly destroyedAmount?: number;
  readonly remainingAmount?: number;
  readonly oldSuspicion: number;
  readonly increment: number;
  readonly newSuspicion: number;
  readonly roll: number;
  readonly total: number;
  readonly clueTier: WolfClueTier;
  readonly disclosure: string;
  readonly auditId: string;
  readonly createdAt: string;
}

interface WolfHackingAlertBase {
  readonly type: 'wolf-hacking-alert';
  readonly alertId: string;
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly cycle: number;
  readonly actorUid: PlayerId;
  readonly actorRoleId: RoleId;
  readonly auditId: string;
  readonly clueTier: WolfClueTier;
  readonly clueInstruction: string;
  readonly createdAt: string;
}

type WolfHackingAlertAction =
  | {
      readonly action: 'sabotage-console';
      readonly source: 'wolf-console-sabotage';
      readonly visitId: string;
      readonly targetShipId: VesselId;
      readonly targetSystemId: string;
      readonly targetSystemName: string;
      readonly mode: 'random' | 'chosen';
    }
  | {
      readonly action: 'sabotage-supplies';
      readonly source: 'wolf-supply-sabotage';
      readonly shuttleId: ShuttleId;
      readonly resourceId: ResourceId;
      readonly destroyedAmount: number;
      readonly remainingAmount: number;
    };

type WolfHackingAlertStatus =
  | { readonly state: 'pending'; readonly revision: 1 }
  | {
      readonly state: 'acknowledged';
      readonly revision: 2;
      readonly acknowledgedBy: PlayerId;
      readonly acknowledgedByInstanceId: string;
      readonly acknowledgedAt: string;
      readonly clueInstructionHandled: true;
      readonly clueInstructionHandledBy: PlayerId;
      readonly clueInstructionHandledAt: string;
      readonly overlayNoticeId: string;
      readonly overlayNoticeSequence: number;
    };

/** Facilitator-only durable queue and acknowledgement record for sabotage. */
export type WolfHackingAlert = WolfHackingAlertBase & WolfHackingAlertAction & WolfHackingAlertStatus;
export type PendingWolfHackingAlert = Extract<WolfHackingAlert, { readonly state: 'pending' }>;

/** Public session-member projection with no actor, action, clue, or target data. */
export interface PlayerHackingNotice {
  readonly id: string;
  readonly type: 'wolf-hacking-overlay-notice';
  readonly sessionId: SessionId;
  readonly sequence: number;
  readonly createdAt: string;
}

export interface AcknowledgeWolfHackingAlertResult {
  readonly status: 'acknowledged';
  readonly type: 'wolf-hacking-alert-acknowledgement';
  readonly sessionId: SessionId;
  readonly requestId: string;
  readonly alertId: string;
  readonly noticeId: string;
  readonly noticeSequence: number;
  readonly revision: 2;
}

export interface ShuttleDocking {
  readonly shuttleId: ShuttleId;
  readonly shipId: VesselId;
  readonly dockedAt: Timestamp;
}

export interface ShuttleVisit {
  readonly id: EventId;
  readonly shuttleId: ShuttleId;
  readonly shipId: VesselId;
  readonly action: 'docked' | 'departed';
  readonly occurredAt: Timestamp;
}

export type HummingbirdHarvestStatus = 'pending' | 'resolved';

/** Private server-owned Hummingbird roll and player allocation receipt. */
export interface HummingbirdHarvest {
  readonly sessionId: SessionId;
  readonly ownerUid: PlayerId;
  readonly turn: number;
  readonly hostShipId: VesselId;
  readonly revision: number;
  readonly status: HummingbirdHarvestStatus;
  readonly rolls: readonly [number, number];
  readonly foodDieIndex?: 0 | 1;
  readonly food?: number;
  readonly water?: number;
  readonly requestId: string;
  readonly createdAt: Timestamp;
  readonly resolvedAt?: Timestamp;
}

export type SeatStatus = 'open' | 'claimed' | 'locked';

export interface Seat {
  readonly id: SeatId;
  readonly sessionId: SessionId;
  /** Stable canonical role id; absent only on pre-0.3.12 legacy documents. */
  readonly roleId?: RoleId;
  readonly label: string;
  readonly factionId: VesselId | null;
  readonly status: SeatStatus;
  /** Set only by the server after a successful claim. */
  readonly holderUid: PlayerId | null;
  readonly claimedAt: Timestamp | null;
}

export type PlayerRole = 'player' | 'gm' | 'observer';

export type ShipActionClosureReason = 'reached-new-eden' | 'lost-in-nebula' | 'reactor-given-to-station';

/** The face that lost the reader's ship in the Deep Nebula, under the printed Home or Deluxe rules. */
export interface MemberNebulaLoss {
  readonly shipId: string;
  readonly face: number;
  readonly edition: 'home' | 'deluxe';
}

/** Why a ship takes no further fleet action, and from which cycle. */
export interface ShipActionClosure {
  readonly reason: ShipActionClosureReason;
  readonly cycle: number;
  /** `reached-new-eden` only: whether the ship arrived through the Ring or the Nebula. */
  readonly via?: 'ring' | 'nebula';
  /** `lost-in-nebula` only: the people aboard when the ship was lost. */
  readonly populationLost?: number;
}

export type PlayerEscapeStatus = 'pending' | 'fled';

/** #620 review 8 N2: what a facilitator's escape record repair did, on the player record. */
export interface EscapeRecordRepairNote {
  readonly requestId: string;
  readonly outcome: 'restored' | 'cleared';
  readonly shipId?: VesselId;
  /** The unreadable record it replaced, bounded by the server. */
  readonly replaced: string;
  readonly actorUid: string;
  readonly cycle: number;
  readonly recordedAt: string;
}

/** Server-owned transition after the player's authoritative ship is destroyed. */
export interface PlayerEscapeState {
  readonly status: PlayerEscapeStatus;
  readonly shipId: VesselId;
  readonly destructionEventId: EventId;
  readonly revision: number;
  readonly fleeRequestId?: string;
}

export interface Player {
  readonly uid: PlayerId;
  readonly sessionId: SessionId;
  readonly displayName: string;
  readonly role: PlayerRole;
  readonly seatId: SeatId | null;
  /** Server-assigned printed role, separate from local device authority. */
  readonly assignedRoleId?: RoleId | null;
  /** Historical printed role retained after an in-game replacement. */
  readonly replacementRoleId?: RoleId | null;
  /** Former command holder is deliberately unassigned until the GM gives a new role. */
  readonly replacementStatus?: 'awaiting-re-role' | null;
  /** Presence is included in the GM roster projection. */
  readonly connected?: boolean;
  /** Current server heartbeat used by GM-only active-player choices. */
  readonly lastSeenAt?: Timestamp;
  /** True only when the GM roster parsed lastSeenAt from a Firestore Timestamp. */
  readonly lastSeenAtValid?: boolean;
  /** Monotonic server-owned connection identity used to reject stale cleanup. */
  readonly connectionGeneration?: number;
  /** Nonbinding casting preference; it never grants a role or vessel. */
  readonly shipPreferenceId?: VesselId | null;
  /** Server-authoritative command post held by this device until explicitly released. */
  readonly activeConsoleRoleId?: RoleId | null;
  /** Server-owned group identity used to scope the current operational roster; group documents remain private. */
  readonly fleetGroupId?: GroupId | null;
  readonly escapeState?: PlayerEscapeState;
  /** #620: a stored escape record is present but no longer reads; the facilitator can repair it. */
  readonly escapeStateMalformed?: true;
  /** #620 review 8: the ship an unreadable record still names, for the repair's preview. */
  readonly escapeStateMalformedShipId?: VesselId;
  /** 0.6.4 (#596 X2): the record carries a kick (a stored kickedAt), so it can never take a replacement role. */
  readonly kicked?: true;
  /** #620 review 8 N2: the facilitator's last repair of this player's escape record. */
  readonly escapeRepair?: EscapeRecordRepairNote;
  /** This player's own committed candidate result, written by the server for their ship's crew. */
  readonly candidateDisposition?: PlayerCandidateDisposition;
  readonly joinedAt: Timestamp;
}

export interface PlayerCandidateDisposition {
  readonly code: NewEdenCandidateCode;
  readonly outcome: 'crossed' | 'reached' | 'lost' | 'left-behind' | 'cannibalised' | 'settled';
  readonly cycle: number;
}

/** Facilitator-only server decision that may be consumed by one replacement assignment. */
export interface ReplacementEligibilityProjection {
  readonly sessionId: SessionId;
  readonly targetUid: PlayerId;
  readonly eligible: boolean;
  readonly reason: 'dead' | 'arrested' | 'removed' | 'late';
  readonly revision: number;
  readonly recordedAt?: Timestamp;
}

/** One browser/device that has independently claimed GM authority. */
export interface GmInstance {
  readonly id: Id;
  readonly sessionId: SessionId;
  readonly uid: PlayerId;
  readonly name: string;
  readonly deviceLabel: string;
  readonly responsibility?: 'main' | 'assistant';
  /** Normalized responsibility projection; legacy singular data remains readable. */
  readonly responsibilities?: readonly ('main' | 'assistant')[];
  /** Optional server-owned write target for the current GM ship view. */
  readonly shipConsoleWriteGrant?: {
    readonly shipId: VesselId;
    readonly grantedAt: Timestamp;
  };
  readonly claimedAt: Timestamp;
}

export interface ShipConfettiEvent {
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly type: 'ship-confetti';
  readonly shipId: VesselId;
  readonly shipName: string;
  readonly actorName: string;
  readonly actorRoleName: string;
  readonly createdAt: Timestamp;
}

export interface FullscreenAlertEvent {
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly type: 'fullscreen-alert';
  readonly sourceRoleName: string;
  readonly message: string;
  readonly createdAt: Timestamp;
}

export const MAINTENANCE_EVENT_ACTIONS = [
  'begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'production', 'bays', 'end', 'additional-labour',
] as const;
export type MaintenanceEventAction = typeof MAINTENANCE_EVENT_ACTIONS[number];
export const MAINTENANCE_EVENT_RESULT_STEPS = ['0', '1', '2', '3', '4', '5', '6', '7'] as const;
export type MaintenanceEventResultStep = typeof MAINTENANCE_EVENT_RESULT_STEPS[number];
export type MaintenanceEventResults = Partial<Record<MaintenanceEventResultStep, string>>;

export interface MaintenanceEvent {
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly type: 'maintenance';
  readonly shipId: VesselId;
  readonly shipName: string;
  readonly action: MaintenanceEventAction;
  readonly results: MaintenanceEventResults;
  readonly createdAt: Timestamp;
}

export interface TimerPauseEvent {
  readonly reason?: 'empty-session' | 'turn-interstitial';
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly type: 'timer-pause';
  readonly action: 'paused' | 'resumed';
  readonly turn: number;
  readonly window: AirspaceWindow;
  readonly actorName: string;
  readonly createdAt: Timestamp;
}

export interface AndroidProofEvent {
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly type: 'android-proof-disclosed';
  readonly actorUid: PlayerId;
  readonly createdAt: Timestamp;
}

export interface CrisisStateEvent {
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly type: 'crisis-state';
  readonly crisisId: string;
  readonly state: CrisisStateName;
  readonly title: string;
  readonly createdAt: Timestamp;
}

export type SessionEvent =
  | ShipConfettiEvent
  | FullscreenAlertEvent
  | MaintenanceEvent
  | TimerPauseEvent
  | AndroidProofEvent
  | CrisisStateEvent;

export type DamageDraw = {
  readonly id: EventId;
  readonly sessionId: SessionId;
  readonly shipId: VesselId;
  readonly createdAt: Timestamp;
} & (
  | {
    readonly type: 'ship-damage';
    readonly card: string;
    readonly systemId: string;
    readonly systemName: string;
    readonly recycled: boolean;
  }
  /** Legacy destruction records may omit podCapacity; new records always carry it. */
  | { readonly type: 'ship-destroyed'; readonly podCapacity?: number }
);

/** Anything the server generated and only some players may read. */
export interface SecretRecord {
  readonly id: Id;
  readonly sessionId: SessionId;
  readonly visibleToUids: readonly PlayerId[];
  readonly payload: Readonly<Record<string, unknown>>;
  readonly createdAt: Timestamp;
}


export interface AegisEnrichedWarheadView {
  readonly type: 'aegis-enriched-warhead-view';
  readonly sessionId: string;
  readonly attackId: string | null;
  readonly turn: number;
  readonly revision: number;
  readonly choiceStatus: 'pending' | 'enriched' | 'passed' | 'unavailable';
  readonly eligible: boolean;
  readonly oreCost: 5;
}

export interface AegisEnrichedWarheadResult {
  readonly type: 'aegis-enriched-warhead-result';
  readonly status: 'committed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly view: AegisEnrichedWarheadView;
}
