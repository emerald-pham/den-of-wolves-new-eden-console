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

/** Stored Ring candidate outcomes that mean the ship reached New Eden. */
const REACHED_OUTCOMES: readonly string[] = ['crossed', 'reached', 'cannibalised', 'settled'];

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
