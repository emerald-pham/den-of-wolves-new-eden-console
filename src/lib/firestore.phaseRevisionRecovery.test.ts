import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// #623 (risk review 5, S13): a clock moved without its turn entity let the
// server write a Coordination entity at a lower phase revision than the Team
// entity every browser had accepted. The lifecycle fence then refused every
// later snapshot for the rest of the cycle, with no error shown. A read that
// the server answered after the accepted snapshot is current by construction,
// so it must be accepted instead of freezing the view.
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), connectFirestoreEmulator: vi.fn(), doc: vi.fn(), getDocFromServer: vi.fn(),
  getFirestore: vi.fn(), onSnapshot: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), query: vi.fn(), where: vi.fn(),
  Timestamp: class { toDate() { return new Date(0); } },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { subscribeSessionState } = await import('./firestore');
const { doc, getDocFromServer, onSnapshot } = await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');
const subscriptions = new Map<string, { next: (snapshot: unknown) => void; error?: (error: unknown) => void }>();
let stop: (() => void) | undefined;

const TEAM_ENDS = '2026-10-04T12:05:00.000Z';
const OPEN_ENDS = '2026-10-04T12:20:00.000Z';
function sessionAt(state: 'restricted' | 'lifted', phaseRevision: number, updatedAt: string) {
  return {
    name: 'Fleet', joinCode: 'ABCD', ownerUid: 'gm', phase: 'active', currentTurn: 2, turnLimit: 6,
    createdAt: '2026-10-04T11:00:00.000Z', updatedAt,
    turnPhase: { turn: 2, teamPhaseEndsAt: TEAM_ENDS, openAirspaceEndsAt: OPEN_ENDS,
      airspace: { state, tickerActive: true, pressAccess: false } },
    turnState: { currentTurn: 2, maxTurn: 6, phase: state === 'lifted' ? 'coordination' : 'team', phaseRevision,
      startedAt: state === 'lifted' ? TEAM_ENDS : '2026-10-04T12:00:00.000Z',
      endsAt: state === 'lifted' ? OPEN_ENDS : TEAM_ENDS },
  };
}
// The accepted Team entity, then the server's lowered Coordination entity.
const team = sessionAt('restricted', 5, '2026-10-04T12:04:00.000Z');
const coordination = sessionAt('lifted', 2, '2026-10-04T12:05:01.000Z');

beforeEach(() => {
  subscriptions.clear();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void, error?: (error: unknown) => void) => {
    if (reference?.path) subscriptions.set(reference.path, { next, ...(error ? { error } : {}) });
    return vi.fn();
  }) as never);
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

function publish(path: string, data: Record<string, unknown>) {
  subscriptions.get(`sessions/fence/${path}`)!.next({ exists: () => true, metadata: { fromCache: false },
    data: () => data, get: (key: string) => data[key] });
}

it('a member recovers when the server lowers the phase revision instead of freezing on Team', async () => {
  const member = (session: Record<string, unknown>) => ({ data: { type: 'current-member-session', sessionId: 'fence',
    actorUid: 'eo', groupId: 'fleet-1', connectionGeneration: 2, assignedRoleId: 'executive-officer',
    activeConsoleRoleId: 'executive-officer',
    session: { ...session, memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] } } });
  let stored: Record<string, unknown> = team;
  const call = vi.fn(async () => member(stored));
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const onError = vi.fn();
  stop = subscribeSessionState('fence', 'eo', { sessionReadAudience: 'member', onSession,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError });
  const actor = { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 2,
    assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    displayName: 'EO', joinedAt: '2026-10-04T12:00:00.000Z' };
  publish('players/eo', actor);
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(1));
  expect(onSession.mock.calls[0]![0]).toMatchObject({ turnState: { phase: 'team', phaseRevision: 5 } });

  // The next current read (the player listener asks for one) carries the lowered entity.
  stored = coordination;
  publish('players/eo', actor);
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.calls[1]![0]).toMatchObject({
    turnPhase: { airspace: { state: 'lifted' } }, turnState: { phase: 'coordination', phaseRevision: 2 },
  });
  expect(onError).not.toHaveBeenCalled();
});

it('a facilitator confirms a refused lower phase revision with a fresh server read and recovers', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue({ exists: () => true, id: 'fence', data: () => coordination } as never);
  const onSession = vi.fn();
  const onError = vi.fn();
  stop = subscribeSessionState('fence', 'gm', { sessionReadAudience: 'gm', onSession,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError } as never);
  subscriptions.get('sessions/fence')!.next({ exists: () => true, id: 'fence', metadata: { fromCache: false },
    data: () => team, get: (key: string) => (team as Record<string, unknown>)[key] });
  expect(onSession).toHaveBeenCalledTimes(1);

  subscriptions.get('sessions/fence')!.next({ exists: () => true, id: 'fence', metadata: { fromCache: false },
    data: () => coordination, get: (key: string) => (coordination as Record<string, unknown>)[key] });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.calls[1]![0]).toMatchObject({ turnState: { phase: 'coordination', phaseRevision: 2 } });
  expect(getDocFromServer).toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});
