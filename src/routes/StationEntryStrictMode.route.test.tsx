// #618 item 1 and #615: station entry under React StrictMode, which the dev
// server and every real-browser proof run under (`src/main.tsx`). StrictMode
// mounts each console route, runs its cleanup, then mounts it again. The
// station entry the first mount started must survive that cycle on the ship,
// shuttle and union console routes: the player's station opens with exactly
// one claim, whether live state is already there or returns later, and a
// claim answered stale because a resume landed while it was in flight is
// claimed again (#461 story 14) instead of stalling.
//
// The console routes render in a StrictMode-wrapped router with the real
// session service, store and station-entry code; only the callable boundary
// and Firestore listeners are replaced (src/test/stationLossReconnect.ts).
// Live state is driven through the store, as the App's resume and listeners
// drive it: under StrictMode's double effect run the full App's lazy listener
// import is not reliably mocked in this test environment.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { recommendedRoleIds } from '@/data/rolePresets';
import { acceptCallableSessionAuthority } from '@/lib/sessionSnapshotAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import {
  prepareReturningScientist, returningScientist, scientistSession, STATION_LOSS_NOTICE, stationLossServer,
} from '@/test/stationLossReconnect';
import type { GameSession, Player, Seat } from '@/types/game';
import JointEngineeringConsole from './JointEngineeringConsole';
import SessionMode from './SessionMode';
import ShipConsole from './ShipConsole';
import ShuttleConsole from './ShuttleConsole';

vi.mock('firebase/functions', async () =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.callableBoundary());
vi.mock('@/lib/firebase', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.firebase(await importOriginal()));
vi.mock('@/lib/firestore', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.firestore(await importOriginal()));

const slow = { timeout: 10_000 };

beforeEach(prepareReturningScientist);

interface Station {
  readonly label: string;
  readonly path: string;
  readonly roleId: string;
  readonly session: (id: string) => GameSession;
  readonly member: (sessionId: string) => Player;
}

const QR = 'joint-engineering-quellon-refinery';
const stations: readonly Station[] = [
  {
    label: 'ship console (Shepherd Scientist)',
    path: '/ships/shepherd/roles/shepherd-scientist',
    roleId: 'shepherd-scientist',
    session: (id) => ({ ...scientistSession, id }),
    member: (sessionId) => ({ ...returningScientist, sessionId, activeConsoleRoleId: null }),
  },
  {
    label: 'shuttle console (SNN Press Officer)',
    path: '/shuttles/snn-press-shuttle',
    roleId: 'press-officer',
    session: (id) => ({
      ...scientistSession, id, pressEnabled: true, activeRoleIds: ['shepherd-scientist', 'press-officer'],
    } as GameSession),
    member: (sessionId) => ({
      ...returningScientist, sessionId, displayName: 'Press', seatId: null,
      assignedRoleId: 'press-officer', activeConsoleRoleId: null,
    }),
  },
  {
    label: 'union console (Quellon / Refinery engineer)',
    path: `/union/roles/${QR}`,
    roleId: QR,
    session: (id) => ({ ...scientistSession, id, activeRoleIds: recommendedRoleIds(14) } as GameSession),
    member: (sessionId) => ({
      ...returningScientist, sessionId, displayName: 'Union engineer', seatId: null,
      assignedRoleId: QR, activeConsoleRoleId: null,
    }),
  },
];

/** Presence claims that ask the server for this station. */
const stationClaims = (roleId: string) => stationLossServer.callsTo('refreshPresence')
  .filter(({ data }) => data.activeConsoleRoleId === roleId);

let sessionCount = 0;

/** Seat the member in a fresh session (its own client authority cursor), live or not yet. */
function seat(station: Station, freshness: 'cache' | 'server'): void {
  sessionCount += 1;
  const session = station.session(`strict-${sessionCount}`);
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, station.member(session.id));
  state.setMode('console');
  state.setConnection(freshness === 'server' ? 'live' : 'connecting');
  state.setSessionSnapshotFreshness(freshness);
}

