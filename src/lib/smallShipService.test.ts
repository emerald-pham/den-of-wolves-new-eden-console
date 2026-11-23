import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { runVoyage33Maintenance } from './smallShipService';

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => ({ status: 'committed' }));
  useSessionStore.getState().reset();
  useSessionStore.setState({
    connection: 'live',
    sessionSnapshotFreshness: 'server',
    session: {
      id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'u1',
      createdAt: '', updatedAt: '', currentTurn: 1,
    },
    me: {
      uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '',
    },
    gmInstance: {
      id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '',
    },
  });
});

it('sends the docking revision with the maintenance CAS cursor', async () => {
  await runVoyage33Maintenance('begin', 4, 2, { foodLevel: 1 }, 'voyage-maint-1', undefined, undefined, transport);
  expect(transport.calls).toEqual([{ callable: 'runVoyage33Maintenance', payload: {
    sessionId: 's1', shipId: 'voyage-33-0', action: 'begin', expectedRevision: 4,
    expectedDockingRevision: 2, expectedCycle: 1, foodLevel: 1, requestId: 'voyage-maint-1', instanceId: 'gm1',
  } }]);
});

it('keeps the docking revision in a transient retry payload', async () => {
  transport.handle(() => { throw { code: 'functions/unavailable' }; });
  await expect(runVoyage33Maintenance('rations', 5, 3, { waterLevel: 1 }, 'voyage-retry', undefined, undefined, transport))
    .rejects.toMatchObject({ code: 'functions/unavailable' });
  transport.handle(() => ({ status: 'committed' }));
  await runVoyage33Maintenance('rations', 5, 3, { waterLevel: 1 }, 'voyage-retry', undefined, undefined, transport);
  expect(transport.calls[1]?.payload).toEqual(transport.calls[0]?.payload);
});


it('keeps the captured cycle when the live store has advanced before sending or reconciling', async () => {
  useSessionStore.setState({ session: { ...useSessionStore.getState().session!, currentTurn: 2 } });
  await runVoyage33Maintenance('begin', 0, 0, {}, 'old-cycle', 1, true, transport);
  expect(transport.calls[0]?.payload).toEqual(expect.objectContaining({ requestId: 'old-cycle', expectedCycle: 1, reconcileOnly: true }));
});
