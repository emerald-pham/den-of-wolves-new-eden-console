import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { intelligenceInvestigationAction } from './intelligenceInvestigationService';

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
  transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', type: 'intelligence-investigation', sessionId: 's1',
    requestId: payload.requestId, cycle: 2, revision: 1, investigatorUid: 'u1',
    targetUid: 'u2', targetDisplayName: 'Target', reportedWolf: false,
  }));
  seed({ phase: 'active', currentTurn: 2 });
  useSessionStore.getState().setPrivateLoyalty({ kind: 'intelligence-agent', suspicion: 6 });
});

it('sends only target identity and current cycle, never a claimed answer', async () => {
  const sent = await createCommandClient(transport).send(intelligenceInvestigationAction('u2'));

  expect(sent).toMatchObject({ kind: 'reply', reply: { reportedWolf: false } });
  expect(transport.calls).toEqual([{ callable: 'investigateAsIntelligenceAgent', payload: {
    sessionId: 's1', requestId: expect.any(String), expectedCycle: 2, targetUid: 'u2' } }]);
  expect(transport.calls[0]?.payload).not.toHaveProperty('reportedWolf');
});

it('fails locally outside an active Intelligence Agent card', () => {
  useSessionStore.getState().setPrivateLoyalty({ kind: 'fleet-loyalist', suspicion: 5 });

  expect(() => intelligenceInvestigationAction('u2')).toThrow(/Intelligence Agent/i);
  expect(transport.calls).toEqual([]);
});
