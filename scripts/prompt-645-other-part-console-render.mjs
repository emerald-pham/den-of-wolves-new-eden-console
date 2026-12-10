#!/usr/bin/env node
// Rendered check (#645, 0.6.1 raw-values lane) in the real app shell: the dev server's routes, header, ticker and
// console chrome, with a prepared live session reconciled through the client's own `reconcileSession` (the method
// of prompt-645-passenger-console-truth-render.mjs).
//
// Item 4: a reader whose role has no ship of its own (a Joint Engineering Union engineer, the Press holder) is
// aboard no ship, so the server names no berth. A console of a ship in another part of the fleet read 0000 and the
// printed fuel and condition. It now says the ship is in another part and its position, fuel and damage are
// unavailable, with no jump control, on a ship console and on the union console's ship switch.
//
// Run: node scripts/prompt-645-other-part-console-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit; PROMPT_645_WEBKIT_EXECUTABLE points at an installed WebKit build.
// PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { selectRenderViews } from './render-view-filter.mjs';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-other-part-console-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-645-other-part';
const UID = 'prompt-645-other-part-reader';
const STAMP = '2026-12-09T09:00:00.000Z';
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const UNION = 'joint-engineering-quellon-refinery';
const status = (name) => `The ${name} is in another part of the fleet, so its position, fuel and damage are unavailable here.`;

async function freePort() {
  const server = createServer();
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const address = server.address();
  await new Promise((done) => server.close(done));
  if (!address || typeof address === 'string') throw new Error('Could not allocate a local port.');
  return address.port;
}

async function waitForHttp(url) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return; } catch { /* Vite may still be starting. */ }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const header = (heldRoleId, partShipIds) => ({
  id: SESSION_ID, name: 'Other part console review', joinCode: '6454', phase: 'active',
  ownerUid: 'prompt-645-gm', createdAt: STAMP, updatedAt: STAMP, currentTurn: 4, chartId: 'A',
  activeRoleIds: [heldRoleId, 'dione-captain', 'quellon-captain'],
  activeVesselIds: ['aegis', 'quellon', 'refinery-124', 'dione'], pressEnabled: true, fleetPartitionRevision: 2,
  // The member read of a split fleet names the reader's part as the broadcast audience (projectBroadcastAudience).
  broadcastAudience: { vesselIds: [...partShipIds] },
  memberSessionScope: { groupId: 'fleet-1', vesselIds: heldRoleId === 'press-officer' ? [] : [...partShipIds],
    craftIds: [] },
});
const member = (roleId) => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Reader', role: 'player',
  joinedAt: STAMP, connected: true, fleetGroupId: 'fleet-1', assignedRoleId: roleId, seatId: roleId,
  activeConsoleRoleId: roleId });
// The server's projection for a role with no ship of its own: no shipId, no berth, no current coordinate. The
// client's reconciliation stores none of it for such a reader (`projectedShipShown`), as in the live app.
const discovery = (partShipIds) => ({ groupId: 'fleet-1', fleetGroupVesselIds: [...partShipIds],
  knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, pursuitValue: 3,
  navigationLogs: [], revision: 4 });

const VIEWS = [
  { name: 'union-engineer-dione-console', route: '#/ships/dione/roles/dione-captain', shipName: 'Dione',
    header: header(UNION, ['quellon', 'refinery-124']), me: member(UNION), discovery: discovery(['quellon', 'refinery-124']),
    back: '.ship-console__back', jump: true },
  { name: 'press-holder-dione-console', route: '#/ships/dione/roles/dione-captain', shipName: 'Dione',
    header: header('press-officer', ['quellon', 'refinery-124']), me: member('press-officer'),
    discovery: discovery(['quellon', 'refinery-124']), back: '.ship-console__back', jump: true },
  { name: 'union-console-refinery', route: `#/union/roles/${UNION}`, shipName: 'Refinery 124',
    header: header(UNION, ['quellon', 'aegis']), me: member(UNION), discovery: discovery(['quellon', 'aegis']),
    select: 'Refinery 124', back: '.session-mode__back' },
];

