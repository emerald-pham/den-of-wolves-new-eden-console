import type { GameSession, ShipActionClosure, ShipActionClosureReason } from '@/types/game';

/**
 * Crew status line for each server closure reason in
 * `functions/src/shipActionClosures.ts`. A new reason is one more row here,
 * beside its server refusal.
 */
const CREW_STATUS: Readonly<Record<ShipActionClosureReason, (shipName: string, cycle: number) => string>> = {
  'reached-new-eden': (shipName, cycle) =>
    `${shipName} reached New Eden in Cycle ${cycle} // Its fleet actions are closed while the rest of the fleet plays on.`,
  'lost-in-nebula': (shipName, cycle) =>
    `${shipName} was lost in the Deep Nebula in Cycle ${cycle} // Its fleet actions are closed.`,
};

const REASONS = Object.keys(CREW_STATUS) as ShipActionClosureReason[];

const count = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every well-formed stored closure; anything malformed is left out. */
export function parseShipActionClosures(value: unknown): Readonly<Record<string, ShipActionClosure>> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([shipId, raw]) => {
    if (!/^[\w-]{1,80}$/.test(shipId) || !isRecord(raw) ||
        !REASONS.includes(raw.reason as ShipActionClosureReason) || !count(raw.cycle)) return [];
    const lost = raw.reason === 'lost-in-nebula';
    const keys = lost ? ['reason', 'cycle', 'populationLost'] : ['reason', 'cycle'];
    if (Object.keys(raw).some((key) => !keys.includes(key)) || (lost && !count(raw.populationLost))) return [];
    const closure: ShipActionClosure = lost
      ? { reason: 'lost-in-nebula', cycle: raw.cycle as number, populationLost: raw.populationLost as number }
      : { reason: raw.reason as ShipActionClosureReason, cycle: raw.cycle as number };
    return [[shipId, closure]];
  }));
}

export function shipActionClosureFor(
  session: Pick<GameSession, 'shipActionClosures'> | null | undefined,
  shipId: string,
): ShipActionClosure | undefined {
  return session?.shipActionClosures?.[shipId];
}

/** The plain player-facing reason a ship's fleet actions closed. */
export function shipActionClosureStatus(closure: ShipActionClosure, shipName: string): string {
  return CREW_STATUS[closure.reason](shipName, closure.cycle);
}
