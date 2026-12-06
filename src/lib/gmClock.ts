import { phaseForSession } from './turnPhase';
import { sessionServerNow } from './useServerClock';
import type { GameSession } from '@/types/game';

const MAINTENANCE_OVERDUE_MS = 5 * 60_000;
const MINUTE_MS = 60_000;

type GmClockSession = Pick<GameSession, 'currentTurn' | 'turnPhase' | 'maintenanceCycles'>;

function earlier(left: number | undefined, right: number): number {
  return left === undefined ? right : Math.min(left, right);
}

/**
 * Returns the next instant that can visibly change the GM turn or maintenance
 * instruments. Keeping this event-driven prevents a second-by-second redraw
 * of the complete GM workspace while preserving exact deadline behavior.
 */
export function nextGmClockUpdate(
  session: GmClockSession | null | undefined,
  now = sessionServerNow(),
  additionalUpdates: readonly number[] = [],
): number | undefined {
  let next: number | undefined;
  const phase = phaseForSession(session);
  const phaseEndsAt = phase?.timerPause
    ? Number.NaN
    : Date.parse(phase?.openAirspaceEndsAt ?? '');
  if (Number.isFinite(phaseEndsAt) && phaseEndsAt > now) {
    next = phaseEndsAt;
  }

  for (const cycle of Object.values(session?.maintenanceCycles ?? {})) {
    if (cycle.step === 0 || !cycle.startedAt) continue;
    const startedAt = Date.parse(cycle.startedAt);
    if (!Number.isFinite(startedAt)) continue;
    const overdueAt = startedAt + MAINTENANCE_OVERDUE_MS;
    const nextMaintenanceMinute = now < overdueAt
      ? overdueAt
      : startedAt + (Math.floor((now - startedAt) / MINUTE_MS) + 1) * MINUTE_MS;
    next = earlier(next, nextMaintenanceMinute);
  }

  for (const updateAt of additionalUpdates) {
    if (Number.isFinite(updateAt) && updateAt > now) next = earlier(next, updateAt);
  }

  return next;
}
