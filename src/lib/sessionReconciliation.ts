/**
 * Session reconciliation: the one pure rule set that decides what the client
 * session holds after an event, whether from the live listener or a reply.
 *
 * Input is the current client session (the shown snapshot plus the buffers it
 * carries between events), one event and the store facts it is judged
 * against. Output is the next client session and any derived signals the
 * wiring applies to the rest of the store. Nothing here reads or writes the
 * store, so a reconnect sequence can be proved as an ordered event list.
 *
 * Live listener events (#488), command results, outbox replays, feature
 * replies and join or resume results (#489) all arrive here as events.
 */
import { memberSessionProjection } from '../../functions/src/memberSession';
import { parseVoyage33MovementState } from '../../functions/src/voyage33Movement';
import { findConsoleRole } from '@/data/roles';
import { findShip } from '@/data/ships';
import { replacementRoleFor } from '@/data/replacementRoles';
import { stripGmNavigationProjection } from '@/lib/navigationPrivacy';
import { hasEndedRole } from '../../functions/src/endedRole';
import type { GmDiscoveryProjection } from '@/lib/firestore';
import type {
  CurrentGroupCandidateRevealProjection,
  GameSession,
  GmInstance,
  Player,
  PlayerDiscoveryProjection,
  Voyage33MovementState,
} from '@/types/game';

export type ConnectionState = 'idle' | 'connecting' | 'live' | 'offline';
export type SnapshotFreshness = 'unknown' | 'cache' | 'server';

/** The shown session and the projections held for it between listener events. */
export interface ClientSessionState {
  readonly session: GameSession | null;
  /** A member discovery projection waiting for the authority that may show it. */
  readonly pendingPlayerDiscovery: PlayerDiscoveryProjection | null | undefined;
  /** Accepted current-group candidate names, kept across public header updates. */
  readonly retainedGroupCandidates: CurrentGroupCandidateRevealProjection | undefined;
  /** The latest facilitator navigation projection, applied while GM authority holds. */
  readonly pendingGmDiscovery: GmDiscoveryProjection | null | undefined;
  readonly highestVoyageMovementRevision: number;
  /** The accepted player projection came from the server. */
  readonly playerProjectionFresh: boolean;
}

/** Store facts an event is judged against, as they stand before the event. */
export interface SessionReconciliationContext {
  /** The listener's session and player identity. */
  readonly sessionId: string;
  readonly playerUid: string;
  /** The GM claim the listener was opened under. */
  readonly gmInstanceId: string | undefined;
  readonly me: Player | null;
  readonly gmInstance: Pick<GmInstance, 'id' | 'sessionId' | 'uid'> | null;
  readonly connection: ConnectionState;
  readonly sessionSnapshotFreshness: SnapshotFreshness;
}

/** The store facts an authority change is compared on. */
export interface AuthorityFacts {
  readonly connection: ConnectionState;
  readonly sessionSnapshotFreshness: SnapshotFreshness;
  readonly gmInstanceId: string | undefined;
  readonly sessionId: string | undefined;
  readonly uid: string | undefined;
  readonly role: Player['role'] | undefined;
}

export type SessionReconciliationEvent =
  /** The public session header (or the member's callable projection). */
  | { readonly type: 'header-snapshot'; readonly session: GameSession }
  | { readonly type: 'player-discovery'; readonly projection: PlayerDiscoveryProjection | null }
  | { readonly type: 'gm-discovery'; readonly projection: GmDiscoveryProjection | null }
  | { readonly type: 'session-freshness'; readonly fresh: boolean }
  | { readonly type: 'player-freshness'; readonly fresh: boolean }
  /** This browser's own player projection. */
  | { readonly type: 'player'; readonly player: Player }
  /** Any listener failure; the listener reports permission-denied and not-found the same way. */
  | { readonly type: 'listener-error' }
  /** Freshness or identity changed in the store outside this listener. */
  | { readonly type: 'authority-changed'; readonly previous: AuthorityFacts }
  /** A command's reply, direct or replayed from the outbox, applied to `basis`. */
  | { readonly type: 'command-result'; readonly basis: GameSession | null; readonly session: GameSession }
  /** A feature module's reply, applied to `basis`. */
  | { readonly type: 'feature-reply'; readonly basis: GameSession; readonly session: GameSession }
  /** A join or resume reply the server authority cursor accepted for `player`. */
  | { readonly type: 'resume-result'; readonly session: GameSession; readonly player: Player }
  /** The server rejected this browser's station authority. */
  | { readonly type: 'station-authority-lost' };

