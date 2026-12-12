// Native runners' dice precondition rules (#530): pure decisions between "the
// server's dice missed what the next claims need" (a recorded miss, retried in a
// fresh session) and a failure. Anything not plainly a dice outcome is a failure.

const COMBAT_REASONS = new Set(['destroyed', 'jump-drive-damaged']);

/**
 * PC10.8 second jump: true only when no ship can jump and every ship that stays
 * is destroyed, has a damaged Jump Drive, or has an uncharged one because cycle-2
 * maintenance skipped it as damaged. In the STAYS run the Capybara stays by
 * choice, so its own reason is excused; in the default run it is not.
 */
export function secondJumpBlockedByCombatAlone({ ships, stayed, cycleTwoMaintenance, capybaraStays }) {
  if (ships.length > 0) return false;
  const skippedJumpDrive = new Set((cycleTwoMaintenance ?? [])
    .filter(({ skippedDamaged }) => skippedDamaged?.includes('jump-drive')).map(({ shipId }) => shipId));
  return stayed.every(({ shipId, reason }) => (capybaraStays && shipId === 'capybara') ||
    COMBAT_REASONS.has(reason) || (reason === 'jump-drive-uncharged' && skippedJumpDrive.has(shipId)));
}

/** True only when the session records the host ship destroyed; an unread host is not a miss. */
export function hostDestroyedByAttack(shipDamage, shipId) {
  return shipDamage?.[shipId]?.destroyed === true;
}

/**
 * True only when the session records the host destroyed and the attack's own receipt
 * dealt that destruction. A session that marks a host destroyed without the receipt
 * destroying it is a product failure, never a dice miss.
 */
export function hostDestroyedByAttackReceipt(shipDamage, receipt, shipId) {
  return hostDestroyedByAttack(shipDamage, shipId) &&
    (receipt?.fleetDamage ?? []).some((entry) => entry?.target === shipId && entry?.state?.destroyed === true);
}

/** The maintenance steps whose server dice draw ship damage: the begin hazard and the riot (#530 round 2). */
export const DAMAGE_DRAWING_MAINTENANCE_STEPS = Object.freeze(['begin', 'riot']);
const drawsDamage = (action) => DAMAGE_DRAWING_MAINTENANCE_STEPS.includes(action);

/**
 * A maintenance step (a hazard at begin, or a riot) can draw a ship's destruction. True only
 * when the session records the ship destroyed, the step is one that draws damage, and the step
 * with this request id recorded that destruction draw; a ship marked destroyed any other way is a
 * failure for the runner to report.
 */
export function shipDestroyedByMaintenanceStep({ shipDamage, damageDraws, shipId, requestId, action }) {
  return drawsDamage(action) && shipDamage?.[shipId]?.destroyed === true && (damageDraws ?? []).some((draw) =>
    draw?.shipId === shipId && draw.requestId === requestId && draw.type === 'ship-destroyed');
}

/**
 * A launch refused exactly as a stale view (`stale-revision`) after the attack moved past the
 * revision the view showed, as when the server's own lifecycle step commits while the launch is in
 * flight. A player refreshes and launches again; any other refusal, or a stale refusal the attack
 * revision does not explain, is a failure.
 */
export function launchViewSuperseded({ reply, viewRevision, attackRevision }) {
  return reply?.status === 400 && reply.error?.details?.commandError === 'stale-revision' &&
    Number.isSafeInteger(viewRevision) && Number.isSafeInteger(attackRevision) && attackRevision > viewRevision;
}

/**
 * The ship a craft docks at when exactly one docking names it, as the aftermath proof reads a
 * unique dock; otherwise null (in transit, absent, or ambiguous), so no route is ever skipped
 * on a guess.
 */
export function shuttleDockedAt(dockings, shuttleId) {
  const matches = (dockings ?? []).filter((row) => row?.shuttleId === shuttleId);
  return matches.length === 1 && typeof matches[0].shipId === 'string' ? matches[0].shipId : null;
}

/**
 * True only when the ship's alert, which holds its maintenance until a facilitator acknowledges it,
 * is the one the attack receipt's own casualty draws raise: a population alert at the receipt's
 * population on one of the ship's printed thresholds, or an unrest alert at unrest 8 or more for a
 * ship the attack emptied. Any other alert is a failure.
 */
