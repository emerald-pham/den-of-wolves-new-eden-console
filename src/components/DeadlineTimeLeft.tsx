import { useCallback, useEffect, useState } from 'react';
import { DEADLINE_REACHED_TEXT, deadlineTimeLeft, serverNowAtLeast, type ServerTimeReference } from '@/lib/deadlineTimeLeft';
import { phaseForSession } from '@/lib/turnPhase';
import { useSessionStore } from '@/store/useSessionStore';
import type { TurnTimerPause } from '@/types/game';

type HoldReason = NonNullable<TurnTimerPause['reason']> | 'emergency';

/**
 * The time left before a Wolf attack deadline, as text that follows the clock (ticket 617).
 *
 * - It reads the clock every second but re-renders only when the words change, and it adds no
 *   motion, so reduced motion needs nothing different.
 * - It is never a live region: a screen reader reads the current value when it reaches the line.
 * - When a hidden tab becomes visible it reads the clock at once, so a throttled timer cannot
 *   leave it behind; the text always comes from the clock, never from counted ticks.
 * - It stops at the deadline, while the shared clock is held, and on unmount. During a hold it shows
 *   the time left frozen at the hold's start where that is exact, and otherwise names the hold.
 */
function useDeadlineTimeLeft(deadlineAt: string, serverTime?: string): string | undefined {
  const holdReason = useSessionStore((state): HoldReason | null => {
    const pause = phaseForSession(state.session)?.timerPause;
    return pause ? pause.reason ?? 'emergency' : null;
  });
  // The hold record's server-written start and the open window's end it froze (617-A1, 0.5.99).
  const holdPausedAt = useSessionStore((state) => phaseForSession(state.session)?.timerPause?.pausedAt);
  const heldWindowEndsAt = useSessionStore((state) => {
    const phase = phaseForSession(state.session);
    return phase?.timerPause ? phase.openAirspaceEndsAt : undefined;
  });
  const [reference, setReference] = useState<ServerTimeReference | undefined>(() =>
    serverTime ? { serverTime, receivedAtMs: Date.now() } : undefined);
  useEffect(() => {
    setReference((current) => current?.serverTime === serverTime ? current
      : serverTime ? { serverTime, receivedAtMs: Date.now() } : undefined);
  }, [serverTime]);
  const read = useCallback(() => deadlineTimeLeft(
    deadlineAt,
    serverNowAtLeast(Date.now(), reference),
    holdReason === null ? undefined : {
      ...(holdReason === 'emergency' ? {} : { reason: holdReason }),
      ...(typeof holdPausedAt === 'string' ? { pausedAt: holdPausedAt } : {}),
      ...(heldWindowEndsAt === undefined ? {} : { windowEndsAt: heldWindowEndsAt }),
    },
  ), [deadlineAt, reference, holdReason, holdPausedAt, heldWindowEndsAt]);
  const [text, setText] = useState(read);

  useEffect(() => {
    let timer: number | undefined;
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };
    const update = () => {
      const next = read();
      setText(next);
      if (next === undefined || next === DEADLINE_REACHED_TEXT || holdReason !== null) stop();
    };
    timer = window.setInterval(update, 1_000);
    update();
    const onVisibility = () => { if (document.visibilityState !== 'hidden') update(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [read, holdReason]);

  return text;
}

/** " // 2 min left" after a deadline's clock time; nothing when the deadline cannot be read. */
export function DeadlineTimeLeft({ deadlineAt, serverTime }: Readonly<{ deadlineAt: string; serverTime?: string | undefined }>) {
  const text = useDeadlineTimeLeft(deadlineAt, serverTime);
  return text === undefined ? null : <>{' // '}<span className="deadline-time-left">{text}</span></>;
}
