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
 * N-d and N-d (2) (coordinator decisions): WebKit reports a request that a page navigation cuts off as "<url> due to
 * access control checks." and a cut module import as "Importing a module script failed.". In WebKit only, such an
 * error is reload noise in one of four windows of a render-issued navigation (each reload, and each page.goto whose
 * document was replaced), and the entry names which:
 * - in-flight: its own request started before the navigation was issued, had not finished or failed before it, and
 *   the error came after it;
 * - replaced-document: its own request was started (traced on the page clock) by a document that navigation replaced,
 *   did not fail before the navigation was issued (a few ms of clock tolerance), and the error came after the issue;
 * - listen-channel: a Firestore Listen-channel failure with no page-traced request of its own, between the navigation's
 *   issue and the replaced document's pagehide;
 * - replaced-document-import: a module import failure raised by a document a navigation replaced (by its pagehide),
 *   after it was issued; with its document known this decides alone, and otherwise a cut module request counts only
 *   inside the window of the reload that cut it.
 * Each error is tied to its own request (page-traced requests first): the matching request whose failure is nearest
 * the error, or with none, the latest matching unfinished request started before the error. A request the new
 * document started, resumeSession included, is a browser error; so is every Chromium error, every other message and
 * every error outside these windows. Each entry is returned, with the reload id and window kind for noise, and the
 * tied request's id when it has one.
 *
 * @param {{ engine: string, errors: { message: string, at: number | null, documentStartedAt?: number }[],
 *   requests: { url: string, startedAt: number, finishedAt?: number | null, failedAt?: number | null,
 *     resourceType?: string }[], reloads: { id: number, startedAt: number }[] }} input
 */
export function classifyBrowserErrors({ engine, errors, requests, reloads }) {
  // A reload always replaces its document; a page.goto opens a window only when a document's pagehide closed it.
  const ordered = reloads.filter((window) => (window.kind ?? 'reload') === 'reload' || (window.replacedDocuments?.length ?? 0) > 0)
    .sort((a, b) => a.startedAt - b.startedAt);
  const tied = new Set();
  return errors.map(({ message, at, documentStartedAt }) => {
    const entry = { message, at, noise: false, reloadId: null, window: null };
    if (engine !== 'webkit' || typeof at !== 'number') return entry;
    const noise = (window, kind, request) =>
      ({ ...entry, noise: true, reloadId: window.id, window: kind, ...(request?.id !== undefined ? { requestId: request.id } : {}) });
    // A cut module import names no request. With its raising document known, it is noise only when that document is
    // one a render-issued navigation replaced (by its pagehide), after the navigation was issued (N-e, ND-S1, ND-N2).
    if (message === MODULE_IMPORT_FAILED && typeof documentStartedAt === 'number') {
      const replacedBy = ordered.find((candidate) => candidate.startedAt <= at &&
        (candidate.replacedDocuments ?? []).includes(documentStartedAt));
      return replacedBy ? noise(replacedBy, 'replaced-document-import') : entry;
    }
    let matches;
    const accessControl = message.endsWith(ACCESS_CONTROL_SUFFIX);
    if (accessControl) {
      const target = message.slice(0, -ACCESS_CONTROL_SUFFIX.length);
      matches = (request) => target.startsWith('/') && request.url.replace(/^[a-z]+:\//, '') === target;
    } else if (message === MODULE_IMPORT_FAILED) {
      matches = (request) => request.resourceType === 'script';
    } else return entry;
    const own = ownRequest(requests.filter((request) => request.startedInPage && !tied.has(request) && matches(request)), at) ??
      ownRequest(requests.filter((request) => !request.startedInPage && !tied.has(request) && matches(request)), at);
    if (own) {
      tied.add(own);
      // In flight when a render-issued navigation began.
      const reload = ordered.find((candidate) => candidate.startedAt > own.startedAt);
      if (reload && reload.startedAt <= at && !(typeof own.failedAt === 'number' && own.failedAt < reload.startedAt) &&
        !(typeof own.finishedAt === 'number' && own.finishedAt < reload.startedAt) &&
        // N-e (ND-S1): an import failure counts through a cut module request only inside the cutting reload's window.
        !(message === MODULE_IMPORT_FAILED && at > (reload.closedAt ?? reload.returnedAt ?? Infinity))) {
        return noise(reload, 'in-flight', own);
      }
      // N-d (2): started by the document a render-issued navigation replaced, failing after its teardown window opened.
      if (own.startedInPage) {
        const window = ordered.find((candidate) => candidate.startedAt <= at &&
          // N-e (ND-N1): a request that failed before the issue was not cut by it (a few ms for the two clocks).
          !(typeof own.failedAt === 'number' && own.failedAt < candidate.startedAt - CLOCK_TOLERANCE_MS) &&
          (candidate.replacedDocuments ?? []).includes(own.documentStartedAt));
        return window && accessControl ? noise(window, 'replaced-document', own) : entry;
      }
    }
    // N-d (2): a Listen-channel failure with no request of its own, inside a closed teardown window.
    if (accessControl && LISTEN_CHANNEL.test(message)) {
      const window = ordered.find((candidate) => typeof candidate.closedAt === 'number' && candidate.startedAt <= at &&
        at <= candidate.closedAt);
      if (window) return noise(window, 'listen-channel');
    }
    return entry;
  });
}

/** The render's clock (navigation issue) and the page's clock (request failure) may differ by a few milliseconds. */
const CLOCK_TOLERANCE_MS = 5;

const LISTEN_CHANNEL = /^\/[^/\s]+\/google\.firestore\.v1\.Firestore\/Listen\/channel\?\S* due to access control checks\.$/;

/**
 * An error's own request among matching candidates: the one whose failure is nearest the error; failing that (a reload
 * can drop the old page's requests with no failure event), the latest started before the error and not finished.
 */
function ownRequest(candidates, at) {
  let own = null;
  for (const request of candidates) {
    if (typeof request.failedAt !== 'number') continue;
    if (!own || Math.abs(request.failedAt - at) < Math.abs(own.failedAt - at)) own = request;
  }
  if (own) return own;
  for (const request of candidates) {
    if (typeof request.failedAt === 'number' || request.startedAt > at) continue;
    if (typeof request.finishedAt === 'number' && request.finishedAt <= at) continue;
    if (!own || request.startedAt > own.startedAt) own = request;
  }
  return own;
}

/**
 * N-d (2): closes each render-issued navigation's teardown window at the pagehide of the documents it replaced: those
 * whose pagehide was received between the navigation's issue and its return. A navigation with none (a same-document
 * page.goto, or a pagehide never reported) keeps no replaced documents and no close. Sets the fields in place.
 */
export function closeTeardownWindows(windows, documentEnds) {
  for (const window of windows) {
    const ends = documentEnds.filter((end) => typeof window.returnedAt === 'number' &&
      end.pagehideReceivedAt >= window.startedAt && end.pagehideReceivedAt <= window.returnedAt);
    window.replacedDocuments = ends.map((end) => end.documentStartedAt);
    window.closedAt = ends.length ? Math.max(...ends.map((end) => end.pagehideReceivedAt)) : null;
  }
  return windows;
}
