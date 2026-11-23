import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { admiralDirectiveAction } from './admiralDirectiveService';

let transport: InMemoryCommandTransport;

beforeEach(() => {
  // The server replies with the directive state, which carries no request id.
  transport = createInMemoryCommandTransport(() => ({ revision: 4, entries: [] }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Session', joinCode: '123456', phase: 'active', ownerUid: 'u1',
    createdAt: '', updatedAt: '', currentTurn: 2,
    admiralDirectives: { revision: 3, entries: [] },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player',
    seatId: null, activeConsoleRoleId: 'admiral', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('publishes against the current server revision without optimistic mutation', async () => {
  const result = await createCommandClient(transport).send(admiralDirectiveAction('defence-coordination', 'Hold formation.'));

  expect(result.kind).toBe('reply');
  expect(transport.calls).toEqual([{ callable: 'publishAdmiralDirectiveCommand', payload: {
    sessionId: 's1', requestId: expect.any(String), kind: 'defence-coordination',
    text: 'Hold formation.', expectedRevision: 3 } }]);
  expect(useSessionStore.getState().session?.admiralDirectives?.entries).toEqual([]);
});

it('rejects cached authority before calling the server', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');

  const result = await createCommandClient(transport).send(admiralDirectiveAction('fleet-policy', 'Conserve fuel.'));

  expect(result).toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/live|reconnect/i) } });
  expect(transport.calls).toEqual([]);
});
