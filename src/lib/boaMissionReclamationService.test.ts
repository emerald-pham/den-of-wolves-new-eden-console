import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import {
  boaMissionReclamationChoiceAction,
  boaMissionReclamationWorkspaceRead,
} from './boaMissionReclamationService';

const requestId = 'boa-choice-1';
const command = {
  missionOpportunityId: 'arrival-fleet-1-A-5143', taskOpportunityId: 'L-1',
  expectedControlRevision: 2, expectedChoiceRevision: 0, expectedCycle: 5,
};
const workspace = {
  status: 'available', sessionId: 's1', actorUid: 'holder', groupId: 'fleet-1', hostShipId: 'aegis',
  controlRevision: 2, cycle: 5,
  opportunities: [{
    missionOpportunityId: 'arrival-fleet-1-A-5143', groupId: 'fleet-1', chart: 'A', coordinate: '5143',
    siteCode: 'L', siteName: 'Asterion', sourceCycle: 5, choiceRevision: 0,
    taskOpportunities: [{ id: 'L-1', description: 'Recover the survey crew.', difficulty: 15, criticalThreshold: 25 }],
  }],
  lapsedChoices: [],
};

let transport: InMemoryCommandTransport;

/** Read the workspace through the command module, answered with this wire reply. */
function read(reply: unknown) {
  transport.handle(() => reply);
  return createCommandClient(transport).read(boaMissionReclamationWorkspaceRead());
}

/** Send the Boa choice through the command module, answered with this wire reply. */
function choose(reply: unknown) {
  transport.handle(() => reply);
  return createCommandClient(transport, () => requestId).send(boaMissionReclamationChoiceAction(command));
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 5, expansion: 'capybara', capybaraEnabled: true,
    activeRoleIds: ['capybara-captain', 'capybara-recycler'], activeVesselIds: ['capybara', 'aegis'],
    shuttleDockings: [{ shuttleId: 'boa', shipId: 'aegis', dockedAt: 'now' }],
    shuttleControl: { boa: { shuttleId: 'boa', ownerRoleId: 'capybara-recycler',
      ownerUid: 'holder', holderUid: 'holder', revision: 2 } },
  } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('reads the workspace through the named callable and binds it to the current Boa station', async () => {
  await expect(read(workspace)).resolves.toMatchObject({ kind: 'reply', reply: {
    hostShipId: 'aegis', controlRevision: 2, cycle: 5,
    opportunities: [{ missionOpportunityId: 'arrival-fleet-1-A-5143', taskOpportunities: [{ id: 'L-1' }] }],
  } });
  expect(transport.calls).toEqual([{ callable: 'readBoaMissionReclamationWorkspace', payload: { sessionId: 's1' } }]);
});

it('rejects a workspace reply for another Boa station', async () => {
  await expect(read({ ...workspace, hostShipId: 'capybara' })).resolves.toMatchObject({ kind: 'error' });
});

it('sends the exact pre-deal choice and accepts only the matching committed or replayed receipt', async () => {
  const reply = { status: 'replayed', sessionId: 's1', requestId,
    missionOpportunityId: command.missionOpportunityId, taskOpportunityId: 'L-1', choiceRevision: 1 };
  await expect(choose(reply)).resolves.toEqual({ kind: 'reply', reply });
  expect(transport.calls).toEqual([{ callable: 'chooseBoaMissionReclamationOpportunity',
    payload: { sessionId: 's1', requestId, ...command } }]);

  await expect(choose({ ...reply, taskOpportunityId: 'L-2' })).resolves.toMatchObject({ kind: 'error' });
});

it('does not call the server when this browser no longer holds the Boa', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, shuttleControl: { boa: {
    shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder', holderUid: 'someone-else', revision: 3,
  } } } as GameSession);
  expect(() => boaMissionReclamationChoiceAction(command)).toThrow(/Boa Recycler station/);
  expect(transport.calls).toEqual([]);
});

it('carries the Recycler’s lapsed choice and rejects an unknown lapse reason', async () => {
  const lapsed = { missionOpportunityId: 'arrival-fleet-1-A-6837', siteName: 'Derelict', coordinate: '6837',
    taskOpportunityId: 'D-1', reason: 'recycler-not-on-mission' };
  await expect(read({ ...workspace, lapsedChoices: [lapsed] }))
    .resolves.toMatchObject({ kind: 'reply', reply: { lapsedChoices: [lapsed] } });
  const moved = { ...lapsed, reason: 'location-changed' };
  await expect(read({ ...workspace, lapsedChoices: [moved] }))
    .resolves.toMatchObject({ kind: 'reply', reply: { lapsedChoices: [moved] } });
  await expect(read({ ...workspace, lapsedChoices: [{ ...lapsed, reason: 'invented' }] }))
    .resolves.toMatchObject({ kind: 'error' });
});
