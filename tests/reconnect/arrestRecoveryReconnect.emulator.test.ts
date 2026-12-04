// F3.1 (#320) and F3.2 (#321): the facilitator who arrested a player is
// interrupted (transport drop and a real resume) and returns to the same
// pending prisoner case, deadline and lawful next action. The arrest is not
// repeated, the deadline cycle and the Team Phase timer are not restarted, and
// after the deadline only the reasoned facilitator resolution remains legal.
// The returning facilitator is the app's own client stack; the posse members
// are ordinary connected player records that take no action.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doc, getDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { subscribeGmArrestCase, subscribeGmArrestPosseCalculation } from '@/lib/firestore';
import type { ArrestCase, ArrestPosseCalculation } from '@/types/game';
import {
  asFixture, callAs, callAsMember, closeHarness, memberGoesOffline, memberReconnects,
  Recorder, signInMember, signUpActor, until, type Actor,
} from './projectionReconnectHarness';

const sessionId = `pc10-6-arrest-${process.pid}`;
const path = `sessions/${sessionId}`;
const posse = ['posse-1', 'posse-2', 'posse-3'];
let gmUid: string;
let outsider: Actor;

const fixtureRead = (documentPath: string) => asFixture(async (firestore) => (await getDoc(doc(firestore, documentPath))).data());
const gmCall = (name: string, data: Record<string, unknown>) => callAsMember(name, { sessionId, instanceId: 'gm-browser', ...data });

