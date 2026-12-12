import { FieldValue, getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { boundCoreConsoleRole } from './consoleRolePolicy';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, runCommandReceipt, type AdmissionDenial, type CommandStepResult } from './commandReceipt';
import { readOnce, unstoredStaleRevision, type UnstoredStaleAssessment } from './commandReceiptAdapters';
import { commandError } from './commandErrors';
import { EventVisibility, buildAuthoritativeEventEnvelope } from './eventEnvelope';
import { buildPrivacySafeEventRecord } from './eventRedaction';
import { fleetGroupRecord } from './fleetGroups';
import { FLEET_PART_CONSOLE_REFUSAL, readFleetParts, requireFleetPartAdmitted } from './fleetPartAdmission';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { admitActor, playerRecordMeets, requireSignedInUid } from './actor';
import { parseShuttleControl } from './shuttleControl';
import { shuttleDockingsAreParked } from './craftOwnership';
import { turnPhaseState } from './turnZero';
import { serviceRechargeDamageState, serviceRechargeResourceState } from './serviceShuttleRecharge';
import { isResourceShipId } from './resources';
import { SHIP_DAMAGE_DECKS } from './shipDamage';
import {
  parseMaliadesState,
  repairMaliades as repairMaliadesState,
  type MaliadesMediumChoice,
} from './maliadesState';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { withVesselStateRevisions } from './vesselStateRevisions';
import { readShuttleFuelled } from './shuttleFuel';

type RecordValue = Record<string, unknown>;

export interface MaliadesRepairCallableStaleReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly craftId: 'maliades';
  readonly expectedHostShipId: string;
  readonly damageToRepair: number;
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
  readonly expectedRevision: number;
  readonly currentRevision: number;
  readonly expectedCycle: number;
  readonly currentCycle: number;
}

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const UNAUTHENTICATED_MESSAGE = 'Sign in before using Maliades.';

function requireDioneEngineer(player: DocumentSnapshot, uid: string): void {
  if (!admitActor(['active-player', 'player-role', 'not-escaping'], { uid, player, now: new Date() }).admitted ||
      player.get('activeConsoleRoleId') !== 'dione-engineer' ||
      boundCoreConsoleRole(player.get('assignedRoleId'), player.get('seatId')) !== 'dione-engineer' ||
      player.id !== uid) {
    throw new HttpsError('permission-denied', 'Only the active Dione Engineer may use Maliades.');
  }
}

