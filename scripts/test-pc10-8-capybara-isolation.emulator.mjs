#!/usr/bin/env node
// PC10.8 C5 #88 (P585): base and expansion Capybara isolation, played through
// ordinary authenticated commands on one local emulator run.
//
// Both vessels display as "Capybara": the base small ship `capybara-small`
// (replacement role `capybara-small-captain`) and the expansion ship
// `capybara` (`capybara-captain`, `capybara-recycler`, Macaw and Boa). A
// session selects one. This runner plays four fresh sessions:
//
//   BASE-C  control: the printed 13-player base roster, Capybara enabled, one
//           facilitator, no Press.
//   BASE    the same roster with a claimed optional Press Officer (14th
//           participant) and two additional facilitators before the start.
//           After the start: Press is toggled off and back on by the two
//           additional facilitators, and a fourth facilitator joins. The GM
//           docks the base Capybara at the AEGIS, the Executive Officer becomes
//           its Captain, moves cargo, runs its maintenance and production
//           and charges its Jump Drive; then a Wolf attack is declared.
//   EXP-C   control: the printed 20-player Capybara expansion roster, one
//           facilitator, no Press.
//   EXP     the same roster with a claimed Press (21st participant), two
//           additional facilitators, the same toggles and post-start GM. The
//           Recycler runs the expansion Capybara's maintenance; then a Wolf
//           attack is declared.
//
// Checks (C5 acceptance):
//   1. Stores, damage, jump, targeting and craft: every attempt to load the
//      other definition's ship, craft, role or private record is refused and
//      writes nothing, while the selected definition's own actions commit with
//      its own printed numbers.
//   2. Press toggles and additional GM instances: the start's Wolf maths and
//      readiness match the control roster, and the toggles and the post-start
//      GM leave every core loyalty, the core Wolf roles, the census core
//      entries, the roster and the seats unchanged.
//
// The base Captain, expansion Captain and Recycler are Firebase Web SDK
// clients (their own anonymous Auth, callables and rules-enforced reads); the
// rest are authenticated HTTP actors on the same callables.
//
// Disclosed fixture steps, and nothing else:
//   1. the local GM access grant (dev-only), for each facilitator;
//   2. setup seat claim/console open over HTTP with each account's own token
//      (scripts/pc07-authenticated-session.mjs);
//   3. the Team Phase deadline of a disposable session is moved into the past
//      before the Wing Commander opens Coordination (openCoordinationPhase in
//      scripts/pc10-3-stale-action-proof.mjs);
//   4. the admin SDK reads documents to prove a refused attempt wrote nothing.
// No session, seat, loyalty, resource or attack document is written by the
// runner. Local emulator evidence, not deployed gameplay.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-pc10-8-capybara-isolation.emulator.mjs`. Evidence JSON
// goes to PC10_8_ISOLATION_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-pc10-8-capybara-isolation.emulator.mjs';
const BASE_PLAYERS = 13;
const EXP_PLAYERS = 20;

