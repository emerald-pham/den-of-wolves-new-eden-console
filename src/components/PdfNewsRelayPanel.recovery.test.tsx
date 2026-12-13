// #666 (0.6.3): the relay edges the 0.6.2 risk review left for this batch. Edge (c) is its round-4 probes E2, E3 and E4
// (a retry of a relay the server answered with a failure, still out when the member leaves or moves); edge (a) is a page
// reload; edge (b) is a remount while a relay is in flight (probe S6b); R3-c is probe KP8 (the facilitator closes the
// Press while a Press relay is kept). The real panel and the real fleet group service run on an in-memory transport
// that, like the server's command receipt, stores a relay once per request id. A reload is a new transport on the same
// in-memory server, with the tab's session storage kept: the page's memory is gone, the tab's storage is not.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfNewsRelayPanel from './PdfNewsRelayPanel';

const COLONEL = 'refinery-124-pdf-colonel';
const NEWS = 'Outer marker clear.';
type Reply = { requestId: string; groupId: string; handToPress: boolean; resolve: (value: unknown) => void;
  reject: (error: unknown) => void };
let replies: Reply[] = [];
const stored: { requestId: string; groupId: string; text: string; handToPress: boolean }[] = [];
let transport: InMemoryCommandTransport;

/** A page's transport on the shared in-memory server; a new one is a new page (a reload). */
function newPage() {
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'relayPdfColonelNews') throw Object.assign(new Error(`unexpected ${callable}`), { code: 'functions/unimplemented' });
    const requestId = payload.requestId as string;
    const groupId = payload.expectedGroupId as string;
    const handToPress = payload.handToPress as boolean;
    if (!stored.some((relay) => relay.requestId === requestId)) stored.push({ requestId, groupId, text: payload.text as string, handToPress });
    return new Promise((resolve, reject) => { replies.push({ requestId, groupId, handToPress, resolve, reject }); });
  });
}

