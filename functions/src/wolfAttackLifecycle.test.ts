import { describe, expect, it } from 'vitest';
import {
  aegisWolfRangeActions,
  aegisWolfRangeUnavailableWeapons,
  wolfRangeActionChoiceOption,
  isWolfRangeActionChoiceOption,
  boaWolfRangeActions,
  gorgoneionWolfRangeActions,
  highwallWolfRangeActions,
  lockWolfRangeActions,
  resolveLockedWolfRange,
  validateWolfBoardingDefenceChoice,
  wolfAttackNextStep,
} from './wolfAttackLifecycle';
import { wolfCombatRoster, resolveWolfTargeting } from './wolfCombatMath';
import { firstTurnWolfAttackComposition } from './wolfAttackComposition';

describe('resumable Wolf attack lifecycle primitives', () => {
  it('derives only charged, undamaged base AEGIS weapons and applies installed upgrades', () => {
    const actions = aegisWolfRangeActions({
      range: 'medium-range',
      charges: ['missile-launchers', 'point-defence-lasers'],
      damagedSystemIds: [],
      destroyed: false,
      upgrades: ['missile-launchers'],
    });

    expect(actions).toEqual([
      {
        actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers',
        range: 'medium-range', dice: { sides: 6, count: 5, successAt: 5, damagePerSuccess: 1 }, maxTargets: 5,
      },
      {
        actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers',
        range: 'medium-range', dice: { sides: 6, count: 2, successAt: 4, damagePerSuccess: 1 }, maxTargets: 2,
      },
    ]);
    expect(aegisWolfRangeActions({
      range: 'long-range', charges: ['missile-launchers'], damagedSystemIds: ['missile-launchers'],
      destroyed: false, upgrades: [],
    })).toEqual([]);
  });

  it('applies enriched warheads only to the current charged missile action', () => {
    expect(aegisWolfRangeActions({
      range: 'long-range', charges: ['missile-launchers'], damagedSystemIds: [], destroyed: false,
      upgrades: [], enrichedWarheads: true,
    })).toMatchObject([{ fixedDamage: 3 }]);
    expect(aegisWolfRangeActions({
      range: 'medium-range', charges: ['missile-launchers'], damagedSystemIds: [], destroyed: false,
      upgrades: ['missile-launchers'], enrichedWarheads: true,
    })).toMatchObject([{ dice: { count: 5, successAt: 4, damagePerSuccess: 1 } }]);
    expect(aegisWolfRangeActions({
      range: 'medium-range', charges: ['missile-launchers'], damagedSystemIds: [], destroyed: false,
      upgrades: [], enrichedWarheads: false,
    })).toMatchObject([{ dice: { count: 4, successAt: 5, damagePerSuccess: 1 } }]);
  });

  it('derives Gorgoneion, Highwall and Boa range actions from their own current prerequisites', () => {
    expect(gorgoneionWolfRangeActions({ range: 'medium-range', charged: true, damaged: false, destroyed: false })).toEqual([
      { actionId: 'gorgoneion-missile-array-medium', sourceId: 'gorgoneion-missile-array',
        range: 'medium-range', dice: { sides: 6, count: 3, successAt: 5, damagePerSuccess: 1 }, maxTargets: 3 },
    ]);
    expect(gorgoneionWolfRangeActions({ range: 'short-range', charged: true, damaged: false, destroyed: false }))
      .toMatchObject([{ dice: { count: 3, successAt: 4 } }]);
    expect(gorgoneionWolfRangeActions({ range: 'long-range', charged: false, damaged: false, destroyed: false })).toEqual([]);

    expect(highwallWolfRangeActions({ range: 'medium-range', fuelled: true, destroyed: false })).toEqual([
      { actionId: 'highwall-medium-range', sourceId: 'highwall', range: 'medium-range',
        dice: { sides: 6, count: 1, successAt: 5, damagePerSuccess: 3 }, maxTargets: 1 },
    ]);
    expect(highwallWolfRangeActions({ range: 'long-range', fuelled: true, destroyed: false })).toEqual([]);
    expect(highwallWolfRangeActions({ range: 'short-range', fuelled: false, destroyed: false })).toEqual([]);

    expect(boaWolfRangeActions({ range: 'short-range', scrapAvailable: 1, destroyed: false })).toEqual([
      { actionId: 'boa-short-range', sourceId: 'boa', range: 'short-range', fixedDamage: 1, maxTargets: 1 },
    ]);
    expect(boaWolfRangeActions({ range: 'short-range', scrapAvailable: 0, destroyed: false })).toEqual([]);
    expect(boaWolfRangeActions({ range: 'short-range', scrapAvailable: 1, destroyed: true })).toEqual([]);
  });

  it('locks all range dice before revealing only hit slots, then applies assignments without rerolling', () => {
    const actions = aegisWolfRangeActions({
      range: 'medium-range', charges: ['missile-launchers', 'point-defence-lasers'],
      damagedSystemIds: [], destroyed: false, upgrades: [],
    });
    let randomCalls = 0;
    const locked = lockWolfRangeActions('medium-range', actions, (upperBound) => {
      randomCalls += 1;
      return upperBound - 1;
    });
    expect(locked.dice.map(({ actionId, successes }) => ({ actionId, successes }))).toEqual([
      { actionId: 'aegis-missile-launchers-medium', successes: 4 },
      { actionId: 'aegis-point-defence-lasers-medium', successes: 2 },
    ]);
    expect(randomCalls).toBe(6);

    const roster = wolfCombatRoster(resolveWolfTargeting(firstTurnWolfAttackComposition(), {}, undefined, () => 0));
    const assignmentTargets = roster.slice(0, 6).map(({ instanceId }) => instanceId);
    const result = resolveLockedWolfRange({
      range: 'medium-range', actions, locked,
      assignments: [
        { actionId: actions[0]!.actionId, targetInstanceIds: assignmentTargets.slice(0, 4) },
        { actionId: actions[1]!.actionId, targetInstanceIds: assignmentTargets.slice(4, 6) },
      ],
      roster,
    });
    expect(randomCalls).toBe(6);
    expect(result.receipt.dice).toHaveLength(2);
    expect(result.receipt.damageByInstance).toEqual(Object.fromEntries(assignmentTargets.map((id) => [id, 1])));
  });

  it('enforces each printed step in order and validates the entitled boarding defence count', () => {
    expect(wolfAttackNextStep('targeting')).toBe('long-range');
    expect(wolfAttackNextStep('long-range')).toBe('medium-range');
    expect(wolfAttackNextStep('medium-range')).toBe('short-range');
    expect(wolfAttackNextStep('short-range')).toBe('boarding');
    expect(wolfAttackNextStep('boarding')).toBe('resolved');
    expect(wolfAttackNextStep('resolved')).toBeNull();
    expect(validateWolfBoardingDefenceChoice(4, 0)).toBe(0);
    expect(validateWolfBoardingDefenceChoice(4, 3)).toBe(3);
    expect(() => validateWolfBoardingDefenceChoice(4, 5)).toThrow(/available security teams/i);
    expect(() => validateWolfBoardingDefenceChoice(-1, 0)).toThrow(/available security teams/i);
  });
});

