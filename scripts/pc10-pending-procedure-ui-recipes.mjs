import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { renderedParagraphStartsWith } from './pc10-source-population-alert-consumer.mjs';
import { observeUiReceipt } from './pc10-browser-ui-receipt.mjs';
import { CORE_CRAFT_PROCEDURES, GM_RULING_COUNTER_PROCEDURES,
  createGmSourceAlertWitness, gmSourceAlertWitnessMatches,
  resolveCurrentPrintedOwnerActor } from './pc10-pending-procedure-ui-proof.mjs';
import { sameActionReceipt } from './pc10-specialist-gameplay.mjs';
import { observeLifecycleActor, inspectLifecycleObserverMount, recordLifecycleAffordance } from './pc10-member-gm-lifecycle-ui-proof.mjs';
import { assertOriginalActor, assertLateReplyAuthority } from './pc10-member-gm-lifecycle-contracts.mjs';

const RESOURCE_COSTS = Object.freeze({ food: 6, water: 6, ore: 6, fuel: 6, materials: 3 });
const ARRIVAL_RESOURCE_IDS = Object.freeze(['ore', 'fuel', 'food', 'water', 'materials', 'securityTeams', 'scrap']);
const SHIP_FOR_ROLE = Object.freeze({
  'quellon-explorer': 'quellon', 'icebreaker-miner': 'icebreaker',
  'icebreaker-engineer': 'icebreaker', 'refinery-124-engineer': 'refinery-124',
  'capybara-captain': 'capybara', 'dione-engineer': 'dione',
  'admiral': 'aegis', 'gm': 'aegis',
});
const REPAIR_PANELS = Object.freeze({
  repairConsolesFromAlly: 'Ally console repair',
  repairConsolesFromBlacksmith: 'Blacksmith console repair',
  repairConsolesFromChacau: 'Chacau console repair',
  repairConsolesFromMacaw: 'Macaw console repair',
  repairConsolesFromPhilia: 'Philia console repair',
});
const UNVERIFIABLE_GM_CHOICES = new Set([
  'setFacilitatorResponsibility', 'setGmControlsLocked', 'setCandidatePlanCheckpoint',
]);
const UNVERIFIABLE_GM_CHOICE_REASON = 'requires an explicit live GM-authored choice and a source receipt not safely verifiable by this finite recipe';
/** An unverifiable choice whose blocker is known more exactly than the shared reason (#672). */
const UNVERIFIABLE_GM_CHOICE_REASONS = Object.freeze({
  setFacilitatorResponsibility: 'casting window only, and the on-setup scenario has a single GM, so no lane control mounts; ' +
    'native coverage in scripts/test-gm-facilitator-responsibility.emulator.mjs',
});
const CERTIFIED_GM_RECIPES = new Set(['setGmShipConsoleWriteGrant', 'setShipConsoleLock',
  'setFacilitatorCensusNote', 'authorFacilitatorRuleCall']);
const SOURCE_ALERT_TYPE_BY_ENDPOINT = Object.freeze({
  dismissPopulationAlert: 'population',
  dismissUnrestAlert: 'unrest',
});
const COUNTER_SOURCE_WAIT_ENDPOINTS = new Set(['applyShipCounterSteps']);
const MEMBER_SCOPE_SHUTTLE_COMMAND_ENDPOINTS = new Set(['evacuateShuttleSurvivorsCommand',
  'rechargeHostConsoleFromShuttle', 'transferShuttleCargoCommand']);
const GM_COUNTER_SHIP_NAMES = Object.freeze({ aegis: 'AEGIS', dione: 'Dione', icebreaker: 'Icebreaker',
  capybara: 'Capybara', shepherd: 'Shepherd', quellon: 'Quellon', 'refinery-124': 'Refinery 124' });
const GM_RESOURCE_COUNTER_BUTTON = /^(?:Increase|Decrease) (?:Strytium Ore|Strytium Fuel|Food|Water|Materials|Security Teams|Scrap)$/;
const GM_RESOURCE_COUNTER_IDS_BY_LABEL = Object.freeze({
  'Strytium Ore': 'ore', 'Strytium Fuel': 'fuel', Food: 'food', Water: 'water',
  Materials: 'materials', 'Security Teams': 'securityTeams', Scrap: 'scrap',
});
const GM_COUNTER_SELECTION_FIELDS = Object.freeze(['sessionId', 'instanceId', 'uidHash', 'claimedAt',
  'connectionGeneration', 'hydrationRevision', 'actorRoleId', 'phase', 'cycle', 'shipId', 'groupId',
  'groupLabel', 'resourceId', 'resourceLabel', 'step', 'beforeAmount', 'beforeVisibleAmount', 'beforeRevision']);
const GM_COUNTER_SELECTION_KEYS = Object.freeze(['kind', ...GM_COUNTER_SELECTION_FIELDS]);
const GM_COUNTER_REQUEST_KEYS = Object.freeze(['sessionId', 'instanceId', 'shipId', 'counter', 'steps',
  'requestId', 'expectedRevision', 'resourceId']);
const CURRENT_DOCUMENT_AUTHORITY_KEYS = Object.freeze(['sessionId', 'uidHash', 'groupId', 'roleId',
  'connectionGeneration', 'identityHydrationRevision', 'documentTimeOrigin', 'audienceHash', 'authorityHash',
  'shuttleAuthorized']);
const SHUTTLE_ORIGIN_AUTHORITY_KEYS = Object.freeze(['sessionId', 'uidHash', 'shuttleId', 'groupId', 'cycle',
  'controlRevision', 'sourceAuthority']);
const PRESS_DOCUMENT_AUTHORITY_KEYS = Object.freeze(['kind', 'sessionId', 'uidHash', 'groupId',
  'activeConsoleRoleId', 'assignedRoleId', 'connectionGeneration', 'identityHydrationRevision',
  'documentTimeOrigin', 'audienceHash', 'authorityHash', 'discoveryRevision',
  'discoveryVesselsHash', 'shuttleAuthorized']);
const PRESS_ORIGIN_AUTHORITY_KEYS = Object.freeze(['kind', 'sessionId', 'uidHash', 'shuttleId', 'groupId',
  'cycle', 'controlRevision', 'originShipId', 'sourceAuthority']);
const PRESS_DEPARTURE_WITNESS_KEYS = Object.freeze(['kind', 'status', 'endpoint', 'sessionId', 'roleId',
  'uidHash', 'shuttleId', 'groupId', 'cycle', 'controlRevision', 'originShipId', 'destinationShipId',
  'departureRequestId', 'requestedAt', 'sourceAuthority']);
const PRESS_TRANSIT_WITNESS_KEYS = Object.freeze(['kind', 'status', 'endpoint', 'sessionId', 'roleId',
  'uidHash', 'shuttleId', 'groupId', 'cycle', 'controlRevision', 'originShipId', 'destinationShipId',
  'departureRequestId', 'transitRequestId', 'transitRevision', 'requestedAt', 'departedAt', 'arrivesAt',
  'sourceAuthority']);
const PRESS_ARRIVAL_WITNESS_KEYS = Object.freeze(['kind', 'status', 'endpoint', 'sessionId', 'roleId',
  'uidHash', 'shuttleId', 'groupId', 'cycle', 'controlRevision', 'originShipId', 'departureRequestId',
  'transitRequestId', 'destinationShipId', 'transitRevision', 'requestedAt', 'departedAt', 'arrivesAt',
  'sourceAuthority']);
const PRESS_SHUTTLE_ID = 'snn-press-shuttle';
const SAFE_SHUTTLE_MOVEMENT_DIAGNOSTIC_CODES = new Set(['aborted', 'cancelled', 'deadline-exceeded',
  'failed-precondition', 'not-found', 'permission-denied', 'resource-exhausted', 'unauthenticated',
  'unavailable', 'unknown']);

function safeShuttleMovementDiagnosticCode(error) {
  const value = typeof error?.code === 'string' ? error.code.replace(/^firestore\//, '') : '';
  return SAFE_SHUTTLE_MOVEMENT_DIAGNOSTIC_CODES.has(value) ? value : null;
}

function shuttlePrepareSourceDiagnostic(context, preparedPlan, { originGuardPassed = null,
  movementRead = 'not-read', movementReadErrorCode = null, movementWitnessPresent = false,
  movementWitnessMatchesTransitionBefore = null } = {}) {
  if (context.shuttleSourceDiagnosticOnly !== true) return {};
  const reason = typeof preparedPlan?.reason === 'string' &&
    /^[A-Za-z][A-Za-z .,'-]{0,180}$/.test(preparedPlan.reason) ? preparedPlan.reason : null;
  return { sourceDiagnosticOnly: {
    kind: 'pc10-shuttle-prepare-diagnostic-v1', zeroCredit: true,
    preparedPlanOffered: preparedPlan?.offered === true,
    preparedPlanReasonPresent: typeof preparedPlan?.reason === 'string',
    preparedPlanReason: reason,
    transitionBeforePresent: Object.hasOwn(preparedPlan ?? {}, 'transitionBefore'),
    originGuardPassed,
    secondMovementRead: movementRead,
    movementReadErrorCode: SAFE_SHUTTLE_MOVEMENT_DIAGNOSTIC_CODES.has(movementReadErrorCode)
      ? movementReadErrorCode : null,
    movementWitnessPresent,
    movementWitnessMatchesTransitionBefore,
  } };
}

function isRevision(value) { return Number.isSafeInteger(value) && value >= 0; }
function hashUid(uid) { return typeof uid === 'string' && uid ? createHash('sha256').update(uid).digest('hex').slice(0, 16) : null; }
function proofHash(value) { return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 20); }
function exactKeys(value, keys) { return value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key)); }

function validCurrentDocumentAuthority(value, { sessionId, uidHash, groupId, roleId, shuttleId } = {}) {
  return exactKeys(value, CURRENT_DOCUMENT_AUTHORITY_KEYS) && value.sessionId === sessionId &&
    value.uidHash === uidHash && /^[0-9a-f]{16}$/.test(value.uidHash ?? '') && value.groupId === groupId &&
    typeof value.roleId === 'string' && value.roleId === roleId &&
    Number.isSafeInteger(value.connectionGeneration) && value.connectionGeneration >= 1 &&
    Number.isSafeInteger(value.identityHydrationRevision) && value.identityHydrationRevision >= 1 &&
    Number.isFinite(value.documentTimeOrigin) && value.documentTimeOrigin > 0 &&
    /^[0-9a-f]{64}$/.test(value.audienceHash ?? '') && /^[0-9a-f]{64}$/.test(value.authorityHash ?? '') &&
    value.shuttleAuthorized === true && typeof shuttleId === 'string' && shuttleId.length > 0;
}

function sameCurrentDocumentAuthority(left, right) {
  return exactKeys(left, CURRENT_DOCUMENT_AUTHORITY_KEYS) && exactKeys(right, CURRENT_DOCUMENT_AUTHORITY_KEYS) &&
    CURRENT_DOCUMENT_AUTHORITY_KEYS.every(key => left[key] === right[key]);
}

function currentPrintedOwnerControlMatches(state, actor, expected) {
  const control = state?.shuttleControl?.[expected?.shuttleId];
  const groupId = currentMemberShuttleCommandGroupId(state, { sessionId: expected?.sessionId,
    uidHash: expected?.uidHash, roleId: expected?.roleId, shuttleId: expected?.shuttleId });
  return expected?.shuttleId !== PRESS_SHUTTLE_ID && liveState(state, expected?.sessionId) &&
    state.phase === 'active' && state.cycle === expected.cycle &&
    actor?.sameActor === true && actor.sessionId === expected.sessionId && actor.uidHash === expected.uidHash &&
    actor.profileRoleId === expected.roleId && actor.activeConsoleRoleId === expected.roleId &&
    actor.assignedRoleId === expected.roleId &&
    actor.connection === 'live' && actor.freshness === 'server' &&
    validCurrentDocumentAuthority(state.currentDocumentAuthority, { sessionId: expected.sessionId,
      uidHash: expected.uidHash, roleId: expected.roleId, groupId: expected.groupId,
      shuttleId: expected.shuttleId }) &&
    sameCurrentDocumentAuthority(state.currentDocumentAuthority, expected.sourceAuthority) &&
    groupId === expected.groupId &&
    control?.shuttleId === expected.shuttleId && control.ownerRoleId === expected.roleId &&
    hashUid(control.ownerUid) === expected.controlOwnerUidHash &&
    hashUid(control.holderUid) === expected.controlHolderUidHash &&
    control.revision === expected.controlRevision;
}

function validPressDocumentAuthority(value, expected = {}) {
  return exactKeys(value, PRESS_DOCUMENT_AUTHORITY_KEYS) && value.kind === 'press-shuttle-current-document' &&
    value.sessionId === expected.sessionId && typeof value.sessionId === 'string' &&
    value.uidHash === expected.uidHash && /^[0-9a-f]{16}$/.test(value.uidHash ?? '') &&
    value.groupId === expected.groupId && typeof value.groupId === 'string' && value.groupId.length > 0 &&
    value.activeConsoleRoleId === 'press-officer' && value.assignedRoleId === null &&
    Number.isSafeInteger(value.connectionGeneration) && value.connectionGeneration >= 1 &&
    Number.isSafeInteger(value.identityHydrationRevision) && value.identityHydrationRevision >= 1 &&
    Number.isFinite(value.documentTimeOrigin) && value.documentTimeOrigin > 0 &&
    /^[0-9a-f]{64}$/.test(value.audienceHash ?? '') && /^[0-9a-f]{64}$/.test(value.authorityHash ?? '') &&
    Number.isSafeInteger(value.discoveryRevision) && value.discoveryRevision >= 0 &&
    /^[0-9a-f]{64}$/.test(value.discoveryVesselsHash ?? '') && value.shuttleAuthorized === true;
}

function samePressDocumentAuthority(left, right) {
  return exactKeys(left, PRESS_DOCUMENT_AUTHORITY_KEYS) && exactKeys(right, PRESS_DOCUMENT_AUTHORITY_KEYS) &&
    PRESS_DOCUMENT_AUTHORITY_KEYS.every(key => left[key] === right[key]);
}

function validPressOriginAuthority(origin, expected = {}) {
  return exactKeys(origin, PRESS_ORIGIN_AUTHORITY_KEYS) && origin.kind === 'press-shuttle-origin' &&
    origin.sessionId === expected.sessionId && origin.uidHash === expected.uidHash &&
    /^[0-9a-f]{16}$/.test(origin.uidHash ?? '') && origin.shuttleId === PRESS_SHUTTLE_ID &&
    origin.shuttleId === expected.shuttleId && origin.groupId === expected.groupId &&
    typeof origin.groupId === 'string' && origin.groupId.length > 0 && origin.cycle === expected.cycle &&
    Number.isSafeInteger(origin.cycle) && origin.cycle >= 1 &&
    origin.controlRevision === expected.controlRevision && Number.isSafeInteger(origin.controlRevision) &&
    origin.controlRevision >= 0 && typeof origin.originShipId === 'string' && origin.originShipId.length > 0 &&
    (!expected.sourceAuthority || samePressDocumentAuthority(origin.sourceAuthority, expected.sourceAuthority)) &&
    validPressDocumentAuthority(origin.sourceAuthority, { sessionId: origin.sessionId, uidHash: origin.uidHash,
      groupId: origin.groupId });
}

function samePressOriginAuthority(left, right) {
  return validPressOriginAuthority(left, { sessionId: right?.sessionId, uidHash: right?.uidHash,
    shuttleId: right?.shuttleId, groupId: right?.groupId, cycle: right?.cycle,
    controlRevision: right?.controlRevision }) && validPressOriginAuthority(right, {
    sessionId: left.sessionId, uidHash: left.uidHash, shuttleId: left.shuttleId, groupId: left.groupId,
    cycle: left.cycle, controlRevision: left.controlRevision }) && left.originShipId === right.originShipId &&
    samePressDocumentAuthority(left.sourceAuthority, right.sourceAuthority);
}

function validPressArrivalWitness(witness) {
  return exactKeys(witness, PRESS_ARRIVAL_WITNESS_KEYS) && witness.kind === 'press-shuttle-arrival-witness' &&
    witness.status === 'completed' && witness.endpoint === 'retargetShuttleTransit' &&
    witness.sessionId === witness.sourceAuthority?.sessionId && witness.roleId === 'press-officer' &&
    witness.uidHash === witness.sourceAuthority?.uidHash && witness.shuttleId === PRESS_SHUTTLE_ID &&
    witness.groupId === witness.sourceAuthority?.groupId && Number.isSafeInteger(witness.cycle) && witness.cycle >= 1 &&
    Number.isSafeInteger(witness.controlRevision) && witness.controlRevision >= 0 &&
    typeof witness.originShipId === 'string' && witness.originShipId.length > 0 &&
    typeof witness.departureRequestId === 'string' && witness.departureRequestId.length > 0 &&
    typeof witness.transitRequestId === 'string' && witness.transitRequestId.length > 0 &&
    typeof witness.destinationShipId === 'string' && witness.destinationShipId.length > 0 &&
    Number.isSafeInteger(witness.transitRevision) && witness.transitRevision >= 1 &&
    typeof witness.requestedAt === 'string' && typeof witness.departedAt === 'string' &&
    typeof witness.arrivesAt === 'string' && [witness.requestedAt, witness.departedAt, witness.arrivesAt]
      .every(value => Number.isFinite(Date.parse(value))) &&
    Date.parse(witness.requestedAt) <= Date.parse(witness.departedAt) &&
    Date.parse(witness.arrivesAt) - Date.parse(witness.departedAt) === 60_000 &&
    validPressDocumentAuthority(witness.sourceAuthority, { sessionId: witness.sessionId,
      uidHash: witness.uidHash, groupId: witness.groupId });
}

function pressOriginFromArrivalWitness(witness) {
  if (!validPressArrivalWitness(witness)) return null;
  return { kind: 'press-shuttle-origin', sessionId: witness.sessionId, uidHash: witness.uidHash,
    shuttleId: witness.shuttleId, groupId: witness.groupId, cycle: witness.cycle,
    controlRevision: witness.controlRevision, originShipId: witness.originShipId,
    sourceAuthority: witness.sourceAuthority };
}

function validShuttleOriginAuthority(origin, expected = {}) {
  return exactKeys(origin, SHUTTLE_ORIGIN_AUTHORITY_KEYS) && origin.sessionId === expected.sessionId &&
    origin.uidHash === expected.uidHash && /^[0-9a-f]{16}$/.test(origin.uidHash ?? '') &&
    origin.shuttleId === expected.shuttleId && typeof origin.shuttleId === 'string' && origin.shuttleId.length > 0 &&
    origin.groupId === expected.groupId && typeof origin.groupId === 'string' && origin.groupId.length > 0 &&
    origin.cycle === expected.cycle && Number.isSafeInteger(origin.cycle) && origin.cycle >= 1 &&
    origin.controlRevision === expected.controlRevision && Number.isSafeInteger(origin.controlRevision) &&
    origin.controlRevision >= 0 && validCurrentDocumentAuthority(origin.sourceAuthority, {
      sessionId: origin.sessionId, uidHash: origin.uidHash, groupId: origin.groupId,
      roleId: expected.roleId, shuttleId: origin.shuttleId,
    });
}

function shuttleOriginAuthorityMatches(origin, state, expected, shuttleId) {
  const control = state?.shuttleControl?.[shuttleId];
  return validShuttleOriginAuthority(origin, { ...expected, shuttleId }) &&
    state?.sessionId === origin.sessionId && state?.cycle === origin.cycle && state?.phase === 'active' &&
    state?.holderGroupId === origin.groupId && state?.live === true &&
    control?.shuttleId === shuttleId && hashUid(control?.holderUid) === origin.uidHash &&
    control?.revision === origin.controlRevision &&
    sameCurrentDocumentAuthority(state?.currentDocumentAuthority, origin.sourceAuthority);
}

function authoritySha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function validPressGroupAuthority(value, origin) {
  const keys = ['groupId', 'fleetGroupVesselIds', 'revision'];
  if (!exactKeys(value, keys) || value.groupId !== origin.groupId ||
      value.revision !== origin.sourceAuthority.discoveryRevision || !Array.isArray(value.fleetGroupVesselIds) ||
      value.fleetGroupVesselIds.length === 0 ||
      value.fleetGroupVesselIds.some(id => typeof id !== 'string' || !id) ||
      new Set(value.fleetGroupVesselIds).size !== value.fleetGroupVesselIds.length) return false;
  const sorted = [...value.fleetGroupVesselIds].sort();
  return JSON.stringify(sorted) === JSON.stringify(value.fleetGroupVesselIds) &&
    authoritySha256(sorted) === origin.sourceAuthority.discoveryVesselsHash &&
    authoritySha256({ groupId: origin.groupId, vesselIds: [], craftIds: [PRESS_SHUTTLE_ID] }) ===
      origin.sourceAuthority.audienceHash;
}

function pressShuttleOriginAuthorityMatches(origin, state, expected) {
  const control = state?.shuttleControl?.[PRESS_SHUTTLE_ID];
  return validPressOriginAuthority(origin, { ...expected, shuttleId: PRESS_SHUTTLE_ID }) &&
    state?.live === true && state.sessionId === origin.sessionId && state.cycle === origin.cycle &&
    state.phase === 'active' && state.holderGroupId === origin.groupId && state.pressEnabled === true &&
    validPressDocumentAuthority(state.pressDocumentAuthority, { sessionId: origin.sessionId,
      uidHash: origin.uidHash, groupId: origin.groupId }) &&
    samePressDocumentAuthority(state.pressDocumentAuthority, origin.sourceAuthority) &&
    validPressGroupAuthority(state.pressGroupAuthority, origin) &&
    state.pressGroupAuthority.fleetGroupVesselIds.includes(origin.originShipId) &&
    state.activeVesselIds?.includes(origin.originShipId) === true &&
    control?.shuttleId === PRESS_SHUTTLE_ID && control.ownerRoleId === 'press-officer' &&
    hashUid(control.holderUid) === origin.uidHash && control.revision === origin.controlRevision;
}

function pressDestinationIsCurrentGroupMember(state, origin, destinationShipId) {
  return typeof destinationShipId === 'string' && destinationShipId.length > 0 &&
    destinationShipId !== origin.originShipId &&
    validPressGroupAuthority(state?.pressGroupAuthority, origin) &&
    state.pressGroupAuthority.fleetGroupVesselIds.includes(destinationShipId) &&
    state.activeVesselIds?.includes(destinationShipId) === true;
}

function samePressGroupAuthority(left, right) {
  return exactKeys(left, ['groupId', 'fleetGroupVesselIds', 'revision']) &&
    exactKeys(right, ['groupId', 'fleetGroupVesselIds', 'revision']) &&
    left.groupId === right.groupId && left.revision === right.revision &&
    JSON.stringify(left.fleetGroupVesselIds) === JSON.stringify(right.fleetGroupVesselIds);
}

function pressDockingWitness(state) {
  const rows = state?.shuttleDockings?.filter(row => row.shuttleId === PRESS_SHUTTLE_ID) ?? [];
  return { kind: 'press-shuttle-docking', shuttleId: PRESS_SHUTTLE_ID, dockingCount: rows.length,
    originShipId: rows.length === 1 ? rows[0].shipId : null };
}

function pressActiveVesselIds(state) {
  const rows = state?.activeVesselIds;
  if (!Array.isArray(rows) || rows.some(id => typeof id !== 'string' || !id) || new Set(rows).size !== rows.length) return null;
  return [...rows].sort();
}

function validPressDepartureWitness(witness, origin, destinationShipId) {
  return exactKeys(witness, PRESS_DEPARTURE_WITNESS_KEYS) && witness.kind === 'press-shuttle-departure-witness' &&
    witness.status === 'completed' && witness.endpoint === 'requestShuttleDeparture' &&
    witness.sessionId === origin.sessionId && witness.roleId === 'press-officer' &&
    witness.uidHash === origin.uidHash && witness.shuttleId === PRESS_SHUTTLE_ID &&
    witness.groupId === origin.groupId && witness.cycle === origin.cycle &&
    witness.controlRevision === origin.controlRevision && witness.originShipId === origin.originShipId &&
    witness.destinationShipId === destinationShipId && typeof witness.departureRequestId === 'string' &&
    witness.departureRequestId.length > 0 && typeof witness.requestedAt === 'string' &&
    Number.isFinite(Date.parse(witness.requestedAt)) &&
    samePressDocumentAuthority(witness.sourceAuthority, origin.sourceAuthority);
}

function validPressTransitWitness(witness, origin, departureWitness, destinationShipId) {
  return exactKeys(witness, PRESS_TRANSIT_WITNESS_KEYS) && witness.kind === 'press-shuttle-transit-witness' &&
    witness.status === 'completed' && witness.endpoint === 'beginShuttleTransit' &&
    witness.sessionId === origin.sessionId && witness.roleId === 'press-officer' &&
    witness.uidHash === origin.uidHash && witness.shuttleId === PRESS_SHUTTLE_ID &&
    witness.groupId === origin.groupId && witness.cycle === origin.cycle &&
    witness.controlRevision === origin.controlRevision && witness.originShipId === origin.originShipId &&
    witness.destinationShipId === destinationShipId &&
    witness.departureRequestId === departureWitness.departureRequestId &&
    typeof witness.transitRequestId === 'string' && witness.transitRequestId.length > 0 &&
    Number.isSafeInteger(witness.transitRevision) && witness.transitRevision >= 1 &&
    witness.requestedAt === departureWitness.requestedAt && typeof witness.departedAt === 'string' &&
    typeof witness.arrivesAt === 'string' && Number.isFinite(Date.parse(witness.departedAt)) &&
    Number.isFinite(Date.parse(witness.arrivesAt)) &&
    Date.parse(witness.arrivesAt) - Date.parse(witness.departedAt) === 60_000 &&
    Date.parse(witness.requestedAt) <= Date.parse(witness.departedAt) &&
    samePressDocumentAuthority(witness.sourceAuthority, origin.sourceAuthority);
}

/** Select an actual option that is both offered and enabled under its current budget. */
export function chooseOfferedAffordableOption(options, budget) {
  if (!Array.isArray(options) || !Number.isFinite(budget) || budget < 0) return null;
  const eligible = options.filter(option => option && option.offered === true && option.enabled === true &&
    typeof option.value === 'string' && option.value && Number.isFinite(option.cost) && option.cost >= 0 && option.cost <= budget);
  eligible.sort((left, right) => left.cost - right.cost || left.value.localeCompare(right.value));
  return eligible[0] ?? null;
}

