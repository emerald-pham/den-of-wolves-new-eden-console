// #461 stories 1-5: one browser session holds exactly one anonymous identity
// from startup through join and reconnect. The real session service and store
// run; only the Firebase transport (Auth sign-up and the callables) is fake.
// The fake Auth behaves like the Firebase SDK: a sign-in started while no
// user exists signs up a new anonymous account, however many are in flight.
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { returningScientist, scientistSession } from '@/test/stationLossReconnect';

const backend = vi.hoisted(() => ({
  currentUser: null as { uid: string; isAnonymous: true } | null,
  accountsCreated: 0,
  /** Sign-up latency per attempt; the first sign-up answers last. */
  signUpDelayMs: (attempt: number) => (attempt === 1 ? 30 : 5),
  members: new Set<string>(),
}));

vi.mock('firebase/auth', () => ({
  signInAnonymously: vi.fn(async () => {
    if (backend.currentUser) return { user: backend.currentUser };
    const attempt = ++backend.accountsCreated;
    await new Promise((resolve) => setTimeout(resolve, backend.signUpDelayMs(attempt)));
    backend.currentUser = { uid: `anon-${attempt}`, isAnonymous: true };
    return { user: backend.currentUser };
  }),
}));

let clock = Date.parse('2026-09-12T00:10:00.000Z');
const stamped = () => {
  clock += 1_000;
  return { ...scientistSession, updatedAt: new Date(clock).toISOString() };
};

vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn((_functions: unknown, name: string) => async (data: Record<string, unknown>) => {
    const caller = backend.currentUser?.uid;
    if (!caller) throw Object.assign(new Error('unauthenticated'), { code: 'functions/unauthenticated' });
    if (name === 'joinSession') {
      backend.members.add(caller);
      return { data: { session: stamped(), player: { ...returningScientist, uid: caller } } };
    }
    if (name === 'resumeSession') {
      if (data.sessionId !== scientistSession.id || !backend.members.has(caller)) {
        throw Object.assign(new Error('Not a member of this session.'), { code: 'functions/permission-denied' });
      }
      return { data: { session: stamped(), player: { ...returningScientist, uid: caller } } };
    }
    throw new Error(`Unexpected callable ${name}`);
  }),
}));

vi.mock('./firebase', () => ({
  auth: () => ({
    get currentUser() { return backend.currentUser; },
    authStateReady: async () => undefined,
  }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connect, connectAutomatically, joinSession } = await import('./sessionService');

beforeEach(() => {
  backend.currentUser = null;
  backend.accountsCreated = 0;
  backend.members.clear();
  useSessionStore.getState().reset();
});

it('keeps a player who joined while the app was still signing in on startup joined after a reconnect', async () => {
  // App mount starts the connection; the player submits the join code before
  // that first sign-in has answered.
  await Promise.all([connect(), joinSession(scientistSession.joinCode ?? '4821')]);
  expect(useSessionStore.getState().session?.id).toBe(scientistSession.id);

  await connectAutomatically();

  const state = useSessionStore.getState();
  expect(state.session?.id).toBe(scientistSession.id);
  expect(state.me?.uid).toBe(backend.currentUser?.uid);
  expect(backend.accountsCreated).toBe(1);
});

it('resumes a reloaded member under the identity that joined, without creating another account', async () => {
  await joinSession('4821');
  const joinedAs = useSessionStore.getState().me?.uid;

  await Promise.all([connectAutomatically(), connectAutomatically()]);

  expect(useSessionStore.getState().session?.id).toBe(scientistSession.id);
  expect(useSessionStore.getState().me?.uid).toBe(joinedAs);
  expect(backend.accountsCreated).toBe(1);
});
