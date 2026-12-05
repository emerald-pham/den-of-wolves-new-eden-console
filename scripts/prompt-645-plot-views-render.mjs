#!/usr/bin/env node
// Rendered check (#645 SP-O2 and N8) in the real app shell: the dev server's routes, header,
// ticker, console DRADIS and console chrome, with a prepared live session in the store.
//
// SP-O2: a taxi passenger (the Wing Commander, whose AEGIS is in the other part of the fleet) is
// aboard the Shepherd. The server's discovery projection names the Shepherd; it goes through the
// client's real session reconciliation (`reconcileSession`) before the store holds it. On the
// Wing Commander console's Navigation page the passenger sees the Shepherd's chart and ship log,
// with a line saying why. The console's visible Back control is checked too.
//
// N8: the Wolf Commander's console (/replacement/wolf-commander) mounts the console DRADIS with no
// plot. The DRADIS says why there are no ship positions instead of only "LOCAL FIX UNAVAILABLE",
// and (review F4) marks no fallback ship at its centre.
//
// Review F2: the passenger's console reads the plot of the part they stand with. The harness serves
// that plot (the Shepherd's part) through the client's real command transport, so the console DRADIS
// is checked with a real sample: its AEGIS is not in that part, so it says it has no local fix and
// why, instead of calling an empty plot around the AEGIS a local plot.
//
// Review F5: in the compact DRADIS no word of either reason may sit under the Zoom control. Each
// word's glyph box is measured against Zoom's box. A passenger with a long ship name (the
// Refinery 124) is checked as well as the AEGIS one. Re-check 3 N9 (#645, 0.5.97): each of the
// seven ship names is also set in the compact reason in place, so a name that wraps further (the
// Icebreaker's six lines in WebKit) is checked against Zoom too.
//
// Run: node scripts/prompt-645-plot-views-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit instead of Chromium; PROMPT_645_WEBKIT_EXECUTABLE points at an
// installed WebKit build. PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-plot-views-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-645-plot-views';
const UID = 'prompt-645-plot-reader';
const STAMP = '2026-12-04T12:00:00.000Z';
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const aboardCopy = (ship) => 'You are aboard the Shepherd, so this chart and ship log show the Shepherd. ' +
  `The ${ship} is in another part of the fleet.`;
// Review F5: the compact DRADIS gives each reason in short form, clear of Zoom; expanded, the full sentence.
const DRADIS_COPY = { compact: 'No positions. Your role serves no ship.',
  expanded: 'No ship positions. Your role no longer serves a ship.' };
const noFixCopy = (ship) => ({ compact: `No local fix. The ${ship} is not in your part of the fleet.`,
  expanded: `Local fix unavailable. The ${ship} is not in your part of the fleet.` });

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

const header = () => ({
  id: SESSION_ID, name: 'Plot views review', joinCode: '6451', phase: 'active',
  ownerUid: 'prompt-645-gm', createdAt: STAMP, updatedAt: STAMP, currentTurn: 4, chartId: 'A',
  activeRoleIds: ['admiral', 'wing-commander', 'shepherd-captain', 'refinery-124-engineer'],
  activeVesselIds: ['aegis', 'shepherd', 'refinery-124'],
  fleetPartitionRevision: 2,
});

const member = (fields) => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Reader', role: 'player',
  joinedAt: STAMP, connected: true, ...fields });

// The server's projection for a passenger berthed on the Shepherd (berth-first, #645 SP-O1).
const shepherdBerth = {
  groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], shipId: 'shepherd', currentCoordinate: '1413',
  knownCoordinates: ['0000', '1413'], knownSystems: { 'system-01': '0000', 'system-02': '1413' },
  pursuitDistance: 1, pursuitValue: 3, navigationLogs: [], revision: 4,
};

// The plot the server samples for the Shepherd's part.
const shepherdPartPlot = { groupId: 'fleet-2', sampledAt: STAMP, navigationRevision: 4, fleetPartitionRevision: 2,
  ships: [{ shipId: 'shepherd', fleetGroupId: 'fleet-2', coordinate: '1413' }], transits: [], dockedShuttles: [] };
const passenger = (name, shipId, shipName, roleId) => ({ name, route: `#/ships/${shipId}/roles/${roleId}`, shipName,
  me: member({ fleetGroupId: 'fleet-2', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId }),
  discovery: shepherdBerth, plot: shepherdPartPlot });

const VIEWS = [
  passenger('taxi-passenger', 'aegis', 'AEGIS', 'wing-commander'),
  passenger('refinery-passenger', 'refinery-124', 'Refinery 124', 'refinery-124-engineer'),
  { name: 'wolf-commander', route: '#/replacement/wolf-commander',
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: null, activeConsoleRoleId: null,
      replacementRoleId: 'wolf-commander', replacementStatus: null }),
    discovery: { groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], knownCoordinates: ['0000'],
      knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision: 4 } },
];

