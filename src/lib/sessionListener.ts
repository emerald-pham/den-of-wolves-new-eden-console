/**
 * Wiring between the live session listener and the store.
 *
 * `createSessionListener` turns each `subscribeSessionState` callback into
 * store writes. Everything that decides what the client session holds goes
 * through the pure session reconciliation module; this file keeps only the
 * identity-scoped private projections (role brief, loyalty, intelligence,
 * census, away-mission hands), the station-release follow-up, and the
 * order in which results reach the store. It never imports Firestore, so the
 * landing bundle keeps its lazy Firestore import.
 */
import { commissarPurgeAuthorityIsCurrent } from '@/lib/commissarPurgeAuthority';
import { requireStationReselectionForCurrentSession } from '@/lib/sessionService';
import { reportServerReachability } from '@/lib/serverReachability';
import {
  initialClientSessionState,
  playerEntitlementKey,
  reconcileSession,
  type AuthorityFacts,
  type ClientSessionState,
  type SessionReconciliation,
  type SessionReconciliationEvent,
} from '@/lib/sessionReconciliation';
import { reconciliationContext, writeReconciledSession } from '@/lib/sessionDispatch';
import { selectHasLiveServerSnapshot, useSessionStore } from '@/store/useSessionStore';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { findConsoleRole } from '@/data/roles';
import { pressHolderBriefRoleId } from '@/lib/pressHolderBrief';
import type { SessionStateHandlers } from '@/lib/firestore';
import type {
  ArbourVision,
  CommissarPurgeAuthority,
  LoyaltyCensus,
  Player,
  RoleBrief as RoleBriefProjection,
  WolfCultIntelligence,
} from '@/types/game';

export function playerAuthorityKey(player: Player | null | undefined): string | undefined {
  if (!player || player.role !== 'player') return undefined;
  if (player.replacementStatus === 'awaiting-re-role') return undefined;
  if (player.replacementRoleId === 'commissar' && player.activeConsoleRoleId === null) {
    return `commissar:${player.uid}`;
  }
  const activeConsoleRoleId = player.activeConsoleRoleId;
  if (
    activeConsoleRoleId === 'admiral' ||
    activeConsoleRoleId === 'dione-captain' ||
    activeConsoleRoleId === 'icebreaker-captain' ||
    activeConsoleRoleId === 'shepherd-captain' ||
    activeConsoleRoleId === 'quellon-captain' ||
    activeConsoleRoleId === 'refinery-124-captain' ||
    activeConsoleRoleId === 'capybara-captain'
  ) {
    return `captain:${player.uid}:${activeConsoleRoleId}`;
  }
  // #671 N1: releasing the Press drops the brief, and a re-claim leaves the
  // brief document unchanged, so holding the Press reopens the listener.
  if (pressHolderBriefRoleId(player)) return `press:${player.uid}`;
  return undefined;
}

export function stationRoleFromPath(pathname: string): string | undefined {
  const shipMatch = /^\/ships\/([^/]+)\/roles\/([^/]+)$/.exec(pathname);
  if (shipMatch) {
    const [, shipId, roleId] = shipMatch;
    const role = findConsoleRole(roleId);
    return role && role.shipId === shipId ? role.id : undefined;
  }
  const shuttleMatch = /^\/shuttles\/([^/]+)$/.exec(pathname);
  if (shuttleMatch) {
    const shuttle = SHUTTLECRAFT.find((craft) => craft.id === shuttleMatch[1]);
    const ownerRole = findConsoleRole(shuttle?.captainRoleId);
    return ownerRole && ownerRole.shipId !== 'press' ? ownerRole.id : undefined;
  }
  const unionMatch = /^\/union\/roles\/([^/]+)$/.exec(pathname);
  const unionRole = findConsoleRole(unionMatch?.[1]);
  return unionRole?.shipId === 'joint-engineering-union' ? unionRole.id : undefined;
}

