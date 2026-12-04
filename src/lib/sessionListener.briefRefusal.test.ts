import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// #666: every listener the App starts for a player who has no brief yet (a
// lobby joiner, or one awaiting re-role) is refused its own brief. That
// refusal is the expected "not dealt yet", not a lost connection, so the live
// session the player sees must stay live. A refused player document is a lost
// membership and still takes the view offline.
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), connectFirestoreEmulator: vi.fn(), doc: vi.fn(), getDocFromServer: vi.fn(),
  getFirestore: vi.fn(), onSnapshot: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), query: vi.fn(), where: vi.fn(),
  Timestamp: class { toDate() { return new Date(0); } },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));
vi.mock('@/lib/sessionService', () => ({ requireStationReselectionForCurrentSession: vi.fn(() => true) }));

const { subscribeSessionState } = await import('./firestore');
const { createSessionListener, playerAuthorityKey } = await import('./sessionListener');
const { useSessionStore } = await import('@/store/useSessionStore');
const { collection, doc, onSnapshot, query } = await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');
import type { GameSession, Player } from '@/types/game';

const T0 = '2026-12-04T12:00:00.000Z';
const header = { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 1,
  createdAt: T0, updatedAt: T0 } as unknown as GameSession;
const lobbyJoiner: Player = { uid: 'u1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: null,
  assignedRoleId: null, activeConsoleRoleId: null, fleetGroupId: 'fleet-1', joinedAt: T0 } as Player;

const failures = new Map<string, (error: { code: string }) => void>();
const nexts = new Map<string, (snapshot: unknown) => void>();
const opened: string[] = [];
let stop: (() => void) | undefined;
let dispose: (() => void) | undefined;

beforeEach(() => {
  failures.clear(); nexts.clear(); opened.length = 0;
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(collection).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(query).mockImplementation(((source: { path?: string }) => ({ path: source?.path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void, error?: (error: { code: string }) => void) => {
    if (reference?.path) { opened.push(reference.path); nexts.set(reference.path, next); }
    if (reference?.path && error) failures.set(reference.path, error);
    return vi.fn();
  }) as never);
  vi.mocked(httpsCallable).mockReturnValue((() => new Promise(() => undefined)) as never);
  start('member', lobbyJoiner);
});

/** One App session listener into the real store, as the given audience. */
function start(audience: 'member' | 'gm', me: Player) {
  stop?.(); dispose?.();
  useSessionStore.getState().reset();
  useSessionStore.setState({ session: header, me, connection: 'live', sessionSnapshotFreshness: 'server' });
  const listener = createSessionListener({
    sessionId: 's1', playerUid: 'u1', gmInstanceId: undefined, listenerAuthorityKey: playerAuthorityKey(me),
    isCurrent: () => true, pendingStationRelease: { current: null }, currentPath: { current: '/console' },
  });
  dispose = () => listener.dispose();
  stop = subscribeSessionState('s1', 'u1', { sessionReadAudience: audience,
    ...listener.handlers(() => () => undefined) });
}
afterEach(() => {
  stop?.(); dispose?.(); stop = undefined; dispose = undefined;
  useSessionStore.getState().reset();
});

it('keeps a live session live when a player with no brief yet is refused their own brief', () => {
  failures.get('sessions/s1/roleBriefs/u1')!({ code: 'permission-denied' });

  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('keeps a live session live when a player is refused the facilitator\'s setup receipt query', () => {
  // The receipt query lists the session's secrets; the rules refuse that list
  // to anyone who is not a facilitator.
  failures.get('sessions/s1/secrets')!({ code: 'permission-denied' });

  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('still takes the view offline when the player document itself is refused', () => {
  failures.get('sessions/s1/players/u1')!({ code: 'permission-denied' });

  expect(useSessionStore.getState()).toMatchObject({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
});

// #666 review S2: only the explicit expected refusal is quiet. Every other
// listener failure still reaches the store as a lost connection.
const view = () => {
  const { connection, sessionSnapshotFreshness } = useSessionStore.getState();
  return { connection, sessionSnapshotFreshness };
};

it('still takes the view offline when a listener error reaches the session listener', () => {
  failures.get('sessions/s1/roleBriefs/u1')!({ code: 'internal' });

  expect(view()).toEqual({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
});

it('still takes the view offline when the facilitator\'s session document listener fails', () => {
  // This listener hands Firestore's error object straight to the shared error
  // callback; an object is not the expected-refusal marker.
  start('gm', { ...lobbyJoiner, role: 'gm' } as Player);
  failures.get('sessions/s1')!({ code: 'permission-denied' });

  expect(view()).toEqual({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
});

it.each([
  ['setup receipt query', 'sessions/s1/secrets'],
  ['own brief listener', 'sessions/s1/roleBriefs/u1'],
])('still takes the view offline when the %s fails without a refusal', (_listener, path) => {
  failures.get(path)!({ code: 'unavailable' });

  expect(view()).toEqual({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
});

// #666 review S3 (#670 N7): the first refusal used to take the view offline,
// and the App's paced resume then reopened the brief listener. A first
// refusal that arrives after a cast snapshot may predate the cast that dealt
// the brief, so it now listens once more itself, and the view stays live.
it('listens once more for the brief when the first refusal arrives after the player was cast', () => {
  const cast = { ...lobbyJoiner, assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    connected: true };
  const publishCast = () => nexts.get('sessions/s1/players/u1')!({ exists: () => true,
    metadata: { fromCache: false }, data: () => cast, get: (key: string) => (cast as Record<string, unknown>)[key] });
  publishCast();
  // Stand-in for the member read that confirms the cast actor.
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
  failures.get('sessions/s1/roleBriefs/u1')!({ code: 'permission-denied' });

  const briefListens = () => opened.filter(path => path === 'sessions/s1/roleBriefs/u1').length;
  expect(briefListens()).toBe(2);
  expect(view()).toEqual({ connection: 'live', sessionSnapshotFreshness: 'server' });

  // That listen is refused under the cast it started for: no loop.
  failures.get('sessions/s1/roleBriefs/u1')!({ code: 'permission-denied' });
  publishCast();
  expect(briefListens()).toBe(2);
  expect(view()).toEqual({ connection: 'live', sessionSnapshotFreshness: 'server' });
});
