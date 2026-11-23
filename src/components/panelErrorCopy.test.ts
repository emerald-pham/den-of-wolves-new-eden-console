import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// #468/#487: a panel shows a failed command through the command-error
// normaliser (`commandFailureMessage` or `normalizeCommandError`), so server
// text never becomes player copy by accident. Rendering `cause.message`
// straight from a caught error is the idiom that leaked it. This is a cheap
// source scan of panels and routes, not a type-level proof; client-authored
// guard copy that never reached the server keeps its own explicit helpers.

const RAW_ERROR_MESSAGE = /\b(\w+)\s+instanceof\s+Error\s*\?\s*\1\s*\.\s*message\b/;

function panelSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return panelSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

it('no panel or route renders a caught error message that skipped the normaliser', () => {
  const raw = [join('src', 'components'), join('src', 'routes')]
    .flatMap(panelSources)
    .filter((path) => RAW_ERROR_MESSAGE.test(readFileSync(path, 'utf8')))
    .sort();

  expect(raw).toEqual([]);
});

/** Each caught error's binding, from `catch (name)` or a `.catch((name) => …)` handler, with the code that follows it. */
function caughtBindings(source: string): { name: string; body: string; offset: number }[] {
  const binding = /catch\s*\(\s*(\w+)[^)]*\)\s*\{|\.catch\(\s*\(?\s*(\w+)(?:\s*:\s*\w+)?\s*\)?\s*=>/g;
  return [...source.matchAll(binding)].map((match) => {
    const offset = (match.index ?? 0) + match[0].length;
    return { name: (match[1] ?? match[2])!, body: source.slice(offset, offset + 500), offset };
  });
}

/** Ways to render a caught error's own text: its `.message`, a cast's `.message`, or `String()`. */
function rawRender(name: string): RegExp {
  return new RegExp(`(?<![\\w.])${name}\\s*\\.\\s*message\\b|` +
    `\\(\\s*${name}\\s+as\\s+\\w+\\s*\\)\\s*\\.\\s*message\\b|\\bString\\(\\s*${name}\\s*\\)`);
}

it('no panel or route renders the text of a caught error some other way: its .message, a cast, or String() (SP-c3)', () => {
  const raw = [join('src', 'components'), join('src', 'routes')]
    .flatMap(panelSources)
    .flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return caughtBindings(source).flatMap(({ name, body, offset }) => {
        const found = rawRender(name).exec(body);
        return found ? [`${path}:${source.slice(0, offset + found.index).split('\n').length}`] : [];
      });
    })
    .sort();

  expect(raw).toEqual([]);
});

it('the caught-error scan recognises each raw render idiom and ignores a normalised outcome error', () => {
  const sample = [
    'try { run(); } catch (cause) { setError(cause.message); }',
    'void load().catch((failure) => setNotice(`Failed: ${failure.message}`));',
    'try { run(); } catch (error) { setError((error as Error).message); }',
    'try { run(); } catch (reason) { setError(String(reason)); }',
    'try { run(); } catch (error) { setError(outcome.error.message); }',
  ];

  expect(sample.map((line) => caughtBindings(line).some(({ name, body }) => rawRender(name).test(body))))
    .toEqual([true, true, true, true, false]);
});
