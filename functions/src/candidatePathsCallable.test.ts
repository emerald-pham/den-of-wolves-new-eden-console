import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { createCandidateCallables } from './candidatePathsCallable';
import { organiserSitesForChart } from './starChartLookup';
import { commitTerminal as realCommitTerminal } from './sessionDebrief';
import { ENDEAVOUR_RESEARCH_TRACKS } from './endeavourResearch';

// Ring-family callable checks ported from the preserved candidate
// (`aa9dca78`, functions/src/candidatePathsCallable.test.ts) onto current main.
// The in-memory transaction fake serializes callbacks as Firestore commits
// conflicting transactions; real emulator contention is proved separately in
// candidatePathsCallable.emulator.test.ts.
type Fields = Record<string, unknown>;
const documents = new Map<string, Fields>();
/** Every path a transaction read, in order; cleared before each test. */
const transactionReads: string[] = [];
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
          transactionReads.push(target.path);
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
  documents.clear(); requireShipAuthority.mockClear(); commitTerminal.mockClear(); transactionReads.length = 0;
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

/** Ordinary Ring repair crew: Admiral (AEGIS), Shepherd Scientist holding Endeavour, Philia holder. */
function seedRingRepairCrew(research: Fields = Object.fromEntries(FIVE_TRACKS.map(track => [track, 4]))) {
  const session = documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, activeRoleIds: ['admiral', 'shepherd-scientist', 'dione-engineer'],
    shuttleControl: {
      endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist', holderUid: 'scientist', revision: 0 },
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'engineer', holderUid: 'engineer', revision: 0 },
    },
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'aegis' }, { shuttleId: 'endeavour', shipId: 'shepherd' }] });
  put('sessions/s1/players/scientist', { role: 'player', connected: true, assignedRoleId: 'shepherd-scientist',
    seatId: 'shepherd-scientist', fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/engineer', { role: 'player', connected: true, assignedRoleId: 'dione-engineer',
    seatId: 'dione-engineer', fleetGroupId: 'fleet-1' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
    memberUids: ['admiral', 'captain', 'scientist', 'engineer', 'gm'] });
  put('sessions/s1/serverState/endeavourResearch', research);
}
const ringAction = (requestId: string, expectedRevision: number, choice: Fields) => ({ sessionId: 's1', requestId,
  expectedRevision, expectedGroupId: 'fleet-1', code: 'N', coordinate: RING, ...choice });
const allPaths = () => [...documents.keys()];

describe('R1.2 ordinary Ring repair transaction', () => {
  it('repairs the Ring through each entitled actor, charging materials once and permanently consuming the shuttle', async () => {
    seedRingRepairCrew();

    const materials = await handlers.execute(request(ringAction('ring-materials', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 10 })));
    const research = await handlers.execute(request(ringAction('ring-research', 1,
      { action: 'contribute-research', trackIds: FIVE_TRACKS }), 'scientist'));
    const shuttle = await handlers.execute(request(ringAction('ring-shuttle', 2,
      { action: 'commit-engineering-shuttle', shuttleId: 'philia' }), 'engineer'));

    expect(materials).toMatchObject({ status: 'committed', revision: 1, summary: '10/10 Ring materials committed.' });
    expect(research).toMatchObject({ status: 'committed', revision: 2, summary: '5/5 distinct Ring research tracks committed.' });
    expect(shuttle).toMatchObject({ status: 'committed', revision: 3,
      summary: expect.stringMatching(/permanently consumed.*Ancient Jump Ring repaired/) });
    expect(documents.get('sessions/s1/serverState/candidates')).toMatchObject({ revision: 3, edition: 'home',
      sites: { [RING]: { materials: 10, researchIds: FIVE_TRACKS, shuttleId: 'philia', repairedAt: '2026-10-05T12:00:00.000Z' } } });
    const session = documents.get('sessions/s1')!;
    expect((session.shipResources as Record<string, Fields>).aegis).toMatchObject({ materials: 0, fuel: 20 });
    expect((session.shipResources as Record<string, Fields>).shepherd).toMatchObject({ materials: 10 });
    expect(session.candidateCraftReservations).toEqual({ philia: { code: 'N', groupId: 'fleet-1', coordinate: RING,
      sourceId: 'ring-shuttle', cycle: 6 } });
    expect(session.shuttleDockings).toEqual([{ shuttleId: 'endeavour', shipId: 'shepherd' }]);
    expect(documents.get('sessions/s1/serverState/endeavourResearch'))
      .toEqual(Object.fromEntries(FIVE_TRACKS.map(track => [track, 4])));
    expect(allPaths().filter(path => path.startsWith('sessions/s1/candidateCalculationAudits/'))).toHaveLength(3);

    const crew = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }));
    expect(ringPath(crew)).toMatchObject({ repaired: true, blockers: [], shuttleCommitted: true,
      nextActor: 'Each ship chooses passage; the facilitator may choose opposite-side sabotage.' });
    expect((ringPath(crew)!.ships as Fields[]).find(ship => ship.shipId === 'aegis'))
      .toMatchObject({ canAct: true, fuelCost: 5, blocker: '' });
  });

  it('refuses each repair contribution from an actor without its current authority and changes nothing', async () => {
    seedRingRepairCrew();
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('captain-research', 0,
      { action: 'contribute-research', trackIds: ['reactor'] }), 'captain')))
      .rejects.toMatchObject({ code: 'failed-precondition', message: 'Current Endeavour Scientist authority is required.' });
    await expect(handlers.execute(request(ringAction('admiral-shuttle', 0,
      { action: 'commit-engineering-shuttle', shuttleId: 'philia' }))))
      .rejects.toMatchObject({ code: 'failed-precondition', message: 'Current Engineering Shuttle holder authority is required.' });
    await expect(handlers.execute(request(ringAction('foreign-ship-materials', 0,
      { action: 'contribute-materials', shipId: 'shepherd', amount: 2 }))))
      .rejects.toMatchObject({ code: 'failed-precondition', message: 'Current ship authority is required.' });
    await expect(handlers.execute(request(ringAction('below-four-crosses', 0,
      { action: 'contribute-research', trackIds: ['ram-scoop'] }), 'scientist')))
      .rejects.toMatchObject({ code: 'failed-precondition', message: 'Each lab track requires at least four crosses.' });
    expect([...documents.entries()]).toEqual(before);
  });

  it('replays an exact repair retry without another debit and refuses a changed or foreign retry', async () => {
    seedRingRepairCrew();
    const choice = ringAction('ring-materials-retry', 0, { action: 'contribute-materials', shipId: 'aegis', amount: 4 });
    const first = await handlers.execute(request(choice));
    const committed = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(choice))).resolves.toEqual({ ...first, status: 'replayed' });
    expect([...documents.entries()]).toEqual(committed);
    await expect(handlers.execute(request({ ...choice, amount: 5 })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(handlers.execute(request(choice, 'captain'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect([...documents.entries()]).toEqual(committed);
    expect((documents.get('sessions/s1')!.shipResources as Record<string, Fields>).aegis).toMatchObject({ materials: 6 });
  });
});

/** A repaired Ring reached by both group ships; Shepherd's crew is the Captain. */
function seedRepairedRing(fuel: Record<string, number>, ships: Fields = {}) {
  discoverRing(['aegis', 'shepherd']);
  const session = documents.get('sessions/s1')!;
  const resources = structuredClone(session.shipResources) as Record<string, Fields>;
  for (const [ship, value] of Object.entries(fuel)) resources[ship]!.fuel = value;
  put('sessions/s1', { ...session, shipResources: resources });
  put('sessions/s1/serverState/candidates', { revision: 3, edition: 'home', sites: { [RING]: {
    code: 'N', coordinate: RING, groupId: 'fleet-1', materials: 10, researchIds: FIVE_TRACKS, shuttleId: 'philia',
    repairedAt: '2026-10-05T11:00:00.000Z', ships, reactors: {} } } });
}
const fuelOf = (ship: string) => ((documents.get('sessions/s1')!.shipResources as Record<string, Fields>)[ship]!).fuel;

describe('R2.1 per-ship Ring passage fuel', () => {
  it('charges each crossing ship five of its own fuel once, down to an exact five-fuel ship', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 5 });

    const aegis = await handlers.execute(request(ringAction('aegis-passage', 3, { action: 'ring-passage', shipId: 'aegis' })));
    const shepherd = await handlers.execute(request(ringAction('shepherd-passage', 4,
      { action: 'ring-passage', shipId: 'shepherd' }), 'captain'));

    expect(aegis).toMatchObject({ status: 'committed', outcome: 'crossed', fuelSpent: 5, remainingFuel: 15 });
    expect(shepherd).toMatchObject({ status: 'committed', outcome: 'crossed', fuelSpent: 5, remainingFuel: 0 });
    expect([fuelOf('aegis'), fuelOf('shepherd')]).toEqual([15, 0]);
  });

  it('leaves an unfuelled ship behind with its reason and no charge while a fuelled ship still crosses', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 4 });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('shepherd-short', 3,
      { action: 'ring-passage', shipId: 'shepherd' }), 'captain'))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'This ship needs five fuel for Ring passage and remains behind.' });
    expect([...documents.entries()]).toEqual(before);

    const workspace = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    expect((ringPath(workspace)!.ships as Fields[]).find(ship => ship.shipId === 'shepherd'))
      .toMatchObject({ result: 'awaiting-choice', fuelCost: 5, blocker: 'Five fuel required.' });
    await expect(handlers.execute(request(ringAction('aegis-passage', 3, { action: 'ring-passage', shipId: 'aegis' }))))
      .resolves.toMatchObject({ status: 'committed', outcome: 'crossed' });
    expect([fuelOf('aegis'), fuelOf('shepherd')]).toEqual([15, 4]);
  });

  it('never recharges a crossed ship for an exact retry or a fresh request, and refuses another crew\'s ship', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const choice = ringAction('aegis-once', 3, { action: 'ring-passage', shipId: 'aegis' });
    const first = await handlers.execute(request(choice));

    await expect(handlers.execute(request(choice))).resolves.toEqual({ ...first, status: 'replayed' });
    await expect(handlers.execute(request(ringAction('aegis-again', 4, { action: 'ring-passage', shipId: 'aegis' }))))
      .resolves.toMatchObject({ status: 'replayed', requestId: 'aegis-once', fuelSpent: 5, remainingFuel: 15 });
    await expect(handlers.execute(request(ringAction('admiral-takes-shepherd', 4,
      { action: 'ring-passage', shipId: 'shepherd' })))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Current ship authority is required.' });
    expect([fuelOf('aegis'), fuelOf('shepherd')]).toEqual([15, 20]);
    expect(documents.get('sessions/s1/serverState/candidates')).toMatchObject({ revision: 4 });
  });
});

