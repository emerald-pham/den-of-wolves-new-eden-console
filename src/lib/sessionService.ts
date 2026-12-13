import { ClientGuardError, OUTDATED_PRIVATE_VIEW_MESSAGE } from './clientGuardError';
import { ensureSignedIn } from './anonymousSignIn';
import type { AegisEnrichedWarheadView, AegisEnrichedWarheadResult } from '@/types/game';
import { captainConsentBasis, commissarConsentBasis, commissarPurgeAuthorityIsCurrent } from './commissarPurgeAuthority';
import { auth } from './firebase';
import { causeOutcomeUnknown, CommandFailure } from './commandClient';
import { callableCommandTransport, type CommandTransport } from './callableCommandTransport';
import {
  isCleanupCommand, selectGmAccessAuthenticated, selectHasLiveServerSnapshot, useSessionStore,
} from '@/store/useSessionStore';
import type { PendingCommand, ResumeRateLimitHold } from '@/store/useSessionStore';
import { dispatchSessionEvent, dispatchSessionPatch } from '@/lib/sessionDispatch';
import { deliberateStationChoicePending } from './stationReselect';
import { beginStationEntry, stationEntryIsCurrent, supersedeStationEntry } from './stationEntryGeneration';
import { writeSessionDraft } from './sessionDraftStorage';
import { civilUnrestGrievanceDraft } from './civilUnrestGrievanceDraft';
import { facilitatorTextDraft } from './facilitatorTextDraft';
import type {
  FacilitatorRuleCall,
  GameSession,
  GmInstance,
  Player,
  SetupReceipt,
  ShipDamageState,
  ShipJumpState,
  ShipJumpTransition,
  WolfAttackPreparation,
  WolfAttackPreparationModifierId,
  WolfAttackPreparationTargetAssignment,
  WolfAttackDeclarationResult,
  DioneMaliadesLaunchResult,
  DioneMaliadesLaunchView,
  WolfFighterLaunchChoiceResult,
  WolfFighterLaunchChoiceSourceId,
  AegisFighterWingLaunchResult,
  AegisFighterWingLaunchView,
  PdfEscortWingLaunchResult,
  PdfEscortWingLaunchView,
  WolfCommanderTargetingView,
  AegisCommandAndControlResult,
  AegisCommandAndControlPassResult,
  AegisCommandAndControlView,
  WolfAttackTargetMode,
  WolfAttackWindow,
  WolfAttackWindowStatus,
  WolfAttackRange,
  WolfRangeActionOption,
  WolfRangeWeaponUnavailable,
  WolfAttackTargetId,
  WolfRangeActionChoiceReadResult,
  WolfRangeActionChoiceResult,
  WolfRangeSupportActionChoiceView,
  WolfRangeSupportActionChoiceResult,
  WolfRangeSupportSourceId,
  WolfRangeTargetAssignmentResult,
  WolfFighterRangeActionView,
  WolfFighterRangeActionResult,
  WolfFighterRangeSourceId,
  WolfFighterMediumChoice,
  WolfForceFieldChoiceReadResult,
  WolfForceFieldChoiceResult,
  WolfBoardingDefenceChoiceReadResult,
  WolfBoardingDefenceChoiceResult,
  WolfBoardingSpecialChoiceCommand,
  WolfBoardingSpecialChoiceReadResult,
  WolfBoardingSpecialChoiceResult,
  WolfCultIntelligence,
  PendingWolfHackingAlert,
  AcknowledgeWolfHackingAlertResult,
  ArrestPosseCalculation,
  ArbourVision,
  SessionPhase,
  CommissarPurgeAuthority,
  PursuitEmergencyWindow,
} from '@/types/game';
import { parseEntityId } from '@/types/identifiers';
import { AEGIS_FIGHTER_WING_CAPACITY, otherFighterWing, type FighterWingId } from '@/data/aegisConsoles';
import type { VesselActionEnvelope } from '@/types/vesselAction';
import { resourcesForShip, type ResourceId, type ShipResourceInventory } from '@/data/resources';
import type { CounterStep } from './counterPreview';
import type { DiseaseOutbreakDetails, CrisisDeliveryPressure, CrisisKind, CrisisStateName, ZealotryResponseAction, CivilUnrestResolution } from '@/types/crisis';
import { normalizeShuttleManifest } from '@/data/shuttles';
import { parseShipActionClosures } from './shipActionClosures';
import { normalizePressDispatch } from './pressDispatchState';
import { parseArrestPosseCalculation, reopenRoleBriefAfterPressClaim } from './firestore';
import {
  acceptCallableSessionAuthority,
  sessionSnapshotAuthorityFor,
  sessionSnapshotAuthorityVersion,
} from './sessionSnapshotAuthority';
import {
  captureSessionAuthority,
  FRESH_SERVER_AUTHORITY_MESSAGE,
  hasFreshSessionAuthority,
  isCurrentSessionAuthority,
  requireFreshSessionAuthority,
  type SessionAuthorityCheckpoint,
} from './sessionMutationAuthority';
import {
  turnLimitForSession,
  turnPhaseState,
  turnStateForPhaseContext,
  replaceTurnStateOnPhase,
} from './turnPhase';
import type { AirspaceWindow } from '@/types/game';
import { attackTimerInterventionPhase, type WolfAttackTimerIntervention } from './wolfAttackTimerIntervention';
import {
  commandErrorCode,
  isRateLimitedCommandError,
  GM_ACCESS_PASSWORD_REFUSED_REASON,
  normalizeCommandError,
  resumeRateLimitedNotice,
} from './commandErrors';
import { reportServerReachability } from './serverReachability';

/**
 * The client's whole conversation with Firebase about sessions.
 *
 * Deliberately thin: it signs in, calls a callable, and drops the result into
 * the store. Creating a session and joining one are both server-authoritative --
 * `firestore.rules` denies session creation outright, and joining goes through a
 * function so that finding a table by its four-digit code never requires letting
 * a client list every session that exists.
 */

interface SessionReply {
  readonly session: GameSession;
  readonly player: Player;
  readonly stationSelectionRequired?: boolean;
}

const SESSION_PHASES: ReadonlySet<SessionPhase> = new Set([
  'lobby', 'casting', 'briefing', 'active', 'success', 'failure',
  'debrief', 'closed', 'retained-empty',
]);

function sessionPhase(value: unknown): SessionPhase | undefined {
  return typeof value === 'string' && SESSION_PHASES.has(value as SessionPhase)
    ? value as SessionPhase
    : undefined;
}

export interface SetupConfirmationInput {
  readonly playerCount: number;
  readonly chartId: 'A' | 'B' | 'C';
  readonly lockChart?: boolean;
  readonly expansion: 'base' | 'capybara' | 'none';
  readonly turnLimit: 6 | 7 | 8;
  readonly dioneEnabled: boolean;
  readonly capybaraEnabled: boolean;
  readonly universalArbourEnabled: boolean;
  readonly wolfCultEnabled: boolean;
  readonly activeRoleIds: readonly string[];
}

export interface FacilitatorResponsibilityChange {
  readonly responsibility: 'main' | 'assistant';
  readonly mode: 'share' | 'handoff' | 'drop';
  readonly targetInstanceId?: string;
}

export interface CreateSessionOptions {
  readonly playerCount?: number;
  readonly chartId?: 'A' | 'B' | 'C';
  readonly expansion?: 'base' | 'capybara' | 'none';
  readonly turnLimit?: 6 | 7 | 8;
  readonly dioneEnabled?: boolean;
  readonly capybaraEnabled?: boolean;
  readonly universalArbourEnabled?: boolean;
  readonly wolfCultEnabled?: boolean;
}

const TERMINAL_RESUME_ERRORS = new Set([
  'functions/not-found',
  'functions/permission-denied',
  'functions/failed-precondition',
]);
const TRANSIENT_COMMAND_ERRORS = new Set([
  'functions/unavailable',
  'functions/deadline-exceeded',
  'functions/resource-exhausted',
  'functions/internal',
  'functions/unknown',
]);
export const CONNECT_RETRY_INTERVAL_MS = 2_000;

let latestConnectAttemptGeneration = 0;
/**
 * A refused `resumeSession`: the session's resume waits until its retry time (#692). The hold is the store's
 * `resumeRateLimitHold`, so the reselect instruction can count the wait down on a view that is not live (N8).
 */
const resumeRateLimitHold = (): ResumeRateLimitHold | null => useSessionStore.getState().resumeRateLimitHold;
/**
 * A refused `listGmInstances` (#692 review N3). The limiter keeps one budget per callable, so this holds only the GM
 * reconcile's list, never the resume: until its retry time the GM console stays held for recovery without listing.
 */
let gmListRateLimitHold: Omit<ResumeRateLimitHold, 'requestGeneration'> | null = null;

/**
 * Test isolation only (#692 review N6): the list hold is module state and the resume hold outlives a store change that
 * is not a reset, so a test case that aborts mid-wait would leave them set for the next case. Nothing in the app calls this; the hold ends at its retry time or after an accepted resume.
 */
export function forgetConnectRateLimitHoldsForTests(): void {
  useSessionStore.getState().setResumeRateLimitHold(null);
  gmListRateLimitHold = null;
}

function rateLimitHoldMatches(hold: ResumeRateLimitHold, sessionId: string, uid: string): boolean {
  return hold.sessionId === sessionId && hold.uid === uid;
}

function rememberConnectRateLimit(
  sessionId: string | undefined,
  uid: string | undefined,
  requestGeneration: number,
  cause: unknown,
): boolean {
  const state = useSessionStore.getState();
  const authenticatedUid = auth().currentUser?.uid;
  if (
    requestGeneration !== latestConnectAttemptGeneration ||
    !sessionId || !uid || state.session?.id !== sessionId || authenticatedUid !== uid
  ) return false;
  const retryAfterSeconds = normalizeCommandError(cause).retryAfterSeconds ?? 60;
  state.setResumeRateLimitHold({
    sessionId,
    uid,
    retryAtMs: Date.now() + retryAfterSeconds * 1_000,
    requestGeneration,
  });
  return true;
}

function clearConnectRateLimitAfterAuthority(sessionId: string, uid: string, requestGeneration: number): void {
  const hold = resumeRateLimitHold();
  const state = useSessionStore.getState();
  if (
    requestGeneration === latestConnectAttemptGeneration &&
    state.session?.id === sessionId && state.me?.uid === uid &&
    state.sessionSnapshotFreshness === 'server' && auth().currentUser?.uid === uid
  ) {
    if (hold && rateLimitHoldMatches(hold, sessionId, uid) && hold.requestGeneration < requestGeneration) {
      state.setResumeRateLimitHold(null);
    }
    if (state.communicationError?.kind === 'rate-limited') state.setCommunicationError(null);
  }
}

/**
 * The resume wait notice, carrying the hold's retry time so its line counts down to the server's time rather than
 * keeping the count it had when it was raised (#692). The notice stays the registered one, so its copy is kept.
 */
function resumeWaitNotice(cause: unknown, retryAt: number) {
  return Object.assign(resumeRateLimitedNotice(cause), { retryAt });
}

function setConnectRateLimitWait(hold: ResumeRateLimitHold): void {
  // The station-loss instruction never clears by itself; the member still has to reselect, so the
  // wait line does not replace it (review N2).
  if (useSessionStore.getState().communicationError?.kind === 'station-selection-required') return;
  const seconds = Math.max(1, Math.ceil((hold.retryAtMs - Date.now()) / 1_000));
  useSessionStore.getState().setCommunicationError(resumeWaitNotice({
    details: { retryAfterSeconds: seconds },
  }, hold.retryAtMs));
}

/** The reselect instruction, stamped with when it was raised (#461 story 48). */
function stationSelectionNotice() {
  return {
    ...normalizeCommandError({
      code: 'functions/permission-denied',
      details: { commandError: 'station-selection-required' },
    }),
    issuedAt: new Date().toISOString(),
  };
}

/** Drop identity-scoped private projections after the server rejects station authority. */
function clearPrivateStationState(): void {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) return;
  dispatchSessionEvent({ type: 'station-authority-lost' });
  // Re-hydrating an identity intentionally retains UID-bound loyalty during
  // ordinary reconnects. A lost station requires a fresh private projection
  // before it can be shown again.
  useSessionStore.getState().setPrivateLoyalty(null);
}

function requireStationReselection(
  checkpoint: SessionAuthorityCheckpoint | undefined,
  isCurrent: (checkpoint: SessionAuthorityCheckpoint | undefined) => boolean = authorityCheckpointIsCurrent,
): boolean {
  if (!isCurrent(checkpoint)) return false;
  const store = useSessionStore.getState();
  if (!store.session || !store.me) return false;
  store.setMe({ ...store.me, activeConsoleRoleId: null });
  clearPrivateStationState();
  useSessionStore.getState().setCommunicationError(stationSelectionNotice());
  return true;
}

/** Apply the typed station-reset notice after a fresh player projection invalidates the current route. */
export function requireStationReselectionForCurrentSession(): boolean {
  const store = useSessionStore.getState();
  const checkpoint = store.session
    ? sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store))
    : undefined;
  return requireStationReselection(checkpoint);
}

export const COMMAND_RECONNECT_WINDOW_MS = 15_000;
export type CommandDisposition = 'applied' | 'queued' | 'stale' | 'awaiting-officer';
export type TurnStartReplayAudience = 'gm' | 'everyone';

const SAFE_STALE_COMMAND_MESSAGE =
  'The live session changed before this command committed. Refresh the live state and retry.';
const SAFE_AMBIGUOUS_COMMAND_MESSAGE =
  'The connection was lost before the server confirmed this command. Review the live state before retrying.';

let localTurnStartReplayToken = 0;

function isTurnStartAnnouncement(value: unknown): value is NonNullable<GameSession['turnStartAnnouncement']> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const announcement = value as Readonly<Record<string, unknown>>;
  const formal = announcement.formalAnnouncements;
  const formalIsValid = formal === undefined || (Array.isArray(formal) && formal.length > 0 && formal.length <= 20 &&
    formal.every((entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry) &&
      typeof (entry as Record<string, unknown>).id === 'string' &&
      ((entry as Record<string, unknown>).kind === 'binding-resolution' || (entry as Record<string, unknown>).kind === 'presidential-election') &&
      typeof (entry as Record<string, unknown>).title === 'string' &&
      typeof (entry as Record<string, unknown>).details === 'string' &&
      Number.isSafeInteger((entry as Record<string, unknown>).decidedCycle)));
  return (
    typeof announcement.turn === 'number' && Number.isSafeInteger(announcement.turn) && announcement.turn >= 1 &&
    typeof announcement.survivorPopulation === 'number' &&
    Number.isSafeInteger(announcement.survivorPopulation) && announcement.survivorPopulation >= 0 &&
    formalIsValid && (announcement.formalOnly === undefined || typeof announcement.formalOnly === 'boolean') &&
    (announcement.formalOnly !== true || (Array.isArray(formal) && formal.length > 0)) &&
    (announcement.revision === undefined ||
      (typeof announcement.revision === 'number' && Number.isSafeInteger(announcement.revision) && announcement.revision >= 0))
  );
}

function isCanonicalSessionSetup(value: unknown): value is NonNullable<GameSession['setup']> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const setup = value as Record<string, unknown>;
  return (
    typeof setup.playerCount === 'number' && Number.isSafeInteger(setup.playerCount) && setup.playerCount > 0 &&
    (setup.chartId === 'A' || setup.chartId === 'B' || setup.chartId === 'C') &&
    (setup.expansion === 'base' || setup.expansion === 'capybara' || setup.expansion === 'none') &&
    (setup.turnLimit === 6 || setup.turnLimit === 7 || setup.turnLimit === 8) &&
    typeof setup.dioneEnabled === 'boolean' &&
    typeof setup.capybaraEnabled === 'boolean' &&
    (setup.universalArbourEnabled === undefined || typeof setup.universalArbourEnabled === 'boolean') &&
    (setup.wolfCultEnabled === undefined || typeof setup.wolfCultEnabled === 'boolean') &&
    Array.isArray(setup.activeRoleIds) && setup.activeRoleIds.every((roleId) => typeof roleId === 'string') &&
    Array.isArray(setup.activeVesselIds) && setup.activeVesselIds.every((vesselId) => typeof vesselId === 'string')
  );
}

function errorCode(cause: unknown): string | undefined {
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return undefined;
  return typeof cause.code === 'string' ? cause.code : commandErrorCode(cause);
}

function interception(cause: unknown) {
  return normalizeCommandError(cause);
}

function isTransientCommandError(cause: unknown): boolean {
  return !isRateLimitedCommandError(cause) && TRANSIENT_COMMAND_ERRORS.has(errorCode(cause) ?? '');
}

function deviceLabel(): string {
  const platform = window.navigator.platform || 'Unknown device';
  const agent = window.navigator.userAgent || 'Unknown browser';
  return `${platform} / ${agent}`.slice(0, 160);
}

/**
 * The session module sends every callable, including outbox replays, through
 * the client command module's transport port: the lazy callable adapter in the
 * app, the in-memory adapter in tests.
 */
let sessionCommandTransport: CommandTransport = callableCommandTransport;

/**
 * Test-only seam: send the session module's callables through another transport
 * adapter. Returns a restore function. Outside the test build it refuses, so no
 * production code can redirect gameplay commands.
 */
export function setSessionCommandTransport(transport: CommandTransport): () => void {
  if (import.meta.env.MODE !== 'test') throw new Error('setSessionCommandTransport is a test-only seam.');
  const previous = sessionCommandTransport;
  sessionCommandTransport = transport;
  return () => { sessionCommandTransport = previous; };
}

/**
 * A named callable on the session transport, read when the call is made, in
 * the `{ data }` reply shape the session module's parsers expect.
 */
function commandCallable<Payload, Reply = unknown>(
  callable: string,
): (payload: Payload) => Promise<{ readonly data: Reply }> {
  return async (payload) => {
    const sentAt = Date.now();
    try {
      const data = await sessionCommandTransport.call(callable, payload as Readonly<Record<string, unknown>>) as Reply;
      noteServerAnswered();
      return { data };
    } catch (cause) {
      if (isTransientCommandError(cause)) noteServerUnreachable(sentAt);
      else noteServerAnswered();
      throw cause;
    }
  };
}

/**
 * When the server first answered this browser again after a transient
 * failure (#461 stories 15 and 18). A queued action's age limit counts the
 * time until the connection returned, so a delayed resume after a heartbeat
 * already got through does not expire it. The record belongs to the shown
 * session: leaving or switching it forgets the outage.
 */
// A freshly loaded page, or a newly shown session, has not heard from the
// server yet: its first answer is when the connection returned for any
// action queued before it, such as one persisted by the previous page.
let serverUnreachable = true;
let outageEndedAt: number | null = null;
let outageSessionKey: string | null = null;

function shownSessionKey(): string | null {
  const { session, me } = useSessionStore.getState();
  return session && me ? `${session.id}:${me.uid}` : null;
}

// Leaving or switching the shown session forgets its outage. A live server
// snapshot of the shown session is the server answering again too: the
// session listener usually hears from the server well before the next
// heartbeat or a held resume does.
useSessionStore.subscribe((state, previous) => {
  if (state.session?.id === previous.session?.id && state.me?.uid === previous.me?.uid) {
    if (selectHasLiveServerSnapshot(state) && !selectHasLiveServerSnapshot(previous)) noteServerAnswered();
    return;
  }
  serverUnreachable = true;
  outageEndedAt = null;
  outageSessionKey = null;
});

function noteServerAnswered(): void {
  if (!serverUnreachable) return;
  serverUnreachable = false;
  outageEndedAt = Date.now();
  outageSessionKey = shownSessionKey();
}

/** A request sent before the server answered again (a held packet) does not start a new outage. */
function noteServerUnreachable(sentAt: number): void {
  if (outageEndedAt !== null && sentAt < outageEndedAt) return;
  serverUnreachable = true;
  outageEndedAt = null;
}

/** The moment a queued action created at `createdAt` stopped waiting for the connection. */
function queuedCommandWaitEnd(createdAt: number, now: number): number {
  const key = shownSessionKey();
  // Only while the action could still be waiting on that return: once the
  // connection has been back longer than the window itself, age counts to now.
  return outageEndedAt !== null && outageEndedAt >= createdAt && key !== null && key === outageSessionKey &&
    now - outageEndedAt <= COMMAND_RECONNECT_WINDOW_MS
    ? outageEndedAt : now;
}

/** The ids the server's request guards accept: 1 to 128 letters, digits, `_` or `-`. */
function isCanonicalId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function commandId(): string {
  return window.crypto.randomUUID();
}

interface CommandAttempt<P> {
  readonly payload: P;
  /** Live revisions this request was checked against; passing any retires it. */
  readonly expected: Readonly<Record<string, number>>;
}

/**
 * Idempotent-command request identities whose outcome is unknown, one per
 * command key. Retrying the same key resends the same request so the server
 * replays its receipt. An entry is dropped once settled, or once live
 * revisions pass the ones it expected: the result is then visible live, and a
 * further identical command is a deliberate new request.
 */
export class CommandAttempts<P> {
  readonly #entries = new Map<string, CommandAttempt<P>>();

  /** Reuse this key's unsettled attempt, or record a new one. */
  begin(
    key: string,
    live: Readonly<Record<string, number | undefined>>,
    create: () => CommandAttempt<P>,
  ): Readonly<{ payload: P; resent: boolean }> {
    this.prune(live);
    const existing = this.#entries.get(key);
    if (existing) return { payload: existing.payload, resent: true };
    const attempt = create();
    this.#entries.set(key, attempt);
    return { payload: attempt.payload, resent: false };
  }

  /** Clear this exact attempt after a reply, or after a failure known not to have committed. */
  settle(key: string, payload: P, cause?: unknown): void {
    if (cause !== undefined && causeOutcomeUnknown(cause)) return;
    if (this.#entries.get(key)?.payload === payload) this.#entries.delete(key);
  }

  /** Retire every attempt whose expected revisions the live state has passed. */
  prune(live: Readonly<Record<string, number | undefined>>): void {
    for (const [key, attempt] of this.#entries) {
      const passed = Object.entries(attempt.expected).some(([name, expected]) => {
        const current = live[name];
        return current !== undefined && current > expected;
      });
      if (passed) this.#entries.delete(key);
    }
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }
}

interface PendingArrestPosseAttempt {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly expectedRevision: number;
  readonly targetUid: string;
  readonly defenders: number;
  readonly adjustment?: -1 | 1;
  readonly requestId: string;
}

let pendingArrestPosseAttempt: PendingArrestPosseAttempt | null = null;

interface PendingStartRequest {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly expectedSetupRevision: number;
  readonly requestId: string;
}

// A start is not placed in the general outbox because it must never be
// replayed by a different GM instance. Keep only an ambiguous transport
// attempt, keyed to the exact authority inputs, so a retry can ask the server
// for its committed/replayed result instead of creating a second start.
let pendingStartRequest: PendingStartRequest | null = null;

function sameStartAttempt(
  request: PendingStartRequest | null,
  sessionId: string,
  instanceId: string,
  expectedSetupRevision: number,
): request is PendingStartRequest {
  return request !== null &&
    request.sessionId === sessionId &&
    request.instanceId === instanceId &&
    request.expectedSetupRevision === expectedSetupRevision;
}

function expectedSetupRevision(session: GameSession): number {
  return Number.isSafeInteger(session.setupRevision) && (session.setupRevision ?? 0) >= 0
    ? session.setupRevision ?? 0
    : 0;
}

function queue(command: PendingCommand): void {
  useSessionStore.getState().enqueueCommand(command);
}

/** Keep session-service call sites explicit about their authority checkpoint. */
function sessionAuthorityCheckpoint(
  sessionId: string,
  uid: string | undefined,
): SessionAuthorityCheckpoint | undefined {
  return captureSessionAuthority(sessionId, uid);
}

function sessionAuthorityUid(store: {
  readonly me: Player | null;
  readonly gmInstance: GmInstance | null;
}): string | undefined {
  return store.me?.uid ?? store.gmInstance?.uid ?? auth().currentUser?.uid;
}

function commandAuthorityCheckpoint(
  command: PendingCommand,
  store: { readonly me: Player | null; readonly gmInstance: GmInstance | null },
): SessionAuthorityCheckpoint | undefined {
  const sessionId = (command.payload as { readonly sessionId?: unknown }).sessionId;
  return typeof sessionId === 'string'
    ? sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store))
    : undefined;
}

interface GmClaimApplyContext {
  readonly identityHydrationRevision: number;
  readonly gmAccessAuthenticatedAt: number | null;
  readonly gmInstance: GmInstance | null;
}

function gmClaimApplyContext(
  command: PendingCommand,
  store: ReturnType<typeof useSessionStore.getState>,
): GmClaimApplyContext | undefined {
  return command.kind === 'claimGmInstance' ? {
    identityHydrationRevision: store.identityHydrationRevision,
    gmAccessAuthenticatedAt: store.gmAccessAuthenticatedAt,
    gmInstance: store.gmInstance,
  } : undefined;
}

function sameGmClaimSlot(left: GmInstance | null, right: GmInstance | null): boolean {
  if (left === null || right === null) return left === right;
  return left.id === right.id && left.sessionId === right.sessionId &&
    left.uid === right.uid && left.claimedAt === right.claimedAt;
}

/**
 * A current-member bootstrap can accept a newer server projection while this
 * browser's own claim callable is still in flight. That advances the general
 * session cursor and would discard the claim acknowledgement even though the
 * same fresh actor is now server-confirmed as GM. Rebase only that exact claim
 * result, and only while every local identity/access/claim-slot fence survives.
 */
function canApplyGmClaimAfterServerHydration(
  command: PendingCommand,
  result: unknown,
  checkpoint: SessionAuthorityCheckpoint | undefined,
  context: GmClaimApplyContext | undefined,
): boolean {
  if (command.kind !== 'claimGmInstance' || !checkpoint || !context) return false;
  const store = useSessionStore.getState();
  if (!isPlainRecord(result) || !isPlainRecord(result.instance)) return false;
  const instance = result.instance;
  const authorityAdvanced = sessionSnapshotAuthorityFor(checkpoint.sessionId, checkpoint.uid) === checkpoint.authority &&
    checkpoint.authority.hasServerSessionAuthority &&
    sessionSnapshotAuthorityVersion(checkpoint.authority) > checkpoint.version;
  return authorityAdvanced && checkpoint.sessionId === command.payload.sessionId &&
    store.session?.id === checkpoint.sessionId && store.me?.sessionId === checkpoint.sessionId &&
    store.session.phase !== 'closed' &&
    store.me.uid === checkpoint.uid && store.me.role === 'gm' && auth().currentUser?.uid === checkpoint.uid &&
    store.identityHydrationRevision === context.identityHydrationRevision &&
    sameGmClaimSlot(store.gmInstance, context.gmInstance) &&
    context.gmAccessAuthenticatedAt !== null &&
    store.gmAccessAuthenticatedAt === context.gmAccessAuthenticatedAt &&
    selectGmAccessAuthenticated(store) && window.navigator.onLine &&
    store.connection === 'live' && store.sessionSnapshotFreshness === 'server' &&
    instance.id === command.payload.instanceId && instance.sessionId === checkpoint.sessionId &&
    instance.uid === checkpoint.uid && typeof instance.name === 'string' && instance.name.trim().length > 0 &&
    typeof instance.deviceLabel === 'string' && instance.deviceLabel.trim().length > 0 &&
    typeof instance.claimedAt === 'string' && Number.isFinite(Date.parse(instance.claimedAt)) &&
    new Date(instance.claimedAt).toISOString() === instance.claimedAt;
}

/**
 * #530 (PC10.3 T2.1): a periodic heartbeat sent from a recovering view (a resume outstanding, or a
 * session shown without a live server snapshot; App passes both as `resumeOutstanding`) can be the
 * server's first answer that this member's station is gone, and it can land before the view is live
 * and server fresh again. The answer is server authority about this member, so it applies to the
 * unverified view, but only while nothing newer was accepted since it was sent: the same session,
 * member, authority cursor and version, with the browser online.
 */
function heartbeatAnswerIsCurrent(checkpoint: SessionAuthorityCheckpoint | undefined): boolean {
  const store = useSessionStore.getState();
  return checkpoint !== undefined &&
    store.session?.id === checkpoint.sessionId &&
    store.me?.sessionId === checkpoint.sessionId &&
    store.me?.uid === checkpoint.uid &&
    sessionSnapshotAuthorityFor(checkpoint.sessionId, checkpoint.uid) === checkpoint.authority &&
    sessionSnapshotAuthorityVersion(checkpoint.authority) === checkpoint.version &&
    window.navigator.onLine;
}

/** Partial callable replies must not patch over a newer accepted snapshot. */
function authorityCheckpointIsCurrent(
  checkpoint: SessionAuthorityCheckpoint | undefined,
  allowConnecting = false,
): boolean {
  return isCurrentSessionAuthority(checkpoint, allowConnecting);
}

function wolfCommanderAuthorityCheckpointIsCurrent(
  sessionId: string,
  checkpoint: SessionAuthorityCheckpoint | undefined,
  expectedCycle?: number,
): boolean {
  const store = useSessionStore.getState();
  return checkpoint !== undefined && checkpoint.sessionId === sessionId &&
    store.session?.id === sessionId && store.me?.sessionId === sessionId &&
    store.me?.uid === checkpoint.uid && store.me?.role === 'player' &&
    store.me?.replacementRoleId === 'wolf-commander' && store.me.replacementStatus == null &&
    (expectedCycle === undefined || store.session.currentTurn === expectedCycle) &&
    sessionSnapshotAuthorityFor(sessionId, checkpoint.uid) === checkpoint.authority &&
    hasFreshSessionAuthority();
}

/**
 * #628 / 635-A2: the Executive Officer operates the AEGIS Battle Sheet, or the Admiral while no Executive
 * Officer is seated. The server decides which of the two operates now; the client only refuses consoles
 * that can never operate it, so the Admiral's calls reach the server.
 */
function isAegisBattleSheetConsole(roleId: string | null | undefined): roleId is 'executive-officer' | 'admiral' {
  return roleId === 'executive-officer' || roleId === 'admiral';
}

/** The Battle Sheet console that sent the call is still the caller's active console when the reply arrives. */
function aegisExecutiveOfficerAuthorityCheckpointIsCurrent(
  sessionId: string,
  checkpoint: SessionAuthorityCheckpoint | undefined,
  operatorRoleId: string | null | undefined,
): boolean {
  const store = useSessionStore.getState();
  return store.session?.id === sessionId && store.me?.sessionId === sessionId &&
    store.me?.role === 'player' && isAegisBattleSheetConsole(store.me?.activeConsoleRoleId) &&
    store.me?.activeConsoleRoleId === operatorRoleId &&
    authorityCheckpointIsCurrent(checkpoint);
}

function aegisWingCommanderAuthorityCheckpointIsCurrent(
  sessionId: string,
  checkpoint: SessionAuthorityCheckpoint | undefined,
): boolean {
  const store = useSessionStore.getState();
  return store.session?.id === sessionId && store.me?.sessionId === sessionId &&
    store.me?.role === 'player' && store.me?.activeConsoleRoleId === 'wing-commander' &&
    authorityCheckpointIsCurrent(checkpoint);
}

function gorgoneionCaptainAuthorityCheckpointIsCurrent(
  sessionId: string,
  checkpoint: SessionAuthorityCheckpoint | undefined,
): boolean {
  const store = useSessionStore.getState();
  return store.session?.id === sessionId && store.me?.sessionId === sessionId &&
    store.me?.role === 'player' && store.me?.replacementRoleId === 'gorgoneion-captain' &&
    store.me.replacementStatus == null && authorityCheckpointIsCurrent(checkpoint);
}

function facilitatorRuleCallAuthorityCheckpointIsCurrent(
  sessionId: string,
  instanceId: string,
  checkpoint: SessionAuthorityCheckpoint | undefined,
  allowConnecting = false,
): boolean {
  const store = useSessionStore.getState();
  return store.session?.id === sessionId &&
    store.me?.sessionId === sessionId &&
    store.me.role === 'gm' &&
    store.gmInstance?.sessionId === sessionId &&
    store.gmInstance.uid === store.me.uid &&
    store.gmInstance.id === instanceId &&
    authorityCheckpointIsCurrent(checkpoint, allowConnecting);
}

/**
 * A transient callable failure is ambiguous: the server may have committed
 * before the acknowledgement was lost. Only commands with a stable receipt
 * identity, the generation-bound disconnect, or an explicitly state-idempotent
 * operation may be replayed from the persisted outbox.
 */
function isReplaySafeCommand(command: PendingCommand): boolean {
  if (command.kind === 'disconnectFromSession' || command.kind === 'logoutGmAccess' ||
      command.kind === 'claimGmInstance' || command.kind === 'setGmControlsLocked' ||
      command.kind === 'setDebriefMode' || command.kind === 'popShipConfetti') return true;
  // Persisted JSON can contain extra fields. A request ID proves replay
  // safety only for a callable with an actual server receipt contract.
  switch (command.kind) {
    case 'kickGmInstance':
    case 'releaseGmInstance':
    case 'kickPlayer':
    case 'setPressEnabled':
    case 'confirmSetup':
    case 'setFacilitatorResponsibility':
    case 'setFacilitatorCensusNote':
    case 'deliverWolfCultIntelligence':
    case 'authorArbourVision':
    case 'authorFacilitatorRuleCall':
    case 'setCandidatePlanCheckpoint':
    case 'transitionCrisis':
    case 'setDiseaseQuarantine':
    case 'admitVoyage33':
    case 'recordZealotryResponse':
    case 'submitCivilUnrestGrievance':
    case 'recordCivilUnrestResolution':
    case 'claimSeat':
    case 'releaseSeat':
    case 'assignRole':
    case 'releaseRole':
    case 'fleeDestroyedShip':
      return typeof command.payload.requestId === 'string' && command.payload.requestId.length > 0;
    default:
      return false;
  }
}

/**
 * Only a mutation that began from accepted server state may survive a transient
 * transport failure. Older persisted commands intentionally have no marker and
 * are discarded during reconnect rather than gaining authority from a cache.
 */
function queueFromServerAuthority(command: PendingCommand): void {
  queue({ ...command, queuedWithServerAuthority: true });
}

function isRevisionedAuthorityCommand(command: PendingCommand): boolean {
  return command.kind === 'confirmSetup' ||
    command.kind === 'setFacilitatorResponsibility' ||
    command.kind === 'claimSeat' ||
    command.kind === 'releaseSeat';
}

function isStaleAuthorityReply(command: PendingCommand, result: unknown): result is {
  readonly status: 'stale';
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly currentRevision: number;
  readonly entity: 'setup' | 'facilitator' | 'seat';
  readonly seatId?: string;
} {
  if (!isRevisionedAuthorityCommand(command) || typeof result !== 'object' || result === null) return false;
  const reply = result as Record<string, unknown>;
  return reply.status === 'stale' &&
    typeof reply.requestId === 'string' &&
    typeof reply.expectedRevision === 'number' && Number.isSafeInteger(reply.expectedRevision) &&
    typeof reply.currentRevision === 'number' && Number.isSafeInteger(reply.currentRevision) &&
    (reply.entity === 'setup' || reply.entity === 'facilitator' || reply.entity === 'seat') &&
    (reply.entity !== 'seat' || typeof reply.seatId === 'string');
}

/**
 * A stale reply describes the session and identity that sent the request. Once
 * another session or uid is shown, its notice would describe a request the
 * player can no longer see, so it is not recorded (#502).
 */
function stillShowsRequestIdentity(command: PendingCommand, requestUid: string | undefined): boolean {
  const sessionId = (command.payload as { readonly sessionId?: unknown }).sessionId;
  const current = useSessionStore.getState();
  return typeof sessionId === 'string' && current.session?.id === sessionId &&
    requestUid !== undefined && sessionAuthorityUid(current) === requestUid;
}

function recordStaleAuthorityReply(): void {
  useSessionStore.getState().setCommunicationError({
    kind: 'stale-revision',
    code: 'stale',
    message: SAFE_STALE_COMMAND_MESSAGE,
  });
}

function recordAmbiguousCommand(): void {
  useSessionStore.getState().setCommunicationError({
    kind: 'unknown',
    code: 'command-outcome-unknown',
    message: SAFE_AMBIGUOUS_COMMAND_MESSAGE,
  });
}

/**
 * The remembered GM claims (the store's pointer objects) whose call this page has sent and is still waiting on
 * (#694 round 3). Such a claim belongs to its own reply, which installs it or, when the reply is dropped, confirms it
 * with the server; the reload recovery, which looks for a claim remembered from before a reload, leaves it alone.
 * Keyed by the pointer object, not its id: a reload's pointer is a new object read back from storage, so it is always
 * recovered. A pointer is unmarked as soon as its reply (or a failure) arrives, before the reply is applied.
 */
const gmClaimPointersAwaitingReply = new WeakSet<object>();

/** Send one outbox command through the command transport and return its reply. */
async function executeCommand(command: PendingCommand): Promise<unknown> {
  if (command.kind === 'logoutGmAccess') {
    // A queued sign-out with no payload (only edited storage makes one) goes as the sign-out that names nothing, so GM
    // access is still revoked (risk review R2-N5).
    const payload = command.payload ?? { sessionId: null, instanceId: null };
    if (payload.sessionId === null || payload.instanceId !== null) {
      return await sessionCommandTransport.call(command.kind, payload);
    }
    // A 0.6.3 server's request guard refuses a session named with no instance (a rollback). The sign-out then goes
    // the old way, naming nothing, so GM access is still revoked (#672 F4).
    try {
      return await sessionCommandTransport.call(command.kind, payload);
    } catch (cause) {
      if (normalizeCommandError(cause).code !== 'invalid-argument') throw cause;
      return await sessionCommandTransport.call(command.kind, { sessionId: null, instanceId: null });
    }
  }
  const pointer = useSessionStore.getState().gmClaimInFlight;
  const awaiting = command.kind === 'claimGmInstance' && pointer?.instanceId === command.payload.instanceId
    ? pointer : null;
  if (awaiting) gmClaimPointersAwaitingReply.add(awaiting);
  try {
    return await sessionCommandTransport.call(command.kind, command.kind === 'popShipConfetti'
      ? { ...command.payload, requestId: command.id }
      : command.payload);
  } finally {
    if (awaiting) gmClaimPointersAwaitingReply.delete(awaiting);
  }
}

/**
 * 0.6.2 H1: a GM claim's reply can be dropped by the fences above when this page hydrated its own member identity
 * while the claim was in flight (a Join as GM pressed just after opening or reloading the app). The server committed
 * the claim and now lists this member as GM, but the device would show Join as GM with no GM instance until the next
 * reconnect. Confirm it with the server instead: the reload recovery lists the member's instances and adopts only the
 * one under this claim's id, with its own identity, access and claim fences. Only while the device still remembers
 * this claim, has no instance and is GM on the server. If the member does not read GM yet, or the link is not live,
 * the dropped claim's id is kept, and the first store state that shows this member as GM on a live link (the member
 * snapshot that turns GM, or the link coming back) confirms it once (#694 review N1). Only a dropped claim is watched,
 * never one still in flight, whose remembered id the recovery would otherwise forget before its own reply arrives.
 */
let droppedGmClaim: { readonly instanceId: string; readonly stop: () => void } | null = null;
function forgetDroppedGmClaim(): void {
  droppedGmClaim?.stop();
  droppedGmClaim = null;
}
/**
 * When a dropped claim can be confirmed: the member reads GM on a live link. The watch and the confirm share this one
 * check (#694 risk review R23-c). A watch made inside a store notification is called in that same notification, so a
 * watch that fired where the confirm would not go ahead would subscribe again forever; with one shared check, the
 * state that fires the watch is always one the confirm goes ahead on.
 */
function canConfirmDroppedGmClaim(state: ReturnType<typeof useSessionStore.getState>): boolean {
  return state.me?.role === 'gm' && state.connection === 'live';
}
function confirmDroppedGmClaim(instanceId: string): void {
  if (droppedGmClaim?.instanceId === instanceId) forgetDroppedGmClaim();
  const store = useSessionStore.getState();
  if (store.gmClaimInFlight?.instanceId !== instanceId || store.gmInstance !== null) return;
  if (!canConfirmDroppedGmClaim(store)) {
    forgetDroppedGmClaim();
    const stop = useSessionStore.subscribe((state) => {
      if (droppedGmClaim?.instanceId !== instanceId) return;
      // The device forgot this claim (a leave, kick, sign-out or newer claim): close the watch (#694 R23-b).
      if (state.gmClaimInFlight?.instanceId !== instanceId) forgetDroppedGmClaim();
      // The confirm runs after this notification, never inside it, and once per watch. A confirm that watches again
      // (were the shared check above ever bypassed) then waits for the next store change instead of being called in
      // this same notification forever, so it cannot hang the page or a test worker (#694 B3).
      else if (canConfirmDroppedGmClaim(state)) {
        queueMicrotask(() => { if (droppedGmClaim?.stop === stop) confirmDroppedGmClaim(instanceId); });
      }
    });
    droppedGmClaim = { instanceId, stop };
    return;
  }
  void recoverGmClaimInFlight();
}

function applyCommandResult(
  command: PendingCommand,
  result: unknown,
  /** The session shown when the request left: its reply is dropped if another is shown now (#461). */
  sent: GameSession | null,
  checkpoint?: SessionAuthorityCheckpoint,
  allowConnecting = false,
  claimContext?: GmClaimApplyContext,
): void {
  const authorityCurrent = isCleanupCommand(command) || authorityCheckpointIsCurrent(checkpoint, allowConnecting);
  if (!authorityCurrent && !canApplyGmClaimAfterServerHydration(command, result, checkpoint, claimContext)) {
    if (command.kind === 'claimGmInstance') confirmDroppedGmClaim(command.payload.instanceId);
    return;
  }
  const store = useSessionStore.getState();
  if (
    (command.kind === 'authorFacilitatorRuleCall' || command.kind === 'setCandidatePlanCheckpoint' || command.kind === 'recordZealotryResponse' || command.kind === 'recordCivilUnrestResolution') &&
    !facilitatorRuleCallAuthorityCheckpointIsCurrent(
      command.payload.sessionId,
      command.payload.instanceId,
      checkpoint,
      allowConnecting,
    )
  ) return;
  if (command.kind === 'logoutGmAccess') {
    store.clearGmAccess();
    // A queued sign-out with no payload names no instance (risk review R2-N5).
    const releasedInstanceId = command.payload?.instanceId ?? null;
    if (releasedInstanceId !== null && store.gmInstance?.id === releasedInstanceId) {
      store.setGmInstance(null);
      store.setMode(null);
      store.setLastRoute('/roles');
    }
    return;
  }
  if (command.kind === 'claimGmInstance') {
    // A claim whose reply lands after GM access was signed out since the claim left installs nothing: the device
    // would show a GM console it cannot use (#672, review P17). The server keeps the claim. Only access going from set
    // to cleared drops it: a fresh sign-in meanwhile still has access, so its reply is installed (0.6.2 review N7).
    if (!claimContext) return;
    if (claimContext.gmAccessAuthenticatedAt !== null && store.gmAccessAuthenticatedAt === null) return;
    if (
      typeof result === 'object' && result !== null && 'instance' in result &&
      typeof result.instance === 'object' && result.instance !== null
    ) {
      store.setGmInstance(result.instance as GmInstance);
      if (store.me) store.setMe({ ...store.me, role: 'gm' });
    }
    return;
  }
  if (
    command.kind === 'releaseGmInstance' &&
    store.gmInstance?.id === command.payload.targetInstanceId
  ) {
    store.setGmInstance(null);
    store.setMode(null);
    store.setLastRoute('/roles');
  }
  if (
    command.kind === 'confirmSetup' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    const canonicalSetup = isCanonicalSessionSetup(reply.setup)
      ? {
        ...reply.setup,
        universalArbourEnabled: reply.setup.universalArbourEnabled === true,
        wolfCultEnabled: reply.setup.wolfCultEnabled === true,
      }
      : null;
    const canonicalRoleIds = canonicalSetup?.activeRoleIds ?? (
      Array.isArray(reply.activeRoleIds)
        ? reply.activeRoleIds.filter((roleId): roleId is string => typeof roleId === 'string')
        : undefined
    );
    const canonicalVesselIds = canonicalSetup?.activeVesselIds ?? (
      Array.isArray(reply.activeVesselIds)
        ? reply.activeVesselIds.filter((vesselId): vesselId is string => typeof vesselId === 'string')
        : undefined
    );
    const nextSession = {
      ...store.session,
      ...(reply.setupConfirmed === true ? { setupConfirmed: true } : {}),
      ...(typeof reply.chartSelectionLocked === 'boolean'
        ? { chartSelectionLocked: reply.chartSelectionLocked } : {}),
      ...(typeof reply.setupRevision === 'number' && Number.isSafeInteger(reply.setupRevision) && reply.setupRevision >= 0
        ? { setupRevision: reply.setupRevision } : {}),
      ...(canonicalSetup ? {
        setup: canonicalSetup,
        playerCount: canonicalSetup.playerCount,
        chartId: canonicalSetup.chartId,
        expansion: canonicalSetup.expansion,
        turnLimit: canonicalSetup.turnLimit,
        dioneEnabled: canonicalSetup.dioneEnabled,
        capybaraEnabled: canonicalSetup.capybaraEnabled,
        universalArbourEnabled: canonicalSetup.universalArbourEnabled === true,
        wolfCultEnabled: canonicalSetup.wolfCultEnabled === true,
      } : {}),
      ...(canonicalRoleIds ? { activeRoleIds: canonicalRoleIds } : {}),
      ...(canonicalVesselIds ? { activeVesselIds: canonicalVesselIds } : {}),
    } as GameSession;
    dispatchSessionEvent({ type: 'command-result', basis: sent, session: nextSession });
  }
  if (
    command.kind === 'fleeDestroyedShip' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    const nextRevision = reply.setupRevision;
    if (typeof nextRevision === 'number' && Number.isSafeInteger(nextRevision) && nextRevision >= 0) {
      dispatchSessionPatch(sent, { setupRevision: nextRevision });
    }
    const escapeState = reply.escapeState;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId &&
      reply.targetUid === store.me?.uid &&
      typeof escapeState === 'object' && escapeState !== null &&
      !Array.isArray(escapeState) &&
      (((escapeState as Record<string, unknown>).status === 'fled') ||
        (escapeState as Record<string, unknown>).status === 'pending') &&
      typeof (escapeState as Record<string, unknown>).shipId === 'string' &&
      typeof (escapeState as Record<string, unknown>).destructionEventId === 'string' &&
      Number.isSafeInteger((escapeState as Record<string, unknown>).revision) &&
      ((escapeState as Record<string, unknown>).revision as number) >= 1 &&
      store.me
    ) {
      store.setMe({
        ...store.me,
        escapeState: escapeState as NonNullable<Player['escapeState']>,
        activeConsoleRoleId: null,
        seatId: null,
      });
    }
  }
  if (
    (command.kind === 'claimSeat' || command.kind === 'releaseSeat') &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    const nextRevision = reply.setupRevision;
    if (typeof nextRevision === 'number' && Number.isSafeInteger(nextRevision) && nextRevision >= 0) {
      dispatchSessionPatch(sent, { setupRevision: nextRevision });
    }
    if (reply.seatId === command.payload.seatId) {
      const me = store.me;
      if (command.kind === 'claimSeat' && me && me.sessionId === command.payload.sessionId) {
        store.setMe({ ...me, seatId: command.payload.seatId });
      } else if (command.kind === 'releaseSeat' && me?.seatId === command.payload.seatId) {
        store.setMe({ ...me, seatId: null });
      }
      store.setSeats(store.seats.map((seat) => seat.id === command.payload.seatId
        ? {
          ...seat,
          status: command.kind === 'claimSeat' ? 'claimed' : 'open',
          holderUid: command.kind === 'claimSeat' && typeof reply.holderUid === 'string'
            ? reply.holderUid
            : command.kind === 'claimSeat' ? store.me?.uid ?? seat.holderUid : null,
          claimedAt: command.kind === 'claimSeat' ? seat.claimedAt : null,
        }
      : seat));
    }
  }
  if (
    (command.kind === 'assignRole' || command.kind === 'releaseRole') &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const nextRevision = (result as Record<string, unknown>).setupRevision;
    if (typeof nextRevision === 'number' && Number.isSafeInteger(nextRevision) && nextRevision >= 0) {
      dispatchSessionPatch(sent, { setupRevision: nextRevision });
    }
  }
  if (
    command.kind === 'setFacilitatorResponsibility' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    const nextRevision = reply.setupRevision;
    if (typeof nextRevision === 'number' && Number.isSafeInteger(nextRevision) && nextRevision >= 0) {
      dispatchSessionPatch(sent, { setupRevision: nextRevision });
    }
    if (Array.isArray(reply.responsibilities) && store.gmInstance?.id === command.payload.instanceId) {
      const responsibilities = reply.responsibilities.filter(
        (responsibility): responsibility is 'main' | 'assistant' =>
          responsibility === 'main' || responsibility === 'assistant',
      );
      store.setGmInstance({
        ...store.gmInstance,
        responsibilities,
        ...(responsibilities.length > 0 ? { responsibility: responsibilities[0] } : {}),
      });
    }
  }
  if (
    command.kind === 'deliverWolfCultIntelligence' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId &&
      typeof reply.recipientUid === 'string' && Number.isSafeInteger(reply.revision) &&
      (reply.revision as number) >= 1 && typeof reply.fortressCoordinate === 'string' &&
      typeof reply.suppliesCoordinate === 'string' && typeof reply.agentUid === 'string' &&
      typeof reply.codeWord === 'string' && reply.codeWord.trim().length > 0 &&
      reply.codeWord.length <= 80 && reply.label === 'WOLF INTEL'
    ) {
      store.setGmWolfCultIntelligence({
        sessionId: command.payload.sessionId,
        recipientUid: reply.recipientUid,
        revision: reply.revision as number,
        fortressCoordinate: reply.fortressCoordinate,
        suppliesCoordinate: reply.suppliesCoordinate,
        agentUid: reply.agentUid,
        codeWord: reply.codeWord,
        label: 'WOLF INTEL',
      } satisfies WolfCultIntelligence);
    }
  }
  if (
    command.kind === 'authorArbourVision' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId &&
      reply.recipientUid === command.payload.targetUid &&
      Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1 &&
      (reply.kind === 'location' || reply.kind === 'danger' || reply.kind === 'suspicion') &&
      typeof reply.text === 'string' && reply.text.length > 0 && reply.text.length <= 240 &&
      reply.label === 'FACILITATOR CALL'
    ) {
      store.setGmArbourVision({
        sessionId: command.payload.sessionId,
        recipientUid: command.payload.targetUid,
        revision: reply.revision as number,
        kind: reply.kind,
        text: reply.text,
        label: 'FACILITATOR CALL',
      } satisfies ArbourVision);
    }
  }
  if (command.kind === 'setCapybaraEnabled' && store.session?.id === command.payload.sessionId) {
    const enabled =
      typeof result === 'object' && result !== null && 'capybaraEnabled' in result &&
      typeof result.capybaraEnabled === 'boolean'
        ? result.capybaraEnabled
        : undefined;
    if (enabled !== undefined) {
      dispatchSessionPatch(sent, { capybaraEnabled: enabled });
    }
  }
  if (command.kind === 'setDioneEnabled' && store.session?.id === command.payload.sessionId) {
    const enabled =
      typeof result === 'object' && result !== null && 'dioneEnabled' in result &&
      typeof result.dioneEnabled === 'boolean'
        ? result.dioneEnabled
        : undefined;
    if (enabled !== undefined) {
      dispatchSessionPatch(sent, { dioneEnabled: enabled });
    }
  }
  if (command.kind === 'setPressEnabled' && store.session?.id === command.payload.sessionId) {
    const enabled =
      typeof result === 'object' && result !== null && 'pressEnabled' in result &&
      typeof result.pressEnabled === 'boolean'
        ? result.pressEnabled
        : undefined;
    const revision =
      typeof result === 'object' && result !== null && 'revision' in result &&
      typeof result.revision === 'number' && Number.isSafeInteger(result.revision) && result.revision >= 0
        ? result.revision
        : undefined;
    if (enabled !== undefined && revision !== undefined) {
      dispatchSessionPatch(sent, {
        pressEnabled: enabled,
        pressAvailabilityRevision: revision,
      });
      if (!enabled && store.me?.activeConsoleRoleId === 'press-officer') {
        store.setMe({ ...store.me, activeConsoleRoleId: null });
      }
    }
  }
  if (command.kind === 'setGmControlsLocked' && store.session?.id === command.payload.sessionId) {
    const locked =
      typeof result === 'object' && result !== null && 'gmControlsLocked' in result &&
      typeof result.gmControlsLocked === 'boolean'
        ? result.gmControlsLocked
        : undefined;
    if (locked !== undefined) {
      dispatchSessionPatch(sent, { gmControlsLocked: locked });
    }
  }
  if (command.kind === 'setDebriefMode' && store.session?.id === command.payload.sessionId) {
    const mode =
      typeof result === 'object' && result !== null && 'debriefMode' in result &&
      typeof result.debriefMode === 'object' && result.debriefMode !== null &&
      'active' in result.debriefMode && 'revision' in result.debriefMode &&
      typeof result.debriefMode.active === 'boolean' &&
      typeof result.debriefMode.revision === 'number' &&
      Number.isSafeInteger(result.debriefMode.revision) && result.debriefMode.revision >= 0
        ? { active: result.debriefMode.active, revision: result.debriefMode.revision }
        : undefined;
    if (mode) dispatchSessionPatch(sent, { debriefMode: mode });
  }
  if (
    (
      command.kind === 'setActiveRoleEnabled' ||
      command.kind === 'applyRolePreset' ||
      command.kind === 'setActiveRoleConfiguration'
    ) &&
    store.session?.id === command.payload.sessionId
  ) {
    const roleIds =
      typeof result === 'object' && result !== null && 'activeRoleIds' in result &&
      Array.isArray(result.activeRoleIds)
        ? result.activeRoleIds.filter((roleId): roleId is string => typeof roleId === 'string')
        : undefined;
    if (roleIds) dispatchSessionPatch(sent, { activeRoleIds: roleIds });
  }
  if (command.kind === 'popShipConfetti' && store.session?.id === command.payload.sessionId) {
    if (
      typeof result === 'object' && result !== null && 'status' in result &&
      result.status === 'awaiting-officer'
    ) return;
    if (command.payload.shipId === 'snn-press-shuttle') return;
    const used = store.session.confettiUsedShipIds ?? [];
    if (!used.includes(command.payload.shipId)) {
      dispatchSessionPatch(sent, {
        confettiUsedShipIds: [...used, command.payload.shipId],
      });
    }
  }
  if (
    command.kind === 'authorFacilitatorRuleCall' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId &&
      typeof reply.callId === 'string' && reply.callId === command.payload.requestId &&
      Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1 &&
      typeof reply.ambiguity === 'string' && reply.ambiguity.length > 0 && reply.ambiguity.length <= 240 &&
      typeof reply.source === 'string' && reply.source.length > 0 && reply.source.length <= 240 &&
      typeof reply.decision === 'string' && reply.decision.length > 0 && reply.decision.length <= 500 &&
      (reply.audience === 'gm-only' || reply.audience === 'selected-player') &&
      typeof reply.actorUid === 'string' && typeof reply.createdAt === 'string' &&
      reply.label === 'FACILITATOR RULE CALL'
    ) {
      store.setGmFacilitatorRuleCall({
        sessionId: command.payload.sessionId,
        callId: reply.callId,
        revision: reply.revision as number,
        ambiguity: reply.ambiguity,
        source: reply.source,
        decision: reply.decision,
        audience: reply.audience,
        ...(typeof reply.recipientUid === 'string' ? { recipientUid: reply.recipientUid } : {}),
        actorUid: reply.actorUid,
        createdAt: reply.createdAt,
        ...(typeof reply.supersedesCallId === 'string' ? { supersedesCallId: reply.supersedesCallId } : {}),
        label: 'FACILITATOR RULE CALL',
      } satisfies FacilitatorRuleCall);
    }
  }
  if (
    command.kind === 'setCandidatePlanCheckpoint' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId && reply.cycle === 6 &&
      reply.planExists === command.payload.planExists &&
      typeof reply.checkedAt === 'string' &&
      new Date(reply.checkedAt).toISOString() === reply.checkedAt &&
      Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1
    ) {
      dispatchSessionPatch(sent, {
        candidatePlanCheckpoint: {
          cycle: 6,
          planExists: command.payload.planExists,
          checkedAt: reply.checkedAt,
        },
      });
    }
  }
  if (
    command.kind === 'recordZealotryResponse' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    const actions = Array.isArray(reply.actions) && reply.actions.every((action) =>
      action === 'leave' || action === 'pressure' || action === 'investigate' || action === 'arrest')
      ? reply.actions as ZealotryResponseAction[] : null;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId && reply.crisisId === command.payload.crisisId &&
      Number.isSafeInteger(reply.crisisRevision) && reply.crisisRevision === command.payload.expectedRevision &&
      Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1 && actions &&
      typeof reply.rationale === 'string' && reply.rationale.length <= 2000 &&
      (!('customResponse' in reply) || typeof reply.customResponse === 'string') &&
      (reply.loyaltyCensusRevision === null ||
        (typeof reply.loyaltyCensusRevision === 'number' && Number.isSafeInteger(reply.loyaltyCensusRevision) && reply.loyaltyCensusRevision >= 0)) &&
      reply.label === 'ZEALOTRY RESPONSE'
    ) {
      useSessionStore.getState().setGmZealotryResponse({
        sessionId: command.payload.sessionId,
        crisisId: command.payload.crisisId,
        crisisRevision: reply.crisisRevision as number,
        state: 'debated',
        revision: reply.revision as number,
        actions,
        ...(typeof reply.customResponse === 'string' ? { customResponse: reply.customResponse } : {}),
        rationale: reply.rationale,
        loyaltyCensusRevision: reply.loyaltyCensusRevision as number | null,
      });
    }
  }
  if (
    command.kind === 'recordCivilUnrestResolution' &&
    store.session?.id === command.payload.sessionId &&
    typeof result === 'object' && result !== null
  ) {
    const reply = result as Record<string, unknown>;
    const links = Array.isArray(reply.grievanceRevisions) && reply.grievanceRevisions.length === 5 &&
      reply.grievanceRevisions.every((entry, index) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return false;
        const item = entry as Record<string, unknown>;
        const shipId = (['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'] as const)[index];
        return item.shipId === shipId && (item.revision === null ||
          (Number.isSafeInteger(item.revision) && (item.revision as number) >= 1));
      }) ? reply.grievanceRevisions as CivilUnrestResolution['grievanceRevisions'] : null;
    if (
      (reply.status === 'committed' || reply.status === 'replayed') &&
      reply.sessionId === command.payload.sessionId && reply.crisisId === command.payload.crisisId &&
      Number.isSafeInteger(reply.crisisRevision) && reply.crisisRevision === command.payload.expectedRevision &&
      Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1 &&
      typeof reply.presidentResponse === 'string' && reply.presidentResponse.length > 0 && reply.presidentResponse.length <= 1000 &&
      typeof reply.consequence === 'string' && reply.consequence.length > 0 && reply.consequence.length <= 1000 &&
      typeof reply.rationale === 'string' && reply.rationale.length <= 2000 && links &&
      reply.recordedBy === 'facilitator' && reply.label === 'CIVIL UNREST RESOLUTION'
    ) {
      store.setGmCivilUnrestResolution({
        sessionId: command.payload.sessionId,
        crisisId: command.payload.crisisId,
        crisisRevision: reply.crisisRevision as number,
        state: 'debated',
        revision: reply.revision as number,
        presidentResponse: reply.presidentResponse,
        consequence: reply.consequence,
        rationale: reply.rationale,
        grievanceRevisions: links,
        recordedBy: 'facilitator',
      });
    }
  }
}

async function sendOrQueue(
  command: PendingCommand,
  onResult?: (result: unknown) => void,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  const cleanupCommand = isCleanupCommand(command);
  if (!cleanupCommand) requireFreshSessionAuthority();
  if (!window.navigator.onLine || store.connection === 'offline') {
    queue(command);
    store.setConnection('offline');
    return 'queued';
  }
  try {
    const checkpoint = cleanupCommand
      ? undefined
      : commandAuthorityCheckpoint(command, store);
    const claimContext = gmClaimApplyContext(command, store);
    const requestUid = sessionAuthorityUid(store);
    await ensureSignedIn();
    const sent = useSessionStore.getState().session;
    const result = await executeCommand(command);
    onResult?.(result);
    if (isStaleAuthorityReply(command, result)) {
      if (stillShowsRequestIdentity(command, requestUid)) recordStaleAuthorityReply();
      return 'stale';
    }
    applyCommandResult(command, result, sent, checkpoint, false, claimContext);
    if (
      command.kind === 'popShipConfetti' && typeof result === 'object' && result !== null &&
      'status' in result && result.status === 'awaiting-officer'
    ) return 'awaiting-officer';
    return 'applied';
  } catch (cause) {
    if (isTransientCommandError(cause)) {
      if (cleanupCommand || isReplaySafeCommand(command)) {
        if (cleanupCommand) queue(command);
        else queueFromServerAuthority(command);
      } else {
        // Never persist an ambiguous irreversible mutation without a server
        // receipt identity: replaying it after a lost ACK could target a
        // renewed browser or apply the action twice.
        recordAmbiguousCommand();
        store.setConnection('offline');
        throw new ClientGuardError(SAFE_AMBIGUOUS_COMMAND_MESSAGE);
      }
      store.setConnection('offline');
      return 'queued';
    }
    store.setCommunicationError(interception(cause));
    throw cause;
  }
}

/** What an expired queued action is called in its notice (#461 story 17). */
const QUEUED_COMMAND_LABELS: Readonly<Record<PendingCommand['kind'], string>> = {
  claimGmInstance: 'GM claim',
  kickGmInstance: 'GM device removal',
  releaseGmInstance: 'GM release',
  kickPlayer: 'player removal',
  logoutGmAccess: 'GM access logout',
  disconnectFromSession: 'disconnect',
  fleeDestroyedShip: 'escape from a destroyed ship',
  setCapybaraEnabled: 'Capybara setting',
  setDioneEnabled: 'Dione setting',
  setPressEnabled: 'Press setting',
  setGmControlsLocked: 'GM controls lock',
  setDebriefMode: 'debrief setting',
  setActiveRoleEnabled: 'role setting',
  applyRolePreset: 'role preset',
  setActiveRoleConfiguration: 'role configuration',
  confirmSetup: 'setup confirmation',
  setFacilitatorResponsibility: 'facilitator lane change',
  setFacilitatorCensusNote: 'census note',
  deliverWolfCultIntelligence: 'Wolf Cult intelligence',
  authorArbourVision: 'Arbour vision',
  authorFacilitatorRuleCall: 'rule call',
  setCandidatePlanCheckpoint: 'candidate plan checkpoint',
  transitionCrisis: 'crisis change',
  setDiseaseQuarantine: 'quarantine change',
  admitVoyage33: 'Voyage 33 admission',
  recordZealotryResponse: 'zealotry response',
  submitCivilUnrestGrievance: 'Civil Unrest grievance',
  recordCivilUnrestResolution: 'Civil Unrest resolution',
  claimSeat: 'station claim',
  releaseSeat: 'station release',
  assignRole: 'role assignment',
  releaseRole: 'role release',
  popShipConfetti: 'celebration',
};

/**
 * Report a queued command that was not sent or was refused. The reselect
 * instruction drives the station chooser redirect and guards a stale route
 * from reclaiming the old station, so it is never replaced; the problem is
 * marked on it instead.
 */
function reportQueuedCommandProblem(command: PendingCommand, report: () => void): void {
  if (!useSessionStore.getState().markQueuedCommandNotCompleted(command.createdAt)) report();
}

/**
 * A queued command may be replayed only from current server freshness. The
 * session listeners can briefly report a cached snapshot after a reconnect,
 * which marks the connection offline; that is a reason to wait, never to drop
 * the command.
 */
function outboxMayReplay(): boolean {
  const state = useSessionStore.getState();
  return window.navigator.onLine && state.connection !== 'offline' &&
    state.sessionSnapshotFreshness === 'server';
}

/**
 * An expired queued action whose typed text has a natural form draft goes back
 * to that draft for the same session and member, never sent (#461 story 16).
 * Returns the notice sentence that says so, or null when it has no draft.
 */
function returnExpiredCommandToDraft(command: PendingCommand): string | null {
  const uid = useSessionStore.getState().me?.uid;
  if (!uid) return null;
  const returned = (form: string) =>
    `Its text is back in the ${form}; review the live state and send it again if it is still needed.`;
  switch (command.kind) {
    case 'submitCivilUnrestGrievance': {
      const { sessionId, crisisId, affectedShipId, text, visibility } = command.payload;
      if (typeof affectedShipId !== 'string' || typeof text !== 'string' || text.length === 0) return null;
      writeSessionDraft(civilUnrestGrievanceDraft(sessionId, uid, crisisId, affectedShipId), { text, visibility });
      return returned('grievance form');
    }
    // #620 (from #616): the facilitator's queued text commands return to their own forms.
    case 'setFacilitatorCensusNote': {
      const { sessionId, targetUid, note } = command.payload;
      if (note.length === 0) return null;
      writeSessionDraft(facilitatorTextDraft(sessionId, uid, `census-note:${targetUid}`), { note });
      return returned('census note form');
    }
    case 'authorFacilitatorRuleCall': {
      const { sessionId, ambiguity, source, decision, audience, recipientUid } = command.payload;
      writeSessionDraft(facilitatorTextDraft(sessionId, uid, 'rule-call'), {
        ambiguity, source, decision, audience, ...(recipientUid ? { recipientUid } : {}),
      });
      return returned('rule call form');
    }
    case 'deliverWolfCultIntelligence': {
      const { sessionId, fortressCoordinate, suppliesCoordinate, agentUid, codeWord } = command.payload;
      writeSessionDraft(facilitatorTextDraft(sessionId, uid, 'wolf-cult-intelligence'),
        { fortressCoordinate, suppliesCoordinate, agentUid, codeWord });
      return returned('Wolf Cult intelligence form');
    }
    case 'authorArbourVision': {
      const { sessionId, targetUid, kind, text } = command.payload;
      writeSessionDraft(facilitatorTextDraft(sessionId, uid, 'arbour-vision'), { targetUid, kind, text });
      return returned('Arbour vision form');
    }
    default:
      return null;
  }
}

let outboxFlushInFlight: Promise<boolean> | null = null;
let stopDeferredOutboxFlush: (() => void) | null = null;

/**
 * Resume the outbox once the same member's session is live and server-fresh
 * again. Only a connect attempt that received a resume reply defers a flush.
 */
function flushOutboxWhenFresh(sessionId: string, uid: string): void {
  if (stopDeferredOutboxFlush) return;
  const stop = () => {
    unsubscribe();
    if (stopDeferredOutboxFlush === stop) stopDeferredOutboxFlush = null;
  };
  const unsubscribe = useSessionStore.subscribe((state) => {
    if (state.session?.id !== sessionId || state.me?.uid !== uid || state.pendingCommands.length === 0) {
      stop();
      return;
    }
    if (!window.navigator.onLine || !selectHasLiveServerSnapshot(state)) return;
    stop();
    queueMicrotask(() => {
      void flushPendingCommands().then((flushed) => {
        if (!flushed) useSessionStore.getState().setConnection('offline');
      }, () => undefined);
    });
  });
  stopDeferredOutboxFlush = stop;
}

/** One flush at a time: an overlapping reconnect must not send or drop an in-flight command again. */
function flushPendingCommands(): Promise<boolean> {
  outboxFlushInFlight ??= flushPendingCommandsOnce().finally(() => { outboxFlushInFlight = null; });
  return outboxFlushInFlight;
}

async function flushPendingCommandsOnce(): Promise<boolean> {
  const store = useSessionStore.getState();
  let deferred = false;
  for (const command of [...store.pendingCommands]) {
    const createdAt = Date.parse(command.createdAt);
    const now = Date.now();
    if (
      command.kind !== 'logoutGmAccess' &&
      (!Number.isFinite(createdAt) || createdAt > now ||
        queuedCommandWaitEnd(createdAt, now) - createdAt > COMMAND_RECONNECT_WINDOW_MS)
    ) {
      store.removeCommand(command.id);
      const returnedToDraft = returnExpiredCommandToDraft(command);
      reportQueuedCommandProblem(command, () => store.setCommunicationError({
        code: 'Wolf Intercepted Request Timeout',
        message: `Your queued ${QUEUED_COMMAND_LABELS[command.kind]} expired before the connection returned and was not sent. ${
          returnedToDraft ?? 'Review the live state and enter it again if it is still needed.'}`,
      }));
      continue;
    }
    if (!isCleanupCommand(command) && command.queuedWithServerAuthority !== true) {
      store.removeCommand(command.id);
      reportQueuedCommandProblem(command, recordStaleAuthorityReply);
      continue;
    }
    if (!isCleanupCommand(command) && !isReplaySafeCommand(command)) {
      store.removeCommand(command.id);
      reportQueuedCommandProblem(command, recordAmbiguousCommand);
      continue;
    }
    if (!isCleanupCommand(command) && !outboxMayReplay()) {
      // Kept queued and unsent; replayed when the live server snapshot returns.
      // Everything queued after it waits too, so nothing overtakes it (#461).
      deferred = true;
      break;
    }
    // A receipt-backed command is replayed even after a station loss: the
    // server re-authorizes it against the current roster, and a refused
    // replay writes nothing.
    try {
      const checkpoint = isCleanupCommand(command)
        ? undefined
        : commandAuthorityCheckpoint(command, store);
      const claimContext = gmClaimApplyContext(command, useSessionStore.getState());
      const requestUid = sessionAuthorityUid(useSessionStore.getState());
      const sent = useSessionStore.getState().session;
      const result = await executeCommand(command);
      if (isStaleAuthorityReply(command, result)) {
        if (stillShowsRequestIdentity(command, requestUid)) reportQueuedCommandProblem(command, recordStaleAuthorityReply);
      } else applyCommandResult(command, result, sent, checkpoint, true, claimContext);
      store.removeCommand(command.id);
    } catch (cause) {
      if (isTransientCommandError(cause)) return false;
      store.removeCommand(command.id);
      reportQueuedCommandProblem(command, () => store.setCommunicationError(interception(cause)));
    }
  }
  if (deferred) {
    const { session, me } = useSessionStore.getState();
    if (session && me) flushOutboxWhenFresh(session.id, me.uid);
  }
  return true;
}

/**
 * Apply a join/resume reply. Returns false when it is for another identity,
 * 'accepted' when the shared authority cursor accepted it as current server
 * state, and 'stale' when it matched but an equal or newer snapshot was already
 * held.
 */
function applySession(
  reply: SessionReply,
  expectedDisplayedSessionId: string | null,
): 'accepted' | 'stale' | false {
  const store = useSessionStore.getState();
  const displayedSessionId = store.session?.id ?? null;
  if (
    reply.player.sessionId !== reply.session.id ||
    displayedSessionId !== expectedDisplayedSessionId ||
    (expectedDisplayedSessionId !== null && reply.session.id !== expectedDisplayedSessionId)
  ) return false;
  const shuttleManifest = normalizeShuttleManifest(
    reply.session.shuttleDockings,
    reply.session.shuttleVisitLog,
    reply.session.activeRoleIds,
    reply.session.playerCount,
    Object.keys(reply.session.retainedShuttles ?? {}),
    reply.session.memberSessionScope !== undefined,
  );
  const acceptedSession: GameSession = {
    ...reply.session,
    shuttleDockings: shuttleManifest.dockings,
    shuttleVisitLog: shuttleManifest.visits,
    shipActionClosures: parseShipActionClosures(reply.session.shipActionClosures),
    pressEnabled: reply.session.pressEnabled !== false,
    pressClaimed: reply.session.pressClaimed === true,
    pressAvailabilityRevision:
      Number.isSafeInteger(reply.session.pressAvailabilityRevision) &&
      (reply.session.pressAvailabilityRevision as number) >= 0
        ? reply.session.pressAvailabilityRevision as number
        : 0,
    ...(reply.session.pressDispatch === undefined
      ? {}
      : { pressDispatch: normalizePressDispatch(reply.session.pressDispatch) }),
  };
  const acceptedByAuthority = acceptCallableSessionAuthority(acceptedSession, reply.player.uid);
  if (acceptedByAuthority) {
    // Closed history is read-only: no facilitator claim survives closure, so
    // reconnect never tries to reclaim a GM instance for it.
    if (acceptedSession.phase === 'closed' && store.gmInstance?.sessionId === acceptedSession.id) {
      store.setGmInstance(null);
    }
    dispatchSessionEvent({ type: 'resume-result', session: acceptedSession, player: reply.player });
    // A resume/join reply is server authority, unlike the persisted snapshot it
    // replaces. A reply rejected by the shared authority cursor must not
    // promote cached state or make an older queued mutation eligible.
    store.setSessionSnapshotFreshness('server');
    if (reply.stationSelectionRequired === true) {
      clearPrivateStationState();
      useSessionStore.getState().setCommunicationError(stationSelectionNotice());
    }
  }
  return acceptedByAuthority ? 'accepted' : 'stale';
}

/**
 * Establish the Firebase half of the connection. Called as the app mounts and
 * retried while offline; the status light is red until this resolves and red
 * again if it throws.
 */
export async function connect(): Promise<void> {
  await connectWithRetryPolicy(false);
}

export interface ConnectAttemptOptions {
  /**
   * Called when this attempt's resume reply for the remembered session was
   * accepted as current server state and its outbox flush did not stop on a
   * transport failure. The listeners may still report a cached snapshot for a
   * moment, but the resume itself is no longer outstanding.
   */
  readonly onResumeAccepted?: () => void;
  /**
   * Called when this attempt for a remembered session failed, or its resume
   * went unanswered for `RESUME_REPLY_WAIT_MS`, so the resume is still
   * outstanding even if the listeners have already returned the view live
   * (#666 S3). Only an accepted resume reclaims the seat and releases the
   * outbox. `'unanswered'` means the call was abandoned and may still be open
   * on the server, so the app backs its retry off; `'failed'` leaves no call
   * open.
   */
  readonly onResumeUnresolved?: (reason: ResumeUnresolvedReason) => void;
  /**
   * Called when this attempt failed because the resume is held for a rate limit, with the hold's retry time in epoch
   * milliseconds, so the app can send the reclaiming resume at that time rather than at its next paced retry, when the
   * wait notice ends (#692).
   */
  readonly onRateLimitHold?: (retryAtMs: number) => void;
}

/**
 * How long a connect attempt waits for its resume reply before it gives up
 * on it (#666 S3). The SDK's own deadline is 70 s, and while a resume is out
 * the app starts no other, the outbox waits and a held "Reconnecting" view
 * stays held. The member feed gives a stalled read the same 15 s.
 */
export const RESUME_REPLY_WAIT_MS = 15_000;

export type ResumeUnresolvedReason = 'failed' | 'unanswered';

/** The resume reply did not arrive within `RESUME_REPLY_WAIT_MS`. */
class ResumeUnansweredError extends Error {
  constructor() {
    super('The server did not answer the resume in time.');
    this.name = 'ResumeUnansweredError';
  }
}

/** App-driven retry triggers honor a server retryAfterSeconds for the same session and Firebase UID. */
export async function connectAutomatically({
  onResumeAccepted,
  onResumeUnresolved,
  onRateLimitHold,
}: ConnectAttemptOptions = {}): Promise<void> {
  // Closed history the server already returned owes no resume. The App's retry tick skips it; a return to the tab, an
  // `online` event and the version monitor start attempts outside that tick, so the same check is made here (B7).
  const shown = useSessionStore.getState();
  if (shown.session?.phase === 'closed' && shown.sessionSnapshotFreshness === 'server') return;
  const outcome = await connectWithRetryPolicy(true);
  if (outcome === 'accepted') onResumeAccepted?.();
  else if (outcome === 'failed' || outcome === 'unanswered') onResumeUnresolved?.(outcome);
  const hold = resumeRateLimitHold();
  const sessionId = useSessionStore.getState().session?.id;
  const uid = auth().currentUser?.uid;
  if (outcome === 'failed' && hold && sessionId && uid && rateLimitHoldMatches(hold, sessionId, uid) &&
      Date.now() < hold.retryAtMs) onRateLimitHold?.(hold.retryAtMs);
}

type ConnectOutcome = 'accepted' | ResumeUnresolvedReason | 'ended';

async function connectWithRetryPolicy(respectRateLimitWait: boolean): Promise<ConnectOutcome> {
  const requestGeneration = ++latestConnectAttemptGeneration;
  let attemptedSessionId: string | undefined;
  let attemptedUid: string | undefined;
  let resumeAccepted = false;
  // Only a refused resume holds the resume (#692 review N3): the limiter's budgets are per callable.
  let resumeRefused = false;
  let markedConnecting = false;
  try {
    if (!window.navigator.onLine) {
      throw new ClientGuardError('Browser is offline.');
    }
    await ensureSignedIn();
    const store = useSessionStore.getState();
    attemptedSessionId = store.session?.id;
    attemptedUid = auth().currentUser?.uid;
    const hold = resumeRateLimitHold();
    if (
      respectRateLimitWait && attemptedSessionId && attemptedUid && hold &&
      rateLimitHoldMatches(hold, attemptedSessionId, attemptedUid) && Date.now() < hold.retryAtMs
    ) {
      // As the refusal itself (#666 S3): listeners that heard from the server
      // keep a live view live while the hold is waited out (#692).
      if (!selectHasLiveServerSnapshot(store)) store.setConnection('offline');
      // Closed history the server already returned owes no resume, so a tab return or an `online` event, which start
      // an attempt outside the App's retry tick, does not say the console will reconnect (review N10).
      if (!(store.session?.phase === 'closed' && store.sessionSnapshotFreshness === 'server')) {
        setConnectRateLimitWait(hold);
      }
      // The resume is still owed: the App keeps retrying at its pace and the
      // first retry after the hold reclaims the seat.
      return 'failed';
    }
    if (store.gmInstance && store.gmInstance.uid === attemptedUid &&
        store.gmInstance.sessionId === store.session?.id) {
      store.setGmRecoveryPending(true);
    }
    // A return to the tab on a live view is still a full, unverified resume,
    // but the view it resumes was live: say so, so the console can hold that
    // view instead of tearing it down (#666). An attempt that starts while
    // another is connecting changes nothing (`setConnection` keeps the state).
    const beforeAttempt = useSessionStore.getState();
    store.setConnection('connecting', {
      resumingLiveView: beforeAttempt.session !== null && selectHasLiveServerSnapshot(beforeAttempt),
    });
    markedConnecting = true;
    const rememberedSession = store.session;
    if (rememberedSession) {
      // The persisted projection is useful for the first render, but every
      // reconnect starts stale until this attempt accepts a server reply.
      // Clearing the previous `server` marker prevents a rejected stale reply
      // from inheriting authority from an earlier connection.
      store.setSessionSnapshotFreshness('cache');
      try {
        const resumed = await resumeRememberedSessionWithin(rememberedSession.id, RESUME_REPLY_WAIT_MS);
        if (!resumed && useSessionStore.getState().session?.id === rememberedSession.id) {
          throw new ClientGuardError('The server returned a mismatched session identity.');
        }
        resumeAccepted = resumed === 'accepted';
        if (resumed && attemptedUid) {
          clearConnectRateLimitAfterAuthority(rememberedSession.id, attemptedUid, requestGeneration);
        }
      } catch (cause) {
        if (!TERMINAL_RESUME_ERRORS.has(errorCode(cause) ?? '')) {
          resumeRefused = true;
          throw cause;
        }
        // A denied resume belongs to the session it requested. The player may
        // have left and joined another session while that request was pending.
        if (useSessionStore.getState().session?.id === rememberedSession.id) {
          store.disconnect();
        }
      }
    }
    if (!await flushPendingCommands()) {
      store.setConnection('offline');
      return 'ended';
    }
    if (useSessionStore.getState().gmInstance) {
      try {
        await reconcileGmAuthority();
      } catch (cause) {
        // A rate-limited list holds only the list and the GM console's recovery, not this accepted resume (N3).
        if (!isTransientCommandError(cause) && !isRateLimitedCommandError(cause)) throw cause;
      }
    } else if (useSessionStore.getState().gmClaimInFlight) {
      await recoverGmClaimInFlight();
    }
    // A cached snapshot may have marked the local state offline while the
    // resume request was in flight. Only the still-connecting path may be
    // promoted here; an accepted server snapshot owns the live transition.
    const latest = useSessionStore.getState();
    if (latest.connection === 'connecting') {
      // A remembered session may still be visible from cache when a callable
      // reply is rejected by the shared authority cursor. Keep that state
      // renderable, but never promote it to live authority on the way out of
      // connect(). A session-less landing page has no snapshot to authorize.
      if (latest.session && latest.sessionSnapshotFreshness !== 'server') {
        latest.setConnection('offline');
      } else {
        latest.setConnection('live');
      }
    }
    return resumeAccepted ? 'accepted' : 'ended';
  } catch (cause) {
    if (requestGeneration !== latestConnectAttemptGeneration) return 'ended';
    const store = useSessionStore.getState();
    // The listeners may have heard from the server and returned the view live
    // and server-fresh while this resume was out (#666 S3). That view is
    // current; a resume that failed or went unanswered does not make it
    // offline. The caller keeps the resume outstanding instead.
    if (!(markedConnecting && selectHasLiveServerSnapshot(store))) store.setConnection('offline');
    if (
      resumeRefused && isRateLimitedCommandError(cause) &&
      rememberConnectRateLimit(attemptedSessionId, attemptedUid, requestGeneration, cause) &&
      // The hold is recorded either way; the reselect instruction, which never clears by itself, stays (review N9).
      // On a view that is not live, the instruction counts the wait down from the store's hold instead (N8).
      store.communicationError?.kind !== 'station-selection-required'
    ) {
      const recorded = resumeRateLimitHold();
      if (recorded) store.setCommunicationError(resumeWaitNotice(cause, recorded.retryAtMs));
    }
    if (attemptedSessionId === undefined) return 'ended';
    return cause instanceof ResumeUnansweredError ? 'unanswered' : 'failed';
  }
}

export async function createSession(name?: string, options: CreateSessionOptions = {}): Promise<void> {
  const expectedDisplayedSessionId = useSessionStore.getState().session?.id ?? null;
  if (expectedDisplayedSessionId !== null) {
    throw new ClientGuardError('Disconnect from the current session first.');
  }
  await ensureSignedIn();
  const call = commandCallable<{
    name?: string;
    joinCodeVersion: 2;
    requestId: string;
  } & CreateSessionOptions, SessionReply>('createSession',
  );
  const reply = await call({
    ...(name === undefined ? {} : { name }),
    joinCodeVersion: 2,
    requestId: commandId(),
    ...options,
  });
  applySession(reply.data, expectedDisplayedSessionId);
}

async function sendCounterChange(
  name: 'adjustShipResource' | 'adjustShipUnrest' | 'dismissUnrestAlert' | 'adjustShipPopulation' | 'dismissPopulationAlert',
  payload: Record<string, string | number | undefined>,
): Promise<void> {
  requireFreshSessionAuthority();
  try {
    const store = useSessionStore.getState();
    const shipId = typeof payload.shipId === 'string' ? payload.shipId : undefined;
    const stablePayload = {
      ...payload,
      requestId: typeof payload.requestId === 'string' ? payload.requestId : commandId(),
      ...(payload.expectedRevision === undefined && shipId
        ? { expectedRevision: store.session?.vesselActionRevisions?.[shipId] ?? 0 }
        : {}),
    };
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>(name);
    await call(stablePayload);
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
  }
}

export type ShipCounterBatchTarget =
  | { readonly counter: 'resource'; readonly resourceId: ResourceId }
  | { readonly counter: 'unrest' | 'population' };

export interface ShipCounterBatchResult extends Partial<VesselActionEnvelope> {
  readonly amount: number;
  readonly alertRaised: boolean;
  readonly revision: number;
  readonly status?: 'stale';
  readonly currentRevision?: number;
  readonly retryBlockedByAlert?: boolean;
}

interface CounterBatchReplyContext {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly shipId: string;
  readonly counter: ShipCounterBatchTarget['counter'];
  readonly resourceId?: ResourceId;
  readonly requestId: string;
  readonly actorUid: string;
  readonly expectedRevision: number;
  readonly steps: readonly CounterStep[];
}

function counterBatchReply(value: unknown, expected: CounterBatchReplyContext): ShipCounterBatchResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const phase = sessionPhase(raw.phase);
  const revision = raw.revision;
  if (raw.sessionId !== expected.sessionId || raw.instanceId !== expected.instanceId ||
      raw.shipId !== expected.shipId || raw.counter !== expected.counter ||
      (expected.counter === 'resource'
        ? raw.resourceId !== expected.resourceId
        : Object.prototype.hasOwnProperty.call(raw, 'resourceId')) ||
      raw.requestId !== expected.requestId || raw.expectedRevision !== expected.expectedRevision ||
      raw.idempotencyKey !== expected.requestId || raw.actorUid !== expected.actorUid ||
      raw.vesselId !== expected.shipId || !Number.isSafeInteger(raw.amount) ||
      (raw.amount as number) < 0 || typeof raw.alertRaised !== 'boolean' ||
      !Number.isSafeInteger(revision) || (revision as number) < 0 ||
      !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 0 || phase === undefined ||
      !(typeof raw.actorRoleId === 'string' || raw.actorRoleId === null) ||
      typeof raw.auditId !== 'string' || raw.auditId.length === 0) return null;

  if (raw.status === 'stale') {
    if (raw.alertRaised !== false || typeof raw.retryBlockedByAlert !== 'boolean' ||
        raw.currentRevision !== revision ||
        !Number.isSafeInteger(raw.currentRevision) ||
        (raw.currentRevision as number) <= expected.expectedRevision ||
        Object.prototype.hasOwnProperty.call(raw, 'appliedSteps')) return null;
    return {
      status: 'stale', amount: raw.amount as number, alertRaised: false,
      retryBlockedByAlert: raw.retryBlockedByAlert,
      currentRevision: raw.currentRevision as number,
      revision: revision as number,
      idempotencyKey: expected.requestId,
      auditId: raw.auditId,
      actorUid: expected.actorUid,
      actorRoleId: raw.actorRoleId,
      vesselId: expected.shipId,
      turn: raw.turn as number,
      phase,
    };
  }

  if (raw.status !== undefined || revision !== expected.expectedRevision + 1 ||
      !Array.isArray(raw.appliedSteps) || raw.appliedSteps.length === 0 ||
      raw.appliedSteps.length > expected.steps.length ||
      raw.appliedSteps.some((step, index) => step !== expected.steps[index]) ||
      (!raw.alertRaised && raw.appliedSteps.length !== expected.steps.length)) return null;
  return {
    amount: raw.amount as number,
    alertRaised: raw.alertRaised,
    revision: revision as number,
    idempotencyKey: expected.requestId,
    auditId: raw.auditId,
    actorUid: expected.actorUid,
    actorRoleId: raw.actorRoleId,
    vesselId: expected.shipId,
    turn: raw.turn as number,
    phase,
  };
}

/**
 * Send a short, ordered GM counter run. This only patches local view state
 * after the callable confirms the authoritative amount.
 */
export async function applyShipCounterSteps(
  shipId: string,
  target: ShipCounterBatchTarget,
  steps: readonly CounterStep[],
  /** #620: the facilitator's own public note for the ruled ship's crew. */
  publicNote?: string,
): Promise<ShipCounterBatchResult | null> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'gm' || !store.gmInstance ||
      store.gmInstance.sessionId !== store.session.id || store.gmInstance.uid !== store.me.uid) {
    throw new ClientGuardError('An active GM instance is required.');
  }
  requireFreshSessionAuthority();
  const sessionId = store.session.id;
  const instanceId = store.gmInstance.id;
  const actorUid = store.me.uid;
  const checkpoint = sessionAuthorityCheckpoint(
    sessionId,
    actorUid,
  );
  const expectedRevision = store.session.vesselActionRevisions?.[shipId] ?? 0;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new ClientGuardError('The current ship counter revision is invalid.');
  }
  const payload = {
    sessionId,
    instanceId,
    shipId,
    counter: target.counter,
    steps: [...steps],
    requestId: commandId(),
    expectedRevision,
    ...(target.counter === 'resource' ? { resourceId: target.resourceId } : {}),
    ...(publicNote?.trim() ? { publicNote: publicNote.trim() } : {}),
  };
  const expected: CounterBatchReplyContext = {
    sessionId, instanceId, shipId,
    counter: target.counter,
    ...(target.counter === 'resource' ? { resourceId: target.resourceId } : {}),
    requestId: payload.requestId,
    actorUid,
    expectedRevision,
    steps: payload.steps,
  };
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('applyShipCounterSteps');
    const reply = counterBatchReply((await call(payload)).data, expected);
    if (!reply) throw new ClientGuardError('The server returned an invalid counter amount.');

    const currentStore = useSessionStore.getState();
    const current = currentStore.session;
    if (!current || current.id !== sessionId || currentStore.me?.uid !== actorUid ||
        currentStore.me.role !== 'gm' || currentStore.gmInstance?.id !== instanceId ||
        currentStore.gmInstance.sessionId !== sessionId || currentStore.gmInstance.uid !== actorUid) return null;
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply.status === 'stale' ? reply : null;
    const currentRevision = current.vesselActionRevisions?.[shipId] ?? 0;
    if (!Number.isSafeInteger(currentRevision) || currentRevision < 0 || reply.revision <= currentRevision) {
      return reply;
    }
    if (target.counter === 'resource') {
      const inventory = current.shipResources?.[shipId];
      if (!inventory) return reply;
      dispatchSessionPatch(store.session, {
        shipResources: {
          ...current.shipResources,
          [shipId]: { ...inventory, [target.resourceId]: reply.amount },
        },
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          ...(reply.revision === undefined ? {} : { [shipId]: reply.revision }),
        },
      });
      return reply;
    }
    if (target.counter === 'unrest') {
      dispatchSessionPatch(store.session, {
        shipUnrest: { ...current.shipUnrest, [shipId]: reply.amount },
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          ...(reply.revision === undefined ? {} : { [shipId]: reply.revision }),
        },
      });
      return reply;
    }
    dispatchSessionPatch(store.session, {
      shipSurvivors: { ...current.shipSurvivors, [shipId]: reply.amount },
      vesselActionRevisions: {
        ...(current.vesselActionRevisions ?? {}),
        ...(reply.revision === undefined ? {} : { [shipId]: reply.revision }),
      },
    });
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    return null;
  }
}

/** GM-only active-game captain swap that resolves one ship's mutiny. */
export async function resolveShipMutiny(
  shipId: string,
  newCaptainUid: string | null,
  reduction: 1 | 2 | 3,
  expectedRevision: number,
  recoveryMode?: 'replacement-transfer' | 'crew-attestation',
  expectedEligibilityRevision?: number,
): Promise<{ status: 'committed' | 'replayed' | 'stale'; unrest?: number }> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'gm' || !store.gmInstance ||
      store.gmInstance.sessionId !== store.session.id || store.gmInstance.uid !== store.me.uid) {
    throw new ClientGuardError('An active GM instance is required.');
  }
  requireFreshSessionAuthority();
  const payload = {
    sessionId: store.session.id, instanceId: store.gmInstance.id,
    requestId: commandId(), shipId, newCaptainUid, reduction, expectedRevision,
    ...(recoveryMode ? { recoveryMode } : {}),
    ...(expectedEligibilityRevision === undefined ? {} : { expectedEligibilityRevision }),
  };
  await ensureSignedIn();
  const result = (await commandCallable<typeof payload, unknown>('resolveShipMutiny')(payload)).data;
  if (!result || typeof result !== 'object' || Array.isArray(result) ||
      !['committed', 'replayed', 'stale'].includes(String((result as Record<string, unknown>).status))) {
    throw new ClientGuardError('The server returned an invalid mutiny recovery result.');
  }
  const reply = result as Record<string, unknown>;
  return {
    status: reply.status as 'committed' | 'replayed' | 'stale',
    ...(typeof reply.unrest === 'number' ? { unrest: reply.unrest } : {}),
  };
}

export interface FighterWingCountResult extends Partial<VesselActionEnvelope> {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly wingId: string;
  readonly count?: number;
  readonly revision?: number;
  readonly currentRevision?: number;
  readonly capacity: number;
}

function fighterWingCountReply(
  value: unknown,
  expected: { readonly sessionId: string; readonly requestId: string; readonly wingId: string; readonly actorUid: string },
): FighterWingCountResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const status = raw.status;
  const capacity = raw.capacity;
  const count = raw.count;
  const revision = raw.revision;
  const currentRevision = raw.currentRevision;
  if ((status !== 'committed' && status !== 'replayed' && status !== 'stale') ||
    raw.sessionId !== expected.sessionId || raw.requestId !== expected.requestId ||
    raw.wingId !== expected.wingId || raw.actorUid !== expected.actorUid || raw.vesselId !== 'aegis' ||
    (capacity !== AEGIS_FIGHTER_WING_CAPACITY.standard && capacity !== AEGIS_FIGHTER_WING_CAPACITY.upgraded) ||
    typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > capacity ||
    typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
    (currentRevision !== undefined && (typeof currentRevision !== 'number' ||
      !Number.isSafeInteger(currentRevision) || currentRevision < 0))) return null;
  if (status === 'stale' && (typeof currentRevision !== 'number' || revision !== currentRevision ||
    raw.idempotencyKey !== expected.requestId || typeof raw.auditId !== 'string' || raw.auditId.length === 0)) {
    return null;
  }
  const phase = sessionPhase(raw.phase);
  const result: FighterWingCountResult = {
    status,
    wingId: expected.wingId,
    capacity,
    count,
    revision,
    ...(typeof currentRevision === 'number' ? { currentRevision } : {}),
    actorUid: expected.actorUid,
    ...(typeof raw.actorRoleId === 'string' || raw.actorRoleId === null ? { actorRoleId: raw.actorRoleId as string | null } : {}),
    vesselId: 'aegis',
    ...(typeof raw.turn === 'number' ? { turn: raw.turn } : {}),
    ...(phase === undefined ? {} : { phase }),
    ...(typeof raw.idempotencyKey === 'string' ? { idempotencyKey: raw.idempotencyKey } : {}),
    ...(typeof raw.auditId === 'string' ? { auditId: raw.auditId } : {}),
  };
  return result;
}

/** Send one revisioned GM correction and patch only the matching live session. */
export async function setFighterWingCount(
  wingId: string,
  count: number,
): Promise<FighterWingCountResult | null> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('An active GM instance is required.');
  requireFreshSessionAuthority();
  const sessionId = store.session.id;
  const instanceId = store.gmInstance.id;
  const actorUid = store.gmInstance.uid;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  const expectedRevision = store.session.fighterWingCounts?.[wingId]?.revision ?? 0;
  const payload = {
    sessionId,
    instanceId,
    requestId: commandId(),
    wingId,
    count,
    expectedRevision,
  };
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('setFighterWingCount');
    const reply = fighterWingCountReply((await call(payload)).data, {
      sessionId, requestId: payload.requestId, wingId, actorUid,
    });
    if (!reply) throw new ClientGuardError('The server returned an invalid fighter-wing count.');
    const latest = useSessionStore.getState();
    const current = latest.session;
    const gm = latest.gmInstance;
    const currentWingRevision = current?.fighterWingCounts?.[wingId]?.revision ?? 0;
    const stillSameGm = latest.me?.sessionId === sessionId && latest.me.role === 'gm' &&
      latest.me.uid === actorUid && gm?.id === instanceId &&
      gm.sessionId === sessionId && gm.uid === actorUid;
    if (reply.status === 'stale') {
      if (!current || current.id !== sessionId || !authorityCheckpointIsCurrent(checkpoint) ||
        !stillSameGm || reply.count === undefined || reply.currentRevision === undefined ||
        currentWingRevision >= reply.currentRevision) return reply;
      const aegisUpgrades = current.shipUpgrades?.aegis ?? [];
      const hasConstructionBay = aegisUpgrades.includes('construction-bay');
      const currentCapacity = hasConstructionBay
        ? AEGIS_FIGHTER_WING_CAPACITY.upgraded
        : AEGIS_FIGHTER_WING_CAPACITY.standard;
      const nextAegisUpgrades = reply.capacity === currentCapacity
        ? aegisUpgrades
        : reply.capacity === AEGIS_FIGHTER_WING_CAPACITY.upgraded
          ? [...aegisUpgrades, 'construction-bay']
          : aegisUpgrades.filter((upgrade) => upgrade !== 'construction-bay');
      dispatchSessionPatch(store.session, {
        fighterWingCounts: {
          ...current.fighterWingCounts,
          [wingId]: { count: reply.count, revision: reply.currentRevision },
        },
        ...(reply.capacity === currentCapacity ? {} : {
          shipUpgrades: { ...current.shipUpgrades, aegis: nextAegisUpgrades },
        }),
      });
      return reply;
    }
    if (!current || current.id !== sessionId || !authorityCheckpointIsCurrent(checkpoint) ||
      !stillSameGm || reply.count === undefined || reply.revision === undefined ||
      currentWingRevision >= reply.revision) return reply;
    dispatchSessionPatch(store.session, {
      fighterWingCounts: {
        ...current.fighterWingCounts,
        [wingId]: { count: reply.count, revision: reply.revision },
      },
    });
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    return null;
  }
}

export interface FighterBuildResult extends Partial<VesselActionEnvelope> {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly wingId: string;
  readonly count?: number;
  readonly fighterWingRevision?: number;
  readonly materials?: number;
  readonly capacity: number;
  readonly currentRevision?: number;
}

function fighterBuildReply(value: unknown): FighterBuildResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if ((raw.status !== 'committed' && raw.status !== 'replayed' && raw.status !== 'stale') ||
    typeof raw.wingId !== 'string' || typeof raw.capacity !== 'number' ||
    !Number.isSafeInteger(raw.capacity) || raw.capacity < 0) return null;
  const phase = sessionPhase(raw.phase);
  return {
    status: raw.status,
    wingId: raw.wingId,
    capacity: raw.capacity,
    ...(typeof raw.count === 'number' && Number.isSafeInteger(raw.count) ? { count: raw.count } : {}),
    ...(typeof raw.fighterWingRevision === 'number' && Number.isSafeInteger(raw.fighterWingRevision)
      ? { fighterWingRevision: raw.fighterWingRevision } : {}),
    ...(typeof raw.materials === 'number' && Number.isSafeInteger(raw.materials) ? { materials: raw.materials } : {}),
    ...(typeof raw.currentRevision === 'number' && Number.isSafeInteger(raw.currentRevision)
      ? { currentRevision: raw.currentRevision } : {}),
    ...(typeof raw.revision === 'number' && Number.isSafeInteger(raw.revision) ? { revision: raw.revision } : {}),
    ...(typeof raw.actorUid === 'string' ? { actorUid: raw.actorUid } : {}),
    ...(typeof raw.actorRoleId === 'string' || raw.actorRoleId === null ? { actorRoleId: raw.actorRoleId as string | null } : {}),
    ...(typeof raw.vesselId === 'string' ? { vesselId: raw.vesselId } : {}),
    ...(typeof raw.turn === 'number' ? { turn: raw.turn } : {}),
    ...(phase === undefined ? {} : { phase }),
    ...(typeof raw.idempotencyKey === 'string' ? { idempotencyKey: raw.idempotencyKey } : {}),
    ...(typeof raw.auditId === 'string' ? { auditId: raw.auditId } : {}),
  };
}

interface FighterBuildPayload {
  readonly sessionId: string;
  readonly requestId: string;
  readonly wingId: string;
  readonly expectedRevision: number;
  readonly instanceId?: string;
}

/**
 * Replacement-fighter builds whose reply was lost, one per wing. Building the
 * same wing again resends that exact request so the server replays its
 * receipt instead of spending another material.
 */
const fighterBuildAttempts = new CommandAttempts<FighterBuildPayload>();

/** Build one fighter through the server-owned, charged AEGIS Construction Bay. */
export async function buildFighter(wingId: string): Promise<FighterBuildResult | null> {
  const store = useSessionStore.getState();
  if (!store.session) throw new ClientGuardError('Join a session before building a fighter.');
  requireFreshSessionAuthority();
  const sessionId = store.session.id;
  const uid = sessionAuthorityUid(store);
  const checkpoint = sessionAuthorityCheckpoint(sessionId, uid);
  const key = JSON.stringify([sessionId, uid, store.gmInstance?.id ?? null, wingId]);
  const liveRevision = store.session.vesselActionRevisions?.aegis ?? 0;
  const { payload, resent } = fighterBuildAttempts.begin(key, { aegis: liveRevision }, () => ({
    payload: {
      sessionId,
      requestId: commandId(),
      wingId,
      expectedRevision: liveRevision,
      ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
    },
    expected: { aegis: liveRevision },
  }));
  try {
    await ensureSignedIn();
    const call = commandCallable<FighterBuildPayload, unknown>('buildFighter');
    const parsed = fighterBuildReply((await call(payload)).data);
    if (!parsed || parsed.wingId !== wingId) throw new ClientGuardError('The server returned an invalid fighter construction result.');
    fighterBuildAttempts.settle(key, payload);
    const reply: FighterBuildResult = resent && parsed.status === 'committed'
      ? { ...parsed, status: 'replayed' } : parsed;
    const current = useSessionStore.getState().session;
    if (!current || current.id !== sessionId || !authorityCheckpointIsCurrent(checkpoint) ||
      reply.status === 'stale' || reply.count === undefined || reply.fighterWingRevision === undefined ||
      reply.materials === undefined) return reply;
    // A replayed result can arrive after a newer live snapshot; never regress it.
    const wingIsNewer = (current.fighterWingCounts?.[reply.wingId]?.revision ?? -1) >= reply.fighterWingRevision;
    const aegisRevision = reply.revision;
    const aegisIsNewer = aegisRevision === undefined || (current.vesselActionRevisions?.aegis ?? -1) >= aegisRevision;
    if (wingIsNewer && aegisIsNewer) return reply;
    dispatchSessionPatch(store.session, {
      ...(wingIsNewer ? {} : {
        fighterWingCounts: {
          ...current.fighterWingCounts,
          [reply.wingId]: { count: reply.count, revision: reply.fighterWingRevision },
        },
      }),
      ...(aegisIsNewer || aegisRevision === undefined ? {} : {
        ...(current.shipResources?.aegis ? {
          shipResources: {
            ...current.shipResources,
            aegis: { ...current.shipResources.aegis, materials: reply.materials },
          },
        } : {}),
        vesselActionRevisions: { ...(current.vesselActionRevisions ?? {}), aegis: aegisRevision },
      }),
    });
    return reply;
  } catch (cause) {
    fighterBuildAttempts.settle(key, payload, cause);
    useSessionStore.getState().setCommunicationError(interception(cause));
    return null;
  }
}


export interface FighterWingExchangeResult {
  /** `replayed`: the server returned the receipt of an earlier request whose reply was lost. */
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly sourceWingId: FighterWingId;
  readonly targetWingId: FighterWingId;
  readonly amount: number;
  readonly capacity: 4 | 6;
  readonly turn: number;
  readonly counts: Readonly<Record<FighterWingId, Readonly<{ count: number; revision: number }>>>;
}

type FighterWingExchangePayload = Readonly<{
  sessionId: string;
  requestId: string;
  sourceWingId: FighterWingId;
  amount: number;
  expectedAlphaRevision: number;
  expectedBravoRevision: number;
  instanceId?: string;
}>;

/**
 * Exchanges whose reply was lost, keyed by the exact choice. Retrying the
 * same choice resends that request so the server replays its receipt instead
 * of moving fighters a second time.
 */
const fighterWingExchangeAttempts = new CommandAttempts<FighterWingExchangePayload>();

function fighterWingExchangeReply(
  value: unknown,
  payload: FighterWingExchangePayload,
): FighterWingExchangeResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const counts = typeof raw.counts === 'object' && raw.counts !== null
    ? raw.counts as Record<string, unknown> : {};
  const count = (entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return null;
    const { count: fighters, revision } = entry as Record<string, unknown>;
    return Number.isSafeInteger(fighters) && (fighters as number) >= 0 &&
      Number.isSafeInteger(revision) && (revision as number) >= 0
      ? { count: fighters as number, revision: revision as number } : null;
  };
  const alpha = count(counts['fighter-wing-alpha']);
  const bravo = count(counts['fighter-wing-bravo']);
  if ((raw.status !== 'committed' && raw.status !== 'stale') || raw.sessionId !== payload.sessionId ||
      raw.requestId !== payload.requestId || raw.sourceWingId !== payload.sourceWingId ||
      raw.amount !== payload.amount || (raw.capacity !== 4 && raw.capacity !== 6) ||
      !Number.isSafeInteger(raw.turn) || !alpha || !bravo) return null;
  return {
    status: raw.status,
    sourceWingId: payload.sourceWingId,
    targetWingId: otherFighterWing(payload.sourceWingId),
    amount: payload.amount,
    capacity: raw.capacity,
    turn: raw.turn as number,
    counts: { 'fighter-wing-alpha': alpha, 'fighter-wing-bravo': bravo },
  };
}

/** Move fighters between AEGIS wings during the Team Phase as the Wing Commander. */
export async function exchangeFighterWings(
  sourceWingId: FighterWingId,
  amount: number,
): Promise<FighterWingExchangeResult | null> {
  const store = useSessionStore.getState();
  if (!store.session) throw new ClientGuardError('Join a session before exchanging fighters.');
  requireFreshSessionAuthority();
  const sessionId = store.session.id;
  const alpha = store.session.fighterWingCounts?.['fighter-wing-alpha'];
  const bravo = store.session.fighterWingCounts?.['fighter-wing-bravo'];
  if (!alpha || !bravo) throw new ClientGuardError('Wait for the live Fighter Wing strength before exchanging fighters.');
  const uid = sessionAuthorityUid(store);
  const checkpoint = sessionAuthorityCheckpoint(sessionId, uid);
  const key = JSON.stringify([sessionId, uid, store.gmInstance?.id ?? null, sourceWingId, amount]);
  const live = { alpha: alpha.revision, bravo: bravo.revision };
  const { payload, resent } = fighterWingExchangeAttempts.begin(key, live, () => ({
    payload: {
      sessionId,
      requestId: commandId(),
      sourceWingId,
      amount,
      expectedAlphaRevision: alpha.revision,
      expectedBravoRevision: bravo.revision,
      ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
    },
    expected: live,
  }));
  try {
    await ensureSignedIn();
    const call = commandCallable<FighterWingExchangePayload, unknown>('exchangeAegisFighterWings');
    const parsed = fighterWingExchangeReply((await call(payload)).data, payload);
    if (!parsed) throw new ClientGuardError('The server returned an invalid Fighter Wing exchange result.');
    fighterWingExchangeAttempts.settle(key, payload);
    const reply: FighterWingExchangeResult = resent && parsed.status === 'committed'
      ? { ...parsed, status: 'replayed' } : parsed;
    const current = useSessionStore.getState().session;
    if (!current || current.id !== sessionId || !authorityCheckpointIsCurrent(checkpoint) ||
      reply.status === 'stale') return reply;
    // Never regress a newer live snapshot that already carries this exchange.
    const newer = (['fighter-wing-alpha', 'fighter-wing-bravo'] as const).some((wingId) =>
      (current.fighterWingCounts?.[wingId]?.revision ?? -1) >= reply.counts[wingId].revision);
    if (!newer) {
      dispatchSessionPatch(store.session, {
        fighterWingCounts: { ...current.fighterWingCounts, ...reply.counts },
      });
    }
    return reply;
  } catch (cause) {
    fighterWingExchangeAttempts.settle(key, payload, cause);
    useSessionStore.getState().setCommunicationError(interception(cause));
    return null;
  }
}

export async function adjustShipResource(
  shipId: string,
  resourceId: ResourceId,
  delta: -1 | 1,
): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session) throw new ClientGuardError('Join a session before changing resources.');
  await sendCounterChange('adjustShipResource', {
    sessionId: store.session.id,
    shipId,
    resourceId,
    delta,
    ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
  });
}

export async function adjustShipUnrest(shipId: string, delta: -1 | 1): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session) throw new ClientGuardError('Join a session before changing unrest.');
  await sendCounterChange('adjustShipUnrest', {
    sessionId: store.session.id,
    shipId,
    delta,
    ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
  });
}

export async function dismissUnrestAlert(shipId: string): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) return;
  await sendCounterChange('dismissUnrestAlert', {
    sessionId: store.session.id,
    shipId,
    instanceId: store.gmInstance.id,
  });
}

export async function adjustShipPopulation(shipId: string, delta: -1 | 1): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('An active GM instance is required.');
  await sendCounterChange('adjustShipPopulation', {
    sessionId: store.session.id, shipId, delta, instanceId: store.gmInstance.id,
  });
}

export interface CommissarPurgeResult extends Partial<VesselActionEnvelope> {
  readonly status: 'committed' | 'replayed' | 'already-consented' | 'stale';
  readonly shipId: string;
  readonly captainRoleId?: string;
  readonly population?: number;
  readonly survivorsRemoved?: number;
  readonly unrest?: number;
  readonly unrestReduced?: number;
  readonly currentRevision?: number;
}

function commissarPurgeAuthorityReply(
  value: unknown,
  sessionId: string,
): CommissarPurgeAuthority | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'commissar-purge-authority' || raw.sessionId !== sessionId ||
      (raw.role !== 'captain' && raw.role !== 'commissar') ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0) return null;
  const shipId = raw.shipId === undefined ? undefined : parseEntityId('vessel', raw.shipId);
  const captainRoleId = raw.captainRoleId === undefined ? undefined : parseEntityId('role', raw.captainRoleId);
  if (raw.role === 'captain' && (!shipId || !captainRoleId)) return null;
  const parseMap = (candidate: unknown, ledger: boolean) => {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) return undefined;
    const source = candidate as Record<string, unknown>;
    const entries = Object.entries(source).flatMap(([id, item]) => {
      const vesselId = parseEntityId('vessel', id);
      if (!vesselId || typeof item !== 'object' || item === null || Array.isArray(item)) return [];
      const entry = item as Record<string, unknown>;
      if (!Number.isSafeInteger(entry.turn) || (entry.turn as number) < 1) return [];
      const revision = entry[ledger ? 'revision' : 'vesselRevision'];
      const captainRoleId = ledger ? undefined : parseEntityId('role', entry.captainRoleId);
      if (!Number.isSafeInteger(revision) || (revision as number) < 0 || (!ledger && !captainRoleId)) return [];
      return [[vesselId, ledger
        ? { turn: entry.turn as number, revision: revision as number }
        : { turn: entry.turn as number, captainRoleId, vesselRevision: revision as number,
          ...commissarConsentBasis(entry.unrest, entry.survivors) }]];
    });
    return entries.length === Object.keys(source).length ? Object.fromEntries(entries) : undefined;
  };
  const consents = parseMap(raw.consents, false);
  const ledger = parseMap(raw.ledger, true);
  if (raw.role === 'commissar' && (!consents || !ledger)) return null;
  if (raw.role === 'captain' &&
      (raw.consented !== undefined && typeof raw.consented !== 'boolean' ||
       raw.consentTurn !== undefined && (!Number.isSafeInteger(raw.consentTurn) || (raw.consentTurn as number) < 1) ||
       raw.consentVesselRevision !== undefined && (!Number.isSafeInteger(raw.consentVesselRevision) || (raw.consentVesselRevision as number) < 0) ||
       raw.usedThisTurn !== undefined && typeof raw.usedThisTurn !== 'boolean')) return null;
  return {
    sessionId: parseEntityId('session', sessionId)!,
    role: raw.role,
    revision: raw.revision as number,
    ...(captainRoleId ? { captainRoleId } : {}),
    ...(shipId ? { shipId } : {}),
    ...(typeof raw.consented === 'boolean' ? { consented: raw.consented } : {}),
    ...(typeof raw.consentTurn === 'number' ? { consentTurn: raw.consentTurn } : {}),
    ...(typeof raw.consentVesselRevision === 'number' ? { consentVesselRevision: raw.consentVesselRevision } : {}),
    ...(raw.role === 'captain' ? captainConsentBasis(raw.consentUnrest, raw.consentSurvivors) : {}),
    ...(typeof raw.usedThisTurn === 'boolean' ? { usedThisTurn: raw.usedThisTurn } : {}),
    ...(consents ? { consents } : {}),
    ...(ledger ? { ledger } : {}),
  } as CommissarPurgeAuthority;
}

export async function refreshCommissarPurgeAuthority(): Promise<CommissarPurgeAuthority | null> {
  const before = useSessionStore.getState();
  if (!before.session || !before.me || before.me.role !== 'player' ||
      before.me.replacementStatus != null) return null;
  requireFreshSessionAuthority();
  const sessionId = before.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(before));
  try {
    await ensureSignedIn();
    const call = commandCallable<{ sessionId: string }, unknown>('getCommissarPurgeAuthority');
    const authority = commissarPurgeAuthorityReply((await call({ sessionId })).data, sessionId);
    if (!authority) throw new ClientGuardError('The server returned an invalid Commissar authority projection.');
    const current = useSessionStore.getState();
    if (current.session?.id !== sessionId || !authorityCheckpointIsCurrent(checkpoint) ||
        !commissarPurgeAuthorityIsCurrent(authority, current.session, current.me)) return null;
    current.setCommissarPurgeAuthority(authority);
    return authority;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

function commissarPurgeReply(value: unknown): CommissarPurgeResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!['committed', 'replayed', 'already-consented', 'stale'].includes(String(raw.status)) ||
      typeof raw.shipId !== 'string') return null;
  const phase = sessionPhase(raw.phase);
  return {
    status: raw.status as CommissarPurgeResult['status'],
    shipId: raw.shipId,
    ...(typeof raw.captainRoleId === 'string' ? { captainRoleId: raw.captainRoleId } : {}),
    ...(typeof raw.population === 'number' ? { population: raw.population } : {}),
    ...(typeof raw.survivorsRemoved === 'number' ? { survivorsRemoved: raw.survivorsRemoved } : {}),
    ...(typeof raw.unrest === 'number' ? { unrest: raw.unrest } : {}),
    ...(typeof raw.unrestReduced === 'number' ? { unrestReduced: raw.unrestReduced } : {}),
    ...(typeof raw.currentRevision === 'number' ? { currentRevision: raw.currentRevision } : {}),
    ...(typeof raw.revision === 'number' ? { revision: raw.revision } : {}),
    ...(typeof raw.idempotencyKey === 'string' ? { idempotencyKey: raw.idempotencyKey } : {}),
    ...(typeof raw.auditId === 'string' ? { auditId: raw.auditId } : {}),
    ...(typeof raw.actorUid === 'string' ? { actorUid: raw.actorUid } : {}),
    ...(typeof raw.actorRoleId === 'string' || raw.actorRoleId === null
      ? { actorRoleId: raw.actorRoleId as string | null } : {}),
    ...(typeof raw.vesselId === 'string' ? { vesselId: raw.vesselId } : {}),
    ...(typeof raw.turn === 'number' ? { turn: raw.turn } : {}),
    ...(phase === undefined ? {} : { phase }),
  };
}

async function sendCommissarPurgeCommand(
  name: 'consentCommissarPurge' | 'applyCommissarPurge',
  shipId: string,
): Promise<CommissarPurgeResult> {
  const before = useSessionStore.getState();
  if (!before.session || !before.me) throw new ClientGuardError('Join a session before using the Commissar action.');
  requireFreshSessionAuthority();
  const sessionId = before.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(before));
  const expectedRevision = before.session.vesselActionRevisions?.[shipId] ?? 0;
  const payload = {
    sessionId,
    shipId,
    requestId: commandId(),
    expectedRevision,
  };
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>(name);
    const reply = commissarPurgeReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Commissar action result.');
    const current = useSessionStore.getState().session;
    if (!current || current.id !== sessionId || !authorityCheckpointIsCurrent(checkpoint) ||
        reply.status === 'stale') return reply;
    if (name === 'applyCommissarPurge' && reply.population !== undefined &&
      reply.unrest !== undefined && reply.revision !== undefined) {
      dispatchSessionPatch(before.session, {
        shipSurvivors: { ...(current.shipSurvivors ?? {}), [shipId]: reply.population },
        shipUnrest: { ...(current.shipUnrest ?? {}), [shipId]: reply.unrest },
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          [shipId]: reply.revision,
        },
      });
    }
    await refreshCommissarPurgeAuthority().catch(() => undefined);
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export function consentCommissarPurge(shipId: string): Promise<CommissarPurgeResult> {
  return sendCommissarPurgeCommand('consentCommissarPurge', shipId);
}

export function applyCommissarPurge(shipId: string): Promise<CommissarPurgeResult> {
  return sendCommissarPurgeCommand('applyCommissarPurge', shipId);
}

export async function dismissPopulationAlert(shipId: string): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) return;
  await sendCounterChange('dismissPopulationAlert', {
    sessionId: store.session.id, shipId, instanceId: store.gmInstance.id,
  });
}

export async function joinSession(joinCode: string): Promise<void> {
  const expectedDisplayedSessionId = useSessionStore.getState().session?.id ?? null;
  if (expectedDisplayedSessionId !== null) {
    throw new ClientGuardError('Disconnect from the current session first.');
  }
  await ensureSignedIn();
  const call = commandCallable<{ joinCode: string }, SessionReply>('joinSession',
  );
  const reply = await call({ joinCode });
  applySession(reply.data, expectedDisplayedSessionId);
}

export async function resumeSession(sessionId: string): Promise<boolean> {
  return await resumeRememberedSession(sessionId) !== false;
}

async function resumeRememberedSession(sessionId: string): Promise<'accepted' | 'stale' | false> {
  const call = commandCallable<{ sessionId: string }, SessionReply>('resumeSession',
  );
  const reply = await call({ sessionId });
  return applySession(reply.data, sessionId);
}

/**
 * A resume whose reply is awaited for at most `waitMs` (#666 S3). After that
 * the attempt is abandoned: its late reply is never applied and its late
 * failure is ignored, so neither can undo a state that is newer by then. The
 * server may still apply the abandoned resume and advance this player's
 * connection generation; the player's own snapshot carries that generation to
 * `me`, where a disconnect reads the generation it is fenced on.
 */
async function resumeRememberedSessionWithin(
  sessionId: string,
  waitMs: number,
): Promise<'accepted' | 'stale' | false> {
  const call = commandCallable<{ sessionId: string }, SessionReply>('resumeSession',
  );
  const reply = call({ sessionId });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unanswered = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ResumeUnansweredError()), waitMs);
  });
  try {
    const { data } = await Promise.race([reply, unanswered]);
    return applySession(data, sessionId);
  } finally {
    clearTimeout(timer);
  }
}

/** Confirm the entire setup tuple through one replay-safe authoritative command. */
export async function confirmSetup(setup: SetupConfirmationInput): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before confirming setup.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'confirmSetup',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedSetupRevision: expectedSetupRevision(store.session),
      setup: { ...setup, activeRoleIds: [...setup.activeRoleIds] },
    },
    createdAt: new Date().toISOString(),
  });
}

/** Change one printed facilitator lane through the revisioned authority command. */
export async function setFacilitatorResponsibility(
  change: FacilitatorResponsibilityChange,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing facilitator responsibilities.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setFacilitatorResponsibility',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedSetupRevision: expectedSetupRevision(store.session),
      responsibility: change.responsibility,
      mode: change.mode,
      ...(change.targetInstanceId ? { targetInstanceId: change.targetInstanceId } : {}),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Save one bounded facilitator census annotation through the server CAS. */
export async function setFacilitatorCensusNote(
  targetUid: string,
  note: string,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmLoyaltyCensus) {
    throw new ClientGuardError('An active GM census is required before saving a note.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setFacilitatorCensusNote',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmLoyaltyCensus.revision,
      targetUid,
      note: note.trim().slice(0, 240),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Calculate a private arrest posse count; suspicion never crosses the client boundary. */
export async function calculateArrestPosse(
  targetUid: string,
  defenders: number,
  adjustment: -1 | 1 | undefined,
  expectedRevision: number,
): Promise<ArrestPosseCalculation> {
  const initial = useSessionStore.getState();
  const instance = initial.gmInstance;
  const session = initial.session;
  const uid = initial.me?.uid;
  if (!session || !initial.me || initial.me.role !== 'gm' || !instance || !uid ||
      instance.sessionId !== session.id || instance.uid !== uid ||
      !initial.gmLoyaltyCensus || !initial.gmLoyaltyCensus.entries.some((entry) =>
        entry.uid === targetUid && Number.isSafeInteger(entry.suspicion) &&
        (entry.suspicion as number) >= 0)) {
    throw new ClientGuardError('An active GM census and target are required before calculating the arrest posse.');
  }
  if (!parseEntityId('player', targetUid) || !Number.isSafeInteger(defenders) || defenders < 0 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER ||
      (adjustment !== undefined && adjustment !== -1 && adjustment !== 1)) {
    throw new ClientGuardError('The arrest target, defender count, adjustment, or revision is invalid.');
  }

  requireFreshSessionAuthority('Reconnect before calculating the arrest posse.');
  const sessionId = session.id;
  const instanceId = instance.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, uid);
  await ensureSignedIn();
  const authorityIsCurrent = (): boolean => {
    const current = useSessionStore.getState();
    return current.session?.id === sessionId && current.me?.sessionId === sessionId &&
      current.me?.role === 'gm' && current.me.uid === uid &&
      current.gmInstance?.id === instanceId && current.gmInstance.uid === uid &&
      current.gmInstance.sessionId === sessionId && authorityCheckpointIsCurrent(checkpoint);
  };
  if (!authorityIsCurrent()) {
    pendingArrestPosseAttempt = null;
    throw new ClientGuardError('The facilitator authority changed before the calculation could be sent.');
  }

  const matchingAttempt = pendingArrestPosseAttempt &&
    pendingArrestPosseAttempt.sessionId === sessionId &&
    pendingArrestPosseAttempt.instanceId === instanceId &&
    pendingArrestPosseAttempt.expectedRevision === expectedRevision &&
    pendingArrestPosseAttempt.targetUid === targetUid &&
    pendingArrestPosseAttempt.defenders === defenders &&
    pendingArrestPosseAttempt.adjustment === adjustment;
  const attempt: PendingArrestPosseAttempt = matchingAttempt
    ? pendingArrestPosseAttempt!
    : {
      sessionId, instanceId, expectedRevision, targetUid, defenders,
      ...(adjustment === undefined ? {} : { adjustment }),
      requestId: commandId(),
    };
  pendingArrestPosseAttempt = attempt;
  const payload = {
    sessionId, instanceId, requestId: attempt.requestId, expectedRevision,
    targetUid, defenders,
    ...(adjustment === undefined ? {} : { adjustment }),
  };
  const call = commandCallable<typeof payload, unknown>('calculateArrestPosse');
  const response = parseArrestPosseCalculation((await call(payload)).data, sessionId);
  if (!authorityIsCurrent()) {
    pendingArrestPosseAttempt = null;
    throw new ClientGuardError('The facilitator authority changed before the calculation was confirmed.');
  }
  if (!response || response.requestId !== attempt.requestId || response.revision !== expectedRevision + 1 ||
      response.targetUid !== targetUid || response.defenders !== defenders ||
      response.adjustment !== adjustment) {
    throw new ClientGuardError('The arrest calculation response was malformed or stale. Refresh the facilitator readout.');
  }
  if (pendingArrestPosseAttempt?.requestId === attempt.requestId) pendingArrestPosseAttempt = null;
  return response;
}

/** Deliver one facilitator-authored Wolf Cult intelligence projection. */
export async function deliverWolfCultIntelligence(
  fortressCoordinate: string,
  suppliesCoordinate: string,
  agentUid: string,
  codeWord: string,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmLoyaltyCensus) {
    throw new ClientGuardError('An active GM census is required before delivering Wolf Cult intelligence.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'deliverWolfCultIntelligence',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmWolfCultIntelligence?.revision ?? 0,
      fortressCoordinate: fortressCoordinate.trim(),
      suppliesCoordinate: suppliesCoordinate.trim(),
      agentUid: agentUid.trim(),
      codeWord: codeWord.trim().slice(0, 80),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Record a durable facilitator ruling for an ambiguity or source gap. */
export async function authorFacilitatorRuleCall(
  input: Pick<FacilitatorRuleCall, 'ambiguity' | 'source' | 'decision' | 'audience'> &
    Partial<Pick<FacilitatorRuleCall, 'recipientUid' | 'supersedesCallId'>>,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || store.me?.role !== 'gm' ||
      !store.gmInstance || store.gmInstance.sessionId !== store.session.id ||
      store.gmInstance.uid !== store.me.uid) {
    throw new ClientGuardError('An active GM instance is required before recording a rule call.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'authorFacilitatorRuleCall',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmFacilitatorRuleCall?.revision ?? 0,
      ambiguity: input.ambiguity.trim().slice(0, 240),
      source: input.source.trim().slice(0, 240),
      decision: input.decision.trim().slice(0, 500),
      audience: input.audience,
      ...(input.recipientUid ? { recipientUid: input.recipientUid } : {}),
      ...(input.supersedesCallId ? { supersedesCallId: input.supersedesCallId } : {}),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Record the facilitator-only Cycle 6 candidate plan presence marker. */
export async function setCandidatePlanCheckpoint(planExists: boolean): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || store.me?.role !== 'gm' ||
      !store.gmInstance || store.gmInstance.sessionId !== store.session.id ||
      store.gmInstance.uid !== store.me.uid) {
    throw new ClientGuardError('An active GM instance is required before recording the candidate plan checkpoint.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setCandidatePlanCheckpoint',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      planExists,
    },
    createdAt: new Date().toISOString(),
  });
}

/** Advance the manually authored crisis through the server-owned lifecycle. */
export async function transitionCrisis(
  crisisId: string,
  state: CrisisStateName,
  title: string,
  details: string,
  configuration?: { crisisKind: CrisisKind; configurationOverride: string; diseaseOutbreak?: DiseaseOutbreakDetails; deliveryPressure?: CrisisDeliveryPressure; formalAnnouncement?: { title: string; details: string } },
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before advancing a crisis.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'transitionCrisis',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmCrisisState?.revision ?? 0,
      crisisId: crisisId.trim(),
      state,
      title: title.trim(),
      details: details.trim(),
      ...(configuration ? { crisisKind: configuration.crisisKind, configurationOverride: configuration.configurationOverride.trim(), ...(configuration.diseaseOutbreak ? { diseaseOutbreak: configuration.diseaseOutbreak } : {}) } : {}),
      ...(configuration?.deliveryPressure ? { deliveryPressure: configuration.deliveryPressure } : {}),
      ...(configuration?.formalAnnouncement ? { formalAnnouncement: configuration.formalAnnouncement } : {}),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Bind or release docking quarantine for the current delivered outbreak. */
export async function setDiseaseQuarantine(
  action: 'activate' | 'release',
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmCrisisState ||
      store.gmCrisisState.crisisKind !== 'disease-outbreak' ||
      store.gmCrisisState.state === 'draft' || store.gmCrisisState.state === 'closed') {
    throw new ClientGuardError('A delivered Disease Outbreak is required before changing quarantine.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setDiseaseQuarantine',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      action,
      expectedCrisisRevision: store.gmCrisisState.revision,
      expectedQuarantineRevision: store.session.quarantineDocking?.revision ?? 0,
    },
    createdAt: new Date().toISOString(),
  });
}

/** Admit Voyage 33-0 from the current facilitator-owned Approaching Vessel crisis. */
export async function admitVoyage33(crisisId: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmCrisisState) {
    throw new ClientGuardError('An active Approaching Vessel crisis is required before admitting Voyage 33-0.');
  }
  if (store.gmCrisisState.crisisKind !== 'approaching-vessel' ||
      store.gmCrisisState.crisisId !== crisisId || store.gmCrisisState.state === 'draft' ||
      store.gmCrisisState.state === 'closed') {
    throw new ClientGuardError('An active Approaching Vessel crisis is required before admitting Voyage 33-0.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'admitVoyage33',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmCrisisState.revision,
      crisisId: crisisId.trim(),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Record an explicit private response to the current debated Zealotry crisis. */
export async function recordZealotryResponse(
  actions: readonly ZealotryResponseAction[],
  customResponse: string,
  rationale: string,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmCrisisState) {
    throw new ClientGuardError('An active debated Religious Zealotry crisis is required before recording a response.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'recordZealotryResponse',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmCrisisState.revision,
      crisisId: store.gmCrisisState.crisisId,
      actions,
      ...(customResponse.trim() ? { customResponse: customResponse.trim().slice(0, 1000) } : {}),
      rationale: rationale.trim().slice(0, 2000),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Record the facilitator's private President response to the debated Civil Unrest crisis. */
export async function recordCivilUnrestResolution(
  presidentResponse: string,
  consequence: string,
  rationale: string,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmCrisisState ||
      store.gmCrisisState.crisisKind !== 'civil-unrest' || store.gmCrisisState.state !== 'debated') {
    throw new ClientGuardError('An active debated Civil Unrest crisis is required before recording a resolution.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'recordCivilUnrestResolution',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmCrisisState.revision,
      crisisId: store.gmCrisisState.crisisId,
      presidentResponse: presidentResponse.trim().slice(0, 1000),
      consequence: consequence.trim().slice(0, 1000),
      rationale: rationale.trim().slice(0, 2000),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Submit or revise one team-owned Civil Unrest grievance through the server CAS. */
export async function submitCivilUnrestGrievance(input: {
  crisisId: string;
  affectedShipId?: string;
  visibility: 'private' | 'public';
  text: string;
  expectedGrievanceRevision: number;
  expectedCrisisRevision: number;
}): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join a session before submitting a grievance.');
  return sendOrQueue({
    id: commandId(),
    kind: 'submitCivilUnrestGrievance',
    payload: {
      sessionId: store.session.id,
      requestId: commandId(),
      crisisId: input.crisisId.trim(),
      expectedCrisisRevision: input.expectedCrisisRevision,
      expectedGrievanceRevision: input.expectedGrievanceRevision,
      ...(input.affectedShipId ? { affectedShipId: input.affectedShipId } : {}),
      visibility: input.visibility,
      text: input.text.trim(),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Claim a stable role seat through the server-owned CAS transaction. */
export async function claimSeat(seatId: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join a session before claiming a seat.');
  return sendOrQueue({
    id: commandId(),
    kind: 'claimSeat',
    payload: {
      sessionId: store.session.id,
      seatId,
      requestId: commandId(),
      expectedSetupRevision: expectedSetupRevision(store.session),
    },
    createdAt: new Date().toISOString(),
  });
}

/** Release a held seat, optionally carrying the active GM audit reason. */
export async function releaseSeat(seatId: string, reason?: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join a session before releasing a seat.');
  return sendOrQueue({
    id: commandId(),
    kind: 'releaseSeat',
    payload: {
      sessionId: store.session.id,
      seatId,
      requestId: commandId(),
      expectedSetupRevision: expectedSetupRevision(store.session),
      ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    },
    createdAt: new Date().toISOString(),
  });
}

export interface EscapeMutationResult {
  readonly status: 'committed' | 'replayed' | 'stale' | 'queued';
  readonly sessionId: string;
  readonly requestId: string;
  readonly targetUid: string;
  readonly shipId: string;
  readonly setupRevision: number;
  readonly escapeState?: Player['escapeState'];
}

function isEscapeMutationResult(value: unknown): value is EscapeMutationResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const reply = value as Record<string, unknown>;
  return (reply.status === 'committed' || reply.status === 'replayed' || reply.status === 'stale') &&
    typeof reply.sessionId === 'string' && typeof reply.requestId === 'string' &&
    typeof reply.targetUid === 'string' && typeof reply.shipId === 'string' &&
    Number.isSafeInteger(reply.setupRevision) && (reply.setupRevision as number) >= 0;
}

/** Player-authorized transition out of a destroyed ship's retained station. */
export async function fleeDestroyedShip(): Promise<EscapeMutationResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || !store.me.escapeState) {
    throw new ClientGuardError('Join a session before fleeing a destroyed ship.');
  }
  requireFreshSessionAuthority();
  const sessionId = store.session.id;
  const targetUid = store.me.uid;
  const shipId = store.me.escapeState.shipId;
  const requestId = commandId();
  const expectedSetupRevisionValue = expectedSetupRevision(store.session);
  const command: PendingCommand = {
    id: requestId,
    kind: 'fleeDestroyedShip',
    payload: { sessionId, requestId, expectedSetupRevision: expectedSetupRevisionValue },
    createdAt: new Date().toISOString(),
  };
  let reply: EscapeMutationResult | undefined;
  const disposition = await sendOrQueue(command, (result) => {
    if (isEscapeMutationResult(result)) reply = result;
  });
  if (disposition === 'queued') {
    return {
      status: 'queued', sessionId, requestId, targetUid, shipId,
      setupRevision: expectedSetupRevisionValue,
    };
  }
  if (!reply) throw new ClientGuardError('The escape transition returned no usable server receipt.');
  return reply;
}

/** Assign an eligible player to one open printed role during casting. */
export async function assignRole(targetUid: string, roleId: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before assigning a role.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'assignRole',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      targetUid,
      roleId,
    },
    createdAt: new Date().toISOString(),
  });
}

/** Release a player’s role and its canonical station before start. */
export async function releaseRole(targetUid: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before releasing a role.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'releaseRole',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      targetUid,
    },
    createdAt: new Date().toISOString(),
  });
}

interface ReplacementMutationResultBase {
  readonly sessionId: string;
  readonly targetUid: string;
  readonly revision: number;
  readonly setupRevision: number;
  readonly replacementRoleId?: string;
}

export type ReplacementMutationResult = ReplacementMutationResultBase & (
  | {
    readonly status: 'committed';
    readonly actorUid: string;
    readonly recordedAt: string;
  }
  | {
    readonly status: 'stale';
  }
);

/** Persist the live GM's adjudication; connectivity never creates eligibility. */
export async function setReplacementEligibility(
  targetUid: string,
  reason: 'dead' | 'arrested' | 'removed' | 'late',
  expectedRevision = 0,
  setupRevisionCursor?: number,
): Promise<ReplacementMutationResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before adjudicating a replacement.');
  requireFreshSessionAuthority();
  await ensureSignedIn();
  const expectedSetupRevisionCursor = setupRevisionCursor ?? expectedSetupRevision(store.session);
  const payload = {
    sessionId: store.session.id, instanceId: store.gmInstance.id,
    requestId: commandId(), targetUid, reason, expectedRevision,
    expectedSetupRevision: expectedSetupRevisionCursor,
  } as const;
  const call = commandCallable<typeof payload, ReplacementMutationResult>('setReplacementEligibility');
  return (await call(payload)).data;
}

/** Commit one typed replacement role through the server CAS transaction. */
export async function assignReplacementRole(
  targetUid: string,
  replacementRoleId: string,
  expectedRevision: number,
  setupRevisionCursor?: number,
): Promise<ReplacementMutationResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before assigning a replacement.');
  requireFreshSessionAuthority();
  await ensureSignedIn();
  const expectedSetupRevisionCursor = setupRevisionCursor ?? expectedSetupRevision(store.session);
  const payload = {
    sessionId: store.session.id, instanceId: store.gmInstance.id,
    requestId: commandId(), targetUid, replacementRoleId, expectedRevision,
    expectedSetupRevision: expectedSetupRevisionCursor,
  } as const;
  const call = commandCallable<typeof payload, ReplacementMutationResult>('assignReplacementRole');
  return (await call(payload)).data;
}

export async function loginGmAccess(password: string): Promise<CommandDisposition> {
  if (!window.navigator.onLine) {
    throw new ClientGuardError('Reconnect before logging in to GM access.');
  }
  try {
    await ensureSignedIn();
    const call = commandCallable<{ password: string }, { authenticated: boolean }>('loginGmAccess',
    );
    const reply = await call({ password });
    if (reply.data.authenticated !== true) {
      throw new ClientGuardError('The server did not confirm GM access.');
    }
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
    return 'applied';
  } catch (caught) {
    // loginGmAccess refuses a wrong password, and only that, with permission-denied (#666 n9, N9):
    // tag it so the hold and Settings say plainly that the password was not accepted.
    const cause = (errorCode(caught) ?? '').replace(/^functions\//, '') === 'permission-denied'
      ? Object.assign(new Error('GM access password refused.', {cause: caught}),
        {code: 'permission-denied', details: {reason: GM_ACCESS_PASSWORD_REFUSED_REASON}}) : caught;
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export async function logoutGmAccess(): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  // With no instance installed, a join may still be committed on the server under the id this device made up: the
  // remembered claim's, or a queued claim's, whose send may have reached the server. The logout names it, so the
  // server releases that claim and the member's gm role instead of keeping them (#672, 0.6.2 review R2-a).
  const remembered = store.gmClaimInFlight;
  const queuedClaim = store.pendingCommands.find((queued) => queued.kind === 'claimGmInstance');
  // Only a well-formed claim is named, the remembered one first. A record that edited or corrupted storage left
  // malformed would be refused by the server's request guard before it clears GM access, so the sign-out goes
  // without it; it is discarded below (0.6.3 review N3).
  // A queued claim restored from hand-edited storage may have no payload at all; it names nothing and is dropped below
  // with the others (0.6.3 review R2-1, Q8).
  const queuedPayload: Partial<{ sessionId: unknown; instanceId: unknown }> | undefined =
    queuedClaim?.kind === 'claimGmInstance' && typeof queuedClaim.payload === 'object' ? queuedClaim.payload ?? undefined
      : undefined;
  const claimed = [
    remembered && { sessionId: remembered.sessionId, instanceId: remembered.instanceId },
    queuedPayload && { sessionId: queuedPayload.sessionId, instanceId: queuedPayload.instanceId },
  ].find((named): named is { sessionId: string; instanceId: string } => !!named
    && isCanonicalId(named.sessionId) && isCanonicalId(named.instanceId)) ?? null;
  // A claim remembered across a reload needs GM access to be adopted, so signing out forgets it now (#672 review N4).
  store.setGmClaimInFlight(null);
  // For the same reason a claim queued while offline is dropped: replayed after this sign-out (or an expiry, which
  // signs out the same way) it would install a GM console the device cannot use (#672 0.6.2 review N2).
  for (const queued of store.pendingCommands) {
    if (queued.kind === 'claimGmInstance') store.removeCommand(queued.id);
  }
  // The installed instance is named only when the server's request guard would accept it, as for the claim above. One
  // with a malformed id, which only edited storage can make, is one the server never made: it is dropped here, and the
  // sign-out goes without it (0.6.3 review R2-1, Q6).
  const installedSessionId = store.session?.id;
  const installed = store.gmInstance;
  if (installed && !(isCanonicalId(installed.id) && isCanonicalId(installedSessionId))) {
    store.setGmInstance(null);
    store.setMode(null);
    store.setLastRoute('/roles');
  }
  const instanceId = installed && isCanonicalId(installed.id) && isCanonicalId(installedSessionId) ? installed.id : null;
  const command: PendingCommand = {
    id: commandId(),
    kind: 'logoutGmAccess',
    // With no instance id to name, the sign-out names the shown session and a null instance, and the server releases
    // every GM instance this member holds there (#672 F4).
    payload: instanceId
      ? { sessionId: installedSessionId ?? null, instanceId }
      : claimed ?? { sessionId: isCanonicalId(installedSessionId) ? installedSessionId : null, instanceId: null },
    createdAt: new Date().toISOString(),
  };
  const disposition = await sendOrQueue(command);
  if (disposition === 'queued') {
    const current = useSessionStore.getState();
    current.clearGmAccess();
    if (current.gmInstance?.id === instanceId) {
      current.setGmInstance(null);
      current.setMode(null);
      current.setLastRoute('/roles');
    }
  }
  return disposition;
}

export async function claimGmInstance(name: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  const session = store.session;
  if (!session) throw new ClientGuardError('Join a session before claiming GM.');
  const instanceId = commandId();
  // Kept in storage until the reply is applied, so a reload before then can still find the claim the
  // server committed under this id (#672). A refused or unsent claim leaves nothing to find.
  const inFlight = store.me?.sessionId === session.id
    ? { sessionId: session.id, uid: store.me.uid, instanceId } : null;
  if (inFlight) store.setGmClaimInFlight(inFlight);
  try {
    return await sendOrQueue({
      id: commandId(),
      kind: 'claimGmInstance',
      payload: {
        sessionId: session.id,
        instanceId,
        name: name.trim(),
        deviceLabel: deviceLabel(),
      },
      createdAt: new Date().toISOString(),
    });
  } catch (cause) {
    if (inFlight && useSessionStore.getState().gmClaimInFlight === inFlight) {
      useSessionStore.getState().setGmClaimInFlight(null);
    }
    throw cause;
  }
}

/**
 * #672: a reload between a GM claim's commit and its reply loses the claim's instance id, which only
 * this browser knew. After the reconnect's resume, adopt the instance the server lists for this member
 * under the remembered id, if there is one. Nothing is claimed again: the server already authorized the
 * claim, and an id the server does not list is simply forgotten. A transient failure keeps the id for
 * the next reconnect.
 */
/** One retry of a rate-limited claim confirm list, at the list hold's retry time (#672 B1). */
let gmClaimListRetry: ReturnType<typeof setTimeout> | undefined;
function retryGmClaimListAt(retryAtMs: number): void {
  clearTimeout(gmClaimListRetry);
  gmClaimListRetry = setTimeout(() => {
    gmClaimListRetry = undefined;
    // The recovery checks again that the claim is still this page's and member's, with GM access, before it lists.
    void recoverGmClaimInFlight();
  }, Math.max(0, retryAtMs - Date.now()));
}

async function recoverGmClaimInFlight(): Promise<void> {
  const before = useSessionStore.getState();
  const claim = before.gmClaimInFlight;
  if (!claim) return;
  // A claim this page is still waiting on is not a claim lost to a reload: a reconnect whose resume lands while the
  // reply is out (the member not yet GM) would otherwise forget it, and the reply, dropped by the hydration fence,
  // would find nothing to confirm (#694 round 3). Its own reply installs or confirms it. Likewise a claim whose
  // reply was already dropped and is being watched: the server committed it, and a reconnect whose resume read the
  // member before that commit would otherwise forget it; the watch confirms it once the member reads GM (#694 R23-a).
  // The watch's own confirm stops the watch before it calls this recovery, so this never holds that confirm back.
  if (gmClaimPointersAwaitingReply.has(claim) || droppedGmClaim?.instanceId === claim.instanceId) return;
  const connectGeneration = latestConnectAttemptGeneration;
  /** The claim still belongs to this page and member; `asGm` also needs the member to read GM. */
  const stillCurrent = (asGm = true): boolean => {
    const store = useSessionStore.getState();
    return connectGeneration === latestConnectAttemptGeneration &&
      store.gmClaimInFlight === claim && store.gmInstance === null &&
      store.identityHydrationRevision === before.identityHydrationRevision &&
      store.gmAccessAuthenticatedAt === before.gmAccessAuthenticatedAt &&
      store.session?.id === claim.sessionId && store.session.phase !== 'closed' &&
      store.me?.sessionId === claim.sessionId && store.me.uid === claim.uid && (!asGm || store.me.role === 'gm') &&
      auth().currentUser?.uid === claim.uid;
  };
  const wellFormed = typeof claim.sessionId === 'string' && typeof claim.uid === 'string' &&
    typeof claim.instanceId === 'string' && claim.instanceId.length > 0;
  // A reload right after Join as GM can reach the server before the claim it left behind commits there, so the
  // resume reads the member as a player. Keep that claim and confirm it once the member reads GM on a live link, as
  // for a dropped reply (#672, 0.6.3). A leave, sign-out or newer claim closes the watch; nothing is listed meanwhile.
  if (wellFormed && selectGmAccessAuthenticated(before) && !stillCurrent() && stillCurrent(false)) {
    confirmDroppedGmClaim(claim.instanceId);
    return;
  }
  if (!wellFormed || !stillCurrent() || !selectGmAccessAuthenticated(before)) {
    if (useSessionStore.getState().gmClaimInFlight === claim) useSessionStore.getState().setGmClaimInFlight(null);
    return;
  }
  // While the list is rate-limited for this member and session, nothing is listed and the claim stays remembered; the
  // list is tried again once the server's retry time passes (#672 B1).
  const listHold = gmListRateLimitHold;
  if (listHold && listHold.sessionId === claim.sessionId && listHold.uid === claim.uid && Date.now() < listHold.retryAtMs) {
    retryGmClaimListAt(listHold.retryAtMs);
    return;
  }
  let instances: readonly GmInstance[];
  try {
    instances = await listGmInstances();
  } catch (cause) {
    if (isRateLimitedCommandError(cause)) {
      // The server's limiter answered, not the claim: a committed claim forgotten here could never be adopted, nor
      // named at sign-out (#672 B1, 0.6.3 review F2). Keep it and list again after the server's retry time.
      gmListRateLimitHold = { sessionId: claim.sessionId, uid: claim.uid,
        retryAtMs: Date.now() + (normalizeCommandError(cause).retryAfterSeconds ?? 60) * 1_000 };
      retryGmClaimListAt(gmListRateLimitHold.retryAtMs);
    } else if (!isTransientCommandError(cause) && useSessionStore.getState().gmClaimInFlight === claim) {
      useSessionStore.getState().setGmClaimInFlight(null);
    }
    return;
  }
  if (!stillCurrent()) return;
  const store = useSessionStore.getState();
  store.setGmClaimInFlight(null);
  const committed = instances.find((instance) => instance.id === claim.instanceId &&
    instance.sessionId === claim.sessionId && instance.uid === claim.uid);
  if (committed) store.setGmInstance(committed);
}

export async function listGmInstances(): Promise<readonly GmInstance[]> {
  await ensureSignedIn();
  const session = useSessionStore.getState().session;
  if (!session) throw new ClientGuardError('Join a session before listing GM instances.');
  const call = commandCallable<{ sessionId: string }, { instances: GmInstance[] }>('listGmInstances',
  );
  return (await call({ sessionId: session.id })).data.instances;
}

/** Set the current browser's server-owned ship-console write target. */
export interface GmShipConsoleWriteGrantAuthority {
  readonly sessionId: string;
  readonly uid: string;
  readonly instanceId: string;
  readonly claimedAt: string;
  readonly shipId: string;
}

export async function setGmShipConsoleWriteGrant(
  shipId: string,
  enabled: boolean,
  authority: GmShipConsoleWriteGrantAuthority,
): Promise<boolean> {
  const store = useSessionStore.getState();
  const cleanupAuthority = !enabled;
  if (!cleanupAuthority &&
      (!store.session || !store.me || store.me.role !== 'gm' || !store.gmInstance)) {
    throw new ClientGuardError('An active GM instance is required for ship-console write access.');
  }
  if (!cleanupAuthority) {
    requireFreshSessionAuthority();
    if (
      store.session?.id !== authority.sessionId ||
      store.me?.uid !== authority.uid ||
      store.gmInstance?.id !== authority.instanceId ||
      store.gmInstance?.claimedAt !== authority.claimedAt
    ) {
      throw new ClientGuardError('The GM ship-console authority changed before confirmation.');
    }
  }
  await ensureSignedIn();
  const sessionId = authority.sessionId;
  const instanceId = authority.instanceId;
  const call = commandCallable<{
    sessionId: string; instanceId: string; shipId: string; enabled: boolean; claimedAt: string;
  }, { enabled: boolean; shipId?: string }>('setGmShipConsoleWriteGrant');
  const result = (await call({
    sessionId,
    instanceId,
    shipId,
    enabled,
    claimedAt: authority.claimedAt,
  })).data;
  const current = useSessionStore.getState();
  if (current.gmInstance?.id === instanceId && result.enabled === true) {
    current.setGmInstance({
      ...current.gmInstance,
      shipConsoleWriteGrant: { shipId: result.shipId ?? shipId, grantedAt: new Date().toISOString() },
    });
  } else if (
    current.gmInstance?.id === instanceId &&
    current.gmInstance.shipConsoleWriteGrant?.shipId === shipId &&
    result.enabled === false
  ) {
    const withoutGrant = { ...current.gmInstance };
    delete withoutGrant.shipConsoleWriteGrant;
    current.setGmInstance(withoutGrant);
  }
  return result.enabled === true;
}

export async function getSessionPresence(): Promise<{ connectedPlayers: number }> {
  await ensureSignedIn();
  const session = useSessionStore.getState().session;
  if (!session) throw new ClientGuardError('Join a session before reading presence.');
  const call = commandCallable<{ sessionId: string }, { connectedPlayers: number }>('getSessionPresence',
  );
  return (await call({ sessionId: session.id })).data;
}

export interface PresenceHeartbeatOptions {
  /**
   * The App's last connect attempt did not end with an accepted resume. The
   * snapshot is not fresh, but the server authorizes a heartbeat from its own
   * member record, and skipping it would let the 45 s presence lease expire
   * and release the seat the resume is trying to keep.
   */
  readonly resumeOutstanding?: boolean;
}

export async function refreshPresence(
  activeConsoleRoleId?: string | null,
  { resumeOutstanding = false }: PresenceHeartbeatOptions = {},
): Promise<void> {
  const store = useSessionStore.getState();
  const session = store.session;
  if (!session || !store.me) return;
  const checkpoint = sessionAuthorityCheckpoint(session.id, sessionAuthorityUid(store));
  const instanceId = store.gmInstance?.sessionId === session.id
    ? store.gmInstance.id
    : undefined;
  // A periodic heartbeat may safely stop while authority is stale, unless a
  // resume is outstanding. Explicit console-role claims/releases must fail so
  // callers cannot update local role state as though the server accepted a
  // cache-authorized mutation.
  if (activeConsoleRoleId === undefined) {
    if (resumeOutstanding ? !window.navigator.onLine : !hasFreshSessionAuthority()) return;
  } else {
    requireFreshSessionAuthority();
  }
  await ensureSignedIn();
  const call = commandCallable<{
    sessionId: string; activeConsoleRoleId?: string | null; instanceId?: string;
  }, { sessionId: string; stationSelectionRequired?: boolean }>('refreshPresence',
  );
  let reply: Awaited<ReturnType<typeof call>>;
  try {
    reply = await call({
      sessionId: session.id,
      ...(instanceId ? { instanceId } : {}),
      ...(activeConsoleRoleId === undefined ? {} : { activeConsoleRoleId }),
    });
  } catch (cause) {
    // A refusal is an answer; only a failure with no reply means the server was not reached (#666 BF1).
    reportServerReachability(!isTransientCommandError(cause));
    throw cause;
  }
  reportServerReachability(true);
  const stationSelectionRequired = reply.data.stationSelectionRequired === true;
  if (stationSelectionRequired && useSessionStore.getState().session?.id === session.id) {
    requireStationReselection(checkpoint,
      activeConsoleRoleId === undefined && resumeOutstanding ? heartbeatAnswerIsCurrent : undefined);
  }
  // An accepted Press claim may have dealt a brief this holder missed at the start (#671).
  if (activeConsoleRoleId === 'press-officer') reopenRoleBriefAfterPressClaim();
}

/** What one station entry has already won, carried across its retries. */
interface StationEntryProgress { seatWon: boolean }

/**
 * One station-entry attempt. 'retry' means the claim was answered stale only
 * because a newer snapshot landed while it was in flight: not a lost station,
 * so the entry claims again against the current revision (#461 story 14).
 */
async function selectConsoleRoleAttempt(
  roleId: string,
  progress: StationEntryProgress,
): Promise<'done' | 'retry'> {
  const before = useSessionStore.getState();
  const checkpoint = before.session
    ? sessionAuthorityCheckpoint(before.session.id, sessionAuthorityUid(before))
    : undefined;
  const reselectNotice = before.communicationError?.kind === 'station-selection-required'
    ? before.communicationError : null;
  if (reselectNotice && !deliberateStationChoicePending() &&
      authorityCheckpointIsCurrent(checkpoint)) {
    // A stale route can finish mounting while App redirects this browser back
    // to the station catalog. Do not let that abandoned route immediately
    // reclaim the released seat and erase the explanation. Only a station
    // chosen on the chooser for this notice may request station authority
    // while it shows (#461 story 8).
    return 'done';
  }
  try {
    // A console route is only an intent.  For the canonical setup roster, the
    // first entry into an open core role must win the same server CAS used by
    // the setup seat board before presence can grant console authority.  The
    // Press station has no core seat and keeps its existing exclusive path.
    const targetSeat = before.seats.find((seat) => (seat.roleId ?? seat.id) === roleId);
    // GMs use the existing live-instance presence path; the seat callable
    // deliberately rejects GM identities. Only ordinary players need the
    // first-entry seat CAS before presence grants console authority.
    const isGm = before.me?.role === 'gm';
    // A seat won by an earlier attempt of the same station entry is not
    // claimed again while the seat listener catches up (#461).
    if (!isGm && targetSeat?.status === 'open' && !progress.seatWon) {
      const noticeBeforeClaim = useSessionStore.getState().communicationError;
      const disposition = await claimSeat(targetSeat.id);
      if (disposition !== 'applied') {
        if (disposition === 'stale' && !authorityCheckpointIsCurrent(checkpoint)) {
          // Another session or member is shown now: the notice this claim
          // replaced is not theirs (batch-2 client review finding 2).
          const now = useSessionStore.getState();
          if (now.session?.id !== checkpoint?.sessionId || now.me?.uid !== checkpoint?.uid) return 'done';
          // Not a lost station, so not this claim's generic stale notice:
          // put back the notice it replaced, only if that notice is still
          // the one shown, and claim again (#615).
          const shown = useSessionStore.getState().communicationError;
          if (shown !== noticeBeforeClaim && shown?.kind === 'stale-revision') {
            useSessionStore.getState().setCommunicationError(noticeBeforeClaim);
          }
          return 'retry';
        }
        if (disposition === 'stale') requireStationReselection(checkpoint);
        return 'done';
      }
      progress.seatWon = true;
    } else if (!isGm && !progress.seatWon && (
      targetSeat && targetSeat.holderUid !== before.me?.uid
    )) {
      // A claimed or locked seat is already read-only for this browser.  Do
      // not let the presence callable turn a route visit into role authority
      // while a seat projection is ahead of the presence projection.
      requireStationReselection(checkpoint);
      return 'done';
    }
    await refreshPresence(roleId);
    const notice = useSessionStore.getState().communicationError;
    // A notice this entry raised means the station was refused. The notice a
    // deliberate reselect started under stays until the station is active.
    if (notice?.kind === 'station-selection-required' && notice !== reselectNotice) return 'done';
    const store = useSessionStore.getState();
    if (store.me && authorityCheckpointIsCurrent(checkpoint)) {
      store.setMe({ ...store.me, activeConsoleRoleId: roleId });
      if (reselectNotice && useSessionStore.getState().communicationError === reselectNotice) {
        useSessionStore.getState().setCommunicationError(null);
      }
    }
    return 'done';
  } catch (cause) {
    if (authorityCheckpointIsCurrent(checkpoint)) {
      const error = interception(cause);
      if (error.kind === 'station-selection-required') requireStationReselection(checkpoint);
      else useSessionStore.getState().setCommunicationError(error);
    }
    throw cause;
  }
}

/** How long a console route keeps trying to open its station while live state is away (#461). */
const STATION_ENTRY_BUDGET_MS = 30_000;
const STATION_ENTRY_MAX_ATTEMPTS = 4;

export const STATION_ENTRY_INCOMPLETE_MESSAGE =
  'Your station did not open because the live session has not come back. Choose it again from station select, or ask the facilitator.';

/**
 * Resolve true once this browser holds server-fresh authority for the same
 * session and identity, false when the identity changes or the budget ends.
 */
function waitForFreshSessionAuthority(sessionId: string, uid: string, budgetMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => settle(false), Math.max(0, budgetMs));
    const unsubscribe = useSessionStore.subscribe(check);
    window.addEventListener('online', check);
    function settle(fresh: boolean): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('online', check);
      resolve(fresh);
    }
    function check(): void {
      const state = useSessionStore.getState();
      if (state.session?.id !== sessionId || state.me?.uid !== uid) settle(false);
      else if (hasFreshSessionAuthority()) settle(true);
    }
    check();
  });
}

function isFreshnessRefusal(cause: unknown): boolean {
  return cause instanceof ClientGuardError && cause.message === FRESH_SERVER_AUTHORITY_MESSAGE;
}

/**
 * Station entry from a ship, shuttle or union console route (#461). The route
 * asks once; a brief loss of server-fresh state (a reconnect, a cached
 * listener snapshot) makes this wait for live state and try again, within a
 * finite budget, instead of giving up silently. Each attempt is the ordinary
 * server-authorized claim, so a seat already won is not claimed again. When
 * the budget ends the player is told the station did not open.
 */
export async function selectConsoleRole(roleId: string): Promise<void> {
  const start = useSessionStore.getState();
  const sessionId = start.session?.id;
  const uid = start.me?.uid;
  if (!sessionId || !uid) return;
  const generation = beginStationEntry(roleId);
  const deadline = Date.now() + STATION_ENTRY_BUDGET_MS;
  const sameIdentity = (): boolean => {
    const state = useSessionStore.getState();
    return state.session?.id === sessionId && state.me?.uid === uid;
  };
  const reportIncomplete = (): void => {
    // Never replace the reselect instruction: it already tells the player
    // what to do, and a deliberate choice from the chooser may still enter.
    if (!sameIdentity() ||
        useSessionStore.getState().communicationError?.kind === 'station-selection-required') return;
    useSessionStore.getState().setCommunicationError({
      kind: 'unknown', code: 'station-entry-incomplete', message: STATION_ENTRY_INCOMPLETE_MESSAGE,
    });
  };
  let attempts = 0;
  const progress: StationEntryProgress = { seatWon: false };
  for (;;) {
    if (!stationEntryIsCurrent(generation) || !sameIdentity()) return;
    if (!hasFreshSessionAuthority() &&
        !await waitForFreshSessionAuthority(sessionId, uid, deadline - Date.now())) {
      if (stationEntryIsCurrent(generation)) reportIncomplete();
      return;
    }
    if (!stationEntryIsCurrent(generation)) return;
    const prior = useSessionStore.getState().communicationError;
    try {
      if (await selectConsoleRoleAttempt(roleId, progress) === 'retry') {
        attempts += 1;
        if (attempts >= STATION_ENTRY_MAX_ATTEMPTS || Date.now() >= deadline) {
          reportIncomplete();
          return;
        }
        continue;
      }
    } catch (cause) {
      if (!isFreshnessRefusal(cause) || !sameIdentity()) throw cause;
      // The refusal was this browser's own freshness guard: nothing was sent
      // for the refused step. Put back the notice it replaced, only if the
      // notice now shown is that refusal's own, and try again.
      const shown = useSessionStore.getState().communicationError;
      if (shown !== prior && shown?.message === interception(cause).message) {
        useSessionStore.getState().setCommunicationError(prior);
      }
      attempts += 1;
      if (attempts >= STATION_ENTRY_MAX_ATTEMPTS || Date.now() >= deadline) {
        reportIncomplete();
        return;
      }
      continue;
    }
    return;
  }
}

export { cancelStationEntry } from './stationEntryGeneration';

export async function releaseConsoleRole(): Promise<void> {
  supersedeStationEntry();
  const before = useSessionStore.getState();
  const checkpoint = before.session
    ? sessionAuthorityCheckpoint(before.session.id, sessionAuthorityUid(before))
    : undefined;
  await refreshPresence(null);
  const store = useSessionStore.getState();
  if (!authorityCheckpointIsCurrent(checkpoint)) return;
  if (store.me) store.setMe({ ...store.me, activeConsoleRoleId: null });
  store.setMode('console');
  store.setLastRoute('/console');
}

let latestGmReconciliationGeneration = 0;

export async function reconcileGmAuthority(): Promise<void> {
  const before = useSessionStore.getState();
  const remembered = before.gmInstance;
  if (!remembered) return;
  // While the list is rate-limited, the GM console stays held for recovery and nothing is listed (#692 review N3).
  const listHold = gmListRateLimitHold;
  if (listHold && listHold.sessionId === remembered.sessionId && listHold.uid === remembered.uid &&
      Date.now() < listHold.retryAtMs) {
    before.setGmRecoveryPending(true);
    return;
  }
  const generation = ++latestGmReconciliationGeneration;
  const connectionGeneration = latestConnectAttemptGeneration;
  let memberRevision = before.gmRecoveryMemberRevision;
  const checkpoint = before.session
    ? sessionAuthorityCheckpoint(before.session.id, sessionAuthorityUid(before))
    : undefined;
  const sameInputs = (): boolean => {
    const current = useSessionStore.getState();
    return generation === latestGmReconciliationGeneration &&
      connectionGeneration === latestConnectAttemptGeneration &&
      current.identityHydrationRevision === before.identityHydrationRevision &&
      current.gmRecoveryMemberRevision === memberRevision &&
      current.me?.connectionGeneration === before.me?.connectionGeneration &&
      current.mode === before.mode && current.lastRoute === before.lastRoute &&
      authorityCheckpointIsCurrent(checkpoint, true) &&
      auth().currentUser?.uid === remembered.uid && current.me?.uid === remembered.uid &&
      current.gmInstance?.id === remembered.id &&
      current.gmInstance.sessionId === remembered.sessionId &&
      current.gmInstance.uid === remembered.uid &&
      current.gmInstance.claimedAt === remembered.claimedAt &&
      current.gmAccessAuthenticatedAt === before.gmAccessAuthenticatedAt;
  };
  const clearRemembered = (): void => {
    const store = useSessionStore.getState();
    store.setGmInstance(null);
    store.setGmRecoveryPending(false);
    store.setMode(null);
    store.setLastRoute('/roles');
  };
  let instances: readonly GmInstance[];
  try {
    instances = await listGmInstances();
  } catch (cause) {
    if (isRateLimitedCommandError(cause)) {
      // The server answered: the link and the session view are current, only the list waits out its window (N3).
      gmListRateLimitHold = { sessionId: remembered.sessionId, uid: remembered.uid,
        retryAtMs: Date.now() + (normalizeCommandError(cause).retryAfterSeconds ?? 60) * 1_000 };
      if (sameInputs()) useSessionStore.getState().setGmRecoveryPending(true);
    } else if (sameInputs()) {
      const store = useSessionStore.getState();
      store.setGmRecoveryPending(true);
      store.setSessionSnapshotFreshness('cache');
      store.setConnection('offline');
    }
    throw cause;
  }
  if (!sameInputs()) return;
  const current = instances.find((instance) => instance.id === remembered.id &&
    instance.sessionId === remembered.sessionId && instance.uid === remembered.uid);
  if (current) {
    const store = useSessionStore.getState();
    store.setGmInstance(current);
    // An ordinary list refresh never changes the member's role. A reconnect
    // remains held until its own member projection also confirms GM authority.
    store.setGmRecoveryPending(store.gmRecoveryPending && store.me?.role !== 'gm');
    return;
  }
  if (!selectGmAccessAuthenticated(before)) {
    clearRemembered();
    return;
  }
  const store = useSessionStore.getState();
  store.setGmRecoveryPending(true);
  store.setConnection('connecting');
  // The saved descriptor locates the original claim. It carries no live
  // privilege while the server decides whether natural recovery is allowed.
  const descriptor = { ...remembered, responsibilities: [] };
  delete descriptor.shipConsoleWriteGrant;
  delete descriptor.responsibility;
  store.setGmInstance(descriptor);
  if (store.me) store.setMe({ ...store.me, role: 'player' });
  // The provisional demotion is local. Subsequent SDK callbacks, including
  // an identical role=player, are newer authority and invalidate this attempt.
  memberRevision = useSessionStore.getState().gmRecoveryMemberRevision;
  const call = commandCallable<{
    sessionId: string; instanceId: string; name: string; deviceLabel: string;
    resume: true; expectedClaimedAt: string;
  }, { instance: GmInstance }>('claimGmInstance');
  let reply: { instance: GmInstance };
  try {
    reply = (await call({ sessionId: remembered.sessionId, instanceId: remembered.id,
      name: remembered.name, deviceLabel: remembered.deviceLabel,
      resume: true, expectedClaimedAt: remembered.claimedAt })).data;
  } catch (cause) {
    if (!sameInputs()) return;
    const code = (errorCode(cause) ?? '').replace(/^functions\//, '');
    if (['permission-denied', 'not-found', 'failed-precondition', 'already-exists'].includes(code)) {
      clearRemembered();
      return;
    }
    store.setSessionSnapshotFreshness('cache');
    store.setConnection('offline');
    throw cause;
  }
  if (!sameInputs()) return;
  const recovered = reply?.instance;
  if (!recovered || recovered.id !== remembered.id || recovered.uid !== remembered.uid ||
      recovered.sessionId !== remembered.sessionId || typeof recovered.name !== 'string' ||
      typeof recovered.deviceLabel !== 'string' || typeof recovered.claimedAt !== 'string' ||
      !Number.isFinite(Date.parse(recovered.claimedAt)) ||
      new Date(recovered.claimedAt).toISOString() !== recovered.claimedAt ||
      recovered.shipConsoleWriteGrant !== undefined) {
    clearRemembered();
    throw new ClientGuardError('The GM recovery response was malformed or belonged to another actor.');
  }
  // The claim can commit before its reply arrives. Re-read the existing live
  // manifest: it requires a current GM member and this exact browser lease.
  let confirmed: GmInstance | undefined;
  try {
    confirmed = (await listGmInstances()).find((instance) => instance.id === recovered.id &&
      instance.sessionId === recovered.sessionId && instance.uid === recovered.uid &&
      instance.claimedAt === recovered.claimedAt);
  } catch (cause) {
    if (!sameInputs()) return;
    const code = (errorCode(cause) ?? '').replace(/^functions\//, '');
    if (['permission-denied', 'not-found', 'failed-precondition'].includes(code)) {
      clearRemembered();
      return;
    }
    store.setSessionSnapshotFreshness('cache');
    store.setConnection('offline');
    throw cause;
  }
  if (!sameInputs()) return;
  if (!confirmed) { clearRemembered(); return; }
  const latest = useSessionStore.getState();
  if (latest.me) latest.setMe({ ...latest.me, role: 'gm' });
  latest.setGmInstance(confirmed);
  latest.setGmRecoveryPending(false);
  latest.setMode(before.mode);
  latest.setLastRoute(before.lastRoute);
}

export async function kickGmInstance(targetInstanceId: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before kicking an instance.');
  return sendOrQueue({
    id: commandId(),
    kind: 'kickGmInstance',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      targetInstanceId,
      requestId: commandId(),
    },
    createdAt: new Date().toISOString(),
  });
}

export async function kickPlayer(targetUid: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before kicking a player.');
  return sendOrQueue({
    id: commandId(),
    kind: 'kickPlayer',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      targetUid,
      requestId: commandId(),
    },
    createdAt: new Date().toISOString(),
  });
}

export async function releaseGmInstance(): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) return 'applied';
  return sendOrQueue({
    id: commandId(),
    kind: 'releaseGmInstance',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      targetInstanceId: store.gmInstance.id,
      requestId: commandId(),
    },
    createdAt: new Date().toISOString(),
  });
}

export async function setCapybaraEnabled(
  capybaraEnabled: boolean,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing ship availability.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setCapybaraEnabled',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      capybaraEnabled,
    },
    createdAt: new Date().toISOString(),
  });
}

export async function setDioneEnabled(dioneEnabled: boolean): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing ship availability.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setDioneEnabled',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      dioneEnabled,
    },
    createdAt: new Date().toISOString(),
  });
}

export async function setPressEnabled(pressEnabled: boolean): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing Press availability.');
  }
  const expectedRevision =
    Number.isSafeInteger(store.session.pressAvailabilityRevision) &&
    (store.session.pressAvailabilityRevision as number) >= 0
      ? store.session.pressAvailabilityRevision as number
      : 0;
  return sendOrQueue({
    id: commandId(),
    kind: 'setPressEnabled',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      pressEnabled,
      expectedRevision,
    },
    createdAt: new Date().toISOString(),
  });
}

export interface ShipNavigationMoveCommittedReply extends Partial<VesselActionEnvelope> {
  readonly status?: never;
  readonly shipId: string;
  readonly origin: string;
  readonly destination: string;
  readonly stardate: string;
}

export interface ShipNavigationMoveStaleReply extends Partial<VesselActionEnvelope> {
  readonly status: 'stale';
  readonly shipId: string;
  readonly currentRevision: number;
}

export type ShipNavigationMoveReply =
  | ShipNavigationMoveCommittedReply
  | ShipNavigationMoveStaleReply;

export interface ShipStoreScavengeAllocation {
  readonly recipientShipId: string;
  readonly resources: Readonly<Partial<Record<ResourceId, number>>>;
}

export type ShipStoreScavengeReply =
  | (VesselActionEnvelope & {
    readonly status: 'committed';
    readonly sourceShipId: string;
    readonly transfers: readonly ShipStoreScavengeAllocation[];
    readonly inventories: Readonly<Record<string, ShipResourceInventory>>;
    readonly revisions: Readonly<Record<string, number>>;
  })
  | (VesselActionEnvelope & {
    readonly status: 'stale';
    readonly sourceShipId: string;
    readonly currentRevision: number;
  });

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeLedgerAmount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validScavengeInventory(
  value: unknown,
  template: ShipResourceInventory | undefined,
): value is ShipResourceInventory {
  if (!isPlainRecord(value) || !template) return false;
  const expectedKeys = Object.keys(template).sort();
  const actualKeys = Object.keys(value).sort();
  return expectedKeys.length === actualKeys.length &&
    expectedKeys.every((key, index) => key === actualKeys[index] && isSafeLedgerAmount(value[key]));
}

function requireShipStoreScavengeReply(
  value: unknown,
  expected: {
    readonly session: GameSession;
    readonly actorUid: string | undefined;
    readonly requestId: string;
    readonly sourceShipId: string;
    readonly allocations: Readonly<Record<string, Partial<Record<ResourceId, number>>>>;
  },
): ShipStoreScavengeReply {
  if (!isPlainRecord(value) || (value.status !== 'committed' && value.status !== 'stale') ||
      value.sourceShipId !== expected.sourceShipId || value.actorUid !== expected.actorUid ||
      value.vesselId !== expected.sourceShipId || value.idempotencyKey !== expected.requestId ||
      typeof value.auditId !== 'string' || value.auditId.length === 0 ||
      !(typeof value.actorRoleId === 'string' || value.actorRoleId === null) ||
      !isSafeLedgerAmount(value.turn) || sessionPhase(value.phase) === undefined ||
      !isSafeLedgerAmount(value.revision)) {
    throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
  }
  if (value.status === 'stale') {
    if (!isSafeLedgerAmount(value.currentRevision) || value.revision !== value.currentRevision) {
      throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
    }
    return value as unknown as ShipStoreScavengeReply;
  }

  if (!isPlainRecord(value.inventories) || !isPlainRecord(value.revisions) ||
      !Array.isArray(value.transfers)) {
    throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
  }
  const affectedShipIds = [expected.sourceShipId, ...Object.keys(expected.allocations)].sort();
  if (Object.keys(value.inventories).sort().join('\u0000') !== affectedShipIds.join('\u0000') ||
      Object.keys(value.revisions).sort().join('\u0000') !== affectedShipIds.join('\u0000')) {
    throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
  }
  for (const shipId of affectedShipIds) {
    if (!isSafeLedgerAmount(value.revisions[shipId]) ||
        !validScavengeInventory(
          value.inventories[shipId],
          resourcesForShip(shipId, expected.session.shipResources),
        )) {
      throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
    }
  }
  if (value.revisions[expected.sourceShipId] !== value.revision) {
    throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
  }
  const transfers = new Map<string, Record<string, unknown>>();
  for (const transfer of value.transfers) {
    if (!isPlainRecord(transfer) || typeof transfer.recipientShipId !== 'string' ||
        !isPlainRecord(transfer.resources) || transfers.has(transfer.recipientShipId)) {
      throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
    }
    transfers.set(transfer.recipientShipId, transfer.resources);
  }
  for (const [recipientShipId, allocation] of Object.entries(expected.allocations)) {
    const transfer = transfers.get(recipientShipId);
    const expectedEntries = Object.entries(allocation).sort(([left], [right]) => left.localeCompare(right));
    const actualEntries = transfer
      ? Object.entries(transfer).sort(([left], [right]) => left.localeCompare(right))
      : [];
    if (JSON.stringify(actualEntries) !== JSON.stringify(expectedEntries)) {
      throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
    }
  }
  if (transfers.size !== Object.keys(expected.allocations).length) {
    throw new ClientGuardError('The server returned an invalid destroyed-ship store result.');
  }
  return value as unknown as ShipStoreScavengeReply;
}

/** GM-only, atomic reconciliation of every retained store on a destroyed ship. */
export async function scavengeDestroyedShipStores(
  sourceShipId: string,
  allocations: Readonly<Record<string, Partial<Record<ResourceId, number>>>>,
): Promise<ShipStoreScavengeReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before scavenging a destroyed ship.');
  }
  requireFreshSessionAuthority();
  const payload = {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    sourceShipId,
    allocations,
    requestId: commandId(),
    expectedRevision: store.session.vesselActionRevisions?.[sourceShipId] ?? 0,
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('scavengeDestroyedShipStores',
    );
    const reply = requireShipStoreScavengeReply((await call(payload)).data, {
      session: store.session,
      actorUid: sessionAuthorityUid(store),
      requestId: payload.requestId,
      sourceShipId,
      allocations,
    });
    const current = useSessionStore.getState().session;
    if (!current || current.id !== payload.sessionId || !authorityCheckpointIsCurrent(checkpoint)) {
      return reply;
    }
    if (reply.status === 'stale') {
      const localRevision = current.vesselActionRevisions?.[sourceShipId] ?? 0;
      if (reply.currentRevision >= localRevision) {
        dispatchSessionPatch(store.session, {
          vesselActionRevisions: {
            ...(current.vesselActionRevisions ?? {}),
            [sourceShipId]: reply.currentRevision,
          },
        });
      }
      recordStaleAuthorityReply();
      return reply;
    }
    dispatchSessionPatch(store.session, {
      shipResources: { ...(current.shipResources ?? {}), ...reply.inventories },
      vesselActionRevisions: { ...(current.vesselActionRevisions ?? {}), ...reply.revisions },
    });
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

interface ShipConsoleLockCommittedReply extends Partial<VesselActionEnvelope> {
  readonly status?: never;
  readonly shipId: string;
  readonly locked: boolean;
  readonly revision?: number;
}

interface ShipConsoleLockStaleReply extends Partial<VesselActionEnvelope> {
  readonly status: 'stale';
  readonly shipId: string;
  readonly currentRevision: number;
}

type ShipConsoleLockReply = ShipConsoleLockCommittedReply | ShipConsoleLockStaleReply;

/** GM-only, immediate movement; a relocation must never sit in an offline outbox. */
export async function moveShipToLocation(
  shipId: string,
  destination: string,
): Promise<ShipNavigationMoveReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before moving a ship.');
  }
  requireFreshSessionAuthority();
  const payload = {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    shipId,
    destination,
    requestId: commandId(),
    expectedRevision: store.session.vesselActionRevisions?.[shipId] ?? 0,
  };
  const checkpoint = sessionAuthorityCheckpoint(
    payload.sessionId,
    sessionAuthorityUid(store),
  );
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, ShipNavigationMoveReply>('moveShipToLocation',
    );
    const reply = (await call(payload)).data;
    if (reply.status === 'stale') {
      const current = useSessionStore.getState().session;
      if (current?.id === payload.sessionId && authorityCheckpointIsCurrent(checkpoint)) {
        const localRevision = current.vesselActionRevisions?.[shipId] ?? 0;
        if (reply.currentRevision >= localRevision) {
          dispatchSessionPatch(store.session, {
            vesselActionRevisions: {
              ...(current.vesselActionRevisions ?? {}),
              [shipId]: reply.currentRevision,
            },
          });
        }
        recordStaleAuthorityReply();
      }
      return reply;
    }
    const current = useSessionStore.getState().session;
    if (current?.id === payload.sessionId && authorityCheckpointIsCurrent(checkpoint)) {
      dispatchSessionPatch(store.session, {
        shipGalacticCoordinates: {
          ...current.shipGalacticCoordinates,
          [shipId]: reply.destination,
        },
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          ...(reply.revision === undefined ? {} : { [shipId]: reply.revision }),
        },
      });
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Ship-role or GM control for the travel lock; this is also immediate. */
export async function setShipConsoleLock(
  shipId: string,
  locked: boolean,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) {
    throw new ClientGuardError('Join a session before changing the ICN console lock.');
  }
  requireFreshSessionAuthority();
  const payload = {
    sessionId: store.session.id,
    shipId,
    locked,
    requestId: commandId(),
    expectedRevision: store.session.vesselActionRevisions?.[shipId] ?? 0,
    ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, ShipConsoleLockReply>('setShipConsoleLock',
    );
    const reply = (await call(payload)).data;
    if (reply.status === 'stale') {
      const current = useSessionStore.getState().session;
      if (current?.id === payload.sessionId && authorityCheckpointIsCurrent(checkpoint)) {
        const localRevision = current.vesselActionRevisions?.[shipId] ?? 0;
        if (reply.currentRevision >= localRevision) {
          dispatchSessionPatch(store.session, {
            vesselActionRevisions: {
              ...(current.vesselActionRevisions ?? {}),
              [shipId]: reply.currentRevision,
            },
          });
        }
        recordStaleAuthorityReply();
      }
      return 'stale';
    }
    if (reply.shipId !== shipId || typeof reply.locked !== 'boolean') {
      throw new ClientGuardError('The server returned an invalid console-lock result.');
    }
    const current = useSessionStore.getState().session;
    if (current?.id === payload.sessionId && authorityCheckpointIsCurrent(checkpoint)) {
      dispatchSessionPatch(store.session, {
        shipConsoleLocks: {
          ...current.shipConsoleLocks,
          [reply.shipId]: reply.locked,
        },
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          ...(reply.revision === undefined ? {} : { [shipId]: reply.revision }),
        },
      });
    }
    return 'applied';
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export interface JumpShipReply extends Partial<VesselActionEnvelope> {
  readonly status: 'integrity-locked' | 'integrity-lockout' | 'drive-failure' | 'fuel-shortage' |
    'not-charged' | 'jumped' | 'stale';
  readonly shipId: string;
  readonly origin?: string;
  readonly destination?: string;
  readonly integrityLockedUntil?: string;
  readonly length?: 'short' | 'medium' | 'long';
  readonly fuelCost?: number;
  readonly remainingFuel?: number;
  readonly fuelSpent?: number;
  readonly ramScoopOreGain?: number;
  readonly remainingOre?: number;
  readonly requiredFuel?: number;
  readonly availableFuel?: number;
  readonly failureRequestId?: string;
  readonly failureRoll?: number;
  readonly failureThreshold?: number;
  readonly emergency?: boolean;
  readonly damage?: ShipDamageState;
  readonly damageDraws?: readonly { readonly card: string; readonly systemId: string; readonly systemName: string }[];
  readonly currentRevision?: number;
  readonly state?: ShipJumpState;
  readonly transition?: ShipJumpTransition;
  readonly pursuitEmergencyWindow?: PursuitEmergencyWindow;
  readonly pursuitEmergencyWindowCleared?: boolean;
  readonly phase?: GameSession['phase'];
  readonly gameOutcome?: GameSession['gameOutcome'];
}

function withoutPursuitEmergencyWindow<T extends object>(session: T): Omit<T, 'pursuitEmergencyWindow'> {
  const projected = { ...session } as T & { pursuitEmergencyWindow?: PursuitEmergencyWindow };
  delete projected.pursuitEmergencyWindow;
  return projected as Omit<T, 'pursuitEmergencyWindow'>;
}

export interface JumpShipAttempt {
  readonly sessionId: string;
  readonly shipId: string;
  readonly destination?: string;
  readonly blind?: true;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly instanceId?: string;
  readonly emergency?: boolean;
  readonly failureRequestId?: string;
}

/** Capture one immutable request identity so a lost acknowledgement can be retried exactly. */
export function createJumpShipAttempt(
  shipId: string,
  destination: string | undefined,
  options: { readonly emergency?: boolean; readonly failureRequestId?: string; readonly blind?: boolean } = {},
): JumpShipAttempt {
  if (options.blind === true) {
    if (destination !== undefined || options.emergency === true || options.failureRequestId !== undefined) {
      throw new ClientGuardError('Blind jumps cannot include a destination or emergency adjudication.');
    }
  } else if (typeof destination !== 'string' || !/^\d{4}$/.test(destination)) {
    throw new ClientGuardError('A printed four-digit destination is required for a standard jump.');
  }
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join a session before jumping.');
  requireFreshSessionAuthority();
  return {
    sessionId: store.session.id,
    shipId,
    ...(destination === undefined ? {} : { destination }),
    ...(options.blind === true ? { blind: true as const } : {}),
    requestId: commandId(),
    expectedRevision: store.session.vesselActionRevisions?.[shipId] ?? 0,
    ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
    ...(options.emergency ? { emergency: true } : {}),
    ...(options.failureRequestId ? { failureRequestId: options.failureRequestId } : {}),
  };
}

export function isJumpShipOutcomeUncertain(cause: unknown): boolean {
  return causeOutcomeUnknown(cause);
}

export interface FailedJumpSummary {
  readonly requestId: string;
  readonly shipId: string;
  readonly origin: string;
  readonly destination: string;
  readonly failureStatus: 'fuel-shortage' | 'drive-failure' | 'wrong-destination';
  readonly failureRevision: number;
  readonly currentTurn: number;
  readonly fuelAtFailure: number;
  readonly requiredFuel?: number;
  readonly failureRoll?: number;
  readonly failureThreshold?: number;
}

export interface UnresolvedJumpFailuresReply {
  readonly failures: readonly FailedJumpSummary[];
  /** The authority changed during the read, so no old-session data is exposed. */
  readonly stale?: boolean;
}

export const FAILED_JUMP_CONSEQUENCES = [
  'nothing-happens',
  'full-d6-damage',
  'half-d6-damage',
  'wrong-location',
  'wrong-location-full-d6-damage',
  'wrong-location-half-d6-damage',
] as const;
export type FailedJumpConsequence = (typeof FAILED_JUMP_CONSEQUENCES)[number];

export interface FailedJumpAdjudicationAttempt {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly failureRequestId: string;
  readonly shipId: string;
  readonly destination?: string;
  readonly consequence: FailedJumpConsequence;
}

export interface FailedJumpAdjudicationReply extends Partial<VesselActionEnvelope> {
  readonly status: 'jumped' | 'delayed' | 'stale';
  readonly shipId: string;
  readonly consequence?: FailedJumpConsequence;
  readonly origin?: string;
  readonly destination?: string;
  readonly remainingFuel?: number;
  readonly fuelSpent?: number;
  readonly failureRoll?: number;
  readonly damage?: ShipDamageState;
  readonly damageDraws?: readonly { readonly card: string; readonly systemId: string; readonly systemName: string }[];
  readonly damageCount?: number;
  readonly state?: ShipJumpState;
  readonly transition?: ShipJumpTransition;
  readonly currentRevision?: number;
  readonly pursuitEmergencyWindow?: PursuitEmergencyWindow;
  readonly pursuitEmergencyWindowCleared?: boolean;
  readonly phase?: GameSession['phase'];
  readonly gameOutcome?: GameSession['gameOutcome'];
}

function requireFailedJumpSummary(value: unknown): FailedJumpSummary {
  if (!isPlainRecord(value) || typeof value.requestId !== 'string' ||
      typeof value.shipId !== 'string' || typeof value.origin !== 'string' ||
      typeof value.destination !== 'string' ||
      !['fuel-shortage', 'drive-failure', 'wrong-destination'].includes(String(value.failureStatus)) ||
      !isSafeLedgerAmount(value.failureRevision) || !isSafeLedgerAmount(value.currentTurn) ||
      !isSafeLedgerAmount(value.fuelAtFailure) ||
      (value.requiredFuel !== undefined && !isSafeLedgerAmount(value.requiredFuel)) ||
      (value.failureRoll !== undefined && (!isSafeLedgerAmount(value.failureRoll) || value.failureRoll < 1 || value.failureRoll > 6)) ||
      (value.failureThreshold !== undefined && (!isSafeLedgerAmount(value.failureThreshold) || value.failureThreshold < 1 || value.failureThreshold > 6))) {
    throw new ClientGuardError('The server returned an invalid unresolved jump failure.');
  }
  return value as unknown as FailedJumpSummary;
}

/** Read the current private failure list through the active facilitator instance only. */
export async function listUnresolvedJumpFailures(): Promise<UnresolvedJumpFailuresReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || store.me?.role !== 'gm') {
    throw new ClientGuardError('Claim GM before reviewing failed jumps.');
  }
  requireFreshSessionAuthority();
  const payload = { sessionId: store.session.id, instanceId: store.gmInstance.id };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('listUnresolvedJumpFailures');
    const reply = (await call(payload)).data;
    if (!isPlainRecord(reply) || !Array.isArray(reply.failures)) {
      throw new ClientGuardError('The server returned an invalid failed-jump list.');
    }
    const failures = reply.failures.map(requireFailedJumpSummary);
    if (!authorityCheckpointIsCurrent(checkpoint)) return { failures: [], stale: true };
    return { failures };
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export function createFailedJumpAdjudicationAttempt(
  failure: FailedJumpSummary,
  destination: string | undefined,
  consequence: FailedJumpConsequence,
): FailedJumpAdjudicationAttempt {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || store.me?.role !== 'gm') {
    throw new ClientGuardError('Claim GM before adjudicating a failed jump.');
  }
  if (!FAILED_JUMP_CONSEQUENCES.includes(consequence) ||
      (consequence === 'nothing-happens' ? destination !== undefined :
        typeof destination !== 'string' || !/^\d{4}$/.test(destination))) {
    throw new ClientGuardError('Choose a documented consequence and any required printed destination before adjudicating.');
  }
  requireFreshSessionAuthority();
  return {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedRevision: failure.failureRevision,
    failureRequestId: failure.requestId,
    shipId: failure.shipId,
    ...(destination === undefined ? {} : { destination }),
    consequence,
  };
}

export function isFailedJumpOutcomeUncertain(cause: unknown): boolean {
  return isJumpShipOutcomeUncertain(cause);
}

/** Submit or exactly retry one facilitator adjudication against a captured failure. */
export async function adjudicateFailedJump(
  attempt: FailedJumpAdjudicationAttempt,
): Promise<FailedJumpAdjudicationReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || store.me?.role !== 'gm') {
    throw new ClientGuardError('Claim GM before adjudicating a failed jump.');
  }
  requireFreshSessionAuthority();
  if (store.session.id !== attempt.sessionId || store.gmInstance.id !== attempt.instanceId) {
    throw new ClientGuardError('Reconnect to the original facilitator session before retrying this adjudication.');
  }
  const payload = {
    sessionId: attempt.sessionId,
    instanceId: attempt.instanceId,
    requestId: attempt.requestId,
    expectedRevision: attempt.expectedRevision,
    failureRequestId: attempt.failureRequestId,
    ...(attempt.destination === undefined ? {} : { destination: attempt.destination }),
    consequence: attempt.consequence,
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, FailedJumpAdjudicationReply>('adjudicateFailedJump');
    const reply = (await call(payload)).data;
    const current = useSessionStore.getState().session;
    if (current?.id === payload.sessionId && authorityCheckpointIsCurrent(checkpoint)) {
      if (reply.status === 'stale') {
        const localRevision = current.vesselActionRevisions?.[attempt.shipId] ?? 0;
        const currentRevision = reply.currentRevision ?? reply.revision;
        if (currentRevision !== undefined && currentRevision >= localRevision) {
          dispatchSessionPatch(store.session, {
            vesselActionRevisions: {
              ...(current.vesselActionRevisions ?? {}),
              [attempt.shipId]: currentRevision,
            },
          });
        }
        recordStaleAuthorityReply();
        return reply;
      }
      if (reply.shipId !== attempt.shipId || reply.consequence !== attempt.consequence ||
          (reply.status === 'jumped' && reply.destination !== attempt.destination)) {
        throw new ClientGuardError('The server returned an adjudication for a different jump.');
      }
      const localRevision = current.vesselActionRevisions?.[attempt.shipId] ?? 0;
      if (!Number.isSafeInteger(reply.revision) || (reply.revision as number) < localRevision) {
        return reply;
      }
      const resource = current.shipResources?.[attempt.shipId];
      const normalizedResource = resource ? resourcesForShip(attempt.shipId, current.shipResources) : undefined;
      const nextSession: GameSession = {
        ...current,
        ...(reply.status === 'jumped' ? { shipGalacticCoordinates: {
          ...(current.shipGalacticCoordinates ?? {}),
          [attempt.shipId]: reply.destination!,
        } } : {}),
        ...(current.shipResources && normalizedResource && reply.remainingFuel !== undefined ? {
          shipResources: {
            ...current.shipResources,
            [attempt.shipId]: { ...normalizedResource, fuel: reply.remainingFuel },
          },
        } : {}),
        ...(reply.damage ? { shipDamage: { ...(current.shipDamage ?? {}), [attempt.shipId]: reply.damage } } : {}),
        ...(reply.state ? { shipJumpStates: { ...current.shipJumpStates, [attempt.shipId]: reply.state } } : {}),
        ...(reply.transition ? { shipJumpTransitions: { ...current.shipJumpTransitions, [attempt.shipId]: reply.transition } } : {}),
        ...(reply.pursuitEmergencyWindow ? { pursuitEmergencyWindow: reply.pursuitEmergencyWindow } : {}),
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          ...(reply.revision === undefined ? {} : { [attempt.shipId]: reply.revision }),
        },
      };
      const projectedSession: GameSession = reply.pursuitEmergencyWindowCleared
        ? withoutPursuitEmergencyWindow(nextSession) as GameSession
        : nextSession;
      if (reply.phase === 'failure') {
        const terminalSession = {
          ...withoutPursuitEmergencyWindow(projectedSession), phase: 'failure' as const,
          ...(reply.gameOutcome ? { gameOutcome: reply.gameOutcome } : {}),
        };
        delete terminalSession.turnPhase;
        delete terminalSession.turnState;
        delete terminalSession.turnStartAnnouncement;
        dispatchSessionEvent({ type: 'command-result', basis: store.session, session: terminalSession });
      } else {
        dispatchSessionEvent({ type: 'command-result', basis: store.session, session: projectedSession });
      }
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Submit one captured, powered, coordinate-locked jump request to the authoritative drive. */
export async function jumpShip(attempt: JumpShipAttempt): Promise<JumpShipReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join a session before jumping.');
  requireFreshSessionAuthority();
  if (store.session.id !== attempt.sessionId) throw new ClientGuardError('Rejoin the original session before retrying this jump.');
  const payload = {
    sessionId: attempt.sessionId,
    shipId: attempt.shipId,
    ...(attempt.blind === true ? { blind: true } : { destination: attempt.destination }),
    requestId: attempt.requestId,
    expectedRevision: attempt.expectedRevision,
    ...(attempt.instanceId === undefined ? {} : { instanceId: attempt.instanceId }),
    ...(attempt.emergency ? { emergency: true } : {}),
    ...(attempt.failureRequestId === undefined ? {} : { failureRequestId: attempt.failureRequestId }),
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, JumpShipReply>('jumpShip');
    const reply = (await call(payload)).data;
    const current = useSessionStore.getState().session;
    if (current?.id === payload.sessionId && authorityCheckpointIsCurrent(checkpoint)) {
      if (reply.status === 'stale') {
        const localRevision = current.vesselActionRevisions?.[attempt.shipId] ?? 0;
        const currentRevision = reply.currentRevision ?? reply.revision;
        if (currentRevision !== undefined && currentRevision >= localRevision) {
          dispatchSessionPatch(store.session, {
            vesselActionRevisions: {
              ...(current.vesselActionRevisions ?? {}),
              [attempt.shipId]: currentRevision,
            },
          });
        }
        recordStaleAuthorityReply();
        return reply;
      }
      const localRevision = current.vesselActionRevisions?.[attempt.shipId] ?? 0;
      if (!Number.isSafeInteger(reply.revision) || (reply.revision as number) < localRevision) {
        return reply;
      }
      const currentResource = current.shipResources?.[attempt.shipId];
      const normalizedResource = currentResource
        ? resourcesForShip(attempt.shipId, current.shipResources)
        : undefined;
      const ramScoopOreGain = Number.isSafeInteger(reply.ramScoopOreGain) &&
        (reply.ramScoopOreGain as number) > 0 ? reply.ramScoopOreGain as number : 0;
      const remainingOre = Number.isSafeInteger(reply.remainingOre) &&
        (reply.remainingOre as number) >= 0 ? reply.remainingOre as number : undefined;
      const nextSession: GameSession = {
        ...current,
        ...(reply.status === 'jumped' ? {
          shipGalacticCoordinates: {
            ...current.shipGalacticCoordinates,
            [attempt.shipId]: reply.destination ?? current.shipGalacticCoordinates?.[attempt.shipId] ?? '0000',
          },
          ...(reply.damage ? {
            shipDamage: { ...(current.shipDamage ?? {}), [attempt.shipId]: reply.damage },
          } : {}),
          ...(current.shipResources && reply.remainingFuel !== undefined && normalizedResource
            ? { shipResources: {
              ...current.shipResources,
              [attempt.shipId]: {
                ...normalizedResource,
                fuel: reply.remainingFuel,
                ...(ramScoopOreGain > 0 && remainingOre !== undefined ? { ore: remainingOre } : {}),
              },
            } }
            : {}),
        } : {}),
        ...(reply.state ? {
          shipJumpStates: { ...current.shipJumpStates, [attempt.shipId]: reply.state },
        } : {}),
        ...(reply.transition ? {
          shipJumpTransitions: { ...current.shipJumpTransitions, [attempt.shipId]: reply.transition },
        } : {}),
        ...(reply.pursuitEmergencyWindow ? { pursuitEmergencyWindow: reply.pursuitEmergencyWindow } : {}),
        vesselActionRevisions: {
          ...(current.vesselActionRevisions ?? {}),
          ...(reply.revision === undefined ? {} : { [attempt.shipId]: reply.revision }),
        },
      };
      const projectedSession: GameSession = reply.pursuitEmergencyWindowCleared
        ? withoutPursuitEmergencyWindow(nextSession) as GameSession
        : nextSession;
      if (reply.phase === 'failure') {
        const terminalSession = {
          ...withoutPursuitEmergencyWindow(projectedSession), phase: 'failure' as const,
          ...(reply.gameOutcome ? { gameOutcome: reply.gameOutcome } : {}),
        };
        delete terminalSession.turnPhase;
        delete terminalSession.turnState;
        delete terminalSession.turnStartAnnouncement;
        dispatchSessionEvent({ type: 'command-result', basis: store.session, session: terminalSession });
      } else {
        dispatchSessionEvent({ type: 'command-result', basis: store.session, session: projectedSession });
      }
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export async function setGmControlsLocked(locked: boolean): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing the GM registration lock.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setGmControlsLocked',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      locked,
    },
    createdAt: new Date().toISOString(),
  });
}

export async function setDebriefMode(active: boolean): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing debrief mode.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setDebriefMode',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      active,
    },
    createdAt: new Date().toISOString(),
  });
}

/** The server's committed lifecycle result for a debrief command. */
export interface DebriefLifecycleReply {
  readonly phase: 'debrief' | 'closed';
  readonly committed: boolean;
  readonly cycle: number;
  readonly result: 'success' | 'failure' | 'completed';
}

async function runDebriefLifecycle(callable: 'beginSessionDebrief' | 'closeSession'): Promise<DebriefLifecycleReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before changing the session debrief.');
  await ensureSignedIn();
  const phase = callable === 'closeSession' ? 'closed' : 'debrief';
  const { data } = await commandCallable<{ sessionId: string; instanceId: string; requestId: string }, unknown>(callable)(
    { sessionId: store.session.id, instanceId: store.gmInstance.id, requestId: commandId() });
  const raw = isPlainRecord(data) ? data : undefined;
  if (raw?.phase !== phase || typeof raw.committed !== 'boolean' || !Number.isSafeInteger(raw.cycle) ||
      !['success', 'failure', 'completed'].includes(String(raw.result))) {
    throw new ClientGuardError('The server returned an unreadable debrief result.');
  }
  return raw as unknown as DebriefLifecycleReply;
}

/** A live GM freezes the authoritative ending into the session's one debrief. */
export const beginSessionDebrief = () => runDebriefLifecycle('beginSessionDebrief');

/** A live GM closes the reviewed debrief; the frozen result stays readable to entitled members. */
export const closeSession = () => runDebriefLifecycle('closeSession');

interface TurnAdvanceReply {
  readonly currentTurn: number;
  readonly status?: 'complete' | 'committed' | 'replayed';
  readonly mode?: 'demo';
  readonly finalCycle?: 1;
  readonly title?: 'Demo complete';
  readonly message?: 'Demo mode ends after Cycle 1.';
  readonly singlePlayerDemo?: GameSession['singlePlayerDemo'];
  readonly phase?: GameSession['phase'];
  readonly gameOutcome?: GameSession['gameOutcome'];
  readonly turnState?: unknown;
  readonly turnStartAnnouncement?: { turn: number; survivorPopulation: number };
  readonly turnPhase?: unknown;
  readonly maintenanceCycles?: GameSession['maintenanceCycles'];
  readonly shuttleFuelled?: GameSession['shuttleFuelled'];
  readonly pursuitEmergencyWindow?: PursuitEmergencyWindow;
  readonly pursuitEmergencyWindowCleared?: boolean;
}

export interface StartGameReceiptReply extends TurnAdvanceReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly setupRevision: number;
  readonly setupReceipt: SetupReceipt;
}

export interface StartGameStaleReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly expectedSetupRevision: number;
  readonly currentSetupRevision: number;
}

export type StartGameReply = StartGameReceiptReply | StartGameStaleReply;

export interface AwayMissionStartReply {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly opportunityId: string;
  readonly snapshotId: string;
  readonly missionId: string;
  readonly groupId: string;
  readonly coordinate: string;
  readonly sourceCycle: number;
  readonly participantCount: number;
  readonly missionLeaderUid: string;
  readonly expectedSetupRevision: number;
  readonly expectedPhaseRevision: number;
  readonly expectedCycle: number;
  readonly currentSetupRevision?: number;
  readonly currentPhaseRevision?: number;
  readonly currentCycle?: number;
}

export interface StartAwayMissionOptions {
  /** Reuse this id and the same inputs when the transport result is ambiguous. */
  readonly requestId: string;
  /** Client-local signal to submit this saved command for server receipt lookup. */
  readonly allowReplay?: boolean;
  readonly sessionId: string;
  readonly instanceId: string;
  readonly expectedSetupRevision: number;
  readonly expectedPhaseRevision: number;
  readonly expectedCycle: number;
  readonly opportunityId: string;
  readonly groupId: string;
  readonly chart: 'A' | 'B' | 'C';
  readonly coordinate: string;
  readonly sourceCycle: number;
  readonly participantUids: readonly string[];
  readonly missionLeaderUid: string;
}

function awayMissionStartReply(
  value: unknown,
  expected: StartAwayMissionOptions,
): AwayMissionStartReply {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ClientGuardError('The server returned an invalid away-mission start result.');
  }
  const raw = value as Record<string, unknown>;
  const hasCurrentSetupRevision = raw.currentSetupRevision !== undefined;
  const hasCurrentPhaseRevision = raw.currentPhaseRevision !== undefined;
  const hasCurrentCycle = raw.currentCycle !== undefined;
  const hasAnyCurrentState = hasCurrentSetupRevision || hasCurrentPhaseRevision || hasCurrentCycle;
  const currentStateIsComplete = hasCurrentSetupRevision && hasCurrentPhaseRevision && hasCurrentCycle;
  const currentStateDiffers = (raw.currentSetupRevision !== undefined &&
      raw.currentSetupRevision !== expected.expectedSetupRevision) ||
    (raw.currentPhaseRevision !== undefined &&
      raw.currentPhaseRevision !== expected.expectedPhaseRevision) ||
    (raw.currentCycle !== undefined && raw.currentCycle !== expected.expectedCycle);
  if ((raw.status !== 'committed' && raw.status !== 'replayed' && raw.status !== 'stale') ||
      raw.sessionId !== expected.sessionId || raw.requestId !== expected.requestId ||
      raw.opportunityId !== expected.opportunityId || raw.snapshotId !== expected.opportunityId ||
      raw.missionId !== `mission-${expected.opportunityId}` || raw.groupId !== expected.groupId ||
      raw.coordinate !== expected.coordinate || raw.sourceCycle !== expected.sourceCycle ||
      raw.participantCount !== expected.participantUids.length ||
      raw.missionLeaderUid !== expected.missionLeaderUid ||
      raw.expectedSetupRevision !== expected.expectedSetupRevision ||
      raw.expectedPhaseRevision !== expected.expectedPhaseRevision ||
      raw.expectedCycle !== expected.expectedCycle ||
      !Number.isSafeInteger(raw.sourceCycle) || (raw.sourceCycle as number) < 0 ||
      !Number.isSafeInteger(raw.participantCount) || (raw.participantCount as number) < 1 ||
      (raw.participantCount as number) > 33 ||
      !Number.isSafeInteger(raw.expectedSetupRevision) || (raw.expectedSetupRevision as number) < 0 ||
      !Number.isSafeInteger(raw.expectedPhaseRevision) || (raw.expectedPhaseRevision as number) < 0 ||
      !Number.isSafeInteger(raw.expectedCycle) || (raw.expectedCycle as number) < 1 ||
      (hasCurrentSetupRevision && (!Number.isSafeInteger(raw.currentSetupRevision) ||
        (raw.currentSetupRevision as number) < 0)) ||
      (hasCurrentPhaseRevision && (!Number.isSafeInteger(raw.currentPhaseRevision) ||
        (raw.currentPhaseRevision as number) < 0)) ||
      (hasCurrentCycle && (!Number.isSafeInteger(raw.currentCycle) || (raw.currentCycle as number) < 1)) ||
      (raw.status === 'replayed' && hasAnyCurrentState && !currentStateIsComplete) ||
      (raw.status === 'stale' && (!currentStateIsComplete || !currentStateDiffers))) {
    throw new ClientGuardError('The server returned an invalid away-mission start result.');
  }
  return {
    status: raw.status, sessionId: raw.sessionId, requestId: raw.requestId,
    opportunityId: raw.opportunityId, snapshotId: raw.snapshotId, missionId: raw.missionId,
    groupId: raw.groupId, coordinate: raw.coordinate, sourceCycle: raw.sourceCycle as number,
    participantCount: raw.participantCount as number, missionLeaderUid: raw.missionLeaderUid,
    expectedSetupRevision: raw.expectedSetupRevision as number,
    expectedPhaseRevision: raw.expectedPhaseRevision as number,
    expectedCycle: raw.expectedCycle as number,
    ...(raw.currentSetupRevision === undefined ? {} : { currentSetupRevision: raw.currentSetupRevision as number }),
    ...(raw.currentPhaseRevision === undefined ? {} : { currentPhaseRevision: raw.currentPhaseRevision as number }),
    ...(raw.currentCycle === undefined ? {} : { currentCycle: raw.currentCycle as number }),
  };
}

/** Authorize the team-selected roster and start one exact server-recorded opportunity. */
export async function startAwayMission(options: StartAwayMissionOptions): Promise<AwayMissionStartReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'gm' || !store.gmInstance) {
    throw new ClientGuardError('Claim an active facilitator instance before starting an away mission.');
  }
  requireFreshSessionAuthority('Reconnect before starting an away mission.');
  if (options.sessionId !== store.session.id || options.instanceId !== store.gmInstance.id) {
    throw new ClientGuardError('The mission-start request belongs to a different session or facilitator instance. Refresh before retrying.');
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(options.requestId) ||
      !options.participantUids.length || new Set(options.participantUids).size !== options.participantUids.length ||
      !options.participantUids.includes(options.missionLeaderUid)) {
    throw new ClientGuardError('Select eligible participants and choose one of them as Mission Leader.');
  }
  const phase = turnPhaseState(store.session.turnPhase);
  const currentTurn = turnStateForPhaseContext(
    store.session.turnState,
    phase,
    store.session.currentTurn,
    turnLimitForSession(store.session),
  );
  const terminalReplayPhase = store.session.phase === 'success' || store.session.phase === 'failure' ||
    store.session.phase === 'debrief' || store.session.phase === 'closed' ||
    store.session.phase === 'retained-empty';
  const terminalReceiptLookup = options.allowReplay === true && terminalReplayPhase;
  if ((!currentTurn || store.session.phase !== 'active') && !terminalReceiptLookup) {
    throw new ClientGuardError('A current server-authorized game phase is required before mission start.');
  }
  if (options.allowReplay !== true && (
      options.expectedSetupRevision !== expectedSetupRevision(store.session) ||
      options.expectedPhaseRevision !== currentTurn?.phaseRevision ||
      options.expectedCycle !== currentTurn?.currentTurn)) {
    throw new ClientGuardError('The mission-start request is stale. Refresh the facilitator console and retry.');
  }
  if (options.chart !== store.session.chartId) {
    throw new ClientGuardError('The mission opportunity no longer matches the locked organiser chart. Refresh and retry.');
  }
  const { allowReplay, ...payloadOptions } = options;
  void allowReplay;
  const payload: Omit<StartAwayMissionOptions, 'allowReplay'> = {
    ...payloadOptions,
    participantUids: [...options.participantUids],
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('dealPrivateInitialCards');
    const reply = awayMissionStartReply((await call(payload)).data, payload);
    if (authorityCheckpointIsCurrent(checkpoint)) useSessionStore.getState().setCommunicationError(null);
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export interface AwayMissionDiscardReply {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly missionId: string;
  readonly expectedSetupRevision: number;
  readonly currentSetupRevision?: number;
}

function awayMissionDiscardReply(value: unknown): AwayMissionDiscardReply {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ClientGuardError('The server returned an invalid away-mission result.');
  }
  const raw = value as Record<string, unknown>;
  if ((raw.status !== 'committed' && raw.status !== 'replayed' && raw.status !== 'stale') ||
      typeof raw.sessionId !== 'string' || typeof raw.requestId !== 'string' ||
      typeof raw.missionId !== 'string' || !Number.isSafeInteger(raw.expectedSetupRevision) ||
      (raw.currentSetupRevision !== undefined && !Number.isSafeInteger(raw.currentSetupRevision))) {
    throw new ClientGuardError('The server returned an invalid away-mission result.');
  }
  return {
    status: raw.status,
    sessionId: raw.sessionId,
    requestId: raw.requestId,
    missionId: raw.missionId,
    expectedSetupRevision: raw.expectedSetupRevision as number,
    ...(raw.currentSetupRevision === undefined ? {} : { currentSetupRevision: raw.currentSetupRevision as number }),
  };
}

/** Let the facilitator explicitly open the private discard step after extra-card selection. */
export async function openPrivateMissionDiscards(missionId: string): Promise<AwayMissionDiscardReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before opening mission discards.');
  requireFreshSessionAuthority('Reconnect before opening mission discards.');
  const payload = {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedSetupRevision: expectedSetupRevision(store.session),
    missionId,
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('openPrivateMissionDiscards');
    const reply = awayMissionDiscardReply((await call(payload)).data);
    if (authorityCheckpointIsCurrent(checkpoint)) {
      // The pointer listeners carry the authoritative phase; do not synthesize
      // a private projection from a callable response.
      useSessionStore.getState().setCommunicationError(null);
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Secretly discard the current participant's one owned mission card. */
export async function discardPrivateMissionCard(
  missionId: string,
  cardId: string,
): Promise<AwayMissionDiscardReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join a session before discarding a mission card.');
  requireFreshSessionAuthority('Reconnect before discarding a mission card.');
  const payload = {
    sessionId: store.session.id,
    requestId: commandId(),
    expectedSetupRevision: expectedSetupRevision(store.session),
    missionId,
    cardId,
  };
  const checkpoint = sessionAuthorityCheckpoint(payload.sessionId, sessionAuthorityUid(store));
  try {
    await ensureSignedIn();
    const call = commandCallable<typeof payload, unknown>('discardPrivateMissionCard');
    const reply = awayMissionDiscardReply((await call(payload)).data);
    if (authorityCheckpointIsCurrent(checkpoint)) useSessionStore.getState().setCommunicationError(null);
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit the ordinary production start; the server derives Wolf/loyalty state. */
export interface StartGameOptions {
  /** Reuse a caller-held id after an ambiguous transport failure. */
  readonly requestId?: string;
}

export async function startGame(options: StartGameOptions = {}): Promise<StartGameReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before starting the game.');
  requireFreshSessionAuthority('Reconnect before starting the game.');
  await ensureSignedIn();
  const sessionId = store.session.id;
  const instanceId = store.gmInstance.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  const revision = expectedSetupRevision(store.session);
  const requestId = options.requestId ?? (
    sameStartAttempt(pendingStartRequest, sessionId, instanceId, revision)
      ? pendingStartRequest.requestId
      : commandId()
  );
  const attempt: PendingStartRequest = {
    sessionId,
    instanceId,
    expectedSetupRevision: revision,
    requestId,
  };
  pendingStartRequest = attempt;
  const payload = {
    sessionId,
    instanceId,
    requestId,
    expectedSetupRevision: revision,
  };
  const call = commandCallable<typeof payload, StartGameReply>('startGame');
  try {
    const reply = (await call(payload)).data;
    if (sameStartAttempt(
      pendingStartRequest,
      payload.sessionId,
      payload.instanceId,
      payload.expectedSetupRevision,
    ) && pendingStartRequest.requestId === payload.requestId) {
      pendingStartRequest = null;
    }
    if (reply.status === 'stale') return reply;
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    // The reply applies only to the session shown when it left (#461); its
    // second patch builds on the first one's result.
    const replyBasisShown = useSessionStore.getState().session === store.session;
    applyTurnAdvanceReply(store.session.id, store.session, reply, false, checkpoint);
    const current = useSessionStore.getState().session;
    if (replyBasisShown && current?.id === store.session.id && authorityCheckpointIsCurrent(checkpoint)) {
      dispatchSessionPatch(current, {
        phase: 'active',
        configurationLocked: true,
        currentTurn: reply.currentTurn,
        setupRevision: reply.setupRevision,
        pursuitGroups: { 'fleet-1': 2 },
        shipFleetGroupIds: Object.fromEntries((current.activeVesselIds ?? []).map((shipId) => [shipId, 'fleet-1'])),
        ...(current.playerDiscovery
          ? { playerDiscovery: { ...current.playerDiscovery, pursuitValue: 2 } }
          : {}),
      });
    }
    useSessionStore.getState().setGmSetupReceipt(reply.setupReceipt);
    return reply;
  } catch (cause) {
    if (!isTransientCommandError(cause)) {
      if (sameStartAttempt(
        pendingStartRequest,
        payload.sessionId,
        payload.instanceId,
        payload.expectedSetupRevision,
      ) && pendingStartRequest.requestId === payload.requestId) {
        pendingStartRequest = null;
      }
    }
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

function applyTurnAdvanceReply(
  sessionId: string,
  /** The session shown when the request left: its reply is dropped if another is shown now (#461). */
  sent: GameSession | null,
  reply: TurnAdvanceReply,
  skipTurnStartAnnouncement: boolean,
  checkpoint: SessionAuthorityCheckpoint | undefined,
): void {
  const activeSession = useSessionStore.getState().session;
  const announcement = reply.turnStartAnnouncement;
  const hasAnnouncement = Boolean(
    announcement && Number.isSafeInteger(announcement.turn) && announcement.turn >= 1 &&
    Number.isSafeInteger(announcement.survivorPopulation) && announcement.survivorPopulation >= 0,
  );
  const phaseClock = turnPhaseState(reply.turnPhase);
  if (
    activeSession?.id !== sessionId || !Number.isSafeInteger(reply.currentTurn) ||
    reply.currentTurn < 0 || !authorityCheckpointIsCurrent(checkpoint)
  ) return;
  if (reply.status === 'complete' || reply.mode === 'demo') {
    if (
      reply.status === 'complete' && reply.mode === 'demo' && reply.currentTurn === 1 &&
      reply.finalCycle === 1 && reply.title === 'Demo complete' &&
      reply.message === 'Demo mode ends after Cycle 1.' &&
      reply.singlePlayerDemo?.status === 'complete' && reply.singlePlayerDemo.finalCycle === 1 &&
      activeSession.currentTurn === reply.currentTurn
    ) {
      dispatchSessionPatch(sent, {
        singlePlayerDemo: reply.singlePlayerDemo,
      });
    }
    return;
  }
  // A terminal reply is the authoritative lifecycle checkpoint. Do not let
  // optional phase/entity/announcement fields from the same response reopen
  // the completed turn projection after the debrief transition.
  if (reply.phase === 'debrief' || reply.phase === 'failure') {
    const gameOutcome = reply.gameOutcome;
    const validFailureOutcome = reply.phase === 'failure' && gameOutcome?.type === 'game-outcome' &&
      gameOutcome.result === 'failure' && gameOutcome.cause === 'pursuit-limit' &&
      Number.isSafeInteger(gameOutcome.cycle) && gameOutcome.cycle >= 1 &&
      Number.isSafeInteger(gameOutcome.navigationRevision) && gameOutcome.navigationRevision >= 1 &&
      typeof gameOutcome.occurredAt === 'string';
    const terminalSession = {
      ...activeSession,
      currentTurn: reply.currentTurn,
      phase: reply.phase,
      ...(validFailureOutcome ? { gameOutcome } : {}),
      ...(reply.maintenanceCycles
        ? { maintenanceCycles: reply.maintenanceCycles }
        : {}),
      ...(reply.shuttleFuelled
        ? { shuttleFuelled: reply.shuttleFuelled }
        : {}),
    };
    delete terminalSession.turnPhase;
    delete terminalSession.turnState;
    delete terminalSession.turnStartAnnouncement;
    dispatchSessionEvent({ type: 'command-result', basis: sent, session: withoutPursuitEmergencyWindow(terminalSession) as GameSession });
    return;
  }
  const turnState = turnStateForPhaseContext(
    reply.turnState,
    phaseClock,
    reply.currentTurn,
    turnLimitForSession(activeSession),
  );
  const nextSession = {
    ...activeSession,
    currentTurn: reply.currentTurn,
    ...(reply.singlePlayerDemo ? { singlePlayerDemo: reply.singlePlayerDemo } : {}),
    ...(hasAnnouncement && announcement ? { turnStartAnnouncement: announcement } : {}),
    ...(reply.maintenanceCycles
      ? { maintenanceCycles: reply.maintenanceCycles }
      : {}),
    ...(reply.shuttleFuelled
      ? { shuttleFuelled: reply.shuttleFuelled }
      : {}),
    ...(reply.pursuitEmergencyWindow ? { pursuitEmergencyWindow: reply.pursuitEmergencyWindow } : {}),
  };
  if (skipTurnStartAnnouncement) delete nextSession.turnStartAnnouncement;
  // An accepted transition with no valid phase must not carry an entity from
  // the previous turn forward. A valid phase below replaces this projection
  // with the context-checked reply entity when one is present.
  delete nextSession.turnState;
  // Project only after both removals, so a cleared emergency window cannot
  // copy the skipped announcement or the old entity back in (#461).
  const projectedSession: GameSession = reply.pursuitEmergencyWindowCleared
    ? withoutPursuitEmergencyWindow(nextSession) as GameSession
    : nextSession;
  dispatchSessionEvent({
    type: 'command-result',
    basis: sent,
    session: phaseClock ? replaceTurnStateOnPhase(projectedSession, phaseClock, turnState) : projectedSession,
  });
}

export async function advanceTurn({
  overridePhaseTimer = false,
  skipTurnStartAnnouncement = false,
  expectedTurn: expectedTurnOverride,
  pursuitEmergencyDecision,
  expectedPursuitNavigationRevision,
  requestId = commandId(),
}: {
  readonly overridePhaseTimer?: boolean;
  readonly skipTurnStartAnnouncement?: boolean;
  readonly expectedTurn?: number;
  readonly pursuitEmergencyDecision?: 'offer' | 'decline';
  readonly expectedPursuitNavigationRevision?: number;
  /** Reuse the same id after an ambiguous transport failure. */
  readonly requestId?: string;
} = {}): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before advancing the cycle.');
  requireFreshSessionAuthority();
  await ensureSignedIn();
  const expectedTurn = expectedTurnOverride ?? store.session.currentTurn ?? 1;
  const checkpoint = sessionAuthorityCheckpoint(
    store.session.id,
    sessionAuthorityUid(store),
  );
  const call = commandCallable<
    {
      sessionId: string;
      instanceId: string;
      requestId: string;
      expectedTurn: number;
      overridePhaseTimer?: boolean;
      skipTurnStartAnnouncement?: boolean;
      pursuitEmergencyDecision?: 'offer' | 'decline';
      expectedPursuitNavigationRevision?: number;
    },
    TurnAdvanceReply
  >('advanceTurn');
  try {
    const reply = await call({
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId,
      expectedTurn,
      ...(overridePhaseTimer ? { overridePhaseTimer: true } : {}),
      ...(skipTurnStartAnnouncement ? { skipTurnStartAnnouncement: true } : {}),
      ...(pursuitEmergencyDecision ? { pursuitEmergencyDecision } : {}),
      ...(expectedPursuitNavigationRevision === undefined ? {} : { expectedPursuitNavigationRevision }),
    });
    applyTurnAdvanceReply(store.session.id, store.session, reply.data, skipTurnStartAnnouncement, checkpoint);
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Start the Cycle 1 demo when this browser is the session's only connected player. */
export async function startSinglePlayerDemo(): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session) throw new ClientGuardError('Join a session before starting the demo.');
  requireFreshSessionAuthority('Reconnect before starting the demo.');
  if (store.session.currentTurn !== 0) {
    throw new ClientGuardError('The single-player demo is only available from Cycle 0.');
  }
  const checkpoint = sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, TurnAdvanceReply>('startSinglePlayerDemo',
  );
  try {
    const reply = await call({ sessionId: store.session.id });
    applyTurnAdvanceReply(store.session.id, store.session, reply.data, false, checkpoint);
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Replay the latest cycle transmission locally or across the connected fleet. */
export async function replayTurnStartAnnouncement(audience: TurnStartReplayAudience): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before replaying a cycle transmission.');
  const currentTurn = store.session.currentTurn ?? 1;
  const current = store.session.turnStartAnnouncement;
  if (!current || current.turn !== currentTurn || currentTurn < 1) {
    throw new ClientGuardError('No current cycle transmission is available to replay.');
  }

  if (audience === 'gm') {
    useSessionStore.getState().setTurnStartReplay({
      sessionId: store.session.id,
      turn: current.turn,
      survivorPopulation: current.survivorPopulation,
      token: ++localTurnStartReplayToken,
    });
    return;
  }

  requireFreshSessionAuthority();
  const checkpoint = sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<
    { sessionId: string; instanceId: string },
    { turnStartAnnouncement?: { turn: number; survivorPopulation: number; revision?: number } }
  >('replayTurnStartAnnouncement');
  try {
    const reply = await call({
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
    });
    const announcement = reply.data.turnStartAnnouncement;
    const activeSession = useSessionStore.getState().session;
    if (
      activeSession?.id === store.session.id &&
      isTurnStartAnnouncement(announcement) &&
      authorityCheckpointIsCurrent(checkpoint)
    ) {
      dispatchSessionPatch(store.session, {
        turnStartAnnouncement: announcement,
      });
    }
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Let any connected player synchronize the server-owned handoff into coordination. */
export async function beginOpenAirspacePhase(expectedTurn: number): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !hasFreshSessionAuthority()) return;
  if (store.session.currentTurn !== expectedTurn) return;
  const checkpoint = sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<
    { sessionId: string; expectedTurn: number },
    { turnPhase?: unknown; turnState?: unknown }
  >('beginOpenAirspacePhase');
  try {
    const reply = await call({ sessionId: store.session.id, expectedTurn });
    const phaseClock = turnPhaseState(reply.data.turnPhase);
    const activeSession = useSessionStore.getState().session;
    if (phaseClock && activeSession?.id === store.session.id && authorityCheckpointIsCurrent(checkpoint)) {
      const turnState = turnStateForPhaseContext(
        reply.data.turnState,
        phaseClock,
        activeSession.currentTurn,
        turnLimitForSession(activeSession),
      );
      dispatchSessionEvent({ type: 'command-result', basis: store.session, session: replaceTurnStateOnPhase(activeSession, phaseClock, turnState) });
    }
  } catch (cause) {
    // A concurrent GM advance intentionally makes an already-scheduled handoff stale.
    // If the same restricted phase remains local, however, the client likely reached
    // the deadline fractionally before the server and the coordinator must retry.
    if (errorCode(cause) === 'functions/failed-precondition') {
      const latestSession = useSessionStore.getState().session;
      const latestPhase = turnPhaseState(latestSession?.turnPhase);
      if (
        latestSession?.currentTurn !== expectedTurn ||
        latestPhase?.turn !== expectedTurn ||
        latestPhase.airspace.state === 'lifted'
      ) return;
      if (latestPhase.airspace.state === 'restricted') throw cause;
    }
    store.setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Add one server-authorized five-minute increment to the active airspace window. */
export async function extendAirspaceWindow(window: AirspaceWindow): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Reconnect and claim GM before extending airspace time.');
  }
  requireFreshSessionAuthority('Reconnect and claim GM before extending airspace time.');
  const checkpoint = sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<
    { sessionId: string; instanceId: string; expectedTurn: number; window: AirspaceWindow },
    { turnPhase?: unknown; turnState?: unknown }
  >('extendAirspaceWindow');
  try {
    const reply = await call({
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      expectedTurn: store.session.currentTurn ?? 1,
      window,
    });
    const phaseClock = turnPhaseState(reply.data.turnPhase);
    const activeSession = useSessionStore.getState().session;
    if (phaseClock && activeSession?.id === store.session.id && authorityCheckpointIsCurrent(checkpoint)) {
      const turnState = turnStateForPhaseContext(
        reply.data.turnState,
        phaseClock,
        activeSession.currentTurn,
        turnLimitForSession(activeSession),
      );
      dispatchSessionEvent({ type: 'command-result', basis: store.session, session: replaceTurnStateOnPhase(activeSession, phaseClock, turnState) });
    }
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** GM-only, live-only emergency interlock; a pause must never wait in an outbox. */
export async function setEmergencyTimerPaused(
  paused: boolean,
  attackIntervention?: WolfAttackTimerIntervention,
): Promise<void> {
  const reason=typeof attackIntervention?.reason==='string'?attackIntervention.reason.trim():undefined;
  if (attackIntervention) {
    if (!reason || reason.length<8 || reason.length>400) {
      throw new ClientGuardError('Enter an attack timer reason between 8 and 400 characters.');
    }
    if (attackIntervention.dangerConfirmed!==true) throw new ClientGuardError('Confirm the attack timer intervention.');
    if (!Number.isSafeInteger(attackIntervention.expectedAttackRevision) ||
        attackIntervention.expectedAttackRevision<1 || attackIntervention.expectedAttackRevision>=Number.MAX_SAFE_INTEGER) {
      throw new ClientGuardError('Wait for the current attack revision before changing the timer.');
    }
  }
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Reconnect and claim GM before changing the emergency timer.');
  }
  requireFreshSessionAuthority('Reconnect and claim GM before changing the emergency timer.');
  const checkpoint = sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    expectedTurn: store.session.currentTurn ?? 1,
    paused,
    ...(attackIntervention ? { requestId:commandId(),expectedAttackRevision:attackIntervention.expectedAttackRevision,
      reason:reason!,dangerConfirmed:true as const } : {}),
  };
  const call = commandCallable<typeof payload, { turnPhase?: unknown; turnState?: unknown }>('setEmergencyTimerPaused',
  );
  try {
    const reply = await call(payload);
    const phaseClock = attackIntervention ? attackTimerInterventionPhase(reply.data, {
      ...attackIntervention, reason:reason!,sessionId:payload.sessionId,requestId:payload.requestId!,
      turn:payload.expectedTurn,paused,
    }) : turnPhaseState(reply.data.turnPhase);
    if (attackIntervention && !phaseClock) throw new ClientGuardError('The server returned an invalid attack timer receipt.');
    const activeSession = useSessionStore.getState().session;
    const currentInstance=useSessionStore.getState().gmInstance;
    if (phaseClock && activeSession?.id === payload.sessionId &&
        activeSession.currentTurn===payload.expectedTurn && currentInstance?.id===payload.instanceId &&
        currentInstance.sessionId===payload.sessionId && currentInstance.uid===store.gmInstance.uid &&
        authorityCheckpointIsCurrent(checkpoint)) {
      const turnState = turnStateForPhaseContext(
        reply.data.turnState,
        phaseClock,
        activeSession.currentTurn,
        turnLimitForSession(activeSession),
      );
      dispatchSessionEvent({ type: 'command-result', basis: store.session, session: replaceTurnStateOnPhase(activeSession, phaseClock, turnState) });
    }
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

function wolfAttackWindowReply(value: unknown): WolfAttackWindow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (
    (reply.status !== 'due' && reply.status !== 'resolved' && reply.status !== 'deferred') ||
    typeof reply.turn !== 'number' || !Number.isSafeInteger(reply.turn) || reply.turn < 1 ||
    typeof reply.revision !== 'number' || !Number.isSafeInteger(reply.revision) || reply.revision < 0 ||
    (reply.targetGroupId !== undefined &&
      (typeof reply.targetGroupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(reply.targetGroupId))) ||
    (reply.threatSiteCode !== undefined &&
      reply.threatSiteCode !== 'L' && reply.threatSiteCode !== 'M' &&
      reply.threatSiteCode !== 'P' && reply.threatSiteCode !== 'commander') ||
    (reply.threatSourceId !== undefined &&
      (typeof reply.threatSourceId !== 'string' || !/^arrival-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(reply.threatSourceId)))
  ) return null;
  return {
    status: reply.status,
    turn: reply.turn,
    revision: reply.revision,
    ...(typeof reply.targetGroupId === 'string'
      ? { targetGroupId: reply.targetGroupId as NonNullable<WolfAttackWindow['targetGroupId']> } : {}),
    ...(reply.threatSiteCode === 'L' || reply.threatSiteCode === 'M' ||
      reply.threatSiteCode === 'P' || reply.threatSiteCode === 'commander'
      ? { threatSiteCode: reply.threatSiteCode } : {}),
    ...(typeof reply.threatSourceId === 'string' ? { threatSourceId: reply.threatSourceId } : {}),
  };
}

export interface WolfAttackThreatWindowOptions {
  readonly type: 'wolf-attack-threat-window-options';
  readonly sessionId: string;
  readonly targetGroupId: string;
  readonly cycle: number;
  readonly sources: readonly Readonly<{
    siteCode: 'L' | 'M' | 'P';
    sourceId: string;
    sourceCycle: number;
    coordinate: string;
  }>[];
}

function wolfAttackThreatWindowOptionsReply(
  value: unknown,
  expectedSessionId: string,
  expectedGroupId: string,
  expectedCycle: number,
): WolfAttackThreatWindowOptions | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const sources = Array.isArray(raw.sources) ? raw.sources.flatMap((candidate) => {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) return [];
    const source = candidate as Record<string, unknown>;
    return Object.keys(source).length === 4 &&
      Object.keys(source).every((key) => ['siteCode', 'sourceId', 'sourceCycle', 'coordinate'].includes(key)) &&
      (source.siteCode === 'L' || source.siteCode === 'M' || source.siteCode === 'P') &&
      typeof source.sourceId === 'string' && /^arrival-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(source.sourceId) &&
      Number.isSafeInteger(source.sourceCycle) && (source.sourceCycle as number) >= 1 &&
      (source.sourceCycle as number) <= expectedCycle &&
      typeof source.coordinate === 'string' && /^\d{4}$/.test(source.coordinate)
      ? [{ siteCode: source.siteCode, sourceId: source.sourceId, sourceCycle: source.sourceCycle, coordinate: source.coordinate }]
      : [];
  }) : [];
  if (Object.keys(raw).length !== 5 ||
      Object.keys(raw).some((key) => !['type', 'sessionId', 'targetGroupId', 'cycle', 'sources'].includes(key)) ||
      raw.type !== 'wolf-attack-threat-window-options' || raw.sessionId !== expectedSessionId ||
      raw.targetGroupId !== expectedGroupId || raw.cycle !== expectedCycle || !Array.isArray(raw.sources) ||
      sources.length !== raw.sources.length || sources.length > 30 ||
      new Set(sources.map(({ sourceId }) => sourceId)).size !== sources.length) return null;
  return {
    type: 'wolf-attack-threat-window-options', sessionId: expectedSessionId,
    targetGroupId: expectedGroupId, cycle: expectedCycle,
    sources: sources as WolfAttackThreatWindowOptions['sources'],
  };
}

function wolfAttackPreparationReply(value: unknown): WolfAttackPreparation | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const shipIds = Array.isArray(reply.shipIds)
    ? reply.shipIds.filter((id): id is string => typeof id === 'string')
    : [];
  const targetAssignments = Array.isArray(reply.targetAssignments)
    ? reply.targetAssignments.flatMap((assignment): WolfAttackPreparationTargetAssignment[] => {
      if (typeof assignment !== 'object' || assignment === null || Array.isArray(assignment)) return [];
      const candidate = assignment as Record<string, unknown>;
      return typeof candidate.cardIndex === 'number' && Number.isSafeInteger(candidate.cardIndex) &&
        candidate.cardIndex >= 0 && typeof candidate.targetShipId === 'string'
        ? [{ cardIndex: candidate.cardIndex, targetShipId: candidate.targetShipId }]
        : [];
    })
    : [];
  const modifiers = Array.isArray(reply.modifiers)
    ? reply.modifiers.filter((modifier): modifier is WolfAttackPreparationModifierId => typeof modifier === 'string')
    : [];
  if (
    !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
    !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 0 ||
    (reply.targetMode !== 'manual' && reply.targetMode !== 'pre-rolled') ||
    typeof reply.notes !== 'string' || !Array.isArray(reply.shipIds) || shipIds.length !== reply.shipIds.length ||
    !Array.isArray(reply.targetAssignments) || targetAssignments.length !== reply.targetAssignments.length ||
    !Array.isArray(reply.modifiers) || modifiers.length !== reply.modifiers.length
  ) return null;
  return {
    turn: reply.turn as number,
    revision: reply.revision as number,
    shipIds,
    targetMode: reply.targetMode as WolfAttackTargetMode,
    targetAssignments,
    modifiers,
    notes: reply.notes,
  };
}

function wolfAttackDeclarationReply(value: unknown): WolfAttackDeclarationResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (
    (reply.status !== 'committed' && reply.status !== 'replayed') ||
    reply.type !== 'wolf-attack-declaration' || typeof reply.sessionId !== 'string' ||
    typeof reply.requestId !== 'string' ||
    !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
    !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
    reply.currentStep !== 'targeting' || typeof reply.deadlineAt !== 'string' ||
    reply.airspaceLocked !== true ||
    !Number.isSafeInteger(reply.parkedCraftCount) || (reply.parkedCraftCount as number) < 0 ||
    typeof reply.announcementId !== 'string' || !reply.announcementId
  ) return null;
  return {
    status: reply.status,
    type: 'wolf-attack-declaration',
    sessionId: reply.sessionId,
    requestId: reply.requestId,
    turn: reply.turn as number,
    revision: reply.revision as number,
    currentStep: 'targeting',
    deadlineAt: reply.deadlineAt,
    airspaceLocked: true,
    parkedCraftCount: reply.parkedCraftCount as number,
    announcementId: reply.announcementId,
  };
}

function wolfAttackStageAdvanceReply(value: unknown): WolfAttackStageAdvanceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'turn', 'revision',
    'previousStep', 'currentStep', 'deadlineAt', 'reason', 'dangerConfirmed', 'delta', 'rollback',
  ]);
  const record = (candidate: unknown): Record<string, unknown> | null =>
    typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
      ? candidate as Record<string, unknown> : null;
  const delta = record(reply.delta);
  const from = record(delta?.from);
  const to = record(delta?.to);
  const rollback = record(reply.rollback);
  const scopedKeys = ['revision', 'currentStep', 'deadlineAt'];
  if (
    Object.keys(reply).some((key) => !allowed.has(key)) ||
    reply.status !== 'committed' || reply.type !== 'wolf-attack-stage-advance' ||
    typeof reply.sessionId !== 'string' || !reply.sessionId ||
    typeof reply.requestId !== 'string' || !reply.requestId ||
    !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
    !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 2 ||
    reply.previousStep !== 'targeting' || reply.currentStep !== 'long-range' ||
    typeof reply.deadlineAt !== 'string' || !Number.isFinite(Date.parse(reply.deadlineAt)) ||
    typeof reply.reason !== 'string' || reply.reason.trim() !== reply.reason ||
    reply.reason.length < 8 || reply.reason.length > 400 || reply.dangerConfirmed !== true ||
    !delta || Object.keys(delta).some((key) => key !== 'from' && key !== 'to') ||
    !from || !to || Object.keys(from).some((key) => !scopedKeys.includes(key)) ||
    Object.keys(to).some((key) => !scopedKeys.includes(key)) ||
    !Number.isSafeInteger(from.revision) || (from.revision as number) < 1 ||
    to.revision !== reply.revision || to.revision !== (from.revision as number) + 1 ||
    from.currentStep !== 'targeting' || to.currentStep !== 'long-range' ||
    typeof from.deadlineAt !== 'string' || !Number.isFinite(Date.parse(from.deadlineAt)) ||
    to.deadlineAt !== reply.deadlineAt ||
    !rollback || Object.keys(rollback).some((key) => key !== 'allowed') || rollback.allowed !== false
  ) return null;
  return {
    status: 'committed', type: 'wolf-attack-stage-advance',
    sessionId: reply.sessionId, requestId: reply.requestId,
    turn: reply.turn as number, revision: reply.revision as number,
    previousStep: 'targeting', currentStep: 'long-range', deadlineAt: reply.deadlineAt,
    reason: reply.reason, dangerConfirmed: true,
    delta: {
      from: { revision: from.revision as number, currentStep: 'targeting', deadlineAt: from.deadlineAt },
      to: { revision: reply.revision as number, currentStep: 'long-range', deadlineAt: reply.deadlineAt },
    }, rollback: { allowed: false },
  };
}

function dioneMaliadesLaunchViewReply(value: unknown): DioneMaliadesLaunchView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const validReason = reply.reason === undefined || reply.reason === 'waiting' ||
    reply.reason === 'uncharged' || reply.reason === 'damaged' ||
    reply.reason === 'destroyed' ||
    reply.reason === 'already-launched' || reply.reason === 'passed';
  const validChoiceStatus = reply.choiceStatus === undefined || reply.choiceStatus === 'launched' ||
    reply.choiceStatus === 'passed' || reply.choiceStatus === 'unavailable';
  if (reply.type !== 'dione-maliades-launch-view' || typeof reply.sessionId !== 'string' ||
      !reply.sessionId || !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 0 ||
      typeof reply.launched !== 'boolean' || typeof reply.eligible !== 'boolean' || !validReason || !validChoiceStatus ||
      (reply.eligible && (reply.launched || reply.reason !== undefined)) ||
      (reply.launched && reply.reason !== 'already-launched') ||
      (!reply.eligible && !reply.reason)) return null;
  const reason = reply.reason as DioneMaliadesLaunchView['reason'];
  return {
    type: 'dione-maliades-launch-view', sessionId: reply.sessionId,
    turn: reply.turn as number, revision: reply.revision as number,
    launched: reply.launched, eligible: reply.eligible,
    ...(reply.choiceStatus === undefined ? {} : { choiceStatus: reply.choiceStatus as NonNullable<DioneMaliadesLaunchView['choiceStatus']> }),
    ...(reason === undefined ? {} : { reason }),
  };
}

function dioneMaliadesLaunchResultReply(value: unknown): DioneMaliadesLaunchResult | null {
  const view = dioneMaliadesLaunchViewReply(value);
  if (!view || typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (reply.maliadesRevision !== undefined &&
      (!Number.isSafeInteger(reply.maliadesRevision) || (reply.maliadesRevision as number) < 1)) return null;
  return (reply.status === 'committed' || reply.status === 'replayed') &&
    typeof reply.requestId === 'string' && reply.requestId.length > 0
    ? {
      ...view, status: reply.status, requestId: reply.requestId,
      ...(reply.maliadesRevision === undefined ? {} : { maliadesRevision: reply.maliadesRevision as number }),
    }
    : null;
}

function pdfEscortWingLaunchViewReply(value: unknown): PdfEscortWingLaunchView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const validReason = reply.reason === undefined || reply.reason === 'waiting' ||
    reply.reason === 'uncharged' || reply.reason === 'damaged' ||
    reply.reason === 'destroyed' || reply.reason === 'no-fighters' ||
    reply.reason === 'already-launched' || reply.reason === 'passed';
  const validChoiceStatus = reply.choiceStatus === undefined || reply.choiceStatus === 'launched' ||
    reply.choiceStatus === 'passed' || reply.choiceStatus === 'unavailable';
  if (reply.type !== 'pdf-escort-wing-launch-view' || typeof reply.sessionId !== 'string' ||
      !reply.sessionId || !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 0 ||
      !Number.isSafeInteger(reply.wingRevision) || (reply.wingRevision as number) < 0 ||
      typeof reply.launched !== 'boolean' || typeof reply.eligible !== 'boolean' || !validReason || !validChoiceStatus ||
      (reply.eligible && (reply.launched || reply.reason !== undefined)) ||
      (reply.launched && reply.reason !== 'already-launched') ||
      (!reply.eligible && !reply.reason)) return null;
  const reason = reply.reason as PdfEscortWingLaunchView['reason'];
  return {
    type: 'pdf-escort-wing-launch-view', sessionId: reply.sessionId,
    turn: reply.turn as number, revision: reply.revision as number,
    wingRevision: reply.wingRevision as number, launched: reply.launched,
    eligible: reply.eligible,
    ...(reply.choiceStatus === undefined ? {} : { choiceStatus: reply.choiceStatus as NonNullable<PdfEscortWingLaunchView['choiceStatus']> }),
    ...(reason === undefined ? {} : { reason }),
  };
}

function pdfEscortWingLaunchResultReply(value: unknown): PdfEscortWingLaunchResult | null {
  const view = pdfEscortWingLaunchViewReply(value);
  if (!view || typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  return (reply.status === 'committed' || reply.status === 'replayed') &&
    typeof reply.requestId === 'string' && reply.requestId.length > 0
    ? { ...view, status: reply.status, requestId: reply.requestId }
    : null;
}

function aegisFighterWingLaunchViewReply(value: unknown): AegisFighterWingLaunchView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const validWing = reply.wingId === 'fighter-wing-alpha' || reply.wingId === 'fighter-wing-bravo';
  const validReason = reply.reason === undefined || reply.reason === 'waiting' || reply.reason === 'uncharged' ||
    reply.reason === 'damaged' || reply.reason === 'destroyed' || reply.reason === 'no-fighters' ||
    reply.reason === 'already-launched' || reply.reason === 'passed';
  const validChoiceStatus = reply.choiceStatus === undefined || reply.choiceStatus === 'launched' ||
    reply.choiceStatus === 'passed' || reply.choiceStatus === 'unavailable';
  if (reply.type !== 'aegis-fighter-wing-launch-view' || typeof reply.sessionId !== 'string' || !reply.sessionId ||
      !validWing || !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      typeof reply.attackId !== 'string' || !reply.attackId ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 0 ||
      !Number.isSafeInteger(reply.wingRevision) || (reply.wingRevision as number) < 0 ||
      !Number.isSafeInteger(reply.fighters) || (reply.fighters as number) < 0 ||
      typeof reply.launched !== 'boolean' || typeof reply.eligible !== 'boolean' || !validReason || !validChoiceStatus ||
      (reply.eligible && (reply.launched || reply.reason !== undefined)) ||
      (reply.launched && reply.reason !== 'already-launched' &&
        !(reply.reason === 'waiting' && reply.choiceStatus === 'launched' && reply.eligible === false)) ||
      (!reply.eligible && !reply.reason)) return null;
  return {
    type: 'aegis-fighter-wing-launch-view', sessionId: reply.sessionId,
    wingId: reply.wingId as AegisFighterWingLaunchView['wingId'],
    turn: reply.turn as number, attackId: reply.attackId, revision: reply.revision as number,
    wingRevision: reply.wingRevision as number, fighters: reply.fighters as number,
    launched: reply.launched, eligible: reply.eligible,
    ...(reply.choiceStatus === undefined ? {} : { choiceStatus: reply.choiceStatus as NonNullable<AegisFighterWingLaunchView['choiceStatus']> }),
    ...(reply.reason === undefined ? {} : { reason: reply.reason as NonNullable<AegisFighterWingLaunchView['reason']> }),
  };
}

function aegisFighterWingLaunchResultReply(value: unknown): AegisFighterWingLaunchResult | null {
  const view = aegisFighterWingLaunchViewReply(value);
  if (!view || typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  return reply.reason === 'already-launched' && (reply.status === 'committed' || reply.status === 'replayed') &&
    typeof reply.requestId === 'string' && reply.requestId.length > 0
    ? { ...view, status: reply.status, requestId: reply.requestId }
    : null;
}

function wolfFighterLaunchChoiceResultReply(value: unknown): WolfFighterLaunchChoiceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const sourceIds: readonly WolfFighterLaunchChoiceSourceId[] = [
    'fighter-wing-alpha', 'fighter-wing-bravo', 'pdf-escort-fighter-wing', 'maliades',
  ];
  return Object.keys(reply).every((key) => [
    'status', 'type', 'sessionId', 'requestId', 'attackId', 'sourceId', 'turn', 'revision', 'choiceStatus',
  ].includes(key)) && (reply.status === 'committed' || reply.status === 'replayed') &&
    reply.type === 'wolf-fighter-launch-choice' && typeof reply.sessionId === 'string' &&
    typeof reply.requestId === 'string' && reply.requestId.length > 0 &&
    typeof reply.attackId === 'string' && reply.attackId.length > 0 &&
    sourceIds.includes(reply.sourceId as WolfFighterLaunchChoiceSourceId) &&
    Number.isSafeInteger(reply.turn) && (reply.turn as number) >= 1 &&
    Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1 &&
    reply.choiceStatus === 'passed'
    ? {
      status: reply.status, type: 'wolf-fighter-launch-choice', sessionId: reply.sessionId,
      requestId: reply.requestId, attackId: reply.attackId,
      sourceId: reply.sourceId as WolfFighterLaunchChoiceSourceId,
      turn: reply.turn as number, revision: reply.revision as number, choiceStatus: 'passed',
    }
    : null;
}

export type WolfCommanderTargetingReadResult =
  | WolfCommanderTargetingView
  | Readonly<{
    type: 'wolf-commander-targeting-unavailable';
    sessionId: string;
    reason: 'waiting' | 'not-targeting';
  }>;

export interface WolfCommanderTargetRerollResult {
  readonly status: 'committed';
  readonly type: 'wolf-commander-target-reroll';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly currentStep: 'targeting';
  readonly rerolledIndexes: readonly number[];
  readonly view: WolfCommanderTargetingView;
}

export interface WolfCommanderTargetingFinishResult {
  readonly status: 'committed';
  readonly type: 'wolf-commander-targeting-finish';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly currentStep: 'targeting';
  readonly view: WolfCommanderTargetingView;
}

export interface WolfCommanderCycleAttackDialView {
  readonly type: 'wolf-commander-cycle-dial-view';
  readonly sessionId: string;
  readonly cycle: number;
  readonly navigationRevision: number;
  readonly status: 'available' | 'committed' | 'unavailable';
  readonly reason?: 'team-phase-closed' | 'attack-in-progress';
  readonly groups: readonly Readonly<{ groupId: string; pursuitValue: number }>[];
  readonly groupId?: string;
  readonly targetGroupPursuit?: number;
  readonly damageCapacity?: number;
  readonly attackNumber?: number;
}

export interface WolfCommanderCycleAttackResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'wolf-commander-cycle-attack';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cycle: number;
  readonly groupId: string;
  readonly targetGroupPursuit: number;
  readonly damageCapacity: number;
  readonly attackNumber: number;
  readonly navigationRevision: number;
}

export interface WolfCommanderRangeTargetDialView {
  readonly type: 'wolf-commander-range-target-dial-view';
  readonly sessionId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly range: WolfAttackRange;
  readonly targetGroupId?: string;
  readonly ring: readonly Readonly<{ targetId: string; targetNumber: number }>[];
  readonly ships: readonly Readonly<{
    rosterIndex: number;
    shipId: string;
    currentTarget: string;
    currentTargetNumber: number;
  }>[];
  readonly adjustmentUsed: boolean;
}

export interface WolfCommanderRangeTargetAdjustmentResult {
  readonly status: 'committed' | 'replayed';
  readonly type: 'wolf-commander-range-target-adjustment';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly attackId: string;
  readonly range: WolfAttackRange;
  readonly rosterIndex: number;
  readonly instanceId: string;
  readonly shipId: string;
  readonly fromTarget: string;
  readonly toTarget: string;
  readonly fromTargetNumber: number;
  readonly toTargetNumber: number;
  readonly delta: -1 | 1;
}

export interface WolfCommanderAddressResult {
  readonly type: 'wolf-commander-address-result';
  readonly status: 'committed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cycle: number;
  readonly actorRoleId: 'wolf-commander';
  readonly eventId: string;
  readonly expiresAt: string;
}

export type WolfAmnestyStatus =
  | 'offered'
  | 'accepted-pending-facilitator'
  | 'declined'
  | 'facilitator-ruled';

export interface WolfAmnestyOfferView {
  readonly type: 'wolf-amnesty-offer';
  readonly offerId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly targetShipId: string;
  readonly condition: 'surrender-by-medium-jump-to-0101';
  readonly responseDeadline: string;
  readonly status: WolfAmnestyStatus;
  readonly response?: 'accept' | 'decline';
  readonly ruling?: string;
  readonly targetUid?: string;
}

export interface WolfAmnestyView {
  readonly type: 'wolf-amnesty-view';
  readonly sessionId: string;
  readonly offer: WolfAmnestyOfferView | null;
  readonly commanderAddressPublished?: boolean;
}

export interface WolfAmnestyMutationResult {
  readonly type: 'wolf-amnesty-offer';
  readonly status: WolfAmnestyStatus;
  readonly sessionId: string;
  readonly offerId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly commanderUid: string;
  readonly targetShipId: string;
  readonly targetUid: string;
  readonly condition: 'surrender-by-medium-jump-to-0101';
  readonly responseDeadline: string;
  readonly response?: 'accept' | 'decline';
  readonly ruling?: string;
}

export interface WolfAttackStageAdvanceResult {
  readonly status: 'committed';
  readonly type: 'wolf-attack-stage-advance';
  readonly sessionId: string;
  readonly requestId: string;
  readonly turn: number;
  readonly revision: number;
  readonly previousStep: 'targeting';
  readonly currentStep: 'long-range';
  readonly deadlineAt: string;
  readonly reason: string;
  readonly dangerConfirmed: true;
  readonly delta: Readonly<{
    from: Readonly<{ revision: number; currentStep: 'targeting'; deadlineAt: string }>;
    to: Readonly<{ revision: number; currentStep: 'long-range'; deadlineAt: string }>;
  }>;
  readonly rollback: Readonly<{ allowed: false }>;
}

function wolfCommanderTargetingView(value: unknown): WolfCommanderTargetingView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const rolls = Array.isArray(raw.rolls) ? raw.rolls.flatMap((roll): WolfCommanderTargetingView['rolls'][number][] => {
    if (typeof roll !== 'object' || roll === null || Array.isArray(roll)) return [];
    const candidate = roll as Record<string, unknown>;
    return Number.isSafeInteger(candidate.rosterIndex) && (candidate.rosterIndex as number) >= 0 &&
      typeof candidate.shipId === 'string' && candidate.shipId.length > 0 &&
      Number.isSafeInteger(candidate.die) && (candidate.die as number) >= 1 &&
      typeof candidate.target === 'string' && candidate.target.length > 0
      ? [{ rosterIndex: candidate.rosterIndex as number, shipId: candidate.shipId, die: candidate.die as number, target: candidate.target }]
      : [];
  }) : [];
  const eligibleRerollIndexes = Array.isArray(raw.eligibleRerollIndexes)
    ? raw.eligibleRerollIndexes.filter((index): index is number => Number.isSafeInteger(index) && (index as number) >= 0)
    : [];
  const rerolledIndexes = Array.isArray(raw.rerolledIndexes)
    ? raw.rerolledIndexes.filter((index): index is number => Number.isSafeInteger(index) && (index as number) >= 0)
    : [];
  if (raw.type !== 'wolf-commander-targeting-view' || typeof raw.sessionId !== 'string' ||
      !raw.sessionId || !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 || raw.currentStep !== 'targeting' ||
      typeof raw.rerollsFinalized !== 'boolean' ||
      !Array.isArray(raw.rolls) || rolls.length !== raw.rolls.length ||
      !Array.isArray(raw.eligibleRerollIndexes) || eligibleRerollIndexes.length !== raw.eligibleRerollIndexes.length ||
      !Array.isArray(raw.rerolledIndexes) || rerolledIndexes.length !== raw.rerolledIndexes.length ||
      (raw.rerollsFinalized && eligibleRerollIndexes.length > 0)) return null;
  return {
    type: 'wolf-commander-targeting-view',
    sessionId: raw.sessionId,
    turn: raw.turn as number,
    revision: raw.revision as number,
    currentStep: 'targeting',
    rerollsFinalized: raw.rerollsFinalized,
    rolls,
    eligibleRerollIndexes,
    rerolledIndexes,
  };
}

function wolfCommanderTargetingFinishReply(value: unknown): WolfCommanderTargetingFinishResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const view = wolfCommanderTargetingView(reply.view);
  return reply.status === 'committed' && reply.type === 'wolf-commander-targeting-finish' &&
    typeof reply.sessionId === 'string' && reply.sessionId.length > 0 &&
    typeof reply.requestId === 'string' && reply.requestId.length > 0 &&
    Number.isSafeInteger(reply.turn) && (reply.turn as number) >= 1 &&
    Number.isSafeInteger(reply.revision) && (reply.revision as number) >= 1 &&
    reply.currentStep === 'targeting' && view?.rerollsFinalized === true &&
    view.sessionId === reply.sessionId && view.turn === reply.turn && view.revision === reply.revision
    ? {
      status: 'committed', type: 'wolf-commander-targeting-finish',
      sessionId: reply.sessionId, requestId: reply.requestId,
      turn: reply.turn as number, revision: reply.revision as number,
      currentStep: 'targeting', view,
    }
    : null;
}

const AEGIS_CNC_REASONS = new Set([
  'waiting', 'not-targeting', 'commander-pending', 'uncharged', 'damaged', 'damage-unknown', 'already-used', 'passed', 'no-targets',
]);

function aegisCommandAndControlViewReply(value: unknown): AegisCommandAndControlView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'turn', 'revision', 'eligible', 'commanderAssigned',
    'rerollsFinalized', 'reason', 'targets', 'redirectedShipId',
  ]);
  const targets = Array.isArray(raw.targets) ? raw.targets.flatMap((target) => {
    if (typeof target !== 'object' || target === null || Array.isArray(target)) return [];
    const candidate = target as Record<string, unknown>;
    return Number.isSafeInteger(candidate.rosterIndex) && (candidate.rosterIndex as number) >= 0 &&
      typeof candidate.shipId === 'string' && candidate.shipId.length > 0 &&
      Object.keys(candidate).every((key) => key === 'rosterIndex' || key === 'shipId')
      ? [{ rosterIndex: candidate.rosterIndex as number, shipId: candidate.shipId }]
      : [];
  }) : [];
  const validReason = raw.reason === undefined || (typeof raw.reason === 'string' && AEGIS_CNC_REASONS.has(raw.reason));
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'aegis-command-and-control-view' ||
      typeof raw.sessionId !== 'string' || !raw.sessionId ||
      !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
      typeof raw.eligible !== 'boolean' || typeof raw.commanderAssigned !== 'boolean' ||
      typeof raw.rerollsFinalized !== 'boolean' || !validReason ||
      !Array.isArray(raw.targets) || targets.length !== raw.targets.length ||
      (raw.redirectedShipId !== undefined && (typeof raw.redirectedShipId !== 'string' || !raw.redirectedShipId)) ||
      (raw.eligible && raw.reason !== undefined) || (!raw.eligible && !raw.reason) ||
      (new Set(targets.map((target) => target.rosterIndex)).size !== targets.length) ||
      targets.some((target, index) => target.rosterIndex !== index) ||
      (raw.eligible && targets.length === 0) || (!raw.eligible && targets.length !== 0) ||
      (raw.eligible && raw.commanderAssigned && !raw.rerollsFinalized) ||
      (raw.reason === 'commander-pending' && (!raw.commanderAssigned || raw.rerollsFinalized)) ||
      (raw.reason === 'passed' && (!raw.rerollsFinalized || raw.redirectedShipId !== undefined)) ||
      (raw.reason === 'already-used' && !raw.rerollsFinalized) ||
      ((raw.reason === 'already-used') !== (raw.redirectedShipId !== undefined))) return null;
  return {
    type: 'aegis-command-and-control-view',
    sessionId: raw.sessionId,
    turn: raw.turn as number,
    revision: raw.revision as number,
    eligible: raw.eligible,
    commanderAssigned: raw.commanderAssigned,
    rerollsFinalized: raw.rerollsFinalized,
    ...(raw.reason === undefined
      ? {}
      : { reason: raw.reason as NonNullable<AegisCommandAndControlView['reason']> }),
    targets,
    ...(raw.redirectedShipId === undefined ? {} : { redirectedShipId: raw.redirectedShipId as string }),
  };
}

function aegisCommandAndControlResultReply(value: unknown): AegisCommandAndControlResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'rosterIndex',
    'shipId', 'commanderCompletion', 'view',
  ]);
  const view = aegisCommandAndControlViewReply(raw.view);
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.status !== 'committed' ||
      raw.type !== 'aegis-command-and-control-result' || typeof raw.sessionId !== 'string' || !raw.sessionId ||
      typeof raw.requestId !== 'string' || !raw.requestId ||
      !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      !Number.isSafeInteger(raw.rosterIndex) || (raw.rosterIndex as number) < 0 ||
      typeof raw.shipId !== 'string' || !raw.shipId ||
      (raw.commanderCompletion !== 'finished' && raw.commanderCompletion !== 'no-commander') ||
      !view || view.sessionId !== raw.sessionId || view.turn !== raw.turn || view.revision !== raw.revision ||
      view.reason !== 'already-used' || view.redirectedShipId !== raw.shipId ||
      (raw.commanderCompletion === 'no-commander' && view.commanderAssigned)) return null;
  return {
    status: 'committed', type: 'aegis-command-and-control-result',
    sessionId: raw.sessionId, requestId: raw.requestId,
    turn: raw.turn as number, revision: raw.revision as number,
    rosterIndex: raw.rosterIndex as number, shipId: raw.shipId,
    commanderCompletion: raw.commanderCompletion, view,
  };
}

function aegisCommandAndControlPassResultReply(value: unknown): AegisCommandAndControlPassResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'commanderCompletion', 'view',
  ]);
  const view = aegisCommandAndControlViewReply(raw.view);
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.status !== 'committed' ||
      raw.type !== 'aegis-command-and-control-pass-result' || typeof raw.sessionId !== 'string' || !raw.sessionId ||
      typeof raw.requestId !== 'string' || !raw.requestId ||
      !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      (raw.commanderCompletion !== 'finished' && raw.commanderCompletion !== 'no-commander') ||
      !view || view.sessionId !== raw.sessionId || view.turn !== raw.turn || view.revision !== raw.revision ||
      view.eligible || view.reason !== 'passed' || !view.rerollsFinalized || view.targets.length !== 0 ||
      view.redirectedShipId !== undefined ||
      (raw.commanderCompletion === 'no-commander' && view.commanderAssigned)) return null;
  return {
    status: 'committed', type: 'aegis-command-and-control-pass-result',
    sessionId: raw.sessionId, requestId: raw.requestId,
    turn: raw.turn as number, revision: raw.revision as number,
    commanderCompletion: raw.commanderCompletion, view,
  };
}

function wolfCommanderAddressResultReply(value: unknown): WolfCommanderAddressResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set(['type', 'status', 'sessionId', 'requestId', 'cycle', 'actorRoleId', 'eventId', 'expiresAt']);
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'wolf-commander-address-result' ||
      raw.status !== 'committed' || typeof raw.sessionId !== 'string' || !raw.sessionId ||
      typeof raw.requestId !== 'string' || !raw.requestId || !Number.isSafeInteger(raw.cycle) ||
      (raw.cycle as number) < 1 || raw.actorRoleId !== 'wolf-commander' ||
      typeof raw.eventId !== 'string' || !raw.eventId || typeof raw.expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(raw.expiresAt))) return null;
  return {
    type: 'wolf-commander-address-result', status: 'committed', sessionId: raw.sessionId,
    requestId: raw.requestId, cycle: raw.cycle as number, actorRoleId: 'wolf-commander',
    eventId: raw.eventId, expiresAt: raw.expiresAt,
  };
}

function wolfAmnestyStatus(value: unknown): value is WolfAmnestyStatus {
  return value === 'offered' || value === 'accepted-pending-facilitator' ||
    value === 'declined' || value === 'facilitator-ruled';
}

function wolfAmnestyOfferViewReply(value: unknown): WolfAmnestyOfferView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'offerId', 'cycle', 'revision', 'targetShipId', 'condition', 'responseDeadline',
    'status', 'response', 'ruling', 'targetUid',
  ]);
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'wolf-amnesty-offer' ||
      typeof raw.offerId !== 'string' || !raw.offerId || !Number.isSafeInteger(raw.cycle) ||
      (raw.cycle as number) < 1 || !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      typeof raw.targetShipId !== 'string' || !raw.targetShipId ||
      raw.condition !== 'surrender-by-medium-jump-to-0101' || typeof raw.responseDeadline !== 'string' ||
      !Number.isFinite(Date.parse(raw.responseDeadline)) || !wolfAmnestyStatus(raw.status) ||
      (raw.response !== undefined && raw.response !== 'accept' && raw.response !== 'decline') ||
      (raw.ruling !== undefined && (typeof raw.ruling !== 'string' || !raw.ruling.trim())) ||
      (raw.targetUid !== undefined && (typeof raw.targetUid !== 'string' || !raw.targetUid))) return null;
  return {
    type: 'wolf-amnesty-offer', offerId: raw.offerId, cycle: raw.cycle as number,
    revision: raw.revision as number, targetShipId: raw.targetShipId,
    condition: 'surrender-by-medium-jump-to-0101', responseDeadline: raw.responseDeadline,
    status: raw.status,
    ...(raw.response === 'accept' || raw.response === 'decline' ? { response: raw.response } : {}),
    ...(typeof raw.ruling === 'string' ? { ruling: raw.ruling } : {}),
    ...(typeof raw.targetUid === 'string' ? { targetUid: raw.targetUid } : {}),
  };
}

function wolfAmnestyViewReply(value: unknown): WolfAmnestyView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => !['type', 'sessionId', 'offer', 'commanderAddressPublished'].includes(key)) ||
      raw.type !== 'wolf-amnesty-view' || typeof raw.sessionId !== 'string' || !raw.sessionId ||
      (raw.commanderAddressPublished !== undefined && typeof raw.commanderAddressPublished !== 'boolean')) return null;
  const common = {
    type: 'wolf-amnesty-view' as const,
    sessionId: raw.sessionId,
    ...(typeof raw.commanderAddressPublished === 'boolean'
      ? { commanderAddressPublished: raw.commanderAddressPublished } : {}),
  };
  if (raw.offer === null) return { ...common, offer: null };
  const offer = wolfAmnestyOfferViewReply(raw.offer);
  return offer ? { ...common, offer } : null;
}

function wolfAmnestyMutationResultReply(value: unknown): WolfAmnestyMutationResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'status', 'sessionId', 'offerId', 'cycle', 'revision', 'commanderUid', 'targetShipId',
    'targetUid', 'condition', 'responseDeadline', 'response', 'ruling', 'requestId',
  ]);
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'wolf-amnesty-offer' ||
      !wolfAmnestyStatus(raw.status) || typeof raw.sessionId !== 'string' || !raw.sessionId ||
      typeof raw.offerId !== 'string' || !raw.offerId || !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      typeof raw.commanderUid !== 'string' || !raw.commanderUid || typeof raw.targetShipId !== 'string' || !raw.targetShipId ||
      typeof raw.targetUid !== 'string' || !raw.targetUid || raw.condition !== 'surrender-by-medium-jump-to-0101' ||
      typeof raw.responseDeadline !== 'string' || !Number.isFinite(Date.parse(raw.responseDeadline)) ||
      (raw.response !== undefined && raw.response !== 'accept' && raw.response !== 'decline') ||
      (raw.ruling !== undefined && (typeof raw.ruling !== 'string' || !raw.ruling.trim())) ||
      (raw.requestId !== undefined && (typeof raw.requestId !== 'string' || !raw.requestId))) return null;
  return {
    type: 'wolf-amnesty-offer', status: raw.status, sessionId: raw.sessionId, offerId: raw.offerId,
    cycle: raw.cycle as number, revision: raw.revision as number, commanderUid: raw.commanderUid,
    targetShipId: raw.targetShipId, targetUid: raw.targetUid,
    condition: 'surrender-by-medium-jump-to-0101', responseDeadline: raw.responseDeadline,
    ...(raw.response === 'accept' || raw.response === 'decline' ? { response: raw.response } : {}),
    ...(typeof raw.ruling === 'string' ? { ruling: raw.ruling } : {}),
  };
}

function wolfCommanderTargetingReadReply(value: unknown): WolfCommanderTargetingReadResult | null {
  const view = wolfCommanderTargetingView(value);
  if (view) return view;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  return reply.type === 'wolf-commander-targeting-unavailable' && typeof reply.sessionId === 'string' &&
    (reply.reason === 'waiting' || reply.reason === 'not-targeting')
    ? { type: reply.type, sessionId: reply.sessionId, reason: reply.reason } : null;
}

function wolfCommanderCycleAttackDialViewReply(value: unknown): WolfCommanderCycleAttackDialView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'cycle', 'navigationRevision', 'status', 'reason', 'groups',
    'groupId', 'targetGroupPursuit', 'damageCapacity', 'attackNumber',
  ]);
  const groups = Array.isArray(raw.groups)
    ? raw.groups.flatMap((entry): WolfCommanderCycleAttackDialView['groups'][number][] => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
      const candidate = entry as Record<string, unknown>;
      return typeof candidate.groupId === 'string' && /^fleet-[1-9][0-9]*$/.test(candidate.groupId) &&
        Number.isSafeInteger(candidate.pursuitValue) && (candidate.pursuitValue as number) >= 0 &&
        (candidate.pursuitValue as number) <= 10
        ? [{ groupId: candidate.groupId, pursuitValue: candidate.pursuitValue as number }]
        : [];
    }) : [];
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'wolf-commander-cycle-dial-view' ||
      typeof raw.sessionId !== 'string' || !raw.sessionId || !Number.isSafeInteger(raw.cycle) ||
      (raw.cycle as number) < 1 || !Number.isSafeInteger(raw.navigationRevision) ||
      (raw.navigationRevision as number) < 0 ||
      (raw.status !== 'available' && raw.status !== 'committed' && raw.status !== 'unavailable') ||
      !Array.isArray(raw.groups) || groups.length !== raw.groups.length ||
      new Set(groups.map(({ groupId }) => groupId)).size !== groups.length) return null;
  if (raw.status === 'unavailable' && raw.reason !== 'team-phase-closed' && raw.reason !== 'attack-in-progress') return null;
  if (raw.status !== 'unavailable' && raw.reason !== undefined) return null;
  if (raw.status === 'committed') {
    if (typeof raw.groupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(raw.groupId) ||
        !Number.isSafeInteger(raw.targetGroupPursuit) || (raw.targetGroupPursuit as number) < 0 ||
        (raw.targetGroupPursuit as number) > 10 || raw.damageCapacity !== 10 + (raw.targetGroupPursuit as number) ||
        !Number.isSafeInteger(raw.attackNumber) || (raw.attackNumber as number) < 1) return null;
  } else if (raw.groupId !== undefined || raw.targetGroupPursuit !== undefined ||
      raw.damageCapacity !== undefined || raw.attackNumber !== undefined) return null;
  return {
    type: 'wolf-commander-cycle-dial-view', sessionId: raw.sessionId, cycle: raw.cycle as number,
    navigationRevision: raw.navigationRevision as number, status: raw.status,
    ...(raw.reason === 'team-phase-closed' || raw.reason === 'attack-in-progress' ? { reason: raw.reason } : {}),
    groups,
    ...(raw.status === 'committed' ? {
      groupId: raw.groupId as string, targetGroupPursuit: raw.targetGroupPursuit as number,
      damageCapacity: raw.damageCapacity as number, attackNumber: raw.attackNumber as number,
    } : {}),
  };
}

function wolfCommanderCycleAttackResultReply(value: unknown): WolfCommanderCycleAttackResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'cycle', 'groupId', 'targetGroupPursuit',
    'damageCapacity', 'attackNumber', 'navigationRevision', 'marker', 'windowRevision',
  ]);
  if (Object.keys(raw).some((key) => !allowed.has(key)) ||
      (raw.status !== 'committed' && raw.status !== 'replayed') || raw.type !== 'wolf-commander-cycle-attack' ||
      typeof raw.sessionId !== 'string' || !raw.sessionId || typeof raw.requestId !== 'string' || !raw.requestId ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 1 ||
      typeof raw.groupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(raw.groupId) ||
      !Number.isSafeInteger(raw.targetGroupPursuit) || (raw.targetGroupPursuit as number) < 0 ||
      (raw.targetGroupPursuit as number) > 10 || raw.damageCapacity !== 10 + (raw.targetGroupPursuit as number) ||
      !Number.isSafeInteger(raw.attackNumber) || (raw.attackNumber as number) < 1 ||
      !Number.isSafeInteger(raw.navigationRevision) || (raw.navigationRevision as number) < 0 ||
      !Number.isSafeInteger(raw.windowRevision) || (raw.windowRevision as number) < 1 ||
      typeof raw.marker !== 'object' || raw.marker === null || Array.isArray(raw.marker)) return null;
  const marker = raw.marker as Record<string, unknown>;
  if (marker.type !== 'wolf-commander-cycle-attack' || marker.cycle !== raw.cycle ||
      marker.groupId !== raw.groupId || marker.targetGroupPursuit !== raw.targetGroupPursuit ||
      marker.navigationRevision !== raw.navigationRevision || marker.attackNumber !== raw.attackNumber ||
      typeof marker.commanderUid !== 'string' || typeof marker.requestId !== 'string') return null;
  return {
    status: raw.status, type: 'wolf-commander-cycle-attack', sessionId: raw.sessionId,
    requestId: raw.requestId, cycle: raw.cycle as number, groupId: raw.groupId,
    targetGroupPursuit: raw.targetGroupPursuit as number, damageCapacity: raw.damageCapacity as number,
    attackNumber: raw.attackNumber as number, navigationRevision: raw.navigationRevision as number,
  };
}

function wolfCommanderRangeTargetDialViewReply(value: unknown): WolfCommanderRangeTargetDialView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'attackId', 'turn', 'revision', 'range', 'targetGroupId', 'ring', 'ships', 'adjustmentUsed',
  ]);
  const ring = Array.isArray(raw.ring)
    ? raw.ring.flatMap((entry): WolfCommanderRangeTargetDialView['ring'][number][] => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
      const candidate = entry as Record<string, unknown>;
      return typeof candidate.targetId === 'string' && candidate.targetId.length > 0 &&
        Number.isSafeInteger(candidate.targetNumber) && (candidate.targetNumber as number) > 0
        ? [{ targetId: candidate.targetId, targetNumber: candidate.targetNumber as number }]
        : [];
    }) : [];
  const ships = Array.isArray(raw.ships)
    ? raw.ships.flatMap((entry): WolfCommanderRangeTargetDialView['ships'][number][] => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
      const candidate = entry as Record<string, unknown>;
      return Number.isSafeInteger(candidate.rosterIndex) && (candidate.rosterIndex as number) >= 0 &&
        typeof candidate.shipId === 'string' && candidate.shipId.startsWith('wolf-') &&
        typeof candidate.currentTarget === 'string' &&
        Number.isSafeInteger(candidate.currentTargetNumber) && (candidate.currentTargetNumber as number) > 0
        ? [{ rosterIndex: candidate.rosterIndex as number, shipId: candidate.shipId,
          currentTarget: candidate.currentTarget, currentTargetNumber: candidate.currentTargetNumber as number }]
        : [];
    }) : [];
  if (Object.keys(raw).some((key) => !allowed.has(key)) || raw.type !== 'wolf-commander-range-target-dial-view' ||
      typeof raw.sessionId !== 'string' || !raw.sessionId || typeof raw.attackId !== 'string' || !raw.attackId ||
      !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      (raw.range !== 'long-range' && raw.range !== 'medium-range' && raw.range !== 'short-range') ||
      (raw.targetGroupId !== undefined && (typeof raw.targetGroupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(raw.targetGroupId))) ||
      !Array.isArray(raw.ring) || ring.length !== raw.ring.length || ring.length < 1 || ring.length > 8 ||
      new Set(ring.map(({ targetId }) => targetId)).size !== ring.length ||
      ring.some(({ targetNumber }, index) => targetNumber !== index + 1) ||
      !Array.isArray(raw.ships) || ships.length !== raw.ships.length ||
      new Set(ships.map(({ rosterIndex }) => rosterIndex)).size !== ships.length || typeof raw.adjustmentUsed !== 'boolean' ||
      ships.some(({ currentTarget, currentTargetNumber }) => ring[currentTargetNumber - 1]?.targetId !== currentTarget)) return null;
  return {
    type: 'wolf-commander-range-target-dial-view', sessionId: raw.sessionId, attackId: raw.attackId,
    turn: raw.turn as number, revision: raw.revision as number, range: raw.range,
    ...(typeof raw.targetGroupId === 'string' ? { targetGroupId: raw.targetGroupId } : {}),
    ring, ships, adjustmentUsed: raw.adjustmentUsed,
  };
}

function wolfCommanderRangeTargetAdjustmentResultReply(value: unknown): WolfCommanderRangeTargetAdjustmentResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'attackId', 'range', 'rosterIndex',
    'instanceId', 'shipId', 'fromTarget', 'toTarget', 'fromTargetNumber', 'toTargetNumber', 'delta',
  ]);
  if (Object.keys(raw).some((key) => !allowed.has(key)) ||
      (raw.status !== 'committed' && raw.status !== 'replayed') ||
      raw.type !== 'wolf-commander-range-target-adjustment' || typeof raw.sessionId !== 'string' || !raw.sessionId ||
      typeof raw.requestId !== 'string' || !raw.requestId || !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      typeof raw.attackId !== 'string' || !raw.attackId ||
      (raw.range !== 'long-range' && raw.range !== 'medium-range' && raw.range !== 'short-range') ||
      !Number.isSafeInteger(raw.rosterIndex) || (raw.rosterIndex as number) < 0 ||
      typeof raw.shipId !== 'string' || !raw.shipId.startsWith('wolf-') ||
      raw.instanceId !== `${raw.rosterIndex}:${raw.shipId}` ||
      typeof raw.fromTarget !== 'string' || !raw.fromTarget || typeof raw.toTarget !== 'string' || !raw.toTarget ||
      !Number.isSafeInteger(raw.fromTargetNumber) || (raw.fromTargetNumber as number) < 1 ||
      !Number.isSafeInteger(raw.toTargetNumber) || (raw.toTargetNumber as number) < 1 ||
      (raw.delta !== -1 && raw.delta !== 1)) return null;
  return {
    status: raw.status, type: 'wolf-commander-range-target-adjustment', sessionId: raw.sessionId,
    requestId: raw.requestId, turn: raw.turn as number, revision: raw.revision as number,
    attackId: raw.attackId, range: raw.range, rosterIndex: raw.rosterIndex as number,
    instanceId: raw.instanceId, shipId: raw.shipId, fromTarget: raw.fromTarget, toTarget: raw.toTarget,
    fromTargetNumber: raw.fromTargetNumber as number, toTargetNumber: raw.toTargetNumber as number,
    delta: raw.delta,
  };
}

function wolfCommanderTargetRerollReply(value: unknown): WolfCommanderTargetRerollResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const view = wolfCommanderTargetingView(reply.view);
  const indexes = Array.isArray(reply.rerolledIndexes)
    ? reply.rerolledIndexes.filter((index): index is number => Number.isSafeInteger(index) && (index as number) >= 0)
    : [];
  if (reply.status !== 'committed' || reply.type !== 'wolf-commander-target-reroll' ||
      typeof reply.sessionId !== 'string' || !reply.sessionId || typeof reply.requestId !== 'string' ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 || reply.currentStep !== 'targeting' ||
      !Array.isArray(reply.rerolledIndexes) || indexes.length !== reply.rerolledIndexes.length ||
      !view || view.sessionId !== reply.sessionId) return null;
  return {
    status: 'committed', type: 'wolf-commander-target-reroll', sessionId: reply.sessionId,
    requestId: reply.requestId, turn: reply.turn as number, revision: reply.revision as number,
    currentStep: 'targeting', rerolledIndexes: indexes, view,
  };
}

export interface WolfConsoleVisitReply {
  readonly status: 'observing';
  readonly type: 'wolf-console-visit';
  readonly sessionId: string;
  readonly visitId: string;
  readonly cycle: number;
  readonly actorUid: string;
  readonly coverRoleId: string;
  readonly targetShipId: string;
  readonly startedAt: string;
  readonly eligibleAt: string;
  readonly expiresAt: string;
}

export interface WolfConsoleSabotageReply {
  readonly status: 'committed';
  readonly type: 'wolf-console-sabotage';
  readonly sessionId: string;
  readonly requestId: string;
  readonly visitId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly actorUid: string;
  readonly coverRoleId: string;
  readonly targetShipId: string;
  readonly targetSystemId: string;
  readonly targetSystemName: string;
  readonly mode: 'random' | 'chosen';
  readonly suspicion: number;
  readonly auditId: string;
}

/** Start the server-owned physical observation window for console sabotage. */
export async function startWolfConsoleVisit(
  targetUid: string,
  targetShipId: string,
): Promise<WolfConsoleVisitReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || store.session.phase !== 'active') {
    throw new ClientGuardError('An active GM session is required before observing a console visit.');
  }
  requireFreshSessionAuthority('Reconnect before observing a console visit.');
  await ensureSignedIn();
  const payload = {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedCycle: store.session.currentTurn,
    targetUid,
    targetShipId,
  };
  const call = commandCallable<typeof payload, WolfConsoleVisitReply>('startWolfConsoleVisit');
  return (await call(payload)).data;
}

/** Resolve the observed visit; target damage and suspicion remain server-owned. */
export async function resolveWolfConsoleSabotage(
  visitId: string,
  mode: 'random' | 'chosen',
  chosenSystemId?: string,
): Promise<WolfConsoleSabotageReply> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || store.session.phase !== 'active') {
    throw new ClientGuardError('An active GM session is required before resolving console sabotage.');
  }
  requireFreshSessionAuthority('Reconnect before resolving console sabotage.');
  await ensureSignedIn();
  const payload = {
    sessionId: store.session.id,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    visitId,
    expectedCycle: store.session.currentTurn,
    mode,
    ...(mode === 'chosen' && chosenSystemId ? { chosenSystemId } : {}),
  };
  const call = commandCallable<typeof payload, WolfConsoleSabotageReply>('resolveWolfConsoleSabotage',
  );
  return (await call(payload)).data;
}

/** Acknowledge one exact private alert and confirm its printed clue was handled. */
export async function acknowledgeWolfHackingAlert(
  alert: Pick<PendingWolfHackingAlert, 'sessionId' | 'alertId' | 'revision'>,
): Promise<AcknowledgeWolfHackingAlertResult> {
  const initial = useSessionStore.getState();
  if (!initial.session || !initial.me || initial.me.role !== 'gm' || !initial.gmInstance ||
      initial.session.id !== alert.sessionId || initial.gmInstance.sessionId !== alert.sessionId ||
      initial.gmInstance.uid !== initial.me.uid) {
    throw new ClientGuardError('The current facilitator session is required to acknowledge this alert.');
  }
  requireFreshSessionAuthority('Reconnect before acknowledging a hacking alert.');
  const sessionId = initial.session.id;
  const instanceId = initial.gmInstance.id;
  const uid = initial.me.uid;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, uid);
  await ensureSignedIn();
  const authorityIsCurrent = () => {
    const current = useSessionStore.getState();
    return current.session?.id === sessionId && current.me?.role === 'gm' &&
      current.me.uid === uid && current.gmInstance?.id === instanceId &&
      current.gmInstance.uid === uid && current.gmInstance.sessionId === sessionId &&
      authorityCheckpointIsCurrent(checkpoint);
  };
  if (!authorityIsCurrent()) {
    throw new ClientGuardError('The facilitator authority changed before the alert could be acknowledged.');
  }
  const payload = {
    sessionId,
    instanceId,
    requestId: commandId(),
    alertId: alert.alertId,
    expectedRevision: alert.revision,
  };
  const call = commandCallable<typeof payload, AcknowledgeWolfHackingAlertResult>('acknowledgeWolfHackingAlert',
  );
  const result = (await call(payload)).data;
  if (!authorityIsCurrent()) {
    throw new ClientGuardError('The facilitator authority changed before the acknowledgement was confirmed.');
  }
  if (result.status !== 'acknowledged' || result.type !== 'wolf-hacking-alert-acknowledgement' ||
      result.sessionId !== sessionId || result.requestId !== payload.requestId ||
      result.alertId !== alert.alertId || typeof result.noticeId !== 'string' ||
      !Number.isSafeInteger(result.noticeSequence) || result.noticeSequence < 1 ||
      result.noticeSequence > 10_000 ||
      result.noticeId !== `notice-${String(result.noticeSequence).padStart(12, '0')}` ||
      result.revision !== 2) {
    throw new ClientGuardError('The facilitator acknowledgement response was malformed.');
  }
  return result;
}

/** Mark the approximate first Wolf-attack window from an active GM console. */
export async function setWolfAttackWindow(
  status: WolfAttackWindowStatus,
  expectedRevision: number,
  threat?: Readonly<{ targetGroupId: string; threatSiteCode?: 'L' | 'M' | 'P'; threatSourceId?: string }>,
): Promise<WolfAttackWindow> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before marking the Wolf-attack timing window.');
  }
  requireFreshSessionAuthority('Reconnect before marking the Wolf-attack timing window.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  if (status === 'due' && threat && (!/^fleet-[1-9][0-9]*$/.test(threat.targetGroupId) ||
      (threat.threatSiteCode === undefined) !== (threat.threatSourceId === undefined) ||
      (threat.threatSourceId !== undefined && !/^arrival-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(threat.threatSourceId)))) {
    throw new ClientGuardError('Select a current fleet group and live source before marking a Wolf threat due.');
  }
  const payload = {
    sessionId,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedRevision,
    status,
    ...(status === 'due' && threat ? {
      targetGroupId: threat.targetGroupId,
      ...(threat.threatSiteCode ? { threatSiteCode: threat.threatSiteCode } : {}),
      ...(threat.threatSourceId ? { threatSourceId: threat.threatSourceId } : {}),
    } : {}),
  };
  const call = commandCallable<typeof payload, unknown>('setWolfAttackWindow');
  try {
    const reply = wolfAttackWindowReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Wolf-attack timing marker.');
    // The private projection listener remains the source of truth for the GM
    // panel. The callable reply is safe to render immediately after commit.
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the GM's live, server-validated L/M/P choices for one fleet group. */
export async function getWolfAttackThreatWindowOptions(
  targetGroupId: string,
): Promise<WolfAttackThreatWindowOptions> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'gm' || !store.gmInstance ||
      store.gmInstance.sessionId !== store.session.id || store.gmInstance.uid !== store.me.uid) {
    throw new ClientGuardError('An active GM instance is required to read Wolf threat choices.');
  }
  requireFreshSessionAuthority('Reconnect before reading Wolf threat choices.');
  const sessionId = store.session.id;
  const cycle = store.session.currentTurn;
  if (typeof cycle !== 'number' || !Number.isSafeInteger(cycle) || cycle < 1) {
    throw new ClientGuardError('A current game cycle is required to read Wolf threat choices.');
  }
  const checkpoint = sessionAuthorityCheckpoint(sessionId, store.me.uid);
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string; instanceId: string; targetGroupId: string }, unknown>('getWolfAttackThreatWindowOptions',
  );
  try {
    const view = wolfAttackThreatWindowOptionsReply(
      (await call({ sessionId, instanceId: store.gmInstance.id, targetGroupId })).data,
      sessionId, targetGroupId, cycle,
    );
    if (!view) throw new ClientGuardError('The server returned invalid Wolf threat source options.');
    if (!authorityCheckpointIsCurrent(checkpoint)) {
      throw new ClientGuardError('The facilitator session changed before Wolf threat choices arrived.');
    }
    return view;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Save a server-validated, facilitator-only Wolf preparation draft. */
export async function stageWolfAttackPreparation(
  preparation: Omit<WolfAttackPreparation, 'revision'>,
  expectedRevision: number,
): Promise<WolfAttackPreparation> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before staging a private Wolf attack preparation.');
  }
  requireFreshSessionAuthority('Reconnect before staging a private Wolf attack preparation.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedRevision,
    turn: preparation.turn,
    shipIds: [...preparation.shipIds],
    targetMode: preparation.targetMode,
    targetAssignments: preparation.targetAssignments.map(({ cardIndex, targetShipId }) => ({
      cardIndex,
      targetShipId,
    })),
    modifiers: [...preparation.modifiers],
    notes: preparation.notes,
  };
  const call = commandCallable<typeof payload, unknown>('stageWolfAttackPreparation');
  try {
    const reply = wolfAttackPreparationReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Wolf-attack preparation.');
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit the GM's atomic Wolf declaration after the private draft is saved. */
export async function declareWolfAttack(expectedRevision: number): Promise<WolfAttackDeclarationResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before declaring the Wolf attack.');
  }
  requireFreshSessionAuthority('Reconnect before declaring the Wolf attack.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedRevision,
  };
  const call = commandCallable<typeof payload, unknown>('declareWolfAttack');
  try {
    const reply = wolfAttackDeclarationReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Wolf-attack declaration.');
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Advance the live GM attack state from targeting into its printed Long Range step. */
export async function advanceWolfAttackToLongRange(
  expectedTurn: number,
  expectedRevision: number,
  reason: string,
  dangerConfirmed: true,
): Promise<WolfAttackStageAdvanceResult> {
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 8 || cleanReason.length > 400) {
    throw new ClientGuardError('Enter an attack recovery reason between 8 and 400 characters.');
  }
  if (dangerConfirmed !== true) throw new ClientGuardError('Confirm the attack recovery before submitting it.');
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before advancing the Wolf attack.');
  }
  requireFreshSessionAuthority('Reconnect before advancing the Wolf attack.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId,
    instanceId: store.gmInstance.id,
    requestId: commandId(),
    expectedTurn,
    expectedRevision,
    reason: cleanReason,
    dangerConfirmed,
  };
  const call = commandCallable<typeof payload, unknown>('advanceWolfAttackToLongRange');
  try {
    const reply = wolfAttackStageAdvanceReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== payload.requestId ||
        reply.turn !== expectedTurn || reply.revision !== expectedRevision + 1 ||
        reply.delta.from.revision !== expectedRevision || reply.reason !== cleanReason) {
      throw new ClientGuardError('The server returned an invalid Wolf attack stage receipt.');
    }
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

export interface WolfAttackHoldRecheck {
  readonly status: 'held' | 'released';
  readonly sessionId: string;
  readonly revision: number | null;
}

/** #624: run the held Wolf attack's lifecycle again once its cause is fixed. */
export async function recheckWolfAttackHold(expectedRevision: number): Promise<WolfAttackHoldRecheck> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before re-checking the Wolf attack.');
  requireFreshSessionAuthority('Reconnect before re-checking the Wolf attack.');
  const sessionId = store.session.id;
  await ensureSignedIn();
  const payload = { sessionId, instanceId: store.gmInstance.id, expectedRevision };
  const call = commandCallable<typeof payload, unknown>('recheckWolfAttackHold');
  try {
    const data = (await call(payload)).data as Partial<WolfAttackHoldRecheck> | null;
    if (!data || data.sessionId !== sessionId || (data.status !== 'held' && data.status !== 'released')) {
      throw new ClientGuardError('The server returned an invalid Wolf attack re-check.');
    }
    return { status: data.status, sessionId, revision: typeof data.revision === 'number' ? data.revision : null };
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** #596 (596-A9): one boarded ship's result as the facilitator settled it at the table. */
export interface WolfBoardingSettlementResult {
  readonly targetShipId: string;
  readonly survivingBoardingParties: number;
  /** The ship's own Security Teams after the boarding. */
  readonly securityTeams: number;
  /** Each offered craft's Security Teams after the boarding; the server requires every offered craft (#596 round 2). */
  readonly craftSecurityTeams: Readonly<Record<string, number>>;
  readonly militiaLeaderKilled: boolean;
}

export interface WolfBoardingSettlementReceipt {
  readonly status: 'committed';
  readonly type: 'wolf-boarding-settlement';
  readonly sessionId: string;
  readonly requestId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
}

/**
 * #596 (596-A9): settle a boarding held on a record no facilitator control corrects, from the result the
 * table reached, at the hold's revision. The attack then resolves from that result.
 */
export async function settleWolfBoarding(
  expectedRevision: number, reason: string, targets: readonly WolfBoardingSettlementResult[],
): Promise<WolfBoardingSettlementReceipt> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 1 || cleanReason.length > 300) {
    throw new ClientGuardError('Give a settlement reason of at most 300 characters.');
  }
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before settling a boarding.');
  requireFreshSessionAuthority('Reconnect before settling a boarding.');
  const sessionId = store.session.id;
  await ensureSignedIn();
  const requestId = commandId();
  const payload = { sessionId, instanceId: store.gmInstance.id, requestId, expectedRevision, reason: cleanReason,
    targets: targets.map((target) => ({ ...target, craftSecurityTeams: { ...target.craftSecurityTeams } })) };
  const call = commandCallable<typeof payload, unknown>('settleWolfBoarding');
  try {
    const data = (await call(payload)).data as Partial<WolfBoardingSettlementReceipt> | null;
    if (!data || data.status !== 'committed' || data.type !== 'wolf-boarding-settlement' ||
        data.sessionId !== sessionId || data.requestId !== requestId || data.revision !== expectedRevision + 1 ||
        typeof data.attackId !== 'string' || !Number.isSafeInteger(data.turn)) {
      throw new ClientGuardError('The server returned an invalid boarding settlement receipt.');
    }
    return data as WolfBoardingSettlementReceipt;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the active Dione Engineer's server-filtered Maliades launch state. */
export async function getDioneMaliadesLaunch(): Promise<DioneMaliadesLaunchView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.activeConsoleRoleId !== 'dione-engineer') {
    throw new ClientGuardError('Only the active Dione Engineer may read Maliades launch authority.');
  }
  requireFreshSessionAuthority('Reconnect before reading Maliades launch authority.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getDioneMaliadesLaunch');
  try {
    const reply = dioneMaliadesLaunchViewReply((await call({ sessionId })).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Maliades launch view.');
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit one Maliades launch against the exact Wolf-attack revision shown to the Engineer. */
export async function launchDioneMaliades(
  expectedTurn: number,
  expectedRevision: number,
): Promise<DioneMaliadesLaunchResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.activeConsoleRoleId !== 'dione-engineer') {
    throw new ClientGuardError('Only the active Dione Engineer may launch Maliades.');
  }
  requireFreshSessionAuthority('Reconnect before launching Maliades.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedTurn, expectedRevision };
  const call = commandCallable<typeof payload, unknown>('launchDioneMaliades');
  try {
    const reply = dioneMaliadesLaunchResultReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Maliades launch result.');
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the active P.D.F. Colonel's server-filtered Wolf launch eligibility. */
export async function getPdfEscortWingLaunch(): Promise<PdfEscortWingLaunchView | null> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.sessionId !== store.session.id ||
      store.me.activeConsoleRoleId !== 'refinery-124-pdf-colonel') {
    throw new ClientGuardError('Only the active P.D.F. Colonel may read Escort Wing launch authority.');
  }
  requireFreshSessionAuthority('Reconnect before reading Escort Wing launch authority.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getPdfEscortWingLaunch');
  try {
    const rawReply = (await call({ sessionId })).data;
    const current = useSessionStore.getState();
    if (!authorityCheckpointIsCurrent(checkpoint) || current.session?.id !== sessionId ||
        current.me?.sessionId !== sessionId || current.me?.activeConsoleRoleId !== 'refinery-124-pdf-colonel') {
      return null;
    }
    const reply = pdfEscortWingLaunchViewReply(rawReply);
    if (!reply || reply.sessionId !== sessionId) {
      throw new ClientGuardError('The server returned an invalid Escort Wing launch view.');
    }
    return reply;
  } catch (cause) {
    const current = useSessionStore.getState();
    if (!authorityCheckpointIsCurrent(checkpoint) || current.session?.id !== sessionId ||
        current.me?.sessionId !== sessionId || current.me?.activeConsoleRoleId !== 'refinery-124-pdf-colonel') {
      return null;
    }
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit the P.D.F. Colonel launch against both displayed server revisions. */
export async function launchPdfEscortWing(
  expectedTurn: number,
  expectedRevision: number,
  expectedWingRevision: number,
): Promise<PdfEscortWingLaunchResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.activeConsoleRoleId !== 'refinery-124-pdf-colonel') {
    throw new ClientGuardError('Only the active P.D.F. Colonel may launch the Escort Wing.');
  }
  requireFreshSessionAuthority('Reconnect before launching the Escort Wing.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedTurn, expectedRevision, expectedWingRevision };
  const call = commandCallable<typeof payload, unknown>('launchPdfEscortWing');
  try {
    const reply = pdfEscortWingLaunchResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== payload.requestId ||
        reply.turn !== expectedTurn || reply.revision !== expectedRevision + 1 ||
        reply.wingRevision !== expectedWingRevision + 1 || !reply.launched) {
      throw new ClientGuardError('The server returned an invalid Escort Wing launch receipt.');
    }
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the current Wing Commander's per-bay AEGIS launch choice. */
export async function getAegisFighterWingLaunch(
  wingId: 'fighter-wing-alpha' | 'fighter-wing-bravo',
): Promise<AegisFighterWingLaunchView | null> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.sessionId !== store.session.id ||
      store.me.activeConsoleRoleId !== 'wing-commander') {
    throw new ClientGuardError('Only the active AEGIS Wing Commander may read Fighter Bay launch authority.');
  }
  requireFreshSessionAuthority('Reconnect before reading Fighter Wing launch authority.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string; wingId: typeof wingId }, unknown>('getAegisFighterWingLaunch',
  );
  try {
    const rawReply = (await call({ sessionId, wingId })).data;
    const current = useSessionStore.getState();
    if (!authorityCheckpointIsCurrent(checkpoint) || current.session?.id !== sessionId ||
        current.me?.sessionId !== sessionId || current.me?.activeConsoleRoleId !== 'wing-commander') return null;
    const reply = aegisFighterWingLaunchViewReply(rawReply);
    if (!reply || reply.sessionId !== sessionId || reply.wingId !== wingId) {
      throw new ClientGuardError('The server returned an invalid AEGIS Fighter Wing launch view.');
    }
    return reply;
  } catch (cause) {
    const current = useSessionStore.getState();
    if (!authorityCheckpointIsCurrent(checkpoint) || current.session?.id !== sessionId ||
        current.me?.sessionId !== sessionId || current.me?.activeConsoleRoleId !== 'wing-commander') return null;
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit the Wing Commander's launch against the displayed attack and wing revisions. */
export async function launchAegisFighterWing(
  wingId: 'fighter-wing-alpha' | 'fighter-wing-bravo',
  expectedTurn: number,
  expectedRevision: number,
  expectedWingRevision: number,
): Promise<AegisFighterWingLaunchResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.sessionId !== store.session.id ||
      store.me.activeConsoleRoleId !== 'wing-commander') {
    throw new ClientGuardError('Only the active AEGIS Wing Commander may launch a Fighter Wing.');
  }
  requireFreshSessionAuthority('Reconnect before launching the Fighter Wing.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedTurn, expectedRevision, expectedWingRevision, wingId };
  const call = commandCallable<typeof payload, unknown>('launchAegisFighterWing');
  try {
    const reply = aegisFighterWingLaunchResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== payload.requestId ||
        reply.wingId !== wingId || reply.turn !== expectedTurn || reply.revision !== expectedRevision + 1 ||
        reply.wingRevision !== expectedWingRevision + 1 || !reply.launched) {
      throw new ClientGuardError('The server returned an invalid AEGIS Fighter Wing launch receipt.');
    }
    if (!authorityCheckpointIsCurrent(checkpoint)) return reply;
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Explicitly pass one current launch opportunity without affecting another wing or source. */
export async function passWolfFighterLaunchChoice(
  sourceId: WolfFighterLaunchChoiceSourceId,
  expectedTurn: number,
  expectedRevision: number,
  expectedWingRevision?: number,
): Promise<WolfFighterLaunchChoiceResult> {
  const roleId = sourceId === 'fighter-wing-alpha' || sourceId === 'fighter-wing-bravo'
    ? 'wing-commander' : sourceId === 'pdf-escort-fighter-wing'
      ? 'refinery-124-pdf-colonel' : 'dione-engineer';
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.sessionId !== store.session.id ||
      store.me.activeConsoleRoleId !== roleId) {
    throw new ClientGuardError(`Only the active ${roleId} console may pass this fighter launch choice.`);
  }
  if ((sourceId === 'maliades') !== (expectedWingRevision === undefined)) {
    throw new ClientGuardError('The fighter launch pass requires the current wing revision when applicable.');
  }
  requireFreshSessionAuthority('Reconnect before passing this fighter launch choice.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = {
    sessionId, requestId, sourceId, expectedTurn, expectedRevision,
    ...(expectedWingRevision === undefined ? {} : { expectedWingRevision }),
  };
  const call = commandCallable<typeof payload, unknown>('passWolfFighterLaunchChoice');
  try {
    const reply = wolfFighterLaunchChoiceResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId ||
        reply.sourceId !== sourceId || reply.turn !== expectedTurn || reply.revision !== expectedRevision + 1) {
      throw new ClientGuardError('The server returned an invalid fighter launch pass receipt.');
    }
    const current = useSessionStore.getState();
    if (!authorityCheckpointIsCurrent(checkpoint) || current.me?.activeConsoleRoleId !== roleId) {
      throw new ClientGuardError('The fighter launch authority changed before the pass committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the server-filtered targeting projection for the active Wolf Commander. */
export async function getWolfCommanderTargeting(): Promise<WolfCommanderTargetingReadResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the active Wolf Commander may read targeting dice.');
  }
  requireFreshSessionAuthority('Reconnect before reading Wolf targeting dice.');
  const sessionId = store.session.id;
  const expectedCycle = store.session.currentTurn;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId };
  const call = commandCallable<typeof payload, unknown>('getWolfCommanderTargeting');
  try {
    const reply = wolfCommanderTargetingReadReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Wolf Commander targeting view.');
    if (reply.sessionId !== sessionId ||
        (reply.type === 'wolf-commander-targeting-view' && reply.turn !== expectedCycle)) {
      throw new ClientGuardError('The server returned a Wolf Commander targeting view for another session.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedCycle)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this response arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the Commander-only group pursuit dial for the current live Team Phase. */
export async function getWolfCommanderCycleAttackDial(): Promise<WolfCommanderCycleAttackDialView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null || store.me.role !== 'player') {
    throw new ClientGuardError('Only the active Wolf Commander may read the cycle attack dial.');
  }
  requireFreshSessionAuthority('Reconnect before reading the Commander attack dial.');
  const sessionId = store.session.id;
  const expectedCycle = store.session.currentTurn;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getWolfCommanderCycleAttackDial');
  try {
    const view = wolfCommanderCycleAttackDialViewReply((await call({ sessionId })).data);
    if (!view || view.sessionId !== sessionId || view.cycle !== store.session.currentTurn) {
      throw new ClientGuardError('The server returned an invalid Commander pursuit dial.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedCycle)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this response arrived.');
    }
    return view;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit ten base capacity plus the selected group's current pursuit, once per cycle. */
export async function commitWolfCommanderAttackDial(
  targetGroupId: string,
  expectedCycle: number,
  expectedNavigationRevision: number,
): Promise<WolfCommanderCycleAttackResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null || store.me.role !== 'player') {
    throw new ClientGuardError('Only the active Wolf Commander may commit the cycle attack dial.');
  }
  requireFreshSessionAuthority('Reconnect before committing the Commander attack dial.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId, requestId: commandId(), expectedCycle, expectedNavigationRevision, targetGroupId,
  };
  const call = commandCallable<typeof payload, unknown>('commitWolfCommanderAttackDial');
  try {
    const result = wolfCommanderCycleAttackResultReply((await call(payload)).data);
    if (!result || result.sessionId !== sessionId || result.requestId !== payload.requestId ||
        result.cycle !== expectedCycle || result.groupId !== targetGroupId ||
        result.navigationRevision !== expectedNavigationRevision || result.attackNumber < 1) {
      throw new ClientGuardError('The server returned an invalid Commander attack dial receipt.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedCycle)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this dial was confirmed.');
    }
    return result;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the narrow current-range target view for the assigned Wolf Commander. */
export async function getWolfCommanderRangeTargetDial(): Promise<WolfCommanderRangeTargetDialView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null || store.me.role !== 'player') {
    throw new ClientGuardError('Only the active Wolf Commander may read the range target dial.');
  }
  requireFreshSessionAuthority('Reconnect before reading the Commander range target dial.');
  const sessionId = store.session.id;
  const expectedCycle = store.session.currentTurn;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getWolfCommanderRangeTargetDial');
  try {
    const view = wolfCommanderRangeTargetDialViewReply((await call({ sessionId })).data);
    if (!view || view.sessionId !== sessionId || view.turn !== expectedCycle) {
      throw new ClientGuardError('The server returned an invalid Commander range target dial.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedCycle)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this response arrived.');
    }
    return view;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Move one ship's target by one step on this range's printed fleet ring. */
export async function applyWolfCommanderRangeTargetAdjustment(
  view: WolfCommanderRangeTargetDialView,
  rosterIndex: number,
  delta: -1 | 1,
): Promise<WolfCommanderRangeTargetAdjustmentResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null || store.me.role !== 'player') {
    throw new ClientGuardError('Only the active Wolf Commander may adjust a range target.');
  }
  requireFreshSessionAuthority('Reconnect before adjusting a Wolf range target.');
  if (view.sessionId !== store.session.id || view.adjustmentUsed || (delta !== -1 && delta !== 1)) {
    throw new ClientGuardError('Refresh the live Commander range target dial before making a choice.');
  }
  const selected = view.ships.find((ship) => ship.rosterIndex === rosterIndex);
  if (!selected) throw new ClientGuardError('Select a Wolf ship from the current range target dial.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId, requestId: commandId(), attackId: view.attackId,
    expectedTurn: view.turn, expectedRevision: view.revision,
    range: view.range, rosterIndex, delta,
  };
  const call = commandCallable<typeof payload, unknown>('applyWolfCommanderRangeTargetAdjustment');
  try {
    const result = wolfCommanderRangeTargetAdjustmentResultReply((await call(payload)).data);
    if (!result || result.sessionId !== sessionId || result.requestId !== payload.requestId ||
        result.attackId !== view.attackId || result.turn !== view.turn || result.revision !== view.revision + 1 ||
        result.range !== view.range || result.rosterIndex !== rosterIndex || result.shipId !== selected.shipId ||
        result.instanceId !== `${rosterIndex}:${selected.shipId}` || result.fromTarget !== selected.currentTarget ||
        result.fromTargetNumber !== selected.currentTargetNumber ||
        view.ring[result.toTargetNumber - 1]?.targetId !== result.toTarget || result.delta !== delta) {
      throw new ClientGuardError('The server returned an invalid Commander target adjustment receipt.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, view.turn)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before the target adjustment was confirmed.');
    }
    return result;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Publish one member-visible, attributable Commander fleet address for this cycle. */
export async function publishWolfCommanderAddress(
  message: string,
  expectedCycle: number,
): Promise<WolfCommanderAddressResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      store.me.replacementRoleId !== 'wolf-commander' || store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the active Wolf Commander may address the fleet.');
  }
  requireFreshSessionAuthority('Reconnect before addressing the fleet.');
  const text = message.trim();
  if (!Number.isSafeInteger(expectedCycle) || expectedCycle !== store.session.currentTurn ||
      text.length < 1 || text.length > 1000) {
    throw new ClientGuardError('Use a short message for the current cycle.');
  }
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedCycle, message: text };
  const call = commandCallable<typeof payload, unknown>('publishWolfCommanderAddress');
  try {
    const result = wolfCommanderAddressResultReply((await call(payload)).data);
    if (!result || result.sessionId !== sessionId || result.requestId !== payload.requestId ||
        result.cycle !== expectedCycle) {
      throw new ClientGuardError('The server returned an invalid Commander address receipt.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedCycle)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this address was confirmed.');
    }
    return result;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Offer the printed medium-jump-to-0101 condition with an explicit response deadline. */
export async function createWolfAmnestyOffer(
  targetShipId: string,
  expectedCycle: number,
  responseDeadlineMinutes: number,
): Promise<WolfAmnestyMutationResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      store.me.replacementRoleId !== 'wolf-commander' || store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the active Wolf Commander may offer amnesty.');
  }
  requireFreshSessionAuthority('Reconnect before offering amnesty.');
  if (!Number.isSafeInteger(expectedCycle) || expectedCycle !== store.session.currentTurn ||
      typeof targetShipId !== 'string' || !targetShipId.trim() ||
      !Number.isSafeInteger(responseDeadlineMinutes) || responseDeadlineMinutes < 1 || responseDeadlineMinutes > 1440) {
    throw new ClientGuardError('Choose a target ship and response deadline for the current cycle.');
  }
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId, requestId: commandId(), expectedCycle, targetShipId, responseDeadlineMinutes,
  };
  const call = commandCallable<typeof payload, unknown>('createWolfAmnestyOffer');
  try {
    const result = wolfAmnestyMutationResultReply((await call(payload)).data);
    if (!result || result.sessionId !== sessionId || result.cycle !== expectedCycle ||
        result.targetShipId !== targetShipId || result.status !== 'offered') {
      throw new ClientGuardError('The server returned an invalid Commander amnesty offer.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedCycle)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this offer was confirmed.');
    }
    return result;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the offer only through the server's Commander/captain/facilitator audience filter. */
export async function getWolfAmnestyView(): Promise<WolfAmnestyView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementStatus != null ||
      (store.me.role !== 'player' && store.me.role !== 'gm')) {
    throw new ClientGuardError('An active player or facilitator session authority is required to read amnesty.');
  }
  if (store.me.role === 'gm' && (!store.gmInstance || store.gmInstance.sessionId !== store.session.id ||
      store.gmInstance.uid !== store.me.uid)) {
    throw new ClientGuardError('Reconnect through the current facilitator instance before reading amnesty.');
  }
  requireFreshSessionAuthority('Reconnect before reading the private amnesty record.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId };
  const call = commandCallable<typeof payload, unknown>('getWolfAmnestyView');
  try {
    const view = wolfAmnestyViewReply((await call(payload)).data);
    if (!view || view.sessionId !== sessionId) {
      throw new ClientGuardError('The server returned an invalid private amnesty view.');
    }
    if (!authorityCheckpointIsCurrent(checkpoint)) {
      throw new ClientGuardError(OUTDATED_PRIVATE_VIEW_MESSAGE);
    }
    return view;
  } catch (cause) {
    // #672 N10: a read the authority has moved past is outdated, not a service failure.
    if (authorityCheckpointIsCurrent(checkpoint)) useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Record the ship captain's explicit accept or decline response. */
export async function respondToWolfAmnesty(
  expectedRevision: number,
  answer: 'accept' | 'decline',
): Promise<WolfAmnestyMutationResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || store.me.replacementStatus != null) {
    throw new ClientGuardError('An active ship captain is required to respond to amnesty.');
  }
  requireFreshSessionAuthority('Reconnect before responding to amnesty.');
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
      (answer !== 'accept' && answer !== 'decline')) {
    throw new ClientGuardError('Refresh the current amnesty offer before responding.');
  }
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedRevision, answer };
  const call = commandCallable<typeof payload, unknown>('respondToWolfAmnesty');
  try {
    const result = wolfAmnestyMutationResultReply((await call(payload)).data);
    const expectedStatus = answer === 'accept' ? 'accepted-pending-facilitator' : 'declined';
    if (!result || result.sessionId !== sessionId || result.revision !== expectedRevision + 1 ||
        result.response !== answer || result.status !== expectedStatus) {
      throw new ClientGuardError('The server returned an invalid amnesty response receipt.');
    }
    if (!authorityCheckpointIsCurrent(checkpoint)) {
      throw new ClientGuardError('The session or captain authority changed before this response was confirmed.');
    }
    return result;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Record the facilitator's actual consequence; no automatic bargain is applied. */
export async function recordWolfAmnestyConsequence(
  expectedRevision: number,
  text: string,
): Promise<WolfAmnestyMutationResult> {
  const store = useSessionStore.getState();
  const instance = store.gmInstance;
  if (!store.session || !store.me || store.me.role !== 'gm' || !instance ||
      instance.sessionId !== store.session.id || instance.uid !== store.me.uid) {
    throw new ClientGuardError('A current facilitator instance is required to rule on amnesty.');
  }
  requireFreshSessionAuthority('Reconnect before recording the facilitator consequence.');
  const ruling = text.trim();
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || ruling.length < 1 || ruling.length > 2000) {
    throw new ClientGuardError('Write an explicit facilitator consequence for the current amnesty record.');
  }
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  const instanceId = instance.id;
  await ensureSignedIn();
  const payload = { sessionId, instanceId, requestId: commandId(), expectedRevision, text: ruling };
  const call = commandCallable<typeof payload, unknown>('recordWolfAmnestyConsequence');
  try {
    const result = wolfAmnestyMutationResultReply((await call(payload)).data);
    if (!result || result.sessionId !== sessionId || result.revision !== expectedRevision + 1 ||
        result.status !== 'facilitator-ruled' || result.ruling !== ruling) {
      throw new ClientGuardError('The server returned an invalid facilitator consequence receipt.');
    }
    if (!facilitatorRuleCallAuthorityCheckpointIsCurrent(sessionId, instanceId, checkpoint)) {
      throw new ClientGuardError('The session or facilitator authority changed before this consequence was confirmed.');
    }
    return result;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Apply one bounded selection of Commander rerolls with a revision CAS. */
export async function applyWolfCommanderTargetRerolls(
  expectedTurn: number,
  expectedRevision: number,
  rosterIndexes: readonly number[],
): Promise<WolfCommanderTargetRerollResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the active Wolf Commander may reroll targeting dice.');
  }
  requireFreshSessionAuthority('Reconnect before rerolling Wolf targeting dice.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId,
    requestId: commandId(),
    expectedTurn,
    expectedRevision,
    rosterIndexes: [...rosterIndexes],
  };
  const call = commandCallable<typeof payload, unknown>('applyWolfCommanderTargetRerolls');
  try {
    const reply = wolfCommanderTargetRerollReply((await call(payload)).data);
    if (!reply) throw new ClientGuardError('The server returned an invalid Wolf Commander reroll receipt.');
    if (reply.sessionId !== sessionId) {
      throw new ClientGuardError('The server returned a Wolf Commander reroll receipt for another session.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedTurn)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this response arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Close the Commander window, including when no targeting dice were rerolled. */
export async function finishWolfCommanderTargetingRerolls(
  expectedTurn: number,
  expectedRevision: number,
): Promise<WolfCommanderTargetingFinishResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.replacementRoleId !== 'wolf-commander' ||
      store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the active Wolf Commander may finish targeting rerolls.');
  }
  requireFreshSessionAuthority('Reconnect before finishing Wolf targeting rerolls.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedTurn, expectedRevision };
  const call = commandCallable<typeof payload, unknown>('finishWolfCommanderTargetingRerolls');
  try {
    const reply = wolfCommanderTargetingFinishReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId) {
      throw new ClientGuardError('The server returned an invalid Wolf Commander finish receipt.');
    }
    if (!wolfCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint, expectedTurn)) {
      throw new ClientGuardError('The Wolf Commander session or authority changed before this response arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read only the target identities required by the active AEGIS Executive Officer. */
export async function getAegisCommandAndControl(): Promise<AegisCommandAndControlView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may read Command and Control.');
  }
  requireFreshSessionAuthority('Reconnect before reading AEGIS Command and Control.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId };
  const call = commandCallable<typeof payload, unknown>('getAegisCommandAndControl');
  try {
    const reply = aegisCommandAndControlViewReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId) {
      throw new ClientGuardError('The server returned an invalid AEGIS Command and Control view.');
    }
    if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
      throw new ClientGuardError('The AEGIS Executive Officer session or authority changed before this response arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Redirect exactly one ship with the live private targeting revision. */
export async function applyAegisCommandAndControl(
  expectedTurn: number,
  expectedRevision: number,
  rosterIndex: number,
): Promise<AegisCommandAndControlResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may use Command and Control.');
  }
  requireFreshSessionAuthority('Reconnect before redirecting a Wolf ship.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId, requestId: commandId(), expectedTurn, expectedRevision, rosterIndex,
  };
  const call = commandCallable<typeof payload, unknown>('applyAegisCommandAndControl');
  try {
    const reply = aegisCommandAndControlResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== payload.requestId ||
        reply.turn !== expectedTurn || reply.revision !== expectedRevision + 1 || reply.rosterIndex !== rosterIndex) {
      throw new ClientGuardError('The server returned an invalid AEGIS Command and Control receipt.');
    }
    if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
      throw new ClientGuardError('The AEGIS Executive Officer session or authority changed before this response arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Explicitly pass the optional C&C redirect for this targeting revision. */
export async function passAegisCommandAndControl(
  expectedTurn: number,
  expectedRevision: number,
): Promise<AegisCommandAndControlPassResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may pass Command and Control.');
  }
  requireFreshSessionAuthority('Reconnect before passing AEGIS Command and Control.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = {
    sessionId, requestId: commandId(), expectedTurn, expectedRevision,
  };
  const call = commandCallable<typeof payload, unknown>('passAegisCommandAndControl');
  try {
    const reply = aegisCommandAndControlPassResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== payload.requestId ||
        reply.turn !== expectedTurn || reply.revision !== expectedRevision + 1) {
      throw new ClientGuardError('The server returned an invalid AEGIS Command and Control pass receipt.');
    }
    if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
      throw new ClientGuardError('The AEGIS Executive Officer session or authority changed before this response arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

function wolfFighterRangeActionViewReply(value: unknown): WolfFighterRangeActionView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'attackId', 'turn', 'revision', 'wingId', 'wingLabel', 'range',
    'choiceStatus', 'fighters', 'targets', 'launched', 'selectedFighterIndexes',
  ]);
  if (Object.keys(reply).some((key) => !allowed.has(key)) ||
      reply.type !== 'wolf-fighter-range-action-view' || typeof reply.sessionId !== 'string' || !reply.sessionId ||
      typeof reply.attackId !== 'string' || !reply.attackId ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      (reply.wingId !== 'fighter-wing-alpha' && reply.wingId !== 'fighter-wing-bravo') ||
      typeof reply.wingLabel !== 'string' || reply.wingLabel.length > 80 ||
      (reply.range !== 'medium-range' && reply.range !== 'short-range') ||
      (reply.choiceStatus !== 'pending' && reply.choiceStatus !== 'committed') ||
      !Array.isArray(reply.fighters) || !Array.isArray(reply.targets) || typeof reply.launched !== 'boolean') return null;
  const fighters = reply.fighters.flatMap((raw): Array<{ fighterIndex: number }> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const fighter = raw as Record<string, unknown>;
    return Object.keys(fighter).length === 1 && Number.isSafeInteger(fighter.fighterIndex) &&
      (fighter.fighterIndex as number) >= 0 && (fighter.fighterIndex as number) < 64
      ? [{ fighterIndex: fighter.fighterIndex as number }] : [];
  });
  const targets = reply.targets.flatMap((raw): Array<{ instanceId: string; label: string; targetNumber: number }> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const target = raw as Record<string, unknown>;
    return Object.keys(target).length === 3 && typeof target.instanceId === 'string' &&
      /^contact-[1-9]\d*$/.test(target.instanceId) && typeof target.label === 'string' && target.label.length <= 100 &&
      Number.isSafeInteger(target.targetNumber) && (target.targetNumber as number) >= 0 &&
      (target.targetNumber as number) <= 7
      ? [{ instanceId: target.instanceId, label: target.label, targetNumber: target.targetNumber as number }] : [];
  });
  const rawSelected = reply.selectedFighterIndexes;
  if (rawSelected !== undefined && !Array.isArray(rawSelected)) return null;
  const selected = Array.isArray(rawSelected)
    ? rawSelected.filter((value): value is number => Number.isSafeInteger(value) && value >= 0 && value < 64)
    : undefined;
  const selectedLengthMismatch = Array.isArray(rawSelected) && selected !== undefined &&
    selected.length !== rawSelected.length;
  if (fighters.length !== reply.fighters.length || targets.length !== reply.targets.length ||
      new Set(fighters.map(({ fighterIndex }) => fighterIndex)).size !== fighters.length ||
      new Set(targets.map(({ instanceId }) => instanceId)).size !== targets.length ||
      fighters.some(({ fighterIndex }, index) => fighterIndex !== index) ||
      selectedLengthMismatch ||
      (selected && (
        selected.some((index, position) => index >= fighters.length || (position > 0 && index <= selected[position - 1]!)))) ||
      (reply.choiceStatus === 'pending' && selected !== undefined) ||
      (reply.choiceStatus === 'committed' && selected === undefined)) return null;
  return {
    type: 'wolf-fighter-range-action-view', sessionId: reply.sessionId, attackId: reply.attackId,
    turn: reply.turn as number, revision: reply.revision as number,
    wingId: reply.wingId as WolfFighterRangeSourceId, wingLabel: reply.wingLabel,
    range: reply.range, choiceStatus: reply.choiceStatus, fighters, targets, launched: reply.launched,
    ...(selected === undefined ? {} : { selectedFighterIndexes: selected }),
  };
}

function wolfFighterRangeActionResultReply(value: unknown): WolfFighterRangeActionResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'range', 'wingId',
    'choiceStatus', 'selectedFighterIndexes', 'actionCount',
  ]);
  const selected = Array.isArray(reply.selectedFighterIndexes)
    ? reply.selectedFighterIndexes.filter((index): index is number => Number.isSafeInteger(index) && index >= 0 && index < 64)
    : [];
  if (Object.keys(reply).some((key) => !allowed.has(key)) ||
      (reply.status !== 'committed' && reply.status !== 'replayed') ||
      reply.type !== 'wolf-fighter-range-action-choice' || typeof reply.sessionId !== 'string' || !reply.sessionId ||
      typeof reply.requestId !== 'string' || !reply.requestId ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      (reply.range !== 'medium-range' && reply.range !== 'short-range') ||
      (reply.wingId !== 'fighter-wing-alpha' && reply.wingId !== 'fighter-wing-bravo') ||
      reply.choiceStatus !== 'pending-resolution' || !Array.isArray(reply.selectedFighterIndexes) ||
      selected.length !== reply.selectedFighterIndexes.length ||
      new Set(selected).size !== selected.length || selected.some((index, position) => position > 0 && index <= selected[position - 1]!) ||
      !Number.isSafeInteger(reply.actionCount) || reply.actionCount !== selected.length) return null;
  return {
    status: reply.status, type: 'wolf-fighter-range-action-choice', sessionId: reply.sessionId,
    requestId: reply.requestId, turn: reply.turn as number, revision: reply.revision as number,
    range: reply.range, wingId: reply.wingId as WolfFighterRangeSourceId,
    choiceStatus: 'pending-resolution', selectedFighterIndexes: selected, actionCount: reply.actionCount as number,
  };
}

function wolfRangeActionChoiceReadReply(value: unknown): WolfRangeActionChoiceReadResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (reply.type === 'wolf-range-action-choice-unavailable') {
    const allowed = new Set(['type', 'sessionId', 'reason']);
    return Object.keys(reply).every((key) => allowed.has(key)) && typeof reply.sessionId === 'string' &&
      (reply.reason === 'waiting' || reply.reason === 'not-in-range')
      ? { type: 'wolf-range-action-choice-unavailable', sessionId: reply.sessionId, reason: reply.reason }
      : null;
  }
  const ranges: readonly WolfAttackRange[] = ['long-range', 'medium-range', 'short-range'];
  // Batch D risk review 3, F2: a top-level field a newer server added is dropped,
  // not fatal; the view below is rebuilt from the known fields, each checked exactly.
  if (reply.type !== 'wolf-range-action-choice-view' || typeof reply.sessionId !== 'string' ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !ranges.includes(reply.range as WolfAttackRange) || reply.currentStep !== reply.range ||
      (reply.choiceStatus !== 'pending' && reply.choiceStatus !== 'targets-required' && reply.choiceStatus !== 'committed') ||
      typeof reply.deadlineAt !== 'string' || !Number.isFinite(Date.parse(reply.deadlineAt)) ||
      !Array.isArray(reply.eligibleActions) || !Array.isArray(reply.hitSlots) || !Array.isArray(reply.contacts)) return null;
  const eligibleActions = reply.eligibleActions.flatMap((raw): WolfRangeActionOption[] => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const action = raw as Record<string, unknown>;
    if (typeof action.actionId !== 'string' || typeof action.sourceId !== 'string' || action.range !== reply.range) return [];
    const base = { actionId: action.actionId, sourceId: action.sourceId, range: action.range as WolfAttackRange };
    // An older server sends only the three identity fields.
    if (Object.keys(action).length === 3) return [base];
    // #659 E4: dice or fixed damage, and the target limit; nothing else.
    const dice = action.dice;
    const validDice = typeof dice === 'object' && dice !== null && !Array.isArray(dice) &&
      Object.keys(dice).length === 3 && [(dice as Record<string, unknown>).count,
        (dice as Record<string, unknown>).successAt, (dice as Record<string, unknown>).damagePerHit]
        .every((value) => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= 100);
    const validFixed = Number.isSafeInteger(action.fixedDamage) && (action.fixedDamage as number) >= 1;
    if (Object.keys(action).length !== 5 || !Number.isSafeInteger(action.maxTargets) ||
        (action.maxTargets as number) < 1 || validDice === validFixed ||
        (validDice ? Object.hasOwn(action, 'fixedDamage') : Object.hasOwn(action, 'dice'))) return [];
    const profile = dice as Readonly<{ count: number; successAt: number; damagePerHit: number }>;
    return [{ ...base, maxTargets: action.maxTargets as number,
      ...(validDice ? { dice: { count: profile.count, successAt: profile.successAt, damagePerHit: profile.damagePerHit } }
        : { fixedDamage: action.fixedDamage as number }) }];
  });
  const reasons = ['no-action-at-range', 'uncharged', 'damaged', 'destroyed'];
  const rawUnavailable = reply.unavailableWeapons === undefined ? [] : reply.unavailableWeapons;
  const unavailableWeapons = Array.isArray(rawUnavailable) ? rawUnavailable.flatMap((raw): WolfRangeWeaponUnavailable[] => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const weapon = raw as Record<string, unknown>;
    return Object.keys(weapon).length === 2 && reasons.includes(String(weapon.reason)) &&
      (weapon.sourceId === 'aegis-missile-launchers' || weapon.sourceId === 'aegis-point-defence-lasers')
      ? [{ sourceId: weapon.sourceId, reason: weapon.reason as WolfRangeWeaponUnavailable['reason'] }] : [];
  }) : null;
  const hitSlots = reply.hitSlots.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const slot = raw as Record<string, unknown>;
    return typeof slot.actionId === 'string' && slot.actionId.length > 0 && Number.isSafeInteger(slot.count) &&
      (slot.count as number) >= 0 && Number.isSafeInteger(slot.damagePerHit) && (slot.damagePerHit as number) >= 1 &&
      Object.keys(slot).length === 3
      ? [{ actionId: slot.actionId, count: slot.count as number, damagePerHit: slot.damagePerHit as number }]
      : [];
  });
  const contacts = reply.contacts.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const contact = raw as Record<string, unknown>;
    const hasCoverage = Object.hasOwn(contact, 'requiredCoverageDamage');
    const validCoverage = !hasCoverage || contact.requiredCoverageDamage === null ||
      (Number.isSafeInteger(contact.requiredCoverageDamage) && (contact.requiredCoverageDamage as number) >= 0);
    return typeof contact.contactId === 'string' && /^contact-[1-9]\d*$/.test(contact.contactId) &&
      typeof contact.targetShipId === 'string' && typeof contact.available === 'boolean' && validCoverage &&
      Object.keys(contact).length === (hasCoverage ? 4 : 3)
      ? [{ contactId: contact.contactId, targetShipId: contact.targetShipId, available: contact.available,
        ...(hasCoverage ? { requiredCoverageDamage: contact.requiredCoverageDamage as number | null } : {}) }]
      : [];
  });
  const shortCoverageMissing = reply.range === 'short-range' && reply.choiceStatus === 'targets-required' &&
    reply.contacts.some((raw) => typeof raw !== 'object' || raw === null || Array.isArray(raw) ||
      !Object.hasOwn(raw, 'requiredCoverageDamage'));
  if (!unavailableWeapons || !Array.isArray(rawUnavailable) || unavailableWeapons.length !== rawUnavailable.length ||
      eligibleActions.length !== reply.eligibleActions.length || hitSlots.length !== reply.hitSlots.length ||
      contacts.length !== reply.contacts.length || new Set(eligibleActions.map(({ actionId }) => actionId)).size !== eligibleActions.length ||
      new Set(hitSlots.map(({ actionId }) => actionId)).size !== hitSlots.length ||
      new Set(contacts.map(({ contactId }) => contactId)).size !== contacts.length ||
      hitSlots.some(({ actionId }) => !eligibleActions.some((action) => action.actionId === actionId)) ||
      shortCoverageMissing ||
      (reply.choiceStatus === 'pending' && hitSlots.length > 0) ||
      (reply.choiceStatus === 'targets-required' && hitSlots.length === 0)) return null;
  return {
    type: 'wolf-range-action-choice-view', sessionId: reply.sessionId, turn: reply.turn as number,
    revision: reply.revision as number, currentStep: reply.range as WolfAttackRange,
    range: reply.range as WolfAttackRange, choiceStatus: reply.choiceStatus, deadlineAt: reply.deadlineAt,
    eligibleActions, ...(reply.unavailableWeapons === undefined ? {} : { unavailableWeapons }), hitSlots, contacts,
  };
}

function wolfRangeActionChoiceResultReply(value: unknown): WolfRangeActionChoiceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'attackId', 'turn', 'revision', 'range', 'currentStep', 'choiceStatus', 'hitSlots',
  ]);
  const ranges: readonly WolfAttackRange[] = ['long-range', 'medium-range', 'short-range'];
  const steps = ['targeting', 'long-range', 'medium-range', 'short-range', 'boarding', 'resolved'];
  const hitSlots = Array.isArray(reply.hitSlots) ? reply.hitSlots.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const slot = raw as Record<string, unknown>;
    return typeof slot.actionId === 'string' && slot.actionId.length > 0 && Number.isSafeInteger(slot.count) &&
      (slot.count as number) >= 0 && Number.isSafeInteger(slot.damagePerHit) && (slot.damagePerHit as number) >= 1 &&
      Object.keys(slot).length === 3
      ? [{ actionId: slot.actionId, count: slot.count as number, damagePerHit: slot.damagePerHit as number }]
      : [];
  }) : [];
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.status !== 'committed' ||
      reply.type !== 'wolf-range-action-choice' || typeof reply.sessionId !== 'string' ||
      typeof reply.requestId !== 'string' || !reply.requestId || typeof reply.attackId !== 'string' || !reply.attackId ||
      !Number.isSafeInteger(reply.turn) ||
      (reply.turn as number) < 1 || !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !ranges.includes(reply.range as WolfAttackRange) || !steps.includes(String(reply.currentStep)) ||
      (reply.choiceStatus !== 'targets-required' && reply.choiceStatus !== 'passed') || !Array.isArray(reply.hitSlots) ||
      hitSlots.length !== reply.hitSlots.length || new Set(hitSlots.map(({ actionId }) => actionId)).size !== hitSlots.length) return null;
  return {
    status: 'committed', type: 'wolf-range-action-choice', sessionId: reply.sessionId, requestId: reply.requestId,
    attackId: reply.attackId, turn: reply.turn as number, revision: reply.revision as number,
    range: reply.range as WolfAttackRange,
    currentStep: reply.currentStep as WolfRangeActionChoiceResult['currentStep'],
    choiceStatus: reply.choiceStatus, hitSlots,
  };
}

function wolfRangeSupportSourceId(value: unknown): value is WolfRangeSupportSourceId {
  return value === 'highwall' || value === 'gorgoneion-missile-array' || value === 'boa';
}

function wolfRangeSupportChoiceViewReply(value: unknown): WolfRangeSupportActionChoiceView | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'type', 'sessionId', 'attackId', 'turn', 'revision', 'range', 'sourceId', 'actorRoleId',
    'choiceStatus', 'eligible', 'actionAvailable', 'scrapAvailable', 'deadlineAt', 'contacts',
  ]);
  const ranges: readonly WolfAttackRange[] = ['long-range', 'medium-range', 'short-range'];
  const expectedActorRole = reply.sourceId === 'highwall' ? 'icebreaker-miner'
    : reply.sourceId === 'gorgoneion-missile-array' ? 'gorgoneion-captain'
      : reply.sourceId === 'boa' ? 'capybara-recycler' : null;
  const contacts = Array.isArray(reply.contacts) ? reply.contacts.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const contact = raw as Record<string, unknown>;
    return typeof contact.contactId === 'string' && /^contact-[1-9]\d*$/.test(contact.contactId) &&
      typeof contact.targetShipId === 'string' && typeof contact.available === 'boolean' && Object.keys(contact).length === 3
      ? [{ contactId: contact.contactId, targetShipId: contact.targetShipId, available: contact.available }]
      : [];
  }) : [];
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.type !== 'wolf-range-support-action-choice-view' ||
      typeof reply.sessionId !== 'string' || reply.sessionId.length === 0 ||
      typeof reply.attackId !== 'string' || reply.attackId.length === 0 ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !ranges.includes(reply.range as WolfAttackRange) || !wolfRangeSupportSourceId(reply.sourceId) ||
      reply.actorRoleId !== expectedActorRole ||
      (reply.choiceStatus !== 'pending' && reply.choiceStatus !== 'used' && reply.choiceStatus !== 'passed') ||
      typeof reply.eligible !== 'boolean' || typeof reply.actionAvailable !== 'boolean' ||
      typeof reply.deadlineAt !== 'string' || !Number.isFinite(Date.parse(reply.deadlineAt)) ||
      (reply.sourceId === 'boa'
        ? !Number.isSafeInteger(reply.scrapAvailable) || (reply.scrapAvailable as number) < 0
        : Object.hasOwn(reply, 'scrapAvailable')) ||
      !Array.isArray(reply.contacts) || contacts.length !== reply.contacts.length ||
      new Set(contacts.map(({ contactId }) => contactId)).size !== contacts.length ||
      (reply.choiceStatus === 'used' && reply.actionAvailable !== true)) return null;
  return {
    type: 'wolf-range-support-action-choice-view', sessionId: reply.sessionId,
    attackId: reply.attackId, turn: reply.turn as number, revision: reply.revision as number,
    range: reply.range as WolfAttackRange, sourceId: reply.sourceId as WolfRangeSupportSourceId,
    actorRoleId: reply.actorRoleId as string,
    choiceStatus: reply.choiceStatus as WolfRangeSupportActionChoiceView['choiceStatus'],
    eligible: reply.eligible as boolean, actionAvailable: reply.actionAvailable as boolean,
    ...(reply.sourceId === 'boa' ? { scrapAvailable: reply.scrapAvailable as number } : {}),
    deadlineAt: reply.deadlineAt as string, contacts,
  };
}

function wolfRangeSupportChoiceResultReply(value: unknown): WolfRangeSupportActionChoiceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'attackId', 'turn', 'revision', 'range',
    'sourceId', 'choiceStatus', 'actionCount',
  ]);
  const ranges: readonly WolfAttackRange[] = ['long-range', 'medium-range', 'short-range'];
  if (Object.keys(reply).some((key) => !allowed.has(key)) ||
      (reply.status !== 'committed' && reply.status !== 'replayed') ||
      reply.type !== 'wolf-range-support-action-choice' || typeof reply.sessionId !== 'string' ||
      typeof reply.requestId !== 'string' || reply.requestId.length === 0 ||
      typeof reply.attackId !== 'string' || reply.attackId.length === 0 ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !ranges.includes(reply.range as WolfAttackRange) || !wolfRangeSupportSourceId(reply.sourceId) ||
      (reply.choiceStatus !== 'used' && reply.choiceStatus !== 'passed') ||
      !Number.isSafeInteger(reply.actionCount) || reply.actionCount !== (reply.choiceStatus === 'used' ? 1 : 0)) return null;
  return {
    status: reply.status as 'committed' | 'replayed', type: 'wolf-range-support-action-choice', sessionId: reply.sessionId,
    requestId: reply.requestId, attackId: reply.attackId, turn: reply.turn as number,
    revision: reply.revision as number, range: reply.range as WolfAttackRange,
    sourceId: reply.sourceId as WolfRangeSupportSourceId,
    choiceStatus: reply.choiceStatus as 'used' | 'passed', actionCount: reply.actionCount as number,
  };
}

function wolfRangeTargetAssignmentResultReply(value: unknown): WolfRangeTargetAssignmentResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'attackId', 'turn', 'revision', 'fromStep', 'currentStep', 'committedContacts',
  ]);
  const ranges: readonly WolfAttackRange[] = ['long-range', 'medium-range', 'short-range'];
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.status !== 'committed' ||
      reply.type !== 'wolf-range-target-assignment' || typeof reply.sessionId !== 'string' ||
      typeof reply.requestId !== 'string' || !reply.requestId || typeof reply.attackId !== 'string' || !reply.attackId ||
      !Number.isSafeInteger(reply.turn) ||
      (reply.turn as number) < 1 || !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !ranges.includes(reply.fromStep as WolfAttackRange) ||
      !['medium-range', 'short-range', 'boarding'].includes(String(reply.currentStep)) ||
      !Number.isSafeInteger(reply.committedContacts) || (reply.committedContacts as number) < 0) return null;
  return {
    status: 'committed', type: 'wolf-range-target-assignment', sessionId: reply.sessionId, requestId: reply.requestId,
    attackId: reply.attackId, turn: reply.turn as number, revision: reply.revision as number,
    fromStep: reply.fromStep as WolfAttackRange,
    currentStep: reply.currentStep as WolfRangeTargetAssignmentResult['currentStep'],
    committedContacts: reply.committedContacts as number,
  };
}

const WOLF_FORCE_FIELD_TARGET_IDS: readonly WolfAttackTargetId[] = [
  'aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124', 'capybara',
];

function wolfForceFieldChoiceReadReply(value: unknown): WolfForceFieldChoiceReadResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (reply.type === 'wolf-force-field-choice-unavailable') {
    const allowed = new Set(['type', 'sessionId', 'reason']);
    const reasons = ['no-current-captain', 'ambiguous-current-captain', 'gorgoneion-not-admitted',
      'projector-not-ready', 'captain-berth-unavailable'];
    return Object.keys(reply).every((key) => allowed.has(key)) && typeof reply.sessionId === 'string' &&
      reasons.includes(String(reply.reason))
      ? { type: 'wolf-force-field-choice-unavailable', sessionId: reply.sessionId,
        reason: reply.reason as Extract<WolfForceFieldChoiceReadResult, { type: 'wolf-force-field-choice-unavailable' }>['reason'] }
      : null;
  }
  const allowed = new Set([
    'type', 'sessionId', 'turn', 'revision', 'attackId', 'hostShipId', 'dockingRevision',
    'fleetGroupId', 'choiceStatus', 'targetShipIds', 'targetShipId', 'deadlineAt',
  ]);
  const targets = Array.isArray(reply.targetShipIds) ? reply.targetShipIds : [];
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.type !== 'wolf-force-field-choice-view' ||
      typeof reply.sessionId !== 'string' || !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      typeof reply.attackId !== 'string' || !reply.attackId || typeof reply.hostShipId !== 'string' ||
      !Number.isSafeInteger(reply.dockingRevision) || (reply.dockingRevision as number) < 1 ||
      typeof reply.fleetGroupId !== 'string' || !/^fleet-[1-9]\d*$/.test(reply.fleetGroupId) ||
      (reply.choiceStatus !== 'pending' && reply.choiceStatus !== 'selected' && reply.choiceStatus !== 'passed') ||
      !Array.isArray(reply.targetShipIds) || targets.length < 1 ||
      targets.some((target) => !WOLF_FORCE_FIELD_TARGET_IDS.includes(target as WolfAttackTargetId)) ||
      new Set(targets).size !== targets.length || !targets.includes(reply.hostShipId) ||
      (reply.targetShipId !== undefined && reply.targetShipId !== null &&
       !WOLF_FORCE_FIELD_TARGET_IDS.includes(reply.targetShipId as WolfAttackTargetId)) ||
      (reply.choiceStatus === 'selected' && (typeof reply.targetShipId !== 'string' || !targets.includes(reply.targetShipId))) ||
      (reply.choiceStatus === 'passed' && reply.targetShipId !== null) ||
      (reply.choiceStatus === 'pending' && reply.targetShipId !== undefined) ||
      typeof reply.deadlineAt !== 'string' || !Number.isFinite(Date.parse(reply.deadlineAt))) return null;
  return {
    type: 'wolf-force-field-choice-view', sessionId: reply.sessionId, turn: reply.turn as number,
    revision: reply.revision as number, attackId: reply.attackId, hostShipId: reply.hostShipId,
    dockingRevision: reply.dockingRevision as number, fleetGroupId: reply.fleetGroupId,
    choiceStatus: reply.choiceStatus, targetShipIds: targets as WolfAttackTargetId[],
    ...(reply.targetShipId === undefined ? {} : { targetShipId: reply.targetShipId as WolfAttackTargetId | null }),
    deadlineAt: reply.deadlineAt,
  };
}

function wolfForceFieldChoiceResultReply(value: unknown): WolfForceFieldChoiceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'targetShipId', 'choiceStatus', 'currentStep',
  ]);
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.status !== 'committed' ||
      reply.type !== 'wolf-force-field-choice' || typeof reply.sessionId !== 'string' ||
      typeof reply.requestId !== 'string' || !reply.requestId || !Number.isSafeInteger(reply.turn) ||
      (reply.turn as number) < 1 || !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      (reply.targetShipId !== null && !WOLF_FORCE_FIELD_TARGET_IDS.includes(reply.targetShipId as WolfAttackTargetId)) ||
      (reply.choiceStatus !== 'selected' && reply.choiceStatus !== 'passed') ||
      (reply.choiceStatus === 'selected' && typeof reply.targetShipId !== 'string') ||
      (reply.choiceStatus === 'passed' && reply.targetShipId !== null) || reply.currentStep !== 'targeting') return null;
  return {
    status: 'committed', type: 'wolf-force-field-choice', sessionId: reply.sessionId,
    requestId: reply.requestId, turn: reply.turn as number, revision: reply.revision as number,
    targetShipId: reply.targetShipId as WolfAttackTargetId | null,
    choiceStatus: reply.choiceStatus, currentStep: 'targeting',
  };
}

function wolfBoardingDefenceChoiceReadReply(value: unknown): WolfBoardingDefenceChoiceReadResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (reply.type === 'wolf-boarding-defence-choice-unavailable') {
    return Object.keys(reply).every((key) => ['type', 'sessionId', 'reason'].includes(key)) &&
      typeof reply.sessionId === 'string' && (reply.reason === 'no-boarders' || reply.reason === 'not-your-choice')
      ? { type: 'wolf-boarding-defence-choice-unavailable', sessionId: reply.sessionId,
        reason: reply.reason as 'no-boarders' | 'not-your-choice' }
      : null;
  }
  const allowed = new Set([
    'type', 'sessionId', 'turn', 'revision', 'targetShipId', 'boardingParties',
    'availableSecurityTeams', 'choiceStatus', 'chosenSecurityTeams', 'deadlineAt', 'dockedCraftSecurityTeams',
    'craftSecurityTeamsUnavailable',
  ]);
  const craftShape = (entry: unknown) => typeof entry === 'object' && entry !== null && !Array.isArray(entry) &&
    Object.keys(entry).every((key) => key === 'shuttleId' || key === 'securityTeams') &&
    typeof (entry as Record<string, unknown>).shuttleId === 'string' &&
    Number.isSafeInteger((entry as Record<string, unknown>).securityTeams) &&
    ((entry as Record<string, unknown>).securityTeams as number) > 0;
  const docked = reply.dockedCraftSecurityTeams;
  if (docked !== undefined && (!Array.isArray(docked) || docked.length === 0 || !docked.every(craftShape))) return null;
  if (reply.craftSecurityTeamsUnavailable !== undefined && reply.craftSecurityTeamsUnavailable !== true) return null;
  const targetIds: readonly WolfAttackTargetId[] = [
    'aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124', 'capybara',
  ];
  if (Object.keys(reply).some((key) => !allowed.has(key)) ||
      reply.type !== 'wolf-boarding-defence-choice-view' || typeof reply.sessionId !== 'string' ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !targetIds.includes(reply.targetShipId as WolfAttackTargetId) ||
      !Number.isSafeInteger(reply.boardingParties) || (reply.boardingParties as number) < 1 ||
      !Number.isSafeInteger(reply.availableSecurityTeams) || (reply.availableSecurityTeams as number) < 0 ||
      (reply.choiceStatus !== 'pending' && reply.choiceStatus !== 'committed') ||
      typeof reply.deadlineAt !== 'string' || !Number.isFinite(Date.parse(reply.deadlineAt)) ||
      (reply.choiceStatus === 'pending' && reply.chosenSecurityTeams !== undefined) ||
      (reply.choiceStatus === 'committed' && (!Number.isSafeInteger(reply.chosenSecurityTeams) ||
        (reply.chosenSecurityTeams as number) < 0))) return null;
  return {
    type: 'wolf-boarding-defence-choice-view', sessionId: reply.sessionId,
    turn: reply.turn as number, revision: reply.revision as number,
    targetShipId: reply.targetShipId as WolfAttackTargetId,
    boardingParties: reply.boardingParties as number,
    availableSecurityTeams: reply.availableSecurityTeams as number,
    choiceStatus: reply.choiceStatus,
    ...(reply.chosenSecurityTeams === undefined ? {} : { chosenSecurityTeams: reply.chosenSecurityTeams as number }),
    ...(Array.isArray(docked) ? { dockedCraftSecurityTeams: docked.map((entry) => ({
      shuttleId: (entry as Record<string, unknown>).shuttleId as string,
      securityTeams: (entry as Record<string, unknown>).securityTeams as number })) } : {}),
    ...(reply.craftSecurityTeamsUnavailable === true ? { craftSecurityTeamsUnavailable: true as const } : {}),
    deadlineAt: reply.deadlineAt,
  };
}

function wolfBoardingDefenceChoiceResultReply(value: unknown): WolfBoardingDefenceChoiceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set([
    'status', 'type', 'sessionId', 'requestId', 'attackId', 'turn', 'revision', 'targetShipId', 'securityTeams', 'currentStep',
    'craftSecurityTeams',
  ]);
  const targetIds: readonly WolfAttackTargetId[] = [
    'aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124', 'capybara',
  ];
  const craft = reply.craftSecurityTeams;
  if (craft !== undefined && (typeof craft !== 'object' || craft === null || Array.isArray(craft) ||
      !Object.values(craft).every((teams) => Number.isSafeInteger(teams) && (teams as number) > 0))) return null;
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.status !== 'committed' ||
      reply.type !== 'wolf-boarding-defence-choice' || typeof reply.sessionId !== 'string' ||
      typeof reply.requestId !== 'string' || !reply.requestId || typeof reply.attackId !== 'string' || !reply.attackId ||
      !Number.isSafeInteger(reply.turn) ||
      (reply.turn as number) < 1 || !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      !targetIds.includes(reply.targetShipId as WolfAttackTargetId) ||
      !Number.isSafeInteger(reply.securityTeams) || (reply.securityTeams as number) < 0 ||
      reply.currentStep !== 'boarding') return null;
  return {
    status: 'committed', type: 'wolf-boarding-defence-choice', sessionId: reply.sessionId,
    requestId: reply.requestId, attackId: reply.attackId,
    turn: reply.turn as number, revision: reply.revision as number,
    targetShipId: reply.targetShipId as WolfAttackTargetId,
    securityTeams: reply.securityTeams as number,
    ...(craft === undefined ? {} : { craftSecurityTeams: { ...craft as Record<string, number> } }),
    currentStep: 'boarding',
  };
}

function currentBoardingCrewAuthorityIsCurrent(
  sessionId: string,
  checkpoint: SessionAuthorityCheckpoint | undefined,
): boolean {
  const store = useSessionStore.getState();
  return store.session?.id === sessionId && store.me?.sessionId === sessionId &&
    store.me?.role === 'player' && store.me.replacementStatus == null && authorityCheckpointIsCurrent(checkpoint);
}

/** Read the current crew member's server-validated ship boarding choice. */
export async function getWolfBoardingDefenceChoice(): Promise<WolfBoardingDefenceChoiceReadResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || store.me.replacementStatus != null) {
    throw new ClientGuardError('Only a current ship crew member may read boarding defence.');
  }
  requireFreshSessionAuthority('Reconnect before reading boarding defence.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getWolfBoardingDefenceChoice');
  try {
    const reply = wolfBoardingDefenceChoiceReadReply((await call({ sessionId })).data);
    if (!reply || reply.sessionId !== sessionId) {
      throw new ClientGuardError('The server returned an invalid boarding defence view.');
    }
    if (!currentBoardingCrewAuthorityIsCurrent(sessionId, checkpoint)) {
      throw new ClientGuardError('The current ship crew authority changed before this boarding view arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit the ship crew's explicit 0..available Security Teams defence choice. */
export async function commitWolfBoardingDefenceChoice(
  turn: number, revision: number, targetShipId: WolfAttackTargetId, securityTeams: number,
  /** #596: teams from each craft docked at the ship, by craft id. */
  craftSecurityTeams: Readonly<Record<string, number>> = {},
): Promise<WolfBoardingDefenceChoiceResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || store.me.replacementStatus != null) {
    throw new ClientGuardError('Only a current ship crew member may choose boarding defence.');
  }
  if (!Number.isSafeInteger(securityTeams) || securityTeams < 0) {
    throw new ClientGuardError('Choose a whole number of Security Teams from zero through the current ship inventory.');
  }
  if (Object.values(craftSecurityTeams).some((teams) => !Number.isSafeInteger(teams) || teams < 0)) {
    throw new ClientGuardError('Choose a whole number of Security Teams from zero through what each docked craft carries.');
  }
  const craftChosen = Object.fromEntries(Object.entries(craftSecurityTeams).filter(([, teams]) => teams > 0));
  requireFreshSessionAuthority('Reconnect before choosing boarding defence.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = { sessionId, requestId, expectedTurn: turn, expectedRevision: revision, targetShipId, securityTeams,
    ...(Object.keys(craftChosen).length > 0 ? { craftSecurityTeams: craftChosen } : {}) };
  const call = commandCallable<typeof payload, unknown>('commitWolfBoardingDefenceChoice');
  try {
    const reply = wolfBoardingDefenceChoiceResultReply((await call(payload)).data);
    const replyCraft = reply?.craftSecurityTeams ?? {};
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.targetShipId !== targetShipId || reply.securityTeams !== securityTeams ||
        Object.keys(replyCraft).length !== Object.keys(craftChosen).length ||
        Object.entries(craftChosen).some(([shuttleId, teams]) => replyCraft[shuttleId] !== teams)) {
      throw new ClientGuardError('The server returned an invalid boarding defence receipt.');
    }
    if (!currentBoardingCrewAuthorityIsCurrent(sessionId, checkpoint)) {
      throw new ClientGuardError('The current ship crew authority changed before boarding defence committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

function wolfBoardingSpecialChoiceReadReply(value: unknown): WolfBoardingSpecialChoiceReadResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  if (reply.type === 'wolf-boarding-special-choice-unavailable') {
    const allowed = new Set(['type', 'sessionId', 'reason', 'committedRelocation']);
    const reasons = ['not-your-choice', 'automatic-progress-pending', 'no-special-choice'];
    if (!Object.keys(reply).every((key) => allowed.has(key)) || typeof reply.sessionId !== 'string' ||
        !reasons.includes(String(reply.reason))) return null;
    const unavailable = { type: 'wolf-boarding-special-choice-unavailable' as const, sessionId: reply.sessionId,
      reason: reply.reason as Extract<WolfBoardingSpecialChoiceReadResult, { type: 'wolf-boarding-special-choice-unavailable' }>['reason'] };
    if (reply.committedRelocation === undefined) return unavailable;
    const committed = reply.committedRelocation as Record<string, unknown> | null;
    const isTarget = (target: unknown): target is WolfAttackTargetId =>
      WOLF_FORCE_FIELD_TARGET_IDS.includes(target as WolfAttackTargetId);
    if (typeof committed !== 'object' || committed === null || Array.isArray(committed) ||
        Object.keys(committed).some((key) => !['turn', 'craftId', 'selectedHostId', 'hostShipId'].includes(key)) ||
        !Number.isSafeInteger(committed.turn) || (committed.turn as number) < 1 ||
        (committed.craftId !== 'pallas' && committed.craftId !== 'chepu') || !isTarget(committed.hostShipId) ||
        (committed.selectedHostId !== null && !isTarget(committed.selectedHostId))) return null;
    return { ...unavailable, committedRelocation: { turn: committed.turn as number, craftId: committed.craftId,
      selectedHostId: committed.selectedHostId as WolfAttackTargetId | null, hostShipId: committed.hostShipId } };
  }
  const rootAllowed = new Set(['type', 'sessionId', 'turn', 'revision', 'choice']);
  if (Object.keys(reply).some((key) => !rootAllowed.has(key)) ||
      reply.type !== 'wolf-boarding-special-choice-view' || typeof reply.sessionId !== 'string' ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      typeof reply.choice !== 'object' || reply.choice === null || Array.isArray(reply.choice)) return null;
  const choice = reply.choice as Record<string, unknown>;
  const validTarget = (target: unknown): target is WolfAttackTargetId => WOLF_FORCE_FIELD_TARGET_IDS.includes(target as WolfAttackTargetId);
  if (choice.kind === 'commander') {
    if (Object.keys(choice).some((key) => !['kind', 'targets'].includes(key)) || !Array.isArray(choice.targets) ||
        choice.targets.length === 0) return null;
    const targets = choice.targets as unknown[];
    if (targets.some((entry) => typeof entry !== 'object' || entry === null || Array.isArray(entry) ||
        Object.keys(entry as Record<string, unknown>).some((key) => !['targetShipId', 'boardingParties'].includes(key)) ||
        !validTarget((entry as Record<string, unknown>).targetShipId) ||
        !Number.isSafeInteger((entry as Record<string, unknown>).boardingParties) ||
        ((entry as Record<string, unknown>).boardingParties as number) < 1) ||
        new Set(targets.map((entry) => (entry as Record<string, unknown>).targetShipId)).size !== targets.length) return null;
    return { type: 'wolf-boarding-special-choice-view', sessionId: reply.sessionId,
      turn: reply.turn as number, revision: reply.revision as number, choice: { kind: 'commander',
        targets: targets as readonly Readonly<{ targetShipId: WolfAttackTargetId; boardingParties: number }>[] } };
  }
  if (choice.kind === 'relocation') {
    const allowed = new Set(['kind', 'craftId', 'currentHostId', 'fuelled', 'controlRevision', 'legalHostIds']);
    const legal = Array.isArray(choice.legalHostIds) ? choice.legalHostIds : [];
    if (Object.keys(choice).some((key) => !allowed.has(key)) ||
        (choice.craftId !== 'pallas' && choice.craftId !== 'chepu') || !validTarget(choice.currentHostId) ||
        typeof choice.fuelled !== 'boolean' || !Number.isSafeInteger(choice.controlRevision) ||
        (choice.controlRevision as number) < 0 || !Array.isArray(choice.legalHostIds) || legal.length === 0 ||
        legal.some((target) => !validTarget(target)) || new Set(legal).size !== legal.length ||
        !legal.includes(choice.currentHostId)) return null;
    return { type: 'wolf-boarding-special-choice-view', sessionId: reply.sessionId,
      turn: reply.turn as number, revision: reply.revision as number, choice: {
        kind: 'relocation', craftId: choice.craftId, currentHostId: choice.currentHostId,
        fuelled: choice.fuelled, controlRevision: choice.controlRevision as number,
        legalHostIds: legal as readonly WolfAttackTargetId[],
      } };
  }
  if (choice.kind === 'militia') {
    const allowed = new Set(['kind', 'targetShipId', 'boardingParties', 'availableSecurityTeams',
      'selectedSecurityTeams', 'maxFrontLineDice', 'doubleDiceAvailable']);
    if (Object.keys(choice).some((key) => !allowed.has(key)) || !validTarget(choice.targetShipId) ||
        !Number.isSafeInteger(choice.boardingParties) || (choice.boardingParties as number) < 1 ||
        !Number.isSafeInteger(choice.availableSecurityTeams) || (choice.availableSecurityTeams as number) < 0 ||
        !Number.isSafeInteger(choice.selectedSecurityTeams) || (choice.selectedSecurityTeams as number) < 0 ||
        (choice.selectedSecurityTeams as number) > (choice.availableSecurityTeams as number) ||
        !Number.isSafeInteger(choice.maxFrontLineDice) || (choice.maxFrontLineDice as number) < 0 ||
        (choice.maxFrontLineDice as number) > Math.min(3, choice.availableSecurityTeams as number) ||
        typeof choice.doubleDiceAvailable !== 'boolean') return null;
    return { type: 'wolf-boarding-special-choice-view', sessionId: reply.sessionId,
      turn: reply.turn as number, revision: reply.revision as number, choice: {
        kind: 'militia', targetShipId: choice.targetShipId, boardingParties: choice.boardingParties as number,
        availableSecurityTeams: choice.availableSecurityTeams as number,
        selectedSecurityTeams: choice.selectedSecurityTeams as number,
        maxFrontLineDice: choice.maxFrontLineDice as number, doubleDiceAvailable: choice.doubleDiceAvailable,
      } };
  }
  if (choice.kind === 'reroll') {
    const allowed = new Set(['kind', 'source', 'targetShipId', 'dice', 'maxRerolls', 'alreadyRerolled']);
    const dice = Array.isArray(choice.dice) ? choice.dice : [];
    const rawSpent = Array.isArray(choice.alreadyRerolled) ? choice.alreadyRerolled : [];
    if (Object.keys(choice).some((key) => !allowed.has(key)) ||
        (choice.source !== 'aegis' && choice.source !== 'pallas') || !validTarget(choice.targetShipId) ||
        !Array.isArray(choice.dice) || !Number.isSafeInteger(choice.maxRerolls) || choice.maxRerolls !== 3 ||
        !Array.isArray(choice.alreadyRerolled)) return null;
    const parsedDice: { targetShipId: WolfAttackTargetId; dieIndex: number; value: number }[] = [];
    for (const entry of dice) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
      const die = entry as Record<string, unknown>;
      if (Object.keys(die).some((key) => !['dieIndex', 'value'].includes(key)) ||
          !Number.isSafeInteger(die.dieIndex) || (die.dieIndex as number) < 0 ||
          !Number.isSafeInteger(die.value) || (die.value as number) < 1 || (die.value as number) > 6) return null;
      parsedDice.push({ targetShipId: choice.targetShipId, dieIndex: die.dieIndex as number, value: die.value as number });
    }
    if (new Set(parsedDice.map(({ dieIndex }) => dieIndex)).size !== parsedDice.length ||
        parsedDice.some(({ dieIndex }) => dieIndex >= 12) ||
        rawSpent.some((index) => !Number.isSafeInteger(index) || (index as number) < 0 ||
          !parsedDice.some((die) => die.dieIndex === index)) || new Set(rawSpent).size !== rawSpent.length) return null;
    const alreadyRerolled = rawSpent.map((dieIndex) => ({ targetShipId: choice.targetShipId as WolfAttackTargetId,
      dieIndex: dieIndex as number }));
    return { type: 'wolf-boarding-special-choice-view', sessionId: reply.sessionId,
      turn: reply.turn as number, revision: reply.revision as number, choice: { kind: 'reroll',
        source: choice.source, targetShipId: choice.targetShipId,
        dice: parsedDice, maxRerolls: 3, alreadyRerolled } };
  }
  if (choice.kind === 'commander-ruling') {
    if (Object.keys(choice).some((key) => !['kind', 'targetShipId', 'condition'].includes(key)) ||
        !validTarget(choice.targetShipId) || choice.condition !== 'All Commander-led Wolf Boarding Parties were destroyed.') return null;
    return { type: 'wolf-boarding-special-choice-view', sessionId: reply.sessionId,
      turn: reply.turn as number, revision: reply.revision as number, choice: {
        kind: 'commander-ruling', targetShipId: choice.targetShipId,
        condition: 'All Commander-led Wolf Boarding Parties were destroyed.',
      } };
  }
  return null;
}

function wolfBoardingSpecialChoiceResultReply(value: unknown): WolfBoardingSpecialChoiceResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const reply = value as Record<string, unknown>;
  const allowed = new Set(['status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'currentStep',
    'choiceKind', 'rerolledValues']);
  const kinds = ['commander', 'relocation', 'militia', 'reroll', 'commander-ruling'];
  if (Object.keys(reply).some((key) => !allowed.has(key)) || reply.status !== 'committed' ||
      reply.type !== 'wolf-boarding-special-choice' || typeof reply.sessionId !== 'string' ||
      typeof reply.requestId !== 'string' || !reply.requestId || reply.requestId.length > 128 || reply.requestId.includes('/') ||
      !Number.isSafeInteger(reply.turn) || (reply.turn as number) < 1 ||
      !Number.isSafeInteger(reply.revision) || (reply.revision as number) < 1 ||
      reply.currentStep !== 'boarding' || !kinds.includes(String(reply.choiceKind)) ||
      (reply.rerolledValues !== undefined && (!Array.isArray(reply.rerolledValues) ||
        reply.rerolledValues.some((value) => !Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 6)))) return null;
  return { status: 'committed', type: 'wolf-boarding-special-choice', sessionId: reply.sessionId,
    requestId: reply.requestId, turn: reply.turn as number, revision: reply.revision as number,
    currentStep: 'boarding', choiceKind: reply.choiceKind as WolfBoardingSpecialChoiceResult['choiceKind'],
    ...(Array.isArray(reply.rerolledValues) ? { rerolledValues: reply.rerolledValues as number[] } : {}) };
}

function currentBoardingFacilitatorAuthorityIsCurrent(
  sessionId: string, instanceId: string, uid: string, checkpoint: SessionAuthorityCheckpoint | undefined,
): boolean {
  const current = useSessionStore.getState();
  return current.session?.id === sessionId && current.me?.sessionId === sessionId && current.me.role === 'gm' &&
    current.me.uid === uid && current.gmInstance?.id === instanceId && current.gmInstance.sessionId === sessionId &&
    current.gmInstance.uid === uid && authorityCheckpointIsCurrent(checkpoint);
}

/** Read the next boarding decision exposed to this connected player or facilitator. */
export async function getWolfBoardingSpecialChoice(): Promise<WolfBoardingSpecialChoiceReadResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me) throw new ClientGuardError('Join the current session before reading boarding choices.');
  const sessionId = store.session.id;
  const uid = sessionAuthorityUid(store);
  const playerActor = store.me.role === 'player' && store.me.replacementStatus == null;
  const gmActor = store.me.role === 'gm' && Boolean(store.gmInstance && store.gmInstance.sessionId === sessionId &&
    store.gmInstance.uid === store.me.uid);
  if (!playerActor && !gmActor) throw new ClientGuardError('A current player or facilitator session is required.');
  requireFreshSessionAuthority('Reconnect before reading boarding choices.');
  const instanceId = gmActor ? store.gmInstance?.id : undefined;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, uid);
  await ensureSignedIn();
  const payload = { sessionId, ...(instanceId ? { instanceId } : {}) };
  const call = commandCallable<typeof payload, unknown>('getWolfBoardingSpecialChoice');
  try {
    const reply = wolfBoardingSpecialChoiceReadReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId) throw new ClientGuardError('The server returned an invalid boarding choice view.');
    const current = gmActor && instanceId && uid
      ? currentBoardingFacilitatorAuthorityIsCurrent(sessionId, instanceId, uid, checkpoint)
      : currentBoardingCrewAuthorityIsCurrent(sessionId, checkpoint);
    if (!current) throw new ClientGuardError('The current boarding authority changed before this choice view arrived.');
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

const UNCERTAIN_BOARDING_CHOICE_MESSAGE = 'The connection was lost before the server confirmed this boarding choice. ' +
  'If it is still offered, choose the same option again; the server applies it only once.';

/**
 * The request identity of a boarding choice whose reply was lost. Retrying the
 * identical choice for the same actor, attack revision and role reuses it, so
 * the server replays its receipt instead of rejecting the retry as stale.
 */
const boardingSpecialChoiceAttempts = new CommandAttempts<string>();

function boardingSpecialChoiceAttemptKey(
  store: ReturnType<typeof useSessionStore.getState>, sessionId: string, instanceId: string | undefined,
  turn: number, revision: number, choice: WolfBoardingSpecialChoiceCommand,
): string {
  const me = store.me;
  return JSON.stringify([sessionId, me?.uid ?? null, me?.role ?? null, me?.assignedRoleId ?? null,
    me?.activeConsoleRoleId ?? null, me?.replacementRoleId ?? null, me?.fleetGroupId ?? null, instanceId ?? null,
    turn, revision, choice]);
}

/** Commit one current boarding decision; GM instance authority is required for a ruling. */
export async function commitWolfBoardingSpecialChoice(
  turn: number, revision: number, choice: WolfBoardingSpecialChoiceCommand,
): Promise<WolfBoardingSpecialChoiceResult> {
  const initial = useSessionStore.getState();
  if (!initial.session || !initial.me || !Number.isSafeInteger(turn) || turn < 1 ||
      !Number.isSafeInteger(revision) || revision < 1) throw new ClientGuardError('A current boarding choice revision is required.');
  const ruling = choice.kind === 'commander-ruling';
  const sessionId = initial.session.id;
  const uid = sessionAuthorityUid(initial);
  const instance = ruling ? initial.gmInstance : null;
  if (ruling
      ? initial.me.role !== 'gm' || !instance || instance.sessionId !== sessionId || instance.uid !== initial.me.uid
      : initial.me.role !== 'player' || initial.me.replacementStatus != null) {
    throw new ClientGuardError(ruling ? 'An active facilitator instance is required to record the ruling.'
      : 'A current player with boarding authority is required.');
  }
  requireFreshSessionAuthority('Reconnect before committing the boarding choice.');
  const checkpoint = sessionAuthorityCheckpoint(sessionId, uid);
  await ensureSignedIn();
  const attemptKey = boardingSpecialChoiceAttemptKey(useSessionStore.getState(), sessionId, instance?.id,
    turn, revision, choice);
  const { payload: requestId } = boardingSpecialChoiceAttempts.begin(attemptKey, { attack: revision },
    () => ({ payload: commandId(), expected: { attack: revision } }));
  const payload = { sessionId, requestId, expectedTurn: turn, expectedRevision: revision,
    ...(instance ? { instanceId: instance.id } : {}), choice };
  const call = commandCallable<typeof payload, unknown>('commitWolfBoardingSpecialChoice');
  let response: unknown;
  try {
    response = (await call(payload)).data;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    boardingSpecialChoiceAttempts.settle(attemptKey, requestId, cause);
    if (causeOutcomeUnknown(cause)) {
      throw new CommandFailure({ kind: 'unavailable-service', code: commandErrorCode(cause),
        message: UNCERTAIN_BOARDING_CHOICE_MESSAGE }, { cause });
    }
    throw cause;
  }
  boardingSpecialChoiceAttempts.settle(attemptKey, requestId);
  try {
    const reply = wolfBoardingSpecialChoiceResultReply(response);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.choiceKind !== choice.kind) {
      throw new ClientGuardError('The server returned an invalid boarding choice receipt.');
    }
    const current = instance && uid
      ? currentBoardingFacilitatorAuthorityIsCurrent(sessionId, instance.id, uid, checkpoint)
      : currentBoardingCrewAuthorityIsCurrent(sessionId, checkpoint);
    if (!current) throw new ClientGuardError('The current boarding authority changed before the choice committed.');
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read the current Captain's private pre-target Force Field choice. */
export async function getWolfForceFieldChoice(): Promise<WolfForceFieldChoiceReadResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      store.me.replacementRoleId !== 'gorgoneion-captain' || store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the current Gorgoneion Captain may read the Force Field choice.');
  }
  requireFreshSessionAuthority('Reconnect before reading the Force Field choice.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getWolfForceFieldChoice');
  try {
    const reply = wolfForceFieldChoiceReadReply((await call({ sessionId })).data);
    if (!reply || reply.sessionId !== sessionId) throw new ClientGuardError('The server returned an invalid Force Field choice view.');
    if (!gorgoneionCaptainAuthorityCheckpointIsCurrent(sessionId, checkpoint)) {
      throw new ClientGuardError('The Gorgoneion Captain authority changed before this Force Field view arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit the Captain's explicit target or pass, then let server progression expose targeting. */
export async function commitWolfForceFieldChoice(
  turn: number, revision: number, targetShipId: WolfAttackTargetId | null,
): Promise<WolfForceFieldChoiceResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      store.me.replacementRoleId !== 'gorgoneion-captain' || store.me.replacementStatus != null) {
    throw new ClientGuardError('Only the current Gorgoneion Captain may choose the Force Field target.');
  }
  requireFreshSessionAuthority('Reconnect before choosing the Force Field target.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = { sessionId, requestId, expectedTurn: turn, expectedRevision: revision, targetShipId };
  const call = commandCallable<typeof payload, unknown>('commitWolfForceFieldChoice');
  try {
    const reply = wolfForceFieldChoiceResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.targetShipId !== targetShipId ||
        reply.choiceStatus !== (targetShipId === null ? 'passed' : 'selected')) {
      throw new ClientGuardError('The server returned an invalid Force Field choice receipt.');
    }
    if (!gorgoneionCaptainAuthorityCheckpointIsCurrent(sessionId, checkpoint)) {
      throw new ClientGuardError('The Gorgoneion Captain authority changed before the Force Field choice committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read and commit the active AEGIS Executive Officer's current range choice. */
export async function getWolfRangeActionChoice(): Promise<WolfRangeActionChoiceReadResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may read Wolf range choices.');
  }
  requireFreshSessionAuthority('Reconnect before reading Wolf range choices.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getWolfRangeActionChoice');
  try {
    const reply = wolfRangeActionChoiceReadReply((await call({ sessionId })).data);
    if (!reply || reply.sessionId !== sessionId) throw new ClientGuardError('The server returned an invalid Wolf range choice view.');
    if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
      throw new ClientGuardError('The Executive Officer session or authority changed before this range view arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

function wolfRangeSupportActorAuthorityCheckpointIsCurrent(
  sessionId: string,
  sourceId: WolfRangeSupportSourceId,
  checkpoint: SessionAuthorityCheckpoint | undefined,
): boolean {
  if (sourceId === 'gorgoneion-missile-array') {
    return gorgoneionCaptainAuthorityCheckpointIsCurrent(sessionId, checkpoint);
  }
  const store = useSessionStore.getState();
  return store.session?.id === sessionId && store.me?.sessionId === sessionId &&
    store.me.role === 'player' && store.me.replacementStatus == null && authorityCheckpointIsCurrent(checkpoint);
}

/** Read one current actor's Highwall, Gorgoneion, or Boa action without private roster details. */
export async function getWolfRangeSupportActionChoice(
  range: WolfAttackRange,
  sourceId: WolfRangeSupportSourceId,
): Promise<WolfRangeSupportActionChoiceView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      (sourceId === 'gorgoneion-missile-array' && store.me.replacementRoleId !== 'gorgoneion-captain')) {
    throw new ClientGuardError('The assigned current support actor may read this Wolf range choice.');
  }
  requireFreshSessionAuthority('Reconnect before reading Wolf range support choices.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, sourceId, range };
  const call = commandCallable<typeof payload, unknown>('getWolfRangeSupportActionChoice');
  try {
    const reply = wolfRangeSupportChoiceViewReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.range !== range || reply.sourceId !== sourceId) {
      throw new ClientGuardError('The server returned an invalid Wolf range support view.');
    }
    if (!wolfRangeSupportActorAuthorityCheckpointIsCurrent(sessionId, sourceId, checkpoint)) {
      throw new ClientGuardError('The support actor session or authority changed before this range view arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit a source's explicit use/pass choice; Boa use includes one opaque target contact. */
export async function commitWolfRangeSupportActionChoice(
  turn: number,
  revision: number,
  range: WolfAttackRange,
  sourceId: WolfRangeSupportSourceId,
  use: boolean,
  targetContactId?: string,
): Promise<WolfRangeSupportActionChoiceResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      (sourceId === 'gorgoneion-missile-array' && store.me.replacementRoleId !== 'gorgoneion-captain')) {
    throw new ClientGuardError('The assigned current support actor may commit this Wolf range choice.');
  }
  requireFreshSessionAuthority('Reconnect before choosing a Wolf range support action.');
  if ((sourceId === 'boa' && use && (typeof targetContactId !== 'string' || !/^contact-[1-9]\d*$/.test(targetContactId))) ||
      ((sourceId !== 'boa' || !use) && targetContactId !== undefined)) {
    throw new ClientGuardError('Choose one available Boa contact only when using Scrap.');
  }
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = {
    sessionId, requestId, expectedTurn: turn, expectedRevision: revision, range, sourceId, use,
    ...(targetContactId === undefined ? {} : { targetContactId }),
  };
  const call = commandCallable<typeof payload, unknown>('commitWolfRangeSupportActionChoice');
  try {
    const reply = wolfRangeSupportChoiceResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId ||
        reply.turn !== turn || reply.revision !== revision + 1 || reply.range !== range || reply.sourceId !== sourceId ||
        reply.choiceStatus !== (use ? 'used' : 'passed') || reply.actionCount !== (use ? 1 : 0)) {
      throw new ClientGuardError('The server returned an invalid Wolf range support receipt.');
    }
    if (!wolfRangeSupportActorAuthorityCheckpointIsCurrent(sessionId, sourceId, checkpoint)) {
      throw new ClientGuardError('The support actor session or authority changed before this range choice committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Read one current AEGIS Wing Commander's range choice without exposing hidden fighter state. */
export async function getWolfFighterRangeActionChoice(
  range: 'medium-range' | 'short-range',
  wingId: WolfFighterRangeSourceId,
): Promise<WolfFighterRangeActionView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      store.me.activeConsoleRoleId !== 'wing-commander') {
    throw new ClientGuardError('Only the active AEGIS Wing Commander may read fighter range choices.');
  }
  requireFreshSessionAuthority('Reconnect before reading fighter range choices.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, range, sourceId: wingId };
  const call = commandCallable<typeof payload, unknown>('getWolfFighterRangeActionChoice');
  try {
    const reply = wolfFighterRangeActionViewReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.range !== range || reply.wingId !== wingId) {
      throw new ClientGuardError('The server returned an invalid fighter range choice view.');
    }
    if (!aegisWingCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint)) {
      throw new ClientGuardError('The AEGIS Wing Commander session or authority changed before this range view arrived.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Commit an explicit subset or action list; the server owns all fighter rolls and losses. */
export async function commitWolfFighterRangeActionChoice(
  turn: number,
  revision: number,
  range: 'medium-range' | 'short-range',
  wingId: WolfFighterRangeSourceId,
  choices: readonly number[] | readonly WolfFighterMediumChoice[],
): Promise<WolfFighterRangeActionResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' ||
      store.me.activeConsoleRoleId !== 'wing-commander') {
    throw new ClientGuardError('Only the active AEGIS Wing Commander may commit fighter range choices.');
  }
  requireFreshSessionAuthority('Reconnect before committing fighter range choices.');
  let payloadChoice: Readonly<{ fighterIndexes: readonly number[] }> |
    Readonly<{ actions: readonly Readonly<Record<string, unknown>>[] }>;
  let expectedIndexes: readonly number[];
  if (range === 'short-range') {
    const indexes = [...choices as readonly number[]];
    if (indexes.some((index) => !Number.isSafeInteger(index) || index < 0) ||
        new Set(indexes).size !== indexes.length) throw new ClientGuardError('Choose each available Short Range fighter at most once.');
    expectedIndexes = [...indexes].sort((left, right) => left - right);
    payloadChoice = { fighterIndexes: expectedIndexes };
  } else {
    const actions = [...choices as readonly WolfFighterMediumChoice[]];
    if (actions.some((action) => !action || !Number.isSafeInteger(action.fighterIndex) || action.fighterIndex < 0 ||
        typeof action.targetInstanceId !== 'string' || !/^contact-[1-9]\d*$/.test(action.targetInstanceId) ||
        (action.kind !== 'attack' && action.kind !== 'target-shift') ||
        (action.kind === 'target-shift' && action.shift !== -1 && action.shift !== 1)) ||
        new Set(actions.map(({ fighterIndex }) => fighterIndex)).size !== actions.length) {
      throw new ClientGuardError('A fighter can make only one valid Medium Range choice.');
    }
    actions.sort((left, right) => left.fighterIndex - right.fighterIndex);
    expectedIndexes = actions.map(({ fighterIndex }) => fighterIndex);
    payloadChoice = { actions: actions.map((action) => ({
      fighterIndex: action.fighterIndex, kind: action.kind,
      targetContactId: action.targetInstanceId,
      ...(action.kind === 'target-shift' ? { shift: action.shift } : {}),
    })) };
  }
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = { sessionId, requestId, expectedTurn: turn, expectedRevision: revision, range, sourceId: wingId,
    ...payloadChoice };
  const call = commandCallable<typeof payload, unknown>('commitWolfFighterRangeActionChoice');
  try {
    const reply = wolfFighterRangeActionResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.range !== range || reply.wingId !== wingId ||
        reply.actionCount !== expectedIndexes.length ||
        JSON.stringify(reply.selectedFighterIndexes) !== JSON.stringify(expectedIndexes)) {
      throw new ClientGuardError('The server returned an invalid fighter range choice receipt.');
    }
    if (!aegisWingCommanderAuthorityCheckpointIsCurrent(sessionId, checkpoint)) {
      throw new ClientGuardError('The AEGIS Wing Commander session or authority changed before the range choice committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Lock a use/pass selection; an empty action list is the explicit pass choice. */
export async function commitWolfRangeActionChoice(
  turn: number, revision: number, range: WolfAttackRange, actionIds: readonly string[],
): Promise<WolfRangeActionChoiceResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may choose a Wolf range action.');
  }
  requireFreshSessionAuthority('Reconnect before choosing Wolf range actions.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = { sessionId, requestId, expectedTurn: turn, expectedRevision: revision, range, actionIds: [...actionIds] };
  const call = commandCallable<typeof payload, unknown>('commitWolfRangeActionChoice');
  try {
    const reply = wolfRangeActionChoiceResultReply((await call(payload)).data);
    const validChoiceStatus = reply && (actionIds.length === 0
      ? reply.choiceStatus === 'passed' || reply.choiceStatus === 'targets-required'
      : reply.choiceStatus === 'targets-required');
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.range !== range || !validChoiceStatus) {
      throw new ClientGuardError('The server returned an invalid Wolf range choice receipt.');
    }
    if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
      throw new ClientGuardError('The Executive Officer session or authority changed before the range choice committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** Assign server-locked hits to available opaque contacts without supplying dice or damage. */
export async function assignWolfRangeTargets(
  turn: number, revision: number, range: WolfAttackRange,
  assignments: readonly Readonly<{ actionId: string; contactIds: readonly string[] }>[],
): Promise<WolfRangeTargetAssignmentResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may assign Wolf range targets.');
  }
  requireFreshSessionAuthority('Reconnect before assigning Wolf range targets.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const requestId = commandId();
  const payload = {
    sessionId, requestId, expectedTurn: turn, expectedRevision: revision, range,
    assignments: assignments.map(({ actionId, contactIds }) => ({ actionId, contactIds: [...contactIds] })),
  };
  const call = commandCallable<typeof payload, unknown>('assignWolfRangeTargets');
  try {
    const reply = wolfRangeTargetAssignmentResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.fromStep !== range ||
        reply.committedContacts < assignments.reduce((count, assignment) => count + assignment.contactIds.length, 0)) {
      throw new ClientGuardError('The server returned an invalid Wolf target assignment receipt.');
    }
    if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
      throw new ClientGuardError('The Executive Officer session or authority changed before targets committed.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/**
 * #635: the facilitator's release of a range whose locked dice belong to a former
 * Battle Sheet operator. The dice resolve with no target assignment.
 */
export async function releaseWolfRangeLock(
  range: WolfAttackRange, turn: number, revision: number,
): Promise<WolfRangeTargetAssignmentResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) throw new ClientGuardError('Claim GM before releasing a Wolf range.');
  requireFreshSessionAuthority('Reconnect before releasing a Wolf range.');
  const sessionId = store.session.id;
  await ensureSignedIn();
  const requestId = commandId();
  const payload = {
    sessionId, instanceId: store.gmInstance.id, requestId, expectedTurn: turn, expectedRevision: revision, range,
  };
  const call = commandCallable<typeof payload, unknown>('releaseWolfRangeLock');
  try {
    const reply = wolfRangeTargetAssignmentResultReply((await call(payload)).data);
    if (!reply || reply.sessionId !== sessionId || reply.requestId !== requestId || reply.turn !== turn ||
        reply.revision !== revision + 1 || reply.fromStep !== range) {
      throw new ClientGuardError('The server returned an invalid Wolf range release receipt.');
    }
    return reply;
  } catch (cause) {
    useSessionStore.getState().setCommunicationError(interception(cause));
    throw cause;
  }
}

/** While the fleet is split, the contact reaches only the part holding the perspective ship (#648). */
export async function triggerDradisContact(viewerShipId?: string): Promise<void> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before triggering a DRADIS contact.');
  }
  requireFreshSessionAuthority();
  const checkpoint = sessionAuthorityCheckpoint(store.session.id, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<
    { sessionId: string; instanceId: string; viewerShipId?: string },
    { triggeredAt: string }
  >('triggerDradisContact');
  try {
    const reply = await call({
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      ...(viewerShipId ? { viewerShipId } : {}),
    });
    if (authorityCheckpointIsCurrent(checkpoint)) {
      dispatchSessionPatch(store.session, {
        dradisContactTriggeredAt: reply.data.triggeredAt,
      });
    }
  } catch (cause) {
    store.setCommunicationError(interception(cause));
    throw cause;
  }
}

export async function setActiveRoleEnabled(
  roleId: string,
  enabled: boolean,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before changing role availability.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setActiveRoleEnabled',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      roleId,
      enabled,
    },
    createdAt: new Date().toISOString(),
  });
}

export async function applyRolePreset(playerCount: number): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before applying a role preset.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'applyRolePreset',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      playerCount,
    },
    createdAt: new Date().toISOString(),
  });
}

/** Send the GM-reviewed roster as one atomic server command. */
export async function setActiveRoleConfiguration(
  activeRoleIds: readonly string[],
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance) {
    throw new ClientGuardError('Claim GM before confirming a role configuration.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'setActiveRoleConfiguration',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      activeRoleIds,
    },
    createdAt: new Date().toISOString(),
  });
}

export async function popShipConfetti(shipId: string, roleId: string): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session) throw new ClientGuardError('Join a session before using the dispenser.');
  return sendOrQueue({
    id: commandId(),
    kind: 'popShipConfetti',
    payload: {
      sessionId: store.session.id, shipId, roleId,
      ...(store.gmInstance ? { instanceId: store.gmInstance.id } : {}),
    },
    createdAt: new Date().toISOString(),
  });
}

export async function disconnectFromSession(): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  store.setCommunicationError(null);
  if (!store.session) {
    store.disconnect();
    return 'applied';
  }
  const command: PendingCommand = {
    id: commandId(),
    kind: 'disconnectFromSession',
    payload: {
      sessionId: store.session.id,
      ...(store.gmInstance?.sessionId === store.session.id
        ? { instanceId: store.gmInstance.id }
        : {}),
      ...(Number.isSafeInteger(store.me?.connectionGeneration) &&
        (store.me?.connectionGeneration as number) >= 1
        ? { connectionGeneration: store.me?.connectionGeneration as number }
        : {}),
    },
    createdAt: new Date().toISOString(),
  };

  // Leaving is immediate from this browser's perspective. The captured
  // command can still reach the server, or be queued if the network is down.
  store.disconnect();
  return sendOrQueue(command);
}

/** Publish one private, facilitator-authored Universal Arbour call. */
export async function authorUniversalArbourVision(
  targetUid: string,
  kind: ArbourVision['kind'],
  text: string,
): Promise<CommandDisposition> {
  const store = useSessionStore.getState();
  if (!store.session || !store.gmInstance || !store.gmLoyaltyCensus) {
    throw new ClientGuardError('An active GM census is required before authoring a call.');
  }
  return sendOrQueue({
    id: commandId(),
    kind: 'authorArbourVision',
    payload: {
      sessionId: store.session.id,
      instanceId: store.gmInstance.id,
      requestId: commandId(),
      expectedRevision: store.gmArbourVision?.revision ?? 0,
      targetUid,
      kind,
      text: text.trim().slice(0, 240),
    },
    createdAt: new Date().toISOString(),
  });
}


function aegisEnrichedWarheadViewReply(value: unknown): AegisEnrichedWarheadView | null {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!raw || Object.keys(raw).some(key => !['type', 'sessionId', 'attackId', 'turn', 'revision',
    'choiceStatus', 'eligible', 'oreCost'].includes(key)) || raw.type !== 'aegis-enriched-warhead-view' ||
    typeof raw.sessionId !== 'string' || (raw.attackId !== null && typeof raw.attackId !== 'string') ||
    !Number.isSafeInteger(raw.turn) || (raw.turn as number) < 1 ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
    !['pending', 'enriched', 'passed', 'unavailable'].includes(String(raw.choiceStatus)) ||
    typeof raw.eligible !== 'boolean' || raw.oreCost !== 5 ||
    (raw.choiceStatus === 'pending') !== raw.eligible) return null;
  return { type: 'aegis-enriched-warhead-view', sessionId: raw.sessionId, attackId: raw.attackId as string | null,
    turn: raw.turn as number, revision: raw.revision as number,
    choiceStatus: raw.choiceStatus as AegisEnrichedWarheadView['choiceStatus'], eligible: raw.eligible, oreCost: 5 };
}

export async function getAegisEnrichedWarheadChoice(): Promise<AegisEnrichedWarheadView> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may read enriched warheads.');
  }
  requireFreshSessionAuthority('Reconnect before reading enriched warheads.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const call = commandCallable<{ sessionId: string }, unknown>('getAegisEnrichedWarheadChoice');
  const view = aegisEnrichedWarheadViewReply((await call({ sessionId })).data);
  if (!view || view.sessionId !== sessionId) throw new ClientGuardError('The server returned an invalid enriched warhead view.');
  if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('The Executive Officer authority changed before this response arrived.');
  }
  return view;
}

export async function commitAegisEnrichedWarheadChoice(
  expectedTurn: number, expectedRevision: number, choice: 'enrich' | 'pass',
): Promise<AegisEnrichedWarheadResult> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'player' || !isAegisBattleSheetConsole(store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('Only the AEGIS Battle Sheet operator (the Executive Officer, or the Admiral while none is seated) may choose enriched warheads.');
  }
  requireFreshSessionAuthority('Reconnect before choosing enriched warheads.');
  const sessionId = store.session.id;
  const checkpoint = sessionAuthorityCheckpoint(sessionId, sessionAuthorityUid(store));
  await ensureSignedIn();
  const payload = { sessionId, requestId: commandId(), expectedTurn, expectedRevision, choice };
  const call = commandCallable<typeof payload, unknown>('commitAegisEnrichedWarheadChoice');
  const value = (await call(payload)).data;
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const view = aegisEnrichedWarheadViewReply(raw?.view);
  if (!raw || Object.keys(raw).some(key => !['type', 'status', 'sessionId', 'requestId', 'turn', 'revision', 'view'].includes(key)) ||
    raw.type !== 'aegis-enriched-warhead-result' || raw.status !== 'committed' ||
    raw.sessionId !== sessionId || raw.requestId !== payload.requestId || raw.turn !== expectedTurn ||
    raw.revision !== expectedRevision + 1 || !view || view.sessionId !== sessionId || view.turn !== expectedTurn ||
    view.revision !== expectedRevision + 1 || view.choiceStatus !== (choice === 'enrich' ? 'enriched' : 'passed')) {
    throw new ClientGuardError('The server returned an invalid enriched warhead receipt.');
  }
  if (!aegisExecutiveOfficerAuthorityCheckpointIsCurrent(sessionId, checkpoint, store.me.activeConsoleRoleId)) {
    throw new ClientGuardError('The Executive Officer authority changed before this response arrived.');
  }
  return { type: 'aegis-enriched-warhead-result', status: 'committed', sessionId, requestId: payload.requestId,
    turn: expectedTurn, revision: expectedRevision + 1, view };
}
