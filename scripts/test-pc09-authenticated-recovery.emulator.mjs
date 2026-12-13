import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';
import { assertMaliadesMemberRead, pdfShortDiceSparedEveryFighter, recordRunnerFailure } from './native-runner-checks.mjs';
import { DicePreconditionMiss, freshProcessAttempt, recordDicePreconditionMiss, retryInFreshProcesses,
  spawnScriptAttempt } from './dice-precondition-retry.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const evidencePath = process.env.PC09_AUDIT_EVIDENCE_PATH;
const uiUrl = process.env.PC09_AUDIT_UI_URL;
assert.ok(evidencePath && uiUrl, 'External evidence and the isolated app URL are required.');
await mkdir(dirname(evidencePath), { recursive: true });
// #530 (review N10): the durable-loss claim needs the four P.D.F. Short Range dice to destroy at
// least one fighter, and a die destroys one only on 1 or 2, so about one ordinary run in five has none
// to carry (0.6.1 runs 1 and 2 rolled 6, 5, 4, 6 and 5, 5, 3, 3). The parent runs the whole proof as
// fresh child processes, each in a new session, at most this many times. An attempt whose own server
// dice spared every fighter is recorded as "precondition not met" and every claim is asserted only on
// the attempt that meets it; zero losses with a destroying die is a failure, and no attempt meeting
// the precondition fails the run.
const PC09_PDF_LOSS_ATTEMPTS = 4;
if (freshProcessAttempt() === null) {
  await retryInFreshProcesses({ label: 'PC09 authenticated recovery', maxAttempts: PC09_PDF_LOSS_ATTEMPTS,
    directory: dirname(evidencePath), run: ({ env }) => spawnScriptAttempt(fileURLToPath(import.meta.url), env) });
  process.exit(0);
}
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { MAINTENANCE_ORDERS } = require('../functions/lib/maintenanceOrder.js');
const { SHIP_DAMAGE_DECKS } = require('../functions/lib/shipDamage.js');
const { CALLABLE_RATE_LIMIT_POLICIES } = require('../functions/lib/callableRateLimit.js');
const { projectPdfEscortWingMemberView } = require('../functions/lib/pdfEscortWingProjection.js');
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim();
const maintenanceIntervalMs = Math.ceil(CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.windowMs /
  CALLABLE_RATE_LIMIT_POLICIES.runMaintenance.maxRequests) + 50;
