import { wolfShipForId } from '../../functions/src/wolfShipCatalog';
import type {
  WolfAttackMemberContact,
  WolfAttackMemberLockedRoll,
  WolfRangeActionOption,
  WolfRangeWeaponUnavailable,
} from '@/types/game';

/**
 * #659 E4/E5: the plain words beside the AEGIS range choices and the Wolf ship
 * cards. The numbers come from the server projection; this module only words them.
 */

export function rangeWeaponLabel(sourceId: string): string {
  if (sourceId === 'aegis-missile-launchers') return 'Missile launchers';
  if (sourceId === 'aegis-point-defence-lasers') return 'Point-defence lasers';
  if (sourceId === 'aegis-alpha-wing') return 'Alpha Fighter Wing';
  if (sourceId === 'aegis-bravo-wing') return 'Bravo Fighter Wing';
  if (sourceId === 'highwall') return 'Highwall Cannon';
  if (sourceId === 'gorgoneion-missile-array') return 'Gorgoneion Missile Array';
  if (sourceId === 'boa') return 'Boa Scrap Strike';
  if (sourceId === 'pdf-escort-wing') return 'PDF Escort Wing';
  if (sourceId === 'maliades') return 'Maliades';
  return sourceId.replaceAll('-', ' ');
}

export function fleetShipLabel(shipId: string): string {
  return shipId.replaceAll('-', ' ').toUpperCase();
}

/** "long-range", "long" → "Long Range". */
export function rangeTitle(range: string): string {
  const name = range.replace('-range', '');
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} Range`;
}

/** Table parity C3: "contact-2" reads as "Wolf contact 2", the name the attack results use. */
export function contactLabel(contactId: string): string {
  const number = /^contact-([1-9]\d*)$/.exec(contactId)?.[1];
  return number ? `Wolf contact ${number}` : contactId;
}

export function wolfShipLabel(wolfShipId: string): string {
  return wolfShipForId(wolfShipId)?.label ?? wolfShipId.replaceAll('-', ' ');
}

/**
 * #645: a Wolf ship in the facilitator's records by the contact number the attack results use
 * and its card name ("Wolf contact 4 // Wolf Destroyer"), never its combat instance id
 * ("3:wolf-destroyer", roster index then card id). An id of another form reads by its card alone.
 */
export function wolfInstanceLabel(instanceId: string, wolfShipId?: string): string {
  const match = /^(0|[1-9]\d*):(wolf-[a-z-]+)$/.exec(instanceId);
  const ship = [match?.[2], wolfShipId].find((id) => id !== undefined && wolfShipForId(id) !== undefined);
  const label = ship ? wolfShipLabel(ship) : 'Wolf ship';
  return match ? `${contactLabel(`contact-${Number(match[1]) + 1}`)} // ${label}` : label;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * E4: dice, threshold, damage and target limit, as the AEGIS Battle Sheet prints them.
 * Batch D risk review 3, N8: each hit lands on a different target, so the dice
 * count caps the targets. The upgraded lasers' printed "+1 target" cannot add a
 * third target to two dice; that is an open rules question, so it is not promised.
 */
export function weaponProfileText(action: WolfRangeActionOption): string | null {
  if (action.dice) {
    const { count, successAt, damagePerHit } = action.dice;
    const reachable = Math.min(count, action.maxTargets ?? 1);
    const spread = reachable > 1
      ? `, each hit on a different target, up to ${plural(reachable, 'target', 'targets')}`
      : ', on 1 target';
    return `Roll ${plural(count, 'die', 'dice')}; each roll of ${successAt}+ deals ${damagePerHit} damage${spread}.`;
  }
  if (typeof action.fixedDamage === 'number' && typeof action.maxTargets === 'number') {
    return `No dice: ${action.fixedDamage} damage to ${plural(action.maxTargets, 'target', 'targets')}.`;
  }
  return null;
}

/** E4: why a Battle Sheet weapon is not offered at this range. */
export function weaponUnavailableText(weapon: WolfRangeWeaponUnavailable, range: string): string {
  const label = rangeWeaponLabel(weapon.sourceId);
  switch (weapon.reason) {
    case 'no-action-at-range': return `${label}: no ${rangeTitle(range)} action on the AEGIS Battle Sheet.`;
    case 'uncharged': return `${label}: not charged. Weapons are charged during maintenance.`;
    case 'damaged': return `${label}: damaged, so it cannot fire until it is repaired.`;
    case 'destroyed': return `${label}: the AEGIS is destroyed.`;
  }
}

