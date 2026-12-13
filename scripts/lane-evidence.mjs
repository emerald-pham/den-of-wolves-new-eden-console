#!/usr/bin/env node
// A lane's mechanical evidence as one block for its handback (#685).
//
//   npm run lane:evidence -- <base> [--library <dir>]
//
// <base> is the branch the lane merges into, such as origin/integration/release-0601-20261209.
// The block has five sections, each PASS, FAIL or SKIPPED, and the command exits 1 on any FAIL.
// The closing RESULT line names every SKIPPED section, since a skipped check is not a pass:
//
//   RESULT: PASS, 1 SKIPPED (private source 7-word runs)
//
//
//   proofs:affected             its own report (scripts/proofs-affected.mjs); FAIL if it errors.
//   private source 7-word runs  runs of seven or more words shared by the lane's added lines or
//                               commit messages and the private source library. Only where each
//                               run is and its length are printed, never its words. The library
//                               path is local configuration, never committed: --library, then
//                               DOW_PRIVATE_SOURCE_LIBRARY, then `git config dow.privateSourceLibrary`.
//                               With none configured (as in CI) the section is SKIPPED; a
//                               configured library that is missing or unreadable is a FAIL.
//   commit messages             closing keywords (scripts/pr-closing-keywords.mjs) and
//                               attribution lines.
//   git diff --check            whitespace errors against the merge base, working tree included.
//   existing tests modified     each test file that existed at the merge base and that a lane
//                               commit changes, counting the shared contrast module every
//                               render check imports as a test file. A test-only commit is listed for a
//                               not-a-weakening review; a commit that also changes a non-test
//                               file is a FAIL (CLAUDE.md: never modify an existing test in the
//                               code commit it covers). Merge commits are left out.
//
// The diff and the commits run from the merge base of <base> and HEAD.
//
//   npm run lane:evidence -- --whole-tree [--library <dir>]
//
// #701: the private-source section above reads only the lane's added lines, so material already in
// the tree never comes up there. --whole-tree reads every tracked text file instead and prints counts
// and locations only, never matched words or library file names. It fails on a run of seven or more
// library words that config/private-source-reviewed-runs.json does not record with a reason for that
// file (by the SHA-256 of the run's words, so the record holds no library text, and as many copies as
// the entry's count, one by default), on a recorded run that is gone or found fewer times, and on a line that
// names a rulebook: a library PDF's file-name stem, its title followed by its version, or the first
// two words of a longer title (an edition name). A plain description such as "the v1.1 A4
// single-sided print PDF" passes.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { findClosingReferences } from './pr-closing-keywords.mjs';

