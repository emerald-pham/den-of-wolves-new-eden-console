import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { createCandidateCallables } from './candidatePathsCallable';
import { organiserSitesForChart } from './starChartLookup';

// Ring-family callable checks ported from the preserved candidate
// (`aa9dca78`, functions/src/candidatePathsCallable.test.ts) onto current main.
// The in-memory transaction fake serializes callbacks as Firestore commits
// conflicting transactions; real emulator contention is proved separately in
// candidatePathsCallable.emulator.test.ts.
type Fields = Record<string, unknown>;
const documents = new Map<string, Fields>();
let transactionTail: Promise<void> = Promise.resolve();
const ref = (path: string) => ({ path, id: path.split('/').at(-1)! });
const snapshot = (path: string) => ({ ...ref(path), ref: ref(path), exists: documents.has(path),
  get: (field: string) => field.split('.').reduce<unknown>((v, k) => (v as Fields | undefined)?.[k], documents.get(path)),
  data: () => documents.get(path) });
const update = (target: { path: string }, fields: Fields) => {
  const value = structuredClone(documents.get(target.path) ?? {});
  for (const [path, next] of Object.entries(fields)) {
    const parts = path.split('.'); let cursor = value;
    for (const key of parts.slice(0, -1)) { cursor[key] ??= {}; cursor = cursor[key] as Fields; }
    cursor[parts.at(-1)!] = next;
  }
  documents.set(target.path, value);
};
const db = { doc: ref, collection: (path: string) => ({ path, collection: true }),
  runTransaction: async (handler: (tx: unknown) => unknown) => {
    const previousTransaction = transactionTail;
    let releaseTransaction!: () => void;
    transactionTail = new Promise<void>(resolve => { releaseTransaction = resolve; });
    await previousTransaction;
    const before = structuredClone(documents);
    let written = false;
    try {
      return await handler({
        get: async (target: { path: string; collection?: boolean }) => {
          if (written) throw new Error('Read after write');
          return target.collection ? { docs: [...documents.keys()].filter(p => p.startsWith(`${target.path}/`) &&
            !p.slice(target.path.length + 1).includes('/')).map(snapshot) } : snapshot(target.path);
        },
        set: (target: { path: string }, fields: Fields) => { written = true; documents.set(target.path, structuredClone(fields)); },
        update: (target: { path: string }, fields: Fields) => { written = true; update(target, fields); },
      });
    } catch (error) { documents.clear(); for (const [key, value] of before) documents.set(key, value); throw error; }
    finally { releaseTransaction(); }
  },
} as unknown as Firestore;
const requireShipAuthority = vi.fn(async () => undefined);
const commitTerminal = vi.fn(async (_tx, _ref, _session, input) => input);
const handlers = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
  requireShipAuthority, commitTerminal, serverTimestamp: () => 'server-time' });
const request = (data: Fields, uid = 'admiral') => ({ data, auth: { uid } });
const put = (path: string, value: Fields) => documents.set(path, value);
const RING = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')![0];
const RING_TITLE = organiserSitesForChart('A')[RING]!.name;
const FIVE_TRACKS = ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'];

function discoverRing(ships: readonly string[]) {
  const navigation = structuredClone(documents.get('sessions/s1/serverState/navigation')!);
  navigation.shipGalacticCoordinates = Object.fromEntries(ships.map(ship => [ship, RING]));
  navigation.systemHistory = Object.fromEntries(ships.map(ship => [ship, { [RING]: {
    coordinate: RING, candidateDiscovery: { id: `${ship}-ring-arrival`, occurredAt: '2026-10-05T10:00:00.000Z',
      code: 'N', title: RING_TITLE, source: 'arrival' },
  } }]));
  put('sessions/s1/serverState/navigation', navigation);
}
const ringPath = (workspace: { paths: { code: string }[] }) => workspace.paths.find(path => path.code === 'N') as Fields | undefined;

beforeEach(() => {
  documents.clear(); requireShipAuthority.mockClear(); commitTerminal.mockClear();
  put('sessions/s1', { phase: 'active', currentTurn: 6, chartId: 'A', configurationLocked: true,
    activeVesselIds: ['aegis', 'shepherd'], activeRoleIds: ['admiral', 'shepherd-captain'],
    turnPhase: { turn: 6, teamPhaseEndsAt: '2026-10-05T11:00:00.000Z', openAirspaceEndsAt: '2026-10-05T13:00:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    shipResources: Object.fromEntries(['aegis', 'shepherd'].map(ship => [ship,
      { ore: 0, fuel: 20, materials: 10, food: 10, water: 10, securityTeams: 1 }])),
    shipSurvivors: { aegis: 5000, shepherd: 5000 }, shuttleControl: {}, shuttleDockings: [],
  });
  put('sessions/s1/players/admiral', { role: 'player', connected: true, assignedRoleId: 'admiral', seatId: 'admiral', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/captain', { role: 'player', connected: true, assignedRoleId: 'shepherd-captain', seatId: 'shepherd-captain', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/gm', { role: 'gm', connected: true, fleetGroupId: 'fleet-1' });
  put('sessions/s1/gmInstances/instance1', { uid: 'gm', connected: true, lastSeenAt: '2026-10-05T12:00:00Z' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['admiral', 'captain', 'gm'] });
  put('sessions/s1/serverState/navigation', { revision: 1, shipGalacticCoordinates: {}, systemHistory: {} });
  discoverRing(['aegis']);
});

describe('R1.1 current Ring repair readiness', () => {
  it('reports every missing Ring prerequisite to the current fleet group through the ordinary workspace read', async () => {
    const workspace = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }));

    expect(ringPath(workspace)).toMatchObject({ code: 'N', coordinate: RING, title: 'Ancient Jump Ring', repaired: false,
      materials: 0, materialsRequired: 10, researchCount: 0, researchRequired: 5, shuttleCommitted: false,
      blockers: ['Contribute 10 materials.', 'Commit five distinct research tracks with at least four crosses.',
        'Commit one available Engineering Shuttle.'] });
    expect(workspace).not.toHaveProperty('privateCalculations');
    expect(documents.has('sessions/s1/serverState/candidates')).toBe(false);
  });

  it('reflects committed progress so only the remaining prerequisites stay listed', async () => {
    put('sessions/s1/serverState/candidates', { revision: 3, edition: 'home', sites: { [RING]: {
      code: 'N', coordinate: RING, groupId: 'fleet-1', materials: 7, researchIds: FIVE_TRACKS.slice(0, 4),
      shuttleId: 'philia', ships: {}, reactors: {} } } });

    const workspace = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));

    expect(ringPath(workspace)).toMatchObject({ materials: 7, researchCount: 4, shuttleCommitted: true, repaired: false,
      blockers: ['Contribute 3 materials.', 'Commit five distinct research tracks with at least four crosses.'] });
  });

  it('denies the Ring readiness read to a foreign fleet group and to a non-member', async () => {
    put('sessions/s1/players/outsider', { role: 'player', connected: true, assignedRoleId: 'admiral', fleetGroupId: 'fleet-2' });

    await expect(handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'outsider')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'stranger')))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('rejects an unready Ring passage without spending fuel, recording a receipt or changing candidate state', async () => {
    const before = structuredClone([...documents.entries()]);
    const passage = { sessionId: 's1', requestId: 'unready-ring-passage', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'N', coordinate: RING, action: 'ring-passage', shipId: 'aegis' };

    await expect(handlers.execute(request(passage))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Complete all Ring repair prerequisites first.' });
    expect([...documents.entries()]).toEqual(before);
  });
});
