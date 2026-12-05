import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { ACTION_ADMISSION } from './actionAdmission';
import { admitActor } from './actor';
import { commandError } from './commandErrors';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, NO_DOMAIN_WRITES, runCommandReceipt, type AdmissionDenial, type CommandStepResult } from './commandReceipt';
import { buildPrivacySafeEventRecord } from './eventRedaction';
import { clearHeldTurnAdvancePhase } from './turnInterstitial';
import { turnPhaseState, turnStateForPhaseContext, updateTurnStateForPhase, type TurnPhase, type TurnState } from './turnZero';

type Result = Readonly<{ status: 'cleared'; cycle: number; pausedAt: string; turnPhase: TurnPhase; turnState?: TurnState }>;
interface Dependencies {
  db: Pick<Firestore, 'doc' | 'runTransaction'>;
  requireActiveGameplayPhase: (session: DocumentSnapshot) => void;
  serverTimestamp: () => unknown;
  now?: () => number;
  /**
   * The session's connected member records, read in the clear's own transaction. A member's
   * session view is a serialized read that runs when its own record changes or every 5 s, so
   * each one is marked with the clear and a held device reads the cleared session at once (#666).
   */
  connectedMemberRecords?: (tx: Transaction, sessionId: string) => Promise<readonly DocumentReference[]>;
}
function record(v: unknown): v is Record<string, unknown> { return !!v && typeof v === 'object' && !Array.isArray(v); }
function identifier(v: unknown): v is string { return typeof v === 'string' && /^[\w-]{1,128}$/.test(v); }
function resultState(v: unknown, cycle: number, pausedAt: string): Result | undefined {
  if (!record(v) || v.status !== 'cleared' || v.cycle !== cycle || v.pausedAt !== pausedAt) return undefined;
  const phase = turnPhaseState(v.turnPhase);
  if (!phase || phase.turn !== cycle || phase.timerPause) return undefined;
  return v as unknown as Result;
}

/** Every way a caller fails the active-member path keeps the refusal its members already see. */
const RECONNECT_WORDING: Readonly<Partial<Record<AdmissionDenial, string>>> = Object.fromEntries(
  (['missing-player', 'kicked', 'disconnected', 'stale-presence'] as const)
    .map((denial) => [denial, 'Reconnect before clearing the cycle briefing.']),
);

function briefingChanged(): never {
  throw commandError('failed-precondition','The cycle briefing changed.','stale-revision');
}

/**
 * Current member authority precedes receipt reads; one durable hold owns one
 * clear. The clear runs on the command-receipt module.
 */