/** E5: the card's damage left, or that it is destroyed. */
export function contactDamageText(contact: WolfAttackMemberContact): string {
  return contact.destroyed ? 'destroyed' : `${contact.damageLeft} of ${contact.damageCapacity} damage left`;
}

/** E5: one line naming the card, its target (or when it gets one, N5) and its damage left. */
export function contactSummaryText(contact: WolfAttackMemberContact): string {
  const target = contact.targetShipId === undefined
    ? 'target set at Targeting' : `attacking ${fleetShipLabel(contact.targetShipId)}`;
  return `${contactLabel(contact.contactId)} — ${wolfShipLabel(contact.wolfShipId)} — ${target} — ${contactDamageText(contact)}`;
}

/**
 * Batch D risk review 4, D4-3: the attacked part's cards keep a dialled contact's
 * committed target until the range commits (N1); an operator's panel says why.
 */
export const COMMANDER_DIAL_PENDING_NOTE = 'Commander dial pending: the new target shows when this range commits.';

/** E5: what destroying this card does at the current range. */
export function contactEffectText(contact: WolfAttackMemberContact, range: string): string | null {
  const effect = contact.rangeEffect;
  if (!effect) return null;
  if (!effect.canBeDamaged || effect.ifDestroyed.kind === 'cannot-take-damage') {
    return `Cannot take damage at ${rangeTitle(range)}.`;
  }
  return effect.ifDestroyed.kind === 'target-damage'
    ? `If destroyed at ${rangeTitle(range)}: ${effect.ifDestroyed.amount} damage to ` +
      `${contact.targetShipId === undefined ? 'its target' : fleetShipLabel(contact.targetShipId)}.`
    : `If destroyed at ${rangeTitle(range)}: no effect.`;
}

/** The fighter wings whose fighters each roll one die at Short Range and are lost on a 1 or 2. */
const SHORT_RANGE_FIGHTER_SOURCES: ReadonlySet<string> = new Set(['aegis-alpha-wing', 'aegis-bravo-wing', 'pdf-escort-wing']);

/**
 * Batch D risk review 3, N7, and review 4, D4-1: at Short Range each AEGIS or PDF
 * Escort Wing fighter rolls one die and a 1 or 2 destroys that fighter (Fighter Wing
 * and PDF Escort Fighter Wing sheets; `resolveAegisFighterWingShort` and the PDF
 * escort state's Short Range loss).
 */
function shortFighterLossText(roll: WolfAttackMemberLockedRoll, range: string | undefined): string {
  if (range?.replace('-range', '') !== 'short' || !SHORT_RANGE_FIGHTER_SOURCES.has(roll.sourceId)) return '';
  const lost = roll.faces.filter((face) => face <= 2).length;
  return lost > 0
    ? ` Each 1 or 2 at Short Range destroys a fighter: ${plural(lost, 'fighter', 'fighters')} lost.` : '';
}

/**
 * #659, the D4-1 follow-up: the Maliades sheet costs the Maliades 1 damage for each
 * 1, 2 or 3 at Medium Range and each 1 at Short Range. The server applies the same
 * per-face `selfDamage` from the locked die (`resolveMaliadesMedium` and
 * `resolveMaliadesShort` in functions/src/maliadesState.ts).
 */
function maliadesSelfDamageText(roll: WolfAttackMemberLockedRoll, range: string | undefined): string {
  const name = range?.replace('-range', '');
  if (roll.sourceId !== 'maliades' || (name !== 'medium' && name !== 'short')) return '';
  const [faces, worst] = name === 'medium' ? ['1, 2 or 3', 3] : ['1', 1];
  const damage = roll.faces.filter((face) => face <= worst).length;
  return damage > 0
    ? ` Each ${faces} at ${rangeTitle(name)} damages the Maliades: ${damage} damage to the Maliades.` : '';
}

/** C3-L: the faces of one locked action, after the lock only, with any fighters (N7) or Maliades damage it cost. */
export function lockedRollText(roll: WolfAttackMemberLockedRoll, range?: string): string {
  const hits = `${plural(roll.hits, 'hit', 'hits')} of ${roll.damagePerHit} damage`;
  return roll.faces.length > 0
    ? `${rangeWeaponLabel(roll.sourceId)} rolled ${roll.faces.join(', ')}: ${hits}.` +
      `${shortFighterLossText(roll, range)}${maliadesSelfDamageText(roll, range)}`
    : `${rangeWeaponLabel(roll.sourceId)}: no dice, ${hits}.`;
}
