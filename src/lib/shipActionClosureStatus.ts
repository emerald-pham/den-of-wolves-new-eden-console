import type { ShipActionClosure, ShipActionClosureReason } from '@/types/game';

/** Crew status line for each server closure reason; a new reason is one more row. */
const ROUTE = { ring: ' through the Ancient Jump Ring', nebula: ' through the Deep Nebula' } as const;

const CREW_STATUS: Readonly<Record<ShipActionClosureReason, (shipName: string, cycle: number,
  closure: ShipActionClosure) => string>> = {
  'reached-new-eden': (shipName, cycle, closure) =>
    `${shipName} reached New Eden${closure.via ? ROUTE[closure.via] : ''} in Cycle ${cycle} // Its fleet actions are closed while the rest of the fleet plays on.`,
  'lost-in-nebula': (shipName, cycle) =>
    `${shipName} was lost in the Deep Nebula in Cycle ${cycle} // Its fleet actions are closed.`,
  'reactor-given-to-station': (shipName, cycle) =>
    `${shipName} gave its Reactor to the Ancient Space Station in Cycle ${cycle} // Its fleet actions are closed.`,
};

/** The plain player-facing reason a ship's fleet actions closed. */
export function shipActionClosureStatus(closure: ShipActionClosure, shipName: string): string {
  return CREW_STATUS[closure.reason](shipName, closure.cycle, closure);
}

/** What happened to the ship, by its own closure reason; a new reason is one more row. */
const CLOSURE_EVENT: Readonly<Record<ShipActionClosureReason, (shipName: string, cycle: number) => string>> = {
  'reached-new-eden': (shipName, cycle) => `${shipName} reached New Eden in Cycle ${cycle}`,
  'lost-in-nebula': (shipName, cycle) => `${shipName} was lost in the Deep Nebula in Cycle ${cycle}`,
  'reactor-given-to-station': (shipName, cycle) =>
    `${shipName} gave its Reactor to the Ancient Space Station in Cycle ${cycle}`,
};

/** The Mission Leader's line for a drop-off ship left out because its fleet actions closed (#604). */
export function shipActionClosureDropOffStatus(closure: ShipActionClosure, shipName: string): string {
  return `${CLOSURE_EVENT[closure.reason](shipName, closure.cycle)} // It takes no mission drop-off.`;
}