export function shipAlertRaisedByAttackReceipt({ populationAlerts, unrestAlerts, receipt, shipId,
  populationThresholds, shipUnrest }) {
  const entry = (receipt?.fleetDamage ?? []).find((result) => result?.target === shipId);
  if (!entry || !(entry.draws ?? []).some((draw) => draw?.casualty === true) ||
      !(Number.isSafeInteger(entry.populationBefore) && Number.isSafeInteger(entry.population) &&
        entry.population < entry.populationBefore)) return false;
  const populationAlert = populationAlerts?.[shipId];
  const unrestAlert = unrestAlerts?.[shipId];
  // #530 round 2: the server raises a population alert only on a printed threshold, and an unrest
  // alert only once unrest reaches 8.
  return (populationAlert != null && populationAlert.population === entry.population &&
      Array.isArray(populationThresholds) && populationThresholds.includes(entry.population)) ||
    (unrestAlert != null && entry.populationBefore > 0 && entry.population === 0 &&
      Number.isSafeInteger(shipUnrest) && shipUnrest >= 8);
}

/**
 * The server's unabsorbed damage draw on the system for one of the damage-drawing maintenance
 * steps the runner sent (`steps`: each `{ action, requestId }`), or undefined.
 */
export function maintenanceDrawDamagingSystem({ damageDraws, shipId, systemId, steps }) {
  const sent = new Set((steps ?? []).filter((step) => drawsDamage(step?.action)).map((step) => step.requestId));
  return (damageDraws ?? []).find((draw) =>
    draw?.shipId === shipId && draw.type === 'ship-damage' && draw.systemId === systemId && draw.recycled !== true &&
    typeof draw.requestId === 'string' && sent.has(draw.requestId));
}

/**
 * True only when the session records the system damaged and the server's damage draw for one of
 * the begin or riot maintenance steps the runner sent dealt it and was not absorbed. Damage no
 * such draw dealt (a facilitator's, an attack's, another step's, or none recorded) is a failure,
 * never a miss.
 */
export function systemDamagedByMaintenanceDraw({ shipDamage, damageDraws, shipId, systemId, steps }) {
  return shipDamage?.[shipId]?.damagedSystemIds?.includes(systemId) === true &&
    maintenanceDrawDamagingSystem({ damageDraws, shipId, systemId, steps }) !== undefined;
}

/**
 * Maintenance halves a ship's stores (rounding the loss down) when its Storage is
 * damaged. True only when the stores would cover the printed rations but the
 * halving a Storage damage card dealt leaves too little; a shortfall without
 * Storage damage, or one already there before the halving, is a failure.
 */
export function fullRationsLostToStorageDamage({ damagedSystemIds, resources, rations }) {
  if (!damagedSystemIds?.includes('storage')) return false;
  const halved = (value) => value - Math.floor(value / 2);
  const coversBefore = resources.food >= rations.food && resources.water >= rations.water;
  const coversAfter = halved(resources.food) >= rations.food && halved(resources.water) >= rations.water;
  return coversBefore && !coversAfter;
}

const AEGIS_WINGS = { 'fighter-wing-alpha': 'aegis-alpha-wing', 'fighter-wing-bravo': 'aegis-bravo-wing' };

/**
 * PC09 fighter slots: each AEGIS fighter committed at Short Range rolls one locked
 * server die, and a 1 or 2 destroys it. Returns every wing whose stored count is
 * not its launch count less those low dice, so bookkeeping drift is a failure and
 * only the dice can make a fighter-slot shortfall a miss. Empty means no drift.
 */
export function fighterCountDrift({ launched, stored, ranges }) {
  const shortDice = (ranges ?? []).filter(({ range }) => range === 'short-range').flatMap(({ dice }) => dice ?? []);
  return Object.entries(AEGIS_WINGS).flatMap(([wingId, sourceId]) => {
    const lowShortDice = shortDice.filter((entry) => entry.sourceId === sourceId &&
      new RegExp(`^${sourceId}-short-\\d+$`).test(entry.actionId) && entry.rolls?.[0] <= 2).length;
    const start = launched?.[wingId]?.count;
    const expected = start - lowShortDice;
    const count = stored?.[wingId]?.count;
    return count === expected ? [] : [{ wingId, launched: start, lowShortDice, expected, stored: count }];
  });
}

/**
 * PC09 (review N10): P.D.F. Short Range destroys a fighter only on a die of 1 or 2. True only when
 * the wing recorded no loss and the range receipt holds at least one P.D.F. Short die, every one of
 * which spared its fighter: the server's own dice explain the zero. Anything else is a failure.
 */
export function pdfShortDiceSparedEveryFighter({ losses, shortReceipt }) {
  const dice = (shortReceipt?.dice ?? []).filter(die => typeof die?.actionId === 'string' &&
    die.actionId.startsWith('pdf-escort-wing-short-'));
  return losses === 0 && dice.length > 0 && dice.every(die => Array.isArray(die.rolls) && die.rolls.length === 1 &&
    Number.isSafeInteger(die.rolls[0]) && die.rolls[0] >= 3 && die.rolls[0] <= 6);
}
