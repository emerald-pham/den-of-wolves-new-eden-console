#!/usr/bin/env node
// #692 rate-limited resume wait, rendered in the real app shell on this worktree's emulator row
// (never production Firebase).
//
// A member reloads their console until the server's resume limit (ten a minute for one member)
// refuses the reload's resume. The check samples the page once a second. Until the app sends its
// next resume the console stays live and server-fresh, because its listeners heard from the server.
// Until the server's retry time (the wait the first notice gives) the wait notice is up, says the
// console reconnects automatically and gives the wait, and on the live console says it stays in
// session and needs no reload (review N1); it may clear once that time passes, before
// the app's next paced retry sends the resume (the gap is recorded).
// After the window exactly one more resume reclaims the seat; while it is out the view is
// connecting from cache, as every resume of a live view is (#666), and it ends live and
// server-fresh with the notice cleared.
// While the notice is up it is laid out at narrow phone, wide desktop and short landscape, with
// full and reduced motion: below the fixed header, inside the viewport, no horizontal scroll,
// nothing covering it, the CIC monospace font at no less than the shared corner-notice size
// (`.cic-notice`, 0.72rem; docs/AESTHETICS.md), and text contrast of at least 4.5:1
// (scripts/render-contrast.mjs). Each view is saved as a screenshot.
//
// 0.6.3 (#692): the wait line counts down to the server's retry time (each second's figure is the
// time left, give or take the second's rounding), and the reclaiming resume goes out at that time,
// so the notice and the wait end together. The narrow phone is also laid out with 200% text
// (a 32 px root). 0.6.4 N-b: that view is enforced like the others (its readings stay under
// `largeText`), and every view is judged by the part of the notice its region shows, since on a
// phone the region scrolls (617-A4): below the header, or below the session rows where the status
// starts when the header is taller than the screen, with the whole wait line in view at rest and
// the text no smaller than 17.92 px with 200% text (617-A3). Review N7: the same burst and wait run on a
// facilitator's GM console. The facilitator's join also reloads the page right after Join as GM
// (#672: a GM page reloaded right after claiming GM must keep the claim id), and records whether
// the reloaded page ends with the GM instance it claimed.
//
// Evidence class: the real app shell against a real local emulator session. The member joins
// through the ordinary UI as the Aegis Executive Officer; the facilitator joins through the
// ordinary UI, the app's own local emulator GM control (dev-only, a disclosed shortcut) and Join as
// GM; the rest of the table are authenticated HTTP actors (scripts/pc07-authenticated-session.mjs).
// The limit is reached by ordinary page reloads. Viewport, text size and motion change on the live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-692-render-ratelimit-wait.mjs`. PROMPT_692_ENGINE picks `chromium` (the
// default) or `webkit`; WebKit uses PROMPT_692_WEBKIT_EXECUTABLE when set. Evidence:
// PROMPT_692_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { settleRenderCleanup } from './proof-teardown.mjs';
import { CONTRAST_SAMPLER_SOURCE, measureContrast } from './render-contrast.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { unmeasuredPairs } from './prompt-692-render-coverage.mjs';
import { knownTimingGap, minNoticeFontPx, needsAnotherWait, pairsToMeasure, shownNoticeProblems } from './prompt-692-render-coverage.mjs';
import { classifyBrowserErrors, closeTeardownWindows } from './prompt-692-render-coverage.mjs';

// N-d and N-d (2): WebKit reports a request that a deliberate navigation cuts off as an access-control failure (or a
// cut module import). Each participant's page records its page errors, its requests (network events and the page's own
// starts), each document's pagehide, and the navigations the render issues (each reload and each page.goto, the
// harness's join included); classifyBrowserErrors decides noise by those navigations' teardown windows. Every entry is
// kept in the evidence with its reload id and window; any other page error is a problem.

/** A strictly increasing wall-clock stamp, so events received in one millisecond keep their order. */
let lastStamp = 0;
const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 0.001));

