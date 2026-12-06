import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { macawRepairAction, type MacawRepairCommand } from './macawRepairService';

const requestId = 'macaw-repair-1';
const command = {
  systemIds: ['storage', 'reactor'],
  expectedControlRevision: 2, expectedRepairRevision: 2,
  expectedCycle: 4, expectedHostShipId: 'capybara',
};
const response = (status: 'committed' | 'replayed' = 'committed') => ({
  data: {
    status, sessionId: 's1', requestId, shuttleId: 'macaw',
    hostShipId: 'capybara', systemIds: ['reactor', 'storage'],
    scrapRemaining: 1, cycle: 4, repairRevision: 3,
  },
});
const staleResponse = () => ({ data: {
  status: 'stale', sessionId: 's1', requestId, shuttleId: 'macaw',
  expectedHostShipId: 'capybara', systemIds: ['reactor', 'storage'],
  expectedControlRevision: 2, currentControlRevision: 3,
  expectedRepairRevision: 2, currentRepairRevision: 3,
  expectedCycle: 4, currentCycle: 4,
} });

let transport: InMemoryCommandTransport;

/** Send one Macaw repair through the command module, answered with this wire reply. */
function send(reply: unknown, repair: MacawRepairCommand = command) {
  transport.handle(() => reply);
  return createCommandClient(transport, () => requestId).send(macawRepairAction(repair));
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'capybara-captain', activeConsoleRoleId: 'capybara-captain', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 4,
    activeRoleIds: ['capybara-captain'], activeVesselIds: ['capybara'],
    turnPhase: { turn: 4, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
    shuttleControl: { macaw: {
      shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: 'owner', holderUid: 'holder', revision: 2,
    } },
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'now' }],
    macawRepairs: { cycle: 4, revision: 2, hosts: [{ shipId: 'capybara', systemIds: ['jump-drive'] }] },
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the stable request and validates the exact Macaw reply', async () => {
  await expect(send(response().data)).resolves.toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'capybara', systemIds: ['reactor', 'storage'],
    scrapRemaining: 1, cycle: 4, repairRevision: 3,
  } });
  expect(transport.calls).toEqual([{ callable: 'repairConsolesFromMacaw', payload: {
    sessionId: 's1', requestId, systemIds: command.systemIds,
    expectedControlRevision: 2, expectedRepairRevision: 2,
    expectedCycle: 4, expectedHostShipId: 'capybara',
  } }]);
});

it('accepts replay and rejects malformed calls', async () => {
  await expect(send(response('replayed').data))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  await expect(send({ ...response().data, requestId: 'different' })).resolves.toMatchObject({ kind: 'error' });
  expect(() => macawRepairAction({ ...command, systemIds: ['reactor', 'reactor'] })).toThrow(/invalid/i);
  expect(transport.calls).toHaveLength(2);
});

it('accepts only a minimal stale envelope while current Capybara Captain authority remains live', async () => {
  await expect(send(staleResponse().data)).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'stale', sessionId: 's1', requestId,
    currentControlRevision: 3, currentRepairRevision: 3, currentCycle: 4,
  } });
  await expect(send({ ...staleResponse().data, holderUid: 'holder' })).resolves.toMatchObject({ kind: 'error' });
});

it('fails closed when the current docking producer is malformed', () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    shuttleDockings: 'unknown' as unknown as NonNullable<GameSession['shuttleDockings']>,
  });
  expect(() => macawRepairAction(command)).toThrow(/current Macaw holder|fleet group|dock/i);
});

it.each([
  ['another request id', { requestId: 'different' }],
  ['another host', { expectedHostShipId: 'aegis' }],
  ['another selected console', { systemIds: ['reactor'] }],
  ['a stale control revision', { currentControlRevision: 1 }],
  ['a stale repair revision', { currentRepairRevision: 1 }],
  ['no newer state', { currentCycle: 4, currentControlRevision: 2, currentRepairRevision: 2 }],
])('rejects a stale response bound to %s', async (_label, patch) => {
  await expect(send({ ...staleResponse().data, ...patch })).resolves.toMatchObject({ kind: 'error' });
});

it.each([
  ['role', () => useSessionStore.getState().setIdentity(useSessionStore.getState().session!, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler', fleetGroupId: 'fleet-1', joinedAt: '',
  })],
  ['holder', () => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, shuttleControl: { macaw: {
      shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: 'owner', holderUid: 'other', revision: 3,
    } },
  })],
  ['fleet group', () => useSessionStore.getState().setIdentity(useSessionStore.getState().session!, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'capybara-captain', activeConsoleRoleId: 'capybara-captain', fleetGroupId: 'fleet-2', joinedAt: '',
  })],
  ['host', () => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'now' }],
  })],
  ['docking', () => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, shuttleDockings: [
      { shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'now' },
      { shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'later' },
    ],
  })],
  ['Coordination phase', () => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnPhase: { ...useSessionStore.getState().session!.turnPhase!,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: true } },
  })],
])('rejects a stale reply if the current %s changes while it is pending', async (_label, change) => {
  let complete!: (value: unknown) => void;
  const pending = send(new Promise((resolve) => { complete = resolve; }));
  change();
  complete(staleResponse().data);
  await expect(pending).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks for the Macaw holder, place in the fleet, dock or Coordination state without saying fleet group', () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    capybaraEnabled: false,
  });
  expect(() => macawRepairAction(command))
    .toThrow('The current Macaw holder, place in the fleet, dock, or Coordination state is unavailable.');
});
