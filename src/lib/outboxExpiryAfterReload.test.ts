// #461 story 18, station-loss proof Wing Commander case after a reload: the
// release was queued in the previous page, the page reloaded while the
// backend was away, and the first thing that hears from the server again is
// the session listener. A freshly loaded page has heard nothing from the
// server yet, so that first answer is when the connection returned, and the
// queued action's age is measured to it. The real session service and store
// run; only the callable transport is fake.
import { afterEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { returningScientist, scientistSession } from '@/test/stationLossReconnect';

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

afterEach(() => vi.useRealTimers());

it('measures a persisted queued action to the first server answer after the page loaded', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-09-12T01:00:00.000Z'));
  const session = { ...scientistSession, id: 'reload-1' };
  const member = { ...returningScientist, sessionId: 'reload-1' };
  // The reloaded page renders the persisted session and outbox, still offline.
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, member);
  state.setConnection('offline');
  state.enqueueCommand({
    id: 'grievance-reload', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'reload-1', requestId: 'req-grievance-reload', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date(Date.now() - 3_000).toISOString(), queuedWithServerAuthority: true,
  });
  const { connectAutomatically, refreshPresence } = await import('./sessionService');
  server.handlers = {
    submitCivilUnrestGrievance: (data) => ({ status: 'committed', requestId: data.requestId }),
    refreshPresence: () => ({ sessionId: 'reload-1' }),
  };

  // The backend returns: the listener hears from the server first.
  vi.advanceTimersByTime(200);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  // The heartbeat answers 10 s later; the held resume answers 13 s after the return.
  vi.advanceTimersByTime(9_800);
  await refreshPresence(undefined, { resumeOutstanding: true });
  vi.advanceTimersByTime(3_000);
  server.handlers.resumeSession = () => ({ session: { ...session, updatedAt: new Date().toISOString() }, player: member });
  await connectAutomatically();

  expect(server.calls.filter(({ name }) => name === 'submitCivilUnrestGrievance').map(({ data }) => data.requestId))
    .toEqual(['req-grievance-reload']);
});
