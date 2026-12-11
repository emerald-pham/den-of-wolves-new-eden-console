import { beforeEach, expect, it, vi } from 'vitest';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1)!, get: async () => snapshot(path) });
  const snapshot = (path: string) => ({ ...ref(path), ref: ref(path), exists: documents.has(path),
    data: () => documents.get(path), get: (field: string) => documents.get(path)?.[field] });
  /**
   * #669: with `options.firestoreSnapshotShape`, player and fleet-group collection reads return snapshots
   * shaped like the Admin SDK's: `id`, `ref`, `exists`, `data()` and `get()` live on the prototype, so a
   * spread copy of one keeps none of them.
   */
  const options = { firestoreSnapshotShape: false };
  class AdminSdkShapedSnapshot {
    readonly #path: string;
    constructor(path: string) { this.#path = path; }
    get id() { return this.#path.split('/').at(-1)!; }
    get ref() { return ref(this.#path); }
    get exists() { return documents.has(this.#path); }
    data() { return documents.get(this.#path); }
    get(field: string) { return documents.get(this.#path)?.[field]; }
  }
  const collectionSnapshot = (path: string) => options.firestoreSnapshotShape &&
    /^sessions\/[^/]+\/(players|fleetGroups)\/[^/]+$/.test(path) ? new AdminSdkShapedSnapshot(path) : snapshot(path);
  const writes = vi.fn();
  const reads = vi.fn();
  const transactions = vi.fn();
  const runTransaction = async (callback: (tx: unknown) => Promise<unknown>, options?: unknown) => {
    transactions(options);
    const queued: Array<[string, Fields]> = [];
    const result = await callback({ get: async (target: { path: string; collection?: boolean }) => {
      if (queued.length) throw new Error('Native Firestore forbids reads after writes');
      reads(target.path);
      return target.collection ? { docs: [...documents.keys()].filter(path => path.startsWith(`${target.path}/`) &&
        !path.slice(target.path.length + 1).includes('/')).map(collectionSnapshot) } : snapshot(target.path);
    }, set: (target: { path: string }, value: Fields) => queued.push([target.path, value]),
    update: (target: { path: string }, value: Fields) => queued.push([target.path, { ...documents.get(target.path), ...value }]),
    create: (target: { path: string }, value: Fields) => {
      if (target.path.includes('/fleetTaxiTransferAudits/')) {
        const invalidField = Object.entries(value).find(([, entry]) => entry === undefined)?.[0];
        if (invalidField) throw new Error(`Cannot use undefined as a Firestore value (found in field "${invalidField}")`);
      }
      if (documents.has(target.path)) throw new Error('already exists'); queued.push([target.path, value]);
    } });
    queued.forEach(([path, value]) => { writes(path, value); documents.set(path, value); });
    return result;
  };
  return { documents, options, writes, reads, transactions, db: { doc: ref, collection: (path: string) => ({ path, collection: true }), runTransaction } };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => '__delete-field__' },
  Timestamp: class { toMillis() { return Date.now(); } toDate() { return new Date(); } static now() { return new this(); } } }));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({ HttpsError: class extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}, onCall: (handler: (request: unknown) => unknown) => ({ run: handler }) }));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_: unknown, handler: unknown) => ({ run: handler }) }));
import * as callables from './index';
import { enterShuttleTransit, toPublicShuttleTransit, toShuttleTransitChain } from './shuttleTransit';
const calls = callables as unknown as { sendScoutTaxiCourier: { run: (request: unknown) => Promise<unknown> };
  sendScoutTaxiTransfer: { run: (request: unknown) => Promise<unknown> };
  readFleetGroupMessages: { run: (request: unknown) => Promise<unknown> };
  readFacilitatorFleetGroupNotes: { run: (request: unknown) => Promise<unknown> };
  sendFleetGroupMessage: { run: (request: unknown) => Promise<unknown> };
  requestScout: { run: (request: unknown) => Promise<unknown> };
  shareKnownSystemDetails: { run: (request: unknown) => Promise<unknown> };
  readFleetGroupNavigation: { run: (request: unknown) => Promise<unknown> } };
const data = { sessionId: 's1', requestId: 'taxi-1', shuttleId: 'hummingbird', targetShipId: 'aegis',
  text: 'Hold position.', expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2 };
const request = (value: Fields = data, uid = 'explorer') => ({ data: value, auth: { uid } });
const put = (path: string, value: Fields) => mock.documents.set(path, value);

