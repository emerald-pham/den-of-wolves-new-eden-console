// F1 (#119): total fleet loss reaches a real authoritative terminal state. The
// facilitator's ordinary damage control destroys the last full fleet ship, the
// server commits the failure in that transaction, play is refused afterwards,
// an exact retry returns the original draw, and a returning member's reconnect
// and later closed-history reload keep the committed ending. Pursuit 10 is
// retained from the accepted F2 run at 2c2acd10 and is not re-run here.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doc, getDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { subscribeSessionState } from '@/lib/firestore';
import type { GameSession } from '@/types/game';
import { SHIP_DAMAGE_DECKS } from '../../functions/src/shipDamage';
import {
  asFixture, callAs, callAsMember, closeHarness, memberGoesOffline, memberReconnects,
  Recorder, signInMember, signUpActor, until, type Actor,
} from './projectionReconnectHarness';

const sessionId = `pc10-6-terminal-loss-${process.pid}`;
const path = `sessions/${sessionId}`;
const claimedAt = '2026-12-01T00:00:00.000Z';
let memberUid: string;
let gm: Actor;

const fixtureRead = (documentPath: string) => asFixture(async (firestore) => (await getDoc(doc(firestore, documentPath))).data());
const allSystems = (shipId: string) => SHIP_DAMAGE_DECKS[shipId]!.map(({ systemId }) => systemId);
const gmCall = (name: string, data: Record<string, unknown>) => callAs(gm, name, { sessionId, instanceId: 'gm-browser', ...data });

