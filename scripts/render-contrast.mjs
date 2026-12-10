// The one colour parser and WCAG contrast calculation for render and typography checks (#686).
//
// A check reads computed colours in the page (getComputedStyle, which returns strings) and hands
// them to this module in Node. Never parse a colour in the page or in the script: the 0.6.0 #596
// settlement render scraped digits out of `color(srgb 0.5 0.1 0.1)`, read its 0-1 channels as
// 0-255, saw a near-black ground and passed 6.34:1 for a real 4.39:1. The guard in
// src/renderContrastGuard.test.ts refuses inline colour parsing anywhere else in scripts/.
//
// A colour is { r, g, b, alpha }: r, g and b from 0 to 255 (fractions allowed), alpha from 0 to 1.
// parseColour reads rgb() and rgba() in comma and space forms (rgb(r g b / a)), color(srgb ...)
// with or without alpha, 3-, 4-, 6- and 8-digit hex and `transparent`. It throws on any other
// syntax, so a check fails rather than guesses.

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
