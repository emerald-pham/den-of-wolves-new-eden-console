import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: { path },
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const get = vi.fn(async (target: { path: string; collection?: boolean }) => target.collection
    ? { docs: [...documents.keys()].filter((path) => path.startsWith(`${target.path}/`) &&
      !path.slice(target.path.length + 1).includes('/')).map(snapshot) }
    : snapshot(target.path));
  const create = vi.fn((target: { path: string }, fields: Fields) => {
    if (documents.has(target.path)) throw new Error('already exists');
    documents.set(target.path, { ...fields });
  });
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, create, set }));
  const collection = (path: string) => ({ path, collection: true });
  return { documents, get, create, set, runTransaction, db: { doc: ref, collection, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    constructor(private readonly date: Date) {}
    toMillis() { return this.date.getTime(); }
    toDate() { return this.date; }
    static now() { return new MockTimestamp(new Date()); }
    static fromDate(date: Date) { return new MockTimestamp(date); }
  },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { requestScout } from './index';

const roleIds = ['wing-commander', 'quellon-explorer', 'shepherd-scientist'];
const vesselIds = ['aegis', 'quellon', 'shepherd'];

function request(data: Record<string, unknown>, uid = 'wing') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function resetFixture(): void {
  mock.documents.clear();
  mock.get.mockClear();
  mock.create.mockClear();
  mock.set.mockClear();
  mock.runTransaction.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 2,
    activeRoleIds: [...roleIds], activeVesselIds: [...vesselIds],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2099-09-06T12:05:00.000Z', openAirspaceEndsAt: '2099-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'now' },
      { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'now' },
      { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'now' },
    ],
  });
  put('sessions/s1/players/wing', {
    role: 'player', connected: true, assignedRoleId: 'wing-commander',
    seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander', replacementRoleId: null,
  });
  put('sessions/s1/players/explorer', {
    role: 'player', connected: true, assignedRoleId: 'quellon-explorer',
    seatId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer', replacementRoleId: null,
  });
  put('sessions/s1/players/scientist', {
    role: 'player', connected: true, assignedRoleId: 'shepherd-scientist',
    seatId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', replacementRoleId: null,
  });
  put('sessions/s1/players/comms', {
    role: 'player', connected: true, assignedRoleId: 'wing-commander',
    seatId: 'wing-commander', activeConsoleRoleId: null, replacementRoleId: 'comms-officer',
  });
  put('sessions/s1/serverState/navigation', {
    shipGalacticCoordinates: { aegis: '0000', quellon: '0000', shepherd: '0000' },
  });
}

beforeEach(resetFixture);

it('denies a new Hummingbird scout request while its home ship is in mutiny', async () => {
  mock.documents.get('sessions/s1')!.shipUnrest = { quellon: 8 };
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'scout-mutiny', entitlementId: 'hummingbird',
    targetCoordinate: '5143',
  }, 'explorer'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.has('sessions/s1/scoutRequests/scout-mutiny')).toBe(false);
});

it('refuses a scout request from a console a scout taxi carried into another part of a split fleet (#647)', async () => {
  // #647: the Explorer now stands aboard Shepherd in fleet-2; the Hummingbird entitlement is anchored on Quellon in fleet-1.
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-2';
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'quellon'], memberUids: ['wing', 'comms'],
    memberShipIds: { wing: 'aegis', comms: 'aegis' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['scientist', 'explorer'],
    memberShipIds: { scientist: 'shepherd', explorer: 'shepherd' } });

  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'scout-cross-part', entitlementId: 'hummingbird', targetCoordinate: '5143',
  }, 'explorer'))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/scoutRequests/scout-cross-part')).toBe(false);
});

