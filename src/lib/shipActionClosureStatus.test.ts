import { expect, it } from 'vitest';
import { shipActionClosureStatus } from './shipActionClosureStatus';

it('tells the crew their ship gave its Reactor to the Station (#578)', () => {
  expect(shipActionClosureStatus({ reason: 'reactor-given-to-station', cycle: 1 } as never, 'Shepherd')).toBe(
    'Shepherd gave its Reactor to the Ancient Space Station in Cycle 1 // Its fleet actions are closed.');
});
