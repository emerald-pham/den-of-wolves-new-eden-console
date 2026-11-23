import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { wolfHomingBeaconAction, wolfIntelligenceAction } from './wolfActionService';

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
  transport = createInMemoryCommandTransport();
  seed({ phase: 'active', currentTurn: 2 });
  useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
});

it('sends only message intent and current cycle authority to the server', async () => {
  const result = {
    status: 'committed' as const, type: 'wolf-intelligence' as const,
    sessionId: 's1', cycle: 2, revision: 1,
    coverRoleId: 'dione-engineer', message: 'Relay quiet.', suspicion: 3,
  };
  transport.handle((_callable, payload) => ({ ...result, requestId: payload.requestId }));

  const sent = await createCommandClient(transport).send(wolfIntelligenceAction('  Relay quiet.  '));

  expect(sent).toEqual({ kind: 'reply', reply: { ...result, requestId: transport.calls[0]?.payload.requestId } });
  expect(transport.calls).toEqual([{ callable: 'submitWolfIntelligence', payload: {
    sessionId: 's1', requestId: expect.any(String), expectedCycle: 2, message: 'Relay quiet.' } }]);
});

it('rejects lower audiences and inactive cycles before calling the server', () => {
  useSessionStore.getState().setPrivateLoyalty({ kind: 'fleet-loyalist', suspicion: 0 });
  expect(() => wolfIntelligenceAction('Relay quiet.')).toThrow(/only a Wolf holder/i);
  useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
  useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, phase: 'briefing', currentTurn: 0 });
  expect(() => wolfIntelligenceAction('Relay quiet.')).toThrow(CommandFailure);
  expect(() => wolfIntelligenceAction('Relay quiet.')).toThrow(/active cycle/i);
  expect(transport.calls).toEqual([]);
});

it('submits only current cycle authority for a server-targeted homing beacon', async () => {
  const result = {
    status: 'committed' as const, type: 'wolf-homing-beacon' as const,
    sessionId: 's1', cycle: 2, revision: 1,
    coverRoleId: 'dione-engineer', groupId: 'fleet-1', coordinate: '5143',
    dueCycle: 3, arrivalTiming: 'after-cycle-start' as const, suspicion: 5,
  };
  transport.handle((_callable, payload) => ({ ...result, requestId: payload.requestId }));

  const sent = await createCommandClient(transport).send(wolfHomingBeaconAction());

  expect(sent).toMatchObject({ kind: 'reply', reply: result });
  expect(transport.calls).toEqual([{ callable: 'submitWolfHomingBeacon', payload: {
    sessionId: 's1', requestId: expect.any(String), expectedCycle: 2 } }]);
});
