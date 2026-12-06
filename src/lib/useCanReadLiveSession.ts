import { useSyncExternalStore } from 'react';
import { selectHasLiveServerSnapshot, useSessionStore } from '@/store/useSessionStore';

function subscribeToOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/**
 * Whether a callable read can succeed now: the view is live and server-fresh and the browser is
 * online, the same check the command client makes before it sends a read (#682).
 *
 * After a reload the store restores the session from cache but not the connection, so a console
 * can mount while this is false; the command client then refuses its read. A console that loads a
 * callable-backed workspace keys that read on this value: it waits, says why, offers no Refresh
 * while it is false, and reads once it turns true, with no route change.
 */
export function useCanReadLiveSession(): boolean {
  const live = useSessionStore(selectHasLiveServerSnapshot);
  const online = useSyncExternalStore(subscribeToOnline, () => window.navigator.onLine, () => true);
  return live && online;
}
