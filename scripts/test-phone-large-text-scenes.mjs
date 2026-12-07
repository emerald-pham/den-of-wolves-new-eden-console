#!/usr/bin/env node
// Rendered large-text check for consoles found by the #679 round 14 render (#617): the facilitator's
// Voyage 33-0 movement workspace keeps every word whole, and the Gorgoneion Captain's brief does not
// scroll sideways or clip a Jump Drive reading. #682 round 2 adds the Endeavour Scientist's research
// progress, whose material costs keep each word whole. Real app shell (the dev server's routes, header and consoles) with a prepared session
// held live, while a pursuit emergency holds the fleet. 320 px with 200% text, 1440x900 and 844x390, in
// Chromium and in WebKit (when it launches).
//
// The offline seam lives only in this harness, as in the round 14 render: every request off the app's
// own origin is refused, the callable transport answers from the scene's fixture, and the named listener
// functions call back with the scene's fixture. Every other function runs unchanged.
//
// Run from the worktree root: node scripts/test-phone-large-text-scenes.mjs
// PHONE_SCENES_ENGINES=chromium,webkit (default both), PHONE_SCENES_WEBKIT_EXECUTABLE=<pw_run.sh>,
// PHONE_SCENES_REQUIRE_WEBKIT=1 fails instead of skipping when WebKit cannot launch,
// PHONE_SCENES_EVIDENCE_DIR=<dir> for screenshots and evidence.json, PHONE_SCENES_ONLY=<scene,...>.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { withViteCacheServer } from './vite-cache-server.mjs';
import { READABLE_TEXT, measureWordBreaks, shownSplit, unhyphenatedSplits } from './large-text-measure.mjs';

const EVIDENCE = resolve(process.env.PHONE_SCENES_EVIDENCE_DIR ?? '/tmp/phone-large-text-scenes');
const ENGINES = (process.env.PHONE_SCENES_ENGINES ?? 'chromium,webkit').split(',').map((name) => name.trim());
const ONLY = process.env.PHONE_SCENES_ONLY?.split(',');
const VIEWPORTS = [
  { name: 'phone-320-200pct', width: 320, height: 740, root: '32px' },
  { name: 'desktop-1440', width: 1440, height: 900, root: null },
  { name: 'short-landscape-844', width: 844, height: 390, root: null },
];
const UID = 'phone-scenes-player';
const SESSION_ID = 'phone-scenes';
const STAMP = '2026-12-06T09:00:00.000Z';

// Module patches: the named exported functions defer to window.__phoneScenesHooks when a scene names them.
const HOOKED = {
  '/src/lib/firestore.ts': ['subscribeGmWolfHackingAlerts', 'subscribeConnectedPlayers',
    'subscribeMyWolfAgentDetectorState', 'subscribeMyWolfAgentDetectorReport'],
  '/src/lib/gorgoneionMissionSupportService.ts': ['subscribeGorgoneionMissionSupportProjection',
    'hasCurrentGorgoneionMissionSupportAuthority', 'confirmGorgoneionMissionSupportProjection'],
};
const TRANSPORT_MODULE = '/src/lib/callableCommandTransport.ts';
const TRANSPORT_CALL = 'const { httpsCallable, functions } = loadedSdk ?? await loadCallableSdk();';

function patchModule(pathname, source) {
  let text = source;
  if (pathname === TRANSPORT_MODULE) {
    if (!text.includes(TRANSPORT_CALL)) throw new Error('The callable transport changed shape.');
    return text.replace(TRANSPORT_CALL,
      `if (window.__phoneScenesCallable) return await window.__phoneScenesCallable(callable, payload);\n    ${TRANSPORT_CALL}`);
  }
  for (const name of HOOKED[pathname] ?? []) {
    const declaration = new RegExp(`export (async )?function ${name}\\(`);
    if (!declaration.test(text)) throw new Error(`${pathname} no longer exports function ${name}.`);
    text = text.replace(declaration, (_match, isAsync) => `${isAsync ?? ''}function __phoneScenes_${name}(`);
    text += `\nexport function ${name}(...args) {\n  const hook = window.__phoneScenesHooks && window.__phoneScenesHooks[${JSON.stringify(name)}];\n  return hook ? hook(...args) : __phoneScenes_${name}(...args);\n}\n`;
  }
  return text;
}

