import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

const mocks = vi.hoisted(() => ({ call: vi.fn(), callable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.callable }));
vi.mock('./firebase', () => ({ functions: () => 'functions' }));

import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { maintenanceAction, maintenanceRollbackAction, rollbackMaintenance, runMaintenance } from './maintenanceService';

beforeEach(() => {
  mocks.call.mockReset();
  mocks.callable.mockReset();
  mocks.call.mockResolvedValue({ data: { status: 'committed' } });
  mocks.callable.mockReturnValue(mocks.call);
  useSessionStore.getState().reset();
  useSessionStore.setState({
    connection: 'live',
    sessionSnapshotFreshness: 'server',
    session: {
      id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'u1',
      createdAt: '', updatedAt: '',
    },
    me: {
      uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '',
    },
    gmInstance: {
      id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '',
    },
  });
});

/** The in-memory server echoes each request's identity, as the maintenance callables do. */
function committingTransport(): InMemoryCommandTransport {
  return createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload }));
}

function unavailableOnce(transport: InMemoryCommandTransport): void {
  transport.handle(() => {
    transport.handle((_next, retry) => ({ status: 'committed', ...retry }));
    throw Object.assign(new Error('unavailable'), { code: 'functions/unavailable' });
  });
}

it('sends maintenance and rollback through their callables with the GM instance', async () => {
  const transport = committingTransport();
  const client = createCommandClient(transport);

  await expect(client.send(maintenanceAction('aegis', 'begin', 2))).resolves.toMatchObject({ kind: 'reply' });
  await expect(client.send(maintenanceRollbackAction('aegis', 2))).resolves.toMatchObject({ kind: 'reply' });

  expect(transport.calls).toEqual([
    { callable: 'runMaintenance', payload: { sessionId: 's1', shipId: 'aegis', action: 'begin', expectedRevision: 2,
      instanceId: 'gm1', requestId: expect.any(String) } },
    { callable: 'rollbackMaintenance', payload: { sessionId: 's1', shipId: 'aegis', expectedRevision: 2,
      instanceId: 'gm1', requestId: expect.any(String) } },
  ]);
});

it('reuses the Reactor request after a transient failure instead of charging twice', async () => {
  const transport = committingTransport();
  const client = createCommandClient(transport);
  unavailableOnce(transport);

  await expect(client.send(maintenanceAction('aegis', 'reactor', 5, { consoles: ['jump-drive'] })))
    .resolves.toMatchObject({ kind: 'error', error: { code: 'unavailable' } });
  await client.send(maintenanceAction('aegis', 'reactor', 5, { consoles: ['jump-drive'] }));

  const [first, retry] = transport.calls.map((call) => call.payload);
  expect(first?.requestId).toEqual(expect.any(String));
  expect(retry).toEqual(first);
});

it('carries optional Capybara Scrap production through a transient retry unchanged', async () => {
  const transport = committingTransport();
  const client = createCommandClient(transport);
  unavailableOnce(transport);
  const choices = { productionConsoleId: 'advanced-hydroponics' as const, productionScrap: true };

  await client.send(maintenanceAction('capybara', 'production', 6, choices));
  await client.send(maintenanceAction('capybara', 'production', 6, choices));

  const [first, retry] = transport.calls.map((call) => call.payload);
  expect(first).toEqual(expect.objectContaining({
    shipId: 'capybara', action: 'production', expectedRevision: 6,
    productionConsoleId: 'advanced-hydroponics', productionScrap: true,
  }));
  expect(retry).toEqual(first);
});

it('treats a refuel choice listed in another order as the same retried maintenance attempt', async () => {
  const transport = committingTransport();
  const client = createCommandClient(transport);
  unavailableOnce(transport);

  await client.send(maintenanceAction('aegis', 'bays', 3, { refuels: { 'shuttle-bay-zeta': 'boa', 'shuttle-bay-omega': 'macaw' } }));
  await client.send(maintenanceAction('aegis', 'bays', 3, { refuels: { 'shuttle-bay-omega': 'macaw', 'shuttle-bay-zeta': 'boa' } }));

  const [first, retry] = transport.calls.map((call) => call.payload.requestId);
  expect(retry).toBe(first);
});

it('accepts a stale maintenance reply bound to this ship and action', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ ...payload, status: 'stale', currentRevision: 3 }));

  const result = await createCommandClient(transport).send(maintenanceAction('aegis', 'storage', 2));

  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'stale', shipId: 'aegis', action: 'storage' } });
});

it('rejects a maintenance reply for a different ship', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload, shipId: 'dione' }));

  const result = await createCommandClient(transport).send(maintenanceAction('aegis', 'storage', 2));

  expect(result).toMatchObject({ kind: 'error' });
});

it('refuses a maintenance rollback without a connected GM instance before sending', () => {
  useSessionStore.setState({ gmInstance: null });

  expect(() => maintenanceRollbackAction('aegis', 2)).toThrow('A connected GM instance is required to roll back maintenance.');
});

it.each([
  ['maintenance', () => runMaintenance('aegis', 'begin', 2)],
  ['rollback', () => rollbackMaintenance('aegis', 2)],
] as const)('rejects cache-backed %s authority before creating a callable', async (_name, invoke) => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(invoke()).rejects.toThrow(/live session state/i);
  expect(mocks.callable).not.toHaveBeenCalled();
});
