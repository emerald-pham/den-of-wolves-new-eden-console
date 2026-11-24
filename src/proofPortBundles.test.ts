// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const CHECK = fileURLToPath(new URL('../scripts/proof-port-bundles.mjs', import.meta.url));

/** Runs the check as agents do; fixture modules written during a test load natively, not through Vite. */
function runCheck(...args: string[]) {
  const result = spawnSync(process.execPath, [CHECK, ...args], { encoding: 'utf8' });
  return { status: result.status, failures: result.stderr.split('\n').filter(Boolean) };
}

// The browser proof harnesses replace app modules with inert esbuild ports. A
// component that starts importing a new export makes its port stale, and only
// CI's Playwright run used to notice. This check bundles every harness without
// a browser, so a stale port fails in the ordinary unit suite.
describe('proof-port harness bundles', () => {
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
  });

  async function scriptsDirectory(files: Record<string, string>) {
    const directory = await mkdtemp(join(tmpdir(), 'proof-port-bundles-'));
    directories.push(directory);
    await Promise.all(Object.entries(files).map(([name, contents]) => writeFile(join(directory, name), contents)));
    return directory;
  }

  it('names the harness, the stubbed module and the export a stale port is missing', async () => {
    const scriptsDir = await scriptsDirectory({
      'stale.browser.test.mjs': '// Browser harness whose ports live in stale.proof-bundle.mjs.\n',
      'stale.proof-bundle.mjs': `
        export const proofBundles = {
          'fixture component': async () => ({
            stdin: {
              resolveDir: ${JSON.stringify(tmpdir())},
              loader: 'js',
              contents: "import { kept, added } from '@/store/session'; console.log(kept, added);",
            },
            bundle: true, write: false, format: 'iife',
            plugins: [{ name: 'fixture-ports', setup(builder) {
              builder.onResolve({ filter: /^@\\/store\\/session$/ }, args => ({ path: args.path, namespace: 'proof-port' }));
              builder.onLoad({ filter: /.*/, namespace: 'proof-port' }, () => ({ loader: 'js', contents: 'export const kept = 1;' }));
            } }],
          }),
        };
      `,
    });

    const result = runCheck('--scripts-dir', scriptsDir);

    expect(result.status).toBe(1);
    expect(result.failures).toEqual([
      'stale.browser.test.mjs › fixture component: port "@/store/session" (proof-port) is missing export "added"',
    ]);
  });
});