/** Live state returns, as an accepted resume brings it back. */
function liveStateReturns(): void {
  act(() => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });
}

function renderStrict(path: string) {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/console" element={<SessionMode mode="console" />} />
          <Route path="/ships/:shipId/roles/:roleId" element={<ShipConsole />} />
          <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
          <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
}

// A second entry started by the remount would send its claim alongside the
// first, so by the time the first has opened the station both are counted.

it.each(stations)('opens the $label with one claim under StrictMode when live state returns after the route opens',
  async (station) => {
    seat(station, 'cache');
    renderStrict(station.path);
    expect(stationClaims(station.roleId)).toEqual([]);

    liveStateReturns();

    await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(station.roleId), slow);
    expect(stationClaims(station.roleId)).toHaveLength(1);
  }, 30_000);

it.each(stations)('opens the $label with one claim under StrictMode when live state is already there',
  async (station) => {
    seat(station, 'server');
    renderStrict(station.path);

    await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(station.roleId), slow);
    expect(stationClaims(station.roleId)).toHaveLength(1);
  }, 30_000);

// #615: the Quellon run 9 stall. A resume lands while the deliberate
// reselect's seat claim is in flight, so the claim is answered stale. That is
// not a lost station: the entry claims again against the current revision.
it('claims again under StrictMode when a resume lands while a deliberately reselected seat claim is in flight', async () => {
  const user = userEvent.setup();
  const session = { ...scientistSession, id: 'strict-race', setupRevision: 4 } as GameSession;
  const openSeat = {
    id: 'shepherd-scientist', sessionId: session.id, roleId: 'shepherd-scientist', label: 'SHEPHERD // Scientist',
    status: 'open', holderUid: null, factionId: 'shepherd', claimedAt: null,
  } satisfies Seat;
  const state = useSessionStore.getState();
  state.reset();
  // The station was lost while away: membership kept, seat pointer and console cleared.
  state.setIdentity(session, { ...returningScientist, sessionId: session.id, seatId: null, activeConsoleRoleId: null });
  state.setMode('console');
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  state.setSeats([openSeat]);
  state.setCommunicationError({
    kind: 'station-selection-required', code: 'station-selection-required', message: STATION_LOSS_NOTICE,
  });
  stationLossServer.handlers.claimSeat = (data) => {
    if (stationLossServer.callsTo('claimSeat').length === 1) {
      // The resume reply lands while this claim is in flight.
      const newer = { ...session, setupRevision: 5, updatedAt: '2026-09-12T01:00:00.000Z' } as GameSession;
      acceptCallableSessionAuthority(newer, 'u1');
      useSessionStore.getState().setSession(newer);
      return { status: 'stale', requestId: data.requestId, entity: 'seat', seatId: openSeat.id,
        expectedRevision: 4, currentRevision: 5 };
    }
    return { status: 'committed', requestId: data.requestId, setupRevision: 6, seatId: openSeat.id, holderUid: 'u1' };
  };
  renderStrict('/console');

  await user.click(await screen.findByRole('link', { name: /shepherd \/\/ scientist/i }, slow));

  await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe('shepherd-scientist'), slow);
  const claims = stationLossServer.callsTo('claimSeat');
  expect(claims.map(({ data }) => data.expectedSetupRevision)).toEqual([4, 5]);
  expect(new Set(claims.map(({ data }) => data.requestId)).size).toBe(2);
  expect(stationClaims('shepherd-scientist')).toHaveLength(1);
  expect(useSessionStore.getState().communicationError).toBeNull();
}, 30_000);

