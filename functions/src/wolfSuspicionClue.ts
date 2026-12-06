export const WOLF_CLUE_TIERS = [
  'none',
  'natural-change',
  'wolf-activity',
  'wolf-activity-hint',
  'strong-hint',
  'traitor-name',
] as const;

export type WolfClueTier = typeof WOLF_CLUE_TIERS[number];

export interface WolfSuspicionClueResult {
  readonly oldSuspicion: number;
  readonly increment: number;
  readonly newSuspicion: number;
  readonly roll: number;
  readonly total: number;
  readonly clueTier: WolfClueTier;
  readonly facilitatorInstruction: string;
}

/**
 * The facilitator's instruction for each clue band, in the project's own
 * words. Stored clue records keep the sentence of the release that wrote them,
 * so readers match a record by its band and show this current wording.
 */
export const WOLF_CLUE_INSTRUCTIONS = {
  none: 'Nothing.',
  'natural-change': 'Let someone notice the change, made to look accidental or natural.',
  'wolf-activity': 'Tell someone a Wolf was behind this.',
  'wolf-activity-hint': 'Tell someone a Wolf was behind this, and add a hint about who.',
  'strong-hint': 'Give someone a strong hint.',
  'traitor-name': "Give someone the traitor's name.",
} as const satisfies Readonly<Record<WolfClueTier, string>>;

const CLUE_BANDS = [
  { maximum: 6, clueTier: 'none' },
  { maximum: 11, clueTier: 'natural-change' },
  { maximum: 15, clueTier: 'wolf-activity' },
  { maximum: 19, clueTier: 'wolf-activity-hint' },
  { maximum: 23, clueTier: 'strong-hint' },
  { maximum: Number.POSITIVE_INFINITY, clueTier: 'traitor-name' },
] as const satisfies readonly {
  readonly maximum: number;
  readonly clueTier: WolfClueTier;
}[];

/** The clue band a suspicion-plus-roll total falls in. */
export function wolfClueTierForTotal(total: number): WolfClueTier {
  return CLUE_BANDS.find((candidate) => total <= candidate.maximum)!.clueTier;
}

/**
 * Apply a printed Wolf-action suspicion increment before resolving its one d6
 * clue roll. The caller owns random sampling and persistence.
 */
export function resolveWolfSuspicionClue(
  oldSuspicion: number,
  increment: number,
  roll: number,
): WolfSuspicionClueResult {
  if (!Number.isSafeInteger(oldSuspicion) || oldSuspicion < 0 ||
      !Number.isSafeInteger(increment) || increment <= 0 ||
      !Number.isSafeInteger(roll) || roll < 1 || roll > 6 ||
      oldSuspicion > Number.MAX_SAFE_INTEGER - increment) {
    throw new Error('Wolf suspicion and clue inputs must be canonical safe integers.');
  }
  const newSuspicion = oldSuspicion + increment;
  if (newSuspicion > Number.MAX_SAFE_INTEGER - roll) {
    throw new Error('The Wolf suspicion clue total exceeds the safe integer range.');
  }
  const total = newSuspicion + roll;
  const clueTier = wolfClueTierForTotal(total);
  return {
    oldSuspicion,
    increment,
    newSuspicion,
    roll,
    total,
    clueTier,
    facilitatorInstruction: WOLF_CLUE_INSTRUCTIONS[clueTier],
  };
}
