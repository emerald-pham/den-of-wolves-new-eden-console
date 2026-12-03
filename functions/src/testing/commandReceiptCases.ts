import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ACTION_ADMISSION,
  type ActionAdmissionDeclaration,
  type AdmissionPath,
  type DeclaredActionName,
  type RevisionRule,
} from '../actionAdmission';
import type { ActorRecord, ActorSnapshots } from '../actor';
import type { CommandFingerprint } from '../commandIdempotency';
import {
  commandCallerUid,
  replayCommandReceipt,
  runCommandReceipt,
  runCommandWithoutReceipt,
  type CommandReceiptDatabase,
  type CommandReceiptOutcome,
  type CommandReceiptSnapshot,
  type CommandReceiptTransaction,
  type CommandReplayAudit,
  type CommandStepResult,
} from '../commandReceipt';

/**
 * The command-receipt module's one case table (#467). It drives the module
 * through its interface with a request and a small domain step, then asserts
 * on the reply and on the documents the transaction committed. The same table
 * runs against the shared in-memory transaction fake and against the Firestore
 * emulator.
 *
 * Admission cases (#479) pick real rows from the declaration table by their
 * shape, so they follow whatever action currently declares that shape.
 */
export interface CommandReceiptHarness {
  /** A session id no other case uses. */
  readonly sessionId: string;
  readonly db: CommandReceiptDatabase;
  run<T>(work: (tx: CommandReceiptTransaction) => Promise<T>): Promise<T>;
  seed(path: string, fields: Record<string, unknown>): Promise<void>;
  read(path: string): Promise<Record<string, unknown> | undefined>;
  remove(path: string): Promise<void>;
  serverTimestamp(): unknown;
}

type CounterReply = Readonly<{
  status: 'committed' | 'stale' | 'unchanged';
  requestId: string;
  counter: number;
  revision: number;
  actorRoleId: string | null;
  phase: string;
}>;

const LIMIT = 3;
const REQUEST = 'advance-1';

function isCounterReply(value: unknown): value is CounterReply {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const reply = value as Record<string, unknown>;
  return ['committed', 'stale', 'unchanged'].includes(String(reply.status)) &&
    typeof reply.requestId === 'string' && Number.isSafeInteger(reply.counter) &&
    Number.isSafeInteger(reply.revision);
}

/** The toy action's own replay rule: only a committed advance is audited. */
function classifyCounterReplay(reply: CounterReply): CommandReplayAudit {
  if (reply.requestId !== REQUEST) return { kind: 'mismatch' };
  if (reply.status === 'committed') {
    return { kind: 'committed', revision: reply.revision, actorRoleId: reply.actorRoleId, phase: reply.phase };
  }
  return { kind: 'unaudited' };
}

/**
 * The first declared action whose row says its handler authorizes more than
 * its actor paths express, and which the default caller, a seated player
 * holding the console, can reach.
 */
function actionWithHandlerAuthorization(): DeclaredActionName {
  const names = Object.keys(ACTION_ADMISSION) as DeclaredActionName[];
  const found = names.find((name) => {
    const row: ActionAdmissionDeclaration = ACTION_ADMISSION[name];
    // This case supplies no Wolf-attack predicate, so it needs a row without its own attack rule.
    return row.handlerAuthorization !== undefined && holdKind(row) !== 'exception' && !checksActorAfterReceipt(row) &&
      row.actor.some((path) => !path.includes('verified-facilitator') && !path.includes('gm-role'));
  });
  if (!found) throw new Error('No declared action records authorization its actor paths cannot express.');
  return found;
}

/**
 * A row whose handler authorizes more than its actor paths express needs the
 * action's own authorize, which the generic cases below do not model; only
 * the case that covers that rule picks one.
 */
function modelledByGenericCases(name: DeclaredActionName): boolean {
  return !('handlerAuthorization' in ACTION_ADMISSION[name]) && !checksActorAfterReceipt(ACTION_ADMISSION[name]);
}

/**
 * #469: a row whose actor rule runs after the receipt needs the action's own
 * after-receipt authorization, which only the cases that cover it model.
 */
function checksActorAfterReceipt(row: ActionAdmissionDeclaration): boolean {
  return (row as { actorAfterReceipt?: unknown }).actorAfterReceipt !== undefined;
}

/**
 * #469: the first declared player action whose row says its actor rule runs
 * after the receipt, with a pass-through authorize when its row also records
 * handler authorization. A Wolf attack holds it, with no attack rule of its own.
 */
function actionWithActorAfterReceipt(): Readonly<{ action: DeclaredActionName; authorize?: () => void }> {
  const names = Object.keys(ACTION_ADMISSION) as DeclaredActionName[];
  const found = names.find((name) => {
    const row: ActionAdmissionDeclaration = ACTION_ADMISSION[name];
    return checksActorAfterReceipt(row) && holdKind(row) === 'holds' && row.revision === 'required' &&
      row.actor.some((path) => !path.includes('verified-facilitator') && !path.includes('gm-role'));
  });
  if (!found) throw new Error('No declared action checks its actor after the receipt.');
  return 'handlerAuthorization' in ACTION_ADMISSION[found] ? { action: found, authorize: () => undefined } : { action: found };
}

/** The first declared action whose actor paths are exactly these. */
function actionWithPaths(paths: readonly AdmissionPath[]): DeclaredActionName {
  const names = (Object.keys(ACTION_ADMISSION) as DeclaredActionName[]).filter(modelledByGenericCases);
  const found = names.find((name) => JSON.stringify(ACTION_ADMISSION[name].actor) === JSON.stringify(paths));
  if (!found) throw new Error(`No declared action admits exactly ${JSON.stringify(paths)}.`);
  return found;
}

const CONSOLE_OR_FACILITATOR: readonly AdmissionPath[] = [
  ['active-player', 'not-escaping', 'console-holder'],
  ['active-player', 'verified-facilitator'],
];

function record(fields: Record<string, unknown> | null, id = 'u1'): ActorRecord {
  return fields === null
    ? { exists: false, id, get: () => undefined }
    : { exists: true, id, get: (field) => fields[field] };
}

/**
 * A transaction that reads one document as absent, as if another writer stored
 * it after this transaction read it.
 */
function hiding(tx: CommandReceiptTransaction, hiddenPath: string): CommandReceiptTransaction {
  const pathOf = (reference: unknown) => (reference as { path?: string }).path;
  return {
    get: async (reference) => (pathOf(reference) === hiddenPath
      ? { exists: false, get: () => undefined, data: () => undefined }
      : tx.get(reference)),
    set: (reference, fields, options) => (options ? tx.set(reference, fields, options) : tx.set(reference, fields)),
    update: (reference, fields) => tx.update(reference, fields),
    delete: (reference) => tx.delete(reference),
    create: (reference, fields) => {
      if (!tx.create) throw new Error('This transaction cannot create documents.');
      return tx.create(reference, fields);
    },
  };
}

type Caller = Readonly<{
  uid?: string | null;
  player?: Record<string, unknown> | null;
  consoleHolderUid?: string;
  instance?: Record<string, unknown> | null;
}>;

/** A caller who holds the action's console, as a player or as a live facilitator. */
function caller(options: Caller = {}): ActorSnapshots {
  const uid = options.uid === null ? undefined : options.uid ?? 'u1';
  const now = new Date();
  return {
    uid,
    player: record(options.player === undefined ? { role: 'player', connected: true } : options.player, uid),
    consoleHolderUid: options.consoleHolderUid ?? uid,
    facilitatorInstance: record(options.instance === undefined
      ? { uid, connected: true, lastSeenAt: now } : options.instance, 'gm-1'),
    now,
  };
}

const facilitator = { role: 'gm', connected: true };

type HoldKind = 'holds' | 'allowed' | 'exception';

function holdKind(row: ActionAdmissionDeclaration): HoldKind {
  return typeof row.wolfAttack === 'string' ? row.wolfAttack : 'exception';
}

/**
 * The first declared action with this hold and revision rule that a seated
 * player can take. A row that records handler authorization is admitted by a
 * pass-through authorize, since these cases are about its hold and revision
 * rule; the handler-authorization case covers the authorize requirement.
 */
function actionWith(hold: HoldKind, revision: RevisionRule): Readonly<{
  action: DeclaredActionName;
  authorize?: () => void;
}> {
  const names = Object.keys(ACTION_ADMISSION) as DeclaredActionName[];
  const found = names.find((name) => {
    const row: ActionAdmissionDeclaration = ACTION_ADMISSION[name];
    return holdKind(row) === hold && row.revision === revision && !checksActorAfterReceipt(row) &&
      row.actor.some((path) => !path.includes('verified-facilitator') && !path.includes('gm-role'));
  });
  if (!found) throw new Error(`No declared player action has hold ${hold} and revision ${revision}.`);
  return modelledByGenericCases(found) ? { action: found } : { action: found, authorize: () => undefined };
}

