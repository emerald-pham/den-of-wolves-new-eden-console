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

/** The most waits the render runs for one participant before a still-missing pair fails the run (review N9). */
export const MAX_WAIT_ROUNDS = 3;

/** Every view and motion pair, the 200% text view included, not yet in `measured`, in the order of `views`. */
export function pairsToMeasure(views, measured) {
  const done = new Set(measured.map(({ view, motion }) => `${view}|${motion}`));
  return views.flatMap((view) => ['full', 'reduce'].map((motion) => ({ view, motion })))
    .filter(({ view, motion }) => !done.has(`${view.name}|${motion}`));
}

/**
 * Whether the render should wait again after wait number `round`: a standard pair is still unmeasured and the bound is
 * not reached. How much of a wait remains after the reload burst depends on how long the burst took, so one wait can
 * be too short on timing alone.
 */
export function needsAnotherWait(views, layout, round) {
  return round < MAX_WAIT_ROUNDS && unmeasuredStandardPairs(views, layout).length > 0;
}

/**
 * The known WebKit facilitator proof gap (0.6.3 typography review): WebKit's reads take about 3 s and the facilitator's
 * wait is short, so its pairs may stay unmeasured on timing alone. Only that participant in that engine records them
 * instead of failing; every other participant and engine still fails on any unmeasured standard pair.
 */
export function toleratesTimingGap(engine, who) {
  return engine === 'webkit' && who === 'facilitator';
}
