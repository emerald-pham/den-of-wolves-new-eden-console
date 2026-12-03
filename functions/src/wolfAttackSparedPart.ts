import { turnPhaseState } from './turnZero';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * #651: a Wolf attack on one part of a split fleet holds only that part. True
 * only when a live declared attack from `turn` stores a well-formed part and
 * none of `vesselIds` (at least one) is in it. No attack, a resolved or
 * malformed attack, a missing or malformed part, or no vessels is false, so a
 * caller keeps its fleet-wide refusal (fail closed, as #648's defenders do).
 */
export function wolfAttackSparesVessels(
  attack: unknown,
  turn: number,
  vesselIds: readonly string[],
): boolean {
  if (!isRecord(attack) || attack.status !== 'declared' || attack.airspaceLocked !== true ||
      attack.turn !== turn) return false;
  const part = attack.targetGroupVesselIds;
  if (!Array.isArray(part) || part.length === 0 ||
      part.some((vesselId) => typeof vesselId !== 'string' || vesselId.length === 0)) return false;
  return vesselIds.length > 0 && vesselIds.every((vesselId) => !part.includes(vesselId));
}

/**
 * The phase ships outside the attacked part of a split fleet read (#651). The
 * declaration restricted the session's one airspace; while that open-airspace
 * window is still live and unpaused, the spared part keeps its lifted airspace.
 * Every other phase is returned unchanged.
 */
export function turnPhaseForSparedPart(
  rawPhase: unknown,
  attack: unknown,
  vesselIds: readonly string[],
  now: number,
): unknown {
  const phase = turnPhaseState(rawPhase);
  if (!phase || phase.airspace.state !== 'restricted' || phase.timerPause ||
      now < Date.parse(phase.teamPhaseEndsAt) || now >= Date.parse(phase.openAirspaceEndsAt) ||
      !wolfAttackSparesVessels(attack, phase.turn, vesselIds)) return rawPhase;
  return { ...(rawPhase as Record<string, unknown>), airspace: { ...phase.airspace, state: 'lifted' } };
}
