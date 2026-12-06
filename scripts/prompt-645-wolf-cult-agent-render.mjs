#!/usr/bin/env node
// Rendered check (#645, wolf-cult-agent-name lane) in the real app shell: the dev server's routes, header and
// the shell-mounted private loyalty panel, on the role brief route. A Wolf Cult holder's card names the other
// Wolf agent as "Name (Role)" in the panel and in its private result dialog, never by the account id; an older
// card that recorded no name asks for the intel again. Each line stays whole inside its box at every size,
// a 39-character name with no spaces included (review S2).
//
// Run: node scripts/prompt-645-wolf-cult-agent-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit; PROMPT_645_WEBKIT_EXECUTABLE points at an installed WebKit build.
// PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-wolf-cult-agent-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'phone-375', width: 375, height: 812 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const SESSION_ID = 'prompt-645-wolf-cult-agent';
const UID = 'prompt-645-cult-reader';
const AGENT_UID = 'prompt-645-agent-account-7f3a';
const STAMP = '2026-12-05T09:00:00.000Z';

const VIEWS = [
  { name: 'named-agent', agent: { agentDisplayName: 'Bea Okafor', agentRoleId: 'icebreaker-miner' },
    line: 'Other Wolf agent // Bea Okafor (Icebreaker Miner)' },
  // Review S2: a self-chosen 39-character name with no spaces still wraps inside the card on a phone.
  { name: 'long-unbroken-name',
    agent: { agentDisplayName: 'bartholomew_featherstonehaugh_the_third', agentRoleId: 'icebreaker-miner' },
    line: 'Other Wolf agent // bartholomew_featherstonehaugh_the_third (Icebreaker Miner)' },
  { name: 'older-card', agent: {},
    line: 'Other Wolf agent // ask a facilitator to send your Wolf intel again' },
];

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

function fixture(view) {
  return {
    session: {
      id: SESSION_ID, name: 'Wolf Cult card review', joinCode: '6457', phase: 'active', ownerUid: 'prompt-645-gm',
      createdAt: STAMP, updatedAt: STAMP, currentTurn: 3, chartId: 'A', wolfCultEnabled: true,
      activeRoleIds: ['admiral', 'icebreaker-miner'], activeVesselIds: ['aegis', 'icebreaker'],
    },
    me: {
      uid: UID, sessionId: SESSION_ID, displayName: 'Reader', role: 'player', seatId: 'admiral',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', joinedAt: STAMP, connected: true,
    },
    roleBrief: {
      assignmentUid: UID, roleId: 'admiral', roleName: 'Admiral', vesselName: 'AEGIS',
      text: 'Coordinate the fleet.', commonRules: 'Keep this brief private.', setupRevision: 1,
    },
    intelligence: {
      sessionId: SESSION_ID, recipientUid: UID, revision: 1, fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: AGENT_UID, ...view.agent, codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    },
  };
}

// The line is one text node inside its box: whole, inside the box, at a readable size.
async function measureLine(locator) {
  return locator.evaluate((element) => {
    const box = element.closest('section, [role="dialog"]')?.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      fontSize: Number.parseFloat(style.fontSize), fontFamily: style.fontFamily,
      insideBox: Boolean(box) && own.left >= box.left - 1 && own.right <= box.right + 1,
      overflows: element.scrollWidth > element.clientWidth + 1,
    };
  });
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
  await page.evaluate(async (data) => {
    const { useSessionStore } = await import('/src/store/useSessionStore.ts');
    const apply = () => {
      const state = useSessionStore.getState();
      if (state.session?.id !== data.session.id) {
        state.setIdentity(data.session, data.me);
        state.setRoleBrief(data.roleBrief);
        state.setPrivateLoyalty({ kind: 'wolf-cult', suspicion: 15 });
        state.setWolfCultIntelligence(data.intelligence);
      }
      if (state.connection !== 'live') state.setConnection('live');
      if (state.communicationError) state.setCommunicationError(null);
    };
    apply();
    window.__p645Keeper = setInterval(apply, 200);
  }, fixture(view));
  await page.evaluate(() => { window.location.hash = '#/brief'; });
  await page.waitForTimeout(1_000);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
}

function viewportWidth(page) {
  return page.viewportSize()?.width ?? 0;
}

async function check(page, label, view) {
  const problems = [];
  const measures = {};
  // The private result dialog opens first and names the agent the same way.
  const dialog = page.getByRole('dialog', { name: 'Private result' });
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  const dialogLine = dialog.getByText(view.line, { exact: true });
  if (await dialogLine.count() !== 1) problems.push(`the dialog does not read "${view.line}"`);
  else measures.dialog = await measureLine(dialogLine);
  await page.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-dialog.png`) });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden', timeout: 5_000 });

  const card = page.getByRole('region', { name: 'Wolf Cult intelligence' });
  await card.scrollIntoViewIfNeeded();
  const cardLine = card.getByText(view.line, { exact: true });
  if (await cardLine.count() !== 1) problems.push(`the card does not read "${view.line}"`);
  else measures.card = await measureLine(cardLine);
  await card.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-card.png`) });

  for (const [where, measure] of Object.entries(measures)) {
    if (measure.fontSize < 12) problems.push(`the ${where} line is ${measure.fontSize}px`);
    if (!measure.insideBox || measure.overflows) problems.push(`the ${where} line reaches past its box`);
  }
  const bodyText = await page.locator('body').innerText();
  if (bodyText.includes(AGENT_UID)) problems.push('the account id is on screen');
  // The page's own horizontal scroll is recorded, not judged here: on base 2a17b43ce WebKit at 320 px with
  // 200% text already scrolls by a few pixels, from the Wolf action box ("Deploy homing beacon") and the
  // decorative contact plot, not from the Cult card (a follow-up in this lane's handback). The Cult card's
  // own lines are judged above: whole, inside their box and readable.
  measures.pageScrollPx = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
  const cardBox = await card.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
  });
  if (cardBox.left < -1 || cardBox.right > (viewportWidth(page) + 1) || cardBox.scrollWidth > cardBox.clientWidth + 1) {
    problems.push(`the Cult card reaches past the screen: ${JSON.stringify(cardBox)}`);
  }
  const back = page.getByRole('link', { name: /back to/i }).first();
  if (!(await back.isVisible())) problems.push('no visible way back');
  else {
    await back.focus();
    if (!(await back.evaluate((element) => element === document.activeElement))) problems.push('the way back takes no focus');
  }
  if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);
  return measures;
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
            const measures = await check(page, label, view);
            if (pageErrors.length > 0) throw new Error(`${label}: page errors ${pageErrors.join(' | ')}`);
            evidence.push({ engine: ENGINE, view: view.name, viewport: viewport.name, text: text.name, measures });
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
