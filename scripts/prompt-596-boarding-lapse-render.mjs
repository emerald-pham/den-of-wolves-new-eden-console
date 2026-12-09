#!/usr/bin/env node
// #596 (596-A3, boarding-lapse lane) rendered check in the real app shell, in
// headless Chromium and WebKit, on this worktree's emulator row.
//
//   1. "Current attack choices" for a support-only Short Range: no AEGIS weapon
//      fires, the Highwall Cannon and Fighter Wing Alpha committed hits, and the
//      summary row reads "Support weapons need targets from the Battle Sheet
//      operator" (the server's `support-targets-pending` reason, stored beside the
//      summary in `decisionSummaryRangeReason`). Once the
//      `ticket/596-gm-range-section` lane merges, its range-wait list sits beside
//      this row for the same state, so a reviewer can compare the two.
//   2. The lines of choices lost to a lapse: "Targeting // choices lost to a
//      lapse" (the Wolf Commander's targeting rerolls) and "Boarding // choices
//      lost to a lapse" (the Commander lead, a Pallas relocation, the Militia
//      dice, a crew-less defence and the AEGIS reroll) on both facilitator
//      consoles, and the same lines in the attack status of a member in each
//      engine (the Executive Officer in Chromium, the Admiral in WebKit), with
//      each member route's visible link back to the ship's role list.
//   0. (#617) At the real Long Range: the Executive Officer's "Wolf range
//      actions" deadline line and each facilitator's declaration line read the
//      deadline as a clock time, not an ISO instant, with whole words.
//   0b. (#617 follow-up 1) At the same Long Range, with reduced motion emulated:
//      the EO's range deadline line, both members' attack status headline and
//      each facilitator's own "Attack deadline" line show the time left in words,
//      outside every live region and with no animation or transition.
//   3. (#617) The same members' attack status once the attack resolves: the
//      "N remaining hostile ships // N returning next attack" line and the
//      resolution and committed times keep whole words.
//
// Each view is checked at narrow phone (320x740), wide desktop (1440x900) and
// short landscape (844x390), each at default and 200% root text, for words
// split across lines, overflow, clipped text and text contrast, and
// screenshotted.
//
// Evidence class: the real app shell against a real local emulator session.
// Two facilitators and two members join through the ordinary UI; the other
// table members are authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs, scripts/wolf-attack-driver.mjs),
// which take a real attack to Long Range. Disclosed shortcuts:
//   1. the local GM access grant (dev-only), through the app's own control;
//   2. the driver's Team Phase clock acceleration per Coordination opening;
//   3. the support-only range and the lapse lines are injected into that real
//      attack document with the Admin SDK, with `airspaceLocked: false` so the
//      server's attack reconcile never rewrites them; the member projection is
//      the server's own trigger. The injected records have the shapes the
//      server writes (functions/src/index.ts); the server paths themselves are
//      proven by the Functions tests and scenario C of
//      scripts/prompt-596-range-wait-render.mjs;
//   4. viewport and text size change on a live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-596-boarding-lapse-render.mjs`. WebKit uses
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

