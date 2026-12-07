import { FieldValue, getFirestore, type DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, REFUSE_LEGACY_REQUEST_IDS, runCommandReceipt, type AdmissionDenial, type CommandStepResult } from './commandReceipt';
import { isExtraShipAdmitted } from './extraShipAdmission';
import { buildAuthoritativeEventEnvelope, EventVisibility } from './eventEnvelope';
import { buildPrivacySafeEventRecord } from './eventRedaction';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { playerRecordMeets } from './actor';
import {
  parseWarriorRepairDronesState,
  resolveWarriorRepairDrones,
  type WarriorRepairDronesState,
} from './warriorRepairDrones';
import { serviceRechargeDamageState, serviceRechargeResourceState } from './serviceShuttleRecharge';
import { phaseWindowDeadlinePassed, turnPhaseState } from './turnZero';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { isResourceShipId } from './resources';
import { readFleetParts, requireSmallCraftCaptainAdmitted } from './fleetPartAdmission';
import { isSmallShipInMutiny, parseSmallShipState } from './smallShip';
import { withVesselStateRevisions } from './vesselStateRevisions';

const ROLE_ID = 'warrior-captain' as const;
const SMALL_SHIP_ID = 'warrior' as const;
const ACTION = 'warrior-repair-drones' as const;
const EVENT_TYPE = 'warrior-repair-drones' as const;
const REPAIR_COST = 6;

type RecordValue = Record<string, unknown>;

export interface WarriorRepairDronesCommand {
  readonly sessionId: string;
  readonly requestId: string;
  readonly expectedCycle: number;
  readonly expectedRepairRevision: number;
  readonly expectedDockingRevision: number;
  readonly expectedHostShipId: string;
  readonly systemIds: readonly string[];
}

export interface WarriorRepairDronesReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly smallShipId: typeof SMALL_SHIP_ID;
  readonly hostShipId: string;
  readonly systemIds: readonly string[];
  readonly materialsSpent: number;
  readonly materialsRemaining: number;
  readonly cycle: number;
  readonly repairRevision: number;
}

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeCounter(value: unknown, minimum: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= minimum;
}

export function parseWarriorRepairDronesCommand(value: unknown): WarriorRepairDronesCommand | null {
  const raw = isRecord(value) ? value : undefined;
  const fields = [
    'sessionId', 'requestId', 'expectedCycle', 'expectedRepairRevision',
    'expectedDockingRevision', 'expectedHostShipId', 'systemIds',
  ] as const;
  if (!raw || Object.keys(raw).length !== fields.length || fields.some((field) => !Object.hasOwn(raw, field)) ||
      typeof raw.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(raw.sessionId) ||
      typeof raw.requestId !== 'string' || !/^[\w-]{1,128}$/.test(raw.requestId) ||
      !safeCounter(raw.expectedCycle, 1) ||
      !safeCounter(raw.expectedRepairRevision, 0) || raw.expectedRepairRevision >= Number.MAX_SAFE_INTEGER ||
      !safeCounter(raw.expectedDockingRevision, 0) ||
      typeof raw.expectedHostShipId !== 'string' || !isResourceShipId(raw.expectedHostShipId) ||
      !Array.isArray(raw.systemIds) || raw.systemIds.length < 1 || raw.systemIds.length > 2 ||
      raw.systemIds.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) ||
      new Set(raw.systemIds).size !== raw.systemIds.length) return null;
  return {
    sessionId: raw.sessionId,
    requestId: raw.requestId,
    expectedCycle: raw.expectedCycle,
    expectedRepairRevision: raw.expectedRepairRevision,
    expectedDockingRevision: raw.expectedDockingRevision,
    expectedHostShipId: raw.expectedHostShipId,
    systemIds: [...raw.systemIds] as string[],
  };
}

function currentCaptainRoleId(
  player: DocumentSnapshot,
  uid: string,
): typeof ROLE_ID {
  if (player.id !== uid || player.get('role') !== 'player' ||
      player.get('replacementRoleId') !== ROLE_ID ||
      player.get('replacementStatus') != null ||
      player.get('seatId') !== null || player.get('activeConsoleRoleId') !== null) {
    throw new HttpsError('permission-denied', 'Only the current Warrior Captain may use Repair Drones.');
  }
  return ROLE_ID;
}

