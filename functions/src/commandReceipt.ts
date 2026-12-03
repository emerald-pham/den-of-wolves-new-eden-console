import {
  ACTION_AUDIT_RESOLUTION_SOURCE_BY_ACTION,
  actionAuditRecordMatches,
  buildActionAuditDetailRecord,
  buildActionAuditRecord,
  type ActionAuditAction,
  type ActionAuditDetail,
  type ActionAuditRecord,
} from './actionAudit';
import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';
import {
  ACTION_ADMISSION,
  type ActionAdmissionDeclaration,
  type AdmissionPath,
  type DeclaredActionName,
} from './actionAdmission';
import { admitActor, signedInUid, type ActorDenial, type ActorSnapshots } from './actor';
import { commandError, REQUEST_RECOVERY_GUIDANCE, type CommandErrorKind } from './commandErrors';
import {
  commandReceiptDisposition,
  type CommandFingerprint,
  type CommandReceiptDisposition,
} from './commandIdempotency';
import { wolfAttackBlocksNormalMovement } from './wolfAttackDeclaration';

/**
 * The command-receipt module runs the envelope every game action shares, inside
 * the action's own Firestore transaction:
 *
 * 1. admit the caller through one of the action's declared actor paths, then
 *    run the action's own authorization for anything its row cannot express;
 * 2. read the command receipt and its standardized audit;
 * 3. recognise a retry, refusing a foreign actor or a changed command;
 * 4. on replay, validate the audit or backfill a missing one, then backfill a
 *    missing facilitator detail the action declares;
 * 5. refuse an audit, or a record the action writes beside its receipt, that
 *    has no bound receipt (an action outside the audit contract reads no audit);
 * 6. run the action's call-site preconditions, then its declared Wolf-attack
 *    hold, an actor rule its row declares to check after the receipt, and its
 *    revision rule, then refuse a record keyed by the revision the command
 *    commits that has no bound receipt;
 * 7. run the action's domain step, which commits or is a terminal no-op;
 * 8. write the domain writes, audit, facilitator detail and receipt together.
 *
 * Steps 1 and 6 enforce the action's row in the admission declaration table
 * (`actionAdmission.ts`). The actor module answers the actor paths from
 * snapshots the action read inside the same transaction; the existing
 * attack-state predicate stays the one definition of "an attack blocks this";
 * a revision mismatch stores the action's stale reply with no audit (or, for an
 * action that keeps it unstored, returns it with no write at all). Each
 * failed requirement is refused with one shared denial code and slug; an
 * action may keep the wording its players already see.
 *
 * An action supplies its declared name, its actor snapshots, its current
 * revision and stale reply, its fingerprint, its domain step and its audit
 * classification.
 *
 * Stored shapes are the wire contract: the receipt at
 * `sessions/{sessionId}/commandReceipts/{requestId}` is
 * `{ fingerprint, result, createdAt }`, and the audit and detail keep the
 * shapes in `actionAudit.ts`. An action whose receipts were stored differently
 * before the module (its own fingerprint shape, fields beside the wire fields,
 * create semantics or its own receipt document) declares that, so its stored
 * receipts keep replaying and keep their shape.
 */

type Fields = Record<string, unknown>;

/** The minimal snapshot shape the envelope reads. */
export interface CommandReceiptSnapshot {
  readonly exists: boolean;
  get(field: string): unknown;
  data(): unknown;
}

/** The subset of a Firestore transaction the envelope uses. */
export interface CommandReceiptTransaction {
  get(reference: unknown): Promise<CommandReceiptSnapshot>;
  set(reference: unknown, fields: Fields, options?: { merge: boolean } | { mergeFields: string[] }): unknown;
  update(reference: unknown, fields: Fields): unknown;
  delete(reference: unknown): unknown;
  /** Required only by an action that writes its receipt, or a domain document, with create semantics. */
  create?(reference: unknown, fields: Fields): unknown;
}

export interface CommandReceiptDatabase {
  doc(path: string): unknown;
}

/**
 * A domain document's fields: any object, so a step can write a typed domain
 * record (an interface with no index signature) without casting it.
 */
type DocumentFields = object;

/** One domain write, applied by the envelope after its reads. */
export type CommandWrite =
  /**
   * `merge` deep-merges into the document and `mergeFields` replaces only the
   * named fields; both create a missing document.
   */
  | Readonly<{ kind: 'set'; reference: unknown; fields: DocumentFields; merge?: true; mergeFields?: readonly string[] }>
  | Readonly<{ kind: 'update'; reference: unknown; fields: DocumentFields }>
  | Readonly<{ kind: 'delete'; reference: unknown }>
  /** Refuses, at commit, a document another writer stored after this transaction read it. */
  | Readonly<{ kind: 'create'; reference: unknown; fields: DocumentFields }>;

/** A commit that changes nothing beside its receipt and audit. */
export const NO_DOMAIN_WRITES: readonly CommandWrite[] = [];

/** The committed attribution an audit records: the original revision, role and phase. */
export type CommandAuditBinding = Readonly<{
  revision: number;
  actorRoleId: unknown;
  phase: unknown;
}>;

