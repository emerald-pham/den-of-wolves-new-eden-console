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
