import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { causeOutcomeUnknown, CommandFailure, commandOutcomeUnknown, createCommandClient, expectReply, type ActionSpec, type ReadSpec } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';

interface EchoReply { readonly status: 'committed'; readonly requestId: string; readonly value: number }

const spec: ActionSpec<EchoReply> = {
  callable: 'recordValue',
  payload: { value: 4 },
  parseReply: (data) => typeof data === 'object' && data !== null &&
    (data as Record<string, unknown>).status === 'committed' &&
    typeof (data as Record<string, unknown>).value === 'number' ? data as EchoReply : undefined,
};

function serverError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: `functions/${code}` });
}

function requestIds(transport: InMemoryCommandTransport): readonly unknown[] {
  return transport.calls.map((call) => call.payload.requestId);
}

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'player-1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the payload with the session and a request id and returns the parsed reply', async () => {
  const client = createCommandClient(transport);

  const result = await client.send(spec);

  expect(transport.calls).toEqual([{ callable: 'recordValue',
    payload: { sessionId: 's1', value: 4, requestId: expect.any(String) } }]);
  expect(result).toEqual({ kind: 'reply',
    reply: { status: 'committed', sessionId: 's1', value: 4, requestId: transport.calls[0]?.payload.requestId } });
});

it('retries an unknown outcome with the same request id', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => { throw serverError('deadline-exceeded', 'deadline'); });
  await client.send(spec);
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload }));

  await client.send(spec);

  const [first, retry] = requestIds(transport);
  expect(retry).toBe(first);
});

it('starts a committed action fresh with a new request id', async () => {
  const client = createCommandClient(transport);
  await client.send(spec);

  await client.send(spec);

  const [first, next] = requestIds(transport);
  expect(next).not.toBe(first);
});

it('starts a confirmed rejection fresh with a new request id', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => { throw serverError('failed-precondition', 'rejected'); });
  await client.send(spec);
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload }));

  await client.send(spec);

  const [first, next] = requestIds(transport);
  expect(next).not.toBe(first);
});

it('settles an unknown outcome\'s request id when a retry of it is refused, so the next send starts fresh', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => { throw serverError('deadline-exceeded', 'deadline'); });
  await client.send(spec);
  transport.handle(() => { throw serverError('failed-precondition', 'rejected'); });
  await client.send(spec);
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload }));

  await client.send(spec);

  const [first, refusedRetry, next] = requestIds(transport);
  expect(refusedRetry).toBe(first);
  expect(next).not.toBe(first);
});

it('keeps an unknown outcome\'s request id across a refused attempt only for an action that opts in, until a reply settles it', async () => {
  const client = createCommandClient(transport);
  const probe = { ...spec, keepsUnknownRequestOnRefusal: true } as const;
  transport.handle(() => { throw serverError('deadline-exceeded', 'deadline'); });
  await client.send(probe);
  transport.handle(() => { throw serverError('failed-precondition', 'rejected'); });
  await client.send(probe);
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload }));

  await client.send(probe);
  await client.send(probe);

  const [first, refusedProbe, settled, next] = requestIds(transport);
  expect([refusedProbe, settled]).toEqual([first, first]);
  expect(next).not.toBe(first);
});

it('blocks a stale session before sending, with the shared freshness message', async () => {
  const client = createCommandClient(transport);
  useSessionStore.getState().setConnection('offline');

  const result = await client.send(spec);

  expect(transport.calls).toEqual([]);
  expect(result).toMatchObject({ kind: 'error',
    error: { message: 'Reconnect until the live session state returns before changing gameplay.' } });
});

it('reports a send it blocked on a stale session as never sent, so no panel claims it may have committed (C5)', async () => {
  const client = createCommandClient(transport);
  useSessionStore.getState().setConnection('offline');

  const result = await client.send(spec);

  expect(result.kind === 'error' && commandOutcomeUnknown(result.error)).toBe(false);
});

