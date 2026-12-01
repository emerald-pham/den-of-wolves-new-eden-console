// PT2C.4 (#300) and the PT2C.3 (#299) presentation: the real, compiled
// EndgameDialog Continue control reaches the legal next screen in Chromium.
// Evidence class: compiled browser consumer with an inert session-store port.
// It is not emulator, deployed or native Station gameplay evidence.
import assert from 'node:assert/strict';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build, stop } from 'esbuild';
import { chromium } from 'playwright';
import { withProofBrowserCleanup } from './proof-tooling-browser-lifecycle.mjs';
import { endgameContinueBundle } from './pc10-endgame-continue-consumer.proof-bundle.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Optional absolute path to an already-installed Chromium when Playwright's pinned build is absent.
const browserOverride = process.env.PROOF_BROWSER_EXECUTABLE?.trim();

const stationEnding = {
  type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
  cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z',
};
const ENDING_COPY = 'New Eden Station came online in Cycle 2 // Endgame evaluation active. Gameplay controls are frozen.';
const VIEWPORTS = [
  { name: 'narrow phone', width: 360, height: 740 },
  { name: 'wide desktop', width: 1440, height: 900 },
  { name: 'short landscape', width: 740, height: 360 },
];

async function componentScript() {
  const result = await build(await endgameContinueBundle());
  return result.outputFiles[0].text;
}

/**
 * The application stylesheet exactly as main.tsx loads it, plus the dialog's
 * own component stylesheet (Vite injects it with the component), with font
 * files left inert.
 */
async function applicationStylesheet() {
  const result = await build({
    stdin: {
      resolveDir: root,
      loader: 'css',
      contents: "@import './src/index.css';\n@import './src/components/EndgameDialog.css';",
    },
    bundle: true,
    write: false,
    loader: { '.woff': 'empty', '.woff2': 'empty', '.ttf': 'empty', '.otf': 'empty', '.svg': 'empty', '.png': 'empty' },
    external: ['http:*', 'https:*', 'data:*'],
  });
  return result.outputFiles[0].text;
}

/** A fresh document: the cold reload a returning member makes. */
async function mount(page, script, stylesheet) {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => {
    const listeners = new Set();
    window.__proofStore = {
      state: { session: null },
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      publish: session => { window.__proofStore.state = { session }; listeners.forEach(listener => listener()); },
    };
  });
  await page.addStyleTag({ content: stylesheet });
  await page.addScriptTag({ content: script });
}

const publish = (page, session) => page.evaluate(value => window.__proofStore.publish(value), session);

async function pointerReaches(locator) {
  try {
    await locator.click({ trial: true, timeout: 400 });
    return true;
  } catch {
    return false;
  }
}