const execFileAsync = promisify(execFile);
const RUN_WORDS = 7;
const LIBRARY_ENV = 'DOW_PRIVATE_SOURCE_LIBRARY';
const LIBRARY_GIT_CONFIG = 'dow.privateSourceLibrary';
const REVIEWED_RUNS = 'config/private-source-reviewed-runs.json';
const ATTRIBUTION = [
  [/^\s*co-authored-by:/im, 'Co-Authored-By line'],
  [/^\s*claude-session:/im, 'Claude-Session line'],
  [/generated with \[?claude code/i, '"Generated with Claude Code" line'],
];

/**
 * Test files, for the existing-tests section: unit and rules tests, fixtures, the `scripts/test-*`
 * runners, emulator proofs and the render and proof scripts.
 */
const TEST_PATHS = [
  /\.(?:test|spec)\.[cm]?[jt]sx?$/,
  /^tests\//,
  /(?:^|\/)(?:__tests__|__fixtures__|fixtures)\//,
  /^scripts\/(?:.+\/)?test-[^/]+\.[cm]?js$/,
  /\.emulator(?:\.test)?\.[cm]?[jt]s$/,
  /^scripts\/(?:.+\/)?prompt-\d+[^/]*\.mjs$/,
  /^scripts\/(?:.+\/)?[^/]+-(?:render|proof)\.mjs$/,
  // The shared colour parser and contrast calculation: every migrated contrast verdict depends on it.
  /^scripts\/render-contrast\.(?:mjs|d\.mts)$/,
];
export const isTestPath = (path) => TEST_PATHS.some((pattern) => pattern.test(path));

async function run(command, args, cwd, { allowFailure = false } = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (!allowFailure || typeof error.code !== 'number') throw error;
    return { code: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}

const git = async (root, ...args) => (await run('git', ['-c', 'core.quotePath=false', ...args], root)).stdout;
const indent = (text) => text.replace(/\s+$/, '').split('\n').map((line) => `  ${line}`);

async function proofsSection(root, base) {
  const result = await run(process.execPath, [join(root, 'scripts', 'proofs-affected.mjs'), base], root, { allowFailure: true });
  const lines = indent(`${result.stdout}${result.stderr}`);
  return { name: 'proofs:affected', status: result.code === 0 ? 'PASS' : 'FAIL',
    lines: result.code === 0 ? lines : [`  proofs:affected exited ${result.code}:`, ...lines] };
}

// --- private source ------------------------------------------------------------------------

/** Words as the 0.5.97 checker counts them: NFKC, lower case, apostrophes joined, [a-z0-9] runs. */
export function words(text) {
  const folded = String(text).normalize('NFKC').toLowerCase()
    .replace(/[‘’]/g, "'").replace(/­/g, '')
    .replace(/([\p{L}\p{N}_])'(?=[\p{L}\p{N}_])/gu, '$1');
  return folded.match(/[a-z0-9]+/g) ?? [];
}

export async function resolveLibrary({ root, library, env = process.env }) {
  if (library) return { path: resolve(library), from: '--library' };
  if (env[LIBRARY_ENV]) return { path: resolve(env[LIBRARY_ENV]), from: LIBRARY_ENV };
  const configured = (await run('git', ['config', '--get', LIBRARY_GIT_CONFIG], root, { allowFailure: true })).stdout.trim();
  return configured ? { path: resolve(configured), from: `git config ${LIBRARY_GIT_CONFIG}` } : null;
}

/** Why a library file or folder could not be read, without its path (review N4). */
function readFailure(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM' ? 'permission denied' : error?.code ?? 'read failed';
}

/** The Markdown and PDF files under `directory`; a folder that cannot be listed goes in `unread`. */
async function libraryFiles(directory, unread) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    unread.push({ kind: 'folder', reason: readFailure(error) });
    return [];
  }
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? libraryFiles(path, unread) : [path];
  }));
  return nested.flat().filter((path) => /\.(?:md|pdf)$/i.test(path)).sort();
}

/** Every seven-word sequence in the library, kept in memory only. */
async function libraryRuns(directory) {
  const runs = new Set();
  const unread = [];
  const files = await libraryFiles(directory, unread);
  for (const path of files) {
    let text;
    if (/\.md$/i.test(path)) {
      try {
        text = await readFile(path, 'utf8');
      } catch (error) {
        unread.push({ kind: 'file', reason: readFailure(error) });
        continue;
      }
    } else {
      try {
        text = (await run('pdftotext', ['-enc', 'UTF-8', path, '-'], directory)).stdout.replace(/-\n(?=[a-z])/g, '');
      } catch (error) {
        unread.push({ kind: 'file', reason: error.code === 'ENOENT' ? 'pdftotext not found' : 'pdftotext failed' });
        continue;
      }
    }
    const tokens = words(text);
    for (let index = 0; index + RUN_WORDS <= tokens.length; index += 1) runs.add(tokens.slice(index, index + RUN_WORDS).join(' '));
  }
  return { runs, unread, names: rulebookNamePatterns(files) };
}

/**
 * The word sequences that name a rulebook (#701), from the library's PDF file names, kept in memory
 * only: the stem without its version, the title after the stem's first word followed by the version,
 * and the first two words of a title of three or more words (an edition name).
 */
