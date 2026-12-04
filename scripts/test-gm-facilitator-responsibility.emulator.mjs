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
// Browser part: a facilitator in the ordinary app (join, local emulator GM
// authorization, Join as GM) holds both lanes, clicks Share main facilitator,
// and its GM console shows the other facilitator's MAIN lane as HELD.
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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterReconnectRow, repository } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-gm-facilitator-responsibility.emulator.mjs';

if (await enterReconnectRow({ script, kind: 'gm-facilitator-responsibility' })) {
  // The browser facilitator authorizes through the app's own local emulator GM control.
  process.env.VITE_LOCAL_GM_ACCESS = '1';
  const { chromium } = await import('playwright');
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

    // Browser part: the app's own facilitator holds both lanes and shares main with an HTTP facilitator.
    const owner = await actor();
    const second = ok(await call(owner, 'createSession', { requestId: randomUUID(), joinCodeVersion: 2,
      name: '#672 facilitator responsibility UI' }), 'UI session create');
    const uiSessionId = second.session.id;
    browser = await chromium.launch({ headless: true });
    facilitator = await openReconnectMember(browser, { uiUrl: app.url, label: 'facilitator' });
    await facilitator.join(second.session.joinCode);
    await facilitator.page.goto(`${app.url}/#/console`);
    await facilitator.page.getByRole('button', { name: /settings/i }).first().click();
    await facilitator.page.getByRole('button', { name: 'Authorize local emulator GM' }).click();
    await facilitator.page.getByText('GM access remains authorized on this device', { exact: false }).waitFor();
    await facilitator.page.keyboard.press('Escape');
    await facilitator.page.getByRole('link', { name: 'GM join' }).click();
    await facilitator.page.locator('#gm-instance-name').fill('Browser facilitator');
    await facilitator.page.getByRole('button', { name: 'Join as GM' }).click();
    await facilitator.until('browser facilitator joined', (s) => s.role === 'gm' && s.connection === 'live');
    const helper = await actor();
    await grant(helper);
    ok(await call(helper, 'joinSession', { joinCode: second.session.joinCode, displayName: 'Helper' }), 'helper join');
    ok(await call(helper, 'claimGmInstance', { sessionId: uiSessionId, instanceId: 'helper', name: 'Helper',
      deviceLabel: '#672 HTTP proof' }), 'helper claim');

    const page = facilitator.page;
    await page.goto(`${app.url}/#/gm`);
    const instances = page.getByRole('region', { name: 'GM instances' });
    const helperBoard = instances.getByLabel('Helper facilitator responsibilities');
    const ownBoard = instances.getByLabel('Browser facilitator facilitator responsibilities');
    await helperBoard.getByText('MAIN FACILITATOR // AVAILABLE').waitFor({ timeout: 60_000 });
    await ownBoard.getByText('MAIN FACILITATOR // HELD').waitFor();
    const before = (await db.doc(`sessions/${uiSessionId}`).get()).get('setupRevision') ?? 0;
    const share = instances.getByRole('button', { name: 'Share main facilitator', exact: true });
    await share.focus();
    await page.keyboard.press('Enter');
    await helperBoard.getByText('MAIN FACILITATOR // HELD').waitFor({ timeout: 30_000 });
    await ownBoard.getByText('MAIN FACILITATOR // HELD').waitFor();
    await helperBoard.getByText('ASSISTANT FACILITATOR // AVAILABLE').waitFor();
    const helperLanes = (await db.doc(`sessions/${uiSessionId}/gmInstances/helper`).get()).get('responsibilities');
    assert.deepEqual(helperLanes, ['main'], 'The shared lane is stored on the helper instance.');
    assert.equal((await db.doc(`sessions/${uiSessionId}`).get()).get('setupRevision'), before + 1);
    const shareResponse = facilitator.callableResponses.filter((entry) => entry.name === 'setFacilitatorResponsibility');
    assert.deepEqual(shareResponse.map((entry) => entry.httpStatus), [200], 'The browser call answered once, without error.');
    assert.equal(await page.getByRole('alert').filter({ hasText: /responsibilit|lane|internal/i }).count(), 0);
    check('browserShareShown', { helperLanes, httpStatuses: shareResponse.map((entry) => entry.httpStatus) });

    for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 },
      { name: 'short-landscape', width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await instances.scrollIntoViewIfNeeded();
      const path = join(directory, `gm-instances-${viewport.name}.png`);
      await instances.screenshot({ path });
      evidence.screenshots.push(path);
    }
    assert.deepEqual(facilitator.errors, [], 'No page errors.');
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
