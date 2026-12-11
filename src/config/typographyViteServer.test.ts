// @vitest-environment node
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EMULATOR_SLOT_COUNT, emulatorPortsForSlot, vitePortForSlot } from '../../scripts/emulator-slots.js';
import { startTypographyViteServer } from '../../scripts/typography-vite-server.mjs';

// Every port an emulator row can hand out: its Vite dev server and its emulators.
const ROW_PORTS = new Set(Array.from({ length: EMULATOR_SLOT_COUNT }, (_, slot) => [
  vitePortForSlot(slot),
  ...Object.values(emulatorPortsForSlot(slot)),
]).flat());

describe('typography browser Vite server port', () => {
  it('listens on a free port outside every emulator row, never 5173 or 5174', async () => {
    const started = await startTypographyViteServer({ root: process.cwd() });
    try {
      const port = Number(new URL(started.url).port);
      expect(port).toBeGreaterThan(0);
      expect(ROW_PORTS.has(port), `port ${port} belongs to an emulator row`).toBe(false);
    } finally {
      await started.server.close();
      await rm(started.cacheDir, { recursive: true, force: true });
    }
  }, 60_000);
});

// #617 (0.5.97 tooling follow-up): a caller that closes the server and removes its cache folder
// straight after start, as the port check above and the typography gate's teardown do, must leave
// no `pc04-typography-vite-*` folder behind. The check runs in a child process with a private
// temp folder and reads that folder only once the child has exited, so no late write is missed.
describe('typography browser Vite server cache folder', () => {
  it('is gone once a caller that closes the server straight after start has exited', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'typography-vite-leak-test-'));
    try {
      const privateTmp = join(scratch, 'tmp');
      await mkdir(privateTmp);
      const helper = pathToFileURL(resolve('scripts/typography-vite-server.mjs')).href;
      const caller = [
        "import { rm } from 'node:fs/promises';",
        `const { startTypographyViteServer } = await import(${JSON.stringify(helper)});`,
        `const started = await startTypographyViteServer({ root: ${JSON.stringify(process.cwd())} });`,
        'await started.server.close();',
        'await rm(started.cacheDir, { recursive: true, force: true });',
      ].join('\n');
      const exit = await new Promise<{ code: number | null; output: string }>((done, fail) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', caller], {
          cwd: process.cwd(), env: { ...process.env, TMPDIR: privateTmp }, stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', fail);
        child.once('close', (code) => done({ code, output }));
      });
      expect(exit.code, exit.output).toBe(0);
      const left = (await readdir(privateTmp)).filter((name) => name.startsWith('pc04-typography-vite-'));
      expect(left, 'a typography Vite cache folder outlived its server').toEqual([]);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }, 60_000);
});

// #625 R2-N6 (0.6.3): the wait for Vite's first dependency scan and bundle is bounded, as
// withViteCacheServer's is. When the bundle fails (a dependency with a syntax error) in a process
// that handles unhandled rejections, as test runners do, the discovered dependencies never settle;
// the unbounded wait hung the caller until it was killed (review-625-rows-0602 §5, F5).
describe('typography browser Vite server optimizer wait', () => {
  it('returns within its bound when the dependency bundle fails, and leaves no cache folder once closed', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'typography-vite-bound-test-'));
    try {
      const root = join(scratch, 'root');
      const privateTmp = join(scratch, 'tmp');
      await mkdir(join(root, 'node_modules', 'broken-pkg-625'), { recursive: true });
      await mkdir(privateTmp);
      const { writeFile } = await import('node:fs/promises');
      await writeFile(join(root, 'node_modules', 'broken-pkg-625', 'package.json'),
        JSON.stringify({ name: 'broken-pkg-625', version: '1.0.0', main: 'index.js' }));
      await writeFile(join(root, 'node_modules', 'broken-pkg-625', 'index.js'), 'export const value = ;\n');
      await writeFile(join(root, 'index.html'), '<!doctype html><script type="module" src="/main.js"></script>\n');
      await writeFile(join(root, 'main.js'), "import { value } from 'broken-pkg-625';\nconsole.log(value);\n");
      await writeFile(join(root, 'vite.config.ts'), 'export default {};\n');
      const helper = pathToFileURL(resolve('scripts/typography-vite-server.mjs')).href;
      const caller = [
        "import { rm } from 'node:fs/promises';",
        "process.on('unhandledRejection', () => {});",
        `const { startTypographyViteServer } = await import(${JSON.stringify(helper)});`,
        'const begun = Date.now();',
        `const started = await startTypographyViteServer({ root: ${JSON.stringify(root)}, repositoryRoot: ${JSON.stringify(process.cwd())}, ` +
          'settleLimitMs: 1_000 });',
        "console.log(`returned after ${Date.now() - begun} ms`);",
        'await started.server.close();',
        'await rm(started.cacheDir, { recursive: true, force: true });',
        'process.exit(0);',
      ].join('\n');
      const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; output: string }>((done, fail) => {
        // A caller still waiting after 30 s is killed, which the assertions below report as a hang.
        const child = spawn(process.execPath, ['--input-type=module', '-e', caller], {
          cwd: process.cwd(), env: { ...process.env, TMPDIR: privateTmp }, stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30_000, killSignal: 'SIGKILL',
        });
        let output = '';
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', fail);
        child.once('close', (code, signal) => done({ code, signal, output }));
      });
      expect(exit.signal, `the caller hung past 30 s: ${exit.output}`).toBeNull();
      expect(exit.code, exit.output).toBe(0);
      expect(exit.output).toMatch(/returned after \d+ ms/);
      const left = (await readdir(privateTmp)).filter((name) => name.startsWith('pc04-typography-vite-'));
      expect(left, 'a typography Vite cache folder outlived its server').toEqual([]);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }, 60_000);
});
