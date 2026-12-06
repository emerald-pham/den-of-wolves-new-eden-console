import { beforeEach, expect, it } from 'vitest';
import { act, fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { heldCoordinationPhase } from '@/test/heldCoordinationPhase';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';
import type { BaseCapybaraCargoTransferStaleResult } from '@/lib/baseCapybaraCargoService';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import type { GameSession } from '@/types/game';

import BaseCapybaraCargoTransferPanel from './BaseCapybaraCargoTransferPanel';

type Payload = Readonly<Record<string, unknown>>;
let transport: InMemoryCommandTransport;
let client: CommandClient;
let requestIds: string[];

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });

/** The in-memory server commits the request and echoes its identity. */
function committed(patch: Record<string, unknown> = {}) {
  return (_callable: string, payload: Payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId,
    hostShipId: payload.expectedHostShipId, resourceId: payload.resourceId, direction: payload.direction,
    amount: payload.amount, cycle: payload.expectedCycle, cargoRevision: (payload.expectedRevision as number) + 1,
    ...patch,
  });
}

function sent(index: number): Payload | undefined {
  return transport.calls[index]?.payload;
}

function installSession(overrides: Partial<GameSession> = {}): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'captain', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
    assignedRoleId: 'doctor', replacementRoleId: 'capybara-small-captain',
    activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, expansion: 'base', capybaraEnabled: true,
    currentTurn: 3, phase: 'active', activeVesselIds: ['aegis'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-24T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    smallShipStates: {
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 2,
        population: 700, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
    baseCapybaraCargo: {
      revision: 4,
      inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6 },
    },
    shipResources: {
      aegis: { securityTeams: 3, ore: 5, fuel: 7, food: 9, water: 11, materials: 13 },
    },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    ...overrides,
  } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  transport = createInMemoryCommandTransport(committed());
  requestIds = [];
  client = createCommandClient(transport, () => requestIds.shift() ?? 'capybara-cargo-stable-id');
  installSession();
});

it('shows the six cargo tracks and submits an exact current-host transfer', async () => {
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  expect(within(panel).getByLabelText('Cargo inventory')).toHaveTextContent('Capybara Security Teams1');
  expect(within(panel).queryByText(/Scrap/i)).not.toBeInTheDocument();
  expect(within(panel).getByRole('option', { name: 'Load from host' })).toBeInTheDocument();
  expect(within(panel).getByRole('option', { name: 'Unload to host' })).toBeInTheDocument();

  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '2' } });
  const button = within(panel).getByRole('button', { name: 'Transfer cargo' });
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(transport.calls).toEqual([{ callable: 'transferBaseCapybaraCargo', payload: {
    sessionId: 's1', requestId: 'capybara-cargo-stable-id', expectedCycle: 3, expectedRevision: 4,
    expectedDockingRevision: 2, expectedHostShipId: 'aegis',
    resourceId: 'food', direction: 'load', amount: 2,
  } }]));
  expect(await within(panel).findByText(/2 Food loaded onto Capybara from AEGIS/i)).toBeInTheDocument();
});

