// Rendered 200% text check for the shared console workspace frame (#450).
// It loads the built app with a prepared, offline session (no authentication,
// no Firebase traffic) and measures real layout boxes in Chromium.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import test from 'node:test';
import {preview} from 'vite';
import {chromium} from 'playwright';

const EVIDENCE = resolve(process.env.CONSOLE_TEXT_EVIDENCE_DIR ?? '/tmp/console-large-text');
const STAMP = '2026-01-01T00:00:00.000Z';
const UID = 'console-text-player';
const PHONE = {width: 390, height: 844};

function preparedSession(roleId, {shuttleControl} = {}) {
  return {
    session: {
      id: 'console-text', name: 'Console text review', phase: 'active', currentTurn: 3,
      ownerUid: UID, createdAt: STAMP, updatedAt: STAMP,
      activeRoleIds: ['admiral', 'shepherd-scientist', 'quellon-captain', 'quellon-explorer'],
      activeVesselIds: ['aegis', 'shepherd', 'quellon'],
      ...(shuttleControl ? {shuttleControl} : {}),
    },
    me: {uid: UID, sessionId: 'console-text', displayName: 'Text reviewer', role: 'player',
      seatId: roleId, assignedRoleId: roleId, activeConsoleRoleId: roleId, joinedAt: STAMP},
    seats: [], gmInstance: null, gmAccessAuthenticatedAt: null, pendingCommands: [], mode: 'console',
    lastRoute: '/console', awayMissionHandPointers: [], awayMissionHands: [],
  };
}

const PAGES = [
  {
    name: 'hummingbird-shuttle', route: '/shuttles/hummingbird',
    // The held craft shows its real hand-off and retarget selects.
    state: preparedSession('quellon-explorer', {shuttleControl: {hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: UID, holderUid: UID, revision: 1,
    }}}),
    ready: '.console-workspace select',
  },
  {
    name: 'shepherd-scientist-ship', route: '/ships/shepherd/roles/shepherd-scientist',
    state: preparedSession('shepherd-scientist'),
    ready: '.console-workspace .jump-drive',
  },
];

// Headings, telemetry and controls are what a player must be able to read and reach.
const WATCHED = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', '.console-workspace__eyebrow',
  'dt', 'dd', 'button', 'select', 'input', 'textarea', 'label', 'a[href]',
].join(',');

async function measureClipping(page) {
  return page.evaluate((watched) => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).trim().split(/\s+/).join('.')}` : ''} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 48)}"`;
    const visible = (element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      // Screen-reader-only text is deliberately clipped to one pixel.
      return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 2 && box.height > 2;
    };
    const frames = [...document.querySelectorAll('.console-workspace')].filter(visible);
    if (frames.length === 0) problems.push('no visible .console-workspace frame');
    for (const frame of frames) {
      if (frame.scrollWidth > frame.clientWidth + 1) {
        problems.push(`frame ${describe(frame).slice(0, 60)} hides ${frame.scrollWidth - frame.clientWidth}px of content`);
      }
      for (const element of frame.querySelectorAll(watched)) {
        if (!visible(element)) continue;
        const box = element.getBoundingClientRect();
        // Every clipping box from the element up to and including the frame must contain it.
        for (let clip = element.parentElement; clip; clip = clip.parentElement) {
          const overflow = getComputedStyle(clip).overflowX;
          if (overflow !== 'visible') {
            const bounds = clip.getBoundingClientRect();
            if (box.left < bounds.left - 1 || box.right > bounds.right + 1) {
              problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)} outside clip ${clip.tagName.toLowerCase()}.${String(clip.className).trim().split(/\s+/)[0]} ${Math.round(bounds.left)}-${Math.round(bounds.right)}`);
              break;
            }
          }
          if (clip === frame) break;
        }
        const style = getComputedStyle(element);
        const ownClip = style.overflowX !== 'visible' || style.textOverflow === 'ellipsis';
        if (ownClip && element.tagName !== 'SELECT' && element.tagName !== 'INPUT' &&
          element.scrollWidth > element.clientWidth + 1) {
          problems.push(`${describe(element)} truncates its own text (${element.scrollWidth}px in ${element.clientWidth}px)`);
        }
      }
    }
    if (document.documentElement.scrollWidth > innerWidth) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    return problems;
  }, WATCHED);
}

test('console pages keep headings, telemetry and controls inside the workspace frame at 390x844 with 200% text', async () => {
  assert.ok(existsSync('dist/index.html'), 'Build the web app first (npm run test:console-text:browser builds it).');
  await mkdir(EVIDENCE, {recursive: true});
  const server = await preview({logLevel: 'silent', preview: {host: '127.0.0.1', port: 0, strictPort: false}});
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({headless: true});
  const failures = [];
  try {
    for (const target of PAGES) {
      const context = await browser.newContext({viewport: PHONE, deviceScaleFactor: 1,
        serviceWorkers: 'block', reducedMotion: 'reduce'});
      try {
        await context.addInitScript((state) => {
          const now = Date.now();
          localStorage.setItem('dow-new-eden-session-waiver',
            JSON.stringify({acknowledgedAt: now, termsVersion: 'code-of-conduct-v1'}));
          localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({choice: 'reduce', acknowledgedAt: now}));
          Object.defineProperty(Navigator.prototype, 'onLine', {configurable: true, get: () => false});
          localStorage.setItem('dow-new-eden-session', JSON.stringify({state, version: 1}));
        }, target.state);
        await context.route('**/*', (route) => new URL(route.request().url()).origin === origin
          ? route.continue() : route.abort('internetdisconnected'));
        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${origin}/#${target.route}`);
        await page.locator(target.ready).first().waitFor({state: 'visible', timeout: 15_000});
        await page.evaluate(async () => {
          document.documentElement.style.fontSize = '32px';
          await document.fonts.ready;
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        });
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '32px',
          'the enlarged case must use a 200% root font size');
        await page.screenshot({path: `${EVIDENCE}/${target.name}-390x844-root32.png`, fullPage: true});
        const problems = await measureClipping(page);
        if (problems.length > 0) failures.push(`${target.name}:\n  ${problems.join('\n  ')}`);
        assert.deepEqual(pageErrors, [], `${target.name} raised page errors`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.httpServer.close(done));
  }
  assert.deepEqual(failures, [], `Clipped console content at 390x844, 32px root:\n${failures.join('\n')}`);
});
