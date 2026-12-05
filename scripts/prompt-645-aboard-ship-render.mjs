#!/usr/bin/env node
// Rendered check (#645, aboard-ship lane) in the real app shell: the dev server's routes, header, ticker,
// console DRADIS and console chrome, with a prepared live session reconciled through the client's own
// `reconcileSession` before the store holds it (the method of prompt-645-plot-views-render.mjs).
//
// Item 1: a taxi passenger (the Wing Commander, whose AEGIS is in the other part of the fleet) is aboard the
// Shepherd. Their console's telemetry names the Shepherd and its coordinates (1413), says why, and reads no 0000.
// Item 3 (re-check O4): consoles with no ship under them, the union console and the Press shuttle while it is
// not docked, mark no ship at the DRADIS centre and say why, compact and expanded, clear of Zoom.
// Item 4 (from #654): a late joiner held for placement who types the Press route sees the closed Press card
// with its reason and a visible way back, and no console DRADIS.
//
// Run: node scripts/prompt-645-aboard-ship-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit; PROMPT_645_WEBKIT_EXECUTABLE points at an installed WebKit build.
// PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { selectRenderViews } from './render-view-filter.mjs';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-aboard-ship-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-645-aboard-ship';
const UID = 'prompt-645-aboard-reader';
const STAMP = '2026-12-04T12:00:00.000Z';
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const HELD_REASON = 'Press opens once the facilitator places you in your part of the fleet.';
const TELEMETRY_STATUS = 'You are aboard the Shepherd. The AEGIS is in another part of the fleet, so its fuel and ' +
  'damage are unavailable here.';
const UNION_COPY = { compact: 'No local fix. This console has no ship.',
  expanded: 'Local fix unavailable. The Joint Engineering Union console has no ship of its own.' };
const PRESS_UNDOCKED_COPY = { compact: 'No local fix. This shuttle is not docked.',
  expanded: 'Local fix unavailable. The SNN Press Shuttle is not docked with a ship.' };
const UNION_ROLE = 'joint-engineering-shepherd-icebreaker';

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


const header = (fields = {}) => ({
  id: SESSION_ID, name: 'Aboard ship review', joinCode: '6452', phase: 'active',
  ownerUid: 'prompt-645-gm', createdAt: STAMP, updatedAt: STAMP, currentTurn: 4, chartId: 'A',
  activeRoleIds: ['admiral', 'wing-commander', 'shepherd-captain', 'refinery-124-engineer', UNION_ROLE],
  activeVesselIds: ['aegis', 'shepherd', 'refinery-124'], pressEnabled: true,
  fleetPartitionRevision: 2, ...fields,
});

const member = (fields) => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Reader', role: 'player',
  joinedAt: STAMP, connected: true, ...fields });

// The server's projection for a passenger berthed on the Shepherd (berth-first, #645 SP-O1).
const shepherdBerth = {
  groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], shipId: 'shepherd', currentCoordinate: '1413',
  knownCoordinates: ['0000', '1413'], knownSystems: { 'system-01': '0000', 'system-02': '1413' },
  pursuitDistance: 1, pursuitValue: 3, navigationLogs: [], revision: 4,
};
const fleetOneProjection = { groupId: 'fleet-1', fleetGroupVesselIds: ['aegis', 'shepherd', 'refinery-124'],
  knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision: 4 };

const VIEWS = [
  { name: 'taxi-passenger-telemetry', kind: 'telemetry', route: '#/ships/aegis/roles/wing-commander',
    header: header({ broadcastAudience: { vesselIds: ['shepherd'] } }),
    me: member({ fleetGroupId: 'fleet-2', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander' }), discovery: shepherdBerth },
  { name: 'union-console', kind: 'dradis', copy: UNION_COPY, back: 'Back to role selection',
    route: `#/union/roles/${UNION_ROLE}`, header: header({ fleetPartitionRevision: undefined }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: UNION_ROLE, seatId: UNION_ROLE, activeConsoleRoleId: UNION_ROLE }),
    discovery: fleetOneProjection },
  { name: 'press-undocked', kind: 'dradis', copy: PRESS_UNDOCKED_COPY, back: 'Back to Independent Stations', route: '#/press',
    header: header({ fleetPartitionRevision: undefined, pressClaimed: true, shuttleDockings: [] }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: null, seatId: 'press-officer', activeConsoleRoleId: 'press-officer' }),
    discovery: fleetOneProjection },
  { name: 'held-joiner-press', kind: 'held', route: '#/press',
    header: header({ broadcastAudience: { vesselIds: [] } }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: null, seatId: null, activeConsoleRoleId: null }),
    discovery: { groupId: 'fleet-1', knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 4 } },
];

