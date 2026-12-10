// #666 (0.6.2), N3 of the 0.6.1 risk review: a P.D.F. news relay the server committed is relayed, whatever the view
// did while its reply was in flight. The real panel and the real fleet group service, on an in-memory transport that,
// like the server's command receipt, stores a relay once per request id. Each relay stays pending until the test
// releases its committed reply.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { readSessionDraft } from '@/lib/sessionDraftStorage';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfNewsRelayPanel from './PdfNewsRelayPanel';

const COLONEL = 'refinery-124-pdf-colonel';
let transport: InMemoryCommandTransport;
let replies: (() => void)[] = [];
const stored: { requestId: string; groupId: string; text: string }[] = [];
const storedDraft = (groupId: string) => readSessionDraft({ kind: 'pdf-news-relay-draft', sessionId: 's1', uid: 'colonel',
  scope: groupId }, (value) => typeof value === 'string' ? value : null);

beforeEach(() => {
  sessionStorage.clear();
  stored.length = 0; replies = [];
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'relayPdfColonelNews') throw Object.assign(new Error(`unexpected ${callable}`), { code: 'functions/unimplemented' });
    const requestId = payload.requestId as string;
    const groupId = payload.expectedGroupId as string;
    if (!stored.some((relay) => relay.requestId === requestId)) stored.push({ requestId, groupId, text: payload.text as string });
    return new Promise((resolve) => {
      replies.push(() => resolve({ status: 'committed', groupId, messageId: requestId, handedToPress: payload.handToPress }));
    });
  });
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 2, pressEnabled: true,
      createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z' } as never,
    { uid: 'colonel', sessionId: 's1', displayName: 'PDF Colonel', role: 'player', seatId: COLONEL, assignedRoleId: COLONEL,
      activeConsoleRoleId: COLONEL, fleetGroupId: 'fleet-2', joinedAt: '2026-11-05T00:00:00.000Z' } as never,
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

function renderPanel() {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}><PdfNewsRelayPanel enabled /></CommandClientContext.Provider>);
}
async function relay(text: string) {
  const user = userEvent.setup();
  renderPanel();
  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), text);
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));
  await waitFor(() => expect(replies).toHaveLength(1));
}
function moveTo(groupId: string) {
  act(() => {
    const { me } = useSessionStore.getState();
    useSessionStore.setState({ me: { ...me!, fleetGroupId: groupId } as never });
  });
}

it('counts a committed relay as relayed when the fleet link drops before its reply lands, so it is stored once', async () => {
  await relay('Outer marker clear.');
  act(() => { useSessionStore.getState().setConnection('offline'); });
  await act(async () => { replies[0]!(); });

  expect(await screen.findByText('Relayed to the whole fleet. Not handed to the Press.')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toHaveValue('');
  expect(storedDraft('fleet-2')).toBeNull();
  act(() => { useSessionStore.getState().setConnection('live'); });
  expect(screen.getByRole('button', { name: 'Relay to the whole fleet' })).toBeDisabled();
  expect(stored).toHaveLength(1);
});

it('forgets the kept draft of a committed relay whose reply lands after the Colonel moved, so returning cannot relay it twice', async () => {
  await relay('Outer marker clear.');
  moveTo('fleet-3');
  await act(async () => { replies[0]!(); });
  moveTo('fleet-2');

  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toHaveValue('');
  expect(storedDraft('fleet-2')).toBeNull();
  expect(screen.getByRole('button', { name: 'Relay to the whole fleet' })).toBeDisabled();
  expect(stored).toEqual([expect.objectContaining({ groupId: 'fleet-2', text: 'Outer marker clear.' })]);
});

// Review N3, red first: a Colonel who left and came back while the relay was in flight may edit the restored draft.
// The earlier relay's committed reply then clears nothing written since, whether it lands in that group or elsewhere.
it('keeps a relay draft edited since the relay left when its committed reply lands back in the same group', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  moveTo('fleet-3');
  moveTo('fleet-2');
  const field = screen.getByRole('textbox', { name: 'News for the whole fleet' });
  await user.clear(field);
  await user.type(field, 'Inner marker clear.');
  await act(async () => { replies[0]!(); });

  expect(field).toHaveValue('Inner marker clear.');
  expect(storedDraft('fleet-2')).toBe('Inner marker clear.');
});

it('keeps a group\'s relay draft edited since the relay left when its committed reply lands after the Colonel moved again', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  moveTo('fleet-3');
  moveTo('fleet-2');
  const field = screen.getByRole('textbox', { name: 'News for the whole fleet' });
  await user.clear(field);
  await user.type(field, 'Inner marker clear.');
  moveTo('fleet-3');
  await act(async () => { replies[0]!(); });

  expect(storedDraft('fleet-2')).toBe('Inner marker clear.');
});
