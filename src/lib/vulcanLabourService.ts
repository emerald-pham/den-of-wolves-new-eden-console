import type { ActionSpec } from './commandClient';
import { useSessionStore } from '@/store/useSessionStore';

export interface VulcanLabourChoice {
  readonly sourceConsoleId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly expectedRevision: number;
  readonly targetExpectedRevision: number;
  readonly productionScrap?: boolean;
  readonly productionOreAmount?: number;
}

export interface VulcanLabourReply {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly message?: string;
}

/** One Vulcan Additional Labour charge on another ship's console, sent through the command module. */
export function vulcanLabourAction(choice: VulcanLabourChoice): ActionSpec<VulcanLabourReply> {
  const { gmInstance } = useSessionStore.getState();
  const payload = {
    sourceConsoleId: choice.sourceConsoleId,
    targetShipId: choice.targetShipId,
    targetConsoleId: choice.targetConsoleId,
    expectedRevision: choice.expectedRevision,
    targetExpectedRevision: choice.targetExpectedRevision,
    ...(choice.productionScrap === undefined ? {} : { productionScrap: choice.productionScrap }),
    ...(choice.productionOreAmount === undefined ? {} : { productionOreAmount: choice.productionOreAmount }),
    ...(gmInstance ? { instanceId: gmInstance.id } : {}),
  };
  return {
    callable: 'runVulcanAdditionalLabour',
    payload,
    retryIdentity: JSON.stringify(payload),
    offline: 'fail-fast',
    parseReply: (data, request) => {
      if (typeof data !== 'object' || data === null) return undefined;
      const reply = data as VulcanLabourReply;
      return (reply.status === 'committed' || reply.status === 'replayed' || reply.status === 'stale') &&
        reply.sessionId === request.sessionId && reply.requestId === request.requestId &&
        reply.targetShipId === choice.targetShipId && reply.targetConsoleId === choice.targetConsoleId &&
        (reply.message === undefined || typeof reply.message === 'string') ? reply : undefined;
    },
  };
}
