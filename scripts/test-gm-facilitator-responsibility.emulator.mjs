#!/usr/bin/env node
// #672 native proof: facilitators record who covers which printed facilitator
// lane through `setFacilitatorResponsibility`, with the real Functions on a
// fresh Auth/Functions/Firestore emulator row, and the facilitator's own GM
// console shows the result.
//
// HTTP part: two facilitators (Bridge, then Tablet) share, hand off and drop a
// lane. Each call commits, its reply names the real instances, the stored
// receipts hold the same coverage, `listGmInstances` reads the lanes back, and
// an exact retry replays. A member who is not a facilitator is refused, and a
// facilitator's direct client write to its instance is denied by the rules.
//
// The HTTP part also checks (#672 review S1) that a GM holding neither lane
// cannot take one another live GM holds, and that once that holder leaves, a
// third GM picks the orphaned lane up.
//
// Browser part, in Chromium and in WebKit: a facilitator in the ordinary app
// (join, local emulator GM authorization, Join as GM) holds both lanes, shares
// main with an HTTP helper and then hands it off, with its own controls, and the
// helper leaves. The
// console then offers Pick up main facilitator, fitted at narrow phone, wide
// desktop and short landscape, and picking it up shows both lanes HELD.
// GM_RESPONSIBILITY_WEBKIT_EXECUTABLE overrides the WebKit build.
//
// #672 N10: the browser facilitator's page records every alert it shows from
// before it joins as GM to the end of the leg. The runner holds the GM
// console's first private amnesty read in flight while the helper joins and
// claims GM, so the reply arrives after the session authority moved. The run
// fails if that outdated read raises the fleet-service-unavailable notice or
// the amnesty panel's alert, if the console does not read the record again,
// or if anything covers Pick up. Disclosed: holding that one request is a
// runner-side delay; the request and its reply are otherwise unchanged.
//
// Disclosed shortcuts: the local GM access grant over HTTP for the HTTP
// facilitators (scripts/local-gm-access.mjs). The runner writes no game
// document; it reads stored records with the Admin SDK.
//
// Run: `npm run emulators:configure -- auto` (never row 6), then
// `node scripts/test-gm-facilitator-responsibility.emulator.mjs`. Evidence JSON
// and screenshots go to GM_RESPONSIBILITY_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-gm-facilitator-responsibility.emulator.mjs';
// Playwright's own WebKit build for this checkout's Playwright, unless GM_RESPONSIBILITY_WEBKIT_EXECUTABLE names another.
const LISTEN_CHANNEL_NOISE_LIMIT = 4;
// #672 N10: the false notices an outdated amnesty read raised while a second facilitator joined.
const OUTDATED_READ_ALERT = /fleet service is temporarily unavailable|authority changed before this private view arrived/i;
// Keeps every distinct alert text the page shows, with when it first appeared, in window.__dowAlerts.
const recordAlerts = () => {
  if (window.__dowAlerts) return;
  const seen = new Set();
  window.__dowAlerts = [];
  const scan = () => {
    for (const node of document.querySelectorAll('[role="alert"]')) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text && !seen.has(text)) {
        seen.add(text);
        window.__dowAlerts.push({ text, at: Math.round(performance.now()) });
      }
    }
  };
  new MutationObserver(scan).observe(document, { subtree: true, childList: true, characterData: true });
  scan();
};
const WEBKIT_EXECUTABLE = process.env.GM_RESPONSIBILITY_WEBKIT_EXECUTABLE ??
  join(homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');

if (await enterReconnectRow({ script, kind: 'gm-facilitator-responsibility' })) {
  // The browser facilitator authorizes through the app's own local emulator GM control.
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium, webkit } = await import('playwright');
  const { emulatorEnvironment, openReconnectMember, startEmulatorApp } = await import('./pc10-3-reconnect-harness.mjs');
  const { grantLocalGmAccess, localGmAccessConfiguration } = await import('./local-gm-access.mjs');
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const directory = process.env.GM_RESPONSIBILITY_EVIDENCE_DIR ?? join(tmpdir(), 'dow-gm-facilitator-responsibility');
  await mkdir(directory, { recursive: true });
  const evidence = { kind: 'gm-facilitator-responsibility-672', sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(), checks: {}, screenshots: [] };
  const check = (name, value) => { evidence.checks[name] = value; };

  const env = await emulatorEnvironment();
  const project = process.env.VITE_FIREBASE_PROJECT_ID;
  const config = localGmAccessConfiguration('serve', { ...env, VITE_LOCAL_GM_ACCESS: '1', VITE_FIREBASE_PROJECT_ID: project });
  assert.ok(config, 'Explicit demo project and isolated emulator ports required.');
  const require = createRequire(new URL('../functions/package.json', import.meta.url));
  const { getFirestore } = require('firebase-admin/firestore');
  const { initializeApp, getApps } = require('firebase-admin/app');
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
  const setupRevision = async (sessionId) => (await db.doc(`sessions/${sessionId}`).get()).get('setupRevision') ?? 0;

  let browser;
  let facilitator;
  try {
    app = await startEmulatorApp();

    // HTTP part: Bridge creates and claims first, Tablet joins and claims second.
    const bridge = await actor();
    const tablet = await actor();
    const player = await actor();
    const created = ok(await call(bridge, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2,
      name: '#672 facilitator responsibility' }), 'create');
    const sessionId = created.session.id;
    await grant(bridge);
    ok(await call(bridge, 'claimGmInstance', { sessionId, instanceId: 'bridge', name: 'Bridge', deviceLabel: '#672 HTTP proof' }), 'Bridge claim');
    await grant(tablet);
    ok(await call(tablet, 'joinSession', { joinCode: created.session.joinCode, displayName: 'Tablet' }), 'Tablet join');
    ok(await call(tablet, 'claimGmInstance', { sessionId, instanceId: 'tablet', name: 'Tablet', deviceLabel: '#672 HTTP proof' }), 'Tablet claim');
    ok(await call(player, 'joinSession', { joinCode: created.session.joinCode, displayName: 'Member' }), 'member join');

    const refused = await call(player, 'setFacilitatorResponsibility', { sessionId, instanceId: 'bridge', requestId: randomUUID(),
      expectedSetupRevision: await setupRevision(sessionId), responsibility: 'main', mode: 'share', targetInstanceId: 'tablet' });
    assert.equal(refused.error?.status, 'PERMISSION_DENIED', 'A member who is not a facilitator is refused.');
    check('nonFacilitatorRefused', refused.error.status);

    const steps = [
      ['share main with Tablet', { responsibility: 'main', mode: 'share' },
        { main: ['bridge', 'tablet'], assistant: ['bridge'] }, { bridge: ['main', 'assistant'], tablet: ['main'] }],
      ['hand off assistant to Tablet', { responsibility: 'assistant', mode: 'handoff' },
        { main: ['bridge', 'tablet'], assistant: ['tablet'] }, { bridge: ['main'], tablet: ['main', 'assistant'] }],
      ['drop main from Bridge', { responsibility: 'main', mode: 'drop' },
        { main: ['tablet'], assistant: ['tablet'] }, { bridge: [], tablet: ['main', 'assistant'] }],
    ];
    evidence.steps = [];
    for (const [label, change, coverage, lanes] of steps) {
      const requestId = randomUUID();
      const expectedSetupRevision = await setupRevision(sessionId);
      const command = { sessionId, instanceId: 'bridge', targetInstanceId: 'tablet', requestId, expectedSetupRevision, ...change };
      const reply = ok(await call(bridge, 'setFacilitatorResponsibility', command), label);
      assert.equal(reply.status, 'committed', `${label}: committed`);
      assert.equal(reply.setupRevision, expectedSetupRevision + 1, `${label}: setup revision`);
      assert.deepEqual(reply.coverage, coverage, `${label}: reply coverage`);
      const receipt = (await db.doc(`sessions/${sessionId}/commandReceipts/${requestId}`).get()).data();
      assert.deepEqual(receipt?.result?.coverage, coverage, `${label}: stored receipt coverage`);
      const legacy = (await db.doc(`sessions/${sessionId}/gmResponsibilityRequests/${requestId}`).get()).data();
      assert.deepEqual(legacy?.reply?.coverage, coverage, `${label}: stored responsibility receipt coverage`);
      const listed = ok(await call(tablet, 'listGmInstances', { sessionId }), `${label}: list`);
      // The manifest omits an instance's lanes when it holds none.
      const readBack = Object.fromEntries(listed.instances.map((instance) => [instance.id, instance.responsibilities ?? []]));
      assert.deepEqual(readBack, lanes, `${label}: lanes read back`);
      for (const [instanceId, held] of Object.entries(lanes)) {
        const stored = (await db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`).get()).get('responsibilities');
        assert.deepEqual(stored, held, `${label}: ${instanceId} lanes stored`);
      }
      const replay = ok(await call(bridge, 'setFacilitatorResponsibility', command), `${label}: replay`);
      assert.equal(replay.status, 'replayed', `${label}: exact retry replays`);
      assert.deepEqual(replay.coverage, coverage, `${label}: replay coverage`);
      evidence.steps.push({ label, setupRevision: reply.setupRevision, coverage: reply.coverage, readBack, replay: replay.status });
    }

    const clientWrite = await fetch(`http://127.0.0.1:${config.firestorePort}/v1/projects/${project}/databases/(default)/documents/sessions/${sessionId}/gmInstances/bridge?updateMask.fieldPaths=responsibilities`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.idToken}` },
      body: JSON.stringify({ fields: { responsibilities: { arrayValue: { values: [{ stringValue: 'main' }, { stringValue: 'assistant' }] } } } }),
    });
    assert.equal(clientWrite.status, 403, 'A facilitator cannot write its lanes directly.');
    check('clientLaneWriteDenied', clientWrite.status);

    // #672 review S1: Tablet now holds both lanes, so Bridge, which holds neither, cannot take one.
    const revisionBeforeTakeover = await setupRevision(sessionId);
    const takeover = await call(bridge, 'setFacilitatorResponsibility', { sessionId, instanceId: 'bridge',
      targetInstanceId: 'bridge', requestId: randomUUID(), expectedSetupRevision: revisionBeforeTakeover,
      responsibility: 'main', mode: 'handoff' });
    assert.equal(takeover.error?.status, 'PERMISSION_DENIED', 'A GM cannot take a lane another live GM holds.');
    assert.equal(await setupRevision(sessionId), revisionBeforeTakeover, 'The refused takeover writes nothing.');
    assert.deepEqual((await db.doc(`sessions/${sessionId}/gmInstances/tablet`).get()).get('responsibilities'),
      ['main', 'assistant'], 'The holder keeps its lanes.');
    check('takeoverRefused', takeover.error.status);

    // #672 review S1 and S3: once Tablet leaves, its lanes have no live holder, so Wing may pick one up.
    const wing = await actor();
    await grant(wing);
    ok(await call(wing, 'joinSession', { joinCode: created.session.joinCode, displayName: 'Wing' }), 'Wing join');
    ok(await call(wing, 'claimGmInstance', { sessionId, instanceId: 'wing', name: 'Wing', deviceLabel: '#672 HTTP proof' }), 'Wing claim');
    ok(await call(tablet, 'releaseGmInstance', { sessionId, instanceId: 'tablet', targetInstanceId: 'tablet' }), 'Tablet release');
    const pickup = ok(await call(wing, 'setFacilitatorResponsibility', { sessionId, instanceId: 'wing',
      targetInstanceId: 'wing', requestId: randomUUID(), expectedSetupRevision: await setupRevision(sessionId),
      responsibility: 'main', mode: 'share' }), 'Wing picks up the orphaned main lane');
    assert.equal(pickup.status, 'committed');
    assert.deepEqual(pickup.coverage, { main: ['wing'], assistant: [] }, 'Only Wing covers main; assistant stays open.');
    check('orphanPickedUpOverHttp', pickup.coverage);

    // Browser part, per engine (#672 review S3): the app's own facilitator holds both lanes, hands main to an
    // HTTP helper with its own control, and the helper leaves. Main then has no live holder, and the
    // facilitator's console offers to pick it up.
    const engines = [['chromium', () => chromium.launch({ headless: true })],
      ['webkit', () => webkit.launch({ headless: true, executablePath: WEBKIT_EXECUTABLE })]];
    const viewports = [{ name: 'narrow-phone', width: 320, height: 740 }, { name: 'desktop', width: 1440, height: 900 },
      { name: 'short-landscape', width: 844, height: 390 }];
    evidence.engines = {};
    for (const [engine, launch] of engines) {
      browser = await launch();
      const owner = await actor();
      const uiCreated = ok(await call(owner, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2,
        name: `#672 facilitator responsibility UI ${engine}` }), `${engine}: UI session create`);
      const uiSessionId = uiCreated.session.id;
      facilitator = await openReconnectMember(browser, { uiUrl: app.url, label: `${engine} facilitator` });
      await facilitator.join(uiCreated.session.joinCode);
      await facilitator.page.goto(`${app.url}/#/console`);
      await facilitator.page.addInitScript(recordAlerts);
      await facilitator.page.evaluate(recordAlerts);
      // #672 N10: hold the console's first amnesty read until the helper has joined and claimed GM.
      let amnestyReads = 0;
      let releaseAmnestyRead;
      const amnestyReadReleased = new Promise((resolve) => { releaseAmnestyRead = resolve; });
      let amnestyReadHeld;
      const amnestyReadInFlight = new Promise((resolve) => { amnestyReadHeld = resolve; });
      await facilitator.page.route('**/getWolfAmnestyView', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        amnestyReads += 1;
        if (amnestyReads === 1) {
          amnestyReadHeld();
          await amnestyReadReleased;
        }
        return route.continue();
      });
      await facilitator.page.getByRole('button', { name: /settings/i }).first().click();
      await facilitator.page.getByRole('button', { name: 'Authorize local emulator GM' }).click();
      await facilitator.page.getByText('GM access remains authorized on this device', { exact: false }).waitFor();
      await facilitator.page.keyboard.press('Escape');
      await facilitator.page.getByRole('link', { name: 'GM join' }).click();
      await facilitator.page.locator('#gm-instance-name').fill('Browser facilitator');
      await facilitator.page.getByRole('button', { name: 'Join as GM' }).click();
      await facilitator.until('browser facilitator joined', (s) => s.role === 'gm' && s.connection === 'live');
      const page = facilitator.page;
      await page.goto(`${app.url}/#/gm`);
      await Promise.race([amnestyReadInFlight, new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${engine}: the GM console never read the amnesty record.`)), 60_000))]);
      const helper = await actor();
      await grant(helper);
      ok(await call(helper, 'joinSession', { joinCode: uiCreated.session.joinCode, displayName: 'Helper' }), `${engine}: helper join`);
      ok(await call(helper, 'claimGmInstance', { sessionId: uiSessionId, instanceId: 'helper', name: 'Helper',
        deviceLabel: '#672 HTTP proof' }), `${engine}: helper claim`);

      const instances = page.getByRole('region', { name: 'GM instances' });
      const helperBoard = instances.getByLabel('Helper facilitator responsibilities');
      const ownBoard = instances.getByLabel('Browser facilitator facilitator responsibilities');
      await helperBoard.getByText('MAIN FACILITATOR // AVAILABLE').waitFor({ timeout: 60_000 });
      releaseAmnestyRead();
      // The console reads the record again (or the panel settles) once the outdated reply is set aside.
      await page.getByRole('region', { name: 'Facilitator amnesty ruling' })
        .getByText('No current amnesty offer needs a ruling.').waitFor({ timeout: 30_000 });
      // The panel's re-read budget is 750 ms; give the notice and any re-read time to appear.
      await page.waitForTimeout(1_500);
      const joinAlerts = await page.evaluate(() => window.__dowAlerts ?? null);
      assert.deepEqual((joinAlerts ?? []).filter((alert) => OUTDATED_READ_ALERT.test(alert.text)), [],
        `${engine}: the helper joining during the amnesty read raises no outdated-read notice.`);
      assert.ok(amnestyReads >= 2, `${engine}: the console read the amnesty record again (${amnestyReads} reads).`);
      evidence.amnestyReads = { ...(evidence.amnestyReads ?? {}), [engine]: amnestyReads };
      await ownBoard.getByText('MAIN FACILITATOR // HELD').waitFor();
      // Share in the real shell first (restored after #672's lane review S3), then hand off.
      const share = instances.getByRole('button', { name: 'Share main facilitator', exact: true });
      await share.focus();
      await page.keyboard.press('Enter');
      await helperBoard.getByText('MAIN FACILITATOR // HELD').waitFor({ timeout: 30_000 });
      await ownBoard.getByText('MAIN FACILITATOR // HELD').waitFor();
      assert.deepEqual((await db.doc(`sessions/${uiSessionId}/gmInstances/helper`).get()).get('responsibilities'), ['main'],
        `${engine}: the shared lane is stored on the helper instance.`);
      const handOff = instances.getByRole('button', { name: 'Hand off main facilitator', exact: true });
      await handOff.focus();
      await page.keyboard.press('Enter');
      await helperBoard.getByText('MAIN FACILITATOR // HELD').waitFor({ timeout: 30_000 });
      await ownBoard.getByText('MAIN FACILITATOR // AVAILABLE').waitFor();
      assert.deepEqual((await db.doc(`sessions/${uiSessionId}/gmInstances/helper`).get()).get('responsibilities'), ['main'],
        `${engine}: the handed-off lane is stored on the helper instance.`);

      ok(await call(helper, 'releaseGmInstance', { sessionId: uiSessionId, instanceId: 'helper', targetInstanceId: 'helper' }),
        `${engine}: helper leaves`);
      await helperBoard.waitFor({ state: 'detached', timeout: 60_000 });
      await ownBoard.getByText('MAIN FACILITATOR // AVAILABLE').waitFor();
      const pickUp = instances.getByRole('button', { name: 'Pick up main facilitator', exact: true });
      await pickUp.waitFor({ timeout: 15_000 });
      const layout = [];
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await pickUp.scrollIntoViewIfNeeded();
        const box = await pickUp.boundingBox();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width, `${engine} ${viewport.name}: the control fits the width.`);
        assert.ok(overflow <= 0, `${engine} ${viewport.name}: no horizontal overflow (${overflow}px).`);
        // #672 N10: nothing, such as a notice, sits over the control's centre.
        const covered = await pickUp.evaluate((control) => {
          const { x, y, width, height } = control.getBoundingClientRect();
          const top = document.elementFromPoint(x + width / 2, y + height / 2);
          return top && (control === top || control.contains(top)) ? null : (top?.outerHTML ?? 'nothing').slice(0, 160);
        });
        assert.equal(covered, null, `${engine} ${viewport.name}: Pick up is not covered.`);
        layout.push({ viewport: viewport.name, control: box, overflow });
        const path = join(directory, `orphan-${engine}-${viewport.name}.png`);
        await instances.screenshot({ path });
        evidence.screenshots.push(path);
        const shell = join(directory, `orphan-shell-${engine}-${viewport.name}.png`);
        await page.screenshot({ path: shell });
        evidence.screenshots.push(shell);
      }
      const revisionBefore = (await db.doc(`sessions/${uiSessionId}`).get()).get('setupRevision') ?? 0;
      await pickUp.focus();
      await page.keyboard.press('Enter');
      await ownBoard.getByText('MAIN FACILITATOR // HELD').waitFor({ timeout: 30_000 });
      await ownBoard.getByText('ASSISTANT FACILITATOR // HELD').waitFor();
      await pickUp.waitFor({ state: 'detached' });
      const instanceDocs = (await db.collection(`sessions/${uiSessionId}/gmInstances`).get()).docs
        .filter((doc) => doc.id !== 'helper');
      assert.equal(instanceDocs.length, 1, `${engine}: one browser instance remains.`);
      assert.deepEqual([...instanceDocs[0].get('responsibilities')].sort(), ['assistant', 'main'],
        `${engine}: the sole facilitator now holds both lanes.`);
      assert.equal((await db.doc(`sessions/${uiSessionId}`).get()).get('setupRevision'), revisionBefore + 1);
      const responses = facilitator.callableResponses.filter((entry) => entry.name === 'setFacilitatorResponsibility');
      assert.deepEqual(responses.map((entry) => entry.httpStatus), [200, 200, 200], `${engine}: share, hand-off and pickup answered without error.`);
      assert.equal(await page.getByRole('alert').filter({ hasText: /responsibilit|lane|internal/i }).count(), 0,
        `${engine}: no responsibility alert.`);
      const alerts = await page.evaluate(() => window.__dowAlerts ?? null);
      assert.ok(Array.isArray(alerts), `${engine}: the alert recorder ran.`);
      evidence.alerts = { ...(evidence.alerts ?? {}), [engine]: alerts };
      assert.deepEqual(alerts.filter((alert) => OUTDATED_READ_ALERT.test(alert.text)), [],
        `${engine}: a second facilitator joining raises no outdated-read notice.`);
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await ownBoard.scrollIntoViewIfNeeded();
        const path = join(directory, `picked-up-${engine}-${viewport.name}.png`);
        await instances.screenshot({ path });
        evidence.screenshots.push(path);
      }
      // WebKit reports a recycled Firestore listen long-poll to the emulator's other port as a page error.
      // That is transport noise, kept in the evidence; any other page error fails the run.
      const listenChannelNoise = (message) => engine === 'webkit' &&
        /\/google\.firestore\.v1\.Firestore\/Listen\/channel\?.* due to access control checks\.$/.test(message);
      // Every run so far saw two; a burst would mean the console is churning its listeners.
      const noise = facilitator.errors.filter(listenChannelNoise);
      evidence.listenChannelNoiseMessages = [...(evidence.listenChannelNoiseMessages ?? []), ...noise];
      assert.deepEqual(facilitator.errors.filter((message) => !listenChannelNoise(message)), [], `${engine}: no page errors.`);
      assert.ok(noise.length <= LISTEN_CHANNEL_NOISE_LIMIT,
        `${engine}: ${noise.length} recycled listen-channel reports exceed ${LISTEN_CHANNEL_NOISE_LIMIT}.`);
      evidence.engines[engine] = { layout, httpStatuses: responses.map((entry) => entry.httpStatus),
        listenChannelNoise: noise.length };
      await facilitator.close();
      facilitator = undefined;
      await browser.close();
      browser = undefined;
    }
    evidence.result = 'passed';
  } catch (error) {
    evidence.result = 'failed';
    evidence.error = String(error?.stack ?? error);
    throw error;
  } finally {
    evidence.finishedAt = new Date().toISOString();
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    await facilitator?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await app?.stop().catch(() => undefined);
  }
  console.log(JSON.stringify({ result: evidence.result, checks: evidence.checks, steps: evidence.steps?.length }));
}
