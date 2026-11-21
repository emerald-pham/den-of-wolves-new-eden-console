import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { afterEach, test } from 'node:test';
import { nextReleaseVersion } from './release-rebump.mjs';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const COPIED_FILES = [
  '.github/workflows/ci.yml',
  '.githooks/pre-push',
  'package.json',
  'package-lock.json',
  'functions/package.json',
  'functions/package-lock.json',
  'scripts/ci-changed-paths.mjs',
  'scripts/risk-gates.mjs',
  'scripts/tracker-paths.mjs',
  'scripts/install-git-hooks.mjs',
  'scripts/local-ci-handoff.mjs',
];

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function node(cwd, script, ...args) {
  return spawnSync(process.execPath, [join(sourceRoot, 'scripts', script), ...args], { cwd, encoding: 'utf8' });
}

function edit(repo, relativePath, change) {
  const path = join(repo, relativePath);
  writeFileSync(path, change(readFileSync(path, 'utf8')));
}

function setAppVersion(repo, version) {
  for (const [relativePath, count] of [['package.json', 1], ['package-lock.json', 2]]) {
    edit(repo, relativePath, (text) => {
      const current = JSON.parse(text).version;
      let remaining = count;
      return text.replace(new RegExp(`"version": "${current.replaceAll('.', '\\.')}"`, 'g'), (match) => (
        remaining-- > 0 ? `"version": "${version}"` : match
      ));
    });
  }
}

function changelog(entries) {
  // A third element puts a blank line before that entry, as older entries have.
  const body = entries.map(([version, note, gap]) => [
    ...(gap ? [''] : []),
    '  {',
    `    version: ${version},`,
    '    changes: [',
    `      '${note}',`,
    '    ],',
    '  },',
  ].join('\n')).join('\n');
  return `import { APP_VERSION } from './version';

export interface ChangelogEntry {
  readonly version: string;
  readonly changes: readonly string[];
}

/** Release notes written for the people playing and facilitating the game. */
export const CHANGELOG: readonly ChangelogEntry[] = [
${body}
];
`;
}

function recordFingerprint(repo) {
  const write = node(repo, 'ci-fingerprint.mjs', '--write');
  assert.equal(write.status, 0, write.stderr);
}

function commitRelease(repo, { version, entries, message, policyChange }) {
  setAppVersion(repo, version);
  writeFileSync(join(repo, 'src/changelog.ts'), changelog(entries));
  policyChange(repo);
  recordFingerprint(repo);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', message);
}

// A policy edit committed after the fingerprint was recorded, so the recorded
// fingerprint no longer vouches for that side's tree.
function commitUnreviewedPolicyChange(repo) {
  edit(repo, 'scripts/risk-gates.mjs', (text) => `${text}\n// unreviewed risk-gate change\n`);
  git(repo, 'commit', '-am', 'chore: unreviewed risk-gate edit');
}

