import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';
import { DicePreconditionMiss, freshProcessAttempt, recordDicePreconditionMiss, retryInFreshProcesses,
  spawnScriptAttempt } from './dice-precondition-retry.mjs';
import { hostDestroyedByAttack, hostDestroyedByAttackReceipt } from './runner-dice-preconditions.mjs';

const evidencePath = process.env.PC08_ATTACK_EVIDENCE_PATH;
const uiUrl = process.env.PC08_UI_URL;
assert.ok(evidencePath && uiUrl, 'External evidence and the isolated app URL are required.');
await mkdir(dirname(evidencePath), { recursive: true });
// #596: the attack's server dice can destroy the Dione, which takes its Maliades out of the
// Executive Officer's member view before the member read below. As in the PC09 composed runner
// (#530), the parent runs the whole proof as fresh child processes, each in a new session, at most
// eight times; an attempt whose dice destroy the Dione is recorded as "precondition not met", and
// every claim is asserted only on the attempt that meets it. No attempt meeting it fails the run.
if (freshProcessAttempt() === null) {
  await retryInFreshProcesses({ label: 'PC08 composed attack', maxAttempts: 8, directory: dirname(evidencePath),
    run: ({ env }) => spawnScriptAttempt(fileURLToPath(import.meta.url), env) });
  process.exit(0);
}
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { MAINTENANCE_ORDERS } = require('../functions/lib/maintenanceOrder.js');
const { SHIP_DAMAGE_DECKS } = require('../functions/lib/shipDamage.js');
const { CALLABLE_RATE_LIMIT_POLICIES } = require('../functions/lib/callableRateLimit.js');
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim();
const maintenanceIntervalMs = Math.ceil(CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.windowMs /
  CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.maxRequests) + 50;
