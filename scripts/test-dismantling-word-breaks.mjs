#!/usr/bin/env node
// Rendered check for the permissioned dismantling panel's words (#617). In the real app shell (the dev
// server's routes, header and consoles) with a prepared, offline session held live, the craft holder's
// panel must keep every word whole: no word may break where no hyphen is shown, the panel must not
// hide or widen past its frame, and the page must not scroll sideways. Phone at 320 px with 200% text,
// 1440x900 and 844x390, in Chromium and in WebKit (when it launches).
//
// Run from the worktree root: node scripts/test-dismantling-word-breaks.mjs
// DISMANTLING_WORDS_ENGINES=chromium,webkit (default both), DISMANTLING_WORDS_WEBKIT_EXECUTABLE=<pw_run.sh>,
// DISMANTLING_WORDS_REQUIRE_WEBKIT=1 fails instead of skipping when WebKit cannot launch,
// DISMANTLING_WORDS_EVIDENCE_DIR=<dir> for screenshots and evidence.json.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { withViteCacheServer } from './vite-cache-server.mjs';
import { measureWordBreaks, shownSplit, unhyphenatedSplits } from './large-text-measure.mjs';

const EVIDENCE = resolve(process.env.DISMANTLING_WORDS_EVIDENCE_DIR ?? '/tmp/dismantling-word-breaks');
const ENGINES = (process.env.DISMANTLING_WORDS_ENGINES ?? 'chromium,webkit').split(',').map((name) => name.trim());
const VIEWPORTS = [
  { name: 'phone-320-200pct', width: 320, height: 740, root: '32px' },
  { name: 'desktop-1440', width: 1440, height: 900, root: null },
  { name: 'short-landscape-844', width: 844, height: 390, root: null },
];
const UID = 'dismantling-words-player';
const SESSION_ID = 'dismantling-words';
const STAMP = '2026-12-06T09:00:00.000Z';
const PANEL = 'section.permissioned-dismantling';
// Everything a player reads in the panel; a closed select shows one clipped line by design.
const PANEL_TEXT = 'p, h3, label, button, strong, span, li';

function session(now, extra) {
  return {
    id: SESSION_ID, name: 'Dismantling words review', joinCode: '6170', phase: 'active', ownerUid: 'words-gm',
    createdAt: STAMP, updatedAt: new Date(now).toISOString(), currentTurn: 3, chartId: 'A',
    turnPhase: {
      turn: 3, teamPhaseEndsAt: new Date(now + 3_600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 7_200_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    playerDiscovery: { groupId: 'fleet-1', fleetGroupVesselIds: extra.activeVesselIds, knownCoordinates: [],
      knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 1 },
    ...extra,
  };
}

const me = (roleId) => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Reviewer', role: 'player', seatId: roleId,
  assignedRoleId: roleId, activeConsoleRoleId: roleId, joinedAt: STAMP, connected: true, fleetGroupId: 'fleet-1' });

const held = (craftId, roleId, shipId) => ({
  shuttleControl: { [craftId]: { shuttleId: craftId, ownerRoleId: roleId, ownerUid: UID, holderUid: UID, revision: 1 } },
  shuttleDockings: [{ shuttleId: craftId, shipId, dockedAt: STAMP }],
  shipDamage: { [shipId]: { damagedSystemIds: [], destroyed: false } },
});

const SCENES = [
  {
    // A request restored after a reload keeps its exact retry, beside the fleet pause line.
    name: 'macaw-retry-paused', route: '/shuttles/macaw',
    storage: { [`permissioned-dismantling:v1:${SESSION_ID}:${UID}:macaw`]: JSON.stringify({
      proposalId: 'words-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
    }) },
    fixture: (now) => ({
      session: session(now, { capybaraEnabled: true, activeRoleIds: ['admiral', 'capybara-captain'],
        activeVesselIds: ['aegis', 'capybara'], ...held('macaw', 'capybara-captain', 'capybara'),
        pursuitEmergencyWindow: { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3, openedAt: STAMP } }),
      me: me('capybara-captain'),
    }),
  },
  {
    name: 'macaw-proposal', route: '/shuttles/macaw',
    fixture: (now) => ({
      session: session(now, { capybaraEnabled: true, activeRoleIds: ['admiral', 'capybara-captain'],
        activeVesselIds: ['aegis', 'capybara'], ...held('macaw', 'capybara-captain', 'capybara') }),
      me: me('capybara-captain'),
    }),
  },
  {
    name: 'philia-proposal', route: '/shuttles/philia',
    fixture: (now) => ({
      session: session(now, { activeRoleIds: ['admiral', 'dione-engineer'],
        activeVesselIds: ['aegis', 'dione'], ...held('philia', 'dione-engineer', 'dione') }),
      me: me('dione-engineer'),
    }),
  },
];