export async function readActionState(surface, shuttleId, options = {}) {
  const diagnosticOnly = options?.diagnosticOnly === true;
  const input = { moduleUrl: surface.storeModuleUrl(), shuttleId };
  if (diagnosticOnly) input.diagnosticOnly = true;
  if (!diagnosticOnly && options?.confirmMemberProjection === true) input.confirmMemberProjection = true;
  return surface.page.evaluate(async ({ moduleUrl, shuttleId, diagnosticOnly = false, confirmMemberProjection = false }) => {
    const { useSessionStore } = await import(moduleUrl);
    if (confirmMemberProjection) {
      const { confirmCurrentMemberSessionProjection } = await import('/src/lib/firestore.ts');
      // Older inert reader fixtures have no active product feed. Their source
      // predicates still apply; the current product module always has this API.
      if (typeof confirmCurrentMemberSessionProjection === 'function') {
        const original = useSessionStore.getState();
        const sessionId = original.session?.id;
        const uid = original.me?.uid;
        if (!sessionId || !uid || !await confirmCurrentMemberSessionProjection(sessionId, uid)) return null;
      }
    }
    const current = useSessionStore.getState();
    const session = current.session;
    if (!session) return null;
    let currentDocumentAuthority;
    let currentMemberScope = null;
    let pressDocumentAuthority = null;
    let pressGroupAuthority = null;
    let sourceDiagnosticOnly = null;
    if (typeof shuttleId === 'string' && shuttleId) {
      currentDocumentAuthority = null;
      const me = current.me;
      const berth = session.currentActorBerthAuthority;
      const scope = session.memberSessionScope;
      const { auth } = await import('/src/lib/firebase.ts');
      const user = auth().currentUser;
      const berthKeys = ['sessionId', 'actorUid', 'groupId', 'role', 'connectionGeneration',
        'assignedRoleId', 'activeConsoleRoleId', 'replacementRoleId', 'replacementStatus', 'shipId'];
      const record = value => typeof value === 'object' && value !== null && !Array.isArray(value);
      const hashObject = async value => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      };
      const hashUid = async value => {
        if (typeof value !== 'string' || !value) return null;
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
      };
      const scopeKeys = ['groupId', 'vesselIds', 'craftIds'];
      const scopeValid = record(scope) && Object.keys(scope).length === scopeKeys.length &&
        Object.keys(scope).every(key => scopeKeys.includes(key)) && typeof scope.groupId === 'string' &&
        Array.isArray(scope.vesselIds) && scope.vesselIds.every(value => typeof value === 'string') &&
        Array.isArray(scope.craftIds) && scope.craftIds.every(value => typeof value === 'string');
      const berthValid = record(berth) && Object.keys(berth).length === berthKeys.length &&
        Object.keys(berth).every(key => berthKeys.includes(key));
      const generation = me?.connectionGeneration;
      const hydrationRevision = current.identityHydrationRevision;
      const documentTimeOrigin = globalThis.performance?.timeOrigin;
      const audience = scopeValid ? { groupId: scope.groupId,
        vesselIds: [...scope.vesselIds].sort(), craftIds: [...scope.craftIds].sort() } : null;
      const berthProjection = berthValid ? {
        sessionId: berth.sessionId, actorUid: berth.actorUid, groupId: berth.groupId, role: berth.role,
        connectionGeneration: berth.connectionGeneration, assignedRoleId: berth.assignedRoleId,
        activeConsoleRoleId: berth.activeConsoleRoleId, replacementRoleId: berth.replacementRoleId,
        replacementStatus: berth.replacementStatus, shipId: berth.shipId,
      } : null;
      const actorCurrent = !!user && !!me && berthValid && scopeValid &&
        current.connection === 'live' && current.sessionSnapshotFreshness === 'server' &&
        me.role === 'player' && me.connected === true && me.replacementStatus == null &&
        session.phase !== 'closed' && session.id === me.sessionId && session.id === berth.sessionId &&
        user.uid === me.uid && user.uid === berth.actorUid && berth.role === 'player' &&
        berth.replacementStatus === null && scope.groupId === berth.groupId && scope.groupId === me.fleetGroupId &&
        scope.vesselIds.includes(berth.shipId) && scope.craftIds.includes(shuttleId) &&
        Number.isSafeInteger(generation) && generation >= 1 && generation === berth.connectionGeneration &&
        Number.isSafeInteger(hydrationRevision) && hydrationRevision >= 1 &&
        Number.isFinite(documentTimeOrigin) && documentTimeOrigin > 0 &&
        me.activeConsoleRoleId === berth.activeConsoleRoleId && me.assignedRoleId === berth.assignedRoleId;
      if (actorCurrent) {
        const uidHash = await hashUid(user.uid);
        const audienceHash = await hashObject(audience);
        const authorityHash = await hashObject({ sessionId: session.id, authUid: user.uid, meUid: me.uid,
          connection: current.connection, freshness: current.sessionSnapshotFreshness, role: me.role,
          connected: me.connected, generation, hydrationRevision, documentTimeOrigin,
          audience, berth: berthProjection });
        currentDocumentAuthority = { sessionId: session.id, uidHash, groupId: scope.groupId,
          roleId: me.activeConsoleRoleId, connectionGeneration: generation,
          identityHydrationRevision: hydrationRevision, documentTimeOrigin,
          audienceHash, authorityHash, shuttleAuthorized: scope.craftIds.includes(shuttleId) };
        if (shuttleId !== 'snn-press-shuttle') currentMemberScope = {
          groupId: scope.groupId, vesselIds: [...scope.vesselIds], craftIds: [...scope.craftIds],
        };
      }
      if (shuttleId === 'snn-press-shuttle') {
        const discovery = session.playerDiscovery;
        const discoveryIds = discovery?.fleetGroupVesselIds;
        const control = session.shuttleControl?.[shuttleId];
        const pressScopeValid = scopeValid && scope.groupId === me?.fleetGroupId &&
          scope.vesselIds.length === 0 && scope.craftIds.length === 1 && scope.craftIds[0] === shuttleId;
      const discoveryValid = record(discovery) && discovery.groupId === scope?.groupId &&
        Number.isSafeInteger(discovery.revision) && discovery.revision >= 0 &&
        Array.isArray(discoveryIds) && discoveryIds.length > 0 &&
        discoveryIds.every(value => typeof value === 'string' && value.length > 0) &&
        new Set(discoveryIds).size === discoveryIds.length;
      const controlValid = record(control) && control.shuttleId === shuttleId &&
        control.ownerRoleId === 'press-officer' && control.holderUid === user?.uid &&
        Number.isSafeInteger(control.revision) && control.revision >= 0;
      const pressInputSnapshot = (snapshot, authUid) => {
        const value = snapshot?.session;
        const profile = snapshot?.me;
        const currentScope = value?.memberSessionScope;
        const currentDiscovery = value?.playerDiscovery;
        const currentControl = value?.shuttleControl?.[shuttleId];
        return {
          authUid: authUid ?? null, connection: snapshot?.connection ?? null,
          freshness: snapshot?.sessionSnapshotFreshness ?? null,
          hydrationRevision: snapshot?.identityHydrationRevision ?? null,
          sessionId: value?.id ?? null, phase: value?.phase ?? null,
          pressEnabled: value?.pressEnabled ?? null,
          role: profile?.role ?? null, profileSessionId: profile?.sessionId ?? null,
          profileUid: profile?.uid ?? null, connected: profile?.connected ?? null,
          replacementStatus: profile?.replacementStatus ?? null, fleetGroupId: profile?.fleetGroupId ?? null,
          activeConsoleRoleId: profile?.activeConsoleRoleId ?? null,
          assignedRoleId: profile?.assignedRoleId ?? null,
          connectionGeneration: profile?.connectionGeneration ?? null,
          scope: record(currentScope) ? { groupId: currentScope.groupId ?? null,
            vesselIds: Array.isArray(currentScope.vesselIds) ? [...currentScope.vesselIds] : null,
            craftIds: Array.isArray(currentScope.craftIds) ? [...currentScope.craftIds] : null } : null,
          discovery: record(currentDiscovery) ? { groupId: currentDiscovery.groupId ?? null,
            revision: currentDiscovery.revision ?? null,
            fleetGroupVesselIds: Array.isArray(currentDiscovery.fleetGroupVesselIds)
              ? [...currentDiscovery.fleetGroupVesselIds] : null } : null,
          control: record(currentControl) ? { shuttleId: currentControl.shuttleId ?? null,
            ownerRoleId: currentControl.ownerRoleId ?? null, holderUid: currentControl.holderUid ?? null,
            revision: currentControl.revision ?? null } : null,
          activeVesselIds: Array.isArray(value?.activeVesselIds) ? [...value.activeVesselIds] : null,
          dockings: Array.isArray(value?.shuttleDockings)
            ? value.shuttleDockings.filter(row => row?.shuttleId === shuttleId).map(row => ({
              shuttleId: row.shuttleId, shipId: row.shipId, dockedAt: row.dockedAt ?? null,
            })) : null,
          timeOrigin: globalThis.performance?.timeOrigin ?? null,
        };
      };
      const pressActorCurrent = !!user && !!me && pressScopeValid && discoveryValid && controlValid &&
          current.connection === 'live' && current.sessionSnapshotFreshness === 'server' &&
          me.role === 'player' && me.connected === true && me.replacementStatus == null &&
          session.phase !== 'closed' && session.id === me.sessionId && user.uid === me.uid &&
          me.activeConsoleRoleId === 'press-officer' && me.assignedRoleId === null &&
          scope.groupId === me.fleetGroupId && discovery.groupId === me.fleetGroupId &&
          session.pressEnabled !== false && Number.isSafeInteger(generation) && generation >= 1 &&
          Number.isSafeInteger(hydrationRevision) && hydrationRevision >= 1 &&
          Number.isFinite(documentTimeOrigin) && documentTimeOrigin > 0;
        if (diagnosticOnly) {
          const fieldState = (value, key) => {
            const present = record(value) && Object.hasOwn(value, key);
            return { present, isNull: present && value[key] === null };
          };
          const arrayFieldState = (value, key) => ({ ...fieldState(value, key),
            isArray: Array.isArray(value?.[key]) });
          sourceDiagnosticOnly = {
            kind: 'pc10-press-document-source-diagnostic-v1', zeroCredit: true,
            actorCurrent: pressActorCurrent,
            predicate: {
              userPresent: !!user, profilePresent: !!me, pressScopeValid, discoveryValid, controlValid,
              liveConnection: current.connection === 'live', serverSnapshot: current.sessionSnapshotFreshness === 'server',
              playerRole: me?.role === 'player', connected: me?.connected === true,
              replacementStatusNull: me?.replacementStatus == null, sessionNotClosed: session.phase !== 'closed',
              sessionMatchesProfile: session.id === me?.sessionId, authMatchesProfile: user?.uid === me?.uid,
              pressActiveRole: me?.activeConsoleRoleId === 'press-officer', unassigned: me?.assignedRoleId === null,
              scopeGroupMatchesProfile: scope?.groupId === me?.fleetGroupId,
              discoveryGroupMatchesProfile: discovery?.groupId === me?.fleetGroupId,
              pressEnabled: session.pressEnabled !== false,
              generationValid: Number.isSafeInteger(generation) && generation >= 1,
              hydrationRevisionValid: Number.isSafeInteger(hydrationRevision) && hydrationRevision >= 1,
              documentTimeOriginValid: Number.isFinite(documentTimeOrigin) && documentTimeOrigin > 0,
            },
            subpredicate: {
              scopeRecord: record(scope), scopeExactKeys: scopeValid,
              scopeGroupMatchesProfile: scope?.groupId === me?.fleetGroupId,
              pressVesselScopeEmpty: Array.isArray(scope?.vesselIds) && scope.vesselIds.length === 0,
              pressCraftScopeExact: Array.isArray(scope?.craftIds) && scope.craftIds.length === 1 &&
                scope.craftIds[0] === shuttleId,
              discoveryRecord: record(discovery), discoveryGroupMatchesScope: discovery?.groupId === scope?.groupId,
              discoveryRevisionValid: Number.isSafeInteger(discovery?.revision) && discovery.revision >= 0,
              discoveryVesselsNonempty: Array.isArray(discoveryIds) && discoveryIds.length > 0,
              discoveryVesselsValid: Array.isArray(discoveryIds) &&
                discoveryIds.every(value => typeof value === 'string' && value.length > 0),
              discoveryVesselsUnique: Array.isArray(discoveryIds) && new Set(discoveryIds).size === discoveryIds.length,
              controlRecord: record(control), controlCraftMatches: control?.shuttleId === shuttleId,
              controlOwnerRoleMatches: control?.ownerRoleId === 'press-officer',
              controlHolderMatchesAuth: control?.holderUid === user?.uid,
              controlRevisionValid: Number.isSafeInteger(control?.revision) && control.revision >= 0,
            },
            fields: {
              currentUser: { present: !!user, isNull: user === null },
              profile: fieldState(current, 'me'),
              currentActorBerthAuthority: fieldState(session, 'currentActorBerthAuthority'),
              memberSessionScope: { ...fieldState(session, 'memberSessionScope'),
                groupIdPresent: fieldState(scope, 'groupId').present,
                groupIdIsNull: fieldState(scope, 'groupId').isNull,
                vesselIdsPresent: fieldState(scope, 'vesselIds').present,
                vesselIdsIsNull: fieldState(scope, 'vesselIds').isNull,
                vesselIdsArray: arrayFieldState(scope, 'vesselIds').isArray,
                craftIdsPresent: fieldState(scope, 'craftIds').present,
                craftIdsIsNull: fieldState(scope, 'craftIds').isNull,
                craftIdsArray: arrayFieldState(scope, 'craftIds').isArray },
              playerDiscovery: { ...fieldState(session, 'playerDiscovery'),
                groupIdPresent: fieldState(discovery, 'groupId').present,
                groupIdIsNull: fieldState(discovery, 'groupId').isNull,
                revisionPresent: fieldState(discovery, 'revision').present,
                revisionIsNull: fieldState(discovery, 'revision').isNull,
                fleetGroupVesselIdsPresent: fieldState(discovery, 'fleetGroupVesselIds').present,
                fleetGroupVesselIdsIsNull: fieldState(discovery, 'fleetGroupVesselIds').isNull,
                fleetGroupVesselIdsArray: arrayFieldState(discovery, 'fleetGroupVesselIds').isArray },
              shuttleControl: { mapPresent: record(session.shuttleControl),
                controlPresent: record(session.shuttleControl) && Object.hasOwn(session.shuttleControl, shuttleId),
                controlIsNull: record(session.shuttleControl) && Object.hasOwn(session.shuttleControl, shuttleId) &&
                  session.shuttleControl[shuttleId] === null,
                shuttleIdPresent: fieldState(control, 'shuttleId').present,
                ownerRoleIdPresent: fieldState(control, 'ownerRoleId').present,
                holderUidPresent: fieldState(control, 'holderUid').present,
                revisionPresent: fieldState(control, 'revision').present,
                revisionIsNull: fieldState(control, 'revision').isNull },
              connectionGeneration: fieldState(me, 'connectionGeneration'),
              identityHydrationRevision: fieldState(current, 'identityHydrationRevision'),
              pressEnabled: fieldState(session, 'pressEnabled'),
            },
            postDigestInputMatches: null,
            pressDocumentAuthority: { keyPresent: true, isNull: pressDocumentAuthority === null },
            pressGroupAuthority: { keyPresent: true, isNull: pressGroupAuthority === null },
          };
        }
        if (pressActorCurrent) {
          const originalPressInput = pressInputSnapshot(current, user.uid);
          const uidHash = await hashUid(user.uid);
          const normalizedScope = { groupId: scope.groupId, vesselIds: [], craftIds: [shuttleId] };
          const normalizedVessels = [...discoveryIds].sort();
          const audienceHash = await hashObject(normalizedScope);
          const discoveryVesselsHash = await hashObject(normalizedVessels);
          const authorityHash = await hashObject({ sessionId: session.id, authUid: user.uid, meUid: me.uid,
            role: me.role, connected: me.connected, replacementStatus: me.replacementStatus,
            activeConsoleRoleId: me.activeConsoleRoleId, assignedRoleId: me.assignedRoleId,
            fleetGroupId: me.fleetGroupId, connection: current.connection,
            freshness: current.sessionSnapshotFreshness, generation, hydrationRevision, documentTimeOrigin,
            audience: normalizedScope, discoveryGroupId: discovery.groupId,
            discoveryRevision: discovery.revision, discoveryVesselIds: normalizedVessels,
            control: { shuttleId: control.shuttleId, ownerRoleId: control.ownerRoleId,
              holderUid: control.holderUid, revision: control.revision } });
          pressDocumentAuthority = { kind: 'press-shuttle-current-document', sessionId: session.id,
            uidHash, groupId: scope.groupId, activeConsoleRoleId: me.activeConsoleRoleId,
            assignedRoleId: me.assignedRoleId, connectionGeneration: generation,
            identityHydrationRevision: hydrationRevision, documentTimeOrigin, audienceHash,
            authorityHash, discoveryRevision: discovery.revision, discoveryVesselsHash,
            shuttleAuthorized: scope.craftIds.includes(shuttleId) };
          pressGroupAuthority = { groupId: scope.groupId, fleetGroupVesselIds: normalizedVessels,
            revision: discovery.revision };
          const afterDigest = useSessionStore.getState();
          const afterAuthUid = auth().currentUser?.uid;
          if (JSON.stringify(originalPressInput) !== JSON.stringify(pressInputSnapshot(afterDigest, afterAuthUid))) {
            if (diagnosticOnly) sourceDiagnosticOnly.postDigestInputMatches = false;
            pressDocumentAuthority = null;
            pressGroupAuthority = null;
          }
          if (diagnosticOnly && pressDocumentAuthority !== null) sourceDiagnosticOnly.postDigestInputMatches = true;
        }
        if (diagnosticOnly) {
          sourceDiagnosticOnly.pressDocumentAuthority.isNull = pressDocumentAuthority === null;
          sourceDiagnosticOnly.pressGroupAuthority.isNull = pressGroupAuthority === null;
        }
      }
    }
    const result = {
      live: current.connection === 'live' && current.sessionSnapshotFreshness === 'server',
      sessionId: session.id, cycle: session.currentTurn, phase: session.phase, turnPhase: session.turnPhase,
      holderGroupId: session.playerDiscovery?.groupId,
      ...(typeof shuttleId === 'string' && shuttleId ? { currentDocumentAuthority } : {}),
      ...(currentMemberScope ? { currentMemberScope } : {}),
      ...(shuttleId === 'snn-press-shuttle' ? { pressDocumentAuthority, pressGroupAuthority,
        pressEnabled: session.pressEnabled !== false } : {}),
      activeVesselIds: session.activeVesselIds, activeRoleIds: session.activeRoleIds,
      shipResources: session.shipResources, shipDamage: session.shipDamage,
      shipSurvivors: session.shipSurvivors, shipMutinies: session.shipMutinies,
      populationAlerts: session.populationAlerts, unrestAlerts: session.unrestAlerts,
      maintenanceCycles: session.maintenanceCycles, vesselActionRevisions: session.vesselActionRevisions,
      shuttleControl: session.shuttleControl, shuttleDockings: session.shuttleDockings,
      shuttleFuelled: session.shuttleFuelled, shuttleCargo: session.shuttleCargo,
      shuttleEvacuations: session.shuttleEvacuations,
      shipFleetGroupIds: session.shipFleetGroupIds, boaRecycling: session.boaRecycling,
      highwallMining: session.highwallMining, fighterWings: session.fighterWings,
      fighterWingCounts: session.fighterWingCounts, maliadesState: session.maliadesState,
      smallShipStates: session.smallShipStates, shipConsoleLocks: session.shipConsoleLocks,
      allyRepairs: session.allyRepairs, blacksmithRepairs: session.blacksmithRepairs,
      chacauRepairs: session.chacauRepairs, macawRepairs: session.macawRepairs,
      philiaRepairs: session.philiaRepairs, serviceShuttleRecharges: session.serviceShuttleRecharges,
      setupRevision: session.setupRevision, gmControlsLocked: session.gmControlsLocked,
      gmLoyaltyCensus: current.gmLoyaltyCensus, gmLoyaltyCensusStatus: current.gmLoyaltyCensusStatus,
      gmFacilitatorRuleCall: current.gmFacilitatorRuleCall,
      shuttleVisitLog: session.shuttleVisitLog,
      gameOutcome: session.gameOutcome,
    };
    if (diagnosticOnly && sourceDiagnosticOnly) result.sourceDiagnosticOnly = sourceDiagnosticOnly;
    return result;
  }, input);
}

async function readHarvest(surface) {
  return surface.page.evaluate(async moduleUrl => {
    const { useSessionStore } = await import(moduleUrl);
    const current = useSessionStore.getState(), session = current.session, me = current.me;
    if (!session || !me || current.connection !== 'live' || current.sessionSnapshotFreshness !== 'server') return null;
    const source = await (await fetch('/src/lib/firestore.ts')).text();
    const match = source.match(/from\s+["']([^"']*firebase_firestore\.js[^"']*)["']/);
    if (!match) return null;
    const sdk = await import(match[1]);
    const { db } = await import('/src/lib/firestore.ts');
    const ref = sdk.doc(db(), `sessions/${session.id}/hummingbirdHarvests/${me.uid}`);
    const snapshot = await sdk.getDoc(ref);
    if (!snapshot.exists()) return { revision: 0, status: 'absent', turn: session.currentTurn };
    const value = snapshot.data();
    return { revision: value.revision, status: value.status, turn: value.turn,
      hostShipId: value.hostShipId, sessionId: value.sessionId };
  }, surface.storeModuleUrl());
}

async function readBoaWorkspace(surface, sessionId) {
  return surface.page.evaluate(async ({ moduleUrl, sessionId }) => {
    const { useSessionStore } = await import(moduleUrl);
    const state = useSessionStore.getState();
    if (state.session?.id !== sessionId || state.connection !== 'live' || state.sessionSnapshotFreshness !== 'server') return null;
    const { readBoaMissionReclamationWorkspace } = await import('/src/lib/boaMissionReclamationService.ts');
    const workspace = await readBoaMissionReclamationWorkspace(sessionId);
    if (workspace.status !== 'available' || workspace.sessionId !== sessionId) return null;
    return { status: workspace.status, cycle: workspace.cycle, controlRevision: workspace.controlRevision,
      groupId: workspace.groupId, hostShipId: workspace.hostShipId,
      opportunities: workspace.opportunities.map(opportunity => ({
        id: opportunity.missionOpportunityId, choiceRevision: opportunity.choiceRevision,
        taskIds: opportunity.taskOpportunities.map(task => task.id),
      })) };
  }, { moduleUrl: surface.storeModuleUrl(), sessionId });
}

async function readShuttleMovement(surface, sessionId, shuttleId) {
  return surface.page.evaluate(async ({ moduleUrl, sessionId, shuttleId }) => {
    const { useSessionStore } = await import(moduleUrl);
    const state = useSessionStore.getState();
    if (state.session?.id !== sessionId || state.connection !== 'live' || state.sessionSnapshotFreshness !== 'server') return undefined;
    const source = await (await fetch('/src/lib/firestore.ts')).text();
    const match = source.match(/from\s+["']([^"']*firebase_firestore\.js[^"']*)["']/);
    if (!match) return undefined;
    const sdk = await import(match[1]);
    const { db } = await import('/src/lib/firestore.ts');
    const snapshot = await sdk.getDoc(sdk.doc(db(), `sessions/${sessionId}/shuttleDepartures/${shuttleId}`));
    if (!snapshot.exists()) return null;
    const raw = snapshot.data();
    const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);
    const requestKeys = ['status', 'requestId', 'shuttleId', 'holderUid', 'fleetGroupId', 'originShipId',
      'destinationShipId', 'cycle', 'controlRevision', 'requestedAt'];
    const transitKeys = [...requestKeys.filter(key => key !== 'originShipId'), 'transitRequestId', 'revision',
      'currentPosition', 'destinationPosition', 'velocity', 'departedAt', 'arrivesAt'];
    const allowed = raw?.status === 'requested' ? requestKeys : raw?.status === 'in-transit' ? transitKeys : [];
    if (!isRecord(raw) || !allowed.length || Object.keys(raw).some(key => !allowed.includes(key)) ||
        raw.shuttleId !== shuttleId || typeof raw.requestId !== 'string' || !raw.requestId ||
        typeof raw.holderUid !== 'string' || !raw.holderUid ||
        typeof raw.fleetGroupId !== 'string' || !raw.fleetGroupId ||
        shuttleId === 'snn-press-shuttle' && raw.status === 'requested' &&
          (typeof raw.originShipId !== 'string' || !raw.originShipId) ||
        typeof raw.destinationShipId !== 'string' || !Number.isSafeInteger(raw.cycle) ||
        raw.cycle < 1 || !Number.isSafeInteger(raw.controlRevision) || raw.controlRevision < 0 ||
        typeof raw.requestedAt !== 'string' || !Number.isFinite(Date.parse(raw.requestedAt))) return undefined;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw.holderUid));
    const holderUidHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
    const projection = { status: raw.status, requestId: raw.requestId, shuttleId: raw.shuttleId,
      holderUidHash, groupId: raw.fleetGroupId, destinationShipId: raw.destinationShipId,
      controlRevision: raw.controlRevision, cycle: raw.cycle };
    if (shuttleId === 'snn-press-shuttle' && raw.status === 'requested') {
      projection.originShipId = raw.originShipId;
    }
    if (raw.status === 'in-transit') {
      if (typeof raw.transitRequestId !== 'string' || !raw.transitRequestId ||
          !Number.isSafeInteger(raw.revision) || raw.revision < 1) return undefined;
      if (typeof raw.departedAt !== 'string' || typeof raw.arrivesAt !== 'string' ||
          !Number.isFinite(Date.parse(raw.departedAt)) || !Number.isFinite(Date.parse(raw.arrivesAt)) ||
          Date.parse(raw.requestedAt) > Date.parse(raw.departedAt) ||
          Date.parse(raw.arrivesAt) - Date.parse(raw.departedAt) !== 60_000) return undefined;
      return { ...projection, transitRequestId: raw.transitRequestId, revision: raw.revision,
        requestedAt: raw.requestedAt, departedAt: raw.departedAt, arrivesAt: raw.arrivesAt };
    }
    return projection;
  }, { moduleUrl: surface.storeModuleUrl(), sessionId, shuttleId });
}

function actorUidHash(actor) {
  return actor?.uidHash;
}

function liveState(state, sessionId) {
  return state?.live === true && state.sessionId === sessionId && Number.isSafeInteger(state.cycle) && state.phase === 'active';
}

function expectedGroup(state, target) {
  const hostShipId = target.hostShipId ?? state?.shuttleDockings?.find(row => row.shuttleId === target.shuttleId)?.shipId;
  return hostShipId ? state.shipFleetGroupIds?.[hostShipId] : undefined;
}

function currentMemberShuttleScopeMatches(state, shuttleId, groupId, { hostShipId, destinationShipId } = {}) {
  const scope = state?.currentMemberScope;
  const keys = ['groupId', 'vesselIds', 'craftIds'];
  if (!exactKeys(scope, keys) || scope.groupId !== groupId || typeof scope.groupId !== 'string' ||
      !Array.isArray(scope.vesselIds) || scope.vesselIds.some(id => typeof id !== 'string' || !id) ||
      new Set(scope.vesselIds).size !== scope.vesselIds.length ||
      !Array.isArray(scope.craftIds) || scope.craftIds.some(id => typeof id !== 'string' || !id) ||
      new Set(scope.craftIds).size !== scope.craftIds.length || !scope.craftIds.includes(shuttleId) ||
      state?.currentDocumentAuthority?.groupId !== groupId ||
      state?.currentDocumentAuthority?.shuttleAuthorized !== true) return false;
  if (hostShipId !== undefined) {
    const dockings = state?.shuttleDockings?.filter(row => row.shuttleId === shuttleId) ?? [];
    if (dockings.length !== 1 || dockings[0].shipId !== hostShipId ||
        !scope.vesselIds.includes(hostShipId) || !state?.activeVesselIds?.includes(hostShipId)) return false;
  }
  if (destinationShipId !== undefined && (destinationShipId === hostShipId ||
      !scope.vesselIds.includes(destinationShipId) || !state?.activeVesselIds?.includes(destinationShipId))) return false;
  return true;
}

function currentMemberShuttleCommandGroupId(state,
  { sessionId, uidHash, roleId, shuttleId, hostShipId, destinationShipId } = {}) {
  const groupId = state?.currentMemberScope?.groupId;
  if (!validCurrentDocumentAuthority(state?.currentDocumentAuthority,
    { sessionId, uidHash, roleId, shuttleId, groupId }) ||
      !currentMemberShuttleScopeMatches(state, shuttleId, groupId, { hostShipId, destinationShipId })) return null;
  return groupId;
}

function coreShuttleMovementMemberGroupId(state, shuttleId, groupId, originHostShipId,
  destinationShipId, endpoint, postAction = false) {
  if (typeof originHostShipId !== 'string' || !originHostShipId) return null;
  const dockings = state?.shuttleDockings?.filter(row => row.shuttleId === shuttleId) ?? [];
  const requiresOriginDocking = postAction ? endpoint === 'requestShuttleDeparture'
    : endpoint === 'requestShuttleDeparture' || endpoint === 'beginShuttleTransit';
  if (requiresOriginDocking
    ? dockings.length !== 1 || dockings[0].shipId !== originHostShipId
    : dockings.length !== 0) return null;
  const scope = state?.currentMemberScope;
  if (!currentMemberShuttleScopeMatches(state, shuttleId, groupId, {
    ...(requiresOriginDocking ? { hostShipId: originHostShipId } : {}),
    ...(destinationShipId ? { destinationShipId } : {}),
  }) || !scope.vesselIds.includes(originHostShipId) ||
      !state?.activeVesselIds?.includes(originHostShipId)) return null;
  return scope.groupId;
}

function coreShuttlePostInspectPredicateDiagnostic({ latest, expected, origin, shuttleId,
  originGroupId, originHostShipId, destinationShipId, endpoint, memberGroupId,
  expectedStatus, currentControlRevision, sourceTupleCurrent, movementTupleCurrent, movementAfter, result }) {
  const control = latest?.shuttleControl?.[shuttleId];
  const scope = latest?.currentMemberScope;
  const dockings = latest?.shuttleDockings?.filter(row => row?.shuttleId === shuttleId) ?? [];
  const requiresOriginDocking = endpoint === 'requestShuttleDeparture';
  const scopeOptions = {
    ...(requiresOriginDocking ? { hostShipId: originHostShipId } : {}),
    ...(destinationShipId ? { destinationShipId } : {}),
  };
  const scopeMatches = currentMemberShuttleScopeMatches(latest, shuttleId, originGroupId, scopeOptions);
  const originAuthorityMatches = shuttleOriginAuthorityMatches(origin, latest, {
    sessionId: expected.sessionId, uidHash: expected.uidHash, roleId: expected.roleId,
    groupId: originGroupId, cycle: expected.cycle, controlRevision: origin?.controlRevision,
  }, shuttleId) === true;
  const movementStatus = ['requested', 'in-transit', 'arrived'].includes(movementAfter?.status)
    ? movementAfter.status : null;
  const safeDockingCount = Math.min(dockings.length, 2);
  return {
    kind: 'pc10-core-shuttle-post-inspect-predicate-diagnostic-v1', zeroCredit: true,
    source: {
      latestLive: typeof latest?.live === 'boolean' ? latest.live : null,
      sessionMatches: latest?.sessionId === expected.sessionId,
      cycleMatches: latest?.cycle === expected.cycle,
      phaseActive: latest?.phase === 'active',
      liveStateCurrent: liveState(latest, expected.sessionId),
      holderGroupMatchesOrigin: latest?.holderGroupId === origin?.groupId,
      memberScopeGroupMatchesOrigin: latest?.currentMemberScope?.groupId === origin?.groupId,
    },
    authority: {
      originAuthorityMatches,
      currentDocumentAuthorityPresent: latest?.currentDocumentAuthority !== undefined &&
        latest?.currentDocumentAuthority !== null,
      sameCurrentDocumentAuthority: sameCurrentDocumentAuthority(latest?.currentDocumentAuthority,
        origin?.sourceAuthority) === true,
      currentControlCraftMatches: control?.shuttleId === shuttleId,
      currentControlHolderMatchesOrigin: hashUid(control?.holderUid) === origin?.uidHash,
      currentControlRevisionMatchesOrigin: control?.revision === origin?.controlRevision,
    },
    member: {
      originHostPresent: typeof originHostShipId === 'string' && originHostShipId.length > 0,
      dockingCount: safeDockingCount,
      dockingStateMatches: requiresOriginDocking
        ? dockings.length === 1 && dockings[0].shipId === originHostShipId
        : dockings.length === 0,
      memberScopeMatches: scopeMatches,
      originHostInMemberScope: Array.isArray(scope?.vesselIds) && scope.vesselIds.includes(originHostShipId),
      originHostActive: latest?.activeVesselIds?.includes(originHostShipId) === true,
      destinationDiffersFromOriginHost: typeof destinationShipId === 'string' && destinationShipId.length > 0 &&
        destinationShipId !== originHostShipId,
      destinationInMemberScope: typeof destinationShipId === 'string' &&
        destinationShipId !== originHostShipId && Array.isArray(scope?.vesselIds) &&
        scope.vesselIds.includes(destinationShipId),
      destinationActive: typeof destinationShipId === 'string' &&
        latest?.activeVesselIds?.includes(destinationShipId) === true,
      memberGroupAvailable: typeof memberGroupId === 'string' && memberGroupId.length > 0,
      memberGroupMatchesOrigin: memberGroupId === originGroupId,
      memberGroupMatchesExpected: memberGroupId === expected.groupId,
    },
    movement: {
      recordPresent: movementAfter !== undefined && movementAfter !== null,
      missing: movementAfter === null,
      unreadable: movementAfter === undefined,
      state: movementStatus,
      revision: Number.isSafeInteger(movementAfter?.revision) && movementAfter.revision >= 1
        ? movementAfter.revision : null,
      statusMatches: movementAfter?.status === expectedStatus,
      shuttleMatches: movementAfter?.shuttleId === shuttleId,
      holderMatchesOrigin: movementAfter?.holderUidHash === origin?.uidHash,
      groupMatchesOrigin: movementAfter?.groupId === originGroupId,
      controlRevisionMatchesOrigin: movementAfter?.controlRevision === origin?.controlRevision,
      cycleMatches: movementAfter?.cycle === expected.cycle,
      destinationMatchesSelected: movementAfter?.destinationShipId === destinationShipId,
      currentControlRevisionMatchesOrigin: currentControlRevision === origin?.controlRevision,
      destinationDiffersFromOriginHost: typeof destinationShipId === 'string' &&
        destinationShipId !== originHostShipId,
      requestOriginMatchesHost: endpoint === 'requestShuttleDeparture'
        ? result?.originShipId === originHostShipId : null,
      resultDestinationMatches: result?.destinationShipId === destinationShipId,
      sourceTupleCurrent: sourceTupleCurrent === true,
      movementTupleCurrent,
    },
  };
}

function coreShuttleArrivalMemberGroupId(state, shuttleId, groupId, originHostShipId, destinationShipId) {
  if (typeof originHostShipId !== 'string' || !originHostShipId ||
      !currentMemberShuttleScopeMatches(state, shuttleId, groupId, { destinationShipId })) return null;
  const scope = state?.currentMemberScope;
  if (!scope.vesselIds.includes(originHostShipId) || !state?.activeVesselIds?.includes(originHostShipId)) return null;
  return scope.groupId;
}

function shuttleMovementWitness(sessionId, shuttleId, holderUidHash, groupId, controlRevision, cycle, movement) {
  if (movement === null) return { kind: 'shuttle-movement', exists: false, sessionId, shuttleId,
    holderUidHash, groupId, controlRevision, cycle };
  if (!movement) return null;
  return { kind: 'shuttle-movement', exists: true, status: movement.status, sessionId,
    requestId: movement.requestId, ...(movement.transitRequestId ? { transitRequestId: movement.transitRequestId } : {}),
    shuttleId, holderUidHash: movement.holderUidHash, groupId: movement.groupId,
    destinationShipId: movement.destinationShipId, controlRevision: movement.controlRevision,
    cycle: movement.cycle, ...(Number.isSafeInteger(movement.revision) ? { revision: movement.revision } : {}) };
}

function shuttleArrivalBefore(sessionId, shuttleId, holderUidHash, movement) {
  if (!movement || movement.status !== 'in-transit') return null;
  return { kind: 'shuttle-arrival-before', status: movement.status, sessionId,
    departureRequestId: movement.requestId, transitRequestId: movement.transitRequestId,
    shuttleId, holderUidHash: movement.holderUidHash, groupId: movement.groupId,
    destinationShipId: movement.destinationShipId, controlRevision: movement.controlRevision,
    cycle: movement.cycle, transitRevision: movement.revision, requestedAt: movement.requestedAt,
    departedAt: movement.departedAt, arrivesAt: movement.arrivesAt };
}

function arrivalInventory(value, absentAllowed) {
  if (value === undefined && absentAllowed) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !ARRIVAL_RESOURCE_IDS.includes(key)) ||
      Object.values(value).some(amount => !Number.isSafeInteger(amount) || amount < 0)) return null;
  return Object.fromEntries(ARRIVAL_RESOURCE_IDS.filter(key => Object.hasOwn(value, key))
    .map(key => [key, value[key]]));
}

function shuttleArrivalBalances(state, before) {
  return {
    host: arrivalInventory(state?.shipResources?.[before.destinationShipId], false),
    shuttle: arrivalInventory(state?.shuttleCargo?.[before.shuttleId], true),
  };
}

const SHUTTLE_ARRIVAL_WITNESS_KEYS = Object.freeze(['status', 'endpoint', 'sessionId', 'roleId', 'uidHash',
  'shuttleId', 'groupId', 'cycle', 'controlRevision', 'departureRequestId', 'transitRequestId',
  'destinationShipId', 'transitRevision', 'sourceAuthority']);

function validShuttleArrivalWitness(witness) {
  return witness && typeof witness === 'object' && !Array.isArray(witness) &&
    Object.keys(witness).length === SHUTTLE_ARRIVAL_WITNESS_KEYS.length &&
    Object.keys(witness).every(key => SHUTTLE_ARRIVAL_WITNESS_KEYS.includes(key)) &&
    witness.status === 'completed' && witness.endpoint === 'retargetShuttleTransit' &&
    typeof witness.sessionId === 'string' && typeof witness.roleId === 'string' &&
    typeof witness.uidHash === 'string' && /^[0-9a-f]{16}$/.test(witness.uidHash) &&
    typeof witness.shuttleId === 'string' && typeof witness.groupId === 'string' &&
    Number.isSafeInteger(witness.cycle) && witness.cycle >= 1 &&
    Number.isSafeInteger(witness.controlRevision) && witness.controlRevision >= 0 &&
    typeof witness.departureRequestId === 'string' && witness.departureRequestId.length > 0 &&
    typeof witness.transitRequestId === 'string' && witness.transitRequestId.length > 0 &&
    typeof witness.destinationShipId === 'string' &&
    Number.isSafeInteger(witness.transitRevision) && witness.transitRevision >= 1 &&
    validCurrentDocumentAuthority(witness.sourceAuthority, { sessionId: witness.sessionId,
      uidHash: witness.uidHash, groupId: witness.groupId, roleId: witness.roleId, shuttleId: witness.shuttleId });
}

function shuttleOriginAuthorityFromArrivalWitness(witness) {
  if (!validShuttleArrivalWitness(witness)) return null;
  return {
    sessionId: witness.sessionId, uidHash: witness.uidHash, shuttleId: witness.shuttleId,
    groupId: witness.groupId, cycle: witness.cycle, controlRevision: witness.controlRevision,
    sourceAuthority: witness.sourceAuthority,
  };
}

function sameShuttleOriginAuthority(left, right) {
  return exactKeys(left, SHUTTLE_ORIGIN_AUTHORITY_KEYS) && exactKeys(right, SHUTTLE_ORIGIN_AUTHORITY_KEYS) &&
    SHUTTLE_ORIGIN_AUTHORITY_KEYS.every(key => key === 'sourceAuthority'
      ? sameCurrentDocumentAuthority(left[key], right[key]) : left[key] === right[key]);
}

function priorWitnessMatchesTransit(witness, state, movement, sessionId, shuttleId, holderUidHash, roleId,
  originAuthority, originHostShipId) {
  return validShuttleArrivalWitness(witness) && witness.sessionId === sessionId &&
    witness.roleId === roleId && witness.uidHash === holderUidHash && witness.shuttleId === shuttleId &&
    validShuttleOriginAuthority(originAuthority, { sessionId, uidHash: holderUidHash, roleId,
      shuttleId, groupId: witness.groupId, cycle: witness.cycle, controlRevision: witness.controlRevision }) &&
    sameCurrentDocumentAuthority(witness.sourceAuthority, originAuthority.sourceAuthority) &&
    sameCurrentDocumentAuthority(state?.currentDocumentAuthority, witness.sourceAuthority) &&
    witness.groupId === state?.holderGroupId && witness.cycle === state?.cycle &&
    witness.controlRevision === state?.shuttleControl?.[shuttleId]?.revision &&
    witness.departureRequestId === movement?.requestId &&
    witness.transitRequestId === movement?.transitRequestId &&
    witness.destinationShipId === movement?.destinationShipId &&
    witness.transitRevision === movement?.revision &&
    (shuttleId === 'snn-press-shuttle'
      ? witness.groupId === state?.shipFleetGroupIds?.[movement?.destinationShipId]
      : coreShuttleArrivalMemberGroupId(state, shuttleId, witness.groupId, originHostShipId,
        movement?.destinationShipId) === witness.groupId);
}

function shuttleArrivalProjection(state, before,
  { movementAbsent = false, observedAt, originHostShipId } = {}) {
  const control = state?.shuttleControl?.[before.shuttleId];
  const dockings = state?.shuttleDockings?.filter(row => row.shuttleId === before.shuttleId) ?? [];
  const visitIds = new Set([
    `shuttle-arrival-${before.transitRequestId}-departed`,
    `shuttle-arrival-${before.transitRequestId}-docked`,
  ]);
  const projection = {
    kind: 'shuttle-arrival-projection', live: state?.live === true,
    sessionId: state?.sessionId, cycle: state?.cycle, phase: state?.phase,
    turn: state?.turnPhase?.turn, progression: state?.turnPhase?.progression ?? null,
    airspaceState: state?.turnPhase?.airspace?.state ?? null,
    pressAccess: state?.turnPhase?.airspace?.pressAccess ?? null,
    timerPaused: state?.turnPhase?.timerPause !== undefined,
    holderUidHash: hashUid(control?.holderUid), controlRevision: control?.revision,
    holderGroupId: state?.holderGroupId ?? null,
    destinationGroupId: before.shuttleId === 'snn-press-shuttle'
      ? state?.shipFleetGroupIds?.[before.destinationShipId] ?? null
      : coreShuttleArrivalMemberGroupId(state, before.shuttleId, before.groupId,
        originHostShipId, before.destinationShipId),
    destinationActive: state?.activeVesselIds?.includes(before.destinationShipId) === true,
    resourceBalances: shuttleArrivalBalances(state, before),
  };
  if (!movementAbsent) return { ...projection, dockingCount: dockings.length };
  return { ...projection, movementAbsent: movementAbsent === true,
    dockings: dockings.map(row => ({ ...row })),
    visits: (state?.shuttleVisitLog ?? []).filter(row => visitIds.has(row.id)).map(row => ({ ...row })),
    observedAt };
}

