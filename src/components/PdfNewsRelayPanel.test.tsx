import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { readSessionDraft, writeSessionDraft } from '@/lib/sessionDraftStorage';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfNewsRelayPanel from './PdfNewsRelayPanel';
import FleetGroupPanel from './FleetGroupPanel';
import { renderedCurrentGroupMessageMatches } from '../../scripts/pc10-specialist-gameplay.mjs';

let transport: InMemoryCommandTransport;

function renderPanel() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PdfNewsRelayPanel enabled />
  </CommandClientContext.Provider>);
}

function relayed(): readonly Readonly<Record<string, unknown>>[] {
  return transport.calls.filter((call) => call.callable === 'relayPdfColonelNews').map((call) => call.payload);
}

const COLONEL = 'refinery-124-pdf-colonel';
// The relay draft uses the shared per-tab session draft helper, one draft per fleet group.
const relayScope = (groupId = 'fleet-2') =>
  ({ kind: 'pdf-news-relay-draft', sessionId: 's1', uid: 'colonel', scope: groupId });
const storedDraft = (groupId?: string) =>
  readSessionDraft(relayScope(groupId), (value) => typeof value === 'string' ? value : null);

function seed(sessionPatch: Record<string, unknown> = {}, mePatch: Record<string, unknown> = {}): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 2, pressEnabled: true,
      createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z', ...sessionPatch } as never,
    { uid: 'colonel', sessionId: 's1', displayName: 'PDF Colonel', role: 'player',
      seatId: COLONEL, assignedRoleId: COLONEL, activeConsoleRoleId: COLONEL, fleetGroupId: 'fleet-2',
      joinedAt: '2026-11-05T00:00:00.000Z', ...mePatch } as never,
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  sessionStorage.clear();
  // The in-memory server commits each relay to the requested group and echoes its request id.
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed',
    groupId: payload.expectedGroupId, messageId: payload.requestId, handedToPress: payload.handToPress }));
  seed();
});

it('relays to the current group only, with the Press hand-off off by default', async () => {
  const user = userEvent.setup();
  renderPanel();

  const panel = screen.getByRole('region', { name: 'P.D.F. Colonel news relay' });
  const handOff = screen.getByRole('checkbox', { name: 'Also hand to the Press' });
  expect(handOff).not.toBeChecked();
  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), 'Outer marker clear.');
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));

  expect(relayed()).toEqual([expect.objectContaining({ expectedGroupId: 'fleet-2', text: 'Outer marker clear.', handToPress: false })]);
  expect(await screen.findByRole('status')).toHaveTextContent('Relayed to your part of the fleet. Not handed to the Press.');
  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toHaveValue('');
  expect(storedDraft()).toBeNull();
  expect(panel).toBeVisible();
});

// Table parity (A3): the relay names the reader's part by its ships, not "fleet-2".
it('names the part the relay reaches by its ships', () => {
  seed({ activeVesselIds: ['aegis', 'dione', 'refinery-124', 'shepherd'], fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['refinery-124', 'shepherd'] } });
  renderPanel();

  const panel = screen.getByRole('region', { name: 'P.D.F. Colonel news relay' });
  expect(panel).toHaveTextContent('Relay news to your part of the fleet (Refinery 124 and Shepherd) outside Wolf attacks.');
  expect(panel).not.toHaveTextContent('fleet-2');
});

// #655 m3: beside the part's name the relay says where replies appear in the same
// words, not "the fleet group panel" (docs/PLAYER_COPY_LEXICON.md).
it('says replies appear in the notes of the reader\'s part, in the words of its part name', () => {
  seed({ activeVesselIds: ['aegis', 'dione', 'refinery-124', 'shepherd'], fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['refinery-124', 'shepherd'] } });
  renderPanel();

  const panel = screen.getByRole('region', { name: 'P.D.F. Colonel news relay' });
  expect(panel).toHaveTextContent('Replies appear in your part of the fleet’s notes.');
  expect(panel).not.toHaveTextContent('fleet group panel');
});

it('hands only this relay to the Press when the Colonel explicitly chooses it, then resets the choice', async () => {
  const user = userEvent.setup();
  renderPanel();

  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), 'Convoy re-forming.');
  await user.click(screen.getByRole('checkbox', { name: 'Also hand to the Press' }));
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));

  expect(relayed()).toEqual([expect.objectContaining({ text: 'Convoy re-forming.', handToPress: true })]);
  expect(await screen.findByRole('status'))
    .toHaveTextContent('Relayed to your part of the fleet. Handed to the Press; the Press decides whether to publish it.');
  expect(screen.getByRole('checkbox', { name: 'Also hand to the Press' })).not.toBeChecked();
});

it('hides the Press hand-off while the Press is not enabled', async () => {
  const user = userEvent.setup();
  seed({ pressEnabled: false });
  renderPanel();

  expect(screen.queryByRole('checkbox', { name: 'Also hand to the Press' })).not.toBeInTheDocument();
  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), 'Hold position.');
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));
  expect(relayed()).toEqual([expect.objectContaining({ text: 'Hold position.', handToPress: false })]);
});