/** What the action's domain step decided, once the envelope found no receipt. */
export type CommandStepResult<R> =
  | Readonly<{
    kind: 'commit';
    reply: R;
    writes: readonly CommandWrite[];
    /** Required for an audited action; an action with no standardized audit omits it. */
    audit?: CommandAuditBinding & Readonly<{ detail?: ActionAuditDetail }>;
    /**
     * `none`: this result keeps no receipt, as the action has always done for
     * it, so a retry runs again. Never with an audit, which needs its receipt.
     */
    receipt?: 'none';
  }>
  /** The session moved on: store the stale reply, write no audit. */
  | Readonly<{ kind: 'stale'; reply: R }>
  /**
   * The session moved on, and the action answers without storing its stale
   * reply: write nothing, so a retry reads the current state again.
   */
  | Readonly<{ kind: 'stale-unstored'; reply: R }>
  /** Nothing to change: store the reply, write no audit. */
  | Readonly<{ kind: 'no-op'; reply: R }>;

/**
 * How a stored reply relates to its audit, decided by the action:
 * - `committed`: an exact bound replay; the audit must match or is backfilled;
 * - `committed-if-audited`: a committed reply whose missing audit is never
 *   backfilled, because the receipt cannot prove its original attribution or
 *   a legacy receipt is ambiguous; an audit present must match, and an absent
 *   one stays absent;
 * - `unaudited`: a stale or terminal no-op reply; an audit beside it is a conflict;
 * - `mismatch`: the stored reply does not belong to this request.
 */
export type CommandReplayAudit =
  | Readonly<{ kind: 'committed' | 'committed-if-audited' } & CommandAuditBinding>
  | Readonly<{ kind: 'unaudited' }>
  | Readonly<{ kind: 'mismatch' }>;

/** What the module needs to enforce an action's declared admission row. */
export type CommandAdmission<R> = Readonly<{
  /** The exported callable whose declaration row applies. */
  action: DeclaredActionName;
  /** Snapshots the action read in this transaction; `uid` must be the fingerprint's actor. */
  actor: ActorSnapshots;
  /**
   * The current revision the fingerprint's expected revision is compared with,
   * and the reply stored when they differ. Required unless the row's revision
   * rule is `not-applicable`.
   */
  revision?: Readonly<{
    current: number;
    stale(): R;
    /**
     * The expected revision to compare when it is not the fingerprint's, such
     * as an action whose stored fingerprints keep `expectedRevision` null and
     * carry the revision in their payload. The fingerprint is never changed,
     * so its stored receipts still replay.
     */
    expected?: number | null;
    /** Return the stale reply without storing a receipt, as a `stale-unstored` step result does. */
    unstored?: true;
    /**
     * Further revision fields the action compares with current state, keyed by
     * the request field each row names in `revisionFields`. Each is compared
     * after the expected revision, in order, and a mismatch gives `stale()`, or
     * the field's own stale reply, exactly as the expected revision does. The
     * request guards have already checked each value's shape.
     */
    fields?: Readonly<Record<string, CommandRevisionField<R>>>;
  }>;
  /**
   * The action's own attack predicate, required when its row names a Wolf
   * attack exception. It receives the attack state (undefined when none) and
   * throws to refuse.
   */
  wolfAttackException?: (attack: unknown) => void;
  /**
   * For a row that holds during a Wolf attack: true admits this command
   * anyway, as for ships outside the attacked part of a split fleet (#651).
   * It receives the attack state the hold read and must fail closed.
   */
  wolfAttackHoldSpares?: (attack: unknown) => boolean;
  /**
   * Call-site checks the row does not declare, such as the action's phase
   * window. They refuse a new command before the declared hold and revision;
   * a replay skips them, so authorization never belongs here.
   */
  preconditions?: () => void;
  /**
   * Authorization the row's actor paths cannot express. It runs after the
   * declared actor and before the receipt read, so a replay is refused too.
   * Required when the row records `handlerAuthorization`.
   */
  authorize?: () => void | Promise<void>;
  /**
   * The actor rule the row declares as `actorAfterReceipt` (#469), such as a
   * holder check the action has always made in its domain step. The module
   * runs it after the receipt, once a new command has passed its call-site
   * preconditions and Wolf-attack hold, and before its revision rule: an exact
   * retry replays first, so a former holder still reads back a command they
   * committed, while a caller it refuses is never shown a stale reply. It
   * throws the action's own refusal, so its code and wording are unchanged.
   * Required exactly when the row declares `actorAfterReceipt`.
   */
  authorizeAfterReceipt?: () => void | Promise<void>;
  /**
   * The action's own wording for a shared denial its players already know,
   * such as its Wolf-attack hold. The code and denial slug stay shared.
   */
  denialWording?: Readonly<Partial<Record<AdmissionDenial, string>>>;
}>;

/** One further revision field: the value the request expects and the current one. */
export type CommandRevisionField<R> = Readonly<{
  expected: unknown;
  current: unknown;
  /** The action's stale reply for this field, when it is not `revision.stale()`. */
  stale?(): R;
  /**
   * Compare this field right after the action's authorization, before the
   * receipt is read, as an action that compared it in its own authorization
   * always did: a retry is refused once it has moved, and it decides before
   * the expected revision. Its stale reply is never stored.
   */
  beforeReceipt?: true;
}>;

