import {
  lockWolfRangeActions as lockCombatRangeActions,
  resolveLockedWolfRange as resolveCombatRange,
  type WolfCombatRange,
  type WolfFleetTargetId,
  type WolfRangeAction,
  type WolfRangeAssignment,
  type WolfRangeRollLock,
  type WolfCombatShip,
  type WolfRandomInt,
} from './wolfCombatMath';
import { WOLF_ATTACK_TARGET_IDS, type WolfAttackTargetId } from './wolfAttackPreparation';

export const WOLF_ATTACK_LIFECYCLE_STEPS = [
  'targeting', 'long-range', 'medium-range', 'short-range', 'boarding', 'resolved',
] as const;
export type WolfAttackLifecycleStep = typeof WOLF_ATTACK_LIFECYCLE_STEPS[number];

const NEXT_STEP: Readonly<Record<Exclude<WolfAttackLifecycleStep, 'resolved'>, WolfAttackLifecycleStep>> = {
  targeting: 'long-range',
  'long-range': 'medium-range',
  'medium-range': 'short-range',
  'short-range': 'boarding',
  boarding: 'resolved',
};

export function wolfAttackNextStep(step: WolfAttackLifecycleStep): WolfAttackLifecycleStep | null {
  return step === 'resolved' ? null : NEXT_STEP[step];
}

/** Only the existing base AEGIS Missile Launcher and PDL action policies enter PC07. */
export function aegisWolfRangeActions(input: Readonly<{
  range: WolfCombatRange;
  charges: readonly string[];
  damagedSystemIds: readonly string[];
  destroyed: boolean;
  upgrades: readonly string[];
  enrichedWarheads?: boolean;
}>): readonly WolfRangeAction[] {
  if (input.destroyed) return [];
  const charged = new Set(input.charges);
  const damaged = new Set(input.damagedSystemIds);
  const upgraded = new Set(input.upgrades);
  const actions: WolfRangeAction[] = [];

  if (charged.has('missile-launchers') && !damaged.has('missile-launchers')) {
    if (input.range === 'long-range') {
      actions.push({
        actionId: 'aegis-missile-launchers-long',
        sourceId: 'aegis-missile-launchers',
        range: input.range,
        fixedDamage: (upgraded.has('missile-launchers') ? 3 : 2) + (input.enrichedWarheads ? 1 : 0),
        maxTargets: 1,
      });
    } else if (input.range === 'medium-range') {
      const count = upgraded.has('missile-launchers') ? 5 : 4;
      actions.push({
        actionId: 'aegis-missile-launchers-medium',
        sourceId: 'aegis-missile-launchers',
        range: input.range,
        dice: { sides: 6, count, successAt: input.enrichedWarheads ? 4 : 5, damagePerSuccess: 1 },
        maxTargets: count,
      });
    }
  }

  if (charged.has('point-defence-lasers') && !damaged.has('point-defence-lasers')) {
    if (input.range === 'medium-range') {
      actions.push({
        actionId: 'aegis-point-defence-lasers-medium',
        sourceId: 'aegis-point-defence-lasers',
        range: input.range,
        dice: { sides: 6, count: 2, successAt: 4, damagePerSuccess: 1 },
        maxTargets: upgraded.has('point-defence-lasers') ? 3 : 2,
      });
    } else if (input.range === 'short-range') {
      actions.push({
        actionId: 'aegis-point-defence-lasers-short',
        sourceId: 'aegis-point-defence-lasers',
        range: input.range,
        dice: { sides: 6, count: 2, successAt: 2, damagePerSuccess: 1 },
        maxTargets: upgraded.has('point-defence-lasers') ? 3 : 2,
      });
    }
  }
  return actions;
}

/** #659 E4: why an AEGIS Battle Sheet weapon is not offered at this range. */
export type AegisRangeWeaponUnavailableReason = 'no-action-at-range' | 'uncharged' | 'damaged' | 'destroyed';

export type AegisRangeWeaponUnavailable = Readonly<{
  sourceId: 'aegis-missile-launchers' | 'aegis-point-defence-lasers';
  reason: AegisRangeWeaponUnavailableReason;
}>;

/**
 * The AEGIS Battle Sheet prints the Missile Launchers at Long and Medium Range and
 * the Point Defence Lasers at Medium and Short Range; each needs a charge and is
 * unusable while damaged. The same inputs as `aegisWolfRangeActions`.
 */
