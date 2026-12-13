#!/usr/bin/env node
// #651 (absorbing the #648 splitwolf follow-up): one native emulator Wolf attack
// on a split fleet, driven through declaration, ranges and boarding. Only the
// attacked part defends the attack and reads its member view; the other part's
// crew are refused every defence and keep playing: their cargo, a whole shuttle
// trip, a shuttle handoff and a Hummingbird harvest go ahead during the attack,
// while the attacked part stays held.
//
// Evidence class: normal authenticated local emulator gameplay on this
// worktree's own row (Auth, Functions and Firestore emulators), production
// callables through scripts/wolf-attack-driver.mjs (the PC07 complete attack:
// real maintenance, replacements, declaration, force field, Wolf Commander,
// launch decisions, Command and Control, ranges, boarding). 18 players, so
// every core ship and captain is seated.
//
// The split: in Cycle 2 Coordination the facilitator moves Dione, Refinery 124
// and Quellon one system away with the ordinary `moveShipToLocation` tool (as
// the PC07 split proof does) and confirms the partition with
// `confirmFleetPartition`. The attacked part is the AEGIS (with the docked
// Gorgoneion), Icebreaker and Shepherd. The other part holds the two launch
// hosts outside the AEGIS, the Maliades (Dione) and the P.D.F. Escort Wing
// (Refinery 124), and Quellon, whose Hummingbird gives it scouting work.
// The attack window names the attacked part's fleet group, as the facilitator
// must when the fleet is split.
//
// Disclosed shortcuts, as in the PC07 proof: the local GM access grant and the
// driver's Team Phase clock acceleration. Dice are the server's.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/test-pc10-split-wolf-attack.emulator.mjs`. Evidence JSON goes to
// PC10_SPLIT_WOLF_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DicePreconditionMiss, freshProcessAttempt, recordDicePreconditionMiss, retryInFreshProcesses,
  spawnScriptAttempt } from './dice-precondition-retry.mjs';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';
import { maintenanceDrawDamagingSystem, systemDamagedByMaintenanceDraw } from './runner-dice-preconditions.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const script = 'node scripts/test-pc10-split-wolf-attack.emulator.mjs';
const OTHER_PART = ['dione', 'refinery-124', 'quellon'];
const ATTACKED_PART = ['aegis', 'icebreaker', 'shepherd'];
const DENIALS = ['FAILED_PRECONDITION', 'PERMISSION_DENIED', 'INVALID_ARGUMENT'];

