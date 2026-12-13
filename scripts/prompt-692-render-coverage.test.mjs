import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { unmeasuredPairs } from './prompt-692-render-coverage.mjs';

// 0.6.4 (#692 N-a, the 0.6.3 coordinator ruling on the 692 render): a wait too short for every view used to list the
// views it missed in `layoutNotReached` and still pass, so a run could measure fewer views than intended. The render
// now fails unless all six standard view and motion pairs (narrow phone, wide desktop and short landscape, each with
// full and reduced motion) were measured. The 200% text view was the typography lane's and was not counted then.
// N-b (0.6.4 lane 3, after lane 617-large-text-0604): these rows changed in their own commit. The 200% text view is now
// enforced, so the rule counts all eight pairs (`unmeasuredPairs`), and a run measured with every pair but the two 200%
// pairs is no longer complete.
const VIEWS = [
  { name: 'narrow-phone', width: 320, height: 844 },
  { name: 'narrow-phone-200-text', width: 320, height: 844, root: '32px', largeText: true },
  { name: 'wide-desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const pair = (view, motion) => ({ view, motion });

test('all eight view and motion pairs measured leaves nothing unmeasured', () => {
  const layout = ['narrow-phone', 'narrow-phone-200-text', 'wide-desktop', 'short-landscape']
    .flatMap((view) => [pair(view, 'full'), pair(view, 'reduce')]);
  assert.deepEqual(unmeasuredPairs(VIEWS, layout), []);
});

test('a wait that ended before the last views names each standard pair it did not measure', () => {
  const layout = [pair('narrow-phone', 'full'), pair('narrow-phone', 'reduce'), pair('wide-desktop', 'full')];
  assert.deepEqual(unmeasuredPairs(VIEWS, layout), [pair('narrow-phone-200-text', 'full'),
    pair('narrow-phone-200-text', 'reduce'), pair('wide-desktop', 'reduce'), pair('short-landscape', 'full'),
    pair('short-landscape', 'reduce')]);
});

test('the 200% text view counts toward the eight and is required of them', () => {
  const layout = [pair('narrow-phone-200-text', 'full'), pair('narrow-phone-200-text', 'reduce')];
  assert.equal(unmeasuredPairs(VIEWS, layout).length, 6);
});

test('the 692 render fails its run on any unmeasured pair', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{ unmeasuredPairs \} from '\.\/prompt-692-render-coverage\.mjs';/);
  assert.match(source, /for \(const missed of unmeasuredPairs\(VIEWS, \[\.\.\.record\.layout, \.\.\.record\.largeText\]\)\) \{\n\s+problem\(missed,/);
});

// 0.6.4 lane 3 round 2 (risk review N9). How much of the wait is left after the reload burst depends on how long the
// burst took, so one wait can be too short for every pair on timing alone (a loaded machine left the member 9 s). The
// render waits again, up to a bound, and measures only the pairs still missing. Only the known WebKit facilitator proof
// gap (0.6.3 typography review) may end with pairs missing on timing alone; they are recorded, not failed.
const coverage = await import('./prompt-692-render-coverage.mjs');

test('the pairs still to measure keep view order and include the 200% text view', () => {
  const measured = [pair('narrow-phone', 'full'), pair('wide-desktop', 'reduce')];
  assert.deepEqual(coverage.pairsToMeasure(VIEWS, measured).map(({ view, motion }) => `${view.name}|${motion}`), [
    'narrow-phone|reduce', 'narrow-phone-200-text|full', 'narrow-phone-200-text|reduce', 'wide-desktop|full',
    'short-landscape|full', 'short-landscape|reduce',
  ]);
});

test('another wait is needed only while a pair is missing and the bound is not reached', () => {
  const all = ['narrow-phone', 'narrow-phone-200-text', 'wide-desktop', 'short-landscape']
    .flatMap((view) => [pair(view, 'full'), pair(view, 'reduce')]);
  assert.equal(coverage.needsAnotherWait(VIEWS, all, 1), false);
  assert.equal(coverage.needsAnotherWait(VIEWS, all.slice(1), 1), true);
  assert.equal(coverage.needsAnotherWait(VIEWS, all.slice(1), coverage.MAX_WAIT_ROUNDS - 1), true);
  assert.equal(coverage.needsAnotherWait(VIEWS, all.slice(1), coverage.MAX_WAIT_ROUNDS), false);
});

test('only the WebKit facilitator is labelled as the known timing gap', () => {
  assert.equal(coverage.knownTimingGap('webkit', 'facilitator'), true);
  assert.equal(coverage.knownTimingGap('webkit', 'member'), false);
  assert.equal(coverage.knownTimingGap('chromium', 'facilitator'), false);
});

test('the 692 render waits again for missing pairs and only labels the known gap', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /needsAnotherWait\(VIEWS, \[\.\.\.record\.layout, \.\.\.record\.largeText\], round\)/);
  assert.match(source, /pairsToMeasure\(VIEWS, \[\.\.\.record\.layout, \.\.\.record\.largeText\]\)/);
  assert.match(source, /if \(knownTimingGap\(engine, who\)\) record\.knownGapPairs = /);
});

