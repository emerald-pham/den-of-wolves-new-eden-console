#!/usr/bin/env node
// Run during `git merge origin/main` on a player-facing branch. It freezes
// main's top changelog entry under main's version, puts this branch's own note
// in a new top entry, bumps package.json and the root lockfile to the next
// version and resolves a conflicted CI fingerprint line by recomputing it.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  policyFingerprint,
  readSupportedFingerprint,
  supportedFingerprintIn,
  writeSupportedFingerprint,
} from './ci-fingerprint.mjs';

const CHANGELOG_PATH = 'src/changelog.ts';
const HANDOFF_PATH = 'scripts/local-ci-handoff.mjs';
const PACKAGE_PATHS = ['package.json', 'package-lock.json'];
const ARRAY_OPENER = 'export const CHANGELOG: readonly ChangelogEntry[] = [';
const FLOATING_VERSION = '    version: APP_VERSION,';
const VERSION_LINE = /^ {4}version: (?:APP_VERSION|'([^']+)'),$/;
const FINGERPRINT_LINE = /^const SUPPORTED_CI_FINGERPRINT = '[0-9a-f]{64}';$/;
const PACKAGE_VERSION_LINE = /^\s*"version": "[^"]*",?$/;

function fail(message) {
  throw new Error(message);
}

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function showFile(cwd, ref, path) {
  const result = git(cwd, ['show', `${ref}:${path}`]);
  if (result.status !== 0) fail(`Could not read ${path} at ${ref}: ${result.stderr.trim()}`);
  return result.stdout;
}

function showBytes(cwd, ref, path) {
  const result = spawnSync('git', ['show', `${ref}:${path}`], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  if (result.status !== 0) fail(`Could not read ${path} at ${ref}: ${result.stderr.toString('utf8').trim()}`);
  return result.stdout;
}

// A conflicted fingerprint line is recomputed only when each side's recorded
// fingerprint vouches for that side's own policy files, so the merge combines
// two reviewed changes rather than accepting an unreviewed one.
function requireReviewedFingerprints(cwd) {
  for (const [ref, side] of [['HEAD', 'this branch'], ['MERGE_HEAD', 'main']]) {
    const recorded = supportedFingerprintIn(showFile(cwd, ref, HANDOFF_PATH));
    const actual = policyFingerprint(cwd, (path) => showBytes(cwd, ref, path));
    if (recorded !== actual) {
      fail(`The CI fingerprint recorded at ${ref} (${side}) does not match its own policy files, so its policy change ` +
        'was not reviewed. Review it there and run `npm run ci:fingerprint -- --write` before merging.');
    }
  }
}

/** Next version under the release-versioning patch limit; 0.9.x and 1.0.0 are owner-only. */
function nextReleaseVersion(current) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!match) fail(`Unsupported version ${current}.`);
  const [major, minor, patch] = match.slice(1).map(Number);
  const next = patch < 99 ? [major, minor, patch + 1] : [major, minor + 1, 0];
  if (next[0] >= 1 || next[1] >= 9) {
    fail(`The next version would be ${next.join('.')}; only the product owner authorizes 0.9.x and 1.0.0.`);
  }
  return next.join('.');
}

function splitChangelog(text, label) {
  const lines = text.split('\n');
  const opener = lines.indexOf(ARRAY_OPENER);
  const closer = lines.lastIndexOf('];');
  if (opener < 0 || closer < opener) fail(`${label} has no recognizable CHANGELOG array.`);
  return { prefix: lines.slice(0, opener + 1), body: lines.slice(opener + 1, closer), suffix: lines.slice(closer) };
}

function parseEntries(text, label) {
  const { body } = splitChangelog(text, label);
  const entries = [];
  let current = null;
  for (const line of body) {
    if (!current) {
      if (line === '') continue;
      if (line !== '  {') fail(`${label} has an unexpected line between changelog entries: ${line}`);
      current = [line];
    } else {
      current.push(line);
      if (line === '  },') {
        const versionLine = current.find((entryLine) => VERSION_LINE.test(entryLine));
        if (!versionLine) fail(`${label} has a changelog entry without a version line.`);
        entries.push({ lines: current, version: VERSION_LINE.exec(versionLine)[1] ?? null });
        current = null;
      }
    }
  }
  if (current) fail(`${label} ends inside a changelog entry.`);
  return entries;
}

// An entry's note without its version line, so a note frozen under a version
// still matches the same note while it followed APP_VERSION.
function noteText(entry) {
  return entry.lines.filter((line) => !VERSION_LINE.test(line)).join('\n');
}

function composeChangelog({ workingText, mainText, branchText, baseText, mainVersion }) {
  const mainEntries = parseEntries(mainText, 'main\'s changelog');
  const branchEntries = parseEntries(branchText, 'this branch\'s changelog');
  const baseTop = parseEntries(baseText, 'the merge base\'s changelog')[0];
  const [branchTop, ...branchRest] = branchEntries;
  if (!branchTop || branchTop.version !== null) fail('This branch\'s top changelog entry does not follow APP_VERSION.');
  const released = [baseTop, ...mainEntries].filter(Boolean).map(noteText);
  if (released.includes(noteText(branchTop))) {
    fail('This branch has no release note of its own: its top note is the merge base\'s or one main already has.');
  }
  // main's body is kept as written; only its floating top entry is frozen.
  const mainBody = splitChangelog(mainText, 'main\'s changelog').body;
  if (mainEntries[0]?.version === null) {
    mainBody[mainBody.indexOf(FLOATING_VERSION)] = `    version: '${mainVersion}',`;
  }
  const known = new Set([mainVersion, ...mainEntries.map((entry) => entry.version)]);
  const unknown = branchRest.filter((entry) => !known.has(entry.version)).map((entry) => entry.version);
  if (unknown.length) fail(`This branch has more than one release of its own (${unknown.join(', ')}); merge those notes by hand.`);

  const { prefix, suffix } = splitChangelog(workingText, CHANGELOG_PATH);
  if ([...prefix, ...suffix].some((line) => /^(<{7}|={7}|>{7}|\|{7})( |$)/.test(line))) {
    fail(`${CHANGELOG_PATH} has a merge conflict outside the CHANGELOG array; resolve it first.`);
  }
  return [...prefix, ...branchTop.lines, ...mainBody, ...suffix].join('\n');
}

