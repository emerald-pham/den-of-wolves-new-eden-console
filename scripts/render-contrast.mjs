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

/**
 * A render check's page measurement with its `contrastSamples` (each `{ color, grounds }`, as the
 * page read them) replaced by `minContrast`, the lowest ratio to two decimals, and the sample that
 * gave it. A measurement without samples, such as a missing view, passes through unchanged.
 *
 * No text measured is refused (review N10): it used to score Infinity and pass, so a view whose
 * text selectors matched nothing passed its contrast check. A view with no text on purpose says
 * so with `textless: true` and gets Infinity.
 */
export function withLowestContrast(measured) {
  if (!measured || !Array.isArray(measured.contrastSamples)) return measured;
  const { contrastSamples, ...rest } = measured;
  if (measured.textless === true) {
    if (contrastSamples.length) throw new Error('A view declared textless measured text; drop the declaration.');
    return { ...rest, minContrast: Infinity };
  }
  if (!contrastSamples.length) {
    throw new Error('No text measured in this view, so its contrast was not checked. Measure its text, ' +
      'or declare `textless: true` if the view has no text on purpose.');
  }
  let lowest = null;
  for (const sample of contrastSamples) {
    const ratio = textContrast(sample);
    if (!lowest || ratio < lowest.ratio) lowest = { ratio, sample };
  }
  return { ...rest, minContrast: Math.round(lowest.ratio * 100) / 100,
    minContrastSample: { color: lowest.sample.color, ground: groundBehind(lowest.sample.grounds) } };
}
