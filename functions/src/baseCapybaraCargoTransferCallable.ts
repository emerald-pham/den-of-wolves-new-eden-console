import { FieldValue, getFirestore, type DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, runCommandReceipt, type AdmissionDenial, type CommandStepResult } from './commandReceipt';
import { readOnce, unstoredStaleField, type UnstoredStaleAssessment } from './commandReceiptAdapters';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { playerRecordMeets } from './actor';
import {
  BASE_CAPYBARA_CARGO_TYPES,
  parseBaseCapybaraCargoState,
  resolveBaseCapybaraCargoTransfer,
  type BaseCapybaraCargoType,
} from './baseCapybaraCargoTransfer';
import { isResourceShipId } from './resources';
import { readFleetParts, requireSmallCraftCaptainAdmitted } from './fleetPartAdmission';
import { replacementRoleAvailable, replacementRoleFor } from './replacementRoles';
import { vesselModeForConfiguration } from './gameSetup';
import { phaseWindowDeadlinePassed, turnPhaseState } from './turnZero';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { isSmallShipInMutiny, parseSmallShipState } from './smallShip';
import { withVesselStateRevisions } from './vesselStateRevisions';

type RecordValue = Record<string, unknown>;

type BaseCapybaraCargoTransferCommand = Readonly<{
  sessionId: string;
  requestId: string;
  expectedCycle: number;
  expectedRevision: number;
  expectedHostShipId: string;
  expectedDockingRevision: number;
  resourceId: BaseCapybaraCargoType;
  direction: 'load' | 'unload';
  amount: number;
}>;

type BaseCapybaraCargoTransferReply = Readonly<{
  status: 'committed' | 'replayed';
  sessionId: string;
  requestId: string;
  cycle: number;
  hostShipId: string;
  resourceId: BaseCapybaraCargoType;
  direction: 'load' | 'unload';
  amount: number;
  cargoRevision: number;
}>;

type BaseCapybaraCargoTransferStaleReply = Readonly<{
  status: 'stale';
  sessionId: string;
  requestId: string;
  expectedCycle: number;
  currentCycle: number;
  expectedHostShipId: string;
  currentHostShipId: string;
  expectedDockingRevision: number;
  currentDockingRevision: number;
  resourceId: BaseCapybaraCargoType;
  direction: 'load' | 'unload';
  amount: number;
  expectedRevision: number;
  currentCargoRevision: number;
}>;

const ROLE_ID = 'capybara-small-captain' as const;
const SMALL_SHIP_ID = 'capybara-small' as const;
const REQUEST_ID_PATTERN = /^[\w-]{1,128}$/;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCommand(value: unknown): BaseCapybaraCargoTransferCommand {
  const allowed = new Set([
    'sessionId', 'requestId', 'expectedCycle', 'expectedRevision',
    'expectedHostShipId', 'expectedDockingRevision', 'resourceId', 'direction', 'amount',
  ]);
  if (!isRecord(value) || Object.keys(value).some((key) => !allowed.has(key)) ||
      typeof value.sessionId !== 'string' || !REQUEST_ID_PATTERN.test(value.sessionId) ||
      typeof value.requestId !== 'string' || !REQUEST_ID_PATTERN.test(value.requestId) ||
      !Number.isSafeInteger(value.expectedCycle) || (value.expectedCycle as number) < 1 ||
      !Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0 ||
      !Number.isSafeInteger(value.expectedDockingRevision) || (value.expectedDockingRevision as number) < 0 ||
      typeof value.expectedHostShipId !== 'string' || !isResourceShipId(value.expectedHostShipId) ||
      value.expectedHostShipId === 'capybara' ||
      typeof value.resourceId !== 'string' ||
      !BASE_CAPYBARA_CARGO_TYPES.includes(value.resourceId as BaseCapybaraCargoType) ||
      value.direction !== 'load' && value.direction !== 'unload' ||
      !Number.isSafeInteger(value.amount) || (value.amount as number) < 1) {
    throw new HttpsError('invalid-argument', 'Invalid base Capybara Cargo Transfer request.');
  }
  return value as unknown as BaseCapybaraCargoTransferCommand;
}

function failClosed(message: string): never {
  throw new HttpsError('failed-precondition', message);
}

