import { describe, expect, it } from 'vitest';
import { boardingDieHolders, boardingHolderLines, boardingTeamLossesByHolder } from './boardingDefenceHolders';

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

// #596 round 2 (review S4a): the table reads which holder each boarding die and each lost team belongs to.
describe('boarding dice and losses named by holder', () => {
  it('names the holder of each die: committed teams in holder order, then the Militia front line', () => {
    expect(boardingDieHolders({
      holders: [{ holder: 'ship', committed: 1, heldBack: 0 }, { holder: 'philia', committed: 2, heldBack: 0 }],
      rolls: [6, 1, 6, 1, 1], frontLineDice: 2,
    })).toEqual(['ship', 'philia', 'philia', 'front-line', 'front-line']);
  });

  it('names both dice of a team the Militia doubles', () => {
    expect(boardingDieHolders({
      holders: [{ holder: 'ship', committed: 1, heldBack: 3 }, { holder: 'philia', committed: 1, heldBack: 0 }],
      rolls: [1, 4, 6, 6], frontLineDice: 0,
    })).toEqual(['ship', 'ship', 'philia', 'philia']);
  });

  it('writes one line per holder with its dice and its losses, and one for the front line', () => {
    expect(boardingHolderLines({ shipId: 'aegis',
      holders: [{ holder: 'ship', committed: 1, heldBack: 0 }, { holder: 'philia', committed: 2, heldBack: 0 }],
      rolls: [6, 1, 6, 1, 1, 1], frontLineDice: 3, losses: { ship: 1, philia: 2 },
    })).toEqual([
      { holder: 'ship', lost: 1, effect: 'AEGIS: 1 Security Team defended, die 6; 1 lost (1 to the Militia front line)' },
      { holder: 'philia', lost: 2,
        effect: 'F.S. Philia, docked at the AEGIS: 2 Security Teams defended, dice 1, 6; 2 lost (1 to the Militia front line)' },
      { holder: 'front-line', lost: 0, effect: 'Rosal Militia Leader front line: dice 1, 1, 1' },
    ]);
  });

  it('names a holder that defended with no team but lost one at the front line, and pairs doubled dice', () => {
    expect(boardingHolderLines({ shipId: 'aegis',
      holders: [{ holder: 'ship', committed: 0, heldBack: 2 }, { holder: 'pallas', committed: 1, heldBack: 0 }],
      rolls: [1, 4, 1], frontLineDice: 1, losses: { ship: 1, pallas: 1 },
    }).map(({ effect }) => effect)).toEqual([
      'AEGIS: no Security Teams defended; 1 lost (1 to the Militia front line)',
      'I.C.S.S. Pallas, docked at the AEGIS: 1 Security Team defended, dice 1 and 4; 1 lost',
      'Rosal Militia Leader front line: die 1',
    ]);
  });

  it('drops the dice from a line that would be too long for the attack results, and keeps its losses', () => {
    const lines = boardingHolderLines({ shipId: 'aegis',
      holders: [{ holder: 'ship', committed: 22, heldBack: 0 }, { holder: 'philia', committed: 1, heldBack: 0 }],
      rolls: Array.from({ length: 46 }, () => 6), frontLineDice: 0, losses: { ship: 0, philia: 0 },
    });
    expect(lines[0]).toEqual({ holder: 'ship', lost: 0, effect: 'AEGIS: 22 Security Teams defended; none lost' });
    expect(lines.every(({ effect }) => effect.length <= 160)).toBe(true);
  });
});
