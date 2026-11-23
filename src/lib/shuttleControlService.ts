import type { ActionSpec } from './commandClient';
import { useSessionStore } from '@/store/useSessionStore';

export interface ShuttleControlTransferReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly action: 'handoff' | 'reclaim';
  readonly shuttleId: string;
  readonly holderUid?: string;
  readonly revision?: number;
}

/** One printed-owner or facilitator handoff or reclaim, sent through the command module. */
export function transferShuttleControlAction(
  shuttleId: string,
  action: 'handoff' | 'reclaim',
  expectedRevision: number,
  targetUid?: string,
): ActionSpec<ShuttleControlTransferReply> {
  const { gmInstance } = useSessionStore.getState();
  return {
    callable: 'transferShuttleControlCommand',
    payload: {
      shuttleId,
      action,
      expectedRevision,
      ...(targetUid ? { targetUid } : {}),
      ...(gmInstance ? { instanceId: gmInstance.id } : {}),
    },
    retryIdentity: JSON.stringify([shuttleId, action, expectedRevision, targetUid ?? null, gmInstance?.id ?? null]),
    offline: 'fail-fast',
    parseReply: (data, request) => {
      if (typeof data !== 'object' || data === null) return undefined;
      const reply = data as ShuttleControlTransferReply;
      return (reply.status === 'committed' || reply.status === 'replayed') &&
        reply.sessionId === request.sessionId && reply.requestId === request.requestId &&
        reply.shuttleId === shuttleId && reply.action === action ? reply : undefined;
    },
  };
}