beforeEach(() => {
  sessionStorage.clear();
  stored.length = 0; replies = [];
  newPage();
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
const pressBox = () => screen.getByRole('checkbox', { name: 'Also hand to the Press' }) as HTMLInputElement;
const relayed = () => screen.queryByText(/^Relayed to/) !== null;
const storedTexts = () => stored.map((relay) => relay.text);
async function relay(text: string, handToPress = false) {
  const user = userEvent.setup();
  const view = render(panel());
  await user.type(box(), text);
  if (handToPress) await user.click(pressBox());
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
/** The SDK's dropped connection: `internal` with status 0, a link failure. */
const linkDrops = (index: number) => act(async () => {
  replies[index]!.reject(Object.assign(new Error('internal [0]'), { code: 'functions/internal' }));
});
/** The function answered 500: a failure the server answered, never a refusal. */
const serverFails = (index: number) => act(async () => {
  replies[index]!.reject(Object.assign(new Error('INTERNAL [500]'), { code: 'functions/internal' }));
});
const refuses = (index: number, message = 'The Press is not enabled. Relay without the Press hand-off.') => act(async () => {
  replies[index]!.reject(Object.assign(new Error(message), { code: 'functions/failed-precondition' }));
});
const commit = (index: number) => act(async () => {
  const pending = replies[index]!;
  pending.resolve({ status: 'committed', groupId: pending.groupId, messageId: pending.requestId, handedToPress: pending.handToPress });
});
function moveTo(groupId: string) {
  act(() => { const { me } = useSessionStore.getState(); useSessionStore.setState({ me: { ...me!, fleetGroupId: groupId } as never }); });
}
function setPress(enabled: boolean) {
  act(() => { const { session } = useSessionStore.getState(); useSessionStore.setState({ session: { ...session!, pressEnabled: enabled } as never }); });
}
/** A relay the server answered with a failure, then its retry from the same panel (same id), still out. */
async function retryAfterServerFailure() {
  const view = await relay(NEWS);
  await serverFails(0);
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  return view;
}

// Edge (c), probe E2: the member leaves during the retry and comes back before its link drops, then relays right after
// the drop with no render between. The retry is in the page-long hold from the moment it went out, so the press replays
// the same id and the news is stored once.
it('relays once when a retry after a server failure drops its link after the member left and came back (E2)', async () => {
  const view = await retryAfterServerFailure();
  view.unmount();
  render(panel());
  await linkDrops(1);
  await pressRelay(3);
  await commit(2);

  expect(replies[2]!.requestId).toBe(replies[0]!.requestId);
  expect(storedTexts()).toEqual([NEWS]);
  expect(relayed()).toBe(true);
});

// Edge (c), probe E3: back while the retry is still out, and Relay at once. The remounted panel joins the retry, as it
// does for a relay the page holds (S6a): the press sends nothing new, and the retry's commit clears the box. (The box
// stays editable, as the existing pin on a draft edited after a move back requires.)
it('joins a retry still out when the member comes back and presses Relay, and its commit clears the box (E3)', async () => {
  const view = await retryAfterServerFailure();
  view.unmount();
  render(panel());

  await userEvent.setup().click(button());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(replies).toHaveLength(2);
  await commit(1);
  expect(replies).toHaveLength(2);
  expect(storedTexts()).toEqual([NEWS]);
  expect(relayed()).toBe(true);
  expect(box().value).toBe('');
});

// Edge (c), probe E4: a move to another part of the fleet during the retry; its link drops; back home, Relay replays the
// same id.
it('relays once when a retry after a server failure drops its link while the member is in another part (E4)', async () => {
  await retryAfterServerFailure();
  moveTo('fleet-3');
  await linkDrops(1);
  moveTo('fleet-2');
  expect(box().value).toBe(NEWS);
  await pressRelay(3);
  await commit(2);

  expect(replies[2]!.requestId).toBe(replies[0]!.requestId);
  expect(storedTexts()).toEqual([NEWS]);
});

// Edge (b), probe S6b: a remount while the relay is in flight, with no press. The commit clears the remounted panel's
// box and its stored draft, so the text does not come back to be relayed a second time.
it('clears a remounted panel\'s box when the relay in flight commits, so it is relayed once (S6b)', async () => {
  const view = await relay(NEWS);
  view.unmount();
  render(panel());
  expect(box().value).toBe(NEWS);
  await commit(0);

  expect(box().value).toBe('');
  expect(relayed()).toBe(true);
  expect(button()).toBeDisabled();
  expect(storedTexts()).toEqual([NEWS]);
});

// Edge (a): a reload after the relay's reply was lost. The restored draft brings back its kept attempt and its Press
// choice, so Relay replays the same id with the Press hand-off and the news is stored once.
it('replays a lost relay under its own id, with its Press choice, after a page reload', async () => {
  const view = await relay(NEWS, true);
  await lose(0);
  view.unmount();
  newPage();
  render(panel());

  expect(box().value).toBe(NEWS);
  expect(pressBox()).toBeChecked();
  await pressRelay(2);
  await commit(1);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  expect(replies[1]!.handToPress).toBe(true);
  expect(storedTexts()).toEqual([NEWS]);
  expect(relayed()).toBe(true);
});

// Edge (a): a reload while the relay is still in flight (its reply never reaches the old page). The kept attempt was in
// the tab's storage before the request left, so the restored draft replays the same id.
it('replays a relay under its own id after a reload while it was in flight', async () => {
  const view = await relay(NEWS);
  view.unmount();
  newPage();
  render(panel());

  expect(box().value).toBe(NEWS);
  await pressRelay(2);
  await commit(1);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  expect(storedTexts()).toEqual([NEWS]);
});

// R3-c, probe KP8: the facilitator closes the Press while a Press relay is kept. The member can still relay the kept
// news with its kept choice: the panel shows that choice, ticked and fixed, and Relay replays the same id with the Press.
it('relays a kept Press relay with its Press choice after the Press is closed (KP8)', async () => {
  await relay(NEWS, true);
  await lose(0);
  setPress(false);

  expect(pressBox()).toBeChecked();
  expect(pressBox()).toBeDisabled();
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
  expect(replies[1]!.handToPress).toBe(true);
  await commit(1);
  expect(storedTexts()).toEqual([NEWS]);
  expect(relayed()).toBe(true);
});

// R3-c: if the kept Press relay was never relayed, the closed Press refuses it, which ends the kept attempt; the member
// can then relay the news without the Press under a new id.
it('lets the member relay without the Press once the closed Press refuses a kept Press relay (KP8)', async () => {
  await relay(NEWS, true);
  await lose(0);
  stored.length = 0; // the lost relay never reached the server
  setPress(false);
  await pressRelay(2);
  await refuses(1);
  stored.length = 0; // the closed Press refused the replay, so the server stored nothing

  expect(screen.queryByRole('checkbox', { name: 'Also hand to the Press' })).toBeNull();
  expect(box().value).toBe(NEWS);
  await pressRelay(3);
  expect(replies[2]!.requestId).not.toBe(replies[0]!.requestId);
  expect(replies[2]!.handToPress).toBe(false);
  await commit(2);
  expect(stored).toEqual([expect.objectContaining({ text: NEWS, handToPress: false })]);
});

// Pins for edge (a)'s stored attempt: it follows the page-long hold and the restored draft, nothing wider.
const attemptKeys = () => Object.keys(sessionStorage).filter((key) => key.startsWith('pc10:pdf-news-relay-attempt:'));

it('forgets the stored attempt once the relay commits, so after a reload the same words are new news', async () => {
  const view = await relay(NEWS);
  expect(attemptKeys()).toHaveLength(1);
  await commit(0);
  expect(attemptKeys()).toEqual([]);
  view.unmount();
  newPage();
  render(panel());
  await userEvent.setup().type(box(), NEWS);
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
});

it('does not restore a stored attempt after a reload when the restored draft is other text, and forgets it', async () => {
  const view = await relay(NEWS);
  await lose(0);
  const user = userEvent.setup();
  await user.clear(box());
  await user.type(box(), 'Different news.');
  view.unmount();
  newPage();
  render(panel());

  expect(box().value).toBe('Different news.');
  expect(attemptKeys()).toEqual([]);
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
  expect(screen.queryByText(/^Your last news may not have been relayed/)).toBeNull();
});

it('keeps a relay the server answered with a failure out of the tab\'s storage, so a reload ends it (S8b)', async () => {
  const view = await relay(NEWS);
  await serverFails(0);
  expect(attemptKeys()).toEqual([]);
  view.unmount();
  newPage();
  render(panel());
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
});

it('restores a stored attempt only for its own member: another member on the tab relays the same words under their own id', async () => {
  const view = await relay(NEWS);
  await lose(0);
  view.unmount();
  newPage();
  act(() => {
    const { me } = useSessionStore.getState();
    useSessionStore.setState({ me: { ...me!, uid: 'colonel-2' } as never });
  });
  render(panel());
  await userEvent.setup().type(box(), NEWS);
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
});

// Pin (lane mutant 666-REHOLD-ANY-PRESS): only an exact retry, the same text with the same Press choice, goes back to
// the page-long hold. Another Press choice is refused as pending and leaves the attempt with the panel, so after a
// remount new news goes out.
it('leaves a panel-held relay with the panel when it is relayed again with another Press choice', async () => {
  const view = await relay(NEWS);
  await serverFails(0);
  const user = userEvent.setup();
  await user.click(pressBox());
  await user.click(button());
  expect(await screen.findByRole('alert')).toHaveTextContent(/^Your last news may not have been relayed\./);
  expect(replies).toHaveLength(1);
  view.unmount();
  render(panel());
  await user.clear(box());
  await user.type(box(), 'New news.');
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
});

// Pin (lane mutant 666-FOLLOW-NO-PANELHOLD): a panel mounted during a flight that the server then answers with a failure
// keeps that attempt, as the panel that sent it would: a retry here replays the same id.
it('keeps a relay with the remounted panel when the server answers its flight with a failure', async () => {
  const view = await relay(NEWS);
  view.unmount();
  render(panel());
  await serverFails(0);
  expect(await screen.findByRole('alert')).toHaveTextContent(/^News may not have been relayed: the server reported a problem/);
  await pressRelay(2);
  expect(replies[1]!.requestId).toBe(replies[0]!.requestId);
});

// Pin (lane mutant 666-KP8-FIXED-ALWAYS): the Press choice is fixed only while the Press is closed. With the Press open,
// a kept Press relay's tick comes back and stays the member's to change.
it('leaves the restored Press tick changeable while the Press is open', async () => {
  await relay(NEWS, true);
  await lose(0);
  expect(pressBox()).toBeChecked();
  expect(pressBox()).toBeEnabled();
});

// 0.6.3 review N2 (probe G1): a panel remounted during a flight, where the member ticks the Press and presses Relay,
// is refused as pending (no request) and shows that alert. When the flight then commits, the panel shows the relay it
// followed and no longer the alert, so "Relayed" never stands beside "may not have been relayed".
it('a remounted panel whose pending press was refused clears that alert when the flight it follows commits', async () => {
  const view = await relay(NEWS);
  view.unmount();
  render(panel());
  const user = userEvent.setup();
  await user.click(pressBox());
  await user.click(button());
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
  expect(replies).toHaveLength(1);

  await act(async () => {
    const pending = replies[0]!;
    pending.resolve({ status: 'committed', groupId: pending.groupId, messageId: pending.requestId, handedToPress: false });
  });

  expect(relayed()).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(storedTexts()).toEqual([NEWS]);
});

// Pins (0.6.3 security review N8, mutants M10 and M11): the stored attempt's key already binds session, member and part,
// so only a value planted under this member's key reaches the checks below. A planted value is restored only if it names
// this member as its actor and carries a fleet group request id; otherwise the restored draft goes out as new news under
// a fresh id, never under the planted one.
function tamperStoredAttempt(change: (value: Record<string, unknown>) => void) {
  const [key] = attemptKeys();
  expect(key).toBeDefined();
  const value = JSON.parse(sessionStorage.getItem(key!)!) as Record<string, unknown>;
  change(value);
  sessionStorage.setItem(key!, JSON.stringify(value));
}

it('does not restore a stored attempt whose actor is another member, even under this member\'s key (M10)', async () => {
  const view = await relay(NEWS);
  await lose(0);
  view.unmount();
  tamperStoredAttempt((value) => { value.actorUid = 'colonel-2'; });
  newPage();
  render(panel());

  expect(box().value).toBe(NEWS);
  expect(screen.queryByText(/^Your last news may not have been relayed/)).toBeNull();
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe(replies[0]!.requestId);
});

it('does not restore a stored attempt whose request id is not a fleet group request id (M11)', async () => {
  const view = await relay(NEWS);
  await lose(0);
  view.unmount();
  tamperStoredAttempt((value) => { value.requestId = 'planted-request'; });
  newPage();
  render(panel());

  expect(screen.queryByText(/^Your last news may not have been relayed/)).toBeNull();
  await pressRelay(2);
  expect(replies[1]!.requestId).not.toBe('planted-request');
  expect(replies[1]!.requestId).toMatch(/^group-[\w-]{1,120}$/);
});