let lastMaintenanceStartedAt = 0;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const page = await context.newPage();
const browserErrors = [], checks = {}, actions = [], ranges = [], boarding = [], observations = [], dradisScreens = [];
let p605a;
const attackTurn = 2;
let sessionStoreModuleUrl = '/src/store/useSessionStore.ts';
let firestoreModuleUrl = '/src/lib/firestore.ts';
page.on('request', request => {
  const url = new URL(request.url());
  if (url.pathname === '/src/store/useSessionStore.ts' &&
      (url.searchParams.has('t') || !new URL(sessionStoreModuleUrl, uiUrl).searchParams.has('t'))) {
    sessionStoreModuleUrl = url.href;
  }
  if (url.pathname === '/src/lib/firestore.ts' &&
      (url.searchParams.has('t') || !new URL(firestoreModuleUrl, uiUrl).searchParams.has('t'))) {
    firestoreModuleUrl = url.href;
  }
});
page.on('pageerror', error => browserErrors.push(error.message));
let f;
async function snapshotIdentity() {
  return page.evaluate(async storeModuleUrl => {
    const { auth } = await import('/src/lib/firebase.ts');
    const { useSessionStore } = await import(storeModuleUrl);
    const s = useSessionStore.getState();
    return { uid: auth().currentUser?.uid, memberUid: s.me?.uid, sessionId: s.session?.id,
      roleId: s.me?.assignedRoleId, activeConsoleRoleId: s.me?.activeConsoleRoleId,
      connection: s.connection, freshness: s.sessionSnapshotFreshness };
  }, sessionStoreModuleUrl);
}
async function browserUntil(label, ready) {
  const deadline = Date.now() + 30_000;
  let last;
  while (Date.now() < deadline) {
    last = await snapshotIdentity();
    if (ready(last)) return last;
    await delay(250);
  }
  throw new Error(`${label}: ${JSON.stringify(last)}`);
}
async function joinThroughUi(code) {
  await page.goto(uiUrl);
  await page.getByRole('button', { name: /^REDUCED MOTION/i }).click();
  await page.getByRole('textbox', { name: 'Session code', exact: true }).fill(code);
  await page.getByRole('button', { name: 'Join a session', exact: true }).click();
  const waiver = page.getByRole('dialog', { name: 'CODE OF CONDUCT', exact: true });
  await waiver.waitFor();
  const acknowledgements = waiver.getByRole('checkbox', { name: /^Acknowledge regulation/ });
  await acknowledgements.first().waitFor();
  for (let index = 0; index < await acknowledgements.count(); index += 1) {
    await acknowledgements.nth(index).check();
  }
  assert.deepEqual(await acknowledgements.evaluateAll(checkboxes => checkboxes.map(checkbox => checkbox.checked)),
    [true, true, true], 'The authenticated browser acknowledges every real session regulation.');
  const acknowledge = waiver.getByRole('button', { name: 'Acknowledge regulations and continue', exact: true });
  await waiver.getByRole('status').getByText('FINAL CONFIRMATION READY', { exact: true }).waitFor();
  await acknowledge.click();
  await browserUntil('ordinary UI join', s => Boolean(s.uid && s.uid === s.memberUid));
  return page.evaluate(async () => {
    const { auth } = await import('/src/lib/firebase.ts');
    return { localId: auth().currentUser.uid, idToken: await auth().currentUser.getIdToken() };
  });
}
async function command(actor, name, data = {}) {
  if (name === 'runMaintenance') {
    await delay(Math.max(0, maintenanceIntervalMs - (Date.now() - lastMaintenanceStartedAt)));
    lastMaintenanceStartedAt = Date.now();
  }
  const result = f.ok(await f.call(actor, name, { sessionId: f.sessionId, ...data }), name);
  assert.notEqual(result?.status, 'stale', `${name} returned stale authority.`);
  actions.push({ name, status: result?.status ?? 'committed', revision: result?.revision ?? null });
  console.log(`${name}: ${result?.status ?? 'committed'}${result?.revision ? ` rev ${result.revision}` : ''}`);
  return result;
}
async function attackState() { return (await f.db.doc(`sessions/${f.sessionId}/wolfAttackState/current`).get()).data(); }
async function until(label, ready, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await attackState();
    if (ready(last)) return last;
    await delay(250);
  }
  throw new Error(`${label} did not become ready (step ${last?.currentStep}, revision ${last?.revision}).`);
}
async function replace(actor, replacementRoleId) {
  const eligibility = await command(f.gm, 'setReplacementEligibility', { instanceId: f.instanceId,
    requestId: randomUUID(), targetUid: actor.localId, reason: 'removed', expectedRevision: 0,
    expectedSetupRevision: (await f.session.get()).get('setupRevision') });
  await command(f.gm, 'assignReplacementRole', { instanceId: f.instanceId, requestId: randomUUID(),
    targetUid: actor.localId, replacementRoleId, expectedRevision: eligibility.revision,
    expectedSetupRevision: eligibility.setupRevision });
  await command(actor, 'refreshPresence', { activeConsoleRoleId: null });
}
async function grantCurrentShip(shipId) {
  const lease = (await f.db.doc(`sessions/${f.sessionId}/gmInstances/${f.instanceId}`).get()).data();
  const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
  await command(f.gm, 'setGmShipConsoleWriteGrant', { instanceId: f.instanceId, shipId, enabled: true, claimedAt });
}
async function maintain(shipId, consoles, refuelCraftIds) {
  await grantCurrentShip(shipId);
  let bayIndex = 0;
  for (const action of ['begin', ...MAINTENANCE_ORDERS[shipId], 'end']) {
    const current = await f.session.get();
    if (action === 'reactor' && current.get('shipDamage')?.[shipId]?.damagedSystemIds?.length) {
      await command(f.gm, 'repairAllShipDamage', { instanceId: f.instanceId, shipId, requestId: randomUUID(),
        expectedRevision: current.get('vesselActionRevisions')?.[shipId] ?? 0 });
    }
    const bays = SHIP_DAMAGE_DECKS[shipId].filter(card => card.systemId.startsWith('shuttle-bay'));
    const craftId = action === 'bays' ? refuelCraftIds[bayIndex] : undefined;
    const bayId = shipId === 'aegis' ? bays[bayIndex]?.systemId : bays[0]?.systemId;
    await command(f.gm, 'runMaintenance', { instanceId: f.instanceId, shipId, action,
      requestId: randomUUID(), expectedRevision: (await f.session.get()).get('maintenanceCycles')?.[shipId]?.revision ?? 0,
      ...(action === 'rations' ? { foodLevel: 0, waterLevel: 0 } : {}),
      ...(action === 'reactor' ? { consoles } : {}),
      ...(action === 'bays' ? { refuels: craftId ? { [bayId]: craftId } : {} } : {}) });
    if (action === 'bays') bayIndex += 1;
  }
}
function withoutReplayStatus(result) { const rest = { ...result }; delete rest.status; return rest; }
async function exactRetry(actor, name, request) {
  const first = await command(actor, name, request);
  const replay = await command(actor, name, request);
  assert.deepEqual(withoutReplayStatus(replay), withoutReplayStatus(first), `${name} changed its exact receipt.`);
  return first;
}
async function sourceChoice(actor, sourceId, range, index = 0) {
  const view = await command(actor, 'getWolfRangeSupportActionChoice', { sourceId, range });
  assert.equal(JSON.stringify(view).includes('dice'), false, 'Source read must omit locked dice.');
  const use = view.eligible === true && view.actionAvailable === true;
  const scrapBefore = sourceId === 'boa' ? (await f.session.get()).get('shuttleCargo').boa.scrap : undefined;
  const availableContacts = view.contacts.filter(contact => contact.available);
  const target = availableContacts[index % Math.max(1, availableContacts.length)];
  await exactRetry(actor, 'commitWolfRangeSupportActionChoice', { sourceId, range, requestId: randomUUID(),
    expectedTurn: view.turn, expectedRevision: view.revision, use,
    ...(use && sourceId === 'boa' ? { targetContactId: target?.contactId } : {}) });
  const scrapAfter = sourceId === 'boa' ? (await f.session.get()).get('shuttleCargo').boa.scrap : undefined;
  if (sourceId === 'boa') assert.equal(scrapAfter, scrapBefore - (use ? 1 : 0), 'Boa spends exactly one scrap only on use, including the exact retry.');
  return { sourceId, use, ...(sourceId === 'boa' ? { scrapBefore, scrapAfter } : {}) };
}
async function chooseFlights(range) {
  const wing = f.byRole('wing-commander');
  for (const [sourceId, shortCount] of [['fighter-wing-alpha', 4], ['fighter-wing-bravo', 1]]) {
    const view = await command(wing, 'getWolfFighterRangeActionChoice', { sourceId, range });
    const selected = view.fighters.slice(0, shortCount).map(({ fighterIndex }) => fighterIndex);
    const medium = sourceId === 'fighter-wing-alpha' && view.fighters.length > 1 && view.targets.length > 1
      ? [{ fighterIndex: view.fighters[0].fighterIndex, kind: 'attack', targetContactId: view.targets[0].instanceId },
        { fighterIndex: view.fighters[1].fighterIndex, kind: 'target-shift', targetContactId: view.targets[1].instanceId, shift: 1 }]
      : [];
    await exactRetry(wing, 'commitWolfFighterRangeActionChoice', { sourceId, range, requestId: randomUUID(),
      expectedTurn: view.turn, expectedRevision: view.revision,
      ...(range === 'medium-range' ? { actions: medium } : { fighterIndexes: selected }) });
  }
  for (const [sourceId, roleId] of [['pdf-escort-fighter-wing', 'refinery-124-pdf-colonel'], ['maliades', 'dione-engineer']]) {
    const actor = f.byRole(roleId);
    const view = await command(actor, 'getWolfEscortRangeActionChoice', { sourceId, range });
    const targets = view.targets;
    const medium = targets.length > 1
      ? [{ ...(sourceId === 'maliades' ? {} : { fighterIndex: 0 }), kind: 'attack', targetContactId: targets[0].instanceId },
        { ...(sourceId === 'maliades' ? {} : { fighterIndex: 1 }), kind: 'target-shift', targetContactId: targets[1].instanceId, shift: -1 }]
      : [];
    await exactRetry(actor, 'commitWolfEscortRangeActionChoice', { sourceId, range, requestId: randomUUID(),
      expectedTurn: view.turn, expectedRevision: view.revision,
      ...(range === 'medium-range' ? { actions: medium }
        : sourceId === 'maliades' ? { targetContactIds: targets.slice(0, 2).map(target => target.instanceId) }
          : { fighterIndexes: view.fighters.slice(0, 2).map(({ fighterIndex }) => fighterIndex) }) });
  }
}
function safeTargetAssignments(view) {
  const available = view.contacts.filter(({ available }) => available);
  const covered = new Map(available.map(contact => [contact.contactId, 0]));
  return view.hitSlots.map(slot => {
    assert.ok(Number.isSafeInteger(slot.damagePerHit) && slot.damagePerHit > 0, 'The EO receives each locked hit’s safe damage amount.');
    const chosen = [];
    for (let index = 0; index < Math.min(slot.count, available.length); index += 1) {
      const candidates = available.filter(contact => !chosen.includes(contact.contactId));
      const required = candidates.find(contact => (contact.requiredCoverageDamage ?? 0) > covered.get(contact.contactId));
      const target = required ?? candidates.find(contact => covered.get(contact.contactId) === 0) ?? candidates[0];
      chosen.push(target.contactId);
      covered.set(target.contactId, covered.get(target.contactId) + slot.damagePerHit);
    }
    return { actionId: slot.actionId, contactIds: chosen };
  });
}
async function completeBoarding() {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const state = await attackState();
    if (state.status === 'resolved') return state;
    let committed = false;
    for (const actor of [f.gm, ...f.players]) {
      const reply = await f.call(actor, 'getWolfBoardingSpecialChoice', { sessionId: f.sessionId,
        ...(actor === f.gm ? { instanceId: f.instanceId } : {}) });
      observations.push({ type: reply.result?.type, kind: reply.result?.choice?.kind, reason: reply.result?.reason,
        status: reply.status });
      if (observations.length > 50) observations.shift();
      if (reply.status !== 200 || reply.result.type !== 'wolf-boarding-special-choice-view') continue;
      const view = reply.result, choice = view.choice;
      let decision;
      if (choice.kind === 'commander') decision = { kind: 'commander', targetShipId: choice.targets[0]?.targetShipId ?? null };
      else if (choice.kind === 'relocation') decision = { kind: 'relocation', craftId: choice.craftId,
        targetShipId: null, expectedControlRevision: choice.controlRevision };
      else if (choice.kind === 'militia') decision = { kind: 'militia', targetShipId: choice.targetShipId,
        militiaDoubleTeams: choice.doubleDiceAvailable, militiaFrontLineDice: 0 };
      else if (choice.kind === 'reroll') decision = { kind: 'reroll', source: choice.source,
        targetShipId: choice.targetShipId, dieIndexes: choice.dice.slice(0, choice.maxRerolls).map(die => die.dieIndex) };
      else decision = { kind: 'commander-ruling', targetShipId: choice.targetShipId,
        rulingText: 'The unresolved Commander consequence is contained for this disposable attack.' };
      await exactRetry(actor, 'commitWolfBoardingSpecialChoice', { requestId: randomUUID(), expectedTurn: view.turn,
        expectedRevision: view.revision, choice: decision, ...(choice.kind === 'commander-ruling' ? { instanceId: f.instanceId } : {}) });
      boarding.push({ kind: choice.kind }); committed = true; break;
    }
    if (committed) continue;
    for (const actor of f.players) {
      const reply = await f.call(actor, 'getWolfBoardingDefenceChoice', { sessionId: f.sessionId });
      if (reply.status !== 200 || reply.result.choiceStatus !== 'pending') continue;
      const view = reply.result;
      await exactRetry(actor, 'commitWolfBoardingDefenceChoice', { requestId: randomUUID(), expectedTurn: view.turn,
        expectedRevision: view.revision, targetShipId: view.targetShipId, securityTeams: Math.min(1, view.availableSecurityTeams) });
      boarding.push({ kind: 'defence', target: view.targetShipId }); committed = true; break;
    }
    if (!committed) await delay(250);
  }
  throw new Error('The genuine boarding choices did not reach atomic finalization.');
}
try {
  f = await createPc07AuthenticatedSession('PC08 normal composed range attack', 20, { keepAlive: true,
    expansion: 'capybara', browserRoleId: 'executive-officer', joinBrowserPlayer: joinThroughUi });
  console.log(`Disposable normal session: ${f.sessionId}`);
  const eo = f.byRole('executive-officer'), wing = f.byRole('wing-commander');
  const captain = f.byRole('admiral'), commander = f.byRole('shepherd-scientist');
  // Optional ships are admitted in Coordination, then the next normal Team
  // phase charges their systems. The GM explicitly defers the first window.
  await f.session.update(endedTeamPhaseClock((await f.session.get()).data(), { openAirspaceMs: 600_000 }));
  await command(wing, 'beginOpenAirspacePhase', { expectedTurn: 1 });
  await command(f.gm, 'setSmallShipDocking', { instanceId: f.instanceId, requestId: randomUUID(),
    smallShipId: 'gorgoneion', hostShipId: 'aegis', docked: true, expectedRevision: 0 });
  await replace(captain, 'gorgoneion-captain');
  await replace(commander, 'wolf-commander');
  await command(f.gm, 'setWolfAttackWindow', { instanceId: f.instanceId, requestId: randomUUID(), expectedRevision: 0, status: 'deferred' });
  await command(f.gm, 'advanceTurn', { instanceId: f.instanceId, requestId: randomUUID(), expectedTurn: 1, overridePhaseTimer: true });
  const hold = (await f.session.get()).get('turnPhase').timerPause;
  await command(eo, 'clearTurnAdvanceInterstitial', { requestId: randomUUID(), expectedCycle: attackTurn, expectedPausedAt: hold.pausedAt });
  await maintain('aegis', ['command-and-control', 'missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha', 'fighter-bay-bravo'], ['pallas', 'starlight']);
  await maintain('dione', ['fighter-bay'], ['maliades']);
  await maintain('refinery-124', ['fighter-bay'], []);
  await maintain('icebreaker', ['mining-drone-control'], ['highwall']);
  await maintain('capybara', ['scrap-refinery'], []);
  // The printed full ration choice is funded normally by the docked AEGIS
  // host, so setup unrest cannot skip the two consoles this proof needs.
  for (const action of ['begin', 'rations', 'unrest', 'riot', 'reactor', 'end']) {
    await command(captain, 'runSmallShipMaintenance', { smallShipId: 'gorgoneion', action, requestId: randomUUID(),
      expectedRevision: (await f.session.get()).get('smallShipStates').gorgoneion.cycle.revision,
      ...(action === 'rations' ? { foodLevel: 3, waterLevel: 3 } : {}),
      ...(action === 'reactor' ? { consoles: ['missile-array', 'force-field-projector'] } : {}) });
  }
  await grantCurrentShip('aegis');
  let current = await f.session.get();
  while (current.get('shipResources').aegis.ore !== 9) {
    await command(f.gm, 'adjustShipResource', { instanceId: f.instanceId, requestId: randomUUID(), shipId: 'aegis',
      resourceId: 'ore', delta: current.get('shipResources').aegis.ore < 9 ? 1 : -1,
      expectedRevision: current.get('vesselActionRevisions').aegis });
    current = await f.session.get();
  }
  // The only privileged fixture mutation accelerates this disposable clock.
  await f.session.update(endedTeamPhaseClock((await f.session.get()).data(), { openAirspaceMs: 600_000 }));
  await command(wing, 'beginOpenAirspacePhase', { expectedTurn: attackTurn });
  const cargoSession = await f.session.get();
  const boaCargo = await exactRetry(f.byRole('capybara-recycler'), 'transferShuttleCargoCommand', {
    requestId: randomUUID(), shuttleId: 'boa', resourceId: 'scrap', direction: 'load', amount: 3,
    expectedControlRevision: cargoSession.get('shuttleControl').boa.revision,
  });
  assert.equal(boaCargo.shuttleAmount, 3, 'Normal holder cargo transfer supplies three paid range opportunities.');
  checks.normalBoaCargoTransferAndRetry = true;
  await command(f.gm, 'unlockPressAirspace', { instanceId: f.instanceId });
  const phaseBefore = (await f.session.get()).get('turnPhase');
  const departureId = randomUUID();
  await command(wing, 'requestShuttleDeparture', { requestId: departureId, shuttleId: 'starlight', destinationShipId: 'icebreaker',
    expectedControlRevision: 0, expectedCycle: attackTurn });
  await command(wing, 'beginShuttleTransit', { requestId: randomUUID(), shuttleId: 'starlight',
    expectedDepartureRequestId: departureId, expectedControlRevision: 0, expectedCycle: attackTurn });
  await command(f.gm, 'setWolfAttackWindow', { instanceId: f.instanceId, requestId: randomUUID(), expectedRevision: 1, status: 'due' });
  // Keep the full printed capacity while using three Transports in this
  // automatic-finalization branch. Targeting and all other dice remain server-owned.
  const shipIds = [...Array(14).fill('wolf-fighter-wing'), ...Array(3).fill('wolf-assault-transport')];
  const prep = await command(f.gm, 'stageWolfAttackPreparation', { instanceId: f.instanceId, requestId: randomUUID(),
    expectedRevision: 0, turn: attackTurn, shipIds,
    targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' });
  const declareRequest = { instanceId: f.instanceId, requestId: randomUUID(), expectedRevision: prep.revision };
  const declaration = await command(f.gm, 'declareWolfAttack', declareRequest);
  assert.equal((await f.db.doc(`sessions/${f.sessionId}/shuttleTransitChains/starlight`).get()).exists, false);
  checks.normalTwentyPlayerPreparationAndActualTransitParking = true;
  const force = await command(captain, 'getWolfForceFieldChoice');
  await exactRetry(captain, 'commitWolfForceFieldChoice', { requestId: randomUUID(), expectedTurn: force.turn,
    expectedRevision: force.revision, targetShipId: 'aegis' });
  await page.goto(`${uiUrl}/#/console`);
  await page.getByRole('heading', { name: 'Stations and consoles', exact: true }).waitFor();
  await browserUntil('fresh same-actor station choice', s => s.uid === eo.localId && s.sessionId === f.sessionId &&
    s.roleId === 'executive-officer' && s.connection === 'live' && s.freshness === 'server');
  await page.getByRole('link', { name: 'AEGIS // Executive Officer // HELD BY YOU', exact: true }).click();
  await browserUntil('fresh same-actor Executive Officer console', s => s.uid === eo.localId &&
    s.sessionId === f.sessionId && s.activeConsoleRoleId === 'executive-officer' &&
    s.connection === 'live' && s.freshness === 'server');
  const purchaseButton = page.getByRole('button', { name: 'Enrich warheads // 5 ore', exact: true });
  const hydrationNotice = page.getByText('The Executive Officer authority changed before this response arrived.', { exact: true }).first();
  await Promise.race([purchaseButton.waitFor({ state: 'visible', timeout: 30_000 }),
    hydrationNotice.waitFor({ state: 'visible', timeout: 30_000 })]);
  if (!await purchaseButton.isVisible()) {
    observations.push({ kind: 'ordinary-warhead-read-refresh', reason: await hydrationNotice.innerText(),
      identity: await snapshotIdentity() });
    await page.getByRole('button', { name: 'Refresh enriched warheads', exact: true }).click();
  }
  let warheadRequest;
  const capture = request => { if (request.url().endsWith('/commitAegisEnrichedWarheadChoice')) warheadRequest = request.postDataJSON().data; };
  page.on('request', capture);
  await purchaseButton.click({ timeout: 30_000 });
  await until('ordinary live warhead purchase', state => state.enrichedWarheads?.status === 'enriched');
  page.off('request', capture);
  assert.ok(warheadRequest, 'The actual panel sent the ordinary actor purchase.');
  assert.equal((await f.session.get()).get('shipResources').aegis.ore, 4);
  await command(eo, 'commitAegisEnrichedWarheadChoice', warheadRequest);
  assert.equal((await f.session.get()).get('shipResources').aegis.ore, 4);
  await page.screenshot({ path: `${dirname(evidencePath)}/normal-phone-enriched-warheads.png`, fullPage: true });
  checks.livePhoneWarheadPanelAndExactFiveOreRetry = true;
  await until('private targeting after the purchase choice', state => state.calculationReceipt?.step === 'targeting');
  const launchSession = await f.session.get();
  const launchFuel = session => Object.fromEntries(Object.entries(session.get('shipResources')).map(([shipId, resources]) => [shipId, resources.fuel]));
  for (const wingId of ['fighter-wing-alpha', 'fighter-wing-bravo']) {
    const view = await command(wing, 'getAegisFighterWingLaunch', { wingId });
    await exactRetry(wing, 'launchAegisFighterWing', { wingId, requestId: randomUUID(), expectedTurn: view.turn,
      expectedRevision: view.revision, expectedWingRevision: view.wingRevision });
  }
  const pdf = await command(f.byRole('refinery-124-pdf-colonel'), 'getPdfEscortWingLaunch');
  await exactRetry(f.byRole('refinery-124-pdf-colonel'), 'launchPdfEscortWing', { requestId: randomUUID(),
    expectedTurn: pdf.turn, expectedRevision: pdf.revision, expectedWingRevision: pdf.wingRevision });
  const m = await command(f.byRole('dione-engineer'), 'getDioneMaliadesLaunch');
  await exactRetry(f.byRole('dione-engineer'), 'launchDioneMaliades', { requestId: randomUUID(), expectedTurn: m.turn, expectedRevision: m.revision });
  assert.deepEqual(launchFuel(await f.session.get()), launchFuel(launchSession), 'Current charged fighter launch consumes no extra ship fuel.');
  const target = await command(commander, 'getWolfCommanderTargeting');
  await command(commander, 'finishWolfCommanderTargetingRerolls', { requestId: randomUUID(), expectedTurn: target.turn, expectedRevision: target.revision });
  const cnc = await command(eo, 'getAegisCommandAndControl');
  await exactRetry(eo, 'passAegisCommandAndControl', { requestId: randomUUID(), expectedTurn: cnc.turn, expectedRevision: cnc.revision });
  checks.independentFourSourceLaunchesWithoutExtraFuel = true;
  for (const range of ['long-range', 'medium-range', 'short-range']) {
    await until(range, state => state.currentStep === range);
    const support = [];
    if (range !== 'long-range') {
      await command(wing, 'disconnectFromSession');
      await delay(300);
      assert.equal((await attackState()).currentStep, range);
      assert.equal((await attackState()).rangeDecisions?.[range]?.lock, undefined);
      await command(wing, 'resumeSession');
      await command(wing, 'refreshPresence', { activeConsoleRoleId: 'wing-commander' });
      await chooseFlights(range);
      support.push(await sourceChoice(f.byRole('icebreaker-miner'), 'highwall', range, 2));
    }
    support.push(await sourceChoice(captain, 'gorgoneion-missile-array', range));
    support.push(await sourceChoice(f.byRole('capybara-recycler'), 'boa', range, 3));
    const view = await command(eo, 'getWolfRangeActionChoice');
    const locked = await exactRetry(eo, 'commitWolfRangeActionChoice', { requestId: randomUUID(), expectedTurn: view.turn,
      expectedRevision: view.revision, range,
      // The AEGIS commits only its own weapons, as its console does; support sources commit their own choice.
      actionIds: view.eligibleActions.filter(action => action.sourceId.startsWith('aegis-')).map(action => action.actionId) });
    const lockedState = await attackState();
    const lockedDice = lockedState.rangeDecisions?.[range]?.lock?.dice;
    if (locked.choiceStatus === 'targets-required') {
      const assignmentView = await command(eo, 'getWolfRangeActionChoice');
      const assignments = safeTargetAssignments(assignmentView);
      observations.push({ range, assignmentView, assignments });
      await exactRetry(eo, 'assignWolfRangeTargets', { requestId: randomUUID(), expectedTurn: assignmentView.turn,
        expectedRevision: assignmentView.revision, range, assignments });
    }
    const resolved = await attackState();
    const receipt = resolved.rangeReceipts.find(item => item.range === range);
    assert.ok(receipt, 'Each range retains one committed immutable receipt.');
    if (range === 'long-range') {
      const targeting = resolved.calculationReceipt.targeting;
      assert.equal(resolved.calculationReceipt.composition.damageCapacity, 20);
      assert.deepEqual(receipt.targetSnapshot, targeting.rolls.map(({ shipId, target }, index) => ({
        instanceId: `${index}:${shipId}`, target,
      })), 'The canonical Long Range targets match the actual immutable server targeting receipt.');
      checks.normalCanonicalTargetingReceipt = true;
    }
    if (lockedDice) assert.deepEqual(receipt.dice, lockedDice.map(die => ({ actionId: die.actionId, sourceId: die.sourceId,
      range: die.range, rolls: die.rolls, successes: die.successes, damage: die.damage })),
    'Assignment must consume the same source dice in the canonical final receipt.');
    ranges.push({ range, support, sourceIds: [...new Set(receipt.dice.map(die => die.sourceId))],
      diceCount: receipt.dice.reduce((sum, die) => sum + die.rolls.length, 0), targetShiftCount: receipt.targetShifts.length });
  }
  checks.allSourcesUseOneLockAndCurrentActorChoices = true;
  checks.disconnectedEntitledFlightsRemainPending = true;
  const finalState = await completeBoarding();
  for (const kind of ['commander', 'relocation', 'defence']) {
    assert.ok(boarding.some(choice => choice.kind === kind), `The ordinary attack traverses a genuine ${kind} decision.`);
  }
  const finalSession = (await f.session.get()).data();
  assert.equal(finalState.currentStep, 'resolved');
  assert.equal(finalState.airspaceLocked, false);
  assert.equal(finalSession.turnPhase.airspace.state, 'lifted');
  assert.equal(finalSession.turnPhase.airspace.pressAccess, phaseBefore.airspace.pressAccess);
  assert.ok(Date.parse(finalSession.turnPhase.openAirspaceEndsAt) >= Date.parse(phaseBefore.openAirspaceEndsAt));
  checks.genuineBoardingChoicesAndAtomicPressMovementClockReopening = true;
  const audience = await page.evaluate(async ({ moduleUrl, sessionId, attackId }) => {
    const { subscribeWolfAttackMemberView } = await import(moduleUrl);
    return new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      const timer = setTimeout(() => { unsubscribe(); reject(new Error('Final member audience did not hydrate.')); }, 30_000);
      unsubscribe = subscribeWolfAttackMemberView(sessionId, view => {
        if (!view || view.attackId !== attackId || view.currentStep !== 'resolved') return;
        clearTimeout(timer); unsubscribe(); resolve(view);
      });
    });
  }, { moduleUrl: firestoreModuleUrl, sessionId: f.sessionId, attackId: finalState.attackId });
  assert.equal(audience.revision, finalState.revision);
  assert.equal(audience.status, 'resolved');
  assert.equal(JSON.stringify(audience).includes('rolls'), false);
  assert.equal(JSON.stringify(audience).includes('actorUid'), false);
  const targetlessResults = audience.results.filter(result => result.targetId === null);
  for (const result of targetlessResults) {
    assert.ok(['highwall', 'gorgoneion-missile-array', 'boa'].includes(result.sourceId));
    assert.deepEqual(result.outcome, { damage: 0 });
    assert.equal(result.bearing, null);
  }
  const storedTargetlessResults = finalState.memberResults.filter(result => result.targetId === null);
  assert.equal(targetlessResults.length, storedTargetlessResults.length, 'Ordinary hydration retains every committed support miss.');
  const supportResults = audience.results.filter(result =>
    ['highwall', 'gorgoneion-missile-array', 'boa'].includes(result.sourceId));
  assert.ok(supportResults.length > 0, 'The ordinary attack publishes real support outcomes.');
  assert.equal(supportResults.filter(result => result.effect.includes('AEGIS')).length, 0,
    'Support outcomes retain their printed source label.');
  assert.equal(new Set(supportResults.map(result => JSON.stringify([
    result.range, result.sourceId, result.contactReference,
  ]))).size, supportResults.length, 'Each source publishes each assigned contact once per range.');
  checks.supportResultsAreUniqueAndPrinted = true;
  const escortResults = audience.results.filter(result => ['pdf-escort-wing', 'maliades'].includes(result.sourceId));
  assert.equal(escortResults.filter(result => result.effect.includes('AEGIS')).length, 0,
    'Escort outcomes retain their printed source label.');
  const shortReceipt = finalState.rangeReceipts.find(receipt => receipt.range === 'short-range');
  const expectedPdfHits = shortReceipt.assignments
    .filter(assignment => assignment.actionId.startsWith('pdf-escort-wing-short-'))
    .reduce((count, assignment) => count + assignment.targetInstanceIds.length, 0);
  assert.equal(audience.results.filter(result => result.sourceId === 'pdf-escort-wing' &&
    result.range === 'short' && result.effect === 'PDF Escort Wing attack hit').length, expectedPdfHits,
  'Each committed PDF Short assigned hit publishes its printed result exactly once.');
  checks.escortResultsArePrintedAndMatchCommittedHits = true;
  checks.resolvedAudienceHydratesThroughActualMemberSubscription = true;
  const snapshot = { phase: finalSession.turnPhase, resources: finalSession.shipResources, damage: finalSession.shipDamage,
    population: finalSession.shipSurvivors, ticker: finalSession.fleetTicker };
  assert.deepEqual(await command(f.gm, 'declareWolfAttack', declareRequest), declaration);
  const replaySession = (await f.session.get()).data();
  assert.deepEqual({ phase: replaySession.turnPhase, resources: replaySession.shipResources, damage: replaySession.shipDamage,
    population: replaySession.shipSurvivors, ticker: replaySession.fleetTicker }, snapshot);
  await command(wing, 'requestShuttleDeparture', { requestId: randomUUID(), shuttleId: 'starlight', destinationShipId: 'icebreaker',
    expectedControlRevision: 0, expectedCycle: attackTurn });
  checks.finalReplayAndActualMovementAfterReopening = true;
  for (const path of ['', '/wolfAttackState/current', '/wolfAttackPreparation/current', '/serverState/pdfEscortWing']) {
    const reply = await fetch(`http://127.0.0.1:${f.config.firestorePort}/v1/projects/${f.project}/databases/(default)/documents/sessions/${f.sessionId}${path}`,
      { headers: { Authorization: `Bearer ${eo.idToken}` } });
    assert.equal(reply.status, 403, 'Ordinary direct reads cannot disclose private authority.');
  }
  // P605a: this is the ordinary player's live ShipPlot, hydrated from the
  // actual P433a member view and gated by the current local navigation sample.
  const dradis = page.locator('.wolf-attack-dradis');
  await dradis.waitFor({ state: 'visible', timeout: 30_000 });
  const zoom = page.getByRole('button', { name: 'Zoom into DRADIS panel', exact: true });
  if (await zoom.isVisible()) await zoom.click();
  await dradis.getByRole('region', { name: 'Wolf attack committed readings', exact: true })
    .waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await dradis.getAttribute('data-complete'), 'true');
  const projectionAndVisibility = await page.evaluate(async storeModuleUrl => {
    const [{ readFleetGroupNavigation }, { localDradisContacts }, { ALL_VESSEL_DEFINITIONS }, { useSessionStore }] =
      await Promise.all([import('/src/lib/fleetGroupService.ts'), import('/src/components/localDradisContacts.ts'),
        import('/src/data/ships.ts'), import(storeModuleUrl)]);
    const state = useSessionStore.getState();
    const navigation = await readFleetGroupNavigation();
    const contacts = localDradisContacts('aegis', navigation, state.session?.shipDamage);
    return { currentSession: state.session?.id === state.me?.sessionId, groupId: navigation.groupId,
      targetIds: contacts.flatMap(contact => 'id' in contact && contact.id.startsWith('ship:')
        ? [contact.id.slice('ship:'.length)] : []),
      vessels: ALL_VESSEL_DEFINITIONS.map(({ id, name }) => ({ id, name })) };
  }, sessionStoreModuleUrl);
  assert.equal(projectionAndVisibility.currentSession, true);
  assert.match(projectionAndVisibility.groupId, /^fleet-[1-9][0-9]*$/);
  const localTargetIds = new Set(projectionAndVisibility.targetIds);
  const vesselNames = new Map(projectionAndVisibility.vessels.map(vessel => [vessel.id, vessel.name]));
  const safeRows = audience.results.flatMap(result => {
    let target;
    if (result.targetId === null) target = 'None';
    else if (vesselNames.has(result.targetId)) {
      if (!localTargetIds.has(result.targetId)) return [];
      target = vesselNames.get(result.targetId);
    } else if (/^Wolf contact [1-9][0-9]*$/.test(result.contactReference)) target = result.contactReference;
    else return [];
    return [{ range: result.range === 'boarding' ? 'Boarding' : `${result.range} range`, target,
      bearing: typeof result.bearing === 'number' ? `${result.bearing}°` : 'Unknown', effect: result.effect }];
  });
  const renderedRows = await dradis.locator('.wolf-attack-dradis__result').evaluateAll(rows => rows.map(row => {
    const fields = Object.fromEntries(Array.from(row.querySelectorAll('.wolf-attack-dradis__values > div')).map(item =>
      [item.querySelector('dt')?.textContent?.trim(), item.querySelector('dd')?.textContent?.trim()]));
    return { range: row.querySelector('.wolf-attack-dradis__result-header span')?.textContent?.trim(),
      target: fields.Target, bearing: fields.Bearing, effect: fields.Effect, outcome: fields.Outcome, source: fields.Source };
  }));
  const rowKey = row => JSON.stringify([row.range, row.target?.toUpperCase(), row.bearing, row.effect]);
  assert.deepEqual(renderedRows.map(rowKey).sort(), safeRows.map(row => rowKey(row)).sort(),
    'The live readout renders exactly the committed rows eligible under current same-group/same-fix contacts.');
  assert.ok(renderedRows.length > 0 && renderedRows.every(row => row.source && row.outcome));
  assert.equal(await dradis.locator('[data-x], [data-y]').count(), 0, 'The textual readout invents no target geometry.');
  assert.equal(await dradis.locator('[data-known="false"]').count(), safeRows.filter(row => row.bearing === 'Unknown').length);
  const readoutText = await dradis.innerText();
  for (const result of audience.results) {
    if (result.targetId && !vesselNames.has(result.targetId)) {
      assert.equal(readoutText.includes(result.targetId), false, 'Opaque Wolf IDs are never disclosed.');
    }
  }
  // #530: since d5e227e05 a resolved attack also publishes the aggregate remaining and returning
  // Wolf threat counts (never which ships), so the exact key list includes them and pins their shape.
  assert.ok(Number.isSafeInteger(audience.remainingThreatCount) && audience.remainingThreatCount >= 0 &&
    Number.isSafeInteger(audience.returningThreatCount) && audience.returningThreatCount >= 0 &&
    audience.returningThreatCount <= audience.remainingThreatCount,
  'A resolved attack publishes only aggregate remaining and returning threat counts.');
  assert.deepEqual(Object.keys(audience).sort(), ['attackId', 'currentStep', 'deadlineAt', 'phase', 'range', 'redaction',
    'remainingThreatCount', 'results', 'returningThreatCount', 'revision', 'schemaVersion', 'serverTime', 'sessionId',
    'status', 'turn', 'type', 'visibility'].sort());
  checks.p605aAuthenticatedProjectionAndLocalTargetFilter = true;

  const readings = dradis.locator('.wolf-attack-dradis__readings');
  await readings.focus();
  assert.equal(await readings.evaluate(element => element === document.activeElement), true,
    'The committed readings region is keyboard-focusable.');
  await page.keyboard.press('Tab');
  assert.equal(await readings.evaluate(element => element === document.activeElement), false,
    'Keyboard navigation continues past the readings region.');
  checks.p605aKeyboardFocus = true;
  assert.equal(await page.locator('[data-motion]').first().getAttribute('data-motion'), 'reduce',
    'The ordinary player selected reduced motion through the real landing control.');
  const sweep = page.locator('.contact-plot__sweep').first();
  assert.equal(await sweep.evaluate(element => getComputedStyle(element).animationDuration), '0s');
  checks.p605aReducedMotion = true;

  for (const [width, height] of [[320, 740], [390, 844], [844, 390], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const metrics = await page.evaluate(() => {
      const panel = document.querySelector('.wolf-attack-dradis');
      const list = document.querySelector('.wolf-attack-dradis__readings');
      if (!panel || !list) throw new Error('DRADIS readout disappeared during responsive resize.');
      const rect = panel.getBoundingClientRect();
      return { docWidth: document.documentElement.scrollWidth, viewportWidth: document.documentElement.clientWidth,
        panelWidth: rect.width, panelHeight: rect.height, readingsHeight: list.clientHeight,
        font: getComputedStyle(panel).fontFamily, scroll: getComputedStyle(list).overflowY };
    });
    assert.ok(metrics.docWidth <= metrics.viewportWidth, `${width}x${height} horizontally overflows.`);
    assert.ok(metrics.panelWidth > 0 && metrics.panelHeight > 0 && metrics.readingsHeight > 0);
    assert.match(metrics.font, /mono|courier|menlo|consolas/i);
    assert.equal(metrics.scroll, 'auto');
    dradisScreens.push({ width, height, ...metrics });
    await page.screenshot({ path: `${dirname(evidencePath)}/${width}x${height}-wolf-attack-dradis.png`, fullPage: true });
  }
  checks.p605aResponsiveCicAndScrollable = true;

  const aboardUrl = page.url();
  await page.goBack({ waitUntil: 'commit' });
  await page.waitForFunction(previous => location.href !== previous, aboardUrl);
  await dradis.waitFor({ state: 'detached', timeout: 10_000 });
  await page.goForward({ waitUntil: 'commit' });
  await dradis.waitFor({ state: 'visible', timeout: 15_000 });
  checks.p605aBackAndReturn = true;

  await context.setOffline(true);
  await browserUntil('offline P605 authority withdrawal', state => state.connection === 'offline');
  await dradis.waitFor({ state: 'detached', timeout: 10_000 });
  checks.p605aOfflineWithdrawsProjection = true;
  await context.setOffline(false);
  const resumedEo = f.ok(await f.call(eo, 'resumeSession', { sessionId: f.sessionId }), 'P605 same-player resume');
  assert.equal(resumedEo.player.assignedRoleId, 'executive-officer');
  f.ok(await f.call(eo, 'refreshPresence', { sessionId: f.sessionId, activeConsoleRoleId: 'executive-officer' }),
    'P605 current console refresh');
  await page.reload();
  await browserUntil('same actor fresh P605 reload', state => state.uid === eo.localId && state.memberUid === eo.localId &&
    state.sessionId === f.sessionId && state.roleId === 'executive-officer' && state.connection === 'live' &&
    state.freshness === 'server');
  // Reload may restore the generic station chooser after Back; resume the
  // authorized console through the ordinary route before requiring DRADIS.
  await page.goto(`${uiUrl}/#/console`);
  await page.getByRole('heading', { name: 'Stations and consoles', exact: true }).waitFor();
  await page.getByRole('link', { name: 'AEGIS // Executive Officer // HELD BY YOU', exact: true }).click();
  await browserUntil('same-actor current Executive Officer after reconnect', state => state.uid === eo.localId &&
    state.sessionId === f.sessionId && state.roleId === 'executive-officer' &&
    state.activeConsoleRoleId === 'executive-officer' && state.connection === 'live' && state.freshness === 'server');
  await dradis.waitFor({ state: 'visible', timeout: 15_000 });
  const reconnectZoom = page.getByRole('button', { name: 'Zoom into DRADIS panel', exact: true });
  if (await reconnectZoom.isVisible()) await reconnectZoom.click();
  // #596: the reconnected DRADIS renders its committed rows just after the panel itself appears, so wait
  // for the first row, within the same 15 s as the panel wait above, before asserting there is at least one.
  await dradis.locator('.wolf-attack-dradis__result').first().waitFor({ state: 'attached', timeout: 15_000 });
  assert.ok(await dradis.locator('.wolf-attack-dradis__result').count() > 0);
  checks.p605aSameIdentityReconnectReload = true;
  p605a = { visibleTargetIds: projectionAndVisibility.targetIds, eligibleRows: safeRows.length,
    renderedRows: renderedRows.length, unknownBearingRows: renderedRows.filter(row => row.bearing === 'Unknown').length,
    dradisScreens };
  // #596: a destroyed Dione is no claim but the ground the member read stands on, so it is checked
  // here, after every claim that does not need it, P605a included, and recorded as a dice miss for a
  // fresh attempt.
  if (hostDestroyedByAttack(finalSession.shipDamage, 'dione')) {
    const receipt = finalState.calculationReceipt;
    assert.ok(hostDestroyedByAttackReceipt(finalSession.shipDamage, receipt, 'dione'),
      'The session records the Dione destroyed, but the attack receipt did not destroy it: a failure, not a dice miss.');
    throw new DicePreconditionMiss('the attack leaves dione intact (the member read of the Maliades it carries)', {
      attempt: freshProcessAttempt(), attackId: finalState.attackId,
      targeting: receipt?.targeting ?? null, ranges: receipt?.ranges ?? null,
      fleetDamage: (receipt?.fleetDamage ?? []).map(({ target, amount, state }) => ({ target, amount, destroyed: state?.destroyed ?? null })) });
  }
  const member = await command(eo, 'getCurrentMemberSession');
  assert.ok(member.session);
  assert.equal(Object.hasOwn(member.session, 'wolfAttackState'), false);
  assert.ok(member.session.maliadesState, 'The member reads the surviving Dione\'s Maliades through its operational view.');
  assert.equal(JSON.stringify(member.session.maliadesState).includes('rolls'), false);
  checks.privateRootEscortRulesAndMemberDurabilityAllowlist = true;
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(f.heartbeatFailures, []);
  await writeFile(evidencePath, `${JSON.stringify({ kind: 'normal-authenticated-local-emulator-ui-http-composed-gameplay',
    sourceCommit, ordinaryRoster: 20, preparedScene: false, productionGameplay: false,
    fixtureChanges: ['disposable clock deadlines only'], normalFacilitatorDecisions: ['Coordination-phase optional ship and replacement admission',
      'explicitly deferred first window and ordinary early cycle advance',
      'current ship write grants', 'audited resource adjustment to nine AEGIS ore', 'audited maintenance damage correction if required',
      ...(boarding.some(item => item.kind === 'commander-ruling') ? ['explicit incomplete Commander consequence ruling'] : [])],
    checks, actions, ranges, boarding, audience, p605a, preparationInputs: { shipIds, targetAssignments: [] }, targetlessResultCount: targetlessResults.length,
    sessionStoreModuleUrl, firestoreModuleUrl, browserErrors, heartbeatFailures: f.heartbeatFailures,
    identitiesRetained: false, completedAt: new Date().toISOString() }, null, 2)}\n`);
  console.log('PC08 ordinary composed source attack and live phone warhead proof passed.');
} catch (error) {
  // A dice precondition miss is recorded for the parent, which starts a fresh attempt; it is never a pass.
  if (await recordDicePreconditionMiss(error)) {
    console.log(`PC08 composed attack attempt ${freshProcessAttempt()}: ${error.message}`);
    process.exitCode = 1;
  } else {
  const state = f ? await attackState() : undefined;
  // #530: the inputs the local DRADIS fix waits for, so a missing readout names its cause.
  const localDradisInputs = await page.evaluate(async storeModuleUrl => {
    const { useSessionStore } = await import(storeModuleUrl);
    const s = useSessionStore.getState();
    return { role: s.me?.role, hasFleetGroup: Boolean(s.me?.fleetGroupId), phase: s.session?.phase,
      connection: s.connection, freshness: s.sessionSnapshotFreshness, online: navigator.onLine,
      route: location.hash.replace(/[0-9a-zA-Z_-]{20,}/g, '<id>') };
  }, sessionStoreModuleUrl).catch(cause => ({ unavailable: String(cause?.message ?? cause) }));
  if (state) await writeFile(`${evidencePath}.private-state.json`, `${JSON.stringify({ sourceCommit, state }, null, 2)}\n`);
  await page.screenshot({ path: `${dirname(evidencePath)}/failure.png`, fullPage: true }).catch(() => {});
  await writeFile(`${evidencePath}.failure.json`, `${JSON.stringify({ sourceCommit, message: error.message, checks, actions, ranges, boarding,
    step: state?.currentStep, revision: state?.revision, status: state?.status, resolutionBlocker: state?.resolutionBlocker,
    decisionSummary: state?.decisionSummary, localDradisInputs, observations, browserErrors, sessionStoreModuleUrl }, null, 2)}\n`);
  throw error;
  }
} finally {
  const keepCleanupAlive = setInterval(() => {}, 1000);
  try { await browser.close(); if (f) { await f.cleanup(); await f.db.terminate(); } }
  finally { clearInterval(keepCleanupAlive); }
}
