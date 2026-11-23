import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

const mocks = vi.hoisted(() => ({ doc: vi.fn(), onSnapshot: vi.fn() }));
vi.mock('firebase/firestore', () => ({ doc: mocks.doc, onSnapshot: mocks.onSnapshot }));
vi.mock('./firestore', () => ({ db: () => 'firestore' }));

import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { attestVipHostVisit, hostedShipMaintenanceRerollAction } from './vipHostService';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

const session = {
  id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active' as const,
  ownerUid: 'owner', currentTurn: 4, activeRoleIds: ['aegis-engineer'], activeVesselIds: ['aegis'],
  maintenanceCycles: { aegis: { turn: 4, step: 4, revision: 7, results: {}, charges: [], refuelled: [],
    unrestRolls: [2, 5] as [number, number], unrestBeforeCheck: 0 } },
  createdAt: '', updatedAt: '',
};

function setGm() {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'gm-1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '',
  });
  useSessionStore.getState().setGmInstance({ id: 'instance-1', sessionId: 's1', uid: 'gm-1' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

function setOfficer() {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'officer-1', sessionId: 's1', displayName: 'Officer', role: 'player', seatId: 'aegis-engineer',
    assignedRoleId: 'aegis-engineer', activeConsoleRoleId: 'aegis-engineer', replacementRoleId: null,
    replacementStatus: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  commands = createCommandClient(transport);
  mocks.doc.mockReset().mockReturnValue('vip-doc');
  mocks.onSnapshot.mockReset();
});

it('requires a current GM instance and attests only a physical visit to another active ship', async () => {
  setGm();
  transport.handle((_callable, payload) => ({
    status: 'committed', type: 'vip-host-visit-attestation', sessionId: 's1', requestId: payload.requestId,
    shipId: 'aegis', cycle: 4, revision: 1, benefitStatus: 'available',
  }));
  await expect(attestVipHostVisit('aegis', commands)).resolves.toMatchObject({ shipId: 'aegis', cycle: 4 });
  expect(transport.calls[0]?.callable).toBe('attestVipHostVisit');
  expect(transport.calls[0]?.payload).toMatchObject({
    sessionId: 's1', instanceId: 'instance-1', expectedCycle: 4, shipId: 'aegis',
  });
});

const rerollInput = {
  shipId: 'aegis', expectedCycle: 4, expectedGrantRevision: 1,
  expectedMaintenanceRevision: 7, dieIndex: 1, consoleRoleId: 'aegis-engineer',
} as const;

function rerollServer(overrides: Record<string, unknown> = {}) {
  return createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', type: 'vip-host-maintenance-reroll', sessionId: payload.sessionId,
    requestId: payload.requestId, shipId: 'aegis', cycle: 4,
    grantRevision: 2, maintenanceRevision: 8, unrest: 3, ...overrides,
  }));
}

it('consumes the member-safe hosted grant for one selected die during the open unrest reroll step', async () => {
  setOfficer();
  const transport = rerollServer();
  await expect(createCommandClient(transport).send(hostedShipMaintenanceRerollAction(rerollInput)))
    .resolves.toMatchObject({ kind: 'reply', reply: { shipId: 'aegis', grantRevision: 2, maintenanceRevision: 8 } });
  expect(transport.calls).toEqual([{ callable: 'rerollHostedShipMaintenance', payload: {
    sessionId: 's1', requestId: expect.any(String), shipId: 'aegis', expectedCycle: 4, expectedGrantRevision: 1,
    expectedMaintenanceRevision: 7, dieIndex: 1, consoleRoleId: 'aegis-engineer',
  } }]);
});

it('rejects a hosted reroll receipt that does not advance the grant revision', async () => {
  setOfficer();
  const result = await createCommandClient(rerollServer({ grantRevision: 1 }))
    .send(hostedShipMaintenanceRerollAction(rerollInput));
  expect(result).toMatchObject({ kind: 'error' });
});

it('refuses a hosted reroll outside the open unrest step before sending', () => {
  setOfficer();
  expect(() => hostedShipMaintenanceRerollAction({ ...rerollInput, expectedMaintenanceRevision: 6 }))
    .toThrow('The hosted reroll is available only during the open unrest step.');
});

it('refuses a visit to Dione itself in player copy before calling the server', async () => {
  setGm();

  await expect(attestVipHostVisit('dione', commands)).rejects.toThrow('Choose an active ship other than Dione for the visit.');
  expect(transport.calls).toEqual([]);
});

it('shows normalised copy instead of the server text when the visit attestation is refused', async () => {
  setGm();
  transport.handle(() => {
    throw Object.assign(new Error('vipHostVisits/4 exists for instance-1'), { code: 'functions/already-exists' });
  });

  await expect(attestVipHostVisit('aegis', commands))
    .rejects.toThrow('Another command won this update. Refresh the live state and retry.');
});
