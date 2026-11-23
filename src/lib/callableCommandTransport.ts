/** The port to the server. Production uses the callable adapter; tests use the in-memory adapter. */
export interface CommandTransport {
  call(callable: string, payload: Readonly<Record<string, unknown>>): Promise<unknown>;
}

type CallableSdk = Readonly<{
  httpsCallable: typeof import('firebase/functions').httpsCallable;
  functions: typeof import('./firebase').functions;
}>;

let loadedSdk: CallableSdk | undefined;

async function loadCallableSdk(): Promise<CallableSdk> {
  const [{ httpsCallable }, { functions }] = await Promise.all([
    import('firebase/functions'),
    import('./firebase'),
  ]);
  loadedSdk = { httpsCallable, functions };
  return loadedSdk;
}

/**
 * The production transport, and the only client code that calls the Functions
 * SDK. It loads the SDK only when a command is first sent, so the landing
 * bundle never carries it; once loaded, a command is sent in the same turn it
 * was made. It has no store dependency, so entry points such as casting can
 * send through it too.
 */
export const callableCommandTransport: CommandTransport = {
  async call(callable, payload) {
    const { httpsCallable, functions } = loadedSdk ?? await loadCallableSdk();
    return (await httpsCallable(functions(), callable)(payload)).data;
  },
};

/**
 * A named callable sent through a transport, in the `{ data }` reply shape the
 * Functions SDK returns, for action modules that keep their own parsing.
 */
export function transportCallable<Payload, Reply = unknown>(
  callable: string,
  transport: CommandTransport = callableCommandTransport,
): (payload: Payload) => Promise<{ readonly data: Reply }> {
  return async (payload) => ({
    data: await transport.call(callable, payload as Readonly<Record<string, unknown>>) as Reply,
  });
}
