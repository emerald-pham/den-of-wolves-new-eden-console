#!/usr/bin/env node
// PC10.7 Base sparse roster, dropout recovery and optional-GM races (lane
// base2, G3.1 #331, G3.2 #332, G3.3 #333). The full-table Base game (G1–G2) is
// retained at its own source (scripts/test-pc10-7-base-game.emulator.mjs); this
// runner covers only the remaining boundaries, in two fresh authenticated
// local emulator sessions of the ordinary app:
//
//   Session S (sparse): the printed 8-player Base roster is confirmed, but only
//     six real players take seats (the Wing Commander and the Shepherd /
//     Icebreaker union engineer stay vacant), one facilitator, no Press. The
//     server's automatic Wolf policy draws from those six only. The six play
//     Cycle 1 (maintenance, jump, mission, the printed Turn 1 attack) and Cycle
//     2 maintenance (G3.1). There is no Executive Officer at 8, so the Admiral
//     operates the AEGIS Battle Sheet (#628) whenever the server offers it.
//     Mid-lane, the P.D.F. Colonel (with an unsent news
//     relay draft) and the Quellon / Refinery union engineer (with resolved
//     maintenance dice) lose the backend in their real browsers; the server's
//     natural presence lease expires them while the rest of the table plays on;
//     both return to their own stations with the draft and the dice intact and
//     exact retries replay (G3.2). An optional additional facilitator joins
//     after the start and races the first facilitator on every shared GM
//     mutation the game reaches: attack window, staging, declaration, mission
//     deal, mission discards, any source alert, and the cycle advance (G3.3).
//   Session Z (zero eligible Wolves): the same confirmed roster starts with no
//     seated player at all, so the policy has nobody to draw; the facilitator
//     still continues the game into Cycle 2 (G3.1).
//
// Every number is the server's. The runner only makes the players' and
// facilitators' choices. Browser members' commands go through their own page's
// Firebase SDK; the rest are authenticated HTTP actors on the same callables.
//
// Disclosed shortcuts, and nothing else:
//   1. the local GM access grant (dev-only fixture), for each facilitator;
//   2. the browser members' setup seat claim/console open are HTTP calls with
//      that browser's own Auth token (as scripts/pc07-authenticated-session.mjs);
//   3. the Functions emulator never fires Cloud Scheduler, so the compiled
//      `expireStalePlayers` handler is invoked once after the browsers' real
//      45 s presence lease (scripts/pc10-3-expire-stale-players.mjs);
//   4. HTTP actors refresh their emulator ID tokens through the Auth emulator.
// Phase clocks are real. No session, player, seat, attack, receipt or resource
// document is written by the fixture.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-pc10-7-base-sparse.emulator.mjs`. Evidence JSON and
// screenshots go to PC10_7_SPARSE_EVIDENCE_DIR (default: OS temp dir).
// PC10_7_SPARSE_STOP_AFTER=<stage> stops a diagnostic run early (no credit).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const script = 'node scripts/test-pc10-7-base-sparse.emulator.mjs';
const CONFIRMED_PLAYERS = 8;
const QR = 'joint-engineering-quellon-refinery';
const PDF = 'refinery-124-pdf-colonel';
// Six of the eight printed seats; every ship keeps one of its own officers aboard.
const SEATED = ['admiral', 'icebreaker-miner', 'shepherd-scientist', 'quellon-explorer', PDF, QR];
const VACANT = ['wing-commander', 'joint-engineering-shepherd-icebreaker'];
const BROWSER_ROLES = [PDF, QR];
const SHIPS = ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
const MAINTAINER = { aegis: 'admiral', icebreaker: 'icebreaker-miner', shepherd: 'shepherd-scientist', quellon: QR, 'refinery-124': QR };
const JUMPER = { aegis: 'admiral', icebreaker: 'icebreaker-miner', shepherd: 'shepherd-scientist', quellon: 'quellon-explorer',
  'refinery-124': PDF };
const SHORT_JUMP_FUEL = { aegis: 2, icebreaker: 3, shepherd: 3, quellon: 2, 'refinery-124': 2 };
const PRESENCE_LEASE_MS = 45_000;
const STOP_AFTER = process.env.PC10_7_SPARSE_STOP_AFTER ?? null;

class StopAfter extends Error {}

