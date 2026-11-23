import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { dismissPressDispatch, publishPressDispatch } from './pressDispatchService';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

beforeEach(() => {
  // The server answers with the dispatch collection, which carries no request id.
  transport = createInMemoryCommandTransport(() => ({ dispatches: [], revision: 3 }));
  commands = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'u1',
    createdAt: '', updatedAt: '',
    pressDispatch: {
      dispatches: [{ id: 'dispatch-1', text: 'SNN // Your Trusted Partner' }],
      revision: 2,
    },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
    activeConsoleRoleId: 'press-officer', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('publishes against the current dispatch revision without optimistic shared state', async () => {
  await publishPressDispatch('Convoy arrival confirmed', commands);
  expect(transport.calls[0]?.callable).toBe('publishPressDispatch');
  expect(transport.calls[0]?.payload).toEqual(expect.objectContaining({
    sessionId: 's1', text: 'Convoy arrival confirmed', expectedRevision: 2,
    requestId: expect.any(String),
  }));
  expect(useSessionStore.getState().session?.pressDispatch?.dispatches)
    .toEqual([{ id: 'dispatch-1', text: 'SNN // Your Trusted Partner' }]);
});

it('dismisses one active dispatch against the current collection revision', async () => {
  await dismissPressDispatch('dispatch-1', commands);
  expect(transport.calls[0]?.callable).toBe('dismissPressDispatch');
  expect(transport.calls[0]?.payload).toEqual(expect.objectContaining({
    sessionId: 's1', dispatchId: 'dispatch-1', expectedRevision: 2,
    requestId: expect.any(String),
  }));
  expect(useSessionStore.getState().session?.pressDispatch?.dispatches)
    .toEqual([{ id: 'dispatch-1', text: 'SNN // Your Trusted Partner' }]);
});

it('rejects offline dispatches', async () => {
  useSessionStore.getState().setConnection('offline');
  await expect(publishPressDispatch('News', commands)).rejects.toThrow('Reconnect');
  expect(transport.calls).toEqual([]);
});

it('rejects offline dismissals', async () => {
  useSessionStore.getState().setConnection('offline');
  await expect(dismissPressDispatch('dispatch-1', commands)).rejects.toThrow('Reconnect');
  expect(transport.calls).toEqual([]);
});

it.each([
  ['publish', () => publishPressDispatch('News', commands)],
  ['dismiss', () => dismissPressDispatch('dispatch-1', commands)],
] as const)('rejects a cache-backed %s without contacting the callable', async (_name, invoke) => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(invoke()).rejects.toThrow(/live session state/i);
  expect(transport.calls).toEqual([]);
});
