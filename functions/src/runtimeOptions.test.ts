import { expect, it, vi } from 'vitest';
import { callableRuntimeOptionsFor } from './runtimeOptions';

it('requires App Check on every deployed callable while retaining the bounded instance cap', () => {
  expect(callableRuntimeOptionsFor({})).toMatchObject({
    region: 'us-central1',
    maxInstances: 10,
    enforceAppCheck: true,
  });
});

it('does not enforce App Check in the Functions Emulator', () => {
  expect(callableRuntimeOptionsFor({ FUNCTIONS_EMULATOR: 'true' })).toMatchObject({
    region: 'us-central1',
    maxInstances: 10,
    enforceAppCheck: false,
  });
});

type DeployedFunction = ((request: unknown, response: unknown) => unknown) & {
  __endpoint?: Readonly<Record<string, unknown>>;
};

/**
 * Send one tokenless callable request straight to a built endpoint, as a
 * client without App Check would. An enforcing callable refuses it before its
 * own handler runs, with the SDK's bare "Unauthenticated" reply.
 */
async function tokenlessReply(callable: DeployedFunction): Promise<unknown> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const request = {
      method: 'POST', url: '/', headers, body: { data: {} },
      header: (name: string) => headers[name.toLowerCase()],
      get: (name: string) => headers[name.toLowerCase()],
    };
    let status = 200;
    const response = {
      statusCode: 200,
      status(code: number) { status = code; this.statusCode = code; return this; },
      setHeader() { return this; }, getHeader() { return undefined; }, set() { return this; },
      on() { return this; }, write() { return true; },
      end(body?: unknown) { resolve({ status, body }); },
      send(body: unknown) { resolve({ status, body }); },
      json(body: unknown) { resolve({ status, body }); },
    };
    void callable(request, response);
  });
}

it('builds every deployed callable endpoint with the instance cap and App Check enforced', async () => {
  // The options are computed when runtimeOptions first loads, and this file's static import has already
  // loaded it. Stub the deployed environment, then load the index afresh so the stub reaches it
  // (follow-up review 7).
  vi.stubEnv('FUNCTIONS_EMULATOR', '');
  vi.resetModules();
  let functionsIndex: Record<string, unknown>;
  try { functionsIndex = await import('./index') as Record<string, unknown>; }
  finally { vi.unstubAllEnvs(); }
  const callables = Object.entries(functionsIndex).flatMap(([name, value]) =>
    typeof value === 'function' && (value as DeployedFunction).__endpoint?.callableTrigger !== undefined
      ? [[name, value as DeployedFunction] as const] : []);
  expect(callables.length).toBeGreaterThan(200);

  const uncapped = callables.filter(([, callable]) => callable.__endpoint?.maxInstances !== 10).map(([name]) => name);
  expect(uncapped).toEqual([]);
  const unenforced: string[] = [];
  for (const [name, callable] of callables) {
    const reply = await tokenlessReply(callable) as { status: number; body: unknown };
    if (reply.status !== 401 || !JSON.stringify(reply.body).includes('"message":"Unauthenticated"')) unenforced.push(name);
  }
  expect(unenforced).toEqual([]);
}, 120_000);
