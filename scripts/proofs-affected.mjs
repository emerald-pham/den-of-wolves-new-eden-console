// Lists the native proof runners a change can affect (#657).
//
// Native emulator proofs are not run by CI, so a server change can break one
// silently (#628 stalled the sparse Base proof's attack). This module maps a
// change to the runners that call a changed callable or read a changed
// projection, so the risk review and the release checklist can rerun or waive
// each one. It prefers listing too many runners to missing one.

import { posix } from 'node:path';

/** Native proof runners: the emulator proof scripts and the Functions emulator tests. */
export const RUNNER_PATTERNS = [
  /^scripts\/(?:.+\/)?test-[^/]+\.emulator\.mjs$/,
  /^functions\/src\/(?:.+\/)?[^/]+\.emulator\.test\.ts$/,
];

export const isRunner = (path) => RUNNER_PATTERNS.some((pattern) => pattern.test(path));

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tokenPattern = (name) => new RegExp(`(?<![A-Za-z0-9_$])${escape(name)}(?![A-Za-z0-9_$])`);

const LITERAL = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`([^`]*)`/g;
const SEGMENT = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * The Firestore path segments named by string and template literals in a
 * source, such as `wolfAttackWindow` and `current` in
 * `sessions/${id}/wolfAttackWindow/current` or `collection('wolfAttackWindow')`.
 * Interpolations are dropped, so only the static segments remain.
 */
export function pathSegments(source) {
  const segments = new Set();
  for (const match of source.matchAll(LITERAL)) {
    const text = (match[1] ?? match[2] ?? match[3]).replace(/\$\{[^}]*\}/g, '/');
    for (const segment of text.split('/')) if (SEGMENT.test(segment)) segments.add(segment);
  }
  return segments;
}

const LOCAL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * The repository paths a module may name with a relative import or require.
 * Compiled Functions (`functions/lib/x.js`) map back to their source
 * (`functions/src/x.ts`).
 */
function importTargets(path, source) {
  const targets = [];
  for (const [, specifier] of source.matchAll(LOCAL_IMPORT)) {
    const target = posix.normalize(posix.join(posix.dirname(path), specifier));
    const compiled = /^functions\/lib\/(.+)\.js$/.exec(target);
    if (compiled) targets.push(`functions/src/${compiled[1]}.ts`);
    targets.push(target, `${target}.ts`, `${target}.mjs`, `${target}.js`);
  }
  return targets;
}

/** The runner and every local module it imports, transitively, that `sources` holds. */
function closure(runner, sources) {
  const seen = new Set();
  const pending = [runner];
  while (pending.length > 0) {
    const path = pending.pop();
    if (seen.has(path) || sources[path] === undefined) continue;
    seen.add(path);
    for (const target of importTargets(path, sources[path])) {
      if (sources[target] !== undefined) pending.push(target);
    }
  }
  return [...seen];
}

/**
 * Pure core: which runners call a changed callable or read a changed projection.
 *
 * A runner calls a callable when its name appears as a whole word in the
 * runner or a local module it imports (runners pass callable names as
 * strings). It reads a projection when the projection's Firestore path
 * segment appears in a string or template literal there. It is also listed
 * when the runner or one of those modules is itself in `changedFiles`, or
 * when one of them loads a Functions module in `modules` directly (from
 * source or compiled `functions/lib`), as runners that call handlers
 * in-process do.
 *
 * @param {{ callables?: Iterable<string>, projections?: Iterable<string>,
 *   changedFiles?: Iterable<string>, modules?: Iterable<string>,
 *   sources: Record<string, string> }} input
 *   `sources` maps repository paths to text for every runner and the local
 *   modules they import.
 * @returns {{ runner: string, reasons: string[] }[]} sorted by runner path.
 */
export function affectedRunners({ callables = [], projections = [], changedFiles = [], modules = [], sources }) {
  const changed = new Set(changedFiles);
  const affectedModules = new Set(modules);
  const names = [...new Set(callables)].map((name) => [name, tokenPattern(name)]);
  const documents = [...new Set(projections)];
  const result = [];
  for (const runner of Object.keys(sources).filter(isRunner).sort()) {
    const files = closure(runner, sources);
    const reasons = files.filter((file) => changed.has(file)).sort().map((file) => `changed ${file}`);
    const loaded = new Set(files.flatMap((file) => importTargets(file, sources[file])));
    for (const module of [...affectedModules].sort()) if (loaded.has(module)) reasons.push(`loads ${module}`);
    for (const [name, pattern] of names) {
      if (files.some((file) => pattern.test(sources[file]))) reasons.push(`calls ${name}`);
    }
    if (documents.length > 0) {
      const read = new Set(files.flatMap((file) => [...pathSegments(sources[file])]));
      for (const segment of documents) if (read.has(segment)) reasons.push(`reads ${segment}`);
    }
    if (reasons.length > 0) result.push({ runner, reasons });
  }
  return result;
}
