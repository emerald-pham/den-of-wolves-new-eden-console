// F3A (#121): a facilitator commits a ruling for one selected player while that
// player's delivery is interrupted. On reconnect the original entitled
// recipient's own listener receives the exact committed ruling; the exact GM
// retry replays it without a second revision; stale scope, the wrong actor and
// a foreign reader stay denied. The next legal change is the facilitator's
// superseding call at the current revision, which withdraws the old delivery.
// The recipient is the app's own client stack; it uses the existing
// committed-ruling path, with no pending-call state.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doc, getDoc, getDocFromServer, Timestamp, writeBatch } from 'firebase/firestore';
import { subscribeSessionState } from '@/lib/firestore';
import type { FacilitatorRuleCall } from '@/types/game';
import {
  asFixture, callAs, callAsMember, clientFor, closeHarness, memberGoesOffline, memberReconnects,
  Recorder, signInMember, signUpActor, type Actor,
} from './projectionReconnectHarness';

const sessionId = `pc10-6-ruling-${process.pid}`;
const path = `sessions/${sessionId}`;
let recipientUid: string;
let gm: Actor;
let foreign: Actor;

const fixtureRead = (documentPath: string) => asFixture(async (firestore) => (await getDoc(doc(firestore, documentPath))).data());
const ruling = () => ({ sessionId, instanceId: 'gm-browser', requestId: 'ruling-1', expectedRevision: 0,
  ambiguity: 'Whether the boarding team may act after its ship lost power.',
  source: 'Boarding rules; power loss text read as stopping only new launches.',
  decision: 'The boarding team already aboard completes its action this cycle.',
  audience: 'selected-player', recipientUid });

