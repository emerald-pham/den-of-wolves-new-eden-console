import { expect, it } from 'vitest';
import { printedVesselName } from './printedVesselNames';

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
