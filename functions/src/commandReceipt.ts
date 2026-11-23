import {
  ACTION_AUDIT_RESOLUTION_SOURCE_BY_ACTION,
  actionAuditRecordMatches,
  buildActionAuditDetailRecord,
  buildActionAuditRecord,
  type ActionAuditAction,
  type ActionAuditDetail,
  type ActionAuditRecord,
} from './actionAudit';
import { commandError } from './commandErrors';
import { commandReceiptDisposition, type CommandFingerprint } from './commandIdempotency';

/**
 * The command-receipt module runs the envelope every game action shares, inside
 * the action's own Firestore transaction:
 *
 * 1. read the command receipt and its standardized audit;
 * 2. recognise a retry, refusing a foreign actor or a changed command;
 * 3. on replay, validate the audit or backfill a missing one;
 * 4. refuse an audit that has no bound receipt;
 * 5. run the action's domain step, which commits, replies stale or is a
 *    terminal no-op;
 * 6. write the domain writes, audit, facilitator detail and receipt together.
 *
 * An action supplies its fingerprint, its domain step and its audit
 * classification. Who may act stays with the actor module and the action: this
 * module only refuses a request id reused by a different actor.
 *
 * Stored shapes are the wire contract: the receipt at
 * `sessions/{sessionId}/commandReceipts/{requestId}` is
 * `{ fingerprint, result, createdAt }`, and the audit and detail keep the
 * shapes in `actionAudit.ts`.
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
  set(reference: unknown, fields: Fields): unknown;
  update(reference: unknown, fields: Fields): unknown;
}

export interface CommandReceiptDatabase {
  doc(path: string): unknown;
}

/** One domain write, applied by the envelope after its reads. */
export type CommandWrite =
  | Readonly<{ kind: 'set'; reference: unknown; fields: Fields }>
  | Readonly<{ kind: 'update'; reference: unknown; fields: Fields }>;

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
    audit: CommandAuditBinding & Readonly<{ detail?: ActionAuditDetail }>;
  }>
  /** The session moved on: store the stale reply, write no audit. */
  | Readonly<{ kind: 'stale'; reply: R }>
  /** Nothing to change: store the reply, write no audit. */
  | Readonly<{ kind: 'no-op'; reply: R }>;

/**
 * How a stored reply relates to its audit, decided by the action:
 * - `committed`: an exact bound replay; the audit must match or is backfilled;
 * - `unaudited`: a stale or terminal no-op reply; an audit beside it is a conflict;
 * - `mismatch`: the stored reply does not belong to this request.
 */
export type CommandReplayAudit =
  | Readonly<{ kind: 'committed' } & CommandAuditBinding>
  | Readonly<{ kind: 'unaudited' }>
  | Readonly<{ kind: 'mismatch' }>;

export type CommandReceiptInput<R> = Readonly<{
  fingerprint: CommandFingerprint;
  /** Human wording for refusals, such as "fighter construction". */
  label: string;
  /** The server timestamp sentinel for every write. */
  createdAt: unknown;
  isReply(value: unknown): value is R;
  audit: Readonly<{
    action: ActionAuditAction;
    classifyReplay(reply: R): CommandReplayAudit;
  }>;
  /**
   * Refuse a request id already bound to a command from before
   * commandReceipts existed, except the action's own legacy paths.
   */
  legacyRequestIds?: Readonly<{ allowedPaths: readonly string[] }>;
  step(): CommandStepResult<R> | Promise<CommandStepResult<R>>;
}>;

export type CommandReceiptOutcome<R> = Readonly<{
  outcome: 'committed' | 'replayed' | 'stale' | 'no-op';
  reply: R;
}>;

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