// #659 E4: the use/pass list says, beside each weapon, its dice, threshold and
// damage at this range (AEGIS Battle Sheet), and why a Battle Sheet weapon is not offered.
describe('AEGIS range weapon choices explain themselves (#659 E4)', () => {
  const base = { charges: ['missile-launchers', 'point-defence-lasers'], damagedSystemIds: [], destroyed: false, upgrades: [] };

  it('describes a dice weapon by its dice, threshold, damage per hit and target limit', () => {
    const [missiles, lasers] = aegisWolfRangeActions({ ...base, range: 'medium-range',
      upgrades: ['missile-launchers'], enrichedWarheads: true });
    expect(wolfRangeActionChoiceOption(missiles!)).toEqual({ actionId: 'aegis-missile-launchers-medium',
      sourceId: 'aegis-missile-launchers', range: 'medium-range',
      dice: { count: 5, successAt: 4, damagePerHit: 1 }, maxTargets: 5 });
    expect(wolfRangeActionChoiceOption(lasers!)).toEqual({ actionId: 'aegis-point-defence-lasers-medium',
      sourceId: 'aegis-point-defence-lasers', range: 'medium-range',
      dice: { count: 2, successAt: 4, damagePerHit: 1 }, maxTargets: 2 });
  });

  it('describes a fixed-damage weapon by its damage and target limit', () => {
    const [missiles] = aegisWolfRangeActions({ ...base, range: 'long-range' });
    expect(wolfRangeActionChoiceOption(missiles!)).toEqual({ actionId: 'aegis-missile-launchers-long',
      sourceId: 'aegis-missile-launchers', range: 'long-range', fixedDamage: 2, maxTargets: 1 });
  });

  it('names why each Battle Sheet weapon is not offered at this range', () => {
    expect(aegisWolfRangeUnavailableWeapons({ ...base, range: 'medium-range' })).toEqual([]);
    expect(aegisWolfRangeUnavailableWeapons({ ...base, range: 'long-range' })).toEqual([
      { sourceId: 'aegis-point-defence-lasers', reason: 'no-action-at-range' },
    ]);
    expect(aegisWolfRangeUnavailableWeapons({ ...base, range: 'short-range', charges: [] })).toEqual([
      { sourceId: 'aegis-missile-launchers', reason: 'no-action-at-range' },
      { sourceId: 'aegis-point-defence-lasers', reason: 'uncharged' },
    ]);
    expect(aegisWolfRangeUnavailableWeapons({ ...base, range: 'medium-range',
      charges: ['point-defence-lasers'], damagedSystemIds: ['point-defence-lasers'] })).toEqual([
      { sourceId: 'aegis-missile-launchers', reason: 'uncharged' },
      { sourceId: 'aegis-point-defence-lasers', reason: 'damaged' },
    ]);
    expect(aegisWolfRangeUnavailableWeapons({ ...base, range: 'medium-range', destroyed: true })).toEqual([
      { sourceId: 'aegis-missile-launchers', reason: 'destroyed' },
      { sourceId: 'aegis-point-defence-lasers', reason: 'destroyed' },
    ]);
  });
  // Batch D risk review 3, N4: the server's output guard checks each offered action
  // field by field, so a field later added to the mapper cannot reach the operator
  // unreviewed. It accepts exactly what the mapper builds today.
  it('accepts exactly the offered action shape the mapper builds, and nothing else (N4)', () => {
    const offered = [
      ...aegisWolfRangeActions({ ...base, range: 'long-range' }),
      ...aegisWolfRangeActions({ ...base, range: 'medium-range', upgrades: ['missile-launchers', 'point-defence-lasers'] }),
      ...gorgoneionWolfRangeActions({ range: 'short-range', charged: true, damaged: false, destroyed: false }),
      ...highwallWolfRangeActions({ range: 'medium-range', fuelled: true, destroyed: false }),
    ].map(wolfRangeActionChoiceOption);
    expect(offered.length).toBeGreaterThanOrEqual(5);
    for (const option of offered) expect(isWolfRangeActionChoiceOption(option, option.range)).toBe(true);

    const dice = { actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers',
      range: 'medium-range', dice: { count: 2, successAt: 4, damagePerHit: 1 }, maxTargets: 2 };
    const fixed = { actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
      range: 'long-range', fixedDamage: 2, maxTargets: 1 };
    for (const [value, range] of [
      [{ ...dice, rolls: [6, 1] }, 'medium-range'],
      [{ ...dice, actorUid: 'xo-1' }, 'medium-range'],
      [{ ...dice, dice: { ...dice.dice, rolls: [6] } }, 'medium-range'],
      [{ ...dice, dice: { count: 2, successAt: 4 } }, 'medium-range'],
      [{ ...dice, dice: { count: 0, successAt: 4, damagePerHit: 1 } }, 'medium-range'],
      [{ ...dice, fixedDamage: 2 }, 'medium-range'],
      [{ actionId: dice.actionId, sourceId: dice.sourceId, range: dice.range, dice: dice.dice }, 'medium-range'],
      [{ ...dice, maxTargets: 0 }, 'medium-range'],
      [dice, 'short-range'],
      [{ ...dice, actionId: '' }, 'medium-range'],
      [{ ...fixed, fixedDamage: 0 }, 'long-range'],
      [{ ...fixed, fixedDamage: '2' }, 'long-range'],
      [{ actionId: fixed.actionId, sourceId: fixed.sourceId, range: fixed.range }, 'long-range'],
      [null, 'long-range'],
      [[fixed], 'long-range'],
    ] as const) {
      expect(isWolfRangeActionChoiceOption(value, range)).toBe(false);
    }
  });
});
