import { expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { ClientGuardError, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { repairDronesAbilityFor, repairDronesAction } from './repairDronesAbility';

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
  expectedCycle: 3, expectedRepairRevision: 0,
  expectedDockingRevision: 2, expectedHostShipId: 'icebreaker', systemIds,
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
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, smallShipId: 'warrior',
    hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'], materialsSpent: 6,
    materialsRemaining: 3, cycle: 3, repairRevision: 1,
  }));

  const result = await createCommandClient(transport, () => 'drones-1')
    .send(repairDronesAction('warrior', command(['storage', 'reactor'])));

  expect(transport.calls).toEqual([{ callable: 'repairWarriorWithDrones', payload: {
    sessionId: 's1', requestId: 'drones-1', ...command(['storage', 'reactor']),
  } }]);
  expect(result).toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'],
    materialsSpent: 6, materialsRemaining: 3, cycle: 3, repairRevision: 1,
  } });
});

it('sends the single Gorgoneion console on its own wire field and validates its three-material reply', async () => {
  seatCaptain('gorgoneion-captain');
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, smallShipId: 'gorgoneion',
    hostShipId: 'icebreaker', systemId: 'reactor', materialsSpent: 3,
    materialsRemaining: 2, cycle: 3, repairRevision: 1,
  }));

  const result = await createCommandClient(transport, () => 'drones-1')
    .send(repairDronesAction('gorgoneion', command(['reactor'])));

  expect(transport.calls).toEqual([{ callable: 'repairGorgoneionWithDrones', payload: {
    sessionId: 's1', requestId: 'drones-1', expectedCycle: 3, expectedRepairRevision: 0,
    expectedDockingRevision: 2, expectedHostShipId: 'icebreaker', systemId: 'reactor',
  } }]);
  expect(result).toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'icebreaker', systemIds: ['reactor'],
    materialsSpent: 3, materialsRemaining: 2, cycle: 3, repairRevision: 1,
  } });
});

it('refuses a second Gorgoneion console with player-visible guard copy before sending', () => {
  seatCaptain('gorgoneion-captain');
  const build = () => repairDronesAction('gorgoneion', command(['storage', 'reactor']));
  expect(build).toThrow(ClientGuardError);
  expect(build).toThrow(/invalid/i);
});
