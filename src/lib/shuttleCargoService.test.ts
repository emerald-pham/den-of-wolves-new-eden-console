import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import { shuttleCargoTransferAction, type ShuttleCargoTransferAuthorityBinding } from './shuttleCargoService';

const committedReply = {
  status: 'committed', sessionId: 's1', requestId: 'cargo-request-1', shuttleId: 'hummingbird',
  hostShipId: 'quellon', resourceId: 'food', direction: 'load', amount: 2,
  shipAmount: 8, shuttleAmount: 3,
};

const staleReply = (overrides: Record<string, unknown> = {}) => ({
  status: 'stale', sessionId: 's1', requestId: 'cargo-request-1', shuttleId: 'hummingbird',
  hostShipId: 'quellon', resourceId: 'food', direction: 'load', amount: 2,
  expectedControlRevision: 3, currentControlRevision: 4,
  ...overrides,
});

function holderAuthority(expectedControlRevision = 3): ShuttleCargoTransferAuthorityBinding {
  return {
    sessionId: 's1', uid: 'holder', role: 'player', assignedRoleId: 'quellon-explorer',
    activeConsoleRoleId: 'quellon-explorer', replacementRoleId: undefined, replacementStatus: undefined,
    seatId: null, fleetGroupId: 'fleet-1', shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer',
    ownerUid: 'holder', holderUid: 'holder', hostShipId: 'quellon', expectedControlRevision,
  };
}

function sendCargo(handler: CommandHandler, authority = holderAuthority(), mint = () => 'cargo-request-1') {
  const transport = createInMemoryCommandTransport(handler);
  const client = createCommandClient(transport, mint);
  return { transport, client, result: client.send(shuttleCargoTransferAction(authority, 'food', 'load', 2)) };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the exact cargo direction, amount, and custody revision', async () => {
  const { transport, result } = sendCargo(() => committedReply);

  await expect(result).resolves.toEqual({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls).toEqual([{ callable: 'transferShuttleCargoCommand', payload: {
    sessionId: 's1', requestId: 'cargo-request-1', shuttleId: 'hummingbird', resourceId: 'food',
    direction: 'load', amount: 2, expectedControlRevision: 3,
  } }]);
});

it('accepts only a target and request bound stale revision for the current holder', async () => {
  await expect(sendCargo(() => staleReply()).result).resolves.toEqual({ kind: 'reply', reply: {
    status: 'stale', hostShipId: 'quellon', currentControlRevision: 4,
  } });

  for (const mismatch of [
    { sessionId: 's2' }, { requestId: 'other-request' }, { shuttleId: 'macaw' },
    { hostShipId: 'capybara' }, { resourceId: 'water' }, { direction: 'unload' },
    { amount: 1 }, { expectedControlRevision: 2 }, { currentControlRevision: 3 },
    { actorUid: 'holder' }, { holderUid: 'holder' }, { groupRoster: ['holder'] },
  ]) {
    await expect(sendCargo(() => staleReply(mismatch)).result)
      .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  }
});

it.each([
  ['no data', undefined],
  ['a committed reply with an extra field', { ...committedReply, holderUid: 'holder' }],
  ['a committed reply for another host', { ...committedReply, hostShipId: 'capybara' }],
  ['a negative ship amount', { ...committedReply, shipAmount: -1 }],
])('rejects a malformed cargo reply with %s', async (_label, reply) => {
  await expect(sendCargo(() => reply).result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('uses a fresh request id and the newest observed control revision for an explicit retry', async () => {
  const ids = ['cargo-request-1', 'cargo-request-2'];
  const transport = createInMemoryCommandTransport((_callable, payload) => payload.expectedControlRevision === 3
    ? staleReply()
    : { ...committedReply, requestId: payload.requestId });
  const client = createCommandClient(transport, () => ids.shift()!);

  await expect(client.send(shuttleCargoTransferAction(holderAuthority(3), 'food', 'load', 2)))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'stale', currentControlRevision: 4 } });
  await expect(client.send(shuttleCargoTransferAction(holderAuthority(4), 'food', 'load', 2)))
    .resolves.toEqual({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls.map(({ payload }) => payload)).toEqual([
    expect.objectContaining({ requestId: 'cargo-request-1', expectedControlRevision: 3 }),
    expect.objectContaining({ requestId: 'cargo-request-2', expectedControlRevision: 4 }),
  ]);
});

it('retries the exact cargo request after an uncertain transport result without a new request id', async () => {
  const ids = ['cargo-request-1', 'cargo-request-2'];
  const transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('The callable timed out.'), { code: 'functions/deadline-exceeded' });
  });
  const client = createCommandClient(transport, () => ids.shift()!);
  const action = () => shuttleCargoTransferAction(holderAuthority(3), 'food', 'load', 2);

  await expect(client.send(action())).resolves.toMatchObject({ kind: 'error' });
  transport.handle(() => ({ ...committedReply, status: 'replayed' }));
  await expect(client.send(action())).resolves.toEqual({ kind: 'reply', reply: { status: 'replayed' } });
  expect(transport.calls[1]?.payload).toEqual(transport.calls[0]?.payload);
});
