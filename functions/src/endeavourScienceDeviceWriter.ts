import { FieldValue, getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { decideActionAuthorization } from './actionMetadata';
import {
  endeavourControlRevision,
  endeavourScientistAdmissionWording,
  endeavourScientistHolderUid,
  requireEndeavourScientist,
} from './endeavourScientistAuthority';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, REFUSE_LEGACY_REQUEST_IDS, runCommandReceipt, type CommandStepResult } from './commandReceipt';
import { parseEndeavourEcmDeviceState } from './endeavourEcmDevice';
import { endeavourScienceDeviceBuildCost, parseEndeavourScienceDevicesState,
  resolveEndeavourScienceDeviceBuild, type EndeavourScienceDeviceId } from './endeavourScienceDevices';
import { isEndeavourScienceDeviceBuildCost } from './endeavourScienceDeviceCosts';
import { parseEndeavourResearchCadenceState } from './endeavourResearchCadence';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { turnPhaseState } from './turnZero';
import { serviceRechargeResourceState } from './serviceShuttleRecharge';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { withVesselStateRevisions } from './vesselStateRevisions';

type Fields = Record<string, unknown>;
type BuildCommand = Readonly<{
  sessionId: string;
  requestId: string;
  expectedCycle: number;
  expectedControlRevision: number;
  expectedResearchRevision: number;
  expectedDeviceRevision: number;
  deviceId: EndeavourScienceDeviceId;
}>;

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype;
}

function counter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

const COMMAND_FIELDS = [
  'sessionId', 'requestId', 'expectedCycle', 'expectedControlRevision', 'expectedResearchRevision',
  'expectedDeviceRevision', 'deviceId',
];

function commandFor(value: unknown): BuildCommand {
  if (!record(value) || Object.keys(value).length !== COMMAND_FIELDS.length ||
      COMMAND_FIELDS.some((key) => !Object.hasOwn(value, key)) ||
      Object.keys(value).some((key) => !COMMAND_FIELDS.includes(key)) ||
      typeof value.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(value.sessionId) ||
      typeof value.requestId !== 'string' || !/^[\w-]{1,128}$/.test(value.requestId) ||
      !counter(value.expectedCycle) || value.expectedCycle < 1 ||
      !counter(value.expectedControlRevision) || !counter(value.expectedResearchRevision) ||
      value.expectedResearchRevision >= Number.MAX_SAFE_INTEGER || !counter(value.expectedDeviceRevision) ||
      value.expectedDeviceRevision > 2 ||
      (value.deviceId !== 'ecm-device' && value.deviceId !== 'wolf-agent-detector')) {
    throw new HttpsError('invalid-argument', 'Invalid Endeavour science device purchase.');
  }
  return value as BuildCommand;
}

const DEVICE_SCIENTIST_DENIAL = 'Only the current connected Shepherd Scientist may build science devices.';
const DEVICE_SCIENTIST_DENIALS = Object.freeze({
  actor: DEVICE_SCIENTIST_DENIAL,
  escaping: DEVICE_SCIENTIST_DENIAL,
  roster: 'The Shepherd Scientist role is unavailable.',
  holder: 'The current Scientist must hold Endeavour.',
  fleetState: 'The authoritative Shepherd fleet state is unavailable.',
  group: 'The Scientist is outside the current Shepherd group.',
});

/** Device builds also refuse a pending replacement and a different selected console. */
function deviceBuilderRecord(actor: DocumentSnapshot): boolean {
  return actor.get('replacementStatus') == null &&
    (actor.get('activeConsoleRoleId') == null || actor.get('activeConsoleRoleId') === 'shepherd-scientist');
}

async function requireScientist(
  tx: Transaction,
  session: DocumentSnapshot,
  actor: DocumentSnapshot,
  sessionId: string,
  uid: string,
): Promise<number> {
  const { controlRevision } = await requireEndeavourScientist({
    tx, session, actor, sessionId, uid, denials: DEVICE_SCIENTIST_DENIALS, actorAlsoRequires: deviceBuilderRecord,
  });
  return controlRevision;
}

function fingerprintFor(uid: string, command: BuildCommand): CommandFingerprint {
  return {
    action: 'endeavour-science-device-build', sessionId: command.sessionId, requestId: command.requestId,
    actorUid: uid, instanceId: null, expectedRevision: command.expectedDeviceRevision,
    payload: {
      expectedCycle: command.expectedCycle, expectedControlRevision: command.expectedControlRevision,
      expectedResearchRevision: command.expectedResearchRevision, deviceId: command.deviceId,
    },
  };
}

