import { HttpsError } from 'firebase-functions/v2/https';
import type { CommandFingerprint } from './commandIdempotency';
import {
  commandCallerUid, runCommandReceipt,
  type CommandReceiptTransaction,
  type CommandStepResult,
} from './commandReceipt';
import { missionDeckDealtCount } from './awayMissionCards';
import { isExtraShipAdmitted } from './extraShipAdmission';
import { applyGorgoneionMissionSupport } from './gorgoneionMissionSupport';
import {
  missionDeck,
  parseMissionDeckState,
  type MissionCardId,
  type MissionDeckState,
} from './missionDeck';
import { parseSmallShipState } from './smallShip';
import { readFleetPartsWith, requireFleetPartAdmitted } from './fleetPartAdmission';
import { isActiveSessionMember, requireSignedInUid } from './actor';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';

type Data = Record<string, unknown>;
type TransactionSnapshot = Readonly<{
  readonly exists: boolean;
  readonly id: string;
  get(field: string): unknown;
  data(): unknown;
}>;
type PlayerQuerySnapshot = Readonly<{ readonly docs: readonly TransactionSnapshot[] }>;
type Transaction = {
  get(reference: unknown): Promise<TransactionSnapshot | PlayerQuerySnapshot>;
  set(reference: unknown, value: Data): void;
  update(reference: unknown, value: Data): void;
  delete(reference: unknown): void;
};

const GORGONEION_SPLIT_FLEET =
  'Gorgoneion mission support waits while the fleet is split: the one mission deck serves every part.';
const ROLE_ID = 'gorgoneion-captain' as const;
const SMALL_SHIP_ID = 'gorgoneion' as const;
const ACTION = 'gorgoneion-mission-support' as const;
const MISSION_SUPPORT_CARD_COUNT = 5;
const REQUEST_ID_PATTERN = /^[\w-]{1,128}$/;
const SESSION_ID_PATTERN = /^[\w-]{1,128}$/;
const CARD_IDS = new Set<string>(missionDeck().map(({ id }) => id));
const PROJECTION_FIELDS = new Set([
  'sessionId', 'actorUid', 'hostShipId', 'dockingRevision', 'dealtCount', 'cardIds',
]);
const APPLY_FIELDS = new Set([
  ...PROJECTION_FIELDS, 'requestId', 'topCardIds', 'bottomCardIds',
]);

export interface GorgoneionMissionSupportCallableRequest {
  readonly auth?: { readonly uid?: string } | null;
  readonly data?: unknown;
}

export interface GorgoneionMissionSupportCallableSnapshot {
  readonly exists: boolean;
  readonly id: string;
  get(field: string): unknown;
  data(): unknown;
}

export interface GorgoneionMissionSupportCallableDatabase {
  doc(path: string): unknown;
  collection(path: string): unknown;
  runTransaction<T>(work: (transaction: unknown) => Promise<T>): Promise<T>;
}

export interface GorgoneionMissionSupportCallableDependencies {
  readonly db: GorgoneionMissionSupportCallableDatabase;
  readonly serverTimestamp: () => unknown;
}

export interface GorgoneionMissionSupportProjection {
  readonly status: 'available';
  readonly sessionId: string;
  readonly actorUid: string;
  readonly hostShipId: string;
  readonly dockingRevision: number;
  readonly dealtCount: 0;
  readonly cardIds: readonly MissionCardId[];
}

export interface GorgoneionMissionSupportApplyReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cardCount: typeof MISSION_SUPPORT_CARD_COUNT;
}

interface ProjectionCommand {
  readonly sessionId: string;
  readonly actorUid: string;
  readonly hostShipId: string;
  readonly dockingRevision: number;
  readonly dealtCount: 0;
  readonly cardIds: readonly MissionCardId[];
}

interface ApplyCommand extends ProjectionCommand {
  readonly requestId: string;
  readonly topCardIds: readonly MissionCardId[];
  readonly bottomCardIds: readonly MissionCardId[];
}

