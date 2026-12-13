#!/usr/bin/env node
// #666 (0.6.3) fleet note and P.D.F. relay outcomes, rendered in the real app shell on this
// worktree's emulator row (never production Firebase).
//
// One browser member joins through the ordinary UI as the Refinery 124 P.D.F. Colonel, whose
// console shows both the fleet communication panel and the news relay. Three checks:
//   A. The held-note notice (0.6.1 typography N2). The member sends a note; the app's own tab
//      return (a hidden-then-visible page) holds the panel while its resume is out, and the note's
//      request then fails in transport. With the Send note button scrolled into view, as the member
//      pressed it, the notice must be inside the viewport, below the header, uncovered, in the CIC
//      monospace font, with text contrast of at least 4.5:1 (scripts/render-contrast.mjs), at a
//      320 px phone with 200% text, the same at 16 px, wide desktop and short landscape.
//   B. "Note sent." on return. A note's request reaches the server (which stores it), the browser
//      goes offline so the panel hides, the stored reply is then delivered, and the browser comes
//      back online: the returned panel says "Note sent.", with an empty box, and the server holds
//      the note once.
//   C. A relay after a reload. The relay's request reaches the server (which stores it), and the
//      page reloads before the reply: the restored draft, relayed again, goes out under the same
//      request id, the console says it was relayed, and the server holds the news once.
//
// Disclosed shortcuts: Playwright holds, aborts or delays a request at the browser's network layer
// (the server still answers every request that reaches it; nothing is fabricated); the tab return
// is the page's own visibilitychange; viewport and text size change on the live page.
//
// Run: `npm run emulators:configure -- auto` (never row 6 on this machine), then
// `node scripts/prompt-666-render-note-relay.mjs`. PROMPT_666_ENGINE picks `chromium` (the default)
// or `webkit`; WebKit uses PROMPT_666_WEBKIT_EXECUTABLE when set. Evidence: PROMPT_666_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { settleRenderCleanup } from './proof-teardown.mjs';
import { measureContrast } from './render-contrast.mjs';
import { enterReconnectRow, openReconnectMember, repository, startEmulatorApp } from './pc10-3-reconnect-harness.mjs';

// WebKit reports page errors around a deliberate page reload or a held request: a recycled Firestore listen long-poll to
// the emulator's other port (test-gm-facilitator-responsibility's listen-channel noise) and a lazy module import the
// reload cut. Both are kept in the evidence as reload noise; any other page error is a problem.
const reloadNoise = (engine, message) => engine === 'webkit' &&
  (/\/google\.firestore\.v1\.Firestore\/Listen\/channel\?.* due to access control checks\.$/.test(message) ||
    message === 'Importing a module script failed.' ||
    // This render holds the tab return's resume at the network layer; WebKit reports the app giving up on it so.
    /\/us-central1\/resumeSession due to access control checks\.$/.test(message));

const script = 'node scripts/prompt-666-render-note-relay.mjs';

