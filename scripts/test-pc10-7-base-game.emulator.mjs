#!/usr/bin/env node
// PC10.7 Base full game (lane base, G1.1–G2.4): one fresh authenticated local
// emulator session of the ordinary app, played from setup through a genuine
// ending and the entitled debrief, with no reset or replacement session.
//
// Cohort: 13 players, the smallest printed table with all six core ships and
// an Executive Officer to operate the AEGIS Battle Sheet (Dione is used from 12;
// the Executive Officer first appears at 13; with no Executive Officer seated
// the Admiral operates the Battle Sheet instead, #628; one Wolf agent at 8–13).
// One facilitator. Two real
// browser members join through the ordinary landing page: the Admiral and the
// Shepherd Scientist; their own commands go through their page's Firebase SDK.
// The facilitator and the other ten crew are authenticated HTTP actors calling
// the same production callables (scripts/pc07-authenticated-session.mjs).
//
// Every number is the server's: dice, costs, rations, pursuit, combat and the
// ending. The runner only makes the players' and facilitator's choices.
//
// Disclosed shortcuts, and nothing else:
//   1. the local GM access grant (dev-only fixture, as in every PC07+ proof);
//   2. the browser members' setup seat claim/console open are HTTP calls with
//      that browser's own Auth token (scripts/pc07-authenticated-session.mjs);
//   3. HTTP actors refresh their own emulator ID tokens through the Auth
//      emulator's ordinary token endpoint during a long game.
// Phase clocks are real: the runner waits for each Team Phase to end, and the
// facilitator uses the ordinary airspace extension and advance-override controls.
// No session, player, attack, receipt or resource document is written by the fixture.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-pc10-7-base-game.emulator.mjs`. Evidence JSON, the ordered
// action log and screenshots go to PC10_7_BASE_EVIDENCE_DIR (default: OS temp dir).
// PC10_7_BASE_STOP_AFTER=<stage> stops a diagnostic run early; such a run is
// labelled diagnostic and earns no gameplay credit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { applyCaptainRoleSwap, chooseReplacementCaptain } from './pc10-mutiny-recovery.mjs';
import { chooseEmergencyJumps, chooseFleetDestination, shipActionBlocker, shipLeftPlay } from './pc10-runner-table-choices.mjs';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';

const script = 'node scripts/test-pc10-7-base-game.emulator.mjs';
const PLAYERS = 13;
const SHIPS = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
const BROWSER_ROLES = ['admiral', 'shepherd-scientist'];
// The crew member who runs each ship's ordinary maintenance lane.
const MAINTAINER = { aegis: 'admiral', dione: 'dione-engineer', icebreaker: 'icebreaker-engineer',
  shepherd: 'shepherd-engineer', quellon: 'quellon-engineer', 'refinery-124': 'refinery-124-engineer' };
const STOP_AFTER = process.env.PC10_7_BASE_STOP_AFTER ?? null;
// Diagnostic only: accelerate each Team Phase clock with the earlier runners' Admin write.
const FAST_CLOCK = process.env.PC10_7_BASE_DIAGNOSTIC_FAST_CLOCK === '1';

class StopAfter extends Error {}

