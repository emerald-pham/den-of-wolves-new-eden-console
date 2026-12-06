import { expect, it } from 'vitest';
import {
  WOLF_CLUE_INSTRUCTIONS as serverInstructions,
  WOLF_CLUE_TIERS,
  wolfClueTierForTotal as serverTierForTotal,
} from '../../functions/src/wolfSuspicionClue';
import { WOLF_CLUE_INSTRUCTIONS, wolfClueTierForTotal } from './wolfClue';

it('shows the same clue wording the server writes for every band (#681)', () => {
  for (const tier of WOLF_CLUE_TIERS) {
    expect(WOLF_CLUE_INSTRUCTIONS[tier]).toBe(serverInstructions[tier]);
  }
});

it('places every total in the same clue band as the server (#681)', () => {
  for (let total = 0; total <= 40; total += 1) {
    expect(wolfClueTierForTotal(total)).toBe(serverTierForTotal(total));
  }
});