/**
 * In the page: reports each fetch and XHR when the page starts it and when it settles, and each uncaught error with the
 * document that raised it, on the page's own clock. WebKit can fail a request the reload cut before it reaches the
 * network, so no network event records it (render-692-webkit-nd2); these records are those requests.
 */
const PAGE_TRACE_SOURCE = () => {
  const report = (entry) => {
    try { window.__dow692Trace?.({ ...entry, documentStartedAt: performance.timeOrigin, at: performance.timeOrigin + performance.now() }); }
    catch { /* the page is going away */ }
  };
  const absolute = (url) => { try { return new URL(String(url), location.href).href; } catch { return String(url); } };
  let next = 0;
  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    const id = (next += 1);
    report({ kind: 'request', id, url: absolute(input instanceof Request ? input.url : input), resourceType: 'fetch' });
    const result = nativeFetch.call(this, input, init);
    result.then(() => report({ kind: 'finished', id }), () => report({ kind: 'failed', id }));
    return result;
  };
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__dow692Url = absolute(url);
    return open.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    const id = (next += 1);
    report({ kind: 'request', id, url: this.__dow692Url, resourceType: 'xhr' });
    this.addEventListener('load', () => report({ kind: 'finished', id }));
    for (const type of ['error', 'abort', 'timeout']) this.addEventListener(type, () => report({ kind: 'failed', id }));
    return send.apply(this, args);
  };
  window.addEventListener('unhandledrejection', (event) => report({ kind: 'error', message: event.reason?.message ?? String(event.reason) }));
  window.addEventListener('error', (event) => report({ kind: 'error', message: event.error?.message ?? event.message }));
  window.addEventListener('pagehide', () => report({ kind: 'pagehide' }));
};

/**
 * Records one participant page's page errors, requests (network events and the page's own starts), document pagehides
 * and the navigations the render issues on it. Errors the harness saw before this ran are kept with no time, so they always count as
 * browser errors.
 */
const trackPage = async (member) => {
  const { page } = member;
  const errorLog = member.errors.map((message) => ({ message, at: null }));
  const requestLog = [];
  const reloadLog = [];
  const pageErrors = [];
  const documentEnds = [];
  const mainFrameNavigations = [];
  const entries = new WeakMap();
  const pageEntries = new Map();
  page.on('pageerror', (error) => errorLog.push({ message: error.message, at: stamp() }));
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) mainFrameNavigations.push({ url: frame.url(), at: stamp() });
  });
  page.on('request', (request) => {
    const entry = { id: requestLog.length + 1, url: request.url(), resourceType: request.resourceType(), startedAt: stamp(), finishedAt: null, failedAt: null };
    entries.set(request, entry);
    requestLog.push(entry);
  });
  page.on('requestfinished', (request) => { const entry = entries.get(request); if (entry) entry.finishedAt = stamp(); });
  page.on('requestfailed', (request) => {
    const entry = entries.get(request);
    if (entry) { entry.failedAt = stamp(); entry.failure = request.failure()?.errorText ?? null; }
  });
  await page.exposeBinding('__dow692Trace', (_source, trace) => {
    const key = `${trace.documentStartedAt}:${trace.id}`;
    if (trace.kind === 'request') {
      const entry = { id: requestLog.length + 1, url: trace.url, resourceType: trace.resourceType, startedAt: trace.at, finishedAt: null, failedAt: null,
        startedInPage: true, documentStartedAt: trace.documentStartedAt };
      pageEntries.set(key, entry);
      requestLog.push(entry);
    } else if (trace.kind === 'finished' || trace.kind === 'failed') {
      const entry = pageEntries.get(key);
      if (entry) entry[trace.kind === 'finished' ? 'finishedAt' : 'failedAt'] = trace.at;
    } else if (trace.kind === 'pagehide') documentEnds.push({ documentStartedAt: trace.documentStartedAt, pagehideAt: trace.at, pagehideReceivedAt: stamp() });
    else if (trace.kind === 'error') pageErrors.push({ message: trace.message, at: trace.at, documentStartedAt: trace.documentStartedAt });
  });
  await page.addInitScript(PAGE_TRACE_SOURCE);
  // N-d (2): every page.goto, the harness's join included, is a render-issued navigation and opens a teardown window.
  const goto = page.goto.bind(page);
  page.goto = async (url, options) => {
    const window = { id: reloadLog.length + 1, kind: 'goto', startedAt: Date.now() };
    reloadLog.push(window);
    try { return await goto(url, options); } finally { window.returnedAt = stamp(); }
  };
  /** Ties each page error to the document that raised it: the same message reported in the page, nearest in time. */
  const tieDocuments = () => {
    const tied = new Set();
    for (const error of errorLog) {
      if (typeof error.at !== 'number') continue;
      let own = null;
      for (const candidate of pageErrors) {
        if (tied.has(candidate) || candidate.message !== error.message || Math.abs(candidate.at - error.at) > 2_000) continue;
        if (!own || Math.abs(candidate.at - error.at) < Math.abs(own.at - error.at)) own = candidate;
      }
      if (own) { tied.add(own); error.documentStartedAt = own.documentStartedAt; }
    }
  };
  member.tracking = { errorLog, requestLog, reloadLog, tieDocuments, documentEnds, mainFrameNavigations };
  return member;
};

