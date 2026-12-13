import { HttpsError } from 'firebase-functions/v2/https';
import { WOLF_ROLE_IDS } from './wolfAssignment';
import { ROLE_IDS, recommendedRoleIds } from './roleConfiguration';
import { RESOURCE_IDS, type ResourceId } from './resources';
import { COUNTER_RULING_NOTE_MAX_LENGTH } from './counterRulingNotes';
import { isStarSystemCoordinate } from './navigation';
import {
  normalizeSessionConfiguration,
  SUPPORTED_PLAYER_COUNTS,
  type SessionConfiguration,
} from './gameSetup';
import { commandError } from './commandErrors';
import { FIGHTER_WING_IDS, type FighterWingId } from './fighterWings';
import {
  WOLF_ATTACK_PREPARATION_MODIFIER_IDS,
  WOLF_ATTACK_TARGET_MODES,
  type WolfAttackPreparationModifierId,
  type WolfAttackTargetAssignment,
  type WolfAttackTargetMode,
} from './wolfAttackPreparation';
import { isReplacementEligibilityReason } from './replacementRoles';
import { parseDiseaseOutbreak, type DiseaseOutbreakDetails, isCrisisDeliveryPressure, type CrisisDeliveryPressure, isCrisisKind, isCrisisState, type CrisisKind, type CrisisStateName } from './crisisState';
import { parseZealotryResponseInput, type ZealotryResponseAction } from './zealotryResponse';
import { parseApproachingVesselResponseInput } from './approachingVesselResponse';
import { parseCivilUnrestResolutionInput } from './civilUnrestResolution';
import type { WolfAttackThreatSiteCode } from './wolfAttackWindow';

/** Reject gameplay writes after a session has reached its terminal phase. */
export function requireNonterminalSessionPhase(phase: unknown): void {
  if (phase === 'closed' || phase === 'retained-empty') {
    throw commandError('failed-precondition', 'This session is closed.', 'terminal-session');
  }
  if (phase === 'debrief' || phase === 'success' || phase === 'failure') {
    throw commandError(
      'failed-precondition',
      'Gameplay actions are unavailable during endgame evaluation.',
      'invalid-phase',
    );
  }
}

export function requireSessionRequest(data: {
  sessionId?: unknown;
}): { sessionId: string } {
  return { sessionId: requiredId(data.sessionId, 'sessionId') };
}

/** Player escape transitions are serialized by the shared command receipt. */
export function requireEscapeRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
}): { sessionId: string; requestId: string; expectedSetupRevision: number } {
  if (!Number.isSafeInteger(data.expectedSetupRevision) ||
      (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
  };
}

export function requireShipStoreScavengeRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  sourceShipId?: unknown;
  expectedRevision?: unknown;
  allocations?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  sourceShipId: string;
  expectedRevision: number;
  allocations: Record<string, Partial<Record<ResourceId, number>>>;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (typeof data.allocations !== 'object' || data.allocations === null || Array.isArray(data.allocations)) {
    throw new HttpsError('invalid-argument', 'allocations must be a recipient map.');
  }
  const recipientEntries = Object.entries(data.allocations);
  if (recipientEntries.length < 1 || recipientEntries.length > 6) {
    throw new HttpsError('invalid-argument', 'allocations must contain between one and six recipients.');
  }
  const allocations = Object.fromEntries(recipientEntries.map(([rawShipId, rawResources]) => {
    const shipId = requiredId(rawShipId, 'allocations recipient');
    if (typeof rawResources !== 'object' || rawResources === null || Array.isArray(rawResources)) {
      throw new HttpsError('invalid-argument', `allocations[${shipId}] must be a resource map.`);
    }
    const resources = Object.entries(rawResources);
    if (resources.length < 1 || resources.length > RESOURCE_IDS.length) {
      throw new HttpsError('invalid-argument', `allocations[${shipId}] must contain resources.`);
    }
    return [shipId, Object.fromEntries(resources.map(([resourceId, amount]) => {
      if (!RESOURCE_IDS.includes(resourceId as ResourceId) || !Number.isSafeInteger(amount) ||
          (amount as number) <= 0) {
        throw new HttpsError(
          'invalid-argument',
          `allocations[${shipId}][${resourceId}] must be a positive safe integer resource amount.`,
        );
      }
      return [resourceId, amount as number];
    }))];
  }));
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    sourceShipId: requiredId(data.sourceShipId, 'sourceShipId'),
    expectedRevision: data.expectedRevision as number,
    allocations,
  };
}

export function requireAirspaceRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
}): { sessionId: string; instanceId?: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
  };
}

export function requireDisconnectRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  connectionGeneration?: unknown;
}): { sessionId: string; instanceId?: string; connectionGeneration?: number } {
  if (data.connectionGeneration !== undefined &&
      (!Number.isSafeInteger(data.connectionGeneration) || (data.connectionGeneration as number) < 1)) {
    throw new HttpsError('invalid-argument', 'connectionGeneration must be a positive integer.');
  }
  return {
    ...requireAirspaceRequest(data),
    ...(data.connectionGeneration === undefined ? {} : { connectionGeneration: data.connectionGeneration as number }),
  };
}

/** Presence keeps the explicit release marker distinct from an omitted role. */
export function requirePresenceRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  activeConsoleRoleId?: unknown;
}): { sessionId: string; instanceId?: string; activeConsoleRoleId?: string | null } {
  return {
    ...requireAirspaceRequest(data),
    ...(data.activeConsoleRoleId === undefined || data.activeConsoleRoleId === null
      ? (data.activeConsoleRoleId === null ? { activeConsoleRoleId: null } : {})
      : { activeConsoleRoleId: requiredId(data.activeConsoleRoleId, 'activeConsoleRoleId') }),
  };
}

/** Validate a bounded list of canonical ids before any callable transaction. */
export function requireBoundedIdList(
  value: unknown,
  field: string,
  maxEntries: number,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maxEntries) {
    throw new HttpsError('invalid-argument', `${field} must contain at most ${maxEntries} entries.`);
  }
  return value.map((entry, index) => requiredId(entry, `${field}[${index}]`));
}

/** Validate a bounded canonical-id map before any callable transaction. */
export function requireBoundedIdMap(
  value: unknown,
  field: string,
  maxEntries: number,
  allowEmptyValues = false,
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', `${field} must be an object.`);
  }
  const entries = Object.entries(value);
  if (entries.length > maxEntries) {
    throw new HttpsError('invalid-argument', `${field} must contain at most ${maxEntries} entries.`);
  }
  return Object.fromEntries(entries.map(([key, entry]) => [
    requiredId(key, `${field} key`),
    allowEmptyValues && entry === '' ? '' : requiredId(entry, `${field}[${key}]`),
  ]));
}

export function requireMaintenanceRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  requestId?: unknown;
  instanceId?: unknown;
  action?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  shipId: string;
  requestId: string;
  instanceId?: string;
  action: string;
  expectedRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    requestId: requiredId(data.requestId, 'requestId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    action: requiredText(data.action, 'action', 32),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireVipCardDrawRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  requestId?: unknown;
  instanceId?: unknown;
  consoleRoleId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  shipId: string;
  requestId: string;
  instanceId?: string;
  consoleRoleId?: string;
  expectedRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    requestId: requiredId(data.requestId, 'requestId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    ...(data.consoleRoleId === undefined ? {} : { consoleRoleId: requiredId(data.consoleRoleId, 'consoleRoleId') }),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireVipCardTransferRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  cardId?: unknown;
  targetUid?: unknown;
  instanceId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  requestId: string;
  cardId: string;
  targetUid: string;
  instanceId?: string;
  expectedRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    cardId: requiredId(data.cardId, 'cardId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireSmallShipDockingRequest(data: {
  sessionId?: unknown;
  smallShipId?: unknown;
  hostShipId?: unknown;
  docked?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  smallShipId: string;
  hostShipId: string | null;
  docked: boolean;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
} {
  if (typeof data.docked !== 'boolean') throw new HttpsError('invalid-argument', 'docked must be boolean.');
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    smallShipId: requiredId(data.smallShipId, 'smallShipId'),
    hostShipId: data.hostShipId === null ? null : requiredId(data.hostShipId, 'hostShipId'),
    docked: data.docked,
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireSmallShipMaintenanceRequest(data: {
  sessionId?: unknown;
  smallShipId?: unknown;
  shipId?: unknown;
  requestId?: unknown;
  instanceId?: unknown;
  action?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  smallShipId: string;
  requestId: string;
  instanceId?: string;
  action: string;
  expectedRevision: number;
} {
  const smallShipId = data.smallShipId ?? data.shipId;
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    smallShipId: requiredId(smallShipId, 'smallShipId'),
    requestId: requiredId(data.requestId, 'requestId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    action: requiredText(data.action, 'action', 32),
    expectedRevision: (() => {
      if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
        throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
      }
      return data.expectedRevision as number;
    })(),
  };
}

export function requireVulcanAdditionalLabourRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  instanceId?: unknown;
  expectedRevision?: unknown;
  targetExpectedRevision?: unknown;
  sourceConsoleId?: unknown;
  targetShipId?: unknown;
  targetConsoleId?: unknown;
  productionScrap?: unknown;
  productionOreAmount?: unknown;
}): {
  sessionId: string;
  requestId: string;
  instanceId?: string;
  expectedRevision: number;
  targetExpectedRevision: number;
  sourceConsoleId: string;
  targetShipId: string;
  targetConsoleId: string;
  productionScrap?: boolean;
  productionOreAmount?: number;
} {
  const revision = (value: unknown, field: string): number => {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
      throw new HttpsError('invalid-argument', `${field} must be a non-negative integer.`);
    }
    return value as number;
  };
  if (data.productionScrap !== undefined && typeof data.productionScrap !== 'boolean') {
    throw new HttpsError('invalid-argument', 'productionScrap must be boolean.');
  }
  if (data.productionOreAmount !== undefined &&
      (!Number.isSafeInteger(data.productionOreAmount) || (data.productionOreAmount as number) < 1 ||
        (data.productionOreAmount as number) > 15)) {
    throw new HttpsError('invalid-argument', 'productionOreAmount must be an integer from 1 to 15.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    expectedRevision: revision(data.expectedRevision, 'expectedRevision'),
    targetExpectedRevision: revision(data.targetExpectedRevision, 'targetExpectedRevision'),
    sourceConsoleId: requiredId(data.sourceConsoleId, 'sourceConsoleId'),
    targetShipId: requiredId(data.targetShipId, 'targetShipId'),
    targetConsoleId: requiredId(data.targetConsoleId, 'targetConsoleId'),
    ...(data.productionScrap === undefined ? {} : { productionScrap: data.productionScrap }),
    ...(data.productionOreAmount === undefined ? {} : { productionOreAmount: data.productionOreAmount as number }),
  };
}

export function requireSessionCreationRequest(data: {
  requestId?: unknown;
  playerCount?: unknown;
  chartId?: unknown;
  expansion?: unknown;
  turnLimit?: unknown;
  dioneEnabled?: unknown;
  capybaraEnabled?: unknown;
  universalArbourEnabled?: unknown;
  wolfCultEnabled?: unknown;
  options?: unknown;
}): { requestId: string; configuration: SessionConfiguration } {
  let configuration: SessionConfiguration;
  try {
    configuration = normalizeSessionConfiguration(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid session configuration.';
    throw new HttpsError('invalid-argument', message);
  }
  return {
    requestId: requiredId(data.requestId, 'requestId'),
    configuration,
  };
}

export function requireCastingPreferenceRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  shipId?: unknown;
}): { sessionId: string; requestId: string; shipId: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    shipId: requiredId(data.shipId, 'shipId'),
  };
}

