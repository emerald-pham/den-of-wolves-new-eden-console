import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import { allyRepairAction } from './allyRepairService';

const command = {
  systemIds: ['storage', 'reactor'], expectedControlRevision: 2,
  expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'shepherd',
};

const committedReply: CommandHandler = (_callable, payload) => ({
  status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: 'ally',
  hostShipId: 'shepherd', systemIds: ['reactor', 'storage'], materialsRemaining: 4,
  cycle: 3, repairRevision: 1,
});

const staleReply = (payload: Readonly<Record<string, unknown>>) => ({
  status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: 'ally',
  expectedHostShipId: 'shepherd', systemIds: ['reactor', 'storage'],
  expectedControlRevision: 2, currentControlRevision: 3,
  expectedRepairRevision: 0, currentRepairRevision: 1,
  expectedCycle: 3, currentCycle: 3,
});

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'joint-engineering-shepherd-icebreaker',
    activeConsoleRoleId: 'joint-engineering-shepherd-icebreaker', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 3,
    activeRoleIds: ['joint-engineering-shepherd-icebreaker'],
    activeVesselIds: ['shepherd', 'icebreaker'],
    turnPhase: { turn: 3, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
    shuttleControl: { ally: {
      shuttleId: 'ally', ownerRoleId: 'joint-engineering-shepherd-icebreaker',
      ownerUid: 'owner', holderUid: 'holder', revision: 2,
    } },
    shuttleDockings: [{ shuttleId: 'ally', shipId: 'shepherd', dockedAt: 'now' }],
  } as unknown as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the exact Ally selection through the production callable and accepts the canonical reply', async () => {
  const transport = createInMemoryCommandTransport(committedReply);

  const result = await createCommandClient(transport, () => 'ally-1').send(allyRepairAction(command));

  expect(transport.calls).toEqual([{ callable: 'repairConsolesFromAlly', payload: {
    sessionId: 's1', requestId: 'ally-1', systemIds: ['storage', 'reactor'],
    expectedControlRevision: 2, expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'shepherd',
  } }]);
  expect(result).toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'shepherd', systemIds: ['reactor', 'storage'],
    materialsRemaining: 4, cycle: 3, repairRevision: 1,
  } });
});

it('fails closed on a malformed response', async () => {
  const transport = createInMemoryCommandTransport((callable, payload) => ({
    ...committedReply(callable, payload) as Record<string, unknown>, systemIds: ['reactor'],
  }));

  const result = await createCommandClient(transport).send(allyRepairAction(command));

  expect(result).toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('accepts only a minimal stale envelope bound to this Ally request and target', async () => {
  const send = (extra: Readonly<Record<string, unknown>>) => createCommandClient(
    createInMemoryCommandTransport((_callable, payload) => ({ ...staleReply(payload), ...extra })),
    () => 'ally-1',
  ).send(allyRepairAction(command));

  await expect(send({})).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'stale', sessionId: 's1', requestId: 'ally-1', shuttleId: 'ally',
    currentControlRevision: 3, currentRepairRevision: 1, currentCycle: 3,
  } });
  await expect(send({ holderUid: 'holder' })).resolves.toMatchObject({ kind: 'error' });
  await expect(send({ systemIds: ['jump-drive'] })).resolves.toMatchObject({ kind: 'error' });
  await expect(send({ currentControlRevision: 2, currentRepairRevision: 0 }))
    .resolves.toMatchObject({ kind: 'error' });
});

it('refuses to build an Ally repair for a player who is not the current holder', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, shuttleControl: { ally: {
    ...session.shuttleControl!.ally!, holderUid: 'another-player',
  } } } as GameSession);

  expect(() => allyRepairAction(command)).toThrow(/Only the current Joint Engineering Union Ally holder/);
});

it.each(['actor', 'session', 'holder', 'fleet group', 'host'] as const)(
  'rejects a stale reply after the current %s authority changes while awaiting it', async (changed) => {
    let resolveResponse!: (value: unknown) => void;
    let sent!: Readonly<Record<string, unknown>>;
    const transport = createInMemoryCommandTransport((_callable, payload) => {
      sent = payload;
      return new Promise((resolve) => { resolveResponse = resolve; });
    });
    const pending = createCommandClient(transport).send(allyRepairAction(command));
    await Promise.resolve();
    const state = useSessionStore.getState();
    if (changed === 'actor') state.setMe({ ...state.me!, uid: 'another-player' });
    if (changed === 'session') {
      state.setIdentity({ ...state.session!, id: 's2' }, { ...state.me!, sessionId: 's2' });
    }
    if (changed === 'holder') {
      state.setSession({ ...state.session!, shuttleControl: { ally: {
        ...state.session!.shuttleControl!.ally!, holderUid: 'another-player',
      } } } as GameSession);
    }
    if (changed === 'fleet group') state.setMe({ ...state.me!, fleetGroupId: 'fleet-2' });
    if (changed === 'host') {
      state.setSession({ ...state.session!,
        shuttleDockings: [{ shuttleId: 'ally', shipId: 'icebreaker', dockedAt: 'now' }] } as GameSession);
    }
    resolveResponse(staleReply(sent));
    await expect(pending).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  },
);

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks for the Ally holder, place in the fleet or dock without saying fleet group', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: undefined });
  expect(() => allyRepairAction(command)).toThrow('The current Ally holder, place in the fleet, or dock is unavailable.');
});
