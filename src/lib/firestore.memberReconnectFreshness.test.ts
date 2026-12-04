import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// #666: a resume bumps the player's connectionGeneration and, once its reply
// lands, the App restarts the session listener. Neither changes what the
// member may read, so neither may take a live session offline.
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), connectFirestoreEmulator: vi.fn(), doc: vi.fn(), getDocFromServer: vi.fn(),
  getFirestore: vi.fn(), onSnapshot: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), query: vi.fn(), where: vi.fn(),
  Timestamp: class { toDate() { return new Date(0); } },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { sessionSnapshotAuthorityFor, subscribeSessionState } = await import('./firestore');
const { doc, onSnapshot } = await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');

const listeners = new Map<string, (snapshot: unknown) => void>();
const refusals = new Map<string, (error: { code: string }) => void>();
const listenCounts = new Map<string, number>();
let currentPhase = 'active';
const stops: (() => void)[] = [];
interface Actor { readonly connected: boolean; readonly role: string; readonly fleetGroupId: string;
  readonly connectionGeneration: number; readonly assignedRoleId: string; readonly activeConsoleRoleId: string | null;
  readonly displayName: string; readonly joinedAt: string }
const crew: Actor = { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
  assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
  displayName: 'EO', joinedAt: '2026-12-04T12:00:00.000Z' };

beforeEach(() => {
  listeners.clear(); refusals.clear(); listenCounts.clear(); currentPhase = 'active';
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void, error?: (error: { code: string }) => void) => {
    if (reference?.path) {
      listeners.set(reference.path, next);
      if (error) refusals.set(reference.path, error);
      listenCounts.set(reference.path, (listenCounts.get(reference.path) ?? 0) + 1);
    }
    return vi.fn();
  }) as never);
  // The server echoes the reader's current actor with every member read.
  vi.mocked(httpsCallable).mockReturnValue(vi.fn(async ({ sessionId }: { sessionId: string }) => ({ data: {
    type: 'current-member-session', sessionId, actorUid: 'eo', groupId: currentActor.fleetGroupId,
    connectionGeneration: currentActor.connectionGeneration, assignedRoleId: currentActor.assignedRoleId,
    activeConsoleRoleId: currentActor.activeConsoleRoleId,
    session: { name: 'Held', joinCode: 'ABCD', ownerUid: 'gm', phase: currentPhase, currentTurn: 1,
      createdAt: '2026-12-04T12:00:00.000Z', updatedAt: '2026-12-04T12:01:00.000Z',
      memberSessionScope: { groupId: currentActor.fleetGroupId, vesselIds: ['aegis'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } })) as never);
});
afterEach(() => { stops.splice(0).forEach(stop => stop()); });

let currentActor: Actor = crew;

/** One App session listener for `eo`, sharing the identity's authority as App does. */
function listen(sessionId: string, onRoleBrief?: () => void) {
  const freshness: ('live' | 'offline')[] = [];
  const onSession = vi.fn();
  stops.push(subscribeSessionState(sessionId, 'eo', {
    sessionReadAudience: 'member', sessionSnapshotAuthority: sessionSnapshotAuthorityFor(sessionId, 'eo'),
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    ...(onRoleBrief ? { onRoleBrief } : {}),
    onSessionFreshness: fresh => { freshness.push(fresh ? 'live' : 'offline'); },
  }));
  return { freshness, onSession };
}

function publishActor(sessionId: string, actor: Actor) {
  currentActor = actor;
  listeners.get(`sessions/${sessionId}/players/eo`)!({ exists: () => true, metadata: { fromCache: false },
    data: () => actor, get: (key: string) => actor[key as keyof typeof actor] });
}

it('keeps a live member session live when the same player reconnects with a new connection generation', async () => {
  const listener = listen('reconnect-generation');
  publishActor('reconnect-generation', crew);
  await vi.waitFor(() => expect(listener.freshness.at(-1)).toBe('live'));
  listener.freshness.length = 0;

  publishActor('reconnect-generation', { ...crew, connectionGeneration: 2 });
  await vi.waitFor(() => expect(listener.onSession).toHaveBeenCalledTimes(2));

  expect(listener.freshness).not.toContain('offline');
});

it('keeps a live member session live when the App restarts its listener for the same player after a resume', async () => {
  const before = listen('restart-same-actor');
  publishActor('restart-same-actor', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  const after = listen('restart-same-actor');
  publishActor('restart-same-actor', { ...crew, connectionGeneration: 2 });
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalled());

  expect(after.freshness).not.toContain('offline');
});

it('keeps the session live when the restarted listener\'s first member read lands before its player snapshot', async () => {
  const before = listen('restart-read-first');
  publishActor('restart-read-first', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  // The restarted listener reads the member session at once; in the real
  // shell that read often answers before Firestore delivers the player.
  const after = listen('restart-read-first');
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalled());
  publishActor('restart-read-first', { ...crew, connectionGeneration: 2 });
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalledTimes(2));

  expect(after.freshness).not.toContain('offline');
});

it('still withdraws freshness when the restarted listener reads a player whose station changed', async () => {
  const before = listen('restart-new-station');
  publishActor('restart-new-station', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  const after = listen('restart-new-station');
  publishActor('restart-new-station', { ...crew, connectionGeneration: 2, activeConsoleRoleId: null });
  await vi.waitFor(() => expect(after.freshness.at(-1)).toBe('live'));

  expect(after.freshness[0]).toBe('offline');
});

it('still reopens the Press holder\'s refused brief listen at the game start on a restarted listener that inherited the actor (#671)', async () => {
  const press: Actor = { ...crew, assignedRoleId: null as unknown as string, activeConsoleRoleId: 'press-officer' };
  currentPhase = 'lobby';
  const before = listen('restart-press', vi.fn());
  publishActor('restart-press', press);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  const after = listen('restart-press', vi.fn());
  publishActor('restart-press', { ...press, connectionGeneration: 2 });
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalled());
  refusals.get('sessions/restart-press/roleBriefs/eo')!({ code: 'permission-denied' });
  const listensBeforeStart = listenCounts.get('sessions/restart-press/roleBriefs/eo')!;

  // startGame deals the Press holder's brief; the member read carries the start.
  currentPhase = 'active';
  publishActor('restart-press', { ...press, connectionGeneration: 2 });
  await vi.waitFor(() => expect(listenCounts.get('sessions/restart-press/roleBriefs/eo')).toBe(listensBeforeStart + 1));

  expect(after.freshness).not.toContain('offline');
});
