/** The port to the server. Production uses the callable adapter; tests use the in-memory adapter. */
export interface CommandTransport {
  call(callable: string, payload: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/**
 * The production transport, and the only client code that calls the Functions
 * SDK. It loads the SDK only when a command is first sent, so the landing
 * bundle never carries it. It has no store dependency, so entry points such as
 * casting can send through it too.
 */
export const callableCommandTransport: CommandTransport = {
  async call(callable, payload) {
    const [{ httpsCallable }, { functions }] = await Promise.all([
      import('firebase/functions'),
      import('./firebase'),
    ]);
    return (await httpsCallable(functions(), callable)(payload)).data;
  },
};