it('keeps an exact request id for retry after a failed response', async () => {
  requestIds = ['first-request-id', 'second-request-id'];
  transport.handle(() => { throw Object.assign(new Error('network lost'), { code: 'functions/unavailable' }); });
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
  expect(within(panel).queryByText(/network lost/)).not.toBeInTheDocument();
  transport.handle(committed({ status: 'replayed' }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Retry exact cargo request' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual(sent(0));
  expect(sent(1)?.requestId).toBe('first-request-id');
  expect(await within(panel).findByText(/already recorded/i)).toBeInTheDocument();
});

it('unloads Capybara cargo to its active docked host', async () => {
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.change(within(panel).getByLabelText('Resource'), { target: { value: 'ore' } });
  fireEvent.change(within(panel).getByLabelText('Direction'), { target: { value: 'unload' } });
  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '2' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  await waitFor(() => expect(sent(0)).toEqual({
    sessionId: 's1', requestId: 'capybara-cargo-stable-id', expectedCycle: 3, expectedRevision: 4,
    expectedDockingRevision: 2, expectedHostShipId: 'aegis',
    resourceId: 'ore', direction: 'unload', amount: 2,
  }));
  expect(await within(panel).findByText(/2 Ore unloaded from Capybara to AEGIS/i)).toBeInTheDocument();
});

it('disables transfer when the host is not in the canonical core roster or the cycle is stale', () => {
  act(() => installSession({ activeVesselIds: ['dione'] }));
  const { rerender } = render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  expect(within(panel).getByRole('button', { name: 'Transfer cargo' })).toBeDisabled();

  act(() => installSession({ activeVesselIds: ['aegis'], turnPhase: {
    turn: 2, teamPhaseEndsAt: '2099-09-24T11:45:00.000Z',
    openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  } }));
  rerender(<BaseCapybaraCargoTransferPanel />);
  expect(within(panel).getByRole('button', { name: 'Transfer cargo' })).toBeDisabled();
});

it.each([
  ['destroyed', { aegis: { damagedSystemIds: [], destroyed: true } }],
  ['unknown', {}],
] as const)('disables a fresh transfer when host damage is %s', (_label, shipDamage) => {
  act(() => installSession({ shipDamage }));
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  expect(within(panel).getByRole('button', { name: 'Transfer cargo' })).toBeDisabled();
  expect(within(panel).getByText(/damage status is unknown or the host is destroyed/i)).toBeInTheDocument();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function staleResult(patch: Partial<BaseCapybaraCargoTransferStaleResult> = {}) {
  return (_callable: string, payload: Payload): BaseCapybaraCargoTransferStaleResult => ({
    status: 'stale', sessionId: 's1', requestId: payload.requestId as string,
    expectedCycle: 3, currentCycle: 3,
    expectedHostShipId: 'aegis', currentHostShipId: 'aegis',
    expectedDockingRevision: 2, currentDockingRevision: 2,
    resourceId: 'food', direction: 'load', amount: 1,
    expectedRevision: 4, currentCargoRevision: 5,
    ...patch,
  });
}

/** Hold the in-memory server's answer until the test releases it. */
function heldReply(answer: (callable: string, payload: Payload) => unknown) {
  const gate = deferred<void>();
  transport.handle(async (callable, payload) => {
    await gate.promise;
    return answer(callable, payload);
  });
  return gate;
}

it('preserves a stale transfer draft until the live revision arrives, then retries with a fresh id and CAS', async () => {
  requestIds = ['stale-request-id', 'fresh-request-id'];
  transport.handle(staleResult({ resourceId: 'ore', direction: 'unload', amount: 2 }));
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.change(within(panel).getByLabelText('Resource'), { target: { value: 'ore' } });
  fireEvent.change(within(panel).getByLabelText('Direction'), { target: { value: 'unload' } });
  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '2' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));

  await waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(sent(0)?.requestId).toBe('stale-request-id');
  expect(await within(panel).findByText(/cargo changed/i)).toBeInTheDocument();
  expect(within(panel).getByLabelText('Resource')).toHaveValue('ore');
  expect(within(panel).getByLabelText('Direction')).toHaveValue('unload');
  expect(within(panel).getByLabelText('Positive whole amount')).toHaveValue(2);
  const retry = within(panel).getByRole('button', { name: 'Retry with current revision' });
  expect(retry).toBeDisabled();

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    baseCapybaraCargo: {
      revision: 5,
      inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6 },
    },
  } as GameSession));
  expect(within(panel).getByRole('button', { name: 'Retry with current revision' })).toBeEnabled();
  transport.handle(committed());
  fireEvent.click(within(panel).getByRole('button', { name: 'Retry with current revision' }));

  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual({
    sessionId: 's1', requestId: 'fresh-request-id', expectedCycle: 3, expectedRevision: 5,
    expectedDockingRevision: 2, expectedHostShipId: 'aegis',
    resourceId: 'ore', direction: 'unload', amount: 2,
  });
});