it.each([
  ['wing', 'starlight', 'wing-commander', 'aegis'],
  ['explorer', 'hummingbird', 'quellon-explorer', 'quellon'],
  ['scientist', 'endeavour', 'shepherd-scientist', 'shepherd'],
  ['comms', 'comms-officer', 'comms-officer', 'aegis'],
] as const)('creates a pending request for the current %s entitlement only', async (uid, entitlementId, ownerRoleId, anchorShipId) => {
  const result = await requestScout.run(request({
    sessionId: 's1', requestId: `request-${uid}`, entitlementId, targetCoordinate: '5143',
  }, uid));

  expect(result).toMatchObject({
    status: 'requested', requestId: `request-${uid}`, sessionId: 's1', cycle: 2,
    entitlementId, ownerRoleId, anchorShipId, receivingShipId: anchorShipId, targetCoordinate: '5143',
  });
  const stored = mock.documents.get(`sessions/s1/scoutRequests/request-${uid}`);
  expect(stored).toMatchObject({
    status: 'requested', actorUid: uid, entitlementId, ownerRoleId, anchorShipId, receivingShipId: anchorShipId,
    targetCoordinate: '5143', cycle: 2, createdAt: 'server-time',
  });
  expect(stored).not.toHaveProperty('result');
  expect(stored).not.toHaveProperty('chartFact');
  expect(stored).not.toHaveProperty('fuelSpent');
  expect(stored).not.toHaveProperty('cadenceConsumed');
  expect(mock.documents.get('sessions/s1')).toMatchObject({ currentTurn: 2 });
  expect(mock.create).toHaveBeenCalledTimes(3);
  expect(mock.documents.get(`sessions/s1/scoutCadence/2-${entitlementId}`)).toMatchObject({
    sessionId: 's1', entitlementId, cycle: 2,
    scans: [{ requestId: `request-${uid}`, actorUid: uid }],
  });
});

it('requires the live Scientist station for a new Endeavour request and still replays an entitled receipt after station loss', async () => {
  const command = {
    sessionId: 's1', requestId: 'station-loss-scout', entitlementId: 'endeavour', targetCoordinate: '5143',
  };
  mock.documents.get('sessions/s1/players/scientist')!.activeConsoleRoleId = null;

  await expect(requestScout.run(request(command, 'scientist'))).rejects.toMatchObject({
    code: 'permission-denied',
    details: { commandError: 'station-selection-required' },
  });
  expect(mock.documents.has('sessions/s1/scoutRequests/station-loss-scout')).toBe(false);
  expect(mock.create).not.toHaveBeenCalled();

  resetFixture();
  await expect(requestScout.run(request(command, 'scientist'))).resolves.toMatchObject({ status: 'requested' });
  const writes = mock.create.mock.calls.length;
  mock.documents.get('sessions/s1/players/scientist')!.activeConsoleRoleId = null;

  await expect(requestScout.run(request(command, 'scientist'))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.create).toHaveBeenCalledTimes(writes);
});

// #651: the scout request's phase gate runs before its receipt; during a Wolf
// attack on one part of a split fleet it reads the spared part's open airspace.
function declareSplitAttack(targetGroupVesselIds: unknown): void {
  const now = Date.now();
  mock.documents.get('sessions/s1')!.turnPhase = {
    turn: 2, teamPhaseEndsAt: new Date(now - 60_000).toISOString(),
    openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', attackId: 'attack-1', turn: 2, airspaceLocked: true,
    targetGroupId: 'fleet-9', targetGroupVesselIds,
  });
}

it('requests a scout from the part of a split fleet a Wolf attack spares, and not from the attacked part (#651)', async () => {
  const command = { sessionId: 's1', requestId: 'spared-scout', entitlementId: 'endeavour', targetCoordinate: '5143' };
  declareSplitAttack(['aegis', 'quellon']);
  await expect(requestScout.run(request(command, 'scientist')))
    .resolves.toMatchObject({ status: 'requested', anchorShipId: 'shepherd', receivingShipId: 'shepherd' });

  declareSplitAttack(['shepherd']);
  await expect(requestScout.run(request({ ...command, requestId: 'held-scout' }, 'scientist')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Coordination Phase/) });
  expect(mock.documents.has('sessions/s1/scoutRequests/held-scout')).toBe(false);
});

it('binds a shuttle scan to its current docked receiving ship through later docking changes', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const dockings = session.shuttleDockings as { shuttleId: string; shipId: string; dockedAt: string }[];
  session.shuttleDockings = dockings.map((entry) => entry.shuttleId === 'endeavour'
    ? { ...entry, shipId: 'aegis' }
    : entry);
  const command = {
    sessionId: 's1', requestId: 'docked-receiver', entitlementId: 'endeavour', targetCoordinate: '5143',
  };
  await expect(requestScout.run(request(command, 'scientist'))).resolves.toMatchObject({
    anchorShipId: 'shepherd', receivingShipId: 'aegis',
  });
  expect(mock.documents.get('sessions/s1/scoutRequests/docked-receiver')).toMatchObject({
    anchorShipId: 'shepherd', receivingShipId: 'aegis',
  });
  session.shuttleDockings = dockings;
  await expect(requestScout.run(request(command, 'scientist'))).resolves.toMatchObject({
    status: 'replayed', receivingShipId: 'aegis',
  });
});