function sourceTimedArrivalReady(state, movement, sessionId, shuttleId, holderUidHash, roleId, priorWitness,
  originAuthority, originHostShipId,
  { armAutomatic = false } = {}) {
  const before = shuttleArrivalBefore(sessionId, shuttleId, holderUidHash, movement);
  const control = state?.shuttleControl?.[shuttleId];
  const arrivalsAt = Date.parse(before?.arrivesAt ?? '');
  const observedAtMs = Date.now();
  const remainingMs = arrivalsAt - observedAtMs;
  const manualCoordination = state?.phase === 'active' && state?.live === true &&
    state.sessionId === sessionId && state.cycle === movement?.cycle &&
    state.turnPhase?.turn === state.cycle && state.turnPhase?.progression === 'manual' &&
    state.turnPhase?.timerPause === undefined &&
    (state.turnPhase?.airspace?.state === 'lifted' ||
      shuttleId === 'snn-press-shuttle' && state.turnPhase?.airspace?.pressAccess === true);
  if (!before || !isRevision(control?.revision) || control.shuttleId !== shuttleId ||
      hashUid(control.holderUid) !== holderUidHash || control.revision !== before.controlRevision ||
      !priorWitnessMatchesTransit(priorWitness, state, movement, sessionId, shuttleId, holderUidHash, roleId,
        originAuthority, originHostShipId) ||
      before.holderUidHash !== holderUidHash ||
      (shuttleId === 'snn-press-shuttle'
        ? before.groupId !== state.shipFleetGroupIds?.[before.destinationShipId]
        : coreShuttleArrivalMemberGroupId(state, shuttleId, before.groupId, originHostShipId,
          before.destinationShipId) !== before.groupId) ||
      !state.activeVesselIds?.includes(before.destinationShipId) ||
      (state.shuttleDockings?.filter(row => row.shuttleId === shuttleId) ?? []).length !== 0 ||
      !manualCoordination || !Number.isFinite(arrivalsAt) ||
      (armAutomatic ? remainingMs <= 0 || remainingMs > 35_000 : remainingMs > 0)) return null;
  return { before, beforeProjection: shuttleArrivalProjection(state, before, { originHostShipId }),
    sourceAuthority: state.currentDocumentAuthority, arrivalsAt, observedAtMs, remainingMs };
}

function pressArrivalBefore(sessionId, origin, movement) {
  if (!movement || movement.status !== 'in-transit') return null;
  return { kind: 'press-shuttle-arrival-before', status: movement.status, sessionId,
    departureRequestId: movement.requestId, transitRequestId: movement.transitRequestId,
    shuttleId: PRESS_SHUTTLE_ID, holderUidHash: movement.holderUidHash, groupId: movement.groupId,
    originShipId: origin.originShipId, destinationShipId: movement.destinationShipId,
    controlRevision: movement.controlRevision, cycle: movement.cycle,
    transitRevision: movement.revision, requestedAt: movement.requestedAt,
    departedAt: movement.departedAt, arrivesAt: movement.arrivesAt };
}

function pressArrivalProjection(state, before, origin, { movementAbsent = false, observedAt } = {}) {
  const control = state?.shuttleControl?.[PRESS_SHUTTLE_ID];
  const dockings = state?.shuttleDockings?.filter(row => row.shuttleId === PRESS_SHUTTLE_ID) ?? [];
  const groupCurrent = validPressGroupAuthority(state?.pressGroupAuthority, origin);
  const groupVessels = groupCurrent ? state.pressGroupAuthority.fleetGroupVesselIds : [];
  const visitIds = new Set([
    `shuttle-arrival-${before.transitRequestId}-departed`,
    `shuttle-arrival-${before.transitRequestId}-docked`,
  ]);
  const projection = {
    kind: 'press-shuttle-arrival-projection', live: state?.live === true,
    sessionId: state?.sessionId, cycle: state?.cycle, phase: state?.phase,
    turn: state?.turnPhase?.turn, progression: state?.turnPhase?.progression ?? null,
    airspaceState: state?.turnPhase?.airspace?.state ?? null,
    pressAccess: state?.turnPhase?.airspace?.pressAccess ?? null,
    timerPaused: state?.turnPhase?.timerPause !== undefined,
    holderUidHash: hashUid(control?.holderUid), controlRevision: control?.revision,
    groupId: state?.pressDocumentAuthority?.groupId ?? null,
    originShipId: origin.originShipId, destinationShipId: before.destinationShipId,
    destinationActive: state?.activeVesselIds?.includes(before.destinationShipId) === true,
    destinationInGroup: groupCurrent && groupVessels.includes(before.destinationShipId),
  };
  if (!movementAbsent) return { ...projection, dockingCount: dockings.length };
  return { ...projection, movementAbsent: movementAbsent === true,
    dockings: dockings.map(row => ({ shuttleId: row.shuttleId, shipId: row.shipId,
      dockedAt: row.dockedAt })),
    visits: (state?.shuttleVisitLog ?? []).filter(row => visitIds.has(row.id)).map(row => ({
      id: row.id, shuttleId: row.shuttleId, shipId: row.shipId, action: row.action,
      occurredAt: row.occurredAt,
    })), observedAt };
}

function priorPressWitnessMatchesTransit(witness, state, movement, origin) {
  return validPressArrivalWitness(witness) && samePressOriginAuthority(pressOriginFromArrivalWitness(witness), origin) &&
    samePressDocumentAuthority(state?.pressDocumentAuthority, witness.sourceAuthority) &&
    witness.groupId === state?.holderGroupId && witness.cycle === state?.cycle &&
    witness.controlRevision === state?.shuttleControl?.[PRESS_SHUTTLE_ID]?.revision &&
    witness.departureRequestId === movement?.requestId && witness.transitRequestId === movement?.transitRequestId &&
    witness.destinationShipId === movement?.destinationShipId && witness.transitRevision === movement?.revision &&
    movement?.status === 'in-transit' && movement.shuttleId === PRESS_SHUTTLE_ID &&
    movement.holderUidHash === origin.uidHash && movement.groupId === origin.groupId &&
    movement.controlRevision === origin.controlRevision && movement.cycle === origin.cycle &&
    Number.isSafeInteger(movement.revision) && movement.revision >= 1;
}

function pressSourceTimedArrivalReady(state, movement, sessionId, origin, priorWitness, { armAutomatic = false } = {}) {
  const before = pressArrivalBefore(sessionId, origin, movement);
  const arrivalsAt = Date.parse(before?.arrivesAt ?? '');
  const departedAt = Date.parse(before?.departedAt ?? '');
  const requestedAt = Date.parse(before?.requestedAt ?? '');
  const observedAtMs = Date.now();
  const remainingMs = arrivalsAt - observedAtMs;
  const manualCoordination = state?.phase === 'active' && state?.live === true &&
    state.sessionId === sessionId && state.cycle === movement?.cycle &&
    state.turnPhase?.turn === state.cycle && state.turnPhase?.progression === 'manual' &&
    state.turnPhase?.timerPause === undefined &&
    (state.turnPhase?.airspace?.state === 'lifted' || state.turnPhase?.airspace?.pressAccess === true);
  if (!before || !pressShuttleOriginAuthorityMatches(origin, state, { sessionId,
    uidHash: origin.uidHash, groupId: origin.groupId, cycle: origin.cycle,
    controlRevision: origin.controlRevision, sourceAuthority: origin.sourceAuthority }) ||
      !priorPressWitnessMatchesTransit(priorWitness, state, movement, origin) ||
      before.holderUidHash !== origin.uidHash || before.groupId !== origin.groupId ||
      !pressDestinationIsCurrentGroupMember(state, origin, before.destinationShipId) ||
      (state.shuttleDockings?.filter(row => row.shuttleId === PRESS_SHUTTLE_ID) ?? []).length !== 0 ||
      !manualCoordination || !Number.isFinite(arrivalsAt) || !Number.isFinite(departedAt) ||
      !Number.isFinite(requestedAt) || requestedAt > departedAt || arrivalsAt - departedAt !== 60_000 ||
      (armAutomatic ? remainingMs <= 0 || remainingMs > 35_000 : remainingMs > 0)) return null;
  return { before, beforeProjection: pressArrivalProjection(state, before, origin),
    sourceAuthority: state.pressDocumentAuthority, arrivalsAt, observedAtMs, remainingMs };
}

function shuttleCargoWitness(sessionId, cycle, shuttleId, holderUidHash, groupId, controlRevision,
  hostShipId, resourceId, direction, amount, shipAmount, shuttleAmount) {
  return { kind: 'shuttle-cargo', sessionId, cycle, shuttleId, holderUidHash, groupId,
    controlRevision, hostShipId, resourceId, direction, amount, shipAmount, shuttleAmount };
}

function shuttleEvacuationWitness(state, target, holderUidHash, groupId) {
  const ledger = state?.shuttleEvacuations?.[target.shuttleId];
  const currentCycleLedger = ledger?.cycle === state?.cycle;
  const sourcePopulation = state?.shipSurvivors?.[target.sourceShipId];
  const destinationPopulation = state?.shipSurvivors?.[target.destinationShipId];
  if (!isRevision(state?.shuttleControl?.[target.shuttleId]?.revision) ||
      !isRevision(ledger?.revision ?? 0) || !Number.isSafeInteger(sourcePopulation) ||
      !Number.isSafeInteger(destinationPopulation)) return null;
  return { kind: 'shuttle-evacuation', sessionId: state.sessionId, cycle: state.cycle,
    shuttleId: target.shuttleId, holderUidHash, groupId,
    controlRevision: state.shuttleControl[target.shuttleId].revision,
    sourceShipId: target.sourceShipId, destinationShipId: target.destinationShipId, amount: target.amount,
    sourcePopulation, destinationPopulation,
    ledgerCycle: ledger?.cycle ?? 0, movedThisCycle: currentCycleLedger ? ledger.moved : 0,
    evacuationRevision: ledger?.revision ?? 0 };
}

function resultRevision(result) {
  for (const key of ['revision', 'choiceRevision', 'repairRevision', 'controlRevision', 'movementRevision',
    'currentRevision', 'upgradeRevision', 'wingRevision', 'counterRevision', 'evacuationRevision',
    'rechargeRevision', 'transitRevision']) {
    if (isRevision(result?.[key])) return result[key];
  }
  if (isRevision(result?.cycle?.revision)) return result.cycle.revision;
  return null;
}

function revisionFor(endpoint, state, target, auxiliary) {
  if (endpoint === 'setGmShipConsoleWriteGrant') return undefined;
  if (endpoint === 'completeShuttleArrival') return undefined;
  if (endpoint === 'setFacilitatorCensusNote') return state?.gmLoyaltyCensus?.revision;
  if (endpoint === 'authorFacilitatorRuleCall') return state?.gmFacilitatorRuleCall?.revision ?? 0;
  if (endpoint === 'chooseBoaMissionReclamationOpportunity') {
    const opportunity = auxiliary?.opportunities?.find(row => row.id === target.opportunityId);
    return opportunity?.choiceRevision;
  }
  if (endpoint === 'recycleWithBoa') return state?.boaRecycling?.revision ?? 0;
  if (endpoint === 'runHighwallMining') return state?.highwallMining?.revision ?? 0;
  if (endpoint === 'repairMaliades') return state?.maliadesState?.revision;
  if (endpoint === 'repairConsolesFromAlly') return state?.allyRepairs?.revision ?? 0;
  if (endpoint === 'repairConsolesFromBlacksmith') return state?.blacksmithRepairs?.revision ?? 0;
  if (endpoint === 'repairConsolesFromChacau') return state?.chacauRepairs?.revision ?? 0;
  if (endpoint === 'repairConsolesFromMacaw') return state?.macawRepairs?.revision ?? 0;
  if (endpoint === 'repairConsolesFromPhilia') return state?.philiaRepairs?.revision ?? 0;
  if (endpoint === 'rechargeHostConsoleFromShuttle') return state?.serviceShuttleRecharges?.[target.shuttleId]?.revision ?? 0;
  if (endpoint === 'evacuateShuttleSurvivorsCommand') return state?.shuttleEvacuations?.[target.shuttleId]?.revision ?? 0;
  if (endpoint === 'retargetShuttleTransit') return target?.movementRevision;
  if (endpoint === 'resolveShipMutiny') return state?.shipMutinies?.[target.shipId]?.revision;
  if (endpoint === 'setFighterWingCount') return target.wingId ? state?.fighterWingCounts?.[target.wingId]?.revision : undefined;
  if (endpoint === 'rollHummingbirdHarvest' || endpoint === 'allocateHummingbirdHarvest') return auxiliary?.revision;
  if (endpoint === 'runMaintenance' || endpoint === 'rollbackMaintenance') return state?.maintenanceCycles?.[target.shipId]?.revision;
  if (target.shipId && isRevision(state?.vesselActionRevisions?.[target.shipId])) return state.vesselActionRevisions[target.shipId];
  if (target.shuttleId && isRevision(state?.shuttleControl?.[target.shuttleId]?.revision)) return state.shuttleControl[target.shuttleId].revision;
  if (target.shipId && isRevision(state?.shipDamage?.[target.shipId]?.revision)) return state.shipDamage[target.shipId].revision;
  return undefined;
}

function afterRevision(endpoint, state, target, result, auxiliary) {
  if (endpoint === 'setGmShipConsoleWriteGrant') return undefined;
  if (endpoint === 'completeShuttleArrival') return undefined;
  if (endpoint === 'setFacilitatorCensusNote') return state?.gmLoyaltyCensus?.revision;
  if (endpoint === 'authorFacilitatorRuleCall') return state?.gmFacilitatorRuleCall?.revision;
  if (endpoint === 'chooseBoaMissionReclamationOpportunity') {
    const opportunity = auxiliary?.opportunities?.find(row => row.id === target.opportunityId);
    return opportunity?.choiceRevision ?? result?.choiceRevision;
  }
  if (endpoint === 'recycleWithBoa') return state?.boaRecycling?.revision;
  if (endpoint === 'runHighwallMining') return state?.highwallMining?.revision;
  if (endpoint === 'repairMaliades') return state?.maliadesState?.revision;
  if (endpoint === 'repairConsolesFromAlly') return state?.allyRepairs?.revision;
  if (endpoint === 'repairConsolesFromBlacksmith') return state?.blacksmithRepairs?.revision;
  if (endpoint === 'repairConsolesFromChacau') return state?.chacauRepairs?.revision;
  if (endpoint === 'repairConsolesFromMacaw') return state?.macawRepairs?.revision;
  if (endpoint === 'repairConsolesFromPhilia') return state?.philiaRepairs?.revision;
  if (endpoint === 'rechargeHostConsoleFromShuttle') return state?.serviceShuttleRecharges?.[target.shuttleId]?.revision;
  if (endpoint === 'evacuateShuttleSurvivorsCommand') return state?.shuttleEvacuations?.[target.shuttleId]?.revision;
  if (endpoint === 'retargetShuttleTransit') return target?.movementRevisionAfter;
  if (endpoint === 'resolveShipMutiny') return state?.shipMutinies?.[target.shipId]?.revision;
  if (endpoint === 'setFighterWingCount') return target.wingId ? state?.fighterWingCounts?.[target.wingId]?.revision : undefined;
  if (endpoint === 'rollHummingbirdHarvest' || endpoint === 'allocateHummingbirdHarvest') return auxiliary?.revision;
  if (endpoint === 'runMaintenance' || endpoint === 'rollbackMaintenance') return state?.maintenanceCycles?.[target.shipId]?.revision;
  if (target.shipId && isRevision(state?.vesselActionRevisions?.[target.shipId])) return state.vesselActionRevisions[target.shipId];
  if (target.shuttleId && isRevision(state?.shuttleControl?.[target.shuttleId]?.revision)) return state.shuttleControl[target.shuttleId].revision;
  return resultRevision(result);
}

function resourceBalance(state, target, resource) {
  if (target.balanceSource === 'boa-host') return state?.shipResources?.[target.hostShipId]?.[resource];
  if (target.balanceSource === 'macaw-cargo') return state?.shipResources?.capybara?.[resource];
  if (target.balanceSource === 'maliades-host') return state?.shipResources?.[target.hostShipId]?.[resource];
  return undefined;
}

async function one(locator) {
  if (!locator || await locator.count() !== 1) return null;
  if (!await locator.isVisible() || !await locator.isEnabled()) return null;
  return locator;
}

async function waitForSourceAlertControl({ page, type, shipName, timeoutMs = 15_000 }) {
  const name = type === 'population' ? 'Dismiss population alert' : 'Dismiss unrest alert';
  const title = type === 'population' ? 'Survivor population threshold reached' : 'Unrest threshold exceeded';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const dialog = page.getByRole('alertdialog');
    const count = await dialog.count();
    if (count > 1) return { offered: false, reason: 'multiple source alert dialogs are mounted; the exact row is ambiguous' };
    if (count === 1 && await dialog.isVisible()) {
      const text = await dialog.innerText().catch(() => '');
      // The dialog renders uppercase (`.unrest-alert` text-transform), so match case-insensitively by paragraph.
      if (!renderedParagraphStartsWith(text, title) || !renderedParagraphStartsWith(text, shipName)) {
        return { offered: false, reason: 'the mounted alert dialog does not match the exact source vessel and alert type' };
      }
      const action = await one(dialog.getByRole('button', { name, exact: true }));
      return action ? { offered: true, click: () => action.click() }
        : { offered: false, reason: 'the exact source alert dismissal control is absent, disabled, or ambiguous' };
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  }
  return { offered: false, reason: 'the matching source alert control did not mount within the bounded wait' };
}

async function readMountedCounterValue(group, resourceLabel) {
  const escapedLabel = resourceLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = group.getByRole('listitem', {
    name: new RegExp(`^${escapedLabel}: [0-9,]+$`),
  });
  if (await row.count() !== 1 || !await row.isVisible()) return null;
  const accessibleLabel = await row.getAttribute('aria-label');
  const accessibleAmount = accessibleLabel?.match(new RegExp(`^${escapedLabel}: ([0-9,]+)$`))?.[1];
  const value = row.locator('strong');
  if (!accessibleAmount || await value.count() !== 1 || !await value.isVisible()) return null;
  const visibleText = await value.innerText();
  const labelAmount = Number(accessibleAmount.replaceAll(',', ''));
  const visibleAmount = Number(visibleText.replaceAll(',', ''));
  if (!isRevision(labelAmount) || visibleAmount !== labelAmount) return null;
  return { accessibleLabel, amount: labelAmount };
}

async function waitForMountedCounterValue(group, resourceLabel, expectedAmount, operation) {
  const escapedLabel = resourceLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = group.getByRole('listitem', {
    name: new RegExp(`^${escapedLabel}: ${expectedAmount}$`),
  });
  try {
    await row.waitFor({ state: 'visible', timeout: remainingGmOperation(operation) });
  } catch {
    return null;
  }
  return readMountedCounterValue(group, resourceLabel);
}

function sameGmCounterSelection(left, right) {
  return left && right && Object.keys(left).length === GM_COUNTER_SELECTION_KEYS.length &&
    Object.keys(right).length === GM_COUNTER_SELECTION_KEYS.length &&
    GM_COUNTER_SELECTION_KEYS.every(key => Object.hasOwn(left, key) && Object.hasOwn(right, key) &&
      left[key] === right[key]) && left.kind === 'gm-counter-selection-v1' &&
    right.kind === 'gm-counter-selection-v1';
}

async function selectActualOption(select, predicate = () => true) {
  if (!select || await select.count() !== 1 || !await select.isVisible() || !await select.isEnabled()) return null;
  const options = await select.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: node.value, text: node.textContent?.trim() ?? '',
    offered: !node.disabled && node.value !== '', enabled: !node.disabled,
  })));
  const option = options.find(candidate => predicate(candidate));
  if (!option) return null;
  await select.selectOption(option.value);
  return option;
}

export async function positiveRenderedStatus(surface, endpoint, result) {
  const texts = await surface.page.getByRole('status').allTextContents().catch(() => []);
  const joined = texts.join(' ').replace(/\s+/g, ' ').trim();
  const patterns = {
    recycleWithBoa: /recycl|scrap|exchange/i,
    runHighwallMining: /operation committed|materials|strytium ore/i,
    allocateHummingbirdHarvest: /resolved this cycle|harvest/i,
    rollHummingbirdHarvest: /roll ready|harvest/i,
    repairMaliades: /repair|damage/i,
    runMaintenance: /maintenance|step|storage|ration|reactor|production|refuell/i,
    rollbackMaintenance: /rollback|rolled back|maintenance/i,
    requestShuttleDeparture: /departure requested/i,
    beginShuttleTransit: /transit begun|in transit/i,
    completeShuttleArrival: /shuttle arrived at /i,
    retargetShuttleTransit: /course changed|retarget/i,
    transferShuttleCargoCommand: /loaded|unloaded|cargo transfer/i,
    transferShuttleControlCommand: /handed off|reclaimed/i,
    evacuateShuttleSurvivorsCommand: /moved \d[\d,]* survivors/i,
    rechargeHostConsoleFromShuttle: /recharge|recharged|charge added/i,
    authorFacilitatorRuleCall: /RULE CALL APPLIED/i,
  };
  const matches = patterns[endpoint]
    ? patterns[endpoint].test(joined) && !(endpoint === 'authorFacilitatorRuleCall' && /RULE CALL QUEUED/i.test(joined))
    : /committed|replayed|installed|dismiss|repair|transfer|arrival|departure|damage|resolved|saved|updated/i.test(joined);
  return { visible: joined.length > 0 && matches, resultStatus: result?.status ?? 'committed' };
}

function remainingGmOperation(operation, maximum = 60_000) {
  const remaining = Math.min(maximum, operation.deadlineAt - Date.now());
  if (!Number.isFinite(remaining) || remaining <= 0) throw new Error('The original GM recipe operation deadline is exhausted.');
  return remaining;
}

async function verifyGmOperation(surface, operation) {
  remainingGmOperation(operation);
  const current = await observeLifecycleActor(surface, operation.original.sessionId);
  assertLateReplyAuthority(operation.current, current);
  if (!Number.isSafeInteger(current.hydrationRevision) || current.hydrationRevision < 1 ||
      current.phase !== operation.original.phase || current.cycle !== operation.original.cycle) {
    throw new Error('The accepted original GM document, phase or cycle changed during the recipe.');
  }
  remainingGmOperation(operation);
  return current;
}

async function waitForMountedGmForm(surface, panel, operation) {
  const deadlineAt = operation.readinessDeadlineAt;
  while (Date.now() < deadlineAt) {
    await verifyGmOperation(surface, operation);
    const mount = await surface.page.evaluate(() => {
      const fades = document.querySelectorAll('.screen-fade');
      const fade = fades.length === 1 ? fades[0] : null;
      const contents = fade?.querySelectorAll('.screen-fade__content');
      const content = contents?.length === 1 ? contents[0] : null;
      const overviews = content?.querySelectorAll('main.session-mode.ship-role-select');
      const overview = overviews?.length === 1 ? overviews[0] : null;
      const flags = overview?.querySelectorAll('img.ship-role-select__flag');
      const backs = overview?.querySelectorAll('a.session-mode__back.cic-text-button');
      const observers = overview?.querySelectorAll('a.role-card.cic-frame[aria-label="View ship consoles"], a.role-card.cic-frame[href="#/ships/aegis/observer"]');
      const aegisOverview = content?.querySelectorAll('main').length === 1 && !!overview &&
        flags?.length === 1 && flags[0].getAttribute('data-shared-flag') === 'aegis' &&
        backs?.length === 1 && backs[0].getAttribute('href') === '#/console' &&
        backs[0].textContent?.trim() === 'Back to fleet' && observers?.length === 1 &&
        observers[0].getAttribute('href') === '#/ships/aegis/observer' &&
        observers[0].getAttribute('aria-label') === 'View ship consoles';
      return {
        routePath: window.location.hash.slice(1).split('?')[0],
        mainCount: document.querySelectorAll('main.gm-console').length,
        loading: Array.from(document.querySelectorAll('[role="status"]')).some(element =>
          element.textContent?.trim() === 'Opening GM console…'),
        fadeCount: fades.length,
        crossingOut: fade?.getAttribute('data-crossing') === 'true' && fade?.getAttribute('data-phase') === 'out',
        contentCount: fade?.querySelectorAll('.screen-fade__content').length ?? 0,
        stationsCount: fade?.querySelectorAll('.screen-fade__content main.fleet-roster').length ?? 0,
        aegisOverview,
      };
    });
    const count = await panel.count(), visible = count === 1 && await panel.isVisible();
    const enabled = count === 1 && await panel.isEnabled();
    await verifyGmOperation(surface, operation);
    // Retain only finite mount observations, emitted only on a pending form.
    operation.formObservation = { stage: 'mount',
      route: mount.routePath === '/gm' ? 'gm' : mount.routePath === '/console' ? 'stations' : 'other',
      gmMainCount: Math.min(2, mount.mainCount), loading: mount.loading,
      screenFadeCount: Math.min(2, mount.fadeCount), crossingOut: mount.crossingOut,
      outgoingStationsCount: Math.min(2, mount.stationsCount),
      formCount: Math.min(2, count), formVisible: visible, formEnabled: enabled };
    if (Date.now() >= deadlineAt || mount.routePath !== '/gm') return false;
    if (visible) return true;
    // ScreenFade retains the outgoing Stations DOM after the normal GM link
    // changes the hash, before the GM route or its lazy fallback can mount.
    const sourceStationsCrossing = count === 0 && mount.fadeCount === 1 && mount.crossingOut &&
      mount.contentCount === 1 && mount.stationsCount === 1;
    // The existing same-document GM return may retain the source AEGIS role
    // overview after the observer's Change role link and automatic cleanup.
    const sourceAegisOverviewCrossing = count === 0 && mount.fadeCount === 1 && mount.crossingOut &&
      mount.contentCount === 1 && mount.stationsCount === 0 && mount.aegisOverview;
    // Mounted absent/hidden/ambiguous forms remain unavailable. Only these
    // exact source mount states share the original readiness budget.
    if (count > 1 || mount.mainCount !== 0 ||
        !mount.loading && !sourceStationsCrossing && !sourceAegisOverviewCrossing) return false;
    await new Promise(resolve => setTimeout(resolve, Math.min(200, deadlineAt - Date.now())));
  }
  return false;
}

async function goToGmFormRoute(surface, operation) {
  const page = surface.page;
  const route = () => new URL(page.url()).hash.slice(1).split('?')[0];
  const budget = () => remainingGmOperation(operation, Math.min(35_000,
    operation.readinessDeadlineAt - Date.now()));
  const follow = async locator => {
    await verifyGmOperation(surface, operation);
    budget();
    const control = await one(locator);
    if (!control) return false;
    await control.click({ timeout: budget() });
    await verifyGmOperation(surface, operation);
    budget();
    return true;
  };
  await verifyGmOperation(surface, operation);
  budget();
  // Canonical GM selection certifies live authority without changing routes.
  // Use only the source's current normal links; this never reloads, reclaims
  // authority or navigates another actor's document.
  if (route() === '/ships/aegis/observer') {
    const back = page.getByRole('link', { name: '← Change role', exact: true }).and(
      page.locator('a.ship-console__back.cic-text-button[href="#/ships/aegis/roles"]'));
    if (!await follow(back) || route() !== '/ships/aegis/roles') return false;
  }
  if (route() === '/ships/aegis/roles') {
    const back = page.locator('main.ship-role-select a.session-mode__back.cic-text-button[href="#/console"]');
    if (!await follow(back) || route() !== '/console') return false;
  }
  if (route() === '/console') {
    const gmLink = page.getByRole('link', { name: 'GM Console', exact: true }).and(
      page.locator('a.role-card.cic-frame[href="#/gm"]'));
    while (Date.now() < operation.readinessDeadlineAt) {
      await verifyGmOperation(surface, operation);
      const count = await gmLink.count();
      if (count !== 0) break;
      const mounting = await page.evaluate(() => window.location.hash.slice(1).split('?')[0] === '/console' &&
        Array.from(document.querySelectorAll('[role="status"]')).some(element =>
          element.textContent?.trim() === 'Opening stations…'));
      await verifyGmOperation(surface, operation);
      if (!mounting) return false;
      await new Promise(resolve => setTimeout(resolve, Math.min(200, budget())));
    }
    if (!await follow(gmLink)) return false;
  }
  await verifyGmOperation(surface, operation);
  budget();
  return route() === '/gm';
}

async function goToShipObserver(surface, operation) {
  const page = surface.page;
  const original = operation.current;
  await verifyGmOperation(surface, operation);
  const routeHash = '#/ships/aegis/observer';
  if (new URL(page.url()).hash !== routeHash) {
    const route = new URL(page.url());
    route.hash = routeHash;
    await page.goto(route.href, { waitUntil: 'domcontentloaded', timeout: remainingGmOperation(operation, 35_000) });
  }
  // Authority and lazy mount share the original twenty-second readiness wait.
  const deadlineAt = operation.readinessDeadlineAt;
  await surface.until('Original owned GM on the AEGIS observer route', value =>
    value.sameActor === true && value.sessionId === original.sessionId && value.uidHash === original.uidHash &&
    value.playerRole === 'gm' && value.instanceId === original.instanceId && value.gmInstanceOwned === true &&
    value.connection === 'live' && value.freshness === 'server' &&
    new URL(page.url()).hash === routeHash, remainingGmOperation({ deadlineAt }, 20_000));
  const affordance = await recordLifecycleAffordance(page.getByRole('button', {
    name: 'GM ship console read write access', exact: true,
  }), { original, shipId: 'aegis', deadlineAt,
    inspectActor: () => verifyGmOperation(surface, operation),
    inspectMount: () => inspectLifecycleObserverMount(surface) });
  if (!affordance.offered) throw new Error(`Original AEGIS observer is unavailable: ${affordance.mountStatus}.`);
  return verifyGmOperation(surface, operation);
}

async function readCurrentWriteGrant(surface, expected) {
  return surface.page.evaluate(async ({ moduleUrl, expected }) => {
    const { useSessionStore } = await import(moduleUrl);
    const state = useSessionStore.getState();
    if (!state.session || !state.me || state.connection !== 'live' || state.sessionSnapshotFreshness !== 'server' ||
        state.session.id !== expected.sessionId || state.me.role !== 'gm' ||
        state.gmInstance?.sessionId !== expected.sessionId || state.gmInstance?.id !== expected.instanceId ||
        state.gmInstance?.uid !== state.me.uid) return null;
    const { listGmInstances, reconcileGmAuthority } = await import('/src/lib/sessionService.ts');
    await reconcileGmAuthority();
    const instances = await listGmInstances();
    const matching = instances.filter(instance => instance.id === expected.instanceId &&
      instance.sessionId === expected.sessionId && instance.uid === state.me.uid);
    if (matching.length !== 1) return null;
    const instance = matching[0];
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state.me.uid));
    const uidHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
    const grantShipId = instance.shipConsoleWriteGrant?.shipId ?? null;
    const claimedAt = typeof instance.claimedAt === 'string' ? instance.claimedAt : null;
    if (uidHash !== expected.uidHash || !claimedAt || !Number.isFinite(Date.parse(claimedAt)) ||
        state.gmInstance.claimedAt !== claimedAt) return null;
    const claimedAtDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(claimedAt)));
    const claimedAtHash = [...new Uint8Array(claimedAtDigest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 20);
    return {
      projection: { kind: 'gm-ship-console-write-grant', live: true, sessionId: expected.sessionId,
        cycle: state.session.currentTurn, uidHash, instanceId: expected.instanceId,
        shipId: grantShipId === 'aegis' ? 'aegis' : null, targetShipId: 'aegis',
        enabled: grantShipId === 'aegis',
        claimedAtHash },
      claimedAt,
    };
  }, { moduleUrl: surface.storeModuleUrl(), expected });
}

async function readCertifiedWriteGrant(surface, expected, operation) {
  await verifyGmOperation(surface, operation);
  const grant = await readCurrentWriteGrant(surface, expected);
  await verifyGmOperation(surface, operation);
  return grant?.claimedAt === operation.original.claimedAt ? grant : null;
}

async function reloadMountedGm(surface, expected, operation) {
  await verifyGmOperation(surface, operation);
  await surface.page.reload({ waitUntil: 'domcontentloaded', timeout: remainingGmOperation(operation, 35_000) });
  const deadlineAt = Math.min(operation.deadlineAt, Date.now() + 20_000), original = operation.original;
  operation.readinessDeadlineAt = deadlineAt;
  while (Date.now() < deadlineAt) {
    const actor = await observeLifecycleActor(surface, expected.sessionId);
    if (actor.hasAuth && actor.uidHash !== original.uidHash || actor.sessionId !== null && actor.sessionId !== original.sessionId ||
        actor.instanceId !== null && actor.instanceId !== original.instanceId ||
        actor.claimedAt !== null && actor.claimedAt !== original.claimedAt || actor.privateAudienceMatches !== true ||
        actor.foreignPendingCount !== 0 || actor.playerRole !== null && actor.playerRole !== 'gm' ||
        actor.hasAuth && actor.instanceId !== null && actor.gmInstanceOwned !== true ||
        actor.phase !== null && actor.phase !== original.phase || actor.cycle !== null && actor.cycle !== original.cycle) {
      assert.fail('The genuine GM reload lost its original identity, claim, private audience, phase or cycle.');
    }
    if (actor.hasAuth && actor.sameActor && actor.sessionId === original.sessionId &&
        actor.playerRole === 'gm' && actor.gmInstanceOwned === true && actor.instanceId === original.instanceId &&
        actor.claimedAt === original.claimedAt && actor.connection === 'live' && actor.freshness === 'server' &&
        Number.isSafeInteger(actor.hydrationRevision) && actor.hydrationRevision >= 1) {
      // A genuine reload accepts its new document generation/hydration. Pin
      // that certificate while retaining the original Auth UID and GM claim.
      assertOriginalActor(actor, actor, { gm: true });
      operation.current = actor;
      const state = await readActionState(surface);
      await verifyGmOperation(surface, operation);
      return { actor, state };
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(200, deadlineAt - Date.now())));
  }
  assert.fail('The genuine GM reload was not accepted within its original remaining operation budget.');
}

async function waitForActionState(surface, predicate, operation, timeoutMs = 15_000) {
  const deadline = Math.min(operation.deadlineAt, Date.now() + timeoutMs);
  while (Date.now() < deadline) {
    await verifyGmOperation(surface, operation);
    const state = await readActionState(surface).catch(() => null);
    await verifyGmOperation(surface, operation);
    if (state && predicate(state)) return state;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  }
  return null;
}

async function waitForSourceAlertRemoval(surface, witness, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let latest = null;
  while (Date.now() < deadline) {
    latest = await readActionState(surface).catch(() => null);
    const alerts = witness.type === 'population' ? latest?.populationAlerts : latest?.unrestAlerts;
    if (liveState(latest, witness.sessionId) &&
        latest.vesselActionRevisions?.[witness.shipId] === witness.sourceRevision + 1 &&
        alerts && !Object.hasOwn(alerts, witness.shipId)) return latest;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  }
  return latest;
}