it.each([
  ['a full Capybara destination', 'load', 5, Number.MAX_SAFE_INTEGER, 9],
  ['a full host destination', 'unload', 5, 4, Number.MAX_SAFE_INTEGER],
  ['an exhausted cargo revision', 'load', Number.MAX_SAFE_INTEGER, 4, 9],
] as const)('keeps stale retry disabled when live state shows %s', async (
  _label, direction, liveRevision, cargoFood, hostFood,
) => {
  transport.handle(staleResult({ direction }));
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  if (direction === 'unload') {
    fireEvent.change(within(panel).getByLabelText('Direction'), { target: { value: direction } });
  }
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  expect(await within(panel).findByText(/cargo changed/i)).toBeInTheDocument();

  act(() => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({
      ...session,
      baseCapybaraCargo: {
        ...session.baseCapybaraCargo!, revision: liveRevision,
        inventory: { ...session.baseCapybaraCargo!.inventory, food: cargoFood },
      },
      shipResources: {
        ...session.shipResources,
        aegis: { ...session.shipResources?.aegis, food: hostFood },
      },
    } as GameSession);
  });

  expect(within(panel).getByRole('button', { name: 'Retry with current revision' })).toBeDisabled();
});

it.each([
  ['replacement role', { replacementRoleId: null }],
  ['seat', { seatId: 'admiral' }],
  ['pending re-role status', { replacementStatus: 'awaiting-re-role' as const }],
] as const)('ignores a delayed result after the Captain %s authority changes', async (_label, patch) => {
  const response = heldReply(committed());
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));

  act(() => {
    const me = useSessionStore.getState().me!;
    useSessionStore.getState().setMe({ ...me, ...patch });
  });
  expect(within(panel).getByRole('button', { name: 'Transfer cargo' })).toBeDisabled();

  await act(async () => {
    response.resolve();
    await response.promise;
  });

  expect(within(panel).queryByText(/loaded onto Capybara/i)).not.toBeInTheDocument();
  expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: 'Retry exact cargo request' })).not.toBeInTheDocument();
});

it('ignores a delayed stale envelope after the current dock authority changes', async () => {
  const response = heldReply(staleResult());
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));

  act(() => {
    const session = useSessionStore.getState().session!;
    const smallShipStates = session.smallShipStates ?? {};
    useSessionStore.getState().setSession({
      ...session,
      smallShipStates: {
        ...smallShipStates,
        'capybara-small': { ...smallShipStates['capybara-small'], dockingRevision: 3 },
      },
    } as GameSession);
  });

  await act(async () => {
    response.resolve();
    await response.promise;
  });

  expect(within(panel).queryByRole('button', { name: 'Retry with current revision' })).not.toBeInTheDocument();
  expect(within(panel).queryByText(/cargo changed/i)).not.toBeInTheDocument();
  expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps the transfer control disabled outside explicit base vessel mode', () => {
  act(() => installSession({ expansion: 'capybara' }));
  render(<BaseCapybaraCargoTransferPanel />);
  expect(screen.getByRole('button', { name: 'Transfer cargo' })).toBeDisabled();
});

it('describes cargo debits and credits without submitting a transfer', () => {
  render(<BaseCapybaraCargoTransferPanel />);
  expect(screen.getByRole('button', { name: 'Transfer cargo' })).toHaveAccessibleDescription(
    /subtracts the selected amount from the source.*adds it to the destination/i,
  );
  expect(screen.getByLabelText('Positive whole amount')).toHaveAccessibleDescription(/source must hold the full amount/i);
  expect(transport.calls).toEqual([]);
});

