import san from '@/assets/flags/san.png';
import { SHIP_NAMES } from '../shipNames';
import { defineShip } from './templates';

export default defineShip({
  id: 'capybara',
  name: SHIP_NAMES.capybara,
  vesselType: 'Supply ship',
  nation: 'South American Nations',
  nationShort: 'S.A.N.',
  origin: 'earth',
  description: 'Supplies the fleet with essential food, water, and materials through salvage and recycling.',
  flag: san,
  color: 'var(--cic-faction-san)',

  systems: [
    {
      name: "Storage",
      timing: 1,
      id: "storage",
      effect: "If damaged, the ship loses half of every resource it holds, docked shuttle cargo included; losses round down (5 food leaves 3).",
    },
    {
      name: "Reactor",
      timing: 5,
      id: "reactor",
      effect: "Charges as many as 3 consoles. Upgraded: +1. Damaged: −3.",
    },
    {
      name: "Advanced Hydroponics",
      timing: 5,
      id: "advanced-hydroponics",
      effect: "Convert 2 water into 6 food, plus 6 more food for 1 extra scrap if you choose. Upgraded: 3 more food. Damaged: cannot be charged.",
    },
    {
      name: "Water Production",
      timing: 5,
      id: "water-production",
      effect: "Make 6 water, plus 6 more water for 1 scrap if you choose. Upgraded: 3 more water. Damaged: cannot be charged.",
    },
    {
      name: "Scrap Refinery",
      timing: 5,
      id: "scrap-refinery",
      effect: "Either convert 1 scrap into 3 materials or make 1 new scrap. Damaged: cannot be charged.",
    },
    {
      name: "Shuttle Bay",
      timing: 6,
      id: "shuttle-bay",
      effect: "Refuel one shuttle for 1 strytium fuel. Damaged: cannot refuel.",
    },
    {
      name: "Jump Drive",
      timing: 'ftl',
      id: "jump-drive",
      effect: "Airspace open, if charged: FTL jump for 3 / 6 / 12 fuel (short / medium / long). Upgraded: 1 less fuel per jump; a damaged jump fails only on a 1. Damaged: a jump fails on a roll of 1–3.",
    },
  ],
  maintenance: {reactor: 3, jump: [3, 6, 12], food: [0, 3, 7, 11], water: [0, 2, 5, 8]},
  roles: [
    { id: 'capybara-captain', name: 'Capybara Captain', commandAuthority: 'captain' },
    { id: 'capybara-recycler', name: 'Capybara Recycler', commandAuthority: 'officer' },
  ],
  resources: {
    ore: 0,
    fuel: 3,
    food: 9,
    water: 4,
    materials: 0,
    securityTeams: 2,
    scrap: 3,
  },
  initialSurvivors: 20000,
  populationTrack: {
    steps: [
      20000, 18500, 17000, 16000, 15000, 14000, 13000, 12000, 11000, 10000,
      9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000,
      1500, 1250, 1000, 750, 500, 250, 0,
    ],
    thresholds: [15000, 5000, 0],
  },
  specifications: { length: '600m', tonnage: 800000, crewCapacity: 5000, passengerCapacity: 500 },
});