beforeAll(async () => {
  recipientUid = await signInMember();
  [gm, foreign] = await Promise.all([signUpActor(), signUpActor()]);
  const member = (uid: string, role: string, roleId: string) => ({ uid, sessionId, role, connected: true,
    lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId });
  await asFixture(async (firestore) => {
    const seed = writeBatch(firestore);
    seed.set(doc(firestore, path), { phase: 'active', currentTurn: 2, turnLimit: 6, chartId: 'A', chartSelectionLocked: true,
      activeRoleIds: ['wing-commander', 'admiral'], activeVesselIds: ['aegis'],
      turnPhase: { turn: 2, teamPhaseEndsAt: '2099-01-01T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false } } });
    seed.set(doc(firestore, `${path}/players/${gm.uid}`), { uid: gm.uid, sessionId, role: 'gm', connected: true,
      lastSeenAt: Timestamp.now(), fleetGroupId: 'fleet-1' });
    seed.set(doc(firestore, `${path}/gmInstances/gm-browser`), { uid: gm.uid, connected: true, lastSeenAt: Date.now() });
    seed.set(doc(firestore, `${path}/players/${recipientUid}`), member(recipientUid, 'player', 'wing-commander'));
    seed.set(doc(firestore, `${path}/players/${foreign.uid}`), member(foreign.uid, 'player', 'admiral'));
    seed.set(doc(firestore, `${path}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis'],
      memberUids: [gm.uid, recipientUid, foreign.uid] });
    await seed.commit();
  });
});

afterAll(closeHarness);

function listen(calls: Recorder<FacilitatorRuleCall | null>, errors: string[]) {
  return subscribeSessionState(sessionId, recipientUid, {
    sessionReadAudience: 'member',
    onSession: () => undefined,
    onPlayer: () => undefined,
    onKicked: () => errors.push('kicked'),
    onSeats: () => undefined,
    onFacilitatorRuleCall: calls.push,
    onError: () => errors.push('error'),
  });
}

describe('F3A committed ruling recovery', () => {
  let committed: Awaited<ReturnType<typeof callAs>>;

  it('delivers the exact committed ruling to the original recipient after an interrupted delivery', async () => {
    const before = new Recorder<FacilitatorRuleCall | null>();
    const errors: string[] = [];
    const stopBefore = listen(before, errors);
    await before.next((call) => call === null, 'no ruling before the call');
    await memberGoesOffline();
    stopBefore();

    committed = await callAs(gm, 'authorFacilitatorRuleCall', ruling());
    expect(committed).toMatchObject({ ok: true, result: { status: 'committed', callId: 'ruling-1', revision: 1,
      audience: 'selected-player', recipientUid, label: 'FACILITATOR RULE CALL' } });
    expect(before.events.every((call) => call === null)).toBe(true);

    await memberReconnects();
    const after = new Recorder<FacilitatorRuleCall | null>();
    const stopAfter = listen(after, errors);
    try {
      const delivered = after.events[await after.next((call) => call !== null, 'ruling after reconnect')];
      const { ambiguity, source, decision } = ruling();
      expect(delivered).toMatchObject({ callId: 'ruling-1', revision: 1, ambiguity, source, decision,
        audience: 'selected-player', recipientUid });
      expect(errors).toEqual([]);

      // The exact retry replays the committed ruling; no second revision or history entry.
      expect(await callAs(gm, 'authorFacilitatorRuleCall', ruling())).toMatchObject({ ok: true,
        result: { ...(committed.ok ? committed.result : {}), status: expect.stringMatching(/^(committed|replayed)$/) } });
      expect(await fixtureRead(`${path}/facilitatorRuleCalls/gm-current`)).toMatchObject({ callId: 'ruling-1', revision: 1 });
      expect(after.events.filter((call) => call !== null).every((call) => call?.revision === 1)).toBe(true);
    } finally {
      stopAfter();
    }
  });

  it('keeps stale scope, the wrong actor and a foreign reader denied', async () => {
    expect(await callAs(gm, 'authorFacilitatorRuleCall', { ...ruling(), requestId: 'stale-ruling' }))
      .toMatchObject({ ok: false, status: 'FAILED_PRECONDITION' });
    expect(await callAsMember('authorFacilitatorRuleCall', { ...ruling(), requestId: 'player-ruling', expectedRevision: 1 }))
      .toMatchObject({ ok: false });
    expect(await callAs(foreign, 'authorFacilitatorRuleCall', { ...ruling(), requestId: 'foreign-ruling', expectedRevision: 1 }))
      .toMatchObject({ ok: false });
    const foreignClient = await clientFor(foreign.uid);
    await expect(getDocFromServer(doc(foreignClient, `${path}/facilitatorRuleCalls/recipient-${recipientUid}`)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDocFromServer(doc(foreignClient, `${path}/facilitatorRuleCalls/gm-current`)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDocFromServer(doc(foreignClient, `${path}/facilitatorRuleCalls/recipient-${foreign.uid}`))).exists())
      .toBe(false);
    expect(await fixtureRead(`${path}/facilitatorRuleCalls/gm-current`)).toMatchObject({ callId: 'ruling-1', revision: 1 });
  });

  it('accepts only the superseding call at the current revision as the next change', async () => {
    const calls = new Recorder<FacilitatorRuleCall | null>();
    const stop = listen(calls, []);
    try {
      await calls.next((call) => call?.callId === 'ruling-1', 'current ruling');
      const from = calls.events.length;
      const superseding = await callAs(gm, 'authorFacilitatorRuleCall', { ...ruling(), requestId: 'ruling-2',
        expectedRevision: 1, audience: 'gm-only', recipientUid: undefined, supersedesCallId: 'ruling-1',
        decision: 'Recorded for the facilitator only after the table review.' });
      expect(superseding).toMatchObject({ ok: true, result: { callId: 'ruling-2', revision: 2, supersedesCallId: 'ruling-1' } });
      await calls.next((call) => call === null, 'withdrawn recipient delivery', from);
      expect(await fixtureRead(`${path}/facilitatorRuleCalls/history-ruling-1`)).toMatchObject({ supersededByCallId: 'ruling-2' });
    } finally {
      stop();
    }
  });
});
