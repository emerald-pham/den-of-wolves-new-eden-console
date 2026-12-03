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

type Audience = 'members' | 'gm';
type ExplanationStep = Readonly<{
  action: 'ring-repair' | 'ring-passage' | 'sabotage-ring' | 'nebula-jump' | 'contribute-reactor';
  result: 'completed' | 'crossed' | 'reached' | 'lost';
  shipId?: string;
  fuelSpent?: number;
  audience: 'members';
}>;
type ExplanationRoll = Readonly<{ id: string; face?: number; result: 'success' | 'failure'; audience: Audience }>;

/** The parts of a stored Ring site (`serverState/candidates`) an explanation reads. */
export interface RingSiteRecord {
  readonly code: string;
  readonly groupId: string;
  readonly repairedAt?: string;
  readonly sabotagedAt?: string;
  readonly ships: Readonly<Record<string, Readonly<{ outcome?: string; fuelSpent?: number }>>>;
  readonly completed?: Readonly<{ cycle: number }>;
}

/** The parts of a committed Deep Nebula attempt (`serverState/nebulaJumps`) an explanation reads. */
export interface NebulaAttemptRecord {
  readonly shipId: string;
  readonly groupId: string;
  readonly outcome: 'reached' | 'lost';
  readonly die: number;
  readonly fuelSpent: number;
}

/** Each route's own committed records, read in the ending's transaction. */
export interface FleetRouteRecords {
  readonly ringSites: readonly RingSiteRecord[];
  /** In commit order. */
  readonly nebulaAttempts: readonly NebulaAttemptRecord[];
}

export interface FleetDebriefExplanationInput extends FleetSettlementInput, FleetRouteRecords {
  readonly code: 'N' | 'O' | 'P';
  /**
   * The ship's current fleet group: the group the member projection filters by.
   * `recorded` is the group a route record stored, the fallback when no
   * current group holds the ship.
   */
  readonly groupOf: (shipId: string, recorded?: string) => string;
}

/**
 * The one explanation every fleet ending freezes, whichever route settled it
 * (#609): each group's Ring repair, passages and far-side sabotage, its Deep
 * Nebula long jumps with their results for the crew and server dice for the
 * facilitator (#613), its Reactors given to a Station that never activated, and
 * every ship it lost. Each entry goes to the current group of the ship it
 * names; a Ring site's group-wide steps go to every current group holding one
 * of its crossed ships. A closure with no route record of its own still
 * explains its route, without dice or fuel. Station activation keeps its own
 * explanation: this is only for endings where the Station never activated.
 */
