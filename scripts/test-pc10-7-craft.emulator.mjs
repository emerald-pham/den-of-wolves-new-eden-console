#!/usr/bin/env node
// PC10.7 lane `craft`: two native proofs on this worktree's own emulator row.
//
//   #611  The facilitator destroys Dione with the ordinary `addShipDamage`
//         command in an 18-player game with no Press Officer. The SNN Press
//         shuttle nobody holds parks, without custody, on the nearest living
//         ship of Dione's fleet group, and the destruction record lists it.
//         Before #611 the ninth draw was refused ("The authoritative shuttle
//         custody state cannot preserve craft during destruction.").
//   #606  The Ring repair consumes the Black Sheep (an Engineering Shuttle, so
//         a boarding-support craft), then a real Wolf attack reaches boarding
//         and resolves. Before #603 every boarding after a Ring repair was
//         refused ("Current boarding support location does not match its visit
//         history.").
//
// Evidence class: normal authenticated local emulator gameplay. Every actor is
// an authenticated HTTP actor on the production callables
// (scripts/pc07-authenticated-session.mjs); the attack is the PC07 complete
// attack through scripts/wolf-attack-driver.mjs. No browser is used.
// Disclosed shortcuts and prepared inputs:
//   1. the local GM access grant and the driver's Team Phase clock acceleration
//      (as in every PC07 proof);
//   2. #606: Endeavour research at four crosses on five tracks, an Admin write
//      (as in the V1 Ring runner), because research crosses advance at most once
//      per cycle;
//   3. #606: the GM's ordinary facilitator movement takes Shepherd to the Ring
//      and the GM's ordinary one-step ship counter brings its materials to ten.
//      After the repair the same facilitator movement returns Shepherd to the
//      fleet's system: since #646 a cycle advance is held while a fleet group
//      has ships in more than one system, and this proof needs Shepherd in the
//      attacked group, as it was when the proof was written.
// Dice are not seeded.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine),
// then `node scripts/test-pc10-7-craft.emulator.mjs`.
// Evidence JSON goes to PC10_7_CRAFT_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const script = 'node scripts/test-pc10-7-craft.emulator.mjs';
// functions/src/shipDamage.ts: Dione's printed deck has eight cards and none recycles.
const DIONE_DECK_SIZE = 8;
const TRACKS = ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'];

