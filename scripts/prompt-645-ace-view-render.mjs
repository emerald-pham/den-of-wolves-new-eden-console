#!/usr/bin/env node
// Rendered check (#645, 0.5.97 S2) in the real app shell: the dev server's routes, header, ticker and
// AEGIS Wing Commander console, with a prepared live session in the store.
//
// While the fleet is split, the Wing Commander's launched Fighter Wing Alpha is in the attacked part,
// but Refinery 124, where the P.D.F. Fighter Ace flies from, is in the other part. The server's permission
// view says so (reason "refinery-124-in-other-part"). The Fighter Ace permission panel on the console must
// say what Fighter Ace permission needs, without saying where an Ace is (risk review M1) or promising
// a wait (re-check R-S1), in player copy, readable at every checked size, with the
// console's visible "View ship consoles" route back to its parent. The page must not scroll sideways, and
// nothing in the fighter launch panel or the Fighter Ace panel may reach past its own frame (#645 F1).
//
// The member attack view and the two reads (fighter launch, Ace permission) are served through the
// client's own subscription and command transport; nothing reaches a live fleet link.
//
// Run: node scripts/prompt-645-ace-view-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit instead of Chromium; PROMPT_645_WEBKIT_EXECUTABLE points at an
// installed WebKit build. PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-ace-view-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-645-ace-view';
const UID = 'prompt-645-wing-commander';
const STAMP = '2026-12-05T12:00:00.000Z';
const TURN = 4;
const ATTACK_ID = 'attack-645-ace-view';
const REVISION = 6;
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const ACE_COPY = 'Refinery 124 is with another part of the fleet. Fighter Ace permission needs Refinery 124 ' +
  'in your part of the fleet.';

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
  id: SESSION_ID, name: 'Ace view review', joinCode: '6452', phase: 'active',
  ownerUid: 'prompt-645-gm', createdAt: STAMP, updatedAt: STAMP, currentTurn: TURN, chartId: 'A',
  activeRoleIds: ['admiral', 'wing-commander', 'refinery-124-engineer'],
  activeVesselIds: ['aegis', 'refinery-124'],
  fleetPartitionRevision: 2,
});

const me = () => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Wing', role: 'player', joinedAt: STAMP,
  connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
  activeConsoleRoleId: 'wing-commander' });

const discovery = () => ({ groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], shipId: 'aegis',
  currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
  pursuitDistance: 1, pursuitValue: 3, navigationLogs: [], revision: 4 });

// The attacked part's member view: the medium range is open.
const memberView = () => ({ type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: SESSION_ID,
  attackId: ATTACK_ID, turn: TURN, revision: REVISION, status: 'declared', phase: 'active',
  currentStep: 'medium-range', range: 'medium', deadlineAt: '2026-12-05T12:10:00.000Z', serverTime: STAMP,
  visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
  results: [] });

const launchView = (wingId) => ({ type: 'aegis-fighter-wing-launch-view', sessionId: SESSION_ID, wingId,
  turn: TURN, attackId: ATTACK_ID, revision: REVISION, wingRevision: 1, fighters: 3,
  launched: wingId === 'fighter-wing-alpha', eligible: false,
  reason: wingId === 'fighter-wing-alpha' ? 'already-launched' : 'waiting' });

// What getPdfFighterAcePermissionView answers while Refinery 124 is in the other part (#645).
const permissionView = () => ({ type: 'pdf-fighter-ace-permission-view', sessionId: SESSION_ID, attackId: ATTACK_ID,
  turn: TURN, revision: REVISION, range: 'medium', sourceId: 'fighter-wing-alpha',
  sourceLabel: 'AEGIS Fighter Wing Alpha', status: 'waiting', reason: 'refinery-124-in-other-part', fighters: 3,
  availableFighterIndexes: [] });

