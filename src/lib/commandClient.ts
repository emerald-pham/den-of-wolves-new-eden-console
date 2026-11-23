import { useSessionStore } from '@/store/useSessionStore';
import {
  commandErrorCode,
  commandErrorGuidance,
  isRateLimitedCommandError,
  normalizeCommandError,
  type NormalizedCommandError,
} from './commandErrors';
import { FRESH_SERVER_AUTHORITY_MESSAGE, hasFreshSessionAuthority } from './sessionMutationAuthority';

/**
 * The client command module: one way to send a game action to the server.
 *
 * A caller supplies an action spec. The module checks session freshness,
 * mints the request id (reusing it only while an earlier attempt's outcome is
 * unknown), binds the reply to the request, and returns the parsed reply or a
 * normalised, player-safe error. Server authority is unchanged: the server
 * re-authorizes every command, and this module adds no client write.
 */

/** The port to the server. Production uses the callable adapter; tests use the in-memory adapter. */
export interface CommandTransport {
  call(callable: string, payload: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** The request identity the module adds to every payload, which the reply must echo. */
export interface CommandRequest {
  readonly sessionId: string;
  readonly requestId: string;
}

export interface ActionSpec<Reply> {
  /** The callable Cloud Function name. */
  readonly callable: string;
  /** The action's own fields; the module adds `sessionId` and `requestId`. */
  readonly payload: Readonly<Record<string, unknown>>;
  /** Accept only a reply for this exact request; return undefined otherwise. */
  readonly parseReply: (data: unknown, request: CommandRequest) => Reply | undefined;
  /** Which attempts are retries of one another. Defaults to the payload itself. */
  readonly retryIdentity?: string;
  /**
   * Actions sent through this module fail fast while the session is not fresh.
   * Actions that queue offline stay on the session outbox for now.
   */
  readonly offline: 'fail-fast';
}

export type CommandResult<Reply> =
  | Readonly<{ kind: 'reply'; reply: Reply }>
  | Readonly<{ kind: 'error'; error: NormalizedCommandError }>
  /** The same command was already in flight, so this send did nothing. */
  | Readonly<{ kind: 'dropped' }>;

/** A read-only callable that loads a server-owned view. It takes no request id and changes nothing. */
export interface ReadSpec<Reply> {
  /** The callable Cloud Function name. */
  readonly callable: string;
  /** The read's own fields; the module adds `sessionId`. */
  readonly payload?: Readonly<Record<string, unknown>>;
  /** Accept only a view for this session; return undefined otherwise. */
  readonly parseReply: (data: unknown, request: Readonly<{ sessionId: string }>) => Reply | undefined;
}

export type ReadResult<Reply> =
  | Readonly<{ kind: 'reply'; reply: Reply }>
  | Readonly<{ kind: 'error'; error: NormalizedCommandError }>;

export interface CommandClient {
  send<Reply>(spec: ActionSpec<Reply>): Promise<CommandResult<Reply>>;
  read<Reply>(spec: ReadSpec<Reply>): Promise<ReadResult<Reply>>;
}

/** Rejections that prove the server did not commit; any other failure may have. */
const CONFIRMED_REJECTION_CODES = new Set([
  'unauthenticated',
  'permission-denied',
  'invalid-argument',
  'failed-precondition',
  'not-found',
]);

function outcomeUnknown(cause: unknown): boolean {
  const code = commandErrorCode(cause);
  return !CONFIRMED_REJECTION_CODES.has(code) &&
    !(code === 'resource-exhausted' && isRateLimitedCommandError(cause));
}

/**
 * Whether a failed send may still have committed. While it may, the module keeps
 * the request id, so resending the same action is an exact retry; after a
 * confirmed rejection the next send starts fresh.
 */
export function commandOutcomeUnknown(error: NormalizedCommandError): boolean {
  return !CONFIRMED_REJECTION_CODES.has(error.code) &&
    !(error.code === 'resource-exhausted' && error.kind === 'rate-limited');
}

const STALE_SESSION_ERROR: NormalizedCommandError = {
  kind: 'unavailable-service',
  code: 'unavailable',
  message: FRESH_SERVER_AUTHORITY_MESSAGE,
};

const STALE_READ_ERROR: NormalizedCommandError = {
  kind: 'unavailable-service',
  code: 'unavailable',
  message: 'Reconnect until the live session state returns to load this console.',
};

/** A reply that does not belong to this request: its outcome is unknown. */
const UNBOUND_REPLY_ERROR: NormalizedCommandError = {
  kind: 'unknown',
  code: 'unknown',
  message: commandErrorGuidance('unknown'),
};

function echoesRequest(data: unknown, requestId: string): boolean {
  return typeof data === 'object' && data !== null && (data as Record<string, unknown>).requestId === requestId;
}

export function createCommandClient(
  transport: CommandTransport,
  mintRequestId: () => string = () => window.crypto.randomUUID(),
): CommandClient {
  /** Request ids whose outcome is unknown, by retry key. */
  const unsettled = new Map<string, string>();
  const inFlight = new Set<string>();

  return {
    async send<Reply>(spec: ActionSpec<Reply>): Promise<CommandResult<Reply>> {
      const { session, me } = useSessionStore.getState();
      if (!session || !hasFreshSessionAuthority()) return { kind: 'error', error: STALE_SESSION_ERROR };
      const sessionId = session.id;
      const key = JSON.stringify([spec.callable, sessionId, me?.uid ?? null, spec.retryIdentity ?? spec.payload]);
      if (inFlight.has(key)) return { kind: 'dropped' };
      const requestId = unsettled.get(key) ?? mintRequestId();
      unsettled.set(key, requestId);
      inFlight.add(key);
      try {
        const data = await transport.call(spec.callable, { sessionId, ...spec.payload, requestId });
        const reply = echoesRequest(data, requestId) ? spec.parseReply(data, { sessionId, requestId }) : undefined;
        if (reply === undefined) return { kind: 'error', error: UNBOUND_REPLY_ERROR };
        unsettled.delete(key);
        return { kind: 'reply', reply };
      } catch (cause) {
        if (!outcomeUnknown(cause)) unsettled.delete(key);
        return { kind: 'error', error: normalizeCommandError(cause) };
      } finally {
        inFlight.delete(key);
      }
    },

    async read<Reply>(spec: ReadSpec<Reply>): Promise<ReadResult<Reply>> {
      const { session } = useSessionStore.getState();
      if (!session || !hasFreshSessionAuthority()) return { kind: 'error', error: STALE_READ_ERROR };
      const sessionId = session.id;
      try {
        const reply = spec.parseReply(await transport.call(spec.callable, { sessionId, ...spec.payload }), { sessionId });
        return reply === undefined ? { kind: 'error', error: UNBOUND_REPLY_ERROR } : { kind: 'reply', reply };
      } catch (cause) {
        return { kind: 'error', error: normalizeCommandError(cause) };
      }
    },
  };
}

/** The production transport. It loads the Functions SDK only when a command is first sent. */
export const callableCommandTransport: CommandTransport = {
  async call(callable, payload) {
    const [{ httpsCallable }, { functions }] = await Promise.all([
      import('firebase/functions'),
      import('./firebase'),
    ]);
    return (await httpsCallable(functions(), callable)(payload)).data;
  },
};

/** The client panels use unless a test supplies one built on the in-memory adapter. */
export const defaultCommandClient: CommandClient = createCommandClient(callableCommandTransport);