export type CommandReceiptInput<R> = Readonly<{
  admission: CommandAdmission<R>;
  fingerprint: CommandFingerprint;
  /** Human wording for refusals, such as "fighter construction". */
  label: string;
  /** The server timestamp sentinel for every write. */
  createdAt: unknown;
  isReply(value: unknown): value is R;
  /**
   * The action's standardized audit. An action that has none omits it: the
   * module then neither reads nor writes an audit, since adding audit coverage
   * to such an action is not the envelope's decision.
   */
  audit?: CommandAudit<R>;
  /**
   * Refuse a request id already bound to a command from before
   * commandReceipts existed, except the action's own legacy paths.
   */
  legacyRequestIds?: Readonly<{ allowedPaths: readonly string[] }>;
  /**
   * Documents the action writes together with its receipt, such as its public
   * event. One found without the receipt is a legacy unbound command and is
   * refused; none is ever a foreign legacy command.
   */
  unboundRecords?: readonly string[];
  /**
   * Documents the action writes together with its receipt whose id is the
   * revision the command commits, not its request id. A stale request names
   * the record its successor wrote, so one found is refused as a legacy
   * unbound command only once a new command has passed its preconditions,
   * Wolf-attack hold and revision rule; a stale request hears its stale reply.
   */
  revisionKeyedUnboundRecords?: readonly string[];
  /**
   * Shape a replayed reply from the stored one and the stored receipt's
   * `createdAt`, such as filling a time older releases did not store. The
   * stored receipt is never rewritten.
   */
  replayed?(reply: R, storedAt: unknown): R;
  /**
   * The action's own receipt store from before commandReceipts, which it keeps
   * writing beside the shared receipt and which still answers its retries.
   */
  legacyReceipt?: CommandLegacyReceipt<R>;
  /**
   * The fingerprint the action's receipts already store, when it is not the
   * shared `CommandFingerprint`, and how a stored one compares with this
   * command. New receipts keep that shape, so a receipt any release stored
   * still replays. `fingerprint` above stays the command's identity for the
   * revision rule, the audit and the refusals.
   */
  storedFingerprint?: Readonly<{
    value: Fields;
    disposition(stored: unknown): CommandReceiptDisposition;
  }>;
  /**
   * The action's own receipt rules, each optional: fields it stores on its
   * receipt beside `fingerprint`, `result` and `createdAt`, such as the role
   * or event a command was bound to, and a check when a retry replays that
   * receipt.
   */
  receiptFields?: Readonly<{
    /** The fields stored with this reply, for every stored reply. */
    record?(reply: R): Fields;
    /** Check the stored receipt of a replay, after its reply is recognised; throw to refuse. */
    replay?(stored: CommandReceiptSnapshot, reply: R): void | Promise<void>;
  }>;
  /** `create`: never overwrite a receipt another writer stored after this transaction read it. */
  receiptWrite?: 'create';
  /**
   * The action's receipt document, when its receipts never lived at
   * `sessions/{sessionId}/commandReceipts/{requestId}`: this is the one
   * receipt the module reads and writes. An action that keeps an older store
   * beside the shared receipt declares that as `legacyReceipt` instead.
   */
  receiptPath?: string;
  /**
   * The field the action's receipts keep their reply in, when it is not the
   * shared `result`, such as receipts stored at the action's own document
   * since before the module. It is read and written there only.
   */
  resultField?: 'reply';
  step(): CommandStepResult<R> | Promise<CommandStepResult<R>>;
}>;

/**
 * An action's older domain receipt. When one exists for the request it is
 * replayed exactly as the action always replayed it, after the shared receipt,
 * if any, has refused a foreign actor or a changed command; nothing is migrated
 * into the shared receipt. A shared receipt without it fails closed, unless the
 * shared receipt answers first. Every stored reply, committed, stale or no-op,
 * writes both.
 */
export type CommandLegacyReceipt<R> = Readonly<{
  path: string;
  /** Replay the stored record with the action's own checks; throw to refuse. */
  replay(stored: CommandReceiptSnapshot): R;
  /** The record stored beside the shared receipt for this reply. */
  record(reply: R): Fields;
  /**
   * Which store answers a retry. By default the older receipt answers every
   * retry. `without-shared-receipt`: the shared receipt replays as for any
   * action, and the older one answers only a retry that has no shared receipt.
   */
  answers?: 'always' | 'without-shared-receipt';
}>;

export type CommandAudit<R> = Readonly<{
  action: ActionAuditAction;
  classifyReplay(reply: R): CommandReplayAudit;
  /**
   * The facilitator detail the action derives from its own request and
   * committed reply (#115). The envelope writes it with a commit, and an exact
   * committed replay whose audit is confirmed or backfilled adds a missing one
   * once from the bound receipt, so receipts committed before the action kept
   * its detail gain it. A step may still return its own detail, which the
   * commit writes instead, when it holds values the reply does not (such as a
   * calculation the action also stores beside its receipt); the declaration
   * then rebuilds that detail on replay, or answers `undefined` when it cannot,
   * and the missing detail stays absent.
   */
  detail?: (reply: R) => ActionAuditDetail | undefined;
}>;

export type CommandReceiptOutcome<R> = Readonly<{
  outcome: 'committed' | 'replayed' | 'stale' | 'no-op';
  reply: R;
}>;

/**
 * `legacyRequestIds` for an action with no legacy path of its own: a request
 * id already bound to any command from before commandReceipts is refused.
 */
export const REFUSE_LEGACY_REQUEST_IDS: Readonly<{ allowedPaths: readonly string[] }> = { allowedPaths: [] };

