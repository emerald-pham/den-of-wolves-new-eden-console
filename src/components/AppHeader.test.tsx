import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import { APP_VERSION } from '@/version';
import { CHANGELOG } from '@/changelog';
import { acknowledgeSessionWaiver } from '@/lib/sessionWaiver';
import { markServiceWorkerUpdateAvailable } from '@/pwa';
import type { GameSession, Player } from '@/types/game';
import AppHeader from './AppHeader';

vi.mock('@/lib/sessionService', () => ({
  releaseConsoleRole: vi.fn(),
  releaseGmInstance: vi.fn(),
  disconnectFromSession: vi.fn(),
  loginGmAccess: vi.fn(),
  logoutGmAccess: vi.fn(),
  startSinglePlayerDemo: vi.fn(),
}));
vi.mock('@/lib/firestore', () => ({
  subscribeConnectedPlayers: vi.fn(),
}));
const {
  disconnectFromSession,
  loginGmAccess,
  logoutGmAccess,
  releaseConsoleRole,
  releaseGmInstance,
  startSinglePlayerDemo,
} =
  await import('@/lib/sessionService');
const { subscribeConnectedPlayers } = await import('@/lib/firestore');

const connectedPlayer = (uid: string): Player => ({
  uid,
  sessionId: 's1',
  displayName: `Player ${uid}`,
  role: 'player',
  seatId: null,
  activeConsoleRoleId: null,
  joinedAt: '2026-01-01T00:00:00.000Z',
});

/**
 * The progress the current release entry records. The changelog-totals check ties it to the catalog, so these
 * tests follow each release instead of pinning one release's counts.
 */
function currentReleaseProgress() {
  const progress = CHANGELOG[0]?.implementationProgress;
  if (!progress) throw new Error('Expected the current release entry to record its progress.');
  return progress;
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setSession({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby', ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  });
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([connectedPlayer('u1'), connectedPlayer('u2')]);
    return vi.fn();
  });
  vi.mocked(disconnectFromSession).mockResolvedValue('applied');
  vi.mocked(loginGmAccess).mockResolvedValue('applied');
  vi.mocked(logoutGmAccess).mockResolvedValue('applied');
  vi.mocked(startSinglePlayerDemo).mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      currentProgress: CHANGELOG[0]?.implementationProgress,
      entries: CHANGELOG.map(({ version, changes }) => ({ version, changes: [...changes] })),
    }),
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows the current session personnel count in the top-right header', async () => {
  let publish: ((players: readonly Player[]) => void) | undefined;
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    publish = onPlayers;
    onPlayers([connectedPlayer('u1'), connectedPlayer('u2'), connectedPlayer('u3')]);
    return vi.fn();
  });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  expect(await screen.findByText('3 connected to CIC')).toBeVisible();
  act(() => publish?.([
    connectedPlayer('u1'), connectedPlayer('u2'), connectedPlayer('u3'), connectedPlayer('u4'),
  ]));
  expect(screen.getByText('4 connected to CIC')).toBeVisible();
});

it('reopens the personnel count after an expired member’s listener is denied and shows the current count after the next accepted resume', async () => {
  useSessionStore.getState().setMe({ ...connectedPlayer('u1'), fleetGroupId: 'fleet-1', connectionGeneration: 2 });
  // A fake listener: a denied read clears its roster and ends; it delivers nothing more.
  const listeners: Array<{ onPlayers: (players: readonly Player[]) => void; ended: boolean }> = [];
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    const listener = { onPlayers, ended: false };
    listeners.push(listener);
    return () => { listener.ended = true; };
  });
  const open = () => listeners.filter((listener) => !listener.ended);
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
  act(() => open().forEach((listener) => listener.onPlayers([connectedPlayer('u1'), connectedPlayer('u2'), connectedPlayer('u3')])));
  expect(await screen.findByText('3 connected to CIC')).toBeVisible();

  // While every member is away the server expires this member and the rules deny the roster listener.
  act(() => open().forEach((listener) => { listener.ended = true; listener.onPlayers([]); }));
  // The accepted resume issues a new connection generation.
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, connectionGeneration: 3 }));
  await act(async () => { await Promise.resolve(); });
  act(() => open().forEach((listener) => listener.onPlayers([
    connectedPlayer('u1'), connectedPlayer('u2'), connectedPlayer('u3'), connectedPlayer('u4'),
  ])));

  expect(await screen.findByText('4 connected to CIC')).toBeVisible();
});

it('keeps the detailed status instrument out of player app chrome', async () => {
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    currentTurn: 0,
  });
  render(
    <MemoryRouter initialEntries={['/shuttles/starlight']}>
      <AppHeader />
    </MemoryRouter>,
  );
  await screen.findByText('2 connected to CIC');

  const header = screen.getByRole('banner');
  expect(within(header).queryByRole('region', { name: 'Primary game status' })).not.toBeInTheDocument();
});

it('shows the detailed status instrument only in authenticated GM app chrome', async () => {
  useSessionStore.getState().setMe({ ...connectedPlayer('u1'), role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'gm-instance', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><AppHeader /></MemoryRouter>);
  await screen.findByText('2 connected to CIC');
  const status = within(screen.getByRole('banner')).getByRole('region', { name: 'Primary game status' });
  expect(status).toBeVisible();
  expect(within(status).getByText('SHUTTLE // I.C.S.S. Starlight')).toBeVisible();
});

it('explains awaiting CIC authentication before the GM starts Cycle 1', async () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, currentTurn: 0 });
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await screen.findByText('2 connected to CIC');

  const indicator = screen.getByRole('status', {
    name: 'Fleet link connected // awaiting CIC authentication',
  });
  expect(indicator).toHaveTextContent('CONNECTED // AWAITING CIC AUTHENTICATION');
  expect(indicator).toHaveAttribute('data-status', 'awaiting-cic');
  expect(indicator).toHaveAttribute(
    'title',
    'Fleet link connected // awaiting CIC authentication',
  );

  await userEvent.setup().click(screen.getByRole('button', { name: /^Settings$/ }));
  const settings = screen.getByRole('dialog', { name: 'Session settings' });
  expect(within(settings).getByText('Awaiting CIC authentication means waiting for the facilitator to start the game.')).toBeVisible();

  act(() => useSessionStore.getState().setSession({ ...session, currentTurn: 1 }));
  expect(indicator).toHaveTextContent('In session');
  expect(indicator).toHaveAttribute('data-status', 'green');
  expect(indicator).toHaveAttribute('title', 'Fleet link connected // session active');
  expect(within(settings).queryByText('Awaiting CIC authentication means waiting for the facilitator to start the game.')).not.toBeInTheDocument();
});