export interface SessionReconciliationSignals {
  readonly connection?: 'live' | 'offline';
  readonly sessionSnapshotFreshness?: 'server' | 'cache';
  /** The last Voyage 33 movement write; `fresh: false` withdraws it. */
  readonly voyage33Movement?: { readonly movement: Voyage33MovementState | undefined; readonly fresh: boolean };
  /** Server freshness was lost, so freshness-gated decisions must wait again. */
  readonly freshnessLost?: true;
  /** This browser's player projection is no longer a GM. */
  readonly gmAuthorityLost?: true;
  /**
   * The store re-hydrates this player's identity with the next session: its
   * identity-scoped private projections start again, as does the listener.
   */
  readonly identity?: Player;
}

export interface SessionReconciliation {
  readonly next: ClientSessionState;
  readonly signals: SessionReconciliationSignals;
}

export function initialClientSessionState(session: GameSession | null): ClientSessionState {
  return {
    session,
    pendingPlayerDiscovery: undefined,
    retainedGroupCandidates: undefined,
    pendingGmDiscovery: undefined,
    highestVoyageMovementRevision: -1,
    playerProjectionFresh: false,
  };
}

/** The role this player's printed or replacement entitlement comes from. */
export function playerEntitlementKey(player: Player | null | undefined): string | undefined {
  if (!player) return undefined;
  if (player.replacementStatus === 'awaiting-re-role') return undefined;
  if (player.replacementRoleId) return `replacement:${player.replacementRoleId}`;
  return player.assignedRoleId ? `assigned:${player.assignedRoleId}` : undefined;
}

function effectivePlayerShip(player: Player | null | undefined): Player['shipPreferenceId'] {
  if (!player) return undefined;
  if (player.replacementStatus === 'awaiting-re-role') return undefined;
  if (player.replacementRoleId) {
    const replacement = replacementRoleFor(player.replacementRoleId);
    const replacementShip = replacement?.vesselId ? findShip(replacement.vesselId) : undefined;
    return replacementShip?.id;
  }
  const assignedShipId = findConsoleRole(player.assignedRoleId ?? undefined)?.shipId;
  return assignedShipId ? findShip(assignedShipId)?.id : undefined;
}

/** The vessel the member's current role serves, by catalog, whether or not it is a resource ship. */
function roleVesselId(player: Player): string | undefined {
  if (player.replacementRoleId) return replacementRoleFor(player.replacementRoleId)?.vesselId;
  return findConsoleRole(player.assignedRoleId ?? undefined)?.shipId;
}

/**
 * #645 SP-O2: the ship whose navigation the member is shown. The server names the ship the member is
 * aboard (their berth) while their role still serves a ship: their own, the host a scout taxi carried
 * them to, or the host their craft is docked with. The client shows the ship it names when it is the
 * role's own ship, or a ship of the projection's own part when the projection is for the member's own
 * part. An ended role is shown no ship's navigation (645-R2-S2).
 */
function projectedShipShown(me: Player, projection: PlayerDiscoveryProjection): string | undefined {
  const shipId = projection.shipId;
  if (!shipId || hasEndedRole({ replacementStatus: me.replacementStatus, replacementRoleId: me.replacementRoleId })) {
    return undefined;
  }
  if (shipId === effectivePlayerShip(me)) return shipId;
  return roleVesselId(me) !== undefined && projection.groupId === me.fleetGroupId &&
    projection.fleetGroupVesselIds?.includes(shipId) === true && findShip(shipId) ? shipId : undefined;
}

/**
 * #645 review F1: whether the member's discovery projection names a ship other than their role's own,
 * the host a scout taxi carried them to or their craft is docked with. A visitor is shown the host's
 * navigation (645-SP-O2) but operates nothing of the host ship.
 */
export function projectionNamesVisitedShip(me: Player, projection: PlayerDiscoveryProjection | undefined): boolean {
  return projection?.shipId !== undefined && projection.shipId !== effectivePlayerShip(me);
}