async function openScene(browser, appUrl, viewport, scene) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addInitScript(({ timestamp, root, storage }) => {
    localStorage.setItem('dow-new-eden-session', JSON.stringify({ state: {}, version: 1 }));
    localStorage.setItem('dow-new-eden-session-waiver', JSON.stringify({ acknowledgedAt: timestamp, termsVersion: 'code-of-conduct-v1' }));
    localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({ acknowledgedAt: timestamp, choice: 'reduce' }));
    for (const [key, value] of Object.entries(storage ?? {})) sessionStorage.setItem(key, value);
    if (root) {
      const apply = () => { document.documentElement.style.fontSize = root; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => { if (document.documentElement) { apply(); observer.disconnect(); } })
        .observe(document, { childList: true });
    }
  }, { timestamp: Date.now(), root: viewport.root, storage: scene.storage });
  await context.route('**/*', (route) => new URL(route.request().url()).origin === appUrl
    ? route.continue() : route.abort('internetdisconnected'));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${appUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-motion]').first().waitFor({ state: 'visible', timeout: 30_000 });
  // Hold the prepared session live, as a connected player's console is.
  await page.evaluate(async (data) => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    const apply = () => {
      const state = useSessionStore.getState();
      if (state.session?.id !== data.session.id) state.setIdentity(data.session, data.me);
      if (state.mode !== 'console') state.setMode('console');
      if (state.connection !== 'live') state.setConnection('live');
      if (state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (state.communicationError) state.setCommunicationError(null);
    };
    apply();
    window.__dismantlingWordsKeeper = setInterval(apply, 200);
  }, scene.fixture(Date.now()));
  await page.evaluate((route) => { window.location.hash = `#${route}`; }, scene.route);
  await page.locator(PANEL).first().waitFor({ state: 'visible', timeout: 15_000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  return { context, page, pageErrors };
}

async function measurePanel(page) {
  return page.evaluate((selector) => {
    const panel = document.querySelector(selector);
    const frame = panel.getBoundingClientRect();
    const outside = [];
    for (const element of panel.querySelectorAll('p, h3, label, button, select, strong')) {
      const box = element.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      if (box.left < frame.left - 1 || box.right > frame.right + 1) {
        outside.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}" ${Math.round(box.left)}-${Math.round(box.right)} outside ${Math.round(frame.left)}-${Math.round(frame.right)}`);
      }
    }
    return {
      sideways: document.documentElement.scrollWidth - innerWidth,
      panelOverflow: panel.scrollWidth - panel.clientWidth,
      outside,
      text: panel.innerText.length,
    };
  }, PANEL);
}

async function launch(name) {
  if (name === 'webkit') {
    const executablePath = process.env.DISMANTLING_WORDS_WEBKIT_EXECUTABLE;
    return webkit.launch(executablePath ? { executablePath } : {});
  }
  return chromium.launch({ headless: true, args: ['--font-render-hinting=none'] });
}

await mkdir(EVIDENCE, { recursive: true });
const failures = [];
const evidence = [];
const ran = { chromium: 0, webkit: 0 };
await withViteCacheServer('dismantling-words-vite-', {
  configFile: resolve('vite.config.ts'), logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
}, async (devServer) => {
  await devServer.listen();
  const appUrl = `http://127.0.0.1:${devServer.httpServer.address().port}`;
  for (const engineName of ENGINES) {
    let browser;
    try {
      browser = await launch(engineName);
    } catch (error) {
      const message = `${engineName} did not launch: ${error.message.split('\n')[0]}`;
      if (engineName === 'webkit' && process.env.DISMANTLING_WORDS_REQUIRE_WEBKIT !== '1') {
        console.log(`skip ${message}`);
        continue;
      }
      failures.push(message);
      continue;
    }
    try {
      for (const scene of SCENES) {
        for (const viewport of VIEWPORTS) {
          const label = `${engineName} ${scene.name} ${viewport.name}`;
          const { context, page, pageErrors } = await openScene(browser, appUrl, viewport, scene);
          try {
            const splits = unhyphenatedSplits(await measureWordBreaks(page, PANEL_TEXT, PANEL));
            const measures = await measurePanel(page);
            const problems = [
              ...splits.map((split) => `splits ${shownSplit(split)}`),
              ...measures.outside,
              ...(measures.sideways > 0 ? [`page scrolls ${measures.sideways}px sideways`] : []),
              ...(measures.panelOverflow > 1 ? [`panel hides ${measures.panelOverflow}px of its content`] : []),
              ...pageErrors.map((error) => `page error: ${error}`),
            ];
            await page.locator(PANEL).first().screenshot({
              path: `${EVIDENCE}/${engineName}-${scene.name}-${viewport.name}.png` });
            evidence.push({ label, measures, splits: splits.map(shownSplit), pageErrors });
            ran[engineName] += 1;
            console.log(`${problems.length ? 'FAIL' : 'ok  '} ${label}${problems.length ? `\n     ${problems.join('\n     ')}` : ''}`);
            for (const problem of problems) failures.push(`${label}: ${problem}`);
          } finally {
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
});
await writeFile(`${EVIDENCE}/evidence.json`, JSON.stringify({ evidence, failures }, null, 2));
console.log(`Chromium: ${ran.chromium} ran // WebKit: ${ran.webkit} ran // ${failures.length} problems`);
if (failures.length > 0) process.exitCode = 1;