describe('R2.2 durable Ring passage outcome and its audiences', () => {
  it('records one durable crossed result for the ship and its crew, visible to the group without private arithmetic', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    put('sessions/s1/players/xo', { role: 'player', connected: true, assignedRoleId: 'executive-officer',
      seatId: 'executive-officer', fleetGroupId: 'fleet-1' });

    const crossed = await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));

    expect(documents.get('sessions/s1')!.candidateVesselOutcomes).toEqual({ aegis: { code: 'N', groupId: 'fleet-1',
      shipId: 'aegis', sourceId: 'aegis-crossing', cycle: 6, outcome: 'crossed' } });
    for (const uid of ['admiral', 'xo']) {
      expect(documents.get(`sessions/s1/players/${uid}`)!.candidateDisposition).toEqual({ code: 'N', outcome: 'crossed', cycle: 6 });
    }
    expect(documents.get('sessions/s1/players/captain')!.candidateDisposition).toBeUndefined();
    const member = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    expect((ringPath(member)!.ships as Fields[]).find(ship => ship.shipId === 'aegis')).toEqual({ shipId: 'aegis',
      result: 'crossed', summary: crossed.summary, fuelSpent: 5, fuelCost: 5, canAct: false,
      blocker: 'Original result retained.' });
    expect(member).not.toHaveProperty('privateCalculations');
    const gm = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1', instanceId: 'instance1' }, 'gm'));
    expect(gm.privateCalculations).toEqual([expect.objectContaining({ requestId: 'aegis-crossing', code: 'N',
      result: 'crossed', calculation: { source: 'home-v1.1-candidate-N', cycle: 6, fuelSpent: 5 } })]);
  });

  it('keeps the Ring result out of another fleet group\'s workspace', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    put('sessions/s1', { ...documents.get('sessions/s1')!, activeVesselIds: ['aegis', 'shepherd', 'gemini'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['gemini'], memberUids: ['pilot', 'gm'] });
    put('sessions/s1/players/pilot', { role: 'player', connected: true, assignedRoleId: 'gemini-captain',
      seatId: 'gemini-captain', fleetGroupId: 'fleet-2' });

    const foreign = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-2' }, 'pilot'));

    expect(foreign.paths).toEqual([]);
    expect(JSON.stringify(foreign)).not.toMatch(/aegis|crossed/);
    await expect(handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'pilot')))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('refuses the crossed crew a new candidate choice but recovers its original result after the ending', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const choice = ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' });
    const first = await handlers.execute(request(choice));
    seedRingRepairCrew();
    put('sessions/s1/players/admiral', { ...documents.get('sessions/s1/players/admiral')!, candidateDisposition:
      { code: 'N', outcome: 'crossed', cycle: 6 } });

    const settled = structuredClone([...documents.entries()]);
    await expect(handlers.execute(request(ringAction('crossed-crew-materials', 4,
      { action: 'contribute-materials', shipId: 'aegis', amount: 1 })))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...documents.entries()]).toEqual(settled);

    put('sessions/s1', { ...documents.get('sessions/s1')!, phase: 'debrief' });
    const closed = structuredClone([...documents.entries()]);
    await expect(handlers.execute(request(choice))).resolves.toEqual({ ...first, status: 'replayed' });
    const afterEnding = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }));
    expect(ringPath(afterEnding)).toMatchObject({ blockers: expect.arrayContaining(['Gameplay is complete. Original results remain available.']) });
    expect((ringPath(afterEnding)!.ships as Fields[]).find(ship => ship.shipId === 'aegis')).toMatchObject({ result: 'crossed', canAct: false });
    expect([...documents.entries()]).toEqual(closed);
  });
});

/** Another fleet group keeps flying, so a Ring group outcome does not end the game. */
function addSecondFleetGroup() {
  put('sessions/s1', { ...documents.get('sessions/s1')!, activeVesselIds: ['aegis', 'shepherd', 'gemini'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['gemini'], memberUids: ['pilot', 'gm'] });
  put('sessions/s1/players/pilot', { role: 'player', connected: true, assignedRoleId: 'gemini-captain',
    seatId: 'gemini-captain', fleetGroupId: 'fleet-2' });
}
const crossedAegis = { aegis: { type: 'candidate-action-result', status: 'committed', sessionId: 's1',
  requestId: 'prior-ring-passage', revision: 4, code: 'N', action: 'ring-passage',
  summary: 'Ring passage committed. Five fuel spent; the ship reached safety.', outcome: 'crossed', fuelSpent: 5, remainingFuel: 15 } };
const sabotage = (requestId: string, expectedRevision: number, extra: Fields = { instanceId: 'instance1' }) =>
  ringAction(requestId, expectedRevision, { action: 'sabotage-ring', ...extra });

describe('R2.3 facilitator Ring sabotage authority and audiences', () => {
  it('refuses Ring sabotage from an ordinary player and from a GM without a verified live instance', async () => {
    seedRepairedRing({ aegis: 15, shepherd: 20 }, crossedAegis);
    put('sessions/s1/serverState/candidates', { ...documents.get('sessions/s1/serverState/candidates')!, revision: 4 });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(sabotage('player-sabotage', 4)))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Opposite-side Ring sabotage is an explicit facilitator choice.' });
    await expect(handlers.execute(request(sabotage('gm-no-instance', 4, {}), 'gm')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(handlers.execute(request(sabotage('gm-foreign-instance', 4, { instanceId: 'other-instance' }), 'gm')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect([...documents.entries()]).toEqual(before);
  });

  it('refuses facilitator sabotage before any paid crossing', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(sabotage('early-sabotage', 3), 'gm'))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'At least one paid Ring passage must complete before opposite-side sabotage.' });
    expect([...documents.entries()]).toEqual(before);
  });

  it('records the facilitator sabotage once: the blocked pursuit, crossed and left-behind ships and their audiences', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    addSecondFleetGroup();
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    const choice = sabotage('far-side-sabotage', 4);

    const committed = await handlers.execute(request(choice, 'gm'));

    expect(committed).toMatchObject({ status: 'committed', action: 'sabotage-ring', revision: 5,
      summary: 'Ring sabotaged from the far side. Wolf pursuit through the Ring is blocked; recorded ships remain behind.' });
    expect(documents.get('sessions/s1/serverState/candidates')).toMatchObject({ revision: 5, sites: { [RING]: {
      sabotagedAt: '2026-10-05T12:00:00.000Z', completed: { type: 'candidate-group-outcome', result: 'success',
        candidateCode: 'N', groupId: 'fleet-1', cycle: 6, sourceId: 'far-side-sabotage',
        successfulShipIds: ['aegis'], leftBehindShipIds: ['shepherd'] } } } });
    expect(documents.get('sessions/s1')!.candidateVesselOutcomes).toEqual({
      aegis: { code: 'N', groupId: 'fleet-1', shipId: 'aegis', sourceId: 'aegis-crossing', cycle: 6, outcome: 'crossed' },
      shepherd: { code: 'N', groupId: 'fleet-1', shipId: 'shepherd', sourceId: 'far-side-sabotage', cycle: 6, outcome: 'left-behind' },
    });
    expect(documents.get('sessions/s1/players/admiral')!.candidateDisposition).toEqual({ code: 'N', outcome: 'crossed', cycle: 6 });
    expect(documents.get('sessions/s1/players/captain')!.candidateDisposition).toEqual({ code: 'N', outcome: 'left-behind', cycle: 6 });
    expect(documents.get('sessions/s1/candidateCalculationAudits/far-side-sabotage')).toMatchObject({ actorUid: 'gm',
      calculation: { requiredChoice: 'opposite-side-sabotage', leftBehindShipIds: ['shepherd'] } });
    expect(commitTerminal).not.toHaveBeenCalled();

    const member = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    expect(ringPath(member)).toMatchObject({ sabotaged: true, completed: true, canSabotage: false, nextActor: 'Outcome committed.' });
    expect(member).not.toHaveProperty('privateCalculations');
    const foreign = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-2' }, 'pilot'));
    expect(JSON.stringify(foreign)).not.toMatch(/sabotag|left-behind/);

    const recorded = structuredClone([...documents.entries()]);
    await expect(handlers.execute(request(choice, 'gm'))).resolves.toEqual({ ...committed, status: 'replayed' });
    await expect(handlers.execute(request(sabotage('second-sabotage', 5), 'gm'))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'This candidate outcome is already committed.' });
    await expect(handlers.execute(request(choice, 'admiral'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect([...documents.entries()]).toEqual(recorded);
  });

  it('does not leave behind a group ship that already reached New Eden by the Nebula (follow-up review 4)', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    addSecondFleetGroup();
    put('sessions/s1', { ...documents.get('sessions/s1')!,
      shipActionClosures: { shepherd: { reason: 'reached-new-eden', via: 'nebula', cycle: 5 } } });
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));

    await handlers.execute(request(sabotage('far-side-sabotage', 4), 'gm'));

    expect(documents.get('sessions/s1/serverState/candidates')).toMatchObject({ sites: { [RING]: {
      completed: { successfulShipIds: ['aegis'], leftBehindShipIds: [] } } } });
    expect(documents.get('sessions/s1')!.candidateVesselOutcomes).toEqual({
      aegis: { code: 'N', groupId: 'fleet-1', shipId: 'aegis', sourceId: 'aegis-crossing', cycle: 6, outcome: 'crossed' },
    });
    expect(documents.get('sessions/s1/players/captain')!.candidateDisposition).toBeUndefined();
  });

  it('hands the last-group sabotage to the ending handler once, and fails closed with no writes when none is wired', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    const unwired = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
      requireShipAuthority, serverTimestamp: () => 'server-time' });
    const before = structuredClone([...documents.entries()]);

    await expect(unwired.execute(request(sabotage('unwired-sabotage', 4), 'gm'))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/ending transaction handler is unavailable/) });
    expect([...documents.entries()]).toEqual(before);

    await handlers.execute(request(sabotage('final-sabotage', 4), 'gm'));
    expect(commitTerminal).toHaveBeenCalledTimes(1);
    expect(commitTerminal.mock.calls[0]![3]).toMatchObject({ source: 'candidate',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 6 },
      candidate: { code: 'N', groups: [{ groupId: 'fleet-1',
        humanCalls: [{ id: 'ring-far-side-sabotage', cycle: 6, audience: 'members' }],
        losses: [{ shipId: 'shepherd', reason: 'left-behind', audience: 'members' }] }] } });
  });
});

