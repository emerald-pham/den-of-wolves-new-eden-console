#!/usr/bin/env node
// #596 (0.6.1 lane `596-attack-stalls-0601`) rendered check of the facilitator
// console's Wolf attack range views in the real app shell, in headless
// Chromium and WebKit, on this worktree's emulator row.
//
//   1. "Range waiting for an offline operator" at Long Range with an offline
//      Executive Officer: once the server releases their seat, the range goes
//      on without the AEGIS weapons (no Admiral takes over; risk review B1).
//   2. The "Short Range decisions" row of "Current attack choices" for a
//      support-only range that waits on two support holders (named, with their
//      craft and presence), not on automatic progress.
//   3. "Range held on a support record": a support choice record the server
//      cannot read holds the range.
//   0.6.2 lane `596-leave-0602` (the 0.6.1 review's N3, B4 and R2-N2):
//   4. the same section beside a missing Executive Officer's operator reason;
//   5. "Range held on the AEGIS maintenance record" at Long Range;
//   6. "Range held on a shared support role", naming two players who each hold
//      the Capybara Recycler role and the replacement-role remedy;
//   7. "Range held on a support state" for a Maliades state that does not read.
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for words
// split across lines, overflow, clipped text and text contrast, and
// screenshotted. Colours are read through scripts/render-contrast.mjs (#686), which
// composites translucent layers over the opaque ground and throws on any colour it
// cannot read, so the run fails rather than guesses.
//
// Evidence class: the real app shell against a real local emulator session.
// Two facilitators (Chromium, WebKit) join through the ordinary UI; the 13 table
// members are authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs),
// which take a real attack to Long Range. Disclosed shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the driver's Team Phase clock acceleration per Coordination opening;
//   3. each view's summary and the note beside it are injected into that real
//      attack document with the Admin SDK, with `airspaceLocked: false` so the
//      server's attack reconcile never rewrites them. The injected fields have
//      the shapes the 0.6.1 server writes (functions/src/index.ts,
//      `storedWolfDecisionSummary`); the support holders are two real table
//      members standing in for the Boa and Highwall holders;
//   4. viewport and text size change on a live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-596-attack-stalls-render.mjs`. WebKit uses
// PROMPT_596_WEBKIT_EXECUTABLE when set. Evidence: PROMPT_596_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { settleRenderCleanup } from './proof-teardown.mjs';
import { measureContrast } from './render-contrast.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-596-attack-stalls-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-596-attack-stalls-render' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const directory = process.env.PROMPT_596_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-596-attack-stalls-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-596-attack-stalls-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const WAIT = 'section[aria-label="Range waiting for an offline operator"]';
  const SUMMARY_ROW = 'section[aria-label="Current attack choices"] [role="group"][aria-label="Short Range decisions"]';
  const HELD = 'section[aria-label="Range held on a support record"]';
  const HELD_AEGIS = 'section[aria-label="Range held on the AEGIS maintenance record"]';
  const HELD_SHARED = 'section[aria-label="Range held on a shared support role"]';
  const HELD_STATE = 'section[aria-label="Range held on a support state"]';
  let app, browsers = {}, sessions = [];

  /**
   * Words split across lines (each word's text range must sit on one line),
   * overflow, page horizontal scroll and WCAG text contrast inside the section.
   */
  const inspect = (page, selector) => page.evaluate((selector) => {
    const target = document.querySelector(selector);
    if (!target) return { missing: true };
    // Each text element is sampled by the shared sampler that measureContrast installs, which reports
    // what its ground is made of; scripts/render-contrast.mjs reads and measures it in Node (#686).
    const contrastSamples = [];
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
    let minFontPx = Infinity, columnPx = Infinity;
    for (const element of target.querySelectorAll('p, li')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      columnPx = Math.min(columnPx, Math.round(rect.width));
      if (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      contrastSamples.push(globalThis.renderContrastSample(element));
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    const controls = target.querySelectorAll('a[href], button, input, select, textarea, [tabindex]').length;
    return { problems, splitWords, contrastSamples, minFontPx, columnPx,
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
        // A ground its background colours cannot give is read from pixels (review N10).
        const result = await measureContrast(page, () => inspect(page, selector));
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
    try {
      await member.page.getByRole('button', { name: 'GM joined' }).waitFor({ timeout: 30_000 });
    } catch (error) {
      // Record what the facilitator's page shows when the join control does not appear, then fail.
      await member.page.screenshot({ path: join(directory, `missed-gm-join-${engine}.png`) }).catch(() => {});
      evidence.notices.push({ step: 'gm-join', engine, url: member.page.url(),
        text: (await member.page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1500) });
      throw error;
    }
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


  const viewOn = async (view, selector, ready) => {
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      if (check(`${view}-shown-${engine}`, await soonOnPage(async () => ready(page)))) {
        await sweep(page, { engine, view, selector });
      } else {
        await page.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
      }
    }
    return evidence.views.find((entry) => entry.view === view)?.text ?? '';
  };
  let gms = {};

  try {
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ headless: true });
    browsers.webkit = await webkit.launch({ headless: true,
      ...(process.env.PROMPT_596_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_596_WEBKIT_EXECUTABLE } : {}) });

    const f = await createPc07AuthenticatedSession('#596 attack stalls render', 13, { keepAlive: true,
      serializeFixtureCalls: true });
    sessions.push(f);
    const driver = createWolfAttackDriver(f);
    const eo = f.byRole('executive-officer');
    const joinCode = (await f.session.get()).get('joinCode');
    gms = { chromium: await openFacilitator('chromium', joinCode, 'gm-chromium'),
      webkit: await openFacilitator('webkit', joinCode, 'gm-webkit') };
    await attackToLongRange(f, driver, eo);
    const nameOf = async (uid) => (await f.db.doc(`sessions/${f.sessionId}/players/${uid}`).get()).get('displayName');
    const eoName = await nameOf(eo.localId);
    const real = (await driver.stateRef.get()).data();
    const summary = real.decisionSummary;
    evidence.checks.realAttack = { attackId: real.attackId, currentStep: real.currentStep,
      battleSheetOperator: summary?.battleSheetOperator ?? null };

    // ---- 1. Long Range waits for the offline Executive Officer (item 4's copy). ----
    await driver.stateRef.update({
      airspaceLocked: false, currentStep: 'long-range',
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'long-range', status: 'pending', actors: [{ uid: eo.localId, connected: false }], actionCount: 1 } },
      decisionSummaryRangeReason: null,
    });
    const waitText = await viewOn('gm-eo-offline-wait', WAIT, async (page) => (await page.locator(WAIT).count()) > 0);
    check('waitNamesOperator', waitText.includes(`${eoName}, the Executive Officer, holds the AEGIS Battle Sheet and is offline.`),
      waitText);
    // 0.6.1 risk review B1: the lease sweep keeps the Executive Officer as the operator, so no Admiral takes over.
    check('waitSaysRangeGoesOnAfterSeatRelease', waitText.includes('If they do not reconnect, the server releases their ' +
      'seat within about a minute and the range goes on without the AEGIS weapons.') && !waitText.includes('Admiral'),
      waitText);

    // ---- 2. A support-only Short Range waits on two support holders (item 3). ----
    const boaHolder = f.byRole('dione-engineer');
    const highwallHolder = f.byRole('icebreaker-engineer');
    await driver.stateRef.update({
      currentStep: 'short-range',
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'short-range', status: 'pending', actors: [{ uid: eo.localId, connected: true }], actionCount: 0,
          reason: 'automatic-progress-pending' } },
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-choices-pending', holders: [
        { uid: boaHolder.localId, connected: false, sourceId: 'boa' },
        { uid: highwallHolder.localId, connected: true, sourceId: 'highwall' }] },
    });
    const rowText = await viewOn('gm-support-holders-row', SUMMARY_ROW, async (page) =>
      (await page.locator(SUMMARY_ROW).filter({ hasText: 'Waiting for support choices' }).count()) > 0);
    check('rowSaysWaitingForHolders', rowText.includes('Waiting for support choices from their holders') &&
      !rowText.includes('The server is committing legal progress'), rowText);
    check('rowNamesHolders', rowText.includes(`${(await nameOf(boaHolder.localId)).trim()} // Boa // Reconnect pending`) &&
      rowText.includes(`${(await nameOf(highwallHolder.localId)).trim()} // Highwall // Connected at last server update`), rowText);
    check('noOperatorWaitForHolders', await (async () => {
      for (const engine of ['chromium', 'webkit']) if ((await gms[engine].page.locator(WAIT).count()) > 0) return false;
      return true;
    })());

    // ---- 3. A support record the server cannot read holds Short Range (item 5). ----
    await driver.stateRef.update({
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-record-unreadable' },
    });
    const heldText = await viewOn('gm-support-record-held', HELD, async (page) => (await page.locator(HELD).count()) > 0);
    // The heading is uppercased by CSS, and innerText reports it so.
    check('heldSaysWhy', heldText.toLowerCase().includes('range held // short range') && heldText.includes('A support choice recorded for ' +
      'this range cannot be read, so the server cannot resolve the range and the attack stays here.') &&
      heldText.includes('No facilitator control in the app corrects this record.'), heldText);
    const rowHeld = await gms.chromium.page.locator(SUMMARY_ROW).innerText().catch(() => '');
    check('rowSaysHeld', rowHeld.includes('A support choice record for this range cannot be read // the range is held'), rowHeld);

    // ---- 4. The same held section beside a missing Executive Officer (0.6.1 review R2-N2, probe O1). ----
    await driver.stateRef.update({
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'short-range', status: 'pending', actors: [], actionCount: 1,
          reason: 'no-current-executive-officer' } },
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-record-unreadable' },
    });
    const heldBesideText = await viewOn('gm-support-record-held-no-eo', HELD, async (page) =>
      (await page.locator(HELD).count()) > 0 && (await page.locator(SUMMARY_ROW)
        .filter({ hasText: 'No Executive Officer at the current AEGIS command post' }).count()) > 0);
    check('heldShowsBesideOperatorReason', heldBesideText.includes('A support choice recorded for this range cannot be read'),
      heldBesideText);

    // ---- 5. An AEGIS maintenance record that does not read holds Long Range (N3, 596-A12). ----
    await driver.stateRef.update({
      currentStep: 'long-range',
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'long-range', status: 'pending', actors: [{ uid: eo.localId, connected: true }] } },
      decisionSummaryRangeReason: { range: 'long-range', reason: 'aegis-maintenance-unreadable' },
    });
    const aegisText = await viewOn('gm-aegis-maintenance-held', HELD_AEGIS, async (page) =>
      (await page.locator(HELD_AEGIS).count()) > 0);
    check('aegisHeldSaysWhy', aegisText.toLowerCase().includes('range held // long range') &&
      aegisText.includes('The AEGIS maintenance record cannot be read, or is dated after the current cycle, so the ' +
        'server cannot tell which AEGIS weapons are charged and the attack stays here.') &&
      aegisText.includes('No facilitator control in the app corrects this record.'), aegisText);

    // ---- 6. Two players hold the Capybara Recycler role (B4); two real table members stand in. ----
    const sharedA = f.byRole('dione-engineer');
    const sharedB = f.byRole('icebreaker-engineer');
    await driver.stateRef.update({
      currentStep: 'short-range',
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'short-range', status: 'pending', actors: [{ uid: eo.localId, connected: true }], actionCount: 0,
          reason: 'automatic-progress-pending' } },
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'capybara-recycler',
        holders: [{ uid: sharedA.localId, connected: true }, { uid: sharedB.localId, connected: false }] },
    });
    const sharedText = await viewOn('gm-shared-role-held', HELD_SHARED, async (page) =>
      (await page.locator(HELD_SHARED).count()) > 0);
    // 0.6.3 (596-A14): one holder is offline, so the section shows each holder's presence and says that Facilitator
    // replacement roles ends an offline holder's claim even with an out-of-date station record, so the facilitator
    // re-roles the offline holders first and never the connected one first. The whole section is matched exactly,
    // as shipped, so neither the 0.6.2 wait copy nor any other wording passes.
    const nameA = (await nameOf(sharedA.localId)).trim();
    const nameB = (await nameOf(sharedB.localId)).trim();
    const sharedExpected = `RANGE HELD // SHORT RANGE ${nameA} and ${nameB} each hold the Capybara Recycler role, so ` +
      'the server cannot tell whose support choice it is and the attack stays here. ' +
      `${nameA} // Connected at last server update ${nameB} // Reconnect pending ` +
      'Facilitator replacement roles ends the claim of a holder whose reconnect is pending, even when their station ' +
      'record is out of date. Record all but one holder removed there, starting with those whose reconnect is ' +
      'pending, then assign each a replacement role. The range then reads one holder. Do not give the connected ' +
      'holder a replacement role first: the range would still wait for a holder whose reconnect is pending.';
    check('sharedHeldNamesHolders', sharedText === sharedExpected, { expected: sharedExpected, rendered: sharedText });

    // ---- 7. A Maliades state that does not read holds Short Range (B4). ----
    await driver.stateRef.update({
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-state-unreadable', sourceId: 'maliades' },
    });
    const stateText = await viewOn('gm-support-state-held', HELD_STATE, async (page) =>
      (await page.locator(HELD_STATE).count()) > 0);
    check('stateHeldSaysWhy', stateText.includes('The Maliades state for this attack cannot be read, so the server ' +
      'cannot resolve the range and the attack stays here.'), stateText);
    const rowState = await gms.chromium.page.locator(SUMMARY_ROW).innerText().catch(() => '');
    check('rowSaysStateHeld', rowState.includes('A support state for this attack cannot be read // the range is held'), rowState);

    check('noSplitWords', evidence.views.every((view) => view.splitWords.length === 0),
      evidence.views.filter((view) => view.splitWords.length).map(({ view, engine, viewport, text, splitWords }) =>
        ({ view, engine, viewport, text, splitWords })));
    check('noControlsInViews', evidence.views.every((view) => view.controls === 0));
    // The facilitator console keeps its visible, keyboard-reachable way back to Roles.
    check('backToRolesVisible', await gms.chromium.page.getByRole('link', { name: 'Back to role selection' }).isVisible());
    evidence.browserErrors = { chromium: gms.chromium.errors, webkit: gms.webkit.errors };
    for (const member of [gms.chromium, gms.webkit]) await member.close();
    evidence.result = evidence.missedChecks.length ? 'missed-checks'
      : evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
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
    ], { log: console.log });
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems, missedChecks: evidence.missedChecks,
      checks: evidence.checks }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