function safeCommittedResult(value: unknown, command: BuildCommand): value is Fields {
  const fields = [
    'status', 'sessionId', 'requestId', 'cycle', 'deviceId', 'deviceRevision', 'built', 'materialCost',
    'shepherdMaterials',
  ];
  if (!record(value) || Object.keys(value).length !== fields.length ||
      fields.some((field) => !Object.hasOwn(value, field)) ||
      Object.keys(value).some((field) => !fields.includes(field)) ||
      value.status !== 'committed' || value.sessionId !== command.sessionId || value.requestId !== command.requestId ||
      value.cycle !== command.expectedCycle || value.deviceId !== command.deviceId || value.built !== true ||
      value.deviceRevision !== command.expectedDeviceRevision + 1 || !counter(value.shepherdMaterials) ||
      !counter(value.materialCost)) return false;
  return isEndeavourScienceDeviceBuildCost(command.deviceId, value.materialCost);
}

/** The construction state a purchase builds on: an older used ECM Device counts as built. */
function constructionForBuild(construction: DocumentSnapshot, ecm: DocumentSnapshot) {
  const constructionState = parseEndeavourScienceDevicesState(construction.exists ? construction.data() : undefined);
  const ecmState = parseEndeavourEcmDeviceState(ecm.exists ? ecm.data() : undefined);
  const legacyUsedEcm = !construction.exists && ecmState?.status === 'used';
  const state = legacyUsedEcm ? { revision: 1, ecmBuilt: true, detectorBuilt: false } : constructionState;
  return { constructionState, ecmState, legacyUsedEcm, state };
}

