#!/usr/bin/env node
// L2.2 #244 (P618; candidate #461 stories 41-43 and 54): attack projection
// recovery on reconnect, proven through a real Wolf attack. PC10.3 proved this
// only against a hand-written attack fixture (tests/reconnect/
// attackProjectionReconnect.emulator.test.ts).
//
//   41. A member who drops during the attack and returns sees the real current
//       attack stage / resolved result, and no cached stage is presented as
//       current while it is away.
//   42. The AEGIS Executive Officer, who locked Long Range dice through the
//       console, still finds them locked after a reconnect; the exact retry
//       replays without a second effect and a new request is refused.
//   43. A peer (the AEGIS Wing Commander) is denied the Executive Officer's private
//       Long Range dice after the EO's reconnect, by the callable and the rules.
//
// Evidence class: normal authenticated local emulator gameplay on this
// worktree's own row. The Executive Officer and the Wing Commander are real
// browser members (installed Chrome, headless automation profile) that join
// through the ordinary UI and use their own consoles. The GM and the other 16
// crew are authenticated HTTP actors on the production callables
// (scripts/pc07-authenticated-session.mjs). The attack is the PC07
// complete-attack setup and resolution through scripts/wolf-attack-driver.mjs:
// real maintenance, replacements, transit parking, declaration, Captain force
// field, Wolf Commander rerolls, launch decisions, three ranges and boarding.
// Dice, roles, resources and results are not seeded.
// Disclosed shortcuts, and nothing else:
//   1. the local GM access grant (dev-only fixture, as in every PC07 proof);
//   2. one privileged write per Coordination opening moves the disposable Team
//      Phase deadline into the past (the driver's `open`, as in PC07);
//   3. the cycle 2 briefing is cleared by the Icebreaker Captain's HTTP actor
//      (PC07 used the EO, who is a browser member here);
//   4. the EO's exact replay and new-request checks, and both members' denial
//      and positive-control callables, go through each page's own Firebase SDK
//      and Auth (the app's callable), not a rendered control;
//   4a. the Wing Commander's driver commands (opening Coordination twice,
//      Starlight's departure and transit, and its two fighter launch reads)
//      also go through its page's own SDK and Auth, not its console controls.
//      The peer is the Wing Commander, an AEGIS crew member, because a smaller
//      ship can be destroyed by the attack, which ends that member's console;
//   5. boarding choices are made by the driver; one the server offers only to
//      a browser member (in practice the EO's boarding rerolls) is sent through
//      that page's own SDK, not its boarding panel (HTTP actors are tried
//      first); the evidence counts every command a browser member sent this way;
//   6. the proof reads attack state, audit and audience documents with the
//      Admin SDK, read-only, to compare against what the browsers show;
//   7. the peer-denial reads are Firestore REST reads with the peer's own ID
//      token, so the real rules decide;
//   8. no lease-expiry sweep runs while a member is partitioned (the emulator
//      does not run the scheduled sweep), as in the other PC10.3 proofs;
//   9. each boarding defence commits every available security team (PC07
//      committed one), so fewer ships are destroyed. A destroyed host carrying
//      a craft nobody holds (for example the SNN Press shuttle on Dione with no
//      Press Officer seated) used to stop the attack at boarding; since #596 the
//      craft parks on the nearest living group ship and the attack resolves.
//      Any other hold still fails the driver with the held boarding stage.
// No session, attack, receipt or event document is written by the fixture
// beyond shortcut 2.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine),
// then `npm run test:pc10-3:attack-reconnect`.
// Evidence JSON and screenshots go to PC10_3_ATTACK_RECONNECT_EVIDENCE_DIR
// (default: OS temp dir).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { boundedTeardown } from './proof-teardown.mjs';
import { deleteSessionTree, settleTeardown } from './pc10-3-casting-session.mjs';
import { emulatorEnvironment, enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

const script = 'node scripts/test-pc10-3-attack-reconnect.emulator.mjs';

if (await enterReconnectRow({ script, kind: 'pc10-3-attack-reconnect' })) {
  const { chromium } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const { createWolfAttackDriver } = await import('./wolf-attack-driver.mjs');
  const { pollUntil } = await import('./pc10-3-browser-proof-helpers.mjs');
  const evidenceDirectory = process.env.PC10_3_ATTACK_RECONNECT_EVIDENCE_DIR ?? join(tmpdir(), 'dow-pc10-3-attack-reconnect');
  const evidence = { kind: 'normal-authenticated-local-emulator-browser-attack-reconnect',
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim(),
    worktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: repository, encoding: 'utf8' }).trim() === '',
    nodeVersion: process.version, ordinaryRoster: 18, preparedScene: false, productionGameplay: false,
    shortcuts: ['local GM access grant', 'Team Phase deadline moved into the past per Coordination opening',
      'cycle 2 briefing cleared by the Icebreaker Captain HTTP actor',
      "EO replay/new-request and both members' denial/positive-control callables via each page's own SDK",
      "Wing Commander's driver commands (Coordination, transit, launch reads) via its page's own SDK",
      'boarding choices offered only to a browser member sent via its page SDK', 'Admin SDK read-only comparisons',
      'peer denial via Firestore REST with the peer token', 'no scheduled lease-expiry sweep in the emulator',
        'boarding defences commit every available security team'],
    checks: {}, steps: [] };
  let app, browser, f, eo, peer, driver;
  const live = s => s.connection === 'live' && s.freshness === 'server';
  const record = (step, details = {}) => evidence.steps.push({ step, at: new Date().toISOString(), ...details });
  const statusPhase = member => member.page.locator('section[aria-label="Wolf attack status"] .wolf-attack-status__phase');
  const phaseText = async member => (await statusPhase(member).count()) ? (await statusPhase(member).first().textContent()).trim() : null;
  const rangePanel = member => member.page.locator('section[aria-label="Wolf range actions"]');
  const legends = async member => (await rangePanel(member).locator('legend').allTextContents()).map(text => text.trim());

  /** The fixture's `{ status, result | error }` reply shape for a call through a browser page's own SDK. */
  const browserReply = reply => reply.ok ? { status: 200, result: reply.result }
    : { status: 400, error: { status: String(reply.code ?? 'unknown').replace(/^functions\//, '').toUpperCase().replaceAll('-', '_'),
      message: reply.message } };

  describe('L2.2 attack projection after a reconnect (real browsers, real attack)', () => {
    before(async () => {
      await mkdir(evidenceDirectory, { recursive: true });
      app = await startEmulatorApp();
      browser = await chromium.launch({ headless: true, ...(process.env.PC10_3_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }) });
      eo = await openReconnectMember(browser, { uiUrl: app.url, label: 'executive-officer' });
      peer = await openReconnectMember(browser, { uiUrl: app.url, label: 'wing-commander' });
      f = await createPc07AuthenticatedSession('PC10.3 attack reconnect proof', 18, { keepAlive: true, serializeFixtureCalls: true,
        joinBrowserPlayers: { 'executive-officer': eo.join, 'wing-commander': peer.join } });
      const members = new Map([[f.byRole('executive-officer').localId, eo], [f.byRole('wing-commander').localId, peer]]);
      driver = createWolfAttackDriver(f, { call: async (actor, name, data) => {
        const member = members.get(actor.localId);
        if (!member) return f.call(actor, name, data);
        record('browser-member-command', { member: member.label, name });
        return browserReply(await member.callable(name, data));
      } });
      await eo.page.goto(`${app.url}/#/ships/aegis/roles/executive-officer`);
      await peer.page.goto(`${app.url}/#/ships/aegis/roles/wing-commander`);
      await eo.until('live EO at its station', s => live(s) && s.seatId === 'executive-officer');
      await peer.until('live Wing Commander at its station', s => live(s) && s.seatId === 'wing-commander');
    });

    after(async () => {
      let teardownFailure = null;
      try {
        for (const member of [eo, peer]) {
          await member?.page.screenshot({ path: join(evidenceDirectory, `final-${member.label}.png`), fullPage: true }).catch(() => {});
        }
        evidence.browserErrors = { eo: eo?.errors, peer: peer?.errors };
        evidence.heartbeatFailures = f?.heartbeatFailures;
        evidence.driverActions = driver?.actions.length;
        evidence.completedAt = new Date().toISOString();
        await writeFile(join(evidenceDirectory, 'pc10-3-attack-reconnect.json'), `${JSON.stringify(evidence, null, 2)}\n`);
        // 0.6.4 (#530, NAW N6): node:test exits 0 after a throwing describe-level after hook, so a failed
        // evidence write sets the exit code before it is rethrown.
      } catch (error) {
        process.exitCode = 1;
        throw error;
      } finally {
        // #610: every step is bounded and the dev server is always stopped.
        evidence.teardown = await boundedTeardown([
          { name: 'browser.close', timeoutMs: 30_000, run: () => browser?.close() },
          // In passes that refuse BulkWriter's retries, then checked empty (#530 item 8).
          { name: 'session cleanup', timeoutMs: 120_000, run: async () => {
            if (!f) return;
            await f.stopHeartbeats();
            evidence.teardownDelete = await deleteSessionTree(f.db, f.session);
          } },
          { name: 'firestore terminate', timeoutMs: 15_000, run: () => f?.db.terminate() },
          { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
        ], { log: console.log });
        // #530 items 8 and 9: a failed or stalled step fails the run, with the exit code set here,
        // inside the finally, since node:test (Node 22) exits 0 after a failed describe-level after hook.
        teardownFailure = settleTeardown(evidence.teardown);
        await writeFile(join(evidenceDirectory, 'teardown.json'), `${JSON.stringify({ steps: evidence.teardown,
          sessionDelete: evidence.teardownDelete ?? null }, null, 2)}\n`).catch(() => {});
      }
      if (teardownFailure) assert.fail(teardownFailure);
    });

    it('L2.2 #244: real attack stage and result replace the cache; locked dice stay locked; a peer is denied the private dice', async () => {
      const eoActor = f.byRole('executive-officer');
      const peerActor = f.byRole('wing-commander');
      const { stateRef } = driver;
      const attack = async () => (await stateRef.get()).data();
      const audienceRef = f.db.doc(`sessions/${f.sessionId}/wolfAttackAudience/current`);

      // A real attack: PC07 setup, declaration, Captain force field, Wolf Commander, launch decisions.
      const { captain, commander } = await driver.prepareCycleTwo({ briefingClearerRoleId: 'icebreaker-captain' });
      await driver.declareAttack();
      await driver.until(s => s?.forceFieldChoice?.status === 'pending', 'Captain before targeting');
      await driver.commitForceField(captain);
      await driver.untilTargeting();
      await driver.rerollAndFinishTargeting(commander, await driver.command(commander, 'getWolfCommanderTargeting', {}));
      evidence.launches = await driver.passEligibleFighterLaunches();
      record('attack-at-targeting', { revision: (await attack()).revision });

      // The EO passes Command and Control on its own console.
      const pass = eo.page.getByRole('button', { name: 'Pass Command and Control', exact: true });
      await pass.and(eo.page.locator(':enabled')).waitFor({ timeout: 60_000 });
      await pass.click();
      await driver.until(s => s?.currentStep === 'long-range', 'long-range');
      record('eo-console-passed-command-and-control');

      // Long Range: the EO uses the missile launchers on its console; the server locks the dice.
      let lockRequest, lockReply;
      const captureRequest = request => {
        if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/commitWolfRangeActionChoice')) {
          lockRequest = request.postDataJSON()?.data;
        }
      };
      const captureResponse = async response => {
        if (new URL(response.url()).pathname.endsWith('/commitWolfRangeActionChoice')) {
          lockReply = (await response.json().catch(() => null))?.result;
        }
      };
      eo.page.on('request', captureRequest);
      eo.page.on('response', captureResponse);
      // The label now carries the weapon's profile after its name (#659 E4), so
      // match the weapon by the start of its accessible name.
      const launchers = rangePanel(eo).getByRole('checkbox', { name: /^Missile launchers\b/ });
      await launchers.waitFor({ timeout: 60_000 });
      await launchers.check();
      await rangePanel(eo).getByRole('button', { name: 'Use selected actions', exact: true }).click();
      await rangePanel(eo).getByText('Dice are already locked by the server.', { exact: false }).waitFor({ timeout: 30_000 });
      await pollUntil('the EO lock reply', () => lockReply, 10_000);
      eo.page.off('request', captureRequest);
      eo.page.off('response', captureResponse);
      assert.equal(lockReply.choiceStatus, 'targets-required');
      assert.deepEqual(lockRequest.actionIds, ['aegis-missile-launchers-long']);
      const lockedLegends = await legends(eo);
      assert.deepEqual(lockedLegends, lockReply.hitSlots.map(slot => `Missile launchers // ${slot.count} hits`));
      const lockedAttack = await attack();
      const committedLock = lockedAttack.rangeDecisions['long-range'];
      assert.equal(committedLock.status, 'locked');
      evidence.lock = { revision: lockReply.revision, hitSlots: lockReply.hitSlots, legends: lockedLegends };
      await eo.page.screenshot({ path: join(evidenceDirectory, 'eo-dice-locked.png'), fullPage: true });
      record('eo-console-locked-long-range-dice', evidence.lock);

      // #610 diagnosis: every range-choice read reply the EO page receives from
      // here on, so a missing hit-slot legend can be traced to the server reply
      // or to the page.
      const eoRangeReads = [];
      eo.page.on('response', async response => {
        if (!new URL(response.url()).pathname.endsWith('/getWolfRangeActionChoice')) return;
        const body = await response.json().catch(() => null);
        eoRangeReads.push({ at: Date.now(), httpStatus: response.status(),
          revision: body?.result?.revision ?? null, choiceStatus: body?.result?.choiceStatus ?? null,
          hitSlots: body?.result?.hitSlots ?? null, error: body?.error?.message ?? null });
      });
      evidence.eoRangeReads = eoRangeReads;

      // Story 41 + 42: the EO drops, reloads from its cache while away, and returns.
      await eo.partition();
      await eo.reload();
      await eo.until('EO persisted snapshot without server authority', s => s.persistedSessionSnapshot && s.freshness !== 'server');
      await eo.page.waitForTimeout(1_000);
      evidence.eoWhileAway = { phase: await phaseText(eo), useActions: await eo.page.getByRole('button', { name: 'Use selected actions' }).count() };
      assert.equal(evidence.eoWhileAway.useActions, 0, 'No range choice is offered from cache while away.');
      const eoHealedAt = Date.now();
      await eo.heal();
      await eo.until('EO live after the reconnect', live, 30_000);
      await rangePanel(eo).getByText('Dice are already locked by the server.', { exact: false }).waitFor({ timeout: 30_000 });
      await pollUntil('the EO status shows the current stage', async () => (await phaseText(eo)) === 'Long Range', 30_000);
      evidence.eoReconnectMs = Date.now() - eoHealedAt;
      // The hit-slot legends render from the refreshed range view, which can land
      // a moment after the locked notice (2 of 10 runs read [] at once, #596 runs).
      // Wait for them; the assertion still requires the same locked dice.
      const emptyLegendReads = [];
      await pollUntil('the EO sees its locked hit slots', async () => {
        const shown = await legends(eo);
        if (shown.length === 0) emptyLegendReads.push(Date.now() - eoHealedAt);
        return shown.length > 0;
      }, 30_000).catch(() => {});
      evidence.eoEmptyLegendReadsMs = emptyLegendReads;
      if ((await legends(eo)).length === 0) {
        evidence.eoMissingLegends = {
          panelHtml: await rangePanel(eo).first().innerHTML().catch(() => null),
          state: await eo.observe().then(s => ({ connection: s.connection, freshness: s.freshness, hash: s.hash }))
            .catch(error => ({ error: error.message })),
          attack: await attack().then(a => ({ revision: a.revision, currentStep: a.currentStep,
            longRange: a.rangeDecisions?.['long-range']?.status })),
        };
        await eo.page.screenshot({ path: join(evidenceDirectory, 'eo-missing-legends.png'), fullPage: true });
      }
      assert.deepEqual(await legends(eo), lockedLegends, 'After the reconnect the same locked dice are shown.');
      assert.equal(await rangePanel(eo).getByRole('button', { name: 'Use selected actions' }).count(), 0,
        'After the reconnect the locked range offers no new choice.');
      assert.equal(await rangePanel(eo).getByRole('button', { name: 'Pass this range' }).count(), 0,
        'After the reconnect the locked range cannot be passed.');
      evidence.checks.returningEoSeesCurrentStageAndLockedDice = true;
      await eo.page.screenshot({ path: join(evidenceDirectory, 'eo-after-reconnect.png'), fullPage: true });

      // Story 42: exact retry replays, a new request is refused, nothing changes.
      const stable = async () => {
        const state = await attack();
        return { revision: state.revision, currentStep: state.currentStep, longRange: state.rangeDecisions?.['long-range'],
          memberResults: state.memberResults ?? [], audits: (await stateRef.collection('audit').count().get()).data().count };
      };
      const beforeRetry = await stable();
      const replay = await eo.callable('commitWolfRangeActionChoice', lockRequest);
      assert.equal(replay.ok, true, replay.message);
      assert.deepEqual(replay.result, lockReply, 'The exact retry returns the original committed dice.');
      // A new request addressed to the current revision, so only the existing lock can refuse it.
      const fresh = await eo.callable('commitWolfRangeActionChoice', { ...lockRequest, requestId: randomUUID(),
        expectedRevision: beforeRetry.revision });
      assert.equal(fresh.ok, false, 'A new range request for the locked range is refused.');
      evidence.eoRetry = { replay: 'original-reply', fresh: fresh.code, freshMessage: fresh.message };
      assert.deepEqual(await stable(), beforeRetry, 'Neither request rolled again or wrote anything.');
      evidence.checks.lockedChoiceReplayHasNoSecondEffect = true;

      // Story 43: after the EO's reconnect the peer is denied the EO's private dice.
      const own = await eo.callable('getWolfRangeActionChoice', { sessionId: f.sessionId });
      assert.equal(own.ok, true, own.message);
      assert.equal(own.result.choiceStatus, 'targets-required');
      assert.deepEqual(own.result.hitSlots, lockReply.hitSlots, 'Positive control: the EO reads its own locked dice.');
      const peerRead = await peer.callable('getWolfRangeActionChoice', { sessionId: f.sessionId });
      assert.equal(peerRead.ok, false, 'The peer is denied the EO range choice.');
      const env = await emulatorEnvironment();
      const peerToken = (await peer.token()).idToken;
      const restRead = async path => {
        const response = await fetch(`http://127.0.0.1:${env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT}/v1/projects/${f.project}/databases/(default)/documents/sessions/${f.sessionId}/${path}`,
          { headers: { Authorization: `Bearer ${peerToken}` } });
        return { status: response.status, body: await response.text() };
      };
      const peerState = await restRead('wolfAttackState/current');
      const peerAudit = await restRead(`wolfAttackState/current/audit/${lockRequest.requestId}`);
      const peerAudience = await restRead('wolfAttackAudience/current');
      evidence.peerReads = { callable: peerRead.code, state: peerState.status, audit: peerAudit.status, audience: peerAudience.status };
      assert.equal(peerState.status, 403, 'The peer is denied the private attack state.');
      assert.equal(peerAudit.status, 403, 'The peer is denied the EO lock receipt.');
      assert.equal(peerAudience.status, 200, 'Positive control: the peer reads the public attack audience.');
      // #659 E5 (risk reviews D3 and D4): after the use/pass lock, the attacked part reads
      // the locked AEGIS faces in the member view's `lockedDice`. Everything else the EO
      // holds (hit slots, range decisions, the lock receipt) stays private.
      assert.doesNotMatch(peerAudience.body, /hitSlots|rangeDecisions|"lock"/,
        'The public audience carries none of the EO\'s private dice state.');
      const audienceFields = JSON.parse(peerAudience.body).fields ?? {};
      const lockedRanges = (audienceFields.lockedDice?.arrayValue?.values ?? []).map(entry => entry.mapValue?.fields ?? {});
      // Risk review 9 N8: only the locked Long range is exposed at this point, and each of its dice
      // carries exactly the five public fields of a locked roll.
      assert.deepEqual(lockedRanges.map(entry => entry.range?.stringValue), ['long'],
        'After the Long Range lock, only the Long range appears among the locked faces.');
      for (const die of lockedRanges.flatMap(entry => entry.dice?.arrayValue?.values ?? [])) {
        assert.deepEqual(Object.keys(die.mapValue?.fields ?? {}).sort(),
          ['actionId', 'damagePerHit', 'faces', 'hits', 'sourceId'],
          'Each locked die carries only its public roll fields.');
      }
      const lockedLong = lockedRanges.find(entry => entry.range?.stringValue === 'long');
      const lockedLongActions = (lockedLong?.dice?.arrayValue?.values ?? [])
        .map(die => die.mapValue?.fields?.actionId?.stringValue);
      assert.deepEqual(lockedLongActions, ['aegis-missile-launchers-long'],
        'After the lock, the attacked part reads the locked Long Range launch.');
      const outsideLockedDice = Object.fromEntries(Object.entries(audienceFields).filter(([name]) => name !== 'lockedDice'));
      assert.doesNotMatch(JSON.stringify(outsideLockedDice), /aegis-missile-launchers-long/,
        'The locked launch appears only among the locked faces.');
      evidence.checks.peerDeniedPrivateDiceAfterReconnect = true;

      // Story 41: the peer drops while the attack is at Long Range; its cached stage is withdrawn.
      await pollUntil('the peer shows the live Long Range stage', async () => (await phaseText(peer)) === 'Long Range', 30_000);
      const peerAwayAt = Date.now();
      await peer.partition();
      await pollUntil('the peer withdraws the cached stage while away', async () => (await phaseText(peer)) === null, 20_000);
      evidence.checks.peerCachedStageWithdrawnWhileAway = true;
      record('peer-away', { phase: 'withdrawn' });

      // The attack resolves while the peer is away: the EO assigns its hits and passes the
      // other ranges on its console, then boarding is made by the server-offered crew.
      for (const select of await rangePanel(eo).locator('select').all()) {
        const index = Number((await select.getAttribute('aria-label')).match(/hit (\d+)$/)[1]);
        await select.selectOption({ index });
      }
      await rangePanel(eo).getByRole('button', { name: 'Commit target assignments', exact: true }).click();
      for (const range of ['medium-range', 'short-range']) {
        await driver.until(s => s?.currentStep === range, range);
        const heading = range.replace('-range', ' range');
        const panel = eo.page.locator('section[aria-label="Wolf range actions"]').filter({ has: eo.page.getByRole('heading', { name: heading, exact: true }) });
        const passRange = panel.getByRole('button', { name: 'Pass this range', exact: true });
        await passRange.and(eo.page.locator(':enabled')).waitFor({ timeout: 30_000 });
        await passRange.click();
      }
      const browserUids = new Set([eoActor.localId, peerActor.localId]);
      evidence.boarding = await driver.resolveBoarding({ actors: [...f.players.filter(actor => !browserUids.has(actor.localId)),
        eoActor, peerActor], specialActors: [commander, captain, f.byRole('rosal-militia-leader'), f.gm, eoActor].filter(Boolean),
        securityTeams: 'all' });
      evidence.browserMemberCommands = evidence.steps.filter(step => step.step === 'browser-member-command')
        .reduce((counts, { member, name }) => ({ ...counts, [`${member}:${name}`]: (counts[`${member}:${name}`] ?? 0) + 1 }), {});
      const resolved = await driver.untilResolved();
      const audience = await pollUntil('the resolved public audience', async () => {
        const data = (await audienceRef.get()).data();
        return data?.currentStep === 'resolved' ? data : null;
      }, 30_000);
      record('attack-resolved-while-peer-away', { revision: resolved.revision, audienceRevision: audience.revision,
        results: audience.results.length });

      // The peer reloads while still away: nothing resolved is invented from cache.
      await peer.reload();
      await peer.until('peer persisted snapshot without server authority', s => s.persistedSessionSnapshot && s.freshness !== 'server');
      await peer.page.waitForTimeout(1_000);
      assert.equal(await phaseText(peer), null, 'No attack stage is shown from cache while away.');
      await peer.page.evaluate(() => {
        window.__attackPhases = [];
        const sample = () => {
          const text = document.querySelector('section[aria-label="Wolf attack status"] .wolf-attack-status__phase')?.textContent?.trim() ?? null;
          if (text !== null && window.__attackPhases.at(-1) !== text) window.__attackPhases.push(text);
        };
        new MutationObserver(sample).observe(document.body, { subtree: true, childList: true, characterData: true });
        sample();
      });
      const peerHealedAt = Date.now();
      await peer.heal();
      await peer.until('peer live after the reconnect', live, 30_000);
      await pollUntil('the peer shows the resolved attack', async () => (await phaseText(peer)) === 'Attack complete', 30_000);
      evidence.peerAwayMs = peerHealedAt - peerAwayAt;
      evidence.peerReconnectMs = Date.now() - peerHealedAt;
      const shownPhases = await peer.page.evaluate(() => window.__attackPhases);
      evidence.peerPhasesAfterReconnect = shownPhases;
      assert.deepEqual(shownPhases, ['Attack complete'], 'Only the real resolved stage is shown after the reconnect.');
      // #617 shows each committed time as the reader's clock time inside <time dateTime={serverTime}>,
      // so the stored server instant is read from dateTime and the visible text is checked against it.
      const shownResults = await peer.page.locator('ol[aria-label="Committed attack results"] li small')
        .evaluateAll(nodes => nodes.map(node => {
          const instant = node.querySelector('time')?.getAttribute('datetime') ?? null;
          return { text: node.textContent ?? '', instant,
            clock: instant === null ? null : new Date(instant).toLocaleTimeString() };
        }));
      const finalAudience = (await audienceRef.get()).data();
      assert.equal(shownResults.length, finalAudience.results.length, 'Every committed public result is shown.');
      assert.deepEqual(shownResults.map(result => result.instant), finalAudience.results.map(result => result.serverTime),
        'The shown results are the stored server results.');
      assert.deepEqual(shownResults.map(result => result.text), shownResults.map(result => `Committed ${result.clock}`),
        'Each shown result reads its stored server time as a clock time.');
      evidence.peerShown = { phase: 'Attack complete', results: shownResults.length, audienceRevision: finalAudience.revision };
      evidence.checks.returningPeerSeesResolvedAttack = true;
      await peer.page.screenshot({ path: join(evidenceDirectory, 'peer-after-reconnect.png'), fullPage: true });
    });
  });
}
