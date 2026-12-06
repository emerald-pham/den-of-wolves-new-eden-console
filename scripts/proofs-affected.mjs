// Lists the native proof runners a change can affect (#657).
//
// CI runs only the three PC10.1 native emulator proofs, so a server change can
// break any other one silently (#628 stalled the sparse Base proof's attack).
// This module maps a change to the runners that call a changed callable or
// read a changed projection, so the risk review and the release checklist can
// rerun or waive each one. It prefers listing too many runners to missing one.
// It prints the changed files it cannot analyse and the writes it recognises
// but cannot trace. The shapes known to be neither traced nor printed are
// listed in docs/agents/proof-tooling.md, and the list may not be complete.
// Among them: a collection named inside a template span by a local constant,
// an inline condition or an inline fallback; a writer or reference whose type
// comes from anything but a parameter annotation (the write-position guard is
// a naming convention, so an unlisted writer name with an untyped reference
// slips through); and a write helper called through a property
// (`helpers.record(tx, …)`), which is not followed.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

/**
 * Native proof runners: the emulator proof scripts, the Functions emulator
 * tests and the companion's `node --test` emulator proofs.
 */
export const RUNNER_PATTERNS = [
  /^scripts\/(?:.+\/)?test-[^/]+\.emulator\.mjs$/,
  /^scripts\/test-[^/]+-http\.mjs$/,
  /^functions\/src\/(?:.+\/)?[^/]+\.emulator\.test\.ts$/,
  /^companion\/(?:.+\/)?[^/]+\.emulator\.mjs$/,
];

export const isRunner = (path) => RUNNER_PATTERNS.some((pattern) => pattern.test(path));

/**
 * The shared emulator session factory. A top-level script built on it drives
 * the Functions emulator (it clears the cycle 1 briefing by default), so it is
 * a native runner whatever its name.
 */
export const SESSION_FACTORY = 'createPc07AuthenticatedSession';
const ENTRY_CANDIDATE = /^scripts\/[^/]+\.mjs$/;
const UNIT_TEST = /\.test\.[mc]?[jt]sx?$/;

/**
 * Every runner `sources` holds: the files `isRunner` names, and each top-level
 * script whose own text or local imports name the session factory and that no
 * other script imports (a module another script imports is a helper; a unit
 * test importing it does not count).
 */
export function runnersIn(sources) {
  const importers = new Map();
  for (const [path, text] of Object.entries(sources)) {
    if (UNIT_TEST.test(path)) continue;
    for (const target of importTargets(path, text)) {
      if (target !== path && sources[target] !== undefined) importers.set(target, true);
    }
  }
  const factory = tokenPattern(SESSION_FACTORY);
  return Object.keys(sources).filter((path) => isRunner(path) || (ENTRY_CANDIDATE.test(path) && !UNIT_TEST.test(path)
    && !importers.has(path) && closure(path, sources).some((file) => factory.test(sources[file])))).sort();
}

/**
 * Every emulator proof file, runner or not. A proof that is not itself a
 * runner (such as `tests/reconnect/*.emulator.test.ts`) runs through a
 * wrapper runner whose Vitest config includes it, and is credited to it.
 */
export const PROOF_FILE_PATTERN = /(?:^|\/)[^/]+\.emulator(?:\.test)?\.(?:ts|tsx|mjs|js|cjs)$/;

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