interface CurrentMissionSupportContext {
  readonly session: GorgoneionMissionSupportCallableSnapshot;
  readonly actor: GorgoneionMissionSupportCallableSnapshot;
  readonly deckSnapshot: GorgoneionMissionSupportCallableSnapshot;
  readonly deckData: Data;
  readonly deckState: MissionDeckState;
  readonly dealtCount: number;
  readonly hostShipId: string;
  readonly dockingRevision: number;
}

/**
 * Create the private Gorgoneion pre-deal support actions. Both reads and
 * writes use the P403 missionDeck document so Firestore serializes support
 * against the deal cursor update. The server-only action marker and the shared
 * actor-bound command receipt commit in the same transaction.
 */
export function createGorgoneionMissionSupportCallables(
  dependencies: GorgoneionMissionSupportCallableDependencies,
) {
  const applySupport = createApplyGorgoneionMissionSupportCallable(dependencies);
  return {
    getGorgoneionMissionSupportProjection: async (
      request: GorgoneionMissionSupportCallableRequest,
    ): Promise<GorgoneionMissionSupportProjection> => {
      const actorUid = requireSignedInUid(request.auth, 'Sign in before using Gorgoneion mission support.');
      const sessionId = parseProjectionRequest(request.data);

      return dependencies.db.runTransaction(async (rawTransaction) => {
        const transaction = rawTransaction as Transaction;
        const [sessionRead, actorRead, playersRead, deckRead] = await Promise.all([
          transaction.get(dependencies.db.doc(`sessions/${sessionId}`)),
          transaction.get(dependencies.db.doc(`sessions/${sessionId}/players/${actorUid}`)),
          transaction.get(dependencies.db.collection(`sessions/${sessionId}/players`)),
          transaction.get(dependencies.db.doc(`sessions/${sessionId}/serverState/missionDeck`)),
        ]);
        const session = requireDocumentSnapshot(sessionRead);
        const actor = requireDocumentSnapshot(actorRead);
        const players = requirePlayerQuery(playersRead);
        const deckSnapshot = requireDocumentSnapshot(deckRead);
        requireCurrentCaptain(actor, players.docs, actorUid);
        if (!session.exists) throw new HttpsError('not-found', 'No such session.');
        const fleetParts = await readFleetPartsWith(
          async (path) => requirePlayerQuery(await transaction.get(dependencies.db.collection(path))),
          sessionId, session,
        );
        const context = requireCurrentMissionSupportContext(session, actor, deckSnapshot);
        if (hasSupportAction(context.deckData)) {
          failClosed('Gorgoneion mission support has already been used.');
        }
        // #649: the deck cards are shown only while support could be applied:
        // the one shared mission deck reaches every part of a split fleet.
        requireFleetPartAdmitted(fleetParts, { shipId: context.hostShipId },
          { shipIds: (fleetParts ?? []).flatMap((part) => part.vesselIds) }, GORGONEION_SPLIT_FLEET);
        const reply = projectionReply(sessionId, actorUid, context);
        // Older production starts omitted the zero cursor. The callable
        // validates that legacy deck as undealt, but the private read rules
        // require the explicit cursor. Publish both authorities atomically.
        if (context.deckData.dealtCount === undefined) {
          transaction.update(dependencies.db.doc(`sessions/${sessionId}/serverState/missionDeck`), {
            dealtCount: 0,
          });
        }
        transaction.set(dependencies.db.doc(
          `sessions/${sessionId}/gorgoneionMissionSupportViews/${actorUid}`,
        ), {
          sessionId,
          actorUid,
          hostShipId: context.hostShipId,
          dockingRevision: context.dockingRevision,
          dealtCount: 0,
          cardIds: [...reply.cardIds],
        });
        return reply;
      });
    },

    applyGorgoneionMissionSupport: async (
      request: GorgoneionMissionSupportCallableRequest,
    ): Promise<GorgoneionMissionSupportApplyReply> => applySupport(request),
  };
}

