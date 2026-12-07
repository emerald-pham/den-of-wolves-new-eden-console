import { beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';

const mocks = vi.hoisted(() => ({
  collection: vi.fn((...args: unknown[]) => ({ kind: 'collection', args })),
  doc: vi.fn((...args: unknown[]) => ({ kind: 'document', args })),
  onSnapshot: vi.fn(),
  query: vi.fn((source: unknown, ...constraints: unknown[]) => ({ kind: 'query', source, constraints })),
  where: vi.fn((...args: unknown[]) => ({ kind: 'where', args })),
  listeners: [] as Array<{
    target: unknown;
    next: (snapshot: unknown) => void;
    error: (error: unknown) => void;
  }>,
}));

// #544: the real trade listeners run against a controllable Firestore
// listener fake, so each test holds the workspace in a chosen live-data state
// exactly as the subscription reports it. The offer commands are the real
// service, sent on the workspace's command client to the in-memory transport.
vi.mock('firebase/firestore', () => ({
  collection: mocks.collection,
  doc: mocks.doc,
  onSnapshot: mocks.onSnapshot,
  query: mocks.query,
  where: mocks.where,
}));
vi.mock('@/lib/firebase', () => ({ db: () => 'db', functions: () => 'functions' }));
vi.mock('@/lib/firestore', () => ({ db: () => 'db' }));

import SameTableTradeWorkspace from './SameTableTradeWorkspace';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';

const balances = {
  ore: 4, fuel: 2, food: 3, water: 1, materials: 5, securityTeams: 2,
} as const;
const nextBalances = { ...balances, ore: 3, fuel: 3 } as const;
const offer = {
  id: '3f23b456-789a-4abc-8def-0123456789ab',
  fromUid: 'bob', toUid: 'alice', tableId: 'aegis', revision: 1,
  quantities: { ore: 1 }, status: 'pending' as const,
};

function listenerTo(isTarget: (target: Record<string, unknown>) => boolean) {
  return mocks.listeners.find(({ target }) =>
    typeof target === 'object' && target !== null && isTarget(target as Record<string, unknown>));
}

const inventoryListener = () => listenerTo((target) => target.kind === 'document');
const offerListener = (field: 'toUid' | 'fromUid') => listenerTo((target) =>
  Array.isArray(target.constraints) &&
  (target.constraints as Array<{ args?: unknown[] }>).some((constraint) => constraint.args?.[0] === field));

function inventoryDocument(inventory: { revision: number; balances: typeof balances }) {
  return {
    type: 'player-held-resource-inventory',
    sessionId: 's1',
    playerUid: 'alice',
    revision: inventory.revision,
    balances: inventory.balances,
    baseline: {
      attestationId: '1f23b456-789a-4abc-8def-0123456789ab',
      attestedByUid: 'gm',
      revision: 0,
      balances,
      attestedAt: 'server-time',
    },
  };
}

/** A live server snapshot of this player's inventory; `null` means no baseline document exists. */
function emitInventory(inventory: { revision: number; balances: typeof balances } | null, fromCache = false) {
  inventoryListener()?.next({
    metadata: { fromCache },
    exists: () => inventory !== null,
    data: () => (inventory ? inventoryDocument(inventory) : undefined),
  });
}

function failInventory() {
  inventoryListener()?.error(new Error('permission-denied'));
}

function offerSnapshot(offers: readonly typeof offer[]) {
  return {
    metadata: { fromCache: false },
    docs: offers.map((row) => ({
      id: row.id,
      data: () => ({ type: 'same-table-trade-offer', sessionId: 's1', fleetGroupId: 'fleet-1', ...row }),
    })),
  };
}

function emitOffers(offers: { incoming: typeof offer[]; outgoing: typeof offer[] }) {
  offerListener('fromUid')?.next(offerSnapshot(offers.outgoing));
  offerListener('toUid')?.next(offerSnapshot(offers.incoming));
}

let transport: InMemoryCommandTransport;
const sentCommands = (callable: string) =>
  transport.calls.filter((call) => call.callable === callable).map(({ payload }) => payload);

function createdReply(payload: Readonly<Record<string, unknown>>) {
  return {
    status: 'created', sessionId: 's1',
    offer: { id: payload.offerId, fromUid: 'alice', toUid: payload.recipientUid },
  };
}

function committedReply(payload: Readonly<Record<string, unknown>>) {
  return {
    status: 'committed', sessionId: 's1', offerId: payload.offerId, revision: 2,
    inventory: { playerUid: 'alice', revision: 2, balances: nextBalances },
    receipt: {
      receiptId: payload.offerId, offerId: payload.offerId, fromUid: 'bob', toUid: 'alice',
      tableId: 'aegis', revision: 1,
      quantities: { ore: 1, fuel: 0, food: 0, water: 0, materials: 0, securityTeams: 0 },
    },
  };
}

function tradeServer(callable: string, payload: Readonly<Record<string, unknown>>) {
  if (callable === 'createSameTableTradeOffer') return createdReply(payload);
  if (callable === 'acceptSameTableTradeOffer') return committedReply(payload);
  throw new Error(`No in-memory reply for ${callable}.`);
}

function renderWorkspace() {
  return render(
    <CommandClientContext.Provider value={createCommandClient(transport)}>
      <SameTableTradeWorkspace
        sessionId="s1"
        currentPlayerUid="alice"
        currentPlayerName="Alice"
        fleetGroupId="fleet-1"
        counterparties={[{ id: 'bob', name: 'Bob' }]}
      />
    </CommandClientContext.Provider>,
  );
}

function publishLiveData() {
  emitInventory({ revision: 1, balances });
  emitOffers({ incoming: [offer], outgoing: [] });
}

beforeEach(() => {
  mocks.collection.mockClear();
  mocks.doc.mockClear();
  mocks.query.mockClear();
  mocks.where.mockClear();
  mocks.listeners = [];
  mocks.onSnapshot.mockReset();
  mocks.onSnapshot.mockImplementation((
    target: unknown,
    _options: unknown,
    next: (snapshot: unknown) => void,
    error: (error: unknown) => void,
  ) => {
    mocks.listeners.push({ target, next, error });
    return vi.fn();
  });
  transport = createInMemoryCommandTransport(tradeServer);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Aegis', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'alice', sessionId: 's1', displayName: 'Alice', role: 'player', seatId: null,
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('waits for its own live inventory and explains when no physical baseline has been attested', () => {
  renderWorkspace();
  expect(screen.getByRole('status')).toHaveTextContent(/checking your private held-token counts/i);
  expect(screen.queryByText(/baseline is not recorded/i)).not.toBeInTheDocument();

  act(() => emitInventory(null, true));
  expect(screen.getByRole('status')).toHaveTextContent(/checking your private held-token counts/i);
  expect(screen.queryByText(/baseline is not recorded/i)).not.toBeInTheDocument();

  act(() => emitInventory(null));
  expect(screen.getByText(/your personal held-token baseline is not recorded/i)).toBeVisible();
  expect(screen.getByText(/ask your facilitator to record the exact tokens already in your possession/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send exact offer' })).not.toBeInTheDocument();
});

it('reuses one offer ID after a retry and submits only the exact player-entered quantity', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    transport.handle(tradeServer);
    throw new Error('temporary network failure');
  });
  renderWorkspace();
  act(() => {
    emitInventory({ revision: 1, balances });
    emitOffers({ incoming: [], outgoing: [] });
  });

  await user.selectOptions(screen.getByRole('combobox', { name: 'Recipient' }), 'bob');
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '1');
  await user.click(screen.getByRole('button', { name: 'Send exact offer' }));
  await screen.findByRole('alert');
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '1');
  await user.click(screen.getByRole('button', { name: 'Send exact offer' }));

  await waitFor(() => expect(sentCommands('createSameTableTradeOffer')).toHaveLength(2));
  const [firstRequest, secondRequest] = sentCommands('createSameTableTradeOffer') as [Record<string, unknown>, Record<string, unknown>];
  expect(firstRequest.offerId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(secondRequest).toEqual(firstRequest);
  expect(firstRequest).toEqual({ sessionId: 's1', offerId: firstRequest.offerId, recipientUid: 'bob', quantities: { ore: 1 } });
  expect(await screen.findByRole('status')).toHaveTextContent(/offer sent to bob/i);
});

it('accepts the exact incoming offer and refreshes only this player’s returned balance', async () => {
  const user = userEvent.setup();
  renderWorkspace();
  act(() => publishLiveData());

  await user.click(screen.getByRole('button', { name: 'Accept exact offer from Bob' }));
  await waitFor(() => expect(sentCommands('acceptSameTableTradeOffer')).toEqual([{ sessionId: 's1', offerId: offer.id }]));
  expect(await screen.findByRole('status')).toHaveTextContent(/trade confirmed/i);
  const holdings = screen.getByLabelText('Your held tokens');
  expect(holdings).toHaveTextContent(/Ore\s+3/);
  expect(holdings).toHaveTextContent(/Fuel\s+3/);
  expect(screen.getByText(/only existing tabletop counts belong here/i)).toBeVisible();
});

it('clears private inventory when a listener loses live authority', () => {
  renderWorkspace();
  act(() => emitInventory({ revision: 1, balances }));
  expect(screen.getByRole('heading', { name: 'Same-table trade' })).toBeVisible();

  act(() => failInventory());
  expect(screen.getByRole('alert')).toHaveTextContent(/private counts are unavailable/i);
  expect(screen.queryByRole('heading', { name: 'Same-table trade' })).not.toBeInTheDocument();
});

it('shows the unavailable alert, not the checking copy, when the listener fails before its first snapshot', () => {
  renderWorkspace();
  act(() => failInventory());

  expect(screen.getByRole('alert')).toHaveTextContent(/private counts are unavailable/i);
  expect(screen.queryByText(/checking your private held-token counts/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/baseline is not recorded/i)).not.toBeInTheDocument();
});

// #679 round 13: the server now pauses a same-table offer and its acceptance for a pursuit
// emergency. The console closes both with the server's line beside them; only the exact retry of
// a request whose outcome is unknown stays open, because the server replays it.
const pauseFleet = () => act(() => useSessionStore.getState().setSession({
  ...useSessionStore.getState().session!, ...pursuitEmergencyPause(1),
}));
const unavailable = () => {
  throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
};

it('closes sending and accepting an offer with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  pauseFleet();
  renderWorkspace();
  act(() => publishLiveData());

  expect(screen.getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Recipient' }), 'bob');
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '1');
  const send = screen.getByRole('button', { name: 'Send exact offer' });
  const accept = screen.getByRole('button', { name: 'Accept exact offer from Bob' });
  for (const control of [send, accept]) {
    expect(control).toBeDisabled();
    expect(control).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
    await user.click(control);
  }
  expect(transport.calls).toEqual([]);
});

