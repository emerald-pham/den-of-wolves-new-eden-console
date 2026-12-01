// L2.3 (#245) and L2.4 (#246), through the real candidate actions and the real
// closed debrief read. One continuous Ring (N) session: the returning member
// pays a contribution, drops offline while crewmates finish the repair, and on
// reconnect reads the current entitled candidate workspace without repeating
// its paid choice. The member crosses, drops again while the facilitator's
// far-side sabotage settles the fleet, and on reconnect the member's own
// session reader returns the explained debrief; after closure the reload keeps
// only the permitted closed history and no candidate action reopens.
// The returning member is the app's own client stack; other actors call the
// built callables over HTTP. Initial session state is a local fixture.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doc, getDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { subscribeSessionState } from '@/lib/firestore';
import type { GameSession } from '@/types/game';
import { organiserSitesForChart } from '../../functions/src/starChartLookup';
import {
  asFixture, callAs, callAsMember, closeHarness, memberGoesOffline, memberReconnects,
  Recorder, signInMember, signUpActor, until, type Actor,
} from './projectionReconnectHarness';

const sessionId = `pc10-6-candidate-ending-${process.pid}`;
const path = `sessions/${sessionId}`;
const RING = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')![0];
const RING_TITLE = organiserSitesForChart('A')[RING]!.name;
const TRACKS = ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'];
let memberUid: string;
let gm: Actor;
let scientist: Actor;
let engineer: Actor;
let stranger: Actor;

const fixtureRead = (documentPath: string) => asFixture(async (firestore) => (await getDoc(doc(firestore, documentPath))).data());
const ring = (requestId: string, expectedRevision: number, choice: Record<string, unknown>) => ({ sessionId, requestId,
  expectedRevision, expectedGroupId: 'fleet-1', code: 'N', coordinate: RING, ...choice });

