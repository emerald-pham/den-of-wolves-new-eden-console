import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import { heldCoordinationPhase } from '@/test/heldCoordinationPhase';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';
import type { GameSession } from '@/types/game';

import GorgoneionRepairDronesPanel from './GorgoneionRepairDronesPanel';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider>;
}

function renderPanel() {
  return render(<GorgoneionRepairDronesPanel />, { wrapper: Commands });
}

function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((complete) => { resolve = complete; });
  return { promise, resolve };
}

type Payload = Readonly<Record<string, unknown>>;
const sent = (index: number) => transport.calls[index]?.payload;
const lastSent = () => transport.calls[transport.calls.length - 1]?.payload;

/** The canonical committed wire reply the Gorgoneion callable returns for a request. */
function committedReply(payload: Payload) {
  return {
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, smallShipId: 'gorgoneion',
    hostShipId: payload.expectedHostShipId, systemId: payload.systemId, materialsSpent: 3,
    materialsRemaining: 0, cycle: payload.expectedCycle,
    repairRevision: (payload.expectedRepairRevision as number) + 1,
  };
}

/** The canonical stale wire reply bound to the request, with the server's current repair cycle and revision. */
function staleReply(payload: Payload, repairCycle = 1, repairRevision = 1) {
  return {
    status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId,
    actorUid: 'captain', actorRoleId: 'gorgoneion-captain', smallShipId: 'gorgoneion',
    hostShipId: payload.expectedHostShipId, systemId: payload.systemId,
    expectedCycle: payload.expectedCycle, cycle: payload.expectedCycle,
    expectedRepairRevision: payload.expectedRepairRevision, repairRevision,
    expectedDockingRevision: payload.expectedDockingRevision, dockingRevision: payload.expectedDockingRevision,
    repairCycle,
  };
}

function installSession(overrides: Partial<GameSession> = {}): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'captain', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
    assignedRoleId: 'warrior-captain', replacementRoleId: 'gorgoneion-captain',
    activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 3, phase: 'active',
    activeVesselIds: ['aegis', 'gorgoneion'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2,
        population: 1_000, unrest: 0,
        cycle: {
          step: 5, revision: 5, results: { '1': 'rations', '2': 'unrest', '3': 'riot', '4': 'reactor' },
          charges: ['repair-drones'], turn: 3, chargingSkipped: false,
          startedAt: '2026-09-22T08:00:00.000Z',
        },
      },
    },
    shipDamage: { aegis: { damagedSystemIds: ['reactor', 'storage'], destroyed: false } },
    shipResources: {
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 3, securityTeams: 9 },
    },
    ...overrides,
  } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  commands = createCommandClient(transport);
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'gorg-repair-stable-id') });
  installSession();
});

afterEach(() => vi.unstubAllGlobals());

it('keeps current-cycle use consumed when previous foreign host details are withheld', () => {
  installSession({ gorgoneionRepairDrones: { cycle: 3, revision: 1, redacted: true } } as Partial<GameSession>);
  renderPanel();
  expect(screen.getByText(/already been used this cycle/i)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Repair one console' })).toBeDisabled();
});

it('exposes one source-charged repair and submits the selected current docked-host console', async () => {
  transport.handle((_callable, payload) => committedReply(payload));
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).getByText(/spend exactly 3 materials.*repair 1 damaged console.*once per cycle/i))
    .toBeInTheDocument();
  expect(within(panel).getByText(/host materials \/\/ 3/)).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Repair one console' })).toBeDisabled();

  fireEvent.change(within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' }), {
    target: { value: 'reactor' },
  });
  const repair = within(panel).getByRole('button', { name: 'Repair one console' });
  expect(repair).toBeEnabled();
  fireEvent.click(repair);
  await waitFor(() => expect(transport.calls).toEqual([{ callable: 'repairGorgoneionWithDrones', payload: {
    sessionId: 's1', requestId: 'gorg-repair-stable-id', expectedCycle: 3,
    expectedRepairRevision: 0, expectedDockingRevision: 2,
    expectedHostShipId: 'aegis', systemId: 'reactor',
  } }]));
  expect(await within(panel).findByText(/Repaired Reactor on AEGIS \/\/ 0 materials remain/))
    .toBeInTheDocument();
});

