import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'chacau',
  name: 'G.S. Chacau',
  shortName: 'Chacau',
  consoleName: 'G.S. Chacau',
  operator: 'Gliese',
  operatorShort: 'G.S.',
  vesselType: 'Engineering shuttle',
  description: 'Repairs fleet consoles and carries full cargo for the Refinery 124 Engineer.',
  captainRoleId: 'refinery-124-engineer',
  dismantlingReward: { resource: 'materials', amount: 3, recipient: 'target-ship' },
  boardingSupport: 'security-teams',
  cargoTransferTypes: ['securityTeams', 'ore', 'fuel', 'food', 'water', 'materials'],
  cargoTransfer: 'Security teams, strytium ore, fuel, food, water, and materials',
  initialDocking: { shipId: 'refinery-124', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Repair',
      phase: 'Coordination',
      effect: 'On one ship, repair up to 2 consoles at 4 materials each, or, with a ship player’s permission, damage consoles instead to gain 3 materials each.',
      // P385 owns permissioned dismantling; P383 exposes only the released repair action.
      surfaceEffect: 'On one ship, repair up to 2 consoles at 4 materials each.',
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
