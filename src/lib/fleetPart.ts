import type { GameSession } from '@/types/game';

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