describe('#584 Ring procedures on the shared command receipt with the GM procedure record', () => {
  const audit = (requestId: string) => documents.get(`sessions/s1/actionAudits/${requestId}`);
  const detail = (requestId: string) => documents.get(`sessions/s1/actionAuditDetails/${requestId}`);

  it('keeps each Ring repair contribution in the shared command receipt and the private GM procedure record', async () => {
    seedRingRepairCrew();

    const materials = await handlers.execute(request(ringAction('ring-materials', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 10 })));
    await handlers.execute(request(ringAction('ring-research', 1,
      { action: 'contribute-research', trackIds: FIVE_TRACKS }), 'scientist'));
    await handlers.execute(request(ringAction('ring-shuttle', 2,
      { action: 'commit-engineering-shuttle', shuttleId: 'philia' }), 'engineer'));

    expect(documents.get('sessions/s1/commandReceipts/ring-materials')).toMatchObject({
      fingerprint: { action: 'candidate-action', actorUid: 'admiral', requestId: 'ring-materials', expectedRevision: 0 },
      result: materials });
    expect(allPaths().filter(path => path.includes('/candidateActionReceipts/'))).toEqual([]);
    expect(audit('ring-materials')).toEqual({ schemaVersion: 1, sessionId: 's1', actorUid: 'admiral',
      actorRoleId: 'admiral', action: 'ring-repair-contribution', phase: 'active', requestId: 'ring-materials',
      revision: 1, outcome: 'committed', resolutionSource: 'server-rules',
      redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time' });
    expect(detail('ring-materials')).toMatchObject({ audience: 'facilitator', action: 'ring-repair-contribution',
      actorUid: 'admiral', revision: 1, choice: { action: 'contribute-materials', shipId: 'aegis', amount: 10 },
      result: { summary: '10/10 Ring materials committed.', calculation: { materials: 10 },
        consequences: { aegis: { materials: 0 } } } });
    expect(audit('ring-research')).toMatchObject({ action: 'ring-repair-contribution', actorUid: 'scientist',
      actorRoleId: 'shepherd-scientist', revision: 2 });
    expect(detail('ring-shuttle')).toMatchObject({ actorUid: 'engineer', revision: 3,
      choice: { action: 'commit-engineering-shuttle', shuttleId: 'philia' },
      result: { calculation: { shuttleId: 'philia', craftConsumed: true } } });
  });

  it('records the paid passage and the facilitator sabotage as their own GM procedures, once each', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    addSecondFleetGroup();
    const passage = ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' });
    await handlers.execute(request(passage));
    await handlers.execute(request(sabotage('far-side-sabotage', 4), 'gm'));
    const recorded = structuredClone([...documents.entries()]);

    expect(audit('aegis-crossing')).toMatchObject({ action: 'ring-passage', actorUid: 'admiral', revision: 4,
      resolutionSource: 'server-rules' });
    expect(detail('aegis-crossing')).toMatchObject({ choice: { action: 'ring-passage', shipId: 'aegis' },
      result: { outcome: 'crossed', fuelSpent: 5, remainingFuel: 15 } });
    expect(audit('far-side-sabotage')).toMatchObject({ action: 'ring-sabotage', actorUid: 'gm', actorRoleId: null,
      revision: 5, resolutionSource: 'facilitator' });
    expect(detail('far-side-sabotage')).toMatchObject({ choice: { action: 'sabotage-ring' },
      result: { calculation: { requiredChoice: 'opposite-side-sabotage', leftBehindShipIds: ['shepherd'] } } });

    await handlers.execute(request(passage));
    await handlers.execute(request(sabotage('far-side-sabotage', 4), 'gm'));
    expect([...documents.entries()]).toEqual(recorded);
  });
});

describe('#115 Ring procedure details rebuilt on replay', () => {
  const detailPath = 'sessions/s1/actionAuditDetails/ring-materials';
  const contribution = () => request(ringAction('ring-materials', 0,
    { action: 'contribute-materials', shipId: 'aegis', amount: 10 }));

  it('rebuilds a Ring contribution detail missing beside its receipt once from the calculation committed with it', async () => {
    seedRingRepairCrew();
    await handlers.execute(contribution());
    const committedDetail = documents.get(detailPath);
    expect(committedDetail).toMatchObject({ result: { calculation: { materials: 10 } } });
    documents.delete(detailPath);

    await handlers.execute(contribution());
    expect(documents.get(detailPath)).toEqual(committedDetail);
    const recorded = structuredClone([...documents.entries()]);
    await handlers.execute(contribution());
    expect([...documents.entries()]).toEqual(recorded);
  });

  it('leaves a Ring detail absent when its calculation record is missing too, rather than inventing one', async () => {
    seedRingRepairCrew();
    await handlers.execute(contribution());
    documents.delete(detailPath);
    documents.delete('sessions/s1/candidateCalculationAudits/ring-materials');

    await handlers.execute(contribution());
    expect(documents.has(detailPath)).toBe(false);
  });
});

/** A lost acknowledgement: the player drops off, then returns with fresh presence. */
function reconnect(uid: string, during: () => Promise<void>) {
  const player = documents.get(`sessions/s1/players/${uid}`)!;
  put(`sessions/s1/players/${uid}`, { ...player, connected: false });
  return during().then(() => put(`sessions/s1/players/${uid}`, { ...documents.get(`sessions/s1/players/${uid}`)!,
    connected: true, lastSeenAt: Timestamp.fromDate(new Date('2026-10-05T11:59:30Z')) }));
}
const auditPaths = () => allPaths().filter(path => path.startsWith('sessions/s1/actionAudits/'));

describe('Y1 Ring retry after reconnect', () => {
  it('Y1.1 returns the original contribution receipt after reconnect without a second payment or progress', async () => {
    seedRingRepairCrew();
    const choice = ringAction('lost-ack-materials', 0, { action: 'contribute-materials', shipId: 'aegis', amount: 4 });
    const original = await handlers.execute(request(choice));
    const committed = structuredClone([...documents.entries()]);

    await reconnect('admiral', async () => {
      await expect(handlers.execute(request(choice))).rejects.toMatchObject({ code: 'permission-denied' });
      expect([...documents.entries()].filter(([path]) => !path.endsWith('/players/admiral')))
        .toEqual(committed.filter(([path]) => !path.endsWith('/players/admiral')));
    });
    const recovered = await handlers.execute(request(choice));

    expect(recovered).toEqual({ ...original, status: 'replayed' });
    expect((documents.get('sessions/s1')!.shipResources as Record<string, Fields>).aegis).toMatchObject({ materials: 6 });
    expect(documents.get('sessions/s1/serverState/candidates')).toMatchObject({ revision: 1, sites: { [RING]: { materials: 4 } } });
    expect(auditPaths()).toEqual(['sessions/s1/actionAudits/lost-ack-materials']);
    await expect(handlers.execute(request({ ...choice, amount: 3 }))).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(handlers.execute(request(choice, 'captain'))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('Y1.2 returns the original per-ship fuel result after reconnect, and charges no ship twice', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 5 });
    const aegis = ringAction('aegis-lost-ack', 3, { action: 'ring-passage', shipId: 'aegis' });
    const shepherd = ringAction('shepherd-lost-ack', 4, { action: 'ring-passage', shipId: 'shepherd' });
    const aegisOriginal = await handlers.execute(request(aegis));
    const shepherdOriginal = await handlers.execute(request(shepherd, 'captain'));

    await reconnect('admiral', async () => undefined);
    await reconnect('captain', async () => undefined);

    await expect(handlers.execute(request(aegis))).resolves.toEqual({ ...aegisOriginal, status: 'replayed' });
    await expect(handlers.execute(request(shepherd, 'captain')))
      .resolves.toEqual({ ...shepherdOriginal, status: 'replayed' });
    expect(aegisOriginal).toMatchObject({ fuelSpent: 5, remainingFuel: 15 });
    expect(shepherdOriginal).toMatchObject({ fuelSpent: 5, remainingFuel: 0 });
    expect([fuelOf('aegis'), fuelOf('shepherd')]).toEqual([15, 0]);
    expect(auditPaths().sort()).toEqual(['sessions/s1/actionAudits/aegis-lost-ack', 'sessions/s1/actionAudits/shepherd-lost-ack']);
  });

  it('Y1.3 recovers the committed crossing for a request that lost its original id, and never creates a second crossing', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const original = await handlers.execute(request(ringAction('aegis-first-crossing', 3,
      { action: 'ring-passage', shipId: 'aegis' })));
    const outcomes = structuredClone(documents.get('sessions/s1')!.candidateVesselOutcomes);

    const retries = await Promise.all([
      handlers.execute(request(ringAction('aegis-first-crossing', 3, { action: 'ring-passage', shipId: 'aegis' }))),
      handlers.execute(request(ringAction('aegis-new-device', 4, { action: 'ring-passage', shipId: 'aegis' }))),
      handlers.execute(request(ringAction('aegis-new-device', 4, { action: 'ring-passage', shipId: 'aegis' }))),
    ]);

    const recovered = { ...original, status: 'replayed' };
    expect(retries).toEqual([recovered, recovered, recovered]);
    expect(fuelOf('aegis')).toBe(15);
    expect(documents.get('sessions/s1')!.candidateVesselOutcomes).toEqual(outcomes);
    expect(documents.get('sessions/s1/serverState/candidates')).toMatchObject({ revision: 4,
      sites: { [RING]: { ships: { aegis: { requestId: 'aegis-first-crossing', outcome: 'crossed' } } } } });
    expect(auditPaths()).toEqual(['sessions/s1/actionAudits/aegis-first-crossing']);

    put('sessions/s1', { ...documents.get('sessions/s1')!, phase: 'debrief' });
    await expect(handlers.execute(request(ringAction('aegis-new-device', 4, { action: 'ring-passage', shipId: 'aegis' }))))
      .resolves.toEqual(recovered);
    await expect(handlers.execute(request(ringAction('aegis-new-device', 4, { action: 'ring-passage', shipId: 'aegis' }), 'captain')))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('Station P stays on its own Reactor path', () => {
  it('offers no candidate-path Station view or Reactor contribution, even with a stored liberation marker', async () => {
    const STATION = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'P')![0];
    const navigation = structuredClone(documents.get('sessions/s1/serverState/navigation')!);
    (navigation.shipGalacticCoordinates as Fields).aegis = STATION;
    (navigation.systemHistory as Record<string, Fields>).aegis = { [STATION]: { coordinate: STATION, candidateDiscovery: {
      id: 'aegis-station-arrival', occurredAt: '2026-10-05T10:00:00.000Z', code: 'P',
      title: organiserSitesForChart('A')[STATION]!.name, source: 'arrival' } } };
    put('sessions/s1/serverState/navigation', navigation);
    put('sessions/s1/serverState/candidateStationLiberations', { [`fleet-1:${STATION}`]: {
      type: 'candidate-station-liberation', sessionId: 's1', groupId: 'fleet-1', coordinate: STATION, chart: 'A',
      sequenceId: 'wolf-p-station-1', sourceId: 'wolf-attack-1', cycle: 5, liberatedAt: '2026-10-05T11:00:00.000Z' } });
    const before = structuredClone([...documents.entries()]);

    const workspace = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }));
    expect(workspace.paths.map(path => path.code)).toEqual([]);
    await expect(handlers.execute(request({ sessionId: 's1', requestId: 'candidate-reactor', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'P', coordinate: STATION, action: 'contribute-reactor', shipId: 'aegis' })))
      .rejects.toMatchObject({ code: 'invalid-argument', message: expect.stringMatching(/known candidate action/i) });
    expect([...documents.entries()]).toEqual(before);
  });
});

