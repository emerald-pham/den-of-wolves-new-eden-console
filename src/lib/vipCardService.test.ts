import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { drawVipCardAction, rerollVipUnrestAction, transferVipCardAction } from './vipCardService';

/** A VIP card reply carries the request id as its vessel envelope's idempotency key, even when stale. */
function vipReply(payload: Readonly<Record<string, unknown>>, status: 'committed' | 'stale' = 'committed') {
  return { status, sessionId: payload.sessionId, vesselId: payload.shipId ?? 'dione', idempotencyKey: payload.requestId };
}

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => vipReply(payload));
  useSessionStore.getState().reset();
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null,
    session: { id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'u1', createdAt: '', updatedAt: '' },
    me: { uid: 'u1', sessionId: 's1', displayName: 'Host', role: 'player', seatId: null, joinedAt: '' },
  });
});

it('draws a Dione VIP card against the maintenance revision for the acting console', async () => {
  const result = await createCommandClient(transport).send(drawVipCardAction(3, 'vip-host'));

  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls).toEqual([{ callable: 'drawVipCard', payload: { sessionId: 's1', shipId: 'dione',
    expectedRevision: 3, consoleRoleId: 'vip-host', requestId: expect.any(String) } }]);
});

it('transfers a card to another player against the hand revision', async () => {
  const result = await createCommandClient(transport).send(transferVipCardAction('party-deck', 'u2', 4));

  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls).toEqual([{ callable: 'transferVipCard', payload: { sessionId: 's1', cardId: 'party-deck',
    targetUid: 'u2', expectedRevision: 4, requestId: expect.any(String) } }]);
});

it('rerolls one unrest die with the GM instance in observer write mode', async () => {
  useSessionStore.setState({ gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' } });

  await createCommandClient(transport).send(rerollVipUnrestAction('aegis', 'party-deck', 1, 4));

  expect(transport.calls).toEqual([{ callable: 'rerollVipUnrest', payload: { sessionId: 's1', shipId: 'aegis',
    cardId: 'party-deck', dieIndex: 1, expectedRevision: 4, instanceId: 'gm1', requestId: expect.any(String) } }]);
});

it('accepts a stale reply bound to this request as a settled outcome', async () => {
  transport.handle((_callable, payload) => vipReply(payload, 'stale'));

  const result = await createCommandClient(transport).send(drawVipCardAction(3));

  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'stale' } });
});

it('rejects a reply bound to another request', async () => {
  transport.handle((_callable, payload) => vipReply({ ...payload, requestId: 'another-request' }));

  const result = await createCommandClient(transport).send(transferVipCardAction('party-deck', 'u2', 4));

  expect(result).toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});
