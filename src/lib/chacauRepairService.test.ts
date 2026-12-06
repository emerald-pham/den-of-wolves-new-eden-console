import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { chacauRepairAction, type ChacauRepairCommand } from './chacauRepairService';

const requestId = 'chacau-repair-1';
const command = {
  systemIds: ['storage', 'reactor'],
  expectedControlRevision: 2, expectedRepairRevision: 2,
  expectedCycle: 4, expectedHostShipId: 'refinery-124',
};
const response = (status: 'committed' | 'replayed' = 'committed') => ({
  data: {
    status, sessionId: 's1', requestId, shuttleId: 'chacau',
    hostShipId: 'refinery-124', systemIds: ['reactor', 'storage'],
    materialsRemaining: 4, cycle: 4, repairRevision: 3,
  },
});

/** Send one Chacau repair through the command module, answered with this wire reply. */
function send(reply: unknown | (() => unknown), repair: ChacauRepairCommand = command) {
  const transport = createInMemoryCommandTransport(() =>
    typeof reply === 'function' ? (reply as () => unknown)() : reply);
  return { transport, result: createCommandClient(transport, () => requestId).send(chacauRepairAction(repair)) };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'refinery-124-engineer', activeConsoleRoleId: 'refinery-124-engineer',
    fleetGroupId: 'fleet-1', connected: true, joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    currentTurn: 4, activeRoleIds: ['refinery-124-engineer'],
    activeVesselIds: ['refinery-124', 'dione'],
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-22T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleControl: { chacau: {
      shuttleId: 'chacau', ownerRoleId: 'refinery-124-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleDockings: [{ shuttleId: 'chacau', shipId: 'refinery-124', dockedAt: 'now' }],
    chacauRepairs: {
      cycle: 4, revision: 2,
      hosts: [{ shipId: 'refinery-124', systemIds: ['jump-drive'] }],
    },
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['refinery-124', 'dione'],
      knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the Chacau command and validates its exact committed reply', async () => {
  const { transport, result } = send(response().data);
  await expect(result).resolves.toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'refinery-124', systemIds: ['reactor', 'storage'],
    materialsRemaining: 4, cycle: 4, repairRevision: 3,
  } });
  expect(transport.calls).toEqual([{ callable: 'repairConsolesFromChacau', payload: {
    sessionId: 's1', requestId: 'chacau-repair-1', systemIds: ['storage', 'reactor'],
    expectedControlRevision: 2, expectedRepairRevision: 2,
    expectedCycle: 4, expectedHostShipId: 'refinery-124',
  } }]);
});

it('accepts the exact replay response and rejects replies for another request or craft', async () => {
  await expect(send(response('replayed').data).result)
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  await expect(send({ ...response().data, requestId: 'different-request' }).result)
    .resolves.toMatchObject({ kind: 'error' });
  await expect(send({ ...response().data, shuttleId: 'philia' }).result)
    .resolves.toMatchObject({ kind: 'error' });
});

it('rejects malformed commands before calling the backend', () => {
  expect(() => chacauRepairAction({ ...command, systemIds: ['reactor', 'reactor'] })).toThrow(/invalid/i);
});


const staleResponse = () => ({ data: {
  status: 'stale', sessionId: 's1', requestId, shuttleId: 'chacau',
  expectedHostShipId: 'refinery-124', systemIds: ['reactor', 'storage'],
  expectedControlRevision: 2, currentControlRevision: 3,
  expectedRepairRevision: 2, currentRepairRevision: 3,
  expectedCycle: 4, currentCycle: 4,
} });

it('accepts only a minimal stale envelope bound to this Chacau request and selection', async () => {
  await expect(send(staleResponse().data).result).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'stale', sessionId: 's1', requestId, shuttleId: 'chacau',
    currentControlRevision: 3, currentRepairRevision: 3, currentCycle: 4,
  } });
  await expect(send({ ...staleResponse().data, holderUid: 'holder' }).result)
    .resolves.toMatchObject({ kind: 'error' });
  await expect(send({ ...staleResponse().data, systemIds: ['jump-drive'] }).result)
    .resolves.toMatchObject({ kind: 'error' });
  await expect(send({
    ...staleResponse().data, currentControlRevision: 2, currentRepairRevision: 2,
  }).result).resolves.toMatchObject({ kind: 'error' });
});

it.each(['actor', 'session', 'assigned role', 'active console role', 'holder', 'fleet group', 'host', 'unique dock', 'Coordination'] as const)(
  'rejects a stale response after current %s authority changes while awaiting it',
  async changed => {
    let resolveResponse!: (value: unknown) => void;
    const pending = send(() => new Promise(resolve => { resolveResponse = resolve; })).result;
    const state = useSessionStore.getState();
    if (changed === 'actor') {
      state.setIdentity({ ...state.session!, id: 's2' }, { ...state.me!, uid: 'another-player', sessionId: 's2' });
    } else if (changed === 'session') {
      state.setIdentity({ ...state.session!, id: 's2' }, { ...state.me!, sessionId: 's2' });
    } else if (changed === 'assigned role') {
      state.setMe({ ...state.me!, assignedRoleId: 'dione-engineer' });
    } else if (changed === 'active console role') {
      state.setMe({ ...state.me!, activeConsoleRoleId: 'dione-engineer' });
    } else if (changed === 'holder') {
      state.setSession({
        ...state.session!,
        shuttleControl: { ...state.session!.shuttleControl, chacau: {
          ...state.session!.shuttleControl!.chacau!, holderUid: 'another-player',
        } },
      } as never);
    } else if (changed === 'fleet group') {
      state.setIdentity(state.session!, { ...state.me!, fleetGroupId: 'fleet-2' });
    } else if (changed === 'host') {
      state.setSession({
        ...state.session!,
        shuttleDockings: [{ shuttleId: 'chacau', shipId: 'dione', dockedAt: 'now' }],
      } as never);
    } else if (changed === 'unique dock') {
      state.setSession({
        ...state.session!,
        shuttleDockings: [
          ...state.session!.shuttleDockings!,
          { shuttleId: 'chacau', shipId: 'dione', dockedAt: 'later' },
        ],
      } as never);
    } else {
      state.setSession({
        ...state.session!,
        turnPhase: { ...state.session!.turnPhase!, openAirspaceEndsAt: '2000-01-01T00:00:00.000Z' },
      } as never);
    }
    resolveResponse(staleResponse().data);
    await expect(pending).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  },
);

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks for the Chacau holder, place in the fleet or dock without saying fleet group', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: undefined });
  expect(() => chacauRepairAction(command)).toThrow('The current Chacau holder, place in the fleet, or dock is unavailable.');
});
