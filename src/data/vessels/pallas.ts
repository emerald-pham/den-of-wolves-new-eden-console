import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'pallas',
  name: 'I.C.S.S. Pallas',
  shortName: 'Pallas',
  consoleName: 'I.C.S.S. Pallas',
  operator: 'Interstellar Council Service Navy',
  operatorShort: 'I.C.N.',
  vesselType: 'Assault shuttle',
  description: 'Moves security teams and reinforces boarding defence for the AEGIS Executive Officer.',
  captainRoleId: 'executive-officer',
  boardingSupport: 'security-teams+pallas-reroll+fuelled-relocation',
  cargoTransferTypes: ['securityTeams'],
  cargoTransfer: 'Security teams only',
  initialDocking: { shipId: 'aegis', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Cargo transfer',
      phase: 'Coordination',
      effect: 'Move security teams between the Pallas and its docked host ship.',
    },
    {
      name: 'Boarding defence',
      phase: 'Wolf attack',
      effect: 'The host ship can defend with this craft’s security teams and reroll up to 3 boarding dice.',
    },
    {
      name: 'Fuelled redeployment',
      phase: 'Wolf attack',
      effect: 'When fuelled, relocate to a chosen ship as the Boarding Action step begins.',
    },
  ],
});