export function requireRoleAssignmentRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  targetUid?: unknown;
  roleId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  targetUid: string;
  roleId: string;
} {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    roleId: requiredId(data.roleId, 'roleId'),
  };
}

export function requireRoleReleaseRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  targetUid?: unknown;
}): { sessionId: string; instanceId: string; requestId: string; targetUid: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
  };
}

export function requireReplacementEligibilityRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  targetUid?: unknown;
  reason?: unknown;
  expectedRevision?: unknown;
  expectedSetupRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  targetUid: string;
  reason: string;
  expectedRevision: number;
  expectedSetupRevision: number;
} {
  if (!isReplacementEligibilityReason(data.reason)) {
    throw new HttpsError('invalid-argument', 'reason must be dead, arrested, removed, or late.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    reason: data.reason as string,
    expectedRevision: data.expectedRevision as number,
    expectedSetupRevision: data.expectedSetupRevision as number,
  };
}

export function requireReplacementAssignmentRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  targetUid?: unknown;
  replacementRoleId?: unknown;
  expectedRevision?: unknown;
  expectedSetupRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  targetUid: string;
  replacementRoleId: string;
  expectedRevision: number;
  expectedSetupRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    replacementRoleId: requiredId(data.replacementRoleId, 'replacementRoleId'),
    expectedRevision: data.expectedRevision as number,
    expectedSetupRevision: data.expectedSetupRevision as number,
  };
}

export function requireLoyaltyAssignmentRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  targetUid?: unknown;
  kind?: unknown;
  suspicion?: unknown;
  partnerUid?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  targetUid: string;
  kind: string;
  suspicion: number | null;
  partnerUid?: string;
} {
  if (data.suspicion !== null && data.suspicion !== undefined &&
      (!Number.isSafeInteger(data.suspicion) || (data.suspicion as number) < 0)) {
    throw new HttpsError('invalid-argument', 'suspicion must be a non-negative integer or null.');
  }
  const partnerUid = data.partnerUid === undefined || data.partnerUid === null
    ? undefined
    : requiredId(data.partnerUid, 'partnerUid');
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    kind: requiredId(data.kind, 'kind'),
    suspicion: data.suspicion === undefined || data.suspicion === null
      ? null : data.suspicion as number,
    ...(partnerUid === undefined ? {} : { partnerUid }),
  };
}

export function requireAndroidDisclosureRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
}): { sessionId: string; requestId: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
  };
}

export function requireFacilitatorResponsibilityRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
  responsibility?: unknown;
  mode?: unknown;
  targetInstanceId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedSetupRevision: number;
  responsibility: 'main' | 'assistant';
  mode: 'share' | 'handoff' | 'drop';
  targetInstanceId?: string;
} {
  if (data.responsibility !== 'main' && data.responsibility !== 'assistant') {
    throw new HttpsError('invalid-argument', 'responsibility must be main or assistant.');
  }
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  if (data.mode !== undefined && data.mode !== 'share' && data.mode !== 'handoff' && data.mode !== 'drop') {
    throw new HttpsError('invalid-argument', 'mode must be share, handoff, or drop.');
  }
  const mode = data.mode === 'handoff' ? 'handoff' : data.mode === 'drop' ? 'drop' : 'share';
  const targetInstanceId = data.targetInstanceId === undefined || data.targetInstanceId === null
    ? undefined
    : requiredId(data.targetInstanceId, 'targetInstanceId');
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
    responsibility: data.responsibility,
    mode,
    ...(targetInstanceId === undefined ? {} : { targetInstanceId }),
  };
}

export function requireGameStartRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
}): { sessionId: string; instanceId: string; requestId: string; expectedSetupRevision: number } {
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
  };
}

export function requireAwayMissionCardDealRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
  expectedPhaseRevision?: unknown;
  expectedCycle?: unknown;
  opportunityId?: unknown;
  groupId?: unknown;
  chart?: unknown;
  coordinate?: unknown;
  sourceCycle?: unknown;
  missionLeaderUid?: unknown;
  participantUids?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedSetupRevision: number;
  expectedPhaseRevision: number;
  expectedCycle: number;
  opportunityId: string;
  groupId: string;
  chart: 'A' | 'B' | 'C';
  coordinate: string;
  sourceCycle: number;
  missionLeaderUid: string;
  participantUids: string[];
} {
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(data.expectedPhaseRevision) || (data.expectedPhaseRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedPhaseRevision must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  if (!Number.isSafeInteger(data.sourceCycle) || (data.sourceCycle as number) < 0) {
    throw new HttpsError('invalid-argument', 'sourceCycle must be a non-negative integer.');
  }
  if (!Array.isArray(data.participantUids) || data.participantUids.length === 0 || data.participantUids.length > 33) {
    throw new HttpsError('invalid-argument', 'participantUids must contain between 1 and 33 selected participants.');
  }
  const participantUids = data.participantUids.map((value) => requiredId(value, 'participantUids entry'));
  if (new Set(participantUids).size !== participantUids.length) {
    throw new HttpsError('invalid-argument', 'participantUids must not contain duplicates.');
  }
  const missionLeaderUid = requiredId(data.missionLeaderUid, 'missionLeaderUid');
  if (!participantUids.includes(missionLeaderUid)) {
    throw new HttpsError('invalid-argument', 'missionLeaderUid must be one of the selected participants.');
  }
  if (data.chart !== 'A' && data.chart !== 'B' && data.chart !== 'C') {
    throw new HttpsError('invalid-argument', 'chart must identify a supported organiser chart.');
  }
  const coordinate = requiredId(data.coordinate, 'coordinate');
  if (!isStarSystemCoordinate(coordinate)) {
    throw new HttpsError('invalid-argument', 'coordinate must be a printed four-digit system coordinate.');
  }
  const groupId = requiredId(data.groupId, 'groupId');
  if (!/^fleet-[1-9][0-9]*$/.test(groupId)) {
    throw new HttpsError('invalid-argument', 'groupId must identify one canonical fleet group.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
    expectedPhaseRevision: data.expectedPhaseRevision as number,
    expectedCycle: data.expectedCycle as number,
    opportunityId: requiredId(data.opportunityId, 'opportunityId'),
    groupId,
    chart: data.chart,
    coordinate,
    sourceCycle: data.sourceCycle as number,
    missionLeaderUid,
    participantUids,
  };
}

export function requireAwayMissionDiscardReadyRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
  missionId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedSetupRevision: number;
  missionId: string;
} {
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
    missionId: requiredId(data.missionId, 'missionId'),
  };
}

export function requireAwayMissionCardDiscardRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
  missionId?: unknown;
  cardId?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedSetupRevision: number;
  missionId: string;
  cardId: string;
} {
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
    missionId: requiredId(data.missionId, 'missionId'),
    cardId: requiredText(data.cardId, 'cardId', 16),
  };
}

export function requireSessionSeatRequest(data: {
  sessionId?: unknown;
  seatId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
  instanceId?: unknown;
  reason?: unknown;
}): {
  sessionId: string;
  seatId: string;
  requestId: string;
  expectedSetupRevision: number;
  instanceId?: string;
  reason?: string;
} {
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  const reason = data.reason === undefined ? undefined : requiredText(data.reason, 'reason', 240);
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    seatId: requiredId(data.seatId, 'seatId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    ...(reason === undefined ? {} : { reason }),
  };
}

