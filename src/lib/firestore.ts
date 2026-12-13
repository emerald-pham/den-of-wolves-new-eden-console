import { ClientGuardError } from './clientGuardError';
import { captainConsentBasis, commissarConsentBasis } from './commissarPurgeAuthority';
import { memberConsoleRepairLedger, memberRedactedCraftUse, memberSessionProjection } from '../../functions/src/memberSession';
import { parseShipCounterRulingNotes } from '../../functions/src/counterRulingNotes';
import { isEscapeRecordId, parsePlayerEscapeState } from '../../functions/src/escapeState';
import { parseAwayMissionLifecyclePublicState } from './awayMissionLifecycleService';
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  orderBy,
  limit,
  query,
  Timestamp as FirestoreTimestamp,
  where,
  type CollectionReference,
  type DocumentData,
  type Query,
  type QueryFieldFilterConstraint,
  type Unsubscribe,
  type Firestore,
} from 'firebase/firestore';
import { callableCommandTransport } from './callableCommandTransport';
import { app } from './firebase';
import { emulatorPorts, useEmulators } from './firebaseConfig';
import { parsePdfEscortWingMemberView } from './pdfEscortWingProjection';
import { parsePresidentialElectionProjection, parsePresidentialOfficesProjection } from './presidentialElectionProjection';
import { parseVoyage33MovementState } from '../../functions/src/voyage33Movement';
import { isWolfAttackMemberView, knownWolfAttackMemberViewFields } from '../../functions/src/wolfAttackAudience';
import { readerFleetPartShipIds } from './fleetPart';
import {
  ACTION_AUDIT_RESOLUTION_SOURCE_BY_ACTION,
  type ActionAuditAction,
  type ActionAuditDetailValue,
  type ActionAuditResolutionSource,
} from '../../functions/src/actionAudit';
import type {
  PursuitGroupChange,
  EmergencyJumpDestination,
  CommissarPurgeAuthority,
  CandidateReveal,
  CandidatePlanCheckpoint,
  NewEdenCandidateCode,
  DamageDraw,
  FacilitatorRuleCall,
  GameSession,
  GmInstance,
  HummingbirdHarvest,
  IntelligenceInvestigation,
  LoyaltyCensus,
  PopulationAlert,
  Player,
  Voyage33MovementState,
  PrivateLoyalty,
  ReplacementEligibilityProjection,
  RoleBrief,
  RoleId,
  RoleOwnedCraftRecord,
  Seat,
  SessionSetup,
  SessionChartId,
  SessionExpansionMode,
  SessionEvent,
  TeamStartFormalAnnouncement,
  SmallShipId,
  SmallShipState,
  ShuttleDocking,
  ShuttleMovementState,
  ShuttleTransitState,
  ShuttleVisit,
  ShipNavigationLogEntry,
  PlayerDiscoveryProjection,
  PlayerCandidateDisposition,
  PlayerEscapeState,
  EscapeRecordRepairNote,
  SystemHistory,
  SystemHistoryEntry,
  SystemHistoryForShip,
  SystemHistoryEvent,
  OrganiserSiteProjection,
  ShipJumpStates,
  ShipJumpTransitions,
  ShipMutinyState,
  ShipNavigationLogs,
  SetupReceipt,
  UnrestAlert,
  WolfAttackPreparation,
  WolfAttackPreparationModifierId,
  WolfAttackTargetMode,
  WolfAttackPreparationTargetAssignment,
  WolfAttackDeclarationState,
  WolfAttackResolutionBlocker,
  WolfBoardingSettlementTarget,
  WolfBoardingSettlementHolder,
  WolfBoardingSettlementRecord,
  ShuttleBoardingDefenceNotice,
  WolfAttackRange,
  WolfRangeAssignedSupportSourceId,
  WolfAttackAftermathLedger,
  WolfAttackDecisionActor,
  WolfAttackDecisionSummary,
  WolfRangeHeldStateId,
  WolfRangeHold,
  WolfRangeSupportRoleId,
  WolfRangeWaitingSourceId,
  WolfForceFieldPrivateStatus,
  WolfAttackMemberView,
  WolfAttackWindow,
  WolfActionReceipt,
  WolfSuspicionHistoryEntry,
  WolfClueDisclosure,
  WolfHackingAlert,
  PlayerHackingNotice,
  PendingWolfHackingAlert,
  Voyage33Admission,
  Voyage33MaintenanceState,
  WolfAssignment,
  WolfCultIntelligence,
  ArbourVision,
  ArbourVisionKind,
  AwayMissionStartSnapshot,
  AwayMissionHand,
  AwayMissionHandPhase,
  AwayMissionHandPointer,
  MissionOpportunity,
  ArrestPosseCalculation,
  ArrestCase,
  WolfAgentDetectorReport,
  WolfAgentDetectorState,
  VipCard,
  VipCardId,
  VipCardName,
  VipHand,
} from '@/types/game';
import { STAR_CHART_COORDINATES } from '../../functions/src/starChartGraph';
import { isFleetShipId } from '../../functions/src/shipConfetti';
import { parseDiseaseOutbreak, isCrisisDeliveryPressure, isCrisisKind, ZEALOTRY_RESPONSE_ACTIONS, CIVIL_UNREST_SHIP_IDS,
  APPROACHING_VESSEL_RESPONSE_CHOICES, APPROACHING_VESSEL_COORDINATION_ACTIONS,
  type CrisisReport, type CrisisStateProjection, type CrisisStateName, type ZealotryResponse,
  type ApproachingVesselResponse, type ApproachingVesselResponseProjection,
  type CivilUnrestGrievance, type CivilUnrestPublicProjection, type CivilUnrestResolution } from '@/types/crisis';
import { isWireSafeEntityId, type EntityId, type EntityKind } from '@/types/identifiers';
import { DEFAULT_ACTIVE_ROLE_IDS, findConsoleRole } from '@/data/roles';
import {
  isPresentedSmallShipStateMapValid,
  REPLACEMENT_ELIGIBILITY_REASONS,
  replacementRoleFor,
} from '@/data/replacementRoles';
import { FIGHTER_WING_IDS } from '@/data/aegisConsoles';
import { STAR_CHART_SYSTEMS } from '@/data/starChart';
import { ROLE_SEAT_METADATA } from '@/data/seatMetadata';
import { consoleSabotageTargetsForShip } from '@/data/consoleSabotageTargets';
import {
  normalizeShuttleManifest,
  SHUTTLECRAFT,
} from '@/data/shuttles';
import {
  INITIAL_SHIP_CONSOLE_LOCKS,
  INITIAL_SHIP_GALACTIC_COORDINATES,
  INITIAL_SHIP_JUMP_STATES,
  INITIAL_SHIP_JUMP_TRANSITIONS,
  SHIPS,
  SMALL_SHIPS,
} from '@/data/ships';
import { RESOURCE_DEFINITIONS, shipResources, shipUnrest, type ResourceId } from '@/data/resources';
import { INITIAL_SHIP_SURVIVORS } from '@/data/shipPopulation';
import { normalizePressDispatch } from './pressDispatchState';
import { damageSystemIdsForShip, parseChacauRepairLedger } from './chacauRepairLedger';
import { parseAllyRepairLedger } from './allyRepairLedger';
import { parseGorgoneionRepairDronesLedger } from './gorgoneionRepairDronesLedger';
import { parseWarriorRepairDronesLedger } from './warriorRepairDronesLedger';
import { parseBaseCapybaraCargoState } from './baseCapybaraCargoLedger';
import { parseMaliadesSnapshot } from './maliadesLedger';
import { fleetTickerState } from './fleetTickerState';
import { normalizeAdmiralDirectives } from './admiralDirectiveState';
import { normalizePresidentWorkspace } from './presidentWorkspaceState';
import { normalizePoliticalCapital } from './politicalCapitalState';
import { normalizeDisplayName } from './displayName';
import { turnPhaseState, turnStateForPhaseContext } from './turnPhase';
import { parseMaintenanceEvent } from './maintenanceEvent';
import { useSessionStore } from '@/store/useSessionStore';
import { parseMaintenanceCycle } from './shipStateProjection';
import { parseMemberNebulaLoss, parseShipActionClosures } from './shipActionClosures';
import { entityId, parseEntityId } from '@/types/identifiers';
import { pressHolderBriefRoleId } from './pressHolderBrief';
import { WOLF_CLUE_INSTRUCTIONS, isStoredWolfClueSentence, wolfClueTierForTotal } from './wolfClue';
import {
  acceptServerSessionAuthority,
  comparableSessionCursor,
  createSessionSnapshotAuthority,
  hasSameServerSessionProjection,
  sessionSnapshotAuthorityFor,
  sessionSnapshotAuthorityVersion,
  type ServerAuthorityCursor,
  type SessionSnapshotAuthority,
} from './sessionSnapshotAuthority';

export {
  acceptCallableSessionAuthority,
  createSessionSnapshotAuthority,
  sessionSnapshotAuthorityFor,
  sessionSnapshotAuthorityVersion,
  type SessionSnapshotAuthority,
} from './sessionSnapshotAuthority';

let firestore: Firestore | undefined;

function projectionSessionAuthority(
  sessionId: string,
  supplied: SessionSnapshotAuthority | undefined,
): SessionSnapshotAuthority | undefined {
  if (supplied) return supplied;
  const store = useSessionStore.getState();
  const uid = store.me?.uid ?? store.gmInstance?.uid;
  return uid ? sessionSnapshotAuthorityFor(sessionId, uid) : undefined;
}

function serverAuthorityCursor(
  snapshot: { readonly data: () => DocumentData },
  data: DocumentData,
): ServerAuthorityCursor | undefined {
  const documentSnapshot = snapshot as { readonly updateTime?: unknown; readonly data: () => DocumentData };
  return comparableSessionCursor(documentSnapshot.updateTime) ??
    comparableSessionCursor(data.updatedAt);
}

function sameServerAuthorityCursor(
  left: ServerAuthorityCursor | undefined,
  right: ServerAuthorityCursor | undefined,
): boolean {
  return left !== undefined && right !== undefined &&
    left.seconds === right.seconds && left.nanoseconds === right.nanoseconds;
}

function laterServerAuthorityCursor(
  next: ServerAuthorityCursor,
  previous: ServerAuthorityCursor,
): boolean {
  return next.seconds > previous.seconds ||
    (next.seconds === previous.seconds && next.nanoseconds > previous.nanoseconds);
}

function createDistinctProjectionPublisher<T>(onProjection: (projection: T) => void) {
  let hasPublished = false;
  let lastProjection = '';
  return (projection: T) => {
    const nextProjection = JSON.stringify(projection) ?? 'undefined';
    if (hasPublished && nextProjection === lastProjection) return;
    hasPublished = true;
    lastProjection = nextProjection;
    onProjection(projection);
  };
}

export function db(): Firestore {
  if (!firestore) {
    // The persisted Zustand snapshot and short-lived outbox own offline state;
    // Firestore's listener reconnect supplies fresh server authority.
    firestore = getFirestore(app());
    if (useEmulators) connectFirestoreEmulator(firestore, '127.0.0.1', emulatorPorts.firestore);
  }
  return firestore;
}

const SHUTTLE_CATALOG_IDS: ReadonlySet<string> = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
const VESSEL_CATALOG_IDS: ReadonlySet<string> = new Set(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS));
const CONFETTI_SOURCE_IDS: ReadonlySet<string> = new Set([
  ...Object.keys(INITIAL_SHIP_CONSOLE_LOCKS),
  'snn-press-shuttle',
]);

function iso(value: unknown): string {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return value;
  if (
    typeof value === 'object' && value !== null && 'toDate' in value &&
    typeof value.toDate === 'function'
  ) return (value.toDate() as Date).toISOString();
  return new Date().toISOString();
}

function optionalIso(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
    if (!match) return undefined;
    const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
    const offset = match[7];
    if (!offset) return undefined;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText);
    const offsetHours = offset === 'Z' ? 0 : Number(offset.slice(1, 3));
    const offsetMinutes = offset === 'Z' ? 0 : Number(offset.slice(4, 6));
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    if (!daysInMonth || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59 ||
        offsetHours > 23 || offsetMinutes > 59 || !Number.isFinite(Date.parse(value))) return undefined;
    return value;
  }
  if (
    typeof value === 'object' && value !== null && 'toDate' in value &&
    typeof value.toDate === 'function'
  ) {
    try {
      const date = value.toDate() as unknown;
      if (typeof date !== 'object' || date === null ||
          typeof (date as { getTime?: unknown }).getTime !== 'function' ||
          typeof (date as { toISOString?: unknown }).toISOString !== 'function') return undefined;
      const milliseconds = (date as Date).getTime();
      if (!Number.isFinite(milliseconds)) return undefined;
      const normalized = (date as { toISOString: () => unknown }).toISOString();
      return typeof normalized === 'string' ? optionalIso(normalized) : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function candidatePlanCheckpoint(value: unknown): CandidatePlanCheckpoint | undefined {
  const raw = recordValue(value);
  if (!raw || Object.keys(raw).length !== 3 || raw.cycle !== 6 ||
      typeof raw.planExists !== 'boolean' || typeof raw.checkedAt !== 'string' ||
      optionalIso(raw.checkedAt) !== raw.checkedAt || new Date(raw.checkedAt).toISOString() !== raw.checkedAt) {
    return undefined;
  }
  return { cycle: 6, planExists: raw.planExists, checkedAt: raw.checkedAt };
}

function parseEntityIdArray<K extends EntityKind>(kind: K, value: unknown): readonly EntityId<K>[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const parsed = value.map((id) => parseEntityId(kind, id));
  return parsed.every((id): id is EntityId<K> => id !== undefined) ? parsed : undefined;
}

function privateLoyalty(value: unknown, ownerUid?: string): PrivateLoyalty | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  const partnerUid = payload.partnerUid === undefined || payload.partnerUid === null
    ? undefined
    : parseEntityId('player', payload.partnerUid);
  const partnerRoleId = payload.partnerRoleId === undefined || payload.partnerRoleId === null
    ? undefined
    : parseEntityId('role', payload.partnerRoleId);
  const proofMarker = payload.proofRevealed;
  if (payload.kind === 'android' && (
    payload.type !== 'loyalty' || payload.suspicion !== null ||
    Object.keys(payload).some((key) => !['type', 'kind', 'suspicion', 'proofRevealed'].includes(key))
  )) return null;
  if (payload.type !== 'loyalty' || typeof payload.kind !== 'string' ||
      (typeof payload.suspicion !== 'number' && payload.suspicion !== null) ||
      (payload.partnerUid !== undefined && payload.partnerUid !== null && !partnerUid) ||
      (payload.partnerRoleId !== undefined && payload.partnerRoleId !== null && !partnerRoleId) ||
      (proofMarker !== undefined && typeof proofMarker !== 'boolean') ||
      (payload.kind === 'android' && proofMarker === false)) return null;
  if (payload.kind === 'friend') {
    if (payload.suspicion !== 0 || !partnerUid || (ownerUid !== undefined && partnerUid === ownerUid)) return null;
    // Legacy Friend cards may predate the role pointer. Keep the card itself
    // visible, but omit the incomplete partner detail rather than exposing a
    // raw UID; complete tuples must name a current core or replacement role.
    if (partnerRoleId && !findConsoleRole(partnerRoleId) && !replacementRoleFor(partnerRoleId)) return null;
  } else if (partnerRoleId !== undefined && partnerRoleId !== null) {
    return null;
  }
  return {
    kind: payload.kind,
    suspicion: payload.suspicion,
    ...(partnerUid ? { partnerUid } : {}),
    ...(payload.kind === 'friend' && partnerRoleId ? { partnerRoleId } : {}),
    ...(payload.kind === 'android' && proofMarker === true ? { proofRevealed: true } : {}),
  };
}

function wolfCultIntelligence(
  value: unknown,
  sessionId: string,
  uid: string,
): WolfCultIntelligence | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const recipientUid = parseEntityId('player', raw.recipientUid);
  const agentUid = parseEntityId('player', raw.agentUid);
  const validCoordinate = (candidate: unknown): candidate is string =>
    typeof candidate === 'string' && /^\d{4}$/.test(candidate);
  if (
    raw.type !== 'wolf-cult-intelligence' || raw.sessionId !== sessionId ||
    recipientUid !== uid || agentUid === undefined || agentUid === uid ||
    !Array.isArray(raw.visibleToUids) || raw.visibleToUids.length !== 1 || raw.visibleToUids[0] !== uid ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
    !validCoordinate(raw.fortressCoordinate) || !validCoordinate(raw.suppliesCoordinate) ||
    typeof raw.codeWord !== 'string' || raw.codeWord.trim().length === 0 || raw.codeWord.length > 80 ||
    raw.label !== 'WOLF INTEL'
  ) return null;
  return {
    sessionId: entityId('session', sessionId),
    recipientUid,
    revision: raw.revision as number,
    fortressCoordinate: raw.fortressCoordinate,
    suppliesCoordinate: raw.suppliesCoordinate,
    agentUid,
    ...wolfCultAgentPerson(raw),
    codeWord: raw.codeWord,
    label: 'WOLF INTEL',
  };
}

/**
 * #645: the other Wolf agent as the server named them on the Cult card. A missing (older card),
 * malformed or overlong name, or a role the app does not know, reads as null, never as the uid.
 */
function wolfCultAgentPerson(raw: Record<string, unknown>): {
  agentDisplayName: string | null; agentRoleId: RoleId | null;
} {
  const name = typeof raw.agentDisplayName === 'string' ? raw.agentDisplayName.trim() : '';
  const roleId = parseEntityId('role', raw.agentRoleId);
  return {
    agentDisplayName: name.length > 0 && name.length <= 40 ? name : null,
    agentRoleId: roleId && (findConsoleRole(roleId) || replacementRoleFor(roleId)) ? roleId : null,
  };
}

function intelligenceInvestigation(
  value: unknown,
  sessionId: string,
  uid: string,
): IntelligenceInvestigation | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const investigatorUid = parseEntityId('player', raw.investigatorUid);
  const targetUid = parseEntityId('player', raw.targetUid);
  const suspicion = raw.suspicion;
  if (
    raw.type !== 'intelligence-investigation' || raw.sessionId !== sessionId ||
    investigatorUid !== uid || !targetUid || targetUid === uid ||
    !Array.isArray(raw.visibleToUids) || raw.visibleToUids.length !== 1 ||
    raw.visibleToUids[0] !== uid || typeof raw.requestId !== 'string' ||
    raw.requestId.length === 0 || !Number.isSafeInteger(raw.cycle) ||
    (raw.cycle as number) < 1 || !Number.isSafeInteger(raw.revision) ||
    (raw.revision as number) < 1 || typeof raw.targetDisplayName !== 'string' ||
    raw.targetDisplayName.trim().length === 0 || raw.targetDisplayName.length > 40 ||
    typeof raw.reportedWolf !== 'boolean' ||
    (suspicion !== undefined && (!Number.isSafeInteger(suspicion) ||
      (suspicion as number) < 6 || ((suspicion as number) - 6) % 2 !== 0))
  ) return null;
  return {
    type: 'intelligence-investigation', sessionId: entityId('session', sessionId),
    requestId: raw.requestId, cycle: raw.cycle as number, revision: raw.revision as number,
    investigatorUid, targetUid, targetDisplayName: raw.targetDisplayName,
    reportedWolf: raw.reportedWolf,
    ...(suspicion === undefined ? {} : { suspicion: suspicion as number }),
  };
}

function gmWolfCultIntelligence(value: unknown, sessionId: string): WolfCultIntelligence | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const recipientUid = parseEntityId('player', raw.recipientUid);
  const agentUid = parseEntityId('player', raw.agentUid);
  const validCoordinate = (candidate: unknown): candidate is string =>
    typeof candidate === 'string' && /^\d{4}$/.test(candidate);
  if (
    raw.type !== 'wolf-cult-intelligences' || raw.sessionId !== sessionId || !recipientUid ||
    !agentUid || recipientUid === agentUid || !Number.isSafeInteger(raw.revision) ||
    (raw.revision as number) < 1 || !validCoordinate(raw.fortressCoordinate) ||
    !validCoordinate(raw.suppliesCoordinate) || typeof raw.codeWord !== 'string' ||
    raw.codeWord.trim().length === 0 || raw.codeWord.length > 80 || raw.label !== 'WOLF INTEL'
  ) return null;
  return {
    sessionId: entityId('session', sessionId),
    recipientUid,
    revision: raw.revision as number,
    fortressCoordinate: raw.fortressCoordinate,
    suppliesCoordinate: raw.suppliesCoordinate,
    agentUid,
    codeWord: raw.codeWord,
    label: 'WOLF INTEL',
  };
}

function arbourVision(value: unknown, sessionId: string, uid: string): ArbourVision | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (
    raw.type !== 'arbour-vision' || raw.sessionId !== sessionId || raw.recipientUid !== uid ||
    !Array.isArray(raw.visibleToUids) || raw.visibleToUids.length !== 1 || raw.visibleToUids[0] !== uid ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
    (raw.kind !== 'location' && raw.kind !== 'danger' && raw.kind !== 'suspicion') ||
    typeof raw.text !== 'string' || raw.text.trim().length === 0 || raw.text.length > 240 ||
    raw.label !== 'FACILITATOR CALL'
  ) return null;
  return {
    sessionId: entityId('session', sessionId),
    recipientUid: entityId('player', uid),
    revision: raw.revision as number,
    kind: raw.kind as ArbourVisionKind,
    text: raw.text,
    label: 'FACILITATOR CALL',
  };
}

function gmArbourVision(value: unknown, sessionId: string): ArbourVision | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (
    raw.type !== 'arbour-visions' || raw.sessionId !== sessionId || typeof raw.recipientUid !== 'string' ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
    (raw.kind !== 'location' && raw.kind !== 'danger' && raw.kind !== 'suspicion') ||
    typeof raw.text !== 'string' || raw.text.trim().length === 0 || raw.text.length > 240 ||
    raw.label !== 'FACILITATOR CALL'
  ) return null;
  const recipientUid = parseEntityId('player', raw.recipientUid);
  return recipientUid ? {
    sessionId: entityId('session', sessionId),
    recipientUid,
    revision: raw.revision as number,
    kind: raw.kind as ArbourVisionKind,
    text: raw.text,
    label: 'FACILITATOR CALL',
  } : null;
}

function commissarPurgeAuthority(
  value: unknown,
  sessionId: string,
): CommissarPurgeAuthority | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'commissar-purge-authority' || raw.sessionId !== sessionId ||
      (raw.role !== 'captain' && raw.role !== 'commissar') ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0) return null;
  const shipId = raw.shipId === undefined ? undefined : parseEntityId('vessel', raw.shipId);
  if (raw.role === 'captain' && !shipId) return null;
  const captainRoleId = raw.captainRoleId === undefined ? undefined : parseEntityId('role', raw.captainRoleId);
  if (raw.role === 'captain' && !captainRoleId) return null;
  const turn = raw.consentTurn === undefined ? undefined : nonNegativeInteger(raw.consentTurn);
  const vesselRevision = raw.consentVesselRevision === undefined
    ? undefined : nonNegativeInteger(raw.consentVesselRevision);
  const usedThisTurn = raw.usedThisTurn === undefined ? undefined : raw.usedThisTurn === true;
  const parseMap = (valueToParse: unknown, ledger: boolean) => {
    const stored = recordValue(valueToParse);
    if (!stored) return undefined;
    const entries = Object.entries(stored).flatMap(([id, entry]) => {
      const parsedId = parseEntityId('vessel', id);
      const item = recordValue(entry);
      const entryTurn = nonNegativeInteger(item?.turn);
      const entryRevision = nonNegativeInteger(item?.[ledger ? 'revision' : 'vesselRevision']);
      const captainRoleId = ledger ? undefined : parseEntityId('role', item?.captainRoleId);
      if (!parsedId || entryTurn === undefined || entryTurn < 1 || entryRevision === undefined ||
          (!ledger && !captainRoleId)) return [];
      return [[parsedId, ledger
        ? { turn: entryTurn, revision: entryRevision }
        : { turn: entryTurn, captainRoleId, vesselRevision: entryRevision,
          ...commissarConsentBasis(item?.unrest, item?.survivors) }]];
    });
    return entries.length === Object.keys(stored).length ? Object.fromEntries(entries) : undefined;
  };
  if (raw.role === 'captain' && (raw.consented !== undefined && typeof raw.consented !== 'boolean' ||
      (raw.consentTurn !== undefined && turn === undefined) ||
      (raw.consentVesselRevision !== undefined && vesselRevision === undefined) ||
      (raw.usedThisTurn !== undefined && typeof raw.usedThisTurn !== 'boolean'))) return null;
  const consents = parseMap(raw.consents, false);
  const ledger = parseMap(raw.ledger, true);
  if (raw.role === 'commissar' && (raw.consents !== undefined && !consents || raw.ledger !== undefined && !ledger)) return null;
  return {
    sessionId: entityId('session', sessionId),
    role: raw.role,
    revision: raw.revision as number,
    ...(captainRoleId ? { captainRoleId } : {}),
    ...(shipId ? { shipId } : {}),
    ...(typeof raw.consented === 'boolean' ? { consented: raw.consented } : {}),
    ...(turn !== undefined ? { consentTurn: turn } : {}),
    ...(vesselRevision !== undefined ? { consentVesselRevision: vesselRevision } : {}),
    ...(raw.role === 'captain' ? captainConsentBasis(raw.consentUnrest, raw.consentSurvivors) : {}),
    ...(usedThisTurn !== undefined ? { usedThisTurn } : {}),
    ...(consents ? { consents } : {}),
    ...(ledger ? { ledger } : {}),
  };
}
const VIP_CARD_NAMES: Readonly<Record<VipCardId, VipCardName>> = {
  'party-deck': 'Party Deck', 'spa-deck': 'Spa Deck', 'gaming-deck': 'Gaming Deck',
  'casino-deck': 'Casino Deck', 'theatre-deck': 'Theatre Deck',
  'restaurant-deck': 'Restaurant Deck', 'art-deck': 'Art Deck',
  'family-fun-deck': 'Family Fun Deck', 'theme-park-deck': 'Theme Park Deck',
};

function vipHand(value: unknown, sessionId: string, uid: string): VipHand | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const ownerUid = parseEntityId('player', raw.ownerUid);
  const revision = raw.revision;
  if (raw.sessionId !== sessionId || ownerUid !== uid ||
      !Number.isSafeInteger(revision) || (revision as number) < 0 || !Array.isArray(raw.cards)) return null;
  const cards = raw.cards.flatMap((entry): VipCard[] => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
    const candidate = entry as Record<string, unknown>;
    const id = candidate.id as VipCardId;
    if (!Object.hasOwn(VIP_CARD_NAMES, id) ||
        candidate.name !== VIP_CARD_NAMES[id] ||
        (candidate.status !== 'available' && candidate.status !== 'spent')) return [];
    return [{ id, name: VIP_CARD_NAMES[id], status: candidate.status }];
  });
  if (cards.length !== raw.cards.length || new Set(cards.map((card) => card.id)).size !== cards.length) return null;
  return { sessionId: entityId('session', sessionId), ownerUid, revision: revision as number, cards };
}

const AWAY_MISSION_HAND_PHASES: ReadonlySet<string> = new Set([
  'awaiting-card-selection', 'discarding', 'assignment-ready', 'assigning',
  'assignments-complete', 'facilitator-cards-added', 'resolved', 'complete',
]);

function awayMissionHandPointer(
  value: unknown,
  sessionId: string,
  uid?: string,
): AwayMissionHandPointer | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const participantUid = parseEntityId('player', raw.participantUid);
  const phase = raw.phase as AwayMissionHandPhase;
  const hasStartContext = raw.groupId !== undefined || raw.chart !== undefined ||
    raw.coordinate !== undefined || raw.siteCode !== undefined || raw.sourceCycle !== undefined ||
    raw.participantCount !== undefined || raw.missionLeaderUid !== undefined ||
    raw.missionLeaderRoleId !== undefined;
  const groupId = raw.groupId === undefined ? undefined : parseEntityId('group', raw.groupId);
  const missionLeaderUid = raw.missionLeaderUid === undefined
    ? undefined : parseEntityId('player', raw.missionLeaderUid);
  const missionLeaderRoleId = raw.missionLeaderRoleId === undefined
    ? undefined : parseEntityId('role', raw.missionLeaderRoleId);
  if (
    raw.type !== 'away-mission-hand-pointer' || raw.sessionId !== sessionId ||
    !participantUid || (uid !== undefined && participantUid !== uid) ||
    !isWireSafeEntityId(raw.missionId) || !isWireSafeEntityId(raw.handId) ||
    !AWAY_MISSION_HAND_PHASES.has(phase) ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
    typeof raw.discarded !== 'boolean' ||
    (hasStartContext && (!groupId ||
      (raw.chart !== 'A' && raw.chart !== 'B' && raw.chart !== 'C') ||
      typeof raw.coordinate !== 'string' || !/^\d{4}$/.test(raw.coordinate) ||
      typeof raw.siteCode !== 'string' || !/^[A-P]$/.test(raw.siteCode) ||
      !Number.isSafeInteger(raw.sourceCycle) || (raw.sourceCycle as number) < 0 ||
      !Number.isSafeInteger(raw.participantCount) || (raw.participantCount as number) < 1 ||
      (raw.participantCount as number) > 33 || !missionLeaderUid || !missionLeaderRoleId))
  ) return null;
  const lifecyclePublicState = raw.lifecyclePublicState === undefined ? undefined :
    parseAwayMissionLifecyclePublicState(raw.lifecyclePublicState, raw.missionId);
  if (raw.lifecyclePublicState !== undefined && (!lifecyclePublicState ||
      lifecyclePublicState.revision !== raw.revision || lifecyclePublicState.phase !== raw.phase)) return null;
  return {
    sessionId: entityId('session', sessionId),
    ...(lifecyclePublicState ? { lifecyclePublicState } : {}),
    participantUid,
    missionId: raw.missionId,
    handId: raw.handId,
    phase,
    revision: raw.revision as number,
    discarded: raw.discarded,
    ...(hasStartContext ? {
      groupId: groupId!,
      chart: raw.chart as SessionChartId,
      coordinate: raw.coordinate as NonNullable<AwayMissionHandPointer['coordinate']>,
      siteCode: raw.siteCode as string,
      sourceCycle: raw.sourceCycle as number,
      participantCount: raw.participantCount as number,
      missionLeaderUid: missionLeaderUid!,
      missionLeaderRoleId: missionLeaderRoleId!,
    } : {}),
  };
}

function missionOpportunity(
  value: unknown,
  sessionId: string,
  opportunityId: string,
): MissionOpportunity | null {
  const raw = recordValue(value);
  const parsedSessionId = parseEntityId('session', sessionId);
  const groupId = parseEntityId('group', raw?.groupId);
  const sourceShipId = parseEntityId('vessel', raw?.sourceShipId);
  if (!raw || !parsedSessionId || raw.type !== 'mission-opportunity' || raw.status !== 'available' ||
      raw.sessionId !== sessionId || raw.id !== opportunityId || !isWireSafeEntityId(opportunityId) ||
      !groupId || (raw.chart !== 'A' && raw.chart !== 'B' && raw.chart !== 'C') ||
      typeof raw.coordinate !== 'string' || !/^\d{4}$/.test(raw.coordinate) ||
      typeof raw.siteCode !== 'string' || !/^[A-P]$/.test(raw.siteCode) || !sourceShipId ||
      typeof raw.sourceTransitionId !== 'string' ||
      !/^(navigation|jump)-[A-Za-z0-9_-]{1,128}$/.test(raw.sourceTransitionId) ||
      !Number.isSafeInteger(raw.sourceCycle) || (raw.sourceCycle as number) < 0) return null;
  return {
    type: 'mission-opportunity', status: 'available', sessionId: entityId('session', sessionId),
    id: opportunityId, groupId, chart: raw.chart, coordinate: raw.coordinate,
    siteCode: raw.siteCode, sourceShipId, sourceTransitionId: raw.sourceTransitionId,
    sourceCycle: raw.sourceCycle as number,
  };
}

function awayMissionStartSnapshot(value: unknown, sessionId: string): AwayMissionStartSnapshot | null {
  const raw = recordValue(value);
  const inputs = recordValue(raw?.inputs);
  const source = recordValue(raw?.source);
  const missionLeader = recordValue(raw?.missionLeader);
  const missionLeaderUid = parseEntityId('player', missionLeader?.uid);
  const missionLeaderRoleId = parseEntityId('role', missionLeader?.roleId);
  const actorUid = parseEntityId('player', raw?.actorUid);
  const sourceShipId = parseEntityId('vessel', raw?.sourceShipId);
  const groupId = parseEntityId('group', raw?.groupId);
  const createdAt = timestampString(raw?.createdAt);
  if (!raw || raw.type !== 'away-mission-start-snapshot' || raw.sessionId !== sessionId ||
      !isWireSafeEntityId(raw.opportunityId) || !isWireSafeEntityId(raw.missionId) ||
      !groupId || (raw.chart !== 'A' && raw.chart !== 'B' && raw.chart !== 'C') ||
      typeof raw.coordinate !== 'string' || !/^\d{4}$/.test(raw.coordinate) ||
      typeof raw.siteCode !== 'string' || !/^[A-P]$/.test(raw.siteCode) || !sourceShipId ||
      typeof raw.sourceTransitionId !== 'string' ||
      !/^(navigation|jump)-[A-Za-z0-9_-]{1,128}$/.test(raw.sourceTransitionId) ||
      !Number.isSafeInteger(raw.sourceCycle) || (raw.sourceCycle as number) < 0 ||
      !missionLeaderUid || !missionLeaderRoleId || !actorUid ||
      typeof raw.instanceId !== 'string' || !isWireSafeEntityId(raw.instanceId) ||
      typeof raw.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw.requestId) ||
      !source || source.assumptionId !== 'PC04-A1' ||
      typeof source.playerGuide !== 'string' || typeof source.facilitatorGuide !== 'string' ||
      typeof source.a4CardPack !== 'string' ||
      typeof source.ruleId !== 'string' || !inputs ||
      !Number.isSafeInteger(inputs.expectedSetupRevision) ||
      !Number.isSafeInteger(inputs.expectedPhaseRevision) || !Number.isSafeInteger(inputs.expectedCycle) ||
      !Array.isArray(inputs.availableCarrierCraftIds) ||
      inputs.availableCarrierCraftIds.length < 1 || inputs.availableCarrierCraftIds.length > 33 ||
      inputs.availableCarrierCraftIds.some((craftId) =>
        typeof craftId !== 'string' || !isWireSafeEntityId(craftId)) ||
      new Set(inputs.availableCarrierCraftIds).size !== inputs.availableCarrierCraftIds.length ||
      inputs.missionLeaderUid !== missionLeaderUid || !Array.isArray(inputs.participantSnapshots) ||
      inputs.participantSnapshots.length < 1 || inputs.participantSnapshots.length > 33 ||
      !Array.isArray(raw.modifiers) || raw.modifiers.some((modifier) => typeof modifier !== 'string') ||
      typeof raw.outcome !== 'string' || !recordValue(raw.stateDelta) ||
      !recordValue(raw.revisions) || !recordValue(raw.replay) || !recordValue(raw.recovery) || !createdAt) return null;
  const participants = inputs.participantSnapshots.flatMap((entry) => {
    const participant = recordValue(entry);
    const uid = parseEntityId('player', participant?.uid);
    const roleId = parseEntityId('role', participant?.roleId);
    if (!participant || !uid || !roleId) return [];
    return [{ uid, roleId }];
  });
  if (participants.length !== inputs.participantSnapshots.length ||
      !participants.some((participant) => participant.uid === missionLeaderUid)) return null;
  return {
    type: 'away-mission-start-snapshot', sessionId: entityId('session', sessionId),
    opportunityId: raw.opportunityId as string, missionId: raw.missionId as string, groupId,
    chart: raw.chart, coordinate: raw.coordinate as AwayMissionStartSnapshot['coordinate'],
    siteCode: raw.siteCode, sourceShipId, sourceTransitionId: raw.sourceTransitionId,
    sourceCycle: raw.sourceCycle as number,
    missionLeader: { uid: missionLeaderUid, roleId: missionLeaderRoleId },
    actorUid, instanceId: raw.instanceId, requestId: raw.requestId,
    source: {
      assumptionId: 'PC04-A1', playerGuide: source.playerGuide,
      facilitatorGuide: source.facilitatorGuide, a4CardPack: source.a4CardPack,
      ruleId: source.ruleId,
    },
    inputs: {
      expectedSetupRevision: inputs.expectedSetupRevision as number,
      expectedPhaseRevision: inputs.expectedPhaseRevision as number,
      expectedCycle: inputs.expectedCycle as number,
      availableCarrierCraftIds: inputs.availableCarrierCraftIds as string[],
      participantSnapshots: participants,
      missionLeaderUid,
    },
    modifiers: raw.modifiers as string[], outcome: raw.outcome,
    stateDelta: recordValue(raw.stateDelta)!, revisions: recordValue(raw.revisions)!,
    replay: recordValue(raw.replay)!, recovery: recordValue(raw.recovery)!, createdAt,
  };
}

function awayMissionHand(value: unknown, sessionId: string, uid: string): AwayMissionHand | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const participantUid = parseEntityId('player', raw.participantUid);
  const suit = raw.suit;
  if (
    raw.type !== 'away-mission-hand' || raw.sessionId !== sessionId || participantUid !== uid ||
    !participantUid || !isWireSafeEntityId(raw.missionId) || !isWireSafeEntityId(raw.handId) ||
    typeof raw.cardId !== 'string' || raw.cardId.length === 0 || raw.cardId.length > 16 ||
    typeof raw.rank !== 'string' || raw.rank.length === 0 ||
    (suit !== 'hearts' && suit !== 'diamonds' && suit !== 'clubs') ||
    typeof raw.value !== 'number' || !Number.isFinite(raw.value) ||
    (raw.discarded !== undefined && typeof raw.discarded !== 'boolean')
  ) return null;
  return {
    sessionId: entityId('session', sessionId),
    participantUid,
    missionId: raw.missionId,
    handId: raw.handId,
    cardId: raw.cardId,
    rank: raw.rank,
    suit,
    value: raw.value,
    discarded: raw.discarded === true,
  };
}

function roleBrief(value: unknown, sessionId: string, uid: string): RoleBrief | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const assignmentUid = parseEntityId('player', raw.assignmentUid);
  const roleId = parseEntityId('role', raw.roleId);
  const ownedCraftIds = raw.ownedCraftIds === undefined
    ? undefined
    : parseEntityIdArray('shuttle', raw.ownedCraftIds);
  if (
    raw.type !== 'role-brief' || assignmentUid !== uid ||
    raw.sessionId !== sessionId || !roleId ||
    typeof raw.roleName !== 'string' || raw.roleName.trim().length === 0 ||
    typeof raw.vesselName !== 'string' || raw.vesselName.trim().length === 0 ||
    typeof raw.text !== 'string' || raw.text.trim().length === 0 ||
    typeof raw.commonRules !== 'string' || raw.commonRules.trim().length === 0 ||
    (raw.voyage33Motivation !== undefined &&
      (typeof raw.voyage33Motivation !== 'string' || raw.voyage33Motivation.trim().length === 0 || raw.voyage33Motivation.length > 500)) ||
    typeof raw.setupRevision !== 'number' ||
    !Number.isSafeInteger(raw.setupRevision) || raw.setupRevision < 0 ||
    (raw.ownedCraftIds !== undefined && !ownedCraftIds)
  ) return null;
  return {
    assignmentUid,
    roleId,
    roleName: raw.roleName,
    vesselName: raw.vesselName,
    text: raw.text,
    commonRules: raw.commonRules,
    ...(typeof raw.voyage33Motivation === 'string' ? { voyage33Motivation: raw.voyage33Motivation } : {}),
    ...(ownedCraftIds ? { ownedCraftIds } : {}),
    setupRevision: raw.setupRevision,
  };
}

function facilitatorRuleCall(
  value: unknown,
  sessionId: string,
  recipientUid?: string,
): FacilitatorRuleCall | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (
    raw.type !== 'facilitator-rule-call' || raw.sessionId !== sessionId ||
    typeof raw.callId !== 'string' || raw.callId.length === 0 || raw.callId.length > 120 ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
    typeof raw.ambiguity !== 'string' || raw.ambiguity.trim().length === 0 || raw.ambiguity.length > 240 ||
    typeof raw.source !== 'string' || raw.source.trim().length === 0 || raw.source.length > 240 ||
    typeof raw.decision !== 'string' || raw.decision.trim().length === 0 || raw.decision.length > 500 ||
    (raw.audience !== 'gm-only' && raw.audience !== 'selected-player') ||
    raw.label !== 'FACILITATOR RULE CALL'
  ) return null;
  const parsedRecipientUid = raw.recipientUid === undefined
    ? undefined : parseEntityId('player', raw.recipientUid);
  if (raw.audience === 'selected-player' && !parsedRecipientUid) return null;
  if (recipientUid !== undefined && parsedRecipientUid !== recipientUid) return null;
  if (raw.audience === 'gm-only' && (raw.recipientUid !== undefined || recipientUid !== undefined)) return null;
  const actorUid = raw.actorUid === undefined ? undefined : parseEntityId('player', raw.actorUid);
  if (raw.actorUid !== undefined && !actorUid) return null;
  const supersedesCallId = raw.supersedesCallId === undefined ? undefined
    : typeof raw.supersedesCallId === 'string' && raw.supersedesCallId.length > 0 ? raw.supersedesCallId : null;
  const supersededByCallId = raw.supersededByCallId === undefined ? undefined
    : typeof raw.supersededByCallId === 'string' && raw.supersededByCallId.length > 0 ? raw.supersededByCallId : null;
  if (supersedesCallId === null || supersededByCallId === null) return null;
  const createdAt = optionalIso(raw.createdAt);
  return {
    sessionId: entityId('session', sessionId),
    callId: raw.callId,
    revision: raw.revision as number,
    ambiguity: raw.ambiguity,
    source: raw.source,
    decision: raw.decision,
    audience: raw.audience,
    ...(parsedRecipientUid ? { recipientUid: parsedRecipientUid } : {}),
    ...(actorUid ? { actorUid } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(supersedesCallId ? { supersedesCallId } : {}),
    ...(supersededByCallId ? { supersededByCallId } : {}),
    label: 'FACILITATOR RULE CALL',
  };
}

function roleOwnedCraft(value: unknown): readonly RoleOwnedCraftRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const parsed = value.map((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined;
    const raw = entry as Record<string, unknown>;
    const id = parseEntityId('shuttle', raw.id);
    const ownerRoleId = parseEntityId('role', raw.ownerRoleId);
    if (!id || !ownerRoleId || (raw.kind !== 'shuttle' && raw.kind !== 'fighter-wing')) return undefined;
    return { id, ownerRoleId, kind: raw.kind } as RoleOwnedCraftRecord;
  });
  return parsed.every((entry): entry is RoleOwnedCraftRecord => entry !== undefined) ? parsed : undefined;
}

function loyaltyCensus(value: unknown): LoyaltyCensus | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'loyalty-census' ||
      typeof raw.revision !== 'number' || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
      !Array.isArray(raw.entries)) return null;
  const entries = raw.entries.flatMap((entry): LoyaltyCensus['entries'][number][] => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
    const candidate = entry as Record<string, unknown>;
    const uid = parseEntityId('player', candidate.uid);
    if (!uid || typeof candidate.kind !== 'string' ||
        (typeof candidate.suspicion !== 'number' && candidate.suspicion !== null) ||
        (candidate.note !== undefined && typeof candidate.note !== 'string')) return [];
    return [{
      uid,
      kind: candidate.kind,
      suspicion: candidate.suspicion,
      ...(typeof candidate.note === 'string' && candidate.note.trim() ? { note: candidate.note.trim() } : {}),
    }];
  });
  if (entries.length !== raw.entries.length ||
      new Set(entries.map((entry) => entry.uid)).size !== entries.length) return null;
  return { revision: raw.revision, entries };
}

/** Parse the exact GM result shape; raw suspicion fields invalidate it. */
export function parseArrestPosseCalculation(
  value: unknown,
  expectedSessionId: string,
): ArrestPosseCalculation | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'revision', 'requestId', 'targetUid', 'defenders', 'adjustment',
    'requiredPlayers', 'censusRevision',
  ]);
  const sessionId = parseEntityId('session', raw.sessionId);
  const targetUid = parseEntityId('player', raw.targetUid);
  if (Object.keys(raw).some((key) => !allowed.has(key)) ||
      raw.type !== 'arrest-posse-calculation' || !sessionId || sessionId !== expectedSessionId || !targetUid ||
      typeof raw.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw.requestId) ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Number.isSafeInteger(raw.defenders) || (raw.defenders as number) < 0 ||
      (raw.adjustment !== undefined && raw.adjustment !== -1 && raw.adjustment !== 1) ||
      !Number.isSafeInteger(raw.requiredPlayers) ||
      !Number.isSafeInteger(raw.censusRevision) || (raw.censusRevision as number) < 0) return null;
  return {
    type: 'arrest-posse-calculation',
    sessionId,
    revision: raw.revision as number,
    requestId: raw.requestId,
    targetUid,
    defenders: raw.defenders as number,
    ...(raw.adjustment === undefined ? {} : { adjustment: raw.adjustment as -1 | 1 }),
    requiredPlayers: raw.requiredPlayers as number,
    censusRevision: raw.censusRevision as number,
  };
}

/** Parse a detector receipt while refusing hidden truth or accuracy metadata. */
export function parseWolfAgentDetectorReport(
  value: unknown,
  expectedSessionId: string,
  expectedInvestigatorUid: string,
  storedProjection = false,
): WolfAgentDetectorReport | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const resultKeys = [
    'status', 'type', 'sessionId', 'requestId', 'cycle', 'revision', 'investigatorUid',
    'targetUid', 'targetDisplayName', 'reportedWolf',
  ];
  const storedKeys = [...resultKeys, 'visibleToUids', 'updatedAt'];
  const allowed = new Set(storedProjection ? storedKeys : resultKeys);
  const sessionId = parseEntityId('session', raw.sessionId);
  const investigatorUid = parseEntityId('player', raw.investigatorUid);
  const targetUid = parseEntityId('player', raw.targetUid);
  if (Object.keys(raw).length !== allowed.size || Object.keys(raw).some((key) => !allowed.has(key)) ||
      raw.type !== 'wolf-agent-detector-test' || raw.status !== 'committed' ||
      !sessionId || sessionId !== expectedSessionId || !investigatorUid ||
      investigatorUid !== expectedInvestigatorUid || !targetUid ||
      !isCanonicalRequestId(raw.requestId) || !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      typeof raw.targetDisplayName !== 'string' || raw.targetDisplayName.trim().length === 0 ||
      raw.targetDisplayName.length > 40 || typeof raw.reportedWolf !== 'boolean') return null;
  if (storedProjection && (!Array.isArray(raw.visibleToUids) || raw.visibleToUids.length !== 1 ||
      raw.visibleToUids[0] !== expectedInvestigatorUid ||
      !(raw.updatedAt instanceof FirestoreTimestamp))) return null;
  return {
    type: 'wolf-agent-detector-test', status: 'committed', sessionId,
    requestId: raw.requestId, cycle: raw.cycle as number, revision: raw.revision as number,
    investigatorUid, targetUid, targetDisplayName: raw.targetDisplayName.trim(),
    reportedWolf: raw.reportedWolf,
  };
}

export function parseWolfAgentDetectorState(value: unknown): WolfAgentDetectorState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).length !== 3 || Object.keys(raw).some((key) =>
      !['cycle', 'revision', 'testsUsed'].includes(key)) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 0 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
      !Number.isSafeInteger(raw.testsUsed) || (raw.testsUsed as number) < 0 || (raw.testsUsed as number) > 3 ||
      (raw.cycle === 0 && (raw.revision !== 0 || raw.testsUsed !== 0))) return null;
  return { cycle: raw.cycle as number, revision: raw.revision as number, testsUsed: raw.testsUsed as number };
}

/** Parse the GM-only arrest state without carrying private loyalty or attendance data. */
export function parseArrestCase(value: unknown, expectedSessionId: string, expectedTargetUid: string): ArrestCase | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'targetUid', 'status', 'outcome', 'turn', 'revision',
    'requiredPlayers', 'presentPlayers', 'deadlineCycle', 'createdBy', 'requestId', 'updatedAt', 'ruling',
  ]);
  const sessionId = parseEntityId('session', raw.sessionId);
  const targetUid = parseEntityId('player', raw.targetUid);
  const createdBy = parseEntityId('player', raw.createdBy);
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'arrest-case' ||
      !sessionId || sessionId !== expectedSessionId || !targetUid || targetUid !== expectedTargetUid ||
      !createdBy || !isCanonicalRequestId(raw.requestId) ||
      !['pending-resolution', 'not-arrested', 'released', 'executed', 'facilitator-resolution'].includes(String(raw.status)) ||
      (raw.outcome !== 'arrested' && raw.outcome !== 'not-arrested') ||
      !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Number.isSafeInteger(raw.requiredPlayers) || (raw.requiredPlayers as number) < 0 ||
      !Number.isSafeInteger(raw.presentPlayers) || (raw.presentPlayers as number) < 0 ||
      (raw.outcome === 'arrested'
        ? !Number.isSafeInteger(raw.deadlineCycle) || raw.deadlineCycle !== (raw.turn as number) + 1
        : raw.deadlineCycle !== undefined) ||
      (raw.status === 'pending-resolution' && raw.outcome !== 'arrested') ||
      (raw.ruling !== undefined && (typeof raw.ruling !== 'string' || raw.ruling.length > 500))) return null;
  return {
    type: 'arrest-case', sessionId, targetUid,
    status: raw.status as ArrestCase['status'], outcome: raw.outcome,
    turn: raw.turn as number, revision: raw.revision as number,
    requiredPlayers: raw.requiredPlayers as number, presentPlayers: raw.presentPlayers as number,
    ...(raw.deadlineCycle === undefined ? {} : { deadlineCycle: raw.deadlineCycle as number }),
    ...(typeof raw.ruling === 'string' ? { ruling: raw.ruling } : {}),
    requestId: raw.requestId,
    ...(raw.updatedAt instanceof FirestoreTimestamp ? { updatedAt: raw.updatedAt.toDate().toISOString() } : {}),
  };
}

function isCanonicalRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    /^[A-Za-z0-9_-]+$/.test(value);
}

const MAX_WOLF_HACKING_NOTICE_SEQUENCE = 10_000;

function playerHackingNoticeIdForSequence(sequence: number): string {
  return `notice-${String(sequence).padStart(12, '0')}`;
}

function playerHackingNoticeFeedCount(value: unknown, sessionId: string): number | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => !['type', 'sessionId', 'noticeCount'].includes(key)) ||
      raw.type !== 'wolf-hacking-notice-feed' || raw.sessionId !== sessionId ||
      !Number.isSafeInteger(raw.noticeCount) || (raw.noticeCount as number) < 0 ||
      (raw.noticeCount as number) > MAX_WOLF_HACKING_NOTICE_SEQUENCE) return null;
  return raw.noticeCount as number;
}

function wolfClueDisclosure(value: unknown): WolfClueDisclosure | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const actorUid = parseEntityId('player', raw.actorUid);
  const actions: readonly WolfClueDisclosure['action'][] = [
    'sabotage-console', 'sabotage-supplies', 'homing-beacon', 'provide-intel',
  ];
  const tiers: readonly WolfClueDisclosure['clueTier'][] = [
    'none', 'natural-change', 'wolf-activity', 'wolf-activity-hint', 'strong-hint', 'traitor-name',
  ];
  if (raw.type !== 'wolf-clue-disclosure' || !actorUid ||
      !actions.includes(raw.action as WolfClueDisclosure['action']) ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !isCanonicalRequestId(raw.requestId) ||
      !Number.isSafeInteger(raw.oldSuspicion) || (raw.oldSuspicion as number) < 0 ||
      !Number.isSafeInteger(raw.increment) || (raw.increment as number) < 1 ||
      !Number.isSafeInteger(raw.newSuspicion) ||
      (raw.newSuspicion as number) !== (raw.oldSuspicion as number) + (raw.increment as number) ||
      !Number.isSafeInteger(raw.roll) || (raw.roll as number) < 1 || (raw.roll as number) > 6 ||
      !Number.isSafeInteger(raw.total) ||
      (raw.total as number) !== (raw.newSuspicion as number) + (raw.roll as number) ||
      !tiers.includes(raw.clueTier as WolfClueDisclosure['clueTier']) ||
      !isStoredWolfClueSentence(raw.facilitatorInstruction) ||
      raw.clueTier !== wolfClueTierForTotal(raw.total as number)) return null;
  const createdAt = optionalIso(raw.createdAt);
  return {
    revision: raw.revision as number,
    actorUid,
    action: raw.action as WolfClueDisclosure['action'],
    cycle: raw.cycle as number,
    requestId: raw.requestId,
    oldSuspicion: raw.oldSuspicion as number,
    increment: raw.increment as number,
    newSuspicion: raw.newSuspicion as number,
    roll: raw.roll as number,
    total: raw.total as number,
    clueTier: raw.clueTier as WolfClueDisclosure['clueTier'],
    facilitatorInstruction: WOLF_CLUE_INSTRUCTIONS[raw.clueTier as WolfClueDisclosure['clueTier']],
    ...(createdAt ? { createdAt } : {}),
  };
}

function wolfActionReceipt(value: unknown, sessionId: string): WolfActionReceipt | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const parsedSessionId = parseEntityId('session', raw.sessionId);
  const actorUid = parseEntityId('player', raw.actorUid);
  const actorRoleId = parseEntityId('role', raw.actorRoleId);
  const vesselId = parseEntityId('shuttle', raw.vesselId);
  const requestId = typeof raw.requestId === 'string' ? raw.requestId : '';
  const resourceIds = new Set<string>(RESOURCE_DEFINITIONS.map((resource) => resource.id));
  const craft = vesselId ? SHUTTLECRAFT.find((candidate) => candidate.id === vesselId) : undefined;
  const canonicalCoordinates = new Set(STAR_CHART_SYSTEMS.map((system) => system.coordinate));
  const supplyAction = raw.action === 'sabotage-supplies';
  const consoleAction = raw.action === 'sabotage-console';
  const beaconAction = raw.action === 'homing-beacon';
  const intelligenceAction = raw.action === 'provide-intel';
  const consoleMode = raw.mode === 'random' || raw.mode === 'chosen' ? raw.mode : undefined;
  const expectedIncrement = consoleAction && consoleMode === 'chosen' ? 4
    : consoleAction && consoleMode === 'random' ? 2
      : supplyAction ? 2 : beaconAction ? 5 : intelligenceAction ? 3 : 0;
  const expectedAuditId = consoleAction
    ? `wolf-console-sabotage-${requestId}`
    : supplyAction
    ? `wolf-supply-sabotage-${requestId}`
    : beaconAction ? `wolf-homing-beacon-${requestId}` : `wolf-intelligence-${requestId}`;
  if (raw.type !== 'wolf-action-receipt' || raw.status !== 'committed' ||
      (!consoleAction && !supplyAction && !beaconAction && !intelligenceAction) ||
      parsedSessionId !== parseEntityId('session', sessionId) ||
      !actorUid || !actorRoleId || !findConsoleRole(actorRoleId) ||
      !isCanonicalRequestId(requestId) || raw.idempotencyKey !== requestId ||
      raw.auditId !== expectedAuditId || raw.phase !== 'active' ||
      !Number.isSafeInteger(raw.projectionRevision) || (raw.projectionRevision as number) < 1 ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Number.isSafeInteger(raw.oldSuspicion) || (raw.oldSuspicion as number) < 0 ||
      raw.suspicionIncrement !== expectedIncrement || !Number.isSafeInteger(raw.newSuspicion) ||
      (raw.newSuspicion as number) !== (raw.oldSuspicion as number) + expectedIncrement ||
      !Number.isSafeInteger(raw.roll) || (raw.roll as number) < 1 || (raw.roll as number) > 6 ||
      !Number.isSafeInteger(raw.total) ||
      (raw.total as number) !== (raw.newSuspicion as number) + (raw.roll as number) ||
      !isStoredWolfClueSentence(raw.facilitatorInstruction)) return null;
  if (supplyAction && (!vesselId || !craft || craft.captainRoleId !== actorRoleId ||
      typeof raw.resourceId !== 'string' || !resourceIds.has(raw.resourceId) ||
      !Number.isSafeInteger(raw.destroyedAmount) || (raw.destroyedAmount as number) < 0 ||
      !Number.isSafeInteger(raw.remainingAmount) || (raw.remainingAmount as number) < 0)) return null;
  const consoleShip = consoleAction && typeof raw.targetShipId === 'string'
    ? SHIPS.find((ship) => ship.id === raw.targetShipId) : undefined;
  const consoleSystemId = typeof raw.targetSystemId === 'string' ? raw.targetSystemId : undefined;
  const consoleSystem = consoleShip && consoleSystemId
    ? consoleSabotageTargetsForShip(consoleShip.id).find((system) => system.id === consoleSystemId)
    : undefined;
  if (consoleAction && (!consoleMode || !isCanonicalRequestId(raw.visitId) ||
      !consoleShip || !consoleSystem || consoleSystem.name !== raw.targetSystemName ||
      consoleSystemId?.startsWith('armoured-hull'))) return null;
  if (intelligenceAction && (typeof raw.message !== 'string' || !raw.message.trim() ||
      raw.message.length > 240)) return null;
  if (beaconAction && (typeof raw.groupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(raw.groupId) ||
      typeof raw.coordinate !== 'string' || !canonicalCoordinates.has(raw.coordinate) ||
      !Number.isSafeInteger(raw.dueCycle) || raw.dueCycle !== (raw.cycle as number) + 1 ||
      raw.arrivalTiming !== 'after-cycle-start')) return null;
  if (raw.clueTier !== wolfClueTierForTotal(raw.total as number)) return null;
  const createdAt = optionalIso(raw.createdAt);
  return {
    type: 'wolf-action-receipt',
    status: 'committed',
    action: raw.action as WolfActionReceipt['action'],
    projectionRevision: raw.projectionRevision as number,
    sessionId: parsedSessionId!,
    requestId,
    cycle: raw.cycle as number,
    actorUid,
    actorRoleId,
    ...(supplyAction && vesselId ? { vesselId } : {}),
    phase: 'active',
    revision: raw.revision as number,
    idempotencyKey: requestId,
    auditId: raw.auditId as string,
    ...(consoleAction && consoleMode && consoleShip && consoleSystem ? {
      visitId: raw.visitId as string,
      targetShipId: consoleShip.id,
      targetSystemId: consoleSystem.id,
      targetSystemName: consoleSystem.name,
      mode: consoleMode,
    } : supplyAction ? {
      resourceId: raw.resourceId as string,
      destroyedAmount: raw.destroyedAmount as number,
      remainingAmount: raw.remainingAmount as number,
    } : beaconAction ? {
      groupId: raw.groupId as string,
      coordinate: raw.coordinate as string,
      dueCycle: raw.dueCycle as number,
      arrivalTiming: 'after-cycle-start' as const,
    } : { message: raw.message as string }),
    oldSuspicion: raw.oldSuspicion as number,
    suspicionIncrement: expectedIncrement,
    newSuspicion: raw.newSuspicion as number,
    roll: raw.roll as number,
    total: raw.total as number,
    clueTier: raw.clueTier as WolfActionReceipt['clueTier'],
    facilitatorInstruction: WOLF_CLUE_INSTRUCTIONS[raw.clueTier as WolfActionReceipt['clueTier']],
    ...(createdAt ? { createdAt } : {}),
  };
}

function wolfSuspicionHistoryEntry(value: unknown, sessionId: string): WolfSuspicionHistoryEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const parsedSessionId = parseEntityId('session', raw.sessionId);
  const actorUid = parseEntityId('player', raw.actorUid);
  const actorRoleId = parseEntityId('role', raw.actorRoleId);
  const requestId = typeof raw.requestId === 'string' ? raw.requestId : '';
  const tiers: readonly WolfSuspicionHistoryEntry['clueTier'][] = [
    'none', 'natural-change', 'wolf-activity', 'wolf-activity-hint', 'strong-hint', 'traitor-name',
  ];
  const createdAt = optionalIso(raw.createdAt);
  const supplyAction = raw.action === 'sabotage-supplies' && raw.source === 'wolf-supply-sabotage';
  const consoleAction = raw.action === 'sabotage-console' && raw.source === 'wolf-console-sabotage';
  const beaconAction = raw.action === 'homing-beacon' && raw.source === 'wolf-homing-beacon';
  const intelligenceAction = raw.action === 'provide-intel' && raw.source === 'wolf-intelligence';
  const consoleMode = raw.mode === 'random' || raw.mode === 'chosen' ? raw.mode : undefined;
  const expectedIncrement = consoleAction && consoleMode === 'chosen' ? 4
    : consoleAction && consoleMode === 'random' ? 2
      : supplyAction ? 2 : beaconAction ? 5 : intelligenceAction ? 3 : 0;
  const expectedAuditId = consoleAction
    ? `wolf-console-sabotage-${requestId}`
    : supplyAction
    ? `wolf-supply-sabotage-${requestId}`
    : beaconAction ? `wolf-homing-beacon-${requestId}` : `wolf-intelligence-${requestId}`;
  if (raw.type !== 'wolf-suspicion-history' || raw.status !== 'committed' ||
      (!consoleAction && !supplyAction && !beaconAction && !intelligenceAction) ||
      parsedSessionId !== parseEntityId('session', sessionId) || !actorUid ||
      !actorRoleId || !findConsoleRole(actorRoleId) || !createdAt ||
      !isCanonicalRequestId(requestId) ||
      raw.auditId !== expectedAuditId ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.oldSuspicion) || (raw.oldSuspicion as number) < 0 ||
      raw.increment !== expectedIncrement || !Number.isSafeInteger(raw.newSuspicion) ||
      (raw.newSuspicion as number) !== (raw.oldSuspicion as number) + expectedIncrement ||
      !Number.isSafeInteger(raw.roll) || (raw.roll as number) < 1 || (raw.roll as number) > 6 ||
      !Number.isSafeInteger(raw.total) ||
      (raw.total as number) !== (raw.newSuspicion as number) + (raw.roll as number) ||
      !tiers.includes(raw.clueTier as WolfSuspicionHistoryEntry['clueTier']) ||
      !isStoredWolfClueSentence(raw.disclosure)) return null;
  const historyShip = consoleAction && typeof raw.targetShipId === 'string'
    ? SHIPS.find((ship) => ship.id === raw.targetShipId) : undefined;
  const historySystemId = typeof raw.targetSystemId === 'string' ? raw.targetSystemId : undefined;
  const historySystem = historyShip && historySystemId
    ? consoleSabotageTargetsForShip(historyShip.id).find((system) => system.id === historySystemId)
    : undefined;
  if (consoleAction && (!consoleMode || !isCanonicalRequestId(raw.visitId) ||
      !historyShip || !historySystem || historySystem.name !== raw.targetSystemName ||
      historySystemId?.startsWith('armoured-hull'))) return null;
  const historyShuttleId = typeof raw.shuttleId === 'string' ? parseEntityId('shuttle', raw.shuttleId) : undefined;
  const historyShuttle = historyShuttleId
    ? SHUTTLECRAFT.find((candidate) => candidate.id === historyShuttleId) : undefined;
  const resourceIds = new Set<string>(RESOURCE_DEFINITIONS.map((resource) => resource.id));
  const hasSupplyDetails = ['shuttleId', 'resourceId', 'destroyedAmount', 'remainingAmount']
    .some((key) => Object.hasOwn(raw, key));
  if (supplyAction && hasSupplyDetails && (!historyShuttle || historyShuttle.captainRoleId !== actorRoleId ||
      typeof raw.resourceId !== 'string' || !resourceIds.has(raw.resourceId) ||
      !Number.isSafeInteger(raw.destroyedAmount) || (raw.destroyedAmount as number) < 0 ||
      !Number.isSafeInteger(raw.remainingAmount) || (raw.remainingAmount as number) < 0)) return null;
  if (raw.clueTier !== wolfClueTierForTotal(raw.total as number)) return null;
  return {
    type: 'wolf-suspicion-history', status: 'committed',
    action: raw.action as WolfSuspicionHistoryEntry['action'],
    source: raw.source as WolfSuspicionHistoryEntry['source'],
    sessionId: parsedSessionId!, requestId,
    cycle: raw.cycle as number, actorUid, actorRoleId,
    ...(consoleAction && consoleMode && historyShip && historySystem ? {
      visitId: raw.visitId as string,
      targetShipId: historyShip.id,
      targetSystemId: historySystem.id,
      targetSystemName: historySystem.name,
      mode: consoleMode,
    } : supplyAction && hasSupplyDetails && historyShuttle ? {
      shuttleId: historyShuttle.id,
      resourceId: raw.resourceId as ResourceId,
      destroyedAmount: raw.destroyedAmount as number,
      remainingAmount: raw.remainingAmount as number,
    } : {}),
    oldSuspicion: raw.oldSuspicion as number, increment: expectedIncrement,
    newSuspicion: raw.newSuspicion as number, roll: raw.roll as number,
    total: raw.total as number, clueTier: raw.clueTier as WolfSuspicionHistoryEntry['clueTier'],
    disclosure: WOLF_CLUE_INSTRUCTIONS[raw.clueTier as WolfSuspicionHistoryEntry['clueTier']],
    auditId: raw.auditId as string, createdAt,
  };
}

function wolfHackingAlert(
  value: unknown,
  sessionId: string,
  alertId: string,
): WolfHackingAlert | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const parsedSessionId = parseEntityId('session', raw.sessionId);
  const actorUid = parseEntityId('player', raw.actorUid);
  const actorRoleId = parseEntityId('role', raw.actorRoleId);
  const createdAt = optionalIso(raw.createdAt);
  const acknowledged = raw.state === 'acknowledged';
  const acknowledgedBy = acknowledged ? parseEntityId('player', raw.acknowledgedBy) : undefined;
  const acknowledgedAt = acknowledged ? optionalIso(raw.acknowledgedAt) : undefined;
  const clueInstructionHandledAt = acknowledged ? optionalIso(raw.clueInstructionHandledAt) : undefined;
  const acknowledgementKeys = [
    'acknowledgedBy', 'acknowledgedByInstanceId', 'acknowledgedAt',
    'clueInstructionHandled', 'clueInstructionHandledBy', 'clueInstructionHandledAt',
    'overlayNoticeId', 'overlayNoticeSequence',
  ];
  const statusFields = acknowledged ? {
    state: 'acknowledged' as const,
    revision: 2 as const,
    acknowledgedBy: acknowledgedBy!,
    acknowledgedByInstanceId: raw.acknowledgedByInstanceId as string,
    acknowledgedAt: acknowledgedAt!,
    clueInstructionHandled: true as const,
    clueInstructionHandledBy: acknowledgedBy!,
    clueInstructionHandledAt: clueInstructionHandledAt!,
    overlayNoticeId: raw.overlayNoticeId as string,
    overlayNoticeSequence: raw.overlayNoticeSequence as number,
  } : { state: 'pending' as const, revision: 1 as const };
  const tiers: readonly WolfHackingAlert['clueTier'][] = [
    'none', 'natural-change', 'wolf-activity', 'wolf-activity-hint', 'strong-hint', 'traitor-name',
  ];
  const commonKeys = [
    'type', 'state', 'alertId', 'sessionId', 'requestId', 'action', 'source', 'cycle',
    'actorUid', 'actorRoleId', 'auditId', 'revision', 'clueTier', 'clueInstruction', 'createdAt',
  ];
  if (raw.type !== 'wolf-hacking-alert' ||
      (raw.state !== 'pending' && raw.state !== 'acknowledged') ||
      (raw.state === 'pending' && raw.revision !== 1) ||
      (acknowledged && (raw.revision !== 2 || !acknowledgedBy || !acknowledgedAt ||
        !isCanonicalRequestId(raw.acknowledgedByInstanceId) ||
        raw.clueInstructionHandled !== true || raw.clueInstructionHandledBy !== acknowledgedBy ||
        !clueInstructionHandledAt || !isCanonicalRequestId(raw.overlayNoticeId) ||
        !Number.isSafeInteger(raw.overlayNoticeSequence) ||
        (raw.overlayNoticeSequence as number) < 1 ||
        (raw.overlayNoticeSequence as number) > MAX_WOLF_HACKING_NOTICE_SEQUENCE ||
        raw.overlayNoticeId !== playerHackingNoticeIdForSequence(raw.overlayNoticeSequence as number))) ||
      raw.alertId !== alertId ||
      raw.requestId !== alertId || !isCanonicalRequestId(alertId) ||
      parsedSessionId !== parseEntityId('session', sessionId) || !actorUid || !actorRoleId ||
      !findConsoleRole(actorRoleId) || !createdAt || raw.revision !== (acknowledged ? 2 : 1) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !tiers.includes(raw.clueTier as WolfHackingAlert['clueTier']) ||
      !isStoredWolfClueSentence(raw.clueInstruction)) return null;
  const clueInstruction = WOLF_CLUE_INSTRUCTIONS[raw.clueTier as WolfHackingAlert['clueTier']];
  if (raw.action === 'sabotage-console' && raw.source === 'wolf-console-sabotage') {
    const allowed = new Set([...commonKeys, ...(acknowledged ? acknowledgementKeys : []),
      'visitId', 'targetShipId', 'targetSystemId', 'targetSystemName', 'mode',
    ]);
    const ship = typeof raw.targetShipId === 'string'
      ? SHIPS.find((candidate) => candidate.id === raw.targetShipId) : undefined;
    const target = ship && typeof raw.targetSystemId === 'string'
      ? consoleSabotageTargetsForShip(ship.id).find((candidate) => candidate.id === raw.targetSystemId)
      : undefined;
    if (Object.keys(raw).some((key) => !allowed.has(key)) ||
        raw.auditId !== `wolf-console-sabotage-${alertId}` ||
        !isCanonicalRequestId(raw.visitId) || !ship || !target ||
        target.name !== raw.targetSystemName || target.id.startsWith('armoured-hull') ||
        (raw.mode !== 'random' && raw.mode !== 'chosen')) return null;
    return {
      type: 'wolf-hacking-alert', ...statusFields, alertId,
      sessionId: parsedSessionId!, requestId: alertId,
      action: 'sabotage-console', source: 'wolf-console-sabotage',
      cycle: raw.cycle as number, actorUid, actorRoleId,
      auditId: raw.auditId as string,
      visitId: raw.visitId, targetShipId: ship.id,
      targetSystemId: target.id, targetSystemName: target.name,
      mode: raw.mode, clueTier: raw.clueTier as WolfHackingAlert['clueTier'],
      clueInstruction, createdAt,
    };
  }
  if (raw.action === 'sabotage-supplies' && raw.source === 'wolf-supply-sabotage') {
    const allowed = new Set([...commonKeys, ...(acknowledged ? acknowledgementKeys : []),
      'shuttleId', 'resourceId', 'destroyedAmount', 'remainingAmount',
    ]);
    const shuttleId = parseEntityId('shuttle', raw.shuttleId);
    const shuttle = shuttleId ? SHUTTLECRAFT.find((candidate) => candidate.id === shuttleId) : undefined;
    const resourceIds = new Set<string>(RESOURCE_DEFINITIONS.map((resource) => resource.id));
    if (Object.keys(raw).some((key) => !allowed.has(key)) ||
        raw.auditId !== `wolf-supply-sabotage-${alertId}` || !shuttle ||
        shuttle.captainRoleId !== actorRoleId || typeof raw.resourceId !== 'string' ||
        !resourceIds.has(raw.resourceId) || !Number.isSafeInteger(raw.destroyedAmount) ||
        (raw.destroyedAmount as number) < 0 || !Number.isSafeInteger(raw.remainingAmount) ||
        (raw.remainingAmount as number) < 0) return null;
    return {
      type: 'wolf-hacking-alert', ...statusFields, alertId,
      sessionId: parsedSessionId!, requestId: alertId,
      action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
      cycle: raw.cycle as number, actorUid, actorRoleId,
      auditId: raw.auditId as string,
      shuttleId: shuttle.id, resourceId: raw.resourceId as ResourceId,
      destroyedAmount: raw.destroyedAmount as number,
      remainingAmount: raw.remainingAmount as number,
      clueTier: raw.clueTier as WolfHackingAlert['clueTier'],
      clueInstruction, createdAt,
    };
  }
  return null;
}

function playerHackingNotice(
  value: unknown,
  sessionId: string,
  noticeId: string,
  sequence: number,
): PlayerHackingNotice | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const parsedSessionId = parseEntityId('session', raw.sessionId);
  const createdAt = optionalIso(raw.createdAt);
  if (Object.keys(raw).some((key) => !['type', 'sessionId', 'sequence', 'createdAt'].includes(key)) ||
      raw.type !== 'wolf-hacking-overlay-notice' || !isCanonicalRequestId(noticeId) ||
      noticeId !== playerHackingNoticeIdForSequence(sequence) || raw.sequence !== sequence ||
      parsedSessionId !== parseEntityId('session', sessionId) || !createdAt) return null;
  return {
    id: noticeId, type: 'wolf-hacking-overlay-notice', sessionId: parsedSessionId!, sequence, createdAt,
  };
}

function wolfAssignment(value: unknown): WolfAssignment | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const roleIds = parseEntityIdArray('role', raw.roleIds);
  if (raw.type !== 'wolf-assignment' || !roleIds || roleIds.length < 1 || roleIds.length > 2 ||
      new Set(roleIds).size !== roleIds.length) return null;
  return { roleIds };
}

/**
 * Keep a revisioned projection monotonic for the lifetime of one listener.
 * Equal revisions still flow through so an equivalent server callback can
 * refresh its current payload; deletion or malformed state clears the view
 * without resetting the cursor, because a document revision does not restart
 * while the subscription remains active.
 */
function createMonotonicRevisionGate() {
  let latestRevision: number | undefined;
  return (revision: number): boolean => {
    if (latestRevision !== undefined && revision < latestRevision) return false;
    latestRevision = revision;
    return true;
  };
}

function setupReceipt(value: unknown): SetupReceipt | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const rosterIds = parseEntityIdArray('role', raw.rosterIds);
  const selectedWolfRoleIds = parseEntityIdArray('role', raw.selectedWolfRoleIds);
  const eligibleRoleIds = parseEntityIdArray('role', raw.eligibleRoleIds);
  const parsedRoleOwnedCraft = raw.roleOwnedCraft === undefined
    ? undefined
    : roleOwnedCraft(raw.roleOwnedCraft);
  const actorUid = parseEntityId('player', raw.actorUid);
  if (
    typeof raw.source !== 'string' ||
    typeof raw.playerCount !== 'number' || !rosterIds ||
    typeof raw.wolfCount !== 'number' || (raw.wolfCount !== 1 && raw.wolfCount !== 2) ||
    !selectedWolfRoleIds || !eligibleRoleIds ||
    typeof raw.resultCount !== 'number' ||
    (raw.loyaltySource !== 'automatic-default' && raw.loyaltySource !== 'explicit-preserved') ||
    typeof raw.expectedSetupRevision !== 'number' || typeof raw.committedSetupRevision !== 'number' ||
    !actorUid || typeof raw.serverTime !== 'string' || typeof raw.event !== 'string' ||
    (raw.roleOwnedCraft !== undefined && !parsedRoleOwnedCraft)
  ) return null;
  return {
    ...raw,
    rosterIds,
    selectedWolfRoleIds,
    eligibleRoleIds,
    actorUid,
    ...(parsedRoleOwnedCraft ? { roleOwnedCraft: parsedRoleOwnedCraft } : {}),
  } as unknown as SetupReceipt;
}

function turnStartAnnouncement(value: unknown): GameSession['turnStartAnnouncement'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const announcement = value as Readonly<Record<string, unknown>>;
  const turn = announcement.turn;
  const survivorPopulation = announcement.survivorPopulation;
  const revision = announcement.revision;
  const formal = announcement.formalAnnouncements;
  const formalOnly = announcement.formalOnly;
  const formalAnnouncements: NonNullable<GameSession['turnStartAnnouncement']>['formalAnnouncements'] | null | undefined = formal === undefined ? undefined : Array.isArray(formal) && formal.length <= 20
    ? formal.flatMap((item) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
      const raw = item as Record<string, unknown>;
      if (Object.keys(raw).some((key) => !['id', 'kind', 'title', 'details', 'decidedCycle'].includes(key)) ||
          typeof raw.id !== 'string' || !/^[\w-]{1,160}$/.test(raw.id) ||
          (raw.kind !== 'binding-resolution' && raw.kind !== 'presidential-election') ||
          typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 120 ||
          typeof raw.details !== 'string' || !raw.details.trim() || raw.details.length > 700 ||
          !Number.isSafeInteger(raw.decidedCycle) || Number(raw.decidedCycle) < 1) return [];
      return [{ id: raw.id, kind: raw.kind as TeamStartFormalAnnouncement['kind'], title: raw.title.trim(), details: raw.details.trim(), decidedCycle: Number(raw.decidedCycle) }];
    }) : null;
  if (
    typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 1 ||
    typeof survivorPopulation !== 'number' || !Number.isSafeInteger(survivorPopulation) ||
    survivorPopulation < 0 ||
    (revision !== undefined &&
      (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0)) ||
    (formal !== undefined && (!Array.isArray(formal) || !formalAnnouncements || formalAnnouncements.length !== formal.length ||
      new Set(formalAnnouncements.map(({ id }) => id)).size !== formalAnnouncements.length)) ||
    (formalOnly !== undefined && typeof formalOnly !== 'boolean') ||
    (formalOnly === true && (!formalAnnouncements || formalAnnouncements.length === 0))
  ) return undefined;
  return {
    turn,
    survivorPopulation,
    ...(revision === undefined ? {} : { revision }),
    ...(formalAnnouncements && formalAnnouncements.length > 0 ? { formalAnnouncements } : {}),
    ...(formalOnly === true ? { formalOnly: true } : {}),
  };
}

function debriefMode(value: unknown): NonNullable<GameSession['debriefMode']> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { active: false, revision: 0 };
  }
  const state = value as Readonly<Record<string, unknown>>;
  if (
    typeof state.active !== 'boolean' ||
    typeof state.revision !== 'number' || !Number.isSafeInteger(state.revision) ||
    state.revision < 0
  ) return { active: false, revision: 0 };
  return { active: state.active, revision: state.revision };
}

function wolfAttackWindow(value: unknown): WolfAttackWindow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const state = value as Readonly<Record<string, unknown>>;
  if (
    (state.status !== 'due' && state.status !== 'resolved' && state.status !== 'deferred') ||
    typeof state.turn !== 'number' || !Number.isSafeInteger(state.turn) || state.turn < 1 ||
    typeof state.revision !== 'number' || !Number.isSafeInteger(state.revision) || state.revision < 0 ||
    (state.targetGroupId !== undefined &&
      (typeof state.targetGroupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(state.targetGroupId))) ||
    (state.threatSiteCode !== undefined &&
      state.threatSiteCode !== 'L' && state.threatSiteCode !== 'M' &&
      state.threatSiteCode !== 'P' && state.threatSiteCode !== 'commander') ||
    (state.threatSiteCode !== undefined && typeof state.targetGroupId !== 'string') ||
    ((state.threatSiteCode === 'L' || state.threatSiteCode === 'M' || state.threatSiteCode === 'P') &&
      (typeof state.threatSourceId !== 'string' ||
        !/^arrival-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(state.threatSourceId))) ||
    (state.threatSourceId !== undefined && (typeof state.threatSourceId !== 'string' ||
      !/^arrival-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(state.threatSourceId)))
  ) return null;
  return {
    status: state.status,
    turn: state.turn,
    revision: state.revision,
    ...(typeof state.targetGroupId === 'string' ? { targetGroupId: state.targetGroupId } : {}),
    ...(state.threatSiteCode === 'L' || state.threatSiteCode === 'M' ||
      state.threatSiteCode === 'P' || state.threatSiteCode === 'commander'
      ? { threatSiteCode: state.threatSiteCode } : {}),
    ...(typeof state.threatSourceId === 'string' ? { threatSourceId: state.threatSourceId } : {}),
  };
}

const WOLF_ATTACK_PREPARATION_MODIFIERS: ReadonlySet<string> = new Set([
  'wolf-commander-target-reroll',
  'aegis-command-and-control',
  'gorgoneion-force-field-projector',
  'enriched-warheads',
  'pallas-boarding-rerolls',
  'chepu-boarding-support',
  'engineering-service-shuttle-support',
  'aegis-boarding-rerolls',
  'rosal-militia-leader',
  'wolf-commander-boarding-lead',
]);

function wolfAttackPreparation(value: unknown): WolfAttackPreparation | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const state = value as Record<string, unknown>;
  const targetAssignments = Array.isArray(state.targetAssignments)
    ? state.targetAssignments.flatMap((assignment): WolfAttackPreparationTargetAssignment[] => {
      if (typeof assignment !== 'object' || assignment === null || Array.isArray(assignment)) return [];
      const candidate = assignment as Record<string, unknown>;
      return typeof candidate.cardIndex === 'number' && Number.isSafeInteger(candidate.cardIndex) &&
        candidate.cardIndex >= 0 && typeof candidate.targetShipId === 'string'
        ? [{ cardIndex: candidate.cardIndex, targetShipId: candidate.targetShipId }]
        : [];
    })
    : [];
  const shipIds = Array.isArray(state.shipIds)
    ? state.shipIds.filter((id): id is string => typeof id === 'string')
    : [];
  const modifiers = Array.isArray(state.modifiers)
    ? state.modifiers.filter((modifier): modifier is WolfAttackPreparationModifierId =>
      typeof modifier === 'string' && WOLF_ATTACK_PREPARATION_MODIFIERS.has(modifier))
    : [];
  if (
    !Number.isSafeInteger(state.turn) || (state.turn as number) < 1 ||
    !Number.isSafeInteger(state.revision) || (state.revision as number) < 0 ||
    (state.targetMode !== 'manual' && state.targetMode !== 'pre-rolled') ||
    typeof state.notes !== 'string' || !Array.isArray(state.shipIds) || shipIds.length !== state.shipIds.length ||
    !Array.isArray(state.targetAssignments) || targetAssignments.length !== state.targetAssignments.length ||
    !Array.isArray(state.modifiers) || modifiers.length !== state.modifiers.length
  ) return null;
  return {
    turn: state.turn as number,
    revision: state.revision as number,
    shipIds,
    targetMode: state.targetMode as WolfAttackTargetMode,
    targetAssignments,
    modifiers,
    notes: state.notes,
  };
}

function wolfAttackDecisionSummary(value: unknown): WolfAttackDecisionSummary | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const onlyKeys = (record: Record<string, unknown>, allowed: readonly string[]) =>
    Object.keys(record).every((key) => allowed.includes(key));
  const record = (candidate: unknown, allowed: readonly string[]) =>
    typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate) &&
    onlyKeys(candidate as Record<string, unknown>, allowed)
      ? candidate as Record<string, unknown> : null;
  const actor = (candidate: unknown): WolfAttackDecisionActor | null => {
    const parsed = record(candidate, ['uid', 'connected']);
    return parsed && typeof parsed.uid === 'string' && parsed.uid.length > 0 && typeof parsed.connected === 'boolean'
      ? { uid: parsed.uid, connected: parsed.connected } : null;
  };
  const actors = (candidate: unknown): readonly WolfAttackDecisionActor[] | null => {
    if (!Array.isArray(candidate)) return null;
    const parsed = candidate.map(actor);
    return parsed.some((item) => item === null) ? null : parsed as WolfAttackDecisionActor[];
  };
  const commander = record(raw.commander, ['status', 'actors', 'reason', 'completionRevision']);
  const commandAndControl = record(raw.commandAndControl, ['status', 'actors', 'reason']);
  const forceField = record(raw.forceField, ['status', 'actor', 'reason', 'targetShipId']);
  const commanderActors = commander ? actors(commander.actors) : null;
  const commandActors = commandAndControl ? actors(commandAndControl.actors) : null;
  const ranges = ['long-range', 'medium-range', 'short-range'];
  const targets = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124', 'capybara'];
  const commanderStatuses = ['pending', 'committed', 'no-commander', 'unavailable', 'waiting-for-force-field'];
  const commanderReasons = ['no-configured-commander', 'waiting-for-force-field', 'missing-targeting-receipt'];
  const commandStatuses = ['pending', 'redirected', 'passed', 'unavailable', 'not-needed',
    'waiting-for-commander', 'waiting-for-force-field'];
  const commandReasons = ['no-configured-executive-officer', 'executive-officer-disconnected',
    'no-current-executive-officer', 'waiting-for-commander', 'waiting-for-force-field',
    'no-targets', 'uncharged', 'damaged', 'damage-unknown',
    'no-configured-admiral', 'no-current-admiral', 'admiral-disconnected', 'aegis-in-other-part'];
  const forceStatuses = ['pending', 'selected', 'passed', 'unavailable', 'not-needed'];
  const forceReasons = ['no-current-captain', 'ambiguous-current-captain', 'gorgoneion-not-admitted',
    'projector-not-ready', 'captain-berth-unavailable', 'not-recorded'];
  if (!onlyKeys(raw, ['battleSheetOperator', 'commander', 'commandAndControl', 'forceField', 'range', 'boarding', 'enrichedWarheads']) ||
      (raw.battleSheetOperator !== undefined && raw.battleSheetOperator !== 'executive-officer' &&
        raw.battleSheetOperator !== 'admiral') ||
      !commander || !commandAndControl || !forceField || !commanderActors || !commandActors ||
      !commanderStatuses.includes(String(commander.status)) || !commandStatuses.includes(String(commandAndControl.status)) ||
      !forceStatuses.includes(String(forceField.status)) ||
      (commander.reason !== undefined && !commanderReasons.includes(String(commander.reason))) ||
      (commandAndControl.reason !== undefined && !commandReasons.includes(String(commandAndControl.reason))) ||
      (commander.completionRevision !== undefined && (!Number.isSafeInteger(commander.completionRevision) ||
        (commander.completionRevision as number) < 1)) ||
      (forceField.reason !== undefined && !forceReasons.includes(String(forceField.reason))) ||
      (forceField.actor !== undefined && !actor(forceField.actor)) ||
      (forceField.targetShipId !== undefined && forceField.targetShipId !== null && !targets.includes(String(forceField.targetShipId)))) return null;

  let parsedWarheads: WolfAttackDecisionSummary['enrichedWarheads'];
  if (raw.enrichedWarheads !== undefined) {
    const warheads = record(raw.enrichedWarheads, ['status', 'actors']);
    const warheadActors = warheads ? actors(warheads.actors) : null;
    if (!warheads || !warheadActors || !['pending', 'enriched', 'passed', 'unavailable'].includes(String(warheads.status))) return null;
    parsedWarheads = { status: warheads.status as NonNullable<WolfAttackDecisionSummary['enrichedWarheads']>['status'], actors: warheadActors };
  }

  let parsedRange: WolfAttackDecisionSummary['range'];
  if (raw.range !== undefined) {
    const range = record(raw.range, ['range', 'status', 'actors', 'actionCount', 'selectedActionCount', 'reason']);
    const rangeActors = range ? actors(range.actors) : null;
    const rangeStatuses = ['pending', 'targets-required', 'committed', 'passed', 'unavailable', 'auto-passed'];
    const rangeReasons = ['automatic-progress-pending', 'no-configured-executive-officer', 'no-configured-admiral',
      'no-current-executive-officer', 'no-current-admiral', 'malformed-current-range', 'aegis-in-other-part',
      'lock-holder-not-operator', 'lock-holder-away', 'support-targets-pending'];
    if (!range || !rangeActors || !ranges.includes(String(range.range)) || !rangeStatuses.includes(String(range.status)) ||
        (range.actionCount !== undefined && (!Number.isSafeInteger(range.actionCount) || (range.actionCount as number) < 0)) ||
        (range.selectedActionCount !== undefined && (!Number.isSafeInteger(range.selectedActionCount) ||
          (range.selectedActionCount as number) < 0)) ||
        (range.reason !== undefined && !rangeReasons.includes(String(range.reason)))) return null;
    parsedRange = {
      range: range.range as NonNullable<WolfAttackDecisionSummary['range']>['range'],
      status: range.status as NonNullable<WolfAttackDecisionSummary['range']>['status'],
      actors: rangeActors,
      ...(typeof range.actionCount === 'number' ? { actionCount: range.actionCount } : {}),
      ...(typeof range.selectedActionCount === 'number' ? { selectedActionCount: range.selectedActionCount } : {}),
      ...(range.reason === undefined ? {} : { reason: range.reason as NonNullable<NonNullable<WolfAttackDecisionSummary['range']>['reason']> }),
    };
  }

  let parsedBoarding: WolfAttackDecisionSummary['boarding'];
  if (raw.boarding !== undefined) {
    const boarding = record(raw.boarding, ['status', 'targets', 'reason']);
    const targetEntries = Array.isArray(boarding?.targets) ? boarding!.targets : null;
    if (!boarding || (boarding.status !== 'pending' && boarding.status !== 'resolved') || !targetEntries ||
        (boarding.reason !== undefined && boarding.reason !== 'malformed-combat-roster')) return null;
    const parsedTargets = targetEntries.map((entry) => {
      const target = record(entry, ['targetShipId', 'status', 'actors', 'boardingParties', 'securityTeams', 'reason']);
      const targetActors = target ? actors(target.actors) : null;
      if (!target || !targetActors || !targets.includes(String(target.targetShipId)) ||
          !['pending', 'committed', 'unavailable'].includes(String(target.status)) ||
          !Number.isSafeInteger(target.boardingParties) || (target.boardingParties as number) < 1 ||
          (target.securityTeams !== undefined && (!Number.isSafeInteger(target.securityTeams) ||
            (target.securityTeams as number) < 0)) ||
          (target.reason !== undefined && target.reason !== 'no-current-crew-actor')) return null;
      return {
        targetShipId: target.targetShipId as NonNullable<WolfAttackDecisionSummary['boarding']>['targets'][number]['targetShipId'],
        status: target.status as NonNullable<WolfAttackDecisionSummary['boarding']>['targets'][number]['status'],
        actors: targetActors,
        boardingParties: target.boardingParties as number,
        ...(typeof target.securityTeams === 'number' ? { securityTeams: target.securityTeams } : {}),
        ...(target.reason === undefined ? {} : { reason: 'no-current-crew-actor' as const }),
      };
    });
    if (parsedTargets.some((target) => target === null)) return null;
    parsedBoarding = { status: boarding.status,
      ...(boarding.reason === undefined ? {} : { reason: 'malformed-combat-roster' as const }),
      targets: parsedTargets as NonNullable<WolfAttackDecisionSummary['boarding']>['targets'] };
  }

  return {
    ...(raw.battleSheetOperator === 'executive-officer' || raw.battleSheetOperator === 'admiral'
      ? { battleSheetOperator: raw.battleSheetOperator } : {}),
    commander: {
      status: commander.status as WolfAttackDecisionSummary['commander']['status'], actors: commanderActors,
      ...(commander.reason === undefined ? {} : { reason: commander.reason as NonNullable<WolfAttackDecisionSummary['commander']['reason']> }),
      ...(typeof commander.completionRevision === 'number' ? { completionRevision: commander.completionRevision } : {}),
    },
    commandAndControl: {
      status: commandAndControl.status as WolfAttackDecisionSummary['commandAndControl']['status'], actors: commandActors,
      ...(commandAndControl.reason === undefined ? {} : { reason: commandAndControl.reason as NonNullable<WolfAttackDecisionSummary['commandAndControl']['reason']> }),
    },
    forceField: {
      status: forceField.status as WolfAttackDecisionSummary['forceField']['status'],
      ...(forceField.actor === undefined ? {} : { actor: actor(forceField.actor)! }),
      ...(forceField.reason === undefined ? {} : { reason: forceField.reason as NonNullable<WolfAttackDecisionSummary['forceField']['reason']> }),
      ...(forceField.targetShipId === undefined ? {} : { targetShipId: forceField.targetShipId as Exclude<WolfAttackDecisionSummary['forceField']['targetShipId'], undefined> }),
    },
    ...(parsedWarheads ? { enrichedWarheads: parsedWarheads } : {}),
    ...(parsedRange ? { range: parsedRange } : {}),
    ...(parsedBoarding ? { boarding: parsedBoarding } : {}),
  };
}

function wolfAttackAftermathLedger(value: unknown, turnValue: unknown): WolfAttackAftermathLedger | null {
  const ledger = recordValue(value);
  if (!ledger || !Number.isSafeInteger(turnValue) || Object.keys(ledger).some((key) =>
      !['doctor', 'warriorSalvage', 'scrapClaims'].includes(key))) return null;
  const validText = (item: unknown, max = 160): item is string => typeof item === 'string' &&
    item.length > 0 && item.length <= max && /^[A-Za-z0-9._:-]+$/.test(item);
  const validTime = (item: unknown): item is string => typeof item === 'string' && Number.isFinite(Date.parse(item));
  const exactKeys = (item: RecordValue, keys: readonly string[]) =>
    Object.keys(item).sort().join('|') === [...keys].sort().join('|');
  let doctor: WolfAttackAftermathLedger['doctor'];
  const rawDoctor = ledger.doctor;
  if (rawDoctor !== undefined) {
    const action = recordValue(rawDoctor);
    if (!action || !exactKeys(action, ['action', 'actorUid', 'actorRoleId', 'turn', 'selectedShipIds', 'mitigated', 'committedAt']) ||
        action.action !== 'doctor' || !validText(action.actorUid) || action.actorRoleId !== 'doctor' ||
        action.turn !== turnValue || !validTime(action.committedAt) ||
        !Array.isArray(action.selectedShipIds) || action.selectedShipIds.length < 1 || action.selectedShipIds.length > 8 ||
        action.selectedShipIds.some((shipId) => !validText(shipId) || !/^[a-z0-9-]+$/.test(String(shipId))) ||
        new Set(action.selectedShipIds).size !== action.selectedShipIds.length ||
        !Array.isArray(action.mitigated) || action.mitigated.length !== action.selectedShipIds.length) return null;
    const selectedShipIds = action.selectedShipIds as unknown[];
    const mitigated = action.mitigated.map((raw, index) => {
      const entry = recordValue(raw);
      if (!entry || !exactKeys(entry, ['shipId', 'casualtiesBefore', 'casualtiesAfter', 'casualtiesPrevented', 'foodSpent', 'waterSpent']) ||
          !validText(entry.shipId) || entry.shipId !== selectedShipIds[index]) return undefined;
      const before = nonNegativeInteger(entry.casualtiesBefore);
      const after = nonNegativeInteger(entry.casualtiesAfter);
      const prevented = nonNegativeInteger(entry.casualtiesPrevented);
      const food = nonNegativeInteger(entry.foodSpent);
      const water = nonNegativeInteger(entry.waterSpent);
      if (before === undefined || before < 1 || after !== Math.floor(before / 2) || prevented !== before - after ||
          food !== (index === 0 ? 0 : 3) || water !== (index === 0 ? 0 : 3)) return undefined;
      return { shipId: entry.shipId as string, casualtiesBefore: before, casualtiesAfter: after,
        casualtiesPrevented: prevented, foodSpent: food, waterSpent: water };
    });
    if (mitigated.some((entry) => !entry)) return null;
    doctor = { action: 'doctor', actorUid: action.actorUid, actorRoleId: 'doctor', turn: turnValue as number,
      selectedShipIds: [...selectedShipIds] as string[], mitigated: mitigated as NonNullable<WolfAttackAftermathLedger['doctor']>['mitigated'],
      committedAt: action.committedAt };
  }
  let warriorSalvage: WolfAttackAftermathLedger['warriorSalvage'];
  const rawSalvage = ledger.warriorSalvage;
  if (rawSalvage !== undefined) {
    const action = recordValue(rawSalvage);
    if (!action || !exactKeys(action, ['action', 'actorUid', 'actorRoleId', 'turn', 'hostShipId', 'damageDice', 'materialsGained', 'committedAt']) ||
        action.action !== 'warrior-salvage' || !validText(action.actorUid) || action.actorRoleId !== 'warrior-captain' ||
        action.turn !== turnValue || !validText(action.hostShipId) || !validTime(action.committedAt) ||
        !Array.isArray(action.damageDice) || action.damageDice.some((die) => !Number.isSafeInteger(die) || (die as number) < 1 || (die as number) > 6)) return null;
    const materials = nonNegativeInteger(action.materialsGained);
    if (materials === undefined || materials !== action.damageDice.filter((die) => (die as number) >= 5).length) return null;
    warriorSalvage = { action: 'warrior-salvage', actorUid: action.actorUid, actorRoleId: 'warrior-captain',
      turn: turnValue as number, hostShipId: action.hostShipId, damageDice: [...action.damageDice] as number[],
      materialsGained: materials, committedAt: action.committedAt };
  }
  let scrapClaims: WolfAttackAftermathLedger['scrapClaims'];
  const rawClaims = ledger.scrapClaims;
  if (rawClaims !== undefined) {
    const claims = recordValue(rawClaims);
    if (!claims) return null;
    const parsed: Record<string, NonNullable<WolfAttackAftermathLedger['scrapClaims']>[string]> = {};
    for (const [shipId, rawClaim] of Object.entries(claims)) {
      const claim = recordValue(rawClaim);
      if (!/^[a-z0-9-]+$/.test(shipId) || !claim ||
          !exactKeys(claim, ['shuttleId', 'actorUid', 'actorRoleId', 'requestId', 'scrap', 'committedAt']) ||
          (claim.shuttleId !== 'macaw' && claim.shuttleId !== 'boa') || !validText(claim.actorUid) ||
          claim.actorRoleId !== (claim.shuttleId === 'macaw' ? 'capybara-captain' : 'capybara-recycler') ||
          !validText(claim.requestId) || claim.scrap !== 1 || !validTime(claim.committedAt)) return null;
      parsed[shipId] = { shuttleId: claim.shuttleId, actorUid: claim.actorUid,
        actorRoleId: claim.shuttleId === 'macaw' ? 'capybara-captain' : 'capybara-recycler',
        requestId: claim.requestId, scrap: 1, committedAt: claim.committedAt };
    }
    scrapClaims = parsed;
  }
  return { ...(doctor ? { doctor } : {}), ...(warriorSalvage ? { warriorSalvage } : {}),
    ...(scrapClaims ? { scrapClaims } : {}) };
}

function wolfAttackDeclarationState(value: unknown): WolfAttackDeclarationState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const state = value as Record<string, unknown>;
  const rawCalculationReceipt = state.calculationReceipt;
  const calculationReceipt = typeof rawCalculationReceipt === 'object' && rawCalculationReceipt !== null &&
    !Array.isArray(rawCalculationReceipt)
    ? rawCalculationReceipt as Record<string, unknown>
    : null;
  const stagedTargeting = calculationReceipt?.targeting;
  const stagedComposition = calculationReceipt?.composition;
  const stagedPursuit = calculationReceipt?.pursuitPressure;
  const preTargetRing = calculationReceipt?.targetRing;
  const finalPhase = calculationReceipt?.phase;
  const finalForceField = calculationReceipt?.forceField;
  const pursuit = typeof stagedPursuit === 'object' && stagedPursuit !== null && !Array.isArray(stagedPursuit)
    ? stagedPursuit as Record<string, unknown> : null;
  // #596 review S1: the server records the attacked group's pursuit
  // (`targetGroupId`, `targetGroupValue`); a `groupValues` map is still read.
  const validPursuit = !!pursuit && Number.isSafeInteger(pursuit.navigationRevision) &&
    ((typeof pursuit.targetGroupId === 'string' && pursuit.targetGroupId.length > 0 &&
      Number.isSafeInteger(pursuit.targetGroupValue)) ||
      (typeof pursuit.groupValues === 'object' && pursuit.groupValues !== null && !Array.isArray(pursuit.groupValues)));
  const validStagedCommon = calculationReceipt?.type === 'wolf-combat-calculation-stage' &&
    calculationReceipt.version === 1 && calculationReceipt.turn === state.turn &&
    ['pre-target-force-field', 'targeting', 'long-range', 'medium-range', 'short-range', 'boarding', 'resolved'].includes(String(calculationReceipt.step)) &&
    typeof calculationReceipt.generatedAt === 'string' && Number.isFinite(Date.parse(calculationReceipt.generatedAt)) &&
    validPursuit &&
    typeof stagedComposition === 'object' && stagedComposition !== null && !Array.isArray(stagedComposition) &&
    Array.isArray((stagedComposition as Record<string, unknown>).shipIds) &&
    typeof (stagedComposition as Record<string, unknown>).counts === 'object' &&
    (stagedComposition as Record<string, unknown>).counts !== null &&
    !Array.isArray((stagedComposition as Record<string, unknown>).counts) &&
    Number.isSafeInteger((stagedComposition as Record<string, unknown>).damageCapacity);
  const validPreTargetReceipt = validStagedCommon && calculationReceipt?.step === 'pre-target-force-field' &&
    Array.isArray(preTargetRing) && preTargetRing.length >= 5 &&
    preTargetRing.every((shipId) => typeof shipId === 'string') && new Set(preTargetRing).size === preTargetRing.length &&
    stagedTargeting === undefined;
  const validTargetingReceipt = validStagedCommon && calculationReceipt?.step !== 'pre-target-force-field' &&
    typeof stagedTargeting === 'object' && stagedTargeting !== null && !Array.isArray(stagedTargeting) &&
    Array.isArray((stagedTargeting as Record<string, unknown>).ring) &&
    Array.isArray((stagedTargeting as Record<string, unknown>).rolls) &&
    Array.isArray((stagedTargeting as Record<string, unknown>).modifierOrder);
  const validStagedReceipt = validPreTargetReceipt || validTargetingReceipt;
  const validFinalReceipt = calculationReceipt?.type === 'wolf-combat-calculation' &&
    calculationReceipt.version === 1 && typeof calculationReceipt.requestId === 'string' &&
    calculationReceipt.requestId.length > 0 && typeof finalPhase === 'object' && finalPhase !== null &&
    !Array.isArray(finalPhase) && (finalPhase as Record<string, unknown>).turn === state.turn &&
    ['coordination', 'team'].includes(String((finalPhase as Record<string, unknown>).phase)) &&
    typeof (finalPhase as Record<string, unknown>).serverTime === 'string' &&
    typeof (finalPhase as Record<string, unknown>).deadlineAt === 'string' &&
    typeof (finalPhase as Record<string, unknown>).overrun === 'boolean' &&
    typeof calculationReceipt.targeting === 'object' && calculationReceipt.targeting !== null &&
    !Array.isArray(calculationReceipt.targeting) && Array.isArray(calculationReceipt.ranges) &&
    Array.isArray(calculationReceipt.boarding) && Array.isArray(calculationReceipt.fleetDamage) &&
    typeof finalForceField === 'object' && finalForceField !== null && !Array.isArray(finalForceField) &&
    (finalForceField as Record<string, unknown>).status !== undefined &&
    Number.isSafeInteger((finalForceField as Record<string, unknown>).preventedDamage) &&
    Array.isArray(calculationReceipt.returningInstanceIds);
  const validCalculationReceipt = validStagedReceipt || validFinalReceipt;
  const preparation = wolfAttackPreparation(state.preparation);
  const parkedCraftIds = Array.isArray(state.parkedCraftIds)
    ? state.parkedCraftIds.filter((id): id is string => typeof id === 'string')
    : [];
  const rawLaunchedCraftIds = state.launchedCraftIds === undefined ? [] : state.launchedCraftIds;
  const launchedCraftIds = Array.isArray(rawLaunchedCraftIds)
    ? rawLaunchedCraftIds.filter((id): id is string => typeof id === 'string')
    : [];
  const memberResults = state.memberResults === undefined ? [] : state.memberResults;
  const aftermath = state.aftermath === undefined
    ? undefined : wolfAttackAftermathLedger(state.aftermath, state.turn);
  const forceFieldChoice = state.forceFieldChoice === undefined
    ? undefined
    : parseWolfForceFieldPrivateStatus(state.forceFieldChoice, state.turn, state.revision);
  const parsedDecisionSummary = state.decisionSummary === undefined
    ? undefined
    : wolfAttackDecisionSummary(state.decisionSummary);
  // #596: a newer range reason travels beside the summary, where GM tabs built before it ignore it. It
  // replaces only the general reason, for the same range; anything else leaves the summary as stored.
  const decisionSummary = wolfDecisionSummaryWithRangeNote(parsedDecisionSummary, state.decisionSummaryRangeReason);
  const rangeHold = wolfRangeHold(parsedDecisionSummary, state.decisionSummaryRangeReason);
  const resolutionBlocker = wolfAttackResolutionBlocker(state.resolutionBlocker);
  const boardingSettlement = wolfBoardingSettlementRecord(state.boardingSettlement, state.attackId);
  const supportAssignments = rangeSupportAssignments(state);
  const weaponsFired = aegisWeaponsFired(state.rangeDecisions);
  const pendingAegisReroll = pendingAegisBoardingReroll(state);
  const attackNumber = state.attackNumber === undefined ? 1 : state.attackNumber;
  const previousAttackId = typeof state.previousAttackId === 'string' &&
    /^wolf-attack-[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(state.previousAttackId)
    ? state.previousAttackId : undefined;
  const rawCarryover = state.carryover;
  const carryover = typeof rawCarryover === 'object' && rawCarryover !== null && !Array.isArray(rawCarryover) &&
    typeof (rawCarryover as Record<string, unknown>).sourceAttackId === 'string' &&
    /^wolf-attack-[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test((rawCarryover as Record<string, unknown>).sourceAttackId as string) &&
    Number.isSafeInteger((rawCarryover as Record<string, unknown>).sourceTurn) &&
    Array.isArray((rawCarryover as Record<string, unknown>).sourceInstanceIds) &&
    Array.isArray((rawCarryover as Record<string, unknown>).rosterInstanceIds) &&
    ((rawCarryover as Record<string, unknown>).sourceInstanceIds as unknown[]).every((id) =>
      typeof id === 'string' && /^\d+:wolf-fighter-wing$/.test(id)) &&
    ((rawCarryover as Record<string, unknown>).rosterInstanceIds as unknown[]).every((id) =>
      typeof id === 'string' && /^\d+:wolf-fighter-wing$/.test(id))
    ? {
      sourceAttackId: (rawCarryover as Record<string, unknown>).sourceAttackId as string,
      sourceTurn: (rawCarryover as Record<string, unknown>).sourceTurn as number,
      sourceInstanceIds: [...(rawCarryover as Record<string, unknown>).sourceInstanceIds as string[]],
      rosterInstanceIds: [...(rawCarryover as Record<string, unknown>).rosterInstanceIds as string[]],
    }
    : undefined;
  const validAttackChain = Number.isSafeInteger(attackNumber) &&
    (attackNumber as number) >= 1 && (attackNumber as number) <= 3 &&
    (attackNumber === 1
      ? previousAttackId === undefined && carryover === undefined &&
        state.previousAttackId === undefined && state.carryover === undefined
      : typeof state.previousAttackId === 'string' && previousAttackId !== undefined &&
        carryover !== undefined && carryover.sourceAttackId === previousAttackId &&
        carryover.sourceTurn < (state.turn as number) &&
        carryover.sourceInstanceIds.length === carryover.rosterInstanceIds.length &&
        new Set(carryover.sourceInstanceIds).size === carryover.sourceInstanceIds.length &&
        new Set(carryover.rosterInstanceIds).size === carryover.rosterInstanceIds.length);
  if (
    state.type !== 'wolf-attack-state' ||
    (state.status !== 'declared' && state.status !== 'resolved') ||
    !['targeting', 'long-range', 'medium-range', 'short-range', 'boarding', 'resolved'].includes(String(state.currentStep)) ||
    typeof state.airspaceLocked !== 'boolean' ||
    !Number.isSafeInteger(state.turn) || (state.turn as number) < 1 ||
    !Number.isSafeInteger(state.revision) || (state.revision as number) < 1 ||
    !Number.isSafeInteger(state.preparationRevision) || (state.preparationRevision as number) < 1 ||
    typeof state.deadlineAt !== 'string' || !state.deadlineAt ||
    typeof state.attackId !== 'string' || !state.attackId ||
    !validAttackChain || (state.carryover !== undefined && carryover === undefined) ||
    !preparation || !validCalculationReceipt ||
    (state.forceFieldChoice !== undefined && !forceFieldChoice) ||
    (state.decisionSummary !== undefined && !decisionSummary) ||
    (state.aftermath !== undefined && !aftermath) ||
    !Array.isArray(memberResults) ||
    !Array.isArray(state.parkedCraftIds) || parkedCraftIds.length !== state.parkedCraftIds.length ||
    !Array.isArray(rawLaunchedCraftIds) || launchedCraftIds.length !== rawLaunchedCraftIds.length ||
    new Set(launchedCraftIds).size !== launchedCraftIds.length
  ) return null;
  return {
    status: state.status,
    turn: state.turn as number,
    attackNumber: attackNumber as number,
    ...(previousAttackId ? { previousAttackId } : {}),
    ...(carryover ? { carryover } : {}),
    revision: state.revision as number,
    preparationRevision: state.preparationRevision as number,
    currentStep: state.currentStep as WolfAttackDeclarationState['currentStep'],
    deadlineAt: state.deadlineAt,
    airspaceLocked: state.airspaceLocked,
    ...(state.parkingReleaseCondition === 'normal-movement-reopened'
      ? { parkingReleaseCondition: state.parkingReleaseCondition } : {}),
    parkedCraftIds,
    launchedCraftIds,
    attackId: state.attackId,
    preparation,
    calculationReceipt: calculationReceipt!,
    ...(aftermath ? { aftermath } : {}),
    ...(forceFieldChoice ? { forceFieldChoice } : {}),
    ...(decisionSummary ? { decisionSummary } : {}),
    ...(resolutionBlocker ? { resolutionBlocker } : {}),
    ...(boardingSettlement ? { boardingSettlement } : {}),
    ...(supportAssignments ? { rangeSupportAssignments: supportAssignments } : {}),
    ...(rangeHold ? { rangeHold } : {}),
    ...(weaponsFired ? { aegisWeaponsFired: weaponsFired } : {}),
    memberResults: memberResults as readonly unknown[],
    ...(pendingAegisReroll ? { pendingAegisBoardingReroll: pendingAegisReroll } : {}),
  };
}

/**
 * #596 (596-A3): the AEGIS boarding reroll the attack waits for, read from the
 * server's locked defence and reroll records. Anything malformed reads as no
 * wait, so it never hides the attack.
 */
function pendingAegisBoardingReroll(state: Record<string, unknown>): { lockedDice: number } | undefined {
  if (state.status !== 'declared' || state.currentStep !== 'boarding' || !Array.isArray(state.boardingLockedDefence)) {
    return undefined;
  }
  const aegis = state.boardingLockedDefence.find((entry: unknown) =>
    typeof entry === 'object' && entry !== null && (entry as Record<string, unknown>).target === 'aegis') as
    Record<string, unknown> | undefined;
  const lockedDice = Array.isArray(aegis?.lockedRolls) ? aegis.lockedRolls.length : 0;
  const rerolls = state.boardingRerollChoices;
  const rerolled = typeof rerolls === 'object' && rerolls !== null && (rerolls as Record<string, unknown>).aegis !== undefined;
  return lockedDice > 0 && !rerolled ? { lockedDice } : undefined;
}

/** #596 (0.6.1): the support sources a range may wait on, as the server names them in its note. */
const WOLF_RANGE_WAITING_SOURCE_IDS: readonly WolfRangeWaitingSourceId[] = ['highwall', 'gorgoneion-missile-array',
  'boa', 'fighter-wing-alpha', 'fighter-wing-bravo', 'pdf-escort-fighter-wing', 'maliades'];

/**
 * #596: the note the server sends beside the summary for the same range. A support wait the operator aims
 * ('support-targets-pending') or one support holders still have to choose ('support-choices-pending', with
 * each holder) relabels only the general automatic-progress reason. A cause that holds a pending range (a
 * support record, 0.6.1; the AEGIS maintenance record, a support state or a shared support role, 0.6.2; see
 * `wolfRangeHold`) relabels a pending range with no reason or the general one, never an operator reason that is
 * also true (risk review B4). A malformed or other note changes nothing.
 */
function wolfDecisionSummaryWithRangeNote(
  summary: WolfAttackDecisionSummary | null | undefined,
  rawNote: unknown,
): WolfAttackDecisionSummary | null | undefined {
  const range = summary?.range;
  if (!summary || !range || typeof rawNote !== 'object' || rawNote === null || Array.isArray(rawNote)) return summary;
  const note = rawNote as Record<string, unknown>;
  if (note.range !== range.range) return summary;
  const general = range.reason === 'automatic-progress-pending';
  if (note.reason === 'support-targets-pending' && general) {
    return { ...summary, range: { ...range, reason: 'support-targets-pending' } };
  }
  const hold = wolfRangeHold(summary, rawNote);
  if (hold && (range.reason === undefined || general)) {
    return { ...summary, range: { ...range, reason: hold.reason } };
  }
  if (note.reason !== 'support-choices-pending' || !general || !Array.isArray(note.holders) ||
      note.holders.length === 0) return summary;
  const holders = note.holders.map((holder) => {
    if (typeof holder !== 'object' || holder === null || Array.isArray(holder)) return null;
    const { uid, connected, sourceId } = holder as Record<string, unknown>;
    return typeof uid === 'string' && uid.length > 0 && typeof connected === 'boolean' &&
      WOLF_RANGE_WAITING_SOURCE_IDS.includes(sourceId as WolfRangeWaitingSourceId)
      ? { uid, connected, sourceId: sourceId as WolfRangeWaitingSourceId } : null;
  });
  if (holders.some((holder) => holder === null)) return summary;
  return { ...summary, range: { ...range, reason: 'support-choices-pending',
    supportHolders: holders as { uid: string; connected: boolean; sourceId: WolfRangeWaitingSourceId }[] } };
}

const WOLF_RANGE_SUPPORT_ROLE_IDS: readonly WolfRangeSupportRoleId[] = ['icebreaker-miner', 'capybara-recycler',
  'refinery-124-pdf-colonel', 'dione-engineer', 'gorgoneion-captain'];
const WOLF_RANGE_LAUNCH_SOURCE_IDS = ['fighter-wing-alpha', 'fighter-wing-bravo', 'pdf-escort-fighter-wing',
  'maliades'] as const;
const WOLF_RANGE_CHOICE_SOURCE_IDS = ['highwall', 'gorgoneion-missile-array', 'boa'] as const;
const WOLF_RANGE_HELD_STATE_IDS: readonly WolfRangeHeldStateId[] = ['maliades', 'pdf-escort-fighter-wing',
  'aegis-fighter-wings'];

/**
 * #596 (0.6.2, the 0.6.1 review's N3, B4 and R2-N2): what holds the summary's pending range, or (0.6.3) locked dice
 * an escape record holds, from the server's note. It is read beside any operator reason the summary gives, so the
 * facilitator learns both. A note for another range, for a range that is no longer pending (but for those locked
 * dice), or with a cause or holder that does not read, holds nothing.
 */
function wolfRangeHold(summary: WolfAttackDecisionSummary | null | undefined, rawNote: unknown): WolfRangeHold | undefined {
  const range = summary?.range;
  const note = recordValue(rawNote);
  // Lane risk review N1 (0.6.3): an escape record that does not read also holds locked dice, since their release reads it.
  if (!range || !note || note.range !== range.range || (range.status !== 'pending' &&
      !(range.status === 'targets-required' && note.reason === 'escape-record-unreadable'))) return undefined;
  if (note.reason === 'support-record-unreadable' || note.reason === 'aegis-maintenance-unreadable' ||
      note.reason === 'aegis-damage-unreadable' || note.reason === 'aegis-upgrades-unreadable') {
    return { range: range.range, reason: note.reason };
  }
  // 0.6.3 (#596 item 4): a cause a range collector names by its source.
  if (note.reason === 'support-launch-unrecorded') {
    const sourceId = WOLF_RANGE_LAUNCH_SOURCE_IDS.find((id) => id === note.sourceId);
    return sourceId ? { range: range.range, reason: note.reason, sourceId } : undefined;
  }
  if (note.reason === 'support-custody-missing') {
    return note.sourceId === 'maliades' ? { range: range.range, reason: note.reason, sourceId: 'maliades' } : undefined;
  }
  if (note.reason === 'support-choice-mismatch') {
    const sourceId = WOLF_RANGE_CHOICE_SOURCE_IDS.find((id) => id === note.sourceId);
    return sourceId ? { range: range.range, reason: note.reason, sourceId } : undefined;
  }
  if (note.reason === 'support-state-unreadable') {
    return WOLF_RANGE_HELD_STATE_IDS.includes(note.sourceId as WolfRangeHeldStateId)
      ? { range: range.range, reason: note.reason, sourceId: note.sourceId as WolfRangeHeldStateId } : undefined;
  }
  // 0.6.3 (release security review N1): each player whose escape record does not read, at least one.
  const escape = note.reason === 'escape-record-unreadable';
  if ((!escape && (note.reason !== 'support-holder-ambiguous' ||
      !WOLF_RANGE_SUPPORT_ROLE_IDS.includes(note.roleId as WolfRangeSupportRoleId))) ||
      !Array.isArray(note.holders) || note.holders.length < (escape ? 1 : 2)) return undefined;
  const holders = note.holders.map((holder) => {
    const entry = recordValue(holder);
    return entry && typeof entry.uid === 'string' && entry.uid.length > 0 && typeof entry.connected === 'boolean'
      ? { uid: entry.uid, connected: entry.connected } : null;
  });
  if (holders.some((holder) => holder === null)) return undefined;
  if (escape) {
    return { range: range.range, reason: 'escape-record-unreadable', holders: holders as { uid: string; connected: boolean }[] };
  }
  return { range: range.range, reason: 'support-holder-ambiguous', roleId: note.roleId as WolfRangeSupportRoleId,
    holders: holders as { uid: string; connected: boolean }[] };
}

/**
 * #596 (range-wait review N3): committed support at the current range whose
 * hits the Battle Sheet operator assigns, read from the server's choice records
 * as its range bundles read them (functions/src/index.ts, wolfEscortRange.ts):
 * a used Highwall Cannon or Gorgoneion Missile Array at any range, and the
 * fighters each AEGIS wing or the PDF Escort Wing sends in at Short Range.
 * Fixed-target support (Boa, Medium Range fighter attacks, Maliades) needs no
 * assignment. Anything malformed reads as none, so it never hides the attack.
 */
function rangeSupportAssignments(state: Record<string, unknown>): WolfRangeAssignedSupportSourceId[] | undefined {
  const step = state.currentStep;
  if (state.status !== 'declared' || (step !== 'long-range' && step !== 'medium-range' && step !== 'short-range')) {
    return undefined;
  }
  const byRange = (field: unknown): Record<string, unknown> => {
    const all = typeof field === 'object' && field !== null && !Array.isArray(field)
      ? (field as Record<string, unknown>)[step] : undefined;
    return typeof all === 'object' && all !== null && !Array.isArray(all) ? all as Record<string, unknown> : {};
  };
  const entry = (records: Record<string, unknown>, key: string): Record<string, unknown> | undefined => {
    const value = records[key];
    return typeof value === 'object' && value !== null && !Array.isArray(value) &&
      (value as Record<string, unknown>).status === 'committed' ? value as Record<string, unknown> : undefined;
  };
  const sentFighters = (value: Record<string, unknown> | undefined) =>
    Array.isArray(value?.fighterIndexes) && value.fighterIndexes.length > 0;
  const support = byRange(state.rangeSupportChoices);
  const fighters = step === 'short-range' ? byRange(state.fighterRangeChoices) : {};
  const escorts = step === 'short-range' ? byRange(state.escortRangeChoices) : {};
  const sources: WolfRangeAssignedSupportSourceId[] = [
    ...(['highwall', 'gorgoneion-missile-array'] as const).filter((sourceId) => entry(support, sourceId)?.choice === 'used'),
    ...(sentFighters(entry(fighters, 'fighter-wing-alpha')) ? ['aegis-alpha-wing' as const] : []),
    ...(sentFighters(entry(fighters, 'fighter-wing-bravo')) ? ['aegis-bravo-wing' as const] : []),
    ...(sentFighters(entry(escorts, 'pdf-escort-fighter-wing')) ? ['pdf-escort-wing' as const] : []),
  ];
  return sources.length > 0 ? sources : undefined;
}

/**
 * #596 (range-wait re-check R-N3): each committed range where the AEGIS weapons
 * fired, read from the server's range decision: its AEGIS weapon actions and the
 * hits their locked dice scored (a fixed-damage weapon locks as one hit). Other
 * sources' dice count for nothing here. A malformed decision reads as no entry,
 * so it never hides the attack.
 */
function aegisWeaponsFired(value: unknown): { range: WolfAttackRange; hits: number }[] | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const decisions = value as Record<string, unknown>;
  const fired = (['long-range', 'medium-range', 'short-range'] as const).flatMap((range) => {
    const decision = decisions[range];
    if (typeof decision !== 'object' || decision === null || Array.isArray(decision)) return [];
    const { status, weaponActionIds, lock } = decision as Record<string, unknown>;
    const dice = typeof lock === 'object' && lock !== null ? (lock as Record<string, unknown>).dice : undefined;
    if (status !== 'committed' || !Array.isArray(weaponActionIds) || weaponActionIds.length === 0 ||
        !weaponActionIds.every((id) => typeof id === 'string') || !Array.isArray(dice)) return [];
    let hits = 0;
    for (const roll of dice) {
      if (typeof roll !== 'object' || roll === null) return [];
      const { actionId, successes } = roll as Record<string, unknown>;
      if (typeof actionId !== 'string' || !weaponActionIds.includes(actionId)) continue;
      if (!Number.isSafeInteger(successes) || (successes as number) < 0) return [];
      hits += successes as number;
    }
    return [{ range, hits }];
  });
  return fired.length > 0 ? fired : undefined;
}

/** #611: the server's private record of why an automatic attack step is held. */
function wolfAttackResolutionBlocker(value: unknown): WolfAttackResolutionBlocker | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (!Number.isSafeInteger(raw.revision) || !Number.isSafeInteger(raw.turn) ||
      typeof raw.message !== 'string' || !raw.message) return undefined;
  const settlementTargets = wolfBoardingSettlementTargets(raw.settlementTargets);
  return {
    revision: raw.revision as number,
    turn: raw.turn as number,
    ...(raw.step === 'targeting' || raw.step === 'boarding' ? { step: raw.step } : {}),
    message: raw.message,
    ...(typeof raw.remedy === 'string' && raw.remedy ? { remedy: raw.remedy } : {}),
    ...(raw.cause === 'boarding-stored-record' && settlementTargets ? { cause: raw.cause, settlementTargets } : {}),
  };
}

/** #596 (596-A9): the boarded ships a settleable boarding hold names, or undefined when they do not read. */
function wolfBoardingSettlementTargets(value: unknown): WolfBoardingSettlementTarget[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return undefined;
  const targets: WolfBoardingSettlementTarget[] = [];
  for (const entry of value) {
    const raw = recordValue(entry);
    const shipId = raw ? parseEntityId('vessel', raw.targetShipId) : undefined;
    if (!raw || !shipId || !VESSEL_CATALOG_IDS.has(shipId) || !Number.isSafeInteger(raw.boardingParties) ||
        (raw.boardingParties as number) < 1 || (raw.boardingParties as number) > 99 ||
        !Array.isArray(raw.craftIds) || raw.craftIds.some((id) => typeof id !== 'string' || !SHUTTLE_CATALOG_IDS.has(id))) {
      return undefined;
    }
    // #596 round 2 (review MF2, MF3): the ship, then each offered craft in order, with counts and bounds that read.
    const holders = Array.isArray(raw.holders) ? raw.holders.map(wolfBoardingSettlementHolder) : [];
    const craftIds = raw.craftIds as string[];
    if (holders.length !== craftIds.length + 1 || holders.some((holder, index) => !holder ||
        holder.kind !== (index === 0 ? 'ship' : 'craft') || holder.id !== (index === 0 ? shipId : craftIds[index - 1]))) {
      return undefined;
    }
    targets.push({ targetShipId: shipId, boardingParties: raw.boardingParties as number,
      craftIds: [...craftIds], holders: holders as WolfBoardingSettlementHolder[] });
  }
  return targets;
}

/** A whole count, or null where the server recorded it as unreadable; undefined when it does not read. */
function settlementCount(value: unknown): number | null | undefined {
  if (value === null) return null;
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 999 ? value as number : undefined;
}

/** #596 round 2 (review MF2, MF3): one holder of a settlement offer, or undefined when it does not read. */
function wolfBoardingSettlementHolder(value: unknown): WolfBoardingSettlementHolder | undefined {
  const raw = recordValue(value);
  if (!raw || (raw.kind !== 'ship' && raw.kind !== 'craft') || typeof raw.id !== 'string') return undefined;
  const teamsNow = settlementCount(raw.teamsNow);
  const committed = settlementCount(raw.committed);
  const allReturned = settlementCount(raw.allReturned);
  const { min, max } = raw;
  if (teamsNow === undefined || committed === undefined || allReturned === undefined ||
      !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || (min as number) < 0 ||
      (min as number) > (max as number) || (max as number) > 99 || typeof raw.bounded !== 'boolean') return undefined;
  return { kind: raw.kind, id: raw.id, teamsNow, committed, min: min as number, max: max as number, allReturned,
    bounded: raw.bounded };
}

/** #596 round 2 (review S2): the stored table settlement of this attack's boarding, or undefined. */
function wolfBoardingSettlementRecord(value: unknown, attackId: unknown): WolfBoardingSettlementRecord | undefined {
  const raw = recordValue(value);
  if (!raw || raw.type !== 'wolf-boarding-settlement' || raw.attackId !== attackId || typeof raw.attackId !== 'string' ||
      !Number.isSafeInteger(raw.turn) || typeof raw.actorUid !== 'string' || typeof raw.reason !== 'string' ||
      typeof raw.settledAt !== 'string' || typeof raw.replacedHeldDraw !== 'boolean' ||
      !Array.isArray(raw.targets) || raw.targets.length < 1 || raw.targets.length > 8) return undefined;
  const targets: Array<WolfBoardingSettlementRecord['targets'][number]> = [];
  for (const entry of raw.targets) {
    const target = recordValue(entry);
    const shipId = target ? parseEntityId('vessel', target.targetShipId) : undefined;
    if (!target || !shipId || !Array.isArray(target.craft) || typeof target.militiaLeaderKilled !== 'boolean' ||
        ![target.boardingParties, target.survivingBoardingParties, target.damage]
          .every((count) => Number.isSafeInteger(count) && (count as number) >= 0)) return undefined;
    const holders: Array<WolfBoardingSettlementRecord['targets'][number]['holders'][number]> = [];
    for (const [kind, id, holder] of [['ship', shipId, target] as const,
      ...(target.craft as unknown[]).map((craft) => ['craft', recordValue(craft)?.shuttleId, recordValue(craft)] as const)]) {
      const committed = settlementCount(holder?.securityTeamsCommitted);
      const before = settlementCount(holder?.securityTeamsAllReturned);
      const after = settlementCount(holder?.securityTeamsAfter);
      if (!holder || typeof id !== 'string' || (kind === 'craft' && !SHUTTLE_CATALOG_IDS.has(id)) ||
          committed === undefined || before === undefined || after === undefined || after === null ||
          typeof holder.securityTeamsBounded !== 'boolean') return undefined;
      holders.push({ kind, id, committed, before, after, bounded: holder.securityTeamsBounded });
    }
    targets.push({ targetShipId: shipId, boardingParties: target.boardingParties as number,
      survivingBoardingParties: target.survivingBoardingParties as number, damage: target.damage as number,
      militiaLeaderKilled: target.militiaLeaderKilled, holders });
  }
  return { attackId: raw.attackId, turn: raw.turn as number, actorUid: raw.actorUid, reason: raw.reason,
    settledAt: raw.settledAt, replacedHeldDraw: raw.replacedHeldDraw, targets };
}

function parseWolfForceFieldPrivateStatus(
  value: unknown,
  turnValue: unknown,
  revisionValue: unknown,
): WolfForceFieldPrivateStatus | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value) ||
      !Number.isSafeInteger(turnValue) || !Number.isSafeInteger(revisionValue)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'turn', 'revision', 'configuredCaptainUid', 'hostShipId', 'dockingRevision', 'fleetGroupId',
    'targetShipId', 'actorUid', 'requestId', 'committedAt', 'unavailableReason', 'determinedAt',
  ]);
  const targetIds = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124', 'capybara'];
  const reasons = ['no-current-captain', 'ambiguous-current-captain', 'gorgoneion-not-admitted',
    'projector-not-ready', 'captain-berth-unavailable'];
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.turn !== turnValue ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      (raw.revision as number) > (revisionValue as number) ||
      (raw.status !== 'pending' && raw.status !== 'selected' && raw.status !== 'passed' && raw.status !== 'unavailable')) return null;
  const optionalStringFields = ['configuredCaptainUid', 'hostShipId', 'fleetGroupId', 'actorUid', 'requestId',
    'committedAt', 'determinedAt'];
  if (optionalStringFields.some((key) => raw[key] !== undefined &&
      (typeof raw[key] !== 'string' || raw[key] === '')) ||
      (raw.dockingRevision !== undefined && (!Number.isSafeInteger(raw.dockingRevision) || (raw.dockingRevision as number) < 1)) ||
      (raw.targetShipId !== undefined && raw.targetShipId !== null && !targetIds.includes(String(raw.targetShipId)))) return null;
  if (raw.status === 'pending' && (typeof raw.configuredCaptainUid !== 'string' ||
      typeof raw.hostShipId !== 'string' || !Number.isSafeInteger(raw.dockingRevision) ||
      typeof raw.fleetGroupId !== 'string' || raw.targetShipId !== undefined || raw.actorUid !== undefined ||
      raw.requestId !== undefined || raw.committedAt !== undefined)) return null;
  if ((raw.status === 'selected' || raw.status === 'passed') &&
      (typeof raw.configuredCaptainUid !== 'string' || typeof raw.hostShipId !== 'string' ||
       !Number.isSafeInteger(raw.dockingRevision) || typeof raw.fleetGroupId !== 'string' ||
       typeof raw.actorUid !== 'string' || typeof raw.requestId !== 'string' ||
       typeof raw.committedAt !== 'string' || !Number.isFinite(Date.parse(raw.committedAt)) ||
       (raw.status === 'selected' && (typeof raw.targetShipId !== 'string' || !targetIds.includes(raw.targetShipId))) ||
       (raw.status === 'passed' && raw.targetShipId !== null))) return null;
  if (raw.status === 'unavailable' && (!reasons.includes(String(raw.unavailableReason)) ||
      typeof raw.determinedAt !== 'string' || !Number.isFinite(Date.parse(raw.determinedAt)))) return null;
  return {
    status: raw.status as WolfForceFieldPrivateStatus['status'], turn: raw.turn as number,
    revision: raw.revision as number,
    ...(typeof raw.configuredCaptainUid === 'string' ? { configuredCaptainUid: raw.configuredCaptainUid } : {}),
    ...(typeof raw.hostShipId === 'string' ? { hostShipId: raw.hostShipId } : {}),
    ...(typeof raw.dockingRevision === 'number' ? { dockingRevision: raw.dockingRevision } : {}),
    ...(typeof raw.fleetGroupId === 'string' ? { fleetGroupId: raw.fleetGroupId } : {}),
    ...(raw.targetShipId === null || typeof raw.targetShipId === 'string'
      ? { targetShipId: raw.targetShipId as Exclude<WolfForceFieldPrivateStatus['targetShipId'], undefined> } : {}),
    ...(typeof raw.actorUid === 'string' ? { actorUid: raw.actorUid } : {}),
    ...(typeof raw.requestId === 'string' ? { requestId: raw.requestId } : {}),
    ...(typeof raw.committedAt === 'string' ? { committedAt: raw.committedAt } : {}),
    ...(reasons.includes(String(raw.unavailableReason))
      ? { unavailableReason: raw.unavailableReason as NonNullable<WolfForceFieldPrivateStatus['unavailableReason']> } : {}),
    ...(typeof raw.determinedAt === 'string' ? { determinedAt: raw.determinedAt } : {}),
  };
}

function shipNavigationLogs(value: unknown): ShipNavigationLogs {
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).map((shipId) => [
    shipId,
    Array.isArray(stored[shipId])
      ? stored[shipId].flatMap((entry) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
        const raw = entry as Record<string, unknown>;
        const id = parseEntityId('event', raw.id);
        const entryShipId = parseEntityId('vessel', raw.shipId);
        const subjectShipId = raw.subjectShipId === undefined
          ? undefined
          : parseEntityId('vessel', raw.subjectShipId);
        const occurredAtValue = raw.occurredAt;
        const occurredAt = occurredAtValue && typeof (occurredAtValue as { toDate?: unknown }).toDate === 'function'
          ? iso(occurredAtValue)
          : typeof occurredAtValue === 'string' ? occurredAtValue : undefined;
        if (!id || !entryShipId || entryShipId !== shipId ||
            (raw.subjectShipId !== undefined && !subjectShipId) ||
            (raw.type !== 'self-jump' && raw.type !== 'ship-jump-away' && raw.type !== 'ship-jump-arrival') ||
            typeof raw.origin !== 'string' || typeof raw.destination !== 'string' ||
            !occurredAt || typeof raw.stardate !== 'string') return [];
        return [{
          id,
          shipId: entryShipId,
          type: raw.type,
          origin: raw.origin,
          destination: raw.destination,
          ...(subjectShipId ? { subjectShipId } : {}),
          ...(typeof raw.subjectShipName === 'string' ? { subjectShipName: raw.subjectShipName } : {}),
          ...(typeof raw.navigationalError === 'boolean' ? { navigationalError: raw.navigationalError } : {}),
          occurredAt,
          stardate: raw.stardate,
        } satisfies ShipNavigationLogEntry];
      })
      : [],
  ])) as ShipNavigationLogs;
}

function systemHistoryEvent(value: unknown): SystemHistoryEvent | undefined {
  const raw = recordValue(value);
  const occurredAtValue = raw?.occurredAt;
  const occurredAt = occurredAtValue && typeof (occurredAtValue as { toDate?: unknown }).toDate === 'function'
    ? iso(occurredAtValue)
    : typeof occurredAtValue === 'string' ? occurredAtValue : undefined;
  if (!raw || typeof raw.id !== 'string' || !raw.id || !occurredAt) return undefined;
  return { id: raw.id, occurredAt };
}

function systemHistoryEvents(value: unknown): readonly SystemHistoryEvent[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((candidate) => {
    const event = systemHistoryEvent(candidate);
    if (!event || seen.has(event.id)) return [];
    seen.add(event.id);
    return [event];
  });
}

function candidateDiscovery(value: unknown): SystemHistoryEntry['candidateDiscovery'] | undefined {
  const raw = recordValue(value);
  const event = systemHistoryEvent(value);
  let validTimestamp = false;
  try {
    validTimestamp = new Date(event?.occurredAt ?? '').toISOString() === event?.occurredAt;
  } catch {
    validTimestamp = false;
  }
  if (!raw || !event || !validTimestamp || Object.keys(raw).length !== 5 ||
      !['id', 'occurredAt', 'code', 'title', 'source'].every((key) => key in raw) ||
      (raw.code !== 'N' && raw.code !== 'O' && raw.code !== 'P') ||
      typeof raw.title !== 'string' || raw.title.length === 0 || raw.title.length > 160 ||
      raw.title.trim() !== raw.title ||
      (raw.source !== 'arrival' && raw.source !== 'scout')) return undefined;
  return { ...event, code: raw.code, title: raw.title, source: raw.source };
}

function systemHistoryEntry(value: unknown, coordinate: string): SystemHistoryEntry | undefined {
  const raw = recordValue(value);
  if (!raw || raw.coordinate !== coordinate || !/^\d{4}$/.test(coordinate)) return undefined;
  const discovery = raw.discovery === undefined ? undefined : systemHistoryEvent(raw.discovery);
  const foundCandidate = raw.candidateDiscovery === undefined
    ? undefined : candidateDiscovery(raw.candidateDiscovery);
  if (raw.discovery !== undefined && !discovery) return undefined;
  if (raw.candidateDiscovery !== undefined && !foundCandidate) return undefined;
  return {
    coordinate,
    ...(discovery ? { discovery } : {}),
    ...(foundCandidate ? { candidateDiscovery: foundCandidate } : {}),
    attempts: systemHistoryEvents(raw.attempts),
    hazards: systemHistoryEvents(raw.hazards),
    rewards: systemHistoryEvents(raw.rewards),
    clearedThreats: systemHistoryEvents(raw.clearedThreats),
    candidateProgress: systemHistoryEvents(raw.candidateProgress),
  };
}

function systemHistoryForShip(value: unknown): SystemHistoryForShip | undefined {
  const raw = recordValue(value);
  if (!raw) return undefined;
  const entries = Object.fromEntries(Object.entries(raw).flatMap(([coordinate, candidate]) => {
    const parsed = systemHistoryEntry(candidate, coordinate);
    return parsed ? [[coordinate, parsed]] : [];
  }));
  return Object.keys(entries).length > 0 ? entries : undefined;
}

function systemHistory(value: unknown): SystemHistory | undefined {
  const raw = recordValue(value);
  if (!raw) return undefined;
  const histories = Object.fromEntries(Object.entries(raw).flatMap(([shipId, candidate]) => {
    const parsed = systemHistoryForShip(candidate);
    return parsed ? [[shipId, parsed]] : [];
  }));
  return Object.keys(histories).length > 0 ? histories : undefined;
}

function playerDiscoveryProjection(value: unknown): PlayerDiscoveryProjection | undefined {
  const raw = recordValue(value);
  const missionCommittedCraftIds = raw?.missionCommittedCraftIds;
  if (missionCommittedCraftIds !== undefined && (!Array.isArray(missionCommittedCraftIds) ||
      missionCommittedCraftIds.length > 64 ||
      missionCommittedCraftIds.some(id => parseEntityId('shuttle', id) === undefined) ||
      new Set(missionCommittedCraftIds).size !== missionCommittedCraftIds.length)) return undefined;
  const groupId = parseEntityId('group', raw?.groupId);
  const fleetGroupVesselIds = Array.isArray(raw?.fleetGroupVesselIds)
    ? raw.fleetGroupVesselIds.map((shipId) => parseEntityId('vessel', shipId))
    : [];
  const shipId = raw?.shipId === undefined ? undefined : parseEntityId('vessel', raw.shipId);
  const revision = nonNegativeInteger(raw?.revision);
  const currentCoordinate = typeof raw?.currentCoordinate === 'string' ? raw.currentCoordinate : undefined;
  const knownCoordinates = Array.isArray(raw?.knownCoordinates)
    ? raw.knownCoordinates.filter((coordinate): coordinate is string => typeof coordinate === 'string')
    : [];
  const knownSystemsRaw = recordValue(raw?.knownSystems);
  const knownSystems = Object.fromEntries(Object.entries(knownSystemsRaw ?? {}).flatMap(([systemId, coordinate]) =>
    typeof coordinate === 'string' ? [[systemId, coordinate]] : []));
  if (!groupId || revision === undefined || (raw?.shipId !== undefined && !shipId) ||
      fleetGroupVesselIds.some((vesselId) => vesselId === undefined) ||
      new Set(fleetGroupVesselIds).size !== fleetGroupVesselIds.length) return undefined;
  const logs = shipNavigationLogs(raw?.navigationLogs === undefined
    ? {}
    : { [shipId ?? 'unknown']: raw.navigationLogs });
  const ownHistory = systemHistoryForShip(raw?.systemHistory);
  const projectedPursuitValue = nonNegativeInteger(raw?.pursuitValue);
  const pursuitChange = pursuitChangeValue(raw?.pursuitChange);
  const emergencyJumpDestinations = emergencyJumpDestinationsValue(raw?.emergencyJumpDestinations);
  const candidateReveals = raw?.candidateReveals === undefined
    ? undefined
    : candidateRevealValues(raw.candidateReveals);
  if (raw?.candidateReveals !== undefined && candidateReveals === undefined) return undefined;
  return {
    groupId,
    ...(missionCommittedCraftIds !== undefined ? { missionCommittedCraftIds: missionCommittedCraftIds as string[] } : {}),
    fleetGroupVesselIds: fleetGroupVesselIds as string[],
    ...(shipId ? { shipId } : {}),
    ...(currentCoordinate ? { currentCoordinate } : {}),
    knownCoordinates,
    knownSystems,
    pursuitDistance: nonNegativeInteger(raw?.pursuitDistance) ?? 0,
    ...(projectedPursuitValue !== undefined && projectedPursuitValue <= 10
      ? { pursuitValue: projectedPursuitValue }
      : {}),
    ...(pursuitChange && pursuitChange.scoreAfter === projectedPursuitValue ? { pursuitChange } : {}),
    ...(raw?.pursuitSiteRule === 'holds' || raw?.pursuitSiteRule === 'no-reduction'
      ? { pursuitSiteRule: raw.pursuitSiteRule }
      : {}),
    ...(emergencyJumpDestinations ? { emergencyJumpDestinations } : {}),
    navigationLogs: shipId ? logs[shipId] ?? [] : [],
    ...(ownHistory ? { systemHistory: ownHistory } : {}),
    ...(candidateReveals !== undefined ? { candidateReveals } : {}),
    revision,
  };
}

/** #665: well-formed emergency destinations only; undefined when none is left. */
function emergencyJumpDestinationsValue(value: unknown): EmergencyJumpDestination[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const destinations = value.flatMap((entry) => {
    const raw = recordValue(entry);
    if (!raw || Object.keys(raw).some((key) => key !== 'coordinate' && key !== 'pursuitValue') ||
        typeof raw.coordinate !== 'string' || !STAR_CHART_COORDINATES.includes(raw.coordinate) ||
        !Number.isSafeInteger(raw.pursuitValue) || (raw.pursuitValue as number) < 0 ||
        (raw.pursuitValue as number) > 10) return [];
    return [{ coordinate: raw.coordinate, pursuitValue: raw.pursuitValue as number }];
  });
  return destinations.length > 0 ? destinations : undefined;
}

/** Table parity C1: the own part's pursuit receipt; anything malformed shows no receipt. */
function pursuitChangeValue(value: unknown): PursuitGroupChange | undefined {
  const raw = recordValue(value);
  if (!raw) return undefined;
  const allowed = new Set(['cause', 'scoreBefore', 'scoreAfter', 'distanceBefore', 'distanceAfter', 'cycleRise',
    'hold', 'shipLeftPlay', 'levelFivePlanet']);
  const score = (field: unknown) => Number.isSafeInteger(field) && (field as number) >= 0 && (field as number) <= 10;
  const distance = (field: unknown) => Number.isSafeInteger(field) && (field as number) >= 0 && (field as number) <= 99;
  if (Object.keys(raw).some((key) => !allowed.has(key)) ||
      (raw.cause !== 'cycle' && raw.cause !== 'jump' && raw.cause !== 'split') ||
      !score(raw.scoreBefore) || !score(raw.scoreAfter) || !distance(raw.distanceBefore) ||
      !distance(raw.distanceAfter) || (raw.cycleRise !== 0 && raw.cycleRise !== 2) ||
      (raw.hold !== undefined && raw.hold !== 'ion-nebula' && raw.hold !== 'no-ship-in-play') ||
      (raw.shipLeftPlay !== undefined && raw.shipLeftPlay !== true) ||
      (raw.levelFivePlanet !== undefined && raw.levelFivePlanet !== true)) return undefined;
  return {
    cause: raw.cause, scoreBefore: raw.scoreBefore as number, scoreAfter: raw.scoreAfter as number,
    distanceBefore: raw.distanceBefore as number, distanceAfter: raw.distanceAfter as number,
    cycleRise: raw.cycleRise as 0 | 2,
    ...(raw.hold !== undefined ? { hold: raw.hold } : {}),
    ...(raw.shipLeftPlay === true ? { shipLeftPlay: true as const } : {}),
    ...(raw.levelFivePlanet === true ? { levelFivePlanet: true as const } : {}),
  };
}

function candidateRevealValues(value: unknown): readonly CandidateReveal[] | undefined {
  if (!Array.isArray(value) || value.length > 3) return undefined;
  const seen = new Set<string>();
  const valid = value.every((entry) => {
    const raw = recordValue(entry);
    if (!raw || Object.keys(raw).length !== 2 ||
        (raw.code !== 'N' && raw.code !== 'O' && raw.code !== 'P') ||
        typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.length > 120 ||
        seen.has(raw.code)) return false;
    seen.add(raw.code);
    return true;
  });
  return valid ? value as readonly CandidateReveal[] : undefined;
}

function organiserSiteProjection(value: unknown): OrganiserSiteProjection | undefined {
  const raw = recordValue(value);
  if (!raw || typeof raw.code !== 'string' || typeof raw.name !== 'string' ||
      typeof raw.candidate !== 'boolean' || typeof raw.summary !== 'string') return undefined;
  return { code: raw.code, name: raw.name, candidate: raw.candidate, summary: raw.summary };
}

export type GmDiscoveryProjection = Pick<GameSession,
  'shipGalacticCoordinates' | 'shipNavigationLogs' | 'organiserSites' | 'organiserSystems' |
  'organiserSystemHistory' | 'pursuitDistances' | 'pursuitGroups' | 'shipFleetGroupIds' |
  'candidatePlanCheckpoint' | 'pursuitEmergencyWindowAuthority' | 'pursuitPartReceipts' |
  'pursuitEmergencyDestinations'> & {
    /** Current server navigation revision used by authoritative facilitator reads. */
    readonly navigationRevision?: number;
    readonly voyage33Movement?: Voyage33MovementState;
    /** Internal indication that this callback contains a complete current Voyage view. */
    readonly voyage33MovementAuthority?: 'current' | 'omitted';
  };

function gmDiscoveryProjection(value: unknown, expectedSessionId: string): GmDiscoveryProjection | undefined {
  const raw = recordValue(value);
  const parsedDocumentSessionId = raw?.sessionId === undefined
    ? expectedSessionId
    : parseEntityId('session', raw.sessionId);
  if (!raw || parsedDocumentSessionId !== expectedSessionId) return undefined;

  const rawMovementPresent = Object.hasOwn(raw, 'voyage33Movement');
  const rawMovementSessionIdPresent = Object.hasOwn(raw, 'voyage33MovementSessionId');
  const movementSessionId = rawMovementSessionIdPresent
    ? parseEntityId('session', raw.voyage33MovementSessionId)
    : undefined;
  const movementState = rawMovementPresent
    ? parseVoyage33MovementState(raw.voyage33Movement)
    : undefined;
  if ((rawMovementPresent && (!movementState || movementSessionId !== expectedSessionId)) ||
      (rawMovementSessionIdPresent && movementSessionId !== expectedSessionId)) return undefined;

  const completeMovementView = !!recordValue(raw.shipGalacticCoordinates) &&
    !!recordValue(raw.shipNavigationLogs) && !!recordValue(raw.knownSystems) &&
    !!recordValue(raw.organiserSites) && !!recordValue(raw.pursuitDistances) &&
    !!recordValue(raw.pursuitGroups) && !!recordValue(raw.shipFleetGroupIds) &&
    nonNegativeInteger(raw.revision) !== undefined;
  if ((rawMovementPresent || rawMovementSessionIdPresent) && !completeMovementView) return undefined;
  const voyage33MovementAuthority = rawMovementPresent || rawMovementSessionIdPresent || completeMovementView
    ? 'current' as const
    : 'omitted' as const;

  const parsedSystemHistory = systemHistory(raw.systemHistory);
  const parsedCandidatePlanCheckpoint = candidatePlanCheckpoint(raw.candidatePlanCheckpoint);
  const emergencyWindowAuthority = pursuitEmergencyWindowAuthority(raw.pursuitEmergencyWindow);
  const sitesRaw = recordValue(raw.organiserSites);
  const organiserSites = Object.fromEntries(Object.entries(sitesRaw ?? {}).flatMap(([coordinate, site]) => {
    const parsed = organiserSiteProjection(site);
    return parsed ? [[coordinate, parsed]] : [];
  }));
  const shipFleetGroupIds = Object.fromEntries(Object.entries(recordValue(raw.shipFleetGroupIds) ?? {}).flatMap(
    ([shipId, groupId]) => {
      const parsedShipId = parseEntityId('vessel', shipId);
      const parsedGroupId = parseEntityId('group', groupId);
      return parsedShipId && parsedGroupId ? [[parsedShipId, parsedGroupId]] : [];
    },
  ));
  // #620: each part's last pursuit recalculation, for the facilitator only.
  const pursuitPartReceipts = Object.fromEntries(Object.entries(recordValue(raw.pursuitPartReceipts) ?? {}).flatMap(
    ([groupId, change]) => {
      const parsed = /^fleet-[1-9][0-9]*$/.test(groupId) ? pursuitChangeValue(change) : undefined;
      return parsed ? [[groupId, parsed]] : [];
    },
  ));
  // #665: each caught ship's emergency destinations, for the facilitator only.
  const pursuitEmergencyDestinations = Object.fromEntries(Object.entries(
    recordValue(raw.pursuitEmergencyDestinations) ?? {}).flatMap(([shipId, destinations]) => {
    const parsedShipId = isFleetShipId(shipId) ? shipId : undefined;
    const parsed = emergencyJumpDestinationsValue(destinations);
    return parsedShipId && parsed ? [[parsedShipId, parsed]] : [];
  }));
  const navigationRevision = nonNegativeInteger(raw.revision);
  return {
    ...(navigationRevision !== undefined ? { navigationRevision } : {}),
    shipGalacticCoordinates: shipGalacticCoordinates(raw.shipGalacticCoordinates),
    shipNavigationLogs: shipNavigationLogs(raw.shipNavigationLogs),
    organiserSites,
    organiserSystems: Object.fromEntries(Object.entries(recordValue(raw.knownSystems) ?? {}).flatMap(([systemId, coordinate]) =>
      typeof coordinate === 'string' ? [[systemId, coordinate]] : [])),
    ...(parsedSystemHistory ? { organiserSystemHistory: parsedSystemHistory } : {}),
    pursuitDistances: Object.fromEntries(Object.entries(recordValue(raw.pursuitDistances) ?? {}).flatMap(([shipId, distance]) => {
      const parsed = nonNegativeInteger(distance);
      return parsed === undefined ? [] : [[shipId, parsed]];
    })),
    pursuitGroups: pursuitGroups(raw.pursuitGroups),
    shipFleetGroupIds,
    ...(parsedCandidatePlanCheckpoint ? { candidatePlanCheckpoint: parsedCandidatePlanCheckpoint } : {}),
    ...(emergencyWindowAuthority ? {
      pursuitEmergencyWindowAuthority: emergencyWindowAuthority,
    } : {}),
    ...(Object.keys(pursuitPartReceipts).length > 0 ? { pursuitPartReceipts } : {}),
    ...(Object.keys(pursuitEmergencyDestinations).length > 0 ? { pursuitEmergencyDestinations } : {}),
    ...(movementState ? { voyage33Movement: movementState } : {}),
    voyage33MovementAuthority,
  };
}

function crisisStateProjection(value: unknown, sessionId: string): CrisisStateProjection | null {
  const raw = recordValue(value);
  const parsedSessionId = parseEntityId('session', raw?.sessionId ?? sessionId);
  const crisisSessionId = parseEntityId('session', sessionId);
  const revision = nonNegativeInteger(raw?.revision);
  const disease = raw?.diseaseOutbreak === undefined ? undefined : parseDiseaseOutbreak(raw.diseaseOutbreak);
  if (disease === null || !raw || !parsedSessionId || !crisisSessionId || parsedSessionId !== crisisSessionId ||
      typeof raw.crisisId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(raw.crisisId) || raw.crisisId.length > 80 ||
      !isCrisisStateName(raw.state) || revision === undefined ||
      typeof raw.title !== 'string' || raw.title.length === 0 || raw.title.length > 160 ||
      typeof raw.details !== 'string' || raw.details.length > 2_000 ||
      (raw.crisisKind !== undefined && !isCrisisKind(raw.crisisKind)) ||
      (raw.deliveryPressure !== undefined && !isCrisisDeliveryPressure(raw.deliveryPressure)) ||
      (raw.configurationOverride !== undefined && (typeof raw.configurationOverride !== 'string' || raw.configurationOverride.length > 1000))) return null;
  return {
    sessionId: parsedSessionId,
    crisisId: raw.crisisId,
    state: raw.state,
    revision,
    title: raw.title,
    details: raw.details,
    crisisKind: isCrisisKind(raw.crisisKind) ? raw.crisisKind : (isCrisisKind(raw.crisisId) ? raw.crisisId : 'custom'),
    configurationOverride: typeof raw.configurationOverride === 'string' ? raw.configurationOverride : '',
    ...(isCrisisDeliveryPressure(raw.deliveryPressure) ? { deliveryPressure: raw.deliveryPressure } : {}),
    ...(disease ? { diseaseOutbreak: disease } : {}),
    ...(raw.updatedAt === undefined ? {} : { updatedAt: iso(raw.updatedAt) }),
  };
}

function zealotryResponse(value: unknown, sessionId: string): ZealotryResponse | null {
  const raw = recordValue(value);
  const parsedSessionId = parseEntityId('session', raw?.sessionId ?? sessionId);
  const crisisSessionId = parseEntityId('session', sessionId);
  const crisisRevision = nonNegativeInteger(raw?.crisisRevision);
  const revision = nonNegativeInteger(raw?.revision);
  if (!raw || !parsedSessionId || !crisisSessionId || parsedSessionId !== crisisSessionId ||
      raw.type !== 'zealotry-response' || typeof raw.crisisId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) || raw.state !== 'debated' ||
      crisisRevision === undefined || crisisRevision < 1 || revision === undefined ||
      revision < 1 || !Array.isArray(raw.actions) ||
      raw.actions.length > ZEALOTRY_RESPONSE_ACTIONS.length ||
      raw.actions.some((action) => !(ZEALOTRY_RESPONSE_ACTIONS as readonly string[]).includes(String(action))) ||
      new Set(raw.actions).size !== raw.actions.length ||
      (raw.customResponse !== undefined &&
        (typeof raw.customResponse !== 'string' || raw.customResponse.trim().length === 0 || raw.customResponse.length > 1000)) ||
      typeof raw.rationale !== 'string' || raw.rationale.length > 2000 ||
      (!Number.isSafeInteger(raw.loyaltyCensusRevision) && raw.loyaltyCensusRevision !== null) ||
      (typeof raw.loyaltyCensusRevision === 'number' && raw.loyaltyCensusRevision < 0) ||
      (raw.actorUid !== undefined && !parseEntityId('player', raw.actorUid))) return null;
  return {
    sessionId: parsedSessionId,
    crisisId: raw.crisisId,
    crisisRevision,
    state: 'debated',
    revision,
    actions: raw.actions as ZealotryResponse['actions'],
    ...(typeof raw.customResponse === 'string' ? { customResponse: raw.customResponse } : {}),
    rationale: raw.rationale,
    loyaltyCensusRevision: raw.loyaltyCensusRevision as number | null,
    ...(typeof raw.actorUid === 'string' ? { actorUid: parseEntityId('player', raw.actorUid)! } : {}),
    ...(optionalIso(raw.updatedAt) ? { updatedAt: optionalIso(raw.updatedAt)! } : {}),
  };
}

function approachingVesselResponse(value: unknown, sessionId: string): ApproachingVesselResponse | null {
  const raw = recordValue(value);
  const parsedSessionId = parseEntityId('session', raw?.sessionId ?? sessionId);
  const crisisSessionId = parseEntityId('session', sessionId);
  const crisisRevision = nonNegativeInteger(raw?.crisisRevision);
  const revision = nonNegativeInteger(raw?.revision);
  if (!raw || Object.keys(raw).some((key) => ![
    'type','sessionId','crisisId','crisisRevision','state','revision','vesselReality','responseChoices','coordinationActions',
    'responseInstructions','quarantineInstructions','contingencyObjectives','rationale','actorUid','instanceId','updatedAt',
  ].includes(key)) || !parsedSessionId || !crisisSessionId || parsedSessionId !== crisisSessionId ||
      raw.type !== 'approaching-vessel-response' || typeof raw.crisisId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) || raw.state !== 'debated' ||
      crisisRevision === undefined || crisisRevision < 1 || revision === undefined || revision < 1 ||
      !['real','trap'].includes(String(raw.vesselReality)) || !Array.isArray(raw.responseChoices) ||
      raw.responseChoices.length < 1 || raw.responseChoices.length > APPROACHING_VESSEL_RESPONSE_CHOICES.length ||
      raw.responseChoices.some((choice) => !APPROACHING_VESSEL_RESPONSE_CHOICES.includes(choice as never)) ||
      new Set(raw.responseChoices).size !== raw.responseChoices.length || !Array.isArray(raw.coordinationActions) ||
      raw.coordinationActions.length > APPROACHING_VESSEL_COORDINATION_ACTIONS.length ||
      raw.coordinationActions.some((action) => !APPROACHING_VESSEL_COORDINATION_ACTIONS.includes(action as never)) ||
      new Set(raw.coordinationActions).size !== raw.coordinationActions.length ||
      typeof raw.responseInstructions !== 'string' || !raw.responseInstructions.trim() || raw.responseInstructions.length > 1200 ||
      typeof raw.rationale !== 'string' || raw.rationale.length > 2000 ||
      (raw.quarantineInstructions !== undefined && (typeof raw.quarantineInstructions !== 'string' || !raw.quarantineInstructions.trim() || raw.quarantineInstructions.length > 700)) ||
      (raw.contingencyObjectives !== undefined && (typeof raw.contingencyObjectives !== 'string' || !raw.contingencyObjectives.trim() || raw.contingencyObjectives.length > 700)) ||
      raw.coordinationActions.includes('quarantine') !== (typeof raw.quarantineInstructions === 'string') ||
      raw.coordinationActions.includes('contingency-objectives') !== (typeof raw.contingencyObjectives === 'string') ||
      (raw.actorUid !== undefined && !parseEntityId('player', raw.actorUid)) ||
      typeof raw.instanceId !== 'string' || !raw.instanceId) return null;
  return {
    sessionId: parsedSessionId, crisisId: raw.crisisId, crisisRevision, state: 'debated', revision,
    vesselReality: raw.vesselReality as ApproachingVesselResponse['vesselReality'],
    responseChoices: raw.responseChoices as ApproachingVesselResponse['responseChoices'],
    coordinationActions: raw.coordinationActions as ApproachingVesselResponse['coordinationActions'],
    responseInstructions: raw.responseInstructions,
    ...(typeof raw.quarantineInstructions === 'string' ? { quarantineInstructions: raw.quarantineInstructions } : {}),
    ...(typeof raw.contingencyObjectives === 'string' ? { contingencyObjectives: raw.contingencyObjectives } : {}),
    rationale: raw.rationale,
    ...(typeof raw.actorUid === 'string' ? { actorUid: parseEntityId('player', raw.actorUid)! } : {}),
    ...(optionalIso(raw.updatedAt) ? { updatedAt: optionalIso(raw.updatedAt)! } : {}),
  };
}

function civilUnrestResolution(value: unknown, sessionId: string): CivilUnrestResolution | null {
  const raw = recordValue(value);
  const parsedSessionId = parseEntityId('session', raw?.sessionId ?? sessionId);
  const crisisRevision = nonNegativeInteger(raw?.crisisRevision);
  const revision = nonNegativeInteger(raw?.revision);
  if (!raw || !parsedSessionId || parsedSessionId !== parseEntityId('session', sessionId) ||
      raw.type !== 'civil-unrest-resolution' || typeof raw.crisisId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) || raw.state !== 'debated' ||
      crisisRevision === undefined || crisisRevision < 1 || revision === undefined || revision < 1 ||
      typeof raw.presidentResponse !== 'string' || raw.presidentResponse.trim().length === 0 || raw.presidentResponse.length > 1000 ||
      typeof raw.consequence !== 'string' || raw.consequence.trim().length === 0 || raw.consequence.length > 1000 ||
      typeof raw.rationale !== 'string' || raw.rationale.length > 2000 || raw.recordedBy !== 'facilitator' ||
      !Array.isArray(raw.grievanceRevisions) || raw.grievanceRevisions.length !== CIVIL_UNREST_SHIP_IDS.length ||
      raw.grievanceRevisions.some((entry, index) => {
        const item = recordValue(entry);
        return !item || item.shipId !== CIVIL_UNREST_SHIP_IDS[index] ||
          (item.revision !== null && (!Number.isSafeInteger(item.revision) || (item.revision as number) < 1));
      }) ||
      (raw.actorUid !== undefined && !parseEntityId('player', raw.actorUid))) return null;
  return {
    sessionId: parsedSessionId,
    crisisId: raw.crisisId,
    crisisRevision,
    state: 'debated',
    revision,
    presidentResponse: raw.presidentResponse,
    consequence: raw.consequence,
    rationale: raw.rationale,
    grievanceRevisions: raw.grievanceRevisions.map((entry) => {
      const item = entry as Record<string, unknown>;
      return { shipId: item.shipId as CivilUnrestResolution['grievanceRevisions'][number]['shipId'], revision: item.revision as number | null };
    }),
    recordedBy: 'facilitator',
    ...(typeof raw.actorUid === 'string' ? { actorUid: parseEntityId('player', raw.actorUid)! } : {}),
    ...(optionalIso(raw.updatedAt) ? { updatedAt: optionalIso(raw.updatedAt)! } : {}),
  };
}

function isCrisisStateName(value: unknown): value is CrisisStateName {
  return typeof value === 'string' && (
    value === 'draft' || value === 'delivered' || value === 'debated' ||
    value === 'resolved' || value === 'escalated' || value === 'announced' || value === 'closed'
  );
}

function alertMap<T extends UnrestAlert | PopulationAlert>(value: unknown, population: boolean): Readonly<Record<string, T>> {
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(Object.entries(stored).flatMap(([key, value]) => {
    const wireKey = parseEntityId('vessel', key);
    if (!wireKey || typeof value !== 'object' || value === null || Array.isArray(value)) return [];
    const raw = value as Record<string, unknown>;
    const shipId = parseEntityId('vessel', raw.shipId);
    if (!shipId || shipId !== wireKey || typeof raw.shipName !== 'string' ||
        !Array.isArray(raw.targetGmInstanceIds) ||
        raw.targetGmInstanceIds.some((id) => typeof id !== 'string') ||
        (population && typeof raw.population !== 'number')) return [];
    const createdAt = timestampString(raw.createdAt);
    if (!createdAt) return [];
    const alert = {
      shipId,
      shipName: raw.shipName,
      targetGmInstanceIds: [...raw.targetGmInstanceIds] as string[],
      createdAt,
      ...(population ? { population: raw.population as number } : {}),
    } as unknown as T;
    return [[key, alert]];
  })) as Readonly<Record<string, T>>;
}

type RecordValue = Readonly<Record<string, unknown>>;

function recordValue(value: unknown): RecordValue | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as RecordValue
    : undefined;
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function stringArray(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function timestampString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && 'toDate' in value &&
      typeof value.toDate === 'function') return iso(value);
  return undefined;
}

function shipMutinyState(value: unknown): ShipMutinyState | undefined {
  const raw = recordValue(value);
  if (!raw || (raw.status !== 'active' && raw.status !== 'resolved') ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Number.isSafeInteger(raw.triggerUnrest) || (raw.triggerUnrest as number) < 8 ||
      (raw.triggerUnrest as number) > 10 || typeof raw.triggeredAt !== 'string') return undefined;
  if (raw.status === 'resolved' && (
    !Number.isSafeInteger(raw.reduction) || (raw.reduction as number) < 1 ||
    (raw.reduction as number) > 3 || typeof raw.recoveryRequestId !== 'string' ||
    typeof raw.recoveredAt !== 'string')) return undefined;
  return {
    status: raw.status,
    revision: raw.revision as number,
    triggerUnrest: raw.triggerUnrest as number,
    triggeredAt: raw.triggeredAt,
    ...(raw.status === 'resolved' ? {
      reduction: raw.reduction as number,
      recoveryRequestId: raw.recoveryRequestId as string,
      recoveredAt: raw.recoveredAt as string,
    } : {}),
  };
}

function maintenanceCycles(value: unknown): NonNullable<GameSession['maintenanceCycles']> {
  const stored = recordValue(value);
  if (!stored) return {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).flatMap((shipId) => {
    const cycle = parseMaintenanceCycle(stored[shipId]);
    return cycle ? [[shipId, cycle]] : [];
  }));
}

const SMALL_SHIP_IDS: readonly SmallShipId[] = ['gorgoneion', 'capybara-small', 'warrior', 'vulcan'];

function smallShipStates(
  value: unknown,
  activeVesselIds: readonly string[] | undefined,
  expansion: unknown,
  capybaraEnabled: unknown,
): NonNullable<GameSession['smallShipStates']> {
  if (value === undefined || value === null) return {};
  const stored = recordValue(value);
  if (!stored || !isPresentedSmallShipStateMapValid({
    activeVesselIds,
    smallShipStates: stored,
    expansion,
    capybaraEnabled,
  })) return {};
  return Object.fromEntries(SMALL_SHIP_IDS.flatMap((id) => {
    const raw = recordValue(stored[id]);
    const cycle = recordValue(raw?.cycle);
    const results = recordValue(cycle?.results);
    const charges = cycle?.charges;
    const population = raw?.population;
    const unrest = raw?.unrest;
    const hostShipId = raw?.hostShipId === null ? null : parseEntityId('vessel', raw?.hostShipId);
    const dockingRevision = nonNegativeInteger(raw?.dockingRevision);
    const parsedPopulation = nonNegativeInteger(population);
    const parsedUnrest = nonNegativeInteger(unrest);
    const parsedStep = nonNegativeInteger(cycle?.step);
    const parsedRevision = nonNegativeInteger(cycle?.revision);
    const mutiny = raw?.mutiny === undefined ? undefined : shipMutinyState(raw.mutiny);
    if (!raw || (raw.hostShipId !== null && typeof raw.hostShipId !== 'string') ||
        (raw.hostShipId !== null && hostShipId === undefined) ||
        dockingRevision === undefined || parsedPopulation === undefined ||
        parsedPopulation > (SMALL_SHIPS.find((ship) => ship.id === id)?.printedStatistics.population ?? 0) ||
        parsedUnrest === undefined || parsedUnrest > 10 || !cycle ||
        parsedStep === undefined || parsedStep > 5 || parsedRevision === undefined ||
        !results || !Array.isArray(charges) || charges.some((charge) => typeof charge !== 'string') ||
        (raw.mutiny !== undefined && !mutiny)) return [];
    if (cycle.turn !== undefined && !nonNegativeInteger(cycle.turn)) return [];
    if (cycle.rationBonus !== undefined && (typeof cycle.rationBonus !== 'number' || !Number.isFinite(cycle.rationBonus))) return [];
    if (cycle.chargingSkipped !== undefined && typeof cycle.chargingSkipped !== 'boolean') return [];
    const parsedResults = Object.fromEntries(Object.entries(results).flatMap(([key, result]) =>
      /^[1-5]$/.test(key) && typeof result === 'string' ? [[key, result]] : []));
    const startedAt = cycle.startedAt === undefined ? undefined : timestampString(cycle.startedAt);
    const completedAt = cycle.completedAt === undefined ? undefined : timestampString(cycle.completedAt);
    if ((cycle.startedAt !== undefined && !startedAt) || (cycle.completedAt !== undefined && !completedAt)) return [];
    const parsed: SmallShipState = {
      id,
      hostShipId: hostShipId ?? null,
      dockingRevision,
      population: parsedPopulation,
      unrest: parsedUnrest,
      ...(mutiny ? { mutiny } : {}),
      cycle: {
        step: parsedStep,
        revision: parsedRevision,
        results: parsedResults,
        charges: charges as string[],
        ...(cycle.turn === undefined ? {} : { turn: cycle.turn as number }),
        ...(cycle.rationBonus === undefined ? {} : { rationBonus: cycle.rationBonus as number }),
        ...(cycle.chargingSkipped === undefined ? {} : { chargingSkipped: cycle.chargingSkipped as boolean }),
        ...(startedAt === undefined ? {} : { startedAt }),
        ...(completedAt === undefined ? {} : { completedAt }),
      },
    };
    return [[id, parsed]];
  })) as NonNullable<GameSession['smallShipStates']>;
}

function voyage33Maintenance(value: unknown, sessionId: string): Voyage33MaintenanceState | undefined {
  const raw = recordValue(value);
  const cycle = recordValue(raw?.cycle);
  const results = recordValue(cycle?.results);
  const charges = cycle?.charges;
  const hostShipId = raw?.hostShipId === null ? null : parseEntityId('vessel', raw?.hostShipId);
  const dockingRevision = nonNegativeInteger(raw?.dockingRevision);
  const population = nonNegativeInteger(raw?.population);
  const unrest = nonNegativeInteger(raw?.unrest);
  const step = nonNegativeInteger(cycle?.step);
  const revision = nonNegativeInteger(cycle?.revision);
  const mutiny = raw?.mutiny === undefined ? undefined : shipMutinyState(raw.mutiny);
  if (!raw || raw.id !== 'voyage-33-0' || raw.sessionId !== undefined && raw.sessionId !== sessionId ||
      (raw.hostShipId !== null && typeof raw.hostShipId !== 'string') ||
      (raw.hostShipId !== null && hostShipId === undefined) || dockingRevision === undefined ||
      population === undefined || population > 40_000 || unrest === undefined || unrest > 10 ||
      !cycle || step === undefined || step > 5 || revision === undefined || !results ||
      !Array.isArray(charges) || charges.some((charge) => typeof charge !== 'string') ||
      (raw.mutiny !== undefined && !mutiny)) return undefined;
  if (cycle.turn !== undefined && !nonNegativeInteger(cycle.turn)) return undefined;
  if (cycle.rationBonus !== undefined && (typeof cycle.rationBonus !== 'number' || !Number.isFinite(cycle.rationBonus))) return undefined;
  if (cycle.chargingSkipped !== undefined && typeof cycle.chargingSkipped !== 'boolean') return undefined;
  const parsedResults = Object.fromEntries(Object.entries(results).flatMap(([key, result]) =>
    /^[1-5]$/.test(key) && typeof result === 'string' ? [[key, result]] : []));
  const startedAt = cycle.startedAt === undefined ? undefined : timestampString(cycle.startedAt);
  const completedAt = cycle.completedAt === undefined ? undefined : timestampString(cycle.completedAt);
  if ((cycle.startedAt !== undefined && !startedAt) || (cycle.completedAt !== undefined && !completedAt)) return undefined;
  return {
    id: 'voyage-33-0', hostShipId: hostShipId ?? null,
    dockingRevision, population, unrest, ...(mutiny ? { mutiny } : {}),
    cycle: {
      step, revision, results: parsedResults, charges: charges as string[],
      ...(cycle.turn === undefined ? {} : { turn: cycle.turn as number }),
      ...(cycle.rationBonus === undefined ? {} : { rationBonus: cycle.rationBonus as number }),
      ...(cycle.chargingSkipped === undefined ? {} : { chargingSkipped: cycle.chargingSkipped as boolean }),
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(completedAt === undefined ? {} : { completedAt }),
    },
  };
}

function admittedVesselIds(value: unknown): NonNullable<GameSession['admittedVesselIds']> {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is 'voyage-33-0' => id === 'voyage-33-0'))];
}

function voyage33Admission(value: unknown, sessionId: string): Voyage33Admission | undefined {
  const raw = recordValue(value);
  const parsedSessionId = parseEntityId('session', raw?.sessionId);
  const crisisRevision = nonNegativeInteger(raw?.crisisRevision);
  const commitments = recordValue(raw?.commitments);
  if (!raw || parsedSessionId !== parseEntityId('session', sessionId) || raw.type !== 'voyage-admission' ||
      raw.id !== 'voyage-33-0' || raw.status !== 'admitted' || typeof raw.crisisId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) || crisisRevision === undefined ||
      raw.population !== 40_000 || raw.unrest !== 0 || raw.hostShipId !== null || !commitments ||
      commitments.requiresHostDocking !== true || commitments.hostProvidesResources !== true ||
      JSON.stringify(commitments.maintenanceSteps) !== JSON.stringify([1, 2, 3, 4]) ||
      commitments.maxConsoleCharges !== 1) return undefined;
  return {
    type: 'voyage-admission',
    sessionId: parsedSessionId!,
    id: 'voyage-33-0',
    status: 'admitted',
    crisisId: raw.crisisId,
    crisisRevision,
    population: 40_000,
    unrest: 0,
    hostShipId: null,
    commitments: {
      requiresHostDocking: true,
      hostProvidesResources: true,
      maintenanceSteps: [1, 2, 3, 4],
      maxConsoleCharges: 1,
    },
  };
}

function shuttleCargo(value: unknown): NonNullable<GameSession['shuttleCargo']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const knownShuttleIds = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
  const knownResourceIds = new Set<string>(RESOURCE_DEFINITIONS.map((resource) => resource.id));
  return Object.fromEntries(Object.entries(stored).flatMap(([shuttleId, cargo]) => {
    if (!knownShuttleIds.has(shuttleId)) return [];
    const rawCargo = recordValue(cargo);
    if (!rawCargo) return [];
    const parsedCargo = Object.fromEntries(Object.entries(rawCargo).flatMap(([resourceId, amount]) =>
      knownResourceIds.has(resourceId) && typeof amount === 'number' && Number.isFinite(amount)
        ? [[resourceId, amount]] : []));
    return [[shuttleId, parsedCargo]];
  }));
}

function shuttleFuelled(value: unknown): NonNullable<GameSession['shuttleFuelled']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const knownShuttleIds = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
  return Object.fromEntries(Object.entries(stored).flatMap(([shuttleId, fuelled]) =>
    knownShuttleIds.has(shuttleId) && typeof fuelled === 'boolean' ? [[shuttleId, fuelled]] : []));
}

function shuttleEvacuations(value: unknown): NonNullable<GameSession['shuttleEvacuations']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const knownShuttleIds = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
  return Object.fromEntries(Object.entries(stored).flatMap(([shuttleId, entry]) => {
    const raw = recordValue(entry);
    if (!knownShuttleIds.has(shuttleId) || !raw ||
        Object.keys(raw).some((key) => !['cycle', 'moved', 'revision'].includes(key)) ||
        !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 0 ||
        !Number.isSafeInteger(raw.moved) || (raw.moved as number) < 0 || (raw.moved as number) > 5_000 ||
        !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0) return [];
    return [[shuttleId, {
      cycle: raw.cycle as number, moved: raw.moved as number, revision: raw.revision as number,
    }]];
  }));
}

/** #596 (risk review S4b): only canonical craft boarding defence notices. */
function shuttleBoardingDefence(value: unknown): NonNullable<GameSession['shuttleBoardingDefence']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const count = (entry: unknown) => Number.isSafeInteger(entry) && (entry as number) >= 0 && (entry as number) <= 999;
  const allowed = ['attackId', 'turn', 'shipId', 'committed', 'status', 'lost', 'returned', 'securityTeamsAfter',
    'updatedAt'];
  return Object.fromEntries(Object.entries(stored).flatMap<[string, ShuttleBoardingDefenceNotice]>(([shuttleId, entry]) => {
    const raw = recordValue(entry);
    const shipId = raw ? parseEntityId('vessel', raw.shipId) : undefined;
    if (!SHUTTLE_CATALOG_IDS.has(shuttleId) || !raw || !shipId || !VESSEL_CATALOG_IDS.has(shipId) ||
        Object.keys(raw).some((key) => !allowed.includes(key)) ||
        typeof raw.attackId !== 'string' || !raw.attackId || raw.attackId.length > 160 ||
        !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 0 || !count(raw.committed) ||
        (raw.status !== 'committed' && raw.status !== 'resolved' && raw.status !== 'settled') ||
        (raw.lost !== undefined && !count(raw.lost)) || (raw.returned !== undefined && !count(raw.returned)) ||
        (raw.securityTeamsAfter !== undefined && raw.securityTeamsAfter !== null && !count(raw.securityTeamsAfter)) ||
        typeof raw.updatedAt !== 'string') return [];
    return [[shuttleId, {
      attackId: raw.attackId, turn: raw.turn as number, shipId, committed: raw.committed as number,
      status: raw.status,
      ...(raw.lost !== undefined ? { lost: raw.lost as number } : {}),
      ...(raw.returned !== undefined ? { returned: raw.returned as number } : {}),
      ...(raw.securityTeamsAfter !== undefined ? { securityTeamsAfter: raw.securityTeamsAfter as number | null } : {}),
      updatedAt: raw.updatedAt,
    }]];
  }));
}

function serviceShuttleRecharges(value: unknown): NonNullable<GameSession['serviceShuttleRecharges']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const serviceShuttles = new Set(['black-sheep', 'condor', 'wobbly']);
  return Object.fromEntries(Object.entries(stored).flatMap<[string, NonNullable<GameSession['serviceShuttleRecharges']>[string]]>(([shuttleId, entry]) => {
    const redacted = memberRedactedCraftUse(entry);
    if (serviceShuttles.has(shuttleId) && redacted) return [[shuttleId, {
      ...redacted, hostShipId: '', consoleId: '',
    }]];
    const raw = recordValue(entry);
    const hostShipId = raw ? parseEntityId('vessel', raw.hostShipId) : undefined;
    if (!serviceShuttles.has(shuttleId) || !raw || !hostShipId || !VESSEL_CATALOG_IDS.has(hostShipId) ||
        Object.keys(raw).some((key) => !['cycle', 'hostShipId', 'consoleId', 'revision'].includes(key)) ||
        !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
        typeof raw.consoleId !== 'string' || raw.consoleId.length === 0 ||
        !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1) return [];
    return [[shuttleId, {
      cycle: raw.cycle as number, hostShipId, consoleId: raw.consoleId, revision: raw.revision as number,
    }]];
  }));
}

function repairLedger(
  value: unknown,
  knownSystemIds?: (shipId: string) => ReadonlySet<string>,
): NonNullable<GameSession['blacksmithRepairs']> | undefined {
  const raw = recordValue(value);
  if (!raw || Object.keys(raw).some((key) => !['cycle', 'revision', 'hosts', 'totalHostsUsed'].includes(key)) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Array.isArray(raw.hosts) || raw.hosts.length < (raw.totalHostsUsed === undefined ? 1 : 0) || raw.hosts.length > 2) return undefined;
  if (raw.totalHostsUsed !== undefined && (!Number.isSafeInteger(raw.totalHostsUsed) ||
      Number(raw.totalHostsUsed) < 1 || Number(raw.totalHostsUsed) > 2 || raw.hosts.length > Number(raw.totalHostsUsed))) return undefined;
  const seen = new Set<string>();
  const hosts = raw.hosts.flatMap((value) => {
    const host = recordValue(value);
    const shipId = host ? parseEntityId('vessel', host.shipId) : undefined;
    const rawSystemIds = host?.systemIds;
    const systemIds = Array.isArray(rawSystemIds) ? stringArray(rawSystemIds) : [];
    const known = shipId ? knownSystemIds?.(shipId) : undefined;
    if (!host || !shipId || !VESSEL_CATALOG_IDS.has(shipId) || seen.has(shipId) ||
        Object.keys(host).some((key) => !['shipId', 'systemIds'].includes(key)) ||
        systemIds.length < 1 || systemIds.length > 2 ||
        !Array.isArray(rawSystemIds) || systemIds.length !== rawSystemIds.length ||
        new Set(systemIds).size !== systemIds.length ||
        known !== undefined && systemIds.some((id) => !known.has(id))) return [];
    seen.add(shipId);
    return [{ shipId, systemIds }];
  });
  if (hosts.length !== raw.hosts.length) return undefined;
  return { cycle: raw.cycle as number, revision: raw.revision as number, hosts,
    ...(raw.totalHostsUsed === undefined ? {} : { totalHostsUsed: Number(raw.totalHostsUsed) }) };
}

function blacksmithRepairs(value: unknown): GameSession['blacksmithRepairs'] {
  return repairLedger(value);
}

function macawRepairs(value: unknown): GameSession['macawRepairs'] {
  return repairLedger(value, damageSystemIdsForShip);
}

function boaRecycling(value: unknown, shuttleCargoValue: unknown): GameSession['boaRecycling'] {
  const cargoRoot = recordValue(shuttleCargoValue);
  if (shuttleCargoValue !== undefined && !cargoRoot) return null;
  const rawBoaCargo = cargoRoot?.boa;
  if (rawBoaCargo !== undefined) {
    const cargo = recordValue(rawBoaCargo);
    if (!cargo || Object.keys(cargo).some((key) => key !== 'scrap') ||
        cargo.scrap !== undefined &&
          (!Number.isSafeInteger(cargo.scrap) || (cargo.scrap as number) < 0)) return null;
  }
  if (value === undefined) return { cycle: 0, revision: 0, exchangesThisCycle: 0 };
  const raw = recordValue(value);
  if (!raw || Object.keys(raw).some((key) =>
    !['cycle', 'revision', 'exchangesThisCycle'].includes(key)) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 0 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
      !Number.isSafeInteger(raw.exchangesThisCycle) ||
      (raw.exchangesThisCycle as number) < 0 || (raw.exchangesThisCycle as number) > 2) return null;
  if (raw.cycle === 0 && (raw.revision !== 0 || raw.exchangesThisCycle !== 0) ||
      (raw.cycle as number) > 0 &&
        ((raw.revision as number) < 1 || (raw.exchangesThisCycle as number) < 1)) return null;
  return {
    cycle: raw.cycle as number,
    revision: raw.revision as number,
    exchangesThisCycle: raw.exchangesThisCycle as number,
  };
}

function chacauRepairs(value: unknown): GameSession['chacauRepairs'] {
  return parseChacauRepairLedger(value) ?? undefined;
}

function allyRepairs(value: unknown): GameSession['allyRepairs'] {
  return parseAllyRepairLedger(value) ?? undefined;
}

function gorgoneionRepairDrones(
  value: unknown,
): Exclude<GameSession['gorgoneionRepairDrones'], undefined> {
  return parseGorgoneionRepairDronesLedger(value);
}

function warriorRepairDrones(
  value: unknown,
): Exclude<GameSession['warriorRepairDrones'], undefined> {
  return parseWarriorRepairDronesLedger(value);
}

function maliadesState(value: unknown): GameSession['maliadesState'] {
  return parseMaliadesSnapshot(value);
}

function highwallMining(value: unknown): GameSession['highwallMining'] {
  const raw = recordValue(value);
  if (!raw || Object.keys(raw).some((key) => !['cycle', 'revision', 'operations'].includes(key)) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
      !Array.isArray(raw.operations)) return undefined;
  const operations = raw.operations.flatMap((value) => {
    const operation = recordValue(value);
    if (!operation || Object.keys(operation).some((key) =>
      !['requestId', 'resource', 'rolls', 'amount'].includes(key)) ||
        typeof operation.requestId !== 'string' ||
        (operation.resource !== 'materials' && operation.resource !== 'ore') ||
        !Array.isArray(operation.rolls) ||
        operation.rolls.length !== (operation.resource === 'materials' ? 1 : 3) ||
        operation.rolls.some((roll) => !Number.isSafeInteger(roll) || roll < 1 || roll > 6) ||
        !Number.isSafeInteger(operation.amount) ||
        operation.amount !== operation.rolls.reduce((sum, roll) => sum + (roll as number), 0)) return [];
    return [{
      requestId: operation.requestId, resource: operation.resource as 'materials' | 'ore',
      rolls: operation.rolls as number[], amount: operation.amount as number,
    }];
  });
  if (operations.length !== raw.operations.length || operations.length > 3 ||
      new Set(operations.map((operation) => operation.requestId)).size !== operations.length ||
      (raw.revision as number) < operations.length) return undefined;
  return { cycle: raw.cycle as number, revision: raw.revision as number, operations };
}

function shuttleControl(value: unknown): NonNullable<GameSession['shuttleControl']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const knownShuttleIds = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
  return Object.fromEntries(Object.entries(stored).flatMap(([shuttleId, entry]) => {
    const raw = recordValue(entry);
    const parsedShuttleId = parseEntityId('shuttle', shuttleId);
    const ownerRoleId = raw ? parseEntityId('role', raw.ownerRoleId) : undefined;
    const ownerUid = raw ? parseEntityId('player', raw.ownerUid) : undefined;
    const holderUid = raw ? parseEntityId('player', raw.holderUid) : undefined;
    if (!raw || !knownShuttleIds.has(shuttleId) || parsedShuttleId !== shuttleId ||
        raw.shuttleId !== shuttleId || !ownerRoleId || !ownerUid || !holderUid ||
        !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
        Object.keys(raw).some((key) =>
          !['shuttleId', 'ownerRoleId', 'ownerUid', 'holderUid', 'revision'].includes(key))) return [];
    return [[shuttleId, {
      shuttleId: parsedShuttleId,
      ownerRoleId,
      ownerUid,
      holderUid,
      revision: raw.revision as number,
    }]];
  }));
}

/** #620: the facilitator's public counter-ruling notes; a malformed note is dropped. */
function shipCounterRulingNotesField(value: unknown): Pick<GameSession, 'shipCounterRulingNotes'> {
  const notes = parseShipCounterRulingNotes(value);
  return Object.keys(notes).length > 0 ? { shipCounterRulingNotes: notes } : {};
}

/** #630: the facilitator's record of craft lost with destroyed ships; malformed entries are dropped. */
function lostShuttles(value: unknown): NonNullable<GameSession['lostShuttles']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const knownShuttleIds = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
  return Object.fromEntries(Object.entries(stored).flatMap(([shuttleId, entry]) => {
    const raw = recordValue(entry);
    const parsedShuttleId = parseEntityId('shuttle', shuttleId);
    const destroyedHostShipId = raw ? parseEntityId('vessel', raw.destroyedHostShipId) : undefined;
    if (!raw || !knownShuttleIds.has(shuttleId) || parsedShuttleId !== shuttleId || raw.shuttleId !== shuttleId ||
        !destroyedHostShipId || typeof raw.lostAt !== 'string' || !raw.lostAt) return [];
    return [[shuttleId, { shuttleId: parsedShuttleId, destroyedHostShipId, lostAt: raw.lostAt }]];
  }));
}

function retainedShuttles(value: unknown): NonNullable<GameSession['retainedShuttles']> {
  const stored = recordValue(value);
  if (!stored) return {};
  const knownShuttleIds = new Set(SHUTTLECRAFT.map((shuttle) => shuttle.id));
  return Object.fromEntries(Object.entries(stored).flatMap(([shuttleId, entry]) => {
    const raw = recordValue(entry);
    const parsedShuttleId = parseEntityId('shuttle', shuttleId);
    const ownerRoleId = raw ? parseEntityId('role', raw.ownerRoleId) : undefined;
    const holderUid = raw ? parseEntityId('player', raw.holderUid) : undefined;
    const destroyedHostShipId = raw ? parseEntityId('vessel', raw.destroyedHostShipId) : undefined;
    if (!raw || !knownShuttleIds.has(shuttleId) || parsedShuttleId !== shuttleId ||
        raw.status !== 'retained' || raw.shuttleId !== shuttleId || !ownerRoleId || !holderUid ||
        !destroyedHostShipId || !Number.isSafeInteger(raw.controlRevision) ||
        (raw.controlRevision as number) < 0 || typeof raw.retainedAt !== 'string' ||
        !Number.isFinite(Date.parse(raw.retainedAt)) || Object.keys(raw).some((key) => ![
          'status', 'shuttleId', 'ownerRoleId', 'holderUid', 'destroyedHostShipId',
          'controlRevision', 'retainedAt',
        ].includes(key))) return [];
    return [[shuttleId, {
      status: 'retained' as const,
      shuttleId: parsedShuttleId,
      ownerRoleId,
      holderUid,
      destroyedHostShipId,
      controlRevision: raw.controlRevision as number,
      retainedAt: raw.retainedAt,
    }]];
  }));
}

function quarantineDocking(value: unknown): GameSession['quarantineDocking'] {
  const raw = recordValue(value);
  if (!raw || raw.type !== 'quarantine-docking' ||
      raw.status !== 'active' && raw.status !== 'released' ||
      typeof raw.crisisId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) ||
      !Number.isSafeInteger(raw.crisisRevision) || (raw.crisisRevision as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Array.isArray(raw.affectedShipIds) || raw.affectedShipIds.length === 0 ||
      new Set(raw.affectedShipIds).size !== raw.affectedShipIds.length ||
      raw.communications !== 'allowed' || Object.keys(raw).some((key) => ![
        'type', 'status', 'crisisId', 'crisisRevision', 'revision', 'affectedShipIds',
        'acceptedByShip', 'communications',
      ].includes(key))) return undefined;
  const affectedShipIds = raw.affectedShipIds.flatMap((value) => {
    const shipId = parseEntityId('vessel', value);
    return shipId ? [shipId] : [];
  });
  if (affectedShipIds.length !== raw.affectedShipIds.length) return undefined;
  const storedAcceptances = recordValue(raw.acceptedByShip);
  if (!storedAcceptances) return undefined;
  const acceptedByShip = Object.fromEntries(Object.entries(storedAcceptances).flatMap(([key, value]) => {
    const acceptance = recordValue(value);
    const shipId = parseEntityId('vessel', key);
    const shuttleId = acceptance ? parseEntityId('shuttle', acceptance.shuttleId) : undefined;
    if (!acceptance || !shipId || acceptance.shipId !== shipId || !shuttleId ||
        !affectedShipIds.includes(shipId) || !Number.isSafeInteger(acceptance.cycle) ||
        (acceptance.cycle as number) < 0 || typeof acceptance.requestId !== 'string' ||
        !/^[\w-]{1,128}$/.test(acceptance.requestId) ||
        typeof acceptance.acceptedAt !== 'string' ||
        !Number.isFinite(Date.parse(acceptance.acceptedAt)) ||
        Object.keys(acceptance).some((field) => ![
          'shipId', 'shuttleId', 'cycle', 'requestId', 'acceptedAt',
        ].includes(field))) return [];
    return [[shipId, {
      shipId, shuttleId, cycle: acceptance.cycle as number,
      requestId: acceptance.requestId, acceptedAt: acceptance.acceptedAt,
    }]];
  }));
  if (Object.keys(acceptedByShip).length !== Object.keys(storedAcceptances).length) return undefined;
  return {
    type: 'quarantine-docking', status: raw.status, crisisId: raw.crisisId,
    crisisRevision: raw.crisisRevision as number, revision: raw.revision as number,
    affectedShipIds, acceptedByShip, communications: 'allowed',
  };
}

function shuttlePoint(value: unknown): ShuttleTransitState['currentPosition'] | null {
  const raw = recordValue(value);
  if (!raw || Object.keys(raw).some((key) => !['x', 'y', 'z'].includes(key)) ||
      ![raw.x, raw.y, raw.z].every((entry) => typeof entry === 'number' && Number.isFinite(entry))) {
    return null;
  }
  return { x: raw.x as number, y: raw.y as number, z: raw.z as number };
}

function shuttleDeparture(value: unknown, shuttleId: string): ShuttleMovementState | null {
  const raw = recordValue(value);
  const parsedShuttleId = parseEntityId('shuttle', shuttleId);
  const holderUid = raw ? parseEntityId('player', raw.holderUid) : undefined;
  const fleetGroupId = raw ? parseEntityId('group', raw.fleetGroupId) : undefined;
  const originShipId = raw ? parseEntityId('vessel', raw.originShipId) : undefined;
  const destinationShipId = raw ? parseEntityId('vessel', raw.destinationShipId) : undefined;
  if (!raw || !SHUTTLECRAFT.some((shuttle) => shuttle.id === shuttleId) ||
      parsedShuttleId !== shuttleId || !['requested', 'in-transit'].includes(String(raw.status)) ||
      raw.shuttleId !== shuttleId || typeof raw.requestId !== 'string' || raw.requestId.length === 0 ||
      !holderUid || !fleetGroupId || !destinationShipId ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.controlRevision) || (raw.controlRevision as number) < 0 ||
      typeof raw.requestedAt !== 'string' || !Number.isFinite(Date.parse(raw.requestedAt)) ||
      Object.keys(raw).some((key) => ![
        'status', 'requestId', 'shuttleId', 'holderUid', 'fleetGroupId', 'originShipId',
        'destinationShipId', 'cycle', 'controlRevision', 'requestedAt', 'transitRequestId',
        'revision', 'currentPosition', 'destinationPosition', 'velocity', 'departedAt', 'arrivesAt',
      ].includes(key))) return null;
  const base = {
    requestId: raw.requestId, shuttleId: parsedShuttleId, holderUid,
    fleetGroupId, destinationShipId, cycle: raw.cycle as number,
    controlRevision: raw.controlRevision as number, requestedAt: raw.requestedAt,
  };
  if (raw.status === 'requested') {
    if (Object.keys(raw).some((key) => [
      'transitRequestId', 'revision', 'currentPosition', 'destinationPosition', 'velocity',
      'departedAt', 'arrivesAt',
    ].includes(key))) return null;
    if (!originShipId) return null;
    return { ...base, status: 'requested' as const, originShipId };
  }
  if (Object.hasOwn(raw, 'originShipId')) return null;
  const currentPosition = shuttlePoint(raw.currentPosition);
  const destinationPosition = shuttlePoint(raw.destinationPosition);
  const velocity = shuttlePoint(raw.velocity);
  if (typeof raw.transitRequestId !== 'string' || raw.transitRequestId.length === 0 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !currentPosition || !destinationPosition || !velocity ||
      typeof raw.departedAt !== 'string' || typeof raw.arrivesAt !== 'string' ||
      !Number.isFinite(Date.parse(raw.departedAt)) || !Number.isFinite(Date.parse(raw.arrivesAt)) ||
      Date.parse(raw.arrivesAt) - Date.parse(raw.departedAt) !== 60_000 ||
      Date.parse(raw.requestedAt) > Date.parse(raw.departedAt)) return null;
  return {
    ...base,
    status: 'in-transit',
    transitRequestId: raw.transitRequestId,
    revision: raw.revision as number,
    currentPosition, destinationPosition, velocity,
    departedAt: raw.departedAt, arrivesAt: raw.arrivesAt,
  };
}

function shipUpgrades(value: unknown): NonNullable<GameSession['shipUpgrades']> {
  const stored = recordValue(value);
  if (!stored) return {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).flatMap((shipId) =>
    Array.isArray(stored[shipId]) ? [[shipId, stringArray(stored[shipId])]] : []));
}

/** Facilitator-only Boa pending flags; only an exact `true` for a wire-safe opportunity id is kept. */
function boaReclamationPending(value: unknown): GameSession['boaReclamationPending'] {
  const stored = recordValue(value);
  if (!stored) return undefined;
  const flags = Object.fromEntries(Object.entries(stored)
    .filter(([opportunityId, flag]) => flag === true && isWireSafeEntityId(opportunityId))
    .map(([opportunityId]) => [opportunityId, true as const]));
  return Object.keys(flags).length ? flags : undefined;
}

function boaReclamationPendingField(value: unknown): Pick<GameSession, 'boaReclamationPending'> {
  const flags = boaReclamationPending(value);
  return flags ? { boaReclamationPending: flags } : {};
}

/** Server-carried attack Scrap pickups; a malformed entry is dropped rather than offered. */
function attackScrapPickups(value: unknown): NonNullable<GameSession['attackScrapPickups']> {
  const stored = recordValue(value);
  if (!stored) return {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).flatMap((shipId) => {
    const entries = Array.isArray(stored[shipId]) ? stored[shipId] as unknown[] : [];
    const pickups = entries.flatMap((entry) => {
      const raw = recordValue(entry);
      if (!raw || Object.keys(raw).length !== 3 || typeof raw.attackId !== 'string' ||
          !/^[\w.:-]{1,160}$/.test(raw.attackId) || !Number.isSafeInteger(raw.turn) ||
          (raw.turn as number) < 1 || typeof raw.destroyed !== 'boolean') return [];
      return [{ attackId: raw.attackId, turn: raw.turn as number, destroyed: raw.destroyed }];
    });
    return pickups.length ? [[shipId, pickups]] : [];
  }));
}

function shipDamage(value: unknown): NonNullable<GameSession['shipDamage']> {
  const stored = recordValue(value);
  if (!stored) return {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).flatMap((shipId) => {
    const raw = recordValue(stored[shipId]);
    if (!raw || typeof raw.destroyed !== 'boolean' || !Array.isArray(raw.damagedSystemIds)) return [];
    return [[shipId, {
      damagedSystemIds: stringArray(raw.damagedSystemIds),
      destroyed: raw.destroyed,
    }]];
  }));
}

function fighterWingCounts(value: unknown): NonNullable<GameSession['fighterWingCounts']> {
  const stored = recordValue(value);
  if (!stored) return {};
  return Object.fromEntries(FIGHTER_WING_IDS.flatMap((wingId) => {
    const raw = recordValue(stored[wingId]);
    if (!raw || typeof raw.count !== 'number' || !Number.isSafeInteger(raw.count) ||
      raw.count < 0 || raw.count > 6 || typeof raw.revision !== 'number' ||
      !Number.isSafeInteger(raw.revision) || raw.revision < 0) return [];
    return [[wingId, { count: raw.count, revision: raw.revision }]];
  })) as NonNullable<GameSession['fighterWingCounts']>;
}

function shipSurvivors(value: unknown): NonNullable<GameSession['shipSurvivors']> {
  const stored = recordValue(value);
  if (!stored) return INITIAL_SHIP_SURVIVORS;
  return Object.fromEntries(Object.keys(INITIAL_SHIP_SURVIVORS).flatMap((shipId) =>
    typeof stored[shipId] === 'number' && Number.isFinite(stored[shipId])
      ? [[shipId, stored[shipId] as number]] : []));
}

function shipGalacticCoordinates(value: unknown): Record<string, string> {
  const stored = recordValue(value);
  return Object.fromEntries(Object.keys(INITIAL_SHIP_GALACTIC_COORDINATES).map((shipId) => [
    shipId,
    typeof stored?.[shipId] === 'string' ? stored[shipId] as string : INITIAL_SHIP_GALACTIC_COORDINATES[shipId] ?? '0000',
  ]));
}

function fleetRedAlert(value: unknown): NonNullable<GameSession['fleetRedAlert']> {
  const raw = recordValue(value);
  const active = raw?.active === true;
  const revision = nonNegativeInteger(raw?.revision) ?? 0;
  const text = typeof raw?.text === 'string' ? raw.text : undefined;
  const raisedAt = timestampString(raw?.raisedAt);
  return {
    active,
    revision,
    ...(text === undefined ? {} : { text }),
    ...(raisedAt === undefined ? {} : { raisedAt }),
  };
}

function shipConsoleLocks(value: unknown): NonNullable<GameSession['shipConsoleLocks']> {
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).map((shipId) => [
    shipId,
    stored[shipId] === true,
  ]));
}

function vesselActionRevisions(value: unknown): NonNullable<GameSession['vesselActionRevisions']> {
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(stored).flatMap(([vesselId, revision]) =>
    typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
      ? [[vesselId, revision]] : []));
}

function shipMutinies(value: unknown): NonNullable<GameSession['shipMutinies']> {
  const stored = recordValue(value);
  if (!stored) return {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_CONSOLE_LOCKS).flatMap(shipId => {
    const mutiny = shipMutinyState(stored[shipId]);
    return mutiny ? [[shipId, mutiny]] : [];
  }));
}

function shipJumpStates(value: unknown): ShipJumpStates {
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_JUMP_STATES).map((shipId) => {
    const state = stored[shipId];
    if (typeof state !== 'object' || state === null || Array.isArray(state)) return [shipId, {}];
    const raw = state as Record<string, unknown>;
    const lock = raw.integrityLockedUntil;
    const integrityLockedUntil = lock && typeof (lock as { toDate?: unknown }).toDate === 'function'
      ? iso(lock)
      : typeof lock === 'string' ? lock : undefined;
    return [shipId, {
      ...(typeof raw.lastJumpTurn === 'number' && Number.isSafeInteger(raw.lastJumpTurn) && raw.lastJumpTurn >= 1
        ? { lastJumpTurn: raw.lastJumpTurn }
        : {}),
      ...(integrityLockedUntil ? { integrityLockedUntil } : {}),
      ...(typeof raw.emergencyJumpUsed === 'boolean' ? { emergencyJumpUsed: raw.emergencyJumpUsed } : {}),
      ...(typeof raw.lastFailureRequestId === 'string' && raw.lastFailureRequestId.length > 0
        ? { lastFailureRequestId: raw.lastFailureRequestId } : {}),
    }];
  })) as ShipJumpStates;
}

function shipJumpTransitions(value: unknown): ShipJumpTransitions {
  const stored = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(Object.keys(INITIAL_SHIP_JUMP_TRANSITIONS).flatMap((shipIdKey) => {
    const transition = stored[shipIdKey];
    if (typeof transition !== 'object' || transition === null || Array.isArray(transition)) return [];
    const raw = transition as Record<string, unknown>;
    const occurredAtValue = raw.occurredAt;
    const occurredAt = occurredAtValue && typeof (occurredAtValue as { toDate?: unknown }).toDate === 'function'
      ? iso(occurredAtValue)
      : typeof occurredAtValue === 'string' ? occurredAtValue : undefined;
    const id = parseEntityId('event', raw.id);
    const shipId = parseEntityId('vessel', raw.shipId);
    if (
      !id || !shipId ||
      typeof raw.origin !== 'string' || typeof raw.destination !== 'string' || !occurredAt
    ) return [];
    return [[shipIdKey, {
      id,
      shipId,
      origin: raw.origin,
      destination: raw.destination,
      occurredAt,
    }]];
  })) as ShipJumpTransitions;
}

function pursuitGroups(value: unknown): Readonly<Record<string, number>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [group, amount] of Object.entries(value as Record<string, unknown>)) {
    const parsedGroup = /^fleet-[1-9][0-9]*$/.test(group)
      ? parseEntityId('group', group)
      : undefined;
    if (parsedGroup && typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 && amount <= 10) {
      result[parsedGroup] = amount;
    }
  }
  return result;
}

function pursuitEmergencyWindow(value: unknown): GameSession['pursuitEmergencyWindow'] {
  const raw = recordValue(value);
  const cycle = nonNegativeInteger(raw?.cycle);
  if (!raw || Object.keys(raw).length !== 4 ||
      !Object.keys(raw).every((key) => [
        'type', 'status', 'cycle', 'openedAt',
      ].includes(key)) || raw.type !== 'pursuit-emergency-window' ||
      (raw.status !== 'awaiting-gm-decision' && raw.status !== 'offered') ||
      cycle === undefined || cycle < 1 ||
      typeof raw.openedAt !== 'string' || !Number.isFinite(Date.parse(raw.openedAt))) return undefined;
  return {
    type: 'pursuit-emergency-window',
    status: raw.status,
    cycle,
    openedAt: raw.openedAt,
  };
}

function pursuitEmergencyWindowAuthority(
  value: unknown,
): GameSession['pursuitEmergencyWindowAuthority'] {
  const raw = recordValue(value);
  const cycle = nonNegativeInteger(raw?.cycle);
  const navigationRevision = nonNegativeInteger(raw?.navigationRevision);
  const groupIds = Array.isArray(raw?.groupIds)
    ? raw.groupIds.map((groupId) => parseEntityId('group', groupId))
    : [];
  if (!raw || Object.keys(raw).length !== 6 ||
      !Object.keys(raw).every((key) => [
        'type', 'status', 'cycle', 'navigationRevision', 'groupIds', 'openedAt',
      ].includes(key)) || raw.type !== 'pursuit-emergency-window' ||
      (raw.status !== 'awaiting-gm-decision' && raw.status !== 'offered') ||
      cycle === undefined || cycle < 1 || navigationRevision === undefined ||
      groupIds.length === 0 || groupIds.some((groupId) => groupId === undefined) ||
      new Set(groupIds).size !== groupIds.length ||
      typeof raw.openedAt !== 'string' || !Number.isFinite(Date.parse(raw.openedAt))) return undefined;
  return {
    type: 'pursuit-emergency-window', status: raw.status, cycle, navigationRevision,
    groupIds: groupIds as NonNullable<GameSession['pursuitEmergencyWindowAuthority']>['groupIds'],
    openedAt: raw.openedAt,
  };
}

function sessionSetup(value: unknown): SessionSetup | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const playerCount = raw.playerCount;
  const chartId = raw.chartId;
  const expansion = raw.expansion;
  const turnLimit = raw.turnLimit;
  const activeRoleIds = raw.activeRoleIds;
  const activeVesselIds = raw.activeVesselIds;
  const parsedRoleIds = parseEntityIdArray('role', activeRoleIds);
  const parsedVesselIds = parseEntityIdArray('vessel', activeVesselIds);
  if (
    typeof playerCount !== 'number' || !Number.isSafeInteger(playerCount) || playerCount < 8 || playerCount > 20 ||
    !(['A', 'B', 'C'] as readonly string[]).includes(String(chartId)) ||
    !(['base', 'capybara', 'none'] as readonly string[]).includes(String(expansion)) ||
    !([6, 7, 8] as readonly number[]).includes(Number(turnLimit)) ||
    typeof raw.dioneEnabled !== 'boolean' || typeof raw.capybaraEnabled !== 'boolean' ||
    (raw.universalArbourEnabled !== undefined && typeof raw.universalArbourEnabled !== 'boolean') ||
    (raw.wolfCultEnabled !== undefined && typeof raw.wolfCultEnabled !== 'boolean') ||
    !parsedRoleIds || !parsedVesselIds
  ) return undefined;
  return {
    playerCount,
    chartId: chartId as SessionChartId,
    expansion: expansion as SessionExpansionMode,
    turnLimit: turnLimit as SessionSetup['turnLimit'],
    dioneEnabled: raw.dioneEnabled,
    capybaraEnabled: raw.capybaraEnabled,
    universalArbourEnabled: raw.universalArbourEnabled === true,
    wolfCultEnabled: raw.wolfCultEnabled === true,
    activeRoleIds: parsedRoleIds,
    activeVesselIds: parsedVesselIds,
  };
}

function shuttleDocking(value: unknown): ShuttleDocking | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const shuttleId = parseEntityId('shuttle', raw.shuttleId);
  const shipId = parseEntityId('vessel', raw.shipId);
  if (!shuttleId || !SHUTTLE_CATALOG_IDS.has(shuttleId) || !shipId ||
      !VESSEL_CATALOG_IDS.has(shipId) || typeof raw.dockedAt !== 'string') return undefined;
  return { shuttleId, shipId, dockedAt: raw.dockedAt };
}

function shuttleVisit(value: unknown): ShuttleVisit | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const id = parseEntityId('event', raw.id);
  const shuttleId = parseEntityId('shuttle', raw.shuttleId);
  const shipId = parseEntityId('vessel', raw.shipId);
  if (!id || !shuttleId || !SHUTTLE_CATALOG_IDS.has(shuttleId) || !shipId ||
      !VESSEL_CATALOG_IDS.has(shipId) ||
      (raw.action !== 'docked' && raw.action !== 'departed') || typeof raw.occurredAt !== 'string') {
    return undefined;
  }
  return { id, shuttleId, shipId, action: raw.action, occurredAt: raw.occurredAt };
}

function hummingbirdHarvest(value: unknown, sessionId: string, uid: string): HummingbirdHarvest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const ownerUid = parseEntityId('player', raw.ownerUid);
  const hostShipId = parseEntityId('vessel', raw.hostShipId);
  const turn = raw.turn;
  const revision = raw.revision;
  const rolls = Array.isArray(raw.rolls) && raw.rolls.length === 2 ? raw.rolls : undefined;
  const foodDieIndex = raw.foodDieIndex === 0 || raw.foodDieIndex === 1 ? raw.foodDieIndex : undefined;
  const food = raw.food;
  const water = raw.water;
  if (
    raw.sessionId !== sessionId || ownerUid !== uid || !hostShipId ||
    !Number.isSafeInteger(turn) || (turn as number) < 0 ||
    !Number.isSafeInteger(revision) || (revision as number) < 0 ||
    !rolls || rolls.some((die) => !Number.isSafeInteger(die) || (die as number) < 1 || (die as number) > 6) ||
    (raw.status !== 'pending' && raw.status !== 'resolved') ||
    typeof raw.requestId !== 'string' || typeof raw.createdAt !== 'string'
  ) return null;
  if (raw.status === 'pending' && (foodDieIndex !== undefined || food !== undefined || water !== undefined)) return null;
  if (raw.status === 'resolved' && (
    foodDieIndex === undefined || !Number.isSafeInteger(food) || (food as number) < 0 ||
    !Number.isSafeInteger(water) || (water as number) < 0 || typeof raw.resolvedAt !== 'string' ||
    food !== rolls[foodDieIndex] || water !== rolls[foodDieIndex === 0 ? 1 : 0]
  )) return null;
  return {
    sessionId: entityId('session', sessionId), ownerUid, turn: turn as number,
    hostShipId, revision: revision as number, status: raw.status,
    rolls: [rolls[0] as number, rolls[1] as number],
    ...(foodDieIndex === undefined ? {} : { foodDieIndex }),
    ...(food === undefined ? {} : { food: food as number }),
    ...(water === undefined ? {} : { water: water as number }),
    requestId: raw.requestId, createdAt: raw.createdAt,
    ...(typeof raw.resolvedAt === 'string' ? { resolvedAt: raw.resolvedAt } : {}),
  };
}

function resolvedCrisisOutcomeFrom(value: unknown): GameSession['resolvedCrisisOutcome'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const crisis = value as Record<string, unknown>;
  const keys = Object.keys(crisis);
  const hasCapitalAward = Object.hasOwn(crisis, 'capitalApplied') || Object.hasOwn(crisis, 'capitalDelta');
  const validCapitalAward = !hasCapitalAward ||
    typeof crisis.capitalApplied === 'boolean' && (crisis.capitalDelta === 0 || crisis.capitalDelta === 1) &&
    crisis.capitalApplied === (crisis.capitalDelta === 1);
  if ((keys.length !== 3 && keys.length !== 5) ||
      keys.some(key => !['crisisId', 'revision', 'title', 'capitalApplied', 'capitalDelta'].includes(key)) ||
      !validCapitalAward || typeof crisis.crisisId !== 'string' || !/^[\w-]{1,80}$/.test(crisis.crisisId) ||
      !Number.isSafeInteger(crisis.revision) || Number(crisis.revision) < 1 ||
      typeof crisis.title !== 'string' || !crisis.title.trim() || crisis.title.length > 160) return undefined;
  return { crisisId: crisis.crisisId, revision: Number(crisis.revision), title: crisis.title,
    ...(hasCapitalAward ? { capitalApplied: crisis.capitalApplied as boolean, capitalDelta: crisis.capitalDelta as 0 | 1 } : {}) };
}

/** The split fleet part a member's broadcasts reach; absent for a whole fleet or a malformed value. */
function broadcastAudience(value: unknown): Pick<GameSession, 'broadcastAudience'> {
  const vesselIds = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as { vesselIds?: unknown }).vesselIds : undefined;
  return Array.isArray(vesselIds) && vesselIds.every(id => typeof id === 'string')
    ? { broadcastAudience: { vesselIds: [...vesselIds as string[]] } } : {};
}

export function sessionFrom(id: string, data: DocumentData): GameSession {
  const sessionId = entityId('session', id);
  const rawDemo = data.singlePlayerDemo;
  const demo = typeof rawDemo === 'object' && rawDemo !== null && !Array.isArray(rawDemo) &&
    Object.keys(rawDemo).length === 2 &&
    (rawDemo.status === 'active' || rawDemo.status === 'complete') && rawDemo.finalCycle === 1
    ? { status: rawDemo.status as 'active' | 'complete', finalCycle: 1 as const }
    : undefined;
  const dradisContactTriggeredAt = data.dradisContactTriggeredAt;
  const announcement = turnStartAnnouncement(data.turnStartAnnouncement);
  const nebulaLoss = parseMemberNebulaLoss(data.currentMemberNebulaLoss);
  const phaseClock = turnPhaseState(data.turnPhase);
  const playerCount = Number.isSafeInteger(data.playerCount) && data.playerCount >= 8 && data.playerCount <= 20
    ? data.playerCount as number
    : undefined;
  const setup = sessionSetup(data.setup);
  const resolvedCrisisOutcome = resolvedCrisisOutcomeFrom(data.resolvedCrisisOutcome);
  const currentTurn = Number.isSafeInteger(data.currentTurn) && data.currentTurn >= 0
    ? data.currentTurn as number
    : 1;
  const maxTurn = data.turnLimit === 6 || data.turnLimit === 7 || data.turnLimit === 8
    ? data.turnLimit
    : setup?.turnLimit;
  const turnState = turnStateForPhaseContext(data.turnState, phaseClock, currentTurn, maxTurn);
  const rawOutcome = data.gameOutcome;
  const pursuitFailureOutcome = rawOutcome && typeof rawOutcome === 'object' && !Array.isArray(rawOutcome) &&
    rawOutcome.type === 'game-outcome' && rawOutcome.result === 'failure' &&
    rawOutcome.cause === 'pursuit-limit' && Number.isSafeInteger(rawOutcome.cycle) &&
    rawOutcome.cycle >= 1 && Number.isSafeInteger(rawOutcome.navigationRevision) &&
    rawOutcome.navigationRevision >= 1 && typeof rawOutcome.occurredAt === 'string'
    ? {
      type: 'game-outcome' as const,
      result: 'failure' as const,
      cause: 'pursuit-limit' as const,
      cycle: rawOutcome.cycle as number,
      navigationRevision: rawOutcome.navigationRevision as number,
      occurredAt: rawOutcome.occurredAt,
    }
    : undefined;
  const totalFleetLossOutcome = rawOutcome && typeof rawOutcome === 'object' && !Array.isArray(rawOutcome) &&
    rawOutcome.type === 'game-outcome' && rawOutcome.result === 'failure' &&
    rawOutcome.cause === 'total-fleet-loss' && Number.isSafeInteger(rawOutcome.cycle) &&
    rawOutcome.cycle >= 0 && typeof rawOutcome.occurredAt === 'string' &&
    Object.keys(rawOutcome).every((key) => ['type', 'result', 'cause', 'cycle', 'occurredAt'].includes(key))
    ? {
      type: 'game-outcome' as const,
      result: 'failure' as const,
      cause: 'total-fleet-loss' as const,
      cycle: rawOutcome.cycle as number,
      occurredAt: rawOutcome.occurredAt,
    }
    : undefined;
  const candidateSuccessOutcome = rawOutcome && typeof rawOutcome === 'object' && !Array.isArray(rawOutcome) &&
    rawOutcome.type === 'game-outcome' && rawOutcome.result === 'success' &&
    rawOutcome.cause === 'candidate-complete' &&
    (rawOutcome.candidateCode === 'N' || rawOutcome.candidateCode === 'O' || rawOutcome.candidateCode === 'P') &&
    Number.isSafeInteger(rawOutcome.cycle) && rawOutcome.cycle >= 1 && typeof rawOutcome.occurredAt === 'string' &&
    Object.keys(rawOutcome).every((key) => ['type', 'result', 'cause', 'candidateCode', 'cycle', 'occurredAt'].includes(key))
    ? {
      type: 'game-outcome' as const,
      result: 'success' as const,
      cause: 'candidate-complete' as const,
      candidateCode: rawOutcome.candidateCode as NewEdenCandidateCode,
      cycle: rawOutcome.cycle as number,
      occurredAt: rawOutcome.occurredAt,
    }
    : undefined;
  const gameOutcome = pursuitFailureOutcome ?? totalFleetLossOutcome ?? candidateSuccessOutcome;
  // The endgame dialog validates the frozen debrief before rendering it (see
  // sessionDebriefParser); keeping that parser out of this chunk holds the
  // session-runtime bundle budget.
  const debriefSnapshot = recordValue(data.debriefSnapshot) as GameSession['debriefSnapshot'] | undefined;
  const rawSurvivors = data.survivorOutcome;
  const survivorKeys = [
    'type', 'cycle', 'occurredAt', 'fleetShipPopulation', 'survivingShipPopulation',
    'evacuatedPopulation', 'escapePodCapacity', 'lostPopulation', 'smallVesselPopulation',
    'admittedVesselPopulation', 'finalSurvivors', 'survivingShipIds', 'lostOrDestroyedShipIds',
  ];
  const survivorNumbers = rawSurvivors && typeof rawSurvivors === 'object' && !Array.isArray(rawSurvivors)
    ? [
      rawSurvivors.fleetShipPopulation, rawSurvivors.survivingShipPopulation,
      rawSurvivors.evacuatedPopulation, rawSurvivors.escapePodCapacity, rawSurvivors.lostPopulation,
      rawSurvivors.smallVesselPopulation, rawSurvivors.admittedVesselPopulation, rawSurvivors.finalSurvivors,
    ]
    : [];
  const survivingShipIds = parseEntityIdArray('vessel', rawSurvivors?.survivingShipIds);
  const lostOrDestroyedShipIds = parseEntityIdArray('vessel', rawSurvivors?.lostOrDestroyedShipIds);
  const survivorOutcome = rawSurvivors && typeof rawSurvivors === 'object' && !Array.isArray(rawSurvivors) &&
    rawSurvivors.type === 'survivor-outcome' && Number.isSafeInteger(rawSurvivors.cycle) && rawSurvivors.cycle >= 0 &&
    typeof rawSurvivors.occurredAt === 'string' && survivorNumbers.length === 8 &&
    survivorNumbers.every((value) => Number.isSafeInteger(value) && value >= 0) &&
    rawSurvivors.evacuatedPopulation <= rawSurvivors.escapePodCapacity &&
    survivingShipIds && lostOrDestroyedShipIds &&
    new Set([...survivingShipIds, ...lostOrDestroyedShipIds]).size ===
      survivingShipIds.length + lostOrDestroyedShipIds.length &&
    (lostOrDestroyedShipIds.length > 0 || (
      rawSurvivors.evacuatedPopulation === 0 &&
      rawSurvivors.escapePodCapacity === 0 &&
      rawSurvivors.lostPopulation === 0
    )) &&
    rawSurvivors.fleetShipPopulation === rawSurvivors.survivingShipPopulation +
      rawSurvivors.evacuatedPopulation + rawSurvivors.lostPopulation &&
    rawSurvivors.finalSurvivors === rawSurvivors.survivingShipPopulation +
      rawSurvivors.evacuatedPopulation + rawSurvivors.smallVesselPopulation +
      rawSurvivors.admittedVesselPopulation &&
    Object.keys(rawSurvivors).length === survivorKeys.length &&
    Object.keys(rawSurvivors).every((key) => survivorKeys.includes(key))
    ? {
      type: 'survivor-outcome' as const,
      cycle: rawSurvivors.cycle as number,
      occurredAt: rawSurvivors.occurredAt,
      fleetShipPopulation: rawSurvivors.fleetShipPopulation as number,
      survivingShipPopulation: rawSurvivors.survivingShipPopulation as number,
      evacuatedPopulation: rawSurvivors.evacuatedPopulation as number,
      escapePodCapacity: rawSurvivors.escapePodCapacity as number,
      lostPopulation: rawSurvivors.lostPopulation as number,
      smallVesselPopulation: rawSurvivors.smallVesselPopulation as number,
      admittedVesselPopulation: rawSurvivors.admittedVesselPopulation as number,
      finalSurvivors: rawSurvivors.finalSurvivors as number,
      survivingShipIds,
      lostOrDestroyedShipIds,
    }
    : undefined;
  const storedRoleIds = parseEntityIdArray('role', data.activeRoleIds);
  const storedVesselIds = parseEntityIdArray('vessel', data.activeVesselIds);
  const hasStoredRoleIds = Array.isArray(data.activeRoleIds);
  // Preserve the distinction between an absent legacy field and a present,
  // malformed canonical field. A malformed canonical roster must fail closed
  // instead of widening back to role-derived ship access.
  const hasStoredVesselIds = Object.hasOwn(data, 'activeVesselIds');
  const hasActiveRoleIds = hasStoredRoleIds || Boolean(setup);
  const activeRoleIds = hasStoredRoleIds
    ? storedRoleIds ?? []
    : setup?.activeRoleIds ?? DEFAULT_ACTIVE_ROLE_IDS;
  const activeVesselIds = setup?.activeVesselIds ?? (
    hasStoredVesselIds ? storedVesselIds ?? [] : undefined
  );
  const admissionVesselIds = hasStoredVesselIds ? storedVesselIds ?? [] : undefined;
  const currentSmallShipStates = smallShipStates(
    data.smallShipStates, admissionVesselIds, data.expansion, data.capybaraEnabled,
  );
  const currentShipResources = shipResources(data.shipResources);
  const currentBaseCapybaraCargo = data.expansion === 'base' && data.capybaraEnabled === true &&
    isPresentedSmallShipStateMapValid({
      activeVesselIds: admissionVesselIds,
      smallShipStates: data.smallShipStates,
      expansion: data.expansion,
      capybaraEnabled: data.capybaraEnabled,
    }, 'capybara-small')
    ? parseBaseCapybaraCargoState(data.baseCapybaraCargo) ?? undefined
    : undefined;
  const storedDockings = Array.isArray(data.shuttleDockings)
    ? data.shuttleDockings.map(shuttleDocking).filter((docking): docking is ShuttleDocking => docking !== undefined)
    : undefined;
  const storedVisits = Array.isArray(data.shuttleVisitLog)
    ? data.shuttleVisitLog.map(shuttleVisit).filter((visit): visit is ShuttleVisit => visit !== undefined)
    : undefined;
  const activeVessels = activeVesselIds ? new Set(activeVesselIds) : undefined;
  const visibleDockings = storedDockings?.filter((docking) =>
    activeVessels === undefined || activeVessels.has(docking.shipId));
  const visibleShuttles = visibleDockings ? new Set(visibleDockings.map((docking) => docking.shuttleId)) : undefined;
  const visibleVisits = storedVisits?.filter((visit) =>
    (activeVessels === undefined || activeVessels.has(visit.shipId)) &&
    (visibleShuttles === undefined || visibleShuttles.has(visit.shuttleId)));
  const ownerUid = parseEntityId('player', data.ownerUid);
  const voyageAdmission = voyage33Admission(data.voyage33Admission, sessionId);
  const voyageMaintenance = voyage33Maintenance(data.voyage33Maintenance, sessionId);
  const admitted = voyageAdmission
    ? [...new Set([...admittedVesselIds(data.admittedVesselIds), voyageAdmission.id])]
    : [];
  const retained = retainedShuttles(data.retainedShuttles);
  const quarantine = quarantineDocking(data.quarantineDocking);
  const currentHighwallMining = highwallMining(data.highwallMining);
  const currentBlacksmithRepairs = blacksmithRepairs(data.blacksmithRepairs);
  const currentPhiliaRepairs = memberConsoleRepairLedger(data.philiaRepairs);
  const currentMacawRepairs = macawRepairs(data.macawRepairs);
  const currentBoaRecycling = boaRecycling(data.boaRecycling, data.shuttleCargo);
  const currentChacauRepairs = chacauRepairs(data.chacauRepairs);
  const currentAllyRepairs = allyRepairs(data.allyRepairs);
  const currentMaliadesState = maliadesState(data.maliadesState);
  const pdfEscortWing = parsePdfEscortWingMemberView(data.pdfEscortWing);
  const shuttleManifest = normalizeShuttleManifest(
    visibleDockings,
    visibleVisits,
    hasActiveRoleIds ? activeRoleIds : undefined,
    playerCount,
    Object.keys(retained),
    data.memberSessionScope !== undefined,
  );
  const emergencyWindow = pursuitEmergencyWindow(data.pursuitEmergencyWindow);
  const presidentialElection = parsePresidentialElectionProjection(data.presidentialElection);
  const presidentialOffices = parsePresidentialOfficesProjection(data.presidentialOffices);
  const session: GameSession = {
    id: sessionId,
    name: data.name as string,
    joinCode: data.joinCode as string,
    phase: data.phase as GameSession['phase'],
    currentTurn,
    ...(Number.isSafeInteger(data.fleetPartitionRevision) && Number(data.fleetPartitionRevision) >= 0
      ? { fleetPartitionRevision: Number(data.fleetPartitionRevision) } : {}),
    ...(playerCount === undefined ? {} : { playerCount }),
    ...(data.chartId === 'A' || data.chartId === 'B' || data.chartId === 'C'
      ? { chartId: data.chartId } : {}),
    ...(data.expansion === 'base' || data.expansion === 'capybara' || data.expansion === 'none'
      ? { expansion: data.expansion } : {}),
    ...(data.turnLimit === 6 || data.turnLimit === 7 || data.turnLimit === 8
      ? { turnLimit: data.turnLimit } : {}),
    ...(data.setupConfirmed === true ? { setupConfirmed: true } : {}),
    ...(typeof data.chartSelectionLocked === 'boolean'
      ? { chartSelectionLocked: data.chartSelectionLocked } : {}),
    ...(typeof data.configurationLocked === 'boolean'
      ? { configurationLocked: data.configurationLocked } : {}),
    ...(Number.isSafeInteger(data.setupRevision) && data.setupRevision >= 0
      ? { setupRevision: data.setupRevision as number } : {}),
    ...(setup ? { setup, activeVesselIds: [...setup.activeVesselIds] } :
      activeVesselIds !== undefined ? { activeVesselIds: [...activeVesselIds] } : {}),
    admittedVesselIds: admitted,
    ...(voyageAdmission ? { voyage33Admission: voyageAdmission } : {}),
    ...(voyageMaintenance ? { voyage33Maintenance: voyageMaintenance } : {}),
    ...(announcement ? { turnStartAnnouncement: announcement } : {}),
    ...(phaseClock ? { turnPhase: phaseClock } : {}),
    ...(turnState ? { turnState } : {}),
    ...(emergencyWindow ? { pursuitEmergencyWindow: emergencyWindow } : {}),
    ...(!emergencyWindow && data.fleetPausedForRulingElsewhere === true
      ? { fleetPausedForRulingElsewhere: true as const } : {}),
    ...(gameOutcome ? { gameOutcome } : {}),
    ...(survivorOutcome ? { survivorOutcome } : {}),
    ...(debriefSnapshot ? { debriefSnapshot } : {}),
    capybaraEnabled: data.capybaraEnabled !== false,
    dioneEnabled: data.dioneEnabled !== false,
    universalArbourEnabled: data.universalArbourEnabled === true,
    wolfCultEnabled: data.wolfCultEnabled === true,
    pressEnabled: data.pressEnabled !== false,
    pressClaimed: typeof data.pressHolderUid === 'string',
    pressAvailabilityRevision:
      Number.isSafeInteger(data.pressAvailabilityRevision) && data.pressAvailabilityRevision >= 0
        ? data.pressAvailabilityRevision as number
        : 0,
    // Navigation and discovery are audience-scoped subcollection projections;
    // the member-readable session document never hydrates these fields.
    shipConsoleLocks: shipConsoleLocks(data.shipConsoleLocks),
    vesselActionRevisions: vesselActionRevisions(data.vesselActionRevisions),
    shipJumpStates: shipJumpStates(data.shipJumpStates),
    shipJumpTransitions: shipJumpTransitions(data.shipJumpTransitions),
    fleetRedAlert: fleetRedAlert(data.fleetRedAlert),
    admiralDirectives: normalizeAdmiralDirectives(data.admiralDirectives),
    presidentWorkspace: normalizePresidentWorkspace(data.presidentWorkspace),
    politicalCapital: normalizePoliticalCapital(data.politicalCapital),
    ...(presidentialElection ? { presidentialElection } : {}),
    ...(presidentialOffices ? { presidentialOffices } : {}),
    ...(typeof data.currentMemberIsPresident === 'boolean'
      ? { currentMemberIsPresident: data.currentMemberIsPresident } : {}),
    ...(typeof data.currentMemberBallotSubmitted === 'boolean'
      ? { currentMemberBallotSubmitted: data.currentMemberBallotSubmitted } : {}),
    ...(nebulaLoss ? { currentMemberNebulaLoss: nebulaLoss } : {}),
    ...(resolvedCrisisOutcome ? { resolvedCrisisOutcome } : {}),
    debriefMode: debriefMode(data.debriefMode),
    pressDispatch: normalizePressDispatch(data.pressDispatch),
    fleetTicker: fleetTickerState(data.fleetTicker),
    ...broadcastAudience(data.broadcastAudience),
    ...(demo ? { singlePlayerDemo: demo } : {}),
    maintenanceCycles: maintenanceCycles(data.maintenanceCycles),
    smallShipStates: currentSmallShipStates,
    ...(currentBaseCapybaraCargo ? { baseCapybaraCargo: currentBaseCapybaraCargo } : {}),
    shuttleCargo: shuttleCargo(data.shuttleCargo),
    shuttleFuelled: shuttleFuelled(data.shuttleFuelled),
    shuttleControl: shuttleControl(data.shuttleControl),
    shuttleEvacuations: shuttleEvacuations(data.shuttleEvacuations),
    serviceShuttleRecharges: serviceShuttleRecharges(data.serviceShuttleRecharges),
    ...(Object.keys(shuttleBoardingDefence(data.shuttleBoardingDefence)).length > 0
      ? { shuttleBoardingDefence: shuttleBoardingDefence(data.shuttleBoardingDefence) } : {}),
    ...(currentBlacksmithRepairs ? { blacksmithRepairs: currentBlacksmithRepairs } : {}),
    ...(currentPhiliaRepairs ? { philiaRepairs: currentPhiliaRepairs } : {}),
    ...(currentMacawRepairs ? { macawRepairs: currentMacawRepairs } : {}),
    ...(currentBoaRecycling !== undefined ? { boaRecycling: currentBoaRecycling } : {}),
    ...(currentChacauRepairs ? { chacauRepairs: currentChacauRepairs } : {}),
    ...(currentAllyRepairs ? { allyRepairs: currentAllyRepairs } : {}),
    ...(currentMaliadesState ? { maliadesState: currentMaliadesState } : {}),
    gorgoneionRepairDrones: gorgoneionRepairDrones(data.gorgoneionRepairDrones),
    warriorRepairDrones: warriorRepairDrones(data.warriorRepairDrones),
    ...(currentHighwallMining ? { highwallMining: currentHighwallMining } : {}),
    retainedShuttles: retained,
    lostShuttles: lostShuttles(data.lostShuttles),
    ...shipCounterRulingNotesField(data.shipCounterRulingNotes),
    attackScrapPickups: attackScrapPickups(data.attackScrapPickups),
    ...boaReclamationPendingField(data.boaReclamationPending),
    ...(quarantine ? { quarantineDocking: quarantine } : {}),
    shipUpgrades: shipUpgrades(data.shipUpgrades),
    shipResources: currentShipResources,
    shipDamage: shipDamage(data.shipDamage),
    fighterWingCounts: fighterWingCounts(data.fighterWingCounts),
    ...(pdfEscortWing === undefined ? {} : { pdfEscortWing }),
    shipUnrest: shipUnrest(data.shipUnrest),
    shipMutinies: shipMutinies(data.shipMutinies),
    shipActionClosures: parseShipActionClosures(data.shipActionClosures),
    shipSurvivors: shipSurvivors(data.shipSurvivors),
    populationAlerts: alertMap<PopulationAlert>(data.populationAlerts, true),
    unrestAlerts: alertMap<UnrestAlert>(data.unrestAlerts, false),
    gmControlsLocked: data.gmControlsLocked === true,
    activeRoleIds,
    shuttleDockings: shuttleManifest.dockings,
    shuttleVisitLog: shuttleManifest.visits,
    confettiUsedShipIds: Array.isArray(data.confettiUsedShipIds)
      ? data.confettiUsedShipIds
        .filter((shipId: unknown) => typeof shipId === 'string' && CONFETTI_SOURCE_IDS.has(shipId))
        .map((shipId: unknown) => parseEntityId('vessel', shipId))
        .filter((shipId): shipId is NonNullable<typeof shipId> => shipId !== undefined)
      : [],
    ...(dradisContactTriggeredAt && typeof dradisContactTriggeredAt.toDate === 'function'
      ? { dradisContactTriggeredAt: iso(dradisContactTriggeredAt) }
      : {}),
    ...(ownerUid ? { ownerUid } : {}),
    createdAt: iso(data.createdAt),
    updatedAt: iso(data.updatedAt),
  };
  const scope = recordValue(data.memberSessionScope);
  if (scope) {
    // #623: the server's per-part change signal; anything else is ignored.
    const cursor = typeof data.memberSessionCursor === 'string' && /^[0-9a-f]{64}$/.test(data.memberSessionCursor)
      ? data.memberSessionCursor : undefined;
    const vesselIds = parseEntityIdArray('vessel', scope.vesselIds);
    const craftIds = parseEntityIdArray('shuttle', scope.craftIds);
    if (typeof scope.groupId !== 'string' || !/^(fleet-[1-9][0-9]*|gm)$/.test(scope.groupId) || !vesselIds || !craftIds) {
      throw new ClientGuardError('The current member session scope is malformed.');
    }
    const projected = memberSessionProjection(session, { groupId: scope.groupId, vesselIds, craftIds });
    // The server already audience-filtered the debrief for this reader.
    if (session.debriefSnapshot) projected.debriefSnapshot = session.debriefSnapshot;
    // The server named the ships this reader's part holds (#644). This local
    // scope carries no split marker, and the Press scope names no vessels, so
    // the second projection cannot rebuild it.
    if (session.broadcastAudience) projected.broadcastAudience = session.broadcastAudience;
    if (cursor) projected.memberSessionCursor = cursor;
    // 613-A-parity: the server attached this reader's own lost ship's open die
    // face after its projection; the local projection has no copy to rebuild it.
    if (session.currentMemberNebulaLoss) projected.currentMemberNebulaLoss = session.currentMemberNebulaLoss;
    // Table parity C2: the server kept only the craft lost with this reader's own part's ships.
    if (session.lostShuttles && Object.keys(session.lostShuttles).length > 0) {
      projected.lostShuttles = session.lostShuttles;
    }
    // The server already bound this independent craft to the current Press
    // actor. Keep its validated docking/history through the second local
    // projection without giving Press any vessel operational maps.
    if (vesselIds.length === 0 && craftIds.includes('snn-press-shuttle')) {
      projected.shuttleDockings = shuttleManifest.dockings.filter(docking => docking.shuttleId === 'snn-press-shuttle');
      projected.shuttleVisitLog = shuttleManifest.visits.filter(visit => visit.shuttleId === 'snn-press-shuttle');
    }
    return projected as unknown as GameSession;
  }
  return session;
}

const CANDIDATE_DISPOSITION_OUTCOMES: readonly string[] =
  ['crossed', 'reached', 'lost', 'left-behind', 'cannibalised', 'settled'];

/** The player's own server-written candidate result; any other shape is dropped. */
function candidateDispositionFrom(value: unknown): { candidateDisposition: PlayerCandidateDisposition } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).length !== 3 || !['N', 'O', 'P'].includes(String(raw.code)) ||
      !CANDIDATE_DISPOSITION_OUTCOMES.includes(String(raw.outcome)) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1) return undefined;
  return { candidateDisposition: { code: raw.code as PlayerCandidateDisposition['code'],
    outcome: raw.outcome as PlayerCandidateDisposition['outcome'], cycle: raw.cycle as number } };
}

/** Review 8 N2 (#620): the facilitator's last escape record repair, or nothing when it does not read. */
function escapeRecordRepairNoteFrom(value: unknown): EscapeRecordRepairNote | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const note = value as Record<string, unknown>;
  const shipId = note.shipId === undefined ? undefined : parseEntityId('vessel', note.shipId);
  if (typeof note.requestId !== 'string' || (note.outcome !== 'restored' && note.outcome !== 'cleared') ||
      (note.outcome === 'restored') !== (shipId !== undefined) ||
      typeof note.replaced !== 'string' || note.replaced.length > 300 ||
      typeof note.actorUid !== 'string' || !Number.isSafeInteger(note.cycle) || (note.cycle as number) < 1 ||
      typeof note.recordedAt !== 'string' || !Number.isFinite(Date.parse(note.recordedAt))) {
    return undefined;
  }
  return {
    requestId: note.requestId, outcome: note.outcome, ...(shipId ? { shipId } : {}),
    replaced: note.replaced, actorUid: note.actorUid, cycle: note.cycle as number, recordedAt: note.recordedAt,
  };
}

function playerFrom(
  sessionId: string,
  uid: string,
  data: DocumentData,
  includeLastSeenAt = false,
): Player {
  const parsedSeatId = data.seatId === null || data.seatId === undefined
    ? null
    : parseEntityId('seat', data.seatId) ?? null;
  const parsedRoleId = data.assignedRoleId === null || data.assignedRoleId === undefined
    ? null
    : parseEntityId('role', data.assignedRoleId);
  const parsedReplacementRoleId = data.replacementRoleId === null || data.replacementRoleId === undefined
    ? null
    : parseEntityId('role', data.replacementRoleId);
  const parsedReplacementStatus = data.replacementStatus == null
    ? null
    : 'awaiting-re-role' as const;
  const parsedVesselId = data.shipPreferenceId === null || data.shipPreferenceId === undefined
    ? null
    : parseEntityId('vessel', data.shipPreferenceId);
  const parsedConsoleId = data.activeConsoleRoleId === null || data.activeConsoleRoleId === undefined
    ? null
    : parseEntityId('role', data.activeConsoleRoleId);
  const parsedFleetGroupId = data.fleetGroupId === null || data.fleetGroupId === undefined
    ? null
    : parseEntityId('group', data.fleetGroupId);
  const parsedConnectionGeneration = Number.isSafeInteger(data.connectionGeneration) &&
    (data.connectionGeneration as number) >= 1
    ? data.connectionGeneration as number
    : undefined;
  const lastSeenAtPresent = data.lastSeenAt !== undefined;
  const parsedLastSeenAt = data.lastSeenAt instanceof FirestoreTimestamp
    ? optionalIso(data.lastSeenAt)
    : undefined;
  const parsedLastSeenAtValid = lastSeenAtPresent && parsedLastSeenAt !== undefined;
  // Review 8 N1 (#620): the server's own parser, so the roster flags exactly the
  // records the server refuses and the facilitator can repair.
  const parsedEscapeState = parsePlayerEscapeState(data.escapeState);
  const escapeStateMalformed = data.escapeState != null && parsedEscapeState === undefined;
  const malformedShipId = escapeStateMalformed && typeof data.escapeState === 'object' &&
    !Array.isArray(data.escapeState) && isEscapeRecordId(data.escapeState.shipId)
    ? parseEntityId('vessel', data.escapeState.shipId) : undefined;
  const escapeRepair = escapeRecordRepairNoteFrom(data.escapeRepair);
  return {
    uid: entityId('player', uid),
    sessionId: entityId('session', sessionId),
    displayName: normalizeDisplayName(data.displayName),
    role: data.role as Player['role'],
    seatId: parsedReplacementStatus === null ? parsedSeatId : null,
    ...(parsedRoleId !== undefined ? { assignedRoleId: parsedRoleId } : {}),
    ...(parsedReplacementRoleId !== undefined
      ? { replacementRoleId: parsedReplacementStatus === null ? parsedReplacementRoleId : null }
      : {}),
    ...(data.replacementStatus !== undefined ? { replacementStatus: parsedReplacementStatus } : {}),
    ...(parsedVesselId !== undefined ? { shipPreferenceId: parsedVesselId } : {}),
    ...(parsedConsoleId !== undefined
      ? { activeConsoleRoleId: parsedReplacementStatus === null ? parsedConsoleId : null }
      : {}),
    ...(parsedFleetGroupId !== undefined ? { fleetGroupId: parsedFleetGroupId } : {}),
    ...(parsedEscapeState
      ? { escapeState: parsedEscapeState as PlayerEscapeState }
      : escapeStateMalformed
        ? { escapeStateMalformed: true as const, ...(malformedShipId ? { escapeStateMalformedShipId: malformedShipId } : {}) }
        : {}),
    ...(escapeRepair ? { escapeRepair } : {}),
    // 0.6.4 (#596 X2): the server's own reading of a kick (`isKickedRecord`): any stored kickedAt that is not null.
    ...(data.kickedAt != null ? { kicked: true as const } : {}),
    ...(candidateDispositionFrom(data.candidateDisposition) ?? {}),
    ...(typeof data.connected === 'boolean' ? { connected: data.connected } : {}),
    ...(includeLastSeenAt && lastSeenAtPresent
      ? { lastSeenAtValid: parsedLastSeenAtValid }
      : {}),
    ...(includeLastSeenAt && parsedLastSeenAtValid
      ? { lastSeenAt: parsedLastSeenAt }
      : {}),
    ...(parsedConnectionGeneration === undefined ? {} : {
      connectionGeneration: parsedConnectionGeneration,
    }),
    joinedAt: iso(data.joinedAt),
  };
}

function replacementEligibilityFrom(
  sessionId: string,
  targetUid: string,
  data: DocumentData,
): ReplacementEligibilityProjection | undefined {
  const parsedSessionId = parseEntityId('session', data.sessionId);
  const parsedTargetUid = parseEntityId('player', data.targetUid);
  const reason = REPLACEMENT_ELIGIBILITY_REASONS.find((value) => value === data.reason);
  if (parsedSessionId !== sessionId || parsedTargetUid !== targetUid ||
      typeof data.eligible !== 'boolean' || !reason ||
      !Number.isSafeInteger(data.revision) || data.revision < 1 ||
      data.revision >= Number.MAX_SAFE_INTEGER) return undefined;
  return {
    sessionId: parsedSessionId,
    targetUid: parsedTargetUid,
    eligible: data.eligible,
    reason,
    revision: data.revision,
    ...(data.recordedAt ? { recordedAt: iso(data.recordedAt) } : {}),
  };
}

function seatFrom(sessionId: string, id: string, data: DocumentData): Seat {
  const roleId = parseEntityId('role', data.roleId) ?? entityId('role', id);
  const seatId = entityId('seat', id);
  const parsedFactionId = data.factionId === null || data.factionId === undefined
    ? null
    : parseEntityId('vessel', data.factionId);
  const parsedHolderUid = data.holderUid === null || data.holderUid === undefined
    ? null
    : parseEntityId('player', data.holderUid) ?? null;
  const metadata = ROLE_SEAT_METADATA[roleId];
  return {
    id: seatId,
    sessionId: entityId('session', sessionId),
    roleId,
    label: typeof data.label === 'string' ? data.label : metadata?.label ?? roleId,
    factionId: parsedFactionId ?? (metadata?.factionId ? entityId('vessel', metadata.factionId) : null),
    status: data.status as Seat['status'],
    holderUid: parsedHolderUid,
    claimedAt: data.claimedAt ? iso(data.claimedAt) : null,
  };
}

export interface SessionStateHandlers {
  /** The app always chooses explicitly from the current authenticated player role. */
  readonly sessionReadAudience?: 'member' | 'gm';
  readonly onSession: (session: GameSession) => void;
  /** Audience-scoped navigation/discovery projection for this member. */
  readonly onPlayerDiscovery?: (projection: PlayerDiscoveryProjection | null) => void;
  /** Facilitator-only organiser navigation/chart projection. */
  readonly onGmDiscovery?: (projection: GmDiscoveryProjection | null) => void;
  /** Whether the accepted session snapshot is backed by server authority. */
  readonly onSessionFreshness?: (fresh: boolean) => void;
  /** Retain accepted server authority when an equivalent listener is restarted. */
  readonly sessionSnapshotAuthority?: SessionSnapshotAuthority;
  readonly onPlayer: (player: Player) => void;
  readonly onKicked: () => void;
  readonly onSeats: (seats: readonly Seat[]) => void;
  readonly onPrivateLoyalty?: (loyalty: PrivateLoyalty | null) => void;
  readonly onWolfCultIntelligence?: (intelligence: WolfCultIntelligence | null) => void;
  readonly onArbourVision?: (vision: ArbourVision | null) => void;
  readonly onRoleBrief?: (brief: RoleBrief | null) => void;
  readonly onAwayMissionHandPointer?: (pointer: AwayMissionHandPointer | null) => void;
  readonly onAwayMissionHand?: (hand: AwayMissionHand | null) => void;
  readonly onAwayMissionHandPointers?: (pointers: readonly AwayMissionHandPointer[]) => void;
  readonly onAwayMissionHands?: (hands: readonly AwayMissionHand[]) => void;
  readonly onGmAwayMissionHandPointers?: (pointers: readonly AwayMissionHandPointer[]) => void;
  readonly onCommissarPurgeAuthority?: (authority: CommissarPurgeAuthority | null) => void;
  readonly onFacilitatorRuleCall?: (call: FacilitatorRuleCall | null) => void;
  /** Whether the accepted player projection came from the server. */
  readonly onPlayerFreshness?: (fresh: boolean) => void;
  readonly onSetupReceipt?: (receipt: SetupReceipt | null) => void;
  /**
   * A listener failed. `expected-refusal` marks a refusal that is not a lost
   * connection or membership: the first refusal of the player's own brief,
   * which the rules give when none is dealt to them (#666). Membership loss is
   * signalled by the player document and the member read instead. `denied`
   * marks a rules refusal (permission-denied or not-found) of the seats
   * queries, the session document (full readers) or the player document: the
   * server answered (#666 BF1). Those are the listeners that pass their error
   * on; the others report a denial without an argument (the brief listener's
   * restarted listens report none), as with every other failure, such as a
   * member read that did not answer.
   */
  readonly onError: (failure?: SessionListenerFailure) => void;
}

export type SessionListenerFailure = 'expected-refusal' | 'denied';

/** A Firestore listener error the rules gave: the server answered with a refusal (#666 BF1). */
function listenerDenied(failure: unknown): boolean {
  const code = typeof failure === 'object' && failure !== null && 'code' in failure ? failure.code : undefined;
  return code === 'permission-denied' || code === 'not-found';
}

// App owns one session identity at a time. Keep a generation so an older
// listener's cleanup cannot clear private state that a replacement listener
// has already hydrated.
let currentSessionSubscriptionToken: symbol | undefined;
// #671: the current session listener's way to reopen a refused own-brief listen.
let reopenRefusedPressBrief: () => void = () => undefined;

/**
 * A Press holder who was not connected when the game started is dealt the
 * brief when their Press console claim reaches the server (#671). That deal
 * changes nothing the session listener watches, so the accepted claim calls
 * this: it reopens the current listener's refused own-brief listen once, and
 * only while its player holds the Press in play. The rules still decide what
 * that listen may read.
 */
export function reopenRoleBriefAfterPressClaim(): void {
  reopenRefusedPressBrief();
}

/**
 * How long a member's current-session read may take before the feed abandons it.
 * A read answers in well under a second, and a cold start in a few seconds.
 */
const MEMBER_SESSION_READ_TIMEOUT_MS = 15_000;

/** Keep the local snapshot current while Firestore handles reconnect/cache replay. */
export function subscribeSessionState(
  sessionId: string,
  uid: string,
  handlers: SessionStateHandlers,
): Unsubscribe {
  const database = db();
  let subscribed = true;
  const subscriptionToken = Symbol('session-subscription');
  let gmDiscoveryTerminated = false;
  currentSessionSubscriptionToken = subscriptionToken;
  const sessionDocument = handlers.sessionReadAudience === 'member'
    ? undefined : doc(database, `sessions/${sessionId}`);
  const sessionSnapshotAuthority =
    handlers.sessionSnapshotAuthority ?? createSessionSnapshotAuthority();
  // A facilitator listener reads the raw root, so no member confirmation
  // outlives it (#666).
  if (handlers.sessionReadAudience !== 'member') sessionSnapshotAuthority.confirmedMemberActor = undefined;
  let acceptsWolfCultRevision = createMonotonicRevisionGate();
  let acceptsArbourVisionRevision = createMonotonicRevisionGate();
  let unsubscribeWolfCult: Unsubscribe = () => undefined;
  let unsubscribeArbourVision: Unsubscribe = () => undefined;
  let unsubscribePrivateLoyalty: Unsubscribe = () => undefined;
  let wolfCultListenerGeneration = 0;
  let arbourVisionListenerGeneration = 0;
  let privateLoyaltyListenerGeneration = 1;
  let privateLoyaltyListenerBroken = false;
  let lastPrivateLoyaltyKind: string | null = null;
  let startWolfCultListener: (resetRevision: boolean) => void = () => undefined;
  let startArbourVisionListener: (resetRevision: boolean) => void = () => undefined;
  let startPrivateLoyaltyListener: () => void = () => undefined;
  let unsubscribeAwayMissionHands: Unsubscribe[] = [];
  let awayMissionHandListenerGeneration = 0;
  // Some listeners pass this directly as their error callback. The explicit
  // marker is forwarded, and so is a rules denial, as 'denied'; any other
  // Firestore error object is reported without an argument.
  const onError = (failure?: unknown) => {
    if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
    if (failure === 'expected-refusal') handlers.onError('expected-refusal');
    else if (listenerDenied(failure)) handlers.onError('denied');
    else handlers.onError();
  };
  let sessionConfirmationInFlight = false;
  let sessionConfirmationWanted = false;
  const confirmAmbiguousSession = () => {
    if (!sessionDocument) return;
    // A server-sourced listener event does not carry a public Firestore write
    // version. Some session writers leave updatedAt unchanged, so changed
    // equal/unversioned events may predate a callable reply or another event.
    // A fresh server read establishes current document content after the
    // accepted write; an authority-version fence rejects an older read result.
    sessionConfirmationWanted = true;
    handlers.onSessionFreshness?.(false);
    if (sessionConfirmationInFlight) return;
    sessionConfirmationInFlight = true;
    void (async () => {
      while (sessionConfirmationWanted && subscribed &&
          currentSessionSubscriptionToken === subscriptionToken) {
        sessionConfirmationWanted = false;
        const startingVersion = sessionSnapshotAuthorityVersion(sessionSnapshotAuthority);
        let confirmed;
        try {
          confirmed = await getDocFromServer(sessionDocument);
        } catch {
          if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) break;
          if (sessionConfirmationWanted ||
              sessionSnapshotAuthorityVersion(sessionSnapshotAuthority) !== startingVersion) {
            sessionConfirmationWanted = true;
            continue;
          }
          onError();
          break;
        }
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) break;
        if (sessionConfirmationWanted ||
            sessionSnapshotAuthorityVersion(sessionSnapshotAuthority) !== startingVersion) {
          sessionConfirmationWanted = true;
          continue;
        }
        if (!confirmed?.exists()) {
          onError();
          break;
        }
        const confirmedData = confirmed.data();
        const session = sessionFrom(sessionId, confirmedData);
        const readCursor = serverAuthorityCursor(confirmed, confirmedData);
        const previousCursor = sessionSnapshotAuthority.latestServerAuthorityCursor;
        // The server read can confirm a current document whose stored
        // updatedAt went backward. Keep the old floor in that case, but raise
        // it when the confirmed document has a later comparable timestamp.
        const raisedCursor = readCursor &&
          (!previousCursor || laterServerAuthorityCursor(readCursor, previousCursor))
          ? readCursor : undefined;
        if (hasSameServerSessionProjection(sessionSnapshotAuthority, session)) {
          if (raisedCursor && !acceptServerSessionAuthority(
            sessionSnapshotAuthority, session, raisedCursor,
          )) {
            onError();
            break;
          }
          handlers.onSessionFreshness?.(true);
        } else if (acceptServerSessionAuthority(
          sessionSnapshotAuthority, session, raisedCursor, false, true, true,
        )) {
          deliverSession(session);
          handlers.onSessionFreshness?.(true);
        } else {
          onError();
        }
      }
      sessionConfirmationInFlight = false;
    })();
  };
  const startAwayMissionHandListeners = (pointers: readonly AwayMissionHandPointer[]) => {
    unsubscribeAwayMissionHands.forEach((unsubscribe) => unsubscribe());
    unsubscribeAwayMissionHands = [];
    const generation = ++awayMissionHandListenerGeneration;
    if (pointers.length === 0 || (!handlers.onAwayMissionHand && !handlers.onAwayMissionHands)) {
      handlers.onAwayMissionHand?.(null);
      handlers.onAwayMissionHands?.([]);
      return;
    }
    const hands = new Map<string, AwayMissionHand>();
    const publishHands = () => {
      const next = pointers.flatMap((pointer) => {
        const hand = hands.get(pointer.handId);
        return hand ? [hand] : [];
      });
      handlers.onAwayMissionHands?.(next);
      handlers.onAwayMissionHand?.(next[0] ?? null);
    };
    pointers.forEach((pointer) => {
      const unsubscribe = onSnapshot(
        doc(database, `sessions/${sessionId}/awayMissionHands/${pointer.handId}`),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
              generation !== awayMissionHandListenerGeneration) return;
          if (snapshot.metadata?.fromCache === true) return;
          const hand = snapshot.exists() ? awayMissionHand(snapshot.data(), sessionId, uid) : null;
          if (hand) hands.set(pointer.handId, hand);
          else hands.delete(pointer.handId);
          publishHands();
        },
        (error: { readonly code?: string }) => {
          if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
              generation !== awayMissionHandListenerGeneration) return;
          if (error.code === 'permission-denied' || error.code === 'not-found') {
            hands.delete(pointer.handId);
            publishHands();
            return;
          }
          onError();
        },
      );
      unsubscribeAwayMissionHands.push(unsubscribe);
    });
  };
  let memberFeedRefresh: () => void = () => undefined;
  let memberActorFingerprint: string | undefined;
  // Actors this listener accepted a member read for before its first player
  // snapshot, when there was no actor yet to check the read against.
  const unverifiedReadFingerprints = new Set<string>();
  let memberActorEpoch = 0;
  let memberActorAvailable: boolean | undefined;
  let memberPlayer: Player | undefined;
  let memberSessionConfirmed = false;
  let pendingMemberDiscovery: PlayerDiscoveryProjection | undefined;
  // This subscription's newest discovery event, if it was a fresh server
  // projection for the current actor. A failed member read withdraws the
  // group's candidate names until the server re-sends them, but the discovery
  // listener re-sends nothing while it stays connected and the document is
  // unchanged, so the next accepted read re-sends this one (#666 S2).
  let lastServerMemberDiscovery: PlayerDiscoveryProjection | undefined;
  const publishPendingMemberDiscovery = () => {
    if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
        !memberSessionConfirmed || memberActorAvailable !== true || !pendingMemberDiscovery) return;
    const projection = pendingMemberDiscovery;
    pendingMemberDiscovery = undefined;
    handlers.onPlayerDiscovery?.(projection.groupId === memberPlayer?.fleetGroupId ? projection : null);
  };
  const revokeMemberActor = () => {
    if (handlers.sessionReadAudience !== 'member') return;
    memberActorAvailable = false;
    memberSessionConfirmed = false;
    sessionSnapshotAuthority.confirmedMemberActor = undefined;
    pendingMemberDiscovery = undefined;
    lastServerMemberDiscovery = undefined;
    memberActorEpoch += 1;
    if (memberPlayer) {
      memberPlayer = { ...memberPlayer, connected: false };
      handlers.onPlayer(memberPlayer);
    }
    handlers.onPlayerFreshness?.(false);
    handlers.onSessionFreshness?.(false);
  };
  // The member read is scoped by group, assignment and console. A reconnect
  // only advances connectionGeneration, which scopes nothing the member reads,
  // so it is not an actor change and keeps the session live (#666).
  const actorFingerprint = (actor: { readonly fleetGroupId?: string | null;
      readonly assignedRoleId?: string | null; readonly activeConsoleRoleId?: string | null }) => JSON.stringify([
    actor.fleetGroupId, actor.assignedRoleId ?? null, actor.activeConsoleRoleId ?? null,
  ]);
  // What a restarted listener must match to inherit the confirmed actor: the
  // fingerprint plus every other player field the member read is scoped by.
  const confirmedActorKey = (player: Player) => JSON.stringify([
    actorFingerprint(player), player.role, player.seatId ?? null, player.replacementRoleId ?? null,
    player.replacementStatus ?? null,
  ]);
  // Seats: a facilitator reads every seat at once. A member's seat listener
  // starts with each accepted projection and restarts when their part changes:
  // while the fleet is split (#649) the rules give a member only the seats of
  // ships in their own part, so the query names those ships.
  let stopSeats: Unsubscribe = () => undefined;
  let seatAudienceKey: string | undefined;
  // A seat that names no ship of the reader's part (a Joint Engineering Union
  // seat) never answers the part query, so the reader's own seat is read by
  // its holder as well, which the rules allow (#645).
  const startSeats = (partShipIds: readonly string[] | undefined, ownSeatRoleId?: string | null): Unsubscribe => {
    const ownSeatRole = typeof ownSeatRoleId === 'string' ? parseEntityId('role', ownSeatRoleId) : undefined;
    const ownSeatFaction = ownSeatRole ? ROLE_SEAT_METADATA[ownSeatRole]?.factionId : undefined;
    const readOwnSeat = partShipIds !== undefined && partShipIds.length > 0 && ownSeatFaction != null &&
      !partShipIds.includes(ownSeatFaction);
    const key = partShipIds ? JSON.stringify([partShipIds, readOwnSeat]) : '*';
    if (key !== seatAudienceKey) {
      seatAudienceKey = key;
      stopSeats();
      stopSeats = () => undefined;
      if (partShipIds && partShipIds.length === 0) handlers.onSeats([]);
      else {
        const seats = collection(database, `sessions/${sessionId}/seats`);
        const delivered: (Seat[] | undefined)[] = readOwnSeat ? [undefined, undefined] : [undefined];
        const listen = (source: Query | CollectionReference, index: number) => onSnapshot(source,
          { includeMetadataChanges: true }, (snapshot) => {
            if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
            if (snapshot.metadata?.fromCache === true && sessionSnapshotAuthority.hasServerSessionAuthority) return;
            delivered[index] = snapshot.docs
              .map((seat) => seatFrom(sessionId, seat.id, seat.data()))
              .filter((seat) => seat.roleId !== 'press-officer');
            if (delivered.some(entry => entry === undefined)) return;
            handlers.onSeats([...new Map(delivered.flatMap(entry => entry ?? []).map(seat => [seat.id, seat])).values()]);
          }, onError);
        const stops = [listen(partShipIds ? query(seats, where('factionId', 'in', [...partShipIds])) : seats, 0)];
        if (readOwnSeat) stops.push(listen(query(seats, where('holderUid', '==', uid)), 1));
        stopSeats = () => stops.forEach(stop => stop());
      }
    }
    return () => stopSeats();
  };
  const startMemberSessionFeed = (): Unsubscribe => {
    // Reads are serialized, so one that never answers (a phone waking on a dead
    // connection) would hold back every later read until the Functions SDK gives
    // up after 70 s. Abandon it sooner; the feed treats that as a failed read and
    // polls again, and the abandoned reply is never delivered (#666).
    const read = (payload: { readonly sessionId: string }) => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([
        callableCommandTransport.call('getCurrentMemberSession', payload),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new ClientGuardError('The current member read did not answer.')),
            MEMBER_SESSION_READ_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timeout));
    };
    let stopped = false;
    let pending = false;
    let wanted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => !stopped && subscribed && currentSessionSubscriptionToken === subscriptionToken &&
      memberActorAvailable !== false;
    const refresh = () => {
      if (!current()) return;
      wanted = true;
      if (pending) return;
      pending = true;
      if (timer) clearTimeout(timer);
      void (async () => {
        while (wanted && current()) {
          wanted = false;
          const actorEpoch = memberActorEpoch;
          const startingVersion = sessionSnapshotAuthorityVersion(sessionSnapshotAuthority);
          try {
            const response = recordValue(await read({ sessionId }));
            if (!current()) break;
            if (actorEpoch !== memberActorEpoch || startingVersion !== sessionSnapshotAuthorityVersion(sessionSnapshotAuthority)) {
              wanted = true;
              continue;
            }
            const data = recordValue(response?.session);
            const scope = recordValue(data?.memberSessionScope);
            if (response?.type !== 'current-member-session' || response.sessionId !== sessionId ||
                response.actorUid !== uid || !data || !scope || response.groupId !== scope.groupId) {
              throw new ClientGuardError('The current member read is malformed.');
            }
            const fingerprint = actorFingerprint({ fleetGroupId: response.groupId as string,
              assignedRoleId: response.assignedRoleId as string | null,
              activeConsoleRoleId: response.activeConsoleRoleId as string | null });
            if (memberActorFingerprint !== undefined && memberActorFingerprint !== fingerprint) {
              sessionSnapshotAuthority.confirmedMemberActor = undefined;
              handlers.onSessionFreshness?.(false);
              break;
            }
            const session = sessionFrom(sessionId, data);
            // This serialized transaction read confirms current content even if a legacy
            // writer did not advance its timestamp. A changed callable cursor fences it.
            // It began after the last accepted payload, so it is current (#623 S13).
            if (acceptServerSessionAuthority(sessionSnapshotAuthority, session, undefined, false, true, true)) {
              if (memberActorFingerprint === undefined) unverifiedReadFingerprints.add(fingerprint);
              deliverSession(session);
              startSeats(readerFleetPartShipIds(session),
                typeof response.assignedRoleId === 'string' ? response.assignedRoleId : null);
              memberSessionConfirmed = true;
              // A read that answers before this listener's first player
              // snapshot confirms no actor, so the earlier one stays on record.
              if (memberPlayer) sessionSnapshotAuthority.confirmedMemberActor = confirmedActorKey(memberPlayer);
              handlers.onSessionFreshness?.(true);
              publishPendingMemberDiscovery();
            }
          } catch {
            if (current() && actorEpoch === memberActorEpoch) {
              memberSessionConfirmed = false;
              sessionSnapshotAuthority.confirmedMemberActor = undefined;
              pendingMemberDiscovery = lastServerMemberDiscovery;
              handlers.onSessionFreshness?.(false);
              onError();
            }
          }
        }
        pending = false;
        if (current()) timer = setTimeout(refresh, 5_000);
      })();
    };
    memberFeedRefresh = refresh;
    refresh();
    return () => { stopped = true; if (timer) clearTimeout(timer); memberFeedRefresh = () => undefined; };
  };
  // The rules refuse a listen on an own brief that does not exist yet, which
  // ends that listener (#670). A player who joined in the lobby, or is being
  // re-roled, would then never see the brief dealt later. Listen again only
  // when the server's player projection carries a different assignment than
  // the one the listener was refused under, so a refusal cannot loop. A
  // restarted listen is refused under the assignment it started for, so a
  // refusal that arrives after a newer assignment listens once more.
  let unsubscribeRoleBrief: Unsubscribe = () => undefined;
  let roleBriefListenerGeneration = 0;
  let roleBriefListenerBroken = false;
  let roleBriefRefusedAssignment: string | undefined;
  let currentRoleBriefAssignment: string | undefined;
  const startRoleBriefListener = (): Unsubscribe => {
    unsubscribeRoleBrief();
    const generation = ++roleBriefListenerGeneration;
    // The first listen starts before any player snapshot; it keeps the
    // assignment current when its refusal arrives.
    const listenAssignment = currentRoleBriefAssignment;
    roleBriefListenerBroken = false;
    unsubscribeRoleBrief = onSnapshot(
      doc(database, `sessions/${sessionId}/roleBriefs/${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== roleBriefListenerGeneration) return;
        if (snapshot.metadata?.fromCache === true) return;
        handlers.onRoleBrief?.(
          snapshot.exists() ? roleBrief(snapshot.data(), sessionId, uid) : null,
        );
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== roleBriefListenerGeneration) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          roleBriefListenerBroken = true;
          roleBriefRefusedAssignment = listenAssignment ?? currentRoleBriefAssignment;
          handlers.onRoleBrief?.(null);
          // A restarted listener's refusal is the expected "not dealt yet".
          if (generation > 1) {
            if (roleBriefRefusedAssignment !== currentRoleBriefAssignment) startRoleBriefListener();
            return;
          }
          // The first is reported, as the same expected refusal (#666).
          onError('expected-refusal');
          // The first listen starts before any player snapshot, so its refusal
          // may predate the assignment a snapshot has shown since. When that
          // assignment is one the server deals a brief with, listen once more
          // under it (#670 N7). That listen's own refusal is attributed to the
          // assignment it started for, so this cannot loop.
          if (subscribed && currentSessionSubscriptionToken === subscriptionToken &&
              generation === roleBriefListenerGeneration && listenAssignment === undefined &&
              roleBriefPlayer !== undefined && assignmentHoldsBrief(roleBriefPlayer)) {
            startRoleBriefListener();
          }
          return;
        }
        onError();
      },
    );
    return () => {
      roleBriefListenerGeneration += 1;
      unsubscribeRoleBrief();
    };
  };
  // #671: claiming the Press clears assignedRoleId, and startGame deals the
  // Press holder's brief without touching their player record. For the Press
  // holder alone, the session reaching play is therefore part of the key, so a
  // refused listen restarts once when the start deals the brief.
  let roleBriefSessionInPlay = false;
  let roleBriefPlayer: Player | undefined;
  // Whether the server deals this assignment a brief: a cast or replacement
  // role held with current role authority, or the Press once play starts. A
  // lobby joiner, a facilitator or a player awaiting re-role has none.
  const assignmentHoldsBrief = (player: Player) => player.role === 'player' &&
    player.replacementStatus == null &&
    Boolean(player.assignedRoleId || player.replacementRoleId ||
      (roleBriefSessionInPlay && pressHolderBriefRoleId(player)));
  const restartRoleBriefListenerForAssignment = (player: Player) => {
    roleBriefPlayer = player;
    currentRoleBriefAssignment = [
      player.role, player.assignedRoleId ?? '', player.replacementRoleId ?? '', player.replacementStatus ?? '',
      roleBriefSessionInPlay ? pressHolderBriefRoleId(player) ?? '' : '',
    ].join(':');
    if (!handlers.onRoleBrief || !roleBriefListenerBroken ||
        currentRoleBriefAssignment === roleBriefRefusedAssignment) return;
    startRoleBriefListener();
  };
  const reopenForPressClaim = () => {
    if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken || !handlers.onRoleBrief ||
        !roleBriefListenerBroken || !roleBriefPlayer || !assignmentHoldsBrief(roleBriefPlayer) ||
        !pressHolderBriefRoleId(roleBriefPlayer)) return;
    startRoleBriefListener();
  };
  reopenRefusedPressBrief = reopenForPressClaim;
  const deliverSession = (session: GameSession, fromCache = false) => {
    handlers.onSession(session);
    if (fromCache) return;
    const inPlay = !['lobby', 'casting', 'briefing'].includes(session.phase);
    if (inPlay === roleBriefSessionInPlay) return;
    roleBriefSessionInPlay = inPlay;
    if (roleBriefPlayer) restartRoleBriefListenerForAssignment(roleBriefPlayer);
  };
  const unsubscribes = [
    sessionDocument ? onSnapshot(sessionDocument, { includeMetadataChanges: true }, (snapshot) => {
      if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
      if (snapshot.exists()) {
        const fromCache = snapshot.metadata?.fromCache === true;
        // A cache callback can arrive after Firestore has delivered a newer
        // server snapshot. It remains useful for the first render, but never
        // gets to roll back accepted authority or its freshness signal.
        if (fromCache && sessionSnapshotAuthority.hasServerSessionAuthority) return;
        const data = snapshot.data();
        const session = sessionFrom(snapshot.id, data);
        if (!fromCache) {
          const cursor = serverAuthorityCursor(snapshot, data);
          const sameSessionProjection = hasSameServerSessionProjection(sessionSnapshotAuthority, session);
          const sameCursor = sameServerAuthorityCursor(
            sessionSnapshotAuthority.latestServerAuthorityCursor,
            cursor,
          );
          if (sessionSnapshotAuthority.hasServerSessionAuthority && sameSessionProjection &&
              (cursor === undefined || sameCursor)) {
            // A server-confirmed copy of the accepted content restores freshness
            // without replaying it. A matching updatedAt alone is insufficient:
            // some session writes do not advance that field.
            if (!sessionConfirmationInFlight) handlers.onSessionFreshness?.(true);
            return;
          }
          const previousCursor = sessionSnapshotAuthority.latestServerAuthorityCursor;
          const ambiguousChange = sessionSnapshotAuthority.hasServerSessionAuthority &&
            !sameSessionProjection &&
            (cursor === undefined || previousCursor === undefined ||
              !laterServerAuthorityCursor(cursor, previousCursor));
          if (ambiguousChange) {
            confirmAmbiguousSession();
            return;
          }
          if (!acceptServerSessionAuthority(
            sessionSnapshotAuthority,
            session,
            cursor,
          )) {
            // A later server snapshot the lifecycle fence refused is either a
            // delayed one or the server's own lowered phase revision (#623 S13).
            // A fresh server read decides, instead of freezing until the cycle ends.
            confirmAmbiguousSession();
            return;
          }
        }
        deliverSession(session, fromCache);
        if (fromCache) {
          handlers.onSessionFreshness?.(false);
        } else {
          handlers.onSessionFreshness?.(true);
        }
      }
      else onError();
    }, onError) : startMemberSessionFeed(),
    onSnapshot(doc(database, `sessions/${sessionId}/players/${uid}`), { includeMetadataChanges: true }, (snapshot) => {
      if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      // Player role/seat projections are part of the same reconnect identity.
      // Once the session cursor is server-authoritative, a delayed cached
      // projection must not replace the role or seat used by the UI.
      if (fromCache && sessionSnapshotAuthority.hasServerSessionAuthority) return;
      // A cached kickedAt is not enough to tear down the persisted identity;
      // wait for the server projection to confirm that terminal decision.
      if (snapshot.exists() && snapshot.get('kickedAt') && !fromCache) {
        revokeMemberActor();
        handlers.onKicked();
      } else if (snapshot.exists() && snapshot.get('connected') === true) {
        const player = playerFrom(sessionId, uid, snapshot.data());
        if (!fromCache && handlers.sessionReadAudience === 'member') {
          const nextFingerprint = actorFingerprint(player);
          if (memberActorAvailable !== true || nextFingerprint !== memberActorFingerprint) {
            if (memberActorFingerprint !== undefined && nextFingerprint !== memberActorFingerprint) {
              pendingMemberDiscovery = undefined;
              lastServerMemberDiscovery = undefined;
            }
            // A listener the App restarted after a resume inherits the actor an
            // earlier listener confirmed, so the session stays live while this
            // listener's own first read is in flight (#666). It does not if a
            // read it accepted before this snapshot answered for another actor.
            const inheritsConfirmedActor = memberActorFingerprint === undefined &&
              sessionSnapshotAuthority.confirmedMemberActor === confirmedActorKey(player) &&
              [...unverifiedReadFingerprints].every(read => read === nextFingerprint);
            unverifiedReadFingerprints.clear();
            memberActorAvailable = true;
            memberSessionConfirmed = false;
            memberActorFingerprint = nextFingerprint;
            memberActorEpoch += 1;
            if (!inheritsConfirmedActor) {
              sessionSnapshotAuthority.confirmedMemberActor = undefined;
              handlers.onSessionFreshness?.(false);
            }
          }
        }
        memberPlayer = player;
        handlers.onPlayer(player);
        if (!fromCache) memberFeedRefresh();
        handlers.onPlayerFreshness?.(!fromCache);
        if (!fromCache) publishPendingMemberDiscovery();
        // A legacy listener can terminate while the document is absent. A
        // same-UID assignment updates this player projection atomically with
        // its private card, giving us a safe point to rebind that listener.
        startPrivateLoyaltyListener();
        if (!fromCache) restartRoleBriefListenerForAssignment(player);
      } else {
        if (!fromCache) revokeMemberActor();
        onError();
      }
    }, (error: { readonly code?: string }) => {
      if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
      if (error.code === 'permission-denied' || error.code === 'not-found') revokeMemberActor();
      onError(error);
    }),
    ...(handlers.onPlayerDiscovery ? [onSnapshot(
      doc(database, `sessions/${sessionId}/playerDiscoveries/${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (handlers.sessionReadAudience === 'member') {
          // A resumed member's discovery can arrive before the actor/feed that
          // authorizes it. Publishing it early loses it when App withdraws
          // unconfirmed state. Hold only this subscription's fresh server
          // event, then deliver after both independent authorities confirm.
          pendingMemberDiscovery = memberActorAvailable === false || snapshot.metadata?.fromCache === true || !snapshot.exists()
            ? undefined : playerDiscoveryProjection(snapshot.data());
          lastServerMemberDiscovery = pendingMemberDiscovery;
          if (!pendingMemberDiscovery) handlers.onPlayerDiscovery?.(null);
          else publishPendingMemberDiscovery();
          return;
        }
        if (snapshot.metadata?.fromCache === true && sessionSnapshotAuthority.hasServerSessionAuthority) return;
        const projection = snapshot.exists() ? playerDiscoveryProjection(snapshot.data()) ?? null : null;
        handlers.onPlayerDiscovery?.(snapshot.metadata?.fromCache === true &&
          projection?.candidateReveals?.length
          ? { ...projection, candidateReveals: [] }
          : projection);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        pendingMemberDiscovery = undefined;
        lastServerMemberDiscovery = undefined;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onPlayerDiscovery?.(null);
          return;
        }
        onError();
      },
    )] : []),
    ...(handlers.onGmDiscovery ? [onSnapshot(
      doc(database, `sessions/${sessionId}/gmDiscovery/current`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || gmDiscoveryTerminated || currentSessionSubscriptionToken !== subscriptionToken) return;
        // A cached chart is not a fresh privilege check. Clear it immediately,
        // then wait for the server listener to reauthorize the current GM.
        if (snapshot.metadata?.fromCache === true) {
          handlers.onGmDiscovery?.(null);
          return;
        }
        handlers.onGmDiscovery?.(snapshot.exists()
          ? gmDiscoveryProjection(snapshot.data(), sessionId) ?? null
          : null);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          gmDiscoveryTerminated = true;
          handlers.onGmDiscovery?.(null);
          return;
        }
        onError();
      },
    )] : []),
    handlers.sessionReadAudience === 'member' ? () => stopSeats() : startSeats(undefined),
    ...(handlers.onPrivateLoyalty ? [unsubscribePrivateLoyalty = onSnapshot(
      doc(database, `sessions/${sessionId}/secrets/loyalty-${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (privateLoyaltyListenerGeneration !== 1) return;
        if (snapshot.metadata?.fromCache === true) return;
        privateLoyaltyListenerBroken = false;
        const next = snapshot.exists() ? privateLoyalty(snapshot.get('payload'), uid) : null;
        const nextKind = next?.kind ?? null;
        if (nextKind !== lastPrivateLoyaltyKind) {
          if (nextKind === 'wolf-cult') startWolfCultListener(true);
          else {
            unsubscribeWolfCult();
            wolfCultListenerGeneration += 1;
            handlers.onWolfCultIntelligence?.(null);
          }
          if (nextKind === 'universal-arbour') startArbourVisionListener(true);
          else {
            unsubscribeArbourVision();
            arbourVisionListenerGeneration += 1;
            handlers.onArbourVision?.(null);
          }
          lastPrivateLoyaltyKind = nextKind;
        }
        handlers.onPrivateLoyalty?.(next);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          privateLoyaltyListenerBroken = true;
          unsubscribeWolfCult();
          unsubscribeArbourVision();
          wolfCultListenerGeneration += 1;
          arbourVisionListenerGeneration += 1;
          lastPrivateLoyaltyKind = null;
          handlers.onWolfCultIntelligence?.(null);
          handlers.onArbourVision?.(null);
          handlers.onPrivateLoyalty?.(null);
          return;
        }
        onError();
      },
    )] : []),
    ...(handlers.onRoleBrief ? [startRoleBriefListener()] : []),
    ...(handlers.onCommissarPurgeAuthority ? [onSnapshot(
      doc(database, `sessions/${sessionId}/commissarPurgeAuthority/${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (snapshot.metadata?.fromCache === true) return;
        handlers.onCommissarPurgeAuthority?.(
          snapshot.exists() ? commissarPurgeAuthority(snapshot.data(), sessionId) : null,
        );
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onCommissarPurgeAuthority?.(null);
          return;
        }
        onError();
      },
    )] : []),
    ...(handlers.onFacilitatorRuleCall ? [onSnapshot(
      doc(database, `sessions/${sessionId}/facilitatorRuleCalls/recipient-${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (snapshot.metadata?.fromCache === true) return;
        handlers.onFacilitatorRuleCall?.(
          snapshot.exists() ? facilitatorRuleCall(snapshot.data(), sessionId, uid) : null,
        );
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onFacilitatorRuleCall?.(null);
          return;
        }
        onError();
      },
    )] : []),
    ...((handlers.onAwayMissionHandPointer || handlers.onAwayMissionHand ||
      handlers.onAwayMissionHandPointers || handlers.onAwayMissionHands) ? [onSnapshot(
      query(
        collection(database, `sessions/${sessionId}/awayMissionHandPointers`),
        where('sessionId', '==', sessionId),
        where('participantUid', '==', uid),
      ),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (snapshot.metadata?.fromCache === true) return;
        const pointers = snapshot.docs
          .map((entry) => awayMissionHandPointer(entry.data(), sessionId, uid))
          .filter((pointer): pointer is AwayMissionHandPointer => pointer !== null);
        handlers.onAwayMissionHandPointers?.(pointers);
        handlers.onAwayMissionHandPointer?.(pointers[0] ?? null);
        startAwayMissionHandListeners(pointers);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onAwayMissionHandPointers?.([]);
          handlers.onAwayMissionHandPointer?.(null);
          startAwayMissionHandListeners([]);
          return;
        }
        onError();
      },
    )] : []),
    ...(handlers.onGmAwayMissionHandPointers ? [onSnapshot(
      query(
        collection(database, `sessions/${sessionId}/awayMissionHandPointers`),
        where('sessionId', '==', sessionId),
      ),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (snapshot.metadata?.fromCache === true) return;
        handlers.onGmAwayMissionHandPointers?.(
          snapshot.docs
            .map((entry) => awayMissionHandPointer(entry.data(), sessionId))
            .filter((pointer): pointer is AwayMissionHandPointer => pointer !== null),
        );
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onGmAwayMissionHandPointers?.([]);
          return;
        }
        onError();
      },
    )] : []),
    ...(handlers.onSetupReceipt ? [onSnapshot(
      query(
        collection(database, `sessions/${sessionId}/secrets`),
        where('visibleToUids', 'array-contains', uid),
      ),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        if (snapshot.metadata?.fromCache === true) return;
        const latest = snapshot.docs
          .map((secret) => setupReceipt(secret.get('payload')))
          .filter((receipt): receipt is SetupReceipt => receipt !== null)
          .sort((left, right) => left.committedSetupRevision - right.committedSetupRevision)
          .at(-1) ?? null;
        handlers.onSetupReceipt?.(latest);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken) return;
        // The rules list these secrets only to a facilitator, so every other
        // reader's listen is refused: no receipt, and no lost connection (#666).
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onSetupReceipt?.(null);
          return;
        }
        onError();
      },
    )] : []),
  ];
  startWolfCultListener = (resetRevision: boolean) => {
    unsubscribeWolfCult();
    const generation = ++wolfCultListenerGeneration;
    if (resetRevision) acceptsWolfCultRevision = createMonotonicRevisionGate();
    if (!handlers.onWolfCultIntelligence) return;
    unsubscribeWolfCult = onSnapshot(
      doc(database, `sessions/${sessionId}/wolfCultIntelligence/${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== wolfCultListenerGeneration) return;
        if (snapshot.metadata?.fromCache === true) return;
        const intelligence = snapshot.exists()
          ? wolfCultIntelligence(snapshot.data(), sessionId, uid)
          : null;
        if (intelligence && !acceptsWolfCultRevision(intelligence.revision)) return;
        handlers.onWolfCultIntelligence?.(intelligence);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== wolfCultListenerGeneration) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onWolfCultIntelligence?.(null);
          return;
        }
        onError();
      },
    );
  };
  startArbourVisionListener = (resetRevision: boolean) => {
    unsubscribeArbourVision();
    const generation = ++arbourVisionListenerGeneration;
    if (resetRevision) acceptsArbourVisionRevision = createMonotonicRevisionGate();
    if (!handlers.onArbourVision) return;
    unsubscribeArbourVision = onSnapshot(
      doc(database, `sessions/${sessionId}/arbourVisions/${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== arbourVisionListenerGeneration) return;
        if (snapshot.metadata?.fromCache === true) return;
        const vision = snapshot.exists() ? arbourVision(snapshot.data(), sessionId, uid) : null;
        if (vision && !acceptsArbourVisionRevision(vision.revision)) return;
        handlers.onArbourVision?.(vision);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== arbourVisionListenerGeneration) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          handlers.onArbourVision?.(null);
          return;
        }
        onError();
      },
    );
  };
  startPrivateLoyaltyListener = () => {
    if (!privateLoyaltyListenerBroken || !handlers.onPrivateLoyalty) return;
    unsubscribePrivateLoyalty();
    const generation = ++privateLoyaltyListenerGeneration;
    privateLoyaltyListenerBroken = false;
    unsubscribePrivateLoyalty = onSnapshot(
      doc(database, `sessions/${sessionId}/secrets/loyalty-${uid}`),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== privateLoyaltyListenerGeneration) return;
        if (snapshot.metadata?.fromCache === true) return;
        const next = snapshot.exists() ? privateLoyalty(snapshot.get('payload'), uid) : null;
        const nextKind = next?.kind ?? null;
        if (nextKind !== lastPrivateLoyaltyKind) {
          if (nextKind === 'wolf-cult') startWolfCultListener(true);
          else {
            unsubscribeWolfCult();
            wolfCultListenerGeneration += 1;
            handlers.onWolfCultIntelligence?.(null);
          }
          if (nextKind === 'universal-arbour') startArbourVisionListener(true);
          else {
            unsubscribeArbourVision();
            arbourVisionListenerGeneration += 1;
            handlers.onArbourVision?.(null);
          }
          lastPrivateLoyaltyKind = nextKind;
        }
        handlers.onPrivateLoyalty?.(next);
      },
      (error: { readonly code?: string }) => {
        if (!subscribed || currentSessionSubscriptionToken !== subscriptionToken ||
            generation !== privateLoyaltyListenerGeneration) return;
        if (error.code === 'permission-denied' || error.code === 'not-found') {
          privateLoyaltyListenerBroken = true;
          unsubscribeWolfCult();
          unsubscribeArbourVision();
          wolfCultListenerGeneration += 1;
          arbourVisionListenerGeneration += 1;
          lastPrivateLoyaltyKind = null;
          handlers.onWolfCultIntelligence?.(null);
          handlers.onArbourVision?.(null);
          handlers.onPrivateLoyalty?.(null);
          return;
        }
        onError();
      },
    );
  };
  startWolfCultListener(false);
  startArbourVisionListener(false);
  return () => {
    subscribed = false;
    if (reopenRefusedPressBrief === reopenForPressClaim) reopenRefusedPressBrief = () => undefined;
    unsubscribePrivateLoyalty();
    privateLoyaltyListenerGeneration += 1;
    unsubscribeWolfCult();
    unsubscribeArbourVision();
    unsubscribeAwayMissionHands.forEach((unsubscribe) => unsubscribe());
    unsubscribeAwayMissionHands = [];
    awayMissionHandListenerGeneration += 1;
    wolfCultListenerGeneration += 1;
    arbourVisionListenerGeneration += 1;
    unsubscribes.forEach((unsubscribe) => unsubscribe());
    if (currentSessionSubscriptionToken === subscriptionToken) {
      currentSessionSubscriptionToken = undefined;
      // Private projections belong to this exact session/UID listener. Clear
      // them before a replacement subscription can hydrate a different
      // assignment, so the old player's loyalty or setup receipt cannot remain
      // visible during reconnect or identity replacement. An older cleanup
      // leaves a newer listener's private state intact.
      handlers.onPrivateLoyalty?.(null);
      handlers.onWolfCultIntelligence?.(null);
      handlers.onArbourVision?.(null);
      handlers.onRoleBrief?.(null);
      handlers.onAwayMissionHandPointer?.(null);
      handlers.onAwayMissionHand?.(null);
      handlers.onAwayMissionHandPointers?.([]);
      handlers.onAwayMissionHands?.([]);
      handlers.onGmAwayMissionHandPointers?.([]);
      handlers.onCommissarPurgeAuthority?.(null);
      handlers.onFacilitatorRuleCall?.(null);
      handlers.onSetupReceipt?.(null);
    }
  };
}

/** Subscribe to one server-owned VIP hand; card identity never enters the shared session snapshot. */
export function subscribeVipCards(
  sessionId: string,
  uid: string,
  onCards: (hand: VipHand | null) => void,
  onError: () => void = () => undefined,
  suppliedAuthority?: SessionSnapshotAuthority,
): Unsubscribe {
  let subscribed = true;
  let hasServerSnapshot = false;
  const authority = suppliedAuthority ?? projectionSessionAuthority(sessionId, undefined);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/vipHands/${uid}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      if (fromCache && (hasServerSnapshot || authority?.hasServerSessionAuthority)) return;
      if (!fromCache) hasServerSnapshot = true;
      onCards(snapshot.exists() ? vipHand(snapshot.data(), sessionId, uid) : null);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      if (error.code === 'permission-denied' || error.code === 'not-found') {
        onCards(null);
        return;
      }
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onCards(null);
  };
}

/** Subscribe to the current Quellon Explorer's private Hummingbird receipt. */
export function subscribeHummingbirdHarvest(
  sessionId: string,
  uid: string,
  onHarvest: (harvest: HummingbirdHarvest | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  let listenerTerminated = false;
  onHarvest(null);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/hummingbirdHarvests/${uid}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || listenerTerminated) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      if (fromCache) return;
      onHarvest(snapshot.exists() ? hummingbirdHarvest(snapshot.data(), sessionId, uid) : null);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      listenerTerminated = true;
      onHarvest(null);
      if (error.code === 'permission-denied' || error.code === 'not-found') {
        return;
      }
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onHarvest(null);
  };
}

/**
 * Subscribe to the facilitator-only census only after the caller has an
 * authoritative GM projection. A denied read is an expected authorization
 * race during demotion and must not turn the session transport red.
 */
export function subscribeLoyaltyCensus(
  sessionId: string,
  onCensus: (census: LoyaltyCensus | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/loyaltyCensus/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const census = snapshot.exists() ? loyaltyCensus(snapshot.data()) : null;
      if (census && !acceptsRevision(census.revision)) return;
      onCensus(census);
    },
    () => {
      if (!subscribed) return;
      onCensus(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onCensus(null);
  };
}

/** Subscribe to the current server-owned calculation only for a live GM route. */
export function subscribeGmArrestPosseCalculation(
  sessionId: string,
  onCalculation: (calculation: ArrestPosseCalculation | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  let latestRevision: number | undefined;
  let invalidated = false;
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/arrestPosseCalculations/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) {
        invalidated = true;
        onCalculation(null);
        return;
      }
      const raw = snapshot.data();
      const revision = typeof raw?.revision === 'number' && Number.isSafeInteger(raw.revision) && raw.revision >= 1
        ? raw.revision
        : undefined;
      if (revision !== undefined && latestRevision !== undefined && revision < latestRevision) return;
      const calculation = parseArrestPosseCalculation(raw, sessionId);
      if (!calculation) {
        if (revision !== undefined) latestRevision = revision;
        invalidated = true;
        onCalculation(null);
        return;
      }
      if (latestRevision !== undefined &&
          (calculation.revision < latestRevision || (invalidated && calculation.revision <= latestRevision))) return;
      latestRevision = calculation.revision;
      invalidated = false;
      onCalculation(calculation);
    },
    () => {
      if (!subscribed) return;
      invalidated = true;
      onCalculation(null);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onCalculation(null);
  };
}

/** Subscribe to one GM-only prisoner case; target changes reset stale state. */
export function subscribeGmArrestCase(
  sessionId: string,
  targetUid: string,
  onCase: (caseRecord: ArrestCase | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  let latestRevision: number | undefined;
  let invalidated = false;
  onCase(null);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/arrestCases/${targetUid}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) {
        invalidated = false;
        onCase(null);
        return;
      }
      const raw = snapshot.data();
      const revision = Number.isSafeInteger(raw?.revision) && (raw.revision as number) >= 1
        ? raw.revision as number : undefined;
      if (revision !== undefined && latestRevision !== undefined && revision < latestRevision) return;
      const parsed = parseArrestCase(raw, sessionId, targetUid);
      if (!parsed) {
        if (revision !== undefined) latestRevision = revision;
        invalidated = true;
        onCase(null);
        return;
      }
      if (latestRevision !== undefined &&
          (parsed.revision < latestRevision || (invalidated && parsed.revision <= latestRevision))) return;
      latestRevision = parsed.revision;
      invalidated = false;
      onCase(parsed);
    },
    () => { if (subscribed) { invalidated = true; onCase(null); onError(); } },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onCase(null);
  };
}

/** Subscribe to the latest facilitator-only Wolf suspicion clue disclosure. */
export function subscribeGmWolfClueDisclosure(
  sessionId: string,
  onDisclosure: (disclosure: WolfClueDisclosure | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfClueDisclosure/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const disclosure = snapshot.exists() ? wolfClueDisclosure(snapshot.data()) : null;
      if (disclosure && !acceptsRevision(disclosure.revision)) return;
      onDisclosure(disclosure);
    },
    () => {
      if (!subscribed) return;
      onDisclosure(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onDisclosure(null);
  };
}

/** Subscribe to the latest complete facilitator-only Wolf action receipt. */
export function subscribeGmWolfActionReceipt(
  sessionId: string,
  onReceipt: (receipt: WolfActionReceipt | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfActionReceipts/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const receipt = snapshot.exists() ? wolfActionReceipt(snapshot.data(), sessionId) : null;
      if (receipt && !acceptsRevision(receipt.projectionRevision)) return;
      onReceipt(receipt);
    },
    () => {
      if (!subscribed) return;
      onReceipt(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onReceipt(null);
  };
}

/** Subscribe to the latest durable facilitator-only suspicion audit entries. */
export function subscribeGmWolfSuspicionHistory(
  sessionId: string,
  onHistory: (history: readonly WolfSuspicionHistoryEntry[]) => void,
): Unsubscribe {
  let subscribed = true;
  const unsubscribe = onSnapshot(
    query(
      collection(db(), `sessions/${sessionId}/wolfSuspicionHistory`),
      orderBy('createdAt', 'desc'),
      limit(30),
    ),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onHistory(snapshot.docs.flatMap((entry) => {
        const parsed = wolfSuspicionHistoryEntry(entry.data(), sessionId);
        return parsed ? [parsed] : [];
      }));
    },
    () => {
      if (!subscribed) return;
      onHistory([]);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onHistory([]);
  };
}

/** Subscribe to the durable pending facilitator-only sabotage alert queue. */
export function subscribeGmWolfHackingAlerts(
  sessionId: string,
  onAlerts: (alerts: readonly PendingWolfHackingAlert[] | null) => void,
): Unsubscribe {
  let subscribed = true;
  const unsubscribe = onSnapshot(
    collection(db(), `sessions/${sessionId}/wolfHackingAlerts`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const parsed = snapshot.docs.map((entry) =>
        wolfHackingAlert(entry.data(), sessionId, entry.id));
      if (parsed.some((alert) => alert === null)) {
        onAlerts(null);
        return;
      }
      onAlerts((parsed as WolfHackingAlert[])
        .filter((alert): alert is PendingWolfHackingAlert => alert.state === 'pending')
        .sort((left, right) =>
          left.createdAt.localeCompare(right.createdAt) || left.alertId.localeCompare(right.alertId)));
    },
    () => {
      if (!subscribed) return;
      onAlerts(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onAlerts(null);
  };
}

/** One facilitator-only P.D.F. Colonel news relay record (P2.2). */
export interface PdfNewsRelayAudit {
  readonly requestId: string;
  readonly actorRoleId: string;
  readonly groupId: string;
  readonly cycle: number;
  readonly text: string;
  readonly handedToPress: boolean;
  readonly createdAt: string;
  /**
   * #672: the sending part's ships as they stood when the relay was sent, and whether that part
   * held every ship in play then. Absent on records written before the server stored them.
   */
  readonly partShipIds?: readonly string[];
  readonly wholeFleet?: boolean;
}

/** The stored sending part, both fields or neither; undefined when the pair is malformed. */
function pdfNewsRelayPart(raw: Record<string, unknown>):
  Pick<PdfNewsRelayAudit, 'partShipIds' | 'wholeFleet'> | undefined {
  if (raw.partShipIds === undefined && raw.wholeFleet === undefined) return {};
  const ships = raw.partShipIds;
  if (!Array.isArray(ships) || ships.length > 32 || !ships.every(isWireSafeEntityId) ||
      new Set(ships).size !== ships.length || typeof raw.wholeFleet !== 'boolean') return undefined;
  return { partShipIds: [...ships], wholeFleet: raw.wholeFleet };
}

function pdfNewsRelayAudit(value: unknown, sessionId: string, auditId: string): PdfNewsRelayAudit | null {
  const raw = recordValue(value);
  const createdAt = timestampString(raw?.createdAt);
  if (!raw || raw.type !== 'pdf-news-relay-audit' || raw.sessionId !== sessionId || raw.requestId !== auditId ||
      !isWireSafeEntityId(auditId) || typeof raw.actorRoleId !== 'string' || !raw.actorRoleId ||
      typeof raw.groupId !== 'string' || !/^fleet-[1-9]\d*$/.test(raw.groupId) ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 0 ||
      typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > 240 ||
      typeof raw.handedToPress !== 'boolean' || !createdAt) return null;
  const part = pdfNewsRelayPart(raw);
  if (!part) return null;
  return { requestId: auditId, actorRoleId: raw.actorRoleId, groupId: raw.groupId, cycle: raw.cycle as number,
    text: raw.text, handedToPress: raw.handedToPress, createdAt, ...part };
}

/** Subscribe to the facilitator-only P.D.F. news relay records, newest first; malformed records are dropped. */
export function subscribeGmPdfNewsRelayAudits(
  sessionId: string,
  onAudits: (audits: readonly PdfNewsRelayAudit[] | null) => void,
): Unsubscribe {
  let subscribed = true;
  // The rules allow the list only through filters that prove each record is this session's relay record.
  const unsubscribe = onSnapshot(
    query(collection(db(), `sessions/${sessionId}/pdfNewsRelayAudits`),
      where('type', '==', 'pdf-news-relay-audit'), where('sessionId', '==', sessionId)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onAudits(snapshot.docs
        .flatMap((entry) => {
          const parsed = pdfNewsRelayAudit(entry.data(), sessionId, entry.id);
          return parsed ? [parsed] : [];
        })
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) ||
          left.requestId.localeCompare(right.requestId)));
    },
    () => {
      if (subscribed) onAudits(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

/** Subscribe to actor-free notices available to every connected session member. */
export function subscribePlayerHackingNotices(
  sessionId: string,
  onNotices: (notices: readonly PlayerHackingNotice[] | null) => void,
): Unsubscribe {
  let subscribed = true;
  let latestNoticeCount: number | null = null;
  const noticesBySequence = new Map<number, PlayerHackingNotice>();
  const pendingSequences = new Set<number>();
  const publishIfComplete = () => {
    if (!subscribed || latestNoticeCount === null) return;
    const notices: PlayerHackingNotice[] = [];
    for (let sequence = 1; sequence <= latestNoticeCount; sequence += 1) {
      const notice = noticesBySequence.get(sequence);
      if (!notice) return;
      notices.push(notice);
    }
    onNotices(notices);
  };
  const feedRef = doc(db(), `sessions/${sessionId}/playerHackingNoticeFeeds/current`);
  const unsubscribe = onSnapshot(
    feedRef,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) {
        if (latestNoticeCount === null || latestNoticeCount === 0) {
          latestNoticeCount = 0;
          onNotices([]);
        } else {
          onNotices(null);
        }
        return;
      }
      const noticeCount = playerHackingNoticeFeedCount(snapshot.data(), sessionId);
      if (noticeCount === null) {
        onNotices(null);
        return;
      }
      if (latestNoticeCount !== null && noticeCount < latestNoticeCount) return;
      latestNoticeCount = noticeCount;
      if (noticeCount === 0) {
        onNotices([]);
        return;
      }
      for (let sequence = 1; sequence <= noticeCount; sequence += 1) {
        if (noticesBySequence.has(sequence) || pendingSequences.has(sequence)) continue;
        pendingSequences.add(sequence);
        const noticeId = playerHackingNoticeIdForSequence(sequence);
        void getDocFromServer(doc(
          db(), `sessions/${sessionId}/playerHackingNotices/${noticeId}`,
        )).then((noticeSnapshot) => {
          pendingSequences.delete(sequence);
          if (!subscribed) return;
          if (noticeSnapshot.metadata?.fromCache === true || !noticeSnapshot.exists()) {
            onNotices(null);
            return;
          }
          const parsed = playerHackingNotice(
            noticeSnapshot.data(), sessionId, noticeId, sequence,
          );
          if (!parsed) {
            onNotices(null);
            return;
          }
          noticesBySequence.set(sequence, parsed);
          publishIfComplete();
        }).catch(() => {
          pendingSequences.delete(sequence);
          if (subscribed) onNotices(null);
        });
      }
    },
    () => {
      if (!subscribed) return;
      onNotices(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onNotices(null);
  };
}

/** Subscribe to the facilitator-only current Wolf Cult intelligence call. */
export function subscribeGmWolfCultIntelligence(
  sessionId: string,
  onIntelligence: (intelligence: WolfCultIntelligence | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfCultIntelligence/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const intelligence = snapshot.exists() ? gmWolfCultIntelligence(snapshot.data(), sessionId) : null;
      if (intelligence && !acceptsRevision(intelligence.revision)) return;
      onIntelligence(intelligence);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      if (error.code === 'permission-denied' || error.code === 'not-found') {
        onIntelligence(null);
        return;
      }
      onIntelligence(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onIntelligence(null);
  };
}

/** Subscribe to the facilitator-only current Universal Arbour call. */
export function subscribeGmArbourVision(
  sessionId: string,
  onVision: (vision: ArbourVision | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/arbourVisions/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const vision = snapshot.exists() ? gmArbourVision(snapshot.data(), sessionId) : null;
      if (vision && !acceptsRevision(vision.revision)) return;
      onVision(vision);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      if (error.code === 'permission-denied' || error.code === 'not-found') {
        onVision(null);
        return;
      }
      onVision(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onVision(null);
  };
}

/** Subscribe to the facilitator-only current rule call. */
export function subscribeGmFacilitatorRuleCall(
  sessionId: string,
  onCall: (call: FacilitatorRuleCall | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/facilitatorRuleCalls/gm-current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const call = snapshot.exists() ? facilitatorRuleCall(snapshot.data(), sessionId) : null;
      if (call && !acceptsRevision(call.revision)) return;
      onCall(call);
    },
    () => {
      if (!subscribed) return;
      onCall(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onCall(null);
  };
}

/** Subscribe to the exact server-authored arrival opportunities available to the facilitator. */
export function subscribeGmMissionOpportunities(
  sessionId: string,
  onOpportunities: (opportunities: readonly MissionOpportunity[]) => void,
): Unsubscribe {
  let subscribed = true;
  onOpportunities([]);
  const unsubscribe = onSnapshot(
    collection(db(), `sessions/${sessionId}/missionOpportunities`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onOpportunities(snapshot.docs.flatMap((entry) => {
        const parsed = missionOpportunity(entry.data(), sessionId, entry.id);
        return parsed ? [parsed] : [];
      }));
    },
    () => {
      if (subscribed) onOpportunities([]);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onOpportunities([]);
  };
}

/** A facilitator-only automatic-procedure receipt: the explicit choice and committed result. */
export type GmActionAuditDetail = Readonly<{
  requestId: string;
  action: ActionAuditAction;
  actorUid: string;
  revision: number;
  resolutionSource: ActionAuditResolutionSource;
  choice: Readonly<Record<string, ActionAuditDetailValue>>;
  result: Readonly<Record<string, ActionAuditDetailValue>>;
  createdAt?: string;
}>;

function gmActionAuditDetail(value: unknown, sessionId: string): GmActionAuditDetail | undefined {
  const raw = recordValue(value);
  if (!raw || raw.schemaVersion !== 1 || raw.sessionId !== sessionId ||
      raw.audience !== 'facilitator' || raw.redactionPolicy !== 'action-audit-gm-detail-v1' ||
      typeof raw.action !== 'string' ||
      !Object.prototype.hasOwnProperty.call(ACTION_AUDIT_RESOLUTION_SOURCE_BY_ACTION, raw.action) ||
      raw.resolutionSource !==
        ACTION_AUDIT_RESOLUTION_SOURCE_BY_ACTION[raw.action as ActionAuditAction] ||
      typeof raw.requestId !== 'string' || raw.requestId.length === 0 ||
      typeof raw.actorUid !== 'string' || raw.actorUid.length === 0 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0) return undefined;
  const choice = recordValue(raw.choice);
  const result = recordValue(raw.result);
  if (!choice || !result) return undefined;
  const createdAt = timestampString(raw.createdAt);
  return {
    requestId: raw.requestId,
    action: raw.action as ActionAuditAction,
    actorUid: raw.actorUid,
    revision: raw.revision as number,
    resolutionSource: raw.resolutionSource as ActionAuditResolutionSource,
    choice: choice as Readonly<Record<string, ActionAuditDetailValue>>,
    result: result as Readonly<Record<string, ActionAuditDetailValue>>,
    ...(createdAt === undefined ? {} : { createdAt }),
  };
}

/**
 * Subscribe to facilitator-only procedure receipts; clients cannot write these
 * records. Automatic procedures (server rules or server randomness) and
 * facilitator rulings each read their own newest page, so a run of counter
 * clicks cannot push automatic receipts out of view. A failed page (for
 * example while its index builds) empties only that audience.
 */
export function subscribeGmActionAuditDetails(
  sessionId: string,
  onDetails: (details: readonly GmActionAuditDetail[]) => void,
): Unsubscribe {
  let subscribed = true;
  const pages: [readonly GmActionAuditDetail[], readonly GmActionAuditDetail[]] = [[], []];
  const publish = () => {
    if (subscribed) onDetails([...pages[0], ...pages[1]]);
  };
  onDetails([]);
  const details = collection(db(), `sessions/${sessionId}/actionAuditDetails`);
  const listen = (audience: QueryFieldFilterConstraint, page: 0 | 1) => onSnapshot(
    query(details, audience, orderBy('createdAt', 'desc'), limit(40)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      pages[page] = snapshot.docs.flatMap((entry) => {
        const parsed = gmActionAuditDetail(entry.data(), sessionId);
        return parsed && parsed.requestId === entry.id ? [parsed] : [];
      });
      publish();
    },
    () => {
      pages[page] = [];
      publish();
    },
  );
  const stops = [
    listen(where('resolutionSource', 'in', ['server-random', 'server-rules']), 0),
    listen(where('resolutionSource', '==', 'facilitator'), 1),
  ];
  return () => {
    subscribed = false;
    for (const stop of stops) stop();
    onDetails([]);
  };
}

/** Subscribe to complete mission-start GM-log receipts; clients cannot write these records. */
export function subscribeGmMissionStartSnapshots(
  sessionId: string,
  onSnapshots: (snapshots: readonly AwayMissionStartSnapshot[]) => void,
): Unsubscribe {
  let subscribed = true;
  onSnapshots([]);
  const unsubscribe = onSnapshot(
    query(
      collection(db(), `sessions/${sessionId}/missionStartSnapshots`),
      orderBy('createdAt', 'desc'),
      limit(40),
    ),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onSnapshots(snapshot.docs.flatMap((entry) => {
        const parsed = awayMissionStartSnapshot(entry.data(), sessionId);
        return parsed ? [parsed] : [];
      }));
    },
    () => {
      if (subscribed) onSnapshots([]);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onSnapshots([]);
  };
}

/** Subscribe to the facilitator-only first Wolf-attack timing marker. */
export function subscribeGmWolfAttackWindow(
  sessionId: string,
  onWindow: (window: WolfAttackWindow | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfAttackWindow/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const window = snapshot.exists() ? wolfAttackWindow(snapshot.data()) : null;
      if (window && !acceptsRevision(window.revision)) return;
      onWindow(window);
    },
    () => {
      if (!subscribed) return;
      onWindow(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onWindow(null);
  };
}

/** Subscribe to the facilitator-only private Wolf preparation draft. */
export function subscribeGmWolfAttackPreparation(
  sessionId: string,
  onPreparation: (preparation: WolfAttackPreparation | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfAttackPreparation/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const preparation = snapshot.exists() ? wolfAttackPreparation(snapshot.data()) : null;
      if (preparation && !acceptsRevision(preparation.revision)) return;
      onPreparation(preparation);
    },
    () => {
      if (subscribed) onPreparation(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onPreparation(null);
  };
}

/** Subscribe to the complete facilitator-only private Wolf attack state. */
export function subscribeGmWolfAttackState(
  sessionId: string,
  onState: (state: WolfAttackDeclarationState | null) => void,
): Unsubscribe {
  let subscribed = true;
  const acceptsRevision = createMonotonicRevisionGate();
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfAttackState/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const raw = snapshot.exists() ? snapshot.data() : null;
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        const rawRevision = (raw as Record<string, unknown>).revision;
        if (Number.isSafeInteger(rawRevision) && (rawRevision as number) >= 1 &&
            !acceptsRevision(rawRevision as number)) return;
      }
      const state = raw === null ? null : wolfAttackDeclarationState(raw);
      if (state && !acceptsRevision(state.revision)) return;
      onState(state);
    },
    () => {
      if (subscribed) onState(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onState(null);
  };
}

/** Where a member view sits in a session's attacks: its cycle, then its revision (#596). */
type WolfAttackViewPosition = readonly [turn: number, revision: number];

function wolfAttackViewPositionAfter(a: WolfAttackViewPosition, b: WolfAttackViewPosition): boolean {
  return a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1];
}

function laterWolfAttackViewPosition(
  current: WolfAttackViewPosition | undefined,
  next: WolfAttackViewPosition,
): WolfAttackViewPosition {
  return current === undefined || wolfAttackViewPositionAfter(next, current) ? next : current;
}

/** Reopen delays for a member-view listener that Firestore ended with an error (#610). */
const WOLF_MEMBER_VIEW_REOPEN_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000] as const;

/**
 * Subscribe to the stable server-projected attack status/result shared by active session members.
 * Firestore ends a listener whose read is denied, for example while a returning member's presence
 * is being restored after a reconnect. While the caller is still subscribed, the listener is
 * reopened with a bounded backoff, and the reopened listener's server data is authoritative (#610).
 */
export function subscribeWolfAttackMemberView(
  sessionId: string,
  onView: (view: WolfAttackMemberView | null) => void,
): Unsubscribe {
  let subscribed = true;
  // #596: one listener can outlive an attack, and a later cycle's attack starts again at revision 1,
  // so views are ordered by cycle and then revision. A same-cycle repeat continues the revision.
  let latestRaw: WolfAttackViewPosition | undefined;
  let invalidatedThrough: WolfAttackViewPosition | undefined;
  let unsubscribeListener: Unsubscribe = () => undefined;
  let reopenTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const listen = () => {
    unsubscribeListener = onSnapshot(
      doc(db(), `sessions/${sessionId}/wolfAttackAudience/current`),
      { includeMetadataChanges: true },
      (snapshot) => {
        const value = snapshot.exists() ? snapshot.data() : null;
        const rawRevision = typeof value === 'object' && value !== null && !Array.isArray(value) &&
          Number.isSafeInteger((value as Record<string, unknown>).revision) &&
          ((value as Record<string, unknown>).revision as number) >= 1
          ? (value as Record<string, unknown>).revision as number
          : undefined;
        const rawTurn = typeof value === 'object' && value !== null && !Array.isArray(value) &&
          Number.isSafeInteger((value as Record<string, unknown>).turn) &&
          ((value as Record<string, unknown>).turn as number) >= 1
          ? (value as Record<string, unknown>).turn as number
          : undefined;
        // A raw revision without a readable cycle counts in the latest cycle seen.
        const rawPosition: WolfAttackViewPosition | undefined = rawRevision === undefined
          ? undefined : [rawTurn ?? latestRaw?.[0] ?? 0, rawRevision];
        if (!subscribed) return;
        if (snapshot.metadata?.fromCache === true) {
          if (rawPosition !== undefined) latestRaw = laterWolfAttackViewPosition(latestRaw, rawPosition);
          onView(null);
          return;
        }
        failures = 0;
        // F2: drop top-level fields a newer server added; known fields keep their exact checks.
        const known = value === null ? null : knownWolfAttackMemberViewFields(value);
        const valid = known !== null && rawRevision !== undefined && isWolfAttackMemberView(known) &&
          known.sessionId === sessionId;
        if (!valid || rawPosition === undefined) {
          if (rawPosition !== undefined) latestRaw = laterWolfAttackViewPosition(latestRaw, rawPosition);
          if (latestRaw !== undefined) invalidatedThrough = laterWolfAttackViewPosition(invalidatedThrough, latestRaw);
          onView(null);
          return;
        }
        if (latestRaw !== undefined && wolfAttackViewPositionAfter(latestRaw, rawPosition)) return;
        latestRaw = laterWolfAttackViewPosition(latestRaw, rawPosition);
        if (invalidatedThrough !== undefined && !wolfAttackViewPositionAfter(rawPosition, invalidatedThrough)) {
          onView(null);
          return;
        }
        invalidatedThrough = undefined;
        onView(known as WolfAttackMemberView);
      },
      () => {
        if (!subscribed) return;
        onView(null);
        // The ended listener delivers nothing more. A reopened listener's server
        // snapshot is current, including at the same revision.
        const delay = WOLF_MEMBER_VIEW_REOPEN_DELAYS_MS[
          Math.min(failures, WOLF_MEMBER_VIEW_REOPEN_DELAYS_MS.length - 1)]!;
        failures += 1;
        reopenTimer = setTimeout(() => {
          reopenTimer = undefined;
          if (subscribed) listen();
        }, delay);
      },
    );
  };
  listen();
  return () => {
    subscribed = false;
    if (reopenTimer !== undefined) clearTimeout(reopenTimer);
    unsubscribeListener();
    onView(null);
  };
}

/** Subscribe to the existing setup secret that lists the hidden Wolf roles. */
export function subscribeGmWolfAssignment(
  sessionId: string,
  onAssignment: (assignment: WolfAssignment | null) => void,
): Unsubscribe {
  let subscribed = true;
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/secrets/wolf-assignment`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onAssignment(snapshot.exists() ? wolfAssignment(snapshot.get('payload')) : null);
    },
    () => {
      if (subscribed) onAssignment(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onAssignment(null);
  };
}

export function subscribeGmInstances(
  sessionId: string,
  onInstances: (instances: readonly GmInstance[]) => void,
  onError: () => void,
  suppliedAuthority?: SessionSnapshotAuthority,
): Unsubscribe {
  let subscribed = true;
  let denied = false;
  let hasServerSnapshot = false;
  let refreshInFlight: Promise<void> | undefined;
  let refreshQueued = false;
  let listenerFailed = false;
  let listenerGeneration = 0;
  let retryDelay = 1_000;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopListener: Unsubscribe = () => undefined;
  const alive = () => subscribed && !denied;
  const clearRetry = () => {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
  };
  const fail = (error: unknown) => {
    if (!alive()) return;
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code).replace(/^(?:firestore|functions)\//, '') : '';
    // Revoked access or a deleted session cannot be repaired by polling.
    if (code === 'permission-denied' || code === 'not-found') {
      denied = true;
      listenerGeneration += 1;
      stopListener();
      clearRetry();
      refreshQueued = false;
    } else if (retryTimer === undefined) {
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        recover();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15_000);
    }
    onError();
  };
  const publishServerProjection = async (): Promise<void> => {
    if (!alive()) return;
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }
    refreshInFlight = callableCommandTransport.call('listGmInstances', { sessionId }).then((data) => {
      if (!alive()) return;
      onInstances((data as { instances: GmInstance[] }).instances);
      if (!listenerFailed) {
        clearRetry();
        retryDelay = 1_000;
      }
    }).catch(fail).finally(() => {
      refreshInFlight = undefined;
      if (refreshQueued) {
        refreshQueued = false;
        void publishServerProjection();
      }
    });
    return refreshInFlight;
  };
  const attachListener = () => {
    if (!alive()) return;
    stopListener();
    const generation = ++listenerGeneration;
    listenerFailed = false;
    const stop = onSnapshot(
      query(collection(db(), `sessions/${sessionId}/gmInstances`), orderBy('claimedAt', 'asc')),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!alive() || generation !== listenerGeneration) return;
        const fromCache = snapshot.metadata?.fromCache === true;
        if (fromCache && (
          hasServerSnapshot ||
          projectionSessionAuthority(sessionId, suppliedAuthority)?.hasServerSessionAuthority
        )) return;
        if (!fromCache) hasServerSnapshot = true;
        // Never publish raw claims: only the callable can verify player liveness.
        void publishServerProjection();
      },
      (error) => {
        if (!alive() || generation !== listenerGeneration) return;
        listenerFailed = true;
        listenerGeneration += 1;
        stopListener();
        fail(error);
      },
    );
    // A synchronous failure must not retain its newly returned listener.
    if (!alive() || generation !== listenerGeneration) stop();
    else stopListener = stop;
  };
  function recover(): void {
    if (!alive()) return;
    clearRetry();
    if (listenerFailed) attachListener();
    void publishServerProjection();
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') recover();
  };
  attachListener();
  const refreshTimer = setInterval(() => {
    if (retryTimer === undefined) recover();
  }, 15_000);
  window.addEventListener('online', recover);
  window.addEventListener('focus', recover);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    subscribed = false;
    listenerGeneration += 1;
    stopListener();
    clearRetry();
    clearInterval(refreshTimer);
    window.removeEventListener('online', recover);
    window.removeEventListener('focus', recover);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

/**
 * The last server roster each viewer entitlement received (#461). A listener
 * reopened for the same session, viewer, role and fleet group shows it until
 * its own server snapshot arrives, instead of an empty roster. A denied
 * listener or another entitlement never inherits it.
 */
const lastServerRosters = new Map<string, readonly Player[]>();

export function subscribeConnectedPlayers(
  sessionId: string,
  onPlayers: (players: readonly Player[]) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  // A new group or role projection invalidates the previous roster before the
  // replacement listener has delivered its first server snapshot.
  const viewer = useSessionStore.getState();
  const facilitator = viewer.me?.role === 'gm';
  const fleetGroupId = viewer.me?.fleetGroupId;
  const entitlementKey = (state: typeof viewer) => JSON.stringify([
    state.session?.id ?? null,
    state.me?.sessionId ?? null,
    state.me?.uid ?? null,
    state.me?.role ?? null,
    state.me?.fleetGroupId ?? null,
  ]);
  const capturedEntitlementKey = entitlementKey(viewer);
  const hasCurrentEntitlement = () =>
    entitlementKey(useSessionStore.getState()) === capturedEntitlementKey;
  let stopSnapshot: Unsubscribe = () => undefined;
  let stopStoreWatch: Unsubscribe = () => undefined;
  const stopForEntitlementChange = () => {
    if (!subscribed) return;
    subscribed = false;
    stopSnapshot();
    stopStoreWatch();
    lastServerRosters.delete(capturedEntitlementKey);
    onPlayers([]);
  };
  onPlayers(lastServerRosters.get(capturedEntitlementKey) ?? []);
  // A member cannot safely subscribe until the callable projection has
  // supplied its server-owned group pointer. Do not fall back to a fleetwide
  // query while that identity is still loading.
  if (!facilitator && (typeof fleetGroupId !== 'string' || fleetGroupId.length === 0)) {
    return () => { subscribed = false; };
  }
  stopStoreWatch = useSessionStore.subscribe((state) => {
    if (entitlementKey(state) !== capturedEntitlementKey) stopForEntitlementChange();
  });
  const playersQuery = facilitator
    ? query(
      collection(db(), `sessions/${sessionId}/players`),
      where('connected', '==', true),
    )
    : query(
      collection(db(), `sessions/${sessionId}/players`),
      where('connected', '==', true),
      where('fleetGroupId', '==', fleetGroupId),
    );
  const unsubscribe = onSnapshot(
    playersQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      if (!hasCurrentEntitlement()) {
        stopForEntitlementChange();
        return;
      }
      const fromCache = snapshot.metadata?.fromCache === true;
      // The session document does not independently reauthorize the current
      // role or fleet-group pointer. A persisted identity can therefore make
      // this query broader than the server currently allows. Rebuild this
      // roster only from the query's own server snapshot.
      if (fromCache) return;
      const roster = snapshot.docs.map((player) =>
        playerFrom(sessionId, player.id, player.data(), facilitator));
      lastServerRosters.set(capturedEntitlementKey, roster);
      onPlayers(roster);
    },
    () => {
      if (!subscribed) return;
      if (!hasCurrentEntitlement()) {
        stopForEntitlementChange();
        return;
      }
      subscribed = false;
      stopSnapshot();
      stopStoreWatch();
      // Group changes, demotion, and session teardown can invalidate the
      // listener. Clear the prior projection before reporting the failure so
      // a stale callback cannot leave old-group data on screen.
      lastServerRosters.delete(capturedEntitlementKey);
      onPlayers([]);
      onError();
    },
  );
  if (!subscribed) unsubscribe();
  else stopSnapshot = unsubscribe;
  return () => {
    if (subscribed) {
      subscribed = false;
      stopStoreWatch();
      stopSnapshot();
    }
  };
}

/** Subscribe to one server-owned flight plan while the caller retains group read authority. */
export function subscribeShuttleDeparture(
  sessionId: string,
  shuttleId: string,
  onDeparture: (departure: ShuttleMovementState | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  // A shuttle or session change must not leave the previous flight plan on
  // screen while the new listener waits for server authority.
  onDeparture(null);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/shuttleDepartures/${shuttleId}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onDeparture(snapshot.exists() ? shuttleDeparture(snapshot.data(), shuttleId) : null);
    },
    () => {
      if (!subscribed) return;
      onDeparture(null);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

/** Subscribe to the exact holder's current private Intelligence Agent report. */
export function subscribeIntelligenceInvestigation(
  sessionId: string,
  uid: string,
  onInvestigation: (investigation: IntelligenceInvestigation | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  let listenerTerminated = false;
  onInvestigation(null);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/intelligenceInvestigations/${uid}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || listenerTerminated || snapshot.metadata?.fromCache === true) return;
      onInvestigation(snapshot.exists()
        ? intelligenceInvestigation(snapshot.data(), sessionId, uid)
        : null);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      listenerTerminated = true;
      onInvestigation(null);
      if (error.code !== 'permission-denied' && error.code !== 'not-found') onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

/** Subscribe only to the current Scientist's safe detector result. */
export function subscribeMyWolfAgentDetectorReport(
  sessionId: string,
  uid: string,
  onReport: (report: WolfAgentDetectorReport | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  let latestRevision: number | undefined;
  onReport(null);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfAgentDetectorReports/${uid}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) { onReport(null); return; }
      const report = parseWolfAgentDetectorReport(snapshot.data(), sessionId, uid, true);
      if (!report) { onReport(null); return; }
      if (latestRevision !== undefined && report.revision < latestRevision) return;
      latestRevision = report.revision;
      onReport(report);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      onReport(null);
      if (error.code !== 'permission-denied' && error.code !== 'not-found') onError();
    },
  );
  return () => { subscribed = false; unsubscribe(); onReport(null); };
}

/** Subscribe to the current Scientist's target-free detector allowance. */
export function subscribeMyWolfAgentDetectorState(
  sessionId: string,
  uid: string,
  onState: (state: WolfAgentDetectorState | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  let latestRevision: number | undefined;
  onState({ cycle: 0, revision: 0, testsUsed: 0 });
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/wolfAgentDetectorStates/${uid}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) { onState({ cycle: 0, revision: 0, testsUsed: 0 }); return; }
      const state = parseWolfAgentDetectorState(snapshot.data());
      if (!state) { onState(null); return; }
      if (latestRevision !== undefined && state.revision < latestRevision) return;
      latestRevision = state.revision;
      onState(state);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      onState(null);
      if (error.code !== 'permission-denied' && error.code !== 'not-found') onError();
    },
  );
  return () => { subscribed = false; unsubscribe(); onState(null); };
}

/** GM-only roster projection, including players whose connection ended after an adjudication. */
export function subscribeSessionPlayers(
  sessionId: string,
  onPlayers: (players: readonly Player[]) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  // This GM-only roster must be reauthorized after every listener start. The
  // local Firestore cache can outlive the GM assignment that allowed its read.
  onPlayers([]);
  const unsubscribe = onSnapshot(
    collection(db(), `sessions/${sessionId}/players`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      if (snapshot.metadata?.fromCache === true) return;
      onPlayers(snapshot.docs.map((player) => playerFrom(sessionId, player.id, player.data(), true)));
    },
    () => {
      if (!subscribed) return;
      subscribed = false;
      onPlayers([]);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

/** Facilitator-only current replacement decisions used to build actionable candidate lists. */
export function subscribeReplacementEligibility(
  sessionId: string,
  onEntries: (entries: readonly ReplacementEligibilityProjection[]) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  onEntries([]);
  const unsubscribe = onSnapshot(
    collection(db(), `sessions/${sessionId}/replacementEligibility`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onEntries(snapshot.docs.flatMap((entry) => {
        const parsed = replacementEligibilityFrom(sessionId, entry.id, entry.data());
        return parsed ? [parsed] : [];
      }));
    },
    () => {
      if (!subscribed) return;
      subscribed = false;
      onEntries([]);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

export function subscribeShipConfetti(
  sessionId: string,
  shipId: string,
  onPop: (sourceShipId: string, actorRoleName?: string, actorName?: string) => void,
  onError: () => void = () => undefined,
  suppliedAuthority?: SessionSnapshotAuthority,
): Unsubscribe {
  let initial = true;
  let subscribed = true;
  let hasServerSnapshot = false;
  let lastSignal: string | null = null;
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/shipConfetti/${shipId}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      if (fromCache && (
        hasServerSnapshot ||
        projectionSessionAuthority(sessionId, suppliedAuthority)?.hasServerSessionAuthority
      )) return;
      if (!fromCache) hasServerSnapshot = true;
      const signal = snapshot.exists() ? iso(snapshot.get('createdAt')) : null;
      const sourceShipId = snapshot.exists() ? String(snapshot.get('shipId')) : shipId;
      const actorRoleName = snapshot.exists() ? String(snapshot.get('actorRoleName')) : '';
      const actorName = snapshot.exists() ? String(snapshot.get('actorName')) : '';
      if (initial) {
        initial = false;
        lastSignal = signal;
        if (signal && Date.now() - Date.parse(signal) < 5_000) {
          onPop(sourceShipId, actorRoleName, actorName);
        }
        return;
      }
      if (signal && signal !== lastSignal) onPop(sourceShipId, actorRoleName, actorName);
      lastSignal = signal;
    },
    () => { if (subscribed) onError(); },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

export function subscribeSessionEvents(
  sessionId: string,
  onEvents: (events: readonly SessionEvent[]) => void,
  onError: () => void = () => undefined,
  suppliedAuthority?: SessionSnapshotAuthority,
): Unsubscribe {
  let subscribed = true;
  let hasServerSnapshot = false;
  onEvents([]);
  const unsubscribe = onSnapshot(
    query(
      collection(db(), `sessions/${sessionId}/events`),
      orderBy('createdAt', 'desc'),
      limit(30),
    ),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      if (fromCache && (
        hasServerSnapshot ||
        projectionSessionAuthority(sessionId, suppliedAuthority)?.hasServerSessionAuthority
      )) return;
      if (!fromCache) hasServerSnapshot = true;
      onEvents(snapshot.docs.flatMap<SessionEvent>((event) => {
        const data = event.data();
        const eventId = parseEntityId('event', event.id);
        const eventSessionId = parseEntityId('session', sessionId);
        if (!eventId || !eventSessionId) return [];
        if (data.type === 'fullscreen-alert') return [{
          id: eventId,
          sessionId: eventSessionId,
          type: 'fullscreen-alert' as const,
          sourceRoleName: data.sourceRoleName as string,
          message: data.message as string,
          createdAt: iso(data.createdAt),
        }];
        if (data.type === 'maintenance') {
          const maintenance = parseMaintenanceEvent(eventId, eventSessionId, data, iso(data.createdAt));
          return maintenance ? [maintenance] : [];
        }
        if (
          data.type === 'timer-pause' &&
          (data.action === 'paused' || data.action === 'resumed') &&
          (data.window === 'restricted' || data.window === 'open') &&
          typeof data.turn === 'number' && Number.isSafeInteger(data.turn) && data.turn >= 1
        ) return [{
          id: eventId,
          sessionId: eventSessionId,
          type: 'timer-pause' as const,
          ...(data.reason === 'empty-session' ? { reason: data.reason } : {}),
          action: data.action,
          turn: data.turn,
          window: data.window,
          actorName: typeof data.actorName === 'string' ? data.actorName : 'GM',
          createdAt: iso(data.createdAt),
        }];
        if (data.type === 'android-proof-disclosed') {
          const actorUid = parseEntityId('player', data.actorUid);
          if (!actorUid) return [];
          return [{
            id: eventId,
            sessionId: eventSessionId,
            type: 'android-proof-disclosed' as const,
            actorUid,
            createdAt: iso(data.createdAt),
          }];
        }
        if (
          data.type === 'crisis-state' && typeof data.crisisId === 'string' &&
          /^[A-Za-z0-9_-]+$/.test(data.crisisId) && data.crisisId.length <= 80 &&
          isCrisisStateName(data.state) && typeof data.title === 'string' && data.title.length > 0
        ) return [{
          id: eventId,
          sessionId: eventSessionId,
          type: 'crisis-state' as const,
          crisisId: data.crisisId,
          state: data.state,
          title: data.title,
          createdAt: iso(data.createdAt),
        }];
        if (data.type !== 'ship-confetti') return [];
        const shipId = parseEntityId('vessel', data.shipId);
        if (!shipId) return [];
        return [{
          id: eventId,
          sessionId: eventSessionId,
          type: 'ship-confetti' as const,
          shipId,
          shipName: data.shipName as string,
          actorName: data.actorName as string,
          actorRoleName: data.actorRoleName as string,
          createdAt: iso(data.createdAt),
        }];
      }));
    },
    () => {
      if (!subscribed) return;
      onEvents([]);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}

function approachingVesselResponseProjection(value: unknown, crisisId: string): ApproachingVesselResponseProjection | undefined {
  const raw = recordValue(value);
  if (!raw || Object.keys(raw).some((key) => ![
    'crisisId','revision','responseChoices','coordinationActions','responseInstructions','quarantineInstructions','contingencyObjectives',
  ].includes(key)) || raw.crisisId !== crisisId || !Number.isSafeInteger(raw.revision) || Number(raw.revision) < 1 ||
      !Array.isArray(raw.responseChoices) || raw.responseChoices.length < 1 ||
      raw.responseChoices.some((value) => !APPROACHING_VESSEL_RESPONSE_CHOICES.includes(value as never)) ||
      new Set(raw.responseChoices).size !== raw.responseChoices.length ||
      !Array.isArray(raw.coordinationActions) || raw.coordinationActions.some((value) => !APPROACHING_VESSEL_COORDINATION_ACTIONS.includes(value as never)) ||
      new Set(raw.coordinationActions).size !== raw.coordinationActions.length ||
      typeof raw.responseInstructions !== 'string' || !raw.responseInstructions.trim() || raw.responseInstructions.length > 1200 ||
      (raw.quarantineInstructions !== undefined && (typeof raw.quarantineInstructions !== 'string' || !raw.quarantineInstructions.trim() || raw.quarantineInstructions.length > 700)) ||
      (raw.contingencyObjectives !== undefined && (typeof raw.contingencyObjectives !== 'string' || !raw.contingencyObjectives.trim() || raw.contingencyObjectives.length > 700)) ||
      raw.coordinationActions.includes('quarantine') !== (typeof raw.quarantineInstructions === 'string') ||
      raw.coordinationActions.includes('contingency-objectives') !== (typeof raw.contingencyObjectives === 'string')) return undefined;
  return { crisisId, revision: Number(raw.revision),
    responseChoices: [...raw.responseChoices] as ApproachingVesselResponseProjection['responseChoices'],
    coordinationActions: [...raw.coordinationActions] as ApproachingVesselResponseProjection['coordinationActions'],
    responseInstructions: raw.responseInstructions.trim(),
    ...(typeof raw.quarantineInstructions === 'string' ? { quarantineInstructions: raw.quarantineInstructions.trim() } : {}),
    ...(typeof raw.contingencyObjectives === 'string' ? { contingencyObjectives: raw.contingencyObjectives.trim() } : {}) };
}

/** Read only the server-published report, never the private crisis document. */
export function subscribeCrisisReport(
  sessionId: string,
  onReport: (report: CrisisReport | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/crisisReports/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const raw = snapshot.exists() ? recordValue(snapshot.data()) : undefined;
      const revision = nonNegativeInteger(raw?.revision);
      if (!raw || raw.sessionId !== sessionId || typeof raw.crisisId !== 'string' ||
          !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) || !isCrisisStateName(raw.state) || raw.state === 'draft' ||
          revision === undefined || typeof raw.title !== 'string' || !raw.title || raw.title.length > 160 ||
          typeof raw.body !== 'string' || !raw.body || raw.body.length > 4000) {
        onReport(null);
        return;
      }
      const approachingResponse = raw.crisisKind === 'approaching-vessel'
        ? approachingVesselResponseProjection(raw.approachingVesselResponse, raw.crisisId) : undefined;
      onReport({
        sessionId, crisisId: raw.crisisId, state: raw.state, revision, title: raw.title, body: raw.body,
        ...(isCrisisKind(raw.crisisKind) ? { crisisKind: raw.crisisKind } : {}),
        ...(isCrisisDeliveryPressure(raw.deliveryPressure) ? { deliveryPressure: raw.deliveryPressure } : {}),
        ...(approachingResponse ? { approachingVesselResponse: approachingResponse } : {}),
      });
    },
    () => { if (subscribed) { onReport(null); onError(); } },
  );
  return () => { subscribed = false; unsubscribe(); };
}

function civilUnrestGrievance(value: unknown, sessionId: string, shipId: string): CivilUnrestGrievance | null {
  const raw = recordValue(value);
  if (!raw || raw.type !== 'civil-unrest-grievance' || raw.sessionId !== sessionId ||
      typeof raw.crisisId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) ||
      raw.shipId !== shipId || !['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'].includes(shipId) ||
      (raw.visibility !== 'private' && raw.visibility !== 'public') || typeof raw.text !== 'string' ||
      !raw.text.trim() || raw.text.length > 2000 || nonNegativeInteger(raw.revision) === undefined ||
      nonNegativeInteger(raw.revision) === 0 || nonNegativeInteger(raw.crisisRevision) === undefined) return null;
  return {
    sessionId, crisisId: raw.crisisId as string, shipId,
    visibility: raw.visibility, text: raw.text, revision: raw.revision as number,
    crisisRevision: raw.crisisRevision as number,
  };
}

export function subscribeCivilUnrestPublic(
  sessionId: string,
  onProjection: (projection: CivilUnrestPublicProjection | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/civilUnrestPublic/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const raw = recordValue(snapshot.data());
      const revision = nonNegativeInteger(raw?.revision);
      const entries = Array.isArray(raw?.grievances) ? raw.grievances : [];
      if (!raw || raw.type !== 'civil-unrest-public' || raw.sessionId !== sessionId ||
          typeof raw.crisisId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(raw.crisisId) ||
          !isCrisisStateName(raw.state) || !['delivered', 'debated', 'escalated'].includes(raw.state) ||
          revision === undefined || entries.length > 5) {
        onProjection(null);
        return;
      }
      const grievances = entries.flatMap((entry) => {
        const item = recordValue(entry);
        const itemRevision = nonNegativeInteger(item?.revision);
        if (!item || typeof item.shipId !== 'string' || !['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'].includes(item.shipId) || typeof item.text !== 'string' ||
            !item.text.trim() || item.text.length > 2000 || itemRevision === undefined || itemRevision < 1) return [];
        return [{ shipId: item.shipId, text: item.text, revision: itemRevision }];
      });
      if (grievances.length !== entries.length || new Set(grievances.map((item) => item.shipId)).size !== grievances.length) {
        onProjection(null);
        return;
      }
      onProjection({
        sessionId, crisisId: raw.crisisId,
        state: raw.state as CivilUnrestPublicProjection['state'], revision, grievances,
      });
    },
    () => { if (subscribed) { onProjection(null); onError(); } },
  );
  return () => { subscribed = false; unsubscribe(); };
}

const CIVIL_UNREST_PUBLIC_SHIP_IDS = ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'] as const;

/**
 * While the fleet is split (#649) the fleet-wide public list is facilitator-only;
 * a member reads the per-ship public copies of the civil-unrest ships in their
 * own part and sees them as one projection once every copy has answered.
 */
export function subscribeCivilUnrestPublicShips(
  sessionId: string,
  crisisId: string,
  shipIds: readonly string[],
  onProjection: (projection: CivilUnrestPublicProjection | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  const ships = CIVIL_UNREST_PUBLIC_SHIP_IDS.filter((shipId) => shipIds.includes(shipId));
  const copies = new Map<string, { state: CivilUnrestPublicProjection['state']; revision: number;
    grievance: CivilUnrestPublicProjection['grievances'][number] } | null>();
  const publish = () => {
    if (copies.size < ships.length) return;
    const present = ships.flatMap((shipId) => { const copy = copies.get(shipId); return copy ? [copy] : []; });
    const latest = present.reduce<typeof present[number] | undefined>((best, copy) =>
      !best || copy.revision > best.revision ? copy : best, undefined);
    onProjection(latest ? { sessionId, crisisId, state: latest.state, revision: latest.revision,
      grievances: present.map((copy) => copy.grievance) } : null);
  };
  if (ships.length === 0) onProjection(null);
  const unsubscribes = ships.map((shipId) => onSnapshot(
    doc(db(), `sessions/${sessionId}/civilUnrestPublic/ship-${shipId}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      const raw = snapshot.exists() ? recordValue(snapshot.data()) : undefined;
      const revision = nonNegativeInteger(raw?.revision);
      const grievanceRevision = nonNegativeInteger(raw?.grievanceRevision);
      copies.set(shipId, raw && raw.type === 'civil-unrest-public-ship' && raw.sessionId === sessionId &&
        raw.crisisId === crisisId && raw.shipId === shipId && isCrisisStateName(raw.state) &&
        ['delivered', 'debated', 'escalated'].includes(raw.state) && revision !== undefined &&
        typeof raw.text === 'string' && raw.text.trim() && raw.text.length <= 2000 &&
        grievanceRevision !== undefined && grievanceRevision >= 1
        ? { state: raw.state as CivilUnrestPublicProjection['state'], revision,
          grievance: { shipId, text: raw.text, revision: grievanceRevision } }
        : null);
      publish();
    },
    () => { if (subscribed) { onProjection(null); onError(); } },
  ));
  return () => { subscribed = false; unsubscribes.forEach((unsubscribe) => unsubscribe()); };
}

export function subscribeCivilUnrestGrievance(
  sessionId: string,
  shipId: string,
  onGrievance: (grievance: CivilUnrestGrievance | null) => void,
  onError: () => void = () => undefined,
): Unsubscribe {
  let subscribed = true;
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/civilUnrestGrievances/${shipId}`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      onGrievance(snapshot.exists() ? civilUnrestGrievance(snapshot.data(), sessionId, shipId) : null);
    },
    () => { if (subscribed) { onGrievance(null); onError(); } },
  );
  return () => { subscribed = false; unsubscribe(); };
}

/** Subscribe to the facilitator-only durable crisis projection. */
export function subscribeGmCrisisState(
  sessionId: string,
  onState: (state: CrisisStateProjection | null) => void,
  onError: () => void = () => undefined,
  suppliedAuthority?: SessionSnapshotAuthority,
): Unsubscribe {
  let subscribed = true;
  let hasServerSnapshot = false;
  const publishState = createDistinctProjectionPublisher(onState);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/crisisState/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      if (fromCache && (
        hasServerSnapshot ||
        projectionSessionAuthority(sessionId, suppliedAuthority)?.hasServerSessionAuthority
      )) return;
      if (!fromCache) hasServerSnapshot = true;
      publishState(snapshot.exists() ? crisisStateProjection(snapshot.data(), sessionId) : null);
    },
    () => {
      if (!subscribed) return;
      onState(null);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onState(null);
  };
}

/** Subscribe to the facilitator-only current Zealotry response. */
export function subscribeGmZealotryResponse(
  sessionId: string,
  onResponse: (response: ZealotryResponse | null) => void,
): Unsubscribe {
  let subscribed = true;
  let acceptsRevision = createMonotonicRevisionGate();
  const publishResponse = createDistinctProjectionPublisher(onResponse);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/zealotryResponses/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      // A closed crisis removes the current projection. The next crisis starts
      // its response revisions from one, so its gate must start with it.
      if (!snapshot.exists()) acceptsRevision = createMonotonicRevisionGate();
      const response = snapshot.exists() ? zealotryResponse(snapshot.data(), sessionId) : null;
      if (response && !acceptsRevision(response.revision)) return;
      publishResponse(response);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      if (error.code === 'permission-denied' || error.code === 'not-found') {
        onResponse(null);
        return;
      }
      onResponse(null);
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onResponse(null);
  };
}

/** Subscribe to the facilitator-private vessel truth adjudication and response record. */
export function subscribeGmApproachingVesselResponse(
  sessionId: string,
  onResponse: (response: ApproachingVesselResponse | null) => void,
): Unsubscribe {
  let subscribed = true;
  let acceptsRevision = createMonotonicRevisionGate();
  const publishResponse = createDistinctProjectionPublisher(onResponse);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/approachingVesselResponses/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) acceptsRevision = createMonotonicRevisionGate();
      const response = snapshot.exists() ? approachingVesselResponse(snapshot.data(), sessionId) : null;
      if (response && !acceptsRevision(response.revision)) return;
      publishResponse(response);
    },
    (error: { readonly code?: string }) => {
      if (!subscribed) return;
      if (error.code === 'permission-denied' || error.code === 'not-found') { onResponse(null); return; }
      onResponse(null);
    },
  );
  return () => { subscribed = false; unsubscribe(); onResponse(null); };
}

/** Subscribe to the facilitator-only current Civil Unrest resolution. */
export function subscribeGmCivilUnrestResolution(
  sessionId: string,
  onResolution: (resolution: CivilUnrestResolution | null) => void,
): Unsubscribe {
  let subscribed = true;
  let acceptsRevision = createMonotonicRevisionGate();
  const publishResolution = createDistinctProjectionPublisher(onResolution);
  const unsubscribe = onSnapshot(
    doc(db(), `sessions/${sessionId}/civilUnrestResolutions/current`),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed || snapshot.metadata?.fromCache === true) return;
      if (!snapshot.exists()) acceptsRevision = createMonotonicRevisionGate();
      const resolution = snapshot.exists() ? civilUnrestResolution(snapshot.data(), sessionId) : null;
      if (resolution && !acceptsRevision(resolution.revision)) return;
      publishResolution(resolution);
    },
    () => { if (subscribed) onResolution(null); },
  );
  return () => {
    subscribed = false;
    unsubscribe();
    onResolution(null);
  };
}

/**
 * The damage-card log: the facilitator reads every ship's draws; a ship console
 * names its ship, because while the fleet is split (#649) the rules give a
 * member only the draws of ships in their own part. A ship's draws are sorted
 * here, which needs no composite index.
 */
export function subscribeDamageDraws(
  sessionId: string,
  onDraws: (draws: readonly DamageDraw[]) => void,
  onError: () => void = () => undefined,
  suppliedAuthority?: SessionSnapshotAuthority,
  shipId?: string,
): Unsubscribe {
  let subscribed = true;
  let hasServerSnapshot = false;
  onDraws([]);
  const draws = collection(db(), `sessions/${sessionId}/damageDraws`);
  const unsubscribe = onSnapshot(
    shipId === undefined ? query(draws, orderBy('createdAt', 'desc'), limit(30))
      : query(draws, where('shipId', '==', shipId)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!subscribed) return;
      const fromCache = snapshot.metadata?.fromCache === true;
      if (fromCache && (
        hasServerSnapshot ||
        projectionSessionAuthority(sessionId, suppliedAuthority)?.hasServerSessionAuthority
      )) return;
      if (!fromCache) hasServerSnapshot = true;
      const parsed = snapshot.docs.flatMap<DamageDraw>((draw) => {
        const data = draw.data();
        const drawId = parseEntityId('event', draw.id);
        const drawSessionId = parseEntityId('session', sessionId);
        const drawShipId = parseEntityId('vessel', data.shipId);
        if (!drawId || !drawSessionId || !drawShipId) return [];
        if (data.type === 'ship-destroyed') {
          const podCapacity = typeof data.podCapacity === 'number' &&
            Number.isSafeInteger(data.podCapacity) && data.podCapacity > 0
            ? data.podCapacity : undefined;
          return [{
          id: drawId,
          sessionId: drawSessionId,
          type: 'ship-destroyed' as const,
          shipId: drawShipId,
          createdAt: iso(data.createdAt),
          ...(podCapacity === undefined ? {} : { podCapacity }),
          }];
        }
        if (data.type !== 'ship-damage') return [];
        return [{
          id: drawId,
          sessionId: drawSessionId,
          type: 'ship-damage' as const,
          shipId: drawShipId,
          card: data.card as string,
          systemId: data.systemId as string,
          systemName: data.systemName as string,
          recycled: data.recycled === true,
          createdAt: iso(data.createdAt),
        }];
      });
      onDraws(shipId === undefined ? parsed
        : [...parsed].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)).slice(0, 30));
    },
    () => {
      if (!subscribed) return;
      onDraws([]);
      onError();
    },
  );
  return () => {
    subscribed = false;
    unsubscribe();
  };
}