describe('Deep Nebula O stays on its own long-jump path', () => {
  it('offers no candidate-path Nebula view or long jump for a legal, discovered Deep Nebula', async () => {
    const NEBULA = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'O')![0];
    const navigation = structuredClone(documents.get('sessions/s1/serverState/navigation')!);
    (navigation.shipGalacticCoordinates as Fields).aegis = NEBULA;
    (navigation.systemHistory as Record<string, Fields>).aegis = { [NEBULA]: { coordinate: NEBULA, candidateDiscovery: {
      id: 'aegis-nebula-arrival', occurredAt: '2026-10-05T10:00:00.000Z', code: 'O',
      title: organiserSitesForChart('A')[NEBULA]!.name, source: 'arrival' } } };
    put('sessions/s1/serverState/navigation', navigation);
    // A charged, undamaged, fuelled AEGIS at the Nebula: without the exclusion
    // the candidate callable would offer and commit a second Nebula jump path.
    update({ path: 'sessions/s1' }, { maintenanceCycles: { aegis: { turn: 6, step: 0, revision: 1,
      charges: ['jump-drive'], refuelled: [], results: {} } } });
    const before = structuredClone([...documents.entries()]);

    const workspace = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }));
    expect(workspace.paths.map(path => path.code)).toEqual([]);
    await expect(handlers.execute(request({ sessionId: 's1', requestId: 'candidate-nebula', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'O', coordinate: NEBULA, action: 'nebula-jump', shipId: 'aegis' })))
      // #589 F2: the one explicit refusal now stands at the action parser, before any read.
      .rejects.toMatchObject({ code: 'invalid-argument', message: 'The Deep Nebula uses its own long-jump path.' });
    expect([...documents.entries()]).toEqual(before);
  });
});

describe('The N/O rules edition locks once the Nebula follows it (#586)', () => {
  const editionChoice = (requestId: string) => request({ sessionId: 's1', requestId, expectedRevision: 0,
    expectedGroupId: 'fleet-1', instanceId: 'instance1', edition: 'deluxe' }, 'gm');
  const NEBULA = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'O')![0];

  it('lets the facilitator choose Deluxe before any Ring work or Nebula long jump', async () => {
    await expect(handlers.selectEdition(editionChoice('edition-open')))
      .resolves.toMatchObject({ status: 'committed', edition: 'deluxe' });
  });

  it('refuses a new edition once a Nebula long jump is committed and shows the selector locked', async () => {
    put('sessions/s1/serverState/nebulaJumps', { revision: 1, attempts: { aegis: {
      shipId: 'aegis', groupId: 'fleet-1', coordinate: NEBULA, requestId: 'nebula-aegis-1', actorUid: 'admiral',
      cycle: 6, outcome: 'lost', die: 2, scoutModifier: 0, priorLosses: 0, total: 2, threshold: 9,
      fuelSpent: 6, remainingFuel: 14, committedAt: '2026-10-05T11:00:00.000Z' } } });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.selectEdition(editionChoice('edition-late'))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/Nebula long jump/) });
    expect([...documents.entries()]).toEqual(before);
    await expect(handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' })))
      .resolves.toMatchObject({ edition: 'home', editionLocked: true });
  });
});

describe('E1.1 the Ring ending commits the one explained debrief', () => {
  it('freezes the last-group Ring settlement through the real terminal commit for its entitled readers', async () => {
    const { commitTerminal: realCommitTerminal, sessionDebriefProjection } = await import('./sessionDebrief');
    const wired = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
      requireShipAuthority, commitTerminal: realCommitTerminal, serverTimestamp: () => 'server-time' });
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await wired.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    await wired.execute(request(sabotage('final-sabotage', 4), 'gm'));

    const session = documents.get('sessions/s1')!;
    expect(session.phase).toBe('debrief');
    expect(session.gameOutcome).toEqual({ type: 'game-outcome', result: 'success', cause: 'candidate-complete',
      candidateCode: 'N', cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z' });
    const member = sessionDebriefProjection(session.debriefSnapshot, { groupId: 'fleet-1', vesselIds: ['aegis', 'shepherd'] });
    expect(member).toMatchObject({ source: 'candidate', result: 'success', candidate: { code: 'N', groups: [{
      requirements: [{ id: 'N-requirements', status: 'met' }],
      losses: [{ shipId: 'shepherd', reason: 'left-behind' }],
      humanCalls: [{ id: 'ring-far-side-sabotage', cycle: 6 }],
    }] } });
    expect(sessionDebriefProjection(session.debriefSnapshot, { groupId: 'fleet-2', vesselIds: [] })?.candidate)
      .toEqual({ code: 'N', groups: [] });
  });

  it('is wired to the deployed candidate callables with the server survivor ledger', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    const start = source.indexOf('const candidateCallables = createCandidateCallables({');
    const wiring = source.slice(start, source.indexOf('});', start));
    expect(start).toBeGreaterThan(-1);
    expect(wiring).toMatch(/\bcommitTerminal\b/);
    expect(wiring).toMatch(/survivorOutcome: \(session, cycle, occurredAt\) => survivorOutcomeForSession\(/);
  });
});

describe('R2.3 #223 ending through the wired debrief commit', () => {
  it('commits the single-group ending exactly once when the GM sabotages the Ring after the last paid crossing', async () => {
    const ending = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
      requireShipAuthority, commitTerminal: realCommitTerminal, serverTimestamp: () => 'server-time' });
    seedRepairedRing({ aegis: 20, shepherd: 3 });
    const crossing = ringAction('last-crossing', 3, { action: 'ring-passage', shipId: 'aegis' });
    await ending.execute(request(crossing));
    expect(documents.get('sessions/s1')!.phase).toBe('active');

    const final = sabotage('final-ring-sabotage', 4);
    const committed = await ending.execute(request(final, 'gm'));

    const session = documents.get('sessions/s1')!;
    expect(committed).toMatchObject({ status: 'committed', action: 'sabotage-ring' });
    expect(session).toMatchObject({ phase: 'debrief', gameOutcome: { type: 'game-outcome', result: 'success',
      cause: 'candidate-complete', candidateCode: 'N', cycle: 6 } });
    expect(session.debriefSnapshot).toMatchObject({ result: 'success', cause: 'candidate-complete', cycle: 6,
      candidate: { code: 'N', groups: [{ groupId: 'fleet-1',
        humanCalls: [{ id: 'ring-far-side-sabotage', cycle: 6, audience: 'members' }],
        losses: [{ shipId: 'shepherd', reason: 'left-behind', audience: 'members' }],
        path: [{ action: 'ring-repair', result: 'completed', audience: 'members' },
          { action: 'ring-passage', result: 'crossed', shipId: 'aegis', fuelSpent: 5, audience: 'members' },
          { action: 'sabotage-ring', result: 'completed', audience: 'members' }] }] } });
    expect(session.candidateVesselOutcomes).toMatchObject({ aegis: { outcome: 'crossed' },
      shepherd: { outcome: 'left-behind', sourceId: 'final-ring-sabotage' } });
    const ended = structuredClone([...documents.entries()]);

    await expect(ending.execute(request(final, 'gm'))).resolves.toEqual({ ...committed, status: 'replayed' });
    await expect(ending.execute(request(crossing))).resolves.toMatchObject({ status: 'replayed', outcome: 'crossed' });
    await expect(ending.execute(request(sabotage('second-final-sabotage', 5), 'gm')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...documents.entries()]).toEqual(ended);
  });
});

describe('#585 true refusal reason for a crossed ship', () => {
  it('refuses a crossed ship\'s fresh contribution because it has already crossed, not as lost or destroyed', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    // The crossed ship's group record is reopened for materials, so only the ship's own state refuses it.
    const site = structuredClone((documents.get('sessions/s1/serverState/candidates')!.sites as Record<string, Fields>)[RING]!);
    delete site.repairedAt;
    put('sessions/s1/serverState/candidates', { ...documents.get('sessions/s1/serverState/candidates')!,
      sites: { [RING]: { ...site, materials: 2 } } });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('crossed-materials', 4,
      { action: 'contribute-materials', shipId: 'aegis', amount: 1 })))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'This ship has already crossed the Ring. Its original result is retained.' });
    expect([...documents.entries()]).toEqual(before);
  });
});

describe('A ship that reached New Eden by the Ring or the Nebula is out of play (#587)', () => {
  it('closes a crossed ship on the shared per-ship guard, naming the Ring, and leaves the waiting ship in play', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });

    await handlers.execute(request(ringAction('aegis-out', 3, { action: 'ring-passage', shipId: 'aegis' })));

    expect(documents.get('sessions/s1')!.shipActionClosures).toEqual({
      aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 6 },
    });
  });

  it('refuses Ring passage for a ship that already reached New Eden by the Nebula, even through the GM', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const session = documents.get('sessions/s1')!;
    put('sessions/s1', { ...session,
      shipActionClosures: { shepherd: { reason: 'reached-new-eden', via: 'nebula', cycle: 5 } } });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('shepherd-twice', 3,
      { action: 'ring-passage', shipId: 'shepherd' }), 'captain'))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    await expect(handlers.execute(request({ ...ringAction('gm-shepherd', 3,
      { action: 'ring-passage', shipId: 'shepherd' }), instanceId: 'instance1' }, 'gm'))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect([...documents.entries()]).toEqual(before);
  });
});

