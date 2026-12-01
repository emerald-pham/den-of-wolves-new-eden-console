// #461 stories 19-21: queued actions go out in the order they were made. When
// the outbox holds one back until live state returns, a later queued GM-access
// logout must not overtake it. The real session service and store run; only
// the callable transport is fake.
import { beforeEach, expect, it, vi } from 'vitest';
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

const { connectAutomatically } = await import('./sessionService');

const session = { ...scientistSession, id: 'order-1' };
const member = { ...returningScientist, sessionId: 'order-1' };
const at = (minute: number) => `2026-09-12T00:${String(minute).padStart(2, '0')}:00.000Z`;
const resumeAt = (minute: number) => () => ({ session: { ...session, updatedAt: at(minute) }, player: member });

beforeEach(async () => {
  server.calls.length = 0;
  server.handlers = {
    submitCivilUnrestGrievance: (data) => ({ status: 'committed', requestId: data.requestId }),
    logoutGmAccess: () => ({ status: 'logged-out' }),
    resumeSession: resumeAt(30),
  };
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, member);
  state.setConnection('offline');
  // One accepted resume, so a later older reply is not current server state.
  await connectAutomatically();
  server.calls.length = 0;
});

it('sends a queued action held for live state before a GM-access logout queued after it', async () => {
  const store = useSessionStore.getState();
  store.setConnection('offline');
  store.enqueueCommand({
    id: 'grievance-1', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'order-1', requestId: 'req-grievance-1', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date(Date.now() - 1_000).toISOString(), queuedWithServerAuthority: true,
  });
  store.enqueueCommand({
    id: 'logout-1', kind: 'logoutGmAccess', payload: { sessionId: null, instanceId: null },
    createdAt: new Date(Date.now() - 500).toISOString(),
  });
  // The reconnect's resume reply is older than the accepted one, so live
  // state has not returned yet and the grievance is held.
  server.handlers.resumeSession = resumeAt(10);
  await connectAutomatically();

  // A live server snapshot arrives.
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setConnection('live');
  await vi.waitFor(() => expect(useSessionStore.getState().pendingCommands).toEqual([]));

  expect(server.calls.map(({ name }) => name).filter((name) => name !== 'resumeSession'))
    .toEqual(['submitCivilUnrestGrievance', 'logoutGmAccess']);
});
