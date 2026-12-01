/**
 * Deep Nebula (candidate O) long-jump authority.
 *
 * Source: Away Mission booklet v1.1, O — Deep Nebula. Each ship performs a long
 * jump and rolls one die, plus one per scouting mission performed at the
 * Nebula. The Home printing adds one per ship already lost there and reaches
 * New Eden at nine or more; the Deluxe printing adds nothing for earlier losses
 * and reaches New Eden at eight or more. Otherwise the ship is lost. The
 * facilitator must not tell players the accrued bonus in advance, so the
 * scouting count, the die and the total stay server-private; a player sees
 * only the ship's committed outcome and the fuel it paid.
 */

export const NEBULA_CODE = 'O' as const;
export const NEBULA_THRESHOLD = 9;

/** The session's N/O rules edition, selected by the facilitator in `serverState/candidates`. */
export type NebulaEdition = 'home' | 'deluxe';

export interface NebulaEditionRule {
  readonly threshold: number;
  /** Whether each ship already lost at this Nebula adds one to later rolls. */
  readonly lossesAdd: boolean;
}

export const NEBULA_EDITION_RULES: Readonly<Record<NebulaEdition, NebulaEditionRule>> = {
  home: { threshold: NEBULA_THRESHOLD, lossesAdd: true },
  deluxe: { threshold: 8, lossesAdd: false },
};

export type NebulaOutcome = 'reached' | 'lost';

/** One ship's single committed attempt. Server-only: it carries the private calculation. */
export interface NebulaAttempt {
  readonly shipId: string;
  readonly groupId: string;
  readonly coordinate: string;
  readonly requestId: string;
  readonly actorUid: string;
  readonly cycle: number;
  readonly outcome: NebulaOutcome;
  readonly die: number;
  readonly scoutModifier: number;
  readonly priorLosses: number;
  readonly total: number;
  readonly threshold: number;
  readonly fuelSpent: number;
  readonly remainingFuel: number;
  readonly committedAt: string;
}

/** `serverState/nebulaJumps`: every committed attempt, keyed by ship. */
export interface NebulaJumpState {
  readonly revision: number;
  readonly attempts: Readonly<Record<string, NebulaAttempt>>;
}

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const safeId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

const ATTEMPT_FIELDS = [
  'shipId', 'groupId', 'coordinate', 'requestId', 'actorUid', 'cycle', 'outcome', 'die', 'scoutModifier',
  'priorLosses', 'total', 'threshold', 'fuelSpent', 'remainingFuel', 'committedAt',
] as const;

function parseAttempt(shipId: string, raw: unknown): NebulaAttempt {
  if (!isRecord(raw) || Object.keys(raw).length !== ATTEMPT_FIELDS.length ||
      ATTEMPT_FIELDS.some((field) => !Object.hasOwn(raw, field)) || raw.shipId !== shipId ||
      !safeId(raw.groupId) || typeof raw.coordinate !== 'string' || !/^\d{4}$/.test(raw.coordinate) ||
      !safeId(raw.requestId) || typeof raw.actorUid !== 'string' || raw.actorUid.length === 0 ||
      !count(raw.cycle) || (raw.outcome !== 'reached' && raw.outcome !== 'lost') ||
      !count(raw.die) || raw.die < 1 || raw.die > 6 || !count(raw.scoutModifier) || !count(raw.priorLosses) ||
      raw.total !== raw.die + raw.scoutModifier + raw.priorLosses || !count(raw.threshold) ||
      (raw.outcome === 'reached') !== (raw.total >= raw.threshold) ||
      !count(raw.fuelSpent) || !count(raw.remainingFuel) || typeof raw.committedAt !== 'string') {
    throw new Error('The Deep Nebula attempt record is malformed.');
  }
  return raw as unknown as NebulaAttempt;
}

/** Fail closed on any malformed authority; an absent document is an empty record. */
export function parseNebulaJumpState(raw: unknown): NebulaJumpState {
  if (raw === undefined) return { revision: 0, attempts: {} };
  if (!isRecord(raw) || !count(raw.revision) || !isRecord(raw.attempts)) {
    throw new Error('The Deep Nebula attempt record is malformed.');
  }
  const attempts = Object.fromEntries(Object.entries(raw.attempts)
    .map(([shipId, attempt]) => [shipId, parseAttempt(shipId, attempt)]));
  return { revision: raw.revision, attempts };
}

export interface NebulaScoutMarker {
  readonly id: string;
  readonly data: unknown;
}

/**
 * The hidden scouting modifier: one per committed Deep Nebula scout result at
 * this coordinate, by the scout's own request id, up to the current cycle.
 */
export function nebulaScoutModifier(
  markers: readonly NebulaScoutMarker[],
  scope: Readonly<{ sessionId: string; coordinate: string; cycle: number }>,
): number {
  const counted = new Set<string>();
  for (const marker of markers) {
    const data = marker.data;
    if (!isRecord(data) || data.type !== 'deep-nebula-scan' || data.sessionId !== scope.sessionId ||
        data.requestId !== marker.id || data.targetCoordinate !== scope.coordinate ||
        !count(data.cycle) || data.cycle > scope.cycle) continue;
    counted.add(marker.id);
  }
  return counted.size;
}

/** Ships already lost at this Nebula coordinate, from any fleet group. */
export function nebulaPriorLosses(state: NebulaJumpState, coordinate: string): number {
  return Object.values(state.attempts)
    .filter((attempt) => attempt.coordinate === coordinate && attempt.outcome === 'lost').length;
}

export interface NebulaRollInput {
  readonly die: number;
  readonly scoutModifier: number;
  /** Earlier losses at this Nebula; already zero when the edition adds none. */
  readonly priorLosses: number;
  readonly threshold?: number;
}

/** One ship's server roll against the edition's printed threshold (Home when unnamed). */
export function resolveNebulaRoll(input: NebulaRollInput): Readonly<{ total: number; outcome: NebulaOutcome }> {
  const threshold = input.threshold ?? NEBULA_THRESHOLD;
  if (!Number.isSafeInteger(input.die) || input.die < 1 || input.die > 6 ||
      !count(input.scoutModifier) || !count(input.priorLosses) || !count(threshold)) {
    throw new Error('An authoritative server die and private modifiers are required.');
  }
  const total = input.die + input.scoutModifier + input.priorLosses;
  return { total, outcome: total >= threshold ? 'reached' : 'lost' };
}

export type NebulaFleetSettlement = 'open' | 'success' | 'failure';

/**
 * The recorded fleet-success policy: play closes only once every active fleet
 * vessel has a committed Nebula result or was already destroyed. It is a
 * success when at least one ship reached New Eden; an all-lost fleet is a
 * total fleet loss. A vessel elsewhere keeps play open.
 */
export function nebulaFleetSettlement(
  attempts: Readonly<Record<string, NebulaAttempt>>,
  activeVesselIds: readonly string[],
  destroyed: (shipId: string) => boolean,
): NebulaFleetSettlement {
  if (activeVesselIds.length === 0 ||
      activeVesselIds.some((shipId) => !attempts[shipId] && !destroyed(shipId))) return 'open';
  return activeVesselIds.some((shipId) => attempts[shipId]?.outcome === 'reached') ? 'success' : 'failure';
}
