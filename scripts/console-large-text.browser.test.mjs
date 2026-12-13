// Rendered 200% text check for the shared console workspace frame (#450), the
// readability of what it wraps (#546), narrow phones and text-size changes made
// after the page has loaded (#555), and titles after a rotation (#563). It loads
// the built app with a prepared, offline session (no authentication, no Firebase traffic) and
// measures real layout boxes in Chromium.
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {inflateSync} from 'node:zlib';
import {resolve} from 'node:path';
import test, {after, before} from 'node:test';
import {preview} from 'vite';
import {chromium, webkit} from 'playwright';
import {optionalProofEngine} from './proof-tooling-browser-lifecycle.mjs';
import {withViteCacheServer} from './vite-cache-server.mjs';
import {READABLE_TEXT, measureWordBreaks, shownSplit, unhyphenatedSplits} from './large-text-measure.mjs';
import {CONTRAST_SAMPLER_SOURCE, contrastRatio, decodePng as decodeScreenshot, measureContrast, parseColour} from './render-contrast.mjs';

const EVIDENCE = resolve(process.env.CONSOLE_TEXT_EVIDENCE_DIR ?? '/tmp/console-large-text');
const STAMP = '2026-01-01T00:00:00.000Z';
const UID = 'console-text-player';
const PHONE = {width: 390, height: 844};
const NARROW_PHONE = {width: 320, height: 844};

function preparedSession(roleId, {shuttleControl, shuttleDockings} = {}) {
  return {
    session: {
      id: 'console-text', name: 'Console text review', phase: 'active', currentTurn: 3,
      ownerUid: UID, createdAt: STAMP, updatedAt: STAMP,
      activeRoleIds: ['admiral', 'shepherd-scientist', 'quellon-captain', 'quellon-explorer'],
      activeVesselIds: ['aegis', 'shepherd', 'quellon'],
      ...(shuttleControl ? {shuttleControl} : {}),
      ...(shuttleDockings ? {shuttleDockings} : {}),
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
    name: 'endeavour-shuttle', route: '/shuttles/endeavour',
    state: preparedSession('shepherd-scientist', {shuttleControl: {endeavour: {
      shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: UID, holderUid: UID, revision: 1,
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

// Words a player reads as one label: jump stage labels, status readouts and table headers.
const WHOLE_WORD_LABELS = ['.jump-drive__power-scale span', '.jump-drive__telemetry span', 'dt', 'th'].join(',');
// Headings and buttons may break a word only where a hyphen is shown.
const HEADINGS_AND_BUTTONS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', '.console-workspace__eyebrow', 'button'].join(',');
// Everything a player reads as a heading, control or label.
const HEADINGS_CONTROLS_AND_LABELS = [WHOLE_WORD_LABELS, HEADINGS_AND_BUTTONS, 'label'].join(',');

// Width a select needs to show an option as its current choice: the same control,
// sized to that one option, measured by the engine outside the page layout.
async function measureSelectChoices(page, {allOptions, selects = '.console-workspace select'}) {
  return page.evaluate(({allOptions, selects}) => {
    const results = [];
    for (const select of document.querySelectorAll(selects)) {
      const box = select.getBoundingClientRect();
      if (getComputedStyle(select).display === 'none' || box.width <= 2) continue;
      const style = getComputedStyle(select);
      const options = allOptions ? [...select.options] : [select.options[select.selectedIndex]].filter(Boolean);
      for (const option of options) {
        const probe = document.createElement('select');
        probe.append(new Option(option.text));
        for (const property of ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch',
          'font-variant', 'line-height', 'letter-spacing', 'text-transform', 'box-sizing', 'appearance',
          'padding-left', 'padding-right', 'border-left-width', 'border-right-width', 'border-left-style', 'border-right-style']) {
          probe.style.setProperty(property, style.getPropertyValue(property));
        }
        Object.assign(probe.style, {position: 'absolute', left: '0', top: '0', width: 'auto', minWidth: '0', maxWidth: 'none'});
        document.body.append(probe);
        const needed = probe.getBoundingClientRect().width;
        probe.remove();
        const name = select.getAttribute('aria-label') ?? (select.labels?.[0]?.firstChild?.textContent.trim() || select.id);
        results.push({select: name, choice: option.text, needed: Math.round(needed), shown: Math.round(box.width)});
      }
    }
    return results;
  }, {allOptions, selects});
}

const truncatedChoices = (choices) => choices.filter(({needed, shown}) => needed > shown + 0.5)
  .map(({select, choice, needed, shown}) => `select "${select}" cuts "${choice}" (${needed}px needed, ${shown}px shown)`);

// Chooses `choice` in the select named `selectName` the way a player's pick reaches
// React, then reports where that choice can be read in full on screen: inside the
// closed select, and in any other text near it (its fieldset) whose every character
// is drawn inside the viewport and inside each clipping box around it.
async function chooseAndFindChoice(page, selectName, choice) {
  return page.evaluate(async ({selectName, choice}) => {
    const select = document.querySelector(`.console-workspace select[aria-label="${selectName}"]`);
    if (!select) return {error: `no select "${selectName}"`};
    const option = [...select.options].find(({text}) => text === choice);
    if (!option) return {error: `select "${selectName}" has no option "${choice}" (has ${[...select.options].map(({text}) => text).join(', ')})`};
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value);
    select.dispatchEvent(new Event('change', {bubbles: true}));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const chosen = select.options[select.selectedIndex]?.text;
    const style = getComputedStyle(select);
    const probe = document.createElement('select');
    probe.append(new Option(choice));
    for (const property of ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch',
      'font-variant', 'line-height', 'letter-spacing', 'text-transform', 'box-sizing', 'appearance',
      'padding-left', 'padding-right', 'border-left-width', 'border-right-width', 'border-left-style', 'border-right-style']) {
      probe.style.setProperty(property, style.getPropertyValue(property));
    }
    Object.assign(probe.style, {position: 'absolute', left: '0', top: '0', width: 'auto', minWidth: '0', maxWidth: 'none'});
    document.body.append(probe);
    const needed = Math.round(probe.getBoundingClientRect().width);
    probe.remove();
    const shown = Math.round(select.getBoundingClientRect().width);
    const readouts = [];
    const near = select.closest('fieldset') ?? select.parentElement;
    const walker = document.createTreeWalker(near, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const holder = node.parentElement;
      if (holder.closest('select') || !holder.checkVisibility({visibilityProperty: true})) continue;
      const at = node.data.indexOf(choice);
      if (at < 0) continue;
      let drawn = true;
      for (let index = at; index < at + choice.length && drawn; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        if (!rect || (rect.width === 0 && choice[index - at].trim())) { drawn = false; break; }
        if (rect.left < -0.5 || rect.right > innerWidth + 0.5) drawn = false;
        for (let clip = holder; clip && drawn; clip = clip.parentElement) {
          if (getComputedStyle(clip).overflowX === 'visible') continue;
          const bounds = clip.getBoundingClientRect();
          if (rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5) drawn = false;
        }
      }
      readouts.push({tag: holder.tagName.toLowerCase(), drawn});
    }
    return {chosen, needed, shown, readouts};
  }, {selectName, choice});
}

const scoutTaxiFontSize = (page) => page.evaluate(() => {
  const button = document.querySelector('.scout-taxi-courier .scout-request__submit');
  return button ? Number.parseFloat(getComputedStyle(button).fontSize) : null;
});

// The coordinate digit bank and each stepper inside it stay within the jump drive's content box.
async function measureDigitBank(page) {
  return page.evaluate(() => {
    const problems = [];
    for (const drive of document.querySelectorAll('.console-workspace .jump-drive')) {
      const bank = drive.querySelector('.jump-drive__digit-bank');
      if (!bank) continue;
      const style = getComputedStyle(drive);
      const outer = drive.getBoundingClientRect();
      const left = outer.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const right = outer.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      const span = (box) => `${Math.round(box.left)}-${Math.round(box.right)}`;
      const content = `${Math.round(left)}-${Math.round(right)}`;
      const bankBox = bank.getBoundingClientRect();
      if (bankBox.left < left - 0.5 || bankBox.right > right + 0.5) {
        problems.push(`digit bank spans ${span(bankBox)} outside the jump drive content ${content}`);
      }
      for (const digit of bank.querySelectorAll('.jump-drive__digit')) {
        const cell = digit.getBoundingClientRect();
        for (const control of digit.querySelectorAll('button')) {
          const box = control.getBoundingClientRect();
          if (box.left < cell.left - 0.5 || box.right > cell.right + 0.5 || box.right > right + 0.5) {
            problems.push(`digit control "${control.getAttribute('aria-label') ?? control.textContent}" spans ${span(box)} outside its digit ${span(cell)} or the jump drive content ${content}`);
          }
        }
      }
    }
    return problems;
  });
}

let server;
let origin;
let browser;

before(async () => {
  assert.ok(existsSync('dist/index.html'), 'Build the web app first (npm run test:console-text:browser builds it).');
  await mkdir(EVIDENCE, {recursive: true});
  server = await preview({logLevel: 'silent', preview: {host: '127.0.0.1', port: 0, strictPort: false}});
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
  // Headless Chromium on Linux hints fonts fully and rounds every glyph advance to a whole
  // pixel, so CI painted the SF Mono-width face at 0.620em instead of 0.618em. Fractional
  // advances, as Chromium paints on macOS and as Safari lays text out, keep the measured widths
  // faithful on every runner. The flag has no effect off Linux.
  browser = await chromium.launch({headless: true, args: ['--font-render-hinting=none']});
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((done) => server.httpServer.close(done));
});

async function setRootFontSize(page, size) {
  await page.evaluate(async (size) => {
    document.documentElement.style.fontSize = size;
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, size);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), size,
    `the case must use a ${size} root font size`);
}

// Opens one prepared console page at a viewport, runs `check`, and fails on page errors.
// `rootFontSize` applies a text size from the first layout, as a player's own setting
// does: Chromium does not re-evaluate a rem container query when only the root font
// changes later and the container keeps its width.
// `withoutChoices` leaves the named first-visit choices ('waiver', 'motion') unmade,
// so their gates show. `sfMonoWidth` paints the monospace stack at SF Mono's advance,
// as Safari and iOS do (see sfMonoWidthFace). `engine` is a launched browser (Chromium by default).
async function withConsolePage(target, viewport, check,
  {rootFontSize, withoutChoices = [], sfMonoWidth = false, engine = browser} = {}) {
  const context = await engine.newContext({viewport, deviceScaleFactor: 1,
    serviceWorkers: 'block', reducedMotion: 'reduce'});
  try {
    if (sfMonoWidth) {
      await context.addInitScript((css) => {
        const apply = () => {
          const style = document.createElement('style');
          style.textContent = css;
          document.documentElement.append(style);
        };
        if (document.documentElement) apply();
        else new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          apply();
          observer.disconnect();
        }).observe(document, {childList: true});
      }, await sfMonoWidthFace());
    }
    if (rootFontSize) {
      await context.addInitScript((size) => {
        const apply = () => { document.documentElement.style.fontSize = size; };
        if (document.documentElement) apply();
        else new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          apply();
          observer.disconnect();
        }).observe(document, {childList: true});
      }, rootFontSize);
    }
    await context.addInitScript(({state, withoutChoices}) => {
      const now = Date.now();
      if (!withoutChoices.includes('waiver')) {
        localStorage.setItem('dow-new-eden-session-waiver',
          JSON.stringify({acknowledgedAt: now, termsVersion: 'code-of-conduct-v1'}));
      }
      if (!withoutChoices.includes('motion')) {
        localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({choice: 'reduce', acknowledgedAt: now}));
      }
      Object.defineProperty(Navigator.prototype, 'onLine', {configurable: true, get: () => false});
      localStorage.setItem('dow-new-eden-session', JSON.stringify({state, version: 1}));
    }, {state: target.state, withoutChoices});
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort('internetdisconnected'));
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${origin}/#${target.route}`);
    await page.locator(target.ready).first().waitFor({state: 'visible', timeout: 15_000});
    if (sfMonoWidth) await assertSfMonoWidth(page);
    await check(page);
    assert.deepEqual(pageErrors, [], `${target.name} raised page errors`);
  } finally {
    await context.close();
  }
}

test('console pages keep headings, telemetry and controls inside the workspace frame at 390x844 with 200% text', async () => {
  const failures = [];
  for (const target of PAGES) {
    await withConsolePage(target, PHONE, async (page) => {
      await setRootFontSize(page, '32px');
      await page.screenshot({path: `${EVIDENCE}/${target.name}-390x844-root32.png`, fullPage: true});
      const problems = await measureClipping(page);
      if (problems.length > 0) failures.push(`${target.name}:\n  ${problems.join('\n  ')}`);
    });
  }
  assert.deepEqual(failures, [], `Clipped console content at 390x844, 32px root:\n${failures.join('\n')}`);
});

test('at 390x844 with 200% text, stage and status labels keep whole words', async () => {
  const failures = [];
  for (const target of PAGES) {
    await withConsolePage(target, PHONE, async (page) => {
      await setRootFontSize(page, '32px');
      const split = (await measureWordBreaks(page, WHOLE_WORD_LABELS))
        .filter(({breaks, hyphenationPoints}) => breaks.some((at) => !hyphenationPoints.includes(at)));
      if (split.length > 0) failures.push(`${target.name}:\n  ${split.map(shownSplit).join('\n  ')}`);
    });
  }
  assert.deepEqual(failures, [], `Labels split mid-word at 390x844, 32px root:\n${failures.join('\n')}`);
});

test('at 390x844 with 200% text, stage labels keep their start, middle and end places along the power rail', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  await withConsolePage(shepherd, PHONE, async (page) => {
    await setRootFontSize(page, '32px');
    const placement = await page.evaluate(() => {
      const rail = document.querySelector('.console-workspace .jump-drive__power-rail').getBoundingClientRect();
      const [start, middle, end] = [...document.querySelectorAll('.console-workspace .jump-drive__power-scale span')]
        .map((label) => label.getBoundingClientRect());
      return {startOffset: Math.round(start.left - rail.left), endOffset: Math.round(rail.right - end.right),
        middleOffset: Math.round((middle.left + middle.right) / 2 - (rail.left + rail.right) / 2)};
    });
    assert.ok(Math.abs(placement.startOffset) <= 2 && Math.abs(placement.endOffset) <= 2 && Math.abs(placement.middleOffset) <= 2,
      `CHARGE starts, IGNITION centres and JUMP ends with the rail (offsets in px: ${JSON.stringify(placement)})`);
  });
});

test('at 390x844 with 200% text, headings and buttons break words only at hyphenation points', async () => {
  const failures = [];
  for (const target of PAGES) {
    await withConsolePage(target, PHONE, async (page) => {
      await setRootFontSize(page, '32px');
      const split = (await measureWordBreaks(page, HEADINGS_AND_BUTTONS))
        .filter(({breaks, hyphenationPoints}) => breaks.some((at) => !hyphenationPoints.includes(at)));
      if (split.length > 0) failures.push(`${target.name}:\n  ${split.map(shownSplit).join('\n  ')}`);
    });
  }
  assert.deepEqual(failures, [], `Headings or buttons split without a hyphen at 390x844, 32px root:\n${failures.join('\n')}`);
});

test('at 390x844 with 200% text, each select shows its current choice in full', async () => {
  const failures = [];
  for (const target of PAGES) {
    await withConsolePage(target, PHONE, async (page) => {
      await setRootFontSize(page, '32px');
      const cut = truncatedChoices(await measureSelectChoices(page, {allOptions: false}));
      if (cut.length > 0) failures.push(`${target.name}:\n  ${cut.join('\n  ')}`);
    });
  }
  assert.deepEqual(failures, [], `Select choices cut off at 390x844, 32px root:\n${failures.join('\n')}`);
});

// The longest docked ship name on the Shepherd's refuelling select.
const LONGEST_REFUEL_CHOICE = {select: 'Shuttle Bay refuelling', choice: 'R.S.S. Black Sheep'};

test('at 390x844 with 200% text, the longest ship name chosen for refuelling reads in full on screen', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  await withConsolePage(shepherd, PHONE, async (page) => {
    await setRootFontSize(page, '32px');
    const found = await chooseAndFindChoice(page, LONGEST_REFUEL_CHOICE.select, LONGEST_REFUEL_CHOICE.choice);
    assert.equal(found.error, undefined, found.error);
    assert.equal(found.chosen, LONGEST_REFUEL_CHOICE.choice, 'the refuelling select holds the chosen ship');
    const inSelect = found.needed <= found.shown + 0.5;
    const readout = found.readouts.some(({drawn}) => drawn);
    assert.ok(inSelect || readout,
      `"${LONGEST_REFUEL_CHOICE.choice}" needs ${found.needed}px in a ${found.shown}px select and no other ` +
      `text beside it shows it in full (${JSON.stringify(found.readouts)})`);
  }, {rootFontSize: '32px'});
});

test('at default text on 390 and 320 px phones, a chosen refuelling ship shows only in its select', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  for (const viewport of [PHONE, NARROW_PHONE]) {
    await withConsolePage(shepherd, viewport, async (page) => {
      await setRootFontSize(page, '16px');
      const found = await chooseAndFindChoice(page, LONGEST_REFUEL_CHOICE.select, LONGEST_REFUEL_CHOICE.choice);
      assert.equal(found.error, undefined, found.error);
      assert.ok(found.needed <= found.shown + 0.5,
        `${viewport.width}px: the select shows "${LONGEST_REFUEL_CHOICE.choice}" in full (${found.needed}px in ${found.shown}px)`);
      assert.deepEqual(found.readouts, [], `${viewport.width}px: default text adds no second readout of the choice`);
    });
  }
});

test('at default text on 390 and 320 px phones, no select cuts off any of its choices', async () => {
  const failures = [];
  for (const viewport of [PHONE, NARROW_PHONE]) {
    for (const target of PAGES) {
      await withConsolePage(target, viewport, async (page) => {
        await setRootFontSize(page, '16px');
        const cut = truncatedChoices(await measureSelectChoices(page, {allOptions: true}));
        if (cut.length > 0) failures.push(`${target.name} ${viewport.width}x${viewport.height}:\n  ${cut.join('\n  ')}`);
      });
    }
  }
  assert.deepEqual(failures, [], `Select choices cut off at default text:\n${failures.join('\n')}`);
});

test('at default text on 390 and 320 px phones, no heading, button or label splits a word', async () => {
  const failures = [];
  for (const viewport of [PHONE, NARROW_PHONE]) {
    for (const target of PAGES) {
      await withConsolePage(target, viewport, async (page) => {
        await setRootFontSize(page, '16px');
        const split = (await measureWordBreaks(page, HEADINGS_CONTROLS_AND_LABELS))
          .filter(({word, breaks}) => breaks.some((at) => !/[-\u2010\u00ad]/.test(word[at - 1])));
        if (split.length > 0) failures.push(`${target.name} ${viewport.width}x${viewport.height}:\n  ${split.map(shownSplit).join('\n  ')}`);
      });
    }
  }
  assert.deepEqual(failures, [], `Words split at default text:\n${failures.join('\n')}`);
});

test('the scout-taxi courier button text doubles with a 200% root font', async () => {
  const hummingbird = PAGES.find(({name}) => name === 'hummingbird-shuttle');
  await withConsolePage(hummingbird, PHONE, async (page) => {
    await setRootFontSize(page, '16px');
    const atDefault = await scoutTaxiFontSize(page);
    assert.ok(atDefault, 'the held Hummingbird shows the scout-taxi courier button');
    await setRootFontSize(page, '32px');
    const enlarged = await scoutTaxiFontSize(page);
    assert.ok(Math.abs(enlarged - atDefault * 2) < 0.1,
      `scout-taxi courier button text is ${enlarged}px at a 32px root and ${atDefault}px at 16px; it must double`);
  });
});

test('at 320x844 with default text, the coordinate digit bank fits inside the jump drive', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  await withConsolePage(shepherd, NARROW_PHONE, async (page) => {
    await setRootFontSize(page, '16px');
    await page.locator('.jump-drive').first().screenshot({path: `${EVIDENCE}/shepherd-jump-drive-320x844-root16.png`});
    assert.deepEqual(await measureDigitBank(page), [], 'digit bank at 320x844, 16px root');
  });
});

// The Shepherd with the SNN press shuttle docked beside its two starting shuttles,
// so the longest shuttle name can be chosen for refuelling.
const SHEPHERD_WITH_PRESS_SHUTTLE = {
  ...PAGES.find(({name}) => name === 'shepherd-scientist-ship'),
  name: 'shepherd-scientist-ship-with-press-shuttle',
  state: preparedSession('shepherd-scientist', {shuttleDockings: [
    {shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'SESSION START'},
    {shuttleId: 'black-sheep', shipId: 'shepherd', dockedAt: 'SESSION START'},
    {shuttleId: 'snn-press-shuttle', shipId: 'shepherd', dockedAt: 'SESSION START'},
  ]}),
};

test('at 320x844 with default text, the press-shuttle name chosen for refuelling reads in full on screen', async () => {
  const choice = 'SNN Independent Press Shuttle';
  await withConsolePage(SHEPHERD_WITH_PRESS_SHUTTLE, NARROW_PHONE, async (page) => {
    await setRootFontSize(page, '16px');
    const found = await chooseAndFindChoice(page, LONGEST_REFUEL_CHOICE.select, choice);
    assert.equal(found.error, undefined, found.error);
    assert.equal(found.chosen, choice, 'the refuelling select holds the press shuttle');
    assert.ok(found.needed <= found.shown + 0.5 || found.readouts.some(({drawn}) => drawn),
      `"${choice}" needs ${found.needed}px in a ${found.shown}px select and no other ` +
      `text beside it shows it in full (${JSON.stringify(found.readouts)})`);
  });
});

test('at 320x844 with 200% text, the refuelling controls keep whole words', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  await withConsolePage(shepherd, NARROW_PHONE, async (page) => {
    await setRootFontSize(page, '32px');
    assert.ok(await page.getByRole('button', {name: 'Proceed with refuelling'}).isVisible(),
      'the Shepherd shows its refuelling button');
    const split = (await measureWordBreaks(page, HEADINGS_CONTROLS_AND_LABELS))
      .filter(({word, breaks}) => /refuel/i.test(word) && breaks.some((at) => !/[-\u2010\u00ad]/.test(word[at - 1])));
    assert.deepEqual(split.map(shownSplit), [], 'refuelling words split at 320x844, 32px root');
  });
});

// Every visible box inside the jump drive and the refuelling controls, relative to
// its own frame, with the refuelling choice made after the text size is set.
async function textSizeLayout(page) {
  await chooseAndFindChoice(page, LONGEST_REFUEL_CHOICE.select, LONGEST_REFUEL_CHOICE.choice);
  return page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const refuel = document.querySelector('.console-workspace select[aria-label="Shuttle Bay refuelling"]')?.closest('fieldset');
    const frames = {'jump drive': document.querySelector('.console-workspace .jump-drive'), refuelling: refuel};
    const boxes = [];
    for (const [name, frame] of Object.entries(frames)) {
      if (!frame) { boxes.push(`${name}: missing`); continue; }
      const origin = frame.getBoundingClientRect();
      boxes.push(`${name}: ${Math.round(origin.width)}x${Math.round(origin.height)}`);
      for (const element of frame.querySelectorAll('*')) {
        const box = element.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        const text = element.children.length === 0 ? ` "${element.textContent.trim().slice(0, 24)}"` : '';
        boxes.push(`${name} ${element.tagName.toLowerCase()}${text} at ${Math.round(box.left - origin.left)},` +
          `${Math.round(box.top - origin.top)} ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    }
    return boxes;
  });
}

test('at 390x844, enlarging the text after load lays out the jump drive and refuelling choice as loading at 200% does', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  let loaded;
  await withConsolePage(shepherd, PHONE, async (page) => {
    await setRootFontSize(page, '32px');
    loaded = await textSizeLayout(page);
  }, {rootFontSize: '32px'});
  let changed;
  await withConsolePage(shepherd, PHONE, async (page) => {
    await setRootFontSize(page, '16px');
    await setRootFontSize(page, '32px');
    changed = await textSizeLayout(page);
  });
  const onlyLoaded = loaded.filter((box) => !changed.includes(box));
  const onlyChanged = changed.filter((box) => !loaded.includes(box));
  assert.deepEqual({onlyChanged, onlyLoaded}, {onlyChanged: [], onlyLoaded: []},
    'boxes that differ between a text-size change after load and loading at that size');
});

// How far the page scrolls sideways, and which elements reach past the right edge
// of the viewport with nothing around them clipping or scrolling them.
async function measurePageScroll(page) {
  return page.evaluate(() => {
    const scroll = document.documentElement.scrollWidth - innerWidth;
    const reaching = [];
    for (const element of document.body.querySelectorAll('*')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.right <= innerWidth + 0.5) continue;
      let contained = false;
      for (let clip = element.parentElement; clip && clip !== document.body && !contained; clip = clip.parentElement) {
        contained = getComputedStyle(clip).overflowX !== 'visible';
      }
      if (contained) continue;
      const name = `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).trim().split(/\s+/)[0]}` : ''}`;
      reaching.push(`${name} "${(element.getAttribute('aria-label') ?? element.textContent).trim().replace(/\s+/g, ' ').slice(0, 32)}" ends at ${Math.round(box.right)}px`);
    }
    return {scroll, reaching};
  });
}

test('at 320x844 with 200% text, no console page scrolls sideways', async () => {
  const failures = [];
  for (const target of PAGES) {
    await withConsolePage(target, NARROW_PHONE, async (page) => {
      await setRootFontSize(page, '32px');
      const {scroll, reaching} = await measurePageScroll(page);
      if (scroll > 0) failures.push(`${target.name} scrolls ${scroll}px sideways:\n  ${reaching.join('\n  ')}`);
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual(failures, [], `Pages wider than a 320px phone with a 32px root:\n${failures.join('\n')}`);
});

// Opens each crew and passenger capacity warning with keyboard focus, as a player
// tabbing to it does, and reports any whose tooltip reaches outside the viewport
// or makes the page scroll sideways.
async function measureCapacityTooltips(page) {
  const problems = [];
  const warnings = page.getByRole('button', {name: /crew and passenger capacity exceeded/i});
  const count = await warnings.count();
  if (count === 0) problems.push('no capacity warning to open');
  for (let index = 0; index < count; index += 1) {
    await warnings.nth(index).focus();
    const tooltip = page.getByRole('tooltip');
    await tooltip.waitFor({state: 'visible', timeout: 2_000});
    const measured = await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = document.querySelector('[role="tooltip"]').getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      return {left: Math.round(box.left), right: Math.round(box.right), width,
        scroll: document.documentElement.scrollWidth - width, scrollX: Math.round(scrollX)};
    });
    if (measured.scroll > 0 || measured.scrollX !== 0) {
      problems.push(`warning ${index + 1}: the page scrolls ${measured.scroll}px sideways (scrolled to ${measured.scrollX}px)`);
    }
    if (measured.left < 0 || measured.right > measured.width) {
      problems.push(`warning ${index + 1}: tooltip spans ${measured.left}-${measured.right}px in a ${measured.width}px viewport`);
    }
    await page.keyboard.press('Escape');
    await tooltip.waitFor({state: 'hidden', timeout: 2_000});
  }
  return problems;
}

test('at 320x844, an open capacity tooltip stays inside the viewport and never scrolls the page sideways', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  const failures = [];
  for (const rootFontSize of ['16px', '32px']) {
    await withConsolePage(shepherd, NARROW_PHONE, async (page) => {
      await setRootFontSize(page, rootFontSize);
      const problems = await measureCapacityTooltips(page);
      if (problems.length > 0) failures.push(`${rootFontSize} root:\n  ${problems.join('\n  ')}`);
    }, {rootFontSize});
  }
  assert.deepEqual(failures, [], `Capacity tooltips outside a 320x844 viewport:\n${failures.join('\n')}`);
});

// Changes that reach an already open tooltip: the phone rotating to a narrow portrait
// screen, and the player raising the text size. Each tooltip opens inside the viewport.
const CHANGES_WHILE_OPEN = [
  {name: 'rotating from 844x390 to 320x844', viewport: {width: 844, height: 390},
    apply: (page) => page.setViewportSize(NARROW_PHONE)},
  {name: 'raising the root text from 16px to 32px at 320x844', viewport: NARROW_PHONE,
    apply: (page) => setRootFontSize(page, '32px')},
];

// Where the open tooltip sits after the layout settles, and whether the page scrolls sideways.
const measureOpenTooltip = (page) => page.evaluate(async () => {
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const box = document.querySelector('[role="tooltip"]').getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  return {left: Math.round(box.left), right: Math.round(box.right), width,
    scroll: document.documentElement.scrollWidth - width, scrollX: Math.round(scrollX)};
});

test('a capacity tooltip left open through a rotation or a text-size change stays inside the viewport', async () => {
  const shepherd = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
  const failures = [];
  for (const change of CHANGES_WHILE_OPEN) {
    for (const index of [0, 1]) {
      await withConsolePage(shepherd, change.viewport, async (page) => {
        await setRootFontSize(page, '16px');
        const warnings = page.getByRole('button', {name: /crew and passenger capacity exceeded/i});
        assert.equal(await warnings.count(), 2, 'the Shepherd page shows a crew and a passenger warning');
        await warnings.nth(index).focus();
        await page.getByRole('tooltip').waitFor({state: 'visible', timeout: 2_000});
        const opened = await measureOpenTooltip(page);
        assert.ok(opened.left >= 0 && opened.right <= opened.width,
          `warning ${index + 1} must open inside the viewport before ${change.name}`);
        await change.apply(page);
        assert.equal(await page.getByRole('tooltip').count(), 1, `warning ${index + 1} stays open through ${change.name}`);
        const measured = await measureOpenTooltip(page);
        if (measured.scroll > 0 || measured.scrollX !== 0) {
          failures.push(`${change.name}, warning ${index + 1}: the page scrolls ${measured.scroll}px sideways (scrolled to ${measured.scrollX}px)`);
        }
        if (measured.left < 0 || measured.right > measured.width) {
          failures.push(`${change.name}, warning ${index + 1}: tooltip spans ${measured.left}-${measured.right}px in a ${measured.width}px viewport`);
        }
      });
    }
  }
  assert.deepEqual(failures, [], `Open capacity tooltips left outside the viewport:\n${failures.join('\n')}`);
});

// Every title and heading a player reads on a ship or shuttle console, the ship's
// own name included, which sits outside the workspace frame.
const TITLES_AND_HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', '.console-workspace__eyebrow'].join(',');
const ROTATIONS_TO_NARROW_PHONE = [{width: 844, height: 390}, {width: 1440, height: 900}];

// Size and type size of each visible title and heading, after the layout settles.
const titleLayout = (page, selector) => page.evaluate(async (selector) => {
  await document.fonts.ready;
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return [...document.querySelectorAll(selector)]
    .filter((element) => element.closest('.ship-console') && element.getBoundingClientRect().width > 2)
    .map((element) => {
      const box = element.getBoundingClientRect();
      const text = element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32);
      return `${element.tagName.toLowerCase()} "${text}" ${Math.round(box.width)}x${Math.round(box.height)} ` +
        `at ${getComputedStyle(element).fontSize}`;
    });
}, selector);

// Words split anywhere but a written hyphen in the console's titles and headings.
const splitTitleWords = async (page) => (await measureWordBreaks(page, TITLES_AND_HEADINGS, '.ship-console'))
  .filter(({word, breaks}) => breaks.some((at) => !/[-\u2010\u00ad]/.test(word[at - 1])));

test('at 320x844, titles and headings keep whole words on load and after a rotation or window narrowing, laid out as loading there does', async () => {
  const failures = [];
  for (const target of PAGES) {
    let loaded;
    await withConsolePage(target, NARROW_PHONE, async (page) => {
      await setRootFontSize(page, '16px');
      loaded = await titleLayout(page, TITLES_AND_HEADINGS);
      const split = await splitTitleWords(page);
      if (split.length > 0) failures.push(`${target.name} loaded at 320x844, words split:\n  ${split.map(shownSplit).join('\n  ')}`);
    });
    for (const start of ROTATIONS_TO_NARROW_PHONE) {
      await withConsolePage(target, start, async (page) => {
        await setRootFontSize(page, '16px');
        await page.setViewportSize(NARROW_PHONE);
        const resized = await titleLayout(page, TITLES_AND_HEADINGS);
        const from = `${target.name} from ${start.width}x${start.height}`;
        const split = await splitTitleWords(page);
        if (split.length > 0) failures.push(`${from}, words split:\n  ${split.map(shownSplit).join('\n  ')}`);
        const onlyLoaded = loaded.filter((box) => !resized.includes(box));
        const onlyResized = resized.filter((box) => !loaded.includes(box));
        if (onlyLoaded.length + onlyResized.length > 0) {
          failures.push(`${from}, after resizing:\n  ${onlyResized.join('\n  ')}\n` +
            `  loading at 320x844:\n  ${onlyLoaded.join('\n  ')}`);
        }
      });
    }
  }
  assert.deepEqual(failures, [], `Titles and headings at 320x844, loaded or narrowed:\n${failures.join('\n')}`);
});

// #588: the escape screen and a ship console fit a 320 px phone at 200% text.
const ESCAPE_PAGES = [
  {
    name: 'destroyed-ship-escape', route: '/escape',
    state: (() => {
      const state = preparedSession('admiral');
      state.me.escapeState = {status: 'pending', shipId: 'aegis', destructionEventId: 'destroyed-aegis', revision: 1};
      return state;
    })(),
    ready: '.escape-state h1',
  },
  {
    name: 'nebula-lost-escape', route: '/escape',
    state: (() => {
      const state = preparedSession('admiral');
      state.session.shipActionClosures = {aegis: {reason: 'lost-in-nebula', cycle: 3, populationLost: 3100}};
      state.me.escapeState = {status: 'pending', shipId: 'aegis', destructionEventId: 'nebula-aegis', revision: 1};
      return state;
    })(),
    ready: '.escape-state h1',
  },
  {
    name: 'admiral-ship', route: '/ships/aegis/roles/admiral',
    state: preparedSession('admiral'),
    ready: '.console-workspace',
  },
];

// Headings, readouts and controls stay inside the viewport and every clipping box around them.
async function measurePageFit(page) {
  return page.evaluate((watched) => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).trim().split(/\s+/).join('.')}` : ''} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 48)}"`;
    if (document.documentElement.scrollWidth > innerWidth) {
      problems.push(`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
    }
    for (const element of document.querySelectorAll(`main ${watched.split(',').join(', main ')}`)) {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || box.width <= 2 || box.height <= 2) continue;
      if (box.left < -1 || box.right > innerWidth + 1) {
        problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)} outside the ${innerWidth}px viewport`);
        continue;
      }
      for (let clip = element.parentElement; clip && clip !== document.body; clip = clip.parentElement) {
        if (getComputedStyle(clip).overflowX === 'visible') continue;
        const bounds = clip.getBoundingClientRect();
        if (box.left < bounds.left - 1 || box.right > bounds.right + 1) {
          problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)} outside clip ${clip.tagName.toLowerCase()}.${String(clip.className).trim().split(/\s+/)[0]} ${Math.round(bounds.left)}-${Math.round(bounds.right)}`);
          break;
        }
      }
    }
    return problems;
  }, WATCHED);
}

test('at 320x844 with 200% text, escape screens and a ship console have no horizontal overflow or clipped controls (#588)', async () => {
  const failures = [];
  for (const target of ESCAPE_PAGES) {
    await withConsolePage(target, NARROW_PHONE, async (page) => {
      await page.screenshot({path: `${EVIDENCE}/${target.name}-320x844-root32.png`, fullPage: true});
      const problems = await measurePageFit(page);
      if (problems.length > 0) failures.push(`${target.name}:\n  ${problems.join('\n  ')}`);
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual(failures, [], `Overflow at 320x844, 32px root:\n${failures.join('\n')}`);
});

// The Roles screen (/console): its station search and fleet cards fit a 320 px phone at 200% text.
const ROLES_PAGE = {
  name: 'roles', route: '/console', state: preparedSession('admiral'), ready: '.fleet-roster input[type="search"]',
};

// Roles headings and fleet-card text: none wider than its own box, none cut off by the card around it.
const ROLES_TEXT = ['main h1', 'main h2', '.fleet-card__content', '.fleet-card__content > span',
  '.fleet-card__console-link', '.role-card > span'].join(',');

async function measureRolesText(page) {
  return page.evaluate((selector) => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()}.${String(element.className).trim().split(/\s+/)[0]} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}"`;
    for (const element of document.querySelectorAll(selector)) {
      const box = element.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2) continue;
      if (element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${describe(element)} is ${element.scrollWidth}px of text in a ${element.clientWidth}px box`);
        continue;
      }
      for (let clip = element.parentElement; clip && clip !== document.body; clip = clip.parentElement) {
        if (getComputedStyle(clip).overflowX === 'visible') continue;
        const bounds = clip.getBoundingClientRect();
        if (box.left < bounds.left - 1 || box.right > bounds.right + 1) {
          problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)}, cut off by ${describe(clip)} at ${Math.round(bounds.left)}-${Math.round(bounds.right)}`);
          break;
        }
      }
    }
    return problems;
  }, ROLES_TEXT);
}

test('at 320x844 with 200% text, the Roles screen search and fleet cards have no horizontal overflow or clipped controls', async () => {
  let problems = [];
  await withConsolePage(ROLES_PAGE, NARROW_PHONE, async (page) => {
    await page.screenshot({path: `${EVIDENCE}/${ROLES_PAGE.name}-320x844-root32.png`, fullPage: true});
    problems = [...await measurePageFit(page), ...await measureRolesText(page)];
    const {scroll, reaching} = await measurePageScroll(page);
    if (scroll > 0) problems.push(`scrolls ${scroll}px sideways:\n  ${reaching.join('\n  ')}`);
  }, {rootFontSize: '32px'});
  assert.deepEqual(problems, [], `Roles screen overflow at 320x844, 32px root:\n${problems.join('\n')}`);
});

// Typography review of 0.5.89, finding F2: the Commissar's purge on a ship that
// can no longer receive one (its reactor went to the Station) shows the target
// ship select, which must keep to a 320 px phone at 200% text.
const COMMISSAR_TARGET_PAGE = {
  name: 'commissar-target-ship', route: '/ships/icebreaker/roles/commissar',
  state: (() => {
    const state = preparedSession('commissar');
    state.session.activeVesselIds.push('icebreaker');
    state.session.shipActionClosures = {icebreaker: {reason: 'reactor-given-to-station', cycle: 3}};
    Object.assign(state.me, {replacementRoleId: 'commissar', replacementStatus: null, activeConsoleRoleId: null,
      assignedRoleId: 'icebreaker-captain', fleetGroupId: 'fleet-1'});
    return state;
  })(),
  ready: '.commissar-purge select',
};

test('at 320x844 with 200% text, the Commissar target-ship choice keeps the page from scrolling sideways', async () => {
  let problems = [];
  await withConsolePage(COMMISSAR_TARGET_PAGE, NARROW_PHONE, async (page) => {
    await page.screenshot({path: `${EVIDENCE}/${COMMISSAR_TARGET_PAGE.name}-320x844-root32.png`, fullPage: true});
    const {scroll, reaching} = await measurePageScroll(page);
    if (scroll > 0) problems.push(`scrolls ${scroll}px sideways:\n  ${reaching.join('\n  ')}`);
    problems.push(...await measurePageFit(page));
  }, {rootFontSize: '32px'});
  assert.deepEqual(problems, [], `Commissar target-ship overflow at 320x844, 32px root:\n${problems.join('\n')}`);
});

// Typography review of 0.5.89, findings F4 and L2: panels that read callables,
// mounted for real through Vite (scripts/large-text-panels-harness.tsx) with
// the candidate service replaced by a fixed workspace.
const CANDIDATE_SERVICE_STUB = `
// #620 release 1: the client reads no Station (P) candidate data, so the stub
// returns the Ring path in the client's own shape.
const path = () => ({ code: 'N', coordinate: '6798', title: 'Ancient Jump Ring', blockers: [],
  nextActor: 'Each ship crew chooses its next action.', materials: 10, materialsRequired: 10, researchCount: 5,
  researchRequired: 5, shuttleCommitted: true, repaired: true, sabotaged: false,
  completed: false, canSabotage: false, researchChoices: [], engineeringShuttles: [],
  ships: [
    { shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '' },
    { shipId: 'refinery-124', result: 'crossed', fuelCost: 5, canAct: false,
      blocker: 'Refinery-124 is short of fuel for the passage.' },
  ] });
export async function readCandidateWorkspace() {
  return { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6, revision: 3,
    edition: 'home', editionLocked: true, paths: [path()] };
}
export async function executeCandidateAttempt() { return { status: 'committed', summary: 'Committed.' }; }
export function createCandidateAttempt(choice) { return { sessionId: 's1', requestId: 'r', ...choice }; }
export function recoverCandidateAttempt() { return undefined; }
export async function selectCandidateEdition() { return { status: 'committed', edition: 'home', revision: 1 }; }
export class CandidateReadMovedError extends Error {}
`;
// #617 round 7: the facilitator's failed-jump list, in the client's own shape: one unprinted
// destination (both selects shown) and one fuel shortage, so the adjudication selects can be measured.
const JUMP_FAILURE_SERVICE_STUB = `
export async function listUnresolvedJumpFailures() {
  return { stale: false, failures: [
    { requestId: 'jf-1', shipId: 'icebreaker', origin: '0408', destination: '9999', failureStatus: 'wrong-destination',
      failureRevision: 1, currentTurn: 4, fuelAtFailure: 6 },
    { requestId: 'jf-2', shipId: 'refinery-124', origin: '0408', destination: '6798', failureStatus: 'fuel-shortage',
      failureRevision: 1, currentTurn: 4, fuelAtFailure: 2, requiredFuel: 5 },
  ] };
}
export async function adjudicateFailedJump() { return { status: 'stale' }; }
export function createFailedJumpAdjudicationAttempt(failure, destination, consequence) {
  return { requestId: failure.requestId, destination, consequence };
}
export function isFailedJumpOutcomeUncertain() { return false; }
`;
const PANELS_PAGE = '/__large-text-panels.html';
const panelsHarness = {
  name: 'large-text-panels-harness',
  enforce: 'pre',
  resolveId(source, importer) {
    if (importer && /JumpFailureAdjudicationPanel\.tsx$/.test(importer) && /lib\/sessionService(\.ts)?$/.test(source)) {
      return '\0large-text-jump-failure-service';
    }
    return importer && /CandidatePreparationPanel\.tsx$/.test(importer) && /lib\/candidateService(\.ts)?$/.test(source)
      ? '\0large-text-candidate-service' : null;
  },
  load(id) {
    if (id === '\0large-text-jump-failure-service') return JUMP_FAILURE_SERVICE_STUB;
    return id === '\0large-text-candidate-service' ? CANDIDATE_SERVICE_STUB : null;
  },
  configureServer(server) {
    server.middlewares.use(PANELS_PAGE, async (_request, response) => {
      const page = '<!doctype html><html lang="en"><head><meta charset="UTF-8" />' +
        '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" /></head>' +
        '<body><div id="root"></div></body></html>';
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(await server.transformIndexHtml(PANELS_PAGE, page));
    });
  },
};

// Opens one harness scene at a viewport with `rootFontSize` from the first layout, then runs `check`.
// `sfMonoWidth` paints the monospace stack at SF Mono's advance, as withConsolePage does.
// `engine` opens the page in another launched browser (real WebKit) instead of Chromium.
async function withHarnessPanel(scene, viewport, ready, check, {rootFontSize, sfMonoWidth = false, engine = browser}) {
  await withViteCacheServer('large-text-panels-vite-', {
    configFile: resolve('vite.config.ts'), logLevel: 'error', plugins: [panelsHarness],
    server: {host: '127.0.0.1', port: 0, strictPort: false, hmr: false},
  }, (devServer) => openHarnessPanel(devServer, scene, viewport, ready, check, {rootFontSize, sfMonoWidth, engine}));
}

async function openHarnessPanel(devServer, scene, viewport, ready, check, {rootFontSize, sfMonoWidth, engine}) {
  const context = await engine.newContext({viewport, deviceScaleFactor: 1, reducedMotion: 'reduce'});
  try {
    await devServer.listen();
    const address = devServer.httpServer.address();
    if (sfMonoWidth) {
      await context.addInitScript((css) => {
        const apply = () => {
          const style = document.createElement('style');
          style.textContent = css;
          document.documentElement.append(style);
        };
        if (document.documentElement) apply();
        else new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          apply();
          observer.disconnect();
        }).observe(document, {childList: true});
      }, await sfMonoWidthFace());
    }
    await context.addInitScript((size) => {
      const apply = () => { document.documentElement.style.fontSize = size; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        apply();
        observer.disconnect();
      }).observe(document, {childList: true});
    }, rootFontSize);
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}${PANELS_PAGE}`);
    await page.evaluate(async (scene) => {
      const {mountLargeTextPanel} = await import('/scripts/large-text-panels-harness.tsx');
      mountLargeTextPanel(document.getElementById('root'), scene);
    }, scene);
    // A selector waits for its first match; a locator function waits for exactly the element it names.
    await (typeof ready === 'function' ? ready(page) : page.locator(ready).first()).waitFor({state: 'visible', timeout: 30_000});
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    if (sfMonoWidth) await assertSfMonoWidth(page);
    await check(page);
    assert.deepEqual(pageErrors, [], `${scene} raised page errors`);
  } finally {
    await context.close();
  }
}

test('at 320x844 with 200% text, the candidate preparation panel keeps whole words', async () => {
  let split = [];
  await withHarnessPanel('candidate', NARROW_PHONE, '.candidate-preparation h2', async (page) => {
    await page.screenshot({path: `${EVIDENCE}/candidate-preparation-320x844-root32.png`, fullPage: true});
    split = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.candidate-reveal-panel'));
  }, {rootFontSize: '32px'});
  assert.deepEqual(split.map(shownSplit), [], 'Candidate panel words split at 320x844, 32px root');
});

test('at 320x844 with 200% text, the facilitator secret roll heading keeps whole words', async () => {
  let split = [];
  await withHarnessPanel('gm-secret-roll', NARROW_PHONE, 'section[aria-label="Facilitator secret roll"] h3', async (page) => {
    await page.screenshot({path: `${EVIDENCE}/gm-secret-roll-320x844-root32.png`, fullPage: true});
    split = unhyphenatedSplits(await measureWordBreaks(page, 'h2, h3, h4', '.away-mission-lifecycle-workspace'));
  }, {rootFontSize: '32px'});
  assert.deepEqual(split.map(shownSplit), [], 'Facilitator workspace headings split at 320x844, 32px root');
});

test('at 320x844 with 200% text, the Commissar target select shows each ship choice in full', async () => {
  let cut = [];
  await withConsolePage(COMMISSAR_TARGET_PAGE, NARROW_PHONE, async (page) => {
    const choices = await measureSelectChoices(page, {allOptions: true, selects: '.commissar-purge select'});
    assert.ok(choices.length > 1, 'the target select offers ship choices');
    cut = truncatedChoices(choices);
  }, {rootFontSize: '32px'});
  assert.deepEqual(cut, [], `Commissar target select cuts choices at 320x844, 32px root:\n${cut.join('\n')}`);
});

// #617: every dialog a player or facilitator can open keeps whole words and stays
// inside a 320 or 390 px phone at 200% text. Each dialog family is opened for real
// in the built app; the shared focus dialog is mounted through the panels harness.
const gmPreparedSession = (session = {}, seats = []) => {
  const state = preparedSession('admiral');
  Object.assign(state.session, {joinCode: 'TEXT', ...session});
  Object.assign(state.me, {role: 'gm', seatId: null, assignedRoleId: null, activeConsoleRoleId: null});
  Object.assign(state, {mode: 'gm', seats, gmAccessAuthenticatedAt: Date.now(),
    gmInstance: {id: 'bridge', sessionId: 'console-text', uid: UID, claimedAt: STAMP}});
  return state;
};
const DIALOGS = [
  {name: 'session-waiver', route: '/console', state: preparedSession('admiral'), dialog: '.session-waiver',
    withoutChoices: ['waiver']},
  {name: 'motion-safety', route: '/console', state: preparedSession('admiral'), dialog: '.motion-safety-dialog',
    withoutChoices: ['motion']},
  {name: 'session-settings', route: '/console', dialog: '.settings-dialog', state: (() => {
    const state = preparedSession('admiral');
    state.session.joinCode = 'TEXT';
    return state;
  })(), open: (page) => page.getByRole('button', {name: 'Settings', exact: true}).click()},
  {name: 'unrest-alert', route: '/gm', dialog: '.unrest-alert__panel', state: gmPreparedSession({unrestAlerts: {
    aegis: {shipId: 'aegis', shipName: 'AEGIS', targetGmInstanceIds: ['bridge']}}})},
  {name: 'population-alert', route: '/gm', dialog: '.unrest-alert__panel', state: gmPreparedSession({populationAlerts: {
    aegis: {shipId: 'aegis', shipName: 'AEGIS', population: 41250, targetGmInstanceIds: ['bridge']}}})},
  {name: 'stale-seat-intervention', route: '/roles', dialog: '.role-seat-intervention',
    state: gmPreparedSession({}, [{id: 'admiral', roleId: 'admiral', label: 'Admiral', status: 'claimed', holderUid: 'another-player'}]),
    open: (page) => page.getByRole('button', {name: /CLEAR STALE HOLDER/}).first().click()},
  // #617 gaps: the facilitator's own read/write control opens the confirmation on the observer
  // route. It captures the claimed GM instance from the store; the callable runs only on confirm.
  {name: 'observer-write-confirmation', route: '/ships/aegis/observer', dialog: '.gm-write-confirm',
    state: {...gmPreparedSession(), mode: 'console', lastRoute: '/ships/aegis/observer'},
    open: (page) => page.getByRole('button', {name: 'GM ship console read write access'}).click()},
];

// Text inside the open dialog that reaches past it, past the viewport or past a box that clips it,
// and how far the page scrolls sideways.
async function measureDialogFit(page, dialog) {
  return page.evaluate(({dialog, readable}) => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).trim().split(/\s+/)[0]}` : ''} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}"`;
    const frame = document.querySelector(dialog);
    if (!frame) return [`no ${dialog}`];
    const outer = frame.getBoundingClientRect();
    if (outer.left < -1 || outer.right > innerWidth + 1) {
      problems.push(`${describe(frame)} spans ${Math.round(outer.left)}-${Math.round(outer.right)} in a ${innerWidth}px viewport`);
    }
    // The dialog, or any scroller inside it, scrolling sideways hides part of what it holds.
    for (const scroller of [frame, ...frame.querySelectorAll('*')]) {
      const {width, height} = scroller.getBoundingClientRect();
      // Screen-reader-only text is deliberately clipped to one pixel.
      if (getComputedStyle(scroller).overflowX === 'visible' || scroller.matches('input, select, textarea') ||
        width <= 2 || height <= 2) continue;
      if (scroller.scrollWidth > scroller.clientWidth + 1) {
        problems.push(`${describe(scroller)} scrolls ${scroller.scrollWidth - scroller.clientWidth}px sideways`);
      }
    }
    // Every control, and every element that holds text of its own.
    const ownText = (element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
    for (const element of [...frame.querySelectorAll('*')].filter((element) => element.matches(readable) || ownText(element))) {
      const box = element.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2 || !element.checkVisibility({visibilityProperty: true})) continue;
      if (ownText(element) && element.scrollWidth > element.clientWidth + 1) {
        problems.push(`${describe(element)} is ${element.scrollWidth}px of text in a ${element.clientWidth}px box`);
        continue;
      }
      if (box.left < outer.left - 1 || box.right > outer.right + 1) {
        problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)} outside the dialog ${Math.round(outer.left)}-${Math.round(outer.right)}`);
        continue;
      }
      for (let clip = element.parentElement; clip && clip !== frame; clip = clip.parentElement) {
        if (getComputedStyle(clip).overflowX === 'visible') continue;
        const bounds = clip.getBoundingClientRect();
        if (box.left < bounds.left - 1 || box.right > bounds.right + 1) {
          problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)}, cut off by ${describe(clip)} at ${Math.round(bounds.left)}-${Math.round(bounds.right)}`);
          break;
        }
      }
    }
    const scroll = document.documentElement.scrollWidth - innerWidth;
    if (scroll > 0) problems.push(`page scrolls ${scroll}px sideways`);
    return problems;
  }, {dialog, readable: DIALOG_TEXT});
}

// Readable text in a dialog, including text held directly by a div, link or table cell.
const DIALOG_TEXT = [READABLE_TEXT, 'div', 'a', 'output', 'legend', 'th', 'td', 'input', 'select', 'textarea'].join(',');
const dialogProblems = async (page, dialog) => [
  ...await measureDialogFit(page, dialog),
  ...unhyphenatedSplits(await measureWordBreaks(page, DIALOG_TEXT, dialog)).map(shownSplit),
];

test('at 320 and 390 px with 200% text, every dialog keeps whole words inside the phone (#617)', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    for (const target of DIALOGS) {
      await withConsolePage({...target, ready: target.open ? 'main' : target.dialog}, viewport, async (page) => {
        if (target.open) {
          await target.open(page);
          await page.locator(target.dialog).first().waitFor({state: 'visible', timeout: 15_000});
        }
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        await page.screenshot({path: `${EVIDENCE}/dialog-${target.name}-${viewport.width}x${viewport.height}-root32.png`});
        const problems = await dialogProblems(page, target.dialog);
        if (problems.length > 0) failures.push(`${target.name} ${viewport.width}px:\n  ${problems.join('\n  ')}`);
      }, {rootFontSize: '32px', withoutChoices: target.withoutChoices});
    }
    await withHarnessPanel('focus-dialog', viewport, '.focus-dialog h2', async (page) => {
      await page.screenshot({path: `${EVIDENCE}/dialog-focus-dialog-${viewport.width}x${viewport.height}-root32.png`});
      const problems = await dialogProblems(page, '.focus-dialog');
      if (problems.length > 0) failures.push(`focus-dialog ${viewport.width}px:\n  ${problems.join('\n  ')}`);
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual(failures, [], `Dialogs at 200% text on phones:\n${failures.join('\n')}`);
});

// #614 (typography review F3): on a desktop at 200% text the AEGIS jump drive and the
// console workspace show every control and readout in full.
const DESKTOP = {width: 1440, height: 900};

test('at 1440x900 with 200% text, the AEGIS jump drive and console workspace clip no control or readout (#614)', async () => {
  const admiral = ESCAPE_PAGES.find(({name}) => name === 'admiral-ship');
  let problems = [];
  await withConsolePage({...admiral, ready: '.console-workspace .jump-drive'}, DESKTOP, async (page) => {
    await page.screenshot({path: `${EVIDENCE}/admiral-ship-1440x900-root32.png`, fullPage: true});
    problems = [...await measureClipping(page), ...await measureDigitBank(page)];
  }, {rootFontSize: '32px'});
  assert.deepEqual(problems, [], `AEGIS console clipping at 1440x900, 32px root:\n${problems.join('\n')}`);
});

// #612: the Roles screen's fleet-card nation line ("ICN // BATTLESHIP") reads against its
// panel. Pixels come from a screenshot of the panel inset beside the line, so the
// flag art and panel tint behind it count; 4.5:1 is the metadata contrast the
// typography gate holds (scripts/test-typography-browser.mjs).
const MIN_TEXT_CONTRAST = 4.5;

// RGBA pixels of an 8-bit RGB or RGBA, non-interlaced PNG.
function decodePng(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = {2: 3, 6: 4}[png[25]];
  assert.ok(png[24] === 8 && channels && png[28] === 0, 'an 8-bit RGB or RGBA, non-interlaced screenshot');
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    const above = rows[y - 1] ?? Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = above[x];
      const c = x >= channels ? above[x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a
        : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      line[x] = (line[x] + [0, a, b, Math.floor((a + b) / 2), paeth][filter]) & 255;
    }
    rows.push(line);
  }
  const pixels = [];
  for (const line of rows) {
    for (let x = 0; x < stride; x += channels) pixels.push([line[x], line[x + 1], line[x + 2]]);
  }
  return pixels;
}

// Colours are read and measured by scripts/render-contrast.mjs (#686); a screenshot pixel from
// decodePng is an opaque [r, g, b].
const pixelColour = ([r, g, b]) => ({r, g, b, alpha: 1});
const pixelContrast = (colour, pixel) => contrastRatio(colour, pixelColour(pixel));
// Each console contrast check records its lowest measured ratio in the gate output (#617, 0.6.2 handback), so a
// release reads how close each surface sits to 4.5:1, not only that it passed.
const recordLowest = (check, ratios) => {
  const lowest = Math.min(...ratios);
  console.log(`[contrast] ${check}: lowest ${Number.isFinite(lowest) ? `${lowest.toFixed(2)}:1` : 'none measured'} over ${ratios.length} reads`);
};

test('the Roles screen fleet-card nation lines have readable contrast against their panels (#612)', async () => {
  const failures = [];
  const nationRatios = [];
  let checked = 0;
  await withConsolePage(ROLES_PAGE, DESKTOP, async (page) => {
    await page.locator('.fleet-card__nation').first().waitFor({state: 'visible', timeout: 15_000});
    await page.screenshot({path: `${EVIDENCE}/roles-nation-lines-1440x900-root16.png`, fullPage: true});
    const lines = await page.evaluate(() => [...document.querySelectorAll('.fleet-card__nation')]
      .filter((line) => line.getBoundingClientRect().width > 2)
      .map((line, index) => {
        line.dataset.contrastProbe = String(index);
        const text = line.getBoundingClientRect();
        const panel = line.closest('.fleet-card__content');
        const box = panel.getBoundingClientRect();
        const style = getComputedStyle(panel);
        const insetLeft = box.left + parseFloat(style.borderLeftWidth) + 1;
        return {text: line.textContent.trim(), color: getComputedStyle(line).color,
          strip: {x: insetLeft, y: text.top + 1, width: Math.max(1, text.left - insetLeft - 1), height: Math.max(1, text.height - 2)}};
      }));
    for (const line of lines) {
      checked += 1;
      const ink = parseColour(line.color);
      const strip = await page.screenshot({clip: line.strip, fullPage: true});
      const lowest = Math.min(...decodePng(strip).map((pixel) => pixelContrast(ink, pixel)));
      nationRatios.push(lowest);
      if (lowest < MIN_TEXT_CONTRAST) {
        failures.push(`"${line.text}" in ${line.color} reaches only ${lowest.toFixed(2)}:1 against its panel`);
      }
    }
  });
  recordLowest('#612 Roles fleet-card nation lines', nationRatios);
  assert.ok(checked > 0, 'the Roles screen shows fleet-card nation lines');
  assert.deepEqual(failures, [], `Nation lines below ${MIN_TEXT_CONTRAST}:1:\n${failures.join('\n')}`);
});

// #612: at 320 px with 200% text the station search shows its whole hint.
test('at 320x844 with 200% text, the Roles screen search hint reads in full (#612)', async () => {
  let hint;
  await withConsolePage(ROLES_PAGE, NARROW_PHONE, async (page) => {
    await page.locator('.fleet-roster input[type="search"]').screenshot({path: `${EVIDENCE}/roles-search-320x844-root32.png`});
    hint = await page.evaluate(() => {
      const input = document.querySelector('.fleet-roster input[type="search"]');
      const style = getComputedStyle(input, '::placeholder');
      const probe = document.createElement('span');
      probe.textContent = input.placeholder;
      for (const property of ['font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-transform', 'word-spacing']) {
        probe.style.setProperty(property, style.getPropertyValue(property));
      }
      Object.assign(probe.style, {position: 'absolute', whiteSpace: 'pre', left: '0', top: '0'});
      document.body.append(probe);
      const needed = probe.getBoundingClientRect().width;
      probe.remove();
      const own = getComputedStyle(input);
      const shown = input.clientWidth - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight);
      return {text: input.placeholder, needed: Math.ceil(needed), shown: Math.floor(shown),
        scroll: document.documentElement.scrollWidth - innerWidth};
    });
  }, {rootFontSize: '32px'});
  assert.equal(hint.text, 'Search ship or console');
  assert.equal(hint.scroll, 0, 'the Roles screen does not scroll sideways');
  assert.ok(hint.needed <= hint.shown,
    `the hint "${hint.text}" needs ${hint.needed}px and the search shows ${hint.shown}px`);
});

// #617: the Icebreaker ship route (its 1,200,000-tonne specification is the
// longest value a ship identity panel holds) fits a 390 px phone at 200% text.
const ICEBREAKER_PAGE = {
  name: 'icebreaker-captain-ship', route: '/ships/icebreaker/roles/icebreaker-captain',
  state: (() => {
    const state = preparedSession('icebreaker-captain');
    state.session.activeVesselIds.push('icebreaker');
    state.session.activeRoleIds.push('icebreaker-captain');
    return state;
  })(),
  ready: '.console-workspace',
};

test('at 390x844 with 200% text, the Icebreaker ship route has no horizontal overflow, clipping or split title (#617)', async () => {
  let problems = [];
  await withConsolePage(ICEBREAKER_PAGE, PHONE, async (page) => {
    await page.screenshot({path: `${EVIDENCE}/${ICEBREAKER_PAGE.name}-390x844-root32.png`, fullPage: true});
    const {scroll, reaching} = await measurePageScroll(page);
    if (scroll > 0) problems.push(`scrolls ${scroll}px sideways:\n  ${reaching.join('\n  ')}`);
    problems.push(...await measurePageFit(page), ...await measureClipping(page),
      ...(await splitTitleWords(page)).map(shownSplit));
  }, {rootFontSize: '32px'});
  assert.deepEqual(problems, [], `Icebreaker ship route at 390x844, 32px root:\n${problems.join('\n')}`);
});

// #621: the AEGIS ship console paints its ICN-blue accent on text and glyphs
// (the nation line, the jump-drive eyebrow, the stepper glyphs, the back
// arrow). Each one must reach the 4.5:1 the nation line on the Roles screen
// holds (#612). Blue text is any text or glyph whose colour is blue-dominant;
// its background is the same box screenshotted with that text hidden, so the
// panel, its tint and the flag art behind it count.
const blue = (color) => {
  const {r, g, b, alpha} = parseColour(color);
  return alpha > 0.5 && b >= 160 && b - Math.max(r, g) >= 90 ? [r, g, b] : null;
};

async function measureBlueTextContrast(page, within) {
  // Every visible text part's computed colour; the blue ones are picked in Node by the shared parser (#686).
  const parts = await page.evaluate((within) => {
    const found = [];
    let elements = 0;
    for (const element of document.querySelector(within).querySelectorAll('*')) {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || box.width < 2 || box.height < 2) continue;
      const ownText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
      const parts = [ownText ? [style.color, 'text'] : null,
        ...['::before', '::after'].map((pseudo) => {
          const pseudoStyle = getComputedStyle(element, pseudo);
          return /^["']./.test(pseudoStyle.content) ? [pseudoStyle.color, pseudo] : null;
        })].filter(Boolean);
      if (parts.length) element.dataset.colourProbe = String(elements);
      for (const [color, part] of parts) {
        found.push({element: elements, color, part,
          label: `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}${part === 'text' ? '' : part}` +
            ` "${(part === 'text' ? element.textContent : getComputedStyle(element, part).content).trim().slice(0, 30)}"`});
      }
      if (parts.length) elements += 1;
    }
    return found;
  }, within);
  const chosen = parts.map((part) => ({...part, rgb: blue(part.color)})).filter(({rgb}) => rgb);
  // One probe per element, holding each of its blue parts (its text, ::before and ::after). Each part had its own
  // probe index before, and the element took only its last part's, so an element with two blue parts lost its first
  // part's probe (#617, 0.6.1 carried item). Each part is still read against the element's pixels with its own ink.
  const elementIndex = new Map();
  for (const {element} of chosen) if (!elementIndex.has(element)) elementIndex.set(element, elementIndex.size);
  const probes = [...elementIndex].map(([element, index]) => ({index, element,
    parts: chosen.filter((part) => part.element === element)
      .map(({color, rgb, part, label}) => ({ink: parseColour(color), rgb, part, label}))}));
  await page.evaluate((probes) => {
    for (const {index, element} of probes) {
      document.querySelectorAll(`[data-colour-probe="${element}"]`).forEach((node) => { node.dataset.blueProbe = String(index); });
    }
    document.querySelectorAll('[data-colour-probe]').forEach((node) => { delete node.dataset.colourProbe; });
    const hide = document.createElement('style');
    hide.dataset.blueProbeHide = '';
    hide.textContent = '[data-blue-probe], [data-blue-probe]::before, [data-blue-probe]::after, [data-blue-probe] * ' +
      '{ color: transparent !important; text-shadow: none !important; caret-color: transparent !important; }';
    document.head.append(hide);
  }, probes);
  const results = [];
  for (const probe of probes) {
    // Scrolled into view, then only the part the viewport and every clipping or
    // scrolling ancestor shows; a part no scroll can show is not checked.
    const box = await page.evaluate(async (index) => {
      const element = document.querySelector(`[data-blue-probe="${index}"]`);
      element.scrollIntoView({block: 'center', inline: 'nearest'});
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const own = element.getBoundingClientRect();
      let [left, top, right, bottom] = [Math.max(0, own.left), Math.max(0, own.top),
        Math.min(innerWidth, own.right), Math.min(innerHeight, own.bottom)];
      // The root and body hand their overflow to the viewport, already applied.
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const parentStyle = getComputedStyle(parent);
        if (parentStyle.overflowX === 'visible' && parentStyle.overflowY === 'visible') continue;
        const clip = parent.getBoundingClientRect();
        [left, top, right, bottom] = [Math.max(left, clip.left), Math.max(top, clip.top),
          Math.min(right, clip.right), Math.min(bottom, clip.bottom)];
      }
      return right - left >= 2 && bottom - top >= 2 ? {x: left, y: top, width: right - left, height: bottom - top} : null;
    }, probe.index);
    if (!box) continue;
    const pixels = decodePng(await page.screenshot({clip: box}));
    for (const part of probe.parts) {
      results.push({...part, index: probe.index, element: probe.element,
        lowest: Math.min(...pixels.map((pixel) => pixelContrast(part.ink, pixel)))});
    }
  }
  await page.evaluate(() => document.querySelector('[data-blue-probe-hide]')?.remove());
  return results;
}

const AEGIS_CONSOLE = {...ESCAPE_PAGES.find(({name}) => name === 'admiral-ship'), ready: '.console-workspace .jump-drive'};

test('the AEGIS ship console\'s ICN-blue text and glyphs have readable contrast (#621)', async () => {
  const failures = [];
  const blueRatios = [];
  let checked = 0;
  for (const viewport of [DESKTOP, NARROW_PHONE]) {
    await withConsolePage(AEGIS_CONSOLE, viewport, async (page) => {
      await page.screenshot({path: `${EVIDENCE}/aegis-blue-text-${viewport.width}x${viewport.height}-root16.png`, fullPage: true});
      for (const probe of await measureBlueTextContrast(page, '.ship-console')) {
        checked += 1;
        blueRatios.push(probe.lowest);
        if (probe.lowest < MIN_TEXT_CONTRAST) {
          failures.push(`${viewport.width}x${viewport.height} ${probe.label} in rgb(${probe.rgb.map(Math.round).join(', ')}) ` +
            `reaches only ${probe.lowest.toFixed(2)}:1`);
        }
      }
    });
  }
  recordLowest('#621 AEGIS console ICN-blue text', blueRatios);
  assert.ok(checked > 0, 'the AEGIS console shows ICN-blue text');
  assert.deepEqual(failures, [], `AEGIS console blue text below ${MIN_TEXT_CONTRAST}:1:\n${failures.join('\n')}`);
});

// #621: the Icebreaker ship route also fits a 320 px phone at 200% text: its
// readouts are not cut and its headings keep whole words.
test('at 320x844 with 200% text, the Icebreaker ship route keeps whole words and clips no readout (#621)', async () => {
  let problems = [];
  await withConsolePage(ICEBREAKER_PAGE, NARROW_PHONE, async (page) => {
    await page.screenshot({path: `${EVIDENCE}/${ICEBREAKER_PAGE.name}-320x844-root32.png`, fullPage: true});
    const {scroll, reaching} = await measurePageScroll(page);
    if (scroll > 0) problems.push(`scrolls ${scroll}px sideways:\n  ${reaching.join('\n  ')}`);
    problems.push(...await measurePageFit(page), ...await measureClipping(page),
      ...(await splitTitleWords(page)).map(shownSplit));
  }, {rootFontSize: '32px'});
  assert.deepEqual(problems, [], `Icebreaker ship route at 320x844, 32px root:\n${problems.join('\n')}`);
});

// Typography review 0.5.90, finding 1: Safari and iOS paint `ui-monospace`, first in the
// monospace stack, as SF Mono, whose advance is 0.618em; Chromium paints Menlo (macOS)
// or DejaVu Sans Mono (Linux) at 0.602em. These checks lay the pages out at SF Mono's
// width in Chromium: a local monospace face, scaled with `size-adjust` until it
// advances 0.618em, replaces the stack. 0.618em is SF Mono measured in WebKit on macOS.
const SF_MONO_ADVANCE = 0.618;
const LOCAL_MONO = ['Menlo-Regular', 'Menlo Regular', 'DejaVuSansMono', 'DejaVu Sans Mono',
  'LiberationMono', 'Liberation Mono'].map((name) => `local("${name}")`).join(', ');
let sfMonoCss;

// The stylesheet that swaps the monospace stack for the scaled local face.
async function sfMonoWidthFace() {
  if (sfMonoCss) return sfMonoCss;
  const page = await browser.newPage();
  try {
    const advance = await page.evaluate(async (source) => {
      const face = new FontFace('Local mono probe', source);
      document.fonts.add(await face.load());
      const probe = document.createElement('span');
      Object.assign(probe.style, {font: '100px "Local mono probe"', whiteSpace: 'pre'});
      probe.textContent = 'ICEBREAKER';
      document.body.append(probe);
      return probe.getBoundingClientRect().width / 1000;
    }, LOCAL_MONO);
    assert.ok(advance > 0.55 && advance < 0.65, `a local monospace face (advance ${advance}em)`);
    sfMonoCss = `@font-face { font-family: "SF Mono width"; src: ${LOCAL_MONO}; ` +
      `size-adjust: ${(SF_MONO_ADVANCE / advance * 100).toFixed(3)}%; }\n` +
      ':root { --cic-mono: "SF Mono width", monospace !important; }';
    return sfMonoCss;
  } finally {
    await page.close();
  }
}

// The page really paints its monospace text at SF Mono's advance.
async function assertSfMonoWidth(page) {
  const advance = await page.evaluate(async () => {
    await document.fonts.ready;
    const probe = document.createElement('span');
    Object.assign(probe.style, {font: '100px var(--cic-mono)', whiteSpace: 'pre', letterSpacing: '0'});
    probe.textContent = 'ICEBREAKER';
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return width / 1000;
  });
  assert.ok(Math.abs(advance - SF_MONO_ADVANCE) < 0.002,
    `the page paints monospace at SF Mono's ${SF_MONO_ADVANCE}em advance (painted ${advance.toFixed(4)}em)`);
}

const SHIP_TITLE_CASES = [
  ...[NARROW_PHONE, {width: 375, height: 812}, PHONE].map((viewport) => ({viewport, rootFontSize: '16px'})),
  ...[NARROW_PHONE, PHONE, DESKTOP].map((viewport) => ({viewport, rootFontSize: '32px'})),
];

test('with Safari\'s SF Mono width, ship titles keep whole words on phones and desktops at default and 200% text', async () => {
  const failures = [];
  for (const target of [AEGIS_CONSOLE, ICEBREAKER_PAGE]) {
    for (const {viewport, rootFontSize} of SHIP_TITLE_CASES) {
      await withConsolePage(target, viewport, async (page) => {
        const split = await measureWordBreaks(page, '.ship-console__name', '.ship-console');
        if (split.length > 0) {
          await page.screenshot({path: `${EVIDENCE}/sf-mono-${target.name}-${viewport.width}x${viewport.height}-${rootFontSize}.png`});
          failures.push(`${target.name} ${viewport.width}x${viewport.height} ${rootFontSize}: ${split.map(shownSplit).join(', ')}`);
        }
      }, {rootFontSize, sfMonoWidth: true});
    }
  }
  assert.deepEqual(failures, [], `Ship titles split with SF Mono's width:\n${failures.join('\n')}`);
});

// The Roles screen with the Icebreaker card: ICEBREAKER is the longest word a fleet-card name holds.
const ROLES_WITH_ICEBREAKER = {
  ...ROLES_PAGE, name: 'roles-with-icebreaker', state: (() => {
    const state = preparedSession('admiral');
    state.session.activeVesselIds.push('icebreaker');
    state.session.activeRoleIds.push('icebreaker-captain');
    return state;
  })(),
};

test('with Safari\'s SF Mono width at 200% text, each fleet-card ship name stays inside its panel on 320 and 390 px phones', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withConsolePage(ROLES_WITH_ICEBREAKER, viewport, async (page) => {
      await page.screenshot({path: `${EVIDENCE}/sf-mono-roles-${viewport.width}x${viewport.height}-root32.png`, fullPage: true});
      const names = await page.evaluate(() => [...document.querySelectorAll('.fleet-card__name')].map((name) => {
        const panel = name.closest('.fleet-card__content');
        const style = getComputedStyle(panel);
        const box = panel.getBoundingClientRect();
        const content = {left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
          right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)};
        const range = document.createRange();
        range.selectNodeContents(name);
        const text = range.getBoundingClientRect();
        return {name: name.textContent.trim(), lines: range.getClientRects().length,
          text: [Math.round(text.left), Math.round(text.right)], content: [Math.round(content.left), Math.round(content.right)]};
      }));
      assert.ok(names.some(({name}) => /icebreaker/i.test(name)), 'the Roles screen shows the Icebreaker card');
      for (const {name, text, content} of names) {
        if (text[0] < content[0] - 0.5 || text[1] > content[1] + 0.5) {
          failures.push(`${viewport.width}px "${name}" spans ${text.join('-')} outside its panel content ${content.join('-')}`);
        }
      }
    }, {rootFontSize: '32px', sfMonoWidth: true});
  }
  assert.deepEqual(failures, [], `Fleet-card names past their panels with SF Mono's width:\n${failures.join('\n')}`);
});

// The console page tabs, ship-system values (OPERATIONAL, and MAINTENANCE in their rules)
// and maintenance choice labels (HYDROPONICS, WATER RECLAMATION, CONSTRUCTION BAY) keep
// whole words at SF Mono's width.
const CONSOLE_WORDS = ['.console-workspace__nav button', '.aegis-system dd', '.maintenance-controls label'].join(',');
const CONSOLE_WORD_CASES = [
  {viewport: NARROW_PHONE, rootFontSize: '16px'},
  {viewport: NARROW_PHONE, rootFontSize: '32px'},
  {viewport: PHONE, rootFontSize: '32px'},
];

test('with Safari\'s SF Mono width on 320 and 390 px phones, console tabs, system values and maintenance labels keep whole words', async () => {
  const failures = [];
  for (const target of [AEGIS_CONSOLE, ICEBREAKER_PAGE]) {
    for (const {viewport, rootFontSize} of CONSOLE_WORD_CASES) {
      await withConsolePage(target, viewport, async (page) => {
        const split = unhyphenatedSplits(await measureWordBreaks(page, CONSOLE_WORDS));
        if (split.length > 0) {
          await page.screenshot({path: `${EVIDENCE}/sf-mono-words-${target.name}-${viewport.width}x${viewport.height}-${rootFontSize}.png`, fullPage: true});
          failures.push(`${target.name} ${viewport.width}x${viewport.height} ${rootFontSize}: ${split.map(shownSplit).join(', ')}`);
        }
      }, {rootFontSize, sfMonoWidth: true});
    }
  }
  assert.deepEqual(failures, [], `Console words split with SF Mono's width:\n${failures.join('\n')}`);
});

// Typography review 0.5.90, finding 2: on the Roles screen the AEGIS card's console
// status (HELD BY YOU) and its action arrow are ICN-blue text, so each must reach the
// 4.5:1 its nation line holds (#612).
test('the Roles screen AEGIS card\'s ICN-blue console status and action arrow have readable contrast', async () => {
  const failures = [];
  const cardRatios = [];
  const checked = new Set();
  for (const viewport of [DESKTOP, NARROW_PHONE]) {
    await withConsolePage(ROLES_PAGE, viewport, async (page) => {
      await page.locator('.fleet-card--aegis .fleet-card__console-status').first().waitFor({state: 'visible', timeout: 15_000});
      await page.screenshot({path: `${EVIDENCE}/roles-blue-text-${viewport.width}x${viewport.height}-root16.png`, fullPage: true});
      for (const probe of await measureBlueTextContrast(page, '.fleet-card--aegis')) {
        checked.add(probe.label.replace(/ ".*$/, ''));
        cardRatios.push(probe.lowest);
        if (probe.lowest < MIN_TEXT_CONTRAST) {
          failures.push(`${viewport.width}x${viewport.height} ${probe.label} in rgb(${probe.rgb.map(Math.round).join(', ')}) ` +
            `reaches only ${probe.lowest.toFixed(2)}:1`);
        }
      }
    });
  }
  recordLowest('Roles AEGIS card ICN-blue status and arrow', cardRatios);
  for (const part of ['span.fleet-card__console-status', 'span.fleet-card__action::after']) {
    assert.ok([...checked].some((label) => label.startsWith(part)), `the AEGIS card shows ${part} in ICN blue (checked ${[...checked].join(', ')})`);
  }
  assert.deepEqual(failures, [], `AEGIS card blue text below ${MIN_TEXT_CONTRAST}:1:\n${failures.join('\n')}`);
});

// Typography review 0.5.90, finding 3: the jump drive's coordinate readout (0000) stays
// inside its readout and clear of the digit steppers, on a desktop at 200% text.
async function measureCoordinateReadout(page) {
  return page.evaluate(() => {
    const problems = [];
    const span = (box) => `${Math.round(box.left)}-${Math.round(box.right)}x${Math.round(box.top)}-${Math.round(box.bottom)}`;
    for (const drive of document.querySelectorAll('.console-workspace .jump-drive')) {
      const value = drive.querySelector('.jump-drive__value');
      if (!value) continue;
      const range = document.createRange();
      range.selectNodeContents(value);
      const text = range.getBoundingClientRect();
      const readout = value.closest('.jump-drive__readout').getBoundingClientRect();
      if (text.left < readout.left - 0.5 || text.right > readout.right + 0.5) {
        problems.push(`"${value.textContent.trim()}" spans ${span(text)} outside its readout ${span(readout)}`);
      }
      for (const digit of drive.querySelectorAll('.jump-drive__digit')) {
        const box = digit.getBoundingClientRect();
        if (text.right > box.left + 0.5 && text.left < box.right - 0.5 && text.bottom > box.top + 0.5 && text.top < box.bottom - 0.5) {
          problems.push(`"${value.textContent.trim()}" ${span(text)} overlaps a digit stepper ${span(box)}`);
        }
      }
    }
    return problems;
  });
}

test('at 1440x900 with 200% text, the AEGIS jump drive coordinate readout stays clear of the digit steppers', async () => {
  let problems = [];
  for (const sfMonoWidth of [false, true]) {
    await withConsolePage(AEGIS_CONSOLE, DESKTOP, async (page) => {
      await page.locator('.jump-drive').first().screenshot({path: `${EVIDENCE}/admiral-jump-drive-1440x900-root32${sfMonoWidth ? '-sf-mono' : ''}.png`});
      problems.push(...(await measureCoordinateReadout(page)).map((problem) => `${sfMonoWidth ? 'SF Mono width: ' : ''}${problem}`));
    }, {rootFontSize: '32px', sfMonoWidth});
  }
  assert.deepEqual(problems, [], `AEGIS coordinate readout at 1440x900, 32px root:\n${problems.join('\n')}`);
});

// Typography review 0.5.90, finding 4: on a phone at 200% text the facilitator's Wolf
// attack preparation keeps a readable width, so its hold notice and Wolf card labels keep
// whole words. The hold notice comes from the live facilitator feed, which a prepared
// offline session cannot reach, so the check places the markup GmConsole renders for it
// (class names, label and three paragraphs, with the boarding hold's server copy) where
// GmConsole renders it: after the Declare Wolf attack actions.
const WOLF_ATTACK_HOLD = '<section class="gm-event-alert gm-event-alert--critical" aria-label="Wolf attack hold">' +
  '<p>Attack held // boarding</p>' +
  '<p>Craft fighter-wing-alpha has no eligible holder in fleet group fleet-1 after AEGIS was destroyed.</p>' +
  '<p>Fix the craft custody named above: in Shuttle control, the facilitator uses Hand off control to give it ' +
  'to its printed owner or a connected player in their fleet group, which is allowed while this hold stands. ' +
  'The attack finishes as soon as that is done.</p></section>';
const GM_WOLF_PREPARATION = {name: 'gm-wolf-preparation', route: '/gm', state: gmPreparedSession(), ready: '.gm-wolf-preparation'};

test('on 320 and 390 px phones with 200% text, the Wolf attack hold notice, Wolf card labels and modifier choices keep whole words', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withConsolePage(GM_WOLF_PREPARATION, viewport, async (page) => {
      const placed = await page.evaluate((markup) => {
        const actions = [...document.querySelectorAll('.gm-wolf-preparation button')]
          .find((button) => /Declare Wolf attack/.test(button.textContent))?.closest('.gm-turn-control__actions');
        actions?.insertAdjacentHTML('afterend', markup);
        return Boolean(actions);
      }, WOLF_ATTACK_HOLD);
      assert.ok(placed, 'the Wolf attack preparation shows its Declare Wolf attack actions');
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const hold = page.locator('[aria-label="Wolf attack hold"]');
      await hold.scrollIntoViewIfNeeded();
      await page.screenshot({path: `${EVIDENCE}/gm-wolf-hold-${viewport.width}x${viewport.height}-root32.png`});
      // A compound written with a slash (ENGINEERING/SERVICE, 19 letters) is not one
      // word, and the engine offers no break after its slash, so it may break within.
      const split = unhyphenatedSplits(await measureWordBreaks(page,
        '[aria-label="Wolf attack hold"] p, .gm-wolf-preparation__cards label, .gm-wolf-preparation__check',
        '.gm-wolf-preparation')).filter(({word}) => !word.includes('/'));
      const width = Math.round((await hold.boundingBox()).width);
      if (split.length > 0) failures.push(`${viewport.width}px (hold notice ${width}px wide): ${split.map(shownSplit).join(', ')}`);
    }, {rootFontSize: '32px', sfMonoWidth: true});
  }
  assert.deepEqual(failures, [], `Wolf attack preparation words split at 200% text:\n${failures.join('\n')}`);
});

// Typography recheck of 0.5.90, finding B1: the Admiral reads the AEGIS Battle Sheet
// (#628) inside the ship console's identity panel. At 200% text on 320 and 390 px phones
// its panels and Wolf range choices, and every heading, revision, paragraph and control
// in them, stay inside that panel and the phone and keep whole words, at Safari's SF Mono
// width (the widest monospace face it paints). Only the Battle Sheet is measured: the
// harness page also holds other panels.
async function measureBattleSheetFit(page) {
  return page.evaluate(() => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
    const frame = document.querySelector('.ship-console__identity');
    const frameStyle = getComputedStyle(frame);
    const frameBox = frame.getBoundingClientRect();
    const right = Math.min(innerWidth, frameBox.right - parseFloat(frameStyle.borderRightWidth) - parseFloat(frameStyle.paddingRight));
    for (const panel of frame.querySelectorAll('.aegis-cnc-panel, .wolf-range-action')) {
      for (const element of [panel, ...panel.querySelectorAll('h2, h3, p, span, legend, label, button, select')]) {
        const box = element.getBoundingClientRect();
        if (box.width > 2 && box.right > right + 0.5) {
          problems.push(`${describe(element)} ends at ${Math.round(box.right)}, past the ship console panel's content edge at ${Math.round(right)}`);
        }
      }
    }
    return problems;
  });
}

test('at 320x844 with 200% text and Safari\'s SF Mono width, the AEGIS Battle Sheet panels stay inside the ship console and the phone', async () => {
  let problems = [];
  await withHarnessPanel('battle-sheet', NARROW_PHONE, '#aegis-cnc-title', async (page) => {
    await page.screenshot({path: `${EVIDENCE}/battle-sheet-320x844-root32.png`, fullPage: true});
    problems = await measureBattleSheetFit(page);
  }, {rootFontSize: '32px', sfMonoWidth: true});
  assert.deepEqual(problems, [], `AEGIS Battle Sheet overflow at 320x844, 32px root:\n${problems.join('\n')}`);
});

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, the AEGIS Battle Sheet and its Wolf range choices fit and keep whole words', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withHarnessPanel('battle-sheet', viewport, '#aegis-cnc-title', async (page) => {
      // A slash compound or a timestamp is not one word (see the hold notice check).
      const split = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT.concat(', legend, time'), '.ship-console__identity'))
        .filter(({word}) => !word.includes('/') && !/\d{4}-/.test(word));
      const problems = [...await measureBattleSheetFit(page), ...split.map(shownSplit)];
      if (problems.length > 0) failures.push(`${viewport.width}px:\n  ${problems.join('\n  ')}`);
    }, {rootFontSize: '32px', sfMonoWidth: true});
  }
  assert.deepEqual(failures, [], `AEGIS Battle Sheet at 200% text:\n${failures.join('\n')}`);
});

// Typography recheck of 0.5.90, finding F5: like the scout-taxi courier button, the
// Battle Sheet, the Wolf range choices, the Wolf Commander's actions and the
// facilitator's decision summary are sized from the root font, so a player's 200%
// text setting doubles them. Measured on a 390 px phone, in the same order on both loads.
const BATTLE_SHEET_TEXT = ['.aegis-cnc-panel', '.wolf-range-action', '.gm-wolf-decisions']
  .flatMap((panel) => [`${panel} p`, `${panel} h2`, `${panel} h3`, `${panel} span`, `${panel} strong`, `${panel} legend`,
    `${panel} label`, `${panel} time`, `${panel} button`, `${panel} select`])
  .concat('.wolf-commander-panel__actions button').join(',');
const battleSheetTextSizes = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)]
  .filter((element) => element.getBoundingClientRect().width > 0
    && (/^(BUTTON|SELECT)$/.test(element.tagName) || [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())))
  .map((element) => ({
    text: `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} "${(element.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 32)}"`,
    size: Number.parseFloat(getComputedStyle(element).fontSize),
  })), BATTLE_SHEET_TEXT);

test('the AEGIS Battle Sheet, Wolf range choices, Wolf Commander actions and facilitator decision text doubles with a 200% root font', async () => {
  const sizes = {};
  for (const rootFontSize of ['16px', '32px']) {
    await withHarnessPanel('battle-sheet', PHONE, '#aegis-cnc-title', async (page) => {
      sizes[rootFontSize] = await battleSheetTextSizes(page);
    }, {rootFontSize});
  }
  const [atDefault, enlarged] = [sizes['16px'], sizes['32px']];
  assert.ok(atDefault.length > 20, `the harness shows the Battle Sheet text (${atDefault.length} elements)`);
  assert.deepEqual(enlarged.map(({text}) => text), atDefault.map(({text}) => text), 'both loads show the same text');
  const fixed = atDefault.flatMap(({text, size}, index) => Math.abs(enlarged[index].size - 2 * size) > 0.05
    ? [`${text}: ${size}px at a 16px root, ${enlarged[index].size}px at 32px`] : []);
  assert.deepEqual(fixed, [], `Battle Sheet text that does not double:\n${fixed.join('\n')}`);
});

// #613 follow-up: the Deep Nebula panel teaches a mechanic (each ship's open die, the hidden
// Nebula preparation), so its labels are System reference labels: at least 0.75rem
// (docs/AESTHETICS.md, System reference readability), and every line doubles at 200% text.
const NEBULA_PANEL = 'section[aria-label="Deep Nebula long jump"]';
async function nebulaPanelTextSizes(page) {
  return page.evaluate((panel) => [...document.querySelectorAll(`${panel} *`)]
    .filter((element) => element.getBoundingClientRect().width > 0
      && (element.tagName === 'BUTTON' || [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())))
    .map((element) => ({
      text: `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} "${(element.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 32)}"`,
      label: element.classList.contains('ship-resources__eyebrow'),
      size: Number.parseFloat(getComputedStyle(element).fontSize),
    })), NEBULA_PANEL);
}

test('the Deep Nebula panel labels read at least 0.75rem, and its text doubles with a 200% root font (#613)', async () => {
  const sizes = {};
  for (const rootFontSize of ['16px', '32px']) {
    await withHarnessPanel('nebula', PHONE, nebulaPreparationNote, async (page) => {
      sizes[rootFontSize] = await nebulaPanelTextSizes(page);
    }, {rootFontSize});
  }
  const [atDefault, enlarged] = [sizes['16px'], sizes['32px']];
  const labels = atDefault.filter(({label}) => label);
  assert.equal(labels.length, 2, `the harness shows the Deep Nebula and Nebula preparation labels (${labels.length})`);
  assert.deepEqual(enlarged.map(({text}) => text), atDefault.map(({text}) => text), 'both loads show the same text');
  const small = labels.flatMap(({text, size}) => size < 12 ? [`${text}: ${size}px at a 16px root`] : []);
  assert.deepEqual(small, [], `Deep Nebula labels below 0.75rem:\n${small.join('\n')}`);
  const fixed = atDefault.flatMap(({text, size}, index) => Math.abs(enlarged[index].size - 2 * size) > 0.05
    ? [`${text}: ${size}px at a 16px root, ${enlarged[index].size}px at 32px`] : []);
  assert.deepEqual(fixed, [], `Deep Nebula text that does not double:\n${fixed.join('\n')}`);
});

// Typography recheck of 0.5.90, finding F4 remainder: Safari and iOS keep a checkbox at
// its set size inside a flex label, where Chromium shrinks it to give the text room
// (measured in WebKit 2336: 38.4 px at a 32px root on a 320 px phone; Chromium 13.6 px),
// and give it WebKit's 2 px side margins (Chromium's are 4 px and 3 px). This check lays
// the Wolf modifier checkboxes out as WebKit does, at SF Mono's width, so the label text
// gets the room it gets in Safari: 73 px at 320, where WebKit splits only COMMANDER.
const WEBKIT_CHECKBOX_SIZING = '.gm-wolf-preparation__check input { flex-shrink: 0 !important; margin: 3px 2px !important; }';

test('on a 320 px phone with 200% text, Safari\'s checkbox sizing and SF Mono width, Wolf modifier labels keep whole words', async () => {
  let split = [];
  await withConsolePage(GM_WOLF_PREPARATION, NARROW_PHONE, async (page) => {
    await page.addStyleTag({content: WEBKIT_CHECKBOX_SIZING});
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const modifiers = page.locator('.gm-wolf-preparation__check').filter({hasText: 'Wolf Commander'});
    await modifiers.first().scrollIntoViewIfNeeded();
    await page.screenshot({path: `${EVIDENCE}/gm-wolf-modifiers-webkit-checkbox-320x844-root32.png`});
    // A compound written with a slash is not one word (see the hold notice check above).
    split = unhyphenatedSplits(await measureWordBreaks(page, '.gm-wolf-preparation__check', '.gm-wolf-preparation'))
      .filter(({word}) => !word.includes('/'));
  }, {rootFontSize: '32px', sfMonoWidth: true});
  assert.deepEqual(split.map(shownSplit), [], 'Wolf modifier labels split at 320x844, 32px root');
});

// Found follow-up #636: the replacement Wolf Commander reads the targeting panel inside
// their role brief (RoleBrief). At 200% text on 320 and 390 px phones the panel stays
// inside the role brief and the phone, everything in it stays inside the panel, and its
// words stay whole, at Safari's SF Mono width.
async function measureWolfCommanderFit(page) {
  return page.evaluate(() => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
    const contentEdges = (element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        left: Math.max(0, box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)),
        right: Math.min(innerWidth, box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)),
      };
    };
    // Each content edge is measured inward from the role brief screen, not from the
    // role brief's or panel's own box: a control wider than its column (REROLL SELECTED
    // DICE, typography recheck of 0.5.90c) widens the brief past the phone, and the
    // panel's and brief's own edges move out with it.
    const inset = (outer, element) => {
      const style = getComputedStyle(element);
      return {
        left: outer.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
        right: outer.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      };
    };
    const panel = document.querySelector('.wolf-commander-panel');
    const roleBrief = panel.closest('.role-brief');
    const screen = contentEdges(roleBrief.closest('.role-brief-screen'));
    const brief = inset(screen, roleBrief);
    const inner = inset(brief, panel);
    const check = (element, {left, right}, where) => {
      const box = element.getBoundingClientRect();
      if (box.width <= 2) return;
      if (box.right > right + 0.5) problems.push(`${describe(element)} ends at ${Math.round(box.right)}, past ${where} at ${Math.round(right)}`);
      if (box.left < left - 0.5) problems.push(`${describe(element)} starts at ${Math.round(box.left)}, before ${where} at ${Math.round(left)}`);
    };
    check(roleBrief, screen, 'the role brief screen\'s content edge');
    check(panel, brief, 'the role brief\'s content edge');
    for (const element of panel.querySelectorAll('h2, p, span, strong, small, legend, label, input, button, select')) {
      check(element, inner, 'the targeting panel\'s content edge');
    }
    return problems;
  });
}

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, the Wolf Commander targeting panel fits its role brief and keeps whole words (#636)', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withHarnessPanel('battle-sheet', viewport, '#wolf-commander-panel-title', async (page) => {
      // Scroll only down to the panel: a sideways scroll would hide a panel wider than the phone.
      await page.evaluate(() => scrollTo(0, document.querySelector('.wolf-commander-panel').getBoundingClientRect().top + scrollY));
      await page.screenshot({path: `${EVIDENCE}/wolf-commander-targeting-${viewport.width}x${viewport.height}-root32.png`});
      const split = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT.concat(', legend, small'), '.wolf-commander-panel'));
      const problems = [...await measureWolfCommanderFit(page), ...split.map(shownSplit)];
      if (problems.length > 0) failures.push(`${viewport.width}px:\n  ${problems.join('\n  ')}`);
    }, {rootFontSize: '32px', sfMonoWidth: true});
  }
  assert.deepEqual(failures, [], `Wolf Commander targeting panel at 200% text:\n${failures.join('\n')}`);
});

// #636: like the Battle Sheet, the targeting panel's text is sized from the root font,
// so a player's 200% text setting doubles it. Measured on a 390 px phone.
const WOLF_COMMANDER_TEXT = ['p', 'h2', 'span', 'strong', 'small', 'legend', 'label', 'button', 'select']
  .map((tag) => `.wolf-commander-panel ${tag}`).join(',');

test('the Wolf Commander targeting panel text doubles with a 200% root font (#636)', async () => {
  const sizes = {};
  for (const rootFontSize of ['16px', '32px']) {
    await withHarnessPanel('battle-sheet', PHONE, '#wolf-commander-panel-title', async (page) => {
      sizes[rootFontSize] = await page.evaluate((selector) => [...document.querySelectorAll(selector)]
        .filter((element) => element.getBoundingClientRect().width > 0
          && (/^(BUTTON|SELECT)$/.test(element.tagName) || [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())))
        .map((element) => ({
          text: `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} "${(element.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 32)}"`,
          size: Number.parseFloat(getComputedStyle(element).fontSize),
        })), WOLF_COMMANDER_TEXT);
    }, {rootFontSize});
  }
  const [atDefault, enlarged] = [sizes['16px'], sizes['32px']];
  assert.ok(atDefault.length > 10, `the harness shows the targeting panel text (${atDefault.length} elements)`);
  assert.deepEqual(enlarged.map(({text}) => text), atDefault.map(({text}) => text), 'both loads show the same text');
  const fixed = atDefault.flatMap(({text, size}, index) => Math.abs(enlarged[index].size - 2 * size) > 0.05
    ? [`${text}: ${size}px at a 16px root, ${enlarged[index].size}px at 32px`] : []);
  assert.deepEqual(fixed, [], `Wolf Commander targeting text that does not double:\n${fixed.join('\n')}`);
});

// Found follow-up #637: on a 320 px phone at 200% text, the facilitator's Wolf attack
// preparation status and hints (Declaration, transcription), its fieldset legends
// (Configured preparation markers) and its Save and Declare Wolf attack actions wrap
// between words, at Safari's SF Mono width. A break after a written hyphen
// (Source-owned) is allowed.
test('on a 320 px phone with 200% text and Safari\'s SF Mono width, the Wolf attack preparation hints, legends and actions keep whole words (#637)', async () => {
  let split = [];
  await withConsolePage(GM_WOLF_PREPARATION, NARROW_PHONE, async (page) => {
    await page.locator('.gm-wolf-preparation').scrollIntoViewIfNeeded();
    await page.screenshot({path: `${EVIDENCE}/gm-wolf-preparation-320x844-root32.png`, fullPage: true});
    split = unhyphenatedSplits(await measureWordBreaks(page, ['.gm-wolf-preparation > p', '.gm-wolf-preparation legend',
      '.gm-wolf-preparation .gm-turn-control__actions button'].join(','), '.gm-wolf-preparation'));
  }, {rootFontSize: '32px', sfMonoWidth: true});
  assert.deepEqual(split.map(shownSplit), [], 'Wolf attack preparation words split at 320x844, 32px root');
});

// Found follow-up #641: on the facilitator's console on a 320 px phone at 200% text,
// the election's Eligible voters legend, the Wolf Cult section title (INTELLIGENCE) and
// the New Eden preparation heading (PREPARATION) wrap between words, at Safari's SF Mono
// width. As in #637, the console wraps anywhere on phones and these columns are narrow.
test('on a 320 px phone with 200% text and Safari\'s SF Mono width, the facilitator\'s Eligible voters legend, Wolf Cult section title and New Eden preparation heading keep whole words (#641)', async () => {
  let split = [];
  let shown = [];
  await withConsolePage(GM_WOLF_PREPARATION, NARROW_PHONE, async (page) => {
    const selector = ['.presidential-election-workspace legend', '.gm-wolf-cult-intelligence > .gm-console__section-title',
      '.candidate-preparation__header h2'].join(',');
    shown = await page.evaluate((selector) => [...document.querySelectorAll(selector)]
      .filter((element) => element.closest('.gm-console') && element.getBoundingClientRect().width > 2)
      .map((element) => element.textContent.trim()), selector);
    await page.locator('.gm-wolf-cult-intelligence').scrollIntoViewIfNeeded();
    await page.screenshot({path: `${EVIDENCE}/gm-wolf-cult-title-320x844-root32.png`});
    split = unhyphenatedSplits(await measureWordBreaks(page, selector, '.gm-console'));
  }, {rootFontSize: '32px', sfMonoWidth: true});
  assert.deepEqual(shown, ['Eligible voters', 'Wolf Cult // private intelligence', 'New Eden preparation'],
    'the facilitator console shows the three headings');
  assert.deepEqual(split.map(shownSplit), [], 'facilitator console headings split at 320x844, 32px root');
});

// Found follow-up #642: the facilitator's election workspace on /gm takes its look from the
// election screen's stylesheet, which only the election routes loaded. On a fresh /gm
// load, with no visit to the election screen, it showed as unstyled browser controls.
// The expected values are the election screen's own: a bordered grid panel, an uppercase
// eyebrow, 0.68rem labels and legends, and 44 px fields.
test('on a fresh load of /gm, the facilitator\'s election workspace is styled as the election screen styles it (#642)', async () => {
  let look;
  await withConsolePage({name: 'gm-election', route: '/gm', state: gmPreparedSession(),
    ready: '.gm-console .presidential-election-workspace'}, DESKTOP, async (page) => {
    await page.locator('.gm-console .presidential-election-workspace').scrollIntoViewIfNeeded();
    await page.screenshot({path: `${EVIDENCE}/gm-election-workspace-1440x900.png`});
    look = await page.evaluate(() => {
      const workspace = document.querySelector('.gm-console .presidential-election-workspace');
      const style = (element) => getComputedStyle(element);
      const legend = workspace.querySelector('legend');
      const field = workspace.querySelector('select');
      return {
        display: style(workspace).display,
        border: `${style(workspace).borderTopWidth} ${style(workspace).borderTopStyle}`,
        eyebrow: style(workspace.querySelector(':scope > header > p:first-child')).textTransform,
        legend: style(legend).fontSize,
        label: style(workspace.querySelector('form label')).fontSize,
        fieldHeight: Math.round(field.getBoundingClientRect().height) >= 44,
      };
    });
  }, {});
  assert.deepEqual(look, {display: 'grid', border: '1px solid', eyebrow: 'uppercase', legend: '10.88px', label: '10.88px',
    fieldHeight: true}, 'the facilitator election workspace on a fresh /gm load');
});

// Found follow-up #643: in WebKit at 200% text on 320 and 390 px phones, the Battle
// Sheet's Wolf range hit selects widen the page to about 495 px. WebKit lays out a
// closed select's chosen text (Choose a live contact, about 415 px at 32 px) at its
// full width and, unless the select itself clips, counts it as overflow of every
// box around it, although it paints only what fits inside the select. Chromium always
// clips a select (its computed overflow stays clip whatever the page sets), so in
// Chromium this check measures what WebKit adds: unless a page rule in effect gives a
// hit select a clipping overflow or paint containment, where its chosen text would end.
async function measureWebKitSelectReach(page) {
  return page.evaluate(() => {
    const problems = [];
    const pageClips = (element) => {
      const clips = (style) => ['overflow', 'overflow-x', 'overflow-inline']
        .some((property) => /^(hidden|clip|auto|scroll)\b/.test(style.getPropertyValue(property)))
        || /\b(paint|strict|content)\b/.test(style.getPropertyValue('contain'));
      const walk = (rules) => [...rules].some((rule) => {
        if (rule instanceof CSSMediaRule) return matchMedia(rule.conditionText).matches && walk(rule.cssRules);
        if (rule instanceof CSSSupportsRule || rule instanceof window.CSSLayerBlockRule) return walk(rule.cssRules);
        return rule instanceof CSSStyleRule && element.matches(rule.selectorText) && clips(rule.style);
      });
      return clips(element.style) || [...document.styleSheets].some((sheet) => walk(sheet.cssRules));
    };
    for (const select of document.querySelectorAll('.ship-console__identity .wolf-range-action select')) {
      const box = select.getBoundingClientRect();
      if (box.width <= 2) continue;
      const style = getComputedStyle(select);
      if (pageClips(select)) continue;
      const probe = document.createElement('span');
      Object.assign(probe.style, {font: style.font, letterSpacing: style.letterSpacing, whiteSpace: 'pre',
        position: 'absolute', visibility: 'hidden'});
      probe.textContent = select.selectedOptions[0]?.textContent ?? '';
      document.body.append(probe);
      const reach = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
        + probe.getBoundingClientRect().width + parseFloat(style.paddingRight);
      probe.remove();
      if (reach > innerWidth + 0.5) {
        problems.push(`select "${select.getAttribute('aria-label')}" (${Math.round(box.left)}-${Math.round(box.right)}) lets WebKit count "${probe.textContent}" out to ${Math.round(reach)}px`);
      }
    }
    return problems;
  });
}

test('on 320 and 390 px phones with 200% text, the Battle Sheet\'s Wolf range target choices leave WebKit no sideways scroll (#643)', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withHarnessPanel('battle-sheet', viewport, '.wolf-range-action__target-choice select', async (page) => {
      const {scroll, reaching} = await measurePageScroll(page);
      const problems = [...await measureWebKitSelectReach(page)];
      if (scroll > 0) problems.push(`page scrolls ${scroll}px sideways: ${reaching.join('; ')}`);
      if (problems.length > 0) failures.push(`${viewport.width}px:\n  ${problems.join('\n  ')}`);
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual(failures, [], `Battle Sheet hit selects at 200% text:\n${failures.join('\n')}`);
});

// The same scenes in real WebKit, when it launches (CI installs Chromium only).
// CONSOLE_TEXT_WEBKIT_EXECUTABLE names a WebKit build when Playwright's own is missing, and
// CONSOLE_TEXT_REQUIRE_WEBKIT=1 fails the WebKit cases instead of skipping them. The run ends
// with a "WebKit: N ran, M skipped" line. Each WebKit case launches its own browser: one shared
// browser stalled after 15 to 20 cases in a long local run. Nothing here awaits at the top
// level, so a --test-name-pattern run cannot finish the root (and its after hooks) early.
const webkitEngine = optionalProofEngine({
  label: 'WebKit', requireVariable: 'CONSOLE_TEXT_REQUIRE_WEBKIT', executableVariable: 'CONSOLE_TEXT_WEBKIT_EXECUTABLE',
  launch: () => webkit.launch(process.env.CONSOLE_TEXT_WEBKIT_EXECUTABLE
    ? {executablePath: process.env.CONSOLE_TEXT_WEBKIT_EXECUTABLE} : {}),
});
after(() => webkitEngine.report());
// The running WebKit case's own browser (cases run one at a time).
let webkitBrowser;
async function withWebKit(t, check, options) {
  return webkitEngine.withBrowser(t, async (launched) => {
    webkitBrowser = launched;
    try {
      return await check(launched);
    } finally {
      webkitBrowser = undefined;
    }
  }, options);
}
const webkitTest = (name, check) => test(name, (t) => withWebKit(t, check));
const engineTest = (engineName, name, check) => (engineName === 'chromium' ? test(name, check) : webkitTest(name, check));

webkitTest('in WebKit on 320 and 390 px phones with 200% text, the Battle Sheet page does not scroll sideways (#643)',
  async () => {
    const failures = [];
    for (const viewport of [NARROW_PHONE, PHONE]) {
      await withHarnessPanel('battle-sheet', viewport, '.wolf-range-action__target-choice select', async (page) => {
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (scroll > 0) failures.push(`${viewport.width}px: page scrolls ${scroll}px sideways`);
      }, {rootFontSize: '32px', engine: webkitBrowser});
    }
    assert.deepEqual(failures, [], `Battle Sheet in WebKit at 200% text:\n${failures.join('\n')}`);
  });

// Found follow-up #650: once the facilitator console loads the election stylesheet
// (#642), its election workspace on a 320 px phone at 200% text splits words
// (Presidential, Facilitator, Campaigning) and its selects cut off their chosen
// text (Plurality, Prohibited, Current Office Remains), and the Elect a Vice
// President checkbox sits on its own row above its label at every size.
const GM_ELECTION = {name: 'gm-election', route: '/gm', state: gmPreparedSession(),
  ready: '.gm-console .presidential-election-workspace'};
const GM_ELECTION_WORKSPACE = '.gm-console .presidential-election-workspace';

// Whether each visible select in the workspace shows its whole chosen text. A copy of
// the select holding only that choice, styled as the select is, is laid out by the
// engine outside the page. The choice reads in full when it fits the select on one
// line, or when the select wraps it: then each of its words fits the select's width,
// the copy at that width grows taller than one line, and the select is at least as
// tall as that copy.
async function measureChosenText(page, within) {
  return page.evaluate((within) => {
    const problems = [];
    const copied = ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant',
      'line-height', 'letter-spacing', 'text-transform', 'box-sizing', 'appearance', '-webkit-appearance',
      'white-space', 'overflow-wrap', 'word-break', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
      'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
      'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style'];
    for (const select of document.querySelectorAll(`${within} select`)) {
      const box = select.getBoundingClientRect();
      if (getComputedStyle(select).display === 'none' || box.width <= 2) continue;
      const style = getComputedStyle(select);
      const copy = (text, width) => {
        const probe = document.createElement('select');
        probe.append(new Option(text));
        for (const property of copied) probe.style.setProperty(property, style.getPropertyValue(property));
        Object.assign(probe.style, {position: 'absolute', left: '0', top: '0', minWidth: '0', maxWidth: 'none',
          minHeight: '0', height: 'auto', width: width === undefined ? 'auto' : `${width}px`});
        document.body.append(probe);
        const size = probe.getBoundingClientRect();
        probe.remove();
        return size;
      };
      const choice = select.selectedOptions[0]?.text ?? '';
      const words = choice.split(/\s+/).filter(Boolean);
      const oneLine = copy(choice).width <= box.width + 0.5;
      const wordsFit = words.every((word) => copy(word).width <= box.width + 0.5);
      const wrapped = copy(choice, box.width).height;
      const wraps = wrapped > copy(words[0] ?? '', box.width).height + 0.5;
      const tallEnough = box.height + 0.5 >= wrapped;
      if (oneLine || (wordsFit && wraps && tallEnough)) continue;
      const name = select.labels?.[0]?.firstChild?.textContent.trim() || select.getAttribute('aria-label') || select.id;
      problems.push(`select "${name}" cuts "${choice}" (${Math.round(box.width)}x${Math.round(box.height)}px; `
        + `one line needs ${Math.round(copy(choice).width)}px, words ${wordsFit ? 'fit' : 'do not fit'}, `
        + `${wraps ? `wraps to ${Math.round(wrapped)}px` : 'does not wrap'})`);
    }
    return problems;
  }, within);
}

// Where the Elect a Vice President checkbox sits against the first letter of its label.
const viceCheckboxPlacement = (page) => page.evaluate((within) => {
  const label = [...document.querySelectorAll(`${within} form label`)]
    .find((element) => element.textContent.includes('Elect a Vice President'));
  const checkbox = label.querySelector('input[type="checkbox"]').getBoundingClientRect();
  const text = [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.includes('Elect'));
  const range = document.createRange();
  const at = text.data.indexOf('Elect');
  range.setStart(text, at);
  range.setEnd(text, at + 1);
  const letter = range.getBoundingClientRect();
  return {
    beside: letter.left >= checkbox.right - 0.5 && letter.top < checkbox.bottom && letter.bottom > checkbox.top,
    checkbox: `${Math.round(checkbox.left)},${Math.round(checkbox.top)} ${Math.round(checkbox.width)}x${Math.round(checkbox.height)}`,
    label: `${Math.round(letter.left)},${Math.round(letter.top)}`,
  };
}, GM_ELECTION_WORKSPACE);

const ELECTION_TEXT = [READABLE_TEXT, 'legend'].join(',');
async function electionWorkspaceProblems(page, viewport) {
  const split = unhyphenatedSplits(await measureWordBreaks(page, ELECTION_TEXT, GM_ELECTION_WORKSPACE));
  const placement = await viceCheckboxPlacement(page);
  return [
    ...split.map(shownSplit),
    ...await measureChosenText(page, GM_ELECTION_WORKSPACE),
    ...placement.beside ? [] : [`the Vice President checkbox (${placement.checkbox}) is not beside its label (${placement.label})`],
  ].map((problem) => `${viewport.width}px: ${problem}`);
}

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, the facilitator\'s election workspace keeps whole words and shows each chosen choice in full (#650)', async () => {
  const failures = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withConsolePage(GM_ELECTION, viewport, async (page) => {
      await page.locator(GM_ELECTION_WORKSPACE).scrollIntoViewIfNeeded();
      await page.locator(GM_ELECTION_WORKSPACE).screenshot({path: `${EVIDENCE}/gm-election-workspace-${viewport.width}x844-root32.png`});
      failures.push(...await electionWorkspaceProblems(page, viewport));
    }, {rootFontSize: '32px', sfMonoWidth: true});
  }
  assert.deepEqual(failures, [], `facilitator election workspace at 200% text:\n${failures.join('\n')}`);
});

test('the facilitator\'s Elect a Vice President checkbox sits beside its label on phones, desktops and short landscape screens (#650)', async () => {
  const failures = [];
  for (const [viewport, rootFontSize] of [[NARROW_PHONE], [PHONE], [DESKTOP], [{width: 844, height: 390}], [NARROW_PHONE, '32px']]) {
    await withConsolePage(GM_ELECTION, viewport, async (page) => {
      const placement = await viceCheckboxPlacement(page);
      if (!placement.beside) {
        failures.push(`${viewport.width}x${viewport.height}${rootFontSize ? ` ${rootFontSize} root` : ''}: checkbox ${placement.checkbox}, label ${placement.label}`);
      }
    }, {rootFontSize});
  }
  assert.deepEqual(failures, [], `Elect a Vice President checkbox placement:\n${failures.join('\n')}`);
});

webkitTest('in WebKit on 320 and 390 px phones with 200% text, the facilitator\'s election workspace keeps whole words, shows each chosen choice in full and keeps its checkbox beside its label (#650)',
  async () => {
    const failures = [];
    for (const viewport of [NARROW_PHONE, PHONE]) {
      await withConsolePage(GM_ELECTION, viewport, async (page) => {
        failures.push(...await electionWorkspaceProblems(page, viewport));
      }, {rootFontSize: '32px', engine: webkitBrowser});
    }
    assert.deepEqual(failures, [], `facilitator election workspace in WebKit at 200% text:\n${failures.join('\n')}`);
  });

// #613 (613-A-parity): a ship lost in the Deep Nebula switches its crew straight to the loss
// screen, so that screen must say which face they rolled, the printed mark it failed against
// and why the ship was lost. It runs in the built app shell, under the fixed header and ticker.
const NEBULA_LOSS = {
  name: 'nebula-loss-screen', route: '/escape', ready: '#escape-state-title',
  state: (() => {
    const prepared = preparedSession('admiral');
    return {...prepared,
      session: {...prepared.session, currentTurn: 4,
        shipActionClosures: {aegis: {reason: 'lost-in-nebula', cycle: 4, populationLost: 3000}},
        currentMemberNebulaLoss: {shipId: 'aegis', face: 2, edition: 'home'}},
      me: {...prepared.me, activeConsoleRoleId: null,
        escapeState: {status: 'pending', shipId: 'aegis', destructionEventId: 'nebula-loss-nebula-aegis-1', revision: 3}},
      lastRoute: '/escape'};
  })(),
};
const NEBULA_LOSS_VIEWPORTS = [{width: 360, height: 800}, PHONE, DESKTOP, {width: 844, height: 390}];

test('a ship lost in the Deep Nebula shows its crew the face it rolled, the mark it missed and why, in the app shell at 100% and 200% text (#613)', async () => {
  const failures = [];
  for (const viewport of NEBULA_LOSS_VIEWPORTS) {
    for (const rootFontSize of ['16px', '32px']) {
      const at = `${viewport.width}x${viewport.height} ${rootFontSize} root`;
      await withConsolePage(NEBULA_LOSS, viewport, async (page) => {
        await page.screenshot({path: `${EVIDENCE}/nebula-loss-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
        const view = await page.evaluate(() => {
          const shown = (element) => !!element && element.checkVisibility({visibilityProperty: true}) &&
            element.getBoundingClientRect().width > 2;
          const header = document.querySelector('header.app-header');
          const title = document.querySelector('#escape-state-title');
          const panel = title?.closest('section');
          const lines = [...(panel?.querySelectorAll('p, dt, dd, h1, a, button') ?? [])].filter(shown);
          return {
            header: shown(header), ticker: shown(document.querySelector('.fleet-broadcast')),
            titleBelowHeader: !!header && !!title &&
              title.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1,
            text: panel?.innerText.replace(/\s+/g, ' ') ?? '',
            outside: lines.filter((element) => {
              const box = element.getBoundingClientRect();
              return box.left < -0.5 || box.right > innerWidth + 0.5;
            }).map((element) => element.textContent.trim().slice(0, 40)),
            horizontalScroll: document.documentElement.scrollWidth - innerWidth,
          };
        });
        if (!view.header) failures.push(`${at}: the app header is not shown`);
        if (!view.ticker) failures.push(`${at}: the fleet ticker is not shown`);
        if (!view.titleBelowHeader) failures.push(`${at}: the loss title sits under the fixed header`);
        for (const expected of [/AEGIS rolled 2/, /Die rolled\s*2/i, /9 or more/, /fell short/i, /Nebula preparation/]) {
          if (!expected.test(view.text)) failures.push(`${at}: the loss screen does not say ${expected}`);
        }
        if (/modifier|threshold|total|\+\d/i.test(view.text)) failures.push(`${at}: the loss screen states a hidden value`);
        if (view.outside.length > 0) failures.push(`${at}: text outside the viewport: ${view.outside.join(' | ')}`);
        if (view.horizontalScroll > 0) failures.push(`${at}: page scrolls horizontally by ${view.horizontalScroll}px`);
      }, {rootFontSize});
    }
  }
  assert.deepEqual(failures, [], `Deep Nebula loss screen:\n${failures.join('\n')}`);
});

// #620 review-2 N6, S1 and N1: on the facilitator's ship card, the crew-note hint stays a short
// block at 200% text (the shipped wording takes 10 lines on a 390 px phone at 200% text; the
// first wording took about 20, so 12 is the bound), and the
// card's "crew reads" note and the ship census's population note read in full, in survivors,
// inside their boxes, at phone, desktop and short-landscape sizes.
const CREW_NOTE_RULINGS = {shepherd: {
  population: {counter: 'population', change: -2000, note: 'The infirmary was overrun.', cycle: 3},
  fuel: {counter: 'resource', resourceId: 'fuel', change: -2, note: 'A coolant leak vented the reserve.', cycle: 3},
}};
const GM_CREW_NOTE = {name: 'gm-crew-note', route: '/gm',
  state: gmPreparedSession({shipCounterRulingNotes: CREW_NOTE_RULINGS}),
  ready: '.gm-fleet-resource-ship__note'};
const SHIP_RULING_NOTE = {name: 'ship-ruling-note', route: '/ships/shepherd/roles/shepherd-scientist',
  state: (() => {
    const state = preparedSession('shepherd-scientist');
    state.session.shipCounterRulingNotes = CREW_NOTE_RULINGS;
    return state;
  })(), ready: '.ship-counter-ruling'};

// Each watched box: its whole text inside its own width, and inside the viewport.
async function measureNoteBoxes(page, selectors) {
  return page.evaluate((selectors) => selectors.flatMap((selector) => {
    const element = document.querySelector(selector);
    if (!element) return [`${selector} is not shown`];
    const box = element.getBoundingClientRect();
    const problems = [];
    if (element.scrollWidth > element.clientWidth + 1) problems.push(`${selector} text is wider than its box`);
    if (box.left < -0.5 || box.right > innerWidth + 0.5) problems.push(`${selector} leaves the viewport`);
    return problems;
  }).concat(document.documentElement.scrollWidth > innerWidth
    ? [`page scrolls horizontally by ${document.documentElement.scrollWidth - innerWidth}px`] : []), selectors);
}

test('the facilitator\'s crew-note hint stays short and both ruling notes read in full at 200% text (#620)', async () => {
  const failures = [];
  const SHORT_LANDSCAPE = {width: 844, height: 390};
  for (const [viewport, rootFontSize] of [[PHONE, '32px'], [DESKTOP, undefined], [DESKTOP, '32px'],
    [SHORT_LANDSCAPE, '32px']]) {
    const at = `${viewport.width}x${viewport.height}${rootFontSize ? ' root 32px' : ''}`;
    await withConsolePage(GM_CREW_NOTE, viewport, async (page) => {
      const card = page.getByRole('group', {name: 'Shepherd resource controls'});
      await card.locator('.gm-fleet-resource-ship__note').scrollIntoViewIfNeeded();
      await page.screenshot({path: `${EVIDENCE}/gm-crew-note-${viewport.width}x${viewport.height}${rootFontSize ? '-root32' : ''}.png`});
      const crewReads = await card.getByRole('note', {name: 'What the Shepherd crew reads'}).innerText();
      if (!/Survivor Population −2,000 survivors — The infirmary was overrun\./.test(crewReads)) {
        failures.push(`${at}: the GM card reads "${crewReads}"`);
      }
      const hintLines = await page.evaluate(() => {
        const hint = document.querySelector('#shepherd-crew-note-hint');
        return hint ? Math.round(hint.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(hint).lineHeight)) : 0;
      });
      if (hintLines < 1 || hintLines > 12) failures.push(`${at}: the crew-note hint takes ${hintLines} lines`);
      for (const problem of await measureNoteBoxes(page, ['#shepherd-crew-note-hint', '.gm-fleet-resource-ship__crew-reads'])) {
        failures.push(`${at} GM: ${problem}`);
      }
    }, {rootFontSize});
    await withConsolePage(SHIP_RULING_NOTE, viewport, async (page) => {
      const note = page.getByRole('note', {name: 'Facilitator ruling on Survivor Population'});
      await note.scrollIntoViewIfNeeded();
      await page.screenshot({path: `${EVIDENCE}/ship-ruling-note-${viewport.width}x${viewport.height}${rootFontSize ? '-root32' : ''}.png`});
      const text = await note.innerText();
      if (!/Survivor Population −2,000 survivors — The infirmary was overrun\./.test(text)) {
        failures.push(`${at}: the ship census reads "${text}"`);
      }
      for (const problem of await measureNoteBoxes(page, ['.ship-census .ship-counter-ruling'])) {
        failures.push(`${at} ship: ${problem}`);
      }
    }, {rootFontSize});
  }
  assert.deepEqual(failures, [], `Crew ruling notes:\n${failures.join('\n')}`);
});

// #655 B1: the pause banner at pursuit 10 is the first thing in the page, under the
// fixed header, the fleet ticker and, on ship routes, the DRADIS plot. A scratch page
// without that chrome cannot show whether a player can read it, so this opens it in
// the real app shell on a real route. Every line of the banner must be topmost at some
// reachable scroll position: here, the line scrolled towards the middle of the screen.
const PAUSE_WINDOW = {type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3, openedAt: STAMP};
const PAUSE_SCENES = [
  {
    name: 'paused-ship', route: '/ships/aegis/roles/admiral',
    state: (() => {
      const state = preparedSession('admiral');
      state.session.pursuitEmergencyWindow = PAUSE_WINDOW;
      return state;
    })(),
    ready: '.console-workspace',
  },
  {
    name: 'paused-offered-roles', route: '/console',
    state: (() => {
      const state = preparedSession('admiral');
      state.session.pursuitEmergencyWindow = {...PAUSE_WINDOW, status: 'offered'};
      return state;
    })(),
    ready: '.fleet-pause-banner',
  },
];
const PAUSE_VIEWPORTS = [{width: 360, height: 740}, PHONE, DESKTOP, {width: 844, height: 390}];

async function measurePauseBannerReadability(page) {
  return page.evaluate(async () => {
    const problems = [];
    const banner = document.querySelector('.fleet-pause-banner');
    if (!banner) return ['no .fleet-pause-banner in the page'];
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    for (const paragraph of banner.querySelectorAll('p')) {
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const lines = [...range.getClientRects()].filter((rect) => rect.width > 2 && rect.height > 2)
        .map((rect) => ({top: rect.top + scrollY, left: rect.left, right: rect.right, height: rect.height}));
      const label = paragraph.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
      for (const [index, line] of lines.entries()) {
        scrollTo(0, Math.max(0, line.top + line.height / 2 - innerHeight / 2));
        await frame();
        const y = line.top - scrollY + line.height / 2;
        for (const fraction of [0.05, 0.5, 0.95]) {
          const x = line.left + (line.right - line.left) * fraction;
          const top = document.elementFromPoint(x, y);
          if (!top || !paragraph.contains(top) && top !== paragraph) {
            const cover = top ? `${top.tagName.toLowerCase()}.${String(top.className).trim().split(/\s+/).join('.')}` : 'nothing';
            problems.push(`"${label}" line ${index + 1} at ${Math.round(fraction * 100)}% is under ${cover}`);
            break;
          }
        }
      }
    }
    scrollTo(0, 0);
    return problems;
  });
}

async function pauseBannerProblems(engine, engineName) {
  const problems = [];
  for (const scene of PAUSE_SCENES) {
    for (const viewport of PAUSE_VIEWPORTS) {
      for (const rootFontSize of ['16px', '32px']) {
        await withConsolePage({...scene, ready: `${scene.ready}`}, viewport, async (page) => {
          await page.locator('.fleet-pause-banner').waitFor({state: 'visible', timeout: 15_000});
          const size = `${viewport.width}x${viewport.height}-root${rootFontSize.replace('px', '')}`;
          await page.screenshot({path: `${EVIDENCE}/pause-banner-${scene.name}-${engineName}-${size}.png`});
          for (const problem of await measurePauseBannerReadability(page)) {
            problems.push(`${scene.name} ${size}: ${problem}`);
          }
        }, {rootFontSize, engine});
      }
    }
  }
  return problems;
}

test('the pause banner reads in full inside the real app shell on phones, desktop and short landscape, at default and 200% text (#655)', async () => {
  const problems = await pauseBannerProblems(browser, 'chromium');
  assert.deepEqual(problems, [], `Pause banner hidden in the app shell:\n${problems.join('\n')}`);
});

webkitTest('in WebKit, the pause banner reads in full inside the real app shell (#655)',
  async () => {
    const problems = await pauseBannerProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], `Pause banner hidden in WebKit:\n${problems.join('\n')}`);
  });

// #655 m1: on a 1440x900 desktop with 200% text the instrument rail under DRADIS is
// shorter than the pursuit tracker, and the ship console clips what overflows it. The
// tracker's readout and status must be reachable by a scroll the player can make
// (the page or a scrolling box), never by scrolling a box that hides its overflow.
async function measureReachable(page, selectors) {
  return page.evaluate(async (selectors) => {
    const problems = [];
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (!element) { problems.push(`${selector} is missing`); continue; }
      element.scrollIntoView({block: 'center', inline: 'nearest'});
      for (let box = element.parentElement; box; box = box.parentElement) {
        const {overflowY} = getComputedStyle(box);
        if (overflowY === 'hidden' || overflowY === 'clip') box.scrollTop = 0;
      }
      await frame();
      const rect = element.getBoundingClientRect();
      const x = rect.left + Math.min(rect.width / 2, 24);
      const y = rect.top + rect.height / 2;
      const top = document.elementFromPoint(x, y);
      if (!top || !element.contains(top) && top !== element) {
        problems.push(`${selector} at ${Math.round(x)},${Math.round(y)} is under ${top ? `${top.tagName.toLowerCase()}.${String(top.className).trim().split(/\s+/).join('.')}` : 'nothing (off screen or clipped)'}`);
      }
    }
    return problems;
  }, selectors);
}

test('at 1440x900 with 200% text, the pursuit tracker readout and status can be scrolled into view (#655)', async () => {
  const admiral = ESCAPE_PAGES.find(({name}) => name === 'admiral-ship');
  let problems = [];
  await withConsolePage({...admiral, ready: '.pursuit-tracker'}, DESKTOP, async (page) => {
    problems = await measureReachable(page, ['.pursuit-tracker__countdown', '.pursuit-tracker__metric',
      '.pursuit-tracker__status']);
    await page.screenshot({path: `${EVIDENCE}/admiral-pursuit-tracker-1440x900-root32.png`});
  }, {rootFontSize: '32px'});
  assert.deepEqual(problems, [], `Pursuit tracker hidden at 1440x900, 32px root:\n${problems.join('\n')}`);
});

// #655: the tracker's word states (holding in this system, facilitator deciding, emergency
// jump offered) replace the cycle count with words. On a phone at 200% text each must wrap
// inside the tracker instead of running past it and the edge of the screen. A saved offline
// view has no pursuit value, so the tracker is mounted in a ship console's status rail.
async function trackerWordProblems(engine, engineName) {
  const problems = [];
  for (const scene of ['tracker-holding', 'tracker-deciding', 'tracker-offered']) {
    for (const viewport of [NARROW_PHONE, {width: 360, height: 740}]) {
      await withHarnessPanel(scene, viewport, '.pursuit-tracker', async (page) => {
        const size = `${viewport.width}x${viewport.height}`;
        await page.locator('.pursuit-tracker').screenshot({path: `${EVIDENCE}/${scene}-${engineName}-${size}-root32.png`});
        for (const problem of await page.evaluate(() => {
          const found = [];
          const edge = Math.min(innerWidth, document.querySelector('.pursuit-tracker').getBoundingClientRect().right);
          for (const element of document.querySelectorAll('.pursuit-tracker__countdown strong, .pursuit-tracker__basis')) {
            const box = element.getBoundingClientRect();
            if (box.width > 2 && box.right > edge + 1) {
              found.push(`"${element.textContent.trim().slice(0, 40)}" ends at ${Math.round(box.right)}, past ${Math.round(edge)}`);
            }
          }
          return found;
        })) problems.push(`${scene} ${size}: ${problem}`);
      }, {rootFontSize: '32px', engine});
    }
  }
  return problems;
}

test('on phones at 200% text, the pursuit tracker word states stay inside the tracker (#655)', async () => {
  const problems = await trackerWordProblems(browser, 'chromium');
  assert.deepEqual(problems, [], `Pursuit tracker words overflow:\n${problems.join('\n')}`);
});

webkitTest('in WebKit on phones at 200% text, the pursuit tracker word states stay inside the tracker (#655)',
  async () => {
    const problems = await trackerWordProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], `Pursuit tracker words overflow in WebKit:\n${problems.join('\n')}`);
  });

// #655 S1: in short landscape a notice at the top of a route (the pause banner, the crisis
// report or the fleet-group workspace, which fills .app-top-flow throughout live play) lets
// the status header scroll away so the notice can be read. The shared fleet ticker is
// release-critical and must stay painted on every joined screen (docs/TICKER_BEHAVIOR.md),
// so it stays on screen after the page is scrolled to its end, and the notice's first line
// is not covered by it. The pause banner stands in for any notice: the rule keys on the flow
// having content, and the workspace itself needs a live connection (see
// scripts/test-ticker-live-short-landscape.emulator.mjs for that live-session proof).
const TICKER_TEXT = 'SNN // SHORT LANDSCAPE TICKER CHECK';
const tickerSession = (route, status) => {
  const state = preparedSession('admiral');
  state.session.pursuitEmergencyWindow = {...PAUSE_WINDOW, status};
  state.session.fleetTicker = {
    revision: 7, nextSequence: 7, replayCursor: 7,
    current: {id: 'console-text:fleet-ticker:7', sequence: 7, source: 'press', priority: 50,
      text: TICKER_TEXT, tone: 'normal', gap: 'long', createdAt: STAMP},
    queued: [], draining: [], dismissed: [],
  };
  state.lastRoute = route;
  return state;
};
const TICKER_NOTICE_SCENES = [
  {name: 'roles', route: '/console', state: tickerSession('/console', 'offered'), ready: '.fleet-pause-banner'},
  {name: 'ship-roles', route: '/ships/aegis/roles', state: tickerSession('/ships/aegis/roles', 'awaiting-gm-decision'),
    ready: '.fleet-pause-banner'},
  {name: 'ship', route: '/ships/aegis/roles/admiral', state: tickerSession('/ships/aegis/roles/admiral', 'awaiting-gm-decision'),
    ready: '.fleet-pause-banner'},
];
const SHORT_LANDSCAPES = [{width: 844, height: 390}, {width: 1024, height: 600}, {width: 1366, height: 650}];

async function measureTickerWithNotice(page) {
  return page.evaluate(async (expected) => {
    const problems = [];
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const name = (element) => element
      ? `${element.tagName.toLowerCase()}.${String(element.className).trim().split(/\s+/).join('.')}` : 'nothing';
    const tickerOnScreen = (where) => {
      const ticker = document.querySelector('.fleet-broadcast .fleet-ticker');
      const window_ = ticker?.querySelector('.fleet-ticker__window');
      if (!ticker || !window_) return [`${where}: no fleet ticker in the header`];
      const box = window_.getBoundingClientRect();
      if (box.width < 2 || box.height < 2 || box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) {
        return [`${where}: the ticker window is not on screen (${Math.round(box.top)}..${Math.round(box.bottom)} of ${innerHeight})`];
      }
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!top || !ticker.contains(top)) return [`${where}: the ticker is under ${name(top)}`];
      const label = ticker.querySelector('[role="status"]');
      const text = label?.getAttribute('aria-label') ?? label?.textContent ?? '';
      if (!text.includes(expected)) return [`${where}: the ticker reads "${text.trim().slice(0, 60)}"`];
      return [];
    };
    scrollTo(0, 0);
    await frame();
    problems.push(...tickerOnScreen('at the top'));
    const first = document.querySelector('.fleet-pause-banner p');
    if (first) {
      const range = document.createRange();
      range.selectNodeContents(first);
      const found = [...range.getClientRects()].find((rect) => rect.width > 2 && rect.height > 2);
      if (found) {
        // As the pause banner gate does: the line scrolled towards the middle of the screen,
        // which leaves it at the top of the page when the page cannot scroll that far.
        scrollTo(0, Math.max(0, found.top + scrollY + found.height / 2 - innerHeight / 2));
        await frame();
        const line = [...range.getClientRects()].find((rect) => rect.width > 2 && rect.height > 2);
        for (const fraction of [0.05, 0.5, 0.95]) {
          const top = document.elementFromPoint(line.left + (line.right - line.left) * fraction, line.top + line.height / 2);
          if (!top || !first.contains(top) && top !== first) {
            problems.push(`the notice's first line at ${Math.round(fraction * 100)}% is under ${name(top)}`);
            break;
          }
        }
      }
    }
    scrollTo(0, document.documentElement.scrollHeight);
    await frame();
    problems.push(...tickerOnScreen(`scrolled ${Math.round(scrollY)}px to the end`));
    scrollTo(0, 0);
    return problems;
  }, TICKER_TEXT);
}

async function tickerWithNoticeProblems(engine, engineName) {
  const problems = [];
  for (const scene of TICKER_NOTICE_SCENES) {
    for (const viewport of SHORT_LANDSCAPES) {
      for (const rootFontSize of ['16px', '32px']) {
        await withConsolePage(scene, viewport, async (page) => {
          await page.locator('.fleet-broadcast .fleet-ticker').first().waitFor({state: 'visible', timeout: 15_000});
          const size = `${viewport.width}x${viewport.height}-root${rootFontSize.replace('px', '')}`;
          for (const problem of await measureTickerWithNotice(page)) problems.push(`${scene.name} ${size}: ${problem}`);
          await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
          await page.screenshot({path: `${EVIDENCE}/ticker-notice-${scene.name}-${engineName}-${size}-end.png`});
        }, {rootFontSize, engine});
      }
    }
  }
  return problems;
}

test('in short landscape with a notice at the top of the route, the fleet ticker stays on screen at default and 200% text (#655)', async () => {
  const problems = await tickerWithNoticeProblems(browser, 'chromium');
  assert.deepEqual(problems, [], `Fleet ticker off screen with a notice showing:\n${problems.join('\n')}`);
});

webkitTest('in WebKit, in short landscape with a notice at the top of the route, the fleet ticker stays on screen (#655)',
  async () => {
    const problems = await tickerWithNoticeProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], `Fleet ticker off screen in WebKit with a notice showing:\n${problems.join('\n')}`);
  });

// #655 typography review 3 mn2: on a landscape phone the side safe areas hold the camera
// housing and rounded corners. The pause banner's text must sit inside them, as the rest of
// the chrome does. Chromium emulates the insets (47px, an iPhone in landscape) over CDP.
test('in landscape with side safe-area insets, the pause banner text stays inside them (#655)', async () => {
  const problems = [];
  const inset = 47;
  for (const rootFontSize of ['16px', '32px']) {
    await withConsolePage(TICKER_NOTICE_SCENES[0], {width: 844, height: 390}, async (page) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {left: inset, right: inset}});
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.screenshot({path: `${EVIDENCE}/pause-banner-safe-area-844x390-root${rootFontSize.replace('px', '')}.png`});
      problems.push(...(await page.evaluate((inset) => {
        const found = [];
        for (const element of document.querySelectorAll('.fleet-pause-banner p, .fleet-pause-banner h2, .fleet-pause-banner button')) {
          const range = document.createRange();
          range.selectNodeContents(element);
          for (const rect of [...range.getClientRects()].filter((box) => box.width > 2 && box.height > 2)) {
            if (rect.left < inset || rect.right > innerWidth - inset) {
              found.push(`"${element.textContent.trim().slice(0, 32)}" spans ${Math.round(rect.left)}-${Math.round(rect.right)}, inside a ${inset}px side inset`);
              break;
            }
          }
        }
        return found;
      }, inset)).map((problem) => `root ${rootFontSize}: ${problem}`));
    }, {rootFontSize});
  }
  assert.deepEqual(problems, [], `Pause banner text inside the safe area:\n${problems.join('\n')}`);
});

// #655 typography review 3 mn3: at 1440x900 with 200% text the status rail under DRADIS is a
// scroll window over the pursuit tracker. A keyboard user must reach it and scroll it:
// Safari's Option-Tab (Alt+Tab here) skips a scroller that takes no focus, so it takes focus,
// shows the focus ring, and scrolls with the arrow keys.
async function railKeyboardProblems(engine, engineName) {
  const admiral = ESCAPE_PAGES.find(({name}) => name === 'admiral-ship');
  const problems = [];
  await withConsolePage({...admiral, ready: '.pursuit-tracker'}, DESKTOP, async (page) => {
    const rail = page.locator('.ship-console__instruments').first();
    const overflow = await rail.evaluate((element) => element.scrollHeight - element.clientHeight);
    // Risk review 7 N4: a rail that stops overflowing would let this gate pass without a key press.
    if (overflow <= 1) { problems.push(`${engineName}: the fixture rail no longer overflows (${overflow}px), so the gate checks nothing`); return; }
    let reached = false;
    for (let press = 0; press < 150 && !reached; press += 1) {
      await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
      reached = await rail.evaluate((element) => document.activeElement === element);
    }
    if (!reached) { problems.push(`${engineName}: the keyboard never reaches the ${overflow}px rail scroller`); return; }
    const state = await rail.evaluate((element) => ({
      name: element.getAttribute('aria-label') ?? '', outline: getComputedStyle(element).outlineStyle,
      width: parseFloat(getComputedStyle(element).outlineWidth), top: element.scrollTop,
    }));
    if (!state.name) problems.push(`${engineName}: the focused rail has no accessible name`);
    if (state.outline === 'none' || !(state.width > 0)) problems.push(`${engineName}: the focused rail shows no focus ring`);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(150);
    if (await rail.evaluate((element) => element.scrollTop) <= state.top) problems.push(`${engineName}: the arrow keys do not scroll the rail`);
    await page.screenshot({path: `${EVIDENCE}/rail-keyboard-${engineName}-1440x900-root32.png`});
  }, {rootFontSize: '32px', engine});
  return problems;
}

test('at 1440x900 with 200% text, the keyboard reaches and scrolls the status rail (#655)', async () => {
  const problems = await railKeyboardProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit at 1440x900 with 200% text, the keyboard reaches and scrolls the status rail (#655)',
  async () => {
    const problems = await railKeyboardProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (typography review 4, older issues): at 200% text the ship role list scrolled 589px
// sideways at 1024x600 and 232px at 1440x900, in both engines. Media queries still evaluate at
// the 16px default, so the desktop two-column panel kept rem-sized column minimums that no
// longer fit. Checked in the real app shell: fixed header, ticker and ship DRADIS.
const SHIP_ROLE_LIST = {name: 'ship-role-list', route: '/ships/aegis/roles', state: preparedSession('admiral'),
  ready: '.role-select__grid .role-card'};
const SHIP_ROLE_LIST_VIEWPORTS = [{width: 1024, height: 600}, DESKTOP];

async function shipRoleListScrollProblems(engine, engineName) {
  const problems = [];
  for (const viewport of SHIP_ROLE_LIST_VIEWPORTS) {
    await withConsolePage(SHIP_ROLE_LIST, viewport, async (page) => {
      await page.screenshot({path: `${EVIDENCE}/ship-role-list-${engineName}-${viewport.width}x${viewport.height}-root32.png`});
      const {scroll, reaching} = await measurePageScroll(page);
      if (scroll > 0) problems.push(`${engineName} ${viewport.width}x${viewport.height}: scrolls ${scroll}px sideways (${reaching.slice(0, 4).join('; ')})`);
    }, {rootFontSize: '32px', engine});
  }
  return problems;
}

test('at 1024x600 and 1440x900 with 200% text, the ship role list does not scroll sideways (#617)', async () => {
  const problems = await shipRoleListScrollProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit at 1024x600 and 1440x900 with 200% text, the ship role list does not scroll sideways (#617)',
  async () => {
    const problems = await shipRoleListScrollProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (typography review 4, mn-2): the Fleet directives panel hung from its summary with
// `right: 0`. Once 200% text wrapped the header and put the summary near the left edge, the
// panel opened off the screen: left -241 and -500px at 844x390 and 932x430 in both engines,
// and -591px in WebKit at 1024x600. It must open inside the viewport, anchored to the header.
const withDirectives = (state) => ({...state, session: {...state.session, admiralDirectives: {revision: 2, entries: [
  {id: 'directive-1', kind: 'fleet-policy', cycle: 2, publishedAt: STAMP,
    text: 'Every ship keeps one security team aboard while the convoy refuels.'},
  {id: 'directive-2', kind: 'defence-coordination', cycle: 3, publishedAt: STAMP,
    text: 'Fighters hold the inner screen until the facilitator calls the next range.'},
]}}});
const DIRECTIVE_PAGES = [
  {name: 'roles', route: '/console', state: withDirectives(preparedSession('admiral')), ready: '.fleet-directives > summary'},
  {name: 'ship-role-list', route: '/ships/aegis/roles', state: withDirectives(preparedSession('admiral')),
    ready: '.fleet-directives > summary'},
];
const DIRECTIVE_VIEWPORTS = [{width: 844, height: 390}, {width: 932, height: 430}, {width: 1024, height: 600}];

async function fleetDirectivesPanelProblems(engine, engineName) {
  const problems = [];
  for (const target of DIRECTIVE_PAGES) {
    for (const viewport of DIRECTIVE_VIEWPORTS) {
      await withConsolePage(target, viewport, async (page) => {
        await page.locator('.fleet-directives > summary').click();
        const panel = page.locator('.fleet-directives__panel');
        await panel.waitFor({state: 'visible'});
        await page.screenshot({path: `${EVIDENCE}/fleet-directives-${target.name}-${engineName}-${viewport.width}x${viewport.height}-root32.png`});
        const box = await panel.evaluate((element) => {
          const panelBox = element.getBoundingClientRect();
          const header = element.closest('.app-header').getBoundingClientRect();
          return {left: panelBox.left, right: panelBox.right, top: panelBox.top, headerRight: header.right};
        });
        const where = `${engineName} ${target.name} ${viewport.width}x${viewport.height}`;
        if (box.left < -0.5 || box.right > viewport.width + 0.5) {
          problems.push(`${where}: the open panel spans ${Math.round(box.left)} to ${Math.round(box.right)} in a ${viewport.width}px viewport`);
        } else if (Math.abs(box.right - box.headerRight) > 1) {
          problems.push(`${where}: the open panel ends at ${Math.round(box.right)}px, not at the header's edge (${Math.round(box.headerRight)}px)`);
        }
        if (box.top < 0 || box.top >= viewport.height) problems.push(`${where}: the open panel starts ${Math.round(box.top)}px down, off the screen`);
      }, {rootFontSize: '32px', engine});
    }
  }
  return problems;
}

test('in short landscape and at 1024x600 with 200% text, the Fleet directives panel opens inside the viewport, anchored to the header (#617)', async () => {
  const problems = await fleetDirectivesPanelProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit, in short landscape and at 1024x600 with 200% text, the Fleet directives panel opens inside the viewport, anchored to the header (#617)',
  async () => {
    const problems = await fleetDirectivesPanelProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (typography review 4, mn-1, and #631): the fleet ticker stays pinned over the page, so a
// control the keyboard moves to must stop below it, never under it. In short landscape, Shift+Tab
// from the first workspace control back to Fleet directives or Settings left them under the
// pinned ticker on Roles, the ship role list and the ship console. On a 320px phone at 200% text,
// moving back through the facilitator console left controls under the ticker while it scrolled.
// WebKit moves through buttons and links with Option-Tab, as Safari does.
const tabBack = (engineName) => (engineName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
const underTicker = (page) => page.evaluate(() => {
  const focused = document.activeElement;
  const ticker = document.querySelector('.fleet-broadcast')?.getBoundingClientRect();
  if (!focused || focused === document.body || !ticker || ticker.height === 0) return null;
  const box = focused.getBoundingClientRect();
  const name = (focused.getAttribute('aria-label') ?? focused.textContent).trim().replace(/\s+/g, ' ').slice(0, 32);
  // A control taller than the room below the ticker cannot fit there.
  if (box.height > innerHeight - ticker.bottom) return null;
  const overlaps = box.top < ticker.bottom - 0.5 && box.bottom > ticker.top + 0.5 &&
    box.left < ticker.right - 0.5 && box.right > ticker.left + 0.5;
  return overlaps
    ? `"${name}" spans ${Math.round(box.top)}-${Math.round(box.bottom)}px under the ticker (${Math.round(ticker.top)}-${Math.round(ticker.bottom)}px)`
    : null;
});

// Offline, the paused Roles screen shows only its banner, so Roles is checked with its fleet
// roster and the seeded ticker line instead; the ship role list and ship console keep the banner.
const HEADER_FOCUS_SCENES = [
  {...ROLES_PAGE, state: {...tickerSession('/console', 'offered'), session: {
    ...tickerSession('/console', 'offered').session, pursuitEmergencyWindow: undefined}}},
  ...TICKER_NOTICE_SCENES.filter(({name}) => name !== 'roles'),
];

async function headerFocusProblems(engine, engineName) {
  const problems = [];
  for (const scene of HEADER_FOCUS_SCENES) {
    for (const viewport of [{width: 844, height: 390}, {width: 1024, height: 600}]) {
      for (const rootFontSize of ['16px', '32px']) {
        await withConsolePage({...scene, state: withDirectives(scene.state)}, viewport, async (page) => {
          const where = `${engineName} ${scene.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
          const started = await page.evaluate(() => {
            // The first control of the route itself, after the header, ticker and top-of-route notice.
            const first = [...document.querySelectorAll('button, a[href], select, input, summary')]
              .find((element) => element.getBoundingClientRect().height > 0 && !element.disabled &&
                !element.closest('.app-header, .fleet-broadcast, .app-top-flow'));
            first?.focus();
            return Boolean(first);
          });
          if (!started) { problems.push(`${where}: no workspace control to start from`); return; }
          const reached = new Set();
          for (let press = 0; press < 60 && reached.size < 2; press += 1) {
            await page.keyboard.press(tabBack(engineName));
            const target = await page.evaluate(() => {
              const focused = document.activeElement;
              if (focused?.matches('.fleet-directives > summary')) return 'Fleet directives';
              if (focused?.matches('.app-header button') && /settings/i.test(focused.getAttribute('aria-label') ?? focused.textContent)) return 'Settings';
              return null;
            });
            if (!target || reached.has(target)) continue;
            reached.add(target);
            await page.screenshot({path: `${EVIDENCE}/header-focus-${scene.name}-${target.replace(' ', '-').toLowerCase()}-${engineName}-${viewport.width}x${viewport.height}-root${rootFontSize.replace('px', '')}.png`});
            const covered = await underTicker(page);
            if (covered) problems.push(`${where}: ${target} ${covered}`);
          }
          if (reached.size < 2) problems.push(`${where}: Shift+Tab reached only ${[...reached].join(', ') || 'neither control'}`);
        }, {rootFontSize, engine});
      }
    }
  }
  return problems;
}

test('in short landscape, keyboard focus on Fleet directives or Settings never lands under the pinned ticker (#617)', async () => {
  const problems = await headerFocusProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit, in short landscape, keyboard focus on Fleet directives or Settings never lands under the pinned ticker (#617)',
  async () => {
    const problems = await headerFocusProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

const GM_CONSOLE = {name: 'gm-console', route: '/gm', state: gmPreparedSession(), ready: '.gm-console .ship-console__name'};

async function gmBackwardFocusProblems(engine, engineName) {
  const problems = [];
  await withConsolePage(GM_CONSOLE, NARROW_PHONE, async (page) => {
    await page.evaluate(() => {
      const controls = [...document.querySelectorAll('.gm-console button, .gm-console a[href], .gm-console select, .gm-console input, .gm-console summary')]
        .filter((element) => element.getBoundingClientRect().height > 0 && !element.disabled);
      controls.at(-1).focus();
    });
    let shot = false;
    for (let press = 0; press < 160; press += 1) {
      await page.keyboard.press(tabBack(engineName));
      if (await page.evaluate(() => Boolean(document.activeElement?.closest('.app-header')))) break;
      const covered = await underTicker(page);
      if (covered) {
        problems.push(`${engineName} 320x844: ${covered}`);
        if (!shot) { shot = true; await page.screenshot({path: `${EVIDENCE}/gm-focus-under-ticker-${engineName}-320x844-root32.png`}); }
      }
    }
  }, {rootFontSize: '32px', engine});
  return problems;
}

test('on a 320px phone with 200% text, moving back through the facilitator console never leaves keyboard focus under the ticker (#617)', async () => {
  const problems = await gmBackwardFocusProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on a 320px phone with 200% text, moving back through the facilitator console never leaves keyboard focus under the ticker (#617)',
  async () => {
    const problems = await gmBackwardFocusProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (typography review 4, nit-1): the instruments rail took a Tab stop at every size, but it
// scrolls on its own only on a desktop with enlarged text. Elsewhere it was a non-scrolling focus
// stop up to 2556px tall, its ring mostly off screen. It is a Tab stop exactly where it scrolls.
const RAIL_PAGES = [ESCAPE_PAGES.find(({name}) => name === 'admiral-ship'), PAGES[0]];
const RAIL_CASES = [[{width: 360, height: 740}, '32px'], [PHONE, '16px'], [{width: 844, height: 390}, '32px'],
  [{width: 1024, height: 600}, '32px'], [DESKTOP, '16px'], [DESKTOP, '32px']];

test('the instruments rail is a Tab stop only where it can scroll (#617)', async () => {
  const problems = [];
  for (const target of RAIL_PAGES) {
    for (const [viewport, rootFontSize] of RAIL_CASES) {
      await withConsolePage({...target, ready: '.ship-console__instruments'}, viewport, async (page) => {
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const rail = await page.locator('.ship-console__instruments').first().evaluate((element) => ({
          scrolls: element.scrollHeight > element.clientHeight + 1, tabStop: element.tabIndex >= 0 && element.hasAttribute('tabindex'),
          height: Math.round(element.getBoundingClientRect().height),
        }));
        if (rail.scrolls !== rail.tabStop) {
          problems.push(`${target.name} ${viewport.width}x${viewport.height} root ${rootFontSize}: the ${rail.height}px rail ${rail.scrolls ? 'scrolls but is not' : 'does not scroll but is'} a Tab stop`);
        }
      }, {rootFontSize});
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #617 (from #631): in WebKit with 200% text these labels split mid-word: COMMANDER in
// "Wolf Commander // boarding lead" (facilitator, 320px), UNLOCK in "Unlock airspace // Press"
// (AEGIS, 390px), AUTHORITY in the facilitator readout (390px), the APPLY button and PURSUIT
// heading (facilitator, 375px) and the "Automatic procedure receipts" headings (320px). Checked
// in real WebKit, and in Chromium at SF Mono's width so the gate also holds where WebKit is absent.
const AEGIS_SHIP = ESCAPE_PAGES.find(({name}) => name === 'admiral-ship');
const LISTED_LABEL_CASES = [
  {target: GM_CONSOLE, viewport: NARROW_PHONE, label: 'Wolf Commander modifier', selector: '.gm-wolf-preparation__check',
    within: '.gm-wolf-preparation'},
  {target: GM_CONSOLE, viewport: NARROW_PHONE, label: 'receipt headings', selector: 'h3, h4',
    within: '.automatic-receipts-panel'},
  {target: GM_CONSOLE, viewport: PHONE, label: 'facilitator readout', selector: 'dt, dd', within: '.primary-status'},
  {target: GM_CONSOLE, viewport: {width: 375, height: 812}, label: 'Apply buttons', selector: 'button',
    within: '.gm-fleet-resources .ship-counter__controls'},
  {target: GM_CONSOLE, viewport: {width: 375, height: 812}, label: 'pursuit headings',
    selector: '.pursuit-tracker__header h2, .pursuit-tracker__eyebrow', within: '.gm-fleet-resources'},
  {target: AEGIS_SHIP, viewport: PHONE, label: 'airspace unlock', selector: 'button', within: '.airspace-control',
    open: (page) => page.locator('.aegis-systems-control > summary').click()},
];

async function listedLabelProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const {target, viewport, label, selector, within, open} of LISTED_LABEL_CASES) {
    await withConsolePage(target, viewport, async (page) => {
      if (open) await open(page);
      const region = page.locator(within).first();
      await region.scrollIntoViewIfNeeded();
      await page.screenshot({path: `${EVIDENCE}/listed-label-${label.replaceAll(' ', '-')}-${engineName}-${viewport.width}x${viewport.height}-root32.png`});
      // A slash compound (ENGINEERING/SERVICE) is checked on its own below.
      const split = unhyphenatedSplits(await measureWordBreaks(page, selector, within)).filter(({word}) => !word.includes('/'));
      if (await region.count() === 0) problems.push(`${engineName} ${label}: ${within} is not shown`);
      problems.push(...split.map((entry) => `${engineName} ${viewport.width}px ${label}: ${shownSplit(entry)}`));
    }, {rootFontSize: '32px', engine, sfMonoWidth});
  }
  return problems;
}

test('at 200% text and Safari\'s SF Mono width, the listed facilitator and AEGIS labels keep whole words (#617)', async () => {
  const problems = await listedLabelProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit at 200% text, the listed facilitator and AEGIS labels keep whole words (#617)',
  async () => {
    const problems = await listedLabelProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (from #631): the "Engineering/service shuttle support" Wolf modifier breaks only after
// its slash, never inside ENGINEERING or SERVICE.
async function slashModifierBreaks(page) {
  return page.evaluate(() => {
    const span = [...document.querySelectorAll('.gm-wolf-preparation__check span')]
      .find((element) => element.textContent.startsWith('Engineering/service'));
    if (!span) return ['the Engineering/service modifier is not shown'];
    const characters = [];
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let index = 0; index < node.data.length; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        characters.push({character: node.data[index], top: rect && rect.width > 0 ? rect.top : null});
      }
    }
    const text = characters.map(({character}) => character).join('');
    const breaks = [];
    let top = null;
    characters.forEach(({top: at}, index) => {
      if (at === null) return;
      if (top !== null && Math.abs(at - top) > 2) breaks.push(index);
      top = at;
    });
    const compound = text.indexOf('Engineering/service');
    return breaks.filter((at) => at > compound && at < compound + 'Engineering/service'.length &&
      text[at - 1] !== '/' && text[at - 1] !== ' ')
      .map((at) => `"${text.slice(compound, at)} / ${text.slice(at, compound + 19)}"`);
  });
}

async function slashModifierProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, {width: 375, height: 812}, PHONE]) {
    await withConsolePage(GM_CONSOLE, viewport, async (page) => {
      problems.push(...(await slashModifierBreaks(page)).map((problem) => `${engineName} ${viewport.width}px: ${problem}`));
    }, {rootFontSize: '32px', engine, sfMonoWidth});
  }
  return problems;
}

test('on phones at 200% text and Safari\'s SF Mono width, the Engineering/service modifier breaks only after its slash (#617)', async () => {
  const problems = await slashModifierProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on phones at 200% text, the Engineering/service modifier breaks only after its slash (#617)',
  async () => {
    const problems = await slashModifierProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617: each election state the facilitator console shows once a procedure is fixed (the
// opening window still to come, ballots open, a tied tally waiting on the facilitator, and
// each result) keeps whole words and stays inside the screen on phones at 200% text.
const ELECTION_POLICY = {votingSystem: 'plurality', populationWeighting: 'ship-population', openCycle: 2,
  closeCycle: 3, vicePresidentEnabled: true, campaigning: 'structured', supplyUse: 'facilitator-approved',
  campaignInstructions: 'Each candidate may address every ship once. Supplies need facilitator approval.',
  tieRule: 'facilitator-choice'};
const ELECTION_CANDIDATES = [{id: 'ada', displayName: 'Ada Okonkwo'}, {id: 'lior', displayName: 'Lior Vasquez'},
  {id: 'tamsin', displayName: 'Tamsin Hale'}];
const electionTally = (president, vicePresident) => ({
  president: {totalVotes: 4, totalWeight: 4, tiedCandidateIds: [], ...president},
  vicePresident: {totalVotes: 4, totalWeight: 4, tiedCandidateIds: [], ...vicePresident},
});
const ELECTION_STATES = [
  ['opening', 1, {state: 'scheduled'}],
  ['ballots open', 3, {state: 'open'}],
  ['tally', 4, {state: 'tie-pending', pendingPresidentTie: ['ada', 'lior'], vicePresidentOutcome: 'runner-up-pending',
    tally: electionTally({scores: {ada: 2, lior: 2, tamsin: 0}, tiedCandidateIds: ['ada', 'lior']},
      {scores: {ada: 0, lior: 2, tamsin: 2}, tiedCandidateIds: ['lior', 'tamsin']})}],
  ['result', 4, {state: 'resolved', presidentCandidateId: 'ada', vicePresidentCandidateId: 'tamsin',
    vicePresidentOutcome: 'runner-up', decidedCycle: 4,
    tally: electionTally({scores: {ada: 3, lior: 1, tamsin: 0}, winnerId: 'ada'},
      {scores: {ada: 0, lior: 1, tamsin: 3}, winnerId: 'tamsin'})}],
  ['no winner', 4, {state: 'no-winner',
    tally: electionTally({scores: {ada: 2, lior: 2, tamsin: 0}, tiedCandidateIds: ['ada', 'lior']},
      {scores: {ada: 0, lior: 2, tamsin: 2}, tiedCandidateIds: ['lior', 'tamsin']})}],
].map(([state, currentTurn, projection]) => ({state, scene: {name: `gm-election-${state.replace(' ', '-')}`, route: '/gm',
  state: gmPreparedSession({currentTurn, presidentialElection: {type: 'presidential-election', revision: 3,
    policy: ELECTION_POLICY, candidates: ELECTION_CANDIDATES, ...projection}}),
  ready: `${GM_ELECTION_WORKSPACE} [aria-label="Election procedure"]`}}));

async function electionStateProblems(page) {
  const split = unhyphenatedSplits(await measureWordBreaks(page, ELECTION_TEXT, GM_ELECTION_WORKSPACE));
  const offScreen = await page.evaluate((within) => [...document.querySelectorAll(`${within} *`)]
    .filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.left < -0.5 || box.right > innerWidth + 0.5);
    })
    .map((element) => {
      const box = element.getBoundingClientRect();
      return `${element.tagName.toLowerCase()} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}" spans ${Math.round(box.left)}-${Math.round(box.right)}px`;
    }), GM_ELECTION_WORKSPACE);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  return [...split.map(shownSplit), ...await measureChosenText(page, GM_ELECTION_WORKSPACE), ...offScreen,
    ...scroll > 0 ? [`the page scrolls ${scroll}px sideways`] : []];
}

async function electionStatesProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const {state, scene} of ELECTION_STATES) {
    for (const viewport of [NARROW_PHONE, PHONE]) {
      await withConsolePage(scene, viewport, async (page) => {
        await page.locator(GM_ELECTION_WORKSPACE).scrollIntoViewIfNeeded();
        await page.locator(GM_ELECTION_WORKSPACE).screenshot({path: `${EVIDENCE}/${scene.name}-${engineName}-${viewport.width}-root32.png`});
        problems.push(...(await electionStateProblems(page)).map((problem) => `${engineName} ${state} ${viewport.width}px: ${problem}`));
      }, {rootFontSize: '32px', engine, sfMonoWidth});
    }
  }
  return problems;
}

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, every election state on the facilitator console keeps whole words and stays on screen (#617)', async () => {
  const problems = await electionStatesProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320 and 390 px phones with 200% text, every election state on the facilitator console keeps whole words and stays on screen (#617)',
  async () => {
    const problems = await electionStatesProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617: the facilitator's Fix procedure before ballots button is set in the console's
// monospace type and grows with the reader's text size, as the election's other controls do.
async function fixProcedureButtonType(engine, rootFontSize) {
  let type;
  await withConsolePage(GM_ELECTION, PHONE, async (page) => {
    type = await page.evaluate((within) => {
      const button = [...document.querySelectorAll(`${within} button`)]
        .find((element) => element.textContent.includes('Fix procedure before ballots'));
      const style = getComputedStyle(button);
      return {family: style.fontFamily, size: parseFloat(style.fontSize),
        mono: getComputedStyle(document.documentElement).getPropertyValue('--cic-mono').trim()};
    }, GM_ELECTION_WORKSPACE);
  }, {rootFontSize, engine});
  return type;
}

for (const [engineName, engine] of [['chromium', () => browser], ['webkit', () => webkitBrowser]]) {
  engineTest(engineName, `in ${engineName}, the facilitator's Fix procedure before ballots button uses the console type and doubles at 200% text (#617)`,
    async () => {
      const normal = await fixProcedureButtonType(engine(), '16px');
      const large = await fixProcedureButtonType(engine(), '32px');
      // Engines differ in which family names they quote, so compare the names alone.
      const names = (family) => family.replace(/["'\s]/g, '');
      assert.equal(names(normal.family), names(normal.mono), 'the button uses the console type');
      assert.ok(Math.abs(large.size - 2 * normal.size) < 0.5,
        `the button grows from ${normal.size}px to ${large.size}px when the root text doubles`);
    });
}

// #617: live-only state the persisted snapshot cannot carry (the navigation projection, a live
// connection, a command error, the facilitator feed, and a panel's server view) goes in through
// the app's own store and component state, found on React's fiber tree of the built app, and is
// kept applied because the app's offline listeners would otherwise drop it. Component matchers
// use string literals, which survive minification.
const LIVE_STATE_HELPERS = `window.__liveState = {
  *fibers() {
    const root = document.getElementById('root');
    const key = root && Object.keys(root).find((name) => name.startsWith('__reactContainer$'));
    const container = key ? root[key] : null;
    const stack = [container?.stateNode?.current ?? container];
    while (stack.length) { const fiber = stack.pop(); if (!fiber) continue; yield fiber;
      if (fiber.sibling) stack.push(fiber.sibling); if (fiber.child) stack.push(fiber.child); }
  },
  hooks(fiber) { const out = []; let hook = fiber.memoizedState; let guard = 0;
    while (hook && typeof hook === 'object' && 'next' in hook && guard++ < 300) { out.push(hook); hook = hook.next; } return out; },
  stateHooks(fiber) { return this.hooks(fiber).filter((hook) => hook.queue && typeof hook.queue.dispatch === 'function'
    && 'lastRenderedReducer' in hook.queue); },
  source(fiber) { try { return typeof fiber.type === 'function' ? Function.prototype.toString.call(fiber.type) : ''; } catch { return ''; } },
  store() {
    for (const fiber of this.fibers()) for (const hook of this.hooks(fiber).slice(0, 80)) {
      const value = hook.memoizedState;
      if (!Array.isArray(value) || value.length !== 2 || !Array.isArray(value[1])) continue;
      const get = value[1][0];
      if (typeof get !== 'function' || get.length !== 0 || !/^\\(\\)=>[\\w$]+$/.test(String(get).replace(/\\s/g, ''))) continue;
      const state = get(); if (state && typeof state.setSession === 'function' && 'session' in state) return get;
    }
    return null;
  },
  feed(value) {
    for (const fiber of this.fibers()) { if (typeof fiber.type !== 'function') continue;
      for (const hook of this.stateHooks(fiber)) { const state = hook.queue.lastRenderedState;
        if (state && typeof state === 'object' && 'wolfAttackState' in state && 'arrestPosseCalculationGeneration' in state) {
          if (state.wolfAttackState !== value.wolfAttackState || state.status !== 'live'
            || (value.instances && state.instances !== value.instances)
            || Object.entries(value.extra ?? {}).some(([key, extra]) => state[key] !== extra)) hook.queue.dispatch({...state, status: 'live',
            loading: false, wolfAttackState: value.wolfAttackState, allPlayers: value.allPlayers ?? state.allPlayers,
            ...(value.instances ? {instances: value.instances} : {}), ...(value.extra ?? {}),
            connectedPlayers: (value.allPlayers ?? []).filter((player) => player.connected)});
          return true; } } }
    return false;
  },
  componentState({match, index, value, when}) {
    let found = false;
    for (const fiber of this.fibers()) { if (typeof fiber.type !== 'function') continue;
      const source = this.source(fiber); if (!match.every((text) => source.includes(text))) continue;
      const hook = this.stateHooks(fiber)[index]; if (!hook) continue; found = true;
      const state = hook.queue.lastRenderedState;
      if (when) { if (state && state.status === when) hook.queue.dispatch({...state, ...value}); }
      else if (state !== value) hook.queue.dispatch(value); }
    return found;
  },
  // A named state hook in the one component whose source holds every \`match\` string. \`layout\`
  // lists the component's leading state hooks in order, each with the kinds its value may hold
  // ('null|object', 'array', 'string', 'boolean'). An added, removed or reordered hook, or no
  // or several matching components, is reported instead of guessed at.
  namedState({match, layout, name, value}) {
    const kind = (state) => state === null ? 'null' : Array.isArray(state) ? 'array' : typeof state;
    const components = [...this.fibers()].filter((fiber) => typeof fiber.type === 'function'
      && match.every((text) => this.source(fiber).includes(text)));
    if (components.length !== 1) return \`\${components.length} components match \${JSON.stringify(match)}\`;
    const hooks = this.stateHooks(components[0]);
    const kinds = hooks.slice(0, layout.length).map((hook) => kind(hook.queue.lastRenderedState));
    if (hooks.length < layout.length || layout.some(([, allowed], at) => !allowed.split('|').includes(kinds[at]))) {
      return \`\${JSON.stringify(match)} state hooks hold \${JSON.stringify(kinds)}, not \${JSON.stringify(layout)}\`;
    }
    const at = layout.findIndex(([entry]) => entry === name);
    if (at < 0 || layout.findLastIndex(([entry]) => entry === name) !== at) return \`no single hook named \${name}\`;
    if (hooks[at].queue.lastRenderedState !== value) hooks[at].queue.dispatch(value);
    return true;
  },
};`;

async function applyLiveState(page, spec) {
  await page.evaluate(LIVE_STATE_HELPERS);
  const applied = await page.evaluate(async (spec) => {
    const live = window.__liveState;
    const get = live.store();
    if (!get) return {store: false};
    const result = {store: true};
    const apply = () => {
      const state = get();
      if (state.connection !== 'live') state.setConnection('live');
      if (state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (spec.session && state.session && Object.entries(spec.session).some(([key, value]) =>
        JSON.stringify(state.session[key]) !== JSON.stringify(value))) state.setSession({...state.session, ...spec.session});
      if (spec.commError && state.communicationError?.message !== spec.commError.message) state.setCommunicationError(spec.commError);
      if (spec.privateLoyalty && state.privateLoyalty?.kind !== spec.privateLoyalty.kind) state.setPrivateLoyalty(spec.privateLoyalty);
      if (spec.roleBrief && state.roleBrief?.roleId !== spec.roleBrief.roleId) state.setRoleBrief(spec.roleBrief);
      // #617 (0.5.99): other store values a scene needs, each [key, its setter, the value], kept as given.
      for (const [key, setter, value] of spec.store ?? []) {
        if (JSON.stringify(state[key]) !== JSON.stringify(value)) state[setter](value);
      }
      if (spec.gmAwayMissionHandPointers && JSON.stringify(state.gmAwayMissionHandPointers) !==
        JSON.stringify(spec.gmAwayMissionHandPointers)) state.setGmAwayMissionHandPointers(spec.gmAwayMissionHandPointers);
      if (spec.feed) result.feed = live.feed(spec.feed);
      if (spec.states) result.states = spec.states.map((entry) => entry.layout ? live.namedState(entry) : live.componentState(entry));
    };
    apply();
    clearInterval(window.__liveStateKeeper);
    window.__liveStateKeeper = setInterval(apply, 200);
    await new Promise((done) => setTimeout(done, 900));
    apply();
    await new Promise((done) => setTimeout(done, 300));
    return result;
  }, spec);
  assert.ok(applied.store, 'the app\'s session store was found');
  if (spec.feed) assert.ok(applied.feed, 'the facilitator feed was found');
  if (spec.states) {
    const unapplied = applied.states.filter((state) => state !== true);
    assert.deepEqual(unapplied, [], `each panel state was found: ${unapplied.join('; ')}`);
  }
}

const LIVE_ROLES = ['admiral', 'executive-officer', 'dione-captain', 'quellon-captain', 'refinery-124-captain',
  'shepherd-engineer', 'shepherd-scientist'];
const LIVE_SHIPS = ['aegis', 'dione', 'shepherd', 'quellon', 'refinery-124'];
const liveSession = (roleId, extra = {}, ships = LIVE_SHIPS) => {
  const state = preparedSession(roleId);
  Object.assign(state.session, {activeRoleIds: LIVE_ROLES, activeVesselIds: ships,
    shipFleetGroupIds: Object.fromEntries(ships.map((ship) => [ship, 'fleet-1'])),
    shipGalacticCoordinates: Object.fromEntries(ships.map((ship) => [ship, '0000'])),
    shipResources: {dione: {ore: 0, fuel: 4, food: 10, water: 8, materials: 8, securityTeams: 2},
      shepherd: {ore: 2, fuel: 8, food: 9, water: 9, materials: 2, securityTeams: 2}},
    shipUnrest: {dione: 3, shepherd: 1}, ...extra});
  state.me.fleetGroupId = 'fleet-1';
  return state;
};

// The Jump Drive while the facilitator offers the pursuit emergency jump, under the Dione census.
const EMERGENCY_DISCOVERY = {groupId: 'fleet-1', shipId: 'dione', currentCoordinate: '0000', knownCoordinates: ['0000'],
  knownSystems: {'system-01': '0000'}, pursuitDistance: 0, pursuitValue: 10, navigationLogs: [], revision: 1};
const DIONE_EMERGENCY = {name: 'dione-emergency', route: '/ships/dione/roles/dione-captain',
  state: liveSession('dione-captain', {activeRoleIds: ['dione-captain', 'admiral']}, ['dione', 'aegis']),
  ready: '.ship-console__name',
  live: {session: {playerDiscovery: EMERGENCY_DISCOVERY, pursuitGroups: {'fleet-1': 10},
    pursuitEmergencyWindow: {type: 'pursuit-emergency-window', status: 'offered', cycle: 3, openedAt: STAMP}}}};

// Each census readout label shown in full: its text fits its box, so nothing is cut off.
const clippedCensusLabels = (page) => page.evaluate(() => [...document.querySelectorAll('.ship-census__counter .overflow-ticker')]
  .filter((ticker) => ticker.querySelector('.overflow-ticker__copy').scrollWidth > ticker.clientWidth + 0.5)
  .map((ticker) => `census label "${ticker.getAttribute('aria-label')}" shows ${ticker.clientWidth}px of `
    + `${ticker.querySelector('.overflow-ticker__copy').scrollWidth}px`));

async function emergencyJumpProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const viewport of [{width: 360, height: 740}, PHONE]) {
    await withConsolePage(DIONE_EMERGENCY, viewport, async (page) => {
      await applyLiveState(page, DIONE_EMERGENCY.live);
      const emergency = page.locator('.jump-drive button', {hasText: /emergency/i});
      if (await emergency.count() === 0) problems.push(`${engineName} ${viewport.width}px: no emergency jump button is shown`);
      else {
        await emergency.first().scrollIntoViewIfNeeded();
        await page.screenshot({path: `${EVIDENCE}/dione-emergency-${engineName}-${viewport.width}-root32.png`});
      }
      const split = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.jump-drive'));
      problems.push(...[...split.map(shownSplit), ...await clippedCensusLabels(page)]
        .map((problem) => `${engineName} ${viewport.width}px: ${problem}`));
    }, {rootFontSize: '32px', engine, sfMonoWidth});
  }
  return problems;
}

test('on 360 and 390 px phones with 200% text and Safari\'s SF Mono width, the Civil Unrest readout shows in full and the Jump Drive keeps whole words while an emergency jump is offered (#617)', async () => {
  const problems = await emergencyJumpProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 360 and 390 px phones with 200% text, the Civil Unrest readout shows in full and the Jump Drive keeps whole words while an emergency jump is offered (#617)',
  async () => {
    const problems = await emergencyJumpProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (batch C review mn-1): the lost-craft text on the facilitator console and the ship
// console, and the facilitator's lock-holder-away reason, keep whole words at 200% text.
const LOST_SHUTTLES = {
  hummingbird: {shuttleId: 'hummingbird', destroyedHostShipId: 'refinery-124', lostAt: STAMP},
  'black-sheep': {shuttleId: 'black-sheep', destroyedHostShipId: 'quellon', lostAt: STAMP},
};
const LOST_SHIP_DAMAGE = {aegis: {damagedSystemIds: [], destroyed: false}, shepherd: {damagedSystemIds: [], destroyed: false},
  'refinery-124': {damagedSystemIds: [], destroyed: true}, quellon: {damagedSystemIds: [], destroyed: true}};
const GM_FEED_PLAYERS = [
  {uid: 'p-xo', sessionId: 'console-text', displayName: 'Maximiliana Okonkwo-Vandersloot', role: 'player',
    seatId: 'executive-officer', assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    joinedAt: STAMP, fleetGroupId: 'fleet-1', connected: false},
  {uid: 'p-held', sessionId: 'console-text', displayName: 'Bartholomew Featherstonehaugh', role: 'player',
    seatId: 'refinery-124-captain', assignedRoleId: 'refinery-124-captain', activeConsoleRoleId: null, joinedAt: STAMP,
    fleetGroupId: 'fleet-1', connected: true,
    escapeState: {status: 'fled', shipId: 'refinery-124', destructionEventId: 'ev-1', revision: 1}},
];
const wolfAttack = (currentStep, extra = {}) => ({status: 'declared', turn: 3, attackNumber: 1, revision: 21,
  preparationRevision: 3, currentStep, deadlineAt: '2026-01-01T00:20:00.000Z', airspaceLocked: true,
  parkedCraftIds: [], launchedCraftIds: [], attackId: 'console-text-attack', ...extra});
const decisionSummary = (range) => ({battleSheetOperator: 'executive-officer', commander: {status: 'committed', actors: []},
  commandAndControl: {status: 'not-needed', actors: [], reason: 'no-targets'}, forceField: {status: 'not-needed'},
  ...(range ? {range} : {})});
const HOLD_BLOCKER = {revision: 21, turn: 3, step: 'boarding',
  message: 'The Condor custody record does not match this session\'s players, and nobody holds its printed owner\'s '
    + 'role, so Refinery 124 cannot be destroyed with it aboard. Have the facilitator use Reclaim control in Shuttle '
    + 'control, which leaves it with no holder, as it starts. The craft stays docked where it is.',
  remedy: 'Fix the craft custody named above: in Shuttle control, the facilitator uses Reclaim control, which is '
    + 'allowed while this hold stands and leaves the craft with no holder. The craft stays docked where it is, and the '
    + 'attack finishes as soon as that is done.'};
// Offline, the facilitator's sabotage-alert listener never answers; live with an empty queue it is ready.
const SABOTAGE_ALERTS_READY = {match: ['Checking private sabotage alerts'], index: 0, when: 'loading',
  value: {status: 'ready', alerts: []}};
const gmLiveSession = () => gmPreparedSession({activeRoleIds: LIVE_ROLES, activeVesselIds: LIVE_SHIPS,
  shipDamage: LOST_SHIP_DAMAGE, lostShuttles: LOST_SHUTTLES,
  retainedShuttles: {condor: {status: 'retained', shuttleId: 'condor', ownerRoleId: 'refinery-124-captain',
    holderUid: 'p-held', destroyedHostShipId: 'refinery-124', controlRevision: 3, retainedAt: STAMP}}});
const GM_HOLD = {name: 'gm-hold', route: '/gm', state: gmLiveSession(), ready: '.gm-console .ship-console__name',
  live: {session: {lostShuttles: LOST_SHUTTLES}, feed: {wolfAttackState: wolfAttack('boarding', {resolutionBlocker: HOLD_BLOCKER,
    decisionSummary: decisionSummary()}), allPlayers: GM_FEED_PLAYERS}, states: [SABOTAGE_ALERTS_READY]}};
const GM_AWAY = {name: 'gm-away', route: '/gm', state: gmLiveSession(), ready: '.gm-console .ship-console__name',
  live: {feed: {wolfAttackState: wolfAttack('medium-range', {decisionSummary: decisionSummary({range: 'medium-range',
    status: 'targets-required', actors: [{uid: 'p-xo', connected: false}], actionCount: 2, selectedActionCount: 2,
    reason: 'lock-holder-away'})}), allPlayers: GM_FEED_PLAYERS}, states: [SABOTAGE_ALERTS_READY]}};
const SHIP_LOST_CRAFT = {name: 'ship-lost-craft', route: '/ships/shepherd/roles/shepherd-scientist',
  state: liveSession('shepherd-scientist', {shipDamage: LOST_SHIP_DAMAGE}), ready: '.ship-console__name',
  live: {session: {lostShuttles: LOST_SHUTTLES}}};
const LOST_CRAFT_CASES = [
  {target: GM_HOLD, within: 'section[aria-label="Craft lost with destroyed ships"]', label: 'facilitator lost craft'},
  {target: GM_HOLD, within: 'section[aria-label="Craft held by crew of lost ships"]', label: 'facilitator stranded craft'},
  {target: SHIP_LOST_CRAFT, within: '.ship-console__lost-craft', label: 'ship lost craft'},
  {target: GM_AWAY, within: '.gm-wolf-decisions', label: 'lock-holder-away reason', text: 'The seated operator holding'},
];

async function lostCraftProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const {target, within, label, text} of LOST_CRAFT_CASES) {
    for (const viewport of [{width: 360, height: 740}, PHONE]) {
      await withConsolePage(target, viewport, async (page) => {
        if (target.live) await applyLiveState(page, target.live);
        const region = page.locator(within).first();
        if (await region.count() === 0) { problems.push(`${engineName} ${viewport.width}px ${label}: ${within} is not shown`); return; }
        await region.scrollIntoViewIfNeeded();
        await region.screenshot({path: `${EVIDENCE}/lost-craft-${label.replaceAll(' ', '-')}-${engineName}-${viewport.width}-root32.png`});
        const split = unhyphenatedSplits(await measureWordBreaks(page, 'p, li', within))
          .filter((entry) => !text || entry.label.startsWith(text));
        problems.push(...split.map((entry) => `${engineName} ${viewport.width}px ${label}: ${shownSplit(entry)}`));
      }, {rootFontSize: '32px', engine, sfMonoWidth});
    }
  }
  return problems;
}

test('on 360 and 390 px phones with 200% text and Safari\'s SF Mono width, the lost-craft text and the lock-holder-away reason keep whole words (#617)', async () => {
  const problems = await lostCraftProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 360 and 390 px phones with 200% text, the lost-craft text and the lock-holder-away reason keep whole words (#617)',
  async () => {
    const problems = await lostCraftProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 (batch C review mn-2): after a station is lost, the standing notice never covers the
// station chooser at 200% text: every line of the last station can be scrolled clear of it.
const STATION_LOSS = {name: 'station-loss', route: '/ships/aegis/roles', state: liveSession('admiral'),
  ready: '.session-mode__back', live: {commError: {kind: 'station-selection-required', code: 'failed-precondition',
    message: 'Your station is no longer available. Choose a station to continue.', queuedCommandNotCompleted: true,
    queuedAfterChange: true, issuedAt: STAMP}}};

test('at 200% text on phones and in short landscape, the station-loss notice never covers the station chooser (#617)', async () => {
  const problems = [];
  for (const viewport of [{width: 360, height: 740}, PHONE, {width: 844, height: 390}]) {
    await withConsolePage(STATION_LOSS, viewport, async (page) => {
      await applyLiveState(page, STATION_LOSS.live);
      await page.screenshot({path: `${EVIDENCE}/station-loss-${viewport.width}x${viewport.height}-root32.png`});
      if (await page.locator('.cic-notice').count() === 0) problems.push(`${viewport.width}x${viewport.height}: the station-loss notice is not shown`);
      // The notice keeps at least half the screen for the chooser, and every line of the last
      // station can be scrolled clear of it.
      const region = await page.locator('.cic-notice-region').evaluate((element) => Math.round(element.getBoundingClientRect().height));
      if (region > viewport.height / 2 + 1) problems.push(`${viewport.width}x${viewport.height}: the notice takes ${region}px of the ${viewport.height}px screen`);
      await page.evaluate(() => [...document.querySelectorAll('.role-select__grid > *')].at(-1)?.setAttribute('data-last-station', ''));
      const {lines, hidden} = await hiddenLines(page, '[data-last-station]');
      if (lines === 0) problems.push(`${viewport.width}x${viewport.height}: the last station shows no text`);
      if (hidden.length > 0) problems.push(`${viewport.width}x${viewport.height}: ${hidden.length} of ${lines} lines of the last station stay covered: ${hidden.join(', ')}`);
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #617 with #550: two stacked notices may grow past half the screen so both stay in view at
// default text, but at 200% text they still leave the station chooser at least 5rem above them,
// and every line of the last station can be scrolled clear. The airspace notice is the real
// TurnPhaseCoordinator one, shown for a handoff window the server called closed.
const LAPSED_PHASE = {turn: 3, teamPhaseEndsAt: STAMP, openAirspaceEndsAt: STAMP,
  airspace: {state: 'restricted', tickerActive: false, pressAccess: false}};
const STATION_LOSS_WITH_AIRSPACE = {...STATION_LOSS, name: 'station-loss-airspace',
  state: liveSession('admiral', {turnPhase: LAPSED_PHASE}),
  live: {...STATION_LOSS.live, states: [{match: ['Airspace window closed'], index: 1,
    value: JSON.stringify(['console-text', UID, 3, STAMP, STAMP])}]}};

test('at 200% text on phones and in short landscape, two stacked notices still leave the station chooser 5rem above them (#617, #550)', async () => {
  const problems = [];
  for (const viewport of [{width: 360, height: 740}, PHONE, {width: 844, height: 390}]) {
    await withConsolePage(STATION_LOSS_WITH_AIRSPACE, viewport, async (page) => {
      await applyLiveState(page, STATION_LOSS_WITH_AIRSPACE.live);
      await page.screenshot({path: `${EVIDENCE}/station-loss-airspace-${viewport.width}x${viewport.height}-root32.png`});
      const size = `${viewport.width}x${viewport.height}`;
      const headings = await page.locator('.cic-notice-region > .cic-notice > strong').allTextContents();
      if (headings.length !== 2 || !headings.some((heading) => heading.includes('Airspace window closed'))) {
        problems.push(`${size}: the station-loss and airspace notices are not both shown (${JSON.stringify(headings)})`);
      }
      const top = await page.locator('.cic-notice-region').evaluate((element) => element.getBoundingClientRect().top);
      if (top < 5 * 32 - 1) problems.push(`${size}: the notices leave the chooser ${Math.round(top)}px above them, under 5rem (160px)`);
      await page.evaluate(() => [...document.querySelectorAll('.role-select__grid > *')].at(-1)?.setAttribute('data-last-station', ''));
      const {lines, hidden} = await hiddenLines(page, '[data-last-station]');
      if (lines === 0) problems.push(`${size}: the last station shows no text`);
      if (hidden.length > 0) problems.push(`${size}: ${hidden.length} of ${lines} lines of the last station stay covered: ${hidden.join(', ')}`);
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #617 (batch C review mn-3, nit-1 and nit-2): long remedies read as sentences, not as small
// bold capitals; the lost-craft alert has a frame and an overline; and the receipt group
// heading reads as a level below the receipts panel title.
test('on the facilitator console, remedy paragraphs are sentence case at 0.875rem, the lost-craft alert has a frame and overline, and receipt group headings sit below the panel title (#617)', async () => {
  const problems = [];
  await withConsolePage(GM_HOLD, PHONE, async (page) => {
    await applyLiveState(page, GM_HOLD.live);
    await page.locator('section[aria-label="Wolf attack hold"]').screenshot({path: `${EVIDENCE}/gm-hold-remedy-390-root16.png`});
    await page.locator('section[aria-label="Craft lost with destroyed ships"]').screenshot({path: `${EVIDENCE}/gm-lost-craft-alert-390-root16.png`});
    const styles = await page.evaluate(() => {
      const style = (element) => element && getComputedStyle(element);
      const remedy = style(document.querySelector('section[aria-label="Wolf attack hold"] p + p'));
      const alert = document.querySelector('section[aria-label="Craft lost with destroyed ships"]');
      const overline = alert?.querySelector('p');
      const item = alert?.querySelector('li');
      const panel = document.querySelector('.automatic-receipts-panel');
      const title = panel?.querySelector('h3');
      const group = panel?.querySelector('.automatic-receipts-panel__group > h4');
      return {
        remedy: remedy && {transform: remedy.textTransform, weight: remedy.fontWeight, size: parseFloat(remedy.fontSize)},
        frame: alert && ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(style(alert)[`border${side}Width`]) > 0
          && style(alert)[`border${side}Style`] !== 'none'),
        overline: overline && item && {transform: style(overline).textTransform,
          distinct: style(overline).color !== style(item).color},
        headings: title && group && {title: parseFloat(style(title).fontSize), group: parseFloat(style(group).fontSize),
          gap: group.getBoundingClientRect().top - title.getBoundingClientRect().bottom},
      };
    });
    if (!styles.remedy) problems.push('the Wolf attack hold remedy is not shown');
    else if (styles.remedy.transform !== 'none' || Number(styles.remedy.weight) > 400 || Math.abs(styles.remedy.size - 14) > 0.5) {
      problems.push(`the hold remedy is ${styles.remedy.transform}, weight ${styles.remedy.weight}, ${styles.remedy.size}px`);
    }
    if (!styles.frame) problems.push('the lost-craft alert has no frame');
    if (!styles.overline || styles.overline.transform !== 'uppercase' || !styles.overline.distinct) {
      problems.push(`the lost-craft alert has no overline (${JSON.stringify(styles.overline)})`);
    }
    if (!styles.headings) problems.push('the receipts panel title or group heading is not shown');
    else if (styles.headings.title - styles.headings.group < 1.5 && styles.headings.gap < 8) {
      problems.push(`the receipt group heading (${styles.headings.group}px) sits ${Math.round(styles.headings.gap)}px under the ${styles.headings.title}px panel title`);
    }
  }, {rootFontSize: '16px'});
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #617 (from #620's handback): at 844x390 with 200% text the ship console's resource column is
// about 141px wide, and its facilitator ruling note keeps "Facilitator" whole.
test('at 844x390 with 200% text, the ship console\'s resource ruling note keeps whole words, in Chromium at SF Mono width and in WebKit (#617)', async (t) => {
  const problems = [];
  const check = (engine, engineName, sfMonoWidth) => withConsolePage(SHIP_RULING_NOTE, {width: 844, height: 390}, async (page) => {
    const note = page.locator('.ship-resources .ship-counter-ruling').first();
    if (await note.count() === 0) { problems.push(`${engineName}: the resource ruling note is not shown`); return; }
    await note.scrollIntoViewIfNeeded();
    await page.screenshot({path: `${EVIDENCE}/resource-ruling-note-${engineName}-844x390-root32.png`});
    const split = unhyphenatedSplits(await measureWordBreaks(page, '.ship-counter-ruling, .ship-counter-ruling *', '.ship-resources'));
    problems.push(...split.map((entry) => `${engineName}: ${shownSplit(entry)}`));
  }, {rootFontSize: '32px', engine, sfMonoWidth});
  await check(browser, 'chromium', true);
  // Without WebKit the Chromium half still holds, and the WebKit half is counted as skipped.
  await withWebKit(t, (engine) => check(engine, 'webkit', false), {partial: true});
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #617: at 360px with 200% text, each committed attack-result row keeps whole words.
const ATTACK_RESULTS = [
  {range: 'long', sourceId: 'aegis-missile-launchers', targetId: null, bearing: null,
    contactReference: 'No Battle Sheet operator', effect: '3 locked AEGIS hits unassigned', outcome: {damage: 0}, serverTime: STAMP},
  {range: 'medium', sourceId: 'highwall', targetId: 'refinery-124', bearing: null, contactReference: 'Wolf contact 2',
    effect: 'Highwall Cannon hit', outcome: {damage: 2, destroyed: false}, serverTime: STAMP},
];
const attackMemberView = {type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 'console-text',
  attackId: 'console-text-attack', turn: 3, revision: 14, status: 'declared', phase: 'active', currentStep: 'medium-range',
  range: 'medium', deadlineAt: '2026-01-01T00:20:00.000Z', serverTime: STAMP, visibility: 'members',
  battleSheetOperator: 'executive-officer', remainingThreatCount: 4, returningThreatCount: 1,
  redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'], results: ATTACK_RESULTS};
const ATTACK_RESULT_SHIP = {name: 'attack-results', route: '/ships/shepherd/roles/shepherd-scientist',
  state: liveSession('shepherd-scientist'), ready: '.ship-console__name',
  live: {states: [{match: ['aegisWithOtherPart', 'activeVesselIds'], index: 0, value: attackMemberView}]}};

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on a 360px phone with 200% text, each attack-result row keeps whole words (#617)`,
    async () => {
      const problems = [];
      await withConsolePage(ATTACK_RESULT_SHIP, {width: 360, height: 740}, async (page) => {
        await applyLiveState(page, ATTACK_RESULT_SHIP.live);
        const rows = page.locator('.wolf-attack-status__results');
        if (await rows.count() === 0) { problems.push('no attack results are shown'); return; }
        await rows.first().scrollIntoViewIfNeeded();
        await rows.first().screenshot({path: `${EVIDENCE}/attack-results-${engineName}-360-root32.png`});
        const split = unhyphenatedSplits(await measureWordBreaks(page, 'li, li *', '.wolf-attack-status__results'));
        problems.push(...split.map(shownSplit));
      }, {rootFontSize: '32px', engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (from #655's handback): at 1440x900 with 200% text, no line of the private loyalty
// panel on the ship role list runs under the fixed DRADIS plot.
const LOYALTY_SHIP_ROLES = {name: 'loyalty-ship-roles', route: '/ships/aegis/roles', state: preparedSession('admiral'),
  ready: 'main', live: {privateLoyalty: {kind: 'fleet-loyalist', suspicion: 0}}};

// Lines of text in an element that are never topmost along their length at any scroll position.
async function hiddenLines(page, selector) {
  return page.evaluate(async (selector) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const element = document.querySelector(selector);
    if (!element) return {lines: 0, hidden: [`${selector} is not shown`]};
    const lines = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 1) continue;
        lines.push({top: rect.top + scrollY, xs: [rect.left + 2, rect.left + rect.width / 2, rect.right - 2],
          height: rect.height, text: node.data.trim().slice(0, 24)});
      }
    }
    const seen = new Set();
    const end = document.documentElement.scrollHeight - innerHeight;
    for (let at = 0; at <= end + 10; at += 10) {
      scrollTo(0, Math.min(at, end));
      await frame();
      lines.forEach((line, index) => {
        const y = line.top - scrollY + line.height / 2;
        if (y < 0 || y > innerHeight) return;
        // Readable where the line is topmost at its start, middle and end.
        if (line.xs.every((x) => element.contains(document.elementFromPoint(x, y)))) seen.add(index);
      });
    }
    return {lines: lines.length, hidden: lines.filter((_, index) => !seen.has(index)).map((line) => `"${line.text}"`)};
  }, selector);
}

for (const [engineName, engine] of [['chromium', () => browser], ['webkit', () => webkitBrowser]]) {
  engineTest(engineName, `in ${engineName} at 1440x900 with 200% text, no line of the private loyalty panel runs under the DRADIS plot (#617)`,
    async () => {
      let result;
      await withConsolePage(LOYALTY_SHIP_ROLES, DESKTOP, async (page) => {
        await applyLiveState(page, LOYALTY_SHIP_ROLES.live);
        await page.screenshot({path: `${EVIDENCE}/loyalty-ship-roles-${engineName}-1440x900-root32.png`, fullPage: true});
        // Read where the panel opens: at the top of the page, shown whole as far as the screen allows.
        result = await page.evaluate(async () => {
          const panel = document.querySelector('.private-loyalty-panel');
          if (!panel) return {lines: 0, hidden: ['the loyalty panel is not shown']};
          scrollTo(0, 0);
          panel.scrollIntoView({block: 'nearest'});
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const lines = [];
          const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.data.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) if (rect.width >= 1) lines.push({rect, text: node.data.trim().slice(0, 24)});
          }
          const hidden = lines.filter(({rect}) => [rect.left + 2, rect.left + rect.width / 2, rect.right - 2]
            .some((x) => !panel.contains(document.elementFromPoint(x, rect.top + rect.height / 2))));
          return {lines: lines.length, hidden: hidden.map(({rect, text}) => `"${text}" at ${Math.round(rect.left)}-${Math.round(rect.right)}px`)};
        });
      }, {rootFontSize: '32px', engine: engine()});
      assert.ok(result.lines > 0, 'the loyalty panel shows text');
      assert.deepEqual(result.hidden, [], `${result.hidden.length} of ${result.lines} loyalty panel lines run under another element: ${result.hidden.join(', ')}`);
    });
}

// #617: the every-dialog check also passes in WebKit, at 320, 360 and 390 px with 200% text
// (the Settings changelog was 7px wider than its box in WebKit at 360).
webkitTest('in WebKit at 320, 360 and 390 px with 200% text, every dialog keeps whole words inside the phone (#617)',
  async () => {
    const failures = [];
    for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
      for (const target of DIALOGS) {
        await withConsolePage({...target, ready: target.open ? 'main' : target.dialog}, viewport, async (page) => {
          if (target.open) {
            await target.open(page);
            await page.locator(target.dialog).first().waitFor({state: 'visible', timeout: 15_000});
          }
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          await page.screenshot({path: `${EVIDENCE}/dialog-${target.name}-webkit-${viewport.width}x${viewport.height}-root32.png`});
          const problems = await dialogProblems(page, target.dialog);
          if (problems.length > 0) failures.push(`${target.name} ${viewport.width}px:\n  ${problems.join('\n  ')}`);
        }, {rootFontSize: '32px', withoutChoices: target.withoutChoices, engine: webkitBrowser});
      }
      await withHarnessPanel('focus-dialog', viewport, '.focus-dialog h2', async (page) => {
        const problems = await dialogProblems(page, '.focus-dialog');
        if (problems.length > 0) failures.push(`focus-dialog ${viewport.width}px:\n  ${problems.join('\n  ')}`);
      }, {rootFontSize: '32px', engine: webkitBrowser});
    }
    assert.deepEqual(failures, [], `Dialogs in WebKit at 200% text on phones:\n${failures.join('\n')}`);
  });

// #617 (from #655 and the 0.5.91 typography review): on phones at 200% text the facilitator's
// DRADIS effects, with the fleet-part label of a split fleet, keep whole words and show their
// text in full, both over the observer's ship plot and in the facilitator's DRADIS dialog.
const SPLIT_FLEET = {shipFleetGroupIds: {aegis: 'fleet-1', shepherd: 'fleet-2', quellon: 'fleet-2'}};
const DRADIS_EFFECT_SCENES = [
  {name: 'observer-dradis', route: '/ships/aegis/observer', ready: '.ship-plot',
    state: {...gmPreparedSession(SPLIT_FLEET), mode: 'console', lastRoute: '/ships/aegis/observer'},
    within: '.ship-plot .dradis-effect-controls'},
  {name: 'gm-dradis-dialog', route: '/gm', state: gmPreparedSession(SPLIT_FLEET), ready: '.gm-console .ship-console__name',
    within: '.gm-dradis-modal .dradis-effect-controls'},
];

async function dradisEffectProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const scene of DRADIS_EFFECT_SCENES) {
    for (const viewport of [{width: 360, height: 740}, PHONE]) {
      await withConsolePage(scene, viewport, async (page) => {
        // The persisted snapshot drops the fleet partition, so it arrives as a live snapshot would.
        await applyLiveState(page, {session: SPLIT_FLEET});
        await page.getByRole('button', {name: 'Zoom into DRADIS panel'}).first().click();
        const controls = page.locator(scene.within).first();
        try { await controls.waitFor({state: 'visible', timeout: 5_000}); } catch {
          problems.push(`${engineName} ${scene.name} ${viewport.width}px: the DRADIS effects are not shown`); return;
        }
        await page.screenshot({path: `${EVIDENCE}/${scene.name}-${engineName}-${viewport.width}-root32.png`});
        const label = page.locator(`${scene.within} .dradis-effect-controls__status`, {hasText: 'Fleet split'});
        if (await label.count() === 0) problems.push(`${engineName} ${scene.name} ${viewport.width}px: the fleet-part label is not shown`);
        const split = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, scene.within));
        // The panel sits inside the screen, and each part holding text is wide enough for it.
        const clipped = await page.locator(scene.within).first().evaluate((element) => {
          const box = element.getBoundingClientRect();
          const problems = box.left < -0.5 || box.right > innerWidth + 0.5 || box.width < 120
            ? [`the panel spans ${Math.round(box.left)}-${Math.round(box.right)}px (${Math.round(box.width)}px wide)`] : [];
          const ownText = (part) => [...part.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
          const name = (part) => part.className || part.tagName.toLowerCase();
          // Each part stays inside the panel, and nothing else (such as the compass) covers the panel.
          for (const part of element.querySelectorAll('*')) {
            const inner = part.getBoundingClientRect();
            if (inner.width > 0 && (inner.left < box.left - 1 || inner.right > box.right + 1)) {
              problems.push(`${name(part)} spans ${Math.round(inner.left)}-${Math.round(inner.right)}px outside the panel`);
            }
          }
          const covered = [...element.querySelectorAll('p, button')].filter((part) => {
            part.scrollIntoView({block: 'nearest'});
            const inner = part.getBoundingClientRect();
            const top = document.elementFromPoint(inner.left + inner.width / 2, inner.top + Math.min(inner.height, 20) / 2);
            return inner.width > 0 && !element.contains(top);
          });
          problems.push(...covered.map((part) => `${name(part)} "${part.textContent.trim().slice(0, 24)}" is covered`));
          return problems.concat([element, ...element.querySelectorAll('*')]
            .filter((part) => ownText(part) && part.scrollWidth > part.clientWidth + 1)
            .map((part) => `${name(part)} shows ${part.clientWidth}px of ${part.scrollWidth}px`));
        });
        problems.push(...[...split.map(shownSplit), ...clipped]
          .map((problem) => `${engineName} ${scene.name} ${viewport.width}px: ${problem}`));
      }, {rootFontSize: '32px', engine, sfMonoWidth});
    }
  }
  return problems;
}

test('on 360 and 390 px phones with 200% text and Safari\'s SF Mono width, the facilitator\'s DRADIS effects and fleet-part label keep whole words (#617)', async () => {
  const problems = await dradisEffectProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 360 and 390 px phones with 200% text, the facilitator\'s DRADIS effects and fleet-part label keep whole words (#617)',
  async () => {
    const problems = await dradisEffectProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 default-size proof: the enlarged-text caps leave default text alone. At the default
// 16px root, each facilitator fleet card's PURSUIT heading keeps the console heading size
// (1.6rem, 25.6px) on 320 and 390 px phones, as it was before the caps.
test('at default text size on 320 and 390 px phones, each facilitator fleet card\'s pursuit heading keeps its 25.6px console heading size (#617)', async () => {
  const problems = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withConsolePage({...GM_CONSOLE, ready: '.gm-fleet-resource-ship .pursuit-tracker__header h2'}, viewport, async (page) => {
      const sizes = await page.locator('.gm-fleet-resource-ship .pursuit-tracker__header h2')
        .evaluateAll((headings) => headings.map((heading) => getComputedStyle(heading).fontSize));
      if (sizes.length === 0) problems.push(`${viewport.width}px: no fleet card pursuit heading`);
      for (const size of new Set(sizes)) if (size !== '25.6px') problems.push(`${viewport.width}px: a pursuit heading is ${size}`);
    });
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #617 gaps (from the #617 large-text lane): the facilitator replays the current cycle
// transmission with the console's own "Replay last transmission // GM only" control, which runs
// in the browser alone, and on phones at 200% text the transmission's overlines, header, slide
// and readouts keep whole words and show their text in full inside the phone.
const GM_REPLAY = {name: 'gm-replay', route: '/gm', ready: '.gm-console .ship-console__name',
  state: gmPreparedSession({turnStartAnnouncement: {turn: 3, survivorPopulation: 41250, revision: 1}})};
const TRANSMISSION = '.intrusion--fleet .intrusion__signal';

async function transmissionProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
    await withConsolePage(GM_REPLAY, viewport, async (page) => {
      await page.getByRole('button', {name: 'Replay last transmission // GM only'}).click();
      await page.locator(TRANSMISSION).waitFor({state: 'visible', timeout: 10_000});
      await page.screenshot({path: `${EVIDENCE}/gm-replay-${engineName}-${viewport.width}-root32.png`});
      const split = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, TRANSMISSION));
      const clipped = await page.locator(TRANSMISSION).evaluate((console_) => {
        const found = [];
        const ownText = (part) => [...part.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
        const frame = console_.getBoundingClientRect();
        for (const part of console_.querySelectorAll('*')) {
          if (!ownText(part)) continue;
          const box = part.getBoundingClientRect();
          if (box.width <= 2) continue;
          const text = `"${part.textContent.trim().slice(0, 32)}"`;
          if (part.scrollWidth > part.clientWidth + 1) found.push(`${text} shows ${part.clientWidth}px of ${part.scrollWidth}px`);
          else if (box.left < Math.max(0, frame.left) - 1 || box.right > Math.min(innerWidth, frame.right) + 1) {
            found.push(`${text} spans ${Math.round(box.left)}-${Math.round(box.right)}px outside the transmission ${Math.round(frame.left)}-${Math.round(frame.right)}px`);
          }
        }
        return found;
      });
      problems.push(...[...split.map(shownSplit), ...clipped].map((problem) => `${engineName} ${viewport.width}px: ${problem}`));
    }, {rootFontSize: '32px', engine, sfMonoWidth});
  }
  return problems;
}

test('on 320, 360 and 390 px phones with 200% text and Safari\'s SF Mono width, the replayed cycle transmission keeps whole words and shows its text in full (#617)', async () => {
  const problems = await transmissionProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320, 360 and 390 px phones with 200% text, the replayed cycle transmission keeps whole words and shows its text in full (#617)',
  async () => {
    const problems = await transmissionProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps: a sweep of the facilitator console at 320 and 390 px with 200% text, at rest and
// with a Wolf attack's current choices on screen. Headings, labels, legends, terms and buttons
// keep whole words; a break straight after a slash is allowed.
const GM_LABELS = [TITLES_AND_HEADINGS, 'label', 'legend', 'dt', 'th', 'button', 'summary'].join(',');
const GM_SWEEP_SCENES = [GM_CONSOLE, GM_HOLD];

async function gmSweepProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const scene of GM_SWEEP_SCENES) {
    for (const viewport of [NARROW_PHONE, PHONE]) {
      await withConsolePage(scene, viewport, async (page) => {
        if (scene.live) await applyLiveState(page, scene.live);
        if (scene === GM_HOLD) await page.locator('.gm-wolf-decisions').first().waitFor({state: 'visible', timeout: 10_000});
        await page.screenshot({path: `${EVIDENCE}/gm-sweep-${scene.name}-${engineName}-${viewport.width}-root32.png`, fullPage: true});
        const split = unhyphenatedSplits(await measureWordBreaks(page, GM_LABELS, '.gm-console'))
          .filter(({word, breaks}) => breaks.some((at) => word[at - 1] !== '/'));
        problems.push(...split.map((entry) => `${engineName} ${scene.name} ${viewport.width}px: ${shownSplit(entry)}`));
      }, {rootFontSize: '32px', engine, sfMonoWidth});
    }
  }
  return [...new Set(problems)];
}

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, the facilitator console\'s headings and labels keep whole words (#617)', async () => {
  const problems = await gmSweepProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320 and 390 px phones with 200% text, the facilitator console\'s headings and labels keep whole words (#617)',
  async () => {
    const problems = await gmSweepProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 round 3: at the default text size on 320 and 390 px phones, the facilitator replacement
// panel's 1rem uppercase actions ("Record eligibility", "Assign replacement role") keep whole words.
const GM_REPLACEMENT = 'section[aria-label="Facilitator replacement roles"]';

async function replacementDefaultProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withConsolePage(GM_CONSOLE, viewport, async (page) => {
      await page.locator(GM_REPLACEMENT).scrollIntoViewIfNeeded();
      await page.locator(GM_REPLACEMENT).screenshot({path: `${EVIDENCE}/gm-replacement-${engineName}-${viewport.width}-root16.png`});
      const split = unhyphenatedSplits(await measureWordBreaks(page, GM_LABELS, GM_REPLACEMENT));
      problems.push(...split.map((entry) => `${engineName} ${viewport.width}px: ${shownSplit(entry)}`));
    }, {engine, sfMonoWidth});
  }
  return problems;
}

test('on 320 and 390 px phones at the default text size with Safari\'s SF Mono width, the facilitator replacement panel\'s actions keep whole words (#617)', async () => {
  const problems = await replacementDefaultProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320 and 390 px phones at the default text size, the facilitator replacement panel\'s actions keep whole words (#617)',
  async () => {
    const problems = await replacementDefaultProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps: on the expanded observer DRADIS at 200% text on phones, the decorative
// "DRADIS // ORIENTATION LOCKED" label never runs under or over the Close DRADIS control.
async function dradisLabelProblems(engine, engineName, rootFontSize = '32px') {
  const problems = [];
  const scene = DRADIS_EFFECT_SCENES.find(({name}) => name === 'observer-dradis');
  for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
    await withConsolePage(scene, viewport, async (page) => {
      await page.getByRole('button', {name: 'Zoom into DRADIS panel'}).first().click();
      await page.getByRole('button', {name: 'Close DRADIS'}).waitFor({state: 'visible', timeout: 5_000});
      await page.screenshot({path: `${EVIDENCE}/observer-dradis-label-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
      const found = await page.evaluate(() => {
        const label = document.querySelector('.ship-plot .dradis-label');
        const close = document.querySelector('.ship-plot .ship-plot__close');
        if (!label || !close) return ['the DRADIS label or Close DRADIS is not shown'];
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = [...range.getClientRects()].filter((rect) => rect.width > 1);
        const button = close.getBoundingClientRect();
        const overlaps = lines.some((line) => line.left < button.right && line.right > button.left
          && line.top < button.bottom && line.bottom > button.top);
        const text = label.textContent.trim();
        return overlaps ? [`"${text}" overlaps Close DRADIS (${lines.map((line) => `${Math.round(line.left)}-${Math.round(line.right)}x${Math.round(line.top)}-${Math.round(line.bottom)}`).join(', ')} against ${Math.round(button.left)}-${Math.round(button.right)}x${Math.round(button.top)}-${Math.round(button.bottom)})`] : [];
      });
      problems.push(...found.map((problem) => `${engineName} ${viewport.width}px root ${rootFontSize}: ${problem}`));
    }, {rootFontSize, engine});
  }
  return problems;
}

test('on 320, 360 and 390 px phones with 200% text, the expanded observer DRADIS label stays clear of Close DRADIS (#617)', async () => {
  const problems = await dradisLabelProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320, 360 and 390 px phones with 200% text, the expanded observer DRADIS label stays clear of Close DRADIS (#617)',
  async () => {
    const problems = await dradisLabelProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps, round 2: at default text the expanded observer DRADIS label stays clear of Close
// DRADIS on phones too (WebKit overlapped them at 320px).
test('on 320, 360 and 390 px phones at default text, the expanded observer DRADIS label stays clear of Close DRADIS (#617)', async () => {
  const problems = await dradisLabelProblems(browser, 'chromium', '16px');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320, 360 and 390 px phones at default text, the expanded observer DRADIS label stays clear of Close DRADIS (#617)',
  async () => {
    const problems = await dradisLabelProblems(webkitBrowser, 'webkit', '16px');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps, round 2: the replayed cycle transmission plays over the screen and takes no input,
// so a player can read it only if each of its slides is on screen in full. On phones at 200% text
// every line of the overlines, header, slide and readouts stays inside the phone's height.
async function transmissionHeightProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
    await withConsolePage(GM_REPLAY, viewport, async (page) => {
      await page.getByRole('button', {name: 'Replay last transmission // GM only'}).click();
      const console_ = page.locator('.turn-start-announcement__console');
      await console_.waitFor({state: 'visible', timeout: 10_000});
      const slides = Number(await console_.getAttribute('data-slide-count'));
      for (let slide = 0; slide < slides; slide += 1) {
        await page.locator(`.turn-start-announcement__console[data-slide="${slide}"]`).waitFor({state: 'attached', timeout: 10_000});
        await page.waitForTimeout(600);
        await page.screenshot({path: `${EVIDENCE}/gm-replay-height-${engineName}-${viewport.width}x${viewport.height}-slide${slide}-root32.png`});
        const found = await page.locator(TRANSMISSION).evaluate((signal) => {
          const ownText = (part) => [...part.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
          const off = [];
          for (const part of [signal, ...signal.querySelectorAll('*')]) {
            if (!ownText(part)) continue;
            const range = document.createRange();
            range.selectNodeContents(part);
            for (const line of [...range.getClientRects()].filter((rect) => rect.width > 1 && rect.height > 1)) {
              if (line.top < -1 || line.bottom > innerHeight + 1) {
                off.push(`"${part.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}" has a line at ${Math.round(line.top)}-${Math.round(line.bottom)}px in a ${innerHeight}px screen`);
                break;
              }
            }
          }
          return off;
        });
        problems.push(...found.map((problem) => `${engineName} ${viewport.width}x${viewport.height} slide ${slide + 1}: ${problem}`));
      }
    }, {rootFontSize: '32px', engine, sfMonoWidth});
  }
  return problems;
}

test('on 320, 360 and 390 px phones with 200% text and Safari\'s SF Mono width, every slide of the replayed cycle transmission is on screen in full (#617)', async () => {
  const problems = await transmissionHeightProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320, 360 and 390 px phones with 200% text, every slide of the replayed cycle transmission is on screen in full (#617)',
  async () => {
    const problems = await transmissionHeightProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps, round 2: the pinned fleet ticker never covers readable or interactive content on
// phones at 200% text. At the top of the facilitator console and of a ship console nothing is
// under it, each heading, paragraph and list item brought into view lands below it (the page's
// scroll padding), and Tab moves keyboard focus through the route without stopping under it.
const SHIP_CONSOLE = {name: 'admiral-ship', route: '/ships/aegis/roles/admiral',
  state: {...preparedSession('admiral'), lastRoute: '/ships/aegis/roles/admiral'}, ready: '.ship-console__name'};

async function tickerCoverProblems(engine, engineName) {
  const problems = [];
  for (const scene of [GM_CONSOLE, SHIP_CONSOLE]) {
    for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
      await withConsolePage(scene, viewport, async (page) => {
        const where = `${engineName} ${scene.name} ${viewport.width}x${viewport.height}`;
        const found = await page.evaluate(async () => {
          const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const ticker = () => document.querySelector('.fleet-broadcast')?.getBoundingClientRect();
          const covers = (box, under) => box.top < under.bottom - 0.5 && box.bottom > under.top + 0.5 &&
            box.left < under.right - 0.5 && box.right > under.left + 0.5;
          const ownText = (part) => [...part.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
          const name = (part) => `${part.tagName.toLowerCase()} "${part.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}"`;
          const content = [...document.querySelectorAll('main *')].filter((part) => !part.closest('.app-header, .fleet-broadcast') &&
            (ownText(part) || part.matches('button, a[href], input, select, textarea, summary')) &&
            part.getBoundingClientRect().height > 2 && getComputedStyle(part).visibility !== 'hidden');
          const off = [];
          scrollTo(0, 0);
          await frame();
          if (!ticker() || ticker().height === 0) return ['no pinned ticker'];
          for (const part of content) if (covers(part.getBoundingClientRect(), ticker())) off.push(`at the top, ${name(part)} is under the ticker`);
          for (const part of content.filter((part) => part.matches('h1, h2, h3, h4, h5, p, li, dt, dd, legend'))) {
            part.scrollIntoView({block: 'start'});
            await frame();
            const box = part.getBoundingClientRect();
            if (box.height <= innerHeight - ticker().bottom && covers(box, ticker())) {
              off.push(`brought into view, ${name(part)} spans ${Math.round(box.top)}-${Math.round(box.bottom)}px under the ticker (to ${Math.round(ticker().bottom)}px)`);
            }
          }
          scrollTo(0, 0);
          return off;
        });
        problems.push(...found.map((problem) => `${where}: ${problem}`));
        await page.evaluate(() => {
          const first = [...document.querySelectorAll('main button, main a[href], main select, main input, main textarea, main summary')]
            .find((element) => element.getBoundingClientRect().height > 0 && !element.disabled);
          first?.focus();
        });
        for (let press = 0; press < 80; press += 1) {
          await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
          if (!await page.evaluate(() => Boolean(document.activeElement?.closest('main')))) break;
          const covered = await underTicker(page);
          if (covered) problems.push(`${where}: Tab leaves ${covered}`);
        }
      }, {rootFontSize: '32px', engine});
    }
  }
  return [...new Set(problems)];
}

test('on 320, 360 and 390 px phones with 200% text, the pinned ticker never covers the facilitator or ship console (#617)', async () => {
  const problems = await tickerCoverProblems(browser, 'chromium');
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320, 360 and 390 px phones with 200% text, the pinned ticker never covers the facilitator or ship console (#617)',
  async () => {
    const problems = await tickerCoverProblems(webkitBrowser, 'webkit');
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps, round 2: the facilitator console sweep extends from headings and labels to its body
// text and numeric counters. On 320 and 390 px phones at 200% text, paragraphs, list items, terms,
// table cells, links and counters keep whole words and whole numbers (2,500 stays on one line);
// a break straight after a slash is allowed.
const GM_BODY = [READABLE_TEXT, 'td', 'a', 'em', 'small', 'output', 'time', 'b'].join(',');

async function gmBodySweepProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const scene of GM_SWEEP_SCENES) {
    for (const viewport of [NARROW_PHONE, PHONE]) {
      await withConsolePage(scene, viewport, async (page) => {
        if (scene.live) await applyLiveState(page, scene.live);
        if (scene === GM_HOLD) await page.locator('.gm-wolf-decisions').first().waitFor({state: 'visible', timeout: 10_000});
        const split = unhyphenatedSplits(await measureWordBreaks(page, GM_BODY, '.gm-console'))
          .filter(({word, breaks}) => breaks.some((at) => word[at - 1] !== '/'));
        problems.push(...split.map((entry) => `${engineName} ${scene.name} ${viewport.width}px: ${shownSplit(entry)}`));
      }, {rootFontSize: '32px', engine, sfMonoWidth});
    }
  }
  return [...new Set(problems)];
}

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, the facilitator console\'s body text and counters keep whole words and numbers (#617)', async () => {
  const problems = await gmBodySweepProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320 and 390 px phones with 200% text, the facilitator console\'s body text and counters keep whole words and numbers (#617)',
  async () => {
    const problems = await gmBodySweepProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617 gaps, round 3: the facilitator states the round-2 sweep could not reach, filled with the
// data live play gives them: long player names in the Wolf attack choices, the fleet-group
// workspace with a split fleet, an election tie and a mutiny, the endgame debrief, and the
// mission start (with a pending Boa choice) and away-team panels. On 320 and 390 px phones at
// 200% text, each state's text keeps whole words and whole numbers (a break straight after a
// slash or a written hyphen is allowed), no text or control overlaps another, nothing reaches
// past the phone or a box that clips it, the page never scrolls sideways, and each select shows
// its current choice in full. Server-recorded JSON in the mission-start log is a machine record
// with no spaces to break at, so its tokens are left out of the whole-word measure.
const LONG_NAME_PLAYERS = [
  ['p-admiral', 'Oluwaseun Adebayo-Fairweather', 'admiral'],
  ['p-xo', 'Maximiliana Okonkwo-Vandersloot', 'executive-officer'],
  ['p-dione', 'Bartholomew Featherstonehaugh', 'dione-captain'],
  ['p-dione-engineer', 'Christabel Montgomery-Ashworth', 'dione-engineer'],
  ['p-quellon', 'Christopherson Wolfeschlegel', 'quellon-captain'],
  ['p-engineer', 'Anastasiya Kuznetsova-Lindqvist', 'shepherd-engineer'],
  ['p-scientist', 'Guðmundur Sigurðarson', 'shepherd-scientist'],
].map(([uid, displayName, roleId], index) => ({uid, sessionId: 'console-text', displayName, role: 'player',
  seatId: roleId, assignedRoleId: roleId, activeConsoleRoleId: roleId, joinedAt: STAMP, fleetGroupId: 'fleet-1',
  connected: index !== 2}));
const actor = (uid, connected = true) => ({uid, connected});
const gmStateSession = (extra = {}) => {
  const state = gmPreparedSession({activeRoleIds: [...LIVE_ROLES, 'dione-engineer'], activeVesselIds: LIVE_SHIPS, ...extra});
  state.me.fleetGroupId = 'fleet-1';
  return state;
};
// The stored snapshot leaves out fleet navigation, so ship groups and positions arrive live.
const gmState = (name, regions, {session = {}, navigation = {}, live = {}, ...rest} = {}) => ({name, route: '/gm',
  state: gmStateSession(session), ready: '.gm-console .ship-console__name', regions,
  live: {feed: {wolfAttackState: null, allPlayers: LONG_NAME_PLAYERS}, states: [SABOTAGE_ALERTS_READY], ...live,
    session: {shipFleetGroupIds: Object.fromEntries(LIVE_SHIPS.map((ship) => [ship, 'fleet-1'])),
      shipGalacticCoordinates: Object.fromEntries(LIVE_SHIPS.map((ship) => [ship, '0412'])), ...navigation}}, ...rest});

const GM_WOLF_CHOICES = gmState('gm-wolf-choices', ['.gm-wolf-decisions'], {live: {feed: {allPlayers: LONG_NAME_PLAYERS,
  wolfAttackState: wolfAttack('medium-range', {decisionSummary: {battleSheetOperator: 'executive-officer',
    commander: {status: 'pending', actors: [actor('p-quellon')]},
    enrichedWarheads: {status: 'pending', actors: [actor('p-xo')]},
    commandAndControl: {status: 'pending', actors: [actor('p-xo'), actor('p-admiral')]},
    forceField: {status: 'selected', targetShipId: 'dione', actor: actor('p-dione', false)},
    range: {range: 'medium-range', status: 'targets-required', actors: [actor('p-xo')], actionCount: 12, selectedActionCount: 3}}})}}});
const GM_WOLF_BOARDING = gmState('gm-wolf-boarding', ['.gm-wolf-decisions'], {live: {feed: {allPlayers: LONG_NAME_PLAYERS,
  wolfAttackState: wolfAttack('boarding', {decisionSummary: {...decisionSummary(), boarding: {status: 'pending', targets: [
    {targetShipId: 'dione', status: 'pending', actors: [actor('p-dione', false)], boardingParties: 3, securityTeams: 2},
    {targetShipId: 'shepherd', status: 'committed', actors: [actor('p-engineer'), actor('p-scientist')], boardingParties: 1,
      securityTeams: 1},
    {targetShipId: 'quellon', status: 'unavailable', actors: [], boardingParties: 2, reason: 'no-current-crew-actor'}]}}})}}});

// The fleet has split across two systems, the facilitator's group notes hold player text, and the
// last confirmation retired a second arrival that carried a pending Boa choice.
// The workspace's notes key: session, facilitator uid, group, facilitator instance, held for
// placement, ended role, shown.
const FLEET_KEY = 'console-text/console-text-player/fleet-1/bridge/false/false/true';
// FleetGroupWorkspace's leading state hooks, in order; the facilitator roster hook arrived with #645.
const FLEET_WORKSPACE_HOOKS = {match: ['Fleet notes could not be loaded.'], layout: [['loaded', 'null|object'],
  ['loadedNavigation', 'null|object'], ['connectedPlayers', 'array'], ['facilitatorRoster', 'array'], ['draft', 'string'],
  ['notice', 'string'], ['busy', 'boolean']]};
const GM_FLEET_GROUP = gmState('gm-fleet-group', ['.fleet-group-workspace', 'section[aria-label="Fleet partition warning"]'], {
  navigation: {shipGalacticCoordinates: {aegis: '0412', dione: '0412', shepherd: '0733', quellon: '0733', 'refinery-124': '0412'},
    playerDiscovery: {...EMERGENCY_DISCOVERY, currentCoordinate: '0412', knownCoordinates: ['0412', '0733']}},
  live: {states: [SABOTAGE_ALERTS_READY,
    {...FLEET_WORKSPACE_HOOKS, name: 'loaded', value: {key: FLEET_KEY, notes: [
      {id: 'note-1', actorUid: 'p-dione', sentAt: STAMP,
        text: 'Featherstonehaugh here: Dione holds 0412 with 4 fuel; Shepherd and Quellon jumped to 0733 for the derelict.'},
      {id: 'note-2', actorUid: 'console-text-player', sentAt: STAMP,
        text: 'Facilitator: confirm the separated groups before Advance; the Boa Recycler keeps its choice.'}]}},
    {...FLEET_WORKSPACE_HOOKS, name: 'notice', value: 'Current ship positions confirmed. Colocated groups merge '
      + 'automatically and keep the highest prior pursuit score. Fleet group fleet-2 away mission arrival at 0733 (Derelict '
      + 'Freighter Graveyard), from the SHEPHERD, was retired: fleet group fleet-1 already holds an arrival there, so the '
      + 'regrouped fleet keeps one away mission at this system this cycle. The Boa Recycler’s pending Boa choice moved to the '
      + 'kept arrival.'}]},
  // Both notes must be on screen before the panel is measured: an injection that stops landing
  // would otherwise leave an emptier panel that passes.
  present: [['.fleet-group-workspace ul[aria-label="Fleet notes"] li > p', [
    'Featherstonehaugh here: Dione holds 0412 with 4 fuel; Shepherd and Quellon jumped to 0733 for the derelict.',
    'Facilitator: confirm the separated groups before Advance; the Boa Recycler keeps its choice.']]]});

// The live-state content a scene declares in `present` that is not on the page as declared.
async function missingSceneContent(page, scene) {
  const missing = [];
  for (const [selector, expected] of scene.present ?? []) {
    await page.locator(selector).first().waitFor({state: 'attached', timeout: 5_000}).catch(() => {});
    const texts = await page.locator(selector).evaluateAll((nodes) =>
      nodes.map((node) => node.textContent.replace(/\s+/g, ' ').trim()));
    if (JSON.stringify(texts) !== JSON.stringify(expected)) {
      missing.push(`${selector} reads ${JSON.stringify(texts)}, not ${JSON.stringify(expected)}`);
    }
  }
  return missing;
}

// A tied presidential ballot waiting on the facilitator, with population-weighted tallies.
const ELECTION = {type: 'presidential-election', revision: 4, state: 'tie-pending',
  policy: {votingSystem: 'plurality', populationWeighting: 'ship-population', openCycle: 3, closeCycle: 3,
    vicePresidentEnabled: true, campaigning: 'structured', supplyUse: 'facilitator-approved',
    campaignInstructions: 'Two-minute speeches at the Team phase; supply pledges need facilitator approval before ballots open.',
    tieRule: 'facilitator-choice'},
  candidates: [{id: 'candidate-1', displayName: 'Maximiliana Okonkwo-Vandersloot'},
    {id: 'candidate-2', displayName: 'Bartholomew Featherstonehaugh'}, {id: 'candidate-3', displayName: 'Anastasiya Kuznetsova-Lindqvist'}],
  tally: {president: {totalVotes: 14, totalWeight: 41250, scores: {'candidate-1': 18750, 'candidate-2': 18750, 'candidate-3': 3750},
    tiedCandidateIds: ['candidate-1', 'candidate-2']},
  vicePresident: {totalVotes: 14, totalWeight: 41250, scores: {'candidate-1': 3750, 'candidate-2': 18750, 'candidate-3': 18750},
    tiedCandidateIds: ['candidate-2', 'candidate-3']}},
  pendingPresidentTie: ['candidate-1', 'candidate-2'], pendingVicePresidentTie: ['candidate-2', 'candidate-3']};
const GM_ELECTION_TIE = gmState('gm-election-tie', ['section[aria-label="Election procedure and outcome"]'],
  {session: {presidentialElection: ELECTION}});
// The Dione's unrest reached 8: its mutiny needs a replacement captain, and the election procedure is not yet fixed.
const GM_MUTINY = gmState('gm-mutiny', ['.gm-mutiny-recovery', 'section[aria-label="Election procedure and outcome"]'], {session: {
  shipUnrest: {dione: 8, shepherd: 1}, shipMutinies: {dione: {status: 'active', revision: 2, triggerUnrest: 8, triggeredAt: STAMP}}}});
// The debrief is frozen: the dialog reports the route and survivor ledger, then the console's endgame controls.
const DEBRIEF = {type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
  cycle: 9, occurredAt: STAMP, committedAt: STAMP,
  outcome: {type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 9, occurredAt: STAMP},
  survivorOutcome: {type: 'survivor-outcome', cycle: 9, occurredAt: STAMP, survivingShipIds: ['aegis', 'shepherd'],
    lostOrDestroyedShipIds: ['dione', 'refinery-124'], fleetShipPopulation: 41250, survivingShipPopulation: 28500,
    evacuatedPopulation: 2500, escapePodCapacity: 3000, lostPopulation: 10250, smallVesselPopulation: 1275,
    admittedVesselPopulation: 12500, finalSurvivors: 31025},
  candidate: {code: 'N', groups: [{groupId: 'fleet-1',
    requirements: [{id: 'paid-crossing', status: 'met'}, {id: 'ring-repaired', status: 'met'}],
    rolls: [{id: 'passage', face: 4, result: 'success'}, {id: 'ring-sabotage-check', face: 2, result: 'failure', audience: 'gm'}],
    losses: [{shipId: 'dione', reason: 'left-behind'}, {shipId: 'refinery-124', reason: 'destroyed-in-wolf-attack'}],
    humanCalls: [{id: 'ring-sabotage-ruling', cycle: 8, audience: 'gm'}],
    path: [{action: 'ring-repair', result: 'completed', shipId: 'shepherd', capacity: 3},
      {action: 'ring-passage', result: 'crossed', shipId: 'aegis', fuelSpent: 2}]}]}};
const GM_ENDGAME = gmState('gm-endgame', ['section[aria-label="Cycle controls"]', '.gm-finale'], {
  session: {phase: 'debrief', debriefSnapshot: DEBRIEF, gameOutcome: DEBRIEF.outcome}, dialog: '.endgame-debrief'});

// Two newly reached locations, one with the Boa Recycler's pending choice, a committed start in the
// server log, and two missions under way: one waiting on card choices, one resolved awaiting delivery.
const opportunity = (coordinate, sourceShipId, sourceCycle) => ({type: 'mission-opportunity', status: 'available',
  sessionId: 'console-text', id: `arrival-fleet-1-${coordinate}-cycle-${sourceCycle}`, groupId: 'fleet-1', chart: 'A',
  coordinate, siteCode: 'D', sourceShipId, sourceTransitionId: `jump-${sourceShipId}-${coordinate}-r7`, sourceCycle});
const MISSION_RECEIPT = {...opportunity('0219', 'quellon', 2), type: 'away-mission-start-snapshot',
  opportunityId: 'arrival-fleet-1-0219-cycle-2', missionId: 'mission-0219', missionLeader: {uid: 'p-quellon', roleId: 'quellon-captain'},
  actorUid: 'console-text-player', instanceId: 'bridge', requestId: 'mission-start-mq3k2f-8h1x0c2p9a',
  source: {assumptionId: 'PC04-A1', playerGuide: 'Player’s Guide v1.1, printed pp. 14–15',
    facilitatorGuide: 'Facilitator’s Guide v1.1, printed pp. 13–17', a4CardPack: 'A4 card pack v1.1, printed shuttle and ship sheets',
    ruleId: 'new-location-mission-with-team-selected-leader'},
  inputs: {expectedSetupRevision: 6, expectedPhaseRevision: 14, expectedCycle: 3, availableCarrierCraftIds: ['boa', 'black-sheep'],
    participantSnapshots: [{uid: 'p-quellon', roleId: 'quellon-captain'}, {uid: 'p-engineer', roleId: 'shepherd-engineer'}],
    missionLeaderUid: 'p-quellon'},
  modifiers: ['Boa reclamation D-2 // printed difficulty 9 // effective difficulty 5 (odd halves round up; owner decision '
    + '2026-11-05) // reward replaced by 1 Scrap on success; no ordinary or critical bonus'],
  outcome: 'started', stateDelta: {missionSnapshotCreated: true, participantHandCount: 2, participantPointerCount: 2,
    missionDeckDealtCountBefore: 11, missionDeckDealtCountAfter: 14},
  revisions: {startSnapshot: 0, mission: 0, setup: 6, phase: {cycle: 3, phase: 'team', revision: 14}, navigation: 9,
    missionDeck: {before: 11, after: 14}},
  replay: {status: 'committed', requestId: 'mission-start-mq3k2f-8h1x0c2p9a',
    retryRule: 'Reuse this requestId and unchanged inputs after an ambiguous transport result.'},
  recovery: {next: 'Refresh the live mission panel and participant private-hand panel.',
    duplicateStart: 'This opportunity has one immutable mission-start snapshot and cannot be started twice.'},
  createdAt: STAMP};
const missionState = (missionId, extra) => ({missionId, groupId: 'fleet-1', siteCode: 'D', revision: 2,
  phase: 'awaiting-card-selection', status: 'active', overrun: false, missionLeaderUid: 'p-quellon', participantCount: 2,
  opportunities: [{id: 'D-1', label: 'Salvage the derelict reactor housing'}, {id: 'D-2', label: 'Recover the quarantined medical stores'}],
  requestCounts: [{participantUid: 'p-quellon', count: 2}, {participantUid: 'p-engineer', count: 1}],
  outcomes: null, rewards: null, specialRewards: null,
  custody: {status: 'mission-leader', holderUid: 'p-quellon', shipId: null}, legalDropOffShipIds: [], ...extra});
const missionPointers = (state) => ['p-quellon', 'p-engineer'].map((participantUid) => ({sessionId: 'console-text',
  participantUid, missionId: state.missionId, handId: `${state.missionId}-${participantUid}`, phase: state.phase,
  revision: state.revision, discarded: state.status !== 'active', sourceCycle: 2, lifecyclePublicState: state}));
const RESOLVED_MISSION = missionState('mission-0107', {revision: 5, phase: 'resolved', status: 'resolved',
  outcomes: [{opportunityId: 'D-1', contributorCount: 2, total: 11, bonusTotal: 2, difficulty: 9, criticalThreshold: 14,
    outcome: 'success'}, {opportunityId: 'D-2', contributorCount: 1, total: 3, bonusTotal: 0, difficulty: 5, criticalThreshold: 10,
    outcome: 'failure'}],
  rewards: [{opportunityId: 'D-1', resources: {food: 2, materials: 3}}], specialRewards: [{opportunityId: 'D-1', resources: {scrap: 1}}],
  legalDropOffShipIds: ['quellon', 'shepherd']});
const GM_MISSIONS = gmState('gm-missions', ['.away-mission-start-panel', '.away-mission-lifecycle-workspace'], {
  session: {chartSelectionLocked: true, boaReclamationPending: {'arrival-fleet-1-0412-cycle-3': true}},
  live: {gmAwayMissionHandPointers: [...missionPointers(missionState('mission-0219')), ...missionPointers(RESOLVED_MISSION)],
    states: [SABOTAGE_ALERTS_READY,
      {match: ['Record the connected team roster'], index: 0,
        value: [opportunity('0412', 'shepherd', 3), opportunity('0733', 'quellon', 3)]},
      {match: ['Record the connected team roster'], index: 1, value: [MISSION_RECEIPT]}]}});
const GM_STATE_SCENES = [GM_WOLF_CHOICES, GM_WOLF_BOARDING, GM_FLEET_GROUP, GM_ELECTION_TIE, GM_MUTINY, GM_ENDGAME, GM_MISSIONS];

// Text and controls in `region` that overlap each other, reach past the phone or a box that clips
// them, or hold more text than their box shows.
async function measureRegionFit(page, region) {
  return page.evaluate((region) => {
    const problems = [];
    const describe = (element) => `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string'
      ? `.${element.className.trim().split(/\s+/)[0]}` : ''} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}"`;
    const ownText = (element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      return box.width > 2 && box.height > 2 && element.checkVisibility({visibilityProperty: true});
    };
    const controls = 'button, select, input, textarea, summary, a[href]';
    for (const root of document.querySelectorAll(region)) {
      if (!shown(root)) continue;
      const parts = [...root.querySelectorAll('*')].filter((element) => (ownText(element) || element.matches(controls))
        && !element.closest('select') && shown(element));
      for (const element of parts) {
        const box = element.getBoundingClientRect();
        if (box.left < -0.5 || box.right > innerWidth + 0.5) {
          problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)} outside the ${innerWidth}px phone`);
          continue;
        }
        if (ownText(element) && !element.matches('input, select, textarea') && element.scrollWidth > element.clientWidth + 1
          && getComputedStyle(element).display !== 'inline') {
          problems.push(`${describe(element)} is ${element.scrollWidth}px of text in a ${element.clientWidth}px box`);
          continue;
        }
        for (let clip = element.parentElement; clip; clip = clip.parentElement) {
          if (getComputedStyle(clip).overflowX === 'visible') continue;
          const bounds = clip.getBoundingClientRect();
          if (box.left < bounds.left - 0.5 || box.right > bounds.right + 0.5) {
            problems.push(`${describe(element)} spans ${Math.round(box.left)}-${Math.round(box.right)}, cut off by ${describe(clip).slice(0, 40)} at ${Math.round(bounds.left)}-${Math.round(bounds.right)}`);
            break;
          }
        }
      }
      // Two pieces of text or controls, neither inside the other, drawn over each other.
      const boxes = parts.map((element) => [element, element.getBoundingClientRect()]);
      for (let first = 0; first < boxes.length; first += 1) {
        for (let second = first + 1; second < boxes.length; second += 1) {
          const [a, boxA] = boxes[first];
          const [b, boxB] = boxes[second];
          if (a.contains(b) || b.contains(a)) continue;
          const across = Math.min(boxA.right, boxB.right) - Math.max(boxA.left, boxB.left);
          const down = Math.min(boxA.bottom, boxB.bottom) - Math.max(boxA.top, boxB.top);
          if (across > 1 && down > 1) problems.push(`${describe(a)} overlaps ${describe(b)}`);
        }
      }
    }
    const scroll = document.documentElement.scrollWidth - innerWidth;
    if (scroll > 0) problems.push(`page scrolls ${scroll}px sideways`);
    return problems;
  }, region);
}

const machineRecord = ({word}) => /[{}"]/.test(word);

async function gmStateProblems(engine, engineName, sfMonoWidth, scenes = GM_STATE_SCENES) {
  const problems = [];
  for (const scene of scenes) {
    for (const viewport of [NARROW_PHONE, PHONE]) {
      await withConsolePage(scene, viewport, async (page) => {
        const where = `${engineName} ${scene.name} ${viewport.width}px`;
        await applyLiveState(page, scene.live);
        problems.push(...(await missingSceneContent(page, scene)).map((problem) => `${where}: ${problem}`));
        const regions = scene.dialog ? [scene.dialog] : [];
        for (const region of [...regions, ...scene.regions]) {
          if (region === scene.dialog || !scene.dialog) {
            if (!await page.locator(region).first().waitFor({state: 'visible', timeout: 10_000}).then(() => true, () => false)) {
              problems.push(`${where}: ${region} is not shown`);
              continue;
            }
          }
          const shot = `${EVIDENCE}/gm-state-${scene.name}-${region === scene.dialog ? 'dialog' : `region${scene.regions.indexOf(region) + 1}`}`
            + `-${engineName}-${viewport.width}-root32.png`;
          if (region === scene.dialog) await page.screenshot({path: shot});
          else await page.locator(region).first().screenshot({path: shot}).catch(() => {});
          const split = unhyphenatedSplits(await measureWordBreaks(page, `${GM_BODY},${GM_LABELS}`, region))
            .filter(({word, breaks}) => breaks.some((at) => word[at - 1] !== '/'))
            .filter((entry) => !machineRecord(entry));
          const choices = await measureChosenText(page, region);
          problems.push(...[...split.map(shownSplit), ...choices, ...await measureRegionFit(page, region)]
            .map((problem) => `${where} ${region}: ${problem}`));
          if (region === scene.dialog) {
            await page.keyboard.press('Escape');
            for (const next of scene.regions) {
              if (!await page.locator(next).first().waitFor({state: 'visible', timeout: 10_000}).then(() => true, () => false)) {
                problems.push(`${where}: ${next} is not shown after the dialog closes`);
              }
            }
          }
        }
      }, {rootFontSize: '32px', engine, sfMonoWidth});
    }
  }
  return [...new Set(problems)];
}

test('on 320 and 390 px phones with 200% text and Safari\'s SF Mono width, the facilitator\'s live Wolf choices, fleet-group, election, mutiny, endgame and mission states keep whole words, overlap nothing and stay on the phone (#617)', async () => {
  const problems = await gmStateProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320 and 390 px phones with 200% text, the facilitator\'s live Wolf choices, fleet-group, election, mutiny, endgame and mission states keep whole words, overlap nothing and stay on the phone (#617)',
  async () => {
    const problems = await gmStateProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617, 0.5.93 typography review mn1: in the real Dione ship console, the Deep Nebula panel's
// rules line and Nebula preparation note keep each word inside its paragraph on 320, 360 and
// 390 px phones at 200% text: no word splits, and none runs past the paragraph's content edge
// into the panel padding (WebKit's SF Mono drew "preparation," and "Hummingbird," 5.2px past it).
const NEBULA_WORKSPACE_LIVE = {type: 'nebula-jump-workspace', groupId: 'fleet-1', cycle: 4, edition: 'home', coordinate: '8378',
  ships: [
    {shipId: 'aegis', status: 'reached', canAttempt: false, result: {outcome: 'reached', face: 6, fuelSpent: 6, cycle: 4}},
    {shipId: 'dione', status: 'awaiting', canAttempt: true, fuelCost: 3, revision: 5},
    {shipId: 'refinery-124', status: 'lost', canAttempt: false, result: {outcome: 'lost', face: 1, fuelSpent: 3, cycle: 4}},
    {shipId: 'shepherd', status: 'destroyed', canAttempt: false}]};
// The Nebula preparation note itself, by its role and its heading: the panel can hold other
// notes too, such as the closed-window notice beside a ship's long jump button.
const nebulaPreparationNote = (page) => page.locator(NEBULA_PANEL).getByRole('note', {name: 'Nebula preparation', exact: true});
const NEBULA_SHIP = {name: 'dione-nebula', route: '/ships/dione/roles/dione-captain',
  state: liveSession('dione-captain'), ready: '.ship-console__name',
  live: {session: {currentGroupCandidateReveals: {groupId: 'fleet-1', revision: 3, candidateReveals: [{code: 'O', title: 'Deep Nebula'}]}},
    states: [{match: ['Deep Nebula long jump'], index: 0, value: NEBULA_WORKSPACE_LIVE},
      {match: ['Deep Nebula long jump'], index: 2, value: ''}]}};

// Each word whose last letter ends past the content edge of the block that holds it.
const wordsPastParagraph = (page, within) => page.evaluate((within) => {
  const found = [];
  for (const block of document.querySelectorAll(`${within} p, ${within} li`)) {
    const style = getComputedStyle(block);
    const box = block.getBoundingClientRect();
    const right = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const end = Math.max(...[...range.getClientRects()].map((rect) => rect.right));
        if (end > right + 0.5) found.push(`"${match[0]}" ends at ${end.toFixed(1)}, past its paragraph's content edge at ${right.toFixed(1)}`);
      }
    }
  }
  return found;
}, within);

async function nebulaPanelWordProblems(engine, engineName, sfMonoWidth) {
  const problems = [];
  for (const viewport of [NARROW_PHONE, {width: 360, height: 800}, PHONE]) {
    await withConsolePage(NEBULA_SHIP, viewport, async (page) => {
      await applyLiveState(page, NEBULA_SHIP.live);
      const panel = nebulaPreparationNote(page);
      if (!await panel.waitFor({state: 'visible', timeout: 10_000}).then(() => true, () => false)) {
        problems.push(`${engineName} ${viewport.width}px: the Nebula preparation note is not shown`);
        return;
      }
      await page.locator(NEBULA_PANEL).screenshot({path: `${EVIDENCE}/nebula-panel-words-${engineName}-${viewport.width}-root32.png`});
      const split = unhyphenatedSplits(await measureWordBreaks(page, 'p, li, span', NEBULA_PANEL));
      problems.push(...[...split.map(shownSplit), ...await wordsPastParagraph(page, NEBULA_PANEL)]
        .map((problem) => `${engineName} ${viewport.width}px: ${problem}`));
    }, {rootFontSize: '32px', engine, sfMonoWidth});
  }
  return problems;
}

test('on 320, 360 and 390 px phones with 200% text and Safari\'s SF Mono width, the Deep Nebula panel\'s words stay whole and inside their paragraphs in the ship console (#617)', async () => {
  const problems = await nebulaPanelWordProblems(browser, 'chromium', true);
  assert.deepEqual(problems, [], problems.join('\n'));
});

webkitTest('in WebKit on 320, 360 and 390 px phones with 200% text, the Deep Nebula panel\'s words stay whole and inside their paragraphs in the ship console (#617)',
  async () => {
    const problems = await nebulaPanelWordProblems(webkitBrowser, 'webkit', false);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

// #617, 0.5.93 typography review mn2: the loss and escape screens' readouts are CIC readouts:
// amber labels and cyan values, with no browser-default indent, and values no larger than the
// explanatory paragraph above them, at default and 200% text.
const readoutStyleProblems = (page) => page.evaluate(() => {
  const token = (name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  };
  const [amber, cyan] = [token('--cic-amber'), token('--cic-cyan')];
  const lede = parseFloat(getComputedStyle(document.querySelector('.escape-state .role-select__lede')).fontSize);
  const problems = [];
  const list = document.querySelector('dl.session-mode__readouts');
  if (!list) return ['no readouts are shown'];
  for (const term of list.querySelectorAll('dt')) {
    const style = getComputedStyle(term);
    if (style.color !== amber) problems.push(`label "${term.textContent}" is ${style.color}, not amber ${amber}`);
  }
  for (const value of list.querySelectorAll('dd')) {
    const style = getComputedStyle(value);
    if (style.color !== cyan) problems.push(`value "${value.textContent}" is ${style.color}, not cyan ${cyan}`);
    if (parseFloat(style.marginLeft) > 0) problems.push(`value "${value.textContent}" is indented ${style.marginLeft}`);
    if (parseFloat(style.fontSize) > lede + 0.05) {
      problems.push(`value "${value.textContent}" is ${style.fontSize}, larger than the ${lede}px paragraph above it`);
    }
  }
  return problems;
});

test('on the Deep Nebula loss screen and the escape screen, readouts have amber labels and cyan values no larger than the paragraph above them (#617)', async () => {
  const problems = [];
  const escape = ESCAPE_PAGES.find(({name}) => name === 'nebula-lost-escape');
  for (const scene of [NEBULA_LOSS, escape]) {
    for (const viewport of [NARROW_PHONE, PHONE, DESKTOP]) {
      for (const rootFontSize of ['16px', '32px']) {
        await withConsolePage(scene, viewport, async (page) => {
          await page.locator('dl.session-mode__readouts').screenshot({path: `${EVIDENCE}/loss-readouts-${scene.name}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...(await readoutStyleProblems(page))
            .map((problem) => `${scene.name} ${viewport.width}px ${rootFontSize}: ${problem}`));
        }, {rootFontSize});
      }
    }
  }
  assert.deepEqual([...new Set(problems)], [], [...new Set(problems)].join('\n'));
});

// #617, 0.5.93 typography review nit: the Deep Nebula panel's prose reads at 1.4 to 1.7 line
// spacing, as comparable prose does (the loss lede 1.7, the debrief 1.4), not the face's normal ~1.16.
test('the Deep Nebula panel\'s rules, note and result lines are spaced at least 1.4 lines in the ship console (#617)', async () => {
  const problems = [];
  for (const rootFontSize of ['16px', '32px']) {
    await withConsolePage(NEBULA_SHIP, PHONE, async (page) => {
      await applyLiveState(page, NEBULA_SHIP.live);
      await nebulaPreparationNote(page).waitFor({state: 'visible', timeout: 10_000});
      problems.push(...(await page.evaluate((panel) => [...document.querySelectorAll(
        `${panel} p:not(.ship-resources__eyebrow), ${panel} li > span`)].flatMap((element) => {
        const style = getComputedStyle(element);
        const spacing = style.lineHeight === 'normal' ? null : parseFloat(style.lineHeight) / parseFloat(style.fontSize);
        return spacing !== null && spacing >= 1.4 - 0.005 ? [] : [`"${element.textContent.trim().slice(0, 32)}" line-height ${style.lineHeight}`];
      }), NEBULA_PANEL)).map((problem) => `${rootFontSize}: ${problem}`));
    }, {rootFontSize});
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// 0.5.95 polish (#617), from the batch D typography review. mn1: on phones at 200% text, the
// Wolf ship cards and locked dice under the ship console's Wolf attack status keep whole words
// (STRIKECARRIER and BATTLESTATION split at 390), as the results list above them does.
const polishEffect = (amount) => amount === 0 ? {canBeDamaged: true, ifDestroyed: {kind: 'no-effect'}}
  : {canBeDamaged: true, ifDestroyed: {kind: 'target-damage', amount}};
const POLISH_SHORT_EFFECT = {'wolf-fighter-wing': polishEffect(1), 'wolf-assault-transport': polishEffect(0),
  'wolf-cruiser': polishEffect(2), 'wolf-strikecarrier': polishEffect(2),
  'wolf-battlestation': {canBeDamaged: false, ifDestroyed: {kind: 'cannot-take-damage'}}};
const POLISH_CONTACTS = [
  {contactId: 'contact-1', wolfShipId: 'wolf-fighter-wing', targetShipId: 'aegis', damageCapacity: 1, damageLeft: 1, destroyed: false},
  {contactId: 'contact-2', wolfShipId: 'wolf-cruiser', targetShipId: 'refinery-124', damageCapacity: 3, damageLeft: 2, destroyed: false},
  {contactId: 'contact-3', wolfShipId: 'wolf-strikecarrier', targetShipId: 'shepherd', damageCapacity: 5, damageLeft: 5, destroyed: false},
  {contactId: 'contact-4', wolfShipId: 'wolf-assault-transport', targetShipId: 'quellon', damageCapacity: 2, damageLeft: 0, destroyed: true},
  {contactId: 'contact-5', wolfShipId: 'wolf-battlestation', targetShipId: 'dione', damageCapacity: 6, damageLeft: 6, destroyed: false},
].map((contact) => ({...contact, rangeEffect: POLISH_SHORT_EFFECT[contact.wolfShipId]}));
const POLISH_LOCKED_DICE = [
  {range: 'long', dice: [{actionId: 'gorgoneion-missile-array-long', sourceId: 'gorgoneion-missile-array', faces: [6, 2, 3], hits: 1, damagePerHit: 1}]},
  {range: 'medium', dice: [
    {actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers', faces: [6, 2, 5, 1, 4], hits: 2, damagePerHit: 1},
    {actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers', faces: [3, 4], hits: 1, damagePerHit: 1}]},
  {range: 'short', dice: [
    {actionId: 'aegis-alpha-wing-short-0', sourceId: 'aegis-alpha-wing', faces: [2], hits: 0, damagePerHit: 1},
    {actionId: 'aegis-point-defence-lasers-short', sourceId: 'aegis-point-defence-lasers', faces: [1, 3], hits: 1, damagePerHit: 1}]},
];
const ATTACK_CARDS_SHIP = {...ATTACK_RESULT_SHIP, name: 'attack-cards', live: {states: [{match: ['aegisWithOtherPart', 'activeVesselIds'],
  index: 0, value: {...attackMemberView, currentStep: 'short-range', range: 'short', revision: 16,
    contacts: POLISH_CONTACTS, lockedDice: POLISH_LOCKED_DICE}}]}};

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones with 200% text, the Wolf ship cards and locked dice keep whole words (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        await withConsolePage(ATTACK_CARDS_SHIP, viewport, async (page) => {
          await applyLiveState(page, ATTACK_CARDS_SHIP.live);
          const cards = page.locator('ul[aria-label="Wolf contacts"]');
          if (await cards.count() === 0) { problems.push(`${viewport.width}px: no Wolf ship cards are shown`); return; }
          await cards.first().scrollIntoViewIfNeeded();
          await page.locator('section[aria-label="Wolf attack status"]').screenshot({path: `${EVIDENCE}/attack-cards-${engineName}-${viewport.width}-root32.png`});
          const split = unhyphenatedSplits(await measureWordBreaks(page, 'li, li *', '.wolf-contact-board'));
          problems.push(...split.map((entry) => `${viewport.width}px: ${shownSplit(entry)}`));
        }, {rootFontSize: '32px', engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// mn2: on the facilitator's starmap, each fleet part's pursuit receipt and read-only group notes
// keep whole words on phones (FEATHERSTONEHAUGH split at 320 even at default text). The notes
// read is a callable, so the starmap module receives the reply the callable would give.
const POLISH_SPLIT_GROUPS = {aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2', quellon: 'fleet-2', 'refinery-124': 'fleet-2'};
const GM_STARMAP_PARTS = gmState('gm-starmap-parts', ['.gm-starmap__group-grid'], {navigation: {shipFleetGroupIds: POLISH_SPLIT_GROUPS,
  shipGalacticCoordinates: {aegis: '0412', dione: '0412', shepherd: '1107', quellon: '1107', 'refinery-124': '1107'},
  pursuitGroups: {'fleet-1': 6, 'fleet-2': 9},
  pursuitPartReceipts: {'fleet-1': {cause: 'jump', scoreBefore: 8, scoreAfter: 6, distanceBefore: 1, distanceAfter: 3, cycleRise: 0},
    'fleet-2': {cause: 'cycle', scoreBefore: 7, scoreAfter: 9, distanceBefore: 2, distanceAfter: 2, cycleRise: 2}}}});
const STARMAP_PART_NOTES = `(() => { const live = window.__liveState; const state = live.store()();
  const groups = [...document.querySelectorAll('.gm-starmap__group')].map((node) => node.dataset.fleetGroupId);
  const key = state.session.id + '/' + state.gmInstance?.id + '/' + state.session.fleetPartitionRevision + '/' + groups.join(',') + '/true';
  const parts = [{groupId: 'fleet-1', shipIds: ['aegis', 'dione'], messages: [{id: 'n1', actorUid: 'p-admiral',
      text: 'AEGIS holds at the jump point until the Dione finishes refuelling; Featherstonehaugh has the helm.',
      sentAt: '2026-01-01T00:05:00.000Z'}]},
    {groupId: 'fleet-2', shipIds: ['shepherd', 'quellon', 'refinery-124'], messages: []}];
  for (const fiber of live.fibers()) { if (typeof fiber.type !== 'function') continue;
    const hooks = live.stateHooks(fiber);
    const at = hooks.findIndex((hook) => String(hook.queue.lastRenderedState).startsWith('Select a plotted ship'));
    if (at < 0) continue;
    hooks[at + 1].queue.dispatch({key, parts}); hooks[at + 2].queue.dispatch(''); return true; }
  return false; })()`;

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones, the facilitator's starmap part receipts and group notes keep whole words at default and 200% text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [PHONE, '32px']]) {
        await withConsolePage(GM_STARMAP_PARTS, viewport, async (page) => {
          await applyLiveState(page, GM_STARMAP_PARTS.live);
          await page.locator('.gm-starmap__group').first().waitFor({state: 'visible', timeout: 10_000});
          assert.ok(await page.evaluate(STARMAP_PART_NOTES), 'the starmap module took the group notes reply');
          const notes = page.locator('.gm-starmap__group-notes p');
          await notes.first().waitFor({state: 'visible', timeout: 10_000});
          await notes.first().scrollIntoViewIfNeeded();
          await page.locator('.gm-starmap__group-grid').screenshot({path: `${EVIDENCE}/starmap-parts-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const split = unhyphenatedSplits(await measureWordBreaks(page,
            '.gm-starmap__group-receipt, .gm-starmap__group-notes p, .gm-starmap__group-notes small', '.gm-starmap__group-grid'));
          problems.push(...split.map((entry) => `${viewport.width}px ${rootFontSize}: ${shownSplit(entry)}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// mn3: the facilitator's pursuit emergency window marks the destinations an emergency jump
// would leave at pursuit 10 in red text that reads at least 4.5:1 on its panel (it was 4.40:1).
const POLISH_DESTINATIONS = [
  {coordinate: '0113', pursuitValue: 7}, {coordinate: '0214', pursuitValue: 7}, {coordinate: '0412', pursuitValue: 7},
  {coordinate: '1107', pursuitValue: 8}, {coordinate: '2104', pursuitValue: 8}, {coordinate: '3311', pursuitValue: 9},
  {coordinate: '0000', pursuitValue: 10},
];
const GM_EMERGENCY_WINDOW = gmState('gm-emergency', ['section[aria-label="Pursuit emergency decision"]'], {navigation: {
  pursuitGroups: {'fleet-1': 10},
  pursuitEmergencyWindowAuthority: {type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3,
    openedAt: STAMP, navigationRevision: 4, groupIds: ['fleet-1']},
  pursuitEmergencyDestinations: {dione: POLISH_DESTINATIONS, 'refinery-124': POLISH_DESTINATIONS.slice(2),
    shepherd: POLISH_DESTINATIONS.slice(1, 5)},
  shipJumpStates: {shepherd: {emergencyJumpUsed: true}}}});

// The lowest contrast of each matching label's colour against what is painted under it, read
// with the label's own text hidden.
async function labelContrasts(page, selector) {
  const labels = await page.evaluate((selector) => [...document.querySelectorAll(selector)]
    .filter((label) => label.getBoundingClientRect().width > 2)
    .map((label, index) => {
      label.dataset.contrastProbe = String(index);
      const box = label.getBoundingClientRect();
      return {index, text: label.textContent.trim(), color: getComputedStyle(label).color,
        clip: {x: box.left + scrollX, y: box.top + scrollY, width: Math.max(1, box.width), height: Math.max(1, box.height)}};
    }), selector);
  const results = [];
  for (const label of labels) {
    const ink = parseColour(label.color);
    await page.evaluate((index) => { document.querySelector(`[data-contrast-probe="${index}"]`).style.color = 'transparent'; }, label.index);
    const pixels = decodePng(await page.screenshot({clip: label.clip, fullPage: true}));
    await page.evaluate((index) => { document.querySelector(`[data-contrast-probe="${index}"]`).style.color = ''; }, label.index);
    results.push({text: label.text, color: label.color, lowest: Math.min(...pixels.map((pixel) => pixelContrast(ink, pixel)))});
  }
  return results;
}

test('the facilitator\'s pursuit emergency window shows its pursuit 10 destinations in red text that reads at least 4.5:1 (#617)', async () => {
  const problems = [];
  const pursuitRatios = [];
  let checked = 0;
  for (const rootFontSize of ['16px', '32px']) {
    await withConsolePage(GM_EMERGENCY_WINDOW, PHONE, async (page) => {
      await applyLiveState(page, GM_EMERGENCY_WINDOW.live);
      const window = page.locator('section[aria-label="Pursuit emergency decision"]');
      await window.waitFor({state: 'visible', timeout: 10_000});
      await window.screenshot({path: `${EVIDENCE}/gm-emergency-window-390-root${parseInt(rootFontSize, 10)}.png`});
      for (const label of await labelContrasts(page, '.emergency-destinations__row[data-at-limit="true"] dt')) {
        checked += 1;
        pursuitRatios.push(label.lowest);
        if (label.lowest < MIN_TEXT_CONTRAST) problems.push(`${rootFontSize}: "${label.text}" in ${label.color} reaches ${label.lowest.toFixed(2)}:1`);
      }
    }, {rootFontSize});
  }
  recordLowest('facilitator pursuit 10 red labels', pursuitRatios);
  assert.ok(checked > 0, 'the window shows a pursuit 10 label');
  assert.deepEqual(problems, [], problems.join('\n'));
});

// n3: the facilitator's emergency window and the Jump Drive list the same destinations in one
// colour scheme: amber pursuit labels, cyan coordinates, and the pursuit 10 label in red in both.
const DIONE_EMERGENCY_DESTINATIONS = {...DIONE_EMERGENCY, name: 'dione-emergency-destinations',
  live: {session: {...DIONE_EMERGENCY.live.session,
    playerDiscovery: {...EMERGENCY_DISCOVERY, emergencyJumpDestinations: POLISH_DESTINATIONS}}}};

async function destinationColours(page, within) {
  return page.evaluate((within) => {
    const token = (name) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const list = document.querySelector(`${within} .emergency-destinations`);
    if (!list) return null;
    const colour = (selector) => { const element = list.querySelector(selector); return element && getComputedStyle(element).color; };
    return {amber: token('--cic-amber'), cyan: token('--cic-cyan'),
      label: colour('.emergency-destinations__row[data-at-limit="false"] dt'),
      value: colour('.emergency-destinations__row[data-at-limit="false"] dd'),
      limitLabel: colour('.emergency-destinations__row[data-at-limit="true"] dt'),
      limitValue: colour('.emergency-destinations__row[data-at-limit="true"] dd')};
  }, within);
}

test('the facilitator\'s emergency window and the Jump Drive list emergency destinations in one colour scheme, pursuit 10 in red in both (#617)', async () => {
  let gm;
  let ship;
  await withConsolePage(GM_EMERGENCY_WINDOW, PHONE, async (page) => {
    await applyLiveState(page, GM_EMERGENCY_WINDOW.live);
    await page.locator('section[aria-label="Pursuit emergency decision"] .emergency-destinations').first().waitFor({state: 'visible', timeout: 10_000});
    gm = await destinationColours(page, 'section[aria-label="Pursuit emergency decision"]');
  }, {rootFontSize: '16px'});
  await withConsolePage(DIONE_EMERGENCY_DESTINATIONS, PHONE, async (page) => {
    await applyLiveState(page, DIONE_EMERGENCY_DESTINATIONS.live);
    const list = page.locator('.jump-drive .emergency-destinations');
    await list.first().waitFor({state: 'visible', timeout: 10_000});
    await list.first().scrollIntoViewIfNeeded();
    await page.locator('.jump-drive__emergency-pursuit').screenshot({path: `${EVIDENCE}/jump-drive-destinations-390-root16.png`});
    ship = await destinationColours(page, '.jump-drive');
  }, {rootFontSize: '16px'});
  const problems = [];
  for (const [where, colours] of [['emergency window', gm], ['Jump Drive', ship]]) {
    if (!colours) { problems.push(`the ${where} shows no destination list`); continue; }
    if (colours.label !== colours.amber) problems.push(`${where}: pursuit labels are ${colours.label}, not amber ${colours.amber}`);
    if (colours.value !== colours.cyan || colours.limitValue !== colours.cyan) {
      problems.push(`${where}: coordinates are ${colours.value} and ${colours.limitValue}, not cyan ${colours.cyan}`);
    }
    if (!colours.limitLabel || colours.limitLabel === colours.label) problems.push(`${where}: the pursuit 10 label is not marked (${colours.limitLabel})`);
  }
  if (gm && ship && gm.limitLabel !== ship.limitLabel) problems.push(`the pursuit 10 label is ${gm.limitLabel} in the window and ${ship.limitLabel} on the Jump Drive`);
  assert.deepEqual(problems, [], problems.join('\n'));
});

// n1: on a 320 px phone at 200% text, the Jump Drive's help lines, the ordinary-jump refusal and
// the emergency-jump line among them, keep whole words (FACILITATOR split there).
for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on a 320 px phone with 200% text, the Jump Drive help lines keep whole words while an emergency jump is offered (#617)`,
    async () => {
      const problems = [];
      await withConsolePage(DIONE_EMERGENCY_DESTINATIONS, NARROW_PHONE, async (page) => {
        await applyLiveState(page, DIONE_EMERGENCY_DESTINATIONS.live);
        const refused = page.locator('p[aria-label="Ordinary jump refused"]');
        if (await refused.count() === 0) problems.push('the ordinary-jump refusal is not shown');
        else {
          await refused.first().scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/jump-drive-help-${engineName}-320-root32.png`});
        }
        const split = unhyphenatedSplits(await measureWordBreaks(page, '.jump-drive__blind-help, .jump-drive__blind-help *', '.jump-drive'));
        problems.push(...split.map(shownSplit));
      }, {rootFontSize: '32px', engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// n2: on 320 and 360 px phones at 200% text, the crew's facilitator ruling note keeps
// "Facilitator:" whole with its colon at Safari's SF Mono width (WebKit put the colon on the next line).
for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on 320 and 360 px phones with 200% text, the ship console's ruling note keeps whole words (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, {width: 360, height: 740}]) {
        await withConsolePage(SHIP_RULING_NOTE, viewport, async (page) => {
          const note = page.locator('.ship-counter-ruling').first();
          await note.scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/ruling-note-${engineName}-${viewport.width}-root32.png`});
          const split = unhyphenatedSplits(await measureWordBreaks(page, '.ship-counter-ruling, .ship-counter-ruling *', 'main'));
          problems.push(...split.map((entry) => `${viewport.width}px: ${shownSplit(entry)}`));
        }, {rootFontSize: '32px', engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// n4: on phones at 200% text, the facilitator's crew-note hint and crew-reads lines are no
// larger than the note's own label (the hint grew to 28px under a 16px label at 320).
test('on 320 and 390 px phones with 200% text, the facilitator\'s crew-note hint is no larger than its label (#617)', async () => {
  const problems = [];
  for (const viewport of [NARROW_PHONE, PHONE]) {
    await withConsolePage(GM_CREW_NOTE, viewport, async (page) => {
      const note = page.locator('.gm-fleet-resource-ship__note').first();
      await note.scrollIntoViewIfNeeded();
      await note.screenshot({path: `${EVIDENCE}/gm-crew-note-${viewport.width}-root32.png`});
      problems.push(...(await page.evaluate(() => [...document.querySelectorAll('.gm-fleet-resource-ship__note')].flatMap((block) => {
        const label = parseFloat(getComputedStyle(block.querySelector('label')).fontSize);
        return [...block.querySelectorAll('p')].map((line) => ({text: line.textContent.trim().slice(0, 32),
          size: parseFloat(getComputedStyle(line).fontSize), label}))
          .filter(({size}) => size > label + 0.05)
          .map(({text, size}) => `"${text}" is ${size}px under a ${label}px label`);
      }))).map((problem) => `${viewport.width}px: ${problem}`));
    }, {rootFontSize: '32px'});
  }
  assert.deepEqual([...new Set(problems)], [], [...new Set(problems)].join('\n'));
});

// n5: the crew's escape-record repair line and the facilitator's armed Repair button each sit
// apart from the element above them (both ran flush against it).
const ESCAPE_REPAIRED = (() => {
  const escape = ESCAPE_PAGES.find(({name}) => name === 'nebula-lost-escape');
  const state = structuredClone(escape.state);
  state.me.escapeRepair = {cycle: 3, outcome: 'restored', shipId: 'aegis', replaced: 'unreadable', actorUid: 'gm', recordedAt: STAMP};
  return {...escape, name: 'escape-repaired', state};
})();
const GM_REPAIR_ARMED = gmState('gm-repair', ['section[aria-label="Facilitator replacement roles"]'], {live: {feed: {
  wolfAttackState: null, allPlayers: [...LONG_NAME_PLAYERS, {uid: 'p-broken', sessionId: 'console-text',
    displayName: 'Anastasiya Kuznetsova-Lindqvist', role: 'player', seatId: null, assignedRoleId: null,
    activeConsoleRoleId: null, joinedAt: STAMP, fleetGroupId: 'fleet-1', connected: true, escapeStateMalformed: true}]}}});
const gapAbove = (locator) => locator.evaluate((element) => {
  const previous = element.previousElementSibling;
  return previous ? element.getBoundingClientRect().top - previous.getBoundingClientRect().bottom : null;
});

test('the escape-record repair line and the armed Repair button sit apart from the text above them (#617)', async () => {
  const problems = [];
  for (const viewport of [NARROW_PHONE, DESKTOP]) {
    for (const rootFontSize of ['16px', '32px']) {
      const at = `${viewport.width}px ${rootFontSize}`;
      await withConsolePage(ESCAPE_REPAIRED, viewport, async (page) => {
        const line = page.locator('p[aria-label="Escape record repair"]');
        if (await line.count() === 0) { problems.push(`${at}: the escape repair line is not shown`); return; }
        await line.scrollIntoViewIfNeeded();
        await page.screenshot({path: `${EVIDENCE}/escape-repair-line-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
        const gap = await gapAbove(line);
        if (gap === null || gap < 6) problems.push(`${at}: the escape repair line sits ${gap}px under the text above it`);
      }, {rootFontSize});
      await withConsolePage(GM_REPAIR_ARMED, viewport, async (page) => {
        await applyLiveState(page, GM_REPAIR_ARMED.live);
        await page.locator('#replacement-target').selectOption('p-broken');
        await page.getByRole('button', {name: 'Repair escape record'}).click();
        const armed = page.getByRole('button', {name: /ARE YOU SURE/});
        await armed.waitFor({state: 'visible', timeout: 10_000});
        await page.locator('.gm-escape-repair').screenshot({path: `${EVIDENCE}/gm-repair-armed-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
        const gap = await gapAbove(armed);
        if (gap === null || gap < 6) problems.push(`${at}: the armed Repair button sits ${gap}px under the hint above it`);
      }, {rootFontSize});
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// mn4: two stacked notices never cover the header's status readouts or the Settings button while
// the screen has room below the header (at 200% text on a 390x844 phone they covered both).
// The #550 check and the two-notice case above keep both notices in view and the chooser clear.
test('with two stacked notices, the header\'s status readouts and Settings button stay uncovered at default and 200% text (#617)', async () => {
  const problems = [];
  const report = [];
  for (const viewport of [{width: 320, height: 740}, PHONE, {width: 844, height: 390}, DESKTOP]) {
    for (const rootFontSize of ['16px', '32px']) {
      const at = `${viewport.width}x${viewport.height} ${rootFontSize}`;
      await withConsolePage(STATION_LOSS_WITH_AIRSPACE, viewport, async (page) => {
        await applyLiveState(page, STATION_LOSS_WITH_AIRSPACE.live);
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({path: `${EVIDENCE}/two-notices-header-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        const view = await page.evaluate(() => {
          const header = document.querySelector('.app-header');
          const region = document.querySelector('.cic-notice-region');
          const targets = [...header.querySelectorAll('.settings-button, .player-rank, .indicator, .session-readouts > *')]
            .filter((element) => element.getBoundingClientRect().width > 2);
          const covered = targets.filter((element) => {
            const box = element.getBoundingClientRect();
            if (box.bottom <= 0 || box.top >= innerHeight) return false;
            const y = Math.min(box.top + box.height / 2, innerHeight - 1);
            return [box.left + 2, box.left + box.width / 2, box.right - 2]
              .some((x) => region.contains(document.elementFromPoint(x, y)));
          }).map((element) => `${element.className || element.tagName} "${(element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 24)}"`);
          return {header: Math.round(header.getBoundingClientRect().bottom), region: Math.round(region.getBoundingClientRect().top),
            notices: region.children.length, targets: targets.length, covered};
        });
        report.push(`${at}: header ends ${view.header}px, notices start ${view.region}px`);
        if (view.notices !== 2) problems.push(`${at}: ${view.notices} notices are shown`);
        if (view.targets === 0) problems.push(`${at}: the header shows no Settings button or readouts`);
        if (view.covered.length > 0) problems.push(`${at}: the notices cover ${view.covered.join(', ')}`);
      }, {rootFontSize});
    }
  }
  console.log(report.join('\n'));
  assert.deepEqual(problems, [], problems.join('\n'));
});

// #666 n9, n10, n11 and N11 (typography review and risk review 10): the held briefing's GM access
// sign-in matches the Settings sign-in. Its label is the amber uppercase CIC label; the field has
// inner padding, a square amber focus outline and a border of at least 3:1 against its panel; the
// notice and refusal prose are not set tight; and a refusal sits apart from the Authorize button.
// Settings' field gets the same border and focus outline. Offline, the sign-in refuses at once.
const HELD_PLAYER = (() => {
  const state = preparedSession('admiral');
  const pausedAt = '2026-01-01T00:05:00.000Z';
  Object.assign(state.session, {
    turnStartAnnouncement: {turn: 3, survivorPopulation: 242500},
    turnPhase: {turn: 3, teamPhaseEndsAt: STAMP, openAirspaceEndsAt: STAMP,
      airspace: {state: 'restricted', tickerActive: true, pressAccess: false},
      timerPause: {reason: 'turn-interstitial', window: 'restricted', remainingMs: 300000, pausedAt}},
  });
  return {name: 'held-player', route: '/console', state, ready: '.turn-interstitial-notice'};
})();
const SETTINGS_PLAYER = {name: 'settings-player', route: '/console', state: preparedSession('admiral'),
  ready: '.app-header'};

// The sign-in form's computed colours as the engine reports them; signInFacts reads them with the
// shared parser (#686).
const SIGN_IN_FACTS = `(() => {
  const amber = getComputedStyle(document.documentElement).getPropertyValue('--cic-amber').trim();
  return (formSelector) => {
    const form = document.querySelector(formSelector);
    const label = form.querySelector('label');
    const input = form.querySelector('input');
    const style = getComputedStyle(input);
    return {
      amber,
      label: {colour: getComputedStyle(label).color, transform: getComputedStyle(label).textTransform},
      padding: parseFloat(style.paddingLeft),
      border: style.borderTopColor,
      radius: style.borderTopLeftRadius,
    };
  };
})()`;
// The panel behind a field's border, read from the screenshot pixels in a two-pixel ring just
// outside the field with every glyph, and the field's focus outline and shadow, hidden: the hold
// and Settings panels are .cic-frame panels, whose gradient and corner brackets a walk of
// background colours cannot read (#686 review N10). Gives the ring pixel the border contrasts
// least with. The field is first centred in the window and in every panel that scrolls it, so the
// whole ring is painted; a field still cut off by the screen or a clipping panel (overflow, a clip
// path, a mask or paint containment) fails, and the scroll positions are put back afterwards (round 5,
// C1 C2; #686).
async function panelBesideField(page, fieldSelector, border) {
  await page.evaluate(CONTRAST_SAMPLER_SOURCE);
  const cut = await page.evaluate(async (selector) => {
    const field = document.querySelector(selector);
    const ancestors = [];
    for (let node = field.parentElement; node; node = node.parentElement) ancestors.push(node);
    globalThis.__ringScroll = {x: scrollX, y: scrollY, nodes: ancestors.map((node) => [node, node.scrollLeft, node.scrollTop])};
    field.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    // The ring is two pixels outside the field: it must lie inside the screen and every clipping box.
    const rect = field.getBoundingClientRect();
    const ring = {left: rect.left - 2, top: rect.top - 2, right: rect.right + 2, bottom: rect.bottom + 2};
    const boxes = [{left: 0, top: 0, right: innerWidth, bottom: innerHeight, name: 'the screen'}];
    for (const node of ancestors) {
      if (node === document.body || node === document.documentElement) continue;
      const style = getComputedStyle(node);
      const name = node.tagName.toLowerCase() + [...node.classList].slice(0, 1).map((name) => `.${name}`).join('');
      // A clip path or a mask cuts what lies outside the ancestor's border box, or more (#686 handback follow-up 1).
      const masks = [style.maskImage, style.webkitMaskImage].some((mask) => mask && mask !== 'none');
      if ((style.clipPath && style.clipPath !== 'none') || masks) {
        const outer = node.getBoundingClientRect();
        boxes.push({left: outer.left, top: outer.top, right: outer.right, bottom: outer.bottom, name});
      }
      // Paint containment clips as overflow does, at the padding box.
      const paints = /\b(paint|content|strict)\b/.test(style.contain);
      if (style.overflowX === 'visible' && style.overflowY === 'visible' && !paints) continue;
      const outer = node.getBoundingClientRect();
      const left = outer.left + node.clientLeft;
      const top = outer.top + node.clientTop;
      boxes.push({left, top, right: left + node.clientWidth, bottom: top + node.clientHeight, name});
    }
    return boxes.filter((box) => ring.left < box.left || ring.top < box.top || ring.right > box.right || ring.bottom > box.bottom)
      .map((box) => box.name);
  }, fieldSelector);
  const restore = () => page.evaluate(() => {
    const saved = globalThis.__ringScroll;
    for (const [node, left, top] of saved.nodes) node.scrollTo({left, top, behavior: 'instant'});
    window.scrollTo({left: saved.x, top: saved.y, behavior: 'instant'});
    delete globalThis.__ringScroll;
  });
  if (cut.length) {
    await restore();
    assert.fail(`the ring beside ${fieldSelector} is cut off by ${cut.join(', ')}, so its panel cannot be read`);
  }
  const box = await page.evaluate((selector) => {
    globalThis.renderContrastPixels.hide();
    const style = document.createElement('style');
    style.dataset.renderContrast = '';
    style.textContent = `${selector} { outline-color: transparent !important; box-shadow: none !important; }`;
    document.head.append(style);
    const field = document.querySelector(selector);
    const rect = field.getBoundingClientRect();
    const computed = getComputedStyle(field);
    // Which rule wins over the field's own :focus-visible outline, as the engine resolves it (round 5).
    return {left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight,
      outline: computed.outlineColor, shadow: computed.boxShadow};
  }, fieldSelector);
  assert.deepEqual([parseColour(box.outline).alpha, box.shadow], [0, 'none'],
    `the ring reading beside ${fieldSelector} still shows the field's outline or shadow`);
  let lowest = null;
  try {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const x = Math.max(0, Math.floor(box.left) - 3);
    const y = Math.max(0, Math.floor(box.top) - 3);
    const clip = {x, y, width: Math.min(box.width, Math.ceil(box.right) + 3) - x, height: Math.min(box.height, Math.ceil(box.bottom) + 3) - y};
    const image = decodeScreenshot(await page.screenshot({clip, scale: 'css', caret: 'hide'}));
    // Whole pixels one and two pixels outside the field's border box.
    const [left, top, right, bottom] = [Math.floor(box.left), Math.floor(box.top), Math.ceil(box.right), Math.ceil(box.bottom)];
    for (let row = 0; row < image.height; row += 1) {
      for (let column = 0; column < image.width; column += 1) {
        const [px, py] = [clip.x + column, clip.y + row];
        const outside = px < left || px >= right || py < top || py >= bottom;
        const near = px >= left - 2 && px < right + 2 && py >= top - 2 && py < bottom + 2;
        if (!outside || !near) continue;
        const ground = image.pixel(column, row);
        const ratio = contrastRatio(border, ground);
        if (!lowest || ratio < lowest.ratio) lowest = {ratio, ground, x: px, y: py};
      }
    }
  } finally {
    await page.evaluate(() => globalThis.renderContrastPixels.show());
    await restore();
  }
  assert.ok(lowest, `no panel pixels beside ${fieldSelector} are on screen`);
  return lowest;
}
const signInFacts = async (page, formSelector) => {
  const facts = await page.evaluate(`${SIGN_IN_FACTS}('${formSelector}')`);
  const border = parseColour(facts.border);
  return {...facts, amber: parseColour(facts.amber), label: {...facts.label, colour: parseColour(facts.label.colour)},
    border, ring: await panelBesideField(page, `${formSelector} input`, border)};
};
// Which ring pixel the border contrasts least with, and its colour (round 5: record the reading).
const ringPixel = ({ring}) => `ring pixel (${ring.x}, ${ring.y}) ${['r', 'g', 'b'].map((channel) => Math.round(ring.ground[channel])).join(',')}`;
const sameColour = (one, two) => one && two && ['r', 'g', 'b'].every((channel) => Math.abs(one[channel] - two[channel]) < 2);

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the held GM access sign-in matches the Settings sign-in (#666)`, async () => {
    const engine = engineName === 'chromium' ? browser : webkitBrowser;
    const problems = [];
    const report = [];
    for (const [viewport, rootFontSize] of [[PHONE, '16px'], [{width: 320, height: 740}, '32px'], [DESKTOP, '16px']]) {
      const at = `${viewport.width}x${viewport.height} ${rootFontSize}`;
      await withConsolePage(HELD_PLAYER, viewport, async (page) => {
        const hold = page.getByRole('region', {name: 'Cycle briefing hold', exact: true});
        await hold.getByRole('button', {name: 'Facilitator GM access', exact: true}).click();
        const password = hold.getByLabel('GM access password', {exact: true});
        await password.fill('gate-placeholder');
        await password.press('Enter');
        const refusal = hold.getByRole('alert');
        await refusal.waitFor({state: 'visible', timeout: 10_000});
        await password.focus();
        await page.screenshot({path: `${EVIDENCE}/held-gm-access-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        const facts = await signInFacts(page, '.turn-interstitial-gm-access form');
        const focus = await password.evaluate((input) => {
          const style = getComputedStyle(input);
          return {visible: input.matches(':focus-visible'), style: style.outlineStyle, width: parseFloat(style.outlineWidth),
            colour: style.outlineColor};
        });
        const prose = await page.evaluate(() => [...document.querySelectorAll('.turn-interstitial-notice p')]
          .filter((line) => line.textContent.trim())
          .map((line) => { const style = getComputedStyle(line);
            // `normal` is about 1.17 in Menlo and SF Mono (typography review n11).
            return {text: line.textContent.trim().slice(0, 24), lineHeight: style.lineHeight,
              ratio: style.lineHeight === 'normal' ? 1.17 : parseFloat(style.lineHeight) / parseFloat(style.fontSize)}; }));
        const gap = await page.evaluate(() => {
          const button = document.querySelector('.turn-interstitial-gm-access form button').getBoundingClientRect();
          return document.querySelector('.turn-interstitial-gm-access [role="alert"]').getBoundingClientRect().top - button.bottom;
        });
        if (!sameColour(facts.label.colour, facts.amber) || facts.label.transform !== 'uppercase') {
          problems.push(`${at}: hold label is ${JSON.stringify(facts.label)}, not the amber uppercase CIC label`);
        }
        if (facts.padding < 8) problems.push(`${at}: hold field has ${facts.padding}px inner padding`);
        if (facts.radius !== '0px') problems.push(`${at}: hold field corner radius is ${facts.radius}`);
        const border = contrastRatio(facts.border, facts.ring.ground);
        report.push(`${at}: hold field border ${border.toFixed(2)}:1, ${ringPixel(facts)}`);
        if (border < 3) problems.push(`${at}: hold field border is ${border.toFixed(2)}:1 against its panel, ${ringPixel(facts)}`);
        if (!focus.visible || focus.style !== 'solid' || focus.width < 2 ||
            !sameColour(parseColour(focus.colour), facts.amber)) {
          problems.push(`${at}: hold field focus outline is ${JSON.stringify(focus)}`);
        }
        if (prose.length < 2) problems.push(`${at}: the hold shows ${prose.length} prose lines, not the notice and the refusal`);
        for (const line of prose) if (line.ratio < 1.35) problems.push(`${at}: "${line.text}" line-height is ${line.lineHeight} (${line.ratio.toFixed(2)})`);
        if (gap < 6) problems.push(`${at}: the refusal sits ${gap.toFixed(1)}px below the Authorize button`);
      }, {rootFontSize, engine});
      await withConsolePage(SETTINGS_PLAYER, viewport, async (page) => {
        await page.getByRole('button', {name: 'Settings', exact: true}).click();
        const password = page.locator('#settings-gm-access-password');
        await password.waitFor({state: 'visible'});
        await password.focus();
        await page.screenshot({path: `${EVIDENCE}/settings-gm-access-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        const facts = await signInFacts(page, '.settings-dialog__gm-access-form');
        const focus = await password.evaluate((input) => {
          const style = getComputedStyle(input);
          return {visible: input.matches(':focus-visible'), style: style.outlineStyle, width: parseFloat(style.outlineWidth),
            colour: style.outlineColor};
        });
        const border = contrastRatio(facts.border, facts.ring.ground);
        report.push(`${at}: Settings field border ${border.toFixed(2)}:1, ${ringPixel(facts)}`);
        if (border < 3) problems.push(`${at}: Settings field border is ${border.toFixed(2)}:1 against its panel, ${ringPixel(facts)}`);
        if (!focus.visible || focus.style !== 'solid' || focus.width < 2 ||
            !sameColour(parseColour(focus.colour), facts.amber)) {
          problems.push(`${at}: Settings field focus outline is ${JSON.stringify(focus)}`);
        }
      }, {rootFontSize, engine});
    }
    console.log(report.join('\n'));
    assert.deepEqual(problems, [], problems.join('\n'));
  });
}

// #686 handback follow-up 1 (0.6.3, R1): the ring check above refuses a ring a clipping ancestor cuts, so that it never
// reads a panel it cannot see. It knew `overflow` only. An ancestor also cuts the ring with `clip-path`, a mask or paint
// containment. Each is planted on a wrapper exactly the size of the Settings password field, which cuts the whole ring
// off, and the check must refuse each one and name the wrapper; `overflow: hidden` is the case it already caught.
const PLANTED_RING_CUTS = [['overflow: hidden', 'overflow: hidden'], ['clip-path', 'clip-path: inset(0)'],
  ['mask', 'mask-image: linear-gradient(#000, #000); -webkit-mask-image: linear-gradient(#000, #000)'],
  ['contain', 'contain: paint']];
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the focus-ring check refuses a ring that an ancestor cuts with overflow, clip-path, a mask or containment (#686)`, async () => {
    const engine = engineName === 'chromium' ? browser : webkitBrowser;
    const problems = [];
    await withConsolePage(SETTINGS_PLAYER, DESKTOP, async (page) => {
      await page.getByRole('button', {name: 'Settings', exact: true}).click();
      const password = page.locator('#settings-gm-access-password');
      await password.waitFor({state: 'visible'});
      for (const [name, declarations] of PLANTED_RING_CUTS) {
        await page.evaluate((declarations) => {
          const field = document.querySelector('#settings-gm-access-password');
          const wrapper = document.createElement('div');
          wrapper.className = 'planted-ring-cut';
          wrapper.style.cssText = `display: block; margin: 0; padding: 0; border: 0; width: ${field.offsetWidth}px; ${declarations}`;
          field.replaceWith(wrapper);
          wrapper.append(field);
        }, declarations);
        await password.focus();
        const border = parseColour(await password.evaluate((input) => getComputedStyle(input).borderTopColor));
        let refusal = null;
        try {
          const ring = await panelBesideField(page, '#settings-gm-access-password', border);
          problems.push(`${name}: the check read a ring the wrapper cuts off (${ringPixel({ring})})`);
        } catch (error) {
          refusal = String(error.message);
        }
        if (refusal !== null && !/cut off by .*div\.planted-ring-cut/.test(refusal)) problems.push(`${name}: the check failed otherwise: ${refusal}`);
        await page.evaluate(() => {
          const wrapper = document.querySelector('.planted-ring-cut');
          wrapper.replaceWith(...wrapper.childNodes);
        });
      }
    }, {engine});
    assert.deepEqual(problems, [], problems.join('\n'));
  });
}

// #666 N12 (risk review 10, typography review): with the GM access sign-in open, or refused, the
// held transmission keeps a visible row on short and large-text screens, and the hold panel's corner
// brackets stay on the panel's corners when its content scrolls.
const isAmber = ([r, g, b]) => r > 170 && g > 90 && g < 170 && b < 90;
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, an open held GM access sign-in keeps the transmission in view and its brackets on the panel (#666)`, async () => {
    const engine = engineName === 'chromium' ? browser : webkitBrowser;
    const problems = [];
    const report = [];
    for (const [viewport, rootFontSize] of [[{width: 844, height: 390}, '16px'], [{width: 844, height: 390}, '32px'],
      [{width: 320, height: 740}, '32px'], [PHONE, '32px'], [DESKTOP, '16px']]) {
      const at = `${viewport.width}x${viewport.height} ${rootFontSize}`;
      await withConsolePage(HELD_PLAYER, viewport, async (page) => {
        const hold = page.getByRole('region', {name: 'Cycle briefing hold', exact: true});
        await hold.getByRole('button', {name: 'Facilitator GM access', exact: true}).click();
        const password = hold.getByLabel('GM access password', {exact: true});
        await password.fill('gate-placeholder');
        await password.press('Enter');
        await hold.getByRole('alert').waitFor({state: 'visible', timeout: 10_000});
        const row = await page.evaluate(() => Math.round(document.querySelector('.turn-interstitial-layout > .intrusion--fleet')
          .getBoundingClientRect().height));
        const floor = Math.min(96, Math.floor(viewport.height / 4));
        report.push(`${at}: transmission row ${row}px (floor ${floor}px)`);
        if (row < floor) problems.push(`${at}: the transmission row is ${row}px with the sign-in open, under ${floor}px`);
        const scrolled = await page.evaluate(() => {
          const panel = document.querySelector('.turn-interstitial-notice');
          panel.scrollTop = panel.scrollHeight;
          const box = panel.getBoundingClientRect();
          return {scrolls: panel.scrollTop > 0, x: box.left, y: box.top, right: box.right, bottom: box.bottom};
        });
        await page.screenshot({path: `${EVIDENCE}/held-gm-access-open-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        if (!scrolled.scrolls) return;
        for (const [name, clip] of [['top left', {x: scrolled.x + 1, y: scrolled.y + 1, width: 10, height: 2}],
          ['bottom right', {x: scrolled.right - 11, y: scrolled.bottom - 3, width: 10, height: 2}]]) {
          const amber = decodePng(await page.screenshot({clip})).filter(isAmber).length;
          if (amber < 10) problems.push(`${at}: the panel's ${name} bracket left its corner when the panel scrolled (${amber} amber pixels)`);
        }
      }, {rootFontSize, engine});
    }
    console.log(report.join('\n'));
    assert.deepEqual(problems, [], problems.join('\n'));
  });
}

// #666 handback (pre-existing): on a 320x740 phone with 200% text, the player's station chooser
// (/console) scrolled sideways live. The Joint Engineering Union's "Shepherd / Icebreaker Engineer"
// card, active in a full session, sets the single phone column wider than the screen.
const FULL_SESSION_ROLES = {...ROLES_PAGE, name: 'roles-full-session', state: (() => {
  const state = preparedSession('admiral');
  // The printed eight-player roster, which seats the Joint Engineering Union's two engineers.
  state.session.activeRoleIds = ['admiral', 'wing-commander', 'icebreaker-miner', 'shepherd-scientist', 'quellon-explorer',
    'refinery-124-pdf-colonel', 'joint-engineering-quellon-refinery', 'joint-engineering-shepherd-icebreaker'];
  delete state.session.activeVesselIds;
  return state;
})()};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on a 320x740 phone with 200% text, a full session's station chooser does not scroll sideways (#666)`,
    async () => {
      const problems = [];
      await withConsolePage(FULL_SESSION_ROLES, {width: 320, height: 740}, async (page) => {
        await page.getByText('Shepherd / Icebreaker Engineer').first().waitFor({state: 'attached', timeout: 15_000});
        await page.screenshot({path: `${EVIDENCE}/${FULL_SESSION_ROLES.name}-${engineName}-320x740-root32.png`});
        const {scroll, reaching} = await measurePageScroll(page);
        if (scroll > 0) problems.push(`the station chooser scrolls ${scroll}px sideways:\n  ${reaching.join('\n  ')}`);
        const splits = (await measureWordBreaks(page, '.role-card__name')).filter(({breaks, hyphenationPoints}) =>
          breaks.some((at) => !hyphenationPoints.includes(at)));
        if (splits.length > 0) problems.push(`role names split mid-word:\n  ${splits.map(shownSplit).join('\n  ')}`);
      }, {rootFontSize: '32px', engine: engineName === 'chromium' ? browser : webkitBrowser});
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #666 typography review n13: the phone cap on station card names went too far. At 320 px with 200%
// text a name read 22.4px under a 24px description, so the card's title was its smallest line.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on a 320x740 phone with 200% text, each station card's name is no smaller than its description (#666)`,
    async () => {
      const problems = [];
      await withConsolePage(FULL_SESSION_ROLES, {width: 320, height: 740}, async (page) => {
        await page.getByText('Shepherd / Icebreaker Engineer').first().waitFor({state: 'attached', timeout: 15_000});
        const cards = await page.locator('.role-card').evaluateAll((elements) => elements.map((card) => {
          const size = (selector) => { const part = card.querySelector(selector); return part ? parseFloat(getComputedStyle(part).fontSize) : null; };
          return {name: card.querySelector('.role-card__name')?.textContent?.trim(), nameSize: size('.role-card__name'),
            descriptionSize: size('.role-card__description')};
        }));
        assert.ok(cards.some((card) => card.name === 'Shepherd / Icebreaker Engineer'),
          `expected the Joint Engineering Union's cards, found ${cards.map((card) => card.name).join(', ')}`);
        for (const card of cards) {
          if (card.nameSize === null || card.descriptionSize === null) problems.push(`${card.name}: name or description missing`);
          else if (card.nameSize < card.descriptionSize) problems.push(`${card.name}: name ${card.nameSize}px under a ${card.descriptionSize}px description`);
        }
      }, {rootFontSize: '32px', engine: engineName === 'chromium' ? browser : webkitBrowser});
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.95 typography review n2): on /brief, "Back to stations" and "Return to station catalog"
// were fixed at 14px, so with 200% text they stayed small beside 32px body text. They read 14px at
// the default text size and 28px with 200% text, keep whole words, leave the phone without a
// sideways scroll, and "Back to stations" still returns to Roles. Reached through the real app
// shell: Roles, then "Open private brief" once the private briefing arrives, as a listener delivers it.
const BRIEF_PLAYER = {name: 'role-brief', route: '/console', state: preparedSession('admiral'), ready: '.app-header',
  live: {roleBrief: {assignmentUid: UID, roleId: 'admiral', roleName: 'Admiral', vesselName: 'Battlestar Aegis',
    text: 'You command the fleet from the Battlestar Aegis.', commonRules: 'Keep the fleet together.', setupRevision: 1}}};
const BRIEF_RETURNS = ['Back to stations', 'Return to station catalog'];

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the /brief return links read 14px at default text and grow to 28px with 200% text on phones and desktops, keeping whole words (#617)`,
    async () => {
      const problems = [];
      const cases = [[PHONE, '16px', 14], [NARROW_PHONE, '32px', 28], [{width: 360, height: 740}, '32px', 28],
        [PHONE, '32px', 28], [DESKTOP, '32px', 28]];
      for (const [viewport, rootFontSize, expected] of cases) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(BRIEF_PLAYER, viewport, async (page) => {
          await applyLiveState(page, BRIEF_PLAYER.live);
          await page.getByRole('link', {name: 'Open private brief'}).click();
          await page.locator('.role-brief h1').waitFor({state: 'visible', timeout: 15_000});
          await page.screenshot({path: `${EVIDENCE}/role-brief-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
          for (const name of BRIEF_RETURNS) {
            const link = page.locator('.role-brief-screen').getByRole('link', {name});
            if (await link.count() === 0) { problems.push(`${at}: "${name}" is not shown`); continue; }
            const size = await link.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
            if (Math.abs(size - expected) > 0.25) problems.push(`${at}: "${name}" reads ${size}px, not ${expected}px`);
          }
          const split = unhyphenatedSplits(await measureWordBreaks(page, '.session-mode__back, .role-brief__return', '.role-brief'));
          problems.push(...split.map((entry) => `${at}: ${shownSplit(entry)}`));
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          await page.locator('.role-brief-screen').getByRole('link', {name: 'Back to stations'}).click();
          try { await page.getByRole('link', {name: 'Open private brief'}).waitFor({state: 'visible', timeout: 10_000}); } catch {
            problems.push(`${at}: "Back to stations" did not return to Roles`);
          }
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (from #621): the Icebreaker ship route keeps every word whole on 320 and 390 px phones
// with 200% text, not only its titles: its maintenance actions (MAINTENANCE), ration and
// production notes (FACILITATOR'S, MAINTENANCE,) and the pursuit tracker's map depth (START
// SYSTEM). Its "4 consoles" readout and "Maintenance cycle" heading show in full, nothing is
// clipped and the page never scrolls sideways. The default text size is checked the same way.
for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the Icebreaker ship route keeps every word whole and clips no readout (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(ICEBREAKER_PAGE, viewport, async (page) => {
            const maintenance = page.locator('.maintenance-systems__cycle').first();
            if (await maintenance.count() === 0) { problems.push(`${at}: the maintenance cycle is not shown`); return; }
            await maintenance.scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/icebreaker-words-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            const named = await page.evaluate(() => {
              const shown = (element) => element && element.scrollWidth <= element.clientWidth + 1 &&
                element.getBoundingClientRect().right <= innerWidth + 0.5;
              const consoles = [...document.querySelectorAll('.console-workspace dd')].find((dd) => /^\d+ consoles$/.test(dd.textContent.trim()));
              const heading = document.querySelector('.maintenance-systems__cycle > h3');
              return [!shown(consoles) && 'the "4 consoles" readout is not shown in full',
                !shown(heading) && 'the "Maintenance cycle" heading is not shown in full'].filter(Boolean);
            });
            const {scroll} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
            problems.push(...[...named, ...await measureClipping(page),
              ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, 'main')).map(shownSplit)]
              .map((problem) => `${at}: ${problem}`));
          }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.97, from the 0.5.96 typography review's pre-existing notes P2 to P5, P7 and P8): the
// player screens a phone shows, at default and 200% text, in both engines.
const engineFor = (engineName) => (engineName === 'chromium' ? browser : webkitBrowser);
const WIDE_VIEWPORTS = [NARROW_PHONE, PHONE, DESKTOP, {width: 844, height: 390}];

// Each word that runs past the content edge of the block that holds it.
const wordsPastContent = (page, within) => page.evaluate((within) => {
  const problems = [];
  for (const root of document.querySelectorAll(within)) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim() || !node.parentElement.checkVisibility({visibilityProperty: true})) continue;
      let block = node.parentElement;
      while (block !== root && ['inline', 'contents'].includes(getComputedStyle(block).display)) block = block.parentElement;
      const style = getComputedStyle(block);
      const box = block.getBoundingClientRect();
      const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      for (const match of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const past = [...range.getClientRects()].find((rect) => rect.width > 0 && (rect.right > right + 0.5 || rect.left < left - 0.5));
        if (past) {
          problems.push(`"${match[0]}" spans ${past.left.toFixed(1)}-${past.right.toFixed(1)}px, past the content edge ` +
            `${left.toFixed(1)}-${right.toFixed(1)}px of ${block.tagName.toLowerCase()} "${block.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}"`);
        }
      }
    }
  }
  return problems;
}, within);

// P2: at 200% text on 320 and 390 px phones the Icebreaker ration table is wider than its frame,
// which scrolls, but phones hide scrollbars, so its SHORT and NORMAL columns looked cut off. Every
// cell can be scrolled fully into view inside the table's own frame, which stays inside the
// console, and while columns are hidden to one side the frame marks that edge.
const rationTableProblems = (page) => page.evaluate(async () => {
  const problems = [];
  const frames = [...document.querySelectorAll('.aegis-ration-table')].filter((frame) => frame.getBoundingClientRect().width > 2);
  if (frames.length === 0) return ['no ration table is shown'];
  const frame = (element) => `${element.tagName.toLowerCase()}.${String(element.className).trim().split(/\s+/)[0]}`;
  const shown = (element) => {
    const box = element.getBoundingClientRect();
    let [left, right] = [0, innerWidth];
    for (let clip = element.parentElement; clip && clip !== document.body; clip = clip.parentElement) {
      if (getComputedStyle(clip).overflowX === 'visible') continue;
      const bounds = clip.getBoundingClientRect();
      [left, right] = [Math.max(left, bounds.left), Math.min(right, bounds.right)];
    }
    return box.left >= left - 1 && box.right <= right + 1;
  };
  for (const scroller of frames) {
    for (const cell of scroller.querySelectorAll('th, td')) {
      scroller.scrollLeft = 0;
      scroller.scrollLeft = cell.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
      await new Promise((done) => requestAnimationFrame(done));
      if (!shown(cell)) {
        const box = cell.getBoundingClientRect();
        problems.push(`${cell.tagName.toLowerCase()} "${cell.textContent.trim()}" stays cut at ${Math.round(box.left)}-${Math.round(box.right)}px ` +
          `(${frame(scroller)} ${scroller.clientWidth}px wide scrolls ${scroller.scrollWidth - scroller.clientWidth}px)`);
      }
    }
    scroller.scrollLeft = 0;
  }
  return problems;
});

// The pixels of a few columns at each inner edge of the ration table frame, with the table itself
// hidden, at the start and at the end of its sideways scroll.
async function rationTableEdges(page) {
  const frame = page.locator('.aegis-ration-table').first();
  await frame.scrollIntoViewIfNeeded();
  const geometry = await frame.evaluate((element) => {
    element.querySelector('table').style.visibility = 'hidden';
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const left = box.left + parseFloat(style.borderLeftWidth);
    return {left, width: element.clientWidth, top: box.top + parseFloat(style.borderTopWidth),
      height: element.clientHeight, overflow: element.scrollWidth - element.clientWidth};
  });
  const strip = 8;
  const edges = async () => ({
    left: decodePng(await page.screenshot({clip: {x: geometry.left, y: geometry.top, width: strip, height: geometry.height}})),
    right: decodePng(await page.screenshot({clip: {x: geometry.left + geometry.width - strip, y: geometry.top, width: strip, height: geometry.height}})),
  });
  const settle = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await frame.evaluate((element) => { element.scrollLeft = 0; });
  await settle();
  const start = await edges();
  await frame.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await settle();
  const end = await edges();
  await frame.evaluate((element) => { element.scrollLeft = 0; element.querySelector('table').style.visibility = ''; });
  return {overflow: geometry.overflow, start, end};
}
const brightness = (pixels) => pixels.reduce((sum, [r, g, b]) => sum + r + g + b, 0) / pixels.length / 3;

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, every Icebreaker ration column scrolls into view inside the console and its hidden side is marked (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(ICEBREAKER_PAGE, viewport, async (page) => {
            await page.locator('.aegis-ration-table').first().scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/icebreaker-rations-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...(await rationTableProblems(page)).map((problem) => `${at}: ${problem}`));
            const {scroll} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
            const edges = await rationTableEdges(page);
            if (edges.overflow > 1) {
              // A marked edge paints brighter than the same edge with nothing hidden beyond it.
              if (brightness(edges.start.right) < brightness(edges.end.right) + 4) {
                problems.push(`${at}: the table hides ${edges.overflow}px to the right with no mark at its right edge`);
              }
              if (brightness(edges.end.left) < brightness(edges.start.left) + 4) {
                problems.push(`${at}: scrolled to its end, the table hides ${edges.overflow}px to the left with no mark at its left edge`);
              }
            }
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// P3: at 320 px with 200% text the Settings changelog's insets left its entries about 159px, so
// words such as "Facilitators:" ran past the edge and the bounded list scrolled sideways. It keeps
// its own bounded vertical scroll (CLAUDE.md) and never scrolls sideways; its words stay whole.
async function openChangelog(page) {
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.getByRole('button', {name: 'View changelog'}).click();
  await page.locator('.settings-changelog__entry').nth(2).waitFor({state: 'visible', timeout: 15_000});
}
const CHANGELOG = '.settings-changelog__entries';
const CHANGELOG_FIRST_ENTRIES = '.settings-changelog__entry:nth-of-type(-n+3)';

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320, 360 and 390 px phones at default and 200% text, the Settings changelog scrolls only up and down, inside its own bounds, keeping whole words (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage({...DIALOGS.find(({name}) => name === 'session-settings'), ready: 'main'}, viewport, async (page) => {
            await openChangelog(page);
            await page.locator(CHANGELOG).scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/changelog-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            const list = await page.locator(CHANGELOG).evaluate((element) => ({
              sideways: element.scrollWidth - element.clientWidth, overflowY: getComputedStyle(element).overflowY,
              maxHeight: getComputedStyle(element).maxHeight, scrollsDown: element.scrollHeight > element.clientHeight + 1}));
            if (list.sideways > 1) problems.push(`${at}: the changelog scrolls ${list.sideways}px sideways`);
            if (!/auto|scroll/.test(list.overflowY) || list.maxHeight === 'none' || !list.scrollsDown) {
              problems.push(`${at}: the changelog is not a bounded vertical scroll (overflow-y ${list.overflowY}, max-height ${list.maxHeight})`);
            }
            problems.push(...[
              ...await wordsPastContent(page, `${CHANGELOG} ${CHANGELOG_FIRST_ENTRIES}`),
              ...await wordsPastContent(page, `${CHANGELOG} .settings-changelog__progress`),
              ...unhyphenatedSplits(await measureWordBreaks(page, 'h4, li, strong, span', `${CHANGELOG} :is(${CHANGELOG_FIRST_ENTRIES}, .settings-changelog__progress)`)).map(shownSplit),
            ].map((problem) => `${at}: ${problem}`));
            const {scroll} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// P4: at 320 px with 200% text some words of the /brief session ground rules and core game loop
// ("acknowledged", "information", "maintenance") ran past the edge of their lines.
async function openBrief(page, target = BRIEF_PLAYER) {
  await applyLiveState(page, target.live);
  await page.getByRole('link', {name: 'Open private brief'}).click();
  await page.locator('.role-brief h1').waitFor({state: 'visible', timeout: 15_000});
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320, 360 and 390 px phones at default and 200% text, every /brief word stays inside its line (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(BRIEF_PLAYER, viewport, async (page) => {
            await openBrief(page);
            await page.locator('.onboarding-guide').first().scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/brief-words-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...[
              ...await wordsPastContent(page, '.role-brief'),
              ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.role-brief')).map(shownSplit),
            ].map((problem) => `${at}: ${problem}`));
            const {scroll} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// P5: the Icebreaker's and AEGIS's red "If Damaged" labels read 4.45:1 against their panels.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the "If Damaged" labels on the Icebreaker and AEGIS consoles read at least 4.5:1 on phones and desktops (#617)`,
    async () => {
      const problems = [];
      const damagedRatios = [];
      let checked = 0;
      for (const target of [ICEBREAKER_PAGE, AEGIS_CONSOLE]) {
        for (const viewport of [NARROW_PHONE, DESKTOP]) {
          await withConsolePage(target, viewport, async (page) => {
            const labels = await page.evaluate(() => [...document.querySelectorAll('.aegis-system__damaged-rule dt')]
              .filter((label) => label.getBoundingClientRect().width > 2).map((label, index) => {
                label.dataset.damagedProbe = String(index);
                return {index, raw: getComputedStyle(label).color};
              }));
            for (const label of labels) {
              const box = await page.evaluate((index) => {
                const element = document.querySelector(`[data-damaged-probe="${index}"]`);
                element.scrollIntoView({block: 'center'});
                element.style.color = 'transparent';
                const rect = element.getBoundingClientRect();
                return {x: rect.left, y: rect.top, width: Math.max(1, rect.width), height: Math.max(1, rect.height)};
              }, label.index);
              const ink = parseColour(label.raw);
              const lowest = Math.min(...decodePng(await page.screenshot({clip: box})).map((pixel) => pixelContrast(ink, pixel)));
              await page.evaluate((index) => { document.querySelector(`[data-damaged-probe="${index}"]`).style.color = ''; }, label.index);
              checked += 1;
              damagedRatios.push(lowest);
              if (lowest < MIN_TEXT_CONTRAST) {
                problems.push(`${target.name} ${viewport.width}px: "If Damaged" ${label.index} in ${label.raw} reads ${lowest.toFixed(2)}:1`);
              }
            }
          }, {engine: engineFor(engineName)});
        }
      }
      recordLowest(`${engineName} "If Damaged" labels`, damagedRatios);
      assert.ok(checked > 0, 'the consoles show "If Damaged" labels');
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// P7: at 320 px the Wolf Commander's compact DRADIS covered the end of its "ROLE ASSIGNMENT //"
// line. No text of a replacement station lies under the compact DRADIS as the station opens.
const WOLF_COMMANDER_STATION = {name: 'wolf-commander-station', route: '/replacement/wolf-commander', ready: '.ship-plot',
  state: (() => {
    const state = liveSession('admiral', {currentTurn: 4, chartId: 'A',
      playerDiscovery: {groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], knownCoordinates: ['0000'],
        knownSystems: {'system-01': '0000'}, pursuitDistance: 0, navigationLogs: [], revision: 4}});
    Object.assign(state.me, {seatId: null, activeConsoleRoleId: null, replacementRoleId: 'wolf-commander', replacementStatus: null});
    return state;
  })()};

const textUnderCompactPlot = (page) => page.evaluate(() => {
  const plot = document.querySelector('.ship-plot[data-expanded="false"]');
  const workspace = document.querySelector('.replacement-role-workspace');
  if (!plot || !workspace) return [`${plot ? 'no replacement station' : 'no compact DRADIS'} is shown`];
  const covered = plot.getBoundingClientRect();
  const problems = [];
  for (const element of workspace.querySelectorAll('*')) {
    if (!element.checkVisibility({visibilityProperty: true})) continue;
    const rects = [];
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...range.getClientRects());
    }
    // A separator drawn after the text, such as the role assignment's "//".
    if (!['none', 'normal'].includes(getComputedStyle(element, '::after').content)) rects.push(element.getBoundingClientRect());
    const under = rects.find((rect) => rect.width > 0 && rect.left < covered.right - 0.5 && rect.right > covered.left + 0.5 &&
      rect.top < covered.bottom - 0.5 && rect.bottom > covered.top + 0.5);
    if (under) {
      problems.push(`${element.tagName.toLowerCase()} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}" at ` +
        `${Math.round(under.left)}-${Math.round(under.right)}x${Math.round(under.top)}-${Math.round(under.bottom)} lies under the DRADIS at ` +
        `${Math.round(covered.left)}-${Math.round(covered.right)}x${Math.round(covered.top)}-${Math.round(covered.bottom)}`);
    }
  }
  return problems;
});

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, the compact DRADIS covers no text of the Wolf Commander's station (#617)`,
    async () => {
      const problems = [];
      for (const viewport of WIDE_VIEWPORTS) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withConsolePage(WOLF_COMMANDER_STATION, viewport, async (page) => {
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            await page.screenshot({path: `${EVIDENCE}/wolf-commander-station-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...(await textUnderCompactPlot(page)).map((problem) => `${at}: ${problem}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// P8: at 844x390 with 200% text, Tab stopped on the /brief "Back to stations" link with only its
// top 32 of 69px on screen (the Press holder's brief). The keyboard brings each /brief return link
// fully into view, clear of the pinned ticker, for a ship role and for the Press holder. WebKit
// moves through links with Option-Tab, as Safari does.
const PRESS_BRIEF_HOLDER = (() => {
  const state = preparedSession('admiral');
  Object.assign(state.session, {pressEnabled: true, pressClaimed: true, activeRoleIds: [...state.session.activeRoleIds, 'press-officer']});
  Object.assign(state.me, {seatId: null, assignedRoleId: null, activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1'});
  state.lastRoute = '/press';
  return {name: 'press-brief', route: '/console', state, ready: '.app-header',
    live: {roleBrief: {assignmentUid: UID, roleId: 'press-officer', roleName: 'Press Officer', vesselName: 'SNN Press Shuttle',
      text: 'You report for the Scattered News Network. Your private brief names the stories your editors want and the sources you may protect.',
      commonRules: 'Keep the fleet informed. Never print a secret you were trusted with.', setupRevision: 1}}};
})();

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, keyboard focus brings each /brief return link fully into view (#617)`,
    async () => {
      const problems = [];
      for (const viewport of WIDE_VIEWPORTS) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          for (const target of [BRIEF_PLAYER, PRESS_BRIEF_HOLDER]) await withConsolePage(target, viewport, async (page) => {
            await openBrief(page, target);
            for (const name of BRIEF_RETURNS) {
              await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
              let reached = false;
              for (let press = 0; press < 80 && !reached; press += 1) {
                await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
                reached = await page.evaluate((name) => document.activeElement?.matches('.role-brief-screen a') &&
                  document.activeElement.textContent.trim().replace(/\s+/g, ' ') === name, name);
              }
              if (!reached) { problems.push(`${at} ${target.name}: the keyboard never reached "${name}"`); continue; }
              await page.waitForTimeout(300);
              await page.screenshot({path: `${EVIDENCE}/brief-focus-${target.name}-${engineName}-${name.split(' ')[0].toLowerCase()}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
              const box = await page.evaluate(() => {
                const rect = document.activeElement.getBoundingClientRect();
                return {top: rect.top, bottom: rect.bottom, height: rect.height, innerHeight};
              });
              if (box.top < -0.5 || box.bottom > box.innerHeight + 0.5) {
                problems.push(`${at} ${target.name}: focused "${name}" spans ${Math.round(box.top)}-${Math.round(box.bottom)}px in a ${box.innerHeight}px view ` +
                  `(${Math.round(Math.min(box.bottom, box.innerHeight) - Math.max(box.top, 0))} of ${Math.round(box.height)}px shown)`);
              }
              const covered = await underTicker(page);
              if (covered) problems.push(`${at} ${target.name}: ${covered}`);
            }
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// From the #617 President office lane: the election office's title shares the office header rule
// that split "PRESIDEN / T'S" at 320 px with 200% text. The election office header (its way back,
// eyebrow, title and lede) keeps whole words and stays on screen on 320 and 390 px phones.
const ELECTION_OFFICE = {name: 'election-office', route: '/election', state: preparedSession('icebreaker-captain'),
  ready: '.election-office__header h1'};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the election office header keeps whole words on screen (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(ELECTION_OFFICE, viewport, async (page) => {
            await page.screenshot({path: `${EVIDENCE}/election-office-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...[
              ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT.concat(', a'), '.election-office__header')).map(shownSplit),
              ...await wordsPastContent(page, '.election-office__header'),
            ].map((problem) => `${at}: ${problem}`));
            const {scroll} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
            const back = page.getByRole('link', {name: 'Back to stations'}).first();
            if (!(await back.isVisible())) problems.push(`${at}: no visible way back`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617: the dialogs' enlarged-text fixes leave default text alone: at the default text size on
// 320 and 390 px phones every dialog also keeps whole words inside the phone, in both engines.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at the default text size on 320 and 390 px phones, every dialog keeps whole words inside the phone (#617)`,
    async () => {
      const failures = [];
      const engine = engineName === 'chromium' ? browser : webkitBrowser;
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const target of DIALOGS) {
          await withConsolePage({...target, ready: target.open ? 'main' : target.dialog}, viewport, async (page) => {
            if (target.open) {
              await target.open(page);
              await page.locator(target.dialog).first().waitFor({state: 'visible', timeout: 15_000});
            }
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            const problems = await dialogProblems(page, target.dialog);
            if (problems.length > 0) failures.push(`${target.name} ${viewport.width}px:\n  ${problems.join('\n  ')}`);
          }, {rootFontSize: '16px', withoutChoices: target.withoutChoices, engine});
        }
        await withHarnessPanel('focus-dialog', viewport, '.focus-dialog h2', async (page) => {
          const problems = await dialogProblems(page, '.focus-dialog');
          if (problems.length > 0) failures.push(`focus-dialog ${viewport.width}px:\n  ${problems.join('\n  ')}`);
        }, {rootFontSize: '16px', engine});
      }
      assert.deepEqual(failures, [], `Dialogs at the default text size on phones:\n${failures.join('\n')}`);
    });
}

// #617 (0.5.97, from the #645 plot-views review O1): at 320 px with 200% text the app header's
// session readouts were wider than the phone and the header right-aligns them, so the session
// code started off the left edge (x = -51 in Chromium, -56 in WebKit). Each header readout and
// control stays on screen on phones and in short landscape, at default and 200% text.
const HEADER_PLAYER = {name: 'header-player', route: '/console', ready: '.session-badge__code',
  state: (() => { const state = preparedSession('admiral'); state.session.joinCode = '4821'; return state; })()};
const SHORT_LANDSCAPE = {width: 844, height: 390};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones and in short landscape at default and 200% text, the app header's session code and readouts stay on screen (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [{width: 320, height: 740}, PHONE, SHORT_LANDSCAPE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withConsolePage(HEADER_PLAYER, viewport, async (page) => {
            await page.evaluate(() => scrollTo(0, 0));
            await page.screenshot({path: `${EVIDENCE}/header-readouts-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            const off = await page.evaluate(() => [...document.querySelectorAll(
              '.app-header > *, .app-header .session-readouts > *, .app-header .session-badge__code')]
              .filter((element) => element.getBoundingClientRect().width > 2)
              .map((element) => ({element, box: element.getBoundingClientRect()}))
              .filter(({box}) => box.left < -0.5 || box.right > innerWidth + 0.5)
              .map(({element, box}) => `${String(element.className).split(' ')[0] || element.tagName.toLowerCase()} "${
                (element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 24)}" spans ${Math.round(box.left)}-${Math.round(box.right)}px`));
            problems.push(...off.map((problem) => `${at}: ${problem}`));
          }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.97, from the #596 range-wait lane): at 320 px with 200% text the Wing Commander's
// Flight group page was 105 px wider than its console in Chromium: the Fighter Wing exchange's
// labels kept a 10rem minimum, which set the craft column, so the Starlight craft card and the
// fighter wing cards ran past the console's edge and were cut off there. Every craft card and
// the exchange stay inside the console, keep whole words and show each exchange choice in full.
const WING_COMMANDER_PAGE = {name: 'wing-commander-flight', route: '/ships/aegis/roles/wing-commander',
  ready: '.aegis-craft--starlight', state: (() => {
    const state = preparedSession('wing-commander');
    state.session.activeRoleIds = ['admiral', 'wing-commander', 'shepherd-scientist'];
    state.session.activeVesselIds = ['aegis', 'shepherd'];
    state.lastRoute = '/ships/aegis/roles/wing-commander';
    return state;
  })()};

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the Wing Commander's craft cards and Fighter Wing exchange stay inside the console (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[{width: 320, height: 740}, '16px'], [{width: 320, height: 740}, '32px'], [PHONE, '32px']]) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(WING_COMMANDER_PAGE, viewport, async (page) => {
          await page.locator('.aegis-craft--starlight').scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/wing-commander-flight-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const outside = await page.evaluate(() => {
            const workspace = document.querySelector('.ship-console .console-workspace').getBoundingClientRect();
            const grid = document.querySelector('.aegis-craft-grid');
            return [...grid.children, ...grid.querySelectorAll('*')]
              .map((element) => ({element, box: element.getBoundingClientRect()}))
              .filter(({box}) => box.width > 2 && (box.left < workspace.left - 0.5 || box.right > workspace.right + 0.5))
              .map(({element, box}) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} "${
                element.textContent.trim().replace(/\s+/g, ' ').slice(0, 28)}" spans ${Math.round(box.left)}-${Math.round(box.right)}px, outside the console (${Math.round(workspace.left)}-${Math.round(workspace.right)}px)`)
              .slice(0, 8);
          });
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          problems.push(...[...outside,
            ...truncatedChoices(await measureSelectChoices(page, {allOptions: true, selects: '.aegis-wing-exchange select'})),
            ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.aegis-craft-grid')).map(shownSplit)]
            .map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99, from the #681 slice C round 5 render): on the facilitator's fleet operations at
// 320 px with 200% text, each optional small ship's Host ship select kept its 10rem minimum (320 px),
// so it reached past its card's frame (seen on the Gorgoneion card in mutiny lock, AEGIS chosen).
// Every small-ship card's select stays inside its card's frame on 320 and 390 px phones at 200%
// text, the page does not scroll sideways, and wherever the card has room the select keeps its
// 10rem width: at default text, on wide desktop and in short landscape.
const SMALL_SHIP_GM = {name: 'gm-small-ships', route: '/gm', ready: '.small-ship-operations__card',
  state: gmPreparedSession({activeVesselIds: ['aegis'], smallShipStates: {gorgoneion: {id: 'gorgoneion', hostShipId: 'aegis',
    dockingRevision: 1, population: 1000, unrest: 8, cycle: {step: 0, revision: 0, results: {}, charges: []},
    mutiny: {status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: STAMP}}}})};
const SMALL_SHIP_CASES = [[NARROW_PHONE, '32px'], [PHONE, '32px'], [NARROW_PHONE, '16px'],
  [DESKTOP, '16px'], [DESKTOP, '32px'], [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']];

const hostSelectProblems = (page, root) => page.evaluate((root) => {
  const cards = [...document.querySelectorAll('.small-ship-operations__card')];
  const problems = cards.some((card) => card.getAttribute('aria-label') === 'Gorgoneion small-ship operations')
    ? [] : ['the Gorgoneion small-ship card is not shown'];
  for (const card of cards) {
    const select = card.querySelector(':scope > label > select');
    const name = card.getAttribute('aria-label');
    // A card the session does not offer (the base Capybara when it is off) has no select.
    if (!select && card.textContent.includes('Unavailable //') && name !== 'Gorgoneion small-ship operations') continue;
    if (!select) { problems.push(`${name}: no Host ship select`); continue; }
    const style = getComputedStyle(card);
    const frame = card.getBoundingClientRect();
    const left = frame.left + parseFloat(style.borderLeftWidth);
    const right = frame.right - parseFloat(style.borderRightWidth);
    const box = select.getBoundingClientRect();
    if (box.left < left - 0.5 || box.right > right + 0.5) {
      problems.push(`${name}: the Host ship select spans ${Math.round(box.left)}-${Math.round(box.right)}px, past its card's frame (${Math.round(left)}-${Math.round(right)}px)`);
    }
    const room = right - left - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const expected = Math.min(10 * root, room);
    if (box.width < expected - 0.5) {
      problems.push(`${name}: the Host ship select is ${box.width.toFixed(1)}px wide, under ${expected.toFixed(1)}px (10rem, or the card's room)`);
    }
  }
  return problems;
}, root);

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, each facilitator small-ship card's Host ship select stays inside its card on 320 and 390 px phones with 200% text, and keeps its 10rem width where the card has room (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of SMALL_SHIP_CASES) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(SMALL_SHIP_GM, viewport, async (page) => {
          const gorgoneion = page.locator('.small-ship-operations__card[aria-label="Gorgoneion small-ship operations"]');
          await gorgoneion.scrollIntoViewIfNeeded();
          await gorgoneion.screenshot({path: `${EVIDENCE}/gm-small-ship-gorgoneion-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          problems.push(...(await hostSelectProblems(page, Number.parseFloat(rootFontSize))).map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99 round 5, runner review N3): the facilitator must read each small ship's Host ship
// select. Its box stayed inside the card, but its shown choice ("Choose an active host", 166 px)
// was cut off in a 151 px select at 320 px with default text, and at 200% text (332 px) in 183 px
// at 320 px and 246 px at 390 px, in both engines. Every small-ship card's Host ship select shows
// its whole chosen text, on one line or wrapped at spaces, on 320 and 390 px phones, at default and
// 200% text, on wide desktop and in short landscape.
for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, each facilitator small-ship card's Host ship select shows its whole chosen text on 320 and 390 px phones at default and 200% text, on wide desktop and in short landscape (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of SMALL_SHIP_CASES) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(SMALL_SHIP_GM, viewport, async (page) => {
          const capybara = page.locator('.small-ship-operations__card').filter({has: page.locator(':scope > label > select:not([disabled])')}).first();
          await capybara.scrollIntoViewIfNeeded();
          await capybara.screenshot({path: `${EVIDENCE}/gm-small-ship-host-choice-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          const hosts = await page.locator('.small-ship-operations__card > label > select').count();
          if (hosts === 0) problems.push(`${at}: no small-ship Host ship select is shown`);
          problems.push(...(await measureChosenText(page, '.small-ship-operations__card > label')).map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99 round 5 addendum, from the PC08 scene check): the Boa holder's Scrap Strike target
// select is a touch target, so like the repo's other selects it is at least 44 px tall. WebKit lays
// out a native select at its own height and ignores min-height, so the select stood under 44 px
// there. On a 320 px phone at default and 200% text, in Chromium and WebKit, the Boa target select
// is at least 44 px tall, stays inside its panel and shows its whole chosen text.
for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, the Boa's Scrap Strike target select is at least 44 px tall, inside its panel and shows its whole choice on a 320 px phone at default and 200% text (#617)`,
    async () => {
      const problems = [];
      for (const rootFontSize of ['16px', '32px']) {
        const at = `${NARROW_PHONE.width}x${NARROW_PHONE.height} root ${rootFontSize}`;
        await withHarnessPanel('boa-support', NARROW_PHONE, (page) => page.getByRole('combobox', {name: 'Boa target', exact: true}), async (page) => {
          const panel = page.getByRole('region', {name: 'Boa Scrap Strike Medium Range choice', exact: true});
          await panel.screenshot({path: `${EVIDENCE}/boa-target-select-${engineName}-${NARROW_PHONE.width}x${NARROW_PHONE.height}-root${parseInt(rootFontSize, 10)}.png`});
          const {select, frame} = await panel.evaluate((section) => {
            const box = section.querySelector('select').getBoundingClientRect();
            const style = getComputedStyle(section);
            const outer = section.getBoundingClientRect();
            return {select: {left: box.left, right: box.right, height: box.height},
              frame: {left: outer.left + parseFloat(style.borderLeftWidth), right: outer.right - parseFloat(style.borderRightWidth)}};
          });
          if (select.height < 44 - 0.5) problems.push(`${at}: the Boa target select is ${select.height.toFixed(1)}px tall, under 44px`);
          if (select.left < frame.left - 0.5 || select.right > frame.right + 0.5) {
            problems.push(`${at}: the Boa target select spans ${Math.round(select.left)}-${Math.round(select.right)}px, past its panel (${Math.round(frame.left)}-${Math.round(frame.right)}px)`);
          }
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          problems.push(...(await measureChosenText(page, '.wolf-range-support__target')).map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, sfMonoWidth, engine: engineName === 'chromium' ? browser : webkitBrowser});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99, from the 0.5.98 typography review): the Wing Commander's Combat doctrine cards
// are System rules, so their rules text reads at least 0.875rem in bone-white ink (docs/AESTHETICS.md,
// System reference readability), never 0.6rem (9.6px at default text, 19.2px at 200%) in muted
// grey. With 200% text it doubles to 28px at every width, and it stays inside its card and the
// console in whole words on 320 and 390 px phones, at 1440 px and in 844x390 landscape.
const DOCTRINE_CASES = [[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [PHONE, '32px'],
  [DESKTOP, '16px'], [DESKTOP, '32px'], [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']];

const doctrineTextProblems = (page, root) => page.evaluate((root) => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--cic-ink)';
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  const workspace = document.querySelector('.ship-console .console-workspace').getBoundingClientRect();
  const rules = [...document.querySelectorAll('.aegis-doctrine > p:not(:first-child)')];
  const problems = rules.length === 2 ? [] : [`${rules.length} doctrine rules paragraphs are shown, not 2`];
  for (const rule of rules) {
    const style = getComputedStyle(rule);
    const size = Number.parseFloat(style.fontSize);
    const label = `"${rule.textContent.trim().slice(0, 28)}"`;
    if (size < 0.875 * root - 0.05) problems.push(`${label} is ${size}px, under 0.875rem (${0.875 * root}px)`);
    if (style.color !== ink) problems.push(`${label} is ${style.color}, not bone-white ink ${ink}`);
    const card = rule.closest('.aegis-doctrine').getBoundingClientRect();
    const box = rule.getBoundingClientRect();
    if (box.left < card.left - 0.5 || box.right > card.right + 0.5) {
      problems.push(`${label} spans ${Math.round(box.left)}-${Math.round(box.right)}px, outside its card (${Math.round(card.left)}-${Math.round(card.right)}px)`);
    }
    if (card.left < workspace.left - 0.5 || card.right > workspace.right + 0.5) {
      problems.push(`the card of ${label} spans ${Math.round(card.left)}-${Math.round(card.right)}px, outside the console (${Math.round(workspace.left)}-${Math.round(workspace.right)}px)`);
    }
  }
  return problems;
}, root);

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, the Wing Commander's Combat doctrine rules read at least 0.875rem in bone-white ink, doubling with 200% text, inside their cards in whole words on phones, desktop and short landscape (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of DOCTRINE_CASES) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(WING_COMMANDER_PAGE, viewport, async (page) => {
          await page.locator('.console-workspace__nav button', {hasText: 'Combat doctrine'}).click();
          await page.locator('.aegis-doctrine').first().waitFor({state: 'visible', timeout: 10_000});
          await page.locator('.aegis-combat-grid').screenshot({path: `${EVIDENCE}/aegis-doctrine-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          problems.push(...[...await doctrineTextProblems(page, Number.parseFloat(rootFontSize)),
            ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.aegis-combat-grid')).map(shownSplit)]
            .map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99 round 3, follow-ups to the Combat doctrine fix): the rest of the Wing Commander's
// reference text reads as System rules do, at least 0.875rem in bone-white ink: the Combat
// doctrine notice strip (0.62rem cyan before) and the craft cards' definition values (0.6rem
// muted before). A craft's condition value keeps its state colour (cyan, or red when damaged),
// and the away condition keeps its own reviewed size (0.78rem, capped on phones). With 200% text
// both double to 28px, and stay inside the console in whole words at 320 px, 1440 px and 844x390.
const WING_REFERENCE_CASES = [[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'],
  [DESKTOP, '16px'], [DESKTOP, '32px'], [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']];

const wingReferenceProblems = (page, selector, root) => page.evaluate(({selector, root}) => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--cic-ink)';
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  const workspace = document.querySelector('.ship-console .console-workspace').getBoundingClientRect();
  const parts = [...document.querySelectorAll(selector)];
  const problems = parts.length > 0 ? [] : [`no ${selector} is shown`];
  for (const part of parts) {
    const style = getComputedStyle(part);
    const size = Number.parseFloat(style.fontSize);
    const label = `${selector} "${part.textContent.trim().slice(0, 28)}"`;
    if (!part.closest('.aegis-away-condition') && size < 0.875 * root - 0.05) {
      problems.push(`${label} is ${size}px, under 0.875rem (${0.875 * root}px)`);
    }
    if (!part.closest('.aegis-system__condition') && style.color !== ink) {
      problems.push(`${label} is ${style.color}, not bone-white ink ${ink}`);
    }
    const box = part.getBoundingClientRect();
    if (box.left < workspace.left - 0.5 || box.right > workspace.right + 0.5) {
      problems.push(`${label} spans ${Math.round(box.left)}-${Math.round(box.right)}px, outside the console (${Math.round(workspace.left)}-${Math.round(workspace.right)}px)`);
    }
  }
  return problems;
}, {selector, root});

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, the Wing Commander's Combat doctrine notice and craft card values read at least 0.875rem in bone-white ink, doubling with 200% text, inside the console in whole words at 320 px, desktop and short landscape (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of WING_REFERENCE_CASES) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        const root = Number.parseFloat(rootFontSize);
        await withConsolePage(WING_COMMANDER_PAGE, viewport, async (page) => {
          await page.locator('.aegis-craft-grid').screenshot({path: `${EVIDENCE}/aegis-craft-values-${engineName}-${viewport.width}x${viewport.height}-root${root}.png`});
          const {scroll: craftScroll} = await measurePageScroll(page);
          if (craftScroll > 0) problems.push(`${at} Flight group: the page scrolls ${craftScroll}px sideways`);
          problems.push(...[...await wingReferenceProblems(page, '.aegis-craft dd', root),
            ...unhyphenatedSplits(await measureWordBreaks(page, 'dd', '.aegis-craft-grid')).map(shownSplit)]
            .map((problem) => `${at} Flight group: ${problem}`));
          await page.locator('.console-workspace__nav button', {hasText: 'Combat doctrine'}).click();
          await page.locator('.aegis-doctrine__notice').waitFor({state: 'visible', timeout: 10_000});
          await page.locator('.aegis-doctrine__notice').screenshot({path: `${EVIDENCE}/aegis-doctrine-notice-${engineName}-${viewport.width}x${viewport.height}-root${root}.png`});
          const {scroll: doctrineScroll} = await measurePageScroll(page);
          if (doctrineScroll > 0) problems.push(`${at} Combat doctrine: the page scrolls ${doctrineScroll}px sideways`);
          problems.push(...[...await wingReferenceProblems(page, '.aegis-doctrine__notice', root),
            ...unhyphenatedSplits(await measureWordBreaks(page, 'p', '.aegis-combat-grid')).map(shownSplit)]
            .map((problem) => `${at} Combat doctrine: ${problem}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99 round 4): a craft card's labels (the terms its values define) are amber System
// reference labels, so they read at least the 0.75rem amber label floor, as the ship systems'
// labels above do (0.52rem before). A damaged system's rule label keeps its danger colour. With
// 200% text they double, and stay inside the console in whole words at 320 px, 1440 px and 844x390.
const craftLabelProblems = (page, root) => page.evaluate((root) => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--cic-amber)';
  document.body.append(probe);
  const amber = getComputedStyle(probe).color;
  probe.remove();
  const workspace = document.querySelector('.ship-console .console-workspace').getBoundingClientRect();
  const labels = [...document.querySelectorAll('.aegis-craft dt')];
  const problems = labels.length > 0 ? [] : ['no .aegis-craft dt is shown'];
  for (const label of labels) {
    const style = getComputedStyle(label);
    const size = Number.parseFloat(style.fontSize);
    const name = `.aegis-craft dt "${label.textContent.trim().slice(0, 28)}"`;
    if (size < 0.75 * root - 0.05) problems.push(`${name} is ${size}px, under the 0.75rem amber label floor (${0.75 * root}px)`);
    if (!label.closest('.aegis-system__damaged-rule') && style.color !== amber) {
      problems.push(`${name} is ${style.color}, not amber ${amber}`);
    }
    const box = label.getBoundingClientRect();
    if (box.left < workspace.left - 0.5 || box.right > workspace.right + 0.5) {
      problems.push(`${name} spans ${Math.round(box.left)}-${Math.round(box.right)}px, outside the console (${Math.round(workspace.left)}-${Math.round(workspace.right)}px)`);
    }
  }
  return problems;
}, root);

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, the Wing Commander's craft card labels read at least the 0.75rem amber label floor, doubling with 200% text, inside the console in whole words at 320 px, desktop and short landscape (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of WING_REFERENCE_CASES) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        const root = Number.parseFloat(rootFontSize);
        await withConsolePage(WING_COMMANDER_PAGE, viewport, async (page) => {
          await page.locator('.aegis-craft-grid').screenshot({path: `${EVIDENCE}/aegis-craft-labels-${engineName}-${viewport.width}x${viewport.height}-root${root}.png`});
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at} Flight group: the page scrolls ${scroll}px sideways`);
          problems.push(...[...await craftLabelProblems(page, root),
            ...unhyphenatedSplits(await measureWordBreaks(page, 'dt', '.aegis-craft-grid')).map(shownSplit)]
            .map((problem) => `${at} Flight group: ${problem}`));
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser, sfMonoWidth});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.97, from the #671 brief re-listen lane): on Roles at 844x390 and 390x844 the pinned
// airspace banner floated over the page. Scrolled, the fleet panel at the top of Roles (and the
// header behind it) showed in the strip above the banner and beside it, so its text ran past the
// banner's edges. Scrolled to any depth, the band from the top of the screen to the banner's
// lower edge shows only the banner, across the full width.
const ROLES_FLEET_PANEL = {name: 'roles-fleet-panel', route: '/console', state: liveSession('admiral'), ready: '.app-header'};

async function bannerBandProblems(page) {
  return page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const panel = document.querySelector('.fleet-group-workspace');
    if (!panel) return ['the fleet panel is not shown on Roles'];
    const panelTop = panel.getBoundingClientRect().top + scrollY;
    const problems = [];
    for (const depth of [0, 0.25, 0.5]) {
      scrollTo(0, panelTop + depth * panel.getBoundingClientRect().height);
      await frame();
      const banner = document.querySelector('.fleet-broadcast');
      const band = banner.getBoundingClientRect();
      if (getComputedStyle(banner).position !== 'fixed') return [`the airspace banner is ${getComputedStyle(banner).position}, not pinned`];
      const shown = new Set();
      for (let y = 1; y < band.bottom - 1; y += 3) {
        for (let x = 1; x < innerWidth - 1; x += 6) {
          const hit = document.elementFromPoint(x, y);
          if (!hit || banner.contains(hit) || !hit.closest('.app-top-flow, main, .app-header')) continue;
          shown.add(`${hit.tagName.toLowerCase()}${hit.className ? `.${String(hit.className).trim().split(/\s+/)[0]}` : ''}`);
        }
      }
      if (shown.size > 0) {
        problems.push(`scrolled ${Math.round(scrollY)}px, the band above the banner's lower edge (${Math.round(band.bottom)}px) shows ${[...shown].slice(0, 6).join(', ')}`);
      }
    }
    scrollTo(0, 0);
    return problems;
  });
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on Roles at 390x844, 320x740 and 844x390, at default and 200% text, scrolled content never shows around the pinned airspace banner (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[PHONE, '16px'], [PHONE, '32px'], [{width: 320, height: 740}, '32px'],
        [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']]) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(ROLES_FLEET_PANEL, viewport, async (page) => {
          await applyLiveState(page, {});
          await page.locator('.fleet-group-workspace').waitFor({state: 'visible', timeout: 10_000});
          problems.push(...(await bannerBandProblems(page)).map((problem) => `${at}: ${problem}`));
          await page.evaluate(() => {
            const panel = document.querySelector('.fleet-group-workspace');
            scrollTo(0, panel.getBoundingClientRect().top + scrollY + panel.getBoundingClientRect().height / 4);
          });
          await page.screenshot({path: `${EVIDENCE}/roles-banner-band-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #672 (0.5.97, P.D.F. relay review N8): with 200% text on a phone the facilitator's P.D.F. news
// relay record set each relay's time label (24px) larger than the relay it labels (19.2px), which
// inverts the record's hierarchy. The time label is never larger than its relay text, and at the
// default text size the record keeps its 12px label and 14px text.
const RELAY_RECORD = [{requestId: 'relay-1', actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-2', cycle: 4,
  text: 'Raiders sighted near the refinery.', handedToPress: true, createdAt: '2026-01-01T00:04:00.000Z'}];
const RELAY_RECORD_READY = {match: ['The relay record is unavailable'], index: 0, value: RELAY_RECORD};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, each P.D.F. relay's time label is no larger than its text on phones and desktops at default and 200% text (#672)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[{width: 320, height: 740}, '16px'], [{width: 320, height: 740}, '32px'],
        [PHONE, '32px'], [SHORT_LANDSCAPE, '32px'], [DESKTOP, '32px']]) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(GM_CONSOLE, viewport, async (page) => {
          await applyLiveState(page, {states: [RELAY_RECORD_READY]});
          const entry = page.locator('.pdf-news-relay-log__list li').first();
          try { await entry.waitFor({state: 'visible', timeout: 10_000}); } catch { problems.push(`${at}: no relay is listed`); return; }
          await entry.scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/pdf-relay-record-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          const sizes = await entry.evaluate((item) => ({time: parseFloat(getComputedStyle(item.querySelector('time')).fontSize),
            text: parseFloat(getComputedStyle(item.querySelector('span')).fontSize)}));
          if (sizes.time > sizes.text + 0.05) problems.push(`${at}: the time label is ${sizes.time}px, larger than the ${sizes.text}px relay text`);
          if (rootFontSize === '16px' && (sizes.time !== 12 || sizes.text !== 14)) {
            problems.push(`${at}: at the default text size the time label is ${sizes.time}px and the text ${sizes.text}px, not 12px and 14px`);
          }
        }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.97, from the 0.5.96 typography review): facilitator text on phones. Each scene is the
// real /gm route with its live state, measured at 320 and 390 px phones, a wide desktop and short
// landscape, at default and 200% text: inside `within`, no word splits except after a hyphen or a
// slash, nothing reaches past the screen or a box that clips it, nothing overlaps, and every button
// keeps a 44 px touch target.
const GM_PHONE_TEXT_VIEWS = [NARROW_PHONE, PHONE, DESKTOP, SHORT_LANDSCAPE]
  .flatMap((viewport) => ['16px', '32px'].map((rootFontSize) => [viewport, rootFontSize]));

async function gmPhoneTextProblems(engineName, scene, within, {views = GM_PHONE_TEXT_VIEWS} = {}) {
  const problems = [];
  for (const [viewport, rootFontSize] of views) {
    const at = `${engineName} ${scene.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
    await withConsolePage(scene, viewport, async (page) => {
      await applyLiveState(page, scene.live);
      const region = page.locator(within).first();
      if (!await region.waitFor({state: 'visible', timeout: 10_000}).then(() => true, () => false)) {
        problems.push(`${at}: ${within} is not shown`);
        return;
      }
      await region.scrollIntoViewIfNeeded();
      await region.screenshot({path: `${EVIDENCE}/gm-phone-text-${scene.name}-${engineName}-${viewport.width}x${viewport.height}`
        + `-root${parseInt(rootFontSize, 10)}.png`}).catch(() => {});
      const split = unhyphenatedSplits(await measureWordBreaks(page, `${GM_BODY},${GM_LABELS}`, within))
        .filter(({word, breaks}) => breaks.some((at) => word[at - 1] !== '/'));
      const smallTargets = await page.evaluate((within) => [...document.querySelectorAll(`${within} button`)]
        .filter((button) => button.checkVisibility())
        .map((button) => [button.textContent.trim().replace(/\s+/g, ' '), button.getBoundingClientRect()])
        .filter(([, box]) => box.width < 43.5 || box.height < 43.5)
        .map(([name, box]) => `button "${name}" is ${Math.round(box.width)}x${Math.round(box.height)}px, under 44px`), within);
      problems.push(...[...split.map(shownSplit), ...await measureRegionFit(page, within), ...smallTargets]
        .map((problem) => `${at}: ${problem}`));
    }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
  }
  return problems;
}

// S1: the AEGIS weapons line in the server's own words. On a 320 px phone at default text WebKit
// split "unavailabl / e;" and Chromium started a line with ";".
const GM_WEAPONS_RESULTS = [
  ['long-range', 'AEGIS Long Range weapons unavailable; the Admiral lost their fleet link before choosing them'],
  ['medium-range', 'AEGIS Medium Range weapons unavailable; the Executive Officer left the AEGIS console before choosing them'],
].map(([range, effect]) => ({status: 'committed', range, sourceId: 'aegis-weapons', targetId: 'aegis', bearing: null,
  contactReference: 'AEGIS weapons', effect, outcome: {damage: 0}, serverTime: STAMP}));
const GM_WEAPONS = gmState('gm-weapons', [], {live: {feed: {allPlayers: LONG_NAME_PLAYERS,
  wolfAttackState: wolfAttack('short-range', {decisionSummary: decisionSummary(), memberResults: GM_WEAPONS_RESULTS})}}});

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, the facilitator's AEGIS weapons line keeps whole words (#617)`,
    async () => {
      const problems = await gmPhoneTextProblems(engineName, GM_WEAPONS, 'section[aria-label="AEGIS weapons at each range"]');
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// S2 and P1: the GM instances module. A lane nobody holds offers Pick up; the facilitator holding
// both lanes, with a second GM joined, offers Share, Hand off and Drop for each. At 200% text on 320
// and 390 px phones "Pick up main facilitator" split "FACILI / TATOR", as its siblings and the card's
// lane labels did.
const gmInstance = (id, name, deviceLabel, responsibilities) => ({id, sessionId: 'console-text',
  uid: id === 'bridge' ? UID : `gm-${id}`, name, deviceLabel, claimedAt: STAMP, responsibilities});
const gmInstancesScene = (name, instances) => gmState(name, [], {live: {feed: {wolfAttackState: null,
  allPlayers: LONG_NAME_PLAYERS, instances}, states: [SABOTAGE_ALERTS_READY]}});
const GM_PICKUP = gmInstancesScene('gm-pickup', [gmInstance('bridge', 'Bridge', 'Tablet // Facilitator table', ['assistant'])]);
const GM_LANES = gmInstancesScene('gm-lanes', [gmInstance('bridge', 'Bridge', 'Tablet // Facilitator table', ['main', 'assistant']),
  gmInstance('tablet', 'Assistant facilitator Featherstonehaugh', 'Phone // Back of the room', [])]);

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, this GM's card and its Pick up, Share, Hand off and Drop buttons keep whole words (#617)`,
    async () => {
      const problems = [
        ...await gmPhoneTextProblems(engineName, GM_PICKUP, '.gm-instance:first-child'),
        ...await gmPhoneTextProblems(engineName, GM_LANES, '.gm-instance:first-child'),
      ];
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// P1: the second GM's card. Beside its Kick button the card's details kept about 60 px on a 320 px
// phone, so its lane labels split ("MAIN FACILITA / TOR // AVAILABL / E"), and in short landscape at
// 200% text the Kick button was cut off.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, another GM's card and its Kick button keep whole words and stay on screen (#617)`,
    async () => {
      const problems = await gmPhoneTextProblems(engineName, GM_LANES, '.gm-instance:nth-child(2)');
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// The real app shell from the Vite dev server, for scenes whose server data reaches the console by
// a listener the built app cannot be given offline (#617, 0.5.97). The session is put through the
// client's own reconciliation, as the #645 plot-views harness does; the fleet plot is served
// through the client's command transport; `attack` is the Wolf attack member view the DRADIS
// listener would deliver. Everything off the dev server's origin is refused.
async function withDevApp(run) {
  return withViteCacheServer('large-text-app-vite-', {
    configFile: resolve('vite.config.ts'), logLevel: 'error',
    server: {host: '127.0.0.1', port: 0, strictPort: false, hmr: false},
  }, async (devServer) => {
    await devServer.listen();
    return run(`http://127.0.0.1:${devServer.httpServer.address().port}`);
  });
}

async function withDevAppPage(appUrl, scene, viewport, check, {rootFontSize, engine}) {
  const context = await engine.newContext({viewport, deviceScaleFactor: 1, serviceWorkers: 'block', reducedMotion: 'reduce'});
  try {
    await context.addInitScript((size) => {
      const now = Date.now();
      localStorage.setItem('dow-new-eden-session', JSON.stringify({state: {}, version: 1}));
      localStorage.setItem('dow-new-eden-session-waiver', JSON.stringify({acknowledgedAt: now, termsVersion: 'code-of-conduct-v1'}));
      localStorage.setItem('dow-new-eden-motion-safety', JSON.stringify({choice: 'reduce', acknowledgedAt: now}));
      const apply = () => { document.documentElement.style.fontSize = size; };
      if (document.documentElement) apply();
      else new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        apply();
        observer.disconnect();
      }).observe(document, {childList: true});
    }, rootFontSize);
    await context.route('**/*', (route) => new URL(route.request().url()).origin === appUrl
      ? route.continue() : route.abort('internetdisconnected'));
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${appUrl}/`, {waitUntil: 'domcontentloaded'});
    await page.locator('[data-motion]').first().waitFor({state: 'visible', timeout: 60_000});
    await page.evaluate(async (fixture) => {
      const {useSessionStore} = await import('/src/store/useSessionStore.ts');
      const {callableCommandTransport} = await import('/src/lib/callableCommandTransport.ts');
      const send = callableCommandTransport.call.bind(callableCommandTransport);
      callableCommandTransport.call = async (callable, payload) => callable === 'readFleetGroupNavigation' && fixture.plot
        ? structuredClone(fixture.plot) : send(callable, payload);
      const {reconcileSession, initialClientSessionState} = await import('/src/lib/sessionReconciliation.ts');
      let state = initialClientSessionState(fixture.header);
      let context = {sessionId: fixture.header.id, playerUid: fixture.me.uid, gmInstanceId: fixture.gmInstance?.id, me: fixture.me,
        gmInstance: fixture.gmInstance ?? null, connection: 'connecting', sessionSnapshotFreshness: 'unknown'};
      // A facilitator fixture (`gmInstance`) has no player discovery projection.
      for (const event of [{type: 'header-snapshot', session: fixture.header}, {type: 'session-freshness', fresh: true},
        {type: 'player', player: fixture.me}, {type: 'player-freshness', fresh: true},
        ...(fixture.discovery ? [{type: 'player-discovery', projection: fixture.discovery}] : [])]) {
        const {next, signals} = reconcileSession(state, event, context);
        state = next;
        context = {...context, ...(signals.connection ? {connection: signals.connection} : {}),
          ...(signals.sessionSnapshotFreshness ? {sessionSnapshotFreshness: signals.sessionSnapshotFreshness} : {})};
      }
      const reconciled = state.session;
      // The DRADIS listener's reading, given to the mounted readout panel as its listener would.
      const deliverAttack = () => {
        const host = document.querySelector('.ship-plot__attack-readout');
        const fiberKey = host && Object.keys(host).find((key) => key.startsWith('__reactFiber$'));
        const panel = fiberKey && host[fiberKey].child;
        if (!panel || typeof panel.type !== 'function') return;
        let subscription; let reading;
        for (let hook = panel.memoizedState; hook; hook = hook.next) {
          const value = hook.memoizedState;
          if (!subscription && Array.isArray(value) && value.length === 2 && value[0] && typeof value[0] === 'object' &&
            'enabled' in value[0] && 'subscribe' in value[0]) subscription = value[0];
          else if (subscription && !reading && hook.queue && 'lastRenderedState' in hook.queue) reading = hook;
        }
        if (subscription?.enabled && reading && reading.queue.lastRenderedState?.subscription !== subscription) {
          reading.queue.dispatch({subscription, view: fixture.attack});
        }
      };
      const apply = () => {
        const store = useSessionStore.getState();
        if (store.session !== reconciled) {
          store.setIdentity(reconciled, fixture.me);
          useSessionStore.setState(fixture.gmInstance
            ? {mode: 'gm', gmInstance: fixture.gmInstance, gmAccessAuthenticatedAt: Date.now()}
            : {mode: 'console', gmInstance: null, gmAccessAuthenticatedAt: null});
        }
        if (store.connection !== 'live') store.setConnection('live');
        if (store.sessionSnapshotFreshness !== 'server') store.setSessionSnapshotFreshness('server');
        if (store.communicationError) store.setCommunicationError(null);
        if (fixture.attack) deliverAttack();
      };
      apply();
      // A facilitator's dialog closes the moment the connection drops, and the blocked network
      // drops it, so a facilitator fixture holds the live, server-fresh connection it describes.
      if (fixture.gmInstance) useSessionStore.setState({setConnection: () => {}, setSessionSnapshotFreshness: () => {}});
      // #530: about 10 s after load the blocked network takes Firestore offline, its GM discovery
      // listener gives the app the cached chart, and the app withdraws the session's GM navigation
      // revision until the server reauthorizes the facilitator, which it never can here. Every plot
      // sample is then refused and DRADIS shows no contacts. A facilitator fixture holds the server
      // chart revision it describes, as it holds the connection.
      if (fixture.gmInstance && Number.isSafeInteger(fixture.header.gmNavigationRevision)) {
        const {setSession} = useSessionStore.getState();
        useSessionStore.setState({setSession: (session) => setSession(session?.id === fixture.header.id &&
          !Number.isSafeInteger(session.gmNavigationRevision)
          ? {...session, gmNavigationRevision: fixture.header.gmNavigationRevision} : session)});
      }
      window.__largeTextKeeper = setInterval(apply, 200);
    }, scene.fixture);
    await page.evaluate((route) => { window.location.hash = route; }, scene.route);
    await page.locator(scene.ready).first().waitFor({state: 'visible', timeout: 30_000});
    await page.evaluate(() => document.fonts.ready);
    await check(page);
    assert.deepEqual(pageErrors, [], `${scene.name} raised page errors`);
  } finally {
    await context.close();
  }
}

// #617 (0.5.97, from the #596 range-wait lane): at 320 px with 200% text the zoomed DRADIS's Wolf
// attack readout was cramped. Its height allowance was set in rem, so it shrank to 164px as the
// text grew: the readout's header spilled out of its frame over the plot and its committed readings
// had almost no room. Zoomed, the readout stays on screen, holds its header, leaves its readings
// room for a few lines, and overlaps neither Close DRADIS, the DRADIS label, the galactic
// coordinates nor the orientation compass.
const ATTACK_STAMP = '2026-12-04T12:00:00.000Z';
const DRADIS_ATTACK_SCENE = {name: 'dradis-attack-readout', route: '/ships/shepherd/roles/shepherd-scientist',
  ready: '.ship-plot[data-aboard="true"] .wolf-attack-dradis', fixture: {
    header: {id: 'console-text', name: 'Console text review', joinCode: '6171', phase: 'active', ownerUid: 'console-text-gm',
      createdAt: ATTACK_STAMP, updatedAt: ATTACK_STAMP, currentTurn: 2, chartId: 'A', fleetPartitionRevision: 1,
      activeRoleIds: ['admiral', 'wing-commander', 'shepherd-scientist'], activeVesselIds: ['aegis', 'shepherd']},
    me: {uid: UID, sessionId: 'console-text', displayName: 'Text reviewer', role: 'player', joinedAt: ATTACK_STAMP,
      connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'shepherd-scientist', seatId: 'shepherd-scientist',
      activeConsoleRoleId: 'shepherd-scientist'},
    discovery: {groupId: 'fleet-1', fleetGroupVesselIds: ['aegis', 'shepherd'], shipId: 'shepherd', currentCoordinate: '0000',
      knownCoordinates: ['0000'], knownSystems: {'system-01': '0000'}, pursuitDistance: 1, pursuitValue: 3, navigationLogs: [], revision: 2},
    plot: {groupId: 'fleet-1', sampledAt: ATTACK_STAMP, navigationRevision: 2, fleetPartitionRevision: 1,
      ships: [{shipId: 'aegis', fleetGroupId: 'fleet-1', coordinate: '0000'}, {shipId: 'shepherd', fleetGroupId: 'fleet-1', coordinate: '0000'}],
      transits: [], dockedShuttles: []},
    attack: {type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 'console-text', attackId: 'console-text-attack',
      turn: 2, revision: 4, status: 'declared', phase: 'active', currentStep: 'boarding', range: null,
      deadlineAt: '2026-12-04T12:20:00.000Z', serverTime: ATTACK_STAMP, visibility: 'members',
      redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [{range: 'long', sourceId: 'aegis-weapons', targetId: 'aegis', bearing: 40, contactReference: 'Wolf contact 1',
        effect: 'AEGIS Long Range weapons unavailable; the Executive Officer left the AEGIS console before choosing them',
        outcome: {damage: 0}, serverTime: ATTACK_STAMP}]},
  }};

async function attackReadoutProblems(page) {
  return page.evaluate(() => {
    const plot = document.querySelector('.ship-plot[data-aboard="true"]');
    const readout = plot.querySelector('.wolf-attack-dradis');
    const header = readout.querySelector('.wolf-attack-dradis__header');
    const readings = readout.querySelector('.wolf-attack-dradis__readings');
    const box = readout.getBoundingClientRect();
    const problems = [];
    if (box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) {
      problems.push(`the readout spans ${Math.round(box.left)}-${Math.round(box.right)} x ${Math.round(box.top)}-${Math.round(box.bottom)}px, off the screen`);
    }
    const headerBox = header.getBoundingClientRect();
    if (headerBox.bottom > box.bottom + 0.5) {
      problems.push(`its header ends at ${Math.round(headerBox.bottom)}px, below the readout's frame (${Math.round(box.bottom)}px)`);
    }
    const line = parseFloat(getComputedStyle(readings).lineHeight);
    const room = Math.min(readings.getBoundingClientRect().bottom, box.bottom) - Math.max(readings.getBoundingClientRect().top, headerBox.bottom);
    if (room < 3 * line - 0.5) problems.push(`its readings get ${Math.round(room)}px, under three ${Math.round(line)}px lines`);
    const overlaps = (one, two) => one.left < two.right - 0.5 && two.left < one.right - 0.5 && one.top < two.bottom - 0.5 && two.top < one.bottom - 0.5;
    for (const [name, selector] of [['Close DRADIS', '.ship-plot__close'], ['the DRADIS label', '.ship-plot__label'],
      ['the galactic coordinates', '.ship-plot__galactic-coordinate'], ['the orientation compass', '.ship-plot__compass']]) {
      const other = plot.querySelector(selector);
      if (!other) { problems.push(`${name} is not shown`); continue; }
      const otherBox = other.getBoundingClientRect();
      if (overlaps(box, otherBox)) {
        problems.push(`the readout (${Math.round(box.top)}-${Math.round(box.bottom)}px) overlaps ${name} (${Math.round(otherBox.top)}-${Math.round(otherBox.bottom)}px)`);
      }
    }
    return problems;
  });
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the zoomed DRADIS's Wolf attack readout holds its header and readings and overlaps no DRADIS control on phones and in short landscape at default and 200% text (#617)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        for (const [viewport, rootFontSize] of [[{width: 320, height: 740}, '16px'], [{width: 320, height: 740}, '32px'],
          [PHONE, '32px'], [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']]) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withDevAppPage(appUrl, DRADIS_ATTACK_SCENE, viewport, async (page) => {
            await page.getByRole('button', {name: 'Zoom into DRADIS panel'}).click();
            await page.getByRole('button', {name: 'Close DRADIS'}).waitFor({state: 'visible', timeout: 10_000});
            await page.locator('.ship-plot[data-expanded="true"] .wolf-attack-dradis').waitFor({state: 'visible', timeout: 10_000});
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            await page.screenshot({path: `${EVIDENCE}/dradis-attack-readout-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...(await attackReadoutProblems(page)).map((problem) => `${at}: ${problem}`));
          }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
        }
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99, from the tooling lane's emulator probe of the facilitator's Fleet DRADIS dialog):
// on a 320 px phone with 200% text the DRADIS label, the galactic coordinates, the orientation
// compass and the airspace clock lay over the globe, the docked craft named under AEGIS ran past
// the plot's right edge, and the ICEBREAKER perspective button was cut off at the dialog's edge
// ("ICEBREAKE"). Checked in the real app shell, with the eight-player fleet, its docked craft and
// fighter wings served to the facilitator's DRADIS through the command transport and a held
// airspace clock. On 320 and 390 px phones at 200% text: no readout or instrument lies over the
// globe; every return's name, the centre ship's and its docked craft included, lies inside the
// plot in whole words, clear of every readout and instrument; each perspective control is whole,
// at least 44px square, inside the screen and reached by the keyboard on screen; nothing scrolls
// sideways; and Close DRADIS is on screen and closes the dialog from the keyboard. On a wide desktop and a short landscape phone, at default
// and 200% text, the names, the controls, Close DRADIS and the sideways scroll keep that standard,
// and the globe keeps at least three quarters of the plot's short side. No name is hidden or set
// smaller than at the default text size to make it fit.
// Round 2: in short landscape at 200% text the orientation compass covered Close DRADIS, the DRADIS
// label and the galactic coordinates, and the airspace clock lay over the globe. There too no
// readout lies over the globe; at every size no readout or instrument covers another or Close
// DRADIS, and nothing is drawn over Close DRADIS. And the console behind the dialog no longer shows
// through it: a white layer slipped under the dialog's backdrop changes none of the dialog's pixels.
const GM_DRADIS_STAMP = '2026-12-05T12:00:00.000Z';
const GM_DRADIS_SHIPS = ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
const GM_DRADIS_FIXTURE = {
  header: {id: 'console-text', name: 'Console text review', joinCode: '6172', phase: 'active', ownerUid: UID,
    createdAt: GM_DRADIS_STAMP, updatedAt: GM_DRADIS_STAMP, currentTurn: 2, chartId: 'A', fleetPartitionRevision: 1,
    gmNavigationRevision: 2,
    activeRoleIds: ['admiral', 'wing-commander', 'icebreaker-miner', 'shepherd-scientist', 'quellon-explorer',
      'refinery-124-pdf-colonel', 'joint-engineering-quellon-refinery', 'joint-engineering-shepherd-icebreaker'],
    activeVesselIds: GM_DRADIS_SHIPS,
    // A facilitator's emergency hold: the longest airspace clock, and one that does not tick.
    turnPhase: {turn: 2, teamPhaseEndsAt: '2026-12-05T12:05:00.000Z', openAirspaceEndsAt: '2026-12-05T12:20:00.000Z',
      airspace: {state: 'restricted', tickerActive: false, pressAccess: false},
      timerPause: {window: 'restricted', remainingMs: 295_000, pausedAt: '2026-12-05T12:00:05.000Z'}}},
  me: {uid: UID, sessionId: 'console-text', displayName: 'Text facilitator', role: 'gm', joinedAt: GM_DRADIS_STAMP, connected: true},
  gmInstance: {id: 'bridge', sessionId: 'console-text', uid: UID, claimedAt: GM_DRADIS_STAMP},
  plot: {groupId: 'fleet-1', sampledAt: GM_DRADIS_STAMP, navigationRevision: 2, fleetPartitionRevision: 1,
    ships: GM_DRADIS_SHIPS.map((shipId) => ({shipId, fleetGroupId: 'fleet-1', coordinate: '0000'})),
    dockedShuttles: [['snn-press-shuttle', 'aegis'], ['starlight', 'aegis'], ['highwall', 'icebreaker'],
      ['endeavour', 'shepherd'], ['hummingbird', 'quellon'], ['chepu', 'refinery-124']]
      .map(([shuttleId, hostShipId]) => ({shuttleId, fleetGroupId: 'fleet-1', hostShipId})),
    dockedFighterWings: [['fighter-wing-alpha', 'aegis'], ['fighter-wing-bravo', 'aegis'], ['pdf-escort-fighter-wing', 'refinery-124']]
      .map(([wingId, hostShipId]) => ({wingId, fleetGroupId: 'fleet-1', hostShipId})),
    transits: []},
};
// #530 (0.6.3): each page's session is created a minute before it opens, so the plot's ambient return (two minutes
// in every 20 to 30 after creation) cannot appear while it is measured; see gmFleetDradisAmbientProblem.
const GM_DRADIS_SCENE = {name: 'gm-fleet-dradis', route: '/gm', ready: '.gm-console .ship-console__name',
  get fixture() {
    return {...GM_DRADIS_FIXTURE, header: {...GM_DRADIS_FIXTURE.header, createdAt: new Date(Date.now() - 60_000).toISOString()}};
  }};
const GM_DRADIS_READOUTS = '.dradis-label, .ship-plot__galactic-coordinate, .turn-phase-timer, .ship-plot__close, .gm-dradis__ships button';
const GM_DRADIS_NAMES = '.contact-plot__tag, .contact-plot__origin';

// #530 (0.6.3): the plot adds an ambient return for two minutes in every 20 to 30 after the session's
// creation, on the real clock (src/components/ambientDradisContact.ts). With a creation time fixed in the past,
// about one opening in ten met that fifth return, and the wait for exactly four contacts below ran out (CI run
// 48842974301, draft #689 on 2026-12-10). The fixture's session is created moments before each page, so no ambient
// return can appear while the plot is measured.
async function gmFleetDradisAmbientProblem(page) {
  return page.evaluate(async () => {
    const {useSessionStore} = await import('/src/store/useSessionStore.ts');
    const {ambientDradisOccurrence, nextAmbientDradisChange, AMBIENT_CONTACT_MIN_INTERVAL_MS} =
      await import('/src/components/ambientDradisContact.ts');
    const session = useSessionStore.getState().session;
    const now = Date.now();
    const age = now - Date.parse(session?.createdAt ?? '');
    const next = (nextAmbientDradisChange(session, now) ?? Infinity) - now;
    if (!(age >= 0 && age < AMBIENT_CONTACT_MIN_INTERVAL_MS - 10 * 60_000)) {
      return `the facilitator's session was created ${Math.round(age / 60_000)} min before DRADIS opened, so the ` +
        'plot\'s ambient return can appear while it is measured';
    }
    if (ambientDradisOccurrence(session, now) || next < 10 * 60_000) {
      return `the plot's ambient return is up or due within ${Math.round(next / 1000)} s`;
    }
    return null;
  });
}

async function openGmFleetDradis(page) {
  const ambient = await gmFleetDradisAmbientProblem(page);
  assert.equal(ambient, null, ambient);
  await page.getByRole('button', {name: 'Zoom into DRADIS panel'}).first().click();
  await page.getByRole('dialog', {name: 'Fleet DRADIS'}).waitFor({state: 'visible', timeout: 10_000});
  // Every ship and the docked craft under AEGIS are on the plot before anything is measured.
  await page.waitForFunction(() => document.querySelectorAll('.gm-dradis-modal .contact-plot__contact').length === 4
    && document.querySelectorAll('.gm-dradis-modal .contact-plot__origin .contact-plot__docked-craft').length === 4
    && document.querySelector('.gm-dradis-modal .turn-phase-timer'), null, {timeout: 20_000}).catch(async (error) => {
    // A timeout names what the plot showed instead, so a stall can be told from a lost chart.
    const shown = await page.evaluate(() => {
      const modal = document.querySelector('.gm-dradis-modal');
      const contacts = [...modal?.querySelectorAll('.contact-plot__contact') ?? []];
      return `${contacts.length} contacts (${contacts.filter((contact) => contact.dataset.ambient === 'true').length} ambient), ` +
        `${modal?.querySelectorAll('.contact-plot__origin .contact-plot__docked-craft').length ?? 0} docked craft, ` +
        `airspace clock ${modal?.querySelector('.turn-phase-timer') ? 'shown' : 'missing'}`;
    }).catch(() => 'nothing readable');
    throw new Error(`Fleet DRADIS did not show 4 contacts, 4 docked craft and the airspace clock: it showed ${shown}`,
      {cause: error});
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

function gmFleetDradisLayoutProblems(page, phone, offGlobe) {
  return page.evaluate(({phone, offGlobe}) => {
    const problems = [];
    const modal = document.querySelector('.gm-dradis-modal');
    if (!modal) return ['the Fleet DRADIS dialog is not open'];
    const plot = modal.querySelector('.ship-plot');
    const field = modal.querySelector('.contact-plot');
    const rig = modal.querySelector('.contact-plot__rig');
    const span = (box) => `${Math.round(box.left)}-${Math.round(box.right)} x ${Math.round(box.top)}-${Math.round(box.bottom)}`;
    const textLines = (element) => {
      const lines = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.data.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        lines.push(...[...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5)
          .map((rect) => ({rect, text: node.data.trim()})));
      }
      return lines;
    };
    const globe = rig.getBoundingClientRect();
    const plotBox = plot.getBoundingClientRect();
    const fieldBox = field.getBoundingClientRect();
    const short = Math.min(plotBox.width, plotBox.height);
    // The globe is the circle the rig's square holds.
    const cx = (globe.left + globe.right) / 2;
    const cy = (globe.top + globe.bottom) / 2;
    const radius = Math.min(globe.width, globe.height) / 2;
    const overGlobe = (rect) => {
      const x = Math.max(rect.left, Math.min(cx, rect.right));
      const y = Math.max(rect.top, Math.min(cy, rect.bottom));
      return Math.hypot(x - cx, y - cy) < radius - 1;
    };
    if (offGlobe) {
      // Text readouts by their lines; the framed instruments and Close DRADIS by their frames.
      for (const [name, selector, framed] of [['the DRADIS label', '.dradis-label', false],
        ['the galactic coordinates', '.ship-plot__galactic-coordinate', false], ['the airspace clock', '.turn-phase-timer', true],
        ['the orientation compass', '.ship-plot__compass', true], ['Close DRADIS', '.ship-plot__close', true]]) {
        const element = plot.querySelector(selector);
        if (!element) { problems.push(`${name} is not shown`); continue; }
        const over = framed ? [element.getBoundingClientRect()].filter(overGlobe)
          : textLines(element).filter(({rect}) => overGlobe(rect)).map(({rect}) => rect);
        if (over.length > 0) problems.push(`${name} lies over the globe (${over.map(span).join(', ')} over ${span(globe)})`);
      }
    }
    if (!phone && Math.min(globe.width, globe.height) < 0.75 * short) {
      problems.push(`the globe is ${Math.round(Math.min(globe.width, globe.height))}px, under three quarters of the plot's ${Math.round(short)}px short side`);
    }
    // Every return's name lies inside the plot, and on the screen.
    const inside = {left: Math.max(fieldBox.left, plotBox.left, 0), right: Math.min(fieldBox.right, plotBox.right, innerWidth),
      top: Math.max(fieldBox.top, plotBox.top), bottom: Math.min(fieldBox.bottom, plotBox.bottom)};
    // ... shown, and never smaller than at the least default text size: a return's 0.45rem name, the centre
    // ship's 0.56rem name and the docked craft under each at 0.86em of it, at a 16px root.
    for (const [selector, least] of [['.contact-plot__tag', 7.2], ['.contact-plot__tag .contact-plot__docked-craft', 6.19],
      ['.contact-plot__origin', 8.96], ['.contact-plot__origin > .contact-plot__docked-craft', 7.7]]) {
      for (const name of modal.querySelectorAll(selector)) {
        const style = getComputedStyle(name);
        const text = name.textContent.trim();
        if (style.visibility !== 'visible' || style.display === 'none' || Number(style.opacity) < 0.5 || name.getClientRects().length === 0) {
          problems.push(`"${text}" is not shown`);
        }
        if (parseFloat(style.fontSize) < least - 0.05) problems.push(`"${text}" is set at ${style.fontSize}, under its ${least}px default-text size`);
      }
    }
    // ... and no readout or instrument covers any of it.
    const instruments = [['the DRADIS label', '.dradis-label'], ['the galactic coordinates', '.ship-plot__galactic-coordinate'],
      ['the airspace clock', '.turn-phase-timer'], ['the orientation compass', '.ship-plot__compass'], ['Close DRADIS', '.ship-plot__close']]
      .flatMap(([label, selector]) => [...plot.querySelectorAll(selector)].map((element) => [label, element.getBoundingClientRect()]));
    // No readout or instrument covers another, or Close DRADIS.
    const overlaps = (one, two) => one.left < two.right - 0.5 && two.left < one.right - 0.5 && one.top < two.bottom - 0.5 && two.top < one.bottom - 0.5;
    instruments.forEach(([label, box], index) => {
      for (const [other, otherBox] of instruments.slice(index + 1)) {
        if (overlaps(box, otherBox)) problems.push(`${label} (${span(box)}) and ${other} (${span(otherBox)}) overlap`);
      }
    });
    for (const name of modal.querySelectorAll('.contact-plot__tag, .contact-plot__origin')) {
      for (const {rect, text} of textLines(name)) {
        if (rect.left < inside.left - 0.5 || rect.right > inside.right + 0.5 || rect.top < inside.top - 0.5 || rect.bottom > inside.bottom + 0.5) {
          problems.push(`"${text}" (${span(rect)}) runs outside the plot (${span(inside)})`);
        }
        for (const [label, box] of instruments) {
          if (overlaps(rect, box)) {
            problems.push(`"${text}" (${span(rect)}) lies under ${label} (${span(box)})`);
          }
        }
      }
    }
    // Each perspective control is whole, a 44px touch target and inside the screen and the dialog.
    const dialog = modal.getBoundingClientRect();
    for (const button of modal.querySelectorAll('.gm-dradis__ships button')) {
      const box = button.getBoundingClientRect();
      const name = button.textContent.trim();
      if (box.width < 44 || box.height < 44) problems.push(`${name} is ${Math.round(box.width)}x${Math.round(box.height)}px, under 44px`);
      if (box.left < Math.max(0, dialog.left) - 0.5 || box.right > Math.min(innerWidth, dialog.right) + 0.5) {
        problems.push(`${name} spans ${Math.round(box.left)}-${Math.round(box.right)}px, past the screen or the dialog`);
      }
      if (button.scrollWidth > button.clientWidth + 1) problems.push(`${name} shows ${button.clientWidth}px of ${button.scrollWidth}px`);
    }
    const close = plot.querySelector('.ship-plot__close');
    const closeBox = close?.getBoundingClientRect();
    if (!closeBox || closeBox.left < -0.5 || closeBox.right > innerWidth + 0.5 || closeBox.top < -0.5 || closeBox.width < 44 || closeBox.height < 44) {
      problems.push(`Close DRADIS is not a whole 44px control on the screen (${closeBox ? span(closeBox) : 'missing'})`);
    } else {
      // Nothing is drawn over Close DRADIS: its centre and each corner, 3px in, hit the control.
      const {left, right, top, bottom} = closeBox;
      for (const [x, y] of [[(left + right) / 2, (top + bottom) / 2], [left + 3, top + 3], [right - 3, top + 3], [left + 3, bottom - 3], [right - 3, bottom - 3]]) {
        const hit = document.elementFromPoint(x, y);
        if (y < innerHeight && !close.contains(hit)) {
          problems.push(`Close DRADIS is covered at ${Math.round(x)},${Math.round(y)} by ${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}` : 'nothing'}`);
        }
      }
    }
    if (document.documentElement.scrollWidth > innerWidth) problems.push(`the page scrolls ${document.documentElement.scrollWidth - innerWidth}px sideways`);
    if (modal.scrollWidth > modal.clientWidth + 1) problems.push(`the dialog hides ${modal.scrollWidth - modal.clientWidth}px sideways`);
    return problems;
  }, {phone, offGlobe});
}

// The console behind the dialog does not show through it: a white layer put between the console and
// the dialog's backdrop changes almost none of the screen's pixels (a 97% backdrop lifts every
// uncovered pixel by about 8 levels; a little room is left for a contact fading between the shots).
async function gmFleetDradisBleedProblems(page) {
  const shot = async () => decodePng(await page.screenshot());
  const before = await shot();
  await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.id = 'gm-dradis-bleed-probe';
    probe.style.cssText = 'position: fixed; inset: 0; z-index: 78; background: #fff; pointer-events: none';
    document.body.append(probe);
  });
  const after = await shot();
  await page.evaluate(() => document.getElementById('gm-dradis-bleed-probe')?.remove());
  const changed = before.filter((pixel, index) => pixel.some((value, channel) => Math.abs(value - after[index][channel]) >= 4)).length;
  return changed > 0.01 * before.length
    ? [`the console shows through the dialog: a white layer behind its backdrop changes ${(100 * changed / before.length).toFixed(1)}% of the screen's pixels`]
    : [];
}

// The keyboard reaches every perspective control on screen, then Close DRADIS, which closes the dialog.
async function gmFleetDradisKeyboardProblems(page, engineName) {
  const problems = [];
  const wanted = new Set(['AEGIS', 'Icebreaker', 'Shepherd', 'Quellon', 'Refinery 124'].map((ship) => `View DRADIS from ${ship}`));
  const reached = new Set();
  let closeReached = false;
  for (let press = 0; press < 30 && !closeReached; press += 1) {
    await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement;
      const box = element?.getBoundingClientRect();
      return element ? {label: element.getAttribute('aria-label') ?? element.textContent.trim(),
        inDialog: Boolean(element.closest('.gm-dradis-modal')),
        onScreen: box.left >= -0.5 && box.right <= innerWidth + 0.5 && box.top >= -0.5 && box.bottom <= innerHeight + 0.5} : null;
    });
    if (!focused?.inDialog) { problems.push(`Tab left the dialog for "${focused?.label}"`); break; }
    if (wanted.has(focused.label)) {
      reached.add(focused.label);
      if (!focused.onScreen) problems.push(`"${focused.label}" has keyboard focus off the screen`);
    }
    if (focused.label === 'Close DRADIS' && reached.size === wanted.size) closeReached = true;
  }
  for (const label of wanted) if (!reached.has(label)) problems.push(`the keyboard never reaches "${label}"`);
  if (!closeReached) { problems.push('the keyboard never reaches Close DRADIS after the perspectives'); return problems; }
  await page.keyboard.press('Enter');
  try {
    await page.getByRole('dialog', {name: 'Fleet DRADIS'}).waitFor({state: 'detached', timeout: 5_000});
  } catch { problems.push('Close DRADIS from the keyboard leaves the dialog open'); }
  return problems;
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the facilitator's Fleet DRADIS dialog keeps its readouts off the globe, its names inside the plot and every perspective control whole and reachable on 320 and 390 px phones at 200% text, keeps its readouts apart and off the globe in short landscape at 200% text, and hides the console behind it (#617)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        for (const [viewport, rootFontSize, phone] of [[NARROW_PHONE, '32px', true], [PHONE, '32px', true],
          [DESKTOP, '16px', false], [DESKTOP, '32px', false], [SHORT_LANDSCAPE, '16px', false], [SHORT_LANDSCAPE, '32px', false]]) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
            await openGmFleetDradis(page);
            await page.screenshot({path: `${EVIDENCE}/gm-fleet-dradis-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            // On phones, and in short landscape at 200% text, no readout lies over the globe.
            const offGlobe = phone || (viewport === SHORT_LANDSCAPE && rootFontSize === '32px');
            const layout = await gmFleetDradisLayoutProblems(page, phone, offGlobe);
            const splits = unhyphenatedSplits([
              ...await measureWordBreaks(page, GM_DRADIS_READOUTS, '.gm-dradis-modal'),
              ...(phone ? await measureWordBreaks(page, GM_DRADIS_NAMES, '.gm-dradis-modal') : []),
            ]).map(shownSplit);
            const bleed = await gmFleetDradisBleedProblems(page);
            const keyboard = await gmFleetDradisKeyboardProblems(page, engineName);
            problems.push(...[...layout, ...splits, ...bleed, ...keyboard].map((problem) => `${at}: ${problem}`));
          }, {rootFontSize, engine: engineName === 'chromium' ? browser : webkitBrowser});
        }
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.97, found in #645 round 3): in WebKit on a 320 px phone with 200% text, the
// elected President's office scrolled 94px sideways: the President workspace's heading and
// paragraphs reached x = 414, wherever the President stood. The Dione President station
// shows the same workspace. Checked in the real app shell in both engines, on phones, a wide
// desktop and a short landscape phone, at default and 200% text, with the longest record
// choice chosen: nothing reaches past the screen, words stay whole, each select shows its
// whole choice, and the route keeps a visible, focusable way back.
const presidentSession = (roleId) => {
  const state = preparedSession(roleId);
  return {...state, session: {...state.session, currentMemberIsPresident: true,
    activeRoleIds: ['admiral', 'dione-captain', 'dione-president', 'icebreaker-captain'],
    activeVesselIds: ['aegis', 'dione', 'icebreaker'], shipUnrest: {icebreaker: 2}}};
};
const PRESIDENT_PAGES = [
  {name: 'president-office', route: '/president', state: presidentSession('icebreaker-captain'),
    ready: '.president-office .president-workspace', back: {name: 'Back to stations'}},
  {name: 'dione-president-console', route: '/ships/dione/roles/dione-president', state: presidentSession('dione-president'),
    ready: '.console-workspace .president-workspace', back: {name: /view ship consoles/i}},
];
const PRESIDENT_VIEWPORTS = [NARROW_PHONE, PHONE, DESKTOP, {width: 844, height: 390}];

async function presidentWorkspaceProblems(engine, engineName) {
  const problems = [];
  for (const target of PRESIDENT_PAGES) {
    for (const viewport of PRESIDENT_VIEWPORTS) {
      for (const rootFontSize of ['16px', '32px']) {
        await withConsolePage(target, viewport, async (page) => {
          const at = `${engineName} ${target.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
          // The longest record choice, chosen the way a player's pick reaches React.
          await page.evaluate(async () => {
            const select = document.querySelector('#president-action-kind');
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'address');
            select.dispatchEvent(new Event('change', {bubbles: true}));
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          });
          await page.screenshot({path: `${EVIDENCE}/${target.name}-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
          const {scroll, reaching} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: scrolls ${scroll}px sideways (${reaching.slice(0, 6).join('; ')})`);
          const splits = unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.president-office, .president-workspace'));
          if (splits.length > 0) problems.push(`${at}: splits ${splits.slice(0, 6).map(shownSplit).join('; ')}`);
          problems.push(...(await measureChosenText(page, '.president-workspace')).map((problem) => `${at}: ${problem}`));
          const back = page.getByRole('link', target.back).first();
          if (!(await back.isVisible())) problems.push(`${at}: no visible way back`);
          else {
            await back.focus();
            if (!(await back.evaluate((element) => element === document.activeElement))) problems.push(`${at}: the way back takes no focus`);
          }
        }, {rootFontSize, engine});
      }
    }
  }
  return problems;
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} with default and 200% text on phones, a wide desktop and a short landscape phone, the President's office and the Dione President console keep the President workspace on screen in whole words (#617)`,
    async () => {
      const problems = await presidentWorkspaceProblems(engineName === 'chromium' ? browser : webkitBrowser, engineName);
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 player phone lane): at 320 px with 200% text the replacement
// station kept its full desktop gutters, page and panel, so its workspace was about 180 px wide
// and its title, telemetry labels and notes split mid-word ("COMMANDE / R", "ASSIGNME / NT").
// On 320 and 390 px phones at default and 200% text the station keeps whole words.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the replacement station keeps whole words (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(WOLF_COMMANDER_STATION, viewport, async (page) => {
            await page.locator('.replacement-role-workspace .console-workspace').scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/replacement-words-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.replacement-role-workspace'))
              .map((split) => `${at}: ${shownSplit(split)}`));
            const {scroll} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 player phone lane): the Icebreaker ration table scrolls sideways
// inside its own frame on phones at 200% text, but WebKit gives such a frame no keyboard focus,
// so Safari's Option-Tab passed it by and a keyboard-only reader could never see its last
// columns. Where the table scrolls, the keyboard reaches its frame and the arrow keys scroll it;
// where it fits (a desktop at default text), the frame costs no Tab stop.
async function tabToRationTable(page, engineName) {
  await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
  for (let press = 0; press < 120; press += 1) {
    await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
    if (await page.evaluate(() => Boolean(document.activeElement?.closest('.aegis-ration-table')))) return true;
  }
  return false;
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the keyboard reaches and scrolls the Icebreaker ration table only where it scrolls (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [PHONE, '32px'], [DESKTOP, '16px']]) {
        const at = `${viewport.width}px root ${rootFontSize}`;
        await withConsolePage(ICEBREAKER_PAGE, viewport, async (page) => {
          const overflow = await page.evaluate(() => {
            const frame = document.querySelector('.aegis-ration-table');
            return frame.scrollWidth - frame.clientWidth;
          });
          const reached = await tabToRationTable(page, engineName);
          if (overflow <= 1) {
            if (reached) problems.push(`${at}: the table fits, yet its frame takes a Tab stop`);
            return;
          }
          if (!reached) { problems.push(`${at}: the table hides ${overflow}px, and the keyboard never reaches it`); return; }
          // WebKit animates keyboard scrolling and drops a key pressed mid-animation (and the first
          // after focus), so each press waits for the frame to settle.
          for (let press = 0; press < 12; press += 1) {
            await page.keyboard.press('ArrowRight');
            await page.waitForTimeout(150);
            if (await page.evaluate(() => document.querySelector('.aegis-ration-table').scrollLeft) >= 1) break;
          }
          await page.screenshot({path: `${EVIDENCE}/ration-keyboard-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const scrolled = await page.evaluate(() => document.querySelector('.aegis-ration-table').scrollLeft);
          if (scrolled < 1) problems.push(`${at}: the arrow keys leave the table at its start (${overflow}px hidden)`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 player phone lane): at 1024x768 with 200% text a ship or shuttle
// console's workspace is about 537px wide, under the 600px where its header takes one column,
// so the header kept two columns 1024px wide and its telemetry ran about 550px past the
// workspace (the replacement station alone had been fixed). Each console workspace header stays
// inside its workspace at enlarged text, and at default text on a wide desktop it keeps its two
// columns.
const WORKSPACE_HEADER_PAGES = [AEGIS_CONSOLE, PAGES[2], ICEBREAKER_PAGE, PAGES[0], WING_COMMANDER_PAGE];

const headerPastWorkspace = (page) => page.evaluate(() => [...document.querySelectorAll('.console-workspace')].flatMap((workspace) => {
  const edge = workspace.getBoundingClientRect();
  return [...workspace.querySelectorAll('.console-workspace__header *')]
    .map((element) => ({element, box: element.getBoundingClientRect()}))
    .filter(({box}) => box.width > 2 && (box.right > edge.right + 0.5 || box.left < edge.left - 0.5))
    .slice(0, 2)
    .map(({element, box}) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} "${
      element.textContent.trim().replace(/\s+/g, ' ').slice(0, 24)}" spans ${Math.round(box.left)}-${Math.round(box.right)}px, past the workspace (${Math.round(edge.left)}-${Math.round(edge.right)}px)`);
}));

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at 1024x768 and 1440x900 with 200% text, every console workspace header stays inside its workspace, and keeps two columns at default text on a wide desktop (#617)`,
    async () => {
      const problems = [];
      for (const target of WORKSPACE_HEADER_PAGES) {
        for (const [viewport, rootFontSize] of [[{width: 1024, height: 768}, '32px'], [DESKTOP, '32px'], [DESKTOP, '16px']]) {
          const at = `${target.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withConsolePage(target, viewport, async (page) => {
            if (target === AEGIS_CONSOLE) {
              await page.screenshot({path: `${EVIDENCE}/workspace-header-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            }
            problems.push(...(await headerPastWorkspace(page)).map((problem) => `${at}: ${problem}`));
            if (rootFontSize === '16px') {
              const columns = await page.evaluate(() => getComputedStyle(document.querySelector('.console-workspace__header')).gridTemplateColumns.split(' ').length);
              if (columns !== 2) problems.push(`${at}: the header takes ${columns} column(s) at default text`);
            }
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 player phone lane): every Back control keeps a scroll margin that
// clears the fixed app header. In short landscape during live play the header scrolls away and
// only the ticker stays pinned, and at 200% text that margin (about 259px) and the control no
// longer fit below the ticker: moving back to the control from further down the page left it
// cut off at the bottom of an 844x390 view on the ship console, the ship role list and a
// replacement station (the /brief control alone had been fixed). Reached backwards with the
// keyboard, each Back control is fully in view and clear of the ticker.
const SHORT_LANDSCAPE_BACKS = [
  {name: 'ship-console', route: '/ships/aegis/roles/admiral', state: liveSession('admiral'), ready: '.ship-console__back'},
  {name: 'ship-role-list', route: '/ships/aegis/roles', state: liveSession('admiral'), ready: '.session-mode__back'},
  WOLF_COMMANDER_STATION,
];

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at 844x390 with default and 200% text, moving back to a Back control from further down brings it fully into view below the ticker (#617)`,
    async () => {
      const problems = [];
      for (const target of SHORT_LANDSCAPE_BACKS) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${target.name} root ${rootFontSize}`;
          await withConsolePage(target, SHORT_LANDSCAPE, async (page) => {
            await applyLiveState(page, {});
            const ready = await page.evaluate(async () => {
              const back = document.querySelector('.ship-console__back, .session-mode__back');
              if (!back) return false;
              const stops = [...document.querySelectorAll('a[href], button:not([disabled]), select, textarea, input, [tabindex="0"]')]
                .filter((element) => element.checkVisibility());
              scrollTo(0, document.documentElement.scrollHeight);
              await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
              const next = stops[stops.indexOf(back) + 1];
              if (next) next.focus({preventScroll: true});
              else document.activeElement?.blur();
              return true;
            });
            if (!ready) { problems.push(`${at}: no Back control is shown`); return; }
            await page.keyboard.press(engineName === 'webkit' ? 'Shift+Alt+Tab' : 'Shift+Tab');
            await page.waitForTimeout(300);
            await page.screenshot({path: `${EVIDENCE}/back-focus-${target.name}-${engineName}-844x390-root${parseInt(rootFontSize, 10)}.png`});
            const box = await page.evaluate(() => {
              const focused = document.activeElement;
              const rect = focused.getBoundingClientRect();
              return {back: focused.matches('.ship-console__back, .session-mode__back'), top: rect.top, bottom: rect.bottom, height: rect.height};
            });
            if (!box.back) { problems.push(`${at}: moving back did not reach the Back control`); return; }
            if (box.top < -0.5 || box.bottom > SHORT_LANDSCAPE.height + 0.5) {
              problems.push(`${at}: the focused Back control spans ${Math.round(box.top)}-${Math.round(box.bottom)}px in a ${SHORT_LANDSCAPE.height}px view ` +
                `(${Math.round(Math.max(0, Math.min(box.bottom, SHORT_LANDSCAPE.height) - Math.max(box.top, 0)))} of ${Math.round(box.height)}px shown)`);
            }
            const covered = await underTicker(page);
            if (covered) problems.push(`${at}: ${covered}`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 President office lane): with 200% text the office header's intro
// paragraph and the visit section's "Ship to visit" label kept the full body size (32px), larger
// than the President workspace's own labels and paragraphs. "Ship to visit" reads as the
// workspace's other field labels do at every size, and on phones the intro is no larger than the
// workspace's own paragraphs.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones and a wide desktop at default and 200% text, the President office's intro and "Ship to visit" label read at the workspace's own sizes (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE, DESKTOP]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(PRESIDENT_PAGES[0], viewport, async (page) => {
            const sizes = await page.evaluate(() => {
              const size = (selector) => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
              return {intro: size('.president-office__header p:last-child'), visit: size('.president-workspace__visit > label'),
                field: size('.president-workspace form > label'), paragraph: size('.president-workspace > header > p:last-child')};
            });
            if (Math.abs(sizes.visit - sizes.field) > 0.1) {
              problems.push(`${at}: "Ship to visit" reads ${sizes.visit}px, the workspace's field labels ${sizes.field}px`);
            }
            if (viewport.width < DESKTOP.width && sizes.intro > sizes.paragraph + 0.1) {
              problems.push(`${at}: the office intro reads ${sizes.intro}px, larger than the workspace's ${sizes.paragraph}px paragraphs`);
            }
            if (viewport.width === NARROW_PHONE.width) {
              await page.screenshot({path: `${EVIDENCE}/president-office-sizes-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
            }
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the #645 passenger console lane): on the ship role list between 960 and
// about 1180px wide, the two-column panel's columns kept minimums wider than the panel, so the
// role cards ran past it: 135px at 961px with default text, and 75px at 1180px with 200% text.
// The role cards stay inside the panel there, and a wide desktop at default text keeps the two
// columns.
const AEGIS_ROLE_LIST = {name: 'aegis-role-list', route: '/ships/aegis/roles', state: preparedSession('admiral'), ready: '.role-card'};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} from 961 to 1180px wide at default and 200% text, the ship role list's cards stay inside its panel (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[{width: 961, height: 800}, '16px'], [{width: 1024, height: 768}, '16px'],
        [{width: 1024, height: 768}, '32px'], [{width: 1180, height: 820}, '32px'], [DESKTOP, '16px']]) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(AEGIS_ROLE_LIST, viewport, async (page) => {
          await page.screenshot({path: `${EVIDENCE}/role-list-cards-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
          const {past, columns} = await page.evaluate(() => {
            const panel = document.querySelector('.ship-role-select .session-mode__panel');
            const edge = panel.getBoundingClientRect();
            return {columns: getComputedStyle(panel).gridTemplateColumns.split(' ').length,
              past: [...document.querySelectorAll('.ship-role-select .role-card')].map((card) => card.getBoundingClientRect())
                .filter((box) => box.right > edge.right + 0.5).map((box) => `a role card ends at ${Math.round(box.right)}px, past the panel's edge at ${Math.round(edge.right)}px`)};
          });
          problems.push(...past.slice(0, 2).map((problem) => `${at}: ${problem}`));
          if (viewport === DESKTOP && columns !== 2) problems.push(`${at}: the panel takes ${columns} column(s) at default text`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the #645 passenger console lane): with 200% text on a desktop the ship role
// list's title ("AEGIS // STATION OVERVIEW") grew wider than its column and ran under the role
// cards beside it (its OVERVIEW reached 87px into the card column at 1440px). The title keeps
// whole words and no line of it lies under a role card, at default and 200% text.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on desktops at default and 200% text, the ship role list's title keeps whole words clear of the role cards (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[{width: 1024, height: 768}, '32px'], [{width: 1280, height: 800}, '32px'],
        [DESKTOP, '32px'], [DESKTOP, '16px'], [{width: 1920, height: 1080}, '32px']]) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(AEGIS_ROLE_LIST, viewport, async (page) => {
          await page.screenshot({path: `${EVIDENCE}/role-list-title-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          const under = await page.evaluate(() => {
            const title = document.querySelector('.ship-role-select .role-select__title');
            const range = document.createRange();
            range.selectNodeContents(title);
            const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);
            const cards = [...document.querySelectorAll('.ship-role-select .role-card')].map((card) => card.getBoundingClientRect());
            return lines.flatMap((line) => cards.filter((card) => line.left < card.right - 0.5 && line.right > card.left + 0.5 &&
              line.top < card.bottom - 0.5 && line.bottom > card.top + 0.5).slice(0, 1)
              .map((card) => `a title line at ${Math.round(line.left)}-${Math.round(line.right)}x${Math.round(line.top)}-${Math.round(line.bottom)} lies under a role card at ${Math.round(card.left)}-${Math.round(card.right)}x${Math.round(card.top)}-${Math.round(card.bottom)}`));
          });
          problems.push(...[...under,
            ...unhyphenatedSplits(await measureWordBreaks(page, 'h1', '.ship-role-select')).map(shownSplit)]
            .map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the #645 passenger console lane): for a Wing Commander aboard a ship in
// another part of the fleet, each Fighter Wing card's status caption carries the whole away
// sentence ("Unavailable aboard the ... // shown again when the AEGIS is in your part of the
// fleet") at the card caption's 0.56rem, about 9px at default text. A sentence a player must read
// takes at least the console's 0.75rem label size (12px at default text), and at 200% text on a
// 320px phone it keeps whole words.
const PASSENGER_DISCOVERY = {groupId: 'fleet-1', shipId: 'shepherd', fleetGroupVesselIds: ['dione', 'shepherd'], currentCoordinate: '0000',
  knownCoordinates: ['0000'], knownSystems: {'system-01': '0000'}, pursuitDistance: 0, navigationLogs: [], revision: 2};
const PASSENGER_WING_COMMANDER = {...WING_COMMANDER_PAGE, name: 'passenger-wing-commander', ready: '.aegis-craft',
  state: (() => {
    const state = structuredClone(WING_COMMANDER_PAGE.state);
    state.me.fleetGroupId = 'fleet-1';
    return state;
  })(),
  live: {session: {playerDiscovery: PASSENGER_DISCOVERY}}};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, a passenger Wing Commander's Fighter Wing away sentence reads at least 12px at default text and keeps whole words at 200% text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[PHONE, '16px'], [DESKTOP, '16px'], [NARROW_PHONE, '32px']]) {
        const at = `${viewport.width}px root ${rootFontSize}`;
        await withConsolePage(PASSENGER_WING_COMMANDER, viewport, async (page) => {
          await applyLiveState(page, PASSENGER_WING_COMMANDER.live);
          await page.locator('.aegis-craft__state', {hasText: 'aboard the'}).first().waitFor({state: 'visible', timeout: 10_000});
          await page.locator('.aegis-craft').first().scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/fighter-wing-away-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const sizes = await page.evaluate(() => [...document.querySelectorAll('.aegis-craft *')]
            .filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && /aboard the/.test(node.data)))
            .map((element) => ({text: element.textContent.trim().slice(0, 40), size: parseFloat(getComputedStyle(element).fontSize)})));
          if (sizes.length === 0) problems.push(`${at}: no away sentence is shown on the Fighter Wing cards`);
          if (rootFontSize === '16px') {
            problems.push(...sizes.filter(({size}) => size < 12 - 0.01)
              .map(({text, size}) => `${at}: "${text}" reads ${size.toFixed(2)}px, under 12px`));
          } else {
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.aegis-craft-grid'))
              .map((split) => `${at}: ${shownSplit(split)}`));
          }
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 large-text round): in an 844x390 short landscape view with 200%
// text the expanded DRADIS's orientation compass grew to 304x251px and covered the galactic
// coordinates readout on the left of the plot. Expanded, the compass overlaps none of the
// galactic coordinates, the DRADIS label or Close DRADIS, at default and 200% text.
const PLOT_SHIP = {name: 'plot-ship', route: '/ships/shepherd/roles/shepherd-scientist', ready: '.ship-plot',
  state: liveSession('shepherd-scientist', {currentTurn: 4, chartId: 'A'})};
const PLOT_DISCOVERY = {groupId: 'fleet-1', shipId: 'shepherd', fleetGroupVesselIds: LIVE_SHIPS, currentCoordinate: '0000',
  knownCoordinates: ['0000'], knownSystems: {'system-01': '0000'}, pursuitDistance: 1, pursuitValue: 3, navigationLogs: [], revision: 4};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at 844x390 with default and 200% text, the expanded DRADIS compass covers no other DRADIS readout or control (#617)`,
    async () => {
      const problems = [];
      for (const rootFontSize of ['16px', '32px']) {
        const at = `844x390 root ${rootFontSize}`;
        await withConsolePage(PLOT_SHIP, SHORT_LANDSCAPE, async (page) => {
          await applyLiveState(page, {session: {playerDiscovery: PLOT_DISCOVERY}});
          await page.getByRole('button', {name: 'Zoom into DRADIS panel'}).click();
          await page.getByRole('button', {name: 'Close DRADIS'}).waitFor({state: 'visible', timeout: 10_000});
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          await page.screenshot({path: `${EVIDENCE}/dradis-compass-${engineName}-844x390-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...(await page.evaluate(() => {
            const plot = document.querySelector('.ship-plot[data-expanded="true"]');
            const compass = plot.querySelector('.ship-plot__compass').getBoundingClientRect();
            const found = [];
            for (const [name, selector] of [['the galactic coordinates', '.ship-plot__galactic-coordinate'],
              ['the DRADIS label', '.ship-plot__label'], ['Close DRADIS', '.ship-plot__close']]) {
              const other = plot.querySelector(selector);
              if (!other) { found.push(`${name} is not shown`); continue; }
              const box = other.getBoundingClientRect();
              if (compass.left < box.right - 0.5 && box.left < compass.right - 0.5 && compass.top < box.bottom - 0.5 && box.top < compass.bottom - 0.5) {
                found.push(`the compass at ${Math.round(compass.left)}-${Math.round(compass.right)}x${Math.round(compass.top)}-${Math.round(compass.bottom)} overlaps ${name} at ` +
                  `${Math.round(box.left)}-${Math.round(box.right)}x${Math.round(box.top)}-${Math.round(box.bottom)}`);
              }
            }
            return found;
          })).map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 typography review Q1): the header's rank badge never wraps, and
// the header right-aligns it, so at 200% text "Rank: Executive Officer" started at x = -102 on a
// 320px phone and -32 at 390px, hiding "RANK:" where no scroll could reach it. On phones at
// default and 200% text the badge stays on screen in whole words.
const RANKED_PLAYER = {name: 'ranked-player', route: '/console', state: preparedSession('executive-officer'), ready: '.player-rank'};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the header's rank badge stays on screen in whole words (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(RANKED_PLAYER, viewport, async (page) => {
            await page.evaluate(() => scrollTo(0, 0));
            await page.screenshot({path: `${EVIDENCE}/rank-badge-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            const box = await page.evaluate(() => {
              const rect = document.querySelector('.player-rank').getBoundingClientRect();
              return {left: rect.left, right: rect.right};
            });
            if (box.left < -0.5 || box.right > viewport.width + 0.5) {
              problems.push(`${at}: the rank badge spans ${Math.round(box.left)}-${Math.round(box.right)}px, off the screen`);
            }
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, '.player-rank', '.app-header'))
              .map((split) => `${at}: ${shownSplit(split)}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 typography review Q2): on the facilitator console at 200% text the
// starmap's fleet group header set its overline and title side by side, so on a 320px phone they
// split as "SERVER / -OWNED", "PROJEC / TION" and "Fl / ee / t" ("PROJECTI / ON" at 390px), and
// the note under them as "communicatio / ns". The fleet group header and note keep whole words.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the facilitator's fleet group header and note keep whole words (#617)`,
    async () => {
      const problems = await gmPhoneTextProblems(engineName, GM_LANES, '.gm-starmap__groups',
        {views: [[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [PHONE, '32px']]});
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 typography review Q3): a ship console's "Assigned shuttlecraft"
// heading stays at 1.1rem on phones, so at 200% text on a 320px phone it split as
// "shuttlecra / ft". It keeps whole words on 320 and 390 px phones at default and 200% text.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the "Assigned shuttlecraft" heading keeps whole words (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(PAGES[2], viewport, async (page) => {
            const section = page.locator('section[aria-label="Assigned shuttlecraft"]');
            if (await section.count() === 0) { problems.push(`${at}: no assigned shuttlecraft are shown`); return; }
            await section.scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/assigned-shuttlecraft-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'h3', 'section[aria-label="Assigned shuttlecraft"]'))
              .map((split) => `${at}: ${shownSplit(split)}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, from the 0.5.97 typography review N1): on the held Press page the "PRESS" title
// had no space below it, so it sat about 5px above the held card's frame at 390px. The card
// starts at least half a line of text (0.5rem) below the title, at default and 200% text.
const HELD_PRESS = (() => {
  const state = preparedSession('admiral');
  // Held for placement: the fleet is split and this member's part holds no vessel yet.
  Object.assign(state.session, {pressEnabled: true, activeRoleIds: [...state.session.activeRoleIds, 'press-officer'],
    fleetPartitionRevision: 1, broadcastAudience: {vesselIds: []}});
  Object.assign(state.me, {seatId: null, assignedRoleId: null, activeConsoleRoleId: null, fleetGroupId: 'fleet-1'});
  state.lastRoute = '/press';
  return {name: 'held-press', route: '/press', state, ready: '.held-press .role-card--held'};
})();

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones and a desktop at default and 200% text, the held Press card starts at least 0.5rem below the PRESS title (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[PHONE, '16px'], [NARROW_PHONE, '32px'], [DESKTOP, '16px']]) {
        const at = `${viewport.width}px root ${rootFontSize}`;
        await withConsolePage(HELD_PRESS, viewport, async (page) => {
          await page.screenshot({path: `${EVIDENCE}/held-press-title-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
          const space = await page.evaluate(() => {
            const title = document.querySelector('.held-press .role-select__title').getBoundingClientRect();
            const card = document.querySelector('.held-press .role-card--held').getBoundingClientRect();
            return {gap: card.top - title.bottom, rem: parseFloat(getComputedStyle(document.documentElement).fontSize)};
          });
          if (space.gap < space.rem / 2 - 0.5) {
            problems.push(`${at}: the held card starts ${space.gap.toFixed(1)}px below the title, under ${space.rem / 2}px`);
          }
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #645: nobody reads a raw fleet group id ("fleet-1", "FLEET-1", "Group Fleet 1"). The facilitator
// reads each part of a split fleet by its ships; a member reads the whole fleet, their own part by
// its ships, or "Another part of the fleet", and never another part's ships. Checked in the built
// app shell at 320 px with 200% text, on a wide desktop and in short landscape, in both engines.
const RAW_ID_SHIPS = [...LIVE_SHIPS, 'icebreaker', 'capybara'];
const RAW_ID_SPLIT = {aegis: 'fleet-1', dione: 'fleet-1', icebreaker: 'fleet-1', capybara: 'fleet-1',
  shepherd: 'fleet-2', quellon: 'fleet-2', 'refinery-124': 'fleet-2'};
const RAW_ID_FIRST = 'Part with AEGIS, Dione, Icebreaker and Capybara';
const RAW_ID_SECOND = 'Part with Shepherd, Quellon and Refinery 124';
const RAW_ID_VIEWPORTS = [[NARROW_PHONE, '32px'], [DESKTOP, '16px'], [{width: 844, height: 390}, '16px']];
// The seats the mission's crew hold, which the facilitator reads, and a member reads in their own part.
const missionSeat = (roleId, holderUid) => ({id: roleId, sessionId: 'console-text', roleId, label: roleId, factionId: null,
  status: 'claimed', holderUid, claimedAt: STAMP});
const RAW_ID_MISSION_SEATS = [missionSeat('quellon-captain', 'p-quellon'), missionSeat('shepherd-engineer', 'p-engineer')];
const rawIdGm = (scene, navigation = {}, states = scene.live.states, seats) => ({...scene, name: `645-${scene.name}`,
  state: (() => { const state = structuredClone(scene.state);
    Object.assign(state.session, {activeVesselIds: RAW_ID_SHIPS, capybaraEnabled: true});
    if (seats) state.seats = seats; return state; })(),
  live: {...scene.live, states, session: {...scene.live.session, shipFleetGroupIds: RAW_ID_SPLIT, ...navigation}}});
// The partition notice as the workspace now writes it for this split (the shared fixture holds the old wording).
const RAW_ID_PARTITION_NOTICE = 'Current ship positions confirmed. Colocated groups merge automatically and keep the highest '
  + 'prior pursuit score. Away mission arrival at 0733 (Derelict Freighter Graveyard), from the SHEPHERD, was retired: the '
  + 'part with AEGIS, Dione, Icebreaker and Capybara already holds an arrival there, so the regrouped fleet keeps one away '
  + 'mission at this system this cycle. The Boa Recycler’s pending Boa choice moved to the kept arrival.';
const RAW_ID_GM_VIEWS = [
  {scene: rawIdGm(GM_STARMAP_PARTS, {shipGalacticCoordinates: Object.fromEntries(RAW_ID_SHIPS.map((ship) =>
    [ship, RAW_ID_SPLIT[ship] === 'fleet-1' ? '0412' : '1107']))}),
  region: '.gm-starmap__group-grid', expect: [['.gm-starmap__group h4', [RAW_ID_FIRST, RAW_ID_SECOND]]]},
  {scene: rawIdGm(GM_FLEET_GROUP, {}, GM_FLEET_GROUP.live.states.map((state, index) =>
    index === GM_FLEET_GROUP.live.states.length - 1 ? {...state, value: RAW_ID_PARTITION_NOTICE} : state)),
  region: '.fleet-group-workspace', expect: [['.fleet-group-workspace h2', [`Fleet group // ${RAW_ID_FIRST}`]],
    ['.fleet-group-workspace > p[role="status"]', [RAW_ID_PARTITION_NOTICE]]]},
  {scene: rawIdGm(GM_EMERGENCY_WINDOW, {pursuitGroups: {'fleet-1': 10, 'fleet-2': 10},
    pursuitEmergencyWindowAuthority: {...GM_EMERGENCY_WINDOW.live.session.pursuitEmergencyWindowAuthority,
      groupIds: ['fleet-1', 'fleet-2']}}),
  region: 'section[aria-label="Pursuit emergency decision"]',
  expect: [['section[aria-label="Pursuit emergency decision"] > p:first-of-type',
    [`At-risk groups // ${RAW_ID_FIRST} // ${RAW_ID_SECOND}`]]]},
  {scene: rawIdGm(GM_MISSIONS, {}, GM_MISSIONS.live.states, RAW_ID_MISSION_SEATS), region: '.away-mission-start-panel',
    expect: [['.away-mission-start-panel__opportunity > p:first-of-type', [`${RAW_ID_FIRST} // Chart A // 0412 // source cycle 3`]],
      ['.away-mission-start-panel__receipt h4', [`${RAW_ID_FIRST} // A 0219 // cycle 2`]],
      ['.away-mission-lifecycle__header > div > p:first-of-type', [`${RAW_ID_FIRST} // Mission Leader // Quellon Captain`,
        `${RAW_ID_FIRST} // Mission Leader // Quellon Captain`]]]},
  {scene: rawIdGm(GM_ENDGAME), region: '.endgame-debrief', expect: [['.endgame-debrief__group h4', [RAW_ID_FIRST]]]},
];

// A member's view: one of their own missions, as the lifecycle listener or the legacy pointer delivers it.
const RAW_ID_MEMBER = 'shepherd-engineer';
const rawIdMemberState = (split) => { const state = preparedSession(RAW_ID_MEMBER);
  Object.assign(state.session, {activeRoleIds: LIVE_ROLES, activeVesselIds: RAW_ID_SHIPS, capybaraEnabled: true});
  state.me.fleetGroupId = split ? 'fleet-2' : 'fleet-1';
  state.seats = [missionSeat('quellon-captain', 'p-quellon'), missionSeat(RAW_ID_MEMBER, UID)]; return state; };
const rawIdMemberSession = (split) => split ? {fleetPartitionRevision: 1, memberSessionScope: {groupId: 'fleet-2',
  vesselIds: ['shepherd', 'quellon', 'refinery-124'], craftIds: []}} : {};
const rawIdMission = (groupId) => {
  const publicState = missionState('mission-0219', {groupId, missionLeaderUid: 'p-quellon'});
  return {sourceCycle: 2, publicState, privateState: {missionId: 'mission-0219', participantUid: UID, revision: publicState.revision,
    phase: publicState.phase, cards: [{id: 'A♥', value: 10, status: 'remaining', opportunityId: null}]}};
};
const rawIdPointer = (groupId) => ({sessionId: 'console-text', participantUid: UID, missionId: 'mission-0733',
  handId: 'hand-0733', phase: 'discarding', revision: 1, discarded: false, groupId, chart: 'A', coordinate: '0733',
  siteCode: 'D', sourceCycle: 3, participantCount: 2, missionLeaderUid: 'p-quellon', missionLeaderRoleId: 'quellon-captain'});
const RAW_ID_HAND = {sessionId: 'console-text', participantUid: UID, missionId: 'mission-0733', handId: 'hand-0733',
  cardId: 'K♠', rank: 'K', suit: 'spades', value: 10, discarded: false};
const OWN_PART = 'Your part of the fleet: Shepherd, Quellon and Refinery 124';
const RAW_ID_MEMBER_VIEWS = [
  {name: 'member-mission-split', split: true, mission: rawIdMission('fleet-2'),
    region: '.away-mission-lifecycle__header', expect: `${OWN_PART} // Mission Leader // Quellon Captain`},
  {name: 'member-mission-whole', split: false, mission: rawIdMission('fleet-1'),
    region: '.away-mission-lifecycle__header', expect: 'The whole fleet // Mission Leader // Quellon Captain'},
  {name: 'member-card-split', split: true, pointer: rawIdPointer('fleet-2'),
    region: '.away-mission-private-panel', expect: `${OWN_PART} // A // 0733 // cycle 3 // Mission Leader // Quellon Captain`},
  {name: 'member-card-other-part', split: true, pointer: rawIdPointer('fleet-1'),
    region: '.away-mission-private-panel', expect: 'Another part of the fleet // A // 0733 // cycle 3 // Mission Leader // Quellon Captain'},
  {name: 'member-card-whole', split: false, pointer: rawIdPointer('fleet-1'),
    region: '.away-mission-private-panel', expect: 'The whole fleet // A // 0733 // cycle 3 // Mission Leader // Quellon Captain'},
];
// The other part's ships, which a split member must never read.
const OTHER_PART_SHIPS = /\b(AEGIS|Dione|Icebreaker|Capybara)\b/i;

async function rawIdLeaks(page) {
  return page.evaluate(() => {
    const leaks = [];
    const raw = /\bfleet[- ]?\d\b|\bgroup fleet\b/i;
    const text = document.body.innerText;
    for (const match of text.matchAll(/[^\n]*(?:\bfleet[- ]?\d\b|\bgroup fleet\b)[^\n]*/gi)) leaks.push(`text "${match[0].trim().slice(0, 120)}"`);
    for (const element of document.querySelectorAll('[aria-label], [title]')) {
      for (const name of ['aria-label', 'title']) {
        const value = element.getAttribute(name);
        if (value && raw.test(value)) leaks.push(`${name} "${value}"`);
      }
    }
    for (const option of document.querySelectorAll('option')) if (raw.test(option.textContent)) leaks.push(`option "${option.textContent}"`);
    return leaks;
  });
}

// Sideways scroll, and words split mid-word in the lines that carry a part's name. On /brief the
// page itself already scrolls 11px at 320 px with 200% text, from the brief's own width with or
// without a mission (a follow-up), so there the check is that nothing in the mission panel passes
// the right edge.
async function rawIdLayoutProblems(page, region, lines, {pageScroll = true} = {}) {
  const {scroll, reaching} = await measurePageScroll(page);
  const past = pageScroll ? [] : await page.locator(region).first().evaluate((panel) =>
    [panel, ...panel.querySelectorAll('*')].filter((element) => { const box = element.getBoundingClientRect();
      return box.width > 0 && box.right > innerWidth + 0.5; })
      .map((element) => `${element.tagName.toLowerCase()} "${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}" `
        + `ends at ${Math.round(element.getBoundingClientRect().right)}px`));
  return [...(pageScroll && scroll > 0 ? [`the page scrolls ${scroll}px sideways: ${reaching.slice(0, 6).join('; ')}`] : []),
    ...past.map((element) => `the mission panel passes the right edge: ${element}`),
    ...unhyphenatedSplits(await measureWordBreaks(page, lines, region)).map(shownSplit)];
}

const rawIdTexts = (page, selector) => page.locator(selector).evaluateAll((nodes) =>
  nodes.filter((node) => node.getBoundingClientRect().width > 0).map((node) => node.textContent.replace(/\s+/g, ' ').trim()));

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the facilitator reads each part of a split fleet by its ships and never a raw group id (#645)`,
    async () => {
      const problems = [];
      for (const view of RAW_ID_GM_VIEWS) {
        for (const [viewport, rootFontSize] of RAW_ID_VIEWPORTS) {
          const at = `${view.scene.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withConsolePage(view.scene, viewport, async (page) => {
            await applyLiveState(page, view.scene.live);
            if (view.scene.name === '645-gm-starmap-parts') assert.ok(await page.evaluate(STARMAP_PART_NOTES));
            problems.push(...(await missingSceneContent(page, view.scene)).map((problem) => `${at}: ${problem}`));
            const region = page.locator(view.region).first();
            await region.waitFor({state: 'visible', timeout: 15_000});
            for (const [selector, expected] of view.expect) {
              await page.locator(selector).first().waitFor({state: 'visible', timeout: 10_000});
              const texts = await rawIdTexts(page, selector);
              if (JSON.stringify(texts) !== JSON.stringify(expected)) problems.push(`${at}: ${selector} reads ${JSON.stringify(texts)}`);
            }
            problems.push(...(await rawIdLeaks(page)).map((leak) => `${at}: raw group id in ${leak}`));
            problems.push(...(await rawIdLayoutProblems(page, view.region, view.expect.map(([selector]) => selector).join(', ')))
              .map((problem) => `${at}: ${problem}`));
            // Centre the first checked line, clear of the pinned ticker, so the evidence shows it.
            await page.locator(view.expect[0][0]).first().evaluate((node) => node.scrollIntoView({block: 'center'}));
            await page.screenshot({path: `${EVIDENCE}/645-${engineName}-${view.scene.name}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });

  engineTest(engineName, `in ${engineName}, a member reads their mission's part of the fleet and never another part's ships or a raw group id (#645)`,
    async () => {
      const problems = [];
      for (const view of RAW_ID_MEMBER_VIEWS) {
        for (const [viewport, rootFontSize] of RAW_ID_VIEWPORTS) {
          const at = `${view.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
          const target = {name: view.name, route: '/console', state: rawIdMemberState(view.split), ready: '.app-header'};
          await withConsolePage(target, viewport, async (page) => {
            const live = {session: rawIdMemberSession(view.split), roleBrief: {assignmentUid: UID, roleId: RAW_ID_MEMBER,
              roleName: 'Shepherd Engineer', vesselName: 'Shepherd', text: 'You keep the Shepherd running.',
              commonRules: 'Keep the fleet together.', setupRevision: 1}};
            if (view.mission) {
              await openBrief(page, {live});
              await applyLiveState(page, {...live, states: [{match: ['Away mission workspace',
                'Reconnect to refresh the current mission state'], index: 0,
              value: {status: 'ready', missions: [view.mission], projectionMissing: false}}]});
            } else {
              await applyLiveState(page, live);
              await page.evaluate(LIVE_STATE_HELPERS);
              await page.evaluate(({pointer, hand}) => {
                const get = window.__liveState.store();
                const apply = () => { const state = get();
                  if (state.awayMissionHandPointers[0]?.groupId !== pointer.groupId) state.setAwayMissionHandPointers([pointer]);
                  if (state.awayMissionHands[0]?.handId !== hand.handId) state.setAwayMissionHands([hand]); };
                apply(); clearInterval(window.__p645Keeper); window.__p645Keeper = setInterval(apply, 200);
              }, {pointer: view.pointer, hand: RAW_ID_HAND});
            }
            const region = page.locator(view.region).first();
            await region.waitFor({state: 'visible', timeout: 15_000});
            const line = view.mission ? region.locator('p').first() : region.locator('.gm-console__hint').first();
            const text = ((await line.textContent()) ?? '').replace(/\s+/g, ' ').trim();
            if (text !== view.expect) problems.push(`${at}: the part line reads "${text}"`);
            if (view.split && OTHER_PART_SHIPS.test(await region.innerText())) {
              problems.push(`${at}: the member's mission names another part's ship: "${(await region.innerText()).replace(/\s+/g, ' ')}"`);
            }
            if (/fleet group/i.test(await region.innerText())) problems.push(`${at}: the member reads "fleet group"`);
            problems.push(...(await rawIdLeaks(page)).map((leak) => `${at}: raw group id in ${leak}`));
            problems.push(...(await rawIdLayoutProblems(page, view.region, view.mission
              ? '.away-mission-lifecycle__header p' : '.away-mission-private-panel .gm-console__hint', {pageScroll: !view.mission}))
              .map((problem) => `${at}: ${problem}`));
            await region.scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/645-${engineName}-${view.name}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #645 F2 and F3 (0.5.98): no raw internal value reaches the reader. On the facilitator's mission
// panels (start, receipt, live and resolved lifecycle) nobody reads an account uid, a mission id, a
// source transition id or a lower-case ship id, in text, aria-label, title or a choice; people read
// by display name and role or the seat they hold, ships by their printed names. A member's fleet
// note controls name their part or the whole fleet and never say "fleet group".
const RAW_VALUE_GM = rawIdGm(GM_MISSIONS, {}, GM_MISSIONS.live.states, RAW_ID_MISSION_SEATS);
const RAW_VALUE_MEMBER = {name: '645-member-fleet-notes', route: '/console', state: liveSession('admiral'), ready: '.app-header'};
const RAW_VALUE_PATTERNS = [
  ['an account uid', /\b(?:p-(?:quellon|engineer|admiral|xo|dione|scientist)|console-text-player)\b/],
  ['a mission id', /\bmission-\d/],
  ['a source transition id', /\bjump-(?:entry|[a-z]+-\d)/],
  ['a lower-case ship id', /(?:^|[^\w-])(?:aegis|dione|shepherd|quellon|icebreaker|capybara|refinery-124|boa|black-sheep)(?![\w-])/],
];

async function rawValueReadings(page, region) {
  return page.locator(region).evaluateAll((panels) => panels.flatMap((panel) => [
    ...panel.innerText.split('\n').map((line) => ['text', line.trim()]),
    ...[panel, ...panel.querySelectorAll('[aria-label], [title]')].flatMap((element) => ['aria-label', 'title']
      .map((name) => [name, element.getAttribute(name)]).filter(([, value]) => value)),
    ...[...panel.querySelectorAll('option')].map((option) => ['option', option.textContent.trim()]),
  ]).filter(([, value]) => value));
}

const rawValueLeaks = (readings) => readings.flatMap(([where, value]) => RAW_VALUE_PATTERNS
  .filter(([, pattern]) => pattern.test(value)).map(([kind]) => `${kind} in ${where} "${value.slice(0, 140)}"`));

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the facilitator's mission panels name people, missions and ships and never show a raw uid, mission id, transition id or ship id (#645)`,
    async () => {
      const problems = [];
      const region = '.away-mission-start-panel, .away-mission-lifecycle-workspace';
      for (const [viewport, rootFontSize] of RAW_ID_VIEWPORTS) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(RAW_VALUE_GM, viewport, async (page) => {
          await applyLiveState(page, RAW_VALUE_GM.live);
          await page.locator('.away-mission-lifecycle__header').nth(1).waitFor({state: 'visible', timeout: 15_000});
          await page.locator('.away-mission-start-panel__receipt h4').first().waitFor({state: 'visible', timeout: 10_000});
          const readings = await rawValueReadings(page, region);
          problems.push(...rawValueLeaks(readings).map((leak) => `${at}: ${leak}`));
          const headings = await rawIdTexts(page, '.away-mission-lifecycle__header h2');
          if (JSON.stringify(headings) !== JSON.stringify(['Away mission // system D', 'Away mission // system D'])) {
            problems.push(`${at}: the lifecycle headings read ${JSON.stringify(headings)}`);
          }
          if (!readings.some(([, value]) => value.includes('Quellon Captain'))) problems.push(`${at}: no mission names the Quellon Captain`);
          problems.push(...(await rawIdLayoutProblems(page, '.away-mission-lifecycle-workspace',
            '.away-mission-lifecycle__header h2, .away-mission-lifecycle__header p')).map((problem) => `${at}: ${problem}`));
          await page.locator('.away-mission-lifecycle__header').first().evaluate((node) => node.scrollIntoView({block: 'center'}));
          await page.screenshot({path: `${EVIDENCE}/645-raw-values-${engineName}-gm-missions-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });

  engineTest(engineName, `in ${engineName}, a member's fleet note controls name their part or the whole fleet and never say fleet group (#645)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of RAW_ID_VIEWPORTS) {
        const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
        await withConsolePage(RAW_VALUE_MEMBER, viewport, async (page) => {
          await applyLiveState(page, {});
          const note = page.locator('.fleet-group-workspace textarea').first();
          await note.waitFor({state: 'visible', timeout: 15_000});
          const panel = page.locator('section.fleet-group-workspace', {has: page.locator('textarea')}).last();
          const readings = await panel.evaluate((element) => [['text', element.innerText],
            ...[element, ...element.querySelectorAll('[aria-label], [title]')].flatMap((node) => ['aria-label', 'title']
              .map((name) => [name, node.getAttribute(name)]).filter(([, value]) => value))]);
          for (const [where, value] of readings) {
            if (/fleet group/i.test(value)) problems.push(`${at}: the member reads "${value.replace(/\s+/g, ' ').slice(0, 140)}" in ${where}`);
          }
          const label = ((await note.evaluate((field) => field.closest('label')?.textContent ?? '')) || '').replace(/\s+/g, ' ').trim();
          if (!/^Note to (?:the whole fleet|your part of the fleet|the fleet)$/.test(label)) problems.push(`${at}: the note field reads "${label}"`);
          for (const name of ['Send note', 'Refresh notes']) {
            if (await panel.getByRole('button', {name, exact: true}).count() !== 1) problems.push(`${at}: no "${name}" button`);
          }
          problems.push(...(await rawIdLayoutProblems(page, '.fleet-group-workspace', '.fleet-group-workspace label, .fleet-group-workspace button'))
            .map((problem) => `${at}: ${problem}`));
          await note.scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/645-raw-values-${engineName}-member-fleet-notes-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #645 round 3 (0.5.98): a member reads each ship by its printed name and their own part, or the
// whole fleet, never a ship id or "fleet group": the escape screen and the roster's escape notice name
// the destroyed Refinery 124 ("Refinery 124", "REFINERY 124 destroyed"), the P.D.F. Colonel's news
// relay says "News for the whole fleet" and "Relay to the whole fleet", and an Intelligence Agent with
// nobody to investigate reads "No other connected players are available in the whole fleet."
const refineryEscape = (roleId) => {
  const state = preparedSession(roleId);
  state.me.escapeState = {status: 'pending', shipId: 'refinery-124', destructionEventId: 'destroyed-refinery-124', revision: 1};
  return state;
};
const RAW3_SCENES = [
  {name: '645-r3-escape', route: '/escape', state: refineryEscape('refinery-124-pdf-colonel'), ready: '.escape-state h1',
    region: '.escape-state', lines: '.escape-state h1, .escape-state p, .escape-state dd',
    expect: async (page) => {
      const shown = await page.locator('.escape-state dt', {hasText: 'Destroyed ship'}).locator('xpath=following-sibling::dd').textContent();
      return shown.trim() === 'Refinery 124' ? [] : [`the destroyed ship reads "${shown.trim()}"`];
    }},
  {name: '645-r3-roster-escape', route: '/console', state: refineryEscape('refinery-124-pdf-colonel'),
    ready: '[aria-label="Your ship"] h2', region: '[aria-label="Your ship"]', lines: '[aria-label="Your ship"] h2, [aria-label="Your ship"] p',
    expect: async (page) => {
      const shown = (await page.locator('[aria-label="Your ship"] h2').textContent()).replace(/\s+/g, ' ').trim();
      return shown === 'REFINERY 124 destroyed' ? [] : [`the roster's escape notice reads "${shown}"`];
    }},
  {name: '645-r3-pdf-relay', route: '/ships/refinery-124/roles/refinery-124-pdf-colonel',
    state: liveSession('refinery-124-pdf-colonel', {activeRoleIds: [...LIVE_ROLES, 'refinery-124-pdf-colonel']}),
    ready: '.pdf-news-relay', region: '.pdf-news-relay', lines: '.pdf-news-relay label, .pdf-news-relay button, .pdf-news-relay p',
    expect: async (page) => {
      const relay = page.locator('.pdf-news-relay');
      const label = (await relay.locator('label.pdf-news-relay__field').innerText()).trim();
      return [...(label === 'News for the whole fleet' ? [] : [`the relay field reads "${label}"`]),
        ...(await relay.getByRole('button', {name: 'Relay to the whole fleet', exact: true}).count() === 1 ? []
          : ['no "Relay to the whole fleet" button'])];
    }},
  {name: '645-r3-loyalty', route: '/ships/aegis/roles', state: liveSession('admiral'), ready: 'main',
    live: {privateLoyalty: {kind: 'intelligence-agent', suspicion: 0}},
    region: '.private-loyalty-panel', lines: '.private-loyalty-panel p',
    expect: async (page) => {
      const status = page.locator('.private-loyalty-panel', {hasText: 'No other connected players'});
      await status.first().waitFor({state: 'visible', timeout: 10_000}).catch(() => {});
      const shown = await page.locator('.private-loyalty-panel p', {hasText: 'No other connected players'}).allInnerTexts();
      return shown.length === 1 && shown[0].trim() === 'No other connected players are available in the whole fleet.' ? []
        : [`the empty investigation line reads ${JSON.stringify(shown)}`];
    }},
];
const RAW3_LEAK = /refinery-124|REFINERY-124|fleet group/i;

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, a member reads ships by their printed names and their own part or the whole fleet, never an id or a fleet group (#645 round 3)`,
    async () => {
      const problems = [];
      for (const scene of RAW3_SCENES) {
        for (const [viewport, rootFontSize] of RAW_ID_VIEWPORTS) {
          const at = `${scene.name} ${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withConsolePage(scene, viewport, async (page) => {
            await applyLiveState(page, scene.live ?? {});
            await page.locator(scene.region).first().waitFor({state: 'visible', timeout: 15_000});
            problems.push(...(await scene.expect(page)).map((problem) => `${at}: ${problem}`));
            const readings = await page.locator(scene.region).evaluateAll((panels) => panels.flatMap((panel) => [panel.innerText,
              ...[panel, ...panel.querySelectorAll('[aria-label], [title]')].flatMap((node) => [node.getAttribute('aria-label'),
                node.getAttribute('title')]).filter(Boolean)]));
            for (const value of readings) {
              const flat = value.replace(/\s+/g, ' '); const hit = flat.search(RAW3_LEAK);
              if (hit >= 0) problems.push(`${at}: reads "…${flat.slice(Math.max(0, hit - 60), hit + 60)}…"`);
            }
            if (scene.layout !== false) {
              problems.push(...(await rawIdLayoutProblems(page, scene.region, scene.lines)).map((problem) => `${at}: ${problem}`));
            }
            await page.locator(scene.region).first().scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/${scene.name}-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #645 (0.5.97 typography review M1): a passenger, berthed on the Shepherd in another part of the
// fleet, sees their own ship's jump drive say its controls are unavailable aboard the Shepherd.
// At 320 px with 200% text that notice split "UNAVAILABL / E" in both engines. Checked on the
// AEGIS Admiral console at 320 and 390 px with 200% text: the notice is shown and keeps whole words.
const PASSENGER_BERTH = {groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], shipId: 'shepherd', currentCoordinate: '1413',
  knownCoordinates: ['0000', '1413'], knownSystems: {'system-01': '0000', 'system-02': '1413'}, pursuitDistance: 1,
  pursuitValue: 3, navigationLogs: [], revision: 4};
const PASSENGER_ADMIRAL = (() => {
  const state = preparedSession('admiral');
  Object.assign(state.session, {currentTurn: 4, chartId: 'A', fleetPartitionRevision: 2,
    activeRoleIds: [...new Set([...state.session.activeRoleIds, 'shepherd-captain'])],
    activeVesselIds: [...new Set([...state.session.activeVesselIds, 'refinery-124'])]});
  state.me.fleetGroupId = 'fleet-2';
  return {name: 'passenger-admiral', route: '/ships/aegis/roles/admiral', state, ready: '.app-header',
    live: {session: {playerDiscovery: PASSENGER_BERTH}}};
})();

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones with 200% text, a passenger's jump-drive notice keeps whole words (#645, #617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        await withConsolePage(PASSENGER_ADMIRAL, viewport, async (page) => {
          await applyLiveState(page, PASSENGER_ADMIRAL.live);
          const at = `${engineName} ${viewport.width}px`;
          const notice = page.locator('.jump-drive__notice.jump-drive__away').first();
          try { await notice.waitFor({state: 'visible', timeout: 15_000}); } catch {
            problems.push(`${at}: the passenger jump-drive notice is not shown`); return;
          }
          await notice.scrollIntoViewIfNeeded();
          await notice.screenshot({path: `${EVIDENCE}/passenger-jump-notice-${engineName}-${viewport.width}-root32.png`});
          const splits = unhyphenatedSplits(await measureWordBreaks(page, '.jump-drive__away', '.jump-drive'));
          problems.push(...splits.map((entry) => `${at}: ${shownSplit(entry)}`));
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.97 typography review S1): at 320 px with 200% text the election and President
// office titles stopped at 6.5vw, their default-text size there, so each title read smaller
// than the eyebrow above it. On a 320 px phone with 200% text each title is at least the
// eyebrow's size and keeps PRESIDENTIAL and PRESIDENT'S whole; at default text on 320 and
// 390 px phones each title keeps its 1.3rem (20.8px).
const OFFICE_TITLES = [
  {target: ELECTION_OFFICE, header: '.election-office__header'},
  {target: PRESIDENT_PAGES[0], header: '.president-office__header'},
];

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, the election and President office titles grow with 200% text to at least the eyebrow's size, keep whole words, and keep 1.3rem at default text (#617)`,
    async () => {
      const problems = [];
      for (const {target, header} of OFFICE_TITLES) {
        for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [NARROW_PHONE, '16px'], [PHONE, '16px']]) {
          await withConsolePage({...target, ready: `${header} h1`}, viewport, async (page) => {
            const at = `${engineName} ${target.name} ${viewport.width}px root ${rootFontSize}`;
            const sizes = await page.evaluate((selector) => {
              const size = (element) => parseFloat(getComputedStyle(element).fontSize);
              const box = document.querySelector(selector);
              return {title: size(box.querySelector('h1')), eyebrow: size(box.querySelector('.eyebrow'))};
            }, header);
            if (rootFontSize === '32px') {
              await page.locator(`${header} h1`).screenshot({path: `${EVIDENCE}/office-title-${target.name}-${engineName}-${viewport.width}-root32.png`});
              if (sizes.title + 0.05 < sizes.eyebrow) problems.push(`${at}: the title is ${sizes.title}px, under the eyebrow's ${sizes.eyebrow}px`);
              problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'h1', header)).map((entry) => `${at}: ${shownSplit(entry)}`));
            } else if (Math.abs(sizes.title - 20.8) > 0.05) {
              problems.push(`${at}: the title is ${sizes.title}px at default text, not 20.8px`);
            }
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, follow-up from the large-text lane): on the AEGIS console at 200% text on a 320px
// phone, the stores card's sentence kept its 0.875rem paragraph size, so "shuttlecraft." no longer
// fit its 187px card and its full stop broke onto a line of its own. Every AEGIS system card keeps
// whole words, its punctuation included, on 320 and 390 px phones at default and 200% text.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones at default and 200% text, the AEGIS system cards keep whole words and their punctuation (#617)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          await withConsolePage(AEGIS_CONSOLE, viewport, async (page) => {
            const stores = page.locator('.aegis-system', {hasText: 'docked shuttlecraft.'}).first();
            if (await stores.count() === 0) { problems.push(`${at}: the stores card is not shown`); return; }
            await stores.scrollIntoViewIfNeeded();
            await page.screenshot({path: `${EVIDENCE}/aegis-system-words-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.aegis-system'))
              .map((split) => `${at}: ${shownSplit(split)}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, follow-up from the large-text lane): in an 844x390 short landscape view with 200%
// text the facilitator's starmap instrument strip keeps three columns and its 0.68rem readings, so
// "Perspective overlay // display only" split as "Perspectiv / e" (Chromium) and "Perspecti / ve"
// (WebKit). The strip's labels and readings keep whole words at default and 200% text.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at 844x390 with default and 200% text, the facilitator's starmap instrument strip keeps whole words (#617)`,
    async () => {
      const problems = [];
      for (const rootFontSize of ['16px', '32px']) {
        const at = `844x390 root ${rootFontSize}`;
        await withConsolePage(GM_CONSOLE, SHORT_LANDSCAPE, async (page) => {
          const strip = page.locator('.gm-console .starmap__instrument-strip').first();
          await strip.waitFor({state: 'visible', timeout: 15_000});
          await strip.scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/gm-instrument-strip-${engineName}-844x390-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'span, strong', '.gm-console .starmap__instrument-strip'))
            .map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.98, F6 from the #645 raw fleet-ids lane): at 200% text on a 320px phone, /brief for the
// Shepherd Engineer scrolled sideways (11px in Chromium, 18px in WebKit), with or without the away
// mission workspace open. The role title never drops below 1.8rem, so at 200% text its longest
// word is wider than the brief, and the brief grows past the screen to hold it. On 320, 360 and
// 390 px phones at default and 200% text the brief, with its mission workspace open, never
// scrolls sideways.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320, 360 and 390 px phones at default and 200% text, /brief with the away mission workspace open never scrolls sideways (#617)`,
    async () => {
      const problems = [];
      const live = {session: rawIdMemberSession(true), roleBrief: {assignmentUid: UID, roleId: RAW_ID_MEMBER,
        roleName: 'Shepherd Engineer', vesselName: 'Shepherd', text: 'You keep the Shepherd running.',
        commonRules: 'Keep the fleet together.', setupRevision: 1}};
      for (const viewport of [NARROW_PHONE, {width: 360, height: 740}, PHONE]) {
        for (const rootFontSize of ['16px', '32px']) {
          const at = `${viewport.width}px root ${rootFontSize}`;
          const target = {name: 'brief-mission', route: '/console', state: rawIdMemberState(true), ready: '.app-header'};
          await withConsolePage(target, viewport, async (page) => {
            await openBrief(page, {live});
            await applyLiveState(page, {...live, states: [{match: ['Away mission workspace',
              'Reconnect to refresh the current mission state'], index: 0,
            value: {status: 'ready', missions: [rawIdMission('fleet-2')], projectionMissing: false}}]});
            await page.locator('.away-mission-lifecycle__header').first().waitFor({state: 'visible', timeout: 15_000});
            await page.evaluate(() => scrollTo(0, 0));
            await page.screenshot({path: `${EVIDENCE}/brief-mission-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
            const {scroll, reaching} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways: ${reaching.slice(0, 6).join('; ')}`);
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'h1', '.role-brief')).map((split) => `${at}: ${shownSplit(split)}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99): at 200% text on a 320 px phone the private loyalty card ran past the screen. An
// Intelligence Agent's card on the AEGIS role list scrolled the page 15px in Chromium, from its
// Intelligence Bureau section (#645 round 3 follow-up), and a Wolf agent's card on /brief scrolled
// WebKit 3px, from its Wolf action box (#645 Wolf Cult lane follow-up 2). The 0.5.98 typography review
// (S2) found the Wolf Cult card does the same and "Send intelligence" splits, at 390 px in WebKit too.
// On 320 and 390 px phones with 200% text, each card stays on the phone, the page never scrolls
// sideways, and the card keeps whole words.
const LOYALTY_CARD_SCENES = [
  {name: 'intelligence-agent-roles', target: {name: 'loyalty-intelligence-agent', route: '/ships/aegis/roles',
    state: liveSession('admiral'), ready: 'main'}, live: {privateLoyalty: {kind: 'intelligence-agent', suspicion: 0}},
  section: 'Investigate a player'},
  {name: 'wolf-agent-brief', target: BRIEF_PLAYER, brief: true,
    live: {...BRIEF_PLAYER.live, privateLoyalty: {kind: 'wolf-agent', suspicion: 0}}, section: 'Deploy homing beacon'},
  // The 0.5.98 typography review (S2): the Wolf Cult card's own Wolf action box does the same.
  {name: 'wolf-cult-roles', target: {name: 'loyalty-wolf-cult', route: '/ships/aegis/roles', state: liveSession('admiral'),
    ready: 'main'}, live: {privateLoyalty: {kind: 'wolf-cult', suspicion: 15}, store: [['wolfCultIntelligence',
    'setWolfCultIntelligence', {sessionId: 'console-text', recipientUid: UID, revision: 1, fortressCoordinate: '4454',
      suppliesCoordinate: '1964', agentUid: 'p-engineer', agentDisplayName: 'Bea Okafor', agentRoleId: 'shepherd-engineer',
      codeWord: 'NIGHTFALL', label: 'WOLF INTEL'}]]}, section: 'Deploy homing beacon'},
];

async function loyaltyCardProblems(page) {
  const {scroll, reaching} = await measurePageScroll(page);
  const past = await page.locator('.private-loyalty-panel').first().evaluate((panel) =>
    [panel, ...panel.querySelectorAll('*')].filter((element) => { const box = element.getBoundingClientRect();
      return box.width > 0 && box.right > innerWidth + 0.5; })
      .map((element) => `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).trim().split(/\s+/)[0]}` : ''} `
        + `"${element.textContent.trim().replace(/\s+/g, ' ').slice(0, 32)}" ends at ${Math.round(element.getBoundingClientRect().right)}px`));
  return [...(scroll > 0 ? [`the page scrolls ${scroll}px sideways: ${reaching.slice(0, 8).join('; ')}`] : []),
    ...past.map((element) => `the card passes the right edge: ${element}`),
    ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.private-loyalty-panel')).map(shownSplit)];
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320 and 390 px phones with 200% text, the Intelligence Agent's, Wolf agent's and Wolf Cult's private cards stay on the phone and keep whole words (#617)`,
    async () => {
      const problems = [];
      for (const scene of LOYALTY_CARD_SCENES) for (const viewport of [NARROW_PHONE, PHONE]) {
        const at = `${scene.name} ${viewport.width}px root 32px`;
        await withConsolePage(scene.target, viewport, async (page) => {
          if (scene.brief) await openBrief(page, {live: scene.live});
          else await applyLiveState(page, scene.live);
          const dialog = page.getByRole('dialog', {name: 'Private result'});
          if (await dialog.isVisible()) {
            await page.keyboard.press('Escape');
            await dialog.waitFor({state: 'hidden', timeout: 5_000});
          }
          const section = page.locator('.private-loyalty-panel__wolf-action', {hasText: scene.section}).first();
          try { await section.waitFor({state: 'visible', timeout: 15_000}); } catch {
            problems.push(`${at}: the card's "${scene.section}" section is not shown`); return;
          }
          await page.locator('.private-loyalty-panel').first().scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/loyalty-card-${scene.name}-${engineName}-${viewport.width}-root32.png`, fullPage: true});
          problems.push(...(await loyaltyCardProblems(page)).map((problem) => `${at}: ${problem}`));
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99, #645 risk review N7): the Wolf Cult leader's intelligence card fixed its heading at
// 18px and its code word at 16px, so with 200% text they read smaller than the card's other lines
// (27.2px). With 200% text, on a 320 px phone and a desktop, the heading and the code word are at
// least the size of the card's other lines and the heading keeps whole words; at default text they
// keep 18px and 16px.
const WOLF_CULT_CARD = {name: 'wolf-cult-card', route: '/ships/aegis/roles', state: liveSession('admiral'), ready: 'main',
  live: {privateLoyalty: {kind: 'wolf-cult', suspicion: 15}, store: [['wolfCultIntelligence', 'setWolfCultIntelligence', {
    sessionId: 'console-text', recipientUid: UID, revision: 1, fortressCoordinate: '4454', suppliesCoordinate: '1964',
    agentUid: 'p-engineer', agentDisplayName: 'Bea Okafor', agentRoleId: 'shepherd-engineer', codeWord: 'NIGHTFALL',
    label: 'WOLF INTEL'}]]}};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the Wolf Cult card's heading and code word grow with 200% text to the card's line size and keep 18px and 16px at default text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [DESKTOP, '32px'], [NARROW_PHONE, '16px']]) {
        const at = `${viewport.width}px root ${rootFontSize}`;
        await withConsolePage(WOLF_CULT_CARD, viewport, async (page) => {
          await applyLiveState(page, WOLF_CULT_CARD.live);
          const dialog = page.getByRole('dialog', {name: 'Private result'});
          if (await dialog.isVisible()) {
            await page.keyboard.press('Escape');
            await dialog.waitFor({state: 'hidden', timeout: 5_000});
          }
          const card = page.locator('.role-brief__rules--wolf-cult-intelligence').first();
          try { await card.waitFor({state: 'visible', timeout: 15_000}); } catch {
            problems.push(`${at}: the Wolf Cult card is not shown`); return;
          }
          await card.scrollIntoViewIfNeeded();
          await card.screenshot({path: `${EVIDENCE}/wolf-cult-card-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const sizes = await card.evaluate((element) => {
            const size = (node) => Number.parseFloat(getComputedStyle(node).fontSize);
            const code = [...element.querySelectorAll(':scope > p')].find((line) => line.textContent.startsWith('Code word //'));
            return {heading: size(element.querySelector('h3')), line: size(element.querySelector('.role-brief__wolf-cult-agent')),
              code: code ? size(code) : null};
          });
          if (sizes.code === null) { problems.push(`${at}: the card has no code word line`); return; }
          if (rootFontSize === '32px') {
            if (sizes.heading + 0.05 < sizes.line) problems.push(`${at}: the heading is ${sizes.heading}px, under the card's ${sizes.line}px lines`);
            if (sizes.code + 0.05 < sizes.line) problems.push(`${at}: the code word is ${sizes.code}px, under the card's ${sizes.line}px lines`);
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'h3', '.role-brief__rules--wolf-cult-intelligence'))
              .map((split) => `${at}: ${shownSplit(split)}`));
          } else {
            if (Math.abs(sizes.heading - 18) > 0.05) problems.push(`${at}: the heading is ${sizes.heading}px at default text, not 18px`);
            if (Math.abs(sizes.code - 16) > 0.05) problems.push(`${at}: the code word is ${sizes.code}px at default text, not 16px`);
          }
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99, #645 Wolf Cult lane follow-up 8): the facilitator's Wolf Cult form kept its status
// line and its "Cult leader //" line at the roster-note size, 0.66rem (10.56px at default text),
// under delivered facts and labels at 0.875rem. At default text and with 200% text, on a 320 px phone
// and a desktop, both lines read at least at the delivered facts' size, stay inside the form and keep
// whole words, and the form stays on the screen.
const GM_WOLF_CULT_FORM = gmState('gm-wolf-cult-form', ['.gm-wolf-cult-intelligence'], {live: {store: [
  ['gmLoyaltyCensus', 'setGmLoyaltyCensus', {revision: 7, entries: [{uid: 'p-admiral', kind: 'wolf-cult', suspicion: 15},
    {uid: 'p-engineer', kind: 'wolf-agent', suspicion: 0}]}],
  ['gmWolfCultIntelligence', 'setGmWolfCultIntelligence', {sessionId: 'console-text', recipientUid: 'p-admiral', revision: 4,
    fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid: 'p-engineer', codeWord: 'NIGHTFALL', label: 'WOLF INTEL'}],
]}});

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the facilitator's Wolf Cult form status and Cult leader lines read at the delivered facts' size at default and 200% text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [NARROW_PHONE, '16px'], [DESKTOP, '16px']]) {
        const at = `${viewport.width}px root ${rootFontSize}`;
        await withConsolePage(GM_WOLF_CULT_FORM, viewport, async (page) => {
          await applyLiveState(page, GM_WOLF_CULT_FORM.live);
          const form = page.locator('.gm-wolf-cult-intelligence__form').first();
          try {
            await form.locator('.gm-wolf-cult-intelligence__delivered').waitFor({state: 'visible', timeout: 15_000});
          } catch { problems.push(`${at}: the Wolf Cult form and its delivered facts are not shown`); return; }
          await form.scrollIntoViewIfNeeded();
          await form.screenshot({path: `${EVIDENCE}/gm-wolf-cult-form-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const facts = await form.evaluate((element) => {
            const size = (node) => Number.parseFloat(getComputedStyle(node).fontSize);
            const box = element.getBoundingClientRect();
            const lines = [...element.querySelectorAll(':scope > p')].map((line) => {
              const own = line.getBoundingClientRect();
              return {text: line.textContent.trim().slice(0, 40), size: size(line),
                inside: own.left >= box.left - 1 && own.right <= box.right + 1 && line.scrollWidth <= line.clientWidth + 1};
            });
            return {delivered: size(element.querySelector('.gm-wolf-cult-intelligence__delivered p')), lines};
          });
          if (!facts.lines.some((line) => line.text.startsWith('Cult leader //')) ||
              !facts.lines.some((line) => line.text.startsWith('Current delivery //'))) {
            problems.push(`${at}: the form shows ${JSON.stringify(facts.lines.map((line) => line.text))}, not the Cult leader and status lines`);
          }
          for (const line of facts.lines) {
            if (line.size + 0.05 < facts.delivered) problems.push(`${at}: "${line.text}" is ${line.size}px, under the delivered facts' ${facts.delivered}px`);
            if (!line.inside) problems.push(`${at}: "${line.text}" reaches past the form`);
          }
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, '.gm-wolf-cult-intelligence__form > p', '.gm-wolf-cult-intelligence'))
            .map((split) => `${at}: ${shownSplit(split)}`));
          const edges = await form.evaluate((element) => { const box = element.getBoundingClientRect();
            return {left: box.left, right: box.right}; });
          if (edges.left < -0.5 || edges.right > viewport.width + 0.5) {
            problems.push(`${at}: the form spans ${Math.round(edges.left)}-${Math.round(edges.right)}px on a ${viewport.width}px screen`);
          }
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99, 0.5.98 typography review S1): the Wolf Cult card's "Other Wolf agent" line kept the
// card's 0.85rem lines, so at 320 px with 200% text only about 12 characters fit a line and any
// longer word in the agent's name split mid-word. With a 14- and a 17-letter name, the line keeps
// whole words on 320 and 390 px phones with 200% text, and at default text it keeps 13.6px.
const WOLF_CULT_LONG_NAME = {...WOLF_CULT_CARD, name: 'wolf-cult-long-name', live: {...WOLF_CULT_CARD.live,
  store: [['wolfCultIntelligence', 'setWolfCultIntelligence', {...WOLF_CULT_CARD.live.store[0][2],
    agentDisplayName: 'Christopherson Featherstonehaugh'}]]}};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the Wolf Cult card's Other Wolf agent line keeps a 17-letter surname whole on 320 and 390 px phones with 200% text and keeps 13.6px at default text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [PHONE, '32px'], [NARROW_PHONE, '16px']]) {
        const at = `${viewport.width}px root ${rootFontSize}`;
        await withConsolePage(WOLF_CULT_LONG_NAME, viewport, async (page) => {
          await applyLiveState(page, WOLF_CULT_LONG_NAME.live);
          const dialog = page.getByRole('dialog', {name: 'Private result'});
          if (await dialog.isVisible()) {
            await page.keyboard.press('Escape');
            await dialog.waitFor({state: 'hidden', timeout: 5_000});
          }
          const line = page.locator('.role-brief__wolf-cult-agent').first();
          try { await line.waitFor({state: 'visible', timeout: 15_000}); } catch {
            problems.push(`${at}: the Other Wolf agent line is not shown`); return;
          }
          await line.scrollIntoViewIfNeeded();
          await page.locator('.role-brief__rules--wolf-cult-intelligence').first().screenshot({
            path: `${EVIDENCE}/wolf-cult-long-name-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          const text = (await line.textContent()).trim();
          if (text !== 'Other Wolf agent // Christopherson Featherstonehaugh (Shepherd Engineer)') {
            problems.push(`${at}: the line reads "${text}"`);
          }
          if (rootFontSize === '32px') {
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, '.role-brief__wolf-cult-agent',
              '.role-brief__rules--wolf-cult-intelligence')).map((split) => `${at}: ${shownSplit(split)}`));
          } else {
            const size = await line.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
            if (Math.abs(size - 13.6) > 0.05) problems.push(`${at}: the line is ${size}px at default text, not 13.6px`);
          }
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.5.99 round 6): WebKit lays out a native select at its own height and replaces the author
// min-height, so a select styled with min-height: 44px stood 20-23 px tall in Safari, under the
// touch floor (the facilitator's small-ship Host ship select, 20 px at default text). Every visible
// single-line select on the console pages, facilitator scenes and harness panels this gate reaches
// is at least 44 px tall, in Chromium and WebKit, on a 320 px phone at default and 200% text, at
// 1440x900 and in 844x390 landscape. Each named target must show at least one select.
const SELECT_SWEEP_CASES = [[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [DESKTOP, '16px'], [SHORT_LANDSCAPE, '16px']];
// Round 7 adds the president workspace (office and Dione console) and, from prepared views, the Dione's
// Maliades range choices and the facilitator's failed-jump adjudication, whose own lower min-height
// (2.6rem, 2.25rem) stood under the floor; those two also show their whole chosen text.
const selectSweepTargets = () => [...PAGES.filter((target) => target.ready.includes('select')), SMALL_SHIP_GM, GM_ELECTION,
  GM_WOLF_PREPARATION, GM_CONSOLE, GM_AWAY, ...PRESIDENT_PAGES,
  // #617 (0.6.0): the 0.5.99 typography review's real-shell scenes: the failed-jump panel in the
  // facilitator console, the Wing Commander with live wings, and the Hummingbird and Condor with
  // Coordination closed.
  GM_JUMP_FAILURE, WING_COMMANDER_LIVE, HUMMINGBIRD_CLOSED, CONDOR_CLOSED];
const SELECT_SWEEP_HARNESS = [['battle-sheet', '#aegis-cnc-title'],
  ['boa-support', (page) => page.getByRole('combobox', {name: 'Boa target', exact: true})],
  ['maliades-range', (page) => page.getByRole('combobox', {name: 'Maliades Medium attack target', exact: true}),
    {chosen: '.dione-maliades-range'}],
  ['jump-failure', (page) => page.getByRole('button', {name: 'Check failed jumps', exact: true}), {chosen: '.jump-failure-panel',
    prepare: async (page) => {
      await page.getByRole('button', {name: 'Check failed jumps', exact: true}).click();
      await page.getByRole('combobox', {name: 'Failed-jump consequence for ICEBREAKER', exact: true}).waitFor({state: 'visible', timeout: 10_000});
    }}]];

const shortSelects = (page) => page.evaluate(() => {
  const found = [];
  for (const select of document.querySelectorAll('select')) {
    if (select.multiple || select.size > 1) continue;
    const box = select.getBoundingClientRect();
    if (box.width <= 2 || select.getClientRects().length === 0 || getComputedStyle(select).visibility !== 'visible') continue;
    const name = select.getAttribute('aria-label') || select.labels?.[0]?.textContent.trim().slice(0, 40) || select.id || select.name;
    found.push({name, height: Math.round(box.height * 10) / 10});
  }
  return found;
});

// #617 (0.6.0): every visible button in a player or facilitator panel (the route's content, not the
// app header, the fleet ticker or a corner notice) keeps the same 44 px touch target, at least 44 px
// tall and 44 px wide: the facilitator's failed-jump buttons stood 36 px tall. The star chart's
// system nodes are left out: they lie on the chart's tilted plane, so a 48 px node projects 33 to
// 43 px tall, and giving them a 44 px projected target is a change to the chart's 3D design,
// recorded as a follow-up in the #617 handback rather than made in this layout lane.
const shortButtons = (page) => page.evaluate(() => {
  const found = [];
  for (const button of document.querySelectorAll('main button, main [role="button"]')) {
    if (button.closest('.app-header, .fleet-broadcast, .cic-notice-region') || button.matches('.starmap__node')) continue;
    const box = button.getBoundingClientRect();
    if (box.width <= 2 || button.getClientRects().length === 0 || !button.checkVisibility({visibilityProperty: true})) continue;
    const name = (button.getAttribute('aria-label') || button.textContent).trim().replace(/\s+/g, ' ').slice(0, 48);
    found.push({name, height: Math.round(box.height * 10) / 10, width: Math.round(box.width * 10) / 10});
  }
  return found;
});

for (const [engineName, sfMonoWidth] of [['chromium', true], ['webkit', false]]) {
  engineTest(engineName, `in ${engineName}, every visible select and every panel button the gate reaches is at least 44 px tall (buttons also 44 px wide) on a 320 px phone at default and 200% text, at 1440x900 and in 844x390 landscape (#617)`,
    async () => {
      const problems = [];
      const seen = new Map();
      const record = (label, at, selects, buttons = []) => {
        seen.set(label, (seen.get(label) ?? 0) + selects.length);
        problems.push(...selects.filter(({height}) => height < 44 - 0.5)
          .map(({name, height}) => `${label} ${at}: select "${name}" is ${height}px tall, under 44px`));
        problems.push(...buttons.filter(({height, width}) => height < 44 - 0.5 || width < 44 - 0.5)
          .map(({name, height, width}) => `${label} ${at}: button "${name}" is ${width}x${height}px, under 44px`));
      };
      for (const target of selectSweepTargets()) {
        for (const [viewport, rootFontSize] of SELECT_SWEEP_CASES) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withConsolePage(target, viewport, async (page) => {
            if (target.live) await applyLiveState(page, target.live);
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            record(target.name, at, await shortSelects(page), await shortButtons(page));
          }, {rootFontSize, sfMonoWidth, engine: engineName === 'chromium' ? browser : webkitBrowser});
        }
      }
      for (const [scene, ready, {chosen, prepare} = {}] of SELECT_SWEEP_HARNESS) {
        for (const [viewport, rootFontSize] of SELECT_SWEEP_CASES) {
          const at = `${viewport.width}x${viewport.height} root ${rootFontSize}`;
          await withHarnessPanel(scene, viewport, ready, async (page) => {
            if (prepare) await prepare(page);
            record(scene, at, await shortSelects(page));
            if (chosen) problems.push(...(await measureChosenText(page, chosen)).map((problem) => `${scene} ${at}: ${problem}`));
          }, {rootFontSize, sfMonoWidth, engine: engineName === 'chromium' ? browser : webkitBrowser});
        }
      }
      for (const [label, count] of seen) if (count === 0) problems.push(`${label}: no visible select was shown to measure`);
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// ---------------------------------------------------------------------------------------------
// #617 (0.6.0): the 0.5.99 release typography review's should-fix items (S1-S5), its notes N3 and
// N4, the button touch-target sweep and the facilitator Fleet DRADIS plot column in WebKit short
// landscape. Each scene is the real app shell. The phase clock is set relative to this device's
// clock: a closed window's deadline passed two minutes ago, so the console reads it as closed.
const SHORT_LANDSCAPE_DEFAULT = [SHORT_LANDSCAPE, '16px'];
const phaseClock = (timing) => {
  const now = Date.now();
  const at = (offset) => new Date(now + offset).toISOString();
  if (timing === 'coordination-closed') return {turn: 3, teamPhaseEndsAt: at(-1_800_000), openAirspaceEndsAt: at(-120_000),
    airspace: {state: 'lifted', tickerActive: true, pressAccess: false}};
  if (timing === 'team-closed') return {turn: 3, teamPhaseEndsAt: at(-120_000), openAirspaceEndsAt: at(3_600_000),
    airspace: {state: 'restricted', tickerActive: true, pressAccess: false}};
  // A facilitator's emergency hold in lifted Coordination.
  return {turn: 3, teamPhaseEndsAt: at(-1_800_000), openAirspaceEndsAt: at(3_600_000),
    airspace: {state: 'lifted', tickerActive: true, pressAccess: false},
    timerPause: {window: 'open', remainingMs: 295_000, pausedAt: at(-60_000)}};
};
const atCase = (viewport, rootFontSize) => `${viewport.width}x${viewport.height} root ${rootFontSize}`;

// S1: in short landscape at default text the player's DRADIS hold line "Facilitator resume required"
// ran under the ZOOM button, and at 320 px with 200% text "resume" did. Every word of the airspace
// timer lies clear of the compact plot's ZOOM button and inside the plot, on the AEGIS console and on
// the facilitator's compact Fleet DRADIS, and the timer keeps whole words.
const timerWordProblems = (page) => page.evaluate(() => {
  const problems = [];
  const plots = [...document.querySelectorAll('.ship-plot[data-expanded="false"]')].filter((plot) =>
    plot.querySelector('.turn-phase-timer') && plot.checkVisibility());
  if (plots.length === 0) return ['no compact DRADIS shows an airspace timer'];
  for (const plot of plots) {
    const timer = plot.querySelector('.turn-phase-timer');
    const toggle = plot.querySelector('.ship-plot__toggle');
    const plotBox = plot.getBoundingClientRect();
    const toggleBox = toggle?.getBoundingClientRect();
    if (!toggleBox) { problems.push('the compact DRADIS has no ZOOM button'); continue; }
    const walker = document.createTreeWalker(timer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        for (const rect of range.getClientRects()) {
          if (rect.width === 0) continue;
          const at = `"${match[0]}" at ${Math.round(rect.left)}-${Math.round(rect.right)}x${Math.round(rect.top)}-${Math.round(rect.bottom)}`;
          if (rect.left < toggleBox.right - 0.5 && rect.right > toggleBox.left + 0.5 &&
            rect.top < toggleBox.bottom - 0.5 && rect.bottom > toggleBox.top + 0.5) {
            problems.push(`${at} lies under ZOOM at ${Math.round(toggleBox.left)}-${Math.round(toggleBox.right)}x${Math.round(toggleBox.top)}-${Math.round(toggleBox.bottom)}`);
          }
          if (rect.left < plotBox.left - 0.5 || rect.right > plotBox.right + 0.5 || rect.bottom > plotBox.bottom + 0.5) {
            problems.push(`${at} runs outside the plot at ${Math.round(plotBox.left)}-${Math.round(plotBox.right)}x${Math.round(plotBox.top)}-${Math.round(plotBox.bottom)}`);
          }
        }
      }
    }
  }
  return problems;
});
const HOLD_CASES = [SHORT_LANDSCAPE_DEFAULT, [NARROW_PHONE, '32px'], [NARROW_PHONE, '16px'], [PHONE, '16px'], [DESKTOP, '16px'],
  [SHORT_LANDSCAPE, '32px']];
const AEGIS_HOLD = {...AEGIS_CONSOLE, name: 'aegis-dradis-hold', ready: '.ship-plot'};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the DRADIS hold line keeps every word clear of the ZOOM button and whole, on the AEGIS console and the facilitator's compact Fleet DRADIS, at 844x390, on phones and desktop at default and 200% text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of HOLD_CASES) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(AEGIS_HOLD, viewport, async (page) => {
          await applyLiveState(page, {session: {turnPhase: phaseClock('hold')}});
          await page.locator('.ship-plot .turn-phase-timer small').first().waitFor({state: 'visible', timeout: 10_000});
          await page.locator('.ship-plot').first().screenshot({path: `${EVIDENCE}/dradis-hold-aegis-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...[...await timerWordProblems(page),
            ...unhyphenatedSplits(await measureWordBreaks(page, '.turn-phase-timer > *', '.ship-plot')).map(shownSplit)]
            .map((problem) => `AEGIS ${at}: ${problem}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      await withDevApp(async (appUrl) => {
        for (const [viewport, rootFontSize] of HOLD_CASES) {
          const at = atCase(viewport, rootFontSize);
          await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
            await page.locator('.gm-dradis .turn-phase-timer small').first().waitFor({state: 'visible', timeout: 20_000});
            await page.locator('.gm-dradis .ship-plot').first().screenshot({path: `${EVIDENCE}/dradis-hold-gm-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...[...await timerWordProblems(page),
              ...unhyphenatedSplits(await measureWordBreaks(page, '.turn-phase-timer > *', '.ship-plot')).map(shownSplit)]
              .map((problem) => `facilitator ${at}: ${problem}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// S2: the Wing Commander's craft card values, live. With a live fighter count and Construction Bay
// state, at 320 px with 200% text "Construction" split ("Constructio / n Bay standard"); the gate's
// fixture only drew "awaiting live server state" values. Every craft card keeps whole words with
// live values on 320 and 390 px phones with 200% text, and the live values are the ones shown.
const aegisLiveSession = (timing) => ({session: {
  turnPhase: phaseClock(timing), shipResources: {aegis: {ore: 6, fuel: 5, food: 10, water: 8, materials: 4, securityTeams: 2}},
  maintenanceCycles: {aegis: {step: 7, revision: 4, turn: 3, results: {}, charges: ['construction-bay'], refuelled: []}},
  shipDamage: {aegis: {damagedSystemIds: [], destroyed: false}}, shipUpgrades: {aegis: []},
  fighterWingCounts: {'fighter-wing-alpha': {count: 3, revision: 2}, 'fighter-wing-bravo': {count: 2, revision: 2}}}});
const WING_COMMANDER_LIVE = {...WING_COMMANDER_PAGE, name: 'wing-commander-live', live: aegisLiveSession('team-closed')};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the Wing Commander's craft cards keep every live value whole on 320 and 390 px phones with 200% text (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [PHONE, '32px'], [NARROW_PHONE, '16px']]) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(WING_COMMANDER_LIVE, viewport, async (page) => {
          await applyLiveState(page, WING_COMMANDER_LIVE.live);
          const values = await page.locator('.aegis-craft dd').allTextContents();
          for (const live of ['4 fighters // Construction Bay standard', '3 fighters // revision 2', 'Construction Bay // standard']) {
            if (!values.some((value) => value.trim() === live)) problems.push(`${at}: no craft value reads "${live}"`);
          }
          await page.locator('.aegis-craft').nth(1).scrollIntoViewIfNeeded();
          await page.locator('.aegis-craft').nth(1).screenshot({path: `${EVIDENCE}/wing-commander-live-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.aegis-craft-grid'))
            .map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// S3: with Coordination closed, the Hummingbird's and Condor's closed-window notices, and the older
// splits on those screens ("automatical / ly", "departu / re", "survivo / rs", "Coordinatio / n.",
// "Recharg / e"), broke mid-word at 320 px with 200% text. Every word on both shuttle consoles stays
// whole there, the notices included.
const HUMMINGBIRD_CLOSED = {name: 'hummingbird-closed', route: '/shuttles/hummingbird', ready: '.console-workspace',
  state: preparedSession('quellon-explorer', {
    shuttleControl: {hummingbird: {shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: UID, holderUid: UID, revision: 3}},
    shuttleDockings: [{shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START'}]}),
  live: {session: {turnPhase: phaseClock('coordination-closed'), shuttleFuelled: {hummingbird: true},
    shuttleCargo: {hummingbird: {food: 1, water: 2}},
    shipResources: {quellon: {ore: 6, fuel: 5, food: 10, water: 8, materials: 4, securityTeams: 2}}}}};
const CONDOR_CLOSED = {name: 'condor-closed', route: '/shuttles/condor', ready: '.console-workspace',
  state: (() => {
    const state = preparedSession('quellon-engineer', {
      shuttleControl: {condor: {shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: UID, holderUid: UID, revision: 4}},
      shuttleDockings: [{shuttleId: 'condor', shipId: 'quellon', dockedAt: STAMP}]});
    state.session.activeRoleIds = ['joint-engineering-quellon-refinery', 'quellon-engineer'];
    state.session.activeVesselIds = ['quellon', 'refinery-124'];
    return state;
  })(),
  live: {session: {turnPhase: phaseClock('coordination-closed'), shuttleFuelled: {condor: true}, serviceShuttleRecharges: {},
    maintenanceCycles: {quellon: {step: 0, revision: 9, turn: 3, results: {7: 'Maintenance cycle complete.'},
      charges: ['jump-drive'], refuelled: ['condor'], completedAt: STAMP}},
    shipDamage: {quellon: {damagedSystemIds: [], destroyed: false}},
    shipResources: {quellon: {ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2}}}}};
const CLOSED_NOTICE = /^(Coordination window closed|Team Time ended) \/\//;
const closedNoticeTexts = (page) => page.evaluate((pattern) => [...document.querySelectorAll('p, [role="note"]')]
  .filter((element) => element.checkVisibility() && new RegExp(pattern).test(element.textContent.trim()))
  .map((element) => element.textContent.trim()), CLOSED_NOTICE.source);

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the Hummingbird and Condor consoles keep every word whole with Coordination closed on a 320 px phone with 200% text, the closed-window notices included (#617)`,
    async () => {
      const problems = [];
      for (const [target, notices] of [[HUMMINGBIRD_CLOSED, 2], [CONDOR_CLOSED, 1]]) {
        for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [PHONE, '32px']]) {
          const at = `${target.name} ${atCase(viewport, rootFontSize)}`;
          await withConsolePage(target, viewport, async (page) => {
            await applyLiveState(page, target.live);
            if (target === HUMMINGBIRD_CLOSED) {
              const coordinate = page.getByLabel('Printed system coordinate');
              if (await coordinate.count()) await coordinate.first().fill('5143');
            }
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            const shown = await closedNoticeTexts(page);
            if (shown.length < notices) problems.push(`${at}: ${shown.length} closed-window notices shown, not at least ${notices}: ${JSON.stringify(shown)}`);
            await page.screenshot({path: `${EVIDENCE}/${target.name}-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`, fullPage: true});
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, 'main'))
              .map((split) => `${at}: ${shownSplit(split)}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// S4: in the real facilitator console the failed-jump panel's content ran 432-469 px wide in its
// 272 px desktop column, with its selects past the screen's edge, and at 320 px with 200% text WebKit
// scrolled 498 px sideways. The gate drew the panel only in the standalone harness. In the real
// console, with one unprinted destination and one fuel shortage listed (the harness's list) and the
// longest consequence chosen, the panel's content stays inside it, the panel inside its column and
// the screen, nothing scrolls sideways, every select shows its whole choice and keeps whole words.
const FAILED_JUMPS = [
  {requestId: 'jf-1', shipId: 'icebreaker', origin: '0408', destination: '9999', failureStatus: 'wrong-destination',
    failureRevision: 1, currentTurn: 3, fuelAtFailure: 6},
  {requestId: 'jf-2', shipId: 'refinery-124', origin: '0408', destination: '6798', failureStatus: 'fuel-shortage',
    failureRevision: 1, currentTurn: 3, fuelAtFailure: 2, requiredFuel: 5},
];
const GM_JUMP_FAILURE = gmState('gm-jump-failure', ['.jump-failure-panel'], {live: {states: [SABOTAGE_ALERTS_READY,
  {match: ['Failed jump adjudication', 'Check failed jumps'], index: 0, value: FAILED_JUMPS}]}});
const PANEL_CASES = [[DESKTOP, '16px'], [NARROW_PHONE, '32px'], [PHONE, '32px'], SHORT_LANDSCAPE_DEFAULT, [{width: 1024, height: 768}, '16px']];

const jumpFailurePanelFit = (page) => page.evaluate(() => {
  const problems = [];
  const panel = document.querySelector('.jump-failure-panel');
  if (!panel) return ['no failed-jump panel is shown'];
  const box = panel.getBoundingClientRect();
  const column = panel.parentElement.getBoundingClientRect();
  const name = (element) => `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).trim().split(/\s+/)[0]}` : ''} "${
    (element.getAttribute('aria-label') ?? element.textContent).trim().replace(/\s+/g, ' ').slice(0, 36)}"`;
  if (box.left < column.left - 0.5 || box.right > column.right + 0.5) {
    problems.push(`the panel spans ${Math.round(box.left)}-${Math.round(box.right)}px, outside its column ${Math.round(column.left)}-${Math.round(column.right)}px`);
  }
  if (panel.scrollWidth > panel.clientWidth + 1) problems.push(`the panel holds ${panel.scrollWidth}px of content in ${panel.clientWidth}px`);
  for (const element of panel.querySelectorAll('*')) {
    const own = element.getBoundingClientRect();
    if (own.width === 0 || !element.checkVisibility()) continue;
    if (own.left < box.left - 0.5 || own.right > box.right + 0.5) {
      problems.push(`${name(element)} spans ${Math.round(own.left)}-${Math.round(own.right)}px, outside the panel ${Math.round(box.left)}-${Math.round(box.right)}px`);
    }
    if (own.left < -0.5 || own.right > innerWidth + 0.5) problems.push(`${name(element)} reaches past the screen (${Math.round(own.left)}-${Math.round(own.right)}px)`);
  }
  const scroll = document.documentElement.scrollWidth - innerWidth;
  if (scroll > 0) problems.push(`the page scrolls ${scroll}px sideways`);
  return problems.slice(0, 12);
});

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the facilitator's failed-jump panel fits its column in the real console on desktop, phones with 200% text and short landscape, and shows each chosen consequence in full (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of PANEL_CASES) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(GM_JUMP_FAILURE, viewport, async (page) => {
          await applyLiveState(page, GM_JUMP_FAILURE.live);
          const consequence = page.getByRole('combobox', {name: 'Failed-jump consequence for REFINERY 124', exact: true});
          try { await consequence.waitFor({state: 'visible', timeout: 10_000}); } catch {
            problems.push(`${at}: the failed-jump list is not shown`); return;
          }
          await page.getByRole('combobox', {name: 'Failed-jump consequence for ICEBREAKER', exact: true})
            .selectOption('wrong-location-full-d6-damage');
          await consequence.selectOption('nothing-happens');
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          await page.locator('.jump-failure-panel').scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/gm-jump-failure-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...[...await jumpFailurePanelFit(page), ...await measureChosenText(page, '.jump-failure-panel'),
            ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.jump-failure-panel')).map(shownSplit)]
            .map((problem) => `${at}: ${problem}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// S5 and N2: the Hummingbird harvest panel was a fixed 14px, so its text and its closed-window
// notice stayed 14px at 200% text while the console around them doubled. On a desktop, where no
// width cap applies, the harvest text doubles with the text size. Every closed-window notice on the
// Hummingbird, the Condor and the Wing Commander's flight group reads at least 0.875rem at default
// text, the readable floor docs/AESTHETICS.md sets for operational rules beside a control (the
// scouting notice was 0.86rem). With enlarged text on a phone a notice may stop growing at a width
// cap, as docs/AESTHETICS.md allows, but never below that default-text floor.
const noticeSizes = (page) => page.evaluate((pattern) => {
  const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const notices = [...document.querySelectorAll('p, [role="note"]')].filter((element) => element.checkVisibility()
    && new RegExp(pattern).test(element.textContent.trim()));
  const harvest = document.querySelector('.hummingbird-harvest');
  return {root, harvest: harvest && Number.parseFloat(getComputedStyle(harvest).fontSize),
    notices: notices.map((element) => ({text: element.textContent.trim().slice(0, 48), size: Number.parseFloat(getComputedStyle(element).fontSize)}))};
}, /(Coordination window closed|Team Time ended|Build unavailable \/\/ Team Time ended|Exchange unavailable \/\/ Team Time ended)/.source);

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the Hummingbird harvest text doubles with a 200% root font on a desktop and every closed-window notice reads at least 0.875rem at default text, and never under that floor at 200% text on a phone (#617)`,
    async () => {
      const problems = [];
      const harvestAt = {};
      for (const target of [HUMMINGBIRD_CLOSED, CONDOR_CLOSED, WING_COMMANDER_LIVE]) {
        for (const [viewport, rootFontSize] of [[DESKTOP, '16px'], [DESKTOP, '32px'], SHORT_LANDSCAPE_DEFAULT, [NARROW_PHONE, '32px']]) {
          const at = `${target.name} ${atCase(viewport, rootFontSize)}`;
          await withConsolePage(target, viewport, async (page) => {
            await applyLiveState(page, target.live);
            const sizes = await noticeSizes(page);
            if (sizes.notices.length === 0) problems.push(`${at}: no closed-window notice is shown`);
            // 0.875rem at the default 16px root; with enlarged text on a phone, never under that.
            const floor = viewport === NARROW_PHONE ? 0.875 * 16 : 0.875 * sizes.root;
            for (const notice of sizes.notices) {
              if (notice.size + 0.05 < floor) problems.push(`${at}: "${notice.text}" is ${notice.size}px, under ${floor}px`);
            }
            if (target === HUMMINGBIRD_CLOSED && viewport === DESKTOP) harvestAt[rootFontSize] = sizes.harvest;
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      if (!harvestAt['16px'] || !harvestAt['32px']) problems.push(`the harvest panel was not measured: ${JSON.stringify(harvestAt)}`);
      else if (Math.abs(harvestAt['32px'] - 2 * harvestAt['16px']) > 0.1) {
        problems.push(`the harvest panel is ${harvestAt['16px']}px at default text and ${harvestAt['32px']}px at 200%, not double`);
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// N3: the fighter build and "Move N fighters" controls kept their reason in a sibling paragraph with
// no aria-describedby. With Team Time ended, each disabled control in a panel that shows a
// closed-window reason names a visible element holding that reason in its aria-describedby: the
// fighter builds and wing exchange, the Hummingbird cargo, scouting and harvest controls, and the
// Condor's recharge.
const undescribedClosedControls = (page) => page.evaluate((pattern) => {
  const problems = [];
  const reasons = [...document.querySelectorAll('p, [role="note"]')].filter((element) => element.checkVisibility()
    && new RegExp(pattern).test(element.textContent.trim()));
  let checked = 0;
  for (const reason of reasons) {
    const panel = reason.closest('section, article, form, fieldset') ?? reason.parentElement;
    for (const control of panel.querySelectorAll('button:disabled')) {
      if (!control.checkVisibility()) continue;
      checked += 1;
      const described = (control.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)).filter((element) => element?.checkVisibility());
      if (!described.some((element) => element.textContent.includes(reason.textContent.trim().slice(0, 60)))) {
        problems.push(`"${(control.getAttribute('aria-label') ?? control.textContent).trim().slice(0, 48)}" does not name its reason "${reason.textContent.trim().slice(0, 60)}"`);
      }
    }
  }
  return {problems, checked};
}, /(Coordination window closed|Team Time ended|Build unavailable \/\/ Team Time ended|Exchange unavailable \/\/ Team Time ended)/.source);

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, every disabled control beside a closed-window reason names that reason through aria-describedby: fighter builds, the wing exchange, Hummingbird and Condor (#617)`,
    async () => {
      const problems = [];
      for (const [target, least] of [[WING_COMMANDER_LIVE, 3], [HUMMINGBIRD_CLOSED, 3], [CONDOR_CLOSED, 1]]) {
        await withConsolePage(target, DESKTOP, async (page) => {
          await applyLiveState(page, target.live);
          const {problems: found, checked} = await undescribedClosedControls(page);
          if (checked < least) problems.push(`${target.name}: ${checked} closed controls checked, not at least ${least}`);
          problems.push(...found.map((problem) => `${target.name}: ${problem}`));
        }, {engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// N4 (#681): in WebKit at 320 px with 200% text the Warrior Captain's brief scrolled 191 px sideways
// while a site F away mission was open on it. The 0.5.99 review blamed the background DRADIS's grid
// lines, the only boxes it listed past the edge, but hiding them changes nothing: the overflow is the
// away-mission card's opportunity select, whose unshown options (the longest is F-3's task) WebKit
// lays out on one unbroken line past the card. Opened from the console as a player opens it, with the
// mission assigned, the brief does not scroll sideways on 320 and 390 px phones at 200% text, and the
// select shows the whole chosen task, F-3's included, in either engine.
const SITE_F_TASKS = (() => {
  const cards = readFileSync(resolve('functions/src/missionCards.ts'), 'utf8');
  return ['F-1', 'F-2', 'F-3'].map((id) => {
    const found = cards.match(new RegExp(`id: '${id}',\\s*description: '([^']+)'`));
    assert.ok(found, `the ${id} task wording was found in functions/src/missionCards.ts`);
    return {id, label: found[1]};
  });
})();
const SITE_F_MISSION = {sourceCycle: 2,
  publicState: {missionId: 'mission-site-f', groupId: 'fleet-1', siteCode: 'F', revision: 2, phase: 'assignment-ready',
    status: 'active', overrun: false, missionLeaderUid: UID, participantCount: 1, opportunities: SITE_F_TASKS,
    requestCounts: [], outcomes: null, rewards: null, specialRewards: null,
    custody: {status: 'mission-leader', holderUid: UID, shipId: null}, legalDropOffShipIds: ['dione']},
  privateState: {missionId: 'mission-site-f', participantUid: UID, revision: 2, phase: 'assignment-ready',
    cards: [{id: 'A♥', value: 10, status: 'remaining', opportunityId: null}], reclamatorSalvage: null}};
const WARRIOR_BRIEF = {name: 'warrior-brief', route: '/console', ready: '.app-header',
  state: (() => {
    const state = preparedSession('dione-engineer');
    Object.assign(state.session, {activeRoleIds: ['dione-engineer', 'warrior-captain'], activeVesselIds: ['dione', 'warrior']});
    Object.assign(state.me, {replacementRoleId: 'warrior-captain', replacementStatus: null, activeConsoleRoleId: null});
    return state;
  })(),
  live: {roleBrief: {assignmentUid: UID, roleId: 'warrior-captain', roleName: 'Warrior Captain', vesselName: 'Warrior',
    text: 'Command the Warrior. Salvage after Wolf attacks and on away missions.', commonRules: 'Keep this brief private.',
    ownedCraftIds: [], setupRevision: 1}}};

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the Warrior Captain's brief with a site F away mission open does not scroll sideways on 320 and 390 px phones with 200% text, and its task select shows the whole chosen task (#617, #681)`,
    async () => {
      const problems = [];
      for (const viewport of [NARROW_PHONE, PHONE]) {
        await withConsolePage(WARRIOR_BRIEF, viewport, async (page) => {
          await openBrief(page, WARRIOR_BRIEF);
          await applyLiveState(page, {...WARRIOR_BRIEF.live, states: [{match: ['Away mission workspace',
            'Reconnect to refresh the current mission state'], index: 0,
          value: {status: 'ready', missions: [SITE_F_MISSION], projectionMissing: false}}]});
          const select = page.locator('.away-mission-lifecycle select').first();
          await select.waitFor({state: 'visible', timeout: 15_000});
          await page.evaluate(() => scrollTo(0, 0));
          const {scroll, reaching} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${viewport.width}px: the brief scrolls ${scroll}px sideways:\n  ${reaching.slice(0, 6).join('\n  ')}`);
          await select.selectOption('F-3');
          await select.scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/warrior-brief-${engineName}-${viewport.width}-root32.png`});
          problems.push(...(await measureChosenText(page, '.away-mission-lifecycle')).map((problem) => `${viewport.width}px: ${problem}`));
          const after = await measurePageScroll(page);
          if (after.scroll > 0) problems.push(`${viewport.width}px: with F-3 chosen the brief scrolls ${after.scroll}px sideways`);
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// The facilitator's Fleet DRADIS in short landscape at 200% text: its plot column scrolls beside the
// perspective controls, and WebKit's keyboard could reach only the readouts in it, never the column,
// so the plot could not be scrolled from the keyboard. Moving forward from the dialog's start, the
// keyboard reaches the scrolling plot column, and PageDown there scrolls it.
async function gmPlotColumnKeyboardProblems(page, engineName) {
  const column = await page.evaluate(() => {
    const scrollers = [...document.querySelectorAll('.gm-dradis-modal, .gm-dradis-modal *')].filter((element) => {
      const style = getComputedStyle(element);
      return /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1
        && element.closest('.gm-dradis-modal__plot, .gm-dradis-modal__plot *') !== null;
    });
    scrollers.forEach((element, index) => element.setAttribute('data-plot-scroller', String(index)));
    return scrollers.map((element) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]}`);
  });
  if (column.length === 0) return ['no part of the plot column scrolls, so the case does not hold'];
  await page.locator('.gm-dradis-modal').first().evaluate((dialog) => dialog.focus());
  for (let press = 0; press < 30; press += 1) {
    await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
    const at = await page.evaluate(() => document.activeElement?.getAttribute('data-plot-scroller'));
    if (at === null || at === undefined) continue;
    const before = await page.evaluate((index) => document.querySelector(`[data-plot-scroller="${index}"]`).scrollTop, at);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    const after = await page.evaluate((index) => document.querySelector(`[data-plot-scroller="${index}"]`).scrollTop, at);
    return after > before ? [] : [`PageDown on the focused plot column (${column[at]}) does not scroll it`];
  }
  return [`the keyboard never reaches the scrolling plot column (${column.join(', ')})`];
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, in short landscape at 200% text the facilitator's Fleet DRADIS plot column takes keyboard focus and scrolls from the keyboard (#617)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        await withDevAppPage(appUrl, GM_DRADIS_SCENE, SHORT_LANDSCAPE, async (page) => {
          await openGmFleetDradis(page);
          problems.push(...await gmPlotColumnKeyboardProblems(page, engineName));
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #530 (0.6.1 proof gap, reproduced in 0.6.2): the facilitator's Fleet DRADIS sometimes opened with no
// contacts ("DRADIS // LOCAL FIX UNAVAILABLE"). The fixture blocks the network, so about 10 s after the
// page loads Firestore reports itself offline and its GM discovery listener gives the app its cached
// chart, which the app rightly withdraws until the server reauthorizes the facilitator: the session loses
// its GM navigation revision, every plot sample is refused, and the plot is cleared. A case that opened
// DRADIS after that point (a slow first page in a full run) timed out. The facilitator fixture describes
// a live, server-fresh facilitator, so its chart revision holds after Firestore's offline report, and
// DRADIS opened after it shows every contact.
async function firestoreOfflineReport(page) {
  const offline = (message) => message.text().includes('Could not reach Cloud Firestore backend');
  if ((await page.consoleMessages()).some(offline)) return;
  await page.waitForEvent('console', {predicate: offline, timeout: 30_000});
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the facilitator's Fleet DRADIS fixture keeps its chart after the blocked network takes Firestore offline, and DRADIS opened then shows every contact (#530)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        await withDevAppPage(appUrl, GM_DRADIS_SCENE, SHORT_LANDSCAPE, async (page) => {
          await firestoreOfflineReport(page);
          // Longer than one plot sample (5 s), so the plot has been sampled since the offline report.
          const withdrawn = await page.evaluate(async () => {
            const {useSessionStore} = await import('/src/store/useSessionStore.ts');
            const seen = new Set();
            const started = performance.now();
            while (performance.now() - started < 6_000) {
              const revision = useSessionStore.getState().session?.gmNavigationRevision;
              if (revision !== 2) seen.add(String(revision));
              await new Promise((done) => setTimeout(done, 50));
            }
            return [...seen];
          });
          if (withdrawn.length) problems.push(`the facilitator's GM navigation revision was withdrawn (seen ${withdrawn.join(', ')}) after Firestore's offline report`);
          await openGmFleetDradis(page);
        }, {rootFontSize: '16px', engine: engineFor(engineName)});
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.6.0 follow-ups): words still split mid-word at 320 px with 200% text on screens outside the
// 0.5.99 review's listed items. Each is opened as a player reaches it, in the real app shell.
// - The away-mission card's per-card label ("Opportunity for A♥") split "Opportun / ity" on the Warrior
//   Captain's brief, whose command channel and Submit button split too.
// - The Vulcan Captain's brief: its command channel ("Additiona / l", "Coordinati / on",
//   "authoritat / ive", "independen / tly"), above the Additional Labour panel.
// - The Gorgoneion Captain's brief: its command channel ("Coordinati / on", "authoritat / ive").
// - The AEGIS Jump Drive's power label while a jump's outcome is unconfirmed and its exact retry is
//   offered, at 100% power ("Pow / er jum / p dri / ve").
// On a 320 px phone with 200% text every word in each brief, and in the AEGIS console, stays whole,
// in Chromium and in WebKit.
const smallShipBrief = (roleId, roleName, vesselName, session) => {
  const state = preparedSession(null);
  Object.assign(state.session, {activeRoleIds: ['admiral', 'dione-captain'], activeVesselIds: ['aegis', 'dione'], ...session});
  Object.assign(state.me, {seatId: null, assignedRoleId: null, activeConsoleRoleId: null, replacementRoleId: roleId,
    replacementStatus: null, fleetGroupId: 'fleet-1'});
  return {name: `${roleId}-brief`, route: '/console', ready: '.app-header', state,
    live: {roleBrief: {assignmentUid: UID, roleId, roleName, vesselName, text: `Command the ${vesselName}.`,
      commonRules: 'Keep this brief private.', ownedCraftIds: [], setupRevision: 1}}};
};
const VULCAN_BRIEF = smallShipBrief('vulcan-captain', 'Vulcan Captain', 'Vulcan', {
  smallShipStates: {vulcan: {id: 'vulcan', hostShipId: 'aegis', dockingRevision: 1, population: 15_000, unrest: 0,
    cycle: {step: 5, revision: 3, turn: 3, results: {}, charges: ['additional-labour-1']}}},
  maintenanceCycles: {dione: {step: 0, revision: 0, results: {}, charges: [], refuelled: []}},
  shipDamage: {dione: {damagedSystemIds: [], destroyed: false}}});
const GORGONEION_BRIEF = smallShipBrief('gorgoneion-captain', 'Gorgoneion Captain', 'Gorgoneion', {
  smallShipStates: {gorgoneion: {id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2, population: 1000, unrest: 0,
    cycle: {step: 0, revision: 8, results: {}, charges: ['jump-drive'], turn: 3, chargingSkipped: false, startedAt: ''}}}});

const AEGIS_JUMP_RETRY = {...AEGIS_CONSOLE, name: 'aegis-jump-retry', state: (() => {
  const state = preparedSession('admiral');
  Object.assign(state.session, {activeVesselIds: ['aegis'], activeRoleIds: ['admiral'],
    shipGalacticCoordinates: {aegis: '0000'},
    shipResources: {aegis: {ore: 6, fuel: 5, food: 10, water: 8, materials: 4, securityTeams: 2}},
    maintenanceCycles: {aegis: {step: 0, revision: 4, turn: 3, results: {7: 'Maintenance cycle complete.'},
      charges: ['jump-drive'], refuelled: [], completedAt: STAMP}},
    shipDamage: {aegis: {damagedSystemIds: [], destroyed: false}},
    shipJumpStates: {aegis: {revision: 2, emergencyJumpUsed: false, lastFailureRequestId: 'failed-jump'}}});
  return state;
})()};

// As the 0.5.99 review reached it: the destination is locked and the drive powered to 100% in an open
// Coordination window, the jump's outcome is unconfirmed, so its exact retry is offered, and then the
// window closes. Offline, the console refuses to send a jump at all, so the unconfirmed attempt and
// its notice go into the Jump Drive's own state (named hooks, checked against its hook layout).
const JUMP_DRIVE_HOOKS = {match: ['Retry jump confirmation', 'JUMP STATUS UNCONFIRMED'], layout: [['destination', 'string'],
  ['blindMode', 'boolean'], ['scrambledDigits', 'string'], ['reducedMotion', 'boolean'], ['locked', 'boolean'],
  ['power', 'number'], ['pending', 'boolean'], ['notice', 'string'], ['localLockoutUntil', 'undefined|string'],
  ['attempt', 'null|object']]};
const UNCONFIRMED_JUMP = [
  {...JUMP_DRIVE_HOOKS, name: 'attempt', value: {sessionId: 'console-text', shipId: 'aegis', destination: '1000', requestId: 'jump-retry-617'}},
  {...JUMP_DRIVE_HOOKS, name: 'notice', value: 'JUMP STATUS UNCONFIRMED // RETRY TO CHECK THE SAME REQUEST'},
];
async function openJumpRetry(page) {
  const now = Date.now();
  await applyLiveState(page, {session: {...AEGIS_JUMP_RETRY.state.session, turnPhase: {turn: 3,
    teamPhaseEndsAt: new Date(now - 1_800_000).toISOString(), openAirspaceEndsAt: new Date(now + 3_600_000).toISOString(),
    airspace: {state: 'lifted', tickerActive: true, pressAccess: false}}}});
  const region = page.getByRole('region', {name: 'AEGIS Jump Drive control', exact: true});
  await region.getByRole('button', {name: 'Increase coordinate digit 1'}).click();
  await region.getByRole('button', {name: /lock destination coordinates/i}).click();
  await region.getByRole('slider', {name: /jump drive power/i}).evaluate((element) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, '100');
    element.dispatchEvent(new Event('input', {bubbles: true}));
    element.dispatchEvent(new Event('change', {bubbles: true}));
  });
  await region.getByRole('button', {name: /^Jump to 1000/}).waitFor({state: 'visible', timeout: 15_000});
  await applyLiveState(page, {session: {...AEGIS_JUMP_RETRY.state.session, turnPhase: phaseClock('coordination-closed')},
    states: UNCONFIRMED_JUMP});
  await region.getByRole('button', {name: 'Retry jump confirmation'}).waitFor({state: 'visible', timeout: 15_000});
  await region.getByText('100%', {exact: true}).waitFor({state: 'visible', timeout: 15_000});
  return region;
}

const WORD_SPLIT_SCENES = [
  {target: WARRIOR_BRIEF, within: '.role-brief', claim: 'the Warrior Captain\'s brief with a site F away-mission card open (Opportunity for A♥)',
    open: async (page) => {
      await openBrief(page, WARRIOR_BRIEF);
      await applyLiveState(page, {...WARRIOR_BRIEF.live, states: [{match: ['Away mission workspace',
        'Reconnect to refresh the current mission state'], index: 0,
      value: {status: 'ready', missions: [SITE_F_MISSION], projectionMissing: false}}]});
      await page.getByText('Opportunity for A♥').first().waitFor({state: 'visible', timeout: 15_000});
      return '.away-mission-lifecycle__card';
    }},
  {target: VULCAN_BRIEF, within: '.role-brief', claim: 'the Vulcan Captain\'s brief and its Additional Labour panel',
    open: async (page) => {
      await openBrief(page, VULCAN_BRIEF);
      await page.locator('.extra-ship-workspace').waitFor({state: 'visible', timeout: 15_000});
      await page.locator('.vulcan-labour-panel select').first().waitFor({state: 'visible', timeout: 15_000});
      return '.extra-ship-workspace__actions';
    }},
  {target: GORGONEION_BRIEF, within: '.role-brief', claim: 'the Gorgoneion Captain\'s brief',
    open: async (page) => {
      await openBrief(page, GORGONEION_BRIEF);
      await page.locator('.extra-ship-workspace__actions').waitFor({state: 'visible', timeout: 15_000});
      return '.extra-ship-workspace__actions';
    }},
  {target: AEGIS_JUMP_RETRY, within: '.console-workspace', claim: 'the AEGIS Jump Drive with an unconfirmed jump\'s retry offered (its power label)',
    open: async (page) => {
      await openJumpRetry(page);
      return '.jump-drive__power-module';
    }},
];

for (const engineName of ['chromium', 'webkit']) {
  for (const {target, within, claim, open} of WORD_SPLIT_SCENES) {
    engineTest(engineName, `in ${engineName} on a 320 px phone with 200% text, ${claim} keeps every word whole (#617)`,
      async () => {
        const problems = [];
        await withConsolePage(target, NARROW_PHONE, async (page) => {
          const shown = await open(page);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          await page.locator(shown).first().scrollIntoViewIfNeeded();
          await page.screenshot({path: `${EVIDENCE}/word-splits-${target.name}-${engineName}-320-root32.png`});
          await page.screenshot({path: `${EVIDENCE}/word-splits-${target.name}-${engineName}-320-root32-full.png`, fullPage: true});
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, within)).map(shownSplit));
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
        assert.deepEqual(problems, [], problems.join('\n'));
      });
  }
}

// #617 (0.6.0 typography review S3): with a destination locked, the AEGIS Jump Drive header sets the
// DESTINATION LOCKED badge beside its title. On a 320 px phone at default text the drive is wider than
// the 9.5rem wrap query, so the header stayed on one row and squeezed the title column to about 60 px:
// Chromium split "contr / ol", WebKit "Driv / e", "cont / rol", "navigatio / n" and "coordinat / e".
// On 320 and 390 px phones at default text, and on a 320 px phone with 200% text, every word in the
// header stays whole, in Chromium and in WebKit.
async function openLockedDestination(page) {
  const now = Date.now();
  await applyLiveState(page, {session: {...AEGIS_JUMP_RETRY.state.session, turnPhase: {turn: 3,
    teamPhaseEndsAt: new Date(now - 1_800_000).toISOString(), openAirspaceEndsAt: new Date(now + 3_600_000).toISOString(),
    airspace: {state: 'lifted', tickerActive: true, pressAccess: false}}}});
  const region = page.getByRole('region', {name: 'AEGIS Jump Drive control', exact: true});
  await region.getByRole('button', {name: 'Increase coordinate digit 1'}).click();
  await region.getByRole('button', {name: /lock destination coordinates/i}).click();
  await region.getByText('DESTINATION LOCKED', {exact: true}).waitFor({state: 'visible', timeout: 15_000});
  return region;
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, the AEGIS Jump Drive header keeps every word whole beside DESTINATION LOCKED (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '16px'], [PHONE, '16px'], [NARROW_PHONE, '32px']]) {
        const size = `${viewport.width}px at ${rootFontSize === '16px' ? 'default' : '200%'} text`;
        await withConsolePage(AEGIS_JUMP_RETRY, viewport, async (page) => {
          await openLockedDestination(page);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          const header = page.locator('.jump-drive__header').first();
          await header.scrollIntoViewIfNeeded();
          await header.screenshot({path: `${EVIDENCE}/jump-drive-header-locked-${engineName}-${viewport.width}-root${parseInt(rootFontSize, 10)}.png`});
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, '.jump-drive__header'))
            .map((split) => `${size}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.6.1 typography review S1): with a destination locked on a 320 px phone at 200% text, the
// DESTINATION LOCKED badge takes its own row under the title but kept its one-line width (194 px in
// Chromium, 199 px in WebKit) in a 174 px header, so the Jump Drive's clipping frame cut it off. At
// every size, in both engines, the badge stays inside its header, shows its whole text and breaks only
// between its words; everywhere but that phone it still reads on one line.
const JUMP_BADGE_CASES = [[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [PHONE, '16px'], [PHONE, '32px'],
  [DESKTOP, '16px'], [DESKTOP, '32px'], [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']];
const jumpBadgeFit = (page) => page.evaluate(() => {
  const badge = document.querySelector('.console-workspace .jump-drive__header > .jump-drive__mode');
  const header = badge.closest('.jump-drive__header').getBoundingClientRect();
  const drive = badge.closest('.jump-drive').getBoundingClientRect();
  const box = badge.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(badge);
  const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
  return {text: badge.textContent.trim(), left: box.left, right: box.right, width: box.width, lines,
    scrollWidth: badge.scrollWidth, clientWidth: badge.clientWidth,
    headerLeft: header.left, headerRight: header.right, driveLeft: drive.left, driveRight: drive.right};
});

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, the DESTINATION LOCKED badge stays whole inside the Jump Drive header, wrapping only between its words (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of JUMP_BADGE_CASES) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(AEGIS_JUMP_RETRY, viewport, async (page) => {
          await openLockedDestination(page);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          const header = page.locator('.jump-drive__header').first();
          await header.scrollIntoViewIfNeeded();
          await page.locator('.jump-drive').first().screenshot({
            path: `${EVIDENCE}/jump-drive-badge-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
          const fit = await jumpBadgeFit(page);
          const shown = `"${fit.text}" spans ${Math.round(fit.left)}-${Math.round(fit.right)}`;
          if (fit.left < fit.headerLeft - 0.5 || fit.right > fit.headerRight + 0.5) {
            problems.push(`${at}: ${shown}, outside its header ${Math.round(fit.headerLeft)}-${Math.round(fit.headerRight)}`);
          }
          if (fit.right > fit.driveRight + 0.5) {
            problems.push(`${at}: ${shown}, cut off by the Jump Drive at ${Math.round(fit.driveRight)}`);
          }
          if (fit.scrollWidth > fit.clientWidth + 1) {
            problems.push(`${at}: "${fit.text}" is ${fit.scrollWidth}px of text in a ${fit.clientWidth}px box`);
          }
          const wraps = viewport === NARROW_PHONE && rootFontSize === '32px';
          if (!wraps && fit.lines !== 1) problems.push(`${at}: "${fit.text}" takes ${fit.lines} lines, not one`);
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, '.jump-drive__mode', '.jump-drive__header'))
            .map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// #617 (0.6.1 typography review S2 and N1): the private amnesty panels had no rendered check. On a
// 320 px phone at 200% text the Wolf Commander's Target ship and Response deadline selects showed
// "Select a" and "10 minut", WebKit scrolled the Commander's brief 172 px sideways (the unwrapped
// select text) and split the offer's "facilitato / r" and its response date, and the facilitator's
// ruling label split "Facilitat / or" and "consequen / ce" under detail labels larger than their values.
// Offline, each panel's private read fails; the offer is then put into the panel's own view, loading
// and error state (usePrivateAmnestyView's first hooks, checked against their layout).
const amnestyOffer = (status, extra = {}) => ({type: 'wolf-amnesty-offer', offerId: 'offer-1', cycle: 3, revision: 4,
  targetShipId: 'refinery-124', condition: 'surrender-by-medium-jump-to-0101',
  responseDeadline: new Date(Date.now() + 3_600_000).toISOString(), status, ...extra});
const AMNESTY_HOOKS = [['view', 'null|object'], ['loading', 'boolean'], ['error', 'null|string'], ['refreshToken', 'number']];
const amnestyView = (title, view) => [['view', view], ['loading', false], ['error', null]]
  .map(([name, value]) => ({match: [title], layout: AMNESTY_HOOKS, name, value}));
const ACCEPTED_OFFER = {type: 'wolf-amnesty-view', sessionId: 'console-text',
  offer: amnestyOffer('accepted-pending-facilitator', {response: 'accept'})};
const AMNESTY_CAPTAIN = (() => {
  const state = preparedSession('refinery-124-captain');
  Object.assign(state.session, {activeRoleIds: ['admiral', 'refinery-124-captain'], activeVesselIds: ['aegis', 'refinery-124']});
  return {name: 'amnesty-captain', route: '/console', ready: '.app-header', state,
    live: {roleBrief: {assignmentUid: UID, roleId: 'refinery-124-captain', roleName: 'Refinery 124 Captain', vesselName: 'Refinery 124',
      text: 'Command the Refinery 124.', commonRules: 'Keep this brief private.', ownedCraftIds: [], setupRevision: 1}}};
})();
const AMNESTY_COMMANDER = (() => {
  const state = preparedSession(null);
  Object.assign(state.session, {activeRoleIds: ['admiral', 'refinery-124-captain', 'dione-captain'],
    activeVesselIds: ['aegis', 'refinery-124', 'dione']});
  Object.assign(state.me, {seatId: null, assignedRoleId: null, activeConsoleRoleId: null, replacementRoleId: 'wolf-commander',
    replacementStatus: null, fleetGroupId: 'fleet-1'});
  return {name: 'amnesty-commander', route: '/console', ready: '.app-header', state,
    live: {roleBrief: {assignmentUid: UID, roleId: 'wolf-commander', roleName: 'Wolf Commander', vesselName: 'Wolf fleet',
      text: 'Command the Wolf fleet.', commonRules: 'Keep this brief private.', ownedCraftIds: [], setupRevision: 1}}};
})();
const AMNESTY_GM = {name: 'amnesty-gm', route: '/gm', state: gmLiveSession(), ready: '.gm-console .ship-console__name',
  live: {feed: {wolfAttackState: null, allPlayers: GM_FEED_PLAYERS}, states: [SABOTAGE_ALERTS_READY]}};
const AMNESTY_PANELS = [
  {target: AMNESTY_COMMANDER, brief: true, title: 'wolf-amnesty-commander-title', who: 'the Wolf Commander\'s',
    view: {...ACCEPTED_OFFER, commanderAddressPublished: true}, shown: 'Target ship'},
  {target: AMNESTY_CAPTAIN, brief: true, title: 'wolf-amnesty-captain-title', who: 'a captain\'s',
    view: ACCEPTED_OFFER, shown: 'Offer status'},
  {target: AMNESTY_GM, brief: false, title: 'wolf-amnesty-gm-title', who: 'the facilitator\'s',
    view: ACCEPTED_OFFER, shown: 'Facilitator consequence'},
];
const AMNESTY_CASES = [[NARROW_PHONE, '32px'], [NARROW_PHONE, '16px'], [DESKTOP, '16px'], [SHORT_LANDSCAPE, '32px']];
// Each detail label's size against its value's, and each label wider than its value.
const amnestyLabelSizes = (page, panel) => page.evaluate((panel) => [...document.querySelectorAll(`${panel} .wolf-amnesty__details > div`)]
  .flatMap((row) => {
    const [label, value] = [row.querySelector('dt'), row.querySelector('dd')].map((element) => parseFloat(getComputedStyle(element).fontSize));
    return label > value + 0.25 ? [`"${row.querySelector('dt').textContent.trim()}" is ${label}px over a ${value}px value`] : [];
  }), panel);

for (const engineName of ['chromium', 'webkit']) {
  for (const {target, brief, title, who, view, shown} of AMNESTY_PANELS) {
    engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, ${who} amnesty panel shows each select's whole choice, keeps whole words and never scrolls the page sideways (#617)`,
      async () => {
        const problems = [];
        const panel = `section[aria-labelledby="${title}"]`;
        for (const [viewport, rootFontSize] of AMNESTY_CASES) {
          const at = atCase(viewport, rootFontSize);
          await withConsolePage(target, viewport, async (page) => {
            if (brief) await openBrief(page, target);
            else await applyLiveState(page, target.live);
            const section = page.locator(panel);
            await section.waitFor({state: 'visible', timeout: 15_000});
            await applyLiveState(page, {states: amnestyView(title, view)});
            await section.getByText(shown, {exact: false}).first().waitFor({state: 'visible', timeout: 15_000});
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
            await section.scrollIntoViewIfNeeded();
            await section.screenshot({path: `${EVIDENCE}/amnesty-${target.name}-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`});
            problems.push(...[
              ...await measureChosenText(page, panel),
              ...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, panel)).map(shownSplit),
              ...await amnestyLabelSizes(page, panel),
            ].map((problem) => `${at}: ${problem}`));
            const {scroll, reaching} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways (${reaching.slice(0, 3).join('; ')})`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
        assert.deepEqual(problems, [], problems.join('\n'));
      });
  }
}

// #617 (0.6.2, from the #686 lane's round 5 contrast run of the #596 boarding-settlement render): in WebKit on a
// narrow phone at default text, the facilitator's Settle boarding form keeps its fieldset legends at their one-line
// width, so "DIONE // 4 BOARDING PARTIES" runs to the Wolf attack hold's right edge and its text crosses the hold's
// red border (3.66:1 there). The fixture is the render's own content: a 22-party AEGIS with the Pallas and Philia as
// holders, and a 4-party Dione whose record cannot be read. The render loads the console at 390 px and then narrows it,
// and WebKit keeps a legend's wide one-line width through that narrowing, so each size is checked both as loaded and
// after narrowing from a 390 px phone, a desktop and short landscape, as a rotation or a window resize does. At every size, in
// both engines, each legend's and label's text stays inside the hold's border and inside its own fieldset.
const SETTLEMENT_TARGETS = [
  {targetShipId: 'aegis', boardingParties: 22, craftIds: ['pallas', 'philia'], holders: [
    {kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 1, max: 4, allReturned: 4, bounded: true},
    {kind: 'craft', id: 'pallas', teamsNow: 0, committed: 1, min: 0, max: 1, allReturned: 1, bounded: true},
    {kind: 'craft', id: 'philia', teamsNow: null, committed: 1, min: 2, max: 3, allReturned: 3, bounded: true}]},
  {targetShipId: 'dione', boardingParties: 4, craftIds: [], holders: [
    {kind: 'ship', id: 'dione', teamsNow: 2, committed: null, min: 2, max: 99, allReturned: null, bounded: false}]},
];
const SETTLEMENT_BLOCKER = {revision: 21, turn: 3, step: 'boarding', cause: 'boarding-stored-record',
  settlementTargets: SETTLEMENT_TARGETS,
  message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
  remedy: 'No facilitator control in the app corrects this record. If the record is repaired, use Re-check attack. '
    + 'Otherwise resolve this boarding at the table and enter its result with Settle boarding; the attack goes on from that result.'};
const GM_SETTLEMENT = {name: 'gm-boarding-settlement', route: '/gm', state: gmLiveSession(), ready: '.gm-console .ship-console__name',
  live: {feed: {wolfAttackState: wolfAttack('boarding', {resolutionBlocker: SETTLEMENT_BLOCKER, decisionSummary: decisionSummary()}),
    allPlayers: GM_FEED_PLAYERS}, states: [SABOTAGE_ALERTS_READY]}};
const SETTLEMENT_HOLD = 'section[aria-label="Wolf attack hold"]';
// [loaded at, shown at, root text]: loaded where it is shown, or loaded wide and then narrowed.
const SETTLEMENT_CASES = [
  ...[[NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [DESKTOP, '16px'], [DESKTOP, '32px'],
    [SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px']].map(([viewport, root]) => [viewport, viewport, root]),
  [PHONE, NARROW_PHONE, '16px'], [PHONE, NARROW_PHONE, '32px'],
  [DESKTOP, NARROW_PHONE, '16px'], [DESKTOP, NARROW_PHONE, '32px'], [SHORT_LANDSCAPE, NARROW_PHONE, '16px'],
  [DESKTOP, SHORT_LANDSCAPE, '16px']];
// Each legend's and label's painted text lines against the hold's inner edges (inside its border) and its fieldset.
const settlementLabelEdges = (page) => page.evaluate((hold) => {
  const section = document.querySelector(hold);
  const box = section.getBoundingClientRect();
  const style = getComputedStyle(section);
  const inner = {left: box.left + parseFloat(style.borderLeftWidth), right: box.right - parseFloat(style.borderRightWidth)};
  const problems = [];
  for (const element of section.querySelectorAll('fieldset legend, fieldset label')) {
    const range = document.createRange();
    range.selectNodeContents(element);
    const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);
    if (!lines.length) continue;
    const left = Math.min(...lines.map((rect) => rect.left));
    const right = Math.max(...lines.map((rect) => rect.right));
    const text = element.textContent.trim().replace(/\s+/g, ' ').slice(0, 48);
    if (left < inner.left - 0.5 || right > inner.right + 0.5) {
      problems.push(`${element.tagName.toLowerCase()} "${text}" text spans ${Math.round(left)}-${Math.round(right)}, `
        + `over the hold's border (inside ${Math.round(inner.left)}-${Math.round(inner.right)})`);
    }
    const fieldset = element.closest('fieldset').getBoundingClientRect();
    if (left < fieldset.left - 0.5 || right > fieldset.right + 0.5) {
      problems.push(`${element.tagName.toLowerCase()} "${text}" text spans ${Math.round(left)}-${Math.round(right)}, `
        + `past its fieldset ${Math.round(fieldset.left)}-${Math.round(fieldset.right)}`);
    }
  }
  return problems;
}, SETTLEMENT_HOLD);

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones, desktops and short landscape at default and 200% text, the facilitator's Settle boarding legends and labels stay inside the Wolf attack hold's border, as loaded and after narrowing (#617)`,
    async () => {
      const problems = [];
      for (const [loadedAt, viewport, rootFontSize] of SETTLEMENT_CASES) {
        const narrowed = loadedAt !== viewport;
        const at = `${atCase(viewport, rootFontSize)}${narrowed ? ` narrowed from ${loadedAt.width}x${loadedAt.height}` : ''}`;
        await withConsolePage(GM_SETTLEMENT, loadedAt, async (page) => {
          await applyLiveState(page, GM_SETTLEMENT.live);
          const form = page.locator('fieldset[aria-label="Settle boarding at the table"]');
          await form.waitFor({state: 'visible', timeout: 15_000});
          if (narrowed) {
            // Only the window changes at default text, as a rotation does; setting the root size would restyle
            // the page and hide the stale legend width.
            await page.setViewportSize(viewport);
            if (rootFontSize !== '16px') await setRootFontSize(page, rootFontSize);
          }
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          await form.scrollIntoViewIfNeeded();
          await page.locator(SETTLEMENT_HOLD).screenshot({path: `${EVIDENCE}/settlement-labels-${engineName}-`
            + `${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}${narrowed ? `-from-${loadedAt.width}` : ''}.png`});
          problems.push(...(await settlementLabelEdges(page)).map((problem) => `${at}: ${problem}`));
        }, {rootFontSize: narrowed ? undefined : rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// ---------------------------------------------------------------------------------------------
// #617 and #672, 0.6.3 (lane 617-typography-0603). Each check below names the review finding it
// protects. Every view is the real app shell: the built app offline, or, where the scene needs a
// module the built bundle cannot be reached through (the #692 resume notice), the Vite dev server's.
// The sizes are the brief's: 320, 390, 1440x900 and 844x390, each at default and 200% text.
// ---------------------------------------------------------------------------------------------
const CASES_0603 = [[NARROW_PHONE, '32px'], [NARROW_PHONE, '16px'], [PHONE, '32px'], [PHONE, '16px'],
  [DESKTOP, '32px'], [DESKTOP, '16px'], [SHORT_LANDSCAPE, '32px'], [SHORT_LANDSCAPE, '16px']];
const shot0603 = (name, engineName, viewport, rootFontSize) =>
  `${EVIDENCE}/0603-${name}-${engineName}-${viewport.width}x${viewport.height}-root${parseInt(rootFontSize, 10)}.png`;
const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
// The lowest text contrast inside `within` (every visible element holding its own text, fully inside the viewport
// and inside every clipping box around it), read through scripts/render-contrast.mjs.
const contrastWithin = (page, within) => measureContrast(page, () => page.evaluate((within) => {
  const contrastSamples = [];
  for (const root of document.querySelectorAll(within)) {
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (![...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim())) continue;
      if (!element.checkVisibility({visibilityProperty: true, opacityProperty: true})) continue;
      const box = element.getBoundingClientRect();
      if (box.width < 2 || box.height < 2 || box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) continue;
      let shown = true;
      // The body and the root clip to the viewport, checked above.
      for (let clip = element.parentElement; clip && clip !== document.body && shown; clip = clip.parentElement) {
        const style = getComputedStyle(clip);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const bounds = clip.getBoundingClientRect();
        shown = box.top >= bounds.top - 0.5 && box.bottom <= bounds.bottom + 0.5 && box.left >= bounds.left - 0.5 && box.right <= bounds.right + 0.5;
      }
      if (shown) contrastSamples.push(globalThis.renderContrastSample(element));
    }
  }
  return {contrastSamples};
}, within));

// A corner notice's lowest text contrast. On a 320px phone with 200% text the region starts below the header and shows
// a few lines of a paragraph at rest (617-A4), so no text element lies wholly in view for contrastWithin to read. Only
// then is it read with the region let out to its notices' full height, with the same colours on the same panel, and the
// report says so; where it reads at rest it is read at rest.
async function noticeContrast(page) {
  try {
    return {...await contrastWithin(page, '.cic-notice-region'), opened: false};
  } catch (error) {
    if (!/No text measured/.test(String(error?.message))) throw error;
  }
  const saved = await page.evaluate(() => {
    const region = document.querySelector('.cic-notice-region');
    const before = region.getAttribute('style');
    region.style.maxHeight = 'none';
    return before;
  });
  await settle(page);
  try {
    return {...await contrastWithin(page, '.cic-notice-region'), opened: true};
  } finally {
    await page.evaluate((before) => {
      const region = document.querySelector('.cic-notice-region');
      if (before === null) region.removeAttribute('style'); else region.setAttribute('style', before);
    }, saved);
    await settle(page);
  }
}

// Item 4 (#672, 0.6.1 typography review N8): offline, the private amnesty read fails. The captain's panel and the
// facilitator's then say the record could not be read, and never that no offer is addressed to the ship, or that
// none needs a ruling, since the panel could not tell.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, when the private amnesty read fails, the captain's and the facilitator's panels show the reconnect alert and no "no offer" line (#672)`,
    async () => {
      const problems = [];
      for (const [target, brief, title, noOffer] of [
        [AMNESTY_CAPTAIN, true, 'wolf-amnesty-captain-title', 'No private offer is addressed to this ship.'],
        [AMNESTY_GM, false, 'wolf-amnesty-gm-title', 'No current amnesty offer needs a ruling.']]) {
        for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [DESKTOP, '16px']]) {
          const at = `${target.name} ${atCase(viewport, rootFontSize)}`;
          await withConsolePage(target, viewport, async (page) => {
            if (brief) await openBrief(page, target);
            else await applyLiveState(page, target.live);
            const section = page.locator(`section[aria-labelledby="${title}"]`);
            await section.getByRole('alert').waitFor({state: 'visible', timeout: 15_000});
            await section.scrollIntoViewIfNeeded();
            await section.screenshot({path: shot0603(`amnesty-read-failed-${target.name}`, engineName, viewport, rootFontSize)});
            const text = (await section.textContent()).replace(/\s+/g, ' ');
            if (text.includes(noOffer)) problems.push(`${at}: the panel says "${noOffer}" beside the alert "${(await section.getByRole('alert').textContent()).trim()}"`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 1 (#617; the 0.6.2 #530 lane and the 0.6.2 release typography review N3): at 320 px with 200% text the shuttle
// control's selects showed "Choose car▾" (and "Choose pla▾", "Choose shi▾", "Choose amo▾" on other craft). Every
// shuttle-control select shows its whole chosen text, wrapping it at spaces where one line cannot hold it, keeps whole
// words and leaves the page unscrolled sideways.
const SHUTTLE_SELECT_SCENES = [HUMMINGBIRD_CLOSED, PAGES.find(({name}) => name === 'hummingbird-shuttle')];
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, each shuttle control select shows its whole choice and keeps whole words (#617)`,
    async () => {
      const problems = [];
      for (const target of SHUTTLE_SELECT_SCENES) {
        for (const [viewport, rootFontSize] of CASES_0603) {
          const at = `${target.name} ${atCase(viewport, rootFontSize)}`;
          await withConsolePage(target, viewport, async (page) => {
            if (target.live) await applyLiveState(page, target.live);
            await page.locator('.shuttle-control select').first().waitFor({state: 'visible', timeout: 15_000});
            await settle(page);
            const selects = await page.locator('.shuttle-control select').count();
            if (target === HUMMINGBIRD_CLOSED && !(await page.locator('.shuttle-control select option', {hasText: 'Choose cargo'}).count())) {
              problems.push(`${at}: the cargo select is not shown`);
            }
            await page.locator('.shuttle-control').first().screenshot({path: shot0603(`shuttle-selects-${target.name}`, engineName, viewport, rootFontSize)});
            problems.push(...[...await measureChosenText(page, '.shuttle-control'),
              ...unhyphenatedSplits(await measureWordBreaks(page, 'select, label', '.shuttle-control')).map(shownSplit)]
              .map((problem) => `${at} (${selects} selects): ${problem}`));
            const {scroll, reaching} = await measurePageScroll(page);
            if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways (${reaching.slice(0, 3).join('; ')})`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 2 (#692 handback item 4) and the 0.6.2 release typography review S1. Every corner notice reads at least the
// console's 0.875rem floor (14 px) at default text; at 200% text on a phone or in short landscape it stops where the
// screen allows, never under that floor. The #692 resume notice keeps "no reload is needed … the wait ends in about N
// seconds" on screen at rest inside its region, without scrolling, on 320 and 375 px phones and at 844x390 with 200%
// text, and on the shorter 360x740 and 360x640 phones, where the header leaves the region 104 and 64px (0.6.4 lane 1
// not-a-weakening review P1: 0.6.2 showed the whole notice there); and where its region scrolls, the region is a named Tab stop with a visible focus ring that the keyboard
// scrolls, in WebKit too. The notice is the app's own, built by its own commandErrors module (the dev server's, the
// same module instance the app renders it with), on a live view and on one that is not live ("Reconnecting in about N
// seconds.", which the 0.6.2 review could not reach).
const NOTICE_SCENE = {name: 'resume-wait-notice', route: '/ships/shepherd/roles/shepherd-scientist', ready: '.console-workspace',
  fixture: {...DRADIS_ATTACK_SCENE.fixture, attack: undefined}};
const NOTICE_CASES = [[NARROW_PHONE, '32px'], [{width: 375, height: 812}, '32px'], [SHORT_LANDSCAPE, '32px'],
  [{width: 360, height: 740}, '32px'], [{width: 360, height: 640}, '32px'], [NARROW_PHONE, '16px'], [PHONE, '32px'], [DESKTOP, '16px'], [DESKTOP, '32px'], [SHORT_LANDSCAPE, '16px']];
const NOTICE_FLOOR_PX = 14;

async function showResumeWaitNotice(page, live) {
  await page.evaluate(async (live) => {
    clearInterval(window.__largeTextKeeper);
    const {useSessionStore} = await import('/src/store/useSessionStore.ts');
    const {resumeRateLimitedNotice} = await import('/src/lib/commandErrors.ts');
    const notice = resumeRateLimitedNotice({details: {retryAfterSeconds: 39}});
    const keep = () => {
      const state = useSessionStore.getState();
      const connection = live ? 'live' : 'offline';
      if (state.connection !== connection) state.setConnection(connection);
      // A facilitator fixture stubs setConnection, so a view that is not live is written to the store directly.
      if (useSessionStore.getState().connection !== connection) useSessionStore.setState({connection});
      if (live && state.sessionSnapshotFreshness !== 'server') state.setSessionSnapshotFreshness('server');
      if (state.communicationError !== notice) state.setCommunicationError(notice);
    };
    keep();
    window.__noticeKeeper = setInterval(keep, 200);
  }, live);
  await page.locator('aside.cic-notice[role="alert"]').first().waitFor({state: 'visible', timeout: 10_000});
  await settle(page);
}

// The notice's sizes, where its wait line sits against its region at rest, and the region's keyboard facts.
const noticeFacts = (page, waitLine) => page.evaluate((waitLine) => {
  const region = document.querySelector('.cic-notice-region');
  const notice = region.querySelector('aside.cic-notice[role="alert"]');
  const regionBox = region.getBoundingClientRect();
  const line = [...notice.querySelectorAll('span')].find((span) => new RegExp(waitLine).test(span.textContent));
  const range = document.createRange();
  if (line) range.selectNodeContents(line);
  const rects = line ? [...range.getClientRects()].filter((rect) => rect.width > 0) : [];
  const shown = rects.length > 0 && rects.every((rect) => rect.top >= Math.max(regionBox.top, 0) - 0.5
    && rect.bottom <= Math.min(regionBox.bottom, innerHeight) + 0.5);
  const sizes = [...notice.querySelectorAll('strong, span')].map((element) =>
    ({text: element.textContent.trim().slice(0, 28), size: parseFloat(getComputedStyle(element).fontSize)}));
  return {line: line?.textContent.trim() ?? null, shown, scrollTop: region.scrollTop,
    scrolls: region.scrollHeight > region.clientHeight + 1, clientHeight: region.clientHeight, scrollHeight: region.scrollHeight,
    lineTop: rects.length ? Math.round(Math.min(...rects.map((rect) => rect.top))) : null,
    lineBottom: rects.length ? Math.round(Math.max(...rects.map((rect) => rect.bottom))) : null,
    regionTop: Math.round(regionBox.top), regionBottom: Math.round(regionBox.bottom),
    tabIndex: region.tabIndex, role: region.getAttribute('role'), label: region.getAttribute('aria-label'), sizes,
    pointer: getComputedStyle(region).pointerEvents, focused: document.activeElement === region,
    sideways: notice.getBoundingClientRect().left < -0.5 || notice.getBoundingClientRect().right > innerWidth + 0.5};
}, waitLine);

// 0.6.3 not-a-weakening review R2-N1: a pointer press on a notice's text focuses the scrolling region (a Tab stop), and
// while `:focus` gave the focused region pointer events, the gaps between its notices caught clicks meant for the
// console beneath until focus left it. Only keyboard focus gives the region pointer events, which WebKit needs to
// scroll it from the keyboard (regionKeyboardProblems); a pointer press leaves it click-through.
async function regionPointerProblems(page) {
  const point = await page.evaluate(() => {
    const region = document.querySelector('.cic-notice-region');
    const bounds = region.getBoundingClientRect();
    const range = document.createRange();
    // Any line of a notice's heading or text that lies inside the region (the region may show only part of a notice).
    for (const line of region.querySelectorAll('aside.cic-notice > :is(strong, span, p)')) {
      range.selectNodeContents(line);
      // A line box whose middle lies well inside the region (WebKit's line boxes can run a pixel or two past its edge).
      const rect = [...range.getClientRects()].find((box) => box.width > 8
        && box.top + box.height / 2 >= bounds.top + 4 && box.top + box.height / 2 <= bounds.bottom - 4);
      if (rect) return {x: rect.left + 4, y: rect.top + rect.height / 2};
    }
    return null;
  });
  if (!point) return ['no notice line inside the region to press'];
  await page.mouse.click(point.x, point.y);
  const after = await page.evaluate(() => {
    const region = document.querySelector('.cic-notice-region');
    return {focused: document.activeElement === region, pointer: getComputedStyle(region).pointerEvents};
  });
  await page.evaluate(() => document.activeElement?.blur?.());
  const problems = after.pointer === 'none' ? []
    : [`after a pointer press on a notice line the region takes pointer events (${after.pointer}, focused ${after.focused})`];
  // 0.6.4 lane 1 not-a-weakening review N2: the check means something only if the press reached the notice and focused
  // its scrolling region, as it does today in both engines; a layer laid over the region would otherwise pass it.
  if (!after.focused) problems.push(`a pointer press on a notice line at (${Math.round(point.x)}, ${Math.round(point.y)}) does not focus the scrolling region`);
  return problems;
}

async function regionKeyboardProblems(page, engineName) {
  const tab = engineName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  await page.locator('aside.cic-notice[role="alert"] > button').first().focus();
  await page.keyboard.press(tab);
  const focus = await page.evaluate(() => {
    const region = document.querySelector('.cic-notice-region');
    const style = getComputedStyle(region);
    return {focused: document.activeElement === region, visible: region.matches(':focus-visible'),
      outline: style.outlineStyle, width: parseFloat(style.outlineWidth), before: region.scrollTop};
  });
  const problems = [];
  if (!focus.focused) return [`moving back from the dismiss button with ${tab} does not reach the scrolling notice region`];
  if (!focus.visible || focus.outline === 'none' || focus.width < 2) problems.push(`the focused notice region shows no focus ring (${JSON.stringify(focus)})`);
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => document.querySelector('.cic-notice-region').scrollTop);
  if (!(after > focus.before)) problems.push(`PageDown on the focused notice region does not scroll it (scrollTop ${focus.before} to ${after})`);
  return problems;
}

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, the #692 resume wait notice reads at least 0.875rem, keeps its wait line on screen at rest at 200% text, and its scrolling region takes the keyboard (#617, #692)`,
    async () => {
      const problems = [];
      const report = [];
      await withDevApp(async (appUrl) => {
        for (const [live, waitLine] of [[true, 'no reload is needed'], [false, '^Reconnecting in about']]) {
          for (const [viewport, rootFontSize] of NOTICE_CASES) {
            const at = `${live ? 'live' : 'not live'} ${atCase(viewport, rootFontSize)}`;
            await withDevAppPage(appUrl, NOTICE_SCENE, viewport, async (page) => {
              await showResumeWaitNotice(page, live);
              await page.screenshot({path: shot0603(`resume-wait-notice-${live ? 'live' : 'not-live'}`, engineName, viewport, rootFontSize)});
              const facts = await noticeFacts(page, waitLine);
              if (!facts.line) { problems.push(`${at}: the notice shows no wait line matching /${waitLine}/`); return; }
              if (!facts.shown) {
                problems.push(`${at}: "${facts.line.slice(0, 40)}…" lies at y ${facts.lineTop}-${facts.lineBottom}, outside its region `
                  + `(y ${facts.regionTop}-${facts.regionBottom}, ${facts.clientHeight} of ${facts.scrollHeight}px shown) at rest`);
              }
              for (const {text, size} of facts.sizes) if (size < NOTICE_FLOOR_PX - 0.05) problems.push(`${at}: "${text}" is ${size}px, under ${NOTICE_FLOOR_PX}px`);
              if (facts.sideways) problems.push(`${at}: the notice runs past the screen's side`);
              problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'strong, span', '.cic-notice-region')).map((split) => `${at}: ${shownSplit(split)}`));
              const reading = await noticeContrast(page);
              report.push(`${at}: notice ${facts.sizes[0]?.size}px, lowest contrast ${reading.minContrast}:1${reading.opened ? ' (region opened)' : ''}, region ${facts.clientHeight}/${facts.scrollHeight}px`);
              if (reading.minContrast < MIN_TEXT_CONTRAST) problems.push(`${at}: notice text reaches only ${reading.minContrast}:1`);
              if (facts.scrolls) {
                if (facts.tabIndex !== 0 || facts.role !== 'region' || !facts.label) {
                  problems.push(`${at}: the scrolling notice region is not a named Tab stop (tabIndex ${facts.tabIndex}, role ${facts.role}, label ${facts.label})`);
                }
                // 0.6.3 not-a-weakening review N5: until the keyboard takes it, the scrolling region lets pointer events
                // through, so the gaps between stacked notices do not catch clicks meant for the console beneath.
                if (!facts.focused && facts.pointer !== 'none') problems.push(`${at}: the unfocused scrolling notice region takes pointer events (${facts.pointer})`);
                problems.push(...(await regionPointerProblems(page)).map((problem) => `${at}: ${problem}`));
                problems.push(...(await regionKeyboardProblems(page, engineName)).map((problem) => `${at}: ${problem}`));
              }
            }, {rootFontSize, engine: engineFor(engineName)});
          }
        }
      });
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 2 with the station-loss notice up: it reads the same floor, keeps whole words and readable contrast, and
// still keeps the station chooser (the existing half-screen and 5rem checks above hold its region).
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, the station-loss corner notice reads at least 0.875rem with whole words and readable contrast (#617)`,
    async () => {
      const problems = [];
      const report = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(STATION_LOSS, viewport, async (page) => {
          await applyLiveState(page, STATION_LOSS.live);
          await page.locator('.cic-notice').first().waitFor({state: 'visible', timeout: 10_000});
          await settle(page);
          await page.screenshot({path: shot0603('station-loss-notice', engineName, viewport, rootFontSize)});
          const sizes = await page.evaluate(() => [...document.querySelectorAll('.cic-notice strong, .cic-notice span')]
            .map((element) => ({text: element.textContent.trim().slice(0, 28), size: parseFloat(getComputedStyle(element).fontSize)})));
          for (const {text, size} of sizes) if (size < NOTICE_FLOOR_PX - 0.05) problems.push(`${at}: "${text}" is ${size}px, under ${NOTICE_FLOOR_PX}px`);
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'strong, span', '.cic-notice-region')).map((split) => `${at}: ${shownSplit(split)}`));
          // 0.6.4 lane 1 not-a-weakening review N3: before the contrast read could open the region, it failed wherever no
          // notice line lay wholly in view at rest. That guarantee stays: some whole line of the notice (its heading, a
          // sentence or the queued line, all of its line boxes) shows inside the region at rest.
          const wholeLines = await page.evaluate(() => {
            const region = document.querySelector('.cic-notice-region').getBoundingClientRect();
            const range = document.createRange();
            return [...document.querySelectorAll('.cic-notice-region aside.cic-notice > :is(strong, span, p)')].filter((line) => {
              range.selectNodeContents(line);
              const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
              return rects.length > 0 && rects.every((rect) => rect.top >= Math.max(region.top, 0) - 0.5
                && rect.bottom <= Math.min(region.bottom, innerHeight) + 0.5);
            }).map((line) => line.textContent.trim().slice(0, 28));
          });
          if (!wholeLines.length) problems.push(`${at}: no whole line of the station-loss notice shows inside its region at rest`);
          const reading = await noticeContrast(page);
          report.push(`${at}: station-loss notice lowest contrast ${reading.minContrast}:1${reading.opened ? ' (region opened)' : ''}, `
            + `${wholeLines.length} whole line${wholeLines.length === 1 ? '' : 's'} at rest ("${wholeLines[0] ?? ''}")`);
          if (reading.minContrast < MIN_TEXT_CONTRAST) problems.push(`${at}: notice text reaches only ${reading.minContrast}:1`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 3 (#681; 0.6.1 typography review N3): the facilitator's Wolf action receipt and private suspicion history
// broke the ISO time inside its numbers ("2026-12- / 06T20:03:0 / 0.000Z") at 320 px with 200% text. Every receipt
// value and history line breaks only at a space or after a written hyphen, never inside a number or an id's part,
// in both engines at every size. The ids are UUID-shaped, as the app's request ids are. The values stop where their
// longest part fits, so they also keep the console's 14px floor on a 320 px phone with 200% text.
const RECEIPT_REQUEST = '3f6b1c2e-8a4d-4e1f-9b2a-7c5d0e9f1a23';
const RECEIPT_TIME = '2026-12-06T20:03:00.000Z';
const WOLF_RECEIPT = {type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies', projectionRevision: 5,
  sessionId: 'console-text', requestId: RECEIPT_REQUEST, cycle: 3, actorUid: 'p-xo', actorRoleId: 'executive-officer',
  vesselId: 'philia', phase: 'active', revision: 1, idempotencyKey: RECEIPT_REQUEST,
  auditId: `wolf-supply-sabotage-${RECEIPT_REQUEST}`, resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
  oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10, roll: 6, total: 16, clueTier: 'wolf-activity-hint',
  facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.', createdAt: RECEIPT_TIME};
const WOLF_HISTORY = [{type: 'wolf-suspicion-history', sessionId: 'console-text', requestId: RECEIPT_REQUEST, cycle: 3,
  actorUid: 'p-xo', actorRoleId: 'executive-officer', action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
  oldSuspicion: 8, increment: 2, newSuspicion: 10, roll: 6, total: 16, clueTier: 'wolf-activity-hint',
  disclosure: 'Tell someone a Wolf was behind this, and add a hint about who.',
  auditId: `wolf-supply-sabotage-${RECEIPT_REQUEST}`, createdAt: RECEIPT_TIME}];
const GM_RECEIPT = {name: 'gm-wolf-receipt', route: '/gm', state: gmLiveSession(), ready: '.gm-console .ship-console__name',
  live: {feed: {wolfAttackState: null, allPlayers: GM_FEED_PLAYERS,
    extra: {wolfActionReceipt: WOLF_RECEIPT, wolfSuspicionHistory: WOLF_HISTORY}}, states: [SABOTAGE_ALERTS_READY]}};
const RECEIPT_PANELS = ['section[aria-label="Latest Wolf action receipt"]', 'section[aria-label="Private Wolf suspicion history"]'];

for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, the facilitator's Wolf action receipt and suspicion history break ids and times only at spaces and hyphens (#617, #681)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(GM_RECEIPT, viewport, async (page) => {
          await applyLiveState(page, GM_RECEIPT.live);
          for (const [index, panel] of RECEIPT_PANELS.entries()) {
            const section = page.locator(panel);
            await section.waitFor({state: 'visible', timeout: 15_000});
            await section.scrollIntoViewIfNeeded();
            await settle(page);
            await section.screenshot({path: shot0603(`wolf-${index ? 'history' : 'receipt'}`, engineName, viewport, rootFontSize)});
            const text = await section.textContent();
            if (!text.includes(RECEIPT_TIME) || !text.includes(RECEIPT_REQUEST)) problems.push(`${at}: ${panel} does not show the request id and time`);
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'dd, p', panel)).map((split) => `${at}: ${shownSplit(split)}`));
            const sizes = await section.locator(index ? 'li p' : 'dd').evaluateAll((values) => values.map((value) => parseFloat(getComputedStyle(value).fontSize)));
            // #617 R2-N2: with no value matched, Math.min() is Infinity and the size bound passed unread.
            if (sizes.length === 0) problems.push(`${at}: ${panel} shows no ${index ? 'history line' : 'receipt value'} to measure`);
            const smallest = Math.min(...sizes);
            console.log(`${at}: ${panel} values at least ${smallest}px`);
            if (viewport === NARROW_PHONE && rootFontSize === '32px' && !(smallest >= 14 - 0.05)) problems.push(`${at}: ${panel} values read ${smallest}px, under 14px`);
          }
          const {scroll} = await measurePageScroll(page);
          if (scroll > 0) problems.push(`${at}: the page scrolls ${scroll}px sideways`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 5 (the 0.6.2 #617 handback's minor note): in the Wolf Commander's brief on a phone at 200% text, the form's
// "Condition // …" line and the offer's "Captain response // …" line are not direct children of the panel, so the
// panel's 7vw caps missed them and they read larger than the fields and details around them. They are no larger.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on phones at 200% text, the Commander brief's Condition and Captain response lines are no larger than the fields around them (#617)`,
    async () => {
      const problems = [];
      const {target, title, view} = AMNESTY_PANELS[0];
      const panel = `section[aria-labelledby="${title}"]`;
      for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [PHONE, '32px'], [NARROW_PHONE, '16px'], [DESKTOP, '16px']]) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(target, viewport, async (page) => {
          await openBrief(page, target);
          await page.locator(panel).waitFor({state: 'visible', timeout: 15_000});
          await applyLiveState(page, {states: amnestyView(title, view)});
          await page.locator(`${panel} .wolf-amnesty__condition`).waitFor({state: 'visible', timeout: 15_000});
          await page.locator(`${panel} .wolf-amnesty__offer`).getByText('Captain response //').waitFor({state: 'visible', timeout: 15_000});
          await settle(page);
          await page.locator(panel).screenshot({path: shot0603('amnesty-commander-lines', engineName, viewport, rootFontSize)});
          const sizes = await page.evaluate((panel) => {
            const size = (element) => element ? parseFloat(getComputedStyle(element).fontSize) : null;
            const section = document.querySelector(panel);
            return {condition: size(section.querySelector('.wolf-amnesty__condition')),
              response: size([...section.querySelectorAll('.wolf-amnesty__offer > p')].find((p) => p.textContent.startsWith('Captain response'))),
              field: size(section.querySelector('.wolf-amnesty__field')),
              detail: size(section.querySelector('.wolf-amnesty__details dd'))};
          }, panel);
          for (const line of ['condition', 'response']) {
            if (sizes[line] > Math.max(sizes.field, sizes.detail) + 0.25) {
              problems.push(`${at}: the ${line} line is ${sizes[line]}px, over its fields (${sizes.field}px) and details (${sizes.detail}px)`);
            }
          }
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, READABLE_TEXT, panel)).map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 6 (0.6.0 typography review N1): opened with a click on ZOOM, the facilitator's Fleet DRADIS showed no focus ring
// in WebKit as Tab moved through it, because the dialog's focus trap moves focus by script and WebKit carries
// :focus-visible through script focus only from an element that already had it. Opened by a pointer, each control Tab
// reaches in the dialog, the scrolling plot column included, shows its focus ring.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName}, Tab through a pointer-opened Fleet DRADIS shows the focus ring on each control and on the plot column (#617)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        await withDevAppPage(appUrl, GM_DRADIS_SCENE, SHORT_LANDSCAPE, async (page) => {
          await openGmFleetDradis(page);
          let column = false;
          for (let press = 0; press < 12; press += 1) {
            await page.keyboard.press(engineName === 'webkit' ? 'Alt+Tab' : 'Tab');
            const focus = await page.evaluate(() => {
              const element = document.activeElement;
              const style = getComputedStyle(element);
              return {name: element.getAttribute('aria-label') ?? element.textContent.trim().slice(0, 24),
                column: element.classList.contains('gm-dradis-modal__plot'), visible: element.matches(':focus-visible'),
                outline: style.outlineStyle, width: parseFloat(style.outlineWidth)};
            });
            column ||= focus.column;
            if (!focus.visible || focus.outline === 'none' || focus.width < 2) problems.push(`Tab ${press + 1} reaches "${focus.name}" with no focus ring (${JSON.stringify(focus)})`);
            if (focus.column) {
              await page.locator('.gm-dradis-modal').screenshot({path: shot0603('gm-dradis-plot-focus-pointer-opened', engineName, SHORT_LANDSCAPE, '32px')});
              break;
            }
          }
          if (!column) problems.push('Tab never reaches the plot column');
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 7 (0.6.0 typography review N2): in WebKit short landscape the facilitator's compact Fleet DRADIS split contact
// names (ICEBRE / AKER, HIGHWAL / L, QUELLO / N, HUMMING / BIRD). Every contact and docked craft name the compact plot
// shows stays whole, at default and 200% text, in both engines. A compact plot too small for whole names may leave
// them to the zoomed view, as a phone's compact plot does. The check asserts fit, not a width: no name the plot shows
// ever splits (the 1024x768 laptop's 225 px plot splits SHEPHER / D and HUMMINGBIR / D, so it may not show them), and
// plots with room for every name whole keep every one of them (the 1180x820 tablet's 260 px plot and the desktop's).
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} in short landscape, on laptop, tablet and desktop, the facilitator's compact Fleet DRADIS keeps every contact name whole, and shows them where they fit (#617)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        const NAMES_FIT = [{width: 1180, height: 820}, DESKTOP];
        for (const [viewport, rootFontSize] of [[SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px'], [{width: 932, height: 430}, '16px'],
          [{width: 1024, height: 768}, '16px'], [NAMES_FIT[0], '16px'], [DESKTOP, '16px']]) {
          const at = atCase(viewport, rootFontSize);
          await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
            const plot = page.locator('.gm-dradis .ship-plot').first();
            await plot.waitFor({state: 'visible', timeout: 20_000});
            await page.waitForFunction(() => document.querySelectorAll('.gm-dradis .contact-plot__contact').length >= 4, null, {timeout: 20_000});
            await plot.scrollIntoViewIfNeeded();
            await settle(page);
            await plot.screenshot({path: shot0603('gm-compact-dradis-names', engineName, viewport, rootFontSize)});
            const names = await page.locator('.gm-dradis .ship-plot .contact-plot__tag').evaluateAll((tags) =>
              ({shown: tags.filter((tag) => tag.checkVisibility()).length, all: tags.length}));
            if (NAMES_FIT.includes(viewport) && rootFontSize === '16px' && (names.all === 0 || names.shown < names.all)) {
              problems.push(`${at}: the compact plot has room for whole names but shows ${names.shown} of ${names.all}`);
            }
            problems.push(...unhyphenatedSplits(await measureWordBreaks(page, GM_DRADIS_NAMES, '.gm-dradis')).map((split) => `${at}: ${shownSplit(split)}`));
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 8 (0.6.0 typography review N3): the Settle boarding form's number fields and reason box were 0.72rem (11.52 px),
// and at 320 px with 200% text typed words wrapped mid-word in a reason box too narrow for them. The fields read at
// least the 0.875rem floor at default text, and every typed word fits a line of the reason box at every size.
const SETTLEMENT_REASON = "Philia's Security Teams held; boarding resolved at the table";
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, the Settle boarding fields read at least 0.875rem and each typed reason word fits a line of its box (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(GM_SETTLEMENT, viewport, async (page) => {
          await applyLiveState(page, GM_SETTLEMENT.live);
          const reason = page.locator('#wolf-boarding-settlement-reason');
          await reason.waitFor({state: 'visible', timeout: 15_000});
          await reason.fill(SETTLEMENT_REASON);
          await reason.scrollIntoViewIfNeeded();
          await settle(page);
          await page.locator('fieldset[aria-label="Settle boarding at the table"]').screenshot({path: shot0603('settle-fields', engineName, viewport, rootFontSize)});
          const facts = await page.evaluate((words) => {
            const form = document.querySelector('fieldset[aria-label="Settle boarding at the table"]');
            const sizes = [...form.querySelectorAll('input[type="number"], textarea')].map((field) =>
              ({field: field.id, size: parseFloat(getComputedStyle(field).fontSize)}));
            const box = form.querySelector('textarea');
            const style = getComputedStyle(box);
            const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const probe = document.createElement('span');
            for (const property of ['font-family', 'font-size', 'font-weight', 'letter-spacing', 'font-stretch', 'text-transform']) {
              probe.style.setProperty(property, style.getPropertyValue(property));
            }
            Object.assign(probe.style, {position: 'absolute', whiteSpace: 'pre', left: '0', top: '0'});
            document.body.append(probe);
            const wide = words.map((word) => { probe.textContent = word; return {word, width: probe.getBoundingClientRect().width}; })
              .filter(({width}) => width > room + 0.5);
            probe.remove();
            return {sizes, room: Math.round(room), wide: wide.map(({word, width}) => `"${word}" ${Math.round(width)}px`)};
          }, SETTLEMENT_REASON.split(/\s+/));
          const floor = 14 * parseInt(rootFontSize, 10) / 16;
          const phone = viewport.width < 672;
          for (const {field, size} of facts.sizes) {
            // At 200% text a phone may stop the fields where the screen allows, never under the default-text floor.
            if (size < (phone ? 14 : floor) - 0.05) problems.push(`${at}: field ${field} is ${size}px`);
          }
          if (facts.wide.length) problems.push(`${at}: typed words wider than the reason box's ${facts.room}px line: ${facts.wide.join(', ')}`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Item 9 (0.6.0 typography review N5). (a) The confetti dispenser's notice ("COMMAND CODES // CAPTAIN AUTHORITY
// REQUIRED", "SELECT A COMMAND ROLE …") was 0.48rem (7.68 px) cyan-dim at 2.8:1; it reads at least 0.75rem at 4.5:1.
// (b) The player's DRADIS hold small line ("Facilitator resume required") was 0.5rem (8 px); it reads at least
// 0.6rem, the most that keeps FACILITATOR clear of ZOOM on a phone's corner plot in WebKit (the hold-line check above). (d) The Jump Drive power rail was 36 px tall
// and (e) the Starlight console link about 40 px: each keeps a 44 px target. (f) The Settings email link was 16 px
// tall: its target is 44 px. (g) The GM access lock icon's span computed to the serif fallback: it uses the console
// type. (c) The facilitator plot's distant contacts (3.98:1 in 0.6.0) are not measured here: the plot draws under its
// glow opacity and edge mask, which scripts/render-contrast.mjs refuses to read through, so that finding stays open.
const SHEPHERD_SHIP = PAGES.find(({name}) => name === 'shepherd-scientist-ship');
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, the confetti dispenser notice reads at least 0.75rem at 4.5:1 (#617)`,
    async () => {
      const problems = [];
      const report = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(SHEPHERD_SHIP, viewport, async (page) => {
          const notice = page.locator('.confetti-dispenser__notice').first();
          await notice.waitFor({state: 'visible', timeout: 15_000});
          await notice.scrollIntoViewIfNeeded();
          await settle(page);
          await page.locator('.confetti-dispenser').screenshot({path: shot0603('confetti-notice', engineName, viewport, rootFontSize)});
          const size = await notice.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
          if (size < 12 - 0.05) problems.push(`${at}: the notice is ${size}px, under 0.75rem at default text (12px)`);
          const reading = await contrastWithin(page, '.confetti-dispenser__notice');
          report.push(`${at}: confetti notice ${size}px, ${reading.minContrast}:1`);
          if (reading.minContrast < MIN_TEXT_CONTRAST) problems.push(`${at}: the notice reads ${reading.minContrast}:1`);
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'p', '.confetti-dispenser')).map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });

  engineTest(engineName, `in ${engineName}, the player's DRADIS hold small line reads at least 0.6rem (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of HOLD_CASES) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(AEGIS_HOLD, viewport, async (page) => {
          await applyLiveState(page, {session: {turnPhase: phaseClock('hold')}});
          const small = page.locator('.ship-plot .turn-phase-timer small').first();
          await small.waitFor({state: 'visible', timeout: 10_000});
          await page.locator('.ship-plot').first().screenshot({path: shot0603('dradis-hold-small', engineName, viewport, rootFontSize)});
          const size = await small.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
          if (size < 0.6 * 16 - 0.05) problems.push(`${at}: the hold small line is ${size}px, under 0.6rem at default text (9.6px)`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });

  engineTest(engineName, `in ${engineName} at every size, the Jump Drive power rail and the Starlight console link keep 44px targets (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        // The power rail on the Admiral's AEGIS console; the Starlight link on the Wing Commander's Flight group page.
        for (const [target, name, selector] of [[AEGIS_CONSOLE, 'power rail', '.jump-drive input[type="range"]'],
          [WING_COMMANDER_PAGE, 'Starlight console link', 'a[aria-label="Open Starlight shuttle console"]']]) {
          await withConsolePage(target, viewport, async (page) => {
            const control = page.locator(selector).first();
            if (!(await control.count())) { problems.push(`${at}: no ${name}`); return; }
            await control.scrollIntoViewIfNeeded();
            await settle(page);
            const box = await control.boundingBox();
            if (box.height < 44 - 0.05 || box.width < 44 - 0.05) {
              problems.push(`${at}: the ${name} is ${Math.round(box.width * 10) / 10}x${Math.round(box.height * 10) / 10}px`);
            }
            await page.screenshot({path: shot0603(`target-${name.replace(/\s+/g, '-').toLowerCase()}`, engineName, viewport, rootFontSize)});
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });

  engineTest(engineName, `in ${engineName} at every size, the Settings email link has a 44px target and the GM access lock uses the console type (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(SETTINGS_PLAYER, viewport, async (page) => {
          await page.getByRole('button', {name: 'Settings', exact: true}).click();
          const link = page.locator('.settings-dialog a[href^="mailto:"]');
          await link.waitFor({state: 'visible', timeout: 10_000});
          await link.scrollIntoViewIfNeeded();
          await settle(page);
          await page.locator('.settings-dialog__gm-access').screenshot({path: shot0603('settings-gm-access', engineName, viewport, rootFontSize)});
          const facts = await page.evaluate(() => {
            const link = document.querySelector('.settings-dialog a[href^="mailto:"]');
            const box = link.getBoundingClientRect();
            const names = (family) => family.replace(/["'\s]/g, '');
            const icon = getComputedStyle(document.querySelector('.settings-dialog__gm-access-icon')).fontFamily;
            const heading = getComputedStyle(document.querySelector('.settings-dialog__gm-access h3')).fontFamily;
            return {height: box.height, icon: names(icon), heading: names(heading)};
          });
          if (facts.height < 44 - 0.05) problems.push(`${at}: the email link is ${facts.height}px tall`);
          if (facts.icon !== facts.heading) problems.push(`${at}: the lock icon's span uses ${facts.icon}, not the heading's ${facts.heading}`);
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, 'p, h3', '.settings-dialog__gm-access')).map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });

}

// The 0.6.2 release typography review S2: in phone landscape (844x390, 932x430) the facilitator's population alert put
// its Dismiss button below the screen and its overlay did not scroll, so only the keyboard could dismiss it. A pointer
// that scrolls the overlay brings the whole button on screen, where it is the element under the pointer, at every
// landscape and portrait size, in both engines; and the alert's words stay whole.
const POPULATION_ALERT = DIALOGS.find(({name}) => name === 'population-alert');
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} in phone landscape and portrait, a pointer can scroll the population alert's Dismiss button on screen and reach it (#617)`,
    async () => {
      const problems = [];
      for (const [viewport, rootFontSize] of [[SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px'], [{width: 932, height: 430}, '16px'],
        [{width: 667, height: 375}, '16px'], [NARROW_PHONE, '16px'], [NARROW_PHONE, '32px'], [DESKTOP, '16px']]) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage({...POPULATION_ALERT, ready: POPULATION_ALERT.dialog}, viewport, async (page) => {
          await settle(page);
          await page.mouse.move(viewport.width / 2, viewport.height / 2);
          await page.mouse.wheel(0, 2000);
          await page.waitForTimeout(400);
          await page.screenshot({path: shot0603('population-alert-scrolled', engineName, viewport, rootFontSize)});
          const reach = await page.evaluate(() => {
            const button = document.querySelector('.unrest-alert__panel button');
            const box = button.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return {top: Math.round(box.top), bottom: Math.round(box.bottom), onScreen: box.top >= -0.5 && box.bottom <= innerHeight + 0.5,
              hit: hit === button || button.contains(hit)};
          });
          if (!reach.onScreen || !reach.hit) problems.push(`${at}: after a pointer scroll the Dismiss button spans y ${reach.top}-${reach.bottom}${reach.hit ? '' : ', not under the pointer'}`);
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, DIALOG_TEXT, POPULATION_ALERT.dialog)).map((split) => `${at}: ${shownSplit(split)}`));
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// The 0.6.2 release typography review could not reach the facilitator's uncertain group action wording. A fleet action
// whose server reply cannot be confirmed leaves "The group action result is uncertain. Retry the exact action." as the
// fleet group workspace's notice; it reads whole and at the console's floor at every size, in both engines, and at
// least 4.5:1. The workspace had no ground of its own, so on the facilitator's console the fixed DRADIS globe showed
// behind its text (2.2:1 to 3.8:1 in 0.6.3, kept under node:test's todo option until the ground in
// FleetGroupWorkspace.css; 0.6.3 typography review N1).
const UNCERTAIN_GROUP_ACTION = 'The group action result is uncertain. Retry the exact action.';
const GM_FLEET_UNCERTAIN = {...GM_FLEET_GROUP, name: 'gm-fleet-uncertain', live: {...GM_FLEET_GROUP.live,
  states: GM_FLEET_GROUP.live.states.map((state) => state.name === 'notice' ? {...state, value: UNCERTAIN_GROUP_ACTION} : state)}};
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, the facilitator's uncertain group action notice reads whole at the floor (#617)`,
    async () => {
      const problems = [];
      const report = [];
      for (const [viewport, rootFontSize] of CASES_0603) {
        const at = atCase(viewport, rootFontSize);
        await withConsolePage(GM_FLEET_UNCERTAIN, viewport, async (page) => {
          await applyLiveState(page, GM_FLEET_UNCERTAIN.live);
          const notice = page.locator('.fleet-group-workspace > p[role="status"]', {hasText: UNCERTAIN_GROUP_ACTION});
          await notice.waitFor({state: 'visible', timeout: 15_000});
          await notice.scrollIntoViewIfNeeded();
          await settle(page);
          await page.locator('.fleet-group-workspace').screenshot({path: shot0603('fleet-uncertain-action', engineName, viewport, rootFontSize)});
          const size = await notice.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
          if (size < 14 - 0.05) problems.push(`${at}: the notice is ${size}px`);
          problems.push(...unhyphenatedSplits(await measureWordBreaks(page, '.fleet-group-workspace > p[role="status"]', '.fleet-group-workspace'))
            .map((split) => `${at}: ${shownSplit(split)}`));
          report.push(`${at}: uncertain group action notice ${size}px`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}
for (const engineName of ['chromium', 'webkit']) {
  const name = `in ${engineName} at every size, the facilitator's uncertain group action notice reads at least 4.5:1 (#617)`;
  const check = async () => {
    const problems = [];
    for (const [viewport, rootFontSize] of CASES_0603) {
      const at = atCase(viewport, rootFontSize);
      await withConsolePage(GM_FLEET_UNCERTAIN, viewport, async (page) => {
        await applyLiveState(page, GM_FLEET_UNCERTAIN.live);
        const notice = page.locator('.fleet-group-workspace > p[role="status"]', {hasText: UNCERTAIN_GROUP_ACTION});
        await notice.waitFor({state: 'visible', timeout: 15_000});
        await notice.scrollIntoViewIfNeeded();
        await settle(page);
        const reading = await contrastWithin(page, '.fleet-group-workspace > p[role="status"]');
        console.log(`${at}: uncertain group action notice ${reading.minContrast}:1`);
        if (!(reading.minContrast >= MIN_TEXT_CONTRAST)) problems.push(`${at}: the notice reads ${reading.minContrast}:1`);
      }, {rootFontSize, engine: engineFor(engineName)});
    }
    assert.deepEqual(problems, [], problems.join('\n'));
  };
  if (engineName === 'chromium') test(name, check);
  else test(name, (t) => withWebKit(t, check));
}

// Round 3, F8 (lane 2's #692 render on the 0.6.3 integration tip): in short landscape the facilitator's resume wait
// notice stood in front of the facilitator status header's lower readouts (Next action, Failure state, part of
// Authority): at 844x390 the notice began at 179 px and the header ended at 256 px. On the facilitator's console, at
// every short-landscape size the gate covers, in both engines, live and not live, the notice's wait line shows at rest
// without scrolling and no status readout (its label or its value) lies under the notice. Round 4 (R3-1): not live,
// Authority reads longer (LAST REPORTED // VERIFY LIVE AUTHORITY), so the status is taller; the fixture stubs
// setConnection, so the keeper writes the store's connection itself. R3-2: where the notice outgrows the room under the
// header its region scrolls, and then it is a named Tab stop the keyboard scrolls, in WebKit too, and lets pointer
// events through while unfocused; at least one case per engine scrolls, so those checks cannot pass unexercised.
const FACILITATOR_NOTICE_LANDSCAPES = [{width: 844, height: 390}, {width: 932, height: 430}, {width: 1024, height: 600},
  {width: 1366, height: 650}];
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} in short landscape, the facilitator's #692 resume wait notice keeps its wait line in view and covers no facilitator status readout (#617, #692)`,
    async () => {
      const problems = [];
      const report = [];
      let scrolled = 0;
      await withDevApp(async (appUrl) => {
        for (const [live, waitLine] of [[true, 'no reload is needed'], [false, '^Reconnecting in about']]) {
          for (const viewport of FACILITATOR_NOTICE_LANDSCAPES) {
            const at = `${live ? 'live' : 'not live'} ${atCase(viewport, '16px')}`;
            await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
              await page.locator('.primary-status').waitFor({state: 'visible', timeout: 20_000});
              await showResumeWaitNotice(page, live);
              await page.screenshot({path: shot0603(`facilitator-wait-notice-${live ? 'live' : 'not-live'}`, engineName, viewport, '16px')});
              const facts = await noticeFacts(page, waitLine);
              if (!facts.line) { problems.push(`${at}: the notice shows no wait line matching /${waitLine}/`); return; }
              if (!facts.shown) {
                problems.push(`${at}: "${facts.line.slice(0, 40)}…" lies at y ${facts.lineTop}-${facts.lineBottom}, outside its region `
                  + `(y ${facts.regionTop}-${facts.regionBottom}) at rest`);
              }
              const covered = await page.evaluate(() => {
                const notice = document.querySelector('.cic-notice-region aside.cic-notice').getBoundingClientRect();
                const status = document.querySelector('.primary-status').getBoundingClientRect();
                const under = [];
                for (const field of document.querySelectorAll('.primary-status__field')) {
                  for (const part of field.querySelectorAll('dt, dd')) {
                    const range = document.createRange();
                    range.selectNodeContents(part);
                    for (const rect of range.getClientRects()) {
                      if (rect.width > 0 && rect.left < notice.right && rect.right > notice.left
                        && rect.top < notice.bottom && rect.bottom > notice.top) {
                        under.push(`${part.tagName.toLowerCase()} "${part.textContent.trim().slice(0, 32)}" at `
                          + `${Math.round(rect.left)}-${Math.round(rect.right)}x${Math.round(rect.top)}-${Math.round(rect.bottom)}`);
                        break;
                      }
                    }
                  }
                }
                return {under, notice: [notice.left, notice.right, notice.top, notice.bottom].map(Math.round),
                  statusBottom: Math.round(status.bottom), statusTop: Math.round(status.top)};
              });
              report.push(`${at}: status ${covered.statusTop}-${covered.statusBottom}px, notice x ${covered.notice[0]}-${covered.notice[1]} `
                + `y ${covered.notice[2]}-${covered.notice[3]}, region ${facts.regionTop}-${facts.regionBottom} `
                + `${facts.clientHeight}/${facts.scrollHeight}px, gap ${facts.regionTop - covered.statusBottom}px`);
              problems.push(...covered.under.map((part) => `${at}: the notice (y ${covered.notice[2]}-${covered.notice[3]}) covers ${part}`));
              if (facts.scrolls) {
                scrolled += 1;
                if (facts.tabIndex !== 0 || facts.role !== 'region' || !facts.label) {
                  problems.push(`${at}: the scrolling notice region is not a named Tab stop (tabIndex ${facts.tabIndex}, role ${facts.role}, label ${facts.label})`);
                }
                if (!facts.focused && facts.pointer !== 'none') problems.push(`${at}: the unfocused scrolling notice region takes pointer events (${facts.pointer})`);
                // #617 R2-N1 (seen here at 844x390): a pointer press on the notice's text focused the region, and `:focus`
                // gave it pointer events, so its gaps caught clicks until focus left.
                problems.push(...(await regionPointerProblems(page)).map((problem) => `${at}: ${problem}`));
                problems.push(...(await regionKeyboardProblems(page, engineName)).map((problem) => `${at}: ${problem}`));
              }
            }, {rootFontSize: '16px', engine: engineFor(engineName)});
          }
        }
      });
      console.log(report.join('\n'));
      if (scrolled === 0) problems.push('no case scrolls the notice region, so its Tab stop, keyboard and pointer checks never ran');
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Round 4, R3-3: at 200% text in short landscape, with a corner notice up, the compact facilitator status split its
// values mid-word (ACTIV / E, FA / CILITATOR, REVI / EW, FACILITATO / R). In both engines, live and not live, every
// status label and value the header shows keeps whole words at 844x390, 932x430 and 667x375 and on a 320 px phone with
// 200% text.
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} in short and phone landscape and on a 320 px phone at 200% text with the wait notice up, the facilitator status keeps whole words (#617, #692)`,
    async () => {
      const problems = [];
      await withDevApp(async (appUrl) => {
        for (const live of [true, false]) {
          // 0.6.4 (0.6.3 typography review N6): the Failure state readout, which then carries the wait notice's sentence,
          // split AUTOMATICALLY at 667x375 and on a 320 px phone with 200% text, in both engines.
          for (const viewport of [{width: 844, height: 390}, {width: 932, height: 430}, {width: 667, height: 375}, NARROW_PHONE]) {
            const at = `${live ? 'live' : 'not live'} ${atCase(viewport, '32px')}`;
            await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
              await page.locator('.primary-status').waitFor({state: 'visible', timeout: 20_000});
              await showResumeWaitNotice(page, live);
              await page.screenshot({path: shot0603(`facilitator-status-words-${live ? 'live' : 'not-live'}`, engineName, viewport, '32px')});
              problems.push(...unhyphenatedSplits(await measureWordBreaks(page, '.primary-status__field dt, .primary-status__field dd', '.primary-status'))
                .map((split) => `${at}: ${shownSplit(split)}`));
            }, {rootFontSize: '32px', engine: engineFor(engineName)});
          }
        }
      });
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// 0.6.4 lane 1 not-a-weakening review P5: the Failure state readout takes the status's whole width (above) only where the
// status is narrow for its text. At default text, on phones, in phone landscape and on small tablets, in both engines,
// live and not live with the wait notice up, the six readouts keep their rows: Failure state shares its row, as before
// the lane, and leaves no row of its own beside an empty cell.
const STATUS_ROW_SIZES = [NARROW_PHONE, PHONE, {width: 667, height: 375}, {width: 740, height: 300}, {width: 768, height: 1024}];
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at default text on phones and small tablets, the facilitator status keeps Failure state on a shared row (#617)`,
    async () => {
      const problems = [];
      const report = [];
      await withDevApp(async (appUrl) => {
        for (const live of [true, false]) {
          for (const viewport of STATUS_ROW_SIZES) {
            const at = `${live ? 'live' : 'not live'} ${atCase(viewport, '16px')}`;
            await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
              await page.locator('.primary-status').waitFor({state: 'visible', timeout: 20_000});
              await showResumeWaitNotice(page, live);
              await page.screenshot({path: shot0603(`facilitator-status-rows-${live ? 'live' : 'not-live'}`, engineName, viewport, '16px')});
              const rows = await page.evaluate(() => {
                const fields = [...document.querySelectorAll('.primary-status__field')].map((field) => {
                  const box = field.getBoundingClientRect();
                  return {name: field.querySelector('dt')?.textContent.trim() ?? '', top: Math.round(box.top), width: Math.round(box.width)};
                });
                const last = fields.at(-1);
                return {count: fields.length, last, rowmates: fields.filter((field) => Math.abs(field.top - last.top) <= 1).map(({name}) => name),
                  tops: [...new Set(fields.map(({top}) => top))].length};
              });
              report.push(`${at}: ${rows.count} readouts in ${rows.tops} rows; ${rows.last?.name} shares its row with ${rows.rowmates.length - 1}`);
              if (rows.count !== 6) problems.push(`${at}: the status shows ${rows.count} readouts, not six`);
              else if (rows.rowmates.length < 2) problems.push(`${at}: ${rows.last.name} takes a row of its own (${rows.last.width}px wide, ${rows.tops} rows)`);
            }, {rootFontSize: '16px', engine: engineFor(engineName)});
          }
        }
      });
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// Round 5, R4-N1: below 390 px tall, in phone landscape (667x375, 740x360, 800x360), the facilitator's notice region
// fell to its quarter-screen floor: the wait line lay below it at rest, and at 740x360 (WebKit) and 667x375 the notice
// still covered the Failure state value. There too, in both engines, live and not live, at default and 200% text, no
// status readout lies under the notice and its wait line is in view at rest inside the region (scrolled there if the
// region scrolls); a scrolling region is a named Tab stop the keyboard scrolls and lets pointer events through.
const FACILITATOR_NOTICE_PHONE_LANDSCAPES = [{width: 667, height: 375}, {width: 740, height: 360}, {width: 800, height: 360}];
async function facilitatorNoticeProblems(page, engineName, at, waitLine) {
  const problems = [];
  const facts = await noticeFacts(page, waitLine);
  if (!facts.line) return {problems: [`${at}: the notice shows no wait line matching /${waitLine}/`], facts, covered: null};
  if (!facts.shown) {
    problems.push(`${at}: "${facts.line.slice(0, 40)}…" lies at y ${facts.lineTop}-${facts.lineBottom}, outside its region `
      + `(y ${facts.regionTop}-${facts.regionBottom}, scrolled ${facts.scrollTop}px) at rest`);
  }
  const covered = await page.evaluate(() => {
    const notice = document.querySelector('.cic-notice-region aside.cic-notice').getBoundingClientRect();
    const region = document.querySelector('.cic-notice-region').getBoundingClientRect();
    const top = Math.max(notice.top, region.top);
    const bottom = Math.min(notice.bottom, region.bottom);
    const status = document.querySelector('.primary-status').getBoundingClientRect();
    const under = [];
    for (const part of document.querySelectorAll('.primary-status__field dt, .primary-status__field dd')) {
      const range = document.createRange();
      range.selectNodeContents(part);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.left < notice.right && rect.right > notice.left && rect.top < bottom && rect.bottom > top) {
          under.push(`${part.tagName.toLowerCase()} "${part.textContent.trim().slice(0, 32)}" at `
            + `${Math.round(rect.left)}-${Math.round(rect.right)}x${Math.round(rect.top)}-${Math.round(rect.bottom)}`);
          break;
        }
      }
    }
    return {under, shownTop: Math.round(top), shownBottom: Math.round(bottom), statusBottom: Math.round(status.bottom)};
  });
  problems.push(...covered.under.map((part) => `${at}: the notice (shown y ${covered.shownTop}-${covered.shownBottom}) covers ${part}`));
  if (facts.scrolls) {
    if (facts.tabIndex !== 0 || facts.role !== 'region' || !facts.label) {
      problems.push(`${at}: the scrolling notice region is not a named Tab stop (tabIndex ${facts.tabIndex}, role ${facts.role}, label ${facts.label})`);
    }
    if (!facts.focused && facts.pointer !== 'none') problems.push(`${at}: the unfocused scrolling notice region takes pointer events (${facts.pointer})`);
  }
  return {problems, facts, covered};
}
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} in phone landscape at default and 200% text, the facilitator's #692 resume wait notice keeps its wait line in view and covers no facilitator status readout (#617, #692)`,
    async () => {
      const problems = [];
      const report = [];
      await withDevApp(async (appUrl) => {
        for (const [live, waitLine] of [[true, 'no reload is needed'], [false, '^Reconnecting in about']]) {
          for (const viewport of FACILITATOR_NOTICE_PHONE_LANDSCAPES) {
            for (const rootFontSize of ['16px', '32px']) {
              const at = `${live ? 'live' : 'not live'} ${atCase(viewport, rootFontSize)}`;
              await withDevAppPage(appUrl, GM_DRADIS_SCENE, viewport, async (page) => {
                await page.locator('.primary-status').waitFor({state: 'visible', timeout: 20_000});
                await showResumeWaitNotice(page, live);
                await page.screenshot({path: shot0603(`facilitator-wait-notice-phone-${live ? 'live' : 'not-live'}`, engineName, viewport, rootFontSize)});
                const found = await facilitatorNoticeProblems(page, engineName, at, waitLine);
                problems.push(...found.problems);
                if (found.covered) {
                  report.push(`${at}: status to ${found.covered.statusBottom}px, region ${found.facts.regionTop}-${found.facts.regionBottom} `
                    + `${found.facts.clientHeight}/${found.facts.scrollHeight}px scrolled ${found.facts.scrollTop}, wait line `
                    + `${found.facts.lineTop}-${found.facts.lineBottom}`);
                }
                if (found.facts.scrolls) problems.push(...(await regionKeyboardProblems(page, engineName)).map((problem) => `${at}: ${problem}`));
              }, {rootFontSize, engine: engineFor(engineName)});
            }
          }
        }
      });
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// 0.6.4 P1 (617-A2): players read an unavailable action's label to learn what the rules allow now (table parity), so a
// disabled `.cic-action-button` label keeps at least 3:1 against its ground. `opacity: 0.4` faded it to about 1.9:1, and
// the shared module refuses a faded label rather than guess its colour. Every disabled action button on the docked
// Hummingbird with Coordination closed (LOAD SHUTTLE, UNLOAD SHUTTLE) and on the docked Macaw (its dismantling request,
// with no console chosen) reads at least 3:1 through scripts/render-contrast.mjs, on its own ground, on a 320 px phone with
// 200% text, a wide desktop and in short landscape, in both engines, and still reads as unavailable without colour: it
// keeps the not-allowed cursor and a dashed edge, where an enabled one is solid.
const DISABLED_LABEL_FLOOR = 3;
const MACAW_DOCKED = {name: 'macaw-docked', route: '/shuttles/macaw', ready: '.permissioned-dismantling',
  state: (() => {
    const state = preparedSession('capybara-captain', {
      shuttleControl: {macaw: {shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: UID, holderUid: UID, revision: 1}},
      shuttleDockings: [{shuttleId: 'macaw', shipId: 'aegis', dockedAt: STAMP}]});
    state.session.activeRoleIds = ['capybara-captain', 'admiral'];
    state.session.activeVesselIds = ['aegis'];
    return state;
  })()};
// The fleet group workspace's own buttons take the same ink and dashed edge (FleetGroupWorkspace.css); with no draft,
// Send note is unavailable (0.6.4 lane 1 not-a-weakening review N8).
const DISABLED_LABEL_SCENES = [[HUMMINGBIRD_CLOSED, /^(LOAD|UNLOAD) SHUTTLE$/i], [MACAW_DOCKED, /permission/i],
  [GM_FLEET_GROUP, /^Send note$/, '.fleet-group-workspace button:disabled']];
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at every size, a disabled action button's label reads at least 3:1 on its ground and is marked unavailable without colour (#617)`,
    async () => {
      const problems = [];
      const report = [];
      for (const [scene, known, disabled = '.cic-action-button:disabled'] of DISABLED_LABEL_SCENES) {
        for (const [viewport, rootFontSize] of [[NARROW_PHONE, '32px'], [DESKTOP, '16px'], [SHORT_LANDSCAPE, '16px']]) {
          const at = `${scene.name} ${atCase(viewport, rootFontSize)}`;
          await withConsolePage(scene, viewport, async (page) => {
            if (scene.live) await applyLiveState(page, scene.live);
            await page.locator(disabled).first().waitFor({state: 'attached', timeout: 10_000}).catch(() => {});
            await settle(page);
            const count = await page.locator(disabled).count();
            const labels = await page.locator(disabled).evaluateAll((buttons) => buttons.map((button) => button.textContent.trim()));
            if (!labels.some((label) => known.test(label))) problems.push(`${at}: no disabled action button matches ${known} (${labels.join(', ')})`);
            // 0.6.4 lane 1 not-a-weakening review N1: a button that is in the page but not shown is skipped below, so a
            // change that hid every unavailable action would leave nothing measured. Each scene and size measures at
            // least one, and one it measures is the scene's known label.
            const measured = [];
            for (let index = 0; index < count; index += 1) {
              const button = page.locator(disabled).nth(index);
              if (!(await button.isVisible())) continue;
              await button.evaluate((element) => element.scrollIntoView({block: 'center', behavior: 'instant'}));
              await settle(page);
              const label = (await button.textContent()).trim();
              const marks = await button.evaluate((element) => {
                const style = getComputedStyle(element);
                return {cursor: style.cursor, border: style.borderTopStyle};
              });
              if (marks.cursor !== 'not-allowed' || marks.border !== 'dashed') {
                problems.push(`${at}: disabled "${label}" is marked by cursor ${marks.cursor} and a ${marks.border} edge, not not-allowed and dashed`);
              }
              let reading;
              try {
                reading = await measureContrast(page, () => button.evaluate((element) => ({contrastSamples: [globalThis.renderContrastSample(element)]})));
              } catch (error) {
                problems.push(`${at}: disabled "${label}" cannot be read: ${String(error.message).split('\n')[0]}`);
                continue;
              }
              report.push(`${at}: disabled "${label}" ${reading.minContrast}:1`);
              measured.push(label);
              if (!(reading.minContrast >= DISABLED_LABEL_FLOOR)) problems.push(`${at}: disabled "${label}" reads ${reading.minContrast}:1, under ${DISABLED_LABEL_FLOOR}:1`);
            }
            report.push(`${at}: ${measured.length} disabled label${measured.length === 1 ? '' : 's'} measured`);
            if (!measured.length) problems.push(`${at}: no disabled action button is shown to measure (${labels.join(', ')})`);
            else if (!measured.some((label) => known.test(label))) problems.push(`${at}: no measured disabled label matches ${known} (${measured.join(', ')})`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
      }
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// 0.6.3 typography review N1 and N8. In short landscape the population and unrest alerts focused Dismiss and scrolled
// their overlay to it, so the title began above the screen (by 16 to 177 px). An alert opens at the top of its overlay
// with its title on screen and Dismiss focused, a scroll away where the panel is taller than the screen. And when an
// alert closes that opened while nothing had focus, focus lands on a control on screen where the facilitator was, and
// the page does not jump: it went to "Back to role selection" and scrolled the page there.
const ALERT_SIZES = [[SHORT_LANDSCAPE, '16px'], [SHORT_LANDSCAPE, '32px'], [{width: 800, height: 360}, '16px'], [{width: 800, height: 360}, '32px']];
const ALERT_SCENES = ['population-alert', 'unrest-alert'].map((name) => DIALOGS.find((dialog) => dialog.name === name));
const POPULATION_ALERT_VALUE = {aegis: {shipId: 'aegis', shipName: 'AEGIS', population: 41250, targetGmInstanceIds: ['bridge']}};
const GM_WITHOUT_ALERT = {name: 'gm-without-alert', route: '/gm', state: gmPreparedSession(), ready: '.gm-console .ship-console__name'};
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} in short landscape, an alert opens with its title on screen and Dismiss focused, and closing it keeps the facilitator's place (#617)`,
    async () => {
      const problems = [];
      const report = [];
      for (const [viewport, rootFontSize] of ALERT_SIZES) {
        for (const scene of ALERT_SCENES) {
          const at = `${scene.name} ${atCase(viewport, rootFontSize)}`;
          await withConsolePage({...scene, ready: scene.dialog}, viewport, async (page) => {
            await settle(page);
            await page.waitForTimeout(300);
            const opened = await page.evaluate((dialog) => {
              const panel = document.querySelector(dialog);
              const title = panel.querySelector('h2').getBoundingClientRect();
              const focused = document.activeElement;
              return {titleTop: Math.round(title.top), titleBottom: Math.round(title.bottom), height: innerHeight,
                dismissFocused: focused instanceof HTMLButtonElement && panel.contains(focused)};
            }, scene.dialog);
            await page.screenshot({path: shot0603(`${scene.name}-opened`, engineName, viewport, rootFontSize)});
            report.push(`${at}: title ${opened.titleTop}-${opened.titleBottom} of ${opened.height}px`);
            if (opened.titleTop < 0 || opened.titleBottom > opened.height) problems.push(`${at}: the title spans y ${opened.titleTop}-${opened.titleBottom}, off the ${opened.height}px screen`);
            if (!opened.dismissFocused) problems.push(`${at}: Dismiss does not have focus when the alert opens`);
          }, {rootFontSize, engine: engineFor(engineName)});
        }
        const at = `population-alert closing ${atCase(viewport, rootFontSize)}`;
        await withConsolePage(GM_WITHOUT_ALERT, viewport, async (page) => {
          await page.evaluate(LIVE_STATE_HELPERS);
          await page.evaluate(() => {
            window.scrollTo({top: Math.round((document.documentElement.scrollHeight - innerHeight) * 0.4), behavior: 'instant'});
            document.activeElement?.blur?.();
          });
          await settle(page);
          const before = await page.evaluate(() => Math.round(scrollY));
          await page.evaluate((alerts) => {
            const get = window.__liveState.store();
            get().setSession({...get().session, populationAlerts: alerts});
          }, POPULATION_ALERT_VALUE);
          await page.locator('.unrest-alert__panel').waitFor({state: 'visible', timeout: 10_000});
          await settle(page);
          await page.evaluate(() => {
            const get = window.__liveState.store();
            const session = {...get().session};
            delete session.populationAlerts;
            get().setSession(session);
          });
          await page.locator('.unrest-alert__panel').waitFor({state: 'detached', timeout: 10_000});
          await settle(page);
          await page.waitForTimeout(300);
          const after = await page.evaluate(() => {
            const focused = document.activeElement;
            const box = focused?.getBoundingClientRect();
            return {scrollY: Math.round(scrollY), focused: focused && focused !== document.body
              ? `${focused.tagName.toLowerCase()} "${(focused.textContent ?? '').trim().slice(0, 32)}"` : null,
            onScreen: Boolean(box && box.bottom > 0 && box.top < innerHeight)};
          });
          report.push(`${at}: page at ${before}px before, ${after.scrollY}px after; focus on ${after.focused}`);
          if (Math.abs(after.scrollY - before) > 1) problems.push(`${at}: closing the alert moved the page from ${before}px to ${after.scrollY}px (focus on ${after.focused})`);
          if (!after.focused || !after.onScreen) problems.push(`${at}: after closing, focus is on ${after.focused ?? 'nothing'}${after.onScreen ? '' : ', off screen'}`);
        }, {rootFontSize, engine: engineFor(engineName)});
      }
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// 0.6.4 S1 (617-A3; 0.6.3 typography review S1): at 200% text on 320 to 390 px phones, 0.6.3 held the corner notice at
// 14.08 to 17.16 px, the Settle fields at 14.4 to 16.9 px and the Wolf receipt history under its default-text size (14.94
// against 15.72 px at 320 px), where 0.6.2 read 23.04 px. With 200% text on each phone, in both engines, every corner
// notice line reads at least S1_NOTICE_FLOOR_PX (below), the Settle fields at least 0.6.2's 23.04 px, each Wolf receipt value and history line reads at
// least S1_RECEIPT_FLOOR_PX (the most that keeps a time whole, below) and no less than with default text on the same
// phone, and the receipt panels show a value to measure at every size; the other checks keep their words whole and the
// wait line in view.
const S1_PHONES = [NARROW_PHONE, {width: 375, height: 812}, PHONE];
const S1_062_PX = 23.04;
// A receipt value stops where its 16-character time still fits its cell at 0.64em a character, 19.8px in a 320px phone's
// 203px cell; 0.6.2's 32px split the time. A history line, inside its entry's inset, can reach 17.5px there.
const S1_RECEIPT_FLOOR_PX = 17;
// The corner notice also keeps 0.6.3's gain: its whole wait line in view at rest in the region below the header (617-A4).
// On a 320px phone with 200% text the facilitator's region is 144px tall below the session rows, and the live wait line
// fills it at 19.84px (6.2vw, 142px in both engines), so there the notice reads at least 5.6vw, 17.92px (129px, 27% above
// 0.6.3's 14.08px); at 375 and 390px the regions (211px and more) hold it at 0.6.2's 23.04px.
const S1_NOTICE_FLOOR_PX = (viewport) => (viewport.width <= 320 ? 17.92 : S1_062_PX);
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} on 320, 375 and 390 px phones with 200% text, the corner notice, the Settle fields and the Wolf receipts read at least 0.6.2's sizes where words stay whole and the wait line stays in view, never under default text (#617)`,
    async () => {
      const problems = [];
      const report = [];
      await withDevApp(async (appUrl) => {
        for (const viewport of S1_PHONES) {
          const at = atCase(viewport, '32px');
          await withDevAppPage(appUrl, NOTICE_SCENE, viewport, async (page) => {
            await showResumeWaitNotice(page, true);
            const {sizes} = await noticeFacts(page, 'no reload is needed');
            if (!sizes.length) problems.push(`${at}: the notice shows no line to measure`);
            const smallest = Math.min(...sizes.map(({size}) => size));
            report.push(`${at}: notice lines at least ${smallest}px`);
            const floor = S1_NOTICE_FLOOR_PX(viewport);
            for (const {text, size} of sizes) if (size < floor - 0.05) problems.push(`${at}: notice "${text}" reads ${size}px, under ${floor}px`);
          }, {rootFontSize: '32px', engine: engineFor(engineName)});
        }
      });
      for (const viewport of S1_PHONES) {
        const at = atCase(viewport, '32px');
        await withConsolePage(GM_SETTLEMENT, viewport, async (page) => {
          await applyLiveState(page, GM_SETTLEMENT.live);
          await page.locator('#wolf-boarding-settlement-reason').waitFor({state: 'visible', timeout: 15_000});
          const sizes = await page.locator('fieldset[aria-label="Settle boarding at the table"]').locator('input[type="number"], textarea')
            .evaluateAll((fields) => fields.map((field) => ({field: field.id, size: parseFloat(getComputedStyle(field).fontSize)})));
          if (!sizes.length) problems.push(`${at}: the Settle form shows no field to measure`);
          report.push(`${at}: Settle fields ${sizes.map(({size}) => size).join(', ')}px`);
          for (const {field, size} of sizes) if (size < S1_062_PX - 0.05) problems.push(`${at}: Settle field ${field} reads ${size}px, under 0.6.2's ${S1_062_PX}px`);
        }, {rootFontSize: '32px', engine: engineFor(engineName)});
        const receipts = {};
        for (const rootFontSize of ['16px', '32px']) {
          await withConsolePage(GM_RECEIPT, viewport, async (page) => {
            await applyLiveState(page, GM_RECEIPT.live);
            for (const [index, panel] of RECEIPT_PANELS.entries()) {
              const section = page.locator(panel);
              await section.waitFor({state: 'visible', timeout: 15_000});
              // 0.6.4 lane 1 not-a-weakening review N4: the fixed floor binds only on a 320px phone. On every phone each value
              // and history line also reads at least what its cell holds a 16-character time at, 0.64em a character:
              // min(its 1rem or 1em, the inline size of its container / 10.24), so a smaller cap at 375 or 390px fails.
              const readings = await section.locator(index ? 'li p' : 'dd').evaluateAll((values, history) => values.map((value) => {
                let cell = value.parentElement;
                while (cell && !/size/.test(getComputedStyle(cell).containerType)) cell = cell.parentElement;
                const box = cell && getComputedStyle(cell);
                const inline = cell ? cell.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight) : innerWidth;
                const cap = parseFloat(getComputedStyle(history ? value.parentElement : document.documentElement).fontSize);
                return {size: parseFloat(getComputedStyle(value).fontSize), holds: Math.min(cap, inline / (16 * 0.64)), text: value.textContent.trim().slice(0, 24)};
              }), index === 1);
              const sizes = readings.map(({size}) => size);
              const name = index ? 'history line' : 'receipt value';
              if (!sizes.length) { problems.push(`${atCase(viewport, rootFontSize)}: ${panel} shows no ${name} to measure`); continue; }
              for (const {size, holds, text} of readings) {
                if (size < holds - 0.1) problems.push(`${atCase(viewport, rootFontSize)}: the ${name} "${text}" reads ${size}px, under the ${holds.toFixed(2)}px its cell holds a 16-character time at`);
              }
              (receipts[name] ??= {})[rootFontSize] = Math.min(...sizes);
            }
          }, {rootFontSize, engine: engineFor(engineName)});
        }
        for (const [name, {'16px': normal, '32px': large}] of Object.entries(receipts)) {
          report.push(`${atCase(viewport, '16px')} and 32px: ${name} ${normal} and ${large}px`);
          if (!(large >= normal - 0.05)) problems.push(`${at}: the ${name} reads ${large}px with 200% text, under its ${normal}px with default text`);
          if (!(large >= S1_RECEIPT_FLOOR_PX - 0.05)) problems.push(`${at}: the ${name} reads ${large}px, under ${S1_RECEIPT_FLOOR_PX}px`);
        }
      }
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// 0.6.4 S2 (617-A4; #617 R5-N2, R5-N1, 0.6.3 release F3). In landscape only 300 to 320 px tall (740x300, 800x300,
// 667x320) the facilitator's wait notice was lifted over the header's session rows and covered the session code and
// Settings, and a keyboard focus on Settings sat under it. On 320 to 390 px phones with 200% text the notice started
// under the header: a member's at 477 against a header ending at 675. For the facilitator and for a member, live and
// not live, in both engines, at those landscapes with default text and on those phones with 200% text, the notice's
// shown part covers neither the session code (its label or value) nor Settings, Settings focused from the keyboard is
// not under it, and on the phones it starts below the header, or, where the facilitator's header is taller than the
// screen, below the header's session rows where its status starts. Its wait line stays in view at rest.
const S2_CASES = [[{width: 740, height: 300}, '16px'], [{width: 800, height: 300}, '16px'], [{width: 667, height: 320}, '16px'],
  [NARROW_PHONE, '32px'], [{width: 375, height: 812}, '32px'], [PHONE, '32px']];
const S2_WHO = [['facilitator', GM_DRADIS_SCENE], ['member', NOTICE_SCENE]];
async function sessionRowProblems(page, phone) {
  const problems = [];
  const shown = () => page.evaluate(() => {
    const notice = document.querySelector('.cic-notice-region aside.cic-notice')?.getBoundingClientRect();
    const region = document.querySelector('.cic-notice-region')?.getBoundingClientRect();
    if (!notice || !region) return null;
    return {left: notice.left, right: notice.right, top: Math.max(notice.top, region.top), bottom: Math.min(notice.bottom, region.bottom)};
  });
  const under = (box, part) => part && part.width > 0 && part.left < box.right && part.right > box.left && part.top < box.bottom && part.bottom > box.top;
  const rect = (selector) => page.evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!element || !element.getClientRects().length) return null;
    const box = element.getBoundingClientRect();
    return {left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width};
  }, selector);
  const box = await shown();
  if (!box) return ['the notice is not shown'];
  for (const [name, selector] of [['the session code label', '.session-badge__label'], ['the session code', '.session-badge__code'], ['Settings', '.settings-button']]) {
    const part = await rect(selector);
    // The label is visually hidden on phones (it is the badge's accessible name there); a hidden part cannot be covered.
    if (part && part.width > 1 && under(box, part)) problems.push(`the notice (y ${Math.round(box.top)}-${Math.round(box.bottom)}) covers ${name} at y ${Math.round(part.top)}-${Math.round(part.bottom)}`);
  }
  if (phone) {
    const place = await page.evaluate(() => {
      const header = document.querySelector('header.app-header').getBoundingClientRect();
      const status = document.querySelector('.primary-status')?.getBoundingClientRect();
      return {header: header.bottom, status: status?.top ?? null, height: innerHeight};
    });
    const floor = place.header > place.height && place.status !== null ? place.status : place.header;
    const what = floor === place.header ? 'the header, which ends' : 'the session rows, which end where the status starts';
    if (box.top < floor - 1) problems.push(`the notice starts at ${Math.round(box.top)}, under ${what} at ${Math.round(floor)}`);
  }
  // WCAG 2.4.11: Settings focused from the keyboard is not under the notice. Focus scrolls it into view, as a Tab press
  // does, with the keyboard's focus ring (the control a Tab press comes from differs by engine and screen).
  await page.evaluate(() => document.querySelector('.settings-button').focus({focusVisible: true}));
  await settle(page);
  const focused = await page.evaluate(() => document.activeElement?.classList.contains('settings-button'));
  if (!focused) problems.push('Settings does not take focus');
  else {
    const after = await shown();
    const settings = await rect('.settings-button');
    if (after && under(after, settings)) problems.push(`Settings, focused from the keyboard at y ${Math.round(settings.top)}-${Math.round(settings.bottom)}, is under the notice (y ${Math.round(after.top)}-${Math.round(after.bottom)})`);
  }
  return problems;
}
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at 300 to 320 px tall landscapes and on phones with 200% text, the wait notice keeps off the session code and Settings, and below the header on phones (#617, #692)`,
    async () => {
      const problems = [];
      const report = [];
      await withDevApp(async (appUrl) => {
        for (const [who, scene] of S2_WHO) {
          for (const [live, waitLine] of [[true, 'no reload is needed'], [false, '^Reconnecting in about']]) {
            for (const [viewport, rootFontSize] of S2_CASES) {
              const at = `${who} ${live ? 'live' : 'not live'} ${atCase(viewport, rootFontSize)}`;
              await withDevAppPage(appUrl, scene, viewport, async (page) => {
                if (who === 'facilitator') await page.locator('.primary-status').waitFor({state: 'visible', timeout: 20_000});
                await showResumeWaitNotice(page, live);
                await page.screenshot({path: shot0603(`s2-wait-notice-${who}-${live ? 'live' : 'not-live'}`, engineName, viewport, rootFontSize)});
                const facts = await noticeFacts(page, waitLine);
                if (!facts.line) { problems.push(`${at}: the notice shows no wait line matching /${waitLine}/`); return; }
                if (!facts.shown) problems.push(`${at}: the wait line lies at y ${facts.lineTop}-${facts.lineBottom}, outside its region (y ${facts.regionTop}-${facts.regionBottom}) at rest`);
                report.push(`${at}: region ${facts.regionTop}-${facts.regionBottom} ${facts.clientHeight}/${facts.scrollHeight}px`);
                problems.push(...(await sessionRowProblems(page, viewport.width < 480)).map((problem) => `${at}: ${problem}`));
              }, {rootFontSize, engine: engineFor(engineName)});
            }
          }
        }
      });
      console.log(report.join('\n'));
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}

// 0.6.3 lane 691-681 follow-up 5: three labels read under the console's 0.75rem label floor (docs/AESTHETICS.md, System
// reference readability) at default text: a shuttle console's section eyebrows (BLACKSMITH // ENGINEER) at 8.96px, the
// Macaw's dismantling request button at 11.52px and the facilitator replacement panel's eyebrow at 10.88px. Each reads
// at least 12px at default text on a wide desktop, in short landscape and on a 320 px phone, in both engines.
const BLACKSMITH_DOCKED = {name: 'blacksmith-docked', route: '/shuttles/blacksmith', ready: '.console-workspace',
  state: preparedSession('icebreaker-engineer', {
    shuttleControl: {blacksmith: {shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: UID, holderUid: UID, revision: 1}},
    shuttleDockings: [{shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: STAMP}]})};
const LABEL_FLOOR_PX = 12;
const SMALL_LABELS = [[BLACKSMITH_DOCKED, '.shuttle-console__workspace .console-workspace__eyebrow', 'shuttle eyebrow'],
  [MACAW_DOCKED, '.permissioned-dismantling .cic-action-button', 'dismantling request'],
  [GM_CONSOLE, `${GM_REPLACEMENT} .eyebrow`, 'replacement eyebrow']];
for (const engineName of ['chromium', 'webkit']) {
  engineTest(engineName, `in ${engineName} at default text, the shuttle eyebrows, the Macaw dismantling request and the replacement panel eyebrow read at least 0.75rem (#617)`,
    async () => {
      const problems = [];
      for (const [scene, selector, name] of SMALL_LABELS) {
        for (const viewport of [DESKTOP, SHORT_LANDSCAPE, NARROW_PHONE]) {
          const at = `${name} ${atCase(viewport, '16px')}`;
          await withConsolePage(scene, viewport, async (page) => {
            await settle(page);
            const sizes = await page.locator(selector).evaluateAll((labels) => labels
              .map((label) => ({text: label.textContent.trim().slice(0, 32), size: parseFloat(getComputedStyle(label).fontSize)})));
            if (!sizes.length) problems.push(`${at}: no ${selector} to measure`);
            for (const {text, size} of sizes) if (size < LABEL_FLOOR_PX - 0.05) problems.push(`${at}: "${text}" reads ${size}px, under ${LABEL_FLOOR_PX}px`);
          }, {rootFontSize: '16px', engine: engineFor(engineName)});
        }
      }
      assert.deepEqual(problems, [], problems.join('\n'));
    });
}