if (await enterReconnectRow({ script, kind: 'prompt-666-render-note-relay' })) {
  const { chromium, webkit } = await import('playwright');
  const { createPc07AuthenticatedSession } = await import('./pc07-authenticated-session.mjs');
  const engine = process.env.PROMPT_666_ENGINE === 'webkit' ? 'webkit' : 'chromium';
  const directory = process.env.PROMPT_666_EVIDENCE_DIR ?? join(tmpdir(), 'prompt-666-render-note-relay');
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
  const evidence = { kind: 'prompt-666-render-note-relay', engine, sourceCommit: git('rev-parse', 'HEAD'),
    worktreeClean: git('status', '--porcelain') === '', startedAt: new Date().toISOString(),
    held: [], noteSent: {}, relay: {}, problems: [] };
  const problem = (where, text) => { evidence.problems.push({ ...where, problem: text }); };
  const VIEWS = [
    { name: 'narrow-phone-200-text', width: 320, height: 844, root: '32px' },
    { name: 'narrow-phone', width: 320, height: 844, root: '' },
    { name: 'wide-desktop', width: 1440, height: 900, root: '' },
    { name: 'short-landscape', width: 844, height: 390, root: '' },
  ];
  const ROLE = 'refinery-124-pdf-colonel';
  let app, browser, f, member;

  /** One status line's place, font and contrast samples, as the engine reports them. */
  const inspect = (page, pattern) => page.evaluate((source) => {
    const line = [...document.querySelectorAll('[role="status"], [role="alert"]')]
      .find((element) => new RegExp(source).test(element.textContent ?? ''));
    if (!line) return { missing: true };
    const box = line.getBoundingClientRect();
    const header = document.querySelector('header.app-header')?.getBoundingClientRect() ?? null;
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`line spans ${Math.round(box.left)}-${Math.round(box.right)}`);
    if (box.top < (header?.bottom ?? 0) - 1) problems.push(`line top ${Math.round(box.top)} is above the view or under the header`);
    if (box.bottom > innerHeight + 1) problems.push(`line ends at ${Math.round(box.bottom)} below the ${innerHeight}px viewport`);
    const topElement = document.elementFromPoint(box.left + Math.min(box.width / 2, 20), Math.max(0, box.top) + 4);
    if (!topElement || !line.contains(topElement)) problems.push('another element covers the line');
    const style = getComputedStyle(line);
    return { text: line.innerText.replace(/\s+/g, ' '), problems, fontFamily: style.fontFamily.split(',')[0].trim(),
      fontPx: parseFloat(style.fontSize), contrastSamples: [globalThis.renderContrastSample(line)],
      line: { top: box.top, bottom: box.bottom }, viewport: { width: innerWidth, height: innerHeight } };
  }, pattern.source);

  /**
   * Lays a line out in one view. With an anchor, that control is put mid-view first; with `null` the page is read
   * where it stands (the in-place check of a notice the app itself must bring into view); with 'line' the line is
   * put mid-view, clear of the fixed header (a readability check, where the member looks at it).
   */
  const layOut = async (page, view, anchor, pattern, label) => {
    const viewName = view?.name ?? 'as-pressed-320-200-text';
    if (view) {
      await page.setViewportSize({ width: view.width, height: view.height });
      await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, view.root);
    }
    // The scroll is made again on every pass of the wait below, so a page that moves while the transmission clears
    // is read where the member would look, not where it stood a minute before.
    const place = async () => {
      if (anchor === 'line') {
        await page.evaluate((source) => [...document.querySelectorAll('[role="status"], [role="alert"]')]
          .find((element) => new RegExp(source).test(element.textContent ?? ''))?.scrollIntoView({ block: 'center' }), pattern.source);
      } else if (anchor) await anchor.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    };
    // Rendered reads wait for the page to be clear: the cycle-initialization transmission (which takes no pointer
    // events, so a hit-test passes through it) or the ticker can cover the line for a while (lane-common). Up to
    // 60 s; a line still covered then is reported with what covers it.
    const deadline = Date.now() + 60_000;
    for (;;) {
      await place();
      const cover = await page.evaluate((source) => {
        if (document.querySelector('.intrusion--fleet, .turn-start-announcement__console')) return 'the cycle transmission';
        const line = [...document.querySelectorAll('[role="status"], [role="alert"]')]
          .find((element) => new RegExp(source).test(element.textContent ?? ''));
        if (!line) return 'missing';
        const box = line.getBoundingClientRect();
        // A line off the screen is not covered; the layout check reports where it is.
        if (box.top + 4 >= innerHeight || box.bottom <= 0) return null;
        const hit = document.elementFromPoint(box.left + Math.min(box.width / 2, 20), Math.max(0, box.top) + 4);
        return hit && line.contains(hit) ? null : `${hit?.tagName.toLowerCase() ?? 'nothing'}.${String(hit?.className ?? '')}`;
      }, pattern.source);
      if (cover === null || Date.now() >= deadline) { if (cover) problem({ label, view: viewName }, `covered by ${cover}`); break; }
      await delay(250);
    }
    await delay(300);
    await place();
    const result = await measureContrast(page, () => inspect(page, pattern));
    await page.screenshot({ path: join(directory, `${engine}-${label}-${viewName}.png`) });
    if (result.missing) { problem({ label, view: viewName }, 'the line is missing'); return result; }
    const found = [...result.problems];
    if (result.fontFamily !== 'ui-monospace') found.push(`line font ${result.fontFamily}`);
    if (!(result.minContrast >= 4.5)) found.push(`text contrast ${result.minContrast}:1 is not at least 4.5:1`);
    for (const text of found) problem({ label, view: viewName }, text);
    return { view: viewName, ...result, findings: found };
  };

  /** Holds the next request to one callable; resolves with Playwright's route once the browser sends it. */
  const holdNext = (page, name) => new Promise((resolve) => {
    // One request only: Playwright drops the handler after it, and the held route stays this script's to settle.
    void page.route(new RegExp(`/${name}$`), (route) => { resolve(route); }, { times: 1 });
  });
  const notesHeld = async (sessionId, groupId, text) => {
    const data = (await f.db.doc(`sessions/${sessionId}/fleetGroupMessages/${groupId}`).get()).data() ?? {};
    return JSON.stringify(data).split(JSON.stringify(text).slice(1, -1)).length - 1;
  };

  try {
    app = await startEmulatorApp();
    browser = engine === 'webkit'
      ? await webkit.launch({ headless: true,
        ...(process.env.PROMPT_666_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_666_WEBKIT_EXECUTABLE } : {}) })
      : await chromium.launch({ headless: true });
    f = await createPc07AuthenticatedSession('#666 note and relay render', 13, { keepAlive: true,
      serializeFixtureCalls: true, joinBrowserPlayers: { [ROLE]: async (code) => {
        member = await openReconnectMember(browser, { uiUrl: app.url, label: 'pdf-colonel' });
        return member.join(code);
      } } });
    const { page } = member;
    const live = (s) => s.connection === 'live' && s.freshness === 'server' && s.sessionId === f.sessionId;
    await page.goto(`${app.url}/#/ships/refinery-124/roles/${ROLE}`);
    await member.until('live P.D.F. Colonel console', live);
    const groupId = (await member.observe()).fleetGroupId;
    evidence.groupId = groupId;
    const panel = page.getByRole('region', { name: 'Fleet communication', exact: true });
    await panel.waitFor({ timeout: 60_000 });
    const noteField = panel.getByLabel(/^Note to (the whole fleet|your part of the fleet|the fleet)$/);
    const sendNote = panel.getByRole('button', { name: 'Send note', exact: true });

    // A. The held-note notice.
    const heldText = `Held note ${engine} ${Date.now()}`;
    // The press is made at a 320 px phone with 200% text, Send note brought into view as the member would, so the
    // notice's own reveal is what puts it on screen (0.6.1 typography N2).
    const PHONE_LARGE = VIEWS[0];
    await page.setViewportSize({ width: PHONE_LARGE.width, height: PHONE_LARGE.height });
    await page.evaluate((root) => { document.documentElement.style.fontSize = root; }, PHONE_LARGE.root);
    await noteField.fill(heldText);
    await sendNote.scrollIntoViewIfNeeded();
    const sendRoute = holdNext(page, 'sendFleetGroupMessage');
    await sendNote.click();
    const firstSend = await sendRoute;
    evidence.heldRequestId = firstSend.request().postDataJSON()?.data?.requestId ?? null;
    // The app's own tab return: hidden, then visible. Its resume is held so the panel stays held.
    const resumeRoute = holdNext(page, 'resumeSession');
    await page.evaluate(async () => {
      const set = (value) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
      set('hidden'); document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      set('visible'); document.dispatchEvent(new Event('visibilitychange'));
    });
    const resume = await Promise.race([resumeRoute, delay(30_000).then(() => null)]);
    evidence.tabReturnResumeHeld = resume !== null;
    if (!resume) problem({ label: 'held' }, 'the tab return sent no resume, so the panel was not held');
    const heldState = await member.until('panel held by the tab return', (s) => s.connection === 'connecting', 15_000)
      .catch(() => null);
    evidence.heldConnection = heldState?.connection ?? null;
    await firstSend.abort('internetdisconnected');
    const HELD = /^Note may not have been sent:/;
    await page.getByText(HELD).first().waitFor({ timeout: 15_000 }).catch(() => problem({ label: 'held' }, 'no held-note notice'));
    // Where the notice stands from the moment it appears, every 250 ms for 10 s: the page's scroll, its height and
    // the notice's top in the view. It shows whether the app brought it into view and whether a later change moved it.
    evidence.heldPlacement = [];
    for (let at = 0; at <= 10_000; at += 250) {
      evidence.heldPlacement.push(await page.evaluate(({ source, at }) => {
        const line = [...document.querySelectorAll('[role="status"], [role="alert"]')]
          .find((element) => new RegExp(source).test(element.textContent ?? ''));
        const box = line?.getBoundingClientRect();
        return { at, scrollY: Math.round(scrollY), height: document.documentElement.scrollHeight,
          lineTop: box ? Math.round(box.top) : null, transmission: !!document.querySelector('.intrusion--fleet, .turn-start-announcement__console') };
      }, { source: HELD.source, at }));
      await delay(250);
    }
    // In place, as the app left it: no scroll by this script.
    evidence.held.push({ inPlace: true, ...await layOut(page, null, null, HELD, 'held-note-in-place') });
    for (const view of VIEWS) evidence.held.push(await layOut(page, view, sendNote, HELD, 'held-note'));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.documentElement.style.fontSize = '';
    });
    // The app may give up on the held resume itself (its own timeout), which settles the route; either way it goes on.
    if (resume) await resume.continue().catch((error) => { evidence.heldResumeSettledByApp = String(error.message); });
    await member.until('live after the held resume', live);
    // The notice's resend replays the same request: stored once.
    // Awaited together, so a press that sends nothing fails this run in place (with its evidence) rather than later.
    const [replay] = await Promise.all([page.waitForRequest(/\/sendFleetGroupMessage$/), sendNote.click()]);
    evidence.heldReplayRequestId = replay.postDataJSON()?.data?.requestId ?? null;
    await panel.getByText('Note sent.', { exact: true }).waitFor({ timeout: 30_000 });
    evidence.heldNoteStored = await notesHeld(f.sessionId, groupId, heldText);
    if (evidence.heldReplayRequestId !== evidence.heldRequestId) problem({ label: 'held' }, 'the resend used a new request id');
    if (evidence.heldNoteStored !== 1) problem({ label: 'held' }, `the held note is stored ${evidence.heldNoteStored} times`);

    // B. "Note sent." on return.
    const hiddenText = `Hidden commit ${engine} ${Date.now()}`;
    await noteField.fill(hiddenText);
    const hiddenRoute = holdNext(page, 'sendFleetGroupMessage');
    await sendNote.click();
    const held = await hiddenRoute;
    const reply = await held.fetch();
    evidence.noteSent.serverStatus = reply.status();
    await member.page.context().setOffline(true);
    const offline = await member.until('offline, panel hidden', (s) => s.connection === 'offline', 30_000).catch(() => null);
    evidence.noteSent.panelHidden = offline !== null && !(await panel.isVisible().catch(() => false));
    if (!evidence.noteSent.panelHidden) problem({ label: 'note-sent' }, 'the panel did not hide while offline');
    await held.fulfill({ response: reply });
    await delay(500);
    await member.page.context().setOffline(false);
    await member.until('live again', live, 60_000);
    await panel.waitFor({ timeout: 30_000 });
    const SENT = /^Note sent\.$/;
    await panel.getByText('Note sent.', { exact: true }).waitFor({ timeout: 15_000 })
      .catch(() => problem({ label: 'note-sent' }, '"Note sent." did not show on return'));
    evidence.noteSent.boxAfter = await noteField.inputValue();
    if (evidence.noteSent.boxAfter !== '') problem({ label: 'note-sent' }, 'the box still holds the sent note');
    evidence.noteSent.stored = await notesHeld(f.sessionId, groupId, hiddenText);
    if (evidence.noteSent.stored !== 1) problem({ label: 'note-sent' }, `the note is stored ${evidence.noteSent.stored} times`);
    evidence.noteSent.views = [];
    for (const view of VIEWS) evidence.noteSent.views.push(await layOut(page, view, 'line', SENT, 'note-sent'));
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });

    // C. A relay after a reload.
    const newsBox = page.getByRole('textbox', { name: /^News for / });
    const relayButton = page.getByRole('button', { name: /^Relay to / });
    const news = `Relay reload ${engine} ${Date.now()}`;
    await newsBox.scrollIntoViewIfNeeded();
    await newsBox.fill(news);
    const relayRoute = holdNext(page, 'relayPdfColonelNews');
    await relayButton.click();
    const relayHeld = await relayRoute;
    evidence.relay.firstRequestId = relayHeld.request().postDataJSON()?.data?.requestId ?? null;
    evidence.relay.firstServerStatus = (await relayHeld.fetch()).status();
    await page.reload();
    await member.until('live after the reload', live, 60_000);
    await newsBox.waitFor({ timeout: 30_000 });
    evidence.relay.restored = await newsBox.inputValue();
    if (evidence.relay.restored !== news) problem({ label: 'relay' }, 'the reload did not restore the relay draft');
    const [second] = await Promise.all([page.waitForRequest(/\/relayPdfColonelNews$/), relayButton.click()]);
    evidence.relay.secondRequestId = second.postDataJSON()?.data?.requestId ?? null;
    const RELAYED = /^Relayed to /;
    await page.getByText(RELAYED).first().waitFor({ timeout: 30_000 })
      .catch(() => problem({ label: 'relay' }, 'no relayed notice after the reload'));
    evidence.relay.stored = await notesHeld(f.sessionId, groupId, news);
    if (evidence.relay.secondRequestId !== evidence.relay.firstRequestId) problem({ label: 'relay' }, 'the reloaded relay used a new request id');
    if (evidence.relay.stored !== 1) problem({ label: 'relay' }, `the news is stored ${evidence.relay.stored} times`);
    evidence.relay.views = [];
    for (const view of VIEWS) evidence.relay.views.push(await layOut(page, view, 'line', RELAYED, 'relayed'));
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });

    evidence.browserErrors = member.errors;
    evidence.reloadNoise = member.errors.filter((message) => reloadNoise(engine, message)).length;
    const pageErrors = member.errors.filter((message) => !reloadNoise(engine, message));
    if (pageErrors.length) problem({}, `browser errors: ${pageErrors.join(' | ')}`);
    evidence.result = evidence.problems.length ? 'rendered-problems' : 'pass';
  } catch (error) {
    evidence.result = `fail: ${error instanceof Error ? error.stack : String(error)}`;
  } finally {
    evidence.completedAt = new Date().toISOString();
    // A failed write here must not skip the teardown; the write after it is the one that must succeed.
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`).catch(error => console.error(error));
    // 0.6.4 (#530, review F2): a lost teardown step turns a pass into CLEANUP_INCOMPLETE, and the evidence is
    // written again after the teardown so it records it.
    await settleRenderCleanup(evidence, [
      { name: `${engine}.close`, timeoutMs: 30_000, run: () => browser?.close() },
      { name: 'session cleanup', timeoutMs: 60_000, run: () => f?.cleanup() },
      { name: 'stop dev server', timeoutMs: 15_000, run: () => app?.stop() },
    ], { log: console.log });
    await writeFile(join(directory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ result: evidence.result, problems: evidence.problems }, null, 2));
    console.log(`Evidence: ${directory}`);
  }
  assert.equal(evidence.result, 'pass', evidence.result);
  process.exit(0);
}
