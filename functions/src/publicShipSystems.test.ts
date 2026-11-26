import { expect, it } from 'vitest';
import { PUBLIC_SHIP_SYSTEM_IDS } from './publicShipSystems';
import { SHIPS } from '../../src/data/ships';
import { EXECUTIVE_SYSTEMS } from '../../src/data/roleProcedures';

const sortedIds = (ids: readonly string[]): string[] => [...new Set(ids)].sort();

// The Functions copy exists so browser parsers never import the private damage
// decks. It must still name exactly the public system IDs the vessel catalog
// defines; AEGIS adds its Executive Officer console, as its maintenance view does.
it('names exactly the public system IDs of every full ship in the vessel catalog', () => {
  const catalog = Object.fromEntries(SHIPS.map((ship) => [ship.id, sortedIds([
    ...ship.systems!.map((system) => system.id),
    ...(ship.id === 'aegis' ? EXECUTIVE_SYSTEMS.map((system) => system.id) : []),
  ])]));
  const copy = Object.fromEntries(Object.entries(PUBLIC_SHIP_SYSTEM_IDS).map(([shipId, ids]) =>
    [shipId, [...ids].sort()]));
  expect(copy).toEqual(catalog);
});