if (await enterReconnectRow({ script, kind: 'pc10-7-craft' })) {
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
  const RING = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')[0];
  const evidenceDirectory = process.env.PC10_7_CRAFT_EVIDENCE_DIR ?? join(tmpdir(), 'pc10-7-craft');
  await mkdir(evidenceDirectory, { recursive: true });
  const only = process.env.PC10_7_CRAFT_ONLY;
  const evidence = {
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim(),
    worktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: repository, encoding: 'utf8' }).trim() === '',
    nodeVersion: process.version, productionGameplay: false, results: {},
  };
  const failures = [];
  const vesselRevision = async (f, shipId) => (await f.session.get()).get('vesselActionRevisions')?.[shipId] ?? 0;
  const grant = async (f, driver, shipId) => {
    const lease = (await f.db.doc(`sessions/${f.sessionId}/gmInstances/${f.instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    await driver.command(f.gm, 'setGmShipConsoleWriteGrant', { instanceId: f.instanceId, shipId, enabled: true, claimedAt });
  };

  // #611: the facilitator's own damage draw destroys Dione with the unheld Press shuttle aboard.
  if (!only || only === '611') {
    const f = await createPc07AuthenticatedSession('PC10.7 #611 facilitator destruction', 18, { keepAlive: true });
    const driver = createWolfAttackDriver(f);
    const record = { sessionId: f.sessionId, roster: f.roles.length };
    try {
      const before = (await f.session.get()).data();
      assert.equal(before.shuttleDockings.find(d => d.shuttleId === 'snn-press-shuttle')?.shipId, 'dione');
      assert.equal(before.shuttleControl?.['snn-press-shuttle'], undefined, 'Nobody holds the Press shuttle.');
      assert.equal(f.roles.includes('press-officer'), false, 'No Press Officer is seated.');
      await grant(f, driver, 'dione');
      for (let drawn = 0; drawn <= DIONE_DECK_SIZE; drawn++) {
        await driver.command(f.gm, 'addShipDamage', { instanceId: f.instanceId, shipId: 'dione',
          requestId: randomUUID(), expectedRevision: await vesselRevision(f, 'dione') });
      }
      const after = (await f.session.get()).data();
      assert.equal(after.shipDamage.dione.destroyed, true, 'The ninth facilitator draw destroys Dione.');
      const press = after.shuttleDockings.find(d => d.shuttleId === 'snn-press-shuttle');
      const group = (await f.db.collection(`sessions/${f.sessionId}/fleetGroups`).get()).docs
        .map(snapshot => snapshot.data()).find(candidate => candidate.vesselIds.includes('dione'));
      assert.ok(press && press.shipId !== 'dione', 'The Press shuttle left the wreck.');
      assert.ok(group.vesselIds.includes(press.shipId), 'It parks inside Dione\'s fleet group.');
      assert.equal(after.shipDamage[press.shipId]?.destroyed ?? false, false, 'It parks on a living ship.');
      assert.equal(after.shuttleControl?.['snn-press-shuttle'], undefined, 'Nobody gains the Press shuttle.');
      assert.equal(after.retainedShuttles?.['snn-press-shuttle'], undefined);
      const destroyed = (await f.db.collection(`sessions/${f.sessionId}/damageDraws`).get()).docs
        .map(snapshot => snapshot.data()).find(draw => draw.type === 'ship-destroyed' && draw.shipId === 'dione');
      assert.ok(destroyed, 'Dione has a member-readable destruction record.');
      assert.equal(destroyed.unheldCraftAtDestroyedHosts, undefined, 'Members never see where unheld craft parked.');
      const unheldAudit = (await f.db.collection(`sessions/${f.sessionId}/shuttleControlAudit`).get()).docs
        .map(snapshot => snapshot.data())
        .find(audit => audit.type === 'unheld-craft-at-destroyed-host' && audit.shipId === 'dione');
      assert.deepEqual(unheldAudit?.unheldCraftAtDestroyedHosts?.parked?.map(p => [p.shuttleId, p.fromShipId, p.hostShipId]),
        [['snn-press-shuttle', 'dione', press.shipId]]);
      const visits = (after.shuttleVisitLog ?? []).filter(v => v.shuttleId === 'snn-press-shuttle').map(v => [v.action, v.shipId]);
      assert.deepEqual(visits.slice(-2), [['departed', 'dione'], ['docked', press.shipId]]);
      Object.assign(record, { result: 'pass', pressDocking: press, unheld: unheldAudit.unheldCraftAtDestroyedHosts, visits });
    } catch (error) {
      record.result = `fail: ${error instanceof Error ? error.message : String(error)}`;
      failures.push(`#611 ${record.result}`);
    } finally {
      evidence.results['611'] = record;
      console.log(JSON.stringify({ '611': record }));
      // 0.6.4 (#530): bounded, and a stalled or lost delete is CLEANUP_INCOMPLETE, exit 1, not swallowed.
      await settleCleanup([{ name: 'session cleanup', timeoutMs: 120_000, run: () => f.cleanup() }]);
    }
  }

  // #606: a Wolf boarding after the Ring repair consumed the Black Sheep.
  if (!only || only === '606') {
    const attempts = Number(process.env.PC10_7_RING_BOARDING_ATTEMPTS ?? 3);
    evidence.results['606'] = [];
    let passed = false;
    for (let attempt = 1; attempt <= attempts && !passed; attempt++) {
      const f = await createPc07AuthenticatedSession(`PC10.7 #606 Ring boarding ${attempt}`, 18, { keepAlive: true });
      const driver = createWolfAttackDriver(f);
      const record = { attempt, sessionId: f.sessionId };
      const candidates = () => f.db.doc(`sessions/${f.sessionId}/serverState/candidates`).get().then(s => s.data() ?? { revision: 0 });
      const ringAction = async (actor, action, fields) => {
        const session = (await f.session.get()).data();
        return driver.command(actor, 'executeCandidateAction', { requestId: randomUUID(),
          expectedRevision: (await candidates()).revision, expectedGroupId: session.shipFleetGroupIds?.shepherd ?? 'fleet-1',
          code: 'N', coordinate: RING, action, ...fields });
      };
      try {
        const scientist = f.byRole('shepherd-scientist');
        const engineer = f.byRole('shepherd-engineer');
        assert.ok(scientist && engineer, 'The 18-player roster seats the Shepherd Scientist and Engineer.');
        const { captain, commander } = await driver.prepareCycleTwo({
          duringCycleOneCoordination: async () => {
            await f.db.doc(`sessions/${f.sessionId}/serverState/endeavourResearch`)
              .set(Object.fromEntries(TRACKS.map(track => [track, 4])));
            await grant(f, driver, 'shepherd');
            const fleetSystem = (await f.db.doc(`sessions/${f.sessionId}/serverState/navigation`).get())
              .get('shipGalacticCoordinates').shepherd;
            await driver.command(f.gm, 'moveShipToLocation', { instanceId: f.instanceId, shipId: 'shepherd',
              destination: RING, requestId: randomUUID(), expectedRevision: await vesselRevision(f, 'shepherd') });
            const start = (await f.session.get()).get('shipResources').shepherd;
            for (let materials = start.materials; materials < 10; materials++) {
              await driver.command(f.gm, 'adjustShipResource', { instanceId: f.instanceId, shipId: 'shepherd',
                resourceId: 'materials', delta: 1, requestId: randomUUID(), expectedRevision: await vesselRevision(f, 'shepherd') });
            }
            await ringAction(scientist, 'contribute-materials', { shipId: 'shepherd', amount: 10 });
            await ringAction(scientist, 'contribute-research', { trackIds: TRACKS });
            const repaired = await ringAction(engineer, 'commit-engineering-shuttle', { shuttleId: 'black-sheep' });
            record.ringRepair = { status: repaired.status, summary: repaired.summary };
            // #646 holds the cycle advance while Shepherd sits alone at the Ring.
            await driver.command(f.gm, 'moveShipToLocation', { instanceId: f.instanceId, shipId: 'shepherd',
              destination: fleetSystem, requestId: randomUUID(), expectedRevision: await vesselRevision(f, 'shepherd') });
            await grant(f, driver, 'aegis');
          },
        });
        const afterRing = (await f.session.get()).data();
        assert.equal(afterRing.shuttleDockings.some(d => d.shuttleId === 'black-sheep'), false, 'The Black Sheep has no dock.');
        assert.ok(afterRing.candidateCraftReservations?.['black-sheep'], 'The Ring repair recorded the consumed Black Sheep.');
        record.consumed = afterRing.candidateCraftReservations['black-sheep'];

        await driver.declareAttack();
        await driver.until(s => s?.forceFieldChoice?.status === 'pending', 'Captain before targeting');
        await driver.commitForceField(captain);
        await driver.untilTargeting();
        await driver.rerollAndFinishTargeting(commander, await driver.command(commander, 'getWolfCommanderTargeting', {}));
        record.launches = await driver.passEligibleFighterLaunches();
        await driver.passCommandAndControl(f.byRole('executive-officer'));
        await driver.resolveRanges(f.byRole('executive-officer'));
        const atBoarding = (await driver.stateRef.get()).data();
        record.reachedBoarding = atBoarding?.currentStep === 'boarding' || atBoarding?.status === 'resolved';
        record.boarding = await driver.resolveBoarding();
        const resolved = await driver.untilResolved();
        const boardingResults = (resolved.memberResults ?? []).filter(result => result.range === 'boarding');
        record.boardingResults = boardingResults.map(result => ({ targetId: result.targetId, outcome: result.outcome }));
        record.resolutionBlocker = resolved.resolutionBlocker ?? null;
        assert.equal(record.resolutionBlocker, null, 'No hold was recorded.');
        if (boardingResults.length === 0 && record.boarding.length === 0) {
          record.result = 'inconclusive: no Wolf boarding party survived to board';
          continue;
        }
        record.result = 'pass: Ring repair consumed the Black Sheep, the boarding completed and the attack resolved';
        passed = true;
      } catch (error) {
        const state = (await driver.stateRef.get()).data();
        record.result = `fail: ${error instanceof Error ? error.message : String(error)}`;
        record.heldAt = { status: state?.status ?? null, currentStep: state?.currentStep ?? null,
          resolutionBlocker: state?.resolutionBlocker ?? null };
        failures.push(`#606 attempt ${attempt} ${record.result}`);
        break;
      } finally {
        evidence.results['606'].push(record);
        console.log(JSON.stringify({ '606': record }));
        // 0.6.4 (#530): bounded, and a stalled or lost delete is CLEANUP_INCOMPLETE, exit 1, not swallowed.
        await settleCleanup([{ name: 'session cleanup', timeoutMs: 120_000, run: () => f.cleanup() }]);
      }
    }
    if (!passed && failures.length === 0) failures.push(`#606: no boarding in ${attempts} attempts`);
  }

  const path = join(evidenceDirectory, 'pc10-7-craft.json');
  await writeFile(path, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`Evidence: ${path}`);
  assert.deepEqual(failures, [], failures.join('\n'));
}
