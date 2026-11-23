import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { resolveArrestPosse } from './arrestPosseService';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', type: 'arrest-posse-outcome',
    sessionId: 's1', requestId: payload.requestId, turn: 3, revision: 5, targetUid: 'suspect', requiredPlayers: 2,
    presentPlayers: 2, outcome: 'arrested', deadlineCycle: 4 }));
  commands = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    currentTurn: 3, createdAt: '', updatedAt: '' },
  { uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the facilitator attendance through the command transport and returns the bound outcome', async () => {
  await expect(resolveArrestPosse('suspect', ['u2', 'u1'], 3, 4, commands)).resolves.toMatchObject({ outcome: 'arrested' });

  expect(transport.calls).toEqual([{ callable: 'resolveArrestPosse', payload: { sessionId: 's1', instanceId: 'bridge',
    requestId: expect.any(String), expectedCycle: 3, expectedRevision: 4, targetUid: 'suspect',
    presentPlayerUids: ['u1', 'u2'] } }]);
});

it('shows normalised copy instead of the server text when the posse is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('arrestCases/suspect revision 4 != 5'), { code: 'functions/failed-precondition' });
  });

  const failure = await resolveArrestPosse('suspect', ['u1', 'u2'], 3, 4, commands).catch((cause: unknown) => cause);

  expect(failure).toBeInstanceOf(CommandFailure);
  expect((failure as Error).message).toBe('The command could not be completed. Refresh the live state and try again.');
});
