/**
 * Store wiring for session reconciliation: the one place the client session
 * is written.
 *
 * The live listener reconciles its events in `sessionListener.ts` with the
 * buffers it carries, then writes the result here. Command results, outbox
 * replays, feature replies and join or resume results reach the session
 * through `dispatchSessionEvent`. Those events never read the listener's
 * buffers: the listener reconciles its next event against the session
 * written here, and a resume restarts the listener with fresh buffers
 * (`setIdentity` advances the identity hydration revision the app shell
 * keys its listener on).
 *
 * Of the reconciliation's signals, `dispatchSessionEvent` forwards only
 * `identity`. The listener-only signals (connection, freshness, Voyage 33
 * movement, lost freshness or GM authority) never arise from these events.
 */
import {
  initialClientSessionState,
  reconcileSession,
  type SessionReconciliationContext,
  type SessionReconciliationEvent,
} from '@/lib/sessionReconciliation';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';

/** Events that reach the session from outside the live listener. */
export type SessionReplyEvent = Extract<SessionReconciliationEvent, {
  readonly type: 'command-result' | 'feature-reply' | 'resume-result' | 'station-authority-lost';
}>;

type StoreState = ReturnType<typeof useSessionStore.getState>;

/**
 * The store facts an event is reconciled against, for the session, player and
 * GM claim it is judged for: the listener's own, or the shown ones for a reply.
 */
export function reconciliationContext(
  state: StoreState,
  identity: Pick<SessionReconciliationContext, 'sessionId' | 'playerUid' | 'gmInstanceId'>,
): SessionReconciliationContext {
  return {
    ...identity,
    me: state.me,
    gmInstance: state.gmInstance,
    connection: state.connection,
    sessionSnapshotFreshness: state.sessionSnapshotFreshness,
  };
}

/**
 * Write a reconciled session. With `identity`, the store re-hydrates that
 * player's identity-scoped projections in the same update.
 */
export function writeReconciledSession(
  from: GameSession | null,
  session: GameSession | null,
  identity?: Player,
): void {
  const store = useSessionStore.getState();
  if (identity && session) store.setIdentity(session, identity);
  else if (session !== from) store.setSession(session);
}

/**
 * Reconcile one reply event against the store's current session and write the
 * result. A `resume-result` replaces the session outright, so its caller must
 * first have passed the reply through `acceptCallableSessionAuthority`.
 *
 * A `command-result` or `feature-reply` is dropped when its `basis` is no
 * longer the shown session. Callers read `basis` after the callable returns,
 * so that drop is only a backstop: a snapshot that landed during the call is
 * kept off the session by the caller's authority checkpoint
 * (`isCurrentSessionAuthority`), checked before dispatching. Capturing
 * `basis` before the call is tracked on #461.
 */
export function dispatchSessionEvent(event: SessionReplyEvent): void {
  const state = useSessionStore.getState();
  const from = state.session;
  const { next, signals } = reconcileSession(initialClientSessionState(from), event, reconciliationContext(state, {
    sessionId: from?.id ?? '',
    playerUid: state.me?.uid ?? '',
    gmInstanceId: state.gmInstance?.id,
  }));
  writeReconciledSession(from, next.session, signals.identity);
}

/**
 * Dispatch a command result that patches `basis`. The reply is `basis` with
 * `patch` spread over it, so the session the reply names and the session it
 * was built from are always the same one.
 */
export function dispatchSessionPatch(basis: GameSession | null, patch: Partial<GameSession>): void {
  if (!basis) return;
  dispatchSessionEvent({ type: 'command-result', basis, session: { ...basis, ...patch } });
}