if (await enterReconnectRow({ script, kind: 'pc10-8-capybara-isolation' })) {
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createSdkClient, emulatorEndpoints, documentState, assertNoWrite, openCoordinationPhase } =
    await import('./pc10-3-stale-action-proof.mjs');
  const { localGmAccessConfiguration, grantLocalGmAccess } = await import('./local-gm-access.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { MAINTENANCE_ORDERS } = require('../functions/lib/maintenanceOrder.js');
  const { MAINTENANCE_RULES } = require('../functions/lib/maintenance.js');
  const { SMALL_SHIP_RULES } = require('../functions/lib/smallShip.js');
  const { replacementRoleFor } = require('../functions/lib/replacementRoles.js');
  const { SHIP_DAMAGE_DECKS } = require('../functions/lib/shipDamage.js');

  const evidenceDirectory = process.env.PC10_8_ISOLATION_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-8-capybara-isolation');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = {
    kind: 'normal-authenticated-local-emulator-base-expansion-capybara-isolation',
    sourceCommit: git('rev-parse', 'HEAD'), worktreeClean: git('status', '--porcelain') === '',
    nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID, preparedScene: false,
    productionGameplay: false,
    fixtureSteps: ['local GM access grant (each facilitator)', 'setup seat claim/console open over HTTP with each account\'s own token',
      'Team Phase deadline moved into the past before the Wing Commander opens Coordination',
      'admin SDK reads to prove refused attempts wrote nothing'],
    startedAt: new Date().toISOString(), sessions: {}, starts: {}, invariants: {}, refusals: [], actions: [], reads: [],
    checks: {}, failures: [],
  };
  const record = (step, details = {}) => console.log(`[isolation] ${step}${Object.keys(details).length
    ? ` ${JSON.stringify(details).slice(0, 400)}` : ''}`);
  const writeEvidence = () => writeFile(join(evidenceDirectory, 'evidence.json'), JSON.stringify(evidence, null, 2));

  const endpoints = await emulatorEndpoints();
  const env = Object.fromEntries((await import('node:fs')).readFileSync(join(repository, '.env.emulators.local'), 'utf8')
    .trim().split('\n').map((line) => line.split('=')));
  const gmConfig = localGmAccessConfiguration('serve', { ...env, VITE_LOCAL_GM_ACCESS: '1',
    VITE_FIREBASE_PROJECT_ID: endpoints.project });
  assert.ok(gmConfig, 'Explicit demo project and isolated emulator ports required.');
  const signUp = async () => {
    const reply = await fetch(`http://127.0.0.1:${endpoints.authPort}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${endpoints.project}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    assert.equal(reply.status, 200);
    return reply.json();
  }

  const clients = [];
  const sessions = [];
  const sdkJoin = async (roleId, label) => {
    const client = await createSdkClient(endpoints, label);
    clients.push(client);
    return { client, join: async (joinCode) => {
      const joined = await client.call('joinSession', { joinCode, displayName: `SDK ${roleId}` });
      assert.ok(joined.ok, `${roleId} join: ${joined.message}`);
      return client.actor();
    } };
  }
  const pressJoin = async (joinCode) => {
    const press = await signUp();
    const reply = await fetch(`http://127.0.0.1:${endpoints.functionsPort}/${endpoints.project}/us-central1/joinSession`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${press.idToken}` },
      body: JSON.stringify({ data: { joinCode, displayName: 'Optional Press Officer' } }) });
    assert.equal(reply.status, 200, 'Press join');
    return press;
  }
  const startReceipt = async (f) => (await f.db.collection(`sessions/${f.sessionId}/secrets`).get()).docs
    .filter((doc) => doc.id.startsWith('setup-receipt-')).map((doc) => doc.get('payload'))
    .find((payload) => payload?.event === 'game-started');
  const data = async (f) => (await f.session.get()).data();

  // ---- One refused attempt: classified error, no watched document written.
  const refused = async (f, label, watched, attempt, expectMessage) => {
    const before = await documentState(f.db, watched);
    const reply = await attempt();
    const failed = 'ok' in reply ? !reply.ok : reply.status !== 200;
    const code = 'ok' in reply ? reply.code : reply.error?.status;
    const message = 'ok' in reply ? reply.message : reply.error?.message;
    assert.ok(failed, `${label} must be refused (it ${JSON.stringify(reply).slice(0, 300)}).`);
    if (expectMessage) assert.match(String(message), expectMessage, `${label}: refusal reason`);
    await assertNoWrite(f.db, before, label);
    evidence.refusals.push({ session: f.label, label, code, message, watched: watched.length, wroteNothing: true });
    record(`refused: ${label}`, { code, message });
  }
  const committed = (f, label, reply) => {
    const ok = 'ok' in reply ? reply.ok : reply.status === 200;
    assert.ok(ok, `${label}: ${'ok' in reply ? reply.message : reply.error?.message}`);
    const result = 'ok' in reply ? reply.data : reply.result;
    evidence.actions.push({ session: f.label, label, status: result?.status ?? 'committed' });
    return result;
  }

  // ---- Wolf maths and readiness at start, compared with the control roster.
  const startSummary = (receipt, session) => {
    return {
      playerCount: receipt.playerCount, wolfCount: receipt.wolfCount, wolfRule: receipt.wolfRule, mode: receipt.mode,
      rosterIds: receipt.rosterIds, eligibleRoleIds: [...receipt.eligibleRoleIds].sort(),
      selectedWolfCount: receipt.selectedWolfRoleIds.length, resultCount: receipt.resultCount,
      excludedGmCount: receipt.excludedGmCount, pressEligibility: receipt.pressEligibility,
      roleOwnedCraft: receipt.roleOwnedCraft.map((craft) => craft.id ?? craft).sort(),
      activeRoleIds: session.activeRoleIds, activeVesselIds: session.activeVesselIds,
      expansion: session.expansion, capybaraEnabled: session.capybaraEnabled,
    };
  }
  const assertSameMaths = (treatment, control, label) => {
    for (const key of ['playerCount', 'wolfCount', 'wolfRule', 'mode', 'rosterIds', 'selectedWolfCount', 'roleOwnedCraft',
      'activeRoleIds', 'activeVesselIds', 'expansion', 'capybaraEnabled']) {
      assert.deepEqual(treatment[key], control[key], `${label}: ${key} matches the control roster.`);
    }
    assert.deepEqual(treatment.eligibleRoleIds.filter((id) => id !== 'press-officer'), control.eligibleRoleIds,
      `${label}: the core Wolf pool matches the control roster.`);
    assert.equal(treatment.resultCount, control.resultCount + 1, `${label}: only the claimed Press adds one loyalty.`);
    assert.equal(control.excludedGmCount, 1);
    assert.equal(treatment.excludedGmCount, 3, `${label}: both additional facilitators are excluded from the roster.`);
  }

  // ---- Core roster state that Press and extra GMs must never change.
  const coreState = async (f) => {
    const session = await data(f);
    const players = (await f.db.collection(`sessions/${f.sessionId}/players`).get()).docs;
    const coreUids = players.filter((doc) => doc.get('role') === 'player' && typeof doc.get('assignedRoleId') === 'string' &&
      doc.get('assignedRoleId') !== 'press-officer').map((doc) => doc.id).sort();
    const loyalty = await documentState(f.db, coreUids.map((uid) => `sessions/${f.sessionId}/secrets/loyalty-${uid}`));
    const wolf = (await f.db.doc(`sessions/${f.sessionId}/secrets/wolf-assignment`).get()).data()?.payload ?? null;
    const census = (await f.db.doc(`sessions/${f.sessionId}/loyaltyCensus/current`).get()).data()?.entries ?? [];
    const seats = (await f.db.collection(`sessions/${f.sessionId}/seats`).get()).docs
      .map((doc) => ({ id: doc.id, holderUid: doc.get('holderUid'), status: doc.get('status'), label: doc.get('label') }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return {
      coreUids, roster: { activeRoleIds: session.activeRoleIds, activeVesselIds: session.activeVesselIds,
        playerCount: session.playerCount ?? null, expansion: session.expansion },
      loyalty: Object.fromEntries(Object.entries(loyalty).map(([path, value]) => [path.split('/').at(-1), value.data])),
      coreWolfRoleIds: (wolf?.roleIds ?? []).filter((id) => id !== 'press-officer').sort(),
      wolfCount: wolf?.wolfCount ?? null,
      censusCore: census.filter((entry) => coreUids.includes(entry.uid)), seats,
    };
  }
  const postStartGm = async (f, label) => {
    const extra = await signUp();
    const appOrigin = process.env.PC07_LOCAL_GM_ORIGIN ?? 'http://127.0.0.1:5174';
    await grantLocalGmAccess(gmConfig, { method: 'POST', host: new URL(appOrigin).host, origin: appOrigin,
      remoteAddress: '127.0.0.1', token: extra.idToken });
    const joinCode = (await data(f)).joinCode;
    f.ok(await f.call(extra, 'joinSession', { joinCode, displayName: label }), `${label} join`);
    const instanceId = `${f.instanceId}-late-${randomUUID().slice(0, 6)}`;
    f.ok(await f.call(extra, 'claimGmInstance', { sessionId: f.sessionId, instanceId, name: label, deviceLabel: 'C5 HTTP proof' }),
      `${label} claim`);
    return { actor: extra, instanceId };
  }
  const proveObserversOutsideRoster = async (f) => {
    const before = await coreState(f);
    assert.ok(before.coreUids.length > 0);
    const [gmA, gmB] = f.extraGms;
    const toggles = [];
    for (const [gm, pressEnabled, expectedRevision] of [[gmA, false, 0], [gmB, true, 1]]) {
      const reply = f.ok(await f.call(gm.actor, 'setPressEnabled', { sessionId: f.sessionId, instanceId: gm.instanceId,
        requestId: randomUUID(), pressEnabled, expectedRevision }), `Press ${pressEnabled ? 'on' : 'off'}`);
      assert.deepEqual(reply, { pressEnabled, revision: expectedRevision + 1 });
      toggles.push({ by: gm.instanceId, pressEnabled, revision: reply.revision });
      assert.deepEqual(await coreState(f), before, `Press ${pressEnabled ? 'on' : 'off'} left the core roster unchanged.`);
    }
    const late = await postStartGm(f, 'Late facilitator');
    const after = await coreState(f);
    assert.deepEqual(after, before, 'A post-start facilitator left the core roster unchanged.');
    const lateWolfAudience = (await f.db.doc(`sessions/${f.sessionId}/secrets/wolf-assignment`).get()).get('visibleToUids') ?? [];
    evidence.invariants[f.label] = { toggles, lateGmInstance: late.instanceId, lateGmInWolfAudience: lateWolfAudience.includes(late.actor.localId),
      coreHolders: before.coreUids.length, coreWolfRoleCount: before.coreWolfRoleIds.length, censusCoreEntries: before.censusCore.length,
      seats: before.seats.length, unchanged: true };
    record(`${f.label}: Press off/on and a post-start GM left the core roster unchanged`, evidence.invariants[f.label]);
    return late;
  }

  // ---- Session setup.
  const control = async (label, playerCount, expansion) => {
    const f = await createPc07AuthenticatedSession(`C5 ${label}`, playerCount, { expansion, capybaraEnabled: true, keepAlive: true });
    f.label = label;
    sessions.push(f);
    const summary = startSummary(await startReceipt(f), await data(f));
    evidence.starts[label] = summary;
    evidence.sessions[label] = f.sessionId;
    record(`${label} started`, { wolfCount: summary.wolfCount, eligible: summary.eligibleRoleIds.length });
    await f.stopHeartbeats();
    return summary;
  }
  const treatment = async (label, playerCount, expansion, sdkRoles) => {
    const joins = {};
    const sdk = {};
    for (const roleId of sdkRoles) {
      const { client, join } = await sdkJoin(roleId, `${label}-${roleId}`);
      joins[roleId] = join;
      sdk[roleId] = client;
    }
    const f = await createPc07AuthenticatedSession(`C5 ${label}`, playerCount, { expansion, capybaraEnabled: true,
      keepAlive: true, additionalGmCount: 2, joinPressPlayer: pressJoin, joinBrowserPlayers: joins });
    f.label = label;
    f.sdk = sdk;
    sessions.push(f);
    evidence.sessions[label] = f.sessionId;
    const summary = startSummary(await startReceipt(f), await data(f));
    evidence.starts[label] = summary;
    assert.equal(summary.pressEligibility.claimed, true, `${label}: the optional Press is claimed at the start.`);
    record(`${label} started`, { wolfCount: summary.wolfCount, eligible: summary.eligibleRoleIds.length });
    return f;
  }
  const gmWriteGrant = async (f, shipId) => {
    const lease = (await f.db.doc(`sessions/${f.sessionId}/gmInstances/${f.instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    return f.call(f.gm, 'setGmShipConsoleWriteGrant', { sessionId: f.sessionId, instanceId: f.instanceId, shipId, enabled: true,
      claimedAt });
  }
  const readPath = async (client, path) => {
    const listener = client.listen(path);
    try { return await listener.rendered(); } finally { listener.close(); }
  }
  const declareAttack = async (f, turn) => {
    const windowRef = f.db.doc(`sessions/${f.sessionId}/wolfAttackWindow/current`);
    const prepRef = f.db.doc(`sessions/${f.sessionId}/wolfAttackPreparation/current`);
    const gm = (data) => ({ sessionId: f.sessionId, instanceId: f.instanceId, requestId: randomUUID(), ...data });
    f.ok(await f.call(f.gm, 'setWolfAttackWindow', gm({ expectedRevision: (await windowRef.get()).data()?.revision ?? 0, status: 'due' })),
      'attack window due');
    const staged = f.ok(await f.call(f.gm, 'stageWolfAttackPreparation', gm({ expectedRevision: (await prepRef.get()).data()?.revision ?? 0,
      turn, shipIds: [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' })), 'stage attack');
    f.ok(await f.call(f.gm, 'declareWolfAttack', gm({ expectedRevision: staged.revision })), 'declare attack');
    // The declared ring is fixed in the attack's calculation receipt (#594).
    const stateRef = f.db.doc(`sessions/${f.sessionId}/wolfAttackState/current`);
    const deadline = Date.now() + 30_000;
    let state;
    for (;;) {
      state = (await stateRef.get()).data();
      const receipt = state?.calculationReceipt;
      const ring = receipt?.targeting?.ring ?? receipt?.targetRing;
      if (Array.isArray(ring)) return { state, ring, source: 'calculationReceipt' };
      if (Date.now() > deadline) return { state, ring: null, source: null };
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  const assertAttackTargets = (f, label, attack, expectCapybara) => {
    const { state, ring, source } = attack;
    const group = state?.targetGroupVesselIds ?? [];
    evidence[label] = { status: state?.status ?? null, step: state?.currentStep ?? null, ring, ringSource: source,
      targetGroupVesselIds: group };
    assert.ok(Array.isArray(ring), `${label}: the declared attack records its target ring.`);
    for (const targets of [ring, group]) {
      assert.equal(targets.includes('capybara'), expectCapybara, `${label}: the expansion Capybara is ${expectCapybara ? '' : 'not '}a target.`);
      assert.ok(!targets.includes('capybara-small'), `${label}: the base small-ship Capybara is never a fleet target.`);
    }
    record(`${label} targets`, evidence[label]);
  }

  try {
    // ================= Starts: control and treatment rosters =================
    const baseControl = await control('BASE-C', BASE_PLAYERS, 'base');
    const base = await treatment('BASE', BASE_PLAYERS, 'base', ['executive-officer']);
    assertSameMaths(evidence.starts.BASE, baseControl, 'BASE');
    assert.equal(evidence.starts.BASE.wolfCount, 1, 'A claimed Press does not lift a 13-player base table to two Wolves.');
    assert.equal(evidence.starts.BASE.wolfRule, 'one-wolf-at-8-13');
    const expControl = await control('EXP-C', EXP_PLAYERS, 'capybara');
    const exp = await treatment('EXP', EXP_PLAYERS, 'capybara', ['capybara-captain', 'capybara-recycler']);
    assertSameMaths(evidence.starts.EXP, expControl, 'EXP');
    assert.equal(evidence.starts.EXP.wolfCount, 2);
    // Both definitions display as "Capybara"; each session loaded only its own.
    assert.ok(!baseControl.activeVesselIds.includes('capybara') && !baseControl.activeRoleIds.some((id) => id.startsWith('capybara')),
      'The base roster loads no expansion Capybara vessel or role.');
    assert.ok(expControl.activeVesselIds.includes('capybara') && expControl.activeRoleIds.includes('capybara-recycler'));
    assert.ok(!expControl.roleOwnedCraft.some((id) => id === 'capybara-small'));
    assert.ok(['macaw', 'boa'].every((id) => expControl.roleOwnedCraft.includes(id)), 'Expansion craft belong to the expansion roster.');
    assert.ok(!baseControl.roleOwnedCraft.some((id) => ['macaw', 'boa'].includes(id)), 'Base roster owns no expansion craft.');
    const expCaptainSeat = (await exp.db.doc(`sessions/${exp.sessionId}/seats/capybara-captain`).get()).data();
    evidence.displayNames = { baseSmallShip: SMALL_SHIP_RULES['capybara-small'].name,
      baseReplacementRole: replacementRoleFor('capybara-small-captain').name,
      expansionCaptainSeat: expCaptainSeat.label };
    assert.equal(evidence.displayNames.baseSmallShip, 'Capybara');
    assert.match(evidence.displayNames.expansionCaptainSeat, /Capybara Captain$/);
    evidence.checks.startMathsMatchControlRosters = true;
    record('start maths match the control rosters', evidence.displayNames);

    // ================= Press toggles and extra GMs (both definitions) =================
    await proveObserversOutsideRoster(base);
    await proveObserversOutsideRoster(exp);
    evidence.checks.pressTogglesAndExtraGmsLeaveRosterUnchanged = true;

    // ================= BASE: the base Capybara and the expansion ship it must not load =================
    {
      const f = base;
      const S = `sessions/${f.sessionId}`;
      const captain = f.sdk['executive-officer'];
      const gmCall = (name, payload) => f.call(f.gm, name, { sessionId: f.sessionId, instanceId: f.instanceId,
        requestId: randomUUID(), ...payload });
      await refused(f, 'BASE: GM adjusts the expansion Capybara Scrap', [S], () => gmCall('adjustShipResource',
        { shipId: 'capybara', resourceId: 'scrap', delta: 1, expectedRevision: 0 }), /not active/i);
      await refused(f, 'BASE: GM selects the expansion Capybara for write access',
        [S, `sessions/${f.sessionId}/gmInstances/${f.instanceId}/private/shipConsoleWriteGrant`], () => gmWriteGrant(f, 'capybara'));
      await refused(f, 'BASE: GM damages the expansion Capybara', [S], () => gmCall('addShipDamage',
        { shipId: 'capybara', expectedRevision: 0 }), /not active/i);
      await openCoordinationPhase(f);
      f.ok(await gmCall('setSmallShipDocking', { smallShipId: 'capybara-small', hostShipId: 'aegis', docked: true, expectedRevision: 0 }),
        'dock the base Capybara');
      // The ordinary replacement: the Executive Officer becomes the base Capybara Captain.
      const eligibility = f.ok(await gmCall('setReplacementEligibility', { targetUid: captain.uid, reason: 'removed', expectedRevision: 0,
        expectedSetupRevision: (await data(f)).setupRevision }), 'eligibility');
      f.ok(await gmCall('assignReplacementRole', { targetUid: captain.uid, replacementRoleId: 'capybara-small-captain',
        expectedRevision: eligibility.revision, expectedSetupRevision: eligibility.setupRevision }), 'base Captain');
      committed(f, 'base Captain clears its core console', await captain.call('refreshPresence', { sessionId: f.sessionId, activeConsoleRoleId: null }));
      const docked = await data(f);
      assert.equal(docked.smallShipStates['capybara-small'].hostShipId, 'aegis');
      assert.ok(!docked.activeVesselIds.includes('capybara') && !docked.activeVesselIds.includes('capybara-small'),
        'The docked base Capybara never enters the core fleet.');
      assert.ok(!Object.hasOwn(docked.shipResources, 'capybara'), 'No expansion Capybara store exists in the base session.');

      // Stores: the base Captain moves cargo through the base Capybara ledger.
      const aegisFoodBefore = docked.shipResources.aegis.food;
      const cargo = committed(f, 'BASE: Captain loads 1 food into the base Capybara', await captain.call('transferBaseCapybaraCargo', {
        sessionId: f.sessionId, requestId: randomUUID(), expectedCycle: docked.currentTurn,
        expectedRevision: docked.baseCapybaraCargo?.revision ?? 0, expectedHostShipId: 'aegis',
        expectedDockingRevision: docked.smallShipStates['capybara-small'].dockingRevision,
        resourceId: 'food', direction: 'load', amount: 1 }));
      const afterCargo = await data(f);
      assert.equal(afterCargo.shipResources.aegis.food, aegisFoodBefore - 1);
      assert.ok(!Object.hasOwn(afterCargo.shipResources, 'capybara'));
      evidence.baseCargo = { status: cargo?.status ?? null, aegisFood: [aegisFoodBefore, afterCargo.shipResources.aegis.food],
        baseCapybaraCargo: afterCargo.baseCapybaraCargo ?? null };

      // The expansion ship, its craft and its private record are not loadable here.
      await refused(f, 'BASE: GM jumps the expansion Capybara', [S, `${S}/serverState/navigation`], () => gmCall('jumpShip',
        { shipId: 'capybara', destination: '5143', expectedRevision: 0 }), /not active/i);
      await refused(f, 'BASE: base Captain operates the expansion Capybara maintenance', [S], () => captain.call('runMaintenance', {
        sessionId: f.sessionId, shipId: 'capybara', action: 'begin', expectedRevision: 0, requestId: randomUUID() }));
      const inbox = await readPath(captain, `${S}/permissionedDismantlingInboxes/capybara`);
      assert.equal(inbox.denied, 'permission-denied', 'The base Captain cannot read the expansion Capybara Scrap inbox.');
      evidence.reads.push({ session: 'BASE', reader: 'capybara-small-captain', path: 'permissionedDismantlingInboxes/capybara',
        result: 'denied' });
      // The member's ordinary session projection (players cannot read the session root).
      const member = committed(f, 'BASE: base Captain reads its member session', await captain.call('getCurrentMemberSession',
        { sessionId: f.sessionId }));
      const view = member?.session ?? member;
      evidence.baseMemberViewKeys = Object.keys(member ?? {}).sort();
      assert.ok(Array.isArray(view?.activeVesselIds) && !view.activeVesselIds.includes('capybara'),
        'The base Captain\'s projection carries no expansion Capybara.');
      assert.ok(!Object.hasOwn(view.shipResources ?? {}, 'capybara'));
      assert.ok(Object.hasOwn(view.smallShipStates ?? {}, 'capybara-small'), 'The base Captain sees its own admitted base Capybara.');
      evidence.reads.push({ session: 'BASE', reader: 'capybara-small-captain', path: 'getCurrentMemberSession',
        result: 'own base Capybara only', activeVesselIds: view.activeVesselIds });

      // Next cycle: the base Captain's own maintenance, production and Jump Drive charge.
      f.ok(await gmCall('setWolfAttackWindow', { expectedRevision: 0, status: 'deferred' }), 'defer cycle 1 attack');
      f.ok(await gmCall('advanceTurn', { expectedTurn: 1, overridePhaseTimer: true }), 'advance to cycle 2');
      const held = (await data(f)).turnPhase.timerPause;
      f.ok(await f.call(f.byRole('admiral'), 'clearTurnAdvanceInterstitial', { sessionId: f.sessionId, expectedCycle: 2,
        expectedPausedAt: held.pausedAt, requestId: randomUUID() }), 'clear cycle 2 briefing');
      await refused(f, 'BASE: base Captain runs expansion Capybara maintenance in its Team Phase', [S], () => captain.call('runMaintenance', {
        sessionId: f.sessionId, shipId: 'capybara', action: 'begin', expectedRevision: 0, requestId: randomUUID() }));
      const hostBefore = { ...(await data(f)).shipResources.aegis };
      let revision = (await data(f)).smallShipStates['capybara-small'].cycle.revision;
      const steps = [];
      // Level-2 rations (bonus 12) add at most 1 unrest, so the riot roll (1-6) never skips charging.
      for (const [action, extra] of [['begin', {}], ['rations', { foodLevel: 2, waterLevel: 2 }], ['unrest', {}], ['riot', {}],
        ['reactor', { consoles: ['jump-drive', 'hydroponics'] }], ['production', { productionConsoleId: 'hydroponics' }], ['end', {}]]) {
        const result = committed(f, `BASE: base Capybara maintenance ${action}`, await captain.call('runSmallShipMaintenance', {
          sessionId: f.sessionId, smallShipId: 'capybara-small', action, requestId: randomUUID(), expectedRevision: revision, ...extra }));
        revision = result.cycle.revision;
        steps.push({ action, result: Object.values(result.cycle.results ?? {}).at(-1) ?? null });
      }
      const hostAfter = (await data(f)).shipResources.aegis;
      const rule = SMALL_SHIP_RULES['capybara-small'];
      assert.equal(hostAfter.food, hostBefore.food - rule.food[2] + 4, 'Base Capybara rations and Hydroponics use its own printed rules.');
      assert.equal(hostAfter.water, hostBefore.water - rule.water[2] - 1);
      assert.ok(!Object.hasOwn((await data(f)).shipResources, 'capybara'));
      evidence.baseMaintenance = { steps, hostFood: [hostBefore.food, hostAfter.food], hostWater: [hostBefore.water, hostAfter.water] };
      await openCoordinationPhase(f);
      const workspace = committed(f, 'BASE: base Captain reads its Jump Drive', await captain.call('getSmallShipJumpWorkspace', {
        sessionId: f.sessionId, smallShipId: 'capybara-small' }));
      assert.equal(workspace.charged, true);
      // The Captain holds the charge from its own cycle. The table has no known destination yet (no
      // scouting has happened), so the jump's own 1/1/2 fuel price is not exercised here; see the handback.
      assert.equal(workspace.cycleTurn, 2);
      assert.deepEqual(workspace.cycleCharges, ['jump-drive']);
      evidence.baseJumpWorkspace = { charged: workspace.charged, cycleCharges: workspace.cycleCharges,
        currentCoordinate: workspace.currentCoordinate, hostFuel: workspace.hostFuel, knownDestinations: workspace.knownDestinations };
      // Targeting: the declared attack's ring holds only the core fleet.
      assertAttackTargets(f, 'baseAttack', await declareAttack(f, 2), false);
      record('BASE complete');
    }

    // ================= EXP: the expansion Capybara and the base craft it must not load =================
    {
      const f = exp;
      const S = `sessions/${f.sessionId}`;
      const captain = f.sdk['capybara-captain'];
      const recycler = f.sdk['capybara-recycler'];
      const gmCall = (name, payload) => f.call(f.gm, name, { sessionId: f.sessionId, instanceId: f.instanceId,
        requestId: randomUUID(), ...payload });
      // Stores and damage: the Recycler runs the expansion Capybara's own maintenance.
      const before = (await data(f)).shipResources.capybara;
      let revision = (await data(f)).maintenanceCycles?.capybara?.revision ?? 0;
      for (const action of ['begin', ...MAINTENANCE_ORDERS.capybara, 'end']) {
        const extra = {};
        if (action === 'rations') {
          const stock = (await data(f)).shipResources.capybara;
          const rule = MAINTENANCE_RULES.capybara;
          const level = [2, 1, 0].find((value) => stock.food >= rule.food[value] && stock.water >= rule.water[value]);
          Object.assign(extra, { foodLevel: level, waterLevel: level });
        }
        if (action === 'reactor') extra.consoles = ['jump-drive'];
        if (action === 'bays') extra.refuels = {};
        const result = committed(f, `EXP: Capybara maintenance ${action}`, await recycler.call('runMaintenance', {
          sessionId: f.sessionId, shipId: 'capybara', action, expectedRevision: revision, requestId: randomUUID(), ...extra }));
        revision = result.cycle.revision;
      }
      const after = await data(f);
      assert.equal(after.maintenanceCycles.capybara.turn, 1);
      assert.deepEqual(after.smallShipStates ?? {}, {}, 'No base Capybara state exists in the expansion session.');
      evidence.expMaintenance = { capybaraBefore: before, capybaraAfter: after.shipResources.capybara,
        charges: after.maintenanceCycles.capybara.charges };
      // Damage: the GM's damage draw uses the expansion Capybara's own deck.
      committed(f, 'EXP: GM selects the expansion Capybara for write access', await gmWriteGrant(f, 'capybara'));
      const damageBefore = (await data(f)).shipDamage?.capybara?.damagedSystemIds ?? [];
      committed(f, 'EXP: GM damages the expansion Capybara', await gmCall('addShipDamage', { shipId: 'capybara',
        expectedRevision: (await data(f)).vesselActionRevisions?.capybara ?? 0 }));
      const damageAfter = (await data(f)).shipDamage.capybara.damagedSystemIds;
      const deck = SHIP_DAMAGE_DECKS.capybara.map((card) => card.systemId ?? card.id);
      const drawn = damageAfter.filter((id) => !damageBefore.includes(id));
      assert.ok(drawn.length >= 1 && drawn.every((id) => deck.includes(id)), 'The damage drawn is from the expansion Capybara deck.');
      evidence.expDamage = { before: damageBefore, after: damageAfter, drawn };
      await refused(f, 'EXP: Captain runs base Capybara maintenance', [S], () => captain.call('runSmallShipMaintenance', {
        sessionId: f.sessionId, smallShipId: 'capybara-small', action: 'begin', requestId: randomUUID(), expectedRevision: 0 }));

      await openCoordinationPhase(f);
      // The base small ship, its replacement role and its cargo/jump commands are not loadable here.
      await refused(f, 'EXP: GM docks the base Capybara', [S], () => gmCall('setSmallShipDocking', {
        smallShipId: 'capybara-small', hostShipId: 'aegis', docked: true, expectedRevision: 0 }),
      /Base Capybara is unavailable when the expansion Capybara is selected/);
      const target = f.byRole('shepherd-scientist');
      const eligibility = f.ok(await gmCall('setReplacementEligibility', { targetUid: target.localId, reason: 'removed',
        expectedRevision: 0, expectedSetupRevision: (await data(f)).setupRevision }), 'eligibility');
      await refused(f, 'EXP: GM assigns the base Capybara Captain replacement', [S, `${S}/players/${target.localId}`,
        `${S}/replacementEligibility/${target.localId}`], () => gmCall('assignReplacementRole', { targetUid: target.localId,
        replacementRoleId: 'capybara-small-captain', expectedRevision: eligibility.revision,
        expectedSetupRevision: eligibility.setupRevision }));
      const current = await data(f);
      await refused(f, 'EXP: Captain moves base Capybara cargo', [S], () => captain.call('transferBaseCapybaraCargo', {
        sessionId: f.sessionId, requestId: randomUUID(), expectedCycle: current.currentTurn, expectedRevision: 0,
        expectedHostShipId: 'aegis', expectedDockingRevision: 1, resourceId: 'food', direction: 'load', amount: 1 }));
      await refused(f, 'EXP: Captain jumps the base Capybara', [S, `${S}/serverState/navigation`], () => captain.call('jumpSmallShip', {
        sessionId: f.sessionId, smallShipId: 'capybara-small', hostShipId: 'aegis', destination: '5143', expectedOrigin: '0000',
        requestId: randomUUID(), expectedMovementRevision: 0, expectedDockingRevision: 1, expectedCycleRevision: 0 }));
      // Entitled/denied read pair on the expansion Capybara's private Scrap inbox.
      const entitled = await readPath(recycler, `${S}/permissionedDismantlingInboxes/capybara`);
      assert.equal(entitled.denied, null, 'The expansion Recycler reads its own Scrap inbox.');
      evidence.reads.push({ session: 'EXP', reader: 'capybara-recycler', path: 'permissionedDismantlingInboxes/capybara',
        result: 'allowed' });
      // Targeting: the declared attack's ring holds the expansion Capybara, not the base craft.
      assertAttackTargets(f, 'expAttack', await declareAttack(f, 1), true);
      record('EXP complete');
    }
    evidence.checks.crossDefinitionAttemptsRefusedWithoutWrites = true;
    evidence.checks.ownDefinitionActionsCommit = true;
    evidence.result = 'passed';
    record('run complete', evidence.checks);
  } catch (error) {
    evidence.result = 'failed';
    evidence.failures.push({ message: String(error?.stack ?? error).slice(0, 4000), at: new Date().toISOString() });
    console.error(error);
    process.exitCode = 1;
  } finally {
    evidence.finishedAt = new Date().toISOString();
    try { await writeEvidence(); } catch (error) { console.error(error); }
    console.log(`[isolation] evidence: ${join(evidenceDirectory, 'evidence.json')}`);
    for (const f of sessions) { try { await f.stopHeartbeats(); } catch { /* best effort */ } }
    for (const client of clients) { try { await client.close(); } catch { /* closed */ } }
  }
}
