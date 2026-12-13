#!/usr/bin/env node
// 0.6.3 (#691, #681) rendered check of the lane's refusal lines and the demo's Blacksmith, in the real app
// shell, in headless Chromium and WebKit 2336, on this worktree's emulator row.
//
//   1. The demo's Shuttle console offers the Blacksmith: a lone Icebreaker Engineer starts the single-player
//      demo, and the server stores the fuel record (every docked shuttle unfuelled) and the shuttle control.
//   2. The riot refusal's escape-record line: a crew member aboard the Icebreaker has an unreadable escape
//      record, so "Run riot check" is refused with escape-record-blocks-loss.
//   3. A fuel refusal line: the Blacksmith already repaired the AEGIS this cycle, so a repair on a second
//      ship needs fuel. The console offers it while the Blacksmith reads fuelled; the fuel record is cleared
//      while the request is in flight (a stale console), and the server refuses with shuttle-not-fuelled.
//   4. The facilitator's replacement panel names an unreadable escape record (escape-record-unreadable).
//   5. The Macaw dismantling panel closes a request its allowance would refuse: Macaw already worked on
//      another ship this cycle and is unfuelled, so the request names the missing fuel beside the control.
// The game start's fuel seed is checked in the stored session as each game starts.
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and short landscape (844x390), each
// at default and 200% root text, for words split across lines, overflow, the smallest font and text
// contrast (scripts/render-contrast.mjs), and screenshotted with its context.
//
// Evidence class: the real app shell against a real local emulator session. Each browser member joins through
// the ordinary UI; the rest of the table are authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs). Disclosed shortcuts:
//   1. the demo's casting, seat claim and GM disconnect are HTTP calls (as scripts/test-pc06-demo.emulator.mjs
//      makes them), and the browser member starts the demo through its own page's Functions SDK;
//   2. the Icebreaker's damaged consoles, its materials, the Blacksmith's earlier AEGIS repair, its fuel flag,
//      each unreadable escape record and the Macaw's earlier repair on another ship are written with the Admin
//      SDK, in the shapes the server stores; the fuel flag is cleared from a Playwright route that holds the
//      page's repair request until it commits;
//   3. the Team Phase clock is ended with one Admin SDK write so Coordination opens through the ordinary
//      `beginOpenAirspacePhase` (scripts/dev-clock-fixture.mjs);
//   4. the local GM access grant (dev-only), through the app's own control;
//   5. viewport and text size change on a live page, and the view and its lines are tagged with data
//      attributes so they can be measured; nothing the app reads is written in the page;
//   6. a line taller than the uncovered screen (at 320 px or short landscape with 200% text) is read in part,
//      with the page's fixed header and ticker hidden while it is read; every other line is read whole and
//      uncovered. Each such line is listed in the evidence's notices.
// Every refusal is the production callable's, sent by the page's own control.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-691-render-refusals.mjs`. Evidence: PROMPT_691_EVIDENCE_DIR. WebKit uses
// PROMPT_691_WEBKIT_EXECUTABLE, else Playwright's WebKit 2336 if it is installed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { viewReturnAllowanceMs, viewReturned } from './prompt-691-view-return.mjs';
import { settleRenderCleanup } from './proof-teardown.mjs';
import { measureContrast } from './render-contrast.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-691-render-refusals.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-691-render-refusals' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { endedTeamPhaseClock } = await import('./dev-clock-fixture.mjs');
  const require = createRequire(import.meta.url);
  const { CALLABLE_RATE_LIMIT_POLICIES } = require('../functions/lib/callableRateLimit.js');
  const { recommendedRoleIds } = require('../functions/lib/roleConfiguration.js');
  const maintenanceIntervalMs = Math.ceil(CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.windowMs /
    CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.maxRequests) + 50;
  const directory = process.env.PROMPT_691_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-691-render-refusals');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-691-render-refusals', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const TARGET = '[data-render-691-target]';
  const LINES = {
    fuel: 'This shuttle isn’t fuelled this cycle. This action needs the fuel it gets in Team Phase maintenance.',
    riot: 'A crew member’s escape record can’t be read, so this ship can’t be lost with them aboard. Nothing was ' +
      'rolled. The facilitator can fix it with Repair escape record in Facilitator replacement roles.',
  };
  const webkitExecutable = process.env.PROMPT_691_WEBKIT_EXECUTABLE ??
    [join(homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh')].find((path) => existsSync(path));
  let app;
  const browsers = {}, sessions = [], members = [];

  const check = (name, ok, detail) => {
    evidence.checks[name] = ok;
    if (!ok) evidence.missedChecks.push({ name, detail });
    return ok;
  };
  /** What a page shows when a check misses or a view goes: its route, its alerts and statuses, its headings. */
  const pageState = (page) => page.evaluate(() => {
    const texts = (selector) => [...document.querySelectorAll(selector)]
      .map((element) => element.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)).filter(Boolean).slice(0, 24);
    return { hash: window.location.hash, alerts: texts('[role="alert"]'), statuses: texts('[role="status"]'),
      headings: texts('h1, h2'), buttons: [...document.querySelectorAll('button')].filter((button) =>
        /riot|replacement|join/i.test(button.textContent)).map((button) =>
        `${button.textContent.trim().slice(0, 60)}${button.disabled ? ' (disabled)' : ''}`).slice(0, 8) };
  }).catch((error) => ({ unreadable: String(error?.message ?? error).slice(0, 200) }));
  /**
   * Round 3: a page just opened with `goto` can still be laying out while Playwright clicks, so a click lands
   * where the control was (seen in WebKit: the riot click reached the step's list item 120 px above the moved
   * button, and no request was sent). Wait until the control holds still, click, and confirm the control itself
   * received the click; a click that reached another element is recorded and made once more.
   */
  const clickSettled = async (page, control, { view, engine }) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await control.scrollIntoViewIfNeeded();
      let previous = null;
      for (let poll = 0; poll < 40; poll += 1) {
        const box = await control.boundingBox();
        if (box && previous && box.x === previous.x && box.y === previous.y) break;
        previous = box;
        await delay(250);
      }
      await control.evaluate((element) => {
        element.render691Clicked = false;
        element.addEventListener('click', () => { element.render691Clicked = true; }, { once: true });
      });
      await control.click();
      if (await control.evaluate((element) => element.render691Clicked).catch(() => true)) return;
      evidence.notices.push({ view, engine, clickMissedControl: attempt + 1,
        clicks: await page.evaluate(() => window.render691Clicks ?? null).catch(() => null) });
    }
  };
  const soonOnPage = async (ready, timeout = 60_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await ready().catch(() => false)) return true; await delay(500); }
    return false;
  };

  /** Tag the closest `ancestor` of the element whose text includes `text`, so it can be measured. */
  const tagTarget = (page, text, ancestor) => page.evaluate(({ text, ancestor }) => {
    for (const element of document.querySelectorAll('[data-render-691-target]')) element.removeAttribute('data-render-691-target');
    const match = [...document.querySelectorAll('p, li, span, strong')].find((element) => element.textContent.includes(text));
    const container = match?.closest(ancestor) ?? match;
    container?.setAttribute('data-render-691-target', '');
    return Boolean(container);
  }, { text, ancestor });

  /** Words split across lines, overflow, page horizontal scroll, the smallest font and text contrast. */
  const inspect = (page) => page.evaluate((selector) => {
    const target = document.querySelector(selector);
    if (!target) return { missing: true, problems: ['target missing'], splitWords: [], contrastSamples: [] };
    const contrastSamples = [];
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    const box = target.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`target spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    // A word is a run between spaces or hyphens: a line may break after a hyphen, as the typography rules allow.
    const splitWords = [];
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.data.matchAll(/[^\s\-\u2010\u2011]+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        if (tops.size > 1) splitWords.push(match[0]);
      }
    }
    if (splitWords.length) problems.push(`words split across lines: ${splitWords.join(' ')}`);
    let minFontPx = Infinity, minFontText = '';
    // Text elements only: a select paints its ground from its text colour, which the shared sampler cannot read.
    const elements = target.matches('p, li') ? [target] : [...target.querySelectorAll('p, li, h2, h3, h4, legend, button')];
    for (const element of elements) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim() || element.querySelector('select, input, textarea')) continue;
      if (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      // A disabled control is faded with opacity; its label is exempt from the contrast minimum (WCAG 1.4.3).
      // Each pass samples the text not yet sampled whose top is on screen, so its ground is read where it is
      // painted, and marks it with a data attribute (the sweep clears the marks first).
      // Only text the page shows whole and uncovered here is sampled (every line box on screen, the page's
      // top element at each box's centre being the text's own); the rest waits for a later pass.
      const glyphs = document.createRange();
      glyphs.selectNodeContents(element);
      const boxes = [...glyphs.getClientRects()].filter((part) => part.width >= 1 && part.height >= 1);
      const uncovered = (part) => {
        const hit = document.elementFromPoint((part.left + part.right) / 2, (part.top + part.bottom) / 2);
        return Boolean(hit && (element.contains(hit) || hit.contains(element)));
      };
      const whole = (part) => part.top >= 0 && part.bottom <= innerHeight && part.left >= 0 && part.right <= innerWidth;
      // A text read in part (see the sweep, which hides the fixed layers while it is read) has no line above
      // the screen and at least one whole line on it.
      const onScreen = boxes.length > 0 && (element.hasAttribute('data-render-691-partial')
        ? boxes.every((part) => part.top >= 0) && boxes.filter(whole).length > 0
        : boxes.every((part) => whole(part) && uncovered(part)));
      element.removeAttribute('data-render-691-partial');
      if (!element.closest('button:disabled') && !element.hasAttribute('data-render-691-sampled') && onScreen) {
        contrastSamples.push(globalThis.renderContrastSample(element));
        element.setAttribute('data-render-691-sampled', '');
      }
      const fontPx = parseFloat(getComputedStyle(element).fontSize);
      if (fontPx < minFontPx) { minFontPx = fontPx; minFontText = element.textContent.trim().slice(0, 40); }
    }
    return { problems, splitWords, contrastSamples, minFontPx, minFontText,
      fontFamily: getComputedStyle(target).fontFamily, text: target.innerText.replace(/\s+/g, ' ').trim() };
  }, TARGET);

  /** Every viewport and text size: screenshot the view and its context; check words, layout and contrast. */
  const sweep = async (page, { engine, view, text: lineText, ancestor }) => {
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, text.root);
        // The cycle-initialization transmission covers the page while it plays; read only once it has gone.
        await page.waitForFunction(() => !document.querySelector('.intrusion--fleet, .turn-start-announcement__console'),
          null, { timeout: 60_000 });
        await delay(300);
        const dismiss = page.getByRole('button', { name: 'Dismiss error' });
        if (await dismiss.count()) {
          evidence.notices.push({ view, engine, viewport: viewport.name, text: text.name,
            notice: (await page.getByRole('alert').first().innerText().catch(() => '')).replace(/\s+/g, ' ') });
          await dismiss.first().click().catch(() => {});
          await delay(300);
        }
        if (!await tagTarget(page, lineText, ancestor)) {
          evidence.problems.push({ view, engine, viewport: viewport.name, text: text.name, problems: ['view not found'] });
          continue;
        }
        const target = page.locator(TARGET).first();
        await target.scrollIntoViewIfNeeded();
        await delay(300);
        // A view taller than the screen is read in passes: each scrolls the first text not yet sampled near
        // the top of the screen and samples every unsampled text whose top is then on screen; the layout
        // checks come from the first pass. Each pass samples at least that first text, so the loop ends.
        await page.evaluate((selector) => {
          for (const element of document.querySelectorAll('[data-render-691-sampled], [data-render-691-next], [data-render-691-partial]')) {
            element.removeAttribute('data-render-691-sampled');
            element.removeAttribute('data-render-691-next');
            element.removeAttribute('data-render-691-partial');
          }
          void selector;
        }, TARGET);
        let result;
        for (let pass = 0; pass < 120; pass += 1) {
          // A live snapshot can remount the view, dropping its tag: tag it again (its lines are then read again).
          // Round 3 and 4: the GM console empties its facilitator feed while it re-verifies authority after the
          // page's live link drops (WebKit's Firestore emulator channel did, run27 and final), so the GM replacement
          // view alone may go for a moment: it has 30 s for its search phrase to return, and each gap is recorded.
          // A player view that leaves the page fails at once (scripts/prompt-691-view-return.mjs).
          if (!await page.locator(TARGET).count() && !await tagTarget(page, lineText, ancestor) &&
              viewReturnAllowanceMs(view) > 0) {
            const went = { view, engine, viewport: viewport.name, text: text.name, pass, viewWent: await pageState(page) };
            evidence.notices.push(went);
            went.returned = await viewReturned(view, async () => tagTarget(page, lineText, ancestor), soonOnPage);
          }
          if (!await page.locator(TARGET).count()) {
            const file = `left-${view}-${engine}-${viewport.name}-${text.name}.png`;
            await page.screenshot({ path: join(directory, file) }).catch(() => {});
            throw new Error(`${view}: the view left the page while it was read (${viewport.name}, ${text.name}, ` +
              `pass ${pass}; ${file}): ${JSON.stringify(await pageState(page))}`);
          }
          const next = await page.evaluate((selector) => {
            const target = document.querySelector(selector);
            const elements = target.matches('p, li') ? [target]
              : [...target.querySelectorAll('p, li, h2, h3, h4, legend, button')];
            const first = elements.find((element) => element.getBoundingClientRect().width >= 2 &&
              element.textContent.trim() && !element.querySelector('select, input, textarea') &&
              !element.closest('button:disabled') && !element.hasAttribute('data-render-691-sampled'));
            for (const element of document.querySelectorAll('[data-render-691-next]')) element.removeAttribute('data-render-691-next');
            if (!first) return null;
            first.setAttribute('data-render-691-next', '');
            return first.getBoundingClientRect().top + scrollY;
          }, TARGET);
          if (next === null) break;
          // scrollIntoView also scrolls a pane that scrolls inside the page, as the GM console's do.
          // A fixed header or ticker can cover the line where it lands: try the centre, the top and the bottom,
          // and keep the first place where the line's own first glyphs are what the page shows.
          const onScreen = await page.evaluate(() => {
            const element = document.querySelector('[data-render-691-next]');
            for (const block of ['center', 'start', 'end', 'nearest']) {
              element.scrollIntoView({ block });
              const range = document.createRange();
              range.selectNodeContents(element);
              const boxes = [...range.getClientRects()].filter((part) => part.width >= 1 && part.height >= 1);
              if (boxes.length && boxes.every((part) => {
                if (part.top < 0 || part.bottom > innerHeight || part.left < 0 || part.right > innerWidth) return false;
                const hit = document.elementFromPoint((part.left + part.right) / 2, (part.top + part.bottom) / 2);
                return Boolean(hit && (element.contains(hit) || hit.contains(element)));
              })) return true;
            }
            // Text taller than the uncovered screen (a long line at 320 px with 200% text) is read with its top
            // line just clear of any fixed header: the lines on screen are sampled, the rest run off the bottom.
            element.scrollIntoView({ block: 'start' });
            const range = document.createRange();
            range.selectNodeContents(element);
            for (let step = 0; step < 40; step += 1) {
              const first = [...range.getClientRects()].find((part) => part.width >= 1 && part.height >= 1);
              const hit = first && first.top >= 0 && first.bottom <= innerHeight
                ? document.elementFromPoint((first.left + first.right) / 2, (first.top + first.bottom) / 2) : null;
              if (hit && (element.contains(hit) || hit.contains(element))) {
                element.setAttribute('data-render-691-partial', '');
                return 'partial';
              }
              const before = element.getBoundingClientRect().top;
              window.scrollBy(0, -20);
              if (element.getBoundingClientRect().top === before) break;
            }
            element.setAttribute('data-render-691-sampled', '');
            return false;
          });
          if (onScreen === 'partial') {
            evidence.notices.push({ view, engine, viewport: viewport.name, text: text.name,
              partiallyOnScreen: await page.evaluate(() =>
                document.querySelector('[data-render-691-partial]')?.textContent.trim().slice(0, 60)) });
          }
          if (!onScreen) {
            evidence.problems.push({ view, engine, viewport: viewport.name, text: text.name,
              problems: ['a text line stays covered or off screen at every scroll position'] });
            continue;
          }
          await delay(150);
          // A line read in part runs under the fixed header or ticker at its ends: while it is read, the fixed
          // layers outside the view are hidden so the sampler reads the view's own ground (a disclosed shortcut).
          const hideFixed = (hide) => page.evaluate(({ selector, hide }) => {
            if (!hide) {
              for (const layer of document.querySelectorAll('[data-render-691-hidden]')) {
                layer.style.visibility = layer.getAttribute('data-render-691-hidden');
                layer.removeAttribute('data-render-691-hidden');
              }
              return;
            }
            const target = document.querySelector(selector);
            for (const layer of document.querySelectorAll('body *')) {
              const position = getComputedStyle(layer).position;
              if ((position !== 'fixed' && position !== 'sticky') || layer.contains(target) || target.contains(layer)) continue;
              layer.setAttribute('data-render-691-hidden', layer.style.visibility);
              layer.style.visibility = 'hidden';
            }
          }, { selector: TARGET, hide });
          if (onScreen === 'partial') await hideFixed(true);
          let reading;
          try {
            reading = await measureContrast(page, () => inspect(page));
          } catch (error) {
            if (onScreen === 'partial') await hideFixed(false);
            if (!String(error?.message).startsWith('No text measured')) throw error;
            await page.evaluate(() => document.querySelector('[data-render-691-next]')?.setAttribute('data-render-691-sampled', ''));
            evidence.problems.push({ view, engine, viewport: viewport.name, text: text.name,
              problems: [`a text line could not be sampled where it was brought on screen: ${await page.evaluate(() =>
                document.querySelector('[data-render-691-next]')?.textContent.trim().slice(0, 60) ?? '(remounted)')}`] });
            continue;
          }
          if (onScreen === 'partial') await hideFixed(false);
          if (!result) result = reading;
          else if (reading.minContrast < result.minContrast) {
            result = { ...result, minContrast: reading.minContrast, minContrastSample: reading.minContrastSample };
          }
        }
        if (!result) throw new Error(`${view}: no text in the view could be sampled on screen`);
        await target.scrollIntoViewIfNeeded();
        const file = `${view}-${engine}-${viewport.name}-${text.name}.png`;
        await target.screenshot({ path: join(directory, file) });
        await page.screenshot({ path: join(directory, file.replace('.png', '-context.png')) });
        evidence.views.push({ view, engine, viewport: viewport.name, text: text.name, file, ...result });
        if (result.problems.length) evidence.problems.push({ view, engine, viewport: viewport.name, text: text.name, problems: result.problems });
        if (result.minContrast < 4.5) evidence.problems.push({ view, engine, viewport: viewport.name, text: text.name,
          problems: [`text contrast ${result.minContrast}:1 below 4.5:1`] });
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  /** A browser facilitator: ordinary join, the app's own local GM control, then Join as GM. */
  const openFacilitator = async (engine, joinCode, label) => {
    const member = await openReconnectMember(browsers[engine], { uiUrl: app.url, label });
    members.push(member);
    await member.join(joinCode);
    await member.page.goto(`${app.url}/#/console`);
    await member.page.getByRole('button', { name: /settings/i }).first().click();
    await member.page.getByRole('button', { name: 'Authorize local emulator GM' }).click();
    await member.page.getByText('GM access remains authorized on this device', { exact: false }).waitFor();
    await member.page.keyboard.press('Escape');
    await member.page.getByRole('link', { name: 'GM join' }).click();
    await member.page.locator('#gm-instance-name').fill(`${engine} facilitator`);
    await member.page.getByRole('button', { name: 'Join as GM' }).click();
    await member.until('browser facilitator joined', (s) => s.role === 'gm' && s.connection === 'live');
    await member.page.getByRole('button', { name: 'GM joined' }).waitFor({ timeout: 30_000 });
    await member.page.evaluate(() => { window.location.hash = '#/gm'; });
    await member.page.waitForFunction(() => window.location.hash === '#/gm', null, { timeout: 15_000 });
    return member;
  };

  // ---- 1. The demo offers the Blacksmith. ----
  const demoLeg = async (engine) => {
    const env = Object.fromEntries((await readFile('.env.emulators.local', 'utf8')).trim().split('\n').map((line) => line.split('=')));
    const project = process.env.VITE_FIREBASE_PROJECT_ID;
    const authPort = env.VITE_FIREBASE_AUTH_EMULATOR_PORT, functionsPort = env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT;
    const functionsRequire = createRequire(new URL('../functions/package.json', import.meta.url));
    const { getFirestore } = functionsRequire('firebase-admin/firestore');
    const { initializeApp, getApps } = functionsRequire('firebase-admin/app');
    process.env.FIRESTORE_EMULATOR_HOST ??= `127.0.0.1:${env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT}`;
    if (!getApps().length) initializeApp({ projectId: project });
    const db = getFirestore();
    const actor = async () => {
      const reply = await fetch(`http://127.0.0.1:${authPort}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${project}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
      assert.equal(reply.status, 200);
      return reply.json();
    };
    const call = async (who, name, data) => {
      const reply = await fetch(`http://127.0.0.1:${functionsPort}/${project}/us-central1/${name}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.idToken}` }, body: JSON.stringify({ data }) });
      const body = await reply.json();
      assert.equal(reply.status, 200, `${name}: ${body.error?.message}`);
      return body.result;
    };
    const gm = await actor();
    const created = await call(gm, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2, name: `#691 demo ${engine}` });
    const sessionId = created.session.id;
    sessions.push({ cleanup: () => db.recursiveDelete(db.doc(`sessions/${sessionId}`)) });
    const { grantLocalGmAccess, localGmAccessConfiguration } = await import('./local-gm-access.mjs');
    const config = localGmAccessConfiguration('serve', { ...env, VITE_LOCAL_GM_ACCESS: '1', VITE_FIREBASE_PROJECT_ID: project });
    const appOrigin = process.env.PC07_LOCAL_GM_ORIGIN ?? 'http://127.0.0.1:5174';
    await grantLocalGmAccess(config, { method: 'POST', host: new URL(appOrigin).host, origin: appOrigin,
      remoteAddress: '127.0.0.1', token: gm.idToken });
    const instanceId = `prompt-691-demo-${engine}`;
    await call(gm, 'claimGmInstance', { sessionId, instanceId, name: 'Demo facilitator', deviceLabel: 'Render' });
    await call(gm, 'confirmSetup', { sessionId, instanceId, requestId: randomUUID(),
      expectedSetupRevision: created.session.setupRevision ?? 0, playerCount: 9, chartId: 'A', lockChart: true,
      expansion: 'base', turnLimit: 6, dioneEnabled: false, capybaraEnabled: false, universalArbourEnabled: false,
      wolfCultEnabled: false, activeRoleIds: recommendedRoleIds(9) });
    const member = await openReconnectMember(browsers[engine], { uiUrl: app.url, label: `demo-engineer-${engine}` });
    members.push(member);
    const player = await member.join(created.session.joinCode);
    await call(gm, 'assignRole', { sessionId, instanceId, requestId: randomUUID(), targetUid: player.localId,
      roleId: 'icebreaker-engineer' });
    const resumed = await call(player, 'resumeSession', { sessionId });
    await call(player, 'claimSeat', { sessionId, seatId: 'icebreaker-engineer', requestId: randomUUID(),
      expectedSetupRevision: resumed.session.setupRevision });
    await call(player, 'refreshPresence', { sessionId, activeConsoleRoleId: 'icebreaker-engineer' });
    await call(gm, 'disconnectFromSession', { sessionId, instanceId, connectionGeneration: created.player.connectionGeneration });
    const started = await member.callable('startSinglePlayerDemo', { sessionId });
    check(`demoStarted-${engine}`, started.ok && started.result?.currentTurn === 1, started);
    const stored = (await db.doc(`sessions/${sessionId}`).get()).data();
    // The demo's lone player clears the cycle-1 briefing hold, as the table's first player does.
    const hold = stored.turnPhase?.timerPause;
    if (hold?.pausedAt) {
      const cleared = await member.callable('clearTurnAdvanceInterstitial', { sessionId, expectedCycle: 1,
        expectedPausedAt: hold.pausedAt, requestId: randomUUID() });
      evidence.notices.push({ view: 'demo', engine, briefingClear: cleared.ok ? 'cleared' : cleared });
    }
    const docked = (stored.shuttleDockings ?? []).map(({ shuttleId }) => shuttleId);
    check(`demoFuelSeed-${engine}`, docked.length > 0 && docked.every((id) => stored.shuttleFuelled?.[id] === false) &&
      Object.values(stored.shuttleFuelled ?? {}).every((value) => value === false), stored.shuttleFuelled);
    check(`demoBlacksmithControl-${engine}`, stored.shuttleControl?.blacksmith?.holderUid === player.localId,
      stored.shuttleControl);
    await member.page.goto(`${app.url}/#/shuttles/blacksmith`);
    const panel = 'section[aria-label="Blacksmith console repair"]';
    if (check(`demoBlacksmithShown-${engine}`, await soonOnPage(async () => (await member.page.locator(panel).count()) > 0))) {
      await sweep(member.page, { engine, view: 'demo-blacksmith', text: 'Spend 4 materials', ancestor: panel });
    } else {
      await member.page.screenshot({ path: join(directory, `missed-demo-blacksmith-${engine}.png`) });
    }
  };

  // ---- 2 to 4. A started game: the seed, the riot's escape-record line, a fuel refusal and the GM panel. ----
  const gameLeg = async (engine) => {
    let member;
    const joinBrowserMember = async (code) => {
      member = await openReconnectMember(browsers[engine], { uiUrl: app.url, label: `icebreaker-engineer-${engine}` });
      members.push(member);
      return member.join(code);
    };
    // Nine is the smallest printed roster with its own Icebreaker Engineer.
    const f = await createPc07AuthenticatedSession(`#691 refusals render ${engine}`, 9, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { 'icebreaker-engineer': joinBrowserMember } });
    sessions.push(f);
    const holder = f.byRole('icebreaker-engineer');
    const players = (id) => f.db.doc(`sessions/${f.sessionId}/players/${id}`);
    const started = (await f.session.get()).data();
    const docked = (started.shuttleDockings ?? []).map(({ shuttleId }) => shuttleId);
    check(`startFuelSeed-${engine}`, docked.length > 0 && docked.every((id) => started.shuttleFuelled?.[id] === false),
      started.shuttleFuelled);

    // 2. The riot refusal names the unreadable escape record.
    let revision = started.maintenanceCycles?.icebreaker?.revision ?? 0;
    const step = async (action) => {
      const at = Date.now();
      const reply = f.ok(await f.call(holder, 'runMaintenance', { sessionId: f.sessionId, shipId: 'icebreaker', action,
        expectedRevision: revision, requestId: randomUUID(),
        ...(action === 'rations' ? { foodLevel: 1, waterLevel: 1 } : {}),
        ...(action === 'reactor' ? { consoles: [] } : {}), ...(action === 'bays' ? { refuels: {} } : {}) }),
      `Icebreaker maintenance ${action}`);
      revision = reply.cycle.revision;
      await delay(Math.max(0, maintenanceIntervalMs - (Date.now() - at)));
    };
    for (const action of ['begin', 'storage', 'rations', 'unrest']) await step(action);
    const miner = f.byRole('icebreaker-miner');
    await players(miner.localId).update({ escapeState: { status: 'pending' } });
    await member.page.goto(`${app.url}/#/ships/icebreaker/roles/icebreaker-engineer`);
    const riot = member.page.getByRole('button', { name: 'Run riot check' });
    await soonOnPage(async () => riot.isEnabled());
    // Diagnosis (round 3): which element each click reaches, and whether the page sends the riot request.
    const riotRequests = [];
    const onRequest = (request) => { if (request.url().includes('runMaintenance')) riotRequests.push(request.method()); };
    member.page.on('request', onRequest);
    await member.page.evaluate(() => {
      window.render691Clicks = [];
      document.addEventListener('click', (event) => window.render691Clicks.push({
        target: `${event.target.tagName} ${String(event.target.textContent).trim().slice(0, 40)}`,
        x: Math.round(event.clientX), y: Math.round(event.clientY) }), { capture: true });
    });
    const riotBoxBefore = await riot.boundingBox();
    await clickSettled(member.page, riot, { view: 'riot-escape-line', engine });
    const riotShown = await soonOnPage(async () =>
      (await member.page.getByRole('alert').filter({ hasText: 'can’t be lost with them aboard' }).count()) > 0);
    member.page.off('request', onRequest);
    if (check(`riotEscapeLineShown-${engine}`, riotShown, riotShown ? undefined : { ...await pageState(member.page),
      riotRequests, riotBoxBefore, riotBoxAfter: await riot.boundingBox().catch(() => null),
      clicks: await member.page.evaluate(() => window.render691Clicks).catch(() => null) })) {
      check(`riotEscapeLineText-${engine}`, (await member.page.getByRole('alert')
        .filter({ hasText: 'can’t be lost with them aboard' }).first().innerText()).includes(LINES.riot));
      await sweep(member.page, { engine, view: 'riot-escape-line', text: 'can’t be lost with them aboard', ancestor: 'p' });
    } else {
      await member.page.screenshot({ path: join(directory, `missed-riot-escape-line-${engine}.png`) });
    }
    await players(miner.localId).update({ escapeState: null });
    for (const action of ['riot', 'reactor', 'bays', 'end']) await step(action);

    // 3. Coordination: an unfuelled Blacksmith repair on a second ship names the missing fuel.
    await f.session.update(endedTeamPhaseClock((await f.session.get()).data(), { openAirspaceMs: 1_800_000 }));
    // The browser member opens Coordination through its own page's Functions SDK.
    const opened = await member.callable('beginOpenAirspacePhase', { sessionId: f.sessionId, expectedTurn: 1 });
    assert.ok(opened.ok, `open Coordination: ${JSON.stringify(opened)}`);
    await f.session.update({ 'shipDamage.icebreaker': { damagedSystemIds: ['reactor', 'storage'], destroyed: false },
      'shipResources.icebreaker.materials': 12,
      blacksmithRepairs: { cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }] },
      'shuttleFuelled.blacksmith': true });
    let cleared = false;
    await member.page.route('**/repairConsolesFromBlacksmith', async (route) => {
      if (route.request().method() === 'POST' && !cleared) {
        await f.session.update({ 'shuttleFuelled.blacksmith': false });
        cleared = true;
      }
      await route.continue();
    });
    await member.page.goto(`${app.url}/#/shuttles/blacksmith`);
    const panel = member.page.locator('section[aria-label="Blacksmith console repair"]');
    await panel.waitFor({ state: 'visible', timeout: 30_000 });
    const box = panel.getByRole('checkbox', { name: 'Reactor', exact: true });
    await soonOnPage(async () => box.isEnabled());
    if (!await box.isChecked()) await box.check();
    const repair = panel.getByRole('button', { name: 'Repair selected consoles', exact: true });
    await soonOnPage(async () => repair.isEnabled());
    await repair.click();
    if (check(`fuelLineShown-${engine}`, await soonOnPage(async () =>
      (await member.page.getByText(LINES.fuel, { exact: true }).count()) > 0))) {
      await sweep(member.page, { engine, view: 'fuel-refusal', text: 'isn’t fuelled this cycle', ancestor: 'p' });
    } else {
      await member.page.screenshot({ path: join(directory, `missed-fuel-refusal-${engine}.png`) });
    }
    await member.page.unroute('**/repairConsolesFromBlacksmith');
    const refused = (await f.session.get()).data();
    check(`fuelRefusalWroteNothing-${engine}`, cleared && refused.blacksmithRepairs?.revision === 1 &&
      refused.shipDamage?.icebreaker?.damagedSystemIds?.includes('reactor'), refused.blacksmithRepairs);

    // 4. The replacement panel names an unreadable escape record.
    const joinCode = (await f.session.get()).get('joinCode');
    // The browser GM join has timed out at "joined" before (0.6.1 record, cause unconfirmed): one retry
    // with a fresh page, recorded in the evidence.
    let gmMember;
    try {
      gmMember = await openFacilitator(engine, joinCode, `gm-${engine}`);
    } catch (error) {
      evidence.notices.push({ view: 'gm-join', engine, retried: String(error?.message ?? error).slice(0, 300) });
      gmMember = await openFacilitator(engine, joinCode, `gm-${engine}-retry`);
    }
    const admiral = f.byRole('admiral');
    const admiralName = (await players(admiral.localId).get()).get('displayName');
    const PANEL = 'section[aria-label="Facilitator replacement roles"]';
    const gmPanel = gmMember.page.locator(PANEL).first();
    await gmPanel.locator('#replacement-target').selectOption(admiral.localId);
    await gmPanel.getByRole('button', { name: 'Record eligibility' }).click();
    const assign = gmPanel.getByRole('button', { name: 'Assign replacement role' });
    await soonOnPage(async () => assign.isEnabled());
    await players(admiral.localId).update({ escapeState: { status: 'pending' } });
    await delay(1500);
    await soonOnPage(async () => assign.isEnabled());
    await assign.click();
    const expected = `ASSIGNMENT REJECTED // ${admiralName}'s escape record cannot be read. Use Repair escape record ` +
      'in this panel, then assign the role again.';
    const gmShown = await soonOnPage(async () =>
      (await gmPanel.getByRole('status').filter({ hasText: 'escape record cannot be read' }).count()) > 0);
    if (check(`gmEscapeLineShown-${engine}`, gmShown, gmShown ? undefined : await pageState(gmMember.page))) {
      const gmLine = await gmPanel.getByRole('status').filter({ hasText: 'escape record cannot be read' }).first().innerText();
      check(`gmEscapeLineText-${engine}`, gmLine.includes(expected), gmLine.includes(expected) ? expected : {
        expected, actual: gmLine, targetUid: admiral.localId, ...await gmPanel.evaluate((panel, uid) => {
          const select = panel.querySelector('#replacement-target');
          return { selected: select?.value, targetOption: [...(select?.options ?? [])].find((option) => option.value === uid)
            ?.textContent ?? null, options: [...(select?.options ?? [])].map((option) => option.textContent).slice(0, 14) };
        }, admiral.localId).catch((error) => ({ unreadable: String(error?.message ?? error) })),
        page: await pageState(gmMember.page) });
      await sweep(gmMember.page, { engine, view: 'gm-replacement-escape', text: 'ASSIGNMENT REJECTED', ancestor: PANEL });
    } else {
      await gmMember.page.screenshot({ path: join(directory, `missed-gm-replacement-escape-${engine}.png`) });
    }
    await players(admiral.localId).update({ escapeState: null });
    evidence.browserErrors = { ...(evidence.browserErrors ?? {}), [engine]: [...member.errors, ...gmMember.errors] };
  };

  // ---- 5. The Macaw dismantling gate names the missing fuel. ----
  const macawLeg = async (engine) => {
    let member;
    const joinBrowserMember = async (code) => {
      member = await openReconnectMember(browsers[engine], { uiUrl: app.url, label: `capybara-captain-${engine}` });
      members.push(member);
      return member.join(code);
    };
    const f = await createPc07AuthenticatedSession(`#691 Macaw gate render ${engine}`, 20, { keepAlive: true,
      serializeFixtureCalls: true, expansion: 'capybara', joinBrowserPlayers: { 'capybara-captain': joinBrowserMember } });
    sessions.push(f);
    const stored = (await f.session.get()).data();
    const host = (stored.shuttleDockings ?? []).find(({ shuttleId }) => shuttleId === 'macaw')?.shipId;
    const other = ['aegis', 'icebreaker', 'shepherd', 'capybara'].find((id) => id !== host);
    check(`macawStartUnfuelled-${engine}`, Boolean(host) && stored.shuttleFuelled?.macaw === false, stored.shuttleFuelled);
    await f.session.update({ macawRepairs: { cycle: 1, revision: 1, hosts: [{ shipId: other, systemIds: ['reactor'] }] } });
    await member.page.goto(`${app.url}/#/shuttles/macaw`);
    const PANEL = 'section[aria-label="Permissioned dismantling proposal"]';
    const reason = 'Dismantling on a second ship needs fuel from Team Phase maintenance.';
    const page = member.page;
    if (check(`macawGateShown-${engine}`, await soonOnPage(async () =>
      (await page.locator(PANEL).getByRole('status').filter({ hasText: reason }).count()) > 0))) {
      const firstConsole = await page.locator(`${PANEL} select option:not([value=""]):not([disabled])`).first()
        .getAttribute('value').catch(() => null);
      if (firstConsole) await page.locator(`${PANEL} select`).selectOption(firstConsole).catch(() => {});
      check(`macawRequestClosed-${engine}`, await page.locator(PANEL)
        .getByRole('button', { name: 'Request target-player permission' }).isDisabled());
      await sweep(page, { engine, view: 'macaw-gate', text: 'EXACT TARGET CONSENT', ancestor: PANEL });
    } else {
      await page.screenshot({ path: join(directory, `missed-macaw-gate-${engine}.png`) });
    }
    evidence.browserErrors = { ...(evidence.browserErrors ?? {}), [`macaw-${engine}`]: [...member.errors] };
  };

  const LEGS = (process.env.PROMPT_691_LEGS ?? 'demo,game,macaw').split(',');
  evidence.legs = LEGS;
  try {
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ headless: true });
    browsers.webkit = await webkit.launch({ headless: true, ...(webkitExecutable ? { executablePath: webkitExecutable } : {}) });
    evidence.webkitExecutable = webkitExecutable ?? 'playwright default';
    for (const engine of ['chromium', 'webkit']) {
      if (LEGS.includes('demo')) await demoLeg(engine);
      if (LEGS.includes('game')) await gameLeg(engine);
      if (LEGS.includes('macaw')) await macawLeg(engine);
    }
    check('noSplitWords', evidence.views.every((view) => view.splitWords.length === 0),
      evidence.views.filter((view) => view.splitWords.length).map(({ view, engine, viewport, text, splitWords }) =>
        ({ view, engine, viewport, text, splitWords })));
    evidence.result = evidence.missedChecks.length ? 'missed-checks'
      : evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
    evidence.completedAt = new Date().toISOString();
    // A pass that used an allowance says so in the summary, not only in the notices.
    evidence.allowances = {
      viewWent: evidence.notices.filter((notice) => 'viewWent' in notice).length,
      clickMissedControl: evidence.notices.filter((notice) => 'clickMissedControl' in notice).length,
    };
    // A failed write here must not skip the teardown; the write after it is the one that must succeed.
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`).catch(error => console.error(error));
    // 0.6.4 (#530, review F2): a lost teardown step turns a pass into CLEANUP_INCOMPLETE, and the evidence is
    // written again after the teardown so it records it.
    await settleRenderCleanup(evidence, [
      ...members.map((member, i) => ({ name: `member ${i} close`, timeoutMs: 15_000, run: () => member.close() })),
      { name: 'chromium.close', timeoutMs: 30_000, run: () => browsers.chromium?.close() },
      { name: 'webkit.close', timeoutMs: 30_000, run: () => browsers.webkit?.close() },
      ...sessions.map((s, i) => ({ name: `session ${i} cleanup`, timeoutMs: 60_000, run: () => s.cleanup() })),
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
    ], { log: console.log });
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ result: evidence.result, allowances: evidence.allowances, problems: evidence.problems,
      missedChecks: evidence.missedChecks, checks: evidence.checks }, null, 2));
    console.log(`RESULT: ${String(evidence.result).split('\n')[0]} (allowances used: viewWent ` +
      `${evidence.allowances.viewWent}, clickMissedControl ${evidence.allowances.clickMissedControl})`);
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