function playerHasStationRouteAuthority(player: Player | null | undefined, routeRoleId: string): boolean {
  if (!playerCanUseCoreStationRoute(player)) return false;
  if (player.activeConsoleRoleId != null) return player.activeConsoleRoleId === routeRoleId;
  const assignedRoleId = player.assignedRoleId && player.assignedRoleId !== 'press-officer'
    ? player.assignedRoleId
    : undefined;
  const seatRoleId = player.seatId && player.seatId !== 'press-officer'
    ? player.seatId
    : undefined;
  const pointersAgree = !assignedRoleId || !seatRoleId || assignedRoleId === seatRoleId;
  const boundRoleId = pointersAgree ? assignedRoleId ?? seatRoleId : undefined;
  return boundRoleId === routeRoleId;
}

function playerCanUseCoreStationRoute(player: Player | null | undefined): player is Player {
  return Boolean(
    player && player.role === 'player' && !player.escapeState &&
    player.replacementStatus == null && player.replacementRoleId == null,
  );
}

/** A station the route still shows after the server released it; resolved once both projections are fresh. */
export interface PendingStationRelease {
  readonly sessionId: string;
  readonly playerUid: string;
  readonly routeRoleId: string;
  readonly playerProjectionFresh: boolean;
}

export interface SessionListenerOptions {
  readonly sessionId: string;
  readonly playerUid: string;
  /** The GM claim this listener was opened under. */
  readonly gmInstanceId: string | undefined;
  /** `playerAuthorityKey` of the player when this listener was opened. */
  readonly listenerAuthorityKey: string | undefined;
  /** False once the app shell has replaced this listener or unmounted. */
  readonly isCurrent: () => boolean;
  readonly pendingStationRelease: { current: PendingStationRelease | null };
  readonly currentPath: { readonly current: string };
}

export type SessionListenerHandlers = Omit<SessionStateHandlers, 'sessionReadAudience' | 'sessionSnapshotAuthority'>;

export interface SessionListener {
  /** Handlers for `subscribeSessionState`, given the lazily loaded census subscription. */
  readonly handlers: (subscribeLoyaltyCensus: (
    sessionId: string,
    onCensus: (census: LoyaltyCensus | null) => void,
  ) => () => void) => SessionListenerHandlers;
  /** Withdraw this listener's private projections and stop following the store. */
  readonly dispose: () => void;
}

type StoreState = ReturnType<typeof useSessionStore.getState>;

function authorityFacts(state: StoreState): AuthorityFacts {
  return {
    connection: state.connection,
    sessionSnapshotFreshness: state.sessionSnapshotFreshness,
    gmInstanceId: state.gmInstance?.id,
    sessionId: state.session?.id,
    uid: state.me?.uid,
    role: state.me?.role,
  };
}

