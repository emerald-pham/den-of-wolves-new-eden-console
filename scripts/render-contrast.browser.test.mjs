// The shared contrast sampler in a real engine (#686 review N10). Each case is a small page set
// with setContent, so it needs no app build or server: the sampler walks the text's background
// layers, and measureContrast reads the ground from screenshot pixels where the walk cannot.
// Run with `node --test scripts/render-contrast.browser.test.mjs`.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { measureContrast } from './render-contrast.mjs';

let browser;
let page;

before(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 480, height: 360 } });
});

after(async () => {
  await browser?.close();
});

const BASE = '<style>body { margin: 0; background: #fff; font: 20px/1.5 monospace; } p { margin: 0; padding: 8px; }</style>';

/** The lowest contrast of #t on a page made of `html`. */
async function measure(html) {
  await page.setContent(`${BASE}${html}`);
  return measureContrast(page, () => page.evaluate(() => ({
    contrastSamples: [...document.querySelectorAll('[data-text]')].map((element) => globalThis.renderContrastSample(element)),
  })));
}

test('reads a plain stack of background colours from the layers', async () => {
  const result = await measure('<div style="background: #fff"><p data-text style="color: #777">Plain ground</p></div>');
  assert.equal(result.minContrast, 4.48);
  assert.equal(result.minContrastSample.method, 'layers');
});

test('reads a ground under a background image from pixels', async () => {
  // A solid gradient of #777 over white: black text on #777 is 4.69:1, not the 21:1 the white colour gives.
  const result = await measure('<div style="background: linear-gradient(#777, #777), #fff">' +
    '<p data-text style="color: #000">Over an image</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.deepEqual(result.minContrastSample.ground, { r: 119, g: 119, b: 119, alpha: 1 });
  assert.equal(result.minContrast, 4.69);
  assert.match(result.minContrastSample.unreadable.join('; '), /background image/);
});

test('reads a ground under a painted pseudo-element from pixels', async () => {
  // 50% black is stored as alpha 128/255, so over white it paints 127,127,127: 5.24:1 for black text.
  const result = await measure('<style>.veil { position: relative; } .veil::before { content: ""; position: absolute; ' +
    'inset: 0; background: rgba(0, 0, 0, 0.5); pointer-events: none; }</style>' +
    '<div class="veil"><p data-text style="color: #000">Under a veil</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.deepEqual(result.minContrastSample.ground, { r: 127, g: 127, b: 127, alpha: 1 });
  assert.equal(result.minContrast, 5.24);
  assert.match(result.minContrastSample.unreadable.join('; '), /::before paints a background/);
});

test('reads a ground under a painted element that is not an ancestor from pixels', async () => {
  const result = await measure('<div style="position: relative"><div class="slab" style="position: absolute; inset: 0; ' +
    'background: #777"></div><p data-text style="position: relative; color: #000">Beside a slab</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.equal(result.minContrast, 4.69);
  assert.match(result.minContrastSample.unreadable.join('; '), /div\.slab paints over/);
});

test('takes the lowest of several samples, whichever way each was read', async () => {
  const result = await measure('<p data-text style="color: #000">Plain</p>' +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Image</p></div>');
  assert.equal(result.minContrast, 4.69);
});

test('refuses opacity on an ancestor, which fades the text as well as its ground', async () => {
  await assert.rejects(measure('<div style="opacity: 0.6"><p data-text style="color: #000">Faded</p></div>'),
    /ground unreadable: div has opacity 0\.6/i);
});

test('refuses a view that measured no text', async () => {
  await assert.rejects(measure('<div>No text is marked here.</div>'), /no text measured/i);
});

test('scrolls text into view to read its pixels, then puts the page back as it was', async () => {
  const result = await measure('<div style="height: 1200px"></div><div style="background: linear-gradient(#777, #777)">' +
    '<p data-text style="color: #000">Far below</p></div><div style="height: 1200px"></div>');
  assert.equal(result.minContrast, 4.69);
  const after = await page.evaluate(() => ({ scrollY, color: getComputedStyle(document.querySelector('[data-text]')).color,
    hidden: document.querySelectorAll('style[data-render-contrast]').length }));
  assert.deepEqual(after, { scrollY: 0, color: 'rgb(0, 0, 0)', hidden: 0 });
});

test('refuses a ground painted from the text colour, which hiding the glyphs would erase from the pixels (B1)', async () => {
  // The tint is 40% of the text colour, 140 over 20: the ground paints 68,68,68 and the text reads
  // 2.9:1. Hiding the glyphs with color: transparent also clears the tint, so the pixels would show
  // 20,20,20 and pass at 5.48:1. The image on the outer layer sends the sample to pixels.
  await assert.rejects(measure('<div style="background: linear-gradient(rgba(0, 0, 0, 0.01), rgba(0, 0, 0, 0.01)), rgb(20, 20, 20)">' +
    '<div class="tint" style="color: rgb(140, 140, 140); background-color: color-mix(in srgb, currentColor 40%, transparent)">' +
    '<p data-text>Tinted with its own colour</p></div></div>'),
  /ground unreadable: div\.tint paints its background from the text colour/i);
});
