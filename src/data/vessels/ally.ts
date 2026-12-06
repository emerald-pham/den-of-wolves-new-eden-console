import { defineShuttle } from './templates';

/**
 * The printed Union sheets identify separate ship/shuttle pairings but do not
 * name which pairing owns Ally; its session docking stays facilitator-set.
 */
export default defineShuttle({
  id: 'ally',
  name: 'U.S. Ally',
  shortName: 'Ally',
  consoleName: 'U.S. Ally',
  operator: 'Joint Engineering Union',
  operatorShort: 'J.E.U.',
  vesselType: 'Engineering shuttle',
  description: 'Repairs fleet consoles and carries full cargo for the Shepherd / Icebreaker Union Engineer.',
  captainRoleId: 'joint-engineering-shepherd-icebreaker',
  dismantlingReward: { resource: 'materials', amount: 3, recipient: 'target-ship' },
  boardingSupport: 'security-teams',
  availability: 'gm-controlled',
  cargoTransferTypes: ['securityTeams', 'ore', 'fuel', 'food', 'water', 'materials'],
  cargoTransfer: 'Security teams, strytium ore, fuel, food, water, and materials',
  operations: [
    {
      name: 'Repair',
      phase: 'Coordination',
      effect: 'Repair up to 2 consoles on one ship at 4 materials per console, or, with a ship player’s permission, damage one console to gain 3 materials.',
      // P385 owns permissioned dismantling; P384 exposes only the released repair action.
      surfaceEffect: 'Repair up to 2 consoles on one ship for 4 materials each.',
    },
    {
      name: 'Fuelled repair',
      phase: 'Coordination',
      effect: 'When fuelled, repair consoles on a second ship.',
    },
    {
      name: 'Boarding defence',
      phase: 'Wolf attack',
      effect: 'The host ship can add this craft’s security teams to its boarding defence.',
    },
  ],
});
