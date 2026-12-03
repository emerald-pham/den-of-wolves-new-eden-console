#!/usr/bin/env node
// #655 S1: the shared fleet ticker stays on screen in short landscape during live play.
//
// Evidence class: normal authenticated local emulator gameplay in the real app shell.
// Real browser members join through the ordinary UI (Chromium as the Admiral, WebKit as
// the Shepherd Scientist); the GM and the other crew are authenticated HTTP actors on the
// production callables. Nothing writes to the session store or seeds a scene.
//
// Throughout live play every member has a fleet group, so the fleet-group workspace fills
// the route's top flow (.app-top-flow) on every joined route. In short landscape that
// lets the status header scroll away with the page; the ticker must not go with it.
// For Roles (/console), the ship's role list and the member's ship console, at 844x390
// and 1024x600 with default and 200% text, the ticker window must be on screen and
// topmost at the top of the page and after scrolling to the end, and the first line of
// the top flow must not sit under it.
// Phone, desktop, Settings and facilitator screenshots are saved as rendered proof.
//
// Run: `npm run emulators:configure -- auto`, then
//      `node scripts/test-ticker-live-short-landscape.emulator.mjs`.
// Screenshots and JSON go to TICKER_LIVE_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { enterReconnectRow, openReconnectMember, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-ticker-live-short-landscape.emulator.mjs';
if (await enterReconnectRow({ script, kind: 'ticker-live-short-landscape' })) {
  // The browser facilitator authorizes through the app's own local emulator GM control.
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const evidenceDirectory = process.env.TICKER_LIVE_EVIDENCE_DIR ?? join(tmpdir(), 'dow-ticker-live-short-landscape');
  const GATED = [{ width: 844, height: 390 }, { width: 1024, height: 600 }];
  const PROOF_ONLY = [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 1440, height: 900 }];
  const ROOTS = ['16px', '32px'];
  const live = s => s.connection === 'live' && s.freshness === 'server';
  const results = [];
  let app, chromiumBrowser, webkitBrowser, f, admiral, scientist, facilitator;

  // One live page per member: routes change in the page and the root text size is set
  // in place (as a player's own text setting does), so no reload repeats the resume and
  // group reads that the session's request limiter counts.
  const open = async (member, route, viewport, root, { flow = true } = {}) => {
    const { page } = member;
    await page.setViewportSize(viewport);
    await page.evaluate(target => { if (window.location.hash !== `#${target}`) window.location.hash = target; }, route);
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, root);
    await member.until(`live on ${route}`, s => live(s) && s.sessionId === f.sessionId && s.hash === `#${route}`);
    await page.locator('.fleet-broadcast .fleet-ticker__window').first().waitFor({ state: 'visible', timeout: 30_000 });
    if (flow) await page.waitForFunction(() => document.querySelector('.app-top-flow')?.children.length > 0, undefined, { timeout: 30_000 });
    assert.equal(await page.locator('.cic-notice').count(), 0, `${route}: an interception notice is showing`);
    // The Cycle 1 transmission plays over every screen after the start; measure the route under it once it ends.
    await page.locator('.turn-start-announcement__console').waitFor({ state: 'detached', timeout: 120_000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
  };

  /** The ticker window is on screen and topmost; the top flow's first line is clear of it. */
  const measure = async (page) => {
    return page.evaluate(async () => {
      const problems = [];
      const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const name = element => element
        ? `${element.tagName.toLowerCase()}.${String(element.className).trim().split(/\s+/).join('.')}` : 'nothing';
      const tickerOnScreen = where => {
        const ticker = document.querySelector('.fleet-broadcast .fleet-ticker');
        const window_ = ticker?.querySelector('.fleet-ticker__window');
        if (!ticker || !window_) return [`${where}: no fleet ticker in the header`];
        const box = window_.getBoundingClientRect();
        if (box.width < 2 || box.height < 2 || box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) {
          return [`${where}: the ticker window is not on screen (${Math.round(box.top)}..${Math.round(box.bottom)} of ${innerHeight})`];
        }
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (!top || !ticker.contains(top)) return [`${where}: the ticker is under ${name(top)}`];
        const label = ticker.querySelector('[role="status"]');
        const text = (label?.getAttribute('aria-label') ?? label?.textContent ?? '').trim();
        if (!text) return [`${where}: the ticker has no text`];
        return [];
      };
      scrollTo(0, 0);
      await frame();
      problems.push(...tickerOnScreen('at the top'));
      const first = document.querySelector('.app-top-flow :is(h1, h2, h3, p)');
      if (first) {
        const range = document.createRange();
        range.selectNodeContents(first);
        const found = [...range.getClientRects()].find(rect => rect.width > 2 && rect.height > 2);
        if (found) {
          // The line scrolled towards the middle of the screen, or as far as the page scrolls.
          scrollTo(0, Math.max(0, found.top + scrollY + found.height / 2 - innerHeight / 2));
          await frame();
          const line = [...range.getClientRects()].find(rect => rect.width > 2 && rect.height > 2);
          for (const fraction of [0.05, 0.5, 0.95]) {
            const top = document.elementFromPoint(line.left + (line.right - line.left) * fraction, line.top + line.height / 2);
            if (!top || !first.contains(top) && top !== first) {
              problems.push(`the top flow's first line at ${Math.round(fraction * 100)}% is under ${name(top)}`);
              break;
            }
          }
        }
      }
      scrollTo(0, document.documentElement.scrollHeight);
      await frame();
      problems.push(...tickerOnScreen(`scrolled ${Math.round(scrollY)}px to the end`));
      return problems;
    });
  };

  const shoot = async (page, file, { end = true } = {}) => {
    await page.evaluate(toEnd => scrollTo(0, toEnd ? document.documentElement.scrollHeight : 0), end);
    await page.screenshot({ path: join(evidenceDirectory, file) });
    await page.evaluate(() => scrollTo(0, 0));
  };

  const checkMember = async (member, engine, routes) => {
    const problems = [];
    for (const [routeName, route] of routes) {
      for (const viewport of [...GATED, ...PROOF_ONLY]) {
        for (const root of ROOTS) {
          const size = `${viewport.width}x${viewport.height}-root${root.replace('px', '')}`;
          await open(member, route, viewport, root);
          const found = await measure(member.page);
          await shoot(member.page, `${engine}-${routeName}-${size}-top.png`, { end: false });
          await shoot(member.page, `${engine}-${routeName}-${size}-end.png`);
          const gated = GATED.some(({ width, height }) => width === viewport.width && height === viewport.height);
          // Recorded, not gated here: sideways scrolling is the large-text gate's claim, and the
          // ship role list at 200% text already scrolled sideways in live play before #655.
          const sideways = await member.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          results.push({ engine, route: routeName, size, gated, problems: found, sidewaysScrollPx: Math.max(0, sideways) });
          if (gated) problems.push(...found.map(problem => `${engine} ${routeName} ${size}: ${problem}`));
        }
      }
    }
    return problems;
  };

  describe('#655 S1: the fleet ticker in short landscape during live play', () => {
    before(async () => {
      await mkdir(evidenceDirectory, { recursive: true });
      app = await startEmulatorApp();
      chromiumBrowser = await chromium.launch({ headless: true });
      // TICKER_LIVE_WEBKIT_EXECUTABLE names a WebKit build when Playwright's own is missing.
      webkitBrowser = await webkit.launch({ headless: true, ...(process.env.TICKER_LIVE_WEBKIT_EXECUTABLE
        ? { executablePath: process.env.TICKER_LIVE_WEBKIT_EXECUTABLE } : {}) });
      admiral = await openReconnectMember(chromiumBrowser, { uiUrl: app.url, label: 'admiral' });
      scientist = await openReconnectMember(webkitBrowser, { uiUrl: app.url, label: 'shepherd-scientist' });
      f = await createPc07AuthenticatedSession('Ticker short landscape proof', 8, { keepAlive: true, serializeFixtureCalls: true,
        joinBrowserPlayers: { admiral: admiral.join, 'shepherd-scientist': scientist.join } });
      for (const member of [admiral, scientist]) {
        await member.page.goto(`${app.url}/#/console`);
        await member.until('live member with a fleet group', s => live(s) && s.sessionId === f.sessionId && Boolean(s.fleetGroupId));
      }
    });

    after(async () => {
      await f?.stopHeartbeats?.();
      await writeFile(join(evidenceDirectory, 'ticker-live-short-landscape.json'),
        `${JSON.stringify({ kind: 'normal-authenticated-local-emulator-browser', productionGameplay: false, results }, null, 2)}\n`);
      for (const member of [admiral, scientist, facilitator]) await member?.page.context().close().catch(() => undefined);
      await chromiumBrowser?.close();
      await webkitBrowser?.close();
      await app?.stop();
    });

    it('keeps the ticker on screen on Roles, the ship role list and the ship console in Chromium (Admiral)', async () => {
      const problems = await checkMember(admiral, 'chromium',
        [['roles', '/console'], ['ship-roles', '/ships/aegis/roles'], ['ship', '/ships/aegis/roles/admiral']]);
      assert.deepEqual(problems, [], `Fleet ticker off screen in live play:\n${problems.join('\n')}`);
    });

    it('keeps the ticker on screen on Roles, the ship role list and the ship console in WebKit (Shepherd Scientist)', async () => {
      const problems = await checkMember(scientist, 'webkit',
        [['roles', '/console'], ['ship-roles', '/ships/shepherd/roles'], ['ship', '/ships/shepherd/roles/shepherd-scientist']]);
      assert.deepEqual(problems, [], `Fleet ticker off screen in live play in WebKit:\n${problems.join('\n')}`);
    });

    it('saves Settings and facilitator screens in live play (rendered proof)', async () => {
      for (const viewport of [...GATED, ...PROOF_ONLY]) {
        for (const root of ROOTS) {
          const size = `${viewport.width}x${viewport.height}-root${root.replace('px', '')}`;
          await open(admiral, '/console', viewport, root);
          await admiral.page.getByRole('button', { name: /settings/i }).first().click();
          await admiral.page.locator('.settings-dialog').waitFor({ state: 'visible' });
          await shoot(admiral.page, `chromium-settings-${size}.png`, { end: false });
          await admiral.page.keyboard.press('Escape');
        }
      }
      // A facilitator in the browser: ordinary join, the app's local emulator GM authorization, Join as GM.
      facilitator = await openReconnectMember(chromiumBrowser, { uiUrl: app.url, label: 'facilitator' });
      const joinCode = (await f.session.get()).get('joinCode');
      await facilitator.join(joinCode);
      await facilitator.page.goto(`${app.url}/#/console`);
      await facilitator.page.getByRole('button', { name: /settings/i }).first().click();
      await facilitator.page.getByRole('button', { name: 'Authorize local emulator GM' }).click();
      await facilitator.page.keyboard.press('Escape');
      await facilitator.page.getByRole('link', { name: 'GM join' }).click();
      await facilitator.page.locator('#gm-instance-name').fill('Ticker proof facilitator');
      await facilitator.page.getByRole('button', { name: 'Join as GM' }).click();
      await facilitator.until('browser facilitator joined', s => s.role === 'gm' && live(s));
      for (const viewport of [...GATED, ...PROOF_ONLY]) {
        for (const root of ROOTS) {
          const size = `${viewport.width}x${viewport.height}-root${root.replace('px', '')}`;
          await open(facilitator, '/gm', viewport, root, { flow: false });
          await facilitator.page.locator('.gm-console__grid').waitFor({ state: 'visible', timeout: 60_000 });
          const found = await measure(facilitator.page);
          results.push({ engine: 'chromium', route: 'gm', size, gated: false, problems: found });
          await shoot(facilitator.page, `chromium-gm-${size}-top.png`, { end: false });
          await shoot(facilitator.page, `chromium-gm-${size}-end.png`);
        }
      }
    });
  });
}
