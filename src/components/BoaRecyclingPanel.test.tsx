import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import { heldCoordinationPhase } from '@/test/heldCoordinationPhase';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';
import { acceptCallableSessionAuthority } from '@/lib/sessionSnapshotAuthority';
import type { GameSession, ShuttleControlEntry, ShuttleDocking } from '@/types/game';
import BoaRecyclingPanel from './BoaRecyclingPanel';

vi.mock('./ShuttleControl', () => ({ default: () => <div aria-label="Shuttle control" /> }));

import ShuttleConsoleTemplate from './ShuttleConsoleTemplate';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider>;
}

const RECIPE_COSTS: Readonly<Record<string, number>> = { food: 6, water: 6, ore: 6, materials: 3, fuel: 6 };

/** The canonical committed wire reply the Boa recycling callable returns for a request. */
function committed(payload: Readonly<Record<string, unknown>>, reply: Readonly<{
  status?: 'committed' | 'replayed'; hostResourceRemaining: number; scrapRemaining: number;
  recyclingRevision: number; exchangesThisCycle: number;
}>) {
  return { status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: 'boa',
    hostShipId: payload.expectedHostShipId, recipeId: payload.recipeId, resourceId: payload.recipeId,
    resourceCost: RECIPE_COSTS[payload.recipeId as string], cycle: payload.expectedCycle, ...reply };
}

/** Answer each later command with the next of these replies. */
function answerInOrder(...replies: ((payload: Readonly<Record<string, unknown>>) => unknown)[]) {
  transport.handle((_callable, payload) => replies.shift()!(payload));
}

const sent = (index: number) => transport.calls[index]?.payload;
const timeout = () => Object.assign(new Error('raw timeout detail'), { code: 'functions/deadline-exceeded' });

const boa = SHUTTLECRAFT.find((craft) => craft.id === 'boa')!;
const control = {
  shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder', holderUid: 'holder', revision: 2,
} as ShuttleControlEntry;
const docking = { shuttleId: 'boa', shipId: 'aegis', dockedAt: 'now' } as ShuttleDocking;

function installSession(overrides: Partial<GameSession> = {}): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 3,
    activeRoleIds: ['capybara-captain', 'capybara-recycler'], activeVesselIds: ['capybara', 'aegis'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shipResources: {
      capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 },
      aegis: { ore: 6, fuel: 6, food: 8, water: 7, materials: 3, securityTeams: 9 },
    },
    shuttleCargo: { boa: { scrap: 3 } }, shuttleFuelled: { boa: true },
    shuttleControl: { boa: control }, shuttleDockings: [docking],
    ...overrides,
  } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

function renderBoa(currentControl = control, currentDocking: ShuttleDocking | undefined = docking, fuelled = true) {
  return render(<MemoryRouter><ShuttleConsoleTemplate shuttle={boa}
    captainName="Capybara Recycler" canLeave={false} control={currentControl}
    docking={currentDocking} fuelled={fuelled} /></MemoryRouter>, { wrapper: Commands });
}

function renderBoaPanel(currentControl = control, currentDocking: ShuttleDocking | undefined = docking, fuelled = true) {
  return render(<BoaRecyclingPanel control={currentControl} docking={currentDocking} fuelled={fuelled} />,
    { wrapper: Commands });
}

function staleResult(requestId: string, patch: Record<string, unknown> = {}) {
  return {
    status: 'stale', sessionId: 's1', requestId, shuttleId: 'boa',
    recipeId: 'water', expectedHostShipId: 'aegis',
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRecyclingRevision: 0, currentRecyclingRevision: 1,
    expectedCycle: 3, currentCycle: 3,
    ...patch,
  } as never;
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  commands = createCommandClient(transport);
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'boa-recycling-stable-id') });
  installSession();
});

afterEach(() => vi.unstubAllGlobals());

it('offers the printed recipes and submits one exchange against Boa’s current host', async () => {
  answerInOrder((payload) => committed(payload, {
    hostResourceRemaining: 1, scrapRemaining: 4, recyclingRevision: 1, exchangesThisCycle: 1,
  }));
  renderBoa();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).getByText(/trade one printed recipe from Boa’s docked host for 1 Scrap.*twice each cycle/i))
    .toBeInTheDocument();
  expect(within(panel).getByText(/Docked host \/\/ AEGIS \/\/ Boa Scrap \/\/ 3 \/\/ exchanges remaining this cycle \/\/ 2/))
    .toBeInTheDocument();
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Resource to recycle' }), { target: { value: 'water' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Water for 1 Scrap' }));
  await waitFor(() => expect(transport.calls).toEqual([{ callable: 'recycleWithBoa', payload: {
    sessionId: 's1', requestId: 'boa-recycling-stable-id', recipeId: 'water',
    expectedControlRevision: 2, expectedRecyclingRevision: 0,
    expectedCycle: 3, expectedHostShipId: 'aegis',
  } }]));
  expect(await within(panel).findByRole('status')).toHaveTextContent('Recycled 6 Water from AEGIS // Boa carries 4 Scrap.');
  expect(useSessionStore.getState().session?.shipResources?.aegis?.water).toBe(7);
  expect(useSessionStore.getState().session?.shuttleCargo?.boa?.scrap).toBe(3);
});

