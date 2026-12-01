#!/usr/bin/env node
// PC10.5 Station native proof (lane station2): one fresh Auth/Functions/
// Firestore emulator run of the ordinary app, real installed-Chrome members and
// authenticated HTTP actors on the production callables.
//
// Order: Station arrival attack -> same-cycle repeats against the survivors,
// whose damage carries between attacks (#599), until every Wolf ship is
// destroyed -> liberation by combat (no prepared step) -> Reactor contributions (one lost acknowledgement, reload and
// exact replay, a stale and a foreign denial) -> activation -> a crew member
// reads the private ending -> Continue -> the ship's Roles view.
//
// Cohort: the printed 11-player roles (no Dione). Two real browser members join
// through the ordinary landing page: the Shepherd Scientist and the Admiral.
// The facilitator, the AEGIS Executive Officer, the Wing Commander and the
// other crew are authenticated HTTP actors calling the same callables.
//
// Disclosed shortcuts, and nothing else:
//   1. the local GM access grant (dev-only fixture, as in every PC07+ proof);
//   2. the browser members' setup seat claim/console open are HTTP calls with
//      that browser's own Auth token (scripts/pc07-authenticated-session.mjs);
//   3. browsers open their ship console by its deep link (HashRouter route);
//   4. the lost acknowledgement is a network fault injected by the test after
//      the server replied (the request reaches the server unchanged).
// No session, attack, Station, receipt or player document is written by the
// fixture; dice are the server's own. Between Station attacks the facilitator
// uses the ordinary repairAllShipDamage and extendAirspaceWindow controls.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-pc10-5-station.emulator.mjs`. Evidence JSON and
// screenshots go to PC10_5_STATION_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-pc10-5-station.emulator.mjs';
// Survivors keep their damage, so the AEGIS-only cohort wears the 26-capacity
// force down over several attacks. The bound only stops a run that cannot finish.
const MAX_ATTACKS = 16;
const STATION = '4888'; // Chart A, P — Ancient Space Station.
const FLEET_SHIPS = ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
const P_FORCE = ['wolf-battlestation', ...Array(4).fill('wolf-strikecarrier')];

