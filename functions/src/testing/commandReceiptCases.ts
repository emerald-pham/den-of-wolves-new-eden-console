import { beforeEach, describe, expect, it } from 'vitest';
import type { CommandFingerprint } from '../commandIdempotency';
import {
  runCommandReceipt,
  type CommandReceiptDatabase,
  type CommandReceiptOutcome,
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

type Advance = Readonly<{
  actorUid?: string;
  step?: number;
  expectedRevision?: number;
  legacyAllowedPaths?: readonly string[];
  refuse?: boolean;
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
    });

    function fingerprint(options: Advance): CommandFingerprint {
      return {
        action: 'counter-advance', sessionId: h.sessionId, requestId: REQUEST,
        actorUid: options.actorUid ?? 'u1', instanceId: null,
        expectedRevision: options.expectedRevision ?? 0, payload: { step: options.step ?? 1 },
      };
    }

    function advance(options: Advance = {}): Promise<CommandReceiptOutcome<CounterReply>> {
      const command = fingerprint(options);
      return h.run((tx) => runCommandReceipt(tx, h.db, {
        fingerprint: command,
        label: 'counter advance',
        createdAt: h.serverTimestamp(),
        isReply: isCounterReply,
        audit: { action: 'fighter-construction', classifyReplay: classifyCounterReplay },
        ...(options.legacyAllowedPaths ? { legacyRequestIds: { allowedPaths: options.legacyAllowedPaths } } : {}),
        step: async (): Promise<CommandStepResult<CounterReply>> => {
          stepRuns += 1;
          const sessionRef = h.db.doc(paths().session);
          const session = await tx.get(sessionRef);
          const counter = session.get('counter') as number;
          const revision = session.get('revision') as number;
          const base = { requestId: REQUEST, actorRoleId: 'wing-commander', phase: 'active' } as const;
          if (options.refuse) throw new Error('The domain step refused this advance.');
          if (command.expectedRevision !== revision) {
            return { kind: 'stale', reply: { ...base, status: 'stale', counter, revision } };
          }
          if (counter >= LIMIT) return { kind: 'no-op', reply: { ...base, status: 'unchanged', counter, revision } };
          const reply: CounterReply = { ...base, status: 'committed', counter: counter + 1, revision: revision + 1 };
          return {
            kind: 'commit',
            reply,
            writes: [{ kind: 'update', reference: sessionRef, fields: { counter: counter + 1, revision: revision + 1 } }],
            audit: {
              revision: revision + 1, actorRoleId: 'wing-commander', phase: 'active',
              detail: { choice: command.payload, result: reply },
            },
          };
        },
      }));
    }

    beforeEach(async () => {
      h = await harness();
      stepRuns = 0;
      await h.seed(paths().session, { counter: 0, revision: 0 });
    });

    const committed = {
      status: 'committed', requestId: REQUEST, counter: 1, revision: 1, actorRoleId: 'wing-commander', phase: 'active',
    };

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

    it('a step that refuses leaves no receipt, audit or domain change', async () => {
      await expect(advance({ refuse: true })).rejects.toThrow('The domain step refused this advance.');
      expect(await h.read(paths().session)).toEqual({ counter: 0, revision: 0 });
      expect(await h.read(paths().receipt)).toBeUndefined();
      expect(await h.read(paths().audit)).toBeUndefined();
    });
  });
}
