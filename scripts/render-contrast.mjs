// The one colour parser and WCAG contrast calculation for render and typography checks (#686).
//
// A check reads computed colours in the page (getComputedStyle, which returns strings) and hands
// them to this module in Node. Never parse a colour in the page or in the script: the 0.6.0 #596
// settlement render scraped digits out of `color(srgb 0.5 0.1 0.1)`, read its 0-1 channels as
// 0-255, saw a near-black ground and passed 6.34:1 for a real 4.39:1. The guard in
// src/renderContrastGuard.test.ts refuses inline colour parsing anywhere else in scripts/ and
// tests/, and a script that reads computed colours or pixels without importing this module.
//
// A colour is { r, g, b, alpha }: r, g and b from 0 to 255 (fractions allowed), alpha from 0 to 1.
// parseColour reads rgb() and rgba() in comma and space forms (rgb(r g b / a)), color(srgb ...)
// with or without alpha, 3-, 4-, 6- and 8-digit hex and `transparent`. It throws on any other
// syntax, and a colour object whose channels are not numbers in range is refused the same way,
// so a check fails rather than guesses (or compares a NaN, which passes every "<" test).
//
// A render check measures text with measureContrast(page, measure): its page.evaluate calls
// globalThis.renderContrastSample(element) on each text element, and the ground behind each is
// the composited background colours where they give it, screenshot pixels where they cannot (a
// background image, a painted pseudo-element or overlay), and refused ("ground unreadable") where
// neither can (opacity, a filter or a blend mode on the text or an ancestor). A view that measured
// no text fails unless it declares `textless: true` (review N10).

import { inflateSync } from 'node:zlib';

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const ALPHA = String.raw`${NUMBER}%?`;
const RGB_COMMAS = new RegExp(String.raw`^rgba?\(\s*(${NUMBER})\s*,\s*(${NUMBER})\s*,\s*(${NUMBER})\s*(?:,\s*(${ALPHA})\s*)?\)$`, 'i');
const RGB_SPACES = new RegExp(String.raw`^rgba?\(\s*(${NUMBER})\s+(${NUMBER})\s+(${NUMBER})\s*(?:\/\s*(${ALPHA})\s*)?\)$`, 'i');
const SRGB = new RegExp(String.raw`^color\(\s*srgb\s+(${NUMBER})\s+(${NUMBER})\s+(${NUMBER})\s*(?:\/\s*(${ALPHA})\s*)?\)$`, 'i');
const HEX = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;

function refuse(value, why) {
  throw new Error(`Unreadable colour ${JSON.stringify(value)}: ${why}. Read it through scripts/render-contrast.mjs only.`);
}

function readAlpha(value, text) {
  if (text === undefined) return 1;
  const alpha = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text);
  if (!(alpha >= 0 && alpha <= 1)) refuse(value, 'alpha outside 0-1');
  return alpha;
}

function channels(value, [r, g, b], scale) {
  const read = [r, g, b].map((channel) => Number(channel) * scale);
  if (!read.every((channel) => channel >= 0 && channel <= 255)) refuse(value, 'channel outside the sRGB range');
  return read;
}

/** The computed colour string an engine returns, or a token's hex form, as { r, g, b, alpha }. */
export function parseColour(value) {
  if (typeof value !== 'string') refuse(value, 'not a string');
  const text = value.trim();
  if (text.toLowerCase() === 'transparent') return { r: 0, g: 0, b: 0, alpha: 0 };
  const hex = text.match(HEX);
  if (hex) {
    const digits = hex[1].length <= 4 ? [...hex[1]].map((digit) => digit + digit) : hex[1].match(/../g);
    const [r, g, b, a] = digits.map((pair) => Number.parseInt(pair, 16));
    return { r, g, b, alpha: a === undefined ? 1 : a / 255 };
  }
  const srgb = text.match(SRGB);
  if (srgb) {
    const [r, g, b] = channels(value, srgb.slice(1, 4), 255);
    return { r, g, b, alpha: readAlpha(value, srgb[4]) };
  }
  const rgb = text.match(RGB_COMMAS) ?? text.match(RGB_SPACES);
  if (rgb) {
    const [r, g, b] = channels(value, rgb.slice(1, 4), 1);
    return { r, g, b, alpha: readAlpha(value, rgb[4]) };
  }
  return refuse(value, 'not rgb(), rgba(), color(srgb …) or hex');
}

