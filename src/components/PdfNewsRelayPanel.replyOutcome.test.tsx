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
