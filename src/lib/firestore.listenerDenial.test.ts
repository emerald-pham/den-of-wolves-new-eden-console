import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// #666 BF1 repair: the app's resume retry starts a resume at once on the first answer from the
// server after it could not be reached, and a denied listener is such an answer. Only a real
// denial may say so. A member read that does not answer (the client gives up after 15 s) or a
// listener that fails for another reason is no answer: during a silent outage that would start a
// resume after every unanswered one and undo the back-off.
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), connectFirestoreEmulator: vi.fn(), doc: vi.fn(), getDocFromServer: vi.fn(),
  getFirestore: vi.fn(), onSnapshot: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), query: vi.fn(), where: vi.fn(),
  Timestamp: class { toDate() { return new Date(0); } },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { subscribeSessionState } = await import('./firestore');
const { doc, onSnapshot } = await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');
const failures = new Map<string, (error: { readonly code?: string }) => void>();
const snapshots = new Map<string, (snapshot: unknown) => void>();
let stop: (() => void) | undefined;

beforeEach(() => {
  failures.clear();
  snapshots.clear();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void, error: (failure: { readonly code?: string }) => void) => {
    if (reference?.path) {
      snapshots.set(reference.path, next);
      failures.set(reference.path, error);
    }
    return vi.fn();
  }) as never);
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

function subscribeMember(read: () => Promise<unknown>) {
  vi.mocked(httpsCallable).mockReturnValue(vi.fn(read) as never);
  const onError = vi.fn();
  stop = subscribeSessionState('bf1', 'eo', { sessionReadAudience: 'member', onSession: vi.fn(),
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError });
  snapshots.get('sessions/bf1/players/eo')!({ exists: () => true, metadata: { fromCache: false },
    data: () => ({ connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 2,
      assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
      displayName: 'EO', joinedAt: '2026-12-04T11:00:00.000Z' }),
    get: (key: string) => (key === 'connected' ? true : undefined) });
  return onError;
}

it.each(['permission-denied', 'not-found'])('reports a %s player listener as a denial', async (code) => {
  const onError = subscribeMember(() => new Promise(() => undefined));
  failures.get('sessions/bf1/players/eo')!({ code });
  expect(onError).toHaveBeenCalledWith('denied');
});

it('reports neither a listener that fails for another reason nor a member read that does not answer as a denial', async () => {
  vi.useFakeTimers();
  const onError = subscribeMember(() => new Promise(() => undefined));
  // The first read began before the player snapshot, so the second one is the member's own.
  await vi.advanceTimersByTimeAsync(31_000);
  failures.get('sessions/bf1/players/eo')!({ code: 'unavailable' });

  expect(onError.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(onError).not.toHaveBeenCalledWith('denied');
});
