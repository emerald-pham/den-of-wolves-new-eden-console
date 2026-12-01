import type { ActionSpec, ReadSpec } from './commandClient';

/** The caller's own ship Reactor and the liberated Station charge, or nothing at all. */
export type AncientStationReactorView =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{
    status: 'liberated' | 'active';
    revision: number;
    chargeCapacity: number;
    requiredCapacity: number;
    shipId: string;
    shipAtStation: boolean;
    shipCommitted: boolean;
    shipCapacity: number;
  }>;

export type AncientStationReactorResult = Readonly<{
  status: 'committed' | 'replayed';
  shipId: string;
  capacity: number;
  chargeCapacity: number;
  requiredCapacity: number;
  revision: number;
  activated: boolean;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Read the Station view the server shows this account; anything malformed reads as unavailable. */
export function ancientStationReactorViewRead(): ReadSpec<AncientStationReactorView> {
  return {
    callable: 'getAncientStationReactorView',
    parseReply: (data, request) => {
      if (!isRecord(data) || data.type !== 'ancient-station-reactor-view' || data.sessionId !== request.sessionId) {
        return undefined;
      }
      if (data.status === 'unavailable') return { status: 'unavailable' };
      if ((data.status !== 'liberated' && data.status !== 'active') || !count(data.revision) ||
          !count(data.chargeCapacity) || !count(data.requiredCapacity) || typeof data.shipId !== 'string' ||
          typeof data.shipAtStation !== 'boolean' || typeof data.shipCommitted !== 'boolean' ||
          !count(data.shipCapacity)) return { status: 'unavailable' };
      return {
        status: data.status, revision: data.revision, chargeCapacity: data.chargeCapacity,
        requiredCapacity: data.requiredCapacity, shipId: data.shipId, shipAtStation: data.shipAtStation,
        shipCommitted: data.shipCommitted, shipCapacity: data.shipCapacity,
      };
    },
  };
}

/**
 * Cannibalise this crew's ship Reactor into the liberated Station. The server
 * derives the capacity; an unknown outcome keeps the request id, so the retry
 * is the same command, in this tab across a reload too, and the server replays
 * its committed result.
 */
export function contributeAncientStationReactorAction(
  shipId: string,
  expectedRevision: number,
): ActionSpec<AncientStationReactorResult> {
  return {
    callable: 'contributeAncientStationReactor',
    payload: { shipId, expectedRevision },
    retryIdentity: JSON.stringify(['ancient-station-reactor', shipId]),
    // A lost acknowledgement must never become a second cannibalisation, even
    // across a reload: the same account resends this exact request id.
    survivesReload: true,
    parseReply: (data, request) => {
      if (!isRecord(data) || data.type !== 'ancient-station-reactor-result' || data.sessionId !== request.sessionId ||
          data.requestId !== request.requestId || data.shipId !== shipId ||
          (data.status !== 'committed' && data.status !== 'replayed') || !count(data.capacity) ||
          !count(data.chargeCapacity) || !count(data.requiredCapacity) || !count(data.revision) ||
          typeof data.activated !== 'boolean') return undefined;
      return {
        status: data.status, shipId, capacity: data.capacity, chargeCapacity: data.chargeCapacity,
        requiredCapacity: data.requiredCapacity, revision: data.revision, activated: data.activated,
      };
    },
  };
}