it('keeps the exact retry of an uncertain offer open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(unavailable);
  renderWorkspace();
  act(() => {
    emitInventory({ revision: 1, balances });
    emitOffers({ incoming: [], outgoing: [] });
  });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Recipient' }), 'bob');
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '1');
  await user.click(screen.getByRole('button', { name: 'Send exact offer' }));
  await screen.findByRole('alert');

  pauseFleet();
  transport.handle((_callable, payload) => ({ ...createdReply(payload), status: 'replayed' }));
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '1');
  const send = screen.getByRole('button', { name: 'Send exact offer' });
  expect(send).toBeEnabled();
  await user.click(send);
  await waitFor(() => expect(sentCommands('createSameTableTradeOffer')).toHaveLength(2));
  const [first, second] = sentCommands('createSameTableTradeOffer');
  expect(second).toEqual(first);
});

it('refuses a different offer after an uncertain one with the fleet pause reason, sending nothing (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(unavailable);
  renderWorkspace();
  act(() => {
    emitInventory({ revision: 1, balances });
    emitOffers({ incoming: [], outgoing: [] });
  });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Recipient' }), 'bob');
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '1');
  await user.click(screen.getByRole('button', { name: 'Send exact offer' }));
  await screen.findByRole('alert');

  pauseFleet();
  await user.type(screen.getByRole('spinbutton', { name: 'Ore amount' }), '2');
  await user.click(screen.getByRole('button', { name: 'Send exact offer' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(FLEET_PAUSE_AWAITING);
  expect(sentCommands('createSameTableTradeOffer')).toHaveLength(1);
});

it('keeps the exact retry of an uncertain acceptance open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(unavailable);
  renderWorkspace();
  act(() => publishLiveData());
  await user.click(screen.getByRole('button', { name: 'Accept exact offer from Bob' }));
  await screen.findByRole('alert');

  pauseFleet();
  transport.handle((_callable, payload) => ({ ...committedReply(payload), status: 'replayed' }));
  const accept = screen.getByRole('button', { name: 'Accept exact offer from Bob' });
  expect(accept).toBeEnabled();
  await user.click(accept);
  await waitFor(() => expect(sentCommands('acceptSameTableTradeOffer')).toHaveLength(2));
  const [first, second] = sentCommands('acceptSameTableTradeOffer');
  expect(second).toEqual(first);
});

// #679 round 14 (review R13-N3): only an unknown outcome keeps the acceptance open during the
// pause. After a confirmed refusal the server would refuse it again, so it closes.
it('closes an acceptance after a confirmed refusal while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/failed-precondition' });
  });
  renderWorkspace();
  act(() => publishLiveData());
  await user.click(screen.getByRole('button', { name: 'Accept exact offer from Bob' }));
  await screen.findByRole('alert');

  pauseFleet();
  const accept = screen.getByRole('button', { name: 'Accept exact offer from Bob' });
  expect(accept).toBeDisabled();
  expect(accept).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  await user.click(accept);
  expect(sentCommands('acceptSameTableTradeOffer')).toHaveLength(1);
});