/**
 * Before commandReceipts existed, M1 commands stored replay state in several
 * action-specific collections (or only in a public event). A request id is one
 * namespace across those actions.
 */
export function legacyCommandPaths(sessionId: string, requestId: string): readonly string[] {
  return [
    `sessions/${sessionId}/setupMutationRequests/${requestId}`,
    `sessions/${sessionId}/gmResponsibilityRequests/${requestId}`,
    `sessions/${sessionId}/seatMutationRequests/${requestId}`,
    `sessions/${sessionId}/loyaltyAssignmentRequests/${requestId}`,
    `sessionStartRequests/${sessionId}_${requestId}`,
    `sessions/${sessionId}/events/setup-confirm-${requestId}`,
    `sessions/${sessionId}/events/gm-responsibility-${requestId}`,
    `sessions/${sessionId}/events/start-${requestId}`,
    `sessions/${sessionId}/events/seat-claim-${requestId}`,
    `sessions/${sessionId}/events/seat-release-${requestId}`,
    `sessions/${sessionId}/events/${requestId}`,
    `sessions/${sessionId}/events/press-availability-${requestId}`,
  ];
}

/** One shared refusal per failed admission requirement. */
export type AdmissionDenial = ActorDenial | 'wolf-attack-hold' | 'missing-revision';

type DenialWording = readonly [FunctionsErrorCode, CommandErrorKind, string | ((label: string) => string)];

function sentenceCase(label: string): string {
  return label.charAt(0).toUpperCase() + label.slice(1);
}

const ADMISSION_DENIALS: Readonly<Record<AdmissionDenial, DenialWording>> = {
  'unauthenticated': ['unauthenticated', 'unauthenticated', 'Sign in before taking this action.'],
  'missing-player': ['permission-denied', 'unauthorized', 'Join the session first.'],
  'kicked': ['permission-denied', 'unauthorized', 'This browser was kicked from this session.'],
  'disconnected': ['permission-denied', 'unauthorized', 'Reconnect to the session first.'],
  'stale-presence': ['permission-denied', 'unauthorized', 'Reconnect to the session first.'],
  'not-player-role': ['permission-denied', 'unauthorized', 'Only a player may take this action.'],
  'not-gm-role': ['permission-denied', 'unauthorized', 'Only a facilitator may take this action.'],
  // Keeps the wording every ship action already uses for the escape transition.
  'escaping': ['failed-precondition', 'conflict', 'Flee the destroyed ship before taking another ship action.'],
  'not-console-holder': ['permission-denied', 'unauthorized', 'Only the player holding this console may take this action.'],
  'not-verified-facilitator': ['permission-denied', 'unauthorized', 'Active GM instance required.'],
  'wolf-attack-hold': ['failed-precondition', 'invalid-phase',
    (label) => `${sentenceCase(label)} is unavailable while a Wolf attack is active.`],
  // Keeps the request guards' wording for the same field.
  'missing-revision': ['invalid-argument', 'malformed-input', 'expectedRevision must be a non-negative integer.'],
};

function admissionDenied(
  denial: AdmissionDenial,
  label = 'this action',
  own?: Readonly<Partial<Record<AdmissionDenial, string>>>,
): HttpsError {
  const [code, kind, wording] = ADMISSION_DENIALS[denial];
  const message = own?.[denial] ?? (typeof wording === 'function' ? wording(label) : wording);
  return new HttpsError(code, message, { commandError: kind, admissionDenial: denial });
}

function isFacilitatorPath(path: AdmissionPath): boolean {
  return path.includes('verified-facilitator') || path.includes('gm-role');
}

/**
 * The caller's uid for a callable on this module: the signed-in uid every
 * declared actor path requires implicitly. A request with none is refused with
 * the module's shared unauthenticated denial before the action reads anything,
 * so no callable on the module checks sign-in by hand. An action may keep the
 * sign-in wording its players already see.
 */
export function commandCallerUid(auth: { readonly uid?: unknown } | null | undefined, wording?: string): string {
  const uid = signedInUid(auth);
  if (uid !== undefined) return uid;
  throw admissionDenied('unauthenticated', undefined, wording === undefined ? undefined : { unauthenticated: wording });
}

/**
 * Admit the caller through any one declared path. When every path refuses,
 * report the path meant for the caller's own role, so a facilitator hears the
 * facilitator reason and a player the player reason.
 */
function enforceDeclaredActor<R>(admission: CommandAdmission<R>, actorUid: string): void {
  if (admission.actor.uid !== undefined && admission.actor.uid !== actorUid) {
    throw new Error('A command is admitted only for the actor its fingerprint names.');
  }
  const paths: readonly AdmissionPath[] = ACTION_ADMISSION[admission.action].actor;
  const denials: Array<readonly [AdmissionPath, ActorDenial]> = [];
  for (const path of paths) {
    const decision = admitActor(path, admission.actor);
    if (decision.admitted) return;
    denials.push([path, decision.denial]);
  }
  const facilitator = admission.actor.player?.exists === true && admission.actor.player.get('role') === 'gm';
  const reported = denials.find(([path]) => isFacilitatorPath(path) === facilitator) ?? denials[0];
  if (!reported) throw new Error(`${admission.action} declares no actor path.`);
  throw admissionDenied(reported[1], undefined, admission.denialWording);
}

