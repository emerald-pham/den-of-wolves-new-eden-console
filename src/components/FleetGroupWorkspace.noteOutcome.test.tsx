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
  await act(async () => { pending[index]!.reject(Object.assign(new Error('network'), { code: 'functions/unavailable' })); });
}
async function commit(index: number) {
  await act(async () => {
    const reply = pending[index]!;
    reply.resolve({ status: 'committed', groupId: reply.groupId, messageId: reply.requestId });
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

// Review R2-2 and N2 (probe F), red first: the fleet link drops (no tab return, so the panel hides rather than holds)
// and the note's committed reply lands while the panel is hidden. The note was sent, so its draft is cleared; on return
// the note is listed once and there is nothing left to post a second time.
it('clears the draft of a note whose committed reply lands while the panel is hidden, so it is stored once', async () => {
  await typeAndSend();
  offline();
  expect(screen.queryByLabelText('Note to the whole fleet')).toBeNull();
  await commit(0);
  live();

  expect((await field()).value).toBe('');
  expect(screen.getByRole('button', { name: 'Send note' })).toBeDisabled();
  expect(await screen.findAllByText('Stay together.')).toHaveLength(1);
  expect(stored).toHaveLength(1);
});

// Review R2-2 (probe G), red first: the notice's own path. The member presses Send note again as the notice says,
// and that replay's committed reply lands while the link is down again. The draft is cleared, so the promise that the
// note will not post twice holds: one request id, one stored note.
it('keeps the notice\'s promise when the resend\'s committed reply lands while the panel is hidden', async () => {
  await uncertainDuringHold();
  live();
  await pressSend(2);
  offline();
  await commit(1);
  live();

  expect((await field()).value).toBe('');
  expect(screen.getByRole('button', { name: 'Send note' })).toBeDisabled();
  expect(sendIds()[1]).toBe(sendIds()[0]);
  expect(await screen.findAllByText('Stay together.')).toHaveLength(1);
  expect(stored).toHaveLength(1);
});

// Review R2-2, red first: once the panel is back, the member may edit the draft while the earlier send is still in
// flight. That send's committed reply then clears nothing the member wrote since: the new text stays.
it('keeps a draft edited after the panel returned when the earlier note\'s committed reply lands', async () => {
  await typeAndSend();
  offline();
  live();
  fireEvent.change(await field(), { target: { value: 'A second thought.' } });
  await commit(0);

  expect((await field()).value).toBe('A second thought.');
  expect(stored).toHaveLength(1);
});

// Review R2-3 (probe H), red first: while an uncertain note is kept, the service refuses any other text for this
// audience until that note is sent again, so it cannot post twice. The member is told which note, in member words,
// never the developer line "An uncertain action is pending. Retry the exact action…".
// Round 2 (review N8): the quoted note ends the line, so a note with no closing punctuation does not run on into the
// next sentence.
it('names the kept note, in member words, when an edited draft is refused while that note may not have been sent', async () => {
  await uncertainDuringHold();
  live();
  fireEvent.change(await field(), { target: { value: 'Stay together!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));

  expect(await screen.findByText('Your last note may not have been sent. Send it again unchanged before a new note; ' +
    'it will not post twice. It read: “Stay together.”')).toBeVisible();
  expect(screen.queryByText(/uncertain|exact action|group/i)).toBeNull();
  expect(pending).toHaveLength(1);
});

// Review R2-3 and the 0.6.1 follow-up, red first: on a live panel (no tab return), a note whose reply is lost in
// transport says so in member words rather than "The group action result is uncertain…", and the resend it asks for
// replays the same request id, so the note is stored once.
// Round 2 (review N8): "its reply was lost" could read as another member's reply, so the line says the fleet link
// dropped before the member's note was confirmed.
it('tells a member on a live panel that a note whose reply was lost may not have been sent, and the resend posts it once', async () => {
  await typeAndSend();
  await lose(0);

  expect(await screen.findByText('Note may not have been sent: the fleet link dropped before your note was confirmed. ' +
    'Press Send note again; it will not post twice.')).toBeVisible();
  expect((await field()).value).toBe('Stay together.');
  await pressSend(2);
  await commit(1);
  expect(sendIds()[1]).toBe(sendIds()[0]);
  expect(stored).toHaveLength(1);
  expect(await screen.findByText('Note sent.')).toBeVisible();
});

// Pin (lane mutant R2-2-AUDIENCE-ANY): a note's committed reply clears its draft only for the audience it was sent
// to. After a move, the same words typed for the new part are a new, unsent note, and stay.
it('keeps the same words typed in a new part of the fleet when the old part\'s note commits after the move', async () => {
  await typeAndSend();
  act(() => {
    const { me } = useSessionStore.getState();
    useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-3' } as never });
  });
  fireEvent.change(await field(), { target: { value: 'Stay together.' } });
  await commit(0);

  expect((await field()).value).toBe('Stay together.');
});

// N1 of the 0.6.2 risk review (probes K1 and K2): the kept note lives as long as its draft. The draft belongs to the
// audience, and a member's role ending (or their placement changing) does not change the audience, so it does not drop
// the note's kept attempt, nor stop its committed reply from clearing the draft. The server accepts a note from an ended
// role (it checks membership and placement), so a fresh request id here would post the note twice.
function endRole() {
  act(() => {
    const { me } = useSessionStore.getState();
    useSessionStore.setState({ me: { ...me!, replacementStatus: 'awaiting-re-role' } as never });
  });
}

it('keeps the note\'s promise when the member\'s role ends after its reply was lost: the resend posts it once', async () => {
  await typeAndSend();
  await lose(0);
  endRole();
  expect((await field()).value).toBe('Stay together.');
  await pressSend(2);
  await commit(1);
  expect(sendIds()[1]).toBe(sendIds()[0]);
  expect(stored.map((note) => note.text)).toEqual(['Stay together.']);
});

it('clears the draft of a note whose committed reply lands after the member\'s role ended, so it is stored once', async () => {
  await typeAndSend();
  endRole();
  await commit(0);
  await waitFor(async () => expect((await field()).value).toBe(''));
  expect(screen.getByRole('button', { name: 'Send note' })).toBeDisabled();
  expect(stored.map((note) => note.text)).toEqual(['Stay together.']);
});

// N9 of the 0.6.2 risk review (probe L2), red first: a committed-looking reply that does not confirm this note (here,
// under another request id) keeps the note's attempt and its draft. The member is told so in member words, never the
// service's developer line "The group action result is uncertain. Retry the exact action.", and the resend replays the
// same request id.
it('tells a member in member words that a note whose reply did not confirm it may not have been sent', async () => {
  await typeAndSend();
  await act(async () => { pending[0]!.resolve({ status: 'committed', groupId: 'fleet-2', messageId: 'someone-else' }); });

  expect(await screen.findByText('Note may not have been sent: the fleet link could not confirm it. ' +
    'Press Send note again; it will not post twice.')).toBeVisible();
  expect(screen.queryByText(/uncertain|exact action/i)).toBeNull();
  expect((await field()).value).toBe('Stay together.');
  await pressSend(2);
  expect(sendIds()[1]).toBe(sendIds()[0]);
});

// #666 (0.6.3), the 0.6.2 lane's follow-up 3, red first: a note whose committed reply lands while the panel is hidden
// (the fleet link dropped, no tab return) clears its draft, and on return the panel says "Note sent." so the member
// knows the note went out rather than wondering why the draft is empty.
it('says "Note sent." on return when the note committed while the panel was hidden', async () => {
  await typeAndSend();
  offline();
  await commit(0);
  live();

  expect(await screen.findByText('Note sent.')).toBeVisible();
  expect((await field()).value).toBe('');
});

// #666 (0.6.3), the 0.6.2 review's N10 (note side), red first: a note the server answered with a failure that is never
// a refusal (an `internal` with an HTTP status) is not a dropped link. As for the P.D.F. relay, the line names the
// server and promises nothing about posting twice; the draft is kept and a retry in this panel replays the same request.
it('says the server reported a problem when a note fails on the server, and a retry here replays the same request', async () => {
  await typeAndSend();
  await act(async () => { pending[0]!.reject(Object.assign(new Error('INTERNAL [500]'), { code: 'functions/internal' })); });

  expect(await screen.findByText('Note may not have been sent: the server reported a problem. ' +
    'Your draft is kept; press Send note again to retry it.')).toBeVisible();
  expect(screen.queryByText(/will not post twice|fleet link/)).toBeNull();
  expect((await field()).value).toBe('Stay together.');
  await pressSend(2);
  await commit(1);
  expect(sendIds()[1]).toBe(sendIds()[0]);
  expect(await screen.findByText('Note sent.')).toBeVisible();
});

// Pin (lane mutant 666-NOTE-SENT-ANY-AUDIENCE): "Note sent." on return belongs to the audience the note went to. A
// member moved to another part of the fleet while the panel was hidden does not read it there.
it('does not say "Note sent." on return in another part of the fleet', async () => {
  await typeAndSend();
  offline();
  await commit(0);
  act(() => {
    const { me } = useSessionStore.getState();
    useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-3' } as never });
  });
  live();

  expect(await field()).toBeVisible();
  expect(screen.queryByText('Note sent.')).toBeNull();
});
