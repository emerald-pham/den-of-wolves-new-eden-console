import { randomUUID } from 'node:crypto';
import { requireCandidateCraftNotConsumed } from './candidateAvailability';
import { FieldValue, getFirestore, type DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { commandError } from './commandErrors';
import {
  shuttleMovementConflictDetails,
  shuttleMovementConflictForCurrentState,
} from './shuttleMovementConflict';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, runCommandReceipt, type AdmissionDenial, type CommandStepResult } from './commandReceipt';
import {
  ROLE_OWNED_CRAFT_CATALOG,
  shuttleDockingsAreParked,
  shuttleDockingsMatchActiveRoleOwnedSubset,
} from './craftOwnership';
import { EventVisibility } from './eventEnvelope';
import { buildPrivacySafeEventRecord } from './eventRedaction';
import { fleetGroupRecord } from './fleetGroups';
import { isResourceShipId } from './resources';
import { ROLE_IDS, recommendedRoleIds } from './roleConfiguration';
import { playerRecordMeets } from './actor';
import { parseShuttleControl } from './shuttleControl';
import { parseShuttleArrivalVisitLog, completeShuttleArrival as applyShuttleArrival } from './shuttleArrival';
import { parseShuttleTransitAuthority } from './shuttleTransit';
import { turnPhaseState } from './turnZero';
import { sparedPartTurnPhase } from './wolfAttackSparedPart';
import { ordinaryAirspaceClosureWindow } from './airspaceClosureTasks';
import { shipActionClosureRefusal } from './shipActionClosures';

type ShuttleArrivalReply = Readonly<{
  status: 'arrived' | 'replayed';
  sessionId: string;
  requestId: string;
  transitRequestId: string;
  shuttleId: string;
  hostShipId: string;
  arrivedAt: string;
  transitRevision: number;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requestIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
}

function activeRoleIds(session: DocumentSnapshot): readonly string[] | null {
  const stored = session.get('activeRoleIds');
  if (stored !== undefined && (!Array.isArray(stored) ||
      stored.some((roleId) => typeof roleId !== 'string' || !ROLE_IDS.includes(roleId as typeof ROLE_IDS[number])))) {
    return null;
  }
  const playerCount = session.get('playerCount');
  const fallback = Number.isSafeInteger(playerCount) && (playerCount as number) >= 8 &&
    (playerCount as number) <= 20 ? playerCount as number : 18;
  const configured = Array.isArray(stored)
    ? ROLE_IDS.filter((roleId) => stored.includes(roleId))
    : recommendedRoleIds(fallback);
  return configured.filter((roleId) => roleId !== 'press-officer');
}

function isShuttleArrivalReply(
  value: unknown,
  sessionId: string,
  requestId: string,
  transitRequestId: string,
  shuttleId: string,
): value is ShuttleArrivalReply {
  if (!isRecord(value)) return false;
  return (value.status === 'arrived' || value.status === 'replayed') &&
    value.sessionId === sessionId && value.requestId === requestId &&
    value.transitRequestId === transitRequestId && value.shuttleId === shuttleId &&
    typeof value.hostShipId === 'string' && typeof value.arrivedAt === 'string' &&
    Number.isFinite(Date.parse(value.arrivedAt)) &&
    Number.isSafeInteger(value.transitRevision) && (value.transitRevision as number) >= 1;
}

function isSafeArrivalEvent(
  value: unknown,
  sessionId: string,
  requestId: string,
  shuttleId: string,
): boolean {
  if (!isRecord(value)) return false;
  const allowed = new Set([
    'sessionId', 'requestId', 'type', 'createdAt', 'turn', 'phase', 'revision',
    'serverTime', 'visibility', 'shuttleId',
  ]);
  return Object.keys(value).every((key) => allowed.has(key)) &&
    value.sessionId === sessionId && value.requestId === requestId &&
    value.type === 'shuttle-arrival' && value.visibility === EventVisibility.Member &&
    value.shuttleId === shuttleId && typeof value.serverTime === 'string' &&
    !Object.hasOwn(value, 'actorUid') && !Object.hasOwn(value, 'originShipId') &&
    !Object.hasOwn(value, 'destinationShipId') && !Object.hasOwn(value, 'fleetGroupId') &&
    !Object.hasOwn(value, 'holderUid');
}

