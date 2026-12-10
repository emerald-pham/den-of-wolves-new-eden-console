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

import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { findClosingReferences } from './pr-closing-keywords.mjs';

const execFileAsync = promisify(execFile);
const RUN_WORDS = 7;
const LIBRARY_ENV = 'DOW_PRIVATE_SOURCE_LIBRARY';
const LIBRARY_GIT_CONFIG = 'dow.privateSourceLibrary';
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
  for (const path of await libraryFiles(directory, unread)) {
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
  return { runs, unread };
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
function sharedRuns(label, entries, runs) {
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
    found.push(`${label}:${tokens[start].line}-${tokens[end].line} (${end - start + 1} words)`);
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
  const lines = [where, `  ${found.length} runs of ${RUN_WORDS}+ words in added lines and commit messages` +
    `${found.length ? '; reword each in your own words (the words are not printed):' : '.'}`, ...found.map((entry) => `    ${entry}`)];
  // A count and the reason only: a library file's or folder's name is private too (reviews N7, N4).
  lines.push(...unreadLines(unread));
  return { name, status: found.length || unread.length ? 'FAIL' : 'PASS', lines };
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

/** `<base> [--library <dir> | --library=<dir>]`; any other option is refused rather than ignored. */
function parseArguments(argv) {
  let library;
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--library') {
      library = argv[index += 1];
      if (!library) throw new Error('--library needs a directory.');
    } else if (arg.startsWith('--library=')) {
      library = arg.slice('--library='.length);
      if (!library) throw new Error('--library= needs a directory.');
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option ${JSON.stringify(arg)}. Usage: npm run lane:evidence -- <base> [--library <dir>]`);
    } else {
      positional.push(arg);
    }
  }
  return { base: positional[0] ?? 'origin/main', library };
}

async function main(argv) {
  const { base, library } = parseArguments(argv);
  const root = (await git(process.cwd(), 'rev-parse', '--show-toplevel')).trim();
  const { ok, text } = await laneEvidence({ root, base, library });
  process.stdout.write(`${text}\n`);
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
