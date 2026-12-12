import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// #686: every render and typography check reads colours through the shared parser in
// scripts/render-contrast.mjs. An inline colour regex or luminance function in scripts/ is how
// the 0.6.0 #596 settlement render read a color(srgb …) ground as near-black and passed 6.34:1
// for a real 4.39:1, so the guard refuses one wherever it appears outside the shared module.

/** The shared module and its type declaration. */
const SHARED_MODULE = new Set(['scripts/render-contrast.mjs', 'scripts/render-contrast.d.mts']);
const SCANNED = /\.(?:[cm]?js|[cm]?ts|tsx|html)$/;

/**
 * Scripts that read a computed colour without the shared module, each with why that is safe: each
 * records the colour as a fact beside others and does no colour arithmetic on it. Any other script
 * that reads computed colours or pixels must import scripts/render-contrast.mjs (review N4); an
 * entry that no longer reads colours, or now imports the module, is reported so the list stays true.
 */
const RECORD_ONLY_COLOUR_READERS: Readonly<Record<string, string>> = {
  'scripts/prompt-602-return-navigation.mjs':
    "compares the confirm button's inline style text with var(--cic-danger); no computed colour is measured",
  'scripts/prompt-620-render-endeavour-upgrade.mjs':
    'prints the computed status text and panel colours in a failure message; no colour arithmetic',
  'scripts/test-cycle-briefing-render.mjs':
    "records each sample's computed colour beside its font facts; checks fonts and ancestor opacity only",
  'scripts/test-site-access-browser.mjs':
    'records the computed colour beside visibility and opacity; no colour arithmetic',
};

/**
 * Round 6 (M1): renders that still build their own contrast samples, each with who owns the
 * migration. Each throws at its first measured view until it samples with renderContrastSample and
 * measures with measureContrast. An entry that has migrated is reported so the list cannot go stale.
 */
const HAND_SAMPLE_MIGRATIONS_OWED: Readonly<Record<string, string>> = {};

/** A capturing run of digits, as a regex literal (`(\d+)`) or a RegExp string (`(\\d+)`) writes it. */
const DIGIT_RUN = String.raw`\((?:\\{1,2}d|\[[^\]\n]*(?:\\{1,2}d|0-9)[^\]\n]*\])[+*]\)`;
/** A comma between channels, with spaces or `\s*` either side. */
const CHANNEL_COMMA = String.raw`(?:\s|\\{1,2}s[*+?]?)*,(?:\s|\\{1,2}s[*+?]?)*`;

