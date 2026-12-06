import { randomInt } from 'node:crypto';
import {
  FieldValue, getFirestore, type DocumentSnapshot, type Firestore, type Transaction,
} from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { isExtraShipAdmitted } from './extraShipAdmission';
import { fleetGroupRecord } from './fleetGroups';
import {
  resolveDoctorMedicalAid,
  resolveWarriorSalvage,
  wolfDamageScrapOpportunities,
} from './wolfAttackAftermath';
import { projectWolfAttackMemberView } from './wolfAttackAudience';
import { isWolfCalculationReceipt } from './wolfCombatMath';
import { isResourceShipId, type ResourceId } from './resources';
import { parseShuttleControl } from './shuttleControl';
import { shuttleDockingsAreParked, shuttleHostIsAllowed } from './craftOwnership';
import { parseSmallShipState, isSmallShipInMutiny } from './smallShip';
import { SHUTTLE_CARGO_TYPES } from './shuttleCargoTransfer';
import { CALLABLE_RUNTIME_OPTIONS } from './runtimeOptions';
import { admitActor } from './actor';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import { requireCandidateVesselsAvailable } from './candidateAvailability';
import { parseRetainedShuttles } from './retainedShuttles';
import {
  parseAttackScrapPickups, shipIsDestroyed, takeAttackScrapPickup, withCurrentShipDestruction,
} from './attackScrapPickups';
import { wolfAttackBlocksNormalMovement } from './wolfAttackDeclaration';
import { commandCallerUid, runCommandReceipt, type AdmissionDenial, type CommandStepResult } from './commandReceipt';
import type { CommandFingerprint, CommandReceiptDisposition } from './commandIdempotency';
import { withVesselStateRevisions } from './vesselStateRevisions';

type RecordValue = Record<string, unknown>;
type WolfAttackAftermathAction = 'doctor' | 'warrior-salvage' | 'collect-scrap';

export type WolfAttackAftermathCommand = Readonly<{
  sessionId: string;
  attackId: string;
  requestId: string;
  action: WolfAttackAftermathAction;
  selectedShipIds?: readonly string[];
  shuttleId?: 'macaw' | 'boa';
  targetShipId?: string;
}>;

function record(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fingerprintValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => fingerprintValuesEqual(value, right[index]));
  }
  if (!record(left) || !record(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && fingerprintValuesEqual(left[key], right[key]));
}

function canonicalId(value: unknown, max = 128): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && /^[\w-]+$/.test(value);
}

/** Exact command allowlist: results, dice, targets outside the printed choice, and extras are never accepted. */
export function parseWolfAttackAftermathCommand(value: unknown): WolfAttackAftermathCommand | null {
  if (!record(value) || !canonicalId(value.sessionId) || !canonicalId(value.attackId, 160) ||
      !canonicalId(value.requestId) || typeof value.action !== 'string') return null;
  const common = ['sessionId', 'attackId', 'requestId', 'action'];
  if (value.action === 'doctor') {
    if (Object.keys(value).length !== common.length + 1 ||
        !Object.hasOwn(value, 'selectedShipIds') || !Array.isArray(value.selectedShipIds) ||
        value.selectedShipIds.length < 1 || value.selectedShipIds.length > 8 ||
        value.selectedShipIds.some((id) => typeof id !== 'string' || !isResourceShipId(id)) ||
        new Set(value.selectedShipIds).size !== value.selectedShipIds.length) return null;
    return { sessionId: value.sessionId, attackId: value.attackId, requestId: value.requestId,
      action: 'doctor', selectedShipIds: [...value.selectedShipIds] as string[] };
  }
  if (value.action === 'warrior-salvage') {
    if (Object.keys(value).length !== common.length) return null;
    return { sessionId: value.sessionId, attackId: value.attackId, requestId: value.requestId,
      action: 'warrior-salvage' };
  }
  if (value.action === 'collect-scrap') {
    if (Object.keys(value).length !== common.length + 2 ||
        (value.shuttleId !== 'macaw' && value.shuttleId !== 'boa') ||
        !canonicalId(value.targetShipId) || !isResourceShipId(value.targetShipId)) return null;
    return { sessionId: value.sessionId, attackId: value.attackId, requestId: value.requestId,
      action: 'collect-scrap', shuttleId: value.shuttleId, targetShipId: value.targetShipId };
  }
  return null;
}

