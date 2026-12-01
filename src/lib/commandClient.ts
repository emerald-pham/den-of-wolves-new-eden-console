import { useSessionStore } from '@/store/useSessionStore';
import {
  commandErrorGuidance,
  normalizeCommandError,
  type NormalizedCommandError,
} from './commandErrors';
import { FRESH_SERVER_AUTHORITY_MESSAGE, hasFreshSessionAuthority } from './sessionMutationAuthority';
import { callableCommandTransport, type CommandTransport } from './callableCommandTransport';
import { ClientGuardError } from './clientGuardError';

export { callableCommandTransport, ClientGuardError, type CommandTransport };

/**
 * The client command module: one way to send a game action to the server.
 *
 * A caller supplies an action spec. The module checks session freshness (an
 * action sent here fails fast while the session is not fresh; actions that
 * queue offline stay on the session outbox), mints the request id (reusing it
 * while an earlier attempt's outcome is unknown, until a reply settles it),
 * binds the reply to the request, and returns the parsed reply or a
 * normalised, player-safe error. Server authority is unchanged: the server
 * re-authorizes every command, and this module adds no client write.
 */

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
   * Whether the server reply echoes `requestId`. Defaults to true. Set false
   * only for a callable whose current reply carries no request id; binding is
   * then left to `parseReply` until the command-receipt envelope adds the echo.
   */
  readonly replyEchoesRequest?: false;
  /**
   * Whether the module adds `requestId` to the payload. Defaults to true. Set
   * false only for a callable that takes no request id, whose idempotency key
   * (if any) is in the payload; its reply cannot echo one, so binding is left
   * to `parseReply`, and `request.requestId` there names nothing sent.
   */
  readonly sendsRequestId?: false;
  /**
   * Keep a request id that had an unknown outcome across a confirmed rejection
   * of a later attempt, until a reply settles it. Off by default: a refusal the
   * server raises before its receipt check, or on state outside the payload,
   * would otherwise strand the id. Set it only for a reconciliation probe whose
   * refusal says nothing about the earlier attempt (the scout taxi courier).
   */
  readonly keepsUnknownRequestOnRefusal?: true;
  /**
   * Keep a request id with an unknown outcome in this tab's session storage, so
   * the same account's reloaded console resends it as an exact retry and the
   * server's command receipt returns the original committed result. Set it only
   * for an action on the command-receipt envelope whose lost acknowledgement
   * must not become a second attempt (a Station Reactor contribution). The
   * entry is keyed by callable, session, account and retry identity; a reply or
   * a confirmed rejection removes it.
   */
  readonly survivesReload?: true;
}

export type CommandResult<Reply> =
  | Readonly<{ kind: 'reply'; reply: Reply }>
  /** `cause` is the server failure, kept for structured details; render only `error.message`. */
  | Readonly<{ kind: 'error'; error: NormalizedCommandError; cause?: unknown }>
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
  /**
   * The port this client sends through, for action modules that still keep
   * their own retry ledger or send reads. They share the client's transport so
   * tests inject one in-memory adapter for the whole panel.
   */
  readonly transport: CommandTransport;
}

/** Rejections that prove the server did not commit; any other failure may have. */
const CONFIRMED_REJECTION_CODES = new Set([
  'unauthenticated',
  'permission-denied',
  'invalid-argument',
  'failed-precondition',
  'not-found',
]);

/**
 * Refusal kinds that only a server decision produces (or a confirmed code maps
 * to). A server that declared one of these reached a decision and did not
 * commit, whatever transport code carried it. `conflict`, `unavailable-service`
 * and `unknown` are not here: they also describe a lost or contended attempt.
 */
const REFUSAL_KINDS = new Set<NormalizedCommandError['kind']>([
  'unauthenticated',
  'unauthorized',
  'invalid-phase',
  'stale-revision',
  'malformed-input',
  'rate-limited',
  'terminal-session',
  'station-selection-required',
]);

