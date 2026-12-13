// E2.2 (#238): after closure the original member's reload installs the
// server's closed history and never restores a live facilitator claim.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'gm-1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, setSessionCommandTransport } = await import('./sessionService');

const debriefSnapshot = {
  type: 'session-debrief', version: 1, source: 'final-cycle', result: 'completed', cause: 'final-cycle',
  cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
} as const;
const closedSession = { id: 's1', name: 'Table', joinCode: '', phase: 'closed', currentTurn: 6,
  updatedAt: '2099-10-05T12:02:00.000Z', debriefSnapshot } as const;
const gmPlayer = { uid: 'gm-1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
  activeConsoleRoleId: null, connectionGeneration: 2, joinedAt: '2026-10-05T10:00:00.000Z' } as const;
const calls: string[] = [];
let restore: () => void = () => undefined;

beforeEach(() => {
  calls.length = 0;
  restore = setSessionCommandTransport(createInMemoryCommandTransport((callable) => {
    calls.push(callable);
    if (callable === 'resumeSession') return { session: closedSession, player: gmPlayer };
    throw new Error(`No in-memory reply for ${callable}.`);
  }));
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({ id: 's1', phase: 'debrief', currentTurn: 6, updatedAt: '2026-10-05T12:00:00.000Z' } as never,
    gmPlayer as never);
  state.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm-1', name: 'Bridge', deviceLabel: 'Laptop' } as never);
  state.setConnection('offline');
});
afterEach(() => restore());

it('installs the closed history on reload and drops the stale GM claim instead of reclaiming it', async () => {
  await connectAutomatically();
  const state = useSessionStore.getState();
  expect(state.session).toMatchObject({ id: 's1', phase: 'closed', debriefSnapshot });
  expect(state.me).toMatchObject({ uid: 'gm-1', role: 'gm' });
  expect(state.gmInstance).toBeNull();
  expect(calls).toEqual(['resumeSession']);
});

// #692 B7 (0.6.3 review W6): closed history the server already returned owes no resume. A return to the tab or an
// `online` event starts an automatic attempt outside the App's retry tick, which already skips such history; the
// attempt now skips it too, and sends nothing.
it('sends no resume for closed history the server already returned when an automatic attempt starts', async () => {
  const state = useSessionStore.getState();
  state.setIdentity(closedSession as never, gmPlayer as never);
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const outcomes: string[] = [];
  await connectAutomatically({
    onResumeAccepted: () => outcomes.push('accepted'),
    onResumeUnresolved: (reason) => outcomes.push(reason),
  });
  expect({ calls, outcomes, connection: useSessionStore.getState().connection, session: useSessionStore.getState().session?.id })
    .toEqual({ calls: [], outcomes: [], connection: 'live', session: 's1' });
});