/**
 * A colour object passed in rather than parsed (a screenshot pixel, say) is checked the same way:
 * a channel or alpha that is not a number in range is refused, because NaN compares false with
 * everything and a NaN ratio would pass a "< 4.5" check (review N4).
 */
function checkedColour(value) {
  const inRange = (number, top) => typeof number === 'number' && number >= 0 && number <= top;
  if (!value || typeof value !== 'object' || !['r', 'g', 'b'].every((channel) => inRange(value[channel], 255)) ||
      !inRange(value.alpha, 1)) {
    throw new Error(`Unreadable colour ${JSON.stringify(value)}: a channel or alpha is not a number in range. ` +
      'Read it through scripts/render-contrast.mjs only.');
  }
  return value;
}

const colour = (value) => (typeof value === 'string' ? parseColour(value) : checkedColour(value));

function opaque(value, role) {
  const read = colour(value);
  if (read.alpha !== 1) throw new Error(`The ${role} must be opaque, got alpha ${read.alpha}.`);
  return read;
}

/** `top` painted over the opaque `ground`: an opaque colour. */
export function composite(top, ground) {
  const over = colour(top);
  const under = opaque(ground, 'ground');
  const mix = (channel) => over.alpha * over[channel] + (1 - over.alpha) * under[channel];
  return { r: mix('r'), g: mix('g'), b: mix('b'), alpha: 1 };
}

/**
 * The opaque ground behind text, from its background layers listed from the element outward
 * (the element's own background colour, then each ancestor's). Translucent layers are painted
 * over the nearest opaque one beneath them; a list with no opaque layer is refused.
 */
export function groundBehind(layers) {
  const read = layers.map(colour);
  const base = read.findIndex((layer) => layer.alpha === 1);
  if (base === -1) throw new Error('No opaque background layer behind the text.');
  return read.slice(0, base).reduceRight((ground, layer) => composite(layer, ground), read[base]);
}

