import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import FleetGroupWorkspace from './FleetGroupWorkspace';
import { useSessionStore } from '@/store/useSessionStore';

// Risk review 2 SF3: a member who joins mid-split with no role is held for
// placement (#654), so the server refuses their group notes and fleet plot and
// the rules deny their group roster. The facilitator usually places them on a
// ship in the group they were already held in, so their group id does not
// change. The panel must still load their group once they are placed.

const HELD_COPY = 'Group notes open once the facilitator gives you a role in your part of the fleet.';
const REFUSAL_NOTICE = 'This command is not available to the current station.';
const PLOT_COPY = 'The fleet plot opens once the facilitator gives you a role in your part of the fleet.';

/** The server's own reading of the caller's record at the moment of each call. */
function heldNow(): boolean {
  const me = useSessionStore.getState().me;
  return typeof me?.assignedRoleId !== 'string' && me?.replacementRoleId == null &&
    typeof me?.seatId !== 'string' && typeof me?.activeConsoleRoleId !== 'string';
}
const refused = (message: string) => Object.assign(new Error(message), { code: 'functions/permission-denied' });

const mocks = vi.hoisted(() => ({ rosterDeliveries: 0 }));
vi.mock('@/lib/fleetGroupService', () => ({ createCurrentFleetGroupActions: () => ({
  read: async () => {
    if (heldNow()) throw refused(HELD_COPY);
    return { groupId: 'fleet-1', messages: [{ id: 'n1', actorUid: 'wing', text: 'AEGIS holds at 1413.', sentAt: '2026-12-02T10:00:00Z' }] };
  },
  readNavigation: async () => {
    if (heldNow()) throw refused(PLOT_COPY);
    return { groupId: 'fleet-1', navigationRevision: 2, fleetPartitionRevision: 1, sampledAt: '2026-12-02T10:00:00Z',
      ships: [{ shipId: 'aegis', fleetGroupId: 'fleet-1', coordinate: '1413' }], dockedShuttles: [], transits: [] };
  },
  send: vi.fn(), confirmPartition: vi.fn(), share: vi.fn(), transferTaxi: vi.fn(),
}) }));
vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: (_sessionId: string,
  onPlayers: (players: unknown[]) => void, onError: () => void) => {
  // The rules deny a held member the roster query, and a denied listener stays stopped.
  if (heldNow()) onError();
  else { mocks.rosterDeliveries += 1; onPlayers([]); }
  return vi.fn();
} }));

beforeEach(() => {
  mocks.rosterDeliveries = 0;
  useSessionStore.getState().reset();
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 3, fleetPartitionRevision: 1,
    activeVesselIds: ['aegis', 'shepherd'],
    playerDiscovery: { groupId: 'fleet-1', revision: 1, knownCoordinates: ['1413'] } } as never,
  me: { uid: 'newcomer', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1',
    assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null } as never,
  connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null });
});

it('loads the group\'s notes, plot and roster once a held member is placed in the group they were held in', async () => {
  render(<FleetGroupWorkspace />);
  // The panel shows the normalised refusal copy for the held member's refused reads.
  expect(await screen.findByText(REFUSAL_NOTICE)).toBeVisible();
  expect(screen.queryByText('AEGIS holds at 1413.')).not.toBeInTheDocument();

  act(() => { useSessionStore.setState(state => ({
    me: { ...state.me!, replacementRoleId: 'comms-officer' } as never,
  })); });

  expect(await screen.findByText('AEGIS holds at 1413.')).toBeVisible();
  expect(await screen.findByRole('checkbox', { name: /aegis/i })).toBeInTheDocument();
  expect(screen.queryByText(REFUSAL_NOTICE)).not.toBeInTheDocument();
  expect(mocks.rosterDeliveries).toBe(1);
});