async function bindCounterGmOperation(surface, operation, expected, context, actorBefore) {
  remainingGmOperation(operation);
  const current = await observeLifecycleActor(surface, expected.sessionId);
  assertOriginalActor(current, current, { gm: true });
  assert.equal(current.sessionId, context.initial.sessionId);
  assert.equal(current.uidHash, expected.uidHash);
  assert.equal(current.uidHash, context.started?.uidHash);
  assert.equal(current.instanceId, expected.instanceId);
  assert.equal(current.instanceId, context.started?.instanceId);
  assert.equal(current.claimedAt, actorBefore?.claimedAt);
  assert.ok(Number.isSafeInteger(actorBefore?.connectionGeneration) && actorBefore.connectionGeneration >= 1);
  assert.equal(current.generation, actorBefore.connectionGeneration);
  assert.ok(Number.isSafeInteger(actorBefore?.hydrationRevision) && actorBefore.hydrationRevision >= 1);
  assert.equal(current.hydrationRevision, actorBefore.hydrationRevision);
  assert.equal(current.phase, actorBefore.phase);
  assert.equal(current.cycle, actorBefore.cycle);
  assert.equal(current.phase, 'active');
  assert.equal(current.cycle, expected.cycle);
  operation.original = current;
  operation.current = current;
  remainingGmOperation(operation);
  return current;
}

async function waitForGmPrivateFeed(surface, operation, classify, readyControl) {
  const panel = surface.page.getByRole('region', { name: 'Facilitator rule call', exact: true });
  const normalFormCurrent = async () => {
    if (new URL(surface.page.url()).hash.slice(1).split('?')[0] !== '/gm' || !await one(panel)) return false;
    for (const label of ['Question or ambiguity', 'Source or reference', 'Decision', 'Audience',
      'Supersedes call ID (optional)']) {
      if (!await one(panel.getByLabel(label, { exact: true }))) return false;
    }
    return true;
  };
  const deadlineAt = operation.readinessDeadlineAt;
  while (Date.now() < deadlineAt) {
    await verifyGmOperation(surface, operation);
    if (!await normalFormCurrent()) return null;
    const state = await readActionState(surface);
    await verifyGmOperation(surface, operation);
    if (Date.now() >= deadlineAt || !liveState(state, operation.original.sessionId) ||
        state.cycle !== operation.original.cycle || state.phase !== operation.original.phase) return null;
    const phase = classify(state);
    if (phase === 'ready') {
      if (!await normalFormCurrent() || readyControl && !await readyControl()) return null;
      await verifyGmOperation(surface, operation);
      return Date.now() < deadlineAt && new URL(surface.page.url()).hash.slice(1).split('?')[0] === '/gm'
        ? state : null;
    }
    // Only an unfilled source feed can await its current subscription. A
    // present wrong result, empty/error census or lost control is terminal.
    if (phase !== 'loading') return null;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, deadlineAt - Date.now())));
  }
  return null;
}

function censusFeedPhase(state) {
  const census = state.gmLoyaltyCensus;
  if (state.gmLoyaltyCensusStatus === 'loading' && census === null) return 'loading';
  if (state.gmLoyaltyCensusStatus !== 'present' || !isRevision(census?.revision) ||
      !Array.isArray(census.entries) || census.entries.some(entry => typeof entry?.uid !== 'string' ||
        entry.uid.length === 0 || typeof entry.kind !== 'string' ||
        typeof entry.suspicion !== 'number' && entry.suspicion !== null ||
        entry.note !== undefined && typeof entry.note !== 'string') ||
      new Set(census.entries.map(entry => entry.uid)).size !== census.entries.length) return 'invalid';
  return 'ready';
}

async function censusProjection(state, targetUid, expected, surface, operation) {
  await verifyGmOperation(surface, operation);
  const entry = state?.gmLoyaltyCensus?.entries?.find(value => value.uid === targetUid);
  if (!entry || state.gmLoyaltyCensusStatus !== 'present' || !isRevision(state.gmLoyaltyCensus?.revision) ||
      !liveState(state, expected.sessionId) || state.cycle !== expected.cycle) return null;
  return { kind: 'facilitator-census', live: true,
    sessionId: state.sessionId, cycle: state.cycle, uidHash: expected.uidHash,
    instanceId: expected.instanceId, revision: state.gmLoyaltyCensus.revision,
    targetUidHash: hashUid(targetUid), noteHash: proofHash(entry.note ?? '') };
}

function ruleCallProjection(state, expected) {
  const call = state?.gmFacilitatorRuleCall;
  if (!call) return null;
  return { kind: 'facilitator-rule-call', live: state.live === true, sessionId: call.sessionId,
    cycle: state.cycle, uidHash: expected.uidHash, instanceId: expected.instanceId,
    revision: call.revision, callId: call.callId, actorUidHash: hashUid(call.actorUid),
    label: call.label, audience: call.audience,
    ambiguityHash: proofHash(call.ambiguity), sourceHash: proofHash(call.source), decisionHash: proofHash(call.decision) };
}

