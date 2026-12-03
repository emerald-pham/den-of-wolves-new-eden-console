import { getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { isDeepStrictEqual } from 'node:util';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { isLiveSetupGm } from './gameSetup';
import { shipForRole } from './crewAccess';
import { replacementRoleFor } from './replacementRoles';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { buildScoutResolutionPlan, scoutDiscoveryNoteId, type ScoutResolutionPlan } from './scoutResolutionPlan';
import { parsePrivateScoutResult, projectPrivateScoutResult,
  type ScoutResultViewerAuthority } from './scoutResultProjection';
import { PRESENCE_LEASE_MS } from './sessionLifecycle';

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exact(value: RecordValue, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length &&
    Object.keys(value).every((key) => keys.includes(key));
}

function id(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function command(raw: unknown, keys: readonly string[]): RecordValue {
  if (!record(raw) || !exact(raw, keys) || !id(raw.sessionId) ||
      (keys.includes('requestId') && !id(raw.requestId)) ||
      (keys.includes('instanceId') && !id(raw.instanceId))) {
    throw new HttpsError('invalid-argument', 'Invalid scout result request.');
  }
  return raw;
}

function uid(auth: { uid?: string } | null | undefined): string {
  if (!id(auth?.uid)) throw new HttpsError('unauthenticated', 'Sign in before reading scouting reports.');
  return auth.uid;
}

function ms(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (record(value) && typeof value.toMillis === 'function') {
    try {
      const parsed: unknown = value.toMillis();
      return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
    } catch { return null; }
  }
  return null;
}

function activeMember(player: DocumentSnapshot, nowMs: number): boolean {
  if (!player.exists || player.get('connected') !== true ||
      player.get('kickedAt') != null) return false;
  const presence = player.get('lastSeenAt');
  if (presence === undefined) return true; // bounded legacy compatibility
  const seen = ms(presence);
  return seen !== null && seen <= nowMs && nowMs - seen < PRESENCE_LEASE_MS;
}

function gmViewer(
  sessionId: string,
  gmUid: string,
  player: DocumentSnapshot,
  instance: DocumentSnapshot,
  nowMs: number,
): ScoutResultViewerAuthority {
  const lease = instance.get('lastSeenAt') ?? instance.get('claimedAt') ?? '';
  if (!activeMember(player, nowMs) || player.get('role') !== 'gm' ||
      !instance.exists || instance.get('uid') !== gmUid ||
      instance.get('connected') === false || !isLiveSetupGm({
        id: instance.id, uid: gmUid, connected: true, lastSeenAt: lease,
      }, nowMs)) {
    throw new HttpsError('permission-denied', 'A live owned GM instance is required.');
  }
  return {
    sessionId, uid: gmUid, role: 'gm', active: true, connected: true, nowMs,
    facilitatorInstance: {
      id: instance.id, sessionId, uid: gmUid, connected: true, lastSeenAt: lease,
    },
  };
}

function playerViewer(
  sessionId: string, memberUid: string, player: DocumentSnapshot, nowMs: number,
): ScoutResultViewerAuthority {
  return {
    sessionId, uid: memberUid, role: player.get('role'),
    active: activeMember(player, nowMs) && player.get('replacementStatus') == null,
    connected: player.get('connected') === true,
    nowMs,
  };
}

function groupForShip(
  groups: readonly DocumentSnapshot[], shipId: unknown, activeVesselIds: unknown,
): string {
  if (!id(shipId) || !Array.isArray(activeVesselIds) ||
      !activeVesselIds.includes(shipId)) {
    throw new HttpsError('failed-precondition', 'The scouting ship is not active.');
  }
  const matches = groups.filter((group) => group.exists &&
    Array.isArray(group.get('vesselIds')) && group.get('vesselIds').includes(shipId) &&
    /^fleet-[1-9][0-9]*$/.test(group.id));
  if (matches.length !== 1) {
    throw new HttpsError('failed-precondition', 'The scouting ship has no unique fleet group.');
  }
  return matches[0]!.id;
}

function equal(a: unknown, b: unknown): boolean { return isDeepStrictEqual(a, b); }

export type ScoutMapCommit = (input: Readonly<{
  tx: Transaction;
  sessionId: string;
  session: DocumentSnapshot;
  groups: readonly DocumentSnapshot[];
  plan: ScoutResolutionPlan;
}>) => Promise<void>;

/** GM reveals one selected-chart fact from a committed, immutable legal request. */
export function createResolvePendingScoutRequest(commitMapKnowledge: ScoutMapCommit) {
  return onCall(CALLABLE_RUNTIME_OPTIONS, async (request) => {
    const actorUid = uid(request.auth);
    const raw = command(request.data, ['sessionId', 'requestId', 'instanceId']);
    return resolveCommittedScoutRequest(commitMapKnowledge, raw.sessionId as string,
      raw.requestId as string, { actorUid, instanceId: raw.instanceId as string });
  });
}

/** Internal worker: the automatic path requires the immutable player command receipt. */
export async function resolveCommittedScoutRequest(
  commitMapKnowledge: ScoutMapCommit, sessionId: string, requestId: string,
  gm?: Readonly<{ actorUid: string; instanceId: string }>,
) {
  if (!id(sessionId) || !id(requestId)) throw new Error('Invalid committed scout identity.');
  const db = getFirestore();
  const nowMs = Date.now();
  const serverTime = new Date(nowMs).toISOString();
  const sessionRef = db.doc(`sessions/${sessionId}`);
  const requestRef = db.doc(`sessions/${sessionId}/scoutRequests/${requestId}`);
  const resultRef = db.doc(`sessions/${sessionId}/scoutResults/${requestId}`);
  const auditRef = db.doc(`sessions/${sessionId}/scoutResolutionAudits/${requestId}`);
  const deepRef = db.doc(`sessions/${sessionId}/deepNebulaScans/${requestId}`);

  return db.runTransaction(async (tx: Transaction) => {
    const [session, player, instance, pending, priorResult, groups, receipt] = await Promise.all([
      tx.get(sessionRef),
      gm ? tx.get(db.doc(`sessions/${sessionId}/players/${gm.actorUid}`)) : undefined,
      gm ? tx.get(db.doc(`sessions/${sessionId}/gmInstances/${gm.instanceId}`)) : undefined,
      tx.get(requestRef), tx.get(resultRef),
      tx.get(db.collection(`sessions/${sessionId}/fleetGroups`)),
      gm ? undefined : tx.get(db.doc(`sessions/${sessionId}/commandReceipts/${requestId}`)),
    ]);
    if (!session.exists) {
      if (!gm) return { status: 'unavailable' as const };
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    // #660: the GM is authorized before the phase is read, so a non-member learns nothing about it.
    const facilitator = gm
      ? gmViewer(sessionId, gm.actorUid, player!, instance!, nowMs)
      : { type: 'automatic-server' as const };
    if (session.get('phase') !== 'active') {
      if (!gm) return { status: 'unavailable' as const };
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    const pendingData = pending.data();
    if (!record(pendingData) || pendingData.requestId !== requestId ||
        pendingData.sessionId !== sessionId || !id(pendingData.entitlementId) ||
        !Number.isSafeInteger(pendingData.cycle)) {
      throw new HttpsError('failed-precondition', 'The pending scout request is unavailable.');
    }
    if (!gm) {
      const expectedFingerprint = {
        action: 'request-scout', sessionId, requestId, actorUid: pendingData.actorUid,
        instanceId: null, expectedRevision: null,
        payload: { entitlementId: pendingData.entitlementId,
          targetCoordinate: pendingData.targetCoordinate, cycle: pendingData.cycle },
      };
      const expectedReply = {
        status: 'requested', resolution: 'pending', requestId, sessionId,
        cycle: pendingData.cycle, entitlementId: pendingData.entitlementId,
        source: pendingData.source, ownerRoleId: pendingData.ownerRoleId,
        anchorShipId: pendingData.anchorShipId, receivingShipId: pendingData.receivingShipId,
        targetCoordinate: pendingData.targetCoordinate,
      };
      if (!receipt?.exists || !equal(receipt.get('fingerprint'), expectedFingerprint) ||
          !equal(receipt.get('result'), expectedReply)) {
        throw new HttpsError('failed-precondition', 'The scout request has no matching player command receipt.');
      }
    }
    const cadenceRef = db.doc(`sessions/${sessionId}/scoutCadence/${pendingData.cycle}-${pendingData.entitlementId}`);
    const cadence = await tx.get(cadenceRef);
    let plan;
    try {
      const activeVesselIds = session.get('activeVesselIds');
      groupForShip(groups.docs, pendingData.receivingShipId, activeVesselIds);
      plan = buildScoutResolutionPlan({
        request: pendingData, cadence: cadence.data(),
        session: {
          sessionId, phase: session.get('phase'), chartId: session.get('chartId'),
          chartSelectionLocked: session.get('chartSelectionLocked'),
          currentCycle: session.get('currentTurn'),
        }, facilitator,
        fleetGroupId: groupForShip(groups.docs, pendingData.anchorShipId, activeVesselIds),
        recordedAt: serverTime,
      });
    } catch {
      throw new HttpsError('failed-precondition', 'The scout request no longer matches current authority.');
    }
    const noteRef = db.doc(
      `sessions/${sessionId}/playerDiscoveryNotes/${plan.result.requesterUid}/notes/${plan.note.id}`,
    );
    const [priorNote, priorAudit, priorDeep] = await Promise.all([
      tx.get(noteRef), tx.get(auditRef), tx.get(deepRef),
    ]);
    if (priorResult.exists) {
      const stored = parsePrivateScoutResult(priorResult.data());
      const note = priorNote.data();
      const audit = priorAudit.data();
      if (!stored || !equal(stored, plan.result) || !record(note) ||
          typeof note.recordedAt !== 'string' || !record(audit) ||
          audit.recordedAt !== note.recordedAt) {
        throw new HttpsError('failed-precondition', 'The stored scout result is incomplete.');
      }
      const replayPlan = buildScoutResolutionPlan({
        request: pendingData, cadence: cadence.data(),
        session: {
          sessionId, phase: session.get('phase'), chartId: session.get('chartId'),
          chartSelectionLocked: session.get('chartSelectionLocked'),
          currentCycle: session.get('currentTurn'),
        }, facilitator, fleetGroupId: note.fleetGroupId,
        recordedAt: note.recordedAt,
      });
      if (!validScoutAudit(audit, replayPlan.audit) || !equal(note, replayPlan.note) ||
          (replayPlan.deepNebulaScan ? !equal(priorDeep.data(), replayPlan.deepNebulaScan)
            : priorDeep.exists)) {
        throw new HttpsError('failed-precondition', 'The stored scout result has conflicting records.');
      }
      return { status: 'replayed' as const, result: stored };
    }
    if (priorNote.exists || priorAudit.exists || priorDeep.exists) {
      throw new HttpsError('failed-precondition', 'The scout result has conflicting records.');
    }
    await commitMapKnowledge({ tx, sessionId, session, groups: groups.docs, plan });
    tx.create(resultRef, plan.result);
    tx.create(noteRef, plan.note);
    tx.create(auditRef, plan.audit);
    if (plan.deepNebulaScan) tx.create(deepRef, plan.deepNebulaScan);
    return { status: 'resolved' as const, result: plan.result };
  });
}

function validScoutAudit(audit: RecordValue, expected: ScoutResolutionPlan['audit']): boolean {
  const automatic = audit.resolutionMode === 'automatic';
  if (automatic ? audit.facilitatorUid !== null
    : audit.resolutionMode !== undefined || !id(audit.facilitatorUid)) return false;
  const normalized: RecordValue = { ...expected, facilitatorUid: audit.facilitatorUid };
  if (automatic) normalized.resolutionMode = 'automatic';
  else delete normalized.resolutionMode;
  return equal(audit, normalized);
}

/** Return one fact; no endpoint accepts a chart selector or exports a chart. */
export const readPrivateScoutResult = onCall(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const db = getFirestore();
  const actorUid = uid(request.auth);
  const raw = command(request.data, record(request.data) && 'instanceId' in request.data
    ? ['sessionId', 'requestId', 'instanceId'] : ['sessionId', 'requestId']);
  const sessionId = raw.sessionId as string;
  const nowMs = Date.now();
  return db.runTransaction(async (tx: Transaction) => {
    const [session, player, stored, instance] = await Promise.all([
      tx.get(db.doc(`sessions/${sessionId}`)),
      tx.get(db.doc(`sessions/${sessionId}/players/${actorUid}`)),
      tx.get(db.doc(`sessions/${sessionId}/scoutResults/${raw.requestId}`)),
      raw.instanceId ? tx.get(db.doc(`sessions/${sessionId}/gmInstances/${raw.instanceId}`)) : Promise.resolve(null),
    ]);
    if (!session.exists) {
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    const viewer = player.get('role') === 'gm' && instance
      ? gmViewer(sessionId, actorUid, player, instance, nowMs)
      : playerViewer(sessionId, actorUid, player, nowMs);
    const result = projectPrivateScoutResult(stored.data(), viewer);
    if (!result) throw new HttpsError('permission-denied', 'This scouting result is unavailable.');
    // #660: only a reader the result is for learns the session's phase.
    if (session.get('phase') !== 'active') {
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    return result;
  });
});

/** A GM sees only pending request coordinates and source identities. */
export const listPendingScoutRequests = onCall(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const db = getFirestore();
  const actorUid = uid(request.auth);
  const raw = command(request.data, ['sessionId', 'instanceId']);
  const sessionId = raw.sessionId as string;
  const nowMs = Date.now();
  return db.runTransaction(async (tx: Transaction) => {
    const [session, player, instance, requests] = await Promise.all([
      tx.get(db.doc(`sessions/${sessionId}`)),
      tx.get(db.doc(`sessions/${sessionId}/players/${actorUid}`)),
      tx.get(db.doc(`sessions/${sessionId}/gmInstances/${raw.instanceId}`)),
      tx.get(db.collection(`sessions/${sessionId}/scoutRequests`)),
    ]);
    if (!session.exists) {
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    // #660: the GM is authorized before the phase is read, so a non-member learns nothing about it.
    gmViewer(sessionId, actorUid, player, instance, nowMs);
    if (session.get('phase') !== 'active') {
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    const pending = requests.docs.filter((doc) => doc.get('sessionId') === sessionId &&
      doc.get('type') === 'scout-request' && doc.get('status') === 'requested' &&
      doc.get('resolution') === 'pending' &&
      Number.isSafeInteger(doc.get('cycle')) && doc.get('cycle') >= 1 &&
      Number.isSafeInteger(session.get('currentTurn')) &&
      doc.get('cycle') <= session.get('currentTurn') &&
      id(doc.id) && doc.get('requestId') === doc.id && id(doc.get('entitlementId')) &&
      id(doc.get('anchorShipId')) && typeof doc.get('targetCoordinate') === 'string');
    const results = await Promise.all(pending.map((doc) =>
      tx.get(db.doc(`sessions/${sessionId}/scoutResults/${doc.id}`))));
    return pending.filter((_doc, index) => !results[index]!.exists).map((doc) => ({
      requestId: doc.id, cycle: doc.get('cycle') as number,
      entitlementId: doc.get('entitlementId') as string,
      anchorShipId: doc.get('anchorShipId') as string,
      targetCoordinate: doc.get('targetCoordinate') as string,
    }));
  });
});

/** Current owned GM receives committed results, never a chart or player identity map. */
export const listGmScoutResolutionLog = onCall(CALLABLE_RUNTIME_OPTIONS, async request => {
  const actorUid = uid(request.auth);
  const raw = command(request.data, ['sessionId', 'instanceId']);
  const sessionId = raw.sessionId as string;
  const nowMs = Date.now();
  const db = getFirestore();
  return db.runTransaction(async tx => {
    const [session, player, instance, audits] = await Promise.all([
      tx.get(db.doc(`sessions/${sessionId}`)),
      tx.get(db.doc(`sessions/${sessionId}/players/${actorUid}`)),
      tx.get(db.doc(`sessions/${sessionId}/gmInstances/${raw.instanceId}`)),
      tx.get(db.collection(`sessions/${sessionId}/scoutResolutionAudits`)),
    ]);
    if (!session.exists) {
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    // #660: the GM is authorized before the phase is read, so a non-member learns nothing about it.
    gmViewer(sessionId, actorUid, player, instance, nowMs);
    if (session.get('phase') !== 'active') {
      throw new HttpsError('failed-precondition', 'This scouting session is not active.');
    }
    return audits.docs.flatMap(snapshot => {
      const audit = snapshot.data();
      if (!record(audit) || audit.type !== 'scout-resolution-audit' ||
          audit.sessionId !== sessionId || audit.requestId !== snapshot.id ||
          !id(audit.originShipId) || !id(audit.receivingShipId) ||
          typeof audit.recordedAt !== 'string' || !Number.isFinite(ms(audit.recordedAt)) ||
          new Date(audit.recordedAt).toISOString() !== audit.recordedAt ||
          (audit.resolutionMode === 'automatic' ? audit.facilitatorUid !== null
            : audit.resolutionMode !== undefined || !id(audit.facilitatorUid))) return [];
      const result = parsePrivateScoutResult({ type: 'private-scout-result',
        sessionId, requestId: audit.requestId, requesterUid: audit.requesterUid,
        sourceId: audit.sourceId, cycle: audit.cycle,
        targetCoordinate: audit.targetCoordinate, systemFact: audit.result });
      if (!result || !Number.isSafeInteger(session.get('currentTurn')) ||
          result.cycle > session.get('currentTurn')) return [];
      return [{ requestId: result.requestId, cycle: result.cycle, sourceId: result.sourceId,
        originShipId: audit.originShipId, receivingShipId: audit.receivingShipId,
        targetCoordinate: result.targetCoordinate, systemFact: result.systemFact,
        recordedAt: audit.recordedAt,
        resolutionMode: audit.resolutionMode === 'automatic' ? 'automatic' as const : 'gm-recovery' as const }];
    }).sort((a, b) => b.cycle - a.cycle || b.recordedAt.localeCompare(a.recordedAt) ||
      a.requestId.localeCompare(b.requestId)).slice(0, 50);
  });
});

/** Reconnect index: own request identities and states, never chart facts. */
export const listMyScoutReports = onCall(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const db = getFirestore();
  const actorUid = uid(request.auth);
  const raw = command(request.data, ['sessionId']);
  const sessionId = raw.sessionId as string;
  const nowMs = Date.now();
  return db.runTransaction(async (tx: Transaction) => {
    const [session, player, requests] = await Promise.all([
      tx.get(db.doc(`sessions/${sessionId}`)),
      tx.get(db.doc(`sessions/${sessionId}/players/${actorUid}`)),
      tx.get(db.collection(`sessions/${sessionId}/scoutRequests`)),
    ]);
    if (!session.exists || session.get('phase') !== 'active' ||
        !activeMember(player, nowMs) || player.get('role') !== 'player' ||
        player.get('replacementStatus') != null) {
      throw new HttpsError('permission-denied', 'A connected requester is required.');
    }
    const own = requests.docs.filter((doc) => doc.get('type') === 'scout-request' &&
      doc.get('sessionId') === sessionId && doc.get('requestId') === doc.id &&
      doc.get('actorUid') === actorUid && doc.get('status') === 'requested' &&
      doc.get('resolution') === 'pending' && id(doc.id) &&
      Number.isSafeInteger(doc.get('cycle')) && id(doc.get('entitlementId')) &&
      typeof doc.get('targetCoordinate') === 'string');
    const results = await Promise.all(own.map((doc) =>
      tx.get(db.doc(`sessions/${sessionId}/scoutResults/${doc.id}`))));
    return own.map((doc, index) => {
      const result = parsePrivateScoutResult(results[index]!.data());
      const resolved = result?.requesterUid === actorUid &&
        result.sessionId === sessionId && result.requestId === doc.id;
      return {
        requestId: doc.id, cycle: doc.get('cycle') as number,
        entitlementId: doc.get('entitlementId') as string,
        targetCoordinate: doc.get('targetCoordinate') as string,
        status: resolved ? 'resolved' as const : 'pending' as const,
        noteId: resolved ? scoutDiscoveryNoteId(sessionId, actorUid, doc.id) : null,
      };
    }).sort((a, b) => b.cycle - a.cycle || a.requestId.localeCompare(b.requestId));
  });
});

function currentRoleShip(player: DocumentSnapshot): string | undefined {
  if (player.get('replacementStatus') != null) return undefined;
  const replacementRoleId = player.get('replacementRoleId');
  if (typeof replacementRoleId === 'string' && replacementRoleId.length > 0) {
    return replacementRoleFor(replacementRoleId)?.vesselId;
  }
  return shipForRole(player.get('assignedRoleId'));
}

/** One durable note remains bound to the same requester, source ship and live fleet group. */
export const readMyScoutDiscoveryNote = onCall(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const db = getFirestore();
  const actorUid = uid(request.auth);
  const raw = command(request.data, ['sessionId', 'noteId']);
  if (typeof raw.noteId !== 'string' || !/^[a-f0-9]{64}$/.test(raw.noteId)) {
    throw new HttpsError('invalid-argument', 'Invalid discovery note identity.');
  }
  const sessionId = raw.sessionId as string;
  const nowMs = Date.now();
  return db.runTransaction(async (tx: Transaction) => {
    const [session, player, noteSnapshot] = await Promise.all([
      tx.get(db.doc(`sessions/${sessionId}`)),
      tx.get(db.doc(`sessions/${sessionId}/players/${actorUid}`)),
      tx.get(db.doc(`sessions/${sessionId}/playerDiscoveryNotes/${actorUid}/notes/${raw.noteId}`)),
    ]);
    const note = noteSnapshot.data();
    if (!session.exists || session.get('phase') !== 'active' ||
        !activeMember(player, nowMs) || player.get('role') !== 'player' ||
        !record(note) || !exact(note, [
          'type', 'id', 'sessionId', 'requestId', 'requesterUid', 'sourceId', 'shipId',
          'fleetGroupId', 'cycle', 'targetCoordinate', 'systemFact', 'recordedAt',
        ]) || note.type !== 'player-discovery-note' || note.id !== raw.noteId ||
        note.sessionId !== sessionId || note.requesterUid !== actorUid ||
        !id(note.requestId) || note.id !== scoutDiscoveryNoteId(sessionId, actorUid, note.requestId) ||
        !id(note.shipId) || !id(note.fleetGroupId) ||
        currentRoleShip(player) !== note.shipId ||
        !Array.isArray(session.get('activeVesselIds')) ||
        !session.get('activeVesselIds').includes(note.shipId)) {
      throw new HttpsError('permission-denied', 'This discovery note is unavailable.');
    }
    const storedGroupId = player.get('fleetGroupId');
    const currentGroupId = storedGroupId === undefined || storedGroupId === null
      ? note.fleetGroupId : storedGroupId;
    if (typeof currentGroupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(currentGroupId)) {
      throw new HttpsError('permission-denied', 'This discovery note is unavailable.');
    }
    const group = await tx.get(db.doc(`sessions/${sessionId}/fleetGroups/${currentGroupId}`));
    const memberUids = group.get('memberUids');
    if (!group.exists || group.get('id') !== currentGroupId ||
        !Array.isArray(group.get('vesselIds')) ||
        !group.get('vesselIds').includes(note.shipId) ||
        (memberUids !== undefined && (!Array.isArray(memberUids) || !memberUids.includes(actorUid)))) {
      throw new HttpsError('permission-denied', 'This discovery note is unavailable.');
    }
    const parsed = parsePrivateScoutResult({
      type: 'private-scout-result', sessionId, requestId: note.requestId,
      requesterUid: actorUid, sourceId: note.sourceId, cycle: note.cycle,
      targetCoordinate: note.targetCoordinate, systemFact: note.systemFact,
    });
    if (!parsed) throw new HttpsError('permission-denied', 'This discovery note is unavailable.');
    return {
      type: 'player-discovery-note' as const, id: note.id as string,
      cycle: parsed.cycle, targetCoordinate: parsed.targetCoordinate,
      systemFact: parsed.systemFact, recordedAt: note.recordedAt as string,
    };
  });
});
