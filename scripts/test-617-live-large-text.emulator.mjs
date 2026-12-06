#!/usr/bin/env node
// #617 gaps: large-text checks that need live callable authority, in the real app shell.
//
// Evidence class: normal authenticated local emulator gameplay. The Shepherd Scientist (Chromium)
// and the Shepherd Engineer (WebKit) join through the ordinary UI with a 200% root text size from
// their first layout. The GM and the other crew are authenticated HTTP actors on the production
// callables (the PC07 local helper). The facilitator moves Shepherd to the Ancient Jump Ring, so
// the candidate panel shows the server's own discovery from readCandidateWorkspace, and opens a
// Civil Unrest crisis, so each crew member's ship console shows the team grievance form from the
// live crisis report. Nothing writes to the session store or seeds a scene.
//
// On 320, 360 and 390 px phones each member's grievance form (its audience radio labels
// included) and candidate panel keep whole words and keep their text inside the phone, and the
// pinned fleet ticker never covers their text or controls once brought into view or focused.
//
// #617 (0.5.99): the private loyalty card shows on every route, so the members' cards are set
// instead of dealt at random. Ordinary setup deals the Wolf itself, so the run uses the printed
// 16-player roster (both Shepherd crew seats, no joint engineering seat) with the optional Wolf Cult
// setup: the Shepherd Engineer (WebKit) holds a Wolf agent card and the Shepherd Scientist (Chromium)
// an Intelligence Agent card, the two cards that once widened the page at 320 px; the Wolf Cult card
// goes to an HTTP actor.
// A region the app remounts while it is measured (the candidate panel during a listener restart) is
// measured again once it is back, up to three times; teardown steps are bounded.
//
// Run: `npm run emulators:configure -- auto`, then
//      `node scripts/test-617-live-large-text.emulator.mjs`.
// Screenshots and JSON go to LIVE_LARGE_TEXT_EVIDENCE_DIR (default: OS temp dir).
// LIVE_LARGE_TEXT_WEBKIT_EXECUTABLE names a WebKit build when Playwright's own is missing.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';
import { READABLE_TEXT, measureWordBreaks, shownSplit, unhyphenatedSplits } from './large-text-measure.mjs';
import { boundedTeardown } from './proof-teardown.mjs';