beforeAll(async () => {
  gmUid = await signInMember();
  outsider = await signUpActor();
  const player = (uid: string, roleId?: string) => ({ uid, sessionId, role: 'player', connected: true,
    lastSeenAt: Timestamp.now(), displayName: uid, fleetGroupId: 'fleet-1',
    ...(roleId ? { assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId } : {}) });
  await asFixture(async (firestore) => {
    const seed = writeBatch(firestore);
    seed.set(doc(firestore, path), { phase: 'active', currentTurn: 3, turnLimit: 6, setupRevision: 2,
      chartId: 'A', chartSelectionLocked: true, activeRoleIds: ['admiral', 'wing-commander'],
      activeVesselIds: ['aegis'],
      turnPhase: { turn: 3, teamPhaseEndsAt: '2026-01-01T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true } } });
    seed.set(doc(firestore, `${path}/players/${gmUid}`), { uid: gmUid, sessionId, role: 'gm', connected: true,
      lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1' });
    seed.set(doc(firestore, `${path}/gmInstances/gm-browser`), { uid: gmUid, connected: true, lastSeenAt: Date.now() });
    seed.set(doc(firestore, `${path}/players/target-a`), player('target-a', 'admiral'));
    seed.set(doc(firestore, `${path}/players/target-b`), player('target-b', 'wing-commander'));
    seed.set(doc(firestore, `${path}/players/${outsider.uid}`), player(outsider.uid));
    for (const uid of posse) seed.set(doc(firestore, `${path}/players/${uid}`), player(uid));
    for (const uid of ['target-a', 'target-b']) {
      seed.set(doc(firestore, `${path}/secrets/loyalty-${uid}`), { visibleToUids: [uid],
        payload: { type: 'loyalty', kind: uid === 'target-a' ? 'wolf-agent' : 'wolf-cult', suspicion: 14 } });
    }
    seed.set(doc(firestore, `${path}/loyaltyCensus/current`), { type: 'loyalty-census', revision: 9, entries: [
      { uid: 'target-a', kind: 'wolf-agent', suspicion: 14 }, { uid: 'target-b', kind: 'wolf-cult', suspicion: 14 },
    ] });
    seed.set(doc(firestore, `${path}/serverState/navigation`), { revision: 5, shipGalacticCoordinates: { aegis: '0000' },
      shipNavigationLogs: { aegis: [] }, pursuitGroups: { 'fleet-1': 2 } });
    seed.set(doc(firestore, `${path}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis'],
      memberUids: [gmUid, 'target-a', 'target-b', outsider.uid, ...posse] });
    await seed.commit();
  });
});

afterAll(closeHarness);

async function arrest(targetUid: string, calculationRevision: number, cycle: number) {
  const calculated = await gmCall('calculateArrestPosse', { requestId: `calc-${targetUid}`,
    expectedRevision: calculationRevision, targetUid, defenders: 0, adjustment: -1 });
  expect(calculated).toMatchObject({ ok: true, result: { targetUid, requiredPlayers: 3 } });
  const request = { requestId: `arrest-${targetUid}`, expectedCycle: cycle, expectedRevision: calculationRevision + 1,
    targetUid, presentPlayerUids: posse };
  const resolved = await gmCall('resolveArrestPosse', request);
  expect(resolved).toMatchObject({ ok: true, result: { outcome: 'arrested', turn: cycle, deadlineCycle: cycle + 1, revision: 1 } });
  return { request, resolved };
}

describe('F3 arrest and deadline recovery', () => {
  let arrestA: Awaited<ReturnType<typeof arrest>>;
  let arrestB: Awaited<ReturnType<typeof arrest>>;

  it('F3.1 returns the interrupted facilitator to the same pending case without repeating the arrest', async () => {
    arrestA = await arrest('target-a', 0, 3);
    arrestB = await arrest('target-b', 1, 3);
    const pendingB = await fixtureRead(`${path}/arrestCases/target-b`);

    // The facilitator's live readouts follow the current calculation and its case.
    const calculations = new Recorder<ArrestPosseCalculation | null>();
    const cases = new Recorder<ArrestCase | null>();
    let stopCalculation = subscribeGmArrestPosseCalculation(sessionId, calculations.push);
    let stopCase = subscribeGmArrestCase(sessionId, 'target-b', cases.push);
    await cases.next((value) => value?.status === 'pending-resolution', 'pending case before interruption');

    // Interruption: the transport drops, the listeners stop, and the app resumes.
    await memberGoesOffline();
    stopCalculation(); stopCase();
    await memberReconnects();
    expect(await callAsMember('resumeSession', { sessionId })).toMatchObject({ ok: true });
    const afterCalculations = new Recorder<ArrestPosseCalculation | null>();
    const afterCases = new Recorder<ArrestCase | null>();
    stopCalculation = subscribeGmArrestPosseCalculation(sessionId, afterCalculations.push);
    stopCase = subscribeGmArrestCase(sessionId, 'target-b', afterCases.push);
    try {
      await afterCalculations.next((value) => value?.targetUid === 'target-b' && value.revision === 2, 'current calculation');
      const recovered = afterCases.events[await afterCases.next((value) => value !== null, 'recovered case')];
      expect(recovered).toMatchObject({ status: 'pending-resolution', outcome: 'arrested', turn: 3,
        deadlineCycle: 4, revision: 1, requiredPlayers: 3, presentPlayers: 3 });

      // The original request replays its committed result; nothing is arrested twice.
      expect(await gmCall('resolveArrestPosse', arrestB.request)).toEqual(arrestB.resolved);
      expect(await gmCall('resolveArrestPosse', { ...arrestB.request, requestId: 'arrest-target-b-again' }))
        .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
      expect(await fixtureRead(`${path}/arrestCases/target-b`)).toEqual(pendingB);

      // The lawful next action is the prisoner ruling, and it is due next cycle.
      expect(await gmCall('resolveArrestCaseDisposition', { requestId: 'early-release', targetUid: 'target-b',
        expectedCycle: 3, expectedRevision: 1, expectedSetupRevision: 2, disposition: 'released' }))
        .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION',
          message: expect.stringMatching(/due in the next Team Phase/) });
      // A non-facilitator cannot rule on or re-run the arrest.
      expect(await callAs(outsider, 'resolveArrestCaseDisposition', { sessionId, instanceId: 'gm-browser',
        requestId: 'outsider-release', targetUid: 'target-b', expectedCycle: 3, expectedRevision: 1,
        expectedSetupRevision: 2, disposition: 'released' })).toMatchObject({ ok: false });
      expect(await callAs(outsider, 'resolveArrestPosse', { sessionId, instanceId: 'gm-browser', ...arrestB.request }))
        .toMatchObject({ ok: false });
    } finally {
      stopCalculation(); stopCase();
    }
  });

  it('F3.2 keeps the original deadline and Team Phase timer across reconnect and rules once within it', async () => {
    const advanced = await gmCall('advanceTurn', { requestId: 'advance-to-deadline', expectedTurn: 3, overridePhaseTimer: true });
    expect(advanced).toMatchObject({ ok: true, result: { currentTurn: 4,
      turnPhase: { turn: 4, airspace: { state: 'restricted' }, timerPause: { reason: 'turn-interstitial' } } } });
    // The cycle briefing holds the timer; clearing it starts the deadline Team Phase.
    const pausedAt = (advanced as unknown as { result: { turnPhase: { timerPause: { pausedAt: string } } } }).result.turnPhase.timerPause.pausedAt;
    expect(await callAsMember('clearTurnAdvanceInterstitial', { sessionId, requestId: 'clear-cycle-4',
      expectedCycle: 4, expectedPausedAt: pausedAt })).toMatchObject({ ok: true, result: { status: 'cleared', cycle: 4 } });
    const deadlineCycle = await until(() => fixtureRead(path),
      (value) => value?.currentTurn === 4 && value?.turnPhase?.airspace?.state === 'restricted' &&
        value?.turnPhase?.timerPause === undefined, 'deadline Team Phase');
    const teamPhaseEndsAt = deadlineCycle?.turnPhase.teamPhaseEndsAt as string;
    expect(Date.parse(teamPhaseEndsAt)).toBeGreaterThan(Date.now());
    expect(await fixtureRead(`${path}/arrestCases/target-a`)).toMatchObject({ status: 'pending-resolution', deadlineCycle: 4 });

    await memberGoesOffline();
    await memberReconnects();
    expect(await callAsMember('resumeSession', { sessionId })).toMatchObject({ ok: true });
    // Reconnecting did not restart the timer or move the deadline cycle.
    expect(await fixtureRead(path)).toMatchObject({ currentTurn: 4, turnPhase: { turn: 4, teamPhaseEndsAt } });

    const released = await gmCall('resolveArrestCaseDisposition', { requestId: 'release-a', targetUid: 'target-a',
      expectedCycle: 4, expectedRevision: 1, expectedSetupRevision: 2, disposition: 'released' });
    expect(released).toMatchObject({ ok: true, result: { disposition: 'released', deadlineCycle: 4,
      deadlineMet: true, revision: 2 } });
    expect(await gmCall('resolveArrestCaseDisposition', { requestId: 'release-a', targetUid: 'target-a',
      expectedCycle: 4, expectedRevision: 1, expectedSetupRevision: 2, disposition: 'released' })).toEqual(released);
    expect(await gmCall('resolveArrestCaseDisposition', { requestId: 'execute-a', targetUid: 'target-a',
      expectedCycle: 4, expectedRevision: 1, expectedSetupRevision: 2, disposition: 'executed' }))
      .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
    expect(await fixtureRead(`${path}/arrestCases/target-a`)).toMatchObject({ status: 'released', revision: 2 });
    expect(await gmCall('resolveArrestPosse', arrestA.request)).toEqual(arrestA.resolved);
  });

  it('F3.2 after the missed deadline leaves only a reasoned facilitator resolution, recorded once', async () => {
    // Elapsed-time fixture: the server-owned Team Phase deadline has passed.
    // Only the end time moves into the past, with the turn entity's end so that entity stays
    // in context (#613); the server then lifts airspace.
    await asFixture(async (firestore) => {
      const reference = doc(firestore, path);
      const stored = (await getDoc(reference)).data() ?? {};
      const teamPhaseEndsAt = new Date(Date.now() - 1_000).toISOString();
      await updateDoc(reference, { turnPhase: { ...stored.turnPhase, teamPhaseEndsAt },
        ...(stored.turnState ? { turnState: { ...stored.turnState, endsAt: teamPhaseEndsAt } } : {}) });
    });
    expect(await gmCall('beginOpenAirspacePhase', { expectedTurn: 4 }))
      .toMatchObject({ ok: true, result: { turnPhase: { airspace: { state: 'lifted' } } } });
    await memberGoesOffline();
    await memberReconnects();
    expect(await callAsMember('resumeSession', { sessionId })).toMatchObject({ ok: true });
    expect(await fixtureRead(`${path}/arrestCases/target-b`)).toMatchObject({ status: 'pending-resolution', deadlineCycle: 4 });

    const ordinary = { targetUid: 'target-b', expectedCycle: 4, expectedRevision: 1, expectedSetupRevision: 2 };
    expect(await gmCall('resolveArrestCaseDisposition', { ...ordinary, requestId: 'late-release', disposition: 'released' }))
      .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION',
        message: expect.stringMatching(/After the next Team Phase deadline/) });
    const ruling = { ...ordinary, requestId: 'late-ruling', disposition: 'facilitator-resolution',
      ruling: 'Deadline missed; prisoner held for the table ruling.' };
    const resolved = await gmCall('resolveArrestCaseDisposition', ruling);
    expect(resolved).toMatchObject({ ok: true, result: { disposition: 'facilitator-resolution', deadlineCycle: 4,
      deadlineMet: false, revision: 2, ruling: ruling.ruling } });
    expect(await gmCall('resolveArrestCaseDisposition', ruling)).toEqual(resolved);
    expect(await fixtureRead(`${path}/arrestCases/target-b`)).toMatchObject({ status: 'facilitator-resolution',
      revision: 2, deadlineCycle: 4 });
    // A terminal arrest outcome cannot be re-arrested.
    expect(await gmCall('calculateArrestPosse', { requestId: 'calc-b-again', expectedRevision: 2,
      targetUid: 'target-b', defenders: 0, adjustment: -1 })).toMatchObject({ ok: true });
    expect(await gmCall('resolveArrestPosse', { ...arrestB.request, requestId: 'arrest-b-again', expectedCycle: 4,
      expectedRevision: 3 })).toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
  });
});
