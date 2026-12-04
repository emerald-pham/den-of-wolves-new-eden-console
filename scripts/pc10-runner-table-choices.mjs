// The full-game native runners' table choices (#530): what the players and the
// facilitator choose at the pursuit limit, where the fleet goes next, and which
// actions a destroyed ship's crew skips. Shared by the Base runner
// (scripts/test-pc10-7-base-game.emulator.mjs) and the Capybara runner
// (scripts/test-pc10-8-capybara.emulator.mjs).
//
// Every number is the app's: each function takes the app's own helpers as `app`
// (the runners pass the compiled functions/lib modules, the unit tests pass the
// sources), so pursuit is the server's projection, not a copy of its formula.
// Player's Guide v1.1: pursuit rises by 2 at each cycle start and falls by 1 per
// system of shortest-route distance from 0000; at 10 the game ends unless the
// facilitator offers the once-per-game, per-ship emergency jump, to any system.

/**
 * Organiser chart codes a table does not pick as a stop or a refuge: Wolf sites
 * (L, M), hazards (I, J, K) and the New Eden candidates (N, O, P), whose
 * endgame the full-game runners do not play.
 */
export const AVOIDED_SITE_CODES = Object.freeze(['L', 'M', 'I', 'J', 'K', 'N', 'O', 'P']);

/** Whether a ship has left the fleet's play for pursuit distance, read as the server reads it. */
export function shipLeftPlay(session, app) {
  const damage = session.shipDamage ?? {};
  return (shipId) => app.fleetGroupLeftPlay(session.shipActionClosures, [shipId],
    (id) => damage[id]?.destroyed === true);
}

/**
 * Why a ship, or the crew member who would act for it, cannot take a ship
 * action, or null: the ship is destroyed, its fleet actions are closed, it is in
 * mutiny, or the crew member is fleeing ("Flee the destroyed ship…").
 */
export function shipActionBlocker({ session, shipId, crew }, app) {
  if (session.shipDamage?.[shipId]?.destroyed === true) return 'destroyed';
  if (app.shipActionClosureRefusal(session.shipActionClosures, shipId)) return 'closed';
  if (app.isShipInMutiny(app.parseShipMutiny(session.shipMutinies?.[shipId]), session.shipUnrest?.[shipId] ?? 0)) {
    return 'mutiny';
  }
  const escape = crew?.escapeState?.status;
  return escape ? `crew-${escape}` : null;
}

/**
 * A fuel ferry from `source` to `target` runs only while both ships and the
 * crew who load and unload can act; otherwise the table skips it and names why.
 */
export function planFuelFerry({ session, amount, source, target }, app) {
  for (const side of [source, target]) {
    const blocker = shipActionBlocker({ session, shipId: side.shipId, crew: side.crew }, app);
    if (blocker) return { skipped: `${side.shipId}:${blocker}` };
  }
  return { amount: Math.max(0, amount) };
}

const depthOf = (app, coordinate) => app.jumpDistanceBetween('0000', coordinate);

function safeCoordinates(app, chart) {
  const sites = app.organiserSitesForChart(chart);
  return app.STAR_CHART_COORDINATES.filter((coordinate) => !AVOIDED_SITE_CODES.includes(sites[coordinate]?.code));
}

/** Apply each move through the app's movement projection, in order. */
function projectMoves(navigation, fleetGroups, moves, chart, leftPlay, app) {
  let projected = navigation;
  for (const { shipId, destination } of moves) {
    const origin = projected.shipGalacticCoordinates[shipId];
    projected = app.adjustPursuitForMovement(projected, fleetGroups, shipId, destination, chart, origin, leftPlay);
    projected = { ...projected, shipGalacticCoordinates: { ...projected.shipGalacticCoordinates, [shipId]: destination } };
  }
  return projected;
}

/**
 * At a pursuit-10 window: one destination for every caught group, the system
 * farthest from 0000 (not an avoided site) where the app's projection leaves
 * each caught group, and every ship that jumps, below 10. #665: while the window
 * is offered, every ship still in the caught system can take its own emergency
 * jump, so every eligible ship of each caught group jumps there, in the
 * caller's order, and the part moves together. A ship of a caught group that is
 * still in play but cannot jump (no crew aboard, its emergency jump used, in
 * mutiny) is `stranded`: it stays caught, so the window ends in failure after
 * the jumps (the fail-closed outcome). A caught group with no eligible ship is
 * unanswerable: the facilitator declines.
 */