function shuttleMovementConflictErrorForArrival(input: Readonly<{
  message: string;
  sessionId: string;
  shuttleId: string;
  actorFleetGroupId: unknown;
  dockings: unknown;
  movement?: unknown;
  transitChain?: unknown;
}>): HttpsError {
  const conflict = shuttleMovementConflictForCurrentState(input);
  return conflict
    ? new HttpsError('failed-precondition', input.message, shuttleMovementConflictDetails(conflict))
    : commandError('failed-precondition', input.message, 'conflict');
}

const CONNECTED_HOLDER_REFUSAL = 'Only a connected shuttle holder may complete arrival.';
const ARRIVAL_DENIALS: Readonly<Partial<Record<AdmissionDenial, string>>> = {
  'missing-player': CONNECTED_HOLDER_REFUSAL, 'kicked': CONNECTED_HOLDER_REFUSAL,
  'disconnected': CONNECTED_HOLDER_REFUSAL, 'stale-presence': CONNECTED_HOLDER_REFUSAL,
  'not-player-role': CONNECTED_HOLDER_REFUSAL,
  'wolf-attack-hold': 'Shuttle arrival is locked during the unresolved Wolf attack.',
};

/** Complete one reached shuttle trip and publish only its docking/history result. */
export function createCompleteShuttleArrivalCallable() {
  return onCall<{
  sessionId?: unknown;
  shuttleId?: unknown;
  transitRequestId?: unknown;
  expectedControlRevision?: unknown;
  }>(async request => {
  const uid = commandCallerUid(request.auth, 'Sign in before completing shuttle arrival.');
  const raw = request.data;
  const allowed = new Set(['sessionId', 'shuttleId', 'transitRequestId', 'expectedControlRevision']);
  if (!isRecord(raw) || Object.keys(raw).some((key) => !allowed.has(key)) ||
      !requestIdentifier(raw.sessionId) || !requestIdentifier(raw.transitRequestId) ||
      typeof raw.shuttleId !== 'string' ||
      !ROLE_OWNED_CRAFT_CATALOG.some((craft) => craft.id === raw.shuttleId && craft.kind === 'shuttle') ||
      !Number.isSafeInteger(raw.expectedControlRevision) || (raw.expectedControlRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'Invalid shuttle arrival request.');
  }
  const data = raw as {
    sessionId: string; shuttleId: string; transitRequestId: string; expectedControlRevision: number;
  };
  const requestId = `arrival-${data.transitRequestId}`;
  const fingerprint: CommandFingerprint = {
    action: 'complete-shuttle-arrival',
    sessionId: data.sessionId,
    requestId,
    actorUid: uid,
    instanceId: null,
    expectedRevision: data.expectedControlRevision,
    payload: { shuttleId: data.shuttleId, transitRequestId: data.transitRequestId },
  };
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${data.sessionId}`);
  const actorRef = db.doc(`sessions/${data.sessionId}/players/${uid}`);
  const transitRef = db.doc(`sessions/${data.sessionId}/shuttleDepartures/${data.shuttleId}`);
  const transitChainRef = db.doc(`sessions/${data.sessionId}/shuttleTransitChains/${data.shuttleId}`);
  const proposedEventId = `shuttle-arrival-${randomUUID()}`;

  return db.runTransaction(async tx => {
    const proposedEventRef = db.doc(`sessions/${data.sessionId}/events/${proposedEventId}`);
    const [session, actor, transitSnapshot, transitChainSnapshot, proposedEvent] = await Promise.all([
      tx.get(sessionRef), tx.get(actorRef), tx.get(transitRef), tx.get(transitChainRef), tx.get(proposedEventRef),
    ]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const now = Date.now();
    const authorityOf = () => (transitSnapshot.exists
      ? parseShuttleTransitAuthority(
        transitSnapshot.data(), transitChainSnapshot.exists ? transitChainSnapshot.data() : undefined,
        data.shuttleId,
      )
      : null);
    const actorGroupId = actor.get('fleetGroupId');
    const groupSnapshot = typeof actorGroupId === 'string' && actorGroupId.length > 0
      ? await tx.get(db.doc(`sessions/${data.sessionId}/fleetGroups/${actorGroupId}`))
      : undefined;
    const controls = parseShuttleControl(session.get('shuttleControl'));
    const { outcome, reply } = await runCommandReceipt<ShuttleArrivalReply>(tx, db, {
      admission: {
        action: 'completeShuttleArrival',
        // A trip between two ships outside the attacked part of a split fleet
        // lands during a Wolf attack while their open airspace lasts (#651).
        wolfAttackHoldSpares: (state) => {
          const transit = authorityOf()?.transit;
          return transit !== undefined && sparedPartTurnPhase(
            session.get('turnPhase'), state, [transit.originShipId, transit.destinationShipId], now,
          ) !== undefined;
        },
        actor: { uid, player: actor, now: new Date(now) },
        denialWording: ARRIVAL_DENIALS,
        // As before, an escaping holder hears the connected-holder refusal.
        authorize: () => {
          if (!playerRecordMeets(['not-escaping'], actor, new Date(now))) {
            throw new HttpsError('permission-denied', CONNECTED_HOLDER_REFUSAL);
          }
        },
        // The declared holder rule: the shuttle control and the transit, with the
        // refusal the arrival step always gave.
        authorizeAfterReceipt: () => {
          const transit = authorityOf()?.transit;
          if (controls?.[data.shuttleId]?.holderUid !== uid || (transit && transit.holderUid !== uid)) {
            throw commandError('failed-precondition',
              'The shuttle arrival authority changed; refresh before completing arrival.', 'conflict');
          }
        },
        preconditions: () => {
          requireCandidateCraftNotConsumed(session, [data.shuttleId]);
          if (proposedEvent.exists) {
            throw commandError('failed-precondition', 'The shuttle arrival event already exists without its receipt.', 'conflict');
          }
          if (session.get('phase') !== 'active') {
            throw commandError('failed-precondition', 'Shuttle arrival is unavailable outside active gameplay.', 'invalid-phase');
          }
          const transit = authorityOf()?.transit;
          if (!transit || transit.transitRequestId !== data.transitRequestId) {
            throw shuttleMovementConflictErrorForArrival({
              message: 'The shuttle transit is no longer available.',
              sessionId: data.sessionId,
              shuttleId: data.shuttleId,
              actorFleetGroupId: actorGroupId,
              dockings: session.get('shuttleDockings'),
              movement: transitSnapshot.exists ? transitSnapshot.data() : undefined,
              transitChain: transitChainSnapshot.exists ? transitChainSnapshot.data() : undefined,
            });
          }
          if (data.shuttleId === 'snn-press-shuttle' && session.get('pressEnabled') === false) {
            throw new HttpsError('permission-denied', 'The SNN Press station is disabled.');
          }
          if (typeof actorGroupId !== 'string' || actorGroupId !== transit.fleetGroupId) {
            throw new HttpsError('permission-denied', 'The shuttle holder no longer belongs to the transit fleet group.');
          }
        },
        revision: {
          current: controls?.[data.shuttleId]?.revision ?? -1,
          stale: () => {
            throw commandError('failed-precondition',
              'The shuttle arrival authority changed; refresh before completing arrival.', 'conflict');
          },
        },
      },
      fingerprint,
      label: 'shuttle arrival',
      createdAt: FieldValue.serverTimestamp(),
      isReply: (value): value is ShuttleArrivalReply =>
        isShuttleArrivalReply(value, data.sessionId, requestId, data.transitRequestId, data.shuttleId),
      receiptPath: `sessions/${data.sessionId}/shuttleArrivalReceipts/${data.transitRequestId}`,
      receiptWrite: 'create',
      receiptFields: {
        record: () => ({ eventId: proposedEventId }),
        replay: async (stored, replay) => {
          const eventId = stored.get('eventId');
          if (typeof eventId !== 'string' || !/^shuttle-arrival-[\w-]{36}$/.test(eventId)) {
            throw commandError('failed-precondition', 'This shuttle arrival has no replayable event.', 'conflict');
          }
          const eventSnapshot = await tx.get(db.doc(`sessions/${data.sessionId}/events/${eventId}`));
          const replayAuthority = authorityOf();
          if ((transitSnapshot.exists || transitChainSnapshot.exists) &&
              (!replayAuthority || replayAuthority.transit.transitRequestId !== data.transitRequestId ||
                replayAuthority.transit.revision !== replay.transitRevision)) {
            throw commandError('failed-precondition', 'The shuttle arrival chain is unavailable or stale.', 'conflict');
          }
          if (!eventSnapshot.exists || !isSafeArrivalEvent(eventSnapshot.data(), data.sessionId, requestId, data.shuttleId)) {
            throw commandError('failed-precondition', 'The shuttle arrival event is unavailable or unsafe.', 'conflict');
          }
        },
      },
      step: (): CommandStepResult<ShuttleArrivalReply> => {
        const transit = authorityOf()!.transit;
        const group = groupSnapshot?.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
        const roles = activeRoleIds(session);
        const activeVesselIds = session.get('activeVesselIds');
        const rawDockings = session.get('shuttleDockings');
        const phase = turnPhaseState(session.get('turnPhase'));
        const currentCycle = session.get('currentTurn');
        if (!group || group.id !== transit.fleetGroupId || !roles ||
            !Array.isArray(activeVesselIds) || activeVesselIds.length === 0 ||
            activeVesselIds.some((shipId) => typeof shipId !== 'string' || !isResourceShipId(shipId)) ||
            new Set(activeVesselIds).size !== activeVesselIds.length ||
            group.vesselIds.some((shipId) => !activeVesselIds.includes(shipId)) ||
            !Array.isArray(rawDockings) || !shuttleDockingsAreParked(rawDockings, activeVesselIds as string[]) ||
            !shuttleDockingsMatchActiveRoleOwnedSubset(roles, rawDockings as { shuttleId: string; shipId: string }[]) ||
            !controls?.[data.shuttleId] || !phase || !Number.isSafeInteger(currentCycle) ||
            currentCycle !== phase.turn || (currentCycle as number) < transit.cycle) {
          throw commandError('failed-precondition', 'The authoritative shuttle arrival state is unavailable.', 'conflict');
        }
        if (ordinaryAirspaceClosureWindow(phase) && phase.timerPause === undefined &&
            now >= Date.parse(phase.openAirspaceEndsAt)) {
          throw commandError(
            'failed-precondition',
            'The ordinary airspace deadline has passed. Wait for the live shuttle parking update.',
            'invalid-phase',
          );
        }
        // A destination that left the fleet's play during the transit takes no
        // docking (#598); the shuttle stays in transit for the holder to retarget.
        const closed = shipActionClosureRefusal(session.get('shipActionClosures'), transit.destinationShipId);
        if (closed) throw commandError('failed-precondition', closed, 'conflict');
        const dockings = rawDockings as { shuttleId: string; shipId: string; dockedAt: string }[];
        const visitLog = parseShuttleArrivalVisitLog(session.get('shuttleVisitLog'), dockings, activeVesselIds as string[]);
        if (!visitLog) {
          throw commandError('failed-precondition', 'The shuttle visit history is malformed.', 'conflict');
        }
        let arrival: ReturnType<typeof applyShuttleArrival>;
        try {
          arrival = applyShuttleArrival({
            actorUid: uid,
            expectedTransitRequestId: data.transitRequestId,
            expectedControlRevision: data.expectedControlRevision,
            currentCycle: currentCycle as number,
            transit,
            control: controls[data.shuttleId]!,
            group,
            activeRoleIds: roles,
            activeVesselIds: activeVesselIds as string[],
            dockings,
            visitLog,
            now,
          });
        } catch (cause) {
          throw commandError(
            'failed-precondition',
            cause instanceof Error ? cause.message : 'Shuttle arrival was rejected.',
            'conflict',
          );
        }
        const arrived: ShuttleArrivalReply = {
          status: 'arrived',
          sessionId: data.sessionId,
          requestId,
          transitRequestId: data.transitRequestId,
          shuttleId: data.shuttleId,
          hostShipId: arrival.result.hostShipId,
          arrivedAt: arrival.result.arrivedAt,
          transitRevision: arrival.result.transitRevision,
        };
        const event = buildPrivacySafeEventRecord({
          type: 'shuttle-arrival',
          envelope: {
            sessionId: data.sessionId,
            actorUid: uid,
            actorRoleId: null,
            turn: currentCycle,
            phase: 'active',
            requestId,
            revision: arrival.result.transitRevision + 1,
            serverTime: arrival.result.arrivedAt,
            visibility: EventVisibility.Member,
          },
          payload: {
            shuttleId: data.shuttleId,
            holderUid: uid,
            fleetGroupId: group.id,
            originShipId: transit.originShipId,
            destinationShipId: transit.destinationShipId,
          },
          createdAt: FieldValue.serverTimestamp(),
        });
        return { kind: 'commit', reply: arrived, writes: [
          { kind: 'update', reference: sessionRef, fields: {
            shuttleDockings: arrival.dockings,
            shuttleVisitLog: arrival.visitLog,
            updatedAt: FieldValue.serverTimestamp(),
          } },
          { kind: 'delete', reference: transitRef },
          { kind: 'delete', reference: transitChainRef },
          // The arrival event keeps its create semantics.
          { kind: 'create', reference: proposedEventRef, fields: event },
        ] };
      },
    });
    return outcome === 'replayed' ? { ...reply, status: 'replayed' as const } : reply;
  });
  });
}
