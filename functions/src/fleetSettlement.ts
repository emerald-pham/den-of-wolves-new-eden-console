import { parseShipActionClosure } from './shipActionClosures';

/**
 * The one fleet-settlement rule every candidate ending shares: the Ring
 * (`executeCandidateAction`) and the Deep Nebula (`attemptNebulaJump`).
 *
 * A ship is settled when it was destroyed, holds a well-formed closure (it
 * reached New Eden by any route, was lost in the Nebula or gave its Reactor to
 * the Station) or has a stored candidate outcome (crossed, left behind, ...).
 * Play stays open while any active ship is unsettled. A settled fleet is a
 * success when at least one ship reached New Eden, whichever route it took.
 */
export type FleetSettlement = 'open' | 'success' | 'failure';

/**
 * Stored candidate outcomes that mean the ship reached New Eden. A
 * `cannibalised` ship gave its Reactor and is settled, not arrived (follow-up
 * review 2): only an activated Station ends the game for it, and activation
 * stores `settled` for every ship of the group.
 */
const REACHED_OUTCOMES: readonly string[] = ['crossed', 'reached', 'settled'];

type Fields = Record<string, unknown>;
const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface FleetSettlementInput {
  readonly activeVesselIds: readonly string[];
  /** `session.shipActionClosures`, including any closure this transaction writes. */
  readonly closures: unknown;
  /** `session.candidateVesselOutcomes`, including any outcome this transaction writes. */
  readonly candidateOutcomes: unknown;
  readonly destroyed: (shipId: string) => boolean;
}

export function fleetSettlement(input: FleetSettlementInput): FleetSettlement {
  const closures = isRecord(input.closures) ? input.closures : {};
  const outcomes = isRecord(input.candidateOutcomes) ? input.candidateOutcomes : {};
  const closure = (shipId: string) => parseShipActionClosure(closures[shipId]);
  const outcome = (shipId: string) => outcomes[shipId];
  if (input.activeVesselIds.length === 0 || input.activeVesselIds.some((shipId) =>
    !input.destroyed(shipId) && !closure(shipId) && !outcome(shipId))) return 'open';
  return input.activeVesselIds.some((shipId) => closure(shipId)?.reason === 'reached-new-eden' ||
    (isRecord(outcome(shipId)) && REACHED_OUTCOMES.includes(String((outcome(shipId) as Fields).outcome))))
    ? 'success' : 'failure';
}

/** The ending a settled fleet commits, and the route its first arrival took. */
export type FleetEnding =
  | Readonly<{ settlement: 'open' }>
  | Readonly<{ settlement: 'failure' }>
  | Readonly<{ settlement: 'success'; candidateCode: 'N' | 'O' | 'P' }>;

const CANDIDATE_CODES: readonly string[] = ['N', 'O', 'P'];

/**
 * `fleetSettlement`, plus the candidate code a success commits (follow-up
 * review 1). A settling site with no candidate path of its own (a Wolf attack,
 * damage, maintenance, a Reactor below 18, the cycle advance) names the route of
 * the fleet's earliest arrival: a Ring crossing is N, a Nebula arrival is O. Ties
 * go to the first ship in fleet order. An arrival whose route cannot be read
 * names nothing; when no arrival names a route, play stays open (fail closed:
 * the session keeps its earlier behaviour rather than inventing a route).
 */
export function fleetEnding(input: FleetSettlementInput): FleetEnding {
  const settlement = fleetSettlement(input);
  if (settlement !== 'success') return { settlement };
  const closures = isRecord(input.closures) ? input.closures : {};
  const outcomes = isRecord(input.candidateOutcomes) ? input.candidateOutcomes : {};
  let first: { cycle: number; code: 'N' | 'O' | 'P' } | undefined;
  for (const shipId of input.activeVesselIds) {
    const closure = parseShipActionClosure(closures[shipId]);
    const outcome = isRecord(outcomes[shipId]) ? outcomes[shipId] as Fields : undefined;
    const arrival = closure?.reason === 'reached-new-eden' && closure.via
      ? { cycle: closure.cycle, code: closure.via === 'ring' ? 'N' as const : 'O' as const }
      : outcome && REACHED_OUTCOMES.includes(String(outcome.outcome)) && CANDIDATE_CODES.includes(String(outcome.code)) &&
          Number.isSafeInteger(outcome.cycle)
        ? { cycle: outcome.cycle as number, code: outcome.code as 'N' | 'O' | 'P' }
        : undefined;
    if (arrival && (!first || arrival.cycle < first.cycle)) first = arrival;
  }
  return first ? { settlement: 'success', candidateCode: first.code } : { settlement: 'open' };
}

type ExplanationStep = Readonly<{
  action: 'ring-passage' | 'nebula-jump' | 'contribute-reactor';
  result: 'crossed' | 'reached' | 'lost' | 'completed';
  shipId: string;
  audience: 'members';
}>;

export interface SettledFleetExplanationInput extends FleetSettlementInput {
  readonly code: 'N' | 'O' | 'P';
  /** The ship's fleet group (`session.shipFleetGroupIds`). */
  readonly groupOf: (shipId: string) => string;
}

/**
 * The explanation a settled fleet's ending freezes when no candidate path
 * settled it, read from the session's own per-ship records: each group's
 * arrivals and Nebula and Reactor steps, and every ship it lost. It carries no
 * dice: those stay in each path's own private records.
 */
export function settledFleetExplanation(input: SettledFleetExplanationInput) {
  const closures = isRecord(input.closures) ? input.closures : {};
  const outcomes = isRecord(input.candidateOutcomes) ? input.candidateOutcomes : {};
  const groups = new Map<string, { requirements: Set<string>; losses: { shipId: string; reason: string; audience: 'members' }[];
    path: ExplanationStep[] }>();
  for (const shipId of input.activeVesselIds) {
    const groupId = input.groupOf(shipId);
    const group = groups.get(groupId) ?? { requirements: new Set<string>(), losses: [], path: [] };
    groups.set(groupId, group);
    const closure = parseShipActionClosure(closures[shipId]);
    const outcome = isRecord(outcomes[shipId]) ? outcomes[shipId] as Fields : undefined;
    if (closure?.reason === 'reached-new-eden') {
      const ring = closure.via === 'ring';
      group.requirements.add(ring ? 'N-requirements' : 'O-requirements');
      group.path.push(ring ? { action: 'ring-passage', result: 'crossed', shipId, audience: 'members' }
        : { action: 'nebula-jump', result: 'reached', shipId, audience: 'members' });
    } else if (closure?.reason === 'lost-in-nebula') {
      group.path.push({ action: 'nebula-jump', result: 'lost', shipId, audience: 'members' });
      group.losses.push({ shipId, reason: 'lost-in-nebula', audience: 'members' });
    } else if (closure?.reason === 'reactor-given-to-station') {
      group.path.push({ action: 'contribute-reactor', result: 'completed', shipId, audience: 'members' });
    }
    if (closure?.reason !== 'lost-in-nebula' && input.destroyed(shipId)) {
      group.losses.push({ shipId, reason: 'destroyed', audience: 'members' });
    } else if (!input.destroyed(shipId) && outcome?.outcome === 'left-behind' && closure?.reason !== 'reached-new-eden') {
      group.losses.push({ shipId, reason: 'left-behind', audience: 'members' });
    }
  }
  return { code: input.code, groups: [...groups.entries()].map(([groupId, group]) => ({
    groupId, requirements: [...group.requirements].map((id) => ({ id, status: 'met' as const })),
    rolls: [], losses: group.losses, humanCalls: [], path: group.path,
  })) };
}