/** A connected player aboard a ship with no pending replacement. */
function activeAftermathPlayer(actor: DocumentSnapshot, uid: string): boolean {
  return admitActor(['active-player', 'player-role', 'not-escaping'], { uid, player: actor, now: new Date() }).admitted &&
    actor.get('replacementStatus') == null;
}

function currentRole(actor: DocumentSnapshot, uid: string, roleId: string): void {
  if (actor.id !== uid || !activeAftermathPlayer(actor, uid) || actor.get('replacementRoleId') !== roleId ||
      actor.get('activeConsoleRoleId') !== null || actor.get('seatId') !== null) {
    throw new HttpsError('permission-denied', `Only the current ${roleId} may record this aftermath action.`);
  }
}

function currentAftermathActor(actor: DocumentSnapshot, uid: string, command: WolfAttackAftermathCommand,
  session: RecordValue): void {
  if (command.action === 'doctor') {
    currentRole(actor, uid, 'doctor');
    return;
  }
  if (command.action === 'warrior-salvage') {
    currentRole(actor, uid, 'warrior-captain');
    return;
  }
  if (!activeAftermathPlayer(actor, uid)) {
    throw new HttpsError('permission-denied', 'A connected shuttle operator is required.');
  }
  const shuttleId = command.shuttleId!;
  const roleId = shuttleId === 'macaw' ? 'capybara-captain' : 'capybara-recycler';
  if (actor.get('assignedRoleId') !== roleId ||
      shuttleId === 'macaw' && actor.get('activeConsoleRoleId') !== roleId) {
    throw new HttpsError('permission-denied', `Only the current ${shuttleId === 'macaw' ? 'Macaw holder' : 'Boa Recycler'} may collect Scrap.`);
  }
  const control = parseShuttleControl(session.shuttleControl)?.[shuttleId];
  if (!control || control.holderUid !== uid || control.ownerRoleId !== roleId) {
    throw new HttpsError('permission-denied', `Only the current ${shuttleId === 'macaw' ? 'Macaw holder' : 'Boa Recycler'} may collect Scrap.`);
  }
}

function safeCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function postFinalizationBinding(state: RecordValue, revision: unknown):
  Readonly<{ finalizationRevision: number; postFinalizationRevision: number }> | undefined {
  if (!Number.isSafeInteger(revision) || (revision as number) < 1) return undefined;
  const hasFinalizationRevision = Object.hasOwn(state, 'finalizationRevision');
  const hasPostFinalizationRevision = Object.hasOwn(state, 'postFinalizationRevision');
  if (!hasFinalizationRevision && !hasPostFinalizationRevision) {
    return { finalizationRevision: revision as number, postFinalizationRevision: 0 };
  }
  const finalizationRevision = state.finalizationRevision;
  const postFinalizationRevision = state.postFinalizationRevision;
  if (!Number.isSafeInteger(finalizationRevision) || (finalizationRevision as number) < 1 ||
      !safeCounter(postFinalizationRevision) ||
      revision !== (finalizationRevision as number) + (postFinalizationRevision as number)) return undefined;
  return { finalizationRevision: finalizationRevision as number, postFinalizationRevision };
}

function boundFingerprint(command: WolfAttackAftermathCommand, actorUid: string): RecordValue {
  return {
    action: `wolf-attack-aftermath:${command.action}`,
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid,
    attackId: command.attackId,
    payload: command.action === 'doctor'
      ? { selectedShipIds: command.selectedShipIds }
      : command.action === 'collect-scrap'
        ? { shuttleId: command.shuttleId, targetShipId: command.targetShipId }
        : {},
  };
}

/**
 * How a stored aftermath fingerprint, in the shape these receipts have always
 * stored, compares with this command: anything but a record is another
 * action, another actor is a foreign request, and any other difference is a
 * different choice.
 */
function aftermathDisposition(stored: unknown, fingerprint: RecordValue): CommandReceiptDisposition {
  if (!record(stored)) return { kind: 'collision' };
  if (stored.actorUid !== fingerprint.actorUid) return { kind: 'foreign-actor' };
  return fingerprintValuesEqual(stored, fingerprint) ? { kind: 'replay' } : { kind: 'collision' };
}

/** Only a committed aftermath reply is ever stored, so only one replays. */
function isAftermathReply(value: unknown): value is RecordValue {
  return record(value) && value.status === 'committed';
}