it('keeps the charged action available after Team maintenance is closed in the current cycle', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      gorgoneion: {
        ...session.smallShipStates!.gorgoneion!,
        cycle: {
          ...session.smallShipStates!.gorgoneion!.cycle,
          step: 0, revision: 6, completedAt: '2026-09-22T08:05:00.000Z',
        },
      },
    },
  } as GameSession);

  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' }), {
    target: { value: 'reactor' },
  });
  expect(within(panel).queryByText(/Finish current-cycle Gorgoneion Team maintenance/i)).toBeNull();
  expect(within(panel).getByRole('button', { name: 'Repair one console' })).toBeEnabled();
});

it('blocks an uncharged action and a second repair recorded in the current cycle', () => {
  const state = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...state,
    smallShipStates: {
      gorgoneion: {
        ...state.smallShipStates!.gorgoneion!,
        cycle: { ...state.smallShipStates!.gorgoneion!.cycle, charges: [] },
      },
    },
  } as GameSession));
  const view = renderPanel();
  let panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).getByRole('button', { name: 'Repair one console' })).toBeDisabled();
  expect(within(panel).getByText(/charge Repair Drones before repairing/i)).toBeInTheDocument();

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    smallShipStates: state.smallShipStates,
    gorgoneionRepairDrones: { cycle: 3, revision: 1, hostShipId: 'aegis', systemId: 'reactor' },
  } as GameSession));
  view.rerender(<GorgoneionRepairDronesPanel />);
  panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).getByText(/already been used this cycle/i)).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Repair one console' })).toBeDisabled();
  expect(transport.calls).toEqual([]);
});

it('does not let a historical Captain role replace the current replacement entitlement', () => {
  const currentSession = useSessionStore.getState().session!;
  useSessionStore.getState().setIdentity(currentSession, {
    ...useSessionStore.getState().me!, replacementRoleId: null,
  });
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).getByText(/current Gorgoneion Captain replacement role/i)).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Repair one console' })).toBeDisabled();
});

it('uses a newer snapshot CAS that arrives before the stale result and preserves the selected console', async () => {
  vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('initial-gorg-id').mockReturnValueOnce('fresh-gorg-id') });
  const pending = deferred();
  transport.handle(() => pending.promise);
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  const selector = within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' });
  fireEvent.change(selector, { target: { value: 'reactor' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    gorgoneionRepairDrones: { cycle: 2, revision: 2, hostShipId: 'aegis', systemId: 'storage' },
  } as GameSession));
  await act(async () => pending.resolve(staleReply(sent(0)!, 1, 1)));

  expect(selector).toHaveValue('reactor');
  expect(await within(panel).findByRole('button', { name: 'Retry repair with current revision' }))
    .toBeEnabled();
  transport.handle((_callable, payload) => committedReply(payload));
  fireEvent.click(within(panel).getByRole('button', { name: 'Retry repair with current revision' }));
  await waitFor(() => expect(lastSent()).toEqual({
    sessionId: 's1', requestId: 'fresh-gorg-id', expectedCycle: 3, expectedRepairRevision: 2,
    expectedDockingRevision: 2, expectedHostShipId: 'aegis', systemId: 'reactor',
  }));
});

