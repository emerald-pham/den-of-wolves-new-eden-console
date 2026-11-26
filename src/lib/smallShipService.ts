import { useSessionStore } from '@/store/useSessionStore';
import { callableCommandTransport, ClientGuardError, type CommandTransport } from './commandClient';
import { requireFreshSessionAuthority } from './sessionMutationAuthority';
import type { SmallShipId } from '@/types/game';

/**
 * Small-ship docking and maintenance. Each command keeps its caller's request
 * id across retries, so it is sent on the command module's transport port
 * rather than through `send`; a panel passes its client's transport.
 */

export interface SmallShipMaintenanceChoices {
  readonly foodLevel?: number;
  readonly waterLevel?: number;
  readonly consoles?: readonly string[];
  readonly productionConsoleId?: 'water-reclimator' | 'hydroponics' | 'fuel-processor';
  readonly productionOreAmount?: number;
}

function commandId(): string {
  return window.crypto.randomUUID();
}

function requireSession(): { sessionId: string; instanceId?: string } {
  const { session, gmInstance } = useSessionStore.getState();
  if (!session) throw new ClientGuardError('Reconnect before operating a small ship.');
  requireFreshSessionAuthority();
  return { sessionId: session.id, ...(gmInstance ? { instanceId: gmInstance.id } : {}) };
}

export async function setSmallShipDocking(
  smallShipId: SmallShipId,
  hostShipId: string | null,
  docked: boolean,
  expectedRevision: number,
  requestId = commandId(),
  transport: CommandTransport = callableCommandTransport,
): Promise<unknown> {
  const { session, me, gmInstance } = useSessionStore.getState();
  if (!session || me?.role !== 'gm' || !gmInstance) {
    throw new ClientGuardError('An active GM instance is required to dock a small ship.');
  }
  requireFreshSessionAuthority();
  return transport.call('setSmallShipDocking', {
    sessionId: session.id, smallShipId, hostShipId, docked,
    expectedRevision, requestId, instanceId: gmInstance.id,
  });
}

export async function runSmallShipMaintenance(
  smallShipId: SmallShipId,
  action: string,
  expectedRevision: number,
  choices: SmallShipMaintenanceChoices = {},
  requestId = commandId(),
  transport: CommandTransport = callableCommandTransport,
): Promise<unknown> {
  const { sessionId, instanceId } = requireSession();
  return transport.call('runSmallShipMaintenance', {
    sessionId, smallShipId, action, expectedRevision, requestId, ...choices,
    ...(instanceId ? { instanceId } : {}),
  });
}

/** Run the admitted Voyage 33-0 maintenance lane; docking remains P251. */
export async function runVoyage33Maintenance(
  action: string,
  expectedRevision: number,
  expectedDockingRevision: number,
  choices: SmallShipMaintenanceChoices = {},
  requestId = commandId(),
  expectedCycle = useSessionStore.getState().session?.currentTurn,
  reconcileOnly?: true,
  transport: CommandTransport = callableCommandTransport,
): Promise<unknown> {
  const { sessionId, instanceId } = requireSession();
  return transport.call('runVoyage33Maintenance', {
    sessionId, shipId: 'voyage-33-0' as const, action, expectedRevision, expectedDockingRevision, expectedCycle, requestId, ...choices,
    ...(reconcileOnly ? { reconcileOnly } : {}),
    ...(instanceId ? { instanceId } : {}),
  });
}
