import { useSessionStore } from '@/store/useSessionStore';
import type { ActionSpec } from './commandClient';

/**
 * A committed, replayed or stale VIP card reply. The panels wait for the
 * private hand and maintenance projections, so only the binding matters here.
 */
export type VipCardReply = Readonly<{ status: 'committed' | 'replayed' | 'stale'; sessionId: string }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A stale VIP reply carries no `requestId`, so every reply is bound through its
 * vessel envelope's idempotency key, which the server sets to the request id.
 */
function vipCardAction(callable: string, vesselId: string, payload: Readonly<Record<string, unknown>>): ActionSpec<VipCardReply> {
  return {
    callable,
    payload,
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: (data, request) => isRecord(data) &&
      (data.status === 'committed' || data.status === 'replayed' || data.status === 'stale') &&
      data.sessionId === request.sessionId && data.idempotencyKey === request.requestId && data.vesselId === vesselId
      ? data as VipCardReply : undefined,
  };
}

function instance(): Readonly<{ instanceId?: string }> {
  const gmInstance = useSessionStore.getState().gmInstance;
  return gmInstance ? { instanceId: gmInstance.id } : {};
}

/** Draw one private Dione VIP card during maintenance step 5. */
export function drawVipCardAction(expectedRevision: number, consoleRoleId?: string): ActionSpec<VipCardReply> {
  return vipCardAction('drawVipCard', 'dione', {
    shipId: 'dione', expectedRevision, ...instance(), ...(consoleRoleId ? { consoleRoleId } : {}),
  });
}

/** Transfer an owned VIP card to another player during Coordination. */
export function transferVipCardAction(cardId: string, targetUid: string, expectedRevision: number): ActionSpec<VipCardReply> {
  return vipCardAction('transferVipCard', 'dione', { cardId, targetUid, expectedRevision, ...instance() });
}

/** Discard an owned VIP card to reroll one die of the open unrest check. */
export function rerollVipUnrestAction(
  shipId: string,
  cardId: string,
  dieIndex: 0 | 1,
  expectedRevision: number,
  consoleRoleId?: string,
): ActionSpec<VipCardReply> {
  return vipCardAction('rerollVipUnrest', shipId, {
    shipId, cardId, dieIndex, expectedRevision, ...instance(), ...(consoleRoleId ? { consoleRoleId } : {}),
  });
}
