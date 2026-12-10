// #666 (0.6.2): what happens to a fleet note after its reply is lost or lands late. Adapted from the 0.6.1 risk
// review's round-2 probes (rn1-replay-r2 cases F, G, H and J): the real FleetGroupWorkspace with the real fleet group
// service (only the Firestore listeners are mocked), on an in-memory command transport that stores a note once per
// request id, as the server's command receipt does. Every send stays pending until the test loses its reply or
// releases a committed reply, so each case chooses when the reply lands.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import FleetGroupWorkspace from './FleetGroupWorkspace';

vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: () => vi.fn(), subscribeSessionPlayers: () => vi.fn() }));
vi.mock('@/lib/firebase', () => ({ functions: {} }));

const projection = { groupId: 'fleet-2', navigationRevision: 1, fleetPartitionRevision: 1, sampledAt: '2026-10-02T10:00:00Z',
  ships: [{ shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' }, { shipId: 'capybara', fleetGroupId: 'fleet-2', coordinate: '1413' }],
  dockedShuttles: [], transits: [] };
type Pending = { requestId: string; groupId: string; resolve: (value: unknown) => void; reject: (error: unknown) => void };
let transport: InMemoryCommandTransport;
let pending: Pending[] = [];
const stored: { requestId: string; groupId: string; text: string }[] = [];

beforeEach(() => {
  stored.length = 0; pending = [];
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable === 'readFleetGroupMessages') {
      const groupId = useSessionStore.getState().me?.fleetGroupId;
      return { groupId, messages: stored.filter((note) => note.groupId === groupId).map((note, index) => ({
        id: note.requestId, actorUid: 'alice', text: note.text, sentAt: `2026-10-02T10:0${index}:00Z` })) };
    }
    if (callable === 'readFleetGroupNavigation') return projection;
    if (callable === 'sendFleetGroupMessage') {
      const requestId = payload.requestId as string;
      const groupId = payload.expectedGroupId as string;
      // The server commits on arrival; a request id is stored once, however often it is replayed.
      if (!stored.some((note) => note.requestId === requestId)) stored.push({ requestId, groupId, text: payload.text as string });
      return new Promise((resolve, reject) => { pending.push({ requestId, groupId, resolve, reject }); });
    }
    throw Object.assign(new Error(`unexpected ${callable}`), { code: 'functions/unimplemented' });
  });
  useSessionStore.getState().reset();
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 3, activeVesselIds: ['aegis', 'quellon', 'capybara'],
    fleetPartitionRevision: 1,
    playerDiscovery: { groupId: 'fleet-2', revision: 1, knownCoordinates: ['0000', '1413'],
      fleetGroupVesselIds: ['quellon', 'capybara'], fleetGroupPursuitValue: 2 } } as never,
  me: { uid: 'alice', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-explorer' } as never,
  connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null });
});

function renderPanel() {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}><FleetGroupWorkspace /></CommandClientContext.Provider>);
}
/** A return to the tab: the panel stays mounted for the same audience but holds its commands. */
function holdForResume() {
  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
}
function live() {
  act(() => {
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
  });
}
/** A plain loss of the fleet link, not a tab return: the panel hides and is not held. */
function offline() { act(() => { useSessionStore.getState().setConnection('offline'); }); }
const sendIds = () => transport.calls.filter((call) => call.callable === 'sendFleetGroupMessage')
  .map((call) => call.payload.requestId);
async function lose(index: number) {
  await act(async () => { pending[index].reject(Object.assign(new Error('network'), { code: 'functions/unavailable' })); });
}
async function commit(index: number) {
  await act(async () => {
    pending[index].resolve({ status: 'committed', groupId: pending[index].groupId, messageId: pending[index].requestId });
  });
}
async function pressSend(expectedSends: number) {
  fireEvent.click(await screen.findByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(pending).toHaveLength(expectedSends));
}
const field = () => screen.findByLabelText('Note to the whole fleet') as Promise<HTMLTextAreaElement>;
async function typeAndSend(text = 'Stay together.') {
  renderPanel();
  fireEvent.change(await field(), { target: { value: text } });
  await pressSend(1);
}
async function uncertainDuringHold() {
  await typeAndSend();
  holdForResume();
  await lose(0);
  expect(screen.getByText(/^Note may not have been sent:/)).toBeVisible();
}

// Pin (review R2-5, mutant B1-MEMO-NEVER): the panel's actions belong to one audience. A move to another part of the
// fleet builds new ones, so an uncertain note in the old part neither blocks nor replays into the new part.
it('clears the draft after a move to another part of the fleet, and sends a new note there under its own request id', async () => {
  await uncertainDuringHold();
  live();
  act(() => {
    const { me } = useSessionStore.getState();
    useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-3' } as never });
  });
  expect((await field()).value).toBe('');
  fireEvent.change(await field(), { target: { value: 'New part, new note.' } });
  await pressSend(2);
  await commit(1);

  expect(await screen.findByText('Note sent.')).toBeVisible();
  expect(sendIds()[1]).not.toBe(sendIds()[0]);
  expect(stored.filter((note) => note.groupId === 'fleet-3').map((note) => note.text)).toEqual(['New part, new note.']);
});
