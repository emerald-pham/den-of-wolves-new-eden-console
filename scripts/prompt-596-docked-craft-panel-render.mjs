#!/usr/bin/env node
// #596 round 2 rendered check of the crew's boarding defence panel with docked
// craft, in the real app shell, in headless Chromium and WebKit, on this
// worktree's emulator row.
//
//   1. Docked craft offered: the Executive Officer (Chromium) and the Admiral
//      (WebKit), both AEGIS crew, read the AEGIS defence panel offering the
//      ship's own teams, the F.S. Philia's and the P.S. Condor's, one select per
//      holder, the holder rule, the 596-A8 front-line note (kept craft teams
//      stay out of the fight) and a Commit defence button that stays disabled
//      until every holder has a number.
//   2. Craft records unreadable (review N1): the same panel offers only the
//      ship's own teams and says why.
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for words
// split across lines, overflow, clipped text and text contrast, and
// screenshotted. Each member route keeps its visible link back to the roles.
//
// Evidence class: the real app shell against a real local emulator session.
// Two members join through the ordinary UI; the rest of the table are
// authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs),
// which take a real attack to Long Range. Disclosed shortcuts:
//   1. the driver's Team Phase clock acceleration per Coordination opening;
//   2. the attack document is moved to `currentStep: 'boarding'` with the Admin
//      SDK, with `airspaceLocked: false` so the server's attack reconcile never
//      rewrites it; the member projection is the server's own trigger;
//   3. the browser's `getWolfBoardingDefenceChoice` reply is fulfilled by the
//      harness with the view shape the server returns (functions/src/index.ts,
//      `getWolfBoardingDefenceChoice`), bound to the projected turn and
//      revision. The reply still passes the client's strict parser. Which craft
//      the server offers is proven by the Functions tests
//      (functions/src/wolfBoardingCallable.test.ts), not here;
//   4. viewport and text size change on a live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-596-docked-craft-panel-render.mjs`. WebKit uses
// PROMPT_596_WEBKIT_EXECUTABLE when set. Evidence: PROMPT_596_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { boundedTeardown } from './proof-teardown.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-596-docked-craft-panel-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-596-docked-craft-panel-render' })) {
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const directory = process.env.PROMPT_596_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-596-docked-craft-panel-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-596-docked-craft-panel-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [], fulfilledReads: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  // The crew's open choice is labelled by its ship; the special-choice panel shares the CSS class, not the label.
  const PANEL = 'section.wolf-boarding-defence[aria-label="AEGIS boarding defence"]';
  const OFFER = /9 Security Teams can defend this ship: 4 aboard the AEGIS, 3 aboard the F\.S\. Philia, docked here and 2 aboard the P\.S\. Condor, docked here\./;
  const FRONT_LINE = /Teams kept aboard a docked craft stay out of the fight\. Losses at the Rosal Militia Leader’s front line fall on the AEGIS’s own teams first, then on the craft teams committed\./;
  const TRANSMISSION = '.turn-start-announcement__turn, .turn-start-announcement__message, .turn-start-announcement__survive';
  const UNREADABLE = /The craft records cannot be read right now, so only the AEGIS’s own Security Teams are offered\./;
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
    // #617 round 2: a deadline's time left keeps its number and unit ("9 min") on one line.
    for (const left of target.querySelectorAll('.deadline-time-left')) {
      const node = left.firstChild;
      const match = node?.nodeType === Node.TEXT_NODE ? /^\d+\s+min\b/.exec(node.data) : null;
      if (!match) continue;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, match[0].length);
      const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
      if (tops.size > 1) problems.push(`time left "${match[0].replace(/\s+/g, ' ')}" wraps between its number and unit`);
    }
    let minContrast = Infinity, minFontPx = Infinity, columnPx = Infinity;
    for (const element of target.querySelectorAll('p, li, span, strong')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      columnPx = Math.min(columnPx, Math.round(rect.width));
      if (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      const [l1, l2] = [luminance(parse(style.color)), luminance(background(element))].sort((a, b) => b - a);
      minContrast = Math.min(minContrast, (l1 + 0.05) / (l2 + 0.05));
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    const controls = target.querySelectorAll('a[href], button, input, select, textarea, [tabindex]').length;
    return { problems, splitWords, minContrast: Math.round(minContrast * 100) / 100, minFontPx, columnPx,
      fontFamily: getComputedStyle(target.querySelector('li, p, span') ?? target).fontFamily, controls,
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
    const f = await createPc07AuthenticatedSession('#596 docked-craft panel render', 13, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { 'executive-officer': browserMember('executive-officer', 'chromium'),
        admiral: browserMember('admiral', 'webkit') } });
    sessions.push(f);
    const eo = f.byRole('executive-officer');
    const admiral = f.byRole('admiral');
    const browserUids = new Map([[eo.localId, members['executive-officer']], [admiral.localId, members.admiral]]);
    const driver = createWolfAttackDriver(f, { call: async (actor, name, data) => browserUids.has(actor.localId)
      ? browserReply(await browserUids.get(actor.localId).callable(name, data)) : f.call(actor, name, data) });
    await members['executive-officer'].page.goto(`${app.url}/#/ships/aegis/roles/executive-officer`);
    await members.admiral.page.goto(`${app.url}/#/ships/aegis/roles/admiral`);
    await attackToLongRange(f, driver, eo);
    const real = (await driver.stateRef.get()).data();
    evidence.checks.realAttack = { attackId: real.attackId, currentStep: real.currentStep, turn: real.turn };

    // The browser's boarding view read, answered in the server's view shape for the projected turn and revision.
    const audienceRef = f.db.doc(`sessions/${f.sessionId}/wolfAttackAudience/current`);
    let scenario = 'docked-craft';
    const view = async (sessionId) => {
      const audience = (await audienceRef.get()).data() ?? {};
      return { type: 'wolf-boarding-defence-choice-view', sessionId, turn: audience.turn, revision: audience.revision,
        targetShipId: 'aegis', boardingParties: 5, availableSecurityTeams: 4, choiceStatus: 'pending',
        deadlineAt: new Date(Date.now() + 9 * 60_000).toISOString(),
        ...(scenario === 'docked-craft'
          ? { dockedCraftSecurityTeams: [{ shuttleId: 'philia', securityTeams: 3 }, { shuttleId: 'condor', securityTeams: 2 }] }
          : { craftSecurityTeamsUnavailable: true }) };
    };
    for (const member of Object.values(members)) {
      await member.page.route('**/getWolfBoardingDefenceChoice', async (route) => {
        const sessionId = JSON.parse(route.request().postData() ?? '{}')?.data?.sessionId;
        const result = await view(sessionId);
        evidence.fulfilledReads.push({ engine: member.engine, scenario, turn: result.turn, revision: result.revision });
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result }) });
      });
    }
    await driver.stateRef.update({ airspaceLocked: false, currentStep: 'boarding' });
    const projected = async (revision) => {
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const audience = (await audienceRef.get()).data();
        if (audience?.currentStep === 'boarding' && (revision === undefined || audience.revision === revision)) return audience;
        await delay(500);
      }
      return null;
    };
    check('memberViewAtBoarding', (await projected()) !== null);

    for (const [name, expected, absent] of [['docked-craft', [OFFER, FRONT_LINE], [UNREADABLE]],
      ['craft-records-unreadable', [UNREADABLE], [OFFER, FRONT_LINE]]]) {
      if (name !== scenario) {
        scenario = name;
        // A new revision makes each panel read its view again.
        const revision = (await driver.stateRef.get()).get('revision') + 1;
        await driver.stateRef.update({ revision });
        check(`memberViewRevision-${name}`, (await projected(revision)) !== null);
      }
      for (const [roleId, member] of Object.entries(members)) {
        const { page, engine } = member;
        const viewName = `crew-panel-${name}-${roleId}`;
        // The first AEGIS defence section on the page; how many are shown is checked below.
        const panel = page.locator(PANEL).first();
        const shown = await soonOnPage(async () => {
          const text = (await panel.innerText()).replace(/\s+/g, ' ');
          return expected.every((pattern) => pattern.test(text)) && absent.every((pattern) => !pattern.test(text));
        }, 90_000);
        if (!check(`${viewName}-${engine}`, shown, await page.locator(PANEL).allInnerTexts().catch(() => null))) {
          await page.screenshot({ path: join(directory, `missed-${viewName}-${engine}.png`) });
          continue;
        }
        // The app's own cycle transmission plays over the page on phones; each sweep waits for it to finish.
        check(`transmissionFinished-${name}-${roleId}-${engine}`, await soonOnPage(async () =>
          (await page.locator(TRANSMISSION).evaluateAll((lines) => lines
            .filter((line) => line.getClientRects().length > 0).length)) === 0, 90_000));
        const visiblePanels = await page.locator(PANEL).evaluateAll((sections) => sections
          .filter((section) => section.getClientRects().length > 0).length);
        check(`onePanelShown-${name}-${roleId}-${engine}`, visiblePanels === 1,
          { sections: await page.locator(PANEL).count(), visible: visiblePanels });
        const selects = panel.getByRole('combobox');
        const commit = panel.getByRole('button', { name: 'Commit defence' });
        if (name === 'docked-craft') {
          const labels = [/Security Teams committed from the AEGIS \(4 aboard\)/,
            /Security Teams committed from the F\.S\. Philia, docked here \(3 aboard\)/,
            /Security Teams committed from the P\.S\. Condor, docked here \(2 aboard\)/];
          const named = [];
          for (const label of labels) named.push(await panel.getByRole('combobox', { name: label }).count());
          check(`oneSelectPerHolder-${roleId}-${engine}`, (await selects.count()) === 3 && named.every((count) => count === 1),
            { selects: await selects.count(), named });
          // Commit stays disabled until every holder has a number; the harness never commits.
          await panel.getByRole('combobox', { name: labels[0] }).selectOption('2');
          await panel.getByRole('combobox', { name: labels[1] }).selectOption('1');
          const partial = await commit.isDisabled();
          await panel.getByRole('combobox', { name: labels[2] }).selectOption('0');
          check(`commitNeedsEveryHolder-${roleId}-${engine}`, partial && await commit.isEnabled(),
            { disabledWithTwoOfThree: partial });
        } else {
          check(`onlyShipSelect-${roleId}-${engine}`, (await selects.count()) === 1 &&
            (await panel.getByRole('combobox', { name: 'Security Teams committed' }).count()) === 1);
        }
        await sweep(page, { engine, view: viewName, selector: PANEL });
        check(`memberRouteBack-${name}-${roleId}-${engine}`,
          await page.getByRole('link', { name: /View ship consoles|Change role/ }).first().isVisible().catch(() => false));
      }
    }
    const wordSplits = evidence.views.filter(({ splitWords }) => splitWords.length)
      .map(({ view, engine, viewport, text, splitWords }) => ({ view, engine, viewport, text, splitWords }));
    check('noSplitWords', wordSplits.length === 0, wordSplits);
    evidence.browserErrors = Object.fromEntries(Object.entries(members).map(([roleId, member]) => [roleId, member.errors]));
    for (const member of Object.values(members)) await member.close();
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
