import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { androidProofAction } from './androidProofService';

let transport: InMemoryCommandTransport;

function seed(session: Record<string, unknown>) {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Table', joinCode: '4821', ownerUid: 'gm1',
    createdAt: '', updatedAt: '', ...session } as never,
  { uid: 'u1', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null, joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  // The server answers with the disclosure flag, which carries no request id.
  transport = createInMemoryCommandTransport(() => ({ disclosed: true }));
  seed({ phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setPrivateLoyalty({ kind: 'android', suspicion: null });
});

it('calls the server-owned Android disclosure action with the current session', async () => {
  const sent = await createCommandClient(transport).send(androidProofAction());

  expect(sent).toEqual({ kind: 'reply', reply: { disclosed: true } });
  expect(transport.calls).toEqual([{ callable: 'revealAndroidProof',
    payload: { sessionId: 's1', requestId: expect.any(String) } }]);
});

it('does not call the server for a non-Android private card', () => {
  useSessionStore.getState().setPrivateLoyalty({ kind: 'fleet-loyalist', suspicion: 0 });

  expect(() => androidProofAction()).toThrow(/only the Android holder/i);
  expect(transport.calls).toEqual([]);
});
