import { createHash } from 'node:crypto';
import {
  Timestamp,
  type DocumentReference,
  type DocumentSnapshot,
  type Transaction,
} from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { commandError } from './commandErrors';
import { shipForRole } from './crewAccess';
import {
  ROLE_OWNED_CRAFT_CATALOG,
  shuttleDockingsAreKnownAndUnique,
  shuttleHostIsAllowed,
} from './craftOwnership';
import { isActiveSessionMember, playerRecordMeets, requireSignedInUid } from './actor';
import { isResourceShipId, type ShipResourceInventory } from './resources';
import { ROLE_IDS } from './roleConfiguration';
import { parseShuttleControl } from './shuttleControl';
import { replacementRoleFor } from './replacementRoles';
import { serviceRechargeDamageState, serviceRechargeResourceState } from './serviceShuttleRecharge';
import { SHIP_DAMAGE_DECKS, type ShipDamageState } from './shipDamage';
import { parseMacawRepairLedger, recordMacawSalvageUse } from './macawRepair';
import { phaseWindowDeadlinePassed, turnPhaseState } from './turnZero';
import { fleetGroupRecord } from './fleetGroups';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import {
  MACAW_DISMANTLING_SCRAP_GAIN,
  MACAW_SCRAP_LEDGER_SHIP_ID,
  dismantlingRewardField,
  isMacawDismantling,
  isPermissionedDismantlingCraftId,
  resolvePermissionedDismantling,
  type PermissionedDismantlingProposal,
} from './permissionedDismantling';
import { withVesselStateRevisions } from './vesselStateRevisions';
import { readShuttleFuelled, ShuttleUseRefusal } from './shuttleFuel';

type Data = Record<string, unknown>;

/**
 * The factory accepts the Admin Firestore surface so the release owner can
 * wrap each returned handler in onCall from the Functions entrypoint later.
 * Clients supply only IDs and expected revisions; actor UIDs, permissions,
 * proposal/consent records, receipts, and target revisions are server-owned.
 *
 * Exact handler requests:
 * - proposePermissionedDismantling:
 *   { sessionId, proposalId, craftId, targetShipId, targetConsoleId,
 *     expectedTargetRevision, expectedControlRevision }
 * - consentToPermissionedDismantling:
 *   { sessionId, proposalId, consentId, expectedTargetRevision }
 * - declinePermissionedDismantling:
 *   { sessionId, proposalId }
 * - revokePermissionedDismantlingConsent:
 *   { sessionId, proposalId, consentId }
 * - applyPermissionedDismantling:
 *   { sessionId, requestId, proposalId, consentId, expectedTargetRevision }
 *
 * The matching reply interfaces below are the exact result contracts. A stale
 * proposal/apply returns current revisions without writing; a successful apply
 * returns the next target revision and materials balance (engineering craft)
 * or the Capybara Scrap balance (Macaw, which carries scrapGain instead). The release owner
 * should keep the four private subcollections server-write-only when wiring UI.
 */
export interface PermissionedDismantlingCallableRequest {
  readonly auth?: { readonly uid?: string } | null;
  readonly data?: unknown;
}

/** Minimal Firestore seam keeps the transaction behavior directly testable. */
export interface PermissionedDismantlingCallableDatabase {
  doc(path: string): unknown;
  runTransaction<T>(work: (transaction: unknown) => Promise<T>): Promise<T>;
}

export interface PermissionedDismantlingCallableDependencies {
  readonly db: PermissionedDismantlingCallableDatabase;
  readonly serverTimestamp: () => unknown;
  readonly now: () => Date;
}

export interface PermissionedDismantlingProposalReply {
  readonly status: 'proposed' | 'replayed';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly craftId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly targetRevision: number;
  readonly controlRevision: number;
  readonly materialGain?: number;
  readonly scrapGain?: number;
}

export interface PermissionedDismantlingStaleProposalReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly expectedTargetRevision: number;
  readonly currentTargetRevision: number;
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
}

export interface PermissionedDismantlingConsentReply {
  readonly status: 'consented' | 'replayed';
  readonly consentStatus: 'granted' | 'revoked' | 'consumed';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly targetRevision: number;
}

export interface PermissionedDismantlingRevokeReply {
  readonly status: 'revoked' | 'replayed';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
}

export interface PermissionedDismantlingDeclineReply {
  readonly status: 'declined' | 'replayed';
  readonly sessionId: string;
  readonly proposalId: string;
}

export interface PermissionedDismantlingApplyReply {
  readonly status: 'applied' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly targetRevision: number;
  readonly materialGain?: number;
  readonly materialsAfter?: number;
  readonly scrapGain?: number;
  readonly scrapAfter?: number;
}

export interface PermissionedDismantlingStaleApplyReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly expectedTargetRevision: number;
  readonly currentTargetRevision: number;
}

interface ProposalCommand {
  readonly sessionId: string;
  readonly proposalId: string;
  readonly craftId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly expectedTargetRevision?: number;
  readonly expectedControlRevision: number;
}

interface ConsentCommand {
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly expectedTargetRevision: number;
}

interface RevokeCommand {
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
}

interface DeclineCommand {
  readonly sessionId: string;
  readonly proposalId: string;
}

interface ApplyCommand {
  readonly sessionId: string;
  readonly requestId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly expectedTargetRevision: number;
}

interface StoredProposal extends PermissionedDismantlingProposal {
  readonly type: 'permissioned-dismantling-proposal';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly proposerUid: string;
  readonly controlRevision: number;
  readonly targetFingerprint: string;
  readonly status: 'pending' | 'declined' | 'applied';
  readonly createdAt: unknown;
  readonly declinedAt?: unknown;
  readonly declinedByUid?: string;
  readonly appliedAt?: unknown;
  readonly appliedByUid?: string;
  readonly consumedConsentId?: string;
}

interface StoredConsent extends PermissionedDismantlingProposal {
  readonly type: 'permissioned-dismantling-consent';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly controlRevision: number;
  readonly actorUid: string;
  readonly status: 'granted' | 'revoked' | 'consumed';
  readonly createdAt: unknown;
  readonly revokedAt?: unknown;
  readonly consumedAt?: unknown;
  readonly consumedByUid?: string;
}

type StoredTargetState = {
  readonly type: 'permissioned-dismantling-target-state';
  readonly sessionId: string;
  readonly targetShipId: string;
  readonly revision: number;
  readonly fingerprint: string;
  readonly updatedAt: unknown;
} & ({ readonly observedSessionUpdatedAt: unknown } | { readonly observedVesselActionRevision: number });

/**
 * The version a target revision observed besides the target's values. A
 * current session keeps a per-ship action revision that the ship actions in
 * index.ts advance, so the consent is bound to the target ship alone and
 * survives unrelated session writes (#623). A legacy session without that
 * revision falls back to the whole session's updatedAt, as before.
 *
 * Every writer of a ship's damage or resources advances that revision in the
 * same write (`withVesselStateRevisions`), so a change that a later write
 * reverts still stales the consent: the revision never returns to an observed
 * value. The fingerprint also carries the cycle, so no consent outlives its
 * cycle (risk review 5, D5-2).
 */
type ObservedTargetVersion =
  | { readonly kind: 'vessel'; readonly revision: number }
  | { readonly kind: 'session'; readonly updatedAt: unknown };

/**
 * This callable's private revision is paired with a fingerprint of the target
 * damage and resource ledgers and the observed target version. The
 * fingerprint catches changed target values; the version also catches a target
 * change that is later reverted before apply.
 */
interface CurrentTargetState {
  readonly damage: ShipDamageState;
  readonly resources: ShipResourceInventory;
  readonly revision: number;
  readonly fingerprint: string;
  readonly observed: ObservedTargetVersion;
  readonly stateExists: boolean;
  readonly stateNeedsRefresh: boolean;
}

interface StoredApplyReceipt {
  readonly type: 'permissioned-dismantling-receipt';
  readonly sessionId: string;
  readonly requestId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly actorUid: string;
  readonly requestFingerprint: string;
  readonly result: PermissionedDismantlingApplyReply;
  readonly createdAt: unknown;
}

type PermissionedDismantlingInboxStatus = 'pending' | 'consented' | 'declined' | 'revoked' | 'applied';