it('defaults to a connected light for five seconds before revealing offline reality', async () => {
  vi.useFakeTimers();

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'yellow');
  expect(indicator).toHaveTextContent('CONNECTED');

  act(() => vi.advanceTimersByTime(4_999));
  expect(indicator).toHaveAttribute('data-status', 'yellow');

  act(() => vi.advanceTimersByTime(1));
  expect(indicator).toHaveAttribute('data-status', 'red');
  expect(indicator).toHaveTextContent('Offline');
});

it('keeps pre-session live and explicit offline states truthful in the composed header', () => {
  vi.useFakeTimers();
  useSessionStore.getState().reset();
  useSessionStore.getState().setConnection('live');
  const { unmount } = render(<MemoryRouter><AppHeader /></MemoryRouter>);

  let indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'yellow');
  expect(indicator).toHaveTextContent('CONNECTED');
  expect(indicator).toHaveAttribute('title', 'Fleet link connected // no active session');

  unmount();
  useSessionStore.getState().reset();
  useSessionStore.getState().setConnection('offline');
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'red');
  expect(indicator).toHaveTextContent('Offline');
  expect(indicator).toHaveAttribute('title', 'Fleet link offline');
});

it('keeps Turn 0 offline truthfully red after the reconnect grace expires', async () => {
  vi.useFakeTimers();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, currentTurn: 0 });
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_000));
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_000));
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_001));
  fireEvent.pointerDown(document.body);
  act(() => useSessionStore.getState().setConnection('offline'));
  act(() => vi.advanceTimersByTime(30_001));

  const indicator = screen.getByText('Offline').closest<HTMLElement>('.indicator');
  if (!indicator) throw new Error('Expected the connection indicator.');
  expect(indicator).toHaveAttribute('data-status', 'red');
  expect(indicator).toHaveTextContent('Offline');
  expect(indicator).toHaveAttribute('title', 'Fleet link offline');
  expect(indicator).not.toHaveAccessibleName(/connected/i);
});

it('does not replace an already connected status with the startup default', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(5_000));
  expect(indicator).toHaveAttribute('data-status', 'green');
});

it('keeps a cached session light green when a refreshed browser has not been active', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'green');

  act(() => vi.advanceTimersByTime(29_999));
  expect(indicator).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(1));
  expect(indicator).toHaveAttribute('data-status', 'green');
});

it('shows a cache-derived snapshot as Offline without changing ordinary reconnect grace', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setSessionSnapshotFreshness('cache');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'red');
  expect(indicator).toHaveTextContent('Offline');

  act(() => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });
  expect(indicator).toHaveAttribute('data-status', 'green');
});

// #666: a return to the tab resumes a live view. It is unverified until the reply lands, but it was live
// a moment ago: the header says it is reconnecting, not Offline, and adds no stale-view row that would push
// the console down for the round trip. If the resume fails, the header says Offline as before.
it('shows a return to the tab on a live session as reconnecting rather than Offline, until the resume settles', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveTextContent('In session');

  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
  expect(indicator).toHaveAttribute('data-status', 'reconnecting');
  expect(indicator).toHaveTextContent(/^reconnecting$/i);
  expect(indicator).not.toHaveTextContent('Offline');
  expect(screen.queryByRole('status', { name: 'Stale session snapshot' })).toBeNull();

  act(() => useSessionStore.getState().setConnection('offline'));
  expect(indicator).toHaveAttribute('data-status', 'red');
  expect(indicator).toHaveTextContent('Offline');
  expect(screen.getByRole('status', { name: 'Stale session snapshot' })).toHaveTextContent('Saved view // offline');
});

it('marks a persisted snapshot stale without changing the connection grace light', async () => {
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.setState({
    connection: 'live',
    sessionSnapshotFreshness: 'cache',
    persistedSessionSnapshot: true,
  });

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await screen.findByText('2 connected to CIC');

  const indicator = screen.getByRole('status', {
    name: /^(fleet link|reconnecting)/i,
  });
  expect(indicator).toHaveAttribute('data-status', 'green');
  expect(screen.getByRole('status', { name: 'Stale session snapshot' }))
    .toHaveTextContent('Saved view // reconnecting');

  act(() => useSessionStore.getState().setConnection('offline'));
  expect(screen.getByRole('status', { name: 'Stale session snapshot' }))
    .toHaveTextContent('Saved view // offline');

  act(() => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });
  expect(screen.queryByRole('status', { name: 'Stale session snapshot' })).not.toBeInTheDocument();
  expect(indicator).toHaveAttribute('data-status', 'green');
});

it('does not let a page return after an outage make disconnected eligible', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  act(() => useSessionStore.getState().setConnection('offline'));
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(30_001));
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');

  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(30_001));
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');
  Reflect.deleteProperty(document, 'visibilityState');
});

it('holds the last session light during a passive connection loss', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  act(() => useSessionStore.getState().setConnection('offline'));

  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(30_001));
  expect(indicator).toHaveAttribute('data-status', 'green');
});

it('waits thirty seconds after sustained pre-outage interaction before showing disconnected', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_000));
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_000));
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_001));
  fireEvent.pointerDown(document.body);

  act(() => useSessionStore.getState().setConnection('offline'));
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');

  act(() => vi.advanceTimersByTime(29_999));
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(1));

  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'red');
});

it('does not show disconnected when sustained activity ended before the outage', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(10_000));
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(30_001));
  act(() => useSessionStore.getState().setConnection('offline'));

  const indicator = screen.getByRole('status', { name: /^(fleet link|reconnecting)/i });
  expect(indicator).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(30_001));
  expect(indicator).toHaveAttribute('data-status', 'green');
});

it('does not show disconnected when interaction begins after the outage', async () => {
  vi.useFakeTimers();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setConnection('live');

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  act(() => useSessionStore.getState().setConnection('offline'));
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');
  act(() => vi.advanceTimersByTime(30_001));
  fireEvent.pointerDown(document.body);
  expect(screen.getByRole('status', { name: /^(fleet link|reconnecting)/i })).toHaveAttribute('data-status', 'green');
});

it('keeps fleet broadcasts in the same measured header row as the session code', async () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  useSessionStore.getState().setSession({
    ...session,
    fleetRedAlert: { active: true, revision: 1 },
  });

  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  const header = screen.getByRole('banner');
  expect(header).toContainElement(screen.getByLabelText('Session code 4821'));
  expect(header).toContainElement(screen.getByRole('status', { name: /icsn admiral \/\/ red alert/i }));
  expect(await screen.findByText('2 connected to CIC')).toBeVisible();
});

