import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, GmInstance, Player } from '@/types/game';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { boardingSecurityTeamLocationsRead } from './boardingSecurityTeamService';

const session = {
  id: 'security-service-session', name: 'GM test', joinCode: '4821', phase: 'active', currentTurn: 4,
  activeVesselIds: ['aegis', 'dione'],
  createdAt: '2026-09-30T18:00:00.000Z', updatedAt: '2026-09-30T18:00:00.000Z',
} as GameSession;
const gm: Player = {
  uid: 'gm-1', sessionId: session.id, displayName: 'Facilitator', role: 'gm', seatId: null,
  joinedAt: '2026-01-01T00:00:00.000Z',
};
const instance: GmInstance = {
  id: 'gm-instance-1', sessionId: session.id, uid: gm.uid, name: 'Bridge laptop',
  deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
};

const projection = {
  status: 'ready', sessionId: session.id, actorUid: gm.uid,
  gmInstanceId: instance.id, cycle: 4,
  ships: [
    { shipId: 'aegis', shipSecurityTeams: 4, boardingEligibleTeams: 6 },
    { shipId: 'dione', shipSecurityTeams: 1, boardingEligibleTeams: 1 },
  ],
  shuttles: [
    { shuttleId: 'pallas', securityTeams: 2, location: 'docked', currentHostShipId: 'aegis' },
    { shuttleId: 'philia', securityTeams: 1, location: 'undocked', currentHostShipId: null },
  ],
  totals: {
    shipStoredSecurityTeams: 5,
    aboardDockedShuttleSecurityTeams: 2,
    boardingEligibleTotal: 7,
    shuttleCount: 2,
  },
} as const;

function installGm(current = session, local = instance) {
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity(current, gm);
  store.setGmInstance(local);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
}

beforeEach(() => {
  installGm();
});

describe('authenticated boarding-security location read', () => {
  it('reads the GM projection through the command module and validates exact totals and identity binding', async () => {
    const transport = createInMemoryCommandTransport(() => projection);

    await expect(createCommandClient(transport).read(boardingSecurityTeamLocationsRead()))
      .resolves.toEqual({ kind: 'reply', reply: projection });
    expect(transport.calls).toEqual([{ callable: 'getBoardingSecurityTeamLocations', payload: {
      sessionId: session.id, instanceId: instance.id,
    } }]);
  });

  it('rejects malformed, extra-key, inconsistent-count, and mismatched-actor replies', async () => {
    for (const data of [
      { ...projection, extra: true },
      { ...projection, actorUid: 'other-gm' },
      { ...projection, totals: { ...projection.totals, boardingEligibleTotal: 99 } },
      { ...projection, shuttles: [{ ...projection.shuttles[0], extra: true }, projection.shuttles[1]] },
    ]) {
      const transport = createInMemoryCommandTransport(() => data);
      await expect(createCommandClient(transport).read(boardingSecurityTeamLocationsRead()))
        .resolves.toMatchObject({ kind: 'error' });
    }
  });

  it('does not publish a delayed reply after the GM instance changes', async () => {
    let resolve: ((value: typeof projection) => void) | undefined;
    const transport = createInMemoryCommandTransport(() => new Promise((done) => { resolve = done; }));

    const pending = createCommandClient(transport).read(boardingSecurityTeamLocationsRead());
    await Promise.resolve();
    useSessionStore.getState().setGmInstance({ ...instance, id: 'replacement-instance' });
    resolve?.(projection);
    await expect(pending).resolves.toMatchObject({ kind: 'error' });
  });

  it('fails closed before a callable when server freshness or live GM identity is missing', async () => {
    const transport = createInMemoryCommandTransport(() => projection);
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    await expect(createCommandClient(transport).read(boardingSecurityTeamLocationsRead()))
      .resolves.toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/reconnect/i) } });

    installGm();
    useSessionStore.getState().setGmInstance(null);
    expect(() => boardingSecurityTeamLocationsRead()).toThrow(/GM instance/i);
    expect(transport.calls).toEqual([]);
  });
});
