#!/usr/bin/env node
// #596: a real Wolf attack that destroys Dione while the SNN Press shuttle is
// docked there with no Press Officer seated (an ordinary 18-player roster; the
// Press Officer is optional). Before the repair the boarding finalization
// refused with "The authoritative shuttle custody state cannot preserve craft
// during destruction." and the attack never left boarding. Now the unheld craft
// parks, without custody, on the nearest living ship of Dione's fleet group and
// the attack resolves.
//
// Evidence class: normal authenticated local emulator gameplay on this
// worktree's own row, production callables through scripts/wolf-attack-driver.mjs
// (the PC07 complete attack: real maintenance, replacements, transit parking,
// declaration, force field, Wolf Commander, launch decisions, ranges, boarding).
// Setup: before the attack the facilitator draws Dione's eight damage cards
// with the ordinary `addShipDamage` command (after the real
// `setGmShipConsoleWriteGrant`), so any combat damage to Dione destroys it.
// Disclosed shortcuts, as in the PC07 proof: the local GM access grant and the
// driver's Team Phase clock acceleration. Dice are not seeded, so Dione may go
// unhit; such an attempt is recorded as inconclusive and a fresh session is
// tried (UNHELD_CRAFT_ATTEMPTS, default 4).
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine),
// then `node scripts/test-pc10-5-attack-unheld-craft.emulator.mjs`.
// Evidence JSON goes to PC10_5_UNHELD_CRAFT_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow } from './pc10-3-reconnect-harness.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const script = 'node scripts/test-pc10-5-attack-unheld-craft.emulator.mjs';
// functions/src/shipDamage.ts: Dione's printed deck has eight cards and none recycles.
const DIONE_DECK_SIZE = 8;

if (await enterReconnectRow({ script, kind: 'pc10-5-attack-unheld-craft' })) {
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const evidenceDirectory = process.env.PC10_5_UNHELD_CRAFT_EVIDENCE_DIR ?? join(tmpdir(), 'pc10-5-unheld-craft');
  await mkdir(evidenceDirectory, { recursive: true });
  const attempts = Number(process.env.UNHELD_CRAFT_ATTEMPTS ?? 4);
  const evidence = { attempts: [] };
  let conclusive;
  for (let attempt = 1; attempt <= attempts && !conclusive; attempt++) {
    const f = await createPc07AuthenticatedSession(`PC10.5 #596 unheld craft ${attempt}`, 18, { keepAlive: true });
    const { db, session, sessionId, gm, instanceId } = f;
    const driver = createWolfAttackDriver(f);
    const record = { attempt, sessionId };
    try {
      const { captain, commander } = await driver.prepareCycleTwo();
      const before = (await session.get()).data();
      const press = (before.shuttleDockings ?? []).find(docking => docking.shuttleId === 'snn-press-shuttle');
      assert.equal(press?.shipId, 'dione', 'The Press shuttle starts at Dione in an 18-player roster.');
      assert.equal(before.shuttleControl?.['snn-press-shuttle'], undefined, 'Nobody holds the Press shuttle.');
      assert.equal(f.roles.includes('press-officer'), false, 'No Press Officer is seated.');

      const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
      const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
      await driver.command(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId: 'dione', enabled: true, claimedAt });
      for (let drawn = 0; drawn < DIONE_DECK_SIZE; drawn++) {
        const revision = (await session.get()).get('vesselActionRevisions')?.dione ?? 0;
        await driver.command(gm, 'addShipDamage', { instanceId, shipId: 'dione', requestId: randomUUID(), expectedRevision: revision });
      }
      const dione = (await session.get()).get('shipDamage').dione;
      assert.equal(dione.destroyed, false);
      assert.equal(dione.damagedSystemIds.length, DIONE_DECK_SIZE, 'Every Dione card is drawn; the next draw destroys it.');
      // The write grant selects one ship; the driver's AEGIS commands need it back.
      await driver.command(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId: 'aegis', enabled: true, claimedAt });

      await driver.declareAttack();
      await driver.until(s => s?.forceFieldChoice?.status === 'pending', 'Captain before targeting');
      await driver.commitForceField(captain);
      await driver.untilTargeting();
      await driver.rerollAndFinishTargeting(commander, await driver.command(commander, 'getWolfCommanderTargeting', {}));
      record.launches = await driver.passEligibleFighterLaunches();
      await driver.passCommandAndControl(f.byRole('executive-officer'));
      await driver.resolveRanges(f.byRole('executive-officer'));
      record.boarding = await driver.resolveBoarding();
      await driver.untilResolved();

      const after = (await session.get()).data();
      const finalized = (await db.doc(`sessions/${sessionId}/wolfAttackState/current/audit/wolf-finalized-2`).get()).data();
      record.destroyedShipIds = Object.entries(after.shipDamage).filter(([, damage]) => damage.destroyed).map(([shipId]) => shipId);
      record.pressDocking = (after.shuttleDockings ?? []).find(docking => docking.shuttleId === 'snn-press-shuttle') ?? null;
      record.unheldCraftAtDestroyedHosts = finalized?.unheldCraftAtDestroyedHosts ?? null;
      if (!after.shipDamage.dione.destroyed) {
        record.result = 'inconclusive: the attack resolved without damaging Dione';
        continue;
      }
      const group = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs
        .map(snapshot => snapshot.data()).find(candidate => candidate.vesselIds.includes('dione'));
      assert.ok(record.pressDocking, 'The Press shuttle is docked after Dione is destroyed.');
      assert.notEqual(record.pressDocking.shipId, 'dione');
      assert.ok(group.vesselIds.includes(record.pressDocking.shipId), 'It parks inside Dione\'s fleet group.');
      assert.equal(after.shipDamage[record.pressDocking.shipId].destroyed, false, 'It parks on a living ship.');
      assert.equal(after.shuttleControl?.['snn-press-shuttle'], undefined, 'Nobody gains the Press shuttle.');
      assert.equal(after.retainedShuttles?.['snn-press-shuttle'], undefined);
      assert.deepEqual(record.unheldCraftAtDestroyedHosts.parked.map(decision =>
        [decision.shuttleId, decision.fromShipId, decision.hostShipId]),
      [['snn-press-shuttle', 'dione', record.pressDocking.shipId]]);
      record.result = 'pass: Dione destroyed, attack resolved, Press shuttle parked without custody';
      conclusive = record;
    } catch (error) {
      const state = (await driver.stateRef.get()).data();
      record.result = `fail: ${error instanceof Error ? error.message : String(error)}`;
      record.heldAt = { status: state?.status ?? null, currentStep: state?.currentStep ?? null,
        resolutionBlocker: state?.resolutionBlocker ?? null };
      conclusive = record;
    } finally {
      evidence.attempts.push(record);
      console.log(JSON.stringify(record));
      // 0.6.4 (#530): bounded, and a stalled or lost delete is CLEANUP_INCOMPLETE, exit 1, not swallowed.
      await settleCleanup([{ name: 'session cleanup', timeoutMs: 120_000, run: () => f.cleanup() }]);
    }
  }
  const path = join(evidenceDirectory, 'evidence.json');
  await writeFile(path, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`Evidence: ${path}`);
  assert.ok(conclusive, `Dione was not damaged in ${attempts} attempts; rerun for a conclusive attack.`);
  assert.match(conclusive.result, /^pass:/, conclusive.result);
}
