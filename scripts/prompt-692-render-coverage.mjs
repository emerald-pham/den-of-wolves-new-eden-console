// The 692 render's coverage rule (scripts/prompt-692-render-ratelimit-wait.mjs).

/**
 * The view and motion pairs the render did not measure: every view, the narrow phone with 200% text included since
 * N-b (0.6.4 lane 3, after lane 617-large-text-0604), each with full and reduced motion, that has no entry in
 * `measured`. A wait too short for every view fails the run with one problem per pair (0.6.3 coordinator ruling N-a).
 */
export function unmeasuredPairs(views, measured) {
  const done = new Set(measured.map(({ view, motion }) => `${view}|${motion}`));
  return views.flatMap((view) => ['full', 'reduce'].map((motion) => ({ view: view.name, motion })))
    .filter(({ view, motion }) => !done.has(`${view}|${motion}`));
}

/**
 * The most waits the render runs for one participant before a still-missing pair fails the run (review N9). WebKit's
 * facilitator measures about one pair per wait (its reads take about 3 s and its first sample comes late), so the bound
 * allows one wait per pair (N-b); a participant stops waiting as soon as every pair is measured.
 */
export const MAX_WAIT_ROUNDS = 8;

/** Every view and motion pair, the 200% text view included, not yet in `measured`, in the order of `views`. */
export function pairsToMeasure(views, measured) {
  const done = new Set(measured.map(({ view, motion }) => `${view}|${motion}`));
  return views.flatMap((view) => ['full', 'reduce'].map((motion) => ({ view, motion })))
    .filter(({ view, motion }) => !done.has(`${view.name}|${motion}`));
}

/**
 * Whether the render should wait again after wait number `round`: a pair is still unmeasured and the bound is not
 * reached. How much of a wait remains after the reload burst depends on how long the burst took, so one wait can be too
 * short on timing alone.
 */
export function needsAnotherWait(views, measured, round) {
  return round < MAX_WAIT_ROUNDS && unmeasuredPairs(views, measured).length > 0;
}

/**
 * The known WebKit facilitator proof gap (0.6.3 typography review): its pairs come one a wait. Since N-b this only
 * labels the record (`knownGapPairs`); a pair still missing after the last wait fails the run as for anyone else.
 */
export function knownTimingGap(engine, who) {
  return engine === 'webkit' && who === 'facilitator';
}

/** The part of a notice its region shows: the notice's box clipped to the region's (617-A4: on phones it scrolls). */
export function shownBox(box, region) {
  if (!region) return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
  return { top: Math.max(box.top, region.top), bottom: Math.min(box.bottom, region.bottom), left: box.left, right: box.right };
}

/**
 * Where the notice may start: below the header, or, when the header is taller than the screen (a facilitator's on a
 * phone with 200% text), below the session rows, where the status starts (617-A4).
 */
export function noticeFloor({ headerBottom, statusTop, viewportHeight }) {
  if (headerBottom === null || headerBottom === undefined) return null;
  return headerBottom > viewportHeight && statusTop !== null && statusTop !== undefined ? statusTop : headerBottom;
}

/**
 * The placement problems of a notice judged by the part its region shows: none shown, the shown part under the header
 * or the session rows, below the screen or covered, and the wait line not wholly in view at rest (617-A3).
 */
export function shownNoticeProblems({ notice, region, headerBottom, statusTop, viewport, waitLine, coveredAtShownTop }) {
  const problems = [];
  const shown = shownBox(notice, region);
  const round = Math.round;
  if (shown.bottom - shown.top < 1) return ['the region shows none of the notice'];
  if (shown.bottom > viewport.height + 1) problems.push(`notice ends at ${round(shown.bottom)} below the ${viewport.height}px viewport`);
  const floor = noticeFloor({ headerBottom, statusTop, viewportHeight: viewport.height });
  if (floor !== null && shown.top < floor - 1) {
    problems.push(floor === headerBottom
      ? `notice top ${round(shown.top)} is under the header, which ends at ${round(floor)}`
      : `notice top ${round(shown.top)} is under the session rows, which end where the status starts at ${round(floor)}`);
  }
  if (!waitLine) problems.push('the notice has no wait line');
  else if (waitLine.top < shown.top - 1 || waitLine.bottom > shown.bottom + 1) {
    problems.push(`the wait line (y ${round(waitLine.top)}-${round(waitLine.bottom)}) is not wholly in view in the ` +
      `notice's shown part (y ${round(shown.top)}-${round(shown.bottom)})`);
  }
  if (coveredAtShownTop) problems.push('another element covers the notice');
  return problems;
}

