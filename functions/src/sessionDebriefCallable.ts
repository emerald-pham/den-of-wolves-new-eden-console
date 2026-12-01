import { FieldValue, type DocumentSnapshot, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { requireSignedInUid } from './actor';
import {
  closeSessionInTransaction, commitTerminal, sessionDebriefProjection, type SessionDebriefSnapshot,
} from './sessionDebrief';

interface CallableRequest {
  readonly auth?: { readonly uid: string };
  readonly data?: unknown;
}

interface DebriefCommand {
  readonly sessionId: string;
  readonly instanceId: string;
  readonly requestId: string;
}

export type DebriefLifecycleAction = 'begin' | 'close';

export interface DebriefActionResult {
  readonly phase: 'debrief' | 'closed';
  readonly committed: boolean;
  readonly cycle: number;
  readonly result: SessionDebriefSnapshot['result'];
}

function boundedId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
}

function parseCommand(value: unknown): DebriefCommand {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'A valid session debrief request is required.');
  }
  const data = value as Record<string, unknown>;
  const expected = ['sessionId', 'instanceId', 'requestId'];
  if (Object.keys(data).length !== expected.length || Object.keys(data).some(key => !expected.includes(key)) ||
      !boundedId(data.sessionId) || !boundedId(data.instanceId) || !boundedId(data.requestId)) {
    throw new HttpsError('invalid-argument', 'A session, active GM instance, and request ID are required.');
  }
  return { sessionId: data.sessionId, instanceId: data.instanceId, requestId: data.requestId };
}


function storedSnapshot(session: DocumentSnapshot): SessionDebriefSnapshot | undefined {
  const projected = sessionDebriefProjection(session.get('debriefSnapshot'), { groupId: 'gm', vesselIds: [], gm: true });
  return projected ? session.get('debriefSnapshot') as SessionDebriefSnapshot : undefined;
}

function storedReceiptResult(value: unknown, uid: string, command: DebriefCommand,
  action: DebriefLifecycleAction): DebriefActionResult | undefined {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  const result = raw?.result && typeof raw.result === 'object' ? raw.result as Record<string, unknown> : undefined;
  if (!raw || raw.actorUid !== uid || raw.instanceId !== command.instanceId || raw.action !== action ||
      raw.requestId !== command.requestId || !result || result.phase !== (action === 'begin' ? 'debrief' : 'closed') ||
      typeof result.committed !== 'boolean' || !Number.isSafeInteger(result.cycle) ||
      !['success', 'failure', 'completed'].includes(String(result.result))) return undefined;
  return { phase: action === 'begin' ? 'debrief' : 'closed', committed: result.committed, cycle: Number(result.cycle),
    result: result.result as SessionDebriefSnapshot['result'] };
}

/**
 * Authenticated GM lifecycle commands. Each command runs in one transaction
 * with its actor-bound receipt, so competing requests commit one terminal
 * snapshot and every exact retry returns its own original result.
 */
export function createSessionDebriefCommands({ db, isLiveGmInstance }: {
  readonly db: Firestore;
  readonly isLiveGmInstance: (instance: DocumentSnapshot, player: DocumentSnapshot, uid: string) => boolean;
}) {
  async function transactCommand(request: CallableRequest, action: DebriefLifecycleAction): Promise<DebriefActionResult> {
    const uid = requireSignedInUid(request.auth, 'Sign in before using session debrief controls.');
    const command = parseCommand(request.data);
    const sessionRef = db.doc(`sessions/${command.sessionId}`);
    const playerRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
    const instanceRef = db.doc(`sessions/${command.sessionId}/gmInstances/${command.instanceId}`);
    const receiptRef = db.doc(`sessions/${command.sessionId}/debriefActions/${command.requestId}`);
    return db.runTransaction(async tx => {
      const [session, player, instance, receipt] = await Promise.all([
        tx.get(sessionRef), tx.get(playerRef), tx.get(instanceRef), tx.get(receiptRef),
      ]);
      if (!session.exists) throw new HttpsError('not-found', 'No such session.');
      if (!isLiveGmInstance(instance, player, uid)) {
        throw new HttpsError('permission-denied', 'A live GM instance is required for debrief controls.');
      }
      if (receipt.exists) {
        const replay = storedReceiptResult(receipt.data(), uid, command, action);
        if (!replay) throw new HttpsError('failed-precondition', 'This request ID belongs to a different debrief action.');
        return replay;
      }
      let result: DebriefActionResult;
      const phase = session.get('phase');
      if (action === 'close') {
        try {
          const closed = closeSessionInTransaction(tx, sessionRef, session);
          result = { phase: 'closed', committed: closed.closed, cycle: closed.snapshot.cycle, result: closed.snapshot.result };
        } catch (error) {
          throw new HttpsError('failed-precondition', error instanceof Error ? error.message : 'A committed debrief is required.');
        }
      } else if (phase === 'debrief') {
        // A competing request lost the race: report the one committed failure
        // debrief rather than freezing a second record.
        const existing = storedSnapshot(session);
        if (!existing || existing.source !== 'failure-review' && existing.source !== 'success-review') {
          throw new HttpsError('failed-precondition', 'This session does not have an enterable ending debrief.');
        }
        result = { phase: 'debrief', committed: false, cycle: existing.cycle, result: existing.result };
      } else {
        if (phase !== 'failure' && phase !== 'success') {
          throw new HttpsError('failed-precondition', 'Only an authoritative ending can enter debrief.');
        }
        try {
          const committed = commitTerminal(tx, sessionRef, session, {
            source: phase === 'failure' ? 'failure-review' : 'success-review', committedAt: new Date().toISOString(),
          });
          result = { phase: 'debrief', committed: committed.committed,
            cycle: committed.snapshot.cycle, result: committed.snapshot.result };
        } catch (error) {
          throw new HttpsError('failed-precondition', error instanceof Error ? error.message : 'The failure debrief is invalid.');
        }
      }
      tx.create(receiptRef, {
        actorUid: uid, instanceId: command.instanceId, action, requestId: command.requestId,
        result, createdAt: FieldValue.serverTimestamp(),
      });
      return result;
    });
  }

  return {
    begin: (request: CallableRequest) => transactCommand(request, 'begin'),
    close: (request: CallableRequest) => transactCommand(request, 'close'),
  };
}