interface StoredPermissionedDismantlingInbox {
  readonly type: 'permissioned-dismantling-inbox';
  readonly sessionId: string;
  readonly targetShipId: string;
  readonly proposalId: string;
  readonly proposerUid: string;
  readonly craftId: string;
  readonly targetConsoleId: string;
  readonly targetRevision: number;
  readonly materialGain?: number;
  readonly scrapGain?: number;
  readonly status: PermissionedDismantlingInboxStatus;
  readonly consentId: string | null;
  readonly materialsAfter?: number | null;
  readonly scrapAfter?: number | null;
  readonly updatedAt: unknown;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const PROPOSAL_BASE_KEYS = [
  'type', 'sessionId', 'proposalId', 'proposerUid', 'craftId', 'targetShipId',
  'targetConsoleId', 'targetRevision', 'controlRevision',
  'targetFingerprint', 'status', 'createdAt',
] as const;
const PROPOSAL_APPLIED_KEYS = ['appliedAt', 'appliedByUid', 'consumedConsentId'] as const;
const PROPOSAL_DECLINED_KEYS = ['declinedAt', 'declinedByUid'] as const;
const CONSENT_BASE_KEYS = [
  'type', 'sessionId', 'proposalId', 'consentId', 'actorUid', 'craftId',
  'targetShipId', 'targetConsoleId', 'targetRevision',
  'controlRevision', 'status', 'createdAt',
] as const;
const TARGET_STATE_BASE_KEYS = [
  'type', 'sessionId', 'targetShipId', 'revision', 'fingerprint', 'updatedAt',
] as const;
const APPLY_REPLY_KEYS = [
  'status', 'sessionId', 'requestId', 'proposalId', 'consentId', 'targetShipId',
  'targetConsoleId', 'targetRevision',
] as const;
const APPLY_RECEIPT_KEYS = [
  'type', 'sessionId', 'requestId', 'proposalId', 'consentId', 'actorUid',
  'requestFingerprint', 'result', 'createdAt',
] as const;
const DISMANTLING_INBOX_KEYS = [
  'type', 'sessionId', 'targetShipId', 'proposalId', 'proposerUid', 'craftId', 'targetConsoleId',
  'targetRevision', 'status', 'consentId', 'updatedAt',
] as const;

/** Each craft stores exactly one printed reward field and its matching after-balance. */
function rewardKeys(craftId: string): Readonly<{ gain: 'materialGain' | 'scrapGain'; after: 'materialsAfter' | 'scrapAfter' }> {
  return isMacawDismantling({ craftId })
    ? { gain: 'scrapGain', after: 'scrapAfter' }
    : { gain: 'materialGain', after: 'materialsAfter' };
}

function rewardGainIsPrinted(value: Data, craftId: string): boolean {
  const reward = dismantlingRewardField(craftId);
  return value[reward.key] === reward.value;
}

function rewardGain(craftId: string): Readonly<Partial<Record<'materialGain' | 'scrapGain', number>>> {
  const reward = dismantlingRewardField(craftId);
  return { [reward.key]: reward.value };
}

function isRecord(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Data, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function invalid(message: string): never {
  throw new HttpsError('invalid-argument', message);
}

function denied(message: string): never {
  throw new HttpsError('permission-denied', message);
}

function precondition(message: string): never {
  throw new HttpsError('failed-precondition', message);
}

const UNAUTHENTICATED_MESSAGE = 'Sign in before requesting permissioned dismantling.';

function requireRequest(value: unknown, keys: readonly string[]): Data {
  if (!isRecord(value) || !exactKeys(value, keys)) {
    return invalid('The permissioned dismantling request is malformed.');
  }
  return value;
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value) || value.trim() !== value) {
    return invalid(label + ' is invalid.');
  }
  return value;
}

function requireRevision(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    return invalid(label + ' must be a safe, non-negative revision.');
  }
  return value as number;
}

function requireProposalCommand(value: unknown): ProposalCommand {
  const requiredKeys = [
    'sessionId', 'proposalId', 'craftId', 'targetShipId', 'targetConsoleId',
    'expectedControlRevision',
  ];
  if (!isRecord(value) || (!exactKeys(value, [...requiredKeys, 'expectedTargetRevision']) &&
      !exactKeys(value, requiredKeys))) {
    return invalid('The permissioned dismantling request is malformed.');
  }
  const data = value;
  const sessionId = requireId(data.sessionId, 'sessionId');
  const proposalId = requireId(data.proposalId, 'proposalId');
  const craftId = requireId(data.craftId, 'craftId');
  const targetShipId = requireId(data.targetShipId, 'targetShipId');
  const targetConsoleId = requireId(data.targetConsoleId, 'targetConsoleId');
  if (!isPermissionedDismantlingCraftId(craftId)) {
    return invalid('That craft has no printed permissioned-dismantling action.');
  }
  if (!isResourceShipId(targetShipId) || !Object.hasOwn(SHIP_DAMAGE_DECKS, targetShipId)) {
    return invalid('The target ship is invalid for permissioned dismantling.');
  }
  return {
    sessionId,
    proposalId,
    craftId,
    targetShipId,
    targetConsoleId,
    ...(Object.hasOwn(data, 'expectedTargetRevision') ? {
      expectedTargetRevision: requireRevision(data.expectedTargetRevision, 'expectedTargetRevision'),
    } : {}),
    expectedControlRevision: requireRevision(data.expectedControlRevision, 'expectedControlRevision'),
  };
}

function requireConsentCommand(value: unknown): ConsentCommand {
  const data = requireRequest(value, [
    'sessionId', 'proposalId', 'consentId', 'expectedTargetRevision',
  ]);
  return {
    sessionId: requireId(data.sessionId, 'sessionId'),
    proposalId: requireId(data.proposalId, 'proposalId'),
    consentId: requireId(data.consentId, 'consentId'),
    expectedTargetRevision: requireRevision(data.expectedTargetRevision, 'expectedTargetRevision'),
  };
}

function requireRevokeCommand(value: unknown): RevokeCommand {
  const data = requireRequest(value, ['sessionId', 'proposalId', 'consentId']);
  return {
    sessionId: requireId(data.sessionId, 'sessionId'),
    proposalId: requireId(data.proposalId, 'proposalId'),
    consentId: requireId(data.consentId, 'consentId'),
  };
}

function requireDeclineCommand(value: unknown): DeclineCommand {
  const data = requireRequest(value, ['sessionId', 'proposalId']);
  return {
    sessionId: requireId(data.sessionId, 'sessionId'),
    proposalId: requireId(data.proposalId, 'proposalId'),
  };
}

function requireApplyCommand(value: unknown): ApplyCommand {
  const data = requireRequest(value, [
    'sessionId', 'requestId', 'proposalId', 'consentId', 'expectedTargetRevision',
  ]);
  return {
    sessionId: requireId(data.sessionId, 'sessionId'),
    requestId: requireId(data.requestId, 'requestId'),
    proposalId: requireId(data.proposalId, 'proposalId'),
    consentId: requireId(data.consentId, 'consentId'),
    expectedTargetRevision: requireRevision(data.expectedTargetRevision, 'expectedTargetRevision'),
  };
}

/** A connected crew member aboard a ship: the caller, the proposer or the target crew. */
function activeShipPlayer(player: DocumentSnapshot, now: Date): boolean {
  return playerRecordMeets(['active-player', 'player-role', 'not-escaping'], player, now);
}

function currentTargetShipId(
  player: DocumentSnapshot,
  activeRoleIds: readonly string[],
): string | undefined {
  if (player.get('replacementStatus') != null) return undefined;
  const replacementRoleId = player.get('replacementRoleId');
  if (replacementRoleId !== undefined && replacementRoleId !== null) {
    if (typeof replacementRoleId !== 'string' || replacementRoleId.length === 0) {
      return undefined;
    }
    return replacementRoleFor(replacementRoleId)?.vesselId;
  }
  const assignedRoleId = player.get('assignedRoleId');
  if (typeof assignedRoleId !== 'string' || !activeRoleIds.includes(assignedRoleId)) return undefined;
  return shipForRole(assignedRoleId);
}

function currentActiveRoleIds(session: DocumentSnapshot): readonly string[] | null {
  const value = session.get('activeRoleIds');
  if (!Array.isArray(value) || value.some((roleId) =>
    typeof roleId !== 'string' || !ROLE_IDS.includes(roleId as typeof ROLE_IDS[number])) ||
      new Set(value).size !== value.length) return null;
  return value as string[];
}

function currentTargetPlayer(
  player: DocumentSnapshot,
  targetShipId: string,
  activeRoleIds: readonly string[],
  now: Date,
): boolean {
  if (!activeShipPlayer(player, now)) return false;
  return currentTargetShipId(player, activeRoleIds) === targetShipId;
}

/**
 * The session exists and the caller has a player record in it. A caller with no
 * record is refused, with the action's own actor refusal, before the phase or any
 * proposal is read, so it learns nothing about either (#660). Revoke and apply
 * use it: a granter or proposer who has since left keeps the refusals they had.
 */
function requireSessionMember(session: DocumentSnapshot, actor: DocumentSnapshot, nonMemberDenial: string): void {
  if (!session.exists) throw new HttpsError('not-found', 'No such session.');
  if (!actor.exists) denied(nonMemberDenial);
}

/**
 * As `requireSessionMember`, for propose, consent and decline, which only an
 * active player may take: a kicked, disconnected or stale former member is not
 * a member either, so it hears the same refusal before the phase (#660).
 */