it('rejects a reply that echoes another request id', async () => {
  const client = createCommandClient(transport);
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload, requestId: 'someone-else' }));

  const result = await client.send(spec);

  expect(result).toEqual({ kind: 'error', error: { kind: 'unknown', code: 'unknown',
    message: 'The command could not be completed. Refresh the live state and try again.' } });
});

it('rejects a reply its action spec cannot parse', async () => {
  const client = createCommandClient(transport);
  transport.handle((_callable, payload) => ({ status: 'stale', ...payload }));

  const result = await client.send(spec);

  expect(result).toMatchObject({ kind: 'error',
    error: { message: 'The command could not be completed. Refresh the live state and try again.' } });
});

it('turns a server error into normalised copy instead of the server text', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => { throw serverError('permission-denied', 'uid player-1 lacks seat doctor in ledger rev 9'); });

  const result = await client.send(spec);

  expect(result).toEqual({ kind: 'error', error: { kind: 'unauthorized', code: 'permission-denied',
    message: 'This command is not available to the current station.' }, cause: expect.any(Error) });
});

it('drops a duplicate of a command that is still in flight', async () => {
  const client = createCommandClient(transport);
  let answer: (value: unknown) => void = () => undefined;
  transport.handle(() => new Promise((resolve) => { answer = resolve; }));

  const first = client.send(spec);
  const duplicate = await client.send(spec);
  answer({ status: 'committed', sessionId: 's1', value: 4, requestId: transport.calls[0]?.payload.requestId });

  expect(duplicate).toEqual({ kind: 'dropped' });
  expect(await first).toMatchObject({ kind: 'reply' });
  expect(transport.calls).toHaveLength(1);
});

it('keeps separate request ids for separate retry identities', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => { throw serverError('unavailable', 'down'); });
  await client.send({ ...spec, retryIdentity: 'choice-a' });

  await client.send({ ...spec, retryIdentity: 'choice-b' });

  const [first, other] = requestIds(transport);
  expect(other).not.toBe(first);
});

interface ViewReply { readonly sessionId: string; readonly view: string }

const read: ReadSpec<ViewReply> = {
  callable: 'readConsoleView',
  payload: { consoleId: 'bridge' },
  parseReply: (data, request) => typeof data === 'object' && data !== null &&
    (data as Record<string, unknown>).sessionId === request.sessionId &&
    typeof (data as Record<string, unknown>).view === 'string' ? data as ViewReply : undefined,
};

it('reads a console view with the session and no request id and returns the parsed reply', async () => {
  const client = createCommandClient(transport);
  transport.handle((_callable, payload) => ({ sessionId: payload.sessionId, view: 'ready' }));

  const result = await client.read(read);

  expect(transport.calls).toEqual([{ callable: 'readConsoleView', payload: { sessionId: 's1', consoleId: 'bridge' } }]);
  expect(result).toEqual({ kind: 'reply', reply: { sessionId: 's1', view: 'ready' } });
});

it('blocks a read on a stale session before sending', async () => {
  const client = createCommandClient(transport);
  useSessionStore.getState().setConnection('offline');

  const result = await client.read(read);

  expect(transport.calls).toEqual([]);
  expect(result).toMatchObject({ kind: 'error',
    error: { message: 'Reconnect until the live session state returns to load this console.' } });
});

it('turns a read the spec cannot parse or a server read error into normalised copy', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => ({ sessionId: 'other-session', view: 'ready' }));
  const unparsed = await client.read(read);
  transport.handle(() => { throw serverError('permission-denied', 'uid player-1 is not the Endeavour scientist'); });

  const refused = await client.read(read);

  expect(unparsed).toEqual({ kind: 'error', error: { kind: 'unknown', code: 'unknown',
    message: 'The command could not be completed. Refresh the live state and try again.' } });
  expect(refused).toEqual({ kind: 'error', error: { kind: 'unauthorized', code: 'permission-denied',
    message: 'This command is not available to the current station.' } });
});

