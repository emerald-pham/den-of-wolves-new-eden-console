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
let stop: (() => void) | undefined;
let dispose: (() => void) | undefined;

beforeEach(() => {
  failures.clear();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(collection).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(query).mockImplementation(((source: { path?: string }) => ({ path: source?.path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    _next: unknown, error?: (error: { code: string }) => void) => {
    if (reference?.path && error) failures.set(reference.path, error);
    return vi.fn();
  }) as never);
  vi.mocked(httpsCallable).mockReturnValue((() => new Promise(() => undefined)) as never);
  useSessionStore.getState().reset();
  useSessionStore.setState({ session: header, me: lobbyJoiner, connection: 'live', sessionSnapshotFreshness: 'server' });
  const listener = createSessionListener({
    sessionId: 's1', playerUid: 'u1', gmInstanceId: undefined, listenerAuthorityKey: playerAuthorityKey(lobbyJoiner),
    isCurrent: () => true, pendingStationRelease: { current: null }, currentPath: { current: '/console' },
  });
  dispose = () => listener.dispose();
  stop = subscribeSessionState('s1', 'u1', { sessionReadAudience: 'member',
    ...listener.handlers(() => () => undefined) });
});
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
