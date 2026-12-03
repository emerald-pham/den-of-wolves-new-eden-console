/**
 * #651 fixtures: a Wolf attack declared on one part of a split fleet. The
 * declaration restricts the session's one airspace and stores the whole
 * target group's vessels, as `requireTurnPursuitMembership` does, so a test
 * builds the attack from a fleet group it also stores.
 *
 * The returned phase is the restriction the declaration left, with the
 * open-airspace window live at real time: the team phase ended a minute ago
 * and open airspace closes in ten. A ship outside the attacked part reads it
 * as lifted; a ship inside it reads the restriction.
 */
export interface SplitFleetPart {
  readonly id: string;
  readonly vesselIds: readonly string[];
}

export function attackRestrictedTurnPhase(turn: number, now = Date.now()): Record<string, unknown> {
  return {
    turn,
    teamPhaseEndsAt: new Date(now - 60_000).toISOString(),
    openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };
}

/** The `wolfAttackState/current` document for an attack declared on `target`. */
export function declaredSplitAttack(turn: number, target: SplitFleetPart): Record<string, unknown> {
  return {
    type: 'wolf-attack-state', status: 'declared', attackId: `attack-${target.id}`, turn,
    airspaceLocked: true, targetGroupId: target.id, targetGroupVesselIds: [...target.vesselIds],
  };
}

/** The path of the session's Wolf attack state. */
export const wolfAttackStatePath = (sessionId: string): string => `sessions/${sessionId}/wolfAttackState/current`;