const LOCAL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]((?:\.{1,2}|@)\/[^'"]+)['"]/g;

/**
 * The repository paths a module may name with a relative import or require,
 * or with the `@/` alias for `src/`. Compiled Functions
 * (`functions/lib/x.js`) map back to their source (`functions/src/x.ts`).
 */
function importTargets(path, source) {
  const targets = [];
  for (const [, specifier] of source.matchAll(LOCAL_IMPORT)) {
    const target = specifier.startsWith('@/')
      ? posix.normalize(`src/${specifier.slice(2)}`)
      : posix.normalize(posix.join(posix.dirname(path), specifier));
    const compiled = /^functions\/lib\/(.+)\.js$/.exec(target);
    if (compiled) targets.push(`functions/src/${compiled[1]}.ts`);
    targets.push(target, `${target}.ts`, `${target}.tsx`, `${target}.mjs`, `${target}.js`, `${target}/index.ts`,
      target.replace(/\.js$/, '.ts'));
  }
  return targets;
}

/**
 * The runner, the proof bodies credited to it, and every local module they
 * import, transitively, that `sources` holds.
 */
function closure(runner, sources, bodies = []) {
  const seen = new Set();
  const pending = [runner, ...bodies];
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
 *   sources: Record<string, string>, bodies?: Record<string, string[]>,
 *   runners?: Iterable<string> }} input
 *   `sources` maps repository paths to text for every runner and the local
 *   modules they import. `bodies` maps a wrapper runner to the proof files
 *   its Vitest config includes, which count as part of it. `runners` names the
 *   runners among `sources` (by default, `runnersIn(sources)`).
 * @returns {{ runner: string, reasons: string[] }[]} sorted by runner path.
 */
export function affectedRunners({ callables = [], projections = [], changedFiles = [], modules = [], sources, bodies = {}, runners = runnersIn(sources) }) {
  const changed = new Set(changedFiles);
  const affectedModules = new Set(modules);
  const names = [...new Set(callables)].map((name) => [name, tokenPattern(name)]);
  const documents = [...new Set(projections)];
  const result = [];
  for (const runner of [...runners].sort()) {
    const files = closure(runner, sources, bodies[runner]);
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

// ---------------------------------------------------------------------------
// From a diff to the changed callables, projections and Functions modules.
// ---------------------------------------------------------------------------

/** The Functions entry point: its exports are the deployed callables and triggers. */
export const FUNCTIONS_INDEX = 'functions/src/index.ts';

/**
 * Files whose change can alter every native proof: the Functions runtime and
 * its dependencies, and the Firestore rules, indexes and emulator config.
 */
export const EVERY_RUNNER_FILES = new Set([
  'firestore.rules',
  'firestore.indexes.json',
  'firebase.json',
  'functions/package.json',
  'functions/package-lock.json',
  'functions/tsconfig.json',
]);

/**
 * Path segments too common to name a projection. `sessions` is the root of
 * every session path and its document is written by most commands; `players`
 * holds each member's own document, which every callable reads to authorise
 * its caller and passes to helpers. Changes to either reach a runner through
 * the callables it calls by name (`claimSeat`, `assignRole`, `advanceTurn`).
 * `current` is the id of every singleton document, and `serverState` is a
 * collection of named singleton documents (`navigation`, `missionDeck`,
 * `pdfEscortWing`) whose document id names the projection instead.
 */
export const STRUCTURAL_SEGMENTS = new Set(['sessions', 'players', 'current', 'serverState']);

/** Changed line ranges per file from a unified diff (`git diff -U0`). */
export function parseDiff(text) {
  const files = [];
  let file = null;
  for (const line of text.split('\n')) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header) {
      file = { oldPath: header[1], newPath: header[2], oldLines: [], newLines: [], hunks: false };
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (!file.hunks && line.startsWith('--- ')) {
      file.oldPath = line === '--- /dev/null' ? null : line.replace(/^--- a\//, '');
      continue;
    }
    if (!file.hunks && line.startsWith('+++ ')) {
      file.newPath = line === '+++ /dev/null' ? null : line.replace(/^\+\+\+ b\//, '');
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    file.hunks = true;
    const range = (start, count) => (count === 0 ? [start, start + 1] : [start, start + count - 1]);
    file.oldLines.push(range(Number(hunk[1]), hunk[2] === undefined ? 1 : Number(hunk[2])));
    file.newLines.push(range(Number(hunk[3]), hunk[4] === undefined ? 1 : Number(hunk[4])));
  }
  return files;
}

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : bindingNames(element.name)));
}

function identifiers(node) {
  const found = new Set();
  const visit = (child) => {
    if (ts.isIdentifier(child)) found.add(child.text);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** Unwraps `x as const`, `x satisfies T`, `x!`, `(x)` and `Object.freeze(x)`. */
function unwrap(expression) {
  let node = expression;
  for (;;) {
    if (!node) return node;
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)
      || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
    else if (ts.isCallExpression(node) && node.getText().startsWith('Object.freeze(') && node.arguments.length === 1) node = node.arguments[0];
    else return node;
  }
}

/**
 * The rows of a table declared as one object literal, such as
 * `ACTION_ADMISSION = { getWolfRangeActionChoice: { ... }, ... }`: each row's
 * key and its lines, so a change inside one row can be traced to that key.
 */
function tableRows(statement, source, lineOf) {
  const declarations = statement.declarationList.declarations;
  if (declarations.length !== 1) return undefined;
  const table = unwrap(declarations[0].initializer);
  if (!table || !ts.isObjectLiteralExpression(table)) return undefined;
  const rows = [];
  for (const property of table.properties) {
    if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) return undefined;
    const lead = source.text.slice(property.pos, property.getStart(source));
    rows.push({ key: property.name.text, start: lineOf(property.pos) + (lead.includes('\n') ? 1 : 0), end: lineOf(property.end) });
  }
  return rows;
}

/**
 * The keys of the table rows that hold every changed line of a statement, or
 * undefined when a change touches the statement outside its rows.
 */
function changedRows(entry, ranges) {
  if (!entry.rows) return undefined;
  const keys = new Set();
  for (const [start, end] of ranges) {
    if (start > entry.end || end < entry.start) continue;
    const touched = entry.rows.filter((row) => start <= row.end && end >= row.start);
    const covered = touched.length > 0 && Math.min(...touched.map((row) => row.start)) <= start
      && Math.max(...touched.map((row) => row.end)) >= end;
    if (!covered) return undefined;
    for (const row of touched) keys.add(row.key);
  }
  return keys;
}

const REFERENCE_BUILDERS = new Set(['doc', 'collection', 'collectionGroup']);
// Calls that only read the reference they are given; any other call that is
// given a reference may write through it.
const READ_METHODS = new Set(['get', 'getAll', 'where', 'orderBy', 'limit', 'select', 'onSnapshot', 'count',
  'listDocuments', 'isEqual', 'doc', 'collection', 'collectionGroup']);
const WRITE_METHODS = new Set(['set', 'update', 'create', 'delete', 'add']);

const calledName = (call) => (ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text
  : ts.isIdentifier(call.expression) ? call.expression.text : null);

/**
 * What a path or reference is built from: its literal segments; the names it
 * is built from (`helpers`: path helpers such as `choicePath(id)`, constants,
 * and parameters, which resolve to nothing); the helpers called inside a
 * template or concatenation (`segmentHelpers`), whose single-segment literals
 * count, as `recordsCollection(kind)` in `sessions/${id}/${recordsCollection(kind)}`
 * returns `'alphaRecords'`; and each fallback (`a ?? b`, `a || b`,
 * `c ? a : b`) as its sides, so a fallback with one side that resolves to
 * nothing is printed as partly resolved rather than traced through the other.
 */
const emptyPath = () => ({ segments: new Set(), helpers: new Set(), segmentHelpers: new Set(), fallbacks: [] });
function mergePath(found, other) {
  for (const segment of other.segments) found.segments.add(segment);
  for (const helper of other.helpers) found.helpers.add(helper);
  for (const helper of other.segmentHelpers ?? []) found.segmentHelpers.add(helper);
  found.fallbacks.push(...(other.fallbacks ?? []));
}

/**
 * A Firestore path string. A literal counts as a path only when it holds a
 * `/`, unless `anyLiteral` (the argument of `.doc()` itself). `segment` marks
 * an operand of a template or concatenation.
 */
function describePath(node, source, bound, anyLiteral = false, depth = 0, segment = false) {
  const found = emptyPath();
  const inner = unwrap(node);
  if (!inner || depth > 4) return found;
  const side = (expression) => ({ ...describePath(expression, source, bound, anyLiteral, depth + 1),
    text: shorten(expression.getText(source).replace(/\s+/g, ' ')) });
  if (ts.isStringLiteralLike(inner) || ts.isTemplateExpression(inner)) {
    const text = inner.getText(source);
    if (anyLiteral || text.replace(/\$\{[^}]*\}/g, '').includes('/')) {
      for (const each of pathSegments(ts.isTemplateExpression(inner)
        ? inner.getText(source).replace(/\$\{[^}]*\}/g, '${}') : text)) found.segments.add(each);
    }
    if (ts.isTemplateExpression(inner)) {
      for (const span of inner.templateSpans) mergePath(found, describePath(span.expression, source, bound, false, depth + 1, true));
    }
  } else if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    mergePath(found, describePath(inner.left, source, bound, anyLiteral, depth + 1, true));
    mergePath(found, describePath(inner.right, source, bound, anyLiteral, depth + 1, true));
  } else if (ts.isBinaryExpression(inner) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]
    .includes(inner.operatorToken.kind)) {
    // A fallback such as `input.receiptPath ?? \`sessions/…\``.
    const sides = [side(inner.left), side(inner.right)];
    for (const each of sides) mergePath(found, each);
    found.fallbacks.push(sides);
  } else if (ts.isConditionalExpression(inner)) {
    const sides = [side(inner.whenTrue), side(inner.whenFalse)];
    for (const each of sides) mergePath(found, each);
    found.fallbacks.push(sides);
  } else if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression)) {
    found.helpers.add(inner.expression.text);
    if (segment) found.segmentHelpers.add(inner.expression.text);
  } else if (ts.isIdentifier(inner)) {
    if (bound.has(inner.text)) mergePath(found, describePath(bound.get(inner.text), source, bound, anyLiteral, depth + 1, segment));
    else found.helpers.add(inner.text);
  }
  return found;
}

