import type { ActionSpec } from './commandClient';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface ShuttleDepartureReply {
  readonly status: 'requested' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly shuttleId: string;
  readonly destinationShipId: string;
}

/** One holder departure request, sent through the command module. */
export function requestShuttleDepartureAction(
  shuttleId: string,
  destinationShipId: string,
  expectedControlRevision: number,
  expectedCycle: number,
): ActionSpec<ShuttleDepartureReply> {
  return {
    callable: 'requestShuttleDeparture',
    payload: { shuttleId, destinationShipId, expectedControlRevision, expectedCycle },
    retryIdentity: JSON.stringify([shuttleId, destinationShipId, expectedControlRevision, expectedCycle]),
    parseReply: (data, request) => {
      if (typeof data !== 'object' || data === null) return undefined;
      const reply = data as ShuttleDepartureReply;
      return (reply.status === 'requested' || reply.status === 'replayed') &&
        reply.sessionId === request.sessionId && reply.requestId === request.requestId &&
        reply.shuttleId === shuttleId && reply.destinationShipId === destinationShipId ? reply : undefined;
    },
  };
}

/** The public transit state a begin or retarget reply carries. */
export interface ShuttleTransitReply {
  readonly status: 'in-transit' | 'replayed';
  readonly sessionId: string;
  /** The departure request this transit began from. */
  readonly requestId: string;
  readonly transitRequestId: string;
  readonly shuttleId: string;
  readonly destinationShipId?: string;
}

function transitReply(data: unknown, sessionId: string, shuttleId: string): ShuttleTransitReply | undefined {
  return isRecord(data) && (data.status === 'in-transit' || data.status === 'replayed') &&
    data.sessionId === sessionId && data.shuttleId === shuttleId &&
    typeof data.requestId === 'string' && typeof data.transitRequestId === 'string'
    ? data as unknown as ShuttleTransitReply : undefined;
}

/**
 * Begin transit from the exact observed departure. The reply echoes the
 * departure id as `requestId` and this request's id as `transitRequestId`.
 */
export function beginShuttleTransitAction(
  shuttleId: string,
  expectedDepartureRequestId: string,
  expectedControlRevision: number,
  expectedCycle: number,
): ActionSpec<ShuttleTransitReply> {
  return {
    callable: 'beginShuttleTransit',
    payload: { shuttleId, expectedDepartureRequestId, expectedControlRevision, expectedCycle },
    replyEchoesRequest: false,
    parseReply: (data, request) => {
      const reply = transitReply(data, request.sessionId, shuttleId);
      return reply?.transitRequestId === request.requestId && reply.requestId === expectedDepartureRequestId
        ? reply : undefined;
    },
  };
}

/**
 * Move the active leg to a new destination. The reply keeps the trip's own
 * transit id and the departure id, so it is bound to the trip and destination.
 * The retry identity also binds the transit's current revision, so an uncertain
 * retarget is never reused after the transit has moved on.
 */
export function retargetShuttleTransitAction(
  shuttleId: string,
  transitRequestId: string,
  destinationShipId: string,
  expectedControlRevision: number,
  expectedCycle: number,
  transitRevision: number,
): ActionSpec<ShuttleTransitReply> {
  const payload = { shuttleId, transitRequestId, destinationShipId, expectedControlRevision, expectedCycle };
  return {
    callable: 'retargetShuttleTransit',
    payload,
    retryIdentity: JSON.stringify([payload, transitRevision]),
    replyEchoesRequest: false,
    parseReply: (data, request) => {
      const reply = transitReply(data, request.sessionId, shuttleId);
      return reply?.transitRequestId === transitRequestId && reply.destinationShipId === destinationShipId
        ? reply : undefined;
    },
  };
}

/** Where the shuttle docked when its trip ended. */
export type ShuttleArrival = Readonly<{ hostShipId: string; arrivedAt: string }>;

/**
 * Complete a reached trip. The callable takes no request id: the trip's
 * transit id and custody revision identify it, so the reply is bound to them.
 */
export function completeShuttleArrivalAction(
  shuttleId: string,
  transitRequestId: string,
  expectedControlRevision: number,
): ActionSpec<ShuttleArrival> {
  return {
    callable: 'completeShuttleArrival',
    payload: { shuttleId, transitRequestId, expectedControlRevision },
    sendsRequestId: false,
    parseReply: (data, request) => isRecord(data) && (data.status === 'arrived' || data.status === 'replayed') &&
      data.sessionId === request.sessionId && data.shuttleId === shuttleId &&
      data.transitRequestId === transitRequestId &&
      typeof data.hostShipId === 'string' && typeof data.arrivedAt === 'string'
      ? { hostShipId: data.hostShipId, arrivedAt: data.arrivedAt } : undefined,
  };
}
