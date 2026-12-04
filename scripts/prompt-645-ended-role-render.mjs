#!/usr/bin/env node
// Rendered check (#645 R2-S2) in the real app shell: the dev server's routes, header, ticker and
// station chrome, with a prepared live session injected into the store. On the stations page
// (/console) in cycle 6, crew see their part's "Candidate discoveries" panel and the cycle-6 New
// Eden plan prompt. A member whose role ended (the Wolf Commander, or dead and awaiting a re-role)
// sees neither, even when a stale candidate projection is still in the store. The stations page is
// the members' parent screen, so it has no back control of its own.
// Round 2 (S3): an ended role's "Ship positions" section says plainly why positions are not shown,
// never that a server sample is on its way. (The prepared session has no signed-in fleet link, so no
// plot read reaches the network for anyone here; that the console stops asking is proved by the
// useFleetGroupNavigation and FleetGroupWorkspace unit tests.)
// Run: node scripts/prompt-645-ended-role-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit instead of Chromium; PROMPT_645_WEBKIT_EXECUTABLE points at an
// installed WebKit build (as the other WebKit proofs allow).
// PROMPT_645_EVIDENCE_DIR=<dir> sets where the screenshots and evidence-<engine>.json are saved.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-ended-role-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const SESSION_ID = 'prompt-645-render';
const UID = 'prompt-645-reader';
const STAMP = '2026-12-04T12:00:00.000Z';
const PANEL = 'section[aria-label="Candidate discoveries"]';
const PROMPT = 'section[aria-label="Cycle 6 plan encouragement"]';
const POSITIONS = 'section[aria-label="Ship positions"]';
const ENDED_COPY = 'Your role no longer serves a ship, so ship positions are not shown. ' +
  'They return when the facilitator gives you a role aboard a ship.';
const PROMISE_COPY = /until a fresh server sample arrives/;
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';

async function freePort() {
  const server = createServer();
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const address = server.address();
  await new Promise((done) => server.close(done));
  if (!address || typeof address === 'string') throw new Error('Could not allocate a local port.');
  return address.port;
}

async function waitForHttp(url) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return; } catch { /* Vite may still be starting. */ }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const session = () => ({
  id: SESSION_ID, name: 'Ended role review', joinCode: '6450', phase: 'active',
  ownerUid: 'prompt-645-gm', createdAt: STAMP, updatedAt: STAMP, currentTurn: 6, chartId: 'A',
  activeRoleIds: ['admiral', 'shepherd-scientist'], activeVesselIds: ['aegis', 'shepherd'],
  // A candidate projection the store still holds: the panel must not show it to an ended role.
  currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 9,
    candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }] },
});

const member = (fields) => ({ uid: UID, sessionId: SESSION_ID, displayName: 'Reader', role: 'player',
  fleetGroupId: 'fleet-1', joinedAt: STAMP, seatId: null, activeConsoleRoleId: null, ...fields });

const VIEWS = [
  { name: 'crew', serves: true, me: member({ assignedRoleId: 'shepherd-scientist' }) },
  { name: 'wolf-commander', serves: false,
    me: member({ assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null }) },
  { name: 'awaiting-re-role', serves: false,
    me: member({ assignedRoleId: 'shepherd-scientist', replacementRoleId: null, replacementStatus: 'awaiting-re-role' }) },
];

async function layoutProblems(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1
    ? [`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`] : []);
}

