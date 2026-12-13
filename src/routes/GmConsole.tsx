import WolfBoardingSettlementForm from '@/components/WolfBoardingSettlementForm';
import WolfBoardingSpecialChoicePanel from '@/components/WolfBoardingSpecialChoicePanel';
import CandidatePreparationPanel from '@/components/CandidatePreparationPanel';
import DiseaseOutbreakFields from '../components/DiseaseOutbreakFields';
import { populationForShip, populationTrackForShip } from '@/data/shipPopulation';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate } from 'react-router-dom';
import ArrestPosseCalculator from '@/components/ArrestPosseCalculator';
import GmVipHostVisitControl from '@/components/GmVipHostVisitControl';
import { resolveArrestPosse } from '@/lib/arrestPosseService';
import { resolveArrestCaseDisposition } from '@/lib/arrestCaseDispositionService';
import { ClientGuardError } from '@/lib/clientGuardError';
import EmergencyTimerPauseControl from '@/components/EmergencyTimerPauseControl';
import WolfAttackRecoveryControl from '@/components/WolfAttackRecoveryControl';
import DradisEffectControls from '@/components/DradisEffectControls';
import GmWolfDecisionSummary from '@/components/GmWolfDecisionSummary';
import { projectWolfAttackGmAftermathView, WolfAttackGmAftermathView } from '@/components/WolfAttackGmAftermathView';
import PdfNewsRelayAuditLog from '@/components/PdfNewsRelayAuditLog';
import { GmWolfAmnestyPanel } from '@/components/WolfCommanderAmnestyPanels';
import ShipPlot from '@/components/ShipPlot';
import { useFleetGroupNavigation } from '@/lib/useFleetGroupNavigation';
import GmMutinyRecovery from '@/components/GmMutinyRecovery';
import { GmSetupChecklist } from '@/components/GmSetupChecklist';
import UnionCraftStartingHostPanel from '@/components/UnionCraftStartingHostPanel';
import PursuitTracker from '@/components/PursuitTracker';
import { pursuitSiteRuleForShip } from '@/data/pursuit';
import JumpFailureAdjudicationPanel from '@/components/JumpFailureAdjudicationPanel';
import PursuitEmergencyWindowPanel from '@/components/PursuitEmergencyWindowPanel';
import { shipForRole } from '../../functions/src/crewAccess';
import LiveChangeRegion from '@/components/LiveChangeRegion';
import DecisionAttribution from '@/components/DecisionAttribution';
import RoleConsoleTemplate from '@/components/RoleConsoleTemplate';
import { PresidentialElectionWorkspaceView } from '@/components/PresidentialElectionWorkspace';
// The election workspace's look; without it /gm depends on the election screen loading first.
import './presidential-office.css';
import { ApproachingVesselResponseWorkspaceView } from '@/components/ApproachingVesselResponseWorkspace';
import ResourceIcon from '@/components/ResourceIcon';
import { DRADIS_RESIZE_MS } from '@/components/dradisMotion';
import { normalizeDisplayName } from '@/lib/displayName';
import { inlineRoleName, inlineRoleTitle, personName, roleTitle, vesselName } from '@/lib/personName';
import { loyaltyKindLabel } from '@/lib/loyaltyLabel';
import { nextGmClockUpdate } from '@/lib/gmClock';
import { sessionServerNow, useSessionServerClock } from '@/lib/useServerClock';
import { sessionSnapshotAuthorityFor, sessionSnapshotAuthorityVersion } from '@/lib/sessionSnapshotAuthority';
import { RESOURCE_DEFINITIONS, resourcesForShip, type ResourceId } from '@/data/resources';
import { counterRulingChangeText } from '@/lib/counterRulingNoteText';
import { AEGIS_FIGHTER_WING_CAPACITY, FIGHTER_WING_IDS } from '@/data/aegisConsoles';
import { consoleSabotageTargetsForShip } from '@/data/consoleSabotageTargets';
import { findVessel, SHIPS, SMALL_SHIPS } from '@/data/ships';
import {
  escapeRecordRepairReason, previewEscapeRecordRepair, repairCrewEscapeRecord,
} from '@/lib/escapeRecordRepairService';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { ORIGIN_GALACTIC_COORDINATE } from '@/data/ships';
import { activeFleetShipIds, CONSOLE_ROLES, DEFAULT_ACTIVE_ROLE_IDS } from '@/data/roles';
import {
  canOfferJointEngineeringRole,
  isJointEngineeringRoleId,
  isValidRoleConfiguration,
  JOINT_ENGINEERING_ROLE_IDS,
  MAX_PLAYER_PRESET,
  MIN_PLAYER_PRESET,
  recommendedPlayerCountForRoleIds,
  recommendedRoleIds,
} from '@/data/rolePresets';
import {
  kickGmInstance,
  kickPlayer,
  assignRole,
  releaseRole,
  setReplacementEligibility,
  assignReplacementRole,
  confirmSetup,
  setDebriefMode,
  setPressEnabled,
  setFacilitatorResponsibility,
  setFacilitatorCensusNote,
  calculateArrestPosse,
  deliverWolfCultIntelligence,
  authorUniversalArbourVision,
  authorFacilitatorRuleCall,
  setCandidatePlanCheckpoint,
  transitionCrisis,
  setDiseaseQuarantine,
  admitVoyage33,
  recordZealotryResponse,
  recordCivilUnrestResolution,
  applyShipCounterSteps,
  advanceTurn,
  startGame,
  setFighterWingCount,
  scavengeDestroyedShipStores,
  extendAirspaceWindow,
  setWolfAttackWindow,
  getWolfAttackThreatWindowOptions,
  stageWolfAttackPreparation,
  declareWolfAttack as declareWolfAttackCommand,
  advanceWolfAttackToLongRange as advanceWolfAttackToLongRangeCommand,
  recheckWolfAttackHold as recheckWolfAttackHoldCommand,
  releaseWolfRangeLock as releaseWolfRangeLockCommand,
  settleWolfBoarding as settleWolfBoardingCommand,
  type WolfBoardingSettlementResult,
  startWolfConsoleVisit,
  resolveWolfConsoleSabotage,
  replayTurnStartAnnouncement,
  type ShipCounterBatchResult,
  type TurnStartReplayAudience,
  type CommandDisposition,
  type WolfConsoleVisitReply,
} from '@/lib/sessionService';
import { recordApproachingVesselResponse } from '@/lib/approachingVesselResponseService';
import {
  castPresidentialBallot,
  configurePresidentialElection,
  resolvePresidentialElection,
} from '@/lib/presidentialElectionService';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';
import { useFacilitatorFeed, type LoadFacilitatorFeedListeners } from '@/lib/facilitatorFeed';
import { useMotionPreference } from '@/lib/motionPreference';
import { hasActiveTurnTimer, phaseForSession, turnPhaseReadout } from '@/lib/turnPhase';
import { facilitatorQueueFor } from '@/lib/facilitatorQueue';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useScrollableTabStop } from '@/hooks/useScrollableTabStop';
import { FLEET_PARTITION_HOLD, isFleetPartitionHold, normalizeCommandError } from '@/lib/commandErrors';
import { unconfirmedFleetPartitionGroupIds } from '@/lib/fleetPartitionWarning';
import { fleetGroupPartName } from '@/lib/fleetPartName';
import { useCommandClient } from '@/lib/commandClientContext';
import { caughtErrorMessage } from '@/lib/commandClient';
// #596: support is named as the Battle Sheet names it when its operator assigns the hits.
import { rangeWeaponLabel } from '@/lib/wolfContactCopy';
import {
  resetSessionWaiver,
  SESSION_WAIVER_RESET_EVENT,
} from '@/lib/sessionWaiver';
import {
  COUNTER_COMMAND_COALESCE_MS,
  previewPopulationChange,
  previewResourceChange,
  previewUnrestChange,
  type CounterPreview,
  type CounterStep,
} from '@/lib/counterPreview';
import type {
  AirspaceWindow,
  ArrestPosseCalculation,
  GameSession,
  GmInstance,
  Player,
  SmallShipId,
  WolfAttackPreparationModifierId,
  WolfAttackRange,
  WolfAttackWindowStatus,
  WolfClueDisclosure,
  ArbourVision,
  FacilitatorRuleCall,
} from '@/types/game';
import type { WolfAttackThreatWindowOptions } from '@/lib/sessionService';
import { clearSessionDraft, readSessionDraft } from '@/lib/sessionDraftStorage';
import {
  facilitatorTextDraft,
  parseArbourVisionDraft,
  parseCensusNoteDraft,
  parseRuleCallDraft,
  parseWolfCultIntelligenceDraft,
  type FacilitatorTextDraftScope,
} from '@/lib/facilitatorTextDraft';

import {
  CRISIS_KINDS,
  CRISIS_KIND_LABELS,
  CRISIS_DELIVERY_PRESSURES,
  ZEALOTRY_RESPONSE_ACTIONS,
  isCrisisKind,
  nextCrisisStates,
  type CrisisKind,
  type CrisisDeliveryPressure,
  type CrisisStateName,
  type ZealotryResponseAction,
  type ApproachingVesselResponseInput,
} from '@/types/crisis';
import { isWireSafeEntityId } from '@/types/identifiers';
import {
  REPLACEMENT_ELIGIBILITY_REASONS,
  REPLACEMENT_ROLE_CATALOG,
  replacementRoleAvailableForSession,
} from '@/data/replacementRoles';
import { clockTime } from '@/lib/clockTime';
import { serverInstantFrom } from '@/lib/deadlineTimeLeft';
import { DeadlineTimeLeft } from '@/components/DeadlineTimeLeft';
import { WOLF_ATTACK_STEP_LABELS } from '@/lib/wolfAttackStepLabels';

const ACTIVE_PLAYER_PRESENCE_LEASE_MS = 45_000;

/** Mirrors Functions isActivePlayer for the server-backed GM roster projection. */
// A display and gate of other players' presence on the server-backed roster, measured on the
// session's server-time floor (617-A1). This device's own lease renewal (the App heartbeat) is a
// write timing and stays on the device clock.
function isCurrentActivePlayer(player: Player, now = sessionServerNow()): boolean {
  if (player.connected !== true) return false;
  if (player.lastSeenAtValid === false) return false;
  if (player.lastSeenAt === undefined) return true;
  if (player.lastSeenAtValid !== true) return false;
  const seenAt = Date.parse(player.lastSeenAt);
  return Number.isFinite(seenAt) && now - seenAt < ACTIVE_PLAYER_PRESENCE_LEASE_MS;
}

const Voyage33MovementWorkspace = lazy(() => import('@/components/Voyage33MovementWorkspace'));
const SameTableTradeBaselineWorkspace = lazy(() => import('@/components/SameTableTradeBaselineWorkspace'));
const GmStarmapModule = lazy(() => import('@/components/GmStarmapModule'));
const GmScoutRevealController = lazy(() => import('@/components/GmScoutRevealController'));
const SmallShipOperations = lazy(() => import('@/components/SmallShipOperations'));
const AwayMissionStartPanel = lazy(() => import('@/components/AwayMissionStartPanel'));
const AutomaticProcedureReceiptsPanel = lazy(() => import('@/components/AutomaticProcedureReceiptsPanel'));
const BoardingSecurityTeamWorkspace = lazy(() => import('@/components/BoardingSecurityTeamWorkspace'));

const SMALL_SHIP_CAPTAIN_ROLE_IDS: Readonly<Record<SmallShipId, string>> = {
  gorgoneion: 'gorgoneion-captain',
  'capybara-small': 'capybara-small-captain',
  warrior: 'warrior-captain',
  vulcan: 'vulcan-captain',
};

const WOLF_PREPARATION_CARD_TYPES = [
  { id: 'wolf-fighter-wing', label: 'Fighter Wing' },
  { id: 'wolf-assault-transport', label: 'Assault Transport' },
  { id: 'wolf-destroyer', label: 'Destroyer' },
  { id: 'wolf-cruiser', label: 'Cruiser' },
  { id: 'wolf-strikecarrier', label: 'Fleet Strikecarrier' },
  { id: 'wolf-battlestation', label: 'Battlestation' },
] as const;

const WOLF_CLUE_ACTION_LABELS: Readonly<Record<WolfClueDisclosure['action'], string>> = {
  'sabotage-console': 'Console sabotage',
  'sabotage-supplies': 'Supply sabotage',
  'homing-beacon': 'Homing beacon',
  'provide-intel': 'Intelligence dispatch',
};
const WOLF_CLUE_TIER_LABELS: Readonly<Record<WolfClueDisclosure['clueTier'], string>> = {
  none: 'No clue',
  'natural-change': 'Natural or accidental change',
  'wolf-activity': 'Wolf activity',
  'wolf-activity-hint': 'Wolf activity with hint',
  'strong-hint': 'Strong hint',
  'traitor-name': 'Traitor name',
};
const WOLF_PREPARATION_MODIFIERS: readonly { id: WolfAttackPreparationModifierId; label: string }[] = [
  { id: 'enriched-warheads', label: 'Enriched warheads' },
  { id: 'pallas-boarding-rerolls', label: 'Pallas // boarding rerolls' },
  { id: 'chepu-boarding-support', label: 'Chepu // boarding support' },
  { id: 'engineering-service-shuttle-support', label: 'Engineering/service shuttle support' },
  { id: 'aegis-boarding-rerolls', label: 'AEGIS // boarding rerolls' },
  { id: 'rosal-militia-leader', label: 'Rosal Militia Leader' },
  { id: 'wolf-commander-boarding-lead', label: 'Wolf Commander // boarding lead' },
];

// A slash compound (Engineering/service) may break after its slash, never inside a word.
function breakAfterSlash(label: string): ReactNode {
  const at = label.search(/\w\/\w/);
  return at < 0 ? label : <>{label.slice(0, at + 2)}<wbr />{label.slice(at + 2)}</>;
}

interface PlayerRoleGroup {
  readonly id: string;
  readonly label: string;
  readonly players: readonly Player[];
}

interface ShipRoleGroupsProps {
  readonly roles: typeof CONSOLE_ROLES;
  readonly renderRole: (role: typeof CONSOLE_ROLES[number]) => ReactNode;
}

const KNOWN_CONSOLE_ROLE_IDS = new Set(CONSOLE_ROLES.map((role) => role.id));

type CounterTarget =
  | { readonly counter: 'resource'; readonly shipId: string; readonly resourceId: ResourceId }
  | { readonly counter: 'unrest' | 'population'; readonly shipId: string };

interface StagedCounter {
  readonly target: CounterTarget;
  /** The authoritative number shown when this local run began. */
  readonly baseAmount: number;
  readonly steps: readonly CounterStep[];
  readonly sending: boolean;
  readonly stale?: boolean;
  readonly staleRevision?: number | undefined;
  readonly staleSnapshotVersion?: number | undefined;
  readonly retryBlock?: 'alert' | 'refresh' | undefined;
  /** #620: the facilitator's public note for the crew, taken from the ship's note field at send. */
  readonly publicNote?: string;
}

interface CounterDraftOwner {
  readonly sessionId: string;
  readonly uid: string;
  readonly instanceId: string;
}

interface DetachedCounterDraft {
  readonly ownerKey: string;
  readonly counterKey: string;
  readonly staged: StagedCounter;
}

const detachedStaleCounterDrafts = new Map<string, DetachedCounterDraft>();

function counterDraftOwnerKey(owner: CounterDraftOwner): string {
  return JSON.stringify([owner.sessionId, owner.uid, owner.instanceId]);
}

function counterDraftRegistryKey(owner: CounterDraftOwner, key: string): string {
  return JSON.stringify([counterDraftOwnerKey(owner), key]);
}

function acceptedCounterSnapshotVersion(owner: CounterDraftOwner | null): number | undefined {
  if (!owner) return undefined;
  return sessionSnapshotAuthorityVersion(sessionSnapshotAuthorityFor(owner.sessionId, owner.uid));
}

function activeCounterDraftOwner(
  session: GameSession | null | undefined,
  me: Player | null | undefined,
  instance: GmInstance | null | undefined,
): CounterDraftOwner | null {
  if (!session || !me || me.role !== 'gm' || !instance ||
      instance.sessionId !== session.id || instance.uid !== me.uid) return null;
  return { sessionId: session.id, uid: me.uid, instanceId: instance.id };
}

function restoreDetachedCounterDrafts(owner: CounterDraftOwner): Readonly<Record<string, StagedCounter>> {
  const ownerKey = counterDraftOwnerKey(owner);
  const restored: Record<string, StagedCounter> = {};
  for (const [registryKey, draft] of detachedStaleCounterDrafts) {
    if (draft.ownerKey !== ownerKey) continue;
    restored[draft.counterKey] = { ...draft.staged, sending: false };
    detachedStaleCounterDrafts.delete(registryKey);
  }
  return restored;
}

function saveDetachedCounterDraft(owner: CounterDraftOwner, key: string, staged: StagedCounter): void {
  if (!staged.stale) return;
  detachedStaleCounterDrafts.set(counterDraftRegistryKey(owner, key), {
    ownerKey: counterDraftOwnerKey(owner),
    counterKey: key,
    staged: { ...staged, sending: false },
  });
}

function removeDetachedCounterDraft(owner: CounterDraftOwner | null, key: string): void {
  if (owner) detachedStaleCounterDrafts.delete(counterDraftRegistryKey(owner, key));
}

function counterKey(target: CounterTarget): string {
  return target.counter === 'resource'
    ? `${target.counter}:${target.shipId}:${target.resourceId}`
    : `${target.counter}:${target.shipId}`;
}

function previewCounter(target: CounterTarget, amount: number, steps: readonly CounterStep[]): CounterPreview {
  if (target.counter === 'resource') return previewResourceChange(amount, steps);
  if (target.counter === 'unrest') return previewUnrestChange(amount, steps);
  return previewPopulationChange(target.shipId, amount, steps);
}

function counterAmountFromSession(session: GameSession, target: CounterTarget): number | undefined {
  if (target.counter === 'resource') {
    return resourcesForShip(target.shipId, session.shipResources)?.[target.resourceId];
  }
  if (target.counter === 'unrest') return session.shipUnrest?.[target.shipId] ?? 0;
  return populationForShip(target.shipId, session.shipSurvivors);
}

function counterTargetLabel(target: CounterTarget): string {
  if (target.counter === 'resource') {
    return RESOURCE_DEFINITIONS.find((resource) => resource.id === target.resourceId)?.label ?? target.resourceId;
  }
  return target.counter === 'unrest' ? 'Civil Unrest' : 'Survivor Population';
}

function hasAuthoritativeCounterAlert(
  session: GameSession | null | undefined,
  target: CounterTarget,
): boolean {
  if (target.counter === 'unrest') return Boolean(session?.unrestAlerts?.[target.shipId]);
  if (target.counter === 'population') return Boolean(session?.populationAlerts?.[target.shipId]);
  return false;
}

function sendStagedCounter(staged: StagedCounter): Promise<ShipCounterBatchResult | null> {
  const { target, steps } = staged;
  const note = staged.publicNote ? [staged.publicNote] as const : [] as const;
  if (target.counter === 'resource') {
    return applyShipCounterSteps(
      target.shipId,
      { counter: 'resource', resourceId: target.resourceId },
      steps,
      ...note,
    );
  }
  return applyShipCounterSteps(target.shipId, { counter: target.counter }, steps, ...note);
}

function ShipRoleGroups({ roles, renderRole }: ShipRoleGroupsProps) {
  const shipRoleIds = new Set<string>(SHIPS.map((ship) => ship.id));
  const independentRoles = roles.filter((role) => !shipRoleIds.has(role.shipId));

  return (
    <div className="gm-role-groups">
      {SHIPS.map((ship) => {
        const rolesAboard = roles.filter((role) => role.shipId === ship.id);
        if (rolesAboard.length === 0) return null;
        return (
          <section className="gm-role-group" role="group" aria-label={`${ship.name} roles`} key={ship.id}>
            <header className="gm-role-group__header">
              <img src={ship.flag} alt={`${ship.name} flag`} />
              <span>{ship.name}</span>
            </header>
            <div className="gm-role-group__roles">{rolesAboard.map(renderRole)}</div>
          </section>
        );
      })}
      {independentRoles.length > 0 && (
        <section className="gm-role-group gm-role-group--independent" role="group" aria-label="Independent roles">
          <header className="gm-role-group__header"><span>Independent stations</span></header>
          <div className="gm-role-group__roles">{independentRoles.map(renderRole)}</div>
        </section>
      )}
    </div>
  );
}