const script = 'node scripts/prompt-692-render-ratelimit-wait.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-692-render-ratelimit-wait' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const engine = process.env.PROMPT_692_ENGINE === 'webkit' ? 'webkit' : 'chromium';
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const directory = process.env.PROMPT_692_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-692-ratelimit-wait-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-692-render-ratelimit-wait', engine, sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    participants: {}, problems: [] };
  const VIEWS = [
    { name: 'narrow-phone', width: 320, height: 844 },
    { name: 'narrow-phone-200-text', width: 320, height: 844, root: '32px', largeText: true },
    { name: 'wide-desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const WAIT_LINE = /reconnects automatically/i;
  let app, browser, f;

  /** The wait notice's text, place against the header, fonts and contrast samples, as the engine reports them. */
  const inspect = (page) => page.evaluate((pattern) => {
    const notice = [...document.querySelectorAll('aside.cic-notice[role="alert"]')]
      .find((element) => new RegExp(pattern, 'i').test(element.textContent ?? ''));
    if (!notice) return { missing: true };
    const box = notice.getBoundingClientRect();
    const header = document.querySelector('header.app-header')?.getBoundingClientRect() ?? null;
    const regionBox = notice.closest('.cic-notice-region')?.getBoundingClientRect() ?? null;
    const status = document.querySelector('.primary-status')?.getBoundingClientRect() ?? null;
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`notice spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    const contrastSamples = [];
    const fonts = new Set();
    let minFontPx = Infinity;
    for (const element of notice.querySelectorAll('h2, h3, p, span, strong, button')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      if (rect.left < box.left - 1 || rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      contrastSamples.push(globalThis.renderContrastSample(element));
      fonts.add(style.fontFamily.split(',')[0].trim());
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    // N-b: what the player sees is the part of the notice its region shows (on a phone the region scrolls), so the
    // hit-test reads the top of that part.
    const shownTop = Math.max(box.top, regionBox?.top ?? box.top);
    const topElement = document.elementFromPoint(box.left + box.width / 2, Math.max(0, shownTop) + 4);
    // The wait line: the innermost element that says how long the wait is.
    const waitElement = [...notice.querySelectorAll('*')].filter((element) => /in about \d+ seconds?/.test(element.textContent ?? ''))
      .find((element) => ![...element.children].some((child) => /in about \d+ seconds?/.test(child.textContent ?? '')));
    const waitBox = waitElement?.getBoundingClientRect() ?? null;
    const rect = (r) => (r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null);
    const geometry = { notice: rect(box), region: rect(regionBox), headerBottom: header?.bottom ?? null,
      statusTop: status?.top ?? null, viewport: { width: innerWidth, height: innerHeight }, waitLine: rect(waitBox),
      coveredAtShownTop: !topElement || !notice.contains(topElement) };
    // The cycle-initialization transmission takes no pointer events, so the hit-test above passes through it.
    if (document.querySelector('.intrusion--fleet, .turn-start-announcement__console')) problems.push('the cycle transmission covers the page');
    return { text: notice.innerText, problems, contrastSamples, fonts: [...fonts], minFontPx,
      notice: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
      headerBottom: header?.bottom ?? null, viewport: { width: innerWidth, height: innerHeight }, geometry };
  }, WAIT_LINE.source);

  /** As `inspect`, with the placement problems of the notice's shown part (N-b). */
  const inspectShown = async (page) => {
    const measured = await inspect(page);
    if (!measured.missing) measured.problems.push(...shownNoticeProblems(measured.geometry));
    return measured;
  };

  /**
   * Reloads one participant's page until the server refuses a resume, then samples it once a second
   * until the seat is reclaimed. Returns the participant's evidence; problems go to the shared list.
   */
  const burstAndWatch = async (who, member, route, live) => {
    const { page } = member;
    const { errorLog, requestLog, reloadLog, tieDocuments, documentEnds, mainFrameNavigations } = member.tracking;
    const record = { reloads: 0, timeline: [], layout: [], largeText: [] };
    evidence.participants[who] = record;
    const problem = (where, text) => { evidence.problems.push({ who, ...where, problem: text }); };
    await page.goto(route);
    await member.until(`${who}: live console before the reloads`, live);

    /**
     * One wait: a reload burst until the server refuses a resume, then a sample a second until the seat is reclaimed,
     * laying the notice out in each pair not yet measured. The first wait keeps its readings on the record itself; a
     * later one (review N9) on `record.laterWaits`, and its problems name it.
     */
    const waitOnce = async (wait, round) => {
    const waitWhere = round > 1 ? { wait: round } : {};
    // Ordinary reloads, each waiting for its resume's answer, until the server refuses one.
    const resumeReplies = () => member.callableResponses.filter((reply) => reply.name === 'resumeSession');
    let refusal;
    for (let reload = 1; reload <= 20 && !refusal; reload += 1) {
      const before = resumeReplies().length;
      reloadLog.push({ id: reloadLog.length + 1, startedAt: Date.now() });
      await page.reload();
      reloadLog.at(-1).returnedAt = stamp();
      reloadLog.at(-1).navigationStartedAt = await page.evaluate(() => performance.timeOrigin);
      wait.reloads = reload;
      const deadline = Date.now() + 30_000;
      while (resumeReplies().length === before && Date.now() < deadline) await delay(100);
      const reply = resumeReplies().at(-1);
      if (reply && resumeReplies().length > before && reply.error?.status === 'RESOURCE_EXHAUSTED') refusal = reply;
      else await member.until(`${who}: live after reload ${reload}`, live);
      if (!refusal) continue;
      // A resume an earlier reload left in flight can still be accepted after the refusal; the page is then rightly
      // live with no wait. That burst ended in an accepted resume, not a wait: count it and reload on.
      const settle = Date.now() + 15_000;
      const requested = () => member.callableRequests.filter((request) => request.name === 'resumeSession').length;
      while (resumeReplies().length < requested() && Date.now() < settle) await delay(100);
      await delay(1_000);
      if (resumeReplies().some((later) => later.at > refusal.at && !later.error)) {
        wait.supersededRefusals = (wait.supersededRefusals ?? 0) + 1;
        refusal = undefined;
        await member.until(`${who}: live after a superseded refusal`, live);
      } else {
        // The page applies the last refusal it hears (a resume still in flight may be refused after the first one);
        // the wait is timed from that one.
        refusal = resumeReplies().filter((later) => later.error?.status === 'RESOURCE_EXHAUSTED').at(-1);
      }
    }
    assert.ok(refusal, `${who}: a reload burst reaches the resume limit.`);
    const refusedAt = refusal.at;
    const resumesAtRefusal = member.callableRequests.filter((request) => request.name === 'resumeSession').length;
    wait.refusal = { reloads: wait.reloads, at: new Date(refusedAt).toISOString() };

    // Sample the page once a second until the seat is reclaimed (at most 75 s).
    const pending = pairsToMeasure(VIEWS, [...record.layout, ...record.largeText]);
    let recoveredAt = null;
    let windowSeconds = null;
    for (let second = 1; second <= 75; second += 1) {
      await delay(Math.max(0, refusedAt + second * 1_000 - Date.now()));
      const state = await member.observe();
      // The once-a-second read samples its text too, so it needs the page sampler that measureContrast installs.
      await page.evaluate(CONTRAST_SAMPLER_SOURCE);
      const measured = await inspect(page);
      const resumes = member.callableRequests.filter((request) => request.name === 'resumeSession').length - resumesAtRefusal;
      const shownSeconds = measured.missing ? null : Number(measured.text.match(/in about (\d+) seconds?/)?.[1] ?? NaN);
      // The page's own clock and the notice's retry time, beside this script's, so a lagging countdown can be told
      // apart from a late sample.
      const clock = await page.evaluate(async () => {
        const { useSessionStore } = await import('/src/store/useSessionStore.ts');
        return { pageNow: Date.now(), retryAt: useSessionStore.getState().communicationError?.retryAt ?? null };
      }).catch(() => null);
      wait.timeline.push({ second, sampledAtMs: Date.now() - refusedAt, pageNowMs: clock ? clock.pageNow - refusedAt : null,
        retryAtMs: clock?.retryAt ? clock.retryAt - refusedAt : null,
        connection: state.connection, freshness: state.freshness, role: state.role,
        notice: measured.missing ? null : measured.text.replace(/\s+/g, ' '), shownSeconds, resumesAfterRefusal: resumes });
      const accepted = member.callableResponses.some((reply) => reply.name === 'resumeSession' &&
        reply.at > refusedAt && !reply.error);
      // The first notice gives the server's wait, rounded up to a whole second.
      if (windowSeconds === null && shownSeconds !== null) {
        windowSeconds = shownSeconds;
        wait.windowSeconds = windowSeconds;
      }
      // Until the app sends its next resume the console keeps its live authority.
      if (resumes === 0 && !live(state)) {
        problem({ ...waitWhere, second }, `the console is ${state.connection}/${state.freshness} before the next resume`);
      }
      // Until the server's retry time the wait notice is up (a second's margin for the rounding).
      if (resumes === 0 && (windowSeconds === null || !(second >= windowSeconds - 1))) {
        if (measured.missing) problem({ ...waitWhere, second }, 'the wait notice is missing during the wait');
        else if (!/in about \d+ seconds?/.test(measured.text)) problem({ ...waitWhere, second }, 'the wait notice gives no wait');
        else if (/then retry/i.test(measured.text)) problem({ ...waitWhere, second }, 'the wait notice asks the player to retry');
        // Review N1: beside a live, in-session header it says the console stays in session.
        else if (live(state) && !/stays in session.*no reload is needed/i.test(measured.text)) {
          problem({ ...waitWhere, second }, 'the live console\'s wait notice does not say it stays in session');
        }
        // 0.6.3: the line counts down to the notice's retry time, read against the page's clock at the sample (the
        // samples after a slow layout read come in a burst, so the script's second is not the page's).
        else if (clock?.retryAt && Math.abs(shownSeconds - Math.max(1, Math.ceil((clock.retryAt - clock.pageNow) / 1_000))) > 1) {
          problem({ ...waitWhere, second }, `the wait line says ${shownSeconds} s with ${Math.ceil((clock.retryAt - clock.pageNow) / 1_000)} s left`);
        }
      } else if (resumes === 0 && measured.missing) {
        (wait.clearedBeforeResumeSeconds ??= []).push(second);
      }
      // Lay the notice out in each view early in the wait, while it is certainly up.
      // Only with at least 3 s left, so the notice cannot end (and its glyphs leave the screen) mid-measure.
      if (resumes === 0 && !measured.missing && second >= 3 && shownSeconds >= 3 && pending.length > 0) {
        const { view, motion } = pending.shift();
        await page.setViewportSize({ width: view.width, height: view.height });
        await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, view.root ?? '');
        await page.emulateMedia({ reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference' });
        await page.evaluate(() => window.scrollTo(0, 0));
        await delay(300);
        const where = { view: view.name, motion };
        let result;
        try {
          result = await measureContrast(page, () => inspectShown(page));
        } catch (error) {
          // A notice that ended during the measure is a wait too short for every view, not a layout fault.
          const after = await inspect(page);
          await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
          if (!after.missing) throw error;
          // The pair stays unmeasured, so a later wait lays it out again (review N9).
          (record.layoutInterrupted ??= []).push({ ...where, ...waitWhere, reason: 'the wait ended during the measure' });
          continue;
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        if (result.missing) { problem(where, 'the wait notice is missing'); continue; }
        const found = [...result.problems];
        // The shared corner-notice size at the default 16 px root (0.72rem).
        // The shared corner-notice size at the default 16 px root (0.72rem), or 617-A3's floor with 200% text.
        if (!(result.minFontPx >= minNoticeFontPx(view))) found.push(`smallest notice text is ${result.minFontPx}px`);
        if (result.fonts.some((font) => font !== 'ui-monospace')) found.push(`notice fonts ${result.fonts.join(', ')}`);
        if (!(result.minContrast >= 4.5)) found.push(`text contrast ${result.minContrast}:1 is not at least 4.5:1`);
        (view.largeText ? record.largeText : record.layout).push({ ...where, ...result, findings: found });
        for (const text of found) problem(where, text);
        await page.screenshot({ path: join(directory, `${engine}-${who}-wait-notice-${view.name}-${motion}.png`) });
      }
      if (accepted && live(state) && measured.missing) { recoveredAt = second; break; }
    }
    wait.recoveredAtSecond = recoveredAt;
    if (recoveredAt === null) problem(waitWhere, 'the console did not recover live with the notice cleared within 75 s');
    // 0.6.3: the reclaiming resume goes out at the retry time, so the notice ends with the wait, not seconds before.
    if ((wait.clearedBeforeResumeSeconds?.length ?? 0) > 1) {
      problem(waitWhere, `the notice cleared ${wait.clearedBeforeResumeSeconds.length} s before the next resume`);
    }
    const resumesAfter = member.callableRequests.filter((request) => request.name === 'resumeSession').length - resumesAtRefusal;
    wait.resumesAfterRefusal = resumesAfter;
    if (resumesAfter > 1) problem(waitWhere, `${resumesAfter} resumes after the refusal; one should reclaim the seat`);
    return recoveredAt !== null;
    };

    // Review N9: how much of the wait is left after the burst depends on how long the burst took, so a wait can be too
    // short for every pair on timing alone. Wait again, up to the bound, for the standard pairs still missing.
    let round = 1;
    for (;; round += 1) {
      const wait = round === 1 ? record : { reloads: 0, timeline: [] };
      if (round > 1) (record.laterWaits ??= []).push(wait);
      const recovered = await waitOnce(wait, round);
      if (!recovered || !needsAnotherWait(VIEWS, [...record.layout, ...record.largeText], round)) break;
    }
    record.waits = round;
    // The pairs no wait reached are listed; each fails the run below (N-a, and N-b for the 200% text view).
    for (const { view, motion } of pairsToMeasure(VIEWS, [...record.layout, ...record.largeText])) {
      (record.layoutNotReached ??= []).push({ view: view.name, motion, reason: 'the wait ended first' });
    }
    // 0.6.4 (N-a, N-b): every view and motion pair, the 200% text view included, must be measured; a pair no wait
    // reached fails the run. The known WebKit facilitator gap (review N9) is only labelled, never tolerated.
    if (knownTimingGap(engine, who)) record.knownGapPairs = unmeasuredPairs(VIEWS, [...record.layout, ...record.largeText]);
    for (const missed of unmeasuredPairs(VIEWS, [...record.layout, ...record.largeText])) {
      problem(missed, 'this view and motion pair was not measured while the wait notice was up');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(directory, `${engine}-${who}-recovered-phone.png`) });
    tieDocuments();
    closeTeardownWindows(reloadLog, documentEnds);
    record.browserErrors = classifyBrowserErrors({ engine, errors: errorLog, requests: requestLog, reloads: reloadLog });
    record.renderReloads = reloadLog;
    // N-e (ND-N3): the requests the noise entries name, so each tie can be re-checked from the evidence.
    const tiedIds = new Set(record.browserErrors.map((entry) => entry.requestId).filter((id) => id !== undefined));
    record.tiedRequests = requestLog.filter((request) => tiedIds.has(request.id));
    record.documentEnds = documentEnds;
    record.mainFrameNavigations = mainFrameNavigations;
    // Diagnostic: the recorded requests whose URL a browser error (not noise) names, so its classification can be read.
    record.browserErrorRequests = record.browserErrors.filter((entry) => !entry.noise).map((entry) => ({ message: entry.message,
      documentStartedAt: errorLog.find((error) => error.message === entry.message && error.at === entry.at)?.documentStartedAt ?? null,
      requests: requestLog.filter((request) => entry.message.startsWith(`${request.url.replace(/^[a-z]+:\//, '')} `)) }));
    record.reloadNoise = record.browserErrors.filter((entry) => entry.noise).length;
    const pageErrors = record.browserErrors.filter((entry) => !entry.noise).map((entry) => entry.message);
    if (pageErrors.length) problem({}, `browser errors: ${pageErrors.join(' | ')}`);
  };

  /**
   * A browser facilitator: ordinary join, the app's own local GM control, then Join as GM, with a
   * reload right after the press (#672). Records the claim id the page stored before the reload and
   * the GM instance the reloaded page ends with.
   */
  const openFacilitator = async (joinCode) => {
    const member = await trackPage(await openReconnectMember(browser, { uiUrl: app.url, label: 'facilitator' }));
    await member.join(joinCode);
    await member.page.goto(`${app.url}/#/console`);
    await member.page.getByRole('button', { name: /settings/i }).first().click();
    await member.page.getByRole('button', { name: 'Authorize local emulator GM' }).click();
    await member.page.getByText('GM access remains authorized on this device', { exact: false }).waitFor();
    await member.page.keyboard.press('Escape');
    await member.page.getByRole('link', { name: 'GM join' }).click();
    await member.page.locator('#gm-instance-name').fill(`${engine} facilitator`);
    await member.page.getByRole('button', { name: 'Join as GM' }).click();
    const stored = () => member.page.evaluate(() => {
      const state = JSON.parse(window.localStorage.getItem('dow-new-eden-session') ?? '{}').state ?? {};
      return { claimInstanceId: state.gmClaimInFlight?.instanceId ?? null, gmInstanceId: state.gmInstance?.id ?? null };
    });
    const beforeReload = await stored();
    const claimRepliesBefore = member.callableResponses.filter((reply) => reply.name === 'claimGmInstance').length;
    member.tracking.reloadLog.push({ id: member.tracking.reloadLog.length + 1, startedAt: Date.now() });
    await member.page.reload();
    member.tracking.reloadLog.at(-1).returnedAt = stamp();
    member.tracking.reloadLog.at(-1).navigationStartedAt = await member.page.evaluate(() => performance.timeOrigin);
    const reloadClaim = { beforeReload, claimRepliedBeforeReload: claimRepliesBefore > 0 };
    evidence.reloadRightAfterClaim = reloadClaim;
    await member.until('browser facilitator live after the reload', (s) => s.connection === 'live', 90_000);
    // The reload can cut the claim's request before the server takes it. The page must end in the state the server
    // holds: the claimed instance if the server committed it, else no GM instance (and the member joins again).
    const committedOnServer = async () => Boolean(beforeReload.claimInstanceId) &&
      (await f.db.doc(`sessions/${f.sessionId}/gmInstances/${beforeReload.claimInstanceId}`).get()).exists;
    // Up to 30 s for a committed claim to be adopted; a claim the server has not taken within 10 s was cut.
    const started = Date.now();
    let after = await stored();
    let committed = await committedOnServer();
    while (committed ? after.gmInstanceId !== beforeReload.claimInstanceId && Date.now() - started < 30_000
      : Date.now() - started < 10_000) {
      await delay(500);
      after = await stored();
      committed = await committedOnServer();
    }
    reloadClaim.afterReload = after;
    reloadClaim.committedOnServer = committed;
    reloadClaim.claimRequests = member.callableRequests.filter((request) => request.name === 'claimGmInstance').length;
    reloadClaim.keptClaimedInstance = Boolean(beforeReload.claimInstanceId) && after.gmInstanceId === beforeReload.claimInstanceId;
    if (committed && !reloadClaim.keptClaimedInstance) {
      evidence.problems.push({ who: 'facilitator', problem: 'the server holds the claim but the reloaded page has not its GM instance' });
    } else if (!committed && after.gmInstanceId) {
      evidence.problems.push({ who: 'facilitator', problem: 'the reloaded page shows a GM instance the server does not hold' });
    }
    if (!committed) {
      // Nothing was committed: the facilitator joins again, as at the table.
      await member.page.goto(`${app.url}/#/console`);
      await member.page.getByRole('link', { name: 'GM join' }).click();
      await member.page.locator('#gm-instance-name').fill(`${engine} facilitator`);
      await member.page.getByRole('button', { name: 'Join as GM' }).click();
    }
    await member.until('browser facilitator is GM', (s) => s.role === 'gm' && s.connection === 'live', 90_000);
    await member.page.evaluate(() => { window.location.hash = '#/gm'; });
    await member.page.waitForFunction(() => window.location.hash === '#/gm', null, { timeout: 15_000 });
    return member;
  };

  try {
    app = await startEmulatorApp();
    browser = engine === 'webkit'
      ? await webkit.launch({ headless: true,
        ...(process.env.PROMPT_692_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_692_WEBKIT_EXECUTABLE } : {}) })
      : await chromium.launch({ headless: true });
    let member;
    f = await createPc07AuthenticatedSession('#692 rate-limit wait render', 13, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { 'executive-officer': async (code) => {
        member = await trackPage(await openReconnectMember(browser, { uiUrl: app.url, label: 'executive-officer' }));
        return member.join(code);
      } } });
    const live = (s) => s.connection === 'live' && s.freshness === 'server' && s.sessionId === f.sessionId;
    await burstAndWatch('member', member, `${app.url}/#/ships/aegis/roles/executive-officer`, live);
    const facilitator = await openFacilitator((await f.session.get()).get('joinCode'));
    await burstAndWatch('facilitator', facilitator, `${app.url}/#/gm`, (s) => live(s) && s.role === 'gm');
    evidence.result = evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
    evidence.completedAt = new Date().toISOString();
    // A failed write here must not skip the teardown; the write after it is the one that must succeed.
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`).catch(error => console.error(error));
    // 0.6.4 (#530, review F2 and R2-N4): a lost teardown step turns a pass into CLEANUP_INCOMPLETE, and the
    // evidence is written again after the teardown so it records it.
    await settleRenderCleanup(evidence, [
      { name: `${engine}.close`, timeoutMs: 30_000, run: () => browser?.close() },
      { name: 'session cleanup', timeoutMs: 60_000, run: () => f?.cleanup() },
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
    ], { log: console.log });
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
