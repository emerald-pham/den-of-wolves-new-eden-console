import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { ClientGuardError, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import { philiaRepairAction } from './philiaRepairService';

const command = {
  systemIds: ['storage', 'reactor'],
  expectedControlRevision: 2, expectedRepairRevision: 2,
  expectedCycle: 4, expectedHostShipId: 'dione',
};
const response = (status: 'committed' | 'replayed' = 'committed'): CommandHandler => (_callable, payload) => ({
  status, sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: 'philia',
  hostShipId: 'dione', systemIds: ['reactor', 'storage'],
  materialsRemaining: 4, cycle: 4, repairRevision: 3,
});
const staleResponse = (patch: Record<string, unknown> = {}) => ({
  status: 'stale', sessionId: 's1', requestId: 'philia-repair-1', shuttleId: 'philia',
  expectedHostShipId: 'dione', systemIds: ['reactor', 'storage'],
  expectedControlRevision: 2, currentControlRevision: 3,
  expectedRepairRevision: 2, currentRepairRevision: 3,
  expectedCycle: 4, currentCycle: 4,
  ...patch,
});

/** Send one Philia repair through a command client that mints `philia-repair-1`. */
function send(handler: CommandHandler, repair = command) {
  const transport = createInMemoryCommandTransport(handler);
  const result = createCommandClient(transport, () => 'philia-repair-1').send(philiaRepairAction(repair));
  return { transport, result };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'dione-engineer', activeConsoleRoleId: 'dione-engineer',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    currentTurn: 4, activeRoleIds: ['dione-engineer'], activeVesselIds: ['dione'],
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleControl: { philia: {
      shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'now' }],
    philiaRepairs: { cycle: 4, revision: 2, hosts: [{ shipId: 'dione', systemIds: ['jump-drive'] }] },
    playerDiscovery: { groupId: 'fleet-1', fleetGroupVesselIds: ['dione'] },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the module request id and validates the exact committed reply', async () => {
  const { transport, result } = send(response());

  await expect(result).resolves.toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'dione', systemIds: ['reactor', 'storage'],
    materialsRemaining: 4, cycle: 4, repairRevision: 3,
  } });
  expect(transport.calls).toEqual([{ callable: 'repairConsolesFromPhilia', payload: {
    sessionId: 's1', requestId: 'philia-repair-1', systemIds: ['storage', 'reactor'],
    expectedControlRevision: 2, expectedRepairRevision: 2,
    expectedCycle: 4, expectedHostShipId: 'dione',
  } }]);
});

it('accepts the exact replay response and rejects a response bound to another request', async () => {
  await expect(send(response('replayed')).result).resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  await expect(send((callable, payload) => ({
    ...(response()(callable, payload) as Record<string, unknown>), requestId: 'different-request',
  })).result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('accepts a minimal stale envelope bound to the exact request, host, selection, and CAS', async () => {
  const { transport, result } = send(() => staleResponse());

  await expect(result).resolves.toEqual({ kind: 'reply', reply: staleResponse() });
  expect(transport.calls[0]!.payload).toEqual({
    sessionId: 's1', requestId: 'philia-repair-1', systemIds: ['storage', 'reactor'],
    expectedControlRevision: 2, expectedRepairRevision: 2,
    expectedCycle: 4, expectedHostShipId: 'dione',
  });
});

it.each([
  ['session', { sessionId: 'other-session' }],
  ['request', { requestId: 'another-request' }],
  ['host', { expectedHostShipId: 'aegis' }],
  ['selection', { systemIds: ['reactor'] }],
  ['expected control CAS', { expectedControlRevision: 1 }],
  ['expected repair CAS', { expectedRepairRevision: 1 }],
  ['expected cycle', { expectedCycle: 3 }],
  ['future control revision', { currentControlRevision: 1 }],
  ['future repair revision', { currentRepairRevision: 1 }],
  ['future cycle', { currentCycle: 3 }],
  ['no conflict', { currentControlRevision: 2, currentRepairRevision: 2, currentCycle: 4 }],
  ['private extra data', { holderUid: 'holder' }],
])('rejects a stale envelope with mismatched %s binding', async (_label, patch) => {
  await expect(send(() => staleResponse(patch)).result)
    .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it.each([
  ['role', (_session: Record<string, unknown>, me: Record<string, unknown>) => {
    me.assignedRoleId = 'dione-captain'; me.activeConsoleRoleId = 'dione-captain';
  }],
  ['unknown active role', (session: Record<string, unknown>) => {
    session.activeRoleIds = ['dione-engineer', 'unknown-role'];
  }],
  ['holder', (session: Record<string, unknown>) => {
    session.shuttleControl = { philia: {
      shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'other', revision: 3,
    } };
  }],
  ['fleet group', (_session: Record<string, unknown>, me: Record<string, unknown>) => {
    me.fleetGroupId = 'fleet-2';
  }],
  ['host', (session: Record<string, unknown>) => {
    session.shuttleDockings = [{ shuttleId: 'philia', shipId: 'aegis', dockedAt: 'now' }];
  }],
  ['Coordination phase', (session: Record<string, unknown>) => {
    session.turnPhase = { ...(session.turnPhase as Record<string, unknown>),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } };
  }],
])('rejects stale replies after %s authority changes while pending', async (_label, change) => {
  let resolve!: (value: unknown) => void;
  const { result } = send(() => new Promise((complete) => { resolve = complete; }));
  const state = useSessionStore.getState();
  const session = { ...(state.session as unknown as Record<string, unknown>) };
  const me = { ...(state.me as unknown as Record<string, unknown>) };
  change(session, me);
  useSessionStore.getState().setMe(me as never);
  useSessionStore.getState().setSession(session as never);
  resolve(staleResponse());
  await expect(result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('refuses a malformed command and cache-backed authority before sending', () => {
  expect(() => philiaRepairAction({ ...command, systemIds: ['reactor', 'reactor'] }))
    .toThrow(new ClientGuardError('The Philia repair selection is invalid. Refresh the console and try again.'));
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  expect(() => philiaRepairAction(command)).toThrow(ClientGuardError);
});
