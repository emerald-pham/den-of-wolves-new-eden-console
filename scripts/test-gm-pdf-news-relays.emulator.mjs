#!/usr/bin/env node
// #672 review S4 native proof: a facilitator's GM console shows the P.D.F.
// news relay record, with the real Functions and the real Firestore rules on a
// fresh Auth/Functions/Firestore emulator row.
//
// Setup over HTTP: one facilitator creates and confirms the printed 8-player
// Base roster; only the P.D.F. Colonel joins, is cast, claims the seat and opens
// the console; the game starts. The Colonel then relays one note to the current
// fleet group through `relayPdfColonelNews`, so the relay record is the server's.
//
// Browser part, in Chromium and in WebKit (one session each): a second
// facilitator in the ordinary app (join, local emulator GM authorization, Join
// as GM) joins in the lobby, before the start; after the relay and the cycle
// briefing's clear, it reads its GM console.
// The P.D.F. news relays module must list the relay, never read as unavailable,
// and fit narrow phone, wide desktop and short landscape without horizontal
// overflow. GM_PDF_RELAYS_WEBKIT_EXECUTABLE overrides the WebKit build.
//
// Disclosed shortcuts: the local GM access grant over HTTP for the facilitators
// (scripts/local-gm-access.mjs); the Colonel's seat claim, console open and relay
// are HTTP calls with its own token; the HTTP facilitator clears the cycle
// briefing the start holds (the browser's own clear is not what this proves).
// The runner writes no game document; it reads stored records with the Admin SDK.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-gm-pdf-news-relays.emulator.mjs`. Evidence JSON and
// screenshots go to GM_PDF_RELAYS_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-gm-pdf-news-relays.emulator.mjs';
const PDF = 'refinery-124-pdf-colonel';
const RELAY_TEXT = 'Runner relay: outer marker clear.';
// WebKit reports a recycled Firestore listen long-poll to the emulator's other port as a page error (#672 N1).
const LISTEN_CHANNEL_NOISE_LIMIT = 4;
const WEBKIT_EXECUTABLE = process.env.GM_PDF_RELAYS_WEBKIT_EXECUTABLE ??
  join(homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');

if (await enterReconnectRow({ script, kind: 'gm-pdf-news-relays' })) {
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { emulatorEnvironment, openReconnectMember, startEmulatorApp } = await import('./pc10-3-reconnect-harness.mjs');
  const { grantLocalGmAccess, localGmAccessConfiguration } = await import('./local-gm-access.mjs');
  const require = createRequire(new URL('../functions/package.json', import.meta.url));
  const { recommendedRoleIds } = require('../functions/lib/roleConfiguration.js');
  const { getFirestore } = require('firebase-admin/firestore');
  const { initializeApp, getApps } = require('firebase-admin/app');
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const directory = process.env.GM_PDF_RELAYS_EVIDENCE_DIR ?? join(tmpdir(), 'dow-gm-pdf-news-relays');
  await mkdir(directory, { recursive: true });
  const evidence = { kind: 'gm-pdf-news-relays-672-s4', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(), engines: {}, screenshots: [] };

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
  let app;
  const grant = async (who) => grantLocalGmAccess(config, { method: 'POST', host: new URL(app.url).host, origin: app.url,
    remoteAddress: '127.0.0.1', token: who.idToken });

  let browser;
  let facilitator;
  let heartbeat;
  try {
    app = await startEmulatorApp();

    const engines = [['chromium', () => chromium.launch({ headless: true })],
      ['webkit', () => webkit.launch({ headless: true, executablePath: WEBKIT_EXECUTABLE })]];
    const viewports = [{ name: 'narrow-phone', width: 320, height: 740 }, { name: 'desktop', width: 1440, height: 900 },
      { name: 'short-landscape', width: 844, height: 390 }];
    for (const [engine, launch] of engines) {
      // HTTP setup: the facilitator creates the session; the browser facilitator joins as GM in the lobby.
      const gm = await actor();
      const colonel = await actor();
      const created = ok(await call(gm, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2,
        name: `#672 P.D.F. relay record ${engine}` }), `${engine}: create`);
      const sessionId = created.session.id;
      const joinCode = created.session.joinCode;
      await grant(gm);
      ok(await call(gm, 'claimGmInstance', { sessionId, instanceId: 'http-gm', name: 'HTTP facilitator',
        deviceLabel: '#672 HTTP proof' }), `${engine}: facilitator claim`);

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

      // The facilitator confirms the Base roster; only the P.D.F. Colonel takes a seat; the game starts.
      const setupRevision = async () => (await db.doc(`sessions/${sessionId}`).get()).get('setupRevision') ?? 0;
      const roster = recommendedRoleIds(8);
      assert.ok(roster.includes(PDF), 'The 8-player Base roster includes the P.D.F. Colonel.');
      ok(await call(gm, 'confirmSetup', { sessionId, instanceId: 'http-gm', requestId: randomUUID(),
        expectedSetupRevision: await setupRevision(), playerCount: 8, chartId: 'A', lockChart: true,
        expansion: 'base', turnLimit: 6, dioneEnabled: false, capybaraEnabled: false, universalArbourEnabled: false,
        wolfCultEnabled: false, activeRoleIds: roster }), `${engine}: confirm setup`);
      ok(await call(colonel, 'joinSession', { joinCode, displayName: 'Colonel' }), `${engine}: Colonel join`);
      ok(await call(gm, 'assignRole', { sessionId, instanceId: 'http-gm', requestId: randomUUID(),
        targetUid: colonel.localId, roleId: PDF }), `${engine}: cast the Colonel`);
      ok(await call(colonel, 'claimSeat', { sessionId, seatId: PDF, requestId: randomUUID(),
        expectedSetupRevision: await setupRevision() }), `${engine}: Colonel seat`);
      ok(await call(colonel, 'refreshPresence', { sessionId, activeConsoleRoleId: PDF }), `${engine}: Colonel console`);
      ok(await call(gm, 'startGame', { sessionId, instanceId: 'http-gm', requestId: randomUUID(),
        expectedSetupRevision: await setupRevision() }), `${engine}: start`);
      clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        void call(gm, 'refreshPresence', { sessionId, instanceId: 'http-gm' }).catch(() => undefined);
        void call(colonel, 'refreshPresence', { sessionId }).catch(() => undefined);
      }, 10_000);

      // The Colonel relays one note to its current fleet group; the server writes the facilitator-only record.
      const groupId = (await db.doc(`sessions/${sessionId}/players/${colonel.localId}`).get()).get('fleetGroupId');
      const relayId = randomUUID();
      const relay = ok(await call(colonel, 'relayPdfColonelNews', { sessionId, requestId: relayId, expectedGroupId: groupId,
        text: RELAY_TEXT, handToPress: false }), `${engine}: Colonel relay`);
      assert.equal(relay.status, 'committed', `${engine}: the relay commits.`);
      const stored = (await db.doc(`sessions/${sessionId}/pdfNewsRelayAudits/${relayId}`).get()).data();
      assert.equal(stored?.type, 'pdf-news-relay-audit', `${engine}: the server wrote the relay record.`);
      // #672: the record keeps the sending part's ships as they stood; the fleet has not split, so it is whole.
      const inPlay = (await db.doc(`sessions/${sessionId}`).get()).get('activeVesselIds');
      assert.deepEqual([...stored.partShipIds].sort(), [...inPlay].sort(), `${engine}: the record stores the part's ships.`);
      assert.equal(stored.wholeFleet, true, `${engine}: the record marks the unsplit part as the whole fleet.`);

      const page = facilitator.page;
      await page.goto(`${app.url}/#/gm`);
      // The start holds the cycle briefing until a facilitator clears it. The HTTP facilitator clears the
      // server's current hold (a disclosed shortcut); the briefing covers the console until it has cleared.
      await page.getByRole('region', { name: 'Cycle briefing clearance' }).waitFor({ timeout: 60_000 });
      const cycle = (await db.doc(`sessions/${sessionId}`).get()).get('currentTurn');
      const pausedAt = (await db.doc(`sessions/${sessionId}/turnInterstitials/${cycle}`).get()).get('pausedAt');
      ok(await call(gm, 'clearTurnAdvanceInterstitial', { sessionId, requestId: randomUUID(), expectedCycle: cycle,
        expectedPausedAt: pausedAt }), `${engine}: clear the cycle briefing`);
      await page.getByRole('region', { name: 'Cycle briefing clearance' }).waitFor({ state: 'detached', timeout: 60_000 });
      const record = page.getByRole('region', { name: 'P.D.F. news relay record' });
      await record.waitFor({ timeout: 60_000 });
      const listed = record.getByRole('list', { name: 'P.D.F. news relays' });
      // The module settles on either the listed relay or the unavailable status.
      await record.getByText(/relay record is unavailable/i).or(listed.getByText(RELAY_TEXT, { exact: false }))
        .first().waitFor({ timeout: 30_000 });
      evidence.engines[engine] = { moduleText: (await record.innerText()).replace(RELAY_TEXT, '<relay text>').slice(0, 300) };
      assert.equal(await record.getByText(/relay record is unavailable/i).count(), 0,
        `${engine}: the relay record does not read as unavailable.`);
      await listed.getByText(RELAY_TEXT, { exact: false }).waitFor({ timeout: 30_000 });
      assert.equal(await listed.getByRole('listitem').count(), 1, `${engine}: the one relay is listed.`);
      assert.match(await listed.getByRole('listitem').innerText(), /\/\/ Whole fleet \/\//,
        `${engine}: the relay names its part from the stored ships.`);

      const layout = [];
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await record.scrollIntoViewIfNeeded();
        const box = await record.boundingBox();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width, `${engine} ${viewport.name}: the record fits the width.`);
        assert.ok(overflow <= 0, `${engine} ${viewport.name}: no horizontal overflow (${overflow}px).`);
        // Nothing, such as the cycle briefing, sits over the listed relay.
        const relayItem = listed.getByRole('listitem').first();
        await relayItem.scrollIntoViewIfNeeded();
        // Scroll and measure in one step: modules above can still grow while the console settles.
        const covered = await relayItem.evaluate((item) => {
          item.scrollIntoView({ block: 'center' });
          const { x, y, width, height } = item.getBoundingClientRect();
          const top = document.elementFromPoint(x + width / 2, y + Math.min(height / 2, 12));
          return top && (item === top || item.contains(top)) ? null : (top?.outerHTML ?? 'nothing').slice(0, 160);
        });
        assert.equal(covered, null, `${engine} ${viewport.name}: the listed relay is not covered.`);
        layout.push({ viewport: viewport.name, record: box, overflow });
        await relayItem.evaluate((item) => item.scrollIntoView({ block: 'center' }));
        const path = join(directory, `relay-record-${engine}-${viewport.name}.png`);
        await page.screenshot({ path });
        evidence.screenshots.push(path);
        const module = join(directory, `relay-module-${engine}-${viewport.name}.png`);
        await record.screenshot({ path: module });
        evidence.screenshots.push(module);
      }
      const listenChannelNoise = (message) => engine === 'webkit' &&
        /\/google\.firestore\.v1\.Firestore\/Listen\/channel\?.* due to access control checks\.$/.test(message);
      const noise = facilitator.errors.filter(listenChannelNoise);
      assert.deepEqual(facilitator.errors.filter((message) => !listenChannelNoise(message)), [], `${engine}: no page errors.`);
      assert.ok(noise.length <= LISTEN_CHANNEL_NOISE_LIMIT,
        `${engine}: ${noise.length} recycled listen-channel reports exceed ${LISTEN_CHANNEL_NOISE_LIMIT}.`);
      evidence.engines[engine] = { ...evidence.engines[engine], relay: { groupId, status: relay.status, stored: true },
        layout, listed: 1, listenChannelNoise: noise };
      await facilitator.close();
      facilitator = undefined;
      await browser.close();
      browser = undefined;
    }
    evidence.result = 'passed';
  } catch (error) {
    evidence.result = 'failed';
    evidence.error = String(error?.stack ?? error);
    if (facilitator?.page) {
      const path = join(directory, 'failure.png');
      await facilitator.page.screenshot({ path }).then(() => evidence.screenshots.push(path)).catch(() => undefined);
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
    evidence.finishedAt = new Date().toISOString();
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    await facilitator?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await app?.stop().catch(() => undefined);
  }
  console.log(JSON.stringify({ result: evidence.result, engines: Object.keys(evidence.engines) }));
}