async function layoutProblems(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1
    ? [`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`] : []);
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
    window.__p645PlotReads = 0;
    const send = callableCommandTransport.call.bind(callableCommandTransport);
    callableCommandTransport.call = async (callable, payload) => {
      if (callable === 'readFleetGroupNavigation' && fixture.plot) {
        window.__p645PlotReads += 1;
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
    window.__p645Reconciled = reconciled;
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
    window.__p645Keeper = setInterval(apply, 200);
  }, { header: header(), me: view.me, discovery: view.discovery, plot: view.plot ?? null });
  await page.evaluate((route) => { window.location.hash = route; }, view.route);
  await page.waitForTimeout(1_200);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
}

async function fontSize(locator) {
  return locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
}

async function checkPassenger(page, label, view) {
  // The ship console's visible route back to its parent is "View ship consoles".
  const back = page.getByRole('link', { name: /view ship consoles/i }).first();
  if (!(await back.isVisible())) throw new Error(`${label}: no visible Back control on the console.`);
  const navigationTab = page.getByRole('tab', { name: 'Navigation' }).or(page.getByRole('button', { name: 'Navigation' })).first();
  await navigationTab.waitFor({ state: 'visible', timeout: 15_000 });
  await navigationTab.click();
  const status = page.locator('.ship-navigation-workspace [role="status"]').filter({ hasText: 'You are aboard' });
  await status.first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  // The console status style sets the line in capitals; compare the words, not the rendering case.
  const statusText = (await status.count()) > 0 ? ((await status.first().textContent()) ?? '').replace(/\s+/g, ' ').trim() : '';
  if (statusText !== aboardCopy(view.shipName)) throw new Error(`${label}: the aboard line reads "${statusText}".`);
  const log = page.getByRole('region', { name: 'Shepherd ship log' });
  if (!(await log.isVisible())) throw new Error(`${label}: the Shepherd ship log is not shown.`);
  if (await page.getByRole('region', { name: `${view.shipName} ship log` }).count() > 0) {
    throw new Error(`${label}: the ${view.shipName} ship log is still shown to the passenger.`);
  }
  const size = await fontSize(status.first());
  if (size < 12) throw new Error(`${label}: the aboard line is ${size}px.`);
  await status.first().scrollIntoViewIfNeeded();
  return { statusText, size };
}

