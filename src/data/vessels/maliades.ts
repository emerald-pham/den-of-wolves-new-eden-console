import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'maliades',
  name: 'F.S.F. Maliades',
  shortName: 'Maliades',
  consoleName: 'F.S.F. Maliades',
  operator: 'Federated Atlantic Syndicate',
  operatorShort: 'F.A.S.',
  vesselType: 'Escort fighter',
  description: 'A three-damage escort fighter launched by the Dione Engineer.',
  captainRoleId: 'dione-engineer',
  wolfAttackRole: 'battle-table',
  launchSystemId: 'fighter-bay',
  initialDocking: { shipId: 'dione', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Damage capacity',
      phase: 'Team',
      effect: 'Track up to 3 damage. At 3 damage the Maliades is destroyed. If fuelled at a Shuttle Bay in the Team phase, repair damage at 1 material per point.',
    },
    {
      name: 'Medium range',
      phase: 'Wolf attack',
      effect: 'Do either or both: roll at most 1 die, where a 4+ hits a ship other than the one you shift for 1 damage and a 1, 2 or 3 deals 1 damage to the Maliades; and move 1 Wolf Ship’s target number up or down by 1, wrapping between 1 and 6.',
    },
    {
      name: 'Short range',
      phase: 'Wolf attack',
      effect: 'Roll up to 2 dice: each 2+ deals 1 damage to a different target, and each 1 rolled costs the Maliades 1 damage.',
    },
  ],
});
