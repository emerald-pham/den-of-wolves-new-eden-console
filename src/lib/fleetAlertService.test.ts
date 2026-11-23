import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { fleetRedAlertAction } from './fleetAlertService';

let transport: InMemoryCommandTransport;

beforeEach(() => {
  // The server replies with the new alert state, which carries no request id.
  transport = createInMemoryCommandTransport((_callable, payload) => ({ active: payload.active, revision: 4 }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'u1', createdAt: '', updatedAt: '', fleetRedAlert: { active: true, revision: 3 } },
    { uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: null, joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the current revision to the callable without optimistically changing shared state', async () => {
  const result = await createCommandClient(transport).send(fleetRedAlertAction(false));

  expect(result.kind).toBe('reply');
  expect(transport.calls).toEqual([{ callable: 'setFleetRedAlert', payload: {
    sessionId: 's1', active: false, expectedRevision: 3, requestId: expect.any(String) } }]);
  expect(useSessionStore.getState().session?.fleetRedAlert?.active).toBe(true);
});

it('rejects offline commands without queueing a delayed warning', async () => {
  useSessionStore.getState().setConnection('offline');

  const result = await createCommandClient(transport).send(fleetRedAlertAction(true));

  expect(result).toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/Reconnect/) } });
  expect(transport.calls).toEqual([]);
});

it('rejects cache-backed commands even when the connection label is live', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');

  const result = await createCommandClient(transport).send(fleetRedAlertAction(true));

  expect(result).toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/live session state/i) } });
  expect(transport.calls).toEqual([]);
});

it('includes the GM instance for observer write mode', async () => {
  useSessionStore.setState({ gmInstance: { id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: '', claimedAt: '' } });

  await createCommandClient(transport).send(fleetRedAlertAction(false));

  expect(transport.calls[0]?.payload).toEqual({ sessionId: 's1', active: false, expectedRevision: 3,
    instanceId: 'gm1', requestId: expect.any(String) });
});

it('transmits custom alert copy with the authoritative revision', async () => {
  await createCommandClient(transport).send(fleetRedAlertAction(true, 'hold position'));

  expect(transport.calls[0]?.payload).toEqual({ sessionId: 's1', active: true, expectedRevision: 3,
    text: 'HOLD POSITION', requestId: expect.any(String) });
});