const script = 'node scripts/prompt-596-boarding-lapse-render.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-596-boarding-lapse-render' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const directory = process.env.PROMPT_596_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-596-boarding-lapse-render');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-596-boarding-lapse-render', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    views: [], checks: {}, problems: [], missedChecks: [], notices: [] };
  const VIEWPORTS = [
    { name: 'narrow-phone', width: 320, height: 740 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short-landscape', width: 844, height: 390 },
  ];
  const TEXT = [{ name: 'default', root: '' }, { name: '200pct', root: '32px' }];
  const CHOICES = 'section[aria-label="Current attack choices"]';
  const TARGETING_LOST = 'section[aria-label="Targeting choices lost to a lapse"]';
  const BOARDING_LOST = 'section[aria-label="Boarding choices lost to a lapse"]';
  const STATUS = 'section[aria-label="Wolf attack status"]';
  const SUPPORT_REASON = 'Support weapons need targets from the Battle Sheet operator';
  const LINES = {
    rerolls: 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them',
    commander: 'Wolf Commander did not lead the boarding; the Commander lost their fleet link before choosing',
    relocation: 'Pallas stayed docked; its holder lost their fleet link before choosing a relocation',
    militia: 'Rosal Militia Leader dice unused; the Militia Leader lost their fleet link before choosing them',
    defence: 'All 4 available Security Teams defended; the crew aboard lost their fleet link before choosing',
    warheads: 'Enriched Warheads unused; the Executive Officer lost their fleet link before choosing them',
    commandAndControl: 'Command and Control unused; the Executive Officer lost their fleet link before choosing it',
    aegis: 'AEGIS boarding reroll unavailable; the Executive Officer lost their fleet link before choosing it',
  };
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
    // #530: a target that is itself a text element (the facilitator's declaration-deadline line is one
    // `p` with no child elements) is measured too, not only its descendants.
    const TEXT_ELEMENTS = 'p, li, span, strong';
    for (const element of [...(target.matches(TEXT_ELEMENTS) ? [target] : []), ...target.querySelectorAll(TEXT_ELEMENTS)]) {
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
        // #530: a view whose text took no contrast reading was not measured, so it cannot pass.
        if (!Number.isFinite(result.minContrast)) evidence.problems.push({ view, engine, viewport: viewport.name,
          text: text.name, problems: ['no text contrast reading'] });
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
    const f = await createPc07AuthenticatedSession('#596 boarding-lapse render', 13, { keepAlive: true,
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
    const joinCode = (await f.session.get()).get('joinCode');
    const gms = { chromium: await openFacilitator('chromium', joinCode, 'gm-chromium'),
      webkit: await openFacilitator('webkit', joinCode, 'gm-webkit') };
    await attackToLongRange(f, driver, eo);
    const real = (await driver.stateRef.get()).data();
    const attackId = real.attackId;
    const summary = real.decisionSummary;
    evidence.checks.realAttack = { attackId, currentStep: real.currentStep, battleSheetOperator: summary?.battleSheetOperator ?? null };

    // ---- 0. #617: the attack deadline reads as a clock time where the EO and both facilitators read it. ----
    // The EO's own "Wolf range actions" deadline line at the real Long Range, and each facilitator's
    // declaration line in "Private Wolf attack preparation" (tagged for the sweep; the tag is harness-only).
    const clockTime = /\b\d{1,2}[:.]\d{2}[:.]\d{2}\b/;
    const isoInstant = /\d{4}-\d{2}-\d{2}T\d{2}:/;
    const rangeDeadline = 'section[aria-label="Wolf range actions"] .wolf-range-action__deadline';
    const eoPage = members['executive-officer'].page;
    if (check('eoRangeDeadlineClock-chromium', await soonOnPage(async () => {
      const text = await eoPage.locator(rangeDeadline).innerText();
      return clockTime.test(text) && !isoInstant.test(text);
    }), await eoPage.locator(rangeDeadline).innerText().catch(() => null))) {
      await sweep(eoPage, { engine: 'chromium', view: 'member-range-deadline-executive-officer', selector: rangeDeadline });
    } else {
      await eoPage.screenshot({ path: join(directory, 'missed-member-range-deadline-executive-officer-chromium.png') });
    }
    const DECLARATION = '[data-sweep-617="declaration"]';
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      const tagged = await soonOnPage(() => page.evaluate(({ clock, iso }) => {
        const line = [...document.querySelectorAll('section[aria-label="Private Wolf attack preparation"] p')]
          .find((element) => element.textContent.startsWith('Declaration // committed'));
        if (!line || !new RegExp(clock).test(line.textContent) || new RegExp(iso).test(line.textContent)) return false;
        line.setAttribute('data-sweep-617', 'declaration');
        return true;
      }, { clock: clockTime.source, iso: isoInstant.source }));
      if (check(`gmDeclarationDeadlineClock-${engine}`, tagged, await page.locator('section[aria-label="Private Wolf attack preparation"]')
        .innerText().then((text) => text.match(/Declaration \/\/[^\n]*/)?.[0] ?? null).catch(() => null))) {
        await sweep(page, { engine, view: 'gm-declaration-deadline', selector: DECLARATION });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-declaration-deadline-${engine}.png`) });
      }
    }

    // ---- 0b. #617 follow-up 1: each attack deadline also says how long is left, in words. ----
    // The EO's range deadline line, both members' attack status headline (EO in Chromium, Admiral in
    // WebKit) and each facilitator's own "Attack deadline" line, swept with reduced motion emulated.
    // The time left must sit outside every live region and carry no animation or transition.
    const timeLeft = String.raw`// (\d+ min left|under a minute left|deadline reached, awaiting the server|(emergency|session|cycle briefing) hold)$`;
    const timeLeftLines = [
      { name: 'eoRangeDeadlineTimeLeft-chromium', page: eoPage, engine: 'chromium', view: 'member-range-time-left-executive-officer',
        find: { within: 'section[aria-label="Wolf range actions"]', startsWith: 'Attack deadline' } },
      { name: 'eoStatusDeadlineTimeLeft-chromium', page: eoPage, engine: 'chromium', view: 'member-status-time-left-executive-officer',
        find: { within: STATUS, startsWith: 'Current deadline' } },
      { name: 'admiralStatusDeadlineTimeLeft-webkit', page: members.admiral.page, engine: 'webkit', view: 'member-status-time-left-admiral',
        find: { within: STATUS, startsWith: 'Current deadline' } },
      ...['chromium', 'webkit'].map((engine) => ({ name: `gmDeadlineTimeLeft-${engine}`, page: gms[engine].page, engine,
        view: 'gm-attack-time-left', find: { within: 'section[aria-label="Private Wolf attack preparation"]', startsWith: 'Attack deadline' } })),
    ];
    for (const line of timeLeftLines) {
      await line.page.emulateMedia({ reducedMotion: 'reduce' });
      const tag = `time-left-${line.name}`;
      let reading = null;
      const found = await soonOnPage(async () => {
        reading = await line.page.evaluate(({ find, pattern, tag }) => {
          const element = [...document.querySelectorAll(`${find.within} p`)]
            .find((candidate) => candidate.textContent.trim().startsWith(find.startsWith));
          const left = element?.querySelector('.deadline-time-left');
          if (!element || !left) return { text: element?.textContent.replace(/\s+/g, ' ').trim() ?? null };
          element.setAttribute('data-sweep-617', tag);
          const style = getComputedStyle(left);
          return { text: element.textContent.replace(/\s+/g, ' ').trim(), matches: new RegExp(pattern).test(element.textContent.replace(/\s+/g, ' ').trim()),
            insideLiveRegion: left.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"], [role="timer"]') !== null,
            reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
            animationName: style.animationName, transitionDuration: style.transitionDuration };
        }, { find: line.find, pattern: timeLeft, tag });
        return reading?.matches === true;
      });
      evidence.checks[`${line.name}-reading`] = reading;
      const quiet = found && reading.insideLiveRegion === false && reading.reducedMotion === true &&
        reading.animationName === 'none' &&
        // The app's reduced-motion profile shortens transitions to 0.01 ms rather than removing them.
        reading.transitionDuration.split(',').every((value) => parseFloat(value) <= 0.00001);
      if (check(line.name, found && quiet, reading)) {
        await sweep(line.page, { engine: line.engine, view: line.view, selector: `[data-sweep-617="${tag}"]` });
      } else {
        await line.page.screenshot({ path: join(directory, `missed-${line.view}-${line.engine}.png`) });
      }
      await line.page.emulateMedia({ reducedMotion: 'no-preference' });
    }

    // ---- 1. A support-only Short Range waits for the operator to aim the support weapons. ----
    const used = (sourceId) => ({ type: 'wolf-range-support-action-choice', status: 'committed', sourceId,
      range: 'short-range', choice: 'used', turn: real.turn, attackId, revision: real.revision, actorUid: 'injected',
      actorRoleId: 'highwall-captain', requestId: randomUUID() });
    await driver.stateRef.update({
      airspaceLocked: false, currentStep: 'short-range',
      decisionSummary: { ...summary, battleSheetOperator: 'executive-officer',
        range: { range: 'short-range', status: 'pending', actors: [{ uid: eo.localId, connected: true }],
          actionCount: 0, reason: 'automatic-progress-pending' } },
      // The shape the server stores: the support wait beside the summary, where older GM tabs ignore it.
      decisionSummaryRangeReason: { range: 'short-range', reason: 'support-targets-pending' },
      rangeSupportChoices: { 'short-range': { highwall: used('highwall') } },
      fighterRangeChoices: { 'short-range': { 'fighter-wing-alpha': { type: 'wolf-fighter-range-action-choice',
        status: 'committed', sourceId: 'fighter-wing-alpha', range: 'short-range', turn: real.turn, attackId,
        fighterIndexes: [0, 1] } } },
    });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      const row = page.locator(CHOICES).getByRole('group', { name: 'Short Range decisions' });
      if (check(`supportReasonShown-${engine}`, await soonOnPage(async () =>
        (await row.filter({ hasText: SUPPORT_REASON }).count()) > 0), await row.innerText().catch(() => null))) {
        await sweep(page, { engine, view: 'gm-support-targets-pending', selector: CHOICES });
      } else {
        await page.screenshot({ path: join(directory, `missed-gm-support-targets-pending-${engine}.png`) });
      }
    }
    check('supportReasonNotAutomaticProgress', evidence.views.filter((v) => v.view === 'gm-support-targets-pending')
      .every((v) => !v.text.includes('The server is committing legal progress')));

    // ---- 2. The choices lost to a lapse, at boarding. ----
    const now = new Date().toISOString();
    const line = (range, sourceId, targetId, contactReference, effect) => ({ status: 'committed', range, sourceId,
      targetId, bearing: null, contactReference, effect, outcome: {}, serverTime: now });
    await driver.stateRef.update({
      currentStep: 'boarding',
      decisionSummary: summary,
      memberResults: [...(real.memberResults ?? []),
        line('targeting', 'targeting-lapse-enriched-warheads', null, 'AEGIS Battle Sheet', LINES.warheads),
        line('targeting', 'targeting-lapse-command-and-control', null, 'AEGIS Battle Sheet', LINES.commandAndControl),
        line('targeting', 'targeting-lapse-commander-rerolls', null, 'Wolf Commander', LINES.rerolls),
        line('boarding', 'boarding-lapse-commander', null, 'Wolf Commander', LINES.commander),
        line('boarding', 'boarding-lapse-pallas-relocation', 'aegis', 'Pallas', LINES.relocation),
        line('boarding', 'boarding-lapse-militia', 'aegis', 'Rosal Militia Leader', LINES.militia),
        line('boarding', 'boarding-lapse-defence', 'aegis', 'Security Teams', LINES.defence),
        line('boarding', 'boarding-lapse-aegis-reroll', 'aegis', 'AEGIS Battle Sheet', LINES.aegis)],
    });
    for (const engine of ['chromium', 'webkit']) {
      const page = gms[engine].page;
      for (const [view, selector, expected] of [['gm-targeting-lapse', TARGETING_LOST,
        [LINES.warheads, LINES.commandAndControl, LINES.rerolls]],
        ['gm-boarding-lapse', BOARDING_LOST, [LINES.commander, LINES.relocation, LINES.militia, LINES.defence, LINES.aegis]]]) {
        if (check(`${view}-${engine}`, await soonOnPage(async () => {
          const text = await page.locator(selector).innerText();
          return expected.every((effect) => text.includes(effect));
        }), await page.locator(selector).innerText().catch(() => null))) {
          await sweep(page, { engine, view, selector });
        } else {
          await page.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
        }
      }
    }
    for (const [roleId, member] of Object.entries(members)) {
      const page = member.page;
      const engine = member.engine;
      const view = `member-lapse-lines-${roleId}`;
      if (check(`${view}-${engine}`, await soonOnPage(async () => {
        const text = await page.locator(STATUS).innerText();
        // innerText follows the stage labels' CSS uppercase, so the labels compare without case.
        return Object.values(LINES).every((effect) => text.includes(effect)) && /^targeting$/im.test(text) &&
          !/targeting range/i.test(text) && !/committed effect recorded/i.test(text);
      }, 90_000), await page.locator(STATUS).innerText().catch(() => null))) {
        await sweep(page, { engine, view, selector: STATUS });
        check(`memberRouteBack-${roleId}-${engine}`,
          await page.getByRole('link', { name: /View ship consoles|Change role/ }).first().isVisible().catch(() => false));
      } else {
        await page.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
      }
    }
    // ---- 3. #617: the resolved attack status reads its threat counts and times in whole words. ----
    // The server's resolved receipt shape (functions/src/wolfAttackAudience.ts): surviving Wolf ships and
    // the ones returning next attack, injected like the lapse lines above; the member projection is the
    // server's own trigger.
    const resolvedReceipt = (await driver.stateRef.get()).get('calculationReceipt') ?? {};
    const survivors = Array.from({ length: 15 }, (_, index) => ({ instanceId: `wolf-617-${index + 1}`,
      shipId: index < 10 ? 'wolf-fighter-wing' : 'wolf-assault-transport', target: 'aegis' }));
    await driver.stateRef.update({ status: 'resolved', currentStep: 'resolved',
      calculationReceipt: { ...resolvedReceipt, survivingWolfShips: survivors,
        returningInstanceIds: survivors.slice(0, 10).map(({ instanceId }) => instanceId) } });
    for (const [roleId, member] of Object.entries(members)) {
      const page = member.page;
      const engine = member.engine;
      const view = `member-resolved-threats-${roleId}`;
      if (check(`${view}-${engine}`, await soonOnPage(async () => {
        const text = await page.locator(STATUS).innerText();
        return /15 remaining hostile ships \/\/ 10 returning next attack/i.test(text) && /resolution committed/i.test(text);
      }, 90_000), await page.locator(STATUS).innerText().catch(() => null))) {
        await sweep(page, { engine, view, selector: STATUS });
      } else {
        await page.screenshot({ path: join(directory, `missed-${view}-${engine}.png`) });
      }
    }
    // #617: the attack status shows clock times, so every split word, a time included, misses the check.
    const wordSplits = evidence.views.filter(({ splitWords }) => splitWords.length)
      .map(({ view, engine, viewport, text, splitWords }) => ({ view, engine, viewport, text, splitWords }));
    check('noSplitWords', wordSplits.length === 0, wordSplits);
    evidence.browserErrors = { chromium: gms.chromium.errors, webkit: gms.webkit.errors,
      ...Object.fromEntries(Object.entries(members).map(([roleId, member]) => [roleId, member.errors])) };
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
