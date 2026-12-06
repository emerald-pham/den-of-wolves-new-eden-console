#!/usr/bin/env node
// Rendered check (#645, wolf-cult-agent-name lane, review S3 and N6) of the facilitator's Wolf Cult delivery form in
// the real app shell: the dev server's routes, header and GM console on #/gm. The form shows the delivered facts,
// names the Cult leader and the other Wolf agent without their account ids, and starts from the delivered facts so
// a re-send repeats them. A 41-character code word with no spaces stays inside the form at every size.
//
// Evidence class: the store is seeded in the page with a GM identity, local GM instance, loyalty census and the
// facilitator's Wolf Cult projection; the network beyond the dev server is cut, so the roster is not read and the
// form names people from their census rows ("Crew member N"), its own no-uid fallback.
//
// Run: node scripts/prompt-645-gm-wolf-cult-form-render.mjs
// PROMPT_645_ENGINE=webkit runs WebKit; PROMPT_645_WEBKIT_EXECUTABLE points at an installed WebKit build.
// PROMPT_645_EVIDENCE_DIR=<dir> sets where screenshots and evidence go.

import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(process.env.PROMPT_645_EVIDENCE_DIR ?? '/tmp/prompt-645-gm-wolf-cult-form-render');
const VIEWPORTS = [
  { name: 'narrow-phone', width: 320, height: 740 },
  { name: 'phone-375', width: 375, height: 812 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const TEXT_SIZES = [{ name: 'default', root: null }, { name: '200pct', root: '32px' }];
const ENGINE = process.env.PROMPT_645_ENGINE === 'webkit' ? 'webkit' : 'chromium';
const SESSION_ID = 'prompt-645-gm-wolf-cult-form';
const GM_UID = 'prompt-645-gm-account';
const LEADER_UID = 'prompt-645-leader-account-2c9d';
const AGENT_UID = 'prompt-645-agent-account-7f3a';
const STAMP = '2026-12-05T09:00:00.000Z';
const CODE_WORD = 'NIGHTFALL_OVER_THE_ABANDONED_SUPPLY_DEPOT';
const LINES = [
  'Active Wolf fortress // 4454',
  'Abandoned supplies // 1964',
  'Other Wolf agent, as named now // Crew member 2',
  `Code word // ${CODE_WORD}`,
];
const STATUS = 'Current delivery // revision 4 // Crew member 1';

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

function fixture() {
  return {
    session: {
      id: SESSION_ID, name: 'Wolf Cult form review', joinCode: '6458', phase: 'active', ownerUid: GM_UID,
      createdAt: STAMP, updatedAt: STAMP, currentTurn: 3, chartId: 'A', wolfCultEnabled: true,
      activeRoleIds: ['admiral', 'icebreaker-miner'], activeVesselIds: ['aegis', 'icebreaker'],
    },
    me: { uid: GM_UID, sessionId: SESSION_ID, displayName: 'Facilitator', role: 'gm', seatId: null, joinedAt: STAMP },
    gmInstance: { id: 'prompt-645-gm-instance', sessionId: SESSION_ID, uid: GM_UID, name: 'Bridge laptop',
      deviceLabel: 'Review', claimedAt: STAMP, responsibilities: ['main'] },
    census: { revision: 7, entries: [
      { uid: LEADER_UID, kind: 'wolf-cult', suspicion: 15 }, { uid: AGENT_UID, kind: 'wolf-agent', suspicion: 0 },
    ] },
    intelligence: {
      sessionId: SESSION_ID, recipientUid: LEADER_UID, revision: 4, fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: AGENT_UID, codeWord: CODE_WORD, label: 'WOLF INTEL',
    },
  };
}

// Each line is one text node inside the form: whole, inside the form, at a readable size.
async function measureLine(locator) {
  return locator.evaluate((element) => {
    const box = element.closest('section')?.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      fontSize: Number.parseFloat(style.fontSize),
      insideBox: Boolean(box) && own.left >= box.left - 1 && own.right <= box.right + 1,
      overflows: element.scrollWidth > element.clientWidth + 1,
    };
  });
}

async function openView(browser, appUrl, viewport, text) {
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
      }
      if (!state.gmInstance) state.setGmInstance(data.gmInstance);
      if (!state.gmLoyaltyCensus) state.setGmLoyaltyCensus(data.census);
      if (state.gmWolfCultIntelligence?.revision !== data.intelligence.revision) {
        state.setGmWolfCultIntelligence(data.intelligence);
      }
      if (state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (state.connection !== 'live') state.setConnection('live');
      if (state.communicationError) state.setCommunicationError(null);
    };
    apply();
    window.__p645GmKeeper = setInterval(apply, 200);
  }, fixture());
  await page.evaluate(() => { window.location.hash = '#/gm'; });
  await page.waitForTimeout(1_000);
  await page.evaluate(() => document.fonts.ready);
  return { context, page, pageErrors };
}

