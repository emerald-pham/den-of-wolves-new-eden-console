// #671: a Press holder who missed the start is dealt the brief when their Press console claim reaches the
// server. The accepted claim is the client's only sign that a brief may now exist, so it asks the session
// listener to reopen a refused own-brief listen. Heartbeats, other consoles and refused claims do not.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import type * as FirestoreModule from './firestore';

const reopen = vi.hoisted(() => vi.fn());
vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));
vi.mock('./firestore', async (importOriginal) => ({
  ...await importOriginal<typeof FirestoreModule>(),
  reopenRoleBriefAfterPressClaim: reopen,
}));

const { refreshPresence, setSessionCommandTransport } = await import('./sessionService');

let transport: InMemoryCommandTransport;
let restore: () => void = () => undefined;
let refuse = false;

beforeEach(() => {
  reopen.mockClear();
  refuse = false;
  transport = createInMemoryCommandTransport((callable) => {
    if (callable !== 'refreshPresence') throw new Error(`No in-memory reply for ${callable}.`);
    if (refuse) throw Object.assign(new Error('refused'), { code: 'functions/failed-precondition' });
    return { sessionId: 's1' };
  });
  restore = setSessionCommandTransport(transport);
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({ id: 's1', phase: 'active', currentTurn: 1, updatedAt: '2026-12-04T12:00:00.000Z' } as never,
    { uid: 'u1', sessionId: 's1', displayName: 'Press', role: 'player', seatId: null, assignedRoleId: null,
      activeConsoleRoleId: 'press-officer', joinedAt: '2026-12-04T10:00:00.000Z' } as never);
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
});
afterEach(() => restore());

it('asks the listener to reopen a refused brief listen once the server accepts a Press console claim', async () => {
  await refreshPresence('press-officer');
  expect(transport.calls.map(({ callable }) => callable)).toEqual(['refreshPresence']);
  expect(reopen).toHaveBeenCalledTimes(1);
});

it('does not reopen the brief listen for a heartbeat, another console or a refused Press claim', async () => {
  await refreshPresence();
  await refreshPresence('aegis-captain');
  refuse = true;
  await expect(refreshPresence('press-officer')).rejects.toThrow();
  expect(transport.calls).toHaveLength(3);
  expect(reopen).not.toHaveBeenCalled();
});