// 0.6.4 lane 3 round 2: WebKit reports a fetch that a page reload aborts as an access-control failure. With the extra
// waits (review N9) the facilitator's GM console is reloaded mid-read more often, and its read callables showed up as
// browser errors (render-692-webkit-r3). N-d (coordinator decision): the named-read list is replaced by the rule that
// ties each failure to its own request and the render's own reloads, so these rows now hold the same reads, the member
// session read, resumeSession, claimGmInstance, the listen channel and the module import to that rule. A read's name no
// longer decides anything: each is noise in WebKit only when its request was in flight at a render reload.
const R2_HOST = 'http://127.0.0.1:5051/demo/us-central1/';
const r2Aborted = (path) => `/127.0.0.1:5051/demo/us-central1/${path} due to access control checks.`;
const r2Classify = (engine, message, request) => coverage.classifyBrowserErrors({ engine, errors: [{ message, at: 1_020 }],
  requests: request ? [request] : [], reloads: [{ id: 1, startedAt: 1_000 }] })[0].noise;
test('a WebKit reload abort is noise only with its request in flight at a render reload, whatever the read', () => {
  for (const read of ['getCurrentMemberSession', 'readFleetGroupMessages', 'readCandidateWorkspace', 'readFleetGroupNavigation',
    'resumeSession', 'claimGmInstance']) {
    const inFlight = { url: `${R2_HOST}${read}`, startedAt: 900, finishedAt: null, failedAt: 1_010 };
    assert.equal(r2Classify('webkit', r2Aborted(read), inFlight), true, read);
    assert.equal(r2Classify('chromium', r2Aborted(read), inFlight), false, read);
    assert.equal(r2Classify('webkit', r2Aborted(read), null), false, read);
  }
  const channel = 'http://127.0.0.1:8130/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc';
  assert.equal(r2Classify('webkit', '/127.0.0.1:8130/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc due to access control checks.',
    { url: channel, startedAt: 900, finishedAt: null, failedAt: 1_010 }), true);
  assert.equal(r2Classify('webkit', 'Importing a module script failed.',
    { url: 'http://127.0.0.1:5173/src/a.ts', startedAt: 900, finishedAt: null, failedAt: 1_010, resourceType: 'script' }), true);
  assert.equal(r2Classify('webkit', 'TypeError: undefined is not an object',
    { url: `${R2_HOST}resumeSession`, startedAt: 900, finishedAt: null, failedAt: 1_010 }), false);
});

// Round 2c (risk review R2-N3): only the whole access-control suffix on the request's own URL counts, never a read's name
// elsewhere in a message, so a real WebKit error naming a read still fails the run, even with that read in flight.
test('a message that names a read without its own reload-abort failure is never reload noise', () => {
  const inFlight = { url: `${R2_HOST}readCandidateWorkspace`, startedAt: 900, finishedAt: null, failedAt: 1_010 };
  for (const message of [
    'FirebaseError: readCandidateWorkspace failed: internal',
    'http://127.0.0.1:5051/demo/us-central1/readCandidateWorkspace failed: internal',
    '/127.0.0.1:5051/demo/us-central1/readCandidateWorkspaceDraft due to access control checks.',
    'readCandidateWorkspace due to access control checks.',
  ]) {
    assert.equal(r2Classify('webkit', message, inFlight), false, message);
    assert.equal(r2Classify('chromium', message, inFlight), false, message);
  }
});