function fingerprintFor(uid: string, command: WarriorRepairDronesCommand): CommandFingerprint {
  return {
    action: ACTION,
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid: uid,
    instanceId: null,
    expectedRevision: command.expectedRepairRevision,
    payload: {
      expectedCycle: command.expectedCycle,
      expectedDockingRevision: command.expectedDockingRevision,
      expectedHostShipId: command.expectedHostShipId,
      systemIds: command.systemIds,
    },
  };
}

function replyMatchesFingerprint(value: unknown, fingerprint: CommandFingerprint): value is WarriorRepairDronesReply {
  if (!isRecord(value)) return false;
  const payload = fingerprint.payload;
  const keys = [
    'status', 'sessionId', 'requestId', 'smallShipId', 'hostShipId', 'systemIds',
    'materialsSpent', 'materialsRemaining', 'cycle', 'repairRevision',
  ];
  const systemIds = payload.systemIds;
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key)) &&
    value.status === 'committed' && value.sessionId === fingerprint.sessionId &&
    value.requestId === fingerprint.requestId && value.smallShipId === SMALL_SHIP_ID &&
    value.hostShipId === payload.expectedHostShipId && Array.isArray(value.systemIds) &&
    Array.isArray(systemIds) && value.systemIds.length === systemIds.length &&
    value.systemIds.every((systemId, index) => systemId === systemIds[index]) &&
    value.materialsSpent === REPAIR_COST &&
    Number.isSafeInteger(value.materialsRemaining) && (value.materialsRemaining as number) >= 0 &&
    value.cycle === payload.expectedCycle &&
    Number.isSafeInteger(value.repairRevision) && value.repairRevision === fingerprint.expectedRevision! + 1;
}

/** A Warrior Repair Drones receipt also binds the Captain role its audit names. */
function requireBoundActorRole(receipt: { get(field: string): unknown }): void {
  if (receipt.get('actorRoleId') !== ROLE_ID) {
    throw new HttpsError('failed-precondition', 'This Warrior Repair Drones request has no valid actor-role audit.');
  }
}

const CAPTAIN_DENIALS: Readonly<Partial<Record<AdmissionDenial, string>>> = {
  'missing-player': 'A connected Warrior Captain is required.',
  'kicked': 'A connected Warrior Captain is required.',
  'disconnected': 'A connected Warrior Captain is required.',
  'stale-presence': 'A connected Warrior Captain is required.',
  'not-player-role': 'A connected Warrior Captain is required.',
};

function activeVessels(session: DocumentSnapshot): readonly string[] {
  const ids = session.get('activeVesselIds');
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) =>
    typeof id !== 'string' || !isResourceShipId(id)) || new Set(ids).size !== ids.length ||
      ids.includes(SMALL_SHIP_ID)) {
    throw new HttpsError('failed-precondition', 'The active core vessel authority is unavailable.');
  }
  return ids as string[];
}

