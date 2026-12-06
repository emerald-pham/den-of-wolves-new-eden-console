import { useEffect, useMemo, useState } from 'react';
import type { AirspaceWindow, TurnPhase } from '@/types/game';
import { turnPhaseState } from './turnPhase';
import { useSessionServerClock } from './useServerClock';

/**
 * #617 round 4: the client mirror of the server's `phaseWindowDeadlinePassed` (#679,
 * `functions/src/turnZero.ts`). A console disables an action the server would refuse as late,
 * and says why beside it. The server still decides: this only stops an honest request earlier.
 *
 * A hold does not count as late: its time left is kept and resume moves the deadline. A hold in
 * the Coordination window means Team time had already ended. A phase clock that is missing or
 * cannot be read counts as passed (fail closed), as on the server.
 */
export function phaseWindowDeadlinePassed(turnPhase: unknown, window: AirspaceWindow, now: number): boolean {
  const phase = turnPhaseState(turnPhase);
  if (!phase) return true;
  if (phase.timerPause) {
    if (phase.timerPause.window === window) return !(phase.timerPause.remainingMs > 0);
    return window === 'restricted';
  }
  return !(now < windowDeadline(phase, window));
}

/**
 * #679 round 7: whether lifted Coordination still takes a new timed console request at `now`, as
 * the server's timed callables decide it: a hold with time left keeps it open, past the original
 * deadline too; a hold with none left, a passed deadline or an unreadable clock closes it.
 */
export function liftedCoordinationOpen(turnPhase: unknown, now: number): boolean {
  const phase = turnPhaseState(turnPhase);
  return phase?.airspace.state === 'lifted' && !phaseWindowDeadlinePassed(phase, 'open', now);
}

/** The longest delay a browser or Node timer keeps (2^31 - 1 ms, about 24.8 days). */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function windowDeadline(phase: TurnPhase, window: AirspaceWindow): number {
  return Date.parse(window === 'restricted' ? phase.teamPhaseEndsAt : phase.openAirspaceEndsAt);
}

/** The text beside a control whose window has closed, worded as the server's refusal is. */
export function phaseWindowClosedNotice(window: AirspaceWindow, subject: string): string {
  return window === 'restricted'
    ? `Team Time ended // ${subject} only available during Team Phase. Wait for the next cycle.`
    : `Coordination window closed // ${subject} only available during Coordination Phase. Wait for the next cycle.`;
}

/**
 * Whether `window` has closed for this console, on the session's server-time floor (617-A1). It
 * updates itself at the deadline. Where the gate does not apply (`applies` false, such as a
 * facilitator control the server does not time), it is always open.
 */
export function usePhaseWindowClosed(turnPhase: unknown, window: AirspaceWindow, applies = true): boolean {
  const serverNow = useSessionServerClock();
  const phase = useMemo(() => turnPhaseState(turnPhase), [turnPhase]);
  const [deadlineChecks, setDeadlineChecks] = useState(0);
  useEffect(() => {
    if (!applies || !phase || phase.timerPause) return undefined;
    const remainingMs = windowDeadline(phase, window) - serverNow();
    if (!(remainingMs > 0)) return undefined;
    // A delay above the 32-bit timer limit fires at once, so a far deadline is checked again at the cap.
    const timer = globalThis.setTimeout(() => setDeadlineChecks((count) => count + 1),
      Math.min(remainingMs, MAX_TIMER_DELAY_MS));
    return () => globalThis.clearTimeout(timer);
  }, [applies, phase, window, serverNow, deadlineChecks]);
  return applies && phaseWindowDeadlinePassed(phase, window, serverNow());
}
