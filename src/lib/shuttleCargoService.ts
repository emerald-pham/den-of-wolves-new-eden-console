import type { ResourceId } from '@/data/resources';
import type { ActionSpec, CommandRequest } from './commandClient';

export interface ShuttleCargoStaleResult {
  readonly status: 'stale';
  readonly hostShipId: string;
  readonly currentControlRevision: number;
}

export type ShuttleCargoTransferResult =
  | Readonly<{ status: 'committed' | 'replayed' }>
  | ShuttleCargoStaleResult;

/** The holder, dock and custody revision a cargo choice was made under. */
export interface ShuttleCargoTransferAuthorityBinding {
  readonly sessionId: string;
  readonly uid: string;
  readonly role: string;
  readonly assignedRoleId: string | null | undefined;
  readonly activeConsoleRoleId: string | null | undefined;
  readonly replacementRoleId: string | null | undefined;
  readonly replacementStatus: 'awaiting-re-role' | null | undefined;
  readonly seatId: string | null | undefined;
  readonly fleetGroupId: string;
  readonly shuttleId: string;
  readonly ownerRoleId: string;
  readonly ownerUid: string;
  readonly holderUid: string;
  readonly hostShipId: string;
  readonly expectedControlRevision: number;
}

interface CargoTransferChoice {
  readonly shuttleId: string;
  readonly hostShipId: string;
  readonly resourceId: ResourceId;
  readonly direction: 'load' | 'unload';
  readonly amount: number;
  readonly expectedControlRevision: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key));
}

function parseReply(
  value: unknown,
  choice: CargoTransferChoice,
  request: CommandRequest,
): ShuttleCargoTransferResult | undefined {
  if (!record(value)) return undefined;
  const result = value;
  if (result.status === 'stale') {
    const keys = [
      'status', 'sessionId', 'requestId', 'shuttleId', 'hostShipId', 'resourceId',
      'direction', 'amount', 'expectedControlRevision', 'currentControlRevision',
    ];
    if (!exactKeys(result, keys) || result.sessionId !== request.sessionId ||
        result.requestId !== request.requestId || result.shuttleId !== choice.shuttleId ||
        result.hostShipId !== choice.hostShipId || result.resourceId !== choice.resourceId ||
        result.direction !== choice.direction || result.amount !== choice.amount ||
        result.expectedControlRevision !== choice.expectedControlRevision ||
        !Number.isSafeInteger(result.currentControlRevision) ||
        (result.currentControlRevision as number) <= choice.expectedControlRevision) {
      return undefined;
    }
    return {
      status: 'stale',
      hostShipId: result.hostShipId,
      currentControlRevision: result.currentControlRevision as number,
    };
  }

  const committedKeys = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'hostShipId', 'resourceId',
    'direction', 'amount', 'shipAmount', 'shuttleAmount',
  ];
  if (!exactKeys(result, committedKeys) ||
      result.status !== 'committed' && result.status !== 'replayed' ||
      result.sessionId !== request.sessionId || result.requestId !== request.requestId ||
      result.shuttleId !== choice.shuttleId || result.hostShipId !== choice.hostShipId ||
      result.resourceId !== choice.resourceId || result.direction !== choice.direction ||
      result.amount !== choice.amount || !Number.isSafeInteger(result.shipAmount) ||
      (result.shipAmount as number) < 0 || !Number.isSafeInteger(result.shuttleAmount) ||
      (result.shuttleAmount as number) < 0) {
    return undefined;
  }
  return { status: result.status };
}

/**
 * One holder cargo load or unload at the shuttle's current dock, sent through
 * the command module. Sending the same choice under the same authority again
 * while its outcome is unknown reuses the request id, so the server returns
 * that request's receipt instead of moving cargo twice.
 */
export function shuttleCargoTransferAction(
  authority: ShuttleCargoTransferAuthorityBinding,
  resourceId: ResourceId,
  direction: 'load' | 'unload',
  amount: number,
): ActionSpec<ShuttleCargoTransferResult> {
  const choice: CargoTransferChoice = {
    shuttleId: authority.shuttleId,
    hostShipId: authority.hostShipId,
    resourceId,
    direction,
    amount,
    expectedControlRevision: authority.expectedControlRevision,
  };
  return {
    callable: 'transferShuttleCargoCommand',
    payload: {
      shuttleId: choice.shuttleId,
      resourceId,
      direction,
      amount,
      expectedControlRevision: choice.expectedControlRevision,
    },
    retryIdentity: JSON.stringify([
      choice.shuttleId, choice.hostShipId, resourceId, direction, amount, choice.expectedControlRevision,
    ]),
    offline: 'fail-fast',
    parseReply: (data, request) => parseReply(data, choice, request),
  };
}