function exactCommandRequest(raw: unknown, kind: 'medium' | 'short' | 'repair'): Readonly<{
  sessionId: string; requestId: string; expectedCycle: number; expectedRevision: number; expectedControlRevision?: number;
  choices?: readonly MaliadesMediumChoice[]; targetIds?: readonly string[]; expectedHostShipId?: string;
  damageToRepair?: number;
}> {
  const allowed = kind === 'medium'
    ? ['sessionId', 'requestId', 'expectedCycle', 'expectedRevision', 'choices']
    : kind === 'short'
      ? ['sessionId', 'requestId', 'expectedCycle', 'expectedRevision', 'targetIds']
      : ['sessionId', 'requestId', 'expectedCycle', 'expectedControlRevision', 'expectedRevision', 'expectedHostShipId', 'damageToRepair'];
  if (!isRecord(raw) || Object.keys(raw).length !== allowed.length ||
      Object.keys(raw).some((key) => !allowed.includes(key)) ||
      typeof raw.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(raw.sessionId) ||
      typeof raw.requestId !== 'string' || !/^[\w-]{1,128}$/.test(raw.requestId) ||
      !Number.isSafeInteger(raw.expectedCycle) || (raw.expectedCycle as number) < 1 ||
      !Number.isSafeInteger(raw.expectedRevision) || (raw.expectedRevision as number) < 0) {
    throw new HttpsError('invalid-argument', `Invalid Maliades ${kind} request.`);
  }
  if (kind === 'medium') {
    if (!Array.isArray(raw.choices) || raw.choices.length < 1 || raw.choices.length > 2 ||
        raw.choices.some((value) => {
          if (!isRecord(value) || (value.kind !== 'attack' && value.kind !== 'target-shift') ||
              typeof value.targetId !== 'string' || !/^[\w-]{1,128}$/.test(value.targetId)) return true;
          return value.kind === 'target-shift'
            ? (value.shift !== -1 && value.shift !== 1) ||
              (Object.keys(value).length !== 2 && Object.keys(value).length !== 3) ||
              (value.wolfRosterIndex !== undefined &&
                (!Number.isSafeInteger(value.wolfRosterIndex) || (value.wolfRosterIndex as number) < 0))
            : Object.keys(value).length !== 2;
        })) throw new HttpsError('invalid-argument', 'Invalid Maliades Medium choice.');
    const choices = [...raw.choices as MaliadesMediumChoice[]].sort((left, right) =>
      `${left.kind}:${left.targetId}:${'shift' in left ? left.shift : ''}`.localeCompare(
        `${right.kind}:${right.targetId}:${'shift' in right ? right.shift : ''}`));
    return {
      sessionId: raw.sessionId, requestId: raw.requestId,
      expectedCycle: raw.expectedCycle as number, expectedRevision: raw.expectedRevision as number, choices,
    };
  }
  if (kind === 'short') {
    if (!Array.isArray(raw.targetIds) || raw.targetIds.length < 1 || raw.targetIds.length > 2 ||
        raw.targetIds.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) ||
        new Set(raw.targetIds).size !== raw.targetIds.length) {
      throw new HttpsError('invalid-argument', 'Invalid Maliades Short target list.');
    }
    return {
      sessionId: raw.sessionId, requestId: raw.requestId,
      expectedCycle: raw.expectedCycle as number, expectedRevision: raw.expectedRevision as number,
      targetIds: [...raw.targetIds as string[]],
    };
  }
  if (!Number.isSafeInteger(raw.expectedControlRevision) || (raw.expectedControlRevision as number) < 0 ||
      typeof raw.expectedHostShipId !== 'string' || !isResourceShipId(raw.expectedHostShipId) ||
      !Number.isSafeInteger(raw.damageToRepair) || (raw.damageToRepair as number) < 1 ||
      (raw.damageToRepair as number) > 3) {
    throw new HttpsError('invalid-argument', 'Invalid Maliades repair request.');
  }
  return {
    sessionId: raw.sessionId, requestId: raw.requestId,
    expectedCycle: raw.expectedCycle as number, expectedRevision: raw.expectedRevision as number,
    expectedControlRevision: raw.expectedControlRevision as number,
    expectedHostShipId: raw.expectedHostShipId, damageToRepair: raw.damageToRepair as number,
  };
}

function fingerprintFor(
  action: string, uid: string, request: ReturnType<typeof exactCommandRequest>,
): CommandFingerprint {
  const payload: Record<string, string | number | readonly string[]> = {
    expectedCycle: request.expectedCycle,
    ...(request.expectedControlRevision !== undefined ? { expectedControlRevision: request.expectedControlRevision } : {}),
  };
  if (request.choices) payload.choices = request.choices.map(choice =>
    choice.kind === 'target-shift'
      ? `target-shift:${choice.targetId}:${choice.shift}:${choice.wolfRosterIndex ?? ''}`
      : `attack:${choice.targetId}`);
  if (request.targetIds) payload.targetIds = request.targetIds;
  if (request.expectedHostShipId) payload.hostShipId = request.expectedHostShipId;
  if (request.damageToRepair !== undefined) payload.damageToRepair = request.damageToRepair;
  return {
    action, sessionId: request.sessionId, requestId: request.requestId, actorUid: uid,
    instanceId: null, expectedRevision: request.expectedRevision, payload,
  };
}

/** The Dione Engineer's one refusal for every way the caller is not its active console holder. */
const DIONE_ENGINEER_REFUSAL = 'Only the active Dione Engineer may use Maliades.';
const DIONE_ENGINEER_DENIALS: Readonly<Partial<Record<AdmissionDenial, string>>> = {
  'missing-player': DIONE_ENGINEER_REFUSAL, 'kicked': DIONE_ENGINEER_REFUSAL, 'disconnected': DIONE_ENGINEER_REFUSAL,
  'stale-presence': DIONE_ENGINEER_REFUSAL, 'not-player-role': DIONE_ENGINEER_REFUSAL,
  'not-console-holder': DIONE_ENGINEER_REFUSAL,
};