async function layoutProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    // N8: nothing inside a session-mode panel, or inside one of its role cards, reaches past that box's edges.
    // Round 2: role cards are measured in every layout, the two-column desktop panel included (at 200% text it
    // set WING COMMANDER 40 px past its card in Chromium and 46 px in WebKit, on base fe4028f8c too).
    const boxes = '.session-mode__panel, .session-mode__panel .role-card';
    for (const panel of document.querySelectorAll(boxes)) {
      const box = panel.getBoundingClientRect();
      // A frame that scrolls sideways on purpose (the ration table's, #617) keeps its content; the frame is measured.
      const scrolls = (element) => {
        for (let node = element.parentElement; node && node !== panel; node = node.parentElement) {
          if (/(auto|scroll)/.test(getComputedStyle(node).overflowX)) return true;
        }
        return false;
      };
      const past = [...panel.querySelectorAll('*')].filter((element) => !scrolls(element)).filter((element) => {
        const own = element.getBoundingClientRect();
        return own.width > 0 && (own.right > box.right + 1 || own.left < box.left - 1);
      }).filter((element, _, all) => !all.some((other) => other !== element && element.contains(other)))
        .slice(0, 5).map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join('.')} ` +
          `${Math.round(element.getBoundingClientRect().right - box.right)}px past`);
      const box_ = panel.classList.contains('role-card') ? 'role card' : 'panel';
      if (past.length > 0) problems.push(`content past its ${box_}: ${past.join('; ')}`);
    }
    return problems;
  });
}

async function openView(browser, appUrl, viewport, text, view) {
  const mobile = viewport.width <= 480;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const now = Date.now();
  await context.addInitScript(({ timestamp, root }) => {
    localStorage.setItem('dow-new-eden-session', JSON.stringify({ state: {}, version: 1 }));
    localStorage.setItem('dow-new-eden-session-waiver',
      JSON.stringify({ acknowledgedAt: timestamp, termsVersion: 'code-of-conduct-v1' }));
    localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({ acknowledgedAt: timestamp, choice: 'reduce' }));
    if (root) {
      const apply = () => { document.documentElement.style.fontSize = root; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        apply(); observer.disconnect();
      }).observe(document, { childList: true });
    }
  }, { timestamp: now, root: text.root });
  // The prepared session never reaches a live fleet link.
  await context.route('**/*', (route) => new URL(route.request().url()).origin === appUrl
    ? route.continue() : route.abort('internetdisconnected'));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${appUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-motion]').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.evaluate(async (fixture) => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    // Serve the part's plot through the client's own transport; every other command goes on as before
    // (to the aborted network).
    const { callableCommandTransport } = await import('/src/lib/callableCommandTransport.ts');
    window.__p645oPlotReads = 0;
    const send = callableCommandTransport.call.bind(callableCommandTransport);
    callableCommandTransport.call = async (callable, payload) => {
      if (callable === 'readFleetGroupNavigation' && fixture.plot) {
        window.__p645oPlotReads += 1;
        return structuredClone(fixture.plot);
      }
      return send(callable, payload);
    };
    const { reconcileSession, initialClientSessionState } = await import('/src/lib/sessionReconciliation.ts');
    // The listener's event order on a returning member's connect, through the real reconciliation.
    let state = initialClientSessionState(fixture.header);
    let context = { sessionId: fixture.header.id, playerUid: fixture.me.uid, gmInstanceId: undefined,
      me: fixture.me, gmInstance: null, connection: 'connecting', sessionSnapshotFreshness: 'unknown' };
    for (const event of [
      { type: 'header-snapshot', session: fixture.header },
      { type: 'session-freshness', fresh: true },
      { type: 'player', player: fixture.me },
      { type: 'player-freshness', fresh: true },
      { type: 'player-discovery', projection: fixture.discovery },
    ]) {
      const { next, signals } = reconcileSession(state, event, context);
      state = next;
      context = { ...context,
        ...(signals.connection ? { connection: signals.connection } : {}),
        ...(signals.sessionSnapshotFreshness ? { sessionSnapshotFreshness: signals.sessionSnapshotFreshness } : {}) };
    }
    const reconciled = state.session;
    window.__p645oReconciled = reconciled;
    const apply = () => {
      const store = useSessionStore.getState();
      if (store.session !== reconciled) {
        store.setIdentity(reconciled, fixture.me);
        useSessionStore.setState({ mode: 'console', gmInstance: null, gmAccessAuthenticatedAt: null });
      }
      if (store.connection !== 'live') store.setConnection('live');
      if (store.sessionSnapshotFreshness !== 'server') store.setSessionSnapshotFreshness('server');
      if (store.communicationError) store.setCommunicationError(null);
    };
    apply();
    window.__p645oKeeper = setInterval(apply, 200);
  }, { header: typeof view.header === 'function' ? view.header(now) : view.header, me: view.me,
    discovery: view.discovery, plot: view.plot ?? null });
  await page.evaluate((route) => { window.location.hash = route; }, view.route);
  await page.waitForTimeout(1_200);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
}

async function fontSize(locator) {
  return locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
}

async function focusable(page, locator, label, name) {
  if (!(await locator.isVisible())) throw new Error(`${label}: no visible ${name} control.`);
  await locator.focus();
  if (!(await locator.evaluate((element) => element === document.activeElement))) {
    throw new Error(`${label}: ${name} does not take keyboard focus.`);
  }
}


async function checkConsole(page, label, view) {
  if (view.select) {
    const choice = page.getByRole('button', { name: view.select, exact: true });
    await choice.waitFor({ state: 'visible', timeout: 15_000 });
    await choice.click();
  }
  const telemetry = page.locator('.console-workspace__telemetry').first();
  await telemetry.waitFor({ state: 'visible', timeout: 15_000 });
  const problems = [];
  const reading = async (name) => ((await telemetry.locator('div', { has: page.locator('dt', { hasText: name }) })
    .locator('dd').first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const readings = {};
  for (const name of ['Galactic coordinates', 'Fuel in stores', 'Damage state']) {
    readings[name] = await reading(name);
    if (!/^Unavailable$/i.test(readings[name])) problems.push(`${name} reads "${readings[name]}"`);
  }
  const telemetryText = ((await telemetry.textContent()) ?? '').replace(/\s+/g, ' ');
  if (/0000/.test(telemetryText)) problems.push('the telemetry reads 0000');
  const aboard = page.locator('.console-workspace__aboard').first();
  if (await aboard.count() === 0) {
    throw new Error(`${label}: no status says where the ship is (${problems.join('; ') || 'readings shown'}).`);
  }
  const statusText = ((await aboard.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  if (statusText !== status(view.shipName)) problems.push(`the status reads "${statusText}"`);
  const sizes = [await fontSize(aboard), await fontSize(telemetry.locator('dd').first())];
  if (view.jump) {
    if (await page.getByRole('button', { name: /Jump to 0000/ }).count() > 0) problems.push('a Jump to 0000 control');
  }
  await page.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-telemetry.png`) });
  if (Math.min(...sizes) < 12) problems.push(`a reading is ${Math.min(...sizes)}px`);
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  await focusable(page, page.locator(view.back).first(), label, 'Back');
  return { readings, statusText, minSize: Math.min(...sizes) };
}

