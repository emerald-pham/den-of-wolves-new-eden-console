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
];

/** Each line of a script that holds inline colour parsing or luminance code. Comment lines are prose. */
function inlineColourCode(path: string, text: string) {
  const findings: string[] = [];
  text.split('\n').forEach((line, index) => {
    if (/^\s*(?:\/\/|\/?\*)/.test(line)) return;
    for (const [pattern, reason] of INLINE_COLOUR_CODE) {
      if (pattern.test(line)) findings.push(`${path}:${index + 1}: ${reason}`);
    }
  });
  return findings;
}

async function scriptFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : scriptFiles(path);
    return SCANNED.test(entry.name) ? [path] : [];
  }));
  return files.flat().sort();
}

/** The guard: every inline colour parser or luminance function under `root`/scripts. */
async function guard(root: string) {
  const findings: string[] = [];
  for (const file of await scriptFiles(join(root, 'scripts'))) {
    const path = relative(root, file);
    if (SHARED_MODULE.has(path)) continue;
    findings.push(...inlineColourCode(path, await readFile(file, 'utf8')));
  }
  return findings;
}

describe('render contrast parser guard (#686)', () => {
  it('finds no inline colour parser or luminance function in scripts/', async () => {
    expect(await guard(resolve('.'))).toEqual([]);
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
      await writeFile(join(root, 'scripts', 'clean-render.mjs'),
        "import { textContrast } from './render-contrast.mjs';\n// Reads rgb() and color(srgb …) through the shared parser.\n" +
        'export const lowest = (samples) => Math.min(...samples.map(textContrast));\n');
      expect(await guard(root)).toEqual([
        'scripts/planted-hex.mjs:1: hex colour regex',
        'scripts/planted-outline.mjs:1: digit-scraping colour parser',
        'scripts/planted-render.mjs:3: digit-scraping colour parser',
        'scripts/planted-render.mjs:4: inline luminance function',
        'scripts/planted-weights.mjs:1: inline sRGB luminance',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
