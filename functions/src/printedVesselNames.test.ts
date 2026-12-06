import { expect, it } from 'vitest';
import { printedVesselName } from './printedVesselNames';
import { FLEET_SHIP_NAMES } from './shipConfetti';

// #645: server-written player copy names a ship as its printed component does.
it.each([
  ['aegis', 'AEGIS'],
  ['quellon', 'Quellon'],
  ['refinery-124', 'Refinery 124'],
  ['voyage-33-0', 'Voyage 33-0'],
  ['capybara-small', 'Capybara'],
] as const)('names %s as %s', (shipId, name) => {
  expect(printedVesselName(shipId)).toBe(name);
});

it('never echoes an unknown id into player copy', () => {
  expect(printedVesselName('not-a-ship')).toBe('a ship');
  expect(printedVesselName('__proto__')).toBe('a ship');
});

// Review N3: the confetti table names the same fleet ships; the two server tables never disagree on a ship
// they share (the press shuttle is in the confetti table alone).
it('agrees with the confetti table on every fleet ship both name', () => {
  const shared = Object.entries(FLEET_SHIP_NAMES).filter(([shipId]) => shipId !== 'snn-press-shuttle');
  expect(shared.length).toBe(7);
  for (const [shipId, name] of shared) expect(printedVesselName(shipId)).toBe(name);
});