if (await enterReconnectRow({ script, kind: 'pc10-7-base' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { chargeableConsoleIds, MAINTENANCE_RULES } = require('../functions/lib/maintenance.js');
  const { shipRationSchedule } = require('../functions/lib/shipPopulation.js');
  // The app's own chart, jump, pursuit and ship-state helpers, for the runner's table choices (#530).
  const tableApp = Object.assign({}, require('../functions/lib/starChartGraph.js'), require('../functions/lib/jumpDrive.js'),
    require('../functions/lib/starChartLookup.js'), require('../functions/lib/navigationProjection.js'),
    require('../functions/lib/mutiny.js'), require('../functions/lib/shipActionClosures.js'));
  const evidenceDirectory = process.env.PC10_7_BASE_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-7-base');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = {
    kind: STOP_AFTER || FAST_CLOCK ? 'diagnostic-run' : 'normal-authenticated-local-emulator-browser-full-base-game',
    stopAfter: STOP_AFTER, diagnosticFastClock: FAST_CLOCK, sourceCommit: git('rev-parse', 'HEAD'), worktreeClean: git('status', '--porcelain') === '',
    nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID, preparedScene: false,
    shortcuts: ['local GM access grant', 'browser setup seat claim/console open over HTTP with its own token',
      'HTTP actors refresh their emulator ID tokens',
      'after a mutiny captain role swap, both swapped members reopen their new stations with refreshPresence (a browser member through its own page SDK)'],
    startedAt: new Date().toISOString(), cycles: [], steps: [], checks: {}, interruptions: [],
  };
  // Bind the complete compiled Functions tree the emulator loaded, not only its index.
  const { createHash } = await import('node:crypto');
  const { readdirSync, readFileSync } = await import('node:fs');
  const compiled = readdirSync(join(repository, 'functions/lib'), { recursive: true })
    .filter((name) => name.endsWith('.js')).sort();
  const treeHash = createHash('sha256');
  for (const name of compiled) treeHash.update(name).update(readFileSync(join(repository, 'functions/lib', name)));
  evidence.compiledFunctions = { files: compiled.length, sha256: treeHash.digest('hex') };
  evidence.emulator = { firestore: process.env.FIRESTORE_EMULATOR_HOST, auth: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? null };
  const actions = [];
  const record = (step, details = {}) => {
    evidence.steps.push({ step, at: new Date().toISOString(), ...details });
    console.log(`[base] ${step}${Object.keys(details).length ? ` ${JSON.stringify(details).slice(0, 300)}` : ''}`);
  };
  const stage = (name) => {
    record(`stage complete: ${name}`);
    if (STOP_AFTER === name) throw new StopAfter(name);
  };
  let app, browser, f;
  const members = {};
  // The roles the two browsers hold now: a mutiny captain role swap moves a browser member to its new role (#651).
  const browserRoles = [...BROWSER_ROLES];
  try {
    app = await startEmulatorApp();
    browser = await chromium.launch({ headless: true,
      ...(process.env.PC10_7_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }) });
    evidence.browser = { name: process.env.PC10_7_BROWSER_CHANNEL === 'chromium' ? 'chromium' : 'chrome',
      version: browser.version() };
    for (const roleId of BROWSER_ROLES) members[roleId] = await openReconnectMember(browser, { uiUrl: app.url, label: roleId });
    f = await createPc07AuthenticatedSession('PC10.7 Base full game', PLAYERS, {
      keepAlive: true, clearBriefing: true,
      joinBrowserPlayers: Object.fromEntries(BROWSER_ROLES.map((roleId) => [roleId, members[roleId].join])),
    });
    const { db, session, sessionId, gm, instanceId, roles } = f;
    evidence.sessionId = sessionId;
    evidence.cohort = { authAccounts: PLAYERS + 1, activePlayers: PLAYERS, facilitators: 1,
      browsers: BROWSER_ROLES.length, browserRoles: BROWSER_ROLES, httpActors: PLAYERS + 1 - BROWSER_ROLES.length,
      humans: 0, physicalDevices: 1, roster: roles };
    const sessionData = async () => (await session.get()).data();
    record('session started (G1.1)', { sessionId, roster: roles, cycle: (await sessionData()).currentTurn });

    // ---- Actors: browser roles act through their own page SDK; everyone else over HTTP.
    const roleOf = (actor) => (actor === gm ? 'gm' : roles[f.players.indexOf(actor)] ?? 'unknown');
    function normalize(reply) {
      if ('ok' in reply) return reply.ok ? { status: 200, result: reply.result }
        : { status: 400, error: { status: String(reply.code ?? 'unknown').replace(/^functions\//, '').toUpperCase().replace(/-/g, '_'),
          message: reply.message } };
      return reply;
    }
    async function call(roleId, name, data = {}) {
      const member = members[roleId];
      const payload = { sessionId, ...(roleId === 'gm' ? { instanceId } : {}), ...data };
      const reply = member ? normalize(await member.callable(name, payload))
        : await f.call(roleId === 'gm' ? gm : f.byRole(roleId), name, payload);
      actions.push({ at: new Date().toISOString(), actor: roleId, via: member ? 'browser-sdk' : 'http', name,
        status: reply.status, ...(reply.error ? { error: reply.error.status, message: String(reply.error.message).slice(0, 200) } : {}),
        ...(reply.result?.status ? { resultStatus: reply.result.status } : {}) });
      return reply;
    }
    async function accepted(roleId, name, data = {}) {
      const reply = await call(roleId, name, data);
      assert.equal(reply.status, 200, `${roleId} ${name}: ${reply.error?.message ?? 'denied'}`);
      assert.notEqual(reply.result?.status, 'stale', `${roleId} ${name} returned stale authority`);
      return reply.result;
    }
    const gmAccepted = (name, data = {}) => accepted('gm', name, { instanceId, ...data });

    // Emulator ID tokens last an hour; HTTP actors refresh theirs through the Auth
    // emulator's ordinary token endpoint, browsers through their own SDK.
    const env = Object.fromEntries((await import('node:fs')).readFileSync(join(repository, '.env.emulators.local'), 'utf8')
      .trim().split('\n').map((line) => line.split('=')));
    let tokensRefreshedAt = Date.now();
    async function refreshTokens() {
      if (Date.now() - tokensRefreshedAt < 30 * 60_000) return;
      for (const actor of [gm, ...f.players]) {
        const roleId = roleOf(actor);
        if (members[roleId]) {
          actor.idToken = (await members[roleId].token()).idToken;
          continue;
        }
        const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_AUTH_EMULATOR_PORT}/securetoken.googleapis.com/v1/token?key=${f.project}`,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(actor.refreshToken)}` });
        assert.equal(reply.status, 200, `token refresh for ${roleId}`);
        const body = await reply.json();
        actor.idToken = body.id_token;
        actor.refreshToken = body.refresh_token;
      }
      tokensRefreshedAt = Date.now();
      record('ID tokens refreshed');
    }

    // ---- The facilitator's ordinary single-ship write grant.
    const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
    const claimedAt = typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    let grantedShip;
    async function grant(shipId) {
      if (grantedShip === shipId) return;
      await gmAccepted('setGmShipConsoleWriteGrant', { shipId, enabled: true, claimedAt });
      grantedShip = shipId;
    }
    const vesselRevision = async (shipId) => (await sessionData()).vesselActionRevisions?.[shipId] ?? 0;

    // ---- Who can still act: a destroyed ship's crew flees; a mutinous ship's crew cannot act for it.
    const { shipForRole } = require('../functions/lib/crewAccess.js');
    const { captainRoleForShip } = require('../functions/lib/mutiny.js');
    async function readiness() {
      const s = await sessionData();
      const players = (await db.collection(`sessions/${sessionId}/players`).get()).docs;
      const escaped = new Set(players.filter((p) => p.get('escapeState')).map((p) => p.id));
      // A member who died (a fighter ace, a boarding death) or lost a captaincy waits for the facilitator to re-role
      // them, and a re-roled member acts in the new role, not the printed one; the server refuses either in the
      // printed role. This runner's facilitator re-roles no one, so such a member simply stops acting.
      const unseated = new Set(players.filter((p) => p.get('replacementStatus') != null ||
        typeof p.get('replacementRoleId') === 'string').map((p) => p.id));
      // The shared table reading (#530): destroyed, closed or in mutiny, as the server refuses a ship action.
      const blocker = (shipId) => shipActionBlocker({ session: s, shipId }, tableApp);
      const mutiny = (shipId) => blocker(shipId) === 'mutiny';
      const usable = (shipId) => blocker(shipId) === null;
      const seated = (roleId) => !escaped.has(f.byRole(roleId).localId) && !unseated.has(f.byRole(roleId).localId);
      const ready = (roleId) => usable(shipForRole(roleId)) && seated(roleId);
      return { s, usable, ready, seated, mutiny, escaped, unseated, players };
    }
    async function crewFor(shipId, preferred = []) {
      const { ready } = await readiness();
      return [...preferred, ...roles].find((roleId) => shipForRole(roleId) === shipId && ready(roleId));
    }
    // A split fleet (#647) is a set of server fleet groups. A random failed jump can leave a ship behind, so every
    // stage that names actors reads the parts as the server stores them; one group means the fleet is whole.
    const fleetParts = async () => (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs
      .map((doc) => ({ id: doc.id, vesselIds: [...(doc.get('vesselIds') ?? [])].sort() }))
      .sort((left, right) => left.id.localeCompare(right.id));
    const partOf = (parts, shipId) => parts.find(({ vesselIds }) => vesselIds.includes(shipId));

    // ---- Source interruptions the facilitator must clear before the next governance step.
    const mutinyAttempts = new Set();
    async function serviceInterruptions(label) {
      const s = await sessionData();
      const handled = [];
      for (const [field, callable] of [['populationAlerts', 'dismissPopulationAlert'], ['unrestAlerts', 'dismissUnrestAlert']]) {
        for (const [shipId, alert] of Object.entries(s[field] ?? {})) {
          await grant(shipId);
          const result = await gmAccepted(callable, { shipId, requestId: randomUUID(),
            expectedRevision: await vesselRevision(shipId) });
          handled.push({ field, shipId, alert, status: result?.status ?? 'committed' });
        }
      }
      // A mutinous ship gets an acting captain from its own seated officers; "if in doubt, reduce by 2".
      const { s: now, mutiny, escaped, unseated } = await readiness();
      for (const shipId of SHIPS) {
        if (now.shipDamage?.[shipId]?.destroyed || !mutiny(shipId)) continue;
        const attempt = `${shipId}:${now.currentTurn}:${now.shipMutinies?.[shipId]?.revision ?? 0}`;
        if (mutinyAttempts.has(attempt)) continue;
        mutinyAttempts.add(attempt);
        const prior = now.shipCommandCaptains?.[shipId];
        // The new captain is an officer other than the printed captain, whom the server never accepts (#651).
        const captainRoleId = captainRoleForShip(shipId);
        const officer = chooseReplacementCaptain({ shipId, roles, shipForRole, captainRoleId,
          uidOf: (roleId) => f.byRole(roleId).localId, escapedUids: new Set([...escaped, ...unseated]), priorCaptainUid: prior });
        if (!officer) { handled.push({ field: 'mutiny', shipId, status: 'no-officer' }); continue; }
        await grant(shipId);
        const newCaptainUid = f.byRole(officer).localId;
        const unrestBefore = now.shipUnrest?.[shipId] ?? null;
        const resolved = await call('gm', 'resolveShipMutiny', { requestId: randomUUID(), shipId,
          newCaptainUid, reduction: 2, expectedRevision: await vesselRevision(shipId) });
        handled.push({ field: 'mutiny', shipId, roleId: officer, status: resolved.status === 200 ? resolved.result.status : 'refused',
          unrest: resolved.result?.unrest ?? null, error: resolved.error?.message ?? null });
        assert.equal(resolved.status, 200, `resolveShipMutiny ${shipId} with ${officer}: ${resolved.error?.message}`);
        assert.equal(resolved.result.status, 'committed', `The facilitator installs ${officer} as ${shipId}'s captain.`);
        // A seated printed captain swaps roles and seats with the new captain; the runner's labels follow.
        const installed = (await db.doc(`sessions/${sessionId}/players/${newCaptainUid}`).get()).data();
        const swapped = installed.assignedRoleId === captainRoleId;
        if (swapped) {
          applyCaptainRoleSwap({ roles, browserRoles, members, captainRoleId, officerRoleId: officer });
          for (const roleId of [captainRoleId, officer]) {
            const station = await call(roleId, 'refreshPresence', { activeConsoleRoleId: roleId });
            assert.equal(station.status, 200, `${roleId} takes up the new station: ${station.error?.message}`);
            const holder = (await db.doc(`sessions/${sessionId}/players/${f.byRole(roleId).localId}`).get()).data();
            assert.equal(holder.assignedRoleId, roleId, `The swapped member now holds ${roleId}.`);
            assert.equal(holder.activeConsoleRoleId, roleId, `The swapped member holds the ${roleId} console.`);
          }
        }
        const { s: recovered, usable: inPlay, mutiny: stillMutinous } = await readiness();
        assert.equal(recovered.shipMutinies?.[shipId]?.status, 'resolved', `${shipId}'s mutiny ends.`);
        assert.equal(stillMutinous(shipId), false, `${shipId} is no longer in mutiny.`);
        assert.ok(inPlay(shipId), `${shipId} is back in play under its new captain.`);
        (evidence.checks.mutinyRecoveries ??= []).push({ cycle: now.currentTurn, label, shipId, captainRoleId, officer,
          mode: swapped ? 'role-swap' : 'acting-appointment', unrestBefore, unrestAfter: resolved.result.unrest,
          mutinyAfter: recovered.shipMutinies[shipId], recoveredAt: new Date().toISOString(), browserRoles: [...browserRoles] });
      }
      for (const player of (await db.collection(`sessions/${sessionId}/players`).get()).docs) {
        if (player.get('escapeState')?.status !== 'pending') continue;
        const roleId = roles.find((candidate) => f.byRole(candidate).localId === player.id);
        if (!roleId) continue;
        const fled = await accepted(roleId, 'fleeDestroyedShip', { requestId: randomUUID(),
          expectedSetupRevision: (await sessionData()).setupRevision });
        handled.push({ field: 'escape', roleId, shipId: fled.shipId, status: fled.status });
      }
      if (handled.length) {
        evidence.interruptions.push({ label, cycle: s.currentTurn, handled });
        record('facilitator cleared source alerts', { label, handled: handled.map(({ field, shipId, roleId }) => `${field}:${shipId}${roleId ? `:${roleId}` : ''}`) });
      }
      return handled;
    }

    // ---- Team Phase maintenance: the ship's crew chooses rations and reactor charges.
    function rationLevel(costs, stock, cyclesLeft) {
      // The crew keeps one more Minimal ration in store before the last cycle, and never drops below Minimal if affordable.
      const reserve = cyclesLeft > 1 ? costs[1] : 0;
      let level = 0;
      for (let index = 1; index < costs.length; index += 1) if (costs[index] <= stock - reserve) level = index;
      if (level === 0 && costs[1] <= stock) level = 1;
      return level;
    }
    function reactorPlan(shipId, s, { jump }) {
      const damaged = s.shipDamage?.[shipId]?.damagedSystemIds ?? [];
      const capacity = Math.max(0, MAINTENANCE_RULES[shipId].reactor -
        (damaged.includes('reactor') ? MAINTENANCE_RULES[shipId].damagedPenalty : 0));
      const eligible = chargeableConsoleIds(shipId).filter((id) => id === 'jump-drive' || !damaged.includes(id));
      const resources = s.shipResources[shipId];
      const wanted = [
        ...(jump ? ['jump-drive'] : []),
        ...(shipId === 'icebreaker' && jump ? ['ram-scoop'] : []),
        ...(shipId === 'refinery-124' && resources.ore > 0 ? ['fuel-refinery'] : []),
        ...(shipId === 'aegis' ? ['command-and-control', 'missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha'] : []),
        'advanced-hydroponics', 'water-production', 'hydroponics', 'water-reclamation', 'mining-drone-control',
      ].filter((id, index, all) => eligible.includes(id) && all.indexOf(id) === index);
      return wanted.slice(0, capacity);
    }
    async function maintainShip(shipId, cycle, { jump }) {
      const { s, usable, mutiny } = await readiness();
      if (!usable(shipId)) return { shipId, skipped: s.shipDamage?.[shipId]?.destroyed ? 'destroyed' : mutiny(shipId) ? 'mutiny' : 'unusable' };
      const roleId = await crewFor(shipId, [MAINTAINER[shipId]]);
      if (!roleId) return { shipId, skipped: 'no-crew' };
      let revision = s.maintenanceCycles?.[shipId]?.revision ?? 0;
      const lane = { shipId, roleId, results: {} };
      const step = async (action, extra = {}) => {
        const reply = await call(roleId, 'runMaintenance', { shipId, action, expectedRevision: revision,
          requestId: randomUUID(), ...extra });
        if (reply.status !== 200) {
          const { usable: stillUsable } = await readiness();
          // The riot or unrest step itself can end the lane: a destroyed or mutinous ship stops here.
          if (!stillUsable(shipId)) throw Object.assign(new Error('lane ended'), { laneEnded: reply.error?.message });
          assert.fail(`${roleId} runMaintenance ${action}: ${reply.error?.message}`);
        }
        const result = reply.result;
        revision = result.cycle.revision;
        // A riot can raise a population or unrest alert mid-lane; the facilitator acknowledges it before the next step.
        const handled = await serviceInterruptions(`cycle ${cycle} ${shipId} maintenance ${action}`);
        if (handled.length) (lane.interruptions ??= []).push({ after: action, handled: handled.map(({ field, shipId: id }) => `${field}:${id}`) });
        return result;
      };
      try {
      await step('begin');
      for (const action of ['storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', ...(shipId === 'aegis' ? ['bays'] : [])]) {
        const now = await sessionData();
        if (now.maintenanceCycles?.[shipId]?.step === 0) break; // a destroyed ship's lane closes itself
        if (action === 'rations') {
          const population = now.shipSurvivors?.[shipId];
          const schedule = shipRationSchedule(shipId, population);
          const store = now.shipResources[shipId];
          const cyclesLeft = 6 - cycle + 1;
          const foodLevel = rationLevel(schedule.food, store.food, cyclesLeft);
          const waterLevel = rationLevel(schedule.water, store.water, cyclesLeft);
          lane.rations = { foodLevel, waterLevel };
          await step('rations', { foodLevel, waterLevel });
        } else if (action === 'reactor') {
          const consoles = reactorPlan(shipId, now, { jump });
          lane.charged = consoles;
          await step('reactor', { consoles });
          for (const consoleId of consoles.filter((id) => !['jump-drive', 'ram-scoop', 'command-and-control',
            'missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha', 'fighter-bay-bravo', 'fighter-bay',
            'vip-lounge', 'construction-bay'].includes(id))) {
            const store = (await sessionData()).shipResources[shipId];
            const refinery = consoleId.startsWith('fuel-refinery');
            const mode = refinery ? (store.ore > 0 ? 'run' : 'skip') : 'run';
            const reply = await call(roleId, 'runMaintenance', { shipId, action: 'production', expectedRevision: revision,
              requestId: randomUUID(), productionConsoleId: consoleId, productionMode: mode,
              ...(refinery && mode === 'run' ? { productionOreAmount: Math.min(10, store.ore) } : {}) });
            if (reply.status === 200) revision = reply.result.cycle.revision;
            else {
              // An unaffordable production (for example Hydroponics without water) is skipped, as at the table.
              const skipped = await accepted(roleId, 'runMaintenance', { shipId, action: 'production', expectedRevision: revision,
                requestId: randomUUID(), productionConsoleId: consoleId, productionMode: 'skip' });
              revision = skipped.cycle.revision;
              lane.skippedProduction = [...(lane.skippedProduction ?? []), { consoleId, reason: reply.error?.message }];
            }
          }
        } else {
          await step(action, action === 'bays' ? { refuels: {} } : {});
        }
      }
      const final = await sessionData();
      if (final.maintenanceCycles?.[shipId]?.step !== 0 || final.maintenanceCycles?.[shipId]?.turn !== cycle) await step('end');
      } catch (error) {
        if (!error.laneEnded) throw error;
        lane.endedEarly = error.laneEnded;
        lane.results = (await sessionData()).maintenanceCycles?.[shipId]?.results ?? null;
        await serviceInterruptions(`cycle ${cycle} ${shipId} lane ended`);
        return lane;
      }
      const done = (await sessionData()).maintenanceCycles[shipId];
      assert.equal(done.turn, cycle, `${shipId} maintenance belongs to cycle ${cycle}`);
      lane.results = done.results;
      lane.resources = (await sessionData()).shipResources[shipId];
      lane.unrest = (await sessionData()).shipUnrest?.[shipId] ?? null;
      return lane;
    }

    async function waitForTeamPhaseEnd(cycle) {
      const phase = (await sessionData()).turnPhase;
      assert.equal(phase.turn, cycle);
      if (FAST_CLOCK) {
        // Diagnostic runs only: the prior runners' disposable clock acceleration.
        await session.update(endedTeamPhaseClock((await session.get()).data(), { openAirspaceMs: 900_000 }));
        record('diagnostic clock acceleration', { cycle });
      }
      const wait = FAST_CLOCK ? 0 : Date.parse(phase.teamPhaseEndsAt) - Date.now();
      record('waiting for the Team Phase clock', { cycle, waitMs: Math.max(0, wait) });
      if (wait > 0) await delay(wait + 1_000);
      const { ready } = await readiness();
      await accepted(roles.find(ready) ?? 'wing-commander', 'beginOpenAirspacePhase', { expectedTurn: cycle });
      record('Coordination opened', { cycle });
    }

    // The facilitator keeps the Coordination window open for long shuttle work with the ordinary extension.
    async function ensureAirspace(cycle, minimumMs = 6 * 60_000) {
      for (let extension = 0; extension < 3; extension += 1) {
        const phase = (await sessionData()).turnPhase;
        if (Date.parse(phase.openAirspaceEndsAt) - Date.now() >= minimumMs) return;
        const extended = await call('gm', 'extendAirspaceWindow', { expectedTurn: cycle, window: 'open' });
        record('facilitator extended the airspace window', { cycle, status: extended.status, error: extended.error?.message ?? null });
        if (extended.status !== 200) return;
      }
    }

    async function advanceCycle(cycle) {
      await serviceInterruptions(`before advancing cycle ${cycle}`);
      // #646: the advance waits while a fleet group has ships in more than one system (here, after a lone
      // emergency jump). The facilitator confirms the separated fleet groups, then advances.
      // #629/#655: confirming the split re-bases each part on its own distance, which can bring the part left
      // behind to pursuit 10. That opens the facilitator's emergency decision for that part (b2fix4 finding 5),
      // and while the fleet is split the open decision pauses the whole fleet's advance ("paused for the whole
      // fleet while the facilitator makes a ruling"). So the facilitator rules before advancing, as at a cycle
      // start: this scenario offers the emergency jump and every eligible ship of the part takes it (#665). Each
      // ship's emergency jump is once per game, so the hold, rule and jump loop is bounded by the ships in play.
      let firstAdvance = await call('gm', 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: cycle, overridePhaseTimer: true });
      for (let holds = 0; firstAdvance.status !== 200 &&
          /a fleet group has ships in more than one system/.test(firstAdvance.error?.message ?? ''); holds += 1) {
        assert.ok(holds < SHIPS.length, `The separated-group hold keeps returning at cycle ${cycle}.`);
        const partitionRequest = { requestId: randomUUID(), expectedNavigationRevision: (await navigation()).revision };
        const partition = await gmAccepted('confirmFleetPartition', partitionRequest);
        assert.deepEqual(await gmAccepted('confirmFleetPartition', partitionRequest), partition, 'An exact partition retry replays.');
        const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) =>
          ({ id: doc.id, vesselIds: doc.get('vesselIds') }));
        (evidence.checks.fleetPartitions ??= []).push({ cycle, hold: firstAdvance.error.message, partition, groups });
        record('facilitator confirmed the separated fleet groups (#646)', { cycle, groups });
        const afterPartition = await sessionData();
        if (afterPartition.phase !== 'active') return afterPartition;
        if (afterPartition.pursuitEmergencyWindow) {
          const paused = await call('gm', 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: cycle, overridePhaseTimer: true });
          assert.match(paused.error?.message ?? '', /paused for the whole fleet while the facilitator makes a ruling/,
            'The split part\'s open emergency decision pauses the whole fleet\'s advance (#655).');
          (evidence.checks.partitionEmergencyRulings ??= []).push({ cycle, pausedAdvance: paused.error.message,
            window: afterPartition.pursuitEmergencyWindow });
          record('the confirmed split opened a pursuit emergency decision (#629/#655)', { cycle,
            pausedAdvance: paused.error.message });
          await resolvePursuitEmergency(cycle);
          const afterRuling = await sessionData();
          if (afterRuling.phase !== 'active') return afterRuling;
        }
        firstAdvance = await call('gm', 'advanceTurn', { instanceId, requestId: randomUUID(), expectedTurn: cycle, overridePhaseTimer: true });
      }
      if (firstAdvance.status === 200) assert.notEqual(firstAdvance.result?.status, 'stale', 'gm advanceTurn returned stale authority');
      const result = firstAdvance.status === 200 ? firstAdvance.result
        : await gmAccepted('advanceTurn', { requestId: randomUUID(), expectedTurn: cycle, overridePhaseTimer: true });
      let s = await sessionData();
      record('facilitator advanced the cycle', { from: cycle, to: s.currentTurn, phase: s.phase, result: result?.phase ?? null });
      if (s.phase === 'active' && s.pursuitEmergencyWindow) {
        await resolvePursuitEmergency(s.currentTurn);
        s = await sessionData();
      }
      if (s.phase !== 'active') return s;
      const held = s.turnPhase?.timerPause;
      if (held) {
        const { ready } = await readiness();
        await accepted([...roles].reverse().find(ready) ?? 'icebreaker-miner', 'clearTurnAdvanceInterstitial', { requestId: randomUUID(),
          expectedCycle: cycle + 1, expectedPausedAt: held.pausedAt });
      }
      return sessionData();
    }

    // ---- Pursuit 10 at a cycle start (Player's Guide v1.1: +2 per turn, -1 per system from 0000; 10 ends the
    // run unless the facilitator offers the once-per-game emergency jump, which is not mandatory, to any system).
    // The table offers it from the GM's own projection. #665: every ship of a caught part still in the caught
    // system can take its own emergency jump while the window is offered, so every eligible ship of every caught
    // group jumps to one destination, the system farthest from 0000 that is not an avoided site, where the app's
    // projection leaves each group and ship below 10 (chooseEmergencyJumps). A caught ship that cannot jump stays
    // caught, and the window then ends the game in failure (the fail-closed outcome), which the runner records.
    const { jumpDistanceBetween } = require('../functions/lib/starChartGraph.js');
    async function resolvePursuitEmergency(cycle) {
      const projection = await entitledRead('gm', `sessions/${sessionId}/gmDiscovery/current`);
      const emergencyWindow = projection.data?.pursuitEmergencyWindow;
      assert.equal(emergencyWindow?.status, 'awaiting-gm-decision', 'The facilitator sees the pursuit emergency decision.');
      const navBefore = await navigation();
      // The window's membership as the server opened it: its groups, their ships and each group's pursuit, read at
      // the window's own navigation revision. Every group in the window must be at Pursuit 10 (the track's limit).
      const partsAtOpen = await fleetParts();
      const membership = emergencyWindow.groupIds.map((groupId) => ({ groupId,
        vesselIds: partsAtOpen.find(({ id }) => id === groupId)?.vesselIds ?? null,
        pursuit: navBefore.pursuitGroups?.[groupId] ?? null }));
      const opened = { cycle, windowCycle: emergencyWindow.cycle, windowNavigationRevision: emergencyWindow.navigationRevision,
        navigationRevision: navBefore.revision ?? null, groups: membership, pursuitGroups: navBefore.pursuitGroups ?? null,
        fleetGroups: partsAtOpen };
      (evidence.checks.pursuitEmergencyWindows ??= []).push(opened);
      record('pursuit emergency window opened', opened);
      assert.equal(navBefore.revision, emergencyWindow.navigationRevision,
        'The pursuit scores are read at the navigation revision the window opened on.');
      for (const { groupId, vesselIds, pursuit } of membership) {
        assert.ok(vesselIds, `The window's group ${groupId} is a stored fleet group: ${JSON.stringify(opened)}`);
        assert.equal(pursuit, 10, `The window's group ${groupId} is at Pursuit 10 when the window opens: ${JSON.stringify(opened)}`);
      }
      const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs
        .filter((doc) => emergencyWindow.groupIds.includes(doc.id));
      const { usable } = await readiness();
      // Only a ship in play with a crew member still aboard can jump: a destroyed ship or a ship whose crew fled,
      // died or was re-roled has no one to take it deeper. The emergency jump is once per game per ship, and a ship
      // in mutiny cannot act, as the server's eligibility reads them (`pursuitEmergencyEligibleVessels`): a window a
      // confirmed split opens later in the cycle can hold a ship that already jumped at the cycle-start window.
      const sessionBefore = await sessionData();
      const inMutiny = (id) => {
        const record = sessionBefore.shipMutinies?.[id];
        return record?.status === 'active' || ((sessionBefore.shipUnrest?.[id] ?? 0) >= 8 && record?.status !== 'resolved');
      };
      const eligibleByGroup = {};
      const jumperFor = {};
      for (const group of groups) {
        eligibleByGroup[group.id] = [];
        for (const id of group.get('vesselIds').filter((vesselId) => SHIPS.includes(vesselId) && usable(vesselId) &&
          sessionBefore.shipJumpStates?.[vesselId]?.emergencyJumpUsed !== true && !inMutiny(vesselId))) {
          const crew = await crewFor(id, [JUMPER[id]]);
          if (crew) { eligibleByGroup[group.id].push(id); jumperFor[id] = crew; }
        }
      }
      const plan = chooseEmergencyJumps({ navigation: navBefore, fleetGroups: partsAtOpen, eligibleByGroup, chart: 'A',
        leftPlay: shipLeftPlay(sessionBefore, tableApp) }, tableApp);
      (evidence.checks.pursuitEmergencyPlans ??= []).push({ cycle, eligibleByGroup, plan });
      record('pursuit emergency plan (#530, #665)', { cycle, eligibleByGroup, destination: plan.destination,
        jumps: plan.jumps.map(({ shipId, origin }) => `${shipId}:${origin}`), projected: plan.pursuitAfter,
        unanswerable: plan.unanswerable, stranded: plan.stranded });
      const { unanswerable } = plan;
      if (unanswerable.length > 0) {
        // No crewed ship of a part at Pursuit 10 can make the jump, so the facilitator declines it and the Wolves
        // catch the fleet (Player's Guide v1.1: Pursuit 10 ends the game unless the emergency jump is offered).
        const declined = await gmAccepted('advanceTurn', { requestId: randomUUID(), expectedTurn: emergencyWindow.cycle,
          overridePhaseTimer: true, pursuitEmergencyDecision: 'decline',
          expectedPursuitNavigationRevision: emergencyWindow.navigationRevision });
        const after = await sessionData();
        const outcome = { cycle, window: { status: emergencyWindow.status, groupIds: emergencyWindow.groupIds,
          navigationRevision: emergencyWindow.navigationRevision }, pursuitBefore: navBefore.pursuitGroups,
          decision: 'decline', unanswerableGroups: unanswerable, declinedPhase: declined?.phase ?? null,
          phase: after.phase, gameOutcome: after.gameOutcome ?? null };
        (evidence.checks.pursuitEmergency ??= []).push(outcome);
        record('pursuit 10: facilitator declined the emergency jump (no eligible crewed ship)', outcome);
        return outcome;
      }
      const offer = { requestId: randomUUID(), expectedTurn: emergencyWindow.cycle, overridePhaseTimer: true,
        pursuitEmergencyDecision: 'offer', expectedPursuitNavigationRevision: emergencyWindow.navigationRevision };
      const offered = await gmAccepted('advanceTurn', offer);
      assert.equal(offered.pursuitEmergencyWindow?.status, 'offered', 'The facilitator offers the emergency jump.');
      const replayOffer = await call('gm', 'advanceTurn', { instanceId, ...offer });
      const jumps = [];
      for (const { groupId, shipId, origin, destination } of plan.jumps) {
        const jumper = jumperFor[shipId];
        const request = { shipId, destination, emergency: true, requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) };
        const jumped = await accepted(jumper, 'jumpShip', request);
        const replay = await accepted(jumper, 'jumpShip', request);
        assert.deepEqual(replay, jumped, 'An exact emergency jump retry replays the committed jump.');
        const after = await sessionData();
        jumps.push({ groupId, shipId, actor: jumper, origin, destination, status: jumped.status,
          emergency: jumped.emergency ?? null, damage: after.shipDamage?.[shipId] ?? null,
          fuelAfter: after.shipResources?.[shipId]?.fuel ?? null,
          // #665: the offered window stays open while a caught ship has not jumped yet.
          windowAfter: after.pursuitEmergencyWindow?.status ?? null });
      }
      // #665: a caught ship that cannot jump stays in the caught system. If the server still counts it eligible (no
      // crew aboard to jump it), the window stays offered and the facilitator declines; otherwise the last eligible
      // jump already ended the game. Either way the Wolves catch the fleet (the fail-closed outcome).
      const afterJumps = await sessionData();
      if (plan.stranded.length > 0 && afterJumps.phase === 'active' && afterJumps.pursuitEmergencyWindow) {
        await gmAccepted('advanceTurn', { requestId: randomUUID(), expectedTurn: emergencyWindow.cycle,
          overridePhaseTimer: true, pursuitEmergencyDecision: 'decline',
          expectedPursuitNavigationRevision: afterJumps.pursuitEmergencyWindow.navigationRevision });
      }
      if (plan.stranded.length > 0) {
        const ended = await sessionData();
        assert.notEqual(ended.phase, 'active', 'A caught ship left in the caught system ends the game in failure (#665).');
        const outcome = { cycle, window: { status: emergencyWindow.status, groupIds: emergencyWindow.groupIds,
          navigationRevision: emergencyWindow.navigationRevision }, pursuitBefore: navBefore.pursuitGroups,
          decision: 'offer', stranded: plan.stranded, jumps, phase: ended.phase, gameOutcome: ended.gameOutcome ?? null };
        (evidence.checks.pursuitEmergency ??= []).push(outcome);
        record('pursuit 10: a caught ship could not jump, so the window ended in failure (#665)', outcome);
        return outcome;
      }
      // The window pauses the whole fleet until every caught ship in it has jumped (#655, #665), and the pause refuses
      // even the facilitator's alert dismissals. So the facilitator clears what the jumps raised once, after the last.
      assert.equal(afterJumps.pursuitEmergencyWindow, undefined,
        'Once every caught ship in the window has made its emergency jump, the window closes.');
      await serviceInterruptions(`cycle ${cycle} emergency jumps`);
      const s = await sessionData();
      const outcome = { cycle, window: { status: emergencyWindow.status, groupIds: emergencyWindow.groupIds,
        navigationRevision: emergencyWindow.navigationRevision }, pursuitBefore: navBefore.pursuitGroups,
        offerStatus: offered.pursuitEmergencyWindow.status,
        offerReplay: replayOffer.status === 200 ? 'accepted' : replayOffer.error?.message ?? 'refused',
        jumps, projectedPursuitAfter: plan.pursuitAfter, pursuitAfter: (await navigation()).pursuitGroups,
        windowAfter: s.pursuitEmergencyWindow ?? null, phase: s.phase };
      (evidence.checks.pursuitEmergency ??= []).push(outcome);
      record('pursuit 10: facilitator offered the emergency jump', { cycle, pursuitBefore: outcome.pursuitBefore,
        jumps: jumps.map((j) => `${j.shipId}:${j.origin}->${j.destination}:${j.status}`), pursuitAfter: outcome.pursuitAfter,
        windowAfter: outcome.windowAfter, phase: s.phase });
      assert.equal(s.pursuitEmergencyWindow, undefined, 'The emergency jump takes the group below 10 and play resumes.');
      return outcome;
    }

    // ---- G1.4 Scouting: the Shepherd Scientist's Endeavour long-range sensors, from the browser.
    const navigationRef = db.doc(`sessions/${sessionId}/serverState/navigation`);
    const navigation = async () => (await navigationRef.get()).data();
    async function scout(cycle, targetCoordinate) {
      const requestId = randomUUID();
      const request = { requestId, entitlementId: 'endeavour', targetCoordinate };
      const requested = await accepted('shepherd-scientist', 'requestScout', request);
      const replay = await accepted('shepherd-scientist', 'requestScout', request);
      assert.equal(replay.status, 'replayed', 'An exact scout retry replays the original request.');
      let result;
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        const reply = await call('shepherd-scientist', 'readPrivateScoutResult', { requestId });
        if (reply.status === 200) { result = reply.result; break; }
        await delay(500);
      }
      assert.ok(result, 'The server resolves the Scientist\'s scout to a private result.');
      // Another crew member cannot read the Scientist's private result.
      const foreign = await call('quellon-explorer', 'readPrivateScoutResult', { requestId });
      assert.notEqual(foreign.status, 200, 'A foreign crew member cannot read the private scout result.');
      const outcome = { cycle, targetCoordinate, requestStatus: requested.status, replayStatus: replay.status,
        result: JSON.parse(JSON.stringify(result)), foreignReadDenied: foreign.error?.status ?? null };
      record('Scientist scouted privately (G1.4)', { targetCoordinate, foreignReadDenied: outcome.foreignReadDenied });
      return outcome;
    }

    // ---- G1.3 Jump: every ship's crew makes the ordinary paid jump to one destination.
    const JUMPER = { aegis: 'wing-commander', dione: 'dione-president', icebreaker: 'icebreaker-miner',
      shepherd: 'shepherd-engineer', quellon: 'quellon-explorer', 'refinery-124': 'refinery-124-pdf-colonel' };
    // Printed short-jump fuel from each ship sheet (Jump Drive console).
    const SHORT_JUMP_FUEL = { aegis: 2, dione: 2, icebreaker: 3, shepherd: 3, quellon: 2, 'refinery-124': 2 };
    // A ship a failed jump left behind can be two systems from the plan's next stop: a medium jump at the
    // printed medium cost. From the fleet's own system the next stop is one system away, the short cost above.
    const { jumpLengthBetween, jumpFuelCost } = require('../functions/lib/jumpDrive.js');
    const jumpFuelFor = (shipId, origin, destination) => {
      const length = jumpLengthBetween(origin, destination);
      if (length === 'short') return SHORT_JUMP_FUEL[shipId];
      return length ? jumpFuelCost(shipId, length, false) : 0;
    };
    const JUMPER_SHIP = Object.fromEntries(Object.entries(JUMPER).map(([shipId, roleId]) => [roleId, shipId]));
    // ---- The fleet's next stop from Cycle 4 (#530): deeper, together, when staying would let the Wolves reach
    // Pursuit 10 and every ship still in play can pay the jump (chooseFleetDestination, on the app's projection).
    // Otherwise the fleet holds at its rally point: the scouted Outpost (6837), or a deeper system the fleet
    // already reached (an emergency jump's destination), which a ship left behind tries to catch up with.
    async function nextStop(cycle) {
      const s = await sessionData();
      const nav = await navigation();
      const { usable } = await readiness();
      const leftPlay = shipLeftPlay(s, tableApp);
      const inPlay = SHIPS.filter((shipId) => !leftPlay(shipId));
      const fuel = {};
      for (const shipId of inPlay) fuel[shipId] = usable(shipId) && await crewFor(shipId, [JUMPER[shipId]]) ? s.shipResources[shipId].fuel : 0;
      const upgraded = Object.fromEntries(inPlay.map((shipId) => [shipId, (s.shipUpgrades?.[shipId] ?? []).includes('jump-drive')]));
      const choice = inPlay.length ? chooseFleetDestination({ navigation: nav, fleetGroups: await fleetParts(), shipIds: inPlay, fuel,
        upgraded, cycle, turnLimit: s.turnLimit ?? s.setup?.turnLimit ?? 6, chart: 'A', leftPlay }, tableApp) : null;
      const rally = ['6837', ...inPlay.map((shipId) => nav.shipGalacticCoordinates[shipId])]
        .sort((a, b) => jumpDistanceBetween('0000', b) - jumpDistanceBetween('0000', a))[0];
      const stop = { cycle, choice, rally, fuel, pursuit: nav.pursuitGroups, destination: choice?.destination ?? rally };
      (evidence.checks.nextStops ??= []).push(stop);
      record('fleet next stop (#530)', stop);
      return stop.destination;
    }
    async function jumpFleet(cycle, destination, ships = SHIPS) {
      const jumps = [];
      for (const shipId of ships) {
        const before = await sessionData();
        const { usable } = await readiness();
        const jumper = usable(shipId) ? await crewFor(shipId, [JUMPER[shipId]]) : undefined;
        if (!jumper) { jumps.push({ shipId, skipped: true }); continue; }
        const request = { shipId, destination, requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) };
        const jumped = await accepted(jumper, 'jumpShip', request);
        const replay = await accepted(jumper, 'jumpShip', request);
        assert.deepEqual(replay, jumped, 'An exact jump retry replays the committed jump.');
        const after = await sessionData();
        const nav = await navigation();
        jumps.push({ shipId, actor: jumper, status: jumped.status, outcome: jumped.outcome ?? null,
          fuelBefore: before.shipResources[shipId].fuel, fuelAfter: after.shipResources[shipId].fuel,
          oreAfter: after.shipResources[shipId].ore, coordinate: nav.shipGalacticCoordinates[shipId],
          pursuitGroups: nav.pursuitGroups });
        await serviceInterruptions(`cycle ${cycle} ${shipId} jump`);
      }
      // A failed jump is the facilitator's to adjudicate: the guide's mild ruling, "nothing happens".
      const failures = (await gmAccepted('listUnresolvedJumpFailures', {})).failures ?? [];
      for (const failure of failures) {
        await grant(failure.shipId);
        const ruled = await gmAccepted('adjudicateFailedJump', { requestId: randomUUID(), failureRequestId: failure.requestId,
          consequence: 'nothing-happens', expectedRevision: await vesselRevision(failure.shipId) });
        jumps.push({ shipId: failure.shipId, adjudicated: 'nothing-happens', failureStatus: failure.failureStatus,
          failureRoll: failure.failureRoll ?? null, status: ruled.status ?? null });
      }
      const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) =>
        ({ id: doc.id, vesselIds: doc.get('vesselIds') }));
      record('fleet jumped (G1.3)', { cycle, destination, jumps: jumps.map(({ shipId, fuelBefore, fuelAfter, coordinate, skipped, status, adjudicated }) =>
        skipped ? `${shipId}:skipped` : adjudicated ? `${shipId}:adjudicated-${adjudicated}`
          : `${shipId}:${status}:${fuelBefore}->${fuelAfter}@${coordinate}`), pursuit: (await navigation()).pursuitGroups, groups });
      return { cycle, destination, jumps, groups };
    }

    // ---- An actor's own entitled Firestore read: the emulator REST API with that
    // actor's ID token, so the security rules decide exactly as for its client.
    function decodeValue(value) {
      if ('stringValue' in value) return value.stringValue;
      if ('integerValue' in value) return Number(value.integerValue);
      if ('doubleValue' in value) return value.doubleValue;
      if ('booleanValue' in value) return value.booleanValue;
      if ('nullValue' in value) return null;
      if ('timestampValue' in value) return value.timestampValue;
      if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue);
      if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([k, v]) => [k, decodeValue(v)]));
      return value;
    }
    async function entitledRead(roleId, path) {
      const actor = roleId === 'gm' ? gm : f.byRole(roleId);
      const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT}/v1/projects/${f.project}` +
        `/databases/(default)/documents/${path}`, { headers: { Authorization: `Bearer ${actor.idToken}` } });
      if (reply.status !== 200) return { status: reply.status, data: null };
      const body = await reply.json();
      return { status: 200, data: decodeValue({ mapValue: { fields: body.fields ?? {} } }) };
    }

    // ---- G1.5 Mission: the facilitator deals the arrival opportunity; the crew play their own hands.
    const { awayMissionHandId } = require('../functions/lib/awayMissionCards.js');
    const { missionCardForCode } = require('../functions/lib/missionCards.js');
    const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
    // The arrival opportunity belongs to the fleet group that reached the system, and the server deals only to
    // members of that group. A failed jump can leave a preferred crew member's ship behind (still in the group
    // until the facilitator confirms the split, #646, or in another part after it), so the crew is the
    // preferred roles whose ships reached the system, then the other arrived ships' jump crews, then their other
    // crew; the Mission Leader is always a jump crew member, so the drop-off names a ship that arrived.
    const missionCrew = async (coordinate, preferred) => {
      const nav = await navigation();
      const parts = await fleetParts();
      const arrived = SHIPS.filter((shipId) => nav.shipGalacticCoordinates[shipId] === coordinate);
      const session = await sessionData();
      const arrivedParts = [...new Set(arrived.map((shipId) => partOf(parts, shipId)?.id ??
        session.shipFleetGroupIds?.[shipId] ?? 'fleet-1'))];
      assert.equal(arrivedParts.length, 1, `One fleet group holds the ships at ${coordinate}: ${JSON.stringify({ arrived, parts })}`);
      const { seated } = await readiness();
      const aboard = (roleId) => arrived.includes(shipForRole(roleId)) && seated(roleId);
      const crew = [...new Set([...preferred, ...SHIPS.map((shipId) => JUMPER[shipId]),
        ...roles.filter((roleId) => !browserRoles.includes(roleId))])].filter(aboard).slice(0, preferred.length);
      assert.ok(crew.length > 1, `Two crew reached ${coordinate}: ${JSON.stringify({ arrived, preferred, crew })}`);
      return { groupId: arrivedParts[0], leader: crew[0], participants: crew, arrived,
        substituted: preferred.filter((roleId) => !crew.includes(roleId)) };
    };
    async function runMission(cycle, coordinate, preferredCrew) {
      const siteCode = organiserSitesForChart('A')[coordinate].code;
      const card = missionCardForCode(siteCode);
      const preferred = [preferredCrew.leader, ...preferredCrew.participants.filter((roleId) => roleId !== preferredCrew.leader)];
      const { groupId, leader, participants, arrived, substituted } = await missionCrew(coordinate, preferred);
      const opportunityId = `arrival-${groupId}-A-${coordinate}`;
      const opportunity = await entitledRead('gm', `sessions/${sessionId}/missionOpportunities/${opportunityId}`);
      assert.equal(opportunity.status, 200, `The facilitator reads the arrival opportunity ${opportunityId}.`);
      const s = await sessionData();
      const uidOf = (roleId) => f.byRole(roleId).localId;
      const dealRequest = { requestId: randomUUID(), expectedSetupRevision: s.setupRevision,
        expectedPhaseRevision: s.turnState.phaseRevision, expectedCycle: cycle, opportunityId, groupId,
        chart: 'A', coordinate, sourceCycle: opportunity.data.sourceCycle, missionLeaderUid: uidOf(leader),
        participantUids: participants.map(uidOf) };
      const dealt = await gmAccepted('dealPrivateInitialCards', dealRequest);
      const missionId = dealt.missionId ?? `mission-${opportunityId}`;
      const missionRef = db.doc(`sessions/${sessionId}/serverState/awayMissions/instances/${missionId}`);
      const revision = async () => (await missionRef.get()).get('revision');
      const hand = async (roleId) => (await entitledRead(roleId,
        `sessions/${sessionId}/awayMissionHands/${awayMissionHandId(missionId, uidOf(roleId))}`)).data;
      const send = async (roleId, type, fields = {}) => accepted(roleId, 'commitAwayMissionLifecycleCommand', {
        missionId, requestId: randomUUID(), expectedRevision: await revision(), type, ...fields,
        ...(roleId === 'gm' ? { instanceId } : {}) });
      // Each participant reads only its own hand; a foreign participant's hand is denied.
      const foreignHand = await entitledRead(participants[1], `sessions/${sessionId}/awayMissionHands/${
        awayMissionHandId(missionId, uidOf(participants[0]))}`);
      assert.notEqual(foreignHand.status, 200, 'A participant cannot read another participant\'s hand.');
      const handsSeen = {};
      const cardsOf = (h) => (h?.lifecyclePrivateState?.cards ?? h?.cards ?? []).filter((c) => c.status !== 'discarded');
      const value = (c) => (typeof c.value === 'number' ? c.value : 0);
      const look = async (roleId, label) => {
        const cards = cardsOf(await hand(roleId));
        (handsSeen[roleId] ??= []).push({ label, cards: cards.map((c) => ({ id: c.id, value: c.value ?? null, status: c.status ?? null })) });
        return cards;
      };
      // Each participant sees its one dealt card and asks for one extra card per opportunity (without saying why).
      for (const roleId of participants) {
        assert.ok((await look(roleId, 'dealt')).length > 0, `${roleId} holds a private hand.`);
        await send(roleId, 'requestExtraCards', { count: card.opportunityCount });
      }
      // The Mission Leader hands out the mission's extra cards face down: one per player per opportunity.
      const distributed = [];
      for (const roleId of participants) {
        for (const { id } of card.opportunities) {
          const reply = await call(leader, 'commitAwayMissionLifecycleCommand', { missionId, requestId: randomUUID(),
            expectedRevision: await revision(), type: 'distributeExtraCard', participantUid: uidOf(roleId), opportunityId: id });
          distributed.push({ to: roleId, opportunityId: id, status: reply.status, error: reply.error?.message ?? null });
        }
      }
      await send('gm', 'openDiscards');
      // Each player secretly discards its lowest card, then places every remaining card, at most one per
      // opportunity, the strongest on the easiest opportunity.
      const easiestFirst = [...card.opportunities].sort((a, b) => (a.difficulty ?? 99) - (b.difficulty ?? 99));
      for (const roleId of participants) {
        const cards = await look(roleId, 'before discard');
        const lowest = [...cards].sort((a, b) => value(a) - value(b))[0];
        await send(roleId, 'discardCard', { cardId: lowest.id });
      }
      let last;
      for (const roleId of participants) {
        const cards = (await look(roleId, 'to place')).filter((c) => c.status !== 'assigned')
          .sort((a, b) => value(b) - value(a));
        last = await send(roleId, 'assignCards', { placements: cards.slice(0, easiestFirst.length)
          .map((c, index) => ({ cardId: c.id, opportunityId: easiestFirst[index].id })) });
      }
      const resolved = (await missionRef.get()).get('lifecycleRecord');
      assert.equal(resolved.status, 'resolved', 'The last assignment resolves the mission on the server.');
      // The Mission Leader drops the rewards at a ship of the fleet.
      const dropped = await send(leader, 'dropOff', { shipId: JUMPER_SHIP[leader] });
      const outcome = { cycle, coordinate, siteCode, missionId, opportunityId, leader, participants,
        crewChoice: { preferred, arrived, substituted },
        dealStatus: dealt.status ?? null, foreignHandDenied: foreignHand.status, handsSeen, distributed,
        outcomes: resolved.outcomes.map(({ opportunityId: id, total, difficulty, outcome: result, contributorCount }) =>
          ({ id, total, difficulty, outcome: result, contributorCount })),
        publicState: last.publicState ?? null, dropOff: dropped.status ?? null,
        finalStatus: (await missionRef.get()).get('lifecycleRecord')?.status ?? null };
      record('away mission resolved (G1.5)', { coordinate, outcomes: outcome.outcomes, finalStatus: outcome.finalStatus });
      return outcome;
    }

    // ---- G2.1 Combat: the facilitator stages and declares; the crew make every offered choice.
    const attackRef = db.doc(`sessions/${sessionId}/wolfAttackState/current`);
    const attackState = async () => { const snap = await attackRef.get(); return snap.exists ? snap.data() : null; };
    async function waitFor(read, predicate, label, timeout = 120_000) {
      const deadline = Date.now() + timeout;
      let last;
      while (Date.now() < deadline) {
        last = await read();
        if (predicate(last)) return last;
        await delay(300);
      }
      const brief = last && typeof last === 'object' ? { currentStep: last.currentStep, status: last.status,
        revision: last.revision, launches: last.fighterLaunchChoices, summary: last.decisionSummary } : last;
      throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(brief)?.slice(0, 2000)}`);
    }
    async function setAttackWindow(status, targetGroupId) {
      const window = (await db.doc(`sessions/${sessionId}/wolfAttackWindow/current`).get()).data();
      return gmAccepted('setWolfAttackWindow', { requestId: randomUUID(), expectedRevision: window?.revision ?? 0, status,
        ...(targetGroupId ? { targetGroupId } : {}) });
    }
    // A split fleet (a drive failure can leave ships behind, #646) needs the facilitator to name the
    // fleet group whose pursuit governs the attack. The runner attacks the part holding the AEGIS, read
    // from the server's fleet groups, because its Executive Officer drives the AEGIS Battle Sheet below.
    // With one group the server resolves it, so nothing is named.
    // A destroyed AEGIS leaves no Battle Sheet to drive, so the part with the first ship still in play is attacked.
    const attackTargetGroup = async () => {
      const groups = await fleetParts();
      if (groups.length <= 1) return undefined;
      const { s, usable } = await readiness();
      const aegisInPlay = s.shipDamage?.aegis?.destroyed !== true;
      const group = aegisInPlay ? partOf(groups, 'aegis') : groups.find(({ vesselIds }) => vesselIds.some(usable));
      assert.ok(group, `No fleet group holds ${aegisInPlay ? 'the AEGIS' : 'a ship in play'}: ${JSON.stringify(groups)}`);
      return { id: group.id, vesselIds: group.vesselIds, groups, reason: aegisInPlay ? 'aegis' : 'aegis-destroyed' };
    };
    async function firstOffered(roleIds, readName, readData, accept) {
      for (const roleId of roleIds) {
        const reply = await call(roleId, readName, readData);
        if (reply.status === 200 && accept(reply.result)) return { roleId, view: reply.result };
      }
      return undefined;
    }
    async function runAttack(cycle, shipIds, label) {
      const attack = { cycle, label, shipIds, ranges: [], boarding: [], launches: [] };
      await serviceInterruptions(`before ${label}`);
      const targetGroup = await attackTargetGroup();
      if (targetGroup) attack.targetGroup = targetGroup;
      await setAttackWindow('due', targetGroup?.id);
      const preparation = (await db.doc(`sessions/${sessionId}/wolfAttackPreparation/current`).get()).data();
      const staged = await gmAccepted('stageWolfAttackPreparation', { requestId: randomUUID(),
        expectedRevision: preparation?.revision ?? 0, turn: cycle, shipIds, targetMode: 'pre-rolled',
        targetAssignments: [], modifiers: [], notes: '' });
      const declareRequest = { requestId: randomUUID(), expectedRevision: staged.revision };
      const declared = await gmAccepted('declareWolfAttack', declareRequest);
      assert.deepEqual(await gmAccepted('declareWolfAttack', declareRequest), declared, 'An exact declaration retry replays.');
      attack.declared = { turn: declared.turn, revision: declared.revision };
      record('Wolf attack declared (G2.1)', { cycle, label, shipIds: shipIds.length });
      // Targeting: every launch owner the server waits on decides (the crew holds its fighters back this
      // time) and the Executive Officer keeps the Wolves' own targets. A source can become eligible only
      // after another decides, so the owners keep answering until the first range opens.
      await waitFor(attackState, (s) => s && s.currentStep !== 'declared', `${label} targeting`);
      const LAUNCH_SOURCES = [
        ['fighter-wing-alpha', 'wing-commander', 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-alpha' }],
        ['fighter-wing-bravo', 'wing-commander', 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-bravo' }],
        ['pdf-escort-fighter-wing', 'refinery-124-pdf-colonel', 'getPdfEscortWingLaunch', {}],
        ['maliades', 'dione-engineer', 'getDioneMaliadesLaunch', {}],
      ];
      const decided = new Set();
      const targetingDeadline = Date.now() + 180_000;
      for (;;) {
        const s = await attackState();
        if (s?.status === 'resolved' || ['long-range', 'medium-range', 'short-range', 'boarding'].includes(s?.currentStep)) break;
        if (Date.now() > targetingDeadline) {
          throw new Error(`${label} targeting made no progress: ${JSON.stringify({ step: s?.currentStep, revision: s?.revision,
            launches: s?.fighterLaunchChoices ?? null, commandAndControl: s?.commandAndControl ?? null,
            summary: s?.decisionSummary ?? null }).slice(0, 2000)}`);
        }
        const { ready } = await readiness();
        for (const [sourceId, roleId, getter, query] of LAUNCH_SOURCES) {
          if (decided.has(sourceId) || !ready(roleId)) continue;
          const view = await call(roleId, getter, query);
          if (view.status !== 200 || !view.result.eligible) continue;
          const request = { sourceId, requestId: randomUUID(), expectedTurn: view.result.turn, expectedRevision: view.result.revision,
            ...(sourceId === 'maliades' ? {} : { expectedWingRevision: view.result.wingRevision }) };
          const passed = await call(roleId, 'passWolfFighterLaunchChoice', request);
          if (passed.status === 200) decided.add(sourceId);
          attack.launches.push({ sourceId, roleId, decision: 'hold', status: passed.status, error: passed.error?.message ?? null });
        }
        if (!decided.has('command-and-control') && ready('executive-officer')) {
          const cnc = await call('executive-officer', 'getAegisCommandAndControl', {});
          if (cnc.status === 200 && cnc.result.eligible) {
            const passed = await call('executive-officer', 'passAegisCommandAndControl', { requestId: randomUUID(),
              expectedTurn: cycle, expectedRevision: cnc.result.revision });
            if (passed.status === 200) decided.add('command-and-control');
            attack.commandAndControl = { decision: 'pass', status: passed.status, error: passed.error?.message ?? null };
          }
        }
        await delay(500);
      }
      // Each range: the Executive Officer fires every available AEGIS weapon at the first live contacts.
      const STEPS = ['long-range', 'medium-range', 'short-range', 'boarding'];
      for (const range of ['long-range', 'medium-range', 'short-range']) {
        // A range with nothing to fire is resolved by the server; the attack can open on a later step.
        const reached = await waitFor(attackState, (s) => s?.status === 'resolved' ||
          STEPS.indexOf(s?.currentStep) >= STEPS.indexOf(range), range);
        if (reached.status === 'resolved' || reached.currentStep === 'boarding') break;
        if (reached.currentStep !== range) {
          attack.ranges.push({ range, status: 'resolved-by-server-before-opening' });
          continue;
        }
        const owner = await firstOffered(['executive-officer'], 'getWolfRangeActionChoice', {},
          (view) => Array.isArray(view.eligibleActions));
        if (!owner) { attack.ranges.push({ range, owner: null }); continue; }
        const actionIds = owner.view.eligibleActions.map(({ actionId }) => actionId);
        if (actionIds.length === 0) {
          // Nothing charged and undamaged fires at this range; the server resolves it on its own.
          attack.ranges.push({ range, owner: owner.roleId, actionIds, status: 'no-eligible-action' });
          continue;
        }
        const choice = { requestId: randomUUID(), expectedTurn: cycle, expectedRevision: owner.view.revision, range, actionIds };
        const reply = await call(owner.roleId, 'commitWolfRangeActionChoice', choice);
        if (reply.status !== 200) {
          // Like the console, re-read: a range the server already closed is not a failed choice.
          const current = await attackState();
          if (current?.currentStep !== range) {
            attack.ranges.push({ range, owner: owner.roleId, actionIds, status: 'closed-before-choice',
              reason: reply.error?.message ?? null });
            continue;
          }
          assert.fail(`executive-officer commitWolfRangeActionChoice: ${reply.error?.message}`);
        }
        const committed = reply.result;
        const entry = { range, owner: owner.roleId, actionIds, status: committed.choiceStatus };
        if (committed.choiceStatus === 'targets-required') {
          const view = await accepted(owner.roleId, 'getWolfRangeActionChoice', {});
          const live = view.contacts.filter((contact) => contact.available).map(({ contactId }) => contactId);
          const assignments = view.hitSlots.map(({ actionId, count }) => ({ actionId, contactIds: live.slice(0, Math.min(count, live.length)) }));
          await accepted(owner.roleId, 'assignWolfRangeTargets', { requestId: randomUUID(), expectedTurn: cycle,
            expectedRevision: view.revision, range, assignments });
          entry.hits = view.hitSlots.map(({ actionId, count }) => ({ actionId, count }));
        }
        attack.ranges.push(entry);
      }
      // Boarding: each targeted crew commits its security teams; special choices go to whoever the server offers.
      await waitFor(attackState, (s) => s?.currentStep === 'boarding' || s?.status === 'resolved', 'boarding');
      let idle = 0;
      while ((await attackState()).status !== 'resolved') {
        const s = await attackState();
        let progressed = false;
        const special = await firstOffered(['gm', ...roles], 'getWolfBoardingSpecialChoice',
          {}, (view) => view.type === 'wolf-boarding-special-choice-view');
        if (special) {
          const choice = special.view.choice;
          const command = choice.kind === 'militia'
            ? { kind: 'militia', targetShipId: choice.targetShipId, militiaDoubleTeams: choice.doubleDiceAvailable,
              militiaFrontLineDice: choice.maxFrontLineDice > 0 ? 1 : 0 }
            : choice.kind === 'reroll'
              ? { kind: 'reroll', source: choice.source, targetShipId: choice.targetShipId,
                dieIndexes: choice.dice.filter((die) => !choice.alreadyRerolled.map((i) => (typeof i === 'number' ? i : i.dieIndex))
                  .includes(die.dieIndex)).slice(0, choice.maxRerolls).map((die) => die.dieIndex) }
              : choice.kind === 'relocation'
                ? { kind: 'relocation', craftId: choice.craftId, targetShipId: null, expectedControlRevision: choice.controlRevision }
                : { kind: 'commander-ruling', targetShipId: choice.targetShipId,
                  rulingText: 'For this attack, treat the unresolved Commander consequence as contained.' };
          await accepted(special.roleId, 'commitWolfBoardingSpecialChoice', { requestId: randomUUID(),
            expectedTurn: special.view.turn, expectedRevision: special.view.revision, choice: command,
            ...(special.roleId === 'gm' ? { instanceId } : {}) });
          attack.boarding.push({ special: choice.kind, roleId: special.roleId });
          progressed = true;
        } else {
          const pending = s.decisionSummary?.boarding?.targets?.find((target) => target.status === 'pending' &&
            !s.boardingDefenceChoices?.[target.targetShipId]);
          if (pending) {
            const candidates = roles.filter((roleId) => pending.actors.some((a) => a.uid === f.byRole(roleId).localId));
            const owner = await firstOffered(candidates, 'getWolfBoardingDefenceChoice', {},
              (view) => view.choiceStatus === 'pending' && view.targetShipId === pending.targetShipId);
            if (owner) {
              await accepted(owner.roleId, 'commitWolfBoardingDefenceChoice', { requestId: randomUUID(), expectedTurn: cycle,
                expectedRevision: owner.view.revision, targetShipId: owner.view.targetShipId,
                securityTeams: owner.view.availableSecurityTeams });
              attack.boarding.push({ shipId: owner.view.targetShipId, roleId: owner.roleId,
                securityTeams: owner.view.availableSecurityTeams });
              progressed = true;
            }
          }
        }
        if (progressed) { idle = 0; continue; }
        if (++idle > 240) throw new Error(`Boarding made no progress: ${JSON.stringify({ step: s.currentStep, status: s.status,
          boarding: s.decisionSummary?.boarding ?? null })}`);
        await delay(300);
      }
      const resolved = await attackState();
      attack.result = { status: resolved.status, revision: resolved.revision,
        survivingWolfShips: (resolved.calculationReceipt?.survivingWolfShips ?? []).map(({ shipId }) => shipId),
        shipDamage: Object.fromEntries(Object.entries((await sessionData()).shipDamage ?? {})
          .map(([shipId, damage]) => [shipId, { damaged: damage.damagedSystemIds?.length ?? 0, destroyed: damage.destroyed === true }])) };
      record('Wolf attack resolved (G2.1)', { cycle, label, survivors: attack.result.survivingWolfShips.length,
        ranges: attack.ranges.map(({ range, owner, status }) => `${range}:${owner}:${status}`), boarding: attack.boarding.length });
      await serviceInterruptions(`after ${label}`);
      return attack;
    }

    // ---- Fuel runs: a ship's own engineering shuttle fetches Refinery 124 fuel for the next jump.
    const FUEL_SHUTTLE = { dione: ['philia', 'dione-engineer'], icebreaker: ['blacksmith', 'icebreaker-engineer'],
      shepherd: ['black-sheep', 'shepherd-engineer'], quellon: ['condor', 'quellon-engineer'] };
    const controlRevision = async (shuttleId) => (await sessionData()).shuttleControl?.[shuttleId]?.revision ?? 0;
    async function shuttleTrip(roleId, shuttleId, destinationShipId, cycle) {
      const departureId = randomUUID();
      await accepted(roleId, 'requestShuttleDeparture', { requestId: departureId, shuttleId, destinationShipId,
        expectedControlRevision: await controlRevision(shuttleId), expectedCycle: cycle });
      const transitId = randomUUID();
      await accepted(roleId, 'beginShuttleTransit', { requestId: transitId, shuttleId,
        expectedDepartureRequestId: departureId, expectedControlRevision: await controlRevision(shuttleId), expectedCycle: cycle });
      await delay(60_500);
      let arrived;
      for (let attempt = 0; attempt < 40 && !arrived; attempt += 1) {
        const reply = await call(roleId, 'completeShuttleArrival', { shuttleId, transitRequestId: transitId,
          expectedControlRevision: await controlRevision(shuttleId) });
        if (reply.status === 200) arrived = reply.result;
        else await delay(1_500);
      }
      assert.ok(arrived, `${shuttleId} arrives at ${destinationShipId}.`);
      return arrived;
    }
    async function cargo(roleId, shuttleId, direction, amount, resourceId = 'fuel') {
      return accepted(roleId, 'transferShuttleCargoCommand', { requestId: randomUUID(), shuttleId, resourceId,
        direction, amount, expectedControlRevision: await controlRevision(shuttleId) });
    }

    // ---- Supply runs: ships short of next cycle's Short rations fetch food and water from a ship with surplus.
    const CARGO_SHUTTLES = { ...FUEL_SHUTTLE, 'refinery-124': ['chacau', 'refinery-124-engineer'] };
    async function supplyRuns(cycle) {
      const { s, usable, ready } = await readiness();
      const nav = await navigation();
      const here = (shipId) => nav.shipGalacticCoordinates[shipId];
      // A shuttle flies only within its fleet group (#647): supplies move between ships of one part.
      const parts = await fleetParts();
      const ships = SHIPS.filter(usable);
      const need = {}, stock = {};
      for (const shipId of ships) {
        const schedule = shipRationSchedule(shipId, s.shipSurvivors[shipId]);
        need[shipId] = { food: schedule.food[2], water: schedule.water[2] };
        stock[shipId] = { food: s.shipResources[shipId].food, water: s.shipResources[shipId].water };
      }
      const surplus = (shipId, res) => stock[shipId][res] - need[shipId][res];
      const busy = new Set();
      const carrierFor = (shipId) => {
        const [shuttleId, roleId] = CARGO_SHUTTLES[shipId] ?? [];
        const docked = (s.shuttleDockings ?? []).some((d) => d.shuttleId === shuttleId && d.shipId === shipId);
        return shuttleId && !busy.has(shuttleId) && docked && ready(roleId) ? { shuttleId, roleId, home: shipId } : undefined;
      };
      const plans = [];
      for (const target of [...ships].sort((a, b) => (surplus(a, 'food') + surplus(a, 'water')) - (surplus(b, 'food') + surplus(b, 'water')))) {
        for (const res of ['food', 'water']) {
          const deficit = -surplus(target, res);
          if (deficit <= 0) continue;
          const source = ships.filter((shipId) => shipId !== target && here(shipId) === here(target) &&
            partOf(parts, shipId) === partOf(parts, target) && surplus(shipId, res) > 0)
            .sort((a, b) => surplus(b, res) - surplus(a, res))[0];
          if (!source) continue;
          const amount = Math.min(deficit, surplus(source, res));
          const carrier = carrierFor(target) ?? carrierFor(source);
          if (!carrier) continue;
          busy.add(carrier.shuttleId);
          stock[source][res] -= amount; stock[target][res] += amount;
          plans.push({ ...carrier, source, target, resourceId: res, amount });
        }
      }
      const runs = await Promise.all(plans.map(async (plan) => {
        const { shuttleId, roleId, home, source, target, resourceId, amount } = plan;
        try {
          if (home === source) {
            await cargo(roleId, shuttleId, 'load', amount, resourceId);
            await shuttleTrip(roleId, shuttleId, target, cycle);
            await cargo(roleId, shuttleId, 'unload', amount, resourceId);
            await shuttleTrip(roleId, shuttleId, home, cycle);
          } else {
            await shuttleTrip(roleId, shuttleId, source, cycle);
            await cargo(roleId, shuttleId, 'load', amount, resourceId);
            await shuttleTrip(roleId, shuttleId, home, cycle);
            await cargo(roleId, shuttleId, 'unload', amount, resourceId);
          }
          return { ...plan, status: 'delivered' };
        } catch (error) {
          return { ...plan, status: 'not-delivered', reason: String(error.message).slice(0, 200) };
        }
      }));
      record('supply runs', { cycle, runs: runs.map(({ shuttleId, source, target, resourceId, amount, status }) =>
        `${shuttleId}:${amount} ${resourceId} ${source}->${target}:${status}`) });
      return runs;
    }
    async function fuelRuns(cycle, needs) {
      const { s: now, usable, ready } = await readiness();
      const nav = await navigation();
      const docked = (shuttleId, shipId) => (now.shuttleDockings ?? []).some((d) => d.shuttleId === shuttleId && d.shipId === shipId);
      // A shuttle flies only within its fleet group (#647): the Refinery's fuel reaches only ships in its part.
      const parts = await fleetParts();
      const runs = await Promise.all(Object.entries(needs).filter(([shipId, units]) => units > 0 && usable(shipId) &&
        partOf(parts, shipId) === partOf(parts, 'refinery-124') &&
        ready(FUEL_SHUTTLE[shipId][1]) && docked(FUEL_SHUTTLE[shipId][0], shipId) &&
        nav.shipGalacticCoordinates[shipId] === nav.shipGalacticCoordinates['refinery-124']).map(async ([shipId, units]) => {
        const [shuttleId, roleId] = FUEL_SHUTTLE[shipId];
        try {
          await shuttleTrip(roleId, shuttleId, 'refinery-124', cycle);
          await cargo(roleId, shuttleId, 'load', units);
          await shuttleTrip(roleId, shuttleId, shipId, cycle);
          await cargo(roleId, shuttleId, 'unload', units);
          return { shipId, shuttleId, roleId, units, status: 'delivered' };
        } catch (error) {
          return { shipId, shuttleId, roleId, units, status: 'not-delivered', reason: String(error.message).slice(0, 200) };
        }
      }));
      const fuel = Object.fromEntries(Object.entries((await sessionData()).shipResources).map(([shipId, r]) => [shipId, r.fuel]));
      record('engineering shuttles fetched Refinery fuel', { cycle, runs, fuel });
      return { cycle, runs, fuel };
    }

    // ---- G2.2 Deduction: the Wolf agent acts; the server rolls the private clue for the facilitator.
    async function deduction(cycle) {
      const cards = {};
      for (const roleId of roles) {
        const card = await entitledRead(roleId, `sessions/${sessionId}/secrets/loyalty-${f.byRole(roleId).localId}`);
        assert.equal(card.status, 200, `${roleId} reads its own loyalty card.`);
        cards[roleId] = card.data.payload.kind;
      }
      const wolves = Object.entries(cards).filter(([, kind]) => kind === 'wolf-agent').map(([roleId]) => roleId);
      assert.equal(wolves.length, 1, 'One Wolf agent at 12 players.');
      const wolf = wolves[0];
      const bystander = roles.find((roleId) => roleId !== wolf && !browserRoles.includes(roleId));
      const foreignCard = await entitledRead(bystander, `sessions/${sessionId}/secrets/loyalty-${f.byRole(wolf).localId}`);
      assert.notEqual(foreignCard.status, 200, 'Another member cannot read the Wolf agent\'s card.');
      const request = { requestId: randomUUID(), expectedCycle: cycle,
        message: 'The fleet holds at the Lichen-Covered Asteroids and plans a deeper jump next.' };
      // The Wolf acts only while live in its cover role. A Wolf who fled a destroyed ship, died or was re-roled is
      // refused by the server's Wolf authority, so no clue is rolled; the runner records that the Wolf could not act.
      const wolfPlayer = (await db.doc(`sessions/${sessionId}/players/${f.byRole(wolf).localId}`).get()).data() ?? {};
      const wolfStranded = wolfPlayer.escapeState != null || wolfPlayer.replacementStatus != null ||
        wolfPlayer.replacementRoleId != null;
      const wolfState = { shipId: shipForRole(wolf), shipDestroyed: (await sessionData()).shipDamage?.[shipForRole(wolf)]?.destroyed === true,
        escapeState: wolfPlayer.escapeState?.status ?? null, replacementStatus: wolfPlayer.replacementStatus ?? null,
        replacementRoleId: wolfPlayer.replacementRoleId ?? null, stranded: wolfStranded };
      let submitted;
      if (wolfStranded) {
        const refused = await call(wolf, 'submitWolfIntelligence', request);
        assert.notEqual(refused.status, 200, `A stranded Wolf cannot act: ${JSON.stringify(wolfState)}`);
        assert.equal(refused.error?.message, 'Only a live active Wolf in its assigned cover role may use this action.',
          'The server refuses a stranded Wolf with the Wolf authority refusal.');
        submitted = { status: 'refused', action: null, reason: refused.error.message };
        record('the Wolf agent could not act (G2.2)', { wolf, ...wolfState });
      } else {
        submitted = await accepted(wolf, 'submitWolfIntelligence', request);
        assert.deepEqual(await accepted(wolf, 'submitWolfIntelligence', request), submitted, 'An exact Wolf action retry replays.');
      }
      const clue = await entitledRead('gm', `sessions/${sessionId}/wolfClueDisclosure/current`);
      if (wolfStranded) {
        assert.equal((await db.doc(`sessions/${sessionId}/wolfClueDisclosure/current`).get()).exists, false,
          'No clue is disclosed when the Wolf could not act.');
        assert.notEqual(clue.status, 200, 'The facilitator reads no clue when none was disclosed.');
      }
      else assert.equal(clue.status, 200, 'The facilitator reads the private clue disclosure.');
      const memberClue = await entitledRead(bystander, `sessions/${sessionId}/wolfClueDisclosure/current`);
      assert.notEqual(memberClue.status, 200, 'A crew member cannot read the facilitator\'s clue.');
      const wolfClue = await entitledRead(wolf, `sessions/${sessionId}/wolfClueDisclosure/current`);
      assert.notEqual(wolfClue.status, 200, 'The Wolf agent cannot read the facilitator\'s clue.');
      const outcome = { cycle, wolfRole: wolf, wolfState, loyaltyKinds: Object.values(cards).reduce((all, kind) =>
        ({ ...all, [kind]: (all[kind] ?? 0) + 1 }), {}), submitted: { status: submitted.status ?? null, action: submitted.action ?? null },
      foreignCardDenied: foreignCard.status, clue: clue.data ? { clueTier: clue.data.clueTier ?? null, increment: clue.data.increment ??
        clue.data.suspicionIncrement ?? null, roll: clue.data.roll ?? null, total: clue.data.total ?? null,
      instruction: clue.data.facilitatorInstruction ?? clue.data.disclosure ?? null } : { status: clue.status }, memberClueDenied: memberClue.status,
      wolfClueDenied: wolfClue.status };
      if (!wolfStranded) record('Wolf agent acted; private clue reached only the facilitator (G2.2)', { clueTier: outcome.clue.clueTier,
        total: outcome.clue.total });
      return outcome;
    }

    // ---- G2.3 Crisis: a presidential election by secret weighted ballots, then its crisis outcome.
    const PREFERRED_VOTERS = ['admiral', 'dione-president', 'icebreaker-engineer', 'shepherd-scientist', 'quellon-explorer',
      'refinery-124-engineer'];
    async function openElection(cycle) {
      await serviceInterruptions('before election policy');
      // #649: while the fleet is split, the election belongs to the part holding the Dione, and the server refuses
      // a ballot from any other part. The facilitator draws the electorate from the Dione's part only.
      const parts = await fleetParts();
      const dionePart = parts.length > 1 ? partOf(parts, 'dione') : undefined;
      if (parts.length > 1) assert.ok(dionePart, `No fleet group holds the Dione: ${JSON.stringify(parts)}`);
      const electorateShips = dionePart ? SHIPS.filter((shipId) => dionePart.vesselIds.includes(shipId)) : SHIPS;
      const VOTERS = [];
      for (const shipId of electorateShips) {
        const voter = await crewFor(shipId, PREFERRED_VOTERS);
        if (voter) VOTERS.push(voter);
      }
      assert.ok(VOTERS.length > 0, `The Dione's part has a voter: ${JSON.stringify({ parts, electorateShips })}`);
      // #665 S4: the procedure is fixed once per game (only revision 0 is current), so the run cannot hold a second
      // election after a later split. When the fleet is already split here, the facilitator also names one crewed
      // voter from another part, so the server asks for the split-electorate decision (#620) and the facilitator
      // confirms it ("Fix this electorate anyway"). The evidence records whether a split preceded the election.
      let outsideNominee = null;
      if (dionePart) {
        for (const shipId of SHIPS.filter((id) => !dionePart.vesselIds.includes(id))) {
          outsideNominee = await crewFor(shipId, PREFERRED_VOTERS);
          if (outsideNominee) { VOTERS.push(outsideNominee); break; }
        }
      }
      evidence.checks.electionDuringSplit = { cycle, split: Boolean(dionePart), parts, outsideNominee,
        partitionsBefore: (evidence.checks.fleetPartitions ?? []).map(({ cycle: at, groups }) => ({ cycle: at, groups })) };
      record('election electorate during a split (#665 S4)', evidence.checks.electionDuringSplit);
      // One representative per ship under ship-population weighting: a lone Dione has no second candidate, so the
      // facilitator elects a President alone.
      const vicePresidentEnabled = VOTERS.length > 1;
      const policy = { eligibleVoterUids: VOTERS.map((roleId) => f.byRole(roleId).localId), votingSystem: 'plurality',
        populationWeighting: 'ship-population', openCycle: cycle, closeCycle: cycle, vicePresidentEnabled,
        campaigning: 'structured', supplyUse: 'prohibited',
        campaignInstructions: 'One short statement per candidate. No fleet supplies may be used.', tieRule: 'facilitator-choice' };
      const current = (await db.doc(`sessions/${sessionId}/presidentialElections/current`).get()).data();
      // Batch D #620 (S4): while the fleet is split, the server asks the facilitator to confirm an electorate that
      // names a voter outside the Dione's part, and fixes nothing until they do. The facilitator sends the policy
      // as the console does; if the server asks, they confirm with `confirmSplitElectorate: true` ("Fix this
      // electorate anyway"). Voters the server places in another part may not vote (#649), so they are refused.
      const request = { requestId: randomUUID(), expectedRevision: current?.revision ?? 0, policy };
      const plain = await call('gm', 'configurePresidentialElection', request);
      let configured;
      let splitElectorate = null;
      let outsideVoters = [];
      if (plain.status !== 200 && plain.error?.details?.resolutionRequired === 'split-electorate') {
        assert.ok(dionePart, `The server asks for a split-electorate decision only while the fleet is split: ${plain.error.message}`);
        const nothingFixed = (await db.doc(`sessions/${sessionId}/presidentialElections/current`).get()).data();
        assert.equal(nothingFixed?.revision ?? 0, current?.revision ?? 0, 'The refused election policy fixes nothing.');
        const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs;
        const dioneMembers = groups.find((doc) => (doc.get('vesselIds') ?? []).includes('dione'))?.get('memberUids') ?? [];
        outsideVoters = VOTERS.filter((roleId) => !dioneMembers.includes(f.byRole(roleId).localId));
        configured = await gmAccepted('configurePresidentialElection', { ...request, requestId: randomUUID(),
          confirmSplitElectorate: true });
        splitElectorate = { path: 'refused-then-confirmed', explanation: plain.error.details.explanation ?? null, outsideVoters };
        if (outsideNominee) assert.ok(outsideVoters.includes(outsideNominee), 'The server names the voter from another part.');
      } else {
        assert.equal(plain.status, 200, `gm configurePresidentialElection: ${plain.error?.message ?? 'denied'}`);
        assert.notEqual(plain.result?.status, 'stale', 'gm configurePresidentialElection returned stale authority');
        configured = plain.result;
        assert.equal(outsideNominee, null, 'A voter from another part makes the server ask for the split-electorate decision.');
        if (dionePart) splitElectorate = { path: 'accepted-without-confirm' };
      }
      if (splitElectorate) record('facilitator fixed the split-fleet electorate (#620 S4)', { cycle, ...splitElectorate });
      // Each voter's own member projection names the candidates; the voters choose.
      const ballots = {};
      const memberView = await accepted(VOTERS[0], 'resumeSession', {});
      const candidates = memberView.session?.presidentialElection?.candidates ?? null;
      const stored = (await db.doc(`sessions/${sessionId}/presidentialElections/current`).get()).data();
      const candidateIdFor = (roleId) => stored.candidateIdsByUid[f.byRole(roleId).localId];
      // Each ship's voter backs its own preference among the standing candidates (the ships' voters).
      for (const [index, roleId] of VOTERS.entries()) {
        const president = index % 3 === 1 ? VOTERS[1] ?? VOTERS[0] : VOTERS[0];
        const vicePresident = VOTERS.find((candidate) => candidate !== president);
        const ballot = { requestId: randomUUID(), expectedRevision: configured.revision,
          presidentCandidateId: candidateIdFor(president),
          ...(vicePresidentEnabled ? { vicePresidentCandidateId: candidateIdFor(vicePresident) } : {}) };
        if (outsideVoters.includes(roleId)) {
          const refused = await call(roleId, 'castPresidentialBallot', ballot);
          assert.notEqual(refused.status, 200, `${roleId} votes from outside the Dione's part while the fleet is split (#649).`);
          // #530 N4: pin the #649 refusal itself, so a ballot refused for another reason fails here.
          assert.equal(refused.error?.status, 'PERMISSION_DENIED', `${roleId}: ${refused.error?.message}`);
          assert.equal(refused.error?.message,
            'While the fleet is split, ballots are cast only in the part of the fleet with the Dione.',
            'The server refuses an outside voter with the split-fleet ballot refusal.');
          ballots[roleId] = 'refused-other-part';
          continue;
        }
        const cast = await accepted(roleId, 'castPresidentialBallot', ballot);
        assert.equal(Object.hasOwn(cast, 'ballot'), false, 'A voter receives no ballot contents.');
        if (roleId === VOTERS[0]) assert.deepEqual(await accepted(roleId, 'castPresidentialBallot', ballot), cast);
        ballots[roleId] = cast.status;
      }
      const split = dionePart ? { dionePart: dionePart.id, electorateShips, parts, electorate: splitElectorate } : null;
      record('secret weighted ballots cast (G2.3)', { cycle, voters: VOTERS, split });
      return { cycle, voters: VOTERS, split, policyRevision: configured.revision, state: configured.state, ballots,
        memberCandidateView: candidates !== null };
    }
    async function resolveElectionCrisis(cycle, election) {
      await serviceInterruptions('before election tally');
      const resolved = await gmAccepted('resolvePresidentialElection', { requestId: randomUUID(),
        expectedRevision: election.policyRevision });
      assert.equal(resolved.state, 'resolved');
      // A member still aboard a ship in play reads the projection (the Quellon Explorer unless it has left play).
      const { ready } = await readiness();
      const projectionReader = ['quellon-explorer', ...roles].find((roleId) => !browserRoles.includes(roleId) && ready(roleId));
      assert.ok(projectionReader, 'A member aboard a ship in play reads the election projection.');
      const member = await accepted(projectionReader, 'resumeSession', {});
      const projection = member.session?.presidentialElection ?? null;
      assert.doesNotMatch(JSON.stringify(projection ?? {}), /winnerUid|candidateIdsByUid|voterShipIds|ballot\s*:/,
        'The member projection shows no ballots or identity-mapped votes.');
      const crisisId = `base-presidential-election-cycle-${cycle}`;
      const base = { crisisId, crisisKind: 'presidential-election', title: 'Presidential election',
        details: 'The fleet has elected its President under the published procedure.' };
      const current = (await db.doc(`sessions/${sessionId}/crisisState/current`).get()).data();
      const transition = (state, expectedRevision, extra = {}) => gmAccepted('transitionCrisis', { requestId: randomUUID(),
        expectedRevision, ...base, state, ...extra });
      const draft = await transition('draft', current?.revision ?? 0);
      const delivered = await transition('delivered', draft.revision, { deliveryPressure: 'hold' });
      const debated = await transition('debated', delivered.revision);
      const capitalBefore = (await sessionData()).politicalCapital?.balance ?? 0;
      const resolution = { requestId: randomUUID(), expectedRevision: debated.revision, ...base, state: 'resolved',
        formalAnnouncement: { title: 'Presidential election result',
          details: 'The server tally selected the President and Vice President.' } };
      const crisisResolved = await gmAccepted('transitionCrisis', resolution);
      assert.deepEqual(await gmAccepted('transitionCrisis', resolution), crisisResolved, 'An exact crisis resolution retry replays.');
      const capitalAfter = (await sessionData()).politicalCapital?.balance ?? 0;
      const announced = await transition('announced', crisisResolved.revision);
      const closed = await transition('closed', announced.revision);
      const outcome = (await db.doc(`sessions/${sessionId}/crisisOutcomes/${crisisId}`).get()).data();
      const offices = (await sessionData()).presidentialOffices ?? {};
      const result = { cycle, electionState: resolved.state, presidentRole: roles.find((roleId) =>
        f.byRole(roleId).localId === offices.presidentUid) ?? null, vicePresidentRole: roles.find((roleId) =>
        f.byRole(roleId).localId === offices.vicePresidentUid) ?? null, totalVotes: resolved.tally?.president?.totalVotes ?? null,
      crisisState: closed.state, capitalBefore, capitalAfter, capitalDelta: outcome?.capitalDelta ?? null };
      record('election tallied and crisis closed (G2.3)', result);
      return result;
    }

    // ---- G2.4 Ending and debrief: the members read the frozen ending; the facilitator closes the session.
    async function readEnding(final) {
      const s = await sessionData();
      const snapshot = s.debriefSnapshot ?? {};
      const ledger = snapshot.survivorOutcome ?? null;
      const outcome = { phase: s.phase, currentTurn: s.currentTurn, source: snapshot.source ?? null,
        result: snapshot.result ?? null, cause: snapshot.cause ?? null, ledger };
      assert.equal(s.phase, 'debrief', 'Advancing the final cycle enters the debrief.');
      assert.ok(ledger, 'The final-cycle debrief freezes the server survivor ledger.');
      for (const roleId of browserRoles) {
        const member = members[roleId];
        const dialog = member.page.getByRole('dialog', { name: 'Endgame evaluation' });
        await dialog.waitFor({ timeout: 120_000 });
        const text = (await dialog.textContent()).replace(/\s+/g, ' ');
        outcome[`dialog-${roleId}`] = text.slice(0, 1500);
        assert.ok(text.includes(`Final survivors${ledger.finalSurvivors.toLocaleString('en-US')}`),
          `${roleId} sees the frozen final survivors.`);
        await member.page.screenshot({ path: join(evidenceDirectory, `debrief-${roleId}.png`), fullPage: true });
      }
      // A member whose ship survived continues from the ending back to the ship's Roles view by keyboard.
      const { seated } = await readiness();
      const readerRole = browserRoles.find((roleId) => !s.shipDamage?.[shipForRole(roleId)]?.destroyed && seated(roleId)) ??
        browserRoles.find((roleId) => !s.shipDamage?.[shipForRole(roleId)]?.destroyed) ?? browserRoles[0];
      const reader = members[readerRole];
      const dialog = reader.page.getByRole('dialog', { name: 'Endgame evaluation' });
      await dialog.getByRole('button', { name: 'Continue', exact: true }).focus();
      await reader.page.keyboard.press('Enter');
      await dialog.waitFor({ state: 'detached', timeout: 15_000 });
      // Continue leaves the member on the stations and consoles chooser, with a visible control back to the ending.
      const review = reader.page.getByRole('button', { name: /Review endgame evaluation/i });
      await review.waitFor({ timeout: 30_000 });
      await reader.page.getByRole('heading', { name: /Stations and consoles/i }).waitFor({ timeout: 30_000 });
      const hashAfterContinue = await reader.page.evaluate(() => window.location.hash);
      await reader.page.screenshot({ path: join(evidenceDirectory, `after-continue-${readerRole}.png`), fullPage: true });
      await review.focus();
      await reader.page.keyboard.press('Enter');
      await dialog.waitFor({ timeout: 30_000 });
      outcome.continueToRoles = { readerRole, hashAfterContinue, reviewReopensEnding: true };
      // The facilitator closes the session; the debrief stays readable to the GM and to members.
      const closed = await gmAccepted('closeSession', { requestId: randomUUID() });
      assert.equal(closed.phase, 'closed');
      // The member-session read takes no facilitator instance, as the station runner's GM read.
      const gmReply = await f.call(gm, 'getCurrentMemberSession', { sessionId });
      actions.push({ at: new Date().toISOString(), actor: 'gm', via: 'http', name: 'getCurrentMemberSession', status: gmReply.status });
      assert.equal(gmReply.status, 200, `gm getCurrentMemberSession: ${gmReply.error?.message}`);
      const gmHistory = gmReply.result;
      const gmSnapshot = (gmHistory.session ?? gmHistory).debriefSnapshot;
      const memberHistory = await accepted(readerRole, 'getCurrentMemberSession', {});
      const memberSnapshot = (memberHistory.session ?? memberHistory).debriefSnapshot;
      assert.ok(gmSnapshot && memberSnapshot, 'The closed debrief is readable to the GM and to a member.');
      assert.ok(!JSON.stringify(memberSnapshot).includes('fleet-1'), 'Members never read group ids.');
      await reader.reload();
      const closedDialog = reader.page.getByRole('dialog', { name: 'Endgame evaluation' });
      await closedDialog.getByText('Session closed after Cycle', { exact: false }).waitFor({ timeout: 90_000 });
      await reader.page.screenshot({ path: join(evidenceDirectory, `closed-debrief-${readerRole}.png`), fullPage: true });
      outcome.closed = { phase: closed.phase, gmReadsDebrief: true, memberReadsDebrief: true };
      record('final cycle ended in the debrief; the facilitator closed the session (G2.4)',
        { source: outcome.source, result: outcome.result, finalSurvivors: ledger.finalSurvivors });
      return { final, ...outcome };
    }

    // ================= The game =================
    for (const roleId of BROWSER_ROLES) {
      await members[roleId].page.goto(`${app.url}/#/console`);
      await members[roleId].until('live member after ordinary join', (st) => st.connection === 'live' && st.sessionId === sessionId);
    }
    // G1.1: every printed role resumes into its own station in the one started session.
    const roleEntry = {};
    for (const roleId of roles) {
      if (members[roleId]) {
        const st = await members[roleId].until(`${roleId} station`, (view) => view.assignedRoleId === roleId);
        roleEntry[roleId] = { via: 'browser', assignedRoleId: st.assignedRoleId, activeConsoleRoleId: st.activeConsoleRoleId,
          cycle: (await sessionData()).currentTurn };
        continue;
      }
      const resumed = await accepted(roleId, 'resumeSession', {});
      const me = resumed.player ?? resumed.me ?? {};
      roleEntry[roleId] = { via: 'http', assignedRoleId: me.assignedRoleId ?? null, activeConsoleRoleId: me.activeConsoleRoleId ?? null,
        sessionId: resumed.session?.id ?? null, cycle: resumed.session?.currentTurn ?? null };
    }
    const s0 = await sessionData();
    evidence.checks.g11Setup = { sessionId, playerCount: s0.playerCount ?? s0.setup?.playerCount ?? null,
      activeVesselIds: s0.activeVesselIds, turnLimit: s0.turnLimit ?? s0.setup?.turnLimit ?? null,
      cycle: s0.currentTurn, phase: s0.phase, roleEntry };
    assert.deepEqual([...s0.activeVesselIds].sort(), [...SHIPS].sort(), 'All six core ships are in play.');
    for (const [roleId, entered] of Object.entries(roleEntry)) {
      assert.equal(entered.assignedRoleId, roleId, `${roleId} resumes into its own role.`);
      assert.equal(entered.activeConsoleRoleId, roleId, `${roleId} holds its own console.`);
    }
    record('every printed role entered its station (G1.1)', { roles: Object.keys(roleEntry).length });
    stage('setup');

    for (let cycle = 1; cycle <= 6; cycle += 1) {
      await refreshTokens();
      const entry = { cycle, maintenance: [] };
      evidence.cycles.push(entry);
      // The fleet's plan: Lichen-Covered Asteroids in Cycle 1, then the scouted Abandoned Explorer Outpost in
      // Cycle 3, then the next stop that keeps the fleet ahead of the Wolves (#530); a ship not yet there charges
      // its Jump Drive when it can pay the printed fuel.
      const destination = cycle === 1 ? '1413' : cycle === 2 ? null : cycle === 3 ? '6837' : await nextStop(cycle);
      const startNav = await navigation();
      const startStore = (await sessionData()).shipResources;
      const willJump = (shipId) => destination !== null && startNav.shipGalacticCoordinates[shipId] !== destination &&
        startStore[shipId].fuel >= jumpFuelFor(shipId, startNav.shipGalacticCoordinates[shipId], destination);
      for (const shipId of SHIPS) {
        entry.maintenance.push(await maintainShip(shipId, cycle, { jump: willJump(shipId) }));
        await serviceInterruptions(`cycle ${cycle} ${shipId} maintenance`);
      }
      record('maintenance complete', { cycle, ships: entry.maintenance.map(({ shipId, rations, charged }) => ({ shipId, rations, charged })) });
      evidence.checks[`g12Maintenance${cycle}`] = entry.maintenance.map(({ shipId, roleId, rations, charged, unrest }) =>
        ({ shipId, roleId, rations, charged, unrest }));
      stage(`maintenance-${cycle}`);
      let election;
      if (cycle === 2) {
        // The President's term ends: the facilitator fixes the procedure and the ships vote in the Team Phase.
        election = entry.election = await openElection(cycle);
        stage('ballots');
      }
      await waitForTeamPhaseEnd(cycle);
      if (cycle === 1) {
        evidence.checks.g14Scout = entry.scout = await scout(cycle, '6837');
        stage('scout');
        evidence.checks.g13Jump = entry.jump = await jumpFleet(cycle, '1413');
        stage('jump');
        await ensureAirspace(cycle);
        evidence.checks.g15Mission = entry.mission = await runMission(cycle, '1413',
          { leader: 'wing-commander', participants: ['wing-commander', 'icebreaker-miner', 'quellon-explorer'] });
        stage('mission');
        // The printed first-cycle attack: 5 Wolf Assault Transports with 10 Wolf Fighter Wings.
        evidence.checks.g21Combat = entry.attack = await runAttack(cycle,
          [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')], 'opening attack');
        stage('combat');
      }
      if (cycle === 2) {
        evidence.checks.g22Deduction = entry.deduction = await deduction(cycle);
        stage('deduction');
        evidence.checks.g23Crisis = entry.crisis = await resolveElectionCrisis(cycle, election);
        stage('crisis');
      }
      if (cycle >= 2 && cycle <= 4) {
        // Ships still short of next cycle's jump fetch Refinery fuel with their own engineering shuttles.
        const store = (await sessionData()).shipResources;
        const nav = await navigation();
        const fuelTarget = destination ?? '6837';
        const refineryFuel = store['refinery-124'].fuel -
          (jumpFuelFor('refinery-124', nav.shipGalacticCoordinates['refinery-124'], fuelTarget) || SHORT_JUMP_FUEL['refinery-124']);
        // Only ships in the Refinery's own part and system can fetch its fuel (#647), so only they share it out.
        // A Refinery that is destroyed, closed or in mutiny fuels no one, as a table would skip it (#530).
        const parts = await fleetParts();
        const refineryOut = shipActionBlocker({ session: await sessionData(), shipId: 'refinery-124' }, tableApp);
        const withRefinery = (shipId) => !refineryOut &&
          partOf(parts, shipId) === partOf(parts, 'refinery-124') &&
          nav.shipGalacticCoordinates[shipId] === nav.shipGalacticCoordinates['refinery-124'];
        const needs = Object.fromEntries(Object.keys(FUEL_SHUTTLE).map((shipId) => [shipId,
          nav.shipGalacticCoordinates[shipId] === fuelTarget || !withRefinery(shipId) ? 0
            : Math.max(0, jumpFuelFor(shipId, nav.shipGalacticCoordinates[shipId], fuelTarget) - store[shipId].fuel)]));
        if (refineryFuel > 0 && Object.values(needs).some(Boolean)) {
          let left = refineryFuel;
          for (const shipId of Object.keys(needs)) { needs[shipId] = Math.min(needs[shipId], left); left -= needs[shipId]; }
          await ensureAirspace(cycle);
          (entry.fuel ??= []).push(await fuelRuns(cycle, needs));
        } else if (refineryOut) {
          (entry.fuel ??= []).push({ cycle, runs: [], skipped: `refinery-124:${refineryOut}` });
        }
        stage(`fuel-${cycle}`);
      }
      if (destination && cycle >= 3) {
        // The Scientist's earlier scout named the Abandoned Explorer Outpost; from Cycle 4 the next stop. Ships not
        // there jump when charged and fuelled.
        const nav = await navigation();
        const store = (await sessionData()).shipResources;
        const charged = new Set(entry.maintenance.filter(({ charged: consoles }) => consoles?.includes('jump-drive'))
          .map(({ shipId }) => shipId));
        const movers = SHIPS.filter((shipId) => nav.shipGalacticCoordinates[shipId] !== destination && charged.has(shipId) &&
          store[shipId].fuel >= jumpFuelFor(shipId, nav.shipGalacticCoordinates[shipId], destination));
        if (movers.length) {
          entry.jump = await jumpFleet(cycle, destination, movers);
          (evidence.checks.g13LaterJumps ??= []).push(entry.jump);
        }
        stage(`jump-${cycle}`);
      }
      if (cycle === 4) {
        // One later attack, as the facilitator guide prescribes (15–24 damage capacity). Surviving Wolf
        // Fighter Wings return in the next attack, so the facilitator adds new ships to the returning wings.
        const returning = (evidence.checks.g21Combat.result.survivingWolfShips ?? []).filter((id) => id === 'wolf-fighter-wing');
        const fresh = ['wolf-cruiser', 'wolf-cruiser', 'wolf-destroyer', 'wolf-destroyer', 'wolf-assault-transport'];
        const topUp = Array(Math.max(0, 3 - returning.length)).fill('wolf-fighter-wing');
        evidence.checks.g21LaterCombat = entry.attack = await runAttack(cycle, [...returning, ...topUp, ...fresh], 'later attack');
        stage('later-combat');
      }
      if (cycle < 6) {
        await ensureAirspace(cycle);
        entry.supply = await supplyRuns(cycle);
      }
      stage(`coordination-${cycle}`);
      const after = await advanceCycle(cycle);
      if (after.phase !== 'active') { entry.ending = after.phase; break; }
    }
    evidence.checks.g24Ending = await readEnding(evidence.cycles.at(-1).cycle);
    stage('ending');

    evidence.result = STOP_AFTER || FAST_CLOCK ? 'diagnostic-complete' : 'passed';
  } catch (error) {
    if (error instanceof StopAfter) {
      evidence.result = `diagnostic-stopped-after-${error.message}`;
    } else {
      evidence.result = 'failed';
      evidence.failure = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
      process.exitCode = 1;
      console.error(evidence.failure);
      if (f) {
        const s = (await f.session.get()).data() ?? {};
        evidence.failureSnapshot = (({ phase, currentTurn, turnPhase, shipDamage, shipResources, shipUnrest,
          maintenanceCycles, populationAlerts, unrestAlerts, shipMutinies }) => ({ phase, currentTurn, turnPhase, shipDamage,
          shipResources, shipUnrest, maintenanceCycles, populationAlerts, unrestAlerts, shipMutinies }))(s);
      }
      for (const [name, member] of Object.entries(members)) {
        await member.page.screenshot({ path: join(evidenceDirectory, `failure-${name}.png`) }).catch(() => {});
      }
    }
  } finally {
    evidence.completedAt = new Date().toISOString();
    evidence.actions = actions;
    // A recovered ship is back in play: its own crew's first accepted command after the recovery (#651).
    for (const recovery of evidence.checks.mutinyRecoveries ?? []) {
      const next = actions.find((action) => action.at > recovery.recoveredAt && action.status === 200 &&
        action.actor !== 'gm' && require('../functions/lib/crewAccess.js').shipForRole(action.actor) === recovery.shipId &&
        !/^(get|read|list|resume|refreshPresence)/.test(action.name));
      recovery.backInPlay = next ? { at: next.at, actor: next.actor, via: next.via, name: next.name } : null;
    }
    evidence.heartbeatFailures = f?.heartbeatFailures;
    evidence.browserErrors = Object.fromEntries(Object.entries(members).map(([name, member]) => [name, member.errors]));
    await writeFile(join(evidenceDirectory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`[base] evidence: ${join(evidenceDirectory, 'evidence.json')} (${evidence.result})`);
    if (f) await f.stopHeartbeats().catch(() => {});
    for (const member of Object.values(members)) await member.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    if (app) await app.stop().catch(() => {});
  }
}
