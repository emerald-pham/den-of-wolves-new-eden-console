import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import {
  canRetryHighwallMiningExactly,
  captureHighwallMiningAttempt,
  highwallMiningAction,
  isUncertainHighwallMiningError,
} from './highwallMiningService';

type Payload = Readonly<Record<string, unknown>>;
let transport: InMemoryCommandTransport;
let client: CommandClient;

function mine(resource: 'materials' | 'ore', expectedRevision: number, controlRevision: number, cycle: number) {
  const attempt = captureHighwallMiningAttempt(resource, expectedRevision, controlRevision, cycle);
  if (!attempt) throw new Error('Expected current Highwall authority.');
  return client.send(highwallMiningAction(attempt));
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  client = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '', currentTurn: 2,
    activeRoleIds: ['icebreaker-miner'], activeVesselIds: ['icebreaker'],
    shuttleControl: { highwall: {
      shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'owner',
      holderUid: 'holder', revision: 4,
    } },
    shuttleDockings: [{ shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' }],
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['icebreaker'], revision: 0, knownCoordinates: [],
      knownSystems: {}, pursuitDistance: 0, navigationLogs: [],
    },
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Miner', role: 'player', seatId: null,
    assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

function setHandedOffEngineer(options: { readonly groupId?: string; readonly vesselIds?: readonly string[];
  readonly holderUid?: string } = {}): void {
  const current = useSessionStore.getState();
  current.setIdentity({
    ...current.session!,
    activeRoleIds: [...(current.session!.activeRoleIds ?? []), 'icebreaker-engineer'],
    ...(options.holderUid ? {
      shuttleControl: { highwall: { ...current.session!.shuttleControl!.highwall!, holderUid: options.holderUid } },
    } : {}),
    ...(options.groupId ? {
      playerDiscovery: {
        ...current.session!.playerDiscovery!, groupId: options.groupId,
        fleetGroupVesselIds: options.vesselIds ?? ['icebreaker'],
      },
    } : {}),
  }, {
    ...current.me!, assignedRoleId: 'icebreaker-engineer', activeConsoleRoleId: 'icebreaker-engineer',
    ...(options.groupId ? { fleetGroupId: options.groupId } : {}),
  });
}

it('sends the selected operation with observed state, custody, and cycle revisions', async () => {
  transport.handle((_callable, payload: Payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId,
    cycle: 2, revision: 3,
    operation: { requestId: payload.requestId, resource: 'ore', rolls: [2, 5, 3], amount: 10 },
    cargo: { ore: 13, materials: 2 },
  }));
  await expect(mine('ore', 2, 4, 2)).resolves.toMatchObject({ kind: 'reply', reply: {
    operation: { amount: 10 }, cargo: { ore: 13 },
  } });
  expect(transport.calls).toEqual([{ callable: 'runHighwallMining', payload: {
    sessionId: 's1', requestId: expect.any(String), resource: 'ore',
    expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2,
  } }]);
});

it('allows a same-group legal-dock Engineer holding Highwall to mine', async () => {
  setHandedOffEngineer();
  transport.handle((_callable, payload: Payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId,
    cycle: 2, revision: 3,
    operation: { requestId: payload.requestId, resource: 'ore', rolls: [2, 5, 3], amount: 10 },
    cargo: { ore: 13, materials: 2 },
  }));

  await expect(mine('ore', 2, 4, 2)).resolves.toMatchObject({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls.map((call) => call.callable)).toEqual(['runHighwallMining']);
});

it('keeps a handed-off Engineer from mining across a fleet-group boundary', async () => {
  setHandedOffEngineer({ groupId: 'fleet-2', vesselIds: ['quellon'] });
  expect(captureHighwallMiningAttempt('ore', 2, 4, 2)).toBeUndefined();
  expect(transport.calls).toEqual([]);
});

it('keeps a handed-off Engineer from mining after Highwall control moves', async () => {
  setHandedOffEngineer({ holderUid: 'other' });
  expect(captureHighwallMiningAttempt('ore', 2, 4, 2)).toBeUndefined();
  expect(transport.calls).toEqual([]);
});

it('rejects a malformed callable result', async () => {
  transport.handle((_callable, payload: Payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId,
    cycle: 2, revision: 3,
    operation: { requestId: payload.requestId, resource: 'ore', rolls: [6], amount: 6 },
    cargo: { ore: 9, materials: 2 },
  }));
  await expect(mine('ore', 2, 4, 2)).resolves.toMatchObject({ kind: 'error' });
});

it('rejects cache-backed authority before contacting the callable', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  expect(captureHighwallMiningAttempt('materials', 0, 4, 2)).toBeUndefined();
  expect(transport.calls).toEqual([]);
});

it('accepts only an exact minimal stale envelope bound to this request', async () => {
  transport.handle((_callable, payload: Payload) => ({
    status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId,
    resource: payload.resource, expectedRevision: payload.expectedRevision, currentRevision: 3,
    expectedControlRevision: payload.expectedControlRevision, currentControlRevision: 5,
    expectedCycle: payload.expectedCycle, currentCycle: 2, hostShipId: 'icebreaker',
  }));
  await expect(mine('ore', 2, 4, 2)).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'stale', resource: 'ore', expectedRevision: 2, currentRevision: 3,
    expectedControlRevision: 4, currentControlRevision: 5, currentCycle: 2,
  } });

  transport.handle((_callable, payload: Payload) => ({
    status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId,
    resource: payload.resource, expectedRevision: payload.expectedRevision, currentRevision: 3,
    expectedControlRevision: payload.expectedControlRevision, currentControlRevision: 5,
    expectedCycle: payload.expectedCycle, currentCycle: 2, hostShipId: 'icebreaker',
    operations: [],
  }));
  await expect(mine('ore', 2, 4, 2)).resolves.toMatchObject({ kind: 'error' });
});

it('retries an uncertain request exactly after cycle and control revisions advance', async () => {
  transport.handle(() => { throw Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }); });
  const attempt = captureHighwallMiningAttempt('ore', 2, 4, 2)!;
  const outcome = await client.send(highwallMiningAction(attempt));
  expect(outcome.kind === 'error' && isUncertainHighwallMiningError(outcome.error)).toBe(true);
  const originalPayload = transport.calls[0]!.payload;
  expect(attempt.command).toMatchObject({
    resource: 'ore', expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2,
  });

  const current = useSessionStore.getState();
  useSessionStore.getState().setIdentity({
    ...current.session!, currentTurn: 3,
    shuttleControl: { highwall: { ...current.session!.shuttleControl!.highwall!, revision: 5 } },
    highwallMining: { cycle: 3, revision: 3, operations: [] },
  }, current.me!);
  transport.handle((_callable, payload: Payload) => ({
    status: 'replayed', sessionId: payload.sessionId, requestId: payload.requestId,
    cycle: 2, revision: 3,
    operation: { requestId: payload.requestId, resource: 'ore', rolls: [2, 5, 3], amount: 10 },
    cargo: { ore: 13, materials: 2 },
  }));

  expect(canRetryHighwallMiningExactly(attempt)).toBe(true);
  await expect(client.send(highwallMiningAction(attempt)))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  expect(transport.calls[1]!.payload).toEqual(originalPayload);
});
