// Disclosed fixture step shared by the native runners: end a disposable session's Team Phase
// now instead of waiting it out. The stored turn entity (turnState) ends with the clock, so it
// stays in context and opening Coordination continues its phase revision (#613, ee6b9e8c9).
// Moving turnPhase alone left the entity out of context.

/**
 * The session update that ends the Team Phase one second ago (never before the entity's start).
 * `stored` is the session document's data; `openAirspaceMs`, when given, sets the Coordination
 * deadline that far from now, otherwise it is kept.
 */
export function endedTeamPhaseClock(stored, { openAirspaceMs, now = Date.now() } = {}) {
  const startedAt = Date.parse(stored.turnState?.startedAt);
  const teamPhaseEndsAt = new Date(Math.max(now - 1000, Number.isFinite(startedAt) ? startedAt : -Infinity)).toISOString();
  const turnPhase = {
    ...stored.turnPhase,
    teamPhaseEndsAt,
    ...(openAirspaceMs === undefined ? {} : { openAirspaceEndsAt: new Date(now + openAirspaceMs).toISOString() }),
  };
  return {
    turnPhase,
    ...(stored.turnState ? { turnState: { ...stored.turnState, endsAt: teamPhaseEndsAt } } : {}),
  };
}
