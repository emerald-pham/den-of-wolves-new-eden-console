import { fireEvent, render as renderBase, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';

// Scouting reads and the GM reveal go through the panel's command client transport, never the Functions SDK.
vi.mock('firebase/functions', () => ({ httpsCallable: () => {
  throw new Error('The scouting panels must not call the Functions SDK directly.');
} }));

import ScoutReportController from './ScoutReportController';
import GmScoutRevealController from './GmScoutRevealController';

type Answer = (payload: Readonly<Record<string, unknown>>) => unknown;

let transport: InMemoryCommandTransport;
let commands: CommandClient;
/** The in-memory server's answers by callable; an array answers successive calls, repeating its last entry. */
let server: Record<string, Answer | Answer[]>;

function render(ui: ReactElement) {
  return renderBase(ui, { wrapper: ({ children }: { children: ReactNode }) =>
    <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider> });
}

function sent(callable: string): readonly Readonly<Record<string, unknown>>[] {
  return transport.calls.filter((call) => call.callable === callable).map((call) => call.payload);
}

const note = {
  type: 'player-discovery-note', id: 'a'.repeat(64), cycle: 2,
  targetCoordinate: '0408', systemFact: { coordinate: '0408', code: 'O', title: 'Deep Nebula' },
  recordedAt: '2026-09-27T21:40:00.000Z',
};

const result = {
  type: 'private-scout-result', sessionId: 's1', requestId: 'r1', requesterUid: 'u1',
  sourceId: 'endeavour', cycle: 2, targetCoordinate: '0408',
  systemFact: { coordinate: '0408', code: 'O', title: 'Deep Nebula' },
};

beforeEach(() => {
  server = { listGmScoutResolutionLog: () => [] };
  transport = createInMemoryCommandTransport((callable, payload) => {
    const answer = server[callable];
    if (!answer) throw new Error(`No in-memory reply for ${callable}.`);
    if (!Array.isArray(answer)) return answer(payload);
    return (answer.length > 1 ? answer.shift()! : answer[0]!)(payload);
  });
  commands = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table', joinCode: '4821', phase: 'active', currentTurn: 2,
    ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Scientist', role: 'player',
    seatId: 'shepherd-scientist', assignedRoleId: 'shepherd-scientist',
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('loads a resolved Scientist report and one saved note after reconnect', async () => {
  server.listMyScoutReports = () => [{ requestId: 'r1', cycle: 2,
    entitlementId: 'endeavour', targetCoordinate: '0408', status: 'resolved',
    noteId: 'a'.repeat(64) }];
  server.readPrivateScoutResult = () => result;
  server.readMyScoutDiscoveryNote = () => note;
  render(<ScoutReportController refreshKey="" />);
  await waitFor(() => expect(screen.getByRole('region', { name: 'Endeavour scout report' }))
    .toHaveTextContent('Deep Nebula'));
  expect(screen.getByText(/discovery note saved/i)).toBeVisible();
  expect(sent('readPrivateScoutResult')).toContainEqual({ sessionId: 's1', requestId: 'r1' });
  expect(sent('readMyScoutDiscoveryNote')).toContainEqual({ sessionId: 's1', noteId: 'a'.repeat(64) });
});

it('lets the Scientist revisit an older saved report one fact at a time', async () => {
  server.listMyScoutReports = () => [
    { requestId: 'r2', cycle: 3, entitlementId: 'endeavour',
      targetCoordinate: '5143', status: 'pending', noteId: null },
    { requestId: 'r1', cycle: 2, entitlementId: 'endeavour',
      targetCoordinate: '0408', status: 'resolved', noteId: 'a'.repeat(64) },
  ];
  server.readPrivateScoutResult = () => result;
  server.readMyScoutDiscoveryNote = () => note;
  render(<ScoutReportController refreshKey="" />);
  await screen.findByText(/awaiting automatic scout result/i);
  fireEvent.change(screen.getByRole('combobox', { name: /saved scout request/i }),
    { target: { value: 'r1' } });
  await waitFor(() => expect(screen.getByRole('region', { name: 'Endeavour scout report' }))
    .toHaveTextContent('Deep Nebula'));
  expect(sent('readPrivateScoutResult')).toContainEqual({ sessionId: 's1', requestId: 'r1' });
});

it('lets the live GM reveal one pending request and refreshes the queue', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'browser-1', sessionId: 's1', uid: 'gm1', name: 'GM', deviceLabel: 'Laptop',
    claimedAt: { toMillis: () => Date.now() } as never,
  });
  server.listPendingScoutRequests = [() => [{ requestId: 'r1', cycle: 2,
    entitlementId: 'endeavour', anchorShipId: 'shepherd', targetCoordinate: '0408' }], () => []];
  server.resolvePendingScoutRequest = () => ({ status: 'resolved', result });
  render(<GmScoutRevealController />);
  const reveal = await screen.findByRole('button', { name: /reveal endeavour scout at 0408/i });
  fireEvent.click(reveal);
  await waitFor(() => expect(sent('resolvePendingScoutRequest')).toEqual([
    { sessionId: 's1', requestId: 'r1', instanceId: 'browser-1' },
  ]));
  await waitFor(() => expect(screen.getByText(/deep nebula/i)).toBeVisible());
  expect(screen.getByText(/no scout requests are awaiting/i)).toBeVisible();
});

