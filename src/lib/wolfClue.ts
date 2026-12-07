import type { WolfClueTier } from '@/types/game';

/**
 * The facilitator's instruction for each Wolf suspicion clue band, in the
 * project's own words. It matches functions/src/wolfSuspicionClue.ts. A stored
 * clue record keeps the sentence of the release that wrote it, so the console
 * reads the record's band and shows this current wording.
 */
export const WOLF_CLUE_INSTRUCTIONS: Readonly<Record<WolfClueTier, string>> = {
  none: 'Nothing.',
  'natural-change': 'Let someone notice the change, made to look accidental or natural.',
  'wolf-activity': 'Tell someone a Wolf was behind this.',
  'wolf-activity-hint': 'Tell someone a Wolf was behind this, and add a hint about who.',
  'strong-hint': 'Give someone a strong hint.',
  'traitor-name': "Give someone the traitor's name.",
};

/** The clue band a suspicion-plus-roll total falls in. */
export function wolfClueTierForTotal(total: number): WolfClueTier {
  return total <= 6 ? 'none'
    : total <= 11 ? 'natural-change'
      : total <= 15 ? 'wolf-activity'
        : total <= 19 ? 'wolf-activity-hint'
          : total <= 23 ? 'strong-hint'
            : 'traitor-name';
}

/** A stored clue sentence of any release: non-empty and bounded. */
export function isStoredWolfClueSentence(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 160;
}
