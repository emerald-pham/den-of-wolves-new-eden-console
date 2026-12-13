export interface ShipPopulationTrack {
  readonly steps: readonly number[];
  readonly thresholds: readonly number[];
}

export interface RationSchedule {
  readonly food: readonly [number, number, number, number];
  readonly water: readonly [number, number, number, number];
  readonly populationBand: string;
}

const CAPYBARA_RATION_SCHEDULES: Readonly<Record<'15001-20000' | '5001-15000' | '1-5000', RationSchedule>> = {
  '15001-20000': { food: [0, 3, 7, 11], water: [0, 2, 5, 8], populationBand: '15001-20000' },
  '5001-15000': { food: [0, 3, 6, 10], water: [0, 2, 4, 7], populationBand: '5001-15000' },
  '1-5000': { food: [0, 3, 5, 8], water: [0, 2, 3, 6], populationBand: '1-5000' },
};

/** The owner-supplied component-pack PDF, physical pages 41–44. The back of
 * each duplex card mirrors its front horizontally. The printed 50,000–70,000
 * card overlaps its adjacent 35,001–50,000 card at exactly 50,000; the
 * starred 50,000 step selects the smaller table. */
const BASE_RATION_SCHEDULES: readonly (RationSchedule & { readonly max: number })[] = [
  { max: 5_000, populationBand: '1-5000', food: [0, 3, 5, 8], water: [0, 2, 3, 6] },
  { max: 15_000, populationBand: '5001-15000', food: [0, 3, 6, 10], water: [0, 2, 4, 7] },
  { max: 25_000, populationBand: '15001-25000', food: [0, 3, 7, 11], water: [0, 2, 5, 8] },
  { max: 35_000, populationBand: '25001-35000', food: [0, 4, 8, 12], water: [0, 3, 6, 9] },
  { max: 50_000, populationBand: '35001-50000', food: [0, 4, 9, 13], water: [0, 4, 7, 10] },
  { max: 70_000, populationBand: '50001-70000', food: [0, 5, 10, 14], water: [0, 4, 9, 12] },
  { max: 90_000, populationBand: '70001-90000', food: [0, 5, 11, 16], water: [0, 5, 10, 13] },
  { max: 100_000, populationBand: '90001-100000', food: [0, 6, 12, 18], water: [0, 6, 11, 14] },
];

export function shipRationSchedule(shipId: string, population: number): RationSchedule {
  if (shipId === 'capybara') return capybaraRationSchedule(population);
  if (!isSupportedShipPopulation(shipId, population)) {
    throw new Error(`${shipId} population is not on its printed track.`);
  }
  const card = BASE_RATION_SCHEDULES.find(schedule => population <= schedule.max);
  if (!card) throw new Error('No printed ration table covers this population.');
  return { populationBand: card.populationBand, food: card.food, water: card.water };
}

/** Printed replacement cards cover 1-5,000 and 5,001-15,000 survivors.
 * Population zero keeps the last applicable table; its separate printed
 * consequence is the one-time unrest increase when the counter reaches zero. */
export function capybaraRationSchedule(population: number): RationSchedule {
  if (!isSupportedShipPopulation('capybara', population)) {
    throw new Error('Capybara population is not on its printed track.');
  }
  if (population <= 5_000) return CAPYBARA_RATION_SCHEDULES['1-5000'];
  if (population <= 15_000) return CAPYBARA_RATION_SCHEDULES['5001-15000'];
  return CAPYBARA_RATION_SCHEDULES['15001-20000'];
}

export const SHIP_POPULATION_TRACKS: Readonly<Record<string, ShipPopulationTrack>> = {
  "dione": {"steps": [100000, 95000, 90000, 86000, 82000, 78000, 74000, 70000, 66000, 62000, 58000, 54000, 50000, 47000, 44000, 41000, 38000, 35000, 33000, 31000, 29000, 27000, 25000, 23500, 22000, 20500, 19000, 17500, 16000, 15000, 14000, 13000, 12000, 11000, 10000, 9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0], "thresholds": [90000, 70000, 50000, 35000, 25000, 15000, 5000, 0]},
  "icebreaker": {"steps": [40000, 37000, 34000, 32000, 30000, 28000, 26500, 25000, 23500, 22000, 20500, 19000, 17500, 16000, 15000, 14000, 13000, 12000, 11000, 10000, 9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0], "thresholds": [34000, 25000, 15000, 5000, 0]},
  "shepherd": {"steps": [30000, 28000, 26000, 24000, 22000, 20500, 19000, 17500, 16000, 15000, 14000, 13000, 12000, 11000, 10000, 9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0], "thresholds": [24000, 15000, 5000, 0]},
  "quellon": {"steps": [30000, 28000, 26000, 24000, 22000, 20500, 19000, 17500, 16000, 15000, 14000, 13000, 12000, 11000, 10000, 9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0], "thresholds": [24000, 15000, 5000, 0]},
  "refinery-124": {"steps": [20000, 18500, 17000, 16000, 15000, 14000, 13000, 12000, 11000, 10000, 9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0], "thresholds": [15000, 5000, 0]},
  aegis: {
    steps: [2500, 2000, 1500, 1250, 1000, 750, 500, 250, 0],
    thresholds: [0],
  },
  capybara: {
    steps: [
      20000, 18500, 17000, 16000, 15000, 14000, 13000, 12000, 11000, 10000,
      9000, 8000, 7000, 6000, 5000, 4500, 4000, 3500, 3000, 2500, 2000,
      1500, 1250, 1000, 750, 500, 250, 0,
    ],
    thresholds: [15000, 5000, 0],
  },
};

export const INITIAL_SHIP_SURVIVORS: Readonly<Record<string, number>> = {
  aegis: 2500,
  dione: 100000,
  icebreaker: 40000,
  capybara: 20000,
  shepherd: 30000,
  quellon: 30000,
  'refinery-124': 20000,
};

export function populationTrackForShip(shipId: string): ShipPopulationTrack | undefined {
  return SHIP_POPULATION_TRACKS[shipId];
}

export function populationForShip(shipId: string, stored?: Readonly<Record<string, number>>): number | undefined {
  return stored?.[shipId] ?? INITIAL_SHIP_SURVIVORS[shipId];
}

export function populationChange(shipId: string, current: number, delta: -1 | 1, pending: boolean): {
  amount: number; alertRaised: boolean;
} {
  if (pending) throw new Error('The facilitator must dismiss the population alert first.');
  const track = populationTrackForShip(shipId);
  if (!track) throw new Error('This ship has no survivor track.');
  if (!isSupportedShipPopulation(shipId, current)) throw new Error('Population is not on the printed track.');
  const amount = delta === -1 ? track.steps.find(value => value < current)
    : [...track.steps].reverse().find(value => value > current);
  if (amount === undefined) throw new Error('Population is already at the track endpoint.');
  return { amount, alertRaised: track.thresholds.includes(amount) };
}

export function acknowledgePopulationAlert(targets: readonly string[], instanceId: string): string[] {
  // The caller authenticates a current GM instance before using this helper.
  // One facilitator owns the blocking consequence; other instances may have
  // seen the alert, but cannot hold the ship after that acknowledgement.
  return targets.includes(instanceId) ? [] : [...targets];
}

/** Mission rescue rewards can produce exact counts between printed markers. */
export function isSupportedShipPopulation(shipId: string, population: unknown): population is number {
  const maximum = populationTrackForShip(shipId)?.steps[0];
  return typeof population === 'number' && Number.isSafeInteger(population) && population >= 0 &&
    maximum !== undefined && population <= maximum;
}
