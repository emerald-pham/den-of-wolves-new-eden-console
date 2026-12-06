#!/usr/bin/env node
// Rendered check (#645, passenger-console-truth lane) in the real app shell: the dev server's routes, header,
// ticker, console DRADIS and console chrome, with a prepared live session reconciled through the client's own
// `reconcileSession` before the store holds it (the method of prompt-645-aboard-ship-render.mjs).
//
// N1: a taxi passenger aboard the Shepherd whose console ship is in another part reads no printed default as
//   current: every system card's condition, the jump drive card (no "Jump to 0000", no digits) and the Refinery
//   124 production step's live stores say unavailable aboard the Shepherd and what brings them back.
// R4: no unknown contact crosses a console DRADIS that does not show its own ship (an ended role's, and a console
//   whose ship is in another part). A crew console in its own part, in the same contact window, shows it.
// N4: a held late joiner on the Press shuttle alias sees the closed Press card, as on #/press.
// N8: at 320 px with 200 % text, nothing in a session-mode panel (the held Press card, the ship role select
//   header) reaches past the panel's edge.
// Round 2: a passenger's Wing Commander fighter wing cards and their Pallas shuttle console say their readings
//   are unavailable aboard the Shepherd; and no role card's content reaches past its card in any layout,
//   including the two-column desktop role select at 200% text.
// Round 3: an elected President in a part without the Dione keeps the office's record and visit on #/president.
// Round 4: the fighter launch panels follow the owner's berth: a Dione Engineer in another part and a P.D.F.
//   Colonel taxied to the Shepherd in the Refinery 124's own part see a disabled launch that says where it stands.
// #617 (0.5.97): every launch box, the crew's included, keeps whole words at every size, a 390 px phone included.
//
// Readings are compared by their text content: the cards set them in capitals with CSS.
//
// Run: node scripts/prompt-645-passenger-console-truth-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit; PROMPT_645_WEBKIT_EXECUTABLE points at an installed WebKit build.
// PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { selectRenderViews } from './render-view-filter.mjs';
import { READABLE_TEXT, measureWordBreaks, shownSplit, unhyphenatedSplits } from './large-text-measure.mjs';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-passenger-console-truth-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-645-passenger-truth';
const UID = 'prompt-645-passenger-reader';
const STAMP = '2026-12-05T09:00:00.000Z';
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const HELD_REASON = 'Press opens once the facilitator places you in your part of the fleet.';
const away = (name) => `aboard the Shepherd // shown again when the ${name} is in your part of the fleet`;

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
  id: SESSION_ID, name: 'Passenger console review', joinCode: '6453', phase: 'active',
  ownerUid: 'prompt-645-gm', createdAt: STAMP, updatedAt: STAMP, currentTurn: 4, chartId: 'A',
  activeRoleIds: ['admiral', 'wing-commander', 'shepherd-captain', 'refinery-124-engineer'],
  activeVesselIds: ['aegis', 'shepherd', 'refinery-124'], pressEnabled: true,
  fleetPartitionRevision: 2, ...fields,
});
// A facilitator-triggered unknown contact five seconds before the page opens: on every DRADIS that may draw it.
const withContact = (fields = {}) => (now) => header({ dradisContactTriggeredAt: new Date(now - 5_000).toISOString(),
  ...fields });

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
const fleetOne = { groupId: 'fleet-1', fleetGroupVesselIds: ['aegis', 'refinery-124'], knownCoordinates: ['0000'],
  knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision: 4 };
const passenger = (shipId, roleId) => member({ fleetGroupId: 'fleet-2', assignedRoleId: roleId, seatId: roleId,
  activeConsoleRoleId: roleId });
const heldJoiner = member({ fleetGroupId: 'fleet-1', assignedRoleId: null, seatId: null, activeConsoleRoleId: null });

