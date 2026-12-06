import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'blacksmith',
  name: 'C.S.S. Blacksmith',
  shortName: 'Blacksmith',
  consoleName: 'C.S.S. Blacksmith',
  operator: 'Confederated People of Asia',
  operatorShort: 'C.P.A.',
  vesselType: 'Engineering shuttle',
  description: 'Repairs fleet consoles and carries the Icebreaker Engineer’s full cargo load.',
  captainRoleId: 'icebreaker-engineer',
  dismantlingReward: { resource: 'materials', amount: 3, recipient: 'target-ship' },
  consoleRepair: {
    callable: 'repairConsolesFromBlacksmith',
    ledger: 'blacksmithRepairs',
    maxConsolesPerShip: 2,
    maxHostShipsPerCycle: 2,
    operator: 'current-holder',
    rejectsFutureLedgerCycle: true,
    authorityRefusal: 'Only the current Blacksmith holder with live fleet-group and dock authority may repair during Coordination.',
  },
  boardingSupport: 'security-teams',
  cargoTransferTypes: ['securityTeams', 'ore', 'fuel', 'food', 'water', 'materials'],
  cargoTransfer: 'Security teams, strytium ore, fuel, food, water, and materials',
  initialDocking: { shipId: 'icebreaker', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Repair',
      phase: 'Coordination',
      effect: 'On one ship, repair up to 2 consoles at 4 materials each, or, with a ship player’s permission, damage consoles instead to gain 3 materials each.',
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