function parseProjectionRequest(value: unknown): string {
  if (!isRecord(value) || !hasExactKeys(value, new Set(['sessionId'])) ||
      typeof value.sessionId !== 'string' || !SESSION_ID_PATTERN.test(value.sessionId)) {
    throw new HttpsError('invalid-argument', 'Invalid Gorgoneion mission-support projection request.');
  }
  return value.sessionId;
}

function parseApplyCommand(value: unknown): ApplyCommand {
  if (!isRecord(value) || !hasExactKeys(value, APPLY_FIELDS) ||
      typeof value.sessionId !== 'string' || !SESSION_ID_PATTERN.test(value.sessionId) ||
      typeof value.actorUid !== 'string' || value.actorUid.length === 0 || value.actorUid.length > 128 ||
      typeof value.hostShipId !== 'string' || !/^[-\w]{1,128}$/.test(value.hostShipId) ||
      !Number.isSafeInteger(value.dockingRevision) || (value.dockingRevision as number) < 1 ||
      value.dealtCount !== 0 || typeof value.requestId !== 'string' || !REQUEST_ID_PATTERN.test(value.requestId) ||
      !isCardIdArray(value.cardIds, MISSION_SUPPORT_CARD_COUNT) ||
      !isCardIdArray(value.topCardIds) || !isCardIdArray(value.bottomCardIds) ||
      value.topCardIds.length + value.bottomCardIds.length !== MISSION_SUPPORT_CARD_COUNT) {
    throw new HttpsError('invalid-argument', 'Invalid Gorgoneion mission-support command.');
  }
  return {
    sessionId: value.sessionId,
    actorUid: value.actorUid,
    hostShipId: value.hostShipId,
    dockingRevision: value.dockingRevision as number,
    dealtCount: 0,
    cardIds: value.cardIds as MissionCardId[],
    requestId: value.requestId,
    topCardIds: value.topCardIds as MissionCardId[],
    bottomCardIds: value.bottomCardIds as MissionCardId[],
  };
}

function requireCurrentCaptain(
  actor: GorgoneionMissionSupportCallableSnapshot,
  players: readonly GorgoneionMissionSupportCallableSnapshot[],
  actorUid: string,
): void {
  if (!isActiveSessionMember(actor) || actor.get('role') !== 'player' ||
      actor.get('replacementRoleId') !== ROLE_ID || actor.get('replacementStatus') != null ||
      actor.get('activeConsoleRoleId') !== null || actor.get('seatId') !== null ||
      actor.get('escapeState') != null) {
    throw new HttpsError('permission-denied', 'Only the connected current Gorgoneion Captain may use mission support.');
  }
  const roleHolders = players.filter((player) => player.get('replacementRoleId') === ROLE_ID);
  if (roleHolders.length !== 1 || roleHolders[0]?.id !== actorUid || actor.id !== actorUid) {
    failClosed('The authoritative Gorgoneion Captain assignment is unavailable.');
  }
}

