#!/usr/bin/env node
// #620 Blacksmith console repair, rendered in the real app shell on this worktree's emulator row
// (#530 review N1 and N2: never production Firebase).
//
//   1. Layout (Chromium): at narrow phone, phone, wide desktop and short landscape, with full and
//      reduced motion, the panel uses the CIC monospace font at 14 px or more, does not overflow, keeps
//      a selected console and an enabled "Repair selected consoles" control at least 44 px tall, and
//      the phone view's visible link returns to the Icebreaker Engineer console.
//   2. Stale-repair recovery (Chromium and WebKit 2336): the holder selects a console while a second
//      request from the same member repairs another, so the browser's repair goes out against the
//      older repair revision and the server answers it as stale. The reply reaches the page while its
//      live listener still shows the older projection, as on a slow listener, so the page shows the
//      waiting notice. Once the listener catches up, "Retry repair with current revisions" appears as
//      the second button in the actions row, and the retry commits. Both states are checked at 320 px
//      with 200% root text and in short landscape at default and 200% text: overflow, the notice and
//      buttons inside the panel, each button's 44 px target, and text contrast through
//      scripts/render-contrast.mjs. Each of these views has its own session, stale repair and hold,
//      since a held read must end under the app's 15 s read timeout and one view's reading takes about
//      4 s (0.6.3 run 18: three views and the transmission's wait in one hold took 16.5 s), and a ship
//      takes at most two Blacksmith repairs a cycle.
//
// Evidence class: the real app shell against a real local emulator session. One member per engine
// joins through the ordinary UI as the Icebreaker Engineer, who holds the Blacksmith; the rest of the
// table are authenticated HTTP actors on the production callables (scripts/pc07-authenticated-session.mjs).
// Disclosed shortcuts:
//   1. after the holder runs the Icebreaker's ordinary cycle 1 maintenance, the Team Phase clock is
//      ended with one Admin SDK write so Coordination opens through the ordinary
//      `beginOpenAirspacePhase` (scripts/dev-clock-fixture.mjs);
//   2. the Icebreaker's damaged consoles and its materials are written with the Admin SDK, in the
//      shapes the server stores, instead of drawing damage cards (a draw is random);
//   3. from just before the second request until the waiting state is measured, the page's
//      current-member-read replies (through which a member's app receives its session projection) are
//      held and then delivered unchanged, for well under the app's 15 s read timeout, and its
//      Firestore listener's bytes are held, with the connection open, by a local proxy
//      (startPausableProxy in scripts/native-runner-checks.mjs); nothing in the page or its store is
//      written by the check;
//   4. the second request is an HTTP call with the browser member's own ID token;
//   5. viewport, text size and motion change on a live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-620-render-blacksmith.mjs`. Evidence: PROMPT_620_BLACKSMITH_EVIDENCE_DIR.
// WebKit uses PROMPT_620_WEBKIT_EXECUTABLE, else Playwright's WebKit 2336 if it is installed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { settleRenderCleanup } from './proof-teardown.mjs';
import { CONTRAST_SAMPLER_SOURCE, measureContrast, paintedAbove } from './render-contrast.mjs';
import { memberReadHold, startPausableProxy } from './native-runner-checks.mjs';
import { emulatorEnvironment, enterReconnectRow, openReconnectMember, repository, startEmulatorApp }
  from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-620-render-blacksmith.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-620-render-blacksmith' })) {
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { endedTeamPhaseClock } = await import('./dev-clock-fixture.mjs');
  const { CALLABLE_RATE_LIMIT_POLICIES } = createRequire(import.meta.url)('../functions/lib/callableRateLimit.js');
  const maintenanceIntervalMs = Math.ceil(CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.windowMs /
    CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.maxRequests) + 50;
  const directory = process.env.PROMPT_620_BLACKSMITH_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-620-blacksmith-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-620-render-blacksmith', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    layout: [], recovery: [], problems: [] };
  const LAYOUT_VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 844 },
    { name: 'phone', width: 390, height: 844 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const RECOVERY_VIEWS = [
    { name: 'narrow-phone-200pct', width: 320, height: 844, root: '32px' },
    { name: 'short-landscape', width: 844, height: 390, root: '' },
    { name: 'short-landscape-200pct', width: 844, height: 390, root: '32px' },
  ];
  const PANEL = 'section[aria-label="Blacksmith console repair"]';
  const REPAIR = 'Repair selected consoles';
  const RETRY = 'Retry repair with current revisions';
  const WAITING = 'Blacksmith repair state changed. Waiting for the current live projection before retrying.';
  const DAMAGED = ['reactor', 'storage', 'jump-drive'];
  const webkitExecutable = process.env.PROMPT_620_WEBKIT_EXECUTABLE ??
    [join(homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh')].find((path) => existsSync(path));
  let app, proxy;
  const browsers = {}, sessions = [];
  const problem = (where, text) => { evidence.problems.push({ ...where, problem: text }); };

  const SAMPLED = 'h2, h3, h4, p, li, span, strong, label, legend, button, dt, dd';
  /**
   * The panel's text, layout, buttons and contrast samples, as the engine reports them. Each sampled
   * element's coverage comes from the same evaluate as its sample (530-flake N5): whether it is on
   * screen, and what lies over it, by the shared module's own hit test, which counts pass-through
   * overlays such as the cycle transmission (0.6.2 release F1).
   */
  const inspect = (page) => page.evaluate(({ selector, sampled, repair, retry }) => {
    const panel = document.querySelector(selector);
    if (!panel) return { missing: true };
    // Each text element is sampled by the shared page sampler that measureContrast installs;
    // scripts/render-contrast.mjs reads the painted pixels behind it and measures them in Node.
    const box = panel.getBoundingClientRect();
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`panel spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    const contrastSamples = [];
    const covers = [];
    // A disabled control is faded with opacity, which the shared module refuses to measure (it changes
    // the text as well as its ground). Its text is an inactive control's label, which WCAG 1.4.3 exempts
    // from the contrast minimum, so it is listed, not sampled; its overflow and its target are checked.
    const disabledText = [];
    // Font sizes are recorded, with the element that has the smallest, not asserted here: the
    // typography gate owns them (#530 item 10, 530-flake N4).
    let minFontPx = Infinity;
    let minFontText = null;
    for (const element of panel.querySelectorAll(sampled)) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      const text = `${element.tagName.toLowerCase()}.${element.className} "${element.textContent.trim().slice(0, 40)}"`;
      if (rect.left < box.left - 1 || rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      if (element.closest('button:disabled')) disabledText.push(element.textContent.trim().slice(0, 60));
      else {
        contrastSamples.push(globalThis.renderContrastSample(element));
        covers.push({ text, ...globalThis.renderContrastAbove(element) });
      }
      if (parseFloat(style.fontSize) < minFontPx) {
        minFontPx = parseFloat(style.fontSize);
        minFontText = text;
      }
    }
    const button = (name) => {
      const element = [...panel.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === name);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height, left: rect.left, right: rect.right, top: rect.top,
        disabled: element.disabled, row: element.parentElement?.className ?? null,
        rowIndex: [...(element.parentElement?.children ?? [])].indexOf(element) };
    };
    const notice = [...panel.querySelectorAll('p[role="status"]')].map((element) => element.textContent.trim());
    return { problems, contrastSamples, covers, disabledText, minFontPx, minFontText, repair: button(repair),
      retry: button(retry), notice, viewport: { width: innerWidth, height: innerHeight } };
  }, { selector: PANEL, sampled: SAMPLED, repair: REPAIR, retry: RETRY });

  // #530 (M1-b): the shared module reads each sample's ground from the painted pixels, so a text element
  // must be on screen and uncovered when it is sampled. In 0.6.2 the full-screen cycle transmission
  // (`.intrusion`, pointer-events: none, so a plain hit test saw through it) covered the panel, and amber
  // text that reads 7.74:1 when visible was read at 4.15:1 through it. The view first waits, up to the
  // bound, until some of its on-screen text is clear, as it is once an interstitial over the panel has
  // gone (a pinned bar over a line or two leaves the rest clear, 0.6.3 run 14); text still off screen or
  // covered where it rests is scrolled to the centre and sampled on its own; one still covered after the
  // bound is a named problem with what covers it.
  const COVER_BOUND_MS = 10_000;
  // The panel re-renders, so every call tags the sampled elements afresh, in the order inspect walks them.
  const TAG_SAMPLED = `(() => {
    const elements = [];
    for (const element of document.querySelector(${JSON.stringify(PANEL)})?.querySelectorAll(${JSON.stringify(SAMPLED)}) ?? []) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim() || element.closest('button:disabled')) continue;
      elements.push(element);
    }
    return elements;
  })()`;
  const coverEntry = ({ index, text, onScreen, above }) => {
    const covers = paintedAbove({ above });
    return { index, text, onScreen, clear: onScreen && covers.length === 0, coveredBy: covers.join(', ') || null };
  };
  /** Where each listed sampled element is: on screen, and whether anything painted lies over it. */
  const coverage = async (page, indices) => {
    await page.evaluate(CONTRAST_SAMPLER_SOURCE);
    const found = await page.evaluate(({ tag, indices }) => {
      const elements = (0, eval)(tag);
      return elements.map((element, index) => ({ index, element })).filter(({ index }) => !indices || indices.includes(index))
        .map(({ index, element }) => ({ index, text: `${element.tagName.toLowerCase()}.${element.className} ` +
          `"${element.textContent.trim().slice(0, 40)}"`, ...globalThis.renderContrastAbove(element) }));
    }, { tag: TAG_SAMPLED, indices });
    return found.map(coverEntry);
  };
  /**
   * Wait, up to the bound, until the listed elements are clear (`anyClear`: until some text on screen
   * is clear, as it is once an interstitial over the whole panel has gone; text a pinned bar covers
   * for good is then scrolled to and read alone, instead of holding every view for the bound);
   * returns the last coverage.
   */
  const awaitClear = async (page, indices, { anyClear = false } = {}) => {
    const deadline = Date.now() + COVER_BOUND_MS;
    for (;;) {
      const state = await coverage(page, indices);
      const done = anyClear ? state.some((entry) => entry.clear) || state.every((entry) => !entry.onScreen)
        : state.every((entry) => entry.clear);
      if (done || Date.now() >= deadline) return state;
      await delay(250);
    }
  };
  /** The contrast of every sampled element, each read where it is on screen and uncovered. */
  const uncoveredContrast = async (page, where) => {
    // A transient interstitial over the panel (the cycle transmission) is waited out first, with the bound.
    const waitStarted = Date.now();
    await awaitClear(page, null, { anyClear: true });
    const clearWaitMs = Date.now() - waitStarted;
    let alone = [];
    const result = await measureContrast(page, async () => {
      const found = await inspect(page);
      if (found.missing) return found;
      const { covers, contrastSamples, ...rest } = found;
      const clear = covers.map((cover, index) => coverEntry({ index, ...cover }).clear);
      alone = clear.flatMap((isClear, index) => (isClear ? [] : [index]));
      const atRest = contrastSamples.filter((_, index) => clear[index]);
      // Nothing clear where it rests (530-flake N7): every element is read alone below instead.
      return atRest.length ? { ...rest, contrastSamples: atRest } : rest;
    });
    if (result.missing) return result;
    result.minContrast ??= Infinity;
    const moved = [];
    const covered = [];
    let read = result.minContrast !== Infinity;
    let remaining = [...alone];
    while (remaining.length) {
      const [first] = remaining;
      await page.evaluate(({ tag, i }) => (0, eval)(tag)[i]?.scrollIntoView({ block: 'center' }), { tag: TAG_SAMPLED, i: first });
      const [entry] = await awaitClear(page, [first]);
      if (!entry) {
        // The panel re-rendered with fewer elements: this one has left it and cannot be read.
        problem(where, `sampled element ${first} left the panel when it re-rendered, before its contrast was read`);
        remaining = remaining.slice(1);
        continue;
      }
      if (!entry.clear) {
        const text = entry?.text ?? `sampled element ${first}`;
        moved.push(text);
        covered.push(text);
        problem(where, `${text} is still ${entry?.onScreen === false ? 'off screen' : `covered by ${entry?.coveredBy ?? 'the panel'}`} ` +
          `after ${COVER_BOUND_MS} ms, so its contrast was not read`);
        remaining = remaining.slice(1);
        continue;
      }
      // Every element this scroll also brought clear is sampled with it.
      const batch = (await coverage(page, remaining)).filter((candidate) => candidate.clear);
      moved.push(...batch.map((candidate) => candidate.text));
      const indices = batch.map((candidate) => candidate.index);
      const reading = await measureContrast(page, () => page.evaluate(({ tag, indices }) => {
        const elements = (0, eval)(tag);
        // The panel re-renders, and the module samples it afresh when it does: an element that has left it
        // by then is not sampled but counted, and named as a problem below.
        const left = indices.filter((i) => elements[i]);
        const gone = indices.length - left.length;
        return left.length ? { contrastSamples: left.map((i) => globalThis.renderContrastSample(elements[i])), gone }
          : { contrastSamples: [], gone, textless: true, textlessReason: 'every element to read alone left the panel when it re-rendered' };
      }, { tag: TAG_SAMPLED, indices }));
      if (reading.gone) problem(where, `${reading.gone} sampled element(s) left the panel when it re-rendered, before their contrast was read`);
      if (reading.minContrast !== Infinity) read = true;
      if (reading.minContrast < result.minContrast) {
        Object.assign(result, { minContrast: reading.minContrast, minContrastSample: reading.minContrastSample });
      }
      (result.aloneMethods ??= []).push(reading.contrastMethods);
      remaining = remaining.filter((index) => !indices.includes(index));
    }
    if (!read) problem(where, 'no text in the panel could be read: every element stayed covered or off screen');
    if (alone.length) {
      await page.locator(PANEL).scrollIntoViewIfNeeded();
      await delay(200);
    }
    // How long the view waited for the panel to clear and then measured it, so a timed leg can see where its time went.
    return { ...result, contrastMoved: moved.length, contrastMovedText: moved, contrastCovered: covered, clearWaitMs,
      measureMs: Date.now() - waitStarted - clearWaitMs };
  };

  const liveHolder = (member, f, holder) => member.until('live Blacksmith holder', (s) => s.connection === 'live' &&
    s.freshness === 'server' && s.sessionId === f.sessionId && s.uid === holder.localId &&
    s.shuttleControl?.blacksmith?.holderUid === holder.localId);

  /** A fresh session whose Icebreaker Engineer, holding the Blacksmith, is a browser member in `engine`. */
  const openHolder = async (engine) => {
    let member;
    const join = async (code) => {
      member = await openReconnectMember(browsers[engine], { uiUrl: app.url, label: `icebreaker-engineer-${engine}` });
      return member.join(code);
    };
    // Nine is the smallest printed roster with its own Icebreaker Engineer.
    const f = await createPc07AuthenticatedSession(`#620 Blacksmith render ${engine}`, 9, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { 'icebreaker-engineer': join } });
    sessions.push(f);
    const holder = f.byRole('icebreaker-engineer');
    // The holder runs the Icebreaker's ordinary cycle 1 maintenance in the Team Phase, as at the table.
    // Every maintenance step stores the fleet's shuttle fuel record, which a Blacksmith repair reads;
    // a session that has run no maintenance has none, and the repair answers that its state is
    // unavailable (the first 0.6.2 run of this render).
    let maintenanceRevision = (await f.session.get()).get('maintenanceCycles')?.icebreaker?.revision ?? 0;
    for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'end']) {
      const started = Date.now();
      const step = f.ok(await f.call(holder, 'runMaintenance', { sessionId: f.sessionId, shipId: 'icebreaker', action,
        expectedRevision: maintenanceRevision, requestId: randomUUID(),
        ...(action === 'rations' ? { foodLevel: 1, waterLevel: 1 } : {}),
        ...(action === 'reactor' ? { consoles: [] } : {}), ...(action === 'bays' ? { refuels: {} } : {}) }),
      `Icebreaker maintenance ${action}`);
      maintenanceRevision = step.cycle.revision;
      await delay(Math.max(0, maintenanceIntervalMs - (Date.now() - started)));
    }
    await f.session.update(endedTeamPhaseClock((await f.session.get()).data(), { openAirspaceMs: 1_800_000 }));
    f.ok(await f.call(f.byRole('icebreaker-miner'), 'beginOpenAirspacePhase', { sessionId: f.sessionId, expectedTurn: 1 }),
      'open Coordination');
    const stored = (await f.session.get()).data();
    await f.session.update({ 'shipDamage.icebreaker': { damagedSystemIds: DAMAGED, destroyed: false },
      ...((stored.shipResources?.icebreaker?.materials ?? 0) < 12 ? { 'shipResources.icebreaker.materials': 12 } : {}) });
    const ready = (await f.session.get()).data();
    assert.equal(ready.turnPhase?.airspace?.state, 'lifted', 'Coordination is open.');
    assert.equal(ready.shuttleControl?.blacksmith?.holderUid, holder.localId, 'The browser member holds the Blacksmith.');
    assert.equal((ready.shuttleDockings ?? []).find((entry) => entry.shuttleId === 'blacksmith')?.shipId, 'icebreaker',
      'The Blacksmith is docked at the Icebreaker.');
    await member.page.goto(`${app.url}/#/shuttles/blacksmith`);
    await liveHolder(member, f, holder);
    return { f, member, holder };
  };

  const selectConsole = async (page, name) => {
    const panel = page.locator(PANEL);
    await panel.waitFor({ state: 'visible', timeout: 30_000 });
    const box = panel.getByRole('checkbox', { name, exact: true });
    if (!await box.isChecked()) await box.check();
    await panel.getByRole('button', { name: REPAIR, exact: true }).and(page.locator(':enabled'))
      .waitFor({ timeout: 15_000 });
  };

  /** 1. The panel's layout at every viewport and motion profile (the checks this render always made). */
  const layoutLegs = async ({ member, f, holder }) => {
    const { page } = member;
    for (const viewport of LAYOUT_VIEWPORTS) {
      for (const motion of ['full', 'reduce']) {
        const where = { leg: 'layout', engine: 'chromium', viewport: viewport.name, motion };
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.emulateMedia({ reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference' });
        await page.evaluate((choice) => {
          localStorage.setItem('new-eden-motion-override', choice === 'reduce' ? 'reduce' : 'full');
        }, motion);
        await page.goto(`${app.url}/#/shuttles/blacksmith`);
        await page.reload();
        await liveHolder(member, f, holder);
        await selectConsole(page, 'Reactor');
        await page.evaluate(() => document.fonts.ready);
        await page.locator(PANEL).scrollIntoViewIfNeeded();
        if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches) !== (motion === 'reduce')) {
          problem(where, 'the reduced-motion profile did not match its emulated mode');
        }
        const measurement = await page.locator(PANEL).evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const button = [...element.querySelectorAll('button')]
            .find((candidate) => candidate.textContent.trim() === 'Repair selected consoles');
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          if (context) context.font = getComputedStyle(element).font;
          return {
            fontFamily: getComputedStyle(element).fontFamily,
            expectedFontFamily: getComputedStyle(document.documentElement).getPropertyValue('--cic-mono').trim(),
            fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
            monospaceGlyphDelta: Math.abs((context?.measureText('iiiiiiii').width ?? 0) -
              (context?.measureText('WWWWWWWW').width ?? 0)),
            scrollWidth: document.documentElement.scrollWidth,
            panel: { left: rect.left, right: rect.right },
            repairHeight: button?.getBoundingClientRect().height ?? 0,
            repairDisabled: button?.disabled ?? true,
            checkedCount: element.querySelectorAll('input[type="checkbox"]:checked').length,
          };
        });
        evidence.layout.push({ ...where, ...measurement });
        const font = (value) => value.replace(/["']/g, '').replace(/\s+/g, ' ').trim();
        if (font(measurement.fontFamily) !== font(measurement.expectedFontFamily) || !/monospace/i.test(measurement.fontFamily) ||
            measurement.monospaceGlyphDelta > 0.5 || measurement.fontSize < 14) {
          problem(where, `font check failed: ${JSON.stringify(measurement)}`);
        }
        if (measurement.scrollWidth > viewport.width + 1 || measurement.panel.left < -1 ||
            measurement.panel.right > viewport.width + 1) problem(where, `panel overflowed: ${JSON.stringify(measurement)}`);
        if (measurement.repairHeight < 44 || measurement.checkedCount < 1 || measurement.repairDisabled) {
          problem(where, `repair controls are not usable: ${JSON.stringify(measurement)}`);
        }
        await page.screenshot({ path: join(directory, `layout-${viewport.name}-${motion}.png`) });
        if (viewport.name === 'phone' && motion === 'full') {
          const back = page.getByRole('link', { name: 'Back to Icebreaker Engineer console' });
          await back.waitFor({ state: 'visible', timeout: 5_000 });
          await back.click();
          await page.waitForURL(/\/ships\/icebreaker\/roles\/icebreaker-engineer$/);
          evidence.returnRoute = 'Back to Icebreaker Engineer console reached the Icebreaker Engineer role workspace.';
        }
      }
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${app.url}/#/shuttles/blacksmith`);
    await liveHolder(member, f, holder);
  };

  /** Measure one recovery state at each of `views`. */
  const measureRecovery = async (page, engine, state, expect, views) => {
    for (const view of views) {
      const where = { leg: 'recovery', engine, state, view: view.name };
      await page.setViewportSize({ width: view.width, height: view.height });
      await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, view.root);
      await page.locator(PANEL).scrollIntoViewIfNeeded();
      await delay(200);
      const result = await uncoveredContrast(page, where);
      evidence.recovery.push({ ...where, ...result });
      if (result.missing) { problem(where, 'the Blacksmith panel is missing'); continue; }
      for (const text of result.problems) problem(where, text);
      if (!(result.minContrast >= 4.5)) problem(where, `text contrast ${result.minContrast}:1 is not at least 4.5:1`);
      expect(result, where);
      await page.locator(PANEL).screenshot({ path: join(directory, `recovery-${state}-${engine}-${view.name}.png`) });
      await page.screenshot({ path: join(directory, `recovery-${state}-${engine}-${view.name}-context.png`) });
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  };

  const target = (button) => Boolean(button && button.height >= 44 && button.width >= 44);

  /** The browser records each reply after reading its body; wait, with a bound, until `count` are in. */
  const repliesIn = async (replies, count, what) => {
    const deadline = Date.now() + 15_000;
    while (replies.length < count) {
      assert.ok(Date.now() < deadline, `The browser recorded ${replies.length} of ${count} repair replies (${what}).`);
      await delay(100);
    }
  };

  /** 2. A real stale repair, the waiting notice, the retry in the actions row, and its commit, at `view`. */
  const recoveryLeg = async ({ f, member, holder }, engine, view) => {
    const views = [view];
    const leg = `${engine}-${view.name}`;
    const { page } = member;
    const replies = [];
    page.on('response', async (response) => {
      if (!response.url().endsWith('/repairConsolesFromBlacksmith') || response.request().method() !== 'POST') return;
      replies.push(await response.json().then((body) => body.result ?? body.error ?? null).catch(() => null));
    });
    // A member's session projection reaches the page through the current member read, which the app
    // polls about every 5 s (src/lib/firestore.ts), not through the Firestore listener. While the
    // waiting state is measured, each read's reply is delivered unchanged: one carrying the older repair
    // revision (answered before the second request committed) as soon as the commit is known, since it
    // cannot move the page forward, and one carrying the newer revision on release. The hold stays well
    // under the app's 15 s read timeout, so a held read never counts as failed.
    let hold = null;
    let heldReads = 0;
    await page.route((url) => url.pathname.endsWith('/getCurrentMemberSession'), async (route) => {
      const gate = hold;
      if (!gate) return route.continue();
      heldReads += 1;
      const response = await route.fetch();
      const revision = await response.json()
        .then((body) => body?.result?.session?.blacksmithRepairs?.revision ?? 0).catch(() => null);
      gate.seen(revision);
      await gate.committed;
      if (typeof revision === 'number' && revision >= gate.serverRevision) {
        gate.newer.push(revision);
        await gate.released;
      }
      await route.fulfill({ response });
    });
    await selectConsole(page, 'Reactor');
    // The view is set, and an interstitial over the panel (the cycle transmission) waited out, before the
    // hold starts, so the hold covers the stale repair and this view's reading only.
    await page.setViewportSize({ width: view.width, height: view.height });
    await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, view.root);
    await page.locator(PANEL).scrollIntoViewIfNeeded();
    const clearBeforeHold = await awaitClear(page, null, { anyClear: true });
    evidence[`clearBeforeHold-${leg}`] = clearBeforeHold.filter((entry) => !entry.clear)
      .map(({ text, onScreen, coveredBy }) => ({ text, onScreen, coveredBy }));
    const before = (await f.session.get()).data();
    // Never past 12 s: a later view would then honestly show the caught-up page, not a timed-out read.
    hold = memberReadHold({ capMs: 12_000 });
    const holdStartedAt = Date.now();
    proxy.pause();
    try {
      // The same member's second request repairs another console first.
      const second = f.ok(await f.call(holder, 'repairConsolesFromBlacksmith', { sessionId: f.sessionId,
        requestId: randomUUID(), systemIds: ['jump-drive'], expectedHostShipId: 'icebreaker',
        expectedControlRevision: before.shuttleControl.blacksmith.revision,
        expectedRepairRevision: before.blacksmithRepairs?.revision ?? 0, expectedCycle: before.currentTurn }),
      'second request repair');
      assert.equal(second.status, 'committed', 'The second request commits its repair.');
      hold.serverRevision = (await f.session.get()).data().blacksmithRepairs?.revision;
      assert.ok(hold.serverRevision > (before.blacksmithRepairs?.revision ?? 0), 'The second request raised the repair revision.');
      hold.commit();
      await page.locator(PANEL).getByRole('button', { name: REPAIR, exact: true }).click();
      await page.locator(PANEL).getByText(WAITING, { exact: true }).waitFor({ timeout: 15_000 });
      await repliesIn(replies, 1, 'the stale reply');
      assert.equal(replies[0]?.status, 'stale', 'The browser repair was answered as stale by the server.');
      await measureRecovery(page, engine, 'waiting', (result, where) => {
        if (!result.notice.includes(WAITING)) problem(where, 'the waiting notice is not shown');
        if (result.retry) problem(where, 'the retry button is offered before the live projection caught up');
        if (!target(result.repair)) problem(where, `the repair button is under 44 px: ${JSON.stringify(result.repair)}`);
      }, views);
      // The page was held, not merely slow (review N-3): a current-member read carrying the newer repair
      // revision is held within the hold, and the page still waits. A member's Firestore listeners watch
      // its player document, seats and away hands, not the session, so the proxy's held bytes are
      // recorded but prove nothing about the projection: 119901 bytes over run 2's long window, none
      // over run 3's two seconds (0.6.2).
      const heldDeadline = holdStartedAt + 11_000;
      while (hold.newer.length === 0) {
        assert.ok(Date.now() < heldDeadline, hold.waitMessage(11_000));
        await delay(100);
      }
      await delay(300);
      assert.ok(await page.locator(PANEL).getByText(WAITING, { exact: true }).isVisible(),
        'The page still shows the waiting notice while the newer projection is held.');
      assert.equal(await page.locator(PANEL).getByRole('button', { name: RETRY, exact: true }).count(), 0,
        'The retry is not offered while the newer projection is held.');
      // Review R2-1: had the cap released the held reads before here, "while held" would be unproven.
      assert.equal(hold.capProblem(), null, hold.capProblem() ?? '');
      evidence[`heldBytes-${leg}`] = proxy.heldBytes();
    } finally {
      proxy.resume();
      const gate = hold;
      hold = null;
      gate.commit();
      gate.release();
      evidence[`memberReadHold-${leg}`] = { heldReads, heldRevisions: gate.revisions, heldNewer: gate.newer,
        serverRevision: gate.serverRevision, capReleased: gate.capProblem() !== null, heldMs: Date.now() - holdStartedAt };
    }
    const retry = page.locator(PANEL).getByRole('button', { name: RETRY, exact: true });
    await retry.waitFor({ state: 'visible', timeout: 30_000 });
    await measureRecovery(page, engine, 'retry-ready', (result, where) => {
      if (result.notice.includes(WAITING)) problem(where, 'the waiting notice stays after the projection caught up');
      if (!result.retry || result.retry.disabled) problem(where, 'the retry button is not offered');
      if (!target(result.retry)) problem(where, `the retry button is under 44 px: ${JSON.stringify(result.retry)}`);
      if (!target(result.repair)) problem(where, `the repair button is under 44 px: ${JSON.stringify(result.repair)}`);
      if (result.retry?.row !== 'console-workspace__actions' || result.repair?.row !== 'console-workspace__actions' ||
          result.retry?.rowIndex !== 1 || result.repair?.rowIndex !== 0) {
        problem(where, `the retry is not the second button in the actions row: ${JSON.stringify({ repair: result.repair, retry: result.retry })}`);
      }
    }, views);
    await retry.click();
    // The console's status line sits outside the repair panel.
    await page.getByText(/^Repaired 1 console \/\/ \d+ materials remain\.$/).waitFor({ timeout: 30_000 });
    await repliesIn(replies, 2, 'the retry reply');
    const after = (await f.session.get()).data();
    const repaired = (after.blacksmithRepairs?.hosts ?? []).find((host) => host.shipId === 'icebreaker')?.systemIds ?? [];
    assert.deepEqual([...repaired].sort(), ['jump-drive', 'reactor'], 'Both repairs are on the server ledger.');
    assert.equal(replies.length, 2, 'The browser sent the stale repair and one retry.');
    assert.equal(replies[1]?.status, 'committed', 'The retry committed.');
    // The holder is still the live, server-fresh Blacksmith holder after the commit (review N-3).
    await liveHolder(member, f, holder);
    await page.locator(PANEL).screenshot({ path: join(directory, `recovery-committed-${leg}.png`) });
    evidence[`committed-${leg}`] = { replies, repaired, materials: after.shipResources.icebreaker.materials };
  };

  try {
    const env = await emulatorEnvironment();
    proxy = await startPausableProxy({ upstreamPort: Number(env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT) });
    // The app's own Firestore client reaches the emulator through the proxy; Vite prefers this variable
    // over the row's .env file. Every Admin SDK and HTTP call still goes straight to the emulators.
    process.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT = String(proxy.port);
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ channel: 'chrome', headless: true });
    assert.ok(webkitExecutable, 'WebKit 2336 is required: set PROMPT_620_WEBKIT_EXECUTABLE.');
    browsers.webkit = await webkit.launch({ headless: true, executablePath: webkitExecutable });
    evidence.webkitExecutable = webkitExecutable;

    // Each leg has its own session. The layout leg reloads the page sixteen times, and each reload
    // resumes the session, which the server limits to ten a minute for one member; a recovery leg
    // after it on the same session met a refused resume and lost its live authority (0.6.2 run 2).
    // Each recovery view has its own session too: the stale repair and the retry take the Icebreaker's
    // two Blacksmith repairs for the cycle, and one hold covers one view's reading.
    evidence.browserErrors = {};
    for (const engine of ['chromium', 'webkit']) {
      for (const view of RECOVERY_VIEWS) {
        const recoveryHolder = await openHolder(engine);
        evidence.browserErrors[`${engine}-${view.name}`] = recoveryHolder.member.errors;
        await recoveryLeg(recoveryHolder, engine, view);
        // A finished leg's page would go on polling its session beside the next leg's.
        await recoveryHolder.member.page.context().close();
      }
    }
    const layoutHolder = await openHolder('chromium');
    evidence.browserErrors['chromium-layout'] = layoutHolder.member.errors;
    await layoutLegs(layoutHolder);
    for (const [engine, errors] of Object.entries(evidence.browserErrors)) {
      if (errors.length) problem({ engine }, `browser errors: ${errors.join(' | ')}`);
    }
    evidence.result = evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
    proxy?.resume();
    evidence.completedAt = new Date().toISOString();
    // A failed write here must not skip the teardown; the write after it is the one that must succeed.
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`).catch(error => console.error(error));
    // 0.6.4 (#530, NAW N7): a lost teardown step turns a pass into CLEANUP_INCOMPLETE, and the evidence is
    // written again after the teardown so it records it.
    await settleRenderCleanup(evidence, [
      { name: 'chromium.close', timeoutMs: 30_000, run: () => browsers.chromium?.close() },
      { name: 'webkit.close', timeoutMs: 30_000, run: () => browsers.webkit?.close() },
      ...sessions.map((s, i) => ({ name: `session ${i} cleanup`, timeoutMs: 60_000, run: () => s.cleanup() })),
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
      { name: 'close Firestore proxy', timeoutMs: 15_000, run: () => proxy?.close() },
    ], { log: console.log });
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
