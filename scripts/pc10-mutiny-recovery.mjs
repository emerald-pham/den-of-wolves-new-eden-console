// The Base full-game runner's mutiny recovery policy
// (scripts/test-pc10-7-base-game.emulator.mjs): which seated officer the
// facilitator installs as a mutinous ship's new captain, and how the runner's
// role labels follow the server's captain role swap.

/**
 * A mutinous ship gets a new captain from its own seated officers: the first in
 * roster order who is not the ship's printed captain role (the server refuses
 * the captain as its own replacement: "no swappable core role"), has not fled,
 * and is not the currently appointed captain.
 */
export function chooseReplacementCaptain({ shipId, roles, shipForRole, captainRoleId, uidOf, escapedUids, priorCaptainUid }) {
  return roles.find((roleId) => shipForRole(roleId) === shipId && roleId !== captainRoleId &&
    !escapedUids.has(uidOf(roleId)) && uidOf(roleId) !== priorCaptainUid);
}

function swapLabels(labels, left, right) {
  for (const [index, label] of labels.entries()) {
    if (label === left) labels[index] = right;
    else if (label === right) labels[index] = left;
  }
}

/**
 * With a seated printed captain the server swaps the two players' roles and
 * seats. The runner addresses actors by role, so after the swap each label must
 * name its new holder: the roster (players[i] holds roles[i]), the browser
 * member map and the list of browser-held roles are relabelled in place.
 */
export function applyCaptainRoleSwap({ roles, browserRoles, members, captainRoleId, officerRoleId }) {
  swapLabels(roles, captainRoleId, officerRoleId);
  swapLabels(browserRoles, captainRoleId, officerRoleId);
  const captainMember = members[captainRoleId];
  const officerMember = members[officerRoleId];
  delete members[captainRoleId];
  delete members[officerRoleId];
  if (captainMember) members[officerRoleId] = captainMember;
  if (officerMember) members[captainRoleId] = officerMember;
}
