import { describe, expect, it } from 'vitest';
import { hasEndedRole } from './endedRole';

// #645 R2-S2: an ended role no longer serves a part of the fleet. It is a member awaiting a re-role,
// or one whose current role has no vessel (today only the Wolf Commander). "No ship" alone is the
// wrong line: a roleless member of a whole fleet, the Press holder or a joint engineer still serves.
describe('an ended role', () => {
  it.each([
    ['dead and awaiting a re-role', { assignedRoleId: 'dione-captain', replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
    ['the Wolf Commander', { assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['holding a replacement role the catalog does not know', { replacementRoleId: 'retired-role' }],
  ])('is a member who is %s', (_state, player) => {
    expect(hasEndedRole(player)).toBe(true);
  });

  it.each([
    ['ordinary crew', { assignedRoleId: 'quellon-explorer', replacementRoleId: null, replacementStatus: null }],
    ['re-roled into a ship role', { assignedRoleId: 'dione-captain', replacementRoleId: 'doctor', replacementStatus: null }],
    ['re-roled to captain an extra ship', { assignedRoleId: 'dione-captain', replacementRoleId: 'gorgoneion-captain' }],
    ['roleless in a whole fleet', { assignedRoleId: null }],
    ['the Press holder', { activeConsoleRoleId: 'press-officer' }],
    ['a joint engineer', { assignedRoleId: 'joint-engineering-quellon-refinery' }],
  ])('is not a member who is %s', (_state, player) => {
    expect(hasEndedRole(player)).toBe(false);
  });
});

// #645 S4, characterization (base-versus-fixed): these pin fail-closed branches the fix already has,
// so they pass on the fixed code and were never red. Each kills a review mutant that survived round 1:
// any present replacementStatus ends the role, not only the canonical value (P2), and a
// replacementRoleId that is present but not a string reads as ended, never as serving (P4).
describe('an ended role, read fail-closed from malformed fields (characterization)', () => {
  it.each([
    ['a legacy replacementStatus value', { replacementRoleId: 'doctor', replacementStatus: 'dead' }],
    ['a boolean replacementStatus', { replacementRoleId: null, replacementStatus: false }],
    ['a numeric replacementRoleId', { replacementRoleId: 7, replacementStatus: null }],
    ['a map replacementRoleId', { replacementRoleId: { id: 'doctor' }, replacementStatus: null }],
  ])('is a member with %s', (_state, player) => {
    expect(hasEndedRole(player)).toBe(true);
  });
});

// #645 N2: a caller that passes the player's document snapshot instead of its data would read no
// replacement fields and so see a Wolf Commander as serving (fail open). The predicate refuses it.
describe('the ended-role predicate\'s argument', () => {
  it('refuses a document snapshot rather than reading it as a serving member', () => {
    const fields = { assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null };
    const snapshot = { exists: true, id: 'wc', data: () => fields, get: (field: string) => fields[field as keyof typeof fields] };

    expect(() => (hasEndedRole as (player: unknown) => boolean)(snapshot)).toThrow(TypeError);
  });
});