/**
 * The repair's three-field compare, as before: the view is current, the
 * session moved on (an unstored stale reply), or the request names a future
 * state (refused).
 */
function compareMaliadesRepairView(
  command: Readonly<{ expectedCycle: number; expectedControlRevision?: number; expectedRevision: number }>,
  current: Readonly<{ cycle: number; controlRevision: number; revision: number }>,
): 'current' | 'moved-on' | 'behind' {
  const expectedControlRevision = command.expectedControlRevision as number;
  if (current.cycle === command.expectedCycle && current.controlRevision === expectedControlRevision &&
      current.revision === command.expectedRevision) return 'current';
  return current.cycle < command.expectedCycle || current.controlRevision < expectedControlRevision ||
    current.revision < command.expectedRevision ? 'behind' : 'moved-on';
}

function isDioneEngineerConsole(player: DocumentSnapshot, uid: string): boolean {
  return player.get('activeConsoleRoleId') === 'dione-engineer' &&
    boundCoreConsoleRole(player.get('assignedRoleId'), player.get('seatId')) === 'dione-engineer' &&
    player.id === uid;
}

function requireMaliadesControl(session: DocumentSnapshot, uid: string): void {
  const control = parseShuttleControl(session.get('shuttleControl'))?.maliades;
  if (!control || control.shuttleId !== 'maliades' || control.ownerRoleId !== 'dione-engineer' || control.holderUid !== uid) {
    throw new HttpsError('permission-denied', 'Only the current Dione Engineer holding Maliades may use this action.');
  }
}

function isActionReply(value: unknown, fingerprint: CommandFingerprint): value is RecordValue {
  return isRecord(value) && (value.status === 'committed' || value.status === 'replayed') &&
    value.sessionId === fingerprint.sessionId && value.requestId === fingerprint.requestId &&
    value.craftId === 'maliades' && Number.isSafeInteger(value.cycle) &&
    value.cycle === fingerprint.payload.expectedCycle && Number.isSafeInteger(value.revision) &&
    value.revision === (fingerprint.expectedRevision as number) + 1;
}

function resultWithReplay(result: RecordValue): RecordValue {
  return { ...result, status: 'replayed' };
}

async function runMaliadesRangeAction(
  request: { data?: unknown; auth?: { uid?: string } },
  kind: 'medium' | 'short',
): Promise<never> {
  const uid = requireSignedInUid(request.auth, UNAUTHENTICATED_MESSAGE);
  const command = exactCommandRequest(request.data, kind);
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const [session, actor] = await Promise.all([sessionRef.get(), actorRef.get()]);
  if (!session.exists) throw new HttpsError('not-found', 'No such session.');
  requireDioneEngineer(actor, uid);
  requireMaliadesControl(session, uid);
  throw commandError(
    'failed-precondition',
    'Maliades range choices are not available for this attack.',
    'unavailable-service',
  );
}

export const resolveMaliadesMedium = onCall(CALLABLE_RUNTIME_OPTIONS, async request =>
  runMaliadesRangeAction(request, 'medium'));

export const resolveMaliadesShort = onCall(CALLABLE_RUNTIME_OPTIONS, async request =>
  runMaliadesRangeAction(request, 'short'));