if (await enterReconnectRow({ script, kind: 'pc10-7-base-sparse' })) {
  const { chromium } = await import('playwright');
  const { localGmAccessConfiguration, grantLocalGmAccess } = await import('./local-gm-access.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { recommendedRoleIds } = require('../functions/lib/roleConfiguration.js');
  const { chargeableConsoleIds, MAINTENANCE_RULES } = require('../functions/lib/maintenance.js');
  const { shipRationSchedule } = require('../functions/lib/shipPopulation.js');
  const { shipForRole } = require('../functions/lib/crewAccess.js');
  const { awayMissionHandId } = require('../functions/lib/awayMissionCards.js');
  const { missionCardForCode } = require('../functions/lib/missionCards.js');
  const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
  const { getFirestore } = require('firebase-admin/firestore');
  const { initializeApp, getApps } = require('firebase-admin/app');

  const evidenceDirectory = process.env.PC10_7_SPARSE_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-7-base-sparse');
  await mkdir(evidenceDirectory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const compiled = readdirSync(join(repository, 'functions/lib'), { recursive: true }).filter((name) => name.endsWith('.js')).sort();
  const treeHash = createHash('sha256');
  for (const name of compiled) treeHash.update(name).update(readFileSync(join(repository, 'functions/lib', name)));
  const evidence = {
    kind: STOP_AFTER ? 'diagnostic-run' : 'normal-authenticated-local-emulator-browser-base-sparse-recovery-gm-races',
    stopAfter: STOP_AFTER, sourceCommit: git('rev-parse', 'HEAD'), worktreeClean: git('status', '--porcelain') === '',
    nodeVersion: process.version, project: process.env.VITE_FIREBASE_PROJECT_ID, preparedScene: false, productionGameplay: false,
    compiledFunctions: { files: compiled.length, sha256: treeHash.digest('hex') },
    emulator: { firestore: process.env.FIRESTORE_EMULATOR_HOST, auth: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? null },
    shortcuts: ['local GM access grant (each facilitator)', 'browser setup seat claim/console open over HTTP with its own token',
      'compiled expireStalePlayers handler invoked once after the real presence lease', 'HTTP actors refresh their emulator ID tokens'],
    startedAt: new Date().toISOString(), sessions: {}, checks: {}, races: [], steps: [], interruptions: [],
  };
  const actions = [];
  const record = (step, details = {}) => {
    evidence.steps.push({ step, at: new Date().toISOString(), ...details });
    console.log(`[sparse] ${step}${Object.keys(details).length ? ` ${JSON.stringify(details).slice(0, 400)}` : ''}`);
  };
  const stage = (name) => {
    record(`stage complete: ${name}`);
    if (STOP_AFTER === name) throw new StopAfter(name);
  };

  // ---- Local Auth/HTTP plumbing (the PC07 helper's, with a sparse seat set).
  const env = Object.fromEntries(readFileSync(join(repository, '.env.emulators.local'), 'utf8').trim().split('\n')
    .map((line) => line.split('=')));
  const project = process.env.VITE_FIREBASE_PROJECT_ID;
  const gmConfig = localGmAccessConfiguration('serve', { ...env, VITE_LOCAL_GM_ACCESS: '1', VITE_FIREBASE_PROJECT_ID: project });
  assert.ok(gmConfig, 'Explicit demo project and isolated emulator ports required.');
  if (!getApps().length) initializeApp({ projectId: project });
  const db = getFirestore();
  const functionsPort = Number(env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT);
  async function signUp() {
    const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_AUTH_EMULATOR_PORT}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${project}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    assert.equal(reply.status, 200);
    return reply.json();
  }
  async function http(actor, name, data) {
    const reply = await fetch(`http://127.0.0.1:${functionsPort}/${project}/us-central1/${name}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor.idToken}` }, body: JSON.stringify({ data }) });
    return { status: reply.status, ...await reply.json() };
  }
  function normalize(reply) {
    if ('ok' in reply) return reply.ok ? { status: 200, result: reply.result }
      : { status: 400, error: { status: String(reply.code ?? 'unknown').replace(/^functions\//, '').toUpperCase().replace(/-/g, '_'),
        message: reply.message } };
    return reply;
  }
  async function grantGm(actor) {
    const origin = process.env.PC07_LOCAL_GM_ORIGIN;
    await grantLocalGmAccess(gmConfig, { method: 'POST', host: new URL(origin).host, origin, remoteAddress: '127.0.0.1', token: actor.idToken });
  }
  async function refreshToken(actor) {
    const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_AUTH_EMULATOR_PORT}/securetoken.googleapis.com/v1/token?key=${project}`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(actor.refreshToken)}` });
    assert.equal(reply.status, 200, 'emulator token refresh');
    const body = await reply.json();
    actor.idToken = body.id_token;
    actor.refreshToken = body.refresh_token;
  }

  /**
   * One ordinary game: create, one facilitator, confirm the printed roster,
   * then only `seatedRoleIds` join, are cast and claim their seats; start.
   */
  function createTable(label) {
    const table = { label, actors: {}, members: {}, gm: null, instanceId: `pc10-7-${label}-gm`, extraGm: null,
      extraInstanceId: `pc10-7-${label}-extra-gm`, sessionId: null, heartbeat: null, heartbeatFailures: [], silenced: new Set() };
    table.actorFor = (roleId) => (roleId === 'gm' ? table.gm : roleId === 'gm-extra' ? table.extraGm : table.actors[roleId]);
    table.call = async (roleId, name, data = {}) => {
      const member = table.members[roleId];
      const instance = roleId === 'gm' ? { instanceId: table.instanceId } : roleId === 'gm-extra' ? { instanceId: table.extraInstanceId } : {};
      const payload = { sessionId: table.sessionId, ...instance, ...data };
      const reply = member ? normalize(await member.callable(name, payload)) : await http(table.actorFor(roleId), name, payload);
      actions.push({ at: new Date().toISOString(), session: label, actor: roleId, via: member ? 'browser-sdk' : 'http', name,
        status: reply.status, ...(reply.error ? { error: reply.error.status, message: String(reply.error.message).slice(0, 200) } : {}),
        ...(reply.result?.status ? { resultStatus: reply.result.status } : {}) });
      return reply;
    };
    table.accepted = async (roleId, name, data = {}) => {
      const reply = await table.call(roleId, name, data);
      assert.equal(reply.status, 200, `${label} ${roleId} ${name}: ${reply.error?.message ?? 'denied'}`);
      assert.notEqual(reply.result?.status, 'stale', `${roleId} ${name} returned stale authority`);
      return reply.result;
    };
    table.data = async () => (await db.doc(`sessions/${table.sessionId}`).get()).data();
    // Keep-alive for the HTTP actors and facilitators only; browsers keep their own presence.
    table.startHeartbeat = () => {
      let pending = Promise.resolve();
      table.heartbeat = setInterval(() => {
        pending = pending.then(async () => {
          const beats = [['gm', {}], ...(table.extraGm ? [['gm-extra', {}]] : []),
            ...Object.keys(table.actors).filter((roleId) => !table.members[roleId]).map((roleId) => [roleId, {}])];
          for (const [roleId] of beats) {
            if (table.silenced.has(roleId)) continue;
            const actor = table.actorFor(roleId);
            const instance = roleId === 'gm' ? { instanceId: table.instanceId } : roleId === 'gm-extra' ? { instanceId: table.extraInstanceId } : {};
            try {
              const reply = await http(actor, 'refreshPresence', { sessionId: table.sessionId, ...instance });
              if (reply.status !== 200) table.heartbeatFailures.push({ actor: roleId, status: reply.status, message: reply.error?.message ?? null });
            } catch (error) { table.heartbeatFailures.push({ actor: roleId, message: String(error?.message ?? error) }); }
          }
        });
      }, 10_000);
      table.stopHeartbeat = async () => { clearInterval(table.heartbeat); await pending; };
    };
    table.setup = async ({ seatedRoleIds, browserJoins = {} }) => {
      table.gm = await signUp();
      const created = (await http(table.gm, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2, name: `PC10.7 Base ${label}` }));
      assert.equal(created.status, 200, `create: ${created.error?.message}`);
      table.sessionId = created.result.session.id;
      table.joinCode = created.result.session.joinCode;
      await grantGm(table.gm);
      await table.accepted('gm', 'claimGmInstance', { name: 'Local facilitator', deviceLabel: 'PC10.7 HTTP proof' });
      table.startHeartbeat();
      table.roster = recommendedRoleIds(CONFIRMED_PLAYERS);
      await table.accepted('gm', 'confirmSetup', { requestId: randomUUID(), expectedSetupRevision: created.result.session.setupRevision ?? 0,
        playerCount: CONFIRMED_PLAYERS, chartId: 'A', lockChart: true, expansion: 'base', turnLimit: 6, dioneEnabled: false,
        capybaraEnabled: false, universalArbourEnabled: false, wolfCultEnabled: false, activeRoleIds: table.roster });
      for (const roleId of seatedRoleIds) {
        assert.ok(table.roster.includes(roleId), `${roleId} is a printed seat.`);
        if (browserJoins[roleId]) {
          table.actors[roleId] = await browserJoins[roleId](table.joinCode);
        } else {
          table.actors[roleId] = await signUp();
          await table.accepted(roleId, 'joinSession', { joinCode: table.joinCode, displayName: `Local ${roleId}` });
        }
        await table.accepted('gm', 'assignRole', { requestId: randomUUID(), targetUid: table.actors[roleId].localId, roleId });
        // The setup claim is HTTP with the member's own token, browser members included (disclosed shortcut 2).
        const current = (await http(table.actors[roleId], 'resumeSession', { sessionId: table.sessionId })).result;
        const claim = await http(table.actors[roleId], 'claimSeat', { sessionId: table.sessionId, seatId: roleId, requestId: randomUUID(),
          expectedSetupRevision: current.session.setupRevision });
        assert.equal(claim.status, 200, `${roleId} seat: ${claim.error?.message}`);
        const open = await http(table.actors[roleId], 'refreshPresence', { sessionId: table.sessionId, activeConsoleRoleId: roleId });
        assert.equal(open.status, 200, `${roleId} console: ${open.error?.message}`);
      }
      const current = await table.accepted('gm', 'resumeSession', {});
      table.started = await table.accepted('gm', 'startGame', { requestId: randomUUID(), expectedSetupRevision: current.session.setupRevision });
      return table;
    };
    table.refreshTokens = async () => {
      if (Date.now() - (table.tokensAt ?? Date.now()) < 30 * 60_000) { table.tokensAt ??= Date.now(); return; }
      for (const roleId of ['gm', ...(table.extraGm ? ['gm-extra'] : []), ...Object.keys(table.actors)]) {
        if (table.members[roleId]) { table.actors[roleId].idToken = (await table.members[roleId].token()).idToken; continue; }
        await refreshToken(table.actorFor(roleId));
      }
      table.tokensAt = Date.now();
      record('ID tokens refreshed', { session: label });
    };
    return table;
  }

  /** Every server-private start fact an auditor needs for the Wolf policy. */
  async function startFacts(table) {
    const secrets = (await db.collection(`sessions/${table.sessionId}/secrets`).get()).docs;
    const receipt = secrets.find((doc) => doc.id.startsWith('setup-receipt-'))?.get('payload');
    const wolf = secrets.find((doc) => doc.id === 'wolf-assignment')?.get('payload');
    const loyalties = secrets.filter((doc) => doc.id.startsWith('loyalty-'));
    const uidRole = Object.fromEntries(Object.entries(table.actors).map(([roleId, actor]) => [actor.localId, roleId]));
    const seats = (await db.collection(`sessions/${table.sessionId}/seats`).get()).docs.map((doc) => ({ id: doc.id,
      status: doc.get('status'), holderRole: uidRole[doc.get('holderUid')] ?? (doc.get('holderUid') ? 'unknown-holder' : null) }));
    const players = (await db.collection(`sessions/${table.sessionId}/players`).get()).docs.map((doc) => ({
      role: doc.get('role'), assignedRoleId: doc.get('assignedRoleId') ?? null }));
    const census = (await db.doc(`sessions/${table.sessionId}/loyaltyCensus/current`).get()).data() ?? null;
    return {
      receipt: receipt && { playerCount: receipt.playerCount, wolfCount: receipt.wolfCount, wolfRule: receipt.wolfRule,
        eligibleRoleIds: receipt.eligibleRoleIds, selectedWolfRoleCount: receipt.selectedWolfRoleIds.length,
        selectedWithinEligible: receipt.selectedWolfRoleIds.every((roleId) => receipt.eligibleRoleIds.includes(roleId)),
        excludedGmCount: receipt.excludedGmCount, pressEligibility: receipt.pressEligibility, loyaltySource: receipt.loyaltySource,
        resultCount: receipt.resultCount, rosterIds: receipt.rosterIds },
      wolfAssignmentRoleCount: Array.isArray(wolf?.roleIds) ? wolf.roleIds.length : null,
      wolfAssignmentWithinSeated: Array.isArray(wolf?.roleIds) ? wolf.roleIds.every((roleId) => Object.keys(table.actors).includes(roleId)) : null,
      loyaltyCards: loyalties.length,
      loyaltyHoldersAreSeated: loyalties.every((doc) => uidRole[doc.id.slice('loyalty-'.length)] !== undefined),
      censusEntries: census ? Object.keys(census.entries ?? census.holders ?? {}).length : null,
      seats, players,
    };
  }

  /** Count every event and receipt by type, to prove a race wrote each effect once. */
  async function effectCounts(table) {
    const events = (await db.collection(`sessions/${table.sessionId}/events`).get()).docs;
    const counts = {};
    for (const doc of events) {
      const type = doc.get('type') ?? doc.get('payload')?.type ?? doc.id.replace(/-[0-9a-f-]{36}$/, '');
      counts[type] = (counts[type] ?? 0) + 1;
    }
    return counts;
  }
  /** The boarding-support craft ledger (docking vs last visit), recorded at each stage. */
  async function craftTrace(table, label) {
    const s = (await db.doc(`sessions/${table.sessionId}`).get()).data() ?? {};
    const visits = Array.isArray(s.shuttleVisitLog) ? s.shuttleVisitLog : [];
    const ids = ['chepu', 'wobbly', 'ally'];
    const entry = { label, craft: Object.fromEntries(ids.map((id) => {
      const docked = (s.shuttleDockings ?? []).find((d) => d.shuttleId === id)?.shipId ?? null;
      const own = visits.filter((v) => v.shuttleId === id);
      const last = own.at(-1) ?? null;
      return [id, { docked, visits: own.length, last: last && { action: last.action, shipId: last.shipId, id: last.id },
        retained: s.retainedShuttles?.[id] ?? null, holder: s.shuttleControl?.[id]?.holderUid ? 'held' : 'unheld',
        consistent: docked ? last?.action === 'docked' && last?.shipId === docked : last?.action === 'departed' }];
    })) };
    (evidence.craftTrace ??= []).push(entry);
    return entry;
  }
  const diff = (before, after) => Object.fromEntries(Object.keys({ ...before, ...after })
    .filter((key) => (after[key] ?? 0) !== (before[key] ?? 0)).map((key) => [key, (after[key] ?? 0) - (before[key] ?? 0)]));

  /**
   * Both facilitators send the same mutation at the same moment, each with its
   * own request id. Exactly one may commit; the shared effect appears once.
   */
  async function race(table, label, makeRequest, { verify } = {}) {
    const before = await effectCounts(table);
    const requests = { gm: makeRequest('gm'), 'gm-extra': makeRequest('gm-extra') };
    const [first, second] = await Promise.all([table.call('gm', requests.gm.name, requests.gm.data),
      table.call('gm-extra', requests['gm-extra'].name, requests['gm-extra'].data)]);
    const outcome = (reply) => (reply.status === 200 ? (reply.result?.status === 'stale' ? 'stale' : 'committed')
      : `refused:${reply.error?.status ?? reply.status}`);
    const outcomes = { gm: outcome(first), 'gm-extra': outcome(second) };
    const committed = Object.entries(outcomes).filter(([, value]) => value === 'committed').map(([key]) => key);
    const eventDelta = diff(before, await effectCounts(table));
    const entry = { label, outcomes, committedBy: committed, eventDelta,
      refusals: [first, second].filter((reply) => reply.status !== 200).map((reply) => String(reply.error?.message ?? '').slice(0, 160)) };
    assert.equal(committed.length, 1, `${label}: exactly one facilitator commits (${JSON.stringify(outcomes)}).`);
    assert.ok(Object.values(eventDelta).every((count) => count <= 1), `${label}: no event type is written twice (${JSON.stringify(eventDelta)}).`);
    const winner = committed[0];
    entry.verified = verify ? await verify({ winner, reply: winner === 'gm' ? first : second, request: requests[winner],
      loser: winner === 'gm' ? 'gm-extra' : 'gm', loserRequest: requests[winner === 'gm' ? 'gm-extra' : 'gm'] }) : null;
    evidence.races.push(entry);
    record(`GM race: ${label} (G3.3)`, { outcomes, eventDelta });
    return { ...entry, winner, reply: winner === 'gm' ? first : second, request: requests[winner] };
  }

  /** The other facilitator presents the winner's exact request: refused, never replayed as its own. */
  async function crossReplay(table, label, winner, request) {
    const other = winner === 'gm' ? 'gm-extra' : 'gm';
    const before = await effectCounts(table);
    const reply = await table.call(other, request.name, request.data);
    const entry = { label: `${label} (cross-facilitator replay)`, by: other, status: reply.status,
      error: reply.error?.status ?? null, eventDelta: diff(before, await effectCounts(table)) };
    assert.notEqual(reply.status, 200, `${label}: another facilitator cannot replay the winner's request id.`);
    assert.deepEqual(entry.eventDelta, {}, `${label}: the refused cross replay writes nothing.`);
    evidence.races.push(entry);
    return entry;
  }

  let app, browser, sparse, zero;
  const members = {};
  try {
    app = await startEmulatorApp();
    browser = await chromium.launch({ headless: true,
      ...(process.env.PC10_7_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }) });
    evidence.browser = { name: process.env.PC10_7_BROWSER_CHANNEL === 'chromium' ? 'chromium' : 'chrome', version: browser.version() };
    for (const roleId of BROWSER_ROLES) members[roleId] = await openReconnectMember(browser, { uiUrl: app.url, label: roleId });

    // ================= Session S: the sparse table =================
    sparse = createTable('sparse');
    Object.assign(sparse.members, members);
    await sparse.setup({ seatedRoleIds: SEATED, browserJoins: Object.fromEntries(BROWSER_ROLES.map((roleId) => [roleId, members[roleId].join])) });
    const S = sparse;
    const { sessionId } = S;
    evidence.sessions.sparse = { sessionId, confirmedPlayers: CONFIRMED_PLAYERS, seated: SEATED, vacant: VACANT };
    record('sparse session started (G3.1)', { sessionId, seated: SEATED.length, vacant: VACANT });
    const hold = (await S.data()).turnPhase.timerPause;
    if (hold) await S.accepted('admiral', 'clearTurnAdvanceInterstitial', { requestId: randomUUID(), expectedCycle: 1, expectedPausedAt: hold.pausedAt });

    // ---- G3.1: the automatic Wolf policy drew only from the six real holders; nothing was invented.
    const facts = await startFacts(S);
    evidence.checks.g31SparseStart = facts;
    assert.equal(facts.receipt.playerCount, CONFIRMED_PLAYERS);
    assert.equal(facts.receipt.wolfCount, 1, 'The 8-player configured target is one Wolf.');
    assert.deepEqual([...facts.receipt.eligibleRoleIds].sort(), [...SEATED].sort(), 'Only the seated real players are eligible.');
    assert.equal(facts.receipt.selectedWolfRoleCount, 1);
    assert.ok(facts.receipt.selectedWithinEligible);
    assert.equal(facts.wolfAssignmentRoleCount, 1);
    assert.equal(facts.wolfAssignmentWithinSeated, true);
    assert.equal(facts.loyaltyCards, SEATED.length, 'One private loyalty card per real holder, none for a vacant seat.');
    assert.equal(facts.loyaltyHoldersAreSeated, true);
    assert.equal(facts.receipt.excludedGmCount, 1, 'One facilitator; no additional GM is needed to start.');
    assert.equal(facts.receipt.pressEligibility.claimed, false, 'No Press participant is needed to start.');
    for (const roleId of VACANT) {
      assert.deepEqual(facts.seats.find((seat) => seat.id === roleId), { id: roleId, status: 'open', holderRole: null },
        `${roleId} stays an open, unheld seat.`);
    }
    record('automatic Wolf policy used the real roster (G3.1)', { eligible: facts.receipt.eligibleRoleIds.length,
      selected: facts.receipt.selectedWolfRoleCount, loyaltyCards: facts.loyaltyCards });

    // ---- Browser members reach their own stations through the ordinary routes.
    await members[PDF].page.goto(`${app.url}/#/ships/refinery-124/roles/${PDF}`);
    await members[QR].page.goto(`${app.url}/#/union/roles/${QR}`);
    const live = (st) => st.connection === 'live' && st.freshness === 'server';
    for (const roleId of BROWSER_ROLES) {
      await members[roleId].until(`${roleId} live at its station`, (st) => live(st) && st.sessionId === sessionId &&
        st.activeConsoleRoleId === roleId && st.seatId === roleId, 90_000);
    }
    await members[QR].page.getByRole('heading', { name: 'Joint Engineering Union' }).waitFor({ timeout: 60_000 });
    const roleEntry = {};
    for (const roleId of SEATED) {
      if (members[roleId]) {
        const st = await members[roleId].observe();
        roleEntry[roleId] = { via: 'browser', assignedRoleId: st.assignedRoleId, activeConsoleRoleId: st.activeConsoleRoleId };
      } else {
        const resumed = await S.accepted(roleId, 'resumeSession', {});
        const me = resumed.player ?? resumed.me ?? {};
        roleEntry[roleId] = { via: 'http', assignedRoleId: me.assignedRoleId ?? null, activeConsoleRoleId: me.activeConsoleRoleId ?? null };
      }
      assert.equal(roleEntry[roleId].assignedRoleId, roleId, `${roleId} resumes into its own role.`);
      assert.equal(roleEntry[roleId].activeConsoleRoleId, roleId, `${roleId} holds its own console.`);
    }
    evidence.checks.g31RoleEntry = roleEntry;
    await craftTrace(S, 'after setup');
    stage('setup');

    // ---- Shared game helpers (the base runner's, for a sparse roster).
    const roleOfUid = (uid) => Object.entries(S.actors).find(([, actor]) => actor.localId === uid)?.[0];
    const gmLease = async (instanceId) => {
      const lease = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).data();
      return typeof lease.claimedAt === 'string' ? lease.claimedAt : lease.claimedAt.toDate().toISOString();
    };
    const grants = { gm: null, 'gm-extra': null };
    async function grant(gmRole, shipId) {
      if (grants[gmRole] === shipId) return;
      await S.accepted(gmRole, 'setGmShipConsoleWriteGrant', { shipId, enabled: true,
        claimedAt: await gmLease(gmRole === 'gm' ? S.instanceId : S.extraInstanceId) });
      grants[gmRole] = shipId;
    }
    const vesselRevision = async (shipId) => (await S.data()).vesselActionRevisions?.[shipId] ?? 0;
    async function readiness() {
      const s = await S.data();
      const players = (await db.collection(`sessions/${sessionId}/players`).get()).docs;
      const escaped = new Set(players.filter((p) => p.get('escapeState')).map((p) => p.id));
      const mutiny = (shipId) => s.shipMutinies?.[shipId]?.status === 'active' ||
        ((s.shipUnrest?.[shipId] ?? 0) >= 8 && s.shipMutinies?.[shipId]?.status !== 'resolved');
      const usable = (shipId) => s.shipDamage?.[shipId]?.destroyed !== true && !mutiny(shipId);
      const ready = (roleId) => S.actors[roleId] !== undefined && !escaped.has(S.actors[roleId].localId) &&
        (roleId === QR ? ['quellon', 'refinery-124'].some(usable) : usable(shipForRole(roleId)));
      return { s, usable, ready, mutiny, escaped };
    }
    // Source interruptions; with two facilitators present, both race to clear each one.
    const mutinyAttempts = new Set();
    async function serviceInterruptions(label) {
      const s = await S.data();
      const handled = [];
      for (const [field, callable] of [['populationAlerts', 'dismissPopulationAlert'], ['unrestAlerts', 'dismissUnrestAlert']]) {
        for (const [shipId, alert] of Object.entries(s[field] ?? {})) {
          await grant('gm', shipId);
          if (S.extraGm) {
            await grant('gm-extra', shipId);
            const expectedRevision = await vesselRevision(shipId);
            const raced = await race(S, `${callable} ${shipId}`, () => ({ name: callable,
              data: { shipId, requestId: randomUUID(), expectedRevision } }), { verify: async () => ({
              alertCleared: (await S.data())[field]?.[shipId] === undefined, revisionAfter: await vesselRevision(shipId),
              revisionBefore: expectedRevision }) });
            assert.equal(raced.verified.alertCleared, true);
            assert.equal(raced.verified.revisionAfter, expectedRevision + 1, 'One alert dismissal advances the ship once.');
            handled.push({ field, shipId, alert, status: 'raced', winner: raced.winner });
          } else {
            const result = await S.accepted('gm', callable, { shipId, requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) });
            handled.push({ field, shipId, alert, status: result?.status ?? 'committed' });
          }
        }
      }
      const { s: now, mutiny, escaped } = await readiness();
      for (const shipId of SHIPS) {
        if (now.shipDamage?.[shipId]?.destroyed || !mutiny(shipId)) continue;
        const attempt = `${shipId}:${now.currentTurn}:${now.shipMutinies?.[shipId]?.revision ?? 0}`;
        if (mutinyAttempts.has(attempt)) continue;
        mutinyAttempts.add(attempt);
        const prior = now.shipCommandCaptains?.[shipId];
        const officer = SEATED.find((roleId) => shipForRole(roleId) === shipId && !escaped.has(S.actors[roleId].localId) &&
          S.actors[roleId].localId !== prior);
        if (!officer) { handled.push({ field: 'mutiny', shipId, status: 'no-officer' }); continue; }
        await grant('gm', shipId);
        const request = () => ({ name: 'resolveShipMutiny', data: { requestId: randomUUID(), shipId,
          newCaptainUid: S.actors[officer].localId, reduction: 2, expectedRevision: now.vesselActionRevisions?.[shipId] ?? 0 } });
        if (S.extraGm) {
          await grant('gm-extra', shipId);
          const raced = await race(S, `resolveShipMutiny ${shipId}`, request, { verify: async () => ({
            unrest: (await S.data()).shipUnrest?.[shipId] ?? null, before: now.shipUnrest?.[shipId] ?? null }) });
          assert.equal(raced.verified.unrest, Math.max(0, (now.shipUnrest?.[shipId] ?? 0) - 2), 'Unrest falls by 2 once.');
          handled.push({ field: 'mutiny', shipId, roleId: officer, status: 'raced', winner: raced.winner });
        } else {
          const resolved = await S.call('gm', 'resolveShipMutiny', request().data);
          handled.push({ field: 'mutiny', shipId, roleId: officer, status: resolved.status === 200 ? resolved.result.status : 'refused',
            error: resolved.error?.message ?? null });
        }
      }
      for (const player of (await db.collection(`sessions/${sessionId}/players`).get()).docs) {
        if (player.get('escapeState')?.status !== 'pending') continue;
        const roleId = roleOfUid(player.id);
        if (!roleId) continue;
        const fled = await S.accepted(roleId, 'fleeDestroyedShip', { requestId: randomUUID(), expectedSetupRevision: (await S.data()).setupRevision });
        handled.push({ field: 'escape', roleId, shipId: fled.shipId, status: fled.status });
      }
      if (handled.length) {
        evidence.interruptions.push({ label, cycle: s.currentTurn, handled });
        record('facilitators cleared source alerts', { label, handled: handled.map(({ field, shipId: id, winner }) => `${field}:${id}${winner ? `:${winner}` : ''}`) });
      }
      return handled;
    }

    function rationLevel(costs, stock, cyclesLeft) {
      const reserve = cyclesLeft > 1 ? costs[1] : 0;
      let level = 0;
      for (let index = 1; index < costs.length; index += 1) if (costs[index] <= stock - reserve) level = index;
      if (level === 0 && costs[1] <= stock) level = 1;
      return level;
    }
    function reactorPlan(shipId, s, { jump }) {
      const damaged = s.shipDamage?.[shipId]?.damagedSystemIds ?? [];
      const capacity = Math.max(0, MAINTENANCE_RULES[shipId].reactor - (damaged.includes('reactor') ? MAINTENANCE_RULES[shipId].damagedPenalty : 0));
      const eligible = chargeableConsoleIds(shipId).filter((id) => id === 'jump-drive' || !damaged.includes(id));
      const resources = s.shipResources[shipId];
      const wanted = [...(jump ? ['jump-drive'] : []), ...(shipId === 'icebreaker' && jump ? ['ram-scoop'] : []),
        ...(shipId === 'refinery-124' && resources.ore > 0 ? ['fuel-refinery'] : []),
        ...(shipId === 'aegis' ? ['missile-launchers', 'point-defence-lasers', 'fighter-bay-alpha'] : []),
        'advanced-hydroponics', 'water-production', 'hydroponics', 'water-reclamation', 'mining-drone-control',
      ].filter((id, index, all) => eligible.includes(id) && all.indexOf(id) === index);
      return wanted.slice(0, capacity);
    }
    const NON_PRODUCTION = ['jump-drive', 'ram-scoop', 'command-and-control', 'missile-launchers', 'point-defence-lasers',
      'fighter-bay-alpha', 'fighter-bay-bravo', 'fighter-bay', 'vip-lounge', 'construction-bay'];

    /**
     * One ship's printed maintenance lane, run by its own seated crew. `pauseAfter`
     * names a step after which `onPause(lane)` runs before the lane continues.
     */
    async function maintainShip(shipId, cycle, { jump, pauseAfter, onPause } = {}) {
      const { s, usable, mutiny } = await readiness();
      if (!usable(shipId)) return { shipId, skipped: s.shipDamage?.[shipId]?.destroyed ? 'destroyed' : mutiny(shipId) ? 'mutiny' : 'unusable' };
      const roleId = MAINTAINER[shipId];
      const lane = { shipId, roleId, via: members[roleId] ? 'browser-sdk' : 'http', results: {} };
      const state = { revision: s.maintenanceCycles?.[shipId]?.revision ?? 0, lastRequest: null, lastReply: null };
      const step = async (action, extra = {}) => {
        const request = { shipId, action, expectedRevision: state.revision, requestId: randomUUID(), ...extra };
        const reply = await S.call(roleId, 'runMaintenance', request);
        if (reply.status !== 200) {
          const { usable: stillUsable } = await readiness();
          if (!stillUsable(shipId)) throw Object.assign(new Error('lane ended'), { laneEnded: reply.error?.message });
          assert.fail(`${roleId} runMaintenance ${action}: ${reply.error?.message}`);
        }
        state.revision = reply.result.cycle.revision;
        state.lastRequest = request;
        state.lastReply = reply.result;
        const handled = await serviceInterruptions(`cycle ${cycle} ${shipId} maintenance ${action}`);
        if (handled.length) (lane.interruptions ??= []).push({ after: action, handled: handled.map(({ field, shipId: id }) => `${field}:${id}`) });
        if (pauseAfter === action) {
          lane.paused = await onPause({ shipId, roleId, state, step: action });
          state.revision = (await S.data()).maintenanceCycles?.[shipId]?.revision ?? state.revision;
        }
        return reply.result;
      };
      try {
        await step('begin');
        for (const action of ['storage', 'rations', 'unrest', 'riot', 'reactor', 'bays', ...(shipId === 'aegis' ? ['bays'] : [])]) {
          const now = await S.data();
          if (now.maintenanceCycles?.[shipId]?.step === 0) break;
          if (action === 'rations') {
            const schedule = shipRationSchedule(shipId, now.shipSurvivors?.[shipId]);
            const store = now.shipResources[shipId];
            const cyclesLeft = 6 - cycle + 1;
            lane.rations = { foodLevel: rationLevel(schedule.food, store.food, cyclesLeft), waterLevel: rationLevel(schedule.water, store.water, cyclesLeft) };
            await step('rations', lane.rations);
          } else if (action === 'reactor') {
            const consoles = reactorPlan(shipId, now, { jump });
            lane.charged = consoles;
            await step('reactor', { consoles });
            for (const consoleId of consoles.filter((id) => !NON_PRODUCTION.includes(id))) {
              const store = (await S.data()).shipResources[shipId];
              const refinery = consoleId.startsWith('fuel-refinery');
              const mode = refinery ? (store.ore > 0 ? 'run' : 'skip') : 'run';
              const reply = await S.call(roleId, 'runMaintenance', { shipId, action: 'production', expectedRevision: state.revision,
                requestId: randomUUID(), productionConsoleId: consoleId, productionMode: mode,
                ...(refinery && mode === 'run' ? { productionOreAmount: Math.min(10, store.ore) } : {}) });
              if (reply.status === 200) state.revision = reply.result.cycle.revision;
              else {
                const skipped = await S.accepted(roleId, 'runMaintenance', { shipId, action: 'production', expectedRevision: state.revision,
                  requestId: randomUUID(), productionConsoleId: consoleId, productionMode: 'skip' });
                state.revision = skipped.cycle.revision;
                lane.skippedProduction = [...(lane.skippedProduction ?? []), { consoleId, reason: reply.error?.message }];
              }
            }
          } else {
            await step(action, action === 'bays' ? { refuels: {} } : {});
          }
        }
        const final = await S.data();
        if (final.maintenanceCycles?.[shipId]?.step !== 0 || final.maintenanceCycles?.[shipId]?.turn !== cycle) await step('end');
      } catch (error) {
        if (!error.laneEnded) throw error;
        lane.endedEarly = error.laneEnded;
        await serviceInterruptions(`cycle ${cycle} ${shipId} lane ended`);
        return lane;
      }
      const done = (await S.data()).maintenanceCycles[shipId];
      assert.equal(done.turn, cycle, `${shipId} maintenance belongs to cycle ${cycle}`);
      lane.results = done.results;
      return lane;
    }

    // ================= Cycle 1 =================
    const cycle1 = { cycle: 1, maintenance: [] };
    evidence.cycle1 = cycle1;
    await S.refreshTokens();

    // ---- G3.3 setup: an optional additional facilitator joins after the start.
    {
      const before = await startFacts(S);
      S.extraGm = await signUp();
      await grantGm(S.extraGm);
      await S.accepted('gm-extra', 'joinSession', { joinCode: S.joinCode, displayName: 'Additional facilitator' });
      await S.accepted('gm-extra', 'claimGmInstance', { name: 'Additional facilitator', deviceLabel: 'PC10.7 HTTP proof' });
      const after = await startFacts(S);
      const instances = (await db.collection(`sessions/${sessionId}/gmInstances`).get()).docs
        .filter((doc) => doc.get('connected') === true).length;
      evidence.checks.g33ExtraGm = { joinedAfterStart: true, connectedInstances: instances,
        rosterUnchanged: JSON.stringify(before.receipt) === JSON.stringify(after.receipt) && before.loyaltyCards === after.loyaltyCards &&
          before.wolfAssignmentRoleCount === after.wolfAssignmentRoleCount && JSON.stringify(before.seats) === JSON.stringify(after.seats) };
      assert.equal(instances, 2, 'Two live facilitator instances.');
      assert.equal(evidence.checks.g33ExtraGm.rosterUnchanged, true, 'The extra facilitator changes no seat, loyalty or Wolf fact.');
      record('additional facilitator joined after the start (G3.3)', evidence.checks.g33ExtraGm);
    }

    // ---- G3.2 dropout: both browsers lose the backend mid-lane; the table plays on; both return.
    const relayText = members[PDF].page.getByRole('textbox', { name: /^News for (?:the whole fleet|your part of the fleet)$/ });
    async function openRelay() {
      if (await relayText.count() === 0 || !(await relayText.first().isVisible())) {
        await members[PDF].page.getByRole('button', { name: 'Ship systems' }).first().click();
      }
      await relayText.first().waitFor({ timeout: 60_000 });
    }
    const RELAY_DRAFT = 'Wolf raiders sighted near the refinery; keep shuttles docked.';
    const relayAudits = async () => (await db.collection(`sessions/${sessionId}/pdfNewsRelayAudits`).get()).size;
    const seatDoc = async (roleId) => (await db.doc(`sessions/${sessionId}/seats/${roleId}`).get()).data();
    const playerDoc = async (roleId) => (await db.doc(`sessions/${sessionId}/players/${S.actors[roleId].localId}`).get()).data();

    async function dropoutAndReturn({ shipId, roleId, state }) {
      const g32 = { shipId, lane: roleId, pausedAfterStep: state.lastRequest.action };
      const committedCycle = (await S.data()).maintenanceCycles[shipId];
      g32.committedBefore = { revision: committedCycle.revision, step: committedCycle.step, results: committedCycle.results };
      // The P.D.F. Colonel writes news it has not sent yet.
      await openRelay();
      await relayText.first().fill(RELAY_DRAFT);
      g32.auditsBefore = await relayAudits();
      // Both browsers lose the backend and reload into their cached view (no disconnect is sent).
      for (const member of [members[PDF], members[QR]]) { await member.partition(); await member.reload(); }
      const silentAt = Date.now();
      const cached = { pdf: await members[PDF].persisted(), union: await members[QR].persisted() };
      g32.cachedViews = { pdf: cached.pdf?.sessionId === sessionId, union: cached.union?.sessionId === sessionId };
      // The rest of the table keeps playing while they are away: another ship's whole lane commits.
      g32.continuedWhileAway = await maintainShip('shepherd', 1, { jump: true });
      cycle1.maintenance.push(g32.continuedWhileAway);
      // Wait out the real lease, then the scheduled presence handler runs once.
      const wait = PRESENCE_LEASE_MS + 2_000 - (Date.now() - silentAt);
      if (wait > 0) await delay(wait);
      const expiry = execFileSync('node', ['scripts/pc10-3-expire-stale-players.mjs', sessionId], { cwd: repository, encoding: 'utf8', env: process.env });
      g32.expiryHandler = JSON.parse(expiry.trim().split('\n').at(-1));
      await craftTrace(S, 'after presence expiry');
      const away = {};
      for (const id of BROWSER_ROLES) {
        const p = await playerDoc(id);
        away[id] = { connected: p.connected, seatPointer: p.seatId ?? null, seat: (({ status, holderUid }) => ({ status, holder: holderUid ? roleOfUid(holderUid) ?? 'other' : null }))(await seatDoc(id)) };
      }
      g32.whileAway = away;
      for (const id of BROWSER_ROLES) {
        assert.equal(away[id].connected, false, `${id} is expired by the natural lease.`);
        assert.equal(away[id].seat.status, 'open', `${id}'s seat opens while it is away.`);
      }
      const stillConnected = (await db.collection(`sessions/${sessionId}/players`).where('connected', '==', true).get()).docs
        .map((doc) => roleOfUid(doc.id) ?? doc.get('role'));
      g32.stillConnected = stillConnected;
      const clock = (await S.data()).turnPhase;
      g32.clockNotHeld = !clock.timerPause;
      assert.equal(g32.clockNotHeld, true, 'With the rest of the table present, the cycle clock keeps running.');
      // The browser view while away: the unsent draft is still in the form, and nothing was relayed.
      await openRelay();
      g32.draftWhileAway = await relayText.first().inputValue();
      // Both return.
      for (const member of [members[PDF], members[QR]]) await member.heal();
      const back = {};
      for (const id of BROWSER_ROLES) {
        const st = await members[id].until(`${id} back at its own station`, (view) => live(view) && view.sessionId === sessionId &&
          view.activeConsoleRoleId === id && view.seatId === id, 120_000);
        const seat = await seatDoc(id);
        back[id] = { activeConsoleRoleId: st.activeConsoleRoleId, seatId: st.seatId, seatStatus: seat.status,
          seatHolder: roleOfUid(seat.holderUid) ?? null, hash: st.hash };
        assert.equal(seat.status, 'claimed');
        assert.equal(roleOfUid(seat.holderUid), id, `${id} reclaimed its own seat.`);
      }
      g32.returned = back;
      await members[QR].page.getByRole('heading', { name: 'Joint Engineering Union' }).waitFor({ timeout: 60_000 });
      await openRelay();
      g32.draftAfterReturn = await relayText.first().inputValue();
      assert.equal(g32.draftAfterReturn, RELAY_DRAFT, 'The unsent relay draft survives the dropout.');
      g32.auditsAfterReturn = await relayAudits();
      assert.equal(g32.auditsAfterReturn, g32.auditsBefore, 'Returning sends nothing on the Colonel\'s behalf.');
      // The resolved dice did not change, and the union engineer's exact retry of its last step replays.
      const afterReturn = (await S.data()).maintenanceCycles[shipId];
      g32.resultsUnchanged = JSON.stringify(afterReturn.results) === JSON.stringify(committedCycle.results) &&
        afterReturn.revision === committedCycle.revision;
      assert.equal(g32.resultsUnchanged, true, 'Resolved maintenance dice survive the dropout unchanged.');
      const replay = await S.call(roleId, 'runMaintenance', state.lastRequest);
      g32.exactRetry = { status: replay.status, error: replay.error?.message ?? null,
        sameReply: replay.status === 200 && JSON.stringify(replay.result) === JSON.stringify(state.lastReply),
        differingFields: replay.status === 200 ? Object.keys({ ...replay.result, ...state.lastReply })
          .filter((key) => JSON.stringify(replay.result[key]) !== JSON.stringify(state.lastReply[key])) : null,
        revisionAfter: (await S.data()).maintenanceCycles[shipId].revision };
      assert.equal(replay.status, 200, `The exact retry is answered: ${replay.error?.message}`);
      assert.equal(g32.exactRetry.revisionAfter, committedCycle.revision, 'The exact retry writes nothing new.');
      // The Colonel now sends the draft deliberately: exactly one relay.
      // #645: the confirmation names the audience the clicked button named, read from its accessible name.
      // This run has no Press and the hand-off box stays unticked, so the draft is not handed to the Press.
      const relayAudiences = [];
      for (const audience of ['the whole fleet', 'your part of the fleet']) {
        if (await members[PDF].page.getByRole('button', { name: `Relay to ${audience}`, exact: true }).count() === 1) {
          relayAudiences.push(audience);
        }
      }
      assert.equal(relayAudiences.length, 1, `Exactly one relay button names its audience: ${relayAudiences.join(', ')}`);
      const [relayAudience] = relayAudiences;
      await members[PDF].page.getByRole('button', { name: `Relay to ${relayAudience}`, exact: true }).click();
      await members[PDF].page.getByText(new RegExp(`^Relayed to ${relayAudience}\\. Not handed to the Press\\.$`))
        .waitFor({ timeout: 60_000 });
      g32.auditsAfterSend = await relayAudits();
      assert.equal(g32.auditsAfterSend, g32.auditsBefore + 1, 'One deliberate relay writes one relay.');
      g32.draftAfterSend = await relayText.first().inputValue();
      for (const id of BROWSER_ROLES) {
        await members[id].page.screenshot({ path: join(evidenceDirectory, `g32-returned-${id}.png`), fullPage: true });
      }
      record('dropout and return (G3.2)', { away: g32.whileAway, returned: g32.returned, draft: g32.draftAfterReturn === RELAY_DRAFT,
        exactRetry: g32.exactRetry, relays: g32.auditsAfterSend });
      evidence.checks.g32Dropout = g32;
      return g32;
    }

    const willJump = async (shipId) => (await S.data()).shipResources[shipId].fuel >= SHORT_JUMP_FUEL[shipId];
    for (const shipId of ['aegis', 'icebreaker']) {
      cycle1.maintenance.push(await maintainShip(shipId, 1, { jump: await willJump(shipId) }));
    }
    // The union engineer drops out right after its riot roll on the Quellon, mid-lane.
    cycle1.maintenance.push(await maintainShip('quellon', 1, { jump: await willJump('quellon'), pauseAfter: 'riot', onPause: dropoutAndReturn }));
    await craftTrace(S, 'after dropout');
    stage('dropout');
    cycle1.maintenance.push(await maintainShip('refinery-124', 1, { jump: await willJump('refinery-124') }));
    evidence.checks.g31Maintenance1 = cycle1.maintenance.map(({ shipId, roleId, via, rations, charged, skipped, endedEarly }) =>
      ({ shipId, roleId, via, rations, charged, skipped: skipped ?? null, endedEarly: endedEarly ?? null }));
    record('Cycle 1 maintenance by the available crew (G3.1)', { lanes: evidence.checks.g31Maintenance1.map(({ shipId, roleId }) => `${shipId}:${roleId}`) });
    stage('maintenance-1');

    // ---- Team Phase ends on its real clock; Coordination opens.
    {
      const phase = (await S.data()).turnPhase;
      const wait = Date.parse(phase.teamPhaseEndsAt) - Date.now();
      record('waiting for the Team Phase clock', { cycle: 1, waitMs: Math.max(0, wait) });
      if (wait > 0) await delay(wait + 1_000);
      await S.accepted('quellon-explorer', 'beginOpenAirspacePhase', { expectedTurn: 1 });
      record('Coordination opened', { cycle: 1 });
    }

    // ---- Jump: each ship's own seated officer makes the paid jump to 1413.
    const navigationRef = db.doc(`sessions/${sessionId}/serverState/navigation`);
    {
      const jumps = [];
      for (const shipId of SHIPS) {
        const before = await S.data();
        const jumper = JUMPER[shipId];
        const charged = cycle1.maintenance.find((lane) => lane.shipId === shipId)?.charged?.includes('jump-drive');
        if (!charged) { jumps.push({ shipId, skipped: 'drive not charged' }); continue; }
        const request = { shipId, destination: '1413', requestId: randomUUID(), expectedRevision: await vesselRevision(shipId) };
        const jumped = await S.accepted(jumper, 'jumpShip', request);
        const replay = await S.accepted(jumper, 'jumpShip', request);
        assert.deepEqual(replay, jumped, 'An exact jump retry replays the committed jump.');
        jumps.push({ shipId, actor: jumper, via: members[jumper] ? 'browser-sdk' : 'http', status: jumped.status,
          fuelBefore: before.shipResources[shipId].fuel, fuelAfter: (await S.data()).shipResources[shipId].fuel,
          coordinate: (await navigationRef.get()).get('shipGalacticCoordinates')?.[shipId] });
        await serviceInterruptions(`cycle 1 ${shipId} jump`);
      }
      const failures = (await S.accepted('gm', 'listUnresolvedJumpFailures', {})).failures ?? [];
      for (const failure of failures) {
        await grant('gm', failure.shipId);
        await grant('gm-extra', failure.shipId);
        const expectedRevision = await vesselRevision(failure.shipId);
        const raced = await race(S, `adjudicateFailedJump ${failure.shipId}`, () => ({ name: 'adjudicateFailedJump', data: {
          requestId: randomUUID(), failureRequestId: failure.requestId, consequence: 'nothing-happens', expectedRevision } }));
        jumps.push({ shipId: failure.shipId, adjudicated: 'nothing-happens', winner: raced.winner });
      }
      const groups = (await db.collection(`sessions/${sessionId}/fleetGroups`).get()).docs.map((doc) => ({ id: doc.id, vesselIds: doc.get('vesselIds') }));
      cycle1.jump = { jumps, groups, pursuit: (await navigationRef.get()).get('pursuitGroups') };
      evidence.checks.g31Jump = cycle1.jump;
      record('available crew jumped to 1413 (G3.1)', { jumps: jumps.map(({ shipId, status, skipped, fuelBefore, fuelAfter }) =>
        skipped ? `${shipId}:${skipped}` : `${shipId}:${status}:${fuelBefore}->${fuelAfter}`), groups });
    }
    await craftTrace(S, 'after jump');
    stage('jump');

    // ---- An entitled read through the emulator REST API with the actor's own token (rules decide).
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
      const reply = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT}/v1/projects/${project}` +
        `/databases/(default)/documents/${path}`, { headers: { Authorization: `Bearer ${S.actorFor(roleId).idToken}` } });
      if (reply.status !== 200) return { status: reply.status, data: null };
      const body = await reply.json();
      return { status: 200, data: decodeValue({ mapValue: { fields: body.fields ?? {} } }) };
    }

    // ---- Mission at 1413 with the available crew; both facilitators race the deal and the discards.
    {
      const coordinate = '1413';
      const leader = 'icebreaker-miner';
      const participants = ['icebreaker-miner', 'quellon-explorer', 'shepherd-scientist'];
      const siteCode = organiserSitesForChart('A')[coordinate].code;
      const card = missionCardForCode(siteCode);
      const groupId = (await S.data()).shipFleetGroupIds?.icebreaker ?? 'fleet-1';
      const opportunityId = `arrival-${groupId}-A-${coordinate}`;
      const opportunity = await entitledRead('gm', `sessions/${sessionId}/missionOpportunities/${opportunityId}`);
      assert.equal(opportunity.status, 200, `The facilitator reads the arrival opportunity ${opportunityId}.`);
      const s = await S.data();
      const uidOf = (roleId) => S.actors[roleId].localId;
      const deal = await race(S, 'dealPrivateInitialCards', () => ({ name: 'dealPrivateInitialCards', data: {
        requestId: randomUUID(), expectedSetupRevision: s.setupRevision, expectedPhaseRevision: s.turnState.phaseRevision,
        expectedCycle: 1, opportunityId, groupId, chart: 'A', coordinate, sourceCycle: opportunity.data.sourceCycle,
        missionLeaderUid: uidOf(leader), participantUids: participants.map(uidOf) } }), { verify: async ({ reply }) => {
        const instances = (await db.collection(`sessions/${sessionId}/serverState/awayMissions/instances`).get()).docs;
        const hands = (await db.collection(`sessions/${sessionId}/awayMissionHands`).get()).size;
        return { missionId: reply.result.missionId ?? null, missionInstances: instances.length, hands };
      } });
      assert.equal(deal.verified.missionInstances, 1, 'One mission exists after the raced deal.');
      assert.equal(deal.verified.hands, participants.length, 'One private hand per participant, dealt once.');
      await crossReplay(S, 'dealPrivateInitialCards', deal.winner, deal.request);
      const missionId = deal.verified.missionId ?? `mission-${opportunityId}`;
      const missionRef = db.doc(`sessions/${sessionId}/serverState/awayMissions/instances/${missionId}`);
      const revision = async () => (await missionRef.get()).get('revision');
      const hand = async (roleId) => (await entitledRead(roleId,
        `sessions/${sessionId}/awayMissionHands/${awayMissionHandId(missionId, uidOf(roleId))}`)).data;
      const send = async (roleId, type, fields = {}) => S.accepted(roleId, 'commitAwayMissionLifecycleCommand', {
        missionId, requestId: randomUUID(), expectedRevision: await revision(), type, ...fields });
      const cardsOf = (h) => (h?.lifecyclePrivateState?.cards ?? h?.cards ?? []).filter((c) => c.status !== 'discarded');
      const value = (c) => (typeof c.value === 'number' ? c.value : 0);
      for (const roleId of participants) {
        assert.ok(cardsOf(await hand(roleId)).length > 0, `${roleId} holds a private hand.`);
        await send(roleId, 'requestExtraCards', { count: card.opportunityCount });
      }
      for (const roleId of participants) {
        for (const { id } of card.opportunities) {
          await S.call(leader, 'commitAwayMissionLifecycleCommand', { missionId, requestId: randomUUID(),
            expectedRevision: await revision(), type: 'distributeExtraCard', participantUid: uidOf(roleId), opportunityId: id });
        }
      }
      const discardsRevision = await revision();
      const discards = await race(S, 'openDiscards', () => ({ name: 'commitAwayMissionLifecycleCommand', data: {
        missionId, requestId: randomUUID(), expectedRevision: discardsRevision, type: 'openDiscards' } }),
      { verify: async () => ({ revisionBefore: discardsRevision, revisionAfter: await revision() }) });
      assert.equal(discards.verified.revisionAfter, discardsRevision + 1, 'Discards open once.');
      const easiestFirst = [...card.opportunities].sort((a, b) => (a.difficulty ?? 99) - (b.difficulty ?? 99));
      for (const roleId of participants) {
        const lowest = [...cardsOf(await hand(roleId))].sort((a, b) => value(a) - value(b))[0];
        await send(roleId, 'discardCard', { cardId: lowest.id });
      }
      for (const roleId of participants) {
        const cards = cardsOf(await hand(roleId)).filter((c) => c.status !== 'assigned').sort((a, b) => value(b) - value(a));
        await send(roleId, 'assignCards', { placements: cards.slice(0, easiestFirst.length)
          .map((c, index) => ({ cardId: c.id, opportunityId: easiestFirst[index].id })) });
      }
      const resolved = (await missionRef.get()).get('lifecycleRecord');
      assert.equal(resolved.status, 'resolved', 'The last assignment resolves the mission on the server.');
      const dropped = await send(leader, 'dropOff', { shipId: 'icebreaker' });
      cycle1.mission = { coordinate, siteCode, missionId, leader, participants, dealWinner: deal.winner,
        outcomes: resolved.outcomes.map(({ opportunityId: id, total, difficulty, outcome }) => ({ id, total, difficulty, outcome })),
        dropOff: dropped.status ?? null, finalStatus: (await missionRef.get()).get('lifecycleRecord')?.status ?? null };
      evidence.checks.g31Mission = cycle1.mission;
      record('mission played by the available crew (G3.1)', { outcomes: cycle1.mission.outcomes, finalStatus: cycle1.mission.finalStatus });
    }
    stage('mission');

    // ---- The printed Turn 1 attack, raced by both facilitators at window, staging and declaration.
    const attackRef = db.doc(`sessions/${sessionId}/wolfAttackState/current`);
    const attackState = async () => { const snap = await attackRef.get(); return snap.exists ? snap.data() : null; };
    async function waitFor(read, predicate, label, timeout = 180_000) {
      const deadline = Date.now() + timeout;
      let last;
      while (Date.now() < deadline) {
        last = await read();
        if (predicate(last)) return last;
        await delay(300);
      }
      throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(last && typeof last === 'object' ? { currentStep: last.currentStep,
        status: last.status, revision: last.revision, launches: last.fighterLaunchChoices, summary: last.decisionSummary } : last)?.slice(0, 2500)}`);
    }
    async function firstOffered(roleIds, readName, readData, accept) {
      for (const roleId of roleIds) {
        const reply = await S.call(roleId, readName, readData);
        if (reply.status === 200 && accept(reply.result)) return { roleId, view: reply.result };
      }
      return undefined;
    }
    {
      const attack = { ranges: [], boarding: [], launches: [] };
      await serviceInterruptions('before the attack');
      const windowRef = db.doc(`sessions/${sessionId}/wolfAttackWindow/current`);
      const windowRevision = (await windowRef.get()).data()?.revision ?? 0;
      const windowRace = await race(S, 'setWolfAttackWindow due', () => ({ name: 'setWolfAttackWindow', data: {
        requestId: randomUUID(), expectedRevision: windowRevision, status: 'due' } }),
      { verify: async () => ({ revisionBefore: windowRevision, revisionAfter: (await windowRef.get()).data()?.revision ?? null,
        status: (await windowRef.get()).data()?.status ?? null }) });
      assert.equal(windowRace.verified.revisionAfter, windowRevision + 1);
      const prepRef = db.doc(`sessions/${sessionId}/wolfAttackPreparation/current`);
      const prepRevision = (await prepRef.get()).data()?.revision ?? 0;
      const fleets = { gm: [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')],
        'gm-extra': [...Array(10).fill('wolf-fighter-wing'), ...Array(5).fill('wolf-assault-transport')] };
      const staged = await race(S, 'stageWolfAttackPreparation', (gmRole) => ({ name: 'stageWolfAttackPreparation', data: {
        requestId: randomUUID(), expectedRevision: prepRevision, turn: 1, shipIds: fleets[gmRole], targetMode: 'pre-rolled',
        targetAssignments: [], modifiers: [], notes: '' } }), { verify: async ({ winner }) => {
        const prep = (await prepRef.get()).data();
        return { revisionBefore: prepRevision, revisionAfter: prep.revision, stagedShips: prep.shipIds?.length ?? prep.ships?.length ?? null,
          matchesWinner: (prep.shipIds ?? []).length === fleets[winner].length };
      } });
      assert.equal(staged.verified.revisionAfter, prepRevision + 1, 'Staging advances the preparation once.');
      const declared = await race(S, 'declareWolfAttack', () => ({ name: 'declareWolfAttack', data: {
        requestId: randomUUID(), expectedRevision: staged.reply.result.revision } }), { verify: async () => {
        const st = await attackState();
        return { turn: st?.turn ?? null, revision: st?.revision ?? null, status: st?.status ?? null,
          airspace: (await S.data()).turnPhase.airspace?.state ?? null };
      } });
      await crossReplay(S, 'declareWolfAttack', declared.winner, declared.request);
      await craftTrace(S, 'after declaration');
      attack.races = { window: windowRace.winner, stage: staged.winner, declare: declared.winner, ships: fleets[staged.winner].length };
      // Targeting: the seated launch owners decide; the vacant Wing Commander's wings have no owner.
      await waitFor(attackState, (s) => s && s.currentStep !== 'declared', 'targeting');
      const LAUNCH_SOURCES = [
        ['fighter-wing-alpha', 'wing-commander', 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-alpha' }],
        ['fighter-wing-bravo', 'wing-commander', 'getAegisFighterWingLaunch', { wingId: 'fighter-wing-bravo' }],
        ['pdf-escort-fighter-wing', PDF, 'getPdfEscortWingLaunch', {}],
      ];
      const decided = new Set();
      const targetingDeadline = Date.now() + 240_000;
      for (;;) {
        const s = await attackState();
        if (s?.status === 'resolved' || ['long-range', 'medium-range', 'short-range', 'boarding'].includes(s?.currentStep)) break;
        if (Date.now() > targetingDeadline) {
          throw new Error(`targeting made no progress: ${JSON.stringify({ step: s?.currentStep, revision: s?.revision,
            launches: s?.fighterLaunchChoices ?? null, summary: s?.decisionSummary ?? null }).slice(0, 2500)}`);
        }
        const { ready } = await readiness();
        for (const [sourceId, roleId, getter, query] of LAUNCH_SOURCES) {
          if (!ready(roleId)) { (attack.launchViews ??= {})[sourceId] ??= { roleId, owner: 'vacant seat' }; continue; }
          if (decided.has(sourceId)) continue;
          const view = await S.call(roleId, getter, query);
          (attack.launchViews ??= {})[sourceId] ??= { roleId, status: view.status, eligible: view.result?.eligible ?? null,
            reason: view.result?.reason ?? view.result?.unavailableReason ?? view.error?.message ?? null };
          if (view.status !== 200 || !view.result.eligible) continue;
          const request = { sourceId, requestId: randomUUID(), expectedTurn: view.result.turn, expectedRevision: view.result.revision,
            expectedWingRevision: view.result.wingRevision };
          const passed = await S.call(roleId, 'passWolfFighterLaunchChoice', request);
          if (passed.status === 200) decided.add(sourceId);
          attack.launches.push({ sourceId, roleId, decision: 'hold', status: passed.status, error: passed.error?.message ?? null });
        }
        // #628: whoever the server names as the AEGIS Battle Sheet operator (the Admiral when no Executive Officer
        // is seated) holds back any Enriched Warheads it is offered and passes Command and Control, as the
        // full-table runner's Executive Officer does. The operator comes from the facilitator's decision summary.
        const operator = s?.decisionSummary?.battleSheetOperator ?? null;
        if (operator) attack.battleSheetOperator ??= operator;
        if (operator && ready(operator)) {
          if (!decided.has('enriched-warheads')) {
            const warhead = await S.call(operator, 'getAegisEnrichedWarheadChoice', {});
            attack.enrichedWarheadView ??= { roleId: operator, status: warhead.status, choiceStatus: warhead.result?.choiceStatus ?? null,
              error: warhead.error?.message ?? null };
            if (warhead.status === 200 && warhead.result.eligible && warhead.result.choiceStatus === 'pending') {
              const passed = await S.call(operator, 'commitAegisEnrichedWarheadChoice', { requestId: randomUUID(),
                expectedTurn: warhead.result.turn, expectedRevision: warhead.result.revision, choice: 'pass' });
              if (passed.status === 200) decided.add('enriched-warheads');
              attack.enrichedWarheads = { roleId: operator, decision: 'pass', status: passed.status, error: passed.error?.message ?? null };
            } else if (warhead.status === 200 && warhead.result.choiceStatus !== 'pending') decided.add('enriched-warheads');
          }
          if (!decided.has('command-and-control')) {
            const cnc = await S.call(operator, 'getAegisCommandAndControl', {});
            attack.commandAndControlView ??= { roleId: operator, status: cnc.status, eligible: cnc.result?.eligible ?? null,
              reason: cnc.result?.reason ?? cnc.error?.message ?? null };
            if (cnc.status === 200 && cnc.result.eligible) {
              const passed = await S.call(operator, 'passAegisCommandAndControl', { requestId: randomUUID(),
                expectedTurn: s.turn, expectedRevision: cnc.result.revision });
              if (passed.status === 200) decided.add('command-and-control');
              attack.commandAndControl = { roleId: operator, decision: 'pass', status: passed.status, error: passed.error?.message ?? null };
            }
          }
        }
        await delay(500);
      }
      // No Executive Officer is seated at this table, so the server names the Admiral as the Battle Sheet operator.
      attack.battleSheetOperator ??= (await attackState())?.decisionSummary?.battleSheetOperator ?? null;
      assert.equal(attack.battleSheetOperator, 'admiral', 'The facilitator summary names the Admiral as the Battle Sheet operator.');
      {
        const afterTargeting = await attackState();
        if (attack.commandAndControl?.status === 200) {
          attack.commandAndControl.actorRoleId = afterTargeting?.commandAndControlPass?.actorRoleId ?? null;
          assert.equal(attack.commandAndControl.actorRoleId, 'admiral', 'The Command and Control pass records the Admiral.');
        }
        if (attack.enrichedWarheads?.status === 200) {
          attack.enrichedWarheads.actorRoleId = afterTargeting?.enrichedWarheads?.actorRoleId ?? null;
          assert.equal(attack.enrichedWarheads.actorRoleId, 'admiral', 'The Enriched Warheads choice records the Admiral.');
        }
      }
      const STEPS = ['long-range', 'medium-range', 'short-range', 'boarding'];
      for (const range of ['long-range', 'medium-range', 'short-range']) {
        const reached = await waitFor(attackState, (s) => s?.status === 'resolved' || STEPS.indexOf(s?.currentStep) >= STEPS.indexOf(range), range);
        if (reached.status === 'resolved' || reached.currentStep === 'boarding') break;
        if (reached.currentStep !== range) { attack.ranges.push({ range, status: 'resolved-by-server-before-opening' }); continue; }
        // The operator fires every AEGIS weapon the server offers at this range and assigns hits to the first live contacts.
        const operator = reached.decisionSummary?.battleSheetOperator ?? attack.battleSheetOperator;
        const owner = await firstOffered([operator], 'getWolfRangeActionChoice', {}, (view) => Array.isArray(view.eligibleActions));
        if (!owner) { attack.ranges.push({ range, owner: null }); continue; }
        const actionIds = owner.view.eligibleActions.map(({ actionId }) => actionId);
        if (actionIds.length === 0) {
          // Nothing charged and undamaged fires at this range; the server resolves it on its own.
          attack.ranges.push({ range, owner: owner.roleId, actionIds, status: 'no-eligible-action' });
          continue;
        }
        const reply = await S.call(owner.roleId, 'commitWolfRangeActionChoice', { requestId: randomUUID(), expectedTurn: reached.turn,
          expectedRevision: owner.view.revision, range, actionIds });
        if (reply.status !== 200) {
          // Like the console, re-read: a range the server already closed is not a failed choice.
          const current = await attackState();
          if (current?.currentStep !== range) {
            attack.ranges.push({ range, owner: owner.roleId, actionIds, status: 'closed-before-choice', reason: reply.error?.message ?? null });
            continue;
          }
          assert.fail(`${owner.roleId} commitWolfRangeActionChoice: ${reply.error?.message}`);
        }
        const entry = { range, owner: owner.roleId, actionIds, status: reply.result.choiceStatus };
        if (reply.result.choiceStatus === 'targets-required') {
          const view = await S.accepted(owner.roleId, 'getWolfRangeActionChoice', {});
          const live = view.contacts.filter((contact) => contact.available).map(({ contactId }) => contactId);
          const assignments = view.hitSlots.map(({ actionId, count }) => ({ actionId, contactIds: live.slice(0, Math.min(count, live.length)) }));
          await S.accepted(owner.roleId, 'assignWolfRangeTargets', { requestId: randomUUID(), expectedTurn: reached.turn,
            expectedRevision: view.revision, range, assignments });
          entry.hits = view.hitSlots.map(({ actionId, count }) => ({ actionId, count }));
        }
        const decision = (await attackState())?.rangeDecisions?.[range];
        entry.actorRoleId = decision?.actorRoleId ?? null;
        assert.equal(entry.actorRoleId, 'admiral', `The ${range} decision records the Admiral.`);
        attack.ranges.push(entry);
      }
      await waitFor(attackState, (s) => s?.currentStep === 'boarding' || s?.status === 'resolved', 'boarding');
      let idle = 0;
      while ((await attackState()).status !== 'resolved') {
        const s = await attackState();
        let progressed = false;
        const special = await firstOffered(['gm', ...SEATED], 'getWolfBoardingSpecialChoice', {}, (view) => view.type === 'wolf-boarding-special-choice-view');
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
          if (special.roleId === 'gm') {
            const raced = await race(S, `commitWolfBoardingSpecialChoice ${choice.kind}`, () => ({ name: 'commitWolfBoardingSpecialChoice',
              data: { requestId: randomUUID(), expectedTurn: special.view.turn, expectedRevision: special.view.revision, choice: command } }));
            attack.boarding.push({ special: choice.kind, roleId: 'gm', winner: raced.winner });
          } else {
            await S.accepted(special.roleId, 'commitWolfBoardingSpecialChoice', { requestId: randomUUID(),
              expectedTurn: special.view.turn, expectedRevision: special.view.revision, choice: command });
            attack.boarding.push({ special: choice.kind, roleId: special.roleId });
          }
          progressed = true;
        } else {
          const pending = s.decisionSummary?.boarding?.targets?.find((target) => target.status === 'pending' &&
            !s.boardingDefenceChoices?.[target.targetShipId]);
          if (pending) {
            const candidates = SEATED.filter((roleId) => pending.actors.some((a) => a.uid === S.actors[roleId].localId));
            const owner = await firstOffered(candidates, 'getWolfBoardingDefenceChoice', {},
              (view) => view.choiceStatus === 'pending' && view.targetShipId === pending.targetShipId);
            if (owner) {
              await S.accepted(owner.roleId, 'commitWolfBoardingDefenceChoice', { requestId: randomUUID(), expectedTurn: 1,
                expectedRevision: owner.view.revision, targetShipId: owner.view.targetShipId, securityTeams: owner.view.availableSecurityTeams });
              attack.boarding.push({ shipId: owner.view.targetShipId, roleId: owner.roleId, securityTeams: owner.view.availableSecurityTeams });
              progressed = true;
            }
          }
        }
        if (progressed) { idle = 0; continue; }
        if (++idle > 400) throw new Error(`Boarding made no progress: ${JSON.stringify({ step: s.currentStep, status: s.status,
          boarding: s.decisionSummary?.boarding ?? null }).slice(0, 2500)}`);
        await delay(300);
      }
      const resolved = await attackState();
      const aegisReroll = resolved.boardingRerollChoices?.aegis;
      if (aegisReroll) {
        // The AEGIS boarding reroll belongs to the Battle Sheet operator: here the Admiral.
        attack.aegisReroll = { actor: aegisReroll.actorUid === S.actors.admiral.localId ? 'admiral' : 'other',
          dieIndexes: aegisReroll.dieIndexes ?? null };
        assert.equal(attack.aegisReroll.actor, 'admiral', 'The AEGIS boarding reroll was taken by the Admiral.');
      }
      attack.result = { status: resolved.status, revision: resolved.revision,
        survivingWolfShips: (resolved.calculationReceipt?.survivingWolfShips ?? []).length,
        shipDamage: Object.fromEntries(Object.entries((await S.data()).shipDamage ?? {})
          .map(([shipId, damage]) => [shipId, { damaged: damage.damagedSystemIds?.length ?? 0, destroyed: damage.destroyed === true }])) };
      cycle1.attack = attack;
      evidence.checks.g31Attack = attack;
      record('the Turn 1 attack resolved with the available crew (G3.1)', { races: attack.races, launches: attack.launches.length,
        ranges: attack.ranges, boarding: attack.boarding.length, result: attack.result });
      await serviceInterruptions('after the attack');
    }
    stage('combat');

    // ---- The cycle advance, raced by both facilitators.
    {
      await serviceInterruptions('before advancing cycle 1');
      const advanced = await race(S, 'advanceTurn', () => ({ name: 'advanceTurn', data: { requestId: randomUUID(), expectedTurn: 1,
        overridePhaseTimer: true } }), { verify: async () => {
        const s = await S.data();
        const holds = (await db.collection(`sessions/${sessionId}/turnInterstitials`).get()).docs.map((doc) => doc.id);
        return { currentTurn: s.currentTurn, phase: s.phase, turnPhaseTurn: s.turnPhase?.turn ?? null, briefingHolds: holds };
      } });
      assert.equal(advanced.verified.currentTurn, 2, 'The cycle advances exactly once.');
      const replayByWinner = await S.call(advanced.winner, 'advanceTurn', advanced.request.data);
      evidence.races.push({ label: 'advanceTurn (winner exact replay)', status: replayByWinner.status,
        error: replayByWinner.error?.status ?? null, message: String(replayByWinner.error?.message ?? '').slice(0, 160),
        resultStatus: replayByWinner.result?.status ?? null, currentTurn: (await S.data()).currentTurn });
      assert.equal((await S.data()).currentTurn, 2, 'The winner\'s exact retry does not advance again.');
      await crossReplay(S, 'advanceTurn', advanced.winner, advanced.request);
      const held = (await S.data()).turnPhase?.timerPause;
      if (held) await S.accepted('icebreaker-miner', 'clearTurnAdvanceInterstitial', { requestId: randomUUID(), expectedCycle: 2,
        expectedPausedAt: held.pausedAt });
      record('cycle advanced once to Cycle 2 (G3.3)', { winner: advanced.winner });
    }
    stage('advance');

    // ================= Cycle 2: the available crew keep playing =================
    {
      await S.refreshTokens();
      const lanes = [];
      for (const shipId of SHIPS) {
        lanes.push(await maintainShip(shipId, 2, { jump: false }));
        await serviceInterruptions(`cycle 2 ${shipId} maintenance`);
      }
      evidence.checks.g31Maintenance2 = lanes.map(({ shipId, roleId, via, rations, charged, skipped, endedEarly }) =>
        ({ shipId, roleId, via, rations, charged, skipped: skipped ?? null, endedEarly: endedEarly ?? null }));
      const s = await S.data();
      evidence.checks.g31Continuation = { currentTurn: s.currentTurn, phase: s.phase,
        survivors: s.shipSurvivors, destroyed: Object.entries(s.shipDamage ?? {}).filter(([, d]) => d.destroyed).map(([id]) => id) };
      record('Cycle 2 maintenance by the available crew (G3.1)', evidence.checks.g31Continuation);
    }
    stage('maintenance-2');
    // Closing needs a committed debrief (an ending), which this slice does not replay; the session is left in Cycle 2.
    await S.stopHeartbeat();
    for (const member of Object.values(members)) await member.page.goto('about:blank').catch(() => {});

    // ================= Session Z: zero eligible Wolves =================
    zero = createTable('zero');
    await zero.setup({ seatedRoleIds: [] });
    evidence.sessions.zero = { sessionId: zero.sessionId, confirmedPlayers: CONFIRMED_PLAYERS, seated: [] };
    const zeroFacts = await startFacts(zero);
    evidence.checks.g31ZeroEligible = zeroFacts;
    assert.equal(zeroFacts.receipt.wolfCount, 1, 'The configured target is still one Wolf.');
    assert.deepEqual(zeroFacts.receipt.eligibleRoleIds, [], 'Nobody is eligible.');
    assert.equal(zeroFacts.receipt.selectedWolfRoleCount, 0, 'No Wolf is invented.');
    assert.equal(zeroFacts.wolfAssignmentRoleCount, 0);
    assert.equal(zeroFacts.loyaltyCards, 0, 'No loyalty card is invented.');
    assert.ok(zeroFacts.seats.filter((seat) => zero.roster.includes(seat.id)).every((seat) => seat.status === 'open' && seat.holderRole === null));
    const zeroHold = (await zero.data()).turnPhase.timerPause;
    if (zeroHold) {
      // The briefing clear takes no facilitator instance (its request shape is closed).
      const cleared = await http(zero.gm, 'clearTurnAdvanceInterstitial', { sessionId: zero.sessionId, requestId: randomUUID(),
        expectedCycle: 1, expectedPausedAt: zeroHold.pausedAt });
      actions.push({ at: new Date().toISOString(), session: 'zero', actor: 'gm', via: 'http', name: 'clearTurnAdvanceInterstitial',
        status: cleared.status, ...(cleared.error ? { error: cleared.error.status, message: String(cleared.error.message).slice(0, 200) } : {}) });
      evidence.checks.g31ZeroBriefing = { status: cleared.status, error: cleared.error?.message ?? null };
    }
    const zeroAdvance = await zero.accepted('gm', 'advanceTurn', { requestId: randomUUID(), expectedTurn: 1, overridePhaseTimer: true });
    const z = await zero.data();
    evidence.checks.g31ZeroContinuation = { advanceStatus: zeroAdvance?.status ?? null, currentTurn: z.currentTurn, phase: z.phase,
      activeVesselIds: z.activeVesselIds };
    assert.equal(z.currentTurn, 2, 'The facilitator continues the zero-holder game into Cycle 2.');
    record('zero eligible Wolves: started and continued (G3.1)', evidence.checks.g31ZeroContinuation);
    await zero.stopHeartbeat();
    stage('zero');

    evidence.cohort = {
      sparse: { authAccounts: SEATED.length + 2, activePlayers: SEATED.length, vacantSeats: VACANT.length, facilitators: 2,
        facilitatorsAtStart: 1, press: 0, browsers: BROWSER_ROLES.length, browserRoles: BROWSER_ROLES,
        httpActors: SEATED.length - BROWSER_ROLES.length + 2, humans: 0, physicalDevices: 1 },
      zero: { authAccounts: 1, activePlayers: 0, facilitators: 1, press: 0, browsers: 0, httpActors: 1, humans: 0, physicalDevices: 1 },
    };
    evidence.result = STOP_AFTER ? 'diagnostic-complete' : 'passed';
  } catch (error) {
    if (error instanceof StopAfter) evidence.result = `diagnostic-stopped-after-${error.message}`;
    else {
      evidence.result = 'failed';
      evidence.failure = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
      process.exitCode = 1;
      console.error(evidence.failure);
      for (const table of [sparse, zero].filter(Boolean)) {
        if (!table.sessionId) continue;
        const s = (await db.doc(`sessions/${table.sessionId}`).get()).data() ?? {};
        (evidence.failureSnapshot ??= {})[table.label] = (({ phase, currentTurn, turnPhase, shipDamage, shipResources, shipUnrest,
          maintenanceCycles, populationAlerts, unrestAlerts, shipMutinies }) => ({ phase, currentTurn, turnPhase, shipDamage, shipResources,
          shipUnrest, maintenanceCycles, populationAlerts, unrestAlerts, shipMutinies }))(s);
      }
      for (const [name, member] of Object.entries(members)) {
        await member.page.screenshot({ path: join(evidenceDirectory, `failure-${name}.png`) }).catch(() => {});
      }
    }
  } finally {
    evidence.completedAt = new Date().toISOString();
    evidence.actions = actions;
    evidence.heartbeatFailures = { sparse: sparse?.heartbeatFailures ?? null, zero: zero?.heartbeatFailures ?? null };
    evidence.browserErrors = Object.fromEntries(Object.entries(members).map(([name, member]) => [name, member.errors]));
    await writeFile(join(evidenceDirectory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`[sparse] evidence: ${join(evidenceDirectory, 'evidence.json')} (${evidence.result})`);
    // 0.6.4 (#530): every cleanup step is bounded; a stalled or lost one is CLEANUP_INCOMPLETE, exit 1.
    await settleCleanup([
      // Browser and heartbeat closes stay best effort, as before; each is now bounded.
      { name: 'stop heartbeats', timeoutMs: 15_000, run: async () => {
        for (const table of [sparse, zero]) await table?.stopHeartbeat?.().catch(() => {});
      } },
      { name: 'members close', timeoutMs: 30_000, run: async () => {
        for (const member of Object.values(members)) await member.close().catch(() => {});
      } },
      { name: 'browser close', timeoutMs: 30_000, run: () => browser?.close().catch(() => {}) },
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop().catch(() => {}) },
      { name: 'firestore terminate', timeoutMs: 30_000, run: () => db.terminate() },
    ]);
  }
}
