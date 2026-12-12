import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'vite';

// The longest the helper waits for the optimizer before it closes the server anyway. Its first
// scan and bundle take well under a second here; a wait that reaches this bound has hit a case
// where they never settle (#617 round 2: a scene that closed the server itself).
const SETTLE_LIMIT_MS = 15_000;

/**
 * Wait until the dev server's dependency scan and bundle, started on listen(), have finished
 * (#617, as `scripts/typography-vite-server.mjs` does since 0.6.1). A close() during the scan
 * cancels the scan but not the bundle that follows it, so the bundle used to write `deps_temp_*`
 * into the cache folder after it was removed. A server that never listened has nothing in flight.
 * A failed scan or bundle does not end the wait early, but it is not caught here either: a failing
 * dependency bundle is Vite's own unhandled rejection, which ends a plain Node process (exit 1, the
 * scene's own result or error lost); only a process that handles unhandled rejections, as test
 * runners do, reaches the bound below and gets the scene's result (#625 R2-N1).
 *
 * The wait is bounded. When a scene closes the server itself, Vite cancels the crawl-end step
 * and the discovered dependencies' promises never settle; the bound then lets the helper close
 * and remove the folder anyway, after any late bundle write has landed.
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

// Creates a Vite dev server with a private cache folder in the OS temp folder,
// runs `run(server)`, then closes the server and removes the folder, also when
// `run` throws or the server cannot start (#617).
export async function withViteCacheServer(prefix, config, run) {
  const cacheDir = await mkdtemp(join(tmpdir(), prefix));
  let server;
  try {
    server = await createServer({...config, cacheDir});
    return await run(server);
  } finally {
    if (server) await settleDependencyOptimizer(server);
    await server?.close();
    await rm(cacheDir, {recursive: true, force: true});
  }
}