beforeEach(() => {
  mock.documents.clear(); mock.writes.mockClear(); mock.reads.mockClear(); mock.transactions.mockClear();
  mock.options.firestoreSnapshotShape = false;
  put('sessions/s1', { phase: 'active', currentTurn: 3, chartId: 'A', chartSelectionLocked: true,
    activeRoleIds: ['wing-commander', 'quellon-explorer', 'shepherd-scientist'], activeVesselIds: ['aegis', 'quellon', 'shepherd'],
    fighterWingCounts: { 'fighter-wing-alpha': { count: 4, revision: 0 }, 'fighter-wing-bravo': { count: 0, revision: 0 } },
    turnPhase: { turn: 3, teamPhaseEndsAt: '2026-01-01T00:00:00Z', openAirspaceEndsAt: '2099-01-01T00:00:00Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: '2026-01-01T00:00:00Z' }],
    shuttleControl: { hummingbird: { shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer',
      ownerUid: 'explorer', holderUid: 'explorer', revision: 0 } } });
  put('sessions/s1/players/explorer', { role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'quellon-explorer', seatId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer', replacementRoleId: null });
  put('sessions/s1/players/wing', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander', replacementRoleId: null });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['wing'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon'], memberUids: ['explorer'] });
  put('sessions/s1/serverState/navigation', { revision: 2,
    shipGalacticCoordinates: { aegis: '0000', shepherd: '0000', quellon: '1413' }, pursuitGroups: { 'fleet-1': 2, 'fleet-2': 4 } });
});

const transferData = { sessionId: 's1', requestId: 'transfer-1', shuttleId: 'hummingbird', targetShipId: 'shepherd',
  expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1,
  expectedGroupId: 'fleet-2', payload: { kind: 'fuel', units: 2 } };

function seedSplitNavigation() {
  Object.assign(mock.documents.get('sessions/s1')!, { fleetPartitionRevision: 1 });
  Object.assign(mock.documents.get('sessions/s1')!, { shuttleDockings: [
    { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: '2026-01-01T00:00:00Z' },
    { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: '2026-01-01T00:00:00Z' },
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-01-01T00:00:00Z' },
  ] });
  put('sessions/s1/players/wing', { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'wing-commander' });
  put('sessions/s1/players/explorer', { role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'quellon-explorer', seatId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer' });
  put('sessions/s1/players/shepherd-player', { role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'shepherd-scientist' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['wing'], memberShipIds: { wing: 'aegis' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon', 'shepherd'],
    memberUids: ['explorer', 'shepherd-player'], memberShipIds: { explorer: 'quellon', 'shepherd-player': 'shepherd' } });
  put('sessions/s1/serverState/navigation', { revision: 2,
    shipGalacticCoordinates: { aegis: '0000', quellon: '0000', shepherd: '5143' },
    shipNavigationLogs: { aegis: [], quellon: [], shepherd: [] },
    scoutedCoordinatesByShip: { aegis: [], quellon: ['1413'], shepherd: [] },
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 4 } });
}

function seedPlayerTaxiScenario(targetCoordinate: string) {
  const session = mock.documents.get('sessions/s1')!;
  Object.assign(session, { fleetPartitionRevision: 1,
    maintenanceCycles: { aegis: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['starlight'] } },
    shuttleFuelled: { starlight: true }, shuttleDockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-01-01T00:00:00Z' },
      { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: '2026-01-01T00:00:00Z' },
      { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: '2026-01-01T00:00:00Z' },
    ],
    shuttleControl: {
      starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'wing', revision: 0 },
      hummingbird: { shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'explorer', holderUid: 'explorer', revision: 0 },
      endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'shepherd-player', holderUid: 'shepherd-player', revision: 0 },
    }, shipResources: {
      aegis: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12 },
      quellon: { ore: 0, fuel: 2, food: 10, water: 8, materials: 12 },
      shepherd: { ore: 0, fuel: 2, food: 10, water: 8, materials: 12 },
    },
  });
  put('sessions/s1/players/wing', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  put('sessions/s1/players/admiral', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral' });
  put('sessions/s1/players/explorer', { role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'quellon-explorer', seatId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer' });
  put('sessions/s1/players/shepherd-player', { role: 'player', connected: true, fleetGroupId: 'fleet-3',
    assignedRoleId: 'shepherd-scientist', seatId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['wing', 'admiral'],
    memberShipIds: { wing: 'aegis', admiral: 'aegis' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon'], memberUids: ['explorer'],
    memberShipIds: { explorer: 'quellon' } });
  put('sessions/s1/fleetGroups/fleet-3', { id: 'fleet-3', vesselIds: ['shepherd'], memberUids: ['shepherd-player'],
    memberShipIds: { 'shepherd-player': 'shepherd' } });
  put('sessions/s1/serverState/navigation', { revision: 2,
    shipGalacticCoordinates: { aegis: '1413', quellon: targetCoordinate, shepherd: '0000' },
    shipNavigationLogs: { aegis: [], quellon: [], shepherd: [] }, scoutedCoordinatesByShip: {},
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 4, 'fleet-3': 1 } });
}

it.each([['fuel',null],['players',null],['fuel',Number.MAX_SAFE_INTEGER],['players',Number.MAX_SAFE_INTEGER]] as const)('denies malformed or exhausted topology authority before a %s taxi can write (%s)',async(kind,revision)=>{
  seedPlayerTaxiScenario('1413');
  Object.assign(mock.documents.get('sessions/s1')!,{fleetPartitionRevision:revision});
  const before=structuredClone([...mock.documents.entries()]);
  await expect(calls.sendScoutTaxiTransfer.run(request({...transferData,shuttleId:'starlight',
    expectedGroupId:'fleet-1',expectedFleetPartitionRevision:revision??0,
    payload:kind==='fuel'?{kind,units:1}:{kind,playerUids:['admiral']}},'wing')))
    .rejects.toMatchObject({code:'failed-precondition'});
  expect(mock.writes).not.toHaveBeenCalled();expect([...mock.documents.entries()]).toEqual(before);
});

it('commits one legal passenger taxi with a Firestore-safe audit and exact replay', async () => {
  seedPlayerTaxiScenario('0000');
  const taxi = { sessionId: 's1', requestId: 'players-transfer-1', shuttleId: 'starlight', targetShipId: 'quellon',
    expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2,
    expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1',
    payload: { kind: 'players', playerUids: ['admiral'] } };
  const call = () => calls.sendScoutTaxiTransfer.run(request(taxi, 'wing'));
  expect(await call()).toMatchObject({ status: 'committed', requestId: taxi.requestId, kind: 'players',
    sourceGroupId: 'fleet-1', targetShipId: 'quellon', playerUids: ['admiral'], cycle: 3 });
  expect(mock.documents.get(`sessions/s1/fleetTaxiTransferAudits/${taxi.requestId}`)).toMatchObject({
    actorUid: 'wing', shuttleId: 'starlight', sourceGroupId: 'fleet-1', targetGroupId: 'fleet-2',
    payload: { kind: 'players', playerUids: ['admiral'] },
  });
  expect(mock.documents.get(`sessions/s1/fleetTaxiTransferAudits/${taxi.requestId}`)).not.toHaveProperty('sourceFuelRemaining');
  expect(mock.documents.get(`sessions/s1/fleetTaxiTransferAudits/${taxi.requestId}`)).not.toHaveProperty('targetFuelAfter');
  expect(mock.documents.get('sessions/s1/players/admiral')?.fleetGroupId).toBe('fleet-2');
  expect(mock.documents.get('sessions/s1')?.fleetPartitionRevision).toBe(2);
  mock.writes.mockClear();
  expect(await call()).toMatchObject({ status: 'replayed', requestId: taxi.requestId });
  expect(mock.writes).not.toHaveBeenCalled();
});

// #669: a passenger taxi moves members between parts and re-publishes every member's discovery projection.
// Each member keeps exactly the candidates their part (after the taxi) has found: the AEGIS part keeps the Ring
// the AEGIS found, and the Admiral, carried to the Quellon's part, does not take it along. Run with the Admin
// SDK's snapshot shape (where a spread copy has no `data()` or `ref`) and with the plain fake.
it.each([
  ['Admin SDK-shaped snapshots', true],
  ['plain fake snapshots', false],
])('keeps each part\'s own candidate reveals across a passenger taxi (%s)', async (_shape, adminShape) => {
  seedPlayerTaxiScenario('0000');
  mock.options.firestoreSnapshotShape = adminShape;
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { systemHistory: { aegis: { '6798': {
    coordinate: '6798', discovery: { id: 'aegis-ring-arrival', occurredAt: '2026-01-01T00:00:00.000Z' },
    candidateDiscovery: { id: 'aegis-ring-arrival', occurredAt: '2026-01-01T00:00:00.000Z',
      code: 'N', title: 'Ancient Jump Ring', source: 'arrival' },
    attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [] } } } });
  const taxi = { sessionId: 's1', requestId: 'players-transfer-reveals', shuttleId: 'starlight', targetShipId: 'quellon',
    expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2,
    expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1', payload: { kind: 'players', playerUids: ['admiral'] } };

  await expect(calls.sendScoutTaxiTransfer.run(request(taxi, 'wing'))).resolves.toMatchObject({ status: 'committed' });

  const reveals = (uid: string) => mock.documents.get(`sessions/s1/playerDiscoveries/${uid}`)?.candidateReveals;
  expect({ wing: reveals('wing'), admiral: reveals('admiral'), explorer: reveals('explorer'),
    'shepherd-player': reveals('shepherd-player') }).toEqual({
    wing: [{ code: 'N', title: 'Ancient Jump Ring' }], admiral: [], explorer: [], 'shepherd-player': [] });
});

it('denies an out-of-range passenger taxi without any write', async () => {
  seedPlayerTaxiScenario('9997');
  const taxi = { sessionId: 's1', requestId: 'players-transfer-out-of-range', shuttleId: 'starlight', targetShipId: 'quellon',
    expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2,
    expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1',
    payload: { kind: 'players', playerUids: ['admiral'] } };
  await expect(calls.sendScoutTaxiTransfer.run(request(taxi, 'wing'))).rejects.toThrow();
  expect(mock.writes).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/fleetTaxiTransferAudits/${taxi.requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/commandReceipts/${taxi.requestId}`)).toBe(false);
  expect(mock.documents.has('sessions/s1/scoutCadence/3-starlight')).toBe(false);
});

it('atomically taxis fuel only between current groups and reconciles an exact retry once', async () => {
  const session = mock.documents.get('sessions/s1')!;
  Object.assign(session, { fleetPartitionRevision: 1, maintenanceCycles: {
    quellon: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['hummingbird'] },
  }, shuttleFuelled: { hummingbird: true }, shipResources: {
    quellon: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12 },
    shepherd: { ore: 0, fuel: 1, food: 10, water: 8, materials: 12 },
  } });
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { shipGalacticCoordinates: {
    aegis: '0000', quellon: '0000', shepherd: '5143',
  } });
  const call = (value = transferData, uid = 'explorer') => calls.sendScoutTaxiTransfer.run(request(value, uid));
  expect(await call()).toMatchObject({ status: 'committed', requestId: 'transfer-1', kind: 'fuel',
    sourceGroupId: 'fleet-2', targetShipId: 'shepherd', units: 2, sourceFuelRemaining: 2 });
  expect(mock.documents.get('sessions/s1')!.shipResources).toMatchObject({ quellon: { fuel: 2 }, shepherd: { fuel: 3 } });
  expect(mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId).toBe('fleet-2');
  const committedWrites = mock.writes.mock.calls.length;
  mock.writes.mockClear();
  expect(await call()).toMatchObject({ status: 'replayed', requestId: 'transfer-1' });
  expect(mock.writes).not.toHaveBeenCalled();
  expect(committedWrites).toBeGreaterThan(0);
});

it('advances the vessel action revision of the two fuel-taxi ships only (#623)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  Object.assign(session, { fleetPartitionRevision: 1, maintenanceCycles: {
    quellon: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['hummingbird'] },
  }, shuttleFuelled: { hummingbird: true }, shipResources: {
    aegis: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12, securityTeams: 9 },
    quellon: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12, securityTeams: 2 },
    shepherd: { ore: 0, fuel: 1, food: 10, water: 8, materials: 12, securityTeams: 2 },
  }, vesselActionRevisions: { aegis: 9, quellon: 4, shepherd: 6 } });
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { shipGalacticCoordinates: {
    aegis: '0000', quellon: '0000', shepherd: '5143',
  } });

  expect(await calls.sendScoutTaxiTransfer.run(request(transferData, 'explorer')))
    .toMatchObject({ status: 'committed', kind: 'fuel' });

  // This fake stores an update's dotted paths as literal keys; fold them onto the map.
  const stored = mock.documents.get('sessions/s1')!;
  const revisions = { ...(stored.vesselActionRevisions as Fields), ...Object.fromEntries(Object.entries(stored)
    .filter(([key]) => key.startsWith('vesselActionRevisions.'))
    .map(([key, value]) => [key.slice('vesselActionRevisions.'.length), value])) };
  expect(revisions).toEqual({ aegis: 9, quellon: 5, shepherd: 7 });
});

it('taxis fuel between ships a Wolf attack spares, and holds a taxi into the attacked part (#651)', async () => {
  Object.assign(mock.documents.get('sessions/s1')!, { fleetPartitionRevision: 1, maintenanceCycles: {
    quellon: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['hummingbird'] },
  }, shuttleFuelled: { hummingbird: true }, shipResources: {
    quellon: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12 },
    shepherd: { ore: 0, fuel: 1, food: 10, water: 8, materials: 12 },
  } });
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { shipGalacticCoordinates: {
    aegis: '0000', quellon: '0000', shepherd: '5143',
  } });
  declareSplitAttack(['shepherd']);
  await expect(calls.sendScoutTaxiTransfer.run(request({ ...transferData, requestId: 'held-taxi' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();

  declareSplitAttack(['aegis']);
  await expect(calls.sendScoutTaxiTransfer.run(request(transferData)))
    .resolves.toMatchObject({ status: 'committed', kind: 'fuel', targetShipId: 'shepherd', units: 2 });
});

it.each([
  ['wrong actor', transferData, 'wing'],
  ['stale navigation', { ...transferData, expectedNavigationRevision: 1 }, 'explorer'],
  ['stale group revision', { ...transferData, expectedFleetPartitionRevision: 0 }, 'explorer'],
  ['injected origin', { ...transferData, originShipId: 'aegis' }, 'explorer'],
])('rejects taxi %s before any write', async (_label, data, uid) => {
  Object.assign(mock.documents.get('sessions/s1')!, { fleetPartitionRevision: 1, maintenanceCycles: {
    quellon: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['hummingbird'] },
  }, shuttleFuelled: { hummingbird: true }, shipResources: {
    quellon: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12 }, shepherd: { ore: 0, fuel: 1, food: 10, water: 8, materials: 12 },
  } });
  put('sessions/s1/players/wing', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { shipGalacticCoordinates: {
    aegis: '0000', quellon: '0000', shepherd: '0000',
  } });
  await expect(calls.sendScoutTaxiTransfer.run(request(data, uid))).rejects.toThrow();
  expect(mock.writes).not.toHaveBeenCalled();
});

// #666 risk review N11: the taxi's own navigation-revision check. The partition revision is current, so
// only a navigation revision behind the server's refuses, with its line; the current one commits.
it('refuses a taxi whose expected navigation revision is behind the server, with the navigation line, before any write', async () => {
  Object.assign(mock.documents.get('sessions/s1')!, { fleetPartitionRevision: 1, maintenanceCycles: {
    quellon: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['hummingbird'] },
  }, shuttleFuelled: { hummingbird: true }, shipResources: {
    quellon: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12 }, shepherd: { ore: 0, fuel: 1, food: 10, water: 8, materials: 12 },
  } });
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { shipGalacticCoordinates: {
    aegis: '0000', quellon: '0000', shepherd: '0000',
  } });
  await expect(calls.sendScoutTaxiTransfer.run(request({ ...transferData, requestId: 'nav-behind', expectedNavigationRevision: 1 })))
    .rejects.toMatchObject({ code: 'failed-precondition',
      message: 'Fleet membership or navigation changed; refresh before sending the taxi.' });
  expect(mock.writes).not.toHaveBeenCalled();
  await expect(calls.sendScoutTaxiTransfer.run(request(transferData)))
    .resolves.toMatchObject({ status: 'committed', kind: 'fuel', targetShipId: 'shepherd', units: 2 });
});

it('refuses a non-holder\'s first taxi transfer with the taxi-authority refusal it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; the step still refuses a non-holder.
  seedPlayerTaxiScenario('0000');
  // The Wing Commander still owns Starlight but has handed its control to a fleet-mate.
  (mock.documents.get('sessions/s1')!.shuttleControl as Record<string, Fields>).starlight!.holderUid = 'admiral';
  const taxi = { sessionId: 's1', requestId: 'non-holder-transfer', shuttleId: 'starlight', targetShipId: 'quellon',
    expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2,
    expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1', payload: { kind: 'fuel', units: 1 } };
  const before = structuredClone([...mock.documents.entries()]);
  await expect(calls.sendScoutTaxiTransfer.run(request(taxi, 'wing'))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: 'The current taxi owner, range, shuttle, or one-round-trip authority is unavailable.',
  });
  expect(mock.writes).not.toHaveBeenCalled();
  expect([...mock.documents.entries()]).toEqual(before);
});

it('refuses a non-holder\'s first courier with the taxi-authority refusal it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; the step still refuses a non-holder.
  // The Explorer still owns Hummingbird but its control is held by another player.
  (mock.documents.get('sessions/s1')!.shuttleControl as Record<string, Fields>).hummingbird!.holderUid = 'wing';
  const before = structuredClone([...mock.documents.entries()]);
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, requestId: 'non-holder-courier' }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: 'The current taxi owner, route, capacity or movement authority is unavailable. Refresh before retrying.',
  });
  expect(mock.writes).not.toHaveBeenCalled();
  expect([...mock.documents.entries()]).toEqual(before);
});

it('shares only scanned systems into current-group private ship projections and retries once', async () => {
  seedSplitNavigation();
  const requestData = { sessionId: 's1', requestId: 'share-1', expectedGroupId: 'fleet-2',
    expectedNavigationRevision: 2, coordinate: '1413', recipientShipIds: ['shepherd'] };
  expect(await calls.shareKnownSystemDetails.run(request(requestData))).toMatchObject({
    status: 'committed', groupId: 'fleet-2', coordinate: '1413', recipientShipIds: ['shepherd'], navigationRevision: 3,
  });
  expect(mock.documents.get('sessions/s1/serverState/navigation')?.scoutedCoordinatesByShip).toMatchObject({
    quellon: ['1413'], shepherd: ['1413'],
  });
  expect(mock.documents.get('sessions/s1/playerDiscoveries/shepherd-player')?.knownCoordinates).toContain('1413');
  expect(mock.documents.get('sessions/s1/fleetGroupShareAudits/share-1')).toMatchObject({
    actorUid: 'explorer', senderShipId: 'quellon', groupId: 'fleet-2', coordinate: '1413', recipientShipIds: ['shepherd'],
  });
  mock.writes.mockClear();
  expect(await calls.shareKnownSystemDetails.run(request(requestData))).toMatchObject({ status: 'committed', requestId: 'share-1' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it.each([
  ['foreign recipient', { recipientShipIds: ['aegis'] }],
  ['invented coordinate', { coordinate: '5143' }],
  ['stale navigation', { expectedNavigationRevision: 1 }],
])('denies known-system share with %s before any write', async (_label, changes) => {
  seedSplitNavigation();
  await expect(calls.shareKnownSystemDetails.run(request({ sessionId: 's1', requestId: 'share-denied',
    expectedGroupId: 'fleet-2', expectedNavigationRevision: 2, coordinate: '1413', recipientShipIds: ['shepherd'], ...changes })))
    .rejects.toThrow();
  expect(mock.writes).not.toHaveBeenCalled();
});

it('returns server-current ships and docked shuttle hosts only for the requesting fleet group', async () => {
  seedSplitNavigation();
  const call = (expectedGroupId = 'fleet-2') => calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-1',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId }));
  const reply = await call() as { groupId: string; ships: readonly { shipId: string; coordinate: string }[];
    dockedShuttles: readonly Record<string, unknown>[]; dockedFighterWings: readonly Record<string, unknown>[] };
  expect(reply.groupId).toBe('fleet-2');
  expect(reply.ships).toEqual([
    { shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' },
    { shipId: 'shepherd', fleetGroupId: 'fleet-2', coordinate: '5143' },
  ]);
  expect(reply.dockedShuttles).toEqual([
    { shuttleId: 'hummingbird', fleetGroupId: 'fleet-2', hostShipId: 'quellon' },
    { shuttleId: 'endeavour', fleetGroupId: 'fleet-2', hostShipId: 'shepherd' },
  ]);
  expect(reply.dockedShuttles.every(shuttle => Object.keys(shuttle).sort().join(',') ===
    'fleetGroupId,hostShipId,shuttleId')).toBe(true);
  expect(reply.dockedFighterWings).toEqual([]);
  expect(JSON.stringify(reply)).not.toContain('aegis');
  mock.writes.mockClear();
  await expect(call('fleet-1')).rejects.toMatchObject({ code: 'permission-denied' });
  // A current member's foreign-group attempt is charged to its own private bucket only.
  expect(mock.writes.mock.calls.map(([path]) => path)).toEqual([
    expect.stringMatching(/^sessions\/s1\/serverState\/callableRateLimit-[0-9a-f]{64}$/),
  ]);
  const aegisMember = await calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-aegis',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1' }, 'wing')) as {
      dockedFighterWings: readonly Record<string, unknown>[] };
  expect(aegisMember.dockedFighterWings).toEqual([
    { wingId: 'fighter-wing-alpha', fleetGroupId: 'fleet-1', hostShipId: 'aegis' },
  ]);
  expect(aegisMember.dockedFighterWings.every(wing => Object.keys(wing).sort().join(',') ===
    'fleetGroupId,hostShipId,wingId')).toBe(true);
});

it('bounds an automatic navigation poll loop per member while a same-network neighbour keeps its plot', async () => {
  seedSplitNavigation();
  const poll = (uid: string, index: number) => calls.readFleetGroupNavigation.run({
    data: { sessionId: 's1', requestId: `nav-poll-${uid}-${index}`, expectedNavigationRevision: 2,
      expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-2' },
    auth: { uid }, rawRequest: { ip: '198.51.100.25' } });
  // One identity on three devices: twelve timed five-second samples each plus thirty
  // identity-change refreshes each in one busy minute (126), with margin to 180.
  for (let index = 0; index < 180; index += 1) {
    await expect(poll('explorer', index)).resolves.toMatchObject({ groupId: 'fleet-2' });
  }
  await expect(poll('explorer', 180)).rejects.toMatchObject({ code: 'resource-exhausted' });
  await expect(poll('shepherd-player', 0)).resolves.toMatchObject({ groupId: 'fleet-2' });
});

it('creates no navigation rate bucket for a caller outside the session', async () => {
  seedSplitNavigation();
  await expect(calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-stranger',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-2' }, 'stranger')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it('denies a caller outside the session from a plain membership read without opening a transaction', async () => {
  seedSplitNavigation();
  await expect(calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-stranger-read',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-2' }, 'stranger')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.transactions).not.toHaveBeenCalled();
  expect(mock.writes).not.toHaveBeenCalled();
});

it('suppresses a stale group docking while the latest server movement row says in transit', async () => {
  seedSplitNavigation();
  put('sessions/s1/shuttleDepartures/hummingbird', { status: 'in-transit', fleetGroupId: 'fleet-1' });
  const navigation = await calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-transit',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-2' })) as {
      dockedShuttles: readonly Record<string, unknown>[]; transits: readonly Record<string, unknown>[];
    };
  expect(navigation.dockedShuttles.some(shuttle => shuttle.shuttleId === 'hummingbird')).toBe(false);
  expect(navigation.transits.some(transit => transit.shuttleId === 'hummingbird')).toBe(false);
  expect(navigation.dockedShuttles.map(shuttle => shuttle.shuttleId)).toEqual(['endeavour']);
});

// #645: the courier note names the ship it came from by its printed name, never its internal id.
it('writes the courier note from the ship by its printed name', async () => {
  await calls.sendScoutTaxiCourier.run(request());
  const notes = mock.documents.get('sessions/s1/fleetGroupMessages/fleet-1') as { messages: { text: string }[] };
  expect(notes.messages.map(message => message.text)).toEqual(['Scout taxi from Quellon: Hold position.']);
});

it('delivers one separate courier note and consumes exactly one shared scouting attempt', async () => {
  const beforeSession = structuredClone(mock.documents.get('sessions/s1'));
  const beforeNavigation = structuredClone(mock.documents.get('sessions/s1/serverState/navigation'));
  expect(await calls.sendScoutTaxiCourier.run(request())).toEqual({ status: 'committed', requestId: 'taxi-1',
    shuttleId: 'hummingbird', targetShipId: 'aegis', cycle: 3 });
  const notes = mock.documents.get('sessions/s1/fleetGroupMessages/fleet-1')!;
  expect(notes).toMatchObject({ groupId: 'fleet-1', messages: [{ id: 'taxi-1', text: 'Scout taxi from Quellon: Hold position.' }] });
  expect(mock.documents.get('sessions/s1/scoutCadence/3-hummingbird')).toMatchObject({ scans: [{ requestId: 'taxi-1', actorUid: 'explorer' }] });
  expect(mock.documents.has('sessions/s1/scoutRequests/taxi-1')).toBe(false);
  expect(mock.documents.get('sessions/s1')).toEqual(beforeSession);
  expect(mock.documents.get('sessions/s1/serverState/navigation')).toEqual(beforeNavigation);
  expect(mock.documents.get('sessions/s1/players/explorer')?.fleetGroupId).toBe('fleet-2');
  expect(await calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'wing'))).toMatchObject({ messages: [{ id: 'taxi-1' }] });
  await expect(calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(calls.sendFleetGroupMessage.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1', requestId: 'ordinary-cross', text: 'Forbidden' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

// #651: a Wolf attack on one part of a split fleet restricts the one session
// airspace; scout taxi work between spared ships keeps their open airspace.
function declareSplitAttack(targetGroupVesselIds: unknown): void {
  (mock.documents.get('sessions/s1')!.turnPhase as Fields).airspace =
    { state: 'restricted', tickerActive: true, pressAccess: false };
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', attackId: 'attack-1', turn: 3, airspaceLocked: true,
    targetGroupId: 'fleet-9', targetGroupVesselIds,
  });
}

it('delivers a courier between ships a Wolf attack spares, and holds one that touches the attacked part (#651)', async () => {
  for (const [requestId, part] of [['held-target', ['aegis']], ['held-source', ['quellon']]] as const) {
    declareSplitAttack(part);
    await expect(calls.sendScoutTaxiCourier.run(request({ ...data, requestId })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Coordination Phase/) });
    expect(mock.writes).not.toHaveBeenCalled();
  }

  declareSplitAttack(['dione']);
  await expect(calls.sendScoutTaxiCourier.run(request())).resolves.toMatchObject({ status: 'committed', targetShipId: 'aegis' });
});

it('replays the exact courier once without consuming capacity or adding notes again', async () => {
  await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  expect(await calls.sendScoutTaxiCourier.run(request())).toMatchObject({ status: 'replayed', requestId: 'taxi-1' });
  expect(mock.writes).not.toHaveBeenCalled();
  // #660 NB4: the collision is refused by the receipt with its own line, not by any later check.
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, text: 'Changed note.' }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'This scout taxi courier request id is bound to a different command.' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it('blocks scouting after a courier consumes its attempt', async () => {
  await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  await expect(calls.requestScout.run(request({ sessionId: 's1', requestId: 'scan-after-taxi', entitlementId: 'hummingbird', targetCoordinate: '5143' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// #660 NB4: each row names its refusal. Stale authority is the taxi-authority line; a shuttle that
// carries no courier, or a client-supplied group or coordinate, fails the request shape.
const STALE_TAXI_AUTHORITY = { code: 'failed-precondition',
  message: 'The current taxi owner, route, capacity or movement authority is unavailable. Refresh before retrying.' };
const INVALID_COURIER_REQUEST = { code: 'invalid-argument', message: 'Invalid scout taxi courier request.' };
it.each<[Fields, Fields]>([
  [{ expectedCycle: 2 }, STALE_TAXI_AUTHORITY], [{ expectedControlRevision: 1 }, STALE_TAXI_AUTHORITY],
  [{ expectedNavigationRevision: 1 }, STALE_TAXI_AUTHORITY], [{ targetShipId: 'quellon' }, STALE_TAXI_AUTHORITY],
  [{ shuttleId: 'endeavour' }, INVALID_COURIER_REQUEST], [{ targetGroupId: 'fleet-1' }, INVALID_COURIER_REQUEST],
  [{ targetCoordinate: '0000' }, INVALID_COURIER_REQUEST],
])('rejects stale or client-supplied taxi authority without any write: %j', async (changes, refusal) => {
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, ...changes }))).rejects.toMatchObject(refusal);
  expect(mock.writes).not.toHaveBeenCalled();
});

// #666 risk review N11: the same-cycle cadence. A Hummingbird courier is the scout's one action this
// cycle, so a second courier under a new request id is refused with nothing written.
it('refuses a second Hummingbird courier in the same cycle under a new request id, before any write', async () => {
  await expect(calls.sendScoutTaxiCourier.run(request())).resolves.toMatchObject({ status: 'committed' });
  mock.writes.mockClear();
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, requestId: 'taxi-2' }))).rejects.toMatchObject(STALE_TAXI_AUTHORITY);
  expect(mock.writes).not.toHaveBeenCalled();
});

// #660 NB4: each denial names its refusal.
const COURIER_DENIALS: Readonly<Record<string, Fields>> = {
  'other-holder': STALE_TAXI_AUTHORITY,
  'wrong-role': STALE_TAXI_AUTHORITY,
  kicked: { code: 'permission-denied', message: 'A connected scout owner is required.' },
  disconnected: { code: 'permission-denied', message: 'A connected scout owner is required.' },
  'closed-airspace': { code: 'failed-precondition', message: 'Scouting is only available during Coordination Phase.' },
  'out-of-range': STALE_TAXI_AUTHORITY,
  'in-transit': STALE_TAXI_AUTHORITY,
  'malformed-notes': { code: 'failed-precondition', message: 'Current group notes are malformed.' },
};
// 660-681 review N6: "kicked" sets a kick record on a still-connected player, so it proves the kick
// path; "disconnected" keeps the path the row used to prove.
it.each(['other-holder', 'wrong-role', 'kicked', 'disconnected', 'closed-airspace', 'out-of-range', 'in-transit',
  'malformed-notes'])(
'denies %s before delivery, attempt consumption or any mutation', async reason => {
  const session = mock.documents.get('sessions/s1')!;
  const player = mock.documents.get('sessions/s1/players/explorer')!;
  if (reason === 'other-holder') (session.shuttleControl as Record<string, Fields>).hummingbird!.holderUid = 'wing';
  if (reason === 'wrong-role') player.replacementRoleId = 'comms-officer';
  if (reason === 'kicked') { player.kickedAt = 'kicked'; expect(player.connected).toBe(true); }
  if (reason === 'disconnected') player.connected = false;
  if (reason === 'closed-airspace') (session.turnPhase as Fields).airspace = { state: 'restricted' };
  if (reason === 'out-of-range') (mock.documents.get('sessions/s1/serverState/navigation')!.shipGalacticCoordinates as Fields).aegis = '4888';
  if (reason === 'in-transit') put('sessions/s1/shuttleDepartures/hummingbird', { status: 'in-transit' });
  if (reason === 'malformed-notes') put('sessions/s1/fleetGroupMessages/fleet-1', { groupId: 'fleet-1', messages: [{ privateCards: ['secret'] }] });
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject(COURIER_DENIALS[reason]!);
  expect(mock.writes).not.toHaveBeenCalled();
});

// #660 NB4: moving only the player document trips the fleet-group consistency refusal, not the audience
// rule this row names. The row keeps that check, with its line, and then moves the actor out of the
// audience as a taxi transfer or repartition does (both groups rewritten), so the saved visit refuses.
it('rechecks current actor and membership even for a prior courier receipt', async () => {
  await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  await expect(calls.sendScoutTaxiCourier.run(request(data, 'wing'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'This scout taxi courier request belongs to a different actor.' });
  mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-1';
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'The stored fleet-group authority is incomplete or mismatched; pursuit cannot advance.' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['wing', 'explorer'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon'], memberUids: [] });
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'The saved courier visit is incomplete or conflicts with current authority.' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it.each(['aegis', 'quellon'])('denies a destroyed courier endpoint %s with zero writes', async shipId => {
  mock.documents.get('sessions/s1')!.shipDamage = { [shipId]: { destroyed: true, damagedSystemIds: [] } };
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it('reconciles a committed prior cycle without redelivery or revealing its audience', async () => {
  await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  mock.documents.get('sessions/s1')!.currentTurn = 4;
  mock.documents.get('sessions/s1/serverState/navigation')!.revision = 3;
  expect(await calls.sendScoutTaxiCourier.run(request({ ...data, reconcileOnly: true }))).toEqual({
    status: 'replayed', requestId: 'taxi-1', shuttleId: 'hummingbird', targetShipId: 'aegis', cycle: 3 });
  expect(mock.writes).not.toHaveBeenCalled();
});

it('confirms an obsolete uncommitted request was not delivered without creating it', async () => {
  mock.documents.get('sessions/s1')!.currentTurn = 4;
  expect(await calls.sendScoutTaxiCourier.run(request({ ...data, reconcileOnly: true }))).toEqual({
    status: 'not-delivered', requestId: 'taxi-1', shuttleId: 'hummingbird', targetShipId: 'aegis', cycle: 3 });
  expect(mock.writes).not.toHaveBeenCalled();
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it('never clears an uncertain request while its delivery authority could still commit', async () => {
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, reconcileOnly: true }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// #660 NB4: as above, the player-document-only move is the consistency refusal, kept with its line; the
// consistent move out of the audience is refused by the saved visit with the reconcile's own line.
it('denies reconciliation after the actor leaves the original audience', async () => {
  await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  mock.documents.get('sessions/s1')!.currentTurn = 4;
  mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-1';
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, reconcileOnly: true }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: 'The stored fleet-group authority is incomplete or mismatched; pursuit cannot advance.' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['wing', 'explorer'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon'], memberUids: [] });
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, reconcileOnly: true }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The prior courier cannot be reconciled in this audience.' });
  expect(mock.writes).not.toHaveBeenCalled();
});

it.each([{ expectedCycle: 4 }, { expectedNavigationRevision: 3 }, { expectedControlRevision: 1 }])(
  'does not confirm a future authority request as permanently undelivered: %j', async changes => {
    await expect(calls.sendScoutTaxiCourier.run(request({ ...data, ...changes, reconcileOnly: true })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.writes).not.toHaveBeenCalled();
  });

// #654: a member who joined mid-split with no role waits in a holding area. The
// server keeps them in fleet-1 only as a holding place, so they read no part's plot.
it('gives a member held for placement mid-split no part\'s fleet plot (#654)', async () => {
  seedSplitNavigation();
  put('sessions/s1/players/newcomer', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['wing', 'newcomer'],
    memberShipIds: { wing: 'aegis' } });

  await expect(calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-held',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1' }, 'newcomer')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-wing',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-1' }, 'wing')))
    .resolves.toMatchObject({ groupId: 'fleet-1' });
});

// SF1 (risk review 2): the facilitator's record holds no role, seat or console
// (GMs act through gmInstances), but the facilitator is no newcomer waiting for
// placement. While the fleet is split they keep the notes of the group their
// record sits in, as on main; a held newcomer in that group is still refused.
it('lets the facilitator read and send their own group\'s notes while split, and still refuses a held newcomer', async () => {
  seedSplitNavigation();
  put('sessions/s1/players/gm', { role: 'gm', connected: true, fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/newcomer', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm', 'wing', 'newcomer'],
    memberShipIds: { wing: 'aegis' } });

  await expect(calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'gm')))
    .resolves.toEqual({ groupId: 'fleet-1', messages: [] });
  await expect(calls.sendFleetGroupMessage.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1',
    requestId: 'gm-note-1', text: 'Facilitator: hold at the jump point.' }, 'gm')))
    .resolves.toMatchObject({ status: 'committed', groupId: 'fleet-1', messageId: 'gm-note-1' });
  await expect(calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'wing')))
    .resolves.toMatchObject({ messages: [{ id: 'gm-note-1', actorUid: 'gm' }] });

  await expect(calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'newcomer')))
    .rejects.toMatchObject({ code: 'permission-denied',
      message: 'Group notes open once the facilitator gives you a role in your part of the fleet.' });
  await expect(calls.sendFleetGroupMessage.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1',
    requestId: 'held-note-1', text: 'Hello?' }, 'newcomer'))).rejects.toMatchObject({ code: 'permission-denied' });
});

// #620: while the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet). Facilitators are not players and stand at
// every table, so the facilitator reads each part's group notes, read-only.
function seedFacilitatorPartNotes() {
  seedSplitNavigation();
  put('sessions/s1/players/gm', { role: 'gm', connected: true, fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm', 'wing'],
    memberShipIds: { wing: 'aegis' } });
  put('sessions/s1/gmInstances/gm-1', { uid: 'gm', connected: true, lastSeenAt: new Date() });
  put('sessions/s1/fleetGroupMessages/fleet-1', { groupId: 'fleet-1', messages: [
    { id: 'note-aegis', actorUid: 'wing', text: 'AEGIS holds at the jump point.', sentAt: '2026-01-01T00:01:00.000Z' }] });
  put('sessions/s1/fleetGroupMessages/fleet-2', { groupId: 'fleet-2', messages: [
    { id: 'note-quellon', actorUid: 'explorer', text: 'Quellon scans 5143 next.', sentAt: '2026-01-01T00:02:00.000Z' }] });
}

it('gives the facilitator every part\'s group notes, each under its own ships, and writes nothing (#620)', async () => {
  seedFacilitatorPartNotes();
  await expect(calls.readFacilitatorFleetGroupNotes.run(request({ sessionId: 's1', instanceId: 'gm-1' }, 'gm')))
    .resolves.toEqual({ parts: [
      { groupId: 'fleet-1', shipIds: ['aegis'], messages: [
        { id: 'note-aegis', actorUid: 'wing', text: 'AEGIS holds at the jump point.', sentAt: '2026-01-01T00:01:00.000Z' }] },
      { groupId: 'fleet-2', shipIds: ['quellon', 'shepherd'], messages: [
        { id: 'note-quellon', actorUid: 'explorer', text: 'Quellon scans 5143 next.', sentAt: '2026-01-01T00:02:00.000Z' }] },
    ] });
  expect(mock.writes).not.toHaveBeenCalled();
});

it.each([
  ['a crew member', 'wing', { sessionId: 's1', instanceId: 'gm-1' }],
  ['a facilitator presenting another facilitator\'s connection', 'gm', { sessionId: 's1', instanceId: 'gm-other' }],
] as const)('refuses %s every part\'s notes before reading any part (#620)', async (_label, uid, payload) => {
  seedFacilitatorPartNotes();
  put('sessions/s1/gmInstances/gm-other', { uid: 'someone-else', connected: true, lastSeenAt: new Date() });
  await expect(calls.readFacilitatorFleetGroupNotes.run(request(payload, uid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.reads.mock.calls.map(([path]) => path).filter(path =>
    String(path).includes('fleetGroupMessages') || String(path).endsWith('/fleetGroups') || String(path).endsWith('/players')))
    .toEqual([]);
});

it('gives the facilitator a merged part\'s earlier notes with its own, oldest first (#620 review 8 N6)', async () => {
  seedFacilitatorPartNotes();
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm', 'wing'],
    memberShipIds: { wing: 'aegis' }, mergedGroupIds: ['fleet-3'] });
  put('sessions/s1/fleetGroupMessages/fleet-3', { groupId: 'fleet-3', messages: [
    { id: 'note-earlier', actorUid: 'wing', text: 'Before the merge.', sentAt: '2026-01-01T00:00:30.000Z' }] });
  const reply = await calls.readFacilitatorFleetGroupNotes.run(request({ sessionId: 's1', instanceId: 'gm-1' }, 'gm')) as {
    parts: Array<{ groupId: string; messages: Array<{ id: string }> }> };
  expect(reply.parts[0]).toMatchObject({ groupId: 'fleet-1' });
  expect(reply.parts[0]!.messages.map(note => note.id)).toEqual(['note-earlier', 'note-aegis']);
});

// Review 8 N7: one part's damaged notes are marked unavailable; the other parts still show.
it('marks only the part whose stored notes are malformed as unavailable (#620 review 8 N7)', async () => {
  seedFacilitatorPartNotes();
  put('sessions/s1/fleetGroupMessages/fleet-2', { groupId: 'fleet-2', messages: 'not a list' });
  await expect(calls.readFacilitatorFleetGroupNotes.run(request({ sessionId: 's1', instanceId: 'gm-1' }, 'gm')))
    .resolves.toEqual({ parts: [
      { groupId: 'fleet-1', shipIds: ['aegis'], messages: [
        { id: 'note-aegis', actorUid: 'wing', text: 'AEGIS holds at the jump point.', sentAt: '2026-01-01T00:01:00.000Z' }] },
      { groupId: 'fleet-2', shipIds: ['quellon', 'shepherd'], messages: [], notesUnavailable: true },
    ] });
});

// Review 8 N4: during a split-fleet ruling pause the facilitator still reads the notes they rule on.
it('gives the facilitator every part\'s notes during a split-fleet ruling pause (#620 review 8 N4)', async () => {
  seedFacilitatorPartNotes();
  Object.assign(mock.documents.get('sessions/s1')!, { pursuitEmergencyWindow: {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3, openedAt: '2026-09-06T12:10:07.000Z' } });
  await expect(calls.readFacilitatorFleetGroupNotes.run(request({ sessionId: 's1', instanceId: 'gm-1' }, 'gm')))
    .resolves.toMatchObject({ parts: [{ groupId: 'fleet-1' }, { groupId: 'fleet-2' }] });
});

// Review 8 N8 (#660): a missing session is refused exactly as a crew member is,
// so the refusal never tells anyone whether a session exists.
it('refuses a missing session exactly as it refuses a crew member every part\'s notes (#660)', async () => {
  seedFacilitatorPartNotes();
  const crew = await calls.readFacilitatorFleetGroupNotes.run(request({ sessionId: 's1', instanceId: 'gm-1' }, 'wing'))
    .catch((error: unknown) => error);
  const missing = await calls.readFacilitatorFleetGroupNotes.run(
    request({ sessionId: 'nowhere', instanceId: 'gm-1' }, 'stranger')).catch((error: unknown) => error);
  expect(missing).toMatchObject({ code: 'permission-denied' });
  expect((missing as Error).message).toBe((crew as Error).message);
});

// #623 (capy F2/F3): every member browser samples this plot every five seconds.
// The read commits nothing, so it must take no locks on the session root and
// every player record, which made concurrent writers wait at a full table.
it('samples the fleet plot in a read-only transaction', async () => {
  seedSplitNavigation();
  mock.transactions.mockClear();
  await calls.readFleetGroupNavigation.run(request({ sessionId: 's1', requestId: 'nav-read-only',
    expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId: 'fleet-2' }));
  expect(mock.transactions.mock.calls.at(-1)).toEqual([{ readOnly: true }]);
});

// #645 R2-S2: an ended role (dead and awaiting a re-role, or the Wolf Commander) no longer serves a
// part of the fleet. Their record keeps the group pointer and their berth stays as a trace, but the
// plot gives them no ship position, shuttle transit, docking or fighter wing. Crew still get the plot.
function seedEndedRoles() {
  seedSplitNavigation();
  put('sessions/s1/players/wc', { role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null,
    seatId: null, activeConsoleRoleId: null });
  put('sessions/s1/players/dead', { role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'quellon-explorer', replacementRoleId: null, replacementStatus: 'awaiting-re-role',
    seatId: null, activeConsoleRoleId: null });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['wing', 'wc'],
    memberShipIds: { wing: 'aegis', wc: 'aegis' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon', 'shepherd'],
    memberUids: ['explorer', 'shepherd-player', 'dead'],
    memberShipIds: { explorer: 'quellon', 'shepherd-player': 'shepherd', dead: 'quellon' } });
  // The Hummingbird is in flight from the Quellon to the Shepherd, so the part's plot has a live
  // transit that an ended role must not receive and its crew must.
  const now = Date.now();
  const entered = enterShuttleTransit({
    transitRequestId: 'transit-645', actorUid: 'explorer', expectedDepartureRequestId: 'departure-645',
    expectedControlRevision: 1, expectedCycle: 2,
    departure: { status: 'requested', requestId: 'departure-645', shuttleId: 'hummingbird', holderUid: 'explorer',
      fleetGroupId: 'fleet-2', originShipId: 'quellon', destinationShipId: 'shepherd', cycle: 2, controlRevision: 1,
      requestedAt: new Date(now - 60_000).toISOString() },
    control: { shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'explorer', holderUid: 'explorer', revision: 1 },
    dockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: '2026-01-01T00:00:00Z' }],
    group: { id: 'fleet-2', vesselIds: ['quellon', 'shepherd'], memberUids: ['explorer'] },
    phase: { turn: 2, teamPhaseEndsAt: new Date(now - 120_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    now,
  }).transit;
  put('sessions/s1/shuttleDepartures/hummingbird', toPublicShuttleTransit(entered) as unknown as Record<string, unknown>);
  put('sessions/s1/shuttleTransitChains/hummingbird', toShuttleTransitChain(entered) as unknown as Record<string, unknown>);
  Object.assign(mock.documents.get('sessions/s1')!, { shuttleDockings: [
    { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: '2026-01-01T00:00:00Z' },
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-01-01T00:00:00Z' },
  ] });
}
const plot = (uid: string, expectedGroupId: string) => calls.readFleetGroupNavigation.run(request({ sessionId: 's1',
  requestId: `nav-${uid}`, expectedNavigationRevision: 2, expectedFleetPartitionRevision: 1, expectedGroupId }, uid)) as
  Promise<{ groupId: string; ships: readonly unknown[]; transits: readonly unknown[];
    dockedShuttles: readonly unknown[]; dockedFighterWings: readonly unknown[] }>;

it.each([
  ['the Wolf Commander', 'wc', 'fleet-1'],
  ['awaiting a re-role', 'dead', 'fleet-2'],
])('gives a member who is %s no ship, shuttle or wing on the fleet plot (#645)', async (_state, uid, groupId) => {
  seedEndedRoles();
  await expect(plot(uid, groupId)).resolves.toMatchObject({ groupId, ships: [], transits: [],
    dockedShuttles: [], dockedFighterWings: [] });
});

it('keeps the fleet plot of crew serving beside an ended role (#645)', async () => {
  seedEndedRoles();
  const crew = await plot('explorer', 'fleet-2');
  expect(crew.ships).toEqual([
    { shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' },
    { shipId: 'shepherd', fleetGroupId: 'fleet-2', coordinate: '5143' },
  ]);
  expect(crew.dockedShuttles).toEqual([expect.objectContaining({ shuttleId: 'endeavour' })]);
  expect(crew.transits).toEqual([expect.objectContaining({ shuttleId: 'hummingbird', destinationShipId: 'shepherd' })]);
  expect((await plot('wing', 'fleet-1')).dockedFighterWings).toEqual([
    { wingId: 'fighter-wing-alpha', fleetGroupId: 'fleet-1', hostShipId: 'aegis' },
  ]);
});

// #645 R2-S2: a share is sent as the ship the sender's own projection names. A Wolf Commander's
// kept berth is a trace, not a ship they serve, so they cannot commit a share as that ship.
it('refuses a Wolf Commander\'s share as their kept berth ship without any write (#645)', async () => {
  seedEndedRoles();
  await expect(calls.shareKnownSystemDetails.run(request({ sessionId: 's1', requestId: 'share-wc',
    expectedGroupId: 'fleet-1', expectedNavigationRevision: 2, coordinate: '0000', recipientShipIds: 'all' }, 'wc')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.writes.mock.calls.filter(([path]) => !String(path).includes('callableRateLimit'))).toEqual([]);
});

// A taxi passenger's role still has a ship, so their berth names the host ship they are aboard.
it('still sends a taxi passenger\'s share as the host ship they are berthed on (#645)', async () => {
  seedSplitNavigation();
  put('sessions/s1/players/passenger', { role: 'player', connected: true, fleetGroupId: 'fleet-2',
    assignedRoleId: 'admiral', seatId: null, activeConsoleRoleId: null });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon', 'shepherd'],
    memberUids: ['explorer', 'shepherd-player', 'passenger'],
    memberShipIds: { explorer: 'quellon', 'shepherd-player': 'shepherd', passenger: 'quellon' } });
  await expect(calls.shareKnownSystemDetails.run(request({ sessionId: 's1', requestId: 'share-passenger',
    expectedGroupId: 'fleet-2', expectedNavigationRevision: 2, coordinate: '1413', recipientShipIds: ['shepherd'] },
  'passenger'))).resolves.toMatchObject({ status: 'committed', recipientShipIds: ['shepherd'] });
  expect(mock.documents.get('sessions/s1/fleetGroupShareAudits/share-passenger')).toMatchObject({ senderShipId: 'quellon' });
});

const pursuitPause = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3, openedAt: '2026-09-06T12:00:00.000Z' };
const closedGame: ReadonlyArray<readonly [string, Fields]> = [
  ['a pursuit emergency pause', { pursuitEmergencyWindow: pursuitPause }],
  ['endgame evaluation', { phase: 'failure' }],
];
const shareData = { sessionId: 's1', requestId: 'share-1', expectedGroupId: 'fleet-2',
  expectedNavigationRevision: 2, coordinate: '1413', recipientShipIds: ['shepherd'] };

it.each(closedGame)('refuses a share naming another part of the fleet for the part during %s (#660)', async (_label, fields) => {
  seedSplitNavigation();
  Object.assign(mock.documents.get('sessions/s1')!, fields);
  await expect(calls.shareKnownSystemDetails.run(request({ ...shareData, expectedGroupId: 'fleet-1' }))).rejects.toMatchObject({
    code: 'permission-denied', message: 'The sending ship is no longer in that fleet group.',
  });
  expect(mock.writes).not.toHaveBeenCalled();
});

it.each(closedGame)('replays an exact retry of a committed share during %s, and refuses a new one (#660)', async (_label, fields) => {
  seedSplitNavigation();
  const committed = await calls.shareKnownSystemDetails.run(request(shareData));
  expect(committed).toMatchObject({ status: 'committed', requestId: 'share-1' });
  Object.assign(mock.documents.get('sessions/s1')!, fields);
  mock.writes.mockClear();
  await expect(calls.shareKnownSystemDetails.run(request(shareData))).resolves.toEqual(committed);
  await expect(calls.shareKnownSystemDetails.run(request({ ...shareData, requestId: 'share-2', expectedNavigationRevision: 3 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// #660 census 4: an exact retry of a committed courier reads back its stored reply after the
// scouting window, the pause, a Wolf attack or an endpoint's state moved on; only its own saved
// visit is checked. A new courier is still refused. Another member is refused by the receipt as a
// different actor, and a member carried to the other part (both groups rewritten, as a taxi transfer or
// repartition does) is refused by the saved visit's origin part.
it.each<[string, () => void]>([
  ['the airspace closed', () => { (mock.documents.get('sessions/s1')!.turnPhase as Fields).airspace = { state: 'restricted' }; }],
  ['the Coordination deadline passed', () => {
    (mock.documents.get('sessions/s1')!.turnPhase as Fields).openAirspaceEndsAt = '2026-01-01T00:10:00Z';
  }],
  ['a pursuit emergency pause', () => { mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3, openedAt: '2026-01-01T00:00:00Z' }; }],
  ['the game in debrief', () => { mock.documents.get('sessions/s1')!.phase = 'debrief'; }],
  ['a declared Wolf attack', () => put('sessions/s1/wolfAttackState/current', { type: 'wolf-attack-state',
    status: 'declared', attackId: 'attack-660', turn: 3, airspaceLocked: true })],
  ['its target ship destroyed', () => {
    mock.documents.get('sessions/s1')!.shipDamage = { aegis: { destroyed: true, damagedSystemIds: [] } };
  }],
])('replays the exact courier after %s, and refuses a new one, with no write (#660)', async (_label, arrange) => {
  const committed = await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  arrange();
  expect(await calls.sendScoutTaxiCourier.run(request())).toEqual({ ...(committed as Fields), status: 'replayed' });
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, requestId: 'taxi-660-new' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(calls.sendScoutTaxiCourier.run(request(data, 'wing'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'This scout taxi courier request belongs to a different actor.' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['wing', 'explorer'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon'], memberUids: [] });
  mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-1';
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The saved courier visit is incomplete or conflicts with current authority.' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// #660 census 4 (risk review B1): the origin part is the replay's only binding of its own. After the
// sender is carried to the other part with both groups rewritten, the check before the receipt admits
// the call, so the exact retry and the later reconcile are each refused by the saved visit, with their
// own line, and nothing reads back.
it('refuses an exact courier retry and its reconcile after a consistent move to another part, with no write (#660)', async () => {
  await calls.sendScoutTaxiCourier.run(request()); mock.writes.mockClear();
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['wing', 'explorer'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['quellon'], memberUids: [] });
  mock.documents.get('sessions/s1/players/explorer')!.fleetGroupId = 'fleet-1';
  await expect(calls.sendScoutTaxiCourier.run(request())).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'The saved courier visit is incomplete or conflicts with current authority.' });
  mock.documents.get('sessions/s1')!.currentTurn = 4;
  await expect(calls.sendScoutTaxiCourier.run(request({ ...data, reconcileOnly: true }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The prior courier cannot be reconciled in this audience.' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// #666 (0.6.2), review N3: after a committed reply, the client may report a share or a taxi as failed (its post-commit
// audience guard) and has already forgotten the request id, so a retry goes out under a fresh one. The client relies
// on these server checks to refuse such a retry while it still carries the pre-commit revisions. Pins, pass at base.
it('refuses a fresh-id fuel taxi retry that carries the revisions from before a committed taxi, with no write', async () => {
  const session = mock.documents.get('sessions/s1')!;
  Object.assign(session, { fleetPartitionRevision: 1, maintenanceCycles: {
    quellon: { turn: 3, step: 7, revision: 1, results: {}, charges: [], refuelled: ['hummingbird'] },
  }, shuttleFuelled: { hummingbird: true }, shipResources: {
    quellon: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12 },
    shepherd: { ore: 0, fuel: 1, food: 10, water: 8, materials: 12 },
  } });
  Object.assign(mock.documents.get('sessions/s1/serverState/navigation')!, { shipGalacticCoordinates: {
    aegis: '0000', quellon: '0000', shepherd: '5143',
  } });
  expect(await calls.sendScoutTaxiTransfer.run(request(transferData, 'explorer'))).toMatchObject({ status: 'committed' });
  mock.writes.mockClear();
  await expect(calls.sendScoutTaxiTransfer.run(request({ ...transferData, requestId: 'transfer-retry' }, 'explorer')))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Fleet membership or navigation changed/) });
  expect(mock.writes).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1')!.shipResources).toMatchObject({ quellon: { fuel: 2 }, shepherd: { fuel: 3 } });
});

it('refuses a fresh-id share retry that carries the navigation revision from before a committed share, with no write', async () => {
  seedSplitNavigation();
  const requestData = { sessionId: 's1', requestId: 'share-1', expectedGroupId: 'fleet-2',
    expectedNavigationRevision: 2, coordinate: '1413', recipientShipIds: ['shepherd'] };
  expect(await calls.shareKnownSystemDetails.run(request(requestData))).toMatchObject({ status: 'committed', navigationRevision: 3 });
  mock.writes.mockClear();
  await expect(calls.shareKnownSystemDetails.run(request({ ...requestData, requestId: 'share-retry' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Navigation changed/) });
  expect(mock.writes).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/fleetGroupShareAudits/share-retry')).toBeUndefined();
});
