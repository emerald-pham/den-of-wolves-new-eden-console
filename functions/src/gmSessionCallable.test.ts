import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { callableRequest, scheduledEvent } from './testing/requests';

type StoredDocument = Record<string, unknown>;

const DEFAULT_GM_LEASE = '2026-01-01T00:00:00.000Z';

const mock = vi.hoisted(() => {
  type Ref = {
    path: string;
    id: string;
    get: () => Promise<unknown>;
    set: (fields: StoredDocument) => Promise<void>;
    update: (fields: StoredDocument) => Promise<void>;
    delete: () => Promise<void>;
  };
  type Query = {
    query: true;
    path: string;
    filters: ReadonlyArray<readonly [string, unknown]>;
    group?: boolean;
    rangeFilters?: ReadonlyArray<readonly [string, string, unknown]>;
    where: (field: string, operator: string, value: unknown) => Query;
    orderBy: () => Query;
    get: () => Promise<{ docs: Array<ReturnType<typeof snapshot>>; size: number }>;
  };

  const documents = new Map<string, StoredDocument>();
  const state = { firestoreSnapshotShape: false };
  const documentId = (path: string) => path.split('/').at(-1) ?? '';
  const directUpdate = vi.fn(async (target: Ref, fields: StoredDocument) => {
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const ref = (path: string): Ref => ({
    path,
    id: documentId(path),
    get: async () => snapshot(ref(path)),
    set: async (fields) => { documents.set(path, { ...fields }); },
    update: async (fields) => directUpdate(ref(path), fields),
    delete: async () => { documents.delete(path); },
  });
  /**
   * Snapshots shaped like the Admin SDK's (#672, after #669's fake): `id`, `ref`, `exists`, `data()` and
   * `get()` live on the prototype, so a spread copy of one keeps none of them.
   */
  class AdminSdkShapedSnapshot {
    readonly #target: Ref;
    readonly #fields: StoredDocument | undefined;
    constructor(target: Ref, fields: StoredDocument | undefined) {
      this.#target = target;
      this.#fields = fields;
    }
    get id() { return this.#target.id; }
    get ref() { return this.#target; }
    get exists() { return this.#fields !== undefined; }
    data() { return this.#fields; }
    get(field: string) { return this.#fields?.[field]; }
  }
  const snapshot = (target: Ref) => {
    const fields = documents.get(target.path);
    if (state.firestoreSnapshotShape) return new AdminSdkShapedSnapshot(target, fields);
    return {
      exists: fields !== undefined,
      id: target.id,
      ref: target,
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  /** Like the Admin SDK without `ignoreUndefinedProperties`, refuse to save an `undefined` value. */
  const refuseUndefined = (value: unknown, field: string): void => {
    if (!state.firestoreSnapshotShape) return;
    if (value === undefined) {
      throw new Error(`Cannot use "undefined" as a Firestore value (found in field "${field}").`);
    }
    if (Array.isArray(value)) value.forEach((entry, index) => refuseUndefined(entry, `${field}.${index}`));
    else if (typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype) {
      for (const [key, entry] of Object.entries(value)) refuseUndefined(entry, field ? `${field}.${key}` : key);
    }
  };
  const query = (
    path: string,
    filters: ReadonlyArray<readonly [string, unknown]> = [],
  ): Query => ({
    query: true,
    path,
    filters,
    where: (field, operator, value) => {
      if (operator !== '==') throw new Error('Unsupported query operator: ' + operator);
      return query(path, [...filters, [field, value]]);
    },
    orderBy: () => query(path, filters),
    get: async () => querySnapshot(query(path, filters)),
  });
  const querySnapshot = (target: Query) => {
    const docs = [...documents.keys()]
      .filter((path) => target.group
        ? path.split('/').at(-2) === target.path
        : path.startsWith(target.path + '/') &&
          path.split('/').length === target.path.split('/').length + 1)
      .map(ref)
      .filter((candidate) => target.filters.every(([field, value]) =>
        snapshot(candidate).get(field) === value))
      .filter((candidate) => (target.rangeFilters ?? []).every(([field, operator, value]) => {
        const actual = snapshot(candidate).get(field);
        if (operator === '<=') {
          return typeof actual === 'object' && actual !== null && 'toMillis' in actual &&
            typeof (actual as { toMillis?: unknown }).toMillis === 'function'
            ? (actual as { toMillis: () => number }).toMillis() <= (value as { toMillis: () => number }).toMillis()
            : false;
        }
        return false;
      }))
      .map(snapshot);
    return { docs, size: docs.length, empty: docs.length === 0 };
  };
  const get = vi.fn(async (target: Ref | Query) =>
    'query' in target ? querySnapshot(target) : snapshot(target));
  const update = vi.fn((target: Ref, fields: StoredDocument) => {
    refuseUndefined(fields, '');
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const set = vi.fn((target: Ref, fields: StoredDocument) => {
    refuseUndefined(fields, '');
    documents.set(target.path, { ...fields });
  });
  const remove = vi.fn((target: Ref) => { documents.delete(target.path); });
  const collection = (path: string) => ({
    query: true as const,
    path,
    filters: [] as ReadonlyArray<readonly [string, unknown]>,
    doc: (id?: string) => ref(path + '/' + (id ?? 'generated')),
    where: (field: string, operator: string, value: unknown) =>
      query(path).where(field, operator, value),
    orderBy: () => query(path),
    get: () => query(path).get(),
  });
  const collectionGroup = (path: string) => ({
    where: (field: string, operator: string, value: unknown) => {
      if (operator !== '==') throw new Error('Unsupported query operator: ' + operator);
      const filters: ReadonlyArray<readonly [string, unknown]> = [[field, value]];
      const grouped: Query = {
        query: true, path, filters, group: true, rangeFilters: [],
        where: (nextField, nextOperator, nextValue) => {
          if (nextOperator === '==') {
            return { ...grouped, filters: [...filters, [nextField, nextValue]] };
          }
          if (nextOperator === '<=') {
            return {
              ...grouped,
              rangeFilters: [...(grouped.rangeFilters ?? []), [nextField, nextOperator, nextValue]],
            };
          }
          throw new Error('Unsupported query operator: ' + nextOperator);
        },
        orderBy: () => grouped,
        get: async () => querySnapshot(grouped),
      };
      return grouped;
    },
  });

  return {
    documents,
    state,
    authRevoked: false,
    directUpdate,
    get,
    update,
    set,
    remove,
    db: {
      doc: ref,
      collection,
      collectionGroup,
      runTransaction: (callback: (tx: unknown) => unknown) =>
        callback({ get, update, set, create: set, delete: remove }),
    },
  };
});

vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => { if (mock.authRevoked) throw new Error('revoked'); return { uid: 'u1' }; } }) }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: {
    serverTimestamp: () => {
      const milliseconds = Date.now();
      return { toMillis: () => milliseconds };
    },
  },
  Timestamp: class MockTimestamp {
    constructor(private readonly milliseconds = Date.now()) {}
    static fromMillis(value: number) { return new MockTimestamp(value); }
    static fromDate(value: Date) { return new MockTimestamp(value.getTime()); }
    toMillis() { return this.milliseconds; }
    toDate() { return new Date(this.milliseconds); }
  },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) {
      super(message);
    }
  },
  onCall: (optionsOrHandler: unknown, handler?: (request: unknown) => unknown) => ({ run: typeof optionsOrHandler === 'function' ? optionsOrHandler : handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import {
  castingCompanionCommand,
  claimGmInstance,
  setGmShipConsoleWriteGrant,
  elevateToGm,
  loginGmAccess,
  logoutGmAccess,
  kickPlayer,
  kickGmInstance,
  listGmInstances,
  releaseGmInstance,
  setGmControlsLocked,
  setFacilitatorResponsibility,
  setFleetRedAlert,
  unlockPressAirspace,
  refreshPresence,
  expireStalePlayers,
} from './index';
import { GM_ACCESS_TIMEOUT_MS } from './gmAccess';
import { PRESENCE_LEASE_MS } from './sessionLifecycle';
import { callableRateLimitDocumentId } from './callableRateLimit';

function put(path: string, fields: StoredDocument) {
  mock.documents.set(path, { ...fields });
}

function read(path: string) {
  return mock.documents.get(path);
}

function session(fields: StoredDocument = {}) {
  put('sessions/s1', { ownerUid: 'u1', gmControlsLocked: false, ...fields });
}

function player(uid: string, fields: StoredDocument = {}) {
  put('sessions/s1/players/' + uid, {
    uid,
    sessionId: 's1',
    displayName: uid,
    role: 'player',
    connected: true,
    seatId: null,
    ...fields,
  });
}

function instance(id: string, uid: string, fields: StoredDocument = {}) {
  const { shipConsoleWriteGrant, ...publicFields } = fields;
  put('sessions/s1/gmInstances/' + id, {
    uid,
    sessionId: 's1',
    name: id,
    deviceLabel: 'Test browser',
    connected: true,
    claimedAt: DEFAULT_GM_LEASE,
    lastSeenAt: new Date().toISOString(),
    ...publicFields,
  });
  if (shipConsoleWriteGrant && typeof shipConsoleWriteGrant === 'object') {
    const grant = shipConsoleWriteGrant as Record<string, unknown>;
    put(`sessions/s1/gmInstances/${id}/private/shipConsoleWriteGrant`, {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: id, uid,
      shipId: grant.shipId, grantedAt: grant.grantedAt,
    });
  }
}

async function login() {
  await loginGmAccess.run(request({ password: 'bananasplit' }));
}

function request<T extends Record<string, unknown>>(data: T, uid = 'u1') {
  return callableRequest(data, uid);
}

beforeEach(() => {
  mock.authRevoked = false;
  mock.state.firestoreSnapshotShape = false;
  mock.documents.clear();
  mock.directUpdate.mockClear();
  mock.get.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  mock.remove.mockClear();
});

describe('elevateToGm', () => {
  it('checks authority and promotes the target in one transaction', async () => {
    session();
    player('u1');
    player('u2');

    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2' })))
      .resolves.toEqual({ targetUid: 'u2', role: 'gm' });

    expect(mock.directUpdate).not.toHaveBeenCalled();
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/players/u2' }),
      { role: 'gm' },
    );
    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'gm' });
  });

  it.each([
    ['a core seat pointer', { seatId: 'admiral' }, {}],
    ['a core assigned role', { assignedRoleId: 'admiral' }, {}],
    ['an active Press role', { activeConsoleRoleId: 'press-officer' }, { pressHolderUid: 'u2' }],
    ['claimed Press authority', { activeConsoleRoleId: null }, { pressHolderUid: 'u2' }],
  ] as const)('rejects elevation of a target with %s without writing', async (_label, fields, sessionFields) => {
    session(sessionFields);
    player('u1');
    player('u2', fields);
    mock.directUpdate.mockClear();
    mock.update.mockClear();
    mock.set.mockClear();
    mock.remove.mockClear();

    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });

    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'player', ...fields });
    expect(read('sessions/s1')).toMatchObject(sessionFields);
    expect(mock.directUpdate).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
  });

  it('allows an active GM but rejects inactive callers, inactive targets, and ordinary players', async () => {
    session({ ownerUid: 'owner' });
    player('u1', { role: 'gm' });
    player('u2');
    instance('bridge', 'u1');

    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2', instanceId: 'bridge' })))
      .resolves.toMatchObject({ role: 'gm' });

    player('u1', { role: 'player' });
    player('u2');
    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2' })))
      .rejects.toMatchObject({ code: 'permission-denied' });

    player('u1', { role: 'gm', connected: false });
    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2' })))
      .rejects.toMatchObject({ code: 'permission-denied' });

    player('u1', { role: 'gm' });
    player('u2', { connected: false });
    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2', instanceId: 'bridge' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('does not let a stale GM role elevate another player without a live instance', async () => {
    session({ ownerUid: 'owner' });
    player('u1', { role: 'gm' });
    player('u2');

    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'player' });
  });

  it('binds GM elevation to the exact live browser instance', async () => {
    session({ ownerUid: 'owner' });
    player('u1', { role: 'gm' });
    player('u2');
    instance('bridge', 'u1');
    put('sessions/s1/gmInstances/stale', {
      uid: 'u1', sessionId: 's1', name: 'Stale', deviceLabel: 'Old browser',
      connected: false, claimedAt: 'old-server-time',
    });

    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2', instanceId: 'stale' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(elevateToGm.run(request({ sessionId: 's1', targetUid: 'u2', instanceId: 'bridge' })))
      .resolves.toMatchObject({ targetUid: 'u2', role: 'gm' });
  });
});

