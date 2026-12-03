// Rendered check (#461 story 49): with the station-loss notice up, every station
// on the chooser can still be reached. Each station link is scrolled into view
// and must then be the element under its own centre, not the notice, at a
// narrow phone, a wide desktop and a short landscape screen. It mounts the
// real chooser and notice through Vite; no fleet link is needed.
// Run: node --test scripts/station-reselect-notice.browser.test.mjs
// STATION_RESELECT_EVIDENCE_DIR=<dir> also saves a screenshot per size.
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {createServer as createNetServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createServer} from 'vite';
import {chromium} from 'playwright';

const SIZES = [
  {name: 'phone', width: 375, height: 812},
  {name: 'desktop', width: 1440, height: 900},
  {name: 'short-landscape', width: 740, height: 360},
];
const HARNESS_PAGE = '/__station-reselect-notice.html';

const harnessPage = {
  name: 'station-reselect-notice-harness',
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

test('every station on the chooser stays reachable under the station-loss notice', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'station-reselect-vite-'));
  const port = await freePort();
  const server = await createServer({
    configFile: resolve('vite.config.ts'),
    cacheDir,
    logLevel: 'error',
    plugins: [harnessPage],
    server: {host: '127.0.0.1', port, strictPort: true, hmr: false},
  });
  const evidence = process.env.STATION_RESELECT_EVIDENCE_DIR;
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
        const {mountStationReselectNotice} = await import('/scripts/station-reselect-notice-harness.tsx');
        mountStationReselectNotice(document.getElementById('root'));
      });
      const label = `${size.name} ${size.width}x${size.height}`;
      const notice = page.getByRole('alert');
      await notice.waitFor();
      await page.getByRole('heading', {name: 'Stations and consoles'}).waitFor();
      if (evidence) await page.screenshot({path: join(evidence, `station-reselect-${size.name}.png`)});
      const noticeBox = await notice.boundingBox();
      assert.ok(noticeBox && noticeBox.y >= 0 && noticeBox.y + noticeBox.height <= size.height,
        `${label}: the notice stays inside the viewport (${JSON.stringify(noticeBox)})`);
      // Every station link on the chooser: ship, shuttle, union, Press and replacement stations.
      const stations = page.locator('main a[href^="/ships/"], main a[href^="/shuttles/"], main a[href^="/union/"], ' +
        'main a[href^="/replacement/"], main a[href^="/press"]');
      const count = await stations.count();
      assert.ok(count > 5, `${label}: the chooser lists its stations (${count})`);
      const covered = [];
      for (let index = 0; index < count; index += 1) {
        const station = stations.nth(index);
        await station.scrollIntoViewIfNeeded();
        const reachable = await station.evaluate((link) => {
          for (const block of ['nearest', 'center', 'start', 'end']) {
            link.scrollIntoView({block, inline: 'nearest'});
            const box = link.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height / 2, 16));
            if (hit && link.contains(hit)) return true;
          }
          return false;
        });
        if (!reachable) covered.push(await station.getAttribute('href') ?? `#${index}`);
      }
      assert.deepEqual(covered, [], `${label}: stations the notice covers wherever they are scrolled`);
      const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(horizontalOverflow <= 0, `${label}: no horizontal overflow (${horizontalOverflow}px)`);
      await context.close();
    }
  } finally {
    await browser?.close();
    await server.close();
    await rm(cacheDir, {recursive: true, force: true});
  }
});