/** The declared console an aftermath action names: the replacement role or shuttle role it acts as. */
function aftermathHolderUid(actor: DocumentSnapshot, uid: string, command: WolfAttackAftermathCommand): string | undefined {
  if (command.action !== 'collect-scrap') {
    const roleId = command.action === 'doctor' ? 'doctor' : 'warrior-captain';
    return actor.id === uid && actor.get('replacementRoleId') === roleId &&
      actor.get('activeConsoleRoleId') === null && actor.get('seatId') === null ? uid : undefined;
  }
  const roleId = command.shuttleId === 'macaw' ? 'capybara-captain' : 'capybara-recycler';
  return actor.get('assignedRoleId') === roleId &&
    (command.shuttleId !== 'macaw' || actor.get('activeConsoleRoleId') === roleId) ? uid : undefined;
}

/** Each aftermath action keeps the refusals its players already see. */
function aftermathDenialWording(command: WolfAttackAftermathCommand): Readonly<Partial<Record<AdmissionDenial, string>>> {
  const roleRefusal = command.action === 'doctor' ? 'Only the current doctor may record this aftermath action.'
    : command.action === 'warrior-salvage' ? 'Only the current warrior-captain may record this aftermath action.'
      : `Only the current ${command.shuttleId === 'macaw' ? 'Macaw holder' : 'Boa Recycler'} may collect Scrap.`;
  const inactiveRefusal = command.action === 'collect-scrap' ? 'A connected shuttle operator is required.' : roleRefusal;
  return {
    ...Object.fromEntries((['missing-player', 'kicked', 'disconnected', 'stale-presence', 'not-player-role'] as const)
      .map((denial) => [denial, inactiveRefusal])),
    'not-console-holder': roleRefusal,
  };
}

/** Carried Scrap waits while a later attack holds the fleet, since shuttles do not move then. */
function requireCarriedScrapReleased(attack: DocumentSnapshot): void {
  if (attack.exists && wolfAttackBlocksNormalMovement(attack.data())) {
    throw new HttpsError('failed-precondition', 'Carried Scrap cannot be collected while a Wolf attack is active.');
  }
}

function actionState(value: unknown): RecordValue {
  if (value === undefined) return {};
  if (!record(value)) throw new HttpsError('failed-precondition', 'The private aftermath ledger is malformed.');
  return { ...value };
}

function damageResults(receipt: RecordValue): Array<{
  target: string; amount: number; draws: Array<{ casualty: boolean }>;
  population: number; state: { damagedSystemIds: string[]; destroyed: boolean };
}> {
  if (!Array.isArray(receipt.fleetDamage)) throw new HttpsError('failed-precondition', 'The combat damage receipt is unavailable.');
  return receipt.fleetDamage.map((raw) => {
    const target = record(raw) ? raw.target : undefined;
    if (!record(raw) || typeof target !== 'string' || !isResourceShipId(target) || !safeCounter(raw.amount) ||
        !safeCounter(raw.population) || !safeCounter(raw.populationBefore) || !record(raw.state) ||
        typeof raw.state.destroyed !== 'boolean' || !Array.isArray(raw.state.damagedSystemIds) ||
        !Array.isArray(raw.draws) || raw.draws.some((draw) => !record(draw) || typeof draw.casualty !== 'boolean')) {
      throw new HttpsError('failed-precondition', 'The combat damage receipt is malformed.');
    }
    return { target, amount: raw.amount, population: raw.population,
      draws: raw.draws.map((draw) => ({ casualty: (draw as RecordValue).casualty as boolean })),
      state: { destroyed: raw.state.destroyed,
        damagedSystemIds: raw.state.damagedSystemIds as string[] } };
  });
}

function safeCargo(value: unknown, shuttleId: 'macaw' | 'boa'): RecordValue {
  if (value === undefined) return { scrap: 0 };
  if (!record(value)) throw new HttpsError('failed-precondition', 'The shuttle cargo ledger is malformed.');
  const allowed = SHUTTLE_CARGO_TYPES[shuttleId] as readonly ResourceId[];
  if (Object.keys(value).some((key) => !allowed.includes(key as ResourceId)) ||
      Object.values(value).some((amount) => !safeCounter(amount))) {
    throw new HttpsError('failed-precondition', 'The shuttle cargo ledger is malformed.');
  }
  return { ...value, scrap: (value.scrap as number | undefined) ?? 0 };
}

function currentView(sessionId: string, state: RecordValue, serverTime: string): RecordValue {
  try {
    return projectWolfAttackMemberView({ sessionId, state, serverTime }) as unknown as RecordValue;
  } catch {
    throw new HttpsError('failed-precondition', 'The member-safe attack result cannot be projected.');
  }
}