it('tells a panel whether a failed command may still have committed, so it offers an exact retry only then', async () => {
  const client = createCommandClient(transport);
  const failure = async (code: string, details?: Readonly<Record<string, unknown>>) => {
    transport.handle(() => { throw Object.assign(serverError(code, 'server text'), details ? { details } : {}); });
    const result = await client.send({ ...spec, retryIdentity: code + JSON.stringify(details ?? null) });
    if (result.kind !== 'error') throw new Error('expected an error');
    return commandOutcomeUnknown(result.error);
  };
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload, requestId: 'someone-else' }));
  const unbound = await client.send(spec);

  expect(await failure('deadline-exceeded')).toBe(true);
  expect(await failure('unavailable')).toBe(true);
  expect(unbound.kind === 'error' && commandOutcomeUnknown(unbound.error)).toBe(true);
  expect(await failure('permission-denied')).toBe(false);
  expect(await failure('failed-precondition')).toBe(false);
  expect(await failure('invalid-argument')).toBe(false);
  expect(await failure('resource-exhausted', { commandError: 'rate-limited' })).toBe(false);
});

it('leaves binding to the reply parser when the action declares its reply carries no request id', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => ({ status: 'committed', value: 4 }));

  const result = await client.send({ ...spec, replyEchoesRequest: false });

  expect(result).toEqual({ kind: 'reply', reply: { status: 'committed', value: 4 } });
});

it('sends no request id for an action whose callable takes none, and leaves binding to the reply parser', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => ({ status: 'committed', value: 4 }));

  const result = await client.send({ ...spec, sendsRequestId: false });

  expect(transport.calls).toEqual([{ callable: 'recordValue', payload: { sessionId: 's1', value: 4 } }]);
  expect(result).toEqual({ kind: 'reply', reply: { status: 'committed', value: 4 } });
});

it('throws normalised copy, not the server text, for a caller that expects a reply', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => { throw serverError('permission-denied', 'uid player-1 lacks seat doctor in ledger rev 9'); });

  const failure = await expectReply(client.send(spec)).catch((cause: unknown) => cause);

  expect(failure).toBeInstanceOf(CommandFailure);
  expect((failure as Error).message).toBe('This command is not available to the current station.');
});

it('throws "already being sent" copy, not a silent success, for a caller that expects a reply when its duplicate was dropped (C3)', async () => {
  const client = createCommandClient(transport);
  transport.handle(() => new Promise(() => undefined));
  void client.send(spec);

  const failure = await expectReply(client.send(spec)).catch((cause: unknown) => cause);

  expect(failure).toBeInstanceOf(CommandFailure);
  expect((failure as CommandFailure).message).toBe('This command is already being sent. Wait for its result.');
  expect(commandOutcomeUnknown((failure as CommandFailure).error)).toBe(false);
});

it('keeps the server failure as the cause, so a caller can read its structured details, while the message stays normalised', async () => {
  const client = createCommandClient(transport);
  const refusal = Object.assign(serverError('failed-precondition', 'tally rev 7 for uid gm'),
    { details: { resolutionRequired: 'vice-president-vacancy' } });
  transport.handle(() => { throw refusal; });

  const failure = await expectReply(client.send(spec)).catch((cause: unknown) => cause) as Error;

  expect(failure.message).toBe('The command could not be completed. Refresh the live state and try again.');
  expect(failure.cause).toBe(refusal);
});

it('gives a panel normalised copy for a server failure, but keeps client guard copy and its own fallback (#487)', async () => {
  const { caughtErrorMessage, ClientGuardError } = await import('./commandClient');

  expect(caughtErrorMessage(serverError('permission-denied', 'raw: uid lacks seat'), 'Fallback.'))
    .toBe('This command is not available to the current station.');
  expect(caughtErrorMessage(new ClientGuardError('Claim GM before changing ship availability.'), 'Fallback.'))
    .toBe('Claim GM before changing ship availability.');
  expect(caughtErrorMessage('not an error', 'Fallback.')).toBe('Fallback.');
});

