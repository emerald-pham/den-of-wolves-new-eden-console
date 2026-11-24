// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProofPortBundles, findProofPortSources } from '../scripts/proof-port-bundles.mjs';

const CHECK = fileURLToPath(new URL('../scripts/proof-port-bundles.mjs', import.meta.url));

/** Runs the check as agents do; fixture modules written during a test load natively, not through Vite. */
function runCheck(...args: string[]) {
  // eslint-disable-next-line no-restricted-syntax -- one bundle check per case, about 1 s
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
    await Promise.all(Object.entries(files).map(async ([name, contents]) => {
      await mkdir(dirname(join(directory, name)), { recursive: true });
      await writeFile(join(directory, name), contents);
    }));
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

  it('reports a harness that defines its esbuild ports inline, where the check cannot bundle them', async () => {
    const scriptsDir = await scriptsDirectory({
      'inline.browser.test.mjs': `
        import { build } from 'esbuild';
        await build({ plugins: [{ name: 'ports', setup(builder) {
          builder.onResolve({ filter: /^@\\/store\\/useSessionStore$/ }, args => ({ path: args.path, namespace: 'proof-port' }));
        } }] });
      `,
    });

    const result = runCheck('--scripts-dir', scriptsDir);

    expect(result.status).toBe(1);
    expect(result.failures).toEqual([
      'inline.browser.test.mjs: defines esbuild ports inline; export its build options from inline.proof-bundle.mjs',
    ]);
  });

  it('reports esbuild ports registered outside a proof bundle in any scripts file, whatever its name or folder', async () => {
    const scriptsDir = await scriptsDirectory({
      'sub/test-x-browser.mjs': `
        import { build } from 'esbuild';
        await build({ plugins: [{ name: 'ports', setup(builder) {
          builder.onResolve({ filter: /^@\\/store\\/useSessionStore$/ }, args => ({ path: args.path, namespace: 'proof-port' }));
        } }] });
      `,
    });

    const result = runCheck('--scripts-dir', scriptsDir);

    expect(result.status).toBe(1);
    expect(result.failures).toEqual([
      'sub/test-x-browser.mjs: defines esbuild ports inline; export its build options from sub/test-x-browser.proof-bundle.mjs',
    ]);
  });

  it('bundles every proof bundle the shared detector finds, and every current port has the exports its component imports', async () => {
    // The check and this test share one detector, so they cannot disagree on
    // which scripts register esbuild ports.
    const { bundleModules, inlineHarnesses } = await findProofPortSources();
    expect(inlineHarnesses).toEqual([]);
    // At least the Red Alert smoke and the three PT2A Base consumer checks that #524 repaired.
    expect(bundleModules.length).toBeGreaterThanOrEqual(4);

    const result = await checkProofPortBundles();

    expect(result.failures).toEqual([]);
    const checked = new Set(result.checked.map(({ module }) => module));
    expect(bundleModules.filter(module => !checked.has(module))).toEqual([]);
  }, 30_000);
});