function isTransferReply(value: unknown, sessionId: string): value is BaseCapybaraCargoTransferReply {
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== [
    'amount', 'cargoRevision', 'cycle', 'direction', 'hostShipId', 'requestId',
    'resourceId', 'sessionId', 'status',
  ].sort().join(',') ||
      value.status !== 'committed' || value.sessionId !== sessionId ||
      typeof value.requestId !== 'string' || typeof value.hostShipId !== 'string' ||
      !isResourceShipId(value.hostShipId) || value.hostShipId === 'capybara' ||
      typeof value.resourceId !== 'string' ||
      !BASE_CAPYBARA_CARGO_TYPES.includes(value.resourceId as BaseCapybaraCargoType) ||
      (value.direction !== 'load' && value.direction !== 'unload') ||
      !Number.isSafeInteger(value.amount) || (value.amount as number) < 1 ||
      !Number.isSafeInteger(value.cycle) || (value.cycle as number) < 1 ||
      !Number.isSafeInteger(value.cargoRevision) || (value.cargoRevision as number) < 1) return false;
  return true;
}

/** A stored reply this exact command committed. */
function isReplayableReply(
  stored: unknown,
  command: BaseCapybaraCargoTransferCommand,
): stored is BaseCapybaraCargoTransferReply {
  return isTransferReply(stored, command.sessionId) &&
    stored.requestId === command.requestId &&
    stored.cycle === command.expectedCycle &&
    stored.hostShipId === command.expectedHostShipId &&
    stored.resourceId === command.resourceId &&
    stored.direction === command.direction &&
    stored.amount === command.amount &&
    command.expectedRevision < Number.MAX_SAFE_INTEGER &&
    stored.cargoRevision === command.expectedRevision + 1;
}

const CAPTAIN_REFUSAL = 'Only the connected current base Capybara Captain may transfer cargo.';
const CAPTAIN_DENIALS: Readonly<Partial<Record<AdmissionDenial, string>>> = {
  'missing-player': CAPTAIN_REFUSAL, 'kicked': CAPTAIN_REFUSAL, 'disconnected': CAPTAIN_REFUSAL,
  'stale-presence': CAPTAIN_REFUSAL, 'not-player-role': CAPTAIN_REFUSAL,
};

function requireCaptainAuthority(
  player: DocumentSnapshot,
  players: readonly DocumentSnapshot[],
  uid: string,
): string {
  // The declared row has admitted an active player; an escape hears the Captain refusal, as before.
  if (!playerRecordMeets(['not-escaping'], player, new Date()) ||
      player.get('replacementRoleId') !== ROLE_ID ||
      player.get('replacementStatus') != null ||
      player.get('activeConsoleRoleId') !== null ||
      player.get('seatId') !== null) {
    throw new HttpsError('permission-denied', CAPTAIN_REFUSAL);
  }
  const role = replacementRoleFor(ROLE_ID);
  if (!role || role.kind !== 'extra-ship' || role.vesselId !== SMALL_SHIP_ID || role.baseVesselOnly !== true) {
    failClosed('The base Capybara Captain role definition is unavailable.');
  }
  const roleHolders = players.filter((candidate) => candidate.get('replacementRoleId') === ROLE_ID);
  if (roleHolders.length !== 1 || roleHolders[0]?.id !== uid) {
    failClosed('The authoritative base Capybara Captain assignment is unavailable.');
  }
  return uid;
}

function requireBaseVesselMode(session: DocumentSnapshot): 'base-capybara' {
  const expansion = session.get('expansion');
  const capybaraEnabled = session.get('capybaraEnabled');
  if ((expansion !== 'base' && expansion !== 'capybara' && expansion !== 'none') ||
      typeof capybaraEnabled !== 'boolean') {
    failClosed('The authoritative Capybara vessel mode is unavailable.');
  }
  const mode = vesselModeForConfiguration({
    expansion: expansion as 'base' | 'capybara' | 'none',
    capybaraEnabled,
  });
  if (mode !== 'base-capybara') {
    failClosed('Cargo Transfer is available only for the enabled base Capybara.');
  }
  return mode;
}

