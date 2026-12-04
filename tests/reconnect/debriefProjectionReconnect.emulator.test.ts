// L2.4 (#246): a member who returns after the facilitator ends the final cycle
// receives the current debrief state, not the cached active game, and cannot
// regain gameplay actions. E2.1/E2.2 (#237/#238): the facilitator then closes
// the frozen debrief through the real callable, and the original member's
// reload returns only the permitted closed history while play stays frozen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doc, getDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { subscribeSessionState } from '@/lib/firestore';
import type { GameSession } from '@/types/game';
import {
  asFixture, callAs, callAsMember, closeHarness, memberGoesOffline, memberReconnects,
  Recorder, signInMember, signUpActor, until, type Actor,
} from './projectionReconnectHarness';

const sessionId = `pc10-3-debrief-${process.pid}`;
const path = `sessions/${sessionId}`;
let memberUid: string;
let gm: Actor;
let scientist: Actor;

const fixtureRead = (documentPath: string) => asFixture(async (firestore) => (await getDoc(doc(firestore, documentPath))).data());
const scout = (requestId: string) => ({ sessionId, requestId, entitlementId: 'endeavour', targetCoordinate: '0408' });

beforeAll(async () => {
  memberUid = await signInMember();
  [gm, scientist] = await Promise.all([signUpActor(), signUpActor()]);
  const member = (uid: string, role: string, roleId: string) => ({ uid, sessionId, role, connected: true,
    lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId });
  await asFixture(async (firestore) => {
    const seed = writeBatch(firestore);
    seed.set(doc(firestore, path), { phase: 'active', currentTurn: 6, turnLimit: 6, chartId: 'A', chartSelectionLocked: true,
      activeRoleIds: ['wing-commander', 'shepherd-scientist'], activeVesselIds: ['aegis', 'shepherd'],
      turnPhase: { turn: 6, teamPhaseEndsAt: '2099-01-01T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
      shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: new Date().toISOString() }],
      shuttleControl: { endeavour: { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist',
        ownerUid: scientist.uid, holderUid: scientist.uid, revision: 3 } },
      shuttleFuelled: { endeavour: false } });
    seed.set(doc(firestore, `${path}/players/${gm.uid}`), member(gm.uid, 'gm', 'admiral'));
    seed.set(doc(firestore, `${path}/gmInstances/gm-browser`), { uid: gm.uid, connected: true, lastSeenAt: Date.now() });
    seed.set(doc(firestore, `${path}/players/${memberUid}`), member(memberUid, 'player', 'wing-commander'));
    seed.set(doc(firestore, `${path}/players/${scientist.uid}`), member(scientist.uid, 'player', 'shepherd-scientist'));
    seed.set(doc(firestore, `${path}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
      memberUids: [gm.uid, memberUid, scientist.uid] });
    seed.set(doc(firestore, `${path}/serverState/navigation`), { revision: 5,
      shipGalacticCoordinates: { aegis: '0000', shepherd: '0000' },
      shipNavigationLogs: { aegis: [], shepherd: [] }, pursuitGroups: { 'fleet-1': 2 } });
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

describe('L2.4 debrief projection reconnect', () => {
  it('replaces the cached active game with the current debrief state and keeps gameplay actions closed', async () => {
    const before = new Recorder<GameSession>();
    const errors: string[] = [];
    const stopBefore = listen(before, errors);
    await before.next((session) => session.phase === 'active' && session.currentTurn === 6, 'active final cycle');
    // The member leaves: the transport drops and the app's listener stops.
    await memberGoesOffline();
    stopBefore();

    // While they are away, the facilitator opens finale mode and ends the final cycle.
    expect(await callAs(gm, 'setDebriefMode', { sessionId, instanceId: 'gm-browser', active: true }))
      .toMatchObject({ ok: true, result: { debriefMode: { active: true, revision: 1 } } });
    const advanced = await callAs(gm, 'advanceTurn', { sessionId, instanceId: 'gm-browser', requestId: 'final-advance',
      expectedTurn: 6, overridePhaseTimer: true });
    expect(advanced).toMatchObject({ ok: true, result: { phase: 'debrief', currentTurn: 6 } });
    await until(() => fixtureRead(path), (value) => value?.phase === 'debrief', 'server debrief phase');

    await memberReconnects();
    const after = new Recorder<GameSession>();
    const stopAfter = listen(after, errors);
    try {
      const first = await after.next(() => true, 'first session after reconnect');
      // The first projection the returning member receives is already the debrief.
      expect(after.events[first]).toMatchObject({ phase: 'debrief', currentTurn: 6, debriefMode: { active: true, revision: 1 } });
      expect(after.events.every((session) => session.phase === 'debrief')).toBe(true);
      expect(errors).toEqual([]);

      // Gameplay actions stay closed for the returning member and for other players.
      const gameplayClosed = { ok: false, status: 'FAILED_PRECONDITION',
        message: expect.stringMatching(/^Scouting requests require active gameplay\./) };
      // The returning Wing Commander does not hold the Endeavour scout entitlement, so
      // since #660 its console-holder refusal comes before the phase gate, in any phase.
      expect(await callAsMember('requestScout', scout('member-after-debrief'))).toMatchObject({ ok: false,
        status: 'PERMISSION_DENIED',
        message: expect.stringMatching(/^The current player does not hold that printed scout entitlement\./) });
      // Even the entitled Endeavour owner cannot scout once the game is in debrief.
      expect(await callAs(scientist, 'requestScout', scout('scientist-after-debrief'))).toMatchObject(gameplayClosed);
      // Exact replay of the final advance returns the stored result and does not advance again.
      expect(await callAs(gm, 'advanceTurn', { sessionId, instanceId: 'gm-browser', requestId: 'final-advance',
        expectedTurn: 6, overridePhaseTimer: true })).toEqual(advanced);
      expect(await callAs(gm, 'advanceTurn', { sessionId, instanceId: 'gm-browser', requestId: 'advance-again',
        expectedTurn: 6, overridePhaseTimer: true })).toMatchObject({ ok: false });
      expect(await fixtureRead(path)).toMatchObject({ phase: 'debrief', currentTurn: 6 });
    } finally {
      stopAfter();
    }
  });

  it('E2: closes the frozen debrief once and reloads only permitted closed history', async () => {
    const frozen = (await fixtureRead(path))?.debriefSnapshot;
    expect(frozen).toMatchObject({ type: 'session-debrief', source: 'final-cycle', result: 'completed', cycle: 6 });
    // Members cannot close; the live GM closes once and an exact retry replays the closure.
    expect(await callAsMember('closeSession', { sessionId, instanceId: 'gm-browser', requestId: 'member-close' }))
      .toMatchObject({ ok: false, status: 'PERMISSION_DENIED' });
    const closed = await callAs(gm, 'closeSession', { sessionId, instanceId: 'gm-browser', requestId: 'gm-close' });
    expect(closed).toMatchObject({ ok: true, result: { phase: 'closed', committed: true, cycle: 6, result: 'completed' } });
    expect(await callAs(gm, 'closeSession', { sessionId, instanceId: 'gm-browser', requestId: 'gm-close' })).toEqual(closed);
    expect(await fixtureRead(path)).toMatchObject({ phase: 'closed', debriefSnapshot: frozen });

    const reloaded = await callAsMember('resumeSession', { sessionId });
    expect(reloaded).toMatchObject({ ok: true, result: {
      player: { uid: memberUid, seatId: null, activeConsoleRoleId: null },
      session: { id: sessionId, phase: 'closed', joinCode: '', currentTurn: 6, debriefSnapshot: frozen },
    } });
    const history = (reloaded as unknown as { result: { session: Record<string, unknown> } }).result.session;
    for (const key of ['shipResources', 'shuttleControl', 'shuttleDockings', 'turnPhase', 'activeRoleIds']) {
      expect(history).not.toHaveProperty(key);
    }
    // New play and lifecycle reopening stay refused after closure.
    expect(await callAsMember('requestScout', scout('member-after-close'))).toMatchObject({ ok: false });
    expect(await callAs(gm, 'setDebriefMode', { sessionId, instanceId: 'gm-browser', active: false }))
      .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
    expect(await callAs(gm, 'beginSessionDebrief', { sessionId, instanceId: 'gm-browser', requestId: 'late-begin' }))
      .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
    expect(await fixtureRead(path)).toMatchObject({ phase: 'closed', debriefSnapshot: frozen });
  });
});
