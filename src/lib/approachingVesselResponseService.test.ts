import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { recordApproachingVesselResponse } from './approachingVesselResponseService';

let transport: InMemoryCommandTransport;
let commands: CommandClient;
const response = { vesselReality: 'trap', responseChoices: [], coordinationActions: [],
  responseInstructions: 'Hold position.', rationale: 'Trap.' } as const;

beforeEach(() => {
  // The server answers with the recorded ruling.
  transport = createInMemoryCommandTransport(() => ({ status: 'committed' }));
  commands = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    currentTurn: 3, createdAt: '', updatedAt: '' },
  { uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.setState({ gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm' } as never,
    gmCrisisState: { crisisKind: 'approaching-vessel', state: 'debated', revision: 6, crisisId: 'crisis-2' } as never });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('records the debated ruling through the command transport against the crisis and response revisions', async () => {
  await recordApproachingVesselResponse(response, 1, commands);

  expect(transport.calls).toEqual([{ callable: 'recordApproachingVesselResponse', payload: { sessionId: 's1',
    instanceId: 'bridge', requestId: expect.any(String), expectedCrisisRevision: 6, expectedResponseRevision: 1,
    crisisId: 'crisis-2', ...response } }]);
});

it('shows normalised copy instead of the server text when the ruling is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('crisis-2 state recorded != debated'), { code: 'functions/failed-precondition' });
  });

  await expect(recordApproachingVesselResponse(response, 1, commands))
    .rejects.toThrow('The command could not be completed. Refresh the live state and try again.');
});