/**
 * The first declared player action with a required revision and no attack rule
 * of its own that names more than one revision field, with one of its further fields.
 */
function actionWithSecondRevisionField(): Readonly<{
  action: DeclaredActionName;
  field: string;
  authorize?: () => void;
}> {
  const names = Object.keys(ACTION_ADMISSION) as DeclaredActionName[];
  const found = names.find((name) => {
    const row: ActionAdmissionDeclaration = ACTION_ADMISSION[name];
    return holdKind(row) === 'allowed' && row.revision === 'required' && row.revisionFields.length > 1 &&
      !checksActorAfterReceipt(row) && row.actor.some((path) => !path.includes('verified-facilitator') && !path.includes('gm-role'));
  });
  if (!found) throw new Error('No declared player action names more than one revision field.');
  const field = ACTION_ADMISSION[found].revisionFields[1]!;
  return modelledByGenericCases(found) ? { action: found, field } : { action: found, field, authorize: () => undefined };
}

/** Every hold and revision combination the declaration table uses. */
function declaredCombinations(): ReadonlyArray<readonly [HoldKind, RevisionRule]> {
  const seen = new Map<string, readonly [HoldKind, RevisionRule]>();
  for (const row of Object.values(ACTION_ADMISSION) as ActionAdmissionDeclaration[]) {
    seen.set(`${holdKind(row)}/${row.revision}`, [holdKind(row), row.revision]);
  }
  return [...seen.values()];
}

/** An attack the existing predicate says blocks normal movement, and one it has released. */
const ACTIVE_ATTACK = { status: 'declared', airspaceLocked: true, turn: 1, attackId: 'attack-1' };
const RELEASED_ATTACK = {
  status: 'resolved', airspaceLocked: false, parkingReleaseCondition: 'normal-movement-reopened',
  turn: 1, attackId: 'attack-1',
};

const HOLD_DENIAL = {
  code: 'failed-precondition', message: 'Counter advance is unavailable while a Wolf attack is active.',
  details: { commandError: 'invalid-phase', admissionDenial: 'wolf-attack-hold' },
};
const MISSING_REVISION_DENIAL = {
  code: 'invalid-argument', message: 'expectedRevision must be a non-negative integer.',
  details: { commandError: 'malformed-input', admissionDenial: 'missing-revision' },
};

type Advance = Readonly<{
  action?: DeclaredActionName;
  actor?: ActorSnapshots;
  actorUid?: string;
  step?: number;
  expectedRevision?: number | null;
  legacyAllowedPaths?: readonly string[];
  refuse?: boolean;
  /** The action's own attack predicate for a named-exception row. */
  attackException?: (attack: unknown) => void;
  /** Call-site checks that run before the declared hold and revision. */
  preconditions?: () => void;
  /** Authorization the action's row cannot express, run before the receipt. */
  authorize?: () => void;
  /** #469: the action's actor rule that runs after the receipt, before its step. */
  authorizeAfterReceipt?: () => void;
  /** #482: the step also deletes the marker document. */
  clearMarker?: boolean;
  /** #482: the step also merges a note into the marker document. */
  mergeMarker?: boolean;
  /** #482: the step also replaces only the named fields of the marker document. */
  mergeMarkerFields?: boolean;
  /** #483: the step also creates the marker document, refusing one stored by then. */
  createMarker?: boolean;
  /** #482: records the action writes beside its receipt. */
  unboundRecords?: readonly string[];
  /** #483: records the action writes beside its receipt, keyed by the revision it commits. */
  revisionKeyedUnboundRecords?: readonly string[];
  /** #482: the action refuses a mismatched revision instead of storing a stale reply. */
  refuseStale?: boolean;
  /** #482: the action shapes a replayed reply. */
  replayed?: (reply: CounterReply, storedAt: unknown) => CounterReply;
  /** The action's own replay rule, when it differs from the toy action's. */
  classifyReplay?: (reply: CounterReply) => CommandReplayAudit;
  /** An action that writes no standardized audit. */
  unaudited?: boolean;
  /** #115: the action declares its facilitator detail with its audit instead of returning it from the step. */
  declaredDetail?: boolean;
  /** The expected revision an action supplies apart from its fingerprint's. */
  suppliedRevision?: number | null;
  /** An action that refuses a stale view outright instead of storing a stale reply. */
  staleThrows?: boolean;
  /** An action that returns its stale reply without storing a receipt. */
  unstoredStale?: boolean;
  /** The step finds another field the action compares has moved on. */
  stepStale?: boolean;
  /** #482: the action keeps writing, and replays from, its own older receipt store. */
  legacyReceipt?: boolean;
  /** #480: the older receipt answers only a retry with no shared receipt. */
  legacyReceiptWithoutSharedOnly?: boolean;
  /** #481: an event id the action stores on its receipt and checks on replay. */
  boundEventId?: string;
  /** #481: the action's receipts store their own older fingerprint shape. */
  ownFingerprintShape?: boolean;
  /** #481: the action writes its receipt with create semantics. */
  createReceipt?: boolean;
  /** #481: the action's receipts live at this document instead of commandReceipts/{requestId}. */
  receiptPath?: string;
  /** #481: the action's receipts keep their reply under this field instead of `result`. */
  resultField?: 'reply';
  /** #481: the transaction reads this document as absent, as if another writer stored it after the read. */
  unseen?: string;
  /** #482: replay before the transaction with plain reads only. */
  preflight?: boolean;
  /** #483: the preflight also checks a new command, as the transaction would before its step. */
  checkNew?: boolean;
  /** #482: the action keeps no receipt for its commit. */
  unreceiptedCommit?: boolean;
  /** #483: further revision fields the action declares, each compared with its current value. */
  moreRevisions?: Readonly<Record<string, Readonly<{
    expected: unknown; current: unknown; ownStale?: boolean;
    /** #483: compared before the receipt is read, so a retry is refused too. */
    beforeReceipt?: boolean;
  }>>>;
}>;

