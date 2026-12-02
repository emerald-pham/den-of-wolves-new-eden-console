// The Base full-game runner's mutiny recovery policy
// (scripts/test-pc10-7-base-game.emulator.mjs): which seated officer the
// facilitator installs as a mutinous ship's new captain.

/**
 * A mutinous ship gets an acting captain from its own seated officers: the first
 * in roster order who has not fled and is not the currently appointed captain.
 */
export function chooseReplacementCaptain({ shipId, roles, shipForRole, uidOf, escapedUids, priorCaptainUid }) {
  return roles.find((roleId) => shipForRole(roleId) === shipId &&
    !escapedUids.has(uidOf(roleId)) && uidOf(roleId) !== priorCaptainUid);
}