describe('GM instance ownership', () => {
  it('clears a stale private grant when the instance name is reclaimed', async () => {
    session({ activeVesselIds: ['aegis', 'dione'] });
    player('u1', { role: 'gm' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', name: 'Old bridge', deviceLabel: 'Old browser',
      connected: false, claimedAt: 'old-server-time', lastSeenAt: 'old-server-time',
    });
    put('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'u1',
      shipId: 'dione', grantedAt: 'old-server-time',
    });
    await login();

    await expect(claimGmInstance.run(request({
      sessionId: 's1', instanceId: 'bridge', name: 'New bridge', deviceLabel: 'New browser',
    }))).resolves.toMatchObject({ instance: { id: 'bridge', uid: 'u1' } });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ connected: true });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
  });

  it('rejects a lease-less mutation after reclaim without changing the new lease grant', async () => {
    const oldLease = '2026-01-01T00:00:00.000Z';
    session({ activeVesselIds: ['aegis', 'dione'] });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1', {
      connected: false,
      claimedAt: oldLease,
      shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: oldLease },
    });
    await login();

    await expect(claimGmInstance.run(request({
      sessionId: 's1', instanceId: 'bridge', name: 'Reclaimed bridge', deviceLabel: 'New browser',
    }))).resolves.toMatchObject({ instance: { id: 'bridge', uid: 'u1' } });
    const claimedAt = read('sessions/s1/gmInstances/bridge')!.claimedAt as { toMillis: () => number };
    const currentLease = new Date(claimedAt.toMillis()).toISOString();
    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'dione', enabled: true, claimedAt: currentLease,
    }))).resolves.toEqual({ enabled: true, shipId: 'dione' });

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'dione', enabled: false,
    }))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toMatchObject({
      shipId: 'dione',
    });
  });

  it('binds ship-console write access to the live browser instance and target ship', async () => {
    session({ activeVesselIds: ['aegis', 'dione'] });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: true, claimedAt: DEFAULT_GM_LEASE,
    }))).resolves.toEqual({ enabled: true, shipId: 'aegis' });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toMatchObject({
      shipId: 'aegis',
    });

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'dione', enabled: false, claimedAt: DEFAULT_GM_LEASE,
    }))).resolves.toEqual({ enabled: false });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toMatchObject({
      shipId: 'aegis',
    });

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: false, claimedAt: DEFAULT_GM_LEASE,
    }))).resolves.toEqual({ enabled: false });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
  });

  it('rejects delayed cleanup from an older browser lease', async () => {
    const oldLease = '2026-01-01T00:00:00.000Z';
    const currentLease = '2026-01-01T00:01:00.000Z';
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1', { claimedAt: oldLease });

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: true, claimedAt: oldLease,
    }))).resolves.toEqual({ enabled: true, shipId: 'aegis' });

    put('sessions/s1/gmInstances/bridge', {
      ...read('sessions/s1/gmInstances/bridge'),
      claimedAt: currentLease,
    });
    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: false, claimedAt: oldLease,
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toMatchObject({
      shipId: 'aegis',
    });
  });

  it.each([
    ['foreign instance', { uid: 'u2' }, 'u1'],
    ['expired instance', { connected: false }, 'u1'],
  ] as const)('rejects a %s before changing the grant', async (_label, fields, uid) => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    put('sessions/s1/gmInstances/bridge', { ...read('sessions/s1/gmInstances/bridge'), ...fields });

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: true, claimedAt: DEFAULT_GM_LEASE,
    }, uid))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
  });

  it('rejects a grant for an inactive ship without a write', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'dione', enabled: true, claimedAt: DEFAULT_GM_LEASE,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
  });

  it('keeps sibling browser grants isolated by instance and ship', async () => {
    session({ activeVesselIds: ['aegis', 'dione'] });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u1');

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: true, claimedAt: DEFAULT_GM_LEASE,
    }))).resolves.toEqual({ enabled: true, shipId: 'aegis' });
    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'tablet', shipId: 'dione', enabled: true, claimedAt: DEFAULT_GM_LEASE,
    }))).resolves.toEqual({ enabled: true, shipId: 'dione' });

    await expect(setGmShipConsoleWriteGrant.run(request({
      sessionId: 's1', instanceId: 'tablet', shipId: 'dione', enabled: false, claimedAt: DEFAULT_GM_LEASE,
    }))).resolves.toEqual({ enabled: false });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toMatchObject({
      shipId: 'aegis',
    });
    expect(read('sessions/s1/gmInstances/tablet/private/shipConsoleWriteGrant')).toBeUndefined();
  });

  it('projects each GM browser grant only to its owning browser', async () => {
    session({ activeVesselIds: ['aegis', 'dione'] });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u2');
    put('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'u1',
      shipId: 'aegis', grantedAt: new Date().toISOString(),
    });
    put('sessions/s1/gmInstances/tablet/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'tablet', uid: 'u2',
      shipId: 'dione', grantedAt: new Date().toISOString(),
    });

    const forBridge = await listGmInstances.run(request({ sessionId: 's1' }, 'u1'));
    expect(forBridge.instances).toEqual([
      expect.objectContaining({ id: 'bridge', shipConsoleWriteGrant: expect.objectContaining({ shipId: 'aegis' }) }),
      expect.objectContaining({ id: 'tablet' }),
    ]);
    expect(forBridge.instances[1]).not.toHaveProperty('shipConsoleWriteGrant');
    const forTablet = await listGmInstances.run(request({ sessionId: 's1' }, 'u2'));
    expect(forTablet.instances).toEqual([
      expect.objectContaining({ id: 'bridge' }),
      expect.objectContaining({ id: 'tablet', shipConsoleWriteGrant: expect.objectContaining({ shipId: 'dione' }) }),
    ]);
    expect(forTablet.instances[0]).not.toHaveProperty('shipConsoleWriteGrant');
  });

  it('budgets overlapping roster cadence and isolates two GMs behind one network by authenticated UID', async () => {
    session();
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    const requestForGm = (uid: string) => callableRequest(
      { sessionId: 's1', uid: uid === 'u1' ? 'u2' : 'u1', skipRateLimit: true },
      uid,
      { ip: '198.51.100.25' },
    );
    const markerPathFor = (uid: string) => `sessions/s1/serverState/callableRateLimit-${callableRateLimitDocumentId({
      callableName: 'listGmInstances', sessionId: 's1', uid,
    })}`;
    const cadenceCalls = 28;

    for (let index = 0; index < cadenceCalls; index += 1) {
      await expect(listGmInstances.run(requestForGm('u1'))).resolves.toEqual({ instances: [] });
    }
    expect(read(markerPathFor('u1'))).toMatchObject({
      type: 'callable-rate-limit', callableName: 'listGmInstances', requestCount: cadenceCalls,
    });

    for (let index = 0; index < 60; index += 1) {
      await expect(listGmInstances.run(requestForGm('u2'))).resolves.toEqual({ instances: [] });
    }
    await expect(listGmInstances.run(requestForGm('u2'))).rejects.toMatchObject({ code: 'resource-exhausted' });

    expect(read(markerPathFor('u2'))).toMatchObject({
      type: 'callable-rate-limit', callableName: 'listGmInstances', requestCount: 60,
    });
    expect(read(markerPathFor('u1'))).toMatchObject({ requestCount: cadenceCalls });
  });

  it('returns a safe stale receipt when facilitator revision changed before saving', async () => {
    session({ phase: 'lobby', currentTurn: 0, setupRevision: 5, configurationLocked: false });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-stale-receipt', expectedSetupRevision: 4, mode: 'share',
    }))).resolves.toEqual({
      status: 'stale', requestId: 'responsibility-stale-receipt', entity: 'facilitator',
      expectedRevision: 4, currentRevision: 5,
    });
    expect(read('sessions/s1/gmResponsibilityRequests/responsibility-stale-receipt'))
      .toMatchObject({ reply: expect.objectContaining({ status: 'stale' }) });
    expect(read('sessions/s1/gmInstances/bridge')).not.toHaveProperty('responsibilities');
    expect(read('sessions/s1')).toMatchObject({ setupRevision: 5 });

    session({ phase: 'lobby', currentTurn: 0, setupRevision: 4, configurationLocked: false });
    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-stale-receipt', expectedSetupRevision: 4, mode: 'share',
    }))).resolves.toEqual({
      status: 'stale', requestId: 'responsibility-stale-receipt', entity: 'facilitator',
      expectedRevision: 4, currentRevision: 5,
    });
  });

  it('does not replay a responsibility receipt for an inactive or foreign facilitator', async () => {
    session({ phase: 'lobby', currentTurn: 0, setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    const command = {
      sessionId: 's1', instanceId: 'bridge', responsibility: 'main' as const,
      requestId: 'responsibility-replay-authority', expectedSetupRevision: 0, mode: 'share' as const,
    };
    await setFacilitatorResponsibility.run(request(command));

    player('u1', { role: 'gm', connected: false });
    await expect(setFacilitatorResponsibility.run(request(command))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(setFacilitatorResponsibility.run(request(command, 'u2'))).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });

  it('lets one active GM instance carry both printed responsibilities', async () => {
    session({ phase: 'lobby', currentTurn: 0, setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-1', expectedSetupRevision: 0, mode: 'share',
    }))).resolves.toMatchObject({
      status: 'committed', setupRevision: 1,
      responsibilities: ['main', 'assistant'],
      coverage: { main: ['bridge'], assistant: ['bridge'] },
    });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({
      responsibilities: ['main', 'assistant'],
    });
    expect(read('sessions/s1/events/gm-responsibility-responsibility-1')).not.toHaveProperty('fingerprint');
    expect(read('sessions/s1/events/gm-responsibility-responsibility-1')).not.toHaveProperty('reply');

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-1', expectedSetupRevision: 0, mode: 'share',
    }))).resolves.toMatchObject({ status: 'replayed', setupRevision: 1 });

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'assistant',
      requestId: 'responsibility-1', expectedSetupRevision: 0, mode: 'share',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-1', expectedSetupRevision: 1, mode: 'share',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('projects a legacy singular responsibility to both labels for the sole active GM', async () => {
    session({ phase: 'lobby', setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    put('sessions/s1/gmInstances/bridge', {
      ...read('sessions/s1/gmInstances/bridge'), responsibility: 'main',
    });

    await expect(listGmInstances.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
      instances: [expect.objectContaining({
        id: 'bridge', responsibilities: ['main', 'assistant'], responsibility: 'main',
      })],
    });
  });

  it('returns only live GM claims and never exposes stale handoff targets', async () => {
    session();
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm', connected: false });
    instance('bridge', 'u1');
    put('sessions/s1/gmInstances/bridge', {
      ...read('sessions/s1/gmInstances/bridge'), responsibility: 'main',
    });
    put('sessions/s1/gmInstances/stale', {
      uid: 'u2', sessionId: 's1', name: 'Old tablet', deviceLabel: 'Test browser',
      connected: false, responsibilities: ['main', 'assistant'], claimedAt: 'old-server-time',
    });

    await expect(listGmInstances.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
      instances: [expect.objectContaining({ id: 'bridge', responsibilities: ['main', 'assistant'] })],
    });
  });

  it('applies share and handoff to the requested target instance and binds target in replay', async () => {
    session({ phase: 'lobby', setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u2');
    put('sessions/s1/gmInstances/bridge', {
      ...read('sessions/s1/gmInstances/bridge'), responsibilities: ['main', 'assistant'], responsibility: 'main',
    });
    put('sessions/s1/gmInstances/tablet', {
      ...read('sessions/s1/gmInstances/tablet'), responsibilities: [],
    });

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', responsibility: 'main',
      requestId: 'responsibility-share-target', expectedSetupRevision: 0, mode: 'share',
    }))).resolves.toMatchObject({
      status: 'committed', setupRevision: 1,
      coverage: { main: ['bridge', 'tablet'], assistant: ['bridge'] },
    });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ responsibilities: ['main'] });

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', responsibility: 'assistant',
      requestId: 'responsibility-handoff-target', expectedSetupRevision: 1, mode: 'handoff',
    }))).resolves.toMatchObject({
      status: 'committed', setupRevision: 2,
      coverage: { main: ['bridge', 'tablet'], assistant: ['tablet'] },
    });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ responsibilities: ['main'] });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ responsibilities: ['main', 'assistant'] });

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-share-target', expectedSetupRevision: 0, mode: 'share',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  // #672: with the Admin SDK's snapshots, the reply's coverage was built from spread copies of the instance
  // snapshots, which keep no `id`, so the receipt write refused `undefined` and every committed call failed
  // in production. A GM shares a lane, the call commits, and the reply and both stored receipts name the
  // real facilitator instances. A player who is not a GM is still refused without any write.
  it('commits a shared responsibility whose reply and stored receipts name the real instances (Admin SDK-shaped snapshots)', async () => {
    session({ phase: 'lobby', setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    player('u3');
    instance('bridge', 'u1', { responsibilities: ['main', 'assistant'], responsibility: 'main' });
    instance('tablet', 'u2', { responsibilities: [] });
    mock.state.firestoreSnapshotShape = true;
    const command = {
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', responsibility: 'main' as const,
      requestId: 'responsibility-admin-shape', expectedSetupRevision: 0, mode: 'share' as const,
    };
    const coverage = { main: ['bridge', 'tablet'], assistant: ['bridge'] };

    await expect(setFacilitatorResponsibility.run(request(command, 'u3'))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(read('sessions/s1')).toMatchObject({ setupRevision: 0 });
    expect(read('sessions/s1/commandReceipts/responsibility-admin-shape')).toBeUndefined();

    await expect(setFacilitatorResponsibility.run(request(command))).resolves.toEqual({
      status: 'committed', requestId: 'responsibility-admin-shape', setupRevision: 1,
      responsibilities: ['main', 'assistant'], coverage,
    });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ responsibilities: ['main'] });
    expect(read('sessions/s1/commandReceipts/responsibility-admin-shape'))
      .toMatchObject({ result: expect.objectContaining({ coverage }) });
    expect(read('sessions/s1/gmResponsibilityRequests/responsibility-admin-shape'))
      .toMatchObject({ reply: expect.objectContaining({ coverage }) });

    await expect(setFacilitatorResponsibility.run(request(command))).resolves.toMatchObject({
      status: 'replayed', setupRevision: 1, coverage,
    });
  });

  // #672 review S2, base-versus-fixed characterization: the casting window is this callable's only phase
  // gate (the terminal freeze exempts it for that reason). Once setup is locked or play has begun, a GM's
  // lane change is refused and nothing is written: no lane, no revision, no receipt.
  it.each([
    ['configuration is locked', { phase: 'lobby', configurationLocked: true }],
    ['play has begun', { phase: 'active', configurationLocked: false }],
  ])('refuses a responsibility change outside the casting window when %s, without writing', async (_label, fields) => {
    session({ setupRevision: 0, ...fields });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1', { responsibilities: ['main', 'assistant'], responsibility: 'main' });
    instance('tablet', 'u2', { responsibilities: [] });
    mock.update.mockClear();
    mock.set.mockClear();

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', responsibility: 'main',
      requestId: 'responsibility-outside-casting', expectedSetupRevision: 0, mode: 'share',
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: 'Casting is locked after setup begins.' });

    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ responsibilities: [] });
    expect(read('sessions/s1')).toMatchObject({ setupRevision: 0 });
    expect(read('sessions/s1/commandReceipts/responsibility-outside-casting')).toBeUndefined();
    expect(read('sessions/s1/gmResponsibilityRequests/responsibility-outside-casting')).toBeUndefined();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  // #672 review S1: a facilitator lane another live GM holds changes hands only through that holder. A GM who
  // does not hold it cannot share it or hand it to anyone, itself included, and nothing is written.
  it.each(['share', 'handoff'] as const)('refuses a %s of a lane another live GM holds by a GM who does not hold it, without writing', async (mode) => {
    session({ phase: 'lobby', setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1', { responsibilities: ['main', 'assistant'], responsibility: 'main' });
    instance('tablet', 'u2', { responsibilities: [] });
    mock.state.firestoreSnapshotShape = true;
    mock.update.mockClear();
    mock.set.mockClear();

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'tablet', targetInstanceId: 'tablet', responsibility: 'main',
      requestId: `responsibility-takeover-${mode}`, expectedSetupRevision: 0, mode,
    }, 'u2'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the facilitator holding this lane can share or hand it off.',
    });

    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ responsibilities: ['main', 'assistant'] });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ responsibilities: [] });
    expect(read('sessions/s1')).toMatchObject({ setupRevision: 0 });
    expect(read(`sessions/s1/commandReceipts/responsibility-takeover-${mode}`)).toBeUndefined();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  // #672 lane review S1, base-versus-fixed characterization (kills mutant H6, "caller or target holds"): a
  // non-holder is refused whoever it names as the target, the holder, a third GM, or one of two co-holders.
  it.each([
    ['shares a held lane with its holder', 'share', 'bridge', ['main'], []],
    ['hands a held lane to a third GM', 'handoff', 'wing', ['main'], []],
    ['hands a co-held lane to one co-holder', 'handoff', 'bridge', ['main'], ['main']],
  ] as const)('refuses a GM who does not hold the lane and %s, without writing', async (_label, mode, targetInstanceId, bridgeLanes, tabletLanes) => {
    session({ phase: 'lobby', setupRevision: 2, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    player('u3', { role: 'gm' });
    instance('bridge', 'u1', { responsibilities: [...bridgeLanes, 'assistant'] });
    instance('tablet', 'u2', { responsibilities: [...tabletLanes] });
    instance('wing', 'u3', { responsibilities: [] });
    mock.state.firestoreSnapshotShape = true;
    mock.update.mockClear();
    mock.set.mockClear();

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'wing', targetInstanceId, responsibility: 'main',
      requestId: 'responsibility-non-holder-target', expectedSetupRevision: 2, mode,
    }, 'u3'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the facilitator holding this lane can share or hand it off.',
    });

    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ responsibilities: [...bridgeLanes, 'assistant'] });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ responsibilities: [...tabletLanes] });
    expect(read('sessions/s1/gmInstances/wing')).toMatchObject({ responsibilities: [] });
    expect(read('sessions/s1')).toMatchObject({ setupRevision: 2 });
    expect(read('sessions/s1/commandReceipts/responsibility-non-holder-target')).toBeUndefined();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  // #672 lane review S2, base-versus-fixed characterization (kills mutant H8, "held by the connected flag"): a
  // holder whose lease lapsed is not live even while its records still say connected, as when a tablet sleeps
  // before the sweep runs, so another GM may pick its lane up, matching the console's live list.
  it('lets a GM pick up a lane whose holder\'s lease lapsed while still marked connected', async () => {
    session({ phase: 'lobby', setupRevision: 5, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    player('u3', { role: 'gm' });
    const lapsed = new Date(Date.now() - PRESENCE_LEASE_MS - 5_000).toISOString();
    instance('bridge', 'u1', { responsibilities: ['assistant'] });
    instance('tablet', 'u2', { connected: true, lastSeenAt: lapsed, responsibilities: ['main'] });
    instance('wing', 'u3', { responsibilities: [] });
    mock.state.firestoreSnapshotShape = true;

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'wing', targetInstanceId: 'wing', responsibility: 'main',
      requestId: 'responsibility-lapsed-pickup', expectedSetupRevision: 5, mode: 'share',
    }, 'u3'))).resolves.toMatchObject({
      status: 'committed', setupRevision: 6, coverage: { main: ['wing'], assistant: ['bridge'] },
    });
    expect(read('sessions/s1/gmInstances/wing')).toMatchObject({ responsibilities: ['main'] });
  });

  // #672 review S1 and S3: a lane whose holder has left has no live holder, so any live GM may pick it up.
  // Bridge handed main to Tablet, then Tablet's lease lapsed: Bridge takes main back by sharing it to itself.
  it('lets a GM pick up a lane whose holder is no longer live', async () => {
    session({ phase: 'lobby', setupRevision: 3, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm', connected: false });
    player('u3', { role: 'gm' });
    instance('bridge', 'u1', { responsibilities: ['assistant'], responsibility: 'assistant' });
    instance('tablet', 'u2', { connected: false, responsibilities: ['main'], responsibility: 'main' });
    instance('wing', 'u3', { responsibilities: [] });
    mock.state.firestoreSnapshotShape = true;

    const reply = await setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'bridge', responsibility: 'main',
      requestId: 'responsibility-orphan-pickup', expectedSetupRevision: 3, mode: 'share',
    })) as { status: string; setupRevision: number; responsibilities: string[]; coverage: unknown };
    expect(reply).toMatchObject({ status: 'committed', setupRevision: 4,
      coverage: { main: ['bridge'], assistant: ['bridge'] } });
    expect([...reply.responsibilities].sort()).toEqual(['assistant', 'main']);
    expect([...read('sessions/s1/gmInstances/bridge')!.responsibilities as string[]].sort()).toEqual(['assistant', 'main']);
  });

  it('does not assign an optional lane to a stale GM instance', async () => {
    session({ phase: 'lobby', setupRevision: 0, configurationLocked: false });
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1');
    put('sessions/s1/gmInstances/tablet', {
      uid: 'u2', sessionId: 's1', name: 'Tablet', deviceLabel: 'Test browser',
      connected: false, responsibilities: [], claimedAt: 'old-server-time',
    });
    mock.update.mockClear();
    mock.set.mockClear();

    await expect(setFacilitatorResponsibility.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', responsibility: 'main',
      requestId: 'responsibility-stale-target', expectedSetupRevision: 0, mode: 'share',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });

    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({
      uid: 'u1', connected: true,
      lastSeenAt: expect.anything(),
    });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({
      connected: false, responsibilities: [],
    });
    expect(read('sessions/s1')).toMatchObject({ setupRevision: 0 });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('logs in and out of persistent GM access', async () => {
    await expect(loginGmAccess.run(request({ password: 'bananasplit' })))
      .resolves.toEqual({ authenticated: true });
    expect(read('gmAccess/u1')).toMatchObject({ uid: 'u1' });

    await expect(logoutGmAccess.run(request({}))).resolves.toEqual({ authenticated: false });
    expect(read('gmAccess/u1')).toBeUndefined();
  });

  it('logging out releases this browser GM instance', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1', {
      shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: new Date().toISOString() },
    });
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('gmAccess/u1')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
  });

  it('rejects a wrong login password without creating access state', async () => {
    await expect(loginGmAccess.run(request({ password: 'not-the-password' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('gmAccess/u1')).toBeUndefined();
  });

  it('claims a named browser atomically and raises only its owner to GM', async () => {
    session();
    player('u1');
    await login();

    const claim = {
      sessionId: 's1',
      instanceId: 'bridge',
      name: 'Bridge laptop',
      deviceLabel: 'Test browser',
    };
    await expect(claimGmInstance.run(request(claim))).resolves.toMatchObject({
      instance: { id: 'bridge', uid: 'u1' },
    });
    const claimedAt = read('sessions/s1/gmInstances/bridge')?.claimedAt;
    await expect(claimGmInstance.run(request(claim))).resolves.toMatchObject({
      instance: { id: 'bridge', uid: 'u1' },
    });

    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({
      uid: 'u1', connected: true,
      lastSeenAt: expect.anything(),
      claimedAt,
      responsibilities: ['main', 'assistant'],
      responsibility: 'main',
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
  });

  it('allows an authorized additional GM despite a legacy registration lock and replays safely', async () => {
    session({ gmControlsLocked: true });
    player('u1');
    player('u2', { role: 'gm' });
    instance('primary', 'u2');
    await login();

    const claim = {
      sessionId: 's1', instanceId: 'bridge', name: 'Second bridge', deviceLabel: 'Test browser',
    };
    await expect(claimGmInstance.run(request(claim))).resolves.toMatchObject({
      instance: { id: 'bridge', uid: 'u1' },
    });
    const claimedAt = read('sessions/s1/gmInstances/bridge')?.claimedAt;
    await expect(claimGmInstance.run(request(claim))).resolves.toMatchObject({
      instance: { id: 'bridge', uid: 'u1' },
    });

    expect(read('sessions/s1/gmInstances/primary')).toMatchObject({ uid: 'u2' });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({
      uid: 'u1', connected: true, claimedAt,
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
  });

  it('lets a new GM recover a locked table when only a stale instance remains', async () => {
    session({ gmControlsLocked: true });
    player('u1');
    player('u2', { role: 'gm', connected: false });
    put('sessions/s1/gmInstances/stale', {
      uid: 'u2',
      sessionId: 's1',
      name: 'Old tablet',
      deviceLabel: 'Test browser',
      connected: false,
      responsibilities: ['main', 'assistant'],
      claimedAt: 'old-server-time',
    });
    await login();

    await expect(claimGmInstance.run(request({
      sessionId: 's1',
      instanceId: 'bridge',
      name: 'Bridge laptop',
      deviceLabel: 'Test browser',
    }))).resolves.toMatchObject({
      instance: { id: 'bridge', uid: 'u1', responsibilities: ['main', 'assistant'] },
    });

    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({
      uid: 'u1', responsibilities: ['main', 'assistant'],
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
    expect(read('sessions/s1/gmInstances/stale')).toBeDefined();
  });

  it('adds a post-start GM to the existing Wolf assignment audience without replacing its secret', async () => {
    session({ phase: 'active', currentTurn: 1 });
    player('u1');
    put('sessions/s1/secrets/wolf-assignment', {
      visibleToUids: ['u2'],
      payload: { type: 'wolf-assignment', roleIds: ['admiral'] },
      createdAt: 'start-time',
    });
    await login();

    await expect(claimGmInstance.run(request({
      sessionId: 's1', instanceId: 'bridge', name: 'Bridge laptop', deviceLabel: 'Test browser',
    }))).resolves.toMatchObject({ instance: { id: 'bridge', uid: 'u1' } });

    expect(read('sessions/s1/secrets/wolf-assignment')).toEqual({
      visibleToUids: ['u2', 'u1'],
      payload: { type: 'wolf-assignment', roleIds: ['admiral'] },
      createdAt: 'start-time',
    });
  });

  it.each([
    ['a core seat pointer', { seatId: 'admiral' }],
    ['a core assigned role', { assignedRoleId: 'admiral' }],
  ] as const)('rejects GM promotion with %s without mutating authority', async (_label, fields) => {
    session();
    player('u1', fields);
    await login();
    mock.directUpdate.mockClear();
    mock.update.mockClear();
    mock.set.mockClear();
    mock.remove.mockClear();

    await expect(claimGmInstance.run(request({
      sessionId: 's1', instanceId: 'bridge', name: 'Bridge laptop', deviceLabel: 'Test browser',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player', ...fields });
    expect(mock.directUpdate).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
  });

  it('rejects a duplicate browser identifier owned by somebody else', async () => {
    session();
    player('u1');
    instance('bridge', 'u2');
    await login();

    await expect(claimGmInstance.run(request({
      sessionId: 's1',
      instanceId: 'bridge',
      name: 'Bridge laptop',
      deviceLabel: 'Test browser',
    }))).rejects.toMatchObject({ code: 'already-exists' });

    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ uid: 'u2' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
  });

  it('rejects a GM claim when this browser has not logged in', async () => {
    session();
    player('u1');
    put('sessions/s1/secrets/wolf-assignment', {
      visibleToUids: ['u2'],
      payload: { type: 'wolf-assignment', roleIds: ['admiral'] },
    });

    await expect(claimGmInstance.run(request({
      sessionId: 's1',
      instanceId: 'bridge',
      name: 'Bridge laptop',
      deviceLabel: 'Test browser',
    }))).rejects.toMatchObject({ code: 'permission-denied' });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read('sessions/s1/secrets/wolf-assignment')).toMatchObject({ visibleToUids: ['u2'] });
  });

  it('rejects a GM claim after the remembered access window expires', async () => {
    session();
    player('u1');
    await login();
    put('gmAccess/u1', {
      uid: 'u1',
      authenticatedAt: { toMillis: () => Date.now() - GM_ACCESS_TIMEOUT_MS - 1 },
    });

    await expect(claimGmInstance.run(request({
      sessionId: 's1',
      instanceId: 'bridge',
      name: 'Bridge laptop',
      deviceLabel: 'Test browser',
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
  });

  it('demotes only when a release removes the target final browser instance', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1', {
      shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: new Date().toISOString() },
    });

    await releaseGmInstance.run(request({
      sessionId: 's1',
      instanceId: 'bridge',
      targetInstanceId: 'bridge',
    }));

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });

    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u1');
    await releaseGmInstance.run(request({
      sessionId: 's1',
      instanceId: 'bridge',
      targetInstanceId: 'bridge',
    }));

    expect(read('sessions/s1/gmInstances/tablet')).toBeDefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
  });

  it('binds a GM release to a private receipt for reconnect reconciliation', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');

    await expect(releaseGmInstance.run(request({
      sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'bridge', requestId: 'release-replay-1',
    }))).resolves.toEqual({ targetInstanceId: 'bridge' });

    expect(read('sessions/s1/commandReceipts/release-replay-1')).toMatchObject({
      fingerprint: expect.objectContaining({ action: 'release-gm-instance', actorUid: 'u1' }),
      result: { targetInstanceId: 'bridge' },
    });
  });

  it('replays a committed self-release after a lost ACK without removing a replacement instance', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    const data = { sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'bridge', requestId: 'release-lost-ack' };
    await releaseGmInstance.run(request(data));
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    await expect(releaseGmInstance.run(request(data))).resolves.toEqual({ targetInstanceId: 'bridge' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u2');
    await expect(releaseGmInstance.run(request(data))).resolves.toEqual({ targetInstanceId: 'bridge' });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ uid: 'u2' });
    await expect(releaseGmInstance.run(request(data, 'u2'))).rejects.toBeDefined();
    await expect(releaseGmInstance.run(request({ ...data, instanceId: 'other', targetInstanceId: 'other' }))).rejects.toBeDefined();
    await expect(kickGmInstance.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ uid: 'u2' });
  });

  it.each(['disconnected', 'kicked', 'missing'])('denies self-release receipt replay to a %s member', async (state) => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    const data = { sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'bridge', requestId: 'release-stale-member' };
    await releaseGmInstance.run(request(data));
    if (state === 'missing') mock.documents.delete('sessions/s1/players/u1');
    else player('u1', state === 'disconnected' ? { connected: false } : { kickedAt: 'server-time' });
    await expect(releaseGmInstance.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('kicks a player browser, frees its seat, and blocks its return to this session', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { seatId: 'seat-1', fleetGroupId: 'fleet-1' });
    put('sessions/s1/players/observer', {
      uid: 'observer', sessionId: 's1', role: 'player', connected: false, fleetGroupId: 'fleet-1',
    });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2', 'observer'],
    });
    put('sessions/s1/seats/seat-1', {
      status: 'claimed', holderUid: 'u2', claimedAt: 'server-time',
    });
    put('activeMemberships/u2', { sessionId: 's1' });
    instance('bridge', 'u1');

    await expect(kickPlayer.run(request({
      sessionId: 's1', instanceId: 'bridge', targetUid: 'u2',
    }))).resolves.toEqual({ targetUid: 'u2' });

    expect(read('sessions/s1/players/u2')).toMatchObject({
      connected: false,
      role: 'player',
      activeConsoleRoleId: null,
      kickedAt: expect.anything(),
    });
    expect(read('sessions/s1/seats/seat-1')).toMatchObject({
      status: 'open', holderUid: null, claimedAt: null,
    });
    expect(read('activeMemberships/u2')).toBeUndefined();
    expect(read('sessions/s1/fleetGroups/fleet-1')).toMatchObject({
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'observer'],
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({ fleetGroupId: 'fleet-1' });
    expect(read('sessions/s1/players/observer')).toMatchObject({ fleetGroupId: 'fleet-1' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ fleetGroupId: null });
  });

  it('kicks a connected player whose stored kickedAt is falsy, as an active member (#482)', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-1', kickedAt: 0 });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'] });
    instance('bridge', 'u1');

    await expect(kickPlayer.run(request({
      sessionId: 's1', instanceId: 'bridge', targetUid: 'u2',
    }))).resolves.toEqual({ targetUid: 'u2' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ connected: false });
  });

  it('removes a kicked member only from its current partition without collapsing vessel groups', async () => {
    session({ activeVesselIds: ['aegis', 'dione'], fleetPartitionRevision: 1 });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-2' });
    player('u3', { fleetGroupId: 'fleet-2' });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2', 'u3'] });
    instance('bridge', 'u1');
    await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
    expect(read('sessions/s1/fleetGroups/fleet-1')).toEqual({ id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] });
    expect(read('sessions/s1/fleetGroups/fleet-2')).toMatchObject({ id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u3'] });
    expect(read('sessions/s1/players/u3')).toMatchObject({ fleetGroupId: 'fleet-2' });
  });

  // #645 (from the #660 review S2): a berth must name a member, or the whole fleet-group record
  // stops parsing and every later command that reads the parts (movement, turn advance, another
  // kick) is refused. Kicking a berthed member drops its berth with its membership.
  it('keeps a split fleet\'s parts readable after kicking a berthed member, so the next partition command still runs', async () => {
    session({ activeVesselIds: ['aegis', 'dione'], fleetPartitionRevision: 1 });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-2' });
    player('u3', { fleetGroupId: 'fleet-2' });
    player('u4', { fleetGroupId: 'fleet-2' });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] });
    put('sessions/s1/fleetGroups/fleet-2', {
      id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2', 'u3', 'u4'],
      memberShipIds: { u2: 'dione', u3: 'dione' },
    });
    instance('bridge', 'u1');

    await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
    await expect(kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u4' })))
      .resolves.toEqual({ targetUid: 'u4' });

    expect(read('sessions/s1/fleetGroups/fleet-2')).toMatchObject({
      id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u3'],
    });
    expect(read('sessions/s1/fleetGroups/fleet-2')?.memberShipIds).toEqual({ u3: 'dione' });
  });

  it('drops a kicked player\'s only berth from a split fleet\'s part', async () => {
    session({ activeVesselIds: ['aegis', 'dione'], fleetPartitionRevision: 1 });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-2' });
    player('u3', { fleetGroupId: 'fleet-2' });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] });
    put('sessions/s1/fleetGroups/fleet-2', {
      id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2', 'u3'], memberShipIds: { u2: 'dione' },
    });
    instance('bridge', 'u1');

    await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
    await expect(kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u3' })))
      .resolves.toEqual({ targetUid: 'u3' });

    // Stored empty or absent, the part records no berths.
    expect(read('sessions/s1/fleetGroups/fleet-2')?.memberShipIds ?? {}).toEqual({});
  });

  it('keeps an unsplit fleet\'s group readable after kicking a berthed member, so the next kick still runs', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-1' });
    player('u3', { fleetGroupId: 'fleet-1' });
    player('u4', { fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2', 'u3', 'u4'],
      memberShipIds: { u2: 'aegis', u3: 'aegis' },
    });
    instance('bridge', 'u1');

    await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
    await expect(kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u4' })))
      .resolves.toEqual({ targetUid: 'u4' });

    expect(read('sessions/s1/fleetGroups/fleet-1')).toMatchObject({ id: 'fleet-1', memberUids: ['u1', 'u3'] });
    expect(read('sessions/s1/fleetGroups/fleet-1')?.memberShipIds).toEqual({ u3: 'aegis' });
  });

  // Risk review S1: when the kicked member held the group's only berth, the rebuilt map is empty
  // and must still leave the kicked berth behind (stored empty or absent, it reads as no berths).
  it('keeps an unsplit fleet\'s group readable after kicking its only berthed member', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-1' });
    player('u3', { fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2', 'u3'], memberShipIds: { u2: 'aegis' },
    });
    instance('bridge', 'u1');

    await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
    await expect(kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u3' })))
      .resolves.toEqual({ targetUid: 'u3' });
    expect(read('sessions/s1/fleetGroups/fleet-1')?.memberShipIds ?? {}).toEqual({});
  });

  it('replays a player kick receipt without applying the irreversible mutation twice', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { seatId: 'seat-1', fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'],
    });
    put('sessions/s1/seats/seat-1', {
      status: 'claimed', holderUid: 'u2', claimedAt: 'server-time',
    });
    put('activeMemberships/u2', { sessionId: 's1' });
    instance('bridge', 'u1');
    const command = {
      sessionId: 's1', instanceId: 'bridge', targetUid: 'u2', requestId: 'kick-replay-1',
    };

    await expect(kickPlayer.run(request(command))).resolves.toEqual({ targetUid: 'u2' });
    await expect(kickPlayer.run(request(command))).resolves.toEqual({ targetUid: 'u2' });

    expect(read('sessions/s1/commandReceipts/kick-replay-1')).toMatchObject({
      fingerprint: expect.objectContaining({ action: 'kick-player', actorUid: 'u1' }),
      result: { targetUid: 'u2' },
    });
    expect(read('sessions/s1/players/u2')).toMatchObject({ connected: false, kickedAt: expect.anything() });
  });

  it('rejects a kick receipt reused for a different target before mutating that target', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-1' });
    player('u3', { fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2', 'u3'],
    });
    put('activeMemberships/u2', { sessionId: 's1' });
    put('activeMemberships/u3', { sessionId: 's1' });
    instance('bridge', 'u1');
    await kickPlayer.run(request({
      sessionId: 's1', instanceId: 'bridge', targetUid: 'u2', requestId: 'kick-collision-1',
    }));

    await expect(kickPlayer.run(request({
      sessionId: 's1', instanceId: 'bridge', targetUid: 'u3', requestId: 'kick-collision-1',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(read('sessions/s1/players/u3')).toMatchObject({ connected: true });
  });

  // 0.6.4 round 2 (lane risk review S1, 596-A17): Kick dissolves the kicked player's complete Friend pair, as Leave
  // does, so the remaining Friend's card never names whoever later takes the kicked player's role.
  describe('#596 a kick dissolves the kicked player\'s Friend pair', () => {
    const friendCard = (uid: string, partnerUid: string) => ({
      visibleToUids: [uid], payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid },
    });
    const table = () => {
      session({ activeVesselIds: ['aegis'], activeRoleIds: ['admiral', 'executive-officer', 'wing-commander'] });
      player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
      player('u2', { fleetGroupId: 'fleet-1', assignedRoleId: 'admiral' });
      player('u3', { fleetGroupId: 'fleet-1', assignedRoleId: 'executive-officer' });
      player('u4', { fleetGroupId: 'fleet-1', assignedRoleId: 'wing-commander' });
      put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2', 'u3', 'u4'] });
      put('sessions/s1/loyaltyCensus/current', { type: 'loyalty-census', revision: 3, entries: [] });
      instance('bridge', 'u1');
    };

    it('deletes both cards of a complete Friend pair and drops the remaining Friend from the census', async () => {
      table();
      put('sessions/s1/secrets/loyalty-u2', friendCard('u2', 'u3'));
      put('sessions/s1/secrets/loyalty-u3', friendCard('u3', 'u2'));
      put('sessions/s1/secrets/loyalty-u4', { visibleToUids: ['u4'],
        payload: { type: 'loyalty', kind: 'android', suspicion: null } });

      await expect(kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' })))
        .resolves.toEqual({ targetUid: 'u2' });
      expect(read('sessions/s1/secrets/loyalty-u2')).toBeUndefined();
      expect(read('sessions/s1/secrets/loyalty-u3')).toBeUndefined();
      expect(read('sessions/s1/secrets/loyalty-u4')).toMatchObject({ payload: { kind: 'android' } });
      const entries = (read('sessions/s1/loyaltyCensus/current') as { entries: { uid: string }[] }).entries;
      expect(entries.map((entry) => entry.uid)).toEqual(['u4']);
    });

    it('leaves a partner\'s card alone when the pair is not reciprocal', async () => {
      table();
      put('sessions/s1/secrets/loyalty-u2', friendCard('u2', 'u3'));
      put('sessions/s1/secrets/loyalty-u3', friendCard('u3', 'u4'));
      put('sessions/s1/secrets/loyalty-u4', friendCard('u4', 'u3'));

      await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
      expect(read('sessions/s1/secrets/loyalty-u3')).toEqual(friendCard('u3', 'u4'));
      expect(read('sessions/s1/secrets/loyalty-u4')).toEqual(friendCard('u4', 'u3'));
    });

    it('leaves a kicked player\'s card that is not a Friend card in place', async () => {
      table();
      put('sessions/s1/secrets/loyalty-u2', { visibleToUids: ['u2'],
        payload: { type: 'loyalty', kind: 'android', suspicion: null } });
      await kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }));
      expect(read('sessions/s1/secrets/loyalty-u2')).toMatchObject({ payload: { kind: 'android' } });
    });

    it('refuses a caller who is not a facilitator and dissolves nothing', async () => {
      table();
      put('sessions/s1/secrets/loyalty-u2', friendCard('u2', 'u3'));
      put('sessions/s1/secrets/loyalty-u3', friendCard('u3', 'u2'));
      await expect(kickPlayer.run(request({ sessionId: 's1', instanceId: 'bridge', targetUid: 'u2' }, 'u4')))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect(read('sessions/s1/secrets/loyalty-u2')).toEqual(friendCard('u2', 'u3'));
      expect(read('sessions/s1/secrets/loyalty-u3')).toEqual(friendCard('u3', 'u2'));
      expect(read('sessions/s1/players/u2')).toMatchObject({ connected: true });
    });
  });

  it('does not let an ordinary player kick another browser', async () => {
    session();
    player('u1');
    player('u2');
    instance('bridge', 'u1');

    await expect(kickPlayer.run(request({
      sessionId: 's1', instanceId: 'bridge', targetUid: 'u2',
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ connected: true });
  });

  it('kicks another GM instance once, demoting its owner, and a retry replays the kick', async () => {
    session();
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u2', { shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: new Date().toISOString() } });
    const command = { sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', requestId: 'kick-gm-1' };

    await expect(kickGmInstance.run(request(command))).resolves.toEqual({ targetInstanceId: 'tablet' });
    expect(read('sessions/s1/gmInstances/tablet')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/tablet/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'player' });
    expect(read('sessions/s1/commandReceipts/kick-gm-1')).toMatchObject({
      fingerprint: expect.objectContaining({ action: 'kick-gm-instance', actorUid: 'u1' }),
      result: { targetInstanceId: 'tablet' },
    });

    // u2 reclaims a GM instance under the same name; the retry must not remove it.
    player('u2', { role: 'gm' });
    instance('tablet', 'u2');
    await expect(kickGmInstance.run(request(command))).resolves.toEqual({ targetInstanceId: 'tablet' });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ uid: 'u2' });
    await expect(kickGmInstance.run(request({ ...command, targetInstanceId: 'bridge' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ uid: 'u1' });
  });

  it('does not let an ordinary player or a lapsed GM instance remove a GM instance', async () => {
    session();
    player('u1');
    player('u2', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u2');
    const command = { sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet' };

    await expect(kickGmInstance.run(request(command))).rejects.toMatchObject({ code: 'permission-denied' });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1', { connected: false });
    await expect(kickGmInstance.run(request({ ...command, requestId: 'kick-gm-lapsed' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: 'This GM instance is no longer active.' });
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ uid: 'u2' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'gm' });
    expect(read('sessions/s1/commandReceipts/kick-gm-lapsed')).toBeUndefined();
  });

  it('does not let a GM kick a player or GM instance in a session it does not facilitate', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    put('sessions/s2', { ownerUid: 'u3', gmControlsLocked: false });
    put('sessions/s2/players/u1', { uid: 'u1', sessionId: 's2', role: 'player', connected: true, seatId: null });
    put('sessions/s2/players/u2', { uid: 'u2', sessionId: 's2', role: 'player', connected: true, seatId: null });
    put('sessions/s2/players/u3', { uid: 'u3', sessionId: 's2', role: 'gm', connected: true, seatId: null });
    put('sessions/s2/gmInstances/tablet', {
      uid: 'u3', sessionId: 's2', name: 'tablet', connected: true,
      claimedAt: DEFAULT_GM_LEASE, lastSeenAt: new Date().toISOString(),
    });

    await expect(kickPlayer.run(request({
      sessionId: 's2', instanceId: 'bridge', targetUid: 'u2', requestId: 'cross-session-kick',
    }))).rejects.toMatchObject({ code: 'permission-denied', message: 'This GM instance is no longer active.' });
    await expect(kickGmInstance.run(request({
      sessionId: 's2', instanceId: 'bridge', targetInstanceId: 'tablet', requestId: 'cross-session-gm-kick',
    }))).rejects.toMatchObject({ code: 'permission-denied', message: 'This GM instance is no longer active.' });
    expect(read('sessions/s2/players/u2')).toMatchObject({ connected: true });
    expect(read('sessions/s2/players/u2')).not.toHaveProperty('kickedAt');
    expect(read('sessions/s2/gmInstances/tablet')).toMatchObject({ uid: 'u3' });
    expect(read('sessions/s2/players/u3')).toMatchObject({ role: 'gm' });
    expect(read('sessions/s2/commandReceipts/cross-session-kick')).toBeUndefined();
    expect(read('sessions/s2/commandReceipts/cross-session-gm-kick')).toBeUndefined();
  });

  it('refuses a kick replay to a GM whose instance is no longer live', async () => {
    session({ activeVesselIds: ['aegis'] });
    player('u1', { role: 'gm', fleetGroupId: 'fleet-1' });
    player('u2', { fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'] });
    instance('bridge', 'u1');
    const command = { sessionId: 's1', instanceId: 'bridge', targetUid: 'u2', requestId: 'kick-lapsed-replay' };
    await expect(kickPlayer.run(request(command))).resolves.toEqual({ targetUid: 'u2' });

    instance('bridge', 'u1', { connected: false });
    await expect(kickPlayer.run(request(command)))
      .rejects.toMatchObject({ code: 'permission-denied', message: 'This GM instance is no longer active.' });
  });
});

describe('GM registration lock', () => {
  it('rejects a stale GM instance from changing the shared registration lock', async () => {
    session({ phase: 'active', currentTurn: 1 });
    player('u1', { role: 'gm' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', name: 'Bridge', deviceLabel: 'Test browser',
      connected: false, claimedAt: 'old-server-time',
    });

    await expect(setGmControlsLocked.run(request({
      sessionId: 's1', instanceId: 'bridge', locked: true,
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1')).toMatchObject({ gmControlsLocked: false });
  });

  it('requires a live GM instance for role-only fleet authority fallbacks', async () => {
    session({ phase: 'active', currentTurn: 1 });
    player('u1', { role: 'gm' });

    await expect(setFleetRedAlert.run(request({
      sessionId: 's1', active: true, expectedRevision: 0,
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(unlockPressAirspace.run(request({ sessionId: 's1' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1')).toMatchObject({ phase: 'active', currentTurn: 1 });
  });

  it('binds role-only fleet commands to the exact live browser instance', async () => {
    const now = Date.now();
    session({
      phase: 'active', currentTurn: 1,
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: new Date(now + 60_000).toISOString(),
        openAirspaceEndsAt: new Date(now + 1_800_000).toISOString(),
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1', {
      shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: new Date().toISOString() },
    });
    put('sessions/s1/gmInstances/stale', {
      uid: 'u1', sessionId: 's1', name: 'Stale', deviceLabel: 'Old browser',
      connected: false, claimedAt: 'old-server-time',
    });

    await expect(setFleetRedAlert.run(request({
      sessionId: 's1', active: true, expectedRevision: 0,
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setFleetRedAlert.run(request({
      sessionId: 's1', active: true, expectedRevision: 0, instanceId: 'stale',
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setFleetRedAlert.run(request({
      sessionId: 's1', active: true, expectedRevision: 0, instanceId: 'bridge',
    }))).resolves.toMatchObject({ active: true, revision: 1 });

    await expect(unlockPressAirspace.run(request({ sessionId: 's1', instanceId: 'stale' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(unlockPressAirspace.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toMatchObject({ turnPhase: expect.objectContaining({
        airspace: expect.objectContaining({ pressAccess: true }),
      }) });
  });

  it('renews and projects only the browser heartbeat that is still present', async () => {
    vi.useFakeTimers();
    const startedAt = new Date('2026-09-12T14:00:00.000Z');
    vi.setSystemTime(startedAt);
    try {
      session({ phase: 'active', currentTurn: 1 });
      player('u1', { role: 'gm' });
      instance('bridge', 'u1', {
        shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: startedAt.toISOString() },
      });
      instance('old-tab', 'u1');
      put('sessions/s1/gmInstances/bridge', {
        ...read('sessions/s1/gmInstances/bridge'),
        lastSeenAt: { toMillis: () => startedAt.getTime() + PRESENCE_LEASE_MS - 1 },
      });
      put('sessions/s1/gmInstances/old-tab', {
        ...read('sessions/s1/gmInstances/old-tab'),
        lastSeenAt: { toMillis: () => startedAt.getTime() },
      });

      vi.setSystemTime(startedAt.getTime() + PRESENCE_LEASE_MS + 1);
      await expect(refreshPresence.run(request({ sessionId: 's1', instanceId: 'bridge' })))
        .resolves.toEqual({ sessionId: 's1' });
      expect(read('sessions/s1/gmInstances/bridge')?.lastSeenAt).toEqual(
        expect.objectContaining({ toMillis: expect.any(Function) }),
      );
      // The lightweight callable mock represents server timestamps as a
      // Timestamp-like object; clear the shared player marker so its
      // production instanceof check remains faithful to a resolved Firestore
      // Timestamp while the instance lease stays independently refreshed.
      put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), lastSeenAt: undefined });

      await expect(setFleetRedAlert.run(request({
        sessionId: 's1', active: true, expectedRevision: 0,
      }))).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(setFleetRedAlert.run(request({
        sessionId: 's1', active: true, expectedRevision: 0, instanceId: 'old-tab',
      }))).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(setFleetRedAlert.run(request({
        sessionId: 's1', active: true, expectedRevision: 0, instanceId: 'bridge',
      }))).resolves.toMatchObject({ active: true, revision: 1 });

      await expect(listGmInstances.run(request({ sessionId: 's1' }))).resolves.toMatchObject({
        instances: [expect.objectContaining({ id: 'bridge' })],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('freezes registration mutations during endgame evaluation', async () => {
    session({ phase: 'debrief' });
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');

    await expect(setGmControlsLocked.run(request({
      sessionId: 's1', instanceId: 'bridge', locked: true,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(read('sessions/s1')).toMatchObject({ gmControlsLocked: false, phase: 'debrief' });
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('removes private grants when stale-player cleanup removes a live instance parent', async () => {
    session({ phase: 'active', currentTurn: 1 });
    const staleAt = Date.now() - PRESENCE_LEASE_MS - 1;
    player('u1', { role: 'gm', lastSeenAt: { toMillis: () => staleAt } });
    put('activeMemberships/u1', { sessionId: 's1', connectedAt: 'old-server-time' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', name: 'Bridge', deviceLabel: 'Browser',
      connected: true, claimedAt: 'server-time', lastSeenAt: { toMillis: () => Date.now() },
    });
    put('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'u1',
      shipId: 'aegis', grantedAt: 'server-time',
    });

    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
  });
});


describe('natural GM presence recovery', () => {
  const recovery = {
    sessionId: 's1', instanceId: 'bridge', name: 'Bridge', deviceLabel: 'Browser',
    resume: true, expectedClaimedAt: DEFAULT_GM_LEASE,
  };

  it('recovers only the owned natural-expiry descriptor with a fresh lease and no stale private grant', async () => {
    session(); player('u1'); player('u2', { role: 'gm' });
    instance('other', 'u2', { responsibilities: ['main', 'assistant'] });
    instance('bridge', 'u1', { connected: false, expirationCause: 'presence-expired',
      responsibilities: [], shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: DEFAULT_GM_LEASE } });
    await login();
    await expect(claimGmInstance.run(request(recovery))).resolves.toMatchObject({ instance: { id: 'bridge', uid: 'u1' } });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ connected: true });
    expect(read('sessions/s1/gmInstances/bridge')!.claimedAt).not.toEqual(DEFAULT_GM_LEASE);
    expect(read('sessions/s1/gmInstances/bridge')!.responsibilities ?? []).toEqual([]);
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/other')).toMatchObject({ responsibilities: ['main', 'assistant'] });
  });

  it.each(['missing', 'foreign', 'changed-lease', 'explicit-disconnect', 'revoked', 'expired', 'kicked', 'closed', 'core-seat', 'manual-demotion'])(
    'does not recover %s authority or perform a write', async (kind) => {
      session(); player('u1');
      instance('bridge', 'u1', { connected: false, expirationCause: 'presence-expired' });
      await login();
      if (kind === 'missing') mock.documents.delete('sessions/s1/gmInstances/bridge');
      if (kind === 'foreign') instance('bridge', 'u2', { connected: false, expirationCause: 'presence-expired' });
      if (kind === 'changed-lease') instance('bridge', 'u1', { claimedAt: '2026-02-01T00:00:00.000Z' });
      if (kind === 'explicit-disconnect') instance('bridge', 'u1', { connected: false });
      if (kind === 'revoked') mock.documents.delete('gmAccess/u1');
      if (kind === 'expired') put('gmAccess/u1', { authenticatedAt: Date.now() - 7 * 24 * 60 * 60 * 1000 });
      if (kind === 'kicked') player('u1', { kickedAt: 'server-time' });
      if (kind === 'closed') session({ phase: 'closed' });
      if (kind === 'manual-demotion') instance('bridge', 'u1');
      if (kind === 'core-seat') player('u1', { seatId: 'dione-engineer' });
      const before = new Map(mock.documents); mock.set.mockClear(); mock.update.mockClear(); mock.remove.mockClear();
      await expect(claimGmInstance.run(request(recovery))).rejects.toMatchObject({ code: expect.any(String) });
      expect(mock.documents).toEqual(before);
      expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled(); expect(mock.remove).not.toHaveBeenCalled();
    },
  );

  it.each(['fresh-browser', 'stale-browser', 'stale-member'])('never turns explicit demotion into recovery during %s cleanup', async (kind) => {
    session();
    const staleAt = Date.now() - PRESENCE_LEASE_MS - 1;
    player('u1', { role: 'player', ...(kind === 'stale-member' ? { lastSeenAt: { toMillis: () => staleAt } } : {}) });
    instance('bridge', 'u1', { ...(kind === 'stale-browser' ? { lastSeenAt: new Date(staleAt).toISOString() } : {}),
      shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: DEFAULT_GM_LEASE } });
    await login();
    await expireStalePlayers.run(scheduledEvent());
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
    // A stale member may rejoin as an ordinary player; that cannot restore a removed claim.
    player('u1');
    await expect(claimGmInstance.run(request(recovery))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
  });

  it('retains both genuinely expired sibling claims before demoting their shared member', async () => {
    session(); player('u1', { role: 'gm' });
    const expiredAt = new Date(Date.now() - PRESENCE_LEASE_MS - 1).toISOString();
    for (const id of ['bridge', 'old-tab']) instance(id, 'u1', { lastSeenAt: expiredAt,
      responsibilities: ['main'], shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: DEFAULT_GM_LEASE } });
    await expireStalePlayers.run(scheduledEvent());
    for (const id of ['bridge', 'old-tab']) {
      expect(read('sessions/s1/gmInstances/' + id)).toMatchObject({ connected: false,
        expirationCause: 'presence-expired', claimedAt: DEFAULT_GM_LEASE, responsibilities: [] });
      expect(read('sessions/s1/gmInstances/' + id + '/private/shipConsoleWriteGrant')).toBeUndefined();
    }
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    await expect(listGmInstances.run(request({ sessionId: 's1' }))).resolves.toEqual({ instances: [] });
    await login();
    await expect(claimGmInstance.run(request(recovery))).resolves.toMatchObject({ instance: { id: 'bridge' } });
    await expect(claimGmInstance.run(request({ ...recovery, instanceId: 'old-tab' })))
      .resolves.toMatchObject({ instance: { id: 'old-tab' } });
  });

  it.each(['invalid', '2999-01-01T00:00:00.000Z'])('does not classify an unverifiable browser lease %s as natural expiry', async (lastSeenAt) => {
    session(); player('u1', { role: 'gm' }); instance('bridge', 'u1', { lastSeenAt }); await login();
    await expect(claimGmInstance.run(request(recovery))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('keeps natural expiry inactive and recoverable while removing scoped grants and occupied lanes', async () => {
    session(); player('u1', { role: 'gm' });
    instance('bridge', 'u1', { lastSeenAt: new Date(Date.now() - PRESENCE_LEASE_MS - 1).toISOString(),
      responsibilities: ['main'], shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: DEFAULT_GM_LEASE } });
    await expireStalePlayers.run(scheduledEvent());
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({ connected: false,
      expirationCause: 'presence-expired', claimedAt: DEFAULT_GM_LEASE, responsibilities: [] });
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
    await expect(listGmInstances.run(request({ sessionId: 's1' }))).resolves.toEqual({ instances: [] });
    await expect(setGmControlsLocked.run(request({ sessionId: 's1', instanceId: 'bridge', locked: true })))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });
});


describe('casting consumer on released GM renewal and revocation', () => {
  const castingRequest = (operation: string, payload: Record<string, unknown>) => callableRequest(
    { operation, payload, instanceId: 'casting-tab' },
    'u1',
    { appId: 'synthetic-local', headers: { authorization: 'Bearer synthetic-token' } },
  );
  it('uses an initial released claim, renews only this tab, and rejects revoked GM despite renewed presence', async () => {
    session({ phase: 'lobby', currentTurn: 0 }); player('u1'); await login();
    await claimGmInstance.run(request({ sessionId: 's1', instanceId: 'casting-tab', name: 'Casting', deviceLabel: 'Synthetic browser' }));
    // Resolve the harness's server-timestamp markers as Firestore does.
    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), lastSeenAt: Timestamp.fromDate(new Date()) });
    await refreshPresence.run(request({ sessionId: 's1', instanceId: 'casting-tab' }));
    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), lastSeenAt: Timestamp.fromDate(new Date()) });
    const workspace = 'w'.repeat(32);
    await expect(castingCompanionCommand.run(castingRequest('bindWorkspace', { workspace, sessionId: 's1', attempt: 'bind' }))).resolves.toMatchObject({ workspace });
    await expect(castingCompanionCommand.run(castingRequest('workspace', { workspace }))).resolves.toMatchObject({ forms: [] });
    mock.documents.delete('gmAccess/u1');
    await refreshPresence.run(request({ sessionId: 's1', instanceId: 'casting-tab' }));
    await expect(castingCompanionCommand.run(castingRequest('workspace', { workspace }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1')?.currentTurn).toBe(0);
  });
  it('revocation-checked ID token rejects the endpoint before any Firestore read', async () => {
    mock.authRevoked = true; const before = mock.get.mock.calls.length;
    await expect(castingCompanionCommand.run(castingRequest('workspace', { workspace: 'w'.repeat(32) }))).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(mock.get.mock.calls.length).toBe(before);
  });
});

it('replays a GM instance kick receipt as the previous release (0.5.87) stored it', async () => {
  // 0.5.87 wrote this receipt from the release and kick path it shared, captured from this file's harness.
  const command = { sessionId: 's1', instanceId: 'bridge', targetInstanceId: 'tablet', requestId: 'kick-gm-replay' };
  const receiptPath = 'sessions/s1/commandReceipts/kick-gm-replay';
  const fingerprint = {
    action: 'kick-gm-instance', sessionId: 's1', requestId: 'kick-gm-replay', actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: null, payload: { targetInstanceId: 'tablet' },
  };
  const result = { targetInstanceId: 'tablet' };
  const tableBeforeKick = () => {
    mock.documents.clear();
    session();
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1');
  };
  tableBeforeKick();
  instance('tablet', 'u2', { shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: '2026-11-26T10:00:00.000Z' } });
  // A fresh kick on this branch stores 0.5.87's receipt and leaves the table as 0.5.87 left it.
  const beforeKick = new Map([...mock.documents].map(([path, fields]) => [path, JSON.stringify(fields)]));
  await expect(kickGmInstance.run(request(command))).resolves.toEqual(result);
  // 0.5.87 changed exactly these documents and removed exactly these.
  expect([...mock.documents].filter(([path, fields]) => beforeKick.get(path) !== JSON.stringify(fields))
    .map(([path]) => path)).toEqual(['sessions/s1/players/u2', receiptPath]);
  expect([...beforeKick.keys()].filter((path) => !mock.documents.has(path)))
    .toEqual(['sessions/s1/gmInstances/tablet', 'sessions/s1/gmInstances/tablet/private/shipConsoleWriteGrant']);
  // The harness's server timestamp is a fresh { toMillis } object the test cannot reproduce.
  expect(read(receiptPath)).toEqual({ fingerprint, result, createdAt: { toMillis: expect.any(Function) } });
  expect(read('sessions/s1/gmInstances/tablet')).toBeUndefined();
  expect(read('sessions/s1/gmInstances/tablet/private/shipConsoleWriteGrant')).toBeUndefined();
  expect(read('sessions/s1/players/u2')).toEqual({
    uid: 'u2', sessionId: 's1', displayName: 'u2', role: 'player', connected: true, seatId: null,
  });

  // The table as 0.5.87's commit left it, with its literal receipt.
  tableBeforeKick();
  player('u2', { role: 'player' });
  put(receiptPath, { fingerprint, result, createdAt: { toMillis: () => 1795710520589 } });
  const stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear(); mock.update.mockClear(); mock.remove.mockClear(); mock.directUpdate.mockClear();
  await expect(kickGmInstance.run(request(command))).resolves.toEqual(result);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.directUpdate).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

/**
 * #672 F4 (the 0.6.2 review's R2-a server half). A GM access sign-out that names no instance but names the session
 * (`instanceId: null`) releases every GM instance the caller's own uid holds in that session, in one transaction, and
 * takes the caller off the Wolf assignment's audience, which the claim adds. A named sign-out still releases only the
 * named instance. A uid that keeps another instance in the session keeps its role and that audience (672-A3).
 */
describe('logoutGmAccess releases the caller\'s own GM instances in the named session (#672 F4)', () => {
  const WOLF = 'sessions/s1/secrets/wolf-assignment';
  function wolfSecret(path: string, visibleToUids: unknown) {
    put(path, { visibleToUids, payload: { type: 'wolf-assignment', roleIds: ['press-officer'] } });
  }

  it('releases every instance the caller holds in the session, its grants, role and Wolf audience, in one transaction', async () => {
    session();
    player('u1', { role: 'gm' });
    player('u2', { role: 'gm' });
    instance('bridge', 'u1', { shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: new Date().toISOString() } });
    instance('tablet', 'u1', { connected: false });
    instance('deck', 'u2', { shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: new Date().toISOString() } });
    wolfSecret(WOLF, ['u2', 'u1']);
    await login();
    const transactions = vi.spyOn(mock.db, 'runTransaction');
    mock.update.mockClear(); mock.remove.mockClear(); mock.directUpdate.mockClear();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: null })))
      .resolves.toEqual({ authenticated: false });

    expect(transactions).toHaveBeenCalledTimes(1);
    transactions.mockRestore();
    expect(read('gmAccess/u1')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/tablet')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u2'], payload: { roleIds: ['press-officer'] } });
    // Another facilitator's instance, grant, role and audience are untouched.
    expect(read('sessions/s1/gmInstances/deck')).toMatchObject({ uid: 'u2', connected: true });
    expect(read('sessions/s1/gmInstances/deck/private/shipConsoleWriteGrant')).toMatchObject({ uid: 'u2' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'gm' });
    // Every release write went through the transaction.
    expect(mock.directUpdate).not.toHaveBeenCalled();
    expect(mock.remove.mock.calls.map(([target]) => (target as { path: string }).path).sort()).toEqual([
      'sessions/s1/gmInstances/bridge',
      'sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant',
      'sessions/s1/gmInstances/tablet',
      'sessions/s1/gmInstances/tablet/private/shipConsoleWriteGrant',
    ]);
    expect(mock.update.mock.calls.map(([target]) => (target as { path: string }).path).sort())
      .toEqual(['sessions/s1/players/u1', WOLF]);
  });

  it('never releases another uid\'s instance, named or not', async () => {
    session();
    player('u1', { role: 'gm' });
    player('u2');
    instance('bridge', 'u1');
    wolfSecret(WOLF, ['u1']);
    const before = JSON.stringify([...mock.documents].filter(([path]) => path.startsWith('sessions/')));

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: null }, 'u2')))
      .resolves.toEqual({ authenticated: false });
    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' }, 'u2')))
      .resolves.toEqual({ authenticated: false });

    expect(JSON.stringify([...mock.documents].filter(([path]) => path.startsWith('sessions/')))).toBe(before);
  });

  it('changes nothing in a session where the caller holds no GM instance', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    wolfSecret(WOLF, ['u1']);
    put('sessions/s2', { ownerUid: 'u2' });
    put('sessions/s2/players/u2', { uid: 'u2', sessionId: 's2', role: 'gm', connected: true });
    put('sessions/s2/players/u1', { uid: 'u1', sessionId: 's2', role: 'gm', connected: true });
    put('sessions/s2/gmInstances/deck', { uid: 'u2', sessionId: 's2', connected: true, claimedAt: DEFAULT_GM_LEASE });
    wolfSecret('sessions/s2/secrets/wolf-assignment', ['u2', 'u1']);
    await login();
    const before = JSON.stringify([...mock.documents].filter(([path]) => path.startsWith('sessions/')));

    await expect(logoutGmAccess.run(request({ sessionId: 's2', instanceId: null })))
      .resolves.toEqual({ authenticated: false });

    expect(JSON.stringify([...mock.documents].filter(([path]) => path.startsWith('sessions/')))).toBe(before);
    expect(read('gmAccess/u1')).toBeUndefined();
  });

  it('a named release also takes the caller off the Wolf audience when it holds no other instance', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    wolfSecret(WOLF, ['u1', 'u2']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u2'] });
  });

  it('a sign-out that names no session releases nothing and still signs out', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    wolfSecret(WOLF, ['u1']);
    await login();
    const before = JSON.stringify([...mock.documents].filter(([path]) => path.startsWith('sessions/')));

    await expect(logoutGmAccess.run(request({ sessionId: null, instanceId: null })))
      .resolves.toEqual({ authenticated: false });

    expect(JSON.stringify([...mock.documents].filter(([path]) => path.startsWith('sessions/')))).toBe(before);
    expect(read('gmAccess/u1')).toBeUndefined();
  });

  it('a named release keeps the role and Wolf audience of a caller that holds another instance', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    instance('tablet', 'u1');
    wolfSecret(WOLF, ['u1']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ uid: 'u1' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u1'] });
  });

  it('releases a removed member\'s instances without writing to its player record', async () => {
    session();
    player('u1', { role: 'gm', kickedAt: '2026-01-01T00:00:00.000Z' });
    instance('bridge', 'u1');
    wolfSecret(WOLF, ['u1']);
    await login();
    const removedRecord = JSON.stringify(read('sessions/s1/players/u1'));

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: null })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(JSON.stringify(read('sessions/s1/players/u1'))).toBe(removedRecord);
    expect(read(WOLF)).toMatchObject({ visibleToUids: [] });
  });

  it('leaves an unreadable Wolf audience as it is', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('bridge', 'u1');
    wolfSecret(WOLF, 'u1');
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: null })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read(WOLF)).toMatchObject({ visibleToUids: 'u1' });
  });
});

// 0.6.4 round 2c (risk review R2-S1, R2-N1): a sign-out keeps the gm role and the Wolf audience only for an instance
// that is still live. The caller's records that are not live (an expired record kept for a resume, a lapsed lease) go
// with the named one, and a connected, unkicked member is demoted even if its own presence has just lapsed.
describe('logoutGmAccess keeps the role only for a live instance (#672 R2-S1, R2-N1)', () => {
  const WOLF = 'sessions/s1/secrets/wolf-assignment';
  const wolfSecret = (visibleToUids: unknown) =>
    put(WOLF, { visibleToUids, payload: { type: 'wolf-assignment', roleIds: ['press-officer'] } });
  const tenMinutesAgo = () => new Date(Date.now() - 600_000).toISOString();

  it('a named sign-out beside the caller\'s own expired record releases both, demotes and leaves the audience', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    instance('old', 'u1', { connected: false, expirationCause: 'presence-expired', responsibilities: [],
      lastSeenAt: tenMinutesAgo() });
    instance('bridge', 'u1');
    wolfSecret(['u1', 'u2']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/old')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/old/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u2'] });
  });

  it('a named sign-out beside a connected record whose lease has lapsed releases both and demotes', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('tablet', 'u1', { lastSeenAt: tenMinutesAgo() });
    instance('bridge', 'u1');
    wolfSecret(['u1']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/tablet')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: [] });
  });

  it('a sign-out that lands while the caller\'s presence has lapsed still demotes a connected member', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 60_000) });
    instance('bridge', 'u1');
    wolfSecret(['u1']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: null })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player', connected: true });
    expect(read(WOLF)).toMatchObject({ visibleToUids: [] });
  });

  it('with the caller\'s presence lapsed no sibling counts as live, so a named sign-out releases them all', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 60_000) });
    instance('tablet', 'u1');
    instance('bridge', 'u1');
    wolfSecret(['u1']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/tablet')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: [] });
  });

  // Round 2d (risk review R2C-N1, coordinator decision): an unheld named instance now counts as nothing named, so this
  // row, which pinned "releases none of its records" in round 2c, expects the null form's release of the caller's own.
  it('a named sign-out of an instance the caller does not hold releases the caller\'s own records as the null form does', async () => {
    session();
    player('u1', { role: 'gm' });
    instance('old', 'u1', { connected: false, expirationCause: 'presence-expired', responsibilities: [],
      lastSeenAt: tenMinutesAgo() });
    wolfSecret(['u1']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'forged' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/old')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: [] });
  });

  it('a named sign-out beside a live sibling still keeps the role and the audience', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    instance('old', 'u1', { connected: false, expirationCause: 'presence-expired', responsibilities: [],
      lastSeenAt: tenMinutesAgo() });
    instance('tablet', 'u1');
    instance('bridge', 'u1');
    wolfSecret(['u1']);
    await login();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(read('sessions/s1/gmInstances/old')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/tablet')).toMatchObject({ uid: 'u1', connected: true });
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'gm' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u1'] });
  });
});