type ScrapCustody = Readonly<{ shuttleId: 'macaw' | 'boa'; targetShipId: string; actorRoleId: string }>;

/**
 * The current holder may collect only a pickup its shuttle can reach: a unique
 * dock at a live target, or retained custody from the destroyed target.
 * `opportunity` is the pending pickup, or undefined when there is none.
 */
async function requireScrapCustody(tx: Transaction, db: Firestore, command: WolfAttackAftermathCommand,
  actor: DocumentSnapshot, sessionData: RecordValue, uid: string,
  opportunity: Readonly<{ destroyed: boolean }> | undefined): Promise<ScrapCustody> {
  const shuttleId = command.shuttleId!;
  const targetShipId = command.targetShipId!;
  const actorExpectedRole = shuttleId === 'macaw' ? 'capybara-captain' : 'capybara-recycler';
  if (shuttleId === 'macaw') {
    if (actor.get('activeConsoleRoleId') !== actorExpectedRole || actor.get('assignedRoleId') !== actorExpectedRole) {
      throw new HttpsError('permission-denied', 'Only the current Macaw holder may collect Scrap.');
    }
  } else if (actor.get('assignedRoleId') !== actorExpectedRole) {
    throw new HttpsError('permission-denied', 'Only the current Boa Recycler may collect Scrap.');
  }
  if (sessionData.phase !== 'active' || sessionData.capybaraEnabled === false) {
    throw new HttpsError('failed-precondition', 'The Capybara Scrap authority is unavailable.');
  }
  const activeVesselIds = sessionData.activeVesselIds;
  const rawDockings = sessionData.shuttleDockings;
  const controls = parseShuttleControl(sessionData.shuttleControl);
  const control = controls?.[shuttleId];
  if (!Array.isArray(activeVesselIds) || !activeVesselIds.includes('capybara') ||
      !activeVesselIds.includes(targetShipId) ||
      activeVesselIds.some((id) => typeof id !== 'string' || !isResourceShipId(id)) ||
      !Array.isArray(rawDockings) || !shuttleDockingsAreParked(rawDockings as never, activeVesselIds) ||
      !shuttleHostIsAllowed(shuttleId, targetShipId) ||
      !control || control.holderUid !== uid || control.ownerRoleId !== actorExpectedRole) {
    throw new HttpsError('failed-precondition', 'The authoritative Capybara shuttle and fleet state is unavailable.');
  }
  const groupId = actor.get('fleetGroupId');
  if (typeof groupId !== 'string' || groupId.length < 1) {
    throw new HttpsError('permission-denied', 'This shuttle holder has no current fleet group.');
  }
  const groupSnapshot = await tx.get(db.doc(`sessions/${command.sessionId}/fleetGroups/${groupId}`));
  const group = groupSnapshot.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
  if (!group || group.id !== groupId || !group.memberUids.includes(uid) || !group.vesselIds.includes(targetShipId)) {
    throw new HttpsError('permission-denied', 'The selected ship is outside this shuttle holder’s fleet group.');
  }
  const retained = parseRetainedShuttles(sessionData.retainedShuttles);
  if (!retained) throw new HttpsError('failed-precondition', 'The retained shuttle custody is malformed.');
  const retainedEntry = retained[shuttleId];
  const dockingRows = rawDockings.filter((row) => record(row) && row.shuttleId === shuttleId);
  if (!opportunity) {
    throw new HttpsError('failed-precondition', 'That ship has no collectable Scrap opportunity from this attack.');
  }
  // A live target's pickup is reachable only from a unique dock there. A ship
  // destroyed by its attack still earned its pickup; the only craft at that
  // location is the one its current holder retained from that destroyed host.
  const dockedAtLiveTarget = !opportunity.destroyed && retainedEntry === undefined &&
    dockingRows.length === 1 && dockingRows[0]?.shipId === targetShipId;
  const retainedAtDestroyedTarget = opportunity.destroyed && dockingRows.length === 0 &&
    retainedEntry?.status === 'retained' && retainedEntry.ownerRoleId === actorExpectedRole &&
    retainedEntry.holderUid === uid && retainedEntry.destroyedHostShipId === targetShipId &&
    retainedEntry.controlRevision === control.revision;
  if (!dockedAtLiveTarget && !retainedAtDestroyedTarget) {
    throw new HttpsError('failed-precondition', `${shuttleId === 'macaw' ? 'Macaw' : 'Boa'} must be docked at a live Scrap target or retained from its destroyed host.`);
  }
  return { shuttleId, targetShipId, actorRoleId: actorExpectedRole };
}