async function layoutProblems(page) {
  return page.evaluate(() => {
    if (document.documentElement.scrollWidth <= innerWidth + 1) return [];
    // Name the deepest unclipped elements past the right edge, so an overflow can be traced to its source.
    const clipped = (element) => {
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (['hidden', 'clip'].includes(getComputedStyle(parent).overflowX)) return true;
      }
      return false;
    };
    const past = [...document.querySelectorAll('body *')].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.right > innerWidth + 1 && !clipped(element) &&
        ![...element.children].some((child) => child.getBoundingClientRect().right > innerWidth + 1);
    }).slice(0, 4).map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}` +
      ` right ${Math.round(element.getBoundingClientRect().right)}`);
    return [`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px (${past.join('; ')})`];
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
  }, { header: view.header, me: view.me, discovery: view.discovery, plot: view.plot ?? null });
  await page.evaluate((route) => { window.location.hash = route; }, view.route);
  await page.waitForTimeout(1_200);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
}

async function fontSize(locator) {
  return locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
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


async function reading(page, label) {
  const term = page.locator('.console-workspace__telemetry dt', { hasText: new RegExp(`^${label}$`) }).first();
  if (await term.count() === 0) return undefined;
  return ((await term.locator('xpath=following-sibling::dd[1]').textContent()) ?? '').trim();
}

async function checkTelemetry(page, label) {
  const back = page.getByRole('link', { name: /view ship consoles/i }).first();
  await back.waitFor({ state: 'visible', timeout: 15_000 });
  const telemetry = page.locator('.console-workspace__telemetry').first();
  await telemetry.waitFor({ state: 'visible', timeout: 15_000 });
  const values = {
    aboard: await reading(page, 'Aboard'), coordinates: await reading(page, 'Galactic coordinates'),
    fuel: await reading(page, 'Fuel in stores'), damage: await reading(page, 'Damage state'),
  };
  const expected = { aboard: 'Shepherd', coordinates: '1413', fuel: 'Unavailable', damage: 'Unavailable' };
  for (const [key, value] of Object.entries(expected)) {
    if ((values[key] ?? '').toLowerCase() !== value.toLowerCase()) {
      throw new Error(`${label}: telemetry ${key} reads "${values[key]}", not "${value}".`);
    }
  }
  if (/\b0000\b/.test((await telemetry.innerText()) ?? '')) throw new Error(`${label}: the telemetry still reads 0000.`);
  const status = page.locator('.console-workspace__status [role="status"]').filter({ hasText: 'You are aboard' }).first();
  const statusText = ((await status.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  if (statusText !== TELEMETRY_STATUS) throw new Error(`${label}: the status line reads "${statusText}".`);
  if (!(await status.isVisible())) throw new Error(`${label}: the status line is not visible.`);
  const size = Math.min(await fontSize(status), await fontSize(telemetry.locator('dd').first()));
  if (size < 12) throw new Error(`${label}: telemetry or status text is ${size}px.`);
  await telemetry.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-telemetry.png`) });
  await back.focus();
  if (!(await back.evaluate((element) => element === document.activeElement))) {
    throw new Error(`${label}: the Back control does not take keyboard focus.`);
  }
  return { ...values, statusText, size };
}

async function checkNoShipDradis(page, label, view) {
  const plot = page.locator('.ship-plot[data-aboard="true"]');
  await plot.waitFor({ state: 'visible', timeout: 15_000 });
  const centre = plot.locator('.contact-plot__origin');
  if (await centre.count() > 0) {
    throw new Error(`${label}: the DRADIS still marks ${((await centre.first().textContent()) ?? '').trim()} at its centre.`);
  }
  const result = await checkDradisReason(page, label, view.copy);
  const back = page.getByRole('link', { name: view.back }).first();
  if (!(await back.isVisible())) throw new Error(`${label}: no visible ${view.back} control.`);
  await back.focus();
  if (!(await back.evaluate((element) => element === document.activeElement))) {
    throw new Error(`${label}: the Back control does not take keyboard focus.`);
  }
  return result;
}

async function checkHeldPress(page, label) {
  const card = page.getByRole('button', { name: 'Press Officer' });
  await card.waitFor({ state: 'visible', timeout: 15_000 });
  if (!(await card.isDisabled())) throw new Error(`${label}: the Press card is not closed.`);
  const reason = page.locator('#press-held-reason');
  const reasonText = ((await reason.textContent()) ?? '').trim();
  if (reasonText !== HELD_REASON || !(await reason.isVisible())) {
    throw new Error(`${label}: the Press card reason reads "${reasonText}".`);
  }
  const size = await fontSize(reason);
  if (size < 12) throw new Error(`${label}: the Press card reason is ${size}px.`);
  if (await page.getByRole('heading', { name: /system news network/i }).count() > 0) {
    throw new Error(`${label}: the Press console is shown.`);
  }
  if (await page.locator('.ship-plot[data-aboard="true"]').count() > 0) {
    throw new Error(`${label}: a console DRADIS is mounted over the closed Press card.`);
  }
  const back = page.getByRole('link', { name: 'Back to stations' });
  if (!(await back.isVisible())) throw new Error(`${label}: no visible Back to stations control.`);
  await back.focus();
  if (!(await back.evaluate((element) => element === document.activeElement))) {
    throw new Error(`${label}: Back to stations does not take keyboard focus.`);
  }
  const [cardBox, backBox] = [await card.boundingBox(), await back.boundingBox()];
  const viewport = page.viewportSize();
  if (!cardBox || !viewport || cardBox.x < 0 || cardBox.x + cardBox.width > viewport.width + 1) {
    throw new Error(`${label}: the Press card overflows the screen.`);
  }
  if (!backBox) throw new Error(`${label}: Back to stations has no box.`);
  return { reasonText, size };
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
            const result = view.kind === 'telemetry' ? await checkTelemetry(page, label)
              : view.kind === 'dradis' ? await checkNoShipDradis(page, label, view)
                : await checkHeldPress(page, label);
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