// Runs in the page before any app code: builds the hooks from the scene's plain-data fixture.
function installHooks({ callables, listeners, authority }) {
  window.__phoneScenesCallable = async (callable) => {
    if (callables && Object.prototype.hasOwnProperty.call(callables, callable)) return structuredClone(callables[callable]);
    throw Object.assign(new Error(`phone scenes harness: no reply for ${callable}`), { code: 'functions/unavailable' });
  };
  const hooks = {};
  for (const [name, value] of Object.entries(listeners ?? {})) {
    hooks[name] = (...args) => {
      const callback = args.find((arg) => typeof arg === 'function');
      if (value !== '__silent__' && callback) setTimeout(() => callback(structuredClone(value)), 0);
      return () => undefined;
    };
  }
  if (authority) {
    hooks.hasCurrentGorgoneionMissionSupportAuthority = () => true;
    hooks.confirmGorgoneionMissionSupportProjection = async (loaded) => loaded;
  }
  window.__phoneScenesHooks = hooks;
}

function baseSession(now, extra) {
  return {
    id: SESSION_ID, name: 'Phone large text review', joinCode: '6172', phase: 'active', ownerUid: 'phone-scenes-gm',
    createdAt: STAMP, updatedAt: new Date(now).toISOString(), currentTurn: 3, chartId: 'A',
    turnPhase: {
      turn: 3, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 3_600_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    playerDiscovery: { groupId: 'fleet-1', fleetGroupVesselIds: extra.activeVesselIds, knownCoordinates: [],
      knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 1 },
    pursuitEmergencyWindow: { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3, openedAt: STAMP },
    ...extra,
  };
}

const player = (extra) => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Reviewer', role: 'player', seatId: null,
  joinedAt: STAMP, connected: true, fleetGroupId: 'fleet-1', replacementStatus: null, ...extra });