export function aegisWolfRangeUnavailableWeapons(input: Readonly<{
  range: WolfCombatRange;
  charges: readonly string[];
  damagedSystemIds: readonly string[];
  destroyed: boolean;
}>): readonly AegisRangeWeaponUnavailable[] {
  const weapons = [
    { sourceId: 'aegis-missile-launchers', systemId: 'missile-launchers', ranges: ['long-range', 'medium-range'] },
    { sourceId: 'aegis-point-defence-lasers', systemId: 'point-defence-lasers', ranges: ['medium-range', 'short-range'] },
  ] as const;
  const unavailable: AegisRangeWeaponUnavailable[] = [];
  for (const weapon of weapons) {
    const reason: AegisRangeWeaponUnavailableReason | undefined =
      !(weapon.ranges as readonly string[]).includes(input.range) ? 'no-action-at-range'
        : input.destroyed ? 'destroyed'
          : input.damagedSystemIds.includes(weapon.systemId) ? 'damaged'
            : !input.charges.includes(weapon.systemId) ? 'uncharged' : undefined;
    if (reason) unavailable.push({ sourceId: weapon.sourceId, reason });
  }
  return unavailable;
}

/** #659 E4: a range action as the operator chooses it, with its dice or fixed damage and target limit. */
export type WolfRangeActionChoiceOption = Readonly<{
  actionId: string;
  sourceId: string;
  range: WolfCombatRange;
  dice?: Readonly<{ count: number; successAt: number; damagePerHit: number }>;
  fixedDamage?: number;
  maxTargets: number;
}>;

export function wolfRangeActionChoiceOption(action: WolfRangeAction): WolfRangeActionChoiceOption {
  return {
    actionId: action.actionId,
    sourceId: action.sourceId,
    range: action.range,
    ...(action.dice
      ? { dice: { count: action.dice.count, successAt: action.dice.successAt, damagePerHit: action.dice.damagePerSuccess } }
      : { fixedDamage: action.fixedDamage! }),
    maxTargets: action.maxTargets,
  };
}

function boundedCount(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= 100;
}

/**
 * Batch D risk review 3, N4: the output guard for one offered action. It accepts
 * exactly what `wolfRangeActionChoiceOption` builds (the same five fields the
 * client accepts), so a field later added to the mapper is refused, not published.
 */
export function isWolfRangeActionChoiceOption(value: unknown, range: WolfCombatRange): value is WolfRangeActionChoiceOption {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const option = value as Record<string, unknown>;
  const hasDice = Object.hasOwn(option, 'dice');
  const keys = ['actionId', 'sourceId', 'range', hasDice ? 'dice' : 'fixedDamage', 'maxTargets'];
  if (Object.keys(option).length !== keys.length || !keys.every((key) => Object.hasOwn(option, key)) ||
      typeof option.actionId !== 'string' || option.actionId.length < 1 || option.actionId.length > 128 ||
      typeof option.sourceId !== 'string' || option.sourceId.length < 1 || option.sourceId.length > 128 ||
      option.range !== range || !Number.isSafeInteger(option.maxTargets) || (option.maxTargets as number) < 1) return false;
  if (!hasDice) return Number.isSafeInteger(option.fixedDamage) && (option.fixedDamage as number) >= 1;
  const dice = option.dice;
  if (typeof dice !== 'object' || dice === null || Array.isArray(dice)) return false;
  const profile = dice as Record<string, unknown>;
  return Object.keys(profile).length === 3 &&
    boundedCount(profile.count) && boundedCount(profile.successAt) && boundedCount(profile.damagePerHit);
}

/** Gorgoneion's charged Missile Array fires once at each range with range-specific accuracy. */
export function gorgoneionWolfRangeActions(input: Readonly<{
  range: WolfCombatRange;
  charged: boolean;
  damaged: boolean;
  destroyed: boolean;
}>): readonly WolfRangeAction[] {
  if (!input.charged || input.damaged || input.destroyed) return [];
  const successAt = input.range === 'long-range' ? 6 : input.range === 'medium-range' ? 5 : 4;
  return [{
    actionId: `gorgoneion-missile-array-${input.range.replace('-range', '')}`,
    sourceId: 'gorgoneion-missile-array',
    range: input.range,
    dice: { sides: 6, count: 3, successAt, damagePerSuccess: 1 },
    maxTargets: 3,
  }];
}

