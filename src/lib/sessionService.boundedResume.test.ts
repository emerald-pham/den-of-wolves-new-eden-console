// #666 read-stall review S3: a resume call that never answers kept the SDK's 70 s default. It held the
// "Reconnecting" view and blocked every new resume and the outbox for that long, and when it finally failed
// it set the view offline even if the listener had already returned it live. The client now waits a bounded
// 15 s for the reply. An unanswered attempt ends with an honest state, tells the app the resume is still
// outstanding so the paced retry reclaims the seat, and its late reply or late failure changes nothing.
// The server is unchanged, so a resume the client gave up on can still apply and advance the connection
// generation that disconnects are fenced on: the client learns it from its own player snapshot.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selectResumingLiveView, useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'crew-1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, disconnectFromSession, forgetConnectRateLimitHoldsForTests, setSessionCommandTransport } =
  await import('./sessionService');

const memberSession = (readAt: string) => ({
  id: 's1', name: 'Table', joinCode: '', phase: 'active', currentTurn: 2, updatedAt: readAt,
  memberSessionCursor: 'a'.repeat(64), memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
  activeVesselIds: ['aegis'], shuttleDockings: [], shuttleVisitLog: [],
});
const crew = { uid: 'crew-1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: null,
  activeConsoleRoleId: null, fleetGroupId: 'fleet-1', connectionGeneration: 2, joinedAt: '2026-12-04T10:00:00.000Z' } as const;
let answer: (reply: unknown) => void = () => undefined;
let fail: (error: unknown) => void = () => undefined;
let transport: InMemoryCommandTransport;
let restore: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers();
  transport = createInMemoryCommandTransport((callable) => {
    if (callable === 'disconnectFromSession') return { disposition: 'applied' };
    if (callable !== 'resumeSession') throw new Error(`No in-memory reply for ${callable}.`);
    return new Promise((resolve, reject) => { answer = resolve; fail = reject; });
  });
  restore = setSessionCommandTransport(transport);
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({ id: 's1', phase: 'active', currentTurn: 2, updatedAt: '2026-12-04T12:00:00.000Z' } as never,
    crew as never);
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
});
afterEach(() => {
  restore();
  vi.useRealTimers();
});

function startTabReturn() {
  const seen = { accepted: 0, unresolved: 0, settled: false, reasons: [] as unknown[] };
  const options = {
    onResumeAccepted: () => { seen.accepted += 1; },
    onResumeUnresolved: (reason?: unknown) => { seen.unresolved += 1; seen.reasons.push(reason); },
  };
  const attempt = connectAutomatically(options).then(() => { seen.settled = true; });
  return { attempt, seen };
}

