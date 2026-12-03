// Reusable Wolf attack driver: the session setup and attack resolution steps of
// the PC07 complete-attack proof (scripts/test-pc07-full-attack-http.mjs),
// extracted so recovery proofs can resolve a real attack through the production
// callables without copying an 18-player script.
//
// Usage, inside an emulator row (see the PC07 proof and
// scripts/test-pc10-3-attack-reconnect.emulator.mjs):
//
//   const f = await createPc07AuthenticatedSession(name, 18, { keepAlive: true });
//   const driver = createWolfAttackDriver(f);
//   const { captain, commander } = await driver.prepareCycleTwo();
//   const { declarationRequest } = await driver.declareAttack();
//   await driver.until(s => s?.forceFieldChoice?.status === 'pending', 'Captain before targeting');
//   await driver.commitForceField(captain);
//   await driver.untilTargeting();
//   await driver.rerollAndFinishTargeting(commander, await driver.command(commander, 'getWolfCommanderTargeting', {}));
//   await driver.passEligibleFighterLaunches();
//   await driver.passCommandAndControl(f.byRole('executive-officer'));
//   await driver.resolveRanges(f.byRole('executive-officer'));
//   await driver.resolveBoarding();
//   await driver.untilResolved();
//
// Every step is an ordinary authenticated callable. The only fixture write is
// the disposable clock acceleration in `open` (Team Phase deadline moved into
// the past); dice, roles, resources and results come from normal commands.
// `call` may be overridden so a browser member's commands go through its own
// page SDK instead of fixture HTTP; it must return the fixture's
// `{ status, result | error }` reply shape.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export function createWolfAttackDriver(f, { call = f.call, log = console.log } = {}) {
  const { db, session, sessionId, gm, instanceId, ok } = f;
  const stateRef = db.doc(`sessions/${sessionId}/wolfAttackState/current`);
  const actions = [];
  const cast = {};

  async function command(actor, name, data) {
    const result = ok(await call(actor, name, { sessionId, ...data }), name);
    assert.notEqual(result?.status, 'stale', `${name} returned stale authority`);
    actions.push({ name, status: result?.status ?? 'committed', revision: result?.revision ?? null });
    log(`${name}: ${result?.status ?? 'committed'}${result?.revision ? ` rev ${result.revision}` : ''}`);
    return result;
  }
  async function denied(actor, name, data) {
    const result = await call(actor, name, { sessionId, ...data });
    assert.notEqual(result.status, 200, `${name} unexpectedly committed`);
    assert.ok(['FAILED_PRECONDITION', 'PERMISSION_DENIED', 'INVALID_ARGUMENT'].includes(result.error.status));
  }
  async function until(predicate, label) {
    for (let i = 0; i < 120; i++) {
      const value = (await stateRef.get()).data();
      if (predicate(value)) return value;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(`Automatic attack did not reach ${label}.`);
  }
  async function open(cycle) {
    const phase = (await session.get()).get('turnPhase');
    // Accelerate only this disposable clock; dice, roles, resources and results
    // are obtained through normal authenticated game commands.
    await session.update({ turnPhase: { ...phase, teamPhaseEndsAt: new Date(Date.now() - 1000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 600000).toISOString() } });
    await command(f.byRole('wing-commander'), 'beginOpenAirspacePhase', { expectedTurn: cycle });
  }
  async function replace(actor, role) {
    const current = (await session.get()).get('setupRevision');
    const eligibility = await command(gm, 'setReplacementEligibility', { instanceId, requestId: randomUUID(),
      targetUid: actor.localId, reason: 'removed', expectedRevision: 0, expectedSetupRevision: current });
    await command(gm, 'assignReplacementRole', { instanceId, requestId: randomUUID(), targetUid: actor.localId,
      replacementRoleId: role, expectedRevision: eligibility.revision, expectedSetupRevision: eligibility.setupRevision });
    await command(actor, 'refreshPresence', { activeConsoleRoleId: null });
  }
  async function maintenance(cycle) {
    let revision = (await session.get()).get('maintenanceCycles')?.aegis?.revision ?? 0;
    let bay = 0;
    for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'bays', 'end']) {
      if (action === 'reactor' && (await session.get()).get('shipDamage')?.aegis?.damagedSystemIds?.length) {
        await command(gm, 'repairAllShipDamage', { instanceId, shipId: 'aegis', requestId: randomUUID(),
          expectedRevision: (await session.get()).get('vesselActionRevisions')?.aegis ?? 0 });
      }
      const result = await command(gm, 'runMaintenance', { instanceId, shipId: 'aegis', action, expectedRevision: revision,
        requestId: randomUUID(), ...(action === 'rations' ? { foodLevel: cycle === 1 ? 0 : 1, waterLevel: cycle === 1 ? 0 : 1 } : {}),
        ...(action === 'reactor' ? { consoles: ['jump-drive', 'command-and-control', 'missile-launchers', 'point-defence-lasers'] } : {}),
        ...(action === 'bays' ? { refuels: bay++ === 0 ? { 'shuttle-bay-zeta': 'starlight' } : {} } : {}) });
      revision = result.cycle.revision;
    }
    assert.equal((await session.get()).get('maintenanceCycles').aegis.turn, cycle);
  }

  /**
   * Current-cycle maintenance by the Dione and Refinery 124 Captains. The
   * Maliades and PDF Escort Wing launch decisions read this authority; with no
   * fighter bay charged both sources are recorded unavailable by the server.
   */
  async function launchHostMaintenance(cycle) {
    for (const shipId of ['dione', 'refinery-124']) {
      const actor = f.byRole(`${shipId}-captain`);
      if (!actor) continue;
      let revision = (await session.get()).get('maintenanceCycles')?.[shipId]?.revision ?? 0;
      for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'end']) {
        const result = await command(actor, 'runMaintenance', { shipId, action, expectedRevision: revision,
          requestId: randomUUID(), ...(action === 'rations' ? { foodLevel: 1, waterLevel: 1 } : {}),
          ...(action === 'reactor' ? { consoles: [] } : {}), ...(action === 'bays' ? { refuels: {} } : {}) });
        revision = result.cycle.revision;
      }
      assert.equal((await session.get()).get('maintenanceCycles')[shipId].turn, cycle);
    }
  }

  /**
   * Cycle 1 maintenance and Coordination, the docked Gorgoneion, two normal
   * replacements (Gorgoneion Captain, Wolf Commander), a deferred first attack,
   * the early cycle advance and cycle 2 AEGIS, launch-host and Gorgoneion maintenance.
   */
  async function prepareCycleTwo({ captainRoleId = 'admiral', commanderRoleId = 'shepherd-scientist',
    briefingClearerRoleId = 'executive-officer', duringCycleOneCoordination } = {}) {
    const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    await command(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId: 'aegis', enabled: true, claimedAt });
    await maintenance(1);
    await open(1);
    // Optional caller step in cycle 1 Coordination, before the replacements
    // (for example #606's Ring repair). It must leave the AEGIS write grant on.
    if (duringCycleOneCoordination) await duringCycleOneCoordination({ claimedAt });
    await command(gm, 'setSmallShipDocking', { instanceId, requestId: randomUUID(), smallShipId: 'gorgoneion',
      hostShipId: 'aegis', docked: true, expectedRevision: 0 });
    // Replacement assignment preserves a passenger's physical berth. Use a
    // current AEGIS passenger for the docked Gorgoneion Captain.
    const captain = f.byRole(captainRoleId);
    const commander = f.byRole(commanderRoleId);
    Object.assign(cast, { captain, commander });
    await replace(captain, 'gorgoneion-captain');
    await replace(commander, 'wolf-commander');
    await command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 0, status: 'deferred' });
    await command(gm, 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: 1,
      overridePhaseTimer: true });
    const held = (await session.get()).get('turnPhase').timerPause;
    await command(f.byRole(briefingClearerRoleId), 'clearTurnAdvanceInterstitial', { requestId: randomUUID(),
      expectedCycle: 2, expectedPausedAt: held.pausedAt });
    await maintenance(2);
    // Targeting now waits on the launch hosts' current maintenance authority
    // (added after the PC07 proof was written).
    await launchHostMaintenance(2);
    // Gorgoneion rations whose levels add up to 4 or more (ration bonus +12 or
    // more) make every 2d6 unrest total at least 14, so its unrest rises from its
    // starting 0 by at most 1 and the riot roll (1d6 under unrest) can never skip
    // charging. Level 1 + 1 (+6) let a random riot leave the Force Field
    // Projector uncharged (#596). The host AEGIS pays: food 0/3/5/8, water 0/2/3/6.
    const host = (await session.get()).get('shipResources')?.aegis ?? {};
    const rations = [[2, 2, 5, 3], [1, 3, 3, 6], [3, 1, 8, 2]]
      .find(([, , food, water]) => host.food >= food && host.water >= water);
    assert.ok(rations, `AEGIS cannot fund riot-proof Gorgoneion rations (food ${host.food}, water ${host.water}).`);
    let smallRevision = 0;
    for (const action of ['begin', 'rations', 'unrest', 'riot', 'reactor', 'end']) {
      const result = await command(captain, 'runSmallShipMaintenance', { smallShipId: 'gorgoneion', action,
        requestId: randomUUID(), expectedRevision: smallRevision,
        ...(action === 'rations' ? { foodLevel: rations[0], waterLevel: rations[1] } : {}),
        ...(action === 'reactor' ? { consoles: ['force-field-projector'] } : {}) });
      smallRevision = result.cycle.revision;
    }
    return { captain, commander };
  }

  /**
   * Cycle 2 Coordination, Starlight in real transit, then the printed initial
   * attack declared through the production callables. Declaration parks the
   * craft and restricts airspace.
   */
  async function declareAttack() {
    await open(2);
    await command(gm, 'unlockPressAirspace', { instanceId });
    const phaseBefore = (await session.get()).get('turnPhase');
    const wing = f.byRole('wing-commander');
    const departureId = randomUUID();
    await command(wing, 'requestShuttleDeparture', { requestId: departureId, shuttleId: 'starlight',
      destinationShipId: 'icebreaker', expectedControlRevision: 0, expectedCycle: 2 });
    await command(wing, 'beginShuttleTransit', { requestId: randomUUID(), shuttleId: 'starlight',
      expectedDepartureRequestId: departureId, expectedControlRevision: 0, expectedCycle: 2 });
    await command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 1, status: 'due' });
    const preparation = await command(gm, 'stageWolfAttackPreparation', { instanceId, requestId: randomUUID(),
      expectedRevision: 0, turn: 2, shipIds: [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')],
      targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' });
    const declarationRequest = { instanceId, requestId: randomUUID(), expectedRevision: preparation.revision };
    const declaration = await command(gm, 'declareWolfAttack', declarationRequest);
    assert.equal((await session.get()).get('turnPhase').airspace.state, 'restricted');
    assert.equal((await db.doc(`sessions/${sessionId}/shuttleTransitChains/starlight`).get()).exists, false);
    assert.equal((await db.doc(`sessions/${sessionId}/shuttleDepartures/starlight`).get()).exists, false);
    return { wing, phaseBefore, declarationRequest, declaration };
  }

  /** The current Captain protects one target; the exact retry replays the same receipt. */
  async function commitForceField(captain, targetShipId = 'aegis') {
    const force = await command(captain, 'getWolfForceFieldChoice', {});
    const request = { requestId: randomUUID(), expectedTurn: 2, expectedRevision: force.revision, targetShipId };
    const result = await command(captain, 'commitWolfForceFieldChoice', request);
    assert.deepEqual(await command(captain, 'commitWolfForceFieldChoice', request), result);
    return result;
  }

  const untilTargeting = () => until(s => s?.calculationReceipt?.step === 'targeting' &&
    s?.forceFieldChoice?.status === 'selected', 'server targeting');

  /** The assigned Wolf Commander rerolls one eligible die and finishes. */
  async function rerollAndFinishTargeting(commander, targeting) {
    const reroll = await command(commander, 'applyWolfCommanderTargetRerolls', { requestId: randomUUID(), expectedTurn: 2,
      expectedRevision: targeting.revision, rosterIndexes: [targeting.eligibleRerollIndexes[0]] });
    return command(commander, 'finishWolfCommanderTargetingRerolls', { requestId: randomUUID(), expectedTurn: 2,
      expectedRevision: reroll.revision });
  }

  /**
   * Every current fighter launch owner the server is waiting on explicitly
   * passes (targeting holds until each eligible source decides); the exact
   * retry replays. Ineligible sources are recorded and left to the server.
   * `skipSourceIds` names sources a caller has shown cannot defend this
   * attack (for example a launch host outside the attacked part of a split fleet).
   */
  async function passEligibleFighterLaunches({ skipSourceIds = [] } = {}) {
    const launches = [];
    // The PDF Escort Wing and Maliades are launch sources only when the attack
    // registered them as battle-table craft (read-only, as the server does).
    const craft = (await stateRef.get()).get('battleTableCraftActions') ?? [];
    const registered = (craftId, kind, ownerRoleId) => craft.some(action => action?.craftId === craftId &&
      action.kind === kind && action.ownerRoleId === ownerRoleId);
    for (const [sourceId, roleId, getter, query, source] of [
      ['fighter-wing-alpha', 'wing-commander', 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-alpha' }, true],
      ['fighter-wing-bravo', 'wing-commander', 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-bravo' }, true],
      ['pdf-escort-fighter-wing', 'refinery-124-pdf-colonel', 'getPdfEscortWingLaunch', {},
        registered('pdf-escort-fighter-wing', 'fighter-wing', 'refinery-124-pdf-colonel')],
      ['maliades', 'dione-engineer', 'getDioneMaliadesLaunch', {}, registered('maliades', 'shuttle', 'dione-engineer')],
    ]) {
      const actor = f.byRole(roleId);
      if (!actor || !source || skipSourceIds.includes(sourceId)) continue;
      const view = await command(actor, getter, query);
      if (!view.eligible) {
        launches.push({ sourceId, eligible: false, reason: view.reason ?? null });
        continue;
      }
      const request = { sourceId, requestId: randomUUID(), expectedTurn: view.turn, expectedRevision: view.revision,
        ...(sourceId === 'maliades' ? {} : { expectedWingRevision: view.wingRevision }) };
      const result = await command(actor, 'passWolfFighterLaunchChoice', request);
      const replay = await command(actor, 'passWolfFighterLaunchChoice', request);
      assert.deepEqual({ ...replay, status: result.status }, result);
      launches.push({ sourceId, eligible: true, choiceStatus: result.choiceStatus ?? null });
    }
    return launches;
  }

  /** The Executive Officer explicitly passes Command and Control; the exact retry replays. */
  async function passCommandAndControl(eo) {
    const cnc = await command(eo, 'getAegisCommandAndControl', {});
    assert.equal(cnc.eligible, true);
    const passRequest = { requestId: randomUUID(), expectedTurn: 2, expectedRevision: cnc.revision };
    const pass = await command(eo, 'passAegisCommandAndControl', passRequest);
    assert.equal(pass.view.reason, 'passed');
    assert.deepEqual(await command(eo, 'passAegisCommandAndControl', passRequest), pass);
    return pass;
  }

  /** Long, Medium and Short Range: the EO uses every offered AEGIS action and assigns any targets. */
  async function resolveRanges(eo, ranges = ['long-range', 'medium-range', 'short-range']) {
    const resolved = [];
    for (const range of ranges) {
      await until(s => s?.currentStep === range, range);
      const view = await command(eo, 'getWolfRangeActionChoice', {});
      const choiceRequest = { requestId: randomUUID(), expectedTurn: 2, expectedRevision: view.revision,
        range, actionIds: view.eligibleActions.map(action => action.actionId) };
      const locked = await command(eo, 'commitWolfRangeActionChoice', choiceRequest);
      assert.deepEqual(await command(eo, 'commitWolfRangeActionChoice', choiceRequest), locked);
      if (locked.choiceStatus === 'targets-required') {
        const targets = await command(eo, 'getWolfRangeActionChoice', {});
        const assignments = targets.hitSlots.map(slot => ({ actionId: slot.actionId,
          contactIds: targets.contacts.filter(contact => contact.available).slice(0, slot.count).map(contact => contact.contactId) }));
        const request = { requestId: randomUUID(), expectedTurn: 2, expectedRevision: targets.revision, range, assignments };
        const result = await command(eo, 'assignWolfRangeTargets', request);
        assert.deepEqual(await command(eo, 'assignWolfRangeTargets', request), result);
      }
      resolved.push({ range, actions: choiceRequest.actionIds, targetsRequired: locked.choiceStatus === 'targets-required' });
    }
    return resolved;
  }

  /** One ordinary answer to each boarding special-choice kind the server offers. */
  function boardingSpecialCommand(choice) {
    if (choice.kind === 'commander') {
      return { kind: 'commander', targetShipId: choice.targets.some(target => target.targetShipId === 'aegis')
        ? 'aegis' : choice.targets[0]?.targetShipId ?? null };
    }
    if (choice.kind === 'relocation') {
      const nextHost = choice.fuelled ? choice.legalHostIds.find(host => host !== choice.currentHostId) : undefined;
      return { kind: 'relocation', craftId: choice.craftId, targetShipId: nextHost ?? null,
        expectedControlRevision: choice.controlRevision };
    }
    if (choice.kind === 'militia') {
      return { kind: 'militia', targetShipId: choice.targetShipId, militiaDoubleTeams: choice.doubleDiceAvailable,
        militiaFrontLineDice: choice.maxFrontLineDice > 0 ? 1 : 0 };
    }
    if (choice.kind === 'reroll') {
      const sourceSpent = choice.alreadyRerolled.map(index => typeof index === 'number' ? index : index.dieIndex);
      return { kind: 'reroll', source: choice.source, targetShipId: choice.targetShipId,
        dieIndexes: choice.dice.filter(die => !sourceSpent.includes(die.dieIndex))
          .slice(0, choice.maxRerolls).map(die => die.dieIndex) };
    }
    return { kind: 'commander-ruling', targetShipId: choice.targetShipId,
      rulingText: 'For this attack, treat the unresolved Commander consequence as contained.' };
  }

  /**
   * Boarding: any special choice the server offers one of `specialActors`
   * (Wolf Commander, EO, Captain, militia leader, facilitator), or after a few
   * idle passes any of `actors`, is answered; each pending defence choice
   * commits one security team (PC07) or, with `securityTeams: 'all'`, every
   * available team;
   * the defence choice is made by the first current crew actor in `actors` the
   * server offers it to. Exact retries replay.
   */
  async function resolveBoarding({ actors = f.players, specialActors, securityTeams = 'one' } = {}) {
    await until(s => s?.currentStep === 'boarding' || s?.status === 'resolved', 'boarding');
    const choosers = [...new Set((specialActors ?? [cast.commander, f.byRole('executive-officer'), cast.captain,
      f.byRole('rosal-militia-leader'), gm]).filter(Boolean))];
    const boarding = [];
    // Waiting passes with nothing offered. After a few, every other actor is
    // asked for a special choice too; a long wait fails with the stage it held.
    let idle = 0;
    const wait = async state => {
      if (++idle > 160) {
        throw new Error(`Boarding made no progress: ${JSON.stringify({ currentStep: state.currentStep, status: state.status,
          revision: state.revision, boarding: state.decisionSummary?.boarding ?? null,
          defenceChoices: Object.keys(state.boardingDefenceChoices ?? {}) })}`);
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    };
    for (let i = 0; i < 600 && (await stateRef.get()).get('status') !== 'resolved'; i++) {
      const state = (await stateRef.get()).data();
      let specialActor, specialView;
      const askers = idle >= 4 ? [...choosers, ...actors.filter(actor => !choosers.includes(actor))] : choosers;
      for (const actor of askers) {
        const response = await call(actor, 'getWolfBoardingSpecialChoice', { sessionId, ...(actor === gm ? { instanceId } : {}) });
        if (response.status === 200 && response.result.type === 'wolf-boarding-special-choice-view') {
          specialActor = actor; specialView = response.result; break;
        }
      }
      if (specialView) {
        const choice = specialView.choice;
        const request = { requestId: randomUUID(), expectedTurn: specialView.turn, expectedRevision: specialView.revision,
          choice: boardingSpecialCommand(choice), ...(choice.kind === 'commander-ruling' ? { instanceId } : {}) };
        const result = await command(specialActor, 'commitWolfBoardingSpecialChoice', request);
        assert.deepEqual(await command(specialActor, 'commitWolfBoardingSpecialChoice', request), result);
        boarding.push({ special: choice.kind, ...(choice.targetShipId ? { shipId: choice.targetShipId } : {}),
          ...(choosers.includes(specialActor) ? {} : { actorRoleId: f.roles[f.players.indexOf(specialActor)] ?? null }) });
        idle = 0;
        await new Promise(resolve => setTimeout(resolve, 200));
        continue;
      }
      // The GM summary is refreshed by the continuation trigger. A just-committed
      // choice is already authoritative even before that projection catches up.
      const pending = state.decisionSummary?.boarding?.targets?.find(choice => choice.status === 'pending' &&
        !state.boardingDefenceChoices?.[choice.targetShipId]);
      if (!pending) { await wait(state); continue; }
      let crew, view;
      const offered = [];
      for (const actor of actors.filter(actor => pending.actors.some(candidate => candidate.uid === actor.localId))) {
        const response = await call(actor, 'getWolfBoardingDefenceChoice', { sessionId });
        if (response.status === 200 && response.result.choiceStatus === 'pending' &&
            response.result.targetShipId === pending.targetShipId) { crew = actor; view = response.result; break; }
        offered.push(response.status === 200 ? { type: response.result?.type ?? null, reason: response.result?.reason ?? null }
          : { error: response.error?.status ?? response.status, message: response.error?.message ?? null });
      }
      if (!crew && offered.every(entry => entry.reason === 'not-your-choice')) {
        // Another boarding stage (a special choice or a server step) is ahead of this defence.
        await wait(state);
        continue;
      }
      assert.ok(crew && view, `A current crew actor must own each pending boarding choice (${pending.targetShipId}: ${JSON.stringify(offered)}).`);
      const request = { requestId: randomUUID(), expectedTurn: 2, expectedRevision: view.revision,
        targetShipId: view.targetShipId,
        securityTeams: securityTeams === 'all' ? view.availableSecurityTeams : Math.min(1, view.availableSecurityTeams) };
      const result = await command(crew, 'commitWolfBoardingDefenceChoice', request);
      assert.deepEqual(await command(crew, 'commitWolfBoardingDefenceChoice', request), result);
      boarding.push({ shipId: view.targetShipId, securityTeams: request.securityTeams });
      idle = 0;
    }
    return boarding;
  }

  const untilResolved = () => until(s => s?.status === 'resolved' && s?.currentStep === 'resolved', 'final atomic reduction');

  return { stateRef, actions, command, denied, until, open, replace, maintenance, launchHostMaintenance, prepareCycleTwo, declareAttack,
    commitForceField, untilTargeting, rerollAndFinishTargeting, passEligibleFighterLaunches, passCommandAndControl, resolveRanges,
    resolveBoarding, untilResolved };
}