/** Refuse while the existing predicate says an attack blocks a holding action. */
function enforceDeclaredHold<R>(
  row: ActionAdmissionDeclaration,
  admission: CommandAdmission<R>,
  attack: CommandReceiptSnapshot | undefined,
  label: string,
): void {
  if (row.wolfAttack === 'allowed') return;
  const state = attack?.exists === true ? attack.data() : undefined;
  if (row.wolfAttack === 'holds') {
    if (attack?.exists === true && wolfAttackBlocksNormalMovement(state) &&
        admission.wolfAttackHoldSpares?.(state) !== true) {
      throw admissionDenied('wolf-attack-hold', label, admission.denialWording);
    }
    return;
  }
  if (!admission.wolfAttackException) {
    throw new Error(`${admission.action} declares its own Wolf attack rule but supplied no predicate.`);
  }
  admission.wolfAttackException(state);
}

/** A stale step result when the expected revision is out of date; undefined to run the domain step. */
function enforceDeclaredRevision<R>(
  row: ActionAdmissionDeclaration,
  admission: CommandAdmission<R>,
  fingerprintExpected: unknown,
): CommandStepResult<R> | undefined {
  if (row.revision === 'not-applicable') return undefined;
  if (!admission.revision) {
    throw new Error(`${admission.action} declares a ${row.revision} revision but supplied no current revision.`);
  }
  const { revision } = admission;
  const fields = declaredRevisionFields(row, admission).filter(([, field]) => !field.beforeReceipt);
  const expected = revision.expected === undefined ? fingerprintExpected : revision.expected;
  const kind = revision.unstored ? 'stale-unstored' : 'stale';
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) {
    throw admissionDenied('missing-revision');
  }
  if (expected !== revision.current) return { kind, reply: revision.stale() };
  const moved = fields.find(([, field]) => field.expected !== field.current)?.[1];
  if (!moved) return undefined;
  return { kind, reply: moved.stale ? moved.stale() : revision.stale() };
}

/** The action's further revision fields, each named by its row; an undeclared one fails closed. */
function declaredRevisionFields<R>(
  row: ActionAdmissionDeclaration,
  admission: CommandAdmission<R>,
): Array<readonly [string, CommandRevisionField<R>]> {
  const fields = Object.entries(admission.revision?.fields ?? {});
  const undeclared = fields.map(([field]) => field).filter((field) => !row.revisionFields.includes(field));
  if (undeclared.length) {
    throw new Error(`${admission.action} compares revision fields its row does not declare: ${undeclared.join(', ')}.`);
  }
  return fields;
}

/** The stale reply of a field compared before the receipt that has moved on; undefined when none has. */
function staleBeforeReceipt<R>(row: ActionAdmissionDeclaration, admission: CommandAdmission<R>): R | undefined {
  if (row.revision === 'not-applicable' || !admission.revision) return undefined;
  const { revision } = admission;
  const moved = declaredRevisionFields(row, admission)
    .find(([, field]) => field.beforeReceipt && field.expected !== field.current)?.[1];
  if (!moved) return undefined;
  return moved.stale ? moved.stale() : revision.stale();
}

function conflict(message: string) {
  return commandError('failed-precondition', message, 'conflict');
}

function auditRecord(
  fingerprint: CommandFingerprint & { sessionId: string },
  action: ActionAuditAction,
  binding: CommandAuditBinding,
  createdAt: unknown,
): ActionAuditRecord {
  return buildActionAuditRecord({
    sessionId: fingerprint.sessionId,
    actorUid: fingerprint.actorUid,
    actorRoleId: binding.actorRoleId,
    action,
    phase: binding.phase,
    requestId: fingerprint.requestId,
    revision: binding.revision,
    outcome: 'committed',
    resolutionSource: ACTION_AUDIT_RESOLUTION_SOURCE_BY_ACTION[action],
    createdAt,
  });
}

/** Admit the caller and run the action's own authorization, before any receipt is read. */
async function admitCommand<R>(admission: CommandAdmission<R>, actorUid: string): Promise<ActionAdmissionDeclaration> {
  enforceDeclaredActor(admission, actorUid);
  const row: ActionAdmissionDeclaration = ACTION_ADMISSION[admission.action];
  if (row.handlerAuthorization !== undefined && !admission.authorize) {
    throw new Error(`${admission.action} authorizes more than its actor paths express but supplied no authorize.`);
  }
  // An after-receipt actor rule is declared in the row, never supplied silently.
  if ((row.actorAfterReceipt !== undefined) !== (admission.authorizeAfterReceipt !== undefined)) {
    throw new Error(row.actorAfterReceipt !== undefined
      ? `${admission.action} checks its actor after the receipt but supplied no authorizeAfterReceipt.`
      : `${admission.action} supplied authorizeAfterReceipt but its row declares no actorAfterReceipt.`);
  }
  await admission.authorize?.();
  return row;
}

/**
 * A new command's call-site preconditions, then its declared Wolf-attack hold,
 * its declared after-receipt actor rule and its revision rule: a stale step
 * result, or undefined to run the domain step. The actor rule comes before the
 * revision rule, so a caller it refuses is never shown a stale reply.
 */