export function createSessionListener(options: SessionListenerOptions): SessionListener {
  const { sessionId, playerUid, gmInstanceId, listenerAuthorityKey, pendingStationRelease, currentPath } = options;
  if (
    pendingStationRelease.current &&
    (pendingStationRelease.current.sessionId !== sessionId ||
      pendingStationRelease.current.playerUid !== playerUid)
  ) pendingStationRelease.current = null;
  const callbackCurrent = () => options.isCurrent() &&
    useSessionStore.getState().gmInstance?.id === gmInstanceId;
  let pendingRoleBrief: RoleBriefProjection | null = null;
  let pendingWolfCultIntelligence: { intelligence: WolfCultIntelligence; generation: number } | null = null;
  let wolfCultAuthorityGeneration = 0;
  let wolfCultBlocked = false;
  let pendingArbourVision: { vision: ArbourVision; generation: number } | null = null;
  let arbourVisionAuthorityGeneration = 0;
  let arbourVisionBlocked = false;
  let arbourVisionBlockReason: 'entitlement' | 'loyalty' | null = null;
  let arbourVisionRevisionFloor = 0;
  let unsubscribeLoyaltyCensus: () => void = () => undefined;
  let censusSubscribed = false;
  let censusGeneration = 0;
  // The buffers the reconciliation carries between events. Its `session` is
  // never read: each event reconciles against the store's current session.
  let reconciled: ClientSessionState = initialClientSessionState(null);

  const invalidatePendingStationReleaseFreshness = () => {
    const pending = pendingStationRelease.current;
    if (pending?.sessionId === sessionId && pending.playerUid === playerUid) {
      pendingStationRelease.current = { ...pending, playerProjectionFresh: false };
    }
  };
  const reconcile = (
    event: SessionReconciliationEvent,
    state: StoreState = useSessionStore.getState(),
  ): SessionReconciliation & { readonly from: ClientSessionState['session'] } => {
    const from = useSessionStore.getState().session;
    return {
      ...reconcileSession({ ...reconciled, session: from }, event,
        reconciliationContext(state, { sessionId, playerUid, gmInstanceId })),
      from,
    };
  };
  let subscribeLoyaltyCensusFn: (
    sessionId: string,
    onCensus: (census: LoyaltyCensus | null) => void,
  ) => () => void = () => () => undefined;
  const clearLoyaltyCensus = () => {
    censusGeneration += 1;
    censusSubscribed = false;
    unsubscribeLoyaltyCensus();
    unsubscribeLoyaltyCensus = () => undefined;
    useSessionStore.getState().setGmLoyaltyCensus(null);
  };
  const clearWolfCultIntelligence = () => {
    wolfCultAuthorityGeneration += 1;
    wolfCultBlocked = true;
    pendingWolfCultIntelligence = null;
    useSessionStore.getState().setWolfCultIntelligence(null);
  };
  const invalidateArbourVision = () => {
    arbourVisionAuthorityGeneration += 1;
    arbourVisionRevisionFloor = Math.max(
      arbourVisionRevisionFloor,
      pendingArbourVision?.vision.revision ?? 0,
      useSessionStore.getState().arbourVision?.revision ?? 0,
    );
    arbourVisionBlocked = true;
    arbourVisionBlockReason = 'loyalty';
    pendingArbourVision = null;
    useSessionStore.getState().setArbourVision(null);
  };
  const retainArbourVisionForEntitlementChange = () => {
    const store = useSessionStore.getState();
    const candidate = arbourVisionBlockReason === 'loyalty'
      ? null
      : pendingArbourVision?.vision ?? store.arbourVision ?? null;
    arbourVisionAuthorityGeneration += 1;
    arbourVisionBlocked = true;
    arbourVisionBlockReason = 'entitlement';
    pendingArbourVision = candidate
      ? { vision: candidate, generation: arbourVisionAuthorityGeneration }
      : null;
    store.setArbourVision(null);
  };
  const currentPlayerMayReadCensus = () => {
    const state = useSessionStore.getState();
    return callbackCurrent() && reconciled.playerProjectionFresh && state.session?.id === sessionId &&
      state.me?.uid === playerUid && state.me.role === 'gm';
  };
  const reconcileLoyaltyCensus = () => {
    if (!currentPlayerMayReadCensus()) {
      clearLoyaltyCensus();
      return;
    }
    if (censusSubscribed) return;
    const generation = ++censusGeneration;
    censusSubscribed = true;
    unsubscribeLoyaltyCensus = subscribeLoyaltyCensusFn(sessionId, (next) => {
      if (generation !== censusGeneration || !currentPlayerMayReadCensus()) return;
      useSessionStore.getState().setGmLoyaltyCensus(next);
    });
  };
  const reconcileStationRelease = () => {
    const pending = pendingStationRelease.current;
    if (!pending?.playerProjectionFresh) return;
    const store = useSessionStore.getState();
    if (
      store.session?.id !== pending.sessionId ||
      store.me?.uid !== pending.playerUid ||
      stationRoleFromPath(currentPath.current) !== pending.routeRoleId ||
      playerHasStationRouteAuthority(store.me, pending.routeRoleId)
    ) {
      pendingStationRelease.current = null;
      return;
    }
    if (store.connection !== 'live' || store.sessionSnapshotFreshness !== 'server') return;
    if (requireStationReselectionForCurrentSession()) pendingStationRelease.current = null;
  };

  /**
   * Apply one reconciliation. The store writes land in this order: the
   * connection and freshness signals, then the reconciled session, then
   * `afterSession` (a player snapshot's `setMe`). So after a listener error
   * the store already holds the new connection when the reconciled session
   * hides candidate names, and a player snapshot hides the previous group's
   * names before the store holds the new `me`: no store update shows the new
   * `me` with them. The connection and freshness writes may re-enter through
   * the store's authority subscription with the older buffers; this result is
   * committed after them and wins. `setMe` may re-enter with this result's
   * session; this result's buffers are committed again afterwards and win.
   */
  const commit = (
    result: SessionReconciliation & { readonly from: ClientSessionState['session'] },
    afterSession?: () => void,
  ) => {
    const { next, signals } = result;
    const store = useSessionStore.getState();
    if (signals.connection) store.setConnection(signals.connection);
    if (signals.sessionSnapshotFreshness) store.setSessionSnapshotFreshness(signals.sessionSnapshotFreshness);
    reconciled = next;
    writeReconciledSession(result.from, next.session);
    afterSession?.();
    // `setMe` may re-enter with an identity change that resets buffers this
    // result already decided (a demoted player's `pendingGmDiscovery: null`
    // must survive, as it did before the refactor), so this result wins again.
    reconciled = next;
    if (signals.voyage33Movement) {
      useSessionStore.getState().setVoyage33MovementProjection(
        signals.voyage33Movement.movement,
        signals.voyage33Movement.fresh,
      );
    }
    if (signals.freshnessLost) invalidatePendingStationReleaseFreshness();
    if (signals.gmAuthorityLost) {
      clearLoyaltyCensus();
      useSessionStore.getState().setGmSetupReceipt(null);
      useSessionStore.getState().setGmCrisisState(null);
    }
  };
  const unsubscribeAuthorityFreshness = useSessionStore.subscribe((state, previousState) => {
    const lostFreshness = selectHasLiveServerSnapshot(previousState) && !selectHasLiveServerSnapshot(state);
    const identityChanged = previousState.gmInstance?.id !== state.gmInstance?.id ||
      previousState.session?.id !== state.session?.id || previousState.me?.uid !== state.me?.uid ||
      previousState.me?.role !== state.me?.role;
    if (!lostFreshness && !identityChanged) return;
    commit(reconcile({ type: 'authority-changed', previous: authorityFacts(previousState) }, state));
  });

  return {
    handlers: (subscribeLoyaltyCensus) => {
      subscribeLoyaltyCensusFn = subscribeLoyaltyCensus;
      return {
        onSession: (next) => {
          if (!callbackCurrent()) return;
          commit(reconcile({ type: 'header-snapshot', session: next }));
        },
        onPlayerDiscovery: (projection) => {
          if (!callbackCurrent()) return;
          commit(reconcile({ type: 'player-discovery', projection }));
        },
        onGmDiscovery: (projection) => {
          if (!callbackCurrent()) return;
          commit(reconcile({ type: 'gm-discovery', projection }));
        },
        onSessionFreshness: (fresh) => {
          if (!callbackCurrent()) return;
          commit(reconcile({ type: 'session-freshness', fresh }));
          if (fresh) reconcileStationRelease();
        },
        onPlayer: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          const previousPlayer = store.me;
          const routeRoleId = stationRoleFromPath(currentPath.current);
          const pending = pendingStationRelease.current;
          const pendingStillApplies = Boolean(
            pending && playerCanUseCoreStationRoute(next) &&
            routeRoleId === pending.routeRoleId && next.sessionId === pending.sessionId &&
            next.uid === pending.playerUid &&
            !playerHasStationRouteAuthority(next, pending.routeRoleId),
          );
          if (
            routeRoleId && previousPlayer?.sessionId === next.sessionId &&
            previousPlayer.uid === next.uid && playerCanUseCoreStationRoute(next) &&
            playerHasStationRouteAuthority(previousPlayer, routeRoleId) &&
            !playerHasStationRouteAuthority(next, routeRoleId)
          ) {
            pendingStationRelease.current = {
              sessionId: next.sessionId,
              playerUid: next.uid,
              routeRoleId,
              playerProjectionFresh: false,
            };
          } else if (pendingStillApplies && pending) {
            pendingStationRelease.current = { ...pending, playerProjectionFresh: false };
          } else {
            pendingStationRelease.current = null;
          }
          const previousEntitlement = playerEntitlementKey(store.me);
          const previousWolfCultIdentity = store.me
            ? `${store.me.uid}:${store.me.role}:${store.me.assignedRoleId ?? ''}:${store.me.replacementRoleId ?? ''}:${store.me.replacementStatus ?? ''}`
            : '';
          const nextWolfCultIdentity = `${next.uid}:${next.role}:${next.assignedRoleId ?? ''}:${next.replacementRoleId ?? ''}:${next.replacementStatus ?? ''}`;
          const nextEntitlement = playerEntitlementKey(next);
          if (playerAuthorityKey(next) !== listenerAuthorityKey) {
            store.setFacilitatorRuleCall(null);
          }
          commit(reconcile({ type: 'player', player: next }), () => store.setMe(next));
          if (previousWolfCultIdentity !== nextWolfCultIdentity || next.role !== 'player') {
            clearWolfCultIntelligence();
          }
          if (previousEntitlement !== nextEntitlement) {
            retainArbourVisionForEntitlementChange();
          }
          if (next.replacementStatus != null) {
            store.setPrivateLoyalty(null);
            clearWolfCultIntelligence();
            invalidateArbourVision();
          }
          const authority = store.commissarPurgeAuthority;
          const authorityStillCurrent = authority?.role === 'commissar'
            ? next.replacementRoleId === 'commissar' && next.activeConsoleRoleId === null
            : authority?.role === 'captain'
              ? next.role === 'player' && next.activeConsoleRoleId === authority.captainRoleId &&
                (next.replacementRoleId == null || next.replacementRoleId === authority.captainRoleId)
              : false;
          if (!authorityStillCurrent) {
            store.setCommissarPurgeAuthority(null);
          }
          if (next.role === 'gm') {
            store.setFacilitatorRuleCall(null);
          } else {
            store.setGmAwayMissionHandPointers([]);
          }
          if (next.role !== 'player') {
            store.setAwayMissionHandPointers([]);
            store.setAwayMissionHandPointer(null);
            store.setAwayMissionHands([]);
            store.setAwayMissionHand(null);
          }
          const effectiveBriefRoleId = next.replacementStatus === 'awaiting-re-role'
            ? undefined
            : next.replacementRoleId ?? next.assignedRoleId ?? pressHolderBriefRoleId(next);
          if (!effectiveBriefRoleId) {
            pendingRoleBrief = null;
            store.setRoleBrief(null);
          } else {
            const bufferedBrief = pendingRoleBrief;
            pendingRoleBrief = null;
            if (
              bufferedBrief &&
              bufferedBrief.assignmentUid === next.uid &&
              bufferedBrief.roleId === effectiveBriefRoleId
            ) {
              store.setRoleBrief(bufferedBrief);
            } else {
              const currentBrief = store.roleBrief;
              if (currentBrief && currentBrief.roleId !== effectiveBriefRoleId) {
                store.setRoleBrief(null);
              }
            }
          }
        },
        onPlayerFreshness: (fresh) => {
          if (!callbackCurrent()) return;
          const pending = pendingStationRelease.current;
          if (
            pending && pending.sessionId === sessionId && pending.playerUid === playerUid
          ) pendingStationRelease.current = { ...pending, playerProjectionFresh: fresh };
          commit(reconcile({ type: 'player-freshness', fresh }));
          if (fresh) reconcileStationRelease();
          reconcileLoyaltyCensus();
        },
        onKicked: () => {
          if (!callbackCurrent()) return;
          clearLoyaltyCensus();
          clearWolfCultIntelligence();
          useSessionStore.getState().setAwayMissionHandPointers([]);
          useSessionStore.getState().setAwayMissionHandPointer(null);
          useSessionStore.getState().setAwayMissionHands([]);
          useSessionStore.getState().setAwayMissionHand(null);
          useSessionStore.getState().setGmAwayMissionHandPointers([]);
          useSessionStore.getState().disconnect();
        },
        onSeats: (next) => { if (callbackCurrent()) useSessionStore.getState().setSeats(next); },
        onPrivateLoyalty: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if (store.me?.replacementStatus != null) {
            store.setPrivateLoyalty(null);
            clearWolfCultIntelligence();
            invalidateArbourVision();
            return;
          }
          store.setPrivateLoyalty(next);
          if (store.me?.role !== 'player' || next?.kind !== 'wolf-cult') {
            clearWolfCultIntelligence();
          } else {
            wolfCultBlocked = false;
            const pending = pendingWolfCultIntelligence;
            if (pending && pending.generation === wolfCultAuthorityGeneration) {
              pendingWolfCultIntelligence = null;
              store.setWolfCultIntelligence(pending.intelligence);
            }
          }
          if (next?.kind === 'universal-arbour') {
            if (arbourVisionBlocked) {
              const candidate = arbourVisionBlockReason === 'entitlement' &&
                pendingArbourVision?.generation === arbourVisionAuthorityGeneration &&
                pendingArbourVision.vision.revision >= arbourVisionRevisionFloor
                ? pendingArbourVision.vision
                : null;
              arbourVisionBlocked = false;
              arbourVisionBlockReason = null;
              pendingArbourVision = null;
              if (candidate) {
                arbourVisionRevisionFloor = candidate.revision;
                store.setArbourVision(candidate);
              } else {
                store.setArbourVision(null);
              }
            } else if (
              pendingArbourVision &&
              pendingArbourVision.generation === arbourVisionAuthorityGeneration &&
              pendingArbourVision.vision.revision > arbourVisionRevisionFloor
            ) {
              store.setArbourVision(pendingArbourVision.vision);
              arbourVisionRevisionFloor = pendingArbourVision.vision.revision;
              pendingArbourVision = null;
            }
          } else {
            invalidateArbourVision();
          }
        },
        onWolfCultIntelligence: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if (!next) {
            pendingWolfCultIntelligence = null;
            store.setWolfCultIntelligence(null);
            return;
          }
          if (wolfCultBlocked || store.me?.role !== 'player' ||
              store.me.replacementStatus != null) {
            pendingWolfCultIntelligence = null;
            store.setWolfCultIntelligence(null);
            return;
          }
          if (store.privateLoyalty?.kind !== 'wolf-cult') {
            pendingWolfCultIntelligence = { intelligence: next, generation: wolfCultAuthorityGeneration };
            store.setWolfCultIntelligence(null);
            return;
          }
          pendingWolfCultIntelligence = null;
          store.setWolfCultIntelligence(next);
        },
        onArbourVision: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if (store.me?.replacementStatus != null) {
            pendingArbourVision = null;
            store.setArbourVision(null);
            return;
          }
          if (!next) {
            pendingArbourVision = null;
            store.setArbourVision(null);
            return;
          }
          if (next.revision <= arbourVisionRevisionFloor) return;
          if (arbourVisionBlocked) {
            if (arbourVisionBlockReason === 'entitlement') {
              const candidate = pendingArbourVision?.vision;
              if (next.revision > arbourVisionRevisionFloor &&
                  (!candidate || next.revision > candidate.revision)) {
                pendingArbourVision = { vision: next, generation: arbourVisionAuthorityGeneration };
              }
            } else {
              pendingArbourVision = null;
            }
            store.setArbourVision(null);
            return;
          }
          if (store.privateLoyalty?.kind !== 'universal-arbour') {
            pendingArbourVision = { vision: next, generation: arbourVisionAuthorityGeneration };
            store.setArbourVision(null);
            return;
          }
          pendingArbourVision = null;
          arbourVisionRevisionFloor = next.revision;
          store.setArbourVision(next);
        },
        onFacilitatorRuleCall: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if (playerAuthorityKey(store.me) !== listenerAuthorityKey) return;
          if (
            !next ||
            store.me?.role !== 'player' ||
            next.audience !== 'selected-player' ||
            next.recipientUid !== store.me.uid
          ) {
            store.setFacilitatorRuleCall(null);
            return;
          }
          store.setFacilitatorRuleCall(next);
        },
        onRoleBrief: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if (!next) {
            pendingRoleBrief = null;
            store.setRoleBrief(null);
            return;
          }
          if (store.me?.uid !== next.assignmentUid || store.me.replacementStatus != null) {
            pendingRoleBrief = null;
            store.setRoleBrief(null);
            return;
          }
          if (
            store.me.replacementRoleId === next.roleId || store.me.assignedRoleId === next.roleId ||
            pressHolderBriefRoleId(store.me) === next.roleId
          ) {
            pendingRoleBrief = null;
            store.setRoleBrief(next);
            return;
          }
          // Firestore can deliver the new private document before the player
          // projection that authorizes it. Hold the own-UID record until the
          // matching assignment arrives, while removing any former brief.
          pendingRoleBrief = next;
          store.setRoleBrief(null, true);
        },
        onAwayMissionHandPointers: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if ((store.me && store.me.uid !== playerUid) || store.me?.role === 'gm') {
            store.setAwayMissionHandPointers([]);
            store.setAwayMissionHandPointer(null);
            store.setAwayMissionHands([]);
            store.setAwayMissionHand(null);
            return;
          }
          store.setAwayMissionHandPointers(next);
        },
        onAwayMissionHands: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if ((store.me && store.me.uid !== playerUid) || store.me?.role === 'gm' ||
              next.some((hand) => !store.awayMissionHandPointers.some((pointer) => pointer.handId === hand.handId))) {
            store.setAwayMissionHands([]);
            store.setAwayMissionHand(null);
            return;
          }
          store.setAwayMissionHands(next);
        },
        onGmAwayMissionHandPointers: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          store.setGmAwayMissionHandPointers(store.me?.role === 'gm' ? next : []);
        },
        onCommissarPurgeAuthority: (next: CommissarPurgeAuthority | null) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          if (!next) {
            store.setCommissarPurgeAuthority(null);
            return;
          }
          // Firestore can deliver the old private document after a role
          // transition. Recheck the live player projection before accepting
          // it so a revoked captain or Commissar cannot rehydrate stale data.
          if (commissarPurgeAuthorityIsCurrent(next, store.session, store.me)) {
            store.setCommissarPurgeAuthority(next);
          }
        },
        onSetupReceipt: (next) => {
          if (!callbackCurrent()) return;
          const store = useSessionStore.getState();
          // A denied GM query can report through the still-mounted session
          // listener after demotion. Never retain or rehydrate that private
          // receipt unless the current player projection is still a GM.
          if (store.me?.role !== 'gm') {
            store.setGmSetupReceipt(null);
            return;
          }
          store.setGmSetupReceipt(next);
        },
        onError: (failure) => {
          if (!callbackCurrent()) return;
          // The first refusal of the own brief is no lost connection; the
          // brief listener has already cleared the brief (#666).
          if (failure === 'expected-refusal') return;
          commit(reconcile({ type: 'listener-error' }));
          // Only a denied listener is the server answering (#666 BF1); a
          // member read that gave up, for one, is not.
          if (failure === 'denied') reportServerReachability(true);
        },
      };
    },
    dispose: () => {
      pendingRoleBrief = null;
      clearLoyaltyCensus();
      clearWolfCultIntelligence();
      pendingArbourVision = null;
      arbourVisionBlocked = true;
      useSessionStore.getState().setArbourVision(null);
      useSessionStore.getState().setFacilitatorRuleCall(null);
      unsubscribeAuthorityFreshness();
    },
  };
}
