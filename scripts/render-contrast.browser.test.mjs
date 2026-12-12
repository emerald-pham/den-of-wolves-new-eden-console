// The shared contrast sampler in a real engine (#686 review N10). Each case is a small page set
// with setContent, so it needs no app build or server: the sampler walks the text's background
// layers, and measureContrast reads the ground from screenshot pixels where the walk cannot.
// Run with `node --test scripts/render-contrast.browser.test.mjs`.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { CONTRAST_SAMPLER_SOURCE, measureContrast, paintedAbove } from './render-contrast.mjs';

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

// 0.6.3: the glyphs are hidden through their fill colour alone, so a ground painted from the text
// colour stays in the pixels and is read; the B1 and S2 to S8 pages that the round-3 snapshot had to
// refuse are now read at the ratio their worked figures give. The paint snapshot still refuses any
// ground paint that changes when the glyphs are hidden.
test('reads a ground painted from the text colour from pixels, since hiding the glyphs keeps it (B1)', async () => {
  // The tint is 40% of the text colour, 140 over 20: the ground paints 68,68,68 and the text reads
  // 2.9:1. Hiding the glyphs with color: transparent cleared the tint, so the pixels showed 20,20,20
  // and passed at 5.48:1. The image on the outer layer sends the sample to pixels.
  const result = await measure('<div style="background: linear-gradient(rgba(0, 0, 0, 0.01), rgba(0, 0, 0, 0.01)), rgb(20, 20, 20)">' +
    '<div class="tint" style="color: rgb(140, 140, 140); background-color: color-mix(in srgb, currentColor 40%, transparent)">' +
    '<p data-text>Tinted with its own colour</p></div></div>');
  assert.ok(result.minContrast >= 2.8 && result.minContrast <= 3, `read ${result.minContrast}`);
});

