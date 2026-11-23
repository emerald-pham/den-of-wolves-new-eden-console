import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

const mocks = vi.hoisted(() => ({ call: vi.fn(), callable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.callable }));
vi.mock('./firebase', () => ({ functions: () => 'functions' }));

import { consoleRepairAbilityFor, repairConsolesWithShuttle } from './consoleRepairAbility';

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
  requestId: 'repair-1', systemIds: ['storage', 'reactor'],
  expectedControlRevision: 2, expectedRepairRevision: 2,
  expectedCycle: 4, expectedHostShipId: hostShipId,
});

const committed = (shuttleId: string, hostShipId: string) => ({ data: {
  status: 'committed', sessionId: 's1', requestId: 'repair-1', shuttleId,
  hostShipId, systemIds: ['reactor', 'storage'], materialsRemaining: 4, cycle: 4, repairRevision: 3,
} });

beforeEach(() => {
  mocks.call.mockReset(); mocks.callable.mockReset(); mocks.callable.mockReturnValue(mocks.call);
});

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
  mocks.call.mockResolvedValue(committed('philia', 'dione'));
  await expect(repairConsolesWithShuttle('philia', commandFor('dione'))).resolves.toEqual({
    status: 'committed', hostShipId: 'dione', systemIds: ['reactor', 'storage'],
    materialsRemaining: 4, cycle: 4, repairRevision: 3,
  });
  expect(mocks.callable).toHaveBeenCalledWith('functions', 'repairConsolesFromPhilia');
  expect(mocks.call).toHaveBeenCalledWith({ sessionId: 's1', ...commandFor('dione') });
});

it('lets a handed-off Blacksmith holder repair from another console', async () => {
  seat('blacksmith', 'icebreaker-engineer', 'icebreaker', 'icebreaker-captain');
  mocks.call.mockResolvedValue(committed('blacksmith', 'icebreaker'));
  await expect(repairConsolesWithShuttle('blacksmith', commandFor('icebreaker')))
    .resolves.toMatchObject({ status: 'committed', hostShipId: 'icebreaker' });
  expect(mocks.callable).toHaveBeenCalledWith('functions', 'repairConsolesFromBlacksmith');
});

it('keeps Philia repairs on the Dione Engineer console before calling the backend', async () => {
  seat('philia', 'dione-engineer', 'dione', 'dione-captain');
  await expect(repairConsolesWithShuttle('philia', commandFor('dione')))
    .rejects.toThrow('Only the current Dione Engineer holding Philia at its in-group dock may repair during Coordination.');
  expect(mocks.call).not.toHaveBeenCalled();
});

it('refuses a craft without a declared console-repair ability', async () => {
  seat('philia', 'dione-engineer', 'dione');
  await expect(repairConsolesWithShuttle('macaw', commandFor('dione'))).rejects.toThrow(/no console repair/i);
  expect(mocks.call).not.toHaveBeenCalled();
});
