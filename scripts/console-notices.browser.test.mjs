// Rendered check: the communication error and the airspace handoff notice can
// be on screen at once, and at every console size they must stack without their
// boxes overlapping (#536 review, #550). It mounts the real components through
// Vite with the turn-phase transport stubbed, so no fleet link is needed.
// Run: node --test scripts/console-notices.browser.test.mjs
// CONSOLE_NOTICES_EVIDENCE_DIR=<dir> also saves a screenshot per size.
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {createServer as createNetServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createServer} from 'vite';
import {chromium} from 'playwright';

const SIZES = [
  {name: 'phone', width: 390, height: 844},
  {name: 'desktop', width: 1440, height: 900},
  {name: 'short-landscape', width: 844, height: 390},
];
const COORDINATOR = /src\/components\/TurnPhaseCoordinator\.tsx$/;
const STUBS = {
  sessionService: `export const beginOpenAirspacePhase = () => Promise.reject(Object.assign(
    new Error('stub'), {code: 'functions/failed-precondition', details: {commandError: 'invalid-phase'}}));`,
  firestore: `export const subscribeWolfAttackMemberView = (_id, receive) => { receive(null); return () => {}; };`,
};
const HARNESS_PAGE = '/__console-notices.html';

/** Replaces the coordinator's fleet-link modules and serves an empty page with the dev preamble. */
const noticeHarness = {
  name: 'console-notices-harness',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer || !COORDINATOR.test(importer)) return null;
    const stub = Object.keys(STUBS).find(name => new RegExp(`lib/${name}(\\.ts)?$`).test(source));
    return stub ? `\0console-notices-stub:${stub}` : null;
  },
  load(id) {
    return id.startsWith('\0console-notices-stub:') ? STUBS[id.slice('\0console-notices-stub:'.length)] : null;
  },
  configureServer(server) {
    server.middlewares.use(HARNESS_PAGE, async (_request, response) => {
      const page = '<!doctype html><html lang="en"><head><meta charset="UTF-8" />' +
        '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" /></head>' +
        '<body><div id="root"></div></body></html>';
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(await server.transformIndexHtml(HARNESS_PAGE, page));
    });
  },
};

async function freePort() {
  const server = createNetServer();
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const {port} = server.address();
  await new Promise(done => server.close(done));
  return port;
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test('the communication error and the airspace notice stack without overlapping', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'console-notices-vite-'));
  const port = await freePort();
  const server = await createServer({
    configFile: resolve('vite.config.ts'),
    cacheDir,
    logLevel: 'error',
    plugins: [noticeHarness],
    server: {host: '127.0.0.1', port, strictPort: true, hmr: false},
  });
  const evidence = process.env.CONSOLE_NOTICES_EVIDENCE_DIR;
  if (evidence) await mkdir(evidence, {recursive: true});
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch();
    for (const size of SIZES) {
      const context = await browser.newContext({viewport: {width: size.width, height: size.height}, deviceScaleFactor: 1});
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${port}${HARNESS_PAGE}`);
      await page.evaluate(async () => {
        const {mountConsoleNotices} = await import('/scripts/console-notices-harness.tsx');
        mountConsoleNotices(document.getElementById('root'));
      });
      const error = page.getByRole('alert');
      const notice = page.getByRole('status');
      await error.waitFor();
      await notice.waitFor();
      const errorBox = await error.boundingBox();
      const noticeBox = await notice.boundingBox();
      if (evidence) await page.screenshot({path: join(evidence, `console-notices-${size.name}.png`)});
      const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const label = `${size.name} ${size.width}x${size.height}`;
      assert.ok(errorBox && noticeBox, `${label}: both notices render`);
      assert.ok(!overlaps(errorBox, noticeBox),
        `${label}: notices overlap (error ${JSON.stringify(errorBox)}, airspace ${JSON.stringify(noticeBox)})`);
      for (const [name, box] of [['error', errorBox], ['airspace', noticeBox]]) {
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height,
          `${label}: the ${name} notice stays inside the viewport (${JSON.stringify(box)})`);
      }
      assert.ok(horizontalOverflow <= 0, `${label}: no horizontal overflow (${horizontalOverflow}px)`);
      await context.close();
    }
  } finally {
    await browser?.close();
    await server.close();
    await rm(cacheDir, {recursive: true, force: true});
  }
});
