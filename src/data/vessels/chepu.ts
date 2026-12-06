import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'chepu',
  name: 'P.D.S. Chepu',
  shortName: 'Chepu',
  consoleName: 'P.D.S. Chepu',
  operator: 'Gliese',
  operatorShort: 'P.D.S.',
  vesselType: 'Assault shuttle',
  description: 'Moves security teams and reinforces boarding defence for the Refinery 124 P.D.F. Colonel.',
  captainRoleId: 'refinery-124-pdf-colonel',
  boardingSupport: 'security-teams+fuelled-relocation',
  // Source: purchased DoWNE v1.1/Home Printing/DoWNE - A4 Double Sided v1.1.pdf, physical PDF p. 81.
  // The Chepu panel lists no away-mission rule; the adjacent fighter-wing panel is separate.
  awayMission: { participation: 'not-printed' },
  cargoTransferTypes: ['securityTeams'],
  cargoTransfer: 'Security teams only',
  initialDocking: { shipId: 'refinery-124', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Cargo transfer',
      phase: 'Coordination',
      effect: 'Move security teams between the Chepu and its docked host ship.',
    },
    {
      name: 'Boarding defence',
      phase: 'Wolf attack',
      effect: 'The host ship can add this craft’s security teams to its boarding defence.',
    },
    {
      name: 'Fuelled redeployment',
      phase: 'Wolf attack',
      effect: 'When fuelled, relocate to a chosen ship as the Boarding Action step begins.',
    },
  ],
});
