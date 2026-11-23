import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

const mocks = vi.hoisted(() => ({ call: vi.fn(), callable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.callable }));
vi.mock('./firebase', () => ({ functions: () => 'functions' }));

import { repairDronesAbilityFor, repairWithDrones } from './repairDronesAbility';

function seatCaptain(replacementRoleId: string) {
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'captain', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
    assignedRoleId: 'doctor', replacementRoleId, activeConsoleRoleId: null, joinedAt: '',
  });
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
}

const command = (systemIds: readonly string[]) => ({
  requestId: 'drones-1', expectedCycle: 3, expectedRepairRevision: 0,
  expectedDockingRevision: 2, expectedHostShipId: 'icebreaker', systemIds,
});

beforeEach(() => {
  mocks.call.mockReset(); mocks.callable.mockReset(); mocks.callable.mockReturnValue(mocks.call);
});

it('reads each drone vessel captain, cost and console limit from the vessel registry', () => {
  expect(repairDronesAbilityFor('warrior')).toMatchObject({
    vesselId: 'warrior', captainRoleId: 'warrior-captain', callable: 'repairWarriorWithDrones',
    materialsSpent: 6, maxConsoles: 2,
  });
  expect(repairDronesAbilityFor('gorgoneion')).toMatchObject({
    vesselId: 'gorgoneion', captainRoleId: 'gorgoneion-captain', callable: 'repairGorgoneionWithDrones',
    materialsSpent: 3, maxConsoles: 1,
  });
  expect(repairDronesAbilityFor('vulcan')).toBeUndefined();
});

it('sends the reference Warrior two-console repair and validates its six-material reply', async () => {
  seatCaptain('warrior-captain');
  mocks.call.mockResolvedValue({ data: {
    status: 'committed', sessionId: 's1', requestId: 'drones-1', smallShipId: 'warrior',
    hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'], materialsSpent: 6,
    materialsRemaining: 3, cycle: 3, repairRevision: 1,
  } });
  await expect(repairWithDrones('warrior', command(['storage', 'reactor']))).resolves.toEqual({
    status: 'committed', hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'],
    materialsSpent: 6, materialsRemaining: 3, cycle: 3, repairRevision: 1,
  });
  expect(mocks.callable).toHaveBeenCalledWith('functions', 'repairWarriorWithDrones');
  expect(mocks.call).toHaveBeenCalledWith({ sessionId: 's1', ...command(['storage', 'reactor']) });
});

it('sends the single Gorgoneion console on its own wire field and validates its three-material reply', async () => {
  seatCaptain('gorgoneion-captain');
  mocks.call.mockResolvedValue({ data: {
    status: 'committed', sessionId: 's1', requestId: 'drones-1', smallShipId: 'gorgoneion',
    hostShipId: 'icebreaker', systemId: 'reactor', materialsSpent: 3,
    materialsRemaining: 2, cycle: 3, repairRevision: 1,
  } });
  await expect(repairWithDrones('gorgoneion', command(['reactor']))).resolves.toEqual({
    status: 'committed', hostShipId: 'icebreaker', systemIds: ['reactor'],
    materialsSpent: 3, materialsRemaining: 2, cycle: 3, repairRevision: 1,
  });
  expect(mocks.callable).toHaveBeenCalledWith('functions', 'repairGorgoneionWithDrones');
  expect(mocks.call).toHaveBeenCalledWith({
    sessionId: 's1', requestId: 'drones-1', expectedCycle: 3, expectedRepairRevision: 0,
    expectedDockingRevision: 2, expectedHostShipId: 'icebreaker', systemId: 'reactor',
  });
});

it('refuses a second Gorgoneion console before calling the backend', async () => {
  seatCaptain('gorgoneion-captain');
  await expect(repairWithDrones('gorgoneion', command(['storage', 'reactor']))).rejects.toThrow(/invalid/i);
  expect(mocks.call).not.toHaveBeenCalled();
});
