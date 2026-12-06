// #645: the printed name the console shows for each vessel, for proofs that pin player copy exactly.
// src/lib/personName.test.ts holds this table equal to the product's vesselName for every vessel.
export const PRINTED_SHIP_NAMES = Object.freeze({
  aegis: 'AEGIS', dione: 'Dione', icebreaker: 'Icebreaker', capybara: 'Capybara', shepherd: 'Shepherd',
  quellon: 'Quellon', 'refinery-124': 'Refinery 124', gorgoneion: 'Gorgoneion', 'capybara-small': 'Capybara',
  warrior: 'Warrior', vulcan: 'Vulcan', 'voyage-33-0': 'Voyage 33-0',
});

export function printedShipName(shipId) {
  const name = PRINTED_SHIP_NAMES[shipId];
  if (!name) throw new Error(`No printed name for vessel ${JSON.stringify(shipId)}.`);
  return name;
}
