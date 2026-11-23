import { act, render as renderUi, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import ScoutTaxiCommunicationPanel from './ScoutTaxiCommunicationPanel';

let transport: InMemoryCommandTransport;
let client: CommandClient;
function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });
/** The in-memory server delivers the courier and echoes the request. */
const delivered = (_callable: string, payload: Readonly<Record<string, unknown>>) => ({ status: 'committed',
  requestId: payload.requestId, shuttleId: payload.shuttleId, targetShipId: payload.targetShipId, cycle: payload.expectedCycle });
const control = { shuttleId: 'hummingbird' as const, ownerRoleId: 'quellon-explorer' as const,
  ownerUid: 'u1', holderUid: 'u1', revision: 0 };

beforeEach(() => {
  transport = createInMemoryCommandTransport(delivered);
  client = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Table', joinCode: '4821', phase: 'active', currentTurn: 3,
    activeRoleIds: ['wing-commander', 'quellon-explorer', 'shepherd-scientist'], activeVesselIds: ['aegis', 'quellon', 'shepherd'],
    playerDiscovery: { shipId: 'quellon', groupId: 'fleet-2', revision: 2,
      currentCoordinate: '1413', knownCoordinates: ['1413'], knownSystems: {}, pursuitDistance: 0, navigationLogs: [] },
    turnPhase: { turn: 3, teamPhaseEndsAt: '2099-01-01T00:00:00Z', openAirspaceEndsAt: '2099-01-01T00:10:00Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
  { uid: 'u1', sessionId: 's1', displayName: 'Operator', role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'quellon-explorer', seatId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer',
    replacementRoleId: null, joinedAt: '2026-01-01T00:00:00Z' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('offers an explicit bounded courier round trip and reports success only after the server', async () => {
  const user = userEvent.setup();
  render(<ScoutTaxiCommunicationPanel shuttleId="hummingbird" control={control} />);
  expect(screen.getByText(/one scouting attempt/i)).toBeInTheDocument();
  expect(screen.queryByLabelText(/coordinate|group|passenger|fuel quantity/i)).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Courier destination ship'), 'aegis');
  await user.type(screen.getByLabelText('Courier note'), 'Hold position.');
  await user.click(screen.getByRole('button', { name: 'Send scout taxi courier' }));
  await waitFor(() => expect(transport.calls).toEqual([{ callable: 'sendScoutTaxiCourier', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'hummingbird', targetShipId: 'aegis',
    text: 'Hold position.', expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2,
  } }]));
  expect(await screen.findByText(/courier round trip completed/i)).toBeInTheDocument();
});

it('hides the courier action from another holder and from a replacement identity', () => {
  const view = render(<ScoutTaxiCommunicationPanel shuttleId="hummingbird" control={{ ...control, holderUid: 'other' }} />);
  expect(screen.queryByRole('region', { name: 'Hummingbird scout taxi courier' })).not.toBeInTheDocument();
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, replacementRoleId: 'comms-officer' }));
  view.rerender(<ScoutTaxiCommunicationPanel shuttleId="hummingbird" control={control} />);
  expect(screen.queryByRole('region', { name: 'Hummingbird scout taxi courier' })).not.toBeInTheDocument();
});

it('does not paint a late success after a fleet audience change', async () => {
  let resolve!: () => void;
  const held = new Promise<void>(done => { resolve = done; });
  transport.handle(async (callable, payload) => { await held; return delivered(callable, payload); });
  const user = userEvent.setup();
  render(<ScoutTaxiCommunicationPanel shuttleId="hummingbird" control={control} />);
  await user.selectOptions(screen.getByLabelText('Courier destination ship'), 'aegis');
  await user.type(screen.getByLabelText('Courier note'), 'Private courier note.');
  await user.click(screen.getByRole('button', { name: 'Send scout taxi courier' }));
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: 'fleet-3' }));
  await act(async () => { resolve(); });
  expect(screen.queryByText(/courier round trip completed/i)).not.toBeInTheDocument();
  expect(screen.getByLabelText('Courier note')).toHaveValue('');
});

it('preserves the draft through a revision change and a not-delivered reconciliation', async () => {
  const user = userEvent.setup();
  transport.handle(() => { throw new Error('network'); });
  render(<ScoutTaxiCommunicationPanel shuttleId="hummingbird" control={control} />);
  await user.selectOptions(screen.getByLabelText('Courier destination ship'), 'aegis');
  await user.type(screen.getByLabelText('Courier note'), 'Hold position.');
  await user.click(screen.getByRole('button', { name: 'Send scout taxi courier' }));
  await screen.findByText(/result is uncertain/i);
  transport.handle(() => ({ status: 'not-delivered', requestId: transport.calls[0]?.payload.requestId,
    shuttleId: 'hummingbird', targetShipId: 'aegis', cycle: 3 }));
  act(() => useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, currentTurn: 4,
    turnPhase: { ...useSessionStore.getState().session!.turnPhase!, turn: 4 } }));
  expect(screen.getByLabelText('Courier note')).toHaveValue('Hold position.');
  await user.click(screen.getByRole('button', { name: 'Send scout taxi courier' }));
  await screen.findByText(/draft is preserved/i);
  expect(transport.calls[1]?.payload).toEqual({ ...transport.calls[0]?.payload, reconcileOnly: true });
  expect(screen.getByLabelText('Courier note')).toHaveValue('Hold position.');
  transport.handle(delivered);
  await user.click(screen.getByRole('button', { name: 'Send scout taxi courier' }));
  await screen.findByText(/courier round trip completed/i);
  expect(transport.calls).toHaveLength(3);
  expect(transport.calls[2]?.payload).toMatchObject({ expectedCycle: 4 });
});

it('shows normalised copy instead of the server text when the courier trip is rejected', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: courier cadence 2/2 for uid u1'), { code: 'functions/permission-denied' });
  });
  render(<ScoutTaxiCommunicationPanel shuttleId="hummingbird" control={control} />);
  await user.selectOptions(screen.getByLabelText('Courier destination ship'), 'aegis');
  await user.type(screen.getByLabelText('Courier note'), 'Hold position.');
  await user.click(screen.getByRole('button', { name: 'Send scout taxi courier' }));

  expect(await screen.findByRole('status')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});
