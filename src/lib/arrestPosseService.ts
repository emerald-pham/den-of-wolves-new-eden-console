import type { ArrestPosseOutcome } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, defaultCommandClient, expectReply, type CommandClient } from './commandClient';
import { captureSessionAuthority, isCurrentSessionAuthority } from './sessionMutationAuthority';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Resolve an attendance count from the current GM's own physical attestation. */
export async function resolveArrestPosse(
  targetUid: string,
  presentPlayerUids: readonly string[],
  expectedCycle: number,
  expectedRevision: number,
  commands: CommandClient = defaultCommandClient,
): Promise<ArrestPosseOutcome> {
  const store = useSessionStore.getState();
  if (!store.session || !store.me || store.me.role !== 'gm' || !store.gmInstance ||
      store.me.sessionId !== store.session.id || store.gmInstance.sessionId !== store.session.id ||
      store.gmInstance.uid !== store.me.uid || store.session.currentTurn !== expectedCycle) {
    throw new CommandFailure({ kind: 'unauthorized', code: 'permission-denied',
      message: 'The current facilitator session is required to resolve this posse.' });
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetUid) || !Number.isSafeInteger(expectedCycle) || expectedCycle < 1 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
      presentPlayerUids.length > 200 || presentPlayerUids.some((uid) => !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) ||
      new Set(presentPlayerUids).size !== presentPlayerUids.length || presentPlayerUids.includes(targetUid)) {
    throw new CommandFailure({ kind: 'malformed-input', code: 'invalid-argument',
      message: 'Choose a current target and a unique set of present players.' });
  }
  const sessionId = store.session.id;
  const uid = store.me.uid;
  const checkpoint = captureSessionAuthority(sessionId, uid);
  const payload = {
    instanceId: store.gmInstance.id,
    expectedCycle,
    expectedRevision,
    targetUid,
    presentPlayerUids: [...presentPlayerUids].sort(),
  };
  const outcome = await expectReply(commands.send<ArrestPosseOutcome>({
    callable: 'resolveArrestPosse',
    payload,
    offline: 'fail-fast',
    parseReply: (result, request) => validPosseOutcome(result, request.requestId) ? result as ArrestPosseOutcome : undefined,
  }));
  // The facilitator console expects one outcome per call; a duplicate tap reports the attempt still in flight.
  if (!outcome) {
    throw new CommandFailure({ kind: 'conflict', code: 'aborted',
      message: 'This posse resolution is already being sent. Wait for its result.' });
  }
  const current = useSessionStore.getState();
  if (!isCurrentSessionAuthority(checkpoint) || current.session?.currentTurn !== expectedCycle ||
      current.gmInstance?.id !== payload.instanceId) {
    throw new CommandFailure({ kind: 'stale-revision', code: 'failed-precondition',
      message: 'The facilitator authority changed before the posse result arrived.' });
  }
  return outcome;

  function validPosseOutcome(result: unknown, requestId: string): boolean {
    return !(!isRecord(result) || Object.keys(result).some((key) => ![
      'status', 'type', 'sessionId', 'requestId', 'turn', 'revision', 'targetUid',
      'requiredPlayers', 'presentPlayers', 'outcome', 'deadlineCycle',
    ].includes(key)) || result.status !== 'committed' || result.type !== 'arrest-posse-outcome' ||
      result.sessionId !== sessionId || result.requestId !== requestId || result.turn !== expectedCycle ||
      !Number.isSafeInteger(result.revision) || result.revision !== expectedRevision + 1 ||
      result.targetUid !== targetUid || !Number.isSafeInteger(result.requiredPlayers) ||
      (result.requiredPlayers as number) < 0 || result.presentPlayers !== presentPlayerUids.length ||
      (result.outcome !== 'arrested' && result.outcome !== 'not-arrested') ||
      (result.outcome === 'arrested'
        ? result.deadlineCycle !== expectedCycle + 1
        : result.deadlineCycle !== undefined));
  }
}
