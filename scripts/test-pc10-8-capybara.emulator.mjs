#!/usr/bin/env node
// PC10.8 Capybara vertical native proof (lane capy): one fresh
// Auth/Functions/Firestore emulator run of the ordinary app, two real
// installed-Chrome members and authenticated HTTP actors on the production
// callables, carried through C4A (#303-#306), C4B (#307-#310) and C4
// (#311-#314) in ONE session. Nothing is stitched from another session.
//
// Cohort: the printed 20-player Capybara expansion core cast (20 Auth
// accounts), an enabled optional twenty-first Press Officer (one more
// account), the facilitator and one additional facilitator (two accounts).
// Two of the core accounts are real Chrome members that join through the
// ordinary landing page: the Capybara Captain (Macaw holder) and the Capybara
// Recycler (Boa holder). Their game commands go through their own page SDK.
//
// Order of play (game time):
//   Cycle 1 Team      - C4A.1 start receipt; C4A.2 maintenance of all seven
//                       ships by their own crews; C4A.3 production.
//   Cycle 1 Coord.    - every crew jumps its ship to 1413 (Lichen-Covered
//                       Asteroids, A); C4B.1 Macaw dismantling with distinct
//                       target consent; C4B.2 Boa recycling and the pre-deal
//                       Boa reclamation choice; C4B.4 the arrival mission
//                       (deal, play, resolve, deliver).
//   Cycle 2 Team      - maintenance again (Fighter Bays and weapons charged).
//   Cycle 2 Coord.    - C4.1 d8 targeting and combat; C4A.4 the Fighter Bay
//                       path is the charged AEGIS Fighter Bay launching its
//                       wing at the combat table; C4B.3 attack Scrap pickup
//                       and Macaw repair spending Scrap; C4.2 a paid jump of
//                       the whole fleet; C4.3 reconnect and sparse roster.
//   C4.4 reconciles the stage receipts above against P584.
//
// Disclosed shortcuts, and nothing else:
//   1. the local GM access grant (dev-only fixture, as in every PC07+ proof);
//   2. setup seat claim/console open over HTTP with each account's own token
//      (scripts/pc07-authenticated-session.mjs), browsers included;
//   3. browsers open consoles by deep link (HashRouter route);
//   4. the runner reads a mission participant's own hand document with the
//      admin SDK to choose which of that participant's cards to play.
// With CAPY_DEV_CLOCK=1 the Team Phase deadline is moved into the past (a
// fixture write, which moves the Team Phase turn entity's end with it) instead
// of waited out. That mode is for development only: its evidence records
// `devClock: true` and is never acceptance evidence.
// With PC10_8_CAPYBARA_STAYS=1 the Capybara crew chooses not to make the C4.2
// jump, so its Nebula loss runs in the group left behind; the evidence records
// `capybaraStays: true`. Without it, combat decides whether the Capybara can jump.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-pc10-8-capybara.emulator.mjs`. Evidence JSON and
// screenshots go to PC10_8_CAPY_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { planFuelFerry } from './pc10-runner-table-choices.mjs';
import { DicePreconditionMiss, freshProcessAttempt, recordDicePreconditionMiss,
  retryInFreshProcesses } from './dice-precondition-retry.mjs';
import { secondJumpBlockedByCombatAlone, shipDestroyedByMaintenanceStep } from './runner-dice-preconditions.mjs';

const script = 'node scripts/test-pc10-8-capybara.emulator.mjs';
const DEV_CLOCK = process.env.CAPY_DEV_CLOCK === '1';
// C4.2's partition depends on combat. PC10_8_CAPYBARA_STAYS=1 fixes the shape in which the Capybara stays behind
// with the ships that cannot jump, by its crew's own choice; the evidence records it.
const CAPYBARA_STAYS = process.env.PC10_8_CAPYBARA_STAYS === '1';
const MISSION_SITE = '1413'; // Chart A, A - Lichen-Covered Asteroids (one short jump from 0000).
const SECOND_JUMP = '6837'; // Chart A, D - Abandoned Explorer Outpost (one short jump from 1413).
const FLEET = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara'];
// Each ship's own crew member runs its maintenance, production and jump.
const SHIP_CREW = {
  aegis: 'executive-officer', dione: 'dione-engineer', icebreaker: 'icebreaker-engineer',
  shepherd: 'shepherd-engineer', quellon: 'quellon-engineer', 'refinery-124': 'refinery-124-engineer',
  capybara: 'capybara-recycler',
};
const CYCLE_CHARGES = {
  1: {
    aegis: ['jump-drive', 'fighter-bay-alpha', 'fighter-bay-bravo', 'missile-launchers', 'point-defence-lasers'],
    dione: ['jump-drive', 'hydroponics', 'water-reclamation', 'fighter-bay'],
    icebreaker: ['jump-drive', 'hydroponics', 'water-reclamation', 'mining-drone-control'],
    shepherd: ['jump-drive', 'advanced-hydroponics', 'water-reclamation'],
    quellon: ['jump-drive', 'water-production', 'hydroponics'],
    'refinery-124': ['jump-drive', 'fuel-refinery', 'fighter-bay', 'hydroponics'],
    capybara: ['jump-drive', 'scrap-refinery', 'water-production'],
  },
  2: {
    aegis: ['jump-drive', 'fighter-bay-alpha', 'fighter-bay-bravo', 'missile-launchers', 'point-defence-lasers'],
    dione: ['jump-drive', 'fighter-bay', 'hydroponics', 'water-reclamation'],
    icebreaker: ['jump-drive', 'hydroponics', 'water-reclamation', 'mining-drone-control'],
    shepherd: ['jump-drive', 'advanced-hydroponics', 'water-reclamation'],
    quellon: ['jump-drive', 'water-production', 'hydroponics'],
    'refinery-124': ['jump-drive', 'fighter-bay', 'fuel-refinery', 'hydroponics'],
    capybara: ['jump-drive', 'scrap-refinery', 'water-production'],
  },
};
// The Nebula continuation (cycles 3 onward) charges only each ship's Jump Drive: every later
// Coordination action is a long jump (to the Nebula, then into it).
for (const cycle of [3, 4, 5, 6]) CYCLE_CHARGES[cycle] = Object.fromEntries(FLEET.map((shipId) => [shipId, ['jump-drive']]));
const NEBULA = '0408'; // Chart A, O - Deep Nebula (a long jump from 1413 or 6837).
const LOSS_SHIP = 'capybara'; // The Recycler's real browser makes the first, certain-loss attempt.
const HOME_THRESHOLD = 9;
const PRODUCTION_CONSOLES = new Set(['hydroponics', 'water-reclamation', 'mining-drone-control',
  'advanced-hydroponics', 'advanced-hydroponics-ii', 'water-production', 'water-production-ii',
  'fuel-refinery', 'fuel-refinery-ii', 'scrap-refinery']);

