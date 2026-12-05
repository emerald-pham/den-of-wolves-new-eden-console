// Narrows a rendered check's views to a diagnostic rerun's filter (#645). A recorded run leaves the filter
// variable unset and checks every view.

/**
 * @param {readonly { name: string }[]} views every view the script knows
 * @param {string | undefined} raw the filter variable's value, `view[,view]`
 * @returns the views to check
 */
export function selectRenderViews(views, raw) {
  const only = raw?.split(',').filter(Boolean);
  return views.filter((candidate) => !only || only.includes(candidate.name));
}