it('rejects a shuttle request without one valid parked receiving ship', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const dockings = session.shuttleDockings as { shuttleId: string; shipId: string; dockedAt: string }[];
  session.shuttleDockings = dockings.filter((entry) => entry.shuttleId !== 'endeavour');
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'undocked-scanner', entitlementId: 'endeavour', targetCoordinate: '5143',
  }, 'scientist'))).rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleDockings = [...dockings, { shuttleId: 'endeavour', shipId: 'aegis', dockedAt: 'duplicate' }];
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'ambiguous-scanner', entitlementId: 'endeavour', targetCoordinate: '5143',
  }, 'scientist'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.has('sessions/s1/scoutRequests/undocked-scanner')).toBe(false);
  expect(mock.documents.has('sessions/s1/scoutRequests/ambiguous-scanner')).toBe(false);
});

it('rejects an out-of-range Comms target before recording a pending request', async () => {
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'range-unresolved', entitlementId: 'comms-officer', targetCoordinate: '4888',
  }, 'comms'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.has('sessions/s1/scoutRequests/range-unresolved')).toBe(false);
  expect(mock.create).not.toHaveBeenCalled();
});

it('allows one Endeavour request at any printed range and consumes its cycle quota', async () => {
  const first = { sessionId: 's1', requestId: 'endeavour-far', entitlementId: 'endeavour', targetCoordinate: '4888' };
  await expect(requestScout.run(request(first, 'scientist'))).resolves.toMatchObject({
    status: 'requested', resolution: 'pending', targetCoordinate: '4888',
  });
  expect(mock.documents.get('sessions/s1/scoutRequests/endeavour-far')).toMatchObject({
    scan: { sourceId: 'endeavour', attempt: 1, range: 'unlimited', targetCoordinate: '4888' },
  });
  await expect(requestScout.run(request({ ...first, requestId: 'endeavour-extra', targetCoordinate: '5143' }, 'scientist')))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.has('sessions/s1/scoutRequests/endeavour-extra')).toBe(false);
});

it('binds limited scout ranges to the current private post-jump navigation authority', async () => {
  const navigation = mock.documents.get('sessions/s1/serverState/navigation')!;
  navigation.shipGalacticCoordinates = { aegis: '4888', quellon: '4888', shepherd: '0000' };
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'comms-stale-origin', entitlementId: 'comms-officer', targetCoordinate: '5143',
  }, 'comms'))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'hummingbird-stale-origin', entitlementId: 'hummingbird', targetCoordinate: '6931',
  }, 'explorer'))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'comms-current-origin', entitlementId: 'comms-officer', targetCoordinate: '0408',
  }, 'comms'))).resolves.toMatchObject({ status: 'requested', targetCoordinate: '0408' });
  expect(mock.documents.get('sessions/s1/scoutRequests/comms-current-origin')).toMatchObject({
    scan: { sourceId: 'comms-officer', originCoordinate: '4888', targetCoordinate: '0408', distance: 1 },
  });
  expect(mock.documents.has('sessions/s1/scoutRequests/comms-stale-origin')).toBe(false);
  expect(mock.documents.has('sessions/s1/scoutRequests/hummingbird-stale-origin')).toBe(false);
});

