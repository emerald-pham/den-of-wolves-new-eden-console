import type { GameSession, Player } from '@/types/game';

/**
 * The ships of the reader's own part while the fleet is split (#649), or
 * undefined while the reader sees the whole fleet: a fleet that never split,
 * a part that holds every ship again after a rejoin, or a facilitator. The
 * rules give a member only the records of these ships, so member listeners
 * ask for exactly them. The broadcast audience of #644 names the part for every
 * member, the Press included; the member scope names it otherwise.
 */
export function readerFleetPartShipIds(
  session: Pick<GameSession, 'activeVesselIds' | 'fleetPartitionRevision' | 'broadcastAudience' | 'memberSessionScope'>
    | null | undefined,
): readonly string[] | undefined {
  if (!session || session.fleetPartitionRevision === undefined) return undefined;
  if (session.broadcastAudience) return session.broadcastAudience.vesselIds;
  const active = session.activeVesselIds ?? [];
  const scoped = new Set(session.memberSessionScope?.vesselIds ?? []);
  const part = active.filter(shipId => scoped.has(shipId));
  return part.length > 0 && part.length < active.length ? part : undefined;
}

/**
 * #654: a member held for placement during a split fleet. Like the server's
 * `isUnplacedSplitJoiner`, they are a player with no role, replacement role,
 * seat or console; the member projection confirms the fleet is split now by
 * naming no part for their broadcasts. The partition revision outlives a
 * rejoin, so it alone would keep the member held after the parts rejoin.
 */
export function awaitsFleetPlacement(
  session: Pick<GameSession, 'fleetPartitionRevision' | 'broadcastAudience'> | null | undefined,
  player: Pick<Player, 'role' | 'assignedRoleId' | 'replacementRoleId' | 'seatId' | 'activeConsoleRoleId'>
    | null | undefined,
): boolean {
  return !!session && !!player && session.fleetPartitionRevision !== undefined &&
    session.broadcastAudience?.vesselIds.length === 0 &&
    player.role === 'player' && typeof player.assignedRoleId !== 'string' && player.replacementRoleId == null &&
    typeof player.seatId !== 'string' && typeof player.activeConsoleRoleId !== 'string';
}
