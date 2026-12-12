// The 691 render's rule for a view that leaves the page while it is read (scripts/prompt-691-render-refusals.mjs).

/**
 * The one view that may come back: the GM replacement panel. The GM console empties its facilitator feed while it
 * re-verifies authority after the page's live link drops (#502), so the panel can go for a moment. Every player
 * view keeps the first rule: a view that leaves the page while it is read fails the run at once.
 */
export const VIEW_RETURN_ALLOWANCE_MS = Object.freeze({ 'gm-replacement-escape': 30_000 });

/** How long a view may be gone before the run fails, in milliseconds. */
export function viewReturnAllowanceMs(view) {
  return Object.hasOwn(VIEW_RETURN_ALLOWANCE_MS, view) ? VIEW_RETURN_ALLOWANCE_MS[view] : 0;
}

/**
 * A view has gone: wait its allowance for its search phrase (not its whole text) to return. `retag` finds and tags the view again,
 * `soon(ready, timeoutMs)` polls `ready` until it is true or the time is up. With no allowance the view is gone at once.
 */
export async function viewReturned(view, retag, soon) {
  const allowance = viewReturnAllowanceMs(view);
  if (allowance <= 0) return false;
  return soon(retag, allowance);
}
