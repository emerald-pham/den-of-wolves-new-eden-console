// Focused rendered check for the site access gate on the built candidate.
// Loopback hosts are ungated, so each page sets the local force-on switch with
// a test password hash. It serves the existing dist/ and never builds, so run
// `npm run build` first (CI reuses its built artifact):
//   node --test scripts/test-site-access-browser.mjs
// Screenshots go to SITE_ACCESS_SCREENSHOT_DIR when it is set.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = process.cwd();
const FORCE_KEY = 'dow-site-access-force';
const UNLOCK_KEY = 'dow-site-unlock';
// The shared test-only password and its independently computed hash.
const FIXTURE = JSON.parse(readFileSync(resolve(ROOT, 'src/test/siteAccessFixture.json'), 'utf8'));
const TEST_PASSWORD = FIXTURE.password;
const TEST_PASSWORD_HASH = FIXTURE.passwordHash;
const SHOTS = process.env.SITE_ACCESS_SCREENSHOT_DIR;
const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844, motion: 'reduce' },
  { name: 'desktop', width: 1440, height: 900, motion: 'no-preference' },
  { name: 'short-landscape', width: 844, height: 390, motion: 'reduce' },
  { name: 'landscape-667x320', width: 667, height: 320, motion: 'reduce' },
  { name: 'landscape-568x320', width: 568, height: 320, motion: 'no-preference' },
];
// Elements whose rendered type must match wherever the gate appears.
const TYPE_SAMPLES = ['.landing__title-line', '.landing__title-sub', '.landing__label', '#site-password',
  'button[type="submit"]', '.site-access__help'];

async function openContext(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion: viewport.motion,
    serviceWorkers: 'block',
  });
  // Nothing in this check may reach a real Firebase project.
  await context.route((url) => !['127.0.0.1', 'localhost'].includes(url.hostname), (route) => route.abort());
  await context.addInitScript(([forceKey, hash, motion]) => {
    localStorage.setItem(forceKey, hash);
    localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({
      acknowledgedAt: Date.now(), choice: motion === 'reduce' ? 'reduce' : 'full',
    }));
  }, [FORCE_KEY, TEST_PASSWORD_HASH, viewport.motion]);
  return context;
}

async function shot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

async function layout(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height,
        fontFamily: style.fontFamily, fontSize: Number.parseFloat(style.fontSize),
        color: style.color, visibility: style.visibility, opacity: style.opacity,
      };
    };
    return {
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      title: box('.landing__title-line'),
      field: box('#site-password'),
      button: box('button[type="submit"]'),
      help: box('.site-access__help'),
      panel: box('.site-access__form'),
      alert: box('[role="alert"]'),
      links: document.querySelectorAll('a[href]').length,
      runningAnimations: document.getAnimations().filter((animation) => animation.playState === 'running').length,
    };
  });
}

async function gateType(page) {
  return page.evaluate((selectors) => Object.fromEntries(selectors.map((selector) => {
    const style = getComputedStyle(document.querySelector(selector));
    return [selector, `${style.fontFamily} ${style.fontSize} ${style.fontWeight} / ${style.lineHeight}`];
  })), TYPE_SAMPLES);
}

async function startServer(t) {
  assert.ok(existsSync(resolve(ROOT, 'dist/index.html')), 'Run npm run build before this check.');
  const server = await preview({
    configFile: resolve(ROOT, 'vite.config.ts'),
    preview: { host: '127.0.0.1', port: 0, strictPort: false },
    logLevel: 'silent',
  });
  const address = server.httpServer.address();
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await new Promise((done) => server.httpServer.close(done));
  });
  return { origin: `http://127.0.0.1:${address.port}`, browser };
}

function assertReadableControl(control, viewport, label) {
  assert.ok(control, `${viewport.name}: ${label} is missing`);
  assert.ok(control.left >= 0 && control.right <= viewport.width, `${viewport.name}: ${label} is clipped horizontally`);
  assert.equal(control.visibility, 'visible', `${viewport.name}: ${label} is hidden`);
  assert.ok(control.fontSize >= 12, `${viewport.name}: ${label} text is ${control.fontSize}px`);
}