it('advances a prepared stale retry when a newer snapshot arrives later', async () => {
  vi.stubGlobal('crypto', {
    randomUUID: vi.fn().mockReturnValueOnce('initial-gorg-id').mockReturnValueOnce('newer-retry-id'),
  });
  transport.handle((_callable, payload) => staleReply(payload, 1, 1));
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  const selector = within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' });
  fireEvent.change(selector, { target: { value: 'reactor' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));

  const retry = await within(panel).findByRole('button', { name: 'Retry repair with current revision' });
  expect(retry).toBeEnabled();
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    gorgoneionRepairDrones: { cycle: 2, revision: 2, hostShipId: 'aegis', systemId: 'storage' },
  } as GameSession));
  await waitFor(() => expect(within(panel).getByText(/fresh request id/i)).toBeInTheDocument());
  expect(selector).toHaveValue('reactor');

  transport.handle((_callable, payload) => committedReply(payload));
  fireEvent.click(within(panel).getByRole('button', { name: 'Retry repair with current revision' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual({
    sessionId: 's1', requestId: 'newer-retry-id', expectedCycle: 3, expectedRepairRevision: 2,
    expectedDockingRevision: 2, expectedHostShipId: 'aegis', systemId: 'reactor',
  });
});

it('ignores a stale result after the Captain authority changes while it is pending', async () => {
  const pending = deferred();
  transport.handle(() => pending.promise);
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' }), {
    target: { value: 'reactor' },
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  act(() => useSessionStore.getState().setIdentity(useSessionStore.getState().session!, {
    ...useSessionStore.getState().me!, replacementRoleId: null,
  }));
  await act(async () => pending.resolve(staleReply(sent(0)!, 1, 1)));

  expect(within(panel).queryByRole('button', { name: 'Retry repair with current revision' })).toBeNull();
  expect(within(panel).queryByText(/repair state changed/i)).toBeNull();
  expect(transport.calls).toHaveLength(1);
});

it('preserves the selection but blocks retry when the stale repair already used this cycle', async () => {
  transport.handle((_callable, payload) => staleReply(payload, 3, 1));
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  const selector = within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' });
  fireEvent.change(selector, { target: { value: 'reactor' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));

  await waitFor(() => expect(panel.textContent).toMatch(/review the current console damage/i));
  expect(selector).toHaveValue('reactor');
  expect(within(panel).queryByRole('button', { name: 'Retry repair with current revision' })).toBeNull();
});

it('offers an exact retry with the same request id only while the outcome is unknown', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/deadline-exceeded' });
  });
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' }), {
    target: { value: 'reactor' },
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));

  const retry = await within(panel).findByRole('button', { name: 'Retry exact repair request' });
  expect(within(panel).getByText(/original request id/i)).toBeInTheDocument();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/failed-precondition' });
  });
  fireEvent.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual(sent(0));

  expect(await within(panel).findByRole('button', { name: 'Repair one console' })).toBeInTheDocument();
  expect(within(panel).queryByText(/original request id/i)).toBeNull();
  expect(within(panel).queryByText(/raw server detail/)).toBeNull();
});

// #679 round 8: the server takes Repair Drones while a hold keeps Coordination time left, even
// past the original deadline, and refuses them once the held window has none. The panel mirrors it.
it('sends Repair Drones while a hold keeps Coordination time left past the original deadline (#679)', async () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 300_000) });
  transport.handle((_callable, payload) => committedReply(payload));
  renderPanel();

  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).queryByText('Repair Drones are available during the current Coordination cycle.'))
    .not.toBeInTheDocument();
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' }), {
    target: { value: 'reactor' },
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(await within(panel).findByText(/Repaired Reactor on AEGIS \/\/ 0 materials remain/)).toBeInTheDocument();
});

it('offers the current-revision retry while a hold keeps Coordination time left (#679)', async () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 300_000) });
  vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('initial-gorg-id').mockReturnValueOnce('fresh-gorg-id') });
  const pending = deferred();
  transport.handle(() => pending.promise);
  renderPanel();
  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Gorgoneion repair console' }), {
    target: { value: 'reactor' },
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair one console' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    gorgoneionRepairDrones: { cycle: 2, revision: 2, hostShipId: 'aegis', systemId: 'storage' },
  } as GameSession));
  await act(async () => pending.resolve(staleReply(sent(0)!, 1, 1)));

  expect(await within(panel).findByRole('button', { name: 'Retry repair with current revision' })).toBeEnabled();
});

it('closes Repair Drones with their reason once the held Coordination window has no time left (#679)', () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 0) });
  renderPanel();

  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).getByText('Repair Drones are available during the current Coordination cycle.')).toBeVisible();
  const repair = within(panel).getByRole('button', { name: 'Repair one console' });
  expect(repair).toBeDisabled();
  fireEvent.click(repair);
  expect(transport.calls).toEqual([]);
});

// #679 round 11: the server now pauses Repair Drones for a pursuit emergency, as it pauses every
// crew action, so the console closes with the server's line beside it.
it('closes Repair Drones with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  installSession(pursuitEmergencyPause());
  renderPanel();

  const panel = screen.getByRole('region', { name: 'Gorgoneion Repair Drones' });
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  const repair = within(panel).getByRole('button', { name: 'Repair one console' });
  expect(repair).toBeDisabled();
  fireEvent.click(repair);
  expect(transport.calls).toEqual([]);
});