// 0.6.4 lane 3 N-b (round 2b, after lane 617-large-text-0604): the narrow phone with 200% text is enforced like every
// other view, so all eight view and motion pairs must be measured, and the render waits as often as it takes (the
// WebKit facilitator measures about one pair per wait) instead of tolerating the WebKit facilitator's missing pairs.
// On a phone the notice sits in a region that scrolls (617-A4), so the checks read the part of the notice the region
// shows: below the header, or below the session rows where the status starts when the header is taller than the
// screen (the facilitator's), with the whole wait line in view at rest and no smaller than 17.92 px at 200% text
// (617-A3, the large-text gate's floor at 320 px).
test('all eight pairs, the 200% text view included, must be measured', () => {
  const six = ['narrow-phone', 'wide-desktop', 'short-landscape'].flatMap((view) => [pair(view, 'full'), pair(view, 'reduce')]);
  assert.deepEqual(coverage.unmeasuredPairs(VIEWS, six),
    [pair('narrow-phone-200-text', 'full'), pair('narrow-phone-200-text', 'reduce')]);
  assert.deepEqual(coverage.unmeasuredPairs(VIEWS, [...six, pair('narrow-phone-200-text', 'full'),
    pair('narrow-phone-200-text', 'reduce')]), []);
  assert.equal(coverage.needsAnotherWait(VIEWS, six, 1), true);
});

test('the wait bound allows a wait for every pair', () => {
  assert.ok(coverage.MAX_WAIT_ROUNDS >= 8, `MAX_WAIT_ROUNDS is ${coverage.MAX_WAIT_ROUNDS}`);
});

test('the WebKit facilitator gap is only a label: its missing pairs fail the run', async () => {
  assert.equal(coverage.knownTimingGap('webkit', 'facilitator'), true);
  assert.equal(coverage.knownTimingGap('chromium', 'facilitator'), false);
  assert.equal(coverage.knownTimingGap('webkit', 'member'), false);
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /toleratesTimingGap/);
  assert.match(source, /for \(const missed of unmeasuredPairs\(VIEWS, \[\.\.\.record\.layout, \.\.\.record\.largeText\]\)\) \{\n\s+problem\(missed,/);
  assert.match(source, /needsAnotherWait\(VIEWS, \[\.\.\.record\.layout, \.\.\.record\.largeText\], round\)/);
});

test('the shown part of a notice is the box clipped to its region', () => {
  assert.deepEqual(coverage.shownBox({ top: 392, bottom: 900, left: 16, right: 304 }, { top: 683, bottom: 828, left: 16, right: 304 }),
    { top: 683, bottom: 828, left: 16, right: 304 });
  assert.deepEqual(coverage.shownBox({ top: 700, bottom: 760, left: 16, right: 304 }, null),
    { top: 700, bottom: 760, left: 16, right: 304 });
});

test('the floor is the header, or where the status starts when the header is taller than the screen', () => {
  assert.equal(coverage.noticeFloor({ headerBottom: 675, statusTop: 640, viewportHeight: 844 }), 675);
  assert.equal(coverage.noticeFloor({ headerBottom: 1078, statusTop: 684, viewportHeight: 844 }), 684);
  assert.equal(coverage.noticeFloor({ headerBottom: 1078, statusTop: null, viewportHeight: 844 }), 1078);
  assert.equal(coverage.noticeFloor({ headerBottom: null, statusTop: null, viewportHeight: 844 }), null);
});

const geometry = (over = {}) => ({
  notice: { top: 392, bottom: 900, left: 16, right: 304 }, region: { top: 683, bottom: 828, left: 16, right: 304 },
  headerBottom: 675, statusTop: null, viewport: { width: 320, height: 844 },
  waitLine: { top: 700, bottom: 780 }, coveredAtShownTop: false, ...over,
});

test('a scrolling region\'s notice is judged by its shown part', () => {
  assert.deepEqual(coverage.shownNoticeProblems(geometry()), []);
  assert.deepEqual(coverage.shownNoticeProblems(geometry({ headerBottom: 1078, statusTop: 684 })), []);
});

test('the shown part fails under the header, under the session rows, below the screen, or covered', () => {
  assert.match(coverage.shownNoticeProblems(geometry({ headerBottom: 700 })).join('\n'), /notice top 683 is under the header, which ends at 700/);
  assert.match(coverage.shownNoticeProblems(geometry({ headerBottom: 1078, statusTop: 690 })).join('\n'),
    /notice top 683 is under the session rows, which end where the status starts at 690/);
  assert.match(coverage.shownNoticeProblems(geometry({ region: { top: 683, bottom: 870, left: 16, right: 304 } })).join('\n'),
    /notice ends at 870 below the 844px viewport/);
  assert.match(coverage.shownNoticeProblems(geometry({ coveredAtShownTop: true })).join('\n'), /another element covers the notice/);
  assert.match(coverage.shownNoticeProblems(geometry({ region: { top: 683, bottom: 683, left: 16, right: 304 } })).join('\n'),
    /the region shows none of the notice/);
});

test('the whole wait line must be in view in the shown part at rest', () => {
  assert.match(coverage.shownNoticeProblems(geometry({ waitLine: { top: 790, bottom: 850 } })).join('\n'),
    /the wait line \(y 790-850\) is not wholly in view in the notice's shown part \(y 683-828\)/);
  assert.match(coverage.shownNoticeProblems(geometry({ waitLine: { top: 600, bottom: 700 } })).join('\n'), /the wait line/);
  assert.match(coverage.shownNoticeProblems(geometry({ waitLine: null })).join('\n'), /the notice has no wait line/);
});

test('notice text is at least the shared size, and 17.92 px with 200% text', () => {
  assert.equal(coverage.minNoticeFontPx(VIEWS[0]), 11.5);
  assert.equal(coverage.minNoticeFontPx(VIEWS[1]), 17.92);
});

test('the 692 render judges the shown part and enforces the 200% text view', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /shownNoticeProblems\(/);
  assert.match(source, /minNoticeFontPx\(view\)/);
  assert.match(source, /\(view\.largeText \? record\.largeText : record\.layout\)\.push\(\{ \.\.\.where, \.\.\.result, findings: found \}\);\n\s+for \(const text of found\) problem\(where, text\);/);
});

// N-c (N-b re-read NB-S1): the runner's wiring is pinned to the exact statements, so a one-token slip fails: measuring
// with `inspect` instead of `inspectShown` (which would drop every shown-part check), or putting the tolerance back in
// front of the missing-pairs loop (`else`, or an `if (!knownTimingGap(...))` guard).
test('the 692 render measures with the shown-part checks', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /result = await measureContrast\(page, \(\) => inspectShown\(page\)\);/);
  assert.doesNotMatch(source, /measureContrast\(page, \(\) => inspect\(page\)\)/);
  // The samples it measures come from the shared page sampler, never ones it builds itself.
  assert.ok(source.includes('contrastSamples.push(globalThis.renderContrastSample(element));'),
    'the 692 render samples each text element with renderContrastSample');
});