export function createTurnInterstitialHandler(deps: Dependencies) {
  return async (request: {auth?: {uid: string}; data?: unknown}): Promise<Result> => {
    const uid = commandCallerUid(request.auth);
    const data = request.data;
    if (!record(data) || Object.keys(data).some(k => !['sessionId','requestId','expectedCycle','expectedPausedAt'].includes(k)) ||
        !identifier(data.sessionId) || !identifier(data.requestId) || !Number.isSafeInteger(data.expectedCycle) ||
        (data.expectedCycle as number) < 1 || typeof data.expectedPausedAt !== 'string' ||
        !Number.isFinite(Date.parse(data.expectedPausedAt)) || new Date(data.expectedPausedAt).toISOString() !== data.expectedPausedAt) {
      throw new HttpsError('invalid-argument', 'A current cycle briefing and clear request are required.');
    }
    const sessionId = data.sessionId, requestId = data.requestId;
    const cycle = data.expectedCycle as number, pausedAt = data.expectedPausedAt;
    const sessionRef = deps.db.doc(`sessions/${sessionId}`);
    const playerRef = deps.db.doc(`sessions/${sessionId}/players/${uid}`);
    const holdRef = deps.db.doc(`sessions/${sessionId}/turnInterstitials/${cycle}`);
    const fingerprint: CommandFingerprint = {action:'clear-turn-interstitial',sessionId,requestId,
      actorUid:uid,instanceId:null,expectedRevision:cycle,payload:{pausedAt}};
    return deps.db.runTransaction(async tx => {
      const [session,player,hold] = await Promise.all([tx.get(sessionRef),tx.get(playerRef),tx.get(holdRef)]);
      const now = new Date();
      // Only a clear of a still-held briefing can mark members; a replay or a later clear reads no member record.
      // The caller's own record must pass the declared actor path first, so a caller the receipt will refuse
      // (a non-member, a kicked, disconnected or stale member) reads and locks no other member's record (#666 N1).
      const admitted = ACTION_ADMISSION.clearTurnAdvanceInterstitial.actor.some(path => admitActor(path,{uid,player,now}).admitted);
      const members = admitted && hold.get('status') === 'held' ? await deps.connectedMemberRecords?.(tx,sessionId) ?? [] : [];
      if (!session.exists) throw new HttpsError('not-found','No such session.');
      const phase = turnPhaseState(session.get('turnPhase'));
      const storedEntity = session.get('turnState');
      const maxTurn = session.get('turnLimit') ?? 6;
      const currentEntity = turnStateForPhaseContext(storedEntity,phase,cycle,maxTurn);
      // Replays report the current clock as well as retaining the original private receipt.
      // A later extension or hold cannot be overwritten by an old clear response.
      const currentResult = (original: Result): Result => ({status:original.status,cycle:original.cycle,pausedAt:original.pausedAt,turnPhase:phase!,
        ...(currentEntity ? {turnState:currentEntity} : {})});
      const { reply } = await runCommandReceipt(tx, deps.db, {
        admission: {
          action: 'clearTurnAdvanceInterstitial',
          actor: { uid, player, now },
          denialWording: RECONNECT_WORDING,
          // Before the receipt, as before: the game must be in play and the
          // request must name the current cycle's held briefing, so a retry
          // after the cycle moved on is refused rather than replayed. The
          // declared revision below is therefore current whenever it is compared.
          authorize: () => {
            deps.requireActiveGameplayPhase(session);
            if (session.get('currentTurn') !== cycle) briefingChanged();
            if (!phase || phase.turn !== cycle || !hold.exists || hold.get('cycle') !== cycle || hold.get('pausedAt') !== pausedAt)
              briefingChanged();
          },
          revision: {
            current: session.get('currentTurn') as number,
            stale: briefingChanged,
            fields: { expectedPausedAt: { expected: pausedAt, current: hold.get('pausedAt') } },
          },
        },
        fingerprint,
        label: 'cycle briefing clear',
        createdAt: deps.serverTimestamp(),
        isReply: (value): value is Result => resultState(value,cycle,pausedAt) !== undefined,
        replayed: (original) => currentResult(original),
        step: (): CommandStepResult<Result> => {
          // Another member already cleared this hold: answer with its clear, keeping no receipt, as before.
          if (hold.get('status') === 'cleared') {
            const original = resultState(hold.get('result'),cycle,pausedAt);
            if (!original) throw commandError('failed-precondition','The briefing clear receipt is unavailable.','conflict');
            return { kind: 'commit', reply: currentResult(original), writes: NO_DOMAIN_WRITES, receipt: 'none' };
          }
          if (hold.get('status') !== 'held') briefingChanged();
          const now = deps.now?.() ?? Date.now();
          const resumed = clearHeldTurnAdvancePhase(phase!,cycle,pausedAt,now);
          if (!resumed) throw commandError('failed-precondition','Clear the current briefing before resuming the clock.','stale-revision');
          const entity = currentEntity ? updateTurnStateForPhase(resumed,currentEntity) : undefined;
          const result: Result = {status:'cleared',cycle,pausedAt,turnPhase:resumed,...(entity ? {turnState:entity} : {})};
          return { kind: 'commit', reply: result, writes: [
            { kind: 'update', reference: sessionRef,
              fields: {turnPhase:resumed,...(entity ? {turnState:entity} : {}),updatedAt:deps.serverTimestamp()} },
            { kind: 'update', reference: holdRef, fields: {status:'cleared',result,clearedAt:new Date(now).toISOString()} },
            { kind: 'set', reference: deps.db.doc(`sessions/${sessionId}/events/turn-interstitial-cleared-${cycle}`),
              fields: buildPrivacySafeEventRecord({
                type:'timer-pause',payload:{action:'resumed',reason:'turn-interstitial',turn:cycle,window:'restricted'},
                createdAt:deps.serverTimestamp()}) },
            ...members.map(reference => ({ kind: 'update' as const, reference, fields: {cycleBriefingCleared:{cycle,pausedAt}} })),
          ] };
        },
      });
      return reply;
    });
  };
}
