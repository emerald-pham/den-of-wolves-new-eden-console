import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, ClientGuardError, type CommandTransport } from './commandClient';
import { normalizeCommandError } from './commandErrors';
import { requireFreshSessionAuthority } from './sessionMutationAuthority';

/** #620: the server's reply to a facilitator's escape record repair. */
export interface EscapeRecordRepairReply {
  readonly status: 'committed';
  readonly targetUid: string;
  readonly outcome: 'restored' | 'cleared';
  readonly shipId?: string;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Ask the server to repair a crew member's escape record that no longer reads.
 * Only the current facilitator connection may ask; the server checks it again
 * before it reads the record, and refuses a record that already reads.
 */
export async function repairCrewEscapeRecord(
  transport: CommandTransport, targetUid: string,
): Promise<EscapeRecordRepairReply> {
  const { session, me, gmInstance } = useSessionStore.getState();
  if (!session || me?.role !== 'gm' || !gmInstance || gmInstance.uid !== me.uid || gmInstance.sessionId !== session.id) {
    throw new ClientGuardError('Claim the facilitator console before repairing an escape record.');
  }
  requireFreshSessionAuthority('Reconnect before repairing an escape record.');
  const requestId = crypto.randomUUID();
  let reply: unknown;
  try {
    reply = await transport.call('repairCrewEscapeRecord',
      { sessionId: session.id, instanceId: gmInstance.id, requestId, targetUid });
  } catch (error) {
    throw new CommandFailure(normalizeCommandError(error));
  }
  if (!record(reply) || reply.status !== 'committed' || reply.requestId !== requestId || reply.targetUid !== targetUid ||
      (reply.outcome !== 'restored' && reply.outcome !== 'cleared') ||
      (reply.outcome === 'restored' && (!record(reply.escapeState) || typeof reply.escapeState.shipId !== 'string'))) {
    throw new ClientGuardError('The escape record repair could not be confirmed. Refresh the roster before trying again.');
  }
  return {
    status: 'committed', targetUid, outcome: reply.outcome,
    ...(reply.outcome === 'restored' ? { shipId: (reply.escapeState as Record<string, unknown>).shipId as string } : {}),
  };
}
