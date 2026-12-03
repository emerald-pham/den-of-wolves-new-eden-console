/**
 * Display names of the fleet's full ships, kept free of flag images and console
 * data so a light module (such as command-error guidance) can name a ship
 * without bundling the vessel definitions. Each vessel definition in
 * `src/data/vessels/` takes its `name` from here, so the two never drift.
 */
export const SHIP_NAMES = {
  aegis: 'AEGIS',
  dione: 'Dione',
  icebreaker: 'Icebreaker',
  capybara: 'Capybara',
  shepherd: 'Shepherd',
  quellon: 'Quellon',
  'refinery-124': 'Refinery 124',
} as const satisfies Readonly<Record<string, string>>;

export type ShipNameId = keyof typeof SHIP_NAMES;

/** The display name of a full ship, or undefined for anything else. */
export function shipDisplayName(id: string): string | undefined {
  return Object.hasOwn(SHIP_NAMES, id) ? SHIP_NAMES[id as ShipNameId] : undefined;
}