export function commandReceiptCaseTable(name: string, harness: () => Promise<CommandReceiptHarness>): void {
  describe(`command-receipt module (${name})`, () => {
    let h: CommandReceiptHarness;
    let stepRuns = 0;
    const paths = () => ({
      session: `sessions/${h.sessionId}`,
      receipt: `sessions/${h.sessionId}/commandReceipts/${REQUEST}`,
      audit: `sessions/${h.sessionId}/actionAudits/${REQUEST}`,
      detail: `sessions/${h.sessionId}/actionAuditDetails/${REQUEST}`,
      legacy: `sessions/${h.sessionId}/seatMutationRequests/${REQUEST}`,
      attack: `sessions/${h.sessionId}/wolfAttackState/current`,
      marker: `sessions/${h.sessionId}/markers/m1`,
      event: `sessions/${h.sessionId}/events/${REQUEST}`,
      // The event a counter advance from revision 0 would commit, keyed by revision 1.
      revisionEvent: `sessions/${h.sessionId}/events/counter-1`,
    });

    function fingerprint(options: Advance): CommandFingerprint {
      return {
        action: 'counter-advance', sessionId: h.sessionId, requestId: REQUEST,
        actorUid: options.actorUid ?? 'u1', instanceId: null,
        expectedRevision: options.expectedRevision === undefined ? 0 : options.expectedRevision,
        payload: { step: options.step ?? 1 },
      };
    }

    function advance(options: Advance = {}): Promise<CommandReceiptOutcome<CounterReply> | undefined> {
      const command = fingerprint(options);
      const base = { requestId: REQUEST, actorRoleId: 'wing-commander', phase: 'active' } as const;
      // The toy action's own older fingerprint shape: no instance or revision fields.
      const ownShape = { kind: 'counter-advance', requestId: REQUEST, actorUid: command.actorUid, step: options.step ?? 1 };
      return h.run(async (realTx) => {
        const tx = options.unseen ? hiding(realTx, options.unseen) : realTx;
        const current = await tx.get(h.db.doc(paths().session));
        // A preflight gets a reader that cannot write.
        const run = options.preflight
          ? (input: Parameters<typeof replayCommandReceipt<CounterReply>>[2]) =>
            replayCommandReceipt({ get: (reference) => tx.get(reference) }, h.db,
              options.checkNew ? { ...input, checkNew: true } : input)
          : (input: Parameters<typeof runCommandReceipt<CounterReply>>[2]) => runCommandReceipt(tx, h.db, input);
        return run({
        fingerprint: command,
        ...(options.ownFingerprintShape ? {
          storedFingerprint: {
            value: ownShape,
            disposition: (stored: unknown) => {
              const prior = stored as Record<string, unknown> | undefined;
              if (prior?.actorUid !== ownShape.actorUid) return { kind: 'foreign-actor' as const };
              return JSON.stringify(prior) === JSON.stringify(ownShape)
                ? { kind: 'replay' as const } : { kind: 'collision' as const };
            },
          },
        } : {}),
        ...(options.boundEventId ? {
          receiptFields: {
            record: () => ({ eventId: options.boundEventId }),
            replay: (stored: CommandReceiptSnapshot, reply: CounterReply) => {
              if (stored.get('eventId') !== options.boundEventId) throw new Error('This counter advance has no replayable event.');
              if (reply.requestId !== REQUEST) throw new Error('The replayed reply is not this request.');
            },
          },
        } : {}),
        ...(options.createReceipt ? { receiptWrite: 'create' as const } : {}),
        ...(options.receiptPath ? { receiptPath: options.receiptPath } : {}),
        ...(options.resultField ? { resultField: options.resultField } : {}),
        label: 'counter advance',
        admission: {
          action: options.action ?? actionWithPaths(CONSOLE_OR_FACILITATOR),
          actor: options.actor ?? caller({ uid: command.actorUid }),
          revision: {
            current: current.get('revision') as number,
            stale: () => {
              if (options.staleThrows) throw new Error('The counter view is stale. Refresh it.');
              if (options.refuseStale) throw new Error('The counter changed; refresh first.');
              return {
                ...base, status: 'stale', counter: current.get('counter') as number,
                revision: current.get('revision') as number,
              };
            },
            ...(options.suppliedRevision === undefined ? {} : { expected: options.suppliedRevision }),
            ...(options.unstoredStale ? { unstored: true as const } : {}),
            ...(options.moreRevisions ? {
              fields: Object.fromEntries(Object.entries(options.moreRevisions).map(([field, value]) => [field, {
                expected: value.expected,
                current: value.current,
                ...(value.ownStale ? {
                  stale: (): CounterReply => ({ ...base, status: 'stale', counter: -1, revision: value.current as number }),
                } : {}),
                ...(value.beforeReceipt ? { beforeReceipt: true as const } : {}),
              }])),
            } : {}),
          },
          ...(options.attackException ? { wolfAttackException: options.attackException } : {}),
          ...(options.preconditions ? { preconditions: options.preconditions } : {}),
          ...(options.authorize ? { authorize: options.authorize } : {}),
          ...(options.authorizeAfterReceipt ? { authorizeAfterReceipt: options.authorizeAfterReceipt } : {}),
        },
        createdAt: h.serverTimestamp(),
        isReply: isCounterReply,
        ...(options.unaudited ? {} : {
          audit: {
            action: 'fighter-construction', classifyReplay: options.classifyReplay ?? classifyCounterReplay,
            ...(options.declaredDetail
              ? { detail: (reply: CounterReply) => ({ choice: command.payload, result: reply }) } : {}),
          },
        }),
        ...(options.legacyAllowedPaths ? { legacyRequestIds: { allowedPaths: options.legacyAllowedPaths } } : {}),
        ...(options.unboundRecords ? { unboundRecords: options.unboundRecords } : {}),
        ...(options.revisionKeyedUnboundRecords
          ? { revisionKeyedUnboundRecords: options.revisionKeyedUnboundRecords } : {}),
        ...(options.replayed ? { replayed: options.replayed } : {}),
        ...(options.legacyReceipt ? {
          legacyReceipt: {
            path: paths().legacy,
            // The toy action's own older replay: its own collision wording, and
            // a reply marked so a case can tell which store answered.
            replay: (stored: { get(field: string): unknown }): CounterReply => {
              if (stored.get('step') !== command.payload.step) {
                throw new Error('This request id belongs to a different counter command.');
              }
              return { ...(stored.get('reply') as CounterReply), phase: 'legacy' };
            },
            record: (reply: CounterReply) => ({ step: command.payload.step, reply, createdAt: h.serverTimestamp() }),
            ...(options.legacyReceiptWithoutSharedOnly ? { answers: 'without-shared-receipt' as const } : {}),
          },
        } : {}),
        step: async (): Promise<CommandStepResult<CounterReply>> => {
          stepRuns += 1;
          const sessionRef = h.db.doc(paths().session);
          const session = await tx.get(sessionRef);
          const counter = session.get('counter') as number;
          const revision = session.get('revision') as number;
          if (options.refuse) throw new Error('The domain step refused this advance.');
          if (options.stepStale) return { kind: 'stale-unstored', reply: { ...base, status: 'stale', counter, revision } };
          // The module owns the declared revision rule; the step never compares it.
          if (counter >= LIMIT) return { kind: 'no-op', reply: { ...base, status: 'unchanged', counter, revision } };
          const reply: CounterReply = { ...base, status: 'committed', counter: counter + 1, revision: revision + 1 };
          const writes = [
            { kind: 'update' as const, reference: sessionRef, fields: { counter: counter + 1, revision: revision + 1 } },
            ...(options.clearMarker ? [{ kind: 'delete' as const, reference: h.db.doc(paths().marker) }] : []),
            ...(options.mergeMarker
              ? [{ kind: 'set' as const, reference: h.db.doc(paths().marker), fields: { note: { text: 'x' } }, merge: true as const }]
              : []),
            ...(options.mergeMarkerFields
              ? [{
                kind: 'set' as const, reference: h.db.doc(paths().marker),
                fields: { note: { text: 'x' }, ignored: 1 }, mergeFields: ['note'],
              }]
              : []),
            ...(options.createMarker
              ? [{ kind: 'create' as const, reference: h.db.doc(paths().marker), fields: { note: 'created' } }]
              : []),
          ];
          if (options.unreceiptedCommit) return { kind: 'commit', reply, writes, receipt: 'none' };
          if (options.unaudited) return { kind: 'commit', reply, writes };
          return {
            kind: 'commit',
            reply,
            writes,
            audit: {
              revision: revision + 1, actorRoleId: 'wing-commander', phase: 'active',
              ...(options.declaredDetail ? {} : { detail: { choice: command.payload, result: reply } }),
            },
          };
        },
        });
      });
    }

    beforeEach(async () => {
      h = await harness();
      stepRuns = 0;
      await h.seed(paths().session, { counter: 0, revision: 0 });
    });

    const committed = {
      status: 'committed', requestId: REQUEST, counter: 1, revision: 1, actorRoleId: 'wing-commander', phase: 'active',
    };

    it('gives a command the signed-in caller\'s uid, and refuses one with none with the shared unauthenticated denial', () => {
      expect(commandCallerUid({ uid: 'u1' })).toBe('u1');
      for (const auth of [undefined, null, {}, { uid: '' }]) {
        expect(() => commandCallerUid(auth)).toThrow(expect.objectContaining({
          code: 'unauthenticated', message: 'Sign in before taking this action.',
          details: { commandError: 'unauthenticated', admissionDenial: 'unauthenticated' },
        }));
      }
      // An action may keep the sign-in wording its players already see.
      expect(() => commandCallerUid(undefined, 'Sign in before repairing consoles.')).toThrow(expect.objectContaining({
        code: 'unauthenticated', message: 'Sign in before repairing consoles.',
      }));
    });

    it('first commit writes the domain change, its audit, its facilitator detail and its receipt together', async () => {
      await expect(advance()).resolves.toEqual({ outcome: 'committed', reply: committed });

      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
      expect(await h.read(paths().audit)).toEqual({
        schemaVersion: 1, sessionId: h.sessionId, actorUid: 'u1', actorRoleId: 'wing-commander',
        action: 'fighter-construction', phase: 'active', requestId: REQUEST, revision: 1,
        outcome: 'committed', resolutionSource: 'server-rules',
        redactionPolicy: 'action-audit-metadata-only-v1', createdAt: expect.anything(),
      });
      expect(await h.read(paths().detail)).toEqual({
        schemaVersion: 1, sessionId: h.sessionId, actorUid: 'u1', action: 'fighter-construction',
        requestId: REQUEST, revision: 1, resolutionSource: 'server-rules', audience: 'facilitator',
        choice: { step: 1 }, result: committed,
        redactionPolicy: 'action-audit-gm-detail-v1', createdAt: expect.anything(),
      });
      expect(await h.read(paths().receipt)).toEqual({
        fingerprint: {
          action: 'counter-advance', sessionId: h.sessionId, requestId: REQUEST, actorUid: 'u1',
          instanceId: null, expectedRevision: 0, payload: { step: 1 },
        },
        result: committed,
        createdAt: expect.anything(),
      });
    });

    it('exact replay returns the stored reply without running the step again or writing', async () => {
      await advance();
      stepRuns = 0;
      const audit = await h.read(paths().audit);

      await expect(advance()).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
      expect(await h.read(paths().audit)).toEqual(audit);
    });

    it('an action may shape a replayed reply from the stored one and the time its receipt was stored', async () => {
      const storedAt: unknown[] = [];
      const replayed = (reply: CounterReply, at: unknown): CounterReply => {
        storedAt.push(at);
        return { ...reply, phase: 'replayed' };
      };
      await expect(advance({ replayed })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(storedAt).toEqual([]);

      await expect(advance({ replayed })).resolves.toEqual({ outcome: 'replayed', reply: { ...committed, phase: 'replayed' } });
      await advance({ replayed });
      expect(storedAt).toEqual([expect.anything(), storedAt[0]]);
    });

    it('a preflight replays a committed command with plain reads, without running the step or writing', async () => {
      await advance();
      stepRuns = 0;
      const audit = await h.read(paths().audit);

      await expect(advance({ preflight: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
      expect(await h.read(paths().audit)).toEqual(audit);
    });

    it('a preflight answers nothing for a new command and refuses a reused request id as the transaction would', async () => {
      await expect(advance({ preflight: true })).resolves.toBeUndefined();
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();

      await advance();
      await expect(advance({ preflight: true, actorUid: 'u2' })).rejects.toMatchObject({
        code: 'permission-denied', details: { commandError: 'unauthorized' },
      });
      await expect(advance({ preflight: true, step: 2 })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      await expect(advance({ preflight: true, actor: caller({ player: { role: 'player', connected: false } }) }))
        .rejects.toMatchObject({ code: 'permission-denied', details: { admissionDenial: 'disconnected' } });
    });

    it('a preflight leaves a replay whose audit needs a backfill to the transaction', async () => {
      await advance();
      await h.remove(paths().audit);

      await expect(advance({ preflight: true })).resolves.toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
      await expect(advance()).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(await h.read(paths().audit)).toMatchObject({ action: 'fighter-construction', revision: 1 });
    });

    it('a preflight replays an action\'s own older receipt', async () => {
      await advance({ legacyReceipt: true });

      await expect(advance({ legacyReceipt: true, preflight: true })).resolves.toEqual({
        outcome: 'replayed', reply: { ...committed, phase: 'legacy' },
      });
    });

    // #483: an action that draws entropy between its preflight and its transaction
    // refuses a new command before the draw, as its transaction would.
    it('a preflight that checks a new command refuses it on its preconditions or a refusing stale revision', async () => {
      const closed = () => { throw new Error('The counter window is closed.'); };
      await expect(advance({ preflight: true, checkNew: true, preconditions: closed }))
        .rejects.toThrow('The counter window is closed.');
      await expect(advance({ preflight: true, checkNew: true, expectedRevision: 4, refuseStale: true }))
        .rejects.toThrow('The counter changed; refresh first.');
      const { field, ...picked } = actionWithSecondRevisionField();
      await expect(advance({
        ...picked, preflight: true, checkNew: true, refuseStale: true,
        moreRevisions: { [field]: { expected: 2, current: 3 } },
      })).rejects.toThrow('The counter changed; refresh first.');
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('a preflight that checks a new command refuses a holding action while an attack blocks movement', async () => {
      await h.seed(paths().attack, ACTIVE_ATTACK);

      await expect(advance({ ...actionWith('holds', 'required'), preflight: true, checkNew: true }))
        .rejects.toMatchObject(HOLD_DENIAL);
      expect(stepRuns).toBe(0);
    });

    it('a preflight that checks a new command leaves one that passes, or a stale reply to store, to the transaction', async () => {
      await expect(advance({ preflight: true, checkNew: true })).resolves.toBeUndefined();
      await expect(advance({ preflight: true, checkNew: true, expectedRevision: 4 })).resolves.toBeUndefined();
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();

      await advance();
      await expect(advance({ preflight: true, checkNew: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
    });

    it('a commit the action keeps no receipt for writes only its domain change, so a retry runs again', async () => {
      await expect(advance({ unaudited: true, unreceiptedCommit: true }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });

      stepRuns = 0;
      await expect(advance({ unaudited: true, unreceiptedCommit: true, expectedRevision: 1 }))
        .resolves.toEqual({ outcome: 'committed', reply: { ...committed, counter: 2, revision: 2 } });
      expect(stepRuns).toBe(1);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('a retry that reuses the request id with a changed payload is a collision', async () => {
      await advance();
      stepRuns = 0;

      await expect(advance({ step: 2 })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
    });

    it('a different actor reusing the request id is refused with the shared unauthorized slug', async () => {
      await advance();
      stepRuns = 0;

      await expect(advance({ actorUid: 'u2' })).rejects.toMatchObject({
        code: 'permission-denied', details: { commandError: 'unauthorized' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
    });

    it('a stale revision stores a stale receipt with no audit, and its retry replays the stale reply', async () => {
      const stale = { ...committed, status: 'stale', counter: 0, revision: 0 };
      await expect(advance({ expectedRevision: 4 })).resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toMatchObject({ result: stale });
      expect(await h.read(paths().audit)).toBeUndefined();
      expect(await h.read(paths().detail)).toBeUndefined();

      await expect(advance({ expectedRevision: 4 })).resolves.toEqual({ outcome: 'replayed', reply: stale });
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    it('a stale view the action refuses outright stores no receipt, and a fresh retry commits', async () => {
      // Attack-bound actions refuse a stale view instead of storing a stale reply.
      await expect(advance({ expectedRevision: 4, staleThrows: true }))
        .rejects.toThrow('The counter view is stale. Refresh it.');
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();

      await expect(advance({ staleThrows: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
    });

    it('a stale reply the action keeps unstored writes nothing, so a fresh retry commits', async () => {
      // Audited repairs and shuttle service answer a stale view without a receipt.
      const stale = { ...committed, status: 'stale', counter: 0, revision: 0 };
      await expect(advance({ expectedRevision: 4, unstoredStale: true })).resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();

      // Another field the step compares has moved on.
      await expect(advance({ unstoredStale: true, stepStale: true })).resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
      expect(await h.read(paths().detail)).toBeUndefined();

      await expect(advance({ unstoredStale: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
    });

    it('an audit without its bound receipt is orphaned and fails closed before the step runs', async () => {
      await h.seed(paths().audit, { action: 'fighter-construction', requestId: REQUEST });

      await expect(advance()).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('a replay whose stored audit does not match its receipt fails closed', async () => {
      await advance();
      const audit = await h.read(paths().audit);
      await h.seed(paths().audit, { ...audit, revision: 7 });

      await expect(advance()).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      expect(await h.read(paths().audit)).toMatchObject({ revision: 7 });
    });

    it('a committed receipt from before standardized audits backfills its audit once on replay', async () => {
      await advance();
      await h.remove(paths().audit);
      await h.remove(paths().detail);

      await expect(advance()).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(await h.read(paths().audit)).toMatchObject({
        action: 'fighter-construction', revision: 1, actorRoleId: 'wing-commander', phase: 'active',
      });
      // A replay never writes the facilitator detail.
      expect(await h.read(paths().detail)).toBeUndefined();
    });

    it('an action that declares its detail backfills a missing facilitator detail once from its bound receipt on replay (#115)', async () => {
      await advance({ declaredDetail: true });
      const committedDetail = await h.read(paths().detail);
      expect(committedDetail).toMatchObject({ choice: { step: 1 }, result: committed, revision: 1 });
      // A receipt committed before the action wrote its detail.
      await h.remove(paths().detail);

      await expect(advance({ declaredDetail: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(await h.read(paths().detail)).toEqual({ ...committedDetail, createdAt: expect.anything() });
    });

    // #115 review N3: a backfill records when the command was committed, not
    // when it was retried, so the receipts panel keeps it in its original place.
    it('a replay backfills its audit and facilitator detail with the receipt\'s commit time, not the replay\'s (#115)', async () => {
      await advance({ declaredDetail: true });
      await h.remove(paths().audit);
      await h.remove(paths().detail);
      const receipt = await h.read(paths().receipt) as Record<string, unknown>;
      await h.seed(paths().receipt, { ...receipt, createdAt: 'committed-earlier' });

      await expect(advance({ declaredDetail: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(await h.read(paths().audit)).toMatchObject({ createdAt: 'committed-earlier' });
      expect(await h.read(paths().detail)).toMatchObject({ createdAt: 'committed-earlier' });
    });

    // #115 review N2: a reply committed before its action declared a detail may
    // hold values a detail cannot. The exact retry still answers with the stored
    // reply; it only skips the detail.
    it('an exact replay still answers when its stored reply cannot form the facilitator detail it lacks (#115)', async () => {
      await advance({ declaredDetail: true });
      await h.remove(paths().detail);
      const receipt = await h.read(paths().receipt) as Record<string, unknown>;
      const deep = { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: 1 } } } } } } } } } };
      const stored = { ...(receipt.result as Record<string, unknown>), legacyNote: deep };
      await h.seed(paths().receipt, { ...receipt, result: stored });

      await expect(advance({ declaredDetail: true })).resolves.toEqual({ outcome: 'replayed', reply: stored });
      expect(await h.read(paths().detail)).toBeUndefined();
    });

    it('an action that declares its detail writes none for a stale reply, and a preflight leaves a missing one to the transaction (#115)', async () => {
      await h.seed(paths().session, { counter: 0, revision: 3 });
      await expect(advance({ declaredDetail: true })).resolves.toMatchObject({ outcome: 'stale' });
      await expect(advance({ declaredDetail: true })).resolves.toMatchObject({ outcome: 'replayed' });
      expect(await h.read(paths().detail)).toBeUndefined();

      await h.remove(paths().receipt);
      await advance({ declaredDetail: true, expectedRevision: 3 });
      await h.remove(paths().detail);
      await expect(advance({ declaredDetail: true, expectedRevision: 3, preflight: true })).resolves.toBeUndefined();
      expect(await h.read(paths().detail)).toBeUndefined();
    });

    it('a committed reply whose audit is never backfilled confirms an existing audit and leaves a missing one absent', async () => {
      // An action whose receipts cannot prove their original attribution, or
      // whose legacy receipts are ambiguous, validates an audit but never invents one.
      const unbackfilled = (reply: CounterReply): CommandReplayAudit => reply.status === 'committed'
        ? { kind: 'committed-if-audited', revision: reply.revision, actorRoleId: reply.actorRoleId, phase: reply.phase }
        : classifyCounterReplay(reply);
      await advance();
      const audit = await h.read(paths().audit);
      await expect(advance({ classifyReplay: unbackfilled })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(await h.read(paths().audit)).toEqual(audit);

      await h.seed(paths().audit, { ...audit, revision: 7 });
      await expect(advance({ classifyReplay: unbackfilled })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });

      await h.remove(paths().audit);
      await expect(advance({ classifyReplay: unbackfilled })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    it('an action with no standardized audit commits and replays its receipt without reading or writing an audit', async () => {
      // Audit coverage for an action that has none is not this module's to add.
      const foreign = { action: 'ship-damage', requestId: REQUEST };
      await h.seed(paths().audit, foreign);

      await expect(advance({ unaudited: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
      expect(await h.read(paths().receipt)).toMatchObject({ result: committed });
      expect(await h.read(paths().detail)).toBeUndefined();

      stepRuns = 0;
      await h.remove(paths().audit);
      await expect(advance({ unaudited: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    it('a request id already bound to a foreign legacy command fails closed unless the action allows it', async () => {
      await h.seed(paths().legacy, { requestId: REQUEST });

      await expect(advance({ legacyAllowedPaths: [] })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();

      await expect(advance({ legacyAllowedPaths: [paths().legacy] }))
        .resolves.toMatchObject({ outcome: 'committed' });
    });

    it('a terminal no-op stores its receipt without an audit; an audit beside it later fails closed', async () => {
      await h.seed(paths().session, { counter: LIMIT, revision: 0 });
      const unchanged = { ...committed, status: 'unchanged', counter: LIMIT, revision: 0 };

      await expect(advance()).resolves.toEqual({ outcome: 'no-op', reply: unchanged });
      expect(await h.read(paths().session)).toEqual({ counter: LIMIT, revision: 0 });
      expect(await h.read(paths().audit)).toBeUndefined();
      await expect(advance()).resolves.toEqual({ outcome: 'replayed', reply: unchanged });
      expect(await h.read(paths().audit)).toBeUndefined();

      await h.seed(paths().audit, { action: 'fighter-construction', requestId: REQUEST });
      await expect(advance()).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
    });

    // #480: an older client may still send a command with no request id; it gets
    // the same admission, hold and revision rule, and no receipt or audit.
    function advanceWithoutReceipt(
      options: Pick<Advance, 'actor' | 'expectedRevision' | 'action' | 'authorize' | 'authorizeAfterReceipt'> = {},
    ) {
      return h.run(async (tx) => {
        const sessionRef = h.db.doc(paths().session);
        const current = await tx.get(sessionRef);
        const counter = current.get('counter') as number;
        const revision = current.get('revision') as number;
        const base = { requestId: REQUEST, actorRoleId: 'wing-commander', phase: 'active' } as const;
        return runCommandWithoutReceipt<CounterReply>(tx, h.db, {
          admission: {
            action: options.action ?? actionWithPaths(CONSOLE_OR_FACILITATOR),
            actor: options.actor ?? caller(),
            revision: { current: revision, stale: () => ({ ...base, status: 'stale', counter, revision }) },
            ...(options.authorize ? { authorize: options.authorize } : {}),
            ...(options.authorizeAfterReceipt ? { authorizeAfterReceipt: options.authorizeAfterReceipt } : {}),
          },
          command: {
            sessionId: h.sessionId, actorUid: 'u1',
            expectedRevision: options.expectedRevision === undefined ? 0 : options.expectedRevision,
          },
          label: 'counter advance',
          step: (): CommandStepResult<CounterReply> => {
            stepRuns += 1;
            const reply: CounterReply = { ...base, status: 'committed', counter: counter + 1, revision: revision + 1 };
            return {
              kind: 'commit', reply,
              writes: [{ kind: 'update', reference: sessionRef, fields: { counter: counter + 1, revision: revision + 1 } }],
            };
          },
        });
      });
    }

    it('a command with no request id commits under the same admission and revision rule, with no receipt or audit', async () => {
      await expect(advanceWithoutReceipt()).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();

      await expect(advanceWithoutReceipt({ expectedRevision: 0 }))
        .resolves.toMatchObject({ outcome: 'stale', reply: { status: 'stale', counter: 1, revision: 1 } });
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });

      await expect(advanceWithoutReceipt({ actor: caller({ player: { role: 'player', connected: false } }) }))
        .rejects.toMatchObject({ details: { admissionDenial: 'disconnected' } });

      await h.seed(paths().attack, ACTIVE_ATTACK);
      await expect(advanceWithoutReceipt({ ...actionWith('holds', 'required'), expectedRevision: 1 }))
        .rejects.toMatchObject(HOLD_DENIAL);
      expect(stepRuns).toBe(1);
    });

    it('a step that refuses leaves no receipt, audit or domain change', async () => {
      await expect(advance({ refuse: true })).rejects.toThrow('The domain step refused this advance.');
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    // #482: session, seat, setup and facilitator actions need these.
    it('an action outside the standardized audit contract commits and replays without reading or writing an audit', async () => {
      // A standardized audit at this id belongs to no command of this action.
      await h.seed(paths().audit, { action: 'fighter-construction', requestId: REQUEST });

      await expect(advance({ unaudited: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().audit)).toEqual({ action: 'fighter-construction', requestId: REQUEST });
      expect(await h.read(paths().detail)).toBeUndefined();
      expect(await h.read(paths().receipt)).toMatchObject({ result: committed });

      stepRuns = 0;
      await expect(advance({ unaudited: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
    });

    it('a domain step may delete a document together with its commit', async () => {
      await h.seed(paths().marker, { held: true });

      await expect(advance({ clearMarker: true })).resolves.toMatchObject({ outcome: 'committed' });
      expect(await h.read(paths().marker)).toBeUndefined();
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
    });

    it('a domain step may merge fields into a document, creating it when absent', async () => {
      await h.seed(paths().marker, { held: true, note: { by: 'u1' } });

      await expect(advance({ mergeMarker: true })).resolves.toMatchObject({ outcome: 'committed' });
      expect(await h.read(paths().marker)).toEqual({ held: true, note: { by: 'u1', text: 'x' } });

      await h.remove(paths().marker);
      await h.remove(paths().receipt);
      await h.remove(paths().audit);
      await h.remove(paths().detail);
      await expect(advance({ mergeMarker: true, expectedRevision: 1 })).resolves.toMatchObject({ outcome: 'committed' });
      expect(await h.read(paths().marker)).toEqual({ note: { text: 'x' } });
    });

    it('a domain step may replace only named fields of a document, keeping the rest', async () => {
      await h.seed(paths().marker, { held: true, note: { by: 'u1' } });

      await expect(advance({ mergeMarkerFields: true })).resolves.toMatchObject({ outcome: 'committed' });
      expect(await h.read(paths().marker)).toEqual({ held: true, note: { text: 'x' } });
    });

    it('a record the action writes beside its receipt, found without that receipt, is an unbound legacy command', async () => {
      await h.seed(paths().event, { requestId: REQUEST });

      await expect(advance({ legacyAllowedPaths: [], unboundRecords: [paths().event] })).rejects.toMatchObject({
        code: 'failed-precondition',
        message: expect.stringMatching(/legacy unbound receipt\. Refresh or resume the authoritative result/),
        details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('the action\'s own record beside its receipt is neither foreign nor unbound on replay', async () => {
      await advance({ legacyAllowedPaths: [], unboundRecords: [paths().event] });
      await h.seed(paths().event, { requestId: REQUEST });
      stepRuns = 0;

      await expect(advance({ legacyAllowedPaths: [], unboundRecords: [paths().event] }))
        .resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
    });

    it('a record keyed by the revision a current command would commit, found without its receipt, is an unbound legacy command', async () => {
      await h.seed(paths().revisionEvent, { type: 'legacy-event' });

      await expect(advance({ revisionKeyedUnboundRecords: [paths().revisionEvent] })).rejects.toMatchObject({
        code: 'failed-precondition',
        message: expect.stringMatching(/legacy unbound receipt\. Refresh or resume the authoritative result/),
        details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
    });

    it('a stale command whose revision-keyed record exists hears its stale reply, not the unbound refusal', async () => {
      // The session moved to revision 1, committing the event keyed by it; a
      // request still expecting revision 0 names that event.
      await h.seed(paths().session, { counter: 1, revision: 1 });
      await h.seed(paths().revisionEvent, { type: 'counter-advance' });

      await expect(advance({ revisionKeyedUnboundRecords: [paths().revisionEvent] })).resolves.toEqual({
        outcome: 'stale', reply: { ...committed, status: 'stale', counter: 1, revision: 1 },
      });
    });

    it('a call-site precondition refuses before a revision-keyed record is found unbound', async () => {
      await h.seed(paths().revisionEvent, { type: 'legacy-event' });
      const closed = () => { throw new Error('The counter is closed.'); };

      await expect(advance({ revisionKeyedUnboundRecords: [paths().revisionEvent], preconditions: closed }))
        .rejects.toThrow('The counter is closed.');
    });

    it('an action that refuses a mismatched revision, instead of storing a stale reply, leaves no receipt', async () => {
      await expect(advance({ expectedRevision: 4, refuseStale: true })).rejects.toThrow('The counter changed; refresh first.');
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
    });

    it('an action with its own older receipt store also writes it beside the shared receipt, for a stale reply and a commit', async () => {
      const stale = { ...committed, status: 'stale', counter: 0, revision: 0 };
      await expect(advance({ legacyReceipt: true, expectedRevision: 4 })).resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(await h.read(paths().legacy)).toEqual({ step: 1, reply: stale, createdAt: expect.anything() });
      expect(await h.read(paths().receipt)).toMatchObject({ result: stale });

      await h.remove(paths().legacy);
      await h.remove(paths().receipt);
      await expect(advance({ legacyReceipt: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().legacy)).toEqual({ step: 1, reply: committed, createdAt: expect.anything() });
      expect(await h.read(paths().receipt)).toMatchObject({ result: committed });
    });

    it('an older receipt from before the shared receipt replays exactly as the action replays it, with nothing written', async () => {
      await h.seed(paths().legacy, { step: 1, reply: committed });

      await expect(advance({ legacyReceipt: true, legacyAllowedPaths: [] }))
        .resolves.toEqual({ outcome: 'replayed', reply: { ...committed, phase: 'legacy' } });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });

      await expect(advance({ legacyReceipt: true, legacyAllowedPaths: [], step: 2 }))
        .rejects.toThrow('This request id belongs to a different counter command.');
      expect(stepRuns).toBe(0);
    });

    it('a retry answered by both stores replays the older receipt once the shared receipt admits the caller and command', async () => {
      await advance({ legacyReceipt: true });
      stepRuns = 0;

      await expect(advance({ legacyReceipt: true }))
        .resolves.toEqual({ outcome: 'replayed', reply: { ...committed, phase: 'legacy' } });
      await expect(advance({ legacyReceipt: true, actorUid: 'u2' })).rejects.toMatchObject({
        code: 'permission-denied', details: { commandError: 'unauthorized' },
      });
      await expect(advance({ legacyReceipt: true, step: 2 })).rejects.toMatchObject({
        code: 'failed-precondition', message: 'This counter advance request id is bound to a different command.',
        details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
    });

    it('a shared receipt whose older receipt is missing fails closed instead of replaying', async () => {
      await advance({ legacyReceipt: true });
      await h.remove(paths().legacy);
      stepRuns = 0;

      await expect(advance({ legacyReceipt: true })).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'This counter advance request has a marker without a replayable receipt.',
        details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
    });

    it('an older receipt store that answers only retries without a shared receipt leaves the shared receipt in charge', async () => {
      const options = { legacyReceipt: true, legacyReceiptWithoutSharedOnly: true } as const;
      await expect(advance(options)).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().legacy)).toEqual({ step: 1, reply: committed, createdAt: expect.anything() });
      stepRuns = 0;

      await expect(advance(options)).resolves.toEqual({ outcome: 'replayed', reply: committed });
      await h.remove(paths().legacy);
      await expect(advance(options)).resolves.toEqual({ outcome: 'replayed', reply: committed });

      await h.remove(paths().receipt);
      await h.seed(paths().legacy, { step: 1, reply: committed });
      await expect(advance({ ...options, legacyAllowedPaths: [] }))
        .resolves.toEqual({ outcome: 'replayed', reply: { ...committed, phase: 'legacy' } });
      expect(stepRuns).toBe(0);
    });

    it('a foreign legacy command refusal tells the player how to recover', async () => {
      await h.seed(paths().legacy, { requestId: REQUEST });

      await expect(advance({ legacyAllowedPaths: [] })).rejects.toMatchObject({
        message: expect.stringMatching(/already bound to a legacy command\. Refresh or resume the authoritative result/),
      });
    });

    // #481: receipt options for actions whose stored receipts differ from the shared shape.
    it('an action may store its own fields on the receipt and check them when a retry replays it', async () => {
      const eventId = 'counter-event-1';
      await expect(advance({ boundEventId: eventId })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().receipt)).toEqual({
        fingerprint: expect.anything(), result: committed, eventId, createdAt: expect.anything(),
      });
      stepRuns = 0;

      await expect(advance({ boundEventId: eventId })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      await expect(advance({ boundEventId: 'another-event' })).rejects.toThrow('This counter advance has no replayable event.');
      expect(stepRuns).toBe(0);

      // A stored stale reply keeps the action's fields too.
      await h.remove(paths().receipt);
      await h.remove(paths().audit);
      await expect(advance({ boundEventId: eventId, expectedRevision: 4 }))
        .resolves.toMatchObject({ outcome: 'stale' });
      expect(await h.read(paths().receipt)).toMatchObject({ eventId });
    });

    it('an action whose receipts keep an older fingerprint shape stores that shape, and an older receipt still replays', async () => {
      const ownShape = { kind: 'counter-advance', requestId: REQUEST, actorUid: 'u1', step: 1 };
      await expect(advance({ ownFingerprintShape: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().receipt)).toMatchObject({ fingerprint: ownShape, result: committed });
      stepRuns = 0;

      await expect(advance({ ownFingerprintShape: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      await expect(advance({ ownFingerprintShape: true, step: 2 })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      await expect(advance({ ownFingerprintShape: true, actorUid: 'u2' })).rejects.toMatchObject({
        code: 'permission-denied', details: { commandError: 'unauthorized' },
      });

      // A receipt an earlier release stored, with no standardized audit beside it yet.
      await h.remove(paths().audit);
      await h.seed(paths().receipt, { fingerprint: ownShape, result: committed, createdAt: 'earlier' });
      await expect(advance({ ownFingerprintShape: true })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
    });

    it('an action that creates its receipt never overwrites a receipt another writer stored after its read', async () => {
      const other = { fingerprint: { action: 'other' }, result: committed, createdAt: 'other-writer' };
      await h.seed(paths().receipt, other);

      await expect(advance({ createReceipt: true, unseen: paths().receipt })).rejects.toThrow();
      expect(await h.read(paths().receipt)).toEqual(other);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });

      await h.remove(paths().receipt);
      await expect(advance({ createReceipt: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().receipt)).toMatchObject({ result: committed });
    });

    it('a step may create a document, never overwriting one another writer stored after its read', async () => {
      const other = { note: 'other-writer' };
      await h.seed(paths().marker, other);

      await expect(advance({ createMarker: true, unseen: paths().marker })).rejects.toThrow();
      expect(await h.read(paths().marker)).toEqual(other);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();

      await h.remove(paths().marker);
      await expect(advance({ createMarker: true })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().marker)).toEqual({ note: 'created' });
      expect(await h.read(paths().receipt)).toMatchObject({ result: committed });
    });

    it('an action whose receipts live at their own document reads and writes its receipt there', async () => {
      const own = `sessions/${h.sessionId}/counterReceipts/transit-1`;
      await expect(advance({ receiptPath: own })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(own)).toMatchObject({ result: committed });
      expect(await h.read(paths().receipt)).toBeUndefined();
      stepRuns = 0;

      await expect(advance({ receiptPath: own })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      await expect(advance({ receiptPath: own, step: 2 })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      expect(stepRuns).toBe(0);
    });

    it('an action whose receipts keep their reply under its own field stores and replays it there', async () => {
      await expect(advance({ resultField: 'reply' })).resolves.toEqual({ outcome: 'committed', reply: committed });
      const stored = await h.read(paths().receipt);
      expect(stored).toEqual({ fingerprint: expect.anything(), reply: committed, createdAt: expect.anything() });
      stepRuns = 0;

      await expect(advance({ resultField: 'reply' })).resolves.toEqual({ outcome: 'replayed', reply: committed });
      await expect(advance({ resultField: 'reply', step: 2 })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
      });
      // A receipt whose reply is stored only under the shared field is not this action's reply.
      await h.seed(paths().receipt, { fingerprint: stored?.fingerprint, result: committed, createdAt: 'earlier' });
      await expect(advance({ resultField: 'reply' })).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict' },
        message: expect.stringMatching(/no replayable result/),
      });
      expect(stepRuns).toBe(0);

      // A stored stale reply keeps the action's field too.
      await h.remove(paths().receipt);
      await h.remove(paths().audit);
      await expect(advance({ resultField: 'reply', expectedRevision: 4 })).resolves.toMatchObject({ outcome: 'stale' });
      expect(await h.read(paths().receipt)).toEqual({
        fingerprint: expect.anything(), reply: expect.objectContaining({ status: 'stale' }), createdAt: expect.anything(),
      });
    });

    // #479: the declared actor paths are enforced before the receipt is read.
    const refusals: ReadonlyArray<readonly [string, readonly AdmissionPath[], ActorSnapshots, Record<string, unknown>]> = [
      ['a signed-out caller', CONSOLE_OR_FACILITATOR, caller({ uid: null }),
        { code: 'unauthenticated', message: 'Sign in before taking this action.',
          details: { commandError: 'unauthenticated', admissionDenial: 'unauthenticated' } }],
      ['a caller with no player record', CONSOLE_OR_FACILITATOR, caller({ player: null }),
        { code: 'permission-denied', message: 'Join the session first.',
          details: { commandError: 'unauthorized', admissionDenial: 'missing-player' } }],
      ['a kicked player', CONSOLE_OR_FACILITATOR, caller({ player: { role: 'player', connected: true, kickedAt: 1 } }),
        { code: 'permission-denied', message: 'This browser was kicked from this session.',
          details: { commandError: 'unauthorized', admissionDenial: 'kicked' } }],
      ['a disconnected player', CONSOLE_OR_FACILITATOR, caller({ player: { role: 'player', connected: false } }),
        { code: 'permission-denied', message: 'Reconnect to the session first.',
          details: { commandError: 'unauthorized', admissionDenial: 'disconnected' } }],
      ['a player whose presence lease expired', CONSOLE_OR_FACILITATOR,
        caller({ player: { role: 'player', connected: true, lastSeenAt: Timestamp.fromMillis(0) } }),
        { code: 'permission-denied', message: 'Reconnect to the session first.',
          details: { commandError: 'unauthorized', admissionDenial: 'stale-presence' } }],
      ['an escaping player', CONSOLE_OR_FACILITATOR,
        caller({ player: { role: 'player', connected: true, escapeState: { status: 'pending' } } }),
        { code: 'failed-precondition', message: 'Flee the destroyed ship before taking another ship action.',
          details: { commandError: 'conflict', admissionDenial: 'escaping' } }],
      ['a player who does not hold the console', CONSOLE_OR_FACILITATOR, caller({ consoleHolderUid: 'u9' }),
        { code: 'permission-denied', message: 'Only the player holding this console may take this action.',
          details: { commandError: 'unauthorized', admissionDenial: 'not-console-holder' } }],
      ['a facilitator without a live GM instance', CONSOLE_OR_FACILITATOR,
        caller({ player: facilitator, consoleHolderUid: 'u9', instance: null }),
        { code: 'permission-denied', message: 'Active GM instance required.',
          details: { commandError: 'unauthorized', admissionDenial: 'not-verified-facilitator' } }],
      ['a facilitator on a player-only action', [['active-player', 'player-role']], caller({ player: facilitator }),
        { code: 'permission-denied', message: 'Only a player may take this action.',
          details: { commandError: 'unauthorized', admissionDenial: 'not-player-role' } }],
      ['a player on a facilitator-only action', [['active-player', 'verified-facilitator']], caller(),
        { code: 'permission-denied', message: 'Active GM instance required.',
          details: { commandError: 'unauthorized', admissionDenial: 'not-verified-facilitator' } }],
    ];

    it.each(refusals)('%s is refused with its shared denial before the receipt or step', async (_name, declared, actor, denial) => {
      await expect(advance({ action: actionWithPaths(declared), actor })).rejects.toMatchObject(denial);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    const admissions: ReadonlyArray<readonly [string, readonly AdmissionPath[], ActorSnapshots]> = [
      ['the console holder', CONSOLE_OR_FACILITATOR, caller()],
      ['a live facilitator through the alternative path', CONSOLE_OR_FACILITATOR,
        caller({ player: facilitator, consoleHolderUid: 'u9' })],
      ['a connected player with an expired lease where presence is not checked',
        [['connected-player', 'player-role'], ['connected-player', 'gm-role']],
        caller({ player: { role: 'player', connected: true, lastSeenAt: Timestamp.fromMillis(0) } })],
      ['any signed-in caller where nothing more is declared', [[]], caller({ player: null })],
    ];

    it.each(admissions)('%s is admitted and the command commits', async (_name, declared, actor) => {
      await expect(advance({ action: actionWithPaths(declared), actor })).resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(stepRuns).toBe(1);
    });

    it('a retry from a caller who has since lost admission is refused instead of replayed', async () => {
      await advance();
      stepRuns = 0;

      await expect(advance({ actor: caller({ player: { role: 'player', connected: false } }) }))
        .rejects.toMatchObject({ details: { admissionDenial: 'disconnected' } });
      expect(stepRuns).toBe(0);
    });

    it('fails closed when the admitted caller is not the command\'s actor', async () => {
      await expect(advance({ actor: caller({ uid: 'u2' }) })).rejects.toThrow();
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    // #479: the declared Wolf-attack hold, through the existing attack-state predicate.
    it('a holding action is refused with the shared hold denial while an attack blocks movement', async () => {
      await h.seed(paths().attack, ACTIVE_ATTACK);

      await expect(advance({ ...actionWith('holds', 'required') })).rejects.toMatchObject(HOLD_DENIAL);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    it('a malformed attack document holds the action too', async () => {
      await h.seed(paths().attack, { attackId: 'attack-1' });

      await expect(advance({ ...actionWith('holds', 'required') })).rejects.toMatchObject(HOLD_DENIAL);
      expect(stepRuns).toBe(0);
    });

    it('a holding action commits once the attack has released normal movement', async () => {
      await h.seed(paths().attack, RELEASED_ATTACK);

      await expect(advance({ ...actionWith('holds', 'required') }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
    });

    it('a holding action still replays a command committed before the attack', async () => {
      await advance({ ...actionWith('holds', 'required') });
      await h.seed(paths().attack, ACTIVE_ATTACK);
      stepRuns = 0;

      await expect(advance({ ...actionWith('holds', 'required') }))
        .resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
    });

    it('an action the attack allows commits while an attack blocks movement', async () => {
      await h.seed(paths().attack, ACTIVE_ATTACK);

      await expect(advance({ ...actionWith('allowed', 'required') }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
    });

    it('a named-exception action is decided by its own attack predicate, which sees the attack', async () => {
      await h.seed(paths().attack, ACTIVE_ATTACK);
      const seen: unknown[] = [];
      const refuseDuringAttack = (attack: unknown) => {
        seen.push(attack);
        throw new Error('This action waits for its attack step.');
      };

      await expect(advance({ ...actionWith('exception', 'required'), attackException: refuseDuringAttack }))
        .rejects.toThrow('This action waits for its attack step.');
      expect(seen).toEqual([ACTIVE_ATTACK]);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();

      await expect(advance({ ...actionWith('exception', 'required'), attackException: () => undefined }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
    });

    it('a named-exception action without its own attack predicate fails closed', async () => {
      await expect(advance({ ...actionWith('exception', 'required') })).rejects.toThrow();
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    // #479: the declared revision rule, compared against the command's expected revision.
    const stale = { ...committed, status: 'stale', counter: 0, revision: 0 };
    const revisionCases: ReadonlyArray<readonly [RevisionRule, string, number | null, Record<string, unknown> | 'refused']> = [
      ['required', 'current', 0, { outcome: 'committed', reply: committed }],
      ['required', 'stale', 4, { outcome: 'stale', reply: stale }],
      ['required', 'missing', null, 'refused'],
      ['not-applicable', 'current', 0, { outcome: 'committed', reply: committed }],
      ['not-applicable', 'stale', 4, { outcome: 'committed', reply: committed }],
      ['not-applicable', 'missing', null, { outcome: 'committed', reply: committed }],
    ];

    it.each(revisionCases)('a %s revision rule with a %s expected revision', async (rule, _label, expectedRevision, result) => {
      const attempt = advance({ ...actionWith('allowed', rule), expectedRevision });
      if (result === 'refused') {
        await expect(attempt).rejects.toMatchObject(MISSING_REVISION_DENIAL);
        expect(stepRuns).toBe(0);
        expect(await h.read(paths().receipt)).toBeUndefined();
        return;
      }
      await expect(attempt).resolves.toEqual(result);
      if (result.outcome === 'stale') {
        expect(stepRuns).toBe(0);
        expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
        expect(await h.read(paths().receipt)).toMatchObject({ result: stale });
        expect(await h.read(paths().audit)).toBeUndefined();
      }
    });

    it('an action whose expected revision is not its fingerprint\'s supplies it, and the declared rule compares that one', async () => {
      // Its stored fingerprints keep expectedRevision null; the revision travels in the payload.
      const picked = actionWith('allowed', 'required');
      await expect(advance({ ...picked, expectedRevision: null, suppliedRevision: 4 }))
        .resolves.toEqual({ outcome: 'stale', reply: stale });
      await h.remove(paths().receipt);
      await expect(advance({ ...picked, expectedRevision: null, suppliedRevision: null }))
        .rejects.toMatchObject(MISSING_REVISION_DENIAL);
      await expect(advance({ ...picked, expectedRevision: null, suppliedRevision: 0 }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(await h.read(paths().receipt)).toMatchObject({ fingerprint: { expectedRevision: null } });
    });

    it('a further declared revision field that moved on gives the action\'s stale reply before its step runs', async () => {
      const { field, ...picked } = actionWithSecondRevisionField();
      await expect(advance({ ...picked, moreRevisions: { [field]: { expected: 2, current: 3 } } }))
        .resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toMatchObject({ result: stale });
      expect(await h.read(paths().audit)).toBeUndefined();

      await h.remove(paths().receipt);
      await expect(advance({ ...picked, moreRevisions: { [field]: { expected: 3, current: 3 } } }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
    });

    it('a further revision field may give its own stale reply, and the first moved field decides', async () => {
      const { field, ...picked } = actionWithSecondRevisionField();
      const own = { ...stale, counter: -1, revision: 3 };
      await expect(advance({ ...picked, moreRevisions: { [field]: { expected: 2, current: 3, ownStale: true } } }))
        .resolves.toEqual({ outcome: 'stale', reply: own });
      await h.remove(paths().receipt);
      // The primary revision is compared first.
      await expect(advance({
        ...picked, expectedRevision: 4, moreRevisions: { [field]: { expected: 2, current: 3, ownStale: true } },
      })).resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(stepRuns).toBe(0);
    });

    it('a further revision field is compared for a stale reply the action keeps unstored too', async () => {
      const { field, ...picked } = actionWithSecondRevisionField();
      await expect(advance({ ...picked, unstoredStale: true, moreRevisions: { [field]: { expected: 2, current: 3 } } }))
        .resolves.toEqual({ outcome: 'stale', reply: stale });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('a revision field the action\'s row does not declare fails closed before anything is written', async () => {
      const { action, authorize } = actionWithSecondRevisionField();
      await expect(advance({ action, ...(authorize ? { authorize } : {}), moreRevisions: { expectedUndeclaredRevision: { expected: 1, current: 1 } } }))
        .rejects.toThrow(/expectedUndeclaredRevision/);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('a further revision field compared before the receipt refuses a retry of a committed command too', async () => {
      const { field, ...picked } = actionWithSecondRevisionField();
      await expect(advance({ ...picked, moreRevisions: { [field]: { expected: 3, current: 3, beforeReceipt: true } } }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
      expect(stepRuns).toBe(1);
      // The exact retry, once that field has moved on, hears the stale reply instead of its replay.
      await expect(advance({ ...picked, moreRevisions: { [field]: { expected: 3, current: 4, beforeReceipt: true } } }))
        .resolves.toEqual({ outcome: 'stale', reply: { ...stale, counter: 1, revision: 1 } });
      expect(stepRuns).toBe(1);
      expect(await h.read(paths().session)).toEqual({ counter: 1, revision: 1 });
      expect(await h.read(paths().receipt)).toMatchObject({ result: committed });
    });

    it('a further revision field compared before the receipt decides first and stores no stale reply', async () => {
      const { field, ...picked } = actionWithSecondRevisionField();
      const own = { ...stale, counter: -1, revision: 4 };
      // Compared before the primary revision, which is also out of date here.
      await expect(advance({
        ...picked, expectedRevision: 4,
        moreRevisions: { [field]: { expected: 3, current: 4, ownStale: true, beforeReceipt: true } },
      })).resolves.toEqual({ outcome: 'stale', reply: own });
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
    });

    it.each(declaredCombinations())('hold %s with revision %s: the hold is decided before the revision during an attack',
      async (hold, rule) => {
        await h.seed(paths().attack, ACTIVE_ATTACK);
        const attempt = advance({
          ...actionWith(hold, rule), expectedRevision: 4,
          ...(hold === 'exception' ? { attackException: () => undefined } : {}),
        });
        if (hold === 'holds') await expect(attempt).rejects.toMatchObject(HOLD_DENIAL);
        else if (rule === 'not-applicable') await expect(attempt).resolves.toMatchObject({ outcome: 'committed' });
        else await expect(attempt).resolves.toEqual({ outcome: 'stale', reply: stale });
      });

    it('call-site preconditions refuse a new command before the declared hold, and a replay skips them', async () => {
      const closed = () => { throw new Error('Not this phase.'); };
      await h.seed(paths().attack, ACTIVE_ATTACK);
      await expect(advance({ ...actionWith('holds', 'required'), preconditions: closed }))
        .rejects.toThrow('Not this phase.');

      await h.remove(paths().attack);
      await advance();
      stepRuns = 0;
      await expect(advance({ preconditions: closed })).resolves.toEqual({ outcome: 'replayed', reply: committed });
    });

    it('an action whose row cannot express all its authorization must authorize before the receipt, even on replay', async () => {
      const action = actionWithHandlerAuthorization();
      await expect(advance({ action })).rejects.toThrow(/authorize/);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();

      const refused = () => { throw new Error('Only the session owner may do this.'); };
      await expect(advance({ action, authorize: refused })).rejects.toThrow('Only the session owner may do this.');
      expect(stepRuns).toBe(0);

      await expect(advance({ action, authorize: () => undefined })).resolves.toMatchObject({ outcome: 'committed' });
      stepRuns = 0;
      await expect(advance({ action, authorize: refused })).rejects.toThrow('Only the session owner may do this.');
      expect(stepRuns).toBe(0);
    });

    // #469: an actor rule a row declares to run after the receipt. An exact
    // retry replays before it, as these actions always did, so a former holder
    // still reads back their own command; a new command is refused by it with
    // the action's own code and wording.
    const notHolder = Object.assign(new Error('Only the current holder may advance this counter.'), {
      code: 'failed-precondition', details: { commandError: 'conflict' },
    });
    const refuseNotHolder = () => { throw notHolder; };

    it('an action whose row checks its actor after the receipt must supply that check, and no other action may', async () => {
      const picked = actionWithActorAfterReceipt();
      await expect(advance(picked)).rejects.toThrow(/authorizeAfterReceipt/);
      await expect(advance({ authorizeAfterReceipt: () => undefined })).rejects.toThrow(/actorAfterReceipt/);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('an after-receipt actor rule refuses a new command with its own error before the step, writing nothing', async () => {
      await expect(advance({ ...actionWithActorAfterReceipt(), authorizeAfterReceipt: refuseNotHolder }))
        .rejects.toBe(notHolder);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
    });

    it('an exact retry replays its stored reply before the after-receipt actor rule', async () => {
      const picked = actionWithActorAfterReceipt();
      await expect(advance({ ...picked, authorizeAfterReceipt: () => undefined }))
        .resolves.toEqual({ outcome: 'committed', reply: committed });
      stepRuns = 0;
      await expect(advance({ ...picked, authorizeAfterReceipt: refuseNotHolder }))
        .resolves.toEqual({ outcome: 'replayed', reply: committed });
      expect(stepRuns).toBe(0);
    });

    it('an after-receipt actor rule runs after the call-site preconditions and hold, and before the revision rule', async () => {
      const picked = actionWithActorAfterReceipt();
      const closed = () => { throw new Error('The counter window is closed.'); };
      await expect(advance({ ...picked, preconditions: closed, authorizeAfterReceipt: refuseNotHolder }))
        .rejects.toThrow('The counter window is closed.');
      await h.seed(paths().attack, ACTIVE_ATTACK);
      await expect(advance({ ...picked, authorizeAfterReceipt: refuseNotHolder }))
        .rejects.toMatchObject({ details: { admissionDenial: 'wolf-attack-hold' } });
      await h.remove(paths().attack);
      // A caller the rule refuses is never shown, or stored, a stale reply carrying current state.
      await expect(advance({ ...picked, expectedRevision: 4, authorizeAfterReceipt: refuseNotHolder }))
        .rejects.toBe(notHolder);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });

    it('an after-receipt actor rule refuses a command with no request id and a preflight that checks a new command', async () => {
      const picked = actionWithActorAfterReceipt();
      await expect(advanceWithoutReceipt({ ...picked, authorizeAfterReceipt: refuseNotHolder })).rejects.toBe(notHolder);
      await expect(advance({ ...picked, preflight: true, checkNew: true, authorizeAfterReceipt: refuseNotHolder }))
        .rejects.toBe(notHolder);
      expect(stepRuns).toBe(0);
      expect(await h.read(paths().receipt)).toBeUndefined();
    });
  });
}