function viewportWidth(page) {
  return page.viewportSize()?.width ?? 0;
}

async function check(page, label) {
  const problems = [];
  const measures = {};
  const delivery = page.getByRole('region', { name: 'Wolf Cult intelligence delivery' });
  await delivery.waitFor({ state: 'visible', timeout: 20_000 });
  await delivery.scrollIntoViewIfNeeded();
  const delivered = delivery.getByRole('group', { name: 'Delivered Wolf intel' });
  for (const [index, line] of [...LINES, STATUS].entries()) {
    const node = (index < LINES.length ? delivered : delivery).getByText(line, { exact: true });
    if (await node.count() !== 1) problems.push(`the form does not read "${line}"`);
    else measures[`line${index}`] = await measureLine(node);
  }
  const option = delivery.getByRole('option', { name: 'Crew member 2' });
  if (await option.count() !== 1) problems.push('the agent option is not named "Crew member 2"');
  const prefill = {
    fortress: await delivery.getByLabel('Active Wolf fortress coordinate').inputValue(),
    supplies: await delivery.getByLabel('Abandoned supplies coordinate').inputValue(),
    agent: await delivery.getByLabel('Other Wolf agent').inputValue(),
    codeWord: await delivery.getByLabel('Code word').inputValue(),
  };
  measures.prefill = prefill;
  if (prefill.fortress !== '4454' || prefill.supplies !== '1964' || prefill.agent !== AGENT_UID || prefill.codeWord !== CODE_WORD) {
    problems.push(`the form does not start from the delivered facts: ${JSON.stringify(prefill)}`);
  }
  await delivery.screenshot({ path: resolve(OUTPUT_DIR, `${label.replace(/[^a-z0-9]+/gi, '-')}-form.png`) });
  for (const [where, measure] of Object.entries(measures)) {
    if (!('fontSize' in measure)) continue;
    // The status line keeps the console's existing 0.66rem roster-note size (10.56px at default text), as the
    // "Cult leader //" line above it did before this lane; its size is recorded, not judged (a handback follow-up).
    if (measure.fontSize < 12 && where !== `line${LINES.length}`) problems.push(`${where} is ${measure.fontSize}px`);
    if (!measure.insideBox || measure.overflows) problems.push(`${where} reaches past the form`);
  }
  // The delivery form is judged; elsewhere on the console the ids are recorded only. On base c4e17df40 the Wolf
  // console sabotage observation's actor options already read "<uid> // wolf-cult" (a handback follow-up).
  const formText = await delivery.innerText();
  if (formText.includes(AGENT_UID) || formText.includes(LEADER_UID)) problems.push('an account id is on the form');
  measures.idsElsewhere = await page.evaluate((ids) => [...document.querySelectorAll('body *')]
    .filter((element) => element.children.length === 0 && ids.some((id) => element.textContent?.includes(id)))
    .map((element) => element.closest('section')?.getAttribute('aria-label') ?? 'no section'), [AGENT_UID, LEADER_UID]);
  measures.pageScrollPx = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
  const box = await delivery.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
  });
  if (box.left < -1 || box.right > (viewportWidth(page) + 1) || box.scrollWidth > box.clientWidth + 1) {
    problems.push(`the form reaches past the screen: ${JSON.stringify(box)}`);
  }
  const back = page.getByRole('link', { name: /back to/i }).first();
  if (!(await back.isVisible().catch(() => false))) {
    await back.scrollIntoViewIfNeeded().catch(() => undefined);
  }
  if (!(await back.isVisible().catch(() => false))) problems.push('no visible way back');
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
        const label = `${ENGINE} ${viewport.name} ${viewport.width}x${viewport.height} ${text.name}`;
        const { context, page, pageErrors } = await openView(browser, appUrl, viewport, text);
        try {
          const measures = await check(page, label);
          if (pageErrors.length > 0) throw new Error(`${label}: page errors ${pageErrors.join(' | ')}`);
          evidence.push({ engine: ENGINE, viewport: viewport.name, text: text.name, measures });
          console.log(`passed: ${label}`);
        } catch (error) {
          await page.screenshot({ path: resolve(OUTPUT_DIR, `failed-${ENGINE}-${viewport.name}-${text.name}.png`) })
            .catch(() => undefined);
          failures.push(error instanceof Error ? error.message : String(error));
          console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          await context.close();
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
