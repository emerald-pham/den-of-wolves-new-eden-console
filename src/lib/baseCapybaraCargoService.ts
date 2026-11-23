import type { ActionSpec, CommandRequest } from './commandClient';
import { BASE_CAPYBARA_CARGO_TYPES } from './baseCapybaraCargoLedger';

export interface BaseCapybaraCargoTransferCommand {
  readonly expectedCycle: number;
  readonly expectedRevision: number;
  readonly expectedDockingRevision: number;
  readonly expectedHostShipId: string;
  readonly resourceId: (typeof BASE_CAPYBARA_CARGO_TYPES)[number];
  readonly direction: 'load' | 'unload';
  readonly amount: number;
}

export interface BaseCapybaraCargoTransferResult {
  readonly status: 'committed' | 'replayed';
  readonly hostShipId: string;
  readonly resourceId: (typeof BASE_CAPYBARA_CARGO_TYPES)[number];
  readonly direction: 'load' | 'unload';
  readonly amount: number;
  readonly cycle: number;
  readonly cargoRevision: number;
}

export interface BaseCapybaraCargoTransferStaleResult {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly expectedCycle: number;
  readonly currentCycle: number;
  readonly expectedHostShipId: string;
  readonly currentHostShipId: string;
  readonly expectedDockingRevision: number;
  readonly currentDockingRevision: number;
  readonly resourceId: (typeof BASE_CAPYBARA_CARGO_TYPES)[number];
  readonly direction: 'load' | 'unload';
  readonly amount: number;
  readonly expectedRevision: number;
  readonly currentCargoRevision: number;
}

export type BaseCapybaraCargoTransferServiceResult =
  | BaseCapybaraCargoTransferResult
  | BaseCapybaraCargoTransferStaleResult;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStaleTransferReply(
  value: unknown,
  { sessionId, requestId }: CommandRequest,
  command: BaseCapybaraCargoTransferCommand,
): value is BaseCapybaraCargoTransferStaleResult {
  const keys = [
    'status', 'sessionId', 'requestId', 'expectedCycle', 'currentCycle',
    'expectedHostShipId', 'currentHostShipId', 'expectedDockingRevision',
    'currentDockingRevision', 'resourceId', 'direction', 'amount',
    'expectedRevision', 'currentCargoRevision',
  ].sort().join(',');
  return isRecord(value) && Object.keys(value).sort().join(',') === keys &&
    value.status === 'stale' && value.sessionId === sessionId &&
    value.requestId === requestId &&
    value.expectedCycle === command.expectedCycle && value.currentCycle === command.expectedCycle &&
    value.expectedHostShipId === command.expectedHostShipId &&
    value.currentHostShipId === command.expectedHostShipId &&
    value.expectedDockingRevision === command.expectedDockingRevision &&
    value.currentDockingRevision === command.expectedDockingRevision &&
    value.resourceId === command.resourceId && value.direction === command.direction &&
    value.amount === command.amount && value.expectedRevision === command.expectedRevision &&
    Number.isSafeInteger(value.currentCargoRevision) &&
    (value.currentCargoRevision as number) > command.expectedRevision;
}

/** Client guard: the transfer the panel may send. The server re-validates every field. */
export function isValidBaseCapybaraCargoTransfer(command: BaseCapybaraCargoTransferCommand): boolean {
  return Number.isSafeInteger(command.expectedCycle) && command.expectedCycle >= 1 &&
    Number.isSafeInteger(command.expectedRevision) && command.expectedRevision >= 0 &&
    command.expectedRevision < Number.MAX_SAFE_INTEGER &&
    Number.isSafeInteger(command.expectedDockingRevision) && command.expectedDockingRevision >= 1 &&
    /^[\w-]{1,128}$/.test(command.expectedHostShipId) &&
    BASE_CAPYBARA_CARGO_TYPES.includes(command.resourceId) &&
    (command.direction === 'load' || command.direction === 'unload') &&
    Number.isSafeInteger(command.amount) && command.amount >= 1;
}

function parseTransferReply(
  value: unknown,
  request: CommandRequest,
  command: BaseCapybaraCargoTransferCommand,
): BaseCapybaraCargoTransferServiceResult | undefined {
  if (isStaleTransferReply(value, request, command)) return value;
  if (!isRecord(value) ||
      (value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== request.sessionId || value.requestId !== request.requestId ||
      value.hostShipId !== command.expectedHostShipId || value.resourceId !== command.resourceId ||
      value.direction !== command.direction || value.amount !== command.amount ||
      value.cycle !== command.expectedCycle || !Number.isSafeInteger(value.cargoRevision) ||
      value.cargoRevision !== command.expectedRevision + 1) {
    return undefined;
  }
  return {
    status: value.status,
    hostShipId: value.hostShipId as string,
    resourceId: value.resourceId as BaseCapybaraCargoTransferResult['resourceId'],
    direction: value.direction as 'load' | 'unload',
    amount: value.amount as number,
    cycle: value.cycle as number,
    cargoRevision: value.cargoRevision as number,
  };
}

/** One revision-bound Capybara cargo transfer with its docked host, sent through the command module. */
export function baseCapybaraCargoTransferAction(
  command: BaseCapybaraCargoTransferCommand,
): ActionSpec<BaseCapybaraCargoTransferServiceResult> {
  const payload = {
    expectedCycle: command.expectedCycle,
    expectedRevision: command.expectedRevision,
    expectedDockingRevision: command.expectedDockingRevision,
    expectedHostShipId: command.expectedHostShipId,
    resourceId: command.resourceId,
    direction: command.direction,
    amount: command.amount,
  };
  return {
    callable: 'transferBaseCapybaraCargo',
    payload,
    retryIdentity: JSON.stringify(payload),
    offline: 'fail-fast',
    parseReply: (data, request) => parseTransferReply(data, request, command),
  };
}