it('keeps the header clear before the Press Officer releases a dispatch', async () => {
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  const header = screen.getByRole('banner');
  expect(within(header).queryByLabelText('Fleet broadcasts')).not.toBeInTheDocument();
  expect(await screen.findByText('2 connected to CIC')).toBeVisible();
});

it('keeps the settings gear available on the launcher without session-only readouts', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().reset();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.getByRole('dialog', { name: /session settings/i })).toBeInTheDocument();
  expect(screen.getByText(`Build ${APP_VERSION}`)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /gm access/i })).toBeVisible();
  expect(screen.queryByText(/disconnect this device from session/i)).not.toBeInTheDocument();
});

it('shows the player command rank in the top-right header', async () => {
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([connectedPlayer('u1')]);
    return vi.fn();
  });
  useSessionStore.getState().setMe({
    ...connectedPlayer('u1'),
    activeConsoleRoleId: 'admiral',
  });

  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  expect(screen.getByText('Rank: Admiral')).toBeVisible();
  expect(await screen.findByText('1 connected to CIC')).toBeVisible();
});

it('shows GM followed by the secondary role when both are active', async () => {
  useSessionStore.getState().setGmInstance({
    id: 'local-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setMe({
    ...connectedPlayer('u1'),
    activeConsoleRoleId: 'admiral',
  });

  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  expect(screen.getByText('Rank: GM / Admiral')).toBeVisible();
  expect(await screen.findByText('2 connected to CIC')).toBeVisible();
});

it('shows the last-player warning inside settings', async () => {
  const user = userEvent.setup();
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([connectedPlayer('u1')]);
    return vi.fn();
  });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.getAllByLabelText('Session code 4821')).toHaveLength(2);
  expect(screen.getAllByText('1 connected to CIC')).toHaveLength(2);
  expect(await screen.findByText(/you.re the last player to leave the server/i))
    .toHaveTextContent('After seven days of inactivity, this session will be deleted.');
  expect(screen.getByText(`Build ${APP_VERSION}`)).toBeInTheDocument();
});

it('offers the single-player demo only to the sole Turn Zero player and closes settings when started', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, currentTurn: 0 });
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([connectedPlayer('u1')]);
    return vi.fn();
  });

  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  const demo = screen.getByRole('button', { name: /start single-player demo/i });
  expect(demo).toBeVisible();

  await user.click(demo);

  expect(startSinglePlayerDemo).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog', { name: /session settings/i })).not.toBeInTheDocument();
});

it('does not offer the single-player demo when another player is connected', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, currentTurn: 0 });

  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.queryByRole('button', { name: /start single-player demo/i })).not.toBeInTheDocument();
});

it('announces the server-recorded completion of the single-player Demo', () => {
  window.sessionStorage.setItem('prompt-603a-connected-players', '1');
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    singlePlayerDemo: { status: 'complete', finalCycle: 1 },
  } as unknown as GameSession);

  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  window.sessionStorage.removeItem('prompt-603a-connected-players');

  const message = screen.getByText('Demo mode ends after Cycle 1.');
  expect(message).toBeVisible();
  expect(message.closest('[role="status"]')).toHaveAttribute('aria-live', 'polite');
});

it('shows the GM access request instructions inside settings', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.getByRole('heading', { name: /gm access/i })).toBeVisible();
  const contact = screen.getByRole('link', { name: /emerald\.pham@hey\.com/i });
  expect(contact).toHaveAttribute('href', 'mailto:emerald.pham@hey.com');
  expect(screen.getByText(/proof.*original den of wolves: new eden product/i)).toBeVisible();
  expect(screen.getByText('🔐')).toBeVisible();
  expect(screen.getByRole('button', { name: /authorize gm access/i })).toBeDisabled();
});

it('logs in to GM access from settings and shows the active login', async () => {
  const user = userEvent.setup();
  vi.mocked(loginGmAccess).mockImplementation(async () => {
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
    return 'applied';
  });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.type(screen.getByLabelText(/gm access password/i), 'synthetic-gm-password');
  await user.click(screen.getByRole('button', { name: /authorize gm access/i }));

  expect(loginGmAccess).toHaveBeenCalledWith('synthetic-gm-password');
  expect(screen.getByText('🔓')).toBeVisible();
  expect(screen.getByText(/access remains authorized on this device/i)).toBeVisible();
  expect(screen.getByRole('button', { name: /revoke gm access/i })).toBeVisible();
});

// #666 N8: the typed password never sits in the page markup, and a refused one is cleared.
it('keeps the Settings password out of the markup and clears it when the sign-in is refused', async () => {
  const user = userEvent.setup();
  vi.mocked(loginGmAccess).mockRejectedValue(Object.assign(new Error('refused'), { code: 'functions/permission-denied' }));
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  const password = screen.getByLabelText(/gm access password/i) as HTMLInputElement;
  await user.type(password, 'bananasplit');
  expect(password.value).toBe('bananasplit');
  expect(password.getAttribute('value') ?? '').toBe('');

  await user.click(screen.getByRole('button', { name: /authorize gm access/i }));
  await waitFor(() => expect(password.value).toBe(''));
  expect(password.getAttribute('value') ?? '').toBe('');
  expect(screen.getByRole('button', { name: /authorize gm access/i })).toBeDisabled();
});

it('logs out of GM access from settings', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  vi.mocked(logoutGmAccess).mockImplementation(async () => {
    useSessionStore.getState().clearGmAccess();
    return 'applied';
  });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /revoke gm access/i }));

  expect(logoutGmAccess).toHaveBeenCalledOnce();
  expect(screen.getByText('🔐')).toBeVisible();
  expect(screen.getByRole('button', { name: /authorize gm access/i })).toBeDisabled();
});

it('keeps the code of conduct reset out of global settings', async () => {
  const user = userEvent.setup();
  acknowledgeSessionWaiver(localStorage, Date.now());
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.queryByRole('button', { name: /reset code of conduct checklist/i }))
    .not.toBeInTheDocument();
});

it('offers reduce motion as a simple on-off setting', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.queryByText(/system reduced motion is off/i)).not.toBeInTheDocument();
  const reduceMotion = screen.getByRole('checkbox', { name: /reduce motion/i });
  await user.click(reduceMotion);
  expect(reduceMotion).toBeChecked();
  expect(screen.queryByText(/overriding your system setting/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /use system setting/i })).not.toBeInTheDocument();
  await user.click(reduceMotion);
  expect(reduceMotion).not.toBeChecked();
});