async function checkDeclared<R>(
  row: ActionAdmissionDeclaration,
  admission: CommandAdmission<R>,
  attack: CommandReceiptSnapshot | undefined,
  label: string,
  expectedRevision: unknown,
): Promise<CommandStepResult<R> | undefined> {
  admission.preconditions?.();
  enforceDeclaredHold(row, admission, attack, label);
  await admission.authorizeAfterReceipt?.();
  return enforceDeclaredRevision(row, admission, expectedRevision);
}

/**
 * A new command's declared checks, then its domain step: the order every
 * action shares, with or without a receipt.
 */
async function runDeclaredStep<R>(
  row: ActionAdmissionDeclaration,
  admission: CommandAdmission<R>,
  attack: CommandReceiptSnapshot | undefined,
  label: string,
  expectedRevision: unknown,
  revisionKeyedUnbound: readonly CommandReceiptSnapshot[],
  step: () => CommandStepResult<R> | Promise<CommandStepResult<R>>,
): Promise<CommandStepResult<R>> {
  const stale = await checkDeclared(row, admission, attack, label, expectedRevision);
  if (stale) return stale;
  refuseUnbound(revisionKeyedUnbound, label);
  return step();
}

/** A record the action writes with its receipt, found without that receipt. */
function refuseUnbound(records: readonly CommandReceiptSnapshot[], label: string): void {
  if (records.some((snapshot) => snapshot.exists)) {
    throw conflict(`This ${label} request has a legacy unbound receipt. ${REQUEST_RECOVERY_GUIDANCE}`);
  }
}

function applyWrites(tx: CommandReceiptTransaction, writes: readonly CommandWrite[]): void {
  for (const write of writes) {
    if (write.kind === 'delete') {
      tx.delete(write.reference);
      continue;
    }
    // A document's fields are always keyed by field name.
    const fields = write.fields as Fields;
    if (write.kind === 'set') {
      if (write.merge) tx.set(write.reference, fields, { merge: true });
      else if (write.mergeFields) tx.set(write.reference, fields, { mergeFields: [...write.mergeFields] });
      else tx.set(write.reference, fields);
    } else if (write.kind === 'update') tx.update(write.reference, fields);
    else {
      if (!tx.create) throw new Error('A create write needs a transaction that can create documents.');
      tx.create(write.reference, fields);
    }
  }
}

export type UnreceiptedCommandInput<R> = Readonly<{
  admission: CommandAdmission<R>;
  /** The session, actor and expected revision of a command sent with no request id. */
  command: Readonly<{ sessionId: string; actorUid: string; expectedRevision: number | null }>;
  /** Human wording for refusals, such as "Press dispatch". */
  label: string;
  step(): CommandStepResult<R> | Promise<CommandStepResult<R>>;
}>;

/**
 * Run a command an older client sent with no request id. It has nothing to
 * replay, so it reads and writes no receipt and no standardized audit, but its
 * declared actor, authorization, call-site preconditions, Wolf-attack hold and
 * revision rule are enforced exactly as for a command with a receipt.
 */
export async function runCommandWithoutReceipt<R>(
  tx: CommandReceiptTransaction,
  db: CommandReceiptDatabase,
  input: UnreceiptedCommandInput<R>,
): Promise<CommandReceiptOutcome<R>> {
  const { command, label } = input;
  const row = await admitCommand(input.admission, command.actorUid);
  const movedBeforeReceipt = staleBeforeReceipt(row, input.admission);
  if (movedBeforeReceipt !== undefined) return { outcome: 'stale', reply: movedBeforeReceipt };
  const attack = row.wolfAttack === 'allowed'
    ? undefined
    : await tx.get(db.doc(`sessions/${command.sessionId}/wolfAttackState/current`));
  const result = await runDeclaredStep(row, input.admission, attack, label, command.expectedRevision, [], input.step);
  if (result.kind === 'commit') {
    if (result.audit !== undefined) throw new Error(`A ${label} command with no request id cannot carry an audit.`);
    applyWrites(tx, result.writes);
  }
  const outcome = result.kind === 'commit' ? 'committed' : result.kind === 'stale-unstored' ? 'stale' : result.kind;
  return { outcome, reply: result.reply };
}

/** Run one game action's receipt, replay and audit envelope inside its transaction. */
export async function runCommandReceipt<R>(
  tx: CommandReceiptTransaction,
  db: CommandReceiptDatabase,
  input: CommandReceiptInput<R>,
): Promise<CommandReceiptOutcome<R>> {
  return (await runEnvelope(tx, tx, db, input))!;
}

/** Plain reads, outside any transaction. */
export interface CommandReceiptReader {
  get(reference: unknown): Promise<CommandReceiptSnapshot>;
}

/**
 * Answer an exact retry before the action's own pre-transaction work, such as
 * its expensive-callable rate limit, with plain reads. The caller is admitted
 * and a reused request id is refused exactly as `runCommandReceipt` would, up
 * to the replay. It never writes: a new command, or a replay whose audit needs
 * a backfill, answers undefined, and the action's transaction then runs the
 * whole envelope, replay included.
 *
 * `checkNew`: a new command's call-site preconditions, declared Wolf-attack
 * hold and revision rule are also checked, as the transaction checks them
 * before its step, so work the action does between the two, such as drawing
 * entropy, never happens for a command they refuse. A stale reply the module
 * would store is still left to the transaction.
 */