const VIEWS = [
  { name: 'passenger-refinery-engineer', kind: 'cards', shipName: 'Refinery 124', stores: true,
    route: '#/ships/refinery-124/roles/refinery-124-engineer', header: header(),
    me: passenger('refinery-124', 'refinery-124-engineer'), discovery: shepherdBerth, plot: shepherdPartPlot },
  { name: 'passenger-admiral', kind: 'cards', shipName: 'AEGIS', stores: false,
    route: '#/ships/aegis/roles/admiral', header: header(),
    me: passenger('aegis', 'admiral'), discovery: shepherdBerth, plot: shepherdPartPlot },
  { name: 'contact-control-crew-in-part', kind: 'contact', contacts: 1, route: '#/ships/shepherd/roles/shepherd-captain',
    header: withContact(), me: passenger('shepherd', 'shepherd-captain'), discovery: shepherdBerth, plot: shepherdPartPlot },
  { name: 'contact-other-part-console', kind: 'contact', contacts: 0,
    reason: 'No local fix. The AEGIS is not in your part of the fleet.',
    route: '#/ships/aegis/roles/wing-commander', header: withContact(),
    me: passenger('aegis', 'wing-commander'), discovery: shepherdBerth, plot: shepherdPartPlot },
  // A member awaiting a re-role, on their ship's station overview: the console DRADIS still stands on the AEGIS
  // (the Wolf Commander's has no ship at all, which review M1 already covers).
  { name: 'contact-ended-role', kind: 'contact', contacts: 0, reason: 'No positions. Your role serves no ship.',
    route: '#/ships/aegis/roles', header: withContact({ fleetPartitionRevision: undefined }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: null, activeConsoleRoleId: null,
      replacementStatus: 'awaiting-re-role' }), discovery: fleetOne },
  { name: 'held-joiner-press-alias', kind: 'held', route: '#/shuttles/snn-press-shuttle',
    header: header({ broadcastAudience: { vesselIds: [] } }), me: heldJoiner,
    discovery: { groupId: 'fleet-1', knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 4 } },
  { name: 'held-joiner-press', kind: 'held', route: '#/press',
    header: header({ broadcastAudience: { vesselIds: [] } }), me: heldJoiner,
    discovery: { groupId: 'fleet-1', knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 4 } },
  { name: 'passenger-wing-commander', kind: 'wing', route: '#/ships/aegis/roles/wing-commander', header: header(),
    me: passenger('aegis', 'wing-commander'), discovery: shepherdBerth, plot: shepherdPartPlot },
  // The member session names none of the AEGIS part's craft or dockings for a reader in the Shepherd's part.
  { name: 'passenger-pallas-shuttle', kind: 'shuttle', route: '#/shuttles/pallas',
    header: header({ activeRoleIds: ['admiral', 'executive-officer', 'shepherd-captain'], shuttleDockings: [],
      shuttleVisitLog: [], memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] } }),
    me: passenger('aegis', 'executive-officer'), discovery: shepherdBerth, plot: shepherdPartPlot },
  // Round 3: an elected President on their own Icebreaker, in a part without the Dione, keeps the office (#649).
  { name: 'elected-president-office', kind: 'president', route: '#/president',
    header: header({ currentMemberIsPresident: true, activeRoleIds: ['admiral', 'icebreaker-captain', 'dione-captain'],
      activeVesselIds: ['aegis', 'dione', 'icebreaker'], shipUnrest: { icebreaker: 2 } }),
    me: passenger('icebreaker', 'icebreaker-captain'),
    discovery: { ...shepherdBerth, fleetGroupVesselIds: ['icebreaker'], shipId: 'icebreaker' } },
  // Round 4: the Maliades launch for a Dione Engineer aboard the Shepherd, in another part.
  { name: 'passenger-dione-engineer-launch', kind: 'launch', route: '#/ships/dione/roles/dione-engineer',
    header: header({ activeRoleIds: ['admiral', 'dione-engineer', 'shepherd-captain'],
      activeVesselIds: ['aegis', 'dione', 'shepherd'] }),
    me: passenger('dione', 'dione-engineer'), discovery: shepherdBerth, plot: shepherdPartPlot,
    control: 'Maliades launch control', button: 'Launch Maliades', expected: `Launch unavailable ${away('Dione')}` },
  // Round 4: the P.D.F. Colonel taxied to the Shepherd in the Refinery 124's own part.
  { name: 'taxi-pdf-colonel-launch', kind: 'launch', route: '#/ships/refinery-124/roles/refinery-124-pdf-colonel',
    header: header({ activeRoleIds: ['admiral', 'refinery-124-pdf-colonel', 'shepherd-captain'] }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: 'refinery-124-pdf-colonel', seatId: 'refinery-124-pdf-colonel',
      activeConsoleRoleId: 'refinery-124-pdf-colonel' }),
    discovery: { ...fleetOne, fleetGroupVesselIds: ['aegis', 'refinery-124', 'shepherd'], shipId: 'shepherd',
      currentCoordinate: '0000' },
    control: 'PDF Escort Wing launch control', button: 'Launch PDF Escort Wing',
    expected: 'Launch unavailable aboard the Shepherd // the launch is ordered from aboard the Refinery 124' },
  // #617: the same launch boxes for their crew, aboard their own ship (no expected away line).
  { name: 'crew-dione-engineer-launch', kind: 'launch', route: '#/ships/dione/roles/dione-engineer',
    header: header({ activeRoleIds: ['admiral', 'dione-engineer', 'shepherd-captain'],
      activeVesselIds: ['aegis', 'dione', 'shepherd'] }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-engineer', seatId: 'dione-engineer',
      activeConsoleRoleId: 'dione-engineer' }),
    discovery: { ...fleetOne, fleetGroupVesselIds: ['aegis', 'dione'], shipId: 'dione' },
    control: 'Maliades launch control', button: 'Launch Maliades' },
  { name: 'crew-pdf-colonel-launch', kind: 'launch', route: '#/ships/refinery-124/roles/refinery-124-pdf-colonel',
    header: header({ activeRoleIds: ['admiral', 'refinery-124-pdf-colonel', 'shepherd-captain'] }),
    me: member({ fleetGroupId: 'fleet-1', assignedRoleId: 'refinery-124-pdf-colonel', seatId: 'refinery-124-pdf-colonel',
      activeConsoleRoleId: 'refinery-124-pdf-colonel' }),
    discovery: { ...fleetOne, fleetGroupVesselIds: ['aegis', 'refinery-124'], shipId: 'refinery-124' },
    control: 'PDF Escort Wing launch control', button: 'Launch PDF Escort Wing' },
  { name: 'ship-role-select', kind: 'role-select', route: '#/ships/aegis/roles',
    header: header({ fleetPartitionRevision: undefined }), me: member({ fleetGroupId: 'fleet-1', assignedRoleId: null,
      seatId: null, activeConsoleRoleId: null }), discovery: fleetOne },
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
      const past = [...panel.querySelectorAll('*')].filter((element) => {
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

async function checkCards(page, label, view) {
  await page.locator('.console-workspace__telemetry').first().waitFor({ state: 'visible', timeout: 15_000 });
  // Every item is checked and every problem named, so a red run shows each one (N1a, N1b, N1c).
  const problems = [];
  const expected = away(view.shipName);
  const conditions = await page.locator('.aegis-system__condition dd').allTextContents();
  if (conditions.length === 0) problems.push('no system card condition is shown');
  const wrong = [...new Set(conditions.map((text) => text.replace(/\s+/g, ' ').trim()))]
    .filter((text) => text !== `Unavailable ${expected}`);
  if (wrong.length > 0) problems.push(`N1a: system card conditions read ${JSON.stringify(wrong)}`);
  const jump = page.locator('section.jump-drive').first();
  await jump.scrollIntoViewIfNeeded();
  const jumpText = ((await jump.textContent()) ?? '').replace(/\s+/g, ' ');
  if (!jumpText.includes(`Jump controls unavailable ${expected}`)) problems.push('N1b: the jump drive card has no notice');
  const jumpButtons = (await jump.getByRole('button').allTextContents()).map((text) => text.trim());
  if (/0000/.test(jumpText) || jumpButtons.length > 0) {
    problems.push(`N1b: the jump drive card reads 0000 or offers ${JSON.stringify(jumpButtons)}`);
  }
  const sizes = [await fontSize(page.locator('.aegis-system__condition dd').first())];
  if (await jump.locator('.jump-drive__notice').count() > 0) sizes.push(await fontSize(jump.locator('.jump-drive__notice')));
  await page.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-jump-drive.png`) });
  let storesText = '';
  if (view.stores) {
    const production = page.getByRole('group', { name: `${view.shipName} production consoles` });
    await production.scrollIntoViewIfNeeded();
    storesText = ((await production.locator('p').first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
    if (!storesText.includes(`Live stores: unavailable ${expected}.`) || /\d+ food/.test(storesText)) {
      problems.push(`N1c: the production step reads "${storesText}"`);
    }
    if (/available/.test((await production.locator('label', { hasText: 'Ore to refine' }).first().textContent()) ?? '')) {
      problems.push('N1c: the refinery still counts ore available from the printed stores');
    }
    sizes.push(await fontSize(production.locator('p').first()));
    await page.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-stores.png`) });
  }
  if (Math.min(...sizes) < 12) problems.push(`a reading is ${Math.min(...sizes)}px`);
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  await focusable(page, page.getByRole('link', { name: /view ship consoles/i }).first(), label, 'View ship consoles');
  return { conditions: conditions.length, jumpText, storesText, minSize: Math.min(...sizes) };
}