function rulebookNamePatterns(files) {
  const patterns = new Set();
  for (const path of files.filter((file) => /\.pdf$/i.test(file))) {
    const tokens = words(basename(path).replace(/\.pdf$/i, ''));
    let end = tokens.length;
    while (end > 0 && /^v?\d+$/.test(tokens[end - 1])) end -= 1;
    const stem = tokens.slice(0, end), version = tokens.slice(end), title = stem.slice(1);
    if (stem.length >= 2) patterns.add(stem.join(' '));
    if (title.length && version.length) patterns.add([...title, ...version].join(' '));
    if (title.length >= 3) patterns.add(title.slice(0, 2).join(' '));
  }
  return [...patterns].map((pattern) => pattern.split(' '));
}

/** A count of the unreadable files and folders with their reasons, never a name (reviews N7, N4). */
function unreadLines(unread) {
  return ['file', 'folder'].flatMap((kind) => {
    const of = unread.filter((entry) => entry.kind === kind);
    if (!of.length) return [];
    const reasons = [...new Set(of.map(({ reason }) => reason))].join(', ');
    return [`  ${of.length} library ${kind}${of.length === 1 ? '' : 's'} could not be read (${reasons}).`];
  });
}

/** Runs of RUN_WORDS or more shared words in one block of numbered lines: where, and how many words. */
function sharedRuns(label, entries, runs, { withHash = false } = {}) {
  const tokens = [];
  for (const [line, text] of entries) for (const word of words(text)) tokens.push({ word, line });
  const matched = new Array(tokens.length).fill(false);
  for (let index = 0; index + RUN_WORDS <= tokens.length; index += 1) {
    if (runs.has(tokens.slice(index, index + RUN_WORDS).map(({ word }) => word).join(' '))) {
      matched.fill(true, index, index + RUN_WORDS);
    }
  }
  const found = [];
  for (let start = 0; start < tokens.length; start += 1) {
    if (!matched[start]) continue;
    let end = start;
    while (end + 1 < tokens.length && matched[end + 1]) end += 1;
    const where = `${label}:${tokens[start].line}-${tokens[end].line} (${end - start + 1} words)`;
    found.push(withHash ? { where, sha256: createHash('sha256')
      .update(tokens.slice(start, end + 1).map(({ word }) => word).join(' ')).digest('hex') } : where);
    start = end;
  }
  return found;
}

/** The added lines of a zero-context diff, as blocks of consecutive new-file lines. */
function addedBlocks(diff) {
  const blocks = [];
  let path = null, block = null, next = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      path = line.startsWith('+++ b/') ? line.slice(6) : null;
      block = null;
    } else if (line.startsWith('@@')) {
      next = Number(line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/)?.[1] ?? 0);
    } else if (line.startsWith('+') && path) {
      if (!block || block.last !== next - 1) blocks.push(block = { path, entries: [], last: next - 1 });
      block.entries.push([next, line.slice(1)]);
      block.last = next;
      next += 1;
    }
  }
  return blocks;
}

async function privateSourceSection(root, mergeBase, commits, configured) {
  const name = 'private source 7-word runs';
  if (!configured) {
    return { name, status: 'SKIPPED', lines: [`  No library configured: pass --library, set ${LIBRARY_ENV}, or run`,
      `  \`git config ${LIBRARY_GIT_CONFIG} <dir>\` on a machine that holds the private source library.`] };
  }
  const where = `  Library from ${configured.from}.`;
  if (!existsSync(configured.path) || !statSync(configured.path).isDirectory()) {
    return { name, status: 'FAIL', lines: [where, '  The configured library directory was not found.'] };
  }
  const { runs, unread } = await libraryRuns(configured.path);
  if (runs.size === 0) return { name, status: 'FAIL', lines: [where, '  The library holds no readable text.', ...unreadLines(unread)] };
  const diff = await git(root, 'diff', '-U0', '--no-color', '--no-ext-diff', mergeBase);
  const found = addedBlocks(diff).flatMap(({ path, entries }) => sharedRuns(path, entries, runs));
  for (const { sha, message } of commits) {
    found.push(...sharedRuns(`commit ${sha.slice(0, 12)} message`, message.split('\n').map((text, index) => [index + 1, text]), runs));
  }
  const lines = [where, "  This section reads only the lane's added lines and commit messages; `--whole-tree` reads every tracked file.",
    `  ${found.length} runs of ${RUN_WORDS}+ words in added lines and commit messages` +
    `${found.length ? '; reword each in your own words (the words are not printed):' : '.'}`, ...found.map((entry) => `    ${entry}`)];
  // A count and the reason only: a library file's or folder's name is private too (reviews N7, N4).
  lines.push(...unreadLines(unread));
  return { name, status: found.length || unread.length ? 'FAIL' : 'PASS', lines };
}

