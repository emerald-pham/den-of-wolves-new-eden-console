import { describe, expect, it } from 'vitest';
import type { Player } from '@/types/game';
import { pressHolderBriefRoleId } from './pressHolderBrief';

// #671 review O2: each condition that makes a player the Press holder for the
// client's brief gates is pinned on its own.
const holder: Pick<Player, 'role' | 'assignedRoleId' | 'replacementRoleId' | 'replacementStatus' | 'activeConsoleRoleId'> = {
  role: 'player', assignedRoleId: null, replacementRoleId: null, replacementStatus: null,
  activeConsoleRoleId: 'press-officer',
};

describe('pressHolderBriefRoleId', () => {
  it('names the press-officer brief for a player holding only the Press console', () => {
    expect(pressHolderBriefRoleId(holder)).toBe('press-officer');
    expect(pressHolderBriefRoleId({ role: 'player', activeConsoleRoleId: 'press-officer' })).toBe('press-officer');
  });

  it.each([
    ['a facilitator on the Press console', { role: 'gm' }],
    ['an observer on the Press console', { role: 'observer' }],
    ['a player with a core assignment', { assignedRoleId: 'admiral' }],
    ['a player with a replacement role', { replacementRoleId: 'wolf-commander' }],
    ['a player awaiting a new role', { replacementStatus: 'awaiting-re-role' }],
    ['a player on another console', { activeConsoleRoleId: 'admiral' }],
    ['a player with no console', { activeConsoleRoleId: null }],
  ] as const)('names no brief for %s', (_label, change) => {
    expect(pressHolderBriefRoleId({ ...holder, ...change } as typeof holder)).toBeUndefined();
  });
});
