import type { CommandTransport } from './commandClient';

export type CommandHandler = (
  callable: string,
  payload: Readonly<Record<string, unknown>>,
) => unknown;

export interface InMemoryCommandTransport extends CommandTransport {
  /** Every command sent, in order. */
  readonly calls: readonly Readonly<{ callable: string; payload: Readonly<Record<string, unknown>> }>[];
  /** Answer later commands with this handler: return (or resolve) a reply, or throw a server error. */
  handle(handler: CommandHandler): void;
}

/** The test adapter for the command transport port. It never touches the Firebase SDK. */
export function createInMemoryCommandTransport(
  handler: CommandHandler = (callable) => { throw new Error(`No in-memory reply for ${callable}.`); },
): InMemoryCommandTransport {
  const calls: { callable: string; payload: Readonly<Record<string, unknown>> }[] = [];
  let current = handler;
  return {
    calls,
    handle(next) { current = next; },
    async call(callable, payload) {
      calls.push({ callable, payload });
      return current(callable, payload);
    },
  };
}
