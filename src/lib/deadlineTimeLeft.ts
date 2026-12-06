import type { TurnTimerPause } from '@/types/game';

/** The text shown once the deadline has passed: the client claims no outcome the server decides. */
export const DEADLINE_REACHED_TEXT = 'deadline reached, awaiting the server';

/** A server-written instant and the device clock reading when it arrived. */
export type ServerTimeReference = Readonly<{ serverTime: string; receivedAtMs: number }>;

/**
 * A shared-clock hold, as the deadline readout sees it. `pausedAt` is the hold record's
 * server-written start; `windowEndsAt` is the open window's end the hold froze. Both are optional:
 * without them the readout only names the hold.
 */
export type DeadlineHold = Readonly<{
  reason?: TurnTimerPause['reason'];
  pausedAt?: string;
  windowEndsAt?: string;
}>;

function holdName(hold: DeadlineHold): string {
  if (hold.reason === 'empty-session') return 'session hold';
  if (hold.reason === 'turn-interstitial') return 'cycle briefing hold';
  return 'emergency hold';
}

function minutesLeft(remainingMs: number): string {
  const minutes = Math.floor(remainingMs / 60_000);
  // A no-break space keeps the number and its unit on one line at narrow widths and large text.
  return minutes < 1 ? 'under a minute left' : `${minutes}\u00a0min left`;
}

/**
 * The time left that a hold froze, only where it is exact (617-A1, 0.5.99 extension): the hold
 * froze this very deadline (the open window's end equals it) and began before it. The server moves
 * both by the same held time when it resumes, so the gap between them is what will be left then.
 */
function frozenRemainingMs(deadlineMs: number, hold: DeadlineHold): number | undefined {
  if (hold.pausedAt === undefined || hold.windowEndsAt === undefined) return undefined;
  const pausedMs = Date.parse(hold.pausedAt);
  const windowEndsMs = Date.parse(hold.windowEndsAt);
  if (!Number.isFinite(pausedMs) || windowEndsMs !== deadlineMs || pausedMs >= deadlineMs) return undefined;
  return deadlineMs - pausedMs;
}

/**
 * How long is left before a Wolf attack deadline, in words (ticket 617). Whole minutes round down,
 * so the readout never promises time the player does not have. While the shared clock is held it
 * names the hold, beside the time left frozen at the hold's start where the hold record makes that
 * exact; it never counts during a hold, because the server moves the deadline when the hold ends.
 */
export function deadlineTimeLeft(
  deadlineAt: string,
  nowMs: number,
  hold?: DeadlineHold,
): string | undefined {
  const deadlineMs = Date.parse(deadlineAt);
  if (!Number.isFinite(deadlineMs)) return undefined;
  if (hold) {
    const frozen = frozenRemainingMs(deadlineMs, hold);
    return frozen === undefined ? holdName(hold) : `${minutesLeft(frozen)} // ${holdName(hold)}`;
  }
  const remainingMs = deadlineMs - nowMs;
  if (remainingMs <= 0) return DEADLINE_REACHED_TEXT;
  return minutesLeft(remainingMs);
}

/**
 * The client holds no server clock offset. A server-written instant is still a floor: the server's
 * clock had reached it before this device received it. So a device clock that runs behind is raised
 * to that floor plus the time elapsed since; a device clock that runs ahead is kept, which only
 * shortens the time shown.
 */
export function serverNowAtLeast(localNowMs: number, reference?: ServerTimeReference): number {
  if (!reference) return localNowMs;
  const serverMs = Date.parse(reference.serverTime);
  if (!Number.isFinite(serverMs)) return localNowMs;
  return Math.max(localNowMs, serverMs + (localNowMs - reference.receivedAtMs));
}

/**
 * A server-written time as an ISO instant: a Firestore Timestamp (anything with `toMillis`) or an
 * ISO string. The facilitator's attack state has no server time, so the session root's
 * `updatedAt` is its reference.
 */
export function serverInstantFrom(value: unknown): string | undefined {
  let ms = Number.NaN;
  if (typeof value === 'string') ms = Date.parse(value);
  else if (typeof value === 'object' && value !== null && 'toMillis' in value && typeof value.toMillis === 'function') {
    const millis: unknown = value.toMillis();
    if (typeof millis === 'number') ms = millis;
  }
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}
