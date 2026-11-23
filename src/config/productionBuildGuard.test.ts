// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig, type InlineConfig } from 'vite';
import { afterEach, beforeEach, expect, it } from 'vitest';

// Resolves the real vite.config.ts as `vite build` does, without bundling. Each
// case reads its own env files, like the `.env.local` of a working checkout.
const root = fileURLToPath(new URL('../..', import.meta.url));
const flags = ['VITE_USE_EMULATORS', 'VITE_FIREBASE_PROJECT_ID', 'VITE_CASTING_ENABLED'];
let envDir: string;
let exported: Record<string, string | undefined>;

beforeEach(async () => {
  envDir = await mkdtemp(join(tmpdir(), 'dow-build-guard-'));
  exported = Object.fromEntries(flags.map((name) => [name, process.env[name]]));
  for (const name of flags) delete process.env[name];
});

afterEach(async () => {
  for (const [name, value] of Object.entries(exported)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(envDir, { recursive: true, force: true });
});

async function resolveBuild(envLocal: string, build: InlineConfig['build'] = {}) {
  await writeFile(join(envDir, '.env.local'), envLocal);
  return resolveConfig({ root, envDir, logLevel: 'silent', build }, 'build', 'production');
}

it('refuses a production build whose .env.local points the live project at the emulators', async () => {
  await expect(resolveBuild('VITE_USE_EMULATORS=1\nVITE_CASTING_ENABLED=1\n'))
    .rejects.toThrow(/VITE_USE_EMULATORS=1.*dow-new-eden-console/s);
});

it('builds an explicit demo- project with the emulators on, for local and emulator tests', async () => {
  await expect(resolveBuild('VITE_USE_EMULATORS=1\nVITE_FIREBASE_PROJECT_ID=demo-local-proof\n'))
    .resolves.toBeDefined();
});

it('keeps a plain local build of the live project working without the casting flag', async () => {
  await expect(resolveBuild('VITE_USE_EMULATORS=0\n')).resolves.toBeDefined();
});

it('accepts CI\'s production build, which exports the casting flag and leaves the emulators off', async () => {
  process.env.VITE_CASTING_ENABLED = '1';
  await expect(resolveBuild('')).resolves.toBeDefined();
});

it('builds test harnesses outside the Hosting directory without the casting flag', async () => {
  await expect(resolveBuild('', { outDir: join(envDir, 'dist') })).resolves.toBeDefined();
  await expect(resolveBuild('', { write: false })).resolves.toBeDefined();
});

it('records the same committed project as the web config and the Firebase CLI default when no override is set', async () => {
  const { buildTarget } = await import('../../scripts/production-build-guard.mjs');
  const { readFile } = await import('node:fs/promises');
  const config = await readFile(join(root, 'src/lib/firebaseConfig.ts'), 'utf8');
  const committed = /const committed = \{[\s\S]*?projectId: '([^']+)'/.exec(config)?.[1];
  const firebaserc = JSON.parse(await readFile(join(root, '.firebaserc'), 'utf8')) as { projects: { default: string } };

  expect(committed).toBeDefined();
  expect(buildTarget({}).projectId).toBe(committed);
  expect(firebaserc.projects.default).toBe(committed);
});
