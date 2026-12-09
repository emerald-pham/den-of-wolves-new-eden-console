#!/usr/bin/env node
// #681 rendered check of the GM console's Wolf clue panels in the real app
// shell, in headless Chromium and WebKit, on this worktree's emulator row.
//
// The panels: the latest Wolf action receipt, the latest Wolf suspicion clue,
// the private suspicion history and the facilitator sabotage alert. Each shows
// the clue band and the current instruction wording. The receipt carries a
// stand-in sentence of the shape an earlier release stored, so the check also
// shows the reader rendering an earlier record in the current wording.
//
// Each panel is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for words
// split across lines, overflow, page horizontal scroll and text contrast, and
// screenshotted.
//
// The result is decided by the clue's own text (wording, band, roll: no split
// word, nothing clipped), the page (no sideways scroll), text contrast, and the
// alert box (on screen with its clue in view, no sideways scroll, no split
// word, in the hint band and in the band with the shortest instruction), and
// the receipt's labels (no label word split, none outside its cell, and the
// label size unchanged at wide desktop and short landscape).
// Whole-panel problems outside those, such as long ids and timestamps, are
// recorded in evidence.problems and reported separately.
//
// Evidence class: the real app shell against a real local emulator session.
// Two facilitators (Chromium, WebKit) join through the ordinary UI. Disclosed
// shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the four clue records are written with the Admin SDK in the shapes the
//      server writes (functions/src/index.ts), with a real member as actor;
//   3. viewport and text size change on a live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-681-gm-wolf-clue-render.mjs`. WebKit uses
// PROMPT_681_WEBKIT_EXECUTABLE when set. Evidence: PROMPT_681_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { boundedTeardown } from './proof-teardown.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-681-gm-wolf-clue-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-681-gm-wolf-clue-render' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const directory = process.env.PROMPT_681_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-681-gm-wolf-clue-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-681-gm-wolf-clue-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const RECEIPT = 'section[aria-label="Latest Wolf action receipt"]';
  const DISCLOSURE = 'section[aria-label="Latest Wolf suspicion clue"]';
  const HISTORY = 'section[aria-label="Private Wolf suspicion history"]';
  const ALERT = 'aside[aria-label="Facilitator sabotage alerts"]';
  const WORDING = {
    'natural-change': 'Let someone notice the change, made to look accidental or natural.',
    'wolf-activity': 'Tell someone a Wolf was behind this.',
    'wolf-activity-hint': 'Tell someone a Wolf was behind this, and add a hint about who.',
  };
  const BAND_LABEL = { 'natural-change': 'Natural or accidental change', 'wolf-activity': 'Wolf activity',
    'wolf-activity-hint': 'Wolf activity with hint' };
  // The shape of a sentence an earlier release stored: short, and not the current wording.
  const EARLIER = 'A sentence an earlier release stored for this clue band.';
  let app, browsers = {}, sessions = [];

  /**
   * Words split across lines (each word's text range must sit on one line),
   * overflow, page horizontal scroll and WCAG text contrast inside the panel.
   */
  const inspect = (page, selector) => page.evaluate((selector) => {
    const target = document.querySelector(selector);
    if (!target) return { missing: true, problems: ['missing'], splitWords: [] };
    // A colour as [r, g, b, a] on 0-255. Chromium reports a color-mix() ground, such as the Wolf attack hold's red, as
    // `color(srgb r g b / a)` with channels from 0 to 1; reading those as 0-255 put a near-black ground under the
    // hold's text (0.6.0 typography review S2).
    const parse = (value) => {
      const srgb = value.match(/^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+))?\)$/);
      if (srgb) return [...srgb.slice(1, 4).map((channel) => Number(channel) * 255), srgb[4] === undefined ? 1 : Number(srgb[4])];
      return (value.match(/[\d.]+/g) ?? []).map(Number);
    };
    const luminance = ([r, g, b]) => [r, g, b].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const background = (element) => {
      for (let node = element; node; node = node.parentElement) {
        const [r, g, b, a = 1] = parse(getComputedStyle(node).backgroundColor);
        if (a >= 0.95) return [r, g, b];
      }
      return [0, 0, 0];
    };
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    const box = target.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`${selector} spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    if (target.scrollWidth > target.clientWidth + 1) problems.push(`${selector} scrolls sideways`);
    const splitWords = [];
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        if (tops.size > 1) splitWords.push(match[0]);
      }
    }
    if (splitWords.length) problems.push(`words split across lines: ${splitWords.join(' ')}`);
    // The clue's own text: the instruction, the band and the roll it comes from.
    const clueElements = [...target.querySelectorAll('.gm-wolf-action-receipt__instruction, ' +
      '.gm-wolf-clue-disclosure__instruction, .gm-wolf-clue-disclosure__calculation, .wolf-hacking-alert__clue, ' +
      '.gm-wolf-suspicion-history li > p:nth-of-type(2), .gm-wolf-suspicion-history li > p:nth-of-type(3)'),
    ...[...target.querySelectorAll('.gm-wolf-action-receipt__grid > div')]
      .filter((row) => /^clue (band|roll)$/i.test(row.querySelector('dt')?.textContent.trim() ?? ''))];
    const clueSplitWords = [];
    for (const element of clueElements) {
      const clueWalker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = clueWalker.nextNode(); node; node = clueWalker.nextNode()) {
        for (const match of node.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
          if (tops.size > 1) clueSplitWords.push(match[0]);
        }
      }
    }
    const clueClipped = clueElements.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.left < box.left - 1 || rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40));
    const innerRight = box.left + target.clientLeft + target.clientWidth;
    const overflowers = [...target.querySelectorAll('*')].filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.right > innerRight + 1;
    }).map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join('.')} "${element.textContent.trim().slice(0, 30)}" right ${Math.round(element.getBoundingClientRect().right - innerRight)}px`);
    // Receipt labels (round 6): each label word whole on one line, inside its cell, at what size.
    const labelSplitWords = [];
    const labelOverflow = [];
    const labelFontPx = [];
    for (const label of target.querySelectorAll('.gm-wolf-action-receipt__grid dt')) {
      labelFontPx.push(parseFloat(getComputedStyle(label).fontSize));
      const cell = label.parentElement.getBoundingClientRect();
      if (label.scrollWidth > label.clientWidth + 1 || label.getBoundingClientRect().right > cell.right + 1) {
        labelOverflow.push(label.textContent.trim());
      }
      const labelWalker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      for (let node = labelWalker.nextNode(); node; node = labelWalker.nextNode()) {
        for (const match of node.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
          if (tops.size > 1) labelSplitWords.push(match[0]);
        }
      }
    }
    const rootFontPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const clue = target.querySelector('.wolf-hacking-alert__clue');
    const clueRect = clue?.getBoundingClientRect();
    const clueInView = clueRect ? clueRect.top >= Math.max(0, box.top) - 1 && clueRect.bottom <= Math.min(innerHeight, box.bottom) + 1 &&
      clueRect.left >= box.left - 1 && clueRect.right <= box.right + 1 : null;
    let minContrast = Infinity, minFontPx = Infinity;
    for (const element of target.querySelectorAll('p, li, dt, dd, h2')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      if (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      const [l1, l2] = [luminance(parse(style.color)), luminance(background(element))].sort((a, b) => b - a);
      minContrast = Math.min(minContrast, (l1 + 0.05) / (l2 + 0.05));
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    const instruction = target.querySelector('.gm-wolf-action-receipt__instruction, .gm-wolf-clue-disclosure__instruction, .wolf-hacking-alert__clue');
    return { problems, splitWords, clueSplitWords, clueClipped, overflowers, clueInView,
      labelSplitWords, labelOverflow, labelFontPx, rootFontPx,
      targetScrollLeft: target.scrollLeft, targetBox: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)],
      minContrast: Math.round(minContrast * 100) / 100, minFontPx,
      fontFamily: instruction ? getComputedStyle(instruction).fontFamily : null,
      instructionFontPx: instruction ? parseFloat(getComputedStyle(instruction).fontSize) : null,
      text: target.innerText.replace(/\s+/g, ' ').trim() };
  }, selector);

  /** Every viewport and text size: screenshot the panel and its context, check words, layout and contrast. */
  const sweep = async (page, { engine, view, selector, focus, only }) => {
    for (const viewport of VIEWPORTS.filter((v) => !only || v.name === only.viewport)) {
      for (const text of TEXT.filter((t) => !only || t.name === only.text)) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, text.root);
        const target = page.locator(selector).first();
        await target.waitFor({ state: 'visible', timeout: 30_000 });
        await target.scrollIntoViewIfNeeded();
        if (focus) await page.locator(`${selector} ${focus}`).first().scrollIntoViewIfNeeded();
        await delay(300);
        const dismiss = page.getByRole('button', { name: 'Dismiss error' });
        if (await dismiss.count()) {
          evidence.notices.push({ view, engine, viewport: viewport.name, text: text.name,
            notice: (await page.getByRole('alert').first().innerText().catch(() => '')).replace(/\s+/g, ' ') });
          await dismiss.first().click().catch(() => {});
          await delay(300);
        }
        const result = await inspect(page, selector);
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

  const check = (name, ok, detail) => {
    evidence.checks[name] = ok ? true : { missed: true, ...(detail === undefined ? {} : { detail }) };
    if (!ok) evidence.missedChecks.push(name);
    return ok;
  };

  const soonOnPage = async (ready, timeout = 60_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await ready().catch(() => false)) return true; await delay(500); }
    return false;
  };

  const textOf = (view, engine) => evidence.views.find((v) => v.view === view && v.engine === engine)?.text ?? '';

  try {
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ headless: true });
    browsers.webkit = await webkit.launch({ headless: true,
      ...(process.env.PROMPT_681_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_681_WEBKIT_EXECUTABLE } : {}) });

    const f = await createPc07AuthenticatedSession('#681 GM Wolf clue render', 13, { keepAlive: true,
      serializeFixtureCalls: true });
    sessions.push(f);
    const actor = f.byRole('dione-engineer');
    assert.ok(actor, 'the session seats a Dione engineer');
    const joinCode = (await f.session.get()).get('joinCode');
    const gms = { chromium: await openFacilitator('chromium', joinCode, 'gm-chromium'),
      webkit: await openFacilitator('webkit', joinCode, 'gm-webkit') };
    const base = `sessions/${f.sessionId}`;
    const at = (minute) => `2026-12-06T20:0${minute}:00.000Z`;
    const supply = (requestId) => ({ action: 'sabotage-supplies', requestId, actorUid: actor.localId });

    // ---- 1. Receipt (an earlier record, hint band), disclosure and history (current server wording). ----
    await f.db.doc(`${base}/wolfActionReceipts/current`).set({
      type: 'wolf-action-receipt', status: 'committed', ...supply('wolf-supply-3'),
      projectionRevision: 5, sessionId: f.sessionId, cycle: 1, revision: 1,
      actorRoleId: 'dione-engineer', vesselId: 'philia', phase: 'active', idempotencyKey: 'wolf-supply-3',
      auditId: 'wolf-supply-sabotage-wolf-supply-3', resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
      oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10, roll: 6, total: 16,
      clueTier: 'wolf-activity-hint', facilitatorInstruction: EARLIER, createdAt: at(3),
    });
    await f.db.doc(`${base}/wolfClueDisclosure/current`).set({
      type: 'wolf-clue-disclosure', revision: 4, ...supply('wolf-supply-1'), cycle: 1,
      oldSuspicion: 4, increment: 2, newSuspicion: 6, roll: 3, total: 9,
      clueTier: 'natural-change', facilitatorInstruction: WORDING['natural-change'],
    });
    const history = [
      ['wolf-supply-1', 4, 2, 6, 3, 9, 'natural-change', 1],
      ['wolf-supply-2', 6, 2, 8, 5, 13, 'wolf-activity', 2],
      ['wolf-supply-3', 8, 2, 10, 6, 16, 'wolf-activity-hint', 3],
    ];
    for (const [requestId, oldSuspicion, increment, newSuspicion, roll, total, clueTier, minute] of history) {
      await f.db.doc(`${base}/wolfSuspicionHistory/${requestId}`).set({
        type: 'wolf-suspicion-history', status: 'committed', source: 'wolf-supply-sabotage',
        sessionId: f.sessionId, ...supply(requestId), cycle: 1, actorRoleId: 'dione-engineer',
        oldSuspicion, increment, newSuspicion, roll, total, clueTier,
        disclosure: clueTier === 'wolf-activity-hint' ? EARLIER : WORDING[clueTier],
        auditId: `wolf-supply-sabotage-${requestId}`, createdAt: at(minute),
      });
    }
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      for (const [view, selector] of [['gm-wolf-receipt', RECEIPT], ['gm-wolf-disclosure', DISCLOSURE],
        ['gm-wolf-history', HISTORY]]) {
        if (check(`${view}-shown-${engine}`, await soonOnPage(async () => (await page.locator(selector).count()) > 0))) {
          await sweep(page, { engine, view, selector });
        } else {
          await page.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
        }
      }
    }

    // ---- 2. A pending console sabotage alert in the hint band, stored with an earlier sentence. ----
    await f.db.doc(`${base}/wolfHackingAlerts/console-681`).set({
      type: 'wolf-hacking-alert', state: 'pending', alertId: 'console-681', sessionId: f.sessionId,
      requestId: 'console-681', action: 'sabotage-console', source: 'wolf-console-sabotage', cycle: 1,
      actorUid: actor.localId, actorRoleId: 'dione-engineer', auditId: 'wolf-console-sabotage-console-681',
      revision: 1, visitId: 'visit-681', targetShipId: 'dione', targetSystemId: 'reactor',
      targetSystemName: 'Reactor', mode: 'chosen', clueTier: 'wolf-activity-hint',
      clueInstruction: EARLIER, createdAt: at(4),
    });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`gm-wolf-alert-shown-${engine}`, await soonOnPage(async () =>
        (await page.locator(`${ALERT} .wolf-hacking-alert__clue`).count()) > 0))) {
        await sweep(page, { engine, view: 'gm-wolf-alert', selector: ALERT, focus: '.wolf-hacking-alert__clue' });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-wolf-alert-${engine}.png`) });
      }
    }

    // ---- 3. Control: the same alert in the band with the shortest instruction, at the narrowest large-text view. ----
    await f.db.doc(`${base}/wolfHackingAlerts/console-681`).update({ clueTier: 'none', clueInstruction: 'Nothing.' });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`gm-wolf-alert-control-shown-${engine}`, await soonOnPage(async () =>
        (await page.locator(`${ALERT} .wolf-hacking-alert__clue`).filter({ hasText: 'Nothing.' }).count()) > 0))) {
        await sweep(page, { engine, view: 'gm-wolf-alert-control-none', selector: ALERT, focus: '.wolf-hacking-alert__clue',
          only: { viewport: 'narrow-phone', text: '200pct' } });
      }
    }

    for (const engine of ['chromium', 'webkit']) {
      const receipt = textOf('gm-wolf-receipt', engine);
      check(`receiptBandAndWording-${engine}`, receipt.toLowerCase().includes(`clue band ${BAND_LABEL['wolf-activity-hint']}`.toLowerCase()) &&
        receipt.includes('d6 6; total 16') && receipt.includes(WORDING['wolf-activity-hint']) && !receipt.includes(EARLIER), receipt);
      const disclosure = textOf('gm-wolf-disclosure', engine);
      check(`disclosureWording-${engine}`, disclosure.includes('total 9.') &&
        disclosure.includes(WORDING['natural-change']), disclosure);
      const historyText = textOf('gm-wolf-history', engine);
      check(`historyBandsAndWording-${engine}`, history.every(([, , , , , total, tier]) =>
        historyText.includes(`total ${total}; ${BAND_LABEL[tier]}. ${WORDING[tier]}`)) && !historyText.includes(EARLIER), historyText);
      const alert = textOf('gm-wolf-alert', engine);
      check(`alertWording-${engine}`, alert.includes(`Clue instruction: ${WORDING['wolf-activity-hint']}`) &&
        !alert.includes(EARLIER), alert);
    }
    const clueViews = evidence.views.filter((view) => view.view !== 'gm-wolf-alert-control-none');
    check('noSplitClueWords', clueViews.every((view) => view.clueSplitWords.length === 0),
      clueViews.filter((view) => view.clueSplitWords.length).map(({ view, engine, viewport, text, clueSplitWords }) =>
        ({ view, engine, viewport, text, clueSplitWords })));
    check('noClippedClue', clueViews.every((view) => view.clueClipped.length === 0),
      clueViews.filter((view) => view.clueClipped.length).map(({ view, engine, viewport, text, clueClipped }) =>
        ({ view, engine, viewport, text, clueClipped })));
    check('noPageSidewaysScroll', evidence.views.every((view) => !view.problems.some((p) => p.startsWith('page scrolls'))));
    check('alertClueInView', clueViews.filter((view) => view.view === 'gm-wolf-alert').every((view) => view.clueInView),
      clueViews.filter((view) => view.view === 'gm-wolf-alert' && !view.clueInView)
        .map(({ engine, viewport, text, targetBox, targetScrollLeft, overflowers }) => ({ engine, viewport, text, targetBox, targetScrollLeft, overflowers })));
    for (const engine of ['chromium', 'webkit']) {
      check(`backToRolesVisible-${engine}`, await gms[engine].page.getByRole('link', { name: 'Back to role selection' })
        .first().isVisible().catch(() => false));
    }
    evidence.browserErrors = { chromium: gms.chromium.errors, webkit: gms.webkit.errors };
    for (const member of [gms.chromium, gms.webkit]) await member.close();
    // The alert box itself, in both bands: no sideways scroll and no word split across lines.
    const alertViews = evidence.views.filter((view) => view.view.startsWith('gm-wolf-alert'));
    check('alertNoSidewaysScroll', alertViews.every((view) => view.overflowers.length === 0 &&
      !view.problems.some((p) => p.includes('scrolls sideways'))),
    alertViews.filter((view) => view.overflowers.length).map(({ view, engine, viewport, text, overflowers }) =>
      ({ view, engine, viewport, text, overflowers })));
    check('alertNoSplitWords', alertViews.every((view) => view.splitWords.length === 0),
      alertViews.filter((view) => view.splitWords.length).map(({ view, engine, viewport, text, splitWords }) =>
        ({ view, engine, viewport, text, splitWords })));
    check('alertControlClueInView', alertViews.filter((view) => view.view === 'gm-wolf-alert-control-none')
      .every((view) => view.clueInView));
    // Receipt labels (round 6): whole words in every view; unchanged at wide desktop and short landscape.
    const receiptViews = evidence.views.filter((view) => view.view === 'gm-wolf-receipt');
    check('receiptLabelsWhole', receiptViews.every((view) => view.labelSplitWords.length === 0),
      receiptViews.filter((view) => view.labelSplitWords.length).map(({ engine, viewport, text, labelSplitWords }) =>
        ({ engine, viewport, text, labelSplitWords })));
    check('receiptLabelsInsideCells', receiptViews.every((view) => view.labelOverflow.length === 0),
      receiptViews.filter((view) => view.labelOverflow.length).map(({ engine, viewport, text, labelOverflow }) =>
        ({ engine, viewport, text, labelOverflow })));
    check('receiptLabelsUnchangedWide', receiptViews.filter((view) => view.viewport !== 'narrow-phone')
      .every((view) => view.labelFontPx.length > 0 && view.labelFontPx.every((px) => Math.abs(px - view.rootFontPx) < 0.5)),
    receiptViews.filter((view) => view.viewport !== 'narrow-phone')
      .map(({ engine, viewport, text, labelFontPx, rootFontPx }) => ({ engine, viewport, text, labelFontPx, rootFontPx })));
    check('textContrast', evidence.views.every((view) => view.minContrast >= 4.5));
    // Whole-panel problems outside the clue's own text (ids, timestamps, labels, the alert's header)
    // are recorded in evidence.problems and reported separately; the clue checks decide the result.
    evidence.result = evidence.missedChecks.length ? 'missed-checks' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
    evidence.completedAt = new Date().toISOString();
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    evidence.teardown = await boundedTeardown([
      { name: 'chromium.close', timeoutMs: 30_000, run: () => browsers.chromium?.close() },
      { name: 'webkit.close', timeoutMs: 30_000, run: () => browsers.webkit?.close() },
      ...sessions.map((s, i) => ({ name: `session ${i} cleanup`, timeoutMs: 60_000, run: () => s.cleanup() })),
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
    ], { log: console.log });
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems, missedChecks: evidence.missedChecks,
      checks: evidence.checks }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