/** Highwall's fuelled cannon is available only at the two printed close ranges. */
export function highwallWolfRangeActions(input: Readonly<{
  range: WolfCombatRange;
  fuelled: boolean;
  destroyed: boolean;
}>): readonly WolfRangeAction[] {
  if (!input.fuelled || input.destroyed || input.range === 'long-range') return [];
  return [{
    actionId: `highwall-${input.range}`,
    sourceId: 'highwall',
    range: input.range,
    dice: { sides: 6, count: 1, successAt: 5, damagePerSuccess: 3 },
    maxTargets: 1,
  }];
}

/** Boa's selected action spends one Scrap for one damage against a legal live contact. */
export function boaWolfRangeActions(input: Readonly<{
  range: WolfCombatRange;
  scrapAvailable: number;
  destroyed: boolean;
}>): readonly WolfRangeAction[] {
  if (!Number.isSafeInteger(input.scrapAvailable) || input.scrapAvailable < 0 ||
      input.scrapAvailable < 1 || input.destroyed) return [];
  return [{
    actionId: `boa-${input.range}`,
    sourceId: 'boa',
    range: input.range,
    fixedDamage: 1,
    maxTargets: 1,
  }];
}

/** Persist this result when the use/pass choice locks. It is never regenerated for target selection. */
export function lockWolfRangeActions(
  range: WolfCombatRange,
  selectedActions: readonly WolfRangeAction[],
  random: WolfRandomInt,
): WolfRangeRollLock {
  return lockCombatRangeActions(range, selectedActions, random);
}

export function wolfRangeTargetSlots(lock: WolfRangeRollLock): readonly Readonly<{
  actionId: string;
  requiredTargets: number;
}>[] {
  return lock.dice.map(({ actionId, successes }) => ({ actionId, requiredTargets: successes }));
}

export function resolveLockedWolfRange(input: Readonly<{
  range: WolfCombatRange;
  actions: readonly WolfRangeAction[];
  locked: WolfRangeRollLock;
  assignments: readonly WolfRangeAssignment[];
  roster: readonly WolfCombatShip[];
}>) {
  return resolveCombatRange(input);
}

export function validateWolfBoardingDefenceChoice(available: number, chosen: number): number {
  if (!Number.isSafeInteger(available) || available < 0 ||
      !Number.isSafeInteger(chosen) || chosen < 0 || chosen > available) {
    throw new Error('Choose a whole number within the available Security Teams total.');
  }
  return chosen;
}

/** The Gorgoneion projector subtracts two from the selected target's final aggregate attack damage. */
export function reduceWolfDamageForForceField(
  damageByTarget: Readonly<Record<string, number>>,
  protectedTarget: WolfFleetTargetId,
): Readonly<{ damageByTarget: Readonly<Record<string, number>>; prevented: number }> {
  const damage = damageByTarget[protectedTarget] ?? 0;
  if (!Number.isSafeInteger(damage) || damage < 0) {
    throw new Error('The Force Field target must have a non-negative final damage total.');
  }
  const prevented = Math.min(2, damage);
  return {
    damageByTarget: { ...damageByTarget, [protectedTarget]: damage - prevented },
    prevented,
  };
}

export function chooseWolfForceFieldTarget(input: Readonly<{
  charged: boolean;
  targetShipId: string | null;
  activeTargetIds: readonly string[];
}>): Readonly<{ status: 'protected'; targetShipId: WolfAttackTargetId } | { status: 'unavailable' }> {
  if (!input.charged) {
    if (input.targetShipId !== null) {
      throw new Error('The uncharged Force Field Projector cannot select a target.');
    }
    return { status: 'unavailable' };
  }
  if (input.targetShipId === null ||
      !(WOLF_ATTACK_TARGET_IDS as readonly string[]).includes(input.targetShipId) ||
      !input.activeTargetIds.includes(input.targetShipId)) {
    throw new Error('Choose one active fleet target for the charged Force Field Projector.');
  }
  return { status: 'protected', targetShipId: input.targetShipId as WolfAttackTargetId };
}
