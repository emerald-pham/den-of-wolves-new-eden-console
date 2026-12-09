#!/usr/bin/env node
// #596 (range-wait review N3, re-check R-N3) rendered check of the GM console's
// Wolf attack range sections in the real app shell, in headless Chromium and
// WebKit, on this worktree's emulator row.
//
//   1. "Range waiting for an offline operator" for a support-only range: Short
//      Range has no AEGIS weapon to fire, the Highwall Cannon and Fighter Wing
//      Alpha committed hits with no fixed target, and the Executive Officer who
//      assigns them is offline.
//   2. "AEGIS weapons at each range" with a range where the weapons fired, one
//      where they passed, and one where they were unavailable (the longest line
//      the server writes).
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for words
// split across lines, overflow, clipped text and text contrast, and
// screenshotted.
//
// Evidence class: the real app shell against a real local emulator session.
// Two facilitators (Chromium, WebKit) join through the ordinary UI; the 13 table
// members are authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs),
// which take a real attack to Long Range. Disclosed shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the driver's Team Phase clock acceleration per Coordination opening;
//   3. the two range states are injected into that real attack document with
//      the Admin SDK, with `airspaceLocked: false` so the server's attack
//      reconcile (which returns early for an unlocked attack) never rewrites
//      them. Every other field is the server's own. The injected records have
//      the shapes the server writes (functions/src/index.ts);
//   4. viewport and text size change on a live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-596-gm-range-section-render.mjs`. WebKit uses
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

