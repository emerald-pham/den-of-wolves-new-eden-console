import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Ask the OS for a free loopback port. Vite reads `port: 0` as unset and
 * walks up from 5173, straight into the emulator rows' Vite ports.
 */
async function freeLoopbackPort() {
  const probe = createNetServer();
  await new Promise((resolvePromise, reject) => {
    probe.once('error', reject);
    probe.listen({ host: '127.0.0.1', port: 0 }, resolvePromise);
  });
  const address = probe.address();
  await new Promise((resolvePromise) => probe.close(resolvePromise));
  assert.ok(address && typeof address !== 'string', 'The OS did not assign a free port.');
  return address.port;
}

// The longest the server waits for the optimizer, as withViteCacheServer does (#625 R2-N6). Its
// first scan and bundle take well under a second here.
const SETTLE_LIMIT_MS = 15_000;

/**
 * Wait until the dev server's first dependency scan and bundle have finished (#617).
 * Vite starts them on listen. A close() during the scan cancels the scan but not the
 * bundle that follows it, so the bundle used to write `deps_temp_*` into the cache
 * folder after the caller had removed it.
 *
 * The wait is bounded (#625 R2-N6): when the dependency bundle fails in a process that handles
 * unhandled rejections, the discovered dependencies' promises never settle, and the unbounded
 * wait hung the caller. In a plain Node process the same failure is Vite's own unhandled
 * rejection, which ends the process before this returns.
 */
async function settleDependencyOptimizer(server, limitMs = SETTLE_LIMIT_MS) {
  const optimizer = server.environments?.client?.depsOptimizer;
  if (!optimizer) return;
  const settled = (async () => {
    await Promise.resolve(optimizer.scanProcessing).catch(() => undefined);
    await Promise.allSettled(Object.values(optimizer.metadata?.discovered ?? {}).map((dep) => dep.processing));
  })();
  let timer;
  const limit = new Promise((done) => { timer = setTimeout(done, limitMs); });
  try {
    await Promise.race([settled, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Start a Vite dev server for one typography reference root, loading Vite
 * from `repositoryRoot` and the root's own vite.config.ts. Returns the
 * server, its URL, its private cache directory and the resolved config paths.
 */
export async function startTypographyViteServer({ root, repositoryRoot = root, plugins = [], settleLimitMs = SETTLE_LIMIT_MS }) {
  const requireFromRoot = createRequire(resolve(repositoryRoot, 'package.json'));
  const viteEntry = requireFromRoot.resolve('vite');
  const { createServer } = await import(pathToFileURL(viteEntry).href);
  const cacheDir = await mkdtemp(join(await realpath(tmpdir()), 'pc04-typography-vite-'));
  let server;
  try {
    server = await createServer({
      root,
      configFile: resolve(root, 'vite.config.ts'),
      cacheDir,
      plugins,
      // strictPort: fail rather than drift onto another row's port.
      server: { host: '127.0.0.1', port: await freeLoopbackPort(), strictPort: true },
      logLevel: 'silent',
    });
    const resolvedRoot = await realpath(root);
    const expectedConfigFile = resolve(resolvedRoot, 'vite.config.ts');
    const actualConfigRoot = await realpath(server.config.root);
    const actualConfigFile = await realpath(server.config.configFile);
    assert.equal(
      actualConfigRoot,
      resolvedRoot,
      `Vite resolved ${server.config.root} instead of the requested reference root ${resolvedRoot}`,
    );
    assert.equal(
      actualConfigFile,
      expectedConfigFile,
      `Vite resolved ${server.config.configFile} instead of the root-owned config ${expectedConfigFile}`,
    );
    await server.listen();
    await settleDependencyOptimizer(server, settleLimitMs);
    const address = server.httpServer?.address();
    assert.ok(address && typeof address !== 'string', `Vite did not open for ${root}`);
    return {
      server,
      url: `http://127.0.0.1:${address.port}`,
      cacheDir,
      resolvedConfig: { root: actualConfigRoot, configFile: actualConfigFile },
    };
  } catch (error) {
    await server?.close();
    await rm(cacheDir, { recursive: true, force: true });
    throw error;
  }
}
