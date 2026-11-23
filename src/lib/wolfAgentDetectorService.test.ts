import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { wolfAgentDetectorTestAction } from './wolfAgentDetectorService';

let transport: InMemoryCommandTransport;

const report = (payload: Readonly<Record<string, unknown>>) => ({
  status: 'committed', type: 'wolf-agent-detector-test', sessionId: 's1',
  requestId: payload.requestId, cycle: 3, revision: 5, investigatorUid: 'scientist',
  targetUid: 'target', targetDisplayName: 'Target', reportedWolf: true,
});

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => report(payload));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', currentTurn: 3,
    activeRoleIds: ['shepherd-scientist'], activeVesselIds: ['shepherd'],
    turnPhase: { turn: 3, teamPhaseEndsAt: '2099-09-23T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-23T12:15:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    shuttleControl: { endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist',
      ownerUid: 'scientist', holderUid: 'scientist', revision: 4 } },
    createdAt: '', updatedAt: '',
  }, {
    uid: 'scientist', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: null,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('submits only a current cycle/revision target and accepts the sanitized investigator report', async () => {
  await expect(createCommandClient(transport, () => 'detector-1').send(wolfAgentDetectorTestAction('target', 4)))
    .resolves.toMatchObject({ kind: 'reply', reply: {
      targetUid: 'target', investigatorUid: 'scientist', cycle: 3, revision: 5, reportedWolf: true,
    } });
  expect(transport.calls).toEqual([{ callable: 'runWolfAgentDetectorTest', payload: {
    sessionId: 's1', requestId: 'detector-1', expectedCycle: 3, expectedRevision: 4, targetUid: 'target',
  } }]);
});

it('rejects a report for another target or a revision it did not reserve', async () => {
  const client = createCommandClient(transport);
  transport.handle((_callable, payload) => ({ ...report(payload), targetUid: 'someone-else' }));
  await expect(client.send(wolfAgentDetectorTestAction('target', 4))).resolves.toMatchObject({ kind: 'error' });
  transport.handle((_callable, payload) => ({ ...report(payload), revision: 7 }));
  await expect(client.send(wolfAgentDetectorTestAction('target', 4))).resolves.toMatchObject({ kind: 'error' });
});

it('refuses to submit without the current Scientist and Endeavour authority', async () => {
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', currentTurn: 3,
    activeRoleIds: ['shepherd-scientist'], createdAt: '', updatedAt: '',
  }, {
    uid: 'other', sessionId: 's1', displayName: 'Other', role: 'player', seatId: null,
    assignedRoleId: 'other-role', activeConsoleRoleId: 'other-role', joinedAt: '',
  });
  expect(() => wolfAgentDetectorTestAction('target', 4)).toThrow(/current Shepherd Scientist/i);
  expect(transport.calls).toEqual([]);
});