export const repairWarriorWithDrones = onCall<{
  sessionId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
  expectedRepairRevision?: unknown;
  expectedDockingRevision?: unknown;
  expectedHostShipId?: unknown;
  systemIds?: unknown;
}>(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const uid = commandCallerUid(request.auth, 'Sign in before using Warrior Repair Drones.');
  const command = parseWarriorRepairDronesCommand(request.data);
  if (!command) throw new HttpsError('invalid-argument', 'Invalid Warrior Repair Drones request.');
  const fingerprint = fingerprintFor(uid, command);
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const eventRef = db.doc(`sessions/${command.sessionId}/events/${EVENT_TYPE}-${command.requestId}`);

  return db.runTransaction(async (tx) => {
    const [session, actor, event] = await Promise.all([tx.get(sessionRef), tx.get(actorRef), tx.get(eventRef)]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const fleetParts = await readFleetParts(tx, command.sessionId, session);
    let actorRoleId: typeof ROLE_ID | undefined;
    let currentCycle: unknown;
    let activeVesselIds: readonly string[] = [];
    let smallShipStates: unknown;
    let smallShipState: ReturnType<typeof parseSmallShipState> | undefined;
    let hostShipId = '';
    let hostResources: ReturnType<typeof serviceRechargeResourceState>;
    let hostDamage: ReturnType<typeof serviceRechargeDamageState>;
    type StaleReply = Readonly<Record<string, unknown> & { status: 'stale' }>;
    /** The repair exactly as before: the resolved repair, or the stale reply a moved-on repair state answers with. */
    const resolve = (): Readonly<{ kind: 'resolved'; result: ReturnType<typeof resolveWarriorRepairDrones> }> |
      Readonly<{ kind: 'stale'; reply: StaleReply }> => {
      try {
        return { kind: 'resolved', result: resolveWarriorRepairDrones({
          actorUid: uid,
          activeRoleHolderUid: uid,
          actorRoleId: actorRoleId!,
          actorScope: 'player',
          currentCycle: currentCycle as number,
          expectedRevision: command.expectedRepairRevision,
          turnPhase: session.get('turnPhase'),
          activeVesselIds,
          smallShipStates,
          expansion: session.get('expansion') ?? 'base',
          capybaraEnabled: session.get('capybaraEnabled'),
          hostResources: hostResources!,
          hostDamage: hostDamage!,
          systemIds: command.systemIds,
          state: session.get('warriorRepairDrones'),
        }) };
      } catch (cause) {
        if (cause instanceof Error && cause.message === 'Warrior Repair Drones changed; refresh before repairing.') {
          const currentRepair = parseWarriorRepairDronesState(session.get('warriorRepairDrones'));
          if (currentRepair && currentRepair.revision > command.expectedRepairRevision &&
              currentRepair.cycle <= (currentCycle as number)) {
            const dockingRevision = smallShipState!.dockingRevision;
            if (typeof dockingRevision === 'number' && Number.isSafeInteger(dockingRevision)) {
              return { kind: 'stale', reply: {
                status: 'stale' as const,
                sessionId: command.sessionId,
                requestId: command.requestId,
                actorUid: uid,
                actorRoleId: actorRoleId!,
                smallShipId: SMALL_SHIP_ID,
                hostShipId,
                systemIds: [...command.systemIds],
                expectedCycle: command.expectedCycle,
                cycle: currentCycle as number,
                expectedRepairRevision: command.expectedRepairRevision,
                repairRevision: currentRepair.revision,
                expectedDockingRevision: command.expectedDockingRevision,
                dockingRevision,
                repairCycle: currentRepair.cycle,
              } };
            }
          }
        }
        throw new HttpsError('failed-precondition', cause instanceof Error
          ? cause.message : 'Warrior Repair Drones were rejected.');
      }
    };
    const outcome = await runCommandReceipt<WarriorRepairDronesReply | StaleReply>(tx, db, {
      admission: {
        action: 'repairWarriorWithDrones',
        actor: { uid, player: actor, now: new Date() },
        denialWording: CAPTAIN_DENIALS,
        // As before: the escape is refused with the Captain refusal, then the Captain role is checked.
        authorize: () => {
          if (!playerRecordMeets(['not-escaping'], actor, new Date())) {
            throw new HttpsError('permission-denied', 'A connected Warrior Captain is required.');
          }
          actorRoleId = currentCaptainRoleId(actor, uid);
        },
        preconditions: () => {
          if (event.exists) {
            throw new HttpsError('failed-precondition', 'This Warrior Repair Drones request has an unbound event receipt.');
          }
          if (session.get('phase') !== 'active') {
            throw new HttpsError('failed-precondition', 'Warrior Repair Drones are available only during active gameplay.');
          }
          // #679 round 11: a pursuit emergency pauses this as it pauses every crew action; a replay never reaches here.
          requirePursuitEmergencyWindowAbsent(session);
          currentCycle = session.get('currentTurn');
          const phase = turnPhaseState(session.get('turnPhase'));
          // #679: a hold with time left keeps the window open; a passed deadline or an unreadable clock closes it.
          if (!Number.isSafeInteger(currentCycle) || currentCycle !== command.expectedCycle ||
              !phase || phase.turn !== currentCycle || phase.airspace.state !== 'lifted' ||
              phaseWindowDeadlinePassed(phase, 'open', Date.now())) {
            throw new HttpsError('failed-precondition', 'Warrior Repair Drones are available only during the current live Coordination cycle.');
          }
          activeVesselIds = activeVessels(session);
          smallShipStates = session.get('smallShipStates');
          if (!isExtraShipAdmitted({
            smallShipId: SMALL_SHIP_ID,
            activeVesselIds,
            smallShipStates,
            expansion: session.get('expansion') ?? 'base',
            capybaraEnabled: session.get('capybaraEnabled'),
          })) {
            throw new HttpsError('failed-precondition', 'Warrior has not been admitted by current host docking.');
          }
          smallShipState = isRecord(smallShipStates)
            ? parseSmallShipState(smallShipStates[SMALL_SHIP_ID], SMALL_SHIP_ID)
            : undefined;
          if (!smallShipState || smallShipState.hostShipId !== command.expectedHostShipId) {
            throw new HttpsError('failed-precondition', 'Warrior’s dock or state changed. Refresh before repairing.');
          }
          if (isSmallShipInMutiny(smallShipState)) {
            throw new HttpsError(
              'failed-precondition',
              'Warrior is in mutiny and stays out of use until the facilitator installs a new captain.',
            );
          }
          const host = smallShipState.hostShipId;
          if (typeof host !== 'string' || !isResourceShipId(host) || !activeVesselIds.includes(host)) {
            throw new HttpsError('failed-precondition', 'Warrior is not docked with a current eligible host.');
          }
          // The Captain repairs the host only from its part of a split fleet (#647).
          requireSmallCraftCaptainAdmitted(fleetParts, uid, { hostShipId: host });
          hostShipId = host;
          hostResources = serviceRechargeResourceState(session.get('shipResources'), hostShipId);
          hostDamage = serviceRechargeDamageState(session.get('shipDamage'), hostShipId);
          if (!hostResources || !hostDamage) {
            throw new HttpsError('failed-precondition', 'The current docked-host repair state is unavailable.');
          }
        },
        // The dock is compared first and refused with its own reason, as before; then
        // the repair's own revision: a moved-on repair answers with an unstored stale
        // reply, any other mismatch is refused with the repair's own reason.
        revision: {
          expected: command.expectedDockingRevision,
          get current() { return smallShipState?.dockingRevision ?? -1; },
          stale: () => {
            throw new HttpsError('failed-precondition', 'Warrior’s dock or state changed. Refresh before repairing.');
          },
          unstored: true,
          fields: {
            expectedRepairRevision: {
              expected: command.expectedRepairRevision,
              current: parseWarriorRepairDronesState(session.get('warriorRepairDrones'))?.revision ?? -1,
              stale: () => {
                const resolved = resolve();
                if (resolved.kind === 'stale') return resolved.reply;
                throw new HttpsError('failed-precondition', 'Warrior Repair Drones changed; refresh before repairing.');
              },
            },
          },
        },
      },
      fingerprint,
      label: 'Warrior Repair Drones',
      createdAt: FieldValue.serverTimestamp(),
      isReply: (value): value is WarriorRepairDronesReply => replyMatchesFingerprint(value, fingerprint),
      legacyRequestIds: REFUSE_LEGACY_REQUEST_IDS,
      receiptFields: {
        record: () => ({ actorRoleId: actorRoleId! }),
        replay: (stored) => requireBoundActorRole(stored),
      },
      step: (): CommandStepResult<WarriorRepairDronesReply | StaleReply> => {
        const resolved = resolve();
        if (resolved.kind === 'stale') return { kind: 'stale-unstored', reply: resolved.reply };
        const { result } = resolved;
        const reply: WarriorRepairDronesReply = {
          status: 'committed', sessionId: command.sessionId, requestId: command.requestId,
          smallShipId: SMALL_SHIP_ID, hostShipId: result.hostShipId,
          systemIds: result.repairedSystemIds, materialsSpent: REPAIR_COST,
          materialsRemaining: result.hostResources.materials, cycle: currentCycle as number,
          repairRevision: result.state.revision,
        };
        return {
          kind: 'commit',
          reply,
          writes: [
            {
              kind: 'update', reference: sessionRef, fields: withVesselStateRevisions(session, {
                [`shipDamage.${result.hostShipId}`]: result.hostDamage,
                [`shipResources.${result.hostShipId}.materials`]: result.hostResources.materials,
                warriorRepairDrones: result.state satisfies WarriorRepairDronesState,
                updatedAt: FieldValue.serverTimestamp(),
              }),
            },
            {
              kind: 'set', reference: eventRef, fields: buildPrivacySafeEventRecord({
                type: EVENT_TYPE,
                envelope: buildAuthoritativeEventEnvelope({
                  sessionId: command.sessionId, actorUid: uid, actorRoleId: ROLE_ID,
                  turn: currentCycle as number, phase: 'active', type: EVENT_TYPE,
                  requestId: command.requestId, revision: result.state.revision,
                  serverTime: new Date(), visibility: EventVisibility.Member,
                }),
                payload: {
                  smallShipId: SMALL_SHIP_ID, hostShipId: result.hostShipId,
                  systemIds: result.repairedSystemIds, materialsSpent: REPAIR_COST,
                },
                createdAt: FieldValue.serverTimestamp(),
              }) as Record<string, unknown>,
            },
          ],
        };
      },
    });
    return outcome.outcome === 'replayed' ? { ...outcome.reply, status: 'replayed' as const } : outcome.reply;
  });
});
