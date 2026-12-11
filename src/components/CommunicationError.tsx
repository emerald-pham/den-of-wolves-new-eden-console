import { useEffect } from 'react';
import CicNotice from '@/components/CicNotice';
import { selectHasLiveServerSnapshot, useSessionStore } from '@/store/useSessionStore';
import {
  commandErrorForDisplay,
  QUEUED_COMMAND_AFTER_CHANGE_NOT_COMPLETED,
  QUEUED_COMMAND_NOT_COMPLETED,
} from '@/lib/commandErrors';

const NOTICE_MS = 6_000;

function reference(code: string): string {
  if (code === 'Wolf Intercepted Request Timeout') return 'WCI-TIMEOUT-15000';
  return `WCI-${code.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toUpperCase()}`;
}

export default function CommunicationError() {
  const error = useSessionStore((state) => state.communicationError);
  const clear = useSessionStore((state) => state.setCommunicationError);
  const liveView = useSessionStore(selectHasLiveServerSnapshot);

  useEffect(() => {
    if (!error || error.kind === 'station-selection-required') return;
    // The resume wait stays up until its retry time passes; recovery may clear it sooner (#692).
    // Only that notice: its line is kept current by the paced retries. A command's rate-limit
    // notice is set once and keeps the usual life (review R2).
    const display = commandErrorForDisplay(error);
    const wait = display.reconnectsAutomatically && display.retryAfterSeconds !== undefined
      ? display.retryAfterSeconds * 1_000
      : 0;
    const timer = window.setTimeout(() => clear(null), Math.max(NOTICE_MS, wait));
    return () => window.clearTimeout(timer);
  }, [clear, error]);

  if (!error) return null;
  const display = commandErrorForDisplay(error);
  const timeout = display.code === 'Wolf Intercepted Request Timeout';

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
      {error.queuedCommandNotCompleted && (
        <span>{error.queuedAfterChange ? QUEUED_COMMAND_AFTER_CHANGE_NOT_COMPLETED : QUEUED_COMMAND_NOT_COMPLETED}</span>
      )}
      {display.retryAfterSeconds !== undefined && (!display.reconnectsAutomatically
        ? <span>Try again in about {display.retryAfterSeconds} seconds.</span>
        // A live view is still in session; only the background resume waits (review N1).
        : liveView
          ? <span>This console stays in session, so no reload is needed. The wait ends in about {display.retryAfterSeconds} seconds.</span>
          : <span>Reconnecting in about {display.retryAfterSeconds} seconds.</span>
      )}
      <span className="cic-notice__reference">Reference: {reference(display.code)}</span>
    </CicNotice>
  );
}
