import { beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';

const mocks = vi.hoisted(() => ({
  subscribeInventory: vi.fn(),
  subscribeOffers: vi.fn(),
}));

// #541: only the two Firestore listeners are replaced, so each test can hold
// the workspace in a chosen live-data state. The offer commands are the real
// service, sent on the workspace's command client to the in-memory transport.
vi.mock('@/lib/sameTableTradeService', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  subscribeSameTableTradeInventory: mocks.subscribeInventory,
  subscribeSameTableTradeOffers: mocks.subscribeOffers,
}));

import SameTableTradeWorkspace from './SameTableTradeWorkspace';

const balances = {
  ore: 4, fuel: 2, food: 3, water: 1, materials: 5, securityTeams: 2,
} as const;
const nextBalances = { ...balances, ore: 3, fuel: 3 } as const;
const offer = {
  id: '3f23b456-789a-4abc-8def-0123456789ab',
  fromUid: 'bob', toUid: 'alice', tableId: 'aegis', revision: 1,
  quantities: { ore: 1 }, status: 'pending' as const,
};
let emitInventory: ((inventory: { revision: number; balances: typeof balances } | null) => void) | undefined;
let failInventory: (() => void) | undefined;
let emitOffers: ((offers: { incoming: typeof offer[]; outgoing: typeof offer[] }) => void) | undefined;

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
  emitInventory?.({ revision: 1, balances });
  emitOffers?.({ incoming: [offer], outgoing: [] });
}

beforeEach(() => {
  mocks.subscribeInventory.mockReset();
  mocks.subscribeOffers.mockReset();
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
  emitInventory = undefined;
  failInventory = undefined;
  emitOffers = undefined;
  mocks.subscribeInventory.mockImplementation((_sessionId, _uid, onInventory, onError) => {
    emitInventory = onInventory;
    failInventory = onError;
    return vi.fn();
  });
  mocks.subscribeOffers.mockImplementation((...args) => {
    emitOffers = args[3] as typeof emitOffers;
    return vi.fn();
  });
});

it('waits for its own live inventory and explains when no physical baseline has been attested', () => {
  renderWorkspace();
  expect(screen.getByRole('status')).toHaveTextContent(/checking your private held-token counts/i);

  act(() => emitInventory?.(null));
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
    emitInventory?.({ revision: 1, balances });
    emitOffers?.({ incoming: [], outgoing: [] });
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
  act(() => emitInventory?.({ revision: 1, balances }));
  expect(screen.getByRole('heading', { name: 'Same-table trade' })).toBeVisible();

  act(() => failInventory?.());
  expect(screen.getByRole('alert')).toHaveTextContent(/private counts are unavailable/i);
  expect(screen.queryByRole('heading', { name: 'Same-table trade' })).not.toBeInTheDocument();
});
