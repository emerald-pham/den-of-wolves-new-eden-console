import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { vulcanLabourAction } from './vulcanLabourService';

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'vulcan-1', sessionId: 's1', displayName: 'Vulcan', role: 'player', seatId: null,
    replacementRoleId: 'vulcan-captain', activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends exactly the Additional Labour fields and returns the committed reply for that target', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    message: 'Fuel Refinery: refined 12 ore.' }));

  const result = await createCommandClient(transport).send(vulcanLabourAction({
    sourceConsoleId: 'additional-labour-1', targetShipId: 'refinery-124', targetConsoleId: 'fuel-refinery-ii',
    expectedRevision: 3, targetExpectedRevision: 2, productionOreAmount: 12,
  }));

  expect(transport.calls).toEqual([{ callable: 'runVulcanAdditionalLabour', payload: {
    sessionId: 's1', requestId: expect.any(String), sourceConsoleId: 'additional-labour-1',
    targetShipId: 'refinery-124', targetConsoleId: 'fuel-refinery-ii', expectedRevision: 3,
    targetExpectedRevision: 2, productionOreAmount: 12,
  } }]);
  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed', message: 'Fuel Refinery: refined 12 ore.' } });
});

it('rejects a reply for a different target console', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    targetConsoleId: 'hydroponics' }));

  const result = await createCommandClient(transport).send(vulcanLabourAction({
    sourceConsoleId: 'additional-labour-1', targetShipId: 'dione', targetConsoleId: 'medical-bay',
    expectedRevision: 3, targetExpectedRevision: 0,
  }));

  expect(result).toMatchObject({ kind: 'error' });
});
