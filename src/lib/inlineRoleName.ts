/**
 * #645: a printed role name for a line or label that already uses the UI's " // " separator. One printed
 * name carries that separator itself ("Capybara Captain // base small ship"); inside such a line it reads
 * with a comma ("Capybara Captain, base small ship"), so the line's own separators stay unambiguous.
 * Printed names are unchanged everywhere else. This module imports nothing, so app chrome can use it.
 */
export function inlineRoleName(name: string): string {
  return name.split(' // ').join(', ');
}
