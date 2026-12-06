/**
 * #645: a ship's printed name for player copy the server writes (the scout taxi courier note).
 * `src/lib/personName.test.ts` holds this table equal to the console's `vesselName` for every vessel.
 */
const PRINTED_VESSEL_NAMES: Readonly<Record<string, string>> = Object.freeze({
  aegis: 'AEGIS', dione: 'Dione', icebreaker: 'Icebreaker', capybara: 'Capybara', shepherd: 'Shepherd',
  quellon: 'Quellon', 'refinery-124': 'Refinery 124', gorgoneion: 'Gorgoneion', 'capybara-small': 'Capybara',
  warrior: 'Warrior', vulcan: 'Vulcan', 'voyage-33-0': 'Voyage 33-0',
});

/** The printed name, or "a ship" for an id the table does not hold; never the id itself. */
export function printedVesselName(shipId: string): string {
  return Object.hasOwn(PRINTED_VESSEL_NAMES, shipId) ? PRINTED_VESSEL_NAMES[shipId]! : 'a ship';
}