test('the compiled endgame Continue reaches the Roles return route and stays dismissed for late snapshots', async () => {
  await withProofBrowserCleanup(async resources => {
    const [script, stylesheet] = await Promise.all([componentScript(), applicationStylesheet()]);
    if (browserOverride) assert.ok(isAbsolute(browserOverride), 'PROOF_BROWSER_EXECUTABLE must be an absolute path.');
    resources.browserServer = await chromium.launchServer({
      headless: true, ...(browserOverride ? { executablePath: browserOverride } : {}),
    });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
    await resources.context.route('**/*', route => route.abort());
    const page = await resources.context.newPage();
    page.setDefaultTimeout(5000);

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mount(page, script, stylesheet);
      const dialog = page.getByRole('dialog', { name: 'Endgame evaluation', exact: true });
      const continueButton = dialog.getByRole('button', { name: 'Continue', exact: true });
      const review = page.getByRole('button', { name: 'Review endgame evaluation', exact: true });
      const rolesReturn = page.getByRole('link', { name: 'Return to Roles', exact: true });

      // Delayed negative: an outcome delivered before the terminal phase announces nothing.
      await publish(page, { id: 'station-session', phase: 'active', currentTurn: 2, gameOutcome: stationEnding });
      assert.equal(await dialog.count(), 0, `${viewport.name}: no ending before the terminal phase.`);
      assert.equal(await review.count(), 0, `${viewport.name}: no review control before the terminal phase.`);

      await publish(page, { id: 'station-session', phase: 'success', currentTurn: 2, gameOutcome: stationEnding });
      await dialog.waitFor();
      assert.match((await dialog.innerText()).replace(/\s+/g, ' '), new RegExp(ENDING_COPY.replace(/[/.]/g, '\\$&'), 'i'),
        `${viewport.name}: the dialog states the committed candidate ending.`);
      assert.equal(await pointerReaches(rolesReturn), false,
        `${viewport.name}: the endgame backdrop intercepts the underlying route until Continue.`);
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2',
        `${viewport.name}: focus starts on the dialog heading.`);

      // Keyboard route: Tab reaches Continue, Enter dismisses, focus returns to the review control.
      await page.keyboard.press('Tab');
      assert.equal(await continueButton.evaluate(element => element === document.activeElement), true,
        `${viewport.name}: Continue is the next keyboard stop.`);
      assert.equal(await continueButton.isVisible(), true);
      await page.keyboard.press('Enter');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await review.evaluate(element => element === document.activeElement), true,
        `${viewport.name}: focus returns to Review endgame evaluation.`);

      // Late negatives: a repeated or later-phase snapshot of the same ending never reopens it.
      await publish(page, { id: 'station-session', phase: 'success', currentTurn: 2,
        gameOutcome: { ...stationEnding }, updatedAt: '2026-12-01T12:00:05.000Z' });
      await publish(page, { id: 'station-session', phase: 'closed', currentTurn: 2, gameOutcome: { ...stationEnding } });
      await page.waitForTimeout(100);
      assert.equal(await dialog.count(), 0, `${viewport.name}: a late snapshot of the same ending stays dismissed.`);

      // The legal next screen: the ordinary Roles return route is now operable.
      assert.equal(await pointerReaches(rolesReturn), true, `${viewport.name}: Continue releases the Roles route.`);
      await rolesReturn.click();
      assert.equal(await page.evaluate(() => window.location.hash), '#/roles');

      // The review control reopens the same committed ending; a pointer Continue dismisses it again.
      await review.click();
      await dialog.waitFor();
      await continueButton.click();
      await dialog.waitFor({ state: 'detached' });

      // A cold reload reopens the ending once, and its ordinary Continue dismisses it.
      await mount(page, script, stylesheet);
      await publish(page, { id: 'station-session', phase: 'success', currentTurn: 2, gameOutcome: stationEnding });
      await dialog.waitFor();
      await continueButton.click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await pointerReaches(rolesReturn), true, `${viewport.name}: the reloaded route is released.`);
    }
  }, { stopBuild: stop, timeoutMs: 30_000 });
});

// #600: the frozen Station debrief, as an entitled member reads it after activation.
const stationDebrief = {
  type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
  cycle: 1, occurredAt: '2026-12-01T12:00:00.000Z', committedAt: '2026-12-01T12:00:01.000Z',
  outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
    cycle: 1, occurredAt: '2026-12-01T12:00:00.000Z' },
  candidate: { code: 'P', groups: [{
    requirements: [{ id: 'P-liberation', status: 'met' }, { id: 'P-reactor-charge-18', status: 'met' }],
    rolls: [], losses: [{ shipId: 'icebreaker', reason: 'reactor-given-to-station' }], humanCalls: [],
    path: [
      { action: 'station-liberation', result: 'completed' },
      { action: 'contribute-reactor', result: 'completed', shipId: 'icebreaker', capacity: 4 },
      { action: 'contribute-reactor', result: 'completed', shipId: 'shepherd', capacity: 3 },
      { action: 'contribute-reactor', result: 'completed', shipId: 'quellon', capacity: 3 },
      { action: 'contribute-reactor', result: 'completed', shipId: 'refinery-124', capacity: 4 },
      { action: 'contribute-reactor', result: 'completed', shipId: 'aegis', capacity: 5 },
      { action: 'station-activation', result: 'activated' },
    ],
  }] },
};
const DEBRIEF_VIEWPORTS = [
  { name: 'narrow phone', width: 360, height: 740 },
  { name: 'wide desktop', width: 1440, height: 900 },
  { name: 'short landscape', width: 740, height: 360 },
  { name: 'short landscape phone', width: 844, height: 390 },
];

const inViewport = locator => locator.evaluate(element => {
  const box = element.getBoundingClientRect();
  return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight &&
    box.left >= 0 && box.right <= window.innerWidth;
});

