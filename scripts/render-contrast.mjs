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
//
// Text a player cannot see is not read (0.6.3, #686 item 1): the hit tests count elements with
// pointer-events: none, and text that a painted element other than an ancestor still covers where
// its pixels are read (a scrim, the full-screen cycle transmission) is refused, naming that element.
// Paint an ancestor's ::before or ::after lays over the glyphs is read through, from the glyphs.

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

/** An SVG fill or stroke as the engine computes it: `none`, a paint server (`url(…)`) or a colour. */
const svgPaints = (value) => value !== 'none' && (value.startsWith('url(') || paints(value));

/**
 * Whether a node the hit test found paints anything at the text: its background colour or image, a
 * visible border, outline or shadow, an image, canvas or drawing, an SVG fill or stroke, its own text
 * at that point, or a painted ::before or ::after (#686 items 1 and 2). One faded to opacity 0, by
 * itself or an ancestor, paints nothing.
 */
function overlayPaints(overlay) {
  if (overlay.shown === 0) return false;
  return Boolean(overlay.image || paints(overlay.color) || (overlay.borders ?? []).some(paints) || overlay.shadow ||
    (overlay.outline && paints(overlay.outline)) || overlay.replaced || (overlay.svg ?? []).some(svgPaints) || overlay.text ||
    (overlay.pseudo ?? []).some((part) => part.image || paints(part.color)));
}

/** The painted ::before and ::after of the text's ancestors, any of which may lie over the glyphs. */
function ancestorPseudoPaint(sample) {
  return sample.layers.flatMap((layer) => (layer.pseudo ?? []).filter((part) => part.image || paints(part.color))
    .map((part) => `${layer.node}${part.pseudo}`));
}

/**
 * What stops one sample's ground being read from its background colours, as two lists: `refused`
 * (opacity, a filter, a blend mode or a mask on the text or an ancestor change the text as well as
 * its ground, so nothing measures it) and `pixels` (a background image, an inset box-shadow, a
 * backdrop-filter or clip-path, a painted pseudo-element or a painted non-ancestor at or above the
 * opaque ground, a positioned painted pseudo-element of an ancestor beyond it, or text not
 * hit-tested on screen, which a pixel reading can measure). Both empty: the ground is the
 * composited background colours (review N10).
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
    if (layer.mask) refused.push(`${layer.node} has a mask`);
  }
  const base = sample.layers.findIndex((layer) => colour(layer.color).alpha === 1);
  if (base === -1) pixels.push('no opaque background colour behind the text');
  const ground = base === -1 ? sample.layers : sample.layers.slice(0, base + 1);
  const paintedPseudo = (node, pseudo) => pseudo.filter((part) => part.image || paints(part.color))
    .map((part) => `${node}${part.pseudo} paints a background`);
  for (const layer of ground) {
    if (layer.image) pixels.push(`${layer.node} has a background image`);
    // Review N2: paint or a cut the background colours do not give.
    if (layer.inset) pixels.push(`${layer.node} has an inset box-shadow`);
    if (layer.backdrop) pixels.push(`${layer.node} has a backdrop-filter`);
    if (layer.clip) pixels.push(`${layer.node} has a clip-path`);
    pixels.push(...paintedPseudo(layer.node, layer.pseudo ?? []));
  }
  const top = base === -1 ? sample.layers.length : base;
  for (const overlay of sample.overlays ?? []) {
    if (!overlay.aboveText && overlay.aboveLayer > top) continue;
    if (overlayPaints(overlay)) {
      pixels.push(`${overlay.node} paints over the text or its ground`);
    }
  }
  // An outer ancestor's positioned ::before or ::after can paint over the text even beyond the opaque
  // ground (a static one lies beside its content); the pixel reading reads the glyphs through it.
  for (const layer of sample.layers.slice(base === -1 ? sample.layers.length : base + 1)) {
    pixels.push(...paintedPseudo(layer.node, (layer.pseudo ?? []).filter((part) => part.positioned)));
  }
  if (!sample.hitTested) pixels.push('the text was not hit-tested on screen, so overlays were not checked');
  return { refused: [...new Set(refused)], pixels: [...new Set(pixels)] };
}

/**
 * The painted elements lying over a text element, from what renderContrastAbove(element) found in
 * the page; empty when nothing painted covers it. A render waits for these to go, or names them,
 * before it reads the text where it rests.
 */
export function paintedAbove(found) {
  return [...new Set((found?.above ?? []).filter(overlayPaints).map((overlay) => overlay.node))];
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
    if (typeof measured.textlessReason !== 'string' || !measured.textlessReason.trim()) {
      throw new Error('A view declared textless must say why in `textlessReason`, which its evidence lists (#686 item 6).');
    }
    return { rest, samples: null };
  }
  if (!contrastSamples.length) {
    throw new Error('No text measured in this view, so its contrast was not checked. Measure its text, ' +
      'or declare `textless: true` with a `textlessReason` if the view has no text on purpose.');
  }
  return { rest, samples: contrastSamples.flatMap(withNested) };
}

/**
 * A sample and the samples of the controls nested in it (round 5 P2), whose text has the control's
 * ground; a sample with no text of its own is read through its controls alone (P3), and one with
 * neither is refused for that, by name.
 */
function withNested(sample) {
  const nested = Array.isArray(sample?.nested) ? sample.nested.flatMap(withNested) : [];
  if (sample?.format === CONTRAST_SAMPLE_FORMAT && sample.ownText === false) {
    if (!nested.length) throw unreadableError([`${sample.layers?.[0]?.node ?? 'the element'} has no text of its own to read`]);
    return nested;
  }
  return [sample, ...nested];
}

/**
 * A render check's page measurement with its `contrastSamples` (each from renderContrastSample)
 * replaced by `minContrast`, the lowest ratio to two decimals, and the sample that gave it. A
 * measurement without samples, such as a missing view, passes through unchanged.
 *
 * No text measured is refused (review N10): it used to score Infinity and pass, so a view whose
 * text selectors matched nothing passed its contrast check. A view with no text on purpose says
 * so with `textless: true` and a `textlessReason`, and gets Infinity. A ground its background
 * colours cannot give is refused here; measureContrast reads it from pixels.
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
 * an image, its painted ::before and ::after, opacity, filter, blend mode, mask, inset shadow,
 * backdrop-filter and clip-path), the elements that are not ancestors at points along each line of
 * its text (pointer-events: none counted), whether that hit test could be made, and a sample for
 * each enabled control nested in it. `globalThis.renderContrastPixels` serves measureContrast's
 * pixel readings.
 */
