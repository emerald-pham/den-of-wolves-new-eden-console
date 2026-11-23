import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import {
  type EndeavourEcmDeviceWorkspace,
  createEndeavourEcmDeviceAttempt,
  endeavourEcmDeviceAction,
  endeavourEcmDeviceRetryAction,
  endeavourEcmDeviceWorkspaceRead,
  parseEndeavourEcmDeviceReply,
  parseEndeavourEcmDeviceWorkspace,
} from './endeavourEcmDeviceService';

const workspace: EndeavourEcmDeviceWorkspace = {
  status: 'ready',
  sessionId: 's1',
  cycle: 3,
  controlRevision: 4,
  researchComplete: true,
  device: { status: 'ready', revision: 0 },
  pursuit: { groupId: 'fleet-1', current: 8 },
};

const attempt = {
  sessionId: 's1', requestId: 'ecm-use-1', expectedControlRevision: 4,
  expectedDeviceRevision: 0, expectedCycle: 3,
};

const receipt = {
  status: 'committed', sessionId: 's1', requestId: 'ecm-use-1', cycle: 3,
  deviceRevision: 1, ownerGroupId: 'fleet-1', pursuitBefore: 8, pursuitAfter: 5,
};

function seedScientist(currentTurn = 3, controlRevision = 4): void {
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', currentTurn,
    activeRoleIds: ['shepherd-scientist'],
    shuttleControl: { endeavour: {
      shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist',
      holderUid: 'scientist', revision: controlRevision,
    } },
    createdAt: '', updatedAt: '',
  }, {
    uid: 'scientist', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: null,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1',
    joinedAt: '',
  });
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
}

beforeEach(() => seedScientist());

it('sends only the observed device revisions and accepts the receipt bound to that request', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ ...receipt, requestId: payload.requestId }));
  const client = createCommandClient(transport, () => 'ecm-use-1');

  const result = await client.send(endeavourEcmDeviceAction(createEndeavourEcmDeviceAttempt(workspace)));

  expect(transport.calls).toEqual([{ callable: 'activateEndeavourEcmDevice', payload: {
    sessionId: 's1', requestId: 'ecm-use-1', expectedControlRevision: 4, expectedDeviceRevision: 0, expectedCycle: 3,
  } }]);
  expect(result).toEqual({ kind: 'reply', reply: receipt });
});

it('refuses a new activation after a cycle rollover but confirms the exact retained request', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ ...receipt, requestId: payload.requestId,
    status: 'replayed' }));
  const held = createEndeavourEcmDeviceAttempt(workspace);
  seedScientist(4, 5);

  expect(() => endeavourEcmDeviceAction(held)).toThrow(/state changed/i);
  const result = await createCommandClient(transport, () => 'ecm-use-1').send(endeavourEcmDeviceRetryAction(held));

  expect(transport.calls[0]?.payload).toMatchObject({ expectedControlRevision: 4, expectedCycle: 3 });
  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
});

it('reads the private workspace for this session and drops a reply that arrives after the Scientist leaves', async () => {
  const transport = createInMemoryCommandTransport(() => workspace);
  const client = createCommandClient(transport);
  await expect(client.read(endeavourEcmDeviceWorkspaceRead())).resolves.toEqual({ kind: 'reply', reply: workspace });
  expect(transport.calls).toEqual([{ callable: 'readEndeavourEcmDeviceWorkspace', payload: { sessionId: 's1' } }]);

  transport.handle(() => {
    useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer' });
    return workspace;
  });
  await expect(client.read(endeavourEcmDeviceWorkspaceRead())).resolves.toMatchObject({ kind: 'error' });
});

it('accepts the exact private Scientist workspace and rejects malformed or cross-session authority', () => {
  expect(parseEndeavourEcmDeviceWorkspace(workspace, 's1')).toEqual(workspace);
  expect(parseEndeavourEcmDeviceWorkspace({ ...workspace, sessionId: 's2' }, 's1')).toBeNull();
  expect(parseEndeavourEcmDeviceWorkspace({ ...workspace, pursuit: { ...workspace.pursuit, groupId: 'group-alpha' } }, 's1'))
    .toBeNull();
  expect(parseEndeavourEcmDeviceWorkspace({ ...workspace, device: { status: 'ready', revision: 1 } }, 's1'))
    .toBeNull();
  expect(parseEndeavourEcmDeviceWorkspace({ ...workspace, extra: 'public pursuit map' }, 's1')).toBeNull();
});

it('accepts a committed or exact replay receipt only when its one-shot pursuit delta is exact', () => {
  const reply = {
    status: 'committed', sessionId: 's1', requestId: 'ecm-use-1', cycle: 3,
    deviceRevision: 1, ownerGroupId: 'fleet-1', pursuitBefore: 8, pursuitAfter: 5,
  };
  expect(parseEndeavourEcmDeviceReply(reply, attempt)).toEqual(reply);
  expect(parseEndeavourEcmDeviceReply({ ...reply, status: 'replayed' }, attempt))
    .toMatchObject({ status: 'replayed' });
  expect(parseEndeavourEcmDeviceReply({ ...reply, requestId: 'other' }, attempt)).toBeNull();
  expect(parseEndeavourEcmDeviceReply({ ...reply, pursuitAfter: 4 }, attempt)).toBeNull();
  expect(parseEndeavourEcmDeviceReply({ ...reply, ownerGroupId: 'group-alpha' }, attempt)).toBeNull();
  expect(parseEndeavourEcmDeviceReply({ ...reply, deviceRevision: 2 }, {
    ...attempt, expectedDeviceRevision: 1,
  })).toBeNull();
});

it('retains the original owner group in a spent device after Shepherd changes groups', () => {
  const used = {
    ...workspace,
    device: {
      status: 'used', revision: 1, ownerGroupId: 'fleet-1',
      pursuitBefore: 8, pursuitAfter: 5,
    },
    pursuit: { groupId: 'fleet-2', current: 7 },
  };
  expect(parseEndeavourEcmDeviceWorkspace(used, 's1')).toEqual(used);
});