const SCENES = [
  {
    // The facilitator's Voyage 33-0 jump: every word in the movement workspace stays whole.
    name: 'voyage-gm', route: '/gm',
    region: 'Voyage 33-0 movement workspace', wholeWords: true,
    fixture: (now) => ({
      session: baseSession(now, { ownerUid: UID, activeVesselIds: ['aegis', 'dione'], admittedVesselIds: ['voyage-33-0'],
        voyage33Admission: { type: 'voyage-admission', sessionId: SESSION_ID, id: 'voyage-33-0', status: 'admitted',
          crisisId: 'approach-1', crisisRevision: 2, population: 40000, unrest: 0, hostShipId: null,
          commitments: ['team-phase-docking', 'host-fuel-jumps', 'host-maintenance', 'paired-survival'] },
        shipGalacticCoordinates: { aegis: '0000', dione: '5143' },
        shipResources: { aegis: { ore: 0, fuel: 5, food: 8, water: 6, materials: 1, securityTeams: 2 },
          dione: { ore: 0, fuel: 3, food: 8, water: 6, materials: 1, securityTeams: 2 } },
        shipDamage: {},
        organiserSystems: { 'system-01': '0000', 'system-02': '5143', 'system-03': '1413' },
        organiserSites: { '0000': { code: 'A', name: 'Origin site', candidate: false, summary: '' },
          '5143': { code: 'B', name: 'Known nearby site', candidate: false, summary: '' } } }),
      me: { uid: UID, sessionId: SESSION_ID, displayName: 'Facilitator', role: 'gm', seatId: null, joinedAt: STAMP },
      voyage: true,
      gmInstance: { id: 'phone-scenes-gm-instance', sessionId: SESSION_ID, uid: UID, name: 'Bridge console',
        deviceLabel: 'review browser', claimedAt: STAMP },
    }),
    // The facilitator's private sabotage alert queue answers empty, as a live server does once it loads.
    seam: { listeners: { subscribeGmWolfHackingAlerts: [] } },
  },
  {
    // The Gorgoneion Captain's brief: the page never scrolls sideways.
    name: 'gorgoneion-brief', route: '/brief',
    region: 'Gorgoneion mission support', wholeWords: false,
    // Round 3: no reading in the small-craft Jump Drive workspace is clipped inside its box.
    unclipped: ['Small-craft Jump Drive workspace'],
    // Round 4 (#645): the craft's docked host reads by its printed name, never its id.
    readings: [{ region: 'Small-craft Jump Drive workspace', label: 'Docked host', text: 'AEGIS' }],
    // As in round 14: the captain chooses a known destination for the small-craft jump first.
    prepare: async (page) => {
      const jump = page.getByRole('region', { name: 'Small-craft Jump Drive workspace', exact: true }).first();
      await jump.waitFor({ state: 'visible', timeout: 15_000 });
      await jump.getByRole('combobox', { name: 'Known destination' }).selectOption('5143');
    },
    fixture: (now) => ({
      session: baseSession(now, { activeVesselIds: ['aegis'], activeRoleIds: ['admiral'],
        smallShipStates: { gorgoneion: { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2, population: 1000,
          unrest: 0, cycle: { step: 0, revision: 8, results: {}, charges: ['jump-drive'], turn: 3,
            chargingSkipped: false, startedAt: '' } } } }),
      me: player({ assignedRoleId: null, replacementRoleId: 'gorgoneion-captain', activeConsoleRoleId: null }),
      roleBrief: { assignmentUid: UID, roleId: 'gorgoneion-captain', roleName: 'Gorgoneion Captain',
        vesselName: 'Gorgoneion', text: 'Command the Gorgoneion.', commonRules: 'Keep this brief private.',
        ownedCraftIds: [], setupRevision: 1 },
    }),
    seam: {
      callables: {
        getSmallShipJumpWorkspace: { viewer: 'captain', sessionId: SESSION_ID, smallShipId: 'gorgoneion', actorUid: UID,
          hostShipId: 'aegis', currentCoordinate: '0000', movementRevision: 2, dockingRevision: 2, cycleRevision: 8,
          currentTurn: 3, phase: 'coordination', charged: true, hostFuel: 5,
          knownDestinations: [{ coordinate: '5143', length: 'short', fuelCost: 1 },
            { coordinate: '1413', length: 'short', fuelCost: 1 }],
          arrivalCoordinates: ['0000'] },
        getGorgoneionMissionSupportProjection: { status: 'available', sessionId: SESSION_ID, actorUid: UID,
          hostShipId: 'aegis', dockingRevision: 2, dealtCount: 0, cardIds: ['Q♣', 'A♥', '5♦', 'K♥', '4♥'] },
      },
      listeners: { subscribeGorgoneionMissionSupportProjection: '__silent__' },
      authority: true,
    },
  },
  {
    // #682 round 2: the Endeavour Scientist's research progress keeps each cost and its unit whole.
    name: 'endeavour-research', route: '/shuttles/endeavour',
    region: 'Endeavour research controls', wholeWords: true,
    fixture: (now) => ({
      session: baseSession(now, {
        turnPhase: { turn: 3, teamPhaseEndsAt: new Date(now + 3_600_000).toISOString(),
          openAirspaceEndsAt: new Date(now + 7_200_000).toISOString(),
          airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
        pursuitEmergencyWindow: undefined,
        activeVesselIds: ['shepherd'], activeRoleIds: ['shepherd-scientist'],
        shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: STAMP }],
        shuttleControl: { endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: UID,
          holderUid: UID, revision: 4 } },
        shipUpgrades: { shepherd: [] },
      }),
      me: player({ assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist' }),
    }),
    prepare: async (page) => {
      const research = page.getByRole('region', { name: 'Endeavour research controls', exact: true }).first();
      await research.getByRole('list', { name: 'Research progress' }).waitFor({ state: 'visible', timeout: 15_000 });
    },
    seam: {
      callables: {
        readEndeavourResearchWorkspace: { status: 'ready', sessionId: SESSION_ID, cycle: 3, researchRevision: 0,
          cadence: { cycle: 3, revision: 0, choices: [] }, progress: { reactor: 1 },
          tracks: [
            { trackId: 'reactor', name: 'Reactor', crossedBoxes: 1, totalBoxes: 5, currentMaterialCost: 7, complete: false },
            { trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 0, totalBoxes: 4,
              currentMaterialCost: 10, complete: false },
          ],
          shepherdOre: 10, fieldUpgradeState: { upgradeRevision: 6, targetsUsedThisCycle: 0 },
          scienceDevices: { revision: 0, ecmBuilt: false, detectorBuilt: false, ecmUsed: false, shepherdMaterials: 20,
            buildCosts: { 'ecm-device': null, 'wolf-agent-detector': null } } },
      },
      listeners: {
        subscribeConnectedPlayers: [{ uid: UID, displayName: 'Reviewer', role: 'player' }],
        subscribeMyWolfAgentDetectorState: { cycle: 3, revision: 0, testsUsed: 0 },
        subscribeMyWolfAgentDetectorReport: null,
      },
    },
  },
];