/** The type annotation of the parameter an identifier names, from its enclosing functions. */
function parameterType(identifier, source) {
  for (let node = identifier.parent; node; node = node.parent) {
    if (!ts.isFunctionLike(node)) continue;
    const parameter = node.parameters.find((each) => ts.isIdentifier(each.name) && each.name.text === identifier.text);
    if (parameter) return parameter.type ? parameter.type.getText(source) : '';
  }
  return undefined;
}

// A transaction, batch or command writer: its write methods take the
// reference as their first argument (`tx.update(seat.ref, …)`).
const WRITER_NAME = /^(?:tx|txn|transaction|batch|writeBatch|bulkWriter|writer|writes)$/;
const WRITER_TYPE = /\b(?:Transaction|WriteBatch|BulkWriter|DomainWriter)\b/;
// A name or type that holds a Firestore reference (`seat.ref`, `seatRef`, `holder: DocumentReference`).
const REFERENCE_NAME = /(?:^r|R)ef(?:erence)?$/;
const REFERENCE_TYPE = /\b(?:DocumentReference|CollectionReference)\b/;

function isWriter(expression, source) {
  const inner = unwrap(expression);
  if (!inner) return false;
  if (ts.isPropertyAccessExpression(inner)) return WRITER_NAME.test(inner.name.text);
  if (!ts.isIdentifier(inner)) return false;
  return WRITER_NAME.test(inner.text) || WRITER_TYPE.test(parameterType(inner, source) ?? '');
}

function isReferenceLike(expression, source, bound, depth = 0) {
  const inner = unwrap(expression && ts.isAwaitExpression(expression) ? expression.expression : expression);
  if (!inner || depth > 4) return false;
  if (ts.isPropertyAccessExpression(inner)) return REFERENCE_NAME.test(inner.name.text);
  if (ts.isCallExpression(inner)) {
    const name = calledName(inner);
    return REFERENCE_BUILDERS.has(name) || (ts.isIdentifier(inner.expression) && REFERENCE_NAME.test(name));
  }
  if (!ts.isIdentifier(inner)) return false;
  if (REFERENCE_NAME.test(inner.text) || REFERENCE_TYPE.test(parameterType(inner, source) ?? '')) return true;
  return bound.has(inner.text) && isReferenceLike(bound.get(inner.text), source, bound, depth + 1);
}

/** The expressions a function body returns, outside functions nested in it. */
function returnedExpressions(body) {
  const found = [];
  const visit = (node) => {
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}

/**
 * A Firestore reference expression: a `.doc()`/`.collection()` chain, or a
 * call to a helper (such as `navigationStateRef(id)`) that may return one.
 * Returns its literal path segments, the helpers it calls or is built from,
 * its fallbacks, whether it is a `.doc()`/`.collection()` chain (`builder`),
 * and its text. In a write's reference position (`position`), a bare-name
 * helper's path arguments are read as `.doc()`'s are (`doc(db, inboxPath(id))`),
 * an unbound name counts as a helper, and a reference that resolves to
 * nothing (`seat.ref`, a parameter) is kept so it can be printed.
 */
function describeReference(node, source, bound, depth = 0, position = false) {
  const found = { ...emptyPath(), builder: false, position, text: '' };
  if (!node || depth > 4) return found;
  const inner = unwrap(ts.isAwaitExpression(node) ? node.expression : node);
  const finish = () => {
    if (!found.text && inner) found.text = shorten(inner.getText(source).replace(/\s+/g, ' '));
    return found;
  };
  if (inner && ts.isIdentifier(inner)) {
    if (bound.has(inner.text)) {
      const held = describeReference(bound.get(inner.text), source, bound, depth + 1, position);
      return held.text || !position ? held : { ...held, text: inner.text };
    }
    if (position) found.helpers.add(inner.text);
    return finish();
  }
  // In a write's reference position, a choice between references
  // (`partnerUid ? db.doc(…) : undefined`): each
  // side that is not empty is described, and one that resolves to nothing
  // while another resolves is printed as partly resolved.
  const choice = !position || !inner ? undefined : ts.isConditionalExpression(inner) ? [inner.whenTrue, inner.whenFalse]
    : ts.isBinaryExpression(inner) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]
      .includes(inner.operatorToken.kind) ? [inner.left, inner.right] : undefined;
  if (choice) {
    const sides = choice.filter((side) => !(ts.isIdentifier(unwrap(side)) && unwrap(side).text === 'undefined')
      && unwrap(side).kind !== ts.SyntaxKind.NullKeyword)
      .map((side) => describeReference(side, source, bound, depth + 1, position));
    for (const side of sides) {
      mergePath(found, side);
      found.builder ||= side.builder;
    }
    if (sides.length > 1) found.fallbacks.push(sides);
    return finish();
  }
  // An element of a list of references (`pointerRefs[index]`).
  if (position && inner && ts.isElementAccessExpression(inner)) {
    const list = describeReference(inner.expression, source, bound, depth + 1, position);
    mergePath(found, list);
    found.builder = list.builder;
    return finish();
  }
  if (!inner || !ts.isCallExpression(inner)) return position ? finish() : found;
  const name = calledName(inner);
  // A local function that returns a reference (`const refFor = (id) => db.doc(…)`),
  // or a list of references mapped from ids (`ids.map((id) => db.doc(…))`).
  const local = !position ? undefined
    : ts.isIdentifier(inner.expression) && bound.has(inner.expression.text) ? unwrap(bound.get(inner.expression.text))
    : name === 'map' && inner.arguments.length > 0 ? unwrap(inner.arguments[0]) : undefined;
  if (local && (ts.isArrowFunction(local) || ts.isFunctionExpression(local))) {
    const returned = ts.isBlock(local.body) ? returnedExpressions(local.body) : [local.body];
    for (const expression of returned) {
      const each = describeReference(expression, source, bound, depth + 1);
      mergePath(found, each);
      found.builder ||= each.builder;
    }
    if (found.builder || found.segments.size > 0 || found.helpers.size > 0) return finish();
  }
  if (ts.isIdentifier(inner.expression)) {
    found.helpers.add(inner.expression.text);
    if (position) for (const argument of inner.arguments) mergePath(found, describePath(argument, source, bound, true));
    return finish();
  }
  if (!REFERENCE_BUILDERS.has(name)) return position ? finish() : found;
  found.builder = true;
  found.text = shorten(inner.getText(source).replace(/\s+/g, ' '));
  for (const segment of firestoreSegments(inner.getText(source))) found.segments.add(segment);
  // Follow the chain's root, as in `navigationStateRef(id).collection('audit')`,
  // and each path argument, as in `db.doc(groupEventPath(id))`.
  let root = inner;
  while (root && (ts.isPropertyAccessExpression(root) || ts.isCallExpression(root))) {
    if (ts.isCallExpression(root) && ts.isIdentifier(root.expression)) found.helpers.add(root.expression.text);
    if (ts.isCallExpression(root) && REFERENCE_BUILDERS.has(calledName(root)) && root.arguments.length > 0) {
      mergePath(found, describePath(root.arguments[0], source, bound, true));
    }
    root = root.expression;
  }
  if (root && ts.isIdentifier(root) && bound.has(root.text)) {
    const parent = describeReference(bound.get(root.text), source, bound, depth + 1);
    mergePath(found, parent);
  }
  return found;
}