/** The shuttle cargo map after adding exactly one Scrap to the collecting shuttle. */
function cargoWithOneMoreScrap(sessionData: RecordValue, shuttleId: 'macaw' | 'boa'): RecordValue {
  const cargoRoot = record(sessionData.shuttleCargo) ? { ...sessionData.shuttleCargo } : {};
  const cargo = safeCargo(cargoRoot[shuttleId], shuttleId);
  if (!safeCounter(cargo.scrap) || cargo.scrap >= Number.MAX_SAFE_INTEGER) {
    throw new HttpsError('failed-precondition', 'The shuttle cannot safely hold another Scrap.');
  }
  cargoRoot[shuttleId] = { ...cargo, scrap: cargo.scrap + 1 };
  return cargoRoot;
}

export const resolveWolfAttackAftermath = onCall<{
  sessionId?: unknown; attackId?: unknown; requestId?: unknown; action?: unknown;
  selectedShipIds?: unknown; shuttleId?: unknown; targetShipId?: unknown;
}>(CALLABLE_RUNTIME_OPTIONS, async (request) => {
  const uid = commandCallerUid(request.auth, 'Sign in before recording attack aftermath.');
  const command = parseWolfAttackAftermathCommand(request.data);
  if (!command) throw new HttpsError('invalid-argument', 'Invalid Wolf attack aftermath choice.');

  const db = getFirestore();
  const sessionRef = db.doc(`sessions/${command.sessionId}`);
  const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
  const stateRef = db.doc(`sessions/${command.sessionId}/wolfAttackState/current`);
  const audienceRef = db.doc(`sessions/${command.sessionId}/wolfAttackAudience/current`);
  const fingerprint = boundFingerprint(command, uid);
  // The command's identity for the module; its receipts keep storing the
  // older aftermath fingerprint above, so every stored receipt still replays.
  const identity: CommandFingerprint = {
    action: `wolf-attack-aftermath:${command.action}`, sessionId: command.sessionId, requestId: command.requestId,
    actorUid: uid, instanceId: null, expectedRevision: null, payload: { attackId: command.attackId },
  };

  return db.runTransaction(async (tx) => {
    const [session, actor, attack] = await Promise.all([
      tx.get(sessionRef), tx.get(actorRef), tx.get(stateRef),
    ]);
    if (!session.exists) throw new HttpsError('not-found', 'No such session.');
    const sessionData = session.data() ?? {};
    const collectsScrap = command.action === 'collect-scrap';
    const isCurrentAttack = session.get('phase') === 'active' && attack.exists &&
      attack.get('status') === 'resolved' && attack.get('attackId') === command.attackId &&
      Number.isSafeInteger(attack.get('turn')) && (collectsScrap || attack.get('turn') === session.get('currentTurn'));
    const stateData = attack.data() ?? {};
    const revisionBinding = postFinalizationBinding(stateData, attack.get('revision'));
    const requireCurrentResolvedAttack = () => {
      if (!isCurrentAttack) throw new HttpsError('failed-precondition', 'This aftermath belongs to a stale or unresolved attack.');
      if (!revisionBinding) {
        throw new HttpsError('failed-precondition', 'The resolved attack revision is not bound to its finalization.');
      }
    };
    let actorRoleId = command.action === 'doctor' ? 'doctor'
      : command.action === 'warrior-salvage' ? 'warrior-captain'
        : command.shuttleId === 'macaw' ? 'capybara-captain' : 'capybara-recycler';
    const { outcome, reply } = await runCommandReceipt(tx, db, {
      admission: {
        action: 'resolveWolfAttackAftermath',
        actor: { uid, player: actor, consoleHolderUid: aftermathHolderUid(actor, uid, command), now: new Date() },
        // The current role or shuttle custody, escape included, as before.
        authorize: () => currentAftermathActor(actor, uid, command, sessionData),
        denialWording: aftermathDenialWording(command),
        preconditions: () => {
          // #679 round 13: the aftermath pauses with the fleet for a pursuit emergency; a pickup
          // stays collectible past the cycle, and a replay skips this.
          requirePursuitEmergencyWindowAbsent(session);
          // Carried Scrap from an attack a later attack replaced stays collectable.
          if (!(collectsScrap && !isCurrentAttack && session.get('phase') === 'active')) requireCurrentResolvedAttack();
        },
        // The current resolved attack is checked above; carried Scrap's hold is
        // checked in the step after its custody, as before.
        wolfAttackException: () => undefined,
      },
      fingerprint: identity,
      storedFingerprint: { value: fingerprint, disposition: (stored) => aftermathDisposition(stored, fingerprint) },
      receiptFields: { record: () => ({ actorRoleId }) },
      label: 'aftermath',
      createdAt: FieldValue.serverTimestamp(),
      isReply: isAftermathReply,
      replayed: (stored) => ({ ...stored, status: 'replayed' }),
      step: async (): Promise<CommandStepResult<RecordValue>> => {
        if (!isCurrentAttack) {
          // A later attack replaced this attack's state; its uncollected pickups
          // were carried into the session's server-owned pickup ledger.
          requireCandidateVesselsAvailable(session, ['capybara', command.targetShipId!]);
          const stored = parseAttackScrapPickups(sessionData.attackScrapPickups);
          if (!stored) throw new HttpsError('failed-precondition', 'The attack Scrap pickup ledger is malformed.');
          const ledger = withCurrentShipDestruction(stored, sessionData.shipDamage);
          const taken = takeAttackScrapPickup(ledger, command.targetShipId!, command.attackId);
          const custody = await requireScrapCustody(tx, db, command, actor, sessionData, uid, taken?.pickup);
          requireCarriedScrapReleased(attack);
          actorRoleId = custody.actorRoleId;
          const reply = { status: 'committed', sessionId: command.sessionId, attackId: command.attackId,
            requestId: command.requestId, action: command.action, targetShipId: custody.targetShipId,
            shuttleId: custody.shuttleId, scrapGained: 1 };
          return { kind: 'commit', reply, writes: [{ kind: 'update', reference: sessionRef, fields: {
            shuttleCargo: cargoWithOneMoreScrap(sessionData, custody.shuttleId),
            attackScrapPickups: taken!.ledger,
            updatedAt: FieldValue.serverTimestamp(),
          } }] };
        }
        if (!revisionBinding) throw new Error('A current resolved attack carries its finalization binding.');
        if (command.action === 'collect-scrap') {
          requireCandidateVesselsAvailable(session, ['capybara', command.targetShipId!]);
        }
        const receipt = attack.get('calculationReceipt');
        if (!isWolfCalculationReceipt(receipt)) throw new HttpsError('failed-precondition', 'The private combat receipt is unavailable.');
        const damage = damageResults(receipt as unknown as RecordValue);
        const turn = attack.get('turn') as number;
        const now = new Date().toISOString();
        const privateAftermath = actionState(attack.get('aftermath'));
        const memberResults = Array.isArray(attack.get('memberResults'))
          ? [...attack.get('memberResults') as unknown[]] : [];
        const sessionPatch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
        let publicResults: RecordValue[] = [];
        let privateResult: RecordValue;

        if (command.action === 'doctor') {
          if (privateAftermath.doctor !== undefined) {
            throw new HttpsError('failed-precondition', 'Doctor Medical Aid was already committed for this attack.');
          }
          const selected = command.selectedShipIds ?? [];
          const populations = record(sessionData.shipSurvivors) ? sessionData.shipSurvivors : {};
          const rawResources = record(sessionData.shipResources) ? sessionData.shipResources : {};
          const populationBeforeByTarget: Record<string, number> = Object.fromEntries(damage.map(({ target }) => {
            const item = (receipt as unknown as RecordValue).fleetDamage as RecordValue[];
            const source = item.find((entry) => entry.target === target)!;
            return [target, source.populationBefore as number];
          }));
          const resourcesByTarget: Record<string, { food: number; water: number }> = {};
          selected.forEach((shipId) => {
            const stored = rawResources[shipId];
            if (!record(stored) || !safeCounter(stored.food) || !safeCounter(stored.water)) {
              throw new HttpsError('failed-precondition', `The ${shipId} food and water stores are unavailable.`);
            }
            resourcesByTarget[shipId] = { food: stored.food, water: stored.water };
          });
          for (const target of damage) {
            if (selected.includes(target.target) && populations[target.target] !== target.population) {
              throw new HttpsError('failed-precondition', `${target.target} survivors changed after this attack.`);
            }
          }
          let result: ReturnType<typeof resolveDoctorMedicalAid>;
          try {
            result = resolveDoctorMedicalAid({ shipResults: damage, populationBeforeByTarget,
              resourcesByTarget, selectedShipIds: selected });
          } catch (cause) {
            throw new HttpsError('failed-precondition', cause instanceof Error ? cause.message : 'Doctor Medical Aid was rejected.');
          }
          for (const shipId of selected) {
            const newPopulation = result.populationByTarget[shipId];
            sessionPatch[`shipSurvivors.${shipId}`] = newPopulation;
            const resources = result.resourcesByTarget[shipId];
            if (resources) {
              sessionPatch[`shipResources.${shipId}.food`] = resources.food;
              sessionPatch[`shipResources.${shipId}.water`] = resources.water;
            }
          }
          publicResults = result.mitigated.map((entry) => ({
            status: 'committed', range: 'boarding', sourceId: 'doctor-medical-aid',
            targetId: entry.shipId, bearing: null, contactReference: `${entry.shipId} medical-aid result`,
            effect: `Doctor Medical Aid prevents ${entry.casualtiesPrevented} population casualty${entry.casualtiesPrevented === 1 ? '' : 'ies'}`,
            outcome: { casualtiesPrevented: entry.casualtiesPrevented,
              foodSpent: entry.foodSpent, waterSpent: entry.waterSpent }, serverTime: now,
          }));
          privateResult = { action: command.action, actorUid: uid, actorRoleId, turn,
            selectedShipIds: [...selected], mitigated: result.mitigated, committedAt: now };
          privateAftermath.doctor = privateResult;
        } else if (command.action === 'warrior-salvage') {
          if (privateAftermath.warriorSalvage !== undefined) {
            throw new HttpsError('failed-precondition', 'Warrior Salvage Drones were already resolved for this attack.');
          }
          const activeVesselIds = sessionData.activeVesselIds;
          const smallShipStates = sessionData.smallShipStates;
          const smallShip = record(smallShipStates) ? parseSmallShipState(smallShipStates.warrior, 'warrior') : undefined;
          if (!Array.isArray(activeVesselIds) || activeVesselIds.some((id) => typeof id !== 'string' || !isResourceShipId(id)) ||
              !isExtraShipAdmitted({ smallShipId: 'warrior', activeVesselIds,
                smallShipStates: smallShipStates ?? {}, expansion: sessionData.expansion ?? 'base',
                capybaraEnabled: sessionData.capybaraEnabled }) || !smallShip ||
              smallShip.hostShipId === null || !activeVesselIds.includes(smallShip.hostShipId) ||
              smallShip.cycle.turn !== turn || !smallShip.cycle.charges.includes('salvage-drones') ||
              isSmallShipInMutiny(smallShip)) {
            throw new HttpsError('failed-precondition', 'Warrior must be admitted, charged for Salvage Drones, and free of mutiny.');
          }
          const rangeReceipts = (receipt as unknown as RecordValue).ranges as RecordValue[];
          if (!Array.isArray(rangeReceipts) || rangeReceipts.some((range) => !record(range) || !record(range.damageByInstance))) {
            throw new HttpsError('failed-precondition', 'The private range damage receipts are malformed.');
          }
          let result: ReturnType<typeof resolveWarriorSalvage>;
          try {
            result = resolveWarriorSalvage({
              ranges: rangeReceipts.map((range) => {
                const values = range.damageByInstance as RecordValue;
                if (Object.values(values).some((amount) => !safeCounter(amount))) {
                  throw new HttpsError('failed-precondition', 'The private range damage receipts are malformed.');
                }
                return { damageByInstance: values as unknown as Record<string, number> };
              }),
              fleetDamage: damage.map(({ target, amount }) => ({ target, amount })),
              memberResults: memberResults.filter(record).map((row) => ({
                sourceId: String(row.sourceId), outcome: record(row.outcome) ? row.outcome : {},
              })),
              randomInt: (upperBound) => randomInt(upperBound),
            });
          } catch (cause) {
            throw new HttpsError('failed-precondition', cause instanceof Error ? cause.message : 'Warrior Salvage Drones were rejected.');
          }
          const hostResources = sessionData.shipResources;
          const host = record(hostResources) ? hostResources[smallShip.hostShipId] : undefined;
          if (!record(host) || !safeCounter(host.materials) || result.materialsGained > Number.MAX_SAFE_INTEGER - host.materials) {
            throw new HttpsError('failed-precondition', 'The docked host material ledger is unavailable.');
          }
          sessionPatch[`shipResources.${smallShip.hostShipId}.materials`] = host.materials + result.materialsGained;
          publicResults = [{ status: 'committed', range: 'boarding', sourceId: 'warrior-salvage-drones',
            targetId: smallShip.hostShipId, bearing: null, contactReference: `${smallShip.hostShipId} materials`,
            effect: 'Warrior salvage recovered materials from the committed attack damage',
            outcome: { materialsGained: result.materialsGained }, serverTime: now }];
          privateResult = { action: command.action, actorUid: uid, actorRoleId, turn,
            hostShipId: smallShip.hostShipId, damageDice: result.damageDice,
            materialsGained: result.materialsGained, committedAt: now };
          privateAftermath.warriorSalvage = privateResult;
        } else {
          const targetDamage = damage.find((row) => row.target === command.targetShipId);
          const { shuttleId, targetShipId, actorRoleId: custodyRoleId } = await requireScrapCustody(tx, db, command,
            actor, sessionData, uid, targetDamage && targetDamage.amount >= 3
              // A ship destroyed after its attack keeps its pickup for the shuttle retained from it.
              ? { destroyed: targetDamage.state.destroyed || shipIsDestroyed(sessionData.shipDamage, targetDamage.target) }
              : undefined);
          actorRoleId = custodyRoleId;
          const opportunities = wolfDamageScrapOpportunities(command.attackId,
            damage.map(({ target, amount, draws }) => ({ target, amount, draws })));
          if (!opportunities.some((row) => row.shipId === targetShipId)) {
            throw new HttpsError('failed-precondition', 'That ship has no collectable Scrap opportunity from this attack.');
          }
          const claims = record(privateAftermath.scrapClaims) ? { ...privateAftermath.scrapClaims } : {};
          if (claims[targetShipId] !== undefined) {
            throw new HttpsError('failed-precondition', 'This attack’s Scrap opportunity has already been collected.');
          }
          sessionPatch.shuttleCargo = cargoWithOneMoreScrap(sessionData, shuttleId);
          const claim = { shuttleId, actorUid: uid, actorRoleId, requestId: command.requestId, scrap: 1, committedAt: now };
          claims[targetShipId] = claim;
          privateAftermath.scrapClaims = claims;
          publicResults = [{ status: 'committed', range: 'boarding', sourceId: `capybara-scrap-collection-${shuttleId}`,
            targetId: targetShipId, bearing: null, contactReference: `${targetShipId} Scrap opportunity`,
            effect: `${shuttleId === 'macaw' ? 'Macaw' : 'Boa'} collected one Scrap from the attack aftermath`,
            outcome: { scrapGained: 1 }, serverTime: now }];
          privateResult = { action: command.action, actorUid: uid, actorRoleId, turn,
            targetShipId, shuttleId, scrapGained: 1, committedAt: now };
        }

        const nextRevision = (attack.get('revision') as number) + 1;
        const nextPostFinalizationRevision = revisionBinding.postFinalizationRevision + 1;
        if (!Number.isSafeInteger(nextRevision) || nextRevision < 2 ||
            !Number.isSafeInteger(nextPostFinalizationRevision)) {
          throw new HttpsError('failed-precondition', 'The attack result revision is invalid.');
        }
        const nextState: RecordValue = {
          ...stateData,
          revision: nextRevision,
          finalizationRevision: revisionBinding.finalizationRevision,
          postFinalizationRevision: nextPostFinalizationRevision,
          memberResults: [...memberResults, ...publicResults],
          aftermath: privateAftermath,
          updatedAt: FieldValue.serverTimestamp(),
        };
        const publicView = currentView(command.sessionId, nextState, now);
        const reply = command.action === 'warrior-salvage'
          ? { status: 'committed', sessionId: command.sessionId, attackId: command.attackId,
            action: command.action,
            requestId: command.requestId, materialsGained: privateResult.materialsGained,
            damageDice: privateResult.damageDice }
          : { status: 'committed', sessionId: command.sessionId, attackId: command.attackId,
            requestId: command.requestId, action: command.action,
            ...(command.action === 'doctor' ? { mitigated: privateResult.mitigated } :
              { targetShipId: privateResult.targetShipId, shuttleId: privateResult.shuttleId, scrapGained: 1 }) };

        return { kind: 'commit', reply, writes: [
          { kind: 'update', reference: sessionRef, fields: withVesselStateRevisions(session, sessionPatch) },
          { kind: 'update', reference: stateRef, fields: nextState },
          { kind: 'set', reference: audienceRef, fields: publicView },
        ] };
      },
    });
    // A Scrap pickup has no expiry, so its committed receipt stays replayable
    // for the current holder after its attack stops being the current attack;
    // any other aftermath replays only for the current resolved attack.
    if (outcome === 'replayed' && !collectsScrap) requireCurrentResolvedAttack();
    return reply;
  });
});
