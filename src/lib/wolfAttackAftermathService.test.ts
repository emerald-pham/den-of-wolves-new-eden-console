import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { wolfAttackAftermathAction } from './wolfAttackAftermathService';

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'doctor-1', sessionId: 's1', displayName: 'Doctor', role: 'player', seatId: null,
    replacementRoleId: 'doctor', activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('accepts the committed aftermath reply for this attack and action', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    mitigated: [] }));

  const result = await createCommandClient(transport)
    .send(wolfAttackAftermathAction('attack-7', { action: 'doctor', selectedShipIds: ['aegis'] }));

  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed', attackId: 'attack-7', action: 'doctor' } });
});

it('rejects an aftermath reply for a different attack', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    attackId: 'attack-6' }));

  const result = await createCommandClient(transport)
    .send(wolfAttackAftermathAction('attack-7', { action: 'warrior-salvage' }));

  expect(result).toMatchObject({ kind: 'error' });
});