// Batch-2 client review finding 2: the stale-claim put-back above restores
// the notice the claim replaced only for the same session and member. Here
// the player leaves session A while A's deliberate reselect claim is in
// flight and joins session B; A's claim then comes back stale. A's
// station-loss notice must not be put back inside B, where it would also
// count as a deliberate choice.
it('does not put a stale claim\'s station-loss notice back after the player joined another session', async () => {
  const user = userEvent.setup();
  const sessionA = { ...scientistSession, id: 'strict-left-a', setupRevision: 4 } as GameSession;
  const sessionB = { ...scientistSession, id: 'strict-joined-b', setupRevision: 1,
    updatedAt: '2026-09-12T02:00:00.000Z' } as GameSession;
  const openSeat = {
    id: 'shepherd-scientist', sessionId: sessionA.id, roleId: 'shepherd-scientist', label: 'SHEPHERD // Scientist',
    status: 'open', holderUid: null, factionId: 'shepherd', claimedAt: null,
  } satisfies Seat;
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(sessionA, { ...returningScientist, sessionId: sessionA.id, seatId: null, activeConsoleRoleId: null });
  state.setMode('console');
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  state.setSeats([openSeat]);
  state.setCommunicationError({
    kind: 'station-selection-required', code: 'station-selection-required', message: STATION_LOSS_NOTICE,
  });
  stationLossServer.handlers.claimSeat = (data) => {
    // While A's claim is in flight the player disconnects and joins session B
    // (a fresh join shows no notice and has its own seats).
    const now = useSessionStore.getState();
    now.setCommunicationError(null);
    now.setSeats([]);
    acceptCallableSessionAuthority(sessionB, 'u1');
    now.setIdentity(sessionB, { ...returningScientist, sessionId: sessionB.id, seatId: null,
      assignedRoleId: null, activeConsoleRoleId: null });
    return { status: 'stale', requestId: data.requestId, entity: 'seat', seatId: openSeat.id,
      expectedRevision: 4, currentRevision: 5 };
  };
  renderStrict('/console');

  await user.click(await screen.findByRole('link', { name: /shepherd \/\/ scientist/i }, slow));
  await waitFor(() => expect(useSessionStore.getState().session?.id).toBe(sessionB.id), slow);
  // Let A's station entry finish what it does with the stale reply.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  expect(useSessionStore.getState().communicationError?.kind).not.toBe('station-selection-required');
  expect(stationLossServer.callsTo('claimSeat')).toHaveLength(1);
}, 30_000);

// Batch-2 client review finding 3: leaving a console route cancels only the
// entry that route started. The Press Officer's station opens from two
// routes, /press and /shuttles/snn-press-shuttle; moving from one to the
// other unmounts one console and mounts another in the same commit, and the
// new console's entry for the same role must survive the old one's cancel.
it('keeps the Press station entry a newly mounted console started when the other Press route unmounts in the same commit', async () => {
  const press = stations[1]!;
  seat(press, 'cache');
  let navigateTo: NavigateFunction | undefined;
  function CaptureNavigate() {
    navigateTo = useNavigate();
    return null;
  }
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/press']}>
        <CaptureNavigate />
        <Routes>
          <Route path="/press" element={<SessionMode mode="press" />} />
          <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );

  act(() => { void navigateTo!(press.path); });
  // Let the unmounted console's deferred cancel run before live state returns.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  liveStateReturns();

  await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(press.roleId), slow);
  expect(stationClaims(press.roleId)).toHaveLength(1);
}, 30_000);

// Batch-2 client review finding 4: a real unmount (not the StrictMode cycle)
// ends the station entry the route started through useConsoleStationEntry's
// deferred cancel. A route left while live state is away must not claim the
// station once live state returns.
it.each(stations)('sends no station claim from the $label after it is left while live state is away',
  async (station) => {
    seat(station, 'cache');
    const view = renderStrict(station.path);

    view.unmount();
    // Let the deferred cancel run, then bring live state back.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    liveStateReturns();
    // Give a surviving entry time to send its claim.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(stationClaims(station.roleId)).toEqual([]);
    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeNull();
  }, 30_000);
