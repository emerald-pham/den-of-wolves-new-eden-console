// #461 stories 6-13: station entry from a console route (ship, shuttle and
// union consoles) survives a brief loss of
// server-fresh session state instead of giving up silently, takes at most one
// seat, and tells the player when it cannot complete. The real session service
// and store run; only the callable transport is fake. Every console route
// enters through `selectConsoleRole`.
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import CommunicationError from '@/components/CommunicationError';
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

const { selectConsoleRole: enterStation } = await import('./sessionService');

const ROLE = 'shepherd-scientist';
const session = { ...scientistSession, id: 'entry-1', setupRevision: 4 };
const seatless = { ...returningScientist, sessionId: 'entry-1', seatId: null, activeConsoleRoleId: null };
const openSeat = {
  id: ROLE, sessionId: 'entry-1', roleId: ROLE, label: 'SHEPHERD // Scientist',
  status: 'open' as const, holderUid: null, factionId: 'shepherd', claimedAt: null,
};
const STATION_ENTRY_INCOMPLETE =
  'Your station did not open because the live session has not come back. Choose it again from station select, or ask the facilitator.';

const seatClaims = () => server.calls.filter(({ name }) => name === 'claimSeat');
const flicker = (freshness: 'cache' | 'server') => useSessionStore.getState().setSessionSnapshotFreshness(freshness);

beforeEach(() => {
  server.calls.length = 0;
  server.handlers = {
    claimSeat: (data) => ({
      status: 'committed', requestId: data.requestId, setupRevision: 5, seatId: ROLE, holderUid: 'u1',
    }),
    refreshPresence: () => ({ sessionId: 'entry-1' }),
  };
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, seatless);
  state.setSeats([openSeat]);
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
});

afterEach(() => vi.useRealTimers());

it('opens the chosen station once live state returns, when entry starts during a freshness flicker', async () => {
  flicker('cache');
  const entry = enterStation(ROLE);
  await new Promise((resolve) => setTimeout(resolve, 20));
  flicker('server');
  await entry;

  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(ROLE);
  expect(seatClaims()).toHaveLength(1);
  expect(useSessionStore.getState().communicationError).toBeNull();
});

it('finishes opening the station, with one seat claim, when live state flickers after the seat is won', async () => {
  server.handlers.claimSeat = (data) => {
    // A cached listener snapshot lands while the claim reply is in flight.
    flicker('cache');
    setTimeout(() => flicker('server'), 20);
    return { status: 'committed', requestId: data.requestId, setupRevision: 5, seatId: ROLE, holderUid: 'u1' };
  };

  await enterStation(ROLE);

  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(ROLE);
  expect(seatClaims()).toHaveLength(1);
  expect(useSessionStore.getState().communicationError).toBeNull();
});

it('tells the player when live state does not return in time, and sends nothing', async () => {
  vi.useFakeTimers();
  flicker('cache');
  const entry = enterStation(ROLE);
  await vi.advanceTimersByTimeAsync(60_000);
  await entry;

  expect(server.calls).toEqual([]);
  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeNull();
  vi.useRealTimers();
  render(createElement(CommunicationError));
  expect(screen.getByRole('alert')).toHaveTextContent(STATION_ENTRY_INCOMPLETE);
});

// #461 story 14: a claim answered "live session changed" because a newer
// snapshot landed while it was in flight is not a lost station. The entry
// claims again against the current revision (a new request: the stale one
// keeps its own receipt) instead of leaving the player on a console that
// never activates.
it('claims again against the current revision when a newer snapshot lands while the claim is answered stale', async () => {
  const { acceptCallableSessionAuthority } = await import('./sessionSnapshotAuthority');
  let first = true;
  server.handlers.claimSeat = (data) => {
    if (first) {
      first = false;
      const newer = { ...session, setupRevision: 5, updatedAt: '2026-09-12T00:20:00.000Z' };
      acceptCallableSessionAuthority(newer, 'u1');
      useSessionStore.getState().setSession(newer);
      return { status: 'stale', requestId: data.requestId, entity: 'seat', seatId: ROLE, expectedRevision: 4, currentRevision: 5 };
    }
    return { status: 'committed', requestId: data.requestId, setupRevision: 6, seatId: ROLE, holderUid: 'u1' };
  };

  await enterStation(ROLE);

  expect(seatClaims().map(({ data }) => data.expectedSetupRevision)).toEqual([4, 5]);
  expect(new Set(seatClaims().map(({ data }) => data.requestId)).size).toBe(2);
  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(ROLE);
});

// Client review finding 3: an entry belongs to the console route that asked
// for it and to the identity it started under.
it('sends nothing when live state returns after the console route that asked for the station was left', async () => {
  const { cancelStationEntry } = await import('./sessionService');
  flicker('cache');
  const entry = enterStation(ROLE);
  await new Promise((resolve) => setTimeout(resolve, 20));
  cancelStationEntry();
  flicker('server');
  await entry;

  expect(server.calls).toEqual([]);
  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeNull();
});

it('stops retrying when the identity changes after a stale claim', async () => {
  const other = { ...session, id: 'entry-other', setupRevision: 9 };
  server.handlers.claimSeat = (data) => {
    // The member leaves for another session while the claim is answered stale.
    useSessionStore.getState().setIdentity(other, { ...seatless, sessionId: 'entry-other' });
    useSessionStore.getState().setSeats([{ ...openSeat, sessionId: 'entry-other' }]);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    return { status: 'stale', requestId: data.requestId, entity: 'seat', seatId: ROLE, expectedRevision: 4, currentRevision: 5 };
  };

  await enterStation(ROLE);

  expect(seatClaims().map(({ data }) => data.sessionId)).toEqual(['entry-1']);
  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeNull();
});

// Client review finding 5: after its own freshness refusal the entry puts
// back only what that refusal replaced, never a notice someone else raised
// while the claim was in flight.
it('keeps a notice raised elsewhere while the claim was in flight when the entry retries after a freshness refusal', async () => {
  const expired = { code: 'Wolf Intercepted Request Timeout', message: 'Your queued census note expired before the connection returned and was not sent.' };
  server.handlers.claimSeat = (data) => {
    useSessionStore.getState().setCommunicationError(expired);
    flicker('cache');
    setTimeout(() => flicker('server'), 20);
    return { status: 'committed', requestId: data.requestId, setupRevision: 5, seatId: ROLE, holderUid: 'u1' };
  };

  await enterStation(ROLE);

  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(ROLE);
  expect(useSessionStore.getState().communicationError).toMatchObject(expired);
});