it('allows Starlight a second distinct scan only with current-cycle fuel proof', async () => {
  await requestScout.run(request({
    sessionId: 's1', requestId: 'starlight-first', entitlementId: 'starlight', targetCoordinate: '5143',
  }));
  const second = {
    sessionId: 's1', requestId: 'starlight-second', entitlementId: 'starlight', targetCoordinate: '9997',
  };
  await expect(requestScout.run(request(second))).rejects.toMatchObject({ code: 'failed-precondition' });
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleFuelled = { starlight: true };
  session.maintenanceCycles = {
    aegis: { step: 7, revision: 8, turn: 2, results: {}, charges: [], refuelled: ['starlight'] },
  };
  await expect(requestScout.run(request({ ...second, targetCoordinate: '5143' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(requestScout.run(request(second))).resolves.toMatchObject({ status: 'requested' });
  expect(mock.documents.get('sessions/s1/scoutRequests/starlight-second')).toMatchObject({
    scan: { sourceId: 'starlight', attempt: 2, firstTargetCoordinate: '5143', targetCoordinate: '9997' },
  });
  await expect(requestScout.run(request({ ...second, requestId: 'starlight-third', targetCoordinate: '1413' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('consumes the completed current-cycle Starlight fuel record exactly once', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleFuelled = { starlight: true };
  session.maintenanceCycles = { aegis: { step: 0, revision: 10, turn: 2,
    completedAt: '2026-10-01T20:00:00.000Z', results: {}, charges: [], refuelled: ['starlight'] } };
  await requestScout.run(request({ sessionId: 's1', requestId: 'complete-first', entitlementId: 'starlight', targetCoordinate: '5143' }));
  const second = { sessionId: 's1', requestId: 'complete-second', entitlementId: 'starlight', targetCoordinate: '9997' };
  await expect(requestScout.run(request(second))).resolves.toMatchObject({ status: 'requested' });
  const writes = mock.create.mock.calls.length;
  await expect(requestScout.run(request(second))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.create).toHaveBeenCalledTimes(writes);
  await expect(requestScout.run(request({ ...second, requestId: 'complete-third', targetCoordinate: '1413' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).toHaveBeenCalledTimes(writes);
});

it('fails closed when current navigation or cadence evidence is missing or malformed', async () => {
  mock.documents.delete('sessions/s1/serverState/navigation');
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'no-navigation', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  put('sessions/s1/serverState/navigation', {
    shipGalacticCoordinates: { aegis: '0000', quellon: '0000' },
  });
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'incomplete-navigation', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  put('sessions/s1/serverState/navigation', {
    shipGalacticCoordinates: { aegis: '0000', quellon: '0000', shepherd: '0000' },
  });
  put('sessions/s1/scoutCadence/2-starlight', {
    sessionId: 's1', entitlementId: 'starlight', cycle: 2, scans: [{ requestId: 'forged' }],
  });
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'bad-cadence', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).not.toHaveBeenCalled();
});

it('replays an identical caller-bound request without another write and rejects request-id reuse', async () => {
  const data = { sessionId: 's1', requestId: 'replay-one', entitlementId: 'starlight', targetCoordinate: '5143' };
  expect(await requestScout.run(request(data))).toMatchObject({ status: 'requested' });
  expect(await requestScout.run(request(data))).toMatchObject({ status: 'replayed' });
  expect(mock.create).toHaveBeenCalledTimes(3);

  await expect(requestScout.run(request({ ...data, targetCoordinate: '1413' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(requestScout.run(request({ ...data, entitlementId: 'hummingbird' }, 'explorer')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.create).toHaveBeenCalledTimes(3);
});

// #660 (0.6.0, 0.5.99 security review N10): the phase gate runs after the exact
// replay, so a request committed in Coordination still reads back once the
// airspace closes; a new request is refused.
it('replays an exact retry after the airspace closes, refuses a new request, and rejects ids already owned by another command', async () => {
  const data = { sessionId: 's1', requestId: 'phase-replay', entitlementId: 'starlight', targetCoordinate: '5143' };
  await requestScout.run(request(data));
  mock.documents.get('sessions/s1')!.turnPhase = { turn: 2, airspace: { state: 'restricted' } };
  await expect(requestScout.run(request(data))).resolves.toMatchObject({ status: 'replayed' });
  await expect(requestScout.run(request({ ...data, requestId: 'phase-new' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).toHaveBeenCalledTimes(3);

  resetFixture();
  put('sessions/s1/commandReceipts/foreign-command', {
    fingerprint: {
      action: 'transfer-shuttle-cargo', sessionId: 's1', requestId: 'foreign-command',
      actorUid: 'wing', instanceId: null, expectedRevision: null, payload: {},
    },
    result: {},
  });
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'foreign-command', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).not.toHaveBeenCalled();
});

it('rejects legacy M1 request-id ownership before creating a scout request', async () => {
  const requestId = 'scout-legacy-collision';
  put(`sessions/s1/setupMutationRequests/${requestId}`, { type: 'legacy-setup-command' });

  await expect(requestScout.run(request({
    sessionId: 's1', requestId, entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/scoutRequests/${requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/commandReceipts/${requestId}`)).toBe(false);
});

it.each([
  ['cross-entitlement', 'explorer', 'starlight'],
  ['wrong core seat', 'wing', 'starlight'],
  ['unassigned Comms replacement', 'comms', 'comms-officer'],
] as const)('fails closed on %s without creating a request', async (label, uid, entitlementId) => {
  if (label === 'wrong core seat') {
    mock.documents.get('sessions/s1/players/wing')!.seatId = 'admiral';
  }
  if (label === 'unassigned Comms replacement') {
    mock.documents.get('sessions/s1/players/comms')!.replacementRoleId = 'vip-host';
  }
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: `denied-${label.replaceAll(' ', '-')}`,
    entitlementId, targetCoordinate: '5143',
  }, uid))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.documents.size).toBe(6);
  expect(mock.create).not.toHaveBeenCalled();
});

it.each([
  ['closed lifecycle', (session: Fields) => { session.phase = 'debrief'; }],
  ['wrong action phase', (session: Fields) => { session.turnPhase = { turn: 2, airspace: { state: 'restricted' } }; }],
  ['missing phase clock', (session: Fields) => { delete session.turnPhase; }],
  ['stale phase turn', (session: Fields) => { session.turnPhase = { turn: 1, airspace: { state: 'lifted' } }; }],
  ['malformed current cycle', (session: Fields) => { session.currentTurn = 0; }],
] as const)('rejects a new request outside %s with no write', async (_label, mutate) => {
  mutate(mock.documents.get('sessions/s1')!);
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'phase-denied', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).not.toHaveBeenCalled();
});

it.each([
  ['disconnected', (player: Fields) => { player.connected = false; }],
  ['kicked', (player: Fields) => { player.kickedAt = 'kicked'; }],
  ['stale presence', (player: Fields) => { player.lastSeenAt = Timestamp.fromDate(new Date(0)); }],
] as const)('rejects %s actors without a write', async (_label, mutate) => {
  mutate(mock.documents.get('sessions/s1/players/wing')!);
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'inactive-actor', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.create).not.toHaveBeenCalled();
});

it.each([
  ['unknown target', { targetCoordinate: '9999' }],
  ['unknown entitlement', { entitlementId: 'pallas' }],
  ['extra result field', { chartFact: 'hidden fact' }],
] as const)('rejects %s before persistence', async (_label, patch) => {
  const data = {
    sessionId: 's1', requestId: 'bad-payload', entitlementId: 'starlight', targetCoordinate: '5143',
    ...patch,
  };
  await expect(requestScout.run(request(data))).rejects.toMatchObject({
    code: 'invalid-argument',
  });
  expect(mock.create).not.toHaveBeenCalled();
});

it('fails closed on malformed or mismatched session role and vessel rosters', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['wing-commander', 'wing-commander', 'shepherd-scientist'];
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'bad-role-roster', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  session.activeRoleIds = [...roleIds];
  session.activeVesselIds = [...vesselIds, 'wolf-ship'];
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'bad-vessel-roster', entitlementId: 'starlight', targetCoordinate: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.create).not.toHaveBeenCalled();
});

it('requires the requester and target fields and rejects unrecognized payload keys', async () => {
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'missing-target', entitlementId: 'starlight',
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'extra-field', entitlementId: 'starlight', targetCoordinate: '5143', origin: '0000',
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.create).not.toHaveBeenCalled();
});

// #660: a caller with no player record learns nothing about the session's
// lifecycle or action phase; the membership refusal comes first.
it.each([
  ['active gameplay', () => undefined],
  ['lobby', (session: Fields) => { session.phase = 'lobby'; delete session.currentTurn; delete session.turnPhase; }],
  ['debrief', (session: Fields) => { session.phase = 'debrief'; }],
  ['restricted airspace', (session: Fields) => { session.turnPhase = { turn: 2, airspace: { state: 'restricted' } }; }],
  ['malformed current cycle', (session: Fields) => { session.currentTurn = 0; }],
  ['unset rosters', (session: Fields) => { delete session.activeRoleIds; delete session.activeVesselIds; }],
  // #660 refusal-order N6: the pause, as the docking and Press tables have it.
  ['a pursuit emergency pause', (session: Fields) => { session.pursuitEmergencyWindow = pursuitWindow(); }],
] as const)('refuses a non-member the same way during %s, with no write (#660)', async (_label, mutate) => {
  mutate(mock.documents.get('sessions/s1')!);
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'outsider-scout', entitlementId: 'starlight', targetCoordinate: '5143',
  }, 'outsider'))).rejects.toMatchObject({
    code: 'permission-denied',
    message: 'Only a connected player may request scouting.',
  });
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #660 (0.6.0): a member whose console stands in another part of a split fleet
// hears the part refusal whatever the session's phase or pause; the phase and
// pause gates run after it, so they say nothing about the other part.
const PURSUIT_AWAITING_LINE = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
function pursuitWindow(status: 'awaiting-gm-decision' | 'offered' = 'awaiting-gm-decision'): Fields {
  return { type: 'pursuit-emergency-window', status, cycle: 2, openedAt: '2026-09-06T12:00:00.000Z' };
}
it.each([
  ['restricted airspace', (session: Fields) => { session.turnPhase = { turn: 2, airspace: { state: 'restricted' } }; }],
  ['debrief', (session: Fields) => { session.phase = 'debrief'; }],
  ['a pursuit emergency pause', (session: Fields) => { session.pursuitEmergencyWindow = pursuitWindow('offered'); }],
] as const)('refuses a console in another part of a split fleet with the part refusal during %s (#660)', async (_label, mutate) => {
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-2';
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'quellon'], memberUids: ['wing', 'comms'],
    memberShipIds: { wing: 'aegis', comms: 'aegis' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['scientist', 'explorer'],
    memberShipIds: { scientist: 'shepherd', explorer: 'shepherd' } });
  mutate(mock.documents.get('sessions/s1')!);

  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'scout-cross-part-phase', entitlementId: 'hummingbird', targetCoordinate: '5143',
  }, 'explorer'))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #660 (0.6.0, 0.5.99 security review N10): the pursuit emergency pause runs after
// the exact replay, so a request committed before the window opened reads back.
describe('requestScout pauses with the fleet for a pursuit emergency after its replay (#660)', () => {
  const scout = { sessionId: 's1', requestId: 'paused-scout', entitlementId: 'starlight', targetCoordinate: '5143' };

  it('replays a request committed before the pause opened exactly, writing nothing more', async () => {
    await expect(requestScout.run(request(scout))).resolves.toMatchObject({ status: 'requested' });
    const writes = mock.create.mock.calls.length + mock.set.mock.calls.length;
    mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = pursuitWindow();
    await expect(requestScout.run(request(scout))).resolves.toMatchObject({ status: 'replayed', requestId: 'paused-scout' });
    expect(mock.create.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
  });

  it('refuses a new request with the pause line, writing nothing', async () => {
    mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = pursuitWindow();
    await expect(requestScout.run(request({ ...scout, requestId: 'paused-new' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: PURSUIT_AWAITING_LINE,
    });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('still refuses another role\'s entitlement during the pause, writing nothing', async () => {
    mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = pursuitWindow();
    await expect(requestScout.run(request({ ...scout, requestId: 'paused-foreign' }, 'explorer')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

// #679 round 4: the stored airspace stays lifted after the Coordination deadline
// until the facilitator advances the cycle, so the server clock closes a new scout
// request. An exact replay of a request committed in time still replays.
describe('requestScout closes a new request with the Coordination deadline (#679)', () => {
  afterEach(() => vi.useRealTimers());
  const scout = { sessionId: 's1', requestId: 'timed-scout', entitlementId: 'starlight', targetCoordinate: '5143' };

  function clockAt(instant: string, timerPause?: Fields): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mock.documents.get('sessions/s1')!.turnPhase = {
      turn: 2, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      ...(timerPause ? { timerPause } : {}),
    };
  }

  it.each([
    ['exactly at the deadline', '2026-09-06T12:20:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-06T12:25:00.000Z'],
  ])('refuses a request that arrives %s without any write', async (_label, instant) => {
    clockAt(instant);
    await expect(requestScout.run(request({ ...scout, requestId: 'late-scout' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Scouting is only available during Coordination Phase.',
    });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('still refuses another role\'s entitlement after the deadline, writing nothing', async () => {
    clockAt('2026-09-06T12:25:00.000Z');
    await expect(requestScout.run(request({ ...scout, requestId: 'late-foreign' }, 'explorer')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('commits a millisecond before the deadline with every read before the first write, and replays it exactly after the deadline', async () => {
    clockAt('2026-09-06T12:19:59.999Z');
    await expect(requestScout.run(request(scout))).resolves.toMatchObject({ status: 'requested' });
    const firstWrite = Math.min(...mock.create.mock.invocationCallOrder, ...mock.set.mock.invocationCallOrder);
    expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);

    const writes = mock.create.mock.calls.length + mock.set.mock.calls.length;
    vi.setSystemTime(new Date('2026-09-06T12:25:00.000Z'));
    await expect(requestScout.run(request(scout))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.create.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
  });

  it('keeps a request open while a hold freezes time left past the old deadline', async () => {
    clockAt('2026-09-06T12:40:00.000Z', { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T12:15:00.000Z' });
    await expect(requestScout.run(request({ ...scout, requestId: 'held-scout' }))).resolves.toMatchObject({ status: 'requested' });
  });

  // Review R4-N1: a lifted phase with no readable clock, the shape stored before #679, is closed.
  it('refuses a request when the stored phase has no readable clock, writing nothing', async () => {
    mock.documents.get('sessions/s1')!.turnPhase = { turn: 2, airspace: { state: 'lifted' } };
    await expect(requestScout.run(request({ ...scout, requestId: 'clockless-scout' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Scouting is only available during Coordination Phase.',
    });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

// #681 round 3: the shared ship-action guard names the facilitator, like every other mutiny refusal.
it('tells the Explorer a mutinous home ship stays out of use until the facilitator installs a new captain', async () => {
  mock.documents.get('sessions/s1')!.shipUnrest = { quellon: 8 };
  await expect(requestScout.run(request({
    sessionId: 's1', requestId: 'scout-mutiny-copy', entitlementId: 'hummingbird', targetCoordinate: '5143',
  }, 'explorer'))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'This ship is in mutiny and stays out of use until the facilitator installs a new captain.' });
  expect(mock.documents.has('sessions/s1/scoutRequests/scout-mutiny-copy')).toBe(false);
});

// #660 (0.6.0) refusal display audit: the scout console cannot tell before it
// sends that its home ship is in mutiny, or that a target is out of range or its
// cycle's request is spent. Each refusal carries a taxonomy reason, so the
// console shows its own line and never the server's text.
describe('requestScout marks the refusals its console cannot foresee with a taxonomy reason (#660)', () => {
  it('marks a mutinous home ship', async () => {
    mock.documents.get('sessions/s1')!.shipUnrest = { quellon: 8 };
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'scout-mutiny-reason', entitlementId: 'hummingbird', targetCoordinate: '5143',
    }, 'explorer'))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'ship-in-mutiny' },
    });
    expect(mock.create).not.toHaveBeenCalled();
  });

  it('marks a target out of the scout\'s range', async () => {
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'scout-range-reason', entitlementId: 'comms-officer', targetCoordinate: '4888',
    }, 'comms'))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'scout-target-unavailable' },
    });
    expect(mock.create).not.toHaveBeenCalled();
  });

  it('marks a second request once the cycle\'s request is spent', async () => {
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'scout-spent-1', entitlementId: 'endeavour', targetCoordinate: '5143',
    }, 'scientist'))).resolves.toMatchObject({ status: 'requested' });
    const writes = mock.create.mock.calls.length + mock.set.mock.calls.length;
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'scout-spent-2', entitlementId: 'endeavour', targetCoordinate: '1413',
    }, 'scientist'))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'scout-target-unavailable' },
    });
    expect(mock.create.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
  });
});

// #660 round 2 (review N1, under #645): a scout shuttle docked with a ship in the
// other part of a split fleet records no request for its holder's part. The
// part refusal comes before any mutiny, phase or attack check on the other
// part's ship, so the holder learns nothing about that ship's state. An exact
// retry of a request committed before the split still replays.
describe('requestScout refuses a shuttle docked with another part of a split fleet before reading that ship (#660 N1)', () => {
  const SHUTTLE_SCOUT_AWAY =
    'Your shuttle is docked with another part of the fleet. It records scouting requests only while docked in your part of the fleet.';

  function splitWithStarlightParkedAtShepherd(): void {
    const session = mock.documents.get('sessions/s1')!;
    session.fleetPartitionRevision = 1;
    session.shuttleDockings = [
      { shuttleId: 'starlight', shipId: 'shepherd', dockedAt: 'now' },
      { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'now' },
      { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'now' },
    ];
    mock.documents.get('sessions/s1/players/wing')!.fleetGroupId = 'fleet-1';
    mock.documents.get('sessions/s1/players/comms')!.fleetGroupId = 'fleet-1';
    mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-1';
    mock.documents.get('sessions/s1/players/scientist')!.fleetGroupId = 'fleet-2';
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'quellon'], memberUids: ['wing', 'comms', 'explorer'],
      memberShipIds: { wing: 'aegis', comms: 'aegis', explorer: 'quellon' } });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['scientist'],
      memberShipIds: { scientist: 'shepherd' } });
  }

  const partRefusal = {
    code: 'permission-denied', message: SHUTTLE_SCOUT_AWAY,
    details: { commandError: 'unauthorized', reason: 'fleet-part-shuttle-away' },
  };

  it('refuses while the other part\'s ship is calm, writing nothing', async () => {
    splitWithStarlightParkedAtShepherd();
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'n1-calm', entitlementId: 'starlight', targetCoordinate: '5143',
    }))).rejects.toMatchObject(partRefusal);
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('refuses with the part refusal, not the mutiny line, while the other part\'s ship is in mutiny', async () => {
    splitWithStarlightParkedAtShepherd();
    mock.documents.get('sessions/s1')!.shipUnrest = { shepherd: 8 };
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'n1-mutiny', entitlementId: 'starlight', targetCoordinate: '5143',
    }))).rejects.toMatchObject(partRefusal);
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('refuses with the part refusal, not the phase line, while a Wolf attack holds the other part', async () => {
    splitWithStarlightParkedAtShepherd();
    declareSplitAttack(['shepherd']);
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'n1-attack', entitlementId: 'starlight', targetCoordinate: '5143',
    }))).rejects.toMatchObject(partRefusal);
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('still records a request from a shuttle docked in the holder\'s own part', async () => {
    splitWithStarlightParkedAtShepherd();
    const session = mock.documents.get('sessions/s1')!;
    session.shuttleDockings = (session.shuttleDockings as { shuttleId: string; shipId: string }[])
      .map(entry => entry.shuttleId === 'starlight' ? { ...entry, shipId: 'quellon' } : entry);
    await expect(requestScout.run(request({
      sessionId: 's1', requestId: 'n1-own-part', entitlementId: 'starlight', targetCoordinate: '5143',
    }))).resolves.toMatchObject({ status: 'requested', anchorShipId: 'aegis', receivingShipId: 'quellon' });
  });

  it('replays a request committed before the split exactly, and refuses a new one', async () => {
    const session = mock.documents.get('sessions/s1')!;
    session.shuttleDockings = (session.shuttleDockings as { shuttleId: string; shipId: string }[])
      .map(entry => entry.shuttleId === 'starlight' ? { ...entry, shipId: 'shepherd' } : entry);
    const data = { sessionId: 's1', requestId: 'n1-before-split', entitlementId: 'starlight', targetCoordinate: '5143' };
    await expect(requestScout.run(request(data))).resolves.toMatchObject({ status: 'requested', receivingShipId: 'shepherd' });
    splitWithStarlightParkedAtShepherd();
    const writes = mock.create.mock.calls.length + mock.set.mock.calls.length;
    await expect(requestScout.run(request(data))).resolves.toMatchObject({ status: 'replayed', receivingShipId: 'shepherd' });
    await expect(requestScout.run(request({ ...data, requestId: 'n1-after-split', targetCoordinate: '1413' })))
      .rejects.toMatchObject(partRefusal);
    expect(mock.create.mock.calls.length + mock.set.mock.calls.length).toBe(writes);
  });
});
