#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { emulatorPortsForSlot, emulatorSlotForConfig, vitePortForSlot } from './emulator-slots.js';
import { runWithReservation } from './run-emulator-command.mjs';
import { settleCleanup } from './proof-teardown.mjs';

// Real-Firestore evidence for PC10.6 N1/N2/Y2: the compiled Deep Nebula
// handlers run against the Firestore emulator with the real server die. The
// session, its arrival discovery and the scout markers are labelled fixture
// inputs; every attempt, roll, loss, success, replay and refusal is the
// handler's own transaction. Outcomes are forced by the printed arithmetic,
// not by a stubbed die: with no scouting and no earlier loss a d6 can never
// reach 9, and with eight scouts plus one loss it always does.
const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const self = 'node scripts/test-pc10-6-nebula.emulator.mjs';
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  execFileSync('npm', ['run', 'build', '--prefix', 'functions'], { cwd: repository, stdio: 'inherit' });
  const path = resolve(repository, 'firebase.local.json');
  const slot = emulatorSlotForConfig(JSON.parse(await readFile(path, 'utf8')));
  if (slot === undefined) throw new Error('Configure a recognized isolated emulator slot.');
  await runWithReservation({ slot, kind: 'pc10-6-nebula', command: self,
    ports: [...Object.values(emulatorPortsForSlot(slot)), vitePortForSlot(slot)],
    args: ['--yes', 'firebase-tools@15.29.0', 'emulators:exec', '--config', path, '--project',
      'dow-new-eden-pc10-6-nebula-test', '--only', 'firestore', self] });
} else {
  const require = createRequire(resolve(repository, 'functions/package.json'));
  const { getFirestore } = require('firebase-admin/firestore');
  const { attemptNebulaJump, getNebulaJumpWorkspace } = require('../functions/lib/index.js');
  const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
  const db = getFirestore();
  const request = (uid, data) => ({ auth: { uid, token: { sub: uid, firebase: { sign_in_provider: 'custom' } } }, data });
  const PRIVATE = /scout|modifier|threshold|"die"|total|priorLoss/i;

  async function seedSession(id) {
    const session = db.doc(`sessions/${id}`);
    const nebula = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'O')[0];
    const now = new Date().toISOString();
    const end = new Date(Date.now() + 20 * 60_000).toISOString();
    const discovered = { candidateDiscovery: { code: 'O', title: 'Deep Nebula', source: 'arrival', cycle: 3, sourceId: 'fixture-arrival' } };
    const batch = db.batch();
    batch.set(session, {
      phase: 'active', currentTurn: 4, setupRevision: 1, playerCount: 8, turnLimit: 8,
      chartId: 'A', chartSelectionLocked: true, configurationLocked: true,
      activeVesselIds: ['aegis', 'dione'], activeRoleIds: ['admiral', 'dione-captain'],
      turnPhase: { turn: 4, teamPhaseEndsAt: now, openAirspaceEndsAt: end,
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
      shipResources: {
        aegis: { ore: 0, fuel: 10, food: 8, water: 6, materials: 1, securityTeams: 9 },
        dione: { ore: 0, fuel: 10, food: 8, water: 6, materials: 1, securityTeams: 9 },
      },
      shipSurvivors: { aegis: 3000, dione: 90000 },
      maintenanceCycles: {
        aegis: { turn: 4, step: 0, charges: ['jump-drive'], results: {} },
        dione: { turn: 4, step: 0, charges: ['jump-drive'], results: {} },
      },
      shipDamage: {}, shipJumpStates: {}, vesselActionRevisions: { aegis: 2, dione: 5 },
    });
    batch.set(db.doc(`sessions/${id}/serverState/navigation`), {
      revision: 7, shipGalacticCoordinates: { aegis: nebula, dione: nebula },
      shipNavigationLogs: { aegis: [], dione: [] }, scoutedCoordinatesByShip: {},
      systemHistory: { aegis: { [nebula]: discovered }, dione: { [nebula]: discovered } },
      pursuitGroups: { 'fleet-1': 3 },
    });
    batch.set(db.doc(`sessions/${id}/fleetGroups/fleet-1`), {
      id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['admiral', 'dione'],
    });
    for (const [uid, role, roleId] of [['gm', 'gm', null], ['admiral', 'player', 'admiral'], ['dione', 'player', 'dione-captain']]) {
      batch.set(db.doc(`sessions/${id}/players/${uid}`), { uid, sessionId: id, role, connected: true,
        fleetGroupId: 'fleet-1', ...(roleId ? { assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId } : {}) });
    }
    batch.set(db.doc(`sessions/${id}/gmInstances/bridge`), { uid: 'gm', connected: true, lastSeenAt: now });
    await batch.commit();
    return { session, nebula };
  }

  async function seedScouts(id, nebula, count) {
    const batch = db.batch();
    for (let index = 1; index <= count; index += 1) {
      const requestId = `fixture-scout-${index}`;
      batch.set(db.doc(`sessions/${id}/deepNebulaScans/${requestId}`), { type: 'deep-nebula-scan', sessionId: id,
        requestId, cycle: 3, shipId: 'shepherd', targetCoordinate: nebula });
    }
    await batch.commit();
  }

  async function reconnect(id, uid) {
    const player = db.doc(`sessions/${id}/players/${uid}`);
    await player.update({ connected: false });
    await player.update({ connected: true });
  }

  test('a Deep Nebula loss, later success and every retry stay single and private', async () => {
    const id = `pc10-6-nebula-${process.pid}`;
    const { session, nebula } = await seedSession(id);
    const state = db.doc(`sessions/${id}/serverState/nebulaJumps`);
    const gmRead = () => getNebulaJumpWorkspace.run(request('gm', { sessionId: id, instanceId: 'bridge', groupId: 'fleet-1' }));
    try {
      // N1.1: the facilitator sees the hidden modifier; a member sees no private field.
      assert.equal((await gmRead()).private.scoutModifier, 0);
      const member = await getNebulaJumpWorkspace.run(request('admiral', { sessionId: id }));
      assert.equal(member.coordinate, nebula);
      assert.equal(member.private, undefined);
      assert.doesNotMatch(JSON.stringify(member), PRIVATE);

      // N1.2/N1.3: the AEGIS attempt with no scouting cannot reach 9 on a d6.
      const aegis = { sessionId: id, shipId: 'aegis', requestId: 'nebula-aegis-1', expectedRevision: 2 };
      await assert.rejects(attemptNebulaJump.run(request('dione', aegis)), /active role aboard this ship/);
      const lost = await attemptNebulaJump.run(request('admiral', aegis));
      assert.deepEqual({ status: lost.status, outcome: lost.outcome, fuelSpent: lost.fuelSpent, remainingFuel: lost.remainingFuel },
        { status: 'committed', outcome: 'lost', fuelSpent: 6, remainingFuel: 4 });
      assert.doesNotMatch(JSON.stringify(lost), PRIVATE);
      const afterLoss = (await session.get()).data();
      assert.equal(afterLoss.shipDamage.aegis.destroyed, true);
      assert.equal(afterLoss.shipSurvivors.aegis, 0);
      assert.equal(afterLoss.phase, 'active');
      const crew = (await db.doc(`sessions/${id}/players/admiral`).get()).data();
      assert.deepEqual({ console: crew.activeConsoleRoleId, escape: crew.escapeState?.status }, { console: null, escape: 'pending' });
      const lossRecord = (await state.get()).get('attempts.aegis');
      assert.equal(lossRecord.scoutModifier + lossRecord.priorLosses, 0);
      assert.ok(lossRecord.die >= 1 && lossRecord.die <= 6);

      // Y2.1: concurrent exact retries after a reconnect replay the same loss with no second roll or loss.
      await reconnect(id, 'admiral');
      const before = { session: (await session.get()).data(), state: (await state.get()).data() };
      const replays = await Promise.all([attemptNebulaJump.run(request('admiral', aegis)), attemptNebulaJump.run(request('admiral', aegis))]);
      for (const replay of replays) assert.deepEqual(replay, { ...lost, status: 'replayed' });
      assert.deepEqual((await state.get()).data(), before.state);
      assert.deepEqual((await session.get()).get('shipDamage'), before.session.shipDamage);
      assert.deepEqual((await session.get()).get('shipResources'), before.session.shipResources);
      await assert.rejects(attemptNebulaJump.run(request('dione', aegis)), /different actor/);

      // N2.1: with eight scouts plus the earlier loss, DIONE always reaches New Eden.
      await seedScouts(id, nebula, 8);
      const gm = await gmRead();
      assert.deepEqual({ scouts: gm.private.scoutModifier, losses: gm.private.priorLosses }, { scouts: 8, losses: 1 });
      const dione = { sessionId: id, shipId: 'dione', requestId: 'nebula-dione-1', expectedRevision: 5 };
      // N2.2 under contention: two different requests for one ship commit one roll and one fuel payment.
      const settled = await Promise.allSettled([
        attemptNebulaJump.run(request('dione', dione)),
        attemptNebulaJump.run(request('dione', { ...dione, requestId: 'nebula-dione-racer' })),
      ]);
      const raced = settled.filter(entry => entry.status === 'fulfilled').map(entry => entry.value);
      const committed = raced.filter(reply => reply.status === 'committed');
      assert.equal(committed.length, 1);
      // The loser answers with the original result or a stale reply, or, when its retry sees the
      // closed game, a refusal: never a second roll.
      assert.ok(raced.every(reply => ['committed', 'recovered', 'stale'].includes(reply.status)));
      assert.ok(settled.every(entry => entry.status === 'fulfilled' || entry.reason?.code === 'failed-precondition'));
      console.log(`N2.2 race: ${settled.map(entry => entry.status === 'fulfilled' ? entry.value.status : `refused:${entry.reason.message}`).join(' | ')}`);
      assert.equal(committed[0].outcome, 'reached');
      const record = (await state.get()).get('attempts.dione');
      assert.deepEqual({ scouts: record.scoutModifier, losses: record.priorLosses, outcome: record.outcome },
        { scouts: 8, losses: 1, outcome: 'reached' });
      const closed = (await session.get()).data();
      assert.equal(closed.shipResources.dione.fuel, 2);
      // Every candidate ending enters debrief through the one terminal commit.
      assert.equal(closed.phase, 'debrief');
      assert.equal(closed.debriefSnapshot.source, 'candidate');
      assert.deepEqual(closed.debriefSnapshot.candidate.groups[0].path.map(step => [step.shipId, step.result]),
        [['aegis', 'lost'], ['dione', 'reached']]);
      assert.deepEqual(Object.keys(closed.gameOutcome).sort(), ['candidateCode', 'cause', 'cycle', 'occurredAt', 'result', 'type']);
      assert.deepEqual({ cause: closed.gameOutcome.cause, code: closed.gameOutcome.candidateCode }, { cause: 'candidate-complete', code: 'O' });
      assert.deepEqual(closed.survivorOutcome.survivingShipIds, ['dione']);

      // Y2.2: after the ending, the original request replays; a fresh one cannot reopen the ship.
      await reconnect(id, 'dione');
      const winner = committed[0].requestId === dione.requestId ? dione : { ...dione, requestId: 'nebula-dione-racer' };
      assert.deepEqual(await attemptNebulaJump.run(request('dione', winner)), { ...committed[0], status: 'replayed' });
      await assert.rejects(attemptNebulaJump.run(request('dione', { ...dione, requestId: 'nebula-dione-late', expectedRevision: 6 })),
        /Coordination|phase|complete|frozen|endgame/i);
      assert.deepEqual((await state.get()).get('attempts.dione'), record);
      const recovered = await getNebulaJumpWorkspace.run(request('dione', { sessionId: id }));
      assert.deepEqual(recovered.ships.map(ship => [ship.shipId, ship.status, ship.canAttempt]),
        [['aegis', 'lost', false], ['dione', 'reached', false]]);
      assert.doesNotMatch(JSON.stringify(recovered), PRIVATE);
    } finally { await settleCleanup([{ name: 'session delete', timeoutMs: 120_000, run: () => db.recursiveDelete(session) }]); }
  });
}