export const repairMaliades = onCall(CALLABLE_RUNTIME_OPTIONS, async request => {
  const uid = commandCallerUid(request.auth, UNAUTHENTICATED_MESSAGE);
  const command = exactCommandRequest(request.data, 'repair');
  const fingerprint = fingerprintFor('maliades-repair', uid, command);
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const eventRef = db.doc(`sessions/${command.sessionId}/events/maliades-repair-${command.requestId}`);
  return db.runTransaction(async (tx: Transaction): Promise<RecordValue> => {
    const [session, actor, event] = await Promise.all([tx.get(sessionRef), tx.get(actorRef), tx.get(eventRef)]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const groupId = actor.get('fleetGroupId');
    const groupSnapshot = typeof groupId === 'string' ? await tx.get(db.doc(`sessions/${command.sessionId}/fleetGroups/${groupId}`)) : undefined;
    const fleetParts = await readFleetParts(tx, command.sessionId, session);
    type Fresh = Readonly<{ next: ReturnType<typeof repairMaliadesState>; expectedHostShipId: string; damageToRepair: number }>;
    // Every check a new repair ran before, in the same order, through its
    // three-field compare; a replay never runs it.
    const assess = readOnce((): UnstoredStaleAssessment<MaliadesRepairCallableStaleReply, Fresh> => {
      requirePursuitEmergencyWindowAbsent(session);
      if (event.exists) throw new HttpsError('failed-precondition', 'This Maliades repair request already has an event receipt.');
      const currentCycle = session.get('currentTurn');
      if (session.get('phase') !== 'active' || !Number.isSafeInteger(currentCycle) || (currentCycle as number) < 1) {
        throw commandError('failed-precondition', 'The authoritative Maliades repair state is unavailable.', 'conflict');
      }
      const phase = turnPhaseState(session.get('turnPhase'));
      const teamEnds = phase ? Date.parse(phase.teamPhaseEndsAt) : Number.NaN;
      if (!phase || phase.turn !== currentCycle || phase.airspace.state !== 'restricted' ||
          !Number.isFinite(teamEnds) || Date.now() >= teamEnds) {
        throw commandError('failed-precondition', 'Maliades repair is available only during the live Team Phase.', 'invalid-phase');
      }
      requireMaliadesControl(session, uid);
      const control = parseShuttleControl(session.get('shuttleControl'))?.maliades;
      const fuelled = readShuttleFuelled(session.get('shuttleFuelled'));
      const dockings = session.get('shuttleDockings');
      const activeVessels = session.get('activeVesselIds');
      const group = groupSnapshot?.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
      if (!control || !fuelled || !Array.isArray(activeVessels) || activeVessels.some((id) => typeof id !== 'string') ||
          !Array.isArray(dockings) || !shuttleDockingsAreParked(dockings, activeVessels as string[]) ||
          !group || group.id !== groupId || !group.memberUids.includes(uid)) {
        throw commandError('failed-precondition', 'The authoritative Maliades repair state is unavailable.', 'conflict');
      }
      // #691: before any maintenance stored a fuel record the Maliades is simply unfuelled.
      if (fuelled.maliades !== true) {
        throw commandError('failed-precondition', 'Fuel the Maliades in a Shuttle Bay before repairing it.', 'conflict',
          'shuttle-not-fuelled');
      }
      const expectedHostShipId = command.expectedHostShipId;
      const damageToRepair = command.damageToRepair;
      const expectedControlRevision = command.expectedControlRevision;
      if (!expectedHostShipId || damageToRepair === undefined || expectedControlRevision === undefined) {
        throw commandError('invalid-argument', 'Maliades repair host and damage are required.', 'malformed-input');
      }
      const maliadesDockings = dockings.filter((docking) => isRecord(docking) && docking.shuttleId === 'maliades');
      if (maliadesDockings.length !== 1 || maliadesDockings[0]!.shipId !== expectedHostShipId ||
          !group.vesselIds.includes(expectedHostShipId)) {
        throw commandError('failed-precondition', 'Maliades must be docked at the expected host in its holder’s fleet group.', 'conflict');
      }
      const state = parseMaliadesState(session.get('maliadesState'));
      const damage = serviceRechargeDamageState(session.get('shipDamage'), expectedHostShipId);
      const resources = serviceRechargeResourceState(session.get('shipResources'), expectedHostShipId);
      const deck = SHIP_DAMAGE_DECKS[expectedHostShipId];
      if (!state || !state.launched || !damage || !resources || !deck) {
        throw commandError('failed-precondition', 'The authoritative Maliades repair state is unavailable.', 'conflict');
      }
      let next: ReturnType<typeof repairMaliadesState>;
      try {
        next = repairMaliadesState(state, {
          expectedRevision: state.revision, fuelled: true,
          damageToRepair, materialsAvailable: resources.materials,
        });
      } catch (cause) {
        throw commandError('failed-precondition', cause instanceof Error ? cause.message : 'Maliades repair was rejected.', 'conflict');
      }
      const currentControlRevision = control.revision;
      const compared = compareMaliadesRepairView(command, {
        cycle: currentCycle as number, controlRevision: currentControlRevision, revision: state.revision,
      });
      if (compared !== 'current') {
        if (compared === 'behind') {
          throw commandError('failed-precondition', 'The authoritative Maliades repair state is unavailable.', 'conflict');
        }
        return {
          current: state.revision,
          stale: {
            status: 'stale', sessionId: command.sessionId, requestId: command.requestId, craftId: 'maliades',
            expectedHostShipId, damageToRepair, expectedControlRevision, currentControlRevision,
            expectedRevision: command.expectedRevision, currentRevision: state.revision,
            expectedCycle: command.expectedCycle, currentCycle: currentCycle as number,
          },
        };
      }
      return { current: state.revision, next, expectedHostShipId, damageToRepair };
    });
    const outcome = await runCommandReceipt<RecordValue | MaliadesRepairCallableStaleReply>(tx, db, {
      admission: {
        action: 'repairMaliades',
        actor: { uid, player: actor, consoleHolderUid: isDioneEngineerConsole(actor, uid) ? uid : undefined, now: new Date() },
        denialWording: DIONE_ENGINEER_DENIALS,
        // As before, an escaping Engineer hears the same console refusal.
        authorize: () => {
          if (!playerRecordMeets(['not-escaping'], actor, new Date())) {
            throw new HttpsError('permission-denied', DIONE_ENGINEER_REFUSAL);
          }
          // #647: the Dione Engineer console works only from Dione's part of a split fleet.
          requireFleetPartAdmitted(fleetParts, { playerUid: uid }, { shipIds: ['dione'] }, FLEET_PART_CONSOLE_REFUSAL);
        },
        revision: unstoredStaleRevision(assess),
      },
      fingerprint,
      label: 'Maliades repair',
      createdAt: FieldValue.serverTimestamp(),
      isReply: (value): value is RecordValue => isActionReply(value, fingerprint),
      step: (): CommandStepResult<RecordValue | MaliadesRepairCallableStaleReply> => {
        const assessed = assess();
        if (assessed.stale) return { kind: 'stale-unstored', reply: assessed.stale };
        const { next, expectedHostShipId, damageToRepair } = assessed;
        const result: RecordValue = {
          status: 'committed', sessionId: command.sessionId, requestId: command.requestId,
          craftId: 'maliades', cycle: command.expectedCycle, revision: next.state.revision,
          hostShipId: expectedHostShipId, damageRepaired: damageToRepair,
          materialsRemaining: next.materialsRemaining, state: next.state,
        };
        return {
          kind: 'commit',
          reply: result,
          writes: [
            {
              kind: 'update', reference: sessionRef, fields: withVesselStateRevisions(session, {
                maliadesState: next.state,
                [`shipResources.${expectedHostShipId}.materials`]: next.materialsRemaining,
                updatedAt: FieldValue.serverTimestamp(),
              }),
            },
            {
              kind: 'set', reference: eventRef, fields: buildPrivacySafeEventRecord({
                type: 'maliades-repair',
                envelope: buildAuthoritativeEventEnvelope({
                  sessionId: command.sessionId, actorUid: uid, actorRoleId: 'dione-engineer', turn: command.expectedCycle,
                  phase: 'active', type: 'maliades-repair', requestId: command.requestId,
                  revision: next.state.revision, serverTime: new Date(), visibility: EventVisibility.Member,
                }),
                payload: {
                  craftId: 'maliades', hostShipId: expectedHostShipId,
                  damageRepaired: damageToRepair, materialsSpent: damageToRepair,
                  damage: next.state.damage, destroyed: next.state.destroyed,
                },
                createdAt: FieldValue.serverTimestamp(),
              }) as RecordValue,
            },
          ],
        };
      },
    });
    return outcome.outcome === 'replayed' ? resultWithReplay(outcome.reply as RecordValue) : { ...outcome.reply };
  });
});
