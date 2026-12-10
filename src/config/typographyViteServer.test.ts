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