beforeAll(async () => {
  memberUid = await signInMember();
  [gm, scientist, engineer, stranger] = await Promise.all([signUpActor(), signUpActor(), signUpActor(), signUpActor()]);
  const member = (uid: string, role: string, roleId: string) => ({ uid, sessionId, role, connected: true,
    lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId });
  await asFixture(async (firestore) => {
    const seed = writeBatch(firestore);
    // Cycle 6 Coordination Phase at the discovered Ring, both ships present.
    seed.set(doc(firestore, path), { phase: 'active', currentTurn: 6, turnLimit: 8, chartId: 'A', configurationLocked: true,
      chartSelectionLocked: true, activeVesselIds: ['aegis', 'shepherd'],
      activeRoleIds: ['admiral', 'shepherd-scientist', 'dione-engineer'],
      turnPhase: { turn: 6, teamPhaseEndsAt: '2026-01-01T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
      shipResources: Object.fromEntries(['aegis', 'shepherd'].map((ship) => [ship,
        { ore: 0, fuel: 20, materials: 10, food: 10, water: 10, securityTeams: 1 }])),
      shuttleControl: {
        endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: scientist.uid,
          holderUid: scientist.uid, revision: 0 },
        philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: engineer.uid,
          holderUid: engineer.uid, revision: 0 },
      },
      shuttleDockings: [{ shuttleId: 'philia', shipId: 'aegis', dockedAt: '2026-12-01T00:00:00.000Z' },
        { shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: '2026-12-01T00:00:00.000Z' }] });
    seed.set(doc(firestore, `${path}/players/${gm.uid}`), { uid: gm.uid, sessionId, role: 'gm', connected: true,
      lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1' });
    seed.set(doc(firestore, `${path}/gmInstances/gm-browser`), { uid: gm.uid, connected: true, lastSeenAt: Date.now() });
    seed.set(doc(firestore, `${path}/players/${memberUid}`), member(memberUid, 'player', 'admiral'));
    seed.set(doc(firestore, `${path}/players/${scientist.uid}`), member(scientist.uid, 'player', 'shepherd-scientist'));
    seed.set(doc(firestore, `${path}/players/${engineer.uid}`), member(engineer.uid, 'player', 'dione-engineer'));
    seed.set(doc(firestore, `${path}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
      memberUids: [gm.uid, memberUid, scientist.uid, engineer.uid] });
    seed.set(doc(firestore, `${path}/serverState/navigation`), { revision: 5,
      shipGalacticCoordinates: { aegis: RING, shepherd: RING },
      shipNavigationLogs: { aegis: [], shepherd: [] }, pursuitGroups: { 'fleet-1': 3 },
      systemHistory: { aegis: { [RING]: { coordinate: RING, candidateDiscovery: { id: 'aegis-ring-arrival',
        occurredAt: '2026-12-01T00:00:00.000Z', code: 'N', title: RING_TITLE, source: 'arrival' } } } } });
    seed.set(doc(firestore, `${path}/serverState/endeavourResearch`), Object.fromEntries(TRACKS.map((track) => [track, 4])));
    await seed.commit();
  });
});

afterAll(closeHarness);

function listen(sessions: Recorder<GameSession>, errors: string[]) {
  return subscribeSessionState(sessionId, memberUid, {
    sessionReadAudience: 'member',
    onSession: sessions.push,
    onPlayer: () => undefined,
    onKicked: () => errors.push('kicked'),
    onSeats: () => undefined,
    onError: () => errors.push('error'),
  });
}

describe('L2.3/L2.4 candidate and debrief projection reconnect through the real Ring path', () => {
  let paid: Awaited<ReturnType<typeof callAs>>;
  let crossed: Awaited<ReturnType<typeof callAs>>;

  it('L2.3 reconnects to the current candidate contributions without repeating the paid choice', async () => {
    paid = await callAsMember('executeCandidateAction', ring('member-materials', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 6 }));
    expect(paid).toMatchObject({ ok: true, result: { status: 'committed', revision: 1 } });
    const before = await callAsMember('readCandidateWorkspace', { sessionId, expectedGroupId: 'fleet-1' });
    expect(before).toMatchObject({ ok: true, result: { revision: 1, paths: [{ code: 'N', materials: 6, repaired: false }] } });

    await memberGoesOffline();
    // While the member is away, crewmates finish the Ring repair.
    expect(await callAs(scientist, 'executeCandidateAction', ring('shepherd-materials', 1,
      { action: 'contribute-materials', shipId: 'shepherd', amount: 4 }))).toMatchObject({ ok: true });
    expect(await callAs(scientist, 'executeCandidateAction', ring('ring-research', 2,
      { action: 'contribute-research', trackIds: TRACKS }))).toMatchObject({ ok: true });
    expect(await callAs(engineer, 'executeCandidateAction', ring('ring-shuttle', 3,
      { action: 'commit-engineering-shuttle', shuttleId: 'philia' }))).toMatchObject({ ok: true, result: { revision: 4 } });
    await memberReconnects();

    const current = await callAsMember('readCandidateWorkspace', { sessionId, expectedGroupId: 'fleet-1' });
    expect(current).toMatchObject({ ok: true, result: { type: 'candidate-workspace', groupId: 'fleet-1', revision: 4,
      paths: [{ code: 'N', coordinate: RING, materials: 10, researchCount: 5, shuttleCommitted: true, repaired: true }] } });
    expect(current.ok && current.result).not.toHaveProperty('privateCalculations');

    // The member's original paid contribution replays; it is not paid again.
    expect(await callAsMember('executeCandidateAction', ring('member-materials', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 6 })))
      .toEqual({ ok: true, result: { ...(paid.ok ? paid.result : {}), status: 'replayed' } });
    expect(await callAsMember('executeCandidateAction', ring('member-materials-stale', 0,
      { action: 'contribute-materials', shipId: 'aegis', amount: 1 }))).toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
    const session = await fixtureRead(path);
    expect(session?.shipResources.aegis).toMatchObject({ materials: 4 });
    expect((await fixtureRead(`${path}/serverState/candidates`))?.revision).toBe(4);
    // A non-member cannot read the fleet group's candidate workspace.
    expect(await callAs(stranger, 'readCandidateWorkspace', { sessionId, expectedGroupId: 'fleet-1' }))
      .toMatchObject({ ok: false, status: 'PERMISSION_DENIED' });
  });

  it('L2.4 reconnects to the explained candidate debrief and cannot regain candidate actions', async () => {
    crossed = await callAsMember('executeCandidateAction', ring('aegis-passage', 4, { action: 'ring-passage', shipId: 'aegis' }));
    expect(crossed).toMatchObject({ ok: true, result: { outcome: 'crossed', fuelSpent: 5 } });
    expect(await callAs(scientist, 'executeCandidateAction', ring('shepherd-passage', 5,
      { action: 'ring-passage', shipId: 'shepherd' }))).toMatchObject({ ok: true, result: { outcome: 'crossed', revision: 6 } });

    const before = new Recorder<GameSession>();
    const errors: string[] = [];
    const stopBefore = listen(before, errors);
    await before.next((session) => session.phase === 'active', 'active session before the ending');
    await memberGoesOffline();
    stopBefore();

    // The facilitator's far-side sabotage settles the last group and freezes the debrief.
    expect(await callAs(gm, 'executeCandidateAction', { ...ring('far-side-sabotage', 6, { action: 'sabotage-ring' }),
      instanceId: 'gm-browser' })).toMatchObject({ ok: true });
    const frozen = await until(() => fixtureRead(path), (value) => value?.phase === 'debrief', 'server debrief');
    expect(frozen?.debriefSnapshot).toMatchObject({ source: 'candidate', result: 'success', cause: 'candidate-complete' });

    await memberReconnects();
    const after = new Recorder<GameSession>();
    const stopAfter = listen(after, errors);
    try {
      const first = await after.next(() => true, 'first session after reconnect');
      expect(after.events[first]).toMatchObject({ phase: 'debrief',
        gameOutcome: { result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 6 } });
      expect(after.events.every((session) => session.phase === 'debrief')).toBe(true);
      const read = await callAsMember('getCurrentMemberSession', { sessionId });
      expect(read).toMatchObject({ ok: true, result: { session: { phase: 'debrief', debriefSnapshot: {
        source: 'candidate', result: 'success', cause: 'candidate-complete', cycle: 6,
        candidate: { code: 'N', groups: [{ requirements: [{ id: 'N-requirements', status: 'met' }],
          humanCalls: [{ id: 'ring-far-side-sabotage', cycle: 6 }] }] } } } } });
      const memberDebrief = (read as unknown as { result: { session: { debriefSnapshot: unknown } } }).result.session.debriefSnapshot;
      expect(JSON.stringify(memberDebrief)).not.toMatch(/"groupId"|"audience"/);
      expect(errors).toEqual([]);

      // Candidate actions stay closed; the member's own passage replays its original result.
      expect(await callAsMember('executeCandidateAction', ring('aegis-passage', 4, { action: 'ring-passage', shipId: 'aegis' })))
        .toEqual({ ok: true, result: { ...(crossed.ok ? crossed.result : {}), status: 'replayed' } });
      expect(await callAs(scientist, 'executeCandidateAction', ring('late-materials', 7,
        { action: 'contribute-materials', shipId: 'shepherd', amount: 1 }))).toMatchObject({ ok: false });
      expect(await fixtureRead(path)).toMatchObject({ phase: 'debrief', debriefSnapshot: frozen?.debriefSnapshot });
    } finally {
      stopAfter();
    }
  });

  it('L2.4 keeps the explained debrief in the closed reload and reopens nothing', async () => {
    const frozen = (await fixtureRead(path))?.debriefSnapshot;
    expect(await callAs(gm, 'closeSession', { sessionId, instanceId: 'gm-browser', requestId: 'candidate-close' }))
      .toMatchObject({ ok: true, result: { phase: 'closed', committed: true, result: 'success' } });
    const reloaded = await callAsMember('resumeSession', { sessionId });
    expect(reloaded).toMatchObject({ ok: true, result: {
      player: { uid: memberUid, seatId: null, activeConsoleRoleId: null },
      session: { phase: 'closed', joinCode: '', debriefSnapshot: { source: 'candidate', result: 'success',
        candidate: { code: 'N', groups: [{ requirements: [{ id: 'N-requirements', status: 'met' }] }] } } },
    } });
    const history = (reloaded as unknown as { result: { session: Record<string, unknown> } }).result.session;
    for (const key of ['shipResources', 'shuttleControl', 'shuttleDockings', 'turnPhase', 'activeRoleIds']) {
      expect(history).not.toHaveProperty(key);
    }
    expect(await callAsMember('readCandidateWorkspace', { sessionId, expectedGroupId: 'fleet-1' }))
      .toMatchObject({ ok: true, result: { paths: [{ blockers: expect.arrayContaining([
        'Gameplay is complete. Original results remain available.']) }] } });
    expect(await callAs(scientist, 'executeCandidateAction', ring('closed-materials', 7,
      { action: 'contribute-materials', shipId: 'shepherd', amount: 1 }))).toMatchObject({ ok: false });
    expect(await fixtureRead(path)).toMatchObject({ phase: 'closed', debriefSnapshot: frozen });
  });
});