/**
 * Whether a failed send may still have committed. While it may, the module keeps
 * the request id, so resending the same action is an exact retry. A confirmed
 * rejection (by code or by a server-declared refusal kind) starts the next send
 * fresh, unless the action opts in with `keepsUnknownRequestOnRefusal`. A send the module never made
 * (`notSent`) is known. The session module's attempt ledgers and every panel
 * use this rule, through `causeOutcomeUnknown` for a raw server failure. The
 * session outbox does not: it decides what to queue for replay with its own
 * transient-error rule, `isTransientCommandError` in `sessionService.ts`.
 */
export function commandOutcomeUnknown(error: NormalizedCommandError): boolean {
  return error.notSent !== true && !CONFIRMED_REJECTION_CODES.has(error.code) && !REFUSAL_KINDS.has(error.kind);
}

/** The shared retry rule for a raw server failure: `commandOutcomeUnknown` of its normalised error. */
export function causeOutcomeUnknown(cause: unknown): boolean {
  return commandOutcomeUnknown(normalizeCommandError(cause));
}

const STALE_SESSION_ERROR: NormalizedCommandError = {
  kind: 'unavailable-service',
  code: 'unavailable',
  message: FRESH_SERVER_AUTHORITY_MESSAGE,
  notSent: true,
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

const RELOAD_RECOVERY_PREFIX = 'dow.unknown-command:';

/** This tab's reload-surviving unknown-outcome request ids; storage failures only lose recovery. */
const reloadRecovery = {
  read(key: string): string | undefined {
    try {
      const value = window.sessionStorage.getItem(RELOAD_RECOVERY_PREFIX + key);
      return value && /^[\w-]{1,128}$/.test(value) ? value : undefined;
    } catch {
      return undefined;
    }
  },
  write(key: string, requestId: string): void {
    try { window.sessionStorage.setItem(RELOAD_RECOVERY_PREFIX + key, requestId); } catch { /* recovery unavailable */ }
  },
  remove(key: string): void {
    try { window.sessionStorage.removeItem(RELOAD_RECOVERY_PREFIX + key); } catch { /* recovery unavailable */ }
  },
};

function echoesRequest(data: unknown, requestId: string): boolean {
  return typeof data === 'object' && data !== null && (data as Record<string, unknown>).requestId === requestId;
}

export function createCommandClient(
  transport: CommandTransport,
  mintRequestId: () => string = () => window.crypto.randomUUID(),
): CommandClient {
  /** The request id each retry key reuses, until a reply or a confirmed rejection settles it. */
  const unsettled = new Map<string, string>();
  /**
   * Retry keys whose request id has had an unknown outcome. Only an action that
   * opts in (`keepsUnknownRequestOnRefusal`) keeps such an id across a confirmed
   * rejection; every other action settles it on one.
   */
  const uncertain = new Set<string>();
  const inFlight = new Set<string>();
  const settle = (key: string) => {
    unsettled.delete(key);
    uncertain.delete(key);
  };

  return {
    transport,
    async send<Reply>(spec: ActionSpec<Reply>): Promise<CommandResult<Reply>> {
      const { session, me } = useSessionStore.getState();
      if (!session || !hasFreshSessionAuthority()) return { kind: 'error', error: STALE_SESSION_ERROR };
      const sessionId = session.id;
      const key = JSON.stringify([spec.callable, sessionId, me?.uid ?? null, spec.retryIdentity ?? spec.payload]);
      if (inFlight.has(key)) return { kind: 'dropped' };
      const durable = spec.survivesReload === true;
      const requestId = unsettled.get(key) ?? (durable ? reloadRecovery.read(key) : undefined) ?? mintRequestId();
      unsettled.set(key, requestId);
      // Recorded before sending, so a reload while the call is in flight also replays it.
      if (durable) reloadRecovery.write(key, requestId);
      const settleSend = () => {
        settle(key);
        if (durable) reloadRecovery.remove(key);
      };
      inFlight.add(key);
      try {
        const sendsRequestId = spec.sendsRequestId !== false;
        const data = await transport.call(spec.callable, sendsRequestId
          ? { sessionId, ...spec.payload, requestId }
          : { sessionId, ...spec.payload });
        const bound = !sendsRequestId || spec.replyEchoesRequest === false || echoesRequest(data, requestId);
        const reply = bound ? spec.parseReply(data, { sessionId, requestId }) : undefined;
        if (reply === undefined) {
          uncertain.add(key);
          return { kind: 'error', error: UNBOUND_REPLY_ERROR };
        }
        settleSend();
        return { kind: 'reply', reply };
      } catch (cause) {
        if (causeOutcomeUnknown(cause)) uncertain.add(key);
        else if (!(spec.keepsUnknownRequestOnRefusal && uncertain.has(key))) settleSend();
        return { kind: 'error', error: normalizeCommandError(cause), cause };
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

/** A failed command as a thrown error. Its message is the normalised, player-safe copy. */
export class CommandFailure extends Error {
  constructor(readonly error: NormalizedCommandError, options?: { readonly cause?: unknown }) {
    super(error.message, options);
    this.name = 'CommandFailure';
  }
}

export const DUPLICATE_COMMAND_MESSAGE = 'This command is already being sent. Wait for its result.';

/**
 * For callers that expect a reply or a thrown error: the reply, or a thrown
 * CommandFailure. A dropped duplicate throws `droppedMessage` (nothing was sent
 * by this call), so a caller never shows success for it; the first send still
 * reports its own outcome.
 */
export async function expectReply<Reply>(
  pending: Promise<CommandResult<Reply>>,
  droppedMessage: string = DUPLICATE_COMMAND_MESSAGE,
): Promise<Reply> {
  const result = await pending;
  if (result.kind === 'error') throw new CommandFailure(result.error, { cause: result.cause });
  if (result.kind === 'dropped') {
    throw new CommandFailure({ kind: 'conflict', code: 'aborted', message: droppedMessage, notSent: true });
  }
  return result.reply;
}

/** Player copy for any failure a command caller catches: a CommandFailure or client guard keeps its own copy. */
export function commandFailureMessage(cause: unknown): string {
  return cause instanceof CommandFailure || cause instanceof ClientGuardError
    ? cause.message
    : normalizeCommandError(cause).message;
}

/**
 * Player copy for any failure a panel catches. A CommandFailure keeps its
 * normalised copy and a ClientGuardError its client-authored copy; a failure
 * that carries a transport code becomes normalised copy, so server text never
 * reaches the player; anything else (an engine TypeError, a plain Error, a
 * value that is not an Error) gets the panel's own fallback, or the unknown
 * command guidance when the panel names none.
 */
export function caughtErrorMessage(cause: unknown, fallback: string = commandErrorGuidance('unknown')): string {
  if (cause instanceof CommandFailure || cause instanceof ClientGuardError) return cause.message;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) return normalizeCommandError(cause).message;
  return fallback;
}

/** A command that failed before anything was sent, for example because its request id could not be minted. */
export type UnsentCommand = Readonly<{ kind: 'unsent'; message: string }>;

/**
 * Send a command, returning a failure thrown before anything was sent as an
 * `unsent` outcome carrying its player copy (see `caughtErrorMessage`), so a
 * panel handles every result without its own try block.
 */
export async function sendCommand<Reply>(
  commands: Pick<CommandClient, 'send'>,
  spec: ActionSpec<Reply>,
  fallback?: string,
): Promise<CommandResult<Reply> | UnsentCommand> {
  try {
    return await commands.send(spec);
  } catch (cause) {
    return { kind: 'unsent', message: caughtErrorMessage(cause, fallback) };
  }
}

/** The client panels use unless a test supplies one built on the in-memory adapter. */
export const defaultCommandClient: CommandClient = createCommandClient(callableCommandTransport);
