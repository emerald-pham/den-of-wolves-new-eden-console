import type { GameSession } from '@/types/game';
import { turnLimitForSession, turnStateForPhaseContext } from './turnPhase';
import {
  LEGAL_LIFECYCLE_TRANSITIONS,
  type LifecyclePhase,
} from '../../functions/src/lifecycle';

export type SessionLifecycleCursor = {
  readonly currentTurn: number;
  readonly phase?: LifecyclePhase;
  readonly airspaceState?: 0 | 1;
  /** Canonical current-cycle phase revision, including attack closure/reopening. */
  readonly phaseRevision?: number;
};

/** Session timestamp compared at the ISO millisecond precision of callable replies. */
export type ServerAuthorityCursor = {
  readonly seconds: number;
  readonly nanoseconds: number;
};

/**
 * Subscription-independent authority for session snapshots. App route effects
 * may briefly tear down and recreate listeners without surrendering the newest
 * server lifecycle cursor to a delayed cache callback.
 */
export interface SessionSnapshotAuthority {
  hasServerSessionAuthority: boolean;
  /** Increments when an accepted server snapshot advances session authority. */
  authorityVersion?: number;
  latestSessionLifecycle?: SessionLifecycleCursor;
  latestServerAuthorityCursor?: ServerAuthorityCursor;
  /** Stable content identity used to distinguish metadata-only reconnects from unversioned writes. */
  latestServerSessionFingerprint?: string;
  /**
   * The member actor (group, role, assignment, console, seat) whose member
   * read a listener for this identity last confirmed (#666). A listener the
   * App restarts after a resume keeps the session live for that same actor
   * while its own first read is in flight. A different actor, a revoked one,
   * or any facilitator listener for this identity clears it.
   */
  confirmedMemberActor?: string | undefined;
}

export function createSessionSnapshotAuthority(): SessionSnapshotAuthority {
  return { hasServerSessionAuthority: false, authorityVersion: 0 };
}

export function sessionSnapshotAuthorityVersion(
  authority: SessionSnapshotAuthority,
): number {
  return authority.authorityVersion ?? 0;
}

const sessionSnapshotAuthorities = new Map<string, SessionSnapshotAuthority>();

/** One authority object shared by callable hydration and every listener for an identity. */
export function sessionSnapshotAuthorityFor(
  sessionId: string,
  uid: string,
): SessionSnapshotAuthority {
  const key = JSON.stringify([sessionId, uid]);
  const existing = sessionSnapshotAuthorities.get(key);
  if (existing) return existing;
  const authority = createSessionSnapshotAuthority();
  sessionSnapshotAuthorities.set(key, authority);
  return authority;
}

function cursorFromMillis(value: unknown): ServerAuthorityCursor | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const seconds = Math.floor(value / 1_000);
  const nanoseconds = Math.round((value - seconds * 1_000) * 1_000_000);
  if (!Number.isSafeInteger(seconds) || nanoseconds < 0 || nanoseconds >= 1_000_000_000) {
    return undefined;
  }
  return { seconds, nanoseconds };
}

