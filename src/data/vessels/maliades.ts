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
      effect: 'Shift 1 Wolf Ship’s target number by +1 or −1, with 1 and 6 wrapping round; and/or roll up to 1 die: a 4+ deals 1 damage to a different target, and each 1, 2, or 3 rolled costs the Maliades 1 damage.',
    },
    {
      name: 'Short range',
      phase: 'Wolf attack',
      effect: 'Roll up to 2 dice: each 2+ deals 1 damage to a different target, and each 1 rolled costs the Maliades 1 damage.',
    },
  ],
});