// 0.6.4 round 2d (risk review R2C-S1): the named form's release of the caller's non-live records takes only the
// caller's own, and every write goes through the sign-out's one transaction.
describe('logoutGmAccess releases only the caller\'s own non-live records, in its transaction (#672 R2C-S1)', () => {
  const WOLF = 'sessions/s1/secrets/wolf-assignment';
  const wolfSecret = (visibleToUids: unknown) =>
    put(WOLF, { visibleToUids, payload: { type: 'wolf-assignment', roleIds: ['press-officer'] } });
  const expired = (id: string, uid: string) => instance(id, uid, { connected: false, expirationCause: 'presence-expired',
    responsibilities: [], lastSeenAt: new Date(Date.now() - 600_000).toISOString() });
  const grant = (id: string, uid: string) => put(`sessions/s1/gmInstances/${id}/private/shipConsoleWriteGrant`, {
    type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: id, uid, shipId: 'aegis',
    grantedAt: new Date().toISOString() });

  it.each([['named', 'bridge'], ['null-instance', null]] as const)(
    'a %s sign-out leaves another facilitator\'s live and expired records, grant, role and audience place alone',
    async (_, instanceId) => {
      session();
      player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
      player('u2', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
      instance('bridge', 'u1');
      expired('old', 'u1');
      instance('u2-live', 'u2');
      expired('u2-old', 'u2');
      grant('u2-live', 'u2');
      wolfSecret(['u1', 'u2']);
      await login();
      const u2State = () => JSON.stringify(['sessions/s1/players/u2', 'sessions/s1/gmInstances/u2-live',
        'sessions/s1/gmInstances/u2-old', 'sessions/s1/gmInstances/u2-live/private/shipConsoleWriteGrant'].map(read));
      const before = u2State();

      await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId })))
        .resolves.toEqual({ authenticated: false });

      expect(u2State()).toBe(before);
      expect(read(WOLF)).toMatchObject({ visibleToUids: ['u2'] });
      expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
      expect(read('sessions/s1/gmInstances/old')).toBeUndefined();
    });

  it('a named sign-out releases the caller\'s non-live records inside its one transaction', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    instance('bridge', 'u1');
    expired('old', 'u1');
    grant('bridge', 'u1');
    grant('old', 'u1');
    wolfSecret(['u1']);
    await login();
    const transactions = vi.spyOn(mock.db, 'runTransaction');
    mock.update.mockClear(); mock.remove.mockClear(); mock.directUpdate.mockClear();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });

    expect(transactions).toHaveBeenCalledTimes(1);
    transactions.mockRestore();
    expect(mock.directUpdate).not.toHaveBeenCalled();
    expect(mock.remove.mock.calls.map(([target]) => (target as { path: string }).path).sort()).toEqual([
      'sessions/s1/gmInstances/bridge', 'sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant',
      'sessions/s1/gmInstances/old', 'sessions/s1/gmInstances/old/private/shipConsoleWriteGrant',
    ]);
    expect(mock.update.mock.calls.map(([target]) => (target as { path: string }).path).sort())
      .toEqual(['sessions/s1/players/u1', WOLF]);
  });
});

