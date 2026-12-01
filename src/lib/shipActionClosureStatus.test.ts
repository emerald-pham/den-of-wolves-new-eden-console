import { expect, it } from 'vitest';
import { shipActionClosureDropOffStatus, shipActionClosureStatus } from './shipActionClosureStatus';

it('tells the crew their ship gave its Reactor to the Station (#578)', () => {
  expect(shipActionClosureStatus({ reason: 'reactor-given-to-station', cycle: 1 } as never, 'Shepherd')).toBe(
    'Shepherd gave its Reactor to the Ancient Space Station in Cycle 1 // Its fleet actions are closed.');
});

it('still tells the crew their fleet actions closed when a newer server names a reason this client does not know', () => {
  // During a staggered deploy a resume reply can carry a reason added on the server first.
  const closure = { reason: 'boarded-and-scuttled', cycle: 5 } as never;
  expect(shipActionClosureStatus(closure, 'Shepherd')).toBe('Shepherd left play in Cycle 5 // Its fleet actions are closed.');
  expect(shipActionClosureDropOffStatus(closure, 'Shepherd')).toBe('Shepherd left play in Cycle 5 // It takes no mission drop-off.');
});
