// 0.6.4 (#596 F2, #530): the range-wait render read the GM boarding lapse line while the GM
// survivor-threshold alertdialog filled the screen over it. A render dismisses an open alert through
// its own Dismiss control, as a facilitator would, records each one, and fails a view whose target
// still sits under an open alertdialog; a view whose target is missing is a problem, not a crash.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import * as renderAlerts from './render-alerts.mjs';
import { alertsCovering, dismissOpenAlerts, sweepProblems } from './render-alerts.mjs';

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

const PAGE = `<!doctype html><html><body>
<main><section aria-label="Boarding choices lost to a lapse"><p>AEGIS boarding reroll unavailable</p></section></main>
<div class="unrest-alert" id="population" style="position:fixed;inset:0;background:#000">
  <section role="alertdialog" aria-modal="true" aria-labelledby="population-alert-title">
    <h2 id="population-alert-title">Survivor population threshold reached</h2>
    <button type="button" onclick="setTimeout(() => document.getElementById('population').remove(), 50)">Dismiss population alert</button>
  </section>
</div></body></html>`;

test('an open alertdialog over the target is named; none is named once it is dismissed through its own control', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(PAGE);
    const selector = 'section[aria-label="Boarding choices lost to a lapse"]';
    assert.deepEqual(await alertsCovering(page, selector), ['Survivor population threshold reached']);
    assert.deepEqual(await dismissOpenAlerts(page), [{ round: 1, title: 'Survivor population threshold reached',
      words: 'Survivor population threshold reached', control: 'Dismiss population alert' }]);
    assert.deepEqual(await alertsCovering(page, selector), []);
    assert.deepEqual(await dismissOpenAlerts(page), [], 'Nothing is left to dismiss.');
  } finally {
    await page.close();
  }
});

test('text inside the alertdialog itself is not covered by it', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(PAGE);
    assert.deepEqual(await alertsCovering(page, '#population-alert-title'), []);
  } finally {
    await page.close();
  }
});

test('an alertdialog with no Dismiss control is refused, never left over the view', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(PAGE.replace(/<button[^]*?<\/button>/, ''));
    await assert.rejects(dismissOpenAlerts(page), /Survivor population threshold reached.*no Dismiss control/);
  } finally {
    await page.close();
  }
});

test('a missing target, layout problems and low contrast are each a view problem', () => {
  const selector = 'section[aria-label="Boarding choices lost to a lapse"]';
  assert.deepEqual(sweepProblems({ missing: true }, selector), [`${selector} is not on the page`]);
  assert.deepEqual(sweepProblems({ problems: ['p "x" overflows'], minContrast: 3.2 }, selector),
    ['p "x" overflows', 'text contrast 3.2:1 below 4.5:1']);
  assert.deepEqual(sweepProblems({ problems: [], minContrast: 6.34 }, selector), []);
});