export function requireElevationRequest(data: {
  sessionId?: unknown;
  targetUid?: unknown;
  instanceId?: unknown;
}): { sessionId: string; targetUid: string; instanceId?: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
  };
}

function requiredText(value: unknown, field: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) {
    throw new HttpsError('invalid-argument', `${field} required (maximum ${max} characters).`);
  }
  return text;
}

export function isCanonicalRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
}

function requiredId(value: unknown, field: string): string {
  const id = requiredText(value, field, 128);
  if (!isCanonicalRequestId(id)) {
    throw new HttpsError('invalid-argument', `${field} contains invalid characters.`);
  }
  return id;
}

/** Identity shared by vessel-console retries and the server-owned action envelope. */
export function requireVesselActionRequest(data: {
  requestId?: unknown;
  expectedRevision?: unknown;
}): { requestId: string; expectedRevision?: number } {
  if (data.expectedRevision !== undefined &&
      (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0)) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    requestId: requiredId(data.requestId, 'requestId'),
    ...(data.expectedRevision === undefined ? {} : { expectedRevision: data.expectedRevision as number }),
  };
}

/** The Commissar commands always carry an explicit vessel CAS revision. */
export function requireCommissarPurgeRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  shipId: string;
  requestId: string;
  expectedRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireHummingbirdHarvestRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  foodDieIndex?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedRevision: number;
  foodDieIndex?: 0 | 1;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (data.foodDieIndex !== undefined && data.foodDieIndex !== 0 && data.foodDieIndex !== 1) {
    throw new HttpsError('invalid-argument', 'foodDieIndex must be 0 or 1.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    ...(data.foodDieIndex === undefined ? {} : { foodDieIndex: data.foodDieIndex as 0 | 1 }),
  };
}

export function requireGmClaimRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  name?: unknown;
  deviceLabel?: unknown;
  resume?: unknown;
  expectedClaimedAt?: unknown;
}): { sessionId: string; instanceId: string; name: string; deviceLabel: string;
  resume?: true; expectedClaimedAt?: string } {
  const recovering = data.resume !== undefined || data.expectedClaimedAt !== undefined;
  let expectedClaimedAt: string | undefined;
  if (recovering) {
    if (data.resume !== true) {
      throw new HttpsError('invalid-argument', 'GM recovery requires the original claim.');
    }
    expectedClaimedAt = requiredText(data.expectedClaimedAt, 'expectedClaimedAt', 80);
    const parsed = Date.parse(expectedClaimedAt);
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== expectedClaimedAt) {
      throw new HttpsError('invalid-argument', 'expectedClaimedAt must be a canonical lease timestamp.');
    }
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    name: requiredText(data.name, 'name', 40),
    deviceLabel: requiredText(data.deviceLabel, 'deviceLabel', 160),
    ...(recovering ? { resume: true as const, expectedClaimedAt } : {}),
  };
}

export function requireGmAccessLoginRequest(data: {
  password?: unknown;
}): { password: string } {
  return { password: requiredText(data.password, 'password', 128) };
}

/**
 * A GM access sign-out names the instance to release with its session, or nothing. A session with an explicit
 * `instanceId: null` names no instance but asks the server to release every GM instance the caller holds in that
 * session (#672 F4): a device that lost its instance id (a reload during a join) can still free what the server keeps.
 * A session with the instance left out is still refused, as is an instance with no session, so an older server's
 * refusal of the null-instance form is the only change a client sees during a rollback.
 */
export function requireGmAccessLogoutRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
}): { sessionId: string | undefined; instanceId: string | undefined; releaseEveryOwnedInstance?: true } {
  const sessionId = data.sessionId === null || data.sessionId === undefined
    ? undefined
    : requiredId(data.sessionId, 'sessionId');
  if (sessionId !== undefined && data.instanceId === null) {
    return { sessionId, instanceId: undefined, releaseEveryOwnedInstance: true };
  }
  const instanceId = data.instanceId === null || data.instanceId === undefined
    ? undefined
    : requiredId(data.instanceId, 'instanceId');
  if ((sessionId === undefined) !== (instanceId === undefined)) {
    throw new HttpsError('invalid-argument', 'sessionId and instanceId must be supplied together.');
  }
  return { sessionId, instanceId };
}

export function requireGmInstanceActionRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  targetInstanceId?: unknown;
  requestId?: unknown;
}): { sessionId: string; instanceId: string; targetInstanceId: string; requestId?: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    targetInstanceId: requiredId(data.targetInstanceId, 'targetInstanceId'),
    ...(data.requestId === undefined ? {} : { requestId: requiredId(data.requestId, 'requestId') }),
  };
}

export function requirePlayerKickRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  targetUid?: unknown;
  requestId?: unknown;
}): { sessionId: string; instanceId: string; targetUid: string; requestId?: string } {
  return {
    ...requireGmInstanceRequest(data),
    targetUid: requiredId(data.targetUid, 'targetUid'),
    ...(data.requestId === undefined ? {} : { requestId: requiredId(data.requestId, 'requestId') }),
  };
}

export function requireGmInstanceRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
}): { sessionId: string; instanceId: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
  };
}

