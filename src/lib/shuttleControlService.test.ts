import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { transferShuttleControlAction } from './shuttleControlService';

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'owner', sessionId: 's1', displayName: 'Owner', role: 'player', seatId: null,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends a handoff with the observed revision and no optimistic mutation', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', ...payload, previousHolderUid: 'owner', holderUid: 'crew', ownerUid: 'owner', revision: 4,
  }));

  const result = await createCommandClient(transport, () => 'request-1')
    .send(transferShuttleControlAction('starlight', 'handoff', 3, 'crew'));

  expect(transport.calls).toEqual([{ callable: 'transferShuttleControlCommand', payload: {
    sessionId: 's1', requestId: 'request-1', shuttleId: 'starlight',
    action: 'handoff', expectedRevision: 3, targetUid: 'crew',
  } }]);
  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed', holderUid: 'crew', revision: 4 } });
  expect(useSessionStore.getState().session?.shuttleControl).toBeUndefined();
});

it('sends a facilitator reclaim from the live GM instance without a target', async () => {
  useSessionStore.getState().setGmInstance({ id: 'gm-instance-1' } as never);
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload }));

  await createCommandClient(transport, () => 'request-1')
    .send(transferShuttleControlAction('starlight', 'reclaim', 4));

  expect(transport.calls[0]?.payload).toEqual({
    sessionId: 's1', requestId: 'request-1', shuttleId: 'starlight',
    action: 'reclaim', expectedRevision: 4, instanceId: 'gm-instance-1',
  });
});

it.each([
  ['shuttle', { shuttleId: 'macaw' }],
  ['action', { action: 'reclaim' }],
  ['session', { sessionId: 's2' }],
])('rejects a transfer reply for a different %s', async (_label, mismatch) => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', ...payload, ...mismatch,
  }));

  const result = await createCommandClient(transport)
    .send(transferShuttleControlAction('starlight', 'handoff', 3, 'crew'));

  expect(result).toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});