let lastMaintenanceStartedAt = 0;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const page = await context.newPage();
const browserErrors = [], checks = {}, actions = [], ranges = [], boarding = [], observations = [], identityRecoveries = [];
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
let pdfProjectionForEvidence;
let memberProjectionForEvidence;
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
  for (const checkbox of await acknowledgements.all()) await checkbox.check();
  await waiver.getByRole('button', { name: 'Acknowledge regulations and continue', exact: true })
    .and(page.locator(':enabled')).click();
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
          : { fighterIndexes: view.fighters.map(({ fighterIndex }) => fighterIndex) }) });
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
  f = await createPc07AuthenticatedSession('PC09 authenticated range recovery', 20, { keepAlive: true,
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
      if (range === 'medium-range') {
        const before = await snapshotIdentity();
        assert.equal(before.uid, eo.localId, 'The recovery browser is the assigned Executive Officer.');
        assert.equal(before.sessionId, f.sessionId);
        await context.setOffline(true);
        await page.waitForFunction(() => navigator.onLine === false);
        const offline = await page.evaluate(() => ({ online: navigator.onLine }));
        assert.equal(offline.online, false, 'The browser observed a real network-offline interval.');
        await context.setOffline(false);
        await page.waitForFunction(() => navigator.onLine === true);
        await command(eo, 'resumeSession');
        await page.reload();
        const after = await browserUntil('same member after browser offline, online and reload', current =>
          current.uid === before.uid && current.memberUid === before.memberUid &&
          current.sessionId === before.sessionId && current.roleId === before.roleId &&
          current.connection === 'live' && current.freshness === 'server');
        await command(eo, 'refreshPresence', { activeConsoleRoleId: 'executive-officer' });
        identityRecoveries.push({ offlineObserved: true, reloaded: true, uidRetained: after.uid === before.uid,
          sessionRetained: after.sessionId === before.sessionId, roleRetained: after.roleId === before.roleId,
          connection: after.connection, freshness: after.freshness });
        checks.browserNetworkInterruptionReloadRetainsMemberIdentity = true;
      }
      assert.equal((await attackState()).currentStep, range);
      assert.equal((await attackState()).rangeDecisions?.[range]?.lock, undefined);
      await chooseFlights(range);
      support.push(await sourceChoice(f.byRole('icebreaker-miner'), 'highwall', range, 2));
    }
    support.push(await sourceChoice(captain, 'gorgoneion-missile-array', range));
    support.push(await sourceChoice(f.byRole('capybara-recycler'), 'boa', range, 3));
    const view = await command(eo, 'getWolfRangeActionChoice');
    if (range === 'long-range') {
      await page.goto(`${uiUrl}/#/ships/aegis/roles/executive-officer`);
      const panel = page.getByRole('region', { name: 'Wolf range actions' });
      await panel.waitFor();
      await panel.getByRole('checkbox', { name: /missile launchers/i }).waitFor();
      assert.equal(await panel.getByRole('checkbox', { name: /gorgoneion missile array/i }).count(), 0);
      assert.equal(await panel.getByRole('checkbox', { name: /boa scrap strike/i }).count(), 0);
      for (const [label, viewport] of [
        ['phone', { width: 390, height: 844 }],
        ['desktop', { width: 1440, height: 900 }],
        ['short-landscape', { width: 844, height: 390 }],
      ]) {
        await page.setViewportSize(viewport);
        const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
        assert.equal(noHorizontalOverflow, true, `EO range panel has no horizontal overflow at ${label}.`);
        await page.screenshot({ path: `${dirname(evidencePath)}/support-selectability-${label}.png`, fullPage: true });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      checks.connectedRangePanelHidesCommittedSupportAtPhoneDesktopAndLandscape = true;
    }
    const locked = await exactRetry(eo, 'commitWolfRangeActionChoice', { requestId: randomUUID(), expectedTurn: view.turn,
      expectedRevision: view.revision, range,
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
  const finalState = await completeBoarding();
  for (const kind of ['commander', 'relocation', 'defence']) {
    assert.ok(boarding.some(choice => choice.kind === kind), `The ordinary attack traverses a genuine ${kind} decision.`);
  }
  const finalSession = (await f.session.get()).data();
  assert.equal(finalState.currentStep, 'resolved');
  const privatePdf = (await f.db.doc('sessions/' + f.sessionId + '/serverState/pdfEscortWing').get()).data();
  const expectedPdfMemberView = projectPdfEscortWingMemberView(privatePdf);
  pdfProjectionForEvidence = expectedPdfMemberView;
  const currentMember = await command(eo, 'getCurrentMemberSession');
  memberProjectionForEvidence = currentMember.session.pdfEscortWing;
  assert.deepEqual(finalSession.pdfEscortWing, expectedPdfMemberView,
    'The current session allowlist publishes the private final PDF status projection.');
  assert.deepEqual(currentMember.session.pdfEscortWing, expectedPdfMemberView,
    'The authenticated member reader returns the current PDF status projection.');
  assert.equal(expectedPdfMemberView.mediumResolved, true);
  assert.equal(expectedPdfMemberView.shortResolved, true);
  assert.equal(expectedPdfMemberView.shortRollCount, 4);
  checks.privatePdfProjectionMatchesAuthenticatedMemberRead = true;
  await page.goto(uiUrl + '/#/ships/refinery-124/roles/refinery-124-pdf-colonel');
  await page.locator('#pdf-escort-wing-title').waitFor();
  await browserUntil('fresh connected member PDF reference', current => current.uid === eo.localId &&
    current.memberUid === eo.localId && current.sessionId === f.sessionId &&
    current.connection === 'live' && current.freshness === 'server');
  // #530: a member's app refreshes its session by polling the current member read (every 5 s, and on
  // each player snapshot), so a live, server-fresh store can still be one poll behind the final PDF
  // write. Wait, with a bound, until the page holds the server's projection; then read the screen.
  const pageWing = () => page.evaluate(async storeModuleUrl => {
    const { useSessionStore } = await import(storeModuleUrl);
    const wing = useSessionStore.getState().session?.pdfEscortWing;
    return wing === undefined ? null : JSON.parse(JSON.stringify(wing));
  }, sessionStoreModuleUrl);
  const pageWingDeadline = Date.now() + 15_000;
  let pageWingSeen = await pageWing();
  while (!isDeepStrictEqual(pageWingSeen, expectedPdfMemberView) && Date.now() < pageWingDeadline) {
    await delay(250);
    pageWingSeen = await pageWing();
  }
  assert.deepEqual(pageWingSeen, expectedPdfMemberView,
    `The page's session did not reach the server's PDF projection within 15 s: page ${JSON.stringify(pageWingSeen)}, ` +
    `server ${JSON.stringify(expectedPdfMemberView)}.`);
  const pdfValue = async label => page.locator('dt').filter({ hasText: label }).first()
    .evaluate(element => element.parentElement?.querySelector('dd')?.textContent?.trim());
  assert.equal(await pdfValue('Fighters remaining'),
    expectedPdfMemberView.fighters + ' of ' + expectedPdfMemberView.capacity);
  assert.equal(await pdfValue('Medium Range'),
    'Resolved // ' + expectedPdfMemberView.mediumActionCount + ' fighter actions');
  assert.equal(await pdfValue('Short Range'),
    'Resolved // ' + expectedPdfMemberView.shortRollCount + ' fighter rolls');
  assert.equal(await pdfValue('Wing losses'), String(expectedPdfMemberView.losses));
  checks.connectedPdfReferenceRendersCurrentCasualtiesAndRanges = true;
  await writeFile(`${evidencePath}.pdf-projection.json`, `${JSON.stringify({
    kind: 'normal-authenticated-local-emulator-private-to-member-pdf-projection', sourceCommit,
    equalPrivateAndMemberProjection: JSON.stringify(expectedPdfMemberView) === JSON.stringify(currentMember.session.pdfEscortWing),
    memberReadContainsOnlyAllowlistedPdfStatus: currentMember.session.pdfEscortWing,
    renderedPhoneValues: { fighters: await pdfValue('Fighters remaining'),
      medium: await pdfValue('Medium Range'), short: await pdfValue('Short Range'),
      losses: await pdfValue('Wing losses') },
    offlineReloadIdentityRetained: identityRecoveries.length > 0 && identityRecoveries.every(item =>
      item.uidRetained && item.sessionRetained && item.roleRetained && item.connection === 'live' && item.freshness === 'server'),
    shortRollCount: expectedPdfMemberView.shortRollCount, losses: expectedPdfMemberView.losses,
  }, null, 2)}\n`);
  const pdfShortReceipt = finalState.rangeReceipts.find(receipt => receipt.range === 'short-range');
  if (pdfShortDiceSparedEveryFighter({ losses: expectedPdfMemberView.losses, shortReceipt: pdfShortReceipt })) {
    throw new DicePreconditionMiss('the P.D.F. Short Range dice destroy at least one fighter', {
      attempt: freshProcessAttempt(), losses: expectedPdfMemberView.losses,
      pdfShortDice: pdfShortReceipt.dice.filter(die => die.actionId.startsWith('pdf-escort-wing-short-'))
        .map(die => ({ actionId: die.actionId, rolls: die.rolls })) });
  }
  assert.ok(expectedPdfMemberView.losses > 0, 'This ordinary short-range combat produced durable PDF losses.');
  checks.privatePdfLossesReachAllowlistedAndAuthenticatedMemberProjection = true;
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
  for (const path of ['', '/wolfAttackState/current', '/serverState/pdfEscortWing']) {
    const reply = await fetch(`http://127.0.0.1:${f.config.firestorePort}/v1/projects/${f.project}/databases/(default)/documents/sessions/${f.sessionId}${path}`,
      { headers: { Authorization: `Bearer ${eo.idToken}` } });
    assert.equal(reply.status, 403, 'Ordinary direct reads cannot disclose private authority.');
  }
  const member = await command(eo, 'getCurrentMemberSession');
  assert.ok(member.session);
  assert.equal(Object.hasOwn(member.session, 'wolfAttackState'), false);
  // #530: a read with no Maliades state fails this claim as an assertion, with the read, the
  // Executive Officer's seat and role, and the stored Maliades records written beside the evidence.
  // A diagnostics read or write that fails never replaces the named assertion (review N9).
  await assertMaliadesMemberRead(member, { recordDiagnostics: async maliadesProblem => {
    const stored = (await f.session.get()).data() ?? {};
    await writeFile(`${evidencePath}.member-read.json`, `${JSON.stringify({ sourceCommit, problem: maliadesProblem,
      roleId: 'executive-officer', uid: eo.localId,
      seat: (await f.db.doc(`sessions/${f.sessionId}/seats/executive-officer`).get()).data() ?? null,
      player: (await f.db.doc(`sessions/${f.sessionId}/players/${eo.localId}`).get()).data() ?? null,
      member,
      stored: { maliadesState: stored.maliadesState ?? null,
        maliadesDockings: (stored.shuttleDockings ?? []).filter(entry => entry?.shuttleId === 'maliades'),
        maliadesControl: stored.shuttleControl?.maliades ?? null, dioneDamage: stored.shipDamage?.dione ?? null,
        lostMaliades: stored.lostShuttles?.maliades ?? null, retainedMaliades: stored.retainedShuttles?.maliades ?? null,
        fleetSplit: stored.fleetSplit ?? null } }, null, 2)}\n`);
  } });
  checks.privateRootEscortRulesAndMemberDurabilityAllowlist = true;
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(f.heartbeatFailures, []);
  await writeFile(evidencePath, `${JSON.stringify({ kind: 'normal-authenticated-local-emulator-ui-http-composed-gameplay',
    sourceCommit, ordinaryRoster: 20, preparedScene: false, productionGameplay: false,
    fixtureChanges: ['disposable clock deadlines only'], normalFacilitatorDecisions: ['Coordination-phase optional ship and replacement admission',
      'explicitly deferred first window and ordinary early cycle advance',
      'current ship write grants', 'audited resource adjustment to nine AEGIS ore', 'audited maintenance damage correction if required',
      ...(boarding.some(item => item.kind === 'commander-ruling') ? ['explicit incomplete Commander consequence ruling'] : [])],
    checks, actions, ranges, boarding, audience, identityRecoveries, pdfProjection: expectedPdfMemberView, preparationInputs: { shipIds, targetAssignments: [] }, targetlessResultCount: targetlessResults.length,
    sessionStoreModuleUrl, firestoreModuleUrl, browserErrors, heartbeatFailures: f.heartbeatFailures,
    identitiesRetained: identityRecoveries.length > 0 && identityRecoveries.every(item => item.uidRetained && item.sessionRetained), completedAt: new Date().toISOString() }, null, 2)}\n`);
  console.log('PC09 authenticated recovery, range, and PDF projection proof passed.');
} catch (error) {
  // A dice miss is recorded for the parent, which starts a fresh attempt; this attempt still fails.
  const miss = await recordDicePreconditionMiss(error);
  await page.screenshot({ path: `${dirname(evidencePath)}/failure.png`, fullPage: true }).catch(() => {});
  // #530 (review N9): a failing state read or private-state write never stops failure.json.
  await recordRunnerFailure({ error, readState: async () => (f ? await attackState() : undefined),
    writeJson: (path, value) => writeFile(path, `${JSON.stringify({ sourceCommit, ...value }, null, 2)}\n`),
    paths: { privateState: `${evidencePath}.private-state.json`, failure: `${evidencePath}.failure.json` },
    fields: state => ({ ...(miss ? { result: 'precondition not met', dice: error.dice } : {}), checks, actions, ranges, boarding,
      step: state?.currentStep, revision: state?.revision, status: state?.status, resolutionBlocker: state?.resolutionBlocker,
      decisionSummary: state?.decisionSummary, observations, identityRecoveries, pdfProjectionForEvidence,
      memberProjectionForEvidence, browserErrors, sessionStoreModuleUrl }) });
  throw error;
} finally {
  // 0.6.4 (#530): every cleanup step is bounded; a stalled or lost one is CLEANUP_INCOMPLETE, exit 1.
  await settleCleanup([
    { name: 'browser close', timeoutMs: 30_000, run: () => browser.close() },
    { name: 'session cleanup', timeoutMs: 120_000, run: () => f?.cleanup() },
    { name: 'firestore terminate', timeoutMs: 30_000, run: () => f?.db.terminate() },
  ]);
}