test('the missing-pairs loop follows the gap label as its own statement, with no guard', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /if \(knownTimingGap\(engine, who\)\) record\.knownGapPairs = unmeasuredPairs\([^;\n]*\);\n\s+for \(const missed of unmeasuredPairs\(/);
});

// N-c (N-b re-read NB-N1): the floor is read at the page's scroll when measured, so a page scrolled down would pass a
// region placed too high by that much. The render scrolls the window to the top before each measure.
test('the 692 render scrolls to the top before each measure', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /await page\.emulateMedia\(\{ reducedMotion: [^\n]*\);\n\s+await page\.evaluate\(\(\) => window\.scrollTo\(0, 0\)\);\n\s+await delay\(300\);/);
});

// N-d (coordinator decision on the N-c WebKit runs): WebKit reports a request that a reload cuts off as an
// "access control checks" failure, and the extra waits cut different GM console reads each run. A failure counts as
// reload noise only when its own request was in flight when a reload the render itself issued began: the request
// started before that reload, had not finished before it, and failed after it began. An error is tied to its own
// request, the matching failed request whose failure is nearest the error. resumeSession follows the same rule.
// Everything else, and every Chromium error, is a browser error. Each noise entry keeps its reload id.
const HOST = 'http://127.0.0.1:5011/demo/us-central1/';
const cut = (name) => `/127.0.0.1:5011/demo/us-central1/${name} due to access control checks.`;
const reloads = [{ id: 1, startedAt: 1_000 }, { id: 2, startedAt: 5_000 }];

test('a WebKit access-control failure of a request in flight when the render reloaded is noise, with its reload id', () => {
  const requests = [
    { url: `${HOST}readCandidateWorkspace`, startedAt: 900, finishedAt: null, failedAt: 1_010 },
    { url: `${HOST}resumeSession`, startedAt: 4_990, finishedAt: null, failedAt: 5_005 },
  ];
  const errors = [{ message: cut('readCandidateWorkspace'), at: 1_020 }, { message: cut('resumeSession'), at: 5_010 }];
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors, requests, reloads }), [
    { message: cut('readCandidateWorkspace'), at: 1_020, noise: true, reloadId: 1, window: 'in-flight' },
    { message: cut('resumeSession'), at: 5_010, noise: true, reloadId: 2, window: 'in-flight' },
  ]);
});