function timestampFieldsCursor(value: Readonly<Record<string, unknown>>): ServerAuthorityCursor | undefined {
  const seconds = value.seconds ?? value._seconds;
  const nanoseconds = value.nanoseconds ?? value._nanoseconds;
  if (
    typeof seconds !== 'number' || !Number.isSafeInteger(seconds) ||
    typeof nanoseconds !== 'number' || !Number.isSafeInteger(nanoseconds) ||
    nanoseconds < 0 || nanoseconds >= 1_000_000_000
  ) return undefined;
  return { seconds, nanoseconds };
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableSerialize(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function sessionFingerprint(session: GameSession): string {
  // The hydration boundary synthesizes wall-clock timestamps for legacy docs
  // without createdAt/updatedAt. They are not session-content changes and
  // must not defeat duplicate-payload suppression after reconnect.
  const projection = Object.fromEntries(
    Object.entries(session).filter(([key]) => key !== 'createdAt' && key !== 'updatedAt'),
  );
  return stableSerialize(projection);
}

export function hasSameServerSessionProjection(
  authority: SessionSnapshotAuthority,
  session: GameSession,
): boolean {
  return authority.latestServerSessionFingerprint === sessionFingerprint(session);
}

export function trustedTimestampCursor(value: unknown): ServerAuthorityCursor | undefined {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return cursorFromMillis(parsed);
  }
  if (value instanceof Date) return cursorFromMillis(value.getTime());
  if (typeof value !== 'object' || value === null) return undefined;
  const timestamp = value as Readonly<Record<string, unknown>> & {
    readonly toMillis?: unknown;
    readonly toDate?: unknown;
  };
  const fieldCursor = timestampFieldsCursor(timestamp);
  if (fieldCursor) return fieldCursor;
  if (typeof timestamp.toMillis === 'function') {
    const millis = timestamp.toMillis();
    return cursorFromMillis(millis);
  }
  if (typeof timestamp.toDate === 'function') {
    const date = timestamp.toDate();
    return date instanceof Date ? cursorFromMillis(date.getTime()) : undefined;
  }
  return undefined;
}

/** Callable session projections encode updatedAt as ISO milliseconds. */
export function comparableSessionCursor(value: unknown): ServerAuthorityCursor | undefined {
  const cursor = trustedTimestampCursor(value);
  if (!cursor) return undefined;
  return {
    seconds: cursor.seconds,
    nanoseconds: Math.floor(cursor.nanoseconds / 1_000_000) * 1_000_000,
  };
}

const ACTIONABLE_LIFECYCLE_PHASES: readonly LifecyclePhase[] = [
  'lobby', 'casting', 'briefing', 'active',
];

function lifecyclePhase(value: unknown): value is LifecyclePhase {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(
    LEGAL_LIFECYCLE_TRANSITIONS,
    value,
  );
}

function compareServerAuthorityCursors(
  left: ServerAuthorityCursor,
  right: ServerAuthorityCursor,
): number {
  return left.seconds === right.seconds
    ? left.nanoseconds - right.nanoseconds
    : left.seconds - right.seconds;
}

function acceptsServerAuthorityCursor(
  hasServerSessionAuthority: boolean,
  previous: ServerAuthorityCursor | undefined,
  next: ServerAuthorityCursor | undefined,
  allowEqual = false,
  allowUnversioned = false,
): boolean {
  // Preserve one intentional legacy hydration. By default, an established
  // server authority requires a newer cursor. Callers may allow an equal or
  // missing cursor only after verifying that an authoritative server payload
  // actually changed; session lifecycle checks still apply before acceptance.
  if (!hasServerSessionAuthority) return true;
  if (next === undefined) return allowUnversioned;
  if (previous === undefined) return true;
  const order = compareServerAuthorityCursors(next, previous);
  return allowEqual ? order >= 0 : order > 0;
}

function canReachLifecyclePhase(
  from: LifecyclePhase,
  target: LifecyclePhase,
  visited = new Set<LifecyclePhase>(),
): boolean {
  if (from === target) return true;
  if (visited.has(from)) return false;
  visited.add(from);
  return LEGAL_LIFECYCLE_TRANSITIONS[from].some((next) =>
    canReachLifecyclePhase(next, target, new Set(visited)));
}

function canReachActionableLifecyclePhase(
  phase: LifecyclePhase,
  visited = new Set<LifecyclePhase>(),
): boolean {
  if (ACTIONABLE_LIFECYCLE_PHASES.includes(phase)) return true;
  if (visited.has(phase)) return false;
  visited.add(phase);
  return LEGAL_LIFECYCLE_TRANSITIONS[phase].some((next) =>
    canReachActionableLifecyclePhase(next, new Set(visited)));
}

function isNonReopenableLifecyclePhase(phase: LifecyclePhase): boolean {
  return !canReachActionableLifecyclePhase(phase);
}

function sessionLifecycleCursor(
  session: GameSession,
  previous: SessionLifecycleCursor | undefined,
): SessionLifecycleCursor {
  const storedTurn = session.currentTurn;
  const currentTurn = typeof storedTurn === 'number' && Number.isSafeInteger(storedTurn) && storedTurn >= 0
    ? storedTurn
    : previous?.currentTurn ?? 1;
  const phase = lifecyclePhase(session.phase) ? session.phase : previous?.phase;
  const turnPhase = session.turnPhase?.turn === currentTurn ? session.turnPhase : undefined;
  const airspaceState = phase === 'active'
    ? turnPhase?.airspace.state === 'lifted'
      ? 1 as const
      : turnPhase?.airspace.state === 'restricted'
        ? 0 as const
        : previous !== undefined && previous.currentTurn === currentTurn && previous.phase === 'active'
          ? previous.airspaceState
          : undefined
    : undefined;
  const turnState = phase === 'active'
    ? turnStateForPhaseContext(session.turnState, turnPhase, currentTurn, turnLimitForSession(session))
    : undefined;
  const phaseRevision = turnState?.phaseRevision ??
    (previous?.currentTurn === currentTurn && previous.phase === phase ? previous.phaseRevision : undefined);
  return {
    currentTurn,
    ...(phase ? { phase } : {}),
    ...(airspaceState === undefined ? {} : { airspaceState }),
    ...(phaseRevision === undefined ? {} : { phaseRevision }),
  };
}

/**
 * Firestore may deliver cached snapshots after a newer server snapshot. Keep
 * the server lifecycle monotonic while allowing equal-window data changes to
 * reach the store. Ordering is based only on authoritative turn/phase fields.
 */
function acceptsSessionLifecycleSnapshot(
  previous: SessionLifecycleCursor | undefined,
  next: SessionLifecycleCursor,
  confirmedCurrentRead = false,
): boolean {
  if (!previous) return true;

  // Terminal outcomes and debrief/closed states can never reopen an action
  // window, even if a delayed snapshot reports a larger (legacy) turn value.
  if (previous.phase && next.phase &&
      isNonReopenableLifecyclePhase(previous.phase) &&
      ACTIONABLE_LIFECYCLE_PHASES.includes(next.phase)) {
    return false;
  }
  if (next.currentTurn < previous.currentTurn) return false;
  // A read the server answered after the accepted snapshot is current by
  // construction, so a lower same-cycle revision or airspace in it is the
  // server's own state (a clock moved without its turn entity, #623 S13), not a
  // delayed snapshot. Accept it rather than refusing every snapshot until the
  // cycle ends; the cycle and the phase-transition rules still apply.
  const sameCycleOrderApplies = !confirmedCurrentRead;
  if (sameCycleOrderApplies && next.currentTurn === previous.currentTurn && previous.phaseRevision !== undefined &&
      next.phaseRevision !== undefined && next.phaseRevision < previous.phaseRevision) return false;

  if (previous.phase && next.phase && previous.phase !== next.phase) {
    const directTransition = LEGAL_LIFECYCLE_TRANSITIONS[previous.phase].includes(next.phase);
    if (isNonReopenableLifecyclePhase(previous.phase) && !directTransition) return false;
    if (isNonReopenableLifecyclePhase(next.phase) && !directTransition) return false;

    // A one-way path from the incoming phase back to the accepted phase means
    // this is an older lifecycle snapshot. Cyclic setup edges remain valid.
    if (
      canReachLifecyclePhase(next.phase, previous.phase) &&
      !canReachLifecyclePhase(previous.phase, next.phase)
    ) return false;
  }

  // A real attack closes already-open airspace in the same cycle and advances
  // the canonical phase revision. Legacy/malformed clocks still cannot reopen
  // an earlier Team projection solely because their timestamp changed.
  if (
    sameCycleOrderApplies && next.currentTurn === previous.currentTurn &&
    previous.phase === 'active' && next.phase === 'active' &&
    previous.airspaceState !== undefined && next.airspaceState !== undefined &&
    next.airspaceState < previous.airspaceState &&
    !(previous.phaseRevision !== undefined && next.phaseRevision !== undefined &&
      next.phaseRevision > previous.phaseRevision)
  ) return false;

  return true;
}

/**
 * Accept a session payload while preserving lifecycle monotonicity.
 * `confirmedCurrentRead` marks a server read that began after the last accepted
 * payload (the member feed's serialized read or a listener confirmation read).
 */
export function acceptServerSessionAuthority(
  authority: SessionSnapshotAuthority,
  session: GameSession,
  cursor: ServerAuthorityCursor | undefined,
  allowEqualCursor = false,
  allowUnversioned = false,
  confirmedCurrentRead = false,
): boolean {
  if (!acceptsServerAuthorityCursor(
    authority.hasServerSessionAuthority,
    authority.latestServerAuthorityCursor,
    cursor,
    allowEqualCursor,
    allowUnversioned,
  )) return false;
  const nextLifecycle = sessionLifecycleCursor(session, authority.latestSessionLifecycle);
  if (!acceptsSessionLifecycleSnapshot(authority.latestSessionLifecycle, nextLifecycle, confirmedCurrentRead)) return false;
  authority.hasServerSessionAuthority = true;
  authority.authorityVersion = sessionSnapshotAuthorityVersion(authority) + 1;
  authority.latestSessionLifecycle = nextLifecycle;
  authority.latestServerSessionFingerprint = sessionFingerprint(session);
  if (cursor !== undefined) authority.latestServerAuthorityCursor = cursor;
  return true;
}

/** Reconcile a fresh join/resume result with the same authority used by listeners. */
export function acceptCallableSessionAuthority(session: GameSession, uid: string): boolean {
  return acceptServerSessionAuthority(
    sessionSnapshotAuthorityFor(session.id, uid),
    session,
    comparableSessionCursor(session.updatedAt),
    true,
  );
}
