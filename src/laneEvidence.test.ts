// @vitest-environment node
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as laneEvidenceModule from '../scripts/lane-evidence.mjs';
import { laneEvidence } from '../scripts/lane-evidence.mjs';

// #685: `npm run lane:evidence -- <base>` prints a lane's mechanical evidence as one block and
// fails on any problem. Each test plants one defect in a throwaway repository. The private
// library here is invented text written by the test; no private source content is used.

const execFileAsync = promisify(execFile);
const CLI = resolve('scripts/lane-evidence.mjs');
const INVENTED = 'The lantern keeper counts nine copper gulls along the harbour wall every grey dawn.';
const roots: string[] = [];

async function git(root: string, ...args: string[]) {
  return (await execFileAsync('git', args, { cwd: root, encoding: 'utf8' })).stdout.trim();
}

async function put(root: string, path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

async function commit(root: string, message: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) await put(root, path, text);
  await git(root, 'add', '-A');
  await git(root, 'commit', '-q', '-m', message);
}

/** A repository on branch `lane`, cut from `base`, with an existing test and a proofs:affected stub. */
async function fixture({ proofsExit = 0 } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'lane-evidence-'));
  roots.push(root);
  await git(root, 'init', '-q', '-b', 'base');
  await git(root, 'config', 'user.name', 'Lane Fixture');
  await git(root, 'config', 'user.email', 'lane@example.invalid');
  await commit(root, 'chore: base', {
    'scripts/proofs-affected.mjs': `console.log('Native proofs affected since ' + process.argv[2] + ':\\n\\n  none');\n` +
      `process.exitCode = ${proofsExit};\n`,
    'src/wake.ts': 'export const wake = () => 1;\n',
    'src/wake.test.ts': "import { wake } from './wake';\nit('wakes', () => expect(wake()).toBe(1));\n",
  });
  await git(root, 'switch', '-q', '-c', 'lane');
  return root;
}

async function library() {
  const root = await mkdtemp(join(tmpdir(), 'lane-evidence-library-'));
  roots.push(root);
  await put(root, 'guide/harbour.md', `# Harbour\n\n${INVENTED}\n`);
  return root;
}

const section = (result: { sections: { name: string; status: string; lines: string[] }[] }, name: string) =>
  result.sections.find((entry) => entry.name === name);

