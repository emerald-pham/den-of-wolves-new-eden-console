import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';
import { createWolfAttackDriver } from './wolf-attack-driver.mjs';

const evidencePath = process.env.PC07_FULL_ATTACK_EVIDENCE_PATH;
assert.ok(evidencePath, 'An external evidence path is required.');
const uiDirectory = process.env.PC07_ATTACK_UI_DIR;
// The row's own Vite, as the shared session fixture reads it.
const appOrigin = process.env.PC07_LOCAL_GM_ORIGIN ?? 'http://127.0.0.1:5174';
let browser, commanderPage;
const browserErrors = [];
const f = await createPc07AuthenticatedSession('PC07 ordinary complete attack', 18, { keepAlive: true,
  ...(uiDirectory ? { browserRoleId: 'shepherd-scientist', joinBrowserPlayer: normalBrowserCommander } : {}) });
const { db, session, sessionId, gm, instanceId } = f;
console.log(`Disposable normal session: ${sessionId}`);
const driver = createWolfAttackDriver(f);
const { stateRef, actions, command, denied, until } = driver;
const checks = {};
async function normalBrowserCommander(joinCode) {
  await mkdir(uiDirectory, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  commanderPage = await context.newPage();
  commanderPage.on('pageerror', error => browserErrors.push(error.message));
  await commanderPage.goto(appOrigin);
  await commanderPage.getByRole('button', { name: /^REDUCED MOTION/i }).click();
  await commanderPage.getByRole('textbox', { name: 'Session code', exact: true }).fill(joinCode);
  await commanderPage.getByRole('button', { name: 'Join a session', exact: true }).click();
  await commanderPage.getByRole('dialog', { name: 'CODE OF CONDUCT', exact: true }).waitFor();
  for (const checkbox of await commanderPage.getByRole('checkbox', { name: /^Acknowledge regulation/ }).all()) await checkbox.check();
  const acknowledge = commanderPage.getByRole('button', { name: 'Acknowledge regulations and continue', exact: true });
  await acknowledge.and(commanderPage.locator(':enabled')).waitFor(); await acknowledge.click();
  await commanderPage.waitForFunction(async () => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    return Boolean(useSessionStore.getState().me);
  });
  // Observe the identity created by the ordinary UI join. It is never injected
  // into browser storage, and its token stays in this process only.
  return commanderPage.evaluate(async () => {
    const { auth } = await import('/src/lib/firebase.ts');
    return { localId: auth().currentUser.uid, idToken: await auth().currentUser.getIdToken() };
  });
}
let finalState;
try {
  const { captain, commander } = await driver.prepareCycleTwo();
  checks.normalAdmissionReplacementAndMaintenance = true;
  const { wing, phaseBefore, declarationRequest, declaration } = await driver.declareAttack();
  checks.authoritativeDeclarationAndActualTransitParking = true;
  await until(s => s?.forceFieldChoice?.status === 'pending', 'Captain before targeting');
  await command(captain, 'disconnectFromSession', {});
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal((await stateRef.get()).get('forceFieldChoice').status, 'pending');
  checks.disconnectedConfiguredChoiceRemainsPending = true;
  await command(captain, 'resumeSession', {});
  await command(captain, 'refreshPresence', { activeConsoleRoleId: null });
  const force = await command(captain, 'getWolfForceFieldChoice', {});
  await denied(wing, 'getWolfForceFieldChoice', {});
  const pauseData = { instanceId, expectedTurn: 2, paused: true };
  await denied(gm, 'setEmergencyTimerPaused', pauseData);
  await command(gm, 'setEmergencyTimerPaused', { ...pauseData, requestId: randomUUID(),
    expectedAttackRevision: force.revision, reason: 'Pause for local recovery verification', dangerConfirmed: true });
  await denied(captain, 'getWolfForceFieldChoice', {});
  await denied(captain, 'commitWolfForceFieldChoice', { requestId: randomUUID(), expectedTurn: 2,
    expectedRevision: force.revision, targetShipId: 'aegis' });
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.ok((await session.get()).get('turnPhase').timerPause);
  assert.equal((await stateRef.get()).get('forceFieldChoice').status, 'pending');
  const pausedState = (await stateRef.get()).data();
  await command(gm, 'setEmergencyTimerPaused', { instanceId, expectedTurn: 2, paused: false, requestId: randomUUID(),
    expectedAttackRevision: pausedState.revision, reason: 'Resume after local recovery verification', dangerConfirmed: true });
  await driver.commitForceField(captain, 'aegis');
  checks.reasonedSharedHoldAndCaptainChoiceRetry = true;
  await driver.untilTargeting();
  const targeting = await command(commander, 'getWolfCommanderTargeting', {});
  await denied(wing, 'getWolfCommanderTargeting', {});
  if (commanderPage) {
    await commanderPage.getByRole('link', { name: 'Open private brief', exact: true }).waitFor({ timeout: 30000 });
    await commanderPage.getByRole('link', { name: 'Open private brief', exact: true }).click();
    const callDialog = commanderPage.getByRole('dialog', { name: 'Facilitator call', exact: true });
    if (await callDialog.count()) await callDialog.getByRole('button', { name: /close/i }).click();
    const panel = commanderPage.getByRole('region', { name: 'Targeting dice', exact: true });
    await panel.getByRole('checkbox').first().waitFor({ timeout: 30000 });
    assert.ok(await commanderPage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await commanderPage.screenshot({ path: `${uiDirectory}/phone-normal-commander-choice.png`, fullPage: true });
    await panel.getByRole('checkbox').first().check();
    await panel.getByRole('button', { name: 'Reroll selected dice', exact: true }).click();
    await until(s => s?.commanderRerollIndexes?.length === 1, 'ordinary UI Commander reroll');
    await panel.getByRole('button', { name: 'Finish rerolls', exact: true }).and(commanderPage.locator(':enabled')).waitFor({ timeout: 30000 });
    await panel.getByRole('button', { name: 'Finish rerolls', exact: true }).click();
    await until(s => s?.commanderRerollCompletion?.status === 'finished', 'ordinary UI Commander finish');
    assert.deepEqual(browserErrors, []);
    checks.normalPhoneCommanderUiJoinRerollFinishAndAuthority = true;
    await commanderPage.screenshot({ path: `${uiDirectory}/phone-normal-commander-committed.png`, fullPage: true });
  } else {
    await driver.rerollAndFinishTargeting(commander, targeting);
  }
  const eo = f.byRole('executive-officer');
  // Targeting now also waits for each eligible fighter launch owner (added
  // after this proof was written); each passes explicitly.
  const launches = await driver.passEligibleFighterLaunches();
  await driver.passCommandAndControl(eo);
  checks.privateCommanderRerollFinishAndExplicitCncPass = true;
  const ranges = await driver.resolveRanges(eo);
  checks.threeSimultaneousSourceRangesAndExactLockedRollRetries = true;
  const boarding = await driver.resolveBoarding();
  finalState = await driver.untilResolved();
  assert.equal(finalState.airspaceLocked, false);
  const finalSession = (await session.get()).data();
  assert.equal(finalSession.turnPhase.airspace.state, 'lifted');
  assert.equal(finalSession.turnPhase.airspace.pressAccess, phaseBefore.airspace.pressAccess);
  assert.ok(Date.parse(finalSession.turnPhase.openAirspaceEndsAt) >= Date.parse(phaseBefore.openAirspaceEndsAt));
  checks.boardingChoicesAndAtomicMovementPressClockReopening = true;
  const snapshot = { phase: finalSession.turnPhase, resources: finalSession.shipResources,
    damage: finalSession.shipDamage, population: finalSession.shipSurvivors, ticker: finalSession.fleetTicker };
  assert.deepEqual(await command(gm, 'declareWolfAttack', declarationRequest), declaration);
  const replaySession = (await session.get()).data();
  assert.deepEqual({ phase: replaySession.turnPhase, resources: replaySession.shipResources,
    damage: replaySession.shipDamage, population: replaySession.shipSurvivors, ticker: replaySession.fleetTicker }, snapshot);
  checks.finalDeclarationReplayDoesNotDamageParkOrResetClock = true;
  const member = await command(eo, 'getCurrentMemberSession', {});
  assert.ok(member.session);
  assert.equal(Object.hasOwn(member.session, 'wolfAttackState'), false);
  for (const path of ['', '/wolfAttackState/current']) {
    const response = await fetch(`http://127.0.0.1:${f.config.firestorePort}/v1/projects/${f.project}/databases/(default)/documents/sessions/${sessionId}${path}`,
      { headers: { Authorization: `Bearer ${eo.idToken}` } });
    assert.equal(response.status, 403, 'Ordinary direct reads cannot disclose private authority.');
  }
  checks.currentMemberProjectionAndPrivateRootRulesDenials = true;
  await command(wing, 'requestShuttleDeparture', { requestId: randomUUID(), shuttleId: 'starlight',
    destinationShipId: 'icebreaker', expectedControlRevision: 0, expectedCycle: 2 });
  checks.actualMovementRequestAcceptedAfterAttack = true;
  await writeFile(evidencePath, JSON.stringify({ kind: 'normal-authenticated-local-emulator-http-composed-gameplay',
    sourceCommit: process.env.PC07_SOURCE_COMMIT, ordinaryRoster: 18, checks, actions, launches, ranges, boarding,
    finalStatus: finalState.status, finalRevision: finalState.revision, finalStep: finalState.currentStep,
    fixtureChanges: ['disposable clock deadlines only'], normalFacilitatorDecisions: ['replacement eligibility and admission', 'early cycle advancement', 'reasoned timer hold', 'audited damage correction when random maintenance damages a required console'],
    preparedScene: false, productionGameplay: false, identitiesRetained: false, completedAt: new Date().toISOString() }, null, 2) + '\n');
  console.log('PC07 complete normal authenticated attack, retry and movement proof passed.');
} catch (error) {
  if (commanderPage) {
    await commanderPage.screenshot({ path: `${uiDirectory}/failure.png`, fullPage: true });
    await writeFile(`${uiDirectory}/failure-state.json`, JSON.stringify({ message: error.message, errors: browserErrors,
      body: await commanderPage.locator('body').innerText() }, null, 2) + '\n');
  }
  const state = (await stateRef.get()).data();
  await writeFile(`${evidencePath}.failure.json`, JSON.stringify({ checks, actions,
    message: error.message, currentStep: state?.currentStep, status: state?.status,
    revision: state?.revision, decisionSummary: state?.decisionSummary,
    forceFieldChoice: state?.forceFieldChoice, calculationStep: state?.calculationReceipt?.step }, null, 2) + '\n');
  throw error;
} finally {
  const keepCleanupAlive = setInterval(() => {}, 1000);
  try { await browser?.close(); await f.cleanup(); await db.terminate(); }
  finally { clearInterval(keepCleanupAlive); }
}