/** Charge the printed construction price and persist Built in one private transaction. */
export const buildEndeavourScienceDevice = onCall<Fields>(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const uid = commandCallerUid(request.auth, 'Sign in before purchasing an Endeavour science device.');
  const command = commandFor(request.data);
  const fingerprint = fingerprintFor(uid, command);
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const researchRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourResearch`);
  const cadenceRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourResearchCadence`);
  const constructionRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourScienceDevices`);
  const ecmRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourEcmDevice`);
  const auditPath = `sessions/${command.sessionId}/endeavourScienceDeviceAudits/${command.requestId}`;
  const auditRef = db.doc(auditPath);

  return db.runTransaction(async (tx) => {
    const [session, actor, research, cadenceSnapshot, construction, ecm, audit] = await Promise.all([
      tx.get(sessionRef), tx.get(actorRef), tx.get(researchRef), tx.get(cadenceRef), tx.get(constructionRef),
      tx.get(ecmRef), tx.get(auditRef),
    ]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const cadence = parseEndeavourResearchCadenceState(cadenceSnapshot.exists ? cadenceSnapshot.data() : undefined);
    const build = constructionForBuild(construction, ecm);
    const progress = research.exists ? research.data() : {};
    const researchOrControlChanged = (): never => {
      throw new HttpsError('failed-precondition', 'Endeavour research or control changed; refresh before purchasing.');
    };
    // The material and device checks, then the printed quote, as before.
    const purchase = () => {
      const resources = serviceRechargeResourceState(session.get('shipResources'), 'shepherd');
      const { constructionState, ecmState, legacyUsedEcm } = build;
      if (!resources || !constructionState || !ecmState ||
          (ecmState.status === 'used' && !constructionState.ecmBuilt && !legacyUsedEcm) ||
          (command.deviceId === 'ecm-device' && ecmState.status === 'used')) {
        throw new HttpsError('failed-precondition', 'The current Shepherd device or material state is unavailable.');
      }
      try {
        const built = resolveEndeavourScienceDeviceBuild({
          state: build.state,
          progress,
          deviceId: command.deviceId,
          expectedRevision: command.expectedDeviceRevision,
          shepherdMaterials: resources.materials,
        });
        const materialCost = endeavourScienceDeviceBuildCost(progress, command.deviceId);
        if (materialCost === null || materialCost !== built.materialCost) {
          throw new Error('The printed science device construction quote changed.');
        }
        return { built, resources };
      } catch (cause) {
        if (cause instanceof HttpsError) throw cause;
        throw new HttpsError('failed-precondition',
          cause instanceof Error ? cause.message : 'Science device purchase was rejected.');
      }
    };

    const outcome = await runCommandReceipt<Fields>(tx, db, {
      admission: {
        action: 'buildEndeavourScienceDevice',
        actor: { uid, player: actor, consoleHolderUid: endeavourScientistHolderUid(session), now: new Date() },
        denialWording: endeavourScientistAdmissionWording(DEVICE_SCIENTIST_DENIALS),
        // As before, the whole Scientist check, escape included (permission-denied), before the receipt.
        authorize: async () => {
          await requireScientist(tx, session, actor, command.sessionId, uid);
        },
        preconditions: () => {
          if (actor.get('activeConsoleRoleId') !== 'shepherd-scientist') {
            throw new HttpsError('permission-denied',
              'Select the Shepherd Scientist console before building science devices.');
          }
          requirePursuitEmergencyWindowAbsent(session);
          if (session.get('phase') !== 'active') {
            throw new HttpsError('failed-precondition',
              'Endeavour science devices are available only during active gameplay.');
          }
          const cycle = session.get('currentTurn');
          const phase = turnPhaseState(session.get('turnPhase'));
          const authorization = decideActionAuthorization({
            action: 'research', actorScope: 'player', turnPhase: session.get('turnPhase'),
          });
          const deadline = phase ? Date.parse(phase.teamPhaseEndsAt) : NaN;
          if (!authorization.allowed || !phase || phase.turn !== cycle || cycle !== command.expectedCycle ||
              phase.airspace.state !== 'restricted' || phase.timerPause !== undefined ||
              !Number.isFinite(deadline) || Date.now() >= deadline) {
            throw new HttpsError('failed-precondition', 'Science device purchases require the current live Team Phase.');
          }
          if (!cadence || cadence.cycle > command.expectedCycle) researchOrControlChanged();
        },
        revision: {
          // Research, then control, then the device, in their original order.
          expected: command.expectedResearchRevision,
          current: cadence?.revision ?? -1,
          stale: researchOrControlChanged,
          fields: {
            expectedControlRevision: {
              expected: command.expectedControlRevision,
              current: endeavourControlRevision(session),
            },
            expectedDeviceRevision: {
              expected: command.expectedDeviceRevision,
              current: build.state ? parseEndeavourScienceDevicesState(build.state)?.revision : undefined,
              // The purchase refuses a construction revision that moved on, after its own checks.
              stale: () => {
                purchase();
                throw new Error('A science device purchase resolved at a construction revision that moved on.');
              },
            },
          },
        },
      },
      fingerprint,
      label: 'science device',
      createdAt: FieldValue.serverTimestamp(),
      isReply: (value): value is Fields => safeCommittedResult(value, command),
      legacyRequestIds: REFUSE_LEGACY_REQUEST_IDS,
      unboundRecords: [auditPath],
      receiptFields: {
        replay: (_stored, result) => {
          if (!audit.exists || audit.get('deviceId') !== command.deviceId ||
              audit.get('requestId') !== command.requestId || audit.get('actorUid') !== uid ||
              audit.get('materialCost') !== result.materialCost ||
              audit.get('materialsAfter') !== result.shepherdMaterials) {
            throw new HttpsError('failed-precondition', 'This science device request has no safe replay result.');
          }
        },
      },
      replayed: (result) => ({ ...result, status: 'replayed' }),
      step: (): CommandStepResult<Fields> => {
        const { built, resources } = purchase();
        const result = {
          status: 'committed' as const, sessionId: command.sessionId, requestId: command.requestId,
          cycle: command.expectedCycle, deviceId: command.deviceId, deviceRevision: built.state.revision,
          built: true as const, materialCost: built.materialCost, shepherdMaterials: built.shepherdMaterials,
        };
        return {
          kind: 'commit',
          reply: result,
          writes: [
            {
              kind: 'update', reference: sessionRef, fields: withVesselStateRevisions(session, {
                'shipResources.shepherd.materials': built.shepherdMaterials,
                updatedAt: FieldValue.serverTimestamp(),
              }),
            },
            { kind: 'set', reference: constructionRef, fields: { ...built.state } },
            {
              kind: 'set', reference: auditRef, fields: {
                type: 'endeavour-science-device-built', sourceId: 'endeavour-printed-device-purchase',
                requestId: command.requestId, actorUid: uid, cycle: command.expectedCycle, deviceId: command.deviceId,
                researchRevision: cadence!.revision, deviceRevision: built.state.revision,
                materialCost: built.materialCost, materialsBefore: resources.materials,
                materialsAfter: built.shepherdMaterials,
                before: construction.exists ? construction.data() : build.state,
                after: built.state, createdAt: FieldValue.serverTimestamp(),
              },
            },
          ],
        };
      },
    });
    return outcome.reply;
  });
});
