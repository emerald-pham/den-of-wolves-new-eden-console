// The 692 render's coverage rule (scripts/prompt-692-render-ratelimit-wait.mjs).

/**
 * The standard view and motion pairs the render did not measure: every view that is not the 200% text view (the
 * typography lane's), each with full and reduced motion, that has no entry in `layout`. A wait too short for every
 * view fails the run with one problem per pair (0.6.3 coordinator ruling N-a), rather than passing with the pairs
 * listed as not reached.
 */
export function unmeasuredStandardPairs(views, layout) {
  const measured = new Set(layout.map(({ view, motion }) => `${view}|${motion}`));
  return views.filter((view) => !view.largeText)
    .flatMap((view) => ['full', 'reduce'].map((motion) => ({ view: view.name, motion })))
    .filter(({ view, motion }) => !measured.has(`${view}|${motion}`));
}