/**
 * The Firestore references a statement may write: references given to
 * `set`/`update`/`create`/`delete`/`add`, passed to any call that does not
 * only read them (such as a helper that writes an audit), or named by the
 * `reference` of a write plan. Variables are followed to the reference they
 * hold. Reads (`tx.get(ref)`) are left out, so code that only reads a
 * projection does not mark it changed. A write's own reference (the first
 * argument of a transaction or writer, or a reference whose method writes) is
 * kept even when it resolves to nothing, so it is printed rather than dropped.
 */
function writtenReferences(statement, source) {
  const bound = new Map();
  const written = [];
  const positions = new Set();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) bound.set(node.name.text, node.initializer);
    // A write plan (`{ kind: 'update', reference: seatRef, fields }`) names
    // the document a later executor writes.
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && node.name.text === 'reference') {
      written.push(node.initializer);
      positions.add(node.initializer);
    }
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'reference') {
      written.push(node.name);
      positions.add(node.name);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      bound.set(node.left.text, node.right);
    }
    if (ts.isCallExpression(node)) {
      const name = calledName(node);
      if (ts.isPropertyAccessExpression(node.expression) && WRITE_METHODS.has(name)) {
        const receiver = node.expression.expression;
        written.push(receiver);
        const [first] = node.arguments;
        if (first && isWriter(receiver, source)) positions.add(first);
        else if (isReferenceLike(receiver, source, bound)) positions.add(receiver);
        else if (first && isReferenceLike(first, source, bound)) positions.add(first);
      }
      if (!READ_METHODS.has(name)) written.push(...node.arguments);
    }
    ts.forEachChild(node, visit);
  };
  visit(statement);
  return written.map((node) => describeReference(node, source, bound, 0, positions.has(node)))
    .filter((found) => found.position || found.builder || found.segments.size > 0 || found.helpers.size > 0);
}

/** The names a statement calls directly (`recordAudit(tx, id)`), for helper writes. */
function calledNames(statement) {
  const names = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) names.add(node.expression.text);
    ts.forEachChild(node, visit);
  };
  visit(statement);
  return names;
}

/**
 * What a declaration returns or holds, for reference and path helpers: the
 * literal segments of the references or path strings it returns (or of the
 * string constant it declares), and the helpers they are built from.
 */
function returnedReferences(statement, source) {
  const found = { ...emptyPath(), literals: new Set() };
  const bound = new Map();
  const add = (node) => {
    for (const segment of firestoreSegments(node.getText(source))) found.segments.add(segment);
    mergePath(found, describePath(node, source, bound));
    for (const literal of describePath(node, source, bound, true).segments) found.literals.add(literal);
    const reference = describeReference(node, source, bound);
    if (reference.builder) mergePath(found, reference);
  };
  const bind = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) bound.set(node.name.text, node.initializer);
    ts.forEachChild(node, bind);
  };
  bind(statement);
  const visit = (node) => {
    if (ts.isReturnStatement(node) && node.expression) add(node.expression);
    if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) add(node.body);
    ts.forEachChild(node, visit);
  };
  visit(statement);
  if (ts.isVariableStatement(statement)) {
    for (const declaration of statement.declarationList.declarations) {
      const value = unwrap(declaration.initializer);
      if (value && ts.isStringLiteralLike(value)) mergePath(found, describePath(value, source, bound, true));
      // A module-level reference (`const configRef = db.doc('config/app')`).
      const reference = describeReference(value, source, bound);
      if (reference.builder) mergePath(found, reference);
    }
  }
  return found;
}

const hasModifier = (node, kind) => (ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [])
  .some((modifier) => modifier.kind === kind);

/**
 * Top-level statements of a TypeScript module with the names each declares and
 * the identifiers it uses, plus its imports and exports. A statement that
 * declares nothing (an expression, `export *`) is `*`: it can change the whole
 * module.
 */
export function analyseModule(path, text, resolveSpecifier) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line + 1;
  const statements = [];
  const imports = new Map();
  const exports = new Map();
  const stars = [];
  for (const statement of source.statements) {
    const entry = { start: lineOf(statement.pos), end: lineOf(statement.end), names: [], refs: new Set(), text: statement.getText(source) };
    statements.push(entry);
    if (ts.isImportDeclaration(statement)) {
      const from = resolveSpecifier(path, statement.moduleSpecifier.text);
      const clause = statement.importClause;
      if (clause?.name) {
        entry.names.push(clause.name.text);
        if (from) imports.set(clause.name.text, { from, name: 'default' });
      }
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        entry.names.push(bindings.name.text);
        if (from) imports.set(bindings.name.text, { from, name: '*' });
      } else if (bindings) {
        for (const element of bindings.elements) {
          entry.names.push(element.name.text);
          if (from) imports.set(element.name.text, { from, name: (element.propertyName ?? element.name).text });
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const from = statement.moduleSpecifier ? resolveSpecifier(path, statement.moduleSpecifier.text) : null;
      if (!statement.exportClause) {
        if (from) stars.push(from);
        entry.names.push('*');
      } else if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          const exported = element.name.text;
          const local = (element.propertyName ?? element.name).text;
          if (statement.moduleSpecifier) {
            // `export { a as b } from './x'` behaves as an import of `b` that is exported.
            if (from) imports.set(exported, { from, name: local });
            exports.set(exported, exported);
            entry.names.push(exported);
          } else {
            exports.set(exported, local);
            entry.names.push(local);
          }
        }
      } else {
        entry.names.push('*');
      }
      continue;
    }
    entry.refs = identifiers(statement);
    entry.writes = writtenReferences(statement, source);
    entry.calls = calledNames(statement);
    entry.returns = returnedReferences(statement, source);
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    if (ts.isVariableStatement(statement)) {
      entry.names.push(...statement.declarationList.declarations.flatMap((declaration) => bindingNames(declaration.name)));
      entry.rows = tableRows(statement, source, lineOf);
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)
      || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement))
      && statement.name && ts.isIdentifier(statement.name)) {
      entry.names.push(statement.name.text);
    } else if (ts.isExportAssignment(statement)) {
      entry.names.push('default');
      exports.set('default', 'default');
    } else {
      entry.names.push('*');
    }
    if (exported) for (const name of entry.names) exports.set(isDefault ? 'default' : name, name);
  }
  const names = new Set(statements.flatMap((entry) => entry.names).filter((name) => name !== '*'));
  return { path, statements, imports, exports, stars, names };
}

