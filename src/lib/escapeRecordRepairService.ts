import { useSessionStore } from '@/store/useSessionStore';
import { replacementRoleFor } from '@/data/replacementRoles';
import type { Player, ShipDamage } from '@/types/game';
import { shipForRole } from '../../functions/src/crewAccess';
import {
  escapeRecordOutsideReRole, escapeRepairHeldShipIds, planEscapeRecordRepair, type EscapeRecordRepairPlan,
} from '../../functions/src/escapeState';
import { CommandFailure, ClientGuardError, type CommandTransport } from './commandClient';
import { normalizeCommandError } from './commandErrors';
import { requireFreshSessionAuthority } from './sessionMutationAuthority';

/** #620: the server's reply to a facilitator's escape record repair. */
export interface EscapeRecordRepairReply {
  readonly status: 'committed';
  readonly targetUid: string;
  readonly outcome: 'restored' | 'cleared';
  readonly shipId?: string;
  /** Review 8 N2: the unreadable record the repair replaced, bounded by the server. */
  readonly replaced: string;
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
      typeof reply.replaced !== 'string' || reply.replaced.length > 300 ||
      (reply.outcome === 'restored' && (!record(reply.escapeState) || typeof reply.escapeState.shipId !== 'string'))) {
    throw new ClientGuardError('The escape record repair could not be confirmed. Refresh the roster before trying again.');
  }
  return {
    status: 'committed', targetUid, outcome: reply.outcome, replaced: reply.replaced,
    ...(reply.outcome === 'restored' ? { shipId: (reply.escapeState as Record<string, unknown>).shipId as string } : {}),
  };
}

/**
 * Review 8 N2 (#620): what the server's repair will do, for the confirming press.
 * It runs the server's own rule on the roster's copy of the crew member's record.
 */
/**
 * Why the facilitator's repair applies to this crew member's record, using the
 * server's rules: it cannot be read, or (re-review N11) it reads but names a
 * ship a re-roled crew member does not hold. Otherwise the server refuses.
 */
export function escapeRecordRepairReason(
  player: Pick<Player, 'replacementStatus' | 'replacementRoleId' | 'escapeState' | 'escapeStateMalformed'>,
): 'unreadable' | 'not-theirs' | undefined {
  if (player.escapeStateMalformed) return 'unreadable';
  const replacementRoleId = player.replacementRoleId;
  return player.escapeState && escapeRecordOutsideReRole({
    replacementStatus: player.replacementStatus,
    replacementRoleId,
    replacementShipId: typeof replacementRoleId === 'string' ? replacementRoleFor(replacementRoleId)?.vesselId : undefined,
  }, player.escapeState) ? 'not-theirs' : undefined;
}

export function previewEscapeRecordRepair(
  player: Pick<Player, 'replacementStatus' | 'replacementRoleId' | 'assignedRoleId' | 'activeConsoleRoleId' |
    'escapeStateMalformedShipId' | 'escapeState'>,
  shipDamage: ShipDamage | undefined,
): EscapeRecordRepairPlan {
  const replacementRoleId = player.replacementRoleId;
  const lostShipIds = escapeRepairHeldShipIds({
    replacementStatus: player.replacementStatus,
    replacementRoleId,
    replacementShipId: typeof replacementRoleId === 'string' ? replacementRoleFor(replacementRoleId)?.vesselId : undefined,
    roleShipIds: [shipForRole(player.assignedRoleId), shipForRole(player.activeConsoleRoleId)],
  }).filter((shipId) => shipDamage?.[shipId]?.destroyed === true);
  return planEscapeRecordRepair(
    player.escapeStateMalformedShipId ? { shipId: player.escapeStateMalformedShipId }
      : player.escapeState ? { shipId: player.escapeState.shipId } : undefined,
    lostShipIds, 'preview');
}