/** The session listener hears from the server again and returns the view live while the resume is still out. */
function listenerReturnsLive() {
  const state = useSessionStore.getState();
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

it('a resume that never answers ends the held Reconnecting view at 15 s, offline, and leaves the resume outstanding', async () => {
  const { seen } = startTabReturn();
  await vi.advanceTimersByTimeAsync(0);
  expect(selectResumingLiveView(useSessionStore.getState())).toBe(true);

  await vi.advanceTimersByTimeAsync(14_999);
  expect(seen.settled).toBe(false);
  expect(useSessionStore.getState().connection).toBe('connecting');

  await vi.advanceTimersByTimeAsync(1);
  expect(seen.settled).toBe(true);
  const after = useSessionStore.getState();
  expect(after.connection).toBe('offline');
  expect(selectResumingLiveView(after)).toBe(false);
  expect(seen).toMatchObject({ accepted: 0, unresolved: 1 });
  // An unanswered call may still be open on the server: the app backs its retry off (#666 bounded-resume review S1).
  expect(seen.reasons).toEqual(['unanswered']);

  // The reply that arrives after the client gave up belongs to an abandoned attempt: it does not promote
  // the view, and the paced retry, not this reply, reports the resume accepted.
  answer({ session: memberSession('2026-12-04T12:01:00.000Z'), player: { ...crew, connectionGeneration: 3 } });
  await vi.advanceTimersByTimeAsync(0);
  const late = useSessionStore.getState();
  expect(late.connection).toBe('offline');
  expect(late.sessionSnapshotFreshness).toBe('cache');
  expect(seen).toMatchObject({ accepted: 0, unresolved: 1 });
});

it('a resume that never answers does not set offline a view the listener already returned live, then or when it fails late', async () => {
  const { seen } = startTabReturn();
  await vi.advanceTimersByTimeAsync(5_000);
  listenerReturnsLive();

  await vi.advanceTimersByTimeAsync(10_000);
  expect(seen.settled).toBe(true);
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  // Listener freshness is not a resume: the seat reclaim and the outbox still need an accepted reply.
  expect(seen).toMatchObject({ accepted: 0, unresolved: 1 });
  expect(seen.reasons).toEqual(['unanswered']);

  // The SDK's own 70 s deadline fires much later. It is the abandoned attempt's failure, not the view's.
  await vi.advanceTimersByTimeAsync(55_000);
  fail(Object.assign(new Error('deadline-exceeded'), { code: 'functions/deadline-exceeded' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('a resume that fails fast after the listener returned the view live leaves it live and the resume outstanding', async () => {
  const { seen } = startTabReturn();
  await vi.advanceTimersByTimeAsync(2_000);
  listenerReturnsLive();

  fail(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.settled).toBe(true);
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  expect(seen).toMatchObject({ accepted: 0, unresolved: 1 });
  // A fast failure leaves no call open, so it does not back the retry off (#666 bounded-resume review S1).
  expect(seen.reasons).toEqual(['failed']);
});

// Guard, not red: it passes before the fix too. A resume the client gave up on may still apply on the server
// and advance the connection generation. The client's player snapshot carries it, and a disconnect is fenced
// on the generation the client last heard, so leaving after the abandoned resume still releases this device.
it('a disconnect after an abandoned resume carries the generation the player snapshot reported', async () => {
  startTabReturn();
  await vi.advanceTimersByTimeAsync(15_000);
  useSessionStore.getState().setMe({ ...crew, connectionGeneration: 3 } as never);

  await disconnectFromSession();
  // Sent at once, or held in the outbox when the view is offline: either way it carries that generation.
  const leaving = [
    ...transport.calls.filter(({ callable }) => callable === 'disconnectFromSession').map(({ payload }) => payload),
    ...useSessionStore.getState().pendingCommands
      .filter(({ kind }) => kind === 'disconnectFromSession').map(({ payload }) => payload),
  ];
  expect(leaving).toHaveLength(1);
  expect(leaving[0]).toMatchObject({ sessionId: 's1', connectionGeneration: 3 });

  // Held, it is delivered by the next reconnect, which has no session to resume and flushes the outbox.
  await connectAutomatically();
  const sent = transport.calls.filter(({ callable }) => callable === 'disconnectFromSession');
  expect(sent).toHaveLength(1);
  expect(sent[0]?.payload).toMatchObject({ sessionId: 's1', connectionGeneration: 3 });
  expect(useSessionStore.getState().pendingCommands).toHaveLength(0);
});

// #666 bounded-resume review N1 (mutant C3): only a view the listeners returned live during this attempt is
// kept live by a failure. An attempt that fails before it starts its resume (here the browser is offline) has
// no such evidence, so a live view it began from is marked offline, as before.
it('marks a live view offline when the attempt fails before its resume starts', async () => {
  const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    const { seen } = startTabReturn();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.settled).toBe(true);
    expect(useSessionStore.getState().connection).toBe('offline');
    expect(transport.calls.filter(({ callable }) => callable === 'resumeSession')).toHaveLength(0);
  } finally {
    onLine.mockRestore();
  }
});

// #666 bounded-resume review N2 (mutant R4): an attempt whose resume was answered, even by a reply older than
// the view already holds, is not an unresolved resume. Only failed or unanswered attempts keep the retry going.
it('reports neither accepted nor unresolved for an answered resume whose reply is older than the view', async () => {
  const first = startTabReturn();
  await vi.advanceTimersByTimeAsync(0);
  answer({ session: memberSession('2026-12-04T12:05:00.000Z'), player: crew });
  await first.attempt;
  expect(first.seen).toMatchObject({ accepted: 1, unresolved: 0 });

  const second = startTabReturn();
  await vi.advanceTimersByTimeAsync(0);
  answer({ session: memberSession('2026-12-04T12:01:00.000Z'), player: crew });
  await second.attempt;
  expect(second.seen).toMatchObject({ accepted: 0, unresolved: 0 });
});

// #692 N8 (692-A2): the resume hold's retry time lives in the store, so a view that is not live can show the seconds
// left under the reselect instruction. A refused resume records the hold there, for this session and member, with the
// server's retry time.
it('records a rate-limited resume\'s hold in the store with the server\'s retry time', async () => {
  const { seen } = startTabReturn();
  await vi.advanceTimersByTimeAsync(0);
  const refusedAt = Date.now();
  fail(Object.assign(new Error('private limiter detail'), {
    code: 'functions/resource-exhausted', details: { commandError: 'rate-limited', retryAfterSeconds: 40 },
  }));
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.settled).toBe(true);
  expect(useSessionStore.getState().resumeRateLimitHold)
    .toMatchObject({ sessionId: 's1', uid: 'crew-1', retryAtMs: refusedAt + 40_000 });
});

// #692 N8: the store's hold is the one the session service obeys. A hold the store already holds for this session and
// member keeps every automatic resume back until its retry time, and the next one after it is sent.
it('holds automatic resumes back while the store holds a rate limit for this session and member', async () => {
  forgetConnectRateLimitHoldsForTests();
  useSessionStore.setState({ resumeRateLimitHold: { sessionId: 's1', uid: 'crew-1', retryAtMs: Date.now() + 10_000,
    requestGeneration: 0 } } as never);
  void connectAutomatically();
  await vi.advanceTimersByTimeAsync(0);
  expect(transport.calls.filter(({ callable }) => callable === 'resumeSession')).toHaveLength(0);

  await vi.advanceTimersByTimeAsync(10_000);
  void connectAutomatically();
  await vi.advanceTimersByTimeAsync(0);
  expect(transport.calls.filter(({ callable }) => callable === 'resumeSession')).toHaveLength(1);
});
