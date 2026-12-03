// #623: a member's join/resume reply carries the time of the server read as
// its `updatedAt` instead of the session root's write time. The shared
// authority orders these replies by it, so a reconnect's later read is
// accepted after an earlier one and the tab returns to live.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'crew-1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { resumeSession, setSessionCommandTransport } = await import('./sessionService');

const memberSession = (readAt: string, cursor: string) => ({
  id: 's1', name: 'Table', joinCode: '', phase: 'active', currentTurn: 2, updatedAt: readAt,
  memberSessionCursor: cursor, memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
  activeVesselIds: ['aegis'], shuttleDockings: [], shuttleVisitLog: [],
});
const crew = { uid: 'crew-1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: null,
  activeConsoleRoleId: null, connectionGeneration: 2, joinedAt: '2026-10-05T10:00:00.000Z' } as const;
const replies: ReturnType<typeof memberSession>[] = [];
let restore: () => void = () => undefined;

beforeEach(() => {
  replies.length = 0;
  restore = setSessionCommandTransport(createInMemoryCommandTransport((callable) => {
    if (callable === 'resumeSession') return { session: replies.shift(), player: crew };
    throw new Error(`No in-memory reply for ${callable}.`);
  }));
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({ id: 's1', phase: 'active', currentTurn: 2, updatedAt: '2026-10-05T12:00:00.000Z' } as never,
    crew as never);
});
afterEach(() => restore());

it('accepts a later member resume after an earlier one, ordered by the time of each read (#623)', async () => {
  replies.push(memberSession('2026-10-05T12:01:00.000Z', 'a'.repeat(64)),
    memberSession('2026-10-05T12:03:00.000Z', 'b'.repeat(64)));
  await resumeSession('s1');
  expect(useSessionStore.getState().session?.memberSessionCursor).toBe('a'.repeat(64));
  await resumeSession('s1');
  expect(useSessionStore.getState().session?.memberSessionCursor).toBe('b'.repeat(64));
  expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('server');
});