it.each([
  ['unfuelled', { fuelled: false }],
  ['stale phase', { turnPhase: { turn: 3, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z', airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false } } }],
  ['quota', { boaRecycling: { cycle: 3, revision: 2, exchangesThisCycle: 2 } }],
  ['low host stock', { shipResources: { capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 }, aegis: { ore: 6, fuel: 6, food: 5, water: 7, materials: 3, securityTeams: 9 } } }],
])('disables the exchange for %s', (_label, setup) => {
  const { fuelled, ...overrides } = setup as { fuelled?: boolean } & Partial<GameSession>;
  installSession(overrides);
  renderBoa(control, docking, fuelled ?? true);
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' })).toBeDisabled();
  expect(transport.calls).toEqual([]);
});

it('keeps a foreign role holder from recycling and explains the active holder boundary', () => {
  useSessionStore.getState().setIdentity(useSessionStore.getState().session!, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'capybara-captain', activeConsoleRoleId: 'capybara-captain', joinedAt: '',
  });
  renderBoa();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).getByText(/current Capybara Recycler holding Boa controls recycling/i)).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' })).toBeDisabled();
});

it('fails closed when the live Boa recycling projection is malformed', () => {
  installSession({ boaRecycling: null });
  renderBoa();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).getByText(/recycling history is unavailable/i)).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' })).toBeDisabled();
});

it('ignores an overtaken reply and releases only its own pending state', async () => {
  let resolveExchange!: (result: unknown) => void;
  answerInOrder(() => new Promise((resolve) => { resolveExchange = resolve; }));
  renderBoa();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  const button = within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' });
  fireEvent.click(button);
  expect(button).toBeDisabled();

  const current = useSessionStore.getState().session!;
  expect(acceptCallableSessionAuthority({ ...current, updatedAt: new Date().toISOString() }, 'holder')).toBe(true);
  await act(async () => {
    resolveExchange(committed(sent(0)!, {
      hostResourceRemaining: 2, scrapRemaining: 4, recyclingRevision: 1, exchangesThisCycle: 1,
    }));
  });

  expect(within(panel).queryByRole('status')).not.toBeInTheDocument();
  await waitFor(() => expect(button).not.toBeDisabled());
});

it('retries the exact command id after an uncertain response', async () => {
  answerInOrder(() => { throw timeout(); }, (payload) => committed(payload, {
    status: 'replayed', hostResourceRemaining: 2, scrapRemaining: 4, recyclingRevision: 1, exchangesThisCycle: 1,
  }));
  renderBoa();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' }));
  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
  expect(within(panel).queryByText(/raw timeout detail/)).not.toBeInTheDocument();
  fireEvent.click(within(panel).getByRole('button', { name: 'Retry exact recycling request' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual(sent(0));
  expect(await within(panel).findByRole('status')).toHaveTextContent('already recorded');
});

it.each([
  ['role loss', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, assignedRoleId: 'capybara-captain', activeConsoleRoleId: 'capybara-captain',
  })],
  ['Boa holder change', () => {
    const current = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...current, shuttleControl: { boa: { ...control, holderUid: 'other' } } });
  }],
  ['fleet group change', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, fleetGroupId: 'fleet-2',
  })],
  ['docking loss', () => {
    const current = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...current, shuttleDockings: [] });
  }],
  ['Capybara disabled', () => {
    const current = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...current, capybaraEnabled: false });
  }],
  ['Capybara removed from the active vessels', () => {
    const current = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...current, activeVesselIds: ['aegis'] });
  }],
])('disables the exact uncertain retry after %s', async (_label, loseAuthority) => {
  answerInOrder(() => { throw timeout(); });
  renderBoaPanel();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' }));
  await within(panel).findByRole('alert');

  act(loseAuthority);
  const retryButton = within(panel).getByRole('button', { name: 'Retry exact recycling request' });
  expect(retryButton).toBeDisabled();
  fireEvent.click(retryButton);
  expect(transport.calls).toHaveLength(1);
});

