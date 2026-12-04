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
const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  execFileSync('npm', ['run', 'build', '--prefix', 'functions'], { cwd: repository, stdio: 'inherit' });
  const path = resolve(repository, 'firebase.local.json');
  const slot = emulatorSlotForConfig(JSON.parse(await readFile(path, 'utf8')));
  if (slot === undefined) throw new Error('Configure a recognized isolated emulator slot.');
  await runWithReservation({ slot, kind: 'pc06-fleet-groups', command: 'node scripts/test-pc06-fleet-groups.emulator.mjs',
    ports: [...Object.values(emulatorPortsForSlot(slot)), vitePortForSlot(slot)],
    args: ['--yes', 'firebase-tools@15.29.0', 'emulators:exec', '--config', path, '--project',
      'dow-new-eden-pc06-groups-test', '--only', 'firestore', 'node scripts/test-pc06-fleet-groups.emulator.mjs'] });
} else {
  const require = createRequire(resolve(repository, 'functions/package.json'));
  const { getFirestore } = require('firebase-admin/firestore');
  const { confirmFleetPartition, configurePresidentialElection, readFleetGroupMessages, sendFleetGroupMessage } = require('../functions/lib/index.js');
  const db = getFirestore();
  const request = (uid, data) => ({ auth: { uid, token: { sub: uid, firebase: { sign_in_provider: 'custom' } } }, data });
  test('real Firestore transactions isolate partition pursuit, current notes and concurrent exact retries', async () => {
    const id = `pc06-groups-${process.pid}`;
    const session = db.doc(`sessions/${id}`);
    const now = new Date().toISOString();
    const end = new Date(Date.now() + 20 * 60_000).toISOString();
    try {
      const batch = db.batch();
      batch.set(session, { phase: 'active', currentTurn: 1, chartId: 'A', chartSelectionLocked: true,
        activeVesselIds: ['aegis', 'dione'], activeRoleIds: ['admiral', 'dione-captain'],
        turnPhase: { turn: 1, teamPhaseEndsAt: now, openAirspaceEndsAt: end,
          airspace: { state: 'lifted', tickerActive: true, pressAccess: false } } });
      batch.set(db.doc(`sessions/${id}/serverState/navigation`), { revision: 4,
        shipGalacticCoordinates: { aegis: '0000', dione: '1413' }, shipNavigationLogs: { aegis: [], dione: [] },
        pursuitGroups: { 'fleet-1': 5 }, missionExploredCoordinatesByUid: { alice: ['1413'] } });
      batch.set(db.doc(`sessions/${id}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm', 'alice', 'bob'] });
      batch.set(db.doc(`sessions/${id}/players/gm`), { uid: 'gm', sessionId: id, role: 'gm', connected: true, fleetGroupId: 'fleet-1' });
      batch.set(db.doc(`sessions/${id}/players/alice`), { uid: 'alice', sessionId: id, role: 'player', connected: true,
        fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain' });
      // The AEGIS part's seated Admiral also reads its notes.
      batch.set(db.doc(`sessions/${id}/players/bob`), { uid: 'bob', sessionId: id, role: 'player', connected: true,
        fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' });
      batch.set(db.doc(`sessions/${id}/gmInstances/bridge`), { uid: 'gm', connected: true, lastSeenAt: now });
      await batch.commit();
      const confirmation = request('gm', { sessionId: id, instanceId: 'bridge', requestId: 'partition-1', expectedNavigationRevision: 4 });
      const [first, replay] = await Promise.all([confirmFleetPartition.run(confirmation), confirmFleetPartition.run(confirmation)]);
      assert.deepEqual(first, replay);
      assert.deepEqual(first, { status: 'committed', navigationRevision: 5, groupIds: ['fleet-1', 'fleet-2'] });
      const nav = (await db.doc(`sessions/${id}/serverState/navigation`).get()).data();
      // #629: the AEGIS's part at 0000 is re-based on its own distance (0), not the Dione's at 1413 (1).
      assert.deepEqual(nav.pursuitGroups, { 'fleet-1': 6, 'fleet-2': 5 });
      assert.deepEqual(nav.missionExploredCoordinatesByUid, { alice: ['1413'] });
      assert.equal((await db.doc(`sessions/${id}/players/alice`).get()).get('fleetGroupId'), 'fleet-2');
      assert.equal((await db.doc(`sessions/${id}/playerDiscoveries/alice`).get()).get('groupId'), 'fleet-2');
      const note = request('alice', { sessionId: id, expectedGroupId: 'fleet-2', requestId: 'note-1', text: 'Dione remains here.' });
      const results = await Promise.all([sendFleetGroupMessage.run(note), sendFleetGroupMessage.run(note),
        sendFleetGroupMessage.run(request('alice', { ...note.data, requestId: 'note-2', text: 'Second distinct note.' }))]);
      assert.deepEqual(results[0], results[1]);
      const own = await readFleetGroupMessages.run(request('alice', { sessionId: id, expectedGroupId: 'fleet-2' }));
      assert.equal(own.messages.length, 2);
      assert.deepEqual(new Set(own.messages.map(message => message.id)), new Set(['note-1', 'note-2']));
      await assert.rejects(readFleetGroupMessages.run(request('gm', { sessionId: id, expectedGroupId: 'fleet-2' })), /cross fleet groups/);
      await assert.rejects(sendFleetGroupMessage.run(request('alice', { ...note.data, expectedGroupId: 'fleet-1' })), /cross fleet groups/);
      // The facilitator is never held for placement (#649, risk review 2 SF1): while split they keep the
      // notes of the group their record sits in, as on main. The seated Admiral reads the same empty notes.
      const facilitator = await readFleetGroupMessages.run(request('gm', { sessionId: id, expectedGroupId: 'fleet-1' }));
      assert.deepEqual(facilitator.messages, []);
      const other = await readFleetGroupMessages.run(request('bob', { sessionId: id, expectedGroupId: 'fleet-1' }));
      assert.deepEqual(other.messages, []);
      await db.doc(`sessions/${id}/players/alice`).update({ connected: false });
      await assert.rejects(readFleetGroupMessages.run(request('alice', { sessionId: id, expectedGroupId: 'fleet-2' })), /active session member/);
    } finally { await db.recursiveDelete(session); }
  });
  // Batch D #620 S4: the Base game fixes its only election in cycle 2, before any split, so no native run reached
  // the split-electorate decision. Here the fleet is split and the partition confirmed first; the cycle-2 election
  // then names one crewed player from outside the Dione's part, through the real callables.
  test('a split-fleet electorate naming a player outside the Dione\'s part waits for the facilitator\'s confirm', async () => {
    const id = `pc06-split-election-${process.pid}`;
    const session = db.doc(`sessions/${id}`);
    const election = db.doc(`sessions/${id}/presidentialElections/current`);
    const now = new Date().toISOString();
    try {
      const batch = db.batch();
      batch.set(session, { phase: 'active', currentTurn: 2, chartId: 'A', chartSelectionLocked: true,
        activeVesselIds: ['aegis', 'dione'], activeRoleIds: ['admiral', 'dione-captain'],
        turnPhase: { turn: 2, teamPhaseEndsAt: now, openAirspaceEndsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
          airspace: { state: 'lifted', tickerActive: true, pressAccess: false } } });
      batch.set(db.doc(`sessions/${id}/serverState/navigation`), { revision: 4,
        shipGalacticCoordinates: { aegis: '0000', dione: '1413' }, shipNavigationLogs: { aegis: [], dione: [] },
        pursuitGroups: { 'fleet-1': 5 } });
      batch.set(db.doc(`sessions/${id}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm', 'alice', 'bob'] });
      batch.set(db.doc(`sessions/${id}/players/gm`), { uid: 'gm', sessionId: id, role: 'gm', connected: true, fleetGroupId: 'fleet-1' });
      batch.set(db.doc(`sessions/${id}/players/alice`), { uid: 'alice', sessionId: id, role: 'player', connected: true,
        displayName: 'Alice', fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain' });
      batch.set(db.doc(`sessions/${id}/players/bob`), { uid: 'bob', sessionId: id, role: 'player', connected: true,
        displayName: 'Bob', fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' });
      batch.set(db.doc(`sessions/${id}/gmInstances/bridge`), { uid: 'gm', connected: true, lastSeenAt: now });
      await batch.commit();
      // The split comes first: the facilitator confirms the partition before the election.
      assert.deepEqual(await confirmFleetPartition.run(request('gm', { sessionId: id, instanceId: 'bridge',
        requestId: 'partition-1', expectedNavigationRevision: 4 })), { status: 'committed', navigationRevision: 5, groupIds: ['fleet-1', 'fleet-2'] });
      // The electorate's parts are recorded: the Dione's captain in the Dione's part, the Admiral in the AEGIS's.
      const groups = Object.fromEntries((await db.collection(`sessions/${id}/fleetGroups`).get()).docs
        .map((doc) => [doc.id, { vesselIds: doc.get('vesselIds'), memberUids: doc.get('memberUids') }]));
      const dionePart = Object.keys(groups).find((groupId) => groups[groupId].vesselIds.includes('dione'));
      const otherPart = Object.keys(groups).find((groupId) => groupId !== dionePart);
      assert.ok(dionePart && otherPart, `The fleet is split in two parts: ${JSON.stringify(groups)}`);
      assert.ok(groups[dionePart].memberUids.includes('alice') && !groups[dionePart].memberUids.includes('bob'),
        `Alice is in the Dione's part and Bob is not: ${JSON.stringify(groups)}`);
      assert.ok(groups[otherPart].memberUids.includes('bob') && groups[otherPart].vesselIds.includes('aegis'),
        `Bob is recorded in the AEGIS's part: ${JSON.stringify(groups)}`);
      assert.equal((await db.doc(`sessions/${id}/players/alice`).get()).get('fleetGroupId'), dionePart);
      assert.equal((await db.doc(`sessions/${id}/players/bob`).get()).get('fleetGroupId'), otherPart);
      const policy = { eligibleVoterUids: ['alice', 'bob'], votingSystem: 'plurality', populationWeighting: 'ship-population',
        openCycle: 2, closeCycle: 2, vicePresidentEnabled: false, campaigning: 'structured', supplyUse: 'prohibited',
        campaignInstructions: 'One short statement per candidate. No fleet supplies may be used.', tieRule: 'facilitator-choice' };
      const configure = (uid, data) => request(uid, { sessionId: id, instanceId: 'bridge', expectedRevision: 0, policy, ...data });
      // The server refuses the plain policy and fixes nothing, naming the voter from the other part.
      await assert.rejects(configurePresidentialElection.run(configure('gm', { requestId: 'election-plain' })), (error) => {
        assert.equal(error.code, 'failed-precondition');
        assert.equal(error.details?.resolutionRequired, 'split-electorate');
        assert.match(error.details?.explanation ?? '', /Bob \(AEGIS\) is in another part/);
        assert.doesNotMatch(error.details?.explanation ?? '', /Alice/);
        return true;
      });
      assert.equal((await election.get()).exists, false, 'The refused election policy fixes nothing.');
      assert.equal((await session.get()).get('presidentialElection'), undefined);
      // A crew member cannot confirm the split electorate, even with the facilitator's instance named.
      await assert.rejects(configurePresidentialElection.run(configure('bob', { requestId: 'election-bob-confirm',
        confirmSplitElectorate: true })), (error) => error.code === 'permission-denied');
      assert.equal((await election.get()).exists, false, 'A crew member\'s confirm fixes nothing.');
      // The facilitator's confirm ("Fix this electorate anyway") fixes it, with each voter's ship mapped.
      const fixed = await configurePresidentialElection.run(configure('gm', { requestId: 'election-confirmed',
        confirmSplitElectorate: true }));
      assert.equal(fixed.status, 'committed');
      assert.equal(fixed.revision, 1);
      assert.deepEqual(fixed.policy.eligibleVoterUids, ['alice', 'bob']);
      const stored = (await election.get()).data();
      assert.equal(stored?.state, 'scheduled', 'The facilitator\'s confirm fixes the split electorate.');
      assert.deepEqual(stored.policy.eligibleVoterUids, ['alice', 'bob']);
      assert.deepEqual(stored.policy.voterShipIds, { alice: 'dione', bob: 'aegis' });
      assert.equal((await session.get()).get('presidentialElection.revision'), 1);
      console.log(`#620 S4 split election evidence ${JSON.stringify({ sessionId: id, dionePart, otherPart, groups,
        refusal: 'split-electorate', crewConfirm: 'permission-denied',
        confirmed: { revision: stored.revision, voterShipIds: stored.policy.voterShipIds } })}`);
    } finally { await db.recursiveDelete(session); }
  });
}