const script = 'node scripts/prompt-596-gm-range-section-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-596-gm-range-section-render' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const directory = process.env.PROMPT_596_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-596-gm-range-section-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-596-gm-range-section-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const WAIT = 'section[aria-label="Range waiting for an offline operator"]';
  const WEAPONS = 'section[aria-label="AEGIS weapons at each range"]';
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
    for (const element of target.querySelectorAll('p, li')) {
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

  try {
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ headless: true });
    browsers.webkit = await webkit.launch({ headless: true,
      ...(process.env.PROMPT_596_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_596_WEBKIT_EXECUTABLE } : {}) });

    const f = await createPc07AuthenticatedSession('#596 GM range sections render', 13, { keepAlive: true,
      serializeFixtureCalls: true });
    sessions.push(f);
    const driver = createWolfAttackDriver(f);
    const eo = f.byRole('executive-officer');
    const joinCode = (await f.session.get()).get('joinCode');
    const gms = { chromium: await openFacilitator('chromium', joinCode, 'gm-chromium'),
      webkit: await openFacilitator('webkit', joinCode, 'gm-webkit') };
    await attackToLongRange(f, driver, eo);
    const eoName = (await f.db.doc(`sessions/${f.sessionId}/players/${eo.localId}`).get()).get('displayName');
    const real = (await driver.stateRef.get()).data();
    const attackId = real.attackId;
    const summary = real.decisionSummary;
    evidence.checks.realAttack = { attackId, currentStep: real.currentStep, battleSheetOperator: summary?.battleSheetOperator ?? null };

    // ---- 1. A support-only Short Range waits for the offline Executive Officer. ----
    const used = (sourceId) => ({ type: 'wolf-range-support-action-choice', status: 'committed', sourceId,
      range: 'short-range', choice: 'used', turn: real.turn, attackId, revision: real.revision, actorUid: 'injected',
      actorRoleId: 'highwall-captain', requestId: randomUUID() });
    await driver.stateRef.update({
      airspaceLocked: false, currentStep: 'short-range',
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'short-range', status: 'pending', actors: [{ uid: eo.localId, connected: false }],
          actionCount: 0, reason: 'automatic-progress-pending' } },
      // The 0.5.97 server names the support-only wait beside the summary (#596 review S3).
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-targets-pending' },
      rangeSupportChoices: { 'short-range': { highwall: used('highwall') } },
      fighterRangeChoices: { 'short-range': { 'fighter-wing-alpha': { type: 'wolf-fighter-range-action-choice',
        status: 'committed', sourceId: 'fighter-wing-alpha', range: 'short-range', turn: real.turn, attackId,
        fighterIndexes: [0, 1] } } },
    });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`supportWaitShown-${engine}`, await soonOnPage(async () => (await page.locator(WAIT).count()) > 0))) {
        await sweep(page, { engine, view: 'gm-support-only-wait', selector: WAIT });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-support-only-wait-${engine}.png`) });
      }
    }
    const waitText = evidence.views.find((view) => view.view === 'gm-support-only-wait')?.text ?? '';
    check('supportWaitNamesOperator', waitText.includes(`${eoName}, the Executive Officer, holds the AEGIS Battle Sheet ` +
      'and is offline.'), waitText);
    check('supportWaitNamesSupport', waitText.includes('No AEGIS weapon fires at this range. The range waits for them ' +
      'to assign the hits of the Highwall Cannon and the Alpha Fighter Wing.'), waitText);
    check('supportWaitSaysWhatFollows', waitText.includes('An Admiral at the AEGIS console then assigns those hits; with ' +
      'none, the server assigns them and the range goes on.'), waitText);

    // ---- 2. The AEGIS weapons list: fired, passed and unavailable ranges. ----
    const lockedRoll = (actionId, sourceId, range, successes) => ({ actionId, sourceId, range,
      rolls: [], successes, damage: successes, damagePerHit: 1 });
    const unavailable = 'AEGIS Short Range weapons unavailable; the Executive Officer lost their fleet link before ' +
      'choosing them';
    await driver.stateRef.update({
      currentStep: 'boarding',
      decisionSummary: summary,
      decisionSummaryRangeReason: null,
      rangeDecisions: {
        'long-range': { status: 'committed', range: 'long-range', actorUid: eo.localId, actorRoleId: 'executive-officer',
          requestId: randomUUID(), actionIds: ['aegis-missile-launchers-long'], weaponActionIds: ['aegis-missile-launchers-long'],
          lock: { range: 'long-range', dice: [lockedRoll('aegis-missile-launchers-long', 'aegis-missile-launchers', 'long-range', 1)] } },
        'medium-range': { status: 'committed', range: 'medium-range', actorUid: eo.localId, actorRoleId: 'executive-officer',
          requestId: randomUUID(), actionIds: [], weaponActionIds: [], lock: { range: 'medium-range', dice: [] } },
      },
      memberResults: [...(real.memberResults ?? []),
        { status: 'committed', range: 'medium-range', sourceId: 'aegis-weapons', targetId: 'aegis', bearing: null,
          contactReference: 'AEGIS weapons', effect: 'AEGIS passed Medium Range weapons',
          outcome: { damage: 0, destroyed: false }, serverTime: new Date().toISOString() },
        { status: 'committed', range: 'short-range', sourceId: 'aegis-weapons', targetId: 'aegis', bearing: null,
          contactReference: 'AEGIS weapons', effect: unavailable, outcome: { damage: 0 }, serverTime: new Date().toISOString() }],
    });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      check(`supportWaitClears-${engine}`, await soonOnPage(async () => (await page.locator(WAIT).count()) === 0));
      if (check(`weaponsListShown-${engine}`, await soonOnPage(async () =>
        (await page.locator(WEAPONS).filter({ hasText: 'fired' }).count()) > 0))) {
        await sweep(page, { engine, view: 'gm-aegis-weapons-list', selector: WEAPONS });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-aegis-weapons-list-${engine}.png`) });
      }
    }
    const listText = evidence.views.find((view) => view.view === 'gm-aegis-weapons-list')?.text ?? '';
    check('listShowsEveryRange', listText.includes('Long range // AEGIS Long Range weapons fired; 1 hit') &&
      listText.includes('Medium range // AEGIS passed Medium Range weapons') &&
      listText.includes(`Short range // ${unavailable}`), listText);
    check('noSplitWords', evidence.views.every((view) => view.splitWords.length === 0),
      evidence.views.filter((view) => view.splitWords.length).map(({ view, engine, viewport, text, splitWords }) =>
        ({ view, engine, viewport, text, splitWords })));
    check('noControlsInSections', evidence.views.every((view) => view.controls === 0));
    evidence.browserErrors = { chromium: gms.chromium.errors, webkit: gms.webkit.errors };
    for (const member of [gms.chromium, gms.webkit]) await member.close();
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