export function requireTurnAdvanceRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedTurn?: unknown;
  overridePhaseTimer?: unknown;
  skipTurnStartAnnouncement?: unknown;
  pursuitEmergencyDecision?: unknown;
  expectedPursuitNavigationRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedTurn: number;
  overridePhaseTimer: boolean;
  skipTurnStartAnnouncement: boolean;
  pursuitEmergencyDecision?: 'offer' | 'decline';
  expectedPursuitNavigationRevision?: number;
} {
  if (!Number.isSafeInteger(data.expectedTurn) || (data.expectedTurn as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedTurn must be a non-negative integer.');
  }
  const requestId = requiredId(data.requestId, 'requestId');
  if (data.overridePhaseTimer !== undefined && typeof data.overridePhaseTimer !== 'boolean') {
    throw new HttpsError('invalid-argument', 'overridePhaseTimer must be boolean.');
  }
  if (
    data.skipTurnStartAnnouncement !== undefined &&
    typeof data.skipTurnStartAnnouncement !== 'boolean'
  ) {
    throw new HttpsError('invalid-argument', 'skipTurnStartAnnouncement must be boolean.');
  }
  if (data.pursuitEmergencyDecision !== undefined &&
      data.pursuitEmergencyDecision !== 'offer' && data.pursuitEmergencyDecision !== 'decline') {
    throw new HttpsError('invalid-argument', 'pursuitEmergencyDecision must be offer or decline.');
  }
  if (data.pursuitEmergencyDecision !== undefined &&
      (!Number.isSafeInteger(data.expectedPursuitNavigationRevision) ||
       (data.expectedPursuitNavigationRevision as number) < 0)) {
    throw new HttpsError('invalid-argument', 'Emergency decisions require a non-negative navigation revision.');
  }
  if (data.pursuitEmergencyDecision === undefined && data.expectedPursuitNavigationRevision !== undefined) {
    throw new HttpsError('invalid-argument', 'A pursuit navigation revision requires an emergency decision.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId,
    expectedTurn: data.expectedTurn as number,
    overridePhaseTimer: data.overridePhaseTimer === true,
    skipTurnStartAnnouncement: data.skipTurnStartAnnouncement === true,
    ...(data.pursuitEmergencyDecision === undefined ? {} : {
      pursuitEmergencyDecision: data.pursuitEmergencyDecision,
      expectedPursuitNavigationRevision: data.expectedPursuitNavigationRevision as number,
    }),
  };
}

export function requireOpenAirspacePhaseRequest(data: {
  sessionId?: unknown;
  expectedTurn?: unknown;
}): { sessionId: string; expectedTurn: number } {
  if (!Number.isSafeInteger(data.expectedTurn) || (data.expectedTurn as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedTurn must be a positive integer.');
  }
  return { sessionId: requiredId(data.sessionId, 'sessionId'), expectedTurn: data.expectedTurn as number };
}

export function requireAirspaceWindowExtensionRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  expectedTurn?: unknown;
  window?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  expectedTurn: number;
  window: 'restricted' | 'open';
} {
  if (!Number.isSafeInteger(data.expectedTurn) || (data.expectedTurn as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedTurn must be a positive integer.');
  }
  if (data.window !== 'restricted' && data.window !== 'open') {
    throw new HttpsError('invalid-argument', 'window must be restricted or open.');
  }
  return {
    ...requireGmInstanceRequest(data),
    expectedTurn: data.expectedTurn as number,
    window: data.window,
  };
}

export function requireEmergencyTimerPauseRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  expectedTurn?: unknown;
  paused?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  expectedTurn: number;
  paused: boolean;
} {
  if (!Number.isSafeInteger(data.expectedTurn) || (data.expectedTurn as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedTurn must be a positive integer.');
  }
  if (typeof data.paused !== 'boolean') {
    throw new HttpsError('invalid-argument', 'paused must be boolean.');
  }
  return {
    ...requireGmInstanceRequest(data),
    expectedTurn: data.expectedTurn as number,
    paused: data.paused,
  };
}

export function requireWolfAttackWindowRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  status?: unknown;
  targetGroupId?: unknown;
  threatSiteCode?: unknown;
  threatSourceId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  status: 'due' | 'resolved' | 'deferred';
  targetGroupId?: string;
  threatSiteCode?: WolfAttackThreatSiteCode;
  threatSourceId?: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (data.status !== 'due' && data.status !== 'resolved' && data.status !== 'deferred') {
    throw new HttpsError('invalid-argument', 'status must be due, resolved, or deferred.');
  }
  if (data.targetGroupId !== undefined &&
      (typeof data.targetGroupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(data.targetGroupId))) {
    throw new HttpsError('invalid-argument', 'targetGroupId must be a fleet group id.');
  }
  if (data.threatSiteCode !== undefined &&
      data.threatSiteCode !== 'L' && data.threatSiteCode !== 'M' &&
      data.threatSiteCode !== 'P' && data.threatSiteCode !== 'commander') {
    throw new HttpsError('invalid-argument', 'threatSiteCode must be L, M, P, or commander.');
  }
  if (data.threatSiteCode !== undefined && typeof data.targetGroupId !== 'string') {
    throw new HttpsError('invalid-argument', 'Threat attacks require a selected target group.');
  }
  if (data.threatSourceId !== undefined &&
      (typeof data.threatSourceId !== 'string' ||
        !/^arrival-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(data.threatSourceId))) {
    throw new HttpsError('invalid-argument', 'threatSourceId must name an immutable arrival schedule.');
  }
  if ((data.threatSiteCode === 'L' || data.threatSiteCode === 'M' || data.threatSiteCode === 'P') &&
      typeof data.threatSourceId !== 'string') {
    throw new HttpsError('invalid-argument', 'A base or Station attack requires its arrival schedule.');
  }
  if (data.status !== 'due' && (data.targetGroupId !== undefined || data.threatSiteCode !== undefined ||
      data.threatSourceId !== undefined)) {
    throw new HttpsError('invalid-argument', 'Threat selection is accepted only when a timing window becomes due.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    status: data.status,
    ...(typeof data.targetGroupId === 'string' ? { targetGroupId: data.targetGroupId } : {}),
    ...(data.threatSiteCode === 'L' || data.threatSiteCode === 'M' ||
      data.threatSiteCode === 'P' || data.threatSiteCode === 'commander'
      ? { threatSiteCode: data.threatSiteCode } : {}),
    ...(typeof data.threatSourceId === 'string' ? { threatSourceId: data.threatSourceId } : {}),
  };
}

export function requireWolfAttackPreparationRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  turn?: unknown;
  shipIds?: unknown;
  targetMode?: unknown;
  targetAssignments?: unknown;
  modifiers?: unknown;
  notes?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  turn: number;
  shipIds: string[];
  targetMode: WolfAttackTargetMode;
  targetAssignments: WolfAttackTargetAssignment[];
  modifiers: WolfAttackPreparationModifierId[];
  notes: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(data.turn) || (data.turn as number) < 1) {
    throw new HttpsError('invalid-argument', 'cycle must be a positive integer.');
  }
  if (!Array.isArray(data.shipIds) || data.shipIds.length < 1 || data.shipIds.length > 24 ||
      data.shipIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id))) {
    throw new HttpsError('invalid-argument', 'shipIds must contain one to twenty-four known card ids.');
  }
  if (!WOLF_ATTACK_TARGET_MODES.includes(data.targetMode as WolfAttackTargetMode)) {
    throw new HttpsError('invalid-argument', 'targetMode must be manual or pre-rolled.');
  }
  if (!Array.isArray(data.targetAssignments) || data.targetAssignments.length > 24) {
    throw new HttpsError('invalid-argument', 'targetAssignments must be a list of at most twenty-four assignments.');
  }
  const targetAssignments: WolfAttackTargetAssignment[] = data.targetAssignments.map((value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new HttpsError('invalid-argument', 'Each target assignment must be an object.');
    }
    const assignment = value as Record<string, unknown>;
    if (!Number.isSafeInteger(assignment.cardIndex) || (assignment.cardIndex as number) < 0 ||
        typeof assignment.targetShipId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(assignment.targetShipId)) {
      throw new HttpsError('invalid-argument', 'Each target assignment requires a cardIndex and targetShipId.');
    }
    return {
      cardIndex: assignment.cardIndex as number,
      targetShipId: assignment.targetShipId as WolfAttackTargetAssignment['targetShipId'],
    };
  });
  if (new Set(targetAssignments.map((assignment) => assignment.cardIndex)).size !== targetAssignments.length) {
    throw new HttpsError('invalid-argument', 'Each card may have only one prepared target.');
  }
  if (!Array.isArray(data.modifiers) || data.modifiers.length > WOLF_ATTACK_PREPARATION_MODIFIER_IDS.length ||
      data.modifiers.some((modifier) => !(WOLF_ATTACK_PREPARATION_MODIFIER_IDS as readonly unknown[]).includes(modifier))) {
    throw new HttpsError('invalid-argument', 'modifiers contains an unsupported preparation marker.');
  }
  const modifiers = data.modifiers as WolfAttackPreparationModifierId[];
  if (new Set(modifiers).size !== modifiers.length) {
    throw new HttpsError('invalid-argument', 'modifiers cannot contain duplicates.');
  }
  if (data.notes !== undefined && typeof data.notes !== 'string') {
    throw new HttpsError('invalid-argument', 'notes must be text.');
  }
  const notes = typeof data.notes === 'string' ? data.notes.trim() : '';
  if (notes.length > 2_000) throw new HttpsError('invalid-argument', 'notes must be 2,000 characters or fewer.');
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    turn: data.turn as number,
    shipIds: [...data.shipIds] as string[],
    targetMode: data.targetMode as WolfAttackTargetMode,
    targetAssignments,
    modifiers: [...modifiers],
    notes,
  };
}

/** A GM declaration CAS binds to the private P427 preparation revision. */
export function requireWolfAttackDeclarationRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a positive preparation revision.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
  };
}

/** A live Wolf Commander submits only the targeting indexes it wants rerolled. */
export function requireWolfCommanderRerollRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedTurn?: unknown;
  expectedRevision?: unknown;
  rosterIndexes?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedTurn: number;
  expectedRevision: number;
  rosterIndexes: number[];
} {
  if (!Number.isSafeInteger(data.expectedTurn) || (data.expectedTurn as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedTurn must be a positive integer.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a positive integer.');
  }
  if (!Array.isArray(data.rosterIndexes) || data.rosterIndexes.length < 1 || data.rosterIndexes.length > 24 ||
      data.rosterIndexes.some((index) => !Number.isSafeInteger(index) || (index as number) < 0)) {
    throw new HttpsError('invalid-argument', 'rosterIndexes must contain one to twenty-four non-negative indexes.');
  }
  const rosterIndexes = data.rosterIndexes as number[];
  if (new Set(rosterIndexes).size !== rosterIndexes.length) {
    throw new HttpsError('invalid-argument', 'rosterIndexes must not contain duplicates.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedTurn: data.expectedTurn as number,
    expectedRevision: data.expectedRevision as number,
    rosterIndexes: [...rosterIndexes],
  };
}

/** Validate one supply-sabotage attempt before its authority transaction. */
export function requireWolfSupplySabotageRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
  shuttleId?: unknown;
  resourceId?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedCycle: number;
  shuttleId: string;
  resourceId: ResourceId;
} {
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  if (!RESOURCE_IDS.includes(data.resourceId as ResourceId)) {
    throw new HttpsError('invalid-argument', 'resourceId must be a supported resource.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedCycle: data.expectedCycle as number,
    shuttleId: requiredId(data.shuttleId, 'shuttleId'),
    resourceId: data.resourceId as ResourceId,
  };
}

export function requireStartWolfConsoleVisitRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
  targetUid?: unknown;
  targetShipId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedCycle: number;
  targetUid: string;
  targetShipId: string;
} {
  const allowed = new Set([
    'sessionId', 'instanceId', 'requestId', 'expectedCycle', 'targetUid', 'targetShipId',
  ]);
  if (Object.keys(data).some((key) => !allowed.has(key))) {
    throw new HttpsError('invalid-argument', 'Console visit requests contain unsupported fields.');
  }
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedCycle: data.expectedCycle as number,
    targetUid: requiredId(data.targetUid, 'targetUid'),
    targetShipId: requiredId(data.targetShipId, 'targetShipId'),
  };
}

export function requireResolveWolfConsoleSabotageRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  visitId?: unknown;
  expectedCycle?: unknown;
  mode?: unknown;
  chosenSystemId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  visitId: string;
  expectedCycle: number;
  mode: 'random' | 'chosen';
  chosenSystemId?: string;
} {
  const allowed = new Set([
    'sessionId', 'instanceId', 'requestId', 'visitId', 'expectedCycle', 'mode', 'chosenSystemId',
  ]);
  if (Object.keys(data).some((key) => !allowed.has(key))) {
    throw new HttpsError('invalid-argument', 'Console sabotage requests contain unsupported fields.');
  }
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  if (data.mode !== 'random' && data.mode !== 'chosen') {
    throw new HttpsError('invalid-argument', 'mode must be random or chosen.');
  }
  const chosenSystemId = data.chosenSystemId === undefined
    ? undefined : requiredId(data.chosenSystemId, 'chosenSystemId');
  if (data.mode === 'chosen' && chosenSystemId === undefined) {
    throw new HttpsError('invalid-argument', 'chosenSystemId is required for chosen mode.');
  }
  if (data.mode === 'random' && chosenSystemId !== undefined) {
    throw new HttpsError('invalid-argument', 'chosenSystemId is not accepted for random mode.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    visitId: requiredId(data.visitId, 'visitId'),
    expectedCycle: data.expectedCycle as number,
    mode: data.mode,
    ...(chosenSystemId === undefined ? {} : { chosenSystemId }),
  };
}

/** Validate one facilitator acknowledgement for a pending sabotage alert. */
export function requireAcknowledgeWolfHackingAlertRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  alertId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  alertId: string;
  expectedRevision: number;
} {
  const allowed = new Set([
    'sessionId', 'instanceId', 'requestId', 'alertId', 'expectedRevision',
  ]);
  if (Object.keys(data).some((key) => !allowed.has(key))) {
    throw new HttpsError('invalid-argument', 'Hacking alert acknowledgement contains unsupported fields.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a positive integer.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    alertId: requiredId(data.alertId, 'alertId'),
    expectedRevision: data.expectedRevision as number,
  };
}

/** Validate one private Wolf intelligence message before its authority transaction. */
export function requireWolfIntelligenceRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
  message?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedCycle: number;
  message: string;
} {
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedCycle: data.expectedCycle as number,
    message: requiredText(data.message, 'message', 240),
  };
}

