import { FieldValue, getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { decideActionAuthorization } from './actionMetadata';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, REFUSE_LEGACY_REQUEST_IDS, runCommandReceipt, type CommandStepResult } from './commandReceipt';
import {
  ENDEAVOUR_RESEARCH_TRACKS,
  endeavourResearchTrack,
  type EndeavourResearchTrackId,
} from './endeavourResearch';
import {
  parseEndeavourResearchCadenceState,
  resolveEndeavourResearchChoice,
  type EndeavourResearchCadenceState,
  type EndeavourResearchFunding,
} from './endeavourResearchCadence';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { requireSignedInUid } from './actor';
import {
  endeavourControlRevision,
  endeavourScientistAdmissionWording,
  endeavourScientistHolderUid,
  requireEndeavourScientist,
} from './endeavourScientistAuthority';
import { turnPhaseState } from './turnZero';
import { serviceRechargeResourceState } from './serviceShuttleRecharge';
import { parseEndeavourFieldUpgradeState } from './endeavourFieldUpgrades';
import { parseEndeavourEcmDeviceState } from './endeavourEcmDevice';
import { endeavourScienceDeviceBuildCost, parseEndeavourScienceDevicesState } from './endeavourScienceDevices';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { withVesselStateRevisions } from './vesselStateRevisions';

type RecordValue = Record<string, unknown>;

export type EndeavourResearchWriterCommand = Readonly<{
  sessionId: string;
  requestId: string;
  expectedControlRevision: number;
  expectedResearchRevision: number;
  expectedCycle: number;
  trackId: EndeavourResearchTrackId;
  funding: EndeavourResearchFunding;
}>;

export type EndeavourResearchWriterReply = Readonly<{
  status: 'committed' | 'replayed';
  sessionId: string;
  requestId: string;
  cycle: number;
  researchRevision: number;
  trackId: EndeavourResearchTrackId;
  funding: EndeavourResearchFunding;
  oreCost: 0 | 5;
  previousMaterialCost: number;
  currentMaterialCost: number | null;
  shepherdOre: number;
  progress: Readonly<Record<string, number>>;
  cadence: EndeavourResearchCadenceState;
}>;

export type EndeavourResearchStaleReply = Readonly<{
  status: 'stale';
  sessionId: string;
  requestId: string;
  trackId: EndeavourResearchTrackId;
  funding: EndeavourResearchFunding;
  expected: Readonly<{ cycle: number; controlRevision: number; researchRevision: number }>;
  current: Readonly<{ cycle: number; controlRevision: number; researchRevision: number }>;
}>;

type EndeavourResearchWriterFingerprint = CommandFingerprint & Readonly<{
  action: 'endeavour-research';
  sessionId: string;
  expectedRevision: number;
  payload: Readonly<{
    expectedControlRevision: number;
    expectedCycle: number;
    trackId: EndeavourResearchTrackId;
    funding: EndeavourResearchFunding;
  }>;
}>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isTrackId(value: unknown): value is EndeavourResearchTrackId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ENDEAVOUR_RESEARCH_TRACKS, value);
}

const UNAUTHENTICATED_MESSAGE = 'Sign in before resolving Endeavour research.';

function validateCommand(raw: unknown): EndeavourResearchWriterCommand {
  const fields = [
    'sessionId', 'requestId', 'expectedControlRevision', 'expectedResearchRevision',
    'expectedCycle', 'trackId', 'funding',
  ];
  if (!isRecord(raw) || Object.keys(raw).length !== fields.length ||
      fields.some((field) => !Object.prototype.hasOwnProperty.call(raw, field)) ||
      Object.keys(raw).some((field) => !fields.includes(field)) ||
      typeof raw.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(raw.sessionId) ||
      typeof raw.requestId !== 'string' || !/^[\w-]{1,128}$/.test(raw.requestId) ||
      !isSafeCounter(raw.expectedControlRevision) ||
      !isSafeCounter(raw.expectedResearchRevision) || raw.expectedResearchRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(raw.expectedCycle) || (raw.expectedCycle as number) < 1 ||
      !isTrackId(raw.trackId) || (raw.funding !== 'standard' && raw.funding !== 'shepherd-ore')) {
    throw new HttpsError('invalid-argument', 'Invalid Endeavour research request.');
  }
  return {
    sessionId: raw.sessionId,
    requestId: raw.requestId,
    expectedControlRevision: raw.expectedControlRevision,
    expectedResearchRevision: raw.expectedResearchRevision,
    expectedCycle: raw.expectedCycle as number,
    trackId: raw.trackId,
    funding: raw.funding,
  };
}

