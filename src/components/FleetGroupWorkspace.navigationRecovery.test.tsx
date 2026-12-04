import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FleetGroupWorkspace from './FleetGroupWorkspace';
import { CommandFailure } from '@/lib/commandClient';
import { normalizeCommandError } from '@/lib/commandErrors';
import { useSessionStore } from '@/store/useSessionStore';

// #623: the member fleet position panel read the plot once per audience. After
// a jump it kept the pre-jump 0000 plot as if it were current, and a read that
// reached the server before the member's discovery revision caught up (the
// server's "Navigation changed" failed-precondition, an HTTP 400) or a spent
// budget (429) left it unavailable until the page was reloaded.
const mocks = vi.hoisted(() => ({ read: vi.fn(), readNavigation: vi.fn() }));
vi.mock('@/lib/fleetGroupService', () => ({ createCurrentFleetGroupActions: () => ({
  read: mocks.read, send: vi.fn(), confirmPartition: vi.fn(), readNavigation: mocks.readNavigation,
  share: vi.fn(), transferTaxi: vi.fn(),
}) }));
vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: () => vi.fn() }));

const plot = (navigationRevision: number, coordinate: string) => ({ groupId: 'fleet-2', navigationRevision,
  fleetPartitionRevision: 0, sampledAt: '2026-10-02T10:00:00Z',
  ships: [{ shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate }], dockedShuttles: [], transits: [] });
// The server's refusal when the expected navigation revision is not the stored one.
const navigationChanged = () => new CommandFailure({ kind: 'conflict', code: 'failed-precondition',
  message: 'Another command won this update. Refresh the live state and retry.' });
const exhausted = (retryAfterSeconds: number) => new CommandFailure({ kind: 'rate-limited', code: 'resource-exhausted',
  message: 'This session is receiving too many requests. Wait for the displayed interval, then retry.', retryAfterSeconds });

function seed(revision: number) {
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 3, activeVesselIds: ['quellon', 'aegis'],
    playerDiscovery: { groupId: 'fleet-2', revision, knownCoordinates: ['0000'] } } as never,
  me: { uid: 'alice', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-captain' } as never,
  connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null });
}
/** The member's discovery listener delivers the jump's new revision. */
function jumpTo(revision: number) {
  act(() => {
    const session = useSessionStore.getState().session!;
    useSessionStore.setState({ session: { ...session,
      playerDiscovery: { ...session.playerDiscovery!, revision } } });
  });
}
async function elapse(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
const shipsShown = () => screen.queryByRole('list', { name: 'Current group ships' });

beforeEach(() => {
  vi.useFakeTimers();
  useSessionStore.getState().reset();
  mocks.read.mockReset().mockResolvedValue({ groupId: 'fleet-2', messages: [] });
  mocks.readNavigation.mockReset();
});
afterEach(() => vi.useRealTimers());

it('shows the committed positions after a jump and never the pre-jump plot as current', async () => {
  mocks.readNavigation.mockResolvedValueOnce(plot(1, '0000'));
  seed(1); render(<FleetGroupWorkspace />);
  await elapse(0);
  expect(within(shipsShown()!).getByText(/0000/)).toBeVisible();

  let finish!: (value: unknown) => void;
  mocks.readNavigation.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  jumpTo(2);
  await elapse(0);
  // While the new sample is on its way the old plot is not presented as current.
  expect(shipsShown()).toBeNull();
  expect(screen.getByText('Current group positions are unavailable until a fresh server sample arrives.')).toBeVisible();
  await act(async () => finish(plot(2, '1413')));
  expect(within(shipsShown()!).getByText(/1413/)).toBeVisible();
  expect(within(shipsShown()!).queryByText(/0000/)).toBeNull();
});

it('recovers by itself when the read reached the server before the member saw the new revision (400)', async () => {
  mocks.readNavigation.mockRejectedValueOnce(navigationChanged()).mockResolvedValueOnce(plot(2, '1413'));
  seed(1); render(<FleetGroupWorkspace />);
  await elapse(0);
  expect(shipsShown()).toBeNull();
  jumpTo(2);
  await elapse(0);
  expect(within(shipsShown()!).getByText(/1413/)).toBeVisible();
  expect(screen.queryByText('Another command won this update. Refresh the live state and retry.')).toBeNull();
});

it('samples again within a small budget when the revision does not move, then stops with an honest route', async () => {
  mocks.readNavigation.mockRejectedValueOnce(navigationChanged()).mockResolvedValueOnce(plot(1, '0000'));
  seed(1); render(<FleetGroupWorkspace />);
  await elapse(5_000);
  expect(within(shipsShown()!).getByText(/0000/)).toBeVisible();

  mocks.readNavigation.mockReset().mockRejectedValue(navigationChanged());
  jumpTo(2);
  await elapse(30_000);
  const attempts = mocks.readNavigation.mock.calls.length;
  expect(attempts).toBeGreaterThan(1);
  expect(attempts).toBeLessThanOrEqual(4);
  await elapse(60_000);
  expect(mocks.readNavigation).toHaveBeenCalledTimes(attempts);
  expect(shipsShown()).toBeNull();
  expect(screen.getByText('Another command won this update. Refresh the live state and retry.')).toBeVisible();

  // The visible refresh route samples the plot again.
  mocks.readNavigation.mockResolvedValueOnce(plot(2, '1413'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh group notes' }));
  await elapse(0);
  expect(within(shipsShown()!).getByText(/1413/)).toBeVisible();
});

it('waits out a spent budget (429), says so, and samples again by itself', async () => {
  mocks.readNavigation.mockRejectedValueOnce(exhausted(4)).mockResolvedValueOnce(plot(1, '0000'));
  seed(1); render(<FleetGroupWorkspace />);
  await elapse(0);
  expect(screen.getByText('This session is receiving too many requests. Wait for the displayed interval, then retry.')).toBeVisible();
  await elapse(3_000);
  expect(mocks.readNavigation).toHaveBeenCalledTimes(1);
  await elapse(1_000);
  expect(mocks.readNavigation).toHaveBeenCalledTimes(2);
  expect(within(shipsShown()!).getByText(/0000/)).toBeVisible();
  expect(screen.queryByText(/too many requests/)).toBeNull();
});

// Risk review 5, D5-5 and D5-7: the server's "temporarily unavailable" limiter
// refusal (and a transient unavailable read) is classified unavailable-service.
// The panel left it on screen until Refresh; it now samples again within the
// same bounded budget.
it('samples again by itself after a temporarily unavailable refusal', async () => {
  const unavailable = new CommandFailure(normalizeCommandError(Object.assign(
    new Error('This request is temporarily unavailable.'),
    { code: 'functions/resource-exhausted', details: { commandError: 'rate-limit-state-invalid' } })));
  expect(unavailable.error.kind).toBe('unavailable-service');
  mocks.readNavigation.mockRejectedValueOnce(unavailable).mockResolvedValueOnce(plot(1, '0000'));
  seed(1); render(<FleetGroupWorkspace />);
  await elapse(5_000);
  expect(mocks.readNavigation).toHaveBeenCalledTimes(2);
  expect(within(shipsShown()!).getByText(/0000/)).toBeVisible();
  expect(screen.queryByText(unavailable.error.message)).toBeNull();
});
