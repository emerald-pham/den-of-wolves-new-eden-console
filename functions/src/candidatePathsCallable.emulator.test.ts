// R1.3: distinct Ring contributions under real Firestore transaction
// contention. Run with
// `node scripts/test-command-receipt.emulator.mjs functions/src/candidatePathsCallable.emulator.test.ts`
// after `npm run emulators:configure -- auto`; the default Functions project
// excludes it because it needs the Firestore emulator.
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import { createCandidateCallables } from './candidatePathsCallable';
import { organiserSitesForChart } from './starChartLookup';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is required; run node scripts/test-command-receipt.emulator.mjs.');
}

type Fields = Record<string, unknown>;
const app = initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? 'demo-dow-command-receipts' }, 'ring-contention-emulator');
const db = getFirestore(app);
// Ship-counter authority belongs to the main callables file and is covered by
// its own tests; this table isolates the candidate transaction's contention.
const handlers = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
  requireShipAuthority: async () => undefined, serverTimestamp: () => FieldValue.serverTimestamp() });
const RING = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')![0];
const RING_TITLE = organiserSitesForChart('A')[RING]!.name;
const TRACKS = ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'];
let sessionId = '';
const base = () => `sessions/${sessionId}`;
const request = (data: Fields, uid: string) => ({ data, auth: { uid } });
const ringAction = (requestId: string, expectedRevision: number, choice: Fields) => ({ sessionId, requestId,
  expectedRevision, expectedGroupId: 'fleet-1', code: 'N', coordinate: RING, ...choice });
const settle = <T,>(pending: Promise<T>) => pending.then(
  value => ({ kind: 'resolved' as const, value }), error => ({ kind: 'rejected' as const, error }));
const count = async (collection: string) => (await db.collection(`${base()}/${collection}`).get()).size;
const read = async (path: string) => (await db.doc(path ? `${base()}/${path}` : base()).get()).data() as Fields | undefined;

