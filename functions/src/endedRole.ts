import { replacementRoleFor } from './replacementRoles';

/** The player-record fields that decide whether a member's role has ended. */
export interface EndedRoleFields {
  readonly replacementStatus?: unknown;
  readonly replacementRoleId?: unknown;
}

/**
 * #645 R2-S2: a member whose role has ended no longer serves a part of the fleet, so they read no
 * part's ship positions, jump transitions or New Eden candidates. A role has ended while the member
 * awaits a re-role, or while their replacement role has no vessel (today only the Wolf Commander).
 * An unknown replacement role is treated as ended (fail closed). A member with no role at all, the
 * Press holder and a joint engineer have not ended a role: a roleless member of a whole fleet keeps
 * the group's data (#654).
 *
 * The rules mirror this in `playerHasEndedRole` in `firestore.rules`.
 */
export function hasEndedRole(player: EndedRoleFields): boolean {
  if (player.replacementStatus !== undefined && player.replacementStatus !== null) return true;
  const replacement = player.replacementRoleId;
  if (replacement === undefined || replacement === null) return false;
  return typeof replacement !== 'string' || replacementRoleFor(replacement)?.vesselId === undefined;
}