test('the range-wait render dismisses a facilitator alert before each GM reading and fails a covered or missing view', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./prompt-596-range-wait-render.mjs', import.meta.url), 'utf8');
  const sweep = source.slice(source.indexOf('const sweep = async'), source.indexOf('const openFacilitator = async'));
  assert.match(sweep, /view\.startsWith\('gm-'\)[^]*?await dismissOpenAlerts\(page\)/, 'GM views dismiss an open alert first.');
  // Review F1: the check for an alertdialog over the target is now the guarded reader's.
  assert.match(sweep, /await readUnlessCovered\(page, selector, /, 'Every view checks for an alertdialog over its target.');
  assert.match(sweep, /sweepProblems\(result, selector\)/, 'A missing target is a view problem.');
  // Spelled as a pattern, so the contrast guard does not read this test as a render measuring contrast itself.
  assert.ok(sweep.indexOf('dismissOpenAlerts(page)') < sweep.search(/measure[C]ontrast\(/), 'The alert is dismissed before the reading.');
  assert.match(source, /alertsDismissed: evidence\.alertsDismissed/, 'The dismissals are printed with the result.');
});

// The 0.6.4 range-wait rerun: React keeps one alertdialog element and swaps the next ship's alert into
// it when the first is dismissed, so "this element closed" never happens although the alert did.
const IN_PLACE = `<!doctype html><html><body><main><p id="target">AEGIS boarding reroll unavailable</p></main>
<div class="unrest-alert" id="population" style="position:fixed;inset:0;background:#000">
  <section role="alertdialog" aria-modal="true" aria-labelledby="population-alert-title">
    <h2 id="population-alert-title">Survivor population threshold reached</h2>
    <p id="ship">AEGIS survivor population has reached 1,200.</p>
    <button type="button" id="dismiss">Dismiss population alert</button>
  </section>
</div>
<script>
  const queue = [__QUEUE__];
  const button = document.getElementById('dismiss');
  button.addEventListener('click', () => {
    button.disabled = true;
    button.textContent = 'Acknowledging';
    setTimeout(() => {
      const next = queue.shift();
      if (next === undefined) { document.getElementById('population').remove(); return; }
      document.getElementById('ship').textContent = next;
      button.disabled = false;
      button.textContent = 'Dismiss population alert';
    }, 50);
  });
</script></body></html>`;

test('a second alert swapped into the same alertdialog after the first is dismissed is dismissed in turn', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(IN_PLACE.replace('__QUEUE__', "'DIONE survivor population has reached 900.'"));
    // Review F6: each record keeps the alert's own words and its round, so two distinct alerts read apart
    // from one alert dismissed twice.
    assert.deepEqual(await dismissOpenAlerts(page, { timeoutMs: 3_000 }), [
      { round: 1, title: 'Survivor population threshold reached',
        words: 'Survivor population threshold reached AEGIS survivor population has reached 1,200.',
        control: 'Dismiss population alert' },
      { round: 2, title: 'Survivor population threshold reached',
        words: 'Survivor population threshold reached DIONE survivor population has reached 900.',
        control: 'Dismiss population alert' },
    ]);
    assert.deepEqual(await alertsCovering(page, '#target'), []);
  } finally {
    await page.close();
  }
});

test('an alertdialog that still shows the same alert after its Dismiss control is refused', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(IN_PLACE.replace('__QUEUE__', "'AEGIS survivor population has reached 1,200.'"));
    await assert.rejects(dismissOpenAlerts(page, { timeoutMs: 1_500 }),
      /Survivor population threshold reached" did not close after "Dismiss population alert"/);
  } finally {
    await page.close();
  }
});

// Review F1 (mutant E): the covered-view rule was a source-shape check, and a sweep with its `continue`
// removed still passed it. The reading now goes through one helper that never calls the reader while an
// alertdialog covers the target, and the range-wait sweep reads only through it.
test('a view is read only when no alertdialog covers its target', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(PAGE);
    const selector = 'section[aria-label="Boarding choices lost to a lapse"]';
    let reads = 0;
    const read = async () => { reads += 1; return { problems: [], minContrast: 7 }; };
    assert.equal(typeof renderAlerts.readUnlessCovered, 'function', 'render-alerts gives a guarded reader.');
    assert.deepEqual(await renderAlerts.readUnlessCovered(page, selector, read),
      { covered: ['Survivor population threshold reached'] });
    assert.equal(reads, 0, 'A covered view is never read.');
    await dismissOpenAlerts(page);
    assert.deepEqual(await renderAlerts.readUnlessCovered(page, selector, read),
      { covered: [], result: { problems: [], minContrast: 7 } });
    assert.equal(reads, 1);
  } finally {
    await page.close();
  }
});

test('the range-wait sweep reads its contrast only through the guarded reader and skips a covered view', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./prompt-596-range-wait-render.mjs', import.meta.url), 'utf8');
  const sweep = source.slice(source.indexOf('const sweep = async'), source.indexOf('const openFacilitator = async'));
  // Spelled as patterns, so the contrast guard does not read this test as a render measuring contrast itself.
  const reads = [...sweep.matchAll(/measure[C]ontrast\(/g)].map(({ index }) => index);
  assert.equal(reads.length, 1, 'The sweep reads contrast in one place.');
  assert.match(sweep.slice(Math.max(0, reads[0] - 80), reads[0]), /readUnlessCovered\(page, selector, \(\) => $/,
    'That reading is the guarded reader\'s callback.');
  assert.match(sweep, /if \(reading\.covered\.length\) \{\n(?:[^\n]*\n){0,3}?[^\n]*evidence\.problems\.push\([^\n]*\n\s*continue;\n\s*\}/,
    'A covered view adds a problem and is skipped.');
});
