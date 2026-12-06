import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { ClientGuardError, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import { consoleRepairAbilityFor, consoleRepairAction } from './consoleRepairAbility';

/** Seat a holder aboard the shuttle's printed owner ship with the shuttle docked at home. */
function seat(shuttleId: 'philia' | 'blacksmith', ownerRoleId: string, homeShipId: string, consoleRoleId = ownerRoleId) {
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: consoleRoleId, activeConsoleRoleId: consoleRoleId,
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  store.setSession({
    ...useSessionStore.getState().session!, phase: 'active', currentTurn: 4,
    activeRoleIds: [ownerRoleId], activeVesselIds: [homeShipId],
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleControl: { [shuttleId]: {
      shuttleId, ownerRoleId, ownerUid: 'owner', holderUid: 'holder', revision: 2,
    } },
    shuttleDockings: [{ shuttleId, shipId: homeShipId, dockedAt: 'now' }],
    [`${shuttleId}Repairs`]: { cycle: 4, revision: 2, hosts: [{ shipId: homeShipId, systemIds: ['jump-drive'] }] },
    playerDiscovery: { groupId: 'fleet-1', fleetGroupVesselIds: [homeShipId] },
  } as never);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
}

const commandFor = (hostShipId: string) => ({
  systemIds: ['storage', 'reactor'],
  expectedControlRevision: 2, expectedRepairRevision: 2,
  expectedCycle: 4, expectedHostShipId: hostShipId,
});

const committed = (shuttleId: string, hostShipId: string): CommandHandler => (_callable, payload) => ({
  status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId,
  hostShipId, systemIds: ['reactor', 'storage'], materialsRemaining: 4, cycle: 4, repairRevision: 3,
});

beforeEach(() => useSessionStore.getState().reset());

it('reads each console-repair craft owner and home ship from the vessel registry', () => {
  expect(consoleRepairAbilityFor('philia')).toMatchObject({
    shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerShipId: 'dione',
    callable: 'repairConsolesFromPhilia', maxConsolesPerShip: 2, maxHostShipsPerCycle: 2,
  });
  expect(consoleRepairAbilityFor('blacksmith')).toMatchObject({
    shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerShipId: 'icebreaker',
    callable: 'repairConsolesFromBlacksmith', maxConsolesPerShip: 2, maxHostShipsPerCycle: 2,
  });
  expect(consoleRepairAbilityFor('macaw')).toBeUndefined();
});

it('repairs from the reference Philia through its own callable and validates the reply', async () => {
  seat('philia', 'dione-engineer', 'dione');
  const transport = createInMemoryCommandTransport(committed('philia', 'dione'));

  const result = await createCommandClient(transport, () => 'repair-1')
    .send(consoleRepairAction('philia', commandFor('dione')));

  expect(transport.calls).toEqual([{ callable: 'repairConsolesFromPhilia', payload: {
    sessionId: 's1', requestId: 'repair-1', ...commandFor('dione'),
  } }]);
  expect(result).toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'dione', systemIds: ['reactor', 'storage'],
    materialsRemaining: 4, cycle: 4, repairRevision: 3,
  } });
});

it('lets a handed-off Blacksmith holder repair from another console', async () => {
  seat('blacksmith', 'icebreaker-engineer', 'icebreaker', 'icebreaker-captain');
  const transport = createInMemoryCommandTransport(committed('blacksmith', 'icebreaker'));

  const result = await createCommandClient(transport)
    .send(consoleRepairAction('blacksmith', commandFor('icebreaker')));

  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed', hostShipId: 'icebreaker' } });
  expect(transport.calls.map(({ callable }) => callable)).toEqual(['repairConsolesFromBlacksmith']);
});

it('keeps Philia repairs on the Dione Engineer console before sending', () => {
  seat('philia', 'dione-engineer', 'dione', 'dione-captain');

  const build = () => consoleRepairAction('philia', commandFor('dione'));
  expect(build).toThrow(ClientGuardError);
  expect(build).toThrow('Only the current Dione Engineer holding Philia at its in-group dock may repair during Coordination.');
});

// #617 round 2 (617-A1 extension, 0.5.99): the Coordination window check before sending reads the
// session's server-time floor. The session's server-written time is past the window here, while this
// device clock is not; the client stops the request, and the server would refuse it anyway.
it('stops a console repair before sending once the server-time floor has passed the Coordination window', () => {
  seat('philia', 'dione-engineer', 'dione');
  const store = useSessionStore.getState();
  store.setSession({ ...store.session!, updatedAt: '2099-09-22T12:15:05.000Z' });
  const transport = createInMemoryCommandTransport(committed('philia', 'dione'));

  expect(() => consoleRepairAction('philia', commandFor('dione'))).toThrow(ClientGuardError);
  expect(transport.calls).toEqual([]);
});

it('refuses a craft without a declared console-repair ability', () => {
  seat('philia', 'dione-engineer', 'dione');

  expect(() => consoleRepairAction('macaw', commandFor('dione'))).toThrow(/no console repair/i);
});

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks for the repair craft holder, place in the fleet or dock without saying fleet group', () => {
  seat('philia', 'dione-engineer', 'dione');
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: null });
  expect(() => consoleRepairAction('philia', commandFor('dione')))
    .toThrow('The current Philia holder, place in the fleet, or dock is unavailable.');
});