const overlaps = (entry, ranges) => ranges.some(([start, end]) => start <= entry.end && end >= entry.start);

async function listFiles(root, directory, keep) {
  const found = [];
  const walk = async (relative) => {
    let entries;
    try {
      entries = await readdir(join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'lib' || entry.name.startsWith('.')) continue;
      const path = posix.join(relative, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (keep(path)) found.push(path);
    }
  };
  await walk(directory);
  return found.sort();
}

function specifierResolver(root) {
  return (from, specifier) => {
    if (!specifier.startsWith('.')) return null;
    const target = posix.normalize(posix.join(posix.dirname(from), specifier));
    const candidates = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`, target.replace(/\.js$/, '.ts')];
    return candidates.find((candidate) => /\.tsx?$/.test(candidate) && existsSync(join(root, candidate))) ?? null;
  };
}

/** Every Functions module (tests excluded) and the repository modules they import. */
async function loadFunctionsGraph(root) {
  const resolveSpecifier = specifierResolver(root);
  const modules = new Map();
  const pending = await listFiles(root, 'functions/src', (path) => /\.ts$/.test(path) && !/\.test\.ts$/.test(path) && !/\.d\.ts$/.test(path));
  while (pending.length > 0) {
    const path = pending.pop();
    if (modules.has(path)) continue;
    const module = analyseModule(path, await readFile(join(root, path), 'utf8'), resolveSpecifier);
    modules.set(path, module);
    for (const { from } of module.imports.values()) if (!modules.has(from)) pending.push(from);
    for (const from of module.stars) if (!modules.has(from)) pending.push(from);
  }
  return modules;
}

/** The declarations an export resolves to, following re-exports; `module#*` when unknown. */
function resolveExport(modules, path, exported, seen = new Set()) {
  const module = modules.get(path);
  if (!module || seen.has(`${path}#${exported}`)) return [`${path}#*`];
  seen.add(`${path}#${exported}`);
  const local = module.exports.get(exported);
  if (local !== undefined) {
    const imported = module.imports.get(local);
    if (imported) return imported.name === '*' ? [`${imported.from}#*`] : resolveExport(modules, imported.from, imported.name, seen);
    return [`${path}#${local}`];
  }
  for (const star of module.stars) {
    const starModule = modules.get(star);
    if (starModule && (starModule.exports.has(exported) || starModule.stars.length > 0)) {
      const keys = resolveExport(modules, star, exported, seen);
      if (!keys.every((key) => key.endsWith('#*'))) return keys;
    }
  }
  return [`${path}#*`];
}

/**
 * Who depends on each declaration: `module#name` -> the declarations whose
 * code names it, in its own module or through an import. A name that only
 * collides with a local variable still counts, which can over-list but never
 * misses a use.
 */
function dependents(modules) {
  const graph = new Map();
  const add = (target, dependent) => {
    if (!graph.has(target)) graph.set(target, new Set());
    graph.get(target).add(dependent);
  };
  for (const module of modules.values()) {
    for (const name of module.names) add(`${module.path}#${name}`, `${module.path}#*`);
    for (const entry of module.statements) {
      const own = entry.names.includes('*') ? [...module.names] : entry.names;
      const targets = new Set();
      for (const ref of entry.refs) {
        const imported = module.imports.get(ref);
        if (imported) {
          const keys = imported.name === '*' ? [`${imported.from}#*`] : resolveExport(modules, imported.from, imported.name);
          for (const key of keys) targets.add(key);
        } else if (module.names.has(ref)) {
          targets.add(`${module.path}#${ref}`);
        }
      }
      // A re-export depends on what it re-exports.
      for (const name of entry.names) {
        const imported = module.imports.get(name);
        if (imported && module.exports.get(name) === name && !entry.refs.size) {
          for (const key of imported.name === '*' ? [`${imported.from}#*`] : resolveExport(modules, imported.from, imported.name)) targets.add(key);
        }
      }
      for (const target of targets) for (const name of own) add(target, `${module.path}#${name}`);
    }
  }
  return graph;
}

/** Firestore path segments a statement names in `.doc()`, `.collection()` or `.collectionGroup()`. */
function firestoreSegments(text) {
  const segments = new Set();
  const call = /\.(?:doc|collection|collectionGroup)\(\s*(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`([^`]*)`)/g;
  for (const match of text.matchAll(call)) {
    const path = (match[1] ?? match[2] ?? match[3]).replace(/\$\{[^}]*\}/g, '/');
    for (const segment of path.split('/')) if (SEGMENT.test(segment)) segments.add(segment);
  }
  return segments;
}

const shorten = (text) => (text.length > 90 ? `${text.slice(0, 87)}...` : text);

const TRIGGER = /\bon(?:Schedule|Document\w*|TaskDispatched|MessagePublished|Request|Object\w+)\s*[<(]/;
const CALLABLE = /\b(?:onCall|auditedOnCall)\s*[<(]/;

/**
 * Whether an exported declaration is a scheduler or trigger rather than a
 * callable: it names a trigger builder itself, or (when it is no `onCall`) a
 * factory it calls does, up to three factories deep, as
 * `createAutomaticScoutResolver` returns `onDocumentWritten`. Every route is
 * explored to its own depth (no shared visited set), so a factory reached
 * deeper through a sibling branch still counts at its shallower depth; the
 * depth limit alone ends the recursion.
 */
function isTriggerDeclaration(module, entry, declarationsOf, depth = 0) {
  if (depth > 0 && CALLABLE.test(entry.text)) return false;
  if (TRIGGER.test(entry.text)) return true;
  if (CALLABLE.test(entry.text) || depth >= 3) return false;
  return [...(entry.calls ?? [])].some((name) => declarationsOf(module, name)
    .some(({ module: owner, entry: factory }) => isTriggerDeclaration(owner, factory, declarationsOf, depth + 1)));
}

/** Every emulator proof file in the repository, outside dependencies and build output. */
async function listProofFiles(root) {
  const found = [];
  const walk = async (relative) => {
    let entries;
    try {
      entries = await readdir(join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = relative ? posix.join(relative, entry.name) : entry.name;
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || ['dist', 'coverage', 'functions/lib'].includes(path)) continue;
      if (entry.isDirectory()) await walk(path);
      else if (PROOF_FILE_PATTERN.test(path)) found.push(path);
    }
  };
  await walk('');
  return found.sort();
}

const globPattern = (glob) => new RegExp(`^${glob.split(/(\*\*\/|\*)/).map((part) => (
  part === '**/' ? '(?:.+/)?' : part === '*' ? '[^/]*' : escape(part))).join('')}$`);

/**
 * The proof files a wrapper runner runs through a Vitest config it names, from
 * the config's literal `include` globs.
 */
async function wrapperBodies(root, runner, text, proofFiles) {
  const bodies = new Set();
  for (const [, config] of text.matchAll(/['"`]([\w./-]*vitest[\w.-]*\.config\.[mc]?[jt]s)['"`]/g)) {
    for (const path of [posix.normalize(config), posix.normalize(posix.join(posix.dirname(runner), config))]) {
      let configText;
      try {
        configText = await readFile(join(root, path), 'utf8');
      } catch {
        continue;
      }
      for (const [, list] of configText.matchAll(/\binclude\s*:\s*\[([^\]]*)\]/g)) {
        for (const [, single, double] of list.matchAll(/'([^']+)'|"([^"]+)"/g)) {
          const pattern = globPattern(single ?? double);
          for (const file of proofFiles) if (pattern.test(file)) bodies.add(file);
        }
      }
      break;
    }
  }
  return [...bodies].sort();
}

