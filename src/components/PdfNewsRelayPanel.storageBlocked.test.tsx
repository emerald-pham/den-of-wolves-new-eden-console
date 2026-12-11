// #666 (0.6.2), B1 of the 0.6.2 risk review (probe R4): when the tab's session storage cannot be used (the browser
// blocks site storage, or a write fails), the draft helpers catch the error and carry on, so every stored read is empty.
// A committed relay must still reset the shown draft and the Press choice: the shown reset follows the shown draft, not
// the stored one. The real panel and the real fleet group service run on an in-memory transport that, like the
// server's command receipt, stores a relay once per request id.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfNewsRelayPanel from './PdfNewsRelayPanel';

vi.mock('@/lib/sessionDraftStorage', () => ({
  readSessionDraft: () => null,
  writeSessionDraft: () => undefined,
  clearSessionDraft: () => undefined,
}));

const COLONEL = 'refinery-124-pdf-colonel';
let transport: InMemoryCommandTransport;
let replies: (() => void)[] = [];
const stored: { requestId: string; text: string; handToPress: boolean }[] = [];

beforeEach(() => {
  stored.length = 0; replies = [];
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'relayPdfColonelNews') throw Object.assign(new Error(`unexpected ${callable}`), { code: 'functions/unimplemented' });
    const requestId = payload.requestId as string;
    const groupId = payload.expectedGroupId as string;
    if (!stored.some((relay) => relay.requestId === requestId)) {
      stored.push({ requestId, text: payload.text as string, handToPress: payload.handToPress as boolean });
    }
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

it('resets the shown draft and the Press choice after a committed relay when session storage is unavailable', async () => {
  const user = userEvent.setup();
  render(<CommandClientContext.Provider value={createCommandClient(transport)}><PdfNewsRelayPanel enabled /></CommandClientContext.Provider>);
  const box = screen.getByRole('textbox', { name: 'News for the whole fleet' }) as HTMLTextAreaElement;
  const press = screen.getByRole('checkbox', { name: 'Also hand to the Press' }) as HTMLInputElement;
  await user.type(box, 'Outer marker clear.');
  await user.click(press);
  await user.click(screen.getByRole('button', { name: 'Relay to the whole fleet' }));
  await waitFor(() => expect(replies).toHaveLength(1));
  await act(async () => { replies[0]!(); });

  expect(await screen.findByText('Relayed to the whole fleet. Handed to the Press; the Press decides whether to publish it.'))
    .toBeVisible();
  expect(box.value).toBe('');
  expect(press.checked).toBe(false);
  expect(screen.getByRole('button', { name: 'Relay to the whole fleet' })).toBeDisabled();
  expect(stored).toEqual([{ requestId: expect.any(String), text: 'Outer marker clear.', handToPress: true }]);
});