/** Validate a homing-beacon attempt without accepting a client-selected target. */
export function requireWolfHomingBeaconRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedCycle: number;
} {
  const allowedKeys = new Set(['sessionId', 'requestId', 'expectedCycle']);
  if (Object.keys(data).some((key) => !allowedKeys.has(key))) {
    throw new HttpsError(
      'invalid-argument',
      'Homing beacon requests may contain only session, request, and cycle authority.',
    );
  }
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedCycle: data.expectedCycle as number,
  };
}

/** Validate one Intelligence Agent target without accepting a claimed result. */
export function requireIntelligenceInvestigationRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
  targetUid?: unknown;
}): {
  sessionId: string;
  requestId: string;
  expectedCycle: number;
  targetUid: string;
} {
  const allowedKeys = new Set(['sessionId', 'requestId', 'expectedCycle', 'targetUid']);
  if (Object.keys(data).some((key) => !allowedKeys.has(key))) {
    throw new HttpsError('invalid-argument', 'Investigation requests may contain only target identity and cycle authority.');
  }
  if (!Number.isSafeInteger(data.expectedCycle) || (data.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedCycle must be a positive integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedCycle: data.expectedCycle as number,
    targetUid: requiredId(data.targetUid, 'targetUid'),
  };
}

/** A facilitator's private census annotation is revisioned and clearable. */
export function requireFacilitatorCensusNoteRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  targetUid?: unknown;
  note?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  targetUid: string;
  note: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (data.note !== undefined && typeof data.note !== 'string') {
    throw new HttpsError('invalid-argument', 'note must be text or empty.');
  }
  const note = typeof data.note === 'string' ? data.note.trim() : '';
  if (note.length > 240) {
    throw new HttpsError('invalid-argument', 'note must be 240 characters or fewer.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    targetUid: requiredId(data.targetUid, 'targetUid'),
    note,
  };
}

/** Accept only inputs the facilitator chooses; suspicion is always read server-side. */
export function requireArrestPosseCalculationRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  targetUid?: unknown;
  defenders?: unknown;
  adjustment?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  targetUid: string;
  defenders: number;
  adjustment?: -1 | 1;
} {
  const allowed = new Set([
    'sessionId', 'instanceId', 'requestId', 'expectedRevision', 'targetUid', 'defenders', 'adjustment',
  ]);
  if (Object.keys(data).some((key) => !allowed.has(key))) {
    throw new HttpsError('invalid-argument', 'Arrest posse requests contain unsupported fields.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(data.defenders) || (data.defenders as number) < 0) {
    throw new HttpsError('invalid-argument', 'defenders must be a non-negative integer.');
  }
  if (data.adjustment !== undefined && data.adjustment !== -1 && data.adjustment !== 1) {
    throw new HttpsError('invalid-argument', 'adjustment must be -1, +1, or omitted.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    targetUid: requiredId(data.targetUid, 'targetUid'),
    defenders: data.defenders as number,
    ...(data.adjustment === undefined ? {} : { adjustment: data.adjustment as -1 | 1 }),
  };
}

/** A facilitator-authored Wolf Cult intelligence delivery. */
export function requireWolfCultIntelligenceRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  fortressCoordinate?: unknown;
  suppliesCoordinate?: unknown;
  agentUid?: unknown;
  codeWord?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  fortressCoordinate: string;
  suppliesCoordinate: string;
  agentUid: string;
  codeWord: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  const coordinate = (value: unknown, field: string): string => {
    const candidate = typeof value === 'string' ? value.trim() : '';
    if (!isStarSystemCoordinate(candidate)) {
      throw new HttpsError('invalid-argument', `${field} must be a printed star-system coordinate.`);
    }
    return candidate;
  };
  const codeWord = typeof data.codeWord === 'string' ? data.codeWord.trim() : '';
  if (!codeWord || codeWord.length > 80) {
    throw new HttpsError('invalid-argument', 'codeWord must contain 1 to 80 characters.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    fortressCoordinate: coordinate(data.fortressCoordinate, 'fortressCoordinate'),
    suppliesCoordinate: coordinate(data.suppliesCoordinate, 'suppliesCoordinate'),
    agentUid: requiredId(data.agentUid, 'agentUid'),
    codeWord,
  };
}

/** A bounded facilitator-authored Universal Arbour call. */
export function requireArbourVisionRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  targetUid?: unknown;
  kind?: unknown;
  text?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  targetUid: string;
  kind: 'location' | 'danger' | 'suspicion';
  text: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (data.kind !== 'location' && data.kind !== 'danger' && data.kind !== 'suspicion') {
    throw new HttpsError('invalid-argument', 'kind must be location, danger, or suspicion.');
  }
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  if (!text || text.length > 240) {
    throw new HttpsError('invalid-argument', 'text must contain 1 to 240 characters.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    targetUid: requiredId(data.targetUid, 'targetUid'),
    kind: data.kind,
    text,
  };
}

/** A durable, facilitator-authored ruling for a printed ambiguity. */
export function requireFacilitatorRuleCallRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  ambiguity?: unknown;
  source?: unknown;
  decision?: unknown;
  audience?: unknown;
  recipientUid?: unknown;
  supersedesCallId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  ambiguity: string;
  source: string;
  decision: string;
  audience: 'gm-only' | 'selected-player';
  recipientUid?: string;
  supersedesCallId?: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  const text = (value: unknown, name: string, max: number): string => {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!normalized || normalized.length > max) {
      throw new HttpsError('invalid-argument', `${name} must contain 1 to ${max} characters.`);
    }
    return normalized;
  };
  if (data.audience !== 'gm-only' && data.audience !== 'selected-player') {
    throw new HttpsError('invalid-argument', 'audience must be gm-only or selected-player.');
  }
  const recipientUid = data.recipientUid === undefined
    ? undefined : requiredId(data.recipientUid, 'recipientUid');
  if (data.audience === 'selected-player' && !recipientUid) {
    throw new HttpsError('invalid-argument', 'selected-player calls require recipientUid.');
  }
  if (data.audience === 'gm-only' && recipientUid) {
    throw new HttpsError('invalid-argument', 'gm-only calls cannot include recipientUid.');
  }
  const supersedesCallId = data.supersedesCallId === undefined
    ? undefined : requiredId(data.supersedesCallId, 'supersedesCallId');
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    ambiguity: text(data.ambiguity, 'ambiguity', 240),
    source: text(data.source, 'source', 240),
    decision: text(data.decision, 'decision', 500),
    audience: data.audience,
    ...(recipientUid ? { recipientUid } : {}),
    ...(supersedesCallId ? { supersedesCallId } : {}),
  };
}

