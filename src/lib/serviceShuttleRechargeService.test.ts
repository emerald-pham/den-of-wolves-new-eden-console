import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import {
  captureServiceShuttleRechargeAuthority,
  hasCurrentServiceShuttleRechargeReplayAuthority,
  serviceShuttleRechargeAction,
} from './serviceShuttleRechargeService';

const command = {
  shuttleId: 'wobbly', consoleId: 'fuel-refinery',
  expectedControlRevision: 2, expectedMaintenanceRevision: 7, expectedCycle: 3,
  expectedHostShipId: 'refinery-124', productionOreAmount: 4,
} as const;

function staleReply(requestId: string, overrides: Record<string, unknown> = {}) {
  return {
    status: 'stale', sessionId: 's1', requestId, actorUid: 'holder',
    shuttleId: command.shuttleId, expectedHostShipId: command.expectedHostShipId,
    hostShipId: command.expectedHostShipId, consoleId: command.consoleId,
    expectedControlRevision: command.expectedControlRevision, currentControlRevision: 3,
    expectedMaintenanceRevision: command.expectedMaintenanceRevision, currentMaintenanceRevision: 8,
    expectedCycle: command.expectedCycle, currentCycle: 3,
    productionScrap: null, productionOreAmount: 4,
    ...overrides,
  };
}

function committedReply(requestId: string, status: 'committed' | 'replayed' = 'committed') {
  return {
    status, sessionId: 's1', requestId,
    shuttleId: command.shuttleId, hostShipId: command.expectedHostShipId,
    consoleId: command.consoleId, cycle: command.expectedCycle, maintenanceRevision: 9,
    rechargeRevision: 1, immediate: true,
    message: 'Fuel Refinery: spent 4 ore, generated 4 fuel.',
  };
}

function holderAuthority() {
  const { session, me } = useSessionStore.getState();
  return captureServiceShuttleRechargeAuthority(session as GameSession, me as Player, command);
}

function sendRecharge(handler: CommandHandler) {
  const transport = createInMemoryCommandTransport(handler);
  const client = createCommandClient(transport, () => 'recharge-test-1');
  return { transport, client, result: client.send(serviceShuttleRechargeAction(command, holderAuthority())) };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'refinery-engineer', activeConsoleRoleId: 'refinery-engineer', joinedAt: '',
    fleetGroupId: 'fleet-1',
  });
  useSessionStore.getState().setSession({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    currentTurn: 3, activeRoleIds: ['refinery-engineer'], activeVesselIds: ['refinery-124'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'wobbly', shipId: 'refinery-124', dockedAt: 'now' }],
    shuttleControl: { wobbly: {
      shuttleId: 'wobbly', ownerRoleId: 'refinery-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleFuelled: { wobbly: true },
    maintenanceCycles: { 'refinery-124': {
      step: 0, revision: 7, turn: 3, results: { '7': 'Maintenance cycle complete.' },
      charges: [], refuelled: ['wobbly'], completedAt: '2099-09-21T12:00:00.000Z',
    } },
    serviceShuttleRecharges: {},
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends host and immediate production choices and validates the committed result', async () => {
  const { transport, result } = sendRecharge((_callable, payload) => committedReply(payload.requestId as string));

  await expect(result).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'committed', immediate: true,
    message: 'Fuel Refinery: spent 4 ore, generated 4 fuel.',
  } });
  expect(transport.calls).toEqual([{ callable: 'rechargeHostConsoleFromShuttle', payload: {
    sessionId: 's1', requestId: 'recharge-test-1', ...command,
  } }]);
});

it('returns only a fully command- and actor-bound stale envelope', async () => {
  const { result } = sendRecharge((_callable, payload) => staleReply(payload.requestId as string));

  await expect(result).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'stale', currentControlRevision: 3, currentMaintenanceRevision: 8,
    currentCycle: 3, hostShipId: 'refinery-124', consoleId: 'fuel-refinery',
  } });
});

it('checks the exact original receipt after Coordination and its CAS have advanced', async () => {
  const authority = holderAuthority();
  const transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('The recharge call is unavailable.'), { code: 'functions/unavailable' });
  });
  const client = createCommandClient(transport, () => 'recharge-test-1');
  await expect(client.send(serviceShuttleRechargeAction(command, authority))).resolves.toMatchObject({ kind: 'error' });

  const current = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...current, currentTurn: 4,
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
    },
    maintenanceCycles: { 'refinery-124': {
      ...current.maintenanceCycles!['refinery-124']!, turn: 4, revision: 8,
    } },
  } as never);
  transport.handle((_callable, payload) => committedReply(payload.requestId as string, 'replayed'));

  await expect(client.send(serviceShuttleRechargeAction(command, authority))).resolves.toMatchObject({
    kind: 'reply', reply: { status: 'replayed', requestId: 'recharge-test-1', cycle: 3 },
  });
  expect(transport.calls[1]).toEqual(transport.calls[0]);
});

it('requires the current holder and host before checking an exact receipt', () => {
  const authority = holderAuthority();
  expect(hasCurrentServiceShuttleRechargeReplayAuthority(authority)).toBe(true);

  const current = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...current,
    shuttleControl: { wobbly: { ...current.shuttleControl!.wobbly!, holderUid: 'other-player' } },
  } as never);
  expect(hasCurrentServiceShuttleRechargeReplayAuthority(authority)).toBe(false);
});

it.each([
  ['request', { requestId: 'other-request' }],
  ['actor', { actorUid: 'another-player' }],
  ['session', { sessionId: 's2' }],
  ['host', { hostShipId: 'quellon' }],
  ['target', { consoleId: 'hydroponics' }],
  ['expected control CAS', { expectedControlRevision: 1 }],
  ['expected maintenance CAS', { expectedMaintenanceRevision: 6 }],
  ['expected cycle', { expectedCycle: 2 }],
  ['later cycle', { currentCycle: 4 }],
  ['production choice', { productionOreAmount: 5 }],
  ['non-advancing CAS', { currentControlRevision: 2, currentMaintenanceRevision: 7 }],
] as const)('rejects stale envelopes with a mismatched %s binding', async (_label, overrides) => {
  const { result } = sendRecharge((_callable, payload) => staleReply(payload.requestId as string, overrides));

  await expect(result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks for the service-shuttle holder, host or place in the fleet without saying fleet group', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: undefined });
  expect(holderAuthority).toThrow('The current service-shuttle holder, host, or place in the fleet is unavailable.');
});