async function captureMountedUiCallable(surface, endpoint, click, operation) {
  const response = await observeUiReceipt({ page: surface.page,
    waitForResponse: () => surface.page.waitForResponse(value => value.request().method() === 'POST' &&
      new URL(value.url()).pathname.endsWith(`/us-central1/${endpoint}`), { timeout: remainingGmOperation(operation, 20_000) }),
    choose: click,
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  return { request: response.request().postDataJSON()?.data,
    response: { httpStatus: response.status(), result: body?.result } };
}

async function enableMountedGmGrant(surface, expected, claimedAt, operation) {
  const access = surface.page.getByRole('button', { name: 'GM ship console read write access', exact: true });
  const captured = await captureMountedUiCallable(surface, 'setGmShipConsoleWriteGrant', async () => {
    await verifyGmOperation(surface, operation);
    const before = await readCertifiedWriteGrant(surface, expected, operation);
    if (!before || before.claimedAt !== claimedAt || before.projection.enabled !== false ||
        !await one(access) || await access.getAttribute('aria-pressed') !== 'false') {
      throw new Error('The original observer is not read-only for its own explicit UI grant.');
    }
    await access.click({ timeout: remainingGmOperation(operation, 35_000) });
    const dialog = surface.page.getByRole('alertdialog', { name: 'Are you sure?', exact: true });
    const confirm = await one(dialog.getByRole('button', { name: 'ARE YOU SURE?', exact: true }));
    if (!confirm) throw new Error('The original observer grant confirmation is unavailable.');
    await verifyGmOperation(surface, operation);
    await confirm.click({ timeout: remainingGmOperation(operation, 35_000) });
  }, operation);
  await verifyGmOperation(surface, operation);
  const after = await readCertifiedWriteGrant(surface, expected, operation);
  const request = captured.request, result = captured.response.result;
  if (Object.keys(request ?? {}).length !== 5 || request?.sessionId !== expected.sessionId ||
      request.instanceId !== expected.instanceId || request.shipId !== 'aegis' || request.enabled !== true ||
      request.claimedAt !== claimedAt || captured.response.httpStatus !== 200 ||
      Object.keys(result ?? {}).length !== 2 || result?.enabled !== true || result.shipId !== 'aegis' ||
      after?.projection.enabled !== true || after.claimedAt !== claimedAt ||
      await access.getAttribute('aria-pressed') !== 'true' ||
      await surface.page.locator('.ship-console').getAttribute('data-observer-mode') !== 'write') {
    throw new Error('The exact original same-document UI enable receipt and source grant are not verified.');
  }
  return { ...captured, rendered: { visible: true, controlPressed: true, observerMode: 'write' },
    afterEnable: { actor: await verifyGmOperation(surface, operation), projection: after.projection } };
}

async function revokeMountedGmGrant(surface, expected, claimedAt, operation) {
  await verifyGmOperation(surface, operation);
  // A cleanup receipt must come from the still-mounted original observer.
  // Returning to that route could mount a new cleanup lifecycle and is not
  // the explicit same-document UI revoke certified by this procedure.
  if (new URL(surface.page.url()).hash !== '#/ships/aegis/observer') return null;
  const mount = await inspectLifecycleObserverMount(surface);
  await verifyGmOperation(surface, operation);
  if (mount.routePath !== '/ships/aegis/observer' || mount.observerMainCount !== 1 ||
      mount.shipId !== 'aegis' || mount.observerMode !== 'write' || mount.roleControlCount !== 1 ||
      !mount.selectedRoleId || mount.selectedRoleValid !== true || mount.loading || mount.failed) return null;
  const before = await readCertifiedWriteGrant(surface, expected, operation).catch(() => null);
  if (!before?.projection.enabled || before.claimedAt !== claimedAt) return null;
  const access = surface.page.getByRole('button', { name: 'GM ship console read write access', exact: true });
  const captured = await captureMountedUiCallable(surface, 'setGmShipConsoleWriteGrant', async () => {
    await verifyGmOperation(surface, operation);
    if (await access.count() !== 1 || !await access.isVisible() || !await access.isEnabled() ||
        await access.getAttribute('aria-pressed') !== 'true' ||
        await surface.page.locator('.ship-console').getAttribute('data-observer-mode') !== 'write') {
      throw new Error('The owned AEGIS write grant is not visible and enabled for revocation.');
    }
    await access.click({ timeout: remainingGmOperation(operation, 35_000) });
  }, operation).catch(() => null);
  if (!captured) return null;
  await verifyGmOperation(surface, operation);
  let visible = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    await verifyGmOperation(surface, operation);
    visible = await access.count() === 1 && await access.isVisible() &&
      await access.getAttribute('aria-pressed') === 'false' &&
      await surface.page.locator('.ship-console').getAttribute('data-observer-mode') === 'read';
    if (visible) break;
    await new Promise(resolve => setTimeout(resolve, remainingGmOperation(operation, 100)));
  }
  const reloaded = await reloadMountedGm(surface, expected, operation);
  const after = await readCertifiedWriteGrant(surface, expected, operation).catch(() => null);
  if (!visible || !after || after.claimedAt !== claimedAt) return null;
  return {
    restore: { request: captured.request, response: captured.response,
      rendered: { visible: true, enabled: false, controlPressed: false, observerMode: 'read' },
      afterReload: { actor: reloaded.actor, projection: after.projection } },
    state: reloaded.state,
    sourceAfter: { live: reloaded.state?.live === true && after.projection.enabled === false, sessionId: reloaded.state?.sessionId,
      cycle: reloaded.state?.cycle, revision: reloaded.state?.vesselActionRevisions?.aegis },
  };
}

function counterGmActorMatches(before, current, context, shipId) {
  return before?.sameActor === true && current?.sameActor === true &&
    current.sessionId === context.initial.sessionId && current.uidHash === before.uidHash &&
    current.uidHash === context.initial.uidHash && current.uidHash === context.started?.uidHash &&
    current.playerRole === 'gm' && current.gmInstanceOwned === true &&
    current.instanceId === before.instanceId && current.instanceId === context.started?.instanceId &&
    current.claimedAt === before.claimedAt && current.phase === 'active' &&
    current.cycle === before.cycle && Number.isSafeInteger(before.connectionGeneration) &&
    current.connectionGeneration === before.connectionGeneration && Number.isSafeInteger(before.hydrationRevision) &&
    current.hydrationRevision === before.hydrationRevision && typeof shipId === 'string' && shipId.length > 0;
}

function counterGmLifecycleMatches(actor, lifecycle, source, sessionId) {
  return actor?.sameActor === true && lifecycle?.sameActor === true &&
    actor.sessionId === sessionId && lifecycle.sessionId === sessionId &&
    actor.uidHash === lifecycle.uidHash && actor.playerRole === lifecycle.playerRole &&
    actor.instanceId === lifecycle.instanceId && actor.gmInstanceOwned === lifecycle.gmInstanceOwned &&
    actor.connection === lifecycle.connection && actor.freshness === lifecycle.freshness &&
    typeof lifecycle.claimedAt === 'string' && lifecycle.claimedAt.length > 0 &&
    Number.isSafeInteger(lifecycle.generation) && lifecycle.generation >= 1 &&
    Number.isSafeInteger(lifecycle.hydrationRevision) && lifecycle.hydrationRevision >= 1 &&
    source?.sessionId === sessionId && source.phase === lifecycle.phase && source.cycle === lifecycle.cycle;
}

function counterGmActorProjection(actor, lifecycle, source) {
  return { ...actor, claimedAt: lifecycle?.claimedAt, connectionGeneration: lifecycle?.generation,
    hydrationRevision: lifecycle?.hydrationRevision, phase: source?.phase, cycle: source?.cycle };
}

function currentShip(state, roleId) {
  const preferred = SHIP_FOR_ROLE[roleId];
  if (preferred && state?.activeVesselIds?.includes(preferred)) return preferred;
  return state?.activeVesselIds?.find(shipId => state.vesselActionRevisions?.[shipId] !== undefined);
}

function mountedTarget(spec, actor, state, expectedOverrides = {}) {
  const target = { ...(expectedOverrides.target ?? {}) };
  const roleId = expectedOverrides.roleId ?? (spec.actorRoleId === 'current-shuttle-holder'
    ? actor?.activeConsoleRoleId : spec.actorRoleId === 'current-ally-holder' ? actor?.activeConsoleRoleId : spec.actorRoleId);
  if (!target.shipId && spec.endpoint === 'repairMaliades') target.shipId = 'dione';
  if (!target.shuttleId && spec.endpoint === 'repairMaliades') target.shuttleId = 'maliades';
  if (!target.shuttleId && spec.endpoint === 'recycleWithBoa') target.shuttleId = 'boa';
  if (!target.shuttleId && spec.endpoint === 'runHighwallMining') target.shuttleId = 'highwall';
  if (!target.shuttleId && (spec.endpoint === 'rollHummingbirdHarvest' || spec.endpoint === 'allocateHummingbirdHarvest')) target.shuttleId = 'hummingbird';
  if (!target.shuttleId && REPAIR_PANELS[spec.endpoint]) target.shuttleId = ({
    repairConsolesFromAlly: 'ally', repairConsolesFromBlacksmith: 'blacksmith',
    repairConsolesFromChacau: 'chacau', repairConsolesFromMacaw: 'macaw',
    repairConsolesFromPhilia: 'philia',
  })[spec.endpoint];
  if (!target.shipId && spec.endpoint === 'runHighwallMining') target.shipId = 'icebreaker';
  if (!target.shipId && ['addShipDamage', 'repairAllShipDamage', 'applyShipCounterSteps', 'dismissPopulationAlert',
    'dismissUnrestAlert', 'resolveShipMutiny', 'scavengeDestroyedShipStores', 'setFighterWingCount',
    'setGmShipConsoleWriteGrant', 'setShipConsoleLock']
    .includes(spec.endpoint)) target.shipId = currentShip(state, roleId);
  if (!target.shipId && REPAIR_PANELS[spec.endpoint]) target.shipId = currentShip(state, roleId);
  if (!target.shuttleId && spec.actorRoleId === 'current-ally-holder') target.shuttleId = 'ally';
  return { target, roleId };
}

async function planPressShuttleTransition({ endpoint, surface, actor, state, origin, context, target }) {
  const page = surface.page;
  const block = reason => ({ offered: false, reason });
  const panel = page.getByRole('region', { name: 'Shuttle departure', exact: true });
  const currentActorMatches = value => value?.sameActor === true && value.sessionId === origin.sessionId &&
    value.uidHash === origin.uidHash && value.profileRoleId === 'press-officer' &&
    value.activeConsoleRoleId === 'press-officer' && value.assignedRoleId === null &&
    value.connection === 'live' && value.freshness === 'server';
  const originalStateMatches = value => pressShuttleOriginAuthorityMatches(origin, value, {
    sessionId: origin.sessionId, uidHash: actor.uidHash, groupId: origin.groupId,
    cycle: origin.cycle, controlRevision: origin.controlRevision, sourceAuthority: origin.sourceAuthority,
  });
  const group = state.pressGroupAuthority;
  const activeVessels = pressActiveVesselIds(state);
  const docking = pressDockingWitness(state);
  const movement = await readShuttleMovement(surface, origin.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
  if (new URL(page.url()).hash !== '#/press' || !currentActorMatches(actor) || !originalStateMatches(state) ||
      !activeVessels || movement === undefined) {
    return block('the original Press document, group, route, or source movement is no longer current');
  }
  const groupBefore = { groupId: group.groupId, fleetGroupVesselIds: [...group.fleetGroupVesselIds], revision: group.revision };
  const authorityBefore = state.pressDocumentAuthority;
  const unchangedSource = async () => {
    const latest = await readActionState(surface, PRESS_SHUTTLE_ID);
    const latestActor = await surface.observe();
    const latestMovement = await readShuttleMovement(surface, origin.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
    const latestActiveVessels = pressActiveVesselIds(latest);
    const latestDocking = pressDockingWitness(latest);
    return latest && currentActorMatches(latestActor) && pressShuttleOriginAuthorityMatches(origin, latest, {
      sessionId: origin.sessionId, uidHash: actor.uidHash, groupId: origin.groupId,
      cycle: origin.cycle, controlRevision: origin.controlRevision, sourceAuthority: origin.sourceAuthority,
    }) && samePressDocumentAuthority(latest.pressDocumentAuthority, authorityBefore) &&
      samePressGroupAuthority(latest.pressGroupAuthority, groupBefore) &&
      JSON.stringify(latestActiveVessels) === JSON.stringify(activeVessels) &&
      JSON.stringify(latestDocking) === JSON.stringify(docking) &&
      JSON.stringify(latestMovement) === JSON.stringify(movement) ? latest : null;
  };
  const actualPanel = async (buttonName, selectLabel, candidatePredicate) => {
    let destination = null;
    if (selectLabel) {
      destination = await selectActualOption(panel.getByLabel(selectLabel, { exact: true }), option =>
        option.offered && option.enabled && candidatePredicate(option.value));
      if (!destination) return null;
      target.destinationShipId = destination.value;
    }
    const button = await one(panel.getByRole('button', { name: buttonName, exact: true }));
    return button ? { destination, button } : null;
  };
  const originInGroup = pressDestinationIsCurrentGroupMember(state, origin, origin.originShipId) ||
    state.pressGroupAuthority.fleetGroupVesselIds.includes(origin.originShipId) &&
      state.activeVesselIds?.includes(origin.originShipId) === true;

  if (endpoint === 'requestShuttleDeparture') {
    if (movement !== null || docking.dockingCount !== 1 || docking.originShipId !== origin.originShipId ||
        !originInGroup) {
      return block('the original Press shuttle is not uniquely docked at its current active same-group origin');
    }
    const controls = await actualPanel('Request departure', 'Destination ship', value =>
      value !== origin.originShipId && pressDestinationIsCurrentGroupMember(state, origin, value));
    if (!controls) return block('no enabled source-offered same-group SNN destination and Request control is available');
    const transitionBefore = shuttleMovementWitness(origin.sessionId, PRESS_SHUTTLE_ID, origin.uidHash,
      origin.groupId, origin.controlRevision, origin.cycle, null);
    return { offered: true, transitionBefore, pressOriginAuthority: origin,
      pressSourceAuthorityBefore: authorityBefore, pressGroupAuthorityBefore: groupBefore,
      pressActiveVesselIdsBefore: activeVessels, pressDockingBefore: docking, click: async () => {
        const latest = await unchangedSource();
        const count = await controls.button.count();
        const visible = await controls.button.isVisible();
        const enabled = await controls.button.isEnabled();
        const selected = await panel.getByLabel('Destination ship', { exact: true }).inputValue();
        if (!latest || count !== 1 || !visible || !enabled || selected !== target.destinationShipId) {
          throw new Error('The original Press holder, unique docking, group destination, or Request control changed before click.');
        }
        await controls.button.click();
      } };
  }

  if (endpoint === 'beginShuttleTransit') {
    const prior = context.pressShuttleDepartureWitness;
    if (!validPressDepartureWitness(prior, origin, movement?.destinationShipId) ||
        !movement || movement.status !== 'requested' || movement.originShipId !== origin.originShipId ||
        movement.requestId !== prior.departureRequestId || movement.destinationShipId !== prior.destinationShipId ||
        movement.holderUidHash !== origin.uidHash || movement.groupId !== origin.groupId ||
        movement.controlRevision !== origin.controlRevision || movement.cycle !== origin.cycle ||
        docking.dockingCount !== 1 || docking.originShipId !== origin.originShipId ||
        !pressDestinationIsCurrentGroupMember(state, origin, movement.destinationShipId)) {
      return block('the same Press source-accepted departure request, origin docking, or destination is unavailable');
    }
    const button = await one(panel.getByRole('button', { name: 'Begin transit', exact: true }));
    if (!button) return block('the current source Press departure does not offer Begin transit');
    target.departureRequestId = prior.departureRequestId;
    target.destinationShipId = prior.destinationShipId;
    const transitionBefore = shuttleMovementWitness(origin.sessionId, PRESS_SHUTTLE_ID, origin.uidHash,
      origin.groupId, origin.controlRevision, origin.cycle, movement);
    return { offered: true, transitionBefore, pressOriginAuthority: origin,
      pressShuttleDepartureWitness: prior, pressSourceAuthorityBefore: authorityBefore,
      pressGroupAuthorityBefore: groupBefore, pressActiveVesselIdsBefore: activeVessels,
      pressDockingBefore: docking, click: async () => {
        if (!await unchangedSource() || await button.count() !== 1 || !await button.isVisible() || !await button.isEnabled()) {
          throw new Error('The original Press Request, current holder, or Begin transit control changed before click.');
        }
        await button.click();
      } };
  }

  const prior = context.pressShuttleTransitWitness;
  if (!validPressDepartureWitness(context.pressShuttleDepartureWitness, origin, prior?.destinationShipId) ||
      !validPressTransitWitness(prior, origin, context.pressShuttleDepartureWitness, movement?.destinationShipId) ||
      !movement || movement.status !== 'in-transit' || movement.requestId !== prior.departureRequestId ||
      movement.transitRequestId !== prior.transitRequestId || movement.destinationShipId !== prior.destinationShipId ||
      movement.revision !== prior.transitRevision || movement.requestedAt !== prior.requestedAt ||
      movement.departedAt !== prior.departedAt || movement.arrivesAt !== prior.arrivesAt ||
      movement.holderUidHash !== origin.uidHash || movement.groupId !== origin.groupId ||
      movement.controlRevision !== origin.controlRevision || movement.cycle !== origin.cycle ||
      docking.dockingCount !== 0 || !pressDestinationIsCurrentGroupMember(state, origin, movement.destinationShipId)) {
    return block('the same Press source-accepted transit and current in-flight group state are unavailable');
  }
  const controls = await actualPanel('Retarget shuttle', 'New destination ship', value =>
    value !== prior.destinationShipId && value !== origin.originShipId &&
    pressDestinationIsCurrentGroupMember(state, origin, value));
  if (!controls) return block('no enabled different same-group SNN destination and Retarget control is available');
  target.departureRequestId = prior.departureRequestId;
  target.transitRequestId = prior.transitRequestId;
  target.destinationShipId = controls.destination.value;
  target.movementRevision = prior.transitRevision;
  const transitionBefore = shuttleMovementWitness(origin.sessionId, PRESS_SHUTTLE_ID, origin.uidHash,
    origin.groupId, origin.controlRevision, origin.cycle, movement);
  return { offered: true, transitionBefore, pressOriginAuthority: origin,
    pressShuttleDepartureWitness: context.pressShuttleDepartureWitness,
    pressShuttleTransitWitness: prior, pressSourceAuthorityBefore: authorityBefore,
    pressGroupAuthorityBefore: groupBefore, pressActiveVesselIdsBefore: activeVessels,
    pressDockingBefore: docking, click: async () => {
      if (!await unchangedSource() || await controls.button.count() !== 1 ||
          !await controls.button.isVisible() || !await controls.button.isEnabled() ||
          await panel.getByLabel('New destination ship', { exact: true }).inputValue() !== target.destinationShipId) {
        throw new Error('The original Press transit, group destination, or Retarget control changed before click.');
      }
      await controls.button.click();
  } };
}

async function planPressShuttleArrival({ surface, actor, state, origin, context, target }) {
  const page = surface.page;
  const panel = page.getByRole('region', { name: 'Shuttle departure', exact: true });
  const block = reason => ({ offered: false, reason });
  const automatic = context.pressShuttleArrivalCaptureMode === 'automatic-source-effect';
  const manual = !automatic;
  const priorWitness = context.pressShuttleArrivalWitness;
  const departureWitness = context.pressShuttleDepartureWitness;
  const transitWitness = context.pressShuttleTransitWitness;
  if (!validPressDepartureWitness(departureWitness, origin, transitWitness?.destinationShipId) ||
      !validPressTransitWitness(transitWitness, origin, departureWitness, transitWitness?.destinationShipId) ||
      !validPressArrivalWitness(priorWitness) ||
      priorWitness.departureRequestId !== departureWitness.departureRequestId ||
      priorWitness.transitRequestId !== transitWitness.transitRequestId ||
      priorWitness.destinationShipId === transitWitness.destinationShipId ||
      priorWitness.transitRevision !== transitWitness.transitRevision + 1 ||
      priorWitness.requestedAt !== transitWitness.requestedAt ||
      Date.parse(priorWitness.departedAt) < Date.parse(transitWitness.departedAt) ||
      Date.parse(priorWitness.departedAt) >= Date.parse(transitWitness.arrivesAt) ||
      !samePressOriginAuthority(pressOriginFromArrivalWitness(priorWitness), origin)) {
    return block('the exact original Press Request, Begin, and Retarget witnesses are required for arrival');
  }
  if (target.movementBefore === undefined) {
    target.movementBefore = await readShuttleMovement(surface, origin.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
  }
  const movement = target.movementBefore;
  if (movement === undefined) return block('the current Press source transit document is not readable');
  const readiness = pressSourceTimedArrivalReady(state, movement, origin.sessionId, origin, priorWitness,
    { armAutomatic: automatic });
  if (new URL(page.url()).hash !== '#/press' || !readiness) {
    return block('the original Press source transit has not reached the natural mounted arrival window');
  }
  const currentActorMatches = value => value?.sameActor === true && value.sessionId === origin.sessionId &&
    value.uidHash === origin.uidHash && value.profileRoleId === 'press-officer' &&
    value.activeConsoleRoleId === 'press-officer' && value.assignedRoleId === null &&
    value.connection === 'live' && value.freshness === 'server';
  const activeVessels = pressActiveVesselIds(state);
  const docking = pressDockingWitness(state);
  const groupBefore = { groupId: state.pressGroupAuthority.groupId,
    fleetGroupVesselIds: [...state.pressGroupAuthority.fleetGroupVesselIds],
    revision: state.pressGroupAuthority.revision };
  if (!currentActorMatches(actor) || !activeVessels || docking.dockingCount !== 0) {
    return block('the original Press holder, current group, or undocked transit state is no longer available');
  }
  const completeControl = panel.getByRole('button', { name: 'Complete arrival', exact: true });
  const retryControl = panel.getByRole('button', { name: 'Retry arrival', exact: true });
  if (await retryControl.count() !== 0) return block('the mounted Press arrival control is a retry; the proof is single-shot');
  target.departureRequestId = readiness.before.departureRequestId;
  target.transitRequestId = readiness.before.transitRequestId;
  target.destinationShipId = readiness.before.destinationShipId;
  target.movementRevision = readiness.before.transitRevision;
  const arrival = {
    ...(automatic ? { captureMode: 'automatic-source-effect' } : {}),
    ...(!automatic ? { readyControl: { panel: 'Shuttle departure', label: 'Complete arrival',
      visible: true, enabled: true, sessionId: state.sessionId, cycle: state.cycle,
      transitRequestId: readiness.before.transitRequestId, observedAt: new Date(readiness.observedAtMs).toISOString() } } : {}),
    priorWitness, authorityBefore: readiness.sourceAuthority,
    groupAuthorityBefore: groupBefore, before: readiness.before,
    beforeProjection: readiness.beforeProjection,
    ...(automatic ? { automaticObservation: { kind: 'source-useEffect', panel: 'Shuttle departure',
      armedAt: new Date(readiness.observedAtMs).toISOString(), arrivesAt: readiness.before.arrivesAt,
      remainingMs: readiness.remainingMs, responseObservedAt: null } } : {}),
  };
  target.arrival = arrival;
  const originalAuthority = readiness.sourceAuthority;
  const originalGroup = groupBefore;
  const originalBefore = readiness.before;
  const originalProjection = readiness.beforeProjection;
  const validateLatest = async ({ armAutomatic } = {}) => {
    const latest = await readActionState(surface, PRESS_SHUTTLE_ID);
    const currentMovement = await readShuttleMovement(surface, origin.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
    const latestReadiness = pressSourceTimedArrivalReady(latest, currentMovement, origin.sessionId,
      origin, priorWitness, { armAutomatic });
    const latestActor = await surface.observe();
    const retryCount = await retryControl.count();
    const completeCount = await completeControl.count();
    if (!latestReadiness || !currentActorMatches(latestActor) ||
        !samePressDocumentAuthority(latestReadiness.sourceAuthority, originalAuthority) ||
        !samePressGroupAuthority(latest.pressGroupAuthority, originalGroup) ||
        JSON.stringify(latestReadiness.before) !== JSON.stringify(originalBefore) ||
        JSON.stringify(latestReadiness.beforeProjection) !== JSON.stringify(originalProjection) ||
        JSON.stringify(pressDockingWitness(latest)) !== JSON.stringify(docking) || retryCount !== 0 ||
        automatic && completeCount !== 0 || manual && (completeCount !== 1 ||
          !await completeControl.isVisible() || !await completeControl.isEnabled())) return null;
    return latestReadiness;
  };
  if (automatic) {
    if (await completeControl.count() !== 0) return block('the automatic Press arrival must arm before a manual completion control appears');
    return { offered: true, arrival, pressOriginAuthority: origin,
      pressShuttleDepartureWitness: departureWitness, pressShuttleTransitWitness: transitWitness,
      pressGroupAuthorityBefore: groupBefore, pressActiveVesselIdsBefore: activeVessels,
      pressDockingBefore: docking, observe: async () => {
        const latestReadiness = await validateLatest({ armAutomatic: true });
        if (!latestReadiness) throw new Error('The original Press source transit, group, or pre-arrival window changed before automatic observation.');
        arrival.automaticObservation.armedAt = new Date(latestReadiness.observedAtMs).toISOString();
        arrival.automaticObservation.remainingMs = latestReadiness.remainingMs;
      } };
  }
  if (await completeControl.count() !== 1 || !await completeControl.isVisible() || !await completeControl.isEnabled()) {
    return block('the actual source-mounted Complete arrival control is not visible and enabled');
  }
  return { offered: true, arrival, pressOriginAuthority: origin,
    pressShuttleDepartureWitness: departureWitness, pressShuttleTransitWitness: transitWitness,
    pressGroupAuthorityBefore: groupBefore, pressActiveVesselIdsBefore: activeVessels,
    pressDockingBefore: docking, click: async () => {
      const latestReadiness = await validateLatest();
      if (!latestReadiness) throw new Error('The original Press source transit or natural arrival-ready control changed before click.');
      await completeControl.click();
    } };
}

async function planFor({ spec, surface, actor, state, context, target, gmOperation }) {
  const page = surface.page;
  const endpoint = spec.endpoint;
  const block = reason => ({ offered: false, reason });
  const unavailableGmForm = (reason, stage = 'mount') => ({ ...block(reason),
    ...(gmOperation?.formObservation ? { formDiagnostic: { ...gmOperation.formObservation, stage,
      ...(stage === 'writable' ? { controlsWritable: false } : {}) } } : {}) });
  const click = async locator => {
    const actual = await one(locator);
    if (!actual) return block('the exact source-rendered control is absent, disabled, or ambiguous');
    return { offered: true, click: () => actual.click() };
  };
  if (['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit',
    'completeShuttleArrival'].includes(endpoint) && context.pressShuttleOriginAuthority) {
    if (target.shuttleId !== PRESS_SHUTTLE_ID || actor?.profileRoleId !== 'press-officer' ||
        actor?.activeConsoleRoleId !== 'press-officer' || actor?.assignedRoleId !== null) {
      return block('the source-mounted Press action is not under the original Press role and SNN control');
    }
    if (endpoint === 'completeShuttleArrival') {
      return planPressShuttleArrival({ surface, actor, state, origin: context.pressShuttleOriginAuthority,
        context, target });
    }
    return planPressShuttleTransition({ endpoint, surface, actor, state,
      origin: context.pressShuttleOriginAuthority, context, target });
  }
  if (UNVERIFIABLE_GM_CHOICES.has(endpoint)) return block(UNVERIFIABLE_GM_CHOICE_REASONS[endpoint] ?? UNVERIFIABLE_GM_CHOICE_REASON);
  let originalGm;
  if (CERTIFIED_GM_RECIPES.has(endpoint)) {
    try {
      remainingGmOperation(gmOperation);
      originalGm = await observeLifecycleActor(surface, context.initial.sessionId);
      assertOriginalActor(originalGm, originalGm, { gm: true });
      if (originalGm.uidHash !== context.initial.uidHash || originalGm.uidHash !== context.started?.uidHash ||
          originalGm.instanceId !== context.started?.instanceId ||
          originalGm.uidHash !== actor.uidHash || originalGm.sessionId !== context.initial.sessionId ||
          originalGm.instanceId !== actor.instanceId || originalGm.phase !== 'active' || originalGm.cycle !== state.cycle ||
          !Number.isSafeInteger(originalGm.hydrationRevision) || originalGm.hydrationRevision < 1 ||
          typeof originalGm.claimedAt !== 'string' || !Number.isFinite(Date.parse(originalGm.claimedAt))) {
        return block('the original current GM document, claim or private audience is not verified');
      }
    } catch { return block('the original current GM document, claim or private audience is not verified'); }
    target.gmRecipeAuthority = originalGm;
    gmOperation.original = originalGm;
    gmOperation.current = originalGm;
    gmOperation.readinessDeadlineAt = Math.min(gmOperation.deadlineAt, Date.now() + 20_000);
  }
  const verifyGmDocument = () => verifyGmOperation(surface, gmOperation);
  const pressMountedRoute = target.shuttleId === PRESS_SHUTTLE_ID &&
    context.pressShuttleOriginAuthority?.shuttleId === PRESS_SHUTTLE_ID &&
    actor.activeConsoleRoleId === 'press-officer';
  if (target.shuttleId && new URL(page.url()).hash !== `#/shuttles/${target.shuttleId}`) {
    if (pressMountedRoute) {
      if (new URL(page.url()).hash !== '#/press') return block('the original Press holder is not on the source-mounted Press console route');
    } else {
      const route = page.locator(`a[href$="/shuttles/${target.shuttleId}"]`);
      const offeredRoute = await one(route);
      if (!offeredRoute) return block('the selected original actor has no current visible normal-navigation link to this craft console');
      await offeredRoute.click();
      await page.waitForURL(url => url.hash === `#/shuttles/${target.shuttleId}`, { timeout: 10_000 });
      const afterNavigation = await surface.observe();
      if (afterNavigation.uidHash !== actor.uidHash || afterNavigation.sessionId !== context.initial.sessionId ||
          afterNavigation.activeConsoleRoleId !== actor.activeConsoleRoleId || afterNavigation.connection !== 'live' ||
          afterNavigation.freshness !== 'server') return block('normal craft navigation changed actor, role, session, or freshness');
    }
  }

  if (endpoint === 'setGmShipConsoleWriteGrant' || endpoint === 'setShipConsoleLock') {
    if (target.shipId !== 'aegis' || !state.activeVesselIds?.includes('aegis')) {
      return block('AEGIS is not the source-projected active vessel for this current GM instance');
    }
    const gmExpected = { sessionId: context.initial.sessionId, uidHash: actor.uidHash,
      instanceId: actor.instanceId, cycle: state.cycle };
    const onRouteActor = await goToShipObserver(surface, gmOperation)
      .catch(() => null);
    if (!onRouteActor || onRouteActor.playerRole !== 'gm') return block('the original owned GM could not reach the mounted AEGIS observer UI');
    const grant = await readCertifiedWriteGrant(surface, gmExpected, gmOperation).catch(() => null);
    if (!grant || grant.projection.cycle !== state.cycle) return block('the current owned GM lease and AEGIS grant projection could not be verified');
    target.gmGrantBefore = grant.projection;
    target.gmClaimedAt = grant.claimedAt;
    const lockRevision = state.vesselActionRevisions?.aegis;
    const lockPanel = page.getByRole('region', { name: 'ICN console lock', exact: true });
    const releaseControl = lockPanel.getByRole('button', { name: 'Release ICN console lock', exact: true });
    const lockMounted = state.shipConsoleLocks?.aegis === true && isRevision(lockRevision) &&
      await releaseControl.count() === 1 && await releaseControl.isVisible();

    if (endpoint === 'setGmShipConsoleWriteGrant') {
      if (grant.projection.enabled) return block('the current owned GM already has the AEGIS write grant; no toggle is attempted');
      if (!lockMounted) return block('AEGIS is not source-locked at a current vessel action revision before grant enablement');
      const control = await one(page.getByRole('button', { name: 'GM ship console read write access', exact: true }));
      if (!control || await control.getAttribute('aria-pressed') !== 'false') return block('the actual AEGIS observer access control is not visibly read-only');
      return { offered: true, beforeProjection: grant.projection, click: async () => {
        await verifyGmDocument();
        const latestGrant = await readCertifiedWriteGrant(surface, gmExpected, gmOperation);
        const currentState = await readActionState(surface);
        if (!latestGrant || latestGrant.projection.enabled || latestGrant.claimedAt !== target.gmClaimedAt ||
            !liveState(currentState, gmExpected.sessionId) || currentState.shipConsoleLocks?.aegis !== true ||
            currentState.vesselActionRevisions?.aegis !== lockRevision ||
            currentState.cycle !== state.cycle || !currentState.activeVesselIds?.includes('aegis') ||
            await control.getAttribute('aria-pressed') !== 'false') {
          throw new Error('Current GM lease, AEGIS activity, or source write-grant control changed before the UI confirmation.');
        }
        await control.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
        const dialog = page.getByRole('alertdialog', { name: 'Are you sure?', exact: true });
        const confirm = await one(dialog.getByRole('button', { name: 'ARE YOU SURE?', exact: true }));
        if (!confirm) throw new Error('The visible source confirmation for AEGIS write access is unavailable.');
        await verifyGmDocument();
        await confirm.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
        target.gmGrantEnableAttempted = true;
      } };
    }

    if (grant.projection.enabled !== false || !lockMounted) {
      return block('AEGIS must be source-locked at a current vessel action revision with the original GM visibly read-only before its own UI grant');
    }
    target.gmLockBefore = { kind: 'ship-console-lock', live: true, sessionId: state.sessionId,
      cycle: state.cycle, uidHash: actor.uidHash, instanceId: actor.instanceId, shipId: 'aegis',
      locked: true, revision: lockRevision, grantEnabled: false };
    if (await releaseControl.count() !== 1 || !await releaseControl.isVisible()) {
      return block('the actual AEGIS release-lock control is absent or ambiguous');
    }
    return { offered: true, click: async () => {
      await verifyGmDocument();
      const latestGrant = await readCertifiedWriteGrant(surface, gmExpected, gmOperation);
      const currentState = await readActionState(surface);
      if (latestGrant?.projection.enabled !== false || currentState.shipConsoleLocks?.aegis !== true ||
          currentState.vesselActionRevisions?.aegis !== lockRevision ||
          latestGrant.claimedAt !== target.gmClaimedAt) {
        throw new Error('The current AEGIS lock, read-only authority or vessel revision changed before the explicit UI grant.');
      }
      target.gmLockGrantEnable = await enableMountedGmGrant(surface, gmExpected, target.gmClaimedAt, gmOperation);
      const grantedState = await readActionState(surface);
      await verifyGmDocument();
      if (!liveState(grantedState, gmExpected.sessionId) || grantedState.cycle !== state.cycle ||
          grantedState.shipConsoleLocks?.aegis !== true || grantedState.vesselActionRevisions?.aegis !== lockRevision ||
          !grantedState.activeVesselIds?.includes('aegis') || !await one(releaseControl)) {
        throw new Error('The enabled original observer no longer offers this exact current source lock release.');
      }
      target.gmLockBefore.grantEnabled = target.gmLockGrantEnable.afterEnable.projection.enabled;
      await releaseControl.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
    } };
  }

  if (endpoint === 'setFacilitatorCensusNote') {
    if (!await goToGmFormRoute(surface, gmOperation)) return block('the original GM has no exact mounted normal route to the census form');
    // An existing row is only a mount hint. Choose the target and revision
    // from the current private source after its original readiness completes.
    const hint = censusFeedPhase(state) === 'ready' ? state.gmLoyaltyCensus.entries[0] : null;
    const mountedControl = hint ? page.getByLabel(`Facilitator note for ${hint.uid}`, { exact: true })
      : page.getByRole('region', { name: 'Facilitator rule call', exact: true });
    if (!await waitForMountedGmForm(surface, mountedControl, gmOperation)) return unavailableGmForm('the actual current census row note control is not offered');
    const censusState = await waitForGmPrivateFeed(surface, gmOperation, censusFeedPhase);
    if (!censusState) {
      return block('the current facilitator census and revision are not source-projected');
    }
    const census = censusState.gmLoyaltyCensus;
    const entry = census.entries.find(value => typeof value?.uid === 'string' && value.uid.length > 0);
    if (!entry) return block('the current source census has no eligible target entry');
    target.censusUid = entry.uid;
    target.censusNote = 'Automated virtual personas only; 0 physical humans.';
    target.censusBefore = { kind: 'facilitator-census', live: true, sessionId: censusState.sessionId,
      cycle: censusState.cycle, uidHash: actor.uidHash, instanceId: actor.instanceId, revision: census.revision,
      targetUidHash: hashUid(entry.uid), entryPresent: true };
    const noteField = page.getByLabel(`Facilitator note for ${entry.uid}`, { exact: true });
    const row = noteField.locator('xpath=ancestor::tr');
    const save = await one(row.getByRole('button', { name: 'Save note', exact: true }));
    if (!save || !await one(noteField)) return unavailableGmForm('the actual current census row note control is not offered', 'writable');
    return { offered: true, expectedSourceRevision: census.revision, click: async () => {
      await verifyGmDocument();
      const latest = await readActionState(surface);
      const liveEntry = latest.gmLoyaltyCensus?.entries?.find(value => value.uid === target.censusUid);
      if (!liveState(latest, context.initial.sessionId) || latest.cycle !== state.cycle ||
          latest.gmLoyaltyCensusStatus !== 'present' || latest.gmLoyaltyCensus?.revision !== census.revision || !liveEntry ||
          await noteField.isEnabled() !== true) {
        throw new Error('The actual census target or source revision changed before saving the note.');
      }
      await noteField.fill(target.censusNote, { timeout: remainingGmOperation(gmOperation, 35_000) });
      await verifyGmDocument();
      const afterInput = await readActionState(surface);
      if (!liveState(afterInput, context.initial.sessionId) || afterInput.cycle !== state.cycle ||
          afterInput.gmLoyaltyCensusStatus !== 'present' || afterInput.gmLoyaltyCensus?.revision !== census.revision ||
          !afterInput.gmLoyaltyCensus.entries.some(value => value.uid === target.censusUid)) {
        throw new Error('The actual census source changed while filling the mounted note.');
      }
      if (!await one(save)) throw new Error('The actual census save control is no longer enabled.');
      await save.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
    } };
  }

  if (endpoint === 'authorFacilitatorRuleCall') {
    const rule = state.gmFacilitatorRuleCall;
    if (rule && (rule.sessionId !== context.initial.sessionId || !isRevision(rule.revision))) {
      return block('the existing facilitator rule-call source revision is malformed or foreign');
    }
    target.ruleCallRevision = rule?.revision ?? 0;
    target.ruleCallInput = { ambiguity: 'How is attendance represented in this virtual rehearsal?',
      source: 'The mounted full-game training disclosure and simulated-demo attendance mode',
      decision: 'Only named automated Auth personas are represented; no physical humans or device attendance is proved.',
      audience: 'gm-only' };
    if (!await goToGmFormRoute(surface, gmOperation)) return block('the original GM has no exact mounted normal route to the rule-call form');
    const panel = page.getByRole('region', { name: 'Facilitator rule call', exact: true });
    if (!await waitForMountedGmForm(surface, panel, gmOperation)) return unavailableGmForm('the actual source rule-call form is not mounted and writable');
    const ambiguity = panel.getByLabel('Question or ambiguity', { exact: true });
    const source = panel.getByLabel('Source or reference', { exact: true });
    const decision = panel.getByLabel('Decision', { exact: true });
    const audience = panel.getByLabel('Audience', { exact: true });
    const supersedes = panel.getByLabel('Supersedes call ID (optional)', { exact: true });
    const record = panel.getByRole('button', { name: 'Record rule call', exact: true });
    if (!await one(panel) || await record.count() !== 1 || !await record.isVisible() ||
        !await one(ambiguity) || !await one(source) || !await one(decision) ||
        !await one(audience) || !await one(supersedes)) return unavailableGmForm('the actual source rule-call form is not mounted and writable', 'writable');
    return { offered: true, click: async () => {
      await verifyGmDocument();
      const latest = await readActionState(surface);
      const latestRule = latest.gmFacilitatorRuleCall;
      if (!liveState(latest, context.initial.sessionId) || latest.cycle !== state.cycle ||
          (latestRule?.revision ?? 0) !== target.ruleCallRevision ||
          latestRule && latestRule.sessionId !== context.initial.sessionId) {
        throw new Error('The facilitator rule-call revision changed before recording the mounted decision.');
      }
      await ambiguity.fill(target.ruleCallInput.ambiguity, { timeout: remainingGmOperation(gmOperation, 35_000) });
      await source.fill(target.ruleCallInput.source, { timeout: remainingGmOperation(gmOperation, 35_000) });
      await decision.fill(target.ruleCallInput.decision, { timeout: remainingGmOperation(gmOperation, 35_000) });
      await audience.selectOption('gm-only', { timeout: remainingGmOperation(gmOperation, 35_000) });
      await supersedes.fill('', { timeout: remainingGmOperation(gmOperation, 35_000) });
      await verifyGmDocument();
      const afterInput = await readActionState(surface), afterRule = afterInput.gmFacilitatorRuleCall;
      if (!liveState(afterInput, context.initial.sessionId) || afterInput.cycle !== state.cycle ||
          (afterRule?.revision ?? 0) !== target.ruleCallRevision ||
          afterRule && afterRule.sessionId !== context.initial.sessionId) {
        throw new Error('The facilitator rule-call source changed while filling the mounted decision.');
      }
      if (!await one(record)) throw new Error('The filled source rule-call form does not enable Record rule call.');
      await record.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
    } };
  }

  if (endpoint === 'allocateHummingbirdHarvest' || endpoint === 'rollHummingbirdHarvest') {
    const panel = page.getByRole('region', { name: 'Hummingbird resource harvesting', exact: true });
    const name = endpoint === 'rollHummingbirdHarvest' ? 'Roll 2d6 for harvest' : /^Die [12]:/;
    const locator = panel.getByRole('button', { name, exact: typeof name === 'string' });
    const actual = await one(locator.first());
    return actual ? { offered: true, click: () => actual.click() } : block('no current server-authorized Hummingbird roll/allocation control is offered');
  }

  if (endpoint === 'chooseBoaMissionReclamationOpportunity') {
    const workspace = await readBoaWorkspace(surface, context.initial.sessionId).catch(() => null);
    const available = workspace?.opportunities?.find(item => item.taskIds.length > 0);
    if (!workspace || !available) return block('the authenticated Boa workspace has no current unstarted printed task');
    target.opportunityId = available.id;
    target.opportunityIndex = workspace.opportunities.indexOf(available);
    target.taskId = available.taskIds[0];
    target.expectedChoiceRevision = available.choiceRevision;
    const locations = page.getByRole('region', { name: 'Current fleet mission locations', exact: true });
    const selection = page.getByRole('region', { name: 'Mission task selection', exact: true });
    return { offered: true, expectedChoiceRevision: available.choiceRevision,
      click: async () => {
        if (!await selection.count() || !await selection.isVisible()) {
          const locationButtons = locations.getByRole('button');
          if (!await locationButtons.count()) throw new Error('Boa mission locations disappeared before selection.');
          const first = locationButtons.nth(target.opportunityIndex);
          if (!await first.isEnabled()) throw new Error('The printed Boa location is no longer selectable.');
          await first.click();
        }
        const chosen = await one(selection.locator(`input[type="radio"][value="${target.taskId}"]`));
        if (!chosen) throw new Error('No live printed mission task is selectable.');
        const apply = await one(selection.getByRole('button', { name: /^Apply Boa reclamation to / }));
        if (!apply) throw new Error('The selected task is not available for the current mission.');
        await chosen.check();
        await apply.click();
      } };
  }

  if (endpoint === 'recycleWithBoa') {
    const panel = page.getByRole('region', { name: 'Boa recycling', exact: true });
    const docking = state.shuttleDockings?.filter(row => row.shuttleId === 'boa') ?? [];
    if (docking.length !== 1 || state.shuttleFuelled?.boa !== true || state.turnPhase?.airspace?.state !== 'lifted')
      return block('Boa must be uniquely docked, fuelled, and in the live Coordination window');
    const host = docking[0].shipId, resources = state.shipResources?.[host];
    if (!resources) return block('the current docked host inventory is not server-projected');
    const options = Object.entries(RESOURCE_COSTS).map(([value, cost]) => ({ value, cost,
      offered: true, enabled: Number.isSafeInteger(resources[value]) && resources[value] >= cost }));
    const chosen = chooseOfferedAffordableOption(options, Number.MAX_SAFE_INTEGER);
    if (!chosen) return block('no printed Boa recipe is currently affordable from the docked host');
    target.hostShipId = host;
    target.balanceSource = 'boa-host';
    target.expectedCost = { resource: chosen.value, amount: chosen.cost, direction: 'debit' };
    const select = panel.getByLabel('Resource to recycle', { exact: true });
    const button = panel.getByRole('button', { name: /^Recycle .* for 1 Scrap$/ });
    return { offered: true, expectedCost: { resource: chosen.value, amount: chosen.cost, direction: 'debit' },
      click: async () => { await select.selectOption(chosen.value); const actual = await one(button); if (!actual) throw new Error('The actual Boa exchange is not enabled.'); await actual.click(); } };
  }

  if (REPAIR_PANELS[endpoint]) {
    const panel = page.getByRole('region', { name: REPAIR_PANELS[endpoint], exact: true });
    const boxes = panel.getByRole('checkbox');
    const apply = panel.getByRole('button', { name: 'Repair selected consoles', exact: true });
    const shuttleId = endpoint === 'repairConsolesFromAlly' ? 'ally' : endpoint === 'repairConsolesFromBlacksmith' ? 'blacksmith'
      : endpoint === 'repairConsolesFromChacau' ? 'chacau' : endpoint === 'repairConsolesFromMacaw' ? 'macaw' : 'philia';
    const docking = state.shuttleDockings?.filter(row => row.shuttleId === shuttleId) ?? [];
    if (docking.length === 1) target.hostShipId = docking[0].shipId;
    target.balanceSource = endpoint === 'repairConsolesFromMacaw' ? 'macaw-cargo' : 'maliades-host';
    target.expectedCost = endpoint === 'repairConsolesFromMacaw'
      ? { resource: 'scrap', amount: 1, direction: 'debit' }
      : { resource: 'materials', amount: 4, direction: 'debit' };
    return { offered: true, expectedCost: target.expectedCost, click: async () => {
      const first = await one(boxes.first());
      if (!first) throw new Error('No actually damaged console is offered for this repair.');
      await first.check();
      target.selectedRepairCount = 1;
      const actual = await one(apply); if (!actual) throw new Error('The selected current damage is not repairable.');
      await actual.click();
    } };
  }

  if (endpoint === 'repairMaliades') {
    const panel = page.getByRole('region', { name: 'Maliades operations', exact: true });
    const docking = state.shuttleDockings?.filter(row => row.shuttleId === 'maliades') ?? [];
    if (docking.length === 1) target.hostShipId = docking[0].shipId;
    target.balanceSource = 'maliades-host';
    target.expectedCost = { resource: 'materials', amount: 1, direction: 'debit' };
    return click(panel.getByRole('button', { name: 'Repair 1 damage', exact: true }));
  }
  if (endpoint === 'runHighwallMining') {
    const panel = page.getByRole('region', { name: 'Highwall mining operations', exact: true });
    const options = ['Roll 1d6 materials', 'Roll 3d6 strytium ore'];
    for (const name of options) {
      const action = await one(panel.getByRole('button', { name, exact: true }));
      if (action) return { offered: true, click: () => action.click() };
    }
    return block('no source-authorized Highwall operation is offered this cycle');
  }

  if (endpoint === 'rechargeHostConsoleFromShuttle') {
    const panel = page.getByRole('region', { name: 'Service shuttle recharge', exact: true });
    const memberScoped = target.shuttleId !== PRESS_SHUTTLE_ID;
    const docking = state.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
    const control = state.shuttleControl?.[target.shuttleId];
    if (docking.length !== 1 || !control || hashUid(control.holderUid) !== actor.uidHash || !isRevision(control.revision)) {
      return block('the current actor must hold the service shuttle at one unique docked host');
    }
    target.hostShipId = docking[0].shipId;
    const hostMaintenance = state.maintenanceCycles?.[target.hostShipId];
    const serviceLedger = state.serviceShuttleRecharges?.[target.shuttleId];
    const serviceRevision = serviceLedger?.revision ?? 0;
    const groupId = memberScoped
      ? currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
        uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
        hostShipId: target.hostShipId })
      : state.shipFleetGroupIds?.[target.hostShipId];
    if (!state.activeVesselIds?.includes(target.hostShipId) || typeof groupId !== 'string' ||
        state.turnPhase?.turn !== state.cycle || state.turnPhase?.airspace?.state !== 'lifted' ||
        state.turnPhase?.timerPause !== undefined || state.shuttleFuelled?.[target.shuttleId] !== true ||
        state.shipDamage?.[target.hostShipId]?.destroyed === true ||
        !hostMaintenance || hostMaintenance.turn !== state.cycle || typeof hostMaintenance.completedAt !== 'string' ||
        !isRevision(hostMaintenance.revision) || !isRevision(serviceRevision) || serviceLedger?.cycle === state.cycle) {
      return block('the current Coordination window, fuel, host maintenance, and unused recharge ledger must be source-confirmed');
    }
    target.maintenanceRevision = hostMaintenance.revision;
    target.serviceRevision = serviceRevision;
    target.hostGroupId = groupId;
    const select = panel.getByLabel('Host console', { exact: true });
    return { offered: true,
      ...(memberScoped ? { sourceAuthorityBefore: state.currentDocumentAuthority } : {}),
      click: async () => {
      const latest = await readActionState(surface, memberScoped ? target.shuttleId : undefined);
      const currentDockings = latest?.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
      const currentControl = latest?.shuttleControl?.[target.shuttleId];
      const currentMaintenance = latest?.maintenanceCycles?.[target.hostShipId];
      const currentLedger = latest?.serviceShuttleRecharges?.[target.shuttleId];
      if (!liveState(latest, context.initial.sessionId) || latest.cycle !== state.cycle ||
          latest.turnPhase?.turn !== state.cycle || latest.turnPhase?.airspace?.state !== 'lifted' ||
          latest.turnPhase?.timerPause !== undefined || currentDockings.length !== 1 ||
          currentDockings[0].shipId !== target.hostShipId || hashUid(currentControl?.holderUid) !== actor.uidHash ||
          currentControl?.revision !== control.revision || !latest.activeVesselIds?.includes(target.hostShipId) ||
          (memberScoped
            ? currentMemberShuttleCommandGroupId(latest, { sessionId: context.initial.sessionId,
              uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
              hostShipId: target.hostShipId }) !== groupId ||
              !sameCurrentDocumentAuthority(latest.currentDocumentAuthority, state.currentDocumentAuthority)
            : latest.shipFleetGroupIds?.[target.hostShipId] !== groupId) ||
          latest.shuttleFuelled?.[target.shuttleId] !== true ||
          latest.shipDamage?.[target.hostShipId]?.destroyed === true || !currentMaintenance ||
          currentMaintenance.turn !== state.cycle || currentMaintenance.completedAt !== hostMaintenance.completedAt ||
          currentMaintenance.revision !== hostMaintenance.revision ||
          (currentLedger?.revision ?? 0) !== serviceRevision || currentLedger?.cycle === state.cycle) {
        throw new Error('The current service-shuttle holder, host, maintenance, phase, fuel, or recharge ledger changed before the mounted action.');
      }
      if (!await selectActualOption(select, option => option.offered && option.enabled)) throw new Error('No eligible host console is offered for recharge.');
      const action = await one(panel.getByRole('button', { name: /Recharge console/ })); if (!action) throw new Error('The live recharge choice is not enabled.');
      await action.click();
    } };
  }

  if (endpoint === 'requestShuttleDeparture' || endpoint === 'beginShuttleTransit' || endpoint === 'retargetShuttleTransit' || endpoint === 'completeShuttleArrival') {
    const panel = page.getByRole('region', { name: 'Shuttle departure', exact: true });
    const originAuthority = context.shuttleOriginAuthority;
    const originGroupId = originAuthority?.groupId;
    if (!shuttleOriginAuthorityMatches(originAuthority, state, {
      sessionId: context.initial.sessionId, uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId,
      groupId: originGroupId, cycle: state.cycle,
      controlRevision: state.shuttleControl?.[target.shuttleId]?.revision,
    }, target.shuttleId)) {
      return block('the original pre-departure holder, group, custody, cycle, or current-document authority is missing or changed');
    }
    if (target.movementBefore === undefined) {
      target.movementBefore = await readShuttleMovement(surface, context.initial.sessionId, target.shuttleId).catch(() => undefined);
    }
    if (target.movementBefore === undefined) return block('the current source movement document is not readable under this authenticated actor');
    const dockings = state.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
    if (dockings.length === 1) target.hostShipId = dockings[0].shipId;
    if (endpoint === 'requestShuttleDeparture') {
      if (target.shuttleId === PRESS_SHUTTLE_ID
        ? expectedGroup(state, target) !== originGroupId
        : !currentMemberShuttleScopeMatches(state, target.shuttleId, originGroupId,
          { hostShipId: target.hostShipId })) {
        return block(target.shuttleId === PRESS_SHUTTLE_ID
          ? 'the original fleet group conflicts with the current docked host'
          : 'the current member scope does not prove the original same-group docked host');
      }
      if (target.movementBefore !== null) return block('a server departure or transit is already recorded for this shuttle');
      const select = panel.getByLabel('Destination ship', { exact: true });
      const option = await selectActualOption(select, candidate => candidate.offered && candidate.enabled &&
        candidate.value !== target.hostShipId && (target.shuttleId === PRESS_SHUTTLE_ID ||
          currentMemberShuttleScopeMatches(state, target.shuttleId, originGroupId,
            { hostShipId: target.hostShipId, destinationShipId: candidate.value })));
      if (!option) return block('no same-group destination is currently offered for this docked craft');
      target.destinationShipId = option.value;
      const action = await one(panel.getByRole('button', { name: 'Request departure', exact: true }));
      if (!action) return block('departure is not currently authorized in the source movement window');
      const transitionBefore = shuttleMovementWitness(context.initial.sessionId, target.shuttleId, actor.uidHash,
        originGroupId, state.shuttleControl?.[target.shuttleId]?.revision, state.cycle, null);
      return { offered: true, transitionBefore, originAuthority,
        sourceAuthorityBefore: state.currentDocumentAuthority, click: async () => {
        const latest = await readActionState(surface, target.shuttleId);
        const current = await readShuttleMovement(surface, context.initial.sessionId, target.shuttleId);
        if (!shuttleOriginAuthorityMatches(originAuthority, latest, {
          sessionId: context.initial.sessionId, uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId,
          groupId: originGroupId, cycle: state.cycle, controlRevision: state.shuttleControl?.[target.shuttleId]?.revision,
        }, target.shuttleId) || current !== null || current === undefined ||
            target.shuttleId !== PRESS_SHUTTLE_ID && !currentMemberShuttleScopeMatches(latest,
              target.shuttleId, originGroupId,
              { hostShipId: target.hostShipId, destinationShipId: target.destinationShipId })) {
          throw new Error('The original source departure authority or movement state changed before the mounted request.');
        }
        if (target.shuttleId !== PRESS_SHUTTLE_ID) {
          const currentSelect = panel.getByLabel('Destination ship', { exact: true });
          const currentOption = await selectActualOption(currentSelect, candidate => candidate.offered && candidate.enabled &&
            candidate.value === target.destinationShipId && currentMemberShuttleScopeMatches(latest, target.shuttleId,
              originGroupId, { hostShipId: target.hostShipId, destinationShipId: candidate.value }));
          if (!currentOption) throw new Error('The original same-group destination is no longer offered in the current member scope.');
        }
        await action.click();
      } };
    }
    if (endpoint === 'beginShuttleTransit') {
      const departure = target.movementBefore;
      if (!departure || departure.status !== 'requested') return block('the same holder has no current server-accepted departure request');
      if (departure.holderUidHash !== actor.uidHash || departure.groupId !== originGroupId ||
          departure.controlRevision !== state.shuttleControl?.[target.shuttleId]?.revision || departure.cycle !== state.cycle) {
        return block('the source departure request no longer matches current holder, group, cycle, and custody');
      }
      target.departureRequestId = departure.requestId;
      const action = await one(panel.getByRole('button', { name: 'Begin transit', exact: true }));
      if (!action) return block('the current source departure is not enabled for transit');
      const transitionBefore = shuttleMovementWitness(context.initial.sessionId, target.shuttleId, actor.uidHash,
        departure.groupId, departure.controlRevision, departure.cycle, departure);
      return { offered: true, transitionBefore, originAuthority,
        sourceAuthorityBefore: state.currentDocumentAuthority, click: async () => {
        const latest = await readActionState(surface, target.shuttleId);
        const current = await readShuttleMovement(surface, context.initial.sessionId, target.shuttleId);
        if (!shuttleOriginAuthorityMatches(originAuthority, latest, {
          sessionId: context.initial.sessionId, uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId,
          groupId: originGroupId, cycle: state.cycle, controlRevision: state.shuttleControl?.[target.shuttleId]?.revision,
        }, target.shuttleId) || !current || current.status !== 'requested' || current.requestId !== departure.requestId ||
            current.holderUidHash !== actor.uidHash || current.groupId !== departure.groupId ||
            current.destinationShipId !== departure.destinationShipId || current.controlRevision !== departure.controlRevision ||
            current.cycle !== departure.cycle) throw new Error('The accepted source departure changed before transit.');
        await action.click();
      } };
    }
    if (endpoint === 'retargetShuttleTransit') {
      const transit = target.movementBefore;
      if (!transit || transit.status !== 'in-transit') return block('no current in-flight source transit can be retargeted');
      if (transit.holderUidHash !== actor.uidHash || transit.groupId !== originGroupId ||
          transit.controlRevision !== state.shuttleControl?.[target.shuttleId]?.revision || transit.cycle !== state.cycle) {
        return block('the in-flight transit no longer matches current holder, group, cycle, and custody');
      }
      target.departureRequestId = transit.requestId;
      target.transitRequestId = transit.transitRequestId;
      target.movementRevision = transit.revision;
      const select = panel.getByLabel('New destination ship', { exact: true });
      const option = await selectActualOption(select, candidate => candidate.offered && candidate.enabled &&
        candidate.value !== transit.destinationShipId && (target.shuttleId === PRESS_SHUTTLE_ID ||
          candidate.value !== context.shuttleOriginHostShipId));
      if (!option) return block('no different source-legal destination is currently offered for retargeting');
      target.destinationShipId = option.value;
      const action = await one(panel.getByRole('button', { name: 'Retarget shuttle', exact: true }));
      if (!action) return block('retargeting is not currently authorized in the source movement window');
      const transitionBefore = shuttleMovementWitness(context.initial.sessionId, target.shuttleId, actor.uidHash,
        transit.groupId, transit.controlRevision, transit.cycle, transit);
      return { offered: true, transitionBefore, sourceAuthorityBefore: state.currentDocumentAuthority,
        originAuthority, click: async () => {
        const latest = await readActionState(surface, target.shuttleId);
        const current = await readShuttleMovement(surface, context.initial.sessionId, target.shuttleId);
        if (!shuttleOriginAuthorityMatches(originAuthority, latest, {
          sessionId: context.initial.sessionId, uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId,
          groupId: originGroupId, cycle: state.cycle, controlRevision: state.shuttleControl?.[target.shuttleId]?.revision,
        }, target.shuttleId) || !sameCurrentDocumentAuthority(latest?.currentDocumentAuthority, state.currentDocumentAuthority) ||
            !current || current.status !== 'in-transit' || current.revision !== transit.revision ||
            current.transitRequestId !== transit.transitRequestId || current.destinationShipId !== transit.destinationShipId ||
            current.holderUidHash !== actor.uidHash || current.groupId !== transit.groupId) throw new Error('The source transit changed before retarget.');
        await action.click();
      } };
    }
    if (endpoint === 'completeShuttleArrival') {
      const automatic = context.shuttleArrivalCaptureMode === 'automatic-source-effect';
      const readiness = sourceTimedArrivalReady(state, target.movementBefore, context.initial.sessionId,
        target.shuttleId, actor.uidHash, actor.activeConsoleRoleId, context.shuttleArrivalWitness,
        originAuthority, context.shuttleOriginHostShipId, { armAutomatic: automatic });
      if (!readiness) return block('the live manual Coordination projection, current holder, transit chain, destination group, or source arrival timing is not ready');
      if (automatic) {
        const completeCount = await panel.getByRole('button', { name: 'Complete arrival', exact: true }).count();
        const retryCount = await panel.getByRole('button', { name: 'Retry arrival', exact: true }).count();
        if (completeCount !== 0 || retryCount !== 0) {
          return block('the automatic arrival observer must arm before the source exposes a manual or retry control');
        }
        target.departureRequestId = readiness.before.departureRequestId;
        target.transitRequestId = readiness.before.transitRequestId;
        target.destinationShipId = readiness.before.destinationShipId;
        target.movementRevision = readiness.before.transitRevision;
        const automaticObservation = { kind: 'source-useEffect', panel: 'Shuttle departure',
          armedAt: new Date(readiness.observedAtMs).toISOString(), arrivesAt: readiness.before.arrivesAt,
          remainingMs: readiness.remainingMs, responseObservedAt: null };
        const arrival = { captureMode: 'automatic-source-effect', priorWitness: context.shuttleArrivalWitness,
          authorityBefore: readiness.sourceAuthority,
          automaticObservation, before: readiness.before, beforeProjection: readiness.beforeProjection };
        target.arrival = arrival;
        return { offered: true, arrival, originAuthority, observe: async () => {
          const latest = await readActionState(surface, target.shuttleId);
          const current = await readShuttleMovement(surface, context.initial.sessionId, target.shuttleId);
          const latestReadiness = sourceTimedArrivalReady(latest, current, context.initial.sessionId,
            target.shuttleId, actor.uidHash, actor.activeConsoleRoleId, context.shuttleArrivalWitness,
            originAuthority, context.shuttleOriginHostShipId, { armAutomatic: true });
          const latestActor = await surface.observe();
          const currentCompleteCount = await panel.getByRole('button', { name: 'Complete arrival', exact: true }).count();
          const currentRetryCount = await panel.getByRole('button', { name: 'Retry arrival', exact: true }).count();
          if (!latestReadiness || !sameCurrentDocumentAuthority(latestReadiness.sourceAuthority, readiness.sourceAuthority) ||
              JSON.stringify(latestReadiness.before) !== JSON.stringify(readiness.before) ||
              JSON.stringify(latestReadiness.beforeProjection) !== JSON.stringify(readiness.beforeProjection) ||
              currentCompleteCount !== 0 || currentRetryCount !== 0 || latestActor.uidHash !== actor.uidHash ||
              latestActor.sessionId !== state.sessionId || latestActor.activeConsoleRoleId !== actor.activeConsoleRoleId) {
            throw new Error('The automatic source-arrival observer lost the original holder, transit, group, cycle, or pre-arrival window before arming.');
          }
          automaticObservation.armedAt = new Date(latestReadiness.observedAtMs).toISOString();
          automaticObservation.remainingMs = latestReadiness.remainingMs;
        } };
      }
      const retryCount = await panel.getByRole('button', { name: 'Retry arrival', exact: true }).count();
      if (retryCount !== 0) return block('the mounted shuttle arrival control is a retry; this single-shot proof does not repeat it');
      const action = await one(panel.getByRole('button', { name: 'Complete arrival', exact: true }));
      if (!action) return block('the actual source-timed Complete arrival control is not visible and enabled');
      target.departureRequestId = readiness.before.departureRequestId;
      target.transitRequestId = readiness.before.transitRequestId;
      target.destinationShipId = readiness.before.destinationShipId;
      target.movementRevision = readiness.before.transitRevision;
      const arrival = { readyControl: { panel: 'Shuttle departure', label: 'Complete arrival',
        visible: true, enabled: true, sessionId: state.sessionId, cycle: state.cycle,
        transitRequestId: readiness.before.transitRequestId, observedAt: new Date().toISOString() },
      priorWitness: context.shuttleArrivalWitness, authorityBefore: readiness.sourceAuthority,
      before: readiness.before, beforeProjection: readiness.beforeProjection };
      target.arrival = arrival;
      return { offered: true, arrival, originAuthority, click: async () => {
        const latest = await readActionState(surface, target.shuttleId);
        const current = await readShuttleMovement(surface, context.initial.sessionId, target.shuttleId);
        const latestReadiness = sourceTimedArrivalReady(latest, current, context.initial.sessionId,
          target.shuttleId, actor.uidHash, actor.activeConsoleRoleId, context.shuttleArrivalWitness,
          originAuthority, context.shuttleOriginHostShipId);
        const latestActor = await surface.observe();
        const currentRetryCount = await panel.getByRole('button', { name: 'Retry arrival', exact: true }).count();
        const currentAction = await one(panel.getByRole('button', { name: 'Complete arrival', exact: true }));
        if (!latestReadiness || !sameCurrentDocumentAuthority(latestReadiness.sourceAuthority, readiness.sourceAuthority) ||
            JSON.stringify(latestReadiness.before) !== JSON.stringify(readiness.before) ||
            JSON.stringify(latestReadiness.beforeProjection) !== JSON.stringify(readiness.beforeProjection) ||
            currentRetryCount !== 0 || !currentAction || latestActor.uidHash !== actor.uidHash ||
            latestActor.sessionId !== state.sessionId || latestActor.activeConsoleRoleId !== actor.activeConsoleRoleId) {
          throw new Error('The source arrival chain, holder, group, cycle, manual Coordination, or ready control changed before the mounted arrival.');
        }
        await currentAction.click();
      } };
    }
  }

  if (endpoint === 'transferShuttleCargoCommand') {
    const panel = page.getByRole('region', { name: 'Shuttle cargo transfer', exact: true });
    const memberScoped = target.shuttleId !== PRESS_SHUTTLE_ID;
    const select = panel.getByLabel('Resource', { exact: true });
    const host = state.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
    const control = state.shuttleControl?.[target.shuttleId];
    if (host.length !== 1 || !control || hashUid(control.holderUid) !== actor.uidHash) return block('current shuttle holder and unique host docking are required');
    target.hostShipId = host[0].shipId;
    const groupId = memberScoped
      ? currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
        uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
        hostShipId: target.hostShipId })
      : expectedGroup(state, target);
    if (typeof groupId !== 'string' || groupId.length === 0 ||
        (!memberScoped && state.shipFleetGroupIds?.[target.hostShipId] !== groupId)) {
      return block('the docked host is outside the current actor group');
    }
    const options = await select.locator('option').evaluateAll(nodes => nodes.map(node => ({ value: node.value,
      offered: node.value !== '' && !node.disabled, enabled: !node.disabled })));
    const resource = options.find(option => option.offered && option.enabled &&
      ((state.shipResources?.[target.hostShipId]?.[option.value] ?? 0) > 0 ||
       (state.shuttleCargo?.[target.shuttleId]?.[option.value] ?? 0) > 0));
    if (!resource) return block('no currently offered resource has a positive balance on either side of the dock');
    target.resourceId = resource.value;
    target.amount = 1;
    await select.selectOption(resource.value);
    const amount = panel.getByLabel('Amount', { exact: true });
    if (await amount.count() !== 1 || !await amount.isEnabled()) return block('the current authenticated actor cannot edit the source cargo amount');
    await amount.fill('1');
    const load = await one(panel.getByRole('button', { name: 'Load shuttle', exact: true }));
    const unload = await one(panel.getByRole('button', { name: 'Unload shuttle', exact: true }));
    const direction = load ? 'load' : unload ? 'unload' : null;
    if (!direction) return block('the current server balances offer no one-unit cargo direction');
    target.direction = direction;
    const hostAmount = state.shipResources?.[target.hostShipId]?.[resource.value];
    const shuttleAmount = state.shuttleCargo?.[target.shuttleId]?.[resource.value] ?? 0;
    const transitionBefore = shuttleCargoWitness(state.sessionId, state.cycle, target.shuttleId, actor.uidHash,
      groupId, control.revision, target.hostShipId, resource.value, direction, 1, hostAmount, shuttleAmount);
    return { offered: true, transitionBefore,
      ...(memberScoped ? { sourceAuthorityBefore: state.currentDocumentAuthority } : {}),
      click: async () => {
      const latest = await readActionState(surface, memberScoped ? target.shuttleId : undefined);
      const docking = latest.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
      const latestControl = latest.shuttleControl?.[target.shuttleId];
      const latestGroupId = memberScoped
        ? currentMemberShuttleCommandGroupId(latest, { sessionId: context.initial.sessionId,
          uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
          hostShipId: target.hostShipId })
        : expectedGroup(latest, target);
      if (!liveState(latest, context.initial.sessionId) || latest.cycle !== state.cycle || docking.length !== 1 ||
          docking[0].shipId !== target.hostShipId || hashUid(latestControl?.holderUid) !== actor.uidHash ||
          latestControl?.revision !== control.revision || latestGroupId !== groupId ||
          (memberScoped
            ? !sameCurrentDocumentAuthority(latest.currentDocumentAuthority, state.currentDocumentAuthority)
            : latest.shipFleetGroupIds?.[target.hostShipId] !== groupId)) {
        throw new Error('The live holder, group, docking, or control revision changed before cargo transfer.');
      }
      if (latest.shipResources?.[target.hostShipId]?.[target.resourceId] !== hostAmount ||
          (latest.shuttleCargo?.[target.shuttleId]?.[target.resourceId] ?? 0) !== shuttleAmount) {
        throw new Error('The authoritative cargo balances changed before transfer; reselect the live amount.');
      }
      await (direction === 'load' ? load : unload).click();
    } };
  }

  if (endpoint === 'evacuateShuttleSurvivorsCommand') {
    const panel = page.getByRole('region', { name: 'Survivor evacuation', exact: true });
    const memberScoped = target.shuttleId !== PRESS_SHUTTLE_ID;
    const dockings = state.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
    const control = state.shuttleControl?.[target.shuttleId];
    if (dockings.length !== 1 || !control || hashUid(control.holderUid) !== actor.uidHash ||
        !Number.isSafeInteger(control.revision)) return block('the current actor must hold the shuttle at one unique docked source');
    target.sourceShipId = dockings[0].shipId;
    target.hostShipId = target.sourceShipId;
    const groupId = memberScoped
      ? currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
        uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
        hostShipId: target.sourceShipId })
      : expectedGroup(state, target);
    if (typeof groupId !== 'string' || groupId.length === 0 ||
        (!memberScoped && state.shipFleetGroupIds?.[target.sourceShipId] !== groupId)) {
      return block('the source shuttle host has no current fleet-group authority');
    }
    const destination = panel.getByLabel('Receiving ship', { exact: true });
    const selectedDestination = await selectActualOption(destination, option => option.offered && option.enabled &&
      option.value !== target.sourceShipId && state.activeVesselIds?.includes(option.value) &&
      (memberScoped
        ? currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
          uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
          hostShipId: target.sourceShipId, destinationShipId: option.value }) === groupId
        : state.shipFleetGroupIds?.[option.value] === groupId) &&
      Number.isSafeInteger(state.shipSurvivors?.[option.value]));
    if (!selectedDestination) return block('no current same-group receiving ship with a server-projected population is offered');
    target.destinationShipId = selectedDestination.value;
    const amounts = panel.getByLabel('Survivors', { exact: true });
    const selectedAmount = await selectActualOption(amounts, option => option.offered && option.enabled &&
      Number.isSafeInteger(Number(option.value)) && Number(option.value) > 0 && Number(option.value) <= 5_000);
    if (!selectedAmount) return block('no current printed survivor quantity fits the source UI limits');
    target.amount = Number(selectedAmount.value);
    if (!Number.isSafeInteger(target.amount)) return block('the selected survivor amount is not a whole printed quantity');
    const transitionBefore = shuttleEvacuationWitness(state, target, actor.uidHash, groupId);
    if (!transitionBefore || transitionBefore.controlRevision !== control.revision ||
        transitionBefore.evacuationRevision !== (state.shuttleEvacuations?.[target.shuttleId]?.revision ?? 0) ||
        transitionBefore.movedThisCycle + target.amount > 5_000 || transitionBefore.sourcePopulation < target.amount) {
      return block('the selected evacuation no longer fits current custody, ledger, population, or cycle capacity');
    }
    const action = await one(panel.getByRole('button', { name: 'Move survivors', exact: true }));
    if (!action) return block('no remaining evacuation capacity is available for the selected source choices');
    return { offered: true, transitionBefore,
      ...(memberScoped ? { sourceAuthorityBefore: state.currentDocumentAuthority } : {}),
      click: async () => {
      const latest = await readActionState(surface, memberScoped ? target.shuttleId : undefined);
      const latestDockings = latest?.shuttleDockings?.filter(row => row.shuttleId === target.shuttleId) ?? [];
      const latestControl = latest?.shuttleControl?.[target.shuttleId];
      const currentWitness = shuttleEvacuationWitness(latest, target, actor.uidHash, groupId);
      const latestGroupId = memberScoped
        ? currentMemberShuttleCommandGroupId(latest, { sessionId: context.initial.sessionId,
          uidHash: actor.uidHash, roleId: actor.activeConsoleRoleId, shuttleId: target.shuttleId,
          hostShipId: target.sourceShipId, destinationShipId: target.destinationShipId })
        : expectedGroup(latest, target);
      if (!liveState(latest, context.initial.sessionId) || latest.cycle !== state.cycle ||
          latestDockings.length !== 1 || latestDockings[0].shipId !== target.sourceShipId ||
          hashUid(latestControl?.holderUid) !== actor.uidHash || latestControl?.revision !== control.revision ||
          latestGroupId !== groupId ||
          (memberScoped
            ? !sameCurrentDocumentAuthority(latest.currentDocumentAuthority, state.currentDocumentAuthority)
            : latest.shipFleetGroupIds?.[target.sourceShipId] !== groupId ||
              latest.shipFleetGroupIds?.[target.destinationShipId] !== groupId) ||
          !currentWitness || JSON.stringify(currentWitness) !== JSON.stringify(transitionBefore) ||
          await destination.inputValue() !== target.destinationShipId ||
          Number(await amounts.inputValue()) !== target.amount) {
        throw new Error('The live holder, group, population ledger, or selected evacuation choices changed before transfer.');
      }
      await action.click();
    } };
  }

  if (endpoint === 'transferShuttleControlCommand') {
    const panel = page.getByRole('region', { name: 'Shuttle control', exact: true });
    const recipient = panel.getByLabel('Hand off to', { exact: true });
    if (target.shuttleId !== PRESS_SHUTTLE_ID && target.printedOwnerAuthority) {
      const original = target.printedOwnerAuthority;
      if (!currentPrintedOwnerControlMatches(state, actor, original)) {
        return block('the printed owner, borrowed holder, current member scope, or current document is not current');
      }
      if (await panel.count() !== 1 || !await panel.isVisible() ||
          await recipient.count() !== 1 || !await recipient.isVisible() || !await recipient.isEnabled() ||
          await recipient.getAttribute('id') !== `shuttle-recipient-${target.shuttleId}`) {
        return block('the exact current Shuttle control panel and owner selector are not mounted');
      }
      const readChoices = async () => recipient.locator('option').evaluateAll(nodes => nodes.map(node => ({
        value: node.value, offered: !node.disabled && node.value !== '', enabled: !node.disabled,
      })));
      const choices = await readChoices();
      const offeredChoices = choices.filter(choice => choice.offered && choice.enabled);
      if (offeredChoices.some(choice => typeof choice.value !== 'string' ||
          !/^[\w-]{1,128}$/.test(choice.value) || hashUid(choice.value) === original.holderUidHash)) {
        return block('the mounted recipient list is malformed or still offers the current holder');
      }
      const selected = offeredChoices[0] ?? null;
      if (selected) {
        const action = await one(panel.getByRole('button', { name: 'Hand off control', exact: true }));
        if (!action || offeredChoices.filter(choice => choice.value === selected.value).length !== 1) {
          return block('the actual enabled handoff target or button is absent or ambiguous');
        }
        await recipient.selectOption(selected.value);
        target.controlTransferAction = 'handoff';
        target.controlTransferTargetUid = selected.value;
        target.controlTransferTargetUidHash = hashUid(selected.value);
        return { offered: true, click: async () => {
          const currentActor = await surface.observe();
          const latest = await readActionState(surface, target.shuttleId);
          const currentChoices = await readChoices();
          const matchingChoices = currentChoices.filter(choice => choice.offered && choice.enabled &&
            choice.value === selected.value);
          const currentAction = await one(panel.getByRole('button', { name: 'Hand off control', exact: true }));
          if (!currentPrintedOwnerControlMatches(latest, currentActor, original) ||
              await recipient.getAttribute('id') !== `shuttle-recipient-${target.shuttleId}` ||
              matchingChoices.length !== 1 || await recipient.inputValue() !== selected.value || !currentAction) {
            throw new Error('The original printed owner, holder, document or enabled handoff choice changed before click.');
          }
          await currentAction.click();
        } };
      }
      if (original.controlOwnerUidHash === original.controlHolderUidHash) {
        return block('the printed owner already holds this shuttle and no handoff recipient is offered');
      }
      if (await recipient.inputValue() !== '') return block('the mounted reclaim path has a stale recipient selection');
      const action = await one(panel.getByRole('button', { name: 'Reclaim control', exact: true }));
      if (!action) return block('the actual enabled reclaim control is absent');
      target.controlTransferAction = 'reclaim';
      target.controlTransferTargetUid = null;
      target.controlTransferTargetUidHash = original.controlOwnerUidHash;
      return { offered: true, click: async () => {
        const currentActor = await surface.observe();
        const latest = await readActionState(surface, target.shuttleId);
        const currentChoices = await readChoices();
        const currentAction = await one(panel.getByRole('button', { name: 'Reclaim control', exact: true }));
        if (!currentPrintedOwnerControlMatches(latest, currentActor, original) ||
            await recipient.getAttribute('id') !== `shuttle-recipient-${target.shuttleId}` ||
            currentChoices.some(choice => choice.offered && choice.enabled) ||
            await recipient.inputValue() !== '' || !currentAction) {
          throw new Error('The original printed owner, holder, document or enabled reclaim path changed before click.');
        }
        await currentAction.click();
      } };
    }
    const option = await selectActualOption(recipient, candidate => candidate.offered && candidate.enabled);
    if (option) return click(panel.getByRole('button', { name: 'Hand off control', exact: true }));
    return click(panel.getByRole('button', { name: 'Reclaim control', exact: true }));
  }

  if (endpoint === 'addShipDamage' || endpoint === 'repairAllShipDamage' || endpoint === 'rollbackMaintenance') {
    const name = endpoint === 'addShipDamage' ? 'Assign damage' : endpoint === 'repairAllShipDamage' ? 'Repair all damage' : 'Roll back maintenance step';
    const panels = page.getByRole('region', { name: / maintenance cycle$/i });
    const count = await panels.count();
    for (let index = 0; index < count; index++) {
      const panel = panels.nth(index), controls = panel.getByRole('region', { name: 'GM damage controls', exact: true });
      const display = String(await panel.getAttribute('aria-label') ?? '').replace(/ maintenance cycle$/i, '');
      const panelShipId = Object.entries({ AEGIS: 'aegis', Dione: 'dione', Shepherd: 'shepherd', Quellon: 'quellon',
        'Refinery 124': 'refinery-124', Icebreaker: 'icebreaker', Capybara: 'capybara' })
        .find(([name]) => name.toLowerCase() === display.toLowerCase())?.[1];
      if (target.shipId && panelShipId !== target.shipId) continue;
      const action = await one(controls.getByRole('button', { name, exact: true }));
      if (action) return { offered: true, click: () => action.click() };
    }
    return block(`no active maintenance panel offers ${name}`);
  }

    if (endpoint === 'runMaintenance') {
    const panels = page.getByRole('region', { name: / maintenance cycle$/i });
    for (let index = 0; index < await panels.count(); index++) {
      const panel = panels.nth(index), label = await panel.getAttribute('aria-label');
      const display = String(label ?? '').replace(/ maintenance cycle$/i, '');
      const shipId = Object.entries({ AEGIS: 'aegis', Dione: 'dione', Shepherd: 'shepherd', Quellon: 'quellon',
        'Refinery 124': 'refinery-124', Icebreaker: 'icebreaker', Capybara: 'capybara' })
        .find(([name]) => name.toLowerCase() === display.toLowerCase())?.[1];
      if (!shipId) continue;
      const current = state.maintenanceCycles?.[shipId];
      if (!current || current.step < 1 || current.step > 7) continue;
      const names = ['Begin Maintenance Cycle', 'Check storage', 'Proceed with rations', 'Run unrest check', 'Run riot check',
        'Power up reactor', 'Run ', 'Proceed with refuelling', 'End maintenance cycle'];
      let action;
      if (current.step === 6) {
        const production = panel.getByRole('button', { name: /^Run / });
        action = await one(production.first());
      } else {
        const name = names[current.step];
        action = await one(panel.getByRole('button', { name: name === 'Begin Maintenance Cycle' ? /^Begin Maintenance Cycle: Cycle \d+$/ : name, exact: name !== 'Begin Maintenance Cycle' }));
      }
      if (!action) continue;
      const receiptButton = current.step === 5 ? panel.getByRole('button', { name: 'Power up reactor', exact: true }) : action;
      target.shipId = shipId;
      return { offered: true, targetShipId: shipId, click: async () => {
        if (current.step === 5) { await receiptButton.click(); const confirm = await one(panel.getByRole('button', { name: 'ARE YOU SURE?', exact: true })); if (!confirm) throw new Error('Reactor confirmation is not currently offered.'); await confirm.click(); }
        else await action.click();
      } };
    }
    return block('no live ordered maintenance step is currently enabled');
  }

  if (endpoint === 'dismissPopulationAlert' || endpoint === 'dismissUnrestAlert') {
    const type = SOURCE_ALERT_TYPE_BY_ENDPOINT[endpoint];
    const witness = target.sourceAlertWitness;
    const started = context.started;
    if (!witness || witness.type !== type || witness.shipId !== target.shipId ||
        actor?.uidHash !== started?.uidHash || actor?.instanceId !== started?.instanceId ||
        actor?.gmInstanceOwned !== true || actor?.playerRole !== 'gm' ||
        !gmSourceAlertWitnessMatches(state, witness, { sessionId: context.initial.sessionId,
          gmUidHash: started?.uidHash, gmInstanceId: started?.instanceId })) {
      return block('the original GM, source alert row, vessel, or action revision is not current');
    }
    const row = (type === 'population' ? state.populationAlerts : state.unrestAlerts)?.[witness.shipId];
    return waitForSourceAlertControl({ page, type, shipName: row.shipName });
  }

  if (endpoint === 'resolveShipMutiny') {
    const panels = page.getByRole('region', { name: / mutiny recovery$/i });
    for (let index = 0; index < await panels.count(); index++) {
      const panel = panels.nth(index), select = panel.getByLabel('New captain', { exact: true });
      if (!await selectActualOption(select, option => option.offered && option.enabled)) continue;
      const action = await one(panel.getByRole('button', { name: 'Install replacement captain', exact: true }));
      if (action) return { offered: true, click: () => action.click(), trainingChoice: 'gm-training:deliberate-choice' };
    }
    return block('no source-eligible mutiny with a currently offered active officer exists');
  }

  if (endpoint === 'applyShipCounterSteps') {
    const mode = await one(page.getByRole('button', { name: 'Ship numbers write mode', exact: true }));
    if (!mode) return block('the actual fleet ship-number write-mode control is not currently available');
    if (await mode.getAttribute('aria-pressed') !== 'true') {
      await mode.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
      if (await mode.getAttribute('aria-pressed') !== 'true') {
        return block('the actual fleet ship-number control did not enter write mode');
      }
    }
    const shipName = GM_COUNTER_SHIP_NAMES[target.shipId];
    if (!shipName || !state.activeVesselIds?.includes(target.shipId) ||
        !isRevision(state.vesselActionRevisions?.[target.shipId]) ||
        typeof state.shipFleetGroupIds?.[target.shipId] !== 'string' || !state.shipFleetGroupIds[target.shipId]) {
      return block('the exact selected active ship, vessel revision, or fleet group is not source-projected');
    }
    const group = page.getByRole('group', { name: new RegExp(`^${shipName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} resource controls$`, 'i') });
    if (await group.count() !== 1) return block('the exact selected ship resource group is absent or ambiguous');
    const buttons = group.getByRole('button', { name: GM_RESOURCE_COUNTER_BUTTON });
    let action = null;
    for (let index = 0, count = await buttons.count(); index < count; index += 1) {
      action = await one(buttons.nth(index));
      if (action) break;
    }
    if (!action) return block('the selected ship has no actual one-step GM resource control currently enabled');
    const sourceBefore = { cycle: state.cycle, revision: state.vesselActionRevisions[target.shipId],
      groupId: state.shipFleetGroupIds[target.shipId] };
    const targetShipName = await group.getAttribute('aria-label');
    const controlName = await action.getAttribute('aria-label');
    const controlMatch = typeof controlName === 'string'
      ? /^(Increase|Decrease) (.+)$/.exec(controlName) : null;
    const resourceLabel = controlMatch?.[2];
    const resourceId = resourceLabel ? GM_RESOURCE_COUNTER_IDS_BY_LABEL[resourceLabel] : undefined;
    const step = controlMatch?.[1] === 'Increase' ? 1 : controlMatch?.[1] === 'Decrease' ? -1 : undefined;
    const beforeAmount = state.shipResources?.[target.shipId]?.[resourceId];
    const beforeVisible = resourceLabel ? await readMountedCounterValue(group, resourceLabel) : null;
    if (!resourceId || ![-1, 1].includes(step) || !isRevision(beforeAmount) ||
        !beforeVisible || beforeVisible.amount !== beforeAmount ||
        !isRevision(sourceBefore.revision) || typeof sourceBefore.groupId !== 'string' || !sourceBefore.groupId ||
        typeof target.counterActorBefore?.claimedAt !== 'string' ||
        !Number.isSafeInteger(target.counterActorBefore?.connectionGeneration) ||
        !Number.isSafeInteger(target.counterActorBefore?.hydrationRevision) ||
        !(target.counterActorBefore?.activeConsoleRoleId === null ||
          typeof target.counterActorBefore?.activeConsoleRoleId === 'string')) {
      return block('the selected GM resource label, original amount, or lifecycle tuple is not source-projected');
    }
    const counterSelection = {
      kind: 'gm-counter-selection-v1',
      sessionId: state.sessionId,
      instanceId: target.counterActorBefore.instanceId,
      uidHash: target.counterActorBefore.uidHash,
      claimedAt: target.counterActorBefore.claimedAt,
      connectionGeneration: target.counterActorBefore.connectionGeneration,
      hydrationRevision: target.counterActorBefore.hydrationRevision,
      actorRoleId: target.counterActorBefore.activeConsoleRoleId,
      phase: state.phase,
      cycle: state.cycle,
      shipId: target.shipId,
      groupId: sourceBefore.groupId,
      groupLabel: targetShipName,
      resourceId,
      resourceLabel,
      step,
      beforeAmount,
      beforeVisibleAmount: beforeVisible.amount,
      beforeRevision: sourceBefore.revision,
    };
    if (target.counterSelection && !sameGmCounterSelection(target.counterSelection, counterSelection)) {
      return block('the original selected GM resource counter changed during recipe preparation');
    }
    target.counterSelection ??= counterSelection;
    target.counterSourceBefore = sourceBefore;
    target.targetShipName = targetShipName;
    return { offered: true, targetShipName, counterSelection: target.counterSelection, click: async () => {
      remainingGmOperation(gmOperation);
      const currentActor = await surface.observe();
      const latest = await readActionState(surface);
      remainingGmOperation(gmOperation);
      const currentLifecycle = await observeLifecycleActor(surface, context.initial.sessionId).catch(() => null);
      remainingGmOperation(gmOperation);
      const currentCounterActor = counterGmActorProjection(currentActor, currentLifecycle, latest);
      const currentVisible = await readMountedCounterValue(group, counterSelection.resourceLabel);
      if (!counterGmLifecycleMatches(currentActor, currentLifecycle, latest, context.initial.sessionId) ||
          !counterGmActorMatches(target.counterActorBefore, currentCounterActor, context, target.shipId) ||
          !liveState(latest, context.initial.sessionId) || latest.cycle !== sourceBefore.cycle ||
          !latest.activeVesselIds?.includes(target.shipId) ||
          latest.vesselActionRevisions?.[target.shipId] !== sourceBefore.revision ||
          latest.shipFleetGroupIds?.[target.shipId] !== sourceBefore.groupId ||
          latest.shipResources?.[target.shipId]?.[counterSelection.resourceId] !== counterSelection.beforeAmount ||
          currentVisible?.amount !== counterSelection.beforeVisibleAmount ||
          await action.getAttribute('aria-label') !== controlName ||
          await group.getAttribute('aria-label') !== target.targetShipName ||
          await mode.getAttribute('aria-pressed') !== 'true' || !await action.isEnabled()) {
        throw new Error('The selected source ship, group, revision, or actual mounted counter changed before the click.');
      }
      await action.click({ timeout: remainingGmOperation(gmOperation, 35_000) });
    }, trainingChoice: 'gm-training:deliberate-choice' };
  }

  if (endpoint === 'scavengeDestroyedShipStores') {
    const groups = page.getByRole('group', { name: / destroyed-ship store transfer$/i });
    for (let index = 0; index < await groups.count(); index++) {
      const group = groups.nth(index), recipient = group.getByLabel(/store recipient$/i);
      if (!await selectActualOption(recipient, option => option.offered && option.enabled)) continue;
      const action = await one(group.getByRole('button', { name: 'Transfer all retained stores', exact: true }));
      if (action) return { offered: true, click: () => action.click(), trainingChoice: 'gm-training:deliberate-choice' };
    }
    return block('no actually destroyed source ship and active eligible destination are offered');
  }

  if (endpoint === 'setFighterWingCount') {
    const mode = await one(page.getByRole('button', { name: 'Ship numbers write mode', exact: true }));
    if (!mode) return block('the actual fleet ship-number write-mode control is not currently available');
    if (await mode.getAttribute('aria-pressed') !== 'true') {
      await mode.click();
      if (await mode.getAttribute('aria-pressed') !== 'true') {
        return block('the actual fleet ship-number control did not enter write mode');
      }
    }
    const groups = page.getByRole('group', { name: / resource controls$/i });
    for (let index = 0; index < await groups.count(); index++) {
      const group = groups.nth(index), fields = group.getByRole('spinbutton', { name: /^Set .* fighter count$/ });
      for (let fieldIndex = 0; fieldIndex < await fields.count(); fieldIndex++) {
        const input = fields.nth(fieldIndex);
        const wingName = await input.getAttribute('aria-label');
        target.wingId = String(wingName ?? '').replace(/^Set\s+/, '').replace(/\s+fighter count$/i, '');
        const current = Number(await input.inputValue()), max = Number(await input.getAttribute('max'));
        if (!Number.isSafeInteger(current) || !Number.isSafeInteger(max) || current >= max || !await input.isEnabled()) continue;
        const button = await one(group.getByRole('button', { name: `Apply ${target.wingId} fighter count`, exact: true }));
        if (button) return { offered: true, click: async () => { await input.fill(String(current + 1)); await button.click(); }, trainingChoice: 'gm-training:deliberate-choice' };
      }
    }
    return block('AEGIS has no source-projected available fighter construction capacity');
  }

  return block('no safe mounted action recipe is available for this endpoint');
}