/** Record the facilitator-only Cycle 6 candidate plan presence marker. */
export function requireCandidatePlanCheckpointRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  planExists?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  planExists: boolean;
} {
  const allowedKeys = new Set(['sessionId', 'instanceId', 'requestId', 'planExists']);
  if (Object.keys(data).some((key) => !allowedKeys.has(key))) {
    throw new HttpsError('invalid-argument', 'The candidate plan checkpoint accepts only its boolean marker.');
  }
  if (typeof data.planExists !== 'boolean') {
    throw new HttpsError('invalid-argument', 'planExists must be a boolean.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    planExists: data.planExists,
  };
}

/** Manual facilitator transition for the server-owned crisis lifecycle. */
export function requireCrisisTransitionRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  crisisId?: unknown;
  state?: unknown;
  title?: unknown;
  details?: unknown;
  crisisKind?: unknown;
  configurationOverride?: unknown;
  diseaseOutbreak?: unknown;
  deliveryPressure?: unknown;
  formalAnnouncement?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  crisisId: string;
  state: CrisisStateName;
  title: string;
  details: string;
  crisisKind: CrisisKind;
  configurationOverride: string;
  diseaseOutbreak?: DiseaseOutbreakDetails;
  deliveryPressure?: CrisisDeliveryPressure;
  formalAnnouncement?: { readonly title: string; readonly details: string };
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (!isCrisisState(data.state)) {
    throw new HttpsError('invalid-argument', 'state is not a recognized crisis lifecycle state.');
  }
  const title = requiredText(data.title, 'title', 160);
  let details = '';
  if (data.details !== undefined) {
    if (typeof data.details !== 'string' || data.details.trim().length > 2_000) {
      throw new HttpsError('invalid-argument', 'details must be text (maximum 2000 characters).');
    }
    details = data.details.trim();
  }
  const crisisId = requiredText(data.crisisId, 'crisisId', 80);
  if (!/^[A-Za-z0-9_-]+$/.test(crisisId)) {
    throw new HttpsError('invalid-argument', 'crisisId contains invalid characters.');
  }
  const crisisKind = data.crisisKind ?? (isCrisisKind(crisisId) ? crisisId : 'custom');
  if (!isCrisisKind(crisisKind)) throw new HttpsError('invalid-argument', 'Unknown crisis kind.');
  const configurationOverride = data.configurationOverride === undefined || data.configurationOverride === ''
    ? '' : requiredText(data.configurationOverride, 'configurationOverride', 1000);
  const diseaseOutbreak = data.diseaseOutbreak === undefined ? undefined : parseDiseaseOutbreak(data.diseaseOutbreak);
  if (diseaseOutbreak === null) throw new HttpsError('invalid-argument', 'Complete the affected ships, work restrictions and escalation risk (maximum 1000 characters each).');
  if (data.deliveryPressure !== undefined && !isCrisisDeliveryPressure(data.deliveryPressure)) {
    throw new HttpsError('invalid-argument', 'deliveryPressure must be decrease, hold or increase.');
  }
  if (data.state === 'delivered' && !isCrisisDeliveryPressure(data.deliveryPressure)) {
    throw new HttpsError('invalid-argument', 'Choose a delivery-pressure policy before delivering a crisis.');
  }
  let formalAnnouncement: { title: string; details: string } | undefined;
  if (data.formalAnnouncement !== undefined) {
    if (!data.formalAnnouncement || typeof data.formalAnnouncement !== 'object' || Array.isArray(data.formalAnnouncement)) {
      throw new HttpsError('invalid-argument', 'formalAnnouncement must contain a public title and details.');
    }
    const raw = data.formalAnnouncement as Record<string, unknown>;
    if (Object.keys(raw).some((key) => key !== 'title' && key !== 'details') ||
        typeof raw.title !== 'string' || !raw.title.trim() || raw.title.trim().length > 120 ||
        typeof raw.details !== 'string' || !raw.details.trim() || raw.details.trim().length > 700) {
      throw new HttpsError('invalid-argument', 'Enter a public announcement title and details (maximum 120 and 700 characters).');
    }
    if (data.state !== 'resolved') {
      throw new HttpsError('invalid-argument', 'A formal announcement may be attached only to a resolved crisis.');
    }
    formalAnnouncement = { title: raw.title.trim(), details: raw.details.trim() };
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    crisisId,
    state: data.state,
    title,
    details,
    crisisKind,
    configurationOverride,
    ...(diseaseOutbreak ? { diseaseOutbreak } : {}),
    ...(isCrisisDeliveryPressure(data.deliveryPressure) ? { deliveryPressure: data.deliveryPressure } : {}),
    ...(formalAnnouncement ? { formalAnnouncement } : {}),
  };
}

/** Admit the printed Voyage 33-0 vessel from an active Approaching Vessel crisis. */
export function requireVoyage33AdmissionRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  crisisId?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  crisisId: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a positive crisis revision.');
  }
  const crisisId = requiredText(data.crisisId, 'crisisId', 80);
  if (!/^[A-Za-z0-9_-]+$/.test(crisisId)) {
    throw new HttpsError('invalid-argument', 'crisisId contains invalid characters.');
  }
  return {
    ...requireGmInstanceRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    crisisId,
  };
}

/** Record the facilitator's private truth adjudication and fleet response plan. */
export function requireApproachingVesselResponseRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedCrisisRevision?: unknown;
  expectedResponseRevision?: unknown;
  crisisId?: unknown;
  vesselReality?: unknown;
  responseChoices?: unknown;
  coordinationActions?: unknown;
  responseInstructions?: unknown;
  quarantineInstructions?: unknown;
  contingencyObjectives?: unknown;
  rationale?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedCrisisRevision: number;
  expectedResponseRevision: number;
  crisisId: string;
  response: ReturnType<typeof parseApproachingVesselResponseInput>;
} {
  if (!Number.isSafeInteger(data.expectedCrisisRevision) || Number(data.expectedCrisisRevision) < 1 ||
      !Number.isSafeInteger(data.expectedResponseRevision) || Number(data.expectedResponseRevision) < 0) {
    throw new HttpsError('invalid-argument', 'Crisis and response revisions must be current non-negative integers.');
  }
  const crisisId = requiredText(data.crisisId, 'crisisId', 80);
  if (!/^[A-Za-z0-9_-]+$/.test(crisisId)) {
    throw new HttpsError('invalid-argument', 'crisisId contains invalid characters.');
  }
  try {
    const response = parseApproachingVesselResponseInput(data);
    return {
      ...requireGmInstanceRequest(data), requestId: requiredId(data.requestId, 'requestId'),
      expectedCrisisRevision: Number(data.expectedCrisisRevision), expectedResponseRevision: Number(data.expectedResponseRevision),
      crisisId, response,
    };
  } catch (cause) {
    throw new HttpsError('invalid-argument', cause instanceof Error ? cause.message : 'The vessel response is not valid.');
  }
}

export function requireZealotryResponseRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  crisisId?: unknown;
  actions?: unknown;
  customResponse?: unknown;
  rationale?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  crisisId: string;
  actions: readonly ZealotryResponseAction[];
  customResponse?: string;
  rationale: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a positive crisis revision.');
  }
  const crisisId = requiredText(data.crisisId, 'crisisId', 80);
  if (!/^[A-Za-z0-9_-]+$/.test(crisisId)) {
    throw new HttpsError('invalid-argument', 'crisisId contains invalid characters.');
  }
  try {
    const response = parseZealotryResponseInput({
      actions: data.actions,
      customResponse: data.customResponse,
      rationale: data.rationale,
    });
    return {
      ...requireGmInstanceRequest(data),
      requestId: requiredId(data.requestId, 'requestId'),
      expectedRevision: data.expectedRevision as number,
      crisisId,
      actions: response.actions,
      ...(response.customResponse === undefined ? {} : { customResponse: response.customResponse }),
      rationale: response.rationale,
    };
  } catch (cause) {
    throw new HttpsError(
      'invalid-argument',
      cause instanceof Error ? cause.message : 'The Zealotry response is not valid.',
    );
  }
}

export function requireCivilUnrestGrievanceRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  crisisId?: unknown;
  expectedCrisisRevision?: unknown;
  expectedGrievanceRevision?: unknown;
  affectedShipId?: unknown;
  visibility?: unknown;
  text?: unknown;
}): {
  sessionId: string;
  requestId: string;
  crisisId: string;
  expectedCrisisRevision: number;
  expectedGrievanceRevision: number;
  affectedShipId?: string;
  visibility: 'private' | 'public';
  text: string;
} {
  const revision = (value: unknown, field: string): number => {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
      throw new HttpsError('invalid-argument', `${field} must be a non-negative integer.`);
    }
    return value as number;
  };
  if (data.visibility !== 'private' && data.visibility !== 'public') {
    throw new HttpsError('invalid-argument', 'visibility must be private or public.');
  }
  const textValue = requiredText(data.text, 'text', 2000);
  const crisisId = requiredText(data.crisisId, 'crisisId', 80);
  if (!/^[A-Za-z0-9_-]+$/.test(crisisId)) {
    throw new HttpsError('invalid-argument', 'crisisId contains invalid characters.');
  }
  const affectedShipId = data.affectedShipId === undefined || data.affectedShipId === null
    ? undefined : requiredId(data.affectedShipId, 'affectedShipId');
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    requestId: requiredId(data.requestId, 'requestId'),
    crisisId,
    expectedCrisisRevision: revision(data.expectedCrisisRevision, 'expectedCrisisRevision'),
    expectedGrievanceRevision: revision(data.expectedGrievanceRevision, 'expectedGrievanceRevision'),
    ...(affectedShipId ? { affectedShipId } : {}),
    visibility: data.visibility,
    text: textValue,
  };
}

export function requireCivilUnrestResolutionRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  crisisId?: unknown;
  presidentResponse?: unknown;
  consequence?: unknown;
  rationale?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
  crisisId: string;
  presidentResponse: string;
  consequence: string;
  rationale: string;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 1) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a positive crisis revision.');
  }
  const crisisId = requiredText(data.crisisId, 'crisisId', 80);
  if (!/^[A-Za-z0-9_-]+$/.test(crisisId)) {
    throw new HttpsError('invalid-argument', 'crisisId contains invalid characters.');
  }
  try {
    const input = parseCivilUnrestResolutionInput(data);
    return {
      ...requireGmInstanceRequest(data),
      requestId: requiredId(data.requestId, 'requestId'),
      expectedRevision: data.expectedRevision as number,
      crisisId,
      ...input,
    };
  } catch (cause) {
    throw new HttpsError(
      'invalid-argument',
      cause instanceof Error ? cause.message : 'The Civil Unrest resolution is not valid.',
    );
  }
}

export function requireShipAvailabilityRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  capybaraEnabled?: unknown;
}): { sessionId: string; instanceId: string; capybaraEnabled: boolean } {
  if (typeof data.capybaraEnabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'capybaraEnabled must be boolean.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    capybaraEnabled: data.capybaraEnabled,
  };
}

export function requireDioneAvailabilityRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  dioneEnabled?: unknown;
}): { sessionId: string; instanceId: string; dioneEnabled: boolean } {
  if (typeof data.dioneEnabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'dioneEnabled must be boolean.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    dioneEnabled: data.dioneEnabled,
  };
}