async function checkDradisReason(page, label, copy) {
  const plot = page.locator('.ship-plot[data-aboard="true"]');
  await plot.waitFor({ state: 'visible', timeout: 15_000 });
  const status = plot.locator('.ship-plot__withheld-status[role="status"]');
  await status.first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
  const count = await status.count();
  const label_ = (await plot.locator('.ship-plot__label').count()) > 0
    ? ((await plot.locator('.ship-plot__label').first().textContent()) ?? '').trim() : '';
  const statusText = count > 0 ? (await status.first().innerText()).replace(/\s+/g, ' ').trim() : '';
  if (statusText.toLowerCase() !== copy.compact.toLowerCase()) {
    throw new Error(`${label}: the DRADIS says "${statusText || label_}", not "${copy.compact}".`);
  }
  const size = await fontSize(status.first());
  if (size < 12) throw new Error(`${label}: the DRADIS reason is ${size}px.`);
  const [box, plotBox] = [await status.first().boundingBox(), await plot.boundingBox()];
  if (!box || !plotBox || box.x < plotBox.x - 1 || box.x + box.width > plotBox.x + plotBox.width + 1 ||
      box.y < plotBox.y - 1 || box.y + box.height > plotBox.y + plotBox.height + 1) {
    throw new Error(`${label}: the DRADIS reason overflows the DRADIS widget.`);
  }
  // The reason must not hide or block the DRADIS Zoom control.
  const zoom = plot.locator('.ship-plot__toggle').first();
  if (await zoom.count() > 0) {
    await zoom.scrollIntoViewIfNeeded();
    const reachable = await zoom.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === element || element.contains(hit);
    });
    if (!reachable) throw new Error(`${label}: the DRADIS reason covers the Zoom control.`);
    // Review F5: no word of the compact reason may sit under Zoom, which is drawn above it.
    const covered = await status.first().evaluate((element) => {
      const zoomBox = element.closest('.ship-plot').querySelector('.ship-plot__toggle').getBoundingClientRect();
      const words = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const match of node.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          for (const box of range.getClientRects()) {
            if (box.left < zoomBox.right && zoomBox.left < box.right && box.top < zoomBox.bottom && zoomBox.top < box.bottom) {
              words.push(match[0]);
              break;
            }
          }
        }
      }
      return words;
    });
    if (covered.length > 0) throw new Error(`${label}: Zoom covers "${covered.join(' ')}" of the compact DRADIS reason.`);
    // Re-check 3 N9: the views render two of the seven ship names, but a longer name wraps further.
    // Each name is set in a copy of the reason, in the reason's own place and style, and no word of
    // it may sit under Zoom.
    if (copy.namedShip) {
      const shipNames = await page.evaluate(async () => Object.values((await import('/src/data/shipNames.ts')).SHIP_NAMES));
      if (shipNames.length !== 7) throw new Error(`${label}: expected the seven ship names, found ${shipNames.length}.`);
      const reasons = shipNames.map((name) => noFixCopy(name).compact);
      const coveredNames = await status.first().evaluate((element, reasons) => {
        const zoomBox = element.closest('.ship-plot').querySelector('.ship-plot__toggle').getBoundingClientRect();
        const found = [];
        element.style.visibility = 'hidden';
        for (const reason of reasons) {
          const named = element.cloneNode(false);
          named.removeAttribute('role');
          named.style.visibility = 'visible';
          named.textContent = reason;
          element.after(named);
          const node = named.firstChild;
          for (const match of reason.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            if ([...range.getClientRects()].some((box) => box.left < zoomBox.right && zoomBox.left < box.right &&
              box.top < zoomBox.bottom && zoomBox.top < box.bottom)) found.push(`"${match[0]}" of "${reason}"`);
          }
          named.remove();
        }
        element.style.visibility = '';
        return found;
      }, reasons);
      if (coveredNames.length > 0) throw new Error(`${label}: Zoom covers ${coveredNames.join(', ')}.`);
    }
  }
  await plot.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-compact.png`) });
  // Expanded, the reason still shows and keeps clear of Close DRADIS and the coordinate readout.
  await plot.locator('.ship-plot__toggle').first().click();
  const close = page.getByRole('button', { name: 'Close DRADIS' });
  await close.waitFor({ state: 'visible', timeout: 10_000 });
  const expandedText = ((await status.first().innerText()) ?? '').replace(/\s+/g, ' ').trim();
  if (expandedText.toLowerCase() !== copy.expanded.toLowerCase()) {
    throw new Error(`${label}: the expanded DRADIS says "${expandedText}", not "${copy.expanded}".`);
  }
  const expandedBox = await status.first().boundingBox();
  if (!expandedBox) throw new Error(`${label}: the DRADIS reason is gone when the DRADIS is expanded.`);
  const overlaps = (a, b) => !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
  for (const [name, other] of [['Close DRADIS', close],
    ['the coordinate readout', plot.locator('.ship-plot__galactic-coordinate').first()]]) {
    if (await other.count() > 0 && overlaps(expandedBox, await other.boundingBox())) {
      throw new Error(`${label}: the expanded DRADIS reason overlaps ${name}.`);
    }
  }
  await page.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-expanded.png`) });
  await close.click();
  return { statusText, size };
}

async function checkPassengerDradis(page, label, view) {
  const reads = await page.evaluate(() => window.__p645PlotReads);
  if (!(reads > 0)) throw new Error(`${label}: the console never read the part's plot, so the DRADIS was not checked with one.`);
  return checkDradisReason(page, label, { ...noFixCopy(view.shipName), namedShip: true });
}

async function checkWolfCommander(page, label) {
  // Review F4: an ended role's DRADIS marks no fallback ship at its centre, under the reason.
  const centre = page.locator('.ship-plot[data-aboard="true"] .contact-plot__origin');
  if (await centre.count() > 0) {
    throw new Error(`${label}: the DRADIS still marks ${((await centre.first().textContent()) ?? '').trim()} at its centre.`);
  }
  const { statusText, size } = await checkDradisReason(page, label, DRADIS_COPY);
  const back = page.getByRole('link', { name: 'Back to fleet' });
  if (!(await back.isVisible())) throw new Error(`${label}: no visible Back to fleet control.`);
  return { statusText, size };
}

async function main() {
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
        for (const view of VIEWS) {
          const label = `${ENGINE} ${viewport.name} ${viewport.width}x${viewport.height} ${text.name} ${view.name}`;
          const { context, page, pageErrors } = await openView(browser, appUrl, viewport, text, view);
          try {
            const result = view.plot
              ? { dradis: await checkPassengerDradis(page, label, view), ...(await checkPassenger(page, label, view)) }
              : await checkWolfCommander(page, label);
            const problems = await layoutProblems(page);
            if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}`);
            if (pageErrors.length > 0) throw new Error(`${label}: page errors ${pageErrors.join(' | ')}`);
            await page.screenshot({ path: resolve(OUTPUT_DIR, `${ENGINE}-${view.name}-${viewport.name}-${text.name}.png`) });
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
