import type { ArrestCaseDispositionResult, ArrestPrisonerDisposition } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import { dispatchSessionEvent } from './sessionDispatch';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { CommandFailure, defaultCommandClient, expectReply, type CommandClient } from './commandClient';

export interface ResolveArrestCaseDispositionInput {
  readonly targetUid: string;
  readonly expectedCycle: number;
  readonly expectedRevision: number;
  readonly expectedSetupRevision: number;
  readonly disposition: ArrestPrisonerDisposition;
  readonly ruling?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Submit the facilitator's private prisoner ruling against the current server
 * snapshot, through the command module. Every failure is a CommandFailure whose
 * message is player-safe copy.
 */
export async function resolveArrestCaseDisposition(
  input: ResolveArrestCaseDispositionInput,
  commands: CommandClient = defaultCommandClient,
): Promise<ArrestCaseDispositionResult> {
  const store = useSessionStore.getState();
  const { session, me, gmInstance } = store;
  if (!session || !me || me.role !== 'gm' || !gmInstance || me.sessionId !== session.id ||
      gmInstance.sessionId !== session.id || gmInstance.uid !== me.uid ||
      session.currentTurn !== input.expectedCycle || session.phase !== 'active') {
    throw new CommandFailure({ kind: 'unauthorized', code: 'permission-denied',
      message: 'The current facilitator session is required to rule on this prisoner case.' });
  }
  const setupRevision = Number.isSafeInteger(session.setupRevision) && (session.setupRevision ?? 0) >= 0
    ? session.setupRevision ?? 0 : 0;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.targetUid) || input.targetUid === me.uid ||
      !Number.isSafeInteger(input.expectedCycle) || input.expectedCycle < 1 ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 ||
      !Number.isSafeInteger(input.expectedSetupRevision) || input.expectedSetupRevision !== setupRevision ||
      !['released', 'executed', 'facilitator-resolution'].includes(input.disposition) ||
      (input.ruling !== undefined && (input.ruling.trim().length === 0 || input.ruling.trim().length > 240)) ||
      input.disposition === 'facilitator-resolution' && input.ruling === undefined ||
      input.disposition !== 'facilitator-resolution' && input.ruling !== undefined) {
    throw new CommandFailure({ kind: 'malformed-input', code: 'invalid-argument',
      message: 'Refresh the facilitator session and prisoner case before recording a ruling.' });
  }
  const sessionId = session.id;
  const uid = me.uid;
  const instanceId = gmInstance.id;
  const expectedSetupRevisionAfter = input.expectedSetupRevision + (input.disposition === 'executed' ? 1 : 0);
  const reply = await expectReply(commands.send<ArrestCaseDispositionResult>({
    callable: 'resolveArrestCaseDisposition',
    payload: {
      instanceId, targetUid: input.targetUid,
      expectedCycle: input.expectedCycle, expectedRevision: input.expectedRevision,
      expectedSetupRevision: input.expectedSetupRevision, disposition: input.disposition,
      ...(input.ruling === undefined ? {} : { ruling: input.ruling.trim() }),
    },
    offline: 'fail-fast',
    parseReply: (data, request) => validRuling(data, request.requestId)
      ? data as unknown as ArrestCaseDispositionResult : undefined,
  }));
  // The facilitator console expects one ruling per call; a duplicate tap reports the attempt still in flight.
  if (!reply) {
    throw new CommandFailure({ kind: 'conflict', code: 'aborted',
      message: 'This prisoner ruling is already being sent. Wait for its result.' });
  }
  const current = useSessionStore.getState();
  const observedSetupRevision = current.session?.setupRevision ?? 0;
  if (!hasFreshSessionAuthority() || current.session?.id !== sessionId || current.session.currentTurn !== input.expectedCycle ||
      current.session.phase !== 'active' || current.me?.uid !== uid || current.me.role !== 'gm' ||
      current.gmInstance?.id !== instanceId || current.gmInstance.uid !== uid ||
      (observedSetupRevision !== input.expectedSetupRevision && observedSetupRevision !== expectedSetupRevisionAfter)) {
    throw new CommandFailure({ kind: 'stale-revision', code: 'failed-precondition',
      message: 'The facilitator authority changed before the prisoner ruling arrived.' });
  }
  if (observedSetupRevision !== expectedSetupRevisionAfter && current.session) {
    dispatchSessionEvent({ type: 'feature-reply', basis: current.session, session: { ...current.session, setupRevision: expectedSetupRevisionAfter } });
  }
  return reply;

  function validRuling(reply: unknown, requestId: string): boolean {
    return !(!isRecord(reply) || Object.keys(reply).some((key) => ![
      'status', 'type', 'sessionId', 'requestId', 'targetUid', 'turn', 'revision', 'deadlineCycle',
      'deadlineMet', 'disposition', 'setupRevision', 'replacementEligibilityRevision', 'ruling',
    ].includes(key)) || reply.status !== 'committed' || reply.type !== 'arrest-case-disposition' ||
      reply.sessionId !== sessionId || reply.requestId !== requestId || reply.targetUid !== input.targetUid ||
      reply.turn !== input.expectedCycle || !Number.isSafeInteger(reply.revision) ||
      (reply.revision as number) !== input.expectedRevision + 1 ||
      !Number.isSafeInteger(reply.deadlineCycle) || (reply.deadlineCycle as number) < 2 ||
      typeof reply.deadlineMet !== 'boolean' || reply.disposition !== input.disposition ||
      reply.setupRevision !== expectedSetupRevisionAfter ||
      (input.disposition === 'executed'
        ? !Number.isSafeInteger(reply.replacementEligibilityRevision) ||
          (reply.replacementEligibilityRevision as number) < 1
        : reply.replacementEligibilityRevision !== undefined) ||
      (input.ruling === undefined ? reply.ruling !== undefined : reply.ruling !== input.ruling.trim()));
  }
}