// #530: the other part's Hummingbird harvest needs Quellon's Shuttle Bay to refuel it in cycle 2
// maintenance, and that maintenance's own hazard and riot dice can damage the bay. Inside the
// emulator, the parent runs the whole proof as fresh child processes, each in a new session, at most
// this many times; an attempt whose dice damage the bay is recorded as "precondition not met", and
// every claim is asserted only on the attempt that meets it. No attempt meeting it fails the run.
// Each attempt rewrites evidence.json, so a missed attempt's full evidence survives only as
// attempt-N-precondition-not-met/evidence.attempt-N.precondition-not-met.json beside the parent's
// dice-precondition-attempts.json.
const SPLIT_WOLF_ATTEMPTS = 8;
if (process.env.FIRESTORE_EMULATOR_HOST && freshProcessAttempt() === null) {
  await retryInFreshProcesses({ label: 'PC10 split Wolf attack', maxAttempts: SPLIT_WOLF_ATTEMPTS,
    directory: process.env.PC10_SPLIT_WOLF_EVIDENCE_DIR ?? join(tmpdir(), 'pc10-split-wolf-attack'),
    run: ({ env }) => spawnScriptAttempt(fileURLToPath(import.meta.url), env) });
} else if (await enterReconnectRow({ script, kind: 'pc10-split-wolf-attack' })) {
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { STAR_CHART_COORDINATES, jumpDistanceBetween } = require('../functions/lib/starChartGraph.js');
  const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
  const evidenceDirectory = process.env.PC10_SPLIT_WOLF_EVIDENCE_DIR ?? join(tmpdir(), 'pc10-split-wolf-attack');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'normal-authenticated-local-emulator-split-fleet-wolf-attack', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID,
    shortcuts: ['local GM access grant', 'Team Phase clock acceleration (wolf-attack-driver open)'],
    startedAt: new Date().toISOString(), checks: {} };
  const f = await createPc07AuthenticatedSession('PC10 split-fleet Wolf attack', 18, { keepAlive: true });
  const { db, session, sessionId, gm, instanceId, call } = f;
  const driver = createWolfAttackDriver(f);
  evidence.sessionId = sessionId;
  evidence.cohort = { authAccounts: 19, activePlayers: 18, facilitators: 1, browsers: 0, httpActors: 19, roster: f.roles };
  const sessionData = async () => (await session.get()).data();
  const navigationRef = db.doc(`sessions/${sessionId}/serverState/navigation`);
  const groupOf = async (actor) => (await db.doc(`sessions/${sessionId}/players/${actor.localId}`).get()).get('fleetGroupId');
  // An actor's own entitled read: the Firestore emulator REST API with its ID token, so the rules decide.
  async function entitledRead(actor, path) {
    const reply = await fetch(`http://127.0.0.1:${f.config.firestorePort}/v1/projects/${f.project}/databases/(default)/documents/${path}`,
      { headers: { Authorization: `Bearer ${actor.idToken}` } });
    const body = await reply.json().catch(() => ({}));
    return { status: reply.status, fields: body.fields ?? null };
  }
  async function attempt(roleId, name, data) {
    const actor = f.byRole(roleId);
    const reply = await call(actor, name, { sessionId, ...data });
    return { roleId, name, status: reply.status, ...(reply.status === 200 ? { result: reply.result }
      : { error: reply.error?.status ?? null, message: reply.error?.message ?? null }) };
  }
  const refused = (probe) => probe.status !== 200 && DENIALS.includes(probe.error);
  try {
    // ---- Cycle 1 and the ordinary Cycle 2 setup (driver): maintenance, Gorgoneion docked at the AEGIS,
    // the Gorgoneion Captain and Wolf Commander replacements, a deferred Cycle 1 attack.
    const { captain, commander } = await driver.prepareCycleTwo();
    // Quellon's Captain runs cycle 2 maintenance and refuels the docked Hummingbird in its shuttle bay, so
    // the Explorer has a fuelled harvest to fly in the other part during the attack.
    let quellonRevision = (await sessionData()).maintenanceCycles?.quellon?.revision ?? 0;
    const quellonSteps = [];
    for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'end']) {
      if (action === 'bays' && (await sessionData()).shipDamage?.quellon?.damagedSystemIds?.includes('shuttle-bay')) {
        const shipDamage = (await sessionData()).shipDamage;
        const damageDraws = (await db.collection(`sessions/${sessionId}/damageDraws`).where('shipId', '==', 'quellon').get())
          .docs.map((doc) => doc.data());
        assert.ok(systemDamagedByMaintenanceDraw({ shipDamage, damageDraws, shipId: 'quellon', systemId: 'shuttle-bay',
          steps: quellonSteps }),
        "Quellon's Shuttle Bay is damaged, but no draw of its own begin hazard or riot dealt it.");
        const draw = maintenanceDrawDamagingSystem({ damageDraws, shipId: 'quellon', systemId: 'shuttle-bay', steps: quellonSteps });
        throw new DicePreconditionMiss("Quellon's Shuttle Bay survives its cycle 2 maintenance (the Hummingbird refuels there)",
          { attempt: freshProcessAttempt(), quellonDamage: shipDamage.quellon,
            draw: { card: draw.card, requestId: draw.requestId,
              step: quellonSteps.find((step) => step.requestId === draw.requestId)?.action ?? null },
            results: (await sessionData()).maintenanceCycles?.quellon?.results ?? null });
      }
      const requestId = randomUUID();
      quellonSteps.push({ action, requestId });
      const result = await driver.command(f.byRole('quellon-captain'), 'runMaintenance', { shipId: 'quellon', action,
        expectedRevision: quellonRevision, requestId,
        ...(action === 'rations' ? { foodLevel: 1, waterLevel: 1 } : {}), ...(action === 'reactor' ? { consoles: [] } : {}),
        ...(action === 'bays' ? { refuels: { 'shuttle-bay': 'hummingbird' } } : {}) });
      quellonRevision = result.cycle.revision;
    }
    assert.equal((await sessionData()).shuttleFuelled?.hummingbird, true, 'Quellon maintenance fuels the Hummingbird.');
    await driver.open(2);

    // ---- The split: Dione, Refinery 124 and Quellon one system away, then the facilitator confirms the partition.
    const origin = (await navigationRef.get()).get('shipGalacticCoordinates').aegis;
    const sites = organiserSitesForChart('A');
    const destination = STAR_CHART_COORDINATES.find((coordinate) => coordinate !== origin &&
      jumpDistanceBetween(origin, coordinate) === 1 && !['L', 'M', 'P', 'G', 'I'].includes(sites[coordinate]?.code));
    assert.ok(destination, 'The printed chart has a quiet neighbouring system.');
    for (const shipId of OTHER_PART) {
      await driver.command(gm, 'moveShipToLocation', { instanceId, requestId: randomUUID(), shipId, destination,
        expectedRevision: (await sessionData()).vesselActionRevisions?.[shipId] ?? 0 });
    }
    const partitionRequest = { instanceId, requestId: randomUUID(), expectedNavigationRevision: (await navigationRef.get()).get('revision') };
    const partition = await driver.command(gm, 'confirmFleetPartition', partitionRequest);
    assert.deepEqual(await driver.command(gm, 'confirmFleetPartition', partitionRequest), partition, 'An exact partition retry replays.');
    const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) =>
      ({ id: doc.id, vesselIds: [...doc.get('vesselIds')].sort() }));
    const attacked = groups.find((group) => group.vesselIds.includes('aegis'));
    const other = groups.find((group) => group.vesselIds.includes('dione'));
    assert.equal(groups.length, 2, 'The fleet is split into two parts.');
    assert.deepEqual(attacked.vesselIds, [...ATTACKED_PART].sort());
    assert.deepEqual(other.vesselIds, [...OTHER_PART].sort());
    assert.equal(await groupOf(f.byRole('dione-president')), other.id);
    assert.equal(await groupOf(f.byRole('icebreaker-miner')), attacked.id);
    evidence.checks.split = { origin, destination, partition, groups };
    console.log(`[split] ${JSON.stringify(groups)}`);

    // ---- Declaration against the attacked part: the window names its fleet group.
    const before = await sessionData();
    const window = (await db.doc(`sessions/${sessionId}/wolfAttackWindow/current`).get()).data();
    await driver.command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: window?.revision ?? 0,
      status: 'due', targetGroupId: attacked.id });
    const preparation = (await db.doc(`sessions/${sessionId}/wolfAttackPreparation/current`).get()).data();
    const staged = await driver.command(gm, 'stageWolfAttackPreparation', { instanceId, requestId: randomUUID(),
      expectedRevision: preparation?.revision ?? 0, turn: 2,
      shipIds: [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')],
      targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' });
    const declarationRequest = { instanceId, requestId: randomUUID(), expectedRevision: staged.revision };
    const declared = await driver.command(gm, 'declareWolfAttack', declarationRequest);
    assert.deepEqual(await driver.command(gm, 'declareWolfAttack', declarationRequest), declared, 'An exact declaration retry replays.');
    const state = (await driver.stateRef.get()).data();
    assert.deepEqual([...state.targetGroupVesselIds].sort(), attacked.vesselIds, 'The attack records the attacked part.');
    assert.equal(state.audienceGroupId, attacked.id, 'The member attack view is scoped to the attacked part.');
    evidence.checks.declaration = { turn: declared.turn, revision: declared.revision,
      targetGroupVesselIds: state.targetGroupVesselIds, audienceGroupId: state.audienceGroupId,
      targetRing: state.targetRing ?? state.configuredTargetRing ?? null };

    // ---- Only the attacked part sees it: the member attack view by the rules.
    await driver.until((s) => s?.currentStep !== 'declared', 'attack under way');
    const audiencePath = `sessions/${sessionId}/wolfAttackAudience/current`;
    let audience;
    for (let i = 0; i < 40; i++) {
      audience = await entitledRead(gm, audiencePath);
      if (audience.status === 200) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const views = {};
    for (const roleId of ['icebreaker-miner', 'shepherd-scientist', 'executive-officer', 'dione-president', 'dione-engineer',
      'refinery-124-engineer', 'refinery-124-pdf-colonel', 'quellon-explorer']) {
      const read = await entitledRead(f.byRole(roleId), audiencePath);
      views[roleId] = { status: read.status, audienceGroupId: read.fields?.audienceGroupId?.stringValue ?? null };
    }
    evidence.checks.memberAttackView = { facilitator: audience.status, views };
    assert.equal(audience.status, 200, 'The facilitator reads the attack view.');
    for (const roleId of ['icebreaker-miner', 'shepherd-scientist', 'executive-officer']) {
      assert.equal(views[roleId].status, 200, `${roleId} in the attacked part sees the attack.`);
      assert.equal(views[roleId].audienceGroupId, attacked.id);
    }
    for (const roleId of ['dione-president', 'dione-engineer', 'refinery-124-engineer', 'refinery-124-pdf-colonel',
      'quellon-explorer']) {
      assert.notEqual(views[roleId].status, 200, `${roleId} in the other part does not see the attack.`);
    }

    // ---- Only the attacked part defends: the other part's launch hosts are refused.
    await driver.until((s) => s?.forceFieldChoice?.status === 'pending', 'Captain before targeting');
    await driver.commitForceField(captain);
    await driver.untilTargeting();
    const outsideLaunches = [await attempt('refinery-124-pdf-colonel', 'getPdfEscortWingLaunch', {}),
      await attempt('dione-engineer', 'getDioneMaliadesLaunch', {})];
    evidence.checks.outsideLaunchReads = outsideLaunches.map(({ result, ...probe }) => ({ ...probe,
      ...(result ? { eligible: result.eligible ?? null, reason: result.reason ?? null } : {}) }));
    for (const probe of outsideLaunches) {
      assert.ok(refused(probe) || probe.result?.eligible === false, `${probe.roleId} ${probe.name} cannot launch for the other part.`);
    }
    // Declaration parks and registers every battle-table craft fleet-wide; the defence gates above refuse
    // the other part's, and targeting must not wait on them.
    evidence.checks.registeredBattleCraft = ((await driver.stateRef.get()).get('battleTableCraftActions') ?? [])
      .map(({ craftId, kind, ownerRoleId }) => ({ craftId, kind, ownerRoleId }));
    await driver.rerollAndFinishTargeting(commander, await driver.command(commander, 'getWolfCommanderTargeting', {}));
    evidence.checks.launches = await driver.passEligibleFighterLaunches({ skipSourceIds: ['pdf-escort-fighter-wing', 'maliades'] });
    await driver.passCommandAndControl(f.byRole('executive-officer'));

    // ---- The other part keeps playing while the attack resolves elsewhere (#651): Coordination work
    // at its own docked shuttle, and a whole shuttle trip between its two ships, during the attack.
    const keepsPlaying = {};
    const controlRevision = async (shuttleId) => (await sessionData()).shuttleControl?.[shuttleId]?.revision ?? 0;
    const outcome = ({ status, error, message }) => ({ status, error: error ?? null, message: message ?? null });
    const cargoRound = async () => {
      const load = await attempt('refinery-124-engineer', 'transferShuttleCargoCommand', { requestId: randomUUID(),
        shuttleId: 'chacau', resourceId: 'fuel', direction: 'load', amount: 1,
        expectedControlRevision: await controlRevision('chacau') });
      const round = { load: outcome(load) };
      if (load.status === 200) {
        const unload = await attempt('refinery-124-engineer', 'transferShuttleCargoCommand', { requestId: randomUUID(),
          shuttleId: 'chacau', resourceId: 'fuel', direction: 'unload', amount: 1,
          expectedControlRevision: await controlRevision('chacau') });
        round.unload = outcome(unload);
      }
      return round;
    };
    keepsPlaying.cargo = await cargoRound();
    const note = await attempt('dione-president', 'sendFleetGroupMessage', { expectedGroupId: other.id, requestId: randomUUID(),
      text: 'Dione and Refinery 124 hold here; the AEGIS group is under attack.' });
    keepsPlaying.fleetGroupMessage = { status: note.status, error: note.message ?? null };
    const notes = await attempt('refinery-124-captain', 'readFleetGroupMessages', { expectedGroupId: other.id });
    keepsPlaying.fleetGroupMessageRead = { status: notes.status, count: notes.result?.messages?.length ?? null };
    // Dione's shuttle flies to Refinery 124 and lands while the attack is still unresolved.
    const departureId = randomUUID();
    const departure = await attempt('dione-engineer', 'requestShuttleDeparture', { requestId: departureId, shuttleId: 'philia',
      destinationShipId: 'refinery-124', expectedControlRevision: await controlRevision('philia'), expectedCycle: 2 });
    keepsPlaying.departure = outcome(departure);
    const transitId = randomUUID();
    const transit = departure.status !== 200 ? undefined : await attempt('dione-engineer', 'beginShuttleTransit', {
      requestId: transitId, shuttleId: 'philia', expectedDepartureRequestId: departureId,
      expectedControlRevision: await controlRevision('philia'), expectedCycle: 2 });
    keepsPlaying.transit = transit ? outcome(transit) : null;
    let arrival;
    if (transit?.status === 200) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, Date.parse(transit.result.arrivesAt) - Date.now()) + 500));
      for (let i = 0; i < 20 && arrival?.status !== 200; i += 1) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1_500));
        arrival = await attempt('dione-engineer', 'completeShuttleArrival', { shuttleId: 'philia', transitRequestId: transitId,
          expectedControlRevision: await controlRevision('philia') });
      }
    }
    keepsPlaying.arrival = arrival ? { ...outcome(arrival), hostShipId: arrival.result?.hostShipId ?? null } : null;
    // A transfer-phase action: Dione's Engineer hands the Philia to the President and takes it back.
    const handoff = await attempt('dione-engineer', 'transferShuttleControlCommand', { requestId: randomUUID(),
      shuttleId: 'philia', action: 'handoff', targetUid: f.byRole('dione-president').localId,
      expectedRevision: await controlRevision('philia') });
    const reclaim = handoff.status !== 200 ? undefined : await attempt('dione-engineer', 'transferShuttleControlCommand', {
      requestId: randomUUID(), shuttleId: 'philia', action: 'reclaim', expectedRevision: await controlRevision('philia') });
    keepsPlaying.shuttleControl = { handoff: outcome(handoff), reclaim: reclaim ? outcome(reclaim) : null };
    // A scouting-phase action: Quellon's Explorer rolls and allocates a Hummingbird harvest.
    const harvestRevision = async () => (await db.doc(`sessions/${sessionId}/hummingbirdHarvests/${f.byRole('quellon-explorer').localId}`)
      .get()).get('revision') ?? 0;
    const roll = await attempt('quellon-explorer', 'rollHummingbirdHarvest', { requestId: randomUUID(),
      expectedRevision: await harvestRevision() });
    const allocation = roll.status !== 200 ? undefined : await attempt('quellon-explorer', 'allocateHummingbirdHarvest', {
      requestId: randomUUID(), expectedRevision: roll.result.harvest.revision, foodDieIndex: 0 });
    keepsPlaying.hummingbirdHarvest = { roll: outcome(roll), allocation: allocation ? outcome(allocation) : null };
    // The attacked part is still held: Icebreaker's shuttle moves no cargo during the attack.
    const heldCargo = await attempt('icebreaker-engineer', 'transferShuttleCargoCommand', { requestId: randomUUID(),
      shuttleId: 'blacksmith', resourceId: 'fuel', direction: 'load', amount: 1,
      expectedControlRevision: await controlRevision('blacksmith') });
    keepsPlaying.attackedPartCargo = outcome(heldCargo);
    keepsPlaying.attackUnresolved = (await driver.stateRef.get()).get('status') !== 'resolved';
    evidence.checks.otherPartKeepsPlaying = keepsPlaying;
    console.log(`[other part] ${JSON.stringify(keepsPlaying)}`);
    assert.equal(keepsPlaying.fleetGroupMessage.status, 200, `Dione's crew message their own part: ${note.message}`);
    assert.equal(keepsPlaying.fleetGroupMessageRead.status, 200);
    assert.equal(keepsPlaying.cargo.load.status, 200, `Refinery 124 loads its own shuttle during the attack: ${keepsPlaying.cargo.load.message}`);
    assert.equal(keepsPlaying.cargo.unload?.status, 200, 'Refinery 124 unloads it again during the attack.');
    assert.equal(departure.status, 200, `Dione's shuttle departs inside its part during the attack: ${departure.message}`);
    assert.equal(transit?.status, 200, `Dione's shuttle enters transit during the attack: ${transit?.message}`);
    assert.equal(arrival?.status, 200, `Dione's shuttle lands at Refinery 124 during the attack: ${arrival?.message}`);
    assert.equal(arrival.result.hostShipId, 'refinery-124');
    assert.equal(handoff.status, 200, `Dione's Engineer hands the Philia off during the attack: ${handoff.message}`);
    assert.equal(reclaim?.status, 200, `Dione's Engineer reclaims the Philia during the attack: ${reclaim?.message}`);
    assert.equal(roll.status, 200, `Quellon's Explorer rolls a Hummingbird harvest during the attack: ${roll.message}`);
    assert.equal(allocation?.status, 200, `Quellon's Explorer allocates the harvest during the attack: ${allocation?.message}`);
    assert.ok(refused(heldCargo) && /Coordination Phase/.test(heldCargo.message ?? ''),
      `Icebreaker in the attacked part is still refused cargo: ${heldCargo.status} ${heldCargo.message}`);
    assert.ok(keepsPlaying.attackUnresolved, 'All of this happened while the attack was unresolved.');

    // ---- Ranges: the attacked part's Executive Officer fires; the other part's escort holds no range.
    evidence.checks.ranges = await driver.resolveRanges(f.byRole('executive-officer'));
    const outsideRange = await attempt('refinery-124-pdf-colonel', 'getWolfEscortRangeActionChoice', {});
    evidence.checks.outsideEscortRange = { status: outsideRange.status, error: outsideRange.error ?? null,
      message: outsideRange.message ?? null, reason: outsideRange.result?.reason ?? null,
      choiceStatus: outsideRange.result?.choiceStatus ?? null };

    // ---- Boarding: only the attacked part's crews are offered a defence.
    await driver.until((s) => s?.currentStep === 'boarding' || s?.status === 'resolved', 'boarding');
    const boardingState = (await driver.stateRef.get()).data();
    const boardingTargets = (boardingState.decisionSummary?.boarding?.targets ?? []).map(({ targetShipId }) => targetShipId);
    const outsideBoarding = [];
    for (const roleId of ['dione-captain', 'refinery-124-captain']) {
      const probe = await attempt(roleId, 'getWolfBoardingDefenceChoice', {});
      outsideBoarding.push({ roleId, status: probe.status, error: probe.error ?? null, message: probe.message ?? null,
        choiceStatus: probe.result?.choiceStatus ?? null, reason: probe.result?.reason ?? null,
        targetShipId: probe.result?.targetShipId ?? null });
    }
    evidence.checks.boardingOpen = { step: boardingState.currentStep, targets: boardingTargets, outsideBoarding };
    for (const probe of outsideBoarding) {
      assert.ok(probe.status !== 200 || probe.choiceStatus !== 'pending', `${probe.roleId} is not offered a boarding defence.`);
      assert.ok(!OTHER_PART.includes(probe.targetShipId), `${probe.roleId} is never asked to defend its own ship.`);
    }
    evidence.checks.boarding = await driver.resolveBoarding();
    await driver.untilResolved();

    // ---- Resolution: the Wolves touched only the attacked part.
    const resolved = (await driver.stateRef.get()).data();
    const after = await sessionData();
    const targeted = new Set();
    JSON.stringify(resolved, (key, value) => {
      if (key === 'targetShipId' && typeof value === 'string') targeted.add(value);
      return value;
    });
    const otherPartAfter = Object.fromEntries(OTHER_PART.map((shipId) => [shipId, {
      damageBefore: before.shipDamage?.[shipId] ?? null, damageAfter: after.shipDamage?.[shipId] ?? null,
      survivorsBefore: before.shipSurvivors?.[shipId] ?? null, survivorsAfter: after.shipSurvivors?.[shipId] ?? null }]));
    evidence.checks.resolution = { status: resolved.status, step: resolved.currentStep, targetedShipIds: [...targeted].sort(),
      boardingTargets: (resolved.decisionSummary?.boarding?.targets ?? []).map(({ targetShipId, status }) => ({ targetShipId, status })),
      attackedPartDamage: Object.fromEntries(ATTACKED_PART.map((shipId) => [shipId,
        after.shipDamage?.[shipId]?.damagedSystemIds?.length ?? 0])), otherPartAfter };
    assert.ok(targeted.size > 0, 'The resolved attack records its targets.');
    for (const shipId of targeted) assert.ok(!OTHER_PART.includes(shipId), `${shipId} in the other part is never a Wolf target.`);
    for (const shipId of OTHER_PART) {
      assert.deepEqual(after.shipDamage?.[shipId] ?? null, before.shipDamage?.[shipId] ?? null, `${shipId} takes no damage.`);
      assert.equal(after.shipSurvivors?.[shipId], before.shipSurvivors?.[shipId], `${shipId} loses no survivors.`);
    }
    // After the attack the other part's Coordination work and movement resume.
    const cargoAfter = await cargoRound();
    evidence.checks.otherPartCargoAfterResolution = cargoAfter;
    assert.equal(cargoAfter.load.status, 200, `Refinery 124 loads its own shuttle after the attack: ${cargoAfter.load.message}`);
    assert.equal(cargoAfter.unload?.status, 200, 'Refinery 124 unloads it again.');
    // Dione's shuttle departs again inside its part, from wherever the attack left it.
    const philiaHost = (await sessionData()).shuttleDockings?.find(({ shuttleId }) => shuttleId === 'philia')?.shipId;
    evidence.checks.philiaHostAfterResolution = philiaHost ?? null;
    const released = await attempt('dione-engineer', 'requestShuttleDeparture', { requestId: randomUUID(), shuttleId: 'philia',
      destinationShipId: philiaHost === 'dione' ? 'refinery-124' : 'dione',
      expectedControlRevision: await controlRevision('philia'), expectedCycle: 2 });
    evidence.checks.otherPartMovementAfterResolution = { status: released.status, error: released.error ?? null,
      message: released.message ?? null };
    assert.equal(released.status, 200, `Dione's shuttle departs inside its part after the attack: ${released.message}`);
    evidence.result = 'passed';
  } catch (error) {
    evidence.result = 'failed';
    evidence.failure = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
    // A dice miss is recorded for the parent, which starts a fresh attempt; this attempt still fails.
    if (await recordDicePreconditionMiss(error)) {
      evidence.result = 'precondition not met';
      await writeFile(join(evidenceDirectory, `evidence.attempt-${freshProcessAttempt()}.precondition-not-met.json`),
        `${JSON.stringify(evidence, null, 2)}\n`).catch(() => {});
    }
    const state = (await driver.stateRef.get().catch(() => undefined))?.data();
    evidence.heldAt = { status: state?.status ?? null, currentStep: state?.currentStep ?? null,
      resolutionBlocker: state?.resolutionBlocker ?? null, summary: state?.decisionSummary ?? null };
    process.exitCode = 1;
    console.error(evidence.failure);
  } finally {
    evidence.completedAt = new Date().toISOString();
    evidence.actions = driver.actions;
    evidence.heartbeatFailures = f.heartbeatFailures;
    const path = join(evidenceDirectory, 'evidence.json');
    await writeFile(path, `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`[split-wolf] evidence: ${path} (${evidence.result})`);
    // 0.6.4 (#530): bounded, and a stalled or lost delete is CLEANUP_INCOMPLETE, exit 1, not swallowed.
    await settleCleanup([{ name: 'session cleanup', timeoutMs: 120_000, run: () => f.cleanup() }]);
  }
}