/** Resolves every conflict hunk whose lines all match `resolvable`, keeping this branch's side. */
function resolveConflicts(text, resolvable, path) {
  const lines = text.split('\n');
  const output = [];
  let hunk = null;
  for (const line of lines) {
    if (!hunk) {
      if (line.startsWith('<<<<<<<')) hunk = { section: 'ours', ours: [], other: [] };
      else output.push(line);
      continue;
    }
    if (line.startsWith('|||||||')) hunk.section = 'base';
    else if (line === '=======') hunk.section = 'theirs';
    else if (line.startsWith('>>>>>>>')) {
      if (![...hunk.ours, ...hunk.other].every((hunkLine) => resolvable.test(hunkLine)) || !hunk.ours.length) {
        fail(`${path} has a merge conflict this command does not own; resolve it and rerun.`);
      }
      output.push(...hunk.ours);
      hunk = null;
    } else (hunk.section === 'ours' ? hunk.ours : hunk.other).push(line);
  }
  if (hunk) fail(`${path} has an unterminated merge conflict.`);
  return output.join('\n');
}

function bumpPackageFile(cwd, path, version) {
  const absolute = resolve(cwd, path);
  const parsed = JSON.parse(resolveConflicts(readFileSync(absolute, 'utf8'), PACKAGE_VERSION_LINE, path));
  parsed.version = version;
  if (path === 'package-lock.json' && parsed.packages?.['']) parsed.packages[''].version = version;
  writeFileSync(absolute, `${JSON.stringify(parsed, null, 2)}\n`);
}

function rebumpRelease(cwd) {
  if (git(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status !== 0) {
    fail('No merge is in progress. Run `git merge origin/main` (add --no-commit if it merges cleanly), then rerun.');
  }
  const mainVersion = JSON.parse(showFile(cwd, 'MERGE_HEAD', 'package.json')).version;
  const nextVersion = nextReleaseVersion(mainVersion);
  const base = git(cwd, ['merge-base', 'HEAD', 'MERGE_HEAD']);
  if (base.status !== 0 || !base.stdout.trim()) fail(`Could not find the merge base of HEAD and MERGE_HEAD: ${base.stderr.trim()}`);

  const handoffPath = resolve(cwd, HANDOFF_PATH);
  const handoffText = readFileSync(handoffPath, 'utf8');
  const resolvedHandoff = resolveConflicts(handoffText, FINGERPRINT_LINE, HANDOFF_PATH);
  if (resolvedHandoff !== handoffText) requireReviewedFingerprints(cwd);
  const changelogText = composeChangelog({
    workingText: readFileSync(resolve(cwd, CHANGELOG_PATH), 'utf8'),
    mainText: showFile(cwd, 'MERGE_HEAD', CHANGELOG_PATH),
    branchText: showFile(cwd, 'HEAD', CHANGELOG_PATH),
    baseText: showFile(cwd, base.stdout.trim(), CHANGELOG_PATH),
    mainVersion,
  });

  writeFileSync(resolve(cwd, CHANGELOG_PATH), changelogText);
  for (const path of PACKAGE_PATHS) bumpPackageFile(cwd, path, nextVersion);
  const touched = [CHANGELOG_PATH, ...PACKAGE_PATHS];
  let fingerprintCurrent = true;
  if (resolvedHandoff !== handoffText) {
    // Both sides recorded a reviewed fingerprint (checked above); the merge holds both changes.
    writeFileSync(handoffPath, resolvedHandoff);
    writeSupportedFingerprint(cwd);
    touched.push(HANDOFF_PATH);
  } else {
    fingerprintCurrent = policyFingerprint(cwd) === readSupportedFingerprint(cwd);
  }
  const add = git(cwd, ['add', '--', ...touched]);
  if (add.status !== 0) fail(`Could not stage ${touched.join(', ')}: ${add.stderr.trim()}`);
  const unresolved = git(cwd, ['diff', '--name-only', '--diff-filter=U']).stdout.trim();
  return { mainVersion, nextVersion, fingerprintCurrent, unresolved: unresolved ? unresolved.split('\n') : [] };
}

export { nextReleaseVersion, rebumpRelease };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = rebumpRelease(process.cwd());
    process.stdout.write(`Froze main's top changelog entry as ${result.mainVersion}; this branch's note is now ${result.nextVersion}.\n`);
    if (result.unresolved.length) {
      process.stdout.write(`Still conflicted, resolve before committing: ${result.unresolved.join(', ')}\n`);
    }
    if (!result.fingerprintCurrent) {
      process.stderr.write('The CI fingerprint does not match the merged policy files. Review the change, then run `npm run ci:fingerprint -- --write`.\n');
      process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`release:rebump stopped: ${error.message}\n`);
    process.exitCode = 1;
  }
}