/** Run one game action's receipt, replay and audit envelope inside its transaction. */
export async function runCommandReceipt<R>(
  tx: CommandReceiptTransaction,
  db: CommandReceiptDatabase,
  input: CommandReceiptInput<R>,
): Promise<CommandReceiptOutcome<R>> {
  const { fingerprint, label } = input;
  const { sessionId, requestId } = fingerprint;
  if (sessionId === null) throw new Error('A command receipt needs the session it belongs to.');
  const bound = { ...fingerprint, sessionId };
  const receiptRef = db.doc(`sessions/${sessionId}/commandReceipts/${requestId}`);
  const auditRef = db.doc(`sessions/${sessionId}/actionAudits/${requestId}`);
  const legacyPaths = input.legacyRequestIds ? legacyCommandPaths(sessionId, requestId) : [];
  const [receipt, audit, ...legacy] = await Promise.all([
    tx.get(receiptRef),
    tx.get(auditRef),
    ...legacyPaths.map((path) => tx.get(db.doc(path))),
  ]);

  const allowedLegacy = new Set(input.legacyRequestIds?.allowedPaths ?? []);
  if (legacy.some((snapshot, index) => snapshot.exists && !allowedLegacy.has(legacyPaths[index]!))) {
    throw conflict(`This ${label} request id is already bound to a legacy command.`);
  }

  if (receipt.exists) {
    const disposition = commandReceiptDisposition(receipt.get('fingerprint'), fingerprint);
    if (disposition.kind === 'foreign-actor') {
      throw commandError('permission-denied', `This ${label} request belongs to a different actor.`, 'unauthorized');
    }
    if (disposition.kind === 'collision') throw conflict(`This ${label} request id is bound to a different command.`);
    const reply = receipt.get('result');
    if (!input.isReply(reply)) throw conflict(`This ${label} request has no replayable result.`);
    replayAudit(tx, auditRef, audit, bound, input, reply);
    return { outcome: 'replayed', reply };
  }

  if (audit.exists) throw conflict(`This ${label} request has a standardized audit without its bound receipt.`);

  const result = await input.step();
  if (result.kind === 'commit') {
    for (const write of result.writes) {
      if (write.kind === 'set') tx.set(write.reference, write.fields);
      else tx.update(write.reference, write.fields);
    }
    tx.set(auditRef, auditRecord(bound, input.audit.action, result.audit, input.createdAt));
    if (result.audit.detail) {
      tx.set(
        db.doc(`sessions/${sessionId}/actionAuditDetails/${requestId}`),
        buildActionAuditDetailRecord({
          sessionId, actorUid: fingerprint.actorUid, action: input.audit.action, requestId,
          revision: result.audit.revision,
        }, result.audit.detail, input.createdAt),
      );
    }
  }
  tx.set(receiptRef, { fingerprint, result: result.reply, createdAt: input.createdAt });
  return {
    outcome: result.kind === 'commit' ? 'committed' : result.kind,
    reply: result.reply,
  };
}

function replayAudit<R>(
  tx: CommandReceiptTransaction,
  auditRef: unknown,
  audit: CommandReceiptSnapshot,
  fingerprint: CommandFingerprint & { sessionId: string },
  input: CommandReceiptInput<R>,
  reply: R,
): void {
  const { label } = input;
  const classification = input.audit.classifyReplay(reply);
  if (classification.kind === 'mismatch') {
    throw conflict(`This ${label} receipt does not match its standardized audit request.`);
  }
  if (classification.kind === 'unaudited') {
    if (audit.exists) throw conflict(`This ${label} receipt conflicts with an existing standardized audit.`);
    return;
  }
  let expected: ActionAuditRecord;
  try {
    expected = auditRecord(fingerprint, input.audit.action, classification, input.createdAt);
  } catch {
    throw conflict(`This ${label} receipt has no valid committed attribution for its audit.`);
  }
  if (audit.exists) {
    if (!actionAuditRecordMatches(audit.data(), expected)) {
      throw conflict(`This ${label} receipt has a mismatched standardized audit record.`);
    }
    return;
  }
  // Receipts committed before standardized audits may add their original
  // metadata once, from the bound receipt only. The detail is never backfilled.
  tx.set(auditRef, expected);
}
