import { randomInt } from 'node:crypto';
import { FieldValue, getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { playerRecordMeets } from './actor';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, runCommandReceipt, type CommandStepResult } from './commandReceipt';
import { endeavourScientistAdmissionWording, requireShepherdGroupMember } from './endeavourScientistAuthority';
import { endeavourResearchTrack } from './endeavourResearch';
import { requireEndeavourScienceDeviceBuilt } from './endeavourScienceDevices';
import { parseWolfAgentDetectorState, reserveWolfAgentDetectorTest } from './endeavourWolfAgentDetector';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { readFleetParts, requireFleetPartAdmitted } from './fleetPartAdmission';
import { detectorReportedWolf } from './pc09SpecialistMechanics';
import { turnPhaseState } from './turnZero';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateRequest(raw: unknown): Readonly<{
  sessionId: string; requestId: string; expectedCycle: number; expectedRevision: number; targetUid: string;
}> {
  const fields = ['sessionId', 'requestId', 'expectedCycle', 'expectedRevision', 'targetUid'];
  if (!record(raw) || Object.keys(raw).length !== fields.length ||
      fields.some((field) => !Object.hasOwn(raw, field)) ||
      Object.keys(raw).some((field) => !fields.includes(field)) ||
      typeof raw.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(raw.sessionId) ||
      typeof raw.requestId !== 'string' || !/^[\w-]{1,128}$/.test(raw.requestId) ||
      typeof raw.targetUid !== 'string' || !/^[\w-]{1,128}$/.test(raw.targetUid) ||
      !Number.isSafeInteger(raw.expectedCycle) || (raw.expectedCycle as number) < 1 ||
      !Number.isSafeInteger(raw.expectedRevision) || (raw.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', 'Invalid Wolf Agent Detector test request.');
  }
  return raw as unknown as ReturnType<typeof validateRequest>;
}

function isSafeResult(value: unknown, request: ReturnType<typeof validateRequest>, uid: string): value is RecordValue {
  return record(value) &&
    Object.keys(value).sort().join(',') === [
      'cycle', 'investigatorUid', 'reportedWolf', 'requestId', 'revision', 'sessionId',
      'status', 'targetDisplayName', 'targetUid', 'type',
    ].sort().join(',') &&
    value.status === 'committed' && value.type === 'wolf-agent-detector-test' &&
    value.sessionId === request.sessionId && value.requestId === request.requestId &&
    value.investigatorUid === uid && value.targetUid === request.targetUid &&
    value.cycle === request.expectedCycle && value.revision === request.expectedRevision + 1 &&
    typeof value.targetDisplayName === 'string' && value.targetDisplayName.length > 0 &&
    typeof value.reportedWolf === 'boolean';
}

const DETECTOR_SCIENTIST_DENIAL = 'Only the current Shepherd Scientist can use the detector.';
const DETECTOR_HOLDER_DENIAL = 'The Scientist must hold the Endeavour.';

/** The module's actor denials in the detector's own wording, each permission-denied as before. */
const DETECTOR_ADMISSION_WORDING = endeavourScientistAdmissionWording({
  actor: DETECTOR_SCIENTIST_DENIAL,
  holder: DETECTOR_HOLDER_DENIAL,
});

/**
 * The uid holding Endeavour under the Scientist's control, the detector's declared console holder.
 * It reads the raw control entry rather than `endeavourScientistHolderUid`, which refuses a
 * malformed entry: the detector's admission stays as it was (see its open question in
 * actionAdmission.ts) until a ticket decides to change it.
 */
function detectorHolderUid(session: DocumentSnapshot): unknown {
  const controls = session.get('shuttleControl');
  const endeavour = record(controls) && record(controls.endeavour) ? controls.endeavour : undefined;
  return endeavour?.ownerRoleId === 'shepherd-scientist' ? endeavour.holderUid : undefined;
}

/**
 * The detector's checks beyond its declared actor path, before the receipt as
 * before: the Scientist's seat and console, fleet group, and the current cycle,
 * so a retry in another cycle is refused too.
 */
async function requireDetectorScientist(input: Readonly<{
  tx: Transaction;
  session: DocumentSnapshot;
  actor: DocumentSnapshot;
  sessionId: string;
  uid: string;
  expectedCycle: number;
}>): Promise<void> {
  const { tx, session, actor, sessionId, uid } = input;
  if (actor.get('replacementStatus') != null ||
      actor.get('assignedRoleId') !== 'shepherd-scientist' ||
      actor.get('activeConsoleRoleId') !== 'shepherd-scientist') {
    throw new HttpsError('permission-denied', DETECTOR_SCIENTIST_DENIAL);
  }
  const groupId = actor.get('fleetGroupId');
  const activeVessels = session.get('activeVesselIds');
  if (typeof groupId !== 'string' || !Array.isArray(activeVessels) || !activeVessels.includes('shepherd')) {
    throw new HttpsError('failed-precondition', 'The current Shepherd fleet state is unavailable.');
  }
  await requireShepherdGroupMember({
    tx, sessionId, groupId, uid, denial: 'The Scientist is outside the current Shepherd group.',
  });
  const currentTurn = session.get('currentTurn');
  if (session.get('phase') !== 'active' || !Number.isSafeInteger(currentTurn) ||
      currentTurn !== input.expectedCycle) {
    throw new HttpsError('failed-precondition', 'This detector request belongs to another cycle.');
  }
}

/**
 * Perform one private, server-randomized detector test. The hidden truth and
 * accuracy roll are recorded in a server-only audit document, separate from
 * the private report projection returned to the current Scientist.
 */
// Built at module load, before index.ts calls setGlobalOptions: the shared
// instance cap and App Check enforcement are passed explicitly (server review 12).
export const runWolfAgentDetectorTest = onCall<{
  sessionId?: unknown; requestId?: unknown; expectedCycle?: unknown;
  expectedRevision?: unknown; targetUid?: unknown;
}>(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const uid = commandCallerUid(request.auth, 'Sign in before testing the Wolf Agent Detector.');
  const command = validateRequest(request.data);
  if (command.targetUid === uid) throw new HttpsError('invalid-argument', 'Choose another player to test.');
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const targetRef = db.doc(`sessions/${command.sessionId}/players/${command.targetUid}`);
  const targetSecretRef = db.doc(`sessions/${command.sessionId}/secrets/loyalty-${command.targetUid}`);
  const researchRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourResearch`);
  const constructionRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourScienceDevices`);
  const stateRef = db.doc(`sessions/${command.sessionId}/wolfAgentDetectorStates/${uid}`);
  const reportRef = db.doc(`sessions/${command.sessionId}/wolfAgentDetectorReports/${uid}`);
  const auditRef = db.doc(`sessions/${command.sessionId}/wolfAgentDetectorAudits/${command.requestId}`);
  const fingerprint: CommandFingerprint = {
    action: 'wolf-agent-detector-test', sessionId: command.sessionId, requestId: command.requestId,
    actorUid: uid, instanceId: null, expectedRevision: command.expectedRevision,
    payload: { expectedCycle: command.expectedCycle, targetUid: command.targetUid },
  };
  let accuracyRoll: number | undefined;

  return db.runTransaction(async (tx) => {
    const [session, actor, target, secret, research, construction, state] = await Promise.all([
      tx.get(sessionRef), tx.get(actorRef), tx.get(targetRef), tx.get(targetSecretRef),
      tx.get(researchRef), tx.get(constructionRef), tx.get(stateRef),
    ]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const fleetParts = await readFleetParts(tx, command.sessionId, session);
    const currentTurn = session.get('currentTurn') as number;
    const researchProgress = research.exists ? research.data() : {};
    const stateData = state.exists ? state.data() : undefined;
    const targetName = target.get('displayName');
    const payload = secret.get('payload');
    const reserve = () => {
      try {
        return reserveWolfAgentDetectorTest({
          progress: researchProgress,
          state: stateData,
          expectedRevision: command.expectedRevision,
          cycle: currentTurn,
        });
      } catch (cause) {
        throw new HttpsError('failed-precondition', cause instanceof Error ? cause.message : 'Detector test failed.');
      }
    };

    const outcome = await runCommandReceipt<RecordValue>(tx, db, {
      admission: {
        action: 'runWolfAgentDetectorTest',
        actor: { uid, player: actor, consoleHolderUid: detectorHolderUid(session), now: new Date() },
        denialWording: DETECTOR_ADMISSION_WORDING,
        authorize: () => requireDetectorScientist({
          tx, session, actor, sessionId: command.sessionId, uid, expectedCycle: command.expectedCycle,
        }),
        preconditions: () => {
          // #679 round 13: a Detector test pauses with the fleet for a pursuit emergency, as the
          // other Endeavour writers do. A replay skips this, so a test committed before still replays.
          requirePursuitEmergencyWindowAbsent(session);
          try {
            requireEndeavourScienceDeviceBuilt(construction.exists ? construction.data() : undefined, 'wolf-agent-detector');
          } catch (cause) {
            throw new HttpsError('failed-precondition',
              cause instanceof Error ? cause.message : 'Build the Wolf Agent Detector before testing.');
          }
          try {
            if (!endeavourResearchTrack(researchProgress, 'wolf-agent-detector').complete) {
              throw new Error('Complete the Wolf Agent Detector research before testing.');
            }
          } catch (cause) {
            throw new HttpsError('failed-precondition',
              cause instanceof Error ? cause.message : 'Detector research is unavailable.');
          }
          const phase = turnPhaseState(session.get('turnPhase'));
          if (!phase || phase.turn !== currentTurn || phase.airspace.state !== 'restricted' || phase.timerPause ||
              Date.now() >= Date.parse(phase.teamPhaseEndsAt)) {
            throw new HttpsError('failed-precondition', 'Detector tests are available only during the current Team Phase.');
          }
          const visibleTo = secret.get('visibleToUids');
          if (!playerRecordMeets(['active-player'], target, new Date()) || typeof targetName !== 'string' ||
              !targetName.trim() || targetName.trim().length > 40 || !Array.isArray(visibleTo) ||
              visibleTo.length !== 1 || visibleTo[0] !== command.targetUid || !record(payload) ||
              payload.type !== 'loyalty' || typeof payload.kind !== 'string') {
            throw new HttpsError('failed-precondition', 'That target has no current private loyalty record.');
          }
          // #647: the Scientist tests only a player in their own part of a split fleet.
          requireFleetPartAdmitted(fleetParts, { playerUid: uid }, { playerUids: [command.targetUid] });
        },
        revision: {
          current: parseWolfAgentDetectorState(stateData)?.revision ?? -1,
          // The reservation refuses a detector revision that moved on, after its own checks, as before.
          stale: () => {
            reserve();
            throw new Error('A Wolf Agent Detector test reserved at a revision that moved on.');
          },
        },
      },
      fingerprint,
      label: 'Wolf Agent Detector test',
      createdAt: FieldValue.serverTimestamp(),
      isReply: (value): value is RecordValue => isSafeResult(value, command, uid),
      step: (): CommandStepResult<RecordValue> => {
        const reservation = reserve();
        const loyalty = payload as RecordValue;
        const actualWolf = loyalty.kind === 'wolf-agent' || loyalty.kind === 'wolf-cult';
        accuracyRoll ??= randomInt(1, 6);
        let reportedWolf: boolean;
        try {
          reportedWolf = detectorReportedWolf(actualWolf, accuracyRoll);
        } catch (cause) {
          throw new HttpsError('failed-precondition', cause instanceof Error ? cause.message : 'Detector test failed.');
        }
        const result = {
          status: 'committed' as const,
          type: 'wolf-agent-detector-test' as const,
          sessionId: command.sessionId,
          requestId: command.requestId,
          cycle: currentTurn,
          revision: reservation.state.revision,
          investigatorUid: uid,
          targetUid: command.targetUid,
          targetDisplayName: (targetName as string).trim(),
          reportedWolf,
        };
        return {
          kind: 'commit',
          reply: result,
          writes: [
            { kind: 'set', reference: stateRef, fields: { ...reservation.state } },
            {
              kind: 'set', reference: reportRef,
              fields: { ...result, visibleToUids: [uid], updatedAt: FieldValue.serverTimestamp() },
            },
            {
              kind: 'set', reference: auditRef, fields: {
                type: 'wolf-agent-detector-audit', sessionId: command.sessionId,
                requestId: command.requestId, cycle: currentTurn, revision: reservation.state.revision,
                investigatorUid: uid, targetUid: command.targetUid, targetLoyaltyKind: loyalty.kind,
                actualWolf, reportedWolf, accuracyRoll, accurate: accuracyRoll <= 4,
                createdAt: FieldValue.serverTimestamp(),
              },
            },
          ],
        };
      },
    });
    return outcome.reply;
  });
});