function requireCurrentMissionSupportContext(
  session: GorgoneionMissionSupportCallableSnapshot,
  _actor: GorgoneionMissionSupportCallableSnapshot,
  deckSnapshot: GorgoneionMissionSupportCallableSnapshot,
): CurrentMissionSupportContext {
  if (session.get('phase') !== 'active') {
    failClosed('Gorgoneion mission support is available only during active gameplay.');
  }
  const sessionData = snapshotData(session, 'The authoritative session state is malformed.');
  const admission = {
    activeVesselIds: sessionData.activeVesselIds,
    smallShipStates: sessionData.smallShipStates,
    smallShipId: SMALL_SHIP_ID,
    expansion: sessionData.expansion,
    capybaraEnabled: sessionData.capybaraEnabled,
  };
  if (!isExtraShipAdmitted(admission)) {
    failClosed('Gorgoneion is not admitted at an active core host.');
  }
  const smallShipStates = isRecord(sessionData.smallShipStates) ? sessionData.smallShipStates : undefined;
  const smallShipState = parseSmallShipState(smallShipStates?.[SMALL_SHIP_ID], SMALL_SHIP_ID);
  if (!smallShipState || smallShipState.hostShipId === null || smallShipState.dockingRevision < 1) {
    failClosed('The current Gorgoneion docking authority is unavailable.');
  }
  if (!deckSnapshot.exists) failClosed('The server-owned mission deck is missing.');
  const deckData = snapshotData(deckSnapshot, 'The server-owned mission deck is malformed.');
  const deckState = parseMissionDeckState(deckData);
  const dealtCount = deckState ? missionDeckDealtCount(deckData, deckState.order.length) : null;
  if (!deckState || dealtCount === null) {
    failClosed('The server-owned mission deck or deal cursor is malformed.');
  }
  if (dealtCount !== 0) {
    failClosed('Gorgoneion mission support is available only before the first mission card is dealt.');
  }
  return {
    session,
    actor: _actor,
    deckSnapshot,
    deckData,
    deckState,
    dealtCount,
    hostShipId: smallShipState.hostShipId,
    dockingRevision: smallShipState.dockingRevision,
  };
}

function projectionReply(
  sessionId: string,
  actorUid: string,
  context: CurrentMissionSupportContext,
): GorgoneionMissionSupportProjection {
  const cardIds = context.deckState.order.slice(0, MISSION_SUPPORT_CARD_COUNT);
  if (cardIds.length !== MISSION_SUPPORT_CARD_COUNT) {
    failClosed('The server-owned mission deck has fewer than five cards.');
  }
  return {
    status: 'available',
    sessionId,
    actorUid,
    hostShipId: context.hostShipId,
    dockingRevision: context.dockingRevision,
    dealtCount: 0,
    cardIds,
  };
}

function fingerprintFor(actorUid: string, command: ApplyCommand): CommandFingerprint {
  const topSet = new Set(command.topCardIds);
  const bottomSet = new Set(command.bottomCardIds);
  const normalizedTop = command.cardIds.filter((cardId) => topSet.has(cardId));
  const normalizedBottom = command.cardIds.filter((cardId) => bottomSet.has(cardId));
  return {
    action: ACTION,
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid,
    instanceId: null,
    expectedRevision: command.dockingRevision,
    payload: {
      hostShipId: command.hostShipId,
      dockingRevision: command.dockingRevision,
      dealtCount: command.dealtCount,
      inspectedCardIds: [...command.cardIds],
      topCardIds: normalizedTop,
      bottomCardIds: normalizedBottom,
    },
  };
}

function requireDocumentSnapshot(value: TransactionSnapshot | PlayerQuerySnapshot): TransactionSnapshot {
  if ('exists' in value && typeof value.exists === 'boolean' &&
      typeof value.get === 'function' && typeof value.data === 'function') {
    return value as TransactionSnapshot;
  }
  failClosed('An authoritative session document is unavailable.');
}

function requirePlayerQuery(value: TransactionSnapshot | PlayerQuerySnapshot): PlayerQuerySnapshot {
  if ('docs' in value && Array.isArray(value.docs)) return value as PlayerQuerySnapshot;
  failClosed('The current session player roster is unavailable.');
}

function hasSupportAction(deckData: Data): boolean {
  return deckData.gorgoneionSupportApplied === true ||
    (Object.hasOwn(deckData, 'gorgoneionMissionSupport') && deckData.gorgoneionMissionSupport != null);
}

function snapshotData(snapshot: GorgoneionMissionSupportCallableSnapshot, message: string): Data {
  const value = snapshot.data();
  if (!isRecord(value)) failClosed(message);
  return value;
}

