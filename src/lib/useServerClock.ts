import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { serverInstantFrom, serverNowAtLeast, type ServerTimeReference } from './deadlineTimeLeft';

/**
 * One time source for every countdown (617-A1, 0.5.99 extension). It is a display and tick aid
 * only: the server still decides every outcome.
 */

/** Pins a server-written instant to this device's clock reading when the view first saw it. */
export function useServerTimeReference(serverTime: string | undefined): ServerTimeReference | undefined {
  const [reference, setReference] = useState<ServerTimeReference | undefined>(() =>
    serverTime ? { serverTime, receivedAtMs: Date.now() } : undefined);
  useEffect(() => {
    setReference((current) => current?.serverTime === serverTime ? current
      : serverTime ? { serverTime, receivedAtMs: Date.now() } : undefined);
  }, [serverTime]);
  return reference;
}

/**
 * "Now" for a countdown: the device clock raised to the server-time floor of `serverTime`. A view
 * seeing the reference later than it arrived only lowers the floor, so it never runs ahead of the
 * server.
 */
export function useServerClock(serverTime: string | undefined): () => number {
  const reference = useServerTimeReference(serverTime);
  return useCallback(() => serverNowAtLeast(Date.now(), reference), [reference]);
}

type SessionState = ReturnType<typeof useSessionStore.getState>;
const sessionServerTimeOf = (state: SessionState): string | undefined => serverInstantFrom(state.session?.updatedAt);

// The session's own server-written time: a member read's time, or the session root's last write
// for the facilitator. The client never writes it. It is pinned to the device clock when it
// reaches the store, so every view and service measures the time since it arrived the same way.
let sessionReference: ServerTimeReference | undefined;
function trackSessionServerTime(serverTime: string | undefined): void {
  if (sessionReference?.serverTime === serverTime) return;
  sessionReference = serverTime ? { serverTime, receivedAtMs: Date.now() } : undefined;
}
trackSessionServerTime(sessionServerTimeOf(useSessionStore.getState()));
useSessionStore.subscribe((state) => trackSessionServerTime(sessionServerTimeOf(state)));

/**
 * The non-hook form, for services and one-time gates: the device clock raised to the session's
 * server-time floor. A gate that decides whether to send a request only stops a request early;
 * the server still refuses one that arrives too late.
 */
export function sessionServerNow(localNowMs = Date.now()): number {
  return serverNowAtLeast(localNowMs, sessionReference);
}

/**
 * The hook form, for ticking countdowns. It returns a new function when the session's server time
 * changes, so an effect that ticks with it starts again from the new reference.
 */
export function useSessionServerClock(): () => number {
  const serverTime = useSessionStore(sessionServerTimeOf);
  return useMemo(() => {
    void serverTime;
    return () => sessionServerNow();
  }, [serverTime]);
}