function pursuitEmergencyAuthorityMatches(session: GameSession): boolean {
  const marker = session.pursuitEmergencyWindow;
  const authority = session.pursuitEmergencyWindowAuthority;
  return Boolean(marker && authority && marker.type === authority.type &&
    marker.status === authority.status && marker.cycle === authority.cycle &&
    marker.openedAt === authority.openedAt);
}

function stripNavigationProjection(session: GameSession): GameSession {
  const next = { ...session };
  delete next.playerDiscovery;
  delete next.currentGroupCandidateReveals;
  delete next.shipGalacticCoordinates;
  delete next.shipNavigationLogs;
  delete next.voyage33Movement;
  return next;
}

const liveServer = (facts: Pick<SessionReconciliationContext, 'connection' | 'sessionSnapshotFreshness'>) =>
  facts.connection === 'live' && facts.sessionSnapshotFreshness === 'server';

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
type MutableSignals = Mutable<SessionReconciliationSignals>;

/** One event's working copy. Local to a single reconcileSession call. */
interface Draft extends Mutable<ClientSessionState> {
  context: SessionReconciliationContext;
  readonly signals: MutableSignals;
}

function gmProjectionAuthority(draft: Draft): boolean {
  const { context, session } = draft;
  const { me, gmInstance } = context;
  return session?.id === context.sessionId && me?.uid === context.playerUid &&
    me.sessionId === context.sessionId && me.role === 'gm' &&
    gmInstance?.id === context.gmInstanceId &&
    gmInstance?.sessionId === context.sessionId && gmInstance.uid === context.playerUid &&
    liveServer(context);
}

function withdrawVoyageMovement(draft: Draft): void {
  draft.signals.voyage33Movement = { movement: undefined, fresh: false };
}

function hideCurrentGroupCandidateReveals(draft: Draft): void {
  const current = draft.session;
  if (!current || current.id !== draft.context.sessionId) return;
  const next = { ...current };
  delete next.currentGroupCandidateReveals;
  if (next.playerDiscovery?.candidateReveals !== undefined) {
    next.playerDiscovery = { ...next.playerDiscovery, candidateReveals: [] };
  }
  draft.session = next;
}

function clearCurrentGroupCandidateReveals(draft: Draft): void {
  draft.retainedGroupCandidates = undefined;
  draft.pendingPlayerDiscovery = undefined;
  hideCurrentGroupCandidateReveals(draft);
}

/** Server freshness went away: nothing freshness-gated stays on screen. */
function loseFreshness(draft: Draft): void {
  draft.pendingGmDiscovery = undefined;
  withdrawVoyageMovement(draft);
  draft.playerProjectionFresh = false;
  draft.signals.freshnessLost = true;
  clearCurrentGroupCandidateReveals(draft);
}

/** The GM claim, session or actor changed: facilitator buffers start again. */
function changeIdentity(draft: Draft): void {
  draft.pendingGmDiscovery = undefined;
  draft.highestVoyageMovementRevision = -1;
  if (!gmProjectionAuthority(draft)) withdrawVoyageMovement(draft);
}

