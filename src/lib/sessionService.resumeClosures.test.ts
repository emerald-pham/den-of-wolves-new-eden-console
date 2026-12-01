// Review finding 8: a resume reply's ship action closures reach the store
// through the same parser as the session listener, so a reason this client
// does not know (a newer server during a staggered deploy) never reaches a console.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'captain-1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, setSessionCommandTransport } = await import('./sessionService');

const debriefSnapshot = {
  type: 'session-debrief', version: 1, source: 'final-cycle', result: 'completed', cause: 'final-cycle',
  cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
} as const;
const closedSession = { id: 's1', name: 'Table', joinCode: '', phase: 'closed', currentTurn: 6,
  updatedAt: '2099-10-05T12:02:00.000Z', debriefSnapshot,
  shipActionClosures: {
    aegis: { reason: 'reached-new-eden', cycle: 4, via: 'ring' },
    shepherd: { reason: 'boarded-and-scuttled', cycle: 5 },
  } } as const;
const captain = { uid: 'captain-1', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
  activeConsoleRoleId: null, connectionGeneration: 2, joinedAt: '2026-10-05T10:00:00.000Z' } as const;
let restore: () => void = () => undefined;

beforeEach(() => {
  restore = setSessionCommandTransport(createInMemoryCommandTransport((callable) => {
    if (callable === 'resumeSession') return { session: closedSession, player: captain };
    throw new Error(`No in-memory reply for ${callable}.`);
  }));
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({ id: 's1', phase: 'debrief', currentTurn: 6, updatedAt: '2026-10-05T12:00:00.000Z' } as never,
    captain as never);
  state.setConnection('offline');
});
afterEach(() => restore());

it('keeps only the ship action closures this client can read from a resume reply', async () => {
  await connectAutomatically();
  expect(useSessionStore.getState().session?.shipActionClosures).toEqual({
    aegis: { reason: 'reached-new-eden', cycle: 4, via: 'ring' },
  });
});
