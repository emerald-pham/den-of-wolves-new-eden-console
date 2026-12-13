#!/usr/bin/env node
// #596 (596-A1, 596-A2) rendered check in the real app shell, against a real
// Wolf attack on this worktree's emulator row, in headless Chromium and WebKit.
//
//   A. 12 players (the Admiral operates the Battle Sheet). At Long Range the
//      Admiral's browser loses its fleet link while holding the console and its
//      45 s lease runs out. Before the presence sweep, every facilitator browser
//      shows "Range waiting for an offline operator", which offers no remedy the
//      server would refuse. The sweep opens the seat: the range goes on without
//      the AEGIS weapons, the section clears, the facilitators read "the Admiral
//      lost their fleet link before choosing them" in "AEGIS weapons at each
//      range", and the Admiral reads it in their own attack status on return.
//   B. 13 players (an Executive Officer). The EO drops while holding the
//      console: the Executive Officer copy shows. The EO reconnects before the
//      sweep (the section clears), then releases the console: the range goes on,
//      and "the Executive Officer left the AEGIS console before choosing them"
//      shows in the attack status of the AEGIS crew (Wing Commander, Chromium;
//      Admiral, WebKit), in both facilitators' "AEGIS weapons at each range",
//      and in the opened DRADIS of a member aboard another ship (Shepherd
//      Scientist, WebKit; a DRADIS never lists its own ship).
//
//   C. 13 players, 596-A3 (PROMPT_596_ONLY=C runs it alone). The EO locks Long
//      Range dice and loses their fleet link: before the presence sweep both
//      facilitators read "Range held for an absent operator", which now says the
//      release opens if they stay offline; after the sweep "Range release" opens
//      and the Chromium facilitator releases the range. The EO's browser comes
//      back at boarding. If AEGIS is boarded with locked defence dice (the
//      Wolf targeting dice decide; up to three attacks are tried, never seeded),
//      both facilitators read "Boarding waiting for the AEGIS reroll" while the
//      EO is at the Battle Sheet, after Settings > Release role, and offline;
//      after the sweep the reroll is recorded unavailable and the attack resolves.
//      Both facilitators then read "AEGIS boarding reroll unavailable; the
//      Executive Officer lost their fleet link before choosing it" in "Boarding
//      choices lost to a lapse", and the EO reads it in their own attack status
//      once their browser finds the backend again (#596 review S3).
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for overflow,
// clipped text and text contrast, and screenshotted.
//
// Evidence class: normal authenticated local emulator gameplay. Facilitators
// and the members are real browsers that join through the ordinary UI; every
// other actor is an authenticated HTTP actor on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs).
// Disclosed shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the driver's Team Phase clock acceleration per Coordination opening;
//   3. the browser members' driver commands go through their page's own SDK;
//   4. each operator is a real browser member whose backend link is cut
//      (Playwright routing) until its real 45 s lease runs out. The facilitator
//      summary is refreshed by an ordinary table action, the HTTP Quellon
//      Explorer releasing and reopening their own console. The emulator fires
//      no schedule, so the compiled production `expireStalePlayers` handler is
//      run once where the sweep is wanted (scripts/pc10-3-expire-stale-players.mjs).
//      Reconnects are the app's own; the EO's release is Settings > Release role;
//   5. viewport and text size change on a live page (no per-size isMobile);
//   6. attack state is read with the Admin SDK, read-only.
//
// Every expected reading is a named check; a missed one is recorded and the
// run goes on, so one run reports all of them.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-596-range-wait-render.mjs`. WebKit uses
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
import { dismissOpenAlerts, readUnlessCovered, sweepProblems } from './render-alerts.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/prompt-596-range-wait-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-596-range-wait-render' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const directory = process.env.PROMPT_596_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-596-range-wait-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-596-range-wait-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], observations: [], alertsDismissed: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const WAIT = 'section[aria-label="Range waiting for an offline operator"]';
  const WEAPONS = 'section[aria-label="AEGIS weapons at each range"]';
  const STATUS = 'section[aria-label="Wolf attack status"]';
  const HELD = 'section[aria-label="Range held for an absent operator"]';
  const RELEASE = 'section[aria-label="Range release"]';
  const REROLL = 'section[aria-label="Boarding waiting for the AEGIS reroll"]';
  const LAPSED = 'section[aria-label="Boarding choices lost to a lapse"]';
  const LAPSE_LINE = 'AEGIS boarding reroll unavailable; the Executive Officer lost their fleet link before choosing it';
  const HELD_SWEEP = 'If they stay offline, the server releases their seat within about a minute, and Release range ' +
    'then opens here.';
  const REROLL_SWEEP = 'If they stay offline, the server releases their seat within about a minute, records the AEGIS ' +
    'reroll unavailable, and boarding goes on.';
  const only = process.env.PROMPT_596_ONLY;
  const WAIT_COPY = 'The range waits while the server still holds their seat, so a short drop never costs the fleet ' +
    'its AEGIS weapons. If they do not reconnect, the server releases their seat within about a minute and the range ' +
    'goes on without the AEGIS weapons. The fleet, and the operator when they return, read why.';
  let app, browsers = {}, sessions = [];

  /** WCAG text contrast against the layers behind each text element, measured by scripts/render-contrast.mjs. */
  const inspect = (page, selector) => page.evaluate((selector) => {
    const target = document.querySelector(selector);
    if (!target) return { missing: true };
    // Each text element is sampled by the shared sampler that measureContrast installs, which reports
    // what its ground is made of; scripts/render-contrast.mjs reads and measures it in Node (#686).
    const contrastSamples = [];
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
      // The outermost elements that reach past the viewport, so the source is named.
      const wide = [...document.querySelectorAll('body *')].filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.right > innerWidth + 1 && !(element.parentElement?.getBoundingClientRect().right > innerWidth + 1);
      }).slice(0, 5).map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}` +
        `${element.getAttribute('aria-label') ? `[${element.getAttribute('aria-label')}]` : ''} right ${Math.round(element.getBoundingClientRect().right)}`);
      problems.push(`wider than the viewport: ${wide.join('; ') || 'none found'}`);
    }
    const box = target.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`${selector} spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    let minFontPx = Infinity;
    for (const element of target.querySelectorAll('p, dt, dd, span, strong, li, h2, h3')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || !element.textContent.trim()) continue;
      if (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
      const style = getComputedStyle(element);
      contrastSamples.push(globalThis.renderContrastSample(element));
      minFontPx = Math.min(minFontPx, parseFloat(style.fontSize));
    }
    const controls = target.querySelectorAll('a[href], button, input, select, textarea, [tabindex]').length;
    return { problems, contrastSamples, minFontPx, controls,
      text: target.innerText.replace(/\s+/g, ' ').trim() };
  }, selector);

  /** On a missing view: the raw attack document, the facilitator page's console, and its Wolf sections. */
  const diagnose = async (page, label) => {
    const f = sessions.at(-1);
    const raw = (await f.db.doc(`sessions/${f.sessionId}/wolfAttackState/current`).get()).data();
    await writeFile(join(directory, `diagnosis-${label}-raw-attack.json`), `${JSON.stringify(raw, (key, value) =>
      value && typeof value === 'object' && typeof value.toDate === 'function' ? { __timestamp: value.toDate().toISOString() } : value,
    2)}\n`);
    const sections = await Promise.race([page.evaluate(() => [...document.querySelectorAll('section[aria-label]')]
      .map((s) => s.getAttribute('aria-label')).filter((name) => /wolf|range|attack|choice/i.test(name))), delay(5000).then(() => 'timeout')]);
    await page.locator('section[aria-label="Private Wolf attack preparation"]').first().screenshot({
      path: join(directory, `diagnosis-${label}-wolf-preparation.png`), timeout: 10_000 }).catch(() => {});
    return { hash: page.url(), sections, console: (page.__console ?? []).slice(-40) };
  };

  /** Every viewport and text size: screenshot the element, check layout and contrast. */
  const sweep = async (page, { engine, view, selector }) => {
    // A facilitator page that left the GM console is recorded, with its errors, and returned to it.
    if (view.startsWith('gm-') && !page.url().includes('#/gm')) {
      const member = page.__member;
      const seen = member ? await member.observe().catch((error) => ({ observeError: String(error) })) : null;
      const f = sessions.at(-1);
      const uid = seen?.uid;
      evidence.observations.push({ view, engine, leftGmConsoleFor: page.url(), console: (page.__console ?? []).slice(-20),
        store: seen, pageErrors: member?.errors.slice(-10), callables: member?.callableResponses.slice(-12),
        player: uid ? (await f.db.doc(`sessions/${f.sessionId}/players/${uid}`).get()).data() ?? null : null,
        gmInstances: uid ? (await f.db.collection(`sessions/${f.sessionId}/gmInstances`).where('uid', '==', uid).get())
          .docs.map((d) => ({ id: d.id, ...d.data() })) : null });
      await page.screenshot({ path: join(directory, `observed-${view}-${engine}-left-gm.png`) });
      await page.goto(page.url().replace(/#.*$/, '#/gm'));
    }
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, text.root);
        const at = { view, engine, viewport: viewport.name, text: text.name };
        // #596 F2 (0.6.4): the GM survivor-threshold alert can open over a facilitator view. On a GM view it
        // is dismissed through its own Dismiss control, as a facilitator would, and each dismissal is
        // recorded and printed with the result. No other view dismisses anything.
        if (view.startsWith('gm-')) {
          const dismissed = await dismissOpenAlerts(page);
          if (dismissed.length) evidence.alertsDismissed.push({ ...at, alerts: dismissed });
        }
        const target = page.locator(selector).first();
        try { await target.waitFor({ state: 'visible', timeout: 30_000 }); } catch (error) {
          evidence.diagnosis = await diagnose(page, `${view}-${engine}`); throw error;
        }
        await target.scrollIntoViewIfNeeded();
        await delay(300);
        // A target still under an open alertdialog fails the view; it is never read. A ground its background
        // colours cannot give is read from pixels (review N10).
        const file = `${view}-${engine}-${viewport.name}-${text.name}.png`;
        const reading = await readUnlessCovered(page, selector, () => measureContrast(page, () => inspect(page, selector)));
        if (reading.covered.length) {
          await page.screenshot({ path: join(directory, file.replace('.png', '-covered.png')) });
          evidence.problems.push({ ...at, problems: [`${selector} is under the open alertdialog ${reading.covered.join(', ')}`] });
          continue;
        }
        const { result } = reading;
        await target.screenshot({ path: join(directory, file) });
        // The view in place: the element with what surrounds it on screen.
        await page.screenshot({ path: join(directory, file.replace('.png', '-context.png')) });
        evidence.views.push({ ...at, file, ...result });
        const problems = sweepProblems(result, selector);
        if (problems.length) evidence.problems.push({ ...at, problems });
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  /** A browser facilitator: ordinary join, the app's own local GM control, then Join as GM. */
  const openFacilitator = async (engine, joinCode, label) => {
    const member = await openReconnectMember(browsers[engine], { uiUrl: app.url, label });
    member.page.__console = [];
    member.page.__member = member;
    member.page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) {
      member.page.__console.push(`${message.type()}: ${message.text().slice(0, 400)}`); } });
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

  const browserReply = (reply) => reply.ok ? { status: 200, result: reply.result }
    : { status: 400, error: { status: String(reply.code ?? 'unknown').replace(/^functions\//, '').toUpperCase().replaceAll('-', '_'),
      message: reply.message } };

  /** One ordinary answer to a boarding special choice (as scripts/wolf-attack-driver.mjs answers it). */
  const boardingAnswer = (choice) => {
    if (choice.kind === 'commander') return { kind: 'commander', targetShipId: choice.targets[0]?.targetShipId ?? null };
    if (choice.kind === 'relocation') return { kind: 'relocation', craftId: choice.craftId, targetShipId: null,
      expectedControlRevision: choice.controlRevision };
    if (choice.kind === 'militia') return { kind: 'militia', targetShipId: choice.targetShipId, militiaDoubleTeams: false,
      militiaFrontLineDice: 0 };
    if (choice.kind === 'reroll') return { kind: 'reroll', source: choice.source, targetShipId: choice.targetShipId, dieIndexes: [] };
    return { kind: 'commander-ruling', targetShipId: choice.targetShipId,
      rulingText: 'For this attack, treat the unresolved Commander consequence as contained.' };
  };

  /** The battlesheet-admiral recipe (scripts/test-pc10-7-battlesheet-admiral.emulator.mjs) up to Long Range. */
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
    // The launch hosts' current maintenance, by their engineers at this table.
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

  /** A genuine drop: the member's browser loses the backend until its real 45 s presence lease runs out. */
  const loseLink = async (f, member, actor) => {
    await member.partition();
    const playerRef = f.db.doc(`sessions/${f.sessionId}/players/${actor.localId}`);
    const lastSeen = (await playerRef.get()).get('lastSeenAt').toMillis();
    await delay(Math.max(0, lastSeen + 45_000 + 3_000 - Date.now()));
  };

  /** An ordinary table action that refreshes the facilitator summary: the Quellon Explorer releases or reopens their console. */
  const tableAction = (f, driver, reopen) => driver.command(f.byRole('quellon-explorer'), 'refreshPresence',
    { activeConsoleRoleId: reopen ? 'quellon-explorer' : null });

  /** Table actions (the Quellon Explorer releasing, then reopening, their console) until the summary shows the operator offline. */
  const summaryShowsOffline = async (f, driver, who) => {
    const offline = (s) => s?.decisionSummary?.range?.actors?.length > 0 &&
      s.decisionSummary.range.actors.every((holder) => !holder.connected);
    let reopen = false;
    for (const deadline = Date.now() + 120_000; Date.now() < deadline;) {
      await tableAction(f, driver, reopen); reopen = !reopen;
      await delay(5_000);
      if (offline((await driver.stateRef.get()).data())) {
        if (reopen) await tableAction(f, driver, true);
        return;
      }
    }
    throw new Error(`the facilitator summary never showed the ${who} offline`);
  };

  /** The compiled production presence sweep, once (the emulator fires no schedule). */
  const presenceSweep = (f) => JSON.parse(execFileSync('node', ['scripts/pc10-3-expire-stale-players.mjs', f.sessionId],
    { cwd: repository, encoding: 'utf8', env: process.env }).trim().split('\n').at(-1)).handler;

  const check = (name, ok, detail) => {
    evidence.checks[name] = ok ? true : { missed: true, ...(detail === undefined ? {} : { detail }) };
    if (!ok) evidence.missedChecks.push(name);
    return ok;
  };

  /** Wait for a reading on a page; a reading that never comes is a missed check, not a stop. */
  const soonOnPage = async (page, ready, timeout = 90_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await ready().catch(() => false)) return true; await delay(500); }
    return false;
  };

  const untilPage = async (page, description, ready, timeout = 90_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await ready()) return; await delay(500); }
    throw new Error(`${description} did not appear (${page.url()})`);
  };

  try {
    app = await startEmulatorApp();
    browsers.chromium = await chromium.launch({ headless: true });
    browsers.webkit = await webkit.launch({ headless: true,
      ...(process.env.PROMPT_596_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_596_WEBKIT_EXECUTABLE } : {}) });

    // ---- A. The Admiral operates the Battle Sheet and drops at Long Range. ----
    // PROMPT_596_ONLY=B runs scenario B alone (A's evidence from an earlier run).
    if (!only || only === 'A') {
    let admiralA;
    const a = await createPc07AuthenticatedSession('#596 render A (Admiral operator)', 12, { keepAlive: true,
      serializeFixtureCalls: true,
      joinBrowserPlayers: { admiral: async (code) => {
        admiralA = await openReconnectMember(browsers.chromium, { uiUrl: app.url, label: 'admiral-a-chromium' });
        return admiralA.join(code); } } });
    sessions.push(a);
    const aDriver = createWolfAttackDriver(a, { call: async (actor, name, data) => actor.localId === admiralA.uid
      ? browserReply(await admiralA.callable(name, data)) : a.call(actor, name, data) });
    const admiral = a.byRole('admiral');
    admiralA.uid = admiral.localId;
    await admiralA.page.goto(`${app.url}/#/ships/aegis/roles/admiral`);
    const aJoin = (await a.session.get()).get('joinCode');
    const aGm = { chromium: await openFacilitator('chromium', aJoin, 'gm-a-chromium'),
      webkit: await openFacilitator('webkit', aJoin, 'gm-a-webkit') };
    await attackToLongRange(a, aDriver, admiral);
    await loseLink(a, admiralA, admiral);
    await summaryShowsOffline(a, aDriver, 'Admiral');
    evidence.checks.admiralBeforeSweep = { seat: (await a.db.doc(`sessions/${a.sessionId}/seats/admiral`).get()).data()?.status,
      currentStep: (await aDriver.stateRef.get()).get('currentStep') };
    for (const engine of ['chromium', 'webkit']) {
      await sweep(aGm[engine].page, { engine, view: 'gm-admiral-offline-wait', selector: WAIT });
    }
    const aText = evidence.views.find((view) => view.view === 'gm-admiral-offline-wait').text;
    check('admiralWaitNamesOperator', aText.includes('the Admiral, holds the AEGIS Battle Sheet and is offline'), aText);
    check('admiralWaitSaysRangeGoesOnAfterSeatRelease', aText.includes(WAIT_COPY), aText);
    check('admiralWaitOffersNoRefusedRemedy', !/replacement|removed/i.test(aText), aText);
    check('admiralWaitHasNoControls', evidence.views.filter((v) => v.view === 'gm-admiral-offline-wait')
      .every((v) => v.controls === 0));

    // The presence sweep opens the seat: the range goes on without the AEGIS weapons.
    evidence.checks.admiralSweep = presenceSweep(a);
    const wentOn = await soonOnPage(aGm.chromium.page, async () =>
      (await aDriver.stateRef.get()).data()?.rangeDecisions?.['long-range']?.status === 'unavailable', 60_000);
    const aState = (await aDriver.stateRef.get()).data();
    const lapsedLine = 'AEGIS Long Range weapons unavailable; the Admiral lost their fleet link before choosing them';
    check('rangeGoesOnAfterLapse', wentOn, { longRange: aState.rangeDecisions?.['long-range'] ?? null,
      currentStep: aState.currentStep, seat: (await a.db.doc(`sessions/${a.sessionId}/seats/admiral`).get()).data()?.status });
    check('lapsedLineRecorded', (aState.memberResults ?? []).some((r) => r.sourceId === 'aegis-weapons' &&
      r.range === 'long-range' && r.effect === lapsedLine),
      (aState.memberResults ?? []).filter((r) => r.sourceId === 'aegis-weapons').map((r) => r.effect));
    for (const engine of ['chromium', 'webkit']) {
      const gmPage = aGm[engine].page;
      check(`admiralWaitClears-${engine}`, await soonOnPage(gmPage, async () => (await gmPage.locator(WAIT).count()) === 0, 60_000));
      const shown = await soonOnPage(gmPage, async () =>
        (await gmPage.locator(WEAPONS).filter({ hasText: lapsedLine }).count()) > 0, 30_000);
      if (check(`gmReadsLapsedLine-${engine}`, shown)) {
        await sweep(gmPage, { engine, view: 'gm-aegis-weapons-lapsed', selector: WEAPONS });
      } else {
        await gmPage.screenshot({ path: join(directory, `missed-gm-aegis-weapons-lapsed-${engine}.png`) });
      }
    }
    // The Admiral's browser finds the backend again; the app resumes on its own.
    await admiralA.heal();
    const back = await soonOnPage(admiralA.page, async () =>
      (await a.db.doc(`sessions/${a.sessionId}/players/${admiral.localId}`).get()).get('connected') === true, 180_000);
    check('admiralReconnects', back);
    const statusShown = await soonOnPage(admiralA.page, async () =>
      (await admiralA.page.locator(STATUS).filter({ hasText: lapsedLine }).count()) > 0, 60_000);
    if (check('returningAdmiralReadsWhy-chromium', statusShown,
      await admiralA.page.locator(STATUS).first().innerText().catch(() => null))) {
      await sweep(admiralA.page, { engine: 'chromium', view: 'status-returning-admiral', selector: STATUS });
    } else {
      await admiralA.page.screenshot({ path: join(directory, 'missed-status-returning-admiral-chromium.png') });
    }
    // Session A ends here, so the one-session sweep helper can run for session B.
    for (const member of [admiralA, aGm.chromium, aGm.webkit]) await member.close();
    await a.cleanup();
    sessions.splice(sessions.indexOf(a), 1);
    }

    // ---- B. An Executive Officer drops, returns and releases the console. ----
    if (!only || only === 'B') {
    let wing, admiralB, eoB, scientist;
    const b = await createPc07AuthenticatedSession('#596 render B (Executive Officer operator)', 13, { keepAlive: true,
      serializeFixtureCalls: true,
      joinBrowserPlayers: {
        'executive-officer': async (code) => { eoB = await openReconnectMember(browsers.chromium, { uiUrl: app.url, label: 'eo-chromium' }); return eoB.join(code); },
        'wing-commander': async (code) => { wing = await openReconnectMember(browsers.chromium, { uiUrl: app.url, label: 'wing-chromium' }); return wing.join(code); },
        admiral: async (code) => { admiralB = await openReconnectMember(browsers.webkit, { uiUrl: app.url, label: 'admiral-webkit' }); return admiralB.join(code); },
        // A member aboard another ship: a DRADIS never lists its own ship, so the AEGIS row shows off AEGIS.
        'shepherd-scientist': async (code) => { scientist = await openReconnectMember(browsers.webkit, { uiUrl: app.url, label: 'scientist-webkit' }); return scientist.join(code); },
      } });
    sessions.push(b);
    const eo = b.byRole('executive-officer');
    const members = new Map([[eo.localId, eoB], [b.byRole('wing-commander').localId, wing], [b.byRole('admiral').localId, admiralB],
      [b.byRole('shepherd-scientist').localId, scientist]]);
    const bDriver = createWolfAttackDriver(b, { call: async (actor, name, data) => {
      const member = members.get(actor.localId);
      return member ? browserReply(await member.callable(name, data)) : b.call(actor, name, data);
    } });
    await eoB.page.goto(`${app.url}/#/ships/aegis/roles/executive-officer`);
    await wing.page.goto(`${app.url}/#/ships/aegis/roles/wing-commander`);
    await admiralB.page.goto(`${app.url}/#/ships/aegis/roles/admiral`);
    await scientist.page.goto(`${app.url}/#/ships/shepherd/roles/shepherd-scientist`);
    const bJoin = (await b.session.get()).get('joinCode');
    const bGm = { chromium: await openFacilitator('chromium', bJoin, 'gm-b-chromium'),
      webkit: await openFacilitator('webkit', bJoin, 'gm-b-webkit') };
    await attackToLongRange(b, bDriver, eo);
    await loseLink(b, eoB, eo);
    await summaryShowsOffline(b, bDriver, 'EO');
    for (const engine of ['chromium', 'webkit']) {
      await sweep(bGm[engine].page, { engine, view: 'gm-eo-offline-wait', selector: WAIT });
    }
    const bText = evidence.views.find((view) => view.view === 'gm-eo-offline-wait').text;
    check('eoWaitNamesOperator', bText.includes('the Executive Officer, holds the AEGIS Battle Sheet and is offline'), bText);
    check('eoWaitSaysRangeGoesOnAfterSeatRelease', bText.includes(WAIT_COPY), bText);
    check('eoWaitOffersNoRefusedRemedy', !/replacement|removed/i.test(bText), bText);

    // The EO's own browser finds the backend again before the sweep; the app reconnects on its own.
    await eoB.heal();
    // The summary refreshes on table actions; the Quellon Explorer reopens and releases their console until it does.
    let reopen = true;
    await untilPage(eoB.page, 'the EO reconnects', async () => {
      await tableAction(b, bDriver, reopen); reopen = !reopen; await delay(5_000);
      return (await bDriver.stateRef.get()).data()?.decisionSummary?.range?.actors?.some((actor) => actor.connected) === true;
    }, 180_000);
    for (const engine of ['chromium', 'webkit']) {
      check(`reconnectClearsSection-${engine}`, await soonOnPage(bGm[engine].page,
        async () => (await bGm[engine].page.locator(WAIT).count()) === 0, 60_000));
    }
    assert.equal((await bDriver.stateRef.get()).get('currentStep'), 'long-range', 'The returning EO still holds the range.');
    // The EO steps away from the Battle Sheet with the app's own Settings > Release role.
    await eoB.page.getByRole('button', { name: /settings/i }).first().click();
    await eoB.page.getByRole('button', { name: 'Release role', exact: true }).click();
    await bDriver.until((s) => s?.rangeDecisions?.['long-range']?.status === 'unavailable', 'Long Range goes on after the release');
    const bState = (await bDriver.stateRef.get()).data();
    const line = 'AEGIS Long Range weapons unavailable; the Executive Officer left the AEGIS console before choosing them';
    check('releaseLineRecorded', (bState.memberResults ?? []).some((r) => r.sourceId === 'aegis-weapons' &&
      r.range === 'long-range' && r.effect === line));

    // The AEGIS crew's own attack status, and the facilitators' AEGIS weapons list.
    for (const [engine, member, view, selector] of [['chromium', wing, 'status-wing-commander', STATUS],
      ['webkit', admiralB, 'status-admiral', STATUS], ['chromium', bGm.chromium, 'gm-aegis-weapons-release', WEAPONS],
      ['webkit', bGm.webkit, 'gm-aegis-weapons-release', WEAPONS]]) {
      const shown = await soonOnPage(member.page, async () =>
        (await member.page.locator(selector).filter({ hasText: line }).count()) > 0, 60_000);
      if (check(`${view}-reads-line-${engine}`, shown,
        await member.page.locator(selector).first().innerText().catch(() => null))) {
        await sweep(member.page, { engine, view, selector });
      } else {
        await member.page.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
      }
    }
    // A member aboard another ship reads it in the opened DRADIS (a DRADIS never lists its own ship).
    const lineItem = `.ship-plot[data-expanded="true"] .wolf-attack-dradis__result:has-text("${line.split('; ')[1]}")`;
    const zoom = scientist.page.getByRole('button', { name: 'Zoom into DRADIS panel' }).first();
    if (await zoom.count()) { await zoom.scrollIntoViewIfNeeded(); await zoom.focus(); await scientist.page.keyboard.press('Enter'); }
    if (check('dradis-shepherd-scientist-reads-line-webkit', await soonOnPage(scientist.page,
      async () => await scientist.page.locator(lineItem).first().isVisible(), 60_000))) {
      await sweep(scientist.page, { engine: 'webkit', view: 'fleet-line-member-shepherd-scientist',
        selector: '.ship-plot[data-expanded="true"] .wolf-attack-dradis' });
    }
    evidence.browserErrors = Object.fromEntries([...Object.entries(bGm)]
      .map(([engine, m]) => [`b-gm-${engine}`, m.errors])
      .concat([['eo', eoB.errors], ['wing', wing.errors], ['admiralB', admiralB.errors], ['scientist', scientist.errors]]));
    for (const member of [eoB, wing, admiralB, scientist, bGm.chromium, bGm.webkit]) await member.close();
    await b.cleanup();
    sessions.splice(sessions.indexOf(b), 1);
    }

    // ---- C. 596-A3: locked dice, then the boarding AEGIS reroll, after a lapse. ----
    if (!only || only === 'C') {
      evidence.attemptsC = [];
      let heldSeen = false, rerollSeen = false;
      for (let attempt = 1; attempt <= Number(process.env.PROMPT_596_C_ATTEMPTS ?? 3) && !rerollSeen; attempt++) {
        const record = { attempt };
        evidence.attemptsC.push(record);
        let eoC;
        const c = await createPc07AuthenticatedSession(`#596 render C attempt ${attempt}`, 13, { keepAlive: true,
          serializeFixtureCalls: true,
          joinBrowserPlayers: { 'executive-officer': async (code) => {
            eoC = await openReconnectMember(browsers.chromium, { uiUrl: app.url, label: `eo-c${attempt}-chromium` });
            return eoC.join(code); } } });
        sessions.push(c);
        const eo = c.byRole('executive-officer');
        const cDriver = createWolfAttackDriver(c, { call: async (actor, name, data) => actor.localId === eo.localId
          ? browserReply(await eoC.callable(name, data)) : c.call(actor, name, data) });
        await eoC.page.goto(`${app.url}/#/ships/aegis/roles/executive-officer`);
        const cJoin = (await c.session.get()).get('joinCode');
        const cGm = { chromium: await openFacilitator('chromium', cJoin, `gm-c${attempt}-chromium`),
          webkit: await openFacilitator('webkit', cJoin, `gm-c${attempt}-webkit`) };
        await attackToLongRange(c, cDriver, eo);
        // The EO locks every offered Long Range action at the Battle Sheet.
        const offered = await cDriver.command(eo, 'getWolfRangeActionChoice', {});
        const lock = await cDriver.command(eo, 'commitWolfRangeActionChoice', { requestId: randomUUID(), expectedTurn: 2,
          expectedRevision: offered.revision, range: 'long-range', actionIds: offered.eligibleActions.map((a) => a.actionId) });
        record.longRangeLock = lock.choiceStatus;
        await loseLink(c, eoC, eo);
        if (lock.choiceStatus === 'targets-required') {
          await summaryShowsOffline(c, cDriver, 'EO lock holder');
          for (const engine of ['chromium', 'webkit']) {
            await sweep(cGm[engine].page, { engine, view: 'gm-lock-holder-offline', selector: HELD });
          }
          const heldText = evidence.views.filter((v) => v.view === 'gm-lock-holder-offline').at(-1).text;
          check('heldSaysReleaseOpensAfterSweep', heldText.includes(HELD_SWEEP), heldText);
          check('heldNamesOfflineHolder', heldText.includes('the Executive Officer, holds these locked dice and is offline'), heldText);
          evidence.checks.lockHolderSweep = presenceSweep(c);
          for (const engine of ['chromium', 'webkit']) {
            const gmPage = cGm[engine].page;
            check(`heldClearsAfterSweep-${engine}`, await soonOnPage(gmPage, async () => (await gmPage.locator(HELD).count()) === 0, 60_000));
            if (check(`releaseOpensAfterSweep-${engine}`, await soonOnPage(gmPage,
              async () => (await gmPage.locator(RELEASE).count()) > 0, 60_000))) {
              await sweep(gmPage, { engine, view: 'gm-lock-holder-lapsed-release', selector: RELEASE });
            }
          }
          await cGm.chromium.page.locator(RELEASE).getByRole('button', { name: 'Release range' }).click();
          check('releaseCommitsAfterLapse', await soonOnPage(cGm.chromium.page, async () =>
            (await cDriver.stateRef.get()).get('currentStep') !== 'long-range', 60_000));
          heldSeen = true;
        } else {
          // No dice to assign: the lock committed at once. The lapse then lets the later ranges go on.
          evidence.checks.lockHolderSweep = presenceSweep(c);
        }
        await cDriver.until((s) => s?.currentStep === 'boarding' || s?.status === 'resolved', 'boarding after the lapse');
        // The EO's browser finds the backend again; the app resumes and reclaims the seat (#597).
        await eoC.heal();
        const back = await soonOnPage(eoC.page, async () =>
          (await c.db.doc(`sessions/${c.sessionId}/seats/executive-officer`).get()).get('holderUid') === eo.localId &&
          (await c.db.doc(`sessions/${c.sessionId}/players/${eo.localId}`).get()).get('connected') === true, 180_000);
        record.eoReclaimedSeat = back;
        // Boarding: every defence and every special choice but the AEGIS reroll, by the other actors,
        // until the AEGIS reroll is the choice boarding waits for (or, with `untilResolved`, to the end).
        const others = c.players.filter((p) => p.localId !== eo.localId);
        const boardOthers = async (untilResolved) => {
        for (const deadline = Date.now() + 240_000; Date.now() < deadline;) {
          const state = (await cDriver.stateRef.get()).data();
          if (state.status === 'resolved') return false;
          const aegisDice = (state.boardingLockedDefence ?? []).find((e) => e.target === 'aegis')?.lockedRolls?.length ?? 0;
          if (!untilResolved && aegisDice > 0 && !state.boardingRerollChoices?.aegis) {
            record.aegisLockedDice = aegisDice; return true;
          }
          let answered = false;
          for (const actor of [c.gm, ...others]) {
            const reply = await c.call(actor, 'getWolfBoardingSpecialChoice', { sessionId: c.sessionId,
              ...(actor === c.gm ? { instanceId: c.instanceId } : {}) });
            if (reply.status !== 200 || reply.result.type !== 'wolf-boarding-special-choice-view') continue;
            const choice = reply.result.choice;
            if (choice.kind === 'reroll' && choice.source === 'aegis') continue;
            await cDriver.command(actor, 'commitWolfBoardingSpecialChoice', { requestId: randomUUID(),
              expectedTurn: reply.result.turn, expectedRevision: reply.result.revision, choice: boardingAnswer(choice),
              ...(choice.kind === 'commander-ruling' ? { instanceId: c.instanceId } : {}) });
            answered = true; break;
          }
          if (answered) continue;
          const pending = state.decisionSummary?.boarding?.targets?.find((t) => t.status === 'pending' &&
            !state.boardingDefenceChoices?.[t.targetShipId]);
          const crew = pending && others.find((p) => pending.actors.some((a) => a.uid === p.localId));
          if (crew) {
            const view = await cDriver.command(crew, 'getWolfBoardingDefenceChoice', {});
            if (view.choiceStatus === 'pending') {
              await cDriver.command(crew, 'commitWolfBoardingDefenceChoice', { requestId: randomUUID(), expectedTurn: 2,
                expectedRevision: view.revision, targetShipId: view.targetShipId,
                securityTeams: Math.min(2, view.availableSecurityTeams) });
              continue;
            }
          }
          await delay(500);
        }
        return false;
        };
        const atReroll = await boardOthers(false);
        record.reachedAegisReroll = atReroll;
        if (atReroll && back) {
          rerollSeen = true;
          const views = [
            ['gm-reroll-choosing', 'choosing at the Battle Sheet', async () => {}],
            ['gm-reroll-away', 'away from the Battle Sheet', async () => {
              await eoC.page.getByRole('button', { name: /settings/i }).first().click();
              await eoC.page.getByRole('button', { name: 'Release role', exact: true }).click();
            }],
            ['gm-reroll-offline', 'offline', async () => { await loseLink(c, eoC, eo); }],
          ];
          for (const [view, presence, act] of views) {
            await act();
            for (const engine of ['chromium', 'webkit']) {
              const gmPage = cGm[engine].page;
              const shown = await soonOnPage(gmPage, async () => (await gmPage.locator(REROLL)
                .filter({ hasText: `and is ${presence}.` }).count()) > 0, 90_000);
              if (check(`${view}-${engine}`, shown, await gmPage.locator(REROLL).first().innerText().catch(() => null))) {
                await sweep(gmPage, { engine, view, selector: REROLL });
              } else {
                await gmPage.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
              }
            }
          }
          const offlineText = evidence.views.filter((v) => v.view === 'gm-reroll-offline').at(-1)?.text ?? '';
          check('rerollOfflineSaysSweepResolves', offlineText.includes(REROLL_SWEEP), offlineText);
          const rerollSeatRef = c.db.doc(`sessions/${c.sessionId}/seats/executive-officer`);
          const rerollEoRef = c.db.doc(`sessions/${c.sessionId}/players/${eo.localId}`);
          const rerollDiagnosis = async () => {
            const [seat, player, attack] = await Promise.all([rerollSeatRef.get(), rerollEoRef.get(), cDriver.stateRef.get()]);
            const pick = (data, keys) => Object.fromEntries(keys.map((key) => [key, data?.[key] ?? null]));
            return { seat: pick(seat.data(), ['status', 'holderUid']),
              eo: { ...pick(player.data(), ['connected', 'role', 'seatId', 'assignedRoleId', 'activeConsoleRoleId',
                'replacementRoleId']), lastSeenAt: player.get('lastSeenAt')?.toMillis?.() ?? null, at: Date.now() },
              attack: { ...pick(attack.data(), ['status', 'currentStep', 'revision']),
                rerollChoices: Object.keys(attack.get('boardingRerollChoices') ?? {}) } };
          };
          evidence.checks.rerollBeforeSweep = await rerollDiagnosis();
          evidence.checks.rerollSweep = presenceSweep(c);
          await delay(5_000);
          evidence.checks.rerollAfterSweep = await rerollDiagnosis();
          for (const engine of ['chromium', 'webkit']) {
            check(`rerollWaitClears-${engine}`, await soonOnPage(cGm[engine].page,
              async () => (await cGm[engine].page.locator(REROLL).count()) === 0, 60_000));
          }
          // Any later boarding choice (a Pallas reroll, a facilitator ruling) is answered as at the table.
          await boardOthers(true);
          const resolved = await soonOnPage(cGm.chromium.page, async () =>
            (await cDriver.stateRef.get()).get('status') === 'resolved', 60_000);
          const audit = (await c.db.doc(`sessions/${c.sessionId}/wolfAttackState/current/audit/wolf-finalized-2`).get()).data();
          check('rerollRecordedUnavailableAfterSweep', resolved &&
            audit?.boardingRerollAvailability?.aegis?.status === 'unavailable',
            { availability: audit?.boardingRerollAvailability ?? null, status: (await cDriver.stateRef.get()).get('status') });
          // #596 review S3: the table reads the reroll lost to the lapse, in the GM console and the member view.
          for (const engine of ['chromium', 'webkit']) {
            const gmPage = cGm[engine].page;
            if (check(`lapseLineOnGmConsole-${engine}`, await soonOnPage(gmPage, async () => (await gmPage.locator(LAPSED)
              .filter({ hasText: LAPSE_LINE }).count()) > 0, 60_000),
            await gmPage.locator(LAPSED).first().innerText().catch(() => null))) {
              await sweep(gmPage, { engine, view: 'gm-boarding-lapse-line', selector: LAPSED });
            } else {
              await gmPage.screenshot({ path: join(directory, `missed-gm-boarding-lapse-line-${engine}.png`) });
            }
          }
          await eoC.heal();
          await eoC.page.goto(`${app.url}/#/ships/aegis/roles/executive-officer`);
          if (check('lapseLineOnMemberAttackStatus-chromium', await soonOnPage(eoC.page, async () =>
            (await eoC.page.locator(STATUS).filter({ hasText: LAPSE_LINE }).count()) > 0, 120_000),
          await eoC.page.locator(STATUS).first().innerText().catch(() => null))) {
            await sweep(eoC.page, { engine: 'chromium', view: 'member-boarding-lapse-line', selector: STATUS });
            // The member route keeps its visible link back to the ship's role list.
            const back = eoC.page.getByRole('link', { name: /View ship consoles|Change role/ }).first();
            check('memberRouteBackToRoles', await back.isVisible().catch(() => false));
          } else {
            await eoC.page.screenshot({ path: join(directory, 'missed-member-boarding-lapse-line-chromium.png') });
          }
        }
        evidence.browserErrors = { ...(evidence.browserErrors ?? {}), [`c${attempt}-eo`]: eoC.errors,
          [`c${attempt}-gm-chromium`]: cGm.chromium.errors, [`c${attempt}-gm-webkit`]: cGm.webkit.errors };
        for (const member of [eoC, cGm.chromium, cGm.webkit]) await member.close();
        await c.cleanup();
        sessions.splice(sessions.indexOf(c), 1);
      }
      check('lockedDiceHoldRendered', heldSeen);
      check('aegisRerollWaitRendered', rerollSeen);
    }
    evidence.result = evidence.missedChecks.length ? 'missed-checks'
      : evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
    const last = sessions.at(-1);
    if (last) {
      const state = (await last.db.doc(`sessions/${last.sessionId}/wolfAttackState/current`).get().catch(() => null))?.data();
      evidence.heldAt = { status: state?.status ?? null, currentStep: state?.currentStep ?? null,
        summaryRange: state?.decisionSummary?.range ?? null, rangeDecisions: state?.rangeDecisions ?? null };
    }
  } finally {
    evidence.heartbeatFailures = sessions.map((s) => s.heartbeatFailures);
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
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems, checks: evidence.checks,
      alertsDismissed: evidence.alertsDismissed }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
