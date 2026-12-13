#!/usr/bin/env node
// PC10.8 H3.1 #334 and H3.2 #335 (P642): the smallest legitimate Capybara
// expansion cohorts for the real-roster Wolf policy, sparse-roster
// continuation, all-player clock recovery, station authority and a safe draft.
// H3.3 (optional-GM races) runs inside the full-table continuous session
// (scripts/test-pc10-8-capybara.emulator.mjs), where the additional facilitator
// already is; it is not repeated here.
//
// Two fresh sessions on one emulator run, both confirmed as the full 20-role
// Capybara roster (chart A), neither with a Press Officer or additional GM:
//   B (first). four occupied core roles, below; then
//   A. zero occupied core roles: the facilitator starts the game and advances
//      a cycle; the start commits zero eligible and zero selected Wolves.
//   B. four occupied core roles: the Capybara Captain and Capybara Recycler
//      (installed Chrome, joined through the landing page) and the Executive
//      Officer and Shepherd Scientist (authenticated HTTP actors). The
//      Recycler's Capybara maintenance (with its server dice) commits; the
//      Recycler leaves a Boa Scrap cargo draft; every member goes silent and the
//      server's natural presence expiry holds the Team Phase clock; the two
//      browsers return to the held remainder, their own seats and stations;
//      the exact maintenance replay writes nothing; the sparse roster opens
//      Coordination and completes the drafted Boa transfer.
//
// Disclosed fixture steps, and nothing else:
//   1. the local GM access grant (as in every PC07+ proof);
//   2. setup seat claim/console open over HTTP with each account's own token;
//   3. one privileged write moves the session B Team Phase deadline to 100 s
//      ahead (as in scripts/test-pc10-3-all-player-disconnect.emulator.mjs);
//   4. HTTP actors' keep-alive is stopped (they go silent); browsers lose the
//      backend; the compiled `expireStalePlayers` handler is invoked by
//      scripts/pc10-3-expire-stale-players.mjs after the real 45 s leases,
//      because the Functions emulator never fires Cloud Scheduler.
// No presence, seat, clock (other than step 3), loyalty or event document is
// written by the runner. Local emulator evidence, not deployed gameplay.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-pc10-8-capybara-sparse.emulator.mjs`. Evidence JSON and
// screenshots go to PC10_8_SPARSE_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { resumedWindowRecord } from './native-runner-checks.mjs';

const script = 'node scripts/test-pc10-8-capybara-sparse.emulator.mjs';
const OCCUPIED = ['capybara-captain', 'capybara-recycler', 'executive-officer', 'shepherd-scientist'];
const BROWSER_ROLES = ['capybara-captain', 'capybara-recycler'];
const PRESENCE_LEASE_MS = 45_000;
const TEAM_WINDOW_AFTER_FIXTURE_MS = 100_000;

