import type { ActionSpec } from './commandClient';
import { useSessionStore } from '@/store/useSessionStore';

export interface MaintenanceChoices {
  readonly foodLevel?: number;
  readonly waterLevel?: number;
  readonly consoles?: readonly string[];
  readonly refuels?: Readonly<Record<string, string>>;
  readonly productionConsoleId?: 'hydroponics' | 'water-reclamation' | 'mining-drone-control' |
    'advanced-hydroponics' | 'advanced-hydroponics-ii' | 'water-production' | 'water-production-ii' |
    'fuel-refinery' | 'fuel-refinery-ii' | 'scrap-refinery';
  readonly productionMode?: 'run' | 'skip';
  readonly productionScrap?: boolean;
  readonly productionOreAmount?: number;
}

function maintenanceChoicesFingerprint(choices: MaintenanceChoices): string {
  return JSON.stringify({
    foodLevel: choices.foodLevel ?? null,
    waterLevel: choices.waterLevel ?? null,
    consoles: [...(choices.consoles ?? [])],
    refuels: Object.entries(choices.refuels ?? {}).sort(([left], [right]) => left.localeCompare(right)),
    productionConsoleId: choices.productionConsoleId ?? null,
    productionMode: choices.productionMode ?? null,
    productionScrap: choices.productionScrap ?? null,
    productionOreAmount: choices.productionOreAmount ?? null,
  });
}

/** A maintenance reply bound to this session, request, ship and step; a stale reply is a settled outcome. */
export interface MaintenanceReply {
  readonly status: 'committed' | 'replayed' | 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly shipId: string;
  readonly action?: string;
}

function boundReply(data: unknown, request: Readonly<{ sessionId: string; requestId: string }>, shipId: string,
  action?: string): MaintenanceReply | undefined {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const reply = data as MaintenanceReply;
  return (reply.status === 'committed' || reply.status === 'replayed' || reply.status === 'stale') &&
    reply.sessionId === request.sessionId && reply.requestId === request.requestId && reply.shipId === shipId &&
    (action === undefined || reply.action === action) ? reply : undefined;
}

/**
 * One maintenance step for a ship, sent through the command module. Only the
 * live session snapshot advances the UI, including when another console submits
 * a step or the reply arrives before the snapshot.
 */
export function maintenanceAction(
  shipId: string,
  action: string,
  expectedRevision: number,
  choices: MaintenanceChoices = {},
  consoleRoleId?: string,
): ActionSpec<MaintenanceReply> {
  const instanceId = useSessionStore.getState().gmInstance?.id;
  return {
    callable: 'runMaintenance',
    payload: {
      shipId, action, expectedRevision, ...choices,
      ...(consoleRoleId ? { consoleRoleId } : {}),
      ...(instanceId ? { instanceId } : {}),
    },
    retryIdentity: JSON.stringify([instanceId ?? null, shipId, action, expectedRevision,
      maintenanceChoicesFingerprint(choices), consoleRoleId ?? null]),
    offline: 'fail-fast',
    parseReply: (data, request) => boundReply(data, request, shipId, action),
  };
}

/** The GM's rollback of the latest maintenance step, sent through the command module. */
export function maintenanceRollbackAction(shipId: string, expectedRevision: number): ActionSpec<MaintenanceReply> {
  const { me, gmInstance } = useSessionStore.getState();
  if (me?.role !== 'gm' || !gmInstance) {
    throw new Error('A connected GM instance is required to roll back maintenance.');
  }
  return {
    callable: 'rollbackMaintenance',
    payload: { shipId, expectedRevision, instanceId: gmInstance.id },
    retryIdentity: JSON.stringify([gmInstance.id, shipId, expectedRevision]),
    offline: 'fail-fast',
    parseReply: (data, request) => boundReply(data, request, shipId),
  };
}
