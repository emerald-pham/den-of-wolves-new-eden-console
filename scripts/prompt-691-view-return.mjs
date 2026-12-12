// The 691 render's rule for a view that leaves the page while it is read (scripts/prompt-691-render-refusals.mjs).

/** How long a view may be gone before the run fails, in milliseconds. */
export function viewReturnAllowanceMs(view) {
  return typeof view === 'string' ? 30_000 : 0;
}

/**
 * A view has gone: wait its allowance for its search phrase to return. `retag` finds and tags the view again,
 * `soon(ready, timeoutMs)` polls `ready` until it is true or the time is up. With no allowance the view is gone at once.
 */
export async function viewReturned(view, retag, soon) {
  const allowance = viewReturnAllowanceMs(view);
  if (allowance <= 0) return false;
  return soon(retag, allowance);
}
