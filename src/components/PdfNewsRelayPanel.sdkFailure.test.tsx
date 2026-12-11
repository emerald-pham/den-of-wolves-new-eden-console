// #666 (0.6.2) round-3 re-check R3-1: which relay failures the panel treats as the server's own answer is decided from
// the errors the pinned Functions SDK really throws, not from literals. The real SDK runs on a stubbed fetch (nothing
// leaves the machine); its error reaches the real panel and fleet group service through an in-memory transport that
// stores the relay on arrival, as a server that committed before the failure reached the panel would. A failure counts
// as server-answered only when the SDK saw an HTTP answer with a non-zero status; a link that dropped, including a 200
// whose body was cut off mid-read, keeps N6's page-long hold, so the restored draft replays its id after a remount.
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfNewsRelayPanel from './PdfNewsRelayPanel';

const COLONEL = 'refinery-124-pdf-colonel';
const LINK_LINE = /^News may not have been relayed: the fleet link dropped/;
const SERVER_LINE = /^News may not have been relayed: the server reported a problem/;

let app: FirebaseApp;
let apps = 0;
beforeEach(() => {
  app = initializeApp({ projectId: 'demo-666', apiKey: 'demo-key', appId: '1:1:web:1' }, `relay-sdk-${++apps}`);
  sessionStorage.clear();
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
afterEach(async () => {
  vi.unstubAllGlobals();
  await deleteApp(app);
});

/** The error the pinned SDK throws for a callable whose fetch behaves as given. */
async function sdkError(fetchOutcome: () => Promise<unknown>): Promise<unknown> {
  vi.stubGlobal('fetch', vi.fn(fetchOutcome));
  try {
    await httpsCallable(getFunctions(app), 'relayPdfColonelNews')({ text: 'x' });
    throw new Error('the stubbed callable unexpectedly succeeded');
  } catch (error) {
    return error;
  } finally {
    vi.unstubAllGlobals();
  }
}

/** Relays once, failing with the SDK's error; then leaves, comes back and relays the restored draft. */
async function failThenRemount(error: unknown) {
  const ids: string[] = [];
  const transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'relayPdfColonelNews') throw Object.assign(new Error(`unexpected ${callable}`), { code: 'functions/unimplemented' });
    const requestId = payload.requestId as string;
    ids.push(requestId);
    if (ids.length === 1) return Promise.reject(error);
    return Promise.resolve({ status: 'committed', groupId: payload.expectedGroupId, messageId: requestId,
      handedToPress: payload.handToPress });
  });
  const panel = () => <CommandClientContext.Provider value={createCommandClient(transport)}><PdfNewsRelayPanel enabled /></CommandClientContext.Provider>;
  const box = () => screen.getByRole('textbox', { name: 'News for the whole fleet' }) as HTMLTextAreaElement;
  const button = () => screen.getByRole('button', { name: /^Relay to the whole fleet$|^Relaying/ });
  const user = userEvent.setup();
  const first = render(panel());
  await user.type(box(), 'Outer marker clear.');
  await user.click(button());
  const alert = (await screen.findByRole('alert')).textContent ?? '';
  first.unmount();
  render(panel());
  const restored = box().value;
  await user.click(button());
  await waitFor(() => expect(ids).toHaveLength(2));
  return { alert, restored, sameIdAfterRemount: ids[1] === ids[0], distinctIds: new Set(ids).size };
}

it('keeps the page-long hold for a relay whose fetch failed before any answer (the real SDK)', async () => {
  const result = await failThenRemount(await sdkError(() => Promise.reject(new TypeError('Failed to fetch'))));

  expect(result.alert).toMatch(LINK_LINE);
  expect(result.restored).toBe('Outer marker clear.');
  expect(result.sameIdAfterRemount).toBe(true);
});

it('keeps the page-long hold for a relay whose 200 reply was cut off mid-read (the real SDK)', async () => {
  const cutBody = () => Promise.resolve({ status: 200, json: () => Promise.reject(new TypeError('network error')) });
  const result = await failThenRemount(await sdkError(cutBody));

  expect(result.alert).toMatch(LINK_LINE);
  expect(result.restored).toBe('Outer marker clear.');
  expect(result.sameIdAfterRemount).toBe(true);
});

it('gives the server line, and only this panel\'s hold, to a relay the function answered with a 500 (the real SDK)', async () => {
  const internal = () => Promise.resolve({ status: 500,
    json: () => Promise.resolve({ error: { status: 'INTERNAL', message: 'INTERNAL' } }) });
  const result = await failThenRemount(await sdkError(internal));

  expect(result.alert).toMatch(SERVER_LINE);
  expect(result.restored).toBe('Outer marker clear.');
  expect(result.sameIdAfterRemount).toBe(false);
});
