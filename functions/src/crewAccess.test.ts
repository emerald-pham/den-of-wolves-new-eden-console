import { expect, it } from 'vitest';
import { canOperateRole, shipForRole } from './crewAccess';
it('keeps own console writable, and other AEGIS consoles read-only with a full crew', () => {
  const crew = ['admiral', 'executive-officer', 'wing-commander'];
  expect(canOperateRole('wing-commander', 'wing-commander', crew)).toBe(true);
  expect(canOperateRole('wing-commander', 'admiral', crew)).toBe(false);
  expect(canOperateRole('wing-commander', 'admiral', ['wing-commander'])).toBe(true);
});
it('derives the complement for a different ship and never grants another ship authority', () => {
  expect(canOperateRole('capybara-captain', 'capybara-recycler', ['capybara-captain'])).toBe(true);
  expect(canOperateRole('capybara-captain', 'capybara-recycler', ['capybara-captain', 'capybara-recycler'])).toBe(false);
  expect(canOperateRole('capybara-captain', 'admiral', [])).toBe(false);
  expect(canOperateRole(undefined, 'admiral', [])).toBe(false);
  expect(canOperateRole('made-up', 'made-up', [])).toBe(false);
});

it('uses the live configured complement when checking relief authority', () => {
  const configuredRoles = ['dione-captain', 'dione-engineer'];
  expect(canOperateRole(
    'dione-captain',
    'dione-engineer',
    ['dione-captain'],
    configuredRoles,
  )).toBe(true);
  expect(canOperateRole(
    'dione-captain',
    'dione-engineer',
    ['dione-captain', 'dione-engineer'],
    configuredRoles,
  )).toBe(false);
});

// C5.1: both Capybaras display as "Capybara", but station authority follows the
// role's own definition. The base small-ship Captain is a replacement role on
// `capybara-small`, never crew of the expansion ship `capybara`.
it('never gives the base small-ship Capybara Captain station authority on the expansion Capybara', () => {
  expect(shipForRole('capybara-small-captain')).toBeUndefined();
  expect(shipForRole('capybara-captain')).toBe('capybara');
  expect(canOperateRole('capybara-small-captain', 'capybara-captain', [])).toBe(false);
  expect(canOperateRole('capybara-small-captain', 'capybara-recycler', [])).toBe(false);
  expect(canOperateRole('capybara-captain', 'capybara-small-captain', [])).toBe(false);
});
