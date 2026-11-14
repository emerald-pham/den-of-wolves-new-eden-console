// Focused rendered check for the site access gate on the built candidate.
// Loopback hosts are ungated, so each page sets the local force-on switch with
// a test password hash. Run `npm run build` first; screenshots go to
// SITE_ACCESS_SCREENSHOT_DIR when it is set.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = process.cwd();
const FORCE_KEY = 'dow-site-access-force';
const UNLOCK_KEY = 'dow-site-unlock';
// Test-only password "wolf pack 7"; the hash was computed with Node's crypto.
const TEST_PASSWORD = 'Wolf Pack 7';
const TEST_PASSWORD_HASH = '53fc70b1aa647f248b02f5abd2b5d2e0d547c3421570537e808812877cb331d5';
const SHOTS = process.env.SITE_ACCESS_SCREENSHOT_DIR;
const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844, motion: 'reduce' },
  { name: 'desktop', width: 1440, height: 900, motion: 'no-preference' },
  { name: 'short-landscape', width: 844, height: 390, motion: 'reduce' },
];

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
        left: rect.left, right: rect.right, width: rect.width, height: rect.height,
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
      alert: box('[role="alert"]'),
      links: document.querySelectorAll('a[href]').length,
      runningAnimations: document.getAnimations().filter((animation) => animation.playState === 'running').length,
    };
  });
}

function assertReadableControl(control, viewport, label) {
  assert.ok(control, `${viewport.name}: ${label} is missing`);
  assert.ok(control.left >= 0 && control.right <= viewport.width, `${viewport.name}: ${label} is clipped horizontally`);
  assert.equal(control.visibility, 'visible', `${viewport.name}: ${label} is hidden`);
  assert.ok(control.fontSize >= 12, `${viewport.name}: ${label} text is ${control.fontSize}px`);
}

test('site access gate renders, rejects, unlocks and continues on the built candidate', async (t) => {
  assert.ok(existsSync(resolve(ROOT, 'dist/index.html')), 'Run npm run build before this check.');
  const server = await preview({
    configFile: resolve(ROOT, 'vite.config.ts'),
    preview: { host: '127.0.0.1', port: 0, strictPort: false },
    logLevel: 'silent',
  });
  const address = server.httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await new Promise((done) => server.httpServer.close(done));
  });

  for (const viewport of VIEWPORTS) {
    await t.test(viewport.name, async () => {
      const context = await openContext(browser, viewport);
      const page = await context.newPage();
      await page.goto(`${origin}/#/no-such-route`, { waitUntil: 'networkidle' });

      const field = page.getByLabel('Site password');
      await field.waitFor();
      await page.getByText('Ask your GM for the site password.').waitFor();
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
    await page.goto(`${origin}/casting`, { waitUntil: 'networkidle' });
    await page.getByLabel('Site password').waitFor();
    assert.equal(await page.locator('#casting-app').isVisible(), false, 'casting content is visible while locked');
    const entry = await layout(page);
    assert.ok(entry.overflowX <= 0, 'casting gate overflows horizontally');
    assertReadableControl(entry.button, viewport, 'casting Unlock button');
    await shot(page, 'casting-entry');

    await page.getByLabel('Site password').fill(TEST_PASSWORD);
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
});
