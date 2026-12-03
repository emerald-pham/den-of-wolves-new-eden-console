#!/usr/bin/env node
// #623 contention proof: a 23-account Capybara table (20 core players, the
// optional Press Officer, the facilitator and one additional facilitator) on a
// fresh Auth/Functions/Firestore emulator row, with no browser.
//
// Every account heartbeats every 10 s, as the app does. Every member also reads
// its current-member projection every 5 s (the app's member feed) and two
// members sample the fleet plot every 5 s (the app's DRADIS hook). Meanwhile
// probes call `resumeSession` and `getCurrentMemberSession`. The proof records
// each callable's latency and every failure, counts the full presence
// reconciliations and the session-root writes that heartbeats caused, and
// fails on any Firestore lock timeout (the emulator reports one as INTERNAL).
//
// Disclosed shortcuts: the local GM access grant and the setup seat claim over
// HTTP (scripts/pc07-authenticated-session.mjs). The runner writes no game
// document; it only reads with the admin SDK to count writes.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-623-contention.emulator.mjs`. CONTENTION_SECONDS sets the
// load window (default 90). Evidence JSON goes to CONTENTION_EVIDENCE_PATH
// (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-623-contention.emulator.mjs';
const SECONDS = Number(process.env.CONTENTION_SECONDS ?? 90);

