import type { Player, RoleId } from '@/types/game';

type PressHolderFields = Pick<
  Player, 'role' | 'assignedRoleId' | 'replacementRoleId' | 'replacementStatus' | 'activeConsoleRoleId'
>;

/**
 * The brief role a Press holder may show (#671). Claiming the Press clears
 * assignedRoleId, so the holder is known by the Press console the server
 * granted. Firestore rules stay the authority: they also require the
 * session's server-recorded Press holder to be this player.
 */
export function pressHolderBriefRoleId(player: PressHolderFields): RoleId | undefined {
  return player.role === 'player' &&
    player.activeConsoleRoleId === 'press-officer' &&
    !player.assignedRoleId &&
    !player.replacementRoleId &&
    player.replacementStatus == null
    ? 'press-officer'
    : undefined;
}
