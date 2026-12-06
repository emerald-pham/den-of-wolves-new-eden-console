import { describe, expect, it } from 'vitest';
import { boardingTeamLossesByHolder } from './boardingDefenceHolders';

// #596 (596-A6): a boarding team that dies comes off the holder it was committed from. Teams roll in
// holder order (the ship's own, then each docked craft); a front-line die belongs to no committed team,
// so its loss comes off the ship's own teams first, then each craft in order.
describe('boarding Security Team losses by holder', () => {
  it('takes a dead craft team off the craft, not the ship', () => {
    expect(boardingTeamLossesByHolder({
      holders: [{ holder: 'ship', committed: 2, heldBack: 2 }, { holder: 'philia', committed: 2, heldBack: 1 }],
      rolls: [6, 6, 1, 6], frontLineDice: 0, securityCasualties: 1,
    })).toEqual({ ship: 0, philia: 1 });
  });

  it('reads two dice per team when the Militia doubles them', () => {
    expect(boardingTeamLossesByHolder({
      holders: [{ holder: 'ship', committed: 1, heldBack: 0 }, { holder: 'philia', committed: 1, heldBack: 0 }],
      rolls: [6, 1, 6, 6], frontLineDice: 0, securityCasualties: 1,
    })).toEqual({ ship: 1, philia: 0 });
  });

  it('takes front-line losses off the ship\'s own teams first, then the craft', () => {
    expect(boardingTeamLossesByHolder({
      holders: [{ holder: 'ship', committed: 1, heldBack: 0 }, { holder: 'philia', committed: 1, heldBack: 2 }],
      rolls: [6, 6, 1, 1], frontLineDice: 2, securityCasualties: 2,
    })).toEqual({ ship: 1, philia: 1 });
  });

  it('refuses a split that does not add up to the receipt\'s losses', () => {
    expect(() => boardingTeamLossesByHolder({
      holders: [{ holder: 'ship', committed: 2, heldBack: 0 }],
      rolls: [1, 6], frontLineDice: 0, securityCasualties: 2,
    })).toThrow();
  });
});
