#!/usr/bin/env node
// PC10.6 V1 #116: the Ancient Jump Ring from discovery to the entitled debrief
// in one ordinary authenticated local emulator game.
//
// Evidence class: normal authenticated local emulator gameplay with real
// browsers. The Shepherd Scientist and Shepherd Engineer join through the
// ordinary UI in their own browser contexts and take every Ring repair,
// contribution and passage choice through the mounted candidate panel. The GM
// and the other printed crew are authenticated HTTP actors on the production
// callables (the PC07 local helper). The GM moves Shepherd to the Ring with the
// ordinary facilitator movement, so the discovery is the server's own arrival
// record, and chooses far-side sabotage through executeCandidateAction.
//
// Prepared inputs (labelled, Admin writes, nothing else): the disposable Team
// Phase deadline (as in the PC10.3 proofs), and Endeavour research at four
// crosses on five tracks, because research crosses advance at most once per
// cycle and a fresh game cannot reach them in one Coordination Phase.
//
// Run: `npm run emulators:configure -- auto`, then
//      `node scripts/test-pc10-6-ring-v1.emulator.mjs`.
// Evidence JSON and screenshots go to PC10_6_RING_V1_EVIDENCE_DIR (default: OS temp dir).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const script = 'node scripts/test-pc10-6-ring-v1.emulator.mjs';
if (await enterReconnectRow({ script, kind: 'pc10-6-ring-v1' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const require = createRequire(join(repository, 'functions/package.json'));
  const { organiserSitesForChart } = require('../functions/lib/starChartLookup.js');
  const RING = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')[0];
  const TRACKS = ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'];
  const evidenceDirectory = process.env.PC10_6_RING_V1_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-6-ring-v1');
  const evidence = { kind: 'normal-authenticated-local-emulator-browser-gameplay',
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim(),
    worktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: repository, encoding: 'utf8' }).trim() === '',
    productionGameplay: false,
    preparedInputs: ['disposable Team Phase deadline', 'Endeavour research: five tracks at four crosses'],
    cohort: { browsers: ['shepherd-scientist', 'shepherd-engineer'], httpActors: 'GM plus the other printed crew' },
    steps: [], checks: {} };
  let app, browser, f, scientist, engineer;
  const record = (step, details = {}) => { evidence.steps.push({ step, at: new Date().toISOString(), ...details }); };
  const live = s => s.connection === 'live' && s.freshness === 'server';
  const gmCall = async (name, data) => f.ok(await f.call(f.gm, name, { sessionId: f.sessionId, instanceId: f.instanceId, ...data }), name);
  const panel = member => member.page.getByRole('region', { name: 'Candidate preparation and actions' });
  const ringArticle = member => panel(member).locator('article').filter({ has: member.page.getByRole('heading', { name: 'Ancient Jump Ring' }) });
  // #590: the live discovery reaches the already open page; there is no reload step.
  const showRing = async member => {
    await ringArticle(member).waitFor({ timeout: 60_000 });
    (evidence.checks.ringPanelShownWithoutReload ??= []).push(member.label);
  };
  // A crew member acts on the server's current candidate revision, as a player reads it on screen.
  // #602: every committed candidate action moves the session header, so the open panel re-reads
  // by itself. There is no Refresh fallback: a panel that does not catch up fails the run.
  const awaitCurrentRevision = async member => {
    const revision = (await f.db.doc(`sessions/${f.sessionId}/serverState/candidates`).get()).get('revision');
    const started = Date.now();
    await panel(member).getByText(`candidate revision ${revision}`, { exact: false }).waitFor({ timeout: 45_000 });
    (evidence.checks.panelShownCurrentRevisionWithoutRefresh ??= [])
      .push({ actor: member.label, revision, waitedMs: Date.now() - started });
  };
  const choose = async (member, label, act, expected) => {
    const status = panel(member).getByRole('status');
    await act();
    await status.filter({ hasText: expected }).waitFor({ timeout: 60_000 });
    const text = (await status.textContent()).trim();
    record(label, { actor: member.label, status: text });
    await member.page.screenshot({ path: join(evidenceDirectory, `${label}.png`), fullPage: true });
    return text;
  };

  describe('PC10.6 V1 Ring end-to-debrief on one ordinary authenticated session', () => {
    before(async () => {
      await mkdir(evidenceDirectory, { recursive: true });
      app = await startEmulatorApp();
      browser = await chromium.launch({ headless: true, ...(process.env.PC10_6_BROWSER_CHANNEL === 'chrome' ? { channel: 'chrome' } : {}) });
      scientist = await openReconnectMember(browser, { uiUrl: app.url, label: 'shepherd-scientist' });
      engineer = await openReconnectMember(browser, { uiUrl: app.url, label: 'shepherd-engineer' });
      f = await createPc07AuthenticatedSession('PC10.6 V1 Ring proof', 9, { keepAlive: true, serializeFixtureCalls: true,
        joinBrowserPlayers: { 'shepherd-scientist': scientist.join, 'shepherd-engineer': engineer.join } });
      evidence.sessionId = f.sessionId; evidence.roster = f.roles;
      record('session', { roster: f.roles });
      for (const member of [scientist, engineer]) {
        await member.page.goto(`${app.url}/#/console`);
        await member.until('live member after ordinary join and casting', s => live(s) && s.sessionId === f.sessionId);
      }
    });

    after(async () => {
      try {
        for (const member of [scientist, engineer]) {
          await member?.page.screenshot({ path: join(evidenceDirectory, `final-${member.label}.png`), fullPage: true }).catch(() => {});
        }
        evidence.browserErrors = { scientist: scientist?.errors, engineer: engineer?.errors };
        evidence.callableErrors = { scientist: scientist?.callableResponses.filter(r => r.error),
          engineer: engineer?.callableResponses.filter(r => r.error) };
        evidence.heartbeatFailures = f?.heartbeatFailures;
        evidence.completedAt = new Date().toISOString();
        await writeFile(join(evidenceDirectory, 'pc10-6-ring-v1.json'), `${JSON.stringify(evidence, null, 2)}\n`);
      } finally {
        // 0.6.4 (#530): every cleanup step is bounded; a stalled or lost one is CLEANUP_INCOMPLETE, exit 1.
        await settleCleanup([
          { name: 'browser close', timeoutMs: 30_000, run: () => browser?.close() },
          { name: 'session cleanup', timeoutMs: 120_000, run: () => f?.cleanup() },
          { name: 'firestore terminate', timeoutMs: 30_000, run: () => f?.db.terminate() },
          { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
        ]);
      }
    });

    it('V1 #116: Ring discovery, repair, fuel, passage and the far-side sabotage reach the displayed debrief', async () => {
      // Prepared inputs, then the ordinary Coordination opening (movement is a Coordination action).
      await f.db.doc(`sessions/${f.sessionId}/serverState/endeavourResearch`).set(Object.fromEntries(TRACKS.map(track => [track, 4])));
      await f.session.update(endedTeamPhaseClock((await f.session.get()).data(), { openAirspaceMs: 900_000 }));
      f.ok(await f.call(f.byRole('wing-commander'), 'beginOpenAirspacePhase', { sessionId: f.sessionId, expectedTurn: 1 }), 'beginOpenAirspacePhase');
      record('beginOpenAirspacePhase');
      // Facilitator movement to the Ring: the server records Shepherd's own arrival discovery.
      const instance = (await f.db.doc(`sessions/${f.sessionId}/gmInstances/${f.instanceId}`).get()).data();
      const claimedAt = instance.claimedAt?.toDate ? instance.claimedAt.toDate().toISOString() : new Date(instance.claimedAt).toISOString();
      await gmCall('setGmShipConsoleWriteGrant', { shipId: 'shepherd', enabled: true, claimedAt });
      const revision = (await f.session.get()).get(`vesselActionRevisions.shepherd`) ?? 0;
      const moved = await gmCall('moveShipToLocation', { shipId: 'shepherd', destination: RING, requestId: randomUUID(), expectedRevision: revision });
      assert.notEqual(moved?.status, 'stale', 'The facilitator move uses the current vessel revision.');
      record('moveShipToLocation', { shipId: 'shepherd', status: moved?.status ?? 'committed' });
      const history = (await f.db.doc(`sessions/${f.sessionId}/serverState/navigation`).get()).get('systemHistory');
      assert.equal(history?.shepherd?.[RING]?.candidateDiscovery?.code, 'N', 'The arrival records the Ring discovery.');
      evidence.checks.arrivalDiscovery = history.shepherd[RING].candidateDiscovery.source;

      const start = (await f.session.get()).data();
      evidence.checks.shepherdBefore = { fuel: start.shipResources.shepherd.fuel, materials: start.shipResources.shepherd.materials };
      // The GM's ordinary one-step ship counter brings Shepherd's stores to the ten Ring materials.
      for (let materials = start.shipResources.shepherd.materials; materials < 10; materials += 1) {
        const adjusted = await gmCall('adjustShipResource', { shipId: 'shepherd', resourceId: 'materials', delta: 1,
          requestId: randomUUID(), expectedRevision: (await f.session.get()).get('vesselActionRevisions.shepherd') ?? 0 });
        assert.notEqual(adjusted?.status, 'stale');
      }
      // Passage costs five fuel; the same ordinary counter tops Shepherd up to five.
      for (let fuel = start.shipResources.shepherd.fuel; fuel < 5; fuel += 1) {
        const adjusted = await gmCall('adjustShipResource', { shipId: 'shepherd', resourceId: 'fuel', delta: 1,
          requestId: randomUUID(), expectedRevision: (await f.session.get()).get('vesselActionRevisions.shepherd') ?? 0 });
        assert.notEqual(adjusted?.status, 'stale');
      }
      evidence.checks.shepherdPrepared = { ...(await f.session.get()).get('shipResources.shepherd') };
      record('adjustShipResource', { shipId: 'shepherd', resourceId: 'fuel', steps: Math.max(0, 5 - start.shipResources.shepherd.fuel) });
      record('adjustShipResource', { shipId: 'shepherd', resourceId: 'materials',
        steps: Math.max(0, 10 - start.shipResources.shepherd.materials) });

      // The Scientist's mounted panel shows the Ring with its three missing prerequisites.
      const scientistUid = (await scientist.observe()).uid;
      const projected = (await f.db.doc(`sessions/${f.sessionId}/playerDiscoveries/${scientistUid}`).get()).data();
      evidence.checks.scientistProjection = { candidateReveals: projected?.candidateReveals ?? null, groupId: projected?.groupId ?? null };
      const storeReveals = async () => scientist.page.evaluate(async () => {
        const { useSessionStore } = await import('/src/store/useSessionStore.ts');
        const s = useSessionStore.getState();
        return { reveals: s.session?.currentGroupCandidateReveals ?? null, hash: window.location.hash,
          discoveryGroupId: s.session?.playerDiscovery?.groupId ?? null,
          discoveryKeys: Object.keys(s.session?.playerDiscovery ?? {}), connection: s.connection, freshness: s.sessionSnapshotFreshness };
      });
      evidence.checks.scientistStoreBeforeWait = await storeReveals();
      const ring = ringArticle(scientist);
      await showRing(scientist);
      await ring.getByText('Contribute 10 materials.').waitFor({ timeout: 60_000 });
      await scientist.page.screenshot({ path: join(evidenceDirectory, 'ring-discovered.png'), fullPage: true });

      await choose(scientist, 'contribute-materials', async () => {
        await ring.getByLabel('Materials to contribute').fill('10');
        await ring.getByRole('button', { name: 'Contribute Ring materials' }).click();
      }, '10/10 Ring materials committed.');

      // #602: the Engineer's panel is already open on the materials revision before the research commits.
      await showRing(engineer);
      await awaitCurrentRevision(engineer);
      await choose(scientist, 'contribute-research', async () => {
        const research = ringArticle(scientist);
        await research.getByRole('group').first().waitFor();
        for (const box of await research.getByRole('checkbox').all()) await box.check();
        await research.getByRole('button', { name: 'Commit chosen research' }).click();
      }, '5/5 distinct Ring research tracks committed.');

      await awaitCurrentRevision(engineer);
      const engineerRing = ringArticle(engineer);
      await engineerRing.getByRole('button', { name: 'Commit Engineering Shuttle' }).waitFor({ timeout: 60_000 });
      await choose(engineer, 'commit-engineering-shuttle', async () => {
        await engineerRing.getByLabel('Engineering Shuttle').selectOption('black-sheep');
        await engineerRing.getByRole('button', { name: 'Commit Engineering Shuttle' }).click();
      }, 'Ancient Jump Ring repaired');

      await awaitCurrentRevision(scientist);
      const cross = ringArticle(scientist).getByRole('button', { name: 'Cross Ring // Shepherd // five fuel' });
      await cross.waitFor({ timeout: 60_000 });
      await choose(scientist, 'ring-passage', async () => { await cross.click(); }, 'Five fuel spent');
      const crossed = (await f.session.get()).data();
      evidence.checks.shepherdAfter = { fuel: crossed.shipResources.shepherd.fuel, materials: crossed.shipResources.shepherd.materials,
        outcome: crossed.candidateVesselOutcomes?.shepherd?.outcome };
      assert.equal(crossed.shipResources.shepherd.fuel, evidence.checks.shepherdPrepared.fuel - 5);
      assert.equal(crossed.phase, 'active');

      // The GM's explicit far-side sabotage settles the only fleet group and commits the ending.
      const candidates = (await f.db.doc(`sessions/${f.sessionId}/serverState/candidates`).get()).data();
      const sabotage = await gmCall('executeCandidateAction', { requestId: randomUUID(), expectedRevision: candidates.revision,
        expectedGroupId: crossed.shipFleetGroupIds?.shepherd ?? 'fleet-1', code: 'N', coordinate: RING, action: 'sabotage-ring' });
      record('sabotage-ring', { actor: 'gm', status: sabotage.status, summary: sabotage.summary });
      const ended = (await f.session.get()).data();
      assert.equal(ended.phase, 'debrief');
      assert.equal(ended.gameOutcome?.cause, 'candidate-complete');
      evidence.checks.ending = { phase: ended.phase, result: ended.debriefSnapshot?.result, cause: ended.debriefSnapshot?.cause,
        path: ended.debriefSnapshot?.candidate?.groups?.[0]?.path?.map(step => step.action) };
      // #592: only the crossed ship's people reach New Eden; the ships left behind count as lost.
      const ledger = ended.debriefSnapshot?.survivorOutcome;
      evidence.checks.survivorLedger = ledger;
      assert.deepEqual(ledger?.survivingShipIds, ['shepherd']);
      assert.equal(ledger?.survivingShipPopulation, ended.shipSurvivors?.shepherd ?? ledger?.survivingShipPopulation);
      assert.equal(ledger?.lostOrDestroyedShipIds?.length, 4);
      assert.equal(ledger?.lostPopulation, ledger.fleetShipPopulation - ledger.survivingShipPopulation);

      // Both crew browsers display the committed ending and their entitled debrief.
      for (const member of [scientist, engineer]) {
        const dialog = member.page.getByRole('dialog', { name: 'Endgame evaluation' });
        await dialog.waitFor({ timeout: 90_000 });
        await dialog.getByRole('region', { name: 'Candidate path' }).waitFor({ timeout: 60_000 });
        const text = (await dialog.textContent()).replace(/\s+/g, ' ');
        evidence.checks[`debrief-${member.label}`] = text.slice(0, 1500);
        assert.match(text, /Server result \/\/ Success/i);
        // The member debrief shows the same frozen totals the facilitator record holds.
        assert.ok(text.includes(`Final survivors${ledger.finalSurvivors.toLocaleString('en-US')}`), 'final survivors shown');
        assert.ok(text.includes(`Lost population${ledger.lostPopulation.toLocaleString('en-US')}`), 'lost population shown');
        await member.page.screenshot({ path: join(evidenceDirectory, `debrief-${member.label}.png`), fullPage: true });
      }
      record('debrief-displayed', { actors: ['shepherd-scientist', 'shepherd-engineer'] });
    });
  });
}