/** The tracked lines that name a rulebook: their line numbers only. */
function nameLines(entries, patterns) {
  const tokens = [];
  for (const [line, text] of entries) for (const word of words(text)) tokens.push({ word, line });
  const lines = new Set();
  for (let index = 0; index < tokens.length; index += 1) {
    for (const pattern of patterns) {
      if (index + pattern.length > tokens.length) continue;
      if (pattern.every((word, offset) => tokens[index + offset].word === word)) lines.add(tokens[index].line);
    }
  }
  return [...lines].sort((a, b) => a - b);
}

/** The reviewed-runs record: `{ runs: [{ path, sha256, words, count?, reason }] }`; an entry needs a reason. */
async function reviewedRuns(root) {
  let record;
  try {
    record = JSON.parse(await readFile(join(root, REVIEWED_RUNS), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { entries: [], problems: [] };
    return { entries: [], problems: [`  ${REVIEWED_RUNS} could not be read: ${error.message}`] };
  }
  const entries = Array.isArray(record?.runs) ? record.runs : [];
  const problems = entries.filter((entry) => !entry?.path || !/^[0-9a-f]{64}$/.test(entry?.sha256 ?? '') ||
    !String(entry?.reason ?? '').trim()).map((entry) => `  ${REVIEWED_RUNS}: an entry for ${entry?.path ?? 'no path'} lacks a path, hash or reason.`);
  return { entries, problems };
}

async function wholeTreeSection(root, configured) {
  const name = 'private source, whole tree';
  if (!configured) {
    return { name, status: 'SKIPPED', lines: [`  No library configured: pass --library, set ${LIBRARY_ENV}, or run`,
      `  \`git config ${LIBRARY_GIT_CONFIG} <dir>\` on a machine that holds the private source library.`] };
  }
  const where = `  Library from ${configured.from}.`;
  if (!existsSync(configured.path) || !statSync(configured.path).isDirectory()) {
    return { name, status: 'FAIL', lines: [where, '  The configured library directory was not found.'] };
  }
  const { runs, unread, names } = await libraryRuns(configured.path);
  if (runs.size === 0 && names.length === 0) {
    return { name, status: 'FAIL', lines: [where, '  The library holds no readable text.', ...unreadLines(unread)] };
  }
  const { entries, problems } = await reviewedRuns(root);
  // Review R2-N1: an entry covers `count` copies of its run in its file (one when it gives none).
  const allowed = new Map();
  for (const { path, sha256, count } of entries) {
    const key = `${path}\0${sha256}`;
    allowed.set(key, (allowed.get(key) ?? 0) + (Number.isInteger(count) && count > 0 ? count : 1));
  }
  const found = new Map();
  const files = (await git(root, 'ls-files', '-z')).split('\0').filter((path) => path && path !== REVIEWED_RUNS);
  let read = 0, explained = 0;
  const unexplained = [], named = [];
  for (const path of files) {
    let bytes;
    try {
      bytes = await readFile(join(root, path));
    } catch {
      continue;
    }
    if (bytes.includes(0)) continue;
    read += 1;
    const entries = bytes.toString('utf8').split('\n').map((text, index) => [index + 1, text]);
    for (const run of sharedRuns(path, entries, runs, { withHash: true })) {
      const key = `${path}\0${run.sha256}`;
      const copies = (found.get(key) ?? 0) + 1;
      found.set(key, copies);
      if (copies <= (allowed.get(key) ?? 0)) explained += 1; else unexplained.push(run.where);
    }
    named.push(...nameLines(entries, names).map((line) => `${path}:${line} names a rulebook file`));
  }
  const total = explained + unexplained.length;
  const short = [...allowed].filter(([key, count]) => (found.get(key) ?? 0) < count).map(([key, count]) => {
    const [path, sha256] = key.split('\0');
    return { path, sha256, count, found: found.get(key) ?? 0 };
  });
  const stale = short.filter(({ found: copies }) => copies === 0);
  const fewer = short.filter(({ found: copies }) => copies > 0);
  const describe = ({ path, sha256, count, found: copies }) => `${path} ${sha256.slice(0, 12)} recorded ${count}, found ${copies}`;
  const lines = [where, `  ${read} tracked text files read.`,
    `  ${total} run${total === 1 ? '' : 's'} of ${RUN_WORDS}+ words: ${explained} with a recorded reason, ${unexplained.length} without` +
      `${unexplained.length ? '; reword each or record why it stays (the words are not printed):' : '.'}`,
    ...unexplained.map((entry) => `    ${entry}`),
    `  ${named.length} line${named.length === 1 ? '' : 's'} name a rulebook file${named.length ? '; describe each in plain words:' : '.'}`,
    ...named.map((entry) => `    ${entry}`),
    ...problems];
  if (stale.length) {
    lines.push(`  ${stale.length} recorded run${stale.length === 1 ? '' : 's'} no longer found: ${stale.map(describe).join(', ')}`);
  }
  if (fewer.length) {
    lines.push(`  ${fewer.length} recorded run${fewer.length === 1 ? '' : 's'} found fewer times than recorded: ${fewer.map(describe).join(', ')}`);
  }
  lines.push(...unreadLines(unread));
  return { name, status: unexplained.length || named.length || problems.length || unread.length || short.length ? 'FAIL' : 'PASS', lines };
}

/** The whole-tree private-source evidence for the repository at `root` (#701). */
export async function wholeTreeEvidence({ root, library, env = process.env }) {
  const head = (await git(root, 'rev-parse', 'HEAD')).trim();
  const dirty = (await git(root, 'status', '--porcelain')).trim() !== '';
  const result = await wholeTreeSection(root, await resolveLibrary({ root, library, env }));
  const ok = result.status !== 'FAIL';
  const text = [
    `lane:evidence --whole-tree (HEAD ${head.slice(0, 12)}${dirty ? ', uncommitted changes present' : ''})`,
    '', `== ${result.name}: ${result.status}`, ...result.lines, '',
    `RESULT: ${ok ? 'PASS' : `FAIL (${result.name})`}${result.status === 'SKIPPED' ? `, 1 SKIPPED (${result.name})` : ''}`,
  ].join('\n');
  return { ok, sections: [result], text };
}

// --- commits, whitespace, tests ------------------------------------------------------------

async function commitsSince(root, mergeBase) {
  const log = await git(root, 'log', '-z', '--no-merges', '--reverse', '--format=%H%n%B', `${mergeBase}..HEAD`);
  return log.split('\0').filter(Boolean).map((entry) => {
    const newline = entry.indexOf('\n');
    return { sha: entry.slice(0, newline).trim(), message: entry.slice(newline + 1).replace(/\s+$/, '') };
  });
}

function messageSection(commits) {
  const found = [];
  for (const { sha, message } of commits) {
    for (const reference of findClosingReferences(message)) found.push(`  commit ${sha.slice(0, 12)}: closing keyword "${reference}"`);
    for (const [pattern, label] of ATTRIBUTION) if (pattern.test(message)) found.push(`  commit ${sha.slice(0, 12)}: ${label}`);
  }
  return { name: 'commit messages', status: found.length ? 'FAIL' : 'PASS',
    lines: found.length ? found : [`  ${commits.length} commits: no closing keywords or attribution lines.`] };
}

async function whitespaceSection(root, mergeBase) {
  const result = await run('git', ['diff', '--check', '--no-color', mergeBase], root, { allowFailure: true });
  if (result.code === 0) return { name: 'git diff --check', status: 'PASS', lines: ['  No whitespace errors.'] };
  return { name: 'git diff --check', status: 'FAIL', lines: indent(`${result.stdout}${result.stderr}`) };
}

async function existingTestsSection(root, mergeBase, commits) {
  const existing = new Set((await git(root, 'ls-tree', '-r', '--name-only', mergeBase)).split('\n').filter(isTestPath));
  const reviewed = [];
  const failed = [];
  for (const { sha } of commits) {
    const changes = (await git(root, 'diff-tree', '--no-commit-id', '-r', '--name-status', '--no-renames', sha))
      .split('\n').filter(Boolean).map((line) => line.split('\t'));
    const tests = changes.filter(([status, path]) => status !== 'A' && existing.has(path)).map(([, path]) => path);
    if (!tests.length) continue;
    const code = changes.map(([, path]) => path).filter((path) => !isTestPath(path));
    if (code.length) {
      failed.push(`  commit ${sha.slice(0, 12)} changes existing test ${tests.join(', ')} with non-test ${code.join(', ')}`);
    } else {
      reviewed.push(...tests.map((path) => `  ${path} (commit ${sha.slice(0, 12)}, test-only): not-a-weakening review`));
    }
  }
  const lines = [...failed, ...reviewed];
  return { name: 'existing tests modified', status: failed.length ? 'FAIL' : 'PASS',
    lines: lines.length ? lines : ['  No existing test file changed.'] };
}

/** The evidence block for the lane at `root`, against `base`. */
export async function laneEvidence({ root, base, library, env = process.env }) {
  const mergeBase = (await git(root, 'merge-base', base, 'HEAD')).trim();
  const head = (await git(root, 'rev-parse', 'HEAD')).trim();
  const dirty = (await git(root, 'status', '--porcelain')).trim() !== '';
  const commits = await commitsSince(root, mergeBase);
  const sections = [
    await proofsSection(root, base),
    await privateSourceSection(root, mergeBase, commits, await resolveLibrary({ root, library, env })),
    messageSection(commits),
    await whitespaceSection(root, mergeBase),
    await existingTestsSection(root, mergeBase, commits),
  ];
  const ok = sections.every(({ status }) => status !== 'FAIL');
  const failed = sections.filter(({ status }) => status === 'FAIL').map(({ name }) => name);
  const skipped = sections.filter(({ status }) => status === 'SKIPPED').map(({ name }) => name);
  const text = [
    `lane:evidence against ${base} (merge base ${mergeBase.slice(0, 12)}, HEAD ${head.slice(0, 12)}` +
      `${dirty ? ', uncommitted changes present' : ''}; ${commits.length} commits)`,
    ...sections.flatMap(({ name, status, lines }) => ['', `== ${name}: ${status}`, ...lines]),
    '',
    `RESULT: ${ok ? 'PASS' : `FAIL (${failed.join('; ')})`}${skipped.length ? `, ${skipped.length} SKIPPED (${skipped.join('; ')})` : ''}`,
  ].join('\n');
  return { ok, sections, text };
}

/** `<base> [--library <dir> | --library=<dir>]` or `--whole-tree [--library …]`; any other option is refused rather than ignored. */
function parseArguments(argv) {
  let library, wholeTree = false;
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--whole-tree') {
      wholeTree = true;
    } else if (arg === '--library') {
      library = argv[index += 1];
      if (!library) throw new Error('--library needs a directory.');
    } else if (arg.startsWith('--library=')) {
      library = arg.slice('--library='.length);
      if (!library) throw new Error('--library= needs a directory.');
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option ${JSON.stringify(arg)}. Usage: npm run lane:evidence -- <base> [--library <dir>] | --whole-tree [--library <dir>]`);
    } else {
      positional.push(arg);
    }
  }
  return { base: positional[0] ?? 'origin/main', library, wholeTree };
}

async function main(argv) {
  const { base, library, wholeTree } = parseArguments(argv);
  const root = (await git(process.cwd(), 'rev-parse', '--show-toplevel')).trim();
  const { ok, text } = wholeTree ? await wholeTreeEvidence({ root, library }) : await laneEvidence({ root, base, library });
  process.stdout.write(`${text}\n`);
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