export function requirePressAvailabilityRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  pressEnabled?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  pressEnabled: boolean;
  expectedRevision: number;
} {
  if (typeof data.pressEnabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'pressEnabled must be boolean.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    pressEnabled: data.pressEnabled,
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireGmControlsLockRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  locked?: unknown;
}): { sessionId: string; instanceId: string; locked: boolean } {
  if (typeof data.locked !== 'boolean') {
    throw new HttpsError('invalid-argument', 'locked must be boolean.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    locked: data.locked,
  };
}

export function requireGmShipConsoleWriteGrantRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  shipId?: unknown;
  enabled?: unknown;
  claimedAt?: unknown;
}): { sessionId: string; instanceId: string; shipId: string; enabled: boolean; claimedAt: string } {
  if (typeof data.enabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'enabled must be boolean.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    shipId: requiredId(data.shipId, 'shipId'),
    enabled: data.enabled,
    claimedAt: requiredText(data.claimedAt, 'claimedAt', 80),
  };
}

export function requireDebriefModeRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  active?: unknown;
}): { sessionId: string; instanceId: string; active: boolean } {
  if (typeof data.active !== 'boolean') {
    throw new HttpsError('invalid-argument', 'active must be boolean.');
  }
  return {
    ...requireGmInstanceRequest(data),
    active: data.active,
  };
}

export function requireShipConfettiRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  roleId?: unknown;
  instanceId?: unknown;
}): { sessionId: string; shipId: string; roleId: string; instanceId?: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    roleId: requiredId(data.roleId, 'roleId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
  };
}

export function requireShipDamageRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  instanceId?: unknown;
}): { sessionId: string; shipId: string; instanceId: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
  };
}

export function requireMaintenanceRollbackRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  shipId: string;
  instanceId: string;
  requestId: string;
  expectedRevision: number;
} {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    ...requireShipDamageRequest(data),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireShipNavigationMoveRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  shipId?: unknown;
  destination?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
}): { sessionId: string; instanceId: string; shipId: string; destination: string } {
  const destination = requiredText(data.destination, 'destination', 4);
  if (!isStarSystemCoordinate(destination)) {
    throw new HttpsError('invalid-argument', 'destination must be a printed star system.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    shipId: requiredId(data.shipId, 'shipId'),
    destination,
  };
}

export function requireShipJumpRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  shipId?: unknown;
  destination?: unknown;
  blind?: unknown;
  emergency?: unknown;
  failureRequestId?: unknown;
}): { sessionId: string; instanceId?: string; shipId: string; destination?: string; blind?: true; emergency: boolean; failureRequestId?: string } {
  const blind = data.blind === true;
  if (data.blind !== undefined && typeof data.blind !== 'boolean') {
    throw new HttpsError('invalid-argument', 'blind must be boolean.');
  }
  if (data.emergency !== undefined && typeof data.emergency !== 'boolean') {
    throw new HttpsError('invalid-argument', 'emergency must be boolean.');
  }
  if (blind && data.emergency === true) {
    throw new HttpsError('invalid-argument', 'Blind jumps cannot use emergency drive.');
  }
  let destination: string | undefined;
  if (blind) {
    if (data.destination !== undefined) {
      throw new HttpsError('invalid-argument', 'A blind jump cannot include a client-selected destination.');
    }
  } else {
    destination = requiredText(data.destination, 'destination', 4);
    if (!/^\d{4}$/.test(destination)) {
      throw new HttpsError('invalid-argument', 'destination must be exactly four digits.');
    }
  }
  const result: { sessionId: string; instanceId?: string; shipId: string; destination?: string; blind?: true; emergency: boolean; failureRequestId?: string } = {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    ...(destination === undefined ? {} : { destination }),
    ...(blind ? { blind: true as const } : {}),
    emergency: data.emergency === true,
  };
  if (data.instanceId !== undefined) result.instanceId = requiredId(data.instanceId, 'instanceId');
  if (data.failureRequestId !== undefined) result.failureRequestId = requiredId(data.failureRequestId, 'failureRequestId');
  if (result.failureRequestId && !result.emergency) {
    throw new HttpsError('invalid-argument', 'failureRequestId is only valid for an emergency jump.');
  }
  return result;
}

export function requireFailedJumpAdjudicationRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedRevision?: unknown;
  failureRequestId?: unknown;
  destination?: unknown;
  consequence?: unknown;
}): {
  sessionId: string; instanceId: string; requestId: string; expectedRevision: number;
  failureRequestId: string; destination?: string;
  consequence: 'nothing-happens' | 'full-d6-damage' | 'half-d6-damage' | 'wrong-location' |
    'wrong-location-full-d6-damage' | 'wrong-location-half-d6-damage';
} {
  const consequences = [
    'nothing-happens', 'full-d6-damage', 'half-d6-damage', 'wrong-location',
    'wrong-location-full-d6-damage', 'wrong-location-half-d6-damage',
  ] as const;
  if (!consequences.includes(data.consequence as typeof consequences[number])) {
    throw new HttpsError('invalid-argument', 'Choose a documented failed-jump consequence before adjudicating.');
  }
  const consequence = data.consequence as typeof consequences[number];
  let destination: string | undefined;
  if (data.destination !== undefined) {
    destination = requiredText(data.destination, 'destination', 4);
    if (!/^\d{4}$/.test(destination)) {
      throw new HttpsError('invalid-argument', 'destination must be exactly four digits.');
    }
  }
  if (consequence !== 'nothing-happens' && destination === undefined) {
    throw new HttpsError('invalid-argument', 'A printed destination is required for a jump consequence.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedRevision: data.expectedRevision as number,
    failureRequestId: requiredId(data.failureRequestId, 'failureRequestId'),
    ...(destination === undefined ? {} : { destination }),
    consequence,
  };
}

export function requireJumpFailureListRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
}): { sessionId: string; instanceId: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
  };
}

export function requireShipConsoleLockRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  instanceId?: unknown;
  locked?: unknown;
}): { sessionId: string; shipId: string; instanceId?: string; locked: boolean } {
  if (typeof data.locked !== 'boolean') {
    throw new HttpsError('invalid-argument', 'locked must be boolean.');
  }
  const result: { sessionId: string; shipId: string; instanceId?: string; locked: boolean } = {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    locked: data.locked,
  };
  if (data.instanceId !== undefined) result.instanceId = requiredId(data.instanceId, 'instanceId');
  return result;
}

export function requireShipCounterRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  resourceId?: unknown;
  delta?: unknown;
  instanceId?: unknown;
}): {
  sessionId: string; shipId: string; resourceId: ResourceId; delta: -1 | 1; instanceId?: string;
} {
  const resourceId = requiredId(data.resourceId, 'resourceId');
  if (!(RESOURCE_IDS as readonly string[]).includes(resourceId)) {
    throw new HttpsError('invalid-argument', 'Unknown resource.');
  }
  if (data.delta !== -1 && data.delta !== 1) {
    throw new HttpsError('invalid-argument', 'delta must be -1 or 1.');
  }
  const result: {
    sessionId: string; shipId: string; resourceId: ResourceId; delta: -1 | 1;
    instanceId?: string;
  } = {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    resourceId: resourceId as ResourceId,
    delta: data.delta,
  };
  if (data.instanceId !== undefined) result.instanceId = requiredId(data.instanceId, 'instanceId');
  return result;
}

export function requireFighterWingCountRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  wingId?: unknown;
  count?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  wingId: FighterWingId;
  count: number;
  expectedRevision: number;
} {
  if (!(FIGHTER_WING_IDS as readonly string[]).includes(data.wingId as string)) {
    throw new HttpsError('invalid-argument', 'Unknown fighter wing.');
  }
  if (!Number.isSafeInteger(data.count) || (data.count as number) < 0 || (data.count as number) > 6) {
    throw new HttpsError('invalid-argument', 'count must be an integer from 0 through 6.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    wingId: data.wingId as FighterWingId,
    count: data.count as number,
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireFighterBuildRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  wingId?: unknown;
  expectedRevision?: unknown;
}): {
  sessionId: string;
  instanceId?: string;
  requestId: string;
  wingId: FighterWingId;
  expectedRevision: number;
} {
  if (!(FIGHTER_WING_IDS as readonly string[]).includes(data.wingId as string)) {
    throw new HttpsError('invalid-argument', 'Unknown fighter wing.');
  }
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    ...(data.instanceId === undefined ? {} : { instanceId: requiredId(data.instanceId, 'instanceId') }),
    requestId: requiredId(data.requestId, 'requestId'),
    wingId: data.wingId as FighterWingId,
    expectedRevision: data.expectedRevision as number,
  };
}

export type ShipCounterStep = -1 | 1;

export type ShipCounterBatchRequest = {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly shipId: string;
  readonly counter: 'resource';
  readonly resourceId: ResourceId;
  readonly steps: readonly ShipCounterStep[];
  readonly publicNote?: string;
} | {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly shipId: string;
  readonly counter: 'unrest' | 'population';
  readonly steps: readonly ShipCounterStep[];
  readonly publicNote?: string;
};

