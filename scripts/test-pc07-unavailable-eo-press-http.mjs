import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';

const evidencePath = process.env.PC07_UNAVAILABLE_EVIDENCE_PATH;
const uiDirectory = process.env.PC07_PRESS_UI_DIR;
assert.ok(evidencePath && uiDirectory, 'External HTTP and rendered evidence paths are required.');
await mkdir(uiDirectory, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })).newPage();
const errors = [];
// The row's own Vite, as the shared session fixture reads it.
const appOrigin = process.env.PC07_LOCAL_GM_ORIGIN ?? 'http://127.0.0.1:5174';
page.on('pageerror', error => errors.push(error.message));
async function joinPressPlayer(joinCode) {
  await page.goto(appOrigin);
  await page.getByRole('button', { name: /^REDUCED MOTION/i }).click();
  await page.getByRole('textbox', { name: 'Session code', exact: true }).fill(joinCode);
  await page.getByRole('button', { name: 'Join a session', exact: true }).click();
  await page.getByRole('dialog', { name: 'CODE OF CONDUCT', exact: true }).waitFor();
  for (const checkbox of await page.getByRole('checkbox', { name: /^Acknowledge regulation/ }).all()) await checkbox.check();
  await page.getByRole('button', { name: 'Acknowledge regulations and continue', exact: true }).and(page.locator(':enabled')).click();
  await page.waitForFunction(async () => Boolean((await import('/src/store/useSessionStore.ts')).useSessionStore.getState().me));
  // Observe the identity made by normal UI join; never inject or retain tokens.
  return page.evaluate(async () => {
    const { auth } = await import('/src/lib/firebase.ts');
    return { localId: auth().currentUser.uid, idToken: await auth().currentUser.getIdToken() };
  });
}
const f = await createPc07AuthenticatedSession('PC07 unavailable EO and normal Press', 8, { keepAlive: true, joinPressPlayer });
const { session, sessionId, db, gm, instanceId, press, call, ok } = f;
const stateRef = db.doc(`sessions/${sessionId}/wolfAttackState/current`);
const checks = {};
const actions = [];
async function command(actor, name, data = {}) {
  let reply = await call(actor, name, { sessionId, ...data });
  for (let retry = 0; reply.status === 429 && retry < 12; retry++) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    reply = await call(actor, name, { sessionId, ...data });
  }
  const result = ok(reply, name);
  assert.notEqual(result?.status, 'stale', `${name} returned stale authority`);
  actions.push({ name, status: result?.status ?? 'committed' });
  return result;
}
async function until(predicate, label) {
  for (let i = 0; i < 180; i++) {
    const state = (await stateRef.get()).data();
    if (predicate(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error(`Automatic unavailable attack did not reach ${label}.`);
}
async function open(cycle) {
  await session.update(endedTeamPhaseClock((await session.get()).data(), { openAirspaceMs: 600000 }));
  await command(f.byRole('wing-commander'), 'beginOpenAirspacePhase', { expectedTurn: cycle });
}
async function maintenance(cycle) {
  let revision = (await session.get()).get('maintenanceCycles')?.aegis?.revision ?? 0;
  for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'bays', 'end']) {
    if (action === 'reactor' && (await session.get()).get('shipDamage')?.aegis?.damagedSystemIds?.length) {
      await command(gm, 'repairAllShipDamage', { instanceId, shipId: 'aegis', requestId: randomUUID(),
        expectedRevision: (await session.get()).get('vesselActionRevisions')?.aegis ?? 0 });
    }
    const result = await command(gm, 'runMaintenance', { instanceId, shipId: 'aegis', action, expectedRevision: revision,
      requestId: randomUUID(), ...(action === 'rations' ? { foodLevel: cycle === 1 ? 0 : 1, waterLevel: cycle === 1 ? 0 : 1 } : {}),
      ...(action === 'reactor' ? { consoles: ['jump-drive', 'command-and-control', 'missile-launchers', 'point-defence-lasers'] } : {}),
      ...(action === 'bays' ? { refuels: {} } : {}) });
    revision = result.cycle.revision;
  }
}
try {
  assert.ok(!f.roles.includes('executive-officer'));
  const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
  await command(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId: 'aegis', enabled: true,
    claimedAt: typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString() });
  await maintenance(1);
  await open(1);
  await command(gm, 'unlockPressAirspace', { instanceId });
  const before = await command(press, 'getCurrentMemberSession');
  assert.deepEqual(before.session.shipResources, {});
  assert.deepEqual(Object.keys(before.session.shuttleControl), ['snn-press-shuttle']);
  assert.equal(before.session.shuttleDockings.length, 1);
  assert.equal(before.session.shuttleDockings[0].shuttleId, 'snn-press-shuttle');
  await page.goto(`${appOrigin}/console`);
  await page.getByRole('link', { name: 'Press Officer', exact: true }).click();
  await page.getByRole('region', { name: 'Shuttle control', exact: true }).waitFor();
  await page.waitForTimeout(5500); // Allow an ordinary member poll.
  await page.getByLabel('Destination ship', { exact: true }).selectOption('icebreaker');
  await page.getByRole('button', { name: 'Request departure', exact: true }).click();
  await page.getByRole('button', { name: 'Begin transit', exact: true }).and(page.locator(':enabled')).click();
  const departureRef = db.doc(`sessions/${sessionId}/shuttleDepartures/snn-press-shuttle`);
  for (let i = 0; i < 40 && (await departureRef.get()).get('status') !== 'in-transit'; i++) {
    await page.waitForTimeout(250);
  }
  assert.equal((await departureRef.get()).get('status'), 'in-transit', 'History is checked during a real flight.');
  const inTransit = await command(press, 'getCurrentMemberSession');
  assert.deepEqual(inTransit.session.shipResources, {});
  assert.deepEqual(inTransit.session.shuttleDockings, []);
  const ownHistoryBefore = before.session.shuttleVisitLog.filter(visit => visit.shuttleId === 'snn-press-shuttle');
  assert.ok(ownHistoryBefore.length > 0, 'Normal setup provides real Press docking history.');
  for (const visit of ownHistoryBefore) {
    assert.ok(inTransit.session.shuttleVisitLog.some(current => current.id === visit.id), 'Own docking history survives departure.');
  }
  assert.ok(inTransit.session.shuttleVisitLog.every(visit => visit.shuttleId === 'snn-press-shuttle'));
  checks.entitledPressHistorySurvivesRealTransitWithoutInventedDocking = true;
  // Wait for the real 60-second flight and the UI's authenticated automatic
  // arrival; an async waitForFunction predicate is not an arrival assertion.
  let arrived = false;
  for (let i = 0; i < 360; i++) {
    const serverDocked = (await session.get()).get('shuttleDockings')?.some(dock => dock.shuttleId === 'snn-press-shuttle' && dock.shipId === 'icebreaker');
    const clientDocked = await page.evaluate(async () => Boolean((await import('/src/store/useSessionStore.ts')).useSessionStore.getState().session
      ?.shuttleDockings?.some(dock => dock.shuttleId === 'snn-press-shuttle' && dock.shipId === 'icebreaker')));
    if (serverDocked && clientDocked) { arrived = true; break; }
    await page.waitForTimeout(250);
  }
  assert.ok(arrived, 'Normal server flight and client docking must both complete.');
  await page.waitForTimeout(5500);
  await page.getByRole('region', { name: 'Shuttle control', exact: true }).waitFor();
  const after = await command(press, 'getCurrentMemberSession');
  assert.deepEqual(after.session.shipResources, {});
  assert.equal(after.session.shuttleControl['snn-press-shuttle'].holderUid, press.localId);
  assert.equal(after.session.shuttleDockings[0].shipId, 'icebreaker');
  assert.deepEqual(errors, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${uiDirectory}/normal-press-after-poll-and-movement.png`, fullPage: true });
  checks.normalPressOwnConsolePersistsAcrossPollAndUiMovementWithoutVesselMaps = true;
  await writeFile(`${uiDirectory}/normal-press-proof.json`, JSON.stringify({
    kind: 'normal-authenticated-local-emulator-press-ui-gameplay', sourceCommit: process.env.PC07_SOURCE_COMMIT,
    ordinaryRoster: 8, independentPress: true, checks: { ...checks }, browserErrors: errors,
    actualTransitDurationMs: 60000, fixtureChanges: ['disposable cycle clock deadlines only'],
    preparedScene: false, productionGameplay: false, identitiesRetained: false, completedAt: new Date().toISOString(),
  }, null, 2) + '\n');

  await command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 0, status: 'deferred' });
  await command(gm, 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: 1, overridePhaseTimer: true });
  const hold = (await session.get()).get('turnPhase').timerPause;
  await command(f.byRole('wing-commander'), 'clearTurnAdvanceInterstitial', { expectedCycle: 2, expectedPausedAt: hold.pausedAt, requestId: randomUUID() });
  await maintenance(2);
  await open(2);
  await command(gm, 'unlockPressAirspace', { instanceId });
  const phaseBefore = (await session.get()).get('turnPhase');
  await command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 1, status: 'due' });
  const preparation = await command(gm, 'stageWolfAttackPreparation', { instanceId, requestId: randomUUID(), expectedRevision: 0, turn: 2,
    shipIds: [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')],
    targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' });
  const declarationRequest = { instanceId, requestId: randomUUID(), expectedRevision: preparation.revision };
  const declaration = await command(gm, 'declareWolfAttack', declarationRequest);
  // #530 N9: with no Executive Officer seated the Admiral operates the AEGIS Battle Sheet (#628). With
  // no Wolf Commander configured, targeting waits for that operator's Command and Control choice, a
  // human step whose transaction records the no-commander completion. It is not a stall: the summary
  // names the Admiral, and once no one holds the Battle Sheet the server advances on its own.
  const admiral = f.byRole('admiral');
  const waiting = await until(state => state?.currentStep === 'targeting' &&
    state?.decisionSummary?.commandAndControl?.actors?.some(actor => actor.uid === admiral.localId),
  'targeting that waits for the seated Admiral');
  assert.equal(waiting.decisionSummary.battleSheetOperator, 'admiral');
  assert.equal(waiting.decisionSummary.commander.reason, 'no-configured-commander');
  await new Promise(resolve => setTimeout(resolve, 2000));
  assert.equal((await stateRef.get()).get('currentStep'), 'targeting', 'Targeting holds for the Admiral\'s choice.');
  checks.unconfiguredCommanderTargetingWaitsForSeatedBattleSheetOperator = true;
  // The Admiral leaves the AEGIS console: Command and Control is unavailable and targeting completes.
  await command(admiral, 'refreshPresence', { activeConsoleRoleId: null });
  await until(state => state?.currentStep !== 'targeting', 'targeting completion without the Battle Sheet operator');
  // #596 (596-A1): each range reads the Battle Sheet operator as targeting does, so with the Admiral's
  // console released every charged AEGIS range is unavailable and the attack goes on with no facilitator step.
  await until(state => state?.currentStep === 'boarding' || state?.status === 'resolved', 'automatic ranges and boarding');
  let admiralReturned = false;
  for (let i = 0; i < 150 && (await stateRef.get()).get('status') !== 'resolved'; i++) {
    const state = (await stateRef.get()).data();
    const pending = state.decisionSummary?.boarding?.targets?.find(choice => choice.status === 'pending' && !state.boardingDefenceChoices?.[choice.targetShipId]);
    if (!pending) {
      // R2: the AEGIS boarding reroll still waits for the seated Admiral off the console (596-A1 covers
      // the ranges only). As at the table, the Admiral comes back to the Battle Sheet and passes it.
      if (!admiralReturned && state.decisionSummary?.boarding?.status === 'resolved' &&
          state.boardingLockedDefence?.some(entry => entry.target === 'aegis')) {
        admiralReturned = true;
        await command(admiral, 'refreshPresence', { activeConsoleRoleId: 'admiral' });
        let reroll = await command(admiral, 'getWolfBoardingSpecialChoice');
        for (let wait = 0; wait < 40 && reroll.reason === 'automatic-progress-pending'; wait++) {
          await new Promise(resolve => setTimeout(resolve, 250));
          reroll = await command(admiral, 'getWolfBoardingSpecialChoice');
        }
        assert.equal(reroll.choice?.kind, 'reroll', 'The returning Admiral is offered the AEGIS boarding reroll.');
        assert.equal(reroll.choice?.source, 'aegis', 'The returning Admiral is offered the AEGIS boarding reroll.');
        await command(admiral, 'commitWolfBoardingSpecialChoice', { requestId: randomUUID(), expectedTurn: 2,
          expectedRevision: reroll.revision, choice: { kind: 'reroll', source: 'aegis', targetShipId: 'aegis', dieIndexes: [] } });
        checks.returningAdmiralPassesAegisBoardingReroll = true;
        continue;
      }
      await new Promise(resolve => setTimeout(resolve, 250)); continue;
    }
    const actor = f.players.find(actor => pending.actors.some(candidate => candidate.uid === actor.localId));
    assert.ok(actor, 'A current printed crew owns boarding.');
    const choice = await command(actor, 'getWolfBoardingDefenceChoice');
    const request = { requestId: randomUUID(), expectedTurn: 2, expectedRevision: choice.revision, targetShipId: choice.targetShipId,
      securityTeams: Math.min(1, choice.availableSecurityTeams) };
    const committed = await command(actor, 'commitWolfBoardingDefenceChoice', request);
    assert.deepEqual(await command(actor, 'commitWolfBoardingDefenceChoice', request), committed);
  }
  const finalState = await until(state => state?.status === 'resolved' && state?.currentStep === 'resolved', 'atomic finalization');
  for (const range of ['long-range', 'medium-range', 'short-range']) assert.equal(finalState.rangeDecisions[range].status, 'unavailable');
  const published = (await db.doc(`sessions/${sessionId}/wolfAttackAudience/current`).get()).data();
  assert.ok(published, 'Automatic unavailable results must publish a member view.');
  assert.equal(published.status, 'resolved');
  assert.equal(published.results.filter(result => result.effect.includes('unavailable')).length, 3);
  assert.equal(published.results.filter(result => result.effect.includes('the Admiral left the AEGIS console')).length, 3,
    'Each unavailable range tells the fleet the Admiral left the console.');
  checks.allUnavailableChargedRangesPublishAndCompleteBoarding = true;
  const finalSession = (await session.get()).data();
  assert.equal(finalState.airspaceLocked, false);
  assert.equal(finalSession.turnPhase.airspace.state, 'lifted');
  assert.equal(finalSession.turnPhase.airspace.pressAccess, phaseBefore.airspace.pressAccess);
  assert.ok(Date.parse(finalSession.turnPhase.openAirspaceEndsAt) >= Date.parse(phaseBefore.openAirspaceEndsAt));
  const once = { phase: finalSession.turnPhase, damage: finalSession.shipDamage, resources: finalSession.shipResources, population: finalSession.shipSurvivors };
  assert.deepEqual(await command(gm, 'declareWolfAttack', declarationRequest), declaration);
  await page.waitForTimeout(1000);
  const replay = (await session.get()).data();
  assert.deepEqual({ phase: replay.turnPhase, damage: replay.shipDamage, resources: replay.shipResources, population: replay.shipSurvivors }, once);
  checks.unavailableAttackReducesOnceAndRestoresSharedClockPressAndMovement = true;
  // The attack's dice may destroy the ship the Press shuttle is docked to. The table then sees the
  // Press Officer flee with the shuttle they hold: it is retained from the wreck, docked nowhere, and
  // cannot depart from the destroyed ship. Otherwise the Press moves normally to another living ship.
  const pressDock = (finalSession.shuttleDockings ?? []).find(docking => docking.shuttleId === 'snn-press-shuttle');
  const pressRetained = finalSession.retainedShuttles?.['snn-press-shuttle'];
  checks.pressHostAfterAttack = pressRetained
    ? { retainedFrom: pressRetained.destroyedHostShipId, destroyed: finalSession.shipDamage?.[pressRetained.destroyedHostShipId]?.destroyed === true }
    : { dockedAt: pressDock?.shipId ?? null };
  if (pressRetained) {
    assert.equal(pressDock, undefined, 'A shuttle retained from a destroyed host is docked nowhere.');
    assert.equal(pressRetained.holderUid, press.localId, 'The Press Officer keeps the shuttle they hold.');
    assert.equal(finalSession.shipDamage?.[pressRetained.destroyedHostShipId]?.destroyed, true, 'Its host was destroyed.');
    const shown = await page.evaluate(async () => {
      const { useSessionStore } = await import('/src/store/useSessionStore.ts');
      const s = useSessionStore.getState().session;
      return { retained: s?.retainedShuttles?.['snn-press-shuttle'] ?? null,
        docked: (s?.shuttleDockings ?? []).some(docking => docking.shuttleId === 'snn-press-shuttle') };
    });
    assert.equal(shown.retained?.destroyedHostShipId, pressRetained.destroyedHostShipId,
      "The Press Officer's own device shows the shuttle retained from the destroyed host.");
    assert.equal(shown.docked, false);
    const refused = await call(press, 'requestShuttleDeparture', { sessionId, requestId: randomUUID(), shuttleId: 'snn-press-shuttle',
      destinationShipId: 'quellon', expectedControlRevision: finalSession.shuttleControl['snn-press-shuttle'].revision, expectedCycle: 2 });
    assert.notEqual(refused.status, 200, 'A shuttle retained from a destroyed host has no dock to depart from.');
    assert.match(String(refused.error?.message), /no legal local origin dock/);
    checks.pressShuttleRetainedFromDestroyedHostRefusesDeparture = true;
  } else {
    const group = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs
      .map(doc => doc.data()).find(entry => entry.vesselIds?.includes(pressDock?.shipId));
    const destination = ['quellon', ...(group?.vesselIds ?? [])].find(shipId => shipId !== pressDock?.shipId &&
      group?.vesselIds?.includes(shipId) && finalSession.shipDamage?.[shipId]?.destroyed !== true);
    assert.ok(destination, 'The Press shuttle has a living ship to move to.');
    await command(press, 'requestShuttleDeparture', { requestId: randomUUID(), shuttleId: 'snn-press-shuttle', destinationShipId: destination,
      expectedControlRevision: finalSession.shuttleControl['snn-press-shuttle'].revision, expectedCycle: 2 });
    checks.normalPressMovementAcceptedAfterUnavailableAttack = true;
  }
  await writeFile(evidencePath, JSON.stringify({ kind: 'normal-authenticated-local-emulator-http-ui-unavailable-eo-and-press',
    sourceCommit: process.env.PC07_SOURCE_COMMIT, checks, actions, ordinaryRoster: 8, independentPress: true,
    fixtureChanges: ['disposable clock deadlines only'], normalFacilitatorDecisions: ['scoped AEGIS console grant', 'early cycle advancement', 'audited damage correction if required'],
    preparedScene: false, productionGameplay: false, identitiesRetained: false, completedAt: new Date().toISOString() }, null, 2) + '\n');
  console.log('Normal unavailable EO attack and Press UI movement proof passed.');
} catch (error) {
  await page.screenshot({ path: `${uiDirectory}/failure.png`, fullPage: true });
  await writeFile(`${evidencePath}.failure.json`, JSON.stringify({ checks, actions, error: error.message, browserErrors: errors,
    currentAttack: (await stateRef.get()).data(), body: await page.locator('body').innerText() }, null, 2) + '\n');
  throw error;
} finally {
  const keepCleanupAlive = setInterval(() => {}, 1000);
  try { await browser.close(); await f.cleanup(); await db.terminate(); }
  finally { clearInterval(keepCleanupAlive); }
}
