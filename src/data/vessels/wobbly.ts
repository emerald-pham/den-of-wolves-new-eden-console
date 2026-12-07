import { defineShuttle } from './templates';

/**
 * The printed Union sheets identify separate ship/shuttle pairings but do not
 * name which pairing owns Wobbly; its session docking stays facilitator-set.
 */
export default defineShuttle({
  id: 'wobbly',
  name: 'U.S. Wobbly',
  shortName: 'Wobbly',
  consoleName: 'U.S. Wobbly',
  operator: 'Joint Engineering Union',
  operatorShort: 'J.E.U.',
  vesselType: 'Service shuttle',
  description: 'Recharges consoles and carries full cargo for the Quellon / Refinery Union Engineer.',
  captainRoleId: 'joint-engineering-quellon-refinery',
  boardingSupport: 'security-teams',
  availability: 'gm-controlled',
  cargoTransferTypes: ['securityTeams', 'ore', 'fuel', 'food', 'water', 'materials'],
  cargoTransfer: 'Security teams, strytium ore, fuel, food, water, and materials',
  operations: [
    {
      name: 'Recharge',
      phase: 'Coordination',
      effect: 'When fuelled, charge one console per coordination phase. A console with an immediate maintenance effect resolves immediately.',
    },
    {
      name: 'Boarding defence',
      phase: 'Wolf attack',
      effect: 'The host ship can add this craft’s security teams to its boarding defence.',
    },
  ],
});