function groupConnectedPlayers(players: readonly Player[]): readonly PlayerRoleGroup[] {
  const assignedRoleIds = new Set(CONSOLE_ROLES.map((role) => role.id));
  const groups: PlayerRoleGroup[] = CONSOLE_ROLES.map((role) => {
    const shipName = SHIPS.find((ship) => ship.id === role.shipId)?.name ??
      role.shipId.replaceAll('-', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
    return {
      id: role.id,
      label: `${shipName} // ${role.name}`,
      players: players.filter((player) => player.activeConsoleRoleId === role.id),
    };
  });
  groups.push(
    {
      id: 'gm',
      label: 'GM',
      players: players.filter((player) => player.role === 'gm' && !player.activeConsoleRoleId),
    },
    {
      id: 'observer',
      label: 'Observer',
      players: players.filter((player) => player.role === 'observer' && !player.activeConsoleRoleId),
    },
    {
      id: 'unassigned',
      label: 'Unassigned',
      players: players.filter((player) => player.role === 'player' &&
        (!player.activeConsoleRoleId || !assignedRoleIds.has(player.activeConsoleRoleId))),
    },
  );
  return groups
    .filter((group) => group.players.length > 0)
    .map((group) => ({
      ...group,
      players: [...group.players].sort((left, right) =>
        normalizeDisplayName(left.displayName).localeCompare(normalizeDisplayName(right.displayName))),
    }));
}

function knownRoleIds(roleIds: readonly string[]): readonly string[] {
  return roleIds.filter((roleId) => roleId !== 'press-officer' && KNOWN_CONSOLE_ROLE_IDS.has(roleId));
}

function normalizeRoleDraft(roleIds: readonly string[]): readonly string[] {
  const knownRoleIds = roleIds.filter((roleId) =>
    roleId !== 'press-officer' && KNOWN_CONSOLE_ROLE_IDS.has(roleId));
  const recommendedPlayerCount = recommendedPlayerCountForRoleIds(knownRoleIds);
  if (recommendedPlayerCount !== undefined) return [...recommendedRoleIds(recommendedPlayerCount)];
  return knownRoleIds.filter((roleId) =>
    !isJointEngineeringRoleId(roleId) ||
    canOfferJointEngineeringRole(knownRoleIds, roleId));
}

function sameRoleConfiguration(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const counts = new Map<string, number>();
  for (const roleId of left) counts.set(roleId, (counts.get(roleId) ?? 0) + 1);
  for (const roleId of right) {
    const count = counts.get(roleId);
    if (!count) return false;
    if (count === 1) counts.delete(roleId);
    else counts.set(roleId, count - 1);
  }
  return counts.size === 0;
}

export interface GmConsoleProps {
  /** The facilitator feed's listeners. Production omits it and loads Firestore lazily. */
  readonly loadFacilitatorFeedListeners?: LoadFacilitatorFeedListeners;
}

export default function GmConsole({ loadFacilitatorFeedListeners }: GmConsoleProps = {}) {
  const { reducedMotion } = useMotionPreference();
  const commands = useCommandClient();
  const session = useSessionStore((state) => state.session);
  const sessionId = session?.id;
  const activeRoleIds = useMemo(
    () => (session?.activeRoleIds ?? DEFAULT_ACTIVE_ROLE_IDS)
      .filter((roleId) => roleId !== 'press-officer'),
    [session?.activeRoleIds],
  );
  const serverRoleIds = knownRoleIds(activeRoleIds);
  const normalizedServerRoleIds = normalizeRoleDraft(serverRoleIds);
  const me = useSessionStore((state) => state.me);
  const seats = useSessionStore((state) => state.seats);
  const local = useSessionStore((state) => state.gmInstance);
  const isGm = useSessionStore(selectIsGm);
  const pendingCommands = useSessionStore((state) => state.pendingCommands);
  const gmRecoveryPending = useSessionStore((state) => state.gmRecoveryPending);
  const connection = useSessionStore((state) => state.connection);
  const sessionSnapshotFreshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const setupReceipt = useSessionStore((state) => state.gmSetupReceipt);
  const loyaltyCensus = useSessionStore((state) => state.gmLoyaltyCensus);
  const gmWolfCultIntelligence = useSessionStore((state) => state.gmWolfCultIntelligence);
  const queuedKicks = new Set(
    pendingCommands.flatMap((command) =>
      command.kind === 'kickGmInstance' ? [command.payload.targetInstanceId] : []),
  );
  const queuedPlayerKicks = new Set(
    pendingCommands.flatMap((command) =>
      command.kind === 'kickPlayer' ? [command.payload.targetUid] : []),
  );
  const [facilitatorFeedState, facilitatorFeed] = useFacilitatorFeed(loadFacilitatorFeedListeners);
  const {
    instances, connectedPlayers, allPlayers, replacementEligibility, events, damageDraws, loading,
    wolfAttackWindow, wolfAttackPreparation, wolfAttackState, wolfAssignment, wolfActionReceipt,
    wolfSuspicionHistory, wolfClueDisclosure, arrestPosseCalculation, arrestCase,
    arrestPosseCalculationGeneration, approachingVesselResponse: gmApproachingVesselResponse,
  } = facilitatorFeedState;
  // #645 F2: players by display name and role title, facilitators by console name; never by uid.
  // One rule for a person the roster no longer holds, so the census, receipts, history, clue and
  // cult leader name them alike: "Crew member N" from their census row, else "another crew member".
  const missingCrewName = (uid: string) => {
    const row = loyaltyCensus?.entries.findIndex((entry) => entry.uid === uid) ?? -1;
    return row >= 0 ? `Crew member ${row + 1}` : 'another crew member';
  };
  const playerName = (uid: string) => personName(uid, { players: allPlayers, fallback: missingCrewName(uid) });
  const playerDisplayName = (uid: string) => {
    const player = allPlayers.find((candidate) => candidate.uid === uid);
    return player ? normalizeDisplayName(player.displayName) : missingCrewName(uid);
  };
  const censusName = playerName;
  const facilitatorName = (uid: string | undefined) => {
    if (!uid) return undefined;
    const instance = instances.find((candidate) => candidate.uid === uid);
    const player = allPlayers.find((candidate) => candidate.uid === uid);
    return instance?.name || (player ? normalizeDisplayName(player.displayName) : undefined);
  };
  const electionVoters = useMemo(() => connectedPlayers.flatMap(player => {
    if (player.role !== 'player' || !player.connected || player.replacementStatus != null || player.escapeState) return [];
    const assigned = player.assignedRoleId && player.assignedRoleId !== 'press-officer' ? player.assignedRoleId : undefined;
    const seat = player.seatId && player.seatId !== 'press-officer' ? player.seatId : undefined;
    if (assigned && seat && assigned !== seat) return [];
    const roleId = assigned ?? seat;
    if (!roleId || !activeRoleIds.includes(roleId)) return [];
    return [{ uid: player.uid, displayName: player.displayName || 'Fleet member' }];
  }), [activeRoleIds, connectedPlayers]);
  const [replacementTargetUid, setReplacementTargetUid] = useState('');
  const [replacementReason, setReplacementReason] = useState<typeof REPLACEMENT_ELIGIBILITY_REASONS[number]>('dead');
  const [replacementRoleId, setReplacementRoleId] = useState('wolf-commander');
  const [replacementRevision, setReplacementRevision] = useState(0);
  const [replacementSetupRevision, setReplacementSetupRevision] = useState(0);
  const [replacementMessage, setReplacementMessage] = useState<string | null>(null);
  // 0.6.3 round 4 (#681, #596): the last name each player had on the roster. The facilitator feed empties the
  // roster while it re-verifies authority (#502) and the chosen player stays chosen, so a refusal names the player
  // as they were last named, not as the roster reads when the refusal arrives.
  const lastRosterNames = useRef(new Map<string, string>());
  useEffect(() => {
    for (const player of allPlayers) {
      const name = typeof player.displayName === 'string' ? player.displayName.trim() : '';
      if (name) lastRosterNames.current.set(player.uid, name);
      else lastRosterNames.current.delete(player.uid);
    }
  }, [allPlayers]);
  // #620: a confirmed repair of a crew member's escape record that no longer reads.
  const [escapeRepairConfirmUid, setEscapeRepairConfirmUid] = useState<string | null>(null);
  const [escapeRepairBusy, setEscapeRepairBusy] = useState(false);
  const [escapeRepairMessage, setEscapeRepairMessage] = useState<string | null>(null);
  const [replacementDecisionAttribution, setReplacementDecisionAttribution] = useState<{
    readonly actorUid: string;
    readonly recordedAt: string;
  } | null>(null);
  const [replacementBusy, setReplacementBusy] = useState(false);
  const [castingDraftRoles, setCastingDraftRoles] = useState<Readonly<Record<string, string>>>({});
  const [castingMutationUid, setCastingMutationUid] = useState<string | null>(null);
  const [castingMutationMessage, setCastingMutationMessage] = useState<string | null>(null);
  const [wolfThreatTargetGroupId, setWolfThreatTargetGroupId] = useState('');
  const [wolfThreatOptions, setWolfThreatOptions] = useState<WolfAttackThreatWindowOptions | null>(null);
  const [wolfThreatOptionsLoading, setWolfThreatOptionsLoading] = useState(false);
  const [wolfThreatSourceId, setWolfThreatSourceId] = useState('');
  const [wolfStageAdvanceMutation, setWolfStageAdvanceMutation] = useState(false);
  const [wolfRecheckMutation, setWolfRecheckMutation] = useState(false);
  const [wolfRecheckMessage, setWolfRecheckMessage] = useState<string | null>(null);
  const [wolfSettlementMutation, setWolfSettlementMutation] = useState(false);
  const [wolfSettlementMessage, setWolfSettlementMessage] = useState<string | null>(null);
  const [wolfRangeReleaseMutation, setWolfRangeReleaseMutation] = useState(false);
  const [wolfRangeReleaseMessage, setWolfRangeReleaseMessage] = useState<string | null>(null);
  const [wolfStageAdvanceMessage, setWolfStageAdvanceMessage] = useState<string | null>(null);
  const [wolfRecoveryReason, setWolfRecoveryReason] = useState('');
  const [wolfRecoveryConfirmed, setWolfRecoveryConfirmed] = useState(false);
  const [wolfConsoleActorUid, setWolfConsoleActorUid] = useState('');
  const [wolfConsoleShipId, setWolfConsoleShipId] = useState('');
  const [wolfConsoleMode, setWolfConsoleMode] = useState<'random' | 'chosen'>('random');
  const [wolfConsoleSystemId, setWolfConsoleSystemId] = useState('');
  const [wolfConsoleVisit, setWolfConsoleVisit] = useState<WolfConsoleVisitReply | null>(null);
  const [wolfConsoleMutation, setWolfConsoleMutation] = useState(false);
  const [wolfConsoleMessage, setWolfConsoleMessage] = useState<string | null>(null);
  const [censusNotes, setCensusNotes] = useState<Readonly<Record<string, string>>>({});
  const [censusNoteMutationUid, setCensusNoteMutationUid] = useState<string | null>(null);
  const [wolfCultFortressCoordinate, setWolfCultFortressCoordinate] = useState('');
  const [wolfCultSuppliesCoordinate, setWolfCultSuppliesCoordinate] = useState('');
  const [wolfCultAgentUid, setWolfCultAgentUid] = useState('');
  const [wolfCultCodeWord, setWolfCultCodeWord] = useState('');
  const [wolfCultIntelMutation, setWolfCultIntelMutation] = useState(false);
  const [wolfCultIntelMessage, setWolfCultIntelMessage] = useState<string | null>(null);
  const [arbourVisionTargetUid, setArbourVisionTargetUid] = useState('');
  const [arbourVisionKind, setArbourVisionKind] = useState<ArbourVision['kind']>('location');
  const [arbourVisionText, setArbourVisionText] = useState('');
  const [arbourVisionMutation, setArbourVisionMutation] = useState(false);
  const [arbourVisionMessage, setArbourVisionMessage] = useState<string | null>(null);
  const gmArbourVision = useSessionStore((state) => state.gmArbourVision);
  const [ruleCallAmbiguity, setRuleCallAmbiguity] = useState('');
  const [ruleCallSource, setRuleCallSource] = useState('');
  const [ruleCallDecision, setRuleCallDecision] = useState('');
  const [ruleCallAudience, setRuleCallAudience] = useState<FacilitatorRuleCall['audience']>('gm-only');
  const [ruleCallRecipientUid, setRuleCallRecipientUid] = useState('');
  const [ruleCallSupersedesCallId, setRuleCallSupersedesCallId] = useState('');
  const [ruleCallMutation, setRuleCallMutation] = useState(false);
  const [ruleCallMessage, setRuleCallMessage] = useState<string | null>(null);
  const gmFacilitatorRuleCall = useSessionStore((state) => state.gmFacilitatorRuleCall);
  const candidatePlanCheckpoint = useSessionStore((state) => state.session?.candidatePlanCheckpoint);
  const [candidatePlanExistsDraft, setCandidatePlanExistsDraft] = useState(false);
  const [candidatePlanMutation, setCandidatePlanMutation] = useState(false);
  const [candidatePlanMessage, setCandidatePlanMessage] = useState<string | null>(null);
  const gmCrisisState = useSessionStore((state) => state.gmCrisisState);
  const gmZealotryResponse = useSessionStore((state) => state.gmZealotryResponse);
  const gmCivilUnrestResolution = useSessionStore((state) => state.gmCivilUnrestResolution);
  const [crisisIdDraft, setCrisisIdDraft] = useState('crisis-1');
  const [crisisTitleDraft, setCrisisTitleDraft] = useState('');
  const [crisisDetailsDraft, setCrisisDetailsDraft] = useState('');
  const [crisisKindDraft, setCrisisKindDraft] = useState<CrisisKind>('custom');
  const [deliveryPressureDraft, setDeliveryPressureDraft] = useState<CrisisDeliveryPressure | ''>('');
  const [formalResolutionDraft, setFormalResolutionDraft] = useState(false);
  const [formalResolutionTitleDraft, setFormalResolutionTitleDraft] = useState('');
  const [formalResolutionDetailsDraft, setFormalResolutionDetailsDraft] = useState('');
  const [diseaseShipIds, setDiseaseShipIds] = useState<string[]>([]);
  const [diseaseWork, setDiseaseWork] = useState('');
  const [diseaseRisk, setDiseaseRisk] = useState('');
  const [crisisOverrideDraft, setCrisisOverrideDraft] = useState('');
  const [crisisMutationState, setCrisisMutationState] = useState<CrisisStateName | null>(null);
  const [quarantineMutation, setQuarantineMutation] = useState(false);
  const [voyageAdmissionMutation, setVoyageAdmissionMutation] = useState(false);
  const [crisisMessage, setCrisisMessage] = useState<string | null>(null);
  const [zealotryActionsDraft, setZealotryActionsDraft] = useState<ZealotryResponseAction[]>([]);
  const [zealotryCustomDraft, setZealotryCustomDraft] = useState('');
  const [zealotryRationaleDraft, setZealotryRationaleDraft] = useState('');
  const [zealotryMutation, setZealotryMutation] = useState(false);
  const [zealotryMessage, setZealotryMessage] = useState<string | null>(null);
  const [civilUnrestPresidentDraft, setCivilUnrestPresidentDraft] = useState('');
  const [civilUnrestConsequenceDraft, setCivilUnrestConsequenceDraft] = useState('');
  const [civilUnrestRationaleDraft, setCivilUnrestRationaleDraft] = useState('');
  const [civilUnrestMutation, setCivilUnrestMutation] = useState(false);
  const [civilUnrestMessage, setCivilUnrestMessage] = useState<string | null>(null);

  useEffect(() => {
    if (candidatePlanCheckpoint) setCandidatePlanExistsDraft(candidatePlanCheckpoint.planExists);
  }, [candidatePlanCheckpoint]);

  useEffect(() => {
    let active = true;
    setWolfThreatOptions(null);
    setWolfThreatSourceId('');
    if (!wolfThreatTargetGroupId || !sessionId || !isGm || !local ||
        connection !== 'live' || sessionSnapshotFreshness !== 'server') {
      setWolfThreatOptionsLoading(false);
      return () => { active = false; };
    }
    setWolfThreatOptionsLoading(true);
    void getWolfAttackThreatWindowOptions(wolfThreatTargetGroupId)
      .then((options) => {
        if (active && options.sessionId === sessionId && options.cycle === (session?.currentTurn ?? 1) &&
            options.targetGroupId === wolfThreatTargetGroupId) setWolfThreatOptions(options);
      })
      .catch(() => {
        if (active) setWolfThreatOptions(null);
      })
      .finally(() => {
        if (active) setWolfThreatOptionsLoading(false);
      });
    return () => { active = false; };
  }, [wolfThreatTargetGroupId, sessionId, session?.currentTurn, isGm, local?.id, connection, sessionSnapshotFreshness]);

  function clearZealotryResponseDraft(): void {
    setZealotryActionsDraft([]);
    setZealotryCustomDraft('');
    setZealotryRationaleDraft('');
  }
  function clearCivilUnrestResolutionDraft(): void {
    setCivilUnrestPresidentDraft('');
    setCivilUnrestConsequenceDraft('');
    setCivilUnrestRationaleDraft('');
  }
  const [wolfWindowMutation, setWolfWindowMutation] = useState<WolfAttackWindowStatus | null>(null);
  const [wolfPreparationMutation, setWolfPreparationMutation] = useState(false);
  const [wolfDeclarationMutation, setWolfDeclarationMutation] = useState(false);
  const [wolfDeclarationMessage, setWolfDeclarationMessage] = useState<string | null>(null);
  const [wolfPreparationCounts, setWolfPreparationCounts] = useState<Readonly<Record<string, string>>>(() => ({
    'wolf-fighter-wing': '10',
    'wolf-assault-transport': '5',
  }));
  const [wolfPreparationModifiers, setWolfPreparationModifiers] = useState<Readonly<Record<string, boolean>>>({});
  const [wolfPreparationNotes, setWolfPreparationNotes] = useState('');
  // The same server-time floor as the attack deadline (617-A1); the server decides every outcome.
  const serverNow = useSessionServerClock();
  const [clock, setClock] = useState(serverNow);
  const [shipNumberWrite, setShipNumberWrite] = useState(false);
  const [scavengeRecipients, setScavengeRecipients] = useState<Readonly<Record<string, string>>>({});
  const [scavengeMutation, setScavengeMutation] = useState<string | null>(null);
  const [scavengeMessage, setScavengeMessage] = useState<Readonly<Record<string, string>>>({});
  const [fighterWingDrafts, setFighterWingDrafts] = useState<Readonly<Record<string, string>>>({});
  const [fighterWingMessages, setFighterWingMessages] = useState<Readonly<Record<string, string>>>({});
  const [fighterWingMutation, setFighterWingMutation] = useState<string | null>(null);
  const initialCounterDraftOwner = activeCounterDraftOwner(session, me, local);
  const [stagedCounters, setStagedCounters] = useState<Readonly<Record<string, StagedCounter>>>(() =>
    initialCounterDraftOwner ? restoreDetachedCounterDrafts(initialCounterDraftOwner) : {});
  const stagedCountersRef = useRef<Readonly<Record<string, StagedCounter>>>(stagedCounters);
  const counterTimers = useRef(new Map<string, number>());
  // #620: per ship, the facilitator's optional public note for the next counter ruling.
  const [crewNotes, setCrewNotes] = useState<Readonly<Record<string, string>>>({});
  const crewNotesRef = useRef<Readonly<Record<string, string>>>(crewNotes);
  const setCrewNote = (shipId: string, text: string): void => {
    crewNotesRef.current = { ...crewNotesRef.current, [shipId]: text };
    setCrewNotes(crewNotesRef.current);
  };
  const [thresholdHolds, setThresholdHolds] = useState<Readonly<Record<string, CounterTarget>>>({});
  const [setupOpen, setSetupOpen] = useState(false);
  const [dradisExpanded, setDradisExpanded] = useState(false);
  const dradisRef = useRef<HTMLElement>(null);
  const dradisDialogRef = useRef<HTMLElement>(null);
  // #617: in short landscape at enlarged text the plot column scrolls beside the perspective
  // controls; there it is a named region with a Tab stop, so WebKit's keyboard reaches and scrolls it.
  const dradisPlotColumn = useScrollableTabStop<HTMLDivElement>();
  const dradisZoomRef = useRef<HTMLButtonElement>(null);
  const dradisPreviousBounds = useRef<DOMRect | null>(null);
  const dradisAnimation = useRef<Animation | null>(null);
  const [viewerId, setViewerId] = useState('aegis');
  const [changingCapybara, setChangingCapybara] = useState(false);
  const [pendingCapybaraEnabled, setPendingCapybaraEnabled] = useState<boolean | null>(null);
  const capybaraDialogRef = useRef<HTMLElement>(null);
  const capybaraTriggerRef = useRef<HTMLButtonElement>(null);
  const [draftCapybaraEnabled, setDraftCapybaraEnabled] = useState(
    () => session?.capybaraEnabled !== false,
  );
  const [changingDione, setChangingDione] = useState(false);
  const [pendingDioneEnabled, setPendingDioneEnabled] = useState<boolean | null>(null);
  const dioneDialogRef = useRef<HTMLElement>(null);
  const dioneTriggerRef = useRef<HTMLButtonElement>(null);
  const [draftDioneEnabled, setDraftDioneEnabled] = useState(
    () => session?.dioneEnabled !== false,
  );
  const [draftUniversalArbourEnabled, setDraftUniversalArbourEnabled] = useState(
    () => session?.universalArbourEnabled === true,
  );
  const [draftWolfCultEnabled, setDraftWolfCultEnabled] = useState(
    () => session?.wolfCultEnabled === true,
  );
  const [changingPress, setChangingPress] = useState(false);
  const [pendingPressEnabled, setPendingPressEnabled] = useState<boolean | null>(null);
  const [pressMutationState, setPressMutationState] = useState<
    'idle' | 'pending' | 'stale' | 'rejected' | 'committed'
  >('idle');
  const [pressMutationMessage, setPressMutationMessage] = useState<string | null>(null);
  const pressTriggerRef = useRef<HTMLButtonElement>(null);
  const pressDialogRef = useRef<HTMLElement>(null);
  const [advancingTurn, setAdvancingTurn] = useState(false);
  /** The cycle the server held for an unconfirmed fleet partition (#646); cleared when the cycle moves on. */
  const [partitionHoldTurn, setPartitionHoldTurn] = useState<number | null>(null);
  const [skippingTurn, setSkippingTurn] = useState(false);
  const [confirmTurnAdvance, setConfirmTurnAdvance] = useState(false);
  const [confirmTurnOverride, setConfirmTurnOverride] = useState(false);
  const [confirmTurnSkip, setConfirmTurnSkip] = useState(false);
  const [confirmAirspaceExtension, setConfirmAirspaceExtension] = useState<AirspaceWindow | null>(null);
  const [extendingAirspace, setExtendingAirspace] = useState<AirspaceWindow | null>(null);
  const [replayingTurnAnnouncement, setReplayingTurnAnnouncement] =
    useState<TurnStartReplayAudience | null>(null);
  const [changingDebrief, setChangingDebrief] = useState(false);
  const [confirmFinale, setConfirmFinale] = useState(false);
  const [startingGame, setStartingGame] = useState(false);
  const [confirmGameStart, setConfirmGameStart] = useState(false);
  const [startMutationState, setStartMutationState] = useState<
    'idle' | 'pending' | 'blocked' | 'stale' | 'committed' | 'replayed'
  >('idle');
  const [startMutationMessage, setStartMutationMessage] = useState<string | null>(null);
  const serverChartId = session?.setup?.chartId ?? session?.chartId ?? 'A';
  const chartLocked = session?.chartSelectionLocked === true || session?.configurationLocked === true ||
    (session !== null && !['lobby', 'casting'].includes(session.phase));
  const [draftChartId, setDraftChartId] = useState<'A' | 'B' | 'C'>(serverChartId);
  const [draftRoleIds, setDraftRoleIds] = useState<readonly string[]>(() => normalizedServerRoleIds);
  const [confirmingRoster, setConfirmingRoster] = useState(false);
  const [rosterMutationState, setRosterMutationState] = useState<
    'idle' | 'pending' | 'stale' | 'rejected' | 'committed'
  >('idle');
  const [rosterMutationMessage, setRosterMutationMessage] = useState<string | null>(null);
  const previousServerRoleIds = useRef<readonly string[]>(serverRoleIds);
  const serverCapybaraEnabled = session?.capybaraEnabled !== false;
  const serverDioneEnabled = session?.dioneEnabled !== false;
  const serverUniversalArbourEnabled = session?.universalArbourEnabled === true;
  const serverWolfCultEnabled = session?.wolfCultEnabled === true;
  const capybaraEnabled = draftCapybaraEnabled;
  const dioneEnabled = draftDioneEnabled;
  const universalArbourEnabled = draftUniversalArbourEnabled;
  const wolfCultEnabled = draftWolfCultEnabled;
  const setupQueued = pendingCommands.some(
    (command) => command.kind === 'confirmSetup',
  );
  // The convoy controls stage into the same atomic setup command now. Keep
  // their existing queued presentation while that command is in flight.
  const capybaraQueued = setupQueued;
  const dioneQueued = setupQueued;
  const pressEnabled = session?.pressEnabled !== false;
  const pressQueued = pendingCommands.some(
    (command) => command.kind === 'setPressEnabled',
  );
  const pressProjectionMessage = instances.length > 1
    ? `Shared Press projection // ${instances.length} active GM instances`
    : 'Shared Press projection // one active GM is sufficient; additional GMs are optional';
  const debriefMode = session?.debriefMode ?? { active: false, revision: 0 };
  const currentTurn = session?.currentTurn ?? 1;
  const attackInProgress = wolfAttackState?.status==='declared';
  const candidatePlanCycleEligible = currentTurn === 6;
  const endgameEvaluation = ['success', 'failure', 'debrief', 'closed'].includes(session?.phase ?? '');
  const canReplayTurnAnnouncement = Boolean(
    session?.turnStartAnnouncement && session.turnStartAnnouncement.turn === currentTurn && currentTurn >= 1,
  );
  const changingTurn = advancingTurn || skippingTurn;
  const currentPhase = phaseForSession(session);
  const phaseReadout = turnPhaseReadout(currentPhase, clock);
  const activeAirspaceWindow: AirspaceWindow | null = !currentPhase?.timerPause && phaseReadout?.kind === 'team' &&
    currentPhase?.airspace.state === 'restricted'
    ? 'restricted'
    : !currentPhase?.timerPause && phaseReadout?.kind === 'open' && currentPhase?.airspace.state === 'lifted'
      ? 'open'
      : null;
  const activeTurnTimer = hasActiveTurnTimer(currentPhase, clock);
  const wolfWindowStatus = wolfAttackWindow?.status ?? 'planned';
  const wolfWindowTurn = wolfAttackWindow?.turn ?? 1;
  const wolfWindowRevision = wolfAttackWindow?.revision ?? 0;
  const wolfWindowDueAvailable = (currentTurn === 1
    ? wolfAttackWindow?.status !== 'due' && wolfAttackWindow?.status !== 'resolved' &&
      wolfAttackWindow?.status !== 'deferred'
    : currentTurn === 2 && wolfAttackWindow?.status === 'deferred' && wolfWindowTurn === 2) || Boolean(
      local && isGm && connection === 'live' && sessionSnapshotFreshness === 'server' &&
      session?.phase === 'active' && wolfAttackWindow?.status === 'resolved' &&
      wolfAttackState?.status === 'resolved' && (wolfAttackState.attackNumber ?? 1) < 3 && currentTurn >= wolfAttackState.turn &&
      currentTurn >= wolfWindowTurn && currentPhase?.turn === currentTurn &&
      currentPhase.airspace.state === 'lifted' && currentPhase.timerPause === undefined,
    );
  const wolfWindowResolveAvailable = wolfAttackWindow?.status === 'due' &&
    wolfWindowTurn === currentTurn;
  const wolfWindowDeferAvailable = currentTurn === 1 &&
    (wolfAttackWindow === null || wolfAttackWindow.status === 'due');
  const wolfThreatGroupIds = useMemo(
    () => Object.keys(session?.pursuitGroups ?? {}).filter((groupId) => /^fleet-[1-9][0-9]*$/.test(groupId)).sort(),
    [session?.pursuitGroups],
  );
  const selectedWolfThreatSource = wolfThreatOptions?.sources.find(({ sourceId }) => sourceId === wolfThreatSourceId);
  const debriefQueued = pendingCommands.some(
    (command) => command.kind === 'setDebriefMode',
  );
  const draftRecommendedPlayerCount = recommendedPlayerCountForRoleIds(draftRoleIds);
  const draftPlayerCount = draftRecommendedPlayerCount ?? draftRoleIds.length;
  const persistedExpansion = session?.setup?.expansion ?? session?.expansion;
  const draftExpansion = draftPlayerCount >= 19
    ? 'capybara'
    : persistedExpansion === 'none' ? 'none' : 'base';
  const hasUnconfirmedRosterChanges = !sameRoleConfiguration(draftRoleIds, serverRoleIds);
  const activeShipIds = activeFleetShipIds(
    hasUnconfirmedRosterChanges ? draftRoleIds : serverRoleIds,
    hasUnconfirmedRosterChanges ? undefined : session?.activeVesselIds,
  );
  const wolfPreparationShipIds = WOLF_PREPARATION_CARD_TYPES.flatMap(({ id }) => {
    const count = Number(wolfPreparationCounts[id] ?? '0');
    return Number.isSafeInteger(count) && count > 0
      ? Array<string>(Math.min(count, 24)).fill(id)
      : [];
  });
  const wolfPreparationRevision = wolfAttackPreparation?.revision ?? 0;
  const wolfDeclarationAvailable = Boolean(
    local && wolfAttackWindow?.status === 'due' && wolfWindowTurn === currentTurn &&
    wolfAttackPreparation?.turn === currentTurn && wolfPreparationRevision > 0 &&
    (wolfAttackState === null || (wolfAttackState.status === 'resolved' && isGm &&
      connection === 'live' && sessionSnapshotFreshness === 'server' && session?.phase === 'active')) &&
    currentPhase?.airspace.state === 'lifted' &&
    currentPhase.timerPause === undefined,
  );
  const wolfStageAdvanceAvailable = Boolean(
    local && isGm && connection === 'live' && sessionSnapshotFreshness === 'server' &&
    session?.phase === 'active' &&
    wolfAttackState?.status === 'declared' && wolfAttackState.currentStep === 'targeting' &&
    wolfAttackState.turn === currentTurn && currentPhase?.turn === currentTurn &&
    currentPhase.airspace.state === 'restricted' &&
    currentPhase.timerPause === undefined,
  );
  const wolfDeclarationAnnouncement = wolfStageAdvanceMessage ?? (wolfAttackState
    ? `Declaration // committed // Cycle ${wolfAttackState.turn} // ${WOLF_ATTACK_STEP_LABELS[wolfAttackState.currentStep]} // deadline ${clockTime(wolfAttackState.deadlineAt)}`
    : wolfDeclarationMessage ?? 'Declaration // waiting for a due timing marker and saved private draft');
  const wolfDeclarationAnnouncementKey = wolfStageAdvanceMessage
    ? `stage:${wolfStageAdvanceMessage}`
    : wolfAttackState
    ? `state:${wolfAttackState.turn}:${wolfAttackState.revision}:${wolfAttackState.currentStep}:${wolfAttackState.deadlineAt}`
    : wolfDeclarationMessage
      ? `message:${wolfDeclarationMessage}`
      : null;
  useEffect(() => {
    setWolfRecoveryReason('');
    setWolfRecoveryConfirmed(false);
  }, [session?.id, local?.id, wolfAttackState?.turn, wolfAttackState?.revision,
    connection, sessionSnapshotFreshness]);
  const rosterConfigurationValid = isValidRoleConfiguration(draftRoleIds);
  const rosterQueued = setupQueued;
  const conditionalUnionRoles = JOINT_ENGINEERING_ROLE_IDS.flatMap((roleId) => {
    const role = CONSOLE_ROLES.find((candidate) => candidate.id === roleId);
    return role && canOfferJointEngineeringRole(draftRoleIds, roleId) ? [role] : [];
  });
  const availableShips = SHIPS.filter(
    (ship) =>
      activeShipIds.includes(ship.id) &&
      (capybaraEnabled || ship.id !== 'capybara') &&
      (dioneEnabled || ship.id !== 'dione'),
  );
  const outbreakShips = [...availableShips, ...diseaseShipIds
    .filter(id => !availableShips.some(ship => ship.id === id))
    .map(id => ({ id, name: `${SHIPS.find(ship => ship.id === id)?.name ?? id} (inactive)` }))];
  const viewer = availableShips.find((ship) => ship.id === viewerId) ?? availableShips[0];
  const localDradisNavigation = useFleetGroupNavigation(session?.phase === 'active', viewer?.id);
  const viewerCoordinate = session?.shipGalacticCoordinates?.[viewer?.id ?? 'aegis'] ??
    ORIGIN_GALACTIC_COORDINATE;
  const latestAlert = events.find((event) => event.type === 'fullscreen-alert');
  const wolfConsoleEligibleAt = Date.parse(wolfConsoleVisit?.eligibleAt ?? '');
  const wolfConsoleExpiresAt = Date.parse(wolfConsoleVisit?.expiresAt ?? '');
  const activePlayerExpiryUpdates = connectedPlayers.flatMap((player) => {
    if (player.lastSeenAt === undefined || player.lastSeenAtValid !== true) return [];
    const seenAt = Date.parse(player.lastSeenAt);
    return Number.isFinite(seenAt) ? [seenAt + ACTIVE_PLAYER_PRESENCE_LEASE_MS] : [];
  });
  const nextClockUpdate = nextGmClockUpdate(session, clock, [
    wolfConsoleEligibleAt,
    Number.isFinite(wolfConsoleExpiresAt) ? wolfConsoleExpiresAt + 1 : Number.NaN,
    ...activePlayerExpiryUpdates,
  ]);
  const overdueMaintenance = Object.entries(session?.maintenanceCycles ?? {}).flatMap(([shipId, cycle]) => {
    const startedAt = cycle.startedAt ? Date.parse(cycle.startedAt) : Number.NaN;
    const elapsed = clock - startedAt;
    if (cycle.step === 0 || !Number.isFinite(startedAt) || elapsed < 5 * 60_000) return [];
    return [{
      shipId,
      shipName: SHIPS.find((ship) => ship.id === shipId)?.name ?? shipId,
      minutes: Math.floor(elapsed / 60_000),
    }];
  });
  const alertShips = [...new Set([
    ...Object.values(session?.unrestAlerts ?? {}).map((alert) => alert.shipName),
    ...Object.values(session?.populationAlerts ?? {}).map((alert) => alert.shipName),
  ])];
  const pendingActionLabels = pendingCommands.map((command) => {
    switch (command.kind) {
      case 'confirmSetup': return 'Setup confirmation pending';
      case 'setFacilitatorResponsibility': return 'GM lane change pending';
      case 'setGmControlsLocked': return 'GM registration lock pending';
      case 'setDebriefMode': return 'Debrief command pending';
      case 'claimGmInstance': return 'GM instance claim pending';
      case 'kickGmInstance': return 'GM instance removal pending';
      case 'kickPlayer': return 'Player removal pending';
      case 'setPressEnabled': return 'Press availability pending';
      case 'transitionCrisis': return 'Crisis transition pending';
      case 'setDiseaseQuarantine': return 'Quarantine policy pending';
      default: return 'Authoritative command pending';
    }
  });
  const facilitatorQueue = facilitatorQueueFor({
    phase: session?.phase ?? 'lobby',
    currentTurn,
    maxTurn: session?.turnState?.maxTurn ?? session?.turnLimit ?? session?.setup?.turnLimit ?? 6,
    setupSynchronized: session?.setup !== undefined && !hasUnconfirmedRosterChanges,
    productionStartAvailable: currentTurn === 0 && (session?.phase === 'casting' || (session?.phase === 'lobby' && session.setupConfirmed === true)),
    turnPhase: phaseReadout?.kind,
    timerPaused: Boolean(currentPhase?.timerPause && currentPhase.timerPause.reason !== 'empty-session'),
    wolfAttackStatus: wolfWindowStatus,
    debriefActive: debriefMode.active,
    overdueMaintenance,
    alertShips,
    pendingCommands: pendingActionLabels,
  });
  const connectedPlayerGroups = groupConnectedPlayers(connectedPlayers);
  const assignedCastingRoleIds = new Set(
    connectedPlayers
      .map((player) => player.assignedRoleId)
      .filter((roleId): roleId is string => typeof roleId === 'string'),
  );
  const castingPlayers = connectedPlayers
    .filter((player) => player.role === 'player')
    .sort((left, right) =>
    normalizeDisplayName(left.displayName).localeCompare(normalizeDisplayName(right.displayName)));
  // 0.6.4 (#596 X2, 596-A16): a kicked record never takes a replacement role, so it is offered only while it has
  // an escape record to repair (lane risk review M1): the server still counts it as crew of its ship, and this panel
  // holds the only repair. The server refuses it eligibility and every role.
  const replacementCandidates = allPlayers
    .filter((player) => player.role === 'player' &&
      (player.kicked !== true || escapeRecordRepairReason(player) !== undefined) &&
      (!player.replacementRoleId || player.escapeState !== undefined || player.escapeStateMalformed === true))
    .sort((left, right) => normalizeDisplayName(left.displayName).localeCompare(normalizeDisplayName(right.displayName)));
  const replacementEligibilityByUid = new Map(
    replacementEligibility
      .filter((entry) => entry.eligible && entry.revision >= 1)
      .map((entry) => [entry.targetUid, entry] as const),
  );
  const persistedReplacementVesselIds = session?.activeVesselIds;
  const replacementVesselIds = new Set(
    Array.isArray(persistedReplacementVesselIds) &&
    persistedReplacementVesselIds.length > 0 &&
    persistedReplacementVesselIds.every(isWireSafeEntityId) &&
    new Set(persistedReplacementVesselIds).size === persistedReplacementVesselIds.length
      ? persistedReplacementVesselIds
      : [],
  );
  const replacementRoles = REPLACEMENT_ROLE_CATALOG.filter((role) =>
    role.kind === 'extra-ship'
      ? replacementRoleAvailableForSession(role, {
        activeVesselIds: persistedReplacementVesselIds,
        smallShipStates: session?.smallShipStates,
        expansion: session?.expansion,
        capybaraEnabled: session?.capybaraEnabled,
      })
      : (role.vesselId === undefined || replacementVesselIds.has(role.vesselId)),
  );

  const dradisModalOpen = Boolean(dradisExpanded && session && me && isGm && local &&
    !gmRecoveryPending && connection === 'live' && sessionSnapshotFreshness === 'server');
  useLayoutEffect(() => {
    if (!dradisExpanded || dradisModalOpen) return;
    dradisAnimation.current?.cancel();
    dradisAnimation.current = null;
    dradisPreviousBounds.current = null;
    setDradisExpanded(false);
  }, [dradisExpanded, dradisModalOpen]);

  useLayoutEffect(() => {
    const dradis = dradisExpanded ? dradisDialogRef.current : dradisRef.current;
    const previous = dradisPreviousBounds.current;
    dradisPreviousBounds.current = null;
    if (!dradis || !previous || typeof dradis.animate !== 'function') return;
    if (reducedMotion) return;

    const next = dradis.getBoundingClientRect();
    if (next.width === 0 || next.height === 0) return;
    dradisAnimation.current = dradis.animate([
      {
        transform: `translate(${previous.left - next.left}px, ${previous.top - next.top}px) ` +
          `scale(${previous.width / next.width}, ${previous.height / next.height})`,
      },
      { transform: 'none' },
    ], {
      duration: DRADIS_RESIZE_MS,
      easing: 'ease-in-out',
    });
  }, [dradisExpanded, reducedMotion]);

  useLayoutEffect(() => {
    if (!dradisModalOpen) return undefined;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = priorOverflow; };
  }, [dradisModalOpen]);

  const toggleDradis = (nextExpanded?: boolean) => {
    const next = nextExpanded ?? !dradisExpanded;
    if (next === dradisExpanded) return;
    const source = next ? dradisRef.current : dradisDialogRef.current;
    dradisPreviousBounds.current = source?.getBoundingClientRect() ?? null;
    dradisAnimation.current?.cancel();
    dradisAnimation.current = null;
    setDradisExpanded(next);
  };

  useEffect(() => facilitatorFeed.connect({
    sessionId,
    instanceId: local?.id,
    gmMode: isGm,
    recoveryPending: gmRecoveryPending,
    connection,
    freshness: sessionSnapshotFreshness,
  }, {
    authorityReset: () => {
      setCrisisMutationState(null);
      setCrisisMessage(null);
    },
    crisisDraft: (crisis) => {
      setCrisisIdDraft(crisis.crisisId);
      setCrisisTitleDraft(crisis.title);
      setCrisisDetailsDraft(crisis.details);
      setCrisisKindDraft(crisis.crisisKind ?? (isCrisisKind(crisis.crisisId) ? crisis.crisisId : 'custom'));
      setCrisisOverrideDraft(crisis.configurationOverride ?? '');
      setDiseaseShipIds([...(crisis.diseaseOutbreak?.affectedShipIds ?? [])]);
      setDiseaseWork(crisis.diseaseOutbreak?.workRestrictions ?? '');
      setDiseaseRisk(crisis.diseaseOutbreak?.escalationRisk ?? '');
    },
    crisisSettled: () => setCrisisMutationState(null),
    zealotryDraft: (response) => {
      if (!response) {
        clearZealotryResponseDraft();
        return;
      }
      setZealotryActionsDraft([...response.actions]);
      setZealotryCustomDraft(response.customResponse ?? '');
      setZealotryRationaleDraft(response.rationale);
    },
    zealotryDelivered: () => setZealotryMessage(null),
    civilUnrestDraft: (resolution) => {
      if (!resolution) {
        clearCivilUnrestResolutionDraft();
        return;
      }
      setCivilUnrestPresidentDraft(resolution.presidentResponse);
      setCivilUnrestConsequenceDraft(resolution.consequence);
      setCivilUnrestRationaleDraft(resolution.rationale);
    },
    civilUnrestDelivered: () => setCivilUnrestMessage(null),
    wolfAttackStateDelivered: () => setWolfStageAdvanceMessage(null),
    arbourVisionDelivered: () => setArbourVisionMessage(null),
    ruleCallDelivered: () => setRuleCallMessage(null),
  }), [
    facilitatorFeed,
    isGm,
    gmRecoveryPending,
    connection,
    sessionSnapshotFreshness,
    local?.id,
    local?.uid,
    me?.fleetGroupId,
    me?.role,
    me?.sessionId,
    me?.uid,
    sessionId,
  ]);

  useEffect(() => {
    setCensusNotes(Object.fromEntries(
      (loyaltyCensus?.entries ?? []).map((entry) => [entry.uid, entry.note ?? '']),
    ));
  }, [loyaltyCensus?.entries, loyaltyCensus?.revision]);

  const arrestPosseAuthorityVerified = Boolean(
    isGm && sessionId && me?.uid && local &&
    local.sessionId === sessionId && local.uid === me.uid &&
    instances.some((instance) =>
      instance.id === local.id && instance.sessionId === sessionId && instance.uid === me.uid),
  );
  const arrestPosseTargetOptions = useMemo(() => (loyaltyCensus?.entries ?? []).flatMap((entry, index) => {
    if (typeof entry.suspicion !== 'number' || !Number.isSafeInteger(entry.suspicion) || entry.suspicion < 0) {
      return [];
    }
    return [{ uid: entry.uid, label: personName(entry.uid, { players: allPlayers, fallback: `Crew member ${index + 1}` }) }];
  }), [allPlayers, loyaltyCensus?.entries]);

  const arrestPossePresentPlayerOptions = useMemo(() => connectedPlayers.flatMap((player) => {
    if (player.role !== 'player' || player.replacementStatus != null ||
        player.uid === arrestPosseCalculation?.targetUid) return [];
    return [{ uid: player.uid, label: player.displayName }];
  }), [arrestPosseCalculation?.targetUid, connectedPlayers]);

  useEffect(() => {
    const targetUid = arrestPosseCalculation?.targetUid;
    if (!isGm || !sessionId || !targetUid || !arrestPosseAuthorityVerified) {
      facilitatorFeed.clear('arrestCase');
      return;
    }
    return facilitatorFeed.watchArrestCase(sessionId, targetUid);
  }, [arrestPosseAuthorityVerified, arrestPosseCalculation?.targetUid, facilitatorFeed, isGm, sessionId]);

  const wolfCultRecipients = useMemo(
    () => loyaltyCensus?.entries.filter((entry) => entry.kind === 'wolf-cult') ?? [],
    [loyaltyCensus?.entries],
  );
  const wolfAgentRecipients = useMemo(
    () => loyaltyCensus?.entries.filter((entry) => entry.kind === 'wolf-agent') ?? [],
    [loyaltyCensus?.entries],
  );
  const wolfConsoleRecipients = useMemo(
    () => loyaltyCensus?.entries.filter((entry) =>
      entry.kind === 'wolf-agent' || entry.kind === 'wolf-cult') ?? [],
    [loyaltyCensus?.entries],
  );
  const wolfConsoleShips = useMemo(() => {
    const active = new Set(session?.activeVesselIds ?? []);
    return SHIPS.filter((ship) => active.has(ship.id) &&
      session?.shipDamage?.[ship.id]?.destroyed !== true);
  }, [session?.activeVesselIds, session?.shipDamage]);
  const wolfConsoleSystems = useMemo(() => {
    const damaged = new Set(session?.shipDamage?.[wolfConsoleShipId]?.damagedSystemIds ?? []);
    return consoleSabotageTargetsForShip(wolfConsoleShipId).filter((system) =>
      !damaged.has(system.id));
  }, [session?.shipDamage, wolfConsoleShipId]);

  useEffect(() => {
    const currentAgent = wolfAgentRecipients[0]?.uid ?? '';
    setWolfCultAgentUid((current) =>
      wolfAgentRecipients.some((entry) => entry.uid === current) ? current : currentAgent);
  }, [wolfAgentRecipients]);

  // #645: a re-send (after this deploy, a re-role or a mutiny) repeats the delivered facts. Each newly
  // delivered revision, from this device or another facilitator's, fills a field once when it is empty
  // or still holds what the last fill wrote; a restored draft or the facilitator's own typing is kept
  // (review R2-S1).
  const filledWolfCult = useRef<Readonly<{ revision: number; fortress: string; supplies: string;
    codeWord: string }> | null>(null);
  useEffect(() => {
    const delivered = gmWolfCultIntelligence;
    if (!delivered || filledWolfCult.current?.revision === delivered.revision) return;
    const previous = filledWolfCult.current;
    filledWolfCult.current = { revision: delivered.revision, fortress: delivered.fortressCoordinate,
      supplies: delivered.suppliesCoordinate, codeWord: delivered.codeWord };
    const follow = (current: string, filled: string | undefined, next: string) =>
      !current.trim() || current === filled ? next : current;
    setWolfCultFortressCoordinate((current) => follow(current, previous?.fortress, delivered.fortressCoordinate));
    setWolfCultSuppliesCoordinate((current) => follow(current, previous?.supplies, delivered.suppliesCoordinate));
    setWolfCultCodeWord((current) => follow(current, previous?.codeWord, delivered.codeWord));
    if (wolfAgentRecipients.some((entry) => entry.uid === delivered.agentUid)) {
      setWolfCultAgentUid(delivered.agentUid);
    }
  }, [gmWolfCultIntelligence, wolfAgentRecipients]);

  useEffect(() => {
    setWolfConsoleActorUid((current) =>
      wolfConsoleRecipients.some((entry) => entry.uid === current)
        ? current : wolfConsoleRecipients[0]?.uid ?? '');
  }, [wolfConsoleRecipients]);

  useEffect(() => {
    setWolfConsoleShipId((current) =>
      wolfConsoleShips.some((ship) => ship.id === current)
        ? current : wolfConsoleShips[0]?.id ?? '');
  }, [wolfConsoleShips]);

  useEffect(() => {
    setWolfConsoleSystemId((current) =>
      wolfConsoleSystems.some((system) => system.id === current)
        ? current : wolfConsoleSystems[0]?.id ?? '');
  }, [wolfConsoleSystems]);

  const arbourVisionRecipients = useMemo(
    () => loyaltyCensus?.entries.filter((entry) => entry.kind === 'universal-arbour') ?? [],
    [loyaltyCensus?.entries],
  );
  const arbourVisionRecipientUids = useMemo(
    () => arbourVisionRecipients.map((entry) => entry.uid),
    [arbourVisionRecipients],
  );

  useEffect(() => {
    if (arbourVisionRecipientUids.length === 0) {
      setArbourVisionTargetUid('');
      return;
    }
    setArbourVisionTargetUid((current) =>
      arbourVisionRecipientUids.includes(current)
        ? current
        : arbourVisionRecipientUids[0]!);
  }, [arbourVisionRecipientUids]);

  // #620 (from #616): an expired queued facilitator text command returns here as
  // a draft for this session and facilitator; restoring refills the form only.
  const pendingCommandCount = pendingCommands.length;
  useEffect(() => {
    if (!sessionId || !me?.uid || me.role !== 'gm') return;
    const take = <T,>(scope: FacilitatorTextDraftScope, parse: (value: unknown) => T | null): T | null => {
      const draft = facilitatorTextDraft(sessionId, me.uid, scope);
      const restored = readSessionDraft(draft, parse);
      if (restored) clearSessionDraft(draft);
      return restored;
    };
    for (const entry of loyaltyCensus?.entries ?? []) {
      const census = take(`census-note:${entry.uid}`, parseCensusNoteDraft);
      if (census) setCensusNotes((current) => ({ ...current, [entry.uid]: census.note }));
    }
    const ruleCall = take('rule-call', parseRuleCallDraft);
    if (ruleCall) {
      setRuleCallAmbiguity(ruleCall.ambiguity);
      setRuleCallSource(ruleCall.source);
      setRuleCallDecision(ruleCall.decision);
      setRuleCallAudience(ruleCall.audience);
      setRuleCallRecipientUid(ruleCall.recipientUid ?? '');
    }
    const wolfCult = take('wolf-cult-intelligence', parseWolfCultIntelligenceDraft);
    if (wolfCult) {
      setWolfCultFortressCoordinate(wolfCult.fortressCoordinate);
      setWolfCultSuppliesCoordinate(wolfCult.suppliesCoordinate);
      if (wolfAgentRecipients.some((entry) => entry.uid === wolfCult.agentUid)) setWolfCultAgentUid(wolfCult.agentUid);
      setWolfCultCodeWord(wolfCult.codeWord);
    }
    const arbour = take('arbour-vision', parseArbourVisionDraft);
    if (arbour) {
      if (arbourVisionRecipientUids.includes(arbour.targetUid)) setArbourVisionTargetUid(arbour.targetUid);
      setArbourVisionKind(arbour.kind);
      setArbourVisionText(arbour.text);
    }
  }, [arbourVisionRecipientUids, loyaltyCensus?.entries, me?.role, me?.uid, pendingCommandCount, sessionId,
    wolfAgentRecipients]);

  useEffect(() => {
    if (!wolfAttackPreparation) return;
    const counts: Record<string, string> = {};
    for (const { id } of WOLF_PREPARATION_CARD_TYPES) counts[id] = '';
    for (const id of wolfAttackPreparation.shipIds) counts[id] = String(Number(counts[id] ?? '0') + 1);
    setWolfPreparationCounts(counts);
    setWolfPreparationModifiers(Object.fromEntries(
      wolfAttackPreparation.modifiers.map((modifier) => [modifier, true]),
    ));
    setWolfPreparationNotes(wolfAttackPreparation.notes);
  }, [wolfAttackPreparation]);

  useEffect(() => {
    if ((!capybaraEnabled || !activeShipIds.includes('capybara')) && viewerId === 'capybara') {
      setViewerId('aegis');
    }
  }, [activeShipIds, capybaraEnabled, viewerId]);

  useEffect(() => {
    if (!dioneEnabled && viewerId === 'dione') setViewerId('aegis');
  }, [dioneEnabled, viewerId]);

  useEffect(() => {
    setDraftCapybaraEnabled(serverCapybaraEnabled);
  }, [serverCapybaraEnabled]);

  useEffect(() => {
    setDraftDioneEnabled(serverDioneEnabled);
  }, [serverDioneEnabled]);

  useEffect(() => {
    setDraftUniversalArbourEnabled(serverUniversalArbourEnabled);
  }, [serverUniversalArbourEnabled]);

  useEffect(() => {
    setDraftWolfCultEnabled(serverWolfCultEnabled);
  }, [serverWolfCultEnabled]);

  useEffect(() => {
    if (!endgameEvaluation || pendingPressEnabled === null) return;
    setPendingPressEnabled(null);
  }, [endgameEvaluation, pendingPressEnabled]);

  useEffect(() => {
    if (!confirmGameStart) return;
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setConfirmGameStart(false);
    };
    document.addEventListener('keydown', cancelOnEscape);
    return () => document.removeEventListener('keydown', cancelOnEscape);
  }, [confirmGameStart]);

  useEffect(() => {
    setDraftChartId(serverChartId);
  }, [serverChartId, session?.id, chartLocked]);

  useEffect(() => {
    const nextServerRoleIds = knownRoleIds(activeRoleIds);
    const nextDraftRoleIds = normalizeRoleDraft(nextServerRoleIds);
    setDraftRoleIds((current) =>
      sameRoleConfiguration(current, previousServerRoleIds.current)
        ? nextDraftRoleIds
        : current);
    previousServerRoleIds.current = nextServerRoleIds;
  }, [activeRoleIds]);

  useEffect(() => {
    setThresholdHolds((holds) => {
      const remaining = Object.entries(holds).filter(([, target]) =>
        !hasAuthoritativeCounterAlert(session, target));
      return remaining.length === Object.keys(holds).length
        ? holds
        : Object.fromEntries(remaining);
    });
  }, [session, thresholdHolds]);

  useEffect(() => {
    const owner = activeCounterDraftOwner(session, me, local);
    if (!owner) return;
    const restored = restoreDetachedCounterDrafts(owner);
    if (Object.keys(restored).length === 0) return;
    replaceStagedCounters({ ...stagedCountersRef.current, ...restored });
  }, [sessionId, me?.uid, me?.role, local?.id]);

  useEffect(() => {
    if (!session) return;
    const snapshotVersion = acceptedCounterSnapshotVersion(
      activeCounterDraftOwner(session, me, local),
    );
    const current = stagedCountersRef.current;
    let next = current;
    for (const [key, staged] of Object.entries(current)) {
      if (!staged.stale || staged.sending) continue;
      const currentRevision = session.vesselActionRevisions?.[staged.target.shipId] ?? 0;
      const amount = counterAmountFromSession(session, staged.target);
      const hasAlert = hasAuthoritativeCounterAlert(session, staged.target);
      const hasNewerCounterRevision = Number.isSafeInteger(currentRevision) &&
        currentRevision > (staged.staleRevision ?? -1);
      const hasNewerSnapshot = snapshotVersion !== undefined &&
        snapshotVersion > (staged.staleSnapshotVersion ?? -1);
      const retryBlock = hasAlert
        ? 'alert'
        : hasNewerSnapshot ? undefined : staged.retryBlock;
      const baseAmount = (hasNewerCounterRevision || hasNewerSnapshot) && amount !== undefined
        ? amount
        : staged.baseAmount;
      const staleRevision = hasNewerCounterRevision ? currentRevision : staged.staleRevision;
      const staleSnapshotVersion = hasNewerSnapshot ? snapshotVersion : staged.staleSnapshotVersion;
      if (retryBlock === staged.retryBlock && baseAmount === staged.baseAmount &&
          staleRevision === staged.staleRevision && staleSnapshotVersion === staged.staleSnapshotVersion) continue;
      if (next === current) next = { ...current };
      (next as Record<string, StagedCounter>)[key] = {
        ...staged, retryBlock, baseAmount, staleRevision, staleSnapshotVersion,
      };
    }
    if (next !== current) replaceStagedCounters(next);
  }, [session, me?.uid, me?.role, local?.id]);

  useEffect(() => () => {
    for (const timer of counterTimers.current.values()) window.clearTimeout(timer);
    counterTimers.current.clear();
    const store = useSessionStore.getState();
    const owner = activeCounterDraftOwner(store.session, store.me, store.gmInstance);
    const outstanding = Object.entries(stagedCountersRef.current)
      .filter(([, staged]) => !staged.sending);
    stagedCountersRef.current = {};
    for (const [key, staged] of outstanding) {
      if (staged.stale) {
        if (owner) saveDetachedCounterDraft(owner, key, staged);
      } else {
        void sendStagedCounter(staged);
      }
    }
  }, []);

  // A new server time moves the clock forward at once; the clock never runs backwards.
  useEffect(() => {
    setClock((current) => Math.max(current, serverNow()));
  }, [serverNow]);

  useEffect(() => {
    if (nextClockUpdate === undefined) return;
    const timer = window.setTimeout(
      () => setClock(serverNow()),
      Math.max(1, nextClockUpdate - serverNow()),
    );
    return () => window.clearTimeout(timer);
  }, [nextClockUpdate, serverNow]);

  useEffect(() => {
    setConfirmTurnAdvance(false);
    setConfirmTurnOverride(false);
    setConfirmTurnSkip(false);
    setConfirmAirspaceExtension(null);
    if (currentTurn !== 0) setConfirmGameStart(false);
  }, [activeAirspaceWindow, currentTurn]);

  const activeConfirmation = pendingCapybaraEnabled !== null
    ? 'capybara'
    : pendingDioneEnabled !== null
      ? 'dione'
      : pendingPressEnabled !== null
        ? 'press'
        : null;
  const activeConfirmationDialog = activeConfirmation === 'capybara'
    ? capybaraDialogRef
    : activeConfirmation === 'dione'
      ? dioneDialogRef
      : pressDialogRef;
  const activeConfirmationTrigger = activeConfirmation === 'capybara'
    ? capybaraTriggerRef
    : activeConfirmation === 'dione'
      ? dioneTriggerRef
      : pressTriggerRef;
  useDialogFocus({
    open: activeConfirmation !== null,
    dialogRef: activeConfirmationDialog,
    restoreRef: activeConfirmationTrigger,
    onEscape: activeConfirmation === 'press'
      ? closePressDialog
      : () => {
        setPendingCapybaraEnabled(null);
        setPendingDioneEnabled(null);
      },
    dialogKey: activeConfirmation,
  });
  useDialogFocus({
    open: dradisModalOpen,
    dialogRef: dradisDialogRef,
    restoreRef: dradisZoomRef,
    onEscape: () => toggleDradis(false),
    dialogKey: 'gm-dradis',
  });

  if (!session || !me) return <Navigate to="/" replace />;
  if (gmRecoveryPending && local?.sessionId === session.id && local.uid === me.uid) {
    return <main className="role-select">
      <p role="status" aria-label="GM connection recovery">
        Recovering the original GM connection // awaiting current server authority.
      </p>
    </main>;
  }
  if (!isGm || !local) return <Navigate to="/console" replace />;

  function castingRoleLabel(roleId: string): string {
    return CONSOLE_ROLES.find((role) => role.id === roleId)?.name ?? roleId;
  }

  function castingRestriction(player: Player): string | null {
    if (
      player.activeConsoleRoleId === 'press-officer' ||
      player.assignedRoleId === 'press-officer' ||
      player.seatId === 'press-officer'
    ) {
      return 'Press station held // release Press on that device before casting.';
    }
    if (
      typeof player.seatId === 'string' &&
      player.seatId.length > 0 &&
      player.seatId !== player.assignedRoleId
    ) {
      return `Station held // ${castingRoleLabel(player.seatId)} // release it before casting.`;
    }
    return null;
  }

  function availableCastingRoles(player: Player): readonly string[] {
    if (castingRestriction(player)) return [];
    return activeRoleIds.filter((roleId) =>
      roleId === player.assignedRoleId || !assignedCastingRoleIds.has(roleId));
  }

  async function changeCastingRole(player: Player, roleId: string | null): Promise<void> {
    setCastingMutationUid(player.uid);
    setCastingMutationMessage(null);
    try {
      const disposition: CommandDisposition = roleId === null
        ? await releaseRole(player.uid)
        : await assignRole(player.uid, roleId);
      setCastingDraftRoles((current) => {
        const next = { ...current };
        if (roleId === null) delete next[player.uid];
        else next[player.uid] = roleId;
        return next;
      });
      setCastingMutationMessage(disposition === 'queued'
        ? 'CASTING CHANGE PENDING // AWAITING RECONNECTION'
        : disposition === 'stale'
          ? 'CASTING CHANGE STALE // REFRESH THE LIVE ROSTER AND RETRY'
          : `CASTING ${roleId === null ? 'RELEASE' : 'ASSIGNMENT'} ${disposition.toUpperCase()}`);
    } catch {
      setCastingMutationMessage('CASTING CHANGE REJECTED // REVIEW THE LIVE ROSTER');
    } finally {
      setCastingMutationUid(null);
    }
  }

  /** The server's refusal reason on a replacement command, if it sent one. */
  function replacementRefusalReason(error: unknown): unknown {
    const details = typeof error === 'object' && error !== null && 'details' in error ? error.details : undefined;
    return typeof details === 'object' && details !== null && 'reason' in details ? details.reason : undefined;
  }

  async function adjudicateReplacement(): Promise<void> {
    if (!replacementTargetUid) return;
    const lastName = lastRosterNames.current.get(replacementTargetUid);
    const targetName = lastName ? normalizeDisplayName(lastName) : 'This player';
    setReplacementBusy(true);
    setReplacementMessage(null);
    try {
      const result = await setReplacementEligibility(
        replacementTargetUid, replacementReason, replacementRevision, replacementSetupRevision,
      );
      if (result.status === 'stale') {
        setReplacementRevision(result.revision);
        setReplacementSetupRevision(result.setupRevision);
        setReplacementDecisionAttribution(null);
        setReplacementMessage('ELIGIBILITY STALE // refresh the GM roster and retry');
      } else {
        setReplacementRevision(result.revision);
        setReplacementSetupRevision(result.setupRevision);
        setReplacementDecisionAttribution({ actorUid: result.actorUid, recordedAt: result.recordedAt });
        setReplacementMessage(`ELIGIBILITY RECORDED // ${replacementReason.toUpperCase()} // revision ${result.revision}`);
      }
    } catch (error) {
      // 0.6.4 (#596 X2, 596-A16): the server refuses eligibility for a kicked record, which this panel no longer
      // offers; a player kicked after the facilitator chose them reaches it.
      setReplacementMessage(replacementRefusalReason(error) === 'replacement-target-kicked'
        ? `ELIGIBILITY REJECTED // ${targetName} was kicked from this session, so they cannot take a replacement ` +
          'role. Choose another player record.'
        : 'ELIGIBILITY REJECTED // active GM authority required');
    } finally {
      setReplacementBusy(false);
    }
  }

  async function repairEscapeRecord(target: { readonly uid: string; readonly displayName?: string }): Promise<void> {
    if (escapeRepairConfirmUid !== target.uid) {
      setEscapeRepairConfirmUid(target.uid);
      setEscapeRepairMessage(null);
      return;
    }
    setEscapeRepairConfirmUid(null);
    setEscapeRepairBusy(true);
    const name = normalizeDisplayName(target.displayName);
    try {
      const result = await repairCrewEscapeRecord(commands.transport, target.uid);
      const ship = findVessel(result.shipId)?.name ?? result.shipId;
      // Review 8 N3: a Wolf attack held on this record rechecks on the repair; name the control if it does not move.
      setEscapeRepairMessage(`${result.outcome === 'restored'
        ? `Escape record repaired // ${name} returns to the escape choice for the ${ship}.`
        : `Escape record repaired // ${name} holds no lost ship, so the record was cleared.`} ` +
        'If a Wolf attack was held on this record, it rechecks now; if it stays held, use Re-check attack.');
    } catch (error) {
      setEscapeRepairMessage(caughtErrorMessage(error, 'The escape record repair was refused. Refresh the roster and try again.'));
    } finally {
      setEscapeRepairBusy(false);
    }
  }

  async function commitReplacement(): Promise<void> {
    if (!replacementTargetUid || !replacementRoleId) return;
    // Named before the call: a player with no name on record reads "This player", never "Player".
    const lastName = lastRosterNames.current.get(replacementTargetUid);
    const targetName = lastName ? normalizeDisplayName(lastName) : 'This player';
    setReplacementBusy(true);
    setReplacementMessage(null);
    try {
      const result = await assignReplacementRole(
        replacementTargetUid, replacementRoleId, replacementRevision, replacementSetupRevision,
      );
      if (result.status === 'stale') {
        setReplacementRevision(result.revision);
        setReplacementSetupRevision(result.setupRevision);
        setReplacementDecisionAttribution(null);
        setReplacementMessage('ASSIGNMENT STALE // the eligibility record changed');
      } else {
        setReplacementRevision(result.revision);
        setReplacementSetupRevision(result.setupRevision);
        setReplacementDecisionAttribution({ actorUid: result.actorUid, recordedAt: result.recordedAt });
        setReplacementMessage(`REPLACEMENT COMMITTED // ${replacementRoleId} // revision ${result.revision}`);
      }
    } catch (error) {
      // #596 (0.6.3): the server names the refusals no eligibility or role choice settles: a connected player
      // whose station record names a seat they no longer hold, which their next resume repairs, and a kicked player.
      const reason = replacementRefusalReason(error);
      // 0.6.3 risk review B1: a kicked player record can never take a replacement role. 0.6.4 (596-A16): the panel no
      // longer offers one, so only a player kicked after the facilitator chose them reaches this line.
      setReplacementMessage(reason === 'station-pointer-stale'
        ? `ASSIGNMENT REJECTED // ${targetName} is connected, but ` +
          'their station record names a seat they no longer hold. Reloading the app repairs it; then assign the role again.'
        : reason === 'replacement-target-kicked'
          ? `ASSIGNMENT REJECTED // ${targetName} was kicked from this session, so they cannot take a replacement ` +
            'role. Choose another player record.'
          // 0.6.3 (#681): the repair for an unreadable escape record is this panel's Repair escape record.
          : reason === 'escape-record-unreadable'
            ? `ASSIGNMENT REJECTED // ${targetName}'s escape record cannot be read. Use Repair escape record in ` +
              'this panel, then assign the role again.'
            : 'ASSIGNMENT REJECTED // review eligibility, role availability, and station state');
    } finally {
      setReplacementBusy(false);
    }
  }

  function replaceStagedCounters(next: Readonly<Record<string, StagedCounter>>): void {
    stagedCountersRef.current = next;
    setStagedCounters(next);
  }

  function flushStagedCounter(key: string): void {
    const queued = stagedCountersRef.current[key];
    if (!queued || queued.sending) return;
    const started = useSessionStore.getState();
    const submittedOwner = activeCounterDraftOwner(started.session, started.me, started.gmInstance);
    const submittedSnapshotVersion = acceptedCounterSnapshotVersion(submittedOwner);
    const submittedSessionId = started.session?.id;
    const submittedInstanceId = started.gmInstance?.id;
    const submittedUid = started.me?.uid;
    const timer = counterTimers.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    counterTimers.current.delete(key);
    // #620: a note written for this ship travels with this ruling; a retry keeps the one it took.
    const shipId = queued.target.shipId;
    const typedNote = queued.publicNote === undefined ? crewNotesRef.current[shipId]?.trim() : undefined;
    const sending: StagedCounter = { ...queued, sending: true, ...(typedNote ? { publicNote: typedNote } : {}) };
    if (typedNote) setCrewNote(shipId, '');
    // #620 review-2 S1/N1/N2: the field stays clear only once the crew really has the note. The
    // server stores a note only with a committed ruling that moved the counter, so a refused or
    // zero-change send puts the typed note back, unless the facilitator typed anew. A stale reply
    // keeps the note on the staged steps, which a retry sends.
    const restoreUnpublishedNote = (): void => {
      if (typedNote && !crewNotesRef.current[shipId]?.trim()) setCrewNote(shipId, typedNote);
    };
    removeDetachedCounterDraft(submittedOwner, key);
    replaceStagedCounters({ ...stagedCountersRef.current, [key]: sending });
    void (async () => {
      try {
        const result = await sendStagedCounter(sending);
        if (!result || (result.status !== 'stale' && result.amount === sending.baseAmount)) {
          restoreUnpublishedNote();
        }
        if (result?.alertRaised) {
          setThresholdHolds((holds) => ({ ...holds, [key]: sending.target }));
        }
        if (result?.status === 'stale') {
          const latest = useSessionStore.getState();
          const currentAmount = latest.session
            ? counterAmountFromSession(latest.session, sending.target)
            : undefined;
          const latestOwner = activeCounterDraftOwner(latest.session, latest.me, latest.gmInstance);
          if (submittedSessionId && submittedInstanceId && submittedUid &&
              latest.session?.id === submittedSessionId && latest.me?.uid === submittedUid &&
              latest.me.role === 'gm' && latest.gmInstance?.id === submittedInstanceId &&
              latest.gmInstance.sessionId === submittedSessionId &&
              latest.gmInstance.uid === submittedUid && currentAmount !== undefined &&
              latestOwner && stagedCountersRef.current[key] === sending) {
            const currentRevision = latest.session?.vesselActionRevisions?.[sending.target.shipId] ?? result.revision;
            const currentSnapshotVersion = acceptedCounterSnapshotVersion(latestOwner);
            const hasNewerSnapshot = submittedSnapshotVersion !== undefined &&
              currentSnapshotVersion !== undefined && currentSnapshotVersion > submittedSnapshotVersion;
            const hasAlert = hasAuthoritativeCounterAlert(latest.session, sending.target);
            const retryBlock = hasAlert || (result.retryBlockedByAlert && !hasNewerSnapshot)
              ? 'alert'
              : undefined;
            const stale = {
              ...sending,
              baseAmount: currentAmount,
              sending: false,
              stale: true,
              staleRevision: Math.max(result.revision, currentRevision),
              staleSnapshotVersion: currentSnapshotVersion ?? submittedSnapshotVersion,
              retryBlock,
            } satisfies StagedCounter;
            replaceStagedCounters({ ...stagedCountersRef.current, [key]: stale });
          }
        }
      } catch {
        restoreUnpublishedNote();
        if (sending.stale) {
          const latest = useSessionStore.getState();
          const currentAmount = latest.session
            ? counterAmountFromSession(latest.session, sending.target)
            : undefined;
          const latestOwner = activeCounterDraftOwner(latest.session, latest.me, latest.gmInstance);
          if (latestOwner && latestOwner.sessionId === submittedSessionId &&
              latestOwner.uid === submittedUid && latestOwner.instanceId === submittedInstanceId &&
              currentAmount !== undefined && stagedCountersRef.current[key] === sending) {
            const currentRevision = latest.session?.vesselActionRevisions?.[sending.target.shipId] ?? 0;
            const currentSnapshotVersion = acceptedCounterSnapshotVersion(latestOwner);
            const hasNewerSnapshot = submittedSnapshotVersion !== undefined &&
              currentSnapshotVersion !== undefined && currentSnapshotVersion > submittedSnapshotVersion;
            const hasAlert = hasAuthoritativeCounterAlert(latest.session, sending.target);
            replaceStagedCounters({
              ...stagedCountersRef.current,
              [key]: {
                ...sending,
                baseAmount: currentAmount,
                sending: false,
                stale: true,
                staleRevision: Math.max(sending.staleRevision ?? 0, currentRevision),
                staleSnapshotVersion: currentSnapshotVersion ?? submittedSnapshotVersion,
                retryBlock: hasAlert ? 'alert' : hasNewerSnapshot ? undefined : 'refresh',
              },
            });
          }
        }
        // The shared interception notice reports the server rejection.
      } finally {
        if (stagedCountersRef.current[key] === sending) {
          const remaining = { ...stagedCountersRef.current };
          delete remaining[key];
          replaceStagedCounters(remaining);
        }
      }
    })();
  }

  function stageCounterChange(target: CounterTarget, amount: number, step: CounterStep): void {
    const key = counterKey(target);
    const existing = stagedCountersRef.current[key];
    if (thresholdHolds[key] || existing?.sending || existing?.stale || existing?.steps.length === 12) return;
    const baseAmount = existing?.baseAmount ?? amount;
    const previous = previewCounter(target, baseAmount, existing?.steps ?? []);
    if (previous.alertRaised) return;
    const steps = [...(existing?.steps ?? []), step];
    const next = previewCounter(target, baseAmount, steps);
    if (next.amount === previous.amount || next.appliedSteps.length !== steps.length) return;
    const staged: StagedCounter = {
      target,
      baseAmount,
      steps: next.appliedSteps,
      sending: false,
      stale: false,
    };
    replaceStagedCounters({ ...stagedCountersRef.current, [key]: staged });
    const timer = counterTimers.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    counterTimers.current.set(key, window.setTimeout(
      () => flushStagedCounter(key),
      COUNTER_COMMAND_COALESCE_MS,
    ));
  }

  function stagedCounterPreview(target: CounterTarget, amount: number): {
    readonly staged: StagedCounter | undefined;
    readonly preview: CounterPreview;
  } {
    const staged = stagedCounters[counterKey(target)];
    return {
      staged,
      preview: staged
        ? previewCounter(target, staged.baseAmount, staged.steps)
        : { amount, appliedSteps: [], alertRaised: false },
    };
  }

  function discardStagedCounter(key: string): void {
    const timer = counterTimers.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    counterTimers.current.delete(key);
    removeDetachedCounterDraft(
      activeCounterDraftOwner(useSessionStore.getState().session,
        useSessionStore.getState().me, useSessionStore.getState().gmInstance),
      key,
    );
    const remaining = { ...stagedCountersRef.current };
    delete remaining[key];
    replaceStagedCounters(remaining);
  }

  async function changeFacilitatorResponsibility(
    responsibility: 'main' | 'assistant',
    mode: 'share' | 'handoff' | 'drop',
    targetInstanceId?: string,
  ): Promise<void> {
    try {
      await setFacilitatorResponsibility({
        responsibility,
        mode,
        ...(targetInstanceId ? { targetInstanceId } : {}),
      });
    } catch {
      // The shared interception notice reports the server rejection.
    }
  }

  async function transferDestroyedStores(
    sourceShipId: string,
    recipientShipId: string,
    resources: NonNullable<ReturnType<typeof resourcesForShip>>,
  ): Promise<void> {
    const allocation = Object.fromEntries(RESOURCE_DEFINITIONS.flatMap((resource) => {
      const amount = resources[resource.id];
      return amount === undefined || amount <= 0 ? [] : [[resource.id, amount]];
    })) as Partial<Record<ResourceId, number>>;
    setScavengeMutation(sourceShipId);
    setScavengeMessage((messages) => ({ ...messages, [sourceShipId]: '' }));
    try {
      const result = await scavengeDestroyedShipStores(sourceShipId, {
        [recipientShipId]: allocation,
      });
      setScavengeMessage((messages) => ({
        ...messages,
        [sourceShipId]: result.status === 'stale'
          ? 'Store transfer stale // review the live ledgers and retry.'
          : 'All retained stores transferred and reconciled.',
      }));
    } catch {
      setScavengeMessage((messages) => ({
        ...messages,
        [sourceShipId]: 'Store transfer rejected // no balances changed.',
      }));
    } finally {
      setScavengeMutation(null);
    }
  }

  async function kick(instance: GmInstance): Promise<void> {
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    try {
      const disposition = await kickGmInstance(instance.id);
      if (disposition !== 'queued') {
        facilitatorFeed.update('instances', (current) => current.filter((item) => item.id !== instance.id),
          authorityKey);
      }
    } catch {
      // The shared interception notice reports the server rejection.
    }
  }

  async function kickPlayerFromRoster(player: Player): Promise<void> {
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    try {
      const disposition = await kickPlayer(player.uid);
      if (disposition !== 'queued') {
        facilitatorFeed.update('connectedPlayers', (current) => current.filter((item) => item.uid !== player.uid),
          authorityKey);
      }
    } catch {
      // The shared interception notice reports the server rejection.
    }
  }

  async function changeCapybara(enabled: boolean): Promise<void> {
    setChangingCapybara(true);
    try {
      // Capybara is part of the authoritative setup tuple. Stage the local
      // choice here; only Confirm setup can send it with the revisioned CAS.
      setDraftCapybaraEnabled(enabled);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setChangingCapybara(false);
      setPendingCapybaraEnabled(null);
    }
  }

  async function changeDione(enabled: boolean): Promise<void> {
    setChangingDione(true);
    try {
      // Dione is part of the authoritative setup tuple. Stage the local
      // choice here; only Confirm setup can send it with the revisioned CAS.
      setDraftDioneEnabled(enabled);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setChangingDione(false);
      setPendingDioneEnabled(null);
    }
  }

  function changeUniversalArbour(enabled: boolean): void {
    setDraftUniversalArbourEnabled(enabled);
    if (enabled) setDraftWolfCultEnabled(false);
  }

  function changeWolfCult(enabled: boolean): void {
    setDraftWolfCultEnabled(enabled);
    if (enabled) setDraftUniversalArbourEnabled(false);
  }

  async function changePress(enabled: boolean): Promise<void> {
    if (endgameEvaluation) return;
    setChangingPress(true);
    setPressMutationState('pending');
    setPressMutationMessage(null);
    try {
      const disposition = await setPressEnabled(enabled);
      const committed = disposition === 'applied';
      setPressMutationState(committed ? 'committed' : 'pending');
      setPressMutationMessage(
        !committed
          ? 'Press availability pending // queued for reconnection.'
          : 'Press availability committed by the server.',
      );
    } catch (cause) {
      const error = normalizeCommandError(cause);
      setPressMutationState(error.kind === 'stale-revision' ? 'stale' : 'rejected');
      setPressMutationMessage(
        error.kind === 'stale-revision'
          ? 'Press availability stale // a newer GM revision committed; review the live state and retry.'
          : 'Press availability rejected // the server did not commit this change.',
      );
    } finally {
      setChangingPress(false);
      setPendingPressEnabled(null);
    }
  }

  function openPressDialog(): void {
    if (endgameEvaluation) return;
    setPressMutationState('idle');
    setPressMutationMessage(null);
    setPendingPressEnabled(!pressEnabled);
  }

  function closePressDialog(): void {
    setPendingPressEnabled(null);
  }

  async function changeDebriefMode(active: boolean): Promise<void> {
    setChangingDebrief(true);
    try {
      await setDebriefMode(active);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setChangingDebrief(false);
    }
  }

  function currentCrisisAuthorityKey(): string | null {
    return facilitatorFeed.mutationAuthorityKey();
  }

  async function advanceCrisis(state: CrisisStateName): Promise<void> {
    if (crisisMutationState || !nextCrisisStates(gmCrisisState).includes(state)) return;
    const authorityKey = currentCrisisAuthorityKey();
    if (!authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) {
      setCrisisMessage('Live GM authority is still being verified; retry when the manifest is current.');
      return;
    }
    const crisisId = crisisIdDraft.trim();
    const title = (gmCrisisState && gmCrisisState.state !== 'closed'
      ? gmCrisisState.title : crisisTitleDraft).trim();
    const details = (gmCrisisState && gmCrisisState.state !== 'closed'
      ? gmCrisisState.details : crisisDetailsDraft).trim();
    if (state === 'delivered' && !(gmCrisisState?.deliveryPressure || deliveryPressureDraft)) {
      setCrisisMessage('Choose the delivery-pressure framing before delivering this crisis.');
      return;
    }
    if (!crisisId || !title) {
      setCrisisMessage('Add a crisis identifier and title before creating the draft.');
      return;
    }
    if (state === 'resolved' && formalResolutionDraft &&
        (!formalResolutionTitleDraft.trim() || !formalResolutionDetailsDraft.trim())) {
      setCrisisMessage('Enter the public title and details for the next Team-start announcement.');
      return;
    }
    setCrisisMutationState(state);
    setCrisisMessage(null);
    try {
      const locked = gmCrisisState && gmCrisisState.state !== 'closed' ? gmCrisisState : null;
      const disposition = await transitionCrisis(crisisId, state, title, details, {
        crisisKind: locked ? (locked.crisisKind ?? (isCrisisKind(locked.crisisId) ? locked.crisisId : 'custom')) : crisisKindDraft,
        configurationOverride: locked && state !== 'delivered' ? locked.configurationOverride ?? '' : crisisOverrideDraft,
        ...((locked?.deliveryPressure || (state === 'delivered' && deliveryPressureDraft))
          ? { deliveryPressure: locked?.deliveryPressure ?? deliveryPressureDraft as CrisisDeliveryPressure } : {}),
        ...(state === 'resolved' && formalResolutionDraft ? { formalAnnouncement: {
          title: formalResolutionTitleDraft.trim(), details: formalResolutionDetailsDraft.trim(),
        } } : {}),
        ...(crisisKindDraft === 'disease-outbreak' && (state !== 'draft' || diseaseShipIds.length || diseaseWork || diseaseRisk)
          ? { diseaseOutbreak: locked && state !== 'delivered' ? locked.diseaseOutbreak : {
              affectedShipIds: diseaseShipIds, workRestrictions: diseaseWork, escalationRisk: diseaseRisk,
            } } : {}),
      });
      if (
        currentCrisisAuthorityKey() !== authorityKey ||
        facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey
      ) return;
      setCrisisMessage(
        disposition === 'queued'
          ? 'Crisis transition queued // waiting for the live facilitator connection.'
          : `Crisis transition committed // ${state}`,
      );
    } catch (cause) {
      if (
        currentCrisisAuthorityKey() !== authorityKey ||
        facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey
      ) return;
      const error = normalizeCommandError(cause);
      setCrisisMessage(
        error.kind === 'stale-revision'
          ? 'Crisis changed // review the live state and retry.'
          : 'Crisis transition rejected // the server did not commit this change.',
      );
    } finally {
      if (
        currentCrisisAuthorityKey() === authorityKey &&
        facilitatorFeed.lastVerifiedAuthorityKey() === authorityKey
      ) setCrisisMutationState(null);
    }
  }

  async function changeDiseaseQuarantine(action: 'activate' | 'release'): Promise<void> {
    if (quarantineMutation) return;
    const authorityKey = currentCrisisAuthorityKey();
    if (!authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) {
      setCrisisMessage('Live GM authority is still being verified; retry when the manifest is current.');
      return;
    }
    setQuarantineMutation(true);
    setCrisisMessage(null);
    try {
      const disposition = await setDiseaseQuarantine(action);
      if (currentCrisisAuthorityKey() !== authorityKey ||
          facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      setCrisisMessage(disposition === 'queued'
        ? 'Quarantine policy queued // waiting for the live facilitator connection.'
        : `Quarantine ${action === 'activate' ? 'activated' : 'released'} // communications remain available.`);
    } catch (cause) {
      if (currentCrisisAuthorityKey() !== authorityKey ||
          facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      const error = normalizeCommandError(cause);
      setCrisisMessage(error.kind === 'stale-revision'
        ? 'Quarantine changed // review the live state and retry.'
        : 'Quarantine change rejected // the server did not commit this change.');
    } finally {
      if (currentCrisisAuthorityKey() === authorityKey &&
          facilitatorFeed.lastVerifiedAuthorityKey() === authorityKey) setQuarantineMutation(false);
    }
  }

  async function saveApproachingVesselResponse(
    response: ApproachingVesselResponseInput,
    expectedResponseRevision: number,
  ): Promise<void> {
    const crisis = useSessionStore.getState().gmCrisisState;
    const authorityKey = currentCrisisAuthorityKey();
    if (!crisis || crisis.crisisKind !== 'approaching-vessel' || crisis.state !== 'debated' ||
        !authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) {
      throw new ClientGuardError('Record the response only for the current debated Approaching Vessel crisis with live GM authority.');
    }
    await recordApproachingVesselResponse(response, expectedResponseRevision);
  }

  async function admitVoyage33FromCrisis(): Promise<void> {
    const crisis = useSessionStore.getState().gmCrisisState;
    if (voyageAdmissionMutation || !crisis || crisis.crisisKind !== 'approaching-vessel' ||
        crisis.state === 'draft' || crisis.state === 'closed') {
      setCrisisMessage('Admit Voyage 33-0 only while an active Approaching Vessel crisis is open.');
      return;
    }
    const response = gmApproachingVesselResponse;
    if (!response || response.crisisId !== crisis.crisisId || response.vesselReality !== 'real') {
      setCrisisMessage('Record the vessel as real before admitting Voyage 33-0.');
      return;
    }
    if (useSessionStore.getState().session?.voyage33Admission) {
      setCrisisMessage('Voyage 33-0 is already admitted for this session.');
      return;
    }
    const authorityKey = currentCrisisAuthorityKey();
    if (!authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) {
      setCrisisMessage('Live GM authority is still being verified; retry when the manifest is current.');
      return;
    }
    setVoyageAdmissionMutation(true);
    setCrisisMessage(null);
    try {
      const disposition = await admitVoyage33(crisis.crisisId);
      if (currentCrisisAuthorityKey() !== authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      setCrisisMessage(
        disposition === 'queued'
          ? 'Voyage 33-0 admission queued // waiting for the live facilitator connection.'
          : 'Voyage 33-0 admitted // host docking and maintenance remain pending.',
      );
    } catch (cause) {
      if (currentCrisisAuthorityKey() !== authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      const error = normalizeCommandError(cause);
      setCrisisMessage(
        error.kind === 'stale-revision'
          ? 'Crisis changed // review the current state and retry the admission.'
          : 'Voyage 33-0 admission rejected // the server did not commit this change.',
      );
    } finally {
      if (currentCrisisAuthorityKey() === authorityKey && facilitatorFeed.lastVerifiedAuthorityKey() === authorityKey) {
        setVoyageAdmissionMutation(false);
      }
    }
  }

  function toggleZealotryAction(action: ZealotryResponseAction): void {
    setZealotryActionsDraft((current) => current.includes(action)
      ? current.filter((candidate) => candidate !== action)
      : [...current, action]);
  }

  async function saveZealotryResponse(): Promise<void> {
    const crisis = useSessionStore.getState().gmCrisisState;
    if (zealotryMutation || !crisis || crisis.crisisKind !== 'religious-zealotry' || crisis.state !== 'debated') {
      setZealotryMessage('Record a response only while the Religious Zealotry crisis is debated.');
      return;
    }
    const customResponse = zealotryCustomDraft.trim();
    if (zealotryActionsDraft.length === 0 && !customResponse) {
      setZealotryMessage('Choose a source action or enter a custom response.');
      return;
    }
    const authorityKey = currentCrisisAuthorityKey();
    if (!authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) {
      setZealotryMessage('Live GM authority is still being verified; retry when the manifest is current.');
      return;
    }
    setZealotryMutation(true);
    setZealotryMessage(null);
    try {
      const disposition = await recordZealotryResponse(
        zealotryActionsDraft,
        customResponse,
        zealotryRationaleDraft,
      );
      if (currentCrisisAuthorityKey() !== authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      setZealotryMessage(
        disposition === 'queued'
          ? 'Zealotry response queued // waiting for the live facilitator connection.'
          : 'Zealotry response recorded privately // publication and law handling remain separate.',
      );
    } catch (cause) {
      if (currentCrisisAuthorityKey() !== authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      const error = normalizeCommandError(cause);
      setZealotryMessage(
        error.kind === 'stale-revision'
          ? 'Crisis changed // review the current debated state and retry.'
          : 'Zealotry response rejected // the server did not commit this record.',
      );
    } finally {
      if (currentCrisisAuthorityKey() === authorityKey && facilitatorFeed.lastVerifiedAuthorityKey() === authorityKey) {
        setZealotryMutation(false);
      }
    }
  }

  async function saveCivilUnrestResolution(): Promise<void> {
    const crisis = useSessionStore.getState().gmCrisisState;
    if (civilUnrestMutation || !crisis || crisis.crisisKind !== 'civil-unrest' || crisis.state !== 'debated') {
      setCivilUnrestMessage('Record a resolution only while Civil Unrest is debated.');
      return;
    }
    const presidentResponse = civilUnrestPresidentDraft.trim();
    const consequence = civilUnrestConsequenceDraft.trim();
    if (!presidentResponse || !consequence) {
      setCivilUnrestMessage('Enter the facilitator-recorded President response and consequence.');
      return;
    }
    const authorityKey = currentCrisisAuthorityKey();
    if (!authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) {
      setCivilUnrestMessage('Live GM authority is still being verified; retry when the manifest is current.');
      return;
    }
    setCivilUnrestMutation(true);
    setCivilUnrestMessage(null);
    try {
      const disposition = await recordCivilUnrestResolution(
        presidentResponse,
        consequence,
        civilUnrestRationaleDraft,
      );
      if (currentCrisisAuthorityKey() !== authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      setCivilUnrestMessage(
        disposition === 'queued'
          ? 'Civil Unrest resolution queued // waiting for the live facilitator connection.'
          : 'Civil Unrest resolution recorded privately // no fleet change or public publication.',
      );
    } catch (cause) {
      if (currentCrisisAuthorityKey() !== authorityKey || facilitatorFeed.lastVerifiedAuthorityKey() !== authorityKey) return;
      const error = normalizeCommandError(cause);
      setCivilUnrestMessage(
        error.kind === 'stale-revision'
          ? 'Crisis changed // review the current debated state and retry.'
          : 'Civil Unrest resolution rejected // the server did not commit this record.',
      );
    } finally {
      if (currentCrisisAuthorityKey() === authorityKey && facilitatorFeed.lastVerifiedAuthorityKey() === authorityKey) {
        setCivilUnrestMutation(false);
      }
    }
  }

  function requestFinale(): void {
    if (debriefMode.active) {
      setConfirmFinale(false);
      void changeDebriefMode(false);
      return;
    }
    if (!confirmFinale) {
      setConfirmFinale(true);
      return;
    }
    setConfirmFinale(false);
    void changeDebriefMode(true);
  }

  async function moveToNextTurn(
    overridePhaseTimer = false,
    skipTurnStartAnnouncement = false,
  ): Promise<void> {
    if (attackInProgress) return;
    setConfirmTurnAdvance(false);
    setConfirmTurnOverride(false);
    setConfirmTurnSkip(false);
    setAdvancingTurn(!skipTurnStartAnnouncement);
    setSkippingTurn(skipTurnStartAnnouncement);
    try {
      if (overridePhaseTimer || skipTurnStartAnnouncement) {
        await advanceTurn({
          ...(overridePhaseTimer ? { overridePhaseTimer: true } : {}),
          ...(skipTurnStartAnnouncement ? { skipTurnStartAnnouncement: true } : {}),
        });
      } else {
        await advanceTurn();
      }
      setPartitionHoldTurn(null);
    } catch (cause) {
      // The shared interception notice reports the server rejection; a partition hold also stays beside the control.
      if (isFleetPartitionHold(cause)) setPartitionHoldTurn(currentTurn);
    } finally {
      setAdvancingTurn(false);
      setSkippingTurn(false);
    }
  }

  function requestTurnAdvance(): void {
    if (attackInProgress) return;
    if (currentTurn === 0 && !confirmTurnAdvance) {
      setConfirmTurnAdvance(true);
      return;
    }
    if (activeTurnTimer && !confirmTurnOverride) {
      setConfirmTurnOverride(true);
      return;
    }
    const override = activeTurnTimer && confirmTurnOverride;
    setConfirmTurnOverride(false);
    void moveToNextTurn(override);
  }

  function requestTurnSkip(): void {
    if (attackInProgress) return;
    if (!confirmTurnSkip) {
      setConfirmTurnSkip(true);
      return;
    }
    void moveToNextTurn(false, true);
  }

  async function commitProductionStart(): Promise<void> {
    if (startingGame || currentTurn !== 0 || !confirmGameStart) return;
    setConfirmGameStart(false);
    setStartingGame(true);
    setStartMutationState('pending');
    setStartMutationMessage('Start pending // validating live seats, roles, vessels, loyalty, and GM staffing.');
    try {
      const reply = await startGame();
      if (reply.status === 'stale') {
        setStartMutationState('stale');
        setStartMutationMessage(
          `Start stale // setup revision ${reply.currentSetupRevision} superseded the expected ${reply.expectedSetupRevision}. Refresh the live roster and retry.`,
        );
      } else {
        setStartMutationState(reply.status === 'replayed' ? 'replayed' : 'committed');
        setStartMutationMessage(
          reply.status === 'replayed'
            ? 'Start replayed // the existing Cycle 1 result was preserved.'
            : 'Start committed // Cycle 1, pursuit 2, and private setup are live.',
        );
      }
    } catch (cause) {
      const error = normalizeCommandError(cause);
      const stale = error.kind === 'stale-revision';
      setStartMutationState(stale ? 'stale' : 'blocked');
      setStartMutationMessage(
        `${stale ? 'Start stale' : 'Start blocked'} // ${error.message}`,
      );
    } finally {
      setStartingGame(false);
    }
  }

  function requestProductionStart(): void {
    if (startingGame || currentTurn !== 0) return;
    if (!confirmGameStart) {
      setConfirmGameStart(true);
      return;
    }
    void commitProductionStart();
  }

  async function requestAirspaceExtension(window: AirspaceWindow): Promise<void> {
    if (attackInProgress || activeAirspaceWindow !== window || extendingAirspace !== null) return;
    if (confirmAirspaceExtension !== window) {
      setConfirmAirspaceExtension(window);
      return;
    }
    setConfirmAirspaceExtension(null);
    setExtendingAirspace(window);
    try {
      await extendAirspaceWindow(window);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setExtendingAirspace(null);
    }
  }

  async function changeWolfAttackWindow(
    status: WolfAttackWindowStatus,
    threat?: Readonly<{ targetGroupId: string; threatSiteCode?: 'L' | 'M' | 'P'; threatSourceId?: string }>,
  ): Promise<void> {
    if (wolfWindowMutation || !session || !local) return;
    setWolfWindowMutation(status);
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    try {
      const next = threat
        ? await setWolfAttackWindow(status, wolfWindowRevision, threat)
        : await setWolfAttackWindow(status, wolfWindowRevision);
      facilitatorFeed.update('wolfAttackWindow', () => next, authorityKey);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setWolfWindowMutation(null);
    }
  }

  async function saveWolfAttackPreparation(): Promise<void> {
    if (wolfPreparationMutation || !session || !local || wolfPreparationShipIds.length === 0) return;
    setWolfPreparationMutation(true);
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    try {
      const next = await stageWolfAttackPreparation({
        turn: currentTurn,
        shipIds: wolfPreparationShipIds,
        targetMode: 'pre-rolled',
        targetAssignments: [],
        modifiers: WOLF_PREPARATION_MODIFIERS.flatMap(({ id }) =>
          wolfPreparationModifiers[id] ? [id] : []),
        notes: wolfPreparationNotes,
      }, wolfPreparationRevision);
      facilitatorFeed.update('wolfAttackPreparation', () => next, authorityKey);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setWolfPreparationMutation(false);
    }
  }

  async function declareCurrentWolfAttack(): Promise<void> {
    if (!wolfDeclarationAvailable || wolfDeclarationMutation) return;
    setWolfDeclarationMutation(true);
    setWolfDeclarationMessage(null);
    try {
      const result = await declareWolfAttackCommand(wolfPreparationRevision);
      setWolfDeclarationMessage(
        `Declared // Cycle ${result.turn} // targeting step // airspace locked // ` +
        `${result.parkedCraftCount} craft parked`,
      );
    } catch {
      setWolfDeclarationMessage('Declaration rejected // refresh the live GM state and retry.');
    } finally {
      setWolfDeclarationMutation(false);
    }
  }

  async function closeWolfTargeting(): Promise<void> {
    const state = wolfAttackState;
    const reason = wolfRecoveryReason.trim();
    if (!state || !local || !session || !me || !wolfStageAdvanceAvailable || wolfStageAdvanceMutation ||
        reason.length < 8 || reason.length > 400 || !wolfRecoveryConfirmed) return;
    const requestSessionId = session.id;
    const requestInstanceId = local.id;
    const requestUid = me.uid;
    const stillAuthorized = () => {
      const current = useSessionStore.getState();
      return current.session?.id === requestSessionId && current.me?.uid === requestUid &&
        current.me.role === 'gm' && current.gmInstance?.id === requestInstanceId &&
        current.gmInstance.sessionId === requestSessionId && current.gmInstance.uid === requestUid &&
        current.connection === 'live' && current.sessionSnapshotFreshness === 'server';
    };
    setWolfStageAdvanceMutation(true);
    setWolfStageAdvanceMessage(null);
    try {
      const result = await advanceWolfAttackToLongRangeCommand(state.turn, state.revision, reason, true);
      if (!stillAuthorized()) return;
      setWolfStageAdvanceMessage(`Targeting closed // Long Range // deadline ${clockTime(result.deadlineAt)}`);
    } catch {
      if (!stillAuthorized()) return;
      setWolfStageAdvanceMessage('Targeting could not advance // refresh the live GM state and retry.');
    } finally {
      setWolfStageAdvanceMutation(false);
    }
  }

  // #624: run the held attack's lifecycle again once its cause has been fixed.
  async function recheckWolfAttackHold(revision: number): Promise<void> {
    if (wolfRecheckMutation) return;
    setWolfRecheckMutation(true);
    setWolfRecheckMessage(null);
    try {
      const result = await recheckWolfAttackHoldCommand(revision);
      setWolfRecheckMessage(result.status === 'released'
        ? 'Hold released // the attack continues.'
        : 'Still held // fix the cause named above, then re-check.');
    } catch {
      setWolfRecheckMessage('Re-check failed // refresh the live GM state and retry.');
    } finally {
      setWolfRecheckMutation(false);
    }
  }

  // #596 (596-A9): settle a boarding held on a record no facilitator control corrects, from the table result.
  async function settleWolfBoarding(
    revision: number, reason: string, results: readonly WolfBoardingSettlementResult[],
  ): Promise<void> {
    if (wolfSettlementMutation) return;
    setWolfSettlementMutation(true);
    setWolfSettlementMessage(null);
    try {
      await settleWolfBoardingCommand(revision, reason, results);
      setWolfSettlementMessage('Boarding settled // the attack resolves from the table result.');
    } catch {
      setWolfSettlementMessage("Settlement refused // use Re-check attack to read the hold's current figures, then settle again.");
    } finally {
      setWolfSettlementMutation(false);
    }
  }

  // #635: release a range whose locked dice belong to a former Battle Sheet operator.
  async function releaseWolfRange(range: WolfAttackRange, turn: number, revision: number): Promise<void> {
    if (wolfRangeReleaseMutation) return;
    setWolfRangeReleaseMutation(true);
    setWolfRangeReleaseMessage(null);
    try {
      await releaseWolfRangeLockCommand(range, turn, revision);
      setWolfRangeReleaseMessage('Range released // its locked dice resolved with no targets.');
    } catch {
      setWolfRangeReleaseMessage('Release failed // refresh the live GM state and retry.');
    } finally {
      setWolfRangeReleaseMutation(false);
    }
  }

  async function saveCensusNote(targetUid: string): Promise<void> {
    if (endgameEvaluation || !loyaltyCensus || censusNoteMutationUid !== null) return;
    setCensusNoteMutationUid(targetUid);
    try {
      await setFacilitatorCensusNote(targetUid, censusNotes[targetUid] ?? '');
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setCensusNoteMutationUid(null);
    }
  }

  async function runArrestPosseCalculation(
    targetUid: string,
    defenders: number,
    adjustment: -1 | 1 | undefined,
    expectedRevision: number,
  ): Promise<ArrestPosseCalculation | null> {
    const generation = facilitatorFeed.getState().arrestPosseCalculationGeneration;
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    const next = await calculateArrestPosse(targetUid, defenders, adjustment, expectedRevision);
    if (facilitatorFeed.getState().arrestPosseCalculationGeneration !== generation) return null;
    facilitatorFeed.update('arrestPosseCalculation', (current) =>
      current && next.revision < current.revision ? current : next, authorityKey);
    return next;
  }

  async function resolveArrestPosseAttendance(
    targetUid: string,
    presentPlayerUids: readonly string[],
    expectedCycle: number,
    expectedRevision: number,
  ) {
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    const result = await resolveArrestPosse(targetUid, presentPlayerUids, expectedCycle, expectedRevision);
    facilitatorFeed.update('arrestCase', (current) => current && current.revision > result.revision ? current : {
      type: 'arrest-case', sessionId: result.sessionId, targetUid: result.targetUid,
      status: result.outcome === 'arrested' ? 'pending-resolution' : 'not-arrested',
      outcome: result.outcome, turn: result.turn, revision: result.revision,
      requiredPlayers: result.requiredPlayers, presentPlayers: result.presentPlayers,
      ...(result.deadlineCycle === undefined ? {} : { deadlineCycle: result.deadlineCycle }),
      requestId: result.requestId,
    }, authorityKey);
    return result;
  }

  async function recordArrestCaseDisposition(
    targetUid: string,
    disposition: 'released' | 'executed' | 'facilitator-resolution',
    expectedCycle: number,
    expectedRevision: number,
    ruling?: string,
  ) {
    if (typeof session?.setupRevision !== 'number' || !Number.isSafeInteger(session.setupRevision) ||
        session.setupRevision < 0) {
      throw new ClientGuardError('Reconnect to load the current setup revision before ruling on this case.');
    }
    const authorityKey = facilitatorFeed.mutationAuthorityKey();
    const result = await resolveArrestCaseDisposition({
      targetUid, disposition, expectedCycle, expectedRevision,
      expectedSetupRevision: session.setupRevision, ...(ruling === undefined ? {} : { ruling }),
    }, commands);
    facilitatorFeed.update('arrestCase', (current) => current && current.revision > result.revision ? current : {
      ...(current ?? {
        type: 'arrest-case', sessionId: result.sessionId, targetUid,
        outcome: 'arrested', turn: Math.max(1, result.deadlineCycle - 1),
        requiredPlayers: 0, presentPlayers: 0,
      }),
      status: result.disposition,
      revision: result.revision,
      deadlineCycle: result.deadlineCycle,
      ...(result.ruling === undefined ? {} : { ruling: result.ruling }),
      requestId: result.requestId,
    }, authorityKey);
    return result;
  }

  async function beginWolfConsoleObservation(): Promise<void> {
    if (endgameEvaluation || wolfConsoleMutation || wolfConsoleVisit ||
        !wolfConsoleActorUid || !wolfConsoleShipId) return;
    setWolfConsoleMutation(true);
    setWolfConsoleMessage(null);
    try {
      const visit = await startWolfConsoleVisit(wolfConsoleActorUid, wolfConsoleShipId);
      setWolfConsoleVisit(visit);
      setWolfConsoleMessage('Observation started // keep the player adjacent for 10 seconds.');
    } catch (cause) {
      setWolfConsoleMessage(normalizeCommandError(cause).message);
    } finally {
      setWolfConsoleMutation(false);
    }
  }

  async function commitWolfConsoleSabotage(): Promise<void> {
    if (endgameEvaluation || wolfConsoleMutation || !wolfConsoleVisit ||
        (wolfConsoleMode === 'chosen' && !wolfConsoleSystemId)) return;
    setWolfConsoleMutation(true);
    setWolfConsoleMessage(null);
    try {
      const result = await resolveWolfConsoleSabotage(
        wolfConsoleVisit.visitId,
        wolfConsoleMode,
        wolfConsoleMode === 'chosen' ? wolfConsoleSystemId : undefined,
      );
      setWolfConsoleVisit(null);
      setWolfConsoleMessage(
        `COMMITTED // ${result.targetSystemName} damaged // ` +
        `${result.mode === 'chosen' ? '+4' : '+2'} suspicion`,
      );
    } catch (cause) {
      setWolfConsoleMessage(normalizeCommandError(cause).message);
    } finally {
      setWolfConsoleMutation(false);
    }
  }

  async function deliverWolfCultIntel(): Promise<void> {
    if (endgameEvaluation || wolfCultIntelMutation || wolfCultRecipients.length !== 1 || wolfAgentRecipients.length !== 1 ||
        !wolfCultFortressCoordinate.trim() || !wolfCultSuppliesCoordinate.trim() ||
        !wolfCultAgentUid || !wolfCultCodeWord.trim()) return;
    setWolfCultIntelMutation(true);
    setWolfCultIntelMessage(null);
    try {
      const disposition = await deliverWolfCultIntelligence(
        wolfCultFortressCoordinate,
        wolfCultSuppliesCoordinate,
        wolfCultAgentUid,
        wolfCultCodeWord,
      );
      setWolfCultIntelMessage(
        disposition === 'queued'
          ? 'WOLF INTEL QUEUED // awaiting reconnection'
          : disposition === 'stale'
            ? 'INTEL STALE // refresh the live projection and retry'
            : 'WOLF INTEL DELIVERED // Cult leader and facilitator only',
      );
      // #645 review R2-N1: the form keeps the delivered facts after a send; the next revision's fill
      // finds them as sent, whichever arrives first.
    } catch {
      setWolfCultIntelMessage('INTEL REJECTED // current Cult and Wolf assignments are required');
    } finally {
      setWolfCultIntelMutation(false);
    }
  }

  async function saveArbourVision(): Promise<void> {
    if (endgameEvaluation || !arbourVisionTargetUid || !arbourVisionText.trim() || arbourVisionMutation) return;
    setArbourVisionMutation(true);
    setArbourVisionMessage(null);
    try {
      const disposition = await authorUniversalArbourVision(
        arbourVisionTargetUid,
        arbourVisionKind,
        arbourVisionText,
      );
      setArbourVisionMessage(
        disposition === 'queued'
          ? 'FACILITATOR CALL QUEUED // awaiting reconnection'
          : disposition === 'stale'
            ? 'CALL STALE // refresh the private vision and retry'
            : `FACILITATOR CALL ${disposition.toUpperCase()}`,
      );
      if (disposition === 'applied') setArbourVisionText('');
    } catch {
      setArbourVisionMessage('CALL REJECTED // active facilitator authority required');
    } finally {
      setArbourVisionMutation(false);
    }
  }

  async function saveFacilitatorRuleCall(): Promise<void> {
    if (
      ruleCallMutation ||
      endgameEvaluation ||
      !ruleCallAmbiguity.trim() ||
      !ruleCallSource.trim() ||
      !ruleCallDecision.trim() ||
      (ruleCallAudience === 'selected-player' && !ruleCallRecipientUid)
    ) return;
    setRuleCallMutation(true);
    setRuleCallMessage(null);
    try {
      const disposition = await authorFacilitatorRuleCall({
        ambiguity: ruleCallAmbiguity,
        source: ruleCallSource,
        decision: ruleCallDecision,
        audience: ruleCallAudience,
        ...(ruleCallAudience === 'selected-player' ? { recipientUid: ruleCallRecipientUid } : {}),
        ...(ruleCallSupersedesCallId.trim() ? { supersedesCallId: ruleCallSupersedesCallId.trim() } : {}),
      });
      setRuleCallMessage(
        disposition === 'queued'
          ? 'RULE CALL QUEUED // awaiting reconnection'
          : disposition === 'stale'
            ? 'CALL STALE // refresh the current record and retry'
            : `RULE CALL ${disposition.toUpperCase()}`,
      );
      if (disposition === 'applied') {
        setRuleCallDecision('');
        setRuleCallSupersedesCallId('');
      }
    } catch {
      setRuleCallMessage('CALL REJECTED // active facilitator authority required');
    } finally {
      setRuleCallMutation(false);
    }
  }

  async function saveCandidatePlanStatus(): Promise<void> {
    if (candidatePlanMutation || endgameEvaluation) return;
    setCandidatePlanMutation(true);
    setCandidatePlanMessage(null);
    try {
      const disposition = await setCandidatePlanCheckpoint(candidatePlanExistsDraft);
      setCandidatePlanMessage(
        disposition === 'queued'
          ? 'CYCLE 6 PLAN STATUS QUEUED // awaiting reconnection'
          : disposition === 'stale'
            ? 'CHECKPOINT STALE // refresh the live facilitator state and retry'
            : `CYCLE 6 PLAN STATUS ${disposition.toUpperCase()}`,
      );
    } catch (cause) {
      setCandidatePlanMessage(normalizeCommandError(cause).message);
    } finally {
      setCandidatePlanMutation(false);
    }
  }

  async function changeFighterWingCount(wingId: string): Promise<void> {
    if (!shipNumberWrite || fighterWingMutation !== null) return;
    const rawCount = fighterWingDrafts[wingId];
    const count = Number(rawCount);
    if (!Number.isSafeInteger(count) || count < 0 || count > 6) return;
    const startingGm = useSessionStore.getState().gmInstance;
    if (!startingGm) return;
    setFighterWingMutation(wingId);
    try {
      const result = await setFighterWingCount(wingId, count);
      const latest = useSessionStore.getState();
      const latestSession = latest.session;
      const liveWing = latestSession?.fighterWingCounts?.[wingId];
      const liveCapacity = latestSession?.shipUpgrades?.aegis?.includes('construction-bay')
        ? AEGIS_FIGHTER_WING_CAPACITY.upgraded
        : AEGIS_FIGHTER_WING_CAPACITY.standard;
      const stillSameGm = latest.me?.role === 'gm' && latest.me.sessionId === startingGm.sessionId &&
        latest.me.uid === startingGm.uid && latest.gmInstance?.id === startingGm.id &&
        latest.gmInstance.sessionId === startingGm.sessionId && latest.gmInstance.uid === startingGm.uid;
      if (result?.status === 'stale' && stillSameGm && latestSession?.id === startingGm.sessionId &&
        liveWing && result.currentRevision !== undefined && liveWing.revision >= result.currentRevision &&
        liveWing.count <= liveCapacity && result.revision === result.currentRevision) {
        setFighterWingMessages((messages) => ({
          ...messages,
          [wingId]: `STALE // live count ${liveWing.count} / ${liveCapacity}; draft preserved. Apply again to retry.`,
        }));
      } else {
        setFighterWingMessages((messages) => {
          const next = { ...messages };
          delete next[wingId];
          return next;
        });
      }
    } finally {
      setFighterWingMutation(null);
    }
  }

  function airspaceWindowLabel(window: AirspaceWindow): string {
    return window === 'restricted' ? 'Airspace restricted' : 'Airspace open';
  }

  async function replayTurnAnnouncement(audience: TurnStartReplayAudience): Promise<void> {
    setReplayingTurnAnnouncement(audience);
    try {
      await replayTurnStartAnnouncement(audience);
    } catch {
      // The shared interception notice reports the server rejection.
    } finally {
      setReplayingTurnAnnouncement(null);
    }
  }

  function resetChecklist(): void {
    resetSessionWaiver();
    window.dispatchEvent(new Event(SESSION_WAIVER_RESET_EVENT));
  }

  function chooseRecommendedRoster(playerCount: number): void {
    setDraftRoleIds(normalizeRoleDraft(recommendedRoleIds(playerCount)));
    if (playerCount < 14) setDraftWolfCultEnabled(false);
    setRosterMutationState('idle');
    setRosterMutationMessage(null);
  }

  function toggleDraftRole(roleId: string, enabled: boolean): void {
    setRosterMutationState('idle');
    setRosterMutationMessage(null);
    setDraftRoleIds((current) => {
      if (isJointEngineeringRoleId(roleId) && enabled && !canOfferJointEngineeringRole(current, roleId)) {
        return current;
      }
      const next = enabled
        ? [...current, roleId]
        : current.filter((activeRoleId) => activeRoleId !== roleId);
      return normalizeRoleDraft(next);
    });
  }

  async function confirmRoster(lockChart = false): Promise<void> {
    if (endgameEvaluation) return;
    if (lockChart && chartLocked) return;
    if (!rosterConfigurationValid) return;
    const activeSession = session;
    if (!activeSession) return;
    setConfirmingRoster(true);
    setRosterMutationState('pending');
    setRosterMutationMessage('Roster confirmation pending // awaiting server receipt.');
    const playerCount = draftRecommendedPlayerCount ?? draftRoleIds.length;
    try {
      const disposition = await confirmSetup({
        playerCount,
        chartId: chartLocked ? serverChartId : draftChartId,
        ...(lockChart ? { lockChart: true } : {}),
        expansion: draftExpansion,
        turnLimit: activeSession.setup?.turnLimit ?? activeSession.turnLimit ?? 6,
        dioneEnabled: playerCount >= 12 && draftDioneEnabled,
        capybaraEnabled: draftExpansion === 'capybara' ? true : draftCapybaraEnabled,
        universalArbourEnabled: draftUniversalArbourEnabled,
        wolfCultEnabled: draftWolfCultEnabled,
        activeRoleIds: draftRoleIds,
      });
      if (disposition === 'stale') {
        setRosterMutationState('stale');
        setRosterMutationMessage('Roster confirmation stale // refresh the live setup and retry.');
      } else {
        setRosterMutationState('committed');
        setRosterMutationMessage('Roster synchronized // server receipt committed.');
      }
    } catch {
      setRosterMutationState('rejected');
      setRosterMutationMessage('Roster confirmation rejected // review the live setup and retry.');
    } finally {
      setConfirmingRoster(false);
    }
  }

  // #630: craft lost with destroyed ships, read from the GM-only session record.
  const lostCraft = Object.values(session?.lostShuttles ?? {}).map((entry) => ({
    shuttleId: entry.shuttleId,
    craftName: SHUTTLECRAFT.find((craft) => craft.id === entry.shuttleId)?.shortName ?? entry.shuttleId,
    shipName: [...SHIPS, ...SMALL_SHIPS].find((ship) => ship.id === entry.destroyedHostShipId)?.name ??
      entry.destroyedHostShipId,
  }));

  // #630 (capy2 G1): craft retained by a crew member whose console the ship's
  // loss closed return to play only through a replacement role.
  const strandedRetainedCraft = Object.values(session?.retainedShuttles ?? {}).flatMap((entry) => {
    const holder = allPlayers.find((player) => player.uid === entry.holderUid);
    if (!holder?.escapeState) return [];
    return [{
      shuttleId: entry.shuttleId,
      craftName: SHUTTLECRAFT.find((craft) => craft.id === entry.shuttleId)?.shortName ?? entry.shuttleId,
      holderName: holder.displayName,
      // 0.6.4 (lane risk review N7): a kicked holder is refused every replacement role (596-A16).
      holderKicked: holder.kicked === true,
      shipName: [...SHIPS, ...SMALL_SHIPS].find((ship) => ship.id === holder.escapeState?.shipId)?.name ??
        holder.escapeState.shipId,
    }];
  });

  const wolfAftermathView = wolfAttackState
    ? projectWolfAttackGmAftermathView(wolfAttackState, session?.shipDamage, {
      shuttleDockings: session?.shuttleDockings,
      shuttleControl: session?.shuttleControl,
      retainedShuttles: session?.retainedShuttles,
      attackScrapPickups: session?.attackScrapPickups,
    }) : null;

  const renderGmDradis = (expanded: boolean) => (
    <ShipPlot
      layout="gm"
      showGmEffects={false}
      hostile={false}
      aboard
      viewerId={viewer?.id ?? 'aegis'}
      requireLocalAuthority={session?.phase === 'active'}
      localNavigation={localDradisNavigation}
      expanded={expanded}
      onExpandedChange={toggleDradis}
      zoomButtonRef={expanded ? undefined : dradisZoomRef}
      capybaraEnabled={capybaraEnabled}
      dioneEnabled={dioneEnabled}
      shipGalacticCoordinates={session?.shipGalacticCoordinates}
      shipDamage={session?.shipDamage}
      shipJumpTransitions={session?.shipJumpTransitions}
      activeRoleIds={hasUnconfirmedRosterChanges ? draftRoleIds : serverRoleIds}
      activeVesselIds={hasUnconfirmedRosterChanges ? undefined : session?.activeVesselIds}
      ambientSession={session ?? undefined}
      turnPhase={currentPhase}
    />
  );

  const renderDradisPerspectives = (expanded = false) => (
    <div className="gm-dradis__controls">
      <p className="gm-dradis__perspective">
        DRADIS perspective // {viewer?.name ?? 'AEGIS'} // GALACTIC COORDINATES // {viewerCoordinate}
      </p>
      <div className="gm-dradis__ships" aria-label="DRADIS perspectives">
        {availableShips.map((ship) => (
          <button
            type="button"
            key={ship.id}
            aria-label={`View DRADIS from ${ship.name}`}
            aria-pressed={ship.id === viewer?.id}
            onClick={() => setViewerId(ship.id)}
          >
            {ship.name}
          </button>
        ))}
      </div>
      {expanded && <DradisEffectControls expanded viewerShipId={viewer?.id} />}
    </div>
  );

  return (
    <main
      className="ship-console ship-console--gameplay gm-console"
      aria-hidden={dradisExpanded || undefined}
    >
      <section className="ship-console__identity" aria-label="GM command">
        <Link className="ship-console__back cic-text-button" to="/console">
          Back to role selection
        </Link>
        <p className="ship-console__nation">{session.name} // GM</p>
        <h1 className="ship-console__name">GM Console</h1>
        <p className="ship-console__type">Fleet command oversight</p>

        <RoleConsoleTemplate
          label="GM operations console"
          eyebrow="GM // Session operations"
          title="Fleet oversight"
          telemetry={<>
            <div><dt>Available ships</dt><dd>{availableShips.length}</dd></div>
            <div><dt>Active roles</dt><dd>{activeRoleIds.length}</dd></div>
            <div><dt>Connected players</dt><dd>{connectedPlayers.length}</dd></div>
            <div><dt>GM registration</dt><dd>Authorized access</dd></div>
          </>}
        >
        <div className="gm-console__grid">
          <section className="gm-console__module gm-next-actions cic-frame" aria-label="Facilitator next actions">
            <h2 className="gm-console__section-title">Next actions</h2>
            <p className="gm-console__status">
              Server-backed facilitator queue // one GM owns every required step; additional GM lanes are optional.
            </p>
            <ol className="gm-next-actions__list">
              {facilitatorQueue.map((item) => (
                <li className="gm-next-actions__item" data-state={item.state} key={item.id}>
                  <strong>{item.label}</strong>
                  <span>{item.detail}</span>
                </li>
              ))}
              {facilitatorQueue.length === 0 && (
                <li className="gm-next-actions__item" data-state="waiting">
                  <strong>No outstanding facilitator actions</strong>
                  <span>Continue monitoring the live session projection.</span>
                </li>
              )}
            </ol>
          </section>
          <section className="gm-console__module cic-frame" aria-label="Cycle controls">
            <h2 className="gm-console__section-title">Cycle control</h2>
            <p className="gm-console__status">Cycle {currentTurn}</p>
            {attackInProgress&&<p className="gm-console__hint">
              Wait for the attack to finish before advancing cycles or extending ordinary airspace.
              Use the reasoned emergency timer control for a genuine attack pause.
            </p>}
            {confirmTurnOverride && activeTurnTimer && (
              <p className="gm-turn-control__override" role="alert">
                ARE YOU SURE? // ACTIVE PHASE TIMER WILL BE OVERRIDDEN
              </p>
            )}
            <div className="gm-turn-control__actions">
              {endgameEvaluation ? (
                <p className="gm-console__status" role="status">
                  {session?.gameOutcome?.cause === 'pursuit-limit'
                    ? `Pursuit reached 10 in Cycle ${session.gameOutcome.cycle} // Endgame evaluation active. Advance and skip controls are disabled.`
                    : session?.gameOutcome?.cause === 'total-fleet-loss'
                      ? `All full fleet ships lost in Cycle ${session.gameOutcome.cycle} // Survivors, escape pods, and small craft remain available for endgame evaluation. Advance and skip controls are disabled.`
                      : 'Final cycle complete // Endgame evaluation active. Advance and skip controls are disabled.'}
                </p>
              ) : currentTurn === 0 ? (
                <p className="gm-console__status" role="status">
                  Cycle 0 // ordinary production start is available in Setup.
                </p>
              ) : (
                <button
                  className={`cic-action-button${confirmTurnAdvance || (confirmTurnOverride && activeTurnTimer) ? ' cic-action-button--confirm' : ''}`}
                  type="button"
                  disabled={attackInProgress || changingTurn || replayingTurnAnnouncement !== null}
                  onClick={requestTurnAdvance}
                >
                  {advancingTurn
                    ? `Advancing to Cycle ${currentTurn + 1}…`
                    : confirmTurnAdvance || (confirmTurnOverride && activeTurnTimer)
                      ? `ARE YOU SURE? // Advance to Cycle ${currentTurn + 1}`
                      : `Advance to Cycle ${currentTurn + 1}`}
                </button>
              )}
              {!endgameEvaluation && <button
                className={`cic-action-button${confirmTurnSkip ? ' cic-action-button--confirm' : ''}`}
                type="button"
                disabled={attackInProgress || changingTurn || replayingTurnAnnouncement !== null}
                onClick={requestTurnSkip}
              >
                {skippingTurn
                  ? `Skipping to Cycle ${currentTurn + 1}…`
                  : confirmTurnSkip
                    ? `ARE YOU SURE? // Skip to Cycle ${currentTurn + 1}`
                    : `Skip to Cycle ${currentTurn + 1}`}
              </button>}
              <button
                className="cic-action-button"
                type="button"
                disabled={
                  !canReplayTurnAnnouncement || changingTurn || replayingTurnAnnouncement !== null
                }
                onClick={() => void replayTurnAnnouncement('gm')}
              >
                {replayingTurnAnnouncement === 'gm'
                  ? 'Replaying transmission // GM only…'
                  : 'Replay last transmission // GM only'}
              </button>
              <button
                className="cic-action-button"
                type="button"
                disabled={
                  !canReplayTurnAnnouncement || changingTurn || replayingTurnAnnouncement !== null
                }
                onClick={() => void replayTurnAnnouncement('everyone')}
              >
                {replayingTurnAnnouncement === 'everyone'
                  ? 'Replaying transmission // Everyone…'
                  : 'Replay last transmission // Everyone'}
              </button>
            </div>
            {partitionHoldTurn !== currentTurn && !endgameEvaluation && currentTurn > 0 &&
              unconfirmedFleetPartitionGroupIds(session).length > 0 && (
              <section className="gm-event-alert gm-event-alert--critical" aria-label="Fleet partition warning">
                <p>Fleet partition unconfirmed // the cycle will hold at Advance</p>
                <p>{FLEET_PARTITION_HOLD.reason}</p>
                <p>{FLEET_PARTITION_HOLD.remedy}</p>
              </section>
            )}
            {lostCraft.length > 0 && (
              <section className="gm-event-alert" aria-label="Craft lost with destroyed ships">
                <p>Craft lost // no living ship of their group could take them</p>
                <ul>
                  {lostCraft.map((entry) => <li key={entry.shuttleId}>
                    {entry.craftName} // lost with {entry.shipName}
                  </li>)}
                </ul>
              </section>
            )}
            {strandedRetainedCraft.length > 0 && (
              <section className="gm-event-alert" aria-label="Craft held by crew of lost ships">
                <p>Craft without a live holder // their holders' consoles closed with their ship</p>
                <ul>
                  {strandedRetainedCraft.map((entry) => <li key={entry.shuttleId}>
                    {entry.craftName} // held by {entry.holderName}, whose console {entry.shipName}'s loss closed
                    {entry.holderKicked && `. ${entry.holderName} was kicked from this session, so a replacement role ` +
                      'cannot bring this craft back.'}
                  </li>)}
                </ul>
                {strandedRetainedCraft.some((entry) => !entry.holderKicked) && (
                  <p>Give that player a replacement role in Facilitator replacement roles to bring the craft back into play.</p>
                )}
              </section>
            )}
            {partitionHoldTurn === currentTurn && (
              <section className="gm-event-alert gm-event-alert--critical" aria-label="Cycle advance hold">
                <p>Cycle held // fleet partition unconfirmed</p>
                <p>{FLEET_PARTITION_HOLD.reason}</p>
                <p>{FLEET_PARTITION_HOLD.remedy}</p>
              </section>
            )}
            <section className="gm-turn-control__airspace" aria-label="Airspace time controls">
              <p className="gm-console__status">Airspace extension // +5 minutes</p>
              <div className="gm-turn-control__actions">
                {(['restricted', 'open'] as const).map((window) => {
                  const label = airspaceWindowLabel(window);
                  const confirming = confirmAirspaceExtension === window;
                  return (
                    <button
                      className={`cic-action-button${confirming ? ' cic-action-button--confirm' : ''}`}
                      type="button"
                      key={window}
                      disabled={
                        attackInProgress ||
                        currentPhase?.timerPause !== undefined ||
                        activeAirspaceWindow !== window ||
                        extendingAirspace !== null ||
                        changingTurn ||
                        replayingTurnAnnouncement !== null
                      }
                      onClick={() => void requestAirspaceExtension(window)}
                    >
                      {extendingAirspace === window
                        ? `Adding 5 minutes // ${label}…`
                        : confirming
                          ? `ARE YOU SURE? // Add 5 minutes // ${label}`
                          : `Add 5 minutes // ${label}`}
                    </button>
                  );
                })}
              </div>
            </section>
            <section className="gm-turn-control__airspace" aria-label="Wolf attack timing controls">
              <p className="gm-console__status">
                Wolf-attack timing // {wolfWindowStatus === 'planned'
                  ? 'planned // facilitator action required'
                  : `${wolfWindowStatus} // Cycle ${wolfWindowTurn} // revision ${wolfWindowRevision}`}
              </p>
              <p className="gm-console__hint">
                Timing marker only // declaration requires a saved current draft.
                Once declared, legal stages advance automatically after current player choices.
              </p>
              {wolfAttackState?.status === 'resolved' && <p className="gm-console__hint">
                You may choose a later attack window. Its composition must include the surviving
                Fighter Wings from the completed attack; destroyed Wings do not return.
              </p>}
              <p className="gm-console__hint gm-console__balance-guidance">
                Extra-role balance // For each extra role introduced, consider roughly 3 additional
                Wolf damage capacity per attack. The facilitator chooses the adjustment; this
                reminder does not change attacks.
              </p>
              {draftExpansion === 'capybara' && (
                <p className="gm-console__hint gm-console__balance-guidance">
                  Capybara balance // Consider +6 Wolf damage capacity per attack. The facilitator
                  chooses the adjustment; this reminder does not change attacks.
                </p>
              )}
              {wolfWindowDueAvailable && wolfThreatGroupIds.length > 0 && (
                <div className="gm-turn-control__actions" aria-label="Wolf threat source selection">
                  <label className="cic-field">
                    <span>Target fleet group</span>
                    <select
                      aria-label="Target fleet group"
                      value={wolfThreatTargetGroupId}
                      onChange={(event) => setWolfThreatTargetGroupId(event.target.value)}
                    >
                      <option value="">Select a fleet group</option>
                      {wolfThreatGroupIds.map((groupId) => (
                        <option key={groupId} value={groupId}>
                          {fleetGroupPartName(groupId, session.shipFleetGroupIds, session.activeVesselIds)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {wolfThreatTargetGroupId && <>
                    <p className="gm-console__hint">
                      Target group pursuit // {session.pursuitGroups?.[wolfThreatTargetGroupId] ?? 'unavailable'}
                    </p>
                    <label className="cic-field">
                      <span>Triggered Wolf site</span>
                      <select
                        aria-label="Triggered Wolf site"
                        value={wolfThreatSourceId}
                        onChange={(event) => setWolfThreatSourceId(event.target.value)}
                        disabled={wolfThreatOptionsLoading || !wolfThreatOptions || wolfThreatOptions.sources.length === 0}
                      >
                        <option value="">{wolfThreatOptionsLoading ? 'Loading live sources…' : 'Select a triggered site'}</option>
                        {wolfThreatOptions?.sources.map((source) => (
                          <option key={source.sourceId} value={source.sourceId}>
                            {source.siteCode} // Cycle {source.sourceCycle} // {source.coordinate}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="cic-action-button"
                      type="button"
                      disabled={!wolfWindowDueAvailable || wolfWindowMutation !== null || !selectedWolfThreatSource ||
                        !wolfThreatOptions || wolfThreatOptions.cycle !== currentTurn ||
                        wolfThreatOptions.targetGroupId !== wolfThreatTargetGroupId}
                      onClick={() => selectedWolfThreatSource && void changeWolfAttackWindow('due', {
                        targetGroupId: wolfThreatTargetGroupId,
                        threatSiteCode: selectedWolfThreatSource.siteCode,
                        threatSourceId: selectedWolfThreatSource.sourceId,
                      })}
                    >
                      {wolfWindowMutation === 'due' ? 'Marking threat source due…' : 'Mark threat source due'}
                    </button>
                  </>}
                </div>
              )}
              <div className="gm-turn-control__actions">
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={!wolfWindowDueAvailable || wolfWindowMutation !== null}
                  onClick={() => void changeWolfAttackWindow('due')}
                >
                  {wolfWindowMutation === 'due' ? 'Marking timing due…' : wolfAttackState?.status === 'resolved' && (wolfAttackState.attackNumber ?? 1) < 3 ? 'Mark next attack window due' : 'Mark timing due'}
                </button>
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={!wolfWindowResolveAvailable || wolfWindowMutation !== null}
                  onClick={() => void changeWolfAttackWindow('resolved')}
                >
                  {wolfWindowMutation === 'resolved' ? 'Resolving timing…' : 'Resolve timing'}
                </button>
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={!wolfWindowDeferAvailable || wolfWindowMutation !== null}
                  onClick={() => void changeWolfAttackWindow('deferred')}
                >
                  {wolfWindowMutation === 'deferred' ? 'Deferring to Cycle 2…' : 'Defer to Cycle 2'}
                </button>
              </div>
            </section>
            <GmWolfAmnestyPanel />
            <section className="gm-wolf-preparation" aria-label="Private Wolf attack preparation">
              <p className="gm-console__status">
                Private attack draft // {wolfAttackPreparation
                  ? `Cycle ${wolfAttackPreparation.turn} // revision ${wolfAttackPreparation.revision}`
                  : 'no revision saved'}
              </p>
              <p className="gm-console__hint">
                GM-only staging // players receive no cards, targets, modifiers, or notes. Declaration,
                dice, damage, and casualties remain separate server actions.
              </p>
              <p className="gm-console__hint">
                Source-owned targeting choices remain with the Wolf Commander, Executive Officer and Gorgoneion Captain.
                The server advances legal stages after committed player choices.
              </p>
              {wolfAttackState?.currentStep === 'targeting' && (
                <p className="gm-console__hint">
                  Targeting awaits the current entitled player choices. Automatic progress retains
                  committed redirects and the existing shared airspace deadline.
                </p>
              )}
              <fieldset className="gm-wolf-preparation__fieldset">
                <legend>Eligible Wolf cards // Cycle {currentTurn}</legend>
                <div className="gm-wolf-preparation__cards">
                  {WOLF_PREPARATION_CARD_TYPES.map(({ id, label }) => (
                    <label className="gm-wolf-preparation__field" key={id}>
                      <span>{label}</span>
                      <input
                        type="number"
                        min="0"
                        max="24"
                        inputMode="numeric"
                        value={wolfPreparationCounts[id] ?? ''}
                        onChange={(event) => setWolfPreparationCounts((current) => ({
                          ...current,
                          [id]: event.target.value,
                        }))}
                        aria-label={`${label} count`}
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
              <p className="gm-console__hint">
                Targeting is rolled by the server; no target transcription is required.
              </p>
              <fieldset className="gm-wolf-preparation__fieldset">
                <legend>Configured preparation markers</legend>
                <div className="gm-wolf-preparation__modifiers">
                  {WOLF_PREPARATION_MODIFIERS.map(({ id, label }) => (
                    <label className="gm-wolf-preparation__check" key={id}>
                      <input
                        type="checkbox"
                        checked={wolfPreparationModifiers[id] === true}
                        onChange={(event) => setWolfPreparationModifiers((current) => ({
                          ...current,
                          [id]: event.target.checked,
                        }))}
                      />
                      <span>{breakAfterSlash(label)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
                <span>Private facilitator notes</span>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={wolfPreparationNotes}
                  onChange={(event) => setWolfPreparationNotes(event.target.value)}
                  aria-label="Private Wolf attack facilitator notes"
                />
              </label>
              <div className="gm-turn-control__actions">
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={wolfPreparationMutation || !local || currentTurn < 1 || wolfPreparationShipIds.length === 0}
                  onClick={() => void saveWolfAttackPreparation()}
                >
                  {wolfPreparationMutation ? 'Saving private draft…' : 'Save private attack draft'}
                </button>
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={!wolfDeclarationAvailable || wolfDeclarationMutation}
                  onClick={() => void declareCurrentWolfAttack()}
                >
                  {wolfDeclarationMutation ? 'Declaring Wolf attack…' : 'Declare Wolf attack'}
                </button>
              </div>
              {wolfAttackState?.status === 'declared' && wolfAttackState.resolutionBlocker &&
                wolfAttackState.resolutionBlocker.revision === wolfAttackState.revision && (
                <section className="gm-event-alert gm-event-alert--critical" aria-label="Wolf attack hold">
                  <p>Attack held // {wolfAttackState.resolutionBlocker.step ?? wolfAttackState.currentStep}</p>
                  <p>{wolfAttackState.resolutionBlocker.message}</p>
                  {wolfAttackState.resolutionBlocker.remedy && <p>{wolfAttackState.resolutionBlocker.remedy}</p>}
                  <div className="gm-turn-control__actions">
                    <button className="cic-action-button" type="button"
                      disabled={wolfRecheckMutation || !local || connection !== 'live'}
                      onClick={() => void recheckWolfAttackHold(wolfAttackState.revision)}>
                      {wolfRecheckMutation ? 'Re-checking attack…' : 'Re-check attack'}
                    </button>
                  </div>
                  {wolfRecheckMessage && <p role="status">{wolfRecheckMessage}</p>}
                  {wolfAttackState.resolutionBlocker.cause === 'boarding-stored-record' &&
                    wolfAttackState.resolutionBlocker.settlementTargets && <WolfBoardingSettlementForm
                    key={wolfAttackState.resolutionBlocker.revision}
                    targets={wolfAttackState.resolutionBlocker.settlementTargets}
                    disabled={wolfSettlementMutation || !local || connection !== 'live'}
                    pending={wolfSettlementMutation}
                    onSettle={(reason, results) => settleWolfBoarding(wolfAttackState.revision, reason, results)} />}
                  {wolfSettlementMessage && <p role="status">{wolfSettlementMessage}</p>}
                </section>
              )}
              {wolfAttackState?.boardingSettlement && wolfAttackState.boardingSettlement.attackId === wolfAttackState.attackId && (
                // #596 round 2 (review S2): the stored table settlement, each holder's Security Teams before and after.
                <section className="gm-event-alert gm-wolf-boarding-settled" aria-label="Boarding settled at the table">
                  <p>Boarding settled at the table // Cycle {wolfAttackState.boardingSettlement.turn}
                    {wolfAttackState.boardingSettlement.replacedHeldDraw ? ' // replaced the held dice draw' : ''}</p>
                  <p>{`Reason // ${wolfAttackState.boardingSettlement.reason}`}</p>
                  {wolfAttackState.boardingSettlement.targets.map((target) => <div key={target.targetShipId}>
                    <p>{`${vesselName(target.targetShipId)} // ${target.boardingParties} boarding parties // ${
                      target.survivingBoardingParties} survived // ${target.damage} damage${
                      target.militiaLeaderKilled ? ' // the Rosal Militia Leader died on the front line' : ''}`}</p>
                    <ul>
                      {target.holders.map((holder) => {
                        const name = holder.kind === 'ship' ? vesselName(holder.id)
                          : SHUTTLECRAFT.find((craft) => craft.id === holder.id)?.shortName ?? vesselName(holder.id);
                        return <li key={holder.id}>{`${name} Security Teams // ${holder.before === null
                          ? `${holder.after} after // not bounded: its record could not be read`
                          : `${holder.before} to ${holder.after} // ${holder.before === holder.after ? 'none'
                            : holder.before - holder.after} lost${holder.bounded ? ''
                            // #596 round 3: the stored flag marks a holder whose Militia choice could not be read.
                            : ' // not bounded below: the Militia choice could not be read'}`}`}</li>;
                      })}
                    </ul>
                  </div>)}
                  <DecisionAttribution
                    source="Facilitator table settlement"
                    actorUid={wolfAttackState.boardingSettlement.actorUid}
                    actorName={facilitatorName(wolfAttackState.boardingSettlement.actorUid)}
                    recordedAt={wolfAttackState.boardingSettlement.settledAt}
                  />
                </section>
              )}
              {wolfAttackState?.status === 'declared' &&
                wolfAttackState.decisionSummary?.range?.range === wolfAttackState.currentStep &&
                wolfAttackState.decisionSummary.range.reason === 'lock-holder-not-operator' && (
                <section className="gm-event-alert gm-event-alert--critical" aria-label="Range release">
                  <p>Range held // {wolfAttackState.decisionSummary.range.range.replace('-range', ' range')}</p>
                  <p>Nobody holds the AEGIS Battle Sheet in this attack now, so nobody can assign these locked dice yet.</p>
                  {session?.shipDamage?.aegis?.destroyed === true
                    ? <p>AEGIS is destroyed, so nobody can take the Battle Sheet aboard it to assign these locked dice.
                      Release range resolves them with no targets, and the attack continues.</p>
                    : <p>If an Executive Officer, or with none seated the Admiral, takes it aboard AEGIS, they can still
                      assign them. Release range resolves the locked dice with no targets, and the attack continues.</p>}
                  <div className="gm-turn-control__actions">
                    <button className="cic-action-button" type="button"
                      disabled={wolfRangeReleaseMutation || !local || connection !== 'live'}
                      onClick={() => {
                        const range = wolfAttackState.decisionSummary?.range?.range;
                        if (range) void releaseWolfRange(range, wolfAttackState.turn, wolfAttackState.revision);
                      }}>
                      {wolfRangeReleaseMutation ? 'Releasing range…' : 'Release range'}
                    </button>
                  </div>
                  {wolfRangeReleaseMessage && <p role="status">{wolfRangeReleaseMessage}</p>}
                </section>
              )}
              {wolfAttackState?.status === 'declared' &&
                wolfAttackState.decisionSummary?.range?.range === wolfAttackState.currentStep &&
                wolfAttackState.decisionSummary.range.reason === 'lock-holder-away' && (() => {
                const summary = wolfAttackState.decisionSummary;
                const operator = summary.battleSheetOperator === 'admiral' ? 'Admiral' : 'Executive Officer';
                const holders = summary.range?.actors ?? [];
                const names = holders.map((holder) => {
                  const displayName = allPlayers.find((player) => player.uid === holder.uid)?.displayName;
                  return displayName ? normalizeDisplayName(displayName) : 'Assigned player';
                });
                const offline = holders.length > 0 && holders.every((holder) => !holder.connected);
                return <section className="gm-event-alert gm-event-alert--critical"
                  aria-label="Range held for an absent operator">
                  <p>Range held // {summary.range?.range.replace('-range', ' range')}</p>
                  <p>{names.length > 0 ? `${names.join(' and ')}, the ${operator},` : `The seated ${operator}`} holds
                    these locked dice and is {offline ? 'offline' : 'away from the Battle Sheet'}.</p>
                  <p>Release range stays closed while they hold the seat, because the choice of targets is still
                    theirs. When they return to the Battle Sheet, they assign the dice.</p>
                  {/* #596 (596-A3): once the presence sweep opens an offline holder's seat, the release opens. */}
                  {offline && <p>If they stay offline, the server releases their seat within about a minute, and
                    Release range then opens here.</p>}
                  {/* Batch C risk review 4, R4-N1: an Admiral seated aboard AEGIS takes the Battle Sheet (#628). */}
                  <p>If they have left the game, record them removed in Facilitator replacement roles, then assign
                    them a replacement role. {summary.battleSheetOperator === 'admiral'
                    ? 'That frees the seat and opens Release range here.'
                    : 'That frees the seat: an Admiral seated aboard AEGIS then takes the Battle Sheet and assigns ' +
                      'these dice; with none, Release range opens here.'}</p>
                  <p>Kick works only on a connected player.</p>
                </section>;
              })()}
              {/* #596 (0.6.1, 0.6.2): what holds the current range, from the range hold itself, so it shows beside
                  an operator reason too (the 0.6.1 review's R2-N2, probe O1). */}
              {wolfAttackState?.status === 'declared' && (() => {
                const summaryRange = wolfAttackState.decisionSummary?.range;
                const hold = wolfAttackState.rangeHold?.range === wolfAttackState.currentStep ? wolfAttackState.rangeHold
                  : summaryRange?.range === wolfAttackState.currentStep && summaryRange.reason === 'support-record-unreadable'
                    ? { range: summaryRange.range, reason: 'support-record-unreadable' as const } : undefined;
                if (!hold) return null;
                const heading = <p>Range held // {hold.range.replace('-range', ' range')}</p>;
                const noControl = <p>No facilitator control in the app corrects this record.</p>;
                if (hold.reason === 'support-record-unreadable') {
                  return <section className="gm-event-alert gm-event-alert--critical" aria-label="Range held on a support record">
                    {heading}
                    <p>A support choice recorded for this range cannot be read, so the server cannot resolve the range
                      and the attack stays here.</p>
                    {noControl}
                  </section>;
                }
                if (hold.reason === 'aegis-maintenance-unreadable') {
                  return <section className="gm-event-alert gm-event-alert--critical"
                    aria-label="Range held on the AEGIS maintenance record">
                    {heading}
                    <p>The AEGIS maintenance record cannot be read, or is dated after the current cycle, so the server
                      cannot tell which AEGIS weapons are charged and the attack stays here.</p>
                    {noControl}
                  </section>;
                }
                // 0.6.3 (#596 item 4): an AEGIS damage or upgrade record the range reads.
                if (hold.reason === 'aegis-damage-unreadable' || hold.reason === 'aegis-upgrades-unreadable') {
                  const damage = hold.reason === 'aegis-damage-unreadable';
                  return <section className="gm-event-alert gm-event-alert--critical"
                    aria-label={damage ? 'Range held on the AEGIS damage record' : 'Range held on the AEGIS upgrade record'}>
                    {heading}
                    <p>{damage ? 'The AEGIS damage record cannot be read, so the server cannot tell which AEGIS ' +
                      'systems work and the attack stays here.' : 'The AEGIS upgrade record cannot be read, so the ' +
                      'server cannot tell which AEGIS weapons are fitted and the attack stays here.'}</p>
                    {noControl}
                  </section>;
                }
                // 0.6.3 (#596 item 4): a launched source's launch choice, its custody, or a support choice.
                if (hold.reason === 'support-launch-unrecorded' || hold.reason === 'support-custody-missing' ||
                    hold.reason === 'support-choice-mismatch') {
                  const sourceNames: Readonly<Record<typeof hold.sourceId, string>> = {
                    'fighter-wing-alpha': 'Alpha Fighter Wing', maliades: 'Maliades',
                    'fighter-wing-bravo': 'Bravo Fighter Wing', highwall: 'Highwall',
                    'pdf-escort-fighter-wing': 'P.D.F. Escort Fighter Wing', boa: 'Boa',
                    'gorgoneion-missile-array': 'Gorgoneion Missile Array',
                  };
                  const source = sourceNames[hold.sourceId];
                  const [label, cause] = hold.reason === 'support-launch-unrecorded'
                    ? ['Range held on a launch choice', `The ${source} is launched, but its launch choice for this ` +
                      'attack is missing or does not match this attack and cycle']
                    : hold.reason === 'support-custody-missing'
                      ? ['Range held on craft custody', `The ${source} is launched, but no player has custody of it ` +
                        'on record']
                      // Lane risk review N6: a choice stops matching when its holder or dock changed, when the
                      // craft can no longer act as chosen, or (the Boa) when the Wolf ship it targeted is gone.
                      : ['Range held on a support choice', `The ${source} choice recorded for this range no longer ` +
                        'matches its craft: who holds it or where it is docked changed, or ' +
                        (hold.sourceId === 'boa' ? 'the Wolf ship it targeted is no longer a contact'
                          : 'it can no longer fire as chosen')];
                  return <section className="gm-event-alert gm-event-alert--critical" aria-label={label}>
                    {heading}
                    <p>{cause}, so the server cannot resolve the range and the attack stays here.</p>
                    {noControl}
                  </section>;
                }
                if (hold.reason === 'support-state-unreadable') {
                  const source = { maliades: 'Maliades', 'pdf-escort-fighter-wing': 'P.D.F. Escort Fighter Wing',
                    'aegis-fighter-wings': 'AEGIS fighter wing' }[hold.sourceId];
                  return <section className="gm-event-alert gm-event-alert--critical" aria-label="Range held on a support state">
                    {heading}
                    <p>The {source} state for this attack cannot be read, so the server cannot resolve the range and
                      the attack stays here.</p>
                    {noControl}
                  </section>;
                }
                const names = hold.holders.map((holder) => {
                  const displayName = allPlayers.find((player) => player.uid === holder.uid)?.displayName;
                  return displayName ? normalizeDisplayName(displayName) : 'Assigned player';
                });
                const presence = hold.holders.map((holder, index) => <p key={holder.uid}>
                  {names[index]} // {holder.connected ? 'Connected at last server update' : 'Reconnect pending'}
                </p>);
                const listed = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
                // 0.6.3 (release security review N1): the repair is the player's Repair escape record control.
                if (hold.reason === 'escape-record-unreadable') {
                  return <section className="gm-event-alert gm-event-alert--critical"
                    aria-label="Range held on an escape record">
                    {heading}
                    <p>{names.length === 1 ? `${listed}'s escape record cannot be read` : `The escape records of ${listed} ` +
                      'cannot be read'}, so the server cannot tell which roles they hold and the attack stays here.</p>
                    {presence}
                    <p>Choose {names.length === 1 ? 'them' : 'each'} as the Player record in Facilitator replacement
                      roles and use Repair escape record. The range then resolves.</p>
                  </section>;
                }
                // 0.6.3 (#596 item 3): the Gorgoneion Captain is itself a replacement role, which a player already
                // holding one cannot be given, so Leave session or Kick settles it, not a replacement role.
                if (hold.roleId === 'gorgoneion-captain') {
                  return <section className="gm-event-alert gm-event-alert--critical"
                    aria-label="Range held on a shared support role">
                    {heading}
                    <p>{listed} each hold the Gorgoneion Captain role, so the server cannot tell whose support choice
                      it is and the attack stays here.</p>
                    {presence}
                    <p>The Gorgoneion Captain is itself a replacement role, so Facilitator replacement roles cannot
                      settle this. A connected Captain who should not hold it can use Leave session, which ends the
                      role, or Kick removes them. A Captain whose reconnect is pending keeps the role until they
                      return, and the range waits for that.</p>
                  </section>;
                }
                return <section className="gm-event-alert gm-event-alert--critical"
                  aria-label="Range held on a shared support role">
                  {heading}
                  <p>{listed} each hold
                    the {castingRoleLabel(hold.roleId)} role, so the server cannot tell whose support choice it is and
                    the attack stays here.</p>
                  {presence}
                  {/* 0.6.3 (596-A14): Facilitator replacement roles ends the claim of a holder whose reconnect is
                      pending even when their station pointer is stale, so the facilitator re-roles the offline holders
                      first; re-roling the connected holder first would leave the range waiting for an offline one. */}
                  {hold.holders.some((holder) => !holder.connected) ? <>
                    <p>Facilitator replacement roles ends the claim of a holder whose reconnect is pending, even when
                      their station record is out of date. Record all but one holder removed there, starting with those
                      whose reconnect is pending, then assign each a replacement role. The range then reads one
                      holder.</p>
                    {hold.holders.some((holder) => holder.connected) && <p>Do not give the connected holder a
                      replacement role first: the range would still wait for a holder whose reconnect is pending.</p>}
                  </> : <p>Record all but one of them removed in Facilitator replacement roles, then assign each a
                    replacement role. The range then reads one holder.</p>}
                </section>;
              })()}
              {/* #596 (596-A1, 596-A2): a range waits for an offline operator while the server holds their seat:
                  to choose the AEGIS weapons, or (range-wait review N3) with none to fire, to assign the hits of
                  support that has no fixed target. A 0.5.97 server names that wait 'support-targets-pending'
                  (review S3); older Functions call it general automatic progress. Either way the section needs
                  support whose hits the operator assigns, so a stale note on an automatic range shows none (N5). */}
              {wolfAttackState?.status === 'declared' &&
                wolfAttackState.decisionSummary?.range?.range === wolfAttackState.currentStep &&
                wolfAttackState.decisionSummary.range.status === 'pending' &&
                (((wolfAttackState.decisionSummary.range.actionCount ?? 0) > 0 &&
                  wolfAttackState.decisionSummary.range.reason === undefined) ||
                  (wolfAttackState.decisionSummary.range.actionCount === 0 &&
                    (wolfAttackState.decisionSummary.range.reason === 'support-targets-pending' ||
                      wolfAttackState.decisionSummary.range.reason === 'automatic-progress-pending') &&
                    (wolfAttackState.rangeSupportAssignments?.length ?? 0) > 0)) &&
                wolfAttackState.decisionSummary.range.actors.length > 0 &&
                wolfAttackState.decisionSummary.range.actors.every((actor) => !actor.connected) && (() => {
                const summary = wolfAttackState.decisionSummary;
                const operator = summary.battleSheetOperator === 'admiral' ? 'Admiral' : 'Executive Officer';
                const names = (summary.range?.actors ?? []).map((holder) => {
                  const displayName = allPlayers.find((player) => player.uid === holder.uid)?.displayName;
                  return displayName ? normalizeDisplayName(displayName) : 'Assigned player';
                });
                const support = (summary.range?.actionCount ?? 0) > 0 ? [] : (wolfAttackState.rangeSupportAssignments ?? [])
                  .map((sourceId) => `the ${rangeWeaponLabel(sourceId)}`);
                return <section className="gm-event-alert" aria-label="Range waiting for an offline operator">
                  <p>Range waiting // {summary.range?.range.replace('-range', ' range')}</p>
                  <p>{names.join(' and ')}, the {operator}, holds the AEGIS Battle Sheet and is offline.</p>
                  {support.length === 0 ? <>
                    <p>The range waits while the server still holds their seat, so a short drop never costs the fleet
                      its AEGIS weapons.</p>
                    {/* 596-A2: no remedy here; the server refuses a replacement once it released the seat. The
                        lease sweep keeps the operator's role, so #628's fail-closed rule keeps them as the operator,
                        even with an Admiral at the AEGIS console (0.6.1 risk review B1). */}
                    <p>If they do not reconnect, the server releases their seat within about a minute and the range goes
                      on without the AEGIS weapons. The fleet, and the operator when they return, read why.</p>
                  </> : <>
                    <p>{`No AEGIS weapon fires at this range. The range waits for them to assign the hits of ${
                      support.length === 1 ? support[0] : `${support.slice(0, -1).join(', ')} and ${support.at(-1)}`}.`}</p>
                    <p>The range waits while the server still holds their seat, so a short drop never takes the choice
                      of targets from them.</p>
                    {/* Once the seat opens, the server assigns the support hits itself, even with an Admiral at the
                        AEGIS console: the lapsed operator keeps their role (0.6.1 risk review N1, probe X3). */}
                    <p>If they do not reconnect, the server releases their seat within about a minute, assigns those
                      hits itself, and the range goes on.</p>
                  </>}
                </section>;
              })()}
              {/* #596 (596-A3): boarding waits for the AEGIS reroll of the operator who holds the seat (R2). */}
              {wolfAttackState?.status === 'declared' && wolfAttackState.currentStep === 'boarding' &&
                wolfAttackState.pendingAegisBoardingReroll && (() => {
                const operatorRole = wolfAttackState.decisionSummary?.battleSheetOperator ?? 'executive-officer';
                const operator = operatorRole === 'admiral' ? 'Admiral' : 'Executive Officer';
                // The server's reroll actor also has no pending re-role and is not fleeing (#596 review N1).
                const holder = allPlayers.find((player) => player.role === 'player' && !player.replacementRoleId &&
                  !player.replacementStatus && !player.escapeState && !player.escapeStateMalformed &&
                  (player.assignedRoleId ?? player.seatId) === operatorRole);
                if (!holder) return null;
                // The server stops waiting once it opened the seat of an operator whose lease lapsed (596-A3).
                const seat = seats.find((candidate) => candidate.id === operatorRole);
                if (seat && !isCurrentActivePlayer(holder, clock) &&
                    !(seat.status === 'claimed' && seat.holderUid === holder.uid)) return null;
                const name = normalizeDisplayName(holder.displayName) || 'Assigned player';
                const dice = wolfAttackState.pendingAegisBoardingReroll.lockedDice;
                const presence = !isCurrentActivePlayer(holder, clock) ? 'offline'
                  : holder.activeConsoleRoleId === operatorRole ? 'choosing at the Battle Sheet' : 'away from the Battle Sheet';
                return <section className="gm-event-alert" aria-label="Boarding waiting for the AEGIS reroll">
                  <p>Boarding waiting // AEGIS reroll</p>
                  {/* The Battle Sheet rerolls up to three dice, chosen by the operator (#596 review N2). */}
                  <p>{`${name}, the ${operator}, ${dice === 1 ? 'chooses whether to reroll the 1 locked AEGIS defence die'
                    : dice <= 3 ? `chooses which of the ${dice} locked AEGIS defence dice to reroll`
                    : `chooses up to three of the ${dice} locked AEGIS defence dice to reroll`} and is ${presence}.`}</p>
                  {presence !== 'choosing at the Battle Sheet' && <>
                    <p>Boarding waits while they hold the seat, because the reroll is still theirs. When they return to
                      the Battle Sheet, they choose.</p>
                    {presence === 'offline' && <p>If they stay offline, the server releases their seat within about a
                      minute, records the AEGIS reroll unavailable, and boarding goes on.</p>}
                    <p>If they have left the game, record them removed in Facilitator replacement roles, then assign
                      them a replacement role. {operatorRole === 'admiral'
                      ? 'That frees the seat, the AEGIS reroll is recorded unavailable, and boarding goes on.'
                      : 'That frees the seat: an Admiral seated aboard AEGIS then takes the reroll; with none, the AEGIS ' +
                        'reroll is recorded unavailable and boarding goes on.'}</p>
                  </>}
                </section>;
              })()}
              {/* #596 (596-A3, review S3): the facilitator reads each targeting and boarding choice lost to a lapse. */}
              {wolfAttackState && ([['targeting', 'Targeting'], ['boarding', 'Boarding']] as const).map(([stage, label]) => {
                const lost = (wolfAttackState.memberResults ?? []).flatMap((row) => {
                  if (typeof row !== 'object' || row === null) return [];
                  const { sourceId, range, effect } = row as Record<string, unknown>;
                  return range === stage && typeof sourceId === 'string' && sourceId.startsWith(`${stage}-lapse-`) &&
                    typeof effect === 'string' ? [effect] : [];
                });
                if (lost.length === 0) return null;
                return <section key={stage} className="gm-event-alert gm-event-alert--lapse"
                  aria-label={`${label} choices lost to a lapse`}>
                  <p>{label} // choices lost to a lapse</p>
                  <ul>{lost.map((effect, index) => <li key={index}>{effect}</li>)}</ul>
                </section>;
              })}
              {wolfAttackState?.currentStep === 'targeting' && (
                <WolfAttackRecoveryControl available={wolfStageAdvanceAvailable} busy={wolfStageAdvanceMutation}
                  reason={wolfRecoveryReason} confirmed={wolfRecoveryConfirmed}
                  onReason={reason=>{setWolfRecoveryReason(reason);setWolfRecoveryConfirmed(false);}}
                  onConfirm={setWolfRecoveryConfirmed} onRecover={()=>void closeWolfTargeting()} />
              )}
              <LiveChangeRegion
                as="p"
                className="gm-console__status"
                changeKey={wolfDeclarationAnnouncementKey}
                message={wolfDeclarationAnnouncement}
              />
              {/* #617: the time left sits outside the live announcement, so it is never re-announced as it ticks. */}
              {wolfAttackState?.status === 'declared' && (
                <p className="gm-console__hint">
                  Attack deadline <time dateTime={wolfAttackState.deadlineAt}>{clockTime(wolfAttackState.deadlineAt)}</time>
                  <DeadlineTimeLeft deadlineAt={wolfAttackState.deadlineAt} serverTime={serverInstantFrom(session?.updatedAt)} />
                </p>
              )}
              {/* #596 (596-A1, 596-A2, re-check R-N3): the facilitator reads what the AEGIS weapons did at each
                  committed range: fired (from the range decision), passed or unavailable (the server's result rows). */}
              {wolfAttackState && (() => {
                const notFired = (wolfAttackState.memberResults ?? []).flatMap((row) => {
                  if (typeof row !== 'object' || row === null) return [];
                  const { sourceId, range, effect } = row as Record<string, unknown>;
                  return sourceId === 'aegis-weapons' && typeof range === 'string' && typeof effect === 'string'
                    ? [{ range, effect }] : [];
                });
                const weapons = (['long-range', 'medium-range', 'short-range'] as const).flatMap((range) => {
                  const fired = wolfAttackState.aegisWeaponsFired?.find((entry) => entry.range === range);
                  const title = range === 'long-range' ? 'Long' : range === 'medium-range' ? 'Medium' : 'Short';
                  return [
                    ...(fired ? [{ range, effect: `AEGIS ${title} Range weapons fired; ${fired.hits === 0 ? 'no hits'
                      : fired.hits === 1 ? '1 hit' : `${fired.hits} hits`}` }] : []),
                    ...notFired.filter((entry) => entry.range === range),
                  ];
                });
                if (weapons.length === 0) return null;
                return <section className="gm-event-alert" aria-label="AEGIS weapons at each range">
                  <p>AEGIS weapons // committed</p>
                  <ul className="gm-event-alert__ranges">
                    {weapons.map(({ range, effect }, index) => {
                      const label = range.replace('-range', ' range');
                      return <li key={`${range}-${index}`}>{label.charAt(0).toUpperCase() + label.slice(1)} // {effect}</li>;
                    })}
                  </ul>
                </section>;
              })()}
              {wolfAttackState && <GmWolfDecisionSummary
                {...(wolfAttackState.decisionSummary ? { summary: wolfAttackState.decisionSummary } : {})}
                currentStep={wolfAttackState.currentStep} players={allPlayers}
                available={Boolean(local && isGm && connection === 'live' && sessionSnapshotFreshness === 'server' &&
                  session?.phase === 'active' && wolfAttackState.turn === currentTurn)} />}
              {session?.phase === 'active' && isGm && me?.role === 'gm' && me.sessionId === session.id &&
                wolfAttackState?.currentStep === 'boarding' && wolfAttackState.turn === currentTurn &&
                local?.sessionId === session.id && local.uid === me.uid &&
                sessionSnapshotFreshness === 'server' && connection === 'live' &&
                <WolfBoardingSpecialChoicePanel facilitator />}
              {wolfAttackState && (
                <details className="gm-wolf-preparation__receipt">
                  <summary>Private attack receipt // facilitator only</summary>
                  <p className="gm-console__hint">
                    Current revision {wolfAttackState.revision} // {WOLF_ATTACK_STEP_LABELS[wolfAttackState.currentStep]} // deadline <time dateTime={wolfAttackState.deadlineAt}>{clockTime(wolfAttackState.deadlineAt)}</time>
                    {wolfAttackState.status === 'declared' &&
                      <DeadlineTimeLeft deadlineAt={wolfAttackState.deadlineAt} serverTime={serverInstantFrom(session?.updatedAt)} />}
                  </p>
                  <pre aria-label="Private Wolf attack calculation receipt">
                    {JSON.stringify({
                      attackId: wolfAttackState.attackId,
                      preparation: wolfAttackState.preparation,
                      calculationReceipt: wolfAttackState.calculationReceipt,
                      committedAudienceResults: wolfAttackState.memberResults,
                    }, null, 2)}
                  </pre>
                </details>
              )}
              {wolfAftermathView && <WolfAttackGmAftermathView view={wolfAftermathView} />}
            </section>
          </section>
          <section className="gm-console__module gm-crisis cic-frame" aria-label="Crisis state machine">
            <h2 className="gm-console__section-title">Crisis state machine</h2>
            <p className="gm-console__status">
              {gmCrisisState
                ? `${gmCrisisState.crisisId} // ${gmCrisisState.state} // revision ${gmCrisisState.revision}`
                : 'No crisis drafted'}
            </p>
            <p className="gm-console__hint">
              Facilitator-authored lifecycle only. Draft and debate notes stay facilitator-private;
              member events carry the state title after delivery decisions commit.
            </p>
            <label className="gm-wolf-preparation__field">
              <span>Crisis kind</span>
              <select aria-label="Crisis kind" value={crisisKindDraft}
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed' && gmCrisisState.state !== 'draft') || crisisMutationState !== null}
                onChange={(event) => { if (isCrisisKind(event.target.value)) setCrisisKindDraft(event.target.value); }}>
                {CRISIS_KINDS.map((kind) => <option key={kind} value={kind}>{CRISIS_KIND_LABELS[kind]}</option>)}
              </select>
            </label>
            <p className="gm-console__hint">
              Presidential Election requires the President role. Religious Zealotry requires the Universal Arbour or Wolf Cult configuration.
              Other crisis kinds may be used without the President. Record a private override to adapt an incompatible crisis.
            </p>
            <label className="gm-wolf-preparation__field">
              <span>Crisis delivery pressure // explicit facilitator framing</span>
              <select aria-label="Crisis delivery pressure"
                value={gmCrisisState?.deliveryPressure ?? deliveryPressureDraft}
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed' && gmCrisisState.state !== 'draft') || crisisMutationState !== null}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === '' || CRISIS_DELIVERY_PRESSURES.includes(value as CrisisDeliveryPressure)) {
                    setDeliveryPressureDraft(value as CrisisDeliveryPressure | '');
                  }
                }}>
                <option value="">Choose before delivery</option>
                <option value="decrease">Decrease urgency</option>
                <option value="hold">Hold steady</option>
                <option value="increase">Increase urgency</option>
              </select>
              <small>One-crisis public framing only; this does not alter a fleet-wide pressure meter or apply automatic mechanics.</small>
            </label>
            <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
              <span>Facilitator configuration override (optional, private)</span>
              <textarea rows={2} maxLength={1000} aria-label="Crisis configuration override"
                value={crisisOverrideDraft}
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed' && gmCrisisState.state !== 'draft') || crisisMutationState !== null}
                onChange={(event) => setCrisisOverrideDraft(event.target.value)} />
            </label>
            {crisisKindDraft === 'approaching-vessel' && (
              <p className="gm-console__hint">
                Delivery publishes the scouting report to all session members. In the private notes below, record
                if the vessel is genuine or a trap and why you set its difficulty. Those notes and the
                configuration override are never included in the player report.
              </p>
            )}
            {crisisKindDraft === 'religious-zealotry' && (
              <p className="gm-console__hint">
                Delivery publishes the movement report to all session members. The report does not identify
                any player’s secret loyalty or reveal which loyalty configuration is enabled. Keep private
                context and adjudication notes in the facilitator notes below.
              </p>
            )}
            {crisisKindDraft === 'presidential-election' && (
              <p className="gm-console__hint">
                Delivery introduces the election decision. Voting method, timing and campaign rules still
                need facilitator decisions; this introduction does not open voting or configure a ballot.
              </p>
            )}
            {crisisKindDraft === 'disease-outbreak' && (
              <DiseaseOutbreakFields
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed' && gmCrisisState.state !== 'draft') || crisisMutationState !== null}
                ships={outbreakShips} diseaseShipIds={diseaseShipIds} diseaseWork={diseaseWork} diseaseRisk={diseaseRisk}
                setDiseaseShipIds={setDiseaseShipIds} setDiseaseWork={setDiseaseWork} setDiseaseRisk={setDiseaseRisk}
              />
            )}
            <label className="gm-wolf-preparation__field">
              <span>Crisis identifier</span>
              <input
                type="text"
                maxLength={80}
                value={crisisIdDraft}
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed') || crisisMutationState !== null}
                onChange={(event) => setCrisisIdDraft(event.target.value)}
                aria-label="Crisis identifier"
              />
            </label>
            <label className="gm-wolf-preparation__field">
              <span>Crisis title</span>
              <input
                type="text"
                maxLength={160}
                value={crisisTitleDraft}
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed') || crisisMutationState !== null}
                onChange={(event) => setCrisisTitleDraft(event.target.value)}
                aria-label="Crisis title"
              />
            </label>
            <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
              <span>{crisisKindDraft === 'approaching-vessel' ? 'Vessel reality and difficulty reasoning (private)' : 'Facilitator notes'}</span>
              <textarea
                rows={3}
                maxLength={2000}
                value={crisisDetailsDraft}
                disabled={Boolean(gmCrisisState && gmCrisisState.state !== 'closed') || crisisMutationState !== null}
                onChange={(event) => setCrisisDetailsDraft(event.target.value)}
                aria-label="Crisis facilitator notes"
              />
            </label>
            {nextCrisisStates(gmCrisisState).includes('resolved') && <fieldset className="gm-wolf-preparation__field">
              <legend>Formal outcome // next Team start</legend>
              <label>
                <input type="checkbox" checked={formalResolutionDraft}
                  onChange={(event) => setFormalResolutionDraft(event.target.checked)} />
                Announce a binding outcome at the next Team start
              </label>
              {formalResolutionDraft && <>
                <label htmlFor="crisis-formal-title">Public outcome title</label>
                <input id="crisis-formal-title" type="text" maxLength={120}
                  value={formalResolutionTitleDraft} onChange={(event) => setFormalResolutionTitleDraft(event.target.value)} />
                <label htmlFor="crisis-formal-details">Public outcome details</label>
                <textarea id="crisis-formal-details" rows={3} maxLength={700}
                  value={formalResolutionDetailsDraft} onChange={(event) => setFormalResolutionDetailsDraft(event.target.value)} />
                <small>Only this explicit public decision is announced. Keep secret votes, causes and facilitator notes out.</small>
              </>}
            </fieldset>}
            <div className="gm-turn-control__actions">
              {nextCrisisStates(gmCrisisState).map((state) => (
                <button
                  className="cic-action-button"
                  type="button"
                  key={state}
                  disabled={!local || crisisMutationState !== null}
                  onClick={() => void advanceCrisis(state)}
                >
                  {crisisMutationState === state ? `Committing ${state}…` : `Mark ${state}`}
                </button>
              ))}
            </div>
            {gmCrisisState?.crisisKind === 'approaching-vessel' && gmCrisisState.state !== 'draft' && (
              <ApproachingVesselResponseWorkspaceView
                crisisId={gmCrisisState.crisisId}
                projection={gmApproachingVesselResponse?.crisisId === gmCrisisState.crisisId
                  ? gmApproachingVesselResponse : null}
                canEdit={gmCrisisState.state === 'debated' && Boolean(local && isGm && me?.role === 'gm' &&
                  me.sessionId === session?.id && local.sessionId === session?.id && local.uid === me.uid &&
                  connection === 'live' && sessionSnapshotFreshness === 'server')}
                live={Boolean(local && isGm && me?.role === 'gm' && me.sessionId === session?.id &&
                  local.sessionId === session?.id && local.uid === me.uid &&
                  connection === 'live' && sessionSnapshotFreshness === 'server')}
                onRecord={saveApproachingVesselResponse}
              />
            )}
            {gmCrisisState?.crisisKind === 'approaching-vessel' && gmCrisisState.state !== 'draft' && (
              <section className="gm-crisis__admission" aria-label="Voyage 33-0 admission">
                <h3 className="gm-console__section-title">Voyage 33-0</h3>
                {session?.voyage33Admission ? (
                  <p className="gm-console__hint">
                    Admitted with 40,000 survivors and unrest 0. It must dock with a host whose resources
                    fund maintenance steps 1–4; no host or resource spend has been selected.
                  </p>
                ) : (
                  <>
                    <p className="gm-console__hint">
                      Admit the damaged cruiser after the facilitator accepts this crisis. Admission records
                      40,000 survivors and its printed host-docking and maintenance commitments without
                      choosing a host or spending resources.
                    </p>
                    <button
                      className="cic-action-button"
                      type="button"
                      disabled={!local || voyageAdmissionMutation || gmApproachingVesselResponse?.crisisId !== gmCrisisState.crisisId || gmApproachingVesselResponse?.vesselReality !== 'real'}
                      onClick={() => void admitVoyage33FromCrisis()}
                    >
                      {voyageAdmissionMutation ? 'Admitting Voyage 33-0…' : 'Admit Voyage 33-0'}
                    </button>
                  </>
                )}
              </section>
            )}
            {gmCrisisState?.crisisKind === 'disease-outbreak' &&
              gmCrisisState.state !== 'draft' && gmCrisisState.state !== 'closed' && (
              <section className="gm-crisis__quarantine" aria-label="Disease quarantine docking policy">
                <h3 className="gm-console__section-title">Quarantine docking</h3>
                <p className="gm-console__hint">
                  {session?.quarantineDocking?.status === 'active' &&
                  session.quarantineDocking.crisisId === gmCrisisState.crisisId
                    ? 'Active // each affected ship may accept one inbound shuttle per cycle. Fleet communications remain available.'
                    : 'Inactive // activate the one-shuttle-per-cycle docking limit for the affected ships. Fleet communications remain available.'}
                </p>
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={!local || quarantineMutation}
                  onClick={() => void changeDiseaseQuarantine(
                    session?.quarantineDocking?.status === 'active' &&
                    session.quarantineDocking.crisisId === gmCrisisState.crisisId
                      ? 'release' : 'activate',
                  )}
                >
                  {quarantineMutation ? 'Committing quarantine…'
                    : session?.quarantineDocking?.status === 'active' &&
                      session.quarantineDocking.crisisId === gmCrisisState.crisisId
                      ? 'Release quarantine' : 'Activate quarantine'}
                </button>
              </section>
            )}
            <p className="gm-console__status" role="status" aria-live="polite">
              {crisisMessage ?? (gmCrisisState
                ? `Next allowed state${nextCrisisStates(gmCrisisState).length === 1 ? '' : 's'}: ${nextCrisisStates(gmCrisisState).join(', ')}`
                : 'Start with a facilitator-authored draft.')}
            </p>
            {gmCrisisState?.crisisKind === 'religious-zealotry' && gmCrisisState.state === 'debated' && (
              <section className="gm-zealotry-response" aria-label="Private Religious Zealotry response">
                <h3 className="gm-console__section-title">Private Zealotry response</h3>
                <p className="gm-console__hint">
                  Record the facilitator&apos;s source-approved response for this debated crisis. This stays GM-only;
                  publication and any binding law announcement are separate decisions.
                </p>
                <fieldset className="gm-zealotry-response__choices">
                  <legend>Response ideas (choose any combination)</legend>
                  {ZEALOTRY_RESPONSE_ACTIONS.map((action) => (
                    <label key={action} className="gm-zealotry-response__choice">
                      <input
                        type="checkbox"
                        checked={zealotryActionsDraft.includes(action)}
                        disabled={zealotryMutation}
                        onChange={() => toggleZealotryAction(action)}
                      />
                      <span>{action[0]!.toUpperCase() + action.slice(1)}</span>
                    </label>
                  ))}
                </fieldset>
                <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
                  <span>Custom response (optional)</span>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={zealotryCustomDraft}
                    disabled={zealotryMutation}
                    onChange={(event) => setZealotryCustomDraft(event.target.value)}
                    aria-label="Custom Religious Zealotry response"
                  />
                </label>
                <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
                  <span>Private rationale (optional)</span>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={zealotryRationaleDraft}
                    disabled={zealotryMutation}
                    onChange={(event) => setZealotryRationaleDraft(event.target.value)}
                    aria-label="Private Religious Zealotry rationale"
                  />
                </label>
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={zealotryMutation || (zealotryActionsDraft.length === 0 && !zealotryCustomDraft.trim())}
                  onClick={() => void saveZealotryResponse()}
                >
                  {zealotryMutation ? 'Recording response…' : 'Record private response'}
                </button>
                <p className="gm-console__status" role="status" aria-live="polite">
                  {zealotryMessage ?? (gmZealotryResponse
                    ? `Recorded response // revision ${gmZealotryResponse.revision} // census context ${gmZealotryResponse.loyaltyCensusRevision ?? 'absent'}`
                    : 'No private response recorded for this crisis revision.')}
                </p>
                {gmZealotryResponse && (
                  <DecisionAttribution
                    source="Facilitator source-approved Religious Zealotry response"
                    actorUid={gmZealotryResponse.actorUid}
                    actorName={facilitatorName(gmZealotryResponse.actorUid)}
                    recordedAt={gmZealotryResponse.updatedAt}
                  />
                )}
              </section>
            )}
            {gmCrisisState?.crisisKind === 'civil-unrest' && gmCrisisState.state === 'debated' && (
              <section className="gm-civil-unrest-resolution" aria-label="Private Civil Unrest resolution">
                <h3 className="gm-console__section-title">Private Civil Unrest resolution</h3>
                <p className="gm-console__hint">
                  Record the facilitator&apos;s response on behalf of the President. This is a facilitator record and
                  does not impersonate a player&apos;s authorship. The response, consequence, rationale, and current
                  grievance revision links stay GM-only; no fleet change or public publication occurs here.
                </p>
                <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
                  <span>Facilitator-recorded President response</span>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={civilUnrestPresidentDraft}
                    disabled={civilUnrestMutation}
                    onChange={(event) => setCivilUnrestPresidentDraft(event.target.value)}
                    aria-label="Facilitator-recorded President response"
                  />
                </label>
                <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
                  <span>Facilitator-recorded consequence</span>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={civilUnrestConsequenceDraft}
                    disabled={civilUnrestMutation}
                    onChange={(event) => setCivilUnrestConsequenceDraft(event.target.value)}
                    aria-label="Facilitator-recorded Civil Unrest consequence"
                  />
                </label>
                <label className="gm-wolf-preparation__field gm-wolf-preparation__notes">
                  <span>Private Civil Unrest rationale</span>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={civilUnrestRationaleDraft}
                    disabled={civilUnrestMutation}
                    onChange={(event) => setCivilUnrestRationaleDraft(event.target.value)}
                    aria-label="Private Civil Unrest rationale"
                  />
                </label>
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={civilUnrestMutation || !civilUnrestPresidentDraft.trim() || !civilUnrestConsequenceDraft.trim()}
                  onClick={() => void saveCivilUnrestResolution()}
                >
                  {civilUnrestMutation ? 'Recording resolution…' : 'Record private Civil Unrest resolution'}
                </button>
                {gmCivilUnrestResolution && (
                  <p className="gm-console__hint" aria-label="Current Civil Unrest grievance links">
                    Current grievance links // {gmCivilUnrestResolution.grievanceRevisions.map((entry) =>
                      `${vesselName(entry.shipId)}: ${entry.revision === null ? 'absent' : `revision ${entry.revision}`}`,
                    ).join(' // ')}
                  </p>
                )}
                <p className="gm-console__status" role="status" aria-live="polite">
                  {civilUnrestMessage ?? (gmCivilUnrestResolution
                    ? `Recorded resolution // revision ${gmCivilUnrestResolution.revision} // grievance links retained privately`
                    : 'No private resolution recorded for this crisis revision.')}
                </p>
                {gmCivilUnrestResolution && (
                  <DecisionAttribution
                    source="Facilitator response on behalf of the President"
                    actorUid={gmCivilUnrestResolution.actorUid}
                    actorName={facilitatorName(gmCivilUnrestResolution.actorUid)}
                    recordedAt={gmCivilUnrestResolution.updatedAt}
                  />
                )}
              </section>
            )}
          </section>
          <section className="gm-console__module gm-crisis cic-frame" aria-label="Election procedure and outcome">
            <h2 className="gm-console__section-title">Presidential election</h2>
            <p className="gm-console__hint">
              Configure eligible voters, voting method, population weighting, timing, campaigning, supply use, and tie policy before ballots open.
              The server stores ballots privately and calculates every tally.
            </p>
            <PresidentialElectionWorkspaceView
              projection={session?.presidentialElection ?? null}
              live={Boolean(local && isGm && me?.role === 'gm' && me.sessionId === session?.id &&
                local.sessionId === session?.id && local.uid === me.uid &&
                connection === 'live' && sessionSnapshotFreshness === 'server')}
              currentUserUid={me?.uid ?? null}
              isFacilitator={isGm}
              currentCycle={session?.currentTurn ?? 1}
              ballotSubmitted={session?.currentMemberBallotSubmitted === true}
              facilitatorVoters={electionVoters}
              onConfigurePolicy={(policy, decision) => configurePresidentialElection(policy, undefined, decision)}
              onCastBallot={castPresidentialBallot}
              onResolveElection={resolvePresidentialElection}
            />
          </section>
          <EmergencyTimerPauseControl
            phase={currentPhase}
            connection={connection}
            busy={changingTurn || replayingTurnAnnouncement !== null || sessionSnapshotFreshness!=='server'}
            {...(attackInProgress&&wolfAttackState?{attack:wolfAttackState}:{})}
            authorityKey={`${sessionId}:${local?.id??''}:${me?.uid??''}`}
          />
          <section className="gm-console__module gm-finale cic-frame" aria-label="Finale controls">
            <h2 className="gm-console__section-title">Finale</h2>
            <p className="gm-console__status">
              Debrief mode // {debriefMode.active ? 'Live across every console' : 'Standing by'}
            </p>
            {confirmFinale && !debriefMode.active && (
              <p className="gm-finale__confirm" role="alert">
                ARE YOU SURE? // LOWER THE DEBRIEF BALL AND BEGIN THE CONFETTI STREAM
              </p>
            )}
            <button
              className={`cic-action-button${confirmFinale && !debriefMode.active ? ' cic-action-button--confirm' : ''}`}
              type="button"
              aria-pressed={debriefMode.active}
              disabled={changingDebrief || debriefQueued}
              onClick={requestFinale}
            >
              {changingDebrief
                ? debriefMode.active ? 'Retracting finale…' : 'Enabling finale…'
                : debriefQueued
                  ? 'Finale command queued'
                  : debriefMode.active
                    ? 'Retract finale // Stop confetti'
                    : confirmFinale
                      ? 'ARE YOU SURE? // Enable finale'
                      : 'Finale // Enable debrief mode'}
            </button>
          </section>
          <section className="gm-console__module gm-session-access cic-frame" aria-label="Session access controls">
            <h2 className="gm-console__section-title">Session access</h2>
            <p className="gm-console__status">
              Code of Conduct acknowledgement // stored on this device
            </p>
            <p>
              Reset the local checklist to reopen the full Code of Conduct review instrument.
            </p>
            <button
              className="cic-action-button"
              type="button"
              onClick={resetChecklist}
            >
              Reset code of conduct checklist
            </button>
          </section>
          <Suspense fallback={<p role="status">Opening fleet operations…</p>}>
          <SmallShipOperations />
          {session?.voyage33Admission?.status === 'admitted' && <Voyage33MovementWorkspace />}
          {session?.phase === 'active' && isGm && me?.role === 'gm' && me.sessionId === session.id &&
            local?.sessionId === session.id && local.uid === me.uid &&
            sessionSnapshotFreshness === 'server' && connection === 'live' &&
            <BoardingSecurityTeamWorkspace />}
          <GmStarmapModule session={session} players={allPlayers} />
          <Suspense fallback={(
            <section className="gm-console__module away-mission-start-panel cic-frame" aria-label="New-location mission start">
              <p role="status">Opening mission start controls…</p>
            </section>
          )}>
            <AwayMissionStartPanel
              session={session}
              players={connectedPlayers}
              instanceId={local.id}
              isGm={isGm}
            />
          </Suspense>
          <Suspense fallback={<p role="status">Opening automatic procedure receipts…</p>}>
            <AutomaticProcedureReceiptsPanel sessionId={session?.id} isGm={isGm} players={allPlayers} facilitators={instances}
              shipFleetGroupIds={session?.shipFleetGroupIds} activeVesselIds={session?.activeVesselIds} />
          </Suspense>
          <GmScoutRevealController />
          <SameTableTradeBaselineWorkspace players={allPlayers} />
          </Suspense>
          <section
            className="gm-console__module gm-fleet-resources cic-frame"
            aria-label="Fleet resource controls"
          >
            <h2 className="gm-console__section-title">Fleet resource stores</h2>
            <div className="gm-fleet-resources__access">
              <p className="gm-fleet-resources__status">
                Ship number access // {shipNumberWrite ? 'Write mode' : 'Read only'}
              </p>
              <button
                className="cic-action-button"
                type="button"
                aria-label="Ship numbers write mode"
                aria-pressed={shipNumberWrite}
                onClick={() => setShipNumberWrite((enabled) => !enabled)}
              >
                Write mode // {shipNumberWrite ? 'On' : 'Off'}
              </button>
            </div>
            <div className="gm-fleet-resources__ships">
              {SHIPS.map((ship) => {
                const resources = resourcesForShip(ship.id, session.shipResources);
                const shipCoordinate = session.shipGalacticCoordinates?.[ship.id] ??
                  ORIGIN_GALACTIC_COORDINATE;
                const population = populationForShip(ship.id, session.shipSurvivors);
                const populationTrack = populationTrackForShip(ship.id);
                const populationTarget: CounterTarget = { counter: 'population', shipId: ship.id };
                const populationCounter = population === undefined
                  ? undefined
                  : stagedCounterPreview(populationTarget, population);
                const visiblePopulation = populationCounter?.preview.amount ?? population ?? 0;
                const populationBlocked = Boolean(session.populationAlerts?.[ship.id]) ||
                  Boolean(thresholdHolds[counterKey(populationTarget)]) ||
                  populationCounter?.preview.alertRaised === true ||
                  populationCounter?.staged?.sending === true || populationCounter?.staged?.stale === true;
                const unrestAmount = session.shipUnrest?.[ship.id] ?? 0;
                const unrestTarget: CounterTarget = { counter: 'unrest', shipId: ship.id };
                const unrestCounter = stagedCounterPreview(unrestTarget, unrestAmount);
                const visibleUnrest = unrestCounter.preview.amount;
                const unrestBlocked = Boolean(session.unrestAlerts?.[ship.id]) ||
                  Boolean(thresholdHolds[counterKey(unrestTarget)]) ||
                  unrestCounter.preview.alertRaised || unrestCounter.staged?.sending === true ||
                  unrestCounter.staged?.stale === true;
                if (!resources) return null;
                const destroyed = session.shipDamage?.[ship.id]?.destroyed === true;
                // A ship lost in the Deep Nebula went with its stores; the server refuses a scavenge (#595).
                const lostInNebula = session.shipActionClosures?.[ship.id]?.reason === 'lost-in-nebula';
                const retainedStoreCount = RESOURCE_DEFINITIONS.reduce(
                  (total, resource) => total + (resources[resource.id] ?? 0),
                  0,
                );
                const sourceGroupId = session.shipFleetGroupIds?.[ship.id];
                const eligibleScavengeRecipients = SHIPS.filter((candidate) => {
                  if (candidate.id === ship.id || !sourceGroupId ||
                      session.shipFleetGroupIds?.[candidate.id] !== sourceGroupId ||
                      session.shipDamage?.[candidate.id]?.destroyed === true ||
                      // A ship out of the fleet's play takes no reclaimed stores (#594, #595).
                      session.shipActionClosures?.[candidate.id] !== undefined ||
                      !session.activeVesselIds?.includes(candidate.id)) return false;
                  const candidateResources = resourcesForShip(candidate.id, session.shipResources);
                  return resources.scrap === undefined || resources.scrap === 0 ||
                    candidateResources?.scrap !== undefined;
                });
                const selectedScavengeRecipient = scavengeRecipients[ship.id] ??
                  eligibleScavengeRecipients[0]?.id ?? '';
                return (
                  <section
                    className="gm-fleet-resource-ship"
                    role="group"
                    aria-label={`${ship.name} resource controls`}
                    key={ship.id}
                  >
                    <header className="gm-fleet-resource-ship__header">
                      <img src={ship.flag} alt={`${ship.name} flag`} />
                      <h3>{ship.name}</h3>
                    </header>
                    <div className="gm-fleet-resource-ship__note">
                      <label htmlFor={`${ship.id}-crew-note`}>Public note for the {ship.name} crew (optional)</label>
                      <input
                        id={`${ship.id}-crew-note`}
                        type="text"
                        maxLength={240}
                        value={crewNotes[ship.id] ?? ''}
                        disabled={!shipNumberWrite}
                        aria-describedby={`${ship.id}-crew-note-hint`}
                        onChange={(event) => setCrewNote(ship.id, event.target.value)}
                      />
                      <p id={`${ship.id}-crew-note-hint`}>
                        Sent with this ship&apos;s next counter change; its part reads it this cycle. Keep sabotage hidden.
                      </p>
                      {(() => {
                        // #620 review-2 N1: what this ship's crew reads now, as stored by the server.
                        const crewReads = Object.values(session?.shipCounterRulingNotes?.[ship.id] ?? {})
                          .filter((entry) => entry.cycle === session?.currentTurn);
                        return crewReads.length > 0 && (
                          <div
                            className="gm-fleet-resource-ship__crew-reads"
                            role="note"
                            aria-label={`What the ${ship.name} crew reads`}
                          >
                            <p>Crew reads this cycle:</p>
                            {crewReads.map((entry) => {
                              const target: CounterTarget = entry.counter === 'resource'
                                ? { counter: 'resource', shipId: ship.id, resourceId: entry.resourceId }
                                : { counter: entry.counter, shipId: ship.id };
                              return (
                                <p key={counterKey(target)}>
                                  {counterTargetLabel(target)} {counterRulingChangeText(entry)} — {entry.note}
                                </p>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                    <h4 className="gm-fleet-resource-ship__category">Resource stores</h4>
                    <ul>
                      {RESOURCE_DEFINITIONS.map((resource) => {
                        const amount = resources[resource.id];
                        const target: CounterTarget = {
                          counter: 'resource', shipId: ship.id, resourceId: resource.id,
                        };
                        const counter = stagedCounterPreview(target, amount ?? 0);
                        const visibleAmount = counter.preview.amount;
                        const counterLabel = counterTargetLabel(target);
                        return amount === undefined ? null : (
                          <li
                            key={resource.id}
                            aria-label={counter.staged?.stale
                              ? `${resource.label}: current ${amount.toLocaleString('en-US')}, proposed ${visibleAmount.toLocaleString('en-US')}, stale changes ready to retry`
                              : `${resource.label}: ${visibleAmount}${counter.staged ? ', pending transmission' : ''}`}
                          >
                            <span className="resource-label">
                              <ResourceIcon id={resource.id} label={resource.label} />
                              <span>{resource.label}</span>
                            </span>
                            <div className="ship-counter__controls" aria-busy={counter.staged?.sending === true}>
                              <button
                                type="button"
                                aria-label={`Decrease ${resource.label}`}
                                disabled={!shipNumberWrite || counter.staged?.sending === true || counter.staged?.stale === true || visibleAmount === 0}
                                onClick={() => stageCounterChange(target, amount, -1)}
                              >−</button>
                              <strong>{visibleAmount}</strong>
                              <button
                                type="button"
                                aria-label={`Increase ${resource.label}`}
                                disabled={!shipNumberWrite || counter.staged?.sending === true || counter.staged?.stale === true}
                                onClick={() => stageCounterChange(target, amount, 1)}
                              >+</button>
                            </div>
                            {counter.staged?.stale && (
                              <>
                                <p role="status">
                                  {counter.staged.retryBlock === 'alert'
                                    ? 'Retry is paused // dismiss the current counter alert first.'
                                    : counter.staged.retryBlock === 'refresh'
                                      ? 'Retry is paused // waiting for a newer live counter snapshot.'
                                      : 'Counter changed while these steps were pending // review the current amount, then retry.'}
                                </p>
                                <p>Current amount: {amount.toLocaleString('en-US')}; proposed after steps: {visibleAmount.toLocaleString('en-US')}</p>
                                <button
                                  type="button"
                                  disabled={!shipNumberWrite || counter.staged.sending || counter.staged.retryBlock !== undefined}
                                  aria-label={`Retry ${counterLabel} changes for ${ship.name}`}
                                  onClick={() => flushStagedCounter(counterKey(target))}
                                >Retry staged counter changes</button>
                                <button
                                  type="button"
                                  disabled={counter.staged.sending}
                                  aria-label={`Discard ${counterLabel} changes for ${ship.name}`}
                                  onClick={() => discardStagedCounter(counterKey(target))}
                                >Discard staged counter changes</button>
                              </>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {destroyed && (
                      <div className="gm-fleet-resource-ship__scavenge" aria-label={`${ship.name} destroyed-ship store transfer`}>
                        <h4 className="gm-fleet-resource-ship__category">Destroyed-ship stores</h4>
                        {lostInNebula ? (
                          <p role="status">Lost in the Deep Nebula // Its stores were lost with it.</p>
                        ) : retainedStoreCount === 0 ? (
                          <p role="status">Store ledger reconciled // no retained resources.</p>
                        ) : eligibleScavengeRecipients.length === 0 ? (
                          <p role="status">No living recipient is available in this fleet group.</p>
                        ) : (
                          <>
                            <label>
                              Recipient ship
                              <select
                                aria-label={`${ship.name} store recipient`}
                                value={selectedScavengeRecipient}
                                disabled={scavengeMutation === ship.id}
                                onChange={(event) => setScavengeRecipients((recipients) => ({
                                  ...recipients,
                                  [ship.id]: event.target.value,
                                }))}
                              >
                                {eligibleScavengeRecipients.map((candidate) => (
                                  <option value={candidate.id} key={candidate.id}>{candidate.name}</option>
                                ))}
                              </select>
                            </label>
                            <button
                              className="cic-action-button"
                              type="button"
                              disabled={scavengeMutation === ship.id || !selectedScavengeRecipient}
                              onClick={() => void transferDestroyedStores(
                                ship.id,
                                selectedScavengeRecipient,
                                resources,
                              )}
                            >
                              {scavengeMutation === ship.id
                                ? 'Transferring retained stores…'
                                : 'Transfer all retained stores'}
                            </button>
                          </>
                        )}
                        {scavengeMessage[ship.id] && <p role="status">{scavengeMessage[ship.id]}</p>}
                      </div>
                    )}
                    <h4 className="gm-fleet-resource-ship__category">Census</h4>
                    <ul>
                      {population !== undefined && (
                        <li
                          aria-label={populationCounter?.staged?.stale
                            ? `Survivor Population: current ${population.toLocaleString('en-US')}, proposed ${visiblePopulation.toLocaleString('en-US')}, stale changes ready to retry`
                            : `Survivor Population: ${visiblePopulation}${populationCounter?.staged ? ', pending transmission' : ''}`}
                        >
                          <span className="resource-label">Survivor Population</span>
                          <div className="ship-counter__controls" aria-busy={populationCounter?.staged?.sending === true}>
                            <button type="button" aria-label="Decrease Survivor Population"
                              disabled={!shipNumberWrite || !populationTrack || visiblePopulation === 0 || populationBlocked}
                              onClick={() => stageCounterChange(populationTarget, population, -1)}>−</button>
                            <strong>{visiblePopulation.toLocaleString('en-US')}</strong>
                            <button type="button" aria-label="Increase Survivor Population"
                              disabled={!shipNumberWrite || !populationTrack || visiblePopulation === populationTrack.steps[0] || populationBlocked}
                              onClick={() => stageCounterChange(populationTarget, population, 1)}>+</button>
                          </div>
                          {populationCounter?.staged?.stale && (
                            <>
                              <p role="status">
                                {populationCounter.staged.retryBlock === 'alert'
                                  ? 'Retry is paused // dismiss the current counter alert first.'
                                  : populationCounter.staged.retryBlock === 'refresh'
                                    ? 'Retry is paused // waiting for a newer live counter snapshot.'
                                    : 'Counter changed while these steps were pending // review the current amount, then retry.'}
                              </p>
                              <p>Current amount: {population.toLocaleString('en-US')}; proposed after steps: {visiblePopulation.toLocaleString('en-US')}</p>
                              <button
                                type="button"
                                disabled={!shipNumberWrite || populationCounter.staged.sending || populationCounter.staged.retryBlock !== undefined || hasAuthoritativeCounterAlert(session, populationTarget)}
                                aria-label={`Retry ${counterTargetLabel(populationTarget)} changes for ${ship.name}`}
                                onClick={() => flushStagedCounter(counterKey(populationTarget))}
                              >Retry staged counter changes</button>
                              <button
                                type="button"
                                disabled={populationCounter.staged.sending}
                                aria-label={`Discard ${counterTargetLabel(populationTarget)} changes for ${ship.name}`}
                                onClick={() => discardStagedCounter(counterKey(populationTarget))}
                              >Discard staged counter changes</button>
                            </>
                          )}
                        </li>
                      )}
                      <li aria-label={unrestCounter.staged?.stale
                        ? `Civil Unrest: current ${unrestAmount}, proposed ${visibleUnrest}, stale changes ready to retry`
                        : `Civil Unrest: ${visibleUnrest}${unrestCounter.staged ? ', pending transmission' : ''}`}>
                        <span className="resource-label">
                          <ResourceIcon id="unrest" label="Civil Unrest" />
                          <span>Civil Unrest</span>
                        </span>
                        <div className="ship-counter__controls" aria-busy={unrestCounter.staged?.sending === true}>
                          <button
                            type="button"
                            aria-label="Decrease Civil Unrest"
                            disabled={!shipNumberWrite || visibleUnrest === 0 || unrestBlocked}
                            onClick={() => stageCounterChange(unrestTarget, unrestAmount, -1)}
                          >−</button>
                          <strong>{visibleUnrest}</strong>
                          <button
                            type="button"
                            aria-label="Increase Civil Unrest"
                            disabled={!shipNumberWrite || visibleUnrest === 10 || unrestBlocked}
                            onClick={() => stageCounterChange(unrestTarget, unrestAmount, 1)}
                          >+</button>
                        </div>
                        {unrestCounter.staged?.stale && (
                          <>
                            <p role="status">
                              {unrestCounter.staged.retryBlock === 'alert'
                                ? 'Retry is paused // dismiss the current counter alert first.'
                                : unrestCounter.staged.retryBlock === 'refresh'
                                  ? 'Retry is paused // waiting for a newer live counter snapshot.'
                                  : 'Counter changed while these steps were pending // review the current amount, then retry.'}
                            </p>
                            <p>Current amount: {unrestAmount}; proposed after steps: {visibleUnrest}</p>
                            <button
                              type="button"
                              disabled={!shipNumberWrite || unrestCounter.staged.sending || unrestCounter.staged.retryBlock !== undefined || hasAuthoritativeCounterAlert(session, unrestTarget)}
                              aria-label={`Retry ${counterTargetLabel(unrestTarget)} changes for ${ship.name}`}
                              onClick={() => flushStagedCounter(counterKey(unrestTarget))}
                            >Retry staged counter changes</button>
                            <button
                              type="button"
                              disabled={unrestCounter.staged.sending}
                              aria-label={`Discard ${counterTargetLabel(unrestTarget)} changes for ${ship.name}`}
                              onClick={() => discardStagedCounter(counterKey(unrestTarget))}
                            >Discard staged counter changes</button>
                          </>
                        )}
                      </li>
                    </ul>
                    <GmMutinyRecovery
                      shipId={ship.id}
                      shipName={ship.name}
                      unrest={unrestAmount}
                      mutiny={session.shipMutinies?.[ship.id]}
                      expectedRevision={session.vesselActionRevisions?.[ship.id] ?? 0}
                      writable={shipNumberWrite && isGm && connection === 'live'}
                      candidates={connectedPlayers.filter(player =>
                        player.role === 'player' &&
                        typeof player.assignedRoleId === 'string' &&
                        player.assignedRoleId === player.seatId &&
                        player.assignedRoleId !== (ship.id === 'aegis' ? 'admiral' : `${ship.id}-captain`) &&
                        player.replacementRoleId == null && !player.escapeState &&
                        CONSOLE_ROLES.some(role => role.id === player.assignedRoleId && role.shipId === ship.id),
                      ).map(player => ({
                        uid: player.uid, displayName: player.displayName,
                        roleId: player.assignedRoleId!,
                      }))}
                    />
                    {ship.id === 'aegis' && (
                      <>
                        <h4 className="gm-fleet-resource-ship__category">Fighter wings</h4>
                        <p className="gm-role-setup__note">GM correction only // live strength is separate from bay charge, damage, and upgrade state.</p>
                        <ul>
                          {FIGHTER_WING_IDS.map((wingId) => {
                            const currentWing = session.fighterWingCounts?.[wingId];
                            const capacity = session.shipUpgrades?.aegis?.includes('construction-bay') ? 6 : 4;
                            const draft = fighterWingDrafts[wingId] ?? (currentWing ? String(currentWing.count) : '');
                            const parsedDraft = Number(draft);
                            const validDraft = Number.isSafeInteger(parsedDraft) && parsedDraft >= 0 && parsedDraft <= capacity;
                            return (
                              <li key={wingId} aria-label={`${wingId} fighter count ${currentWing?.count ?? 'unavailable'}`}>
                                <span className="resource-label">{wingId === 'fighter-wing-alpha' ? 'Alpha' : 'Bravo'} // {currentWing ? `${currentWing.count} / ${capacity}` : `Unavailable / ${capacity}`}</span>
                                <div className="ship-counter__controls">
                                  <input
                                    type="number"
                                    min="0"
                                    max={capacity}
                                    value={draft}
                                    aria-label={`Set ${wingId} fighter count`}
                                    onChange={(event) => {
                                      setFighterWingDrafts((values) => ({ ...values, [wingId]: event.target.value }));
                                      setFighterWingMessages((messages) => {
                                        const next = { ...messages };
                                        delete next[wingId];
                                        return next;
                                      });
                                    }}
                                  />
                                  <button
                                    type="button"
                                    aria-label={`Apply ${wingId} fighter count`}
                                    disabled={!shipNumberWrite || !validDraft || fighterWingMutation !== null}
                                    onClick={() => void changeFighterWingCount(wingId)}
                                  >{fighterWingMutation === wingId ? 'Applying…' : 'Apply'}</button>
                                </div>
                                {fighterWingMessages[wingId] && (
                                  <p className="gm-player-roster__note" role="status" aria-live="polite">
                                    {fighterWingMessages[wingId]}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                    <PursuitTracker
                      currentTurn={currentTurn}
                      shipId={ship.id}
                      shipName={ship.name}
                      shipCoordinate={shipCoordinate}
                      redAlertActive={session.fleetRedAlert?.active === true}
                      emergencyWindowStatus={session.pursuitEmergencyWindow?.status}
                      pursuitSiteRule={pursuitSiteRuleForShip(ship.id, session)}
                      scope={session.shipFleetGroupIds?.[ship.id]
                        ? fleetGroupPartName(session.shipFleetGroupIds[ship.id]!, session.shipFleetGroupIds,
                          session.activeVesselIds)
                        : 'Whole fleet'}
                      {...(session.shipFleetGroupIds?.[ship.id] &&
                        session.pursuitGroups?.[session.shipFleetGroupIds[ship.id]!] !== undefined
                        ? { pursuitValue: session.pursuitGroups[session.shipFleetGroupIds[ship.id]!] }
                        : {})}
                      {...(session.pursuitDistances?.[ship.id] !== undefined
                        ? { pursuitDistance: session.pursuitDistances[ship.id] }
                        : {})}
                    />
                  </section>
                );
              })}
              {SMALL_SHIPS.flatMap((smallShip) => {
                const id = smallShip.id as SmallShipId;
                const state = session.smallShipStates?.[id];
                const activeMutiny = state && (
                  state.mutiny?.status === 'active' ||
                  (state.unrest >= 8 && state.mutiny?.status !== 'resolved')
                );
                if (!state || !activeMutiny) return [];
                const captainRoleId = SMALL_SHIP_CAPTAIN_ROLE_IDS[id];
                const captainHolders = allPlayers.filter((candidate) =>
                  candidate.role === 'player' && candidate.replacementRoleId === captainRoleId &&
                  candidate.replacementStatus == null);
                const currentCaptain = captainHolders.length === 1 ? captainHolders[0] : undefined;
                const candidates = connectedPlayers.flatMap((candidate) => {
                  const eligibility = replacementEligibilityByUid.get(candidate.uid);
                  return candidate.role === 'player' && candidate.uid !== currentCaptain?.uid &&
                    isCurrentActivePlayer(candidate, clock) &&
                    candidate.replacementRoleId == null && candidate.replacementStatus == null &&
                    !candidate.escapeState && eligibility
                    ? [{
                      uid: candidate.uid,
                      displayName: candidate.displayName,
                      roleId: candidate.assignedRoleId ?? 'awaiting new role',
                      eligibilityRevision: eligibility.revision,
                    }]
                    : [];
                });
                return [<section className="gm-fleet-resource-ship" role="group"
                  aria-label={`${smallShip.name} mutiny controls`} key={`mutiny-${id}`}>
                  <GmMutinyRecovery
                    shipId={id}
                    shipName={smallShip.name}
                    unrest={state.unrest}
                    mutiny={state.mutiny}
                    mode="replacement-transfer"
                    {...(currentCaptain ? { currentCaptain: {
                      uid: currentCaptain.uid,
                      displayName: currentCaptain.displayName,
                      roleId: captainRoleId,
                    } } : {})}
                    expectedRevision={state.cycle.revision}
                    writable={Boolean(currentCaptain) && isGm && connection === 'live'}
                    candidates={candidates}
                  />
                  {!currentCaptain && (
                    <p role="status">Recovery blocked // no single current Captain assignment is available.</p>
                  )}
                </section>];
              })}
              {session.voyage33Maintenance && (
                session.voyage33Maintenance.mutiny?.status === 'active' ||
                (session.voyage33Maintenance.unrest >= 8 &&
                  session.voyage33Maintenance.mutiny?.status !== 'resolved')
              ) && (
                <section className="gm-fleet-resource-ship" role="group"
                  aria-label="Voyage 33-0 mutiny controls">
                  <GmMutinyRecovery
                    shipId="voyage-33-0"
                    shipName="Voyage 33-0"
                    unrest={session.voyage33Maintenance.unrest}
                    mutiny={session.voyage33Maintenance.mutiny}
                    mode="crew-attestation"
                    expectedRevision={session.voyage33Maintenance.cycle.revision}
                    writable={isGm && connection === 'live'}
                    candidates={[]}
                  />
                </section>
              )}
            </div>
          </section>

          <section className="gm-console__module cic-frame" aria-label="Setup">
            <button
              className="gm-controls-lock cic-action-button"
              type="button"
              aria-expanded={setupOpen}
              onClick={() => setSetupOpen((open) => !open)}
            >
              Setup
            </button>
            {setupOpen && (
              <div className="gm-setup" aria-label="Setup controls">
                <GmSetupChecklist
                  chartId={draftChartId}
                  chartLocked={chartLocked}
                  playerCount={draftPlayerCount}
                  connectedPlayerCount={castingPlayers.length}
                  roleAssignmentCount={assignedCastingRoleIds.size}
                  setupReceipt={setupReceipt ? {
                    playerCount: setupReceipt.playerCount,
                    wolfCount: setupReceipt.wolfCount,
                    wolfRule: setupReceipt.wolfRule,
                    privateCardCount: setupReceipt.resultCount,
                  } : null}
                />
                <button
                  className="gm-dradis__availability cic-action-button"
                  type="button"
                  aria-label={`${capybaraEnabled ? 'Disable' : 'Enable'} Capybara`}
                  aria-pressed={capybaraEnabled}
                  ref={capybaraTriggerRef}
                  disabled={endgameEvaluation || changingCapybara || capybaraQueued}
                  onClick={() => setPendingCapybaraEnabled(!capybaraEnabled)}
                >
                  Capybara // {capybaraQueued ? 'Change queued' : capybaraEnabled ? 'In convoy' : 'Offline'}
                </button>
                <button
                  className="gm-dradis__availability cic-action-button"
                  type="button"
                  aria-label={`${dioneEnabled ? 'Disable' : 'Enable'} Dione`}
                  aria-pressed={dioneEnabled}
                  ref={dioneTriggerRef}
                  disabled={endgameEvaluation || changingDione || dioneQueued}
                  onClick={() => setPendingDioneEnabled(!dioneEnabled)}
                >
                  Dione // {dioneQueued ? 'Change queued' : dioneEnabled ? 'In convoy' : 'Offline'}
                </button>
                <button
                  className="gm-dradis__availability cic-action-button"
                  type="button"
                  aria-label={`${universalArbourEnabled ? 'Disable' : 'Enable'} Universal Arbour`}
                  aria-pressed={universalArbourEnabled}
                  disabled={endgameEvaluation || confirmingRoster || rosterQueued}
                  onClick={() => changeUniversalArbour(!universalArbourEnabled)}
                >
                  Universal Arbour // {universalArbourEnabled ? 'Configured' : 'Off'}
                </button>
                <button
                  className="gm-dradis__availability cic-action-button"
                  type="button"
                  aria-label={`${wolfCultEnabled ? 'Disable' : 'Enable'} Wolf Cult`}
                  aria-pressed={wolfCultEnabled}
                  disabled={endgameEvaluation || confirmingRoster || rosterQueued || (draftPlayerCount < 14 && !wolfCultEnabled)}
                  onClick={() => changeWolfCult(!wolfCultEnabled)}
                >
                  Wolf Cult // {wolfCultEnabled ? 'Configured' : 'Off'}
                </button>
                <p className="gm-role-setup__note" role="status" aria-label="Optional loyalty configuration">
                  Optional loyalty // {universalArbourEnabled ? 'Universal Arbour leader' : wolfCultEnabled ? 'Wolf Cult replaces the second Wolf Agent' : 'none'}.
                  {draftPlayerCount < 14
                    ? ' Wolf Cult requires the printed two-Wolf player count.'
                    : ' Confirm setup locks this public choice; individual loyalty cards remain private.'}
                </p>
                <button
                  className="gm-dradis__availability cic-action-button"
                  type="button"
                  aria-label={`${pressEnabled ? 'Disable' : 'Enable'} Press`}
                  aria-pressed={pressEnabled}
                  ref={pressTriggerRef}
                  disabled={endgameEvaluation || changingPress || pressQueued}
                  onClick={openPressDialog}
                >
                  Press // {pressQueued ? 'Change queued' : pressEnabled ? 'Available' : 'Offline'}
                </button>
                <p
                  className="gm-role-setup__note"
                  role="status"
                  aria-live="polite"
                  aria-label="Press availability status"
                  aria-busy={pressMutationState === 'pending' && changingPress}
                  data-state={pressMutationState}
                >
                  {endgameEvaluation
                    ? 'Endgame evaluation // Press availability controls are frozen.'
                    : pressMutationMessage ?? (pressMutationState === 'pending'
                      ? 'Press availability pending // awaiting server confirmation.'
                      : `Press availability // ${pressEnabled ? 'enabled' : 'disabled'} // revision ${session?.pressAvailabilityRevision ?? 0}`)}
                </p>
                <p className="gm-role-setup__note" role="status" aria-label="Press GM projection">
                  {pressProjectionMessage}
                </p>
                <fieldset className="gm-role-setup gm-chart-setup">
                  <legend>Star chart</legend>
                  <label className="gm-role-preset">
                    <span>Star chart</span>
                    <select aria-label="Star chart" value={draftChartId}
                      disabled={endgameEvaluation || chartLocked || confirmingRoster || rosterQueued}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === 'A' || value === 'B' || value === 'C') setDraftChartId(value);
                      }}>
                      <option value="A">Chart A</option>
                      <option value="B">Chart B</option>
                      <option value="C">Chart C</option>
                    </select>
                  </label>
                  <p className="gm-role-setup__note" role="status" aria-label="Star chart lock status">
                    {`Current chart ${serverChartId} // ${chartLocked ? 'Locked' : 'Not locked'}`}
                    {!chartLocked && draftChartId !== serverChartId ? ` // Chart ${draftChartId} staged` : ''}
                  </p>
                  <p className="gm-role-setup__note">
                    Confirm the staged setup and lock this chart. Other roster choices remain editable until start.
                  </p>
                  <button className="cic-action-button" type="button"
                    disabled={endgameEvaluation || chartLocked || !rosterConfigurationValid || confirmingRoster || rosterQueued}
                    onClick={() => void confirmRoster(true)}>
                    Lock star chart
                  </button>
                </fieldset>
                <fieldset className="gm-role-setup">
                  <legend>Active roles</legend>
                  <label className="gm-role-preset">
                    <span>Recommended player count</span>
                    <select
                      aria-label="Recommended player count"
                      value={draftRecommendedPlayerCount?.toString() ?? 'custom'}
                      disabled={endgameEvaluation || confirmingRoster || rosterQueued}
                      onChange={(event) => chooseRecommendedRoster(Number(event.target.value))}
                    >
                      <option value="custom" disabled>Custom roster</option>
                      {Array.from(
                        { length: MAX_PLAYER_PRESET - MIN_PLAYER_PRESET + 1 },
                        (_, offset) => MIN_PLAYER_PRESET + offset,
                      ).map((playerCount) => (
                        <option value={playerCount} key={playerCount}>{playerCount} players</option>
                      ))}
                    </select>
                    <output>{draftRoleIds.length} roles staged</output>
                  </label>
                  <p className="gm-role-template-status" aria-live="polite">
                    {draftRecommendedPlayerCount === undefined ? 'Custom' : 'Recommended'}
                  </p>
                  <section
                    className="gm-configuration-effects"
                    aria-label="Configuration effects before lock"
                  >
                    <h3>Configuration effects before lock</h3>
                    <dl>
                      <div>
                        <dt>Dione</dt>
                        <dd>{draftPlayerCount < 12
                          ? 'Unavailable below 12 players'
                          : dioneEnabled ? 'In convoy' : 'Offline'}</dd>
                      </div>
                      <div>
                        <dt>Union</dt>
                        <dd>Printed replacement stations only; each replaces its paired Engineers and enables Wobbly or Ally</dd>
                      </div>
                      <div>
                        <dt>Wolf pool</dt>
                        <dd>{draftPlayerCount <= 13 ? '1 private Wolf card' : '2 private Wolf cards'}; holders are server selected</dd>
                      </div>
                      <div>
                        <dt>Expansion</dt>
                        <dd>{draftExpansion === 'capybara'
                          ? 'Full Capybara expansion // Capybara Captain and Recycler roles staged'
                          : draftExpansion === 'base' && capybaraEnabled
                            ? 'Base Capybara configuration // no expansion roles'
                            : 'No Capybara vessel // no expansion roles'}</dd>
                      </div>
                    </dl>
                  </section>
                  <p className="gm-role-setup__note">
                    Edit the roster locally, then confirm it once. Nothing is sent while you are choosing roles.
                  </p>
                  <p className="gm-role-setup__note">
                    Union replacements are available only in their printed low-count roster rows, after both
                    paired Engineer roles are disabled.
                  </p>
                  <div className="gm-roster-draft" aria-live="polite">
                    <p
                      role={rosterMutationMessage ? 'status' : undefined}
                      aria-label={rosterMutationMessage ? 'Roster confirmation status' : undefined}
                      data-state={rosterMutationState}
                    >
                      {confirmingRoster
                        ? 'Confirming roster…'
                        : rosterQueued
                          ? 'Roster command queued // awaiting server'
                          : rosterMutationMessage
                            ? rosterMutationMessage
                            : hasUnconfirmedRosterChanges
                            ? `Unconfirmed changes // ${draftRoleIds.length} roles staged`
                            : `Roster synchronized // ${normalizedServerRoleIds.length} roles active`}
                    </p>
                    {!rosterConfigurationValid && (
                      <p role="alert">Roster must use valid Union replacement pairs before confirmation.</p>
                    )}
                    <button
                      className="cic-action-button"
                      type="button"
                      aria-label="Confirm setup // Confirm roster"
                      disabled={
                        !rosterConfigurationValid ||
                        endgameEvaluation || confirmingRoster || rosterQueued
                      }
                      onClick={() => void confirmRoster()}
                    >
                      {confirmingRoster ? 'Confirming setup…' : 'Confirm setup'}
                    </button>
                  </div>
                    <ShipRoleGroups
                      roles={CONSOLE_ROLES.filter((role) =>
                        role.id !== 'press-officer' && !isJointEngineeringRoleId(role.id))}
                    renderRole={(role) => {
                      const enabled = draftRoleIds.includes(role.id);
                      return (
                        <label className="gm-wolf-role" key={role.id}>
                          <span>{role.name}</span>
                          <input
                            type="checkbox"
                            role="switch"
                            aria-label={`${role.name} role availability`}
                            checked={enabled}
                            disabled={endgameEvaluation || confirmingRoster || rosterQueued}
                            onChange={() => toggleDraftRole(role.id, !enabled)}
                          />
                        </label>
                      );
                    }}
                  />
                  {conditionalUnionRoles.length > 0 && (
                    <section className="gm-role-group gm-role-group--independent" aria-label="Conditional Union replacements">
                      <header className="gm-role-group__header"><span>Conditional Union replacements</span></header>
                      <div className="gm-role-group__roles">
                        {conditionalUnionRoles.map((role) => {
                          const enabled = draftRoleIds.includes(role.id);
                          return (
                            <label className="gm-wolf-role gm-union-role" key={role.id}>
                              <span>
                                {role.name.replace(/ Engineer$/, '')}
                                <span className="gm-union-role__station"> // Engineer</span>
                              </span>
                              <input
                                type="checkbox"
                                role="switch"
                                aria-label={`${role.name} role availability`}
                                checked={enabled}
                                disabled={endgameEvaluation || confirmingRoster || rosterQueued}
                                onChange={() => toggleDraftRole(role.id, !enabled)}
                              />
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  )}
                  <p className="gm-role-setup__note">
                    Wobbly and Ally are available only with their confirmed Union replacement station.
                  </p>
                </fieldset>
                <fieldset className="gm-production-start" aria-label="Ordinary production start">
                  <UnionCraftStartingHostPanel />
                  <legend>Ordinary production start</legend>
                  <p className="gm-role-setup__note">
                    The server derives the routine Wolf count and private loyalty cards from the locked roster.
                    Wolf selection is automatic among available players. Unfilled stations do not block start.
                  </p>
                  <p
                    className="gm-role-setup__note"
                    role="status"
                    aria-live="polite"
                    aria-busy={startMutationState === 'pending'}
                    data-state={startMutationState}
                  >
                    {startMutationMessage ?? (
                      currentTurn !== 0
                        ? 'Start unavailable // this session has already left Cycle 0.'
                        : !(session.phase === 'casting' || (session.phase === 'lobby' && session.setupConfirmed === true))
                          ? 'Start blocked // confirm the locked roster before production start.'
                          : 'Ready // confirmed roster. The server checks current authority, occupied seats, vessels, and private setup.'
                    )}
                  </p>
                  <button
                    className={`cic-action-button${confirmGameStart ? ' cic-action-button--confirm' : ''}`}
                    type="button"
                    disabled={startingGame || currentTurn !== 0 || !(session.phase === 'casting' || (session.phase === 'lobby' && session.setupConfirmed === true))}
                    onClick={requestProductionStart}
                  >
                    {startingGame
                      ? 'Starting production // awaiting server receipt…'
                      : confirmGameStart
                        ? 'ARE YOU SURE? // ADVANCE TO CYCLE 1'
                      : 'Start production // Advance to Cycle 1'}
                  </button>
                  {setupReceipt && (
                    <section className="gm-start-receipt" aria-label="Production start receipt">
                      <h3 className="gm-console__section-title">Production start receipt</h3>
                      <dl className="gm-start-receipt__list">
                        <div><dt>Disposition</dt><dd>{startMutationState}</dd></div>
                        <div><dt>Source</dt><dd>{setupReceipt.source}</dd></div>
                        <div><dt>Locked configuration</dt><dd>{setupReceipt.mode} // {setupReceipt.playerCount} core</dd></div>
                        <div><dt>Wolf rule / result</dt><dd>{setupReceipt.wolfRule} // target {setupReceipt.wolfCount} // assigned {setupReceipt.selectedWolfRoleIds.length} // {setupReceipt.resultCount} private cards</dd></div>
                        <div><dt>Press input</dt><dd>
                          {setupReceipt.pressEligibility.enabled === false ? 'disabled' : 'enabled'} // {
                            typeof setupReceipt.pressEligibility.activeClaimCount === 'number'
                              ? setupReceipt.pressEligibility.activeClaimCount
                              : 0
                          } live claim(s) // {
                            setupReceipt.pressEligibility.claimed === true ? 'claimed' : 'not claimed'
                          }
                        </dd></div>
                        <div><dt>Excluded GMs</dt><dd>{setupReceipt.excludedGmCount}</dd></div>
                        <div><dt>Modifiers</dt><dd>{setupReceipt.orderedModifiers.length === 0 ? 'none' : JSON.stringify(setupReceipt.orderedModifiers)}</dd></div>
                        <div><dt>Setup revisions</dt><dd>{setupReceipt.expectedSetupRevision} → {setupReceipt.committedSetupRevision}</dd></div>
                      </dl>
                    </section>
                  )}
                </fieldset>
              </div>
            )}
          </section>

          <section
            className="gm-console__module cic-frame"
            aria-label="Connected players by role"
          >
            <h2 className="gm-console__section-title">Connected players</h2>
            <p className="gm-player-roster__count">
              Live manifest // {connectedPlayers.length} connected
            </p>
            <p className="gm-player-roster__hint">
              Kick removes one device connection from this session only; it does not block that network or other sessions.
            </p>
            {currentTurn === 0 && (session.phase === 'lobby' || session.phase === 'casting') && (
              <section className="gm-casting-board" aria-label="Facilitator casting">
                <header className="gm-casting-board__header">
                  <div>
                    <p className="eyebrow">Facilitator casting</p>
                    <h3>Assign printed roles</h3>
                  </div>
                  <span>{castingPlayers.length} eligible players</span>
                </header>
                <p className="gm-player-roster__hint">
                  Assigning a role clears that player’s device console selection. Releasing a role also opens its canonical station.
                </p>
                {castingPlayers.length === 0 ? (
                  <p className="gm-console__status">No eligible players are connected.</p>
                ) : (
                  <ul className="gm-casting-board__list">
                    {castingPlayers.map((player) => {
                      const name = normalizeDisplayName(player.displayName);
                      const options = availableCastingRoles(player);
                      const restriction = castingRestriction(player);
                      const draftedRole = castingDraftRoles[player.uid];
                      const draftRole = draftedRole && options.includes(draftedRole)
                        ? draftedRole
                        : options[0] ?? '';
                      return (
                        <li className="gm-casting-board__player" key={player.uid}>
                          <div>
                            <strong>{name}</strong>
                            <span>
                              {player.assignedRoleId
                                ? `Assigned // ${castingRoleLabel(player.assignedRoleId)}`
                                : 'Unassigned'}
                            </span>
                          </div>
                          {player.assignedRoleId && !restriction ? (
                            <button
                              className="gm-casting-board__action cic-action-button"
                              type="button"
                              disabled={castingMutationUid !== null}
                              onClick={() => void changeCastingRole(player, null)}
                            >
                              {castingMutationUid === player.uid ? 'Releasing…' : `Release role from ${name}`}
                            </button>
                          ) : restriction ? (
                            <p className="gm-casting-board__restriction" role="status">
                              {restriction}
                            </p>
                          ) : (
                            <div className="gm-casting-board__assign">
                              <label htmlFor={`casting-role-${player.uid}`}>Role for {name}</label>
                              <select
                                id={`casting-role-${player.uid}`}
                                value={draftRole}
                                disabled={castingMutationUid !== null || options.length === 0}
                                onChange={(event) => setCastingDraftRoles((current) => ({
                                  ...current,
                                  [player.uid]: event.target.value,
                                }))}
                              >
                                {options.map((roleId) => (
                                  <option key={roleId} value={roleId}>{castingRoleLabel(roleId)}</option>
                                ))}
                              </select>
                              <button
                                className="gm-casting-board__action cic-action-button"
                                type="button"
                                disabled={castingMutationUid !== null || draftRole.length === 0}
                                onClick={() => void changeCastingRole(player, draftRole)}
                              >
                                {castingMutationUid === player.uid ? 'Assigning…' : `Assign role to ${name}`}
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="gm-player-roster__note" role="status" aria-live="polite">
                  {castingMutationMessage ?? 'Role assignments commit through the authoritative casting service.'}
                </p>
              </section>
            )}
            {(session.phase === 'briefing' || session.phase === 'active') && (
              <section className="gm-casting-board gm-casting-board--replacement" aria-label="Facilitator replacement roles">
                <header className="gm-casting-board__header">
                  <div>
                    <p className="eyebrow">Live adjudication</p>
                    {/* 0.6.4 (#681 review N3.2, security N9): the heading is the name every line uses. */}
                    <h3>Facilitator replacement roles</h3>
                  </div>
                  <span>{replacementCandidates.length} player records</span>
                </header>
                <p className="gm-player-roster__hint">
                  Record dead, arrested, removed, or late status explicitly before assigning one available source role.
                  Connectivity never creates eligibility. The original role and loyalty card remain private history;
                  the old station is released atomically.
                </p>
                <div className="gm-casting-board__assign">
                  <label htmlFor="replacement-target">Player record</label>
                  <select
                    id="replacement-target"
                    value={replacementTargetUid}
                    disabled={replacementBusy || replacementCandidates.length === 0}
                    onChange={(event) => {
                      setReplacementTargetUid(event.target.value);
                      setReplacementRevision(0);
                      setReplacementSetupRevision(session.setupRevision ?? 0);
                      setReplacementDecisionAttribution(null);
                      setReplacementMessage(null);
                      setEscapeRepairConfirmUid(null);
                      setEscapeRepairMessage(null);
                    }}
                  >
                    <option value="">Select a player</option>
                    {replacementCandidates.map((player) => (
                      <option key={player.uid} value={player.uid}>
                        {normalizeDisplayName(player.displayName)}
                        {player.escapeState ? ` // ESCAPE ${player.escapeState.status.toUpperCase()}` : ''}
                        {player.escapeStateMalformed ? ' // ESCAPE RECORD UNREADABLE' : ''}
                        {player.kicked === true ? ' // kicked' : player.connected === false ? ' // offline' : ''}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="replacement-reason">Eligibility reason</label>
                  <select
                    id="replacement-reason"
                    value={replacementReason}
                    disabled={replacementBusy}
                    onChange={(event) => setReplacementReason(
                      event.target.value as typeof replacementReason,
                    )}
                  >
                    {REPLACEMENT_ELIGIBILITY_REASONS.map((reason) => (
                      <option key={reason} value={reason}>{reason}</option>
                    ))}
                  </select>
                  <button
                    className="gm-casting-board__action cic-action-button"
                    type="button"
                    disabled={replacementBusy || !replacementTargetUid}
                    onClick={() => void adjudicateReplacement()}
                  >
                    {replacementBusy ? 'Recording…' : 'Record eligibility'}
                  </button>
                  <label htmlFor="replacement-role">Replacement role</label>
                  <select
                    id="replacement-role"
                    value={replacementRoleId}
                    disabled={replacementBusy || replacementRoles.length === 0}
                    onChange={(event) => setReplacementRoleId(event.target.value)}
                  >
                    {replacementRoles.map((role) => (
                      <option key={role.id} value={role.id}>{inlineRoleName(role.name)} // {role.vesselName}</option>
                    ))}
                  </select>
                  <button
                    className="gm-casting-board__action cic-action-button"
                    type="button"
                    disabled={replacementBusy || !replacementTargetUid || !replacementRoleId || replacementRevision === 0}
                    onClick={() => void commitReplacement()}
                  >
                    {replacementBusy ? 'Assigning…' : 'Assign replacement role'}
                  </button>
                </div>
                <p className="gm-player-roster__note" role="status" aria-live="polite">
                  {replacementMessage ?? 'No eligibility decision recorded for the selected player.'}
                </p>
                {(() => {
                  const target = replacementCandidates.find((player) => player.uid === replacementTargetUid);
                  const repairReason = target ? escapeRecordRepairReason(target) : undefined;
                  if (!repairReason && !target?.escapeRepair && !escapeRepairMessage) return null;
                  const name = normalizeDisplayName(target?.displayName);
                  const confirming = !!target && escapeRepairConfirmUid === target.uid;
                  // Review 8 N2: the confirming press says which result the server's repair will have.
                  const plan = repairReason && target ? previewEscapeRecordRepair(target, session.shipDamage) : undefined;
                  const shipName = (shipId: string) => findVessel(shipId)?.name ?? shipId;
                  const preview = plan?.outcome === 'restored'
                    ? `Return ${name} to the escape choice for the ${shipName(plan.escapeState.shipId)}`
                    : `Clear ${name}'s escape record: no lost ship is still theirs`;
                  const lastRepair = target?.escapeRepair;
                  return (
                    <div className="gm-escape-repair">
                      {repairReason && target && <>
                        {repairReason === 'unreadable' ? (
                          <p className="gm-player-roster__hint">
                            {name}&apos;s escape record cannot be read, so their replacement role and escape choice are
                            refused. Repair rebuilds it on the server: a crew member who still holds a lost ship returns
                            to that ship&apos;s escape choice; anyone else has the record cleared.
                          </p>
                        ) : (
                          <p className="gm-player-roster__hint">
                            {name}&apos;s escape record is for the {shipName(target.escapeState?.shipId ?? '')}, which is
                            not theirs since their replacement role. Repair clears it on the server, or returns them to
                            the escape choice for their replacement role&apos;s ship if that ship was lost.
                          </p>
                        )}
                        {plan?.outcome === 'unclear' && (
                          <p className="gm-player-roster__note">
                            {name} holds more than one lost ship and the record names neither, so the repair cannot
                            tell which escape to restore.
                          </p>
                        )}
                        <button
                          className={`gm-casting-board__action cic-action-button${confirming ? ' cic-action-button--confirm' : ''}`}
                          type="button"
                          disabled={escapeRepairBusy || plan?.outcome === 'unclear'}
                          onBlur={() => setEscapeRepairConfirmUid(null)}
                          onKeyDown={(event) => { if (event.key === 'Escape') setEscapeRepairConfirmUid(null); }}
                          onClick={() => void repairEscapeRecord(target)}
                        >
                          {escapeRepairBusy ? 'Repairing…' : confirming ? `ARE YOU SURE? // ${preview}` : 'Repair escape record'}
                        </button>
                      </>}
                      {lastRepair && !repairReason && <>
                        <p className="gm-player-roster__note">
                          Escape record repaired in Cycle {lastRepair.cycle} // {lastRepair.outcome === 'restored' && lastRepair.shipId
                            ? `returned to the escape choice for the ${shipName(lastRepair.shipId)}.`
                            : 'cleared: no lost ship was still theirs.'} Replaced record: {lastRepair.replaced}
                        </p>
                        <DecisionAttribution
                          source="Facilitator escape record repair"
                          actorUid={lastRepair.actorUid}
                          actorName={facilitatorName(lastRepair.actorUid)}
                          recordedAt={lastRepair.recordedAt}
                        />
                      </>}
                      {escapeRepairMessage && <p className="gm-player-roster__note" role="status">{escapeRepairMessage}</p>}
                    </div>
                  );
                })()}
                {replacementDecisionAttribution && (
                  <DecisionAttribution
                    source="Facilitator replacement decision"
                    actorUid={replacementDecisionAttribution.actorUid}
                    actorName={facilitatorName(replacementDecisionAttribution.actorUid)}
                    recordedAt={replacementDecisionAttribution.recordedAt}
                  />
                )}
              </section>
            )}
            {connectedPlayerGroups.length === 0 ? (
              <p className="gm-console__status">No connected players.</p>
            ) : (
              <ul className="gm-player-roster">
                {connectedPlayerGroups.map((group) => (
                  <li className="gm-player-roster__group" key={group.id}>
                    <div className="gm-player-roster__role">
                      <strong>{group.label}</strong>
                      <span>{group.players.length}</span>
                    </div>
                    <ul aria-label={`${group.label} players`}>
                      {group.players.map((player) => {
                        const name = normalizeDisplayName(player.displayName);
                        const queued = queuedPlayerKicks.has(player.uid);
                        return (
                          <li className="gm-player-roster__player" key={player.uid}>
                            <span>{name}</span>
                            {player.role !== 'gm' && (
                              <button
                                type="button"
                                disabled={queued}
                                onClick={() => void kickPlayerFromRoster(player)}
                              >
                                {queued ? `Kick queued: ${name}` : `Kick ${name}`}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {isGm && <GmVipHostVisitControl />}

          {arrestPosseAuthorityVerified && loyaltyCensus && (
            <ArrestPosseCalculator
              key={`${sessionId}:${me?.uid}:${local?.id}`}
              targetOptions={arrestPosseTargetOptions}
              censusRevision={loyaltyCensus.revision}
              expectedRevision={arrestPosseCalculation?.revision ?? 0}
              calculationGeneration={arrestPosseCalculationGeneration}
              calculation={arrestPosseCalculation}
              presentPlayerOptions={arrestPossePresentPlayerOptions}
              caseRecord={arrestCase}
              {...(typeof session?.currentTurn === 'number' ? { currentCycle: session.currentTurn } : {})}
              deadlineTeamPhaseOpen={Boolean(currentPhase?.turn === currentTurn && phaseReadout?.kind === 'team' &&
                currentPhase.airspace.state === 'restricted' && currentPhase.timerPause === undefined)}
              {...(typeof session?.currentTurn === 'number' && Number.isSafeInteger(session.currentTurn) && session.currentTurn > 0
                ? { expectedCycle: session.currentTurn } : {})}
              caseOutcome={arrestCase && arrestCase.targetUid === arrestPosseCalculation?.targetUid ? {
                status: 'committed', type: 'arrest-posse-outcome',
                sessionId: arrestCase.sessionId, requestId: arrestCase.requestId ?? '',
                turn: arrestCase.turn, revision: arrestCase.revision, targetUid: arrestCase.targetUid,
                requiredPlayers: arrestCase.requiredPlayers, presentPlayers: arrestCase.presentPlayers,
                outcome: arrestCase.outcome,
                ...(arrestCase.deadlineCycle === undefined ? {} : { deadlineCycle: arrestCase.deadlineCycle }),
              } : null}
              onCalculate={runArrestPosseCalculation}
              onResolve={resolveArrestPosseAttendance}
              onDisposition={recordArrestCaseDisposition}
            />
          )}

          {isGm && loyaltyCensus && (
            <section
              className="gm-console__module cic-frame gm-loyalty-census"
              aria-label="Private loyalty census"
            >
              <h2 className="gm-console__section-title">Private loyalty census</h2>
              <p className="gm-player-roster__hint">
                Facilitator-only readout // revision {loyaltyCensus.revision}
              </p>
              {loyaltyCensus.entries.length === 0 ? (
                <p className="gm-console__status">No private loyalty cards are currently projected.</p>
              ) : (
                <div className="gm-loyalty-census__table-wrap">
                  <table className="gm-loyalty-census__table">
                    <caption className="sr-only">Private loyalty cards by player identity</caption>
                    <thead>
                      <tr><th scope="col">Player</th><th scope="col">Loyalty</th><th scope="col">Suspicion</th><th scope="col">Facilitator note</th></tr>
                    </thead>
                    <tbody>
                      {loyaltyCensus.entries.map((entry) => (
                        <tr key={entry.uid}>
                          <th scope="row">{censusName(entry.uid)}</th>
                          <td>{loyaltyKindLabel(entry.kind)}</td>
                          <td>{entry.suspicion === null ? 'none' : entry.suspicion}</td>
                          <td>
                            <label className="sr-only" htmlFor={`census-note-${entry.uid}`}>
                              Facilitator note for {censusName(entry.uid)}
                            </label>
                            <textarea
                              id={`census-note-${entry.uid}`}
                              maxLength={240}
                              rows={2}
                              value={censusNotes[entry.uid] ?? ''}
                              disabled={endgameEvaluation}
                              onChange={(event) => setCensusNotes((current) => ({
                                ...current,
                                [entry.uid]: event.target.value,
                              }))}
                            />
                            <button
                              className="gm-census-note__save cic-action-button"
                              type="button"
                              disabled={endgameEvaluation || censusNoteMutationUid !== null}
                              onClick={() => void saveCensusNote(entry.uid)}
                            >
                              {censusNoteMutationUid === entry.uid ? 'Saving…' : 'Save note'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {isGm && loyaltyCensus && session?.phase === 'active' && (
            <section
              className="gm-console__module cic-frame gm-wolf-console-sabotage"
              aria-label="Wolf console sabotage observation"
            >
              <h2 className="gm-console__section-title">Wolf action // console sabotage</h2>
              <p className="gm-player-roster__hint">
                Start when the player reaches the ship console. The server requires 10 seconds
                adjacent and facilitator confirmation within 1 minute.
              </p>
              <div className="gm-setup__grid">
                <label htmlFor="wolf-console-actor">Observed Wolf</label>
                <select
                  id="wolf-console-actor"
                  value={wolfConsoleActorUid}
                  disabled={wolfConsoleMutation || wolfConsoleVisit !== null}
                  onChange={(event) => setWolfConsoleActorUid(event.target.value)}
                >
                  {wolfConsoleRecipients.map((entry) => (
                    <option key={entry.uid} value={entry.uid}>{playerName(entry.uid)} // {loyaltyKindLabel(entry.kind)}</option>
                  ))}
                </select>
                <label htmlFor="wolf-console-ship">Visited ship</label>
                <select
                  id="wolf-console-ship"
                  value={wolfConsoleShipId}
                  disabled={wolfConsoleMutation || wolfConsoleVisit !== null}
                  onChange={(event) => setWolfConsoleShipId(event.target.value)}
                >
                  {wolfConsoleShips.map((ship) => (
                    <option key={ship.id} value={ship.id}>{ship.name}</option>
                  ))}
                </select>
                <label htmlFor="wolf-console-mode">Target mode</label>
                <select
                  id="wolf-console-mode"
                  value={wolfConsoleMode}
                  disabled={wolfConsoleMutation}
                  onChange={(event) => setWolfConsoleMode(event.target.value as 'random' | 'chosen')}
                >
                  <option value="random">Random console // +2 suspicion</option>
                  <option value="chosen">Chosen console // +4 suspicion</option>
                </select>
                {wolfConsoleMode === 'chosen' && (
                  <>
                    <label htmlFor="wolf-console-system">Chosen console</label>
                    <select
                      id="wolf-console-system"
                      value={wolfConsoleSystemId}
                      disabled={wolfConsoleMutation}
                      onChange={(event) => setWolfConsoleSystemId(event.target.value)}
                    >
                      {wolfConsoleSystems.map((system) => (
                        <option key={system.id} value={system.id}>{system.name}</option>
                      ))}
                    </select>
                  </>
                )}
              </div>
              {!wolfConsoleVisit ? (
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={
                    endgameEvaluation || wolfConsoleMutation || !wolfConsoleActorUid ||
                    !wolfConsoleShipId || wolfConsoleSystems.length === 0
                  }
                  onClick={() => void beginWolfConsoleObservation()}
                >
                  {wolfConsoleMutation ? 'Starting observation…' : 'Start 10-second observation'}
                </button>
              ) : (
                <div className="gm-console__actions">
                  <p className="gm-console__status" role="status">
                    {clock < Date.parse(wolfConsoleVisit.eligibleAt)
                      ? `OBSERVING // ${Math.ceil((Date.parse(wolfConsoleVisit.eligibleAt) - clock) / 1000)} seconds remain`
                      : clock <= Date.parse(wolfConsoleVisit.expiresAt)
                        ? 'ELIGIBLE // confirm before the 1-minute window closes'
                        : 'EXPIRED // start a new observation'}
                  </p>
                  <button
                    className="cic-action-button"
                    type="button"
                    disabled={
                      wolfConsoleMutation || clock < Date.parse(wolfConsoleVisit.eligibleAt) ||
                      clock > Date.parse(wolfConsoleVisit.expiresAt) ||
                      (wolfConsoleMode === 'chosen' && !wolfConsoleSystemId)
                    }
                    onClick={() => void commitWolfConsoleSabotage()}
                  >
                    {wolfConsoleMutation ? 'Committing…' : 'Confirm console sabotage'}
                  </button>
                  <button
                    type="button"
                    disabled={wolfConsoleMutation}
                    onClick={() => {
                      setWolfConsoleVisit(null);
                      setWolfConsoleMessage('Observation discarded // no Wolf action was consumed.');
                    }}
                  >
                    Discard observation
                  </button>
                </div>
              )}
              {wolfConsoleMessage && <p className="gm-console__status" role="status">{wolfConsoleMessage}</p>}
            </section>
          )}

          {isGm && wolfActionReceipt && (
            <section
              className="gm-console__module cic-frame gm-wolf-action-receipt"
              aria-label="Latest Wolf action receipt"
            >
              <h2 className="gm-console__section-title">Wolf action // facilitator receipt</h2>
              <p className="gm-wolf-action-receipt__context">
                COMMITTED // Cycle {wolfActionReceipt.cycle} // revision {wolfActionReceipt.revision}
              </p>
              <dl className="gm-wolf-action-receipt__grid">
                <div><dt>Actor</dt><dd>{playerDisplayName(wolfActionReceipt.actorUid)}</dd></div>
                <div><dt>Cover</dt><dd>{roleTitle(wolfActionReceipt.actorRoleId) ?? 'role unavailable'}</dd></div>
                {wolfActionReceipt.vesselId && <div><dt>Craft</dt><dd>{vesselName(wolfActionReceipt.vesselId)}</dd></div>}
                <div><dt>Action</dt><dd>{WOLF_CLUE_ACTION_LABELS[wolfActionReceipt.action]}</dd></div>
                <div><dt>Phase</dt><dd>{wolfActionReceipt.phase.toUpperCase()}</dd></div>
                <div><dt>Projection revision</dt><dd>{wolfActionReceipt.projectionRevision}</dd></div>
                <div><dt>Request</dt><dd>{wolfActionReceipt.requestId}</dd></div>
                <div><dt>Idempotency key</dt><dd>{wolfActionReceipt.idempotencyKey}</dd></div>
                {wolfActionReceipt.action === 'sabotage-supplies' && (
                  <div><dt>Consequence</dt><dd>{wolfActionReceipt.destroyedAmount} {wolfActionReceipt.resourceId} destroyed; {wolfActionReceipt.remainingAmount} remain</dd></div>
                )}
                {wolfActionReceipt.action === 'provide-intel' && wolfActionReceipt.message && (
                  <div><dt>Handler message</dt><dd>{wolfActionReceipt.message}</dd></div>
                )}
                {wolfActionReceipt.action === 'homing-beacon' && (
                  <div>
                    <dt>Scheduled pressure</dt>
                    <dd>
                      {wolfActionReceipt.coordinate} // {fleetGroupPartName(wolfActionReceipt.groupId ?? '',
                        session?.shipFleetGroupIds, session?.activeVesselIds)} // eligible after
                      {' '}cycle {wolfActionReceipt.dueCycle} starts
                    </dd>
                  </div>
                )}
                {wolfActionReceipt.action === 'sabotage-console' && (
                  <div>
                    <dt>Damaged console</dt>
                    <dd>
                      {wolfActionReceipt.targetSystemName} // {vesselName(wolfActionReceipt.targetShipId)}
                      {' '}// {wolfActionReceipt.mode}
                    </dd>
                  </div>
                )}
                <div><dt>Suspicion</dt><dd>{wolfActionReceipt.oldSuspicion} + {wolfActionReceipt.suspicionIncrement} = {wolfActionReceipt.newSuspicion}</dd></div>
                <div><dt>Clue roll</dt><dd>d6 {wolfActionReceipt.roll}; total {wolfActionReceipt.total}</dd></div>
                <div><dt>Clue band</dt><dd>{WOLF_CLUE_TIER_LABELS[wolfActionReceipt.clueTier]}</dd></div>
                <div><dt>Audit</dt><dd>{wolfActionReceipt.auditId}</dd></div>
                {wolfActionReceipt.createdAt && <div><dt>Recorded</dt><dd>{wolfActionReceipt.createdAt}</dd></div>}
              </dl>
              <p className="gm-wolf-action-receipt__instruction" role="status">
                {wolfActionReceipt.facilitatorInstruction}
              </p>
            </section>
          )}

          {isGm && wolfSuspicionHistory.length > 0 && (
            <section
              className="gm-console__module cic-frame gm-wolf-action-receipt"
              aria-label="Private Wolf suspicion history"
            >
              <h2 className="gm-console__section-title">Wolf suspicion // private history</h2>
              <ol className="gm-wolf-suspicion-history">
                {wolfSuspicionHistory.map((entry) => (
                  <li key={entry.requestId}>
                    <p className="gm-wolf-action-receipt__context">
                      Cycle {entry.cycle} // {playerDisplayName(entry.actorUid)} // {inlineRoleTitle(entry.actorRoleId) ?? 'role unavailable'}
                    </p>
                    <p>
                      {entry.oldSuspicion} + {entry.increment} = {entry.newSuspicion}; d6 {entry.roll}; total {entry.total}; {WOLF_CLUE_TIER_LABELS[entry.clueTier]}.
                    </p>
                    <p className="gm-wolf-action-receipt__instruction">{entry.disclosure}</p>
                    <p className="gm-player-roster__hint">
                      {entry.source} // {entry.requestId} // {entry.auditId} // {entry.createdAt}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {isGm && wolfClueDisclosure &&
            wolfClueDisclosure.requestId !== wolfActionReceipt?.requestId && (
            <section
              className="gm-console__module cic-frame gm-wolf-clue-disclosure"
              aria-label="Latest Wolf suspicion clue"
            >
              <h2 className="gm-console__section-title">Wolf suspicion // facilitator clue</h2>
              <p className="gm-player-roster__hint gm-wolf-clue-disclosure__context">
                Cycle {wolfClueDisclosure.cycle} // {WOLF_CLUE_ACTION_LABELS[wolfClueDisclosure.action]} // player {playerName(wolfClueDisclosure.actorUid)}
              </p>
              <p className="gm-wolf-clue-disclosure__calculation">
                Suspicion {wolfClueDisclosure.oldSuspicion} + {wolfClueDisclosure.increment}
                {' = '}{wolfClueDisclosure.newSuspicion}; d6 {wolfClueDisclosure.roll}; total {wolfClueDisclosure.total}.
              </p>
              <p className="gm-wolf-clue-disclosure__instruction" role="status">
                {wolfClueDisclosure.facilitatorInstruction}
              </p>
            </section>
          )}

          {isGm && (
            <section className="gm-console__module cic-frame gm-wolf-cult-intelligence" aria-label="Wolf Cult intelligence delivery">
              <h2 className="gm-console__section-title">Wolf Cult // private intelligence</h2>
              <p className="gm-player-roster__hint">
                Deliver the four source-defined facts to the current Cult leader. The server checks the live loyalty assignments and keeps this projection private.
              </p>
              {wolfCultRecipients.length !== 1 || wolfAgentRecipients.length !== 1 ? (
                <p className="gm-console__status">A current Wolf Cult leader and one Wolf agent are required before delivery.</p>
              ) : (
                <div className="gm-wolf-cult-intelligence__form">
                  <p className="gm-player-roster__note">Cult leader // {playerName(wolfCultRecipients[0]!.uid)}</p>
                  <label htmlFor="wolf-cult-fortress">Active Wolf fortress coordinate</label>
                  <input
                    id="wolf-cult-fortress"
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    value={wolfCultFortressCoordinate}
                    disabled={endgameEvaluation || wolfCultIntelMutation}
                    onChange={(event) => setWolfCultFortressCoordinate(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  />
                  <label htmlFor="wolf-cult-supplies">Abandoned supplies coordinate</label>
                  <input
                    id="wolf-cult-supplies"
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    value={wolfCultSuppliesCoordinate}
                    disabled={endgameEvaluation || wolfCultIntelMutation}
                    onChange={(event) => setWolfCultSuppliesCoordinate(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  />
                  <label htmlFor="wolf-cult-agent">Other Wolf agent</label>
                  <select
                    id="wolf-cult-agent"
                    value={wolfCultAgentUid}
                    disabled={endgameEvaluation || wolfCultIntelMutation}
                    onChange={(event) => setWolfCultAgentUid(event.target.value)}
                  >
                    {wolfAgentRecipients.map((entry) => <option key={entry.uid} value={entry.uid}>{playerName(entry.uid)}</option>)}
                  </select>
                  <label htmlFor="wolf-cult-code-word">Code word</label>
                  <input
                    id="wolf-cult-code-word"
                    maxLength={80}
                    value={wolfCultCodeWord}
                    disabled={endgameEvaluation || wolfCultIntelMutation}
                    onChange={(event) => setWolfCultCodeWord(event.target.value)}
                  />
                  <button
                    className="gm-census-note__save cic-action-button"
                    type="button"
                    disabled={endgameEvaluation || wolfCultIntelMutation || !wolfCultFortressCoordinate || !wolfCultSuppliesCoordinate || !wolfCultAgentUid || !wolfCultCodeWord.trim()}
                    onClick={() => void deliverWolfCultIntel()}
                  >
                    {wolfCultIntelMutation ? 'Delivering…' : 'Deliver private Wolf intel'}
                  </button>
                  <p className="gm-player-roster__note" role="status" aria-live="polite">
                    {wolfCultIntelMessage ?? (gmWolfCultIntelligence
                      ? `Current delivery // revision ${gmWolfCultIntelligence.revision} // ${playerName(gmWolfCultIntelligence.recipientUid)}`
                      : 'No Wolf Cult intelligence has been delivered.')}
                  </p>
                  {gmWolfCultIntelligence && (
                    <div className="gm-wolf-cult-intelligence__delivered" role="group" aria-label="Delivered Wolf intel">
                      <p>Active Wolf fortress // {gmWolfCultIntelligence.fortressCoordinate}</p>
                      <p>Abandoned supplies // {gmWolfCultIntelligence.suppliesCoordinate}</p>
                      <p>Other Wolf agent, as named now // {playerName(gmWolfCultIntelligence.agentUid)}</p>
                      <p>Code word // {gmWolfCultIntelligence.codeWord}</p>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {isGm && (
            <section className="gm-console__module cic-frame gm-arbour-vision" aria-label="Universal Arbour facilitator call">
              <h2 className="gm-console__section-title">Universal Arbour // facilitator call</h2>
              <p className="gm-player-roster__hint">
                Write one private call for the current Universal Arbour holder. The recipient sees the category and your text in their private brief.
              </p>
              {arbourVisionRecipients.length === 0 ? (
                <p className="gm-console__status">No current Universal Arbour holder is projected.</p>
              ) : (
                <div className="gm-arbour-vision__form">
                  <label htmlFor="arbour-vision-recipient">Recipient</label>
                  <select
                    id="arbour-vision-recipient"
                    value={arbourVisionTargetUid}
                    disabled={endgameEvaluation || arbourVisionMutation}
                    onChange={(event) => setArbourVisionTargetUid(event.target.value)}
                  >
                    {arbourVisionRecipients.map((entry) => (
                      <option key={entry.uid} value={entry.uid}>{entry.uid}</option>
                    ))}
                  </select>
                  <label htmlFor="arbour-vision-kind">Call type</label>
                  <select
                    id="arbour-vision-kind"
                    value={arbourVisionKind}
                    disabled={endgameEvaluation || arbourVisionMutation}
                    onChange={(event) => setArbourVisionKind(event.target.value as ArbourVision['kind'])}
                  >
                    <option value="location">Location</option>
                    <option value="danger">Danger</option>
                    <option value="suspicion">Suspicion</option>
                  </select>
                  <label htmlFor="arbour-vision-text">Facilitator call</label>
                  <textarea
                    id="arbour-vision-text"
                    value={arbourVisionText}
                    maxLength={240}
                    rows={3}
                    disabled={endgameEvaluation || arbourVisionMutation}
                    onChange={(event) => setArbourVisionText(event.target.value)}
                  />
                  <button
                    className="gm-census-note__save cic-action-button"
                    type="button"
                    disabled={endgameEvaluation || arbourVisionMutation || !arbourVisionText.trim()}
                    onClick={() => void saveArbourVision()}
                  >
                    {arbourVisionMutation ? 'Publishing…' : 'Publish private call'}
                  </button>
                  <p className="gm-player-roster__note" role="status" aria-live="polite">
                    {arbourVisionMessage ?? (gmArbourVision
                      ? `Current call // revision ${gmArbourVision.revision} // ${playerName(gmArbourVision.recipientUid)}`
                      : 'No facilitator call published yet.')}
                  </p>
                </div>
              )}
            </section>
          )}

          {isGm && (
            <section className="gm-console__module cic-frame gm-arbour-vision" aria-label="Facilitator rule call">
              <h2 className="gm-console__section-title">Facilitator rule call</h2>
              <p className="gm-player-roster__hint">
                Record a durable ruling when the session needs an ambiguity resolved. This call is labeled separately from random or dice results.
              </p>
              <div className="gm-arbour-vision__form">
                <label htmlFor="rule-call-ambiguity">Question or ambiguity</label>
                <textarea
                  id="rule-call-ambiguity"
                  value={ruleCallAmbiguity}
                  maxLength={240}
                  rows={2}
                  disabled={endgameEvaluation || ruleCallMutation}
                  onChange={(event) => setRuleCallAmbiguity(event.target.value)}
                />
                <label htmlFor="rule-call-source">Source or reference</label>
                <textarea
                  id="rule-call-source"
                  value={ruleCallSource}
                  maxLength={240}
                  rows={2}
                  disabled={endgameEvaluation || ruleCallMutation}
                  onChange={(event) => setRuleCallSource(event.target.value)}
                />
                <label htmlFor="rule-call-decision">Decision</label>
                <textarea
                  id="rule-call-decision"
                  value={ruleCallDecision}
                  maxLength={500}
                  rows={3}
                  disabled={endgameEvaluation || ruleCallMutation}
                  onChange={(event) => setRuleCallDecision(event.target.value)}
                />
                <label htmlFor="rule-call-audience">Audience</label>
                <select
                  id="rule-call-audience"
                  value={ruleCallAudience}
                  disabled={endgameEvaluation || ruleCallMutation}
                  onChange={(event) => setRuleCallAudience(event.target.value as FacilitatorRuleCall['audience'])}
                >
                  <option value="gm-only">Facilitator only</option>
                  <option value="selected-player">One selected player</option>
                </select>
                {ruleCallAudience === 'selected-player' && (
                  <>
                    <label htmlFor="rule-call-recipient">Recipient</label>
                    <select
                      id="rule-call-recipient"
                      value={ruleCallRecipientUid}
                      disabled={endgameEvaluation || ruleCallMutation}
                      onChange={(event) => setRuleCallRecipientUid(event.target.value)}
                    >
                      <option value="">Choose a player</option>
                      {allPlayers
                        .filter((player) => player.role === 'player')
                        .map((player) => (
                          <option key={player.uid} value={player.uid}>
                            {playerName(player.uid)}
                          </option>
                        ))}
                    </select>
                  </>
                )}
                <label htmlFor="rule-call-supersedes">Supersedes call ID (optional)</label>
                <input
                  id="rule-call-supersedes"
                  value={ruleCallSupersedesCallId}
                  maxLength={120}
                  disabled={endgameEvaluation || ruleCallMutation}
                  onChange={(event) => setRuleCallSupersedesCallId(event.target.value)}
                />
                <button
                  className="gm-census-note__save cic-action-button"
                  type="button"
                  disabled={endgameEvaluation || ruleCallMutation || !ruleCallAmbiguity.trim() || !ruleCallSource.trim() || !ruleCallDecision.trim() || (ruleCallAudience === 'selected-player' && !ruleCallRecipientUid)}
                  onClick={() => void saveFacilitatorRuleCall()}
                >
                  {ruleCallMutation ? 'Recording…' : 'Record rule call'}
                </button>
                <p className="gm-player-roster__note" role="status" aria-live="polite">
                  {ruleCallMessage ?? (gmFacilitatorRuleCall
                    ? `Current call // revision ${gmFacilitatorRuleCall.revision} // ${gmFacilitatorRuleCall.callId}`
                    : 'No facilitator rule call recorded yet.')}
                </p>
                {gmFacilitatorRuleCall && (
                  <DecisionAttribution
                    source={gmFacilitatorRuleCall.source}
                    actorUid={gmFacilitatorRuleCall.actorUid}
                    actorName={facilitatorName(gmFacilitatorRuleCall.actorUid)}
                    recordedAt={gmFacilitatorRuleCall.createdAt}
                  />
                )}
              </div>
            </section>
          )}

          {isGm && <CandidatePreparationPanel />}

          {isGm && (
            <section className="gm-console__module cic-frame gm-arbour-vision" aria-label="Cycle 6 candidate plan checkpoint">
              <h2 className="gm-console__section-title">Cycle 6 candidate plan checkpoint</h2>
              <p className="gm-player-roster__hint">
                Track whether a candidate plan exists by Cycle 6. Plan guidance and contents stay facilitator-private.
              </p>
              <label htmlFor="candidate-plan-exists">
                <input
                  id="candidate-plan-exists"
                  type="checkbox"
                  checked={candidatePlanExistsDraft}
                  onChange={(event) => setCandidatePlanExistsDraft(event.target.checked)}
                  disabled={candidatePlanMutation || endgameEvaluation || !candidatePlanCycleEligible}
                />
                {' '}Candidate plan exists
              </label>
              <button
                className="gm-census-note__save cic-action-button"
                type="button"
                onClick={() => void saveCandidatePlanStatus()}
                disabled={candidatePlanMutation || endgameEvaluation || !candidatePlanCycleEligible}
              >
                {candidatePlanMutation ? 'Saving Cycle 6 status…' : 'Save Cycle 6 plan status'}
              </button>
              <p className="gm-player-roster__note" role="status" aria-live="polite">
                {candidatePlanMessage ?? (!candidatePlanCycleEligible
                  ? `Checkpoint locked // available during Cycle 6 only // current Cycle ${currentTurn}`
                  : candidatePlanCheckpoint
                    ? `Current status // ${candidatePlanCheckpoint.planExists ? 'plan exists' : 'no plan recorded'} // checked ${candidatePlanCheckpoint.checkedAt}`
                    : 'No Cycle 6 candidate plan status recorded yet.')}
              </p>
            </section>
          )}

          {isGm && wolfAssignment && (
            <section className="gm-console__module cic-frame gm-wolf-assignment" aria-label="Private Wolf assignment">
              <h2 className="gm-console__section-title">Private Wolf assignment</h2>
              <p className="gm-player-roster__hint">Facilitator-only setup secret // hidden role cards</p>
              <ul>
                {wolfAssignment.roleIds.map((roleId) => (
                  <li key={roleId}>{CONSOLE_ROLES.find((role) => role.id === roleId)?.name ?? roleId}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="gm-console__module cic-frame" aria-label="GM instances">
            <h2 className="gm-console__section-title">GM instances</h2>
            <p className="gm-console__status" role="status">
              Additional authorized GMs can join from Role Select.
            </p>
            {loading ? <p className="gm-console__status">Receiving instance manifest…</p> : (
              <ul className="gm-instance-list">
                {instances.map((instance) => {
                  const own = instance.id === local.id;
                  const otherInstance = instances.find((candidate) => candidate.id !== instance.id);
                  const lanesOf = (candidate: typeof instance) => candidate.responsibilities?.length
                    ? candidate.responsibilities
                    : instances.length === 1 && candidate.responsibility
                      ? ['main', 'assistant'] as const
                      : candidate.responsibility
                        ? [candidate.responsibility]
                        : [];
                  const normalizedResponsibilities = lanesOf(instance);
                  return (
                    <li className="gm-instance cic-frame" key={instance.id}>
                      <div>
                        <strong>{instance.name}</strong>
                        <span>{instance.deviceLabel}</span>
                        {own && <span>THIS DEVICE</span>}
                        <div className="gm-responsibility-board" aria-label={`${instance.name} facilitator responsibilities`}>
                          {(['main', 'assistant'] as const).map((responsibility) => {
                            const label = responsibility === 'main'
                              ? 'MAIN FACILITATOR'
                              : 'ASSISTANT FACILITATOR';
                            const held = normalizedResponsibilities.includes(responsibility);
                            // A lane no live facilitator holds can be picked up (#672).
                            const unheld = !instances.some((candidate) => lanesOf(candidate).includes(responsibility));
                            return (
                              <div className="gm-responsibility-lane" key={responsibility}>
                                <span className={held ? 'gm-responsibility-lane__held' : undefined}>
                                  {label} // {held ? 'HELD' : 'AVAILABLE'}
                                </span>
                                {own && otherInstance && held && (
                                  <div className="gm-responsibility-actions">
                                    <button
                                      className="cic-action-button"
                                      type="button"
                                      onClick={() => void changeFacilitatorResponsibility(
                                        responsibility, 'share', otherInstance.id,
                                      )}
                                    >
                                      Share {responsibility} facilitator
                                    </button>
                                    <button
                                      className="cic-action-button"
                                      type="button"
                                      onClick={() => void changeFacilitatorResponsibility(
                                        responsibility, 'handoff', otherInstance.id,
                                      )}
                                    >
                                      Hand off {responsibility} facilitator
                                    </button>
                                    <button
                                      className="cic-text-button"
                                      type="button"
                                      onClick={() => void changeFacilitatorResponsibility(
                                        responsibility, 'drop', otherInstance.id,
                                      )}
                                    >
                                      Drop {responsibility} facilitator
                                    </button>
                                  </div>
                                )}
                                {own && unheld && (
                                  <div className="gm-responsibility-actions">
                                    <button
                                      className="cic-action-button"
                                      type="button"
                                      onClick={() => void changeFacilitatorResponsibility(
                                        responsibility, 'share', instance.id,
                                      )}
                                    >
                                      Pick up {responsibility} facilitator
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      {!own && (
                        <button
                          type="button"
                          disabled={queuedKicks.has(instance.id)}
                          onClick={() => void kick(instance)}
                        >
                          {queuedKicks.has(instance.id) ? `Kick queued: ${instance.name}` : `Kick ${instance.name}`}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="gm-console__module gm-console__module--event-log cic-frame">
            <h2 className="gm-console__section-title">Event log</h2>
            {overdueMaintenance.length > 0 && (
              <div className="gm-event-alert gm-event-alert--critical" role="alert" aria-label="Overdue maintenance">
                {overdueMaintenance.map((cycle) => (
                  <p key={cycle.shipId}>
                    {cycle.shipName} // Maintenance incomplete for {cycle.minutes} minutes
                  </p>
                ))}
              </div>
            )}
            {latestAlert?.type === 'fullscreen-alert' && (
              <div className="gm-event-alert gm-event-alert--critical" role="alert">
                {latestAlert.sourceRoleName} // {latestAlert.message}
              </div>
            )}
            <ul className="gm-event-log" aria-label="GM event log">
              {events.length === 0 && damageDraws.length === 0
                ? <li>No logged events.</li>
                : <>
                  {damageDraws.map((draw) => {
                    const shipName = SHIPS.find((ship) => ship.id === draw.shipId)?.name ?? draw.shipId;
                    return <li key={`damage-${draw.id}`}>
                      <time dateTime={draw.createdAt}>{new Date(draw.createdAt).toLocaleTimeString()}</time>
                      <span>{shipName} // {draw.type === 'ship-destroyed'
                        ? 'Destroyed'
                        : <>Damage draw // <span
                          className="gm-damage-draw__secret"
                          tabIndex={0}
                          aria-label={`Concealed damage draw: ${draw.card}, ${draw.systemName}. Focus or hover to reveal.`}
                        >{draw.card} // {draw.systemName}{draw.recycled ? ' // recycled' : ''}</span></>}</span>
                    </li>;
                  })}
                  {events.map((event) => (
                <li key={event.id}>
                  <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleTimeString()}</time>
                  <span>{event.type === 'fullscreen-alert'
                    ? `${event.sourceRoleName} // FULLSCREEN ALERT // ${event.message}`
                    : event.type === 'maintenance'
                      ? `${event.shipName} // Maintenance cycle ${event.action === 'begin' ? 'started' : 'completed'}`
                      : event.type === 'timer-pause'
                        ? `${event.reason === 'empty-session' ? 'Session timer' : 'Emergency timer'} // ${event.action === 'paused' ? 'paused' : 'resumed'} // Cycle ${event.turn} // ${event.window} // ${event.actorName}`
                        : event.type === 'android-proof-disclosed'
                          ? 'Android proof disclosed to the fleet'
                          : event.type === 'crisis-state'
                            ? `Crisis // ${event.state} // ${event.title}`
                          : `${event.shipName} // Emergency Bridge Confetti Dispenser // ${event.actorRoleName} // ${event.actorName}`}</span>
                </li>
                  ))}
                </>}
            </ul>
          </section>
          {isGm && session?.id && <PdfNewsRelayAuditLog sessionId={session.id} />}
        </div>
        </RoleConsoleTemplate>
      </section>
      <aside className="gm-console__instruments" aria-label="GM instruments">
        <section
          ref={dradisRef}
          className="gm-console__module gm-dradis"
          aria-label="Fleet DRADIS"
          data-expanded="false"
        >
          {renderGmDradis(false)}
          {renderDradisPerspectives()}
        </section>
        <JumpFailureAdjudicationPanel key={session?.id} active={Boolean(
          isGm && local && session?.phase === 'active' &&
          sessionSnapshotFreshness === 'server' && connection === 'live',
        )} />
        <PursuitEmergencyWindowPanel active={Boolean(
          isGm && local && session?.phase === 'active' &&
          sessionSnapshotFreshness === 'server' && connection === 'live',
        )} window={session?.pursuitEmergencyWindowAuthority}
          destinations={session?.pursuitEmergencyDestinations} shipFleetGroupIds={session?.shipFleetGroupIds}
          activeVesselIds={session?.activeVesselIds} shipJumpStates={session?.shipJumpStates}
          crewedShipIds={allPlayers.flatMap((player) => {
            const shipId = player.role !== 'gm' && isCurrentActivePlayer(player)
              ? shipForRole(player.activeConsoleRoleId) : undefined;
            return shipId ? [shipId] : [];
          })} />
      </aside>
      {dradisModalOpen && createPortal(
        <>
          <div className="gm-dradis-modal__backdrop" aria-hidden="true" />
          <section
            ref={dradisDialogRef}
            className="gm-dradis-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Fleet DRADIS"
            data-expanded="true"
          >
            <div className="gm-dradis-modal__plot" ref={dradisPlotColumn.ref} tabIndex={dradisPlotColumn.tabIndex}
              role={dradisPlotColumn.tabIndex === undefined ? undefined : 'region'}
              aria-label={dradisPlotColumn.tabIndex === undefined ? undefined : 'Fleet DRADIS plot'}>
              {renderGmDradis(true)}
            </div>
            {renderDradisPerspectives(true)}
          </section>
        </>,
        document.body,
      )}
      {pendingCapybaraEnabled !== null && (
        <div
          className="settings-backdrop"
          onMouseDown={() => setPendingCapybaraEnabled(null)}
        >
          <section
            ref={capybaraDialogRef}
            className="settings-dialog cic-frame"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="convoy-confirm-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="settings-dialog__header">
              <h2 id="convoy-confirm-title">Change convoy manifest</h2>
            </div>
            <p>
              {pendingCapybaraEnabled
                ? 'Add Capybara back to the convoy and every DRADIS view?'
                : 'Remove Capybara from the convoy and every DRADIS view?'}
            </p>
            <button
              className="cic-text-button"
              type="button"
              autoFocus
              onClick={() => setPendingCapybaraEnabled(null)}
            >
              Cancel convoy change
            </button>
            <button
              className="settings-dialog__disconnect cic-action-button cic-action-button--confirm"
              type="button"
              disabled={changingCapybara}
              onClick={() => void changeCapybara(pendingCapybaraEnabled)}
            >
              Confirm {pendingCapybaraEnabled ? 'add' : 'remove'} Capybara
            </button>
          </section>
        </div>
      )}
      {pendingDioneEnabled !== null && (
        <div
          className="settings-backdrop"
          onMouseDown={() => setPendingDioneEnabled(null)}
        >
          <section
            ref={dioneDialogRef}
            className="settings-dialog cic-frame"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dione-convoy-confirm-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="settings-dialog__header">
              <h2 id="dione-convoy-confirm-title">Change convoy manifest</h2>
            </div>
            <p>
              {pendingDioneEnabled
                ? 'Add Dione back to the convoy and every DRADIS view?'
                : 'Remove Dione from the convoy and every DRADIS view?'}
            </p>
            <button
              className="cic-text-button"
              type="button"
              autoFocus
              onClick={() => setPendingDioneEnabled(null)}
            >
              Cancel convoy change
            </button>
            <button
              className="settings-dialog__disconnect cic-action-button cic-action-button--confirm"
              type="button"
              disabled={changingDione}
              onClick={() => void changeDione(pendingDioneEnabled)}
            >
              Confirm {pendingDioneEnabled ? 'add' : 'remove'} Dione
            </button>
          </section>
        </div>
      )}
      {pendingPressEnabled !== null && (
        <div
          className="settings-backdrop"
          onMouseDown={closePressDialog}
        >
          <section
            className="settings-dialog cic-frame"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="press-availability-confirm-title"
            aria-describedby="press-availability-confirm-copy"
            ref={pressDialogRef}
            tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="settings-dialog__header">
              <h2 id="press-availability-confirm-title">Change Press availability</h2>
            </div>
            <p id="press-availability-confirm-copy">
              {pendingPressEnabled
                ? 'Enable Press discovery and the SNN shuttle console?'
                : 'Disable Press discovery and revoke every live SNN shuttle claim?'}
            </p>
            <button
              className="cic-text-button"
              type="button"
              autoFocus
              onClick={closePressDialog}
            >
              Cancel Press change
            </button>
            <button
              className="settings-dialog__disconnect cic-action-button cic-action-button--confirm"
              type="button"
              disabled={endgameEvaluation || changingPress}
              onClick={() => void changePress(pendingPressEnabled)}
            >
              ARE YOU SURE? // {pendingPressEnabled ? 'Enable' : 'Disable'} Press
            </button>
          </section>
        </div>
      )}
    </main>
  );
}
