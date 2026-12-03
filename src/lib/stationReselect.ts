import type { MouseEvent } from 'react';
import { useSessionStore } from '@/store/useSessionStore';

/**
 * Whether the player chose a station on the chooser for the station-loss
 * notice now shown (#461 story 8). Only such a choice is deliberate: a
 * console route reached any other way while the notice is pending (the route
 * that was showing when the station was lost, the address bar, browser
 * history) is the abandoned one, so App sends the player to the chooser and
 * station entry sends nothing. A deliberate choice goes ahead under the
 * notice, which stays until that station is active.
 *
 * The choice belongs to the notice it was made for (#618 item 5): a new
 * station-loss notice needs a new choice. The same notice put back after a
 * station entry's own interim notice keeps it (#615).
 */
type CommunicationNotice = ReturnType<typeof useSessionStore.getState>['communicationError'];

let deliberateFor: CommunicationNotice = null;

// A refused queued replay is reported inside the same notice (#461 stories
// 22-23): that annotation is not a new notice, so the choice follows it.
useSessionStore.subscribe((state, previous) => {
  const next = state.communicationError;
  const prev = previous.communicationError;
  if (deliberateFor === null || prev !== deliberateFor || next === prev) return;
  if (next?.kind === 'station-selection-required' && next.queuedCommandNotCompleted === true &&
      prev.kind === next.kind && next.code === prev.code && next.message === prev.message &&
      next.issuedAt === prev.issuedAt) {
    deliberateFor = next;
  }
});

const stationLossNotice = (): CommunicationNotice => {
  const notice = useSessionStore.getState().communicationError;
  return notice?.kind === 'station-selection-required' ? notice : null;
};

/** Console routes a station link opens: ship, shuttle, union, Press and replacement stations. */
const STATION_PATH = /^#?\/(ships|shuttles|union|replacement)\/|^#?\/press(\/|$)/;

/** Whether a route path (or a hash link to it) opens a station; only these need a deliberate choice. */
export function isStationPath(path: string): boolean {
  return STATION_PATH.test(path);
}

function isStationLink(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const href = target.closest('a[href]')?.getAttribute('href');
  return href !== null && href !== undefined && isStationPath(href);
}

/** A click on a station link inside the chooser (or a ship's station overview) is a deliberate choice. */
export function markDeliberateStationChoice(event: MouseEvent<HTMLElement>): void {
  if (!isStationLink(event.target)) return;
  const notice = stationLossNotice();
  if (notice) deliberateFor = notice;
}

/** Back on the chooser: the next station still has to be chosen there. */
export function resetDeliberateStationChoice(): void {
  deliberateFor = null;
}

/** A station-loss notice is up and the player chose a station on the chooser for it. */
export function deliberateStationChoicePending(): boolean {
  const notice = stationLossNotice();
  return notice !== null && notice === deliberateFor;
}
