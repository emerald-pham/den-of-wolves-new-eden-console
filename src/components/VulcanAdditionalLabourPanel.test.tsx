import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import VulcanAdditionalLabourPanel from './VulcanAdditionalLabourPanel';

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    message: 'Hydroponics: spent 1 water, generated 3 food.' }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 1,
    createdAt: '', updatedAt: '', activeVesselIds: ['aegis', 'dione'],
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2099-09-12T17:00:00.000Z', openAirspaceEndsAt: '2099-09-12T18:00:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    smallShipStates: {
      vulcan: {
        id: 'vulcan', hostShipId: 'aegis', dockingRevision: 1, population: 15_000, unrest: 0,
        cycle: { step: 5, revision: 3, turn: 1, results: {}, charges: ['additional-labour-1'] },
      },
    },
    maintenanceCycles: { dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } },
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
    assignedRoleId: null, replacementRoleId: 'vulcan-captain', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

function renderPanel() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <VulcanAdditionalLabourPanel />
  </CommandClientContext.Provider>);
}

it('shows normalised copy instead of the server text when Additional Labour is rejected', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: dione cycle 0 != 1'), { code: 'functions/permission-denied' });
  });
  renderPanel();

  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'hydroponics');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));

  expect(await screen.findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
  expect(transport.calls).toHaveLength(1);
});

// #645 round 3: the Vulcan's host reads by its printed name, never its id.
it('names the Vulcan\'s host ship by its printed name', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, activeVesselIds: ['refinery-124', 'dione'], smallShipStates: {
    vulcan: { ...session.smallShipStates!.vulcan!, hostShipId: 'refinery-124' } } } as never);
  renderPanel();
  expect(screen.getByText(/^Remaining uses this cycle:/)).toHaveTextContent(
    'Remaining uses this cycle: 1 // docked with Refinery 124');
});

// #679 round 4: the server refuses the Vulcan Captain's new Additional Labour order once the
// Coordination deadline passes, though the airspace stays lifted until the cycle advances. The
// panel counts the deadline on the session's server-time floor, closes a new order and says why
// beside it. The facilitator's order keeps its timing, and the exact retry of an uncertain order
// stays open so the Captain can still learn what the server recorded.
const LABOUR_CLOSED = 'Coordination window closed // Additional Labour is only available during Coordination Phase. Wait for the next cycle.';

function closeLabourCoordination(): void {
  const session = useSessionStore.getState().session!;
  const now = Date.now();
  // This device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  useSessionStore.getState().setSession({
    ...session,
    updatedAt: new Date(now + 90_000).toISOString(),
    turnPhase: { ...session.turnPhase!, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 30_000).toISOString() },
  });
}

it('closes a new Additional Labour order with the Coordination window on the server-time floor and says why (#679)', async () => {
  const user = userEvent.setup();
  closeLabourCoordination();
  renderPanel();

  const use = screen.getByRole('button', { name: /use additional labour/i });
  expect(use).toBeDisabled();
  expect(use).toHaveAccessibleDescription(LABOUR_CLOSED);
  expect(screen.getByText(LABOUR_CLOSED)).toBeVisible();
  await user.click(use);
  expect(transport.calls).toEqual([]);
});

it('leaves the facilitator\'s Additional Labour open after the Coordination window closes (#679)', () => {
  closeLabourCoordination();
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, role: 'gm', replacementRoleId: null });
  renderPanel();

  expect(screen.getByRole('button', { name: /use additional labour/i })).toBeEnabled();
  expect(screen.queryByText(LABOUR_CLOSED)).not.toBeInTheDocument();
});

it('still sends the exact retry of an uncertain Additional Labour order after the Coordination window closes (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('The connection closed before confirmation.'), { code: 'functions/unavailable' });
  });
  renderPanel();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'hydroponics');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));
  expect(await screen.findByRole('alert')).toBeVisible();

  act(() => closeLabourCoordination());
  transport.handle((_callable, payload) => ({ status: 'replayed', ...payload,
    message: 'Hydroponics: spent 1 water, generated 3 food.' }));
  // Review R4-N2: the open control reads as the retry it is, as on the other consoles.
  const retry = screen.getByRole('button', { name: 'Retry same order' });
  expect(retry).toBeEnabled();
  expect(screen.queryByRole('button', { name: /use additional labour/i })).not.toBeInTheDocument();
  await user.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(transport.calls[1]!.payload.requestId).toBe(transport.calls[0]!.payload.requestId);
});

// #679 round 5 (review R4-S1): only an order whose outcome is unknown keeps its retry after the
// deadline. Once the server confirms a refusal, the order is settled and the closed window applies.
it('closes the Additional Labour retry once the server confirms its refusal after the Coordination window closes (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('The connection closed before confirmation.'), { code: 'functions/unavailable' });
  });
  renderPanel();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'hydroponics');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));
  expect(await screen.findByRole('alert')).toBeVisible();

  act(() => closeLabourCoordination());
  transport.handle(() => {
    throw Object.assign(new Error('raw refusal'), { code: 'functions/failed-precondition' });
  });
  await user.click(screen.getByRole('button', { name: 'Retry same order' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));

  const use = await screen.findByRole('button', { name: /use additional labour/i });
  expect(use).toBeDisabled();
  expect(use).toHaveAccessibleDescription(LABOUR_CLOSED);
  await user.click(use);
  expect(transport.calls).toHaveLength(2);
});

// #679 round 6 (review R5-S1): the retry stays open only for the exact order whose outcome is
// unknown. A changed order is a new order, so after the deadline it is closed and named as one.
it('closes a changed Additional Labour order after the Coordination window closes, though an earlier order is uncertain (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('The connection closed before confirmation.'), { code: 'functions/unavailable' });
  });
  renderPanel();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'hydroponics');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));
  expect(await screen.findByRole('alert')).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'water-reclamation');

  act(() => closeLabourCoordination());
  const use = screen.getByRole('button', { name: 'Use Additional Labour // 1 left' });
  expect(use).toBeDisabled();
  expect(use).toHaveAccessibleDescription(LABOUR_CLOSED);
  expect(screen.queryByRole('button', { name: 'Retry same order' })).not.toBeInTheDocument();
  await user.click(use);
  expect(transport.calls).toHaveLength(1);
});
