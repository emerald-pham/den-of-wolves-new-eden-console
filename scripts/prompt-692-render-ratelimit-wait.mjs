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
// Evidence class: the real app shell against a real local emulator session. The member joins
// through the ordinary UI as the Aegis Executive Officer; the rest of the table are authenticated
// HTTP actors (scripts/pc07-authenticated-session.mjs). The limit is reached by ordinary page
// reloads. Viewport and motion change on the live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-692-render-ratelimit-wait.mjs`. Evidence: PROMPT_692_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { boundedTeardown } from './proof-teardown.mjs';
import { withLowestContrast } from './render-contrast.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-692-render-ratelimit-wait.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-692-render-ratelimit-wait' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const directory = process.env.PROMPT_692_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-692-ratelimit-wait-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-692-render-ratelimit-wait', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    reloads: 0, timeline: [], layout: [], problems: [] };
  const VIEWS = [
    { name: 'narrow-phone', width: 320, height: 844 },
    { name: 'wide-desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const WAIT_LINE = /reconnects automatically/i;
  let app, browser, f;
  const problem = (where, text) => { evidence.problems.push({ ...where, problem: text }); };

  /** The wait notice's text, place against the header, fonts and contrast samples, as the engine reports them. */
  const inspect = (page) => page.evaluate((pattern) => {
    const notice = [...document.querySelectorAll('aside.cic-notice[role="alert"]')]
      .find((element) => new RegExp(pattern, 'i').test(element.textContent ?? ''));
    if (!notice) return { missing: true };
    const grounds = (element) => {
      const layers = [];
      for (let node = element; node; node = node.parentElement) layers.push(getComputedStyle(node).backgroundColor);
      return layers;
    };
    const box = notice.getBoundingClientRect();
    const header = document.querySelector('header.app-header')?.getBoundingClientRect() ?? null;
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`notice spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    if (box.bottom > innerHeight + 1) problems.push(`notice ends at ${Math.round(box.bottom)} below the ${innerHeight}px viewport`);
    if (header && box.top < header.bottom - 1) {
      problems.push(`notice top ${Math.round(box.top)} is under the header, which ends at ${Math.round(header.bottom)}`);
    }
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
      contrastSamples.push({ color: style.color, grounds: grounds(element) });
      fonts.add(style.fontFamily.split(',')[0].trim());
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    // A notice in the page's flow can be scrolled out of view; the player sees it where it sits now.
    const topElement = document.elementFromPoint(box.left + box.width / 2, Math.max(0, box.top) + 4);
    if (!topElement || !notice.contains(topElement)) problems.push('another element covers the notice');
    return { text: notice.innerText, problems, contrastSamples, fonts: [...fonts], minFontPx,
      notice: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
      headerBottom: header?.bottom ?? null, viewport: { width: innerWidth, height: innerHeight } };
  }, WAIT_LINE.source);

  try {
    app = await startEmulatorApp();
    browser = await chromium.launch({ headless: true });
    let member;
    f = await createPc07AuthenticatedSession('#692 rate-limit wait render', 13, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { 'executive-officer': async (code) => {
        member = await openReconnectMember(browser, { uiUrl: app.url, label: 'executive-officer' });
        return member.join(code);
      } } });
    const { page } = member;
    const live = (s) => s.connection === 'live' && s.freshness === 'server' && s.sessionId === f.sessionId;
    await page.goto(`${app.url}/#/ships/aegis/roles/executive-officer`);
    await member.until('live console before the reloads', live);

    // Ordinary reloads, each waiting for its resume's answer, until the server refuses one.
    const resumeReplies = () => member.callableResponses.filter((reply) => reply.name === 'resumeSession');
    let refusal;
    for (let reload = 1; reload <= 14 && !refusal; reload += 1) {
      const before = resumeReplies().length;
      await page.reload();
      evidence.reloads = reload;
      const deadline = Date.now() + 30_000;
      while (resumeReplies().length === before && Date.now() < deadline) await delay(100);
      const reply = resumeReplies().at(-1);
      if (reply && resumeReplies().length > before && reply.error?.status === 'RESOURCE_EXHAUSTED') refusal = reply;
      else await member.until(`live after reload ${reload}`, live);
    }
    assert.ok(refusal, 'A reload burst reaches the resume limit.');
    const refusedAt = refusal.at;
    const resumesAtRefusal = member.callableRequests.filter((request) => request.name === 'resumeSession').length;
    evidence.refusal = { reloads: evidence.reloads, at: new Date(refusedAt).toISOString() };

    // Sample the page once a second until the seat is reclaimed (at most 75 s).
    let viewIndex = 0;
    let recoveredAt = null;
    let windowSeconds = null;
    for (let second = 1; second <= 75; second += 1) {
      await delay(Math.max(0, refusedAt + second * 1_000 - Date.now()));
      const state = await member.observe();
      const measured = await inspect(page);
      const resumes = member.callableRequests.filter((request) => request.name === 'resumeSession').length - resumesAtRefusal;
      evidence.timeline.push({ second, connection: state.connection, freshness: state.freshness,
        notice: measured.missing ? null : measured.text.replace(/\s+/g, ' '), resumesAfterRefusal: resumes });
      const accepted = member.callableResponses.some((reply) => reply.name === 'resumeSession' &&
        reply.at > refusedAt && !reply.error);
      // The first notice gives the server's wait, rounded up to a whole second.
      if (windowSeconds === null && !measured.missing) {
        windowSeconds = Number(measured.text.match(/in about (\d+) seconds/)?.[1] ?? NaN);
        evidence.windowSeconds = windowSeconds;
      }
      // Until the app sends its next resume the console keeps its live authority.
      if (resumes === 0 && !live(state)) {
        problem({ second }, `the console is ${state.connection}/${state.freshness} before the next resume`);
      }
      // Until the server's retry time the wait notice is up (a second's margin for the rounding).
      if (resumes === 0 && (windowSeconds === null || !(second >= windowSeconds - 1))) {
        if (measured.missing) problem({ second }, 'the wait notice is missing during the wait');
        else if (!/in about \d+ seconds/.test(measured.text)) problem({ second }, 'the wait notice gives no wait');
        else if (/then retry/i.test(measured.text)) problem({ second }, 'the wait notice asks the player to retry');
        // Review N1: beside a live, in-session header it says the console stays in session.
        else if (live(state) && !/stays in session.*no reload is needed/i.test(measured.text)) {
          problem({ second }, 'the live console\'s wait notice does not say it stays in session');
        }
      } else if (resumes === 0 && measured.missing) {
        (evidence.clearedBeforeResumeSeconds ??= []).push(second);
      }
      // Lay the notice out in each view early in the wait, while it is certainly up.
      if (resumes === 0 && !measured.missing && second >= 3 && viewIndex < VIEWS.length * 2) {
        const view = VIEWS[Math.floor(viewIndex / 2)];
        const motion = viewIndex % 2 === 0 ? 'full' : 'reduce';
        viewIndex += 1;
        await page.setViewportSize({ width: view.width, height: view.height });
        await page.emulateMedia({ reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference' });
        await delay(300);
        const where = { view: view.name, motion };
        const result = withLowestContrast(await inspect(page));
        if (result.missing) { problem(where, 'the wait notice is missing'); continue; }
        evidence.layout.push({ ...where, ...result });
        for (const text of result.problems) problem(where, text);
        // The shared corner-notice size at the default 16 px root (0.72rem).
        if (!(result.minFontPx >= 11.5)) problem(where, `smallest notice text is ${result.minFontPx}px`);
        if (result.fonts.some((font) => font !== 'ui-monospace')) problem(where, `notice fonts ${result.fonts.join(', ')}`);
        if (!(result.minContrast >= 4.5)) problem(where, `text contrast ${result.minContrast}:1 is not at least 4.5:1`);
        await page.screenshot({ path: join(directory, `wait-notice-${view.name}-${motion}.png`) });
      }
      if (accepted && live(state) && measured.missing) { recoveredAt = second; break; }
    }
    evidence.recoveredAtSecond = recoveredAt;
    if (recoveredAt === null) problem({}, 'the console did not recover live with the notice cleared within 75 s');
    const resumesAfter = member.callableRequests.filter((request) => request.name === 'resumeSession').length - resumesAtRefusal;
    evidence.resumesAfterRefusal = resumesAfter;
    if (resumesAfter > 1) problem({}, `${resumesAfter} resumes after the refusal; one should reclaim the seat`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(directory, 'recovered-phone.png') });
    evidence.browserErrors = member.errors;
    if (member.errors.length) problem({}, `browser errors: ${member.errors.join(' | ')}`);
    evidence.result = evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
    evidence.completedAt = new Date().toISOString();
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    evidence.teardown = await boundedTeardown([
      { name: 'chromium.close', timeoutMs: 30_000, run: () => browser?.close() },
      { name: 'session cleanup', timeoutMs: 60_000, run: () => f?.cleanup() },
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
    ], { log: console.log });
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