/**
 * The runners, the proof bodies credited to wrapper runners, every local
 * module they import (scripts, `.ts` harnesses and the `src/` client modules
 * they reach), and the proof files no runner runs, as `affectedRunners`
 * expects.
 */
async function loadRunnerSources(root) {
  const proofFiles = await listProofFiles(root);
  const loader = (sources, pending) => async (path) => {
    if (sources[path] !== undefined) return;
    let text;
    try {
      text = await readFile(join(root, path), 'utf8');
    } catch {
      return;
    }
    sources[path] = text;
    for (const target of importTargets(path, text)) {
      if (target.startsWith('functions/')) continue; // Functions modules are matched through `modules`.
      if (/\.(?:mjs|js|cjs|ts|tsx)$/.test(target) && existsSync(join(root, target))) pending.push(target);
    }
  };
  // Every top-level script and what it imports, to find the entry scripts
  // built on the session factory (`runnersIn`), which no name pattern marks.
  const scripts = {};
  const scriptPending = (await readdir(join(root, 'scripts')).catch(() => []))
    .map((name) => `scripts/${name}`).filter((path) => ENTRY_CANDIDATE.test(path));
  const loadScript = loader(scripts, scriptPending);
  while (scriptPending.length > 0) await loadScript(scriptPending.pop());
  const runners = [...new Set([...proofFiles.filter(isRunner), ...runnersIn(scripts)])].sort();
  const sources = {};
  const bodies = {};
  const pending = [...runners];
  const load = loader(sources, pending);
  for (const runner of runners) {
    await load(runner);
    const credited = await wrapperBodies(root, runner, sources[runner] ?? '', proofFiles);
    if (credited.length > 0) bodies[runner] = credited;
    pending.push(...credited);
  }
  while (pending.length > 0) await load(pending.pop());
  const creditedFiles = new Set(Object.values(bodies).flat());
  const uncreditedProofs = proofFiles.filter((path) => !isRunner(path) && !creditedFiles.has(path));
  return { sources, bodies, runners, uncreditedProofs };
}

/**
 * Analyses a `git diff -U0` against the repository at `root`.
 *
 * @param {{ root: string, diff: string, readOld: (path: string) => Promise<string | null> }} input
 *   `readOld` returns a file as it was on the diff's old side.
 */
