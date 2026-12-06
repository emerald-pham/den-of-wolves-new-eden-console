import type { TurnTimerPause } from '@/types/game';

/** The text shown once the deadline has passed: the client claims no outcome the server decides. */
export const DEADLINE_REACHED_TEXT = 'deadline reached, awaiting the server';

/** A server-written instant and the device clock reading when it arrived. */
export type ServerTimeReference = Readonly<{ serverTime: string; receivedAtMs: number }>;

/**
 * How long is left before a Wolf attack deadline, in words (ticket 617). Whole minutes round down,
 * so the readout never promises time the player does not have. While the shared clock is held it
 * names the hold instead of counting, because the server moves the deadline when the hold ends.
 */
export function deadlineTimeLeft(
  deadlineAt: string,
  nowMs: number,
  hold?: Pick<TurnTimerPause, 'reason'>,
): string | undefined {
  const deadlineMs = Date.parse(deadlineAt);
  if (!Number.isFinite(deadlineMs)) return undefined;
  if (hold) {
    if (hold.reason === 'empty-session') return 'session hold';
    if (hold.reason === 'turn-interstitial') return 'cycle briefing hold';
    return 'emergency hold';
  }
  const remainingMs = deadlineMs - nowMs;
  if (remainingMs <= 0) return DEADLINE_REACHED_TEXT;
  const minutes = Math.floor(remainingMs / 60_000);
  // A no-break space keeps the number and its unit on one line at narrow widths and large text.
  return minutes < 1 ? 'under a minute left' : `${minutes}\u00a0min left`;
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