describe('No ship leaves play while a Wolf attack is unresolved (#594)', () => {
  it('refuses Ring passage during a declared attack, so the ship stays in that attack\'s target ring', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    put('sessions/s1/wolfAttackState/current', { type: 'wolf-attack-state', status: 'declared',
      currentStep: 'targeting', airspaceLocked: true, turn: 6, revision: 1, attackId: 'wolf-attack-594' });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('aegis-during-attack', 3,
      { action: 'ring-passage', shipId: 'aegis' })))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...documents.entries()]).toEqual(before);
    expect(documents.get('sessions/s1')!.shipActionClosures).toBeUndefined();
  });
});

describe('An open candidate panel learns of another member\'s contribution (#602)', () => {
  it('moves only the session header timestamp when a research contribution commits, so open panels re-read', async () => {
    seedRingRepairCrew();
    put('sessions/s1', { ...documents.get('sessions/s1')!, updatedAt: 'before-research' });
    const before = structuredClone(documents.get('sessions/s1')!);

    const research = await handlers.execute(request(ringAction('ring-research-header', 0,
      { action: 'contribute-research', trackIds: FIVE_TRACKS }), 'scientist'));

    expect(research).toMatchObject({ status: 'committed', revision: 1 });
    // The header carries no candidate content: a member outside the group learns only that the session moved.
    expect(documents.get('sessions/s1')).toEqual({ ...before, updatedAt: 'server-time' });
  });

  it('leaves the session header alone when an exact retry replays the original contribution', async () => {
    seedRingRepairCrew();
    const choice = ringAction('ring-research-replay', 0, { action: 'contribute-research', trackIds: FIVE_TRACKS });
    await handlers.execute(request(choice, 'scientist'));
    put('sessions/s1', { ...documents.get('sessions/s1')!, updatedAt: 'after-commit' });

    await expect(handlers.execute(request(choice, 'scientist'))).resolves.toMatchObject({ status: 'replayed' });

    expect(documents.get('sessions/s1')!.updatedAt).toBe('after-commit');
  });
});

describe('An open candidate panel learns of an N/O rules edition change (#606)', () => {
  const editionChoice = (requestId: string, edition: 'home' | 'deluxe') => request({ sessionId: 's1', requestId,
    expectedRevision: 0, expectedGroupId: 'fleet-1', instanceId: 'instance1', edition }, 'gm');

  it('moves the session header timestamp in the same commit as the edition change, and nothing else', async () => {
    put('sessions/s1', { ...documents.get('sessions/s1')!, updatedAt: 'before-edition' });
    const before = structuredClone(documents.get('sessions/s1')!);

    await expect(handlers.selectEdition(editionChoice('edition-header', 'deluxe')))
      .resolves.toMatchObject({ status: 'committed', revision: 1, edition: 'deluxe' });

    // The header carries no candidate content, only the fact that the session moved.
    expect(documents.get('sessions/s1')).toEqual({ ...before, updatedAt: 'server-time' });
  });

  it('leaves the session header alone when the edition does not change or a retry replays', async () => {
    put('sessions/s1', { ...documents.get('sessions/s1')!, updatedAt: 'before-edition' });

    await expect(handlers.selectEdition(editionChoice('edition-same', 'home')))
      .resolves.toMatchObject({ status: 'committed', revision: 0 });
    expect(documents.get('sessions/s1')!.updatedAt).toBe('before-edition');

    await handlers.selectEdition(editionChoice('edition-change', 'deluxe'));
    put('sessions/s1', { ...documents.get('sessions/s1')!, updatedAt: 'after-commit' });
    await expect(handlers.selectEdition(editionChoice('edition-change', 'deluxe')))
      .resolves.toMatchObject({ status: 'replayed' });
    expect(documents.get('sessions/s1')!.updatedAt).toBe('after-commit');
  });
});

describe('A fleet that reaches New Eden by more than one route settles once (server review 1)', () => {
  it.each([
    // #609: the success names the route of the fleet's earliest arrival, so the earlier Nebula arrival names O.
    ['reached New Eden by the Nebula', { reason: 'reached-new-eden', via: 'nebula', cycle: 5 }, 'O'],
    ['gave its Reactor to the Station', { reason: 'reactor-given-to-station', cycle: 5 }, 'N'],
  ])('ends the game in success when the other group\'s only ship %s before the Ring group settles', async (_label, closure, code) => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    addSecondFleetGroup();
    put('sessions/s1', { ...documents.get('sessions/s1')!, shipActionClosures: { gemini: closure } });
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));

    await handlers.execute(request(sabotage('far-side-sabotage', 4), 'gm'));

    expect(commitTerminal).toHaveBeenCalledTimes(1);
    expect(commitTerminal.mock.calls[0]![3]).toMatchObject({ source: 'candidate',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: code, cycle: 6 } });
  });
});

describe('After the ending only a stored receipt replays a Ring crossing (server review 5)', () => {
  it('refuses a fresh request for a crossed ship once the game has ended, writing no new receipt', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const original = await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    put('sessions/s1', { ...documents.get('sessions/s1')!, phase: 'debrief' });
    const closed = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' }))))
      .resolves.toEqual({ ...original, status: 'replayed' });
    await expect(handlers.execute(request(ringAction('aegis-after-ending', 4, { action: 'ring-passage', shipId: 'aegis' }))))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...documents.entries()]).toEqual(closed);
  });
});

describe('Ring research and shuttle commitments respect the shared ship closure (server review 6)', () => {
  const reachedByNebula = { reason: 'reached-new-eden', via: 'nebula', cycle: 6 };

  it('refuses research from the Shepherd once it is out of play, changing nothing', async () => {
    seedRingRepairCrew();
    put('sessions/s1', { ...documents.get('sessions/s1')!, shipActionClosures: { shepherd: reachedByNebula } });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('closed-research', 0,
      { action: 'contribute-research', trackIds: FIVE_TRACKS }), 'scientist')))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect([...documents.entries()]).toEqual(before);
  });

  it('refuses an Engineering Shuttle whose host ship is out of play, changing nothing', async () => {
    seedRingRepairCrew();
    put('sessions/s1', { ...documents.get('sessions/s1')!, shipActionClosures: { aegis: reachedByNebula } });
    const before = structuredClone([...documents.entries()]);

    await expect(handlers.execute(request(ringAction('closed-host-shuttle', 0,
      { action: 'commit-engineering-shuttle', shuttleId: 'philia' }), 'engineer')))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect([...documents.entries()]).toEqual(before);
  });
});

describe('Only the facilitator read loads the private calculation audits (server review 9)', () => {
  const AUDITS = 'sessions/s1/candidateCalculationAudits';

  it('reads no calculation audits for a member workspace read or a candidate action', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));

    expect(transactionReads).not.toContain(AUDITS);
  });

  it('still gives the facilitator its group\'s private calculations', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));
    const gm = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1', instanceId: 'instance1' }, 'gm'));

    expect(gm.privateCalculations).toEqual([expect.objectContaining({ requestId: 'aegis-crossing' })]);
  });
});

describe('A mixed-route Ring ending explains every route and names the first arrival (#609)', () => {
  it('explains the other group\'s earlier Nebula arrival with its open die to that group alone, and names the Nebula', async () => {
    const { sessionDebriefProjection } = await import('./sessionDebrief');
    const wired = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
      requireShipAuthority, commitTerminal: realCommitTerminal, serverTimestamp: () => 'server-time' });
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    addSecondFleetGroup();
    // Fleet 2's Gemini reached New Eden by the Nebula in cycle 5, a cycle before the Ring crossing.
    put('sessions/s1', { ...documents.get('sessions/s1')!,
      shipActionClosures: { gemini: { reason: 'reached-new-eden', via: 'nebula', cycle: 5 } } });
    put('sessions/s1/serverState/nebulaJumps', { revision: 1, attempts: { gemini: {
      shipId: 'gemini', groupId: 'fleet-2', coordinate: '0408', requestId: 'nebula-gemini', actorUid: 'pilot', cycle: 5,
      outcome: 'reached', die: 5, scoutModifier: 4, priorLosses: 0, total: 9, threshold: 9, fuelSpent: 3,
      remainingFuel: 7, committedAt: '2026-10-05T09:00:00.000Z' } } });
    await wired.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));

    await wired.execute(request(sabotage('final-sabotage', 4), 'gm'));

    const session = documents.get('sessions/s1')!;
    expect(session).toMatchObject({ phase: 'debrief', gameOutcome: { result: 'success', candidateCode: 'O', cycle: 6 } });
    expect(sessionDebriefProjection(session.debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['gemini'] }))
      .toMatchObject({ candidate: { code: 'O', groups: [{ requirements: [{ id: 'O-requirements', status: 'met' }],
        rolls: [{ id: 'gemini', result: 'success' }, { id: 'gemini-die', face: 5, result: 'success' }],
        path: [{ action: 'nebula-jump', result: 'reached', shipId: 'gemini', fuelSpent: 3 }] }] } });
    expect(sessionDebriefProjection(session.debriefSnapshot, { groupId: 'fleet-1', vesselIds: ['aegis', 'shepherd'] }))
      .toMatchObject({ candidate: { groups: [{ requirements: [{ id: 'N-requirements', status: 'met' }],
        losses: [{ shipId: 'shepherd', reason: 'left-behind' }] }] } });
    // 613-A-parity: the Gemini's group rolled its die in the open; the Ring group (fleet 1) reads no face.
    expect(sessionDebriefProjection(session.debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['gemini'] }))
      .toMatchObject({ candidate: { groups: [{
        rolls: expect.arrayContaining([{ id: 'gemini-die', face: 5, result: 'success' }]) }] } });
    expect(JSON.stringify(sessionDebriefProjection(session.debriefSnapshot, { groupId: 'fleet-1', vesselIds: ['aegis', 'shepherd'] })))
      .not.toMatch(/face/);
    expect(sessionDebriefProjection(session.debriefSnapshot, { groupId: 'gm', vesselIds: [], gm: true })).toMatchObject({
      candidate: { groups: expect.arrayContaining([expect.objectContaining({ groupId: 'fleet-2',
        rolls: expect.arrayContaining([{ id: 'gemini-die', face: 5, result: 'success', audience: 'members' }]) })]) } });
  });
});

describe('The candidate path keeps no dead Station P authority (#613)', () => {
  it('reads no Station liberation record for a workspace read or a candidate action', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    await handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' })));

    // The Station keeps its own Reactor path (contributeAncientStationReactor), so the candidate path never
    // builds a Station site and needs no liberation authority.
    expect(transactionReads).not.toContain('sessions/s1/serverState/candidateStationLiberations');
  });
});