function applyPendingGmDiscovery(draft: Draft): void {
  const pending = draft.pendingGmDiscovery;
  if (pending === undefined) return;
  const current = draft.session;
  if (!current || current.id !== draft.context.sessionId) return;
  const me = draft.context.me;
  if (pending === null) {
    withdrawVoyageMovement(draft);
    if (me?.role === 'gm') {
      draft.retainedGroupCandidates = undefined;
      const next = { ...stripGmNavigationProjection(current) };
      delete next.currentGroupCandidateReveals;
      draft.session = next;
    } else {
      draft.session = stripGmNavigationProjection(current);
    }
    return;
  }

  const {
    navigationRevision: gmNavigationRevision,
    voyage33Movement,
    voyage33MovementAuthority = 'omitted',
    ...navigationProjection
  } = pending;
  if (voyage33MovementAuthority === 'current') {
    if (!gmProjectionAuthority(draft)) {
      withdrawVoyageMovement(draft);
    } else {
      const parsedMovement = voyage33Movement === undefined
        ? undefined
        : parseVoyage33MovementState(voyage33Movement);
      const malformedMovement = Object.hasOwn(pending, 'voyage33Movement') && parsedMovement === undefined;
      const currentMovement = current.voyage33Movement;
      const highest = draft.highestVoyageMovementRevision;
      const regressedMovement = parsedMovement !== undefined && (
        parsedMovement.revision < highest ||
        parsedMovement.revision === highest && currentMovement !== undefined &&
          JSON.stringify(parsedMovement) !== JSON.stringify(currentMovement)
      );
      if (malformedMovement || regressedMovement) {
        withdrawVoyageMovement(draft);
      } else {
        if (parsedMovement) draft.highestVoyageMovementRevision = Math.max(highest, parsedMovement.revision);
        draft.signals.voyage33Movement = { movement: parsedMovement, fresh: true };
      }
    }
  }

  // Preserve the existing GM navigation behavior, while keeping Voyage's
  // coordinate on the stricter live-claim path above.
  if (me?.role === 'gm') {
    const next = { ...current, ...navigationProjection };
    if (typeof gmNavigationRevision === 'number' && Number.isSafeInteger(gmNavigationRevision) &&
        gmNavigationRevision >= 0) {
      next.gmNavigationRevision = gmNavigationRevision;
    } else {
      delete next.gmNavigationRevision;
    }
    if (!navigationProjection.candidatePlanCheckpoint) delete next.candidatePlanCheckpoint;
    if (!navigationProjection.pursuitPartReceipts) delete next.pursuitPartReceipts;
    if (!navigationProjection.pursuitEmergencyDestinations) delete next.pursuitEmergencyDestinations;
    if (!navigationProjection.pursuitEmergencyWindowAuthority || !pursuitEmergencyAuthorityMatches(next)) {
      delete next.pursuitEmergencyWindowAuthority;
    }
    draft.session = next;
  }
}

function restoreRetainedGroupCandidates(draft: Draft): void {
  if (!draft.playerProjectionFresh || !liveServer(draft.context)) return;
  const current = draft.session;
  const retained = draft.retainedGroupCandidates;
  if (!current || current.id !== draft.context.sessionId || !retained) return;
  const me = draft.context.me;
  if (current.phase !== 'active' || me?.uid !== draft.context.playerUid || me.role !== 'player' ||
      me.fleetGroupId !== retained.groupId) {
    draft.retainedGroupCandidates = undefined;
    hideCurrentGroupCandidateReveals(draft);
    return;
  }
  if (current.currentGroupCandidateReveals !== retained) {
    draft.session = { ...current, currentGroupCandidateReveals: retained };
  }
}

function applyPendingPlayerDiscovery(draft: Draft): void {
  const projection = draft.pendingPlayerDiscovery;
  if (projection === undefined) return;
  const current = draft.session;
  if (!current || current.id !== draft.context.sessionId) return;
  if (projection === null) {
    draft.pendingPlayerDiscovery = undefined;
    draft.retainedGroupCandidates = undefined;
    draft.session = stripNavigationProjection(current);
    return;
  }
  const requiresCandidateAuthority = projection.candidateReveals !== undefined;
  // Navigation remains an own-ship projection. Group candidate names need
  // both independent server snapshots because either can change the read
  // audience while this protected document is arriving.
  if (requiresCandidateAuthority && (!draft.playerProjectionFresh || !liveServer(draft.context))) return;
  const me = draft.context.me;
  if (me?.uid !== draft.context.playerUid || me.role !== 'player' ||
      (requiresCandidateAuthority && (!me.fleetGroupId || projection.groupId !== me.fleetGroupId))) {
    draft.retainedGroupCandidates = undefined;
    draft.pendingPlayerDiscovery = undefined;
    draft.session = stripNavigationProjection(current);
    return;
  }
  const candidateProjection: CurrentGroupCandidateRevealProjection | undefined =
    current.phase === 'active' && requiresCandidateAuthority && me.fleetGroupId === projection.groupId
      ? { groupId: projection.groupId, candidateReveals: projection.candidateReveals, revision: projection.revision }
      : undefined;
  draft.retainedGroupCandidates = candidateProjection;
  const withoutPreviousDiscovery = stripNavigationProjection(current);
  const withGroupCandidates = candidateProjection
    ? { ...withoutPreviousDiscovery, currentGroupCandidateReveals: candidateProjection }
    : withoutPreviousDiscovery;
  // A member's header is a polled read and can still show the previous phase
  // when the live discovery arrives. Keep an entitled reveal waiting so the
  // header that reaches the active phase shows it (#590).
  draft.pendingPlayerDiscovery = requiresCandidateAuthority && current.phase !== 'active' ? projection : undefined;
  const shipId = projectedShipShown(me, projection);
  if (!shipId) {
    draft.session = withGroupCandidates;
    return;
  }
  draft.session = {
    ...withGroupCandidates,
    playerDiscovery: projection,
    ...(shipId && projection.currentCoordinate
      ? { shipGalacticCoordinates: { [shipId]: projection.currentCoordinate } }
      : {}),
    ...(shipId ? { shipNavigationLogs: { [shipId]: projection.navigationLogs } } : {}),
  };
}

