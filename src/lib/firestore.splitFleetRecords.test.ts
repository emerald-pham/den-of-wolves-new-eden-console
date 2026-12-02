import { expect, it, vi } from 'vitest';
import { recommendedRoleIds } from '@/data/rolePresets';

// While the fleet is split (#649) the rules give a member only the records of
// ships in their own part, so the member listeners ask for exactly those.

type Reference = { path?: string; constraints?: unknown[] };
const listeners = vi.hoisted(() => [] as {
  reference: Reference; next: (snapshot: unknown) => void; error?: (error: unknown) => void;
}[]);
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, path: string) => ({ path })),
  connectFirestoreEmulator: vi.fn(),
  doc: vi.fn((_db: unknown, path: string) => ({ path })),
  getDocFromServer: vi.fn(),
  getFirestore: vi.fn(),
  onSnapshot: vi.fn((reference: Reference, optionsOrNext: unknown, nextOrError: unknown, maybeError: unknown) => {
    const next = (typeof optionsOrNext === 'function' ? optionsOrNext : nextOrError) as (snapshot: unknown) => void;
    const error = (typeof optionsOrNext === 'function' ? nextOrError : maybeError) as ((error: unknown) => void) | undefined;
    listeners.push({ reference, next, ...(error ? { error } : {}) });
    return vi.fn();
  }),
  orderBy: vi.fn((field: string, direction: string) => ({ orderBy: field, direction })),
  limit: vi.fn((count: number) => ({ limit: count })),
  query: vi.fn((source: Reference, ...constraints: unknown[]) => ({ path: source.path, constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ where: field, op, value })),
  Timestamp: class MockTimestamp {},
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { subscribeCivilUnrestPublicShips, subscribeDamageDraws, subscribeSessionState } = await import('./firestore');
const { httpsCallable } = await import('firebase/functions');

const draw = (id: string, createdAt: string) => ({ id, data: () => ({
  type: 'ship-damage', shipId: 'aegis', card: 'A♠', systemId: 'reactor', systemName: 'Reactor', createdAt,
}) });

it('reads one ship damage cards by ship, newest first, without a composite index', () => {
  listeners.length = 0;
  const onDraws = vi.fn();
  subscribeDamageDraws('s1', onDraws, vi.fn(), undefined, 'aegis');

  expect(listeners[0]?.reference).toEqual({ path: 'sessions/s1/damageDraws',
    constraints: [{ where: 'shipId', op: '==', value: 'aegis' }] });
  listeners[0]!.next({ metadata: { fromCache: false }, docs: [
    draw('draw-old', '2026-12-02T10:00:00.000Z'), draw('draw-new', '2026-12-02T11:00:00.000Z'),
  ] });
  expect(onDraws).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: 'draw-new' }), expect.objectContaining({ id: 'draw-old' }),
  ]);
});

it('reads public grievances of a split fleet only from the per-ship copies of the reader part', () => {
  listeners.length = 0;
  const onProjection = vi.fn();
  subscribeCivilUnrestPublicShips('s1', 'unrest-1', ['aegis', 'dione', 'icebreaker'], onProjection);

  expect(listeners.map(listener => listener.reference.path)).toEqual([
    'sessions/s1/civilUnrestPublic/ship-dione', 'sessions/s1/civilUnrestPublic/ship-icebreaker',
  ]);
  listeners[0]!.next({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    type: 'civil-unrest-public-ship', sessionId: 's1', crisisId: 'unrest-1', state: 'debated', revision: 4,
    shipId: 'dione', text: 'Dione speaks.', grievanceRevision: 2,
  }) });
  listeners[1]!.next({ metadata: { fromCache: false }, exists: () => false, data: () => undefined });
  expect(onProjection).toHaveBeenLastCalledWith({ sessionId: 's1', crisisId: 'unrest-1', state: 'debated', revision: 4,
    grievances: [{ shipId: 'dione', text: 'Dione speaks.', revision: 2 }] });
});

it('starts a member seat listener for the reader part once the projection shows a split fleet', async () => {
  listeners.length = 0;
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-seats', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    session: { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 8,
      activeRoleIds: recommendedRoleIds(8), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'dione', 'shepherd'], broadcastAudience: { vesselIds: ['aegis', 'dione'] },
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const onError = vi.fn();
  const stop = subscribeSessionState('split-seats', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());

  const seats = listeners.filter(listener => listener.reference.path === 'sessions/split-seats/seats');
  expect(seats.map(listener => listener.reference)).toEqual([{ path: 'sessions/split-seats/seats',
    constraints: [{ where: 'factionId', op: 'in', value: ['aegis', 'dione'] }] }]);
  expect(onError).not.toHaveBeenCalled();
  stop();
});