async function main() {
  // PROMPT_645_ONLY=view[,view] narrows a diagnostic rerun; a recorded run leaves it unset.
  const views = selectRenderViews(VIEWS, process.env.PROMPT_645_ONLY, 'PROMPT_645_ONLY');
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const port = await freePort();
  const appUrl = `http://127.0.0.1:${port}`;
  const vite = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: ROOT, env: { ...process.env, BROWSER: 'none' }, stdio: 'ignore',
  });
  let browser;
  const evidence = [];
  const failures = [];
  try {
    await waitForHttp(appUrl);
    browser = ENGINE === 'webkit' ? await webkit.launch({ headless: true,
      ...(process.env.PROMPT_645_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_645_WEBKIT_EXECUTABLE } : {}) })
      : await chromium.launch({ headless: true, args: ['--font-render-hinting=none'] });
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT_SIZES) {
        for (const view of views) {
          const label = `${ENGINE} ${viewport.name} ${viewport.width}x${viewport.height} ${text.name} ${view.name}`;
          const { context, page, pageErrors } = await openView(browser, appUrl, viewport, text, view);
          try {
            const result = await checkConsole(page, label, view);
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({ path: resolve(OUTPUT_DIR, `${ENGINE}-${view.name}-${viewport.name}-${text.name}.png`) });
            const problems = await layoutProblems(page);
            if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}`);
            if (pageErrors.length > 0) throw new Error(`${label}: page errors ${pageErrors.join(' | ')}`);
            evidence.push({ engine: ENGINE, view: view.name, viewport: viewport.name, text: text.name, ...result });
            console.log(`passed: ${label}`);
          } catch (error) {
            await page.screenshot({ path: resolve(OUTPUT_DIR, `failed-${ENGINE}-${view.name}-${viewport.name}-${text.name}.png`) })
              .catch(() => undefined);
            failures.push(error instanceof Error ? error.message : String(error));
            console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
          } finally {
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser?.close();
    vite.kill('SIGTERM');
  }
  writeFileSync(resolve(OUTPUT_DIR, `evidence-${ENGINE}.json`), `${JSON.stringify({ evidence, failures }, null, 2)}\n`);
  if (failures.length > 0) {
    console.error(`${failures.length} rendered check(s) failed; evidence in ${OUTPUT_DIR}`);
    process.exitCode = 1;
  } else {
    console.log(`All rendered checks passed; evidence in ${OUTPUT_DIR}`);
  }
}

await main();