it('reports an active device motion preference without announcing an inactive one', async () => {
  const user = userEvent.setup();
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));

  expect(screen.getByText('Device motion reduction is active.')).toBeVisible();
  expect(screen.queryByText(/system reduced motion is off/i)).not.toBeInTheDocument();
});

it('opens a readable changelog in a bounded scroll region from settings', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  const toggle = screen.getByRole('button', { name: /view changelog/i });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await user.click(toggle);

  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('heading', { name: 'Changelog' })).toBeVisible();
  expect(screen.getByRole('region', { name: /changelog entries/i })).toBeVisible();
  const current = currentReleaseProgress();
  expect(await screen.findByText(
    `Current build catalog: ${current.completed} of ${current.total} complete (${current.percentage})`,
    { exact: false },
  )).toBeVisible();
  expect(screen.getByText(`${current.partial} partial · ${current.missing} not yet implemented`, { exact: false })).toBeVisible();
  expect(await screen.findByRole('heading', { name: `Build ${APP_VERSION}` })).toBeVisible();
  expect(screen.getByText(/read what changed without leaving your session/i)).toBeVisible();
  expect(screen.queryByText(/component|refactor|typescript/i)).not.toBeInTheDocument();
});

it('loads only the display changelog when the player opens it in Settings', async () => {
  const user = userEvent.setup();
  const display = {
    currentProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    entries: [
      { version: APP_VERSION, changes: ['Current display copy.'] },
      { version: '0.5.38', changes: ['Preserved historical display copy.'] },
    ],
  };
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => display });
  vi.stubGlobal('fetch', fetchMock);
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  expect(fetchMock).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: /view changelog/i }));

  expect(await screen.findByText('Current display copy.')).toBeVisible();
  expect(screen.getByText('Preserved historical display copy.')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledWith('/__changelog-display.json');
  expect(screen.getByRole('region', { name: /changelog entries/i })).toBeVisible();
});

