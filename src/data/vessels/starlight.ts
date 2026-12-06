import { defineShuttle } from './templates';

export default defineShuttle({
  id: 'starlight',
  name: 'I.C.S.S. Starlight',
  shortName: 'Starlight',
  consoleName: 'I.C.S.S. Starlight',
  operator: 'Interstellar Council Service Navy',
  operatorShort: 'I.C.N.',
  vesselType: 'Exploration shuttle',
  description: 'Scouts nearby systems and supports exploration missions for the AEGIS Wing Commander.',
  captainRoleId: 'wing-commander',
  initialDocking: { shipId: 'aegis', dockedAt: 'SESSION START' },
  operations: [
    {
      name: 'Scouting',
      phase: 'Coordination',
      effect: 'Ask a facilitator to scout one system no more than 2 jumps from AEGIS; when fuelled, scout a second system.',
    },
    {
      name: 'Away missions',
      phase: 'Away mission',
      effect: 'Can join away missions and gives exploration checks +3 and salvage checks +1 when it contributes.',
    },
  ],
});
