import { expect, it } from 'vitest';
import { BOARDING_SUPPORT_CRAFT_NAMES } from '../../functions/src/boardingDefenceHolders';
import { vesselName } from '@/lib/personName';

// #596 round 2 (review S4a): the server names a docked craft in the boarding results by the same printed
// name the console shows for it.
it('names each boarding-support craft in the boarding results as the console does', () => {
  expect(Object.keys(BOARDING_SUPPORT_CRAFT_NAMES).sort()).toEqual(['ally', 'black-sheep', 'blacksmith', 'chacau',
    'chepu', 'condor', 'macaw', 'pallas', 'philia', 'wobbly']);
  for (const [craftId, name] of Object.entries(BOARDING_SUPPORT_CRAFT_NAMES)) expect(name).toBe(vesselName(craftId));
});
