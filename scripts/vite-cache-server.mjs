import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'vite';

/**
 * Wait until the dev server's dependency scan and bundle, started on listen(), have finished
 * (#617, as `scripts/typography-vite-server.mjs` does since 0.6.1). A close() during the scan
 * cancels the scan but not the bundle that follows it, so the bundle used to write `deps_temp_*`
 * into the cache folder after it was removed. A server that never listened has nothing in flight.
 * A failed scan or bundle is not this helper's error: the scene's own result or error stands.
 */
async function settleDependencyOptimizer(server) {
  const optimizer = server.environments?.client?.depsOptimizer;
  if (!optimizer) return;
  await Promise.resolve(optimizer.scanProcessing).catch(() => undefined);
  await Promise.allSettled(Object.values(optimizer.metadata?.discovered ?? {}).map((dep) => dep.processing));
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
