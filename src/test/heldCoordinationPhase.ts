import type { TurnPhase } from '@/types/game';

/**
 * #679 round 7: a lifted Coordination phase held by the timer. Its original deadline passed a
 * minute ago, but the hold keeps `remainingMs` of the window, so the server still takes a new
 * timed console request while that is above zero and refuses it once it is zero.
 */
export function heldCoordinationPhase(turn: number, remainingMs: number, now = Date.now()): TurnPhase {
  return {
    turn,
    teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
    openAirspaceEndsAt: new Date(now - 60_000).toISOString(),
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    timerPause: { window: 'open', remainingMs, pausedAt: new Date(now - 360_000).toISOString() },
  };
}