/** Validates a small, ordered command run from the GM counter controls. */
export function requireShipCounterBatchRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  shipId?: unknown;
  counter?: unknown;
  resourceId?: unknown;
  steps?: unknown;
  publicNote?: unknown;
}): ShipCounterBatchRequest {
  const rawCounter = requiredText(data.counter, 'counter', 16);
  if (!(['resource', 'unrest', 'population'] as readonly string[]).includes(rawCounter)) {
    throw new HttpsError('invalid-argument', 'Unknown counter.');
  }
  const counter = rawCounter as ShipCounterBatchRequest['counter'];
  if (!Array.isArray(data.steps) || data.steps.length === 0 || data.steps.length > 12 ||
    data.steps.some((step) => step !== -1 && step !== 1)) {
    throw new HttpsError('invalid-argument', 'steps must contain one to twelve -1 or 1 values.');
  }
  // #620: an optional public note the facilitator writes for the ruled ship's crew.
  const publicNote = data.publicNote === undefined ? undefined
    : typeof data.publicNote === 'string' ? data.publicNote.trim() : '';
  if (publicNote !== undefined && (publicNote.length === 0 || publicNote.length > COUNTER_RULING_NOTE_MAX_LENGTH)) {
    throw new HttpsError('invalid-argument',
      `publicNote must be 1 to ${COUNTER_RULING_NOTE_MAX_LENGTH} characters of text.`);
  }
  const base = {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    shipId: requiredId(data.shipId, 'shipId'),
    steps: [...data.steps] as ShipCounterStep[],
    ...(publicNote !== undefined ? { publicNote } : {}),
  };
  if (counter === 'resource') {
    const resourceId = requiredId(data.resourceId, 'resourceId');
    if (!(RESOURCE_IDS as readonly string[]).includes(resourceId)) {
      throw new HttpsError('invalid-argument', 'Unknown resource.');
    }
    return { ...base, counter, resourceId: resourceId as ResourceId };
  }
  if (data.resourceId !== undefined) {
    throw new HttpsError('invalid-argument', 'Only resource batches may include resourceId.');
  }
  return { ...base, counter };
}

export function requireShipUnrestRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  delta?: unknown;
  instanceId?: unknown;
}): { sessionId: string; shipId: string; delta: -1 | 1; instanceId?: string } {
  if (data.delta !== -1 && data.delta !== 1) {
    throw new HttpsError('invalid-argument', 'delta must be -1 or 1.');
  }
  const result: { sessionId: string; shipId: string; delta: -1 | 1; instanceId?: string } = {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    delta: data.delta,
  };
  if (data.instanceId !== undefined) result.instanceId = requiredId(data.instanceId, 'instanceId');
  return result;
}

export function requireUnrestDismissalRequest(data: {
  sessionId?: unknown;
  shipId?: unknown;
  instanceId?: unknown;
}): { sessionId: string; shipId: string; instanceId: string } {
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    shipId: requiredId(data.shipId, 'shipId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
  };
}

export function requireWolfAssignmentRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  count?: unknown;
}): { sessionId: string; instanceId: string; count: 1 | 2 } {
  if (data.count !== 1 && data.count !== 2) {
    throw new HttpsError('invalid-argument', 'count must be one or two.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    count: data.count,
  };
}

export function requireManualWolfAssignmentRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  roleIds?: unknown;
}): { sessionId: string; instanceId: string; roleIds: string[] } {
  if (!Array.isArray(data.roleIds) || data.roleIds.length < 1 || data.roleIds.length > 2) {
    throw new HttpsError('invalid-argument', 'Choose one or two wolves.');
  }
  const roleIds = data.roleIds.map((roleId) => requiredId(roleId, 'roleId'));
  if (
    new Set(roleIds).size !== roleIds.length ||
    roleIds.some((roleId) => !(WOLF_ROLE_IDS as readonly string[]).includes(roleId))
  ) {
    throw new HttpsError('invalid-argument', 'Unknown or duplicate wolf role.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    roleIds,
  };
}

export function requireActiveRoleSettingRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  roleId?: unknown;
  enabled?: unknown;
}): { sessionId: string; instanceId: string; roleId: string; enabled: boolean } {
  const roleId = requiredId(data.roleId, 'roleId');
  if (!(ROLE_IDS as readonly string[]).includes(roleId)) {
    throw new HttpsError('invalid-argument', 'Unknown role.');
  }
  if (typeof data.enabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'enabled must be boolean.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    roleId,
    enabled: data.enabled,
  };
}

/** A GM sends the whole roster only after locally reviewing its draft. */
export function requireRoleConfigurationRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  activeRoleIds?: unknown;
}): { sessionId: string; instanceId: string; activeRoleIds: string[] } {
  if (!Array.isArray(data.activeRoleIds) || data.activeRoleIds.length > ROLE_IDS.length) {
    throw new HttpsError('invalid-argument', 'activeRoleIds must be a bounded role list.');
  }
  const activeRoleIds = data.activeRoleIds.map((roleId) => requiredId(roleId, 'activeRoleId'));
  if (
    new Set(activeRoleIds).size !== activeRoleIds.length ||
    activeRoleIds.some((roleId) => !(ROLE_IDS as readonly string[]).includes(roleId))
  ) {
    throw new HttpsError('invalid-argument', 'Unknown or duplicate active role.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    activeRoleIds,
  };
}

export function requireRolePresetRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  playerCount?: unknown;
}): { sessionId: string; instanceId: string; playerCount: number } {
  if (
    typeof data.playerCount !== 'number' || !Number.isInteger(data.playerCount) ||
    !SUPPORTED_PLAYER_COUNTS.includes(data.playerCount as typeof SUPPORTED_PLAYER_COUNTS[number])
  ) {
    throw new HttpsError('invalid-argument', 'playerCount must be one of the supported core counts from 8 through 20.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    playerCount: data.playerCount,
  };
}

export function requireSetupConfirmationRequest(data: {
  sessionId?: unknown;
  instanceId?: unknown;
  requestId?: unknown;
  expectedSetupRevision?: unknown;
  setup?: unknown;
  playerCount?: unknown;
  chartId?: unknown;
  lockChart?: unknown;
  expansion?: unknown;
  turnLimit?: unknown;
  dioneEnabled?: unknown;
  capybaraEnabled?: unknown;
  universalArbourEnabled?: unknown;
  wolfCultEnabled?: unknown;
  activeRoleIds?: unknown;
}): {
  sessionId: string;
  instanceId: string;
  requestId: string;
  expectedSetupRevision: number;
  configuration: SessionConfiguration;
  lockChart: boolean;
  activeRoleIds: string[];
} {
  if (!Number.isSafeInteger(data.expectedSetupRevision) || (data.expectedSetupRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedSetupRevision must be a non-negative integer.');
  }
  const nested = typeof data.setup === 'object' && data.setup !== null && !Array.isArray(data.setup)
    ? data.setup as Record<string, unknown>
    : {};
  const input = { ...data, ...nested };
  if (input.lockChart !== undefined && typeof input.lockChart !== 'boolean') {
    throw new HttpsError('invalid-argument', 'lockChart must be a boolean.');
  }
  let configuration: SessionConfiguration;
  try {
    configuration = normalizeSessionConfiguration(input);
  } catch (error) {
    throw new HttpsError(
      'invalid-argument',
      error instanceof Error ? error.message : 'Invalid setup configuration.',
    );
  }
  const activeRoleIds = input.activeRoleIds === undefined
    ? [...recommendedRoleIds(configuration.playerCount)]
    : input.activeRoleIds;
  if (!Array.isArray(activeRoleIds) || activeRoleIds.some((roleId) => typeof roleId !== 'string')) {
    throw new HttpsError('invalid-argument', 'activeRoleIds must be an ordered role list.');
  }
  const printed = recommendedRoleIds(configuration.playerCount);
  if (activeRoleIds.length !== printed.length || activeRoleIds.some((roleId, index) => roleId !== printed[index])) {
    throw commandError(
      'failed-precondition',
      'The setup role order must match the printed player-count roster.',
      'malformed-input',
    );
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    instanceId: requiredId(data.instanceId, 'instanceId'),
    requestId: requiredId(data.requestId, 'requestId'),
    expectedSetupRevision: data.expectedSetupRevision as number,
    configuration,
    lockChart: input.lockChart === true,
    activeRoleIds: [...activeRoleIds],
  };
}

export function requirePressDispatchRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  text?: unknown;
  expectedRevision?: unknown;
}): { sessionId: string; requestId?: string; text: string; expectedRevision: number } {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    ...(data.requestId === undefined ? {} : { requestId: requiredId(data.requestId, 'requestId') }),
    text: requiredText(data.text, 'text', 220),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requirePressDispatchDismissalRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  dispatchId?: unknown;
  expectedRevision?: unknown;
}): { sessionId: string; requestId?: string; dispatchId: string; expectedRevision: number } {
  if (!Number.isSafeInteger(data.expectedRevision) || (data.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  return {
    sessionId: requiredId(data.sessionId, 'sessionId'),
    ...(data.requestId === undefined ? {} : { requestId: requiredId(data.requestId, 'requestId') }),
    dispatchId: requiredId(data.dispatchId, 'dispatchId'),
    expectedRevision: data.expectedRevision as number,
  };
}

export function requireDiceRequest(data: {
  sessionId?: unknown;
  requestId?: unknown;
  sides?: unknown;
  count?: unknown;
}): { sessionId: string; requestId: string; sides: number; count: number } {
  const { sides, count } = data;
  const sessionId = requiredId(data.sessionId, 'sessionId');
  // The request id binds an exact retry to its committed roll.
  const requestId = requiredId(data.requestId, 'requestId');
  if (typeof sides !== 'number' || !Number.isInteger(sides) || sides < 2 || sides > 1000) {
    throw new HttpsError('invalid-argument', 'sides must be 2..1000.');
  }
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 50) {
    throw new HttpsError('invalid-argument', 'count must be 1..50.');
  }
  return { sessionId, requestId, sides, count };
}
