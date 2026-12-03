import { AEGIS_ROLE_CONSOLES } from '../aegisConsoles';
import icn from '@/assets/flags/icn.png';
import { SHIP_NAMES } from '../shipNames';
import { defineShip } from './templates';

export default defineShip({
  id: 'aegis',
  name: SHIP_NAMES.aegis,
  vesselType: 'Battleship / carrier',
  nation: 'Interstellar Council Service Navy',
  nationShort: 'ICN',
  origin: 'earth',
  description: 'The main protector of the survivor fleet, carrying weapon batteries, fighter squadrons, and marines.',
  flag: icn,
  color: 'var(--cic-faction-icn)',

  roles: [
    { id: 'admiral', name: 'Admiral', commandAuthority: 'captain' },
    { id: 'executive-officer', name: 'Executive Officer', commandAuthority: 'officer' },
    { id: 'wing-commander', name: 'Wing Commander', commandAuthority: 'officer' },
  ],
  resources: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 },
  initialSurvivors: 2500,
  workspace: 'aegis',
  systems: AEGIS_ROLE_CONSOLES.admiral.systems.map(system => ({
    id: system.id, name: system.name, effect: system.baseline,
    ...(system.timing === undefined ? {} : { timing: system.timing }),
  })),
  printedStatistics: {
    capacity: { length: '250m', tonnage: 80_000, crewCapacity: 3_000, passengerCapacity: 100 },
    population: 2_500,
    jumpCosts: { short: 2, medium: 3, long: 6 },
    reactorCapacity: 5,
    maintenanceSteps: [1, 2, 3, 4, 5, 6, 7],
  },
  populationTrack: {
    steps: [2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0],
    thresholds: [0],
  },
  specifications: { length: '250m', tonnage: 80000, crewCapacity: 3000, passengerCapacity: 100 },
});
