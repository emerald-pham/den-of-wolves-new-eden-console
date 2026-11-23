import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { boaRecyclingAction, type BoaRecyclingCommand } from './boaRecyclingService';

const requestId = 'boa-recycling-1';
const command = {
  recipeId: 'food' as const,
  expectedControlRevision: 2, expectedRecyclingRevision: 4,
  expectedCycle: 5, expectedHostShipId: 'aegis',
};
const response = (status: 'committed' | 'replayed' = 'committed') => ({
  data: {
    status, sessionId: 's1', requestId, shuttleId: 'boa',
    hostShipId: 'aegis', recipeId: 'food', resourceId: 'food', resourceCost: 6,
    hostResourceRemaining: 2, scrapRemaining: 7, cycle: 5,
    recyclingRevision: 5, exchangesThisCycle: 2,
  },
});
const staleResponse = (patch: Record<string, unknown> = {}) => ({
  data: {
    status: 'stale', sessionId: 's1', requestId, shuttleId: 'boa',
    recipeId: command.recipeId, expectedHostShipId: command.expectedHostShipId,
    expectedControlRevision: command.expectedControlRevision, currentControlRevision: 3,
    expectedRecyclingRevision: command.expectedRecyclingRevision, currentRecyclingRevision: 5,
    expectedCycle: command.expectedCycle, currentCycle: command.expectedCycle,
    ...patch,
  },
});

function updateSession(patch: Record<string, unknown>): void {
  const current = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...current, ...patch });
}

let transport: InMemoryCommandTransport;

/** Send one Boa exchange through the command module, answered with this wire reply. */
function send(reply: unknown, exchange: BoaRecyclingCommand = command) {
  transport.handle(() => reply);
  return createCommandClient(transport, () => requestId).send(boaRecyclingAction(exchange));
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
    ...useSessionStore.getState().session!, currentTurn: 5,
    activeRoleIds: ['capybara-captain', 'capybara-recycler'], activeVesselIds: ['capybara', 'aegis'],
    turnPhase: { turn: 5, teamPhaseEndsAt: '2099-09-23T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-23T12:15:00.000Z', airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
    shuttleDockings: [{ shuttleId: 'boa', shipId: 'aegis', dockedAt: 'now' }],
    shuttleControl: { boa: { shuttleId: 'boa', ownerRoleId: 'capybara-recycler',
      ownerUid: 'holder', holderUid: 'holder', revision: 2 } },
    shuttleFuelled: { boa: true },
    boaRecycling: { cycle: 5, revision: 4, exchangesThisCycle: 1 },
    shuttleCargo: { boa: { scrap: 7 } },
    shipResources: { aegis: { ore: 6, fuel: 6, food: 8, water: 7, materials: 3, securityTeams: 9 } },
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the expected docked-host command and validates its exact reply', async () => {
  await expect(send(response().data)).resolves.toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'aegis', recipeId: 'food', resourceId: 'food',
    resourceCost: 6, hostResourceRemaining: 2, scrapRemaining: 7,
    cycle: 5, recyclingRevision: 5, exchangesThisCycle: 2,
  } });
  expect(transport.calls).toEqual([{ callable: 'recycleWithBoa', payload: {
    sessionId: 's1', requestId, ...command,
  } }]);
});

it('accepts an exact replay and rejects malformed calls', async () => {
  await expect(send(response('replayed').data))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  await expect(send({ ...response().data, requestId: 'different' })).resolves.toMatchObject({ kind: 'error' });
  expect(() => boaRecyclingAction({ ...command, recipeId: 'securityTeams' as never })).toThrow(/invalid/i);
  expect(transport.calls).toHaveLength(2);
});

it('accepts only the minimal request-bound stale revision envelope', async () => {
  await expect(send(staleResponse().data)).resolves.toEqual({ kind: 'reply', reply: staleResponse().data });
  expect(transport.calls).toEqual([{ callable: 'recycleWithBoa', payload: { sessionId: 's1', requestId, ...command } }]);
  expect(Object.keys(staleResponse().data).sort()).toEqual([
    'currentControlRevision', 'currentCycle', 'currentRecyclingRevision',
    'expectedControlRevision', 'expectedCycle', 'expectedHostShipId',
    'expectedRecyclingRevision', 'recipeId', 'requestId', 'sessionId', 'shuttleId', 'status',
  ].sort());
});

it.each([
  ['wrong request', { requestId: 'other' }],
  ['wrong recipe', { recipeId: 'water' }],
  ['wrong host', { expectedHostShipId: 'capybara' }],
  ['wrong expected control revision', { expectedControlRevision: 1 }],
  ['wrong expected ledger revision', { expectedRecyclingRevision: 3 }],
  ['older cycle', { currentCycle: 4 }],
  ['future revision', { currentControlRevision: 1 }],
  ['extra private field', { holderUid: 'holder' }],
])('rejects stale recovery with %s', async (_label, patch) => {
  await expect(send(staleResponse(patch).data)).resolves.toMatchObject({ kind: 'error' });
});

it.each([
  ['role loss', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, assignedRoleId: 'capybara-captain', activeConsoleRoleId: 'capybara-captain',
  })],
  ['holder change', () => updateSession({ shuttleControl: { boa: {
    shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder', holderUid: 'other', revision: 3,
  } } })],
  ['fleet group change', () => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, fleetGroupId: 'fleet-2',
  })],
  ['host change', () => updateSession({ shuttleDockings: [{ shuttleId: 'boa', shipId: 'capybara', dockedAt: 'later' }] })],
  ['docking loss', () => updateSession({ shuttleDockings: [] })],
  ['Capybara disabled', () => updateSession({ capybaraEnabled: false })],
  ['Capybara removed from the active vessels', () => updateSession({ activeVesselIds: ['aegis'] })],
])('rejects a delayed stale response after %s', async (_label, changeAuthority) => {
  let resolve!: (value: unknown) => void;
  const pending = send(new Promise((done) => { resolve = done; }));
  await Promise.resolve();
  changeAuthority();
  resolve(staleResponse().data);
  await expect(pending).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});
