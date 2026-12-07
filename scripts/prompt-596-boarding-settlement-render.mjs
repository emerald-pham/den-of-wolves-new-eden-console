#!/usr/bin/env node
// #596 (0.6.0, 596-A9 and 596-A10) rendered check, in the real app shell, in headless Chromium and WebKit, on this
// worktree's emulator row:
//
//   1. The facilitator's "Settle boarding at the table" form inside the Wolf attack hold, for a boarding held on a
//      craft record no facilitator control corrects: the AEGIS with two committed docked craft, each holder's
//      counts, bounds and change, and the Dione, whose own record bounds nothing (round 2, review MF2 and MF3).
//      Then the same hold in its danger-red ARE YOU SURE? state, which Escape cancels.
//   1a. The same hold for an AEGIS whose Militia front-line choice cannot be read: its top bound stands and the
//      longest bounds line says only the bottom widens (round 3, re-check R2-N1).
//   1b. The facilitator's receipt of a stored table settlement, each holder's Security Teams before and after
//      (round 2, review S2), and a holder that unreadable Militia choice left not bounded below (round 3).
//   2. The craft holder's "Boarding defence" notice on the shuttle console: the Executive Officer's Pallas
//      (Chromium) with the longest resolved line, and the Dione Engineer's Philia (WebKit) with the settled line
//      whose count could not be read.
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and short landscape (844x390), each at
// default and 200% root text, for words split across lines, overflow, clipped text and text contrast, and
// screenshotted. Each route keeps its visible link back to its parent.
//
// Evidence class: the real app shell against a real local emulator session. Two facilitators and two members
// join through the ordinary UI; the rest of the table are authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs), which take a real attack to Long Range.
// Disclosed shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the driver's Team Phase clock acceleration per Coordination opening;
//   3. the boarding hold, and then a stored settlement, are injected into that real attack document with the Admin
//      SDK, at its own revision, with `airspaceLocked: false` so the server's attack reconcile never rewrites it.
//      Their shapes are the ones the server writes (functions/src/index.ts, recordWolfAttackHold with a settlement,
//      and settleWolfBoarding's boardingSettlement);
//   4. the craft notices, each craft's docking at the notice's ship and its holder are injected into the session
//      document with the Admin SDK, in the shapes the server writes (wolfBoardingCraftNotice); the member
//      projection is the server's own;
//   5. viewport and text size change on a live page.
// Settling is not confirmed: the callable's behaviour is proven by functions/src/wolfBoardingCallable.test.ts.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-596-boarding-settlement-render.mjs`. WebKit uses PROMPT_596_WEBKIT_EXECUTABLE when set.
// Evidence: PROMPT_596_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { boundedTeardown } from './proof-teardown.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-596-boarding-settlement-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-596-boarding-settlement-render' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const directory = process.env.PROMPT_596_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-596-boarding-settlement-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-596-boarding-settlement-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const HOLD = 'section[aria-label="Wolf attack hold"]';
  const NOTICE = '[role="status"][aria-label="Boarding defence"]';
  let app, browsers = {}, sessions = [];

  /**
   * Words split across lines (each word's text range must sit on one line),
   * overflow, page horizontal scroll and WCAG text contrast inside the section.
   */
  const inspect = (page, selector) => page.evaluate((selector) => {
    const target = document.querySelector(selector);
    if (!target) return { missing: true };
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
    let minContrast = Infinity, minFontPx = Infinity, columnPx = Infinity;
    // Legends and labels are text the facilitator reads too (0.6.0 typography review S2).
    for (const element of target.querySelectorAll('p, li, legend, label')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      columnPx = Math.min(columnPx, Math.round(rect.width));
      // The overflow check stays on lines, as before the S2 extension: a WebKit legend at 320 px lays out past the
      // form (recorded as a 0.6.0 release finding, not settled here).
      if (!/^(LEGEND|LABEL)$/.test(element.tagName) && (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1)) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      const [l1, l2] = [luminance(parse(style.color)), luminance(background(element))].sort((a, b) => b - a);
      minContrast = Math.min(minContrast, (l1 + 0.05) / (l2 + 0.05));
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    const controls = target.querySelectorAll('a[href], button, input, select, textarea, [tabindex]').length;
    const small = [...target.querySelectorAll('input, button, textarea, label')].filter((element) => {
      const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && rect.right > innerWidth + 1;
    }).length;
    if (small) problems.push(`${small} controls overflow the viewport`);
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return { problems, splitWords, minContrast: Math.round(minContrast * 100) / 100, minFontPx, columnPx,
      minFontRem: Math.round((minFontPx / rootPx) * 1000) / 1000,
      fontFamily: getComputedStyle(target.querySelector('li, p')).fontFamily, controls,
      text: target.innerText.replace(/\s+/g, ' ').trim() };
  }, selector);

  /** Every viewport and text size: screenshot the element and its context, check words, layout and contrast. */
  const sweep = async (page, { engine, view, selector }) => {
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, text.root);
        const target = page.locator(selector).first();
        await target.waitFor({ state: 'visible', timeout: 30_000 });
        await target.scrollIntoViewIfNeeded();
        await delay(300);
        // A command error notice (fixed, bottom of the screen) would cover the view: record it, then dismiss it.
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
    // An in-page route change, as the app's own links make; a reload here can drop the claimed GM instance.
    await member.page.evaluate(() => { window.location.hash = '#/gm'; });
    await member.page.waitForFunction(() => window.location.hash === '#/gm', null, { timeout: 15_000 });
    return member;
  };

  /** The battlesheet recipe from scripts/prompt-596-range-wait-render.mjs, up to Long Range. */
  const attackToLongRange = async (f, driver, operator) => {
    const { db, session, sessionId, gm, instanceId } = f;
    const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    await driver.command(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId: 'aegis', enabled: true, claimedAt });
    await driver.maintenance(1);
    await driver.open(1);
    await driver.command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 0, status: 'deferred' });
    await driver.command(gm, 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: 1, overridePhaseTimer: true });
    const held = (await session.get()).get('turnPhase').timerPause;
    await driver.command(f.byRole('icebreaker-engineer'), 'clearTurnAdvanceInterstitial', { requestId: randomUUID(),
      expectedCycle: 2, expectedPausedAt: held.pausedAt });
    await driver.maintenance(2);
    for (const [shipId, roleId] of [['dione', 'dione-engineer'], ['refinery-124', 'refinery-124-engineer']]) {
      let revision = (await session.get()).get('maintenanceCycles')?.[shipId]?.revision ?? 0;
      for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'end']) {
        const result = await driver.command(f.byRole(roleId), 'runMaintenance', { shipId, action, expectedRevision: revision,
          requestId: randomUUID(), ...(action === 'rations' ? { foodLevel: 1, waterLevel: 1 } : {}),
          ...(action === 'reactor' ? { consoles: [] } : {}), ...(action === 'bays' ? { refuels: {} } : {}) });
        revision = result.cycle.revision;
      }
    }
    await driver.declareAttack();
    await driver.until((s) => s?.calculationReceipt?.step === 'targeting', 'server targeting');
    await driver.passEligibleFighterLaunches();
    await driver.passCommandAndControl(operator);
    await driver.until((s) => s?.currentStep === 'long-range', 'long-range');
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

  const browserReply = (reply) => reply.ok ? { status: 200, result: reply.result }
    : { status: 400, error: { status: String(reply.code ?? 'unknown').replace(/^functions\//, '').toUpperCase().replaceAll('-', '_'),
      message: reply.message } };

  try {
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ headless: true });
    browsers.webkit = await webkit.launch({ headless: true,
      ...(process.env.PROMPT_596_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_596_WEBKIT_EXECUTABLE } : {}) });

    const members = {};
    const browserMember = (roleId, engine) => async (code) => {
      members[roleId] = await openReconnectMember(browsers[engine], { uiUrl: app.url, label: `${roleId}-${engine}` });
      members[roleId].engine = engine;
      return members[roleId].join(code);
    };
    const f = await createPc07AuthenticatedSession('#596 boarding settlement render', 13, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { 'executive-officer': browserMember('executive-officer', 'chromium'),
        'dione-engineer': browserMember('dione-engineer', 'webkit') } });
    sessions.push(f);
    const eo = f.byRole('executive-officer');
    const dione = f.byRole('dione-engineer');
    const browserUids = new Map([[eo.localId, members['executive-officer']], [dione.localId, members['dione-engineer']]]);
    const driver = createWolfAttackDriver(f, { call: async (actor, name, data) => browserUids.has(actor.localId)
      ? browserReply(await browserUids.get(actor.localId).callable(name, data)) : f.call(actor, name, data) });
    const joinCode = (await f.session.get()).get('joinCode');
    const gms = { chromium: await openFacilitator('chromium', joinCode, 'gm-chromium'),
      webkit: await openFacilitator('webkit', joinCode, 'gm-webkit') };
    await attackToLongRange(f, driver, eo);
    const real = (await driver.stateRef.get()).data();
    evidence.checks.realAttack = { attackId: real.attackId, currentStep: real.currentStep, turn: real.turn };

    // ---- 1. The facilitator's table settlement form inside the boarding hold. ----
    await driver.stateRef.update({
      airspaceLocked: false, currentStep: 'boarding',
      resolutionBlocker: { revision: real.revision, turn: real.turn, step: 'boarding',
        message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
        remedy: 'No facilitator control in the app corrects this record. If the record is repaired, use Re-check ' +
          'attack. Otherwise resolve this boarding at the table and enter its result with Settle boarding; the ' +
          'attack goes on from that result.',
        recordedAt: new Date().toISOString(), cause: 'boarding-stored-record',
        settlementTargets: [
          { targetShipId: 'aegis', boardingParties: 22, craftIds: ['pallas', 'philia'], holders: [
            { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 1, max: 4, allReturned: 4, bounded: true },
            { kind: 'craft', id: 'pallas', teamsNow: 0, committed: 1, min: 0, max: 1, allReturned: 1, bounded: true },
            { kind: 'craft', id: 'philia', teamsNow: null, committed: 1, min: 2, max: 3, allReturned: 3, bounded: true },
          ] },
          { targetShipId: 'dione', boardingParties: 4, craftIds: [], holders: [
            { kind: 'ship', id: 'dione', teamsNow: 2, committed: null, min: 2, max: 99, allReturned: null, bounded: false },
          ] },
        ] },
    });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`settlementFormShown-${engine}`, await soonOnPage(async () =>
        (await page.locator(`${HOLD} fieldset[aria-label="Settle boarding at the table"]`).count()) > 0))) {
        const settle = page.locator(HOLD).getByRole('button', { name: 'Settle boarding' });
        check(`settleDisabledUntilFilled-${engine}`, await settle.isDisabled());
        await sweep(page, { engine, view: 'gm-boarding-settlement', selector: HOLD });
        // At a 320 px phone with 200% text the form's fields keep most of the hold's own text column: its nested
        // fieldsets must not each spend the narrow width on their own frame.
        await page.setViewportSize({ width: 320, height: 740 });
        await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
        await delay(300);
        const widths = await page.evaluate((hold) => {
          const section = document.querySelector(hold);
          const column = section.querySelector('p').getBoundingClientRect().width;
          const field = Math.min(...[...section.querySelectorAll(
            'fieldset[aria-label="Settle boarding at the table"] input:not([type="checkbox"]), ' +
            'fieldset[aria-label="Settle boarding at the table"] textarea')]
            .map((element) => element.getBoundingClientRect().width));
          return { column: Math.round(column), field: Math.round(field) };
        }, HOLD);
        check(`settlementFieldsKeepHoldColumn-${engine}`, widths.field >= widths.column * 0.8, widths);
        // Round 2: a holder's counts, bounds and change lines read in one case and size, whatever line they follow.
        const holderType = await page.evaluate((hold) => [...new Set([...document.querySelectorAll(
          `${hold} .gm-wolf-boarding-settlement__holder p`)].map((line) => {
          const style = getComputedStyle(line);
          return `${style.textTransform} ${style.fontSize} ${style.fontWeight}`;
        }))], HOLD);
        check(`holderLinesReadAlike-${engine}`, holderType.length === 1, holderType);
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await page.setViewportSize({ width: 1440, height: 900 });
        // Each holder starts at every committed team back aboard; the Dione, which nothing bounds, starts blank.
        check(`holdersPrefilled-${engine}`,
          await page.getByLabel('AEGIS Security Teams after the boarding').inputValue() === '4' &&
          await page.getByLabel('Philia Security Teams after the boarding').inputValue() === '3' &&
          await page.getByLabel('Dione Security Teams after the boarding').inputValue() === '');
        // Fill the result through the keyboard and see the button enable; nothing is sent.
        await page.getByLabel('AEGIS surviving boarding parties').fill('3');
        await page.getByLabel('AEGIS Security Teams after the boarding').fill('3');
        await page.getByLabel('Philia Security Teams after the boarding').fill('2');
        await page.getByLabel('Dione surviving boarding parties').fill('1');
        await page.getByLabel('Dione Security Teams after the boarding').fill('2');
        await page.getByLabel('Settlement reason').fill('Resolved at the battle table.');
        check(`settleEnabledWhenFilled-${engine}`, await settle.isEnabled());
        await page.getByLabel('Philia Security Teams after the boarding').fill('4');
        check(`settleDisabledOutOfBounds-${engine}`, await settle.isDisabled());
        await page.getByLabel('Philia Security Teams after the boarding').fill('2');
        await page.getByLabel('The Rosal Militia Leader died on the front line at the AEGIS').focus();
        await page.keyboard.press('Space');
        check(`militiaCheckboxByKeyboard-${engine}`,
          await page.getByLabel('The Rosal Militia Leader died on the front line at the AEGIS').isChecked());
        // The first click asks ARE YOU SURE? with the damage and Security Team changes; Escape cancels it.
        await settle.focus();
        await page.keyboard.press('Enter');
        const confirm = page.locator(HOLD).getByRole('button', { name: /^ARE YOU SURE\? \/\/ / });
        if (check(`settleAsksAreYouSure-${engine}`, await soonOnPage(async () => (await confirm.count()) > 0, 10_000))) {
          evidence.checks[`areYouSureText-${engine}`] = (await confirm.innerText()).replace(/\s+/g, ' ');
          await sweep(page, { engine, view: 'gm-boarding-settlement-confirm', selector: HOLD });
          // The sweep keeps focus on the button; a dismissed error notice would have moved it, which also cancels.
          const stillAsking = await confirm.count() > 0;
          if (stillAsking) { await confirm.focus(); await page.keyboard.press('Escape'); }
          check(`areYouSureCancelledByEscape-${engine}`, stillAsking && await settle.isVisible() && await confirm.count() === 0);
        }
        const back = page.getByRole('link', { name: 'Back to role selection' }).first();
        check(`gmRouteBackVisible-${engine}`, await back.isVisible());
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-boarding-settlement-${engine}.png`) });
      }
    }
    const holdText = evidence.views.find((view) => view.view === 'gm-boarding-settlement')?.text ?? '';
    // innerText carries the CIC uppercase transform, so the copy checks ignore case.
    check('settlementNamesShipAndParties', /AEGIS \/\/ 22 boarding parties/i.test(holdText), holdText);
    check('settlementSaysNoDice', /no boarding dice are drawn/i.test(holdText), holdText);
    check('settlementShowsHolderCounts', /Aboard now 2 \/\/ committed 2 \/\/ 4 before the boarding/i.test(holdText) &&
      /Aboard now: record unreadable \/\/ committed 1 \/\/ 3 before the boarding/i.test(holdText) &&
      /Allowed 2 to 99 \/\/ not bounded: its record cannot be read/i.test(holdText), holdText);
    check('settlementDropsBlankNote', !/Leave a docked craft blank/i.test(holdText), holdText);
    const confirmText = evidence.views.find((view) => view.view === 'gm-boarding-settlement-confirm')?.text ?? '';
    check('areYouSureNamesChanges', /ARE YOU SURE\? \/\/ AEGIS: 3 damage, Security Teams 4 to 3/i.test(confirmText),
      confirmText);

    // ---- 1a. Round 3 (R2-N1): an AEGIS whose Militia choice cannot be read keeps its top bound; its long bounds
    // line must read whole at every size. ----
    await driver.stateRef.update({ 'resolutionBlocker.settlementTargets': [
      { targetShipId: 'aegis', boardingParties: 22, craftIds: [], holders: [
        { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 0, max: 4, allReturned: 4, bounded: false }] }] });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`militiaBoundsShown-${engine}`, await soonOnPage(async () =>
        /the Militia choice cannot be read/i.test(await page.locator(HOLD).innerText())))) {
        await sweep(page, { engine, view: 'gm-boarding-settlement-militia', selector: HOLD });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-boarding-settlement-militia-${engine}.png`) });
      }
    }
    const militiaText = evidence.views.find((view) => view.view === 'gm-boarding-settlement-militia')?.text ?? '';
    check('militiaKeepsTopBound', /Allowed 0 to 4 \/\/ the Militia choice cannot be read, so the lowest count allows every loss on the front line/i
      .test(militiaText) && !/its record cannot be read/i.test(militiaText), militiaText);

    // ---- 1b. The facilitator's receipt of a stored table settlement. ----
    const SETTLED = 'section[aria-label="Boarding settled at the table"]';
    await driver.stateRef.update({ resolutionBlocker: null, boardingSettlement: {
      type: 'wolf-boarding-settlement', attackId: real.attackId, turn: real.turn, requestId: randomUUID(),
      actorUid: gms.chromium.uid ?? 'gm', reason: 'The Philia cargo record is unreadable, so the boarding was resolved ' +
        'at the battle table.', holdMessage: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
      replacedHeldDraw: false, settledAt: new Date().toISOString(), revision: real.revision,
      targets: [
        { targetShipId: 'aegis', boardingParties: 22, commanderLed: true, survivingBoardingParties: 3,
          boarderCasualties: 19, damage: 3, securityTeamsBefore: 2, securityTeamsCommitted: 2,
          securityTeamsAllReturned: 4, securityTeamsMin: 1, securityTeamsMax: 4, securityTeamsBounded: true,
          securityTeamsAfter: 3, militiaLeaderKilled: true, frontLineDice: 1, craft: [
            { shuttleId: 'pallas', securityTeamsBefore: 0, securityTeamsCommitted: 1, securityTeamsAllReturned: 1,
              securityTeamsMin: 0, securityTeamsMax: 1, securityTeamsBounded: true, securityTeamsAfter: 1 },
            { shuttleId: 'philia', securityTeamsBefore: null, securityTeamsCommitted: 1, securityTeamsAllReturned: 3,
              securityTeamsMin: 2, securityTeamsMax: 3, securityTeamsBounded: true, securityTeamsAfter: 2 }] },
        { targetShipId: 'dione', boardingParties: 4, commanderLed: false, survivingBoardingParties: 1,
          boarderCasualties: 3, damage: 1, securityTeamsBefore: 2, securityTeamsCommitted: null,
          securityTeamsAllReturned: null, securityTeamsMin: 2, securityTeamsMax: 99, securityTeamsBounded: false,
          securityTeamsAfter: 2, militiaLeaderKilled: false, frontLineDice: 0, craft: [] },
        // Round 3: a stored holder the unreadable Militia choice left unbounded below.
        { targetShipId: 'gorgoneion', boardingParties: 6, commanderLed: false, survivingBoardingParties: 2,
          boarderCasualties: 4, damage: 2, securityTeamsBefore: 2, securityTeamsCommitted: 2,
          securityTeamsAllReturned: 4, securityTeamsMin: 0, securityTeamsMax: 4, securityTeamsBounded: false,
          securityTeamsAfter: 1, militiaLeaderKilled: false, frontLineDice: 0, craft: [] },
      ] } });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`settlementReceiptShown-${engine}`, await soonOnPage(async () => (await page.locator(SETTLED).count()) > 0))) {
        await sweep(page, { engine, view: 'gm-boarding-settlement-receipt', selector: SETTLED });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-boarding-settlement-receipt-${engine}.png`) });
      }
    }
    const receiptText = evidence.views.find((view) => view.view === 'gm-boarding-settlement-receipt')?.text ?? '';
    check('receiptShowsHolders', /AEGIS Security Teams \/\/ 4 to 3 \/\/ 1 lost/i.test(receiptText) &&
      /Philia Security Teams \/\/ 3 to 2 \/\/ 1 lost/i.test(receiptText) &&
      /Dione Security Teams \/\/ 2 after \/\/ not bounded/i.test(receiptText), receiptText);
    check('receiptMarksMilitiaUnbounded', /Gorgoneion Security Teams \/\/ 4 to 1 \/\/ 3 lost \/\/ not bounded below: the Militia choice could not be read/i
      .test(receiptText) && !/AEGIS Security Teams \/\/ 4 to 3 \/\/ 1 lost \/\/ not bounded/i.test(receiptText), receiptText);

    // The form's legends, labels and lines read at 4.5:1 or more on the hold's red ground (0.6.0 typography review S2).
    const formViews = evidence.views.filter((view) => view.view.startsWith('gm-boarding-settlement') &&
      view.view !== 'gm-boarding-settlement-receipt');
    check('settlementTextContrastOnHoldGround', formViews.length > 0 && formViews.every((view) => view.minContrast >= 4.5),
      formViews.map(({ view, engine, viewport, file, minContrast }) => ({ view, engine, viewport, file, minContrast })));

    // ---- 2. The craft holder's boarding defence notice on the shuttle console. ----
    const turn = (await f.session.get()).get('currentTurn');
    const updatedAt = new Date().toISOString();
    await f.session.update({ shuttleBoardingDefence: {
      pallas: { attackId: real.attackId, turn, shipId: 'aegis', committed: 3, status: 'resolved', lost: 2,
        returned: 1, securityTeamsAfter: 12, updatedAt },
      philia: { attackId: real.attackId, turn, shipId: 'dione', committed: 2, status: 'settled',
        securityTeamsAfter: null, updatedAt },
    } });
    // The notice is written for a craft docked at the boarded ship, which is in its holder's part of the fleet;
    // the member projection carries only such craft, so each craft is docked where its notice says.
    const dockedAt = new Date().toISOString();
    const dockings = ((await f.session.get()).get('shuttleDockings') ?? [])
      .filter((entry) => entry?.shuttleId !== 'pallas' && entry?.shuttleId !== 'philia');
    await f.session.update({ shuttleDockings: [...dockings, { shuttleId: 'pallas', shipId: 'aegis', dockedAt },
      { shuttleId: 'philia', shipId: 'dione', dockedAt }] });
    // Each browser member holds its craft, so the shuttle route opens for it as it would for a holder.
    const control = (await f.session.get()).get('shuttleControl') ?? {};
    for (const [craftId, holder] of [['pallas', eo], ['philia', dione]]) {
      const entry = control[craftId];
      assert.ok(entry && typeof entry === 'object', `The fixture must record control of the ${craftId}.`);
      await f.session.update({ [`shuttleControl.${craftId}`]: { ...entry, holderUid: holder.localId,
        revision: entry.revision + 1 } });
    }
    for (const [roleId, craftId, expected] of [
      ['executive-officer', 'pallas', 'Boarding defence // 2 of the 3 Security Teams this craft sent to defend the ' +
        'AEGIS were lost; 1 came back. This craft now carries 12 Security Teams.'],
      ['dione-engineer', 'philia', 'Boarding defence // The facilitator settled the boarding of the Dione at the ' +
        'table. Ask the facilitator how many Security Teams this craft carries.'],
    ]) {
      const member = members[roleId];
      const page = member.page;
      // The holder's own console offers the craft's link, as a player reaches it; the hash is the fallback.
      await page.evaluate(() => { window.location.hash = '#/console'; });
      const link = page.locator(`a[href$="/shuttles/${craftId}"]`).first();
      if (await soonOnPage(async () => (await link.count()) > 0, 20_000)) await link.click();
      else await page.evaluate((hash) => { window.location.hash = hash; }, `#/shuttles/${craftId}`);
      if (check(`noticeShown-${craftId}`, await soonOnPage(async () => (await page.locator(NOTICE).count()) > 0),
        { hash: await page.evaluate(() => window.location.hash).catch(() => '') })) {
        const text = (await page.locator(NOTICE).first().innerText()).replace(/\s+/g, ' ').trim();
        check(`noticeCopy-${craftId}`, text.toLowerCase() === expected.toLowerCase(), text);
        await sweep(page, { engine: member.engine, view: `shuttle-notice-${craftId}`, selector: NOTICE });
        // A sentence the holder must read takes the 0.78rem away-notice size, never the 0.62rem status caption
        // (docs/AESTHETICS.md; 0.6.0 typography review S1).
        const noticeViews = evidence.views.filter((view) => view.view === `shuttle-notice-${craftId}`);
        check(`noticeReadsAtAwayNoticeSize-${craftId}`, noticeViews.length > 0 &&
          noticeViews.every((view) => view.minFontRem >= 0.78),
          noticeViews.map(({ engine, viewport, file, minFontPx, minFontRem }) => ({ engine, viewport, file, minFontPx, minFontRem })));
        const back = page.locator('.ship-console__back').first();
        check(`shuttleRouteBackVisible-${craftId}`, await back.isVisible(), await back.innerText().catch(() => ''));
        await back.focus();
        await page.keyboard.press('Enter');
        check(`shuttleRouteBackByKeyboard-${craftId}`, await soonOnPage(async () =>
          !(await page.evaluate(() => window.location.hash)).startsWith(`#/shuttles/`), 15_000));
      } else {
        await page.screenshot({ path: join(directory, `missed-shuttle-notice-${craftId}.png`) });
      }
    }
    check('noSplitWords', evidence.views.every((view) => view.splitWords.length === 0),
      evidence.views.filter((view) => view.splitWords.length).map(({ view, engine, viewport, text, splitWords }) =>
        ({ view, engine, viewport, text, splitWords })));
    evidence.browserErrors = { gmChromium: gms.chromium.errors, gmWebkit: gms.webkit.errors,
      eo: members['executive-officer'].errors, dione: members['dione-engineer'].errors };
    for (const member of [gms.chromium, gms.webkit, ...Object.values(members)]) await member.close();
    evidence.result = evidence.missedChecks.length ? 'missed-checks'
      : evidence.problems.length ? 'rendered-problems' : 'pass';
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
