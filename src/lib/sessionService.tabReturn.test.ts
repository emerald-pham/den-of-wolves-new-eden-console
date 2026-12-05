// #666 tab return: coming back to the tab on a live session runs a full resume, which marks the view
// connecting from cache until its reply, because after backgrounding the live state is unverified. The
// store must still say that this is the resume of a view that was live, so the console can keep that
// view on screen, held and marked as reconnecting, instead of tearing it down as if it were offline.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selectResumingLiveView, useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'crew-1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, setSessionCommandTransport } = await import('./sessionService');

const memberSession = (readAt: string) => ({
  id: 's1', name: 'Table', joinCode: '', phase: 'active', currentTurn: 2, updatedAt: readAt,
  memberSessionCursor: 'a'.repeat(64), memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
  activeVesselIds: ['aegis'], shuttleDockings: [], shuttleVisitLog: [],
});
const crew = { uid: 'crew-1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: null,
  activeConsoleRoleId: null, fleetGroupId: 'fleet-1', connectionGeneration: 2, joinedAt: '2026-12-04T10:00:00.000Z' } as const;
let answer: (reply: unknown) => void = () => undefined;
let fail: (error: unknown) => void = () => undefined;
let restore: () => void = () => undefined;

beforeEach(() => {
  restore = setSessionCommandTransport(createInMemoryCommandTransport((callable) => {
    if (callable !== 'resumeSession') throw new Error(`No in-memory reply for ${callable}.`);
    return new Promise((resolve, reject) => { answer = resolve; fail = reject; });
  }));
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({ id: 's1', phase: 'active', currentTurn: 2, updatedAt: '2026-12-04T12:00:00.000Z' } as never,
    crew as never);
});
afterEach(() => restore());

function liveView() {
  const state = useSessionStore.getState();
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

it('a tab return on a live view is reported as a resume of that view, still unverified, until its reply lands', async () => {
  liveView();
  const attempt = connectAutomatically();
  await vi.waitFor(() => expect(useSessionStore.getState().connection).toBe('connecting'));

  const during = useSessionStore.getState();
  expect(during.sessionSnapshotFreshness).toBe('cache');
  expect(selectResumingLiveView(during)).toBe(true);

  answer({ session: memberSession('2026-12-04T12:01:00.000Z'), player: crew });
  await attempt;
  const after = useSessionStore.getState();
  expect(after.connection).toBe('live');
  expect(after.sessionSnapshotFreshness).toBe('server');
  expect(selectResumingLiveView(after)).toBe(false);
});

it('a reconnect from an offline view is not a resume of a live view', async () => {
  useSessionStore.getState().setConnection('offline');
  const attempt = connectAutomatically();
  await vi.waitFor(() => expect(useSessionStore.getState().connection).toBe('connecting'));

  expect(selectResumingLiveView(useSessionStore.getState())).toBe(false);
  answer({ session: memberSession('2026-12-04T12:01:00.000Z'), player: crew });
  await attempt;
});

it('a resume of a live view that fails leaves the view offline, no longer resuming', async () => {
  liveView();
  const attempt = connectAutomatically();
  await vi.waitFor(() => expect(selectResumingLiveView(useSessionStore.getState())).toBe(true));

  fail(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }));
  await attempt;
  const after = useSessionStore.getState();
  expect(after.connection).toBe('offline');
  expect(selectResumingLiveView(after)).toBe(false);

  // The next attempt starts from that offline view, so it is not a resume of a live view either.
  const retry = connectAutomatically();
  await vi.waitFor(() => expect(useSessionStore.getState().connection).toBe('connecting'));
  expect(selectResumingLiveView(useSessionStore.getState())).toBe(false);
  answer({ session: memberSession('2026-12-04T12:02:00.000Z'), player: crew });
  await retry;
});
