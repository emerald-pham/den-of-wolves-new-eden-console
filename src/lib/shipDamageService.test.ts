import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { assignShipDamageAction, repairAllShipDamageAction } from './shipDamageService';

/** The server binds a vessel-action reply to its request through the envelope's idempotency key. */
function envelope(payload: Readonly<Record<string, unknown>>) {
  return { actorUid: 'u1', actorRoleId: null, vesselId: payload.shipId, turn: 1, phase: 'active', revision: 1,
    idempotencyKey: payload.requestId, auditId: `add-damage-${String(payload.requestId)}` };
}

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport((callable, payload) => callable === 'addShipDamage'
    ? { destroyed: false, card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false, ...envelope(payload) }
    : { repaired: true, ...envelope(payload) });
  useSessionStore.getState().reset();
  useSessionStore.setState({ connection: 'live',
    sessionSnapshotFreshness: 'server',
    session: { id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'u1', createdAt: '', updatedAt: '' },
    me: { uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' },
    gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' },
  });
});

it('requests one authoritative draw with GM identity and returns the drawn card', async () => {
  const result = await createCommandClient(transport).send(assignShipDamageAction('aegis'));

  expect(result).toMatchObject({ kind: 'reply', reply: { destroyed: false,
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false } });
  expect(transport.calls).toEqual([{ callable: 'addShipDamage', payload: {
    sessionId: 's1', shipId: 'aegis', instanceId: 'gm1', expectedRevision: 0, requestId: expect.any(String) } }]);
  expect(useSessionStore.getState().session?.shipDamage).toBeUndefined();
});

it('accepts a draw only when the reply is bound to this request and ship', async () => {
  transport.handle((_callable, payload) => ({ destroyed: true, ...envelope({ ...payload, requestId: 'another-request' }) }));

  const result = await createCommandClient(transport).send(assignShipDamageAction('aegis'));

  expect(result).toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('refuses a non-GM assignment before anything is sent', () => {
  useSessionStore.setState({ gmInstance: null });

  expect(() => assignShipDamageAction('aegis')).toThrow(/GM instance/);
  expect(transport.calls).toEqual([]);
});

it('rejects damage commands authorized only by a cached session', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');

  const result = await createCommandClient(transport).send(assignShipDamageAction('aegis'));

  expect(result).toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/live session state/i) } });
  expect(transport.calls).toEqual([]);
});

it('requests GM repair through its callable against the current vessel revision', async () => {
  useSessionStore.setState({ session: { ...useSessionStore.getState().session!, vesselActionRevisions: { aegis: 3 } } });

  const result = await createCommandClient(transport).send(repairAllShipDamageAction('aegis'));

  expect(result).toMatchObject({ kind: 'reply', reply: { repaired: true } });
  expect(transport.calls).toEqual([{ callable: 'repairAllShipDamage', payload: {
    sessionId: 's1', shipId: 'aegis', instanceId: 'gm1', expectedRevision: 3, requestId: expect.any(String) } }]);
});
