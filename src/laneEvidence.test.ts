// @vitest-environment node
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