function validateReadRequest(raw: unknown): string {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 ||
      typeof raw.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(raw.sessionId)) {
    throw new HttpsError('invalid-argument', 'Invalid Endeavour research workspace request.');
  }
  return raw.sessionId;
}

function fingerprintFor(
  uid: string,
  command: EndeavourResearchWriterCommand,
): EndeavourResearchWriterFingerprint {
  return {
    action: 'endeavour-research',
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid: uid,
    instanceId: null,
    expectedRevision: command.expectedResearchRevision,
    payload: {
      expectedControlRevision: command.expectedControlRevision,
      expectedCycle: command.expectedCycle,
      trackId: command.trackId,
      funding: command.funding,
    },
  };
}

function isResearchProgress(value: unknown): value is Readonly<Record<string, number>> {
  if (!isRecord(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  try {
    for (const trackId of Object.keys(ENDEAVOUR_RESEARCH_TRACKS) as EndeavourResearchTrackId[]) {
      endeavourResearchTrack(value, trackId);
    }
    return true;
  } catch {
    return false;
  }
}

function isWriterReply(
  value: unknown,
  fingerprint: EndeavourResearchWriterFingerprint,
): value is EndeavourResearchWriterReply {
  if (!isRecord(value)) return false;
  const fields = [
    'status', 'sessionId', 'requestId', 'cycle', 'researchRevision', 'trackId', 'funding',
    'oreCost', 'previousMaterialCost', 'currentMaterialCost', 'shepherdOre', 'progress', 'cadence',
  ];
  if (Object.keys(value).length !== fields.length || fields.some((field) => !Object.hasOwn(value, field)) ||
      Object.keys(value).some((field) => !fields.includes(field)) ||
      value.status !== 'committed' || value.sessionId !== fingerprint.sessionId ||
      value.requestId !== fingerprint.requestId || value.cycle !== fingerprint.payload.expectedCycle ||
      value.researchRevision !== fingerprint.expectedRevision! + 1 ||
      value.trackId !== fingerprint.payload.trackId || value.funding !== fingerprint.payload.funding ||
      value.oreCost !== (fingerprint.payload.funding === 'standard' ? 0 : 5) ||
      !isSafeCounter(value.previousMaterialCost) ||
      (value.currentMaterialCost !== null && !isSafeCounter(value.currentMaterialCost)) ||
      !isSafeCounter(value.shepherdOre) || !isResearchProgress(value.progress)) return false;
  const cadence = parseEndeavourResearchCadenceState(value.cadence);
  if (!cadence || cadence.cycle !== value.cycle || cadence.revision !== value.researchRevision ||
      cadence.choices.at(-1)?.trackId !== value.trackId || cadence.choices.at(-1)?.funding !== value.funding) {
    return false;
  }
  const track = endeavourResearchTrack(value.progress, fingerprint.payload.trackId);
  const expectedPreviousCost = ENDEAVOUR_RESEARCH_TRACKS[fingerprint.payload.trackId].materialCosts[track.crossedBoxes - 1];
  return expectedPreviousCost !== undefined && value.previousMaterialCost === expectedPreviousCost &&
    value.currentMaterialCost === track.currentMaterialCost;
}

const RESEARCH_SCIENTIST_DENIALS = Object.freeze({
  actor: 'Only the current connected Shepherd Scientist may resolve Endeavour research.',
  escaping: 'An active Shepherd Scientist aboard a ship is required.',
  roster: 'The Shepherd Scientist role is not active in this session.',
  holder: 'Only the current Endeavour holder may resolve research.',
  fleetState: 'The authoritative Shepherd research state is unavailable.',
  group: 'The Scientist is outside the current Shepherd fleet group.',
});

async function requireCurrentScientist(
  tx: Transaction,
  session: DocumentSnapshot,
  actor: DocumentSnapshot,
  sessionId: string,
  uid: string,
): Promise<Readonly<{ controlRevision: number; shepherdOre: number; shepherdMaterials: number }>> {
  const { controlRevision } = await requireEndeavourScientist({
    tx, session, actor, sessionId, uid, denials: RESEARCH_SCIENTIST_DENIALS,
  });
  const resources = serviceRechargeResourceState(session.get('shipResources'), 'shepherd');
  if (!resources) throw new HttpsError('failed-precondition', 'The authoritative Shepherd ore inventory is unavailable.');
  return { controlRevision, shepherdOre: resources.ore, shepherdMaterials: resources.materials };
}

function researchTracks(progress: unknown) {
  if (!isResearchProgress(progress)) {
    throw new HttpsError('failed-precondition', 'The private Endeavour research state is malformed.');
  }
  return Object.keys(ENDEAVOUR_RESEARCH_TRACKS).map((trackId) =>
    endeavourResearchTrack(progress, trackId as EndeavourResearchTrackId));
}

function readPrivateState(
  sessionId: string,
  session: DocumentSnapshot,
  research: DocumentSnapshot,
  cadenceSnapshot: DocumentSnapshot,
  fieldUpgradeSnapshot: DocumentSnapshot,
  constructionSnapshot: DocumentSnapshot,
  ecmSnapshot: DocumentSnapshot,
  shepherdOre: number,
  shepherdMaterials: number,
) {
  const cycle = session.get('currentTurn');
  const turnPhase = turnPhaseState(session.get('turnPhase'));
  if (!Number.isSafeInteger(cycle) || (cycle as number) < 1 || !turnPhase || turnPhase.turn !== cycle) {
    throw new HttpsError('failed-precondition', 'The current research cycle is unavailable.');
  }
  const progress = research.exists ? research.data() : {};
  const cadence = parseEndeavourResearchCadenceState(
    cadenceSnapshot.exists ? cadenceSnapshot.data() : undefined,
  );
  if (!cadence || cadence.cycle > (cycle as number)) {
    throw new HttpsError('failed-precondition', 'The private Endeavour research cadence is malformed.');
  }
  const projectedCadence = cadence.cycle === cycle
    ? cadence
    : Object.freeze({ cycle: cycle as number, revision: cadence.revision, choices: Object.freeze([]) });
  const fieldUpgrades = parseEndeavourFieldUpgradeState(
    fieldUpgradeSnapshot.exists ? fieldUpgradeSnapshot.data() : undefined,
  );
  if (!fieldUpgrades || fieldUpgrades.cycle > (cycle as number)) {
    throw new HttpsError('failed-precondition', 'The private Endeavour field-upgrade state is malformed.');
  }
  const construction = parseEndeavourScienceDevicesState(
    constructionSnapshot.exists ? constructionSnapshot.data() : undefined,
  );
  const ecm = parseEndeavourEcmDeviceState(ecmSnapshot.exists ? ecmSnapshot.data() : undefined);
  if (!construction || !ecm) {
    throw new HttpsError('failed-precondition', 'The private Endeavour science device state is malformed.');
  }
  const legacyUsedEcm = !constructionSnapshot.exists && ecm.status === 'used';
  if (ecm.status === 'used' && !construction.ecmBuilt && !legacyUsedEcm) {
    throw new HttpsError('failed-precondition', 'The private Endeavour science device state is inconsistent.');
  }
  const ecmBuilt = construction.ecmBuilt || legacyUsedEcm;
  let buildCosts: Readonly<Record<'ecm-device' | 'wolf-agent-detector', number | null>>;
  try {
    const ecmTrack = endeavourResearchTrack(progress, 'ecm-device');
    buildCosts = {
      'ecm-device': ecmBuilt && ecmTrack.complete
        ? null
        : endeavourScienceDeviceBuildCost(progress, 'ecm-device'),
      'wolf-agent-detector': endeavourScienceDeviceBuildCost(progress, 'wolf-agent-detector'),
    };
  } catch {
    throw new HttpsError('failed-precondition', 'The private Endeavour research state is malformed.');
  }
  return {
    status: 'ready' as const,
    sessionId,
    cycle: cycle as number,
    researchRevision: cadence.revision,
    cadence: projectedCadence,
    progress: isResearchProgress(progress) ? progress : (() => {
      throw new HttpsError('failed-precondition', 'The private Endeavour research state is malformed.');
    })(),
    tracks: researchTracks(progress),
    shepherdOre,
    scienceDevices: Object.freeze({
      revision: Number(ecmBuilt) + Number(construction.detectorBuilt),
      ecmBuilt,
      detectorBuilt: construction.detectorBuilt,
      ecmUsed: ecm.status === 'used',
      shepherdMaterials,
      buildCosts: Object.freeze(buildCosts),
    }),
    fieldUpgradeState: Object.freeze({
      upgradeRevision: fieldUpgrades.revision,
      targetsUsedThisCycle: fieldUpgrades.cycle === cycle ? fieldUpgrades.targets.length : 0,
    }),
  };
}

export const readEndeavourResearchWorkspace = onCall<{ sessionId?: unknown }>(
  CALLABLE_RUNTIME_OPTIONS,
  async (request) => {
    const uid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const sessionId = validateReadRequest(request.data);
    const db = getFirestore();
    const sessionRef = db.doc(`sessions/${sessionId}`);
    const actorRef = db.doc(`sessions/${sessionId}/players/${uid}`);
    const researchRef = db.doc(`sessions/${sessionId}/serverState/endeavourResearch`);
    const cadenceRef = db.doc(`sessions/${sessionId}/serverState/endeavourResearchCadence`);
    const fieldUpgradeRef = db.doc(`sessions/${sessionId}/serverState/endeavourFieldUpgrades`);
    const constructionRef = db.doc(`sessions/${sessionId}/serverState/endeavourScienceDevices`);
    const ecmRef = db.doc(`sessions/${sessionId}/serverState/endeavourEcmDevice`);
    return db.runTransaction(async (tx) => {
      const [session, actor, research, cadence, fieldUpgrades, construction, ecm] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(researchRef), tx.get(cadenceRef), tx.get(fieldUpgradeRef),
        tx.get(constructionRef), tx.get(ecmRef),
      ]);
      if (!session.exists) throw new HttpsError('not-found', 'No such session.');
      // #660: the Scientist is authorized before the phase is read, so a non-member learns nothing about it.
      const authority = await requireCurrentScientist(tx, session, actor, sessionId, uid);
      if (session.get('phase') !== 'active') {
        throw new HttpsError('failed-precondition', 'Endeavour research is available only during active gameplay.');
      }
      return readPrivateState(sessionId, session, research, cadence, fieldUpgrades, construction, ecm,
        authority.shepherdOre, authority.shepherdMaterials);
    });
  },
);

