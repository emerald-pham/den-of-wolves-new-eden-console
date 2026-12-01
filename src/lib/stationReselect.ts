import { useSessionStore } from '@/store/useSessionStore';

/**
 * Whether the station chooser has been shown since the current station-loss
 * notice was raised (#461 story 8). Until it has, a console route that is
 * still mounting is the abandoned one: App sends the player to the chooser
 * and station entry sends nothing. Once the player has seen the chooser, a
 * console route they open is a deliberate reselect, and the notice stays up
 * until that station is active.
 */
let chooserShown = false;

const isStationLoss = (state: ReturnType<typeof useSessionStore.getState>) =>
  state.communicationError?.kind === 'station-selection-required';

useSessionStore.subscribe((state, previous) => {
  if (isStationLoss(state) && !isStationLoss(previous)) chooserShown = false;
});

/** The chooser is on screen with the station-loss notice. */
export function noteStationChooserShown(): void {
  if (isStationLoss(useSessionStore.getState())) chooserShown = true;
}

/** A station-loss notice is up and the player has already seen the chooser for it. */
export function stationChooserShownForNotice(): boolean {
  return isStationLoss(useSessionStore.getState()) && chooserShown;
}
