// #530 (0.5.99 PC10.3 station loss T2.1, run 1): the backend returned while the member's resume
// was held, and the presence heartbeat answered first that their station was lost (the server
// cleared their seat, which a rival had claimed). The view was still waiting on that resume, so
// the heartbeat's answer was dropped; the resume then answered with no station and no flag, as the
// heartbeat had already cleared it, and the member stayed on a read-only console with no notice.
// The real session service and store run; only the callable transport is fake.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { returningScientist, scientistSession, STATION_LOSS_NOTICE } from '@/test/stationLossReconnect';

const server = vi.hoisted(() => ({
  calls: [] as { name: string; data: Record<string, unknown> }[],
  handlers: {} as Record<string, (data: Record<string, unknown>) => unknown>,
}));

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn((_functions: unknown, name: string) => async (data: Record<string, unknown>) => {
    server.calls.push({ name, data });
    const handler = server.handlers[name];
    if (!handler) throw new Error(`Unexpected callable ${name}`);
    return { data: await handler(data) };
  }),
}));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, refreshPresence } = await import('./sessionService');

const unavailable = () => {
  throw Object.assign(new Error('backend unreachable'), { code: 'functions/unavailable' });
};

/** Each case has its own session id: the client's authority cursor is module state keyed by session and member. */
function returningMember(sessionId: string) {
  const session = { ...scientistSession, id: sessionId };
  const member = { ...returningScientist, sessionId };
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, member);
  state.setConnection('offline');
  return { session, member };
}

/** A resume that leaves now and is held in the network until `answer` is called. */
async function holdResume() {
  let answer!: (reply: unknown) => void;
  server.handlers.resumeSession = () => new Promise((resolve) => { answer = resolve; });
  const reconnect = connectAutomatically();
  await vi.waitFor(() => expect(server.calls.at(-1)?.name).toBe('resumeSession'));
  return { reconnect, answer: (reply: unknown) => answer(reply) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-09-12T01:00:00.000Z'));
  server.calls.length = 0;
  server.handlers = { refreshPresence: unavailable, resumeSession: unavailable };
});

afterEach(() => vi.useRealTimers());

it('sends the member to station select when the heartbeat answers the station lost while the resume is held', async () => {
  const { session, member } = returningMember('heartbeat-loss-1');
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  vi.advanceTimersByTime(1_000);
  const resume = await holdResume();

  // The backend is back: the heartbeat reaches it first and the server clears the lost seat.
  vi.advanceTimersByTime(4_000);
  server.handlers.refreshPresence = () => ({ sessionId: session.id, stationSelectionRequired: true });
  await refreshPresence(undefined, { resumeOutstanding: true });

  // The held resume then answers: membership kept, no station, and no flag (the seat was already cleared).
  vi.advanceTimersByTime(300);
  resume.answer({ session: { ...session, updatedAt: new Date().toISOString() },
    player: { ...member, seatId: null, activeConsoleRoleId: null } });
  await resume.reconnect;

  expect(useSessionStore.getState()).toMatchObject({
    session: { id: session.id },
    me: { uid: 'u1', sessionId: session.id, activeConsoleRoleId: null },
    communicationError: { kind: 'station-selection-required', message: STATION_LOSS_NOTICE },
  });
});

it('still ignores a heartbeat answer sent before a newer resume reply was accepted', async () => {
  const { session, member } = returningMember('heartbeat-loss-2');
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  // The heartbeat leaves first and is held; the resume then answers that the member keeps the station.
  vi.advanceTimersByTime(1_000);
  let answerHeartbeat!: (reply: unknown) => void;
  server.handlers.refreshPresence = () => new Promise((resolve) => { answerHeartbeat = resolve; });
  const heartbeat = refreshPresence(undefined, { resumeOutstanding: true });
  await vi.waitFor(() => expect(server.calls.at(-1)?.name).toBe('refreshPresence'));
  vi.advanceTimersByTime(300);
  server.handlers.resumeSession = () => ({ session: { ...session, updatedAt: new Date().toISOString() }, player: member });
  await connectAutomatically();

  // The older heartbeat's answer cannot patch over the newer accepted snapshot.
  answerHeartbeat({ sessionId: session.id, stationSelectionRequired: true });
  await heartbeat;

  expect(useSessionStore.getState()).toMatchObject({
    me: { activeConsoleRoleId: 'shepherd-scientist' },
    communicationError: null,
  });
});

// #530 round 2 (risk review N1): each condition of the relaxed gate, and its scope, is load-bearing.
/** A periodic heartbeat that leaves now and is held until `answer` is called. */
async function holdHeartbeat(options: { resumeOutstanding?: boolean } = { resumeOutstanding: true }) {
  let answer!: (reply: unknown) => void;
  server.handlers.refreshPresence = () => new Promise((resolve) => { answer = resolve; });
  const sent = refreshPresence(undefined, options);
  await vi.waitFor(() => expect(server.calls.at(-1)?.name).toBe('refreshPresence'));
  return { sent, answer: (reply: unknown) => answer(reply) };
}

it('ignores a held heartbeat answer once the same session shows another member', async () => {
  const { session, member } = returningMember('heartbeat-loss-member');
  const heartbeat = await holdHeartbeat();
  useSessionStore.getState().setIdentity(session, { ...member, uid: 'u2' });
  useSessionStore.getState().setConnection('offline');

  heartbeat.answer({ sessionId: session.id, stationSelectionRequired: true });
  await heartbeat.sent;

  expect(useSessionStore.getState()).toMatchObject({
    me: { uid: 'u2', activeConsoleRoleId: 'shepherd-scientist' },
    communicationError: null,
  });
});

it('ignores a held heartbeat answer that lands while the browser reports offline', async () => {
  const { session } = returningMember('heartbeat-loss-online');
  const heartbeat = await holdHeartbeat();
  const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    heartbeat.answer({ sessionId: session.id, stationSelectionRequired: true });
    await heartbeat.sent;
  } finally {
    onLine.mockRestore();
  }

  expect(useSessionStore.getState()).toMatchObject({
    me: { activeConsoleRoleId: 'shepherd-scientist' },
    communicationError: null,
  });
});

it('ignores a held heartbeat answer once another session is shown for the same member', async () => {
  const { session, member } = returningMember('heartbeat-loss-session-a');
  const heartbeat = await holdHeartbeat();
  const other = { ...session, id: 'heartbeat-loss-session-b' };
  useSessionStore.getState().setIdentity(other, { ...member, sessionId: other.id });
  useSessionStore.getState().setConnection('offline');

  heartbeat.answer({ sessionId: session.id, stationSelectionRequired: true });
  await heartbeat.sent;

  expect(useSessionStore.getState()).toMatchObject({
    session: { id: 'heartbeat-loss-session-b' },
    me: { sessionId: 'heartbeat-loss-session-b', activeConsoleRoleId: 'shepherd-scientist' },
    communicationError: null,
  });
});

it('keeps the strict gate for a heartbeat sent from a live, server-fresh view that loses freshness in flight', async () => {
  const { session } = returningMember('heartbeat-loss-strict');
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const heartbeat = await holdHeartbeat({});
  useSessionStore.getState().setSessionSnapshotFreshness('cache');

  heartbeat.answer({ sessionId: session.id, stationSelectionRequired: true });
  await heartbeat.sent;

  expect(useSessionStore.getState()).toMatchObject({
    me: { activeConsoleRoleId: 'shepherd-scientist' },
    communicationError: null,
  });
});