it('keeps the selected recipe and requires an explicit fresh-CAS retry after a stale reply', async () => {
  vi.stubGlobal('crypto', { randomUUID: vi.fn()
    .mockReturnValueOnce('boa-stale-first')
    .mockReturnValueOnce('boa-stale-retry') });
  answerInOrder(() => staleResult('boa-stale-first'), (payload) => committed(payload, {
    hostResourceRemaining: 1, scrapRemaining: 4, recyclingRevision: 2, exchangesThisCycle: 2,
  }));
  const view = renderBoaPanel();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Resource to recycle' }), { target: { value: 'water' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Water for 1 Scrap' }));

  expect(await within(panel).findByRole('status')).toHaveTextContent(/state changed/i);
  expect(within(panel).getByRole('combobox', { name: 'Resource to recycle' })).toHaveValue('water');
  expect(transport.calls).toHaveLength(1);

  const current = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...current,
    shuttleControl: { boa: { ...control, revision: 3 } },
    boaRecycling: { cycle: 3, revision: 1, exchangesThisCycle: 1 },
  }));
  view.rerender(<BoaRecyclingPanel control={{ ...control, revision: 3 }} docking={docking} fuelled />);
  const retryButton = within(panel).getByRole('button', { name: 'Retry 6 Water using current state' });
  expect(retryButton).toBeEnabled();
  fireEvent.click(retryButton);

  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual({
    sessionId: 's1', requestId: 'boa-stale-retry', recipeId: 'water',
    expectedControlRevision: 3, expectedRecyclingRevision: 1,
    expectedCycle: 3, expectedHostShipId: 'aegis',
  });
  expect(await within(panel).findByRole('status')).toHaveTextContent(/recycled 6 water/i);
});

it('accepts a stale reply after the newer snapshot and preserves the recipe until explicit retry', async () => {
  let resolveStale!: (value: unknown) => void;
  answerInOrder(() => new Promise((resolve) => { resolveStale = resolve; }));
  const view = renderBoaPanel();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Resource to recycle' }), { target: { value: 'materials' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 3 Materials for 1 Scrap' }));
  expect(transport.calls).toHaveLength(1);

  const current = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...current,
    shuttleControl: { boa: { ...control, revision: 3 } },
    boaRecycling: { cycle: 3, revision: 1, exchangesThisCycle: 1 },
  }));
  view.rerender(<BoaRecyclingPanel control={{ ...control, revision: 3 }} docking={docking} fuelled />);
  expect(within(panel).getByRole('combobox', { name: 'Resource to recycle' })).toHaveValue('materials');

  await act(async () => resolveStale(staleResult('boa-recycling-stable-id', { recipeId: 'materials' })));
  expect(await within(panel).findByRole('status')).toHaveTextContent(/state changed/i);
  expect(within(panel).getByRole('combobox', { name: 'Resource to recycle' })).toHaveValue('materials');
  expect(within(panel).getByRole('button', { name: 'Retry 3 Materials using current state' })).toBeEnabled();
  expect(transport.calls).toHaveLength(1);
});

it('shows normalised copy instead of the server text when the exchange is rejected', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: ledger revision 4 != 5'), { code: 'functions/permission-denied' });
  });
  renderBoaPanel();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' }));

  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('This command is not available to the current station.');
  expect(within(panel).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('offers no exact retry after the server clearly refuses the Boa recycling exchange, so the next choice starts fresh', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/failed-precondition' });
  });
  renderBoaPanel();
  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Food for 1 Scrap' }));

  expect(await within(panel).findByRole('alert')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /Retry exact recycling request/ })).not.toBeInTheDocument();
  expect(within(panel).queryByText(/Retry it safely with the same request id/)).not.toBeInTheDocument();
});

// #679 round 7: the server takes a Boa exchange while a hold keeps Coordination time left, even
// past the original deadline, and refuses it once the held window has none. The panel mirrors it.
it('sends a Boa exchange while a hold keeps Coordination time left past the original deadline (#679)', async () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 300_000) });
  answerInOrder((payload) => committed(payload, {
    hostResourceRemaining: 1, scrapRemaining: 4, recyclingRevision: 1, exchangesThisCycle: 1,
  }));
  renderBoa();

  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).queryByText('Boa recycling is available during a live Coordination Phase.')).not.toBeInTheDocument();
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Resource to recycle' }), { target: { value: 'water' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Recycle 6 Water for 1 Scrap' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(await within(panel).findByRole('status')).toHaveTextContent('Recycled 6 Water from AEGIS // Boa carries 4 Scrap.');
});

it('closes a Boa exchange with its reason once the held Coordination window has no time left (#679)', () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 0) });
  renderBoa();

  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).getByText('Boa recycling is available during a live Coordination Phase.')).toBeVisible();
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Resource to recycle' }), { target: { value: 'water' } });
  const submit = within(panel).getByRole('button', { name: 'Recycle 6 Water for 1 Scrap' });
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(transport.calls).toEqual([]);
});

// #679 round 10: while a pursuit emergency holds the fleet the server refuses this callable before
// the Coordination window is read, so the console closes with the server's line beside it.
it('closes a Boa exchange with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  installSession(pursuitEmergencyPause());
  renderBoa();

  const panel = screen.getByRole('region', { name: 'Boa recycling' });
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  fireEvent.change(within(panel).getByRole('combobox', { name: 'Resource to recycle' }), { target: { value: 'water' } });
  const submit = within(panel).getByRole('button', { name: 'Recycle 6 Water for 1 Scrap' });
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(transport.calls).toEqual([]);
});