async function openView(browser, appUrl, viewport, text, view) {
  const mobile = viewport.width <= 480;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const now = Date.now();
  await context.addInitScript(({ timestamp, root }) => {
    localStorage.setItem('dow-new-eden-session', JSON.stringify({ state: {}, version: 1 }));
    localStorage.setItem('dow-new-eden-session-waiver',
      JSON.stringify({ acknowledgedAt: timestamp, termsVersion: 'code-of-conduct-v1' }));
    localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({ acknowledgedAt: timestamp, choice: 'reduce' }));
    if (root) {
      const apply = () => { document.documentElement.style.fontSize = root; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        apply(); observer.disconnect();
      }).observe(document, { childList: true });
    }
  }, { timestamp: now, root: text.root });
  // The prepared session never reaches a live fleet link.
  await context.route('**/*', (route) => new URL(route.request().url()).origin === appUrl
    ? route.continue() : route.abort('internetdisconnected'));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${appUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-motion]').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.evaluate(async (fixture) => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    const apply = () => {
      const state = useSessionStore.getState();
      if (state.session?.id !== fixture.session.id || state.session?.currentGroupCandidateReveals === undefined) {
        state.setIdentity(fixture.session, fixture.me);
        useSessionStore.setState({ mode: 'console', gmInstance: null, gmAccessAuthenticatedAt: null });
      }
      if (state.connection !== 'live') state.setConnection('live');
      if (state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (state.communicationError) state.setCommunicationError(null);
    };
    apply();
    window.__p645Keeper = setInterval(apply, 200);
  }, { session: session(), me: view.me });
  await page.evaluate(() => { window.location.hash = '#/console'; });
  await page.locator('#independent-roles').waitFor({ state: 'visible', timeout: 20_000 });
  if (view.serves) await page.locator(PANEL).waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator(POSITIONS).waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(1_000);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
}

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const port = await freePort();
  const appUrl = `http://127.0.0.1:${port}`;
  const vite = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: ROOT, env: { ...process.env, BROWSER: 'none' }, stdio: 'ignore',
  });
  let browser;
  const evidence = [];
  const failures = [];
  try {
    await waitForHttp(appUrl);
    browser = ENGINE === 'webkit' ? await webkit.launch({ headless: true,
      ...(process.env.PROMPT_645_WEBKIT_EXECUTABLE ? { executablePath: process.env.PROMPT_645_WEBKIT_EXECUTABLE } : {}) })
      : await chromium.launch({ headless: true, args: ['--font-render-hinting=none'] });
    for (const viewport of VIEWPORTS) {
      for (const text of TEXT_SIZES) {
        for (const view of VIEWS) {
          const label = `${ENGINE} ${viewport.name} ${viewport.width}x${viewport.height} ${text.name} ${view.name}`;
          const { context, page, pageErrors } = await openView(browser, appUrl, viewport, text, view);
          try {
            const panel = await page.locator(PANEL).count();
            const prompt = await page.locator(PROMPT).count();
            const expected = view.serves ? 1 : 0;
            if (panel !== expected) throw new Error(`${label}: "Candidate discoveries" panels ${panel}, expected ${expected}.`);
            if (prompt !== expected) throw new Error(`${label}: cycle-6 plan prompts ${prompt}, expected ${expected}.`);
            if ((await page.getByText('Ancient Jump Ring').count() > 0) !== view.serves) {
              throw new Error(`${label}: the candidate title is ${view.serves ? 'missing' : 'shown'}.`);
            }
            const positions = page.locator(POSITIONS);
            const positionsText = (await positions.innerText()).replace(/\s+/g, ' ');
            if (positionsText.includes(ENDED_COPY) === view.serves) {
              throw new Error(`${label}: the ended-role positions line is ${view.serves ? 'shown to crew' : 'missing'}.`);
            }
            if (!view.serves && PROMISE_COPY.test(positionsText)) {
              throw new Error(`${label}: the positions section promises a server sample that never comes.`);
            }
            if (!view.serves) {
              const box = await positions.boundingBox();
              if (!box || box.width < 1) throw new Error(`${label}: the positions section is not laid out.`);
              const size = await positions.locator('p[role="status"]').evaluate((element) =>
                Number.parseFloat(getComputedStyle(element).fontSize));
              if (size < 12) throw new Error(`${label}: the positions line is ${size}px.`);
            }
            const problems = await layoutProblems(page);
            if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}`);
            if (pageErrors.length > 0) throw new Error(`${label}: page errors ${pageErrors.join(' | ')}`);
            await (view.serves ? page.locator(PANEL) : positions).scrollIntoViewIfNeeded();
            await page.screenshot({ path: resolve(OUTPUT_DIR, `${ENGINE}-${view.name}-${viewport.name}-${text.name}.png`) });
            evidence.push({ engine: ENGINE, view: view.name, viewport: viewport.name, text: text.name, panel, prompt,
              positionsText });
            console.log(`passed: ${label}`);
          } catch (error) {
            await page.screenshot({ path: resolve(OUTPUT_DIR, `failed-${ENGINE}-${view.name}-${viewport.name}-${text.name}.png`) })
              .catch(() => undefined);
            failures.push(error instanceof Error ? error.message : String(error));
            console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
          } finally {
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser?.close();
    vite.kill('SIGTERM');
  }
  writeFileSync(resolve(OUTPUT_DIR, `evidence-${ENGINE}.json`), `${JSON.stringify({ evidence, failures }, null, 2)}\n`);
  if (failures.length > 0) {
    console.error(`${failures.length} rendered check(s) failed; evidence in ${OUTPUT_DIR}`);
    process.exitCode = 1;
  } else {
    console.log(`All rendered checks passed; evidence in ${OUTPUT_DIR}`);
  }
}

await main();
