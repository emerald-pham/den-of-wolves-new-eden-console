import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), role: 'gm', owner: 'u1', connected: true, phase: 'active',
  // #648: the callable reads the fleet groups to find the part a contact reaches.
  groups: [] as Record<string, unknown>[], session: {} as Record<string, unknown>,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: (callback: (tx: unknown) => unknown) =>
      callback({ get: mock.get, update: mock.update }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'field-delete' },
  Timestamp: { now: () => ({
    kind: 'timestamp', toDate: () => new Date('2026-01-01T00:05:00.000Z'),
  }) },
}));

import { triggerDradisContact } from './index';

function request(uid = 'u1', extra: Record<string, unknown> = {}) {
  return {
    data: { sessionId: 's1', instanceId: 'bridge', ...extra },
    auth: { uid },
  } as CallableRequest<{ sessionId: string; instanceId: string }>;
}

beforeEach(() => {
  mock.role = 'gm';
  mock.owner = 'u1';
  mock.connected = true;
  mock.phase = 'active';
  mock.update.mockReset();
  mock.groups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    memberUids: ['u1'] }];
  mock.session = {};
  mock.get.mockImplementation(async (path: string) => {
    if (path.endsWith('/fleetGroups')) {
      return { docs: mock.groups.map((group) => ({ id: group.id, exists: true, data: () => group })) };
    }
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected }
      : path.includes('/gmInstances/')
        ? { uid: mock.owner, connected: mock.connected, lastSeenAt: new Date() }
        : { phase: mock.phase, ...mock.session };
    return { exists: true, get: (key: string) => fields[key] };
  });
});

it('stores one server-timed contact trigger for the whole session', async () => {
  await expect(triggerDradisContact.run(request())).resolves.toEqual({
    triggeredAt: '2026-01-01T00:05:00.000Z',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', {
    dradisContactTriggeredAt: expect.objectContaining({ kind: 'timestamp' }),
    updatedAt: 'server-time',
  });
});

it('denies players and GM instances owned by another browser', async () => {
  mock.role = 'player';
  await expect(triggerDradisContact.run(request())).rejects
    .toMatchObject({ code: 'permission-denied' });
  mock.role = 'gm';
  mock.owner = 'other';
  await expect(triggerDradisContact.run(request())).rejects
    .toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('freezes new DRADIS effects during endgame evaluation', async () => {
  mock.phase = 'debrief';

  await expect(triggerDradisContact.run(request())).rejects
    .toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

// #648: while the fleet is split, a contact reaches only the part holding the
// facilitator's DRADIS perspective ship. With one fleet nothing changes, and a
// part left from an earlier split is cleared.
function splitFleet(): void {
  mock.groups = [
    { id: 'fleet-1', vesselIds: ['aegis', 'dione', 'quellon'], memberUids: ['u2'] },
    { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd', 'refinery-124'], memberUids: ['u3'] },
  ];
}

it('records the part holding the DRADIS perspective ship while the fleet is split (#648)', async () => {
  splitFleet();
  await triggerDradisContact.run(request('u1', { viewerShipId: 'icebreaker' }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', {
    dradisContactTriggeredAt: expect.objectContaining({ kind: 'timestamp' }),
    dradisContactGroupId: 'fleet-2',
    updatedAt: 'server-time',
  });
});

it('refuses a split-fleet contact with no perspective ship in a part (#648)', async () => {
  splitFleet();
  for (const extra of [{}, { viewerShipId: 'capybara' }]) {
    await expect(triggerDradisContact.run(request('u1', extra))).rejects
      .toMatchObject({ code: 'invalid-argument' });
  }
  await expect(triggerDradisContact.run(request('u1', { viewerShipId: 7 }))).rejects
    .toMatchObject({ code: 'invalid-argument' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('clears a part left from an earlier split once the fleet is whole (#648)', async () => {
  mock.session = { dradisContactGroupId: 'fleet-2' };
  await triggerDradisContact.run(request('u1', { viewerShipId: 'icebreaker' }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', {
    dradisContactTriggeredAt: expect.objectContaining({ kind: 'timestamp' }),
    dradisContactGroupId: 'field-delete',
    updatedAt: 'server-time',
  });
});