if (await enterReconnectRow({ script, kind: 'pc10-5-station' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const evidenceDirectory = process.env.PC10_5_STATION_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-5-station');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = {
    kind: 'normal-authenticated-local-emulator-browser-station',
    sourceCommit: git('rev-parse', 'HEAD'), worktreeClean: git('status', '--porcelain') === '',
    nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID, preparedScene: false,
    shortcuts: ['local GM access grant', 'browser setup seat claim/console open over HTTP with its own token',
      'ship console opened by deep link', 'lost acknowledgement injected after the server replied'],
    startedAt: new Date().toISOString(), steps: [], attacks: [], checks: {},
  };
  const record = (step, details = {}) => {
    evidence.steps.push({ step, at: new Date().toISOString(), ...details });
    console.log(`[station] ${step}`);
  };
  let app, browser, f;
  const members = {};
  try {
    app = await startEmulatorApp();
    browser = await chromium.launch({ headless: true,
      ...(process.env.PC10_5_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }) });
    evidence.browser = { name: 'chrome', version: browser.version() };
    members.shepherd = await openReconnectMember(browser, { uiUrl: app.url, label: 'shepherd-scientist' });
    members.admiral = await openReconnectMember(browser, { uiUrl: app.url, label: 'admiral' });
    f = await createPc07AuthenticatedSession('PC10.5 Station native proof', 11, {
      keepAlive: true, clearBriefing: true,
      joinBrowserPlayers: { 'shepherd-scientist': members.shepherd.join, admiral: members.admiral.join },
    });
    const { db, session, sessionId, gm, instanceId, byRole } = f;
    evidence.sessionCohort = { players: 11, roles: f.roles, browserRoles: ['shepherd-scientist', 'admiral'] };
    record('session started', { cycle: (await session.get()).get('currentTurn') });

    const calls = [];
    const call = async (actor, name, data = {}) => {
      const reply = await f.call(actor, name, { sessionId, ...data });
      calls.push({ name, status: reply.status, ...(reply.error ? { error: reply.error.status } : {}) });
      return reply;
    }
    const accepted = async (actor, name, data = {}) => {
      const reply = await call(actor, name, data);
      assert.equal(reply.status, 200, `${name}: ${reply.error?.message ?? 'denied'}`);
      return reply.result;
    }
    // The browser account's own Auth token over the callable HTTP protocol (the
    // r4 attempt's in-page SDK call returned an undecodable 'internal' reply).
    const asBrowser = async (member, name, data) => {
      // After a reload, wait for the page's own Auth session to be restored.
      await member.until('Auth restored', (state) => Boolean(state.uid));
      const reply = await f.call(await member.token(), name, data);
      calls.push({ name, status: reply.status, actor: member.label, ...(reply.error ? { error: reply.error.status } : {}) });
      return reply.status === 200 ? { ok: true, result: reply.result }
        : { ok: false, code: reply.error?.status, message: reply.error?.message };
    }
    const stateRef = db.doc(`sessions/${sessionId}/wolfAttackState/current`);
    const stationRef = db.doc(`sessions/${sessionId}/serverState/ancientStation`);
    const waitFor = async (read, predicate, label, timeout = 90_000) => {
      const deadline = Date.now() + timeout;
      let last;
      while (Date.now() < deadline) {
        last = await read();
        if (predicate(last)) return last;
        await delay(250);
      }
      throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(last)?.slice(0, 600)}`);
    }
    const attackState = async () => { const s = await stateRef.get(); return s.exists ? s.data() : null; };
    const waitForAttack = (predicate, label) => waitFor(attackState, predicate, label);
    const vesselRevision = async (shipId) => (await session.get()).get('vesselActionRevisions')?.[shipId] ?? 0;

    // ---- Setup: the facilitator's ordinary ship grants and AEGIS maintenance.
    const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    // The facilitator's ship write grant selects one ship at a time.
    let grantedShip;
    const grant = async (shipId) => {
      if (grantedShip === shipId) return;
      await accepted(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId, enabled: true, claimedAt });
      grantedShip = shipId;
    }
    const repairDamagedShips = async (label) => {
      const damage = (await session.get()).get('shipDamage') ?? {};
      const repaired = [];
      for (const shipId of FLEET_SHIPS) {
        const ship = damage[shipId];
        if (!ship || (ship.damagedSystemIds?.length ?? 0) === 0) continue;
        assert.notEqual(ship.destroyed, true, `${shipId} was destroyed (${label}).`);
        await grant(shipId);
        await accepted(gm, 'repairAllShipDamage', { instanceId, requestId: randomUUID(),
          expectedRevision: await vesselRevision(shipId), shipId });
        repaired.push({ shipId, systems: ship.damagedSystemIds.length });
      }
      return repaired;
    }
    await repairDamagedShips('setup baseline');
    let maintenanceRevision = (await session.get()).get('maintenanceCycles')?.aegis?.revision ?? 0;
    for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'bays', 'end']) {
      await grant('aegis');
      const result = await accepted(gm, 'runMaintenance', {
        instanceId, shipId: 'aegis', action, expectedRevision: maintenanceRevision, requestId: randomUUID(),
        ...(action === 'rations' ? { foodLevel: 3, waterLevel: 3 } : {}),
        ...(action === 'reactor' ? { consoles: ['fighter-bay-alpha', 'fighter-bay-bravo', 'command-and-control',
          'missile-launchers', 'point-defence-lasers'] } : {}),
        ...(action === 'bays' ? { refuels: {} } : {}),
      });
      maintenanceRevision = result.cycle.revision;
      if (action === 'begin' || action === 'riot') await repairDamagedShips(`maintenance ${action}`);
    }
    record('AEGIS cycle-1 maintenance charged its weapons');

    // #608: Refinery 124 charges its Fighter Bay (10♦/8♦ Fighter Bay) this cycle so the
    // P.D.F. Escort Wing can launch. The facilitator runs it, as for the AEGIS.
    let refineryRevision = (await session.get()).get('maintenanceCycles')?.['refinery-124']?.revision ?? 0;
    for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'end']) {
      await grant('refinery-124');
      // The richest rations the Refinery's own stores can pay for (a higher level calms unrest).
      for (const level of action === 'rations' ? [3, 2, 1, 0] : [null]) {
        const reply = await call(gm, 'runMaintenance', {
          instanceId, shipId: 'refinery-124', action, expectedRevision: refineryRevision, requestId: randomUUID(),
          ...(level !== null ? { foodLevel: level, waterLevel: level } : {}),
          ...(action === 'reactor' ? { consoles: ['fighter-bay'] } : {}),
          ...(action === 'bays' ? { refuels: {} } : {}),
        });
        if (reply.status === 200) {
          refineryRevision = reply.result.cycle.revision;
          if (level !== null) evidence.checks.refineryRationLevel = level;
          break;
        }
        assert.ok(level !== null && level > 0 && /Insufficient/i.test(reply.error?.message ?? ''),
          `Refinery runMaintenance ${action}: ${reply.error?.message}`);
      }
    }
    evidence.checks.refineryFighterBayCharged = ((await session.get()).get('maintenanceCycles')?.['refinery-124']?.charges ?? [])
      .includes('fighter-bay');
    record('Refinery 124 cycle-1 maintenance', { fighterBayCharged: evidence.checks.refineryFighterBayCharged });

    // The team phase runs its ordinary clock; open airspace begins when it ends.
    const phase = (await session.get()).get('turnPhase');
    const wait = Date.parse(phase.teamPhaseEndsAt) - Date.now();
    record('waiting for the team phase to end', { waitMs: Math.max(0, wait) });
    if (wait > 0) await delay(wait + 1_000);
    await accepted(byRole('wing-commander'), 'beginOpenAirspacePhase', { expectedTurn: 1 });
    record('open airspace began');

    // ---- A1.1: arrival at the Station schedules one immediate group-bound attack.
    let sourceId;
    for (const shipId of FLEET_SHIPS) {
      const requestId = randomUUID();
      await grant(shipId);
      await accepted(gm, 'moveShipToLocation', { instanceId, requestId, shipId, destination: STATION,
        expectedRevision: await vesselRevision(shipId) });
      sourceId ??= `arrival-navigation-${requestId}`;
    }
    const pressure = (await db.doc(`sessions/${sessionId}/serverState/wolfArrivalPressure/groups/fleet-1`).get()).data();
    const pEntries = pressure.entries.filter((entry) => entry.siteCode === 'P' && entry.coordinate === STATION);
    assert.equal(pEntries.length, 1, 'One P arrival entry for the group.');
    assert.equal(pEntries[0].status, 'operational');
    const schedules = (await db.collection(`sessions/${sessionId}/wolfAttackPressure`).get()).docs
      .filter((doc) => doc.get('siteCode') === 'P');
    assert.deepEqual(schedules.map((doc) => doc.id), [sourceId], 'Exactly one Station attack is scheduled.');
    evidence.checks.a11OneArrivalAttackScheduled = true;
    record('fleet arrived at the Station; one arrival attack scheduled', { sourceId });

    // ---- Combat: the arrival attack, then same-cycle repeats until no Wolf survives.
    const eo = byRole('executive-officer');
    const wingCommander = byRole('wing-commander');
    const pdfColonel = byRole('refinery-124-pdf-colonel');
    const runAttack = async (number) => {
      const attack = { number };
      if (number === 1) {
        const options = await accepted(gm, 'getWolfAttackThreatWindowOptions', { instanceId, targetGroupId: 'fleet-1' });
        const source = options.sources.find((entry) => entry.siteCode === 'P');
        assert.equal(source?.sourceId, sourceId, 'The arrival source is offered in its arrival cycle.');
        await accepted(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 0,
          status: 'due', targetGroupId: 'fleet-1', threatSiteCode: 'P', threatSourceId: sourceId });
        const staged = await accepted(gm, 'stageWolfAttackPreparation', { instanceId, requestId: randomUUID(),
          expectedRevision: 0, turn: 1, shipIds: P_FORCE, targetMode: 'pre-rolled', targetAssignments: [],
          modifiers: [], notes: '' });
        assert.equal(staged.compositionKind, 'P');
        attack.preparationRevision = staged.revision;
      } else {
        attack.repairs = await repairDamagedShips(`before attack ${number}`);
        const extension = await call(gm, 'extendAirspaceWindow', { instanceId, expectedTurn: 1, window: 'open' });
        attack.airspaceExtended = extension.status === 200;
        const preparation = (await db.doc(`sessions/${sessionId}/wolfAttackPreparation/current`).get()).data();
        assert.equal(preparation.compositionKind, 'p-station-repeat');
        attack.restagedShipIds = preparation.shipIds;
        attack.preparationRevision = preparation.revision;
      }
      const previous = number === 1 ? null : await attackState();
      const declareRequest = { instanceId, requestId: randomUUID(), expectedRevision: attack.preparationRevision };
      const declared = await accepted(gm, 'declareWolfAttack', declareRequest);
      assert.equal(declared.turn, 1, 'Every Station attack stays in the arrival cycle.');
      attack.declaredRevision = declared.revision;
      if (previous) {
        // Y3.1: the repeat continues the earlier attack's revision.
        assert.ok(declared.revision > previous.revision,
          `Repeat revision ${declared.revision} must exceed the earlier attack's ${previous.revision}.`);
        attack.previousFinalRevision = previous.revision;
        if (number === 2) {
          // Y3.1: the facilitator's lost acknowledgement replays the same declaration.
          const replay = await accepted(gm, 'declareWolfAttack', declareRequest);
          assert.deepEqual(replay, declared);
          assert.equal((await attackState()).attackNumber, 2);
          evidence.checks.y31DeclarationReplayedOnce = true;
          evidence.checks.y31RepeatRevisionContinues = true;
        }
      }
      await waitForAttack((state) => state?.status === 'declared' && state.attackNumber === number,
        `attack ${number} declared`);

      // Targeting: Command and Control and the fighter bays make their ordinary choices.
      await waitForAttack((state) => state?.currentStep !== 'declared', `attack ${number} targeting`);
      // The server's own automatic choices (for example an uncharged PDF wing)
      // can advance the attack revision between a read and a choice. Like the
      // console, refresh and choose again when the server answers "stale".
      const chooseFresh = async (actor, readName, readData, choose) => {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const view = await accepted(actor, readName, readData);
          if (!view.eligible) return;
          const reply = await call(actor, ...choose(view));
          if (reply.status === 200) return;
          const stale = reply.error?.details?.commandError === 'stale-revision' || /stale/i.test(reply.error?.message ?? '');
          attack.staleRefreshes = [...(attack.staleRefreshes ?? []), choose(view)[0]];
          if (!stale || attempt === 3) assert.fail(`${choose(view)[0]}: ${reply.error?.message}`);
        }
      }
      await chooseFresh(eo, 'getAegisCommandAndControl', {}, (cnc) => ['passAegisCommandAndControl',
        { requestId: randomUUID(), expectedTurn: 1, expectedRevision: cnc.revision }]);
      // #608: Fighter Wing Alpha and the P.D.F. Escort Wing launch whenever they are
      // eligible; Bravo is passed. Each launch is then flown in Medium and Short Range.
      attack.launches = [];
      await chooseFresh(wingCommander, 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-alpha' }, (launch) => {
        attack.launches.push('fighter-wing-alpha');
        return ['launchAegisFighterWing', { requestId: randomUUID(), wingId: 'fighter-wing-alpha', expectedTurn: launch.turn,
          expectedRevision: launch.revision, expectedWingRevision: launch.wingRevision }];
      });
      await chooseFresh(wingCommander, 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-bravo' }, (launch) => ['passWolfFighterLaunchChoice',
        { requestId: randomUUID(), sourceId: 'fighter-wing-bravo', expectedTurn: launch.turn, expectedRevision: launch.revision,
          expectedWingRevision: launch.wingRevision }]);
      await chooseFresh(pdfColonel, 'getPdfEscortWingLaunch', {}, (launch) => {
        attack.launches.push('pdf-escort-fighter-wing');
        return ['launchPdfEscortWing', { requestId: randomUUID(), expectedTurn: launch.turn,
          expectedRevision: launch.revision, expectedWingRevision: launch.wingRevision }];
      });
      attack.launches = [...new Set(attack.launches)];

      // Each range: the Executive Officer fires every available AEGIS weapon and
      // assigns its server-locked hits to the first live legal contacts.
      attack.ranges = [];
      for (const range of ['long-range', 'medium-range', 'short-range']) {
        await waitForAttack((state) => state?.currentStep === range || state?.status === 'resolved', `${range} ${number}`);
        if ((await attackState()).status === 'resolved') break;
        if (range !== 'long-range') {
          const launchChoices = (await attackState()).fighterLaunchChoices ?? {};
          const launched = Object.keys(launchChoices).filter((sourceId) => launchChoices[sourceId]?.status === 'launched');
          for (const [sourceId, actor, read, commit] of [
            ['fighter-wing-alpha', wingCommander, 'getWolfFighterRangeActionChoice', 'commitWolfFighterRangeActionChoice'],
            ['pdf-escort-fighter-wing', pdfColonel, 'getWolfEscortRangeActionChoice', 'commitWolfEscortRangeActionChoice'],
          ]) {
            if (!launched.includes(sourceId)) continue;
            const view = await accepted(actor, read, { sourceId, range });
            const fighters = (view.fighters ?? []).map(({ fighterIndex }) => fighterIndex);
            const target = (view.targets ?? []).find((candidate) => candidate.available !== false);
            const committed = await call(actor, commit, { sourceId, range, requestId: randomUUID(),
              expectedTurn: view.turn, expectedRevision: view.revision,
              ...(range === 'medium-range'
                ? { actions: fighters.length > 0 && target
                  ? [{ fighterIndex: fighters[0], kind: 'attack', targetContactId: target.instanceId }] : [] }
                : { fighterIndexes: fighters }) });
            (attack.flights ??= []).push({ range, sourceId, fighters: fighters.length, status: committed.status,
              ...(committed.error ? { error: committed.error.message } : {}) });
            assert.equal(committed.status, 200, `${sourceId} ${range}: ${committed.error?.message}`);
          }
        }
        const choice = await accepted(eo, 'getWolfRangeActionChoice', {});
        const actionIds = choice.eligibleActions.map(({ actionId }) => actionId);
        const committed = await accepted(eo, 'commitWolfRangeActionChoice', { requestId: randomUUID(),
          expectedTurn: 1, expectedRevision: choice.revision, range, actionIds });
        const entry = { range, actionIds, status: committed.choiceStatus };
        if (committed.choiceStatus === 'targets-required') {
          const view = await accepted(eo, 'getWolfRangeActionChoice', {});
          const live = view.contacts.filter((contact) => contact.available).map(({ contactId }) => contactId);
          const assignments = view.hitSlots.map(({ actionId, count }) =>
            ({ actionId, contactIds: live.slice(0, Math.min(count, live.length)) }));
          await accepted(eo, 'assignWolfRangeTargets', { requestId: randomUUID(), expectedTurn: 1,
            expectedRevision: view.revision, range, assignments });
          entry.hits = view.hitSlots.map(({ actionId, count }) => ({ actionId, count }));
        }
        attack.ranges.push(entry);
      }
      const resolved = await waitForAttack((state) => state?.status === 'resolved' && state.attackNumber === number,
        `attack ${number} finalized`);
      attack.survivors = resolved.calculationReceipt.survivingWolfShips.map(({ shipId }) => shipId);
      // #599: the damage each survivor carries into the next attack, and what this attack started with.
      attack.carriedIn = resolved.pStationCarriedDamage ?? null;
      attack.carriedOut = resolved.pStationRepeat?.carriedDamage ?? null;
      attack.wolfDamage = (resolved.combatRoster ?? []).map(({ shipId, damageTaken, destroyed }) =>
        ({ shipId, damageTaken, destroyed }));
      attack.repeat = resolved.pStationRepeat?.status ?? null;
      attack.finalRevision = resolved.revision;
      evidence.attacks.push(attack);
      record(`attack ${number} finalized`, { survivors: attack.survivors, repeat: attack.repeat });
      return resolved;
    }

    let resolved;
    for (let number = 1; number <= MAX_ATTACKS; number += 1) {
      resolved = await runAttack(number);
      if (number > 1) {
        // #599: the repeat started from exactly the damage its parent recorded.
        const parent = evidence.attacks[number - 2];
        // No record on either side means every survivor was undamaged (the server records
        // carried damage only when some survivor is damaged), so compare as zeros.
        const undamaged = parent.survivors.map(() => 0);
        assert.deepEqual(evidence.attacks[number - 1].carriedIn ?? undamaged, parent.carriedOut ?? undamaged,
          `Attack ${number} starts from the damage attack ${number - 1} recorded.`);
      }
      if (resolved.pStationRepeat?.status !== 'repeat') break;
      if (number === 1) {
        // A1.2: the survivors are restaged for an immediate same-cycle repeat.
        const window = (await db.doc(`sessions/${sessionId}/wolfAttackWindow/current`).get()).data();
        assert.equal(window.status, 'due');
        assert.equal(window.threatSourceId, sourceId);
        assert.equal((await session.get()).get('currentTurn'), 1);
        evidence.checks.a12SurvivorsRestagedSameCycle = true;
      }
    }

    // ---- A2.1 / #599: liberation by combat, recorded once, server-only, and the source cleared.
    assert.equal(resolved.pStationRepeat?.status, 'stopped',
      `Every Wolf ship must be destroyed within ${MAX_ATTACKS} attacks (last survivors: ${JSON.stringify(
        resolved.calculationReceipt.survivingWolfShips.map(({ shipId }) => shipId))}).`);
    const liberated = await waitFor(async () => (await stationRef.get()).data(), Boolean, 'liberation');
    assert.equal(liberated.liberation.sourceAttackId, resolved.attackId, 'The last native attack liberated the Station.');
    evidence.checks.a21LiberatedNatively = { attacks: evidence.attacks.length };
    evidence.checks.issue599DamageCarried = evidence.attacks.slice(1).some(({ carriedIn }) => (carriedIn ?? []).some(Boolean));
    evidence.checks.issue601NoStaleRefresh = evidence.attacks.every(({ staleRefreshes }) => !staleRefreshes);
    // #608: at least one AEGIS fighter wing and the P.D.F. wing launched and flew their ranges.
    const launchedSources = new Set(evidence.attacks.flatMap(({ launches }) => launches ?? []));
    evidence.checks.issue608Launches = { sources: [...launchedSources],
      flights: evidence.attacks.flatMap(({ number, flights }) => (flights ?? []).map((flight) => ({ attack: number, ...flight }))) };
    assert.ok(launchedSources.has('fighter-wing-alpha'), 'Fighter Wing Alpha launched at the Station.');
    assert.ok(launchedSources.has('pdf-escort-fighter-wing'), 'The P.D.F. Escort Wing launched at the Station.');
    assert.equal(liberated.groupId, 'fleet-1');
    assert.equal(liberated.coordinate, STATION);
    assert.equal(liberated.liberation.cycle, 1);
    const cleared = (await db.doc(`sessions/${sessionId}/serverState/wolfArrivalPressure/groups/fleet-1`).get()).data();
    assert.equal(cleared.entries.find((entry) => entry.coordinate === STATION).status, 'cleared');
    record('Station liberated', { attacks: evidence.attacks.length, revision: liberated.revision });

    // Reactor capacity counts printed damage: the facilitator repairs the fleet first.
    evidence.postLiberationRepairs = await repairDamagedShips('after liberation');

    // ---- A2.2 / PT2C.2 / Y3.2: contributions with a lost acknowledgement.
    const stationRevision = async () => (await stationRef.get()).get('revision');
    const icebreaker = await accepted(byRole('icebreaker-engineer'), 'contributeAncientStationReactor',
      { requestId: randomUUID(), expectedRevision: await stationRevision(), shipId: 'icebreaker' });
    assert.equal(icebreaker.capacity, 4);
    // #578: the cannibalised Icebreaker can no longer move.
    await grant('icebreaker');
    const moveCannibalised = await call(gm, 'moveShipToLocation', { instanceId, requestId: randomUUID(),
      shipId: 'icebreaker', destination: '0000', expectedRevision: await vesselRevision('icebreaker') });
    assert.notEqual(moveCannibalised.status, 200);
    assert.match(moveCannibalised.error.message, /Reactor powers the Ancient Space Station/);
    evidence.checks.issue578CannibalisedShipCannotMove = true;

    const shepherd = members.shepherd;
    const reactorRequests = [];
    shepherd.page.on('request', (request) => {
      if (request.url().endsWith('/contributeAncientStationReactor')) reactorRequests.push(request.postDataJSON()?.data);
    });
    await shepherd.page.goto(`${app.url}/#/ships/shepherd/roles/shepherd-scientist`);
    let panel = shepherd.page.getByRole('region', { name: 'Ancient Space Station Reactor' });
    await panel.getByText('Station charge 4 of 18').waitFor({ timeout: 30_000 });
    await shepherd.page.screenshot({ path: join(evidenceDirectory, 'shepherd-panel-phone.png'), fullPage: false });
    const lostAck = {};
    // Playwright removes a route only for the same matcher object, so keep it.
    const reactorRoute = (url) => url.pathname.endsWith('/contributeAncientStationReactor');
    await shepherd.page.route(reactorRoute, async (route) => {
      const response = await route.fetch();
      lostAck.serverStatus = response.status();
      lostAck.serverBody = await response.json();
      await route.abort('connectionreset');
    });
    await panel.getByRole('button', { name: 'Cannibalise this ship\'s Reactor (3 charge)' }).click();
    await panel.getByRole('alert').filter({ hasText: /may already be committed/i }).waitFor({ timeout: 30_000 });
    await shepherd.page.unroute(reactorRoute);
    assert.equal(lostAck.serverStatus, 200);
    assert.equal(lostAck.serverBody.result.status, 'committed');
    const original = reactorRequests[0];
    const stored = await shepherd.page.evaluate(() => Object.fromEntries(Object.keys(sessionStorage)
      .filter((key) => key.startsWith('dow.unknown-command:')).map((key) => [key, sessionStorage.getItem(key)])));
    assert.deepEqual(Object.values(stored), [original.requestId], 'The unknown outcome is kept for this tab.');
    record('lost acknowledgement: the server committed, the browser saw a network failure');

    await shepherd.reload();
    panel = shepherd.page.getByRole('region', { name: 'Ancient Space Station Reactor' });
    await panel.getByText('Station charge 7 of 18').waitFor({ timeout: 60_000 });
    await panel.getByText('This ship\'s Reactor is committed to the Station.').waitFor();
    await panel.getByText(/can no longer move, jump or use its consoles/).waitFor();
    // #578: the ship console's own status line names the closure.
    await shepherd.page.getByRole('status').filter({ hasText: /gave its Reactor to the Ancient Space Station in Cycle 1/ })
      .first().waitFor({ timeout: 30_000 });
    assert.equal(await panel.getByRole('button').count(), 0, 'No second commitment is offered after the reload.');
    const storedAfterReload = await shepherd.page.evaluate((key) => sessionStorage.getItem(key), Object.keys(stored)[0]);
    assert.equal(storedAfterReload, original.requestId);
    // The exact replay goes through the reloaded page's own Firebase SDK and Auth.
    // (r4's 'internal' was the lost-acknowledgement fault route, never removed,
    // dropping this reply; the harness now reports such a failure as 'network'.)
    await shepherd.until('Auth restored', (state) => Boolean(state.uid));
    const replay = await shepherd.callable('contributeAncientStationReactor', { ...original, requestId: storedAfterReload });
    assert.equal(replay.ok, true, replay.message);
    assert.deepEqual(replay.result, { ...lostAck.serverBody.result, status: 'replayed' });
    assert.equal(await stationRevision(), icebreaker.revision + 1, 'The replay spent no second charge.');
    await shepherd.page.screenshot({ path: join(evidenceDirectory, 'shepherd-panel-after-reload-phone.png') });
    evidence.checks.pt2c2y32LostAckReloadExactReplay = true;
    record('reload showed the committed Reactor; the exact replay returned the original result');

    // Stale and foreign denials, with no change to the Station.
    const before = (await stationRef.get()).data();
    const stale = await call(byRole('refinery-124-engineer'), 'contributeAncientStationReactor',
      { requestId: randomUUID(), expectedRevision: icebreaker.revision - 1, shipId: 'refinery-124' });
    assert.equal(stale.status, 400);
    assert.equal(stale.error.status, 'FAILED_PRECONDITION');
    const foreign = await call(byRole('quellon-engineer'), 'contributeAncientStationReactor',
      { requestId: original.requestId, expectedRevision: await stationRevision(), shipId: 'quellon' });
    assert.notEqual(foreign.status, 200);
    assert.deepEqual((await stationRef.get()).data(), before);
    evidence.checks.staleAndForeignDenied = { stale: stale.error.message, foreign: foreign.error?.status };
    record('stale and foreign contributions refused without a write');

    for (const [role, shipId] of [['quellon-engineer', 'quellon'], ['refinery-124-engineer', 'refinery-124']]) {
      const reply = await accepted(byRole(role), 'contributeAncientStationReactor',
        { requestId: randomUUID(), expectedRevision: await stationRevision(), shipId });
      assert.equal(reply.activated, false);
    }
    assert.equal((await stationRef.get()).data().revision, liberated.revision + 4);

    // ---- A2.3 / PT2C.3 / Y3.3: the Admiral's browser activates the Station.
    const admiral = members.admiral;
    const activationRequests = [];
    admiral.page.on('request', (request) => {
      if (request.url().endsWith('/contributeAncientStationReactor')) activationRequests.push(request.postDataJSON()?.data);
    });
    await admiral.page.goto(`${app.url}/#/ships/aegis/roles/admiral`);
    const aegisPanel = admiral.page.getByRole('region', { name: 'Ancient Space Station Reactor' });
    await aegisPanel.getByText('Station charge 14 of 18').waitFor({ timeout: 30_000 });
    await aegisPanel.getByRole('button', { name: 'Cannibalise this ship\'s Reactor (5 charge)' }).click();
    const ending = 'New Eden Station came online in Cycle 1 // Server calculations and the committed route are frozen.';
    const admiralDialog = admiral.page.getByRole('dialog', { name: 'Endgame evaluation' });
    await admiralDialog.getByText(ending).waitFor({ timeout: 60_000 });
    const ended = (await session.get()).data();
    assert.equal(ended.phase, 'debrief');
    assert.equal(ended.debriefSnapshot.source, 'candidate');
    assert.deepEqual(ended.debriefSnapshot.candidate.groups[0].path.map(({ action, shipId }) => `${action}:${shipId ?? ''}`), [
      'station-liberation:', 'contribute-reactor:icebreaker', 'contribute-reactor:shepherd', 'contribute-reactor:quellon',
      'contribute-reactor:refinery-124', 'contribute-reactor:aegis', 'station-activation:']);
    assert.equal(ended.gameOutcome.cause, 'candidate-complete');
    assert.equal(ended.gameOutcome.candidateCode, 'P');
    const admiralContinue = admiralDialog.getByRole('button', { name: 'Continue', exact: true });
    evidence.checks.issue600ContinueInView = {};
    for (const [width, height, label] of [[390, 844, 'phone'], [1440, 900, 'desktop'], [740, 360, 'landscape'],
      [844, 390, 'landscape-phone']]) {
      await admiral.page.setViewportSize({ width, height });
      await admiral.page.screenshot({ path: join(evidenceDirectory, `admiral-ending-${label}.png`) });
      // #600: Continue is on screen at every size, and the route names New Eden Station.
      const inView = await admiralContinue.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
      });
      assert.equal(inView, true, `Continue is visible at ${width}x${height}.`);
      evidence.checks.issue600ContinueInView[label] = inView;
    }
    assert.equal(await admiralDialog.getByRole('region', { name: 'New Eden Station route' }).count(), 1);
    await admiral.page.setViewportSize({ width: 390, height: 844 });
    record('activation committed the success ending');

    // Y3.3: the activating account reloads; the same ending returns and its exact
    // replay neither charges again nor writes a second ending.
    await admiral.reload();
    await admiral.page.getByRole('dialog', { name: 'Endgame evaluation' }).getByText(ending).waitFor({ timeout: 60_000 });
    assert.equal(await admiral.page.getByRole('region', { name: 'Ancient Space Station Reactor' }).count(), 0);
    const activation = await asBrowser(admiral, 'contributeAncientStationReactor', activationRequests[0]);
    assert.equal(activation.ok, true, activation.message);
    assert.equal(activation.result.status, 'replayed');
    assert.equal(activation.result.activated, true);
    const afterReplay = (await session.get()).data();
    assert.deepEqual(afterReplay.gameOutcome, ended.gameOutcome);
    assert.deepEqual(afterReplay.debriefSnapshot, ended.debriefSnapshot);
    assert.equal((await stationRef.get()).data().revision, liberated.revision + 5);
    evidence.checks.y33ActivationRecoveredWithoutSecondEnding = true;

    // ---- PT2C.3 / PT2C.4: another crew member reads the private ending, Continues, returns to Roles.
    const shepherdDialog = shepherd.page.getByRole('dialog', { name: 'Endgame evaluation' });
    await shepherdDialog.getByText(ending).waitFor({ timeout: 60_000 });
    const memberProjection = await shepherd.observe();
    assert.equal(memberProjection.assignedRoleId, 'shepherd-scientist');
    await shepherd.page.screenshot({ path: join(evidenceDirectory, 'shepherd-ending-phone.png') });
    await shepherdDialog.getByRole('button', { name: 'Continue', exact: true }).focus();
    await shepherd.page.keyboard.press('Enter');
    await shepherdDialog.waitFor({ state: 'detached', timeout: 10_000 });
    await shepherd.page.getByRole('link', { name: 'View ship consoles' }).click();
    await shepherd.page.waitForFunction(() => window.location.hash === '#/ships/shepherd/roles');
    evidence.checks.pt2c34PrivateEndingContinueRoles = true;
    record('crew member read the ending, pressed Continue and returned to the ship Roles view');

    // ---- V3: the facilitator closes the session; the debrief stays readable.
    const closed = await accepted(gm, 'closeSession', { instanceId, requestId: randomUUID() });
    assert.equal(closed.phase, 'closed');
    const gmHistory = await accepted(gm, 'getCurrentMemberSession', {});
    assert.equal(gmHistory.session?.phase ?? gmHistory.phase, 'closed');
    const gmSnapshot = (gmHistory.session ?? gmHistory).debriefSnapshot;
    assert.equal(gmSnapshot.candidate.code, 'P');
    assert.equal(gmSnapshot.candidate.groups[0].path.length, 7, 'The GM reads the whole Station route.');
    await shepherd.reload();
    const closedDialog = shepherd.page.getByRole('dialog', { name: 'Endgame evaluation' });
    await closedDialog.getByText('Session closed after Cycle 1', { exact: false }).waitFor({ timeout: 60_000 });
    await closedDialog.getByText(/Station activation/).first().waitFor();
    const memberHistory = await asBrowser(shepherd, 'getCurrentMemberSession', { sessionId });
    assert.equal(memberHistory.ok, true, memberHistory.message);
    const memberSnapshot = (memberHistory.result.session ?? memberHistory.result).debriefSnapshot;
    assert.equal(memberSnapshot.candidate.code, 'P');
    assert.ok(!JSON.stringify(memberSnapshot).includes('fleet-1'), 'Members never read group ids.');
    await shepherd.page.screenshot({ path: join(evidenceDirectory, 'shepherd-closed-debrief-phone.png'), fullPage: true });
    evidence.checks.v3ClosedDebriefReadByMemberAndGm = { gmPathSteps: gmSnapshot.candidate.groups[0].path.length,
      memberPathSteps: memberSnapshot.candidate.groups[0]?.path?.length ?? 0 };
    record('the GM closed the session; the member and the GM read the frozen Station debrief');

    evidence.calls = calls;
    evidence.browserErrors = { shepherd: shepherd.errors, admiral: admiral.errors };
    evidence.heartbeatFailures = f.heartbeatFailures;
    evidence.result = 'passed';
  } catch (error) {
    evidence.result = 'failed';
    evidence.failure = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
    if (f) {
      const state = (await f.db.doc(`sessions/${f.sessionId}/wolfAttackState/current`).get()).data();
      evidence.failureSnapshot = {
        session: (({ phase, currentTurn, turnPhase, shipDamage }) => ({ phase, currentTurn, turnPhase, shipDamage }))(
          (await f.session.get()).data() ?? {}),
        attack: state ? { status: state.status, currentStep: state.currentStep, revision: state.revision,
          attackNumber: state.attackNumber, fighterLaunchChoices: state.fighterLaunchChoices,
          commandAndControl: state.commandAndControl, forceFieldChoice: state.forceFieldChoice } : null,
      };
    }
    for (const [name, member] of Object.entries(members)) {
      await member.page.screenshot({ path: join(evidenceDirectory, `failure-${name}.png`) }).catch(() => {});
    }
    process.exitCode = 1;
    console.error(evidence.failure);
  } finally {
    evidence.completedAt = new Date().toISOString();
    await writeFile(join(evidenceDirectory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`[station] evidence: ${join(evidenceDirectory, 'evidence.json')} (${evidence.result})`);
    if (f) await f.stopHeartbeats().catch(() => {});
    for (const member of Object.values(members)) await member.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    if (app) await app.stop().catch(() => {});
  }
}