test('the same message for a request started after the reload, or finished before it, is a browser error', () => {
  const after = [{ url: `${HOST}resumeSession`, startedAt: 1_100, finishedAt: null, failedAt: 1_190 }];
  const finished = [{ url: `${HOST}resumeSession`, startedAt: 800, finishedAt: 950 }];
  // An earlier request the reload cut, with no error of its own, does not absorb the later request's failure.
  const earlierCut = [{ url: `${HOST}resumeSession`, startedAt: 900, finishedAt: null, failedAt: 1_005 }, ...after];
  for (const requests of [after, finished, earlierCut]) {
    assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: cut('resumeSession'), at: 1_200 }],
      requests, reloads }), [{ message: cut('resumeSession'), at: 1_200, noise: false, reloadId: null, window: null }]);
  }
});

test('an access-control failure with no render reload, before the reload, or of another request is a browser error', () => {
  const requests = [{ url: `${HOST}claimGmInstance`, startedAt: 900, finishedAt: null, failedAt: 940 }];
  const classify = (errors, theReloads = reloads) =>
    coverage.classifyBrowserErrors({ engine: 'webkit', errors, requests, reloads: theReloads }).map(({ noise }) => noise);
  assert.deepEqual(classify([{ message: cut('claimGmInstance'), at: 1_020 }], []), [false]);
  assert.deepEqual(classify([{ message: cut('claimGmInstance'), at: 1_020 }]), [false]);
  assert.deepEqual(classify([{ message: cut('claimGmInstance'), at: 950 }]), [false]);
  assert.deepEqual(classify([{ message: cut('listGmInstances'), at: 1_020 }]), [false]);
  assert.deepEqual(classify([{ message: 'TypeError: undefined is not an object', at: 1_020 }]), [false]);
});

test('Chromium errors are never reload noise', () => {
  const requests = [{ url: `${HOST}resumeSession`, startedAt: 900, finishedAt: null, failedAt: 1_010 }];
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'chromium', errors: [{ message: cut('resumeSession'), at: 1_020 }],
    requests, reloads }).map(({ noise }) => noise), [false]);
});

test('a cut Firestore listen channel or module import counts only with its request in flight at the reload', () => {
  const channel = 'http://127.0.0.1:8090/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc&SID=a&AID=1';
  const module = 'http://127.0.0.1:5173/src/components/GmConsole.tsx';
  const listen = `/127.0.0.1:8090/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc&SID=a&AID=1 due to access control checks.`;
  const inFlight = [{ url: channel, startedAt: 900, finishedAt: null, failedAt: 1_005 },
    { url: module, startedAt: 950, finishedAt: null, resourceType: 'script', failedAt: 1_025 }];
  const errors = [{ message: listen, at: 1_010 }, { message: 'Importing a module script failed.', at: 1_030 }];
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors, requests: inFlight, reloads })
    .map(({ noise, reloadId }) => [noise, reloadId]), [[true, 1], [true, 1]]);
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors, requests: [], reloads })
    .map(({ noise }) => noise), [false, false]);
});

test('the 692 render classifies its browser errors against its own reloads and keeps every entry', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /reloadLog\.push\(\{ id: reloadLog\.length \+ 1, startedAt: Date\.now\(\) \}\);\n\s+await page\.reload\(\);/);
  assert.match(source, /record\.browserErrors = classifyBrowserErrors\(\{ engine, errors: errorLog, requests: requestLog, reloads: reloadLog \}\);/);
  assert.match(source, /const pageErrors = record\.browserErrors\.filter\(\(entry\) => !entry\.noise\)/);
  assert.doesNotMatch(source, /isReloadNoise/);
});

// N-d (render-692-webkit-nd): WebKit reported every cut listen channel and module import right at the reload, and the
// classifier found no failure event for their requests (the reload drops the old page's requests). The error is then
// that request's own failure report: of the matching requests started before the error and not finished, the latest
// started is its own. The same in-flight rule decides noise, so a request started after the reload still fails.
test('with no failure event, the error ties to the latest matching unfinished request, and the in-flight rule still decides', () => {
  const listen = 'http://127.0.0.1:8090/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc&SID=a&AID=1&t=1';
  const message = '/127.0.0.1:8090/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc&SID=a&AID=1&t=1 due to access control checks.';
  const classify = (requests, at = 1_020) => coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message, at }],
    requests, reloads }).map(({ noise, reloadId }) => [noise, reloadId]);
  assert.deepEqual(classify([{ url: listen, startedAt: 900, finishedAt: null, failedAt: null }]), [[true, 1]]);
  assert.deepEqual(classify([{ url: listen, startedAt: 900, finishedAt: 950, failedAt: null }]), [[false, null]]);
  // An older unfinished request does not absorb the failure of one started after the reload.
  const resume = (at) => coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: cut('resumeSession'), at }],
    requests: [{ url: `${HOST}resumeSession`, startedAt: 900, finishedAt: null, failedAt: null },
      { url: `${HOST}resumeSession`, startedAt: 1_100, finishedAt: null, failedAt: null }], reloads })[0].noise;
  assert.equal(resume(1_200), false);
  assert.equal(resume(5_010), true);
});