test('the Station debrief names New Eden Station and keeps Continue in view at every size', async () => {
  await withProofBrowserCleanup(async resources => {
    const [script, stylesheet] = await Promise.all([componentScript(), applicationStylesheet()]);
    if (browserOverride) assert.ok(isAbsolute(browserOverride), 'PROOF_BROWSER_EXECUTABLE must be an absolute path.');
    resources.browserServer = await chromium.launchServer({
      headless: true, ...(browserOverride ? { executablePath: browserOverride } : {}),
    });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
    await resources.context.route('**/*', route => route.abort());
    const page = await resources.context.newPage();
    page.setDefaultTimeout(5000);

    for (const viewport of DEBRIEF_VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mount(page, script, stylesheet);
      await publish(page, { id: 'station-session', phase: 'debrief', currentTurn: 1,
        gameOutcome: stationDebrief.outcome, debriefSnapshot: stationDebrief });
      const dialog = page.getByRole('dialog', { name: 'Endgame evaluation', exact: true });
      await dialog.waitFor();
      const continueButton = dialog.getByRole('button', { name: 'Continue', exact: true });
      const route = dialog.getByRole('region', { name: 'New Eden Station route', exact: true });

      // The route names the Station the fleet brought online, not a candidate letter.
      assert.equal(await route.count(), 1, `${viewport.name}: the route section names New Eden Station.`);
      assert.doesNotMatch(await dialog.innerText(), /CANDIDATE \/\/ P|Candidate P route/i,
        `${viewport.name}: no candidate-letter route heading remains.`);
      // Continue is on screen as soon as the debrief opens.
      assert.equal(await inViewport(continueButton), true, `${viewport.name}: Continue is visible when the debrief opens.`);

      // Every recorded route step can be scrolled into view, with Continue still on screen.
      const lastStep = route.getByText('Station activation — activated', { exact: true });
      await lastStep.scrollIntoViewIfNeeded();
      assert.equal(await inViewport(lastStep), true, `${viewport.name}: the last route step scrolls into view.`);
      assert.equal(await inViewport(continueButton), true, `${viewport.name}: Continue stays visible while reading.`);

      // Keyboard: Tab reaches Continue within a few stops, on screen, and Enter dismisses.
      await page.getByRole('heading', { name: 'Endgame evaluation', exact: true }).focus();
      let reached = false;
      for (let stop = 0; stop < 4 && !reached; stop += 1) {
        await page.keyboard.press('Tab');
        reached = await continueButton.evaluate(element => element === document.activeElement);
      }
      assert.equal(reached, true, `${viewport.name}: Continue is reachable by keyboard.`);
      assert.equal(await inViewport(continueButton), true, `${viewport.name}: the focused Continue is on screen.`);
      await page.keyboard.press('Enter');
      await dialog.waitFor({ state: 'detached' });
    }
  }, { stopBuild: stop, timeoutMs: 30_000 });
});

// Typography review of 0.5.89, finding F1: with 200% text (a 32px root from the
// first layout) the debrief, its route and its survivor ledger keep whole words
// on narrow phones, and no survivor number is split.
const ledgerDebrief = {
  ...stationDebrief,
  cycle: 6,
  outcome: { ...stationDebrief.outcome, cycle: 6 },
  survivorOutcome: { type: 'survivor-outcome', cycle: 6, occurredAt: '2026-12-01T12:00:00.000Z',
    survivingShipIds: ['aegis', 'dione', 'shepherd'], lostOrDestroyedShipIds: ['icebreaker'],
    fleetShipPopulation: 41250, survivingShipPopulation: 38900, evacuatedPopulation: 1200, escapePodCapacity: 400,
    lostPopulation: 2350, smallVesselPopulation: 180, admittedVesselPopulation: 960, finalSurvivors: 40280 },
  candidate: { code: 'P', groups: [{
    ...stationDebrief.candidate.groups[0],
    rolls: [{ id: 'station-defence-check', result: 'success', face: 5 }],
    humanCalls: [{ id: 'station-liberation-ruling', cycle: 5 }],
  }] },
};
const LARGE_TEXT_PHONES = [
  { name: '320x844 with 200% text', width: 320, height: 844 },
  { name: '390x844 with 200% text', width: 390, height: 844 },
];

/** Each word in the dialog that the layout splits across lines, except after a written hyphen. */
const splitWords = dialog => dialog.evaluate(root => {
  const splits = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement.checkVisibility()) continue;
    for (const match of node.data.matchAll(/\S+/g)) {
      let top = null;
      for (let index = match.index; index < match.index + match[0].length; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        if (!rect || rect.width === 0) continue;
        if (top !== null && Math.abs(rect.top - top) > 2 && !/[-‐­]/.test(node.data[index - 1])) {
          splits.push(`${node.parentElement.tagName.toLowerCase()} "${match[0]}"`);
          break;
        }
        top = rect.top;
      }
    }
  }
  return splits;
});