it('lets the player retry the changelog after a temporary asset failure', async () => {
  const user = userEvent.setup();
  const display = {
    currentProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    entries: [{ version: APP_VERSION, changes: ['Recovered display copy.'] }],
  };
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: true, json: async () => display });
  vi.stubGlobal('fetch', fetchMock);
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /view changelog/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Changelog unavailable. Close and reopen to try again.',
  );

  await user.click(screen.getByRole('button', { name: /hide changelog/i }));
  await user.click(screen.getByRole('button', { name: /view changelog/i }));

  expect(await screen.findByText('Recovered display copy.')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

// This deliberately renders and queries the complete retained release history.
// Keep a finite per-test budget that tolerates a loaded shared CI runner without
// weakening the default timeout for the rest of the unit suite.
it('renders current and retained repair history with progress and keyboard stop intact', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /view changelog/i }));

  await screen.findByRole('heading', { name: `Build ${APP_VERSION}` });
  const region = screen.getByRole('region', { name: /changelog entries/i });
  // Each role query names every heading in the long retained history, which
  // under full-suite load outlasts the test's budget (#530). Name the
  // accessible headings once; each lookup still requires exactly one match.
  const headingsByName = new Map<string, HTMLElement[]>();
  for (const heading of within(region).getAllByRole('heading')) {
    const name = (heading.textContent ?? '').trim();
    headingsByName.set(name, [...(headingsByName.get(name) ?? []), heading]);
  }
  const releaseHeading = (name: string): HTMLElement => {
    const found = headingsByName.get(name) ?? [];
    if (found.length !== 1) throw new Error(`Expected one changelog heading named ${name}, found ${found.length}.`);
    return found[0]!;
  };
  const renderedChanges = within(region).getAllByRole('listitem').map((item) => item.textContent ?? '');
  const newestEntry = within(region).getAllByRole('article')[0];
  if (!newestEntry) throw new Error('Expected the current changelog entry.');

  expect(region).toHaveAttribute('tabindex', '0');
  expect(renderedChanges.every((change) => !/\bprompts?\b/i.test(change))).toBe(true);
  const previousPc03Entry = releaseHeading('Build 0.5.53').closest('article');
  if (!previousPc03Entry) throw new Error('Expected the preserved 0.5.53 release entry.');
  expect(within(previousPc03Entry).getByText(
    'Ship consoles now link directly to resource stores and shuttle docking history.',
  )).toBeVisible();
  const previousPc02Entry = releaseHeading('Build 0.5.52').closest('article');
  if (!previousPc02Entry) throw new Error('Expected the preserved 0.5.52 release entry.');
  expect(within(previousPc02Entry).getByText(
    'The Press Officer now receives private reports when survivors change, a Commissar purge resolves, or the President records an action. Publishing a fleet dispatch remains their choice.',
  )).toBeVisible();
  const previousScienceEntry = releaseHeading('Build 0.5.51').closest('article');
  if (!previousScienceEntry) throw new Error('Expected the preserved 0.5.51 science release entry.');
  expect(within(previousScienceEntry).getByText(
    'The Shepherd Scientist can use Endeavour’s ECM Device after completing its research. The control shows when it is ready, working, or spent, and the fleet pursuit display refreshes after activation.',
  )).toBeVisible();
  const previousRechargeEntry = releaseHeading('Build 0.5.50').closest('article');
  if (!previousRechargeEntry) throw new Error('Expected the preserved 0.5.50 recharge release entry.');
  expect(within(previousRechargeEntry).getByText(
    'When a service-shuttle recharge meets newer revisions in the same Coordination cycle, the current holder keeps the selected console and production choice while live state catches up, then explicitly retries with a fresh request.',
  )).toBeVisible();
  expect(within(previousRechargeEntry).getByText(
    'If a recharge result is uncertain, the current holder can retry the exact request without adding a second charge. Older-cycle requests without a committed result fail closed.',
  )).toBeVisible();
  expect(within(previousRechargeEntry).getByText(
    'A stale recharge does not spend resources or add a charge.',
  )).toBeVisible();
  const current = currentReleaseProgress();
  expect(within(newestEntry).getByText(
    `${current.completed} of ${current.total} planned items are complete in the catalog snapshot used to build this release (${current.percentage}).`,
  )).toBeVisible();
  const completedPc08Entry = releaseHeading('Build 0.5.67').closest('article');
  if (!completedPc08Entry) throw new Error('Expected the preserved 0.5.67 PC08 release entry.');
  expect(within(completedPc08Entry).getByText(
    '654 of 751 planned items are complete in the catalog snapshot used to build this release (87.08%).',
  )).toBeVisible();
  const completedPc06Entry = releaseHeading('Build 0.5.64').closest('article');
  if (!completedPc06Entry) throw new Error('Expected the preserved 0.5.64 PC06 release entry.');
  expect(within(completedPc06Entry).getByText(
    '556 of 751 planned items are complete in the catalog snapshot used to build this release (74.03%).',
  )).toBeVisible();
  const previousPc06Entry = releaseHeading('Build 0.5.63').closest('article');
  if (!previousPc06Entry) throw new Error('Expected the preserved 0.5.63 interim release entry.');
  expect(within(previousPc06Entry).getByText(
    '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
  )).toBeVisible();
  const historicalPc05Entry = releaseHeading('Build 0.5.57').closest('article');
  if (!historicalPc05Entry) throw new Error('Expected the historical 0.5.57 PC05 release entry.');
  expect(within(historicalPc05Entry).getByText(
    '458 of 751 planned items were complete in the catalog snapshot used to build this release (60.99%).',
  )).toBeVisible();
  const previousPc05Entry = releaseHeading('Build 0.5.56').closest('article');
  if (!previousPc05Entry) throw new Error('Expected the preserved 0.5.56 PC05 repair entry.');
  expect(within(previousPc05Entry).getByText(
    'When the facilitator releases your current role, the console returns you to station selection as soon as the live assignment update arrives and keeps the request to reselect visible until you dismiss it.',
  )).toBeVisible();
  const previousHummingbirdEntry = releaseHeading('Build 0.5.49').closest('article');
  if (!previousHummingbirdEntry) throw new Error('Expected the preserved 0.5.49 Hummingbird release entry.');
  expect(within(previousHummingbirdEntry).getByText(
    'When a Hummingbird harvest changes, the current Quellon Explorer can review the latest private result without repeating a roll or adding cargo from the stale attempt.',
  )).toBeVisible();
  expect(within(previousHummingbirdEntry).getByText(
    'The panel keeps a selected food die while a newer pending roll arrives; retry an uncertain request unchanged to check its outcome.',
  )).toBeVisible();
  expect(within(previousHummingbirdEntry).getByText('458 of 751 planned items are complete (60.99%).')).toBeVisible();
  const previousHighwallEntry = releaseHeading('Build 0.5.48').closest('article');
  if (!previousHighwallEntry) throw new Error('Expected the preserved 0.5.48 Highwall release entry.');
  expect(within(previousHighwallEntry).getByText(
    'When Highwall mining state changes, its current holder can wait for current revisions and explicitly retry with a fresh request.',
  )).toBeVisible();
  expect(within(previousHighwallEntry).getByText(
    'If a connection leaves a mining result uncertain, the current holder can retry the exact request to confirm its outcome.',
  )).toBeVisible();
  const previousEndeavourResearchEntry = releaseHeading('Build 0.5.47').closest('article');
  if (!previousEndeavourResearchEntry) throw new Error('Expected the preserved 0.5.47 Endeavour research release entry.');
  expect(within(previousEndeavourResearchEntry).getByText(
    'If Endeavour research changes while a choice is being checked, the Scientist can wait for the current private workspace and explicitly retry that choice.',
  )).toBeVisible();
  expect(within(previousEndeavourResearchEntry).getByText(
    'If a connection leaves the outcome uncertain, retrying the same choice confirms the original request.',
  )).toBeVisible();
  const previousEndeavourUpgradeEntry = releaseHeading('Build 0.5.46').closest('article');
  if (!previousEndeavourUpgradeEntry) throw new Error('Expected the preserved 0.5.46 Endeavour upgrade release entry.');
  expect(within(previousEndeavourUpgradeEntry).getByText(
    'When Endeavour upgrade state changes, the active Scientist can keep eligible console selections, wait for live research and purchase state, and explicitly retry with current revisions.',
  )).toBeVisible();
  expect(within(previousEndeavourUpgradeEntry).getByText(
    'Fleet broadcasts keep moving smoothly through font and screen-size changes and when one copy leaves the ticker.',
  )).toBeVisible();
  const previousBlacksmithEntry = releaseHeading('Build 0.5.45').closest('article');
  if (!previousBlacksmithEntry) throw new Error('Expected the preserved 0.5.45 Blacksmith release entry.');
  expect(within(previousBlacksmithEntry).getByText(
    'When a Blacksmith repair meets changed state, the current holder can keep eligible selections, wait for live state to catch up, and explicitly retry with a fresh request and current revisions.',
  )).toBeVisible();
  const previousCargoTransferEntry = releaseHeading('Build 0.5.44').closest('article');
  if (!previousCargoTransferEntry) throw new Error('Expected the preserved 0.5.44 Capybara cargo release entry.');
  expect(within(previousCargoTransferEntry).getByText(
    'When Capybara cargo changes during a transfer, the current Captain can keep the draft, wait for live cargo to catch up, and explicitly retry at the current revision.',
  )).toBeVisible();
  const previousPhiliaEntry = releaseHeading('Build 0.5.43').closest('article');
  if (!previousPhiliaEntry) throw new Error('Expected the preserved 0.5.43 Philia release entry.');
  expect(within(previousPhiliaEntry).getByText(
    'Philia repairs keep eligible console selections while server state catches up, then let the current Dione Engineer explicitly retry with current revisions.',
  )).toBeVisible();
  expect(within(previousPhiliaEntry).getByText('458 of 751 planned items are complete (60.99%).')).toBeVisible();
  const previousChacauEntry = releaseHeading('Build 0.5.42').closest('article');
  if (!previousChacauEntry) throw new Error('Expected the preserved 0.5.42 Chacau release entry.');
  expect(within(previousChacauEntry).getByText(
    'Chacau repairs keep your selected consoles while server state catches up, then let the current Refinery 124 Engineer explicitly retry with current revisions.',
  )).toBeVisible();
  const previousMaliadesEntry = releaseHeading('Build 0.5.41').closest('article');
  if (!previousMaliadesEntry) throw new Error('Expected the preserved 0.5.41 Maliades release entry.');
  expect(within(previousMaliadesEntry).getByText(
    'Maliades repair conflicts wait for live state to catch up, then let the current Engineer explicitly retry one damage with current costs and revisions.',
  )).toBeVisible();
  const previousAllyEntry = releaseHeading('Build 0.5.40').closest('article');
  if (!previousAllyEntry) throw new Error('Expected the preserved 0.5.40 Ally repair release entry.');
  expect(within(previousAllyEntry).getByText(
    'Ally repairs keep selected consoles while server state catches up and let the current Joint Engineering Union holder explicitly retry with a fresh request and current revisions.',
  )).toBeVisible();
  const previousBoaEntry = releaseHeading('Build 0.5.38').closest('article');
  if (!previousBoaEntry) throw new Error('Expected the preserved 0.5.38 Boa recycling release entry.');
  expect(within(previousBoaEntry).getByText(
    'Boa recycling keeps the selected recipe when its state changes and lets the current Recycler explicitly retry from the live host inventory and current revision.',
  )).toBeVisible();
  const previousCargoEntry = releaseHeading('Build 0.5.37').closest('article');
  if (!previousCargoEntry) throw new Error('Expected the preserved 0.5.37 shuttle-cargo release entry.');
  expect(within(previousCargoEntry).getByText(
    'Shuttle cargo transfers keep the selected resource and amount when control changes, so the current holder can review and explicitly retry with the current revision.',
  )).toBeVisible();
  const previousWingEntry = releaseHeading('Build 0.5.36').closest('article');
  if (!previousWingEntry) throw new Error('Expected the preserved 0.5.36 Escort Wing release entry.');
  expect(within(previousWingEntry).getByText(
    'The P.D.F. Colonel can launch the Escort Wing during Wolf Attack when the Refinery 124 Fighter Bay is charged and operational.',
  )).toBeVisible();
  expect(within(previousWingEntry).getByText(
    'Medium and Short resolution, fighter losses, and Away Mission bonus result integration remain pending.',
  )).toBeVisible();
  expect(within(previousWingEntry).getByText('458 of 751 planned items are complete (60.99%).')).toBeVisible();
  const previousMaintenanceEntry = releaseHeading('Build 0.5.35').closest('article');
  if (!previousMaintenanceEntry) throw new Error('Expected the preserved 0.5.35 Repair Drones release entry.');
  expect(within(previousMaintenanceEntry).getByText(
    'Repair Drones now keep the selected consoles when repair state changes and let you explicitly retry using the current revision.',
  )).toBeVisible();
  expect(within(previousMaintenanceEntry).getByText('458 of 751 planned items are complete (60.99%).')).toBeVisible();
  const previousScoutingEntry = releaseHeading('Build 0.5.34').closest('article');
  if (!previousScoutingEntry) throw new Error('Expected the preserved P321 scouting release entry.');
  expect(within(previousScoutingEntry).getByText(
    'The assigned Starlight, Hummingbird, Endeavour, and Comms Officer consoles now include a printed-coordinate scouting request form during Coordination. Ask your facilitator for follow-up.',
  )).toBeVisible();
  expect(within(previousScoutingEntry).getByText('458 of 751 planned items are complete (60.99%).')).toBeVisible();
  const previousReconnectEntry = releaseHeading('Build 0.5.33').closest('article');
  if (!previousReconnectEntry) throw new Error('Expected the preserved P618 reconnect release entry.');
  expect(within(previousReconnectEntry).getByText(
    'After reconnecting, your console waits for current session information before showing game state again.',
  )).toBeVisible();
  expect(within(previousReconnectEntry).getByText('458 of 751 planned items are complete (60.99%).')).toBeVisible();
  const previousWolfEntry = releaseHeading('Build 0.5.32').closest('article');
  if (!previousWolfEntry) throw new Error('Expected the preserved P428 Wolf targeting release entry.');
  expect(within(previousWolfEntry).getByText(
    'Facilitators can close Wolf targeting from the GM console and enter Long Range while keeping the current airspace deadline.',
  )).toBeVisible();
  expect(within(previousWolfEntry).getByText(
    'The full Wolf range, boarding, damage, and casualty receipt is still being built.',
  )).toBeVisible();
  expect(within(previousWolfEntry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousMaliadesLaunchEntry = releaseHeading('Build 0.5.31').closest('article');
  if (!previousMaliadesLaunchEntry) throw new Error('Expected the preserved P397 Maliades release entry.');
  expect(within(previousMaliadesLaunchEntry).getByText(
    'Launching Maliades now tracks damage across attacks, blocks launch after three damage, and lets the Dione Engineer repair it during the fuelled Team Phase.',
  )).toBeVisible();
  expect(within(previousMaliadesLaunchEntry).getByText(
    'Medium and Short attacks remain unavailable until current Wolf targets can be shown safely.',
  )).toBeVisible();
  expect(within(previousMaliadesLaunchEntry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousEndeavourEntry = releaseHeading('Build 0.5.30').closest('article');
  if (!previousEndeavourEntry) throw new Error('Expected the preserved P391 field-upgrade release entry.');
  expect(within(previousEndeavourEntry).getByText(
    'The Endeavour Scientist console now shows field-upgrade targets with current research prices and cycle limits during Coordination.',
  )).toBeVisible();
  expect(within(previousEndeavourEntry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousArrestEntry = releaseHeading('Build 0.5.29').closest('article');
  if (!previousArrestEntry) throw new Error('Expected the preserved P513 arrest-calculator release entry.');
  expect(within(previousArrestEntry).getByText(
    'Facilitators can privately calculate the players needed for an arrest using the chosen defenders and an optional one player adjustment. Suspicion stays private.',
  )).toBeVisible();
  expect(within(previousArrestEntry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousHackingEntry = releaseHeading('Build 0.5.28').closest('article');
  if (!previousHackingEntry) throw new Error('Expected the preserved P503a hacking-notice release entry.');
  expect(within(previousHackingEntry).getByText(
    'After committed Wolf console or supply sabotage, the facilitator gets a private alert and can acknowledge the printed clue instruction before every player console receives an approved hacking notice.',
  )).toBeVisible();
  expect(within(previousHackingEntry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousCapybaraEntry = releaseHeading('Build 0.5.27').closest('article');
  if (!previousCapybaraEntry) throw new Error('Expected the preserved P241c Capybara cargo release entry.');
  expect(within(previousCapybaraEntry).getByText(
    'Base Capybara Captains can transfer security teams, ore, fuel, food, water, or materials between Capybara cargo and its current docked host during Coordination.',
  )).toBeVisible();
  const previousWarriorEntry = releaseHeading('Build 0.5.26').closest('article');
  if (!previousWarriorEntry) throw new Error('Expected the preserved P244 Warrior repair release entry.');
  expect(within(previousWarriorEntry).getByText(
    'Warrior Captains can use charged Repair Drones during Coordination to spend six materials from the current docked host and repair one or two damaged consoles once per cycle.',
  )).toBeVisible();
  const previousAdmissionEntry = releaseHeading('Build 0.5.25').closest('article');
  if (!previousAdmissionEntry) throw new Error('Expected the preserved 0.5.25 admission release entry.');
  expect(within(previousAdmissionEntry).getByText(
    'Facilitators can assign an optional small-ship Captain after docking that ship to an active core ship. The optional ship stays outside the core fleet roster.',
  )).toBeVisible();
  const previousP238Entry = releaseHeading('Build 0.5.24').closest('article');
  if (!previousP238Entry) throw new Error('Expected the preserved P238 Gorgoneion release entry.');
  expect(within(previousP238Entry).getByText(
    'When charged during Coordination, Gorgoneion Repair Drones spend 3 materials from the current docked host to repair one damaged console, once per cycle.',
  )).toBeVisible();
  const previousP541Entry = releaseHeading('Build 0.5.23').closest('article');
  if (!previousP541Entry) throw new Error('Expected the preserved 0.5.23 changelog entry.');
  expect(within(previousP541Entry).getByText(
    'When your fleet group reaches a New Eden candidate, its members can see that candidate’s code and name in the console. Other chart locations stay hidden.',
  )).toBeVisible();
  expect(within(previousP541Entry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousP212Entry = releaseHeading('Build 0.5.22').closest('article');
  if (!previousP212Entry) throw new Error('Expected the preserved 0.5.22 changelog entry.');
  expect(within(previousP212Entry).getByText(
    'Shepherd Scientists can now advance Endeavour research from their console during Team Phase. Each choice crosses the next box in one track; up to two additional choices cost five Shepherd ore each. Research updates future field-upgrade prices, while purchase controls remain under development.',
  )).toBeVisible();
  expect(within(previousP212Entry).getByText('457 of 751 planned items are complete (60.85%).')).toBeVisible();
  const previousEntry = releaseHeading('Build 0.5.21').closest('article');
  if (!previousEntry) throw new Error('Expected the previous changelog entry.');
  expect(within(previousEntry).getByText(
    'The AEGIS Executive Officer can redirect one Wolf ship to AEGIS after the Wolf Commander finishes targeting rerolls. If the assigned Commander is disconnected, the redirect waits until they reconnect and finish rerolls. This action does not resolve damage.',
  )).toBeVisible();
  const earlierEntry = releaseHeading('Build 0.5.20').closest('article');
  if (!earlierEntry) throw new Error('Expected the previous P618 release entry.');
  expect(within(earlierEntry).getByText(
    'After you reconnect or your role or fleet group changes, the connected player list clears until the app confirms your access.',
  )).toBeVisible();
  expect(releaseHeading('Build 0.5.19')).toBeVisible();
  const endeavourEntry = releaseHeading('Build 0.5.19').closest('article');
  if (!endeavourEntry) throw new Error('Expected the Endeavour release entry.');
  expect(within(endeavourEntry).getByText(
    "Endeavour upgrades now install the selected consoles using each target ship's current material cost. In-app controls and Team research progression remain under development.",
  )).toBeVisible();
  expect(within(region).getAllByText('217 of 750 planned items are complete (28.93%).').length).toBeGreaterThan(0);
}, 15_000);

it('keeps the long settings changelog independently scrollable', () => {
  const stylesheet = readFileSync('src/index.css', 'utf8');
  const changelogRule = stylesheet.match(/\.settings-changelog__entries\s*\{([^}]*)\}/)?.[1];

  expect(changelogRule).toMatch(/max-height:/);
  expect(changelogRule).toMatch(/overflow-y:\s*auto/);
});

it('focuses the dialog, closes it with Escape, and restores settings focus', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  const settings = screen.getByRole('button', { name: /settings/i });
  await user.click(settings);
  expect(screen.getByRole('button', { name: /close settings/i })).toHaveFocus();

  await user.keyboard('{Escape}');

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(settings).toHaveFocus();
});

it('keeps focus in settings when a browser-level focus move escapes the modal', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  const dialog = screen.getByRole('dialog', { name: /session settings/i });
  const close = within(dialog).getByRole('button', { name: /close settings/i });
  const escapeTarget = document.createElement('button');
  escapeTarget.type = 'button';
  document.body.append(escapeTarget);

  escapeTarget.focus();
  expect(close).toHaveFocus();
  await user.keyboard('{Tab}');
  expect(document.activeElement).toBeInstanceOf(HTMLElement);
  expect(dialog).toContainElement(document.activeElement as HTMLElement);

  escapeTarget.remove();
});

it('releases this browser GM role from settings', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance({
    id: 'local-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  vi.mocked(releaseGmInstance).mockImplementation(async () => {
    useSessionStore.getState().setGmInstance(null);
    return 'applied';
  });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /release gm role/i }));

  expect(releaseGmInstance).toHaveBeenCalledOnce();
  expect(useSessionStore.getState().gmInstance).toBeNull();
});

it('releases a command role through settings and returns to role selection', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setMe({
    uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
    activeConsoleRoleId: 'admiral', joinedAt: '2026-01-01T00:00:00.000Z',
  });
  vi.mocked(releaseConsoleRole).mockResolvedValue(undefined);
  render(
    <MemoryRouter initialEntries={['/ships/aegis/roles/admiral']}>
      <AppHeader />
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /release role/i }));

  expect(releaseConsoleRole).toHaveBeenCalledOnce();
});