// N-d (render-692-webkit-nd2): the requests WebKit names in its reload-abort errors never reached the network, so no
// network event recorded them; the render now records each fetch and XHR where the page starts it, on the page's own
// clock, and those records are requests like any other. A cut module import names no request, so it is held to the
// document that raised it: noise only when that document is the one a render reload replaced and the error came after
// that reload began. The new document's own import failure, or one with no later render reload, is a browser error.
test('a WebKit module import failure is noise only when raised by the document a render reload replaced, after it began', () => {
  // N-e (review ND-N2): each window names the documents its pagehide showed it replaced.
  const replacing = [{ id: 1, startedAt: 1_000, replacedDocuments: [400], closedAt: 1_030 },
    { id: 2, startedAt: 5_000, replacedDocuments: [1_001], closedAt: 5_030 }];
  const failed = (documentStartedAt, at = 1_020) => coverage.classifyBrowserErrors({ engine: 'webkit',
    errors: [{ message: 'Importing a module script failed.', at, documentStartedAt }], requests: [], reloads: replacing })
    .map(({ noise, reloadId }) => [noise, reloadId])[0];
  assert.deepEqual(failed(400), [true, 1]);
  assert.deepEqual(failed(1_001), [false, null]);
  assert.deepEqual(failed(400, 990), [false, null]);
  assert.deepEqual(failed(5_100, 6_000), [false, null]);
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'chromium',
    errors: [{ message: 'Importing a module script failed.', at: 1_020, documentStartedAt: 400 }], requests: [], reloads: replacing })
    .map(({ noise }) => noise), [false]);
});

test('the 692 render records page-started requests and the raising document of each page error', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /page\.exposeBinding\('__dow692Trace'/);
  assert.match(source, /XMLHttpRequest\.prototype\.send = function/);
  assert.match(source, /window\.fetch = function/);
});

// N-d (render-692-webkit-nd3): the listen-channel requests WebKit fails start in the page a few milliseconds after the
// render issues its reload. Whether they start before the browser's navigation began, or during the replaced
// document's teardown, is read from two more records: each reload's navigation start on the page's clock (the new
// document's time origin) and when each document's pagehide fired.
test('the 692 render records each reload navigation start and each document pagehide on the page clock', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /navigationStartedAt = await page\.evaluate\(\(\) => performance\.timeOrigin\)/);
  assert.match(source, /window\.addEventListener\('pagehide', \(\) => report\(\{ kind: 'pagehide' \}\)\)/);
  assert.match(source, /record\.documentEnds = documentEnds;/);
});

// N-d (2) (coordinator decision on render-692-webkit-nd4): a render-issued navigation (each reload and each page.goto,
// the harness's join included) opens a teardown window from when it is issued to the replaced document's pagehide.
// Inside it, a WebKit access-control failure is noise when its request was started by the replaced document (traced on
// the page clock), or when it is a Listen-channel error with no request of its own. Callables stay request-tied. The
// new document's requests, anything outside a window and every Chromium error stay browser errors.
const OLD_DOC = 100;
const NEW_DOC = 1_003;
const windowed = [{ id: 1, kind: 'reload', startedAt: 1_000, replacedDocuments: [OLD_DOC], closedAt: 1_030 },
  { id: 2, kind: 'reload', startedAt: 5_000, replacedDocuments: [NEW_DOC], closedAt: 5_030 }];
const LISTEN_URL = 'http://127.0.0.1:8090/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc&SID=b&AID=2&zx=q&t=1';
const LISTEN_CUT = '/127.0.0.1:8090/google.firestore.v1.Firestore/Listen/channel?VER=8&RID=rpc&SID=b&AID=2&zx=q&t=1 due to access control checks.';
const pageRequest = (url, startedAt, documentStartedAt) => ({ url, startedAt, finishedAt: null, failedAt: startedAt + 1,
  startedInPage: true, documentStartedAt });
const teardown = (engine, message, at, requests, reloads = windowed) =>
  coverage.classifyBrowserErrors({ engine, errors: [{ message, at }], requests, reloads })
    .map(({ noise, reloadId, window }) => [noise, reloadId, window])[0];