export function fleetDebriefExplanation(input: FleetDebriefExplanationInput) {
  const closures = isRecord(input.closures) ? input.closures : {};
  const outcomes = isRecord(input.candidateOutcomes) ? input.candidateOutcomes : {};
  const active = new Set(input.activeVesselIds);
  type Group = { requirements: Map<string, 'met' | 'unmet'>; rolls: ExplanationRoll[]; dice: ExplanationRoll[];
    losses: Map<string, { shipId: string; reason: string; audience: 'members' }>;
    humanCalls: { id: string; cycle: number; audience: 'members' }[]; path: ExplanationStep[] };
  const groups = new Map<string, Group>();
  const group = (groupId: string): Group => {
    const existing = groups.get(groupId);
    if (existing) return existing;
    const created: Group = { requirements: new Map(), rolls: [], dice: [], losses: new Map(), humanCalls: [], path: [] };
    groups.set(groupId, created);
    return created;
  };
  const loss = (shipId: string, reason: string, recorded?: string) => {
    const target = group(input.groupOf(shipId, recorded));
    if (!target.losses.has(shipId)) target.losses.set(shipId, { shipId, reason, audience: 'members' });
  };
  // Every ship's group is listed in fleet order, even when nothing happened to it.
  for (const shipId of input.activeVesselIds) group(input.groupOf(shipId));

  const ringExplained = new Set<string>();
  for (const site of input.ringSites) {
    if (site.code !== 'N') continue;
    const crossed = Object.entries(site.ships)
      .filter(([shipId, result]) => active.has(shipId) && result.outcome === 'crossed');
    if (crossed.length === 0) continue;
    const siteGroups = [...new Set(crossed.map(([shipId]) => input.groupOf(shipId, site.groupId)))].map(group);
    for (const target of siteGroups) {
      target.requirements.set('N-requirements', 'met');
      if (site.repairedAt) target.path.push({ action: 'ring-repair', result: 'completed', audience: 'members' });
    }
    for (const [shipId, result] of crossed) {
      const target = group(input.groupOf(shipId, site.groupId));
      target.path.push({ action: 'ring-passage', result: 'crossed', shipId,
        ...(Number.isSafeInteger(result.fuelSpent) ? { fuelSpent: result.fuelSpent } : {}), audience: 'members' });
      target.rolls.push({ id: shipId, result: 'success', audience: 'members' });
      ringExplained.add(shipId);
    }
    if (site.sabotagedAt) {
      for (const target of siteGroups) {
        target.path.push({ action: 'sabotage-ring', result: 'completed', audience: 'members' });
        // One ruling per group: groups that each sabotaged their own site can
        // merge, and the frozen debrief refuses a repeated call id.
        if (site.completed && Number.isSafeInteger(site.completed.cycle)) {
          const cycle = site.completed.cycle;
          const prior = target.humanCalls.find(({ id }) => id === 'ring-far-side-sabotage');
          if (!prior) target.humanCalls.push({ id: 'ring-far-side-sabotage', cycle, audience: 'members' });
          else prior.cycle = Math.min(prior.cycle, cycle);
        }
      }
    }
  }

  const nebulaExplained = new Set<string>();
  for (const attempt of input.nebulaAttempts) {
    if (!active.has(attempt.shipId) || nebulaExplained.has(attempt.shipId)) continue;
    const target = group(input.groupOf(attempt.shipId, attempt.groupId));
    const result = attempt.outcome === 'reached' ? 'success' as const : 'failure' as const;
    target.requirements.set('O-requirements', 'met');
    target.rolls.push({ id: attempt.shipId, result, audience: 'members' });
    // 613-A-parity: each ship rolls its die in the open, so its group reads the face.
    target.dice.push({ id: `${attempt.shipId}-die`, face: attempt.die, result, audience: 'members' });
    target.path.push({ action: 'nebula-jump', result: attempt.outcome, shipId: attempt.shipId,
      fuelSpent: attempt.fuelSpent, audience: 'members' });
    if (attempt.outcome === 'lost') loss(attempt.shipId, 'lost-in-nebula', attempt.groupId);
    nebulaExplained.add(attempt.shipId);
  }

  for (const shipId of input.activeVesselIds) {
    const target = group(input.groupOf(shipId));
    const closure = parseShipActionClosure(closures[shipId]);
    const outcome = isRecord(outcomes[shipId]) ? outcomes[shipId] as Fields : undefined;
    if (closure?.reason === 'reached-new-eden' && closure.via === 'ring') {
      if (!ringExplained.has(shipId)) {
        target.requirements.set('N-requirements', 'met');
        target.path.push({ action: 'ring-passage', result: 'crossed', shipId, audience: 'members' });
      }
    } else if (closure?.reason === 'reached-new-eden') {
      if (!nebulaExplained.has(shipId)) {
        target.requirements.set('O-requirements', 'met');
        target.path.push({ action: 'nebula-jump', result: 'reached', shipId, audience: 'members' });
      }
    } else if (closure?.reason === 'lost-in-nebula') {
      if (!nebulaExplained.has(shipId)) {
        target.path.push({ action: 'nebula-jump', result: 'lost', shipId, audience: 'members' });
        loss(shipId, 'lost-in-nebula');
      }
    } else if (closure?.reason === 'reactor-given-to-station') {
      // The Station took this Reactor but never activated: the ship cannot move and its people are stranded.
      target.requirements.set('P-liberation', 'met');
      target.requirements.set('P-reactor-charge-18', 'unmet');
      target.path.push({ action: 'contribute-reactor', result: 'completed', shipId, audience: 'members' });
      if (!input.destroyed(shipId)) loss(shipId, 'reactor-given-to-station');
    }
    if (closure?.reason !== 'lost-in-nebula' && input.destroyed(shipId)) {
      loss(shipId, 'destroyed');
    } else if (!input.destroyed(shipId) && outcome?.outcome === 'left-behind' && closure?.reason !== 'reached-new-eden') {
      loss(shipId, 'left-behind');
    }
  }
  return { code: input.code, groups: [...groups.entries()].map(([groupId, entry]) => ({
    groupId, requirements: [...entry.requirements.entries()].map(([id, status]) => ({ id, status })),
    rolls: [...entry.rolls, ...entry.dice], losses: [...entry.losses.values()], humanCalls: entry.humanCalls,
    path: entry.path,
  })) };
}