/** The smallest notice text: the shared corner-notice size (0.72rem at 16 px), or 617-A3's floor at 320 px with 200% text. */
export function minNoticeFontPx(view) {
  return view.largeText ? 17.92 : 11.5;
}

const ACCESS_CONTROL_SUFFIX = ' due to access control checks.';
const MODULE_IMPORT_FAILED = 'Importing a module script failed.';

/**
 * N-d (coordinator decision): WebKit reports a request that a page reload cuts off as "<url> due to access control
 * checks." (a cut module import as "Importing a module script failed."). Such an error is reload noise only when its
 * own request was in flight when a reload the render itself issued began: the request started before that reload,
 * had not finished before it, and failed after it began, and the error came after it began. Each error is tied to its
 * own request: of the matching failed requests not yet tied to another error, the one whose failure is nearest the
 * error, or with none, the latest matching unfinished request started before the error (for an access-control message, the request whose URL the message names; for a module import, a script
 * request; failing that, a module import raised by the document a render reload replaced, after that reload began).
 * resumeSession follows the same rule as every other request. Every Chromium error, every other message and
 * every error without such a request stays a browser error. Each entry is returned, with the reload id for noise.
 *
 * @param {{ engine: string, errors: { message: string, at: number | null }[],
 *   requests: { url: string, startedAt: number, finishedAt?: number | null, failedAt?: number | null,
 *     resourceType?: string }[], reloads: { id: number, startedAt: number }[] }} input
 */
export function classifyBrowserErrors({ engine, errors, requests, reloads }) {
  const ordered = [...reloads].sort((a, b) => a.startedAt - b.startedAt);
  const tied = new Set();
  return errors.map(({ message, at, documentStartedAt }) => {
    const entry = { message, at, noise: false, reloadId: null };
    if (engine !== 'webkit' || typeof at !== 'number') return entry;
    // A cut module import names no request: it is noise when the document that raised it is the one a render reload
    // replaced and the error came after that reload began.
    if (message === MODULE_IMPORT_FAILED && typeof documentStartedAt === 'number') {
      const replacedBy = ordered.find((candidate) => candidate.startedAt > documentStartedAt);
      if (replacedBy && replacedBy.startedAt <= at) return { ...entry, noise: true, reloadId: replacedBy.id };
    }
    let matches;
    if (message.endsWith(ACCESS_CONTROL_SUFFIX)) {
      const target = message.slice(0, -ACCESS_CONTROL_SUFFIX.length);
      matches = (request) => target.startsWith('/') && request.url.replace(/^[a-z]+:\//, '') === target;
    } else if (message === MODULE_IMPORT_FAILED) {
      matches = (request) => request.resourceType === 'script';
    } else return entry;
    let own = null;
    for (const request of requests) {
      if (tied.has(request) || typeof request.failedAt !== 'number' || !matches(request)) continue;
      if (!own || Math.abs(request.failedAt - at) < Math.abs(own.failedAt - at)) own = request;
    }
    // A reload can drop the old page's requests with no failure event; the error is then its request's failure report,
    // and its own request is the latest matching one started before it and not finished.
    if (!own) {
      for (const request of requests) {
        if (tied.has(request) || typeof request.failedAt === 'number' || !matches(request) || request.startedAt > at) continue;
        if (typeof request.finishedAt === 'number' && request.finishedAt <= at) continue;
        if (!own || request.startedAt > own.startedAt) own = request;
      }
    }
    if (!own) return entry;
    tied.add(own);
    const reload = ordered.find((candidate) => candidate.startedAt > own.startedAt);
    if (!reload || reload.startedAt > at) return entry;
    if (typeof own.failedAt === 'number' && own.failedAt < reload.startedAt) return entry;
    if (typeof own.finishedAt === 'number' && own.finishedAt < reload.startedAt) return entry;
    return { ...entry, noise: true, reloadId: reload.id };
  });
}