test('a failure of a request the replaced document started inside the teardown window is noise, callables included', () => {
  assert.deepEqual(teardown('webkit', cut('readCandidateWorkspace'), 1_012, [pageRequest(`${HOST}readCandidateWorkspace`, 1_008, OLD_DOC)]),
    [true, 1, 'replaced-document']);
  assert.deepEqual(teardown('webkit', LISTEN_CUT, 1_012, [pageRequest(LISTEN_URL, 1_008, OLD_DOC)]), [true, 1, 'replaced-document']);
  assert.deepEqual(teardown('chromium', cut('readCandidateWorkspace'), 1_012,
    [pageRequest(`${HOST}readCandidateWorkspace`, 1_008, OLD_DOC)]), [false, null, null]);
});

test('a request the new document started fails, a callable started after the window opened included', () => {
  assert.deepEqual(teardown('webkit', cut('readCandidateWorkspace'), 1_012, [pageRequest(`${HOST}readCandidateWorkspace`, 1_008, NEW_DOC)]),
    [false, null, null]);
  assert.deepEqual(teardown('webkit', LISTEN_CUT, 1_012, [pageRequest(LISTEN_URL, 1_008, NEW_DOC)]), [false, null, null]);
});

test('a Listen-channel error with no request is noise inside a closed teardown window and fails outside any window', () => {
  assert.deepEqual(teardown('webkit', LISTEN_CUT, 1_020, []), [true, 1, 'listen-channel']);
  assert.deepEqual(teardown('webkit', LISTEN_CUT, 1_031, []), [false, null, null]);
  assert.deepEqual(teardown('webkit', LISTEN_CUT, 999, []), [false, null, null]);
  assert.deepEqual(teardown('webkit', LISTEN_CUT, 1_020, [], [{ id: 1, kind: 'reload', startedAt: 1_000, replacedDocuments: [], closedAt: null }]),
    [false, null, null]);
  assert.deepEqual(teardown('chromium', LISTEN_CUT, 1_020, []), [false, null, null]);
  // A callable with no request of its own is never noise by its name.
  assert.deepEqual(teardown('webkit', cut('readCandidateWorkspace'), 1_020, []), [false, null, null]);
});

test('a teardown window closes at the pagehide received before its navigation returned, and stays open without one', () => {
  const windows = [{ id: 1, kind: 'reload', startedAt: 1_000, returnedAt: 1_400 }, { id: 2, kind: 'goto', startedAt: 2_000, returnedAt: 2_050 },
    { id: 3, kind: 'goto', startedAt: 3_000, returnedAt: 3_100 }];
  const ends = [{ documentStartedAt: 100, pagehideAt: 1_010, pagehideReceivedAt: 1_012 },
    { documentStartedAt: 150, pagehideAt: 1_011, pagehideReceivedAt: 1_013 },
    { documentStartedAt: 1_005, pagehideAt: 2_090, pagehideReceivedAt: 2_092 }];
  assert.deepEqual(coverage.closeTeardownWindows(windows, ends).map(({ id, replacedDocuments, closedAt }) => [id, replacedDocuments, closedAt]),
    [[1, [100, 150], 1_013], [2, [], null], [3, [], null]]);
});

test('the 692 render opens a teardown window for each page.goto and closes the windows before it classifies', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /page\.goto = async \(/);
  assert.match(source, /pagehideReceivedAt: stamp\(\)/);
  assert.match(source, /closeTeardownWindows\(reloadLog, documentEnds\);\n\s+record\.browserErrors = classifyBrowserErrors/);
});

// N-d (2): to say which navigation tore down a document outside every render-issued window (the facilitator's two
// listen errors before its first reload in render-692-webkit-nd4), the render records each main-frame navigation.
test('the 692 render records each main-frame navigation with its time', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /page\.on\('framenavigated', \(frame\) => \{/);
  assert.match(source, /record\.mainFrameNavigations = mainFrameNavigations;/);
});

// N-e (review ND-S2): three rules that held but were unpinned.
test('a same-document page.goto opens no window, so a request in flight at it that later fails is a browser error', () => {
  const sameDocument = [{ id: 1, kind: 'goto', startedAt: 2_000, returnedAt: 2_010, replacedDocuments: [], closedAt: null }];
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: cut('resumeSession'), at: 2_500 }],
    requests: [{ url: `${HOST}resumeSession`, startedAt: 1_900, finishedAt: null, failedAt: 2_490 }], reloads: sameDocument })
    .map(({ noise }) => noise), [false]);
});

test('each request absorbs at most one error: a second failure of the same callable is a browser error', () => {
  const requests = [{ url: `${HOST}resumeSession`, startedAt: 900, finishedAt: null, failedAt: 1_010 }];
  const errors = [{ message: cut('resumeSession'), at: 1_020 }, { message: cut('resumeSession'), at: 1_040 }];
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors, requests, reloads }).map(({ noise }) => noise),
    [true, false]);
});