async function inspectMountedGmControl({ surface, request, result, spec, expected, target, gmOperation }) {
  await verifyGmOperation(surface, gmOperation);
  if (spec.endpoint === 'setGmShipConsoleWriteGrant') {
    const access = surface.page.getByRole('button', { name: 'GM ship console read write access', exact: true });
    const liveUi = await access.count() === 1 && await access.isVisible() &&
      await access.getAttribute('aria-pressed') === 'true' &&
      await surface.page.locator('.ship-console').getAttribute('data-observer-mode') === 'write';
    const grant = await readCertifiedWriteGrant(surface, expected, gmOperation).catch(() => null);
    const leaseMatches = grant?.claimedAt === request.claimedAt &&
      request.sessionId === expected.sessionId && request.instanceId === expected.instanceId &&
      request.shipId === 'aegis' && request.enabled === true && result?.enabled === true && result?.shipId === 'aegis';
    const afterEnable = { actor: await verifyGmOperation(surface, gmOperation), projection: grant?.projection };
    // Write access belongs to this mounted observer. Source unmount/StrictMode
    // cleanup revokes it, so explicit UI revoke precedes the genuine reload.
    const revoked = liveUi && leaseMatches && grant?.projection.enabled === true
      ? await revokeMountedGmGrant(surface, expected, request.claimedAt, gmOperation) : null;
    const cleanupGrant = async () =>
      (await revokeMountedGmGrant(surface, expected, request.claimedAt, gmOperation))?.restore ?? null;
    return {
      sourceAfter: { live: revoked?.sourceAfter.live === true && leaseMatches,
        sessionId: revoked?.sourceAfter.sessionId, cycle: revoked?.sourceAfter.cycle, revision: undefined },
      rendered: { visible: liveUi, controlPressed: true, observerMode: 'write' },
      beforeProjection: target.gmGrantBefore,
      afterEnable, afterReload: revoked?.restore.afterReload, restore: revoked?.restore,
      cleanupGrant,
    };
  }

  if (spec.endpoint === 'setShipConsoleLock') {
    const panel = surface.page.getByRole('region', { name: 'ICN console lock', exact: true });
    const engage = panel.getByRole('button', { name: 'Engage ICN console lock', exact: true });
    const clearLabel = panel.getByText('ICN console lock // clear', { exact: true });
    const releaseRendered = await engage.count() === 1 && await engage.isVisible() && await engage.isEnabled() &&
      await clearLabel.count() === 1 && await clearLabel.isVisible();
    const afterCommit = await waitForActionState(surface, state =>
      state.live && state.sessionId === expected.sessionId && state.cycle === expected.cycle &&
      state.shipConsoleLocks?.aegis === false &&
      state.vesselActionRevisions?.aegis === expected.sourceRevision + 1, gmOperation);
    const revoked = await revokeMountedGmGrant(surface, expected, target.gmClaimedAt, gmOperation).catch(() => null);
    const lockState = revoked?.state;
    const lockRevision = lockState?.vesselActionRevisions?.aegis;
    const lockProjection = {
      kind: 'ship-console-lock', live: revoked?.sourceAfter.live === true &&
        lockState?.shipConsoleLocks?.aegis === false && lockRevision === expected.sourceRevision + 1,
      sessionId: lockState?.sessionId, cycle: lockState?.cycle,
      uidHash: expected.uidHash, instanceId: expected.instanceId, shipId: 'aegis',
      locked: lockState?.shipConsoleLocks?.aegis, revision: lockRevision,
    };
    return {
      sourceAfter: { live: afterCommit !== null && lockProjection.live === true &&
        revoked?.sourceAfter?.live === true && revoked.sourceAfter.revision === lockRevision,
        sessionId: revoked?.sourceAfter?.sessionId, cycle: revoked?.sourceAfter?.cycle, revision: lockRevision },
      rendered: { visible: releaseRendered && afterCommit !== null, locked: false,
        lockLabel: releaseRendered ? 'ICN console lock // clear' : null },
      sourceSpecificBefore: target.gmLockBefore,
      enableGrant: target.gmLockGrantEnable,
      afterReload: { actor: revoked?.restore.afterReload.actor, projection: lockProjection },
      restore: revoked?.restore,
    };
  }

  if (spec.endpoint === 'setFacilitatorCensusNote') {
    const before = target.censusBefore;
    const savedState = await waitForActionState(surface, state => {
      const entry = state.gmLoyaltyCensus?.entries?.find(value => value.uid === target.censusUid);
      return state.live && state.sessionId === expected.sessionId && state.cycle === expected.cycle &&
        state.gmLoyaltyCensus?.revision === before.revision + 1 && entry?.note === target.censusNote;
    }, gmOperation);
    const field = surface.page.getByLabel(`Facilitator note for ${target.censusUid}`, { exact: true });
    const fieldValue = await field.count() === 1 ? await field.inputValue() : null;
    const visible = fieldValue === target.censusNote && await field.isVisible();
    const reloaded = await reloadMountedGm(surface, expected, gmOperation);
    const panel = surface.page.getByRole('region', { name: 'Facilitator rule call', exact: true });
    if (await waitForMountedGmForm(surface, panel, gmOperation)) {
      reloaded.state = await waitForGmPrivateFeed(surface, gmOperation, state => {
        const phase = censusFeedPhase(state);
        if (phase !== 'ready') return phase;
        const entry = state.gmLoyaltyCensus.entries.find(value => value.uid === target.censusUid);
        return state.gmLoyaltyCensus.revision === before.revision + 1 && entry?.note === target.censusNote
          ? 'ready' : 'invalid';
      }, async () => !!await one(field) && !!await one(field.locator('xpath=ancestor::tr')
        .getByRole('button', { name: 'Save note', exact: true })));
    } else reloaded.state = null;
    const projection = await censusProjection(reloaded.state, target.censusUid, expected, surface, gmOperation);
    return {
      sourceAfter: { live: savedState !== null && reloaded.state?.live === true && projection?.live === true,
        sessionId: reloaded.state?.sessionId, cycle: reloaded.state?.cycle,
        revision: reloaded.state?.gmLoyaltyCensus?.revision },
      sourceSpecificBefore: before,
      rendered: { visible, targetUidHash: hashUid(target.censusUid),
        noteFieldValueHash: proofHash(fieldValue) },
      afterReload: { actor: reloaded.actor, projection },
    };
  }

  if (spec.endpoint === 'authorFacilitatorRuleCall') {
    let rendered = { visible: false, resultStatus: result?.status ?? 'committed' };
    for (let attempt = 0; attempt < 40; attempt++) {
      await verifyGmOperation(surface, gmOperation);
      rendered = await positiveRenderedStatus(surface, spec.endpoint, result);
      if (rendered.visible) break;
      await new Promise(resolve => setTimeout(resolve, remainingGmOperation(gmOperation, 100)));
    }
    const committedState = await waitForActionState(surface, state =>
      state.gmFacilitatorRuleCall?.callId === request.requestId &&
      state.gmFacilitatorRuleCall?.revision === expected.sourceRevision + 1, gmOperation);
    const reloaded = await reloadMountedGm(surface, expected, gmOperation);
    const panel = surface.page.getByRole('region', { name: 'Facilitator rule call', exact: true });
    let reloadFormMounted = null;
    let privateSourceObservation = null;
    if (await waitForMountedGmForm(surface, panel, gmOperation)) {
      reloadFormMounted = true;
      reloaded.state = await waitForGmPrivateFeed(surface, gmOperation, state => {
        const call = state.gmFacilitatorRuleCall;
        privateSourceObservation = {
          privateCallPresent: call != null,
          receiptIdentityMatches: call ? ['sessionId', 'callId', 'revision', 'audience', 'actorUid', 'label']
            .every(key => call[key] === result[key]) && call.sessionId === expected.sessionId &&
            call.callId === request.requestId && call.revision === expected.sourceRevision + 1 : null,
          receiptBodyMatches: call ? ['ambiguity', 'source', 'decision'].every(key => call[key] === result[key]) : null,
          sourceTimestampValid: call ? typeof call.createdAt === 'string' && Number.isFinite(Date.parse(call.createdAt)) : null,
        };
        if (call === null) return 'loading';
        // The reply samples committedAt before the transaction; the stored
        // source independently resolves FieldValue.serverTimestamp().
        return call && ['sessionId', 'callId', 'revision', 'ambiguity', 'source', 'decision', 'audience',
          'actorUid', 'label'].every(key => call[key] === result[key]) &&
          typeof call.createdAt === 'string' && Number.isFinite(Date.parse(call.createdAt)) &&
          typeof result.createdAt === 'string' && Number.isFinite(Date.parse(result.createdAt)) &&
          call.sessionId === expected.sessionId && call.callId === request.requestId &&
          call.revision === expected.sourceRevision + 1 ? 'ready' : 'invalid';
      });
    } else {
      reloadFormMounted = false;
      reloaded.state = null;
    }
    const projection = ruleCallProjection(reloaded.state, expected);
    await verifyGmOperation(surface, gmOperation);
    return {
      sourceAfter: { live: committedState !== null && reloaded.state?.live === true && projection?.live === true,
        sessionId: reloaded.state?.sessionId, cycle: reloaded.state?.cycle,
        revision: reloaded.state?.gmFacilitatorRuleCall?.revision },
      rendered,
      afterReload: { actor: reloaded.actor, projection },
      ...(committedState !== null && reloaded.state?.live === true && projection?.live === true ? {} : {
        rulingFailureDiagnostic: {
          committedStateObserved: committedState !== null,
          reloadFormMounted,
          reloadSourceAccepted: reloaded.state !== null,
          privateSourceSampled: privateSourceObservation !== null,
          privateCallPresent: privateSourceObservation?.privateCallPresent ?? null,
          receiptIdentityMatches: privateSourceObservation?.receiptIdentityMatches ?? null,
          receiptBodyMatches: privateSourceObservation?.receiptBodyMatches ?? null,
          sourceTimestampValid: privateSourceObservation?.sourceTimestampValid ?? null,
          replyTimestampValid: typeof result.createdAt === 'string' && Number.isFinite(Date.parse(result.createdAt)),
        },
      }),
    };
  }
  return {};
}