it('clears a previous unavailable message when an ordinary queue refresh succeeds', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
  useSessionStore.getState().setGmInstance({ id: 'browser-1', sessionId: 's1', uid: 'gm1' } as never);
  server.listPendingScoutRequests = [() => { throw new Error('temporary read failure'); },
    () => [{ requestId: 'r1', cycle: 2, entitlementId: 'endeavour',
      anchorShipId: 'shepherd', targetCoordinate: '0408' }]];
  render(<GmScoutRevealController />);
  await screen.findByText('Scout queue unavailable. Reconnect and refresh.');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh scout queue' }));
  await screen.findByRole('button', { name: /reveal endeavour scout at 0408/i });
  expect(screen.queryByText('Scout queue unavailable. Reconnect and refresh.')).not.toBeInTheDocument();
});


it('receives an automatic result without a player refresh or GM reveal', async () => {
  server.listMyScoutReports = [() => [{ requestId: 'r1', cycle: 2,
    entitlementId: 'endeavour', targetCoordinate: '0408', status: 'pending', noteId: null }],
  () => [{ requestId: 'r1', cycle: 2, entitlementId: 'endeavour',
    targetCoordinate: '0408', status: 'resolved', noteId: 'a'.repeat(64) }]];
  server.readPrivateScoutResult = () => result;
  server.readMyScoutDiscoveryNote = () => note;
  render(<ScoutReportController refreshKey="" />);
  await screen.findByText(/awaiting automatic scout result/i);
  await waitFor(() => expect(screen.getByText('Deep Nebula')).toBeVisible(), { timeout: 2500 });
  expect(sent('resolvePendingScoutRequest')).toEqual([]);
});

it('shows the automatic GM result log and labels manual resolution as recovery', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
  useSessionStore.getState().setGmInstance({ id: 'browser-1', sessionId: 's1', uid: 'gm1' } as never);
  server.listPendingScoutRequests = () => [];
  server.listGmScoutResolutionLog = () => [{ requestId: 'r1', cycle: 2,
    sourceId: 'comms-officer', originShipId: 'aegis', receivingShipId: 'aegis',
    targetCoordinate: '0408', systemFact: result.systemFact,
    recordedAt: '2026-09-27T21:40:00.000Z', resolutionMode: 'automatic' }];
  render(<GmScoutRevealController />);
  await waitFor(() => expect(screen.getByRole('region', { name: 'GM scouting result log' }))
    .toHaveTextContent('Comms Officer // 0408 // Deep Nebula'));
  expect(screen.getByText(/automatic server resolution/i)).toBeVisible();
  expect(screen.getByText(/use recovery only/i)).toBeVisible();
});


it('delivers the Comms Officer automatic report in its current replacement station', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, replacementRoleId: 'comms-officer' });
  server.listMyScoutReports = () => [{ requestId: 'r1', cycle: 2,
    entitlementId: 'comms-officer', targetCoordinate: '0408', status: 'resolved', noteId: 'a'.repeat(64) }];
  server.readPrivateScoutResult = () => ({ ...result, sourceId: 'comms-officer' });
  server.readMyScoutDiscoveryNote = () => note;
  render(<ScoutReportController refreshKey="" entitlementId="comms-officer" />);
  await waitFor(() => expect(screen.getByRole('region', { name: 'Comms Officer scout report' }))
    .toHaveTextContent('Deep Nebula'));
});

const refused = () => {
  throw Object.assign(new Error('scoutRequests/r1 owner u1 shard 7 rejected'), { code: 'functions/permission-denied' });
};

it('shows static copy instead of the server text when the Scientist report index is refused', async () => {
  server.listMyScoutReports = refused;
  render(<ScoutReportController refreshKey="" />);
  expect(await screen.findByText('Scout reports could not load. Reconnect and refresh this station.')).toBeVisible();
  expect(sent('listMyScoutReports')).toEqual([{ sessionId: 's1' }]);
  expect(screen.queryByText(/shard 7/)).not.toBeInTheDocument();
});

it('shows static copy instead of the server text when the GM reveal is refused', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
  useSessionStore.getState().setGmInstance({ id: 'browser-1', sessionId: 's1', uid: 'gm1' } as never);
  server.listPendingScoutRequests = () => [{ requestId: 'r1', cycle: 2, entitlementId: 'endeavour',
    anchorShipId: 'shepherd', targetCoordinate: '0408' }];
  server.resolvePendingScoutRequest = refused;
  render(<GmScoutRevealController />);
  fireEvent.click(await screen.findByRole('button', { name: /reveal endeavour scout at 0408/i }));
  expect(await screen.findByText('Reveal not confirmed. Refresh the queue and retry this request.')).toBeVisible();
  expect(sent('resolvePendingScoutRequest')).toEqual([{ sessionId: 's1', requestId: 'r1', instanceId: 'browser-1' }]);
  expect(screen.queryByText(/shard 7/)).not.toBeInTheDocument();
});

// #645 round 3: a member reads their ship's part of the fleet, never a fleet group.
it('says the saved note is unavailable for this ship or its part of the fleet without saying fleet group', async () => {
  server.listMyScoutReports = () => [{ requestId: 'r1', cycle: 2,
    entitlementId: 'endeavour', targetCoordinate: '0408', status: 'resolved',
    noteId: 'a'.repeat(64) }];
  server.readPrivateScoutResult = () => result;
  server.readMyScoutDiscoveryNote = refused;
  render(<ScoutReportController refreshKey="" />);
  expect(await screen.findByText('The saved note is unavailable for this ship or its part of the fleet.')).toBeVisible();
});
