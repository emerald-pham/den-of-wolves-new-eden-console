import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import { unionCraftStartingHostAction } from './unionCraftSetupService';

const committed: CommandHandler = (_callable, payload) => ({
  status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, craftId: payload.craftId,
  hostShipId: payload.hostShipId, setupRevision: (payload.expectedSetupRevision as number) + 1,
});

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'casting', currentTurn: 0,
    ownerUid: 'gm', createdAt: '', updatedAt: '', setupRevision: 4, setupConfirmed: true,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    shuttleDockings: [],
  }, { uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm', name: 'Bridge', deviceLabel: 'Test browser', claimedAt: '' });
  useSessionStore.getState().setConnection('live'); useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the current setup and GM instance through the command module without patching local docking', async () => {
  const transport = createInMemoryCommandTransport(committed);

  const result = await createCommandClient(transport, () => 'host1').send(unionCraftStartingHostAction('wobbly', 'quellon'));

  expect(transport.calls).toEqual([{ callable: 'setUnionCraftStartingHost', payload: {
    sessionId: 's1', instanceId: 'bridge', requestId: 'host1', expectedSetupRevision: 4, craftId: 'wobbly', hostShipId: 'quellon',
  } }]);
  expect(result).toEqual({ kind: 'reply', reply: {
    status: 'committed', sessionId: 's1', requestId: 'host1', craftId: 'wobbly', hostShipId: 'quellon', setupRevision: 5,
  } });
  expect(useSessionStore.getState().session?.shuttleDockings).toEqual([]);
});

it('resends the same starting host with the same request id after an unknown outcome', async () => {
  const transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('response lost'), { code: 'functions/unavailable' });
  });
  let minted = 0;
  const commands = createCommandClient(transport, () => `host${++minted}`);

  await expect(commands.send(unionCraftStartingHostAction('wobbly', 'quellon'))).resolves.toMatchObject({ kind: 'error' });
  transport.handle(committed);
  await expect(commands.send(unionCraftStartingHostAction('wobbly', 'quellon'))).resolves.toMatchObject({ kind: 'reply' });

  expect(transport.calls.map((call) => call.payload.requestId)).toEqual(['host1', 'host1']);
});

it('refuses wrong role, inactive setup and unpaired hosts before sending, and a cached session is not sent', async () => {
  const transport = createInMemoryCommandTransport(committed);
  const commands = createCommandClient(transport);
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(commands.send(unionCraftStartingHostAction('wobbly', 'quellon'))).resolves.toMatchObject({
    kind: 'error', error: { notSent: true, message: expect.stringMatching(/live session/i) },
  });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  expect(() => unionCraftStartingHostAction('wobbly', 'aegis')).toThrow(/paired/i);
  expect(() => unionCraftStartingHostAction('ally', 'shepherd')).toThrow(/Union station/i);
  useSessionStore.setState({ me: { ...useSessionStore.getState().me!, role: 'player' } });
  expect(() => unionCraftStartingHostAction('wobbly', 'quellon')).toThrow(/facilitator/i);
  expect(transport.calls).toEqual([]);
});

it('rejects a foreign receipt and a late receipt after the GM instance changes', async () => {
  const foreign = createInMemoryCommandTransport((callable, payload) => ({
    ...committed(callable, payload) as Record<string, unknown>, sessionId: 'foreign',
  }));
  await expect(createCommandClient(foreign).send(unionCraftStartingHostAction('wobbly', 'quellon')))
    .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });

  const late = createInMemoryCommandTransport((callable, payload) => {
    useSessionStore.setState({ gmInstance: null });
    return committed(callable, payload);
  });
  await expect(createCommandClient(late).send(unionCraftStartingHostAction('wobbly', 'quellon')))
    .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  expect(useSessionStore.getState().session?.shuttleDockings).toEqual([]);
});
