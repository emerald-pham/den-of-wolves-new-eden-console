// #666 RN1, round-2 risk review B1 and B3: the real FleetGroupWorkspace with the real fleet group service
// (only the Firestore listeners are mocked), on an in-memory command transport that records each request id
// and stores a note once per request id, as the server's command receipt does.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import FleetGroupWorkspace from './FleetGroupWorkspace';

vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: () => vi.fn(), subscribeSessionPlayers: () => vi.fn() }));
vi.mock('@/lib/firebase', () => ({ functions: {} }));

// The held notice for a note whose transport failed. Matched loosely, so that these tests pin the replay and the
// notice's scope, and the exact wording stays with the RN1 test in FleetGroupWorkspace.test.tsx.
const NOTE_OUTCOME_NOTICE = /^Note .*sent:/;

const projection = { groupId: 'fleet-2', navigationRevision: 1, fleetPartitionRevision: 1, sampledAt: '2026-10-02T10:00:00Z',
  ships: [{ shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' }, { shipId: 'capybara', fleetGroupId: 'fleet-2', coordinate: '1413' }],
  dockedShuttles: [], transits: [] };
let transport: InMemoryCommandTransport;
let failFirstSend: (error: unknown) => void = () => undefined;
let failFirstShare: (error: unknown) => void = () => undefined;
let sends = 0;
const stored: string[] = [];

beforeEach(() => {
  sends = 0; stored.length = 0;
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable === 'readFleetGroupMessages') {
      return { groupId: 'fleet-2', messages: stored.map((id, index) => ({ id, actorUid: 'alice', text: `note ${index}`,
        sentAt: `2026-10-02T10:0${index}:00Z` })) };
    }
    if (callable === 'readFleetGroupNavigation') return projection;
    if (callable === 'shareKnownSystemDetails') return new Promise((_resolve, reject) => { failFirstShare = reject; });
    if (callable === 'sendFleetGroupMessage') {
      sends += 1;
      const requestId = payload.requestId as string;
      if (sends === 1) {
        // The server commits the first send, then its reply is lost in transport.
        stored.push(requestId);
        return new Promise((_resolve, reject) => { failFirstSend = reject; });
      }
      // A replayed request id is not written twice.
      if (!stored.includes(requestId)) stored.push(requestId);
      return { status: 'committed', groupId: 'fleet-2', messageId: requestId };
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
const sendIds = () => transport.calls.filter((call) => call.callable === 'sendFleetGroupMessage')
  .map((call) => call.payload.requestId);

async function sendThenLoseTheReplyDuringHold() {
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(sends).toBe(1));
  holdForResume();
  // The service's own transport-failure guard reaches the panel, so its message and the panel's check stay tied.
  await act(async () => { failFirstSend(Object.assign(new Error('network'), { code: 'functions/unavailable' })); });
  expect(screen.getByText(NOTE_OUTCOME_NOTICE)).toBeVisible();
}

it('replays the same request id when Send note is pressed again after a hold that ends live', async () => {
  await sendThenLoseTheReplyDuringHold();
  live();
  fireEvent.click(await screen.findByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(sends).toBe(2));

  const ids = sendIds();
  expect(ids[1]).toBe(ids[0]);
  expect(stored).toHaveLength(1);
});

// B1: a resume that fails takes the view offline, so the panel hides; the draft is kept, and the resend once the
// fleet link is back must replay the uncertain note's request id rather than post it a second time.
it('replays the same request id when Send note is pressed again after the hold ends offline and the link returns', async () => {
  await sendThenLoseTheReplyDuringHold();
  act(() => { useSessionStore.getState().setConnection('offline'); });
  expect(screen.queryByLabelText('Note to the whole fleet')).toBeNull();
  live();
  const field = await screen.findByLabelText('Note to the whole fleet');
  expect(field).toHaveValue('Stay together.');
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(sends).toBe(2));

  const ids = sendIds();
  expect(ids[1]).toBe(ids[0]);
  expect(stored).toHaveLength(1);
});

it('does not say a note line when a system share fails in transport while the panel is held', async () => {
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Scanned system to share'), { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));
  await waitFor(() => expect(transport.calls.some((call) => call.callable === 'shareKnownSystemDetails')).toBe(true));
  holdForResume();
  await act(async () => { failFirstShare(Object.assign(new Error('network'), { code: 'functions/unavailable' })); });

  expect(screen.queryByText(NOTE_OUTCOME_NOTICE)).toBeNull();
});
