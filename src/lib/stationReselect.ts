import type { MouseEvent } from 'react';
import { useSessionStore } from '@/store/useSessionStore';

/**
 * Whether the player chose a station on the chooser while the current
 * station-loss notice is up (#461 story 8). Only such a choice is deliberate:
 * a console route reached any other way while the notice is pending (the
 * route that was showing when the station was lost, the address bar, browser
 * history) is the abandoned one, so App sends the player to the chooser and
 * station entry sends nothing. A deliberate choice goes ahead under the
 * notice, which stays until that station is active.
 */
let deliberateChoice = false;

const isStationLoss = (state: ReturnType<typeof useSessionStore.getState>) =>
  state.communicationError?.kind === 'station-selection-required';

useSessionStore.subscribe((state, previous) => {
  if (isStationLoss(state) !== isStationLoss(previous)) deliberateChoice = false;
});

/** A click on a link inside the chooser (or a ship's station overview) is a deliberate choice. */
export function markDeliberateStationChoice(event: MouseEvent<HTMLElement>): void {
  if (!(event.target instanceof Element) || !event.target.closest('a[href]')) return;
  if (isStationLoss(useSessionStore.getState())) deliberateChoice = true;
}

/** Back on the chooser: the next station still has to be chosen there. */
export function resetDeliberateStationChoice(): void {
  deliberateChoice = false;
}

/** A station-loss notice is up and the player chose a station on the chooser for it. */
export function deliberateStationChoicePending(): boolean {
  return isStationLoss(useSessionStore.getState()) && deliberateChoice;
}
