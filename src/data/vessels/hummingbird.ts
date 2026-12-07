import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'hummingbird',
  name: 'P.S. Hummingbird',
  shortName: 'Hummingbird',
  consoleName: 'P.S. Hummingbird',
  operator: 'Proxima',
  operatorShort: 'PROXIMA',
  vesselType: 'Exploration shuttle',
  description: 'Scouts nearby systems and harvests supplies for the Quellon Explorer.',
  captainRoleId: 'quellon-explorer',
  cargoTransferTypes: ['food', 'water'],
  cargoTransfer: 'Food and water only',
  initialDocking: { shipId: 'quellon', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Scout system',
      phase: 'Coordination',
      effect: 'Ask a facilitator to scout one system no more than 3 jumps from Quellon.',
    },
    {
      name: 'Resource harvesting',
      phase: 'Coordination',
      effect: 'When fuelled, roll 2d6; choose one die for food and receive the other die in water.',
    },
    {
      name: 'Away missions',
      phase: 'Away mission',
      effect: 'Can join away missions and gives exploration checks +3 and mining checks +1 when it contributes.',
    },
  ],
});
