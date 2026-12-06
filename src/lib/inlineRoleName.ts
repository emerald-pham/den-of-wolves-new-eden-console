/**
 * #645: a printed role name for a line or label that already uses the UI's " // " separator. One printed
 * name carries that separator itself ("Capybara Captain // base small ship"); inside such a line it reads
 * with a comma ("Capybara Captain, base small ship"), so the line's own separators stay unambiguous.
 * Printed names are unchanged everywhere else. This module imports nothing, so app chrome can use it.
 */
export function inlineRoleName(name: string): string {
  return name.split(' // ').join(', ');
}

/**
 * #645: a role by its ship and printed name, naming the ship once when the printed name already carries
 * it: "Dione Engineer", but "Capybara Recycler", not "Capybara Capybara Recycler". It is the same rule
 * release 0.5.98 gives roleTitle for a ship's own crew.
 */
export function shipRoleName(shipName: string, roleName: string): string {
  return roleName.startsWith(`${shipName} `) ? roleName : `${shipName} ${roleName}`;
}