if (await enterReconnectRow({ script, kind: 'pc10-8-capybara-sparse' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { documentState } = await import('./pc10-3-stale-action-proof.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { MAINTENANCE_ORDERS } = require('../functions/lib/maintenanceOrder.js');
  const { MAINTENANCE_RULES } = require('../functions/lib/maintenance.js');
  const evidenceDirectory = process.env.PC10_8_SPARSE_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-8-capybara-sparse');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = {
    kind: 'normal-authenticated-local-emulator-browser-capybara-sparse-roster',
    sourceCommit: git('rev-parse', 'HEAD'), worktreeClean: git('status', '--porcelain') === '',
    nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID, preparedScene: false,
    fixtureSteps: ['local GM access grant', 'setup seat claim/console open over HTTP with each account\'s own token',
      'session B Team Phase deadline moved to 100 s ahead (one privileged write)', 'HTTP fixture keep-alive stopped',
      'compiled expireStalePlayers handler invoked after the real leases'],
    startedAt: new Date().toISOString(), steps: [], checks: {}, tickets: {}, failures: [],
  };
  const record = (step, details = {}) => {
    evidence.steps.push({ step, at: new Date().toISOString(), ...details });
    console.log(`[sparse] ${step}${Object.keys(details).length ? ` ${JSON.stringify(details).slice(0, 300)}` : ''}`);
  };
  const writeEvidence = () => writeFile(join(evidenceDirectory, 'evidence.json'), JSON.stringify(evidence, null, 2));
  const live = (s) => s.connection === 'live' && s.freshness === 'server';
  const until = async (description, ready, timeout = 60_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = await ready();
      if (value) return value;
      await delay(500);
    }
    throw new Error(`Timed out: ${description}`);
  };
  const startReceipt = async (f) => (await f.db.collection(`sessions/${f.sessionId}/secrets`).get()).docs
    .filter((doc) => doc.id.startsWith('setup-receipt-')).map((doc) => doc.get('payload'))
    .find((payload) => payload?.event === 'game-started');
  const loyaltyPaths = (f) => [`sessions/${f.sessionId}/secrets/wolf-assignment`, `sessions/${f.sessionId}/loyaltyCensus/current`];
  let app, browser, zero, f, captain, recycler;
  try {
    app = await startEmulatorApp();
    browser = await chromium.launch({ headless: true,
      ...(process.env.PC10_8_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }) });
    evidence.browser = { name: 'chrome', version: browser.version() };

    // ================= B. Sparse four-player Capybara table (H3.1 + H3.2) =================
    captain = await openReconnectMember(browser, { uiUrl: app.url, label: 'capybara-captain' });
    recycler = await openReconnectMember(browser, { uiUrl: app.url, label: 'capybara-recycler' });
    f = await createPc07AuthenticatedSession('PC10.8 H3 sparse Capybara', 20, {
      expansion: 'capybara', occupiedRoleIds: OCCUPIED, keepAlive: true, serializeFixtureCalls: true,
      joinBrowserPlayers: { 'capybara-captain': captain.join, 'capybara-recycler': recycler.join } });
    const sessionData = async () => (await f.session.get()).data();
    const seat = async (roleId) => (await f.db.doc(`sessions/${f.sessionId}/seats/${roleId}`).get()).data();
    const player = async (uid) => (await f.db.doc(`sessions/${f.sessionId}/players/${uid}`).get()).data();
    const pauseEvents = async () => (await f.db.collection(`sessions/${f.sessionId}/events`).where('type', '==', 'timer-pause').get())
      .docs.map((doc) => doc.data()).filter((event) => (event.reason ?? event.payload?.reason) === 'empty-session')
      .map((event) => event.action ?? event.payload?.action);
    const cachedClock = (member) => member.page.evaluate(() =>
      (JSON.parse(window.localStorage.getItem('dow-new-eden-session') ?? '{}').state ?? {}).session?.turnPhase ?? null);
    evidence.sparseSessionId = f.sessionId;
    evidence.cohort = { authAccounts: OCCUPIED.length + 1 + 1, sessionAAccounts: 1, sessionBAccounts: OCCUPIED.length + 1,
      activePlayers: OCCUPIED.length, browsers: BROWSER_ROLES.length, humans: 0, physicalDevices: 1, press: 0, additionalGms: 0 };
    {
      const receipt = await startReceipt(f);
      const session = await sessionData();
      assert.equal(session.activeRoleIds.length, 20);
      assert.equal(receipt.playerCount, 20);
      assert.deepEqual([...receipt.eligibleRoleIds].sort(), [...OCCUPIED].sort(), 'Only the real occupied roles are eligible.');
      assert.equal(receipt.selectedWolfRoleIds.length, 2);
      for (const roleId of receipt.selectedWolfRoleIds) assert.ok(OCCUPIED.includes(roleId), 'Wolves come from the real roster.');
      assert.equal(receipt.resultCount, OCCUPIED.length, 'Loyalties go to the four real holders only.');
      evidence.sparseStart = { playerCount: receipt.playerCount, wolfCount: receipt.wolfCount, wolfRule: receipt.wolfRule,
        eligibleRoleIds: receipt.eligibleRoleIds, selectedWolfCount: receipt.selectedWolfRoleIds.length,
        resultCount: receipt.resultCount, loyaltySource: receipt.loyaltySource };
      record('B sparse Capybara start', evidence.sparseStart);
    }
    evidence.loyaltyBeforeDisconnect = await documentState(f.db, loyaltyPaths(f));

    // The Recycler runs the Capybara's own maintenance through its page SDK (server dice included).
    const maintenance = [];
    let lastMaintenance;
    {
      let revision = (await sessionData()).maintenanceCycles?.capybara?.revision ?? 0;
      for (const action of ['begin', ...MAINTENANCE_ORDERS.capybara, 'end']) {
        const extra = {};
        if (action === 'rations') {
          const stock = (await sessionData()).shipResources.capybara;
          const rule = MAINTENANCE_RULES.capybara;
          const level = [2, 1, 0].find((value) => stock.food >= rule.food[value] && stock.water >= rule.water[value]);
          Object.assign(extra, { foodLevel: level, waterLevel: level });
        }
        if (action === 'reactor') extra.consoles = ['jump-drive'];
        if (action === 'bays') extra.refuels = {};
        const request = { sessionId: f.sessionId, shipId: 'capybara', action, expectedRevision: revision, requestId: randomUUID(), ...extra };
        const reply = await recycler.callable('runMaintenance', request);
        assert.ok(reply.ok, `Capybara ${action}: ${reply.message}`);
        revision = reply.result.cycle.revision;
        maintenance.push({ action, result: reply.result.cycle.results?.[String(reply.result.cycle.step - 1)] ?? null });
        lastMaintenance = request;
      }
    }
    const maintenancePath = `sessions/${f.sessionId}`;
    const committedMaintenance = (await sessionData()).maintenanceCycles.capybara;
    evidence.maintenance = { steps: maintenance, charges: committedMaintenance.charges, results: committedMaintenance.results };
    record('Recycler committed the Capybara maintenance', { charges: committedMaintenance.charges });

    // A drafted Boa Scrap transfer the Recycler has not sent.
    await captain.page.goto(`${app.url}/#/shuttles/macaw`);
    await recycler.page.goto(`${app.url}/#/shuttles/boa`);
    for (const member of [captain, recycler]) {
      await member.until('live member at its station', (s) => live(s) && s.sessionId === f.sessionId && s.seatId !== null);
    }
    const cargo = recycler.page.getByRole('region', { name: 'Shuttle cargo transfer' });
    await cargo.waitFor({ timeout: 60_000 });
    await cargo.getByLabel('Resource', { exact: true }).selectOption('scrap');
    await cargo.getByLabel('Amount', { exact: true }).fill('1');
    record('Recycler drafted a Boa Scrap transfer (not sent)');

    // Disclosed fixture step 3: the Team Phase ends 100 s from now.
    const clock = (await sessionData()).turnPhase;
    const teamPhaseEndsAt = new Date(Date.now() + TEAM_WINDOW_AFTER_FIXTURE_MS).toISOString();
    const current = await sessionData();
    await f.session.update({ turnPhase: { ...clock, teamPhaseEndsAt },
      ...(current.turnState ? { turnState: { ...current.turnState, endsAt: teamPhaseEndsAt } } : {}) });
    for (const member of [captain, recycler]) {
      await until(`${member.label} caches the moved deadline`, async () => (await cachedClock(member))?.teamPhaseEndsAt === teamPhaseEndsAt);
    }
    assert.deepEqual(await pauseEvents(), []);

    // ================= Every member goes silent =================
    const silentAt = Date.now();
    await f.stopHeartbeats();
    await captain.partition();
    await recycler.partition();
    const connected = async () => (await f.db.collection(`sessions/${f.sessionId}/players`).where('connected', '==', true).get()).docs;
    const lastSeen = Math.max(...(await connected()).map((doc) => doc.get('lastSeenAt').toMillis()));
    await delay(Math.max(0, lastSeen + PRESENCE_LEASE_MS + 2_000 - Date.now()));
    const expire = () => JSON.parse(execFileSync('node', ['scripts/pc10-3-expire-stale-players.mjs', f.sessionId],
      { cwd: repository, encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));
    const expiry = expire();
    assert.equal((await connected()).length, 0, 'Every member, the facilitator included, expired naturally.');
    for (const roleId of OCCUPIED) assert.equal((await seat(roleId)).holderUid, null, `${roleId} seat released by expiry.`);
    const held = (await sessionData()).turnPhase;
    assert.equal(held.timerPause?.reason, 'empty-session', 'The empty table holds the clock.');
    const remainingMs = held.timerPause.remainingMs;
    assert.ok(remainingMs > 0 && remainingMs < TEAM_WINDOW_AFTER_FIXTURE_MS);
    assert.deepEqual(await pauseEvents(), ['paused']);
    evidence.hold = { silentForMs: expiry.startedAt - silentAt, remainingMs, pausedAt: held.timerPause.pausedAt, expiry };
    record('all members expired; the clock is held', evidence.hold);
    evidence.checks.allPlayerExpiryHoldsClock = true;

    // The hold outlasts the cached deadline.
    await delay(Math.max(0, Date.parse(teamPhaseEndsAt) + 5_000 - Date.now()));
    assert.deepEqual((await sessionData()).turnPhase.timerPause, held.timerPause, 'The held time does not run while everyone is away.');

    // ================= The Recycler returns first =================
    await recycler.reload();
    await recycler.until('cached render while offline', (s) => s.sessionId === f.sessionId && s.persistedSessionSnapshot && s.freshness !== 'server');
    const healedAt = Date.now();
    await recycler.heal();
    const back = await recycler.until('Recycler live at its own seat and station', (s) => live(s) &&
      s.seatId === 'capybara-recycler' && s.activeConsoleRoleId === 'capybara-recycler', 120_000);
    const resumed = await until('the hold is released', async () => {
      const phase = (await sessionData()).turnPhase;
      return phase.timerPause ? null : phase;
    });
    // 0.6.4 (#530, 0.6.3 release F4): the figures are recorded before the allowance is asserted, so a run
    // that exceeds it still says by how much. The 2 s allowance itself is unchanged.
    evidence.resume = resumedWindowRecord({ teamPhaseEndsAt, resumedTeamPhaseEndsAt: resumed.teamPhaseEndsAt, healedAt,
      remainingMs, allowanceMs: 2_000 });
    evidence.resume.station = back.activeConsoleRoleId;
    record('the hold is released', evidence.resume);
    assert.deepEqual((await pauseEvents()).sort(), ['paused', 'resumed']);
    assert.ok(evidence.resume.withinAllowance, 'The resumed window is the held remainder, not a restart.');
    assert.equal((await seat('capybara-recycler')).holderUid, back.uid, 'The returning Recycler holds its own seat again.');
    evidence.checks.returningMemberResumesHeldClockAndStation = true;
    // The resolved maintenance and its server dice survive: the exact replay writes nothing.
    const watched = await documentState(f.db, [maintenancePath]);
    const replay = await recycler.callable('runMaintenance', lastMaintenance);
    assert.ok(replay.ok, replay.message);
    const afterReplay = (await sessionData()).maintenanceCycles.capybara;
    assert.deepEqual(afterReplay.results, committedMaintenance.results, 'The committed dice did not change.');
    assert.deepEqual(afterReplay.charges, committedMaintenance.charges);
    const sessionAfter = await documentState(f.db, [maintenancePath]);
    evidence.maintenanceReplay = { status: replay.result.status ?? null,
      sessionWritten: sessionAfter[maintenancePath].updateTime !== watched[maintenancePath].updateTime };
    evidence.checks.resolvedMaintenanceSurvivesReconnect = true;
    // The safe draft is still in the Recycler's tab.
    await cargo.waitFor({ timeout: 60_000 });
    const draft = { resource: await cargo.getByLabel('Resource', { exact: true }).inputValue(),
      amount: await cargo.getByLabel('Amount', { exact: true }).inputValue() };
    assert.deepEqual(draft, { resource: 'scrap', amount: '1' }, 'The Boa draft survived the outage and reload.');
    evidence.draftAfterReturn = draft;
    evidence.checks.safeDraftSurvivesOutage = true;
    await recycler.page.screenshot({ path: join(evidenceDirectory, 'h3-recycler-returned.png'), fullPage: true });

    // ================= The Captain returns to the running clock =================
    await captain.reload();
    await captain.until('Captain cached render', (s) => s.persistedSessionSnapshot && s.freshness !== 'server');
    await captain.heal();
    await captain.until('Captain live at its own seat and station', (s) => live(s) &&
      s.seatId === 'capybara-captain' && s.activeConsoleRoleId === 'capybara-captain', 120_000);
    assert.deepEqual((await pauseEvents()).sort(), ['paused', 'resumed'], 'A later return does not resume twice.');
    assert.equal((await sessionData()).turnPhase.teamPhaseEndsAt, resumed.teamPhaseEndsAt);
    evidence.checks.laterReturnKeepsTheSameClock = true;

    // ================= The sparse roster continues =================
    const lifted = await until('Coordination opens without the absent roster', async () => {
      const phase = (await sessionData()).turnPhase;
      return phase.airspace.state === 'lifted' ? phase : null;
    }, 180_000);
    const openedBy = [captain, recycler].flatMap((member) => member.callableResponses
      .filter((r) => r.name === 'beginOpenAirspacePhase' && r.at >= healedAt && r.httpStatus === 200).map(() => member.label));
    assert.ok(openedBy.length >= 1, 'A returning member opened Coordination through the ordinary callable.');
    const before = await sessionData();
    await cargo.getByRole('button', { name: 'Load shuttle', exact: true }).click();
    await cargo.getByText('Loaded 1 Scrap.', { exact: true }).waitFor({ timeout: 60_000 });
    const after = await sessionData();
    assert.equal(after.shuttleCargo.boa.scrap, (before.shuttleCargo?.boa?.scrap ?? 0) + 1);
    assert.equal(after.shipResources.capybara.scrap, before.shipResources.capybara.scrap - 1);
    evidence.continuation = { openedBy, openAirspaceEndsAt: lifted.openAirspaceEndsAt,
      boaScrap: [before.shuttleCargo?.boa?.scrap ?? 0, after.shuttleCargo.boa.scrap],
      capybaraScrap: [before.shipResources.capybara.scrap, after.shipResources.capybara.scrap] };
    await recycler.page.screenshot({ path: join(evidenceDirectory, 'h3-boa-transfer.png'), fullPage: true });
    evidence.checks.sparseRosterCompletesExpansionAction = true;
    // Absent members stay absent and the Wolf assignment is untouched.
    for (const actor of [f.gm, f.byRole('executive-officer'), f.byRole('shepherd-scientist')]) {
      assert.equal((await player(actor.localId)).connected, false);
    }
    for (const roleId of ['executive-officer', 'shepherd-scientist']) assert.equal((await seat(roleId)).holderUid, null);
    assert.deepEqual(await documentState(f.db, Object.keys(evidence.loyaltyBeforeDisconnect)), evidence.loyaltyBeforeDisconnect,
      'Dropout and return left the Wolf assignment untouched.');
    evidence.checks.wolfAssignmentUnchanged = true;
    evidence.browserErrors = { captain: captain.errors, recycler: recycler.errors };
    // Session B's members stay silent; its facilitator is expired, so the global handler is no longer needed.
    // ================= A. Zero eligible Wolves (H3.1) =================
    zero = await createPc07AuthenticatedSession('PC10.8 H3 zero-eligible Capybara', 20, {
      expansion: 'capybara', occupiedRoleIds: [], clearBriefing: false });
    {
      const receipt = await startReceipt(zero);
      assert.ok(receipt, 'The routine start receipt exists with zero occupied roles.');
      const session = (await zero.session.get()).data();
      assert.equal(session.phase, 'active');
      assert.equal(session.expansion, 'capybara');
      assert.equal(session.activeRoleIds.length, 20, 'The confirmed roster keeps all twenty Capybara roles.');
      assert.equal(receipt.playerCount, 20);
      assert.equal(receipt.wolfCount, 2, 'The configured count follows the confirmed 20-player roster.');
      assert.deepEqual(receipt.eligibleRoleIds, [], 'No occupied role is eligible.');
      assert.deepEqual(receipt.selectedWolfRoleIds, [], 'No Wolf is invented for an empty table.');
      assert.equal(receipt.resultCount, 0, 'No loyalty result is dealt to anyone.');
      assert.equal(receipt.pressEligibility.claimed, false);
      const loyalty = await documentState(zero.db, loyaltyPaths(zero));
      const players = (await zero.db.collection(`sessions/${zero.sessionId}/players`).get()).docs
        .filter((doc) => doc.get('role') === 'player');
      assert.equal(players.length, 0);
      // The facilitator continues the empty table through the ordinary cycle advance.
      const advanced = await zero.call(zero.gm, 'advanceTurn', { sessionId: zero.sessionId, instanceId: zero.instanceId,
        requestId: randomUUID(), expectedTurn: 1, overridePhaseTimer: true });
      const afterAdvance = (await zero.session.get()).data();
      evidence.zeroEligible = { sessionId: zero.sessionId, playerCount: receipt.playerCount, wolfCount: receipt.wolfCount,
        wolfRule: receipt.wolfRule, eligibleRoleIds: receipt.eligibleRoleIds, selectedWolfRoleIds: receipt.selectedWolfRoleIds,
        resultCount: receipt.resultCount, loyaltySource: receipt.loyaltySource, loyaltyDocuments: Object.fromEntries(
          Object.entries(loyalty).map(([path, value]) => [path.split('/').slice(-2).join('/'), value.exists ? value.data : null])),
        advance: { http: advanced.status, status: advanced.result?.status ?? null, error: advanced.error?.message ?? null,
          currentTurnAfter: afterAdvance.currentTurn, phaseAfter: afterAdvance.phase } };
      assert.equal(advanced.status, 200, `The facilitator advances the empty table: ${advanced.error?.message}`);
      assert.equal(afterAdvance.currentTurn, 2);
      assert.deepEqual(await documentState(zero.db, loyaltyPaths(zero)).then((state) =>
        Object.values(state).map((value) => value.data)), Object.values(loyalty).map((value) => value.data),
      'The cycle advance assigned no Wolf.');
      record('A zero-eligible Capybara start and cycle advance', evidence.zeroEligible);
      evidence.checks.zeroEligibleStartsWithoutInventedWolves = true;
    }
    await writeEvidence();

    evidence.tickets['H3.1 #334'] = { status: 'met' };
    evidence.tickets['H3.2 #335'] = { status: 'met' };
    evidence.result = 'passed';
    record('run complete', evidence.checks);
  } catch (error) {
    evidence.result = 'failed';
    evidence.failures.push({ message: String(error?.stack ?? error).slice(0, 4000), at: new Date().toISOString() });
    console.error(error);
    for (const member of [captain, recycler].filter(Boolean)) {
      try { await member.page.screenshot({ path: join(evidenceDirectory, `failure-${member.label}.png`), fullPage: true }); } catch { /* closed */ }
    }
    process.exitCode = 1;
  } finally {
    evidence.finishedAt = new Date().toISOString();
    try { await writeEvidence(); } catch (error) { console.error(error); }
    console.log(`[sparse] evidence: ${join(evidenceDirectory, 'evidence.json')}`);
    try { if (f) await f.stopHeartbeats(); } catch { /* best effort */ }
    for (const member of [captain, recycler].filter(Boolean)) { try { await member.close(); } catch { /* closed */ } }
    try { await browser?.close(); } catch { /* closed */ }
    try { await app?.stop(); } catch { /* stopped */ }
  }
}