beforeAll(async () => {
  memberUid = await signInMember();
  gm = await signUpActor();
  const member = (uid: string, role: string, roleId: string) => ({ uid, sessionId, role, connected: true,
    lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId });
  await asFixture(async (firestore) => {
    const seed = writeBatch(firestore);
    // Shepherd is already lost; every Aegis system card is damaged, so the next
    // ordinary draw exhausts its deck. This avoids the long random damage loop
    // in which the Aegis hull card legitimately recycles.
    seed.set(doc(firestore, path), { phase: 'active', currentTurn: 3, turnLimit: 6, chartId: 'A', chartSelectionLocked: true,
      activeRoleIds: ['wing-commander'], activeVesselIds: ['aegis', 'shepherd'],
      shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-12-01T00:00:00.000Z' }],
      shuttleControl: { starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander',
        ownerUid: memberUid, holderUid: memberUid, revision: 0 } },
      turnPhase: { turn: 3, teamPhaseEndsAt: '2099-01-01T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
      shipDamage: {
        aegis: { damagedSystemIds: allSystems('aegis'), destroyed: false },
        shepherd: { damagedSystemIds: allSystems('shepherd'), destroyed: true },
      } });
    seed.set(doc(firestore, `${path}/players/${gm.uid}`), member(gm.uid, 'gm', 'admiral'));
    seed.set(doc(firestore, `${path}/gmInstances/gm-browser`), { uid: gm.uid, connected: true, lastSeenAt: Date.now(), claimedAt });
    seed.set(doc(firestore, `${path}/players/${memberUid}`), member(memberUid, 'player', 'wing-commander'));
    seed.set(doc(firestore, `${path}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'],
      memberUids: [gm.uid, memberUid] });
    seed.set(doc(firestore, `${path}/serverState/navigation`), { revision: 5,
      shipGalacticCoordinates: { aegis: '0000', shepherd: '0000' },
      shipNavigationLogs: { aegis: [], shepherd: [] }, pursuitGroups: { 'fleet-1': 4 } });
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

describe('F1 total fleet loss terminal authority', () => {
  let finalDraw: Awaited<ReturnType<typeof callAs>>;

  it('commits total fleet loss in the destroying draw, keeps it across reconnect and refuses later play', async () => {
    const before = new Recorder<GameSession>();
    const errors: string[] = [];
    const stopBefore = listen(before, errors);
    await before.next((session) => session.phase === 'active' && session.currentTurn === 3, 'active cycle 3');
    await memberGoesOffline();
    stopBefore();

    expect(await gmCall('setGmShipConsoleWriteGrant', { shipId: 'aegis', enabled: true, claimedAt }))
      .toMatchObject({ ok: true });
    finalDraw = await gmCall('addShipDamage', { shipId: 'aegis', requestId: 'final-hull', expectedRevision: 0 });
    expect(finalDraw).toMatchObject({ ok: true, result: { destroyed: true } });
    const committed = await until(() => fixtureRead(path), (value) => value?.phase === 'failure', 'server failure phase');
    expect(committed).toMatchObject({ phase: 'failure',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 3 },
      survivorOutcome: { type: 'survivor-outcome', cycle: 3, survivingShipIds: [] } });
    expect(committed).not.toHaveProperty('turnPhase');

    await memberReconnects();
    const after = new Recorder<GameSession>();
    const stopAfter = listen(after, errors);
    try {
      const first = await after.next(() => true, 'first session after reconnect');
      expect(after.events[first]).toMatchObject({ phase: 'failure',
        gameOutcome: { result: 'failure', cause: 'total-fleet-loss', cycle: 3 } });
      expect(after.events.every((session) => session.phase === 'failure')).toBe(true);
      expect(errors).toEqual([]);

      // The exact retry returns the committed draw; it does not draw again.
      expect(await gmCall('addShipDamage', { shipId: 'aegis', requestId: 'final-hull', expectedRevision: 0 }))
        .toEqual(finalDraw);
      // New play after the terminal transition is refused without a write.
      expect(await gmCall('addShipDamage', { shipId: 'aegis', requestId: 'after-loss', expectedRevision: 1 }))
        .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
      expect(await gmCall('advanceTurn', { requestId: 'after-loss-advance', expectedTurn: 3, overridePhaseTimer: true }))
        .toMatchObject({ ok: false });
      expect(await callAsMember('requestScout', { sessionId, requestId: 'member-after-loss',
        entitlementId: 'endeavour', targetCoordinate: '0408' })).toMatchObject({ ok: false });
      expect(await fixtureRead(path)).toEqual(committed);
    } finally {
      stopAfter();
    }
  });

  it('freezes the committed loss into the debrief and keeps it in the closed history reload', async () => {
    const begun = await gmCall('beginSessionDebrief', { requestId: 'loss-debrief' });
    expect(begun).toMatchObject({ ok: true, result: { phase: 'debrief', committed: true, cycle: 3, result: 'failure' } });
    const frozen = (await fixtureRead(path))?.debriefSnapshot;
    expect(frozen).toMatchObject({ type: 'session-debrief', source: 'failure-review', result: 'failure',
      cause: 'total-fleet-loss', cycle: 3 });
    expect(await gmCall('closeSession', { requestId: 'loss-close' }))
      .toMatchObject({ ok: true, result: { phase: 'closed', committed: true, result: 'failure' } });

    const reloaded = await callAsMember('resumeSession', { sessionId });
    expect(reloaded).toMatchObject({ ok: true, result: {
      player: { uid: memberUid, seatId: null, activeConsoleRoleId: null },
      session: { id: sessionId, phase: 'closed', currentTurn: 3,
        gameOutcome: { cause: 'total-fleet-loss', cycle: 3 },
        debriefSnapshot: { source: 'failure-review', result: 'failure', cause: 'total-fleet-loss', cycle: 3 } },
    } });
    // Retrying the terminal draw after closure still returns the original result.
    expect(await gmCall('addShipDamage', { shipId: 'aegis', requestId: 'final-hull', expectedRevision: 0 }))
      .toEqual(finalDraw);
    expect(await fixtureRead(path)).toMatchObject({ phase: 'closed', debriefSnapshot: frozen });
  });
});

describe('F1 Pursuit 10 terminal authority', () => {
  const pursuitSessionId = `pc10-6-terminal-pursuit-${process.pid}`;
  const pursuitPath = `sessions/${pursuitSessionId}`;
  const pursuitGm = (name: string, data: Record<string, unknown>) =>
    callAs(gm, name, { sessionId: pursuitSessionId, instanceId: 'gm-browser', ...data });

  beforeAll(async () => {
    const member = (uid: string, role: string, roleId: string) => ({ uid, sessionId: pursuitSessionId, role, connected: true,
      lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId });
    await asFixture(async (firestore) => {
      const seed = writeBatch(firestore);
      // Pursuit stands at 9 and the only ship has already spent its emergency
      // jump, so the cycle advance cannot open an emergency window.
      seed.set(doc(firestore, pursuitPath), { phase: 'active', currentTurn: 3, turnLimit: 6, chartId: 'A', chartSelectionLocked: true,
        activeRoleIds: ['wing-commander'], activeVesselIds: ['aegis'],
        shipJumpStates: { aegis: { emergencyJumpUsed: true } },
        turnPhase: { turn: 3, teamPhaseEndsAt: '2026-01-01T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
          airspace: { state: 'lifted', tickerActive: true, pressAccess: true } } });
      seed.set(doc(firestore, `${pursuitPath}/players/${gm.uid}`), member(gm.uid, 'gm', 'admiral'));
      seed.set(doc(firestore, `${pursuitPath}/gmInstances/gm-browser`), { uid: gm.uid, connected: true, lastSeenAt: Date.now() });
      seed.set(doc(firestore, `${pursuitPath}/players/${memberUid}`), member(memberUid, 'player', 'wing-commander'));
      seed.set(doc(firestore, `${pursuitPath}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis'],
        memberUids: [gm.uid, memberUid] });
      seed.set(doc(firestore, `${pursuitPath}/serverState/navigation`), { revision: 5,
        shipGalacticCoordinates: { aegis: '0000' }, shipNavigationLogs: { aegis: [] }, pursuitGroups: { 'fleet-1': 9 } });
      await seed.commit();
    });
  });

  it('commits the pursuit failure in the cycle advance, keeps it across reconnect and freezes it into the debrief', async () => {
    await memberGoesOffline();
    const advanced = await pursuitGm('advanceTurn', { requestId: 'pursuit-advance', expectedTurn: 3, overridePhaseTimer: true });
    expect(advanced).toMatchObject({ ok: true });
    const committed = await until(() => fixtureRead(pursuitPath), (value) => value?.phase === 'failure', 'pursuit failure');
    expect(committed).toMatchObject({ phase: 'failure', currentTurn: 4,
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 4 } });

    await memberReconnects();
    const after = new Recorder<GameSession>();
    const errors: string[] = [];
    const stop = subscribeSessionState(pursuitSessionId, memberUid, { sessionReadAudience: 'member',
      onSession: after.push, onPlayer: () => undefined, onKicked: () => errors.push('kicked'),
      onSeats: () => undefined, onError: () => errors.push('error') });
    try {
      const first = await after.next(() => true, 'first pursuit session after reconnect');
      expect(after.events[first]).toMatchObject({ phase: 'failure', gameOutcome: { cause: 'pursuit-limit', cycle: 4 } });
      expect(errors).toEqual([]);
    } finally {
      stop();
    }
    expect(await pursuitGm('advanceTurn', { requestId: 'pursuit-advance', expectedTurn: 3, overridePhaseTimer: true }))
      .toEqual(advanced);
    expect(await pursuitGm('advanceTurn', { requestId: 'pursuit-advance-again', expectedTurn: 4, overridePhaseTimer: true }))
      .toMatchObject({ ok: false });
    expect(await fixtureRead(pursuitPath)).toEqual(committed);
    expect(await pursuitGm('beginSessionDebrief', { requestId: 'pursuit-debrief' }))
      .toMatchObject({ ok: true, result: { phase: 'debrief', committed: true, cycle: 4, result: 'failure' } });
    expect((await fixtureRead(pursuitPath))?.debriefSnapshot).toMatchObject({ source: 'failure-review',
      cause: 'pursuit-limit', cycle: 4, outcome: { cause: 'pursuit-limit' } });
  });
});
