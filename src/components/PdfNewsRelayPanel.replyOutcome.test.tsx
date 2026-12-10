// #666 (0.6.2): what a P.D.F. news relay's reply decides, from the 0.6.2 risk review's probes R2, R3 and R5. The real
// panel and the real fleet group service run on an in-memory transport that, like the server's command receipt, stores
// a relay once per request id. Each relay stays pending until the test loses it, refuses it or releases a reply.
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
type Reply = { requestId: string; groupId: string; handToPress: boolean; resolve: (value: unknown) => void;
  reject: (error: unknown) => void };
let replies: Reply[] = [];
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
    return new Promise((resolve, reject) => {
      replies.push({ requestId, groupId, handToPress: payload.handToPress as boolean, resolve, reject });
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

const panel = () => <CommandClientContext.Provider value={createCommandClient(transport)}><PdfNewsRelayPanel enabled /></CommandClientContext.Provider>;
const box = () => screen.getByRole('textbox', { name: 'News for the whole fleet' }) as HTMLTextAreaElement;
const button = () => screen.getByRole('button', { name: /^Relay to the whole fleet$|^Relaying/ });
const relayed = () => screen.queryByText(/^Relayed to/) !== null;
async function relay(text: string) {
  const user = userEvent.setup();
  const view = render(panel());
  await user.type(box(), text);
  await user.click(button());
  await waitFor(() => expect(replies).toHaveLength(1));
  return view;
}
async function pressRelay(expected: number) {
  await userEvent.setup().click(button());
  await waitFor(() => expect(replies).toHaveLength(expected));
}
const lose = (index: number) => act(async () => {
  replies[index]!.reject(Object.assign(new Error('network'), { code: 'functions/unavailable' }));
});
const reply = (index: number, change: Record<string, unknown> = {}) => act(async () => {
  const pending = replies[index]!;
  pending.resolve({ status: 'committed', groupId: pending.groupId, messageId: pending.requestId,
    handedToPress: pending.handToPress, ...change });
});

// N6 of the 0.6.2 risk review (probe R3): the relay draft is kept in the tab's session storage, so leaving the console
// and coming back restores it. Its kept attempt now lives as long, so relaying the restored draft replays the same
// request id and the news is stored once.
it('replays a relay whose reply was lost under its own request id after the panel is left and reopened', async () => {
  const view = await relay('Outer marker clear.');
  await lose(0);
  view.unmount();
  render(panel());
  expect(box().value).toBe('Outer marker clear.');
  await pressRelay(2);
  await reply(1);

  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  expect(stored.map((relay) => relay.text)).toEqual(['Outer marker clear.']);
  expect(relayed()).toBe(true);
  expect(box().value).toBe('');
  expect(storedDraft('fleet-2')).toBeNull();
});

// N9 of the 0.6.2 risk review (probe R2), red first: a relay the fleet link could not confirm, or a different relay
// refused while that one is kept, is explained in member words, never the service's developer lines ("The group
// action result is uncertain…", "An uncertain action is pending…"). The draft stays either way.
it('tells the Colonel in member words that a relay whose reply was lost may not have been relayed', async () => {
  await relay('Outer marker clear.');
  await lose(0);

  expect(await screen.findByRole('alert')).toHaveTextContent('News may not have been relayed: the fleet link dropped before ' +
    'it was confirmed. Press Relay again; it will not be relayed twice. Your draft is kept.');
  expect(box().value).toBe('Outer marker clear.');
});

it('tells the Colonel in member words that a relay whose reply did not confirm it may not have been relayed', async () => {
  await relay('Outer marker clear.');
  await reply(0, { messageId: 'someone-else' });

  expect(await screen.findByRole('alert')).toHaveTextContent('News may not have been relayed: the fleet link could not ' +
    'confirm it. Press Relay again; it will not be relayed twice. Your draft is kept.');
  expect(box().value).toBe('Outer marker clear.');
});

it('names the kept relay in member words when different news is refused while that relay may not have been relayed', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  await lose(0);
  await user.type(box(), ' Hold.');
  await user.click(button());

  expect(await screen.findByRole('alert')).toHaveTextContent('Your last news may not have been relayed. Relay it again ' +
    'unchanged, with the same Press choice, before new news; it will not be relayed twice. It read: “Outer marker clear.”');
  expect(screen.queryByText(/uncertain|exact action/i)).toBeNull();
  expect(replies).toHaveLength(1);
});

// Pins from the 0.6.2 risk review (N4, probes R2 and R5): the relay skips the post-commit guard, so the reply check
// alone decides "relayed". A committed-looking reply for another part of the fleet, or under another request id, is
// not relayed: the draft stays, in the box and in storage, and the resend replays the same request id. Mutants
// V-RELAY-GROUP and V-RELAY-ID survived without these.
it.each([
  ['for another part of the fleet', { groupId: 'fleet-9' }],
  ['under another request id', { messageId: 'group-someone-else' }],
])('does not count a committed-looking relay reply %s as relayed', async (_case, change) => {
  await relay('First news.');
  await reply(0, change);

  expect(await screen.findByRole('alert')).toBeVisible();
  expect(relayed()).toBe(false);
  expect(box().value).toBe('First news.');
  expect(storedDraft('fleet-2')).toBe('First news.');
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
});

it('keeps the draft of a relay the server refused, with no relayed notice', async () => {
  await relay('First news.');
  await act(async () => { replies[0]!.reject(Object.assign(new Error('denied'), { code: 'functions/permission-denied' })); });

  expect(await screen.findByRole('alert')).toBeVisible();
  expect(relayed()).toBe(false);
  expect(box().value).toBe('First news.');
  expect(storedDraft('fleet-2')).toBe('First news.');
});

// Pin (mutant N6-NO-SCOPE): the relay's kept attempt belongs to its own draft scope. After a lost relay in one part of
// the fleet, news written in another part goes out under its own request id, not refused as pending; back in the first
// part, its restored draft still replays the first request id.
it('keeps a lost relay\'s attempt to its own part of the fleet: news in another part goes out under its own id', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  await lose(0);
  act(() => { const { me } = useSessionStore.getState(); useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-3' } as never }); });
  await user.type(box(), 'Inner marker clear.');
  await pressRelay(2);
  await reply(1);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
  expect(relayed()).toBe(true);

  act(() => { const { me } = useSessionStore.getState(); useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-2' } as never }); });
  expect(box().value).toBe('Outer marker clear.');
  await pressRelay(3);
  expect(replies[2]!.requestId).toBe(replies[0]!.requestId);
});

// R2-c of the 0.6.2 round-2 re-check (probe S8), red first: a relay the server answered with a failure that is never a
// refusal (here `internal` with the server's own message, not the SDK's status-0 network signature) keeps its attempt
// only while this panel stays open, as it did before round 2. The member is not told the fleet link dropped, a retry
// here replays the same request id, and after leaving and coming back new news goes out.
const serverFailure = (index: number) => act(async () => {
  replies[index]!.reject(Object.assign(new Error('INTERNAL [500]'), { code: 'functions/internal' }));
});

it('keeps a relay the server answered with a failure only while the panel stays open, without blaming the fleet link', async () => {
  const user = userEvent.setup();
  const view = await relay('Outer marker clear.');
  await serverFailure(0);
  expect(await screen.findByRole('alert')).toHaveTextContent('News may not have been relayed: the server reported a problem. ' +
    'Your draft is kept; press Relay again to retry it.');
  expect(screen.queryByText(/fleet link/i)).toBeNull();
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  await serverFailure(1);

  view.unmount();
  render(panel());
  await user.clear(box());
  await user.type(box(), 'New news.');
  await pressRelay(3);
  expect(replies[2]!.requestId).not.toBe(replies[0]!.requestId);
  await reply(2);
  expect(relayed()).toBe(true);
});

// R2-d of the 0.6.2 round-2 re-check (probe S7), red first: a kept relay restored after the panel is left and reopened
// brings back its Press choice with its text, so Relay as shown replays it under the same request id.
it('restores the Press tick with a kept relay after the panel is left and reopened', async () => {
  const user = userEvent.setup();
  const view = render(panel());
  await user.type(box(), 'Outer marker clear.');
  await user.click(screen.getByRole('checkbox', { name: 'Also hand to the Press' }));
  await pressRelay(1);
  await lose(0);
  view.unmount();
  render(panel());

  expect(screen.getByRole('checkbox', { name: 'Also hand to the Press' })).toBeChecked();
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  expect(replies[1]!.handToPress).toBe(true);
  await reply(1);
  expect(stored.map((relay) => relay.text)).toEqual(['Outer marker clear.']);
  expect(screen.getByRole('checkbox', { name: 'Also hand to the Press' })).not.toBeChecked();
});

// Pins (round-2 re-check R2-b, probes S1 and S2): the relay's kept attempt belongs to its session and its member, as
// well as its part of the fleet. Holder keys of the group alone, session and group, or member and group survived the
// relay cohort without these.
function becomeIdentity(sessionId: string, uid: string) {
  act(() => {
    useSessionStore.getState().setIdentity(
      { id: sessionId, name: 'Table', joinCode: '4821', phase: 'active', currentTurn: 2, pressEnabled: true,
        createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z' } as never,
      { uid, sessionId, displayName: 'PDF Colonel', role: 'player', seatId: COLONEL, assignedRoleId: COLONEL,
        activeConsoleRoleId: COLONEL, fleetGroupId: 'fleet-2', joinedAt: '2026-11-05T00:00:00.000Z' } as never,
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });
}

it('keeps a lost relay to its own session: news in another session goes out under its own id, and back home it replays', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  await lose(0);
  becomeIdentity('s2', 'colonel');
  await user.clear(box());
  await user.type(box(), 'Inner marker clear.');
  await pressRelay(2);
  await reply(1);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
  expect(relayed()).toBe(true);

  becomeIdentity('s1', 'colonel');
  expect(box().value).toBe('Outer marker clear.');
  await pressRelay(3);
  expect(replies[2]!.requestId).toBe(replies[0]!.requestId);
});

it('keeps a lost relay to its own member: another member on the same tab relays the same words under their own id', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  await lose(0);
  becomeIdentity('s1', 'colonel-2');
  await user.clear(box());
  await user.type(box(), 'Outer marker clear.');
  await pressRelay(2);
  await reply(1);

  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
  expect(relayed()).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
});

// Pin (R2-c's boundary): the Functions SDK reports a dropped connection as `internal` with HTTP status 0, its message
// ending "[0]". That is the fleet link, not the server, so the relay keeps N6's page-long hold: after leaving and
// coming back, the restored draft replays the same request id.
it('keeps the page-long hold for a relay whose connection dropped (the SDK\'s internal with status 0)', async () => {
  const view = await relay('Outer marker clear.');
  await act(async () => { replies[0]!.reject(Object.assign(new Error('internal [0]'), { code: 'functions/internal' })); });
  expect(await screen.findByRole('alert')).toHaveTextContent(/^News may not have been relayed: the fleet link dropped/);
  view.unmount();
  render(panel());
  await pressRelay(2);

  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
});

// Pin (mutant R2D-NO-FORGET): once the kept Press relay is relayed, its Press choice is forgotten with it, so leaving
// the console and coming back shows the Press tick off, its default.
it('forgets a kept relay\'s Press choice once it is relayed, so a later remount shows the Press tick off', async () => {
  const user = userEvent.setup();
  const view = render(panel());
  await user.type(box(), 'Outer marker clear.');
  await user.click(screen.getByRole('checkbox', { name: 'Also hand to the Press' }));
  await pressRelay(1);
  await lose(0);
  await pressRelay(2);
  await reply(1);
  view.unmount();
  render(panel());

  expect(screen.getByRole('checkbox', { name: 'Also hand to the Press' })).not.toBeChecked();
});

// R3-2 of the 0.6.2 round-3 re-check (probe P1), red first: a relay the server answered with a failure is held by this
// panel only. If the member retries it here and the fleet link then drops, the attempt goes back to N6's page-long
// hold, so after leaving and coming back the restored draft replays the same request id and is relayed once.
it('returns a panel-held relay to the page-long hold when a retry\'s fleet link drops, so a remount relays it once', async () => {
  const view = await relay('Outer marker clear.');
  await serverFailure(0);
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  await lose(1);
  expect(await screen.findByRole('alert')).toHaveTextContent(/^News may not have been relayed: the fleet link dropped/);
  view.unmount();
  render(panel());
  expect(box().value).toBe('Outer marker clear.');
  await pressRelay(3);
  await reply(2);

  expect(replies[2]!.requestId).toBe(replies[0]!.requestId);
  expect(stored.map((relay) => relay.text)).toEqual(['Outer marker clear.']);
  expect(relayed()).toBe(true);
});

// Pin (round-3 re-check R3-a, probe S8d; reviewer mutant R3-PANELHOLD-NOSCOPE): a relay held by the panel after a
// server failure belongs to its own part of the fleet. After a move, news there goes out under its own id instead of
// being refused as pending; back home, the restored draft goes out under a new id, as after a remount.
it('keeps a panel-held relay to its own part of the fleet: news there goes out, and back home the draft gets a new id', async () => {
  const user = userEvent.setup();
  await relay('Outer marker clear.');
  await serverFailure(0);
  act(() => { const { me } = useSessionStore.getState(); useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-3' } as never }); });
  await user.type(box(), 'Fleet three news.');
  await pressRelay(2);
  await reply(1);
  expect(replies[1]!.groupId).toBe('fleet-3');
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
  expect(relayed()).toBe(true);

  act(() => { const { me } = useSessionStore.getState(); useSessionStore.setState({ me: { ...me!, fleetGroupId: 'fleet-2' } as never }); });
  expect(box().value).toBe('Outer marker clear.');
  await pressRelay(3);
  expect(replies[2]!.requestId).not.toBe(replies[0]!.requestId);
});

// Pin (lane mutant R4-REHOLD-UNCERTAIN-ONLY): a retry of a panel-held relay whose reply cannot be confirmed may have
// been relayed too, so it also goes back to the page-long hold, and after a remount the restored draft replays its id.
it('returns a panel-held relay to the page-long hold when a retry\'s reply cannot be confirmed, so a remount relays it once', async () => {
  const view = await relay('Outer marker clear.');
  await serverFailure(0);
  await pressRelay(2);
  await reply(1, { messageId: 'someone-else' });
  expect(await screen.findByRole('alert')).toHaveTextContent(/^News may not have been relayed: the fleet link could not confirm/);
  view.unmount();
  render(panel());
  await pressRelay(3);
  await reply(2);

  expect(replies[2]!.requestId).toBe(replies[0]!.requestId);
  expect(stored.map((relay) => relay.text)).toEqual(['Outer marker clear.']);
  expect(relayed()).toBe(true);
});

// Pin (lane mutant R4-REHOLD-ANY-FAILURE): refusing new text while a panel-held relay is kept does not move that relay
// to the page-long hold; it still ends with the panel, so after a remount the new news goes out under its own id.
it('keeps a panel-held relay with the panel when new text is refused, so after a remount the new news goes out', async () => {
  const user = userEvent.setup();
  const view = await relay('Outer marker clear.');
  await serverFailure(0);
  await user.clear(box());
  await user.type(box(), 'New news.');
  await user.click(button());
  expect(await screen.findByRole('alert')).toHaveTextContent(/^Your last news may not have been relayed/);
  expect(replies).toHaveLength(1);
  view.unmount();
  render(panel());
  expect(box().value).toBe('New news.');
  await pressRelay(2);
  await reply(1);

  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
  expect(relayed()).toBe(true);
});
