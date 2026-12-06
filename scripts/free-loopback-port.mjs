import { createServer as createNetServer } from 'node:net';

/**
 * Ask the OS for a free loopback port for a Vite dev server. Vite reads
 * `port: 0` as unset and falls back to 5173, which the repository config makes
 * strict, so a check that passed `port: 0` failed whenever anything held 5173.
 */
export async function freeLoopbackPort() {
  const probe = createNetServer();
  await new Promise((resolvePromise, reject) => {
    probe.once('error', reject);
    probe.listen({ host: '127.0.0.1', port: 0 }, resolvePromise);
  });
  const address = probe.address();
  await new Promise((resolvePromise) => probe.close(resolvePromise));
  if (!address || typeof address === 'string') throw new Error('The OS did not assign a free port.');
  return address.port;
}