function requireActiveSessionMember(session: DocumentSnapshot, actor: DocumentSnapshot, nonMemberDenial: string): void {
  if (!session.exists) throw new HttpsError('not-found', 'No such session.');
  if (!actor.exists || !isActiveSessionMember(actor)) denied(nonMemberDenial);
}

function requireActiveSession(session: DocumentSnapshot): void {
  if (!session.exists) throw new HttpsError('not-found', 'No such session.');
  if (session.get('phase') !== 'active') {
    precondition('Permissioned dismantling is available only during active gameplay.');
  }
}

function requireActiveRoleList(session: DocumentSnapshot): readonly string[] {
  const roleIds = currentActiveRoleIds(session);
  if (!roleIds) precondition('The authoritative active role list is unavailable.');
  return roleIds;
}

function requireActiveVesselIds(session: DocumentSnapshot, targetShipId: string): readonly string[] {
  const value = session.get('activeVesselIds');
  if (!Array.isArray(value) || value.length === 0 ||
      value.some((shipId) => typeof shipId !== 'string' || !isResourceShipId(shipId)) ||
      new Set(value).size !== value.length || !value.includes(targetShipId)) {
    precondition('The target ship is not in the authoritative active vessel set.');
  }
  return value as string[];
}

function currentCraftControlRevision(input: Readonly<{
  session: DocumentSnapshot;
  actor: DocumentSnapshot;
  actorUid: string;
  craftId: string;
  targetShipId: string;
  activeRoleIds: readonly string[];
  now: Date;
}>): number {
  const { session, actor, actorUid, craftId, targetShipId, activeRoleIds, now } = input;
  if (!activeShipPlayer(actor, now)) denied('A connected active player is required to operate this engineering craft.');
  const craft = ROLE_OWNED_CRAFT_CATALOG.find((entry) =>
    entry.id === craftId && entry.kind === 'shuttle');
  if (!craft || !isPermissionedDismantlingCraftId(craftId) ||
      !activeRoleIds.includes(craft.ownerRoleId)) {
    denied('This engineering craft is not enabled for the current session.');
  }
  const controls = parseShuttleControl(session.get('shuttleControl'));
  const control = controls?.[craftId];
  if (!control || control.shuttleId !== craftId || control.ownerRoleId !== craft.ownerRoleId) {
    precondition('The authoritative engineering-craft control state is unavailable.');
  }
  if (control.holderUid !== actorUid) {
    denied('Only the current holder of this engineering craft may propose or apply dismantling.');
  }
  if (!shuttleHostIsAllowed(craftId, targetShipId)) {
    precondition('This engineering craft cannot operate at the requested target ship.');
  }
  const activeVesselIds = requireActiveVesselIds(session, targetShipId);
  const rawDockings = session.get('shuttleDockings');
  if (!Array.isArray(rawDockings) ||
      !shuttleDockingsAreKnownAndUnique(rawDockings as { shuttleId: string; shipId: string }[])) {
    precondition('The authoritative shuttle docking list is unavailable.');
  }
  const dockings = rawDockings as Data[];
  const craftDockings = dockings.filter((docking) => docking.shuttleId === craftId);
  const docking = craftDockings[0];
  if (craftDockings.length !== 1 || docking?.shipId !== targetShipId ||
      !activeVesselIds.includes(targetShipId) ||
      typeof docking.dockedAt !== 'string' || docking.dockedAt.trim().length === 0 ||
      docking.inTransit === true || docking.transit === true ||
      docking.status === 'in-transit' || docking.state === 'in-transit' ||
      docking.dockingState === 'in-transit') {
    precondition('The engineering craft must remain docked at the exact target ship.');
  }
  return control.revision;
}