// Round 5 (P-rect): the text's own line boxes are its rectangles, never the boxes of other
// elements inside it, whose paint is not the ground behind the text.
test('reads a label\'s text on its panel, not on the checkbox or field inside it (P-rect)', async () => {
  // Text 228,236,238 on a 20,20,20 panel under a 1% image (so it goes to pixels) is 15.5:1. The
  // browser's checked checkbox and field paint far lighter; read as ground they gave 1.45 and 3.08.
  const result = await measure('<style>:root { color-scheme: dark; }</style>' +
    '<div style="background: linear-gradient(rgba(0, 0, 0, 0.01), rgba(0, 0, 0, 0.01)), rgb(20, 20, 20)">' +
    '<label data-text style="display: block; padding: 8px; color: rgb(228, 236, 238)"><input type="checkbox" checked> Confirm ' +
    '<input type="number" value="3" style="width: 4em"> parties</label></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.deepEqual(result.minContrastSample.ground, { r: 20, g: 20, b: 20, alpha: 1 });
  assert.ok(result.minContrast > 15, `read ${result.minContrast}`);
});

test('reads a block\'s text on its panel, not on the border of a heading inside it (P-rect)', async () => {
  const result = await measure('<div style="background: linear-gradient(rgba(0, 0, 0, 0.01), rgba(0, 0, 0, 0.01)), rgb(20, 20, 20)">' +
    '<div data-text style="padding: 8px; color: rgb(228, 236, 238)"><h3 style="margin: 0; padding-left: 8px; ' +
    'border-left: 2px solid rgb(70, 200, 222); color: rgb(228, 236, 238)">Long range</h3>Committed</div></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.deepEqual(result.minContrastSample.ground, { r: 20, g: 20, b: 20, alpha: 1 });
});

test('still fails a label whose text sits on a low-contrast ground beside its checkbox (P-rect)', async () => {
  const result = await measure('<style>:root { color-scheme: dark; }</style>' +
    '<div style="background: linear-gradient(rgba(0, 0, 0, 0.01), rgba(0, 0, 0, 0.01)), rgb(100, 100, 100)">' +
    '<label data-text style="display: block; padding: 8px; color: rgb(150, 150, 150)"><input type="checkbox" checked> Low</label></div>');
  // The 1% black image over 100,100,100 paints 99,99,99.
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.deepEqual(result.minContrastSample.ground, { r: 99, g: 99, b: 99, alpha: 1 });
  assert.ok(result.minContrast < 4.5, `read ${result.minContrast}`);
});

// Round 5 (R-scroll): text taller than the scrolling panel that holds it is read line by line,
// with the panel scrolled to each line, and every scroll position is put back.
test('reads text taller than its scrolling panel by scrolling the panel to each line (R-scroll)', async () => {
  const lines = Array.from({ length: 12 }, (_, line) => `Line ${line + 1} of the history`).join('<br>');
  const result = await measure('<div class="panel" style="height: 90px; overflow: auto; ' +
    'background: linear-gradient(#777, #777), #fff"><p data-text style="color: #000">' + lines + '</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.equal(result.minContrast, 4.69);
  const after = await page.evaluate(() => ({ scrollY, panel: document.querySelector('.panel').scrollTop,
    hidden: document.querySelectorAll('style[data-render-contrast]').length }));
  assert.deepEqual(after, { scrollY: 0, panel: 0, hidden: 0 });
});

test('still refuses text an overflow: clip box cuts off where no scroll can reach it', async () => {
  // Text below a clip that does not scroll is not painted: it is skipped, and with nothing else to
  // read the view refuses rather than passes.
  await assert.rejects(measure('<div style="height: 0; overflow: clip; background: linear-gradient(#777, #777)">' +
    '<p data-text style="color: #000">Never painted</p></div>'), /ground unreadable: none of the text is painted on screen/i);
});

// 0.6.3 (#686 item 1, review N1, 530-flake N6, 0.6.2 release F1): text a player cannot see is not
// read. After the text is placed for its pixel reading it is hit-tested again, at points along each
// line, with every element's pointer-events turned on for the test, so a pass-through overlay counts.
// A painted element that is not an ancestor and sits above the text is refused and named; paint an
// ancestor's ::before or ::after lays over the glyphs is read through, from the glyphs' own pixels.
test('refuses text under a dark scrim that is not an ancestor, naming the scrim (P1)', async () => {
  // Rendered truth: glyphs 100,100,100 on 45,45,45, 2.33:1. The old reading took the scrim as ground: 8.23.
  await assert.rejects(measure('<div style="position: relative; background: rgb(90, 90, 90)">' +
    '<p data-text style="color: rgb(200, 200, 200)">Under a dark scrim</p>' +
    '<div class="scrim" style="position: absolute; inset: 0; background: rgba(0, 0, 0, 0.5)"></div></div>'),
  /ground unreadable: .*div\.scrim covers the text/i);
});

test('refuses text under a light scrim that is not an ancestor, naming it (P13)', async () => {
  await assert.rejects(measure('<div style="position: relative; background: rgb(20, 20, 20)">' +
    '<p data-text style="color: rgb(200, 200, 200)">Under a light scrim</p>' +
    '<div class="haze" style="position: absolute; inset: 0; background: rgba(255, 255, 255, 0.5)"></div></div>'),
  /ground unreadable: .*div\.haze covers the text/i);
});

test('refuses text under a full-screen interstitial with pointer-events: none, naming it (F1)', async () => {
  // The 0.6.2 Blacksmith render read amber text through the cycle transmission (.intrusion, which
  // has pointer-events: none), so the hit test saw through it and read 4.15:1 off the overlay.
  await assert.rejects(measure('<p data-text style="color: #000; background: #fff">Behind a transmission</p>' +
    '<div class="intrusion" style="position: fixed; inset: 0; background: rgba(4, 7, 10, 0.92); pointer-events: none"></div>'),
  /ground unreadable: .*div\.intrusion covers the text/i);
});

test('reads text a fixed header covers at rest once it is centred clear of the header', async () => {
  await page.setContent(`${BASE}<header style="position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #000"></header>` +
    '<div style="height: 400px"></div><div style="background: linear-gradient(#777, #777), #fff">' +
    '<p data-text style="color: #000">Under the header at rest</p></div><div style="height: 1200px"></div>');
  await page.evaluate(() => window.scrollTo(0, 400));
  const result = await measureContrast(page, () => page.evaluate(() => ({
    contrastSamples: [...document.querySelectorAll('[data-text]')].map((element) => globalThis.renderContrastSample(element)),
  })));
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.equal(result.minContrast, 4.69);
});

test('reads light text under an ancestor\'s dark ::after through the paint, from its glyphs (P2)', async () => {
  // Rendered truth: glyphs 100,100,100 on 45,45,45, 2.33:1. The old reading took only the darkened
  // ground and passed 8.23:1, as if the veil left the text as bright as before.
  const result = await measure('<style>.veil { position: relative; background: rgb(90, 90, 90); } .veil::after { content: ""; ' +
    'position: absolute; inset: 0; background: rgba(0, 0, 0, 0.5); pointer-events: none; }</style>' +
    '<div class="veil"><p data-text style="color: rgb(200, 200, 200)">Under a dark veil</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 2.5 && result.minContrast > 2.2, `read ${result.minContrast}`);
  assert.match(result.minContrastSample.unreadable.join('; '), /paint above the text: div\.veil::after/);
});

test('reads text inside a frame whose ::before brackets sit at its corners, away from the glyphs', async () => {
  // A .cic-frame replica: the amber brackets paint above the text, but only at the corners.
  const result = await measure('<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>' +
    '<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">Muted line in the frame</p></section>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
  assert.doesNotMatch(result.minContrastSample.unreadable.join('; '), /paint above the text/);
});

// 0.6.3 (#686 item 2, review N2): ground paint the background-colour walk does not see goes to the
// pixel reading, so each of these planted grounds fails at its rendered ratio, not the walk's.
test('reads an inset box-shadow glow on the ground from pixels (P4)', async () => {
  // Rendered truth: 150,150,150 on 114,114,114 (40% white over 20,20,20), 1.63:1; the walk read 6.23.
  const result = await measure('<div style="background: rgb(20, 20, 20); box-shadow: inset 0 0 0 200px rgba(255, 255, 255, 0.4)">' +
    '<p data-text style="color: rgb(150, 150, 150)">Inside an inset glow</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 1.8, `read ${result.minContrast}`);
  assert.match(result.minContrastSample.unreadable.join('; '), /div has an inset box-shadow/);
});

test('reads an svg drawing under the text from pixels (P5)', async () => {
  // Rendered truth: 255,255,255 on 200,200,200, 1.67:1; the walk read 18.42 off the dark panel.
  const result = await measure('<div style="position: relative; background: rgb(20, 20, 20)">' +
    '<svg style="position: absolute; inset: 0; width: 100%; height: 100%"><rect width="100%" height="100%" fill="rgb(200, 200, 200)"/></svg>' +
    '<p data-text style="position: relative; color: rgb(255, 255, 255)">Over a picture</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 1.8, `read ${result.minContrast}`);
});

test('reads a pointer-events: none slab under the text from pixels (P6)', async () => {
  const result = await measure('<div style="position: relative; background: rgb(20, 20, 20)"><div class="ghost" style="position: absolute; ' +
    'inset: 0; background: rgb(200, 200, 200); pointer-events: none"></div>' +
    '<p data-text style="position: relative; color: rgb(255, 255, 255)">Over a ghost slab</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 1.8, `read ${result.minContrast}`);
});

test('reads a slab under only the start of a long line from pixels (P10)', async () => {
  // Rendered truth: black on 60,60,60 at the start of the line, 1.9:1; the centre hit test read 21.
  const result = await measure('<div style="position: relative; background: rgb(255, 255, 255)"><div class="patch" style="position: absolute; ' +
    'left: 0; top: 0; width: 60px; height: 100%; background: rgb(60, 60, 60)"></div>' +
    '<p data-text style="position: relative; color: rgb(0, 0, 0)">A long line that runs on and on</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 2, `read ${result.minContrast}`);
});

test('reads a ground changed by a backdrop-filter on an ancestor from pixels', async () => {
  // invert(1) turns the white page behind the transparent ancestor black, so black text reads 1:1, not 21:1.
  const result = await measure('<div style="backdrop-filter: invert(1)"><p data-text style="color: #000">Over an inverted backdrop</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 1.5, `read ${result.minContrast}`);
  assert.match(result.minContrastSample.unreadable.join('; '), /div has a backdrop-filter/);
});

test('reads a ground cut by a clip-path on an ancestor from pixels', async () => {
  // The dark panel is clipped to its left half: text on its right half sits on the white page.
  const result = await measure('<div style="background: rgb(20, 20, 20); clip-path: inset(0 0 0 0)"><div style="background: #fff">' +
    '<div style="background: rgb(20, 20, 20); clip-path: polygon(0 0, 50% 0, 50% 100%, 0 100%)"><p data-text style="color: rgb(230, 230, 230)">' +
    'Light text running past the clip</p></div></div></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 1.5, `read ${result.minContrast}`);
  assert.match(result.minContrastSample.unreadable.join('; '), /has a clip-path/);
});

test('refuses a mask on an ancestor, which fades the text as well as its ground', async () => {
  await assert.rejects(measure('<div style="background: #fff; mask-image: linear-gradient(90deg, #000, transparent)">' +
    '<p data-text style="color: #000">Fading out</p></div>'), /ground unreadable: div has a mask/i);
});

// 0.6.3 (#686 item 3, round 3 B1-a and B1-b): the paint snapshot that guards the pixel reading
// covers borders, outlines, SVG fills and strokes, and ::first-line and ::first-letter (since the
// glyphs are hidden through their fill colour alone, a ground drawn from the text colour is read,
// whatever draws it); and it no longer refuses a select's own
// arrow, a transition caught mid-way, or an ancestor's colourless outer glow, none of which is
// ground under the text. Each page goes to pixels through a 1% image on its outer panel.
const OUTER = 'background: linear-gradient(rgba(0, 0, 0, 0.01), rgba(0, 0, 0, 0.01)), rgb(20, 20, 20)';
const TINT = 'color-mix(in srgb, currentColor 40%, transparent)';

test('reads an ancestor ::before drawn as a border from the text colour under the text (S2)', async () => {
  // The 40 px border is the text colour itself, 140 on 140, wherever it lies under the text: 1:1.
  const result = await measure('<style>.tri { position: relative; color: rgb(140, 140, 140); } .tri::before { content: ""; ' +
    'position: absolute; inset: 0; z-index: 0; border: 40px solid; border-color: currentColor; box-sizing: border-box; } ' +
    `.tri p { position: relative; z-index: 1; }</style><div style="${OUTER}"><div class="tri"><p data-text>Over a border</p></div></div>`);
  assert.ok(result.minContrast < 1.1, `read ${result.minContrast}`);
});

test('reads a pass-through sibling tinted from its own text colour under the text (S3)', async () => {
  const result = await measure(`<div style="${OUTER}; position: relative"><div class="ghost" style="position: absolute; inset: 0; ` +
    `pointer-events: none; color: rgb(140, 140, 140); background-color: ${TINT}"></div>` +
    '<p data-text style="position: relative; color: rgb(140, 140, 140)">Over a ghost tint</p></div>');
  assert.ok(result.minContrast >= 2.8 && result.minContrast <= 3, `read ${result.minContrast}`);
});

test('reads a sibling svg filled from the text colour under the text (S4)', async () => {
  const result = await measure(`<div style="${OUTER}; position: relative"><svg style="position: absolute; inset: 0; width: 100%; ` +
    'height: 100%; color: rgb(140, 140, 140)"><rect class="wash" width="100%" height="100%" fill="currentColor" fill-opacity="0.4"/></svg>' +
    '<p data-text style="position: relative; color: rgb(140, 140, 140)">Over a drawn tint</p></div>');
  assert.ok(result.minContrast >= 2.8 && result.minContrast <= 3, `read ${result.minContrast}`);
});

test('reads a ::first-line or ::first-letter ground drawn from the text colour (S5, S6)', async () => {
  const line = await measure(`<style>.first::first-line { background-color: ${TINT}; }</style><div style="${OUTER}">` +
    '<p data-text class="first" style="color: rgb(140, 140, 140)">First line tinted</p></div>');
  assert.ok(line.minContrast >= 2.8 && line.minContrast <= 3, `first line read ${line.minContrast}`);
  const letter = await measure(`<style>.initial::first-letter { background-color: ${TINT}; padding: 0 12px; }</style>` +
    `<div style="${OUTER}"><p data-text class="initial" style="color: rgb(140, 140, 140)">First letter tinted</p></div>`);
  assert.ok(letter.minContrast >= 2.8 && letter.minContrast <= 3, `first letter read ${letter.minContrast}`);
});

test('reads an ancestor outline drawn inward from the text colour under the text (S8)', async () => {
  // The 30 px band from each edge covers the whole 46 px box, so the ground is the tint, 2.9:1.
  const result = await measure(`<div style="${OUTER}"><div class="ring" style="color: rgb(140, 140, 140); outline: 30px solid ${TINT}; ` +
    'outline-offset: -30px"><p data-text>Inside an outline</p></div></div>');
  assert.ok(result.minContrast >= 2.8 && result.minContrast <= 3, `read ${result.minContrast}`);
});

test('reads an li holding a select whose arrow is drawn from its colour, without refusing it (F2)', async () => {
  // The app's select arrow (src/styles/cic.css) is a currentColor gradient on the select itself,
  // which lies beside the li's own text, not under it.
  const result = await measure('<style>select { appearance: none; padding-right: 1.1em; background-image: linear-gradient(45deg, ' +
    'transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%); background-position: right 0.65em center, ' +
    'right 0.35em center; background-size: 0.3em 0.3em; background-repeat: no-repeat; background-color: rgb(20, 20, 20); ' +
    `color: rgb(220, 220, 220); }</style><ul style="${OUTER}; margin: 0; list-style: none"><li data-text style="color: rgb(220, 220, 220)">` +
    'Range <select><option>Long</option></select></li></ul>');
  assert.ok(result.minContrast > 13, `read ${result.minContrast}`);
});

test('reads a ground whose tint is mid-transition once it settles, without refusing it (F3)', async () => {
  await page.setContent(`${BASE}<style>.fade { transition: background-color 4s linear; background-color: rgba(255, 255, 255, 0); } ` +
    `.fade.on { background-color: rgba(255, 255, 255, 0.3); }</style><div style="${OUTER}"><div class="fade">` +
    '<p data-text style="color: rgb(230, 230, 230)">Fading in</p></div></div>');
  await page.evaluate(() => document.querySelector('.fade').classList.add('on'));
  await page.waitForTimeout(500);
  const result = await measureContrast(page, () => page.evaluate(() => ({
    contrastSamples: [...document.querySelectorAll('[data-text]')].map((element) => globalThis.renderContrastSample(element)),
  })));
  // Settled: 30% white over 20,20,20 paints 90 or 91 grey; 230 on that is 5.5:1 (mid-way it reads higher).
  assert.ok(result.minContrast > 5.4 && result.minContrast < 5.6, `read ${result.minContrast}`);
});

test('reads text beside an ancestor\'s colourless outer glow, which lies outside the text, without refusing it (F4)', async () => {
  const result = await measure('<div style="margin: 20px; color: rgb(230, 230, 230); box-shadow: 0 0 12px; ' +
    `${OUTER}"><p data-text>Beside a glow</p></div>`);
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 14, `read ${result.minContrast}`);
});

test('reads text holding an svg icon stroked from its colour, which is foreground, without refusing it (F5)', async () => {
  const result = await measure(`<div style="${OUTER}"><p data-text style="color: rgb(230, 230, 230)">Fuel <svg width="20" height="20" ` +
    'viewBox="0 0 20 20"><path d="M2 2 L18 18" stroke="currentColor" stroke-width="3"/></svg></p></div>');
  assert.ok(result.minContrast > 14, `read ${result.minContrast}`);
});

// 0.6.3 (#686 items 4 and 5, round 5 P2 and P3, review N6): text in a control nested inside the
// sampled element gets a sample of its own; an element with only controls is read through them and
// one with nothing to read is refused for that; text an overflow: hidden box has scrolled out of
// reach is not scrolled back by the reader; and the result says how each sample was read.
test('reads the text of a button nested in the sampled element as its own sample (P2)', async () => {
  // The li reads 21:1; its button's text is 100,100,100 on 70,70,70, 1.61:1.
  const result = await measure('<ul style="margin: 0"><li data-text style="color: #000">Station ' +
    '<button style="color: rgb(100, 100, 100); background: rgb(70, 70, 70); border: 0">Engage</button></li></ul>');
  assert.ok(result.minContrast < 1.7, `read ${result.minContrast}`);
});

test('reads an li that holds only a button through the button, not refusing it for having no text (P3)', async () => {
  const result = await measure('<ul style="margin: 0"><li data-text><button style="color: #fff; background: #000; border: 0">' +
    'Only a button</button></li></ul>');
  assert.equal(result.minContrast, 21);
});

test('refuses an element with no text of its own and no control to read, saying so', async () => {
  await assert.rejects(measure('<div data-text class="empty" style="height: 20px; background: #777"></div>'),
    /ground unreadable: div\.empty has no text of its own to read/i);
});

test('refuses text an overflow: hidden box has run on past, which no player scroll reaches (Q1d)', async () => {
  await assert.rejects(measure('<div style="height: 40px; overflow: hidden; background: linear-gradient(#777, #777)">' +
    '<div style="height: 60px"></div><p data-text style="color: #000">Below the hidden fold</p></div>'),
  /ground unreadable: none of the text is painted on screen/i);
});

test('counts the samples a view read from layers and from pixels, with every reason for pixels (N6)', async () => {
  const result = await measure('<p data-text style="color: #000">Plain</p>' +
    '<div style="background: linear-gradient(#777, #777), #fff"><p data-text class="imaged" style="color: #000">Imaged</p></div>');
  assert.deepEqual(result.contrastMethods, { layers: 1, pixels: 1, pixelReasons: ['div has a background image'] });
});

// 0.6.3 (#686 item 1, the 0.6.2 release F1 follow-through): an overlay that has faded out (the cycle
// transmission ends at opacity 0 and may stay mounted) paints nothing, so it covers nothing; one
// still part-way through its fade does cover the text.
test('reads text under an interstitial that has faded to opacity 0, which covers nothing', async () => {
  await page.setContent(`${BASE}<style>@keyframes gone { from { opacity: 1; } to { opacity: 0; } }</style>` +
    '<p data-text style="color: #000; background: #fff">After the transmission</p>' +
    '<div class="intrusion" style="position: fixed; inset: 0; background: rgba(4, 7, 10, 0.92); pointer-events: none; ' +
    'animation: gone 50ms both"></div>');
  // The transmission has ended: its animation is finished and holds opacity 0.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  const result = await measureContrast(page, () => page.evaluate(() => ({
    contrastSamples: [...document.querySelectorAll('[data-text]')].map((element) => globalThis.renderContrastSample(element)),
  })));
  assert.equal(result.minContrast, 21);
});

test('refuses text under an interstitial still part-way through its fade, naming it', async () => {
  await assert.rejects(measure('<p data-text style="color: #000; background: #fff">During the transmission</p>' +
    '<div class="intrusion" style="position: fixed; inset: 0; background: rgba(4, 7, 10, 0.92); pointer-events: none; ' +
    'opacity: 0.5"></div>'), /ground unreadable: .*div\.intrusion covers the text/i);
});

// 0.6.3 (#530 item 10, 530-flake N5; 0.6.2 release F1): a render asks, in the same evaluate that
// samples its text, whether each element is on screen and clear, with the module's own hit test,
// so a pass-through overlay counts and the coverage and the samples come from one moment.
test('tells a render which text is on screen and which painted elements lie over it', async () => {
  await page.setContent(`${BASE}<p id="clear" style="color: #000">Clear</p><p id="under" style="color: #000">Under</p>` +
    '<div class="scrim" style="position: absolute; top: 40px; left: 0; right: 0; height: 40px; background: rgba(0, 0, 0, 0.5); ' +
    'pointer-events: none"></div><div class="ghost" style="position: fixed; inset: 0; background: #000; opacity: 0"></div>' +
    '<div style="height: 2000px"></div><p id="below" style="color: #000">Below the fold</p>');
  await page.evaluate(CONTRAST_SAMPLER_SOURCE);
  const found = await page.evaluate(() => Object.fromEntries(['clear', 'under', 'below'].map((id) =>
    [id, globalThis.renderContrastAbove(document.getElementById(id))])));
  assert.deepEqual([found.clear.onScreen, found.under.onScreen, found.below.onScreen], [true, true, false]);
  assert.deepEqual(paintedAbove(found.clear), []);
  assert.deepEqual(paintedAbove(found.under), ['div.scrim']);
});

// 0.6.3 (#686 item 1, found rerunning the #596 attack-stalls render): a pinned bar (the fleet
// ticker) covers some lines of a tall element wherever the element is centred, at 200% text in a
// short landscape view. A player scrolls each line clear of it, so the module reads each covered
// line once it is centred clear of the bar, and refuses only a line still covered when centred.
test('reads each line a pinned bar covers once that line is scrolled clear of it', async () => {
  const lines = Array.from({ length: 10 }, (_, at) => `Line ${at + 1} of the long notice`).join('<br>');
  const result = await measure('<div style="height: 400px"></div>' +
    `<p data-text style="color: #000; background: #fff">${lines}</p><div style="height: 400px"></div>` +
    '<aside class="ticker" style="position: fixed; left: 0; right: 0; bottom: 0; height: 120px; background: #000"></aside>');
  assert.equal(result.minContrast, 21);
});

test('refuses a line that a pinned bar still covers when the line is centred, naming the bar', async () => {
  await assert.rejects(measure('<div style="height: 400px"></div>' +
    '<p data-text style="color: #000; background: #fff">Under the bar</p><div style="height: 400px"></div>' +
    '<aside class="ticker" style="position: fixed; left: 0; right: 0; top: 120px; height: 120px; background: #000"></aside>'),
  /ground unreadable: .*aside\.ticker covers the text/i);
});

// The fleet ticker draws its border and window from its own text colour. Over the text it is not
// the text's ground: a covered line is read only once centred clear of it, so its paint is not
// checked as ground (found on the same #596 rerun).
test('does not count a pinned bar that paints from its own text colour as the ground of the lines it covers', async () => {
  const lines = Array.from({ length: 10 }, (_, at) => `Line ${at + 1} of the long notice`).join('<br>');
  // The notice starts at 250 px, so at rest the bar lies over its first lines.
  const result = await measure('<div style="height: 250px"></div>' +
    `<p data-text style="color: #000; background: #fff">${lines}</p><div style="height: 400px"></div>` +
    '<aside class="ticker" style="position: fixed; left: 0; right: 0; bottom: 0; height: 120px; color: #fc0; ' +
    'background: #000; border-top: 2px solid currentColor"><p class="ticker__message">PRESS // FLEET</p></aside>');
  assert.equal(result.minContrast, 21);
});

// The #596 attack-stalls render in WebKit: the range-wait notice sits over the DRADIS contact plot,
// whose svg and frames draw from their own text colour. Hiding the glyphs keeps that paint, so the
// notice is read over it, not refused.
test('reads text over a plot that draws from its own text colour, since hiding the glyphs keeps the plot', async () => {
  const result = await measure(`<div style="${OUTER}; position: relative"><div class="contact-plot" style="position: absolute; inset: 0; ` +
    'color: rgb(40, 120, 130); background: radial-gradient(circle, transparent 60%, currentColor 61%, transparent 63%)">' +
    '<svg class="leaders" style="position: absolute; inset: 0; width: 100%; height: 100%"><line x1="0" y1="0" x2="100%" y2="100%" ' +
    'stroke="currentColor"/></svg></div>' +
    '<p data-text style="position: relative; color: rgb(232, 137, 43)">Range waiting</p></div>');
  // The amber text over the plain dark ground reads 6.35:1, and over the plot's teal line 1.76:1. A
  // reading under 6 shows the plot's own paint was kept and read.
  assert.ok(result.minContrast >= 1.7 && result.minContrast < 6, `read ${result.minContrast}`);
});

// 0.6.3 run 4: the paint snapshot compared its before and after lists by position, so one node that
// stopped meeting the text shifted every later entry and named the whole DRADIS plot as painting
// from the text colour. It now compares each node with itself, by paint, and names only the node
// whose paint changes once the glyphs are hidden.
test('names the one node whose paint changes once the glyphs are hidden, not every node after it', async () => {
  await assert.rejects(measure('<style>head:has(style[data-render-contrast]) + body .ghost { background: rgb(20, 20, 60) !important; }</style>' +
    `<div style="${OUTER}; position: relative"><div class="ghost" style="position: absolute; inset: 0; background: rgb(60, 20, 20)"></div>` +
    '<div class="wash" style="position: absolute; inset: 0; background: rgba(0, 0, 40, 0.2)"></div>' +
    '<p data-text style="position: relative; color: rgb(230, 230, 230)">Over two grounds</p></div>'),
  (error) => /div\.ghost paints its background differently once the glyphs are hidden/.test(error.message) && !/div\.wash/.test(error.message));
});

// 0.6.3 run 10 (#596 boarding-lapse render, WebKit): the app's landmark follow scrolled the page
// back to the console heading between the sampler's scroll and its screenshot, so the pixels showed
// whatever lay at the text's old place, not its ground. A page that moves the text while its ground
// is read must not be read where the text no longer is.
// setContent keeps the page's script realm and its document object, so an observer outlives its page:
// each one stops once a later page has taken the token. The count lives on window and the rest in a
// block, since a second top-level declaration of a name in the realm stops the later page's script.
const ONE_PAGE = "const page = Symbol(); window.page = page; const observer = new MutationObserver(() => { if (window.page !== page) " +
  'return observer.disconnect(); ';
const FOLLOW = (times) => `<script>window.moves = 0; { ${ONE_PAGE}if (scrollY > 0 && window.moves < ${times}) ` +
  '{ window.moves += 1; scrollTo(0, 0); } }); observer.observe(document, { childList: true, subtree: true }); }</script>';

test('reads text where it lies once the page has stopped moving it back, not the ground left at its old place', async () => {
  const result = await measure(`${FOLLOW(2)}<div style="height: 1200px; background: #000"></div>` +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Far below</p></div>' +
    '<div style="height: 1200px"></div>');
  assert.equal(result.minContrast, 4.69);
});

test('refuses text the page keeps moving while its ground is read, saying so', async () => {
  await assert.rejects(measure(`${FOLLOW(Infinity)}<div style="height: 1200px; background: #000"></div>` +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Far below</p></div>' +
    '<div style="height: 1200px"></div>'),
  /ground unreadable: .*the page moved the text while its ground was read/i);
});

// 0.6.3 run 11 (#620 Blacksmith render): the panel re-renders, replacing the sampled element, so a
// read that finds the text gone from where it was must sample the page afresh, not refuse the
// detached element as having no text on screen.
test('samples the page afresh when it re-renders the text while its ground is read', async () => {
  const result = await measure(`<script>window.replaced = 0; { ${ONE_PAGE}if (scrollY > 0 && window.replaced < 1) ` +
    "{ window.replaced += 1; const text = document.querySelector('[data-text]'); text.replaceWith(text.cloneNode(true)); } }); " +
    'observer.observe(document, { childList: true, subtree: true }); }</script><div style="height: 1200px; background: #000"></div>' +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Far below</p></div>' +
    '<div style="height: 1200px"></div>');
  assert.equal(result.minContrast, 4.69);
});

// 0.6.3 run 12 (#596 attack-stalls render): measuring the page afresh after every move showed and hid
// the glyphs again each time, and the page, which settles only once that stops, kept moving the text
// until the reading was refused. A text that is still in the page is placed again with the glyphs
// kept hidden; only a replaced one is sampled afresh.
test('reads text the page stops moving once the glyphs stay hidden, without showing them again between tries', async () => {
  const result = await measure(`<script>window.hidden = 0; { ${ONE_PAGE}` +
    "if (document.querySelector('style[data-render-contrast]') ? window.hidden === 0 : window.hidden !== 0) window.hidden = Date.now() * " +
    "(document.querySelector('style[data-render-contrast]') ? 1 : 0); if (scrollY > 0 && Date.now() - window.hidden < 1000) scrollTo(0, 0); }); " +
    'observer.observe(document, { childList: true, subtree: true }); }</script><div style="height: 1200px; background: #000"></div>' +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Far below</p></div>' +
    '<div style="height: 1200px"></div>');
  assert.equal(result.minContrast, 4.69);
});

// 0.6.3 run 13 (#596 boarding-lapse render): the 16 s bound ran from the start of the whole
// measurement, so text moved once late in a long reading was refused at once. It runs from the
// start of each stall: here the first text is moved for 14 s and the second for 3 s.
test('bounds each stall of a moving page on its own, not the whole measurement, which may take longer', async () => {
  const result = await measure(`<script>window.loaded = Date.now(); window.secondSeen = 0; { ${ONE_PAGE}if (scrollY > 0) { ` +
    "const on = (id) => { const box = document.getElementById(id).getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight; }; " +
    "if (on('first') && Date.now() - window.loaded < 14000) scrollTo(0, 0); else if (on('second')) { " +
    'window.secondSeen ||= Date.now(); if (Date.now() - window.secondSeen < 3000) scrollTo(0, 0); } } }); ' +
    'observer.observe(document, { childList: true, subtree: true }); }</script><div style="height: 1200px; background: #000"></div>' +
    '<div style="background: linear-gradient(#777, #777)"><p id="first" data-text style="color: #000">First</p></div>' +
    '<div style="height: 1200px; background: #000"></div>' +
    '<div style="background: linear-gradient(#777, #777)"><p id="second" data-text style="color: #000">Second</p></div>' +
    '<div style="height: 1200px"></div>');
  assert.equal(result.minContrast, 4.69);
});

// 0.6.3 run 16 (#596 gm-range-section render, both engines, 200% text): a line whose middle cleared
// the pinned header bar but whose box still ran under the bar's lower edge was read whole, so the
// bar's tinted border was taken as the text's ground (3.56:1). A line is clear only when nothing
// painted lies over its box, top to bottom; one the bar reaches is centred clear of it and read.
test('centres a line whose box a pinned bar reaches at its edge, not reading the bar as its ground', async () => {
  // The viewport is 360 px tall and the bar covers its top 100 px. The text is 20 lines of 30 px (600
  // px), so centred it starts 120 px above the viewport and its eighth line spans 90 to 120 px:
  // its middle, 105 px, is clear of the bar, and its top 10 px are under it.
  const lines = Array.from({ length: 20 }, (_, at) => `Line ${at + 1}`).join('<br>');
  const result = await measure('<div style="height: 400px"></div>' +
    `<p data-text style="color: #000; background: #fff; line-height: 30px; padding: 0">${lines}</p><div style="height: 400px"></div>` +
    '<aside class="bar" style="position: fixed; left: 0; right: 0; top: 0; height: 98px; background: #000; ' +
    'border-bottom: 2px solid rgb(92, 51, 18)"></aside>');
  assert.equal(result.minContrast, 21);
});

// 0.6.3 run 17 (#596 boarding-lapse render, Chromium narrow phone): an error notice came up over the
// foot of the screen between the sentinel screenshots and the one in the text's own colour, and
// stayed, so the notice's panel was taken for the glyphs of the lines under it and the text read
// 1.04:1. The text had not moved, so the move check passed. Something that comes to lie over the
// text while its pixels are read must not be read as the text or its ground: the lines it covers are
// centred clear of it and read there, as a line a pinned bar covers is.
test('reads lines a notice came up over while their glyphs were read once centred clear of it', async () => {
  const lines = Array.from({ length: 12 }, (_, at) => `Muted line ${at + 1}`).join('<br>');
  const result = await measure(`<script>window.notices = 0; { ${ONE_PAGE}` +
    "if (window.notices === 0 && document.querySelector('[data-render-contrast-glyphs=\"text\"]')) { window.notices = 1; " +
    "const notice = document.createElement('div'); notice.className = 'notice'; notice.style.cssText = " +
    "'position: fixed; left: 0; right: 0; bottom: 0; height: 120px; background: rgb(10, 14, 16)'; document.body.append(notice); } }); " +
    "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>" +
    '<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style><div style="height: 400px"></div>' +
    `<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">${lines}</p></section><div style="height: 400px"></div>`);
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
});

// 0.6.3 run 17 (#596 range-wait render): the app reloaded while a view's ground was read, so the
// module sampled the page afresh and the render's own sampling found its view gone and gave
// `{ missing: true }`, which came back to the render as if it were a reading. The render had checked
// its view before the first sampling only, and crashed on it. A sampling run again after the page
// replaced the text that finds nothing to sample is refused, saying so.
test('refuses text the page replaced while its ground was read when sampling it again finds none', async () => {
  // setContent keeps the last page's scroll, which would let the page replace the text before it is first sampled.
  await page.evaluate(() => scrollTo(0, 0));
  await page.setContent(`${BASE}<script>window.replaced = 0; { ${ONE_PAGE}if (scrollY > 0 && window.replaced < 1) ` +
    "{ window.replaced += 1; const text = document.querySelector('[data-text]'); const copy = text.cloneNode(true); " +
    "copy.removeAttribute('data-text'); text.replaceWith(copy); } }); " +
    'observer.observe(document, { childList: true, subtree: true }); }</script><div style="height: 1200px; background: #000"></div>' +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Far below</p></div>' +
    '<div style="height: 1200px"></div>');
  await assert.rejects(measureContrast(page, () => page.evaluate(() => {
    const texts = [...document.querySelectorAll('[data-text]')];
    if (!texts.length) return { missing: true };
    return { contrastSamples: texts.map((element) => globalThis.renderContrastSample(element)) };
  })), /ground unreadable: .*the page replaced the text while its ground was read, and sampling it again found none/i);
});

// 0.6.3 (a probe for the #681 WebKit 3.56:1 of run 17): with a line height below the font's own height,
// a text run's rectangles run past its line box, over the divider of the record beside it, so the
// divider was read as the text's ground (3.56:1) in Chromium, and in WebKit the next record was named as
// covering the text. The trim fixes this probe, not the 3.56:1 readings themselves: the #681 lines have
// line height 1.5, and run 16's #596 range section reading went with the line-edge fix. A run of text
// is laid out in a line box as tall as its line height, so its ground is read within that box.
test('reads text whose glyph boxes run past its line box within the line box, not over the divider beside it', async () => {
  const result = await measure('<style>.log { margin: 0; padding: 10px; list-style: none; ' +
    'background: linear-gradient(#0000, #0000), #080f14; font: 20px/1 ui-monospace, Menlo, monospace; } ' +
    '.log li + li { border-top: 1px solid rgb(92, 51, 18); } .log p { padding: 0; color: rgb(131, 151, 160); }</style>' +
    '<ul class="log"><li><p data-text>wolf-supply // wolf-supply-2</p></li><li><p data-text>Cycle 1 // gjpqy</p></li></ul>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.equal(result.minContrast, 6.34);
});

// 0.6.3 run 17 (#692, #596 boarding-lapse, boarding-settlement and range-wait renders, 1:1 in
// Chromium): a countdown or clock in the text ticked between the sentinel screenshots and the one in
// the text's own colour, so pixels where the old digits had ink showed only the ground, and the
// reading through the frame's paint took that as the text's colour. Text whose content changes while
// its glyphs are read is read again once it holds still.
test('reads text again whose countdown ticked while its glyphs were read, not the old digits\' pixels', async () => {
  const result = await measure(`<script>window.ticks = 0; { ${ONE_PAGE}` +
    "if (window.ticks === 0 && document.querySelector('[data-render-contrast-glyphs=\"text\"]')) { window.ticks = 1; " +
    "const clock = document.querySelector('[data-text]').firstChild; clock.data = clock.data.replace('20', '19'); } }); " +
    "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>" +
    '<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>' +
    '<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">The wait ends in about 20 seconds</p></section>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
});

// 0.6.3 base runs (#692 render with this module, Chromium member short landscape): text read again
// after a failed read was placed again before the scroll positions were put back, so the positions
// saved the second time were the scrolled ones and the page was left scrolled. The notice region, a
// scroll box, stayed 8 px down, and its notice's top lay outside it. Every scroll box is put back as the
// page had it before the text was read, however often the text was placed.
test('puts every scroll box back as it was before the text was read, after the text was read again', async () => {
  const result = await measure(`<script>window.ticks = 0; { ${ONE_PAGE}` +
    "if (window.ticks === 0 && document.querySelector('[data-render-contrast-glyphs=\"text\"]')) { window.ticks = 1; " +
    "const clock = document.querySelector('[data-text]').firstChild; clock.data = clock.data.replace('20', '19'); } }); " +
    "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>" +
    '<style>.box { height: 120px; overflow-y: auto; } .cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>' +
    '<div class="box"><div style="height: 200px"></div><section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">' +
    'The wait ends in about 20 seconds</p></section><div style="height: 200px"></div></div>');
  assert.equal(await page.evaluate(() => window.ticks), 1);
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.equal(await page.evaluate(() => document.querySelector('.box').scrollTop), 0);
});

// 0.6.3 run 18 (#596 range-wait render, Chromium, 1:1 and 1.05:1 with the content check in place): the
// glyphs drawn in the text's own colour for a reading through paint took that colour from a custom
// property on the element's inline style, so a page that rewrites the element's style attribute while
// it is read (as a framework re-render may) left the glyphs transparent, and the bare ground was read as
// the text's colour. The colour the glyphs are drawn in does not depend on the element's own style.
test('reads text through paint when the page rewrites the element\'s style while its glyphs are read', async () => {
  const result = await measure(`<script>window.rewrites = 0; { ${ONE_PAGE}` +
    "const text = document.querySelector('[data-text]'); if (window.rewrites === 0 && text?.getAttribute('data-render-contrast-glyphs') === 'text') { " +
    "window.rewrites = 1; text.setAttribute('style', 'color: rgb(131, 151, 160)'); } }); " +
    "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>" +
    '<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>' +
    '<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">Committed 5:35:14 PM</p></section>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
});

// 0.6.3 run 19 (#681 render, Chromium, short landscape at 200% text, 1:1 once in five runs): read
// through the frame's paint, the screenshot in the text's own colour showed the bare ground where the
// sentinel screenshots showed ink, and nothing was left over the text, moved or changed by the time the
// module checked. Something over the glyphs for that screenshot alone is not what a player reads: a
// reading through paint that comes out lower than the ground's own reading is read again, and the
// second reading is kept.
test('reads text through paint again when something lay over its glyphs only while they were drawn in their own colour', async () => {
  const result = await measure(`<script>window.covers = 0; { ${ONE_PAGE}` +
    "const text = document.querySelector('[data-text]'); const mode = text?.getAttribute('data-render-contrast-glyphs'); " +
    "if (window.covers === 0 && mode === 'text') { window.covers = 1; const bar = document.createElement('div'); bar.id = 'bar'; " +
    "bar.style.cssText = 'position: fixed; left: 0; right: 0; top: 0; bottom: 0; background: rgb(4, 7, 10)'; document.body.append(bar); } " +
    "else if (window.covers === 1 && !mode) { window.covers = 2; document.getElementById('bar')?.remove(); } }); " +
    "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>" +
    '<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>' +
    '<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">IDEMPOTENCY KEY</p></section>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
});

// 0.6.3 runs 17 to 19 (#681 render, 3.56:1 in WebKit, and the same line at 3.56 in a Chromium probe):
// the page scrolled away while the line's ground was screenshotted and was back where it had been
// by the time the module checked, so the screenshot held a divider of another record (rgb 92, 51, 18)
// where the line's ground is. Here the ground changes for that one screenshot alone. A reading below
// 4.5:1 is read once more, and the second reading is kept.
test('reads a line again whose ground changed for the one screenshot it was read from, keeping the second reading', async () => {
  // Once the glyphs are hidden, the module's hit-test style comes and goes as they are hidden, before a
  // read and after its screenshot: the ground changes before the first read and changes back after it.
  const result = await measure('<script>window.reads = 0; { const page = Symbol(); window.page = page; ' +
    'const observer = new MutationObserver((records) => { if (window.page !== page) return observer.disconnect(); ' +
    "if (!document.querySelector('style[data-render-contrast]')) return; " +
    'for (const record of records) for (const node of record.addedNodes) { ' +
    "if (node.nodeName !== 'STYLE' || node.dataset.renderContrast !== undefined) continue; " +
    "window.reads += 1; const ground = document.querySelector('.ground'); " +
    "if (window.reads === 2) ground.style.backgroundColor = 'rgb(92, 51, 18)'; " +
    "if (window.reads === 3) ground.style.backgroundColor = ''; } }); " +
    'observer.observe(document.head, { childList: true }); }</script>' +
    '<style>.ground { margin: 20px; padding: 12px 16px; background: linear-gradient(#080f1400, #080f1400), #080f14; }</style>' +
    '<div class="ground"><p data-text style="color: rgb(131, 151, 160)">wolf-supply-2 // sabotage</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
});

// 0.6.3 round 2, review B1: a reading below 4.5:1 was replaced by a second reading whatever it said, so a
// ground that is low for every other set of screenshots, as a page's own animation may paint it, read
// only the high one and passed. A player sees the low ground each time it comes back. A low reading is
// kept only when two readings in a row agree, and a ground that never reads the same twice is refused.
// The text starts below the fold, so each reading scrolls the window down to it once: the ground turns
// low at the first reading's scroll, high at the second's and low again at the third's.
test('refuses a ground that reads low and high by turns, not keeping whichever reading came last', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await assert.rejects(measure('<script>window.turns = 0; { const page = Symbol(); window.page = page; ' +
    'const turn = () => { if (window.page !== page) return removeEventListener(\'scroll\', turn); if (scrollY === 0) return; ' +
    "window.turns += 1; document.querySelector('.ground').style.backgroundColor = window.turns % 2 ? 'rgb(92, 51, 18)' : ''; }; " +
    "addEventListener('scroll', turn); }</script>" +
    '<style>.ground { margin: 20px; padding: 12px 16px; background: linear-gradient(#080f1400, #080f1400), #080f14; }</style>' +
    '<div style="height: 600px"></div>' +
    '<div class="ground"><p data-text style="color: rgb(131, 151, 160)">wolf-supply-2 // sabotage</p></div>' +
    '<div style="height: 600px"></div>'),
  /no two readings in a row agreed/);
  assert.equal(await page.evaluate(() => window.turns), 3);
});

// Round 2, review B1 and N1: a reading the module did not keep left no trace, so a render's evidence
// could not show whether a pass rested on dropping a low reading. Every reading taken is named with
// the one kept, in the reasons the view was read from pixels.
test('names every pixel reading taken and the one kept when a low reading is read again', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  const result = await measure('<script>window.turns = 0; { const page = Symbol(); window.page = page; ' +
    'const turn = () => { if (window.page !== page) return removeEventListener(\'scroll\', turn); if (scrollY === 0) return; ' +
    "window.turns += 1; document.querySelector('.ground').style.backgroundColor = window.turns === 1 ? 'rgb(92, 51, 18)' : ''; }; " +
    "addEventListener('scroll', turn); }</script>" +
    '<style>.ground { margin: 20px; padding: 12px 16px; background: linear-gradient(#080f1400, #080f1400), #080f14; }</style>' +
    '<div style="height: 600px"></div>' +
    '<div class="ground"><p data-text style="color: rgb(131, 151, 160)">wolf-supply-2 // sabotage</p></div>' +
    '<div style="height: 600px"></div>');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
  // 0.6.4 (#530, round 2 R2-N4): the record names the text it belongs to.
  const named = 'the text of p in rgb(131, 151, 160): its ground read 3.56:1 on rgb(92, 51, 18), then 6.34:1 on rgb(8, 15, 20), ' +
    'then 6.34:1 on rgb(8, 15, 20); ' +
    'kept 6.34:1 on rgb(8, 15, 20), the lower of the two in a row that agreed within 0.1';
  assert.ok(result.contrastMethods.pixelReasons.includes(named), result.contrastMethods.pixelReasons.join('; '));
});

test('names a reading through paint that was read again because it came out below the ground\'s own', async () => {
  const result = await measure(`<script>window.covers = 0; { ${ONE_PAGE}` +
    "const text = document.querySelector('[data-text]'); const mode = text?.getAttribute('data-render-contrast-glyphs'); " +
    "if (window.covers === 0 && mode === 'text') { window.covers = 1; const bar = document.createElement('div'); bar.id = 'bar'; " +
    "bar.style.cssText = 'position: fixed; left: 0; right: 0; top: 0; bottom: 0; background: rgb(4, 7, 10)'; document.body.append(bar); } " +
    "else if (window.covers === 1 && !mode) { window.covers = 2; document.getElementById('bar')?.remove(); } }); " +
    "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>" +
    '<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
    'background: linear-gradient(#22120522, transparent 120px), #080f14; } .cic-frame::before { content: ""; position: absolute; ' +
    'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
    'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>' +
    '<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">IDEMPOTENCY KEY</p></section>');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
  const named = result.contrastMethods.pixelReasons.filter((reason) => reason.startsWith('a reading through paint of ') &&
    reason.endsWith(', below the ground\'s own, was read again from fresh screenshots and not kept'));
  assert.equal(named.length, 1, result.contrastMethods.pixelReasons.join('; '));
});

// The frame and its corner paint the through-paint tests read through: an ancestor's ::before over the text.
const FRAME = '<style>.cic-frame { position: relative; margin: 20px; padding: 12px 16px; ' +
  'background: linear-gradient(#0000, #0000), var(--ground, #080f14); } .cic-frame::before { content: ""; position: absolute; ' +
  'inset: 0; pointer-events: none; background: linear-gradient(#e8892b 0 0) 0 0 / 14px 2px no-repeat, ' +
  'linear-gradient(#e8892b 0 0) 0 0 / 2px 14px no-repeat; }</style>';
/** A bar over the whole page for the glyph screenshot in the text's own colour of the first reading alone. */
const BAR_ONCE = (onGone = '') => `<script>window.covers = 0; { ${ONE_PAGE}` +
  "const text = document.querySelector('[data-text]'); const mode = text?.getAttribute('data-render-contrast-glyphs'); " +
  "if (window.covers === 0 && mode === 'text') { window.covers = 1; const bar = document.createElement('div'); bar.id = 'bar'; " +
  "bar.style.cssText = 'position: fixed; left: 0; right: 0; top: 0; bottom: 0; background: rgb(4, 7, 10)'; document.body.append(bar); } " +
  `else if (window.covers === 1 && !mode) { window.covers = 2; document.getElementById('bar')?.remove(); ${onGone} } }); ` +
  "observer.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render-contrast-glyphs'] }); }</script>";
const TEXT = 'the text of p in rgb(131, 151, 160)';

// 0.6.4 (#530, 0.6.3 round 2 R2-N1): a reading through paint below the ground's own was dropped and the
// text read again, which dropped the ground's own reading with it. A ground whose own reading was low the
// first time and high the second passed on the second alone, with no two readings agreeing, and the low
// one went unnamed. A reading through paint is dropped only when the ground's own reading is at least
// 4.5:1; a lower one is read again under the agreement rule.
test('reads a low ground again under the agreement rule when a reading through paint below it came with it', async () => {
  const result = await measure(`${BAR_ONCE("document.querySelector('.cic-frame').style.setProperty('--ground', '#080f14');")}${FRAME}` +
    '<section class="cic-frame" style="--ground: rgb(92, 51, 18)"><p data-text style="color: rgb(131, 151, 160)">IDEMPOTENCY KEY</p></section>');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
  // Asserted as strings: the colour parser guard refuses a colour regex in scripts/.
  const agreed = result.contrastMethods.pixelReasons.find((reason) => reason.startsWith(`${TEXT}: its ground read `));
  assert.ok(agreed, result.contrastMethods.pixelReasons.join('; '));
  const [first, second, third] = agreed.slice(`${TEXT}: its ground read `.length).split(', then ');
  assert.ok(first.startsWith('1.') && first.endsWith(':1 on rgb(92, 51, 18)'), agreed);
  assert.ok(second.startsWith('6.3') && second.endsWith(':1 on rgb(8, 15, 20)'), agreed);
  assert.ok(third.startsWith('6.3') && third.includes(':1 on rgb(8, 15, 20); kept 6.3'), agreed);
});

// R2-N1 and R2-N4: a reading through paint that was dropped is named with the ground's own reading it
// came with, the reading the fresh screenshots gave, and the text it belongs to.
test('names a dropped reading through paint with the ground\'s own reading, the fresh one and its text', async () => {
  const result = await measure(`${BAR_ONCE()}${FRAME}` +
    '<section class="cic-frame"><p data-text style="color: rgb(131, 151, 160)">IDEMPOTENCY KEY</p></section>');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
  const dropped = result.contrastMethods.pixelReasons.filter((reason) => reason.startsWith('a reading through paint of '));
  assert.equal(dropped.length, 1, result.contrastMethods.pixelReasons.join('; '));
  const [through, companions] = dropped[0].split(` for ${TEXT} (the ground's own read `);
  assert.ok(through.endsWith(':1 on rgb(8, 15, 20)') && companions, dropped[0]);
  const [plain, fresh] = companions.split('; the fresh screenshots read ');
  assert.ok(plain.startsWith('6.3') && plain.endsWith(':1 on rgb(8, 15, 20)'), dropped[0]);
  assert.ok(fresh.startsWith('6.3') && fresh.includes(':1 on rgb(8, 15, 20)), below'), dropped[0]);
});

// R2-N4: a refusal names the text whose ground would not settle.
test('names the text whose ground reads low and high by turns when it refuses it', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await assert.rejects(measure('<script>window.turns = 0; { const page = Symbol(); window.page = page; ' +
    'const turn = () => { if (window.page !== page) return removeEventListener(\'scroll\', turn); if (scrollY === 0) return; ' +
    "window.turns += 1; document.querySelector('.ground').style.backgroundColor = window.turns % 2 ? 'rgb(92, 51, 18)' : ''; }; " +
    "addEventListener('scroll', turn); }</script>" +
    '<style>.ground { margin: 20px; padding: 12px 16px; background: linear-gradient(#080f1400, #080f1400), #080f14; }</style>' +
    '<div style="height: 600px"></div>' +
    '<div class="ground"><p data-text style="color: rgb(131, 151, 160)">wolf-supply-2 // sabotage</p></div>' +
    '<div style="height: 600px"></div>'),
  (error) => error.message.startsWith(`Ground unreadable: ${TEXT}: its ground read 3.56:1 on rgb(92, 51, 18), then 6.34`) ||
    assert.fail(error.message));
});

// 0.6.4 (#530, 0.6.3 round 2 R2-N2): once the page replaced the text between two readings, the text was
// sampled afresh and its first reading at or above 4.5:1 kept, and the low reading taken before went
// unnamed. The replaced text is still read afresh; the readings taken before are named.
test('names the readings taken before the page replaced the text and it was sampled afresh', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  const result = await measure('<script>window.turns = 0; { const page = Symbol(); window.page = page; ' +
    'const turn = () => { if (window.page !== page) return removeEventListener(\'scroll\', turn); if (scrollY === 0) return; ' +
    "window.turns += 1; const ground = document.querySelector('.ground'); " +
    "if (window.turns === 1) ground.style.backgroundColor = 'rgb(92, 51, 18)'; " +
    "if (window.turns === 2) { ground.style.backgroundColor = ''; const text = document.querySelector('[data-text]'); " +
    'text.replaceWith(text.cloneNode(true)); } }; ' +
    "addEventListener('scroll', turn); }</script>" +
    '<style>.ground { margin: 20px; padding: 12px 16px; background: linear-gradient(#080f1400, #080f1400), #080f14; }</style>' +
    '<div style="height: 600px"></div>' +
    '<div class="ground"><p data-text style="color: rgb(131, 151, 160)">wolf-supply-2 // sabotage</p></div>' +
    '<div style="height: 600px"></div>');
  assert.ok(result.minContrast > 6.2 && result.minContrast < 6.4, `read ${result.minContrast}`);
  assert.ok(result.contrastMethods.pixelReasons.includes(`before the page replaced the text, ${TEXT}: its ground read ` +
    '3.56:1 on rgb(92, 51, 18)'), result.contrastMethods.pixelReasons.join('; '));
});

// 0.6.4 (#530, 0.6.3 review N2 b): the line-box trim had no floor, so a line height far below the font's
// own height read only a thin band through the glyphs' middle, and a ground under their upper and lower
// strokes went unread. The box read is never less than 0.8 of the font size.
test('reads the ground under the glyphs\' strokes when the line height is far below the font size', async () => {
  const result = await measure('<div style="background: #ddd; padding: 40px 0">' +
    '<p data-text style="font: 40px/0.5 monospace; padding: 0; color: #fff; background: linear-gradient(#0000, #0000), #000">Tight</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 4.5, `read ${result.minContrast}`);
});

// 0.6.4 (#530, 0.6.3 review N4): the text was first placed before the reading's try, so a page that
// threw while the text was placed left the scroll positions where placing had put them.
test('puts the page\'s scroll back when placing the text throws', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await assert.rejects(measure('<div style="height: 1200px"></div>' +
    '<div style="background: linear-gradient(#777, #777)"><p data-text style="color: #000">Far below</p></div>' +
    '<div style="height: 1200px"></div><script>{ const text = document.querySelector(\'[data-text]\'); ' +
    'text.scrollIntoView = function (options) { Element.prototype.scrollIntoView.call(this, options); delete this.scrollIntoView; ' +
    "throw new Error('placing failed'); }; }</script>"), /placing failed/);
  assert.equal(await page.evaluate(() => scrollY), 0);
});

// 0.6.4 (#530, 0.6.3 review N5 H8): a sample made by spreading a real one and overriding its layers was
// read from the layers it was given, so a render could pass text on a ground the page does not have.
test('refuses a sample changed after renderContrastSample gave it', async () => {
  await page.setContent(`${BASE}<div style="background: #fff"><p data-text style="color: #777">Plain ground</p></div>`);
  await assert.rejects(measureContrast(page, () => page.evaluate(() => ({
    contrastSamples: [...document.querySelectorAll('[data-text]')].map((element) => {
      const real = globalThis.renderContrastSample(element);
      return { ...real, layers: real.layers.map((layer) => ({ ...layer, color: 'rgb(0, 0, 0)' })) };
    }),
  }))), /changed after renderContrastSample gave it/);
});

// 0.6.4 (#530, 0.6.3 review N2 a): the line-box trim's negative control. Text at `line-height: 1` on a ground
// too low for it inside its line box still reads low: the trim drops only ground outside the line box.
test('still reads text at line-height 1 low on a low ground inside its line box', async () => {
  const result = await measure('<div style="background: #000; padding: 40px 0"><p data-text style="font: 20px/1 monospace; padding: 0; ' +
    'color: #fff; background: linear-gradient(#0000, #0000), #bbb">Low inside the line box</p></div>');
  assert.equal(result.minContrastSample.method, 'pixels');
  assert.ok(result.minContrast < 4.5, `read ${result.minContrast}`);
});
