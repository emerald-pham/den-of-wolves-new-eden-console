import { useCallback, useEffect, useState } from 'react';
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

/**
 * The same clock with the session's own server-written time as its reference: a member read's
 * time, or the session root's last write for the facilitator. The client never writes it.
 */
export function useSessionServerClock(): () => number {
  const serverTime = useSessionStore((state) => serverInstantFrom(state.session?.updatedAt));
  return useServerClock(serverTime);
}
