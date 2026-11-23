import type { HummingbirdHarvest } from '@/types/game';
import type { ActionSpec } from './commandClient';
import {
  captureHummingbirdHarvestAuthority,
  isCurrentHummingbirdHarvestAuthority,
  type HummingbirdHarvestAuthority,
} from './hummingbirdHarvestAuthority';

const QUELLON_EXPLORER = 'quellon-explorer';

export interface HummingbirdHarvestCommandReply {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly harvest: HummingbirdHarvest;
  readonly actorUid: string;
  readonly actorRoleId: string;
  readonly vesselId: 'hummingbird';
  readonly hostShipId: string;
  readonly turn: number;
  readonly phase: 'active';
  readonly revision: number;
  readonly idempotencyKey: string;
  readonly auditId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCounter(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
}

function parseHarvest(value: unknown, authority: HummingbirdHarvestAuthority): HummingbirdHarvest | undefined {
  if (!isRecord(value) || value.sessionId !== authority.sessionId || value.ownerUid !== authority.uid ||
      value.turn !== authority.turn || value.hostShipId !== authority.hostShipId ||
      !isCounter(value.revision, 1) || !isIdentifier(value.requestId) ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
      !Array.isArray(value.rolls) || value.rolls.length !== 2 ||
      !value.rolls.every((die) => isCounter(die, 1) && die <= 6)) {
    return undefined;
  }
  const rolls = value.rolls as [number, number];
  if (value.status === 'pending') {
    return {
      sessionId: authority.sessionId,
      ownerUid: authority.uid,
      turn: authority.turn,
      hostShipId: authority.hostShipId as HummingbirdHarvest['hostShipId'],
      revision: value.revision,
      status: 'pending',
      rolls,
      requestId: value.requestId,
      createdAt: value.createdAt,
    };
  }
  if (value.status !== 'resolved' || (value.foodDieIndex !== 0 && value.foodDieIndex !== 1) ||
      value.food !== rolls[value.foodDieIndex] || value.water !== rolls[value.foodDieIndex === 0 ? 1 : 0] ||
      typeof value.resolvedAt !== 'string' || !Number.isFinite(Date.parse(value.resolvedAt))) {
    return undefined;
  }
  return {
    sessionId: authority.sessionId,
    ownerUid: authority.uid,
    turn: authority.turn,
    hostShipId: authority.hostShipId as HummingbirdHarvest['hostShipId'],
    revision: value.revision,
    status: 'resolved',
    rolls,
    foodDieIndex: value.foodDieIndex,
    food: value.food,
    water: value.water,
    requestId: value.requestId,
    createdAt: value.createdAt,
    resolvedAt: value.resolvedAt,
  };
}

function parseReply(
  value: unknown,
  authority: HummingbirdHarvestAuthority,
  requestId: string,
  expectedRevision: number,
): HummingbirdHarvestCommandReply | undefined {
  if (!isRecord(value) ||
      (value.status !== 'committed' && value.status !== 'replayed' && value.status !== 'stale') ||
      value.sessionId !== authority.sessionId || value.requestId !== requestId ||
      value.actorUid !== authority.uid || value.actorRoleId !== QUELLON_EXPLORER ||
      value.vesselId !== 'hummingbird' || value.hostShipId !== authority.hostShipId ||
      value.turn !== authority.turn || value.phase !== 'active' ||
      !isCounter(value.revision, 1) || !isIdentifier(value.idempotencyKey) ||
      value.idempotencyKey !== requestId || value.auditId !== `hummingbird-harvest-${requestId}` ||
      value.revision < expectedRevision ||
      (value.status === 'stale' && value.revision <= expectedRevision)) {
    return undefined;
  }
  const harvest = parseHarvest(value.harvest, authority);
  if (!harvest || harvest.revision !== value.revision) return undefined;
  return {
    status: value.status,
    sessionId: authority.sessionId,
    requestId,
    harvest,
    actorUid: authority.uid,
    actorRoleId: QUELLON_EXPLORER,
    vesselId: 'hummingbird',
    hostShipId: authority.hostShipId,
    turn: authority.turn,
    phase: 'active',
    revision: value.revision,
    idempotencyKey: requestId,
    auditId: `hummingbird-harvest-${requestId}`,
  };
}

function harvestAction(
  authority: HummingbirdHarvestAuthority,
  callable: 'rollHummingbirdHarvest' | 'allocateHummingbirdHarvest',
  payload: Readonly<{ expectedRevision: number; foodDieIndex?: 0 | 1 }>,
): ActionSpec<HummingbirdHarvestCommandReply> {
  if (!isCounter(payload.expectedRevision)) {
    throw new Error('The current Hummingbird harvest request could not be verified.');
  }
  return {
    callable,
    payload,
    retryIdentity: JSON.stringify(payload),
    offline: 'fail-fast',
    // Public cargo may arrive before this private receipt. Recheck its original
    // lease and action scope; the consumer keeps private revisions monotonic.
    parseReply: (data, request) => request.sessionId === authority.sessionId &&
      isCurrentHummingbirdHarvestAuthority(authority)
      ? parseReply(data, authority, request.requestId, payload.expectedRevision)
      : undefined,
  };
}

/** Roll Hummingbird's private 2d6 harvest for the current Explorer, sent through the command module. */
export function rollHummingbirdHarvestAction(
  expectedRevision: number,
  authority: HummingbirdHarvestAuthority = captureHummingbirdHarvestAuthority(),
): ActionSpec<HummingbirdHarvestCommandReply> {
  return harvestAction(authority, 'rollHummingbirdHarvest', { expectedRevision });
}

/** Allocate the pending roll's food die, sent through the command module. */
export function allocateHummingbirdHarvestAction(
  expectedRevision: number,
  foodDieIndex: 0 | 1,
  authority: HummingbirdHarvestAuthority = captureHummingbirdHarvestAuthority(),
): ActionSpec<HummingbirdHarvestCommandReply> {
  if (foodDieIndex !== 0 && foodDieIndex !== 1) {
    throw new Error('Choose which Hummingbird die becomes food.');
  }
  return harvestAction(authority, 'allocateHummingbirdHarvest', { expectedRevision, foodDieIndex });
}