function relativeLuminance({ r, g, b }) {
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/** The WCAG 2 contrast ratio of `foreground` (composited if translucent) on the opaque `ground`. */
export function contrastRatio(foreground, ground) {
  const under = opaque(ground, 'ground');
  const [lighter, darker] = [relativeLuminance(composite(foreground, under)), relativeLuminance(under)]
    .sort((a, b) => b - a);
  const ratio = (lighter + 0.05) / (darker + 0.05);
  if (!Number.isFinite(ratio)) throw new Error(`The contrast ratio is not a number (${ratio}).`);
  return ratio;
}

/** The contrast of one text sample: its computed `color` and its background layers from the element outward. */
export function textContrast({ color, grounds }) {
  return contrastRatio(color, groundBehind(grounds));
}

// --- a render check's text samples ---------------------------------------------------------------

/** The format renderContrastSample gives each sample; a hand-made `{ color, grounds }` is refused. */
export const CONTRAST_SAMPLE_FORMAT = 'render-contrast-sample/1';

const paints = (value) => colour(value).alpha > 0;

/**
 * What stops one sample's ground being read from its background colours, as two lists: `refused`
 * (opacity, a filter or a blend mode on the text or an ancestor change the text as well as its
 * ground, so nothing measures it) and `pixels` (a background image, a painted pseudo-element or a
 * painted non-ancestor at or above the opaque ground, or text not hit-tested on screen, which a
 * pixel reading can measure). Both empty: the ground is the composited background colours (review N10).
 */
export function groundUnreadable(sample) {
  if (!sample || sample.format !== CONTRAST_SAMPLE_FORMAT || !Array.isArray(sample.layers)) {
    throw new Error('A contrast sample must come from renderContrastSample (scripts/render-contrast.mjs): a hand-made ' +
      'walk sees background colours only, not images, pseudo-elements, opacity or overlays.');
  }
  const refused = [];
  const pixels = [];
  for (const layer of sample.layers) {
    if (layer.opacity !== 1) refused.push(`${layer.node} has opacity ${layer.opacity}`);
    if (layer.filter) refused.push(`${layer.node} has a filter`);
    if (layer.blend) refused.push(`${layer.node} has a blend mode`);
  }
  const base = sample.layers.findIndex((layer) => colour(layer.color).alpha === 1);
  if (base === -1) pixels.push('no opaque background colour behind the text');
  const ground = base === -1 ? sample.layers : sample.layers.slice(0, base + 1);
  const paintedPseudo = (node, pseudo) => pseudo.filter((part) => part.image || paints(part.color))
    .map((part) => `${node}${part.pseudo} paints a background`);
  for (const layer of ground) {
    if (layer.image) pixels.push(`${layer.node} has a background image`);
    pixels.push(...paintedPseudo(layer.node, layer.pseudo ?? []));
  }
  const top = base === -1 ? sample.layers.length : base;
  for (const overlay of sample.overlays ?? []) {
    if (!overlay.aboveText && overlay.aboveLayer > top) continue;
    if (overlay.image || paints(overlay.color)) pixels.push(`${overlay.node} paints over the text or its ground`);
    pixels.push(...paintedPseudo(overlay.node, overlay.pseudo ?? []));
  }
  if (!sample.hitTested) pixels.push('the text was not hit-tested on screen, so overlays were not checked');
  return { refused: [...new Set(refused)], pixels: [...new Set(pixels)] };
}

function unreadableError(reasons, hint = '') {
  return new Error(`Ground unreadable: ${reasons.join('; ')}.${hint}`);
}

/** One sample's ground from its background colours, with the ratio; refuses a ground they cannot give. */
function layerReading(sample) {
  const { refused, pixels } = groundUnreadable(sample);
  if (refused.length) throw unreadableError(refused);
  if (pixels.length) {
    throw unreadableError(pixels, ' measureContrast(page, …) reads this ground from screenshot pixels.');
  }
  const ground = groundBehind(sample.layers.map((layer) => layer.color));
  return { ratio: contrastRatio(sample.color, ground), ground, method: 'layers' };
}

/** The lowest of `readings` ({ ratio, ground, method, sample }) as a measurement's contrast fields. */
function lowestReading(rest, readings) {
  let lowest = null;
  for (const reading of readings) if (!lowest || reading.ratio < lowest.ratio) lowest = reading;
  const { ratio, ground, method, sample, unreadable } = lowest;
  return { ...rest, minContrast: Math.round(ratio * 100) / 100,
    minContrastSample: { color: sample.color, ground, method, ...(unreadable ? { unreadable } : {}) } };
}

/** The measurement's samples, refusing none measured unless the view declares itself textless. */
function textSamples(measured) {
  const { contrastSamples, ...rest } = measured;
  if (measured.textless === true) {
    if (contrastSamples.length) throw new Error('A view declared textless measured text; drop the declaration.');
    return { rest, samples: null };
  }
  if (!contrastSamples.length) {
    throw new Error('No text measured in this view, so its contrast was not checked. Measure its text, ' +
      'or declare `textless: true` if the view has no text on purpose.');
  }
  return { rest, samples: contrastSamples };
}

/**
 * A render check's page measurement with its `contrastSamples` (each from renderContrastSample)
 * replaced by `minContrast`, the lowest ratio to two decimals, and the sample that gave it. A
 * measurement without samples, such as a missing view, passes through unchanged.
 *
 * No text measured is refused (review N10): it used to score Infinity and pass, so a view whose
 * text selectors matched nothing passed its contrast check. A view with no text on purpose says
 * so with `textless: true` and gets Infinity. A ground its background colours cannot give is
 * refused here; measureContrast reads it from pixels.
 */
export function withLowestContrast(measured) {
  if (!measured || !Array.isArray(measured.contrastSamples)) return measured;
  const { rest, samples } = textSamples(measured);
  if (!samples) return { ...rest, minContrast: Infinity };
  return lowestReading(rest, samples.map((sample) => ({ ...layerReading(sample), sample })));
}

// --- the page sampler and pixel readings --------------------------------------------------------

/**
 * Runs in the page (installed by measureContrast) and defines `globalThis.renderContrastSample`,
 * which a render check calls on each text element inside its page.evaluate. It reads facts only,
 * never a colour's value: each background layer from the element outward (colour, whether it has
 * an image, its painted ::before and ::after, opacity, filter and blend mode), the painted elements
 * that are not ancestors at the centre of each text rectangle, and whether that hit test could be
 * made. `globalThis.renderContrastPixels` serves measureContrast's pixel readings.
 */
function installSampler(format) {
  const elements = [];
  const painters = [];
  const label = (node) => node.tagName.toLowerCase() + (node.id ? `#${node.id}` : '') +
    [...node.classList].slice(0, 2).map((name) => `.${name}`).join('');
  const pseudoPaint = (node) => ['::before', '::after'].flatMap((pseudo) => {
    const style = getComputedStyle(node, pseudo);
    if (style.content === 'none' || style.content === 'normal') return [];
    return [{ pseudo, color: style.backgroundColor, image: style.backgroundImage !== 'none' }];
  });
  const paint = (node) => {
    const style = getComputedStyle(node);
    return { node: label(node), color: style.backgroundColor, image: style.backgroundImage !== 'none', pseudo: pseudoPaint(node) };
  };
  /**
   * The line boxes of the element's own text, one rectangle per run of a line. Only text nodes
   * count, never the boxes of elements inside it: a checkbox, field or heading border inside a
   * label or block is not the ground behind its text (round 5, P-rect). Text inside a control
   * nested in the element (a button, select, option or textarea) has that control's ground, so it
   * is left to a sample of its own.
   */
  const CONTROLS = 'button, select, option, textarea';
  const textRects = (element) => {
    const rects = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.data.trim()) continue;
      const control = text.parentElement?.closest(CONTROLS);
      if (control && control !== element && element.contains(control)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
    }
    return rects;
  };
  const ancestry = (element) => {
    const nodes = [];
    for (let node = element; node; node = node.parentElement) nodes.push(node);
    return nodes;
  };

  globalThis.renderContrastSample = (element) => {
    const ancestors = ancestry(element);
    const layers = ancestors.map((node) => {
      const style = getComputedStyle(node);
      return { ...paint(node), opacity: Number(style.opacity), filter: style.filter !== 'none',
        blend: style.mixBlendMode !== 'normal' };
    });
    const points = textRects(element).map((rect) => {
      const left = Math.max(rect.left, 0);
      const right = Math.min(rect.right, innerWidth);
      const top = Math.max(rect.top, 0);
      const bottom = Math.min(rect.bottom, innerHeight);
      return right - left >= 1 && bottom - top >= 1 ? [(left + right) / 2, (top + bottom) / 2] : null;
    });
    let hitTested = points.length > 0 && points.every(Boolean);
    const overlays = new Map();
    for (const point of points.filter(Boolean)) {
      const stack = document.elementsFromPoint(point[0], point[1]);
      const self = stack.findIndex((node) => element.contains(node));
      if (self === -1) {
        hitTested = false;
        continue;
      }
      stack.forEach((node, at) => {
        if (element.contains(node) || ancestors.includes(node)) return;
        const beneath = stack.slice(at + 1).find((other) => ancestors.includes(other));
        const aboveLayer = beneath ? ancestors.indexOf(beneath) : ancestors.length;
        const seen = overlays.get(node);
        overlays.set(node, { ...paint(node), aboveText: (seen?.aboveText ?? false) || at < self,
          aboveLayer: Math.min(seen?.aboveLayer ?? aboveLayer, aboveLayer) });
      });
    }
    painters.push([...ancestors, ...element.querySelectorAll('*'), ...overlays.keys()]);
    return { format, index: elements.push(element) - 1, color: getComputedStyle(element).color, layers,
      overlays: [...overlays.values()], hitTested };
  };

  /** The paint each node behind or inside the sample's text gives its ground, as computed strings. */
  const groundPaint = (index) => painters[index].flatMap((node) => ['', '::before', '::after'].flatMap((pseudo) => {
    const style = getComputedStyle(node, pseudo || null);
    if (pseudo && (style.content === 'none' || style.content === 'normal')) return [];
    return [{ node: label(node) + pseudo, paint: [style.backgroundColor, style.backgroundImage, style.boxShadow].join(' | ') }];
  }));

  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const intersect = (one, two) => ({ left: Math.max(one.left, two.left), top: Math.max(one.top, two.top),
    right: Math.min(one.right, two.right), bottom: Math.min(one.bottom, two.bottom) });
  const area = (box) => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
  let saved = null;

  /**
   * Each text rectangle's part to read: `shown` (on screen, inside every clipping ancestor), or
   * `hidden` when an overflow: hidden or clip ancestor cuts it away (it is not painted), or
   * `partial` when the screen or a scrolling panel cuts some of it off (it needs another scroll).
   */
  const parts = (element) => {
    const clips = [];
    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement;
      node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const box = node.getBoundingClientRect();
      const left = box.left + node.clientLeft;
      const top = box.top + node.clientTop;
      clips.push({ scrolls: /auto|scroll/.test(style.overflowX + style.overflowY),
        box: { left, top, right: left + node.clientWidth, bottom: top + node.clientHeight } });
    }
    const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    return textRects(element).map((rect) => {
      let painted = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      for (const clip of clips.filter(({ scrolls }) => !scrolls)) painted = intersect(painted, clip.box);
      if (area(painted) < 1) return { hidden: true };
      let shown = intersect(painted, screen);
      for (const clip of clips.filter(({ scrolls }) => scrolls)) shown = intersect(shown, clip.box);
      return { shown, partial: area(shown) < area(painted) - 0.5 };
    });
  };

  globalThis.renderContrastPixels = {
    /**
     * Hides every glyph without moving anything, so a screenshot shows only the ground. Hiding sets
     * color: transparent, which also clears any paint drawn from currentColor, so it gives back,
     * for each sample index in `indices`, the nodes whose ground paint changed (review B1).
     */
    hide(indices = []) {
      const before = indices.map(groundPaint);
      const style = document.createElement('style');
      style.dataset.renderContrast = '';
      style.textContent = '*, *::before, *::after, *::marker { color: transparent !important; ' +
        '-webkit-text-fill-color: transparent !important; text-shadow: none !important; ' +
        'text-decoration-color: transparent !important; caret-color: transparent !important; transition: none !important; }';
      document.head.append(style);
      return indices.map((index, at) => {
        const now = groundPaint(index);
        return [...new Set(before[at].flatMap(({ node, paint }, part) => (now[part]?.paint === paint ? [] : [node])))];
      });
    },
    show() {
      for (const style of document.querySelectorAll('style[data-render-contrast]')) style.remove();
      for (const animation of document.getAnimations()) if (animation instanceof globalThis.CSSTransition) animation.finish();
    },
    /** Saves every scroll position the element's ancestry holds, centres the element and gives its parts. */
    async place(index) {
      const element = elements[index];
      saved = { x: scrollX, y: scrollY, nodes: ancestry(element).map((node) => [node, node.scrollLeft, node.scrollTop]) };
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await frames();
      return parts(element);
    },
    /**
     * Centres text rectangle `rect` in each scrolling ancestor, innermost first, then in the window,
     * and gives the parts again. A panel that scrolls can cut off lines of text taller than it,
     * which a window scroll alone never brings into view (round 5, R-scroll). Sideways scrolls are
     * made only where a box cuts the rectangle off sideways.
     */
    async centre(index, rect) {
      const element = elements[index];
      if (!textRects(element)[rect]) return parts(element);
      for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement;
        node = node.parentElement) {
        const style = getComputedStyle(node);
        if (!/auto|scroll/.test(style.overflowX + style.overflowY)) continue;
        const box = textRects(element)[rect];
        const outer = node.getBoundingClientRect();
        const left = outer.left + node.clientLeft;
        const top = outer.top + node.clientTop;
        const sideways = box.left < left || box.right > left + node.clientWidth;
        node.scrollBy({ left: sideways ? (box.left + box.right) / 2 - (left + node.clientWidth / 2) : 0,
          top: (box.top + box.bottom) / 2 - (top + node.clientHeight / 2), behavior: 'instant' });
      }
      const box = textRects(element)[rect];
      const sideways = box.left < 0 || box.right > innerWidth;
      window.scrollBy({ left: sideways ? (box.left + box.right - innerWidth) / 2 : 0,
        top: (box.top + box.bottom - innerHeight) / 2, behavior: 'instant' });
      await frames();
      return parts(element);
    },
    async restore() {
      if (!saved) return;
      for (const [node, left, top] of saved.nodes) node.scrollTo({ left, top, behavior: 'instant' });
      window.scrollTo({ left: saved.x, top: saved.y, behavior: 'instant' });
      saved = null;
      await frames();
    },
  };
}