describe('A member held for placement mid-split reads no part\'s candidate reveals (#654)', () => {
  /** fleet-1 has found the Ring; fleet-2 flies apart; a late joiner waits in fleet-1 with no role, seat or console. */
  function seedHeldJoiner() {
    addSecondFleetGroup();
    put('sessions/s1/players/held', { role: 'player', connected: true, fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
      memberUids: ['admiral', 'captain', 'gm', 'held'] });
  }

  it('refuses the held member the holding part\'s candidate workspace', async () => {
    seedHeldJoiner();

    const held = handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'held'));

    await expect(held).rejects.toMatchObject({ code: 'permission-denied',
      message: 'Candidate operations open once the facilitator gives you a role in your part of the fleet.' });
  });

  it('still gives a placed member of the holding part its Ring reveal', async () => {
    seedHeldJoiner();

    const placed = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));

    expect(ringPath(placed)).toMatchObject({ code: 'N', coordinate: RING });
  });

  it('gives the other part only its own, empty, candidate workspace', async () => {
    seedHeldJoiner();

    const other = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-2' }, 'pilot'));

    expect(other.paths).toEqual([]);
    expect(JSON.stringify(other)).not.toContain(RING);
  });
});

// #645 M1: an ended role (awaiting a re-role, or the Wolf Commander, who serves no vessel)
// no longer serves the part, so the server refuses it the part's candidate workspace, and the
// refusal names no site, coordinate or ship of that part (#660).
describe('An ended role reads no part\'s candidate workspace (#645)', () => {
  it.each([
    ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('refuses a member who is %s, naming none of the part\'s details', async (_state, fields) => {
    put('sessions/s1/players/ended', { role: 'player', connected: true, assignedRoleId: 'shepherd-captain', seatId: null,
      activeConsoleRoleId: null, fleetGroupId: 'fleet-1', ...fields });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
      memberUids: ['admiral', 'captain', 'gm', 'ended'] });

    const outcome = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'ended'))
      .then((workspace: unknown) => ({ read: workspace }), (error: { code: string; message: string }) => error);

    expect(outcome).toMatchObject({ code: 'permission-denied' });
    expect(JSON.stringify(outcome)).not.toMatch(new RegExp(`${RING}|${RING_TITLE}|aegis|shepherd`, 'i'));
  });

  it('still gives the serving crew of the same part its Ring reveal', async () => {
    put('sessions/s1/players/ended', { role: 'player', connected: true, assignedRoleId: 'shepherd-captain', seatId: null,
      activeConsoleRoleId: null, fleetGroupId: 'fleet-1', replacementRoleId: 'wolf-commander' });

    const crew = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));

    expect(ringPath(crew)).toMatchObject({ code: 'N', coordinate: RING });
  });
});

describe('#623 candidate paths advance the changed ship\'s action revision', () => {
  it('advances the vessel action revision of the contributing ship only (#623)', async () => {
    seedRingRepairCrew();
    documents.get('sessions/s1')!.vesselActionRevisions = { aegis: 4, shepherd: 9 };
    await expect(handlers.execute(request(ringAction('ring-materials-revision', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 4 })))).resolves.toMatchObject({ status: 'committed' });
    expect(documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ aegis: 5, shepherd: 9 });
  });
});

// #669: in a split fleet each part's candidate work moves only that part's
// revision. Part B never reads a count of part A's Ring actions, and A's commit
// never makes B's in-flight request stale. Within one part a stale request is
// still refused, and an unsplit fleet keeps the one revision it always had.
//
// Risk review S1: the per-part record is written only once a release turns on
// the server's write gate. 0.5.95 ships it off, reading and checking a record
// if one exists and behaving otherwise exactly as the base. The per-part tests
// run the gate on through the callables' test-only override.
/** fleet-1 (Aegis, Shepherd) and fleet-2 (Dione) have each found the Ring; earlier work left revision 3. */
function seedSplitRing(candidates: Fields = { revision: 3, edition: 'home', sites: {} }) {
  const session = documents.get('sessions/s1')!;
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['pilot', 'gm'] });
  put('sessions/s1/players/pilot', { role: 'player', connected: true, assignedRoleId: 'dione-captain',
    seatId: 'dione-captain', fleetGroupId: 'fleet-2' });
  put('sessions/s1', { ...session, activeVesselIds: ['aegis', 'shepherd', 'dione'],
    activeRoleIds: ['admiral', 'shepherd-captain', 'dione-captain'],
    shipResources: { ...(session.shipResources as Fields),
      dione: { ore: 0, fuel: 20, materials: 10, food: 10, water: 10, securityTeams: 1 } },
    shipSurvivors: { ...(session.shipSurvivors as Fields), dione: 5000 } });
  discoverRing(['aegis', 'dione']);
  put('sessions/s1/serverState/candidates', candidates);
}
/** The release that turns the per-part write gate on, through the test-only override. */
const partHandlers = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
  requireShipAuthority, commitTerminal, serverTimestamp: () => 'server-time', partRevisionWrites: true });
type CandidateHandlers = typeof handlers;
/**
 * 0.5.95 as deployed: its callables write no per-part record. Once the next release turns the gate
 * on, the default `handlers` are that release, so the 0.5.95 build keeps its own explicit setting.
 *
 * #669 phase 2 review N2: this stands for 0.5.95 by its write flag alone, not by frozen 0.5.95 code.
 * It runs this build's callables with `partRevisionWrites: false`, so it proves how a build that
 * writes no per-part record mixes with one that does on the same stored candidates document. It
 * does not prove that anything else 0.5.95 did matches this build: its refusal order, parsing,
 * workspace fields, reveals and ending path are not modelled, and any later change to those runs
 * here as if 0.5.95 had it. No frozen-copy differential is kept: 0.5.95 is below every current
 * rollback floor, so no live deploy window mixes with it.
 */
const offHandlers = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
  requireShipAuthority, commitTerminal, serverTimestamp: () => 'server-time', partRevisionWrites: false });
const partAction = (groupId: string, requestId: string, expectedRevision: number, shipId: string) =>
  ({ ...ringAction(requestId, expectedRevision, { action: 'contribute-materials', shipId, amount: 1 }), expectedGroupId: groupId });
const PART = { 'fleet-1': { uid: 'admiral', shipId: 'aegis' }, 'fleet-2': { uid: 'pilot', shipId: 'dione' } } as const;
type Part = keyof typeof PART;
const readPart = async (h: CandidateHandlers, groupId: Part) =>
  (await h.read(request({ sessionId: 's1', expectedGroupId: groupId }, PART[groupId].uid))).revision;
const contributeAs = (h: CandidateHandlers, groupId: Part, requestId: string, expectedRevision: number) =>
  h.execute(request(partAction(groupId, requestId, expectedRevision, PART[groupId].shipId), PART[groupId].uid));
const STALE = 'Candidate revision changed; refresh the live record.';
const storedCandidates = () => documents.get('sessions/s1/serverState/candidates') as Fields;

describe('A split fleet keeps each part\'s candidate revision its own once per-part writes are on (#669)', () => {
  const partRevision = (groupId: Part) => readPart(partHandlers, groupId);

  it('leaves part B\'s revision and pending request untouched by part A\'s commit, and still refuses A\'s stale request', async () => {
    seedSplitRing();
    const bRead = await partRevision('fleet-2');
    const aRead = await partRevision('fleet-1');

    await expect(contributeAs(partHandlers, 'fleet-1', 'a-materials', aRead)).resolves.toMatchObject({ status: 'committed' });

    expect(await partRevision('fleet-2')).toBe(bRead);
    const bCommit = await contributeAs(partHandlers, 'fleet-2', 'b-materials', bRead);
    expect(bCommit).toMatchObject({ status: 'committed', summary: '1/10 Ring materials committed.' });
    // S2/M11: B's own commit moves B by one, never by A's commits since.
    expect(bCommit.revision).toBe(bRead + 1);
    expect(await partRevision('fleet-2')).toBe(bRead + 1);
    // A request part A read before its own commit is still refused as stale, and changes nothing.
    const before = structuredClone([...documents.entries()]);
    await expect(contributeAs(partHandlers, 'fleet-1', 'a-stale', aRead))
      .rejects.toMatchObject({ code: 'failed-precondition', message: STALE });
    expect([...documents.entries()]).toEqual(before);
  });

  it('replays each part\'s committed request exactly when its revision differs from the session-wide one (S2/M5)', async () => {
    seedSplitRing();
    const first = await contributeAs(partHandlers, 'fleet-1', 'a-replay', await partRevision('fleet-1'));
    const second = await contributeAs(partHandlers, 'fleet-2', 'b-replay', await partRevision('fleet-2'));
    const settled = structuredClone([...documents.entries()]);

    await expect(contributeAs(partHandlers, 'fleet-1', 'a-replay', 3)).resolves.toEqual({ ...first, status: 'replayed' });
    await expect(contributeAs(partHandlers, 'fleet-2', 'b-replay', 3)).resolves.toEqual({ ...second, status: 'replayed' });
    expect([...documents.entries()]).toEqual(settled);
  });

  it('moves every part\'s revision when the facilitator changes the N/O edition both parts follow', async () => {
    seedSplitRing();
    const aRead = await partRevision('fleet-1');
    const bRead = await partRevision('fleet-2');

    await expect(partHandlers.selectEdition(request({ sessionId: 's1', requestId: 'edition-split', expectedRevision: aRead,
      expectedGroupId: 'fleet-1', instanceId: 'instance1', edition: 'deluxe' }, 'gm'))).resolves.toMatchObject({ status: 'committed' });

    await expect(contributeAs(partHandlers, 'fleet-2', 'b-before-edition', bRead)).rejects.toMatchObject({ message: STALE });
    await expect(contributeAs(partHandlers, 'fleet-1', 'a-before-edition', aRead)).rejects.toMatchObject({ message: STALE });
  });

  it('refuses a part\'s earlier request after a write that moved only the session-wide revision, as an older build writes', async () => {
    seedSplitRing();
    const aRead = await partRevision('fleet-1');
    await contributeAs(partHandlers, 'fleet-1', 'a-first', aRead);
    const aAfter = await partRevision('fleet-1');
    const bBefore = await partRevision('fleet-2');
    // A rolled-back build commits part A's next contribution: it moves `revision` and the site, nothing else.
    const stored = structuredClone(storedCandidates()) as { revision: number; sites: Record<string, Fields> };
    stored.revision += 1; stored.sites[RING]!.materials = 2;
    put('sessions/s1/serverState/candidates', stored);

    await expect(contributeAs(partHandlers, 'fleet-1', 'a-after-rollback', aAfter)).rejects.toMatchObject({ message: STALE });
    const aCurrent = await partRevision('fleet-1');
    expect(aCurrent).toBeGreaterThan(aAfter);
    // S2/M8: once A's next commit restarts the record, B keeps the number it read after the older write,
    // and B's request from before that write still never matches again.
    const bAfterOlderWrite = await partRevision('fleet-2');
    await expect(contributeAs(partHandlers, 'fleet-1', 'a-refetched', aCurrent))
      .resolves.toMatchObject({ status: 'committed', summary: '3/10 Ring materials committed.' });
    expect(await partRevision('fleet-2')).toBe(bAfterOlderWrite);
    await expect(contributeAs(partHandlers, 'fleet-2', 'b-before-older-write', bBefore)).rejects.toMatchObject({ message: STALE });
  });
});

