// #487: the session outbox keeps its queued, stale and applied dispositions,
// but sends through the client command module's transport port. These tests
// install the in-memory adapter instead of hand-mocking the Functions SDK, so
// they fail if the session module still calls the SDK directly.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { returningScientist, scientistSession } from '@/test/stationLossReconnect';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, setSessionCommandTransport } = await import('./sessionService');

let clock = Date.parse('2026-09-12T00:10:00.000Z');
const resumeReply = () => {
  clock += 1_000;
  return { session: { ...scientistSession, updatedAt: new Date(clock).toISOString() }, player: returningScientist };
};

function serverError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: `functions/${code}` });
}

function queuedGrievance(id: string) {
  return {
    id, kind: 'submitCivilUnrestGrievance' as const,
    payload: { sessionId: 's1', requestId: `req-${id}`, crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private' as const, text: `text ${id}` },
    createdAt: new Date(Date.now() - 1_000).toISOString(), queuedWithServerAuthority: true as const,
  };
}

let transport: InMemoryCommandTransport;
let restoreTransport: () => void = () => undefined;

beforeEach(() => {
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable === 'resumeSession') return resumeReply();
    if (callable === 'submitCivilUnrestGrievance') return { status: 'committed', requestId: payload.requestId };
    throw new Error(`No in-memory reply for ${callable}.`);
  });
  restoreTransport = setSessionCommandTransport(transport);
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(scientistSession, returningScientist);
  state.setConnection('offline');
});

afterEach(() => restoreTransport());

it('replays a queued command through the command transport with its original request id', async () => {
  useSessionStore.getState().enqueueCommand(queuedGrievance('replay'));

  await connectAutomatically();

  await vi.waitFor(() => expect(useSessionStore.getState().pendingCommands).toEqual([]));
  expect(transport.calls.filter(({ callable }) => callable === 'submitCivilUnrestGrievance')
    .map(({ payload }) => payload.requestId)).toEqual(['req-replay']);
  expect(useSessionStore.getState().communicationError).toBeNull();
});

it('drops a queued command the server refused and shows normalised copy instead of the server text', async () => {
  useSessionStore.getState().enqueueCommand(queuedGrievance('refused'));
  transport.handle((callable) => {
    if (callable === 'resumeSession') return resumeReply();
    throw serverError('permission-denied', 'grievanceWriter: uid u1 lacks shepherd seat');
  });

  await connectAutomatically();

  await vi.waitFor(() => expect(useSessionStore.getState().pendingCommands).toEqual([]));
  expect(useSessionStore.getState().communicationError).toMatchObject({
    kind: 'unauthorized',
    message: 'This command is not available to the current station.',
  });
});

it('refuses to swap the session transport outside the test build, so production code cannot redirect gameplay commands (C6)', () => {
  vi.stubEnv('MODE', 'production');
  try {
    expect(() => setSessionCommandTransport(createInMemoryCommandTransport())).toThrow(/test-only/i);
  } finally {
    vi.unstubAllEnvs();
  }
});