async function openScene(browser, appUrl, viewport, scene) {
  // A phone is a touch device with a mobile layout viewport, as in the round 14 render.
  const mobile = viewport.width <= 480;
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addInitScript(({ timestamp, root }) => {
    localStorage.setItem('dow-new-eden-session', JSON.stringify({ state: {}, version: 1 }));
    localStorage.setItem('dow-new-eden-session-waiver', JSON.stringify({ acknowledgedAt: timestamp, termsVersion: 'code-of-conduct-v1' }));
    localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({ acknowledgedAt: timestamp, choice: 'reduce' }));
    if (root) {
      const apply = () => { document.documentElement.style.fontSize = root; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => { if (document.documentElement) { apply(); observer.disconnect(); } })
        .observe(document, { childList: true });
    }
  }, { timestamp: Date.now(), root: viewport.root });
  await context.addInitScript(installHooks, scene.seam);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== appUrl) return route.abort('internetdisconnected');
    if (url.pathname === TRANSPORT_MODULE || HOOKED[url.pathname]) {
      const response = await route.fetch();
      return route.fulfill({ response, body: patchModule(url.pathname, await response.text()) });
    }
    return route.continue();
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${appUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-motion]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.evaluate(async (data) => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    if (data.voyage) {
      // The Voyage's own state, built by the app's own shared constructors as the server would store it.
      const movement = await import('/functions/src/voyage33Movement.ts');
      const maintenance = await import('/functions/src/voyage33Maintenance.ts');
      const admission = await import('/functions/src/voyageAdmission.ts');
      const docked = maintenance.emptyVoyage33MaintenanceState('aegis');
      data.session.voyage33Movement = { ...movement.emptyVoyage33MovementState('0000'), revision: 5 };
      data.session.voyage33Maintenance = { ...docked, dockingRevision: 7, cycle: { ...docked.cycle, turn: 3 } };
      data.session.voyage33Admission = { ...data.session.voyage33Admission, id: admission.VOYAGE_33_ID,
        commitments: admission.VOYAGE_33_COMMITMENTS };
      data.session.admittedVesselIds = [admission.VOYAGE_33_ID];
    }
    const apply = () => {
      const state = useSessionStore.getState();
      if (state.session?.id !== data.session.id || state.me?.uid !== data.me.uid) state.setIdentity(data.session, data.me);
      if (data.me.role !== 'gm' && state.mode !== 'console') state.setMode('console');
      if (state.connection !== 'live') state.setConnection('live');
      if (state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (state.communicationError) state.setCommunicationError(null);
      if (data.roleBrief && state.roleBrief?.roleId !== data.roleBrief.roleId) state.setRoleBrief(data.roleBrief);
      if (data.gmInstance) {
        if (state.gmInstance?.id !== data.gmInstance.id) state.setGmInstance(data.gmInstance);
        if (!state.gmAccessAuthenticatedAt) state.setGmAccessAuthenticatedAt(Date.now());
        if (!state.voyage33MovementProjectionFresh) state.setVoyage33MovementProjection(data.session.voyage33Movement, true);
      }
    };
    apply();
    window.__phoneScenesKeeper = setInterval(apply, 200);
  }, scene.fixture(Date.now()));
  await page.evaluate((route) => { window.location.hash = `#${route}`; }, scene.route);
  const region = page.getByRole('region', { name: scene.region, exact: true }).first();
  try {
    await region.waitFor({ state: 'visible', timeout: 12_000 });
  } catch {
    // Harness only, as in round 14: a console that mounts while the app briefly drops its live flag
    // never reads offline, so re-enter the route once.
    await page.evaluate((route) => { window.location.hash = '#/'; setTimeout(() => { window.location.hash = `#${route}`; }, 300); }, scene.route);
    await region.waitFor({ state: 'visible', timeout: 30_000 });
  }
  if (scene.prepare) await scene.prepare(page);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  return { context, page, pageErrors, region };
}