export const advanceEndeavourResearchTrack = onCall<{
  sessionId?: unknown;
  requestId?: unknown;
  expectedControlRevision?: unknown;
  expectedResearchRevision?: unknown;
  expectedCycle?: unknown;
  trackId?: unknown;
  funding?: unknown;
}>(
  CALLABLE_RUNTIME_OPTIONS,
  async (request) => {
    const uid = commandCallerUid(request.auth, UNAUTHENTICATED_MESSAGE);
    const command = validateCommand(request.data);
    const fingerprint = fingerprintFor(uid, command);
    const db = getFirestore();
    const sessionRef = db.doc(`sessions/${command.sessionId}`);
    const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
    const researchRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourResearch`);
    const cadenceRef = db.doc(`sessions/${command.sessionId}/serverState/endeavourResearchCadence`);

    return db.runTransaction(async (tx) => {
      const [session, actor, research, cadenceSnapshot] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(researchRef), tx.get(cadenceRef),
      ]);
      if (!session.exists) throw new HttpsError('not-found', 'No such session.');
      let authority: Awaited<ReturnType<typeof requireCurrentScientist>> | undefined;
      const currentCycle = session.get('currentTurn');
      const phase = turnPhaseState(session.get('turnPhase'));
      const progress = research.exists ? research.data() : {};
      const storedCadence = parseEndeavourResearchCadenceState(
        cadenceSnapshot.exists ? cadenceSnapshot.data() : undefined,
      );
      const resolveAtRevision = (expectedRevision: number) => resolveEndeavourResearchChoice({
        state: storedCadence!,
        progress,
        cycle: currentCycle as number,
        expectedRevision,
        trackId: command.trackId,
        funding: command.funding,
        shepherdOre: authority!.shepherdOre,
        actorScope: 'player',
        turnPhase: session.get('turnPhase'),
      });
      // The checks a new choice passed after its control revision and before its
      // research revision, in their original order.
      const researchChoice = () => {
        const authorization = decideActionAuthorization({
          action: 'research', actorScope: 'player', turnPhase: session.get('turnPhase'),
        });
        if (!authorization.allowed) {
          throw new HttpsError('failed-precondition', 'Endeavour research is available only during Team Phase.');
        }
        const teamPhaseEndsAt = Date.parse(phase!.teamPhaseEndsAt);
        if (phase!.airspace.state !== 'restricted' || phase!.timerPause !== undefined ||
            !Number.isFinite(teamPhaseEndsAt) || Date.now() >= teamPhaseEndsAt) {
          throw new HttpsError('failed-precondition', 'Endeavour research is available only during Team Phase.');
        }
        if (!storedCadence) {
          throw new HttpsError('failed-precondition', 'The private Endeavour research cadence is malformed.');
        }
        const before = researchTracks(progress).find((track) => track.trackId === command.trackId)!;
        if (before.currentMaterialCost === null) {
          throw new HttpsError('failed-precondition', 'The selected Endeavour research track is complete.');
        }
        return { cadence: storedCadence, before: { ...before, currentMaterialCost: before.currentMaterialCost } };
      };
      const resolveRequested = () => {
        try {
          return resolveAtRevision(command.expectedResearchRevision);
        } catch (cause) {
          throw new HttpsError('failed-precondition',
            cause instanceof Error ? cause.message : 'Endeavour research was rejected.');
        }
      };
      // A research revision that moved on: an older one answers the current
      // choice unstored, a newer one is refused, exactly as before.
      const staleResearch = (): EndeavourResearchStaleReply => {
        const { cadence } = researchChoice();
        if (command.expectedResearchRevision > cadence.revision) {
          resolveRequested();
          throw new Error('A newer Endeavour research revision resolved.');
        }
        try {
          // Recheck the same choice against authoritative current research state. The
          // preview is discarded; it establishes eligibility without creating a receipt.
          resolveAtRevision(cadence.revision);
        } catch {
          throw new HttpsError('failed-precondition', 'Endeavour research changed; refresh before choosing.');
        }
        return {
          status: 'stale',
          sessionId: command.sessionId,
          requestId: command.requestId,
          trackId: command.trackId,
          funding: command.funding,
          expected: {
            cycle: command.expectedCycle,
            controlRevision: command.expectedControlRevision,
            researchRevision: command.expectedResearchRevision,
          },
          current: {
            cycle: currentCycle as number,
            controlRevision: authority!.controlRevision,
            researchRevision: cadence.revision,
          },
        };
      };

      const outcome = await runCommandReceipt<EndeavourResearchWriterReply | EndeavourResearchStaleReply>(tx, db, {
        admission: {
          action: 'advanceEndeavourResearchTrack',
          actor: { uid, player: actor, consoleHolderUid: endeavourScientistHolderUid(session), now: new Date() },
          denialWording: endeavourScientistAdmissionWording(RESEARCH_SCIENTIST_DENIALS),
          // As before, the whole Scientist check, escape included (permission-denied),
          // and the Shepherd ore inventory, before the receipt.
          authorize: async () => {
            authority = await requireCurrentScientist(tx, session, actor, command.sessionId, uid);
          },
          preconditions: () => {
            requirePursuitEmergencyWindowAbsent(session);
            if (session.get('phase') !== 'active') {
              throw new HttpsError('failed-precondition', 'Endeavour research is available only during active gameplay.');
            }
            if (!Number.isSafeInteger(currentCycle) || currentCycle !== command.expectedCycle ||
                !phase || phase.turn !== currentCycle) {
              throw new HttpsError('failed-precondition', 'The Team research cycle changed; refresh before choosing.');
            }
          },
          revision: {
            expected: command.expectedControlRevision,
            current: endeavourControlRevision(session),
            stale: () => {
              throw new HttpsError('failed-precondition', 'Endeavour control changed; refresh before choosing.');
            },
            unstored: true,
            fields: {
              expectedResearchRevision: {
                expected: command.expectedResearchRevision,
                current: storedCadence?.revision,
                stale: staleResearch,
              },
            },
          },
        },
        fingerprint,
        label: 'Endeavour research',
        createdAt: FieldValue.serverTimestamp(),
        isReply: (value): value is EndeavourResearchWriterReply => isWriterReply(value, fingerprint),
        legacyRequestIds: REFUSE_LEGACY_REQUEST_IDS,
        replayed: (reply) => ({ ...reply as EndeavourResearchWriterReply, status: 'replayed' }),
        step: (): CommandStepResult<EndeavourResearchWriterReply | EndeavourResearchStaleReply> => {
          const { before } = researchChoice();
          const result = resolveRequested();
          const after = endeavourResearchTrack(result.progress, command.trackId);
          const reply: EndeavourResearchWriterReply = {
            status: 'committed',
            sessionId: command.sessionId,
            requestId: command.requestId,
            cycle: currentCycle as number,
            researchRevision: result.state.revision,
            trackId: command.trackId,
            funding: command.funding,
            oreCost: result.choice.oreCost,
            previousMaterialCost: before.currentMaterialCost,
            currentMaterialCost: after.currentMaterialCost,
            shepherdOre: result.remainingShepherdOre,
            progress: result.progress,
            cadence: result.state,
          };
          const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
          if (result.choice.oreCost > 0) updates['shipResources.shepherd.ore'] = result.remainingShepherdOre;
          return {
            kind: 'commit',
            reply,
            writes: [
              { kind: 'update', reference: sessionRef, fields: withVesselStateRevisions(session, updates) },
              { kind: 'set', reference: researchRef, fields: result.progress },
              { kind: 'set', reference: cadenceRef, fields: { ...result.state } },
            ],
          };
        },
      });
      return outcome.reply;
    });
  },
);
