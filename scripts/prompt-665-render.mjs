#!/usr/bin/env node
// Rendered check (#665) in the real app shell: the dev server's routes, header, ticker
// and console chrome, with a prepared live session injected into the store. While a
// pursuit-10 window is offered, the facilitator's emergency window lists, for each ship
// still at pursuit 10, the pursuit each destination would leave it at, and the caught
// ship's own Jump Drive console offers its emergency jump and shows its own list, even
// after another ship of its part jumped and lowered the part's pursuit to 9.
// Run: node scripts/prompt-665-render.mjs
// PROMPT_665_EVIDENCE_DIR=<dir> sets where the screenshots and evidence.json are saved.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_665_EVIDENCE_DIR ?? '/tmp/prompt-665-render');
const ENGINE = process.env.PROMPT_665_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-665-render';
const UID = 'prompt-665-reader';
const STAMP = '2026-12-03T12:00:00.000Z';

// The AEGIS took its emergency jump one system out (5143); the Shepherd is still at 0000,
// at pursuit 10, while its part's score follows the AEGIS to 9. These are the chart-A
// depths from 0000 worked by hand: pursuit 10 minus the destination's depth.
const SHEPHERD_DESTINATIONS = [
  ['5143', 9], ['1413', 9], ['9997', 8], ['6837', 8], ['0488', 8], ['6931', 7], ['4454', 7],
  ['4753', 6], ['1096', 6], ['6964', 6], ['2580', 5], ['3068', 5], ['0853', 5], ['6943', 5],
  ['6798', 4], ['8378', 4], ['1964', 4], ['1380', 3], ['1836', 3], ['0408', 3], ['4888', 3],
].map(([coordinate, pursuitValue]) => ({ coordinate, pursuitValue }));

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

function baseSession() {
  return {
    id: SESSION_ID, name: 'Emergency jump review', joinCode: '6650', phase: 'active',
    ownerUid: UID, createdAt: STAMP, updatedAt: STAMP, currentTurn: 4, chartId: 'A',
    activeRoleIds: ['admiral', 'shepherd-scientist'], activeVesselIds: ['aegis', 'shepherd'],
    pursuitEmergencyWindow: { type: 'pursuit-emergency-window', status: 'offered', cycle: 4, openedAt: STAMP },
    shipJumpStates: { aegis: { lastJumpTurn: 4, emergencyJumpUsed: true } },
    shipGalacticCoordinates: { aegis: '5143', shepherd: '0000' },
  };
}

const facilitatorView = () => ({
  route: '/gm',
  session: {
    ...baseSession(),
    pursuitGroups: { 'fleet-1': 9 },
    shipFleetGroupIds: { aegis: 'fleet-1', shepherd: 'fleet-1' },
    pursuitEmergencyWindowAuthority: {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 4, openedAt: STAMP,
      navigationRevision: 12, groupIds: ['fleet-1'],
    },
    pursuitEmergencyDestinations: { shepherd: SHEPHERD_DESTINATIONS },
  },
  me: { uid: UID, sessionId: SESSION_ID, displayName: 'Facilitator', role: 'gm', joinedAt: STAMP },
  extra: { mode: 'gm', gmAccessAuthenticatedAt: Date.now(),
    gmInstance: { id: 'bridge', sessionId: SESSION_ID, uid: UID, claimedAt: STAMP } },
  ready: 'section[aria-label="Pursuit emergency decision"]',
});

const shipView = () => ({
  route: '/ships/shepherd/roles/shepherd-scientist',
  session: {
    ...baseSession(),
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['aegis', 'shepherd'], shipId: 'shepherd',
      currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: {}, pursuitDistance: 0,
      pursuitValue: 9, navigationLogs: [], revision: 12, emergencyJumpDestinations: SHEPHERD_DESTINATIONS,
    },
  },
  me: { uid: UID, sessionId: SESSION_ID, displayName: 'Shepherd scientist', role: 'player',
    seatId: 'shepherd-scientist', assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    fleetGroupId: 'fleet-1', joinedAt: STAMP },
  extra: { mode: 'console', gmInstance: null, gmAccessAuthenticatedAt: null },
  ready: '.console-workspace .jump-drive',
});

/** The rows of a destination list: each "Pursuit N" term with the coordinates it lists. */
async function destinationRows(page, listSelector) {
  return page.evaluate((selector) => {
    const list = document.querySelector(selector);
    if (!list) return null;
    return [...list.querySelectorAll('dt')].map((term) => ({
      term: term.textContent.trim(), coordinates: (term.nextElementSibling?.textContent ?? '').match(/\d{4}/g) ?? [],
    }));
  }, listSelector);
}

async function layoutProblems(page, selector) {
  return page.evaluate((selector) => {
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    const target = document.querySelector(selector);
    if (!target) return [...problems, `missing ${selector}`];
    const box = target.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`${selector} spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    for (const element of target.querySelectorAll('dt, dd, p, h2, h3, button')) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 2) continue;
      if (rect.right > box.right + 1 || element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" overflows`);
      }
    }
    return problems;
  }, selector);
}

