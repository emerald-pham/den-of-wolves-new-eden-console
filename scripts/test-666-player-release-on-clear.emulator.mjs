#!/usr/bin/env node
// #666 native proof: when the facilitator clears the cycle briefing, a held
// player's view leaves the hold within about 2 s, not on its next 5 s member
// read. Real Functions and the real Firestore rules on a fresh Auth/Functions/
// Firestore emulator row, with the real app shell in both browsers.
//
// Per engine (Chromium, then WebKit): an HTTP facilitator creates the session
// and confirms the 8-player Base roster. In one browser, a facilitator joins in
// the lobby (local emulator GM authorization, Join as GM) and a player joins by
// code. The HTTP facilitator casts the player and the player claims the seat;
// the game starts and holds the Cycle 1 briefing. Once the player's screen shows
// the hold, the runner waits for the player's heartbeat and the member read it
// starts, so its next routine read is about 5 s away, and then the browser
// facilitator presses its own "Clear cycle briefing // resume clock". The player's
// hold notice must leave within RELEASE_LIMIT_MS of the server's clear (the hold's
// clearedAt, on this host's clock), so a cold clear callable is not counted; the
// time from the press is reported too.
//
// Disclosed shortcuts: the local GM access grant over HTTP (scripts/local-gm-access.mjs);
// the cast and the seat claim are HTTP calls with each actor's own token.
// The runner writes no game document. WebKit build: PLAYER_RELEASE_WEBKIT_EXECUTABLE.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-666-player-release-on-clear.emulator.mjs`. Evidence JSON and
// screenshots go to PLAYER_RELEASE_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-666-player-release-on-clear.emulator.mjs';
const RELEASE_LIMIT_MS = 2_000;
const WEBKIT_EXECUTABLE = process.env.PLAYER_RELEASE_WEBKIT_EXECUTABLE ??
  join(homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');
const HOLD_NOTICE = '[aria-label="Cycle briefing hold"]';

if (await enterReconnectRow({ script, kind: 'test-666-player-release-on-clear' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { emulatorEnvironment, openReconnectMember, startEmulatorApp } = await import('./pc10-3-reconnect-harness.mjs');
  const { grantLocalGmAccess, localGmAccessConfiguration } = await import('./local-gm-access.mjs');
  const require = createRequire(new URL('../functions/package.json', import.meta.url));
  const { recommendedRoleIds } = require('../functions/lib/roleConfiguration.js');
  const { getFirestore } = require('firebase-admin/firestore');
  const { initializeApp, getApps } = require('firebase-admin/app');
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const directory = process.env.PLAYER_RELEASE_EVIDENCE_DIR ?? join(tmpdir(), 'dow-666-player-release');
  await mkdir(directory, { recursive: true });
  const evidence = { kind: 'player-release-on-clear-666', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(), limitMs: RELEASE_LIMIT_MS,
    engines: {}, screenshots: [] };

  const env = await emulatorEnvironment();
  const project = process.env.VITE_FIREBASE_PROJECT_ID;
  const config = localGmAccessConfiguration('serve', { ...env, VITE_LOCAL_GM_ACCESS: '1', VITE_FIREBASE_PROJECT_ID: project });
  assert.ok(config, 'Explicit demo project and isolated emulator ports required.');
  if (!getApps().length) initializeApp({ projectId: project });
  const db = getFirestore();

  const actor = async () => {
    const response = await fetch(`http://127.0.0.1:${config.authPort}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${project}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    assert.equal(response.status, 200, 'Auth emulator sign-up');
    return response.json();
  };
  const call = async (who, name, data) => {
    const response = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT}/${project}/us-central1/${name}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.idToken}` },
        body: JSON.stringify({ data }) });
    return { status: response.status, ...await response.json() };
  };
  const ok = (reply, step) => { assert.equal(reply.status, 200, `${step}: ${JSON.stringify(reply.error)}`); return reply.result; };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (description, test, timeout = 30_000) => {
    const end = Date.now() + timeout;
    for (;;) {
      const value = await test();
      if (value) return value;
      assert.ok(Date.now() < end, `Timed out: ${description}`);
      await sleep(50);
    }
  };
  let app;
  const grant = async (who) => grantLocalGmAccess(config, { method: 'POST', host: new URL(app.url).host, origin: app.url,
    remoteAddress: '127.0.0.1', token: who.idToken });

  let browser;
  let facilitator;
  let player;
  let heartbeat;
  try {
    app = await startEmulatorApp();
    for (const [engine, launch] of [['chromium', () => chromium.launch({ headless: true })],
      ['webkit', () => webkit.launch({ headless: true, executablePath: WEBKIT_EXECUTABLE })]]) {
      const gm = await actor();
      const created = ok(await call(gm, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2,
        name: `#666 player release ${engine}` }), `${engine}: create`);
      const sessionId = created.session.id;
      const joinCode = created.session.joinCode;
      await grant(gm);
      ok(await call(gm, 'claimGmInstance', { sessionId, instanceId: 'http-gm', name: 'HTTP facilitator',
        deviceLabel: '#666 HTTP proof' }), `${engine}: facilitator claim`);

      browser = await launch();
      facilitator = await openReconnectMember(browser, { uiUrl: app.url, label: `${engine} facilitator` });
      await facilitator.join(joinCode);
      await facilitator.page.goto(`${app.url}/#/console`);
      await facilitator.page.getByRole('button', { name: /settings/i }).first().click();
      await facilitator.page.getByRole('button', { name: 'Authorize local emulator GM' }).click();
      await facilitator.page.getByText('GM access remains authorized on this device', { exact: false }).waitFor();
      await facilitator.page.keyboard.press('Escape');
      await facilitator.page.getByRole('link', { name: 'GM join' }).click();
      await facilitator.page.locator('#gm-instance-name').fill(`${engine} facilitator`);
      await facilitator.page.getByRole('button', { name: 'Join as GM' }).click();
      await facilitator.until(`${engine} facilitator joined`, (s) => s.role === 'gm' && s.connection === 'live');

      player = await openReconnectMember(browser, { uiUrl: app.url, label: `${engine} player` });
      await player.join(joinCode);
      const playerToken = await player.token();

      const setupRevision = async () => (await db.doc(`sessions/${sessionId}`).get()).get('setupRevision') ?? 0;
      const roster = recommendedRoleIds(8);
      const seat = roster[0];
      ok(await call(gm, 'confirmSetup', { sessionId, instanceId: 'http-gm', requestId: randomUUID(),
        expectedSetupRevision: await setupRevision(), playerCount: 8, chartId: 'A', lockChart: true,
        expansion: 'base', turnLimit: 6, dioneEnabled: false, capybaraEnabled: false, universalArbourEnabled: false,
        wolfCultEnabled: false, activeRoleIds: roster }), `${engine}: confirm setup`);
      ok(await call(gm, 'assignRole', { sessionId, instanceId: 'http-gm', requestId: randomUUID(),
        targetUid: playerToken.localId, roleId: seat }), `${engine}: cast the player`);
      ok(await call(playerToken, 'claimSeat', { sessionId, seatId: seat, requestId: randomUUID(),
        expectedSetupRevision: await setupRevision() }), `${engine}: player seat`);
      ok(await call(gm, 'startGame', { sessionId, instanceId: 'http-gm', requestId: randomUUID(),
        expectedSetupRevision: await setupRevision() }), `${engine}: start`);
      clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        void call(gm, 'refreshPresence', { sessionId, instanceId: 'http-gm' }).catch(() => undefined);
      }, 10_000);

      const gmPage = facilitator.page;
      await gmPage.goto(`${app.url}/#/gm`);
      const clear = gmPage.getByRole('button', { name: 'Clear cycle briefing // resume clock' });
      await clear.waitFor({ timeout: 60_000 });
      // The player's own screen shows the hold before the clear.
      const holdShown = () => player.page.evaluate((selector) => Boolean(document.querySelector(selector)), HOLD_NOTICE)
        .catch(() => false);
      await waitFor(`${engine}: the player's screen shows the hold`, holdShown, 30_000);
      const heldScreenshot = join(directory, `player-held-${engine}.png`);
      await player.page.screenshot({ path: heldScreenshot });
      evidence.screenshots.push(heldScreenshot);

      // Press clear just after the player's heartbeat and the member read it starts have answered:
      // neither routine path then reads again for about 5 s.
      const seen = player.callableResponses.length;
      const presence = await waitFor(`${engine}: the player's heartbeat`, () =>
        player.callableResponses.slice(seen).find((r) => r.name === 'refreshPresence'), 15_000);
      await waitFor(`${engine}: the member read after the heartbeat`, () =>
        player.callableResponses.find((r) => r.name === 'getCurrentMemberSession' && r.at >= presence.at), 5_000);
      assert.ok(await holdShown(), `${engine}: the player is still held before the clear.`);
      const pressedAt = Date.now();
      await clear.click();
      let releasedAt = null;
      while (Date.now() - pressedAt < 15_000) {
        if (!await holdShown()) { releasedAt = Date.now(); break; }
        await sleep(25);
      }
      const pressToReleaseMs = releasedAt === null ? null : releasedAt - pressedAt;
      const reads = player.callableResponses.filter((r) => r.at >= pressedAt && r.name === 'getCurrentMemberSession')
        .map((r) => r.at - pressedAt);
      const serverSession = (await db.doc(`sessions/${sessionId}`).get()).data();
      const serverHold = serverSession?.turnPhase?.timerPause ?? null;
      const clearedAt = Date.parse((await db.doc(`sessions/${sessionId}/turnInterstitials/${serverSession?.currentTurn}`).get())
        .get('clearedAt'));
      assert.ok(Number.isFinite(clearedAt), `${engine}: the hold records when the server cleared it.`);
      const releaseMs = releasedAt === null ? null : releasedAt - clearedAt;
      const releasedScreenshot = join(directory, `player-released-${engine}.png`);
      await player.page.screenshot({ path: releasedScreenshot });
      evidence.screenshots.push(releasedScreenshot);
      evidence.engines[engine] = { releaseMs, pressToClearedMs: clearedAt - pressedAt, pressToReleaseMs,
        memberReadsAfterPressMs: reads, serverHoldAfter: serverHold,
        playerErrors: player.errors, facilitatorErrors: facilitator.errors };
      console.log(`${engine}: server cleared ${clearedAt - pressedAt} ms after the press; player released ${releaseMs ?? 'never'} ms ` +
        `after the server clear (${pressToReleaseMs ?? 'never'} ms after the press); member reads at ${JSON.stringify(reads)} ms after the press`);
      assert.equal(serverHold, null, `${engine}: the server cleared the hold.`);
      assert.ok(releaseMs !== null && releaseMs <= RELEASE_LIMIT_MS,
        `${engine}: the held player left the hold ${releaseMs ?? 'never'} ms after the server clear (limit ${RELEASE_LIMIT_MS} ms).`);

      await player.close(); player = undefined;
      await facilitator.close(); facilitator = undefined;
      await browser.close(); browser = undefined;
    }
    evidence.result = 'passed';
  } catch (error) {
    evidence.result = 'failed';
    evidence.error = String(error?.stack ?? error);
    for (const [name, member] of [['player', player], ['facilitator', facilitator]]) {
      if (!member?.page) continue;
      const path = join(directory, `failure-${name}.png`);
      await member.page.screenshot({ path }).then(() => evidence.screenshots.push(path)).catch(() => undefined);
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
    evidence.finishedAt = new Date().toISOString();
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    await player?.close().catch(() => undefined);
    await facilitator?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await app?.stop().catch(() => undefined);
  }
  console.log(JSON.stringify({ result: evidence.result, engines: evidence.engines }));
}