async function check(page, scene, region) {
  const problems = [];
  // A player scrolls down to the region, so the page is measured there, as in round 14, as well as at the top.
  const measureSideways = () => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
  const atTop = await measureSideways();
  await region.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const sideways = Math.max(atTop, await measureSideways());
  if (sideways > 0) {
    const widest = await page.evaluate(() => [...document.querySelectorAll('body *')]
      .filter((element) => element.getBoundingClientRect().right > innerWidth + 1 && element.getClientRects().length > 0)
      .filter((element) => ![...element.children].some((child) => child.getBoundingClientRect().right > innerWidth + 1))
      .slice(0, 4).map((element) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} right=${Math.round(element.getBoundingClientRect().right)}`));
    problems.push(`page scrolls ${sideways}px sideways (widest: ${widest.join(' | ')})`);
  }
  let splits = [];
  if (scene.wholeWords) {
    await region.evaluate((element) => element.setAttribute('data-phone-scenes-region', ''));
    splits = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '[data-phone-scenes-region]'));
    problems.push(...splits.map((split) => `splits ${shownSplit(split)}`));
  }
  for (const name of scene.unclipped ?? []) {
    const clipped = await page.getByRole('region', { name, exact: true }).first().evaluate((root) =>
      [...root.querySelectorAll('*')].filter((element) => {
        const style = getComputedStyle(element);
        // A scroll container or a native control scrolls its own content by design.
        if (/(auto|scroll)/.test(style.overflowX) || element.matches('select, input, textarea')) return false;
        return element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1 && (element.textContent ?? '').trim();
      }).filter((element) => ![...element.children].some((child) => child.scrollWidth > child.clientWidth + 1))
        .map((element) => `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 40)}" by ${element.scrollWidth - element.clientWidth}px`));
    problems.push(...clipped.map((entry) => `clipped in ${name}: ${entry}`));
  }
  for (const reading of scene.readings ?? []) {
    const shown = await page.getByRole('region', { name: reading.region, exact: true }).first().evaluate((root, label) => {
      const term = [...root.querySelectorAll('dt')].find((element) => element.textContent?.trim() === label);
      const value = term?.nextElementSibling;
      return value ? { text: value.textContent?.trim() ?? '', visible: value.getClientRects().length > 0 } : null;
    }, reading.label);
    if (!shown || !shown.visible) problems.push(`no visible ${reading.label} reading`);
    else if (shown.text !== reading.text) problems.push(`${reading.label} reads "${shown.text}", not "${reading.text}"`);
  }
  const back = page.getByRole('link', { name: /back to|return to|change role|view ship consoles|leave ship|roles/i }).first();
  if (!(await back.count()) || !(await back.isVisible())) problems.push('no visible way back');
  return { problems, sideways, splits: splits.map(shownSplit) };
}

async function launch(name) {
  if (name === 'webkit') {
    const executablePath = process.env.PHONE_SCENES_WEBKIT_EXECUTABLE;
    return webkit.launch(executablePath ? { executablePath } : {});
  }
  return chromium.launch({ headless: true, args: ['--font-render-hinting=none'] });
}

await mkdir(EVIDENCE, { recursive: true });
const failures = [];
const evidence = [];
const ran = { chromium: 0, webkit: 0 };
await withViteCacheServer('phone-scenes-vite-', {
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
      if (engineName === 'webkit' && process.env.PHONE_SCENES_REQUIRE_WEBKIT !== '1') { console.log(`skip ${message}`); continue; }
      failures.push(message);
      continue;
    }
    try {
      for (const scene of SCENES.filter((item) => !ONLY || ONLY.includes(item.name))) {
        for (const viewport of VIEWPORTS) {
          const label = `${engineName} ${scene.name} ${viewport.name}`;
          let opened;
          try {
            opened = await openScene(browser, appUrl, viewport, scene);
            const result = await check(opened.page, scene, opened.region);
            result.problems.push(...opened.pageErrors.map((error) => `page error: ${error}`));
            await opened.page.screenshot({ path: `${EVIDENCE}/${label.replace(/[^a-z0-9]+/gi, '-')}.png` });
            evidence.push({ label, sideways: result.sideways, splits: result.splits, pageErrors: opened.pageErrors });
            ran[engineName] += 1;
            console.log(`${result.problems.length ? 'FAIL' : 'ok  '} ${label}${result.problems.length ? `\n     ${result.problems.join('\n     ')}` : ''}`);
            for (const problem of result.problems) failures.push(`${label}: ${problem}`);
          } catch (error) {
            failures.push(`${label}: ${error.message.split('\n')[0]}`);
            console.log(`FAIL ${label}\n     ${error.message.split('\n')[0]}`);
          } finally {
            await opened?.context.close();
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
