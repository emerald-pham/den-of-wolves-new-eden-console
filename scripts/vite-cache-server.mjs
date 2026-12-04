import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'vite';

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
    await server?.close();
    await rm(cacheDir, {recursive: true, force: true});
  }
}