export async function analyseChange({ root, diff, readOld }) {
  const files = parseDiff(diff);
  const modules = await loadFunctionsGraph(root);
  const resolveSpecifier = specifierResolver(root);
  const graph = dependents(modules);
  const seeds = new Set();
  const removedCallables = new Set();
  const index = modules.get(FUNCTIONS_INDEX);
  const callableNames = new Set(index ? index.exports.keys() : []);
  const rowCallables = new Set();
  const rowTables = new Set();

  // A change confined to rows of a table keyed by callable name (such as
  // ACTION_ADMISSION) changes those callables, not every reader that looks a
  // row up by name. Code that enumerates the whole table is still changed
  // (see below). A row keyed by anything else changes the whole table.
  const seedStatement = (path, entry, ranges) => {
    const keys = ranges ? changedRows(entry, ranges) : undefined;
    if (keys && keys.size > 0 && [...keys].every((key) => callableNames.has(key))) {
      for (const key of keys) rowCallables.add(key);
      for (const name of entry.names) rowTables.add(`${path}#${name}`);
      return;
    }
    seedNames(path, entry.names);
  };
  const oldStatements = [];

  const seedNames = (path, names) => {
    const module = modules.get(path);
    if (!module) return;
    for (const name of names) {
      if (name === '*') {
        for (const each of module.names) seeds.add(`${path}#${each}`);
        seeds.add(`${path}#*`);
      } else if (module.names.has(name)) {
        seeds.add(`${path}#${name}`);
      }
    }
  };

  for (const file of files) {
    if (file.newPath && modules.has(file.newPath)) {
      const module = modules.get(file.newPath);
      for (const entry of module.statements) {
        if (!file.hunks) seedNames(file.newPath, entry.names);
        else if (overlaps(entry, file.newLines)) seedStatement(file.newPath, entry, file.newLines);
      }
    }
    if (file.oldPath && /\.tsx?$/.test(file.oldPath) && !/\.test\.tsx?$/.test(file.oldPath)
      && (file.oldPath.startsWith('functions/src/') || modules.has(file.oldPath))) {
      const text = await readOld(file.oldPath);
      if (text === null) continue;
      const old = analyseModule(file.oldPath, text, resolveSpecifier);
      for (const entry of old.statements) {
        if (file.hunks && !overlaps(entry, file.oldLines)) continue;
        oldStatements.push({ path: file.newPath ?? file.oldPath, entry });
        if (file.hunks) seedStatement(file.newPath ?? file.oldPath, entry, file.oldLines);
        else seedNames(file.newPath ?? file.oldPath, entry.names);
        if (file.oldPath === FUNCTIONS_INDEX) {
          for (const [exported, local] of old.exports) {
            if (entry.names.includes(local) || entry.names.includes('*')) removedCallables.add(exported);
          }
        }
      }
    }
  }

  // Code that enumerates a table whose rows changed (`Object.keys(TABLE)`,
  // `Object.values`, `Object.entries`, `for (… in TABLE)`) runs every row, so
  // it is changed, as the command-receipt cases built from every
  // ACTION_ADMISSION row are.
  if (rowTables.size > 0) {
    for (const module of modules.values()) {
      const locals = [];
      for (const key of rowTables) {
        const [path, name] = key.split('#');
        if (module.path === path) locals.push(name);
        for (const [local, imported] of module.imports) {
          if (imported.name === '*') {
            if (imported.from === path) locals.push(`${local}.${name}`);
          } else if (resolveExport(modules, imported.from, imported.name).includes(key)) {
            locals.push(local);
          }
        }
      }
      if (locals.length === 0) continue;
      const enumerates = locals.map((local) => new RegExp(
        `\\b(?:Object\\.(?:keys|values|entries)|Reflect\\.ownKeys)\\(\\s*${escape(local)}(?![A-Za-z0-9_$])`
        + `|\\bin\\s+${escape(local)}(?![A-Za-z0-9_$.])`));
      for (const entry of module.statements) {
        if (enumerates.some((pattern) => pattern.test(entry.text))) seedNames(module.path, entry.names);
      }
    }
  }

  const affected = new Set();
  const pending = [...seeds];
  while (pending.length > 0) {
    const key = pending.pop();
    if (affected.has(key)) continue;
    affected.add(key);
    for (const next of graph.get(key) ?? []) if (!affected.has(next)) pending.push(next);
  }

  const callables = new Set([...removedCallables, ...rowCallables]);
  if (index) {
    for (const exported of index.exports.keys()) {
      if (resolveExport(modules, FUNCTIONS_INDEX, exported).some((key) => affected.has(key))) callables.add(exported);
    }
  }

  const affectedModules = [...modules.keys()]
    .filter((path) => path !== FUNCTIONS_INDEX && affected.has(`${path}#*`))
    .sort();

  // The declarations a name in `module` resolves to, in it or through imports.
  const declarationsOf = (module, name) => {
    const imported = module.imports.get(name);
    const keys = imported && imported.name !== '*' ? resolveExport(modules, imported.from, imported.name)
      : module.names.has(name) ? [`${module.path}#${name}`] : [];
    return keys.flatMap((key) => {
      const [path, local] = key.split('#');
      const owner = modules.get(path);
      const declaration = owner?.statements.find((other) => other.names.includes(local));
      return declaration ? [{ module: owner, entry: declaration }] : [];
    });
  };
  // The literal segments a reference or path helper returns, following the
  // helpers it is built from (`choicePath` -> `choicesPath`), in any module.
  // A helper called inside a template or concatenation (`anyLiteral`) also
  // counts the single-segment literals it returns.
  const helperSegments = (module, helper, seen = new Set(), anyLiteral = false) => {
    const segments = [];
    for (const { module: owner, entry } of declarationsOf(module, helper)) {
      if (seen.has(entry) || !entry.returns) continue;
      seen.add(entry);
      segments.push(...entry.returns.segments);
      if (anyLiteral) segments.push(...entry.returns.literals);
      for (const next of entry.returns.helpers) segments.push(...helperSegments(owner, next, seen));
      for (const next of entry.returns.segmentHelpers) segments.push(...helperSegments(owner, next, seen, true));
    }
    return segments;
  };
  // The segments a path or reference description resolves to.
  const resolvePath = (module, found) => {
    const segments = new Set(found.segments);
    if (!module) return segments;
    for (const helper of found.helpers) for (const segment of helperSegments(module, helper)) segments.add(segment);
    for (const helper of found.segmentHelpers) for (const segment of helperSegments(module, helper, new Set(), true)) segments.add(segment);
    return segments;
  };
  // The side of a fallback that resolves to nothing while another side
  // resolves, in the path itself or in a helper it is built from; or undefined.
  const unresolvedSide = (module, found, seen = new Set()) => {
    for (const sides of found.fallbacks) {
      const resolved = sides.map((side) => resolvePath(module, side).size > 0);
      if (resolved.includes(true) && resolved.includes(false)) return sides[resolved.indexOf(false)].text;
    }
    if (!module) return undefined;
    for (const helper of found.helpers) {
      for (const { module: owner, entry } of declarationsOf(module, helper)) {
        if (seen.has(entry) || !entry.returns) continue;
        seen.add(entry);
        const side = unresolvedSide(owner, entry.returns, seen);
        if (side) return `${side} (in ${helper})`;
      }
    }
    return undefined;
  };
  // Every reference a declaration writes, and the ones its helpers write, in
  // its module or another, transitively, each with its resolved segments.
  const eachWrite = (module, entry, path, visit, visited = new Set()) => {
    if (!entry.writes || visited.has(entry)) return;
    visited.add(entry);
    for (const reference of entry.writes) {
      visit({ reference, segments: resolvePath(module, reference), partly: unresolvedSide(module, reference), entry, path });
    }
    if (!module) return;
    for (const name of entry.calls ?? []) {
      for (const callee of declarationsOf(module, name)) eachWrite(callee.module, callee.entry, callee.module.path, visit, visited);
    }
  };

  // Projections: Firestore paths an affected declaration may write, directly
  // or through a reference or path helper it calls (in its module or
  // imported). A `.doc()`/`.collection()` write whose path the tool cannot
  // resolve, or resolves only through one side of a fallback, is reported as
  // not analysed, never dropped.
  const projections = new Set();
  const notAnalysed = new Map();
  const notAnalysedWrite = (file, declaration, reason) => {
    const key = `${file}\0${declaration}\0${reason}`;
    if (!notAnalysed.has(key)) notAnalysed.set(key, { file, declaration, reason });
  };
  const visitedWriters = new Set();
  const recordWrite = ({ reference, segments, partly, entry, path }) => {
    for (const segment of segments) projections.add(segment);
    if ((reference.builder || reference.position) && segments.size === 0) {
      notAnalysedWrite(path, entry.names.join(', '), `writes ${reference.text}, whose path the tool cannot resolve`);
    } else if ((reference.builder || reference.position) && partly) {
      notAnalysedWrite(path, entry.names.join(', '), `writes ${reference.text}, whose path is only partly resolved:`
        + ` ${partly} resolves to nothing`);
    }
  };
  for (const module of modules.values()) {
    for (const entry of module.statements) {
      if (entry.names.some((name) => affected.has(`${module.path}#${name}`))) eachWrite(module, entry, module.path, recordWrite, visitedWriters);
    }
  }
  for (const { path, entry } of oldStatements) eachWrite(modules.get(path), entry, path, recordWrite, visitedWriters);
  for (const segment of STRUCTURAL_SEGMENTS) projections.delete(segment);

  // A changed scheduler or trigger that writes a structural document (the
  // session root, a member's own record) reaches no runner: runners call
  // callables by name, and the structural segments name no projection.
  if (index) {
    for (const exported of [...callables].sort()) {
      for (const key of resolveExport(modules, FUNCTIONS_INDEX, exported)) {
        const [path, name] = key.split('#');
        const owner = modules.get(path);
        const entry = owner?.statements.find((other) => other.names.includes(name));
        if (!entry || !isTriggerDeclaration(owner, entry, declarationsOf)) continue;
        const structural = new Set();
        eachWrite(owner, entry, path, ({ segments }) => {
          if (segments.size > 0 && [...segments].every((segment) => STRUCTURAL_SEGMENTS.has(segment))) {
            for (const segment of segments) structural.add(segment);
          }
        });
        if (structural.size > 0) {
          notAnalysedWrite(path, exported, `a scheduler or trigger that writes ${[...structural].sort().join('/')} documents;`
            + ' no runner calls it by name');
        }
      }
    }
  }

  const { sources, bodies, runners: runnerPaths, uncreditedProofs } = await loadRunnerSources(root);
  const changedFiles = [...new Set(files.flatMap(({ oldPath, newPath }) => [oldPath, newPath]).filter(Boolean))].sort();
  const runners = affectedRunners({
    callables: [...callables].sort(),
    projections: [...projections].sort(),
    changedFiles,
    modules: affectedModules,
    sources,
    bodies,
    runners: runnerPaths,
  });

  const everyRunner = changedFiles.filter((path) => EVERY_RUNNER_FILES.has(path));
  if (everyRunner.length > 0) {
    const byRunner = new Map(runners.map((entry) => [entry.runner, entry]));
    for (const runner of runnerPaths) {
      if (!byRunner.has(runner)) byRunner.set(runner, { runner, reasons: [] });
      byRunner.get(runner).reasons.push(...everyRunner.map((path) => `changed ${path} (every runner)`));
    }
    runners.splice(0, runners.length, ...[...byRunner.values()].sort((a, b) => a.runner.localeCompare(b.runner)));
  }

  const unanalysed = changedFiles.filter((path) => !modules.has(path) && sources[path] === undefined
    && !EVERY_RUNNER_FILES.has(path) && !/\.md$/.test(path) && !/\.test\.tsx?$/.test(path)
    && !path.startsWith('docs/'));

  return {
    callables: [...callables].sort(),
    projections: [...projections].sort(),
    modules: affectedModules,
    runners,
    unanalysed,
    uncreditedProofs,
    notAnalysedWrites: [...notAnalysed.values()].sort((a, b) => a.file.localeCompare(b.file)
      || a.declaration.localeCompare(b.declaration) || a.reason.localeCompare(b.reason)),
  };
}