it('gives a code-less engine error the panel fallback instead of its text (C4)', async () => {
  const { caughtErrorMessage } = await import('./commandClient');

  expect(caughtErrorMessage(new TypeError("Cannot read properties of undefined (reading 'holderUid')"), 'Fallback.'))
    .toBe('Fallback.');
  expect(caughtErrorMessage(new Error('internal assertion: ledger rev 7'), 'Fallback.')).toBe('Fallback.');
});

it('treats a refusal kind the server declared as known even under a transport code, and starts the next send fresh', async () => {
  const client = createCommandClient(transport);
  const declared = Object.assign(serverError('unavailable', 'cycle changed'), { details: { commandError: 'stale-revision' } });
  transport.handle(() => { throw declared; });
  const result = await client.send(spec);
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload }));

  await client.send(spec);

  expect(result.kind === 'error' && commandOutcomeUnknown(result.error)).toBe(false);
  const [first, next] = requestIds(transport);
  expect(next).not.toBe(first);
});

it('answers the retry rule the same way for a raw cause and its normalised error (one source for the outbox and panels)', async () => {
  const { normalizeCommandError } = await import('./commandErrors');
  const causes = [
    serverError('deadline-exceeded', 'x'),
    serverError('aborted', 'x'),
    serverError('failed-precondition', 'x'),
    Object.assign(serverError('unavailable', 'x'), { details: { commandError: 'stale-revision' } }),
    Object.assign(serverError('resource-exhausted', 'x'), { details: { kind: 'rate-limited' } }),
    Object.assign(serverError('resource-exhausted', 'x'), { details: { commandError: 'rate-limited' } }),
    serverError('resource-exhausted', 'x'),
    new Error('code-less'),
  ];

  expect(causes.map(causeOutcomeUnknown)).toEqual(causes.map((cause) => commandOutcomeUnknown(normalizeCommandError(cause))));
  expect(causes.map(causeOutcomeUnknown)).toEqual([true, true, false, false, false, false, true, true]);
});

describe('an action that recovers its unknown outcome across a cold reload', () => {
  const reactorSpec: ActionSpec<EchoReply> = { ...spec, callable: 'contributeReactor', survivesReload: true };
  const lostAcknowledgement = () => transport.handle(() => { throw serverError('unavailable', 'connection lost'); });
  const committed = () => transport.handle((_callable, payload) => ({ status: 'committed', ...payload }));
  let minted = 0;
  const mint = () => `minted-${++minted}`;

  beforeEach(() => {
    window.sessionStorage.clear();
    minted = 0;
  });

  it('replays the original request id from the reloaded console of the same account', async () => {
    lostAcknowledgement();
    await createCommandClient(transport, mint).send(reactorSpec);
    committed();

    const replay = await createCommandClient(transport, mint).send(reactorSpec);

    expect(requestIds(transport)).toEqual(['minted-1', 'minted-1']);
    expect(replay).toMatchObject({ kind: 'reply', reply: { requestId: 'minted-1' } });
  });

  it('starts fresh after the replay settles the original request', async () => {
    lostAcknowledgement();
    await createCommandClient(transport, mint).send(reactorSpec);
    committed();
    await createCommandClient(transport, mint).send(reactorSpec);

    await createCommandClient(transport, mint).send(reactorSpec);

    expect(requestIds(transport)).toEqual(['minted-1', 'minted-1', 'minted-3']);
  });

  it('never hands the original request id to a different account on the reloaded console', async () => {
    lostAcknowledgement();
    await createCommandClient(transport, mint).send(reactorSpec);
    committed();
    useSessionStore.getState().setIdentity(useSessionStore.getState().session!, {
      uid: 'player-2', sessionId: 's1', displayName: 'Other', role: 'player', seatId: null, joinedAt: '',
    });

    await createCommandClient(transport, mint).send(reactorSpec);

    expect(requestIds(transport)).toEqual(['minted-1', 'minted-2']);
  });

  it('keeps an ordinary action\'s unknown outcome in the current console only', async () => {
    lostAcknowledgement();
    await createCommandClient(transport, mint).send(spec);
    committed();

    await createCommandClient(transport, mint).send(spec);

    expect(requestIds(transport)).toEqual(['minted-1', 'minted-2']);
  });
});