function receiveHeader(draft: Draft, next: GameSession): void {
  const current = draft.session;
  if (!current || current.id !== next.id) {
    draft.retainedGroupCandidates = undefined;
    draft.session = next;
    changeIdentity(draft);
    return;
  }
  const { me, playerUid } = draft.context;
  // Protected documents have independent snapshot timing. A public header
  // update must not discard their already accepted projections.
  const currentCandidates = current.currentGroupCandidateReveals ?? draft.retainedGroupCandidates;
  if (currentCandidates && (next.phase !== 'active' || me?.uid !== playerUid || me.role !== 'player' ||
      me.fleetGroupId !== currentCandidates.groupId)) {
    draft.retainedGroupCandidates = undefined;
  }
  const candidateProjection = liveServer(draft.context) && draft.playerProjectionFresh &&
    next.phase === 'active' && me?.uid === playerUid && me.role === 'player' &&
    currentCandidates && me.fleetGroupId === currentCandidates.groupId
    ? currentCandidates : undefined;
  if (candidateProjection) draft.retainedGroupCandidates = candidateProjection;
  if (!next.pursuitEmergencyWindow && current.pursuitEmergencyWindowAuthority &&
      draft.pendingGmDiscovery?.pursuitEmergencyWindowAuthority) {
    const pendingWithoutEmergencyAuthority = { ...draft.pendingGmDiscovery };
    delete pendingWithoutEmergencyAuthority.pursuitEmergencyWindowAuthority;
    draft.pendingGmDiscovery = pendingWithoutEmergencyAuthority;
  }
  const emergencyAuthority = draft.pendingGmDiscovery?.pursuitEmergencyWindowAuthority ??
    current.pursuitEmergencyWindowAuthority;
  const composed = {
    ...next,
    ...(current.playerDiscovery ? { playerDiscovery: current.playerDiscovery } : {}),
    ...(current.shipGalacticCoordinates ? { shipGalacticCoordinates: current.shipGalacticCoordinates } : {}),
    ...(current.shipNavigationLogs ? { shipNavigationLogs: current.shipNavigationLogs } : {}),
    ...(current.organiserSystems ? { organiserSystems: current.organiserSystems } : {}),
    ...(current.organiserSites ? { organiserSites: current.organiserSites } : {}),
    ...(current.organiserSystemHistory ? { organiserSystemHistory: current.organiserSystemHistory } : {}),
    ...(Number.isSafeInteger(current.gmNavigationRevision) ? { gmNavigationRevision: current.gmNavigationRevision } : {}),
    ...(current.pursuitDistances ? { pursuitDistances: current.pursuitDistances } : {}),
    ...(current.pursuitGroups ? { pursuitGroups: current.pursuitGroups } : {}),
    ...(current.shipFleetGroupIds ? { shipFleetGroupIds: current.shipFleetGroupIds } : {}),
    ...(current.candidatePlanCheckpoint ? { candidatePlanCheckpoint: current.candidatePlanCheckpoint } : {}),
    ...(emergencyAuthority && pursuitEmergencyAuthorityMatches({
      ...next,
      pursuitEmergencyWindowAuthority: emergencyAuthority,
    }) ? { pursuitEmergencyWindowAuthority: emergencyAuthority } : {}),
    ...(candidateProjection ? { currentGroupCandidateReveals: candidateProjection } : {}),
  };
  draft.session = me?.role === 'gm' ? composed : stripGmNavigationProjection(composed);
  if (draft.pendingPlayerDiscovery && me?.role !== 'gm') applyPendingPlayerDiscovery(draft);
}