async function checkContact(page, label, view) {
  const plot = page.locator('.ship-plot[data-aboard="true"]');
  await plot.waitFor({ state: 'visible', timeout: 15_000 });
  if (view.reason) {
    const status = plot.locator('.ship-plot__withheld-status[role="status"]').first();
    await status.waitFor({ state: 'visible', timeout: 10_000 });
    const text = (await status.innerText()).replace(/\s+/g, ' ').trim();
    if (text !== view.reason) throw new Error(`${label}: the DRADIS says "${text}", not "${view.reason}".`);
  } else {
    await plot.getByText('DRADIS // LOCAL PLOT').waitFor({ state: 'attached', timeout: 10_000 });
  }
  // Allow the plot's ambient tick to draw a contact if it would.
  await page.waitForTimeout(1_500);
  const contacts = await plot.locator('[data-ambient="true"]').count();
  if (contacts !== view.contacts) {
    throw new Error(`${label}: the DRADIS draws ${contacts} unknown contact(s), not ${view.contacts}.`);
  }
  await plot.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-dradis.png`) });
  return { contacts, reason: view.reason ?? 'DRADIS // LOCAL PLOT' };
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
  await focusable(page, page.getByRole('link', { name: 'Back to stations' }), label, 'Back to stations');
  await page.locator('.session-mode__panel').first().screenshot({
    path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-panel.png`) });
  return { reasonText, size };
}