it('shows normalised copy instead of the server text when the transfer is rejected', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: cargo ledger 4 != 5'), { code: 'functions/permission-denied' });
  });
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));

  expect(await within(panel).findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(within(panel).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('offers no exact retry after a confirmed rejection, and the next transfer starts with a fresh request id (C2)', async () => {
  requestIds = ['first-request-id', 'second-request-id'];
  transport.handle(() => { throw Object.assign(new Error('cargo rev 4 != 5'), { code: 'functions/failed-precondition' }); });
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');

  expect(within(panel).queryByRole('button', { name: 'Retry exact cargo request' })).not.toBeInTheDocument();
  expect(within(panel).queryByText(/original request id/i)).not.toBeInTheDocument();
  transport.handle(committed());
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)?.requestId).toBe('second-request-id');
});

it('treats a code-less transport failure as unknown: normalised copy and an exact retry with the same request id (C7)', async () => {
  requestIds = ['first-request-id', 'second-request-id'];
  transport.handle(() => { throw new Error('socket hang up while reading cargo ledger rev 4'); });
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));

  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
  expect(within(panel).queryByText(/socket hang up/)).not.toBeInTheDocument();
  transport.handle(committed({ status: 'replayed' }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Retry exact cargo request' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)?.requestId).toBe('first-request-id');
});

// #679 round 7: the server takes a Capybara cargo transfer while a hold keeps Coordination time
// left, even past the original deadline, and refuses it once the held window has none. The panel
// mirrors it.
it('sends a cargo transfer while a hold keeps Coordination time left past the original deadline (#679)', async () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 300_000) });
  render(<BaseCapybaraCargoTransferPanel />);

  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  expect(within(panel).queryByText('Cargo Transfer is available during the current Coordination cycle.')).not.toBeInTheDocument();
  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '2' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(await within(panel).findByText(/2 Food loaded onto Capybara from AEGIS/i)).toBeInTheDocument();
});

it('closes a cargo transfer with its reason once the held Coordination window has no time left (#679)', () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 0) });
  render(<BaseCapybaraCargoTransferPanel />);

  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  expect(within(panel).getByText('Cargo Transfer is available during the current Coordination cycle.')).toBeVisible();
  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '2' } });
  const button = within(panel).getByRole('button', { name: 'Transfer cargo' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(transport.calls).toEqual([]);
});

// #679 round 7 (mutant C-CAPYBARA-STALE-MATCH): a stale reply during a hold with time left keeps
// its retry, as the server would still take the fresh request.
it('keeps a stale cargo retry while a hold keeps Coordination time left past the original deadline (#679)', async () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 300_000) });
  requestIds = ['stale-request-id', 'fresh-request-id'];
  transport.handle(staleResult());
  render(<BaseCapybaraCargoTransferPanel />);
  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '1' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Transfer cargo' }));
  expect(await within(panel).findByText(/cargo changed/i)).toBeInTheDocument();

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    baseCapybaraCargo: {
      revision: 5,
      inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6 },
    },
  } as GameSession));
  const retry = within(panel).getByRole('button', { name: 'Retry with current revision' });
  expect(retry).toBeEnabled();
  transport.handle(committed());
  fireEvent.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toMatchObject({ requestId: 'fresh-request-id', expectedRevision: 5 });
});

// #679 round 11: the server now pauses a base Capybara cargo transfer for a pursuit emergency, as
// it pauses every crew action, so the console closes with the server's line beside it.
it('closes a cargo transfer with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  installSession(pursuitEmergencyPause());
  render(<BaseCapybaraCargoTransferPanel />);

  const panel = screen.getByRole('region', { name: 'Cargo Transfer' });
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  fireEvent.change(within(panel).getByLabelText('Positive whole amount'), { target: { value: '2' } });
  const button = within(panel).getByRole('button', { name: 'Transfer cargo' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(transport.calls).toEqual([]);
});