function targetFingerprint(damage: ShipDamageState, resources: ShipResourceInventory, cycle: unknown): string {
  const canonical = {
    // D5-2: consent is given for the cycle it was asked in.
    cycle: Number.isSafeInteger(cycle) ? cycle : null,
    damagedSystemIds: [...damage.damagedSystemIds],
    destroyed: damage.destroyed,
    resources: {
      ore: resources.ore,
      fuel: resources.fuel,
      food: resources.food,
      water: resources.water,
      materials: resources.materials,
      securityTeams: resources.securityTeams,
      ...(resources.scrap === undefined ? {} : { scrap: resources.scrap }),
    },
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

function isSessionVersion(value: unknown): boolean {
  return typeof value === 'string' || value instanceof Timestamp || value instanceof Date;
}

function sameSessionVersion(left: unknown, right: unknown): boolean {
  if (typeof left === 'string' && typeof right === 'string') return left === right;
  if (left instanceof Timestamp && right instanceof Timestamp) return left.isEqual(right);
  return left instanceof Date && right instanceof Date && left.getTime() === right.getTime();
}

function parseStoredTargetState(
  value: unknown,
  sessionId: string,
  targetShipId: string,
): StoredTargetState {
  const sessionScoped = isRecord(value) &&
    exactKeys(value, [...TARGET_STATE_BASE_KEYS, 'observedSessionUpdatedAt']) &&
    isSessionVersion(value.observedSessionUpdatedAt);
  const vesselScoped = isRecord(value) &&
    exactKeys(value, [...TARGET_STATE_BASE_KEYS, 'observedVesselActionRevision']) &&
    isVesselActionRevision(value.observedVesselActionRevision);
  if (!isRecord(value) || (!sessionScoped && !vesselScoped) ||
      value.type !== 'permissioned-dismantling-target-state' ||
      value.sessionId !== sessionId || value.targetShipId !== targetShipId ||
      !Number.isSafeInteger(value.revision) || (value.revision as number) < 0 ||
      !isHash(value.fingerprint)) {
    precondition('The private permissioned-dismantling target revision is malformed.');
  }
  return value as unknown as StoredTargetState;
}

function isVesselActionRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** The target ship's own action revision, or the session version for a legacy session. */
function observedTargetVersion(session: DocumentSnapshot, targetShipId: string): ObservedTargetVersion {
  const revisions = session.get('vesselActionRevisions');
  if (isRecord(revisions) && isVesselActionRevision(revisions[targetShipId])) {
    return { kind: 'vessel', revision: revisions[targetShipId] };
  }
  const updatedAt = session.get('updatedAt');
  if (!isSessionVersion(updatedAt)) {
    precondition('The active session revision is unavailable or malformed.');
  }
  return { kind: 'session', updatedAt };
}

function storedObservedVersion(stored: StoredTargetState): ObservedTargetVersion {
  return 'observedVesselActionRevision' in stored
    ? { kind: 'vessel', revision: stored.observedVesselActionRevision }
    : { kind: 'session', updatedAt: stored.observedSessionUpdatedAt };
}

function sameObservedVersion(left: ObservedTargetVersion, right: ObservedTargetVersion): boolean {
  if (left.kind === 'vessel' && right.kind === 'vessel') return left.revision === right.revision;
  return left.kind === 'session' && right.kind === 'session' && sameSessionVersion(left.updatedAt, right.updatedAt);
}

function observedVersionFields(observed: ObservedTargetVersion) {
  return observed.kind === 'vessel'
    ? { observedVesselActionRevision: observed.revision }
    : { observedSessionUpdatedAt: observed.updatedAt };
}

function readCurrentTargetState(
  session: DocumentSnapshot,
  stateSnapshot: DocumentSnapshot,
  sessionId: string,
  targetShipId: string,
): CurrentTargetState {
  const damage = serviceRechargeDamageState(session.get('shipDamage'), targetShipId);
  const resources = serviceRechargeResourceState(session.get('shipResources'), targetShipId);
  if (!damage || !resources) {
    precondition('The target damage or resource state is unavailable or malformed.');
  }
  const observed = observedTargetVersion(session, targetShipId);
  const fingerprint = targetFingerprint(damage, resources, session.get('currentTurn'));
  if (!stateSnapshot.exists) {
    return {
      damage, resources, fingerprint, revision: 0, observed,
      stateExists: false, stateNeedsRefresh: true,
    };
  }
  const stored = parseStoredTargetState(stateSnapshot.data(), sessionId, targetShipId);
  const changed = stored.fingerprint !== fingerprint ||
    !sameObservedVersion(storedObservedVersion(stored), observed);
  if (changed && stored.revision === Number.MAX_SAFE_INTEGER) {
    precondition('The target ship revision cannot advance safely.');
  }
  return {
    damage,
    resources,
    fingerprint,
    observed,
    revision: changed ? stored.revision + 1 : stored.revision,
    stateExists: true,
    stateNeedsRefresh: changed,
  };
}

function syncTargetState(
  tx: Transaction,
  stateRef: DocumentReference,
  current: CurrentTargetState,
  sessionId: string,
  targetShipId: string,
  serverTimestamp: () => unknown,
): void {
  if (!current.stateNeedsRefresh) return;
  const value: StoredTargetState = {
    type: 'permissioned-dismantling-target-state',
    sessionId,
    targetShipId,
    revision: current.revision,
    fingerprint: current.fingerprint,
    ...observedVersionFields(current.observed),
    updatedAt: serverTimestamp(),
  };
  if (current.stateExists) tx.set(stateRef, value);
  else tx.create(stateRef, value);
}

function proposalRecord(value: Data): StoredProposal {
  const status = value.status;
  const statusKeys = status === 'pending' ? [] :
    status === 'applied' ? PROPOSAL_APPLIED_KEYS :
    status === 'declined' ? PROPOSAL_DECLINED_KEYS : null;
  if (!statusKeys || typeof value.craftId !== 'string' ||
      !exactKeys(value, [...PROPOSAL_BASE_KEYS, rewardKeys(value.craftId).gain, ...statusKeys]) ||
      value.type !== 'permissioned-dismantling-proposal' ||
      typeof value.sessionId !== 'string' || !ID_PATTERN.test(value.sessionId) ||
      typeof value.proposalId !== 'string' || !ID_PATTERN.test(value.proposalId) ||
      typeof value.proposerUid !== 'string' || value.proposerUid.length === 0 ||
      !isPermissionedDismantlingCraftId(value.craftId) ||
      typeof value.targetShipId !== 'string' || !isResourceShipId(value.targetShipId) ||
      typeof value.targetConsoleId !== 'string' || !ID_PATTERN.test(value.targetConsoleId) ||
      !Number.isSafeInteger(value.targetRevision) || (value.targetRevision as number) < 0 ||
      !rewardGainIsPrinted(value, value.craftId) ||
      !Number.isSafeInteger(value.controlRevision) || (value.controlRevision as number) < 0 ||
      !isHash(value.targetFingerprint) ||
      status !== 'pending' && status !== 'declined' && status !== 'applied' ||
      status === 'declined' && (typeof value.declinedByUid !== 'string' ||
        value.declinedByUid.length === 0) ||
      status === 'applied' && (typeof value.appliedByUid !== 'string' ||
        value.appliedByUid.length === 0 || typeof value.consumedConsentId !== 'string' ||
        !ID_PATTERN.test(value.consumedConsentId))) {
    precondition('The stored permissioned-dismantling proposal is malformed.');
  }
  return value as unknown as StoredProposal;
}

function consentRecord(value: Data): StoredConsent {
  const status = value.status;
  const extraKeys = status === 'granted' ? [] :
    status === 'revoked' ? ['revokedAt'] :
    status === 'consumed' ? ['consumedAt', 'consumedByUid'] : null;
  if (!extraKeys || typeof value.craftId !== 'string' ||
      !exactKeys(value, [...CONSENT_BASE_KEYS, rewardKeys(value.craftId).gain, ...extraKeys]) ||
      value.type !== 'permissioned-dismantling-consent' ||
      typeof value.sessionId !== 'string' || !ID_PATTERN.test(value.sessionId) ||
      typeof value.proposalId !== 'string' || !ID_PATTERN.test(value.proposalId) ||
      typeof value.consentId !== 'string' || !ID_PATTERN.test(value.consentId) ||
      typeof value.actorUid !== 'string' || value.actorUid.length === 0 ||
      !isPermissionedDismantlingCraftId(value.craftId) ||
      typeof value.targetShipId !== 'string' || !isResourceShipId(value.targetShipId) ||
      typeof value.targetConsoleId !== 'string' || !ID_PATTERN.test(value.targetConsoleId) ||
      !Number.isSafeInteger(value.targetRevision) || (value.targetRevision as number) < 0 ||
      !rewardGainIsPrinted(value, value.craftId) ||
      !Number.isSafeInteger(value.controlRevision) || (value.controlRevision as number) < 0 ||
      status !== 'granted' && status !== 'revoked' && status !== 'consumed' ||
      status === 'consumed' && (typeof value.consumedByUid !== 'string' ||
        value.consumedByUid.length === 0)) {
    precondition('The stored permissioned-dismantling consent is malformed.');
  }
  return value as unknown as StoredConsent;
}

function proposalCore(proposal: StoredProposal): PermissionedDismantlingProposal {
  return {
    craftId: proposal.craftId,
    targetShipId: proposal.targetShipId,
    targetConsoleId: proposal.targetConsoleId,
    targetRevision: proposal.targetRevision,
    ...rewardGain(proposal.craftId),
  };
}

function consentMatchesProposal(consent: StoredConsent, proposal: StoredProposal): boolean {
  return consent.sessionId === proposal.sessionId &&
    consent.proposalId === proposal.proposalId &&
    consent.craftId === proposal.craftId &&
    consent.targetShipId === proposal.targetShipId &&
    consent.targetConsoleId === proposal.targetConsoleId &&
    consent.targetRevision === proposal.targetRevision &&
    consent.materialGain === proposal.materialGain &&
    consent.scrapGain === proposal.scrapGain &&
    consent.controlRevision === proposal.controlRevision;
}

function targetConsoleIsEligible(
  craftId: string,
  targetShipId: string,
  targetConsoleId: string,
  damage: ShipDamageState,
  materials: number,
  session: DocumentSnapshot,
): void {
  const deck = SHIP_DAMAGE_DECKS[targetShipId];
  if (!deck || damage.destroyed) {
    precondition('A destroyed or unavailable target ship cannot be dismantled.');
  }
  if (!deck.some(({ systemId }) => systemId === targetConsoleId) ||
      damage.damagedSystemIds.includes(targetConsoleId)) {
    precondition('Choose one eligible, undamaged console on the target ship.');
  }
  if (isMacawDismantling({ craftId })) {
    const scrap = currentCapybaraScrap(session);
    if (scrap > Number.MAX_SAFE_INTEGER - MACAW_DISMANTLING_SCRAP_GAIN) {
      precondition('The Capybara Scrap ledger cannot safely receive the printed Scrap gain.');
    }
  } else if (materials > Number.MAX_SAFE_INTEGER - dismantlingRewardField(craftId).value) {
    precondition('The target ship cannot safely receive the printed materials gain.');
  }
}

/** Main's Macaw Scrap ledger (P575): the Capybara inventory, missing Scrap reading as zero. */
function currentCapybaraScrap(session: DocumentSnapshot): number {
  const activeVesselIds = session.get('activeVesselIds');
  const resources = serviceRechargeResourceState(session.get('shipResources'), MACAW_SCRAP_LEDGER_SHIP_ID);
  if (session.get('capybaraEnabled') === false || !Array.isArray(activeVesselIds) ||
      !activeVesselIds.includes(MACAW_SCRAP_LEDGER_SHIP_ID) || !resources) {
    precondition('The authoritative Capybara Scrap ledger is unavailable.');
  }
  return resources.scrap ?? 0;
}

/** Macaw dismantles during the same live Coordination window its repairs use. */
function requireMacawCoordinationCycle(session: DocumentSnapshot, timestamp: Date): number {
  const cycle = session.get('currentTurn');
  const phase = turnPhaseState(session.get('turnPhase'));
  // #679: a hold with time left keeps the window open; a passed deadline or an unreadable clock closes it.
  if (!Number.isSafeInteger(cycle) || (cycle as number) < 1 || !phase || phase.turn !== cycle ||
      phase.airspace.state !== 'lifted' || phaseWindowDeadlinePassed(phase, 'open', timestamp.getTime())) {
    precondition('Macaw dismantling is available only during a live Coordination window.');
  }
  return cycle as number;
}

/**
 * The guards repairConsolesFromMacaw applies to the same craft: the holder is
 * on the Capybara Captain console and the holder's current fleet group holds
 * both the target ship and the Capybara whose Scrap ledger receives the gain.
 * The pursuit emergency pause is checked by each caller after its exact replay
 * (#679 round 12), as for every craft.
 */
async function requireMacawFleetAuthority(input: Readonly<{
  tx: Transaction;
  db: PermissionedDismantlingCallableDatabase;
  sessionId: string;
  holder: DocumentSnapshot;
  holderUid: string;
  targetShipId: string;
}>): Promise<void> {
  const { tx, db, sessionId, holder, holderUid, targetShipId } = input;
  if (holder.get('activeConsoleRoleId') !== 'capybara-captain' || holder.get('replacementStatus') != null) {
    denied('Only a connected Macaw holder on the Capybara Captain console may dismantle.');
  }
  const groupId = holder.get('fleetGroupId');
  if (typeof groupId !== 'string' || groupId.length === 0 || groupId.includes('/')) {
    denied('The Macaw holder has no fleet-group authority.');
  }
  const groupSnapshot = await tx.get(doc(db, 'sessions/' + sessionId + '/fleetGroups/' + groupId));
  const group = groupSnapshot.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
  if (!group || group.id !== groupId || !group.memberUids.includes(holderUid) ||
      !group.vesselIds.includes(targetShipId) || !group.vesselIds.includes(MACAW_SCRAP_LEDGER_SHIP_ID)) {
    denied('The target ship and the Capybara must both be in the Macaw holder’s current fleet group.');
  }
}

function exactProposalRequestMatches(
  proposal: StoredProposal,
  command: ProposalCommand,
  actorUid: string,
): boolean {
  return proposal.sessionId === command.sessionId &&
    proposal.proposalId === command.proposalId &&
    proposal.proposerUid === actorUid &&
    proposal.craftId === command.craftId &&
    proposal.targetShipId === command.targetShipId &&
    proposal.targetConsoleId === command.targetConsoleId &&
    (command.expectedTargetRevision === undefined ||
      proposal.targetRevision === command.expectedTargetRevision) &&
    proposal.controlRevision === command.expectedControlRevision &&
    rewardGainIsPrinted(proposal as unknown as Data, proposal.craftId);
}

function applicationRequestFingerprint(
  actorUid: string,
  command: ApplyCommand,
  proposal: StoredProposal,
): string {
  return createHash('sha256').update(JSON.stringify({
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid,
    proposalId: command.proposalId,
    consentId: command.consentId,
    expectedTargetRevision: command.expectedTargetRevision,
    craftId: proposal.craftId,
    targetShipId: proposal.targetShipId,
    targetConsoleId: proposal.targetConsoleId,
    controlRevision: proposal.controlRevision,
    ...rewardGain(proposal.craftId),
  })).digest('hex');
}

function applyReply(value: unknown): PermissionedDismantlingApplyReply {
  const craftId = isRecord(value) && Object.hasOwn(value, 'scrapGain') ? 'macaw' : 'philia';
  const keys = rewardKeys(craftId);
  if (!isRecord(value) || !exactKeys(value, [...APPLY_REPLY_KEYS, keys.gain, keys.after]) ||
      (value.status !== 'applied' && value.status !== 'replayed') ||
      typeof value.sessionId !== 'string' || !ID_PATTERN.test(value.sessionId) ||
      typeof value.requestId !== 'string' || !ID_PATTERN.test(value.requestId) ||
      typeof value.proposalId !== 'string' || !ID_PATTERN.test(value.proposalId) ||
      typeof value.consentId !== 'string' || !ID_PATTERN.test(value.consentId) ||
      typeof value.targetShipId !== 'string' || !isResourceShipId(value.targetShipId) ||
      typeof value.targetConsoleId !== 'string' || !ID_PATTERN.test(value.targetConsoleId) ||
      !Number.isSafeInteger(value.targetRevision) || (value.targetRevision as number) < 1 ||
      !rewardGainIsPrinted(value, craftId) ||
      !Number.isSafeInteger(value[keys.after]) || (value[keys.after] as number) < 0) {
    precondition('The stored permissioned-dismantling result is malformed.');
  }
  return value as unknown as PermissionedDismantlingApplyReply;
}

function parseApplyReceipt(value: unknown): StoredApplyReceipt {
  if (!isRecord(value) || !exactKeys(value, APPLY_RECEIPT_KEYS) ||
      value.type !== 'permissioned-dismantling-receipt' ||
      typeof value.sessionId !== 'string' || !ID_PATTERN.test(value.sessionId) ||
      typeof value.requestId !== 'string' || !ID_PATTERN.test(value.requestId) ||
      typeof value.proposalId !== 'string' || !ID_PATTERN.test(value.proposalId) ||
      typeof value.consentId !== 'string' || !ID_PATTERN.test(value.consentId) ||
      typeof value.actorUid !== 'string' || value.actorUid.length === 0 ||
      !isHash(value.requestFingerprint)) {
    precondition('The permissioned-dismantling replay receipt is malformed.');
  }
  return {
    ...(value as unknown as Omit<StoredApplyReceipt, 'result'>),
    result: applyReply(value.result),
  };
}

function parseDismantlingInbox(
  value: unknown,
  sessionId: string,
  targetShipId: string,
): StoredPermissionedDismantlingInbox {
  const keys = isRecord(value) && typeof value.craftId === 'string' ? rewardKeys(value.craftId) : undefined;
  if (!isRecord(value) || !keys || !exactKeys(value, [...DISMANTLING_INBOX_KEYS, keys.gain, keys.after]) ||
      value.type !== 'permissioned-dismantling-inbox' || value.sessionId !== sessionId ||
      value.targetShipId !== targetShipId || typeof value.proposalId !== 'string' ||
      !ID_PATTERN.test(value.proposalId) ||
      typeof value.proposerUid !== 'string' || value.proposerUid.length === 0 ||
      value.proposerUid.length > 128 || typeof value.craftId !== 'string' ||
      !isPermissionedDismantlingCraftId(value.craftId) ||
      typeof value.targetConsoleId !== 'string' || !ID_PATTERN.test(value.targetConsoleId) ||
      !Number.isSafeInteger(value.targetRevision) || (value.targetRevision as number) < 0 ||
      !rewardGainIsPrinted(value, value.craftId) ||
      !['pending', 'consented', 'declined', 'revoked', 'applied'].includes(String(value.status)) ||
      (value.consentId !== null &&
        (typeof value.consentId !== 'string' || !ID_PATTERN.test(value.consentId))) ||
      (value[keys.after] !== null &&
        (!Number.isSafeInteger(value[keys.after]) || (value[keys.after] as number) < 0))) {
    precondition('The permissioned-dismantling target inbox is malformed.');
  }
  return value as unknown as StoredPermissionedDismantlingInbox;
}

function dismantlingInboxValue(input: Readonly<{
  sessionId: string;
  targetShipId: string;
  proposalId: string;
  proposerUid: string;
  craftId: string;
  targetConsoleId: string;
  targetRevision: number;
  status: PermissionedDismantlingInboxStatus;
  consentId?: string | null;
  rewardAfter?: number | null;
  updatedAt: unknown;
}>): StoredPermissionedDismantlingInbox {
  return {
    type: 'permissioned-dismantling-inbox',
    sessionId: input.sessionId,
    targetShipId: input.targetShipId,
    proposalId: input.proposalId,
    proposerUid: input.proposerUid,
    craftId: input.craftId,
    targetConsoleId: input.targetConsoleId,
    targetRevision: input.targetRevision,
    ...rewardGain(input.craftId),
    status: input.status,
    consentId: input.consentId ?? null,
    [rewardKeys(input.craftId).after]: input.rewardAfter ?? null,
    updatedAt: input.updatedAt,
  };
}

function proposalPath(sessionId: string, proposalId: string): string {
  return 'sessions/' + sessionId + '/permissionedDismantlingProposals/' + proposalId;
}

function consentPath(sessionId: string, consentId: string): string {
  return 'sessions/' + sessionId + '/permissionedDismantlingConsents/' + consentId;
}

function targetStatePath(sessionId: string, targetShipId: string): string {
  return 'sessions/' + sessionId + '/permissionedDismantlingTargetStates/' + targetShipId;
}

function receiptPath(sessionId: string, requestId: string): string {
  return 'sessions/' + sessionId + '/permissionedDismantlingReceipts/' + requestId;
}

function dismantlingInboxPath(sessionId: string, targetShipId: string): string {
  return 'sessions/' + sessionId + '/permissionedDismantlingInboxes/' + targetShipId;
}

function doc(db: PermissionedDismantlingCallableDatabase, path: string): DocumentReference {
  return db.doc(path) as DocumentReference;
}

/**
 * Only these Admin transactions mutate the private proposal, consent, revision,
 * and receipt collections. The integration must leave client writes to those
 * records denied in Firestore rules.
 */
export function createPermissionedDismantlingCallables(
  dependencies: PermissionedDismantlingCallableDependencies,
) {
  const { db, serverTimestamp, now } = dependencies;

  const proposePermissionedDismantling = async (
    request: PermissionedDismantlingCallableRequest,
  ): Promise<PermissionedDismantlingProposalReply | PermissionedDismantlingStaleProposalReply> => {
    const actorUid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const command = requireProposalCommand(request.data);
    const sessionRef = doc(db, 'sessions/' + command.sessionId);
    const actorRef = doc(db, 'sessions/' + command.sessionId + '/players/' + actorUid);
    const proposalRef = doc(db, proposalPath(command.sessionId, command.proposalId));
    const targetStateRef = doc(db, targetStatePath(command.sessionId, command.targetShipId));
    const inboxRef = doc(db, dismantlingInboxPath(command.sessionId, command.targetShipId));
    return db.runTransaction(async (rawTx) => {
      const tx = rawTx as Transaction;
      const [session, actor, proposalSnapshot, targetStateSnapshot, inboxSnapshot] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(proposalRef), tx.get(targetStateRef), tx.get(inboxRef),
      ]);
      requireActiveSessionMember(session, actor, 'A connected active player is required to operate this engineering craft.');
      requireActiveSession(session);
      const timestamp = now();
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        precondition('The server clock is unavailable.');
      }
      const activeRoleIds = requireActiveRoleList(session);
      const controlRevision = currentCraftControlRevision({
        session, actor, actorUid, craftId: command.craftId,
        targetShipId: command.targetShipId, activeRoleIds, now: timestamp,
      });
      if (isMacawDismantling(command)) {
        await requireMacawFleetAuthority({ tx, db, sessionId: command.sessionId,
          holder: actor, holderUid: actorUid, targetShipId: command.targetShipId });
      }
      const target = readCurrentTargetState(
        session, targetStateSnapshot, command.sessionId, command.targetShipId,
      );
      if (controlRevision !== command.expectedControlRevision ||
          (command.expectedTargetRevision !== undefined &&
            target.revision !== command.expectedTargetRevision)) {
        return {
          status: 'stale',
          sessionId: command.sessionId,
          proposalId: command.proposalId,
          expectedTargetRevision: command.expectedTargetRevision ?? target.revision,
          currentTargetRevision: target.revision,
          expectedControlRevision: command.expectedControlRevision,
          currentControlRevision: controlRevision,
        };
      }
      targetConsoleIsEligible(
        command.craftId,
        command.targetShipId,
        command.targetConsoleId,
        target.damage,
        target.resources.materials,
        session,
      );
      if (proposalSnapshot.exists) {
        const existing = proposalRecord(proposalSnapshot.data() ?? {});
        if (!exactProposalRequestMatches(existing, command, actorUid) ||
            existing.targetFingerprint !== target.fingerprint || existing.status !== 'pending') {
          precondition('This proposal ID is already bound to a different or completed action.');
        }
        return {
          status: 'replayed',
          sessionId: existing.sessionId,
          proposalId: existing.proposalId,
          craftId: existing.craftId,
          targetShipId: existing.targetShipId,
          targetConsoleId: existing.targetConsoleId,
          targetRevision: existing.targetRevision,
          controlRevision: existing.controlRevision,
          ...rewardGain(existing.craftId),
        };
      }
      // #679 rounds 11-12: every craft's request pauses for a pursuit emergency, as every other crew
      // action does, after the exact replay, so a request committed before the pause still replays.
      requirePursuitEmergencyWindowAbsent(session);
      if (inboxSnapshot.exists) {
        const inbox = parseDismantlingInbox(
          inboxSnapshot.data(), command.sessionId, command.targetShipId,
        );
        if ((inbox.status === 'pending' || inbox.status === 'consented') &&
            inbox.targetRevision === target.revision) {
          precondition('The target ship already has an active dismantling consent request.');
        }
      }
      const stored: StoredProposal = {
        type: 'permissioned-dismantling-proposal',
        sessionId: command.sessionId,
        proposalId: command.proposalId,
        proposerUid: actorUid,
        craftId: command.craftId,
        targetShipId: command.targetShipId,
        targetConsoleId: command.targetConsoleId,
        targetRevision: target.revision,
        ...rewardGain(command.craftId),
        controlRevision,
        targetFingerprint: target.fingerprint,
        status: 'pending',
        createdAt: serverTimestamp(),
      };
      syncTargetState(
        tx, targetStateRef, target, command.sessionId, command.targetShipId, serverTimestamp,
      );
      tx.create(proposalRef, stored);
      tx.set(inboxRef, dismantlingInboxValue({
        sessionId: command.sessionId,
        targetShipId: command.targetShipId,
        proposalId: command.proposalId,
        proposerUid: actorUid,
        craftId: command.craftId,
        targetConsoleId: command.targetConsoleId,
        targetRevision: target.revision,
        status: 'pending',
        updatedAt: serverTimestamp(),
      }));
      return {
        status: 'proposed',
        sessionId: command.sessionId,
        proposalId: command.proposalId,
        craftId: command.craftId,
        targetShipId: command.targetShipId,
        targetConsoleId: command.targetConsoleId,
        targetRevision: target.revision,
        controlRevision,
        ...rewardGain(command.craftId),
      };
    });
  };

  const consentToPermissionedDismantling = async (
    request: PermissionedDismantlingCallableRequest,
  ): Promise<PermissionedDismantlingConsentReply> => {
    const actorUid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const command = requireConsentCommand(request.data);
    const sessionRef = doc(db, 'sessions/' + command.sessionId);
    const actorRef = doc(db, 'sessions/' + command.sessionId + '/players/' + actorUid);
    const proposalRef = doc(db, proposalPath(command.sessionId, command.proposalId));
    const consentRef = doc(db, consentPath(command.sessionId, command.consentId));
    return db.runTransaction(async (rawTx) => {
      const tx = rawTx as Transaction;
      const [session, actor, proposalSnapshot, consentSnapshot] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(proposalRef), tx.get(consentRef),
      ]);
      requireActiveSessionMember(session, actor, 'Only a different active player currently assigned to the target ship may consent.');
      requireActiveSession(session);
      const timestamp = now();
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        precondition('The server clock is unavailable.');
      }
      const proposal = proposalRecord(proposalSnapshot.data() ?? {});
      if (proposal.sessionId !== command.sessionId || proposal.proposalId !== command.proposalId) {
        precondition('The requested dismantling proposal is unavailable.');
      }
      const inboxRef = doc(db, dismantlingInboxPath(command.sessionId, proposal.targetShipId));
      const inboxSnapshot = await tx.get(inboxRef);
      const inbox = parseDismantlingInbox(
        inboxSnapshot.data(), command.sessionId, proposal.targetShipId,
      );
      if (inbox.proposalId !== command.proposalId) {
        precondition('The dismantling request has been replaced by a newer target-ship request.');
      }
      const activeRoleIds = requireActiveRoleList(session);
      if (actorUid === proposal.proposerUid ||
          !currentTargetPlayer(actor, proposal.targetShipId, activeRoleIds, timestamp)) {
        denied('Only a different active player currently assigned to the target ship may consent.');
      }
      if (command.expectedTargetRevision !== proposal.targetRevision) {
        precondition('The consent request does not match the proposal target revision.');
      }
      if (proposal.status !== 'pending') {
        precondition('Only a pending dismantling proposal can receive consent.');
      }
      const proposerRef = doc(db, 'sessions/' + command.sessionId + '/players/' + proposal.proposerUid);
      const targetStateRef = doc(db, targetStatePath(command.sessionId, proposal.targetShipId));
      const [proposer, targetStateSnapshot] = await Promise.all([
        tx.get(proposerRef), tx.get(targetStateRef),
      ]);
      const controlRevision = currentCraftControlRevision({
        session, actor: proposer, actorUid: proposal.proposerUid,
        craftId: proposal.craftId, targetShipId: proposal.targetShipId,
        activeRoleIds, now: timestamp,
      });
      if (controlRevision !== proposal.controlRevision) {
        precondition('The engineering-craft control changed after the proposal.');
      }
      if (isMacawDismantling(proposal)) {
        await requireMacawFleetAuthority({ tx, db, sessionId: command.sessionId,
          holder: proposer, holderUid: proposal.proposerUid, targetShipId: proposal.targetShipId });
      }
      if (!targetStateSnapshot.exists) precondition('The private target revision record is unavailable.');
      const target = readCurrentTargetState(
        session, targetStateSnapshot, command.sessionId, proposal.targetShipId,
      );
      if (target.revision !== proposal.targetRevision ||
          target.fingerprint !== proposal.targetFingerprint) {
        precondition('The target ship changed after the proposal. Refresh before consenting.');
      }
      targetConsoleIsEligible(
        proposal.craftId,
        proposal.targetShipId,
        proposal.targetConsoleId,
        target.damage,
        target.resources.materials,
        session,
      );
      if (consentSnapshot.exists) {
        const existing = consentRecord(consentSnapshot.data() ?? {});
        if (!consentMatchesProposal(existing, proposal) || existing.consentId !== command.consentId ||
            existing.actorUid !== actorUid) {
          precondition('This consent ID is already bound to a different actor or proposal.');
        }
        if ((existing.status === 'granted' &&
              (inbox.status !== 'consented' || inbox.consentId !== command.consentId)) ||
            (existing.status === 'revoked' &&
              (inbox.status !== 'revoked' || inbox.consentId !== command.consentId))) {
          precondition('The target-ship consent inbox does not match this decision.');
        }
        return {
          status: 'replayed',
          consentStatus: existing.status,
          sessionId: command.sessionId,
          proposalId: command.proposalId,
          consentId: command.consentId,
          targetRevision: proposal.targetRevision,
        };
      }
      // #679 rounds 11-12: every craft's consent pauses for a pursuit emergency, after the exact replay.
      requirePursuitEmergencyWindowAbsent(session);
      if (inbox.status !== 'pending') {
        precondition('A revoked dismantling request is closed; the craft holder must submit a new request.');
      }
      const consent: StoredConsent = {
        type: 'permissioned-dismantling-consent',
        sessionId: command.sessionId,
        proposalId: command.proposalId,
        consentId: command.consentId,
        actorUid,
        craftId: proposal.craftId,
        targetShipId: proposal.targetShipId,
        targetConsoleId: proposal.targetConsoleId,
        targetRevision: proposal.targetRevision,
        ...rewardGain(proposal.craftId),
        controlRevision: proposal.controlRevision,
        status: 'granted',
        createdAt: serverTimestamp(),
      };
      tx.create(consentRef, consent);
      tx.update(inboxRef, {
        status: 'consented',
        consentId: command.consentId,
        updatedAt: serverTimestamp(),
      });
      return {
        status: 'consented',
        consentStatus: 'granted',
        sessionId: command.sessionId,
        proposalId: command.proposalId,
        consentId: command.consentId,
        targetRevision: proposal.targetRevision,
      };
    });
  };

  const declinePermissionedDismantling = async (
    request: PermissionedDismantlingCallableRequest,
  ): Promise<PermissionedDismantlingDeclineReply> => {
    const actorUid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const command = requireDeclineCommand(request.data);
    const sessionRef = doc(db, 'sessions/' + command.sessionId);
    const actorRef = doc(db, 'sessions/' + command.sessionId + '/players/' + actorUid);
    const proposalRef = doc(db, proposalPath(command.sessionId, command.proposalId));
    return db.runTransaction(async (rawTx) => {
      const tx = rawTx as Transaction;
      const [session, actor, proposalSnapshot] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(proposalRef),
      ]);
      requireActiveSessionMember(session, actor, 'Only a different active player currently assigned to the target ship may decline.');
      requireActiveSession(session);
      const timestamp = now();
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        precondition('The server clock is unavailable.');
      }
      const proposal = proposalRecord(proposalSnapshot.data() ?? {});
      if (proposal.sessionId !== command.sessionId || proposal.proposalId !== command.proposalId) {
        precondition('The requested dismantling proposal is unavailable.');
      }
      const inboxRef = doc(db, dismantlingInboxPath(command.sessionId, proposal.targetShipId));
      const inboxSnapshot = await tx.get(inboxRef);
      const inbox = parseDismantlingInbox(
        inboxSnapshot.data(), command.sessionId, proposal.targetShipId,
      );
      if (inbox.proposalId !== command.proposalId) {
        precondition('The dismantling request has been replaced by a newer target-ship request.');
      }
      const activeRoleIds = requireActiveRoleList(session);
      if (actorUid === proposal.proposerUid ||
          !currentTargetPlayer(actor, proposal.targetShipId, activeRoleIds, timestamp)) {
        denied('Only a different active player currently assigned to the target ship may decline.');
      }
      if (proposal.status === 'declined') {
        if (proposal.declinedByUid !== actorUid || inbox.status !== 'declined') {
          precondition('This dismantling request has already been declined.');
        }
        return {
          status: 'replayed',
          sessionId: command.sessionId,
          proposalId: command.proposalId,
        };
      }
      if (proposal.status !== 'pending' || inbox.status !== 'pending') {
        precondition('Only a pending dismantling request can be declined.');
      }
      tx.update(proposalRef, {
        status: 'declined',
        declinedAt: serverTimestamp(),
        declinedByUid: actorUid,
      });
      tx.update(inboxRef, {
        status: 'declined',
        consentId: null,
        updatedAt: serverTimestamp(),
      });
      return {
        status: 'declined',
        sessionId: command.sessionId,
        proposalId: command.proposalId,
      };
    });
  };

  const revokePermissionedDismantlingConsent = async (
    request: PermissionedDismantlingCallableRequest,
  ): Promise<PermissionedDismantlingRevokeReply> => {
    const actorUid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const command = requireRevokeCommand(request.data);
    const sessionRef = doc(db, 'sessions/' + command.sessionId);
    const actorRef = doc(db, 'sessions/' + command.sessionId + '/players/' + actorUid);
    const proposalRef = doc(db, proposalPath(command.sessionId, command.proposalId));
    const consentRef = doc(db, consentPath(command.sessionId, command.consentId));
    return db.runTransaction(async (rawTx) => {
      const tx = rawTx as Transaction;
      const [session, actor, proposalSnapshot, consentSnapshot] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(proposalRef), tx.get(consentRef),
      ]);
      requireSessionMember(session, actor, 'Only the player who granted this consent may revoke it.');
      requireActiveSession(session);
      const proposal = proposalRecord(proposalSnapshot.data() ?? {});
      const consent = consentRecord(consentSnapshot.data() ?? {});
      if (proposal.sessionId !== command.sessionId || proposal.proposalId !== command.proposalId ||
          consent.sessionId !== command.sessionId || consent.proposalId !== command.proposalId ||
          consent.consentId !== command.consentId || !consentMatchesProposal(consent, proposal)) {
        precondition('The requested dismantling consent is unavailable.');
      }
      const inboxRef = doc(db, dismantlingInboxPath(command.sessionId, proposal.targetShipId));
      const inboxSnapshot = await tx.get(inboxRef);
      const inbox = parseDismantlingInbox(
        inboxSnapshot.data(), command.sessionId, proposal.targetShipId,
      );
      if (inbox.proposalId !== command.proposalId || inbox.consentId !== command.consentId) {
        precondition('The target-ship inbox no longer shows this consent request.');
      }
      if (consent.actorUid !== actorUid) denied('Only the player who granted this consent may revoke it.');
      if (consent.status === 'revoked') {
        if (inbox.status !== 'revoked') precondition('The target-ship inbox does not record this revocation.');
        return {
          status: 'replayed',
          sessionId: command.sessionId,
          proposalId: command.proposalId,
          consentId: command.consentId,
        };
      }
      if (inbox.status !== 'consented') {
        precondition('The target-ship inbox does not show an active consent to revoke.');
      }
      if (proposal.status !== 'pending' || consent.status !== 'granted') {
        precondition('Only a current, unused consent on a pending proposal may be revoked.');
      }
      tx.update(consentRef, { status: 'revoked', revokedAt: serverTimestamp() });
      tx.update(inboxRef, { status: 'revoked', updatedAt: serverTimestamp() });
      return {
        status: 'revoked',
        sessionId: command.sessionId,
        proposalId: command.proposalId,
        consentId: command.consentId,
      };
    });
  };

  const applyPermissionedDismantling = async (
    request: PermissionedDismantlingCallableRequest,
  ): Promise<PermissionedDismantlingApplyReply | PermissionedDismantlingStaleApplyReply> => {
    const actorUid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const command = requireApplyCommand(request.data);
    const sessionRef = doc(db, 'sessions/' + command.sessionId);
    const proposerRef = doc(db, 'sessions/' + command.sessionId + '/players/' + actorUid);
    const proposalRef = doc(db, proposalPath(command.sessionId, command.proposalId));
    const consentRef = doc(db, consentPath(command.sessionId, command.consentId));
    const receiptRef = doc(db, receiptPath(command.sessionId, command.requestId));
    return db.runTransaction(async (rawTx) => {
      const tx = rawTx as Transaction;
      const [session, proposer, proposalSnapshot, consentSnapshot, receiptSnapshot] = await Promise.all([
        tx.get(sessionRef), tx.get(proposerRef), tx.get(proposalRef),
        tx.get(consentRef), tx.get(receiptRef),
      ]);
      requireSessionMember(session, proposer, 'Only the original engineering-craft proposer may apply this dismantling.');
      requireActiveSession(session);
      const timestamp = now();
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        precondition('The server clock is unavailable.');
      }
      const proposal = proposalRecord(proposalSnapshot.data() ?? {});
      if (proposal.proposerUid !== actorUid || proposal.sessionId !== command.sessionId ||
          proposal.proposalId !== command.proposalId) {
        denied('Only the original engineering-craft proposer may apply this dismantling.');
      }
      const inboxRef = doc(db, dismantlingInboxPath(command.sessionId, proposal.targetShipId));
      const inboxSnapshot = await tx.get(inboxRef);
      const inbox = parseDismantlingInbox(
        inboxSnapshot.data(), command.sessionId, proposal.targetShipId,
      );
      if (inbox.proposalId !== command.proposalId || inbox.consentId !== command.consentId) {
        precondition('The target-ship inbox no longer shows this consent request.');
      }
      const activeRoleIds = requireActiveRoleList(session);
      const controlRevision = currentCraftControlRevision({
        session, actor: proposer, actorUid,
        craftId: proposal.craftId, targetShipId: proposal.targetShipId,
        activeRoleIds, now: timestamp,
      });
      if (controlRevision !== proposal.controlRevision) {
        precondition('The engineering-craft control changed after the proposal.');
      }
      const consent = consentRecord(consentSnapshot.data() ?? {});
      if (consent.sessionId !== command.sessionId || consent.proposalId !== command.proposalId ||
          consent.consentId !== command.consentId || !consentMatchesProposal(consent, proposal)) {
        precondition('The requested consent is not bound to this exact proposal.');
      }
      const fingerprint = applicationRequestFingerprint(actorUid, command, proposal);
      if (receiptSnapshot.exists) {
        const receipt = parseApplyReceipt(receiptSnapshot.data());
        if (receipt.sessionId !== command.sessionId || receipt.requestId !== command.requestId ||
            receipt.proposalId !== command.proposalId || receipt.consentId !== command.consentId ||
            receipt.actorUid !== actorUid || receipt.requestFingerprint !== fingerprint) {
          precondition('This dismantling request ID is already bound to another action.');
        }
        if (proposal.status !== 'applied' || proposal.consumedConsentId !== command.consentId ||
            consent.status !== 'consumed' || consent.consumedByUid !== actorUid ||
            inbox.status !== 'applied' ||
            inbox[rewardKeys(proposal.craftId).after] !== receipt.result[rewardKeys(proposal.craftId).after]) {
          precondition('This dismantling replay receipt is not bound to the consumed proposal and consent.');
        }
        return { ...receipt.result, status: 'replayed' };
      }
      if (isMacawDismantling(proposal)) {
        await requireMacawFleetAuthority({ tx, db, sessionId: command.sessionId,
          holder: proposer, holderUid: actorUid, targetShipId: proposal.targetShipId });
      }
      // #679 rounds 11-12: every craft's apply pauses for a pursuit emergency, after the exact replay.
      requirePursuitEmergencyWindowAbsent(session);
      if (proposal.status !== 'pending') {
        precondition('This dismantling proposal has already been consumed.');
      }
      if (consent.status !== 'granted') {
        precondition(consent.status === 'revoked'
          ? 'The target-ship player revoked this dismantling consent.'
          : 'This dismantling consent has already been consumed.');
      }
      if (inbox.status !== 'consented') {
        precondition('The target-ship inbox does not show an active consent.');
      }
      if (command.expectedTargetRevision !== proposal.targetRevision) {
        precondition('The apply request does not match the proposal target revision.');
      }
      if (consent.actorUid === actorUid) {
        denied('The proposer cannot supply their own target-ship consent.');
      }

      const targetPlayerRef = doc(db, 'sessions/' + command.sessionId + '/players/' + consent.actorUid);
      const targetStateRef = doc(db, targetStatePath(command.sessionId, proposal.targetShipId));
      const [targetPlayer, targetStateSnapshot] = await Promise.all([
        tx.get(targetPlayerRef), tx.get(targetStateRef),
      ]);
      if (!currentTargetPlayer(targetPlayer, proposal.targetShipId, activeRoleIds, timestamp)) {
        denied('The consenting player is no longer active on the target ship.');
      }
      if (!targetStateSnapshot.exists) precondition('The private target revision record is unavailable.');
      const target = readCurrentTargetState(
        session, targetStateSnapshot, command.sessionId, proposal.targetShipId,
      );
      const macaw = isMacawDismantling(proposal);
      // The Macaw's live Coordination window is checked before staleness: outside
      // it the request is refused outright, whatever the target revision (D5-2).
      const macawCycle = macaw ? requireMacawCoordinationCycle(session, timestamp) : undefined;
      if (target.revision !== proposal.targetRevision ||
          target.fingerprint !== proposal.targetFingerprint ||
          target.revision !== command.expectedTargetRevision) {
        return {
          status: 'stale',
          sessionId: command.sessionId,
          requestId: command.requestId,
          proposalId: command.proposalId,
          consentId: command.consentId,
          expectedTargetRevision: command.expectedTargetRevision,
          currentTargetRevision: target.revision,
        };
      }

      let macawRepairs: ReturnType<typeof recordMacawSalvageUse> | undefined;
      let capybaraScrap: number | undefined;
      if (macawCycle !== undefined) {
        capybaraScrap = currentCapybaraScrap(session);
        const cycle = macawCycle;
        const ledger = parseMacawRepairLedger(session.get('macawRepairs'));
        const fuelled = readShuttleFuelled(session.get('shuttleFuelled'));
        if (!ledger || !fuelled) {
          precondition('The authoritative Macaw repair allowance is unavailable.');
        }
        try {
          macawRepairs = recordMacawSalvageUse({
            currentCycle: cycle,
            hostShipId: proposal.targetShipId,
            systemId: proposal.targetConsoleId,
            fuelled: fuelled.macaw === true,
            ledger,
          });
        } catch (cause) {
          // 0.6.3 (#691 review N4): fuel and a spent allowance carry their reason, so the client
          // names them rather than showing its generic failure line.
          if (cause instanceof ShuttleUseRefusal) {
            throw commandError('failed-precondition', cause.message, 'conflict', cause.reason);
          }
          precondition(cause instanceof Error ? cause.message : 'Macaw has no dismantling allowance left this cycle.');
        }
      }

      let result: ReturnType<typeof resolvePermissionedDismantling>;
      try {
        result = resolvePermissionedDismantling({
          proposal: proposalCore(proposal),
          consent: {
            ...proposalCore(proposal),
            id: consent.consentId,
            status: consent.status,
            actorUid: consent.actorUid,
          },
          activeTargetShipPlayerUids: [consent.actorUid],
          currentTargetRevision: target.revision,
          targetDamage: target.damage,
          targetResources: target.resources,
          ...(capybaraScrap === undefined ? {} : { capybaraScrap }),
        });
      } catch (cause) {
        precondition(cause instanceof Error
          ? cause.message : 'Permissioned dismantling was rejected.');
      }
      if (target.revision === Number.MAX_SAFE_INTEGER) {
        precondition('The target ship revision cannot advance safely.');
      }
      const nextFingerprint = targetFingerprint(result.targetDamage, result.targetResources, session.get('currentTurn'));
      const appliedAt = serverTimestamp();
      const reply: PermissionedDismantlingApplyReply = {
        status: 'applied',
        sessionId: command.sessionId,
        requestId: command.requestId,
        proposalId: command.proposalId,
        consentId: command.consentId,
        targetShipId: proposal.targetShipId,
        targetConsoleId: proposal.targetConsoleId,
        targetRevision: target.revision + 1,
        ...(macaw
          ? { scrapGain: MACAW_DISMANTLING_SCRAP_GAIN, scrapAfter: result.capybaraScrapAfter }
          : { materialGain: proposal.materialGain, materialsAfter: result.targetResources.materials }),
      };
      const rewardAfter = macaw ? result.capybaraScrapAfter : result.targetResources.materials;

      // Like every writer of a ship's damage or resources, the apply advances
      // the action revision of each ship it changes: the target, and the
      // Capybara when its Scrap ledger is a different ship (#623).
      const sessionPatch = withVesselStateRevisions(session, {
        ['shipDamage.' + proposal.targetShipId]: result.targetDamage,
        // A host-target result already carries the Scrap gain in its own inventory.
        ['shipResources.' + proposal.targetShipId]: result.targetResources,
        ...(macaw && proposal.targetShipId !== MACAW_SCRAP_LEDGER_SHIP_ID
          ? { ['shipResources.' + MACAW_SCRAP_LEDGER_SHIP_ID + '.scrap']: result.capybaraScrapAfter }
          : {}),
        ...(macaw ? { macawRepairs } : {}),
        updatedAt: appliedAt,
      });
      tx.update(sessionRef, sessionPatch);
      // The target state observes the revision this write leaves the target
      // at; a legacy session without one observes this write's own updatedAt.
      const appliedRevision = sessionPatch[`vesselActionRevisions.${proposal.targetShipId}`];
      const appliedObserved: ObservedTargetVersion = typeof appliedRevision === 'number'
        ? { kind: 'vessel', revision: appliedRevision }
        : target.observed.kind === 'vessel' ? target.observed : { kind: 'session', updatedAt: appliedAt };
      const appliedState: StoredTargetState = {
        type: 'permissioned-dismantling-target-state',
        sessionId: command.sessionId,
        targetShipId: proposal.targetShipId,
        revision: target.revision + 1,
        fingerprint: nextFingerprint,
        ...observedVersionFields(appliedObserved),
        updatedAt: appliedAt,
      };
      tx.set(targetStateRef, appliedState);
      tx.update(proposalRef, {
        status: 'applied',
        appliedByUid: actorUid,
        consumedConsentId: command.consentId,
        appliedAt,
      });
      tx.update(consentRef, {
        status: 'consumed',
        consumedByUid: actorUid,
        consumedAt: appliedAt,
      });
      tx.update(inboxRef, {
        status: 'applied',
        [rewardKeys(proposal.craftId).after]: rewardAfter,
        updatedAt: appliedAt,
      });
      const receipt: StoredApplyReceipt = {
        type: 'permissioned-dismantling-receipt',
        sessionId: command.sessionId,
        requestId: command.requestId,
        proposalId: command.proposalId,
        consentId: command.consentId,
        actorUid,
        requestFingerprint: fingerprint,
        result: reply,
        createdAt: appliedAt,
      };
      tx.create(receiptRef, receipt);
      return reply;
    });
  };

  return {
    proposePermissionedDismantling,
    consentToPermissionedDismantling,
    declinePermissionedDismantling,
    revokePermissionedDismantlingConsent,
    applyPermissionedDismantling,
  };
}