test('with 200% text on 320 and 390 px phones, the debrief keeps whole words and whole survivor numbers', async () => {
  await withProofBrowserCleanup(async resources => {
    const [script, stylesheet] = await Promise.all([componentScript(), applicationStylesheet()]);
    if (browserOverride) assert.ok(isAbsolute(browserOverride), 'PROOF_BROWSER_EXECUTABLE must be an absolute path.');
    resources.browserServer = await chromium.launchServer({
      headless: true, ...(browserOverride ? { executablePath: browserOverride } : {}),
    });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
    await resources.context.route('**/*', route => route.abort());
    const page = await resources.context.newPage();
    page.setDefaultTimeout(5000);
    const failures = [];

    for (const viewport of LARGE_TEXT_PHONES) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mount(page, script, stylesheet);
      // The player's text size is in place before the debrief first lays out.
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
      await publish(page, { id: 'station-session', phase: 'debrief', currentTurn: 6,
        gameOutcome: ledgerDebrief.outcome, debriefSnapshot: ledgerDebrief });
      const dialog = page.getByRole('dialog', { name: 'Endgame evaluation', exact: true });
      await dialog.waitFor();
      assert.equal(await dialog.getByRole('region', { name: 'Survivor ledger', exact: true }).count(), 1,
        `${viewport.name}: the survivor ledger is shown.`);
      const splits = await splitWords(dialog);
      if (splits.length > 0) failures.push(`${viewport.name}: ${splits.join(', ')}`);
      const numbers = await dialog.locator('.endgame-debrief__survivors dd').evaluateAll(cells => cells.map(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
        return lines > 1 ? `dd "${cell.textContent}" takes ${lines} lines` : null;
      }).filter(Boolean));
      if (numbers.length > 0) failures.push(`${viewport.name}: ${numbers.join(', ')}`);
    }
    assert.deepEqual(failures, [], `Debrief words or numbers split with 200% text:\n${failures.join('\n')}`);
  }, { stopBuild: stop, timeoutMs: 30_000 });
});

// Typography review of 0.5.89, finding L1: on a short landscape phone with 200%
// text, Continue stays on screen while its sticky band leaves at least half the
// screen height of the dialog's scroll area for reading the debrief.
test('at 844x390 with 200% text, Continue stays in view and leaves half the screen for reading', async () => {
  await withProofBrowserCleanup(async resources => {
    const [script, stylesheet] = await Promise.all([componentScript(), applicationStylesheet()]);
    if (browserOverride) assert.ok(isAbsolute(browserOverride), 'PROOF_BROWSER_EXECUTABLE must be an absolute path.');
    resources.browserServer = await chromium.launchServer({
      headless: true, ...(browserOverride ? { executablePath: browserOverride } : {}),
    });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
    await resources.context.route('**/*', route => route.abort());
    const page = await resources.context.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewportSize({ width: 844, height: 390 });
    await mount(page, script, stylesheet);
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    await publish(page, { id: 'station-session', phase: 'debrief', currentTurn: 6,
      gameOutcome: ledgerDebrief.outcome, debriefSnapshot: ledgerDebrief });
    const dialog = page.getByRole('dialog', { name: 'Endgame evaluation', exact: true });
    await dialog.waitFor();
    const continueButton = dialog.getByRole('button', { name: 'Continue', exact: true });
    assert.equal(await inViewport(continueButton), true, 'Continue is on screen when the debrief opens.');

    // The reading window: the dialog's scroll area above Continue's top cover band.
    const readingWindow = await dialog.evaluate(element => {
      const style = getComputedStyle(element);
      const top = element.getBoundingClientRect().top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
      const button = element.querySelector('.focus-dialog__close');
      const band = parseFloat(getComputedStyle(button, '::before').height) || 0;
      return Math.round(button.getBoundingClientRect().top - band - top);
    });
    assert.ok(readingWindow >= 390 / 2,
      `Continue and its band leave ${readingWindow}px of a 390px screen for reading; at least half is needed.`);

    // Reading on to the last survivor figure keeps Continue in view.
    const lastFigure = dialog.getByText('960', { exact: true });
    await lastFigure.scrollIntoViewIfNeeded();
    assert.equal(await inViewport(lastFigure), true, 'the last survivor figure scrolls into view.');
    assert.equal(await inViewport(continueButton), true, 'Continue stays visible while reading.');
  }, { stopBuild: stop, timeoutMs: 30_000 });
});