async function recipeFor({ context, game, spec }) {
  const sourceAlertType = SOURCE_ALERT_TYPE_BY_ENDPOINT[spec.endpoint];
  // The existing sixty-second capture operation includes GM preparation and
  // navigation; every phase consumes this same absolute remaining budget.
  const gmOperation = CERTIFIED_GM_RECIPES.has(spec.endpoint) || COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)
    ? { deadlineAt: Date.now() + 60_000 } : null;
  const movementEndpoints = ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit',
    'completeShuttleArrival'];
  const movementEndpoint = movementEndpoints.includes(spec.endpoint);
  const refuse = reason => {
    const pending = async () => ({ offered: false, reason });
    return { expected: {}, prepare: pending, inspect: async () => ({}) };
  };
  let movementOrigin = context.shuttleOriginAuthority;
  let pressOrigin = context.pressShuttleOriginAuthority;
  if (movementEndpoint) {
    const pressWitness = context.pressShuttleArrivalWitness;
    const pressWitnessOrigin = spec.endpoint === 'completeShuttleArrival'
      ? pressOriginFromArrivalWitness(pressWitness) : null;
    if (pressOrigin || pressWitness !== undefined || pressWitnessOrigin) {
      if (movementOrigin !== undefined && movementOrigin !== null) {
        return refuse('Press movement cannot mix its source document with the core-berth shuttle authority.');
      }
      if (spec.endpoint === 'completeShuttleArrival' && !pressWitnessOrigin) {
        return refuse('the exact original Press retarget witness is missing or invalid for arrival');
      }
      if (pressOrigin !== undefined && pressOrigin !== null &&
          !validPressOriginAuthority(pressOrigin, { sessionId: context.initial.sessionId,
            uidHash: pressOrigin.uidHash, shuttleId: PRESS_SHUTTLE_ID, groupId: pressOrigin.groupId,
            cycle: pressOrigin.cycle, controlRevision: pressOrigin.controlRevision,
            sourceAuthority: pressOrigin.sourceAuthority })) {
        return refuse('the original Press holder, current document, or source group witness is malformed');
      }
      if (pressOrigin && pressWitnessOrigin && !samePressOriginAuthority(pressOrigin, pressWitnessOrigin)) {
        return refuse('the original Press holder authority disagrees with the retarget witness');
      }
      pressOrigin ??= pressWitnessOrigin;
      if (!pressOrigin) return refuse('the exact original Press holder authority is missing; no holder fallback is allowed');
      const admitted = context.roster.filter(candidate => candidate.uidHash === pressOrigin.uidHash);
      if (admitted.length !== 1 || admitted[0].roleId !== 'press-officer' ||
          pressOrigin.shuttleId !== PRESS_SHUTTLE_ID) {
        return refuse('the original Press UID is not uniquely admitted as the Press role');
      }
      context = { ...context, pressShuttleOriginAuthority: pressOrigin };
    } else {
      const witness = context.shuttleArrivalWitness;
      const witnessOrigin = spec.endpoint === 'completeShuttleArrival'
        ? shuttleOriginAuthorityFromArrivalWitness(witness) : null;
      if (spec.endpoint === 'completeShuttleArrival' && witness !== undefined && !witnessOrigin) {
        return refuse('the original retarget witness is invalid for the current holder, group, or document authority');
      }
      if (movementOrigin !== undefined && movementOrigin !== null &&
          !validShuttleOriginAuthority(movementOrigin, {
            sessionId: context.initial.sessionId, uidHash: movementOrigin.uidHash,
            roleId: movementOrigin.sourceAuthority?.roleId, groupId: movementOrigin.groupId,
            cycle: movementOrigin.cycle, controlRevision: movementOrigin.controlRevision,
            shuttleId: movementOrigin.shuttleId,
          })) {
        const admitted = context.roster.filter(candidate => candidate.uidHash === movementOrigin.uidHash);
        if (movementOrigin.shuttleId === 'snn-press-shuttle' && admitted.length === 1 &&
            admitted[0].roleId === 'press-officer') {
          return refuse('Press movement remains pending: no current berth or vessel scope is available in its member projection.');
        }
        return refuse('the original shuttle holder authority is missing, malformed, or no longer admitted');
      }
      if (movementOrigin && witnessOrigin && !sameShuttleOriginAuthority(movementOrigin, witnessOrigin)) {
        return refuse('the original holder authority disagrees with the completed retarget witness');
      }
      movementOrigin ??= witnessOrigin;
      if (!movementOrigin) return refuse('the exact original shuttle holder authority is missing; no holder fallback is allowed');
      context = { ...context, shuttleOriginAuthority: movementOrigin };
    }
  }
  let roleToUse = spec.actorRoleId;
  let holderTarget = {};
  let resolvedPrintedOwner = null;
  if (spec.family === 'pending-core-craft-actions' &&
      !['current-shuttle-holder', 'current-ally-holder'].includes(roleToUse) &&
      !context.roster.some(candidate => candidate.roleId === roleToUse)) return null;
  if (spec.actorRoleId === 'current-shuttle-holder' || spec.actorRoleId === 'current-ally-holder') {
    if (movementEndpoint && pressOrigin) {
      holderTarget = { shuttleId: PRESS_SHUTTLE_ID };
      roleToUse = 'press-officer';
    } else {
    const sourceSurface = await game.select('gm');
    const sourceActor = await sourceSurface.observe();
    const sourceState = await readActionState(sourceSurface);
    if (sourceActor?.sameActor !== true || sourceActor.gmInstanceOwned !== true ||
        sourceActor.connection !== 'live' || sourceActor.freshness !== 'server' ||
        !liveState(sourceState, context.initial.sessionId)) {
      const refuse = async () => ({ offered: false, reason: 'the source custody projection is not current under the live owned GM' });
      return { expected: {}, prepare: refuse, inspect: async () => ({}) };
    }
    const entries = Object.entries(sourceState.shuttleControl ?? {});
    let holders;
    if (movementEndpoint) {
      const origin = context.shuttleOriginAuthority;
      const control = sourceState.shuttleControl?.[origin.shuttleId];
      const admitted = context.roster.filter(candidate => candidate.uidHash === origin.uidHash);
      const roleId = origin.sourceAuthority.roleId;
      if (origin.shuttleId === 'snn-press-shuttle' && admitted.length === 1 &&
          admitted[0].roleId === 'press-officer') {
        return refuse('Press movement remains pending: no current berth or vessel scope is available in its member projection.');
      }
      if (!validShuttleOriginAuthority(origin, { sessionId: context.initial.sessionId,
        uidHash: origin.uidHash, roleId, groupId: origin.groupId, cycle: origin.cycle,
        controlRevision: origin.controlRevision, shuttleId: origin.shuttleId }) ||
          sourceState.sessionId !== context.initial.sessionId || sourceState.phase !== 'active' ||
          sourceState.cycle !== origin.cycle || control?.shuttleId !== origin.shuttleId ||
          hashUid(control?.holderUid) !== origin.uidHash || control?.revision !== origin.controlRevision ||
          admitted.length !== 1 || admitted[0].roleId !== roleId) {
        return refuse('the exact original shuttle holder, admitted role, cycle, or control revision is stale or ambiguous');
      }
      if (spec.endpoint === 'requestShuttleDeparture') {
        const dockings = sourceState.shuttleDockings?.filter(row => row.shuttleId === origin.shuttleId) ?? [];
        if (dockings.length !== 1 || sourceState.shipFleetGroupIds?.[dockings[0].shipId] !== origin.groupId) {
          return refuse('the original shuttle holder has no unique same-group pre-departure docking');
        }
      }
      holders = [{ shuttleId: origin.shuttleId, roleId, uidHash: origin.uidHash }];
    } else {
      const selected = spec.actorRoleId === 'current-ally-holder'
        ? entries.filter(([id]) => id === 'ally')
        : entries;
      holders = selected.flatMap(([shuttleId, control]) => {
        const uidHash = hashUid(control?.holderUid);
        const matches = context.roster.filter(candidate => candidate.uidHash === uidHash);
        return matches.length === 1 ? [{ shuttleId, roleId: matches[0].roleId, uidHash }] : [];
      });
      if (spec.endpoint === 'transferShuttleControlCommand' && holders[0]?.shuttleId !== PRESS_SHUTTLE_ID) {
        const firstHolder = holders[0];
        const control = sourceState.shuttleControl?.[firstHolder?.shuttleId];
        resolvedPrintedOwner = firstHolder && resolveCurrentPrintedOwnerActor({ shuttleId: firstHolder.shuttleId,
          control, roster: context.roster });
        if (!resolvedPrintedOwner) {
          return refuse('the exact printed owner and current holder are not uniquely admitted for this shuttle');
        }
        holders = [resolvedPrintedOwner];
      }
    }
    if (!holders.length) {
      const refuse = async () => ({ offered: false, reason: 'no uniquely admitted current shuttle-holder profile is source-projected' });
      return { expected: {}, prepare: refuse, inspect: async () => ({}) };
    }
    holderTarget = { shuttleId: holders[0].shuttleId };
    roleToUse = holders[0].roleId;
    }
  }
  const preserveMountedShuttleRoute = spec.actorRoleId === 'current-shuttle-holder' &&
    ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit',
      'completeShuttleArrival'].includes(spec.endpoint);
  const initialSurface = gmOperation ? await game.select('gm', { deadlineAt: gmOperation.deadlineAt })
    : preserveMountedShuttleRoute ? await game.select(roleToUse, { enter: false }) : await game.select(roleToUse);
  let initialCounterLifecycle = null;
  if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) {
    remainingGmOperation(gmOperation);
    initialCounterLifecycle = await observeLifecycleActor(initialSurface, context.initial.sessionId).catch(() => null);
    remainingGmOperation(gmOperation);
  }
  const actor = await initialSurface.observe();
  if (actor?.sessionId !== context.initial.sessionId || actor.sameActor !== true || actor.connection !== 'live' || actor.freshness !== 'server') {
    const refuse = async () => ({ offered: false, reason: 'the original actor/session is not currently live from a server snapshot' });
    return { expected: {}, prepare: refuse, inspect: async () => ({}) };
  }
  if (sourceAlertType && (actor.playerRole !== 'gm' || actor.gmInstanceOwned !== true ||
      actor.uidHash !== context.started?.uidHash || actor.instanceId !== context.started?.instanceId ||
      context.started.uidHash !== context.initial.uidHash ||
      context.started.sessionId !== undefined && context.started.sessionId !== context.initial.sessionId)) {
    return refuse('the source alert must be acknowledged by the original started GM instance');
  }
  if (pressOrigin && (actor.uidHash !== pressOrigin.uidHash || actor.profileRoleId !== 'press-officer' ||
      actor.activeConsoleRoleId !== 'press-officer' || actor.assignedRoleId !== null)) {
    return refuse('the source-mounted Press route no longer belongs to the original Press holder and role');
  }
  const memberScopedShuttleCommandEndpoint = MEMBER_SCOPE_SHUTTLE_COMMAND_ENDPOINTS.has(spec.endpoint) &&
    holderTarget.shuttleId !== PRESS_SHUTTLE_ID;
  const printedOwnerControlEndpoint = spec.endpoint === 'transferShuttleControlCommand' &&
    holderTarget.shuttleId !== PRESS_SHUTTLE_ID;
  const documentAuthorityShuttleId = ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit',
    'completeShuttleArrival'].includes(spec.endpoint) || memberScopedShuttleCommandEndpoint || printedOwnerControlEndpoint
    ? holderTarget.shuttleId : undefined;
  if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) remainingGmOperation(gmOperation);
  const state = context.shuttleSourceDiagnosticOnly === true
    ? await readActionState(initialSurface, documentAuthorityShuttleId, { diagnosticOnly: true })
    : await readActionState(initialSurface, documentAuthorityShuttleId);
  if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) remainingGmOperation(gmOperation);
  if (!liveState(state, context.initial.sessionId)) {
    const refuse = async () => ({ offered: false, reason: 'the required current server session projection is unavailable' });
    return { expected: {}, prepare: refuse, inspect: async () => ({}) };
  }
  if (sourceAlertType) {
    const witness = context.sourceAlertWitness;
    if (!witness || witness.type !== sourceAlertType ||
        !gmSourceAlertWitnessMatches(state, witness, { sessionId: context.initial.sessionId,
          gmUidHash: context.started?.uidHash, gmInstanceId: context.started?.instanceId })) {
      return refuse('the exact source alert row, original GM target, or source revision is stale or unavailable');
    }
    holderTarget = { ...holderTarget, shipId: witness.shipId, sourceAlertWitness: witness };
  }
  if (pressOrigin && !pressShuttleOriginAuthorityMatches(pressOrigin, state, {
    sessionId: context.initial.sessionId, uidHash: pressOrigin.uidHash, groupId: pressOrigin.groupId,
    cycle: pressOrigin.cycle, controlRevision: pressOrigin.controlRevision,
    sourceAuthority: pressOrigin.sourceAuthority,
  })) {
    return refuse('the original Press UID, current document generation, group membership, control or cycle changed');
  }
  if (resolvedPrintedOwner) {
    const authority = state.currentDocumentAuthority;
    const groupId = state.currentMemberScope?.groupId;
    const printedOwnerAuthority = { sessionId: context.initial.sessionId,
      uidHash: resolvedPrintedOwner.uidHash, roleId: resolvedPrintedOwner.roleId,
      cycle: state.cycle, shuttleId: resolvedPrintedOwner.shuttleId, groupId,
      controlOwnerUidHash: resolvedPrintedOwner.ownerUidHash,
      controlHolderUidHash: resolvedPrintedOwner.holderUidHash,
      controlRevision: resolvedPrintedOwner.controlRevision, sourceAuthority: authority };
    if (actor.uidHash !== resolvedPrintedOwner.uidHash || actor.profileRoleId !== resolvedPrintedOwner.roleId ||
        actor.activeConsoleRoleId !== resolvedPrintedOwner.roleId || actor.assignedRoleId !== resolvedPrintedOwner.roleId ||
        currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
          uidHash: resolvedPrintedOwner.uidHash, roleId: resolvedPrintedOwner.roleId,
          shuttleId: resolvedPrintedOwner.shuttleId }) !== groupId ||
        !currentPrintedOwnerControlMatches(state, actor, printedOwnerAuthority)) {
      return refuse('the printed owner, holder, current member craft scope, or current document authority is not current');
    }
    holderTarget.printedOwnerAuthority = printedOwnerAuthority;
  }
  if (spec.endpoint === 'requestShuttleDeparture' && pressOrigin) {
    const dockings = state.shuttleDockings?.filter(row => row.shuttleId === PRESS_SHUTTLE_ID) ?? [];
    if (dockings.length !== 1 || dockings[0].shipId !== pressOrigin.originShipId ||
        !state.pressGroupAuthority.fleetGroupVesselIds.includes(pressOrigin.originShipId) ||
        !state.activeVesselIds?.includes(pressOrigin.originShipId)) {
      return refuse('the original SNN must have one current docked host in the source Press group projection');
    }
  }
  const resolved = mountedTarget(spec, actor, state, { roleId: roleToUse, target: holderTarget });
  const coreShuttleMovementEndpoint = ['requestShuttleDeparture', 'beginShuttleTransit',
    'retargetShuttleTransit'].includes(spec.endpoint) && resolved.target.shuttleId !== PRESS_SHUTTLE_ID;
  const coreShuttleArrivalEndpoint = spec.endpoint === 'completeShuttleArrival' &&
    resolved.target.shuttleId !== PRESS_SHUTTLE_ID;
  const originHostShipId = context.shuttleOriginHostShipId;
  const originGroupId = context.shuttleOriginAuthority?.groupId;
  if (coreShuttleMovementEndpoint) {
    const memberGroupId = coreShuttleMovementMemberGroupId(state, resolved.target.shuttleId,
      originGroupId, originHostShipId, undefined, spec.endpoint);
    if (!shuttleOriginAuthorityMatches(context.shuttleOriginAuthority, state, {
      sessionId: context.initial.sessionId, uidHash: actor.uidHash, roleId: resolved.roleId,
      groupId: originGroupId, cycle: state.cycle,
      controlRevision: state.shuttleControl?.[resolved.target.shuttleId]?.revision,
    }, resolved.target.shuttleId) || memberGroupId !== originGroupId) {
      return refuse('the original Core shuttle host is missing or outside the current same-group member scope');
    }
  }
  if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) {
    const counterActorBefore = counterGmActorProjection(actor, initialCounterLifecycle, state);
    if (!counterGmLifecycleMatches(actor, initialCounterLifecycle, state, context.initial.sessionId) ||
        !counterGmActorMatches(counterActorBefore, counterActorBefore, context, resolved.target.shipId)) {
      return refuse('the original GM lifecycle tuple does not match the current source phase and cycle');
    }
    resolved.target.counterActorBefore = counterActorBefore;
  }
  const roleId = resolved.roleId;
  const uidHash = actorUidHash(actor);
  const expected = { sessionId: context.initial.sessionId, roleId, uidHash, cycle: state.cycle,
    ...(actor.playerRole === 'gm' ? { instanceId: actor.instanceId } : {}),
    ...(resolved.target.shipId ? { shipId: resolved.target.shipId } : {}),
    ...(sourceAlertType ? { sourceAlertWitness: resolved.target.sourceAlertWitness } : {}),
    ...(resolved.target.shuttleId ? { shuttleId: resolved.target.shuttleId } : {}),
    ...(resolved.target.targetShipName ? { targetShipName: resolved.target.targetShipName } : {}) };
  if (resolved.target.shipId) expected.groupId = state.shipFleetGroupIds?.[resolved.target.shipId];
  if (resolved.target.shuttleId) {
    const docking = state.shuttleDockings?.filter(row => row.shuttleId === resolved.target.shuttleId) ?? [];
    if (!memberScopedShuttleCommandEndpoint && docking.length === 1) {
      expected.groupId = state.shipFleetGroupIds?.[docking[0].shipId];
    }
    const controlRevision = state.shuttleControl?.[resolved.target.shuttleId]?.revision;
    if (isRevision(controlRevision)) expected.controlRevision = controlRevision;
  }
  if (printedOwnerControlEndpoint) {
    const ownerAuthority = resolved.target.printedOwnerAuthority;
    if (!ownerAuthority || ownerAuthority.shuttleId !== resolved.target.shuttleId ||
        ownerAuthority.controlRevision !== expected.controlRevision) {
      return refuse('the original printed-owner control revision is incomplete or changed');
    }
    expected.groupId = ownerAuthority.groupId;
    expected.sourceAuthority = ownerAuthority.sourceAuthority;
    expected.controlOwnerUidHash = ownerAuthority.controlOwnerUidHash;
    expected.controlHolderUidHash = ownerAuthority.controlHolderUidHash;
    expected.controlRevision = ownerAuthority.controlRevision;
  }
  if (pressOrigin) {
    expected.groupId = pressOrigin.groupId;
    expected.controlRevision = pressOrigin.controlRevision;
    expected.originShipId = pressOrigin.originShipId;
    expected.pressOriginAuthority = pressOrigin;
    expected.sourceAuthority = pressOrigin.sourceAuthority;
  }
  if (['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit'].includes(spec.endpoint) &&
      context.shuttleOriginAuthority?.groupId) {
    expected.groupId = context.shuttleOriginAuthority.groupId;
    expected.sourceAuthority = context.shuttleOriginAuthority.sourceAuthority;
  }
  if (coreShuttleMovementEndpoint) {
    expected.groupId = coreShuttleMovementMemberGroupId(state, resolved.target.shuttleId,
      originGroupId, originHostShipId, undefined, spec.endpoint) ?? undefined;
  }
  if (spec.endpoint === 'completeShuttleArrival' && validShuttleArrivalWitness(context.shuttleArrivalWitness)) {
    expected.groupId = context.shuttleArrivalWitness.groupId;
    expected.departureRequestId = context.shuttleArrivalWitness.departureRequestId;
    expected.transitRequestId = context.shuttleArrivalWitness.transitRequestId;
    expected.destinationShipId = context.shuttleArrivalWitness.destinationShipId;
    expected.transitRevision = context.shuttleArrivalWitness.transitRevision;
    expected.sourceAuthority = context.shuttleArrivalWitness.sourceAuthority;
  }
  if (coreShuttleArrivalEndpoint) {
    const arrivalWitness = context.shuttleArrivalWitness;
    const memberGroupId = coreShuttleArrivalMemberGroupId(state, resolved.target.shuttleId,
      originGroupId, originHostShipId, arrivalWitness?.destinationShipId);
    expected.groupId = memberGroupId === originGroupId && memberGroupId === arrivalWitness?.groupId
      ? memberGroupId : undefined;
  }
  if (memberScopedShuttleCommandEndpoint) {
    const memberGroupId = currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
      uidHash: actor.uidHash, roleId, shuttleId: resolved.target.shuttleId });
    if (memberGroupId) {
      expected.groupId = memberGroupId;
      expected.sourceAuthority = state.currentDocumentAuthority;
    }
  }
  if (spec.endpoint === 'completeShuttleArrival' && pressOrigin &&
      validPressArrivalWitness(context.pressShuttleArrivalWitness)) {
    expected.groupId = context.pressShuttleArrivalWitness.groupId;
    expected.departureRequestId = context.pressShuttleArrivalWitness.departureRequestId;
    expected.transitRequestId = context.pressShuttleArrivalWitness.transitRequestId;
    expected.destinationShipId = context.pressShuttleArrivalWitness.destinationShipId;
    expected.transitRevision = context.pressShuttleArrivalWitness.transitRevision;
    expected.pressOriginAuthority = pressOrigin;
    expected.sourceAuthority = context.pressShuttleArrivalWitness.sourceAuthority;
  }
  if (resolved.target.hostShipId && !coreShuttleMovementEndpoint && !coreShuttleArrivalEndpoint &&
      !memberScopedShuttleCommandEndpoint) {
    expected.groupId = state.shipFleetGroupIds?.[resolved.target.hostShipId];
  }
  let auxiliary = null;
  if (spec.endpoint === 'rollHummingbirdHarvest' || spec.endpoint === 'allocateHummingbirdHarvest') auxiliary = await readHarvest(initialSurface).catch(() => null);
  if (spec.endpoint === 'chooseBoaMissionReclamationOpportunity') auxiliary = await readBoaWorkspace(initialSurface, context.initial.sessionId).catch(() => null);
  const initialPlan = await planFor({ spec, surface: initialSurface, actor, state, context, target: resolved.target, gmOperation });
  if (resolved.target.shipId && expected.shipId === undefined) expected.shipId = resolved.target.shipId;
  if (spec.endpoint === 'applyShipCounterSteps' && initialPlan.counterSelection) {
    expected.counterSelection = initialPlan.counterSelection;
    expected.targetShipName = resolved.target.targetShipName;
  }
  if (coreShuttleMovementEndpoint) {
    const destinationShipId = resolved.target.destinationShipId ?? resolved.target.movementBefore?.destinationShipId;
    const memberGroupId = coreShuttleMovementMemberGroupId(state, resolved.target.shuttleId,
      originGroupId, originHostShipId, destinationShipId, spec.endpoint);
    if (memberGroupId !== originGroupId) {
      return refuse('the original Core shuttle host and movement destination are outside the current same-group member scope');
    }
    expected.groupId = memberGroupId;
  } else if (resolved.target.hostShipId && !coreShuttleArrivalEndpoint && !memberScopedShuttleCommandEndpoint) {
    expected.groupId = state.shipFleetGroupIds?.[resolved.target.hostShipId];
  }
  if (memberScopedShuttleCommandEndpoint) {
    const memberGroupId = currentMemberShuttleCommandGroupId(state, { sessionId: context.initial.sessionId,
      uidHash: actor.uidHash, roleId, shuttleId: resolved.target.shuttleId,
      hostShipId: resolved.target.hostShipId,
      destinationShipId: spec.endpoint === 'evacuateShuttleSurvivorsCommand'
        ? resolved.target.destinationShipId : undefined });
    if (memberGroupId !== expected.groupId) {
      return refuse('the source shuttle host or destination is missing from the original current member scope');
    }
    expected.groupId = memberGroupId;
    expected.sourceAuthority = state.currentDocumentAuthority;
  }
  if (resolved.target.hostShipId && spec.endpoint === 'rechargeHostConsoleFromShuttle') {
    expected.expectedHostShipId = resolved.target.hostShipId;
    expected.maintenanceRevision = resolved.target.maintenanceRevision;
  }
  for (const field of ['shuttleId', 'hostShipId', 'destinationShipId', 'resourceId', 'direction', 'amount',
    'sourceShipId', 'departureRequestId', 'transitRequestId']) {
    if (resolved.target[field] !== undefined) expected[field] = resolved.target[field];
  }
  if (spec.endpoint === 'chooseBoaMissionReclamationOpportunity' && initialPlan.expectedChoiceRevision !== undefined) {
    expected.sourceRevision = initialPlan.expectedChoiceRevision;
    expected.expectedChoiceRevision = initialPlan.expectedChoiceRevision;
    expected.groupId = auxiliary?.groupId;
    expected.opportunityId = resolved.target.opportunityId;
  } else if (spec.endpoint === 'setFacilitatorCensusNote') {
    if (isRevision(initialPlan.expectedSourceRevision)) expected.sourceRevision = initialPlan.expectedSourceRevision;
  } else {
    const revision = revisionFor(spec.endpoint, state, resolved.target, auxiliary);
    if (isRevision(revision)) expected.sourceRevision = revision;
  }
  if (printedOwnerControlEndpoint && expected.sourceRevision !== expected.controlRevision) {
    return refuse('the original printed-owner control revision is incomplete or changed');
  }
  if (initialPlan.expectedCost) expected.cost = initialPlan.expectedCost;
  else if (resolved.target.expectedCost) expected.cost = resolved.target.expectedCost;
  if (state.shipFleetGroupIds?.[resolved.target.shipId] && !expected.groupId) expected.groupId = state.shipFleetGroupIds[resolved.target.shipId];
  const preparedPlan = initialPlan;
  return {
    expected,
    ...(gmOperation ? { gmOperation } : {}),
    trainingChoice: spec.trainingChoice ? (preparedPlan.trainingChoice ?? 'gm-training:deliberate-choice') : null,
    ...(spec.endpoint === 'setGmShipConsoleWriteGrant' ? { cleanupMountedGmGrant: async () => {
      if (resolved.target.gmGrantEnableAttempted !== true) return null;
      return revokeMountedGmGrant(initialSurface, expected, resolved.target.gmClaimedAt, gmOperation);
    } } : {}),
    prepare: async ({ surface, actor: currentActor, source }) => {
      if (currentActor.uidHash !== uidHash || currentActor.sessionId !== expected.sessionId || currentActor.profileRoleId !== roleId && currentActor.playerRole !== 'gm')
        return { offered: false, reason: 'the selected original account or current role changed before the mounted action' };
      if (sourceAlertType && (currentActor.uidHash !== context.started.uidHash ||
          currentActor.instanceId !== context.started.instanceId || currentActor.gmInstanceOwned !== true ||
          currentActor.playerRole !== 'gm')) {
        return { offered: false, reason: 'the original started GM UID or owned instance changed before the alert dismissal' };
      }
      if (source.cycle !== state.cycle || source.phase !== 'active') return { offered: false, reason: 'the active phase changed before the mounted action' };
      if (expected.shuttleId && currentActor.activeConsoleRoleId !== roleId) return { offered: false, reason: 'the original current shuttle-holder console is no longer active' };
      // A denied census plan has no captured revision. Retain its original
      // unavailable-source/control evidence instead of inventing a revision.
      if (spec.endpoint === 'setFacilitatorCensusNote' && preparedPlan.offered !== true) return preparedPlan;
      if (!isRevision(expected.sourceRevision) && spec.endpoint !== 'setGmShipConsoleWriteGrant' &&
          spec.endpoint !== 'completeShuttleArrival') {
        return { offered: false, reason: 'the exact source revision is not safely readable for this case' };
      }
      const movementEndpoint = ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit',
        'completeShuttleArrival'].includes(spec.endpoint);
      let currentCounterLifecycle = null;
      if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) {
        remainingGmOperation(gmOperation);
        currentCounterLifecycle = await observeLifecycleActor(surface, context.initial.sessionId).catch(() => null);
        remainingGmOperation(gmOperation);
      }
      const latest = context.shuttleSourceDiagnosticOnly === true
        ? await readActionState(surface, movementEndpoint || memberScopedShuttleCommandEndpoint || printedOwnerControlEndpoint
          ? resolved.target.shuttleId : undefined, { diagnosticOnly: true })
        : await readActionState(surface, movementEndpoint || memberScopedShuttleCommandEndpoint || printedOwnerControlEndpoint
          ? resolved.target.shuttleId : undefined);
      if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) remainingGmOperation(gmOperation);
      if (!liveState(latest, expected.sessionId)) return { offered: false, reason: 'current server projection became stale before action' };
      if (sourceAlertType && !gmSourceAlertWitnessMatches(latest, expected.sourceAlertWitness, {
          sessionId: expected.sessionId, gmUidHash: context.started.uidHash,
          gmInstanceId: context.started.instanceId })) {
        return { offered: false, reason: 'the exact source alert identity or its vessel revision changed before the mounted action' };
      }
      const latestRevision = revisionFor(spec.endpoint, latest, resolved.target, auxiliary);
      if (isRevision(latestRevision) && latestRevision !== expected.sourceRevision) return { offered: false, reason: 'source revision changed before action' };
      if (memberScopedShuttleCommandEndpoint) {
        const memberGroupId = currentMemberShuttleCommandGroupId(latest, { sessionId: expected.sessionId,
          uidHash, roleId, shuttleId: resolved.target.shuttleId,
          hostShipId: resolved.target.hostShipId,
          destinationShipId: spec.endpoint === 'evacuateShuttleSurvivorsCommand'
            ? resolved.target.destinationShipId : undefined });
        const control = latest.shuttleControl?.[resolved.target.shuttleId];
        if (memberGroupId !== expected.groupId ||
            !sameCurrentDocumentAuthority(latest.currentDocumentAuthority, expected.sourceAuthority) ||
            hashUid(control?.holderUid) !== uidHash || control?.revision !== expected.controlRevision ||
            latest.cycle !== expected.cycle || !latest.activeVesselIds?.includes(resolved.target.hostShipId)) {
          return { offered: false, reason: 'the original shuttle holder, current document, member scope, host, or custody changed before action' };
        }
      }
      if (printedOwnerControlEndpoint &&
          (!currentPrintedOwnerControlMatches(latest, currentActor, expected) ||
           currentMemberShuttleCommandGroupId(latest, { sessionId: expected.sessionId,
             uidHash, roleId, shuttleId: resolved.target.shuttleId }) !== expected.groupId ||
           expected.controlRevision !== expected.sourceRevision)) {
        return { offered: false, reason: 'the original printed owner, current holder, member scope, current document or control revision changed before action' };
      }
      if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) {
        const currentCounterActor = counterGmActorProjection(currentActor, currentCounterLifecycle, latest);
        if (!counterGmLifecycleMatches(currentActor, currentCounterLifecycle, latest, context.initial.sessionId) ||
            !counterGmActorMatches(resolved.target.counterActorBefore, currentCounterActor, context, expected.shipId) ||
            !isRevision(expected.sourceRevision) || typeof expected.groupId !== 'string' || !expected.groupId ||
            expected.shipId !== resolved.target.shipId || latest.cycle !== expected.cycle ||
            !latest.activeVesselIds?.includes(expected.shipId) ||
            latest.shipFleetGroupIds?.[expected.shipId] !== expected.groupId) {
          return { offered: false, reason: 'the original GM or exact selected ship source tuple changed before the counter action' };
        }
        remainingGmOperation(gmOperation);
      }
      if (spec.endpoint === 'rechargeHostConsoleFromShuttle') {
        const hostShipId = expected.expectedHostShipId;
        const dockings = latest.shuttleDockings?.filter(row => row.shuttleId === expected.shuttleId) ?? [];
        const control = latest.shuttleControl?.[expected.shuttleId];
        const maintenance = latest.maintenanceCycles?.[hostShipId];
        const ledger = latest.serviceShuttleRecharges?.[expected.shuttleId];
        const serviceRevision = ledger?.revision ?? 0;
        if (dockings.length !== 1 || dockings[0].shipId !== hostShipId ||
            hashUid(control?.holderUid) !== uidHash || control?.revision !== expected.controlRevision ||
            !latest.activeVesselIds?.includes(hostShipId) ||
            (!memberScopedShuttleCommandEndpoint && latest.shipFleetGroupIds?.[hostShipId] !== expected.groupId) ||
            latest.shuttleFuelled?.[expected.shuttleId] !== true || latest.shipDamage?.[hostShipId]?.destroyed === true ||
            !maintenance || maintenance.turn !== expected.cycle || typeof maintenance.completedAt !== 'string' ||
            maintenance.revision !== expected.maintenanceRevision || !isRevision(serviceRevision) ||
            serviceRevision !== expected.sourceRevision || ledger?.cycle === expected.cycle ||
            latest.turnPhase?.turn !== expected.cycle || latest.turnPhase?.airspace?.state !== 'lifted' ||
            latest.turnPhase?.timerPause !== undefined) {
          return { offered: false, reason: 'current service-shuttle holder, host, maintenance, Coordination phase, fuel, or ledger no longer matches the prepared action' };
        }
      }
      const pressMovementEndpoint = movementEndpoint && expected.pressOriginAuthority?.shuttleId === PRESS_SHUTTLE_ID;
      if (pressMovementEndpoint && spec.endpoint !== 'completeShuttleArrival') {
        const origin = expected.pressOriginAuthority;
        const currentGroup = latest.pressGroupAuthority;
        const currentActiveVessels = pressActiveVesselIds(latest);
        const currentDocking = pressDockingWitness(latest);
        const currentMovement = await readShuttleMovement(surface, expected.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
        const currentWitness = currentMovement === undefined ? null : shuttleMovementWitness(expected.sessionId,
          PRESS_SHUTTLE_ID, uidHash, origin.groupId, latest.shuttleControl?.[PRESS_SHUTTLE_ID]?.revision,
          latest.cycle, currentMovement);
        const expectedDocking = spec.endpoint === 'requestShuttleDeparture' || spec.endpoint === 'beginShuttleTransit'
          ? { kind: 'press-shuttle-docking', shuttleId: PRESS_SHUTTLE_ID, dockingCount: 1,
            originShipId: origin.originShipId }
          : { kind: 'press-shuttle-docking', shuttleId: PRESS_SHUTTLE_ID, dockingCount: 0, originShipId: null };
        if (currentActor.sameActor !== true || currentActor.profileRoleId !== 'press-officer' ||
            currentActor.activeConsoleRoleId !== 'press-officer' || currentActor.assignedRoleId !== null ||
            !pressShuttleOriginAuthorityMatches(origin, latest, { sessionId: expected.sessionId,
              uidHash, groupId: expected.groupId, cycle: expected.cycle,
              controlRevision: expected.controlRevision, sourceAuthority: expected.sourceAuthority }) ||
            !samePressDocumentAuthority(latest.pressDocumentAuthority, preparedPlan.pressSourceAuthorityBefore) ||
            !samePressGroupAuthority(currentGroup, preparedPlan.pressGroupAuthorityBefore) ||
            JSON.stringify(currentActiveVessels) !== JSON.stringify(preparedPlan.pressActiveVesselIdsBefore) ||
            JSON.stringify(currentDocking) !== JSON.stringify(expectedDocking) ||
            !currentWitness || JSON.stringify(currentWitness) !== JSON.stringify(preparedPlan.transitionBefore) ||
            !pressDestinationIsCurrentGroupMember(latest, origin, expected.destinationShipId)) {
          return { offered: false, reason: 'the original Press holder, source document, group, docking, destination or exact movement state changed before action' };
        }
      } else if (pressMovementEndpoint && spec.endpoint === 'completeShuttleArrival') {
        const origin = expected.pressOriginAuthority;
        const armAutomatic = context.pressShuttleArrivalCaptureMode === 'automatic-source-effect';
        const movement = await readShuttleMovement(surface, expected.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
        const readiness = pressSourceTimedArrivalReady(latest, movement, expected.sessionId, origin,
          context.pressShuttleArrivalWitness, { armAutomatic });
        const panel = surface.page.getByRole('region', { name: 'Shuttle departure', exact: true });
        const retryCount = await panel.getByRole('button', { name: 'Retry arrival', exact: true }).count();
        const completeControl = panel.getByRole('button', { name: 'Complete arrival', exact: true });
        const completeCount = await completeControl.count();
        if (!readiness || !samePressDocumentAuthority(readiness.sourceAuthority, preparedPlan.arrival?.authorityBefore) ||
            !samePressGroupAuthority(latest.pressGroupAuthority, preparedPlan.pressGroupAuthorityBefore) ||
            JSON.stringify(pressActiveVesselIds(latest)) !== JSON.stringify(preparedPlan.pressActiveVesselIdsBefore) ||
            JSON.stringify(pressDockingWitness(latest)) !== JSON.stringify(preparedPlan.pressDockingBefore) ||
            JSON.stringify(readiness.before) !== JSON.stringify(preparedPlan.arrival?.before) ||
            JSON.stringify(readiness.beforeProjection) !== JSON.stringify(preparedPlan.arrival?.beforeProjection) ||
            retryCount !== 0 || armAutomatic && completeCount !== 0 || !armAutomatic &&
              (completeCount !== 1 || !await completeControl.isVisible() || !await completeControl.isEnabled())) {
          return { offered: false, reason: 'the original Press source transit, current authority, or single-shot natural arrival readiness changed before action' };
        }
      } else if (['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit'].includes(spec.endpoint)) {
        if (!shuttleOriginAuthorityMatches(context.shuttleOriginAuthority, latest, {
          sessionId: expected.sessionId, uidHash, roleId,
          groupId: context.shuttleOriginAuthority?.groupId, cycle: expected.cycle,
          controlRevision: context.shuttleOriginAuthority?.controlRevision,
        }, resolved.target.shuttleId) || expected.groupId !== context.shuttleOriginAuthority?.groupId ||
            spec.endpoint === 'requestShuttleDeparture' && resolved.target.shuttleId !== PRESS_SHUTTLE_ID &&
              !currentMemberShuttleScopeMatches(latest,
              resolved.target.shuttleId, context.shuttleOriginAuthority?.groupId, {
                hostShipId: resolved.target.hostShipId, destinationShipId: resolved.target.destinationShipId,
              })) {
          return { offered: false, reason: 'the original pre-departure group or same-document holder authority changed before the movement action',
            ...shuttlePrepareSourceDiagnostic(context, preparedPlan, { originGuardPassed: false }) };
        }
        let movementReadErrorCode = null;
        const movement = context.shuttleSourceDiagnosticOnly === true
          ? await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(error => {
            movementReadErrorCode = safeShuttleMovementDiagnosticCode(error);
            return undefined;
          })
          : await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(() => undefined);
        const witness = shuttleMovementWitness(expected.sessionId, resolved.target.shuttleId, uidHash,
          context.shuttleOriginAuthority.groupId, latest.shuttleControl?.[resolved.target.shuttleId]?.revision,
          latest.cycle, movement);
        if (!witness || JSON.stringify(witness) !== JSON.stringify(preparedPlan.transitionBefore)) {
          return { offered: false, reason: 'source shuttle movement changed before the mounted action',
            ...shuttlePrepareSourceDiagnostic(context, preparedPlan, {
              originGuardPassed: true, movementRead: movement === null ? 'missing' : movement === undefined ? 'unreadable' : 'record',
              movementReadErrorCode, movementWitnessPresent: !!witness,
              movementWitnessMatchesTransitionBefore: witness ? false : null,
            }) };
        }
        if (context.shuttleSourceDiagnosticOnly === true) {
          preparedPlan.sourceDiagnosticOnly = shuttlePrepareSourceDiagnostic(context, preparedPlan, {
            originGuardPassed: true, movementRead: movement === null ? 'missing' : movement === undefined ? 'unreadable' : 'record',
            movementReadErrorCode, movementWitnessPresent: true,
            movementWitnessMatchesTransitionBefore: true,
          }).sourceDiagnosticOnly;
        }
      }
      if (spec.endpoint === 'completeShuttleArrival' && !pressMovementEndpoint) {
        const armAutomatic = context.shuttleArrivalCaptureMode === 'automatic-source-effect';
        const movement = await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(() => undefined);
        const readiness = sourceTimedArrivalReady(latest, movement, expected.sessionId,
          resolved.target.shuttleId, uidHash, roleId, context.shuttleArrivalWitness,
          context.shuttleOriginAuthority, context.shuttleOriginHostShipId, { armAutomatic });
        const panel = surface.page.getByRole('region', { name: 'Shuttle departure', exact: true });
        const retryCount = await panel.getByRole('button', { name: 'Retry arrival', exact: true }).count();
        const completeCount = await panel.getByRole('button', { name: 'Complete arrival', exact: true }).count();
        if (!readiness || !sameCurrentDocumentAuthority(readiness.sourceAuthority, preparedPlan.arrival?.authorityBefore) ||
            JSON.stringify(readiness.before) !== JSON.stringify(preparedPlan.arrival?.before) ||
            JSON.stringify(readiness.beforeProjection) !== JSON.stringify(preparedPlan.arrival?.beforeProjection) ||
            retryCount !== 0 || armAutomatic && completeCount !== 0) {
          return { offered: false, reason: 'the actual source-timed holder, transit, Coordination window, or single-shot ready control changed before arrival' };
        }
      }
      if (!preparedPlan.offered) return preparedPlan;
      return preparedPlan;
    },
    inspect: async ({ surface, result, request, replay, actorAfter }) => {
      if (sourceAlertType) {
        const witness = expected.sourceAlertWitness;
        const latest = await waitForSourceAlertRemoval(surface, witness).catch(() => null);
        const latestAlerts = sourceAlertType === 'population' ? latest?.populationAlerts : latest?.unrestAlerts;
        const sourceRevisionAfter = latest?.vesselActionRevisions?.[witness.shipId];
        const alertIdentityMatched = gmSourceAlertWitnessMatches(state, witness, {
          sessionId: context.initial.sessionId, gmUidHash: context.started?.uidHash,
          gmInstanceId: context.started?.instanceId });
        const alertRemoved = !!latestAlerts && !Object.hasOwn(latestAlerts, witness.shipId);
        const requestMatches = exactKeys(request, ['sessionId', 'shipId', 'instanceId', 'requestId', 'expectedRevision']) &&
          request.sessionId === witness.sessionId && request.shipId === witness.shipId &&
          request.instanceId === context.started?.instanceId && typeof request.requestId === 'string' &&
          request.requestId.length > 0 && request.expectedRevision === witness.sourceRevision;
        const resultMatches = result?.dismissed === true && result.shipId === witness.shipId &&
          hashUid(result.actorUid ?? '') === context.started?.uidHash && result.vesselId === witness.shipId &&
          result.turn === expected.cycle && result.phase === 'active' &&
          result.revision === witness.sourceRevision + 1 && result.idempotencyKey === request?.requestId &&
          result.auditId === `${sourceAlertType === 'population' ? 'dismiss-population' : 'dismiss-unrest'}-${request?.requestId}`;
        const replayMatches = !!replay && sameActionReceipt(result, replay);
        const actorOriginal = actorAfter?.sessionId === witness.sessionId &&
          actorAfter?.uidHash === context.started?.uidHash &&
          actorAfter?.instanceId === context.started?.instanceId && actorAfter?.gmInstanceOwned === true;
        const sourceAfterLive = liveState(latest, witness.sessionId) && latest.cycle === expected.cycle &&
          alertIdentityMatched && alertRemoved && sourceRevisionAfter === witness.sourceRevision + 1 &&
          requestMatches && resultMatches && replayMatches && actorOriginal;
        return {
          sourceAfter: { live: sourceAfterLive, sessionId: latest?.sessionId,
            cycle: latest?.cycle, revision: sourceRevisionAfter,
            ...(latest?.shipFleetGroupIds?.[witness.shipId]
              ? { groupId: latest.shipFleetGroupIds[witness.shipId] } : {}) },
          sourceAlertTransition: {
            kind: 'gm-source-alert-receipt-v1',
            type: sourceAlertType,
            shipId: witness.shipId,
            sourceRevisionBefore: witness.sourceRevision,
            sourceRevisionAfter,
            alertIdentityHash: witness.alertIdentityHash,
            alertIdentityMatched,
            alertRemoved,
            originalGmUidHash: context.started?.uidHash,
            originalGmInstanceHash: witness.gmInstanceHash,
            exactReplay: replayMatches,
          },
          rendered: await positiveRenderedStatus(surface, spec.endpoint, result),
        };
      }
      if (CERTIFIED_GM_RECIPES.has(spec.endpoint)) {
        return inspectMountedGmControl({ context, surface, request, result, spec, expected, target: resolved.target, gmOperation });
      }
      if (COUNTER_SOURCE_WAIT_ENDPOINTS.has(spec.endpoint)) {
        const selection = resolved.target.counterSelection;
        const sourceActorBefore = resolved.target.counterActorBefore;
        await bindCounterGmOperation(surface, gmOperation, expected, context, sourceActorBefore);
        const sourceCurrent = state => liveState(state, expected.sessionId) && state.phase === 'active' &&
          state.cycle === expected.cycle && state.activeVesselIds?.includes(expected.shipId) === true &&
          state.shipFleetGroupIds?.[expected.shipId] === expected.groupId;
        const requestMatches = !!request && Object.keys(request).length === GM_COUNTER_REQUEST_KEYS.length &&
          GM_COUNTER_REQUEST_KEYS.every(key => Object.hasOwn(request, key)) &&
          request.sessionId === expected.sessionId && request.instanceId === expected.instanceId &&
          request.shipId === expected.shipId && request.counter === 'resource' &&
          request.resourceId === selection?.resourceId && Array.isArray(request.steps) &&
          request.steps.length === 1 && request.steps[0] === selection?.step &&
          request.expectedRevision === expected.sourceRevision &&
          typeof request.requestId === 'string' && request.requestId.length > 0;
        let latest = await readActionState(surface).catch(() => null);
        const nextSourceRevision = expected.sourceRevision + 1;
        if (requestMatches && sourceCurrent(latest) &&
            latest.vesselActionRevisions?.[expected.shipId] !== nextSourceRevision) {
          await waitForActionState(surface, state => sourceCurrent(state) &&
            state.vesselActionRevisions?.[expected.shipId] === nextSourceRevision, gmOperation);
        }
        latest = await readActionState(surface).catch(() => null);
        const group = surface.page.getByRole('group', { name: selection?.groupLabel, exact: true });
        const groupVisible = await group.count() === 1 && await group.isVisible() &&
          await group.getAttribute('aria-label') === selection?.groupLabel;
        const afterAmount = latest?.shipResources?.[expected.shipId]?.[selection?.resourceId];
        const afterRevision = latest?.vesselActionRevisions?.[expected.shipId];
        const sourceResultMatches = requestMatches && sourceCurrent(latest) &&
          afterRevision === nextSourceRevision && afterAmount === selection.beforeAmount + selection.step;
        const visibleCounter = groupVisible && sourceResultMatches
          ? await waitForMountedCounterValue(group, selection.resourceLabel, afterAmount, gmOperation) : null;
        const afterSource = {
          live: sourceResultMatches &&
            visibleCounter?.amount === afterAmount &&
            visibleCounter?.accessibleLabel === `${selection.resourceLabel}: ${afterAmount}`,
          sessionId: latest?.sessionId, cycle: latest?.cycle, revision: afterRevision,
          groupId: latest?.shipFleetGroupIds?.[expected.shipId],
        };
        const currentActor = await bindCounterGmOperation(surface, gmOperation, expected, context, sourceActorBefore);
        const lifecycleStillMatches = currentActor.sessionId === selection.sessionId &&
          currentActor.uidHash === selection.uidHash && currentActor.instanceId === selection.instanceId &&
          currentActor.claimedAt === selection.claimedAt &&
          currentActor.generation === selection.connectionGeneration &&
          currentActor.hydrationRevision === selection.hydrationRevision &&
          currentActor.activeConsoleRoleId === selection.actorRoleId &&
          currentActor.phase === selection.phase && currentActor.cycle === selection.cycle;
        afterSource.live = afterSource.live && lifecycleStillMatches;
        const counterSourceWitness = {
          ...selection,
          kind: 'gm-counter-source-witness-v1',
          afterAmount,
          afterVisibleAmount: visibleCounter?.amount,
          afterRevision,
        };
        const visible = afterSource.live && afterSource.groupId === selection.groupId &&
          afterSource.revision === selection.beforeRevision + 1;
        return {
          sourceAfter: afterSource,
          counterSourceWitness,
          rendered: {
            kind: 'gm-counter-rendered-source-v1',
            visible,
            resultStatus: visible ? 'committed' : null,
            shipId: selection.shipId,
            groupId: selection.groupId,
            resourceId: selection.resourceId,
            resourceLabel: selection.resourceLabel,
            beforeAmount: selection.beforeAmount,
            amount: afterAmount,
          },
        };
      }
      const movementEndpoint = ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit',
        'completeShuttleArrival'].includes(spec.endpoint);
      let movementAfter;
      if (coreShuttleMovementEndpoint) {
        movementAfter = await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(() => undefined);
      }
      const latest = await readActionState(surface, movementEndpoint || memberScopedShuttleCommandEndpoint || printedOwnerControlEndpoint
        ? resolved.target.shuttleId : undefined, coreShuttleMovementEndpoint ||
          coreShuttleArrivalEndpoint && context.shuttleArrivalCaptureMode === 'automatic-source-effect'
          ? { confirmMemberProjection: true } : {});
      if (printedOwnerControlEndpoint) {
        const action = resolved.target.controlTransferAction;
        const targetUid = resolved.target.controlTransferTargetUid;
        const requestKeys = action === 'handoff'
          ? ['sessionId', 'requestId', 'shuttleId', 'action', 'targetUid', 'expectedRevision']
          : ['sessionId', 'requestId', 'shuttleId', 'action', 'expectedRevision'];
        const requestMatches = exactKeys(request, requestKeys) && request.sessionId === expected.sessionId &&
          typeof request.requestId === 'string' && request.requestId.length > 0 &&
          request.shuttleId === expected.shuttleId && request.action === action &&
          request.expectedRevision === expected.controlRevision &&
          (action === 'handoff' ? request.targetUid === targetUid &&
            hashUid(request.targetUid) === resolved.target.controlTransferTargetUidHash
            : action === 'reclaim' && request.targetUid === undefined);
        const nextHolderHash = action === 'handoff'
          ? resolved.target.controlTransferTargetUidHash : expected.controlOwnerUidHash;
        const resultMatches = exactKeys(result, ['status', 'sessionId', 'requestId', 'action', 'shuttleId',
          'previousHolderUid', 'holderUid', 'ownerUid', 'revision']) && result.status === 'committed' &&
          result.sessionId === expected.sessionId && result.requestId === request?.requestId &&
          result.action === action && result.shuttleId === expected.shuttleId &&
          hashUid(result.ownerUid) === expected.controlOwnerUidHash &&
          hashUid(result.previousHolderUid) === expected.controlHolderUidHash &&
          hashUid(result.holderUid) === nextHolderHash &&
          result.revision === expected.controlRevision + 1;
        const afterAuthority = { ...expected, controlHolderUidHash: nextHolderHash,
          controlRevision: expected.controlRevision + 1 };
        const afterGroupId = currentMemberShuttleCommandGroupId(latest, { sessionId: expected.sessionId,
          uidHash, roleId, shuttleId: expected.shuttleId });
        const currentControl = latest?.shuttleControl?.[expected.shuttleId];
        const sourceAfterLive = requestMatches && resultMatches && afterGroupId === expected.groupId &&
          currentPrintedOwnerControlMatches(latest, actorAfter, afterAuthority) &&
          currentControl?.revision === expected.controlRevision + 1 &&
          hashUid(currentControl?.holderUid) === nextHolderHash &&
          latest.cycle === expected.cycle;
        return { sourceAfter: { live: sourceAfterLive, sessionId: latest?.sessionId,
          cycle: latest?.cycle, revision: currentControl?.revision,
          ...(typeof afterGroupId === 'string' ? { groupId: afterGroupId } : {}) },
        sourceAuthorityAfter: latest?.currentDocumentAuthority,
        transitionAfter: sourceAfterLive ? { kind: 'shuttle-control-transfer', action,
          shuttleId: expected.shuttleId, ownerUidHash: expected.controlOwnerUidHash,
          previousHolderUidHash: expected.controlHolderUidHash, holderUidHash: nextHolderHash,
          revision: currentControl.revision } : undefined,
        rendered: await positiveRenderedStatus(surface, spec.endpoint, result) };
      }
      if (memberScopedShuttleCommandEndpoint) {
        const memberGroupId = currentMemberShuttleCommandGroupId(latest, { sessionId: expected.sessionId,
          uidHash, roleId, shuttleId: resolved.target.shuttleId,
          hostShipId: resolved.target.hostShipId,
          destinationShipId: spec.endpoint === 'evacuateShuttleSurvivorsCommand'
            ? resolved.target.destinationShipId : undefined });
        const dockings = latest?.shuttleDockings?.filter(row => row.shuttleId === expected.shuttleId) ?? [];
        const control = latest?.shuttleControl?.[expected.shuttleId];
        const scopeAndAuthorityCurrent = memberGroupId === expected.groupId &&
          sameCurrentDocumentAuthority(latest?.currentDocumentAuthority, expected.sourceAuthority) &&
          liveState(latest, expected.sessionId) && latest.cycle === expected.cycle && latest.phase === 'active' &&
          hashUid(control?.holderUid) === uidHash && control?.revision === expected.controlRevision &&
          dockings.length === 1 && dockings[0].shipId === resolved.target.hostShipId &&
          latest.activeVesselIds?.includes(resolved.target.hostShipId) === true;
        const destinationCurrent = spec.endpoint !== 'evacuateShuttleSurvivorsCommand' ||
          latest.activeVesselIds?.includes(resolved.target.destinationShipId) === true &&
          latest.shipSurvivors?.[resolved.target.destinationShipId] !== undefined;
        const sourceAfterLive = scopeAndAuthorityCurrent && destinationCurrent;
        const sourceAfter = { live: sourceAfterLive, sessionId: latest?.sessionId, cycle: latest?.cycle,
          revision: afterRevision(spec.endpoint, latest, resolved.target, result, auxiliary),
          ...(typeof memberGroupId === 'string' ? { groupId: memberGroupId } : {}) };
        const transitionAfter = sourceAfterLive && spec.endpoint === 'evacuateShuttleSurvivorsCommand'
          ? shuttleEvacuationWitness(latest, resolved.target, uidHash, memberGroupId)
          : sourceAfterLive && spec.endpoint === 'transferShuttleCargoCommand'
            ? shuttleCargoWitness(latest.sessionId, latest.cycle, resolved.target.shuttleId, uidHash,
              memberGroupId, control.revision, resolved.target.hostShipId, resolved.target.resourceId,
              resolved.target.direction, resolved.target.amount,
              latest.shipResources?.[resolved.target.hostShipId]?.[resolved.target.resourceId],
              latest.shuttleCargo?.[resolved.target.shuttleId]?.[resolved.target.resourceId] ?? 0)
            : undefined;
        return { sourceAfter, transitionAfter,
          sourceAuthorityAfter: latest?.currentDocumentAuthority,
          rendered: await positiveRenderedStatus(surface, spec.endpoint, result) };
      }
      if (spec.endpoint === 'completeShuttleArrival' && pressOrigin) {
        const movementAfter = await readShuttleMovement(surface, expected.sessionId, PRESS_SHUTTLE_ID).catch(() => undefined);
        const arrivalAfter = pressArrivalProjection(latest, preparedPlan.arrival.before,
          pressOrigin, { movementAbsent: movementAfter === null, observedAt: new Date().toISOString() });
        return {
          sourceAfter: { live: latest?.live === true, sessionId: latest?.sessionId,
            cycle: latest?.cycle, phase: latest?.phase, groupId: expected.groupId },
          rendered: await positiveRenderedStatus(surface, spec.endpoint, result),
          arrivalAfter, authorityAfter: latest?.pressDocumentAuthority,
          pressGroupAuthorityAfter: latest?.pressGroupAuthority,
          pressActiveVesselIdsAfter: pressActiveVesselIds(latest),
          pressDockingAfter: pressDockingWitness(latest),
        };
      }
      if (spec.endpoint === 'completeShuttleArrival' && resolved.target.shuttleId === PRESS_SHUTTLE_ID) {
        const movementAfter = await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(() => undefined);
        const arrivalAfter = shuttleArrivalProjection(latest, resolved.target.arrival.before,
          { movementAbsent: movementAfter === null, observedAt: new Date().toISOString() });
        return {
          sourceAfter: { live: latest?.live === true, sessionId: latest?.sessionId,
            cycle: latest?.cycle, phase: latest?.phase, groupId: latest?.holderGroupId },
          rendered: await positiveRenderedStatus(surface, spec.endpoint, result),
          arrivalAfter, authorityAfter: latest?.currentDocumentAuthority,
        };
      }
      if (spec.endpoint === 'completeShuttleArrival') {
        const movementAfter = await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(() => undefined);
        const arrivalAfter = shuttleArrivalProjection(latest, resolved.target.arrival.before,
          { movementAbsent: movementAfter === null, observedAt: new Date().toISOString(),
            originHostShipId: context.shuttleOriginHostShipId });
        const arrivalWitness = context.shuttleArrivalWitness;
        const arrivalOrigin = context.shuttleOriginAuthority;
        const currentControl = latest?.shuttleControl?.[resolved.target.shuttleId];
        const memberGroupId = coreShuttleArrivalMemberGroupId(latest, resolved.target.shuttleId,
          expected.groupId, context.shuttleOriginHostShipId, expected.destinationShipId);
        const dockings = latest?.shuttleDockings?.filter(row => row.shuttleId === resolved.target.shuttleId) ?? [];
        const resultMatchesArrival = result?.status === 'arrived' && result.sessionId === expected.sessionId &&
          result.transitRequestId === expected.transitRequestId && result.shuttleId === expected.shuttleId &&
          result.hostShipId === expected.destinationShipId && result.transitRevision === expected.transitRevision &&
          typeof result.arrivedAt === 'string' && Number.isFinite(Date.parse(result.arrivedAt));
        const arrivalWitnessMatches = validShuttleArrivalWitness(arrivalWitness) &&
          arrivalWitness.sessionId === expected.sessionId && arrivalWitness.uidHash === uidHash &&
          arrivalWitness.roleId === expected.roleId && arrivalWitness.shuttleId === expected.shuttleId &&
          arrivalWitness.groupId === expected.groupId && arrivalWitness.cycle === expected.cycle &&
          arrivalWitness.controlRevision === expected.controlRevision &&
          arrivalWitness.departureRequestId === expected.departureRequestId &&
          arrivalWitness.transitRequestId === expected.transitRequestId &&
          arrivalWitness.destinationShipId === expected.destinationShipId &&
          arrivalWitness.transitRevision === expected.transitRevision &&
          sameCurrentDocumentAuthority(arrivalWitness.sourceAuthority, expected.sourceAuthority) &&
          sameShuttleOriginAuthority(arrivalOrigin, shuttleOriginAuthorityFromArrivalWitness(arrivalWitness));
        const sourceAfterValid = liveState(latest, expected.sessionId) && latest.phase === 'active' &&
          latest.cycle === expected.cycle && latest.holderGroupId === expected.groupId &&
          currentControl?.shuttleId === expected.shuttleId && currentControl.revision === expected.controlRevision &&
          hashUid(currentControl.holderUid) === expected.uidHash &&
          sameCurrentDocumentAuthority(latest.currentDocumentAuthority, expected.sourceAuthority) &&
          arrivalWitnessMatches && memberGroupId === expected.groupId && movementAfter === null &&
          dockings.length === 1 && dockings[0].shipId === expected.destinationShipId &&
          dockings[0].dockedAt === result?.arrivedAt && resultMatchesArrival &&
          arrivalAfter.destinationGroupId === expected.groupId && arrivalAfter.destinationActive === true;
        return {
          sourceAfter: { live: sourceAfterValid, sessionId: latest?.sessionId,
            cycle: latest?.cycle, phase: latest?.phase,
            groupId: typeof latest?.currentMemberScope?.groupId === 'string'
              ? latest.currentMemberScope.groupId : undefined },
          rendered: await positiveRenderedStatus(surface, spec.endpoint, result),
          arrivalAfter, authorityAfter: latest?.currentDocumentAuthority,
        };
      }
      if (!coreShuttleMovementEndpoint &&
          ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit'].includes(spec.endpoint)) {
        movementAfter = await readShuttleMovement(surface, expected.sessionId, resolved.target.shuttleId).catch(() => undefined);
      }
      let afterAuxiliary = null;
      if (spec.endpoint === 'rollHummingbirdHarvest' || spec.endpoint === 'allocateHummingbirdHarvest') afterAuxiliary = await readHarvest(surface).catch(() => null);
      if (spec.endpoint === 'chooseBoaMissionReclamationOpportunity') afterAuxiliary = await readBoaWorkspace(surface, expected.sessionId).catch(() => null);
      if (spec.endpoint === 'retargetShuttleTransit') resolved.target.movementRevisionAfter = movementAfter?.revision;
      const revision = afterRevision(spec.endpoint, latest, resolved.target, result, afterAuxiliary);
      const visible = await positiveRenderedStatus(surface, spec.endpoint, result);
      const resource = resolved.target.expectedCost?.resource;
      const cost = resource ? { ...resolved.target.expectedCost,
        before: resourceBalance(state, resolved.target, resource), after: resourceBalance(latest, resolved.target, resource) } : undefined;
      let corePostInspectPredicates;
      if (coreShuttleMovementEndpoint) {
        const origin = context.shuttleOriginAuthority;
        const destinationShipId = spec.endpoint === 'requestShuttleDeparture' ? request?.destinationShipId
          : spec.endpoint === 'beginShuttleTransit' ? resolved.target.movementBefore?.destinationShipId
            : resolved.target.destinationShipId;
        const memberGroupId = coreShuttleMovementMemberGroupId(latest, resolved.target.shuttleId,
          originGroupId, originHostShipId, destinationShipId, spec.endpoint, true);
        const expectedStatus = spec.endpoint === 'requestShuttleDeparture' ? 'requested' : 'in-transit';
        const currentControlRevision = latest?.shuttleControl?.[resolved.target.shuttleId]?.revision;
        const sourceTupleCurrent = liveState(latest, expected.sessionId) && latest.cycle === expected.cycle &&
          shuttleOriginAuthorityMatches(origin, latest, { sessionId: expected.sessionId, uidHash,
            roleId: expected.roleId, groupId: originGroupId, cycle: expected.cycle,
            controlRevision: origin?.controlRevision }, resolved.target.shuttleId) &&
          sameCurrentDocumentAuthority(latest?.currentDocumentAuthority, origin?.sourceAuthority);
        const movementTupleCurrent = movementAfter?.status === expectedStatus &&
          movementAfter?.shuttleId === resolved.target.shuttleId && movementAfter?.holderUidHash === uidHash &&
          movementAfter?.groupId === originGroupId && movementAfter?.controlRevision === origin?.controlRevision &&
          movementAfter?.cycle === expected.cycle && movementAfter?.destinationShipId === destinationShipId &&
          currentControlRevision === origin?.controlRevision && destinationShipId !== originHostShipId &&
          (spec.endpoint !== 'requestShuttleDeparture' ||
            result?.originShipId === originHostShipId && result?.destinationShipId === destinationShipId) &&
          (spec.endpoint === 'requestShuttleDeparture' || result?.destinationShipId === destinationShipId);
        if (context.shuttleSourceDiagnosticOnly === true) {
          corePostInspectPredicates = coreShuttlePostInspectPredicateDiagnostic({ latest, expected, origin,
            shuttleId: resolved.target.shuttleId, originGroupId, originHostShipId, destinationShipId,
            endpoint: spec.endpoint, memberGroupId, expectedStatus, currentControlRevision,
            sourceTupleCurrent, movementTupleCurrent, movementAfter, result });
        }
        if (memberGroupId !== originGroupId || memberGroupId !== expected.groupId ||
            !sourceTupleCurrent || !movementTupleCurrent) {
          const rejectedTransitionAfter = movementAfter === undefined ? undefined
            : shuttleMovementWitness(expected.sessionId, resolved.target.shuttleId, uidHash,
              originGroupId, currentControlRevision, latest?.cycle, movementAfter);
          return { sourceAfter: { live: false, sessionId: latest?.sessionId, cycle: latest?.cycle,
            revision, ...(typeof latest?.currentMemberScope?.groupId === 'string'
              ? { groupId: latest.currentMemberScope.groupId } : {}) },
          ...(rejectedTransitionAfter ? { transitionAfter: rejectedTransitionAfter } : {}),
          ...(corePostInspectPredicates ? { corePostInspectPredicates } : {}),
          sourceAuthorityAfter: latest?.currentDocumentAuthority };
        }
      } else if (resolved.target.hostShipId && expected.groupId && latest.shipFleetGroupIds?.[resolved.target.hostShipId] !== expected.groupId) {
        return { sourceAfter: { live: false, sessionId: latest?.sessionId, cycle: latest?.cycle, revision } };
      }
      const transitionAfter = spec.endpoint === 'evacuateShuttleSurvivorsCommand'
        ? shuttleEvacuationWitness(latest, resolved.target, uidHash, expected.groupId)
        : ['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit']
        .includes(spec.endpoint) && movementAfter !== undefined
        ? shuttleMovementWitness(expected.sessionId, resolved.target.shuttleId, uidHash,
          pressOrigin?.groupId ?? context.shuttleOriginAuthority?.groupId, latest.shuttleControl?.[resolved.target.shuttleId]?.revision,
          latest.cycle, movementAfter)
        : spec.endpoint === 'transferShuttleCargoCommand'
          ? shuttleCargoWitness(latest.sessionId, latest.cycle, resolved.target.shuttleId, uidHash,
            expectedGroup(latest, resolved.target), latest.shuttleControl?.[resolved.target.shuttleId]?.revision,
            resolved.target.hostShipId, resolved.target.resourceId, resolved.target.direction, resolved.target.amount,
            latest.shipResources?.[resolved.target.hostShipId]?.[resolved.target.resourceId],
            latest.shuttleCargo?.[resolved.target.shuttleId]?.[resolved.target.resourceId] ?? 0)
          : undefined;
      return {
        sourceAfter: { live: latest?.live === true, sessionId: latest?.sessionId, cycle: latest?.cycle,
          revision, ...(coreShuttleMovementEndpoint
            ? { groupId: latest.currentMemberScope.groupId }
            : expected.groupId ? { groupId: expected.groupId } : {}) },
        rendered: visible, ...(cost ? { cost } : {}), ...(transitionAfter ? { transitionAfter } : {}),
        ...(corePostInspectPredicates ? { corePostInspectPredicates } : {}),
        ...(['requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit'].includes(spec.endpoint)
          ? pressOrigin ? { pressSourceAuthorityAfter: latest?.pressDocumentAuthority,
            pressGroupAuthorityAfter: latest?.pressGroupAuthority,
            pressActiveVesselIdsAfter: pressActiveVesselIds(latest),
            pressDockingAfter: pressDockingWitness(latest) }
            : { sourceAuthorityAfter: latest?.currentDocumentAuthority } : {}),
      };
    },
  };
}

/** Finite action map for the existing core-craft and GM checkpoint callbacks. */
export function createPendingProcedureDefaultSteps() {
  const rows = [...CORE_CRAFT_PROCEDURES, ...GM_RULING_COUNTER_PROCEDURES];
  return Object.freeze(Object.fromEntries(rows.map(spec => [spec.id, input => recipeFor({ ...input, spec })])));
}