// Two client modules are served with a harness switch at their top: the member attack view comes from the
// page, and sign-in counts as done. Every other line of both modules is the dev server's own output.
const MODULE_PATCHES = [
  { path: '/src/lib/firestore.ts', anchor: /export function subscribeWolfAttackMemberView\(sessionId, onView\) \{/,
    insert: 'if (globalThis.__p645MemberView) { const t = setTimeout(() => onView(globalThis.__p645MemberView), 30); ' +
      'return () => clearTimeout(t); }' },
  { path: '/src/lib/anonymousSignIn.ts', anchor: /export function ensureSignedIn\(\) \{/,
    insert: 'if (globalThis.__p645SignedIn) return Promise.resolve();' },
];

async function layoutProblems(page) {
  return page.evaluate(() => {
    if (document.documentElement.scrollWidth <= innerWidth + 1) return [];
    // Name the outermost elements that reach past the viewport, so a failure says what overflows.
    const offenders = [...document.body.querySelectorAll('*')].filter((element) => {
      const parent = element.parentElement;
      return element.getBoundingClientRect().right > innerWidth + 1 &&
        (!parent || parent.getBoundingClientRect().right <= innerWidth + 1);
    }).slice(0, 5).map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join('.')} ` +
      `"${(element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}" right ` +
      `${Math.round(element.getBoundingClientRect().right)}px`);
    return [`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px` +
      (offenders.length > 0 ? ` (${offenders.join('; ')})` : '')];
  });
}

async function openView(browser, appUrl, viewport, text) {
  const mobile = viewport.width <= 480;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const now = Date.now();
  await context.addInitScript(({ timestamp, root, view }) => {
    globalThis.__p645MemberView = view;
    globalThis.__p645SignedIn = true;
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
  }, { timestamp: now, root: text.root, view: memberView() });
  const patched = new Set();
  // The prepared session never reaches a live fleet link.
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== appUrl) return route.abort('internetdisconnected');
    const patch = MODULE_PATCHES.find(({ path }) => url.pathname === path);
    if (!patch) return route.continue();
    const response = await route.fetch();
    const body = await response.text();
    if (!patch.anchor.test(body)) throw new Error(`The harness switch has no anchor in ${patch.path}.`);
    patched.add(patch.path);
    return route.fulfill({ response, body: body.replace(patch.anchor, (match) => `${match} ${patch.insert}`) });
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${appUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-motion]').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.evaluate(async (fixture) => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    const { callableCommandTransport } = await import('/src/lib/callableCommandTransport.ts');
    window.__p645Reads = {};
    const send = callableCommandTransport.call.bind(callableCommandTransport);
    callableCommandTransport.call = async (callable, payload) => {
      window.__p645Reads[callable] = (window.__p645Reads[callable] ?? 0) + 1;
      if (callable === 'getAegisFighterWingLaunch') return structuredClone(fixture.launch[payload.wingId]);
      if (callable === 'getPdfFighterAcePermissionView' && payload.sourceId === 'fighter-wing-alpha') {
        return structuredClone(fixture.permission);
      }
      return send(callable, payload);
    };
    const { reconcileSession, initialClientSessionState } = await import('/src/lib/sessionReconciliation.ts');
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
  }, { header: header(), me: me(), discovery: discovery(), permission: permissionView(),
    launch: { 'fighter-wing-alpha': launchView('fighter-wing-alpha'), 'fighter-wing-bravo': launchView('fighter-wing-bravo') } });
  await page.evaluate(() => { window.location.hash = '#/ships/aegis/roles/wing-commander'; });
  await page.waitForTimeout(1_500);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors, patched };
}

// #645 F1: nothing in the fighter launch panel or the Fighter Ace panel may reach past its own frame,
// even where an ancestor clips it and the page itself does not scroll.
const FRAMED_PANELS = ['AEGIS fighter wing launches', 'Fighter Ace source permission'];

async function panelOverflow(page) {
  return page.evaluate((names) => names.flatMap((name) => {
    const panel = document.querySelector(`section[aria-label="${name}"]`);
    if (!panel) return [];
    const frame = panel.getBoundingClientRect();
    return [...panel.querySelectorAll('*')].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > frame.right + 1 || box.left < frame.left - 1);
    }).slice(0, 4).map((element) => `${name}: ${element.tagName.toLowerCase()}.${[...element.classList].join('.')} ` +
      `"${(element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30)}" spans ` +
      `${Math.round(element.getBoundingClientRect().left)}-${Math.round(element.getBoundingClientRect().right)}px, ` +
      `outside its frame (${Math.round(frame.left)}-${Math.round(frame.right)}px)`);
  }), FRAMED_PANELS);
}

async function checkPanel(page, label, patched) {
  for (const { path } of MODULE_PATCHES) {
    if (!patched.has(path)) throw new Error(`${label}: ${path} was not served through the harness switch.`);
  }
  const back = page.getByRole('link', { name: /view ship consoles/i }).first();
  if (!(await back.isVisible())) throw new Error(`${label}: no visible Back control on the console.`);
  const panel = page.getByRole('region', { name: 'Fighter Ace source permission' });
  await panel.first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
  if (await panel.count() === 0) {
    const reads = await page.evaluate(() => window.__p645Reads);
    throw new Error(`${label}: the Fighter Ace permission panel is not shown (reads ${JSON.stringify(reads)}).`);
  }
  const status = panel.first().getByRole('status');
  await status.first().waitFor({ state: 'visible', timeout: 10_000 });
  const statusText = ((await status.first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  if (statusText !== ACE_COPY) throw new Error(`${label}: the panel says "${statusText}", not "${ACE_COPY}".`);
  const size = await status.first().evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  if (size < 12) throw new Error(`${label}: the panel reason is ${size}px.`);
  const [box, panelBox] = [await status.first().boundingBox(), await panel.first().boundingBox()];
  if (!box || !panelBox || box.x < panelBox.x - 1 || box.x + box.width > panelBox.x + panelBox.width + 1) {
    throw new Error(`${label}: the panel reason overflows its panel.`);
  }
  const authorize = panel.first().getByRole('button', { name: 'Authorize Fighter Ace' });
  if (!(await authorize.isDisabled())) throw new Error(`${label}: Authorize Fighter Ace is not disabled.`);
  await panel.first().scrollIntoViewIfNeeded();
  // The route back is reachable by keyboard: it takes focus and is announced as a link.
  await back.focus();
  if (!(await back.evaluate((element) => document.activeElement === element))) {
    throw new Error(`${label}: View ship consoles does not take keyboard focus.`);
  }
  await panel.first().scrollIntoViewIfNeeded();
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
        const label = `${ENGINE} ${viewport.name} ${viewport.width}x${viewport.height} ${text.name} refinery-124-in-other-part`;
        const { context, page, pageErrors, patched } = await openView(browser, appUrl, viewport, text);
        try {
          // The copy and the layout are reported separately, so one failure does not hide the other.
          const messages = [];
          let result = {};
          try { result = await checkPanel(page, label, patched); } catch (error) {
            messages.push(error instanceof Error ? error.message : String(error));
          }
          const problems = [...await layoutProblems(page), ...await panelOverflow(page)];
          if (problems.length > 0) messages.push(`${label}: ${problems.join('; ')}`);
          if (pageErrors.length > 0) messages.push(`${label}: page errors ${pageErrors.join(' | ')}`);
          if (messages.length > 0) throw new Error(messages.join(' || '));
          await page.screenshot({ path: resolve(OUTPUT_DIR, `${ENGINE}-refinery-124-in-other-part-${viewport.name}-${text.name}.png`) });
          // The fighter launch panel, whole, for review of its wrapping.
          await page.locator('section[aria-label="AEGIS fighter wing launches"]').first()
            .screenshot({ path: resolve(OUTPUT_DIR, `${ENGINE}-launch-panel-${viewport.name}-${text.name}.png`) });
          evidence.push({ engine: ENGINE, viewport: viewport.name, text: text.name, ...result });
          console.log(`passed: ${label}`);
        } catch (error) {
          await page.screenshot({ path: resolve(OUTPUT_DIR, `failed-${ENGINE}-refinery-124-in-other-part-${viewport.name}-${text.name}.png`) })
            .catch(() => undefined);
          failures.push(error instanceof Error ? error.message : String(error));
          console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          await context.close();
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