it('requires a red confirmation before disconnecting this device from its session', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/gm']}>
      <Routes>
        <Route path="/gm" element={<AppHeader />} />
        <Route path="/" element={<h1>Landing fixture</h1>} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /^disconnect$/i }));

  expect(disconnectFromSession).not.toHaveBeenCalled();
  const confirm = screen.getByRole('button', { name: /^are you sure\?$/i });
  expect(confirm).toHaveStyle({
    color: 'var(--cic-danger)',
    borderColor: 'var(--cic-danger)',
  });

  await user.click(confirm);

  expect(disconnectFromSession).toHaveBeenCalledOnce();
  expect(screen.getByRole('heading', { name: 'Landing fixture' })).toBeVisible();
});

// #596 round 2 (risk review N6, 596-A11): Settings Disconnect sends the same Leave as Leave session, so the server
// no longer keeps a shuttle for a holder who disconnected this way. Table parity: the player who triggers it sees it.
const DISCONNECT_SHUTTLE_WARNING = 'Disconnect counts as leaving the session. If a ship carrying a shuttle you hold ' +
  'is destroyed before you rejoin, the shuttle docks at another ship instead of staying with you, or is lost with its ship.';

it('tells a shuttle holder what Disconnect means for their shuttle, and says nothing of it to anyone else', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, shuttleControl: { 'snn-press-shuttle': {
    shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u1', holderUid: 'u1', revision: 1 } } });
  const { unmount } = render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await user.click(screen.getByRole('button', { name: /settings/i }));
  // Round 3 (risk review R2-B2): a parked craft's custody still names its departed holder, so the line does not say
  // it has no holder.
  const warning = DISCONNECT_SHUTTLE_WARNING;
  expect(screen.getByRole('dialog', { name: /session settings/i })).toHaveTextContent(warning);
  unmount();

  useSessionStore.getState().setSession({ ...session, shuttleControl: { 'snn-press-shuttle': {
    shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u2', holderUid: 'u2', revision: 1 } } });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await user.click(screen.getByRole('button', { name: /settings/i }));
  expect(screen.getByRole('dialog', { name: /session settings/i })).toHaveTextContent('Disconnect this device from session');
  expect(screen.queryByText(/a shuttle you hold/i)).not.toBeInTheDocument();
});

// #596 round 3 (risk review R2-N2): the line follows the holder, not the owner. An owner whose craft another player
// holds keeps it retained with that holder (596-A11, R2), and one held craft among several is enough.
it.each([
  ['an owner whose craft another player holds', { 'snn-press-shuttle': {
    shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u1', holderUid: 'u2', revision: 1 } }, false],
  ['a holder of one of two craft, owning neither', {
    'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u2', holderUid: 'u2',
      revision: 1 },
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u2', holderUid: 'u1', revision: 2 } },
  true],
] as const)('shows the Disconnect shuttle line to %s only if they hold a craft', async (_name, shuttleControl, shown) => {
  const user = userEvent.setup();
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, shuttleControl });
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await user.click(screen.getByRole('button', { name: /settings/i }));
  const dialog = screen.getByRole('dialog', { name: /session settings/i });
  if (shown) expect(dialog).toHaveTextContent(DISCONNECT_SHUTTLE_WARNING);
  else expect(dialog).not.toHaveTextContent('a shuttle you hold');
});

it('cancels the disconnect confirmation when it loses focus or receives Escape', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><AppHeader /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /settings/i }));
  await user.click(screen.getByRole('button', { name: /^disconnect$/i }));
  await user.keyboard('{Escape}');

  expect(screen.getByRole('dialog', { name: /session settings/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^disconnect$/i })).toBeVisible();
  expect(disconnectFromSession).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: /^disconnect$/i }));
  await user.click(screen.getByRole('button', { name: /view changelog/i }));

  expect(screen.getByRole('button', { name: /^disconnect$/i })).toBeVisible();
  expect(disconnectFromSession).not.toHaveBeenCalled();
});