function expectRows(rows, label) {
  if (!rows) throw new Error(`${label}: the destination list is missing.`);
  const three = rows.find((row) => row.term === 'Pursuit 3');
  if (!three || !three.coordinates.includes('1836')) {
    throw new Error(`${label}: no "Pursuit 3" row lists 1836: ${JSON.stringify(rows)}`);
  }
  const listed = rows.flatMap((row) => row.coordinates).sort();
  if (listed.length !== 21 || new Set(listed).size !== 21) {
    throw new Error(`${label}: expected all 21 reachable systems once each: ${JSON.stringify(rows)}`);
  }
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
    const apply = () => {
      const state = useSessionStore.getState();
      if (state.session?.id !== fixture.session.id || state.session?.pursuitEmergencyWindow === undefined) {
        state.setIdentity(fixture.session, fixture.me);
        useSessionStore.setState(fixture.extra);
      }
      if (state.connection !== 'live') state.setConnection('live');
      if (state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (state.communicationError) state.setCommunicationError(null);
    };
    apply();
    window.__p665Keeper = setInterval(apply, 200);
  }, { session: view.session, me: view.me, extra: view.extra });
  await page.evaluate((route) => { window.location.hash = `#${route}`; }, view.route);
  await page.locator(view.ready).first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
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
    // Review 9: the rendered check runs in both engines, chosen by PROMPT_665_ENGINE (chromium or webkit).
    // PROMPT_665_WEBKIT_EXECUTABLE points at an installed WebKit build, as the other WebKit proofs allow.
    browser = ENGINE === 'webkit' ? await webkit.launch({ headless: true,
      ...(process.env.PROMPT_665_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_665_WEBKIT_EXECUTABLE } : {}) })
      : await chromium.launch({ headless: true, args: ['--font-render-hinting=none'] });
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT_SIZES) {
        const label = `${ENGINE} ${viewport.name} ${viewport.width}x${viewport.height} ${text.name}`;
        for (const [name, make] of [['facilitator', facilitatorView], ['ship', shipView]]) {
          const view = make();
          const { context, page, pageErrors } = await openView(browser, appUrl, viewport, text, view);
          try {
            const record = { engine: ENGINE, view: name, viewport: viewport.name, text: text.name };
            if (name === 'facilitator') {
              const list = 'section[aria-label="Pursuit emergency decision"] [aria-label="Shepherd emergency destinations"]';
              await page.locator(list).waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
              const rows = await destinationRows(page, list);
              expectRows(rows, `${label} facilitator`);
              const aegisListed = await page.locator('[aria-label="AEGIS emergency destinations"]').count();
              if (aegisListed !== 0) throw new Error(`${label} facilitator: the AEGIS, no longer at 10, is listed.`);
              // Review 9 N5: no one is at a Shepherd console, so the facilitator is told how to resolve it.
              const shepherd = await page.locator('[aria-label="Shepherd at pursuit 10"]').textContent();
              if (!shepherd?.includes('No crew aboard // take its console or end the pursuit-limit run.')) {
                throw new Error(`${label} facilitator: the crewless Shepherd is not called out: ${shepherd}`);
              }
              await page.locator(list).scrollIntoViewIfNeeded();
              record.problems = await layoutProblems(page, 'section[aria-label="Pursuit emergency decision"]');
            } else {
              const drive = page.locator('.console-workspace .jump-drive').first();
              const emergency = drive.getByRole('button', { name: /^Emergency jump to \d{4}$/ });
              if (await emergency.count() !== 1) throw new Error(`${label} ship: the offered emergency jump is not available.`);
              const list = '.console-workspace .jump-drive [aria-label="Pursuit after an emergency jump"]';
              const rows = await destinationRows(page, list);
              expectRows(rows, `${label} ship`);
              // Review 9 N7: the crew's own list qualifies unexplored systems without naming any.
              const guidance = await page.locator(list).textContent();
              if (!guidance?.includes('Unexplored systems show the usual reduction.')) {
                throw new Error(`${label} ship: the unexplored-system qualifier is missing.`);
              }
              await page.locator(list).scrollIntoViewIfNeeded();
              record.problems = await layoutProblems(page, '.console-workspace .jump-drive');
            }
            if (record.problems.length > 0) throw new Error(`${label} ${name}: ${record.problems.join('; ')}`);
            if (pageErrors.length > 0) throw new Error(`${label} ${name}: page errors ${pageErrors.join(' | ')}`);
            await page.screenshot({ path: resolve(OUTPUT_DIR, `${ENGINE}-${name}-${viewport.name}-${text.name}.png`) });
            evidence.push(record);
            console.log(`passed: ${label} ${name}`);
          } catch (error) {
            await page.screenshot({ path: resolve(OUTPUT_DIR, `failed-${ENGINE}-${name}-${viewport.name}-${text.name}.png`) })
              .catch(() => undefined);
            failures.push(error instanceof Error ? error.message : String(error));
            console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
          } finally {
            await context.close();
          }
        }
      }
    }
    writeFileSync(resolve(OUTPUT_DIR, `evidence-${ENGINE}.json`), `${JSON.stringify({ evidence, failures }, null, 2)}\n`);
  } finally {
    await browser?.close();
    vite.kill('SIGTERM');
  }
  if (failures.length > 0) {
    console.error(`${failures.length} rendered check(s) failed.`);
    process.exitCode = 1;
  }
}

await main();