async function checkWing(page, label) {
  const expected = `Unavailable ${away('AEGIS')}`;
  const problems = [];
  const statuses = [];
  const sizes = [];
  for (const name of ['Fighter Wing Alpha', 'Fighter Wing Bravo']) {
    const card = page.locator('article', { has: page.getByRole('heading', { name }) }).first();
    await card.waitFor({ state: 'visible', timeout: 15_000 });
    const status = ((await card.getByRole('status').first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
    statuses.push(status);
    if (status !== expected) problems.push(`${name} status reads "${status}"`);
    const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ');
    if (!text.includes(`Build unavailable ${away('AEGIS')}`)) problems.push(`${name} has no build notice`);
    if (/Construction Bay standard|server has not published/.test(text)) problems.push(`${name} reads a printed default`);
    // The status caption and the card's readings keep the card's existing sizes (0.56rem caption, 0.6rem
    // readings, the same as a crew member's "Operational"); the reason in readable body type is the build
    // guidance (0.875rem since c2830964a), measured here. The other sizes are recorded as evidence.
    const condition = card.locator('.aegis-system__condition dd').first();
    if (((await condition.textContent()) ?? '').replace(/\s+/g, ' ').trim() !== expected) {
      problems.push(`${name} condition does not say where the reading stands`);
    }
    const guidance = card.getByText(`Build unavailable ${away('AEGIS')}`).first();
    const size = await fontSize(guidance);
    if (size < 12) problems.push(`${name} build guidance is ${size}px`);
    sizes.push({ card: name, guidance: size, condition: await fontSize(condition),
      caption: await fontSize(card.getByRole('status').first()) });
  }
  await page.locator('article', { has: page.getByRole('heading', { name: 'Fighter Wing Alpha' }) }).first()
    .screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-wing.png`) });
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  await focusable(page, page.getByRole('link', { name: /view ship consoles/i }).first(), label, 'View ship consoles');
  return { statuses, sizes };
}

async function checkShuttle(page, label) {
  const expected = `Unavailable ${away('Pallas')}`;
  const telemetry = page.locator('.console-workspace__telemetry').first();
  await telemetry.waitFor({ state: 'visible', timeout: 15_000 });
  const reading = async (name) => ((await telemetry.locator('div', { has: page.locator('dt', { hasText: name }) })
    .locator('dd').first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const location = await reading('Shuttle location');
  const fuel = await reading('Fuel state');
  const problems = [];
  if (location !== expected) problems.push(`location reads "${location}"`);
  if (fuel !== expected) problems.push(`fuel reads "${fuel}"`);
  const size = await fontSize(telemetry.locator('dd').first());
  if (size < 12) problems.push(`a reading is ${size}px`);
  await telemetry.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-telemetry.png`) });
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  await focusable(page, page.locator('.ship-console__back').first(), label, 'Back');
  return { location, fuel, minSize: size };
}