// Typography recheck of 0.5.89, finding R1: with 200% text, every numbered route
// step keeps its whole number painted. Chromium exposes no box for a list marker,
// so its painted extent is its rendered marker string ("7. ") measured in the
// marker's own computed font: an outside marker ends where the step's line
// starts, and an inside marker begins there. The number must lie within every
// ancestor that clips it and within the route section's border.
const ROUTE_NUMBER_SIZES = [
  { name: '320x844 with 200% text', width: 320, height: 844 },
  { name: '390x844 with 200% text', width: 390, height: 844 },
  { name: '1440x900 with 200% text', width: 1440, height: 900 },
  { name: '844x390 with 200% text', width: 844, height: 390 },
];

test('with 200% text, each numbered route step shows its whole number inside the debrief and the route border', async () => {
  await withProofBrowserCleanup(async resources => {
    const [script, stylesheet] = await Promise.all([componentScript(), applicationStylesheet()]);
    if (browserOverride) assert.ok(isAbsolute(browserOverride), 'PROOF_BROWSER_EXECUTABLE must be an absolute path.');
    resources.browserServer = await chromium.launchServer({
      headless: true, ...(browserOverride ? { executablePath: browserOverride } : {}),
    });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
    await resources.context.route('**/*', route => route.abort());
    const page = await resources.context.newPage();
    page.setDefaultTimeout(5000);
    const failures = [];

    for (const viewport of ROUTE_NUMBER_SIZES) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mount(page, script, stylesheet);
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
      await publish(page, { id: 'station-session', phase: 'debrief', currentTurn: 6,
        gameOutcome: ledgerDebrief.outcome, debriefSnapshot: ledgerDebrief });
      const dialog = page.getByRole('dialog', { name: 'Endgame evaluation', exact: true });
      await dialog.waitFor();
      const route = dialog.getByRole('region', { name: 'New Eden Station route', exact: true });
      const steps = route.getByRole('region', { name: 'Candidate path', exact: true }).getByRole('listitem');
      assert.equal(await steps.count(), 7, `${viewport.name}: all seven route steps are listed.`);
      const clipped = await route.evaluate(section => {
        const context = document.createElement('canvas').getContext('2d');
        const sectionBox = section.getBoundingClientRect();
        const sectionStyle = getComputedStyle(section);
        const borderLeft = sectionBox.left + parseFloat(sectionStyle.borderLeftWidth);
        const clips = [];
        for (let element = section.parentElement; element; element = element.parentElement) {
          const style = getComputedStyle(element);
          if (style.overflowX !== 'visible') {
            clips.push({ name: element.className || element.tagName.toLowerCase(),
              left: element.getBoundingClientRect().left + parseFloat(style.borderLeftWidth) });
          }
        }
        const problems = [];
        section.querySelectorAll('ol').forEach(list => [...list.children].forEach((item, index) => {
          const number = list.start + index;
          const marker = getComputedStyle(item, '::marker');
          const itemStyle = getComputedStyle(item);
          context.font = `${marker.fontStyle} ${marker.fontWeight} ${marker.fontSize} ${marker.fontFamily}`;
          const width = context.measureText(`${number}. `).width;
          const lineStart = item.getBoundingClientRect().left + parseFloat(itemStyle.borderLeftWidth) +
            parseFloat(itemStyle.paddingLeft);
          const numberLeft = itemStyle.listStylePosition === 'inside' ? lineStart : lineStart - width;
          if (numberLeft < borderLeft - 0.5) {
            problems.push(`step ${number} starts ${(borderLeft - numberLeft).toFixed(1)}px outside the route border`);
          }
          for (const clip of clips) {
            if (numberLeft < clip.left - 0.5) {
              problems.push(`step ${number} is cut ${(clip.left - numberLeft).toFixed(1)}px by ${clip.name}`);
            }
          }
        }));
        return problems;
      });
      if (clipped.length > 0) failures.push(`${viewport.name}: ${clipped.join('; ')}`);
    }
    assert.deepEqual(failures, [], `Route step numbers are clipped with 200% text:\n${failures.join('\n')}`);
  }, { stopBuild: stop, timeoutMs: 30_000 });
});
