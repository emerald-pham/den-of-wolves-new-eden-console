/**
 * Per-ship closure of fleet actions, stored on the session root as
 * `shipActionClosures.{shipId}`. A closed ship takes no further fleet action:
 * `requireUsableShip` in `index.ts` (the per-vessel action admission every
 * ship action shares, beside the mutiny check) and same-table trade refuse it.
 *
 * Each reason is one row of `SHIP_ACTION_CLOSURE_REASONS`. A new reason (for
 * example a ship that gave its Reactor to the Station) is one more row with its
 * server refusal, plus its crew status line in the client's
 * `src/lib/shipActionClosures.ts`. Only server transactions write a closure;
 * the session root is denied to client writes.
 */
export const SHIP_ACTION_CLOSURE_REASONS = {
  'reached-new-eden': {
    refusal: 'This ship has reached New Eden. Its fleet actions are closed while the rest of the fleet plays on.',
  },
  'lost-in-nebula': {
    refusal: 'This ship was lost in the Deep Nebula. Its fleet actions are closed.',
  },
  'reactor-given-to-station': {
    refusal: 'This ship\'s Reactor powers the Ancient Space Station. ' +
      'A cannibalised ship can no longer move, jump or use its consoles.',
  },
} as const;

export type ShipActionClosureReason = keyof typeof SHIP_ACTION_CLOSURE_REASONS;

export type ShipActionClosure = Readonly<{
  reason: ShipActionClosureReason;
  cycle: number;
  /**
   * `lost-in-nebula` only: the people aboard when the ship was lost with all
   * hands. The survivor outcome counts them as lost, with no escape pods.
   */
  populationLost?: number;
}>;

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function isReason(value: unknown): value is ShipActionClosureReason {
  return typeof value === 'string' && Object.hasOwn(SHIP_ACTION_CLOSURE_REASONS, value);
}

/** One stored closure, or undefined when it is not a well-formed closure. */
export function parseShipActionClosure(raw: unknown): ShipActionClosure | undefined {
  if (!isRecord(raw) || !isReason(raw.reason) || !count(raw.cycle)) return undefined;
  const lost = raw.reason === 'lost-in-nebula';
  const keys = lost ? ['reason', 'cycle', 'populationLost'] : ['reason', 'cycle'];
  if (Object.keys(raw).some((key) => !keys.includes(key)) || (lost && !count(raw.populationLost))) return undefined;
  return lost
    ? { reason: raw.reason, cycle: raw.cycle, populationLost: raw.populationLost as number }
    : { reason: raw.reason, cycle: raw.cycle };
}

/** Every well-formed closure for the named ships; anything malformed is left out. */
export function publicShipActionClosures(
  raw: unknown,
  shipIds: readonly string[],
): Record<string, ShipActionClosure> {
  const stored = isRecord(raw) ? raw : {};
  return Object.fromEntries(shipIds.flatMap((shipId) => {
    const closure = parseShipActionClosure(stored[shipId]);
    return closure ? [[shipId, closure]] : [];
  }));
}

/**
 * The refusal for a ship whose fleet actions are closed, or undefined when it
 * may act. A stored entry that is not a well-formed closure fails closed.
 */
export function shipActionClosureRefusal(
  raw: unknown,
  shipId: string,
  exempt: readonly ShipActionClosureReason[] = [],
): string | undefined {
  const stored = isRecord(raw) ? raw[shipId] : undefined;
  if (stored === undefined) return undefined;
  const closure = parseShipActionClosure(stored);
  if (!closure) return 'This ship\'s action record is malformed. Its fleet actions are closed until a facilitator reviews it.';
  return exempt.includes(closure.reason) ? undefined : SHIP_ACTION_CLOSURE_REASONS[closure.reason].refusal;
}
