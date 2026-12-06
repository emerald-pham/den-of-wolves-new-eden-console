import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'philia',
  name: 'F.S. Philia',
  shortName: 'Philia',
  consoleName: 'F.S. Philia',
  operator: 'Federated Atlantic Syndicate',
  operatorShort: 'F.A.S.',
  vesselType: 'Engineering shuttle',
  description: 'Repairs or scraps ship consoles for the Dione Engineer.',
  captainRoleId: 'dione-engineer',
  dismantlingReward: { resource: 'materials', amount: 3, recipient: 'target-ship' },
  consoleRepair: {
    callable: 'repairConsolesFromPhilia',
    ledger: 'philiaRepairs',
    maxConsolesPerShip: 2,
    maxHostShipsPerCycle: 2,
    operator: 'owner-console',
    rejectsFutureLedgerCycle: false,
    authorityRefusal: 'Only the current Dione Engineer holding Philia at its in-group dock may repair during Coordination.',
  },
  boardingSupport: 'security-teams',
  cargoTransferTypes: ['securityTeams', 'ore', 'fuel', 'food', 'water', 'materials'],
  cargoTransfer: 'Security teams, strytium ore, fuel, food, water, and materials',
  initialDocking: { shipId: 'dione', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Repair',
      phase: 'Coordination',
      effect: 'Repair up to 2 consoles on one ship at 4 materials per console, or, with a ship player’s permission, damage one console to gain 3 materials.',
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