/** The script measureContrast evaluates in the page. */
export const CONTRAST_SAMPLER_SOURCE = `(${installSampler})(${JSON.stringify(CONTRAST_SAMPLE_FORMAT)})`;

/** The opaque pixels of an 8-bit RGB or RGBA, non-interlaced PNG, as a screenshot gives it. */
export function decodePng(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || !channels || png[28] !== 0) throw new Error('Expected an 8-bit RGB or RGBA, non-interlaced PNG.');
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
  const pixel = (x, y) => {
    const line = rows[y];
    const at = x * channels;
    if (channels === 4 && line[at + 3] !== 255) throw new Error('A screenshot pixel is not opaque.');
    return { r: line[at], g: line[at + 1], b: line[at + 2], alpha: 1 };
  };
  return { width, height, pixel };
}

/**
 * The lowest ratio of the sample's text colour against every ground pixel behind its text, with
 * all glyphs hidden: the element is scrolled into view, each text rectangle read where it is
 * painted, and the page's scroll positions put back. Refuses text it cannot bring on screen.
 */
async function pixelReading(page, sample) {
  let lowest = null;
  const read = async (shown) => {
    const left = Math.max(0, Math.floor(Math.min(...shown.map((box) => box.left))));
    const top = Math.max(0, Math.floor(Math.min(...shown.map((box) => box.top))));
    const right = Math.ceil(Math.max(...shown.map((box) => box.right)));
    const bottom = Math.ceil(Math.max(...shown.map((box) => box.bottom)));
    const image = decodePng(await page.screenshot({ clip: { x: left, y: top, width: right - left, height: bottom - top },
      scale: 'css', caret: 'hide' }));
    for (const box of shown) {
      for (let y = Math.ceil(box.top); y < Math.floor(box.bottom); y += 1) {
        for (let x = Math.ceil(box.left); x < Math.floor(box.right); x += 1) {
          if (x - left >= image.width || y - top >= image.height) continue;
          const ground = image.pixel(x - left, y - top);
          const ratio = contrastRatio(sample.color, ground);
          if (!lowest || ratio < lowest.ratio) lowest = { ratio, ground };
        }
      }
    }
  };
  let found = await page.evaluate((index) => globalThis.renderContrastPixels.place(index), sample.index);
  try {
    const done = new Set(found.flatMap((part, rect) => (part.hidden ? [rect] : [])));
    for (let attempt = 0; done.size < found.length; attempt += 1) {
      const ready = found.flatMap((part, rect) => (!done.has(rect) && !part.hidden && !part.partial && area(part.shown) ? [rect] : []));
      if (ready.length) {
        await read(ready.map((rect) => found[rect].shown));
        for (const rect of ready) done.add(rect);
      }
      const next = found.findIndex((part, rect) => !done.has(rect) && !part.hidden);
      if (next === -1) break;
      if (attempt > found.length) {
        throw unreadableError(['some of the text could not be brought on screen to read its ground from pixels']);
      }
      found = await page.evaluate(({ index, rect }) => globalThis.renderContrastPixels.centre(index, rect),
        { index: sample.index, rect: next });
    }
  } finally {
    await page.evaluate(() => globalThis.renderContrastPixels.restore());
  }
  if (!lowest) throw unreadableError(['none of the text is painted on screen, so its ground could not be read from pixels']);
  return { ratio: lowest.ratio, ground: lowest.ground, method: 'pixels' };
}

