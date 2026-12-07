import { expect, it } from 'vitest';
import { inlineRoleName, inlineRoleTitle, personName, roleTitle, vesselName } from './personName';
import type { Seat } from '@/types/game';
import { ALL_VESSEL_DEFINITIONS } from '@/data/ships';
import { PRINTED_SHIP_NAMES } from '../../scripts/pc10-printed-ship-names.mjs';
import { printedVesselName } from '../../functions/src/printedVesselNames';

// #645 F2: people, roles and ships are named the way the table names them,
// never by an account uid, a role id or a lower-case ship id.
const seat = (roleId: string, holderUid: string | null): Seat => ({
  id: roleId, sessionId: 's1', roleId, label: 'unused', factionId: null,
  status: holderUid ? 'claimed' : 'open', holderUid, claimedAt: null,
} as Seat);

it('names a role by its ship and printed title', () => {
  expect(roleTitle('dione-engineer')).toBe('Dione Engineer');
  expect(roleTitle('admiral')).toBe('AEGIS Admiral');
  expect(roleTitle('press-officer')).toBe('Press Officer');
  expect(roleTitle('wolf-commander')).toBe('Wolf Commander');
  expect(roleTitle('no-such-role')).toBeUndefined();
});

it('names a role whose printed title already carries its ship once', () => {
  expect(roleTitle('capybara-captain')).toBe('Capybara Captain');
  expect(roleTitle('capybara-recycler')).toBe('Capybara Recycler');
});

it('names a ship by its printed name', () => {
  expect(vesselName('aegis')).toBe('AEGIS');
  expect(vesselName('refinery-124')).toBe('Refinery 124');
  expect(vesselName('no-such-ship')).toBe('a ship');
});

it('names a person by their display name and role where the reader has both', () => {
  expect(personName('Xy7fUid', {
    players: [{ uid: 'Xy7fUid', displayName: 'Alice', assignedRoleId: 'dione-engineer' }],
  })).toBe('Alice (Dione Engineer)');
});

it('names a person by the seat they hold when the reader has no roster', () => {
  expect(personName('Xy7fUid', { seats: [seat('admiral', 'other'), seat('dione-engineer', 'Xy7fUid')] }))
    .toBe('Dione Engineer');
});

it('calls the reader "you", and never shows a uid the reader cannot name', () => {
  expect(personName('me', { readerUid: 'me', seats: [seat('dione-engineer', 'me')] })).toBe('you');
  expect(personName('Xy7fUid', { seats: [] })).toBe('another crew member');
  expect(personName('Xy7fUid', { players: [{ uid: 'Xy7fUid', displayName: '' }] })).toBe('Player');
});

// The proof runners pin player copy with this table, so it must name every vessel as the product does.
it('gives the proof runners the printed name the product shows for every vessel', () => {
  expect(PRINTED_SHIP_NAMES).toEqual(Object.fromEntries(ALL_VESSEL_DEFINITIONS.map((vessel) => [vessel.id, vesselName(vessel.id)])));
});

// #645: notes the server writes (the scout taxi courier) name a ship as the console does.
it('gives server-written notes the printed name the product shows for every vessel', () => {
  for (const vessel of ALL_VESSEL_DEFINITIONS) expect(printedVesselName(vessel.id)).toBe(vesselName(vessel.id));
});

// #645 round 3 (from the Wolf Cult lane): a re-roled player reads by the role they hold now, as the
// server's Wolf Cult card names them (replacement, then assigned).
it('names a re-roled player by their replacement role, not the role they no longer hold', () => {
  expect(personName('Xy7fUid', { players: [{ uid: 'Xy7fUid', displayName: 'Alice',
    assignedRoleId: 'dione-engineer', replacementRoleId: 'vulcan-captain' }] })).toBe('Alice (Vulcan Captain)');
});

// #645 round 3 (from the Wolf Cult lane): a replacement role names its ship, as a printed role does.
it('names a replacement role by its ship where it has one', () => {
  expect(roleTitle('doctor')).toBe('Quellon Doctor');
  expect(roleTitle('rosal-militia-leader')).toBe('Shepherd Rosal Militia Leader');
  expect(roleTitle('comms-officer')).toBe('AEGIS Comms Officer');
  expect(roleTitle('vulcan-captain')).toBe('Vulcan Captain');
  expect(roleTitle('gorgoneion-captain')).toBe('Gorgoneion Captain');
  expect(personName('Xy7fUid', { players: [{ uid: 'Xy7fUid', displayName: 'Alice',
    assignedRoleId: 'dione-engineer', replacementRoleId: 'doctor' }] })).toBe('Alice (Quellon Doctor)');
});

// #645 round 3: one printed role name carries the UI's own " // " separator, so a role printed inside a
// line that uses it reads with a comma; roleTitle itself stays as printed.
it('keeps the UI separator out of a role printed inside a line, and leaves roleTitle as printed', () => {
  expect(roleTitle('capybara-small-captain')).toBe('Capybara Captain // base small ship');
  expect(inlineRoleTitle('capybara-small-captain')).toBe('Capybara Captain, base small ship');
  expect(inlineRoleTitle('dione-engineer')).toBe('Dione Engineer');
  expect(inlineRoleTitle(null)).toBeUndefined();
  expect(inlineRoleName('Capybara Captain // base small ship')).toBe('Capybara Captain, base small ship');
  expect(personName('bea', { players: [{ uid: 'bea', displayName: 'Bea', replacementRoleId: 'capybara-small-captain' }] }))
    .toBe('Bea (Capybara Captain, base small ship)');
  expect(personName('bea', { seats: [{ id: 'capybara-small-captain', roleId: 'capybara-small-captain', holderUid: 'bea' } as Seat] }))
    .toBe('Capybara Captain, base small ship');
});
