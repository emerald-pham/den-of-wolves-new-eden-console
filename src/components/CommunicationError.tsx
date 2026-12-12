import { useEffect, useState } from 'react';
import CicNotice from '@/components/CicNotice';
import { selectHasLiveServerSnapshot, useSessionStore } from '@/store/useSessionStore';
import {
  commandErrorForDisplay,
  QUEUED_COMMAND_AFTER_CHANGE_NOT_COMPLETED,
  QUEUED_COMMAND_NOT_COMPLETED,
} from '@/lib/commandErrors';

const NOTICE_MS = 6_000;

/** "1 second", "2 seconds" (review N6). */
const seconds = (count: number): string => `${count} ${count === 1 ? 'second' : 'seconds'}`;

function reference(code: string): string {
  if (code === 'Wolf Intercepted Request Timeout') return 'WCI-TIMEOUT-15000';
  return `WCI-${code.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toUpperCase()}`;
}

export default function CommunicationError() {
  const error = useSessionStore((state) => state.communicationError);
  const clear = useSessionStore((state) => state.setCommunicationError);
  const liveView = useSessionStore(selectHasLiveServerSnapshot);
  // A resume wait carries the server's retry time (#692): its line counts down to it each second.
  const retryAt = error && commandErrorForDisplay(error).reconnectsAutomatically ? error.retryAt : undefined;
  // The reselect instruction stays up through a resume wait, so on a view that is not live it says how long the wait
  // has left, from the store's hold for this session and member (N8, 692-A2). Closed history the server returned owes
  // no resume (review N10).
  const reselectRetryAt = useSessionStore((state) => {
    const hold = state.resumeRateLimitHold;
    return state.communicationError?.kind === 'station-selection-required' && !selectHasLiveServerSnapshot(state) &&
      hold !== null && hold.sessionId === state.session?.id && hold.uid === state.me?.uid &&
      !(state.session?.phase === 'closed' && state.sessionSnapshotFreshness === 'server')
      ? hold.retryAtMs : undefined;
  });
  const countdownTo = retryAt ?? reselectRetryAt;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const retryAt = countdownTo;
    if (retryAt === undefined) return;
    setNow(Date.now());
    let timer = 0;
    // Each tick lands where the remaining whole seconds change, so the line never lags the retry time.
    const tick = () => {
      const left = retryAt - Date.now();
      setNow(Date.now());
      if (left > 0) timer = window.setTimeout(tick, left % 1_000 || 1_000);
    };
    timer = window.setTimeout(tick, (retryAt - Date.now()) % 1_000 || 1_000);
    return () => window.clearTimeout(timer);
  }, [countdownTo]);

  useEffect(() => {
    if (!error || error.kind === 'station-selection-required') return;
    // The resume wait stays up until its retry time passes, when the app sends the reclaiming resume; recovery may
    // clear it sooner (#692). Only that notice: a command's rate-limit notice is set once and keeps the usual life
    // (review R2).
    const display = commandErrorForDisplay(error);
    const life = !display.reconnectsAutomatically ? NOTICE_MS
      : error.retryAt !== undefined ? error.retryAt - Date.now()
        : Math.max(NOTICE_MS, (display.retryAfterSeconds ?? 0) * 1_000);
    // Only this notice: a newer one raised before this effect's cleanup runs stays up (review B5).
    const timer = window.setTimeout(() => {
      if (useSessionStore.getState().communicationError === error) clear(null);
    }, life);
    return () => window.clearTimeout(timer);
  }, [clear, error]);

  if (!error) return null;
  const display = commandErrorForDisplay(error);
  const timeout = display.code === 'Wolf Intercepted Request Timeout';
  const waitSeconds = retryAt === undefined ? display.retryAfterSeconds
    : Math.max(1, Math.ceil((retryAt - now) / 1_000));

  return (
    <CicNotice
      role="alert"
      tone="alert"
      heading={<>Error — {timeout ? display.code : `Wolf Communications Interception Code: ${display.code}`}</>}
      dismissLabel="Dismiss error"
      onDismiss={() => clear(null)}
      reserveSpace={error.kind === 'station-selection-required'}
    >
      <span>{display.message}</span>
      {reselectRetryAt !== undefined && reselectRetryAt > now && (
        <span>Reconnecting in about {seconds(Math.max(1, Math.ceil((reselectRetryAt - now) / 1_000)))}.</span>
      )}
      {error.queuedCommandNotCompleted && (
        <span>{error.queuedAfterChange ? QUEUED_COMMAND_AFTER_CHANGE_NOT_COMPLETED : QUEUED_COMMAND_NOT_COMPLETED}</span>
      )}
      {waitSeconds !== undefined && (!display.reconnectsAutomatically
        ? <span>Try again in about {seconds(waitSeconds)}.</span>
        // A live view is still in session; only the background resume waits (review N1).
        : liveView
          ? <span>It stays in session, so no reload is needed. The wait ends in about {seconds(waitSeconds)}.</span>
          : <span>Reconnecting in about {seconds(waitSeconds)}.</span>
      )}
      <span className="cic-notice__reference">Reference: {reference(display.code)}</span>
    </CicNotice>
  );
}