export async function replayCommandReceipt<R>(
  reader: CommandReceiptReader,
  db: CommandReceiptDatabase,
  input: Omit<CommandReceiptInput<R>, 'step'> & Readonly<{ checkNew?: true }>,
): Promise<CommandReceiptOutcome<R> | undefined> {
  return runEnvelope(reader, undefined, db, {
    ...input,
    step: () => { throw new Error('A preflight replay never runs the domain step.'); },
  });
}

/** The envelope; without a writer it stops before anything would be written. */
async function runEnvelope<R>(
  reader: CommandReceiptReader,
  writer: CommandReceiptTransaction | undefined,
  db: CommandReceiptDatabase,
  input: CommandReceiptInput<R> & Readonly<{ checkNew?: true }>,
): Promise<CommandReceiptOutcome<R> | undefined> {
  const { fingerprint, label } = input;
  const { sessionId, requestId } = fingerprint;
  if (sessionId === null) throw new Error('A command receipt needs the session it belongs to.');
  // Who may act is decided before the receipt, so a caller who lost admission
  // cannot read back an earlier reply either.
  const row = await admitCommand(input.admission, fingerprint.actorUid);
  // A field compared before the receipt refuses a retry too, and stores nothing.
  const movedBeforeReceipt = staleBeforeReceipt(row, input.admission);
  if (movedBeforeReceipt !== undefined) return { outcome: 'stale', reply: movedBeforeReceipt };
  const bound = { ...fingerprint, sessionId };
  const receiptRef = db.doc(input.receiptPath ?? `sessions/${sessionId}/commandReceipts/${requestId}`);
  const auditRef = db.doc(`sessions/${sessionId}/actionAudits/${requestId}`);
  const detailRef = db.doc(`sessions/${sessionId}/actionAuditDetails/${requestId}`);
  const audited = input.audit;
  const unboundPaths = input.unboundRecords ?? [];
  const revisionKeyedPaths = input.revisionKeyedUnboundRecords ?? [];
  const legacyPaths = input.legacyRequestIds ? legacyCommandPaths(sessionId, requestId) : [];
  const ownLegacy = input.legacyReceipt;
  // An action with no standardized audit never reads one, as before the module.
  const [[receipt, unbound, legacy, ownLegacyReceipt, revisionKeyedUnbound], audit, attack, detail] = await Promise.all([
    Promise.all([
      reader.get(receiptRef),
      Promise.all(unboundPaths.map((path) => reader.get(db.doc(path)))),
      Promise.all(legacyPaths.map((path) => reader.get(db.doc(path)))),
      ownLegacy ? reader.get(db.doc(ownLegacy.path)) : Promise.resolve(undefined),
      Promise.all(revisionKeyedPaths.map((path) => reader.get(db.doc(path)))),
    ]),
    input.audit ? reader.get(auditRef) : Promise.resolve(undefined),
    row.wolfAttack === 'allowed' || (!writer && !input.checkNew)
      ? Promise.resolve(undefined)
      : reader.get(db.doc(`sessions/${sessionId}/wolfAttackState/current`)),
    // Only an action that declares its detail reads it, to backfill a missing one on replay.
    input.audit?.detail ? reader.get(detailRef) : Promise.resolve(undefined),
  ]);

  const allowedLegacy = new Set([
    ...(input.legacyRequestIds?.allowedPaths ?? []), ...unboundPaths, ...(ownLegacy ? [ownLegacy.path] : []),
  ]);
  if (legacy.some((snapshot, index) => snapshot.exists && !allowedLegacy.has(legacyPaths[index]!))) {
    throw conflict(`This ${label} request id is already bound to a legacy command. ${REQUEST_RECOVERY_GUIDANCE}`);
  }

  if (receipt.exists) {
    const disposition = input.storedFingerprint
      ? input.storedFingerprint.disposition(receipt.get('fingerprint'))
      : commandReceiptDisposition(receipt.get('fingerprint'), fingerprint);
    if (disposition.kind === 'foreign-actor') {
      throw commandError('permission-denied', `This ${label} request belongs to a different actor.`, 'unauthorized');
    }
    if (disposition.kind === 'collision') throw conflict(`This ${label} request id is bound to a different command.`);
    if (ownLegacy && ownLegacy.answers !== 'without-shared-receipt') {
      if (!ownLegacyReceipt?.exists) throw conflict(`This ${label} request has a marker without a replayable receipt.`);
      return { outcome: 'replayed', reply: ownLegacy.replay(ownLegacyReceipt) };
    }
    const reply = receipt.get(input.resultField ?? 'result');
    if (!input.isReply(reply)) throw conflict(`This ${label} request has no replayable result.`);
    await input.receiptFields?.replay?.(receipt, reply);
    // A backfill keeps the time its command was committed, not this retry's (#115).
    const committedAt = receipt.get('createdAt') ?? input.createdAt;
    if (audited && audit && !replayAudit(writer, auditRef, audit, bound, audited, label, reply, committedAt,
      detail === undefined ? undefined : { reference: detailRef, snapshot: detail })) {
      return undefined;
    }
    return { outcome: 'replayed', reply: input.replayed ? input.replayed(reply, receipt.get('createdAt')) : reply };
  }
  if (ownLegacy && ownLegacyReceipt?.exists) return { outcome: 'replayed', reply: ownLegacy.replay(ownLegacyReceipt) };

  if (audit?.exists) throw conflict(`This ${label} request has a standardized audit without its bound receipt.`);
  refuseUnbound(unbound, label);
  if (!writer) {
    if (input.checkNew && !await checkDeclared(row, input.admission, attack, label, fingerprint.expectedRevision)) {
      refuseUnbound(revisionKeyedUnbound, label);
    }
    return undefined;
  }
  const tx = writer;

  const result = await runDeclaredStep(
    row, input.admission, attack, label, fingerprint.expectedRevision, revisionKeyedUnbound, input.step,
  );
  if (result.kind === 'stale-unstored') return { outcome: 'stale', reply: result.reply };
  if (result.kind === 'commit') {
    if ((input.audit === undefined) !== (result.audit === undefined)) {
      throw new Error(`A ${label} commit must carry a standardized audit exactly when the action declares one.`);
    }
    if (result.receipt === 'none' && (input.audit !== undefined || input.legacyReceipt !== undefined)) {
      throw new Error(`A ${label} commit with no receipt cannot carry an audit or an older receipt.`);
    }
    applyWrites(tx, result.writes);
    if (input.audit && result.audit) {
      tx.set(auditRef, auditRecord(bound, input.audit.action, result.audit, input.createdAt));
    }
    const committedDetail = result.audit?.detail ?? (result.audit ? input.audit?.detail?.(result.reply) : undefined);
    if (input.audit && result.audit && committedDetail) {
      tx.set(detailRef, buildActionAuditDetailRecord({
        sessionId, actorUid: fingerprint.actorUid, action: input.audit.action, requestId,
        revision: result.audit.revision,
      }, committedDetail, input.createdAt));
    }
  }
  if (result.kind === 'commit' && result.receipt === 'none') return { outcome: 'committed', reply: result.reply };
  if (ownLegacy) tx.set(db.doc(ownLegacy.path), ownLegacy.record(result.reply));
  writeReceipt(tx, receiptRef, input, result.reply);
  return {
    outcome: result.kind === 'commit' ? 'committed' : result.kind,
    reply: result.reply,
  };
}

