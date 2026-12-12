#!/usr/bin/env node
// #628 (owner decision, 2026-12-01): at 12 players there is no Executive
// Officer, so the Admiral operates the AEGIS Battle Sheet. One real Wolf attack
// in an ordinary 12-player Base session: the Admiral passes Command and Control,
// fires every AEGIS weapon the server offers at each range and takes any AEGIS
// boarding reroll; the Wing Commander is refused the Battle Sheet.
//
// Evidence class: normal authenticated local emulator gameplay on this
// worktree's own row. The facilitator and all 12 crew are authenticated HTTP
// actors on the production callables (scripts/pc07-authenticated-session.mjs);
// the attack steps reuse scripts/wolf-attack-driver.mjs. Dice, roles, resources
// and results are the server's.
// Disclosed shortcuts, as in the PC07 proof and nothing else:
//   1. the local GM access grant (dev-only fixture);
//   2. the driver's Team Phase clock acceleration (one privileged write per
//      Coordination opening);
//   3. the proof reads attack state with the Admin SDK, read-only.
// There is no Gorgoneion or Wolf Commander at this table (no replacements), so
// the force field and Commander rerolls are not part of this attack.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine),
// then `node scripts/test-pc10-7-battlesheet-admiral.emulator.mjs`.
// Evidence JSON goes to PC10_7_BATTLESHEET_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow } from './pc10-3-reconnect-harness.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const script = 'node scripts/test-pc10-7-battlesheet-admiral.emulator.mjs';

if (await enterReconnectRow({ script, kind: 'pc10-7-battlesheet-admiral' })) {
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const evidenceDirectory = process.env.PC10_7_BATTLESHEET_EVIDENCE_DIR ?? join(tmpdir(), 'pc10-7-battlesheet-admiral');
  await mkdir(evidenceDirectory, { recursive: true });
  const f = await createPc07AuthenticatedSession('PC10.7 #628 Admiral Battle Sheet', 12, { keepAlive: true });
  const { db, session, sessionId, gm, instanceId, call } = f;
  const driver = createWolfAttackDriver(f);
  const evidence = { sessionId, playerCount: 12, roles: [...f.roles] };
  try {
    assert.equal(f.roles.includes('executive-officer'), false, 'No Executive Officer is cast at 12 players.');
    const admiral = f.byRole('admiral');
    const wing = f.byRole('wing-commander');
    const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    await driver.command(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId: 'aegis', enabled: true, claimedAt });
    // Cycle 1: AEGIS maintenance charges Command and Control and both weapons; the first attack is deferred.
    await driver.maintenance(1);
    await driver.open(1);
    await driver.command(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(), expectedRevision: 0, status: 'deferred' });
    await driver.command(gm, 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: 1, overridePhaseTimer: true });
    const held = (await session.get()).get('turnPhase').timerPause;
    await driver.command(f.byRole('icebreaker-engineer'), 'clearTurnAdvanceInterstitial', { requestId: randomUUID(),
      expectedCycle: 2, expectedPausedAt: held.pausedAt });
    await driver.maintenance(2);
    // The launch hosts' current maintenance (their engineers at this table), as the targeting gate reads it.
    for (const [shipId, roleId] of [['dione', 'dione-engineer'], ['refinery-124', 'refinery-124-engineer']]) {
      let revision = (await session.get()).get('maintenanceCycles')?.[shipId]?.revision ?? 0;
      for (const action of ['begin', 'storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', 'end']) {
        const result = await driver.command(f.byRole(roleId), 'runMaintenance', { shipId, action, expectedRevision: revision,
          requestId: randomUUID(), ...(action === 'rations' ? { foodLevel: 1, waterLevel: 1 } : {}),
          ...(action === 'reactor' ? { consoles: [] } : {}), ...(action === 'bays' ? { refuels: {} } : {}) });
        revision = result.cycle.revision;
      }
    }
    await driver.declareAttack();
    await driver.until(s => s?.calculationReceipt?.step === 'targeting', 'server targeting');
    evidence.launches = await driver.passEligibleFighterLaunches();

    // The Wing Commander, an AEGIS crew member, is refused the Battle Sheet.
    const refused = await call(wing, 'getAegisCommandAndControl', { sessionId });
    assert.equal(refused.status, 403, `Wing Commander C&C read: ${JSON.stringify(refused).slice(0, 300)}`);
    evidence.wingCommanderRefusal = refused.error?.message ?? null;

    // 0.6.4 (#530, #596 follow-up 5): the summary trigger can land after the launches, so the runner waits
    // for the summary to name an operator instead of reading it once.
    const targeting = await driver.until(s => s?.decisionSummary?.battleSheetOperator, 'facilitator summary names an operator');
    evidence.targetingSummary = targeting.decisionSummary ?? null;
    assert.equal(targeting.decisionSummary?.battleSheetOperator, 'admiral', 'The facilitator summary names the Admiral.');
    await driver.passCommandAndControl(admiral);
    const afterCnc = (await driver.stateRef.get()).data();
    assert.equal(afterCnc.commandAndControlPass?.actorRoleId, 'admiral');
    evidence.ranges = await driver.resolveRanges(admiral);
    const afterRanges = (await driver.stateRef.get()).data();
    evidence.rangeDecisions = Object.fromEntries(Object.entries(afterRanges.rangeDecisions ?? {}).map(([range, decision]) =>
      [range, { status: decision.status, actorRoleId: decision.actorRoleId, actionIds: decision.actionIds }]));
    assert.equal(afterRanges.rangeDecisions?.['long-range']?.actorRoleId, 'admiral', 'The Admiral fired at Long Range.');
    assert.ok(afterRanges.rangeDecisions['long-range'].actionIds.includes('aegis-missile-launchers-long'),
      'The Long Range missile launchers fired.');
    evidence.boarding = await driver.resolveBoarding({ specialActors: [admiral, gm], securityTeams: 'all' });
    await driver.untilResolved();
    const resolved = (await driver.stateRef.get()).data();
    const finalized = (await db.doc(`sessions/${sessionId}/wolfAttackState/current/audit/wolf-finalized-2`).get()).data();
    evidence.aegisReroll = resolved.boardingRerollChoices?.aegis ? { actorUid: resolved.boardingRerollChoices.aegis.actorUid === admiral.localId
      ? 'admiral' : 'other' } : null;
    evidence.boardingRerollAvailability = finalized?.boardingRerollAvailability ?? null;
    if (evidence.aegisReroll) assert.equal(evidence.aegisReroll.actorUid, 'admiral');
    evidence.result = 'pass';
  } catch (error) {
    const state = (await driver.stateRef.get()).data();
    evidence.result = `fail: ${error instanceof Error ? error.message : String(error)}`;
    evidence.heldAt = { status: state?.status ?? null, currentStep: state?.currentStep ?? null,
      summary: state?.decisionSummary ?? null, hold: state?.attackHold ?? null };
  } finally {
    // 0.6.4 (#530): every cleanup step is bounded; a stalled or lost one is CLEANUP_INCOMPLETE, exit 1.
    await settleCleanup([{ name: 'session cleanup', timeoutMs: 120_000, run: () => f.cleanup() }]);
    const path = join(evidenceDirectory, 'evidence.json');
    await writeFile(path, `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify(evidence, null, 2));
    console.log(`Evidence: ${path}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
}
