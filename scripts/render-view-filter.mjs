// Narrows a rendered check's views to a diagnostic rerun's filter (#645). A recorded run leaves the filter
// variable unset and checks every view. A set filter that is empty, or names a view the script does not
// have, is refused: otherwise the run would check nothing, or less than asked, and still pass.

/**
 * @param {readonly { name: string }[]} views every view the script knows
 * @param {string | undefined} raw the filter variable's value, `view[,view]`
 * @param {string} variable the filter variable's name, for the refusal message
 * @returns the views to check
 */
export function selectRenderViews(views, raw, variable = 'the view filter') {
  if (raw === undefined) return [...views];
  const known = views.map((view) => view.name);
  const names = raw.split(',').map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) {
    throw new Error(`${variable} is set but names no view. Unset it to check every view, or name one of: ` +
      `${known.join(', ')}.`);
  }
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new Error(`${variable} names no such view: ${unknown.join(', ')}. Known views: ${known.join(', ')}.`);
  }
  return views.filter((view) => names.includes(view.name));
}
