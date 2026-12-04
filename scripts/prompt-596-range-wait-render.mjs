#!/usr/bin/env node
// #596 (596-A1) rendered check in the real app shell, against a real Wolf
// attack on this worktree's emulator row, in headless Chromium and WebKit.
//
//   A. 12 players (the Admiral operates the Battle Sheet). At Long Range the
//      Admiral drops while holding the console: every facilitator browser shows
//      "Range waiting for an offline operator" with the replacement-role remedy.
//      The Chromium facilitator then follows that remedy in Facilitator
//      replacement roles (keyboard for the buttons): the section clears and the
//      range goes on without the AEGIS weapons.
//   B. 13 players (an Executive Officer). The EO drops while holding the
//      console: the Executive Officer copy shows. The EO reconnects, then
//      releases the console: the range goes on and the fleet's DRADIS shows
//      "the Executive Officer left the AEGIS console before choosing them" in
//      the opened (Zoom) DRADIS readings. A DRADIS never lists its own ship, so
//      the Wing Commander (Chromium), the Admiral (WebKit) and the facilitators
//      aboard AEGIS are checked too, and the Shepherd Scientist (WebKit) aboard
//      another ship of the group.
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for overflow,
// clipped text and text contrast, and screenshotted.
//
// Evidence class: normal authenticated local emulator gameplay. Facilitators
// and the two members are real browsers that join through the ordinary UI;
// every other actor is an authenticated HTTP actor on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs).
// Disclosed shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the driver's Team Phase clock acceleration per Coordination opening;
//   3. the Wing Commander member's driver commands go through its page's own SDK;
//   4. each operator is a real browser member whose backend link is cut
//      (Playwright routing); its real 45 s lease runs out and the compiled
//      production `expireStalePlayers` handler is run once, since the emulator
//      fires no schedule (scripts/pc10-3-expire-stale-players.mjs). The EO's
//      reconnect is the app's own, and its release is Settings > Release role;
//      the operators' attack commands go through their page's own SDK;
//   5. viewport and text size change on a live page (no per-size isMobile);
//      native selects are set with selectOption, buttons are pressed by keyboard;
//   6. attack state is read with the Admin SDK, read-only.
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
import { boundedTeardown } from './proof-teardown.mjs';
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
    views: [], checks: {}, problems: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const WAIT = 'section[aria-label="Range waiting for an offline operator"]';
  let app, browsers = {}, sessions = [];

  /** WCAG text contrast against the first opaque background behind each text element. */
  const inspect = (page, selector) => page.evaluate((selector) => {
    const target = document.querySelector(selector);
    if (!target) return { missing: true };
    const parse = (value) => (value.match(/[\d.]+/g) ?? []).map(Number);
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
    let minContrast = Infinity, minFontPx = Infinity;
    for (const element of target.querySelectorAll('p, dt, dd, span, strong, li, h2, h3')) {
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
    const controls = target.querySelectorAll('a[href], button, input, select, textarea, [tabindex]').length;
    return { problems, minContrast: Math.round(minContrast * 100) / 100, minFontPx, controls,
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
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, text.root);
        const target = page.locator(selector).first();
        try { await target.waitFor({ state: 'visible', timeout: 30_000 }); } catch (error) {
          evidence.diagnosis = await diagnose(page, `${view}-${engine}`); throw error;
        }
        await target.scrollIntoViewIfNeeded();
        await delay(300);
        const result = await inspect(page, selector);
        const file = `${view}-${engine}-${viewport.name}-${text.name}.png`;
        await target.screenshot({ path: join(directory, file) });
        // The view in place: the element with what surrounds it on screen.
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
    member.page.__console = [];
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
    await member.page.goto(`${app.url}/#/gm`);
    return member;
  };

  const browserReply = (reply) => reply.ok ? { status: 200, result: reply.result }
    : { status: 400, error: { status: String(reply.code ?? 'unknown').replace(/^functions\//, '').toUpperCase().replaceAll('-', '_'),
      message: reply.message } };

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

  /**
   * A genuine dropped connection: the member's browser loses the backend, its
   * real 45 s presence lease runs out, and the compiled production
   * `expireStalePlayers` handler runs once (the emulator fires no schedule).
   */
  const dropConnection = async (f, driver, member, actor) => {
    await member.partition();
    const playerRef = f.db.doc(`sessions/${f.sessionId}/players/${actor.localId}`);
    const lastSeen = (await playerRef.get()).get('lastSeenAt').toMillis();
    await delay(Math.max(0, lastSeen + 45_000 + 3_000 - Date.now()));
    const output = execFileSync('node', ['scripts/pc10-3-expire-stale-players.mjs', f.sessionId],
      { cwd: repository, encoding: 'utf8', env: process.env });
    const after = (await playerRef.get()).data();
    await driver.until((s) => s?.decisionSummary?.range?.actors?.length > 0 &&
      s.decisionSummary.range.actors.every((holder) => !holder.connected), 'the facilitator summary shows the operator offline');
    return { sweep: JSON.parse(output.trim().split('\n').at(-1)).handler, connected: after.connected,
      keptConsole: after.activeConsoleRoleId, currentStep: (await driver.stateRef.get()).get('currentStep') };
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
    if (process.env.PROMPT_596_ONLY !== 'B') {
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
    evidence.checks.admiralDrop = await dropConnection(a, aDriver, admiralA, admiral);
    for (const engine of ['chromium', 'webkit']) {
      await sweep(aGm[engine].page, { engine, view: 'gm-admiral-offline-wait', selector: WAIT });
    }
    const aText = evidence.views.find((view) => view.view === 'gm-admiral-offline-wait').text;
    assert.match(aText, /the Admiral, holds the AEGIS Battle Sheet and is offline/);
    assert.match(aText, /assign them a replacement role\. The range then goes on without the AEGIS weapons\./);
    evidence.checks.admiralWaitHasNoControls = evidence.views.filter((v) => v.view === 'gm-admiral-offline-wait')
      .every((v) => v.controls === 0);
    assert.equal((await aDriver.stateRef.get()).get('currentStep'), 'long-range', 'The range waits for the offline Admiral.');

    // The remedy the section names, in the Chromium facilitator's own replacement board.
    const page = aGm.chromium.page;
    const board = page.getByRole('region', { name: 'Facilitator replacement roles' });
    await board.scrollIntoViewIfNeeded();
    await page.locator('#replacement-target').selectOption(admiral.localId);
    await page.locator('#replacement-reason').selectOption('removed');
    await page.locator('#replacement-reason').focus();
    await page.keyboard.press('Tab');
    const record = board.getByRole('button', { name: 'Record eligibility', exact: true });
    evidence.checks.tabFromReasonReachesRecord = await record.evaluate((button) => document.activeElement === button);
    await page.keyboard.press('Enter');
    const status = board.locator('p[role="status"]');
    await status.filter({ hasText: /ELIGIBILITY (RECORDED|STALE|REJECTED)/ }).waitFor({ timeout: 30_000 });
    evidence.checks.eligibilityMessage = (await status.innerText()).trim();
    const assign = board.getByRole('button', { name: 'Assign replacement role', exact: true });
    await assign.and(page.locator(':enabled')).waitFor({ timeout: 30_000 });
    const roleOptions = await page.locator('#replacement-role option').evaluateAll((options) => options.map((o) => o.value));
    evidence.checks.replacementRoleChosen = roleOptions[0] ?? null;
    await page.locator('#replacement-role').focus();
    await page.keyboard.press('Tab');
    evidence.checks.tabFromRoleReachesAssign = await assign.evaluate((button) => document.activeElement === button);
    await page.keyboard.press('Enter');
    await status.filter({ hasText: /ASSIGNMENT|REPLACEMENT COMMITTED/ }).waitFor({ timeout: 30_000 });
    evidence.checks.assignmentMessage = (await status.innerText()).trim();
    const adminAfter = (await a.db.doc(`sessions/${a.sessionId}/players/${admiral.localId}`).get()).data();
    evidence.checks.admiralAfterRemedy = { replacementRoleId: adminAfter.replacementRoleId ?? null,
      replacementStatus: adminAfter.replacementStatus ?? null, activeConsoleRoleId: adminAfter.activeConsoleRoleId ?? null,
      connected: adminAfter.connected };
    if (/REJECTED/.test(evidence.checks.assignmentMessage)) {
      // What the server says, through the fixture facilitator's own callable, and the seat the lease expiry left.
      const retry = await a.call(a.gm, 'assignReplacementRole', { sessionId: a.sessionId, instanceId: a.instanceId,
        requestId: randomUUID(), targetUid: admiral.localId, replacementRoleId: evidence.checks.replacementRoleChosen,
        expectedRevision: 1, expectedSetupRevision: (await a.session.get()).get('setupRevision') });
      evidence.checks.remedyRefusal = { status: retry.status, message: retry.error?.message ?? null,
        seat: (await a.db.doc(`sessions/${a.sessionId}/seats/admiral`).get()).data() ?? null,
        currentStep: (await aDriver.stateRef.get()).get('currentStep') };
      await page.locator('section[aria-label="Facilitator replacement roles"]').screenshot({
        path: join(directory, 'gm-replacement-remedy-refused-chromium.png') }).catch(() => {});
    } else {
      await untilPage(page, 'Long Range goes on after the remedy', async () =>
        (await aDriver.stateRef.get()).data()?.rangeDecisions?.['long-range']?.status === 'unavailable', 60_000);
      for (const engine of ['chromium', 'webkit']) {
        await untilPage(aGm[engine].page, 'section cleared', async () => (await aGm[engine].page.locator(WAIT).count()) === 0);
      }
      const aState = (await aDriver.stateRef.get()).data();
      evidence.checks.remedy = { longRange: aState.rangeDecisions['long-range'], currentStep: aState.currentStep,
        line: (aState.memberResults ?? []).find((r) => r.sourceId === 'aegis-weapons' && r.range === 'long-range')?.effect ?? null };
    }
    // Session A ends here, so the one-session sweep helper can run for session B.
    for (const member of [admiralA, aGm.chromium, aGm.webkit]) await member.close();
    await a.cleanup();
    sessions.splice(sessions.indexOf(a), 1);
    }

    // ---- B. An Executive Officer drops, returns and releases the console. ----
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
    evidence.checks.eoDrop = await dropConnection(b, bDriver, eoB, eo);
    for (const engine of ['chromium', 'webkit']) {
      await sweep(bGm[engine].page, { engine, view: 'gm-eo-offline-wait', selector: WAIT });
    }
    const bText = evidence.views.find((view) => view.view === 'gm-eo-offline-wait').text;
    assert.match(bText, /the Executive Officer, holds the AEGIS Battle Sheet and is offline/);
    assert.match(bText, /An Admiral seated aboard AEGIS then takes the Battle Sheet; with none, the range goes on without the AEGIS weapons\./);

    // The EO's own browser finds the backend again and the app reconnects on its own.
    await eoB.heal();
    await untilPage(eoB.page, 'the EO reconnects', async () => (await bDriver.stateRef.get()).data()?.decisionSummary?.range?.actors
      ?.some((actor) => actor.connected) === true, 180_000);
    for (const engine of ['chromium', 'webkit']) {
      await untilPage(bGm[engine].page, 'section cleared on reconnect', async () => (await bGm[engine].page.locator(WAIT).count()) === 0);
    }
    evidence.checks.reconnectClearsSection = true;
    assert.equal((await bDriver.stateRef.get()).get('currentStep'), 'long-range', 'The returning EO still holds the range.');
    // The EO steps away from the Battle Sheet with the app's own Settings > Release role.
    await eoB.page.getByRole('button', { name: /settings/i }).first().click();
    await eoB.page.getByRole('button', { name: 'Release role', exact: true }).click();
    await bDriver.until((s) => s?.rangeDecisions?.['long-range']?.status === 'unavailable', 'Long Range goes on after the release');
    const bState = (await bDriver.stateRef.get()).data();
    const line = (bState.memberResults ?? []).find((r) => r.sourceId === 'aegis-weapons' && r.range === 'long-range')?.effect;
    assert.equal(line, 'AEGIS Long Range weapons unavailable; the Executive Officer left the AEGIS console before choosing them');
    evidence.checks.releaseLine = line;

    // The fleet's line, wherever it renders: the DRADIS readings, which the compact
    // plot hides, so each page opens the DRADIS with its own Zoom control first.
    const lineItem = '.ship-plot[data-expanded="true"] .wolf-attack-dradis__result:has-text("left the AEGIS console before choosing them")';
    const readout = '.ship-plot[data-expanded="true"] .wolf-attack-dradis';
    for (const [engine, member, view] of [['chromium', wing, 'member-wing-commander'], ['webkit', admiralB, 'member-admiral'],
      ['webkit', scientist, 'member-shepherd-scientist'], ['chromium', bGm.chromium, 'gm'], ['webkit', bGm.webkit, 'gm']]) {
      const zoom = member.page.getByRole('button', { name: 'Zoom into DRADIS panel' }).first();
      evidence.checks[`dradisZoom-${view}-${engine}`] = await zoom.count() > 0;
      if (await zoom.count()) { await zoom.scrollIntoViewIfNeeded(); await zoom.focus(); await member.page.keyboard.press('Enter'); }
      const found = await (async () => { try {
        await untilPage(member.page, `${view} line`, async () => await member.page.locator(lineItem).first().isVisible().catch(() => false), 60_000);
        return true; } catch { return false; } })();
      evidence.checks[`fleetLine-${view}-${engine}`] = found;
      if (!found) continue;
      await sweep(member.page, { engine, view: `fleet-line-${view}`, selector: readout });
      await member.page.locator(lineItem).first().scrollIntoViewIfNeeded();
      await member.page.locator(lineItem).first().screenshot({ path: join(directory, `fleet-line-${view}-${engine}-item.png`) });
      evidence.checks[`fleetLineText-${view}-${engine}`] = (await member.page.locator(lineItem).first().innerText()).replace(/\s+/g, ' ');
      const close = member.page.getByRole('button', { name: 'Close DRADIS' }).first();
      if (await close.count()) await close.click();
    }
    // The Wolf attack status panel's list (members' console): what it shows for the same result.
    for (const [engine, member, view] of [['chromium', wing, 'member-wing-commander'], ['webkit', admiralB, 'member-admiral']]) {
      const status = member.page.locator('section[aria-label="Wolf attack status"]');
      if (await status.count()) {
        evidence.checks[`statusPanel-${view}-${engine}`] = (await status.first().innerText()).replace(/\s+/g, ' ').slice(0, 800);
        await sweep(member.page, { engine, view: `status-panel-${view}`, selector: 'section[aria-label="Wolf attack status"]' });
      }
    }
    evidence.browserErrors = Object.fromEntries([...Object.entries(bGm)]
      .map(([engine, m]) => [`b-gm-${engine}`, m.errors])
      .concat([['eo', eoB.errors], ['wing', wing.errors], ['admiralB', admiralB.errors], ['scientist', scientist.errors]]));
    evidence.result = evidence.problems.length ? 'rendered-problems' : 'pass';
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
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    evidence.teardown = await boundedTeardown([
      { name: 'chromium.close', timeoutMs: 30_000, run: () => browsers.chromium?.close() },
      { name: 'webkit.close', timeoutMs: 30_000, run: () => browsers.webkit?.close() },
      ...sessions.map((s, i) => ({ name: `session ${i} cleanup`, timeoutMs: 60_000, run: () => s.cleanup() })),
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
    ], { log: console.log });
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems, checks: evidence.checks }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
