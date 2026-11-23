import { useSessionStore } from '@/store/useSessionStore';
import type { ActionSpec } from './commandClient';
import type { VesselActionEnvelope } from '@/types/vesselAction';

type VesselActionClientEnvelope = Partial<VesselActionEnvelope>;

export type AssignShipDamageResult =
  | ({ readonly destroyed: true } & VesselActionClientEnvelope)
  | {
    readonly destroyed: false;
    readonly card: {
      readonly card: string;
      readonly systemId: string;
      readonly systemName: string;
    };
    readonly recycled: boolean;
  } & VesselActionClientEnvelope;

/** The ship's vessel revision moved before the command committed; nothing changed. */
export type ShipDamageStaleResult = Readonly<{ status: 'stale'; shipId: string; currentRevision: number }> &
  VesselActionClientEnvelope;

export type AssignShipDamageReply = AssignShipDamageResult | ShipDamageStaleResult;
export type RepairAllShipDamageReply = (Readonly<{ repaired: true }> & VesselActionClientEnvelope) | ShipDamageStaleResult;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A GM damage command for one ship. Its reply carries the request id as the
 * vessel envelope's idempotency key rather than as `requestId`, so the parser
 * binds the reply to this request and ship.
 */
function damageAction<Reply>(
  callable: 'addShipDamage' | 'repairAllShipDamage',
  shipId: string,
  accept: (reply: Record<string, unknown>) => boolean,
): ActionSpec<Reply> {
  const { session, me, gmInstance } = useSessionStore.getState();
  if (!session || me?.role !== 'gm' || !gmInstance) {
    throw new Error('A connected GM instance is required to assign damage.');
  }
  return {
    callable,
    payload: { shipId, instanceId: gmInstance.id, expectedRevision: session.vesselActionRevisions?.[shipId] ?? 0 },
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: (data, request) => isRecord(data) && data.idempotencyKey === request.requestId &&
      data.vesselId === shipId && (data.status === 'stale' || accept(data)) ? data as Reply : undefined,
  };
}

/** Draw and apply one damage card to a ship. */
export const assignShipDamageAction = (shipId: string): ActionSpec<AssignShipDamageReply> =>
  damageAction('addShipDamage', shipId, (reply) => reply.destroyed === true ||
    (reply.destroyed === false && isRecord(reply.card) && typeof reply.recycled === 'boolean'));

/** Repair every damaged system on a ship. */
export const repairAllShipDamageAction = (shipId: string): ActionSpec<RepairAllShipDamageReply> =>
  damageAction('repairAllShipDamage', shipId, (reply) => reply.repaired === true);
