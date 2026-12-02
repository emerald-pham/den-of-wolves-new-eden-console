import { useCallback, useEffect, useRef } from 'react';
import { selectConsoleRole } from '@/lib/sessionService';
import { cancelStationEntry, latestStationEntry, stationEntryIsCurrent } from '@/lib/stationEntryGeneration';

/**
 * The station entry a console route starts, ended when the route is left
 * (client review finding 3). Used by the ship, shuttle and union console
 * routes; call it before the effect that enters the station.
 *
 * React StrictMode (the dev server and every real-browser proof) mounts a
 * route, runs its cleanup and mounts it again within one commit (#618). That
 * cycle is not leaving the route: the entry the first mount started keeps
 * going, and the remount does not start a second one. A real unmount ends
 * the entry once the commit is over, before any of its retries can resume.
 */
export function useConsoleStationEntry(): (roleId: string) => void {
  const entry = useRef<{ readonly roleId: string; readonly generation: number } | null>(null);
  const leaving = useRef(false);
  const remounting = useRef(false);
  useEffect(() => {
    if (leaving.current) {
      // Mounted again in the same commit as the cleanup: a StrictMode cycle.
      leaving.current = false;
      remounting.current = true;
      queueMicrotask(() => { remounting.current = false; });
    }
    return () => {
      leaving.current = true;
      queueMicrotask(() => {
        if (!leaving.current) return;
        leaving.current = false;
        if (entry.current && stationEntryIsCurrent(entry.current.generation)) cancelStationEntry(entry.current.roleId);
      });
    };
  }, []);
  return useCallback((roleId: string) => {
    const running = entry.current;
    if (remounting.current && running?.roleId === roleId && stationEntryIsCurrent(running.generation)) return;
    const started = Promise.resolve(selectConsoleRole(roleId));
    entry.current = { roleId, generation: latestStationEntry() };
    void started.catch(() => undefined);
  }, []);
}