async function checkPresident(page, label) {
  const record = page.getByRole('textbox', { name: 'Decision record' });
  await record.waitFor({ state: 'visible', timeout: 15_000 });
  const problems = [];
  const office = ((await page.locator('main.president-office').textContent()) ?? '').replace(/\s+/g, ' ');
  if (/unavailable aboard the/.test(office)) problems.push('the office says it is unavailable aboard the Icebreaker');
  if (!(await record.isEnabled())) problems.push('the decision record is disabled');
  if (await page.getByRole('combobox', { name: 'Ship to visit' }).count() === 0) problems.push('no visit ship choice');
  await page.locator('main.president-office').screenshot({
    path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-office.png`) });
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  await focusable(page, page.getByRole('link', { name: 'Back to stations' }).first(), label, 'Back to stations');
  return { recordEnabled: true };
}

async function checkLaunch(page, label, view) {
  const control = page.getByLabel(view.control, { exact: true }).first();
  await control.waitFor({ state: 'attached', timeout: 15_000 });
  await control.scrollIntoViewIfNeeded();
  const problems = [];
  const text = ((await control.textContent()) ?? '').replace(/\s+/g, ' ');
  if (view.expected ? !text.includes(view.expected) : /unavailable aboard/.test(text)) {
    problems.push(`the launch control reads "${text.trim()}"`);
  }
  const button = control.getByRole('button', { name: view.button });
  if (view.expected && !(await button.isDisabled())) problems.push('the launch button is enabled');
  const line = view.expected ? control.getByText(view.expected).first() : control.locator('p').nth(1);
  const size = await fontSize(line);
  if (size < 12) problems.push(`the launch line is ${size}px`);
  await control.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-launch.png`) });
  // #617: no word in the launch box breaks mid-word (it split "unavailabl/e" in a 200 px column).
  const splits = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, `[aria-label="${view.control}"]`));
  if (splits.length > 0) problems.push(`splits ${splits.slice(0, 6).map(shownSplit).join('; ')}`);
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  await focusable(page, page.locator('.ship-console__back').first(), label, 'Back');
  return { launchLine: view.expected ?? text.trim(), size };
}

async function checkRoleSelect(page, label) {
  await page.locator('.ship-role-select__intro').waitFor({ state: 'visible', timeout: 15_000 });
  await focusable(page, page.locator('.ship-role-select__intro .session-mode__back').first(), label, 'Back');
  await page.locator('.session-mode__panel').first().screenshot({
    path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-panel.png`) });
  return {};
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
            const result = view.kind === 'cards' ? await checkCards(page, label, view)
              : view.kind === 'contact' ? await checkContact(page, label, view)
                : view.kind === 'held' ? await checkHeldPress(page, label)
                  : view.kind === 'wing' ? await checkWing(page, label)
                    : view.kind === 'shuttle' ? await checkShuttle(page, label)
                      : view.kind === 'president' ? await checkPresident(page, label)
                      : view.kind === 'launch' ? await checkLaunch(page, label, view)
                      : await checkRoleSelect(page, label);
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