test('site access gate renders, rejects, unlocks and continues on the built candidate', async (t) => {
  const { origin, browser } = await startServer(t);

  for (const viewport of VIEWPORTS) {
    await t.test(viewport.name, async () => {
      const context = await openContext(browser, viewport);
      const page = await context.newPage();
      await page.goto(`${origin}/#/no-such-route`, { waitUntil: 'networkidle' });

      const field = page.getByLabel('Site password');
      await field.waitFor();
      await page.getByText('Ask your facilitator for the site password.').waitFor();
      assert.equal(await page.getByText('Nothing here yet.').count(), 0, 'deep link content leaked');
      const entry = await layout(page);
      await shot(page, `${viewport.name}-entry`);
      assert.ok(entry.overflowX <= 0, `${viewport.name}: horizontal overflow ${entry.overflowX}px`);
      assert.equal(entry.links, 0, `${viewport.name}: the entry screen offers navigation`);
      assertReadableControl(entry.field, viewport, 'password field');
      assertReadableControl(entry.button, viewport, 'Unlock button');
      assertReadableControl(entry.help, viewport, 'GM help line');
      assert.ok(entry.button.height >= 44, `${viewport.name}: Unlock target is ${entry.button.height}px tall`);
      assert.ok(entry.field.height >= 44, `${viewport.name}: password target is ${entry.field.height}px tall`);
      assert.ok(entry.field.width >= 200, `${viewport.name}: password field is only ${entry.field.width}px wide`);
      if (viewport.motion === 'reduce') {
        assert.equal(entry.runningAnimations, 0, `${viewport.name}: animations run under reduced motion`);
      }

      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'site-password',
        `${viewport.name}: the first Tab does not reach the password field`);
      await page.keyboard.type('wolf pack 8');
      await page.keyboard.press('Enter');
      await page.getByRole('alert').filter({ hasText: 'Incorrect site password' }).waitFor();
      const wrong = await layout(page);
      assertReadableControl(wrong.alert, viewport, 'incorrect password message');
      assert.ok(wrong.overflowX <= 0, `${viewport.name}: horizontal overflow after a miss`);
      assert.ok(wrong.alert.top >= 0 && wrong.alert.bottom <= viewport.height,
        `${viewport.name}: the incorrect password message is outside the ${viewport.height}px viewport`);
      assert.ok(wrong.alert.top >= wrong.field.bottom - 1 && wrong.alert.top - wrong.field.bottom <= 32,
        `${viewport.name}: the incorrect password message is not directly under the field`);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'site-password',
        `${viewport.name}: focus left the password field after a miss`);
      await shot(page, `${viewport.name}-incorrect`);

      await field.fill(` ${TEST_PASSWORD.toUpperCase()} `);
      await page.keyboard.press('Enter');
      await page.getByText('Nothing here yet.').waitFor();
      assert.equal(new URL(page.url()).hash, '#/no-such-route', `${viewport.name}: deep link was lost`);
      assert.equal(await page.getByLabel('Site password').count(), 0);
      await shot(page, `${viewport.name}-continued`);

      await page.reload({ waitUntil: 'networkidle' });
      await page.getByText('Nothing here yet.').waitFor();
      assert.equal(await page.getByLabel('Site password').count(), 0, `${viewport.name}: reload locked again`);

      // The entry title is the landing title in the same typography.
      await page.goto(`${origin}/#/`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /create a session/i }).waitFor();
      const landing = await layout(page);
      assert.equal(entry.title?.fontFamily, landing.title?.fontFamily, `${viewport.name}: title font differs`);
      assert.equal(entry.title?.fontSize, landing.title?.fontSize, `${viewport.name}: title size differs`);

      // A changed configured hash locks the browser again.
      await page.evaluate(([unlockKey]) => localStorage.setItem(unlockKey, '0'.repeat(64)), [UNLOCK_KEY]);
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByLabel('Site password').waitFor();
      await context.close();
    });
  }

  await t.test('casting companion shares the site unlock', async () => {
    const viewport = VIEWPORTS[0];
    const context = await openContext(browser, viewport);
    const page = await context.newPage();
    await page.goto(`${origin}/#/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').waitFor();
    const consoleType = await gateType(page);
    await page.goto(`${origin}/casting`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').waitFor();
    assert.deepEqual(await gateType(page), consoleType, 'the casting gate type differs from the console gate');
    assert.equal(await page.locator('#casting-app').isVisible(), false, 'casting content is visible while locked');
    const entry = await layout(page);
    assert.ok(entry.overflowX <= 0, 'casting gate overflows horizontally');
    assertReadableControl(entry.button, viewport, 'casting Unlock button');
    await shot(page, 'casting-entry');

    await page.getByLabel('Site password').fill(TEST_PASSWORD.toUpperCase());
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.waitForLoadState('networkidle');
    await page.locator('#casting-app').waitFor({ state: 'visible' });
    assert.equal(await page.getByLabel('Site password').count(), 0, 'casting stayed locked after the unlock');
    await shot(page, 'casting-continued');

    await page.goto(`${origin}/#/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /create a session/i }).waitFor();
    assert.equal(await page.getByLabel('Site password').count(), 0, 'the console stayed locked after the casting unlock');
    await context.close();
  });

  await t.test('enlarged text at 320px stays inside the screen', async () => {
    const viewport = { name: 'enlarged-320', width: 320, height: 640, motion: 'reduce' };
    const context = await openContext(browser, viewport);
    const page = await context.newPage();
    await page.goto(`${origin}/#/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').waitFor();
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '32px',
      'the enlarged case must use a 200% root font size');
    await page.keyboard.press('Tab');
    await page.keyboard.type('wolf pack 8');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').filter({ hasText: 'Incorrect site password' }).waitFor();
    const entry = await layout(page);
    await shot(page, 'enlarged-320-incorrect');
    assert.ok(entry.overflowX <= 0, `enlarged text: horizontal overflow ${entry.overflowX}px`);
    assert.ok(entry.title.left >= 0 && entry.title.right <= viewport.width, 'enlarged text: the title is clipped');
    assertReadableControl(entry.field, viewport, 'password field');
    assertReadableControl(entry.button, viewport, 'Unlock button');
    assertReadableControl(entry.help, viewport, 'GM help line');
    assertReadableControl(entry.alert, viewport, 'incorrect password message');
    for (const [label, control] of [['password field', entry.field], ['Unlock button', entry.button],
      ['GM help line', entry.help], ['incorrect password message', entry.alert]]) {
      assert.ok(control.right <= entry.panel.right, `enlarged text: the ${label} spills out of the entry panel`);
    }

    // Unlocked, the landing behind the gate shares its title and must fit too.
    await page.getByLabel('Site password').fill(TEST_PASSWORD);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /create a session/i }).waitFor();
    const landing = await page.evaluate(() => ({
      fontSize: getComputedStyle(document.documentElement).fontSize,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      controls: [...document.querySelectorAll('.landing__title-line, .landing button, .landing input, .landing a[href]')]
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return { label: element.textContent?.trim() || element.id, left: rect.left, right: rect.right };
        }),
    }));
    await shot(page, 'enlarged-320-landing');
    assert.equal(landing.fontSize, '32px', 'the enlarged landing must keep the 200% root font size');
    assert.ok(landing.overflowX <= 0, `enlarged landing: horizontal overflow ${landing.overflowX}px`);
    assert.ok(landing.controls.length >= 4, 'enlarged landing: the title and controls were not found');
    for (const control of landing.controls) {
      assert.ok(control.left >= 0 && control.right <= viewport.width,
        `enlarged landing: "${control.label}" spans ${control.left}-${control.right}px of ${viewport.width}px`);
    }
    await context.close();
  });

  await t.test('the unlocked landing keeps its readouts and top line clear at wide, phone and short sizes', async () => {
    const cases = [
      { width: 1440, height: 900, rootFont: '16px' },
      { width: 1440, height: 900, rootFont: '32px' },
      { width: 1920, height: 1080, rootFont: '32px' },
      { width: 320, height: 640, rootFont: '32px' },
      { width: 390, height: 844, rootFont: '32px' },
      { width: 568, height: 320, rootFont: '16px' },
      { width: 568, height: 320, rootFont: '32px' },
      { width: 667, height: 320, rootFont: '16px' },
      { width: 667, height: 320, rootFont: '32px' },
      { width: 768, height: 1024, rootFont: '32px' },
    ];
    const context = await openContext(browser, { ...cases[0], motion: 'reduce' });
    const page = await context.newPage();
    await page.goto(`${origin}/#/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').fill(TEST_PASSWORD);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /create a session/i }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const failures = [];
    for (const { width, height, rootFont } of cases) {
      const name = `${width}x${height} at ${rootFont === '32px' ? '200%' : 'normal'} text`;
      await page.setViewportSize({ width, height });
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, rootFont);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const landing = await page.evaluate(() => {
        const box = (element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return { left, right, top, bottom };
        };
        return {
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          readouts: [...document.querySelectorAll('.arrival-readout')].map((panel) => {
            // The label's rendered text, not its box: an unbreakable word can overflow the box.
            const text = document.createRange();
            text.selectNodeContents(panel.querySelector('.arrival-readout__label'));
            return {
              label: panel.querySelector('.arrival-readout__label')?.textContent?.trim(),
              panel: box(panel),
              value: box(panel.querySelector('.arrival-readout__value > span')),
              labelText: box(text),
            };
          }),
          topline: [...document.querySelectorAll('.arrival-topline > span')]
            .filter((span) => getComputedStyle(span).display !== 'none').map(box),
          toplineFont: Number.parseFloat(getComputedStyle(document.querySelector('.arrival-topline')).fontSize),
          chrome: [...document.querySelectorAll('.app-header .indicator, .app-header .settings-button')]
            .map((element) => ({ label: element.getAttribute('aria-label') || element.textContent?.trim(), ...box(element) })),
        };
      });
      await shot(page, `landing-${width}x${height}-${rootFont === '32px' ? '200' : 'normal'}`);
      assert.equal(landing.readouts.length, 4, `${name}: the arrival readouts were not found`);
      assert.ok(landing.topline.length >= 1 && landing.chrome.length === 2, `${name}: the top line or chrome is missing`);
      if (landing.overflowX > 0) failures.push(`${name}: the landing scrolls sideways by ${landing.overflowX}px`);
      for (const { label, panel, value, labelText } of landing.readouts) {
        for (const [part, extent] of [['value', value], ['label', labelText]]) {
          if (extent.left < panel.left - 0.5 || extent.right > panel.right + 0.5) {
            failures.push(`${name}: the "${label}" ${part} spans ${Math.round(extent.left)}-${Math.round(extent.right)}px, `
              + `outside its panel at ${Math.round(panel.left)}-${Math.round(panel.right)}px`);
          }
        }
      }
      // Side by side, the two top-line labels need a gap clearly wider than a word space
      // (two character cells), or they read as one run of text.
      const [lead, status] = landing.topline;
      if (status && lead.top < status.bottom && status.top < lead.bottom
        && status.left - lead.right < 2 * landing.toplineFont) {
        failures.push(`${name}: the top-line labels run together, ${Math.round(status.left - lead.right)}px apart`);
      }
      for (const line of landing.topline) {
        for (const control of landing.chrome) {
          if (line.left < control.right && control.left < line.right && line.top < control.bottom && control.top < line.bottom) {
            failures.push(`${name}: the ${control.label} control covers the Operation New Eden top line`);
          }
        }
      }
    }
    assert.deepEqual(failures, [], `the landing layout faults:\n${failures.join('\n')}`);
    await context.close();
  });

  await t.test('a published review page shows only the gate in the console typography', async () => {
    const viewport = VIEWPORTS[0];
    const context = await openContext(browser, viewport);
    const page = await context.newPage();
    await page.goto(`${origin}/#/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').waitFor();
    const consoleType = await gateType(page);
    await page.goto(`${origin}/pc01-review.html`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').waitFor({ timeout: 5_000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll('#root > :not(.site-access)').length), 0,
      'review content renders beside the gate');
    assert.deepEqual(await gateType(page), consoleType, 'the review page gate type differs from the console gate');
    const entry = await layout(page);
    assert.ok(entry.overflowX <= 0, 'the review page gate overflows horizontally');
    await shot(page, 'review-entry');
    await context.close();
  });
});