beforeEach(async () => {
  sessionId = `ring-contention-${randomUUID()}`;
  const players: Record<string, Fields> = {
    admiral: { role: 'player', connected: true, assignedRoleId: 'admiral', seatId: 'admiral', fleetGroupId: 'fleet-1' },
    scientist: { role: 'player', connected: true, assignedRoleId: 'shepherd-scientist', seatId: 'shepherd-scientist', fleetGroupId: 'fleet-1' },
    engineer: { role: 'player', connected: true, assignedRoleId: 'dione-engineer', seatId: 'dione-engineer', fleetGroupId: 'fleet-1' },
  };
  const batch = db.batch();
  batch.set(db.doc(base()), { phase: 'active', currentTurn: 6, chartId: 'A', configurationLocked: true,
    activeVesselIds: ['aegis', 'shepherd'], activeRoleIds: ['admiral', 'shepherd-scientist', 'dione-engineer'],
    turnPhase: { turn: 6, teamPhaseEndsAt: '2026-10-05T11:00:00.000Z', openAirspaceEndsAt: '2026-10-05T13:00:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    shipResources: Object.fromEntries(['aegis', 'shepherd'].map(ship => [ship,
      { ore: 0, fuel: 20, materials: 10, food: 10, water: 10, securityTeams: 1 }])),
    shuttleControl: {
      endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist', holderUid: 'scientist', revision: 0 },
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'engineer', holderUid: 'engineer', revision: 0 },
    },
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'aegis' }, { shuttleId: 'endeavour', shipId: 'shepherd' }] });
  for (const [uid, player] of Object.entries(players)) batch.set(db.doc(`${base()}/players/${uid}`), player);
  batch.set(db.doc(`${base()}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
    memberUids: Object.keys(players) });
  batch.set(db.doc(`${base()}/serverState/navigation`), { revision: 1,
    shipGalacticCoordinates: { aegis: RING, shepherd: RING },
    systemHistory: { aegis: { [RING]: { coordinate: RING, candidateDiscovery: { id: 'aegis-ring-arrival',
      occurredAt: '2026-10-05T10:00:00.000Z', code: 'N', title: RING_TITLE, source: 'arrival' } } } } });
  batch.set(db.doc(`${base()}/serverState/endeavourResearch`), Object.fromEntries(TRACKS.map(track => [track, 4])));
  await batch.commit();
});

describe('R1.3 Ring contribution contention in the Firestore emulator', () => {
  it('commits one of two concurrent material contributions and debits the ship once', async () => {
    const outcomes = await Promise.all(['race-a', 'race-b'].map(id => settle(handlers.execute(request(
      ringAction(id, 0, { action: 'contribute-materials', shipId: 'aegis', amount: 6 }), 'admiral')))));

    expect(outcomes.filter(outcome => outcome.kind === 'resolved')).toHaveLength(1);
    expect(outcomes.find(outcome => outcome.kind === 'rejected')).toMatchObject({ error: { code: 'failed-precondition' } });
    expect(await read('serverState/candidates')).toMatchObject({ revision: 1, sites: { [RING]: { materials: 6 } } });
    expect(((await read(''))!.shipResources as Record<string, Fields>).aegis).toMatchObject({ materials: 4 });
    expect(await count('commandReceipts')).toBe(1);
    expect(await count('candidateCalculationAudits')).toBe(1);
  });

  it('counts a research track once when two requests race to commit it', async () => {
    const outcomes = await Promise.all([['reactor', 'jump-drive'], ['jump-drive', 'hydroponics']].map((trackIds, index) =>
      settle(handlers.execute(request(ringAction(`research-${index}`, 0,
        { action: 'contribute-research', trackIds }), 'scientist')))));

    expect(outcomes.filter(outcome => outcome.kind === 'resolved')).toHaveLength(1);
    const site = ((await read('serverState/candidates'))!.sites as Record<string, Fields>)[RING]!;
    expect(new Set(site.researchIds as string[]).size).toBe((site.researchIds as string[]).length);
    expect(site.researchIds).toHaveLength(2);
    expect(await count('commandReceipts')).toBe(1);
  });

  it('consumes the Engineering Shuttle once when two requests race to commit it', async () => {
    const outcomes = await Promise.all(['craft-a', 'craft-b'].map(id => settle(handlers.execute(request(
      ringAction(id, 0, { action: 'commit-engineering-shuttle', shuttleId: 'philia' }), 'engineer')))));

    expect(outcomes.filter(outcome => outcome.kind === 'resolved')).toHaveLength(1);
    const session = (await read(''))!;
    expect(Object.keys(session.candidateCraftReservations as Fields)).toEqual(['philia']);
    expect(session.shuttleDockings).toEqual([{ shuttleId: 'endeavour', shipId: 'shepherd' }]);
    expect(await count('commandReceipts')).toBe(1);
  });

  it('answers concurrent duplicates of one request with one committed result and one debit', async () => {
    const choice = ringAction('duplicate-materials', 0, { action: 'contribute-materials', shipId: 'aegis', amount: 3 });
    const outcomes = await Promise.all([0, 1, 2].map(() => settle(handlers.execute(request(choice, 'admiral')))));

    expect(outcomes.every(outcome => outcome.kind === 'resolved')).toBe(true);
    const statuses = outcomes.map(outcome => (outcome as { value: { status: string } }).value.status).sort();
    expect(statuses).toEqual(['committed', 'replayed', 'replayed']);
    expect(((await read(''))!.shipResources as Record<string, Fields>).aegis).toMatchObject({ materials: 7 });
    expect(await read('serverState/candidates')).toMatchObject({ revision: 1, sites: { [RING]: { materials: 3 } } });
    expect(await count('commandReceipts')).toBe(1);
  });
});

describe('Y1 Ring passage recovery under Firestore emulator contention', () => {
  it('crosses a ship once when its original request and a fresh request race, then recovers that crossing', async () => {
    await db.doc(`${base()}/serverState/candidates`).set({ revision: 3, edition: 'home', sites: { [RING]: {
      code: 'N', coordinate: RING, groupId: 'fleet-1', materials: 10, researchIds: TRACKS, shuttleId: 'philia',
      repairedAt: '2026-10-05T11:00:00.000Z', ships: {}, reactors: {} } } });
    const original = ringAction('passage-original', 3, { action: 'ring-passage', shipId: 'aegis' });
    const fresh = ringAction('passage-fresh', 3, { action: 'ring-passage', shipId: 'aegis' });

    const outcomes = await Promise.all([original, original, fresh].map(choice =>
      settle(handlers.execute(request(choice, 'admiral')))));

    const resolved = outcomes.filter(outcome => outcome.kind === 'resolved')
      .map(outcome => (outcome as { value: { status: string; requestId: string } }).value);
    expect(resolved.filter(reply => reply.status === 'committed')).toHaveLength(1);
    const crossing = resolved.find(reply => reply.status === 'committed')!;
    // A request that lost the race read the old revision and is refused, never charged.
    for (const outcome of outcomes.filter(outcome => outcome.kind === 'rejected')) {
      expect(outcome).toMatchObject({ error: { code: 'failed-precondition' } });
    }
    const winner = crossing.requestId === 'passage-original' ? original : fresh;
    const recoveredLater = ringAction('passage-after-reconnect', 4, { action: 'ring-passage', shipId: 'aegis' });
    const retries = await Promise.all([winner, recoveredLater].map(choice => handlers.execute(request(choice, 'admiral'))));
    expect(retries.map(reply => reply.requestId)).toEqual([crossing.requestId, crossing.requestId]);
    expect(retries.every(reply => reply.status === 'replayed' && reply.fuelSpent === 5 && reply.remainingFuel === 15)).toBe(true);
    expect(((await read(''))!.shipResources as Record<string, Fields>).aegis).toMatchObject({ fuel: 15 });
    expect((await read(''))!.candidateVesselOutcomes).toEqual({ aegis: { code: 'N', groupId: 'fleet-1', shipId: 'aegis',
      sourceId: crossing.requestId, cycle: 6, outcome: 'crossed' } });
    expect(await read('serverState/candidates')).toMatchObject({ revision: 4 });
    expect(await count('actionAudits')).toBe(1);
  });
});

// #669 under real Firestore transactions: two parts of a split fleet commit
// Ring work at once against the one serverState/candidates document. With the
// per-part write gate on (the test-only override; the release after 0.5.95),
// part B always commits whatever part A does and nothing is lost. With the gate
// off, as 0.5.95 ships, the parts share the session-wide revision as before.
// Adapted from the #669 risk review's scratch probe.
describe('#669 split-fleet Ring contention in the Firestore emulator', () => {
  const partHandlers = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
    requireShipAuthority: async () => undefined, serverTimestamp: () => FieldValue.serverTimestamp(), partRevisionWrites: true });
  /**
   * 0.5.95 as deployed, with the write gate off; the default `handlers` follow the release's gate.
   * #669 phase 2 review N2: this is this build's code with the write flag off, not frozen 0.5.95
   * code. It proves only how gate-off and gate-on writes contend on one document; nothing else
   * 0.5.95 did is modelled (see `offHandlers` in candidatePathsCallable.test.ts).
   */
  const offHandlers = createCandidateCallables({ db, now: () => new Date('2026-10-05T12:00:00Z'),
    requireShipAuthority: async () => undefined, serverTimestamp: () => FieldValue.serverTimestamp(), partRevisionWrites: false });
  type CandidateHandlers = typeof handlers;
  const ACTOR: Record<string, { uid: string; groupId: string; shipId: string }> = {
    A1: { uid: 'admiral', groupId: 'fleet-1', shipId: 'aegis' },
    A2: { uid: 'captain', groupId: 'fleet-1', shipId: 'shepherd' },
    B1: { uid: 'pilot', groupId: 'fleet-2', shipId: 'dione' },
  };
  const readAs = async (h: CandidateHandlers, who: string) => (await h.read(request({ sessionId,
    expectedGroupId: ACTOR[who]!.groupId }, ACTOR[who]!.uid))).revision as number;
  const contribute = (h: CandidateHandlers, who: string, expectedRevision: number) => settle(h.execute(request({ sessionId,
    requestId: `split-${randomUUID()}`, expectedRevision, expectedGroupId: ACTOR[who]!.groupId, code: 'N', coordinate: RING,
    action: 'contribute-materials', shipId: ACTOR[who]!.shipId, amount: 1 }, ACTOR[who]!.uid)));
  const STALE = 'Candidate revision changed; refresh the live record.';

  beforeEach(async () => {
    const ships = ['aegis', 'shepherd', 'dione'];
    const batch = db.batch();
    batch.set(db.doc(base()), { phase: 'active', currentTurn: 6, chartId: 'A', configurationLocked: true,
      activeVesselIds: ships, activeRoleIds: ['admiral', 'shepherd-captain', 'dione-captain'],
      turnPhase: { turn: 6, teamPhaseEndsAt: '2026-10-05T11:00:00.000Z', openAirspaceEndsAt: '2026-10-05T13:00:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
      shipResources: Object.fromEntries(ships.map(ship => [ship, { ore: 0, fuel: 20, materials: 60, food: 10, water: 10, securityTeams: 1 }])),
      shipSurvivors: Object.fromEntries(ships.map(ship => [ship, 5000])), shuttleControl: {}, shuttleDockings: [] });
    batch.set(db.doc(`${base()}/players/admiral`), { role: 'player', connected: true, assignedRoleId: 'admiral', seatId: 'admiral', fleetGroupId: 'fleet-1' });
    batch.set(db.doc(`${base()}/players/captain`), { role: 'player', connected: true, assignedRoleId: 'shepherd-captain',
      seatId: 'shepherd-captain', fleetGroupId: 'fleet-1' });
    batch.set(db.doc(`${base()}/players/pilot`), { role: 'player', connected: true, assignedRoleId: 'dione-captain',
      seatId: 'dione-captain', fleetGroupId: 'fleet-2' });
    batch.set(db.doc(`${base()}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['admiral', 'captain'] });
    batch.set(db.doc(`${base()}/fleetGroups/fleet-2`), { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['pilot'] });
    batch.set(db.doc(`${base()}/serverState/navigation`), { revision: 1,
      shipGalacticCoordinates: Object.fromEntries(ships.map(ship => [ship, RING])),
      systemHistory: Object.fromEntries(ships.map(ship => [ship, { [RING]: { coordinate: RING, candidateDiscovery: {
        id: `${ship}-ring-arrival`, occurredAt: '2026-10-05T10:00:00.000Z', code: 'N', title: RING_TITLE, source: 'arrival' } } }])) });
    batch.set(db.doc(`${base()}/serverState/candidates`), { revision: 3, edition: 'deluxe', sites: {} });
    await batch.commit();
  });
  const materialsByPart = async () => Object.fromEntries(Object.values((await read('serverState/candidates'))!.sites as
    Record<string, Fields>).map(site => [site.groupId, site.materials]));
  const shipMaterials = async () => {
    const resources = (await read(''))!.shipResources as Record<string, Fields>;
    return { aegis: resources.aegis!.materials, shepherd: resources.shepherd!.materials, dione: resources.dione!.materials };
  };

  it('with per-part writes on, commits part B every round while one of two part-A racers is refused, and loses nothing', async () => {
    for (let round = 0; round < 4; round++) {
      const [a1, a2, b1] = [await readAs(partHandlers, 'A1'), await readAs(partHandlers, 'A2'), await readAs(partHandlers, 'B1')];
      expect(a1).toBe(a2);
      const outcomes = await Promise.all([contribute(partHandlers, 'A1', a1), contribute(partHandlers, 'A2', a2),
        contribute(partHandlers, 'B1', b1)]);
      const committedA = outcomes.slice(0, 2).filter(outcome => outcome.kind === 'resolved');
      expect(committedA).toHaveLength(1);
      expect(outcomes.slice(0, 2).find(outcome => outcome.kind === 'rejected')).toMatchObject({ error: { message: STALE } });
      expect(outcomes[2]).toMatchObject({ kind: 'resolved', value: { status: 'committed', revision: b1 + 1 } });
      expect([await readAs(partHandlers, 'A1'), await readAs(partHandlers, 'B1')]).toEqual([a1 + 1, b1 + 1]);
    }
    expect(await materialsByPart()).toEqual({ 'fleet-1': 4, 'fleet-2': 4 });
    expect(await read('serverState/candidates')).toMatchObject({ revision: 11,
      partRevisions: { asOfRevision: 11, base: 3, parts: { 'fleet-1': 7, 'fleet-2': 7 } } });
    const ships = await shipMaterials();
    expect([120 - (ships.aegis as number) - (ships.shepherd as number), 60 - (ships.dione as number)]).toEqual([4, 4]);
  });

  it('with per-part writes off, as 0.5.95 ships, commits one of three racers across both parts and writes no per-part record', async () => {
    const reads = [await readAs(offHandlers, 'A1'), await readAs(offHandlers, 'A2'), await readAs(offHandlers, 'B1')];
    expect(reads).toEqual([3, 3, 3]);
    const outcomes = await Promise.all([contribute(offHandlers, 'A1', 3), contribute(offHandlers, 'A2', 3), contribute(offHandlers, 'B1', 3)]);

    expect(outcomes.filter(outcome => outcome.kind === 'resolved')).toEqual([
      { kind: 'resolved', value: expect.objectContaining({ status: 'committed', revision: 4 }) }]);
    for (const refused of outcomes.filter(outcome => outcome.kind === 'rejected')) expect(refused).toMatchObject({ error: { message: STALE } });
    const stored = (await read('serverState/candidates'))!;
    expect(stored.revision).toBe(4);
    expect(stored).not.toHaveProperty('partRevisions');
    expect([await readAs(offHandlers, 'A1'), await readAs(offHandlers, 'B1')]).toEqual([4, 4]);
  });
});