// main and a player-facing branch each released 0.5.81 from the same 0.5.80,
// and each recorded a CI fingerprint for its own reviewed policy change.
function createConcurrentReleases({ older = ["'0.5.79'", 'Older note.'], branchReleases = true, unreviewedOn = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dow-release-rebump-'));
  roots.push(root);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.name', 'Release Rebump Test');
  git(repo, 'config', 'user.email', 'release-rebump@example.invalid');
  git(repo, 'config', 'merge.conflictStyle', 'diff3');
  for (const relativePath of COPIED_FILES) {
    mkdirSync(dirname(join(repo, relativePath)), { recursive: true });
    copyFileSync(join(sourceRoot, relativePath), join(repo, relativePath));
  }
  mkdirSync(join(repo, 'src'));
  commitRelease(repo, {
    version: '0.5.80',
    entries: [['APP_VERSION', 'Seed release note.'], older],
    message: 'release: 0.5.80',
    policyChange: () => {},
  });

  git(repo, 'switch', '-c', 'feature');
  if (branchReleases) {
    commitRelease(repo, {
      version: '0.5.81',
      entries: [['APP_VERSION', 'Branch note.'], ["'0.5.80'", 'Seed release note.'], older],
      message: 'release: 0.5.81 branch note',
      policyChange: (cwd) => edit(cwd, '.github/workflows/ci.yml', (text) => `${text}\n# branch-reviewed workflow change\n`),
    });
  } else {
    // A branch with work of its own but no release note of its own.
    writeFileSync(join(repo, 'src/feature.ts'), 'export const feature = true;\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-m', 'feat: unreleased work');
  }

  if (unreviewedOn === 'feature') commitUnreviewedPolicyChange(repo);

  git(repo, 'switch', 'main');
  commitRelease(repo, {
    version: '0.5.81',
    entries: [['APP_VERSION', 'Main note.'], ["'0.5.80'", 'Seed release note.'], older],
    message: 'release: 0.5.81 main note',
    policyChange: (cwd) => edit(cwd, 'package.json', (text) => text.replace(
      '"lint": "eslint . --ext .ts,.tsx"',
      '"lint": "eslint . --ext .ts,.tsx --quiet"',
    )),
  });
  if (unreviewedOn === 'main') commitUnreviewedPolicyChange(repo);
  git(repo, 'switch', 'feature');
  return repo;
}

test('after main merges into a branch with a concurrent release note, release:rebump gives the branch the next version', () => {
  const repo = createConcurrentReleases();
  const merge = spawnSync('git', ['merge', '--no-edit', 'main'], { cwd: repo, encoding: 'utf8' });
  assert.notEqual(merge.status, 0, 'the two release notes should conflict');

  const rebump = node(repo, 'release-rebump.mjs');
  assert.equal(rebump.status, 0, rebump.stderr);

  assert.equal(readFileSync(join(repo, 'src/changelog.ts'), 'utf8'), changelog([
    ['APP_VERSION', 'Branch note.'],
    ["'0.5.81'", 'Main note.'],
    ["'0.5.80'", 'Seed release note.'],
    ["'0.5.79'", 'Older note.'],
  ]));
  const manifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  const lockfile = JSON.parse(readFileSync(join(repo, 'package-lock.json'), 'utf8'));
  assert.equal(manifest.version, '0.5.82');
  assert.equal(lockfile.version, '0.5.82');
  assert.equal(lockfile.packages[''].version, '0.5.82');
  assert.equal(manifest.scripts.lint, 'eslint . --ext .ts,.tsx --quiet');
  assert.match(readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8'), /branch-reviewed workflow change/);

  const check = node(repo, 'ci-fingerprint.mjs');
  assert.equal(check.status, 0, check.stderr);
  assert.equal(git(repo, 'diff', '--name-only', '--diff-filter=U'), '');
  git(repo, 'commit', '--no-edit');
});

test('release:rebump keeps the blank lines that separate older changelog entries', () => {
  const older = ["'0.5.79'", 'Older note.', true];
  const repo = createConcurrentReleases({ older });
  spawnSync('git', ['merge', '--no-edit', 'main'], { cwd: repo, encoding: 'utf8' });

  const rebump = node(repo, 'release-rebump.mjs');
  assert.equal(rebump.status, 0, rebump.stderr);
  assert.equal(readFileSync(join(repo, 'src/changelog.ts'), 'utf8'), changelog([
    ['APP_VERSION', 'Branch note.'],
    ["'0.5.81'", 'Main note.'],
    ["'0.5.80'", 'Seed release note.'],
    older,
  ]));
});

test('release:rebump refuses a branch whose top note is the merge-base note main already released', () => {
  const repo = createConcurrentReleases({ branchReleases: false });
  const merge = spawnSync('git', ['merge', '--no-commit', '--no-ff', 'main'], { cwd: repo, encoding: 'utf8' });
  assert.equal(merge.status, 0, merge.stderr);
  const before = {
    changelog: readFileSync(join(repo, 'src/changelog.ts'), 'utf8'),
    manifest: readFileSync(join(repo, 'package.json'), 'utf8'),
  };

  const rebump = node(repo, 'release-rebump.mjs');
  assert.notEqual(rebump.status, 0, 'a branch without a note of its own must not republish main\'s note');
  assert.match(rebump.stderr, /no release note of its own/);
  assert.equal(readFileSync(join(repo, 'src/changelog.ts'), 'utf8'), before.changelog);
  assert.equal(readFileSync(join(repo, 'package.json'), 'utf8'), before.manifest);
  assert.equal(JSON.parse(before.manifest).version, '0.5.81');
});

test('release:rebump refuses a conflicted fingerprint when either side recorded it for a different tree', async (t) => {
  for (const [side, named] of [['feature', /HEAD/], ['main', /MERGE_HEAD/]]) {
    await t.test(`an unreviewed policy edit on ${side}`, () => {
      const repo = createConcurrentReleases({ unreviewedOn: side });
      const merge = spawnSync('git', ['merge', '--no-edit', 'main'], { cwd: repo, encoding: 'utf8' });
      assert.notEqual(merge.status, 0, 'the release notes and fingerprints should conflict');
      const handoffBefore = readFileSync(join(repo, 'scripts/local-ci-handoff.mjs'), 'utf8');

      const rebump = node(repo, 'release-rebump.mjs');
      assert.notEqual(rebump.status, 0, rebump.stdout);
      assert.match(rebump.stderr, /fingerprint/);
      assert.match(rebump.stderr, named);
      assert.equal(readFileSync(join(repo, 'scripts/local-ci-handoff.mjs'), 'utf8'), handoffBefore);
      assert.notEqual(node(repo, 'ci-fingerprint.mjs').status, 0, 'no fingerprint was recorded for the unreviewed edit');
    });
  }
});

test('release:rebump refuses to run without a merge from main in progress', () => {
  const repo = createConcurrentReleases();
  const before = readFileSync(join(repo, 'src/changelog.ts'), 'utf8');
  const rebump = node(repo, 'release-rebump.mjs');
  assert.notEqual(rebump.status, 0);
  assert.match(rebump.stderr, /git merge/);
  assert.equal(readFileSync(join(repo, 'src/changelog.ts'), 'utf8'), before);
});

test('the next release version respects the patch limit and the owner-only versions', () => {
  assert.equal(nextReleaseVersion('0.5.81'), '0.5.82');
  assert.equal(nextReleaseVersion('0.3.99'), '0.4.0');
  assert.equal(nextReleaseVersion('0.4.105'), '0.5.0');
  assert.throws(() => nextReleaseVersion('0.8.99'), /owner/);
});