it('measures wrapped header rows and updates the shared instrument offset', () => {
  let resize: ResizeObserverCallback = () => undefined;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resize = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const height = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ height: 92 } as DOMRect);
  const { unmount } = render(<MemoryRouter><AppHeader /></MemoryRouter>);
  expect(document.documentElement.style.getPropertyValue('--app-header-height')).toBe('92px');
  height.mockReturnValue({ height: 48 } as DOMRect);
  act(() => resize([], {} as ResizeObserver));
  expect(document.documentElement.style.getPropertyValue('--app-header-height')).toBe('48px');
  unmount();
  expect(disconnect).toHaveBeenCalled();
  vi.unstubAllGlobals();
});

// 0.6.3 round 5 (R4-N1): at 200% text in phone landscape the facilitator's header is taller than the screen and its
// status starts near the bottom of the view, so a corner notice stopped at the screen's bottom edge lay over the status
// labels. The header publishes where its status starts, so the notice region can stop above it there.
it('publishes where the facilitator status starts inside the header, so a corner notice can stop above it (#617, #692)', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  useSessionStore.getState().setMe({ ...connectedPlayer('u1'), role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'gm-instance', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return (this.classList.contains('primary-status') ? { top: 322, height: 522 } : { top: 24, height: 820 }) as DOMRect;
  });
  render(<MemoryRouter initialEntries={['/gm']}><AppHeader /></MemoryRouter>);
  await screen.findByText('2 connected to CIC');
  expect(within(screen.getByRole('banner')).getByRole('region', { name: 'Primary game status' })).toBeInTheDocument();
  await waitFor(() => expect(document.documentElement.style.getPropertyValue('--app-header-status-offset')).toBe('298px'));
});