/** Persist one source-authorized base Capybara transfer through the server transaction. */
export const transferBaseCapybaraCargo = onCall<{
  sessionId?: unknown;
  requestId?: unknown;
  expectedCycle?: unknown;
  expectedRevision?: unknown;
  expectedHostShipId?: unknown;
  expectedDockingRevision?: unknown;
  resourceId?: unknown;
  direction?: unknown;
  amount?: unknown;
}>(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const uid = commandCallerUid(request.auth, 'Sign in before transferring Capybara cargo.');
  const command = parseCommand(request.data);
  const fingerprint: CommandFingerprint = {
    action: 'transfer-base-capybara-cargo',
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid: uid,
    instanceId: null,
    expectedRevision: command.expectedRevision,
    payload: {
      expectedCycle: command.expectedCycle,
      expectedHostShipId: command.expectedHostShipId,
      expectedDockingRevision: command.expectedDockingRevision,
      resourceId: command.resourceId,
      direction: command.direction,
      amount: command.amount,
    },
  };
  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const playersRef = db.collection(`sessions/${command.sessionId}/players`);

  return db.runTransaction(async (tx) => {
    const [session, actor, playersSnapshot] = await Promise.all([
      tx.get(sessionRef), tx.get(actorRef), tx.get(playersRef),
    ]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const fleetParts = await readFleetParts(tx, command.sessionId, session);
    let activeRoleHolderUid = '';
    type Fresh = Readonly<{ currentCycle: number; result: ReturnType<typeof resolveBaseCapybaraCargoTransfer> }>;
    // Every check a new transfer ran before, in the same order; a replay never runs it.
    const assess = readOnce((): UnstoredStaleAssessment<BaseCapybaraCargoTransferStaleReply, Fresh> => {
      if (session.get('phase') !== 'active') {
        failClosed('Cargo Transfer is available only during active gameplay.');
      }
      // #679 round 11: a pursuit emergency pauses this as it pauses every crew action; a replay never reaches here.
      requirePursuitEmergencyWindowAbsent(session);
      const currentCycle = session.get('currentTurn');
      const turnPhase = turnPhaseState(session.get('turnPhase'));
      const currentTime = Date.now();
      // #679: a hold with time left keeps the window open; a passed deadline or an unreadable clock closes it.
      if (!Number.isSafeInteger(currentCycle) || currentCycle !== command.expectedCycle ||
          !turnPhase || turnPhase.turn !== currentCycle || turnPhase.airspace.state !== 'lifted' ||
          phaseWindowDeadlinePassed(turnPhase, 'open', currentTime)) {
        failClosed('Base Capybara Cargo Transfer requires the current live Coordination cycle.');
      }
      const vesselMode = requireBaseVesselMode(session);
      const activeVesselIds = session.get('activeVesselIds');
      const isSmallShipAdmitted = Array.isArray(activeVesselIds) &&
        activeVesselIds.every((id) => typeof id === 'string') &&
        new Set(activeVesselIds).size === activeVesselIds.length &&
        replacementRoleAvailable(ROLE_ID, {
            activeVesselIds: activeVesselIds as string[],
            expansion: session.get('expansion') as string,
            smallShipStates: session.get('smallShipStates'),
            capybaraEnabled: session.get('capybaraEnabled'),
          });
      if (!isSmallShipAdmitted) {
        failClosed('The base Capybara has not been admitted by a valid server-owned docking state.');
      }

      const storedSmallShips = isRecord(session.get('smallShipStates'))
        ? session.get('smallShipStates') as RecordValue : undefined;
      const smallShipState = storedSmallShips?.[SMALL_SHIP_ID];
      const smallShipRecord = parseSmallShipState(smallShipState, SMALL_SHIP_ID);
      if (!smallShipRecord || smallShipRecord.hostShipId !== command.expectedHostShipId) {
        failClosed('The Capybara dock changed. Refresh before transferring.');
      }
      // The Captain moves cargo only from the host's part of a split fleet (#647).
      requireSmallCraftCaptainAdmitted(fleetParts, uid, { hostShipId: command.expectedHostShipId });
      if (isSmallShipInMutiny(smallShipRecord)) {
        failClosed('Base Capybara is in mutiny and stays out of use until the facilitator installs a new captain.');
      }
      const storedResources = isRecord(session.get('shipResources'))
        ? session.get('shipResources') as RecordValue : undefined;
      const hostResources = storedResources?.[command.expectedHostShipId];
      const storedDamage = isRecord(session.get('shipDamage'))
        ? session.get('shipDamage') as RecordValue : undefined;
      const hostDamage = storedDamage?.[command.expectedHostShipId];
      if (!storedDamage || !Object.prototype.hasOwnProperty.call(storedDamage, command.expectedHostShipId)) {
        failClosed('The current docked-host damage authority is unavailable.');
      }
      const resolveTransfer = (expectedRevision: number) => {
        try {
          return resolveBaseCapybaraCargoTransfer({
            actorUid: uid,
            activeRoleHolderUid,
            actorRoleId: actor.get('replacementRoleId'),
            actorScope: 'player',
            currentCycle: currentCycle as number,
            currentTime,
            turnPhase,
            vesselMode,
            isSmallShipAdmitted,
            activeVesselIds,
            smallShipState,
            resourceId: command.resourceId,
            direction: command.direction,
            amount: command.amount,
            expectedRevision,
            cargoState: session.get('baseCapybaraCargo'),
            hostResources,
            hostDamage,
          });
        } catch (cause) {
          throw new HttpsError(
            'failed-precondition',
            cause instanceof Error ? cause.message : 'Base Capybara Cargo Transfer was rejected.',
          );
        }
      };

      const currentCargo = parseBaseCapybaraCargoState(session.get('baseCapybaraCargo'));
      if (currentCargo && currentCargo.revision > command.expectedRevision) {
        // Resolve against the authoritative revision to prove this exact transfer is
        // still eligible, but return before any session or receipt write.
        const eligible = resolveTransfer(currentCargo.revision);
        if (eligible.hostShipId !== command.expectedHostShipId) {
          failClosed('The Capybara dock changed. Refresh before transferring.');
        }
        return {
          current: currentCargo.revision,
          stale: {
            status: 'stale',
            sessionId: command.sessionId,
            requestId: command.requestId,
            expectedCycle: command.expectedCycle,
            currentCycle: currentCycle as number,
            expectedHostShipId: command.expectedHostShipId,
            currentHostShipId: smallShipRecord.hostShipId,
            expectedDockingRevision: command.expectedDockingRevision,
            currentDockingRevision: smallShipRecord.dockingRevision as number,
            resourceId: command.resourceId,
            direction: command.direction,
            amount: command.amount,
            expectedRevision: command.expectedRevision,
            currentCargoRevision: currentCargo.revision,
          },
        };
      }
      // Any other revision is the transfer's own to refuse, as before.
      const result = resolveTransfer(command.expectedRevision);
      if (result.hostShipId !== command.expectedHostShipId) {
        failClosed('The Capybara dock changed. Refresh before transferring.');
      }
      return { current: command.expectedRevision, currentCycle: currentCycle as number, result };
    });
    const outcome = await runCommandReceipt<BaseCapybaraCargoTransferReply | BaseCapybaraCargoTransferStaleReply>(tx, db, {
      admission: {
        action: 'transferBaseCapybaraCargo',
        actor: { uid, player: actor, now: new Date() },
        denialWording: CAPTAIN_DENIALS,
        authorize: () => { activeRoleHolderUid = requireCaptainAuthority(actor, playersSnapshot.docs, uid); },
        // The dock is compared first, after the transfer's own checks, and refused
        // with the dock's own reason; then the cargo revision, whose stale reply
        // is not stored.
        revision: {
          expected: command.expectedDockingRevision,
          get current() {
            assess();
            const states = session.get('smallShipStates');
            return isRecord(states) ? parseSmallShipState(states[SMALL_SHIP_ID], SMALL_SHIP_ID)?.dockingRevision ?? -1 : -1;
          },
          stale: () => failClosed('The Capybara dock changed. Refresh before transferring.'),
          unstored: true,
          fields: { expectedRevision: unstoredStaleField(assess, command.expectedRevision) },
        },
      },
      fingerprint,
      label: 'Capybara cargo',
      createdAt: FieldValue.serverTimestamp(),
      isReply: (value): value is BaseCapybaraCargoTransferReply => isReplayableReply(value, command),
      step: (): CommandStepResult<BaseCapybaraCargoTransferReply | BaseCapybaraCargoTransferStaleReply> => {
        const assessed = assess();
        if (assessed.stale) return { kind: 'stale-unstored', reply: assessed.stale };
        const { currentCycle, result } = assessed;
        const reply: BaseCapybaraCargoTransferReply = {
          status: 'committed',
          sessionId: command.sessionId,
          requestId: command.requestId,
          cycle: currentCycle,
          hostShipId: result.hostShipId,
          resourceId: result.resourceId,
          direction: result.direction,
          amount: result.amount,
          cargoRevision: result.cargoState.revision,
        };
        return {
          kind: 'commit',
          reply,
          writes: [{
            kind: 'update', reference: sessionRef, fields: withVesselStateRevisions(session, {
              baseCapybaraCargo: result.cargoState,
              [`shipResources.${result.hostShipId}`]: result.hostResources,
              updatedAt: FieldValue.serverTimestamp(),
            }),
          }],
        };
      },
    });
    return outcome.outcome === 'replayed' ? { ...outcome.reply, status: 'replayed' as const } : outcome.reply;
  });
});