it('keeps an unsent draft in this tab across a remount and after a rejected relay', async () => {
  const user = userEvent.setup();
  const { unmount } = renderPanel();
  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), 'Draft before reselect.');
  expect(storedDraft()).toBe('Draft before reselect.');
  unmount();

  renderPanel();
  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toHaveValue('Draft before reselect.');
  transport.handle(() => {
    throw Object.assign(new Error('relay blocked: wolf-attack attack-4 holds fleet-2'), { code: 'functions/failed-precondition' });
  });
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));
  expect(await screen.findByRole('alert'))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
  expect(screen.queryByText(/attack-4/)).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toHaveValue('Draft before reselect.');
});

it('does not show another group’s draft after the Colonel moves to a different fleet group', async () => {
  writeSessionDraft(relayScope(), 'Only for fleet-2.');
  seed({}, { fleetGroupId: 'fleet-3' });
  renderPanel();

  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toHaveValue('');
  expect(storedDraft()).toBe('Only for fleet-2.');
});

it('hides but keeps each group draft when the Colonel switches group, and restores it on return', async () => {
  const user = userEvent.setup();
  renderPanel();
  const text = () => screen.getByRole('textbox', { name: 'News for the whole fleet' });
  await user.type(text(), 'Fleet two only.');

  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: 'fleet-3' }));
  expect(text()).toHaveValue('');
  await user.type(text(), 'Fleet three only.');
  expect(storedDraft('fleet-2')).toBe('Fleet two only.');
  expect(storedDraft('fleet-3')).toBe('Fleet three only.');

  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: 'fleet-2' }));
  expect(text()).toHaveValue('Fleet two only.');
  expect(relayed()).toEqual([]);
});

it('does not relay while the connection or server snapshot is stale', () => {
  useSessionStore.getState().setConnection('offline');
  renderPanel();

  expect(screen.getByRole('status')).toHaveTextContent(/reconnect/i);
  expect(screen.getByRole('button', { name: 'Relay to the whole fleet' })).toBeDisabled();
  expect(relayed()).toEqual([]);
});

it.each([
  ['another Refinery role', { activeConsoleRoleId: 'refinery-124-engineer' }],
  ['a GM', { role: 'gm' }],
  ['a player without a current fleet group', { fleetGroupId: undefined }],
])('renders nothing for %s', async (_label, patch) => {
  seed({}, patch);
  renderPanel();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'P.D.F. Colonel news relay' })).not.toBeInTheDocument());
});

// #645 round 3: the Colonel relays to the whole fleet, or to their part of it while it is split.
it('names the relay audience as the whole fleet, or the Colonel’s part while the fleet is split', () => {
  const { unmount } = renderPanel();
  expect(screen.getByRole('textbox', { name: 'News for the whole fleet' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Relay to the whole fleet' })).toBeInTheDocument();
  unmount();
  seed({ fleetPartitionRevision: 1, activeVesselIds: ['aegis', 'refinery-124', 'shepherd'],
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['refinery-124', 'shepherd'], craftIds: [] } });
  renderPanel();
  expect(screen.getByRole('textbox', { name: 'News for your part of the fleet' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Relay to your part of the fleet' })).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/fleet group/i);
});

// #645 (0.5.99): the composed runner reads the committed relay as the console renders it today: the
// relay notice, then the Colonel's own note once in the fleet notes. Its old matcher waited for a
// retired "fleet group" notice and a message list the relay panel no longer has.
it('lets the composed runner recognise a committed relay and the Colonel\'s own fleet note', async () => {
  const user = userEvent.setup();
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PdfNewsRelayPanel enabled />
    <FleetGroupPanel groupId="fleet-2" actorUid="colonel" draft="" busy={false} notice="" partShipIds={null}
      notes={[{ id: 'relay-1', actorUid: 'colonel', text: 'Outer marker clear.', sentAt: '2026-11-05T01:00:00.000Z' }]}
      onDraft={() => undefined} onSend={() => undefined} onRefresh={() => undefined} />
  </CommandClientContext.Provider>);
  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), 'Outer marker clear.');
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));
  await screen.findByText(/^Relayed to /);
  // jsdom lays nothing out, so every rendered element reports one box, as a visible one does in the browser.
  const boxes = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    const nodes = [...document.body.querySelectorAll('*')];
    expect(renderedCurrentGroupMessageMatches(nodes, 'Outer marker clear.')).toBe(true);
    expect(renderedCurrentGroupMessageMatches(nodes, 'Some other note.')).toBe(false);
  } finally {
    boxes.mockRestore();
  }
});

// #645 (0.5.99 round 2): the confirmation names the audience the field and button named.
it('confirms a relay to the whole fleet, or to the Colonel\'s part while the fleet is split', async () => {
  const user = userEvent.setup();
  const first = renderPanel();
  await user.type(screen.getByRole('textbox', { name: 'News for the whole fleet' }), 'Outer marker clear.');
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/^Relayed to the whole fleet\. Not handed to the Press\.$/);
  first.unmount();

  seed({ activeVesselIds: ['aegis', 'dione', 'refinery-124', 'shepherd'], fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['refinery-124', 'shepherd'] } });
  renderPanel();
  await user.type(screen.getByRole('textbox', { name: 'News for your part of the fleet' }), 'Hold here.');
  await user.click(screen.getByRole('button', { name: 'Relay to your part of the fleet' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/^Relayed to your part of the fleet\. Not handed to the Press\.$/);
});
