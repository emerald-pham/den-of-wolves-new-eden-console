import type { WolfAttackMemberResult, WolfAttackMemberView } from '@/types/game';

const STAGE_ORDER: Readonly<Record<WolfAttackMemberResult['range'], number>> = {
  targeting: 0, long: 1, medium: 2, short: 3, boarding: 4,
};

/**
 * #596: every result a member reads, in attack order. A lapse line sent beside the results is the
 * first choice of its stage (the Commander's targeting rerolls, the Commander's boarding lead), so it
 * leads its stage; within a stage the stored order stays.
 */
export function wolfAttackResultsInOrder(
  view: Pick<WolfAttackMemberView, 'results' | 'lapseResults'>,
): readonly WolfAttackMemberResult[] {
  return [
    ...(view.lapseResults ?? []).map((result, index) => ({ result, key: STAGE_ORDER[result.range] * 2, index })),
    ...view.results.map((result, index) => ({ result, key: STAGE_ORDER[result.range] * 2 + 1, index })),
  ].sort((a, b) => a.key - b.key || a.index - b.index).map(({ result }) => result);
}
