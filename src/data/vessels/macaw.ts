import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'macaw',
  name: 'S.A.N.S. Macaw',
  shortName: 'Macaw',
  consoleName: 'S.A.N.S. Macaw',
  operator: 'South American Nations',
  operatorShort: 'S.A.N.S.',
  vesselType: 'Salvage shuttle',
  description: 'Repairs or salvages consoles with scrap for the Capybara Captain.',
  captainRoleId: 'capybara-captain',
  dismantlingReward: { resource: 'scrap', amount: 1, recipient: 'capybara' },
  boardingSupport: 'security-teams',
  cargoTransferTypes: ['securityTeams', 'ore', 'fuel', 'food', 'water', 'materials', 'scrap'],
  cargoTransfer: 'Security teams, strytium ore, fuel, food, water, materials, and scrap',
  initialDocking: { shipId: 'capybara', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Repair',
      phase: 'Coordination',
      effect: 'On one ship, repair up to 2 consoles at 1 scrap each, or, with a ship player’s permission, damage consoles instead to gain 1 scrap each.',
    },
    {
      name: 'Fuelled salvage',
      phase: 'Coordination',
      effect: 'When fuelled, repair or salvage consoles on a second ship.',
    },
    {
      name: 'Boarding defence',
      phase: 'Wolf attack',
      effect: 'The host ship can add this craft’s security teams to its boarding defence.',
    },
  ],
});