function installSampler(format) {
  const elements = [];
  const painters = [];
  // Each sample as renderContrastSample gave it, by index (0.6.4, #530 review N5 H8).
  const issued = [];
  const label = (node) => node.tagName.toLowerCase() + (node.id ? `#${node.id}` : '') +
    [...node.classList].slice(0, 2).map((name) => `.${name}`).join('');
  const pseudoPaint = (node) => ['::before', '::after'].flatMap((pseudo) => {
    const style = getComputedStyle(node, pseudo);
    if (style.content === 'none' || style.content === 'normal') return [];
    return [{ pseudo, color: style.backgroundColor, image: style.backgroundImage !== 'none', positioned: style.position !== 'static' }];
  });
  const REPLACED = new Set(['img', 'svg', 'canvas', 'video', 'iframe', 'object', 'embed', 'input', 'select', 'textarea', 'meter', 'progress']);
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  /** A node's own paint, as computed strings and flags; the module decides in Node what paints. */
  const paint = (node) => {
    const style = getComputedStyle(node);
    const tag = node.tagName.toLowerCase();
    const svg = node instanceof SVGElement && tag !== 'svg' ? [style.fill, style.stroke] : [];
    // The node's effective opacity: an overlay faded to 0 (a finished transmission) paints nothing.
    let shown = 1;
    for (let at = node; at instanceof Element; at = at.parentElement) shown *= Number(getComputedStyle(at).opacity);
    return { node: label(node), color: style.backgroundColor, image: style.backgroundImage !== 'none', pseudo: pseudoPaint(node),
      shown,
      borders: SIDES.filter((side) => !/none|hidden/.test(style[`border${side}Style`]) && parseFloat(style[`border${side}Width`]) > 0)
        .map((side) => style[`border${side}Color`]),
      outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 ? style.outlineColor : null,
      shadow: style.boxShadow !== 'none', replaced: REPLACED.has(tag), svg };
  };
  /** Whether a text node of `node`'s own (not a descendant's) has a line box at x, y. */
  const ownTextAt = (node, x, y) => [...node.childNodes].some((child) => {
    if (child.nodeType !== Node.TEXT_NODE || !child.data.trim()) return false;
    const range = document.createRange();
    range.selectNodeContents(child);
    return [...range.getClientRects()].some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
  });
  /**
   * The stacks at `points`, top first, with every element hit-testable for the moment: an overlay
   * with pointer-events: none (the cycle transmission, a scrim) paints but elementsFromPoint skips it
   * (0.6.2 release F1, review N2 P6).
   */
  const stacksAt = (points) => {
    const style = document.createElement('style');
    style.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
    document.head.append(style);
    try {
      return points.map(([x, y]) => document.elementsFromPoint(x, y));
    } finally {
      style.remove();
    }
  };
  /** Points along the middle of a line's part on screen, at most 24 px apart (review N2 P10). */
  const linePoints = (rect) => {
    const left = Math.max(rect.left, 0);
    const right = Math.min(rect.right, innerWidth);
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, innerHeight);
    if (right - left < 1 || bottom - top < 1) return null;
    const count = Math.min(40, Math.max(1, Math.ceil((right - left) / 24)));
    return Array.from({ length: count }, (_, at) => [left + (right - left) * (at + 0.5) / count, (top + bottom) / 2]);
  };
  /**
   * Points across a line's whole box on screen, not only its middle: along a row 1 px inside its top,
   * its middle and a row 1 px inside its bottom. A pinned bar whose edge reaches a line's box while
   * its middle is clear would otherwise be read as the text's ground (0.6.3 run 16, 3.56:1).
   */
  const boxPoints = (rect) => {
    const middle = linePoints(rect);
    if (!middle) return null;
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, innerHeight);
    const rows = bottom - top > 2 ? [top + 1, bottom - 1] : [];
    return [...middle, ...rows.flatMap((y) => middle.map(([x]) => [x, y]))];
  };
  /**
   * The line boxes of the element's own text, one rectangle per run of a line. Only text nodes
   * count, never the boxes of elements inside it: a checkbox, field or heading border inside a
   * label or block is not the ground behind its text (round 5, P-rect). Text inside a control
   * nested in the element (a button, select, option or textarea) has that control's ground, so it
   * is left to a sample of its own.
   */
  const CONTROLS = 'button, select, option, textarea';
  /**
   * A select or textarea shows its text in its content box, not in text nodes of its own. Where a
   * rounded corner reaches into that box (WebKit rounds a select by 5 px), the box is narrowed
   * clear of it, since the page behind the corner is not under the text.
   */
  const contentBox = (element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const corner = (side) => Math.max(...['Top', 'Bottom'].map((edge) => parseFloat(style[`border${edge}${side}Radius`]) || 0));
    const inset = (side) => {
      const edge = parseFloat(style[`border${side}Width`]) + parseFloat(style[`padding${side}`]);
      return side === 'Left' || side === 'Right' ? Math.max(edge, corner(side)) : edge;
    };
    const left = box.left + inset('Left');
    const top = box.top + inset('Top');
    const width = box.width - inset('Left') - inset('Right');
    const height = box.height - inset('Top') - inset('Bottom');
    return width > 0 && height > 0 ? [new DOMRect(left, top, width, height)] : [];
  };
  /**
   * A run of text is laid out in a line box as tall as its line height, centred on the glyph box a
   * range reports. Where the line height is below the font's own height the glyph box runs past the
   * line box, over whatever lies beside the line: a probe of a record's divider read it as the text's
   * ground, and in WebKit named the next record as covering the text. (That probe was a candidate cause
   * of the 0.6.3 3.56:1 readings, not their cause: the #681 history lines have line height 1.5, so the
   * trim does not apply to them, and run 16's GM range reading went with the line-edge fix 0bb62cc57.) The
   * rectangle is trimmed to the line box; a line height of `normal`, or one at least the glyph box's
   * height, leaves it as it is. The box read is never less than 0.8 of the font size (0.6.4, #530 review
   * N2): below that a centred box cuts into the glyphs' x-height band, and the ground under their strokes
   * would go unread.
   */
  const lineBox = (rect, parent) => {
    const style = getComputedStyle(parent);
    const lineHeight = parseFloat(style.lineHeight);
    if (!Number.isFinite(lineHeight) || lineHeight <= 0) return rect;
    const height = Math.max(lineHeight, 0.8 * parseFloat(style.fontSize));
    if (!(height < rect.height)) return rect;
    return new DOMRect(rect.left, rect.top + (rect.height - height) / 2, rect.width, height);
  };
  const textRects = (element) => {
    if (element.matches('select, textarea')) return contentBox(element);
    const rects = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.data.trim()) continue;
      const control = text.parentElement?.closest(CONTROLS);
      if (control && control !== element && element.contains(control)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => lineBox(rect, text.parentElement)));
    }
    return rects;
  };
  /**
   * Scrolls a box back to `left`, `top`. WebKit can ignore an instant scrollTo on a box at that point
   * (0.6.3, WebKit 2336), so the positions are also set directly where it left them elsewhere.
   */
  const scrollBack = (node, left, top) => {
    node.scrollTo({ left, top, behavior: 'instant' });
    if (node.scrollLeft !== left) node.scrollLeft = left;
    if (node.scrollTop !== top) node.scrollTop = top;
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
      const mask = [style.maskImage, style.webkitMaskImage].some((value) => value && value !== 'none');
      return { ...paint(node), opacity: Number(style.opacity), filter: style.filter !== 'none',
        blend: style.mixBlendMode !== 'normal', mask, inset: /\binset\b/.test(style.boxShadow),
        backdrop: [style.backdropFilter, style.webkitBackdropFilter].some((value) => value && value !== 'none'),
        clip: style.clipPath !== 'none' };
    });
    const lines = textRects(element).map(linePoints);
    let hitTested = lines.length > 0 && lines.every(Boolean);
    const points = lines.filter(Boolean).flat();
    const overlays = new Map();
    stacksAt(points).forEach((stack, point) => {
      const self = stack.findIndex((node) => element.contains(node));
      if (self === -1) {
        hitTested = false;
        return;
      }
      stack.forEach((node, at) => {
        if (element.contains(node) || ancestors.includes(node)) return;
        const beneath = stack.slice(at + 1).find((other) => ancestors.includes(other));
        const aboveLayer = beneath ? ancestors.indexOf(beneath) : ancestors.length;
        const seen = overlays.get(node);
        overlays.set(node, { ...(seen ?? paint(node)), aboveText: (seen?.aboveText ?? false) || at < self,
          aboveLayer: Math.min(seen?.aboveLayer ?? aboveLayer, aboveLayer),
          text: (seen?.text ?? false) || ownTextAt(node, points[point][0], points[point][1]) });
      });
    });
    painters.push([...ancestors, ...element.querySelectorAll('*'), ...overlays.keys()]);
    const index = elements.push(element) - 1;
    // Controls nested in the element, enabled and shown, each with a sample of its own (round 5 P2);
    // a control inside another is left to that control's sample.
    const nested = [...element.querySelectorAll(CONTROLS)].filter((control) => control.tagName !== 'OPTION' &&
      !control.disabled && control.getClientRects().length && control.parentElement.closest(CONTROLS) === element.closest(CONTROLS))
      .map((control) => globalThis.renderContrastSample(control));
    const sample = { format, index, color: getComputedStyle(element).color, layers, overlays: [...overlays.values()], hitTested,
      ownText: textRects(element).length > 0, ...(nested.length ? { nested } : {}) };
    issued[index] = JSON.stringify(sample);
    return sample;
  };

  /**
   * The paint each node behind, inside or over the sample's text gives it, as computed strings by
   * part (#686 item 3, round 3 B1-a and B1-b): background, inset shadow, border, outline, and an
   * SVG fill or stroke, for each node and its ::before and ::after, and the ::first-line and
   * ::first-letter of the text and its ancestors. Only nodes whose box meets the text count (a
   * select's own arrow lies beside it); an ancestor's outer shadow lies outside its box, so only
   * inset shadows count there; an SVG inside the text is foreground, like the glyphs.
   */
  const groundNodes = (index, over = new Set()) => {
    const element = elements[index];
    const ancestors = ancestry(element);
    const rects = textRects(element);
    // Boxes that only touch (WebKit puts a select 0.01 px into the text before it) do not meet. An
    // element lying over the text (a pinned ticker) is not its ground: a line it covers is read only
    // once centred clear of it, or refused, so its paint, and its content's, does not count here.
    const meets = (node) => ancestors.includes(node) || (![...over].some((cover) => cover.contains(node)) &&
      [...node.getClientRects()].some((box) => rects.some((rect) =>
        box.left < rect.right - 0.5 && box.right > rect.left + 0.5 && box.top < rect.bottom - 0.5 && box.bottom > rect.top + 0.5)));
    return { nodes: painters[index].filter(meets) };
  };
  /** The paint of each of `nodes` (from groundNodes), by node, pseudo-element and part. */
  const groundPaint = (index, nodes) => {
    const element = elements[index];
    const ancestors = ancestry(element);
    const parts = (node, pseudo, at) => {
      const style = getComputedStyle(node, pseudo || null);
      if ((pseudo === '::before' || pseudo === '::after') && (style.content === 'none' || style.content === 'normal')) return [];
      const shadow = ancestors.includes(node) ? style.boxShadow.split(/,(?![^(]*\))/).filter((part) => /\binset\b/.test(part)).join(',')
        : style.boxShadow;
      const found = [['background', `${style.backgroundColor} | ${style.backgroundImage} | ${shadow}`]];
      const borders = SIDES.filter((side) => !/none|hidden/.test(style[`border${side}Style`]) && parseFloat(style[`border${side}Width`]) > 0);
      if (borders.length) found.push(['border', borders.map((side) => style[`border${side}Color`]).join(' ')]);
      if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) found.push(['outline', style.outlineColor]);
      if (node instanceof SVGElement && !element.contains(node)) found.push(['fill', style.fill], ['stroke', style.stroke]);
      return found.map(([part, paint]) => ({ key: `${at}${pseudo} ${part}`, node: label(node) + pseudo, part, paint }));
    };
    return nodes.flatMap((node, at) => [
      ...['', '::before', '::after'].flatMap((pseudo) => parts(node, pseudo, at)),
      ...(ancestors.includes(node) ? ['::first-line', '::first-letter'].flatMap((pseudo) => parts(node, pseudo, at)) : []),
    ]);
  };

  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const intersect = (one, two) => ({ left: Math.max(one.left, two.left), top: Math.max(one.top, two.top),
    right: Math.min(one.right, two.right), bottom: Math.min(one.bottom, two.bottom) });
  const area = (box) => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
  let saved = null;
  let paused = [];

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

  /**
   * The elements above the text, not ancestors or its own content, at points along each part of its
   * lines now on screen, each with its paint and whether its own text is at a point (#686 item 1).
   */
  /** The elements, not ancestors or the text's own content, that lie over the text where it now is. */
  const overNodes = (element) => {
    const ancestors = ancestry(element);
    const points = textRects(element).map(linePoints).filter(Boolean).flat();
    const over = new Set();
    for (const stack of stacksAt(points)) {
      const self = stack.findIndex((node) => element.contains(node));
      for (const node of stack.slice(0, Math.max(self, 0))) if (!element.contains(node) && !ancestors.includes(node)) over.add(node);
    }
    return over;
  };
  const above = (element, rects = null) => {
    const ancestors = ancestry(element);
    const points = textRects(element).flatMap((rect, at) => (rects && !rects.includes(at) ? [] : [boxPoints(rect)]))
      .filter(Boolean).flat();
    const found = new Map();
    stacksAt(points).forEach((stack, at) => {
      const self = stack.findIndex((node) => element.contains(node));
      for (const node of stack.slice(0, Math.max(self, 0))) {
        if (element.contains(node) || ancestors.includes(node)) continue;
        const seen = found.get(node) ?? paint(node);
        found.set(node, { ...seen, text: seen.text || ownTextAt(node, points[at][0], points[at][1]) });
      }
    });
    return [...found.values()];
  };
  const marked = (name) => document.querySelectorAll(`[${name}]`);
  /**
   * For a render deciding, in the same evaluate that samples its text, which text it can read where
   * it rests (#530 item 10): whether every line of the element's own text is on screen, and the
   * elements above it with their paint, for paintedAbove in Node.
   */
  globalThis.renderContrastAbove = (element) => {
    const lines = textRects(element).map(linePoints);
    return { onScreen: lines.length > 0 && lines.every(Boolean), above: above(element) };
  };

  globalThis.renderContrastPixels = {
    /**
     * Hides every glyph without moving anything, so a screenshot shows only the ground. Until 0.6.3
     * hiding set color: transparent, which also cleared any paint drawn from currentColor (review
     * B1); it now changes only the fill colour, so that paint stays. It still gives back, for each
     * sample index in `indices`, the nodes whose ground paint changed, which the reading refuses.
     */
    hide(indices = []) {
      // A transition caught mid-way would read as changed paint once transitions are turned off.
      for (const animation of document.getAnimations()) if (animation instanceof globalThis.CSSTransition) animation.finish();
      // Several screenshots of one place must show the same frame. The frame is held before the
      // paint snapshot: WebKit moves a composited animation (the DRADIS plot's turning rig) to the
      // held time when it is paused, which would otherwise read as a node moving (0.6.3 run 4).
      paused = document.getAnimations().filter((animation) => animation.playState === 'running');
      for (const animation of paused) animation.pause();
      const over = indices.map((index) => overNodes(elements[index]));
      const ground = indices.map((index, at) => groundNodes(index, over[at]));
      const before = indices.map((index, at) => groundPaint(index, ground[at].nodes));
      const style = document.createElement('style');
      style.dataset.renderContrast = '';
      // The glyphs are hidden through their fill colour alone (0.6.3): every colour stays, so paint
      // drawn from currentColor (a select's arrow, a tint, a border, a plot's frames and svg) stays
      // as a player sees it. A marker takes only `color`, which paints nothing else; SVG text is
      // hidden through its fill and stroke opacity, which the paint snapshot does not compare.
      style.textContent = '*::marker { color: transparent !important; } ' +
        'text, tspan, textPath { fill-opacity: 0 !important; stroke-opacity: 0 !important; } ' +
        // ::first-line and ::first-letter inherit the fill colour; naming them here would override the
        // sentinel colours below in WebKit.
        '*, *::before, *::after, *::marker, *::placeholder { ' +
        '-webkit-text-fill-color: transparent !important; -webkit-text-stroke-color: transparent !important; ' +
        'text-shadow: none !important; text-emphasis-color: transparent !important; ' +
        'text-decoration-color: transparent !important; caret-color: transparent !important; transition: none !important; } ' +
        // Reading through paint above the text (#686 item 1): one sample's glyphs in two sentinel
        // colours with its ancestors' ::before and ::after hidden, then in its own colour.
        // Only the fill colour changes, so paint the sample draws from its own colour stays put.
        '[data-render-contrast-glyphs="a"], [data-render-contrast-glyphs="a"] * { ' +
        '-webkit-text-fill-color: rgb(255, 0, 255) !important; } ' +
        '[data-render-contrast-glyphs="b"], [data-render-contrast-glyphs="b"] * { ' +
        '-webkit-text-fill-color: rgb(0, 255, 0) !important; } ' +
        // The text's own colour is written into a rule of the module's own (glyphs), not onto the
        // element's style, which a page may rewrite while the glyphs are read (0.6.3 run 18).
        '[data-render-contrast-veil]::before, [data-render-contrast-veil]::after { visibility: hidden !important; }';
      document.head.append(style);
      // Each node is compared with itself, part by part, on the nodes that met the text before the
      // hiding (0.6.3 run 4: a positional comparison misaligned once one node dropped out).
      return indices.map((index, at) => {
        const now = new Map(groundPaint(index, ground[at].nodes).map((entry) => [entry.key, entry.paint]));
        const seen = new Set();
        return before[at].filter(({ key, paint }) => now.get(key) !== paint).map(({ node, part }) => ({ node, part }))
          .filter(({ node, part }) => !seen.has(`${node} ${part}`) && seen.add(`${node} ${part}`));
      });
    },
    show() {
      for (const style of document.querySelectorAll('style[data-render-contrast]')) style.remove();
      for (const animation of paused) animation.play();
      paused = [];
      for (const animation of document.getAnimations()) if (animation instanceof globalThis.CSSTransition) animation.finish();
    },
    /** The node of each of `samples` that is not as renderContrastSample gave it. */
    changed(samples) {
      return samples.flatMap((sample) => (issued[sample?.index] === JSON.stringify(sample) ? []
        : [sample?.layers?.[0]?.node ?? 'a sample']));
    },
    /** Saves every scroll position the element's ancestry holds, centres the element and gives its parts. */
    async place(index) {
      const element = elements[index];
      // Placed again after a failed read, before restore: keep the positions the page had before the
      // first place, or restore would put back the scrolled ones (the #692 notice region, base runs).
      saved ??= { x: scrollX, y: scrollY, nodes: ancestry(element).map((node) => [node, node.scrollLeft, node.scrollTop]) };
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      // scrollIntoView also scrolls overflow: hidden boxes, which no player can (round 5 Q1d): put
      // those back, so text such a box has run on past stays out of reach.
      for (const [node, left, top] of saved.nodes) {
        const style = getComputedStyle(node);
        if (node !== document.documentElement && node !== document.body && !/auto|scroll/.test(style.overflowX + style.overflowY)) {
          scrollBack(node, left, top);
        }
      }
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
    /** For each listed text rectangle, the elements that paint above it where it is now read. */
    covering(index, rects) {
      return rects.map((rect) => above(elements[index], [rect]));
    },
    /**
     * Shows one sample's glyphs as `mode`: `a` or `b`, a sentinel colour with its ancestors'
     * ::before and ::after hidden; `text`, its own colour `color` with everything else in place;
     * `off`, hidden again like every other glyph.
     */
    async glyphs(index, mode, color) {
      for (const node of marked('data-render-contrast-glyphs')) node.removeAttribute('data-render-contrast-glyphs');
      for (const node of marked('data-render-contrast-veil')) node.removeAttribute('data-render-contrast-veil');
      for (const rule of document.querySelectorAll('style[data-render-contrast-text]')) rule.remove();
      if (mode !== 'off') {
        const element = elements[index];
        element.setAttribute('data-render-contrast-glyphs', mode);
        if (mode === 'text') {
          const rule = document.createElement('style');
          rule.dataset.renderContrast = '';
          rule.dataset.renderContrastText = '';
          rule.textContent = '[data-render-contrast-glyphs="text"], [data-render-contrast-glyphs="text"] * { ' +
            `-webkit-text-fill-color: ${color} !important; }`;
          document.head.append(rule);
        } else for (const node of ancestry(element)) node.setAttribute('data-render-contrast-veil', '');
      }
      await frames();
    },
    /**
     * Whether the element's glyphs are drawn in the colour `mode` gives them (the sentinel, or `color`
     * for `text`), checked after each glyph screenshot: a page that re-renders the element meanwhile can
     * drop what the module set, and the screenshot would then show glyphs that are not the ones meant.
     */
    glyphsShown(index, mode, color) {
      const probe = document.createElement('i');
      probe.style.color = mode === 'a' ? 'rgb(255, 0, 255)' : mode === 'b' ? 'rgb(0, 255, 0)' : color;
      document.body.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      const element = elements[index];
      return element.getAttribute('data-render-contrast-glyphs') === mode && getComputedStyle(element).webkitTextFillColor === want;
    },
    /** The parts of the element's text where they lie now, to check that the page has not moved them. */
    where(index) {
      return parts(elements[index]);
    },
    /** The element's text now, to check that a clock or countdown in it has not changed between screenshots. */
    content(index) {
      return elements[index].textContent;
    },
    /** Whether the element is still in the page, which a re-render may have replaced it in. */
    connected(index) {
      return elements[index].isConnected;
    },
    async restore() {
      if (!saved) return;
      for (const [node, left, top] of saved.nodes) scrollBack(node, left, top);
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
 * Only glyph pixels the two sentinel colours show fully covered are read through paint: an engine
 * antialiases a glyph's edge differently for different text colours, so a part-covered pixel's
 * sentinel coverage is not the text's own.
 */
const STRONG_GLYPH = 0.98;
/** WCAG's AA minimum for body text, the lowest any render accepts: a pixel reading below it is read again. */
const CONFIRM_BELOW = 4.5;
/**
 * A low pixel reading is kept only when it and the next reading agree: their ratios within
 * AGREE_WITHIN of each other, the lower kept. The same frame screenshotted twice gives the same
 * pixels and so the same ratio; 0.1 leaves room only for a glyph edge antialiased a little
 * differently after the text is placed again, and cannot carry a reading across a render's 3:1 or
 * 4.5:1 line by more than 0.1, since the lower of the two is kept. A ground that reads differently
 * by more than that is not one steady ground but paint that changes while it is read.
 */
const AGREE_WITHIN = 0.1;
/** The most pixel readings of one sample taken to find two in a row that agree. */
const READS_MAX = 3;
/**
 * How far, in 8-bit levels, a glyph pixel's effective colour may stray from the text colour before
 * paint above it is named: WebKit draws dark text a few levels lighter than a sentinel colour's full
 * coverage gives (black text read 3 to 8 where the sentinels showed full cover). A layer over the
 * glyphs that moves them less than this changes the ratio by a few percent at most.
 */
const THROUGH_TOLERANCE = 16;
/**
 * How long a page may keep moving or replacing the text while its ground is read before the text is
 * refused, and the pause before each new try. The console's landmark follow brings its heading back
 * on screen for up to 15 s after a route mounts, which scrolled the text away between the sampler's
 * scroll and its screenshot (0.6.3 run 10, WebKit), and a panel that re-renders replaces the sampled
 * element (run 11, Blacksmith): the page is sampled afresh until it holds still, rather than read at
 * the text's old place or refused as having no text on screen. Each run of moves is bounded from its
 * own start, since a long measurement may meet one late (run 13).
 */
const MOVE_LIMIT_MS = 16_000;
const MOVE_PAUSE_MS = 250;

/** The page replaced the text while its ground was read: the page is sampled again. */
function movedError() {
  return Object.assign(new Error('The page replaced the text while its ground was read.'), { moved: true });
}

/** The refusal once the page has kept moving or replacing the text for MOVE_LIMIT_MS. */
function keptMovingError() {
  return unreadableError(['the page moved the text while its ground was read, so the pixels did not show its ground']);
}

/**
 * The lowest ratio of the sample's text colour against every ground pixel behind its text, with
 * all glyphs hidden: the element is scrolled into view, each text rectangle read where it is
 * painted, and the page's scroll positions put back. Refuses text it cannot bring on screen, and
 * text that a painted element other than an ancestor covers where it is read (#686 item 1).
 *
 * Where an ancestor paints a ::before or ::after, that paint may lie over the glyphs, which changes
 * the text as well as its ground (review N1, P2). The glyphs are then shown in two sentinel
 * colours with those pseudo-elements hidden, which gives each pixel's glyph coverage, and in their
 * own colour with everything in place. A pixel's effective text colour is the ground plus the glyph
 * pixel's difference from it divided by the coverage: the text colour itself where nothing lies
 * over the glyphs, and the colour through the paint where something does. Where it differs from the
 * text colour, the reading is each strong glyph pixel's effective colour against its own ground,
 * and the paint is named.
 */
async function pixelReading(page, sample, stall) {
  let lowest = null;
  const through = ancestorPseudoPaint(sample);
  const above = new Set();
  let unchecked = false;
  // Whether the lines being read gave a reading through paint lower than the ground's own once already.
  let confirmed = false;
  // Each reading through paint dropped for coming out lower than the ground's own, for the evidence: with
  // the ground's own reading it came with and the reading the fresh screenshots gave.
  const dropped = [];
  const shot = async (clip) => decodePng(await page.screenshot({ clip, scale: 'css', caret: 'hide' }));
  const where = () => page.evaluate((index) => globalThis.renderContrastPixels.where(index), sample.index);
  const same = (one, two) => Boolean(one && two) && ['left', 'top', 'right', 'bottom'].every((side) => Math.abs(one[side] - two[side]) < 0.5);
  /**
   * Reads the listed rects' ground and gives true, or gives false without keeping any reading when
   * the page has moved the text since the rects were found, since the pixels then show its old place,
   * or when something painted has come to lie over them while they were read, since the pixels then
   * show it as the glyphs or their ground (0.6.3 run 17: an error notice came up over the text
   * between the sentinel screenshots and the one in its own colour, and read 1.04:1).
   */
  const read = async (rects) => {
    const shown = rects.map((rect) => found[rect].shown);
    const left = Math.max(0, Math.floor(Math.min(...shown.map((box) => box.left))));
    const top = Math.max(0, Math.floor(Math.min(...shown.map((box) => box.top))));
    const right = Math.ceil(Math.max(...shown.map((box) => box.right)));
    const bottom = Math.ceil(Math.max(...shown.map((box) => box.bottom)));
    const clip = { x: left, y: top, width: right - left, height: bottom - top };
    // A clock or countdown in the text that ticks between the glyph screenshots leaves pixels where the
    // old digits had ink showing only the ground, read through paint as the text's colour (0.6.3 run 17,
    // 1:1): the text is read again once its content holds still.
    const content = () => page.evaluate((index) => globalThis.renderContrastPixels.content(index), sample.index);
    const said = through.length ? await content() : null;
    const image = await shot(clip);
    const glyphs = {};
    if (through.length) {
      let drawn = true;
      for (const mode of ['a', 'b', 'text']) {
        await page.evaluate(({ index, mode, color }) => globalThis.renderContrastPixels.glyphs(index, mode, color),
          { index: sample.index, mode, color: sample.color });
        glyphs[mode] = await shot(clip);
        // The glyphs must still be drawn as set when the screenshot is taken, or it shows other glyphs.
        drawn &&= await page.evaluate(({ index, mode, color }) => globalThis.renderContrastPixels.glyphsShown(index, mode, color),
          { index: sample.index, mode, color: sample.color });
      }
      await page.evaluate((index) => globalThis.renderContrastPixels.glyphs(index, 'off'), sample.index);
      if (!drawn) return false;
      if ((await content()) !== said) return false;
    }
    const plain = [];
    const throughPaint = [];
    for (const box of shown) {
      for (let y = Math.ceil(box.top); y < Math.floor(box.bottom); y += 1) {
        for (let x = Math.ceil(box.left); x < Math.floor(box.right); x += 1) {
          if (x - left >= image.width || y - top >= image.height) continue;
          const ground = image.pixel(x - left, y - top);
          plain.push({ ratio: contrastRatio(sample.color, ground), ground });
          if (!through.length) continue;
          const [a, b, text] = ['a', 'b', 'text'].map((mode) => glyphs[mode].pixel(x - left, y - top));
          // Each channel's own coverage: an engine may antialias text per subpixel.
          const coverage = Object.fromEntries(['r', 'g', 'b'].map((channel) => [channel, Math.abs(a[channel] - b[channel]) / 255]));
          if (Math.min(coverage.r, coverage.g, coverage.b) < STRONG_GLYPH) continue;
          const effective = { alpha: 1 };
          for (const channel of ['r', 'g', 'b']) {
            effective[channel] = Math.min(255, Math.max(0, ground[channel] + (text[channel] - ground[channel]) / coverage[channel]));
          }
          const expected = composite(sample.color, ground);
          const strays = ['r', 'g', 'b'].some((channel) => Math.abs(effective[channel] - expected[channel]) > THROUGH_TOLERANCE);
          throughPaint.push({ ratio: contrastRatio(effective, ground), ground, strays });
        }
      }
    }
    const now = await where();
    if (rects.some((rect) => !same(now[rect]?.shown, found[rect].shown))) return false;
    const covers = await page.evaluate(({ index, rects }) => globalThis.renderContrastPixels.covering(index, rects),
      { index: sample.index, rects });
    if (covers.some((list) => list.some(overlayPaints))) return false;
    const readings = throughPaint.some((entry) => entry.strays) ? throughPaint : plain;
    // Something that lay over the glyphs for the screenshot in their own colour alone, and was gone
    // before the checks above, reads as the bare ground (0.6.3 run 19, 1:1). A reading through paint
    // lower than the ground's own is read again from fresh screenshots, and the second one is kept:
    // paint that lies over the glyphs reads low both times.
    // 0.6.4 (#530, round 2 R2-N1): only where the ground's own reading is at least CONFIRM_BELOW. A lower one
    // was dropped with it, and a ground low once and high the next time passed on the second reading alone;
    // it is kept, and the agreement rule reads it again.
    const lowestOf = (list) => list.reduce((low, entry) => Math.min(low, entry.ratio), Infinity);
    const lowestEntry = (list) => list.reduce((low, entry) => (!low || entry.ratio < low.ratio ? entry : low), null);
    if (readings === throughPaint && !confirmed && lowestOf(throughPaint) < lowestOf(plain) &&
        lowestOf(plain) >= CONFIRM_BELOW) {
      confirmed = true;
      dropped.push({ through: lowestEntry(throughPaint), plain: lowestEntry(plain), fresh: null });
      return false;
    }
    for (const drop of dropped) drop.fresh ??= lowestEntry(readings);
    if (readings === throughPaint) for (const name of through) above.add(name);
    if (through.length && plain.length && !throughPaint.length) unchecked = true;
    for (const reading of readings) if (!lowest || reading.ratio < lowest.ratio) lowest = reading;
    return true;
  };
  /**
   * The listed lines that no painted element other than an ancestor lies over where they are read.
   * A line something covers waits for its own scroll, as a player would scroll it clear of a pinned
   * bar; one still covered once it has been centred is refused, naming what covers it.
   */
  const uncovered = async (rects, centred) => {
    const covers = await page.evaluate(({ index, rects }) => globalThis.renderContrastPixels.covering(index, rects),
      { index: sample.index, rects });
    const clear = [];
    rects.forEach((rect, at) => {
      const covering = covers[at].filter(overlayPaints).map((overlay) => overlay.node);
      if (!covering.length) clear.push(rect);
      else if (centred.has(rect)) {
        throw unreadableError([`${[...new Set(covering)].join(', ')} covers the text where it is read, so a player cannot read it there`]);
      }
    });
    return clear;
  };
  // 0.6.4 (#530, review N4): placed inside the try, so the scroll positions placing saved are put back
  // however placing ends.
  let found = [];
  try {
    found = await page.evaluate((index) => globalThis.renderContrastPixels.place(index), sample.index);
    const done = new Set(found.flatMap((part, rect) => (part.hidden ? [rect] : [])));
    let centred = new Set();
    for (let attempt = 0; done.size < found.length; attempt += 1) {
      const ready = found.flatMap((part, rect) => (!done.has(rect) && !part.hidden && !part.partial && area(part.shown) ? [rect] : []));
      const clear = ready.length ? await uncovered(ready, centred) : [];
      if (clear.length) {
        if (!(await read(clear))) {
          // Still in the page: placed again with the glyphs kept hidden, since showing them can move it
          // again (run 12), and a line something now covers is centred clear of it or refused, like any
          // covered line. Replaced by a re-render: the render samples the page afresh.
          if (!(await page.evaluate((index) => globalThis.renderContrastPixels.connected(index), sample.index))) throw movedError();
          stall.since ??= Date.now();
          if (Date.now() - stall.since > MOVE_LIMIT_MS) throw keptMovingError();
          await page.waitForTimeout(MOVE_PAUSE_MS);
          found = await page.evaluate((index) => globalThis.renderContrastPixels.place(index), sample.index);
          centred = new Set();
          attempt = -1;
          continue;
        }
        stall.since = null;
        confirmed = false;
        for (const rect of clear) done.add(rect);
      }
      const next = found.findIndex((part, rect) => !done.has(rect) && !part.hidden);
      if (next === -1) break;
      if (attempt > found.length || centred.has(next)) {
        throw unreadableError(['some of the text could not be brought on screen to read its ground from pixels']);
      }
      centred.add(next);
      found = await page.evaluate(({ index, rect }) => globalThis.renderContrastPixels.centre(index, rect),
        { index: sample.index, rect: next });
    }
  } finally {
    await page.evaluate(() => globalThis.renderContrastPixels.restore());
  }
  if (!lowest) {
    if (!(await page.evaluate((index) => globalThis.renderContrastPixels.connected(index), sample.index))) throw movedError();
    throw unreadableError(['none of the text is painted on screen, so its ground could not be read from pixels']);
  }
  const notes = [...above].map((name) => `paint above the text: ${name}, read through it from the glyphs`);
  if (unchecked) notes.push(`no fully covered glyph pixel showed whether ${through.join(', ')} paints above the text`);
  for (const { through: reading, plain, fresh } of dropped) {
    notes.push(`a reading through paint of ${described(reading)} for ${textName(sample)} (the ground's own read ` +
      `${plain ? described(plain) : 'nothing'}; the fresh screenshots read ${fresh ? described(fresh) : 'nothing'}), ` +
      'below the ground\'s own, was read again from fresh screenshots and not kept');
  }
  return { ratio: lowest.ratio, ground: lowest.ground, method: 'pixels', ...(notes.length ? { through: notes } : {}) };
}

/** The text a sample's readings belong to, as the evidence names it (0.6.4, #530 round 2 R2-N4). */
function textName(sample) {
  return `the text of ${sample.layers?.[0]?.node ?? 'an element'} in ${sample.color}`;
}

/** A pixel reading as the evidence names it: its ratio and the ground it was read against. */
function described(reading) {
  const { r, g, b } = reading.ground;
  return `${Math.round(reading.ratio * 100) / 100}:1 on rgb(${r}, ${g}, ${b})`;
}

/**
 * The sample's pixel reading. One at or above CONFIRM_BELOW is kept as it is. A lower one is read
 * again, up to READS_MAX readings within MOVE_LIMIT_MS, until two readings in a row agree within
 * AGREE_WITHIN, and the lower of those two is kept. Paint caught in one set of screenshots only,
 * such as another place's pixels while the page had scrolled (0.6.3 runs 17 to 19, 3.56:1 against
 * another record's divider), then gives way to the ground that reads the same twice. A ground that
 * never reads the same twice in a row, low and high by turns, is refused: it is not settled, and a
 * player sees its low state each time it comes back (round 2, review B1).
 */
async function agreedReading(page, sample, stall) {
  const since = Date.now();
  const name = textName(sample);
  // Each reading is also kept with the stall, so one taken before the page replaced the text is named.
  const read = async () => {
    const reading = await pixelReading(page, sample, stall);
    stall.taken.push({ name, reading });
    return reading;
  };
  const taken = [await read()];
  if (taken[0].ratio >= CONFIRM_BELOW) return taken[0];
  while (taken.length < READS_MAX && Date.now() - since <= MOVE_LIMIT_MS) {
    const last = taken.at(-1);
    const next = await read();
    taken.push(next);
    if (Math.abs(next.ratio - last.ratio) <= AGREE_WITHIN) {
      const kept = next.ratio < last.ratio ? next : last;
      // Every reading taken is named with the one kept, so a render's evidence shows what was dropped.
      const notes = [...new Set(taken.flatMap((reading) => reading.through ?? []))];
      notes.push(`${name}: its ground read ${taken.map(described).join(', then ')}; kept ${described(kept)}, ` +
        `the lower of the two in a row that agreed within ${AGREE_WITHIN}`);
      return { ...kept, through: notes };
    }
  }
  throw unreadableError([`${name}: its ground read ${taken.map(described).join(', then ')}, and no two readings in a row agreed ` +
    `within ${AGREE_WITHIN}, so the ground behind the text kept changing while it was read`]);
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
 * cannot show. So is any ground paint that hiding the glyphs for the screenshot would change (review
 * B1); since 0.6.3 the glyphs are hidden through their fill colour alone, so paint drawn from
 * currentColor stays and is read. Text the page moves while its ground is read is placed again with
 * the glyphs kept hidden, and text it replaces is sampled afresh by running `measure` again, until the
 * page holds still; either is refused once one run of moves lasts MOVE_LIMIT_MS.
 */
export async function measureContrast(page, measure) {
  // When the page began its current run of moving or replacing the text; each run is bounded on its own.
  // `taken` holds the pixel readings of the current measurement and `lost` those of measurements the page
  // cut short by replacing the text (0.6.4, #530 round 2 R2-N2), which the result names.
  const stall = { since: null, taken: [], lost: [] };
  for (let again = false; ; again = true) {
    try {
      return withLostReadings(await measureOnce(page, measure, stall, again), stall.lost);
    } catch (error) {
      if (!error?.moved) throw error;
      stall.lost.push(...stall.taken);
      stall.taken = [];
      stall.since ??= Date.now();
      if (Date.now() - stall.since > MOVE_LIMIT_MS) throw keptMovingError();
      await page.waitForTimeout(MOVE_PAUSE_MS);
    }
  }
}

/**
 * A measurement with the pixel readings taken before the page replaced the text named in its
 * `pixelReasons`, by text: the replaced text is read afresh, and a low reading taken before is shown.
 */
function withLostReadings(result, lost) {
  if (!lost.length || !result || typeof result !== 'object') return result;
  const byText = new Map();
  for (const { name, reading } of lost) byText.set(name, [...(byText.get(name) ?? []), reading]);
  const records = [...byText].map(([name, readings]) =>
    `before the page replaced the text, ${name}: its ground read ${readings.map(described).join(', then ')}`);
  const methods = result.contrastMethods ?? { layers: 0, pixels: 0, pixelReasons: [] };
  return { ...result, contrastMethods: { ...methods, pixelReasons: [...methods.pixelReasons, ...records] } };
}

/**
 * One measurement of the page as it is now; throws a moved error when the page replaces the text
 * meanwhile. `again` marks a measurement run after the page replaced the text: a render checks its
 * view before it first measures, so one that now finds nothing to sample is refused rather than
 * handed back as a reading (0.6.3 run 17: the app reloaded mid-reading and the render crashed).
 */
async function measureOnce(page, measure, stall, again) {
  await page.evaluate(CONTRAST_SAMPLER_SOURCE);
  const measured = await measure();
  if (!measured || !Array.isArray(measured.contrastSamples)) {
    if (again) throw unreadableError(['the page replaced the text while its ground was read, and sampling it again found none']);
    return measured;
  }
  const { rest, samples } = textSamples(measured);
  if (!samples) return { ...rest, minContrast: Infinity };
  // 0.6.4 (#530, review N5 H8): a sample made by spreading a real one and overriding its layers was read
  // from the layers it was given.
  const changed = await page.evaluate((list) => globalThis.renderContrastPixels.changed(list), samples);
  if (changed.length) {
    throw new Error(`A contrast sample was changed after renderContrastSample gave it (${[...new Set(changed)].join(', ')}), ` +
      'so its reading would not be the ground the page has.');
  }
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
      const erased = [...new Set(changed.flat().map(({ node, part }) => `${node} paints its ${part} differently once the glyphs are hidden`))];
      if (erased.length) {
        throw unreadableError(erased.map((changing) => `${changing}, so the pixels would not show the ground a player sees`));
      }
      // Playwright's headless WebKit (build 2336) leaves backdrop-filter out of its screenshots, so
      // there a backdrop-filter ground is read as it is before the filter; the reading says so.
      const webkit = page.context?.()?.browser?.()?.browserType?.().name?.() === 'webkit';
      for (const { sample, unreadable } of fromPixels) {
        const { through, ...reading } = await agreedReading(page, sample, stall);
        const unfiltered = webkit && unreadable.some((reason) => reason.endsWith('has a backdrop-filter'))
          ? ['WebKit screenshots leave the backdrop-filter out, so the ground was read unfiltered'] : [];
        readings.push({ ...reading, sample, unreadable: [...unreadable, ...(through ?? []), ...unfiltered] });
      }
    } finally {
      await page.evaluate(() => globalThis.renderContrastPixels.show());
    }
  }
  // Review N6: how each sample was read, so a release sees any view read from pixels, and why.
  const pixelReasons = [...new Set(readings.filter((reading) => reading.method === 'pixels').flatMap((reading) => reading.unreadable ?? []))];
  return { ...lowestReading(rest, readings), contrastMethods: { layers: readings.filter((reading) => reading.method === 'layers').length,
    pixels: readings.filter((reading) => reading.method === 'pixels').length, pixelReasons } };
}