function writeReceipt<R>(
  tx: CommandReceiptTransaction,
  receiptRef: unknown,
  input: CommandReceiptInput<R>,
  reply: R,
): void {
  const own = input.receiptFields?.record?.(reply) ?? {};
  const resultField = input.resultField ?? 'result';
  const wireFields = ['fingerprint', 'result', resultField, 'createdAt'];
  if (Object.keys(own).some((field) => wireFields.includes(field))) {
    throw new Error(`A ${input.label} receipt field may not replace a shared receipt field.`);
  }
  const fields = {
    ...own,
    fingerprint: input.storedFingerprint?.value ?? input.fingerprint,
    [resultField]: reply,
    createdAt: input.createdAt,
  };
  if (input.receiptWrite !== 'create') {
    tx.set(receiptRef, fields);
    return;
  }
  if (!tx.create) throw new Error(`A ${input.label} receipt needs a transaction that can create documents.`);
  tx.create(receiptRef, fields);
}

/**
 * Confirm or backfill a replay's audit, then backfill a declared detail it
 * lacks; false when a preflight would have to write.
 */
function replayAudit<R>(
  tx: CommandReceiptTransaction | undefined,
  auditRef: unknown,
  audit: CommandReceiptSnapshot,
  fingerprint: CommandFingerprint & { sessionId: string },
  audited: CommandAudit<R>,
  label: string,
  reply: R,
  createdAt: unknown,
  detail?: Readonly<{ reference: unknown; snapshot: CommandReceiptSnapshot }>,
): boolean {
  const classification = audited.classifyReplay(reply);
  if (classification.kind === 'mismatch') {
    throw conflict(`This ${label} receipt does not match its standardized audit request.`);
  }
  if (classification.kind === 'unaudited') {
    if (audit.exists) throw conflict(`This ${label} receipt conflicts with an existing standardized audit.`);
    return true;
  }
  // Nothing to confirm, and this receipt may not invent an audit.
  if (classification.kind === 'committed-if-audited' && !audit.exists) return true;
  let expected: ActionAuditRecord;
  try {
    expected = auditRecord(fingerprint, audited.action, classification, createdAt);
  } catch {
    throw conflict(`This ${label} receipt has no valid committed attribution for its audit.`);
  }
  if (audit.exists) {
    if (!actionAuditRecordMatches(audit.data(), expected)) {
      throw conflict(`This ${label} receipt has a mismatched standardized audit record.`);
    }
  } else {
    // Receipts committed before standardized audits may add their original
    // metadata once, from the bound receipt only.
    if (!tx) return false;
    tx.set(auditRef, expected);
  }
  // A committed receipt from before its action kept a facilitator detail adds
  // the detail the action declares, once, from the bound request and reply
  // (#115). A detail already stored is the committed one and is kept.
  if (!audited.detail || !detail || detail.snapshot.exists) return true;
  // A stored reply that cannot form a detail skips it; the exact retry still answers.
  let record: ReturnType<typeof buildActionAuditDetailRecord>;
  try {
    const derived = audited.detail(reply);
    if (derived === undefined) return true;
    record = buildActionAuditDetailRecord({
      sessionId: fingerprint.sessionId, actorUid: fingerprint.actorUid, action: audited.action,
      requestId: fingerprint.requestId, revision: classification.revision,
    }, derived, createdAt);
  } catch {
    return true;
  }
  if (!tx) return false;
  tx.set(detail.reference, record);
  return true;
}