// Every git call here, the tool's own included, ignores the machine's global and system git
// configuration, so a library configured there is never read and never changes a result.
beforeEach(() => {
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('lane:evidence (#685)', () => {
  it('passes a clean lane and prints every section, with the private-source check skipped where no library is configured', async () => {
    const root = await fixture();
    await commit(root, 'feat: wake twice (#1)', { 'src/twice.ts': 'export const twice = () => 2;\n' });
    const result = await laneEvidence({ root, base: 'base', env: {} });
    expect(result.ok).toBe(true);
    expect(result.sections.map(({ name, status }) => [name, status])).toEqual([
      ['proofs:affected', 'PASS'],
      ['private source 7-word runs', 'SKIPPED'],
      ['commit messages', 'PASS'],
      ['git diff --check', 'PASS'],
      ['existing tests modified', 'PASS'],
    ]);
    expect(result.text).toContain('Native proofs affected since base');
    expect(section(result, 'private source 7-word runs')?.lines.join('\n')).toMatch(/no library configured/i);
    // The RESULT line is what reaches the final reply, so it names the check that did not run.
    expect(result.text).toMatch(/^RESULT: PASS, 1 SKIPPED \(private source 7-word runs\)$/m);
    const checked = await laneEvidence({ root, base: 'base', library: await library(), env: {} });
    expect(checked.text).toMatch(/^RESULT: PASS$/m);
  });

  it('fails when proofs:affected fails', async () => {
    const root = await fixture({ proofsExit: 1 });
    await commit(root, 'feat: wake twice (#1)', { 'src/twice.ts': 'export const twice = () => 2;\n' });
    const result = await laneEvidence({ root, base: 'base', env: {} });
    expect(result.ok).toBe(false);
    expect(section(result, 'proofs:affected')?.status).toBe('FAIL');
  });

  it('fails on a seven-word run from the library, giving where it is and never the words', async () => {
    const root = await fixture();
    const lib = await library();
    await commit(root, 'docs: harbour notes (#1)', {
      // Six words of the run are not a run; seven are.
      'docs/notes.md': '# Notes\nThe keeper counts nine copper gulls along.\nOur keeper counts nine copper gulls along the harbour.\n',
    });
    await commit(root, 'docs: say the lantern keeper counts nine copper gulls along the wall (#1)', {
      'docs/more.md': 'Nothing borrowed here.\n',
    });
    const result = await laneEvidence({ root, base: 'base', library: lib, env: {} });
    const lines = section(result, 'private source 7-word runs');
    expect(result.ok).toBe(false);
    expect(lines?.status).toBe('FAIL');
    expect(lines?.lines.join('\n')).toMatch(/docs\/notes\.md:3-3 \(8 words\)/);
    expect(lines?.lines.join('\n')).toMatch(/commit [0-9a-f]{12} message:1-1 \(9 words\)/);
    expect(lines?.lines.join('\n')).not.toMatch(/notes\.md:2/);
    expect(result.text).not.toMatch(/copper gulls/i);
  });

  it('reads the library path from local git configuration, and fails when the configured library is missing', async () => {
    const root = await fixture();
    const lib = await library();
    await commit(root, 'docs: notes (#1)', { 'docs/notes.md': `${INVENTED}\n` });
    await git(root, 'config', 'dow.privateSourceLibrary', lib);
    expect(section(await laneEvidence({ root, base: 'base', env: {} }), 'private source 7-word runs')?.status).toBe('FAIL');
    await git(root, 'config', 'dow.privateSourceLibrary', join(lib, 'absent'));
    const missing = await laneEvidence({ root, base: 'base', env: {} });
    expect(section(missing, 'private source 7-word runs')?.status).toBe('FAIL');
    expect(section(missing, 'private source 7-word runs')?.lines.join('\n')).toMatch(/not found/i);
  });

  it('fails on an unreadable library file and counts it without printing its name (review N7)', async () => {
    const root = await fixture();
    const lib = await library();
    // Not a PDF: pdftotext fails on it, or is not installed; either way the file is unread.
    await put(lib, 'shelf/quiet-harbour-ledger.pdf', 'not a portable document\n');
    await commit(root, 'docs: notes (#1)', { 'docs/notes.md': 'Nothing borrowed here.\n' });
    const result = await laneEvidence({ root, base: 'base', library: lib, env: {} });
    const lines = section(result, 'private source 7-word runs');
    expect(lines?.status).toBe('FAIL');
    expect(lines?.lines.join('\n')).toMatch(/1 library files? could not be read/);
    expect(result.text).not.toMatch(/quiet-harbour-ledger|shelf\//);
  });

  it('fails on an unreadable Markdown file or folder and counts each without naming it or the library, on stdout or stderr (review N4)', async () => {
    const root = await fixture();
    const lib = await library();
    await put(lib, 'shelf/quiet-harbour-ledger.md', `${INVENTED}\n`);
    await put(lib, 'locked-hold/tide-tables.md', `${INVENTED}\n`);
    await chmod(join(lib, 'shelf/quiet-harbour-ledger.md'), 0o000);
    await chmod(join(lib, 'locked-hold'), 0o000);
    try {
      await commit(root, 'docs: notes (#1)', { 'docs/notes.md': 'Nothing borrowed here.\n' });
      const result = await laneEvidence({ root, base: 'base', library: lib, env: {} });
      const lines = section(result, 'private source 7-word runs');
      expect(result.ok).toBe(false);
      expect(lines?.status).toBe('FAIL');
      expect(lines?.lines.join('\n')).toMatch(/1 library file could not be read/);
      expect(lines?.lines.join('\n')).toMatch(/1 library folder could not be read/);
      const run = execFileAsync('node', [CLI, 'base', `--library=${lib}`], { cwd: root, env: { ...process.env, DOW_PRIVATE_SOURCE_LIBRARY: '' } });
      const failed = await run.then(() => null, (error: { code: number; stdout: string; stderr: string }) => error);
      expect(failed?.code).toBe(1);
      for (const text of [result.text, failed?.stdout ?? '', failed?.stderr ?? '']) {
        expect(text).not.toMatch(/quiet-harbour-ledger|tide-tables|locked-hold|shelf\//);
        expect(text).not.toContain(lib);
      }
    } finally {
      await chmod(join(lib, 'locked-hold'), 0o755);
      await chmod(join(lib, 'shelf/quiet-harbour-ledger.md'), 0o644);
    }
  });

  it('fails on a closing keyword or an attribution line in a commit message', async () => {
    const root = await fixture();
    await commit(root, 'feat: wake twice, fixes #12', { 'src/twice.ts': 'export const twice = () => 2;\n' });
    await commit(root, 'feat: wake thrice (#12)\n\nCo-Authored-By: Someone <someone@example.invalid>',
      { 'src/thrice.ts': 'export const thrice = () => 3;\n' });
    const result = await laneEvidence({ root, base: 'base', env: {} });
    const lines = section(result, 'commit messages');
    expect(result.ok).toBe(false);
    expect(lines?.status).toBe('FAIL');
    expect(lines?.lines.join('\n')).toMatch(/fixes #12/);
    expect(lines?.lines.join('\n')).toMatch(/Co-Authored-By/i);
  });

  it('fails on a whitespace error in the diff', async () => {
    const root = await fixture();
    await commit(root, 'feat: wake twice (#1)', { 'src/twice.ts': 'export const twice = () => 2;   \n' });
    const result = await laneEvidence({ root, base: 'base', env: {} });
    expect(result.ok).toBe(false);
    expect(section(result, 'git diff --check')?.status).toBe('FAIL');
    expect(section(result, 'git diff --check')?.lines.join('\n')).toMatch(/src\/twice\.ts:1: trailing whitespace/);
    expect(result.text).toMatch(/^RESULT: FAIL \(git diff --check\), 1 SKIPPED \(private source 7-word runs\)$/m);
  });

  it('fails when an existing test changes in the same commit as code, and lists a test-only change for review', async () => {
    const root = await fixture();
    await commit(root, 'test: wake is one (#1)', {
      'src/wake.test.ts': "import { wake } from './wake';\nit('wakes once', () => expect(wake()).toBe(1));\n",
    });
    const testOnly = await laneEvidence({ root, base: 'base', env: {} });
    expect(section(testOnly, 'existing tests modified')?.status).toBe('PASS');
    expect(section(testOnly, 'existing tests modified')?.lines.join('\n'))
      .toMatch(/src\/wake\.test\.ts .*test-only.*not-a-weakening review/);
    await commit(root, 'fix: wake is two (#1)', {
      'src/wake.ts': 'export const wake = () => 2;\n',
      'src/wake.test.ts': "import { wake } from './wake';\nit('wakes once', () => expect(wake()).toBe(2));\n",
    });
    const mixed = await laneEvidence({ root, base: 'base', env: {} });
    expect(mixed.ok).toBe(false);
    expect(section(mixed, 'existing tests modified')?.status).toBe('FAIL');
    expect(section(mixed, 'existing tests modified')?.lines.join('\n'))
      .toMatch(/commit [0-9a-f]{12} changes existing test src\/wake\.test\.ts with non-test src\/wake\.ts/);
  });

  it('lists a change to the shared contrast module and its guard for a not-a-weakening review (review N5)', async () => {
    const root = await fixture();
    await commit(root, 'chore: contrast module and guard', {
      'scripts/render-contrast.mjs': 'export const contrastRatio = () => 21;\n',
      'src/renderContrastGuard.test.ts': "it('guards', () => expect(1).toBe(1));\n",
    });
    await git(root, 'branch', '-f', 'base');
    await commit(root, 'chore: loosen the contrast module (#1)', {
      'scripts/render-contrast.mjs': 'export const contrastRatio = () => 99;\n',
    });
    await commit(root, 'test: relax the guard (#1)', {
      'src/renderContrastGuard.test.ts': "it('guards', () => expect(2).toBe(2));\n",
    });
    const result = await laneEvidence({ root, base: 'base', env: {} });
    const lines = section(result, 'existing tests modified')?.lines.join('\n');
    expect(lines).toMatch(/scripts\/render-contrast\.mjs .*not-a-weakening review/);
    expect(lines).toMatch(/src\/renderContrastGuard\.test\.ts .*not-a-weakening review/);
  });

  it('reads --library=<dir> as well as --library <dir>, and refuses an unknown option (review N6)', async () => {
    const root = await fixture();
    const lib = await library();
    await commit(root, 'docs: notes (#1)', { 'docs/notes.md': `${INVENTED}\n` });
    const env = { ...process.env, DOW_PRIVATE_SOURCE_LIBRARY: '' };
    for (const args of [['base', `--library=${lib}`], ['base', '--library', lib]]) {
      await expect(execFileAsync('node', [CLI, ...args], { cwd: root, env })).rejects.toMatchObject({
        code: 1, stdout: expect.stringMatching(/== private source 7-word runs: FAIL\n {2}Library from --library\./),
      });
    }
    await expect(execFileAsync('node', [CLI, 'base', `--libary=${lib}`], { cwd: root, env })).rejects.toMatchObject({
      code: 1, stderr: expect.stringMatching(/unknown option "--libary=/i),
    });
  });

  it('exits non-zero from the command line on a problem', async () => {
    const root = await fixture();
    await commit(root, 'feat: wake twice (#1)', { 'src/twice.ts': 'export const twice = () => 2;   \n' });
    const run = execFileAsync('node', [CLI, 'base'], { cwd: root, env: { ...process.env, DOW_PRIVATE_SOURCE_LIBRARY: '' } });
    await expect(run).rejects.toMatchObject({ code: 1, stdout: expect.stringMatching(/RESULT: FAIL/) });
  });
});

// #701: the private-source section above reads only a lane's added lines, so older material in the
// tree never comes up. `--whole-tree` reads every tracked file, prints counts and locations only, and
// fails on a run with no recorded reason or on a line that names a rulebook file. The library and its
// file names here are invented by the test.
describe('lane:evidence --whole-tree (#701)', () => {
  type Evidence = { ok: boolean; text: string; sections: { name: string; status: string; lines: string[] }[] };
  const wholeTree = (options: { root: string; library?: string; env?: Record<string, string> }) =>
    (laneEvidenceModule as unknown as { wholeTreeEvidence?: (o: typeof options) => Promise<Evidence> })
      .wholeTreeEvidence?.(options) ?? Promise.reject(new Error('lane-evidence.mjs has no wholeTreeEvidence'));
  const RECORD = 'config/private-source-reviewed-runs.json';
  const runHash = (text: string) => createHash('sha256').update(text).digest('hex');

  it('says the lane check reads only added lines and commit messages', async () => {
    const root = await fixture();
    const lib = await library();
    await commit(root, 'feat: wake twice (#1)', { 'src/twice.ts': 'export const twice = () => 2;\n' });
    const result = await laneEvidence({ root, base: 'base', library: lib, env: {} });
    expect(section(result, 'private source 7-word runs')?.lines.join('\n'))
      .toMatch(/reads only the lane's added lines and commit messages; `--whole-tree` reads every tracked file/);
  });

  it('finds a run that predates the lane, which the lane check passes, and never prints its words', async () => {
    const root = await fixture();
    const lib = await library();
    await git(root, 'switch', '-q', 'base');
    await commit(root, 'docs: old notes', { 'docs/old.md': `# Old\n\n${INVENTED}\n` });
    await git(root, 'switch', '-q', 'lane');
    await git(root, 'rebase', '-q', 'base');
    await commit(root, 'feat: wake twice (#1)', { 'src/twice.ts': 'export const twice = () => 2;\n' });
    expect(section(await laneEvidence({ root, base: 'base', library: lib, env: {} }), 'private source 7-word runs')?.status).toBe('PASS');
    const result = await wholeTree({ root, library: lib, env: {} });
    expect(result.ok).toBe(false);
    const text = result.text;
    expect(text).toMatch(/== private source, whole tree: FAIL/);
    expect(text).toMatch(/1 run of 7\+ words: 0 with a recorded reason, 1 without/);
    expect(text).toMatch(/docs\/old\.md:3-3 \(14 words\)/);
    expect(text).not.toMatch(/copper gulls/i);
  });

  it('passes a run recorded with a reason for its file, and not one recorded for another file', async () => {
    const root = await fixture();
    const lib = await library();
    const words = 'the lantern keeper counts nine copper gulls along the harbour wall every grey dawn';
    const record = (path: string) => JSON.stringify({ runs: [{ path, sha256: runHash(words), words: 14,
      reason: 'Invented fixture vocabulary kept for the test.' }] }, null, 2);
    await commit(root, 'docs: notes (#1)', { 'docs/old.md': `${INVENTED}\n`, [RECORD]: record('docs/other.md') });
    const wrong = await wholeTree({ root, library: lib, env: {} });
    expect(wrong.ok).toBe(false);
    expect(wrong.text).toMatch(/1 recorded run no longer found: docs\/other\.md [0-9a-f]{12}/);
    await commit(root, 'docs: record the run (#1)', { [RECORD]: record('docs/old.md') });
    const right = await wholeTree({ root, library: lib, env: {} });
    expect(right.ok).toBe(true);
    expect(right.text).toMatch(/1 run of 7\+ words: 1 with a recorded reason, 0 without/);
    expect(right.text).toMatch(/0 lines name a rulebook file/);
  });

  // Review R2-N1: an entry covers as many copies of its run in its file as its count says (one when
  // it gives none), so a pasted second copy fails; and an entry whose run is gone, or whose count no
  // longer matches, fails rather than passing with a notice.
  it('counts each copy of a recorded run, so a second copy in the same file fails until the record counts it', async () => {
    const root = await fixture();
    const lib = await library();
    const words = 'the lantern keeper counts nine copper gulls along the harbour wall every grey dawn';
    const record = (count?: number) => JSON.stringify({ runs: [{ path: 'docs/old.md', sha256: runHash(words), words: 14,
      ...(count === undefined ? {} : { count }), reason: 'Invented fixture vocabulary kept for the test.' }] }, null, 2);
    await commit(root, 'docs: notes (#1)', { 'docs/old.md': `${INVENTED}\n\nAgain.\n\n${INVENTED}\n`, [RECORD]: record() });
    const once = await wholeTree({ root, library: lib, env: {} });
    expect(once.ok).toBe(false);
    expect(once.text).toMatch(/2 runs of 7\+ words: 1 with a recorded reason, 1 without/);
    expect(once.text).toMatch(/docs\/old\.md:5-5 \(14 words\)/);
    await commit(root, 'docs: count both copies (#1)', { [RECORD]: record(2) });
    const twice = await wholeTree({ root, library: lib, env: {} });
    expect(twice.ok).toBe(true);
    expect(twice.text).toMatch(/2 runs of 7\+ words: 2 with a recorded reason, 0 without/);
  });

  it('fails on a recorded run that is gone or found fewer times than its count', async () => {
    const root = await fixture();
    const lib = await library();
    const words = 'the lantern keeper counts nine copper gulls along the harbour wall every grey dawn';
    const entry = (path: string, count: number) => ({ path, sha256: runHash(words), words: 14, count,
      reason: 'Invented fixture vocabulary kept for the test.' });
    await commit(root, 'docs: notes (#1)', { 'docs/old.md': `${INVENTED}\n`,
      [RECORD]: JSON.stringify({ runs: [entry('docs/old.md', 1), entry('docs/gone.md', 1)] }, null, 2) });
    const gone = await wholeTree({ root, library: lib, env: {} });
    expect(gone.ok).toBe(false);
    expect(gone.text).toMatch(/== private source, whole tree: FAIL/);
    expect(gone.text).toMatch(/docs\/gone\.md [0-9a-f]{12} recorded 1, found 0/);
    await commit(root, 'docs: overcount (#1)', { [RECORD]: JSON.stringify({ runs: [entry('docs/old.md', 2)] }, null, 2) });
    const over = await wholeTree({ root, library: lib, env: {} });
    expect(over.ok).toBe(false);
    expect(over.text).toMatch(/docs\/old\.md [0-9a-f]{12} recorded 2, found 1/);
  });

  it('fails on a line that names a rulebook file, its title with its version or its edition, and passes a plain description', async () => {
    const root = await fixture();
    const lib = await library();
    // pdftotext cannot read this invented file, so it also counts as unread; its name still makes the patterns.
    await put(lib, 'books/gullwatch-tide-pressing-a4-single-sided-v2.pdf', 'not a portable document\n');
    await commit(root, 'docs: cite the books (#1)', {
      'docs/cite.md': [
        '# Sources',
        'From gullwatch-tide-pressing-a4-single-sided-v2.pdf, page 3.',
        'See the Tide Pressing A4 Single-Sided v2, page 4.',
        'The tide pressing edition differs.',
        'From the private source library\'s v2 A4 single-sided print PDF, page 5.',
        '',
      ].join('\n'),
    });
    const result = await wholeTree({ root, library: lib, env: {} });
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/3 lines name a rulebook file/);
    expect(result.text).toMatch(/docs\/cite\.md:2 names a rulebook file/);
    expect(result.text).toMatch(/docs\/cite\.md:3 names a rulebook file/);
    expect(result.text).toMatch(/docs\/cite\.md:4 names a rulebook file/);
    expect(result.text).not.toMatch(/docs\/cite\.md:5/);
    expect(result.text).not.toMatch(/gullwatch|tide pressing/i);
  });

  it('is skipped without a library, and runs from the command line with --whole-tree', async () => {
    const root = await fixture();
    const lib = await library();
    await commit(root, 'docs: notes (#1)', { 'docs/old.md': `${INVENTED}\n` });
    expect((await wholeTree({ root, env: {} })).text).toMatch(/== private source, whole tree: SKIPPED/);
    const env = { ...process.env, DOW_PRIVATE_SOURCE_LIBRARY: '' };
    await expect(execFileAsync('node', [CLI, '--whole-tree', '--library', lib], { cwd: root, env })).rejects.toMatchObject({
      code: 1, stdout: expect.stringMatching(/docs\/old\.md:1-1 \(14 words\)[\s\S]*RESULT: FAIL/),
    });
  });
});