describe('0.5.95 ships per-part candidate writes off: the base behaviour, reading a record if one exists (#669, S1)', () => {
  it('keeps the session-wide revision for a split fleet and stores no per-part record', async () => {
    seedSplitRing();
    expect(await readPart(offHandlers, 'fleet-2')).toBe(3);

    await expect(contributeAs(offHandlers, 'fleet-1', 'a-off', 3)).resolves.toMatchObject({ status: 'committed', revision: 4 });

    // Exactly as before #669: part A's commit moves part B's number and stales B's earlier request.
    expect(await readPart(offHandlers, 'fleet-2')).toBe(4);
    await expect(contributeAs(offHandlers, 'fleet-2', 'b-off-stale', 3)).rejects.toMatchObject({ message: STALE });
    await expect(contributeAs(offHandlers, 'fleet-2', 'b-off', 4)).resolves.toMatchObject({ status: 'committed', revision: 5 });
    expect(documents.get('sessions/s1/actionAudits/b-off')).toMatchObject({ revision: 5 });
    expect(storedCandidates()).toEqual({ revision: 5, edition: 'home', sites: expect.any(Object) });
  });

  it('reads and checks a record the next release wrote, never accepts the session-wide number, and leaves the record behind on its own write', async () => {
    const record = { asOfRevision: 6, base: 3, parts: { 'fleet-1': 5, 'fleet-2': 4 } };
    seedSplitRing({ revision: 6, edition: 'home', sites: {}, partRevisions: record });
    expect([await readPart(offHandlers, 'fleet-1'), await readPart(offHandlers, 'fleet-2')]).toEqual([5, 4]);

    await expect(contributeAs(offHandlers, 'fleet-2', 'b-session-number', 6)).rejects.toMatchObject({ message: STALE });
    await expect(contributeAs(offHandlers, 'fleet-2', 'b-own-number', 4)).resolves.toMatchObject({ status: 'committed', revision: 7 });

    // Its write moves only the session-wide revision, as the base does, so every part now reads that.
    expect(storedCandidates()).toMatchObject({ revision: 7, partRevisions: record });
    expect([await readPart(offHandlers, 'fleet-1'), await readPart(offHandlers, 'fleet-2')]).toEqual([7, 7]);
  });
});

// The next release's deploy or rollback window: its callables (writes on) and
// 0.5.95's (writes off) serve the same game at once, as the review's S1
// scenarios replay them. Both builds compute every number from the stored
// record the same way, so no part stalls and no stale request matches again.
describe('The release that turns per-part writes on, mixed with 0.5.95 in one deploy window (#669, S1)', () => {
  it('forward deploy: a part reading through 0.5.95 commits through the new execute on its first try', async () => {
    seedSplitRing();
    for (let round = 0; round < 3; round++) {
      await contributeAs(partHandlers, 'fleet-1', `a-forward-${round}`, await readPart(offHandlers, 'fleet-1'));
      const bRead = await readPart(offHandlers, 'fleet-2');
      await expect(contributeAs(partHandlers, 'fleet-2', `b-forward-${round}`, bRead))
        .resolves.toMatchObject({ status: 'committed', revision: bRead + 1 });
    }
  });

  it('rollback: a part reading through the new build commits through 0.5.95\'s execute, and every part then re-reads one number', async () => {
    seedSplitRing();
    await contributeAs(partHandlers, 'fleet-1', 'a-1', await readPart(partHandlers, 'fleet-1'));
    await contributeAs(partHandlers, 'fleet-2', 'b-1', await readPart(partHandlers, 'fleet-2'));
    await contributeAs(partHandlers, 'fleet-1', 'a-2', await readPart(partHandlers, 'fleet-1'));
    const aRead = await readPart(partHandlers, 'fleet-1');

    await expect(contributeAs(offHandlers, 'fleet-2', 'b-rollback', await readPart(partHandlers, 'fleet-2')))
      .resolves.toMatchObject({ status: 'committed' });

    await expect(contributeAs(offHandlers, 'fleet-1', 'a-rollback-stale', aRead)).rejects.toMatchObject({ message: STALE });
    const aNow = await readPart(partHandlers, 'fleet-1');
    expect(aNow).toBe(await readPart(offHandlers, 'fleet-1'));
    await expect(contributeAs(offHandlers, 'fleet-1', 'a-rollback', aNow)).resolves.toMatchObject({ status: 'committed' });
  });

  it('never lets a part\'s number read through 0.5.95 match again after that part\'s later commits (the review\'s ABA)', async () => {
    seedSplitRing();
    await contributeAs(partHandlers, 'fleet-1', 'a-1', await readPart(partHandlers, 'fleet-1'));
    await contributeAs(partHandlers, 'fleet-1', 'a-2', await readPart(partHandlers, 'fleet-1'));
    const bOld = await readPart(offHandlers, 'fleet-2');

    await contributeAs(partHandlers, 'fleet-2', 'b-1', await readPart(partHandlers, 'fleet-2'));
    await contributeAs(partHandlers, 'fleet-2', 'b-2', await readPart(partHandlers, 'fleet-2'));

    await expect(contributeAs(partHandlers, 'fleet-2', 'b-old-view', bOld)).rejects.toMatchObject({ message: STALE });
    await expect(contributeAs(offHandlers, 'fleet-2', 'b-old-view-again', bOld)).rejects.toMatchObject({ message: STALE });
  });
});

// #669 phase 2: the release after 0.5.95 is live everywhere turns the server's
// per-part write gate on. These run the deployed callables (`handlers`, built
// as index.ts builds them, with no test-only override), so they pin the value
// the release ships, not a value a test forces.
describe('The deployed candidate callables keep each part\'s revision its own in a split fleet (#669 phase 2)', () => {
  it('leaves part B\'s revision and pending request untouched by part A\'s commit, and still refuses A\'s stale request', async () => {
    seedSplitRing();
    expect([await readPart(handlers, 'fleet-1'), await readPart(handlers, 'fleet-2')]).toEqual([3, 3]);

    await expect(contributeAs(handlers, 'fleet-1', 'a-live', 3)).resolves.toMatchObject({ status: 'committed', revision: 4 });

    // Part B never sees part A's Ring work counted, and its request from before A's commit still commits.
    expect(await readPart(handlers, 'fleet-2')).toBe(3);
    await expect(contributeAs(handlers, 'fleet-2', 'b-live', 3))
      .resolves.toMatchObject({ status: 'committed', revision: 4, summary: '1/10 Ring materials committed.' });
    expect([await readPart(handlers, 'fleet-1'), await readPart(handlers, 'fleet-2')]).toEqual([4, 4]);
    // Within one part a stale request is still refused, and changes nothing.
    const before = structuredClone([...documents.entries()]);
    await expect(contributeAs(handlers, 'fleet-1', 'a-live-stale', 3)).rejects.toMatchObject({ code: 'failed-precondition', message: STALE });
    expect([...documents.entries()]).toEqual(before);
  });

  // Review R2 (M6): the facilitator's private calculation record carries the part's own revision.
  it('gives the facilitator each part\'s calculation record at that part\'s own revision', async () => {
    seedSplitRing();
    await contributeAs(handlers, 'fleet-1', 'a-audited', 3);
    await contributeAs(handlers, 'fleet-2', 'b-audited', 3);

    const gmView = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-2', instanceId: 'instance1' }, 'gm'));

    expect(gmView.privateCalculations).toEqual([expect.objectContaining({ requestId: 'b-audited', groupId: 'fleet-2', revision: 4 })]);
  });

  // Review R2 (M3e): the edition admission checks the facilitator against the part's own revision.
  it('confirms the unchanged N/O edition against the part\'s own revision after another part\'s Ring work', async () => {
    seedSplitRing();
    await contributeAs(handlers, 'fleet-1', 'a-before-confirm', 3);

    await expect(handlers.selectEdition(request({ sessionId: 's1', requestId: 'edition-confirm-b', expectedRevision: 3,
      expectedGroupId: 'fleet-2', instanceId: 'instance1', edition: 'home' }, 'gm')))
      .resolves.toMatchObject({ status: 'committed', revision: 3, summary: 'N/O rules edition remains Home.' });
  });

  // Review S1 (#669 phase 2): a part with no record entry of its own stays at its seed through two of the other
  // part's commits (base re-seeding, W3), and its commit reply carries its own number (R4).
  it('keeps part B at its seed revision through two of part A\'s commits, and gives B its own reply and read', async () => {
    seedSplitRing();
    await expect(contributeAs(handlers, 'fleet-1', 'pin-a1', 3)).resolves.toMatchObject({ status: 'committed', revision: 4 });
    await expect(contributeAs(handlers, 'fleet-1', 'pin-a2', 4)).resolves.toMatchObject({ status: 'committed', revision: 5 });
    expect(await readPart(handlers, 'fleet-2')).toBe(3);
    await expect(contributeAs(handlers, 'fleet-2', 'pin-b1', 3)).resolves.toMatchObject({ status: 'committed', revision: 4 });
    expect([await readPart(handlers, 'fleet-1'), await readPart(handlers, 'fleet-2')]).toEqual([5, 4]);
  });
});