if (await enterReconnectRow({ script, kind: 'contention-623' })) {
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidencePath = process.env.CONTENTION_EVIDENCE_PATH ?? join(tmpdir(), 'dow-623-contention.json');
  const evidence = { kind: 'contention-623', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', seconds: SECONDS, startedAt: new Date().toISOString(),
    calls: {}, failures: [], counts: {} };
  const { emulatorEnvironment } = await import('./pc10-3-reconnect-harness.mjs');
  const env = await emulatorEnvironment();
  const project = process.env.VITE_FIREBASE_PROJECT_ID;
  // The optional Press Officer joins through the ordinary join callable with its own account.
  const joinPress = async (joinCode) => {
    const signUp = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_AUTH_EMULATOR_PORT}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${project}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    const press = await signUp.json();
    const joined = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT}/${project}/us-central1/joinSession`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${press.idToken}` },
        body: JSON.stringify({ data: { joinCode, displayName: 'Optional Press' } }) });
    assert.equal(joined.status, 200, 'Press join');
    return press;
  };
  let f;
  const stops = [];
  try {
    f = await createPc07AuthenticatedSession('623 contention proof', 20, {
      keepAlive: true, clearBriefing: true, expansion: 'capybara', additionalGmCount: 1, joinPressPlayer: joinPress,
    });
    const { db, sessionId, players, press, gm } = f;
    const members = [...players, ...(press ? [press] : [])];
    evidence.cohort = { players: players.length, press: press ? 1 : 0, gms: 1 + f.extraGms.length,
      accounts: members.length + 1 + f.extraGms.length };
    assert.equal(evidence.cohort.accounts, 23, 'The Capybara table has 23 accounts.');
    const started = (await f.session.get()).data();
    assert.equal(started.phase, 'active');

    const record = (name, status, ms, message) => {
      const entry = (evidence.calls[name] ??= { count: 0, failures: 0, latencies: [] });
      entry.count += 1; entry.latencies.push(ms);
      if (status !== 200) {
        entry.failures += 1;
        evidence.failures.push({ name, status, message: String(message ?? '').slice(0, 300), at: new Date().toISOString() });
      }
    };
    const timed = async (actor, name, data) => {
      const t0 = Date.now();
      let reply;
      try { reply = await f.call(actor, name, data); } catch (error) { reply = { status: 0, error: { message: String(error) } }; }
      record(name, reply.status, Date.now() - t0, reply.error?.message);
      return reply;
    };

    // Count session-root writes and full presence reconciliations during the window.
    let sessionWrites = -1, tickerWrites = 0, lastTicker, lastRoot;
    const rootFields = {};
    stops.push(f.session.onSnapshot((snapshot) => {
      sessionWrites += 1;
      const ticker = JSON.stringify(snapshot.get('fleetTicker'));
      if (lastTicker !== undefined && ticker !== lastTicker) tickerWrites += 1;
      lastTicker = ticker;
      const root = snapshot.data() ?? {};
      if (lastRoot) {
        for (const key of new Set([...Object.keys(root), ...Object.keys(lastRoot)])) {
          if (key !== 'updatedAt' && JSON.stringify(root[key]) !== JSON.stringify(lastRoot[key])) rootFields[key] = (rootFields[key] ?? 0) + 1;
        }
      }
      lastRoot = root;
    }));
    let reconciliations = -1;
    stops.push(db.collection(`sessions/${sessionId}/presenceReconciliations`).onSnapshot((snapshot) => {
      reconciliations += reconciliations < 0 ? 1 : snapshot.docChanges().length;
    }));

    const until = Date.now() + SECONDS * 1000;
    const loops = [];
    // The member feed: each member reads its projection, then waits 5 s.
    members.forEach((member, index) => loops.push((async () => {
      await delay(index * 230);
      while (Date.now() < until) {
        await timed(member, 'getCurrentMemberSession', { sessionId });
        await delay(5_000);
      }
    })()));
    // Two DRADIS hooks sample the fleet plot every 5 s with the member's current revisions.
    for (const member of [f.byRole('capybara-captain'), f.byRole('capybara-recycler')]) {
      loops.push((async () => {
        while (Date.now() < until) {
          const navigation = (await db.doc(`sessions/${sessionId}/serverState/navigation`).get()).data();
          const session = (await f.session.get()).data();
          const player = (await db.doc(`sessions/${sessionId}/players/${member.localId}`).get()).data();
          await timed(member, 'readFleetGroupNavigation', { sessionId, requestId: randomUUID(),
            expectedNavigationRevision: navigation?.revision ?? 0,
            expectedFleetPartitionRevision: session.fleetPartitionRevision ?? 0,
            expectedGroupId: player.fleetGroupId });
          await delay(5_000);
        }
      })());
    }
    // Probes: resume as different players in turn.
    loops.push((async () => {
      let index = 0;
      while (Date.now() < until) {
        await timed(players[index % players.length], 'resumeSession', { sessionId });
        index += 1;
        await delay(4_000);
      }
    })());
    await Promise.all(loops);
    evidence.counts = { sessionRootWrites: sessionWrites, fleetTickerWrites: tickerWrites,
      fullPresenceReconciliations: reconciliations, heartbeatFailures: f.heartbeatFailures.length,
      sessionRootFieldsWritten: rootFields };
    for (const entry of Object.values(evidence.calls)) {
      const sorted = [...entry.latencies].sort((a, b) => a - b);
      entry.p50 = sorted[Math.floor(sorted.length / 2)]; entry.p95 = sorted[Math.floor(sorted.length * 0.95)];
      entry.max = sorted.at(-1); delete entry.latencies;
    }
    evidence.heartbeatFailures = f.heartbeatFailures.slice(0, 20);
    const lockTimeouts = evidence.failures.filter(({ status, message }) => status === 500 || /lock|internal/i.test(message));
    evidence.lockTimeouts = lockTimeouts.length;
    evidence.status = lockTimeouts.length === 0 && f.heartbeatFailures.length === 0 ? 'passed' : 'failed';
    void gm;
  } finally {
    stops.forEach((stop) => stop());
    await f?.stopHeartbeats?.();
    evidence.finishedAt = new Date().toISOString();
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
    console.log(`[623] ${JSON.stringify({ status: evidence.status, counts: evidence.counts, calls: evidence.calls,
      lockTimeouts: evidence.lockTimeouts, failures: evidence.failures.slice(0, 10) })}`);
    console.log(`[623] evidence: ${evidencePath}`);
  }
  if (evidence.status !== 'passed') process.exitCode = 1;
}