export function chooseEmergencyJumps({ navigation, fleetGroups, eligibleByGroup, chart, leftPlay }, app) {
  const groupIds = Object.keys(eligibleByGroup);
  const unanswerable = groupIds.filter((groupId) => (eligibleByGroup[groupId] ?? []).length === 0);
  if (unanswerable.length > 0) return { destination: null, unanswerable, stranded: [], jumps: [], pursuitAfter: {} };
  const groupOf = (groupId) => fleetGroups.find(({ id }) => id === groupId);
  const jumpers = groupIds.flatMap((groupId) => eligibleByGroup[groupId].map((shipId) =>
    ({ groupId, shipId, origin: navigation.shipGalacticCoordinates[shipId] })));
  const stranded = groupIds.flatMap((groupId) => (groupOf(groupId)?.vesselIds ?? [])
    .filter((shipId) => !leftPlay(shipId) && !eligibleByGroup[groupId].includes(shipId))
    .map((shipId) => ({ groupId, shipId })));
  const options = safeCoordinates(app, chart)
    .filter((coordinate) => jumpers.every(({ origin }) => origin !== coordinate))
    .map((destination) => {
      const projected = projectMoves(navigation, fleetGroups,
        jumpers.map(({ shipId }) => ({ shipId, destination })), chart, leftPlay, app);
      const pursuitAfter = Object.fromEntries(groupIds.map((groupId) => [groupId, projected.pursuitGroups[groupId]]));
      const shipsBelowLimit = jumpers.every(({ groupId, shipId }) =>
        (app.shipPursuitValue(projected, groupOf(groupId), shipId) ?? 10) < 10);
      return { destination, depth: depthOf(app, destination), pursuitAfter, shipsBelowLimit };
    })
    .filter(({ pursuitAfter, shipsBelowLimit }) => shipsBelowLimit && Object.values(pursuitAfter).every((value) => value < 10))
    .sort((left, right) => right.depth - left.depth);
  const best = options[0];
  if (!best) return { destination: null, unanswerable: groupIds, stranded, jumps: [], pursuitAfter: {} };
  return {
    destination: best.destination,
    unanswerable: [],
    stranded,
    jumps: jumpers.map(({ groupId, shipId, origin }) => ({ groupId, shipId, origin, destination: best.destination })),
    pursuitAfter: best.pursuitAfter,
  };
}

/**
 * The highest pursuit among the named groups at each later cycle start, through
 * the app's cycle projection: the final value and the first cycle that reaches 10.
 */
function projectCycles(navigation, fleetGroups, groupIds, cycle, turnLimit, chart, leftPlay, app) {
  const leftPlayGroupIds = new Set(fleetGroups
    .filter((group) => group.vesselIds.length > 0 && group.vesselIds.every(leftPlay)).map((group) => group.id));
  const highest = (state) => Math.max(...groupIds.map((groupId) => state.pursuitGroups[groupId]));
  let state = navigation;
  let reachesLimitAt = highest(state) >= 10 ? cycle : null;
  for (let next = cycle + 1; next <= turnLimit; next += 1) {
    state = app.advancePursuitForCycle(state, fleetGroups, chart, leftPlayGroupIds, leftPlay);
    if (reachesLimitAt === null && highest(state) >= 10) reachesLimitAt = next;
  }
  return { finalPursuit: highest(state), reachesLimitAt };
}

// A later limit is better; never reaching it is best.
const limitRank = (reachesLimitAt) => reachesLimitAt ?? Number.MAX_SAFE_INTEGER;

/**
 * The fleet's next stop in `cycle`, or null to stay. The fleet moves together:
 * a stop qualifies only if it is deeper than the fleet, not an avoided site, and
 * every ship in `shipIds` not already there can pay its jump fuel. The fleet
 * moves when staying would reach Pursuit 10, or end the final cycle at 9, and a
 * stop holds the Wolves off longer (a later limit cycle, then a lower final
 * score, then less fuel). Pursuit is the app's projection of the moves and of
 * each later cycle start.
 */
export function chooseFleetDestination({ navigation, fleetGroups, shipIds, fuel, upgraded = {}, cycle, turnLimit, chart,
  leftPlay }, app) {
  const groupIds = fleetGroups.filter((group) => group.vesselIds.some((shipId) => shipIds.includes(shipId)))
    .map((group) => group.id);
  const stay = projectCycles(navigation, fleetGroups, groupIds, cycle, turnLimit, chart, leftPlay, app);
  if (stay.reachesLimitAt === null && stay.finalPursuit < 9) return null;
  const fleetDepth = Math.max(...shipIds.map((shipId) => depthOf(app, navigation.shipGalacticCoordinates[shipId])));
  const options = [];
  for (const destination of safeCoordinates(app, chart)) {
    if (depthOf(app, destination) <= fleetDepth) continue;
    const movers = shipIds.filter((shipId) => navigation.shipGalacticCoordinates[shipId] !== destination);
    const costs = movers.map((shipId) => {
      const length = app.jumpLengthBetween(navigation.shipGalacticCoordinates[shipId], destination);
      return length ? app.jumpFuelCost(shipId, length, upgraded[shipId] === true) : Number.POSITIVE_INFINITY;
    });
    if (movers.some((shipId, index) => (fuel[shipId] ?? 0) < costs[index])) continue;
    const moved = projectMoves(navigation, fleetGroups, movers.map((shipId) => ({ shipId, destination })),
      chart, leftPlay, app);
    const outcome = projectCycles(moved, fleetGroups, groupIds, cycle, turnLimit, chart, leftPlay, app);
    options.push({ destination, ...outcome, fuel: costs.reduce((sum, cost) => sum + cost, 0) });
  }
  options.sort((left, right) => limitRank(right.reachesLimitAt) - limitRank(left.reachesLimitAt) ||
    left.finalPursuit - right.finalPursuit || left.fuel - right.fuel);
  const best = options[0];
  if (!best || (limitRank(best.reachesLimitAt) <= limitRank(stay.reachesLimitAt) &&
      best.finalPursuit >= stay.finalPursuit)) return null;
  return { destination: best.destination, finalPursuit: best.finalPursuit, reachesLimitAt: best.reachesLimitAt,
    stay: { finalPursuit: stay.finalPursuit, reachesLimitAt: stay.reachesLimitAt } };
}