function area(box) {
  return box ? Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top) : 0;
}

/**
 * A render check's contrast, measured in the page: installs renderContrastSample, runs `measure`
 * (the check's own page.evaluate, which returns `contrastSamples` from renderContrastSample), and
 * reduces the samples as withLowestContrast does, except that a ground the background colours
 * cannot give (an image, a painted pseudo-element or overlay, text not hit-tested on screen) is
 * read from screenshot pixels instead of refused (review N10). Opacity, a filter or a blend mode on
 * the text or an ancestor is still refused: those change the text too, which pixels of the ground
 * cannot show. So is a ground painted from the text colour (currentColor), which hiding the glyphs
 * for the screenshot would erase (review B1).
 */
export async function measureContrast(page, measure) {
  await page.evaluate(CONTRAST_SAMPLER_SOURCE);
  const measured = await measure();
  if (!measured || !Array.isArray(measured.contrastSamples)) return measured;
  const { rest, samples } = textSamples(measured);
  if (!samples) return { ...rest, minContrast: Infinity };
  const readings = [];
  const fromPixels = [];
  for (const sample of samples) {
    const { refused, pixels } = groundUnreadable(sample);
    if (refused.length) throw unreadableError(refused);
    if (pixels.length) fromPixels.push({ sample, unreadable: pixels });
    else readings.push({ ...layerReading(sample), sample });
  }
  if (fromPixels.length) {
    const changed = await page.evaluate((indices) => globalThis.renderContrastPixels.hide(indices),
      fromPixels.map(({ sample }) => sample.index));
    try {
      const erased = [...new Set(changed.flat())];
      if (erased.length) {
        throw unreadableError(erased.map((node) => `${node} paints its background from the text colour, which hiding ` +
          'the glyphs to read the ground from pixels would erase'));
      }
      for (const { sample, unreadable } of fromPixels) readings.push({ ...await pixelReading(page, sample), sample, unreadable });
    } finally {
      await page.evaluate(() => globalThis.renderContrastPixels.show());
    }
  }
  return lowestReading(rest, readings);
}