// ---------------------------------------------------------------------------
// CLI: npm run proofs:affected -- <base>
// ---------------------------------------------------------------------------

function git(root, args) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function formatReport({ base, mergeBase, result }) {
  const lines = [
    `Native proofs affected since ${base} (merge base ${mergeBase.slice(0, 12)}, working tree included):`,
    '',
  ];
  const notAnalysedWrites = result.notAnalysedWrites ?? [];
  if (result.runners.length === 0) {
    lines.push(notAnalysedWrites.length > 0 ? '  none traced; see "Not analysed — must rerun or waive" below' : '  none');
  }
  for (const { runner, reasons } of result.runners) {
    const shown = reasons.slice(0, 6).join('; ');
    lines.push(`  ${runner}`, `      ${shown}${reasons.length > 6 ? `; and ${reasons.length - 6} more` : ''}`);
  }
  lines.push('', `Changed callables (${result.callables.length}): ${result.callables.join(', ') || 'none'}`);
  lines.push(`Changed projection path segments (${result.projections.length}): ${result.projections.join(', ') || 'none'}`);
  lines.push(`Affected Functions modules (${result.modules.length}): ${result.modules.join(', ') || 'none'}`);
  if (notAnalysedWrites.length > 0) {
    lines.push('', `Not analysed — must rerun or waive (${notAnalysedWrites.length}): writes the tool cannot trace to runners.`
      + ' Rerun every runner that can reach each, or waive it with a reason:');
    for (const { file, declaration, reason } of notAnalysedWrites) lines.push(`  ${file} ${declaration}: ${reason}`);
  }
  if (result.uncreditedProofs?.length > 0) {
    lines.push('', `Emulator proofs with no runner found (${result.uncreditedProofs.length}); not analysed, so rerun each by hand:`);
    for (const path of result.uncreditedProofs) lines.push(`  ${path}`);
  }
  const client = result.unanalysed.filter((path) => path.startsWith('src/'));
  const other = result.unanalysed.filter((path) => !path.startsWith('src/'));
  if (other.length > 0) {
    lines.push('', `Not analysed (${other.length}); the tool cannot trace these to runners, so judge the runners they can affect by hand:`);
    for (const path of other) lines.push(`  ${path}`);
  }
  if (client.length > 0) {
    lines.push('', `Client files not analysed (${client.length}); judge browser-member runners against these by hand:`);
    for (const path of client) lines.push(`  ${path}`);
  } else if (result.callables.length > 0) {
    lines.push('', 'Browser-member runners call changed callables through the client, which runners never name: judge them by hand.');
  }
  lines.push('', 'Rerun each listed runner, or waive it with a reason in the review or release record.');
  return lines.join('\n');
}

async function main(argv) {
  const json = argv.includes('--json');
  const base = argv.find((arg) => !arg.startsWith('--')) ?? 'origin/main';
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const mergeBase = git(root, ['merge-base', base, 'HEAD']).trim();
  const diff = git(root, ['diff', '-U0', '--no-renames', '--no-color', '--no-ext-diff', mergeBase]);
  const readOld = async (path) => {
    try {
      return git(root, ['show', `${mergeBase}:${path}`]);
    } catch {
      return null;
    }
  };
  const result = await analyseChange({ root, diff, readOld });
  process.stdout.write(json ? `${JSON.stringify({ base, mergeBase, ...result }, null, 2)}\n` : `${formatReport({ base, mergeBase, result })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