// #589 release 2: the candidate path builds only Ring (N) sites, and the Station
// (P) keeps its own liberation and Reactor path, so the workspace stops sending
// the Station wire fields #620 release 1 left in place. Every client since that
// release (0.5.9x) neither needs nor keeps them; candidateService.test.ts parses
// this server's real workspace with the shipped client.
const STATION_PATH_FIELDS = ['liberated', 'chargeCapacity', 'requiredCapacity', 'reactorShipIds', 'activated'];
describe('#589 release 2: the candidate workspace carries no Station (P) wire fields', () => {
  it('sends a member and the facilitator a Ring path and ships without any Station field', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const member = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    const gm = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1', instanceId: 'instance1' }, 'gm'));

    for (const workspace of [member, gm]) {
      const ring = ringPath(workspace)!;
      expect(ring).toMatchObject({ code: 'N', coordinate: RING, repaired: true });
      for (const field of STATION_PATH_FIELDS) expect(ring).not.toHaveProperty(field);
      expect((ring.ships as Fields[]).map(ship => ship.shipId)).toEqual(['aegis', 'shepherd']);
      for (const ship of ring.ships as Fields[]) expect(ship).not.toHaveProperty('reactorCapacity');
    }
  });
});

// #589 release 2: a live session may hold candidate state written before the
// Station and the Deep Nebula left the candidate path, with stored O and P
// sites. It must still load and play, and its old records must survive a Ring
// commit untouched, so a rollback to 0.6.1 reads them as before.
describe('#589 a session holding stored Station (P) and Deep Nebula (O) candidate sites still loads and plays', () => {
  const STATION = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'P')![0];
  const NEBULA = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'O')![0];
  const storedStation = { code: 'P', coordinate: STATION, groupId: 'fleet-1', materials: 0, researchIds: [],
    ships: {}, reactors: { aegis: 5, shepherd: 4 }, liberatedSourceId: 'wolf-attack-1',
    activatedAt: '2026-10-04T11:00:00.000Z' };
  const storedNebula = { code: 'O', coordinate: NEBULA, groupId: 'fleet-2', materials: 0, researchIds: [],
    reactors: {}, ships: { dione: { type: 'candidate-action-result', status: 'committed', sessionId: 's1',
      requestId: 'dione-nebula', revision: 2, code: 'O', action: 'nebula-jump', summary: 'Nebula long jump committed.',
      outcome: 'reached', fuelSpent: 3, remainingFuel: 7 } } };

  it('reads the Ring workspace and commits a Ring passage, leaving the stored O and P sites as they were', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    const candidates = documents.get('sessions/s1/serverState/candidates')!;
    put('sessions/s1/serverState/candidates', { ...candidates, sites: { ...(candidates.sites as Fields),
      [`fleet-1:${STATION}`]: storedStation, [NEBULA]: storedNebula } });

    const member = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    expect(member.paths.map(path => path.code)).toEqual(['N']);
    const gm = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1', instanceId: 'instance1' }, 'gm'));
    expect(gm.paths.map(path => path.code)).toEqual(['N']);

    await expect(handlers.execute(request(ringAction('aegis-crossing', 3, { action: 'ring-passage', shipId: 'aegis' }))))
      .resolves.toMatchObject({ status: 'committed', outcome: 'crossed' });
    const sites = storedCandidates().sites as Fields;
    expect(sites[`fleet-1:${STATION}`]).toEqual(storedStation);
    expect(sites[NEBULA]).toEqual(storedNebula);
    expect((sites[RING] as Fields).ships).toHaveProperty('aegis');
  });
});

// Risk review 589-669 N3: the rollback floor's stored-state shape. 0.6.4's floor is
// 0.6.3, whose Functions parse every stored candidate site as below and refuse a
// site without a `reactors` record. This is 0.6.3's check (b0365a4ec,
// functions/src/candidatePaths.ts, parseCandidateState and its site and per-part
// checks), frozen: 0.6.4's own parser may accept more, so only this copy says
// whether a rolled-back build still reads what 0.6.4 writes. Retire it in the
// release whose floor reads a site without `reactors` (#589 F4 stage 2, 0.6.5).
const FLOOR_0_6_3 = (() => {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
  const counter = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
  const REPLY_FIELDS = ['type', 'status', 'sessionId', 'requestId', 'revision', 'code', 'action',
    'summary', 'outcome', 'fuelSpent', 'remainingFuel'];
  const site = (key: string, value: unknown, materialRequirement: number): boolean =>
    !(!isRecord(value) || typeof value.coordinate !== 'string' || !/^\d{4}$/.test(value.coordinate) ||
      (key !== value.coordinate && key !== `${value.groupId}:${value.coordinate}`) ||
      !['N', 'O', 'P'].includes(String(value.code)) || !/^fleet-[1-9]\d*$/.test(String(value.groupId)) ||
      !counter(value.materials) || value.materials > materialRequirement || !Array.isArray(value.researchIds) ||
      value.researchIds.length > 5 || new Set(value.researchIds).size !== value.researchIds.length ||
      value.researchIds.some(track => typeof track !== 'string' || !Object.hasOwn(ENDEAVOUR_RESEARCH_TRACKS, track)) ||
      !isRecord(value.ships) || !isRecord(value.reactors) ||
      Object.values(value.reactors).some(capacity => !counter(capacity) || capacity < 1 || capacity > 10) ||
      Object.values(value.ships).some(reply => !isRecord(reply) || reply.type !== 'candidate-action-result' ||
        Object.keys(reply).some(field => !REPLY_FIELDS.includes(field)) || !id(reply.sessionId) ||
        reply.code !== value.code || reply.action !== (value.code === 'N' ? 'ring-passage' : 'nebula-jump') ||
        typeof reply.summary !== 'string' || reply.summary.length > 1000 ||
        (reply.fuelSpent !== undefined && !counter(reply.fuelSpent)) ||
        (reply.remainingFuel !== undefined && !counter(reply.remainingFuel)) ||
        reply.status !== 'committed' || !counter(reply.revision) || !id(reply.requestId) ||
        !['crossed', 'reached', 'lost'].includes(String(reply.outcome))));
  const partRevisions = (value: unknown): boolean =>
    isRecord(value) && Object.keys(value).length === 3 && counter(value.asOfRevision) && counter(value.base) &&
    isRecord(value.parts) && Object.entries(value.parts).every(([groupId, revision]) =>
      /^fleet-[1-9]\d*$/.test(groupId) && counter(revision));
  /** The first stored site key 0.6.3 refuses, 'state' for a malformed record, or undefined when it reads it all. */
  return (raw: unknown): string | undefined => {
    if (raw === undefined) return undefined;
    if (!isRecord(raw) || !counter(raw.revision) || !isRecord(raw.sites) ||
        (raw.edition !== undefined && raw.edition !== 'home' && raw.edition !== 'deluxe') ||
        (raw.partRevisions !== undefined && !partRevisions(raw.partRevisions))) return 'state';
    const materialRequirement = raw.edition === 'deluxe' ? 15 : 10;
    return Object.entries(raw.sites).find(([key, value]) => !site(key, value, materialRequirement))?.[0];
  };
})();

describe('#589 every candidate write still reads under the 0.6.3 rollback floor (risk review 589-669 N3)', () => {
  it('stores a new Ring site, Reactor record included, that 0.6.3 reads', async () => {
    await expect(handlers.execute(request(ringAction('n3-materials', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 1 }))))
      .resolves.toMatchObject({ status: 'committed' });
    const stored = storedCandidates();
    expect((stored.sites as Record<string, Fields>)[RING]).toMatchObject({ code: 'N', materials: 1, reactors: {} });
    expect(FLOOR_0_6_3(stored)).toBeUndefined();
  });
  it('stores an edition change over a held Station site that 0.6.3 reads', async () => {
    const STATION = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'P')![0];
    put('sessions/s1/serverState/candidates', { revision: 0, edition: 'home', sites: { [`fleet-1:${STATION}`]: {
      code: 'P', coordinate: STATION, groupId: 'fleet-1', materials: 0, researchIds: [], ships: {},
      reactors: { aegis: 5 } } } });
    await expect(handlers.selectEdition(request({ sessionId: 's1', requestId: 'n3-edition', expectedRevision: 0,
      expectedGroupId: 'fleet-1', instanceId: 'instance1', edition: 'deluxe' }, 'gm')))
      .resolves.toMatchObject({ status: 'committed', edition: 'deluxe' });
    expect(storedCandidates()).toMatchObject({ edition: 'deluxe', revision: 1 });
    expect(FLOOR_0_6_3(storedCandidates())).toBeUndefined();
  });
  it('is a real floor: it refuses a site without its Reactor record, as 0.6.3 does', () => {
    expect(FLOOR_0_6_3({ revision: 1, sites: { [RING]: { code: 'N', coordinate: RING, groupId: 'fleet-1',
      materials: 1, researchIds: [], ships: {} } } })).toBe(RING);
  });
});

// #589 F4 stage 1: 0.6.4 reads a stored site without `reactors` (0.6.5 may write one) and,
// because the 0.6.3 rollback floor refuses that absence, writes the record back on its next commit.
describe('#589 a stored site without a Reactor record still loads, and the next write restores the record', () => {
  const ringWithout = () => ({ code: 'N', coordinate: RING, groupId: 'fleet-1', materials: 10,
    researchIds: FIVE_TRACKS, shuttleId: 'philia', repairedAt: '2026-10-05T11:00:00.000Z', ships: {} });
  it('reads the Ring workspace and commits a passage that stores the site in the 0.6.3 shape', async () => {
    seedRepairedRing({ aegis: 20, shepherd: 20 });
    put('sessions/s1/serverState/candidates', { revision: 3, edition: 'home', sites: { [RING]: ringWithout() } });

    const member = await handlers.read(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }, 'captain'));
    expect(ringPath(member)).toMatchObject({ code: 'N', coordinate: RING, repaired: true });
    await expect(handlers.execute(request(ringAction('f4-crossing', 3, { action: 'ring-passage', shipId: 'aegis' }))))
      .resolves.toMatchObject({ status: 'committed', outcome: 'crossed' });
    expect((storedCandidates().sites as Record<string, Fields>)[RING]).toMatchObject({ reactors: {} });
    expect(FLOOR_0_6_3(storedCandidates())).toBeUndefined();
  });
  it('stores an edition change over a held site without the record in the 0.6.3 shape', async () => {
    const STATION = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'P')![0];
    put('sessions/s1/serverState/candidates', { revision: 0, edition: 'home', sites: { [`fleet-1:${STATION}`]: {
      code: 'P', coordinate: STATION, groupId: 'fleet-1', materials: 0, researchIds: [], ships: {} } } });
    await expect(handlers.selectEdition(request({ sessionId: 's1', requestId: 'f4-edition', expectedRevision: 0,
      expectedGroupId: 'fleet-1', instanceId: 'instance1', edition: 'deluxe' }, 'gm')))
      .resolves.toMatchObject({ status: 'committed', edition: 'deluxe' });
    expect(FLOOR_0_6_3(storedCandidates())).toBeUndefined();
  });
});