const script = 'node scripts/test-617-live-large-text.emulator.mjs';
if (await enterReconnectRow({ script, kind: '617-live-large-text' })) {
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { openCivilUnrestCrisis } = await import('./pc10-3-stale-action-proof.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
  const RING = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')[0];
  const evidenceDirectory = process.env.LIVE_LARGE_TEXT_EVIDENCE_DIR ?? join(tmpdir(), 'dow-617-live-large-text');
  const PHONES = [{ width: 320, height: 844 }, { width: 360, height: 740 }, { width: 390, height: 844 }];
  const GRIEVANCE = '.civil-unrest-grievance';
  const CANDIDATE = '.candidate-reveal-panel';
  const live = s => s.connection === 'live' && s.freshness === 'server';
  // #617 (0.5.99): each member's pinned card, and the private card section that shows it.
  const PINNED = { 'shepherd-engineer': 'wolf-agent', 'shepherd-scientist': 'intelligence-agent' };
  const LOYALTY_SETUP = { wolfAgentRoleId: 'shepherd-engineer', intelligenceAgentRoleId: 'shepherd-scientist',
    wolfCultRoleId: 'refinery-124-pdf-colonel' };
  const PINNED_SECTION = { 'wolf-agent': 'Deploy homing beacon', 'intelligence-agent': 'Investigate a player' };
  const MEASURE_ATTEMPTS = 3;
  const results = [];
  let app, chromiumBrowser, webkitBrowser, f, scientist, engineer;

  /** Text in `within` that is wider than its own box or reaches past the phone, and sideways page scroll. */
  const fitProblems = (page, within) => page.evaluate((within) => {
    const region = document.querySelector(within);
    if (!region) return [`${within} is not shown`];
    const ownText = part => [...part.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.data.trim());
    const problems = [];
    for (const part of [region, ...region.querySelectorAll('*')]) {
      const box = part.getBoundingClientRect();
      if (!ownText(part) || box.width <= 2 || box.height <= 2) continue;
      const text = `"${part.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}"`;
      if (part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== 'visible') {
        problems.push(`${text} shows ${part.clientWidth}px of ${part.scrollWidth}px`);
      } else if (box.left < -1 || box.right > innerWidth + 1) {
        problems.push(`${text} spans ${Math.round(box.left)}-${Math.round(box.right)}px in a ${innerWidth}px phone`);
      }
    }
    const scroll = document.documentElement.scrollWidth - innerWidth;
    if (scroll > 0) problems.push(`the page scrolls ${scroll}px sideways`);
    return problems;
  }, within);

  /** Text and controls in `within` that stay under the pinned fleet ticker once brought into view or focused. */
  const tickerProblems = (page, within) => page.evaluate(async (within) => {
    const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const region = document.querySelector(within);
    const surface = document.querySelector('.fleet-broadcast');
    if (!region || !surface) return [];
    const problems = [];
    const name = part => `"${part.textContent.trim().replace(/\s+/g, ' ').slice(0, 32) || part.getAttribute('aria-label') || part.tagName.toLowerCase()}"`;
    for (const part of region.querySelectorAll('h2, h3, h4, p, li, legend, button, input, textarea, select, summary')) {
      if (part.getBoundingClientRect().height <= 2) continue;
      if (part.matches('button, input, textarea, select, summary')) part.focus({ preventScroll: false });
      else part.scrollIntoView({ block: 'start' });
      await frame();
      const box = part.getBoundingClientRect();
      const ticker = surface.getBoundingClientRect();
      if (box.height > innerHeight - ticker.bottom) continue;
      if (box.top < ticker.bottom - 0.5 && box.bottom > ticker.top + 0.5) {
        problems.push(`${name(part)} spans ${Math.round(box.top)}-${Math.round(box.bottom)}px under the ticker (to ${Math.round(ticker.bottom)}px)`);
      }
    }
    document.activeElement?.blur?.();
    return problems;
  }, within);

  /** The member's own ship console, live, at 200% text from the first layout. */
  const openConsole = async (member) => {
    await member.context.addInitScript(() => {
      const apply = () => { document.documentElement.style.fontSize = '32px'; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        apply();
        observer.disconnect();
      }).observe(document, { childList: true });
    });
    await member.page.goto(`${app.url}/#/ships/shepherd/roles/${member.label}`);
    await member.page.reload({ waitUntil: 'domcontentloaded' });
    await member.until('live on the ship console', s => live(s) && s.sessionId === f.sessionId);
    assert.equal(await member.page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '32px');
  };

  /**
   * Every check on one region, measured on one mounted copy of it. The region is marked first; if the
   * mark is gone afterwards, the app replaced the region during the measurement, so that attempt is set
   * aside (and recorded) and the region is measured again once it is back. A region that never stays
   * mounted through a measurement fails.
   */
  const measureRegion = async (page, within, screenshot) => {
    const remounts = [];
    for (let attempt = 1; attempt <= MEASURE_ATTEMPTS; attempt += 1) {
      const region = page.locator(within).first();
      await region.waitFor({ state: 'visible', timeout: 60_000 });
      const mark = `attempt-${attempt}`;
      await region.evaluate((element, mark) => { element.dataset.liveLargeTextMark = mark; }, mark).catch(() => undefined);
      let found = [];
      let detached = null;
      try {
        await region.scrollIntoViewIfNeeded();
        await region.screenshot({ path: screenshot });
        const split = unhyphenatedSplits(await measureWordBreaks(page, `${READABLE_TEXT},legend`, within)).map(shownSplit);
        found = [...split, ...await fitProblems(page, within), ...await tickerProblems(page, within)];
      } catch (error) {
        detached = error instanceof Error ? error.message.split('\n')[0] : String(error);
      }
      const kept = await page.evaluate(({ within, mark }) =>
        document.querySelector(within)?.dataset.liveLargeTextMark === mark, { within, mark });
      if (kept && detached === null) return { found, remounts };
      if (kept) throw new Error(`${within} stayed mounted, but its measurement failed: ${detached}`);
      remounts.push({ attempt, discarded: found, error: detached });
    }
    return { found: [`${within} was replaced during each of ${MEASURE_ATTEMPTS} measurements`], remounts };
  };

  const checkMember = async (member, engine) => {
    const problems = [];
    const { page } = member;
    // The pinned card is the one this member holds, so the run measures with it every time.
    await page.locator('.private-loyalty-panel__wolf-action', { hasText: PINNED_SECTION[PINNED[member.label]] })
      .first().waitFor({ state: 'attached', timeout: 60_000 });
    await page.locator(`${GRIEVANCE} input[type="radio"]`).first().waitFor({ state: 'attached', timeout: 60_000 });
    await page.locator(`${CANDIDATE} .candidate-preparation__path h3`).first().waitFor({ state: 'attached', timeout: 60_000 });
    // The Cycle transmission plays over every screen after the start; measure the route under it once it ends.
    await page.locator('.turn-start-announcement__console').waitFor({ state: 'detached', timeout: 120_000 });
    for (const viewport of PHONES) {
      await page.setViewportSize(viewport);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      for (const [name, within] of [['grievance', GRIEVANCE], ['candidate', CANDIDATE]]) {
        const { found, remounts } = await measureRegion(page, within,
          join(evidenceDirectory, `${engine}-${name}-${viewport.width}-root32.png`));
        results.push({ engine, region: name, viewport: `${viewport.width}x${viewport.height}`, problems: found, remounts });
        problems.push(...found.map(problem => `${engine} ${name} ${viewport.width}px: ${problem}`));
      }
    }
    return problems;
  };

  describe('#617 gaps: the grievance form and the candidate panel at 200% text in live play', () => {
    before(async () => {
      await mkdir(evidenceDirectory, { recursive: true });
      app = await startEmulatorApp();
      chromiumBrowser = await chromium.launch({ headless: true });
      webkitBrowser = await webkit.launch({ headless: true, ...(process.env.LIVE_LARGE_TEXT_WEBKIT_EXECUTABLE
        ? { executablePath: process.env.LIVE_LARGE_TEXT_WEBKIT_EXECUTABLE } : {}) });
      scientist = await openReconnectMember(chromiumBrowser, { uiUrl: app.url, label: 'shepherd-scientist' });
      engineer = await openReconnectMember(webkitBrowser, { uiUrl: app.url, label: 'shepherd-engineer' });
      f = await createPc07AuthenticatedSession('617 live large text', 16, { keepAlive: true, serializeFixtureCalls: true,
        joinBrowserPlayers: { 'shepherd-scientist': scientist.join, 'shepherd-engineer': engineer.join },
        explicitLoyaltySetup: LOYALTY_SETUP });
      const gmCall = async (name, data) => f.ok(await f.call(f.gm, name, { sessionId: f.sessionId, instanceId: f.instanceId, ...data }), name);
      // The ordinary Coordination opening, then the facilitator's movement to the Ring: the server
      // records Shepherd's own arrival discovery (as in the PC10.6 Ring proof).
      await f.session.update(endedTeamPhaseClock((await f.session.get()).data(), { openAirspaceMs: 900_000 }));
      f.ok(await f.call(f.byRole('wing-commander'), 'beginOpenAirspacePhase', { sessionId: f.sessionId, expectedTurn: 1 }), 'beginOpenAirspacePhase');
      const instance = (await f.db.doc(`sessions/${f.sessionId}/gmInstances/${f.instanceId}`).get()).data();
      const claimedAt = instance.claimedAt?.toDate ? instance.claimedAt.toDate().toISOString() : new Date(instance.claimedAt).toISOString();
      await gmCall('setGmShipConsoleWriteGrant', { shipId: 'shepherd', enabled: true, claimedAt });
      const revision = (await f.session.get()).get('vesselActionRevisions.shepherd') ?? 0;
      await gmCall('moveShipToLocation', { shipId: 'shepherd', destination: RING, requestId: randomUUID(), expectedRevision: revision });
      // The facilitator delivers a Civil Unrest crisis; the crew's grievance form comes with its report.
      await openCivilUnrestCrisis(f);
      for (const member of [scientist, engineer]) await openConsole(member);
    });

    after(async () => {
      const evidence = { kind: 'normal-authenticated-local-emulator-browser', productionGameplay: false,
        pinnedLoyalties: PINNED, loyaltySetup: f?.explicitLoyaltySetupProof, results, browserErrors: { scientist: scientist?.errors, engineer: engineer?.errors } };
      // #617 (0.5.99): every step is bounded (#610), so a stalled recursive delete is logged and the dev
      // server is still stopped. The checks above have already given their verdict.
      evidence.teardown = await boundedTeardown([
        { name: 'stop heartbeats', timeoutMs: 15_000, run: () => f?.stopHeartbeats?.() },
        ...[scientist, engineer].map((member, index) => ({ name: `close member ${index + 1}`, timeoutMs: 15_000,
          run: () => member?.page.context().close() })),
        { name: 'close Chromium', timeoutMs: 30_000, run: () => chromiumBrowser?.close() },
        { name: 'close WebKit', timeoutMs: 30_000, run: () => webkitBrowser?.close() },
        { name: 'session cleanup', timeoutMs: 60_000, run: () => f?.cleanup?.() },
        { name: 'firestore terminate', timeoutMs: 15_000, run: () => f?.db?.terminate?.() },
        { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
      ], { log: console.log });
      await writeFile(join(evidenceDirectory, '617-live-large-text.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    });

    it('keeps whole words in the grievance form and the candidate panel on phones in Chromium (Shepherd Scientist)', async () => {
      const problems = await checkMember(scientist, 'chromium');
      assert.deepEqual(problems, [], `At 200% text in live play:\n${problems.join('\n')}`);
    });

    it('keeps whole words in the grievance form and the candidate panel on phones in WebKit (Shepherd Engineer)', async () => {
      const problems = await checkMember(engineer, 'webkit');
      assert.deepEqual(problems, [], `At 200% text in live play in WebKit:\n${problems.join('\n')}`);
    });
  });
}
