import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// #666: a member device reads its session only through the serialized current-member read, polled
// every 5 s. One read that stalls (a phone waking on a dead connection, a flaky mobile network)
// kept every later read from starting until the Functions SDK gave up after 70 s, so the
// facilitator's release of the Cycle 1 briefing hold did not reach that player for over a minute
// while the view still reported a live, server-fresh session.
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
const subscriptions = new Map<string, (snapshot: unknown) => void>();
let stop: (() => void) | undefined;

const HELD_AT = '2026-12-04T12:00:00.000Z';
function cycleOne(held: boolean, updatedAt: string) {
  return {
    name: 'Fleet', joinCode: 'ABCD', ownerUid: 'gm', phase: 'active', currentTurn: 1, turnLimit: 6,
    createdAt: '2026-12-04T11:00:00.000Z', updatedAt,
    turnPhase: { turn: 1, teamPhaseEndsAt: '2026-12-04T12:15:00.000Z', openAirspaceEndsAt: '2026-12-04T12:30:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      ...(held ? { timerPause: { reason: 'turn-interstitial', window: 'restricted', remainingMs: 900_000, pausedAt: HELD_AT } } : {}) },
  };
}
const heldSession = cycleOne(true, HELD_AT);
const releasedSession = cycleOne(false, '2026-12-04T12:01:00.000Z');
const reply = (session: Record<string, unknown>) => ({ data: { type: 'current-member-session', sessionId: 'hold',
  actorUid: 'eo', groupId: 'fleet-1', connectionGeneration: 2, assignedRoleId: 'executive-officer',
  activeConsoleRoleId: 'executive-officer',
  session: { ...session, memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
    shuttleDockings: [], shuttleVisitLog: [] } } });

beforeEach(() => {
  subscriptions.clear();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void) => {
    if (reference?.path) subscriptions.set(reference.path, next);
    return vi.fn();
  }) as never);
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

it('a member whose session read stalls still receives the briefing release within 25 s, and the stalled reply cannot restore the hold', async () => {
  vi.useFakeTimers();
  let server: Record<string, unknown> = heldSession;
  let stallNextRead = false;
  let answerStalledRead: ((value: unknown) => void) | undefined;
  const call = vi.fn(() => {
    if (!stallNextRead) return Promise.resolve(reply(server));
    stallNextRead = false;
    return new Promise((resolve) => { answerStalledRead = resolve; });
  });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  stop = subscribeSessionState('hold', 'eo', { sessionReadAudience: 'member', onSession,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn() });
  subscriptions.get('sessions/hold/players/eo')!({ exists: () => true, metadata: { fromCache: false },
    data: () => ({ connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 2,
      assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
      displayName: 'EO', joinedAt: '2026-12-04T11:00:00.000Z' }),
    get: (key: string) => (key === 'connected' ? true : undefined) });
  await vi.advanceTimersByTimeAsync(0);
  const latest = () => onSession.mock.calls.at(-1)?.[0] as { turnPhase?: { timerPause?: unknown } } | undefined;
  expect(latest()?.turnPhase?.timerPause).toMatchObject({ reason: 'turn-interstitial' });

  // The next poll's request stalls; meanwhile the facilitator releases the hold.
  stallNextRead = true;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(answerStalledRead).toBeDefined();
  server = releasedSession;

  await vi.advanceTimersByTimeAsync(25_000);
  expect(latest()?.turnPhase?.timerPause).toBeUndefined();

  // The stalled request finally answers with the state it read before the release.
  answerStalledRead!(reply(heldSession));
  await vi.advanceTimersByTimeAsync(0);
  expect(latest()?.turnPhase?.timerPause).toBeUndefined();
});