/** What the guard refuses, each with the reason it prints. */
const INLINE_COLOUR_CODE: ReadonlyArray<readonly [RegExp, string]> = [
  // `[\d.]+` with /g anywhere, and any global digit match on a line that reads a colour.
  [/\[\\d\.\]\+\/g|^(?=.*(?:colou?r|rgb|outline|background|fill|stroke)).*\.match(?:All)?\(\/(?:\[\\d|\\d)[^/\n]*\/[a-z]*g/i,
    'digit-scraping colour parser'],
  [/\/[^/\n]*(?:rgba?|srgb)\b[^/\n]*\/[dgimsuyv]*/, 'colour regex'],
  [/\/[^/\n]*#\((?:\.\.|\[)[^/\n]*\/[dgimsuyv]*/, 'hex colour regex'],
  [/0\.0392[0-9]|0\.04045|\b12\.92\b|0\.2126|0\.7152|0\.0722/, 'inline sRGB luminance'],
  [/(?:const|let|var|function)\s+(?:relative)?[lL]uminance\b/, 'inline luminance function'],
  [/(?:const|let|var|function)\s+contrast(?:Ratio)?\b/, 'inline contrast function'],
  // Review N4: shapes the 0.6.1 review planted that the lines above missed.
  // Any global regex that starts with a run of digits, labelled with a colour word or not:
  // /\d+(\.\d+)?/g, /[0-9.]+/g. A fixed count such as /\d{4}/g is not a number scraper.
  // The class holds only digits and number punctuation, so an id pattern like [0-9a-z_-]{20,} is not one.
  [/(?<![\\\w)\]])\/(?:\\d|\[(?:\\d|0-9|\\?[.,+\-%eE ]|\\s)+\])(?:[+*]|\{\d*,\d*\})(?:\\.|[^/\\\n])*\/[a-z]*g/,
    'digit-scraping colour parser'],
  [/new\s+RegExp\s*\(\s*(?:String\.raw\s*)?[`'"][^\n]*?(?:rgba?|srgb|hsla?|colou?r\\*\()/i, 'colour regex'],
  [/(?:\.(?:color|backgroundColor|fillStyle)|\b(?:rgba?|colou?r))\b[^;\n]*\.(?:slice|substring|substr|split)\(/i,
    'string-slicing colour parser'],
  [/(?:const|let|var|function)\s+\w*luminance\w*\b/i, 'inline luminance function'],
  [/\+\s*0?\.05\s*\)\s*\/\s*\(/, 'inline contrast formula'],
  // 0.6.3 (#686 item 6): shapes the 0.6.2 reviews planted, caught even where the module is imported.
  [/\b0\.299\b|\b0\.587\b|\b0\.114\b/, 'inline luma weights'],
  [/\b2\.4\b|\b1\.055\b|\b0\.055\b|\*\*\s*2\.2\b|\bpow\([^)\n]*,\s*2\.2\s*\)/, 'inline sRGB gamma'],
  // The WCAG offset split over two lines: `(lighter + 0.05)` ending one, `/ (darker + 0.05)` starting the next.
  [/\(\s*[\w.]+\s*\+\s*0?\.05\s*\)\s*\/?\s*$|^\s*\/\s*\([^\n]*\+\s*0?\.05\b/, 'inline contrast formula'],
  // Capturing digit runs separated by a comma, as colour channels are, in a regex literal or a
  // RegExp string, colour word or not: (\d+), (\d+). Version, hunk and date patterns use dots,
  // optional groups or fixed counts instead.
  [new RegExp(String.raw`${DIGIT_RUN}${CHANNEL_COMMA}${DIGIT_RUN}`), 'capture-group colour parser'],
  // Or any two capturing digit runs on a line that names a colour property.
  [new RegExp(String.raw`^(?=.*(?:colou?r|rgb|background|outline|border|fill|stroke)).*${DIGIT_RUN}.*${DIGIT_RUN}`, 'i'),
    'capture-group colour parser'],
  [/(?<![\w'"`])(?:textContrast|groundBehind)\b(?!['"`])/,
    'reads hand-built grounds with textContrast or groundBehind; measure with measureContrast'],
  [/render-contrast-sample\/1|\bCONTRAST_SAMPLE_FORMAT\b/, "forges the page sampler's sample format"],
];

/**
 * Review N4's stronger rule: a script that reads a computed `color` or `backgroundColor`, or reads
 * pixels (a canvas repaint, getImageData, a decoded screenshot), imports the shared module.
 */
// 0.6.3 (#686 item 6): border, outline and the other colour properties count as well as color and backgroundColor.
const COLOUR_NAMES = String.raw`color|backgroundColor|border(?:Top|Right|Bottom|Left|Block|Inline)?(?:Start|End)?Color|outlineColor|textDecorationColor|columnRuleColor|caretColor|accentColor`;
const COLOUR_PROPERTIES = String.raw`color|background-color|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?-color|outline-color|text-decoration-color|column-rule-color|caret-color|accent-color`;
const COLOUR_READ = new RegExp(String.raw`\.(?:${COLOUR_NAMES})\b|\[\s*['"\`](?:${COLOUR_NAMES})['"\`]\s*\]|` +
  String.raw`getPropertyValue\(\s*['"\`](?:${COLOUR_PROPERTIES})['"\`]|\{[^}]*\b(?:${COLOUR_NAMES})\b[^}]*\}\s*=\s*getComputedStyle`);
/** A computed style read through the DevTools protocol, which needs no getComputedStyle in the page. */
const CDP_STYLE_READ = /\bgetComputedStyleForNode\b|\bgetMatchedStylesForNode\b/;
const PIXEL_READ = /\bgetImageData\b|\btoDataURL\b|\breadPixels\b|\bfillStyle\s*=|\binflateSync\b|\bPNG\.sync\b|from\s+['"]pngjs['"]/;
const IMPORTS_SHARED_MODULE = /(?:from\s+|import\s*\(\s*)['"][^'"]*render-contrast\.mjs['"]/;
const IMPORT_FINDING = 'reads computed colours or pixels without importing scripts/render-contrast.mjs';
/**
 * Round 6 (M1): a render that measures contrast samples each text element with the page sampler.
 * One that calls withLowestContrast or measureContrast but never renderContrastSample built its
 * samples itself, which the module refuses at run time, and render checks do not run in CI.
 */
const MEASURES_CONTRAST = /\b(?:withLowestContrast|measureContrast)\s*\(/;
/** Round 6 G1 (a): any reference, the import line included, so a callback or a renamed import counts. */
const REFERS_TO_MEASURE = /\b(?:withLowestContrast|measureContrast)\b/;
/** 0.6.3 (#686 item 6): a view declared textless says why, and its evidence lists the reason. */
const TEXTLESS = /\btextless\s*:\s*true\b/;
const TEXTLESS_FINDING = 'declares a textless view without a textlessReason';
const SAMPLES_WITH_SAMPLER = /\brenderContrastSample\s*\(/;
const HAND_SAMPLES_FINDING = 'measures contrast from samples it built itself; sample each text element with renderContrastSample';

/**
 * The code lines of a script, numbered from 1. `//` lines and block comments that open at the
 * start of a line are prose; a line that starts with `*` outside a block comment is code, such as
 * a multiplication continued from the line above (review N4).
 */
function codeLines(text: string) {
  const lines: [number, string][] = [];
  let inBlock = false;
  text.split('\n').forEach((line, index) => {
    let code = line;
    if (inBlock || /^\s*\/\*/.test(code)) {
      const close = code.indexOf('*/', inBlock ? 0 : code.indexOf('/*') + 2);
      inBlock = close === -1;
      code = inBlock ? '' : code.slice(close + 2);
    }
    if (/^\s*\/\//.test(code) || !code.trim()) return;
    lines.push([index + 1, code]);
  });
  return lines;
}

/** Each line of a script that holds inline colour parsing or luminance code, and whether it reads colours. */
function inlineColourCode(text: string) {
  const findings: [number, string][] = [];
  const lines = codeLines(text);
  for (const [number, line] of lines) {
    const reasons = new Set(INLINE_COLOUR_CODE.filter(([pattern]) => pattern.test(line)).map(([, reason]) => reason));
    for (const reason of reasons) findings.push([number, reason]);
  }
  const computed = /getComputedStyle/.test(text);
  const read = lines.find(([, line]) => (computed && COLOUR_READ.test(line)) || PIXEL_READ.test(line) || CDP_STYLE_READ.test(line));
  const readsColour = Boolean(read) && !IMPORTS_SHARED_MODULE.test(text);
  // The first call, or else the first reference of any kind (a callback, a renamed import).
  const measures = lines.find(([, line]) => MEASURES_CONTRAST.test(line)) ?? lines.find(([, line]) => REFERS_TO_MEASURE.test(line));
  if (measures && !lines.some(([, line]) => SAMPLES_WITH_SAMPLER.test(line))) findings.push([measures[0], HAND_SAMPLES_FINDING]);
  if (!/\btextlessReason\b/.test(text)) {
    for (const [number, line] of lines) if (TEXTLESS.test(line)) findings.push([number, TEXTLESS_FINDING]);
  }
  return { findings, read: readsColour ? read![0] : null };
}

async function scriptFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : scriptFiles(path);
    return SCANNED.test(entry.name) ? [path] : [];
  }));
  return files.flat().sort();
}

/**
 * The guard: every inline colour parser or luminance function under `root`/scripts and
 * `root`/tests, every script there that reads computed colours or pixels without the shared
 * module (unless `recordOnly` lists it with a reason), and every `recordOnly` entry that is stale.
 */
async function guard(root: string, recordOnly: Readonly<Record<string, string>> = {},
  migrationsOwed: Readonly<Record<string, string>> = {}) {
  const findings: string[] = [];
  const listed = new Set(Object.keys(recordOnly));
  const owed = new Set(Object.keys(migrationsOwed));
  const files = [...await scriptFiles(join(root, 'scripts')), ...await scriptFiles(join(root, 'tests'))];
  for (const file of files) {
    const path = relative(root, file);
    if (SHARED_MODULE.has(path)) continue;
    const { findings: found, read } = inlineColourCode(await readFile(file, 'utf8'));
    const handSamples = found.some(([, reason]) => reason === HAND_SAMPLES_FINDING);
    const lines = handSamples && owed.has(path) ? found.filter(([, reason]) => reason !== HAND_SAMPLES_FINDING) : found;
    if (handSamples) owed.delete(path);
    if (read !== null && listed.has(path)) listed.delete(path);
    else if (read !== null) lines.push([read, IMPORT_FINDING]);
    lines.sort(([one], [two]) => one - two);
    findings.push(...lines.map(([line, reason]) => `${path}:${line}: ${reason}`));
  }
  for (const path of listed) {
    findings.push(`${path}: listed as a record-only colour reader, but it no longer reads computed colours or pixels ` +
      'without the shared module; remove it from the list');
  }
  for (const path of owed) {
    findings.push(`${path}: listed as owing a migration to the page sampler, but it no longer builds its own samples; ` +
      'remove it from the list');
  }
  return findings;
}

describe('render contrast parser guard (#686)', () => {
  it('finds no inline colour parser or luminance function in scripts/', async () => {
    expect(await guard(resolve('.'), RECORD_ONLY_COLOUR_READERS, HAND_SAMPLE_MIGRATIONS_OWED)).toEqual([]);
  });

  it('fails on a planted inline parser in a render script', async () => {
    const root = await mkdtemp(join(tmpdir(), 'render-contrast-guard-'));
    try {
      await mkdir(join(root, 'scripts'));
      await writeFile(join(root, 'scripts', 'planted-render.mjs'), [
        '// A render check that reads colours its own way.',
        'const inspect = (page) => page.evaluate(() => {',
        '  const parse = (value) => (value.match(/[\\d.]+/g) ?? []).map(Number);',
        '  const luminance = ([r, g, b]) => [r, g, b].map((c) => c / 255);',
        '  return luminance(parse(getComputedStyle(document.body).color));',
        '});',
        '',
      ].join('\n'));
      await writeFile(join(root, 'scripts', 'planted-hex.mjs'),
        "export const hex = (value) => value.match(/^#([\\da-f]{6})$/i);\n");
      await writeFile(join(root, 'scripts', 'planted-outline.mjs'), [
        "export const outline = (focus) => focus.colour.match(/\\d+(\\.\\d+)?/g)?.map(Number);",
        "export const coordinates = (text) => text.match(/\\d{4}/g) ?? [];",
        '',
      ].join('\n'));
      await writeFile(join(root, 'scripts', 'planted-weights.mjs'),
        'export const weigh = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;\n');
      // 0.6.3 (#686 item 6): the clean control reads through contrastRatio, since textContrast, which
      // takes hand-built grounds, is now itself a finding.
      await writeFile(join(root, 'scripts', 'clean-render.mjs'),
        "import { contrastRatio } from './render-contrast.mjs';\n// Reads rgb() and color(srgb …) through the shared parser.\n" +
        'export const lowest = (pairs) => Math.min(...pairs.map(([text, ground]) => contrastRatio(text, ground)));\n');
      expect(await guard(root)).toEqual([
        'scripts/planted-hex.mjs:1: hex colour regex',
        'scripts/planted-outline.mjs:1: digit-scraping colour parser',
        'scripts/planted-render.mjs:3: digit-scraping colour parser',
        'scripts/planted-render.mjs:4: inline luminance function',
        // Added with review N4's stronger rule: it reads a computed colour without the shared module.
        'scripts/planted-render.mjs:5: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        'scripts/planted-weights.mjs:1: inline sRGB luminance',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // Review N4: shapes no script used in 0.6.1 that the line- and name-based guard missed
  // (dow-notes/release-0601/review-685-686-evidence-0601/guard-probe.txt), and the stronger rule
  // that a script reading computed colours or pixels for a check imports the shared module.
  it('fails on every bypass shape the 0.6.1 review planted, and on a colour reader that does not import the shared module', async () => {
    const root = await mkdtemp(join(tmpdir(), 'render-contrast-guard-'));
    try {
      await mkdir(join(root, 'scripts'));
      const plant = (name: string, lines: string[]) => writeFile(join(root, 'scripts', name), `${lines.join('\n')}\n`);
      await plant('bypass-regexp-string.mjs', ["export const rgb = (value) => value.match(new RegExp('^rgba?\\\\((\\\\d+)'));"]);
      await plant('bypass-split.mjs', ["export const channels = (style) => style.color.slice(4, -1).split(',').map(Number);"]);
      await plant('bypass-digits.mjs', ['export const channels = (value) => value.match(/\\d+(\\.\\d+)?/g).map(Number);']);
      await plant('bypass-digit-range.mjs', ['export const parse = (value) => value.match(/[0-9.]+/g).map(Number);']);
      await plant('bypass-named-luminance.mjs', ['export const srgbLuminance = ([r, g, b]) => r + g + b;']);
      await plant('bypass-weights.mjs', [
        'export const weigh = (r, g, b) => r',
        '  * 0.2126 + g',
        '  * 0.7152 + b',
        '  * 0.0722;',
      ]);
      await plant('bypass-canvas.mjs', [
        'export const repaint = (context, label) => {',
        '  context.fillStyle = getComputedStyle(label).color;',
        '  context.fillRect(0, 0, 1, 1);',
        '  return context.getImageData(0, 0, 1, 1).data;',
        '};',
      ]);
      await plant('bypass-reads-colour.mjs', [
        '// Reads a computed colour and judges it without the shared module.',
        'export const bright = (element) => Number(getComputedStyle(element).color.match(/\\d+/)[0]) > 128;',
      ]);
      await plant('record-only.mjs', ['export const note = (element) => ({ color: getComputedStyle(element).color });']);
      await plant('control-coordinates.mjs', ['export const coordinates = (text) => text.match(/\\d{4}/g) ?? [];']);
      // 0.6.3 (#686 item 6): the control reads through contrastRatio, since textContrast is now a finding.
      await plant('control-shared.mjs', [
        "import { contrastRatio } from './render-contrast.mjs';",
        '/**',
        ' * The 0.2126 red weight lives in the shared module; this check only reads colours.',
        ' */',
        'export const sample = (element) => ({ color: getComputedStyle(element).color, grounds: [] });',
        'export const lowest = (pairs) => Math.min(...pairs.map(([text, ground]) => contrastRatio(text, ground)));',
      ]);
      const recordOnly = {
        'scripts/record-only.mjs': 'records a computed colour beside other facts; no colour arithmetic',
        'scripts/gone.mjs': 'a script since deleted',
      };
      expect(await guard(root, recordOnly)).toEqual([
        'scripts/bypass-canvas.mjs:2: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        'scripts/bypass-digit-range.mjs:1: digit-scraping colour parser',
        'scripts/bypass-digits.mjs:1: digit-scraping colour parser',
        'scripts/bypass-named-luminance.mjs:1: inline luminance function',
        'scripts/bypass-reads-colour.mjs:2: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        'scripts/bypass-regexp-string.mjs:1: colour regex',
        'scripts/bypass-split.mjs:1: string-slicing colour parser',
        'scripts/bypass-weights.mjs:2: inline sRGB luminance',
        'scripts/bypass-weights.mjs:3: inline sRGB luminance',
        'scripts/bypass-weights.mjs:4: inline sRGB luminance',
        'scripts/gone.mjs: listed as a record-only colour reader, but it no longer reads computed colours or pixels without the shared module; remove it from the list',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails on a render that hands withLowestContrast or measureContrast samples it built itself (#686 round 6, M1)', async () => {
    // The #692 shape: a page.evaluate walks ancestors' background colours into { color, grounds }.
    // The module refuses such samples at run time, but render checks do not run in CI.
    const root = await mkdtemp(join(tmpdir(), 'render-contrast-guard-'));
    try {
      await mkdir(join(root, 'scripts'));
      const plant = (name: string, lines: string[]) => writeFile(join(root, 'scripts', name), `${lines.join('\n')}\n`);
      await plant('hand-samples.mjs', [
        "import { withLowestContrast } from './render-contrast.mjs';",
        'const inspect = (page) => page.evaluate(() => {',
        '  const grounds = (element) => [getComputedStyle(element).backgroundColor];',
        "  return { contrastSamples: [...document.querySelectorAll('p')].map((element) =>",
        '    ({ color: getComputedStyle(element).color, grounds: grounds(element) })) };',
        '});',
        'export const read = async (page) => withLowestContrast(await inspect(page));',
      ]);
      await plant('hand-samples-measured.mjs', [
        "import { measureContrast } from './render-contrast.mjs';",
        'export const read = (page) => measureContrast(page, () => page.evaluate(() => ({',
        "  contrastSamples: [...document.querySelectorAll('p')].map((element) => ({ color: getComputedStyle(element).color, grounds: [] })),",
        '})));',
      ]);
      await plant('sampled.mjs', [
        "import { measureContrast } from './render-contrast.mjs';",
        'export const read = (page) => measureContrast(page, () => page.evaluate(() => ({',
        "  contrastSamples: [...document.querySelectorAll('p')].map((element) => globalThis.renderContrastSample(element)),",
        '})));',
      ]);
      expect(await guard(root)).toEqual([
        'scripts/hand-samples-measured.mjs:2: measures contrast from samples it built itself; sample each text element with renderContrastSample',
        'scripts/hand-samples.mjs:7: measures contrast from samples it built itself; sample each text element with renderContrastSample',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // 0.6.3 (#686 item 6): the shapes the 0.6.2 reviews planted (review N3 rest, round 6 G1,
  // 530-flake N3). Importing the shared module excuses none of them.
  it('fails on every bypass the 0.6.2 reviews planted, even in a script that imports the shared module', async () => {
    const root = await mkdtemp(join(tmpdir(), 'render-contrast-guard-'));
    try {
      await mkdir(join(root, 'scripts'));
      const plant = (name: string, lines: string[]) => writeFile(join(root, 'scripts', name), `${lines.join('\n')}\n`);
      const shared = "import { contrastRatio } from './render-contrast.mjs';";
      await plant('import-luma.mjs', [shared, 'export const luma = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;']);
      await plant('import-capture.mjs', [shared,
        'export const channels = (style) => { const [, r, g, b] = style.color.match(/(\\d+), (\\d+), (\\d+)/); return [r, g, b]; };']);
      await plant('import-gamma.mjs', [shared,
        'export const linear = (c) => ((c / 255 + 0.055) / 1.055) ** 2.4;',
        'export const simple = (c) => (c / 255) ** 2.2;']);
      await plant('import-offset.mjs', [shared,
        'export const ratio = (lighter, darker) => (lighter + 0.05)',
        '  / (darker + 0.05);']);
      await plant('import-regexp.mjs', [shared,
        "export const channels = (value) => value.match(new RegExp('(\\\\d+), (\\\\d+), (\\\\d+)'));"]);
      await plant('border-top.mjs', ['export const edge = (element) => getComputedStyle(element).borderTopColor;']);
      await plant('border-reader.mjs', ['export const ring = (element) => getComputedStyle(element).outlineColor;']);
      await plant('border-property.mjs', [
        "export const side = (element) => getComputedStyle(element).getPropertyValue('border-left-color');"]);
      await plant('cdp-reader.mjs', [
        "export const read = (client, nodeId) => client.send('CSS.getComputedStyleForNode', { nodeId });"]);
      await plant('text-contrast.mjs', [
        "import { textContrast } from './render-contrast.mjs';",
        'export const lowest = (samples) => Math.min(...samples.map(textContrast));']);
      await plant('callback.mjs', [
        "import { measureContrast as measure } from './render-contrast.mjs';",
        'export const read = (page, inspect) => measure(page, () => inspect(page));']);
      await plant('forged.mjs', [
        "import { measureContrast } from './render-contrast.mjs';",
        'export const read = (page) => measureContrast(page, () => page.evaluate(() => ({ contrastSamples: [',
        "  globalThis.renderContrastSample(document.body), { format: 'render-contrast-sample/1', index: 0, color: '#000' }] })));"]);
      await plant('forged-name.mjs', ["import { CONTRAST_SAMPLE_FORMAT } from './render-contrast.mjs';",
        'export const format = CONTRAST_SAMPLE_FORMAT;']);
      await plant('textless.mjs', ['export const view = () => ({ problems: [], textless: true, contrastSamples: [] });']);
      // Controls: a reasoned textless view, fixed-count date groups, a size margin and a check label.
      await plant('textless-reasoned.mjs', [
        "export const view = () => ({ textless: true, textlessReason: 'a picture only', contrastSamples: [] });"]);
      await plant('control-dates.mjs', ['export const date = (text) => text.match(/(\\d{4})-(\\d{2})-(\\d{2})/);']);
      await plant('control-sizes.mjs', ['export const larger = (a, b) => a > b + 0.05;']);
      await plant('control-label.mjs', ["export const label = 'textContrast';"]);
      const hand = 'measures contrast from samples it built itself; sample each text element with renderContrastSample';
      // withLowestContrast needs the sampler's samples (the rules above) and never reads pixels, so it is no bypass.
      const grounds = 'reads hand-built grounds with textContrast or groundBehind; measure with measureContrast';
      const forged = "forges the page sampler's sample format";
      expect(await guard(root)).toEqual([
        'scripts/border-property.mjs:1: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        'scripts/border-reader.mjs:1: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        'scripts/border-top.mjs:1: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        `scripts/callback.mjs:1: ${hand}`,
        'scripts/cdp-reader.mjs:1: reads computed colours or pixels without importing scripts/render-contrast.mjs',
        `scripts/forged-name.mjs:1: ${forged}`,
        `scripts/forged-name.mjs:2: ${forged}`,
        `scripts/forged.mjs:3: ${forged}`,
        'scripts/import-capture.mjs:2: capture-group colour parser',
        'scripts/import-gamma.mjs:2: inline sRGB gamma',
        'scripts/import-gamma.mjs:3: inline sRGB gamma',
        'scripts/import-luma.mjs:2: inline luma weights',
        'scripts/import-offset.mjs:2: inline contrast formula',
        'scripts/import-offset.mjs:3: inline contrast formula',
        'scripts/import-regexp.mjs:2: capture-group colour parser',
        `scripts/text-contrast.mjs:1: ${grounds}`,
        `scripts/text-contrast.mjs:2: ${grounds}`,
        'scripts/textless.mjs:1: declares a textless view without a textlessReason',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