// #530: every stage after combat needs the Capybara to survive its attacks, and
// the server's targeting and damage dice decide that. The parent runs the
// whole proof as fresh emulator runs, each in a new session, at most this many
// times; an attempt whose dice destroy the Capybara is recorded as
// "precondition not met", and every claim is asserted only on the attempt that
// meets it. No attempt meeting it fails the run.
const CAPYBARA_SURVIVAL_ATTEMPTS = 8;
if (!process.env.FIRESTORE_EMULATOR_HOST && freshProcessAttempt() === null) {
  await retryInFreshProcesses({ label: 'PC10.8 Capybara', maxAttempts: CAPYBARA_SURVIVAL_ATTEMPTS,
    directory: process.env.PC10_8_CAPY_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-8-capybara'),
    run: async ({ env }) => {
      Object.assign(process.env, env);
      try { await enterReconnectRow({ script, kind: 'pc10-8-capybara' }); } finally {
        for (const name of Object.keys(env)) delete process.env[name];
      }
    } });
} else if (await enterReconnectRow({ script, kind: 'pc10-8-capybara' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { MAINTENANCE_ORDERS } = require('../functions/lib/maintenanceOrder.js');
  const { MAINTENANCE_RULES } = require('../functions/lib/maintenance.js');
  const { EXPANDED_WOLF_TARGET_RING } = require('../functions/lib/wolfCombatMath.js');
  const { awayMissionHandId } = require('../functions/lib/awayMissionCards.js');
  const { jumpFuelCost } = require('../functions/lib/jumpDrive.js');
  // The app's own ship-state helpers, for the runner's table choices (#530).
  const tableApp = Object.assign({}, require('../functions/lib/mutiny.js'), require('../functions/lib/shipActionClosures.js'));
  const evidenceDirectory = process.env.PC10_8_CAPY_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-8-capybara');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = {
    kind: 'normal-authenticated-local-emulator-browser-capybara-vertical',
    sourceCommit: git('rev-parse', 'HEAD'), worktreeClean: git('status', '--porcelain') === '',
    nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID, preparedScene: false,
    devClock: DEV_CLOCK, capybaraStays: CAPYBARA_STAYS, diceAttempt: freshProcessAttempt(),
    shortcuts: ['local GM access grant', 'setup seat claim/console open over HTTP with each account\'s own token',
      'consoles opened by deep link', 'mission participant hand read with the admin SDK to choose cards',
      ...(DEV_CLOCK ? ['DEV ONLY: Team Phase deadline moved into the past'] : [])],
    startedAt: new Date().toISOString(), steps: [], tickets: {}, calls: [], failures: [],
  };
  const stage = (id) => (evidence.tickets[id] ??= { status: 'pending' });
  const record = (step, details = {}) => {
    evidence.steps.push({ step, at: new Date().toISOString(), ...details });
    console.log(`[capy] ${step}${Object.keys(details).length ? ` ${JSON.stringify(details).slice(0, 400)}` : ''}`);
  };
  const hash = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
  const writeEvidence = () => writeFile(join(evidenceDirectory, 'evidence.json'), JSON.stringify(evidence, null, 2));
  let app, browser, f;
  const members = {};
  try {
    app = await startEmulatorApp();
    browser = await chromium.launch({ headless: true,
      ...(process.env.PC10_8_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }) });
    evidence.browser = { name: 'chrome', version: browser.version(), contexts: 2 };
    members.captain = await openReconnectMember(browser, { uiUrl: app.url, label: 'capybara-captain' });
    members.recycler = await openReconnectMember(browser, { uiUrl: app.url, label: 'capybara-recycler' });

    // The optional Press Officer joins through the ordinary join callable with its own account.
    const joinPress = async (joinCode) => {
      const press = await signUp();
      const joined = await httpCall(press, 'joinSession', { joinCode, displayName: 'Optional Press' });
      assert.equal(joined.status, 200, `Press join: ${joined.error?.message}`);
      return press;
    };
    const env = Object.fromEntries((await import('node:fs')).readFileSync(join(repository, '.env.emulators.local'), 'utf8')
      .trim().split('\n').map(line => line.split('=')));
    const project = process.env.VITE_FIREBASE_PROJECT_ID;
    async function signUp() {
      const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_AUTH_EMULATOR_PORT}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${project}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
      assert.equal(reply.status, 200);
      return reply.json();
    }
    async function httpCall(actor, name, data) {
      const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT}/${project}/us-central1/${name}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor.idToken}` },
          body: JSON.stringify({ data }) });
      return { status: reply.status, ...await reply.json() };
    }

    // ================= C4A.1: the authentic full table starts =================
    f = await createPc07AuthenticatedSession('PC10.8 Capybara native proof', 20, {
      keepAlive: true, clearBriefing: true, expansion: 'capybara', additionalGmCount: 1,
      joinBrowserPlayers: { 'capybara-captain': members.captain.join, 'capybara-recycler': members.recycler.join },
      joinPressPlayer: joinPress,
    });
    const { db, session, sessionId, gm, instanceId, byRole } = f;
    const roleOf = (actor) => actor === gm ? 'gm' : f.extraGms.some(({ actor: extra }) => extra === actor) ? 'additional-gm' : f.roles[f.players.indexOf(actor)] ?? (actor === f.press ? 'press-officer' : 'unknown');
    const browserOf = (actor) => actor === byRole('capybara-captain') ? members.captain
      : actor === byRole('capybara-recycler') ? members.recycler : undefined;
    evidence.sessionIdHash = hash(sessionId);
    evidence.sessionId = sessionId;
    evidence.cohort = {
      authAccounts: f.players.length + 1 + 1 + f.extraGms.length,
      coreRoleAccounts: f.players.length, pressAccounts: f.press ? 1 : 0, gmAccounts: 1 + f.extraGms.length,
      browsers: 2, browserRoles: ['capybara-captain', 'capybara-recycler'], humans: 0, physicalDevices: 1,
    };

    /** One production callable as this actor: a browser member through its own page SDK, others over HTTP. */
    async function call(actor, name, data = {}) {
      const member = browserOf(actor);
      const payload = { sessionId, ...data };
      let reply;
      if (member) {
        const sdk = await member.callable(name, payload);
        reply = sdk.ok ? { status: 200, result: sdk.result } : { status: 400, error: { status: sdk.code, message: sdk.message } };
      } else {
        reply = await f.call(actor, name, payload);
      }
      evidence.calls.push({ name, role: roleOf(actor), via: member ? 'browser-sdk' : 'http', status: reply.status,
        ...(reply.status === 200 ? { result: reply.result?.status ?? null } : { error: reply.error?.status ?? null }) });
      return reply;
    }
    // The app treats an INTERNAL reply as outcome-unknown and resends the same
    // request id (src/lib/commandClient.ts); the runner does the same, at most twice,
    // and records every occurrence (the emulator reports Firestore lock timeouts this way).
    evidence.outcomeUnknownRetries = [];
    async function accepted(actor, name, data = {}) {
      let reply = await call(actor, name, data);
      for (let retry = 1; retry <= 2 && reply.status !== 200 && /internal/i.test(String(reply.error?.status ?? '')); retry += 1) {
        evidence.outcomeUnknownRetries.push({ name, role: roleOf(actor), retry, at: new Date().toISOString() });
        await delay(2_000);
        reply = await call(actor, name, data);
      }
      assert.equal(reply.status, 200, `${name} (${roleOf(actor)}): ${reply.error?.message ?? 'denied'}`);
      return reply.result;
    }
    const withoutStatus = (value) => { const copy = { ...value }; delete copy.status; return copy; };
    /** The ordinary action, then the exact same request again: the retry must replay the receipt. */
    async function exactly(actor, name, data) {
      const first = await accepted(actor, name, data);
      const replay = await accepted(actor, name, data);
      assert.deepEqual(withoutStatus(replay), withoutStatus(first), `${name} changed its exact receipt on retry.`);
      return { first, replay: replay.status ?? null };
    }
    async function denied(actor, name, data) {
      const reply = await call(actor, name, data);
      assert.notEqual(reply.status, 200, `${name} (${roleOf(actor)}) unexpectedly committed.`);
      return reply.error?.message ?? reply.error?.status;
    }
    async function waitFor(read, predicate, label, timeout = 90_000) {
      const deadline = Date.now() + timeout;
      let last;
      while (Date.now() < deadline) {
        last = await read();
        if (predicate(last)) return last;
        await delay(300);
      }
      throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(last)?.slice(0, 600)}`);
    }
    const now = async () => (await session.get()).data();
    const resources = async () => (await now()).shipResources;
    const vesselRevision = async (shipId) => (await now()).vesselActionRevisions?.[shipId] ?? 0;
    const navigation = async () => (await db.doc(`sessions/${sessionId}/serverState/navigation`).get()).data();

    const started = await now();
    const setupReceipts = (await db.collection(`sessions/${sessionId}/secrets`).get()).docs
      .filter((doc) => doc.id.startsWith('setup-receipt-')).map((doc) => doc.get('payload'));
    const startReceipt = setupReceipts.find((receipt) => receipt.event === 'game-started');
    assert.ok(startReceipt, 'The routine start receipt exists.');
    assert.equal(started.phase, 'active');
    assert.equal(started.currentTurn, 1);
    assert.equal(started.expansion, 'capybara');
    assert.equal(started.capybaraEnabled, true);
    assert.equal(started.activeRoleIds.length, 20, 'Twenty confirmed core roles.');
    assert.ok(!started.activeRoleIds.includes('press-officer'), 'Press is not a core role.');
    for (const roleId of ['capybara-captain', 'capybara-recycler']) assert.ok(started.activeRoleIds.includes(roleId));
    assert.deepEqual([...started.activeVesselIds].sort(), [...FLEET].sort());
    assert.equal(startReceipt.playerCount, 20, 'Wolf math uses the twenty-player core roster.');
    assert.equal(startReceipt.wolfCount, 2);
    assert.equal(startReceipt.wolfRule, 'two-wolves-at-14-20');
    assert.equal(startReceipt.rosterIds.length, 20);
    assert.ok(!startReceipt.rosterIds.includes('press-officer'));
    assert.equal(startReceipt.pressEligibility.claimed, true, 'The optional Press seat is claimed.');
    assert.equal(startReceipt.loyaltySource, 'automatic-default');
    assert.equal(startReceipt.selectedWolfRoleIds.length, 2);
    for (const roleId of startReceipt.selectedWolfRoleIds) assert.ok(startReceipt.eligibleRoleIds.includes(roleId));
    const gmInstances = (await db.collection(`sessions/${sessionId}/gmInstances`).get()).docs.map((doc) => doc.id);
    assert.ok(gmInstances.length >= 2, 'Two facilitator instances are live.');
    const corePlayers = (await db.collection(`sessions/${sessionId}/players`).get()).docs
      .filter((doc) => doc.get('role') === 'player' && started.activeRoleIds.includes(doc.get('assignedRoleId')));
    assert.equal(corePlayers.length, 20, 'Every core role is held by its own account.');
    assert.equal(new Set(corePlayers.map((doc) => doc.id)).size, 20);
    Object.assign(stage('C4A.1 #303'), {
      status: 'met', cycle: 1, coreRoles: started.activeRoleIds.length, wolfCount: startReceipt.wolfCount,
      wolfRule: startReceipt.wolfRule, rosterPlayerCount: startReceipt.playerCount,
      pressClaimed: startReceipt.pressEligibility.claimed, pressEligibleForWolf: startReceipt.eligibleRoleIds.includes('press-officer'),
      eligibleRoleCount: startReceipt.eligibleRoleIds.length, excludedGmCount: startReceipt.excludedGmCount,
      gmInstances: gmInstances.length, loyaltySource: startReceipt.loyaltySource,
      committedSetupRevision: startReceipt.committedSetupRevision,
    });
    record('C4A.1 started', stage('C4A.1 #303'));
    // The browser members see their own Capybara roles live.
    for (const [member, roleId] of [[members.captain, 'capybara-captain'], [members.recycler, 'capybara-recycler']]) {
      await member.until(`${roleId} live`, (s) => s.sessionId === sessionId && s.assignedRoleId === roleId &&
        s.connection === 'live' && s.freshness === 'server');
    }
    await writeEvidence();

    // ================= Clock helpers =================
    async function openAirspace(cycle) {
      const before = await now();
      const phase = before.turnPhase;
      if (phase.airspace?.state === 'lifted') return;
      if (DEV_CLOCK) {
        // The Team Phase entity ends when its clock does. Moving only the clock left the stored turnState out of
        // context, so opening the airspace restarted its phase revision at 2, below the Team Phase's, and every
        // browser member refused the lifted session as older for the rest of the cycle (#613 left-behind triage).
        const teamPhaseEndsAt = new Date(Date.now() - 1000).toISOString();
        await session.update({ turnPhase: { ...phase, teamPhaseEndsAt,
          openAirspaceEndsAt: new Date(Date.now() + 15 * 60_000).toISOString() },
        turnState: { ...before.turnState, endsAt: teamPhaseEndsAt } });
      } else {
        const wait = Date.parse(phase.teamPhaseEndsAt) - Date.now();
        record(`waiting for the cycle ${cycle} Team Phase to end`, { waitMs: Math.max(0, wait) });
        if (wait > 0) await delay(wait + 1_000);
      }
      await accepted(byRole('wing-commander'), 'beginOpenAirspacePhase', { expectedTurn: cycle });
      const opened = (await now()).turnState;
      assert.equal(opened?.phase, 'coordination', `Cycle ${cycle}: the turn entity records the Coordination Phase.`);
      assert.equal(opened.phaseRevision, before.turnState.phaseRevision + 1,
        `Cycle ${cycle}: opening the airspace advances the phase revision by exactly one.`);
      record(`cycle ${cycle} Coordination opened`);
    }
    async function advanceCycle(from) {
      await accepted(gm, 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: from, overridePhaseTimer: true });
      const hold = (await now()).turnPhase.timerPause;
      if (hold) {
        await accepted(byRole('executive-officer'), 'clearTurnAdvanceInterstitial', { requestId: randomUUID(),
          expectedCycle: from + 1, expectedPausedAt: hold.pausedAt });
      }
      assert.equal((await now()).currentTurn, from + 1);
      record(`cycle ${from + 1} began`);
    }

    // The facilitator's ordinary ship write grant (one ship at a time) and alert acknowledgement.
    let grantedShip;
    async function grant(shipId) {
      if (grantedShip === shipId) return;
      const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
      const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
      await accepted(gm, 'setGmShipConsoleWriteGrant', { instanceId, shipId, enabled: true, claimedAt });
      grantedShip = shipId;
    }
    const acknowledgements = [];
    async function acknowledgeAlerts(label) {
      const state = await now();
      for (const [field, name] of [['populationAlerts', 'dismissPopulationAlert'], ['unrestAlerts', 'dismissUnrestAlert']]) {
        for (const shipId of Object.keys(state[field] ?? {})) {
          await grant(shipId);
          await exactly(gm, name, { instanceId, shipId, requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) });
          acknowledgements.push({ label, shipId, alert: field });
        }
      }
    }
    evidence.alertAcknowledgements = acknowledgements;

    // ================= C4A.2 / C4A.3: maintenance and production =================
    function rationLevel(shipId, stock) {
      const rule = MAINTENANCE_RULES[shipId];
      for (const level of [2, 1, 0]) {
        if ((stock.food ?? 0) >= rule.food[level] && (stock.water ?? 0) >= rule.water[level]) return level;
      }
      return 0;
    }
    async function maintainShip(shipId, cycle, { afterRiot } = {}) {
      const actor = byRole(SHIP_CREW[shipId]);
      const before = (await resources())[shipId];
      const log = { shipId, roleId: SHIP_CREW[shipId], via: browserOf(actor) ? 'browser-sdk' : 'http', before, actions: [] };
      let revision = (await now()).maintenanceCycles?.[shipId]?.revision ?? 0;
      const step = async (action, extra = {}) => {
        // A riot or ration step can raise a population/unrest alert the facilitator must acknowledge first.
        await acknowledgeAlerts(`${shipId} cycle ${cycle} before ${action}`);
        const requestId = randomUUID();
        const result = await accepted(actor, 'runMaintenance', { shipId, action, expectedRevision: revision,
          requestId, ...extra });
        revision = result.cycle.revision;
        log.actions.push({ action, ...extra, revision, result: result.cycle.results?.[String(result.cycle.step - 1)] ?? null });
        // #530: a hazard or riot step can destroy the ship. Its crew then flee it and send no further
        // ship action, as at the table, so its maintenance stops here. Only a destruction this step's
        // own server draw recorded stops it; any other out ship fails the run.
        const out = await shipOut(shipId);
        if (out) {
          const damageDraws = (await db.collection(`sessions/${sessionId}/damageDraws`).where('shipId', '==', shipId).get())
            .docs.map((doc) => doc.data());
          const state = await now();
          assert.ok(shipDestroyedByMaintenanceStep({ shipDamage: state.shipDamage, damageDraws, shipId, requestId, action }),
            `${shipId} is out (${out}) after its cycle ${cycle} ${action} step, but that step drew no destruction ` +
            '(only the begin hazard and the riot draw damage).');
          // Every later stage needs the Capybara: its loss to the dice is a miss for a fresh attempt.
          if (shipId === 'capybara') {
            throw new DicePreconditionMiss(`the Capybara survives its cycle ${cycle} maintenance`, { cycle, action,
              results: state.maintenanceCycles?.capybara?.results ?? null });
          }
          Object.assign(log, { out, outAfterStep: action });
        }
        return result;
      };
      for (const action of ['begin', ...MAINTENANCE_ORDERS[shipId], 'end']) {
        if (log.out) break;
        if (action === 'rations') {
          const level = rationLevel(shipId, (await resources())[shipId]);
          await step('rations', { foodLevel: level, waterLevel: level });
        } else if (action === 'reactor') {
          const damaged = new Set((await now()).shipDamage?.[shipId]?.damagedSystemIds ?? []);
          // A damaged Reactor loses the ship's printed penalty in capacity; charge in priority order.
          const capacity = Math.max(0, MAINTENANCE_RULES[shipId].reactor +
            (((await now()).shipUpgrades?.[shipId] ?? []).includes('reactor') ? 1 : 0) -
            (damaged.has('reactor') ? MAINTENANCE_RULES[shipId].damagedPenalty : 0));
          const consoles = CYCLE_CHARGES[cycle][shipId].filter((id) => !damaged.has(id)).slice(0, capacity);
          log.reactorCapacity = capacity;
          log.skippedDamaged = CYCLE_CHARGES[cycle][shipId].filter((id) => damaged.has(id));
          const reactor = await step('reactor', { consoles });
          log.charged = reactor.cycle.charges;
          // C4A.3: every charged production console runs once at step 6.
          for (const consoleId of reactor.cycle.charges.filter((id) => PRODUCTION_CONSOLES.has(id))) {
            const stock = (await resources())[shipId];
            const extra = { productionConsoleId: consoleId, productionMode: 'run' };
            if (consoleId.startsWith('fuel-refinery')) {
              if ((stock.ore ?? 0) < 1) { extra.productionMode = 'skip'; } else extra.productionOreAmount = Math.min(stock.ore, 10);
            }
            // Hydroponics spends water first; with too little water the crew skips that console.
            const waterCost = consoleId.startsWith('advanced-hydroponics') ? 2 : consoleId === 'hydroponics' ? 1 : 0;
            if ((stock.water ?? 0) < waterCost) extra.productionMode = 'skip';
            if (shipId === 'capybara' && consoleId === 'water-production' && (stock.scrap ?? 0) >= 1) extra.productionScrap = true;
            const production = await step('production', extra);
            (log.production ??= []).push({ consoleId, ...extra, result: production.cycle.results?.['5'] ?? null });
            if (log.out) break;
          }
        } else if (action === 'bays') {
          // Fuel is the fleet's binding constraint: every ship keeps its fuel for the jumps.
          await step('bays', { refuels: {} });
        } else {
          await step(action);
          if (action === 'riot' && afterRiot && !log.out) await afterRiot(shipId, log);
        }
      }
      log.after = (await resources())[shipId];
      log.unrest = (await now()).shipUnrest?.[shipId] ?? null;
      assert.equal((await now()).maintenanceCycles[shipId].turn, cycle);
      return log;
    }
    /** A destroyed ship, or one whose crew must first flee it, takes no further ship action. */
    async function shipOut(shipId) {
      if ((await now()).shipDamage?.[shipId]?.destroyed) return 'destroyed';
      const crew = (await db.doc(`sessions/${sessionId}/players/${byRole(SHIP_CREW[shipId]).localId}`).get()).data();
      return crew?.escapeState?.status ? `crew-${crew.escapeState.status}` : null;
    }
    async function maintainFleet(cycle, hooks) {
      const logs = [];
      await acknowledgeAlerts(`before cycle ${cycle} maintenance`);
      for (const shipId of FLEET) {
        if (await shipOut(shipId)) { logs.push({ shipId, out: await shipOut(shipId) }); continue; }
        logs.push(await maintainShip(shipId, cycle, hooks));
        await acknowledgeAlerts(`after ${shipId} cycle ${cycle} maintenance`);
      }
      return logs;
    }

    const cycleOneMaintenance = await maintainFleet(1);
    const productionLogs = cycleOneMaintenance.filter((log) => log.production?.length);
    const capybaraLog = cycleOneMaintenance.find((log) => log.shipId === 'capybara');
    assert.ok(capybaraLog.production?.some((entry) => entry.consoleId === 'scrap-refinery'),
      `The Capybara Scrap Refinery produced in cycle 1: ${JSON.stringify({ charged: capybaraLog.charged,
        skippedDamaged: capybaraLog.skippedDamaged, actions: capybaraLog.actions })}`);
    Object.assign(stage('C4A.2 #304'), { status: 'met', cycle: 1,
      ships: cycleOneMaintenance.map(({ shipId, roleId, via, actions, charged, skippedDamaged, unrest, out, outAfterStep }) =>
        ({ shipId, roleId, via, steps: actions.length, charged, skippedDamaged, unrest, out: out ?? null,
          outAfterStep: outAfterStep ?? null })) });
    Object.assign(stage('C4A.3 #305'), { status: 'met', cycle: 1,
      production: productionLogs.map(({ shipId, production, before, after }) => ({ shipId, production,
        before: { food: before.food, water: before.water, materials: before.materials, fuel: before.fuel, ore: before.ore, scrap: before.scrap },
        after: { food: after.food, water: after.water, materials: after.materials, fuel: after.fuel, ore: after.ore, scrap: after.scrap } })),
      capybaraScrapAfter: capybaraLog.after.scrap });
    record('C4A.2/C4A.3 cycle-1 maintenance and production committed', { ships: cycleOneMaintenance.length,
      capybaraScrap: capybaraLog.after.scrap });
    await writeEvidence();

    // ================= Cycle 1 Coordination: the fleet jumps to the mission site =================
    await openAirspace(1);
    async function jumpFleet(destination, label, ships = FLEET) {
      const jumps = [];
      for (const shipId of ships) {
        const actor = byRole(SHIP_CREW[shipId]);
        const before = (await resources())[shipId].fuel;
        const request = { shipId, destination, requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) };
        const { first } = await exactly(actor, 'jumpShip', request);
        assert.equal(first.status, 'jumped');
        const after = (await resources())[shipId].fuel;
        assert.equal((await navigation()).shipGalacticCoordinates[shipId], destination);
        jumps.push({ shipId, roleId: SHIP_CREW[shipId], fuelBefore: before, fuelAfter: after, fuelSpent: before - after,
          fuelCost: first.fuelCost ?? null, revision: first.revision ?? null });
      }
      record(`${label}: fleet jumped to ${destination}`, { jumps: jumps.map(({ shipId, fuelSpent }) => `${shipId}:${fuelSpent}`) });
      return jumps;
    }
    const firstJump = await jumpFleet(MISSION_SITE, 'cycle 1');
    const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) => doc.data());
    evidence.firstJump = { destination: MISSION_SITE, jumps: firstJump, groups: groups.map(({ id, vesselIds }) => ({ id, vesselIds })) };
    const opportunityId = `arrival-fleet-1-A-${MISSION_SITE}`;
    const opportunityRef = db.doc(`sessions/${sessionId}/missionOpportunities/${opportunityId}`);
    const opportunity = await waitFor(async () => (await opportunityRef.get()).data(), Boolean, 'the arrival mission opportunity');
    record('mission opportunity recorded', { siteCode: opportunity.siteCode, status: opportunity.status });
    await writeEvidence();

    // ================= C4B.1: Macaw dismantling with distinct target consent =================
    const captain = byRole('capybara-captain');
    const recycler = byRole('capybara-recycler');
    {
      const before = await now();
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the read throws if the session has no shuttle control, so it stays as written
      const control = before.shuttleControl.macaw;
      const targetShipId = 'capybara';
      const damage = new Set(before.shipDamage?.[targetShipId]?.damagedSystemIds ?? []);
      // Dismantle an undamaged console the rest of this proof does not need.
      const targetConsoleId = ['advanced-hydroponics', 'storage'].find((id) => !damage.has(id));
      // The target revision follows every session write (a reported follow-up), so a proposal can go stale
      // before consent or apply. The ordinary recovery: the target player declines (or revokes)
      // the stale request and the holder proposes again against the current ship.
      const recoveries = [];
      let proposed, consented, applied, selfConsent, scrapBefore;
      for (let attempt = 1; attempt <= 4 && !applied; attempt += 1) {
        const proposal = { proposalId: `macaw-${randomUUID()}`, craftId: 'macaw', targetShipId, targetConsoleId,
          expectedControlRevision: (await now()).shuttleControl.macaw.revision };
        proposed = await exactly(captain, 'proposePermissionedDismantling', proposal);
        const inbox = (await db.doc(`sessions/${sessionId}/permissionedDismantlingInboxes/${targetShipId}`).get()).data();
        assert.equal(inbox.status, 'pending');
        // The proposer cannot consent for the target ship.
        selfConsent ??= await denied(captain, 'consentToPermissionedDismantling', { proposalId: proposal.proposalId,
          consentId: `consent-${randomUUID()}`, expectedTargetRevision: inbox.targetRevision });
        const consent = { proposalId: proposal.proposalId, consentId: `consent-${randomUUID()}`,
          expectedTargetRevision: inbox.targetRevision };
        const consentReply = await call(recycler, 'consentToPermissionedDismantling', consent);
        if (consentReply.status !== 200) {
          assert.match(consentReply.error?.message ?? '', /target ship changed/i, 'Only a stale target may refuse consent.');
          recoveries.push({ attempt, at: 'consent', refusal: consentReply.error.message });
          await exactly(recycler, 'declinePermissionedDismantling', { proposalId: proposal.proposalId });
          continue;
        }
        consented = { first: consentReply.result, replay: (await accepted(recycler, 'consentToPermissionedDismantling', consent)).status };
        scrapBefore = (await resources()).capybara.scrap;
        const apply = { proposalId: proposal.proposalId, consentId: consent.consentId,
          expectedTargetRevision: consented.first.targetRevision, requestId: randomUUID() };
        const first = await accepted(captain, 'applyPermissionedDismantling', apply);
        if (first.status === 'stale') {
          recoveries.push({ attempt, at: 'apply', expected: first.expectedTargetRevision, current: first.currentTargetRevision });
          await exactly(recycler, 'revokePermissionedDismantlingConsent', { proposalId: proposal.proposalId, consentId: consent.consentId });
          continue;
        }
        const replay = await accepted(captain, 'applyPermissionedDismantling', apply);
        assert.deepEqual(withoutStatus(replay), withoutStatus(first));
        applied = { first, replay: replay.status };
      }
      assert.ok(applied, `Macaw dismantling did not apply after ${recoveries.length} stale-target recoveries.`);
      const after = await now();
      assert.equal(after.shipResources.capybara.scrap, scrapBefore + 1, 'Macaw dismantling adds exactly one Scrap to the Capybara.');
      Object.assign(stage('C4B.1 #307'), { status: 'met', cycle: after.currentTurn, actorRole: 'capybara-captain',
        via: 'browser-sdk', consentRole: 'capybara-recycler', targetShipId, targetConsoleId,
        proposal: proposed.first.status, proposalReplay: proposed.replay, selfConsentDenied: selfConsent,
        consent: consented.first.consentStatus, applied: applied.first.status, applyReplay: applied.replay,
        scrapGain: applied.first.scrapGain, capybaraScrapBefore: scrapBefore, capybaraScrapAfter: after.shipResources.capybara.scrap,
        staleTargetRecoveries: recoveries,
        targetDamagedAfter: after.shipDamage?.[targetShipId]?.damagedSystemIds?.includes(targetConsoleId) ?? false });
      record('C4B.1 Macaw dismantling applied', stage('C4B.1 #307'));
    }
    await writeEvidence();

    // ================= C4B.2: Boa recycling and the pre-deal reclamation choice =================
    {
      const before = await now();
      const host = before.shuttleDockings.find((docking) => docking.shuttleId === 'boa').shipId;
      const hostStock = before.shipResources[host];
      const recipeId = hostStock.materials >= 3 ? 'materials' : ['food', 'water', 'fuel', 'ore'].find((id) => hostStock[id] >= 6);
      assert.ok(recipeId, `The Boa host ${host} can afford a printed recipe.`);
      const recycle = { requestId: randomUUID(), recipeId, expectedControlRevision: before.shuttleControl.boa.revision,
        expectedRecyclingRevision: before.boaRecycling?.revision ?? 0, expectedCycle: before.currentTurn, expectedHostShipId: host };
      // Recycling needs a Boa fuelled in the Team Phase; this fleet kept its fuel for the jumps,
      // so the ordinary refusal is recorded instead.
      let recycled;
      if (before.shuttleFuelled?.boa === true) {
        recycled = await exactly(recycler, 'recycleWithBoa', recycle);
        assert.equal((await now()).shuttleCargo.boa.scrap, (before.shuttleCargo?.boa?.scrap ?? 0) + 1);
      } else {
        recycled = { first: { status: 'refused', reason: await denied(recycler, 'recycleWithBoa', recycle) }, replay: null };
      }
      const afterRecycle = await now();
      const workspace = await accepted(recycler, 'readBoaMissionReclamationWorkspace', {});
      const offered = workspace.opportunities.find((entry) => entry.missionOpportunityId === opportunityId);
      assert.ok(offered, 'The arrival mission is offered to the Boa Recycler.');
      const choice = { requestId: randomUUID(), missionOpportunityId: opportunityId, taskOpportunityId: 'A-2',
        expectedControlRevision: afterRecycle.shuttleControl.boa.revision, expectedChoiceRevision: 0,
        expectedCycle: afterRecycle.currentTurn };
      const chosen = await exactly(recycler, 'chooseBoaMissionReclamationOpportunity', choice);
      const foreign = await denied(captain, 'chooseBoaMissionReclamationOpportunity', { ...choice, requestId: randomUUID() });
      Object.assign(stage('C4B.2 #308'), { status: 'met', cycle: afterRecycle.currentTurn, actorRole: 'capybara-recycler',
        via: 'browser-sdk', recycling: { recipeId, host, status: recycled.first.status, reason: recycled.first.reason ?? null,
          resourceCost: recycled.first.resourceCost ?? null,
          hostResourceRemaining: recycled.first.hostResourceRemaining, scrapRemaining: recycled.first.scrapRemaining,
          replay: recycled.replay },
        reclamation: { missionOpportunityId: opportunityId, task: 'A-2', status: chosen.first.status, replay: chosen.replay,
          foreignDenied: foreign } });
      record('C4B.2 Boa recycling and reclamation choice committed', stage('C4B.2 #308'));
    }
    await writeEvidence();

    // ================= C4B.4: the arrival mission composes with the Boa choice =================
    {
      const current = await now();
      const wing = byRole('wing-commander');
      const participants = [wing, recycler];
      const deal = { instanceId, requestId: randomUUID(), expectedSetupRevision: current.setupRevision,
        expectedPhaseRevision: current.turnState.phaseRevision, expectedCycle: current.currentTurn, opportunityId,
        groupId: opportunity.groupId, chart: opportunity.chart, coordinate: opportunity.coordinate,
        sourceCycle: opportunity.sourceCycle, missionLeaderUid: wing.localId, participantUids: participants.map((p) => p.localId) };
      const dealt = await exactly(gm, 'dealPrivateInitialCards', deal);
      const missionId = dealt.first.missionId ?? `mission-${opportunityId}`;
      const missionRef = db.doc(`sessions/${sessionId}/serverState/awayMissions/instances/${missionId}`);
      const choice = (await db.doc(`sessions/${sessionId}/boaMissionReclamationChoices/${opportunityId}`).get()).data();
      assert.equal(choice.status, 'consumed', 'The Boa choice is bound at the deal.');
      const start = (await db.doc(`sessions/${sessionId}/missionStartSnapshots/${opportunityId}`).get()).data();
      const hand = async (actor) => (await db.doc(`sessions/${sessionId}/awayMissionHands/${awayMissionHandId(missionId, actor.localId)}`)
        .get()).get('lifecyclePrivateState');
      const send = async (actor, type, fields = {}) => {
        const revision = (await missionRef.get()).get('revision');
        return exactly(actor, 'commitAwayMissionLifecycleCommand', { missionId, requestId: randomUUID(),
          expectedRevision: revision, type, ...fields, ...(actor === gm ? { instanceId } : {}) });
      };
      // Each participant asks for two extra cards; the leader gives each one per task slot.
      for (const actor of participants) await send(actor, 'requestExtraCards', { count: 2 });
      for (const actor of participants) {
        for (const task of ['A-1', 'A-2']) await send(wing, 'distributeExtraCard', { participantUid: actor.localId, opportunityId: task });
      }
      await send(gm, 'openDiscards');
      const live = (cards) => cards.filter((card) => card.status !== 'discarded' && card.status !== 'assigned');
      const plays = [];
      for (const actor of participants) {
        const cards = live((await hand(actor)).cards);
        const worst = [...cards].sort((a, b) => a.value - b.value)[0];
        await send(actor, 'discardCard', { cardId: worst.id });
        plays.push({ role: roleOf(actor), held: cards.length, discarded: worst.value });
      }
      for (const actor of participants) {
        // One card per task: the Recycler's best card goes to its reclaimed A-2, the Wing Commander's to A-1.
        const cards = live((await hand(actor)).cards).sort((a, b) => b.value - a.value);
        const order = actor === recycler ? ['A-2', 'A-1'] : ['A-1', 'A-2'];
        const placements = cards.map((card, index) => ({ cardId: card.id, opportunityId: order[index] }));
        await send(actor, 'assignCards', { placements });
        Object.assign(plays.find((entry) => entry.role === roleOf(actor)),
          { placed: placements.map(({ opportunityId }, index) => `${opportunityId}:${cards[index].value}`) });
      }
      const resolved = await waitFor(async () => (await missionRef.get()).get('lifecycleRecord'),
        (value) => value?.status === 'resolved', 'mission resolution');
      const outcomes = resolved.outcomes.map(({ opportunityId: task, total, difficulty, outcome }) => ({ task, total, difficulty, outcome }));
      const beforeDelivery = await now();
      const deliveryRevision = (await missionRef.get()).get('revision');
      const delivered = await exactly(wing, 'commitAwayMissionLifecycleCommand', { missionId, type: 'dropOff',
        requestId: randomUUID(), expectedRevision: deliveryRevision, shipId: 'aegis' });
      const afterDelivery = await now();
      const receipt = (await db.doc(`sessions/${sessionId}/serverState/missionRewardDeliveries/receipts/${missionId}`).get()).data();
      const a2 = resolved.rewards?.find((entry) => entry.opportunityId === 'A-2');
      if (/success/.test(outcomes.find((entry) => entry.task === 'A-2')?.outcome ?? '')) {
        assert.deepEqual(a2?.resources, { scrap: 1 }, 'A reclaimed task pays exactly one Scrap.');
        assert.equal(afterDelivery.shuttleCargo.boa.scrap, (beforeDelivery.shuttleCargo?.boa?.scrap ?? 0) + 1);
      }
      Object.assign(stage('C4B.4 #310'), { status: 'met', cycle: beforeDelivery.currentTurn, missionId, site: 'A',
        leaderRole: 'wing-commander', participants: participants.map(roleOf), dealStatus: dealt.first.status,
        dealReplay: dealt.replay, boaReclamation: start.boaReclamation, plays, outcomes,
        rewards: resolved.rewards, delivery: { status: delivered.first.status, replay: delivered.replay, shipId: 'aegis',
          boaScrapAwarded: receipt?.boaScrapAwarded ?? null, aegisFoodBefore: beforeDelivery.shipResources.aegis.food,
          aegisFoodAfter: afterDelivery.shipResources.aegis.food, boaScrapBefore: beforeDelivery.shuttleCargo?.boa?.scrap ?? 0,
          boaScrapAfter: afterDelivery.shuttleCargo?.boa?.scrap ?? 0 },
        missionStatus: (await missionRef.get()).get('status') });
      record('C4B.4 mission resolved and delivered', { outcomes, delivery: stage('C4B.4 #310').delivery });
    }
    await writeEvidence();

    // Browser evidence: each Capybara member sees its own craft console with the committed stock.
    async function screenshotConsole(member, hashPath, name) {
      await member.page.goto(`${app.url}/#${hashPath}`);
      await member.until(`${name} live`, (s) => s.connection === 'live' && s.freshness === 'server');
      await delay(1_500);
      const file = join(evidenceDirectory, `${name}.png`);
      await member.page.screenshot({ path: file, fullPage: true });
      return file;
    }
    evidence.screens = {
      macawAfterDismantling: await screenshotConsole(members.captain, '/shuttles/macaw', 'c4b1-macaw-console'),
      boaAfterMission: await screenshotConsole(members.recycler, '/shuttles/boa', 'c4b2-boa-console'),
    };

    // ================= Combat helpers (the attacks run in cycle 1 and, if needed, cycle 2) =================

    /** Move a held shuttle to a ship in the same group and wait for its ordinary docking. */
    async function flyShuttle(actor, shuttleId, destinationShipId) {
      const cycle = (await now()).currentTurn;
      const departureId = randomUUID();
      await exactly(actor, 'requestShuttleDeparture', { requestId: departureId, shuttleId, destinationShipId,
        expectedControlRevision: (await now()).shuttleControl[shuttleId].revision, expectedCycle: cycle });
      const transitRequestId = randomUUID();
      const { first: transit } = await exactly(actor, 'beginShuttleTransit', { requestId: transitRequestId, shuttleId,
        expectedDepartureRequestId: departureId, expectedControlRevision: (await now()).shuttleControl[shuttleId].revision,
        expectedCycle: cycle });
      // The trip takes its ordinary flight time; the holder then completes the arrival.
      const arrivesAt = Date.parse(transit.transit?.arrivesAt ?? transit.arrivesAt ?? '') || Date.now() + 60_000;
      await delay(Math.max(0, arrivesAt - Date.now()) + 1_000);
      const arrived = await accepted(actor, 'completeShuttleArrival', { shuttleId, transitRequestId,
        expectedControlRevision: (await now()).shuttleControl[shuttleId].revision });
      assert.equal(arrived.hostShipId, destinationShipId);
      await waitFor(now, (s) => s.shuttleDockings.some((d) => d.shuttleId === shuttleId && d.shipId === destinationShipId),
        `${shuttleId} docking at ${destinationShipId}`, 30_000);
      return { shuttleId, to: destinationShipId, arrivedAt: arrived.arrivedAt };
    }
    async function cargo(actor, shuttleId, resourceId, direction, amount) {
      return exactly(actor, 'transferShuttleCargoCommand', { requestId: randomUUID(), shuttleId, resourceId, direction, amount,
        expectedControlRevision: (await now()).shuttleControl[shuttleId].revision });
    }
    async function ferryFuel(toShipId, amount) {
      // The Refinery 124 Engineer loads and unloads. A table skips the ferry when the Refinery, its engineer or the
      // receiving ship can no longer act (#530): combat can destroy the Refinery, and its crew then flees it.
      const engineer = byRole('refinery-124-engineer');
      const plan = planFuelFerry({ session: await now(), amount,
        source: { shipId: 'refinery-124', crew: (await db.doc(`sessions/${sessionId}/players/${engineer.localId}`).get()).data() },
        target: { shipId: toShipId } }, tableApp);
      if ('skipped' in plan) {
        record('C4.2 fuel ferry skipped', { to: toShipId, amount, skipped: plan.skipped });
        return { shuttleId: 'chacau', to: toShipId, amount, skipped: plan.skipped };
      }
      if (plan.amount <= 0) return { amount: 0 };
      const before = await resources();
      await cargo(engineer, 'chacau', 'fuel', 'load', amount);
      await flyShuttle(engineer, 'chacau', toShipId);
      await cargo(engineer, 'chacau', 'fuel', 'unload', amount);
      const after = await resources();
      return { shuttleId: 'chacau', amount, from: 'refinery-124', to: toShipId,
        refineryBefore: before['refinery-124'].fuel, refineryAfter: after['refinery-124'].fuel,
        targetBefore: before[toShipId].fuel, targetAfter: after[toShipId].fuel };
    }

    const attackRef = db.doc(`sessions/${sessionId}/wolfAttackState/current`);
    const attackState = async () => { const snapshot = await attackRef.get(); return snapshot.exists ? snapshot.data() : null; };
    const eo = byRole('executive-officer');
    const wingCommander = byRole('wing-commander');
    async function chooseFresh(actor, readName, readData, choose) {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const view = await accepted(actor, readName, readData);
        if (view.eligible !== true) return { eligible: false, reason: view.reason ?? null };
        const [name, data] = choose(view);
        const reply = await call(actor, name, data);
        if (reply.status === 200) {
          const replay = await accepted(actor, name, data);
          assert.deepEqual(withoutStatus(replay), withoutStatus(reply.result), `${name} changed its exact receipt on retry.`);
          return { eligible: true, result: reply.result, view };
        }
        if (!/stale/i.test(reply.error?.message ?? '') || attempt === 3) assert.fail(`${name}: ${reply.error?.message}`);
      }
      return undefined;
    }
    async function runAttack(number) {
      const attack = { number };
      const windowDoc = (await db.doc(`sessions/${sessionId}/wolfAttackWindow/current`).get()).data();
      await accepted(gm, 'setWolfAttackWindow', { instanceId, requestId: randomUUID(),
        expectedRevision: windowDoc?.revision ?? 0, status: 'due' });
      const preparationDoc = (await db.doc(`sessions/${sessionId}/wolfAttackPreparation/current`).get()).data();
      // The printed first attack: ten fighter wings and five assault transports.
      const shipIds = [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')];
      const staged = await accepted(gm, 'stageWolfAttackPreparation', { instanceId, requestId: randomUUID(),
        expectedRevision: preparationDoc?.revision ?? 0, turn: (await now()).currentTurn, shipIds, targetMode: 'pre-rolled',
        targetAssignments: [], modifiers: [], notes: '' });
      const declareRequest = { instanceId, requestId: randomUUID(), expectedRevision: staged.revision };
      const declared = await accepted(gm, 'declareWolfAttack', declareRequest);
      assert.deepEqual(withoutStatus(await accepted(gm, 'declareWolfAttack', declareRequest)), withoutStatus(declared));
      attack.attackId = declared.attackId ?? null;
      attack.composition = shipIds;
      await waitFor(attackState, (state) => state?.currentStep && state.currentStep !== 'declared', `attack ${number} targeting`);
      // Force Field (if offered), Command and Control, and every charged fighter source.
      attack.choices = [];
      const forceField = await call(byRole('admiral'), 'getWolfForceFieldChoice', {});
      if (forceField.status === 200 && forceField.result.choiceStatus === 'pending') {
        await exactly(byRole('admiral'), 'commitWolfForceFieldChoice', { requestId: randomUUID(),
          expectedTurn: forceField.result.turn, expectedRevision: forceField.result.revision, targetShipId: 'aegis' });
        attack.choices.push('force-field');
      }
      attack.cnc = await chooseFresh(eo, 'getAegisCommandAndControl', {}, (view) => ['passAegisCommandAndControl',
        { requestId: randomUUID(), expectedTurn: view.turn, expectedRevision: view.revision }]);
      // C4A.4: every charged Fighter Bay launches its craft (AEGIS Alpha and Bravo, the PDF Escort Wing, Maliades).
      for (const wingId of ['fighter-wing-alpha', 'fighter-wing-bravo']) {
        attack[wingId] = await chooseFresh(wingCommander, 'getAegisFighterWingLaunch', { wingId },
          (view) => ['launchAegisFighterWing', { wingId, requestId: randomUUID(),
            expectedTurn: view.turn, expectedRevision: view.revision, expectedWingRevision: view.wingRevision }]);
      }
      attack.alpha = attack['fighter-wing-alpha'];
      // The PDF Escort Wing and Maliades are sources only when the attack registered them as battle-table craft.
      const craftActions = (await attackState())?.battleTableCraftActions ?? [];
      const registered = (craftId) => craftActions.some((action) => action?.craftId === craftId);
      attack.pdf = !registered('pdf-escort-fighter-wing') ? { eligible: false, reason: 'not-registered' } : await chooseFresh(
        byRole('refinery-124-pdf-colonel'), 'getPdfEscortWingLaunch', {},
        (view) => ['launchPdfEscortWing', { requestId: randomUUID(), expectedTurn: view.turn,
          expectedRevision: view.revision, expectedWingRevision: view.wingRevision }]);
      attack.maliades = !registered('maliades') ? { eligible: false, reason: 'not-registered' } : await chooseFresh(
        byRole('dione-engineer'), 'getDioneMaliadesLaunch', {},
        (view) => ['launchDioneMaliades', { requestId: randomUUID(), expectedTurn: view.turn, expectedRevision: view.revision }]);
      const targeting = await waitFor(attackState, (state) => state?.calculationReceipt?.targeting?.rolls?.length > 0 ||
        ['long-range', 'medium-range', 'short-range', 'boarding', 'resolved'].includes(state?.currentStep), `attack ${number} d8 targeting`);
      // The server receipt names the target ring its die used: the expansion ring adds the Capybara (d8, 8 rerolls).
      attack.targetRing = targeting.calculationReceipt?.targeting?.ring ?? null;
      attack.targeting = (targeting.calculationReceipt?.targeting?.rolls ?? []).map(({ shipId, initialDie, printedRerolls, finalDie, target }) =>
        ({ wolf: shipId, initialDie, printedRerolls: printedRerolls ?? [], finalDie, target }));
      // Each range: the launched wing, the Boa and the EO make their ordinary choices.
      attack.ranges = [];
      for (const range of ['long-range', 'medium-range', 'short-range']) {
        await waitFor(attackState, (state) => state?.currentStep === range || ['boarding', 'resolved'].includes(state?.currentStep) ||
          state?.status === 'resolved', `${range} ${number}`, 120_000);
        if ((await attackState()).currentStep !== range) break;
        const entry = { range };
        for (const wingId of ['fighter-wing-alpha', 'fighter-wing-bravo']) {
          if (!attack[wingId]?.eligible) continue;
          const reply = await call(wingCommander, 'getWolfFighterRangeActionChoice', { sourceId: wingId, range });
          if (reply.status !== 200 || reply.result.choiceStatus === 'committed' || !reply.result.fighters?.length) {
            entry[wingId] = reply.status === 200 ? (reply.result.choiceStatus ?? 'none') : reply.error?.message; continue;
          }
          const view = reply.result;
          const targets = view.targets ?? [];
          await exactly(wingCommander, 'commitWolfFighterRangeActionChoice', { sourceId: wingId, range,
            requestId: randomUUID(), expectedTurn: view.turn, expectedRevision: view.revision,
            ...(range === 'medium-range'
              ? { actions: targets.length ? view.fighters.map(({ fighterIndex }, index) => ({ fighterIndex, kind: 'attack',
                targetContactId: targets[index % targets.length].instanceId })) : [] }
              : { fighterIndexes: view.fighters.map(({ fighterIndex }) => fighterIndex) }) });
          entry[wingId] = view.fighters.length;
        }
        for (const [sourceId, roleId] of [['pdf-escort-fighter-wing', 'refinery-124-pdf-colonel'], ['maliades', 'dione-engineer']]) {
          if (!(sourceId === 'maliades' ? attack.maliades : attack.pdf)?.eligible) continue;
          const actor = byRole(roleId);
          const reply = await call(actor, 'getWolfEscortRangeActionChoice', { sourceId, range });
          if (reply.status !== 200 || reply.result.choiceStatus === 'committed') {
            entry[sourceId] = reply.status === 200 ? reply.result.choiceStatus : reply.error?.message; continue;
          }
          const view = reply.result;
          const targets = view.targets ?? [];
          const fighters = view.fighters ?? [];
          await exactly(actor, 'commitWolfEscortRangeActionChoice', { sourceId, range, requestId: randomUUID(),
            expectedTurn: view.turn, expectedRevision: view.revision,
            ...(range === 'medium-range'
              ? { actions: targets.length ? (sourceId === 'maliades' ? [{ kind: 'attack', targetContactId: targets[0].instanceId }]
                : fighters.map(({ fighterIndex }, index) => ({ fighterIndex, kind: 'attack',
                  targetContactId: targets[index % targets.length].instanceId }))) : [] }
              : sourceId === 'maliades' ? { targetContactIds: targets.slice(0, 2).map(({ instanceId }) => instanceId) }
                : { fighterIndexes: fighters.map(({ fighterIndex }) => fighterIndex) }) });
          entry[sourceId] = sourceId === 'maliades' ? 'committed' : fighters.length;
        }
        for (const [sourceId, actor] of [['highwall', byRole('icebreaker-miner')]]) {
          const support = await call(actor, 'getWolfRangeSupportActionChoice', { sourceId, range });
          if (support.status !== 200 || support.result.choiceStatus === 'committed') continue;
          const view = support.result;
          const use = view.eligible === true && view.actionAvailable === true;
          await exactly(actor, 'commitWolfRangeSupportActionChoice', { sourceId, range, requestId: randomUUID(),
            expectedTurn: view.turn, expectedRevision: view.revision, use });
          entry[sourceId] = use ? 'used' : 'passed';
        }
        const boa = await call(recycler, 'getWolfRangeSupportActionChoice', { sourceId: 'boa', range });
        if (boa.status === 200 && boa.result.eligible === true && boa.result.choiceStatus !== 'committed') {
          await exactly(recycler, 'commitWolfRangeSupportActionChoice', { sourceId: 'boa', range, requestId: randomUUID(),
            expectedTurn: boa.result.turn, expectedRevision: boa.result.revision, use: false });
          entry.boa = 'passed';
        } else entry.boa = boa.status === 200 ? (boa.result.reason ?? 'not-eligible') : boa.error?.message;
        const choice = await accepted(eo, 'getWolfRangeActionChoice', {});
        if (choice.choiceStatus !== 'committed' && (await attackState()).currentStep === range) {
          const actionIds = choice.eligibleActions.map(({ actionId }) => actionId);
          const committed = await accepted(eo, 'commitWolfRangeActionChoice', { requestId: randomUUID(),
            expectedTurn: choice.turn, expectedRevision: choice.revision, range, actionIds });
          entry.eo = { actionIds, status: committed.choiceStatus };
          if (committed.choiceStatus === 'targets-required') {
            const view = await accepted(eo, 'getWolfRangeActionChoice', {});
            const live = view.contacts.filter((contact) => contact.available).map(({ contactId }) => contactId);
            await accepted(eo, 'assignWolfRangeTargets', { requestId: randomUUID(), expectedTurn: view.turn,
              expectedRevision: view.revision, range, assignments: view.hitSlots.map(({ actionId, count }) =>
                ({ actionId, contactIds: live.slice(0, Math.min(count, live.length)) })) });
          }
        }
        attack.ranges.push(entry);
      }
      // Boarding: every special and defence choice the server offers a current actor.
      attack.boarding = [];
      for (let pass = 0; pass < 400; pass += 1) {
        const state = await attackState();
        if (state?.status === 'resolved') break;
        if (state?.currentStep !== 'boarding') { await delay(300); continue; }
        let progressed = false;
        for (const actor of [gm, eo, byRole('admiral'), ...f.players]) {
          const special = await call(actor, 'getWolfBoardingSpecialChoice', actor === gm ? { instanceId } : {});
          if (special.status !== 200 || special.result.type !== 'wolf-boarding-special-choice-view') continue;
          const view = special.result, option = view.choice;
          let decision;
          if (option.kind === 'commander') decision = { kind: 'commander', targetShipId: option.targets[0]?.targetShipId ?? null };
          else if (option.kind === 'relocation') decision = { kind: 'relocation', craftId: option.craftId, targetShipId: null,
            expectedControlRevision: option.controlRevision };
          else if (option.kind === 'militia') decision = { kind: 'militia', targetShipId: option.targetShipId,
            militiaDoubleTeams: option.doubleDiceAvailable, militiaFrontLineDice: 0 };
          else if (option.kind === 'reroll') decision = { kind: 'reroll', source: option.source, targetShipId: option.targetShipId,
            dieIndexes: [] };
          else decision = { kind: 'commander-ruling', targetShipId: option.targetShipId,
            rulingText: 'The unresolved Commander consequence is contained for this attack.' };
          await exactly(actor, 'commitWolfBoardingSpecialChoice', { requestId: randomUUID(), expectedTurn: view.turn,
            expectedRevision: view.revision, choice: decision, ...(decision.kind === 'commander-ruling' ? { instanceId } : {}) });
          attack.boarding.push({ special: option.kind, role: roleOf(actor) });
          progressed = true; break;
        }
        if (progressed) continue;
        for (const actor of f.players) {
          const defence = await call(actor, 'getWolfBoardingDefenceChoice', {});
          if (defence.status !== 200 || defence.result.choiceStatus !== 'pending') continue;
          const view = defence.result;
          await exactly(actor, 'commitWolfBoardingDefenceChoice', { requestId: randomUUID(), expectedTurn: view.turn,
            expectedRevision: view.revision, targetShipId: view.targetShipId,
            securityTeams: view.availableSecurityTeams });
          attack.boarding.push({ defence: view.targetShipId, role: roleOf(actor) });
          progressed = true; break;
        }
        if (!progressed) await delay(500);
      }
      const resolved = await waitFor(attackState, (state) => state?.status === 'resolved', `attack ${number} resolved`, 120_000);
      attack.fleetDamage = (resolved.calculationReceipt.fleetDamage ?? []).map(({ target, amount, state }) =>
        ({ target, amount, destroyed: state?.destroyed ?? null }));
      attack.survivingWolves = resolved.calculationReceipt.survivingWolfShips?.length ?? null;
      attack.revision = resolved.revision;
      return { attack, resolved };
    }

    // ================= C4.1: d8 targeting and combat =================
    const attacks = [];
    let scrapPickup;
    async function combat(number) {
      const { attack, resolved } = await runAttack(number);
      attack.cycle = resolved.turn;
      attacks.push(attack);
      record(`attack ${number} resolved`, { cycle: attack.cycle, fleetDamage: attack.fleetDamage, targeting: attack.targeting });
      await acknowledgeAlerts(`after attack ${number}`);
      await delay(2_000);
      attack.destroyedShips = FLEET.filter(() => false);
      for (const shipId of FLEET) if ((await now()).shipDamage?.[shipId]?.destroyed) attack.destroyedShips.push(shipId);
      if (attack.destroyedShips.includes('capybara')) {
        // A genuine combat outcome: the Capybara stages after combat cannot continue in this session.
        throw new DicePreconditionMiss(`the Capybara survives attack ${number}`, { attack: number,
          attackId: attack.attackId, targeting: attack.targeting, fleetDamage: attack.fleetDamage,
          destroyedShips: attack.destroyedShips });
      }
      // A ship that took three or more damage and survived offers one Scrap pickup. The Macaw
      // collects where it can dock: its own Capybara first, else a ship with a working shuttle bay.
      const damage = (await now()).shipDamage ?? {};
      const pickups = attack.fleetDamage.filter(({ target, amount }) => amount >= 3 && !attack.destroyedShips.includes(target))
        .sort((a, b) => (b.target === 'capybara') - (a.target === 'capybara'));
      const pickup = pickups.find(({ target }) => target === 'capybara' ||
        !damage[target]?.damagedSystemIds?.includes('shuttle-bay')) ?? pickups[0];
      attack.scrapPickups = pickups.map(({ target, amount }) => ({ target, amount }));
      await capybaraFirstAid(number);
      if (pickup && !scrapPickup) scrapPickup = { ...pickup, attackId: resolved.attackId, cycle: resolved.turn };
      await writeEvidence();
    }
    // ================= C4B.3: the attack Scrap pickup and Macaw repair spend =================
    // Run in the Coordination window right after the attack that left the pickup, so the
    // Macaw can first restore the Capybara's own damaged Jump Drive before the next Reactor.
    async function macawRepair(entry, label, systemPreference, maxSystems = 1) {
      const state = await now();
      const host = state.shuttleDockings.find((docking) => docking.shuttleId === 'macaw').shipId;
      const damaged = state.shipDamage?.[host]?.damagedSystemIds ?? [];
      // Up to two consoles on one ship, one Scrap each, preferring the systems the fleet needs to move.
      const ordered = [...systemPreference.filter((id) => damaged.includes(id)), ...damaged.filter((id) => !systemPreference.includes(id))];
      // At most two consoles per ship per cycle; a dismantled console there this cycle counts.
      const ledger = state.macawRepairs;
      const usedIds = ledger?.cycle === state.currentTurn
        ? ledger.hosts.filter(({ shipId }) => shipId === host).flatMap(({ systemIds }) => systemIds) : [];
      const usedHere = usedIds.length;
      // A console the Macaw already worked on this cycle (a dismantled one included) cannot be chosen again.
      const systemIds = ordered.filter((id) => !usedIds.includes(id)).slice(0, Math.min(maxSystems, 2 - usedHere, state.shipResources.capybara.scrap ?? 0));
      if (!systemIds.length) {
        entry[label] = { host, usedHere, skipped: !ordered.length ? 'no damage at the Macaw host'
          : usedHere >= 2 ? 'two consoles already used at this ship this cycle' : 'no Capybara Scrap' };
        return;
      }
      const repair = { requestId: randomUUID(), expectedControlRevision: state.shuttleControl.macaw.revision,
        expectedRepairRevision: state.macawRepairs?.revision ?? 0, expectedCycle: state.currentTurn,
        expectedHostShipId: host, systemIds };
      const repaired = await exactly(captain, 'repairConsolesFromMacaw', repair);
      entry[label] = { host, systemIds: repaired.first.systemIds, scrapBefore: state.shipResources.capybara.scrap,
        scrapRemaining: repaired.first.scrapRemaining, replay: repaired.replay,
        stillDamaged: (await now()).shipDamage?.[host]?.damagedSystemIds ?? [] };
    }
    let deferredRepair = false;
    const firstAid = [];
    /** Right after an attack: the docked Macaw restores the Capybara's Reactor and Jump Drive, without which it cannot jump. */
    async function capybaraFirstAid(number) {
      const state = await now();
      const docked = state.shuttleDockings.find((docking) => docking.shuttleId === 'macaw').shipId;
      const needed = ['reactor', 'jump-drive'].filter((id) => state.shipDamage?.capybara?.damagedSystemIds?.includes(id));
      if (docked !== 'capybara' || needed.length === 0) return;
      const entry = {};
      await macawRepair(entry, 'repair', ['reactor', 'jump-drive'], needed.length);
      if (!entry.repair.systemIds) return;
      firstAid.push({ afterAttack: number, ...entry.repair });
      record('Macaw first aid on the Capybara', entry.repair);
    }
    async function scrapAndRepair() {
      const entry = {};
      // 1. The Capybara's own Reactor and Jump Drive were restored right after the attack (capybaraFirstAid).
      if (firstAid.length) entry.capybaraRepair = firstAid;
      // 2. The Scrap pickup, collected by the Macaw where it docks.
      const target = scrapPickup.target;
      entry.pickup = scrapPickup;
      if ((await now()).shuttleDockings.find((docking) => docking.shuttleId === 'macaw').shipId !== target) {
        entry.flight = await flyShuttle(captain, 'macaw', target);
      }
      const scrapBefore = (await resources()).capybara.scrap;
      const cargoBefore = (await now()).shuttleCargo?.macaw?.scrap ?? 0;
      const collect = { attackId: scrapPickup.attackId, requestId: randomUUID(), action: 'collect-scrap',
        shuttleId: 'macaw', targetShipId: target };
      const collected = await exactly(captain, 'resolveWolfAttackAftermath', collect);
      entry.collect = { status: collected.first.status, replay: collected.replay,
        capybaraScrapBefore: scrapBefore, capybaraScrapAfter: (await resources()).capybara.scrap,
        macawCargoBefore: cargoBefore, macawCargoAfter: (await now()).shuttleCargo?.macaw?.scrap ?? 0 };
      entry.secondCollectionDenied = await denied(recycler, 'resolveWolfAttackAftermath',
        { ...collect, requestId: randomUUID(), shuttleId: 'boa' });
      // 3. If nothing was repaired yet, the Macaw repairs its current host. A second host in one
      // cycle needs a fuelled Macaw (the dismantled Capybara is already this cycle's host), so an
      // unfuelled Macaw repairs at the pickup ship in the next Coordination window instead.
      const ledger = (await now()).macawRepairs;
      const host = (await now()).shuttleDockings.find((docking) => docking.shuttleId === 'macaw').shipId;
      const usedHosts = ledger?.cycle === (await now()).currentTurn ? ledger.hosts.map(({ shipId }) => shipId) : [];
      if (!entry.capybaraRepair || !entry.capybaraRepair.length) {
        if (usedHosts.length === 0 || usedHosts.includes(host) || (await now()).shuttleFuelled?.macaw === true) {
          await macawRepair(entry, 'repair', ['jump-drive', 'reactor']);
        } else {
          entry.repair = { host, deferred: 'a second Macaw host this cycle needs fuel; repaired next cycle', usedHosts };
          deferredRepair = true;
        }
      }
      Object.assign(stage('C4B.3 #309'), { status: 'met', cycle: (await now()).currentTurn, ...entry });
      record('C4B.3 Scrap path', stage('C4B.3 #309'));
      evidence.screens.macawAfterScrap = await screenshotConsole(members.captain, '/shuttles/macaw', 'c4b3-macaw-console');
      await writeEvidence();
    }

    // The facilitator makes the first Wolf-attack window due in cycle 1, after the mission.
    await combat(1);
    if (scrapPickup) await scrapAndRepair();
    // ================= Cycle 2: maintenance, then a second attack only if no Scrap pickup yet =================
    await advanceCycle(1);
    const cycleTwoMaintenance = await maintainFleet(2);
    // #530 round 2: a ship lost to its own cycle-2 maintenance dice keeps its loss in the evidence.
    evidence.cycleTwoMaintenance = cycleTwoMaintenance.map(({ shipId, charged, skippedDamaged, production, out, outAfterStep }) =>
      ({ shipId, charged, skippedDamaged, production, out: out ?? null, outAfterStep: outAfterStep ?? null }));
    await openAirspace(2);
    if (deferredRepair) {
      await macawRepair(stage('C4B.3 #309'), 'repairNextCycle', ['jump-drive', 'reactor']);
      record('C4B.3 deferred Macaw repair', stage('C4B.3 #309').repairNextCycle);
    }
    if (!scrapPickup) {
      await combat(2);
      if (scrapPickup) await scrapAndRepair();
      else Object.assign(stage('C4B.3 #309'), { status: 'partly met', pickup: null,
        reason: 'no attack left a surviving ship with three or more damage' });
    }
    for (const attack of attacks) assert.deepEqual(attack.targetRing, [...EXPANDED_WOLF_TARGET_RING], 'The receipt used the expansion d8 ring.');
    const rolls = attacks.flatMap(({ targeting }) => targeting);
    assert.ok(rolls.length > 0, 'The server rolled targeting.');
    for (const roll of rolls) {
      assert.ok(roll.finalDie >= 1 && roll.finalDie <= 7, 'Every final target die maps into the seven-ship ring.');
      assert.ok(roll.printedRerolls.every((die) => die === 8), 'Only an 8 rerolls on the d8.');
      assert.equal(roll.target, EXPANDED_WOLF_TARGET_RING[roll.finalDie - 1]);
    }
    Object.assign(stage('C4.1 #311'), { status: 'met', cycles: attacks.map(({ cycle }) => cycle), attacks, dieFaces: 8,
      targetRing: attacks[0].targetRing,
      eightsRerolled: rolls.reduce((sum, roll) => sum + roll.printedRerolls.length, 0),
      dieValuesSeen: [...new Set(rolls.flatMap((roll) => [roll.initialDie, ...roll.printedRerolls]))].sort(),
      targetsHit: [...new Set(rolls.map((roll) => roll.target))].sort(),
      capybaraTargeted: rolls.some((roll) => roll.target === 'capybara') });
    // C4A.4: the AEGIS Fighter Bay path at the combat table.
    const alphaLaunch = attacks.find((attack) => attack.alpha?.eligible)?.alpha;
    Object.assign(stage('C4A.4 #306'), alphaLaunch
      ? { status: 'met', cycle: attacks.find((attack) => attack.alpha?.eligible).cycle, bay: 'fighter-bay-alpha', actorRole: 'wing-commander',
        launch: alphaLaunch.result?.status ?? null, launched: alphaLaunch.result?.launched ?? null,
        wingRevision: alphaLaunch.result?.wingRevision ?? null,
        launches: attacks.map((attack) => ({ cycle: attack.cycle, alpha: attack['fighter-wing-alpha']?.result?.status ?? attack['fighter-wing-alpha']?.reason,
          bravo: attack['fighter-wing-bravo']?.result?.status ?? attack['fighter-wing-bravo']?.reason,
          pdf: attack.pdf?.result?.status ?? attack.pdf?.reason, maliades: attack.maliades?.result?.status ?? attack.maliades?.reason })),
        ranges: attacks[0].ranges }
      : { status: 'partly met', reason: 'no attack offered an eligible AEGIS Fighter Bay launch', views: attacks.map((a) => a.alpha) });
    await writeEvidence();

    // ================= C4.2: the paid fleet jump =================
    {
      // Fuel logistics: the Refinery 124 Engineer's Chacau carries refined fuel to the Capybara.
      const upgrades = (await now()).shipUpgrades ?? {};
      const cost = (shipId) => jumpFuelCost(shipId, 'short', (upgrades[shipId] ?? []).includes('jump-drive'));
      const capybaraState = await now();
      const capybaraCanJump = !(await shipOut('capybara')) &&
        !capybaraState.shipDamage?.capybara?.damagedSystemIds?.includes('jump-drive') &&
        capybaraState.maintenanceCycles?.capybara?.charges?.includes('jump-drive');
      const ferry = capybaraCanJump && !CAPYBARA_STAYS
        ? await ferryFuel('capybara', Math.max(0, cost('capybara') - (await resources()).capybara.fuel))
        : { skipped: CAPYBARA_STAYS ? 'the Capybara crew chose to stay behind'
          : 'the Capybara Jump Drive is damaged or uncharged this cycle' };
      const stock = await resources();
      const state = await now();
      const reason = async (shipId) => (await shipOut(shipId)) ??
        (state.shipDamage?.[shipId]?.damagedSystemIds?.includes('jump-drive') ? 'jump-drive-damaged'
          : !state.maintenanceCycles?.[shipId]?.charges?.includes('jump-drive') ? 'jump-drive-uncharged'
            : stock[shipId].fuel < cost(shipId) ? 'fuel-short' : null);
      const blockers = Object.fromEntries(await Promise.all(FLEET.map(async (shipId) => [shipId, await reason(shipId)])));
      // PC10_8_CAPYBARA_STAYS=1: the Capybara crew chooses to stay behind although it could jump (a table choice).
      if (CAPYBARA_STAYS && blockers.capybara === null) blockers.capybara = 'crew-chose-to-stay';
      const ships = FLEET.filter((shipId) => blockers[shipId] === null);
      const stayed = FLEET.filter((shipId) => blockers[shipId] !== null)
        .map((shipId) => ({ shipId, reason: blockers[shipId], fuel: stock[shipId].fuel, cost: cost(shipId) }));
      // #530: the attacks' or cycle-2 maintenance's own dice can leave no ship able to jump: destroyed,
      // a damaged Jump Drive, or a Jump Drive cycle-2 maintenance skipped because it was damaged. When that alone keeps every
      // ship back (in STAYS the Capybara stays by choice), this attempt is a dice miss and the parent
      // starts a fresh session; any other reason still fails the assertion below.
      if (secondJumpBlockedByCombatAlone({ ships, stayed, cycleTwoMaintenance, capybaraStays: CAPYBARA_STAYS })) {
        throw new DicePreconditionMiss('the attacks and cycle-2 maintenance dice leave at least one ship able to make the second jump', {
          stayed, attacks: attacks.map(({ cycle, attackId, fleetDamage }) => ({ cycle, attackId, fleetDamage })) });
      }
      // Prefer the Capybara in the jump; if combat left it unable, the ships that can still jump go.
      assert.ok(ships.length > 0, `No ship can make the second jump: ${JSON.stringify(stayed)}`);
      const secondJump = await jumpFleet(SECOND_JUMP, 'cycle 2', ships);
      // Ships that could not jump stay behind; the facilitator confirms the physical partition.
      let partition = null;
      if (stayed.length) {
        const request = { instanceId, requestId: randomUUID(), expectedNavigationRevision: (await navigation()).revision ?? 0 };
        const confirmed = await exactly(gm, 'confirmFleetPartition', request);
        partition = { status: confirmed.first.status ?? null, replay: confirmed.replay };
      }
      const groupsAfter = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) => doc.data());
      const movedGroup = groupsAfter.find((group) => group.vesselIds.includes(ships[0]));
      assert.ok(movedGroup.vesselIds.every((shipId) => ships.includes(shipId)), 'The moved group holds only the ships that jumped.');
      assert.ok(secondJump.every(({ fuelSpent }) => fuelSpent > 0), 'Every ordinary jump paid fuel.');
      Object.assign(stage('C4.2 #312'), { status: 'met', cycle: 2, destination: SECOND_JUMP, jumps: secondJump, ferry, stayed, partition,
        capybaraJumped: ships.includes('capybara'),
        groups: groupsAfter.map(({ id, vesselIds }) => ({ id, vesselIds })) });
    }
    await writeEvidence();

    // ================= C4.3: reconnect and sparse roster =================
    {
      const entry = {};
      const before = await now();
      // A real browser loses its backend, reloads its cached view, then recovers the same game.
      await members.recycler.partition();
      await members.recycler.reload();
      const cached = await members.recycler.persisted();
      entry.cachedSessionMatches = cached?.sessionId === sessionId;
      await members.recycler.heal();
      const recovered = await members.recycler.until('recycler recovered live', (s) => s.sessionId === sessionId &&
        s.assignedRoleId === 'capybara-recycler' && s.connection === 'live' && s.freshness === 'server', 120_000);
      entry.recycler = { boaScrap: recovered.shuttleCargo?.boa?.scrap ?? null, expected: before.shuttleCargo?.boa?.scrap ?? null };
      assert.equal(entry.recycler.boaScrap, entry.recycler.expected, 'The recovered browser shows the committed Boa cargo.');
      // Sparse roster: two crew leave; the game keeps running for the rest and the GM still acts.
      // The two leavers are crew of ships still in play (a destroyed ship's crew is fleeing it).
      const candidates = ['quellon-engineer', 'shepherd-engineer', 'icebreaker-miner', 'refinery-124-pdf-colonel', 'dione-captain', 'admiral'];
      const leavers = [];
      for (const roleId of candidates) {
        const player = (await db.doc(`sessions/${sessionId}/players/${byRole(roleId).localId}`).get()).data();
        if (!player?.escapeState?.status && player?.activeConsoleRoleId === roleId) leavers.push(byRole(roleId));
        if (leavers.length === 2) break;
      }
      assert.equal(leavers.length, 2, 'Two live crew members can leave and return.');
      for (const actor of leavers) await accepted(actor, 'disconnectFromSession', {});
      const sparse = await accepted(byRole('icebreaker-engineer'), 'refreshPresence', {});
      entry.sparseRefresh = sparse?.status ?? 'ok';
      const scrapBefore = (await resources()).capybara.scrap;
      const presence = await accepted(gm, 'getSessionPresence', { instanceId });
      entry.presence = { connectedPlayers: presence.connectedPlayers ?? null };
      // The original participants resume their own seats.
      for (const actor of leavers) {
        const resumed = await accepted(actor, 'resumeSession', {});
        await accepted(actor, 'refreshPresence', { activeConsoleRoleId: roleOf(actor) });
        assert.equal(resumed.session.id, sessionId);
      }
      const after = await now();
      entry.unchanged = { capybaraScrap: after.shipResources.capybara.scrap === scrapBefore,
        currentTurn: after.currentTurn === before.currentTurn, phase: after.phase };
      const seats = (await db.collection(`sessions/${sessionId}/players`).get()).docs
        .filter((doc) => leavers.map((a) => a.localId).includes(doc.id))
        .map((doc) => ({ role: doc.get('assignedRoleId'), connected: doc.get('connected'), console: doc.get('activeConsoleRoleId') }));
      entry.resumedSeats = seats;
      Object.assign(stage('C4.3 #313'), { status: 'met', cycle: after.currentTurn, ...entry });
      evidence.screens.recyclerAfterReconnect = await screenshotConsole(members.recycler, '/shuttles/boa', 'c43-boa-recovered');
      record('C4.3 reconnect and sparse roster', stage('C4.3 #313'));
    }

    // ================= C4.4: reconcile =================
    const final = await now();
    const others = Object.entries(evidence.tickets).filter(([id]) => id !== 'C4.4 #314');
    Object.assign(stage('C4.4 #314'), { status: others.every(([, t]) => t.status === 'met') ? 'met' : 'partly met',
      sameSession: true, finalCycle: final.currentTurn, phase: final.phase,
      perTicket: Object.fromEntries(others.map(([id, t]) => [id, t.status])),
      browserCallables: Object.fromEntries(Object.entries(members).map(([name, member]) => [name,
        member.callableResponses.reduce((summary, { name: callable, httpStatus, error }) => {
          const key = `${callable}:${httpStatus}${error ? `:${error.status}` : ''}`;
          summary[key] = (summary[key] ?? 0) + 1; return summary;
        }, {})])),
      heartbeatFailures: f.heartbeatFailures.length, browserErrors: [...members.captain.errors, ...members.recycler.errors].slice(0, 20) });
    record('C4 stages complete', stage('C4.4 #314'));
    await writeEvidence();

    // =====================================================================
    // H1 / H2 / V2 / H3.3: the SAME session continues to the Deep Nebula ending.
    // =====================================================================
    // HTTP actors' ID tokens are an hour old by the end of a real-clock run; the
    // ordinary SDK refreshes them, so the runner refreshes its HTTP actors the same way.
    let tokensRefreshedAt = Date.now();
    async function refreshTokens(label) {
      if (Date.now() - tokensRefreshedAt < 25 * 60_000) return;
      let refreshed = 0;
      for (const actor of [gm, ...f.extraGms.map(({ actor: extra }) => extra), ...f.players, ...(f.press ? [f.press] : [])]) {
        const member = browserOf(actor);
        if (member) { actor.idToken = (await member.token()).idToken; refreshed += 1; continue; }
        if (!actor.refreshToken) continue;
        const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_AUTH_EMULATOR_PORT}/securetoken.googleapis.com/v1/token?key=${project}`,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: actor.refreshToken }) });
        assert.equal(reply.status, 200, 'Auth emulator token refresh');
        const body = await reply.json();
        actor.idToken = body.id_token; actor.refreshToken = body.refresh_token; refreshed += 1;
      }
      tokensRefreshedAt = Date.now();
      record('refreshed actor ID tokens', { label, refreshed });
    }

    // Facilitator provisioning through the GM console's ordinary controls (counter batches of at
    // most twelve clicks, full repair). Every use is recorded; none is hidden as a game result.
    const provisioning = [];
    evidence.provisioning = provisioning;
    async function counter(shipId, change, label, actor = gm, actorInstanceId = instanceId) {
      const { counter: kind, resourceId, amount } = change;
      let remaining = amount;
      const replies = [];
      while (remaining !== 0) {
        const count = Math.min(12, Math.abs(remaining));
        const steps = Array(count).fill(Math.sign(remaining));
        const reply = await accepted(actor, 'applyShipCounterSteps', { instanceId: actorInstanceId, shipId, counter: kind,
          ...(resourceId ? { resourceId } : {}), steps, requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) });
        assert.notEqual(reply.status, 'stale', `${label}: counter batch went stale`);
        replies.push(reply.amount);
        remaining -= Math.sign(remaining) * count;
      }
      provisioning.push({ label, shipId, counter: kind, resourceId: resourceId ?? null, amount, cycle: (await now()).currentTurn,
        finalAmount: replies.at(-1) ?? null });
    }
    async function gmRepair(shipId, label) {
      const before = (await now()).shipDamage?.[shipId]?.damagedSystemIds ?? [];
      if (!before.length) return;
      await grant(shipId);
      await exactly(gm, 'repairAllShipDamage', { instanceId, shipId, requestId: randomUUID(),
        expectedRevision: await vesselRevision(shipId) });
      provisioning.push({ label, shipId, repair: before, cycle: (await now()).currentTurn });
    }
    const liveShips = async () => {
      const out = [];
      for (const shipId of FLEET) if (!(await shipOut(shipId))) out.push(shipId);
      return out;
    };
    const longCost = async (shipId) => jumpFuelCost(shipId, 'long', ((await now()).shipUpgrades?.[shipId] ?? []).includes('jump-drive'));
    /** Before a continuation cycle's maintenance: full rations, a working drive and Reactor, unrest held below mutiny. */
    async function provision(cycle) {
      for (const shipId of await liveShips()) {
        if ((await now()).shipDamage?.[shipId]?.destroyed) continue;
        const damaged = (await now()).shipDamage?.[shipId]?.damagedSystemIds ?? [];
        if (damaged.includes('jump-drive') || damaged.includes('reactor')) await gmRepair(shipId, `cycle ${cycle} drive/Reactor repair`);
        const stock = (await resources())[shipId];
        const rule = MAINTENANCE_RULES[shipId];
        for (const [resourceId, need] of [['food', rule.food[2]], ['water', rule.water[2]]]) {
          const short = need - (stock[resourceId] ?? 0);
          if (short > 0) await counter(shipId, { counter: 'resource', resourceId, amount: short }, `cycle ${cycle} ${resourceId} for ${shipId}`);
        }
        // A mutiny (unrest 8) would close the ship before its long jump; hold unrest at 5 before the check.
        const unrest = (await now()).shipUnrest?.[shipId] ?? 0;
        if (unrest > 5) await counter(shipId, { counter: 'unrest', amount: 5 - unrest }, `cycle ${cycle} unrest hold for ${shipId}`);
      }
    }
    /** In Coordination, after the Reactor has burned its fuel: one long jump of fuel for each ship still to jump. */
    async function provisionFuel(cycle, ships) {
      for (const shipId of ships) {
        const short = (await longCost(shipId)) - ((await resources())[shipId].fuel ?? 0);
        if (short > 0) await counter(shipId, { counter: 'resource', resourceId: 'fuel', amount: short }, `cycle ${cycle} fuel for ${shipId}`);
      }
    }
    const riotRepair = async (shipId) => {
      const damaged = (await now()).shipDamage?.[shipId]?.damagedSystemIds ?? [];
      if (damaged.includes('jump-drive') || damaged.includes('reactor')) await gmRepair(shipId, `${shipId} riot damage before its Reactor step`);
    };

    // Deep Nebula reads.
    const fleetGroups = async () => (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) => doc.data());
    const groupOf = async (shipId) => (await fleetGroups()).find((group) => group.vesselIds.includes(shipId))?.id;
    const nebulaState = async () => (await db.doc(`sessions/${sessionId}/serverState/nebulaJumps`).get()).data() ?? null;
    const scanMarks = async () => (await db.collection(`sessions/${sessionId}/deepNebulaScans`).get()).size;
    async function gmNebulaView(label) {
      const groups = {};
      for (const group of await fleetGroups()) {
        const view = await accepted(gm, 'getNebulaJumpWorkspace', { instanceId, groupId: group.id });
        groups[group.id] = { coordinate: view.coordinate, private: view.private ? {
          scoutModifier: view.private.scoutModifier, priorLosses: view.private.priorLosses, threshold: view.private.threshold,
          attempts: (view.private.attempts ?? []).map(({ shipId, outcome, die, total }) => ({ shipId, outcome, die, total })) } : null,
          ships: view.ships.map(({ shipId, status, canAttempt, blocker }) => ({ shipId, status, canAttempt, blocker: blocker ?? null })) };
      }
      record(`GM Nebula workspace: ${label}`, groups);
      return groups;
    }
    async function memberNebulaView(actor, label) {
      const groupId = await groupOf(SHIP_CREW_OF(actor));
      const view = await accepted(actor, 'getNebulaJumpWorkspace', { groupId });
      assert.equal(view.private, undefined, `${label}: a crew member never reads the private Nebula calculation.`);
      for (const ship of view.ships) {
        for (const field of ['die', 'total', 'scoutModifier', 'priorLosses', 'threshold']) {
          assert.equal(ship[field], undefined, `${label}: ${field} leaked to a crew member.`);
          assert.equal(ship.result?.[field], undefined, `${label}: ${field} leaked in a crew result.`);
        }
      }
      // 613-A-parity: each ship rolls in the open, so the jumping group reads every committed face (1-6).
      for (const ship of view.ships) {
        if (ship.result?.face !== undefined) assert.ok(Number.isInteger(ship.result.face) && ship.result.face >= 1 &&
          ship.result.face <= 6, `${label}: ${ship.shipId}'s open face is one d6 face.`);
      }
      return { role: roleOf(actor), via: browserOf(actor) ? 'browser-sdk' : 'http', groupId, serverGroupId: view.groupId,
        coordinate: view.coordinate,
        keys: Object.keys(view).sort(), ships: view.ships.map(({ shipId, status, canAttempt }) => ({ shipId, status, canAttempt })),
        faces: Object.fromEntries(view.ships.filter((ship) => ship.result?.face !== undefined)
          .map((ship) => [ship.shipId, ship.result.face])) };
    }
    function SHIP_CREW_OF(actor) {
      return Object.entries(SHIP_CREW).find(([, roleId]) => byRole(roleId) === actor)?.[0] ??
        (actor === captain ? 'capybara' : 'aegis');
    }
    /** One ordinary scout request; the automatic resolver writes its private result (and the Nebula mark). */
    async function scoutNebula(roleId, entitlementId, cycle) {
      const before = await scanMarks();
      const reply = await exactly(byRole(roleId), 'requestScout', { requestId: randomUUID(), entitlementId, targetCoordinate: NEBULA });
      await waitFor(scanMarks, (count) => count === before + 1, `${entitlementId} Nebula scan mark`, 120_000);
      return { cycle, roleId, entitlementId, status: reply.first.status, replay: reply.replay, marksAfter: before + 1 };
    }
    const scans = [];
    // The three printed scanners, each usable only while its anchor ship is still in play.
    const SCANNERS = [['shepherd-scientist', 'endeavour', 'shepherd'], ['quellon-explorer', 'hummingbird', 'quellon'],
      ['wing-commander', 'starlight', 'aegis']];
    const availableScanners = async () => {
      const out = [];
      for (const [roleId, entitlementId, shipId] of SCANNERS) if (!(await shipOut(shipId))) out.push([roleId, entitlementId]);
      return out;
    };
    async function scanCycle(cycle, limit = 3) {
      const ready = (await availableScanners()).slice(0, limit);
      for (const [roleId, entitlementId] of ready) scans.push(await scoutNebula(roleId, entitlementId, cycle));
      record(`cycle ${cycle} Nebula scans`, { scanners: ready.map(([, id]) => id), marks: await scanMarks() });
    }
    const continuation = { cycles: [] };
    evidence.continuation = continuation;
    const attempts = [];

    // ================= H3.3: the additional facilitator races the facilitator =================
    const [extra] = f.extraGms;
    async function raceAdvance(from) {
      const holdBefore = (await now()).currentTurn;
      const replies = await Promise.all([
        call(gm, 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: from, overridePhaseTimer: true }),
        call(extra.actor, 'advanceTurn', { instanceId: extra.instanceId, requestId: randomUUID(), expectedTurn: from, overridePhaseTimer: true }),
      ]);
      const after = await now();
      assert.equal(after.currentTurn, from + 1, 'Two facilitators advancing together move the cycle exactly once.');
      const committed = replies.filter((reply) => reply.status === 200 && !['stale', 'refused'].includes(reply.result?.status));
      assert.equal(committed.length, 1, `Exactly one advance commits: ${JSON.stringify(replies.map((r) => r.status === 200 ? r.result?.status : r.error?.message))}`);
      const hold = after.turnPhase.timerPause;
      if (hold) {
        await accepted(byRole('executive-officer'), 'clearTurnAdvanceInterstitial', { requestId: randomUUID(),
          expectedCycle: from + 1, expectedPausedAt: hold.pausedAt });
      }
      record(`cycle ${from + 1} began (facilitator race)`);
      return { race: 'advanceTurn', from, before: holdBefore, after: after.currentTurn,
        replies: replies.map((reply, index) => ({ actor: index === 0 ? 'gm' : 'additional-gm', http: reply.status,
          status: reply.result?.status ?? null, error: reply.error?.message ?? null })) };
    }
    async function raceScrapCounter() {
      const before = await now();
      const revision = before.vesselActionRevisions?.capybara ?? 0;
      const request = { shipId: 'capybara', counter: 'resource', resourceId: 'scrap', steps: [1], expectedRevision: revision };
      const replies = await Promise.all([
        call(gm, 'applyShipCounterSteps', { ...request, instanceId, requestId: randomUUID() }),
        call(extra.actor, 'applyShipCounterSteps', { ...request, instanceId: extra.instanceId, requestId: randomUUID() }),
      ]);
      const after = await now();
      const applied = replies.filter((reply) => reply.status === 200 && reply.result?.status !== 'stale');
      assert.equal(applied.length, 1, `Exactly one facilitator's Scrap click applies: ${JSON.stringify(replies.map((r) => r.result?.status ?? r.error?.message))}`);
      assert.equal(after.shipResources.capybara.scrap, before.shipResources.capybara.scrap + 1, 'The Capybara Scrap changed once.');
      // The facilitator returns the stock to where it was with the ordinary control.
      await counter('capybara', { counter: 'resource', resourceId: 'scrap', amount: -1 }, 'return the raced Scrap click');
      return { race: 'applyShipCounterSteps capybara scrap', expectedRevision: revision,
        scrapBefore: before.shipResources.capybara.scrap, scrapAfterRace: after.shipResources.capybara.scrap,
        replies: replies.map((reply, index) => ({ actor: index === 0 ? 'gm' : 'additional-gm', http: reply.status,
          status: reply.result?.status ?? null, error: reply.error?.message ?? null })) };
    }
    const races = [];

    // ================= Cycle 3: everyone long-jumps to the Deep Nebula =================
    await refreshTokens('cycle 3');
    await advanceCycle(2);
    await provision(3);
    continuation.cycles.push({ cycle: 3, maintenance: (await maintainFleet(3, { afterRiot: riotRepair }))
      .map(({ shipId, charged, skippedDamaged, out, unrest }) => ({ shipId, charged, skippedDamaged, out, unrest })) });
    await openAirspace(3);
    races.push(await raceScrapCounter());
    await provisionFuel(3, await liveShips());
    {
      const ships = await liveShips();
      const jumps = [];
      for (const shipId of ships) {
        const from = (await navigation()).shipGalacticCoordinates[shipId];
        const [jump] = await jumpFleet(NEBULA, `cycle 3 ${shipId} long jump`, [shipId]);
        assert.equal(jump.fuelSpent, await longCost(shipId), `${shipId} paid its printed long-jump fuel.`);
        jumps.push({ ...jump, from });
      }
      const groups = (await fleetGroups()).map(({ id, vesselIds }) => ({ id, vesselIds }));
      continuation.cycles.at(-1).jumps = jumps;
      continuation.cycles.at(-1).groups = groups;
      record('cycle 3: the fleet reached the Deep Nebula', { jumps: jumps.map(({ shipId, from, fuelSpent }) => `${shipId} ${from}>${NEBULA} ${fuelSpent}`), groups });
    }
    // At most two natural scan marks before the first attempt keep it a certain loss (6 + 2 < 9).
    await scanCycle(3, 2);
    const gmAtArrival = await gmNebulaView('after the cycle 3 scans');
    await writeEvidence();

    // ================= Cycle 4: the Capybara's certain loss, original-actor reload and retry =================
    await refreshTokens('cycle 4');
    races.push(await raceAdvance(3));
    await provision(4);
    continuation.cycles.push({ cycle: 4, maintenance: (await maintainFleet(4, { afterRiot: riotRepair }))
      .map(({ shipId, charged, skippedDamaged, out, unrest }) => ({ shipId, charged, skippedDamaged, out, unrest })) });
    await openAirspace(4);
    const lossEntry = { shipId: LOSS_SHIP, actorRole: 'capybara-recycler', via: 'browser-ui' };
    {
      const gmBefore = await gmNebulaView('before the first attempt');
      const lossGroup = await groupOf(LOSS_SHIP);
      const before = gmBefore[lossGroup].private;
      assert.ok(before.scoutModifier + before.priorLosses + 6 < HOME_THRESHOLD, 'The first attempt is a certain loss on the Home rule.');
      lossEntry.hiddenBeforeAttempt = before;
      lossEntry.memberView = await memberNebulaView(recycler, 'Recycler before its attempt');
      const lossGroupShips = (await fleetGroups()).find((group) => group.id === lossGroup)?.vesselIds ?? [];
      lossEntry.groupMates = [];
      for (const shipId of FLEET) {
        if (shipId !== LOSS_SHIP && lossGroupShips.includes(shipId) && !(await shipOut(shipId))) lossEntry.groupMates.push(shipId);
      }
      await provisionFuel(4, [LOSS_SHIP]);
      const fuelBefore = (await resources())[LOSS_SHIP].fuel;
      // The Recycler's own console, through the real crew panel.
      const page = members.recycler.page;
      await page.goto(`${app.url}/#/ships/${LOSS_SHIP}/roles/capybara-recycler`);
      await members.recycler.until('Recycler console live', (s) => s.connection === 'live' && s.freshness === 'server');
      const panel = page.getByRole('region', { name: 'Deep Nebula long jump', exact: true });
      const button = panel.getByRole('button', { name: /^Attempt CAPYBARA long jump \/\/ \d+ fuel$/ });
      await button.waitFor({ state: 'visible', timeout: 90_000 });
      lossEntry.buttonName = (await button.innerText()).trim();
      const sent = [];
      const onRequest = (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/attemptNebulaJump')) sent.push(request.postDataJSON()?.data);
      };
      page.on('request', onRequest);
      await button.click();
      // 613-A-parity: the crew panel reports the face the ship rolled in the open, never the bonus or total.
      // The line can be brief: once the loss reaches the session, the lost ship's console becomes its loss screen.
      const status = panel.getByRole('status')
        .filter({ hasText: /^CAPYBARA rolled [1-6] and was lost in the Deep Nebula \/\/ \d+ fuel spent\./ });
      const lostScreen = page.getByRole('heading', { name: 'Capybara lost in the Deep Nebula', exact: true });
      await status.or(lostScreen).first().waitFor({ state: 'visible', timeout: 90_000 });
      lossEntry.panelStatus = await status.innerText({ timeout: 1_000 }).then((text) => text.trim()).catch(() => null);
      await lostScreen.waitFor({ state: 'visible', timeout: 90_000 });
      page.off('request', onRequest);
      const original = sent[0];
      assert.ok(original?.requestId, 'The crew panel sent one attemptNebulaJump request.');
      const lossState = await waitFor(nebulaState, (state) => state?.attempts?.[LOSS_SHIP], 'the committed Capybara attempt');
      const attempt = lossState.attempts[LOSS_SHIP];
      assert.equal(attempt.outcome, 'lost', 'Two marks and no earlier loss cannot reach 9 on one d6.');
      assert.equal(attempt.requestId, original.requestId);
      if (lossEntry.panelStatus !== null) {
        assert.equal(Number(lossEntry.panelStatus.match(/rolled ([1-6])/)?.[1]), attempt.die,
          'The crew panel shows the committed die face.');
        assert.doesNotMatch(lossEntry.panelStatus, /bonus|modifier|total|\+\s*\d/i,
          'The crew panel never shows the hidden bonus, its count or the total.');
      }
      const afterLoss = await now();
      assert.equal(afterLoss.shipDamage?.[LOSS_SHIP]?.destroyed, true, 'A lost ship is destroyed.');
      assert.equal(afterLoss.phase, 'active', 'One loss does not settle the fleet.');
      assert.equal(fuelBefore - afterLoss.shipResources[LOSS_SHIP].fuel, attempt.fuelSpent);
      lossEntry.committed = { requestId: hash(original.requestId), outcome: attempt.outcome, cycle: attempt.cycle,
        fuelSpent: attempt.fuelSpent, private: { die: attempt.die, scoutModifier: attempt.scoutModifier,
          priorLosses: attempt.priorLosses, total: attempt.total, threshold: attempt.threshold },
        closure: afterLoss.shipActionClosures?.[LOSS_SHIP] ?? null, survivors: afterLoss.shipSurvivors?.[LOSS_SHIP] ?? null };
      // 613-A-parity: the crew rolled the die in the open, so its loss screen names that face and why it fell short,
      // never the hidden preparation bonus or the total. The member read that carries the face lands within one refresh.
      const lossScreenRoll = async (label) => {
        const roll = page.getByText(new RegExp(`^Capybara rolled ${attempt.die} on its long jump into the Deep Nebula\\. `));
        await roll.waitFor({ state: 'visible', timeout: 30_000 });
        const text = (await roll.innerText()).trim();
        assert.doesNotMatch(text, /total|modifier|bonus|\d\s*\+|\+\s*\d/i, `${label}: the loss screen hides the calculation.`);
        return text;
      };
      lossEntry.lossScreenRoll = await lossScreenRoll('After the loss');
      await page.screenshot({ path: join(evidenceDirectory, 'v2-capybara-loss.png'), fullPage: true });
      // The original actor reloads; its exact retry replays the same loss, with no roll, fuel or state change.
      await members.recycler.reload();
      await members.recycler.until('Recycler resumed after the loss', (s) => s.sessionId === sessionId &&
        s.connection === 'live' && s.freshness === 'server', 120_000);
      const snapshotBefore = JSON.stringify({ attempt, fuel: afterLoss.shipResources[LOSS_SHIP].fuel,
        revision: afterLoss.vesselActionRevisions?.[LOSS_SHIP] });
      const replay = await members.recycler.callable('attemptNebulaJump', original);
      assert.ok(replay.ok, `The original exact retry replays: ${replay.message}`);
      assert.equal(replay.result.outcome, 'lost');
      assert.equal(replay.result.face, attempt.die, 'The replay returns the same open face.');
      for (const field of ['die', 'total', 'scoutModifier', 'priorLosses', 'threshold']) {
        assert.equal(replay.result[field], undefined, `The replay carries no ${field}.`);
      }
      const afterReplay = await now();
      assert.equal(JSON.stringify({ attempt: (await nebulaState()).attempts[LOSS_SHIP], fuel: afterReplay.shipResources[LOSS_SHIP].fuel,
        revision: afterReplay.vesselActionRevisions?.[LOSS_SHIP] }), snapshotBefore, 'The retry changed nothing.');
      const fresh = await members.recycler.callable('attemptNebulaJump', { ...original, requestId: randomUUID() });
      assert.equal(JSON.stringify((await nebulaState()).attempts[LOSS_SHIP]), JSON.stringify(attempt), 'A fresh request never re-rolls.');
      lossEntry.reload = { replay: replay.result.status ?? null, replayOutcome: replay.result.outcome,
        freshRequest: fresh.ok ? { status: fresh.result.status, outcome: fresh.result.outcome } : { refused: fresh.message } };
      lossEntry.reload.lossScreenRoll = await lossScreenRoll('After the reload');
      await page.screenshot({ path: join(evidenceDirectory, 'v2-capybara-after-reload.png'), fullPage: true });
      // C4.2's combat-dependent partition decides which crews share the Capybara's group, so the AEGIS crew is not
      // always there. The reader is the crew of the first other ship (fleet order) in that group, else the Captain.
      const groupReader = lossEntry.groupMates.length ? byRole(SHIP_CREW[lossEntry.groupMates[0]]) : captain;
      lossEntry.groupViewAfterLoss = await memberNebulaView(groupReader, `${roleOf(groupReader)} after the Capybara loss`);
      assert.equal(lossEntry.groupViewAfterLoss.groupId, lossEntry.memberView.groupId,
        `The ${roleOf(groupReader)} is in the Capybara's jumping group.`);
      assert.equal(lossEntry.groupViewAfterLoss.serverGroupId, lossEntry.memberView.serverGroupId,
        `The server places the ${roleOf(groupReader)} in the Capybara's group.`);
      assert.equal(lossEntry.groupViewAfterLoss.faces[LOSS_SHIP], attempt.die,
        'Another crew member of the jumping group reads the Capybara\'s open face.');
      attempts.push({ shipId: LOSS_SHIP, cycle: attempt.cycle, outcome: attempt.outcome, actor: 'capybara-recycler' });
      record('V2 Capybara lost in the Deep Nebula and replayed after reload', lossEntry);
    }
    // More natural marks this cycle from every scanner still in play.
    await scanCycle(4);
    await writeEvidence();

    // ================= Cycle 5 (and 6 if needed): later bonus, every survivor reaches New Eden =================
    let successCycle = null;
    for (let cycle = 5; cycle <= 6 && successCycle === null; cycle += 1) {
      await refreshTokens(`cycle ${cycle}`);
      await advanceCycle(cycle - 1);
      await provision(cycle);
      continuation.cycles.push({ cycle, maintenance: (await maintainFleet(cycle, { afterRiot: riotRepair }))
        .map(({ shipId, charged, skippedDamaged, out, unrest }) => ({ shipId, charged, skippedDamaged, out, unrest })) });
      await openAirspace(cycle);
      await scanCycle(cycle);
      const view = await gmNebulaView(`cycle ${cycle} after scans`);
      const hidden = Object.values(view).find((group) => group.private)?.private;
      const certain = hidden.scoutModifier + hidden.priorLosses + 1 >= HOME_THRESHOLD;
      if (!certain && cycle < 6) continue; // not yet certain: scan again next cycle (the final cycle attempts anyway)
      successCycle = cycle;
      const remaining = (await liveShips()).filter((shipId) => !(attempts.some((entry) => entry.shipId === shipId)));
      await provisionFuel(cycle, remaining);
      for (const [index, shipId] of remaining.entries()) {
        const actor = byRole(SHIP_CREW[shipId]);
        const before = await now();
        const request = { shipId, requestId: randomUUID(), expectedRevision: before.vesselActionRevisions?.[shipId] ?? 0 };
        const { first, replay } = await exactly(actor, 'attemptNebulaJump', request);
        if (certain) assert.equal(first.outcome, 'reached', `${shipId}: the later bonus makes the jump certain.`);
        for (const field of ['die', 'total', 'scoutModifier', 'priorLosses', 'threshold']) {
          assert.equal(first[field], undefined, `${shipId}: the crew reply carries no ${field}.`);
        }
        const stored = (await nebulaState()).attempts[shipId];
        assert.equal(first.face, stored.die, `${shipId}: the crew reply carries the open die face (613-A-parity).`);
        const after = await now();
        const last = index === remaining.length - 1;
        if (!last) assert.equal(after.phase, 'active', 'The fleet stays open while any ship has no Nebula result.');
        attempts.push({ shipId, cycle, outcome: first.outcome, certain, actor: SHIP_CREW[shipId], fuelSpent: first.fuelSpent, replay,
          replyKeys: Object.keys(first).sort(), private: { die: stored.die, total: stored.total, scoutModifier: stored.scoutModifier,
            priorLosses: stored.priorLosses }, phaseAfter: after.phase });
        record(`${shipId} Nebula long jump: ${first.outcome}`, attempts.at(-1));
      }
    }
    assert.ok(successCycle, 'The fleet made its later attempts by the final cycle.');
    await writeEvidence();

    // ================= The settled fleet's entitled debrief =================
    const ending = await waitFor(now, (state) => state.phase === 'debrief', 'the Nebula debrief', 60_000);
    assert.equal(ending.gameOutcome?.result, 'success');
    assert.equal(ending.gameOutcome?.cause, 'candidate-complete');
    assert.equal(ending.gameOutcome?.candidateCode, 'O');
    const snapshot = ending.debriefSnapshot;
    assert.ok(snapshot, 'The settling attempt froze the debrief.');
    const finalNebula = await nebulaState();
    const debriefReads = {};
    // 613-A-parity: each ship rolls its Deep Nebula die in the open, so the crew of the jumping fleet group reads
    // every face of its own group's ships; another group reads none of them; the scouting bonus, the earlier-loss
    // count and the total never reach a crew member.
    const SECRET_FIELDS = /"(die|total|scoutModifier|priorLosses|threshold|bonus|modifier)"/;
    const facesOf = (debrief) => Object.fromEntries((debrief?.candidate?.groups ?? []).flatMap((group) => group.rolls ?? [])
      .filter((roll) => roll.face !== undefined && /-die$/.test(roll.id)).map((roll) => [roll.id.replace(/-die$/, ''), roll.face]));
    // Like the server's explanation, each entry belongs to the ship's current group, else the group its attempt recorded.
    const finalGroups = await fleetGroups();
    const entryGroup = (shipId) => finalGroups.find((group) => group.vesselIds.includes(shipId))?.id ??
      finalNebula.attempts[shipId]?.groupId;
    const committedFaces = (groupId) => Object.fromEntries(Object.entries(finalNebula.attempts)
      .filter(([shipId]) => entryGroup(shipId) === groupId).map(([shipId, committed]) => [shipId, committed.die]));
    const memberRead = async (actor, label, shipId) => {
      const reply = await accepted(actor, 'getCurrentMemberSession', {});
      const debrief = reply.session?.debriefSnapshot ?? reply.debriefSnapshot ?? null;
      const text = JSON.stringify(debrief ?? {});
      const groupId = entryGroup(shipId);
      debriefReads[label] = { phase: reply.session?.phase ?? reply.phase ?? null, hasDebrief: Boolean(debrief), groupId,
        faces: facesOf(debrief), expectedFaces: committedFaces(groupId), secretFields: SECRET_FIELDS.test(text),
        bytes: text.length };
      return debrief;
    };
    await memberRead(eo, 'executive-officer', 'aegis');
    // C4.2's combat-dependent partition decides which ships share the AEGIS's group, so the second reader is the
    // crew of the first ship (fleet order) that reached New Eden from another group, not a fixed role.
    const otherShip = FLEET.find((shipId) => finalNebula.attempts[shipId]?.outcome === 'reached' &&
      entryGroup(shipId) !== entryGroup('aegis'));
    const otherLabel = otherShip ? SHIP_CREW[otherShip] : 'no-other-group-reader';
    debriefReads.otherGroupReader = { shipId: otherShip ?? null, role: otherShip ? otherLabel : null };
    if (otherShip) await memberRead(byRole(otherLabel), otherLabel, otherShip);
    const gmView = await accepted(gm, 'getCurrentMemberSession', {});
    debriefReads.gm = { phase: gmView.session?.phase ?? null, hasDebrief: Boolean(gmView.session?.debriefSnapshot),
      faces: facesOf(gmView.session?.debriefSnapshot) };
    const nebulaGroups = [...new Set(Object.keys(finalNebula.attempts).map(entryGroup))];
    debriefReads.nebulaGroups = nebulaGroups;
    // The other-group check below is only exercised while the fleet arrives at the Nebula split, so a run that
    // reached it as one group must fail here rather than pass without crossing a boundary (risk review 2, N10).
    assert.ok(otherShip, `A crew from another fleet group than the AEGIS's reads the debrief: ${JSON.stringify(nebulaGroups)}`);
    assert.notEqual(debriefReads['executive-officer'].groupId, debriefReads[otherLabel].groupId,
      `The Executive Officer and the ${otherLabel} read the debrief from different fleet groups.`);
    for (const label of ['executive-officer', otherLabel]) {
      const read = debriefReads[label];
      assert.equal(read.hasDebrief, true, `${label} reads the entitled debrief.`);
      assert.ok(Object.keys(read.expectedFaces).length > 0, `${label}'s group made the Deep Nebula jump.`);
      assert.deepEqual(read.faces, read.expectedFaces, `${label} reads each open face of its own jumping group, and only those.`);
      for (const other of nebulaGroups.filter((groupId) => groupId !== read.groupId)) {
        for (const shipId of Object.keys(committedFaces(other))) {
          assert.equal(read.faces[shipId], undefined, `${label} never reads another group's ${shipId} face.`);
        }
      }
      assert.equal(read.secretFields, false, `${label}'s debrief carries no bonus, earlier-loss count or total.`);
    }
    assert.deepEqual(debriefReads.gm.faces, Object.fromEntries(Object.entries(finalNebula.attempts)
      .map(([shipId, committed]) => [shipId, committed.die])), 'The facilitator audit reads every committed face.');
    // The frozen explanation agrees with the committed attempts.
    evidence.debriefSnapshot = snapshot;
    await writeEvidence();
    assert.equal(snapshot.candidate?.code, 'O', 'The frozen debrief explains the Deep Nebula.');
    const groupsExplained = snapshot.candidate.groups;
    const explainedPath = groupsExplained.flatMap((group) => (group.path ?? []).filter((step) => step.action === 'nebula-jump')
      .map((step) => ({ groupId: group.groupId, shipId: step.shipId, result: step.result, audience: step.audience })));
    for (const [shipId, committed] of Object.entries(finalNebula.attempts)) {
      const step = explainedPath.find((entry) => entry.shipId === shipId);
      assert.ok(step, `The debrief explains ${shipId}'s long jump.`);
      assert.equal(step.result, committed.outcome, `${shipId}'s debrief result matches the committed attempt.`);
    }
    const lostExplained = groupsExplained.flatMap((group) => group.losses ?? [])
      .some((loss) => loss.shipId === LOSS_SHIP && loss.reason === 'lost-in-nebula');
    assert.ok(lostExplained, 'The debrief names the Capybara lost in the Nebula.');
    for (const [member, name] of [[members.captain, 'v2-captain-debrief'], [members.recycler, 'v2-recycler-debrief']]) {
      await member.page.goto(`${app.url}/#/roles`);
      await delay(2_500);
      await member.page.screenshot({ path: join(evidenceDirectory, `${name}.png`), fullPage: true });
    }
    const survivorsByShip = Object.fromEntries(FLEET.map((shipId) => [shipId, ending.shipSurvivors?.[shipId] ?? null]));
    // H3.3: both facilitators close the debriefed session at once; it closes once.
    evidence.heartbeatFailuresBeforeClose = [...f.heartbeatFailures];
    {
      const replies = await Promise.all([
        call(gm, 'closeSession', { instanceId, requestId: randomUUID() }),
        call(extra.actor, 'closeSession', { instanceId: extra.instanceId, requestId: randomUUID() }),
      ]);
      const closed = await now();
      assert.equal(closed.phase, 'closed', 'The debriefed session closes.');
      await f.stopHeartbeats(); // a closed session takes no presence
      assert.deepEqual(closed.debriefSnapshot, snapshot, 'Closing never rewrites the frozen debrief.');
      assert.deepEqual(replies.map((reply) => reply.result?.committed).sort(), [false, true],
        'Exactly one facilitator\'s close committed; the other read the same closure.');
      races.push({ race: 'closeSession', phaseAfter: closed.phase, debriefUnchanged: true,
        replies: replies.map((reply, index) => ({ actor: index === 0 ? 'gm' : 'additional-gm', http: reply.status,
          phase: reply.result?.phase ?? null, committed: reply.result?.committed ?? null, error: reply.error?.message ?? null })) });
      // The closed-history read: the facilitator's audit carries every die face; a crew member reads its own
      // jumping group's open faces (613-A-parity) and never the bonus, the earlier-loss count or the total.
      const gmClosed = await accepted(gm, 'getCurrentMemberSession', {});
      const crewClosed = await accepted(eo, 'getCurrentMemberSession', {});
      debriefReads.closed = {
        gm: { phase: gmClosed.session?.phase ?? null, faces: facesOf(gmClosed.session?.debriefSnapshot) },
        executiveOfficer: { phase: crewClosed.session?.phase ?? null, hasDebrief: Boolean(crewClosed.session?.debriefSnapshot),
          faces: facesOf(crewClosed.session?.debriefSnapshot),
          secretFields: SECRET_FIELDS.test(JSON.stringify(crewClosed.session?.debriefSnapshot ?? {})) },
      };
      assert.deepEqual(debriefReads.closed.gm.faces, debriefReads.gm.faces,
        'The original facilitator reads every server die face in the closed audit.');
      assert.deepEqual(debriefReads.closed.executiveOfficer.faces, debriefReads['executive-officer'].expectedFaces,
        'A crew member reads its own jumping group\'s open faces in the closed history.');
      assert.equal(debriefReads.closed.executiveOfficer.secretFields, false,
        'A crew member never reads the bonus, the earlier-loss count or the total.');
      assert.equal(debriefReads.closed.executiveOfficer.hasDebrief, true);
      record('the debriefed session closed once; closed-history reads', { race: races.at(-1), reads: debriefReads.closed });
    }

    Object.assign(stage('V2 #117'), { status: 'met', lossCycle: lossEntry.committed?.cycle ?? null, successCycle,
      hiddenBonus: { beforeLoss: lossEntry.hiddenBeforeAttempt, atSuccess: (await gmNebulaView('final')) },
      memberViewBeforeLoss: lossEntry.memberView, loss: lossEntry, attempts, scans,
      fleetSettlement: { phase: ending.phase, gameOutcome: ending.gameOutcome, survivorOutcome: ending.survivorOutcome ?? null,
        survivorsByShip, closures: ending.shipActionClosures ?? null },
      debrief: { reads: debriefReads, explainedPath, lostExplained, snapshotKeys: Object.keys(snapshot).sort() } });
    Object.assign(stage('H2 #126'), { status: 'met', candidate: 'O', candidateResult: ending.gameOutcome,
      sameSession: true, combatCycles: stage('C4.1 #311').cycles, jumpsToNebula: continuation.cycles.find((c) => c.cycle === 3)?.jumps,
      facilitatorProvisioning: provisioning.length, arrival: gmAtArrival });
    Object.assign(stage('H1 #125'), { status: 'met', sameSession: true, sessionId: hash(sessionId),
      coreRoles: stage('C4A.1 #303').coreRoles, pressIndependent: !started.activeRoleIds.includes('press-officer'),
      stages: ['C4A.1 #303', 'C4A.2 #304', 'C4A.3 #305', 'C4B.1 #307', 'C4B.2 #308', 'C4B.4 #310', 'C4B.3 #309']
        .map((id) => ({ id, status: stage(id).status })), orderedSteps: evidence.steps.length });
    Object.assign(stage('H3.3 #336'), { status: 'met', races });
    evidence.result = 'passed';
    record('run complete', { finalPhase: ending.phase, successCycle, attempts: attempts.length,
      heartbeatFailures: f.heartbeatFailures.length });
  } catch (error) {
    evidence.result = 'failed';
    evidence.failures.push({ message: String(error?.stack ?? error).slice(0, 4000), at: new Date().toISOString() });
    // A dice miss is recorded for the parent, which starts a fresh attempt; this attempt still fails.
    if (await recordDicePreconditionMiss(error)) {
      evidence.result = 'precondition not met';
      await writeFile(join(evidenceDirectory, `evidence.attempt-${freshProcessAttempt()}.precondition-not-met.json`),
        JSON.stringify(evidence, null, 2)).catch(() => {});
    }
    console.error(error);
    for (const [name, member] of Object.entries(members)) {
      try { await member.page.screenshot({ path: join(evidenceDirectory, `failure-${name}.png`), fullPage: true }); } catch { /* closed */ }
    }
    process.exitCode = 1;
  } finally {
    evidence.finishedAt = new Date().toISOString();
    try { await writeEvidence(); } catch (error) { console.error(error); }
    console.log(`[capy] evidence: ${join(evidenceDirectory, 'evidence.json')}`);
    try { if (f) await f.stopHeartbeats(); } catch { /* best effort */ }
    for (const member of Object.values(members)) { try { await member.close(); } catch { /* closed */ } }
    try { await browser?.close(); } catch { /* closed */ }
    try { await app?.stop(); } catch { /* stopped */ }
  }
}