function receivePlayerDiscovery(draft: Draft, projection: PlayerDiscoveryProjection | null): void {
  const current = draft.session;
  if (!current || current.id !== draft.context.sessionId) return;
  if (draft.context.me?.role === 'gm' && current.organiserSystems !== undefined) {
    draft.pendingPlayerDiscovery = undefined;
    draft.retainedGroupCandidates = undefined;
    const next = { ...current };
    delete next.currentGroupCandidateReveals;
    if (projection) next.playerDiscovery = projection;
    else delete next.playerDiscovery;
    draft.session = next;
    return;
  }
  draft.pendingPlayerDiscovery = projection;
  applyPendingPlayerDiscovery(draft);
}

function receiveGmDiscovery(draft: Draft, projection: GmDiscoveryProjection | null): void {
  const current = draft.session;
  if (!current || current.id !== draft.context.sessionId) return;
  draft.pendingGmDiscovery = projection;
  applyPendingGmDiscovery(draft);
}

function setStoreFreshness(draft: Draft, fresh: boolean): void {
  const wasFresh = liveServer(draft.context);
  draft.signals.connection = fresh ? 'live' : 'offline';
  draft.signals.sessionSnapshotFreshness = fresh ? 'server' : 'cache';
  draft.context = {
    ...draft.context,
    connection: fresh ? 'live' : 'offline',
    sessionSnapshotFreshness: fresh ? 'server' : 'cache',
  };
  if (wasFresh && !fresh) loseFreshness(draft);
}

/**
 * Not `loseFreshness` alone: before the session was ever live, a cache
 * snapshot leaves an accepted player projection fresh, so candidate names can
 * still follow the first server snapshot.
 */
function receiveSessionFreshness(draft: Draft, fresh: boolean): void {
  setStoreFreshness(draft, fresh);
  if (!fresh) {
    draft.pendingGmDiscovery = undefined;
    withdrawVoyageMovement(draft);
    draft.signals.freshnessLost = true;
    clearCurrentGroupCandidateReveals(draft);
    return;
  }
  applyPendingGmDiscovery(draft);
  applyPendingPlayerDiscovery(draft);
  restoreRetainedGroupCandidates(draft);
}

function receivePlayerFreshness(draft: Draft, fresh: boolean): void {
  draft.playerProjectionFresh = fresh;
  if (!fresh) {
    clearCurrentGroupCandidateReveals(draft);
    return;
  }
  applyPendingPlayerDiscovery(draft);
  restoreRetainedGroupCandidates(draft);
}

function receivePlayer(draft: Draft, next: Player): void {
  const { sessionId, playerUid } = draft.context;
  const previous = draft.context.me;
  draft.playerProjectionFresh = false;
  const currentCandidates = draft.session?.id === sessionId
    ? draft.session.currentGroupCandidateReveals ?? draft.retainedGroupCandidates
    : undefined;
  draft.retainedGroupCandidates = currentCandidates && previous?.uid === playerUid &&
    previous.role === 'player' && next.uid === playerUid && next.role === 'player' &&
    draft.session?.phase === 'active' && next.fleetGroupId === currentCandidates.groupId
    ? currentCandidates : undefined;
  hideCurrentGroupCandidateReveals(draft);

  // The store now holds `next` as this browser's player.
  draft.context = { ...draft.context, me: next };
  if (previous?.uid !== next.uid || previous?.role !== next.role) changeIdentity(draft);

  if (previous?.fleetGroupId !== next.fleetGroupId && draft.session?.id === sessionId) {
    // The old group was entitled when painted. Its operations are no longer
    // current once the actor moves; retain only the shared clock and header
    // until the server supplies the new group transaction.
    draft.session = memberSessionProjection(draft.session, {
      groupId: next.fleetGroupId ?? 'fleet-1', vesselIds: [], craftIds: [],
    }) as unknown as GameSession;
  }
  if (next.role !== 'gm' && playerEntitlementKey(previous) !== playerEntitlementKey(next) &&
      draft.session?.id === sessionId) {
    draft.session = stripNavigationProjection(draft.session);
  }
  if (next.role !== 'gm') {
    draft.pendingGmDiscovery = null;
    withdrawVoyageMovement(draft);
    draft.signals.gmAuthorityLost = true;
    if (draft.session?.id === sessionId) draft.session = stripGmNavigationProjection(draft.session);
  } else if (draft.pendingGmDiscovery) {
    applyPendingGmDiscovery(draft);
  }
}