// 0.6.4 round 2d (risk review R2C-N1, coordinator decision): a named instance the caller does not hold in the session
// counts as nothing named, so the sign-out releases every instance the caller holds there, as the null form does.
// Another facilitator's kick can leave the device naming an instance that is gone while the caller still holds an
// expired record; the sign-out must still leave the caller a player with no Wolf audience.
describe('logoutGmAccess treats an unheld named instance as nothing named (#672 R2C-N1)', () => {
  const WOLF = 'sessions/s1/secrets/wolf-assignment';

  // Round 2d re-read (R2D-N1): the unheld-name path writes only inside the sign-out's one transaction, like both forms.
  it('an unheld named sign-out releases the caller\'s records and grants inside its one transaction', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    instance('bridge', 'u1');
    instance('old', 'u1', { connected: false, expirationCause: 'presence-expired', responsibilities: [],
      lastSeenAt: new Date(Date.now() - 600_000).toISOString() });
    for (const id of ['bridge', 'old']) {
      put(`sessions/s1/gmInstances/${id}/private/shipConsoleWriteGrant`, { type: 'gm-ship-console-write-grant',
        sessionId: 's1', instanceId: id, uid: 'u1', shipId: 'aegis', grantedAt: new Date().toISOString() });
    }
    put(WOLF, { visibleToUids: ['u1'], payload: { type: 'wolf-assignment', roleIds: ['press-officer'] } });
    await login();
    const transactions = vi.spyOn(mock.db, 'runTransaction');
    mock.update.mockClear(); mock.remove.mockClear(); mock.directUpdate.mockClear();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'gone' })))
      .resolves.toEqual({ authenticated: false });

    expect(transactions).toHaveBeenCalledTimes(1);
    transactions.mockRestore();
    expect(mock.directUpdate).not.toHaveBeenCalled();
    expect(mock.remove.mock.calls.map(([target]) => (target as { path: string }).path).sort()).toEqual([
      'sessions/s1/gmInstances/bridge', 'sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant',
      'sessions/s1/gmInstances/old', 'sessions/s1/gmInstances/old/private/shipConsoleWriteGrant',
    ]);
    expect(mock.update.mock.calls.map(([target]) => (target as { path: string }).path).sort())
      .toEqual(['sessions/s1/players/u1', WOLF]);
  });

  it('after another facilitator kicks the named instance, the sign-out releases the caller\'s expired record and demotes', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    player('u2', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    instance('bridge', 'u1');
    instance('old', 'u1', { connected: false, expirationCause: 'presence-expired', responsibilities: [],
      lastSeenAt: new Date(Date.now() - 600_000).toISOString() });
    instance('deck', 'u2');
    put(WOLF, { visibleToUids: ['u1', 'u2'], payload: { type: 'wolf-assignment', roleIds: ['press-officer'] } });
    await login();
    await kickGmInstance.run(request({ sessionId: 's1', instanceId: 'deck', targetInstanceId: 'bridge', requestId: 'kick-r2d' }, 'u2'));
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ authenticated: false });
    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/gmInstances/old')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u2'] });
    expect(read('sessions/s1/gmInstances/deck')).toMatchObject({ uid: 'u2', connected: true });
    expect(read('sessions/s1/players/u2')).toMatchObject({ role: 'gm' });
  });

  it('a sign-out naming another facilitator\'s instance releases the caller\'s own instances there and none of theirs', async () => {
    session();
    player('u1', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    player('u2', { role: 'gm', lastSeenAt: Timestamp.fromMillis(Date.now() - 1_000) });
    instance('bridge', 'u1');
    instance('deck', 'u2');
    put(WOLF, { visibleToUids: ['u1', 'u2'], payload: { type: 'wolf-assignment', roleIds: ['press-officer'] } });
    await login();
    const theirs = JSON.stringify(['sessions/s1/players/u2', 'sessions/s1/gmInstances/deck'].map(read));

    await expect(logoutGmAccess.run(request({ sessionId: 's1', instanceId: 'deck' })))
      .resolves.toEqual({ authenticated: false });

    expect(JSON.stringify(['sessions/s1/players/u2', 'sessions/s1/gmInstances/deck'].map(read))).toBe(theirs);
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ role: 'player' });
    expect(read(WOLF)).toMatchObject({ visibleToUids: ['u2'] });
  });
});