test('the 692 render fails the run on every browser error that is not reload noise', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /const pageErrors = record\.browserErrors\.filter\(\(entry\) => !entry\.noise\)\.map\(\(entry\) => entry\.message\);\n\s+if \(pageErrors\.length\) problem\(\{\}, `browser errors: \$\{pageErrors\.join\(' \| '\)\}`\);/);
});

// N-e (review ND-S1, probes P1 and P2): a module import failure names no request. When its raising document is known,
// the document rule decides alone; otherwise a cut module request counts only inside the window of the reload that
// cut it (up to its close, or its return).
const IMPORT = 'Importing a module script failed.';
const cutReload = [{ id: 1, kind: 'reload', startedAt: 1_000, returnedAt: 1_300, replacedDocuments: [100], closedAt: 1_030 }];
const cutScript = { url: 'http://127.0.0.1:5173/src/components/GmConsole.tsx', resourceType: 'script', startedAt: 990,
  finishedAt: null, failedAt: 1_010 };
test('the current document\'s own import failure a minute later is a browser error, with a cut module request left over', () => {
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: IMPORT, at: 61_000, documentStartedAt: 1_004 }],
    requests: [cutScript], reloads: cutReload }).map(({ noise }) => noise), [false]);
});
test('an import failure with its document unknown, a minute after the cutting reload closed, is a browser error', () => {
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: IMPORT, at: 61_000 }],
    requests: [cutScript], reloads: cutReload }).map(({ noise }) => noise), [false]);
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: IMPORT, at: 1_020 }],
    requests: [cutScript], reloads: cutReload }).map(({ noise, window }) => [noise, window]), [[true, 'in-flight']]);
});

// N-e (review ND-N1, probe P4): a replaced document's request that failed before the navigation was issued is not
// noise, even when its error is received after the issue. A few milliseconds of tolerance cover the two clocks.
test('a replaced document\'s failure before the issue is a browser error, beyond the clock tolerance', () => {
  const failedAt = (at) => coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: cut('readCandidateWorkspace'), at: 1_001 }],
    reloads: cutReload, requests: [{ url: `${HOST}readCandidateWorkspace`, startedAt: 950, finishedAt: null, failedAt: at,
      startedInPage: true, documentStartedAt: 100 }] }).map(({ noise }) => noise)[0];
  assert.equal(failedAt(960), false);
  assert.equal(failedAt(998), true);
});

// N-e (review ND-N2): the import rule reads which documents a window replaced from its pagehide, never from comparing
// the render's issue time with the page's time origin. A document whose origin reads just before the reload that
// created it (a page clock behind the render's) is the new document, so its import failure is a browser error.
test('an import failure from the document a reload created is a browser error, even with its origin before the issue', () => {
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: IMPORT, at: 1_020, documentStartedAt: 999 }],
    requests: [], reloads: cutReload }).map(({ noise }) => noise), [false]);
});

// N-e (review ND-N3): each noise entry tied to a request names that request's id, so the evidence can be re-checked.
test('a noise entry tied to a request carries the request id, and the render saves the tied requests', async () => {
  const [entry] = coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: cut('resumeSession'), at: 1_020 }],
    requests: [{ id: 7, url: `${HOST}resumeSession`, startedAt: 900, finishedAt: null, failedAt: 1_010 }], reloads });
  assert.equal(entry.requestId, 7);
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /record\.tiedRequests = requestLog\.filter\(/);
  assert.match(source, /id: requestLog\.length \+ 1/);
});

// N-e (mutants NE-IMPORT-FALLTHROUGH, ND-REPLACED-NO-ISSUE-BOUND): two guards the rows above did not reach alone.
test('with its document known and not replaced, an import failure inside the cutting window is still a browser error', () => {
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: IMPORT, at: 1_020, documentStartedAt: 1_004 }],
    requests: [cutScript], reloads: cutReload }).map(({ noise }) => noise), [false]);
});
test('a replaced document\'s request with no failure event is not noise for an error received before the issue', () => {
  assert.deepEqual(coverage.classifyBrowserErrors({ engine: 'webkit', errors: [{ message: cut('readCandidateWorkspace'), at: 999 }],
    reloads: cutReload, requests: [{ url: `${HOST}readCandidateWorkspace`, startedAt: 950, finishedAt: null, failedAt: null,
      startedInPage: true, documentStartedAt: 100 }] }).map(({ noise }) => noise), [false]);
});