/**
 * Not `loseFreshness` alone: the player projection is never fresh after an
 * error, but before the session was ever live a buffered facilitator
 * projection (and its Voyage 33 position) waits for the first server snapshot.
 */
function receiveListenerError(draft: Draft): void {
  draft.playerProjectionFresh = false;
  draft.signals.freshnessLost = true;
  clearCurrentGroupCandidateReveals(draft);
  setStoreFreshness(draft, false);
}

/**
 * A reply was built from `basis`. While `basis` is still shown, the reply
 * becomes the session; otherwise it is dropped.
 *
 * Session-module callers pass as `basis` the session shown when the request
 * left (#461), so a reply is dropped whenever any newer session landed while
 * it was in flight, including one that did not advance the snapshot
 * authority version. Each writer's authority checkpoint still guards
 * everything else the reply touches.
 */
function receiveReply(draft: Draft, basis: GameSession | null, result: GameSession): void {
  // A caller that read the session after disconnect may pass a null basis.
  if (!basis || draft.session !== basis || result.id !== basis.id) return;
  draft.session = result;
}

function receiveAuthorityChange(draft: Draft, previous: AuthorityFacts): void {
  const { context } = draft;
  if (liveServer(previous) && !liveServer(context)) loseFreshness(draft);
  if (previous.gmInstanceId !== context.gmInstance?.id || previous.sessionId !== draft.session?.id ||
      previous.uid !== context.me?.uid || previous.role !== context.me?.role) {
    changeIdentity(draft);
  }
}

/** The server's join or resume reply replaces the session; every buffer starts again. */
function receiveResume(draft: Draft, session: GameSession, player: Player): void {
  Object.assign(draft, initialClientSessionState(session));
  draft.signals.identity = player;
}

/** The session stays; identity-scoped projections and buffers start again. */
function receiveStationAuthorityLoss(draft: Draft): void {
  const { session } = draft;
  const { me } = draft.context;
  if (!session || !me) return;
  Object.assign(draft, initialClientSessionState(session));
  draft.signals.identity = me;
}

/** Decide the next client session for one event. */
export function reconcileSession(
  current: ClientSessionState,
  event: SessionReconciliationEvent,
  context: SessionReconciliationContext,
): SessionReconciliation {
  const draft: Draft = { ...current, context, signals: {} };
  switch (event.type) {
    case 'header-snapshot': receiveHeader(draft, event.session); break;
    case 'player-discovery': receivePlayerDiscovery(draft, event.projection); break;
    case 'gm-discovery': receiveGmDiscovery(draft, event.projection); break;
    case 'session-freshness': receiveSessionFreshness(draft, event.fresh); break;
    case 'player-freshness': receivePlayerFreshness(draft, event.fresh); break;
    case 'player': receivePlayer(draft, event.player); break;
    case 'listener-error': receiveListenerError(draft); break;
    case 'authority-changed': receiveAuthorityChange(draft, event.previous); break;
    case 'command-result':
    case 'feature-reply': receiveReply(draft, event.basis, event.session); break;
    case 'resume-result': receiveResume(draft, event.session, event.player); break;
    case 'station-authority-lost': receiveStationAuthorityLoss(draft); break;
  }
  return {
    next: {
      session: draft.session,
      pendingPlayerDiscovery: draft.pendingPlayerDiscovery,
      retainedGroupCandidates: draft.retainedGroupCandidates,
      pendingGmDiscovery: draft.pendingGmDiscovery,
      highestVoyageMovementRevision: draft.highestVoyageMovementRevision,
      playerProjectionFresh: draft.playerProjectionFresh,
    },
    signals: draft.signals,
  };
}