function isCardIdArray(value: unknown, expectedLength?: number): value is MissionCardId[] {
  return Array.isArray(value) &&
    (expectedLength === undefined || value.length === expectedLength) &&
    value.every((cardId) => typeof cardId === 'string' && CARD_IDS.has(cardId)) &&
    new Set(value).size === value.length;
}

function sameCardIds(actual: readonly MissionCardId[], expected: readonly MissionCardId[]): boolean {
  return actual.length === expected.length && actual.every((cardId, index) => cardId === expected[index]);
}

function hasExactKeys(value: Data, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.size && keys.every((key) => expected.has(key));
}

function isRecord(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failClosed(message: string): never {
  throw new HttpsError('failed-precondition', message);
}

/** Reorder the inspected five mission cards once, through the command-receipt module. */
export function createApplyGorgoneionMissionSupportCallable(
  dependencies: GorgoneionMissionSupportCallableDependencies,
) {
  return async (request: GorgoneionMissionSupportCallableRequest): Promise<GorgoneionMissionSupportApplyReply> => {
    const actorUid = commandCallerUid(request.auth, 'Sign in before using Gorgoneion mission support.');
    const command = parseApplyCommand(request.data);
    if (command.actorUid !== actorUid) {
      throw new HttpsError('permission-denied', 'The inspected Gorgoneion projection belongs to another player.');
    }
    const fingerprint = fingerprintFor(actorUid, command);
    const sessionPath = `sessions/${command.sessionId}`;
    const deckPath = `${sessionPath}/serverState/missionDeck`;

    return dependencies.db.runTransaction(async (rawTransaction) => {
      const transaction = rawTransaction as Transaction;
      const [sessionRead, actorRead, playersRead, deckRead] = await Promise.all([
        transaction.get(dependencies.db.doc(sessionPath)),
        transaction.get(dependencies.db.doc(`${sessionPath}/players/${actorUid}`)),
        transaction.get(dependencies.db.collection(`${sessionPath}/players`)),
        transaction.get(dependencies.db.doc(deckPath)),
      ]);
      const session = requireDocumentSnapshot(sessionRead);
      const actor = requireDocumentSnapshot(actorRead);
      const players = requirePlayerQuery(playersRead);
      const deckSnapshot = requireDocumentSnapshot(deckRead);
      const fleetParts = await readFleetPartsWith(
        async (path) => requirePlayerQuery(await transaction.get(dependencies.db.collection(path))),
        command.sessionId, session,
      );
      const captainOnly = 'Only the connected current Gorgoneion Captain may use mission support.';
      let context: CurrentMissionSupportContext | undefined;
      const { outcome, reply } = await runCommandReceipt<GorgoneionMissionSupportApplyReply>(
        rawTransaction as CommandReceiptTransaction, dependencies.db, {
          admission: {
            action: 'applyGorgoneionMissionSupport',
            actor: { uid: actorUid, player: actor, now: new Date() },
            denialWording: {
              'missing-player': captainOnly, 'kicked': captainOnly, 'disconnected': captainOnly,
              'stale-presence': captainOnly, 'not-player-role': captainOnly,
            },
            // Before the receipt, as before: the sole current Captain replacement, then the session.
            authorize: () => {
              requireCurrentCaptain(actor, players.docs, actorUid);
              if (!session.exists) throw new HttpsError('not-found', 'No such session.');
            },
            preconditions: () => {
              // #679 round 13: arranging the mission deck pauses with the fleet for a pursuit
              // emergency; a replay skips this, so an arrangement committed before still replays.
              requirePursuitEmergencyWindowAbsent(session);
              context = requireCurrentMissionSupportContext(session, actor, deckSnapshot);
              if (hasSupportAction(context.deckData)) {
                failClosed('Gorgoneion mission support has already been used.');
              }
              if (command.hostShipId !== context.hostShipId) failClosed(GORGONEION_DOCK_CHANGED);
              // #647, fail closed: the one shared mission deck reaches every part of
              // the fleet, so support is admitted only while the fleet is one part.
              requireFleetPartAdmitted(fleetParts, { shipId: context.hostShipId },
                { shipIds: (fleetParts ?? []).flatMap((part) => part.vesselIds) }, GORGONEION_SPLIT_FLEET);
            },
            // A moved dock is refused, never stored.
            revision: {
              get current() { return context!.dockingRevision; },
              stale: (): never => failClosed(GORGONEION_DOCK_CHANGED),
            },
          },
          fingerprint,
          label: 'Gorgoneion mission-support',
          createdAt: dependencies.serverTimestamp(),
          isReply: (value): value is GorgoneionMissionSupportApplyReply => isSupportReply(value, fingerprint),
          receiptWrite: 'create',
          step: (): CommandStepResult<GorgoneionMissionSupportApplyReply> => {
            const current = context!;
            const inspectedTopFive = current.deckState.order.slice(0, MISSION_SUPPORT_CARD_COUNT);
            if (!sameCardIds(command.cardIds, inspectedTopFive)) {
              failClosed('The inspected mission cards changed. Refresh before applying support.');
            }

            const reordered = applyGorgoneionMissionSupport({
              deckState: current.deckState,
              phase: 'before-first-deal',
              dealtCount: 0,
              topCardIds: command.topCardIds,
              bottomCardIds: command.bottomCardIds,
            });
            if (!reordered) {
              throw new HttpsError('invalid-argument', 'Choose an exact partition of the inspected five cards.');
            }

            const topSet = new Set(command.topCardIds);
            const bottomSet = new Set(command.bottomCardIds);
            const normalizedTopCardIds = inspectedTopFive.filter((cardId) => topSet.has(cardId));
            const normalizedBottomCardIds = inspectedTopFive.filter((cardId) => bottomSet.has(cardId));
            const marker = {
              schemaVersion: 1,
              action: ACTION,
              requestId: command.requestId,
              actorUid,
              hostShipId: current.hostShipId,
              dockingRevision: current.dockingRevision,
              dealtCountBefore: 0,
              inspectedCardIds: inspectedTopFive,
              topCardIds: normalizedTopCardIds,
              bottomCardIds: normalizedBottomCardIds,
              createdAt: dependencies.serverTimestamp(),
            };
            return {
              kind: 'commit',
              reply: {
                status: 'committed',
                sessionId: command.sessionId,
                requestId: command.requestId,
                cardCount: MISSION_SUPPORT_CARD_COUNT,
              },
              writes: [
                { kind: 'update', reference: dependencies.db.doc(deckPath), fields: {
                  order: reordered.order,
                  gorgoneionSupportApplied: true,
                  gorgoneionMissionSupport: marker,
                  updatedAt: dependencies.serverTimestamp(),
                } },
                { kind: 'delete', reference: dependencies.db.doc(`${sessionPath}/gorgoneionMissionSupportViews/${actorUid}`) },
              ],
            };
          },
        },
      );
      return outcome === 'replayed'
        ? { status: 'replayed', sessionId: command.sessionId, requestId: command.requestId, cardCount: MISSION_SUPPORT_CARD_COUNT }
        : reply;
    });
  };
}

const GORGONEION_DOCK_CHANGED = 'The Gorgoneion dock changed. Refresh before using mission support.';

/** The committed support reply a receipt stores for this exact request. */
function isSupportReply(value: unknown, fingerprint: CommandFingerprint): value is GorgoneionMissionSupportApplyReply {
  return isRecord(value) && hasExactKeys(value, new Set(['status', 'sessionId', 'requestId', 'cardCount'])) &&
    value.status === 'committed' && value.sessionId === fingerprint.sessionId &&
    value.requestId === fingerprint.requestId && value.cardCount === MISSION_SUPPORT_CARD_COUNT;
}