it('hides rank until a role is selected and hides it again after release', async () => {
  useSessionStore.getState().setMe(connectedPlayer('u1'));
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await screen.findByText('2 connected to CIC');
  expect(screen.queryByText(/^Rank:/)).not.toBeInTheDocument();
  act(() => useSessionStore.getState().setMe({ ...connectedPlayer('u1'), activeConsoleRoleId: 'admiral' }));
  expect(screen.getByText('Rank: Admiral')).toBeVisible();
  act(() => useSessionStore.getState().setMe(connectedPlayer('u1')));
  await screen.findByText('2 connected to CIC');
  expect(screen.queryByText(/^Rank:/)).not.toBeInTheDocument();
});

it('shows an update prompt without blocking the current session surface', async () => {
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await screen.findByText('2 connected to CIC');

  act(() => markServiceWorkerUpdateAvailable());

  expect(screen.getByText('Update available // apply when ready')).toBeVisible();
  expect(screen.getByRole('button', { name: /apply update/i })).toBeVisible();
  expect(screen.getByRole('button', { name: /settings/i })).toBeVisible();
});

it('reopens the personnel count when a member held for placement mid-split is given a role in the same group (#654)', async () => {
  // A mid-split joiner waits in fleet-1 with no role; the rules deny them the roster until they are placed.
  useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, phase: 'active', fleetPartitionRevision: 1 });
  useSessionStore.getState().setMe({ ...connectedPlayer('u1'), fleetGroupId: 'fleet-1', assignedRoleId: null, replacementRoleId: null });
  const listeners: Array<{ onPlayers: (players: readonly Player[]) => void; ended: boolean }> = [];
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    const listener = { onPlayers, ended: false };
    listeners.push(listener);
    return () => { listener.ended = true; };
  });
  const open = () => listeners.filter((listener) => !listener.ended);
  render(<MemoryRouter><AppHeader /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
  act(() => open().forEach((listener) => { listener.ended = true; listener.onPlayers([]); }));

  // The facilitator places them with a ship that fleet-1 holds: the group does not change.
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, replacementRoleId: 'admiral' }));
  await act(async () => { await Promise.resolve(); });
  act(() => open().forEach((listener) => listener.onPlayers([connectedPlayer('u1'), connectedPlayer('u2')])));

  expect(await screen.findByText('2 connected to CIC')).toBeVisible();
});
