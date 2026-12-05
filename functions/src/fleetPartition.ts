import { fleetGroupRecord, INHERITED_START_ID, type FleetGroupRecord } from './fleetGroups';
import { isStarSystemCoordinate } from './navigation';
import { rebaseSplitPursuit, splitPursuitGroup, isValidPursuitAuthority, type NavigationState, type ShipLeftPlay } from './navigationProjection';
import { planFleetGroupRejoins } from './fleetGroupOperations';
export interface PartitionMember {
  readonly uid: string; readonly groupId: string; readonly shipId: string | null;
  /** #645 F3: the ship the member's role serves, when it differs from where they are berthed (a taxi passenger). */
  readonly roleShipId?: string | null;
}

/** A facilitator confirms physical partitions after movement; no client chooses its audience. */
export function planFleetPartition(navigation: NavigationState, groups: readonly FleetGroupRecord[],
  members: readonly PartitionMember[], activeVesselIds: readonly string[], leftPlay: ShipLeftPlay = () => false,
  startedMissionIds: ReadonlySet<string> = new Set()) {
  const vesselIds = groups.flatMap(group => group.vesselIds);
  const memberIds = groups.flatMap(group => group.memberUids);
  if (!groups.length || groups.some(group => !fleetGroupRecord(group) || !/^fleet-[1-9][0-9]*$/.test(group.id)) ||
      new Set(groups.map(group => group.id)).size !== groups.length ||
      new Set(vesselIds).size !== vesselIds.length || vesselIds.length !== activeVesselIds.length ||
      activeVesselIds.some(id => !vesselIds.includes(id)) ||
      new Set(memberIds).size !== memberIds.length || new Set(members.map(member => member.uid)).size !== members.length ||
      memberIds.length !== members.length || members.some(member => !groups.some(group =>
        group.id === member.groupId && group.memberUids.includes(member.uid)))) {
    throw new Error('Fleet partition membership authority is incomplete or mismatched.');
  }
  if (!isValidPursuitAuthority(navigation.pursuitGroups) ||
      groups.some(group => navigation.pursuitGroups[group.id] === undefined) ||
      Object.keys(navigation.pursuitGroups).some(id => !groups.some(group => group.id === id))) {
    throw new Error('Fleet pursuit authority is incomplete or mismatched.');
  }
  let nextNavigation = navigation;
  const nextGroups: FleetGroupRecord[] = [];
  const memberGroups = new Map<string, string>();
  // Absorbed paths remain readable history. Never let a new audience write to
  // an identity still retained by a previous audience.
  const occupied = new Set(groups.flatMap(group => [group.id, ...(group.mergedGroupIds ?? [])]));
  let nextId = 1;
  const allocate = () => {
    while (occupied.has(`fleet-${nextId}`)) nextId += 1;
    const id = `fleet-${nextId++}`; occupied.add(id); return id;
  };
  for (const group of groups) {
    const byCoordinate = new Map<string, string[]>();
    for (const vesselId of group.vesselIds) {
      const coordinate = navigation.shipGalacticCoordinates[vesselId];
      if (typeof coordinate !== 'string' || !isStarSystemCoordinate(coordinate)) throw new Error('Fleet partition ship coordinates are malformed.');
      byCoordinate.set(coordinate, [...(byCoordinate.get(coordinate) ?? []), vesselId]);
    }
    // #620 (D7R-N1, coordinator ruling): a lineage gets what an unsplit fleet would, so a part
    // split off keeps the sites its fleet had played (its own, its absorbed parts' and what it had
    // inherited), fixed at the split: the parent's later starts are not the new part's history.
    const parentLineage = new Set([group.id, ...(group.mergedGroupIds ?? [])]);
    const parentHistory = [...new Set([...(group.inheritedMissionStartIds ?? []),
      // Only canonical start ids, as the group parser accepts: one stray id must not fail every group read.
      ...[...startedMissionIds].filter(startId => INHERITED_START_ID.test(startId) &&
        parentLineage.has(/^arrival-(fleet-[1-9][0-9]*)-/.exec(startId)?.[1] ?? ''))])]
      .sort();
    const partitions = [...byCoordinate.values()].map((ids, index) => {
      const id = index === 0 ? group.id : allocate();
      const inherited = [...(group.mergedGroupIds ?? [])].filter(alias => alias !== id);
      const history = index === 0 ? [...(group.inheritedMissionStartIds ?? [])] : parentHistory;
      return { id, vesselIds: ids, memberUids: [] as string[], memberShipIds: {} as Record<string, string>,
        ...(inherited.length ? { mergedGroupIds: [...new Set(inherited)] } : {}),
        ...(history.length ? { inheritedMissionStartIds: history } : {}) };
    });
    for (const member of members.filter(member => member.groupId === group.id)) {
      const partition = member.shipId === null ? partitions[0] : partitions.find(part => part.vesselIds.includes(member.shipId!));
      if (!partition) throw new Error('Fleet partition member ship is outside its current group.');
      partition.memberUids.push(member.uid);
      if (member.shipId) partition.memberShipIds[member.uid] = member.shipId;
      memberGroups.set(member.uid, partition.id);
    }
    for (const partition of partitions.slice(1)) {
      nextNavigation = splitPursuitGroup(nextNavigation, group.id, [group.id, partition.id]);
    }
    // Each part scores its own distance from 0000 (#629).
    if (partitions.length > 1) nextNavigation = rebaseSplitPursuit(nextNavigation, group, partitions, leftPlay);
    nextGroups.push(...partitions);
  }
  const roleShipIds = Object.fromEntries(members.flatMap(member => member.roleShipId ? [[member.uid, member.roleShipId]] : []));
  const reconciled = planFleetGroupRejoins(nextNavigation, nextGroups, leftPlay, roleShipIds);
  const finalMemberGroups = Object.create(null) as Record<string, string>;
  for (const group of reconciled.groups) for (const uid of group.memberUids) finalMemberGroups[uid] = group.id;
  return { navigation: reconciled.navigation, groups: reconciled.groups,
    memberGroups: finalMemberGroups, rejoins: reconciled.rejoins };
}

/** Returning members retain their authority; a new browser cannot choose another partition. */
export function reconcilePartitionMember(groups: readonly FleetGroupRecord[], uid: string, storedGroupId: unknown) {
  const membership = groups.filter(group => group.memberUids.includes(uid));
  const existing = membership[0];
  if (membership.length > 1 || (existing && storedGroupId !== existing.id) ||
      (membership.length === 0 && storedGroupId !== undefined && storedGroupId !== null)) {
    throw new Error('Fleet partition membership does not match the returning browser.');
  }
  if (existing) return { group: existing, groups };
  const initial = groups.find(group => group.id === 'fleet-1');
  if (!initial) throw new Error('Initial fleet partition membership is unavailable.');
  const group = { ...initial, memberUids: [...initial.memberUids, uid] };
  return { group, groups: groups.map(current => current.id === group.id ? group : current) };
}

/**
 * The groups whose ships still in play sit in more than one system (#646). The
 * cycle may not leave the jump phase until a facilitator confirms the partition;
 * a ship that has left play (destroyed, or holding a closure) never holds it.
 */
export function fleetGroupsAwaitingPartition(navigation: Pick<NavigationState, 'shipGalacticCoordinates'>,
  groups: readonly FleetGroupRecord[], leftPlay: (shipId: string) => boolean): string[] {
  return groups.filter(group => new Set(group.vesselIds.filter(shipId => !leftPlay(shipId))
    .map(shipId => navigation.shipGalacticCoordinates[shipId])).size > 1).map(group => group.id);
}

/**
 * Move a member whose role now stands on another ship into the group holding that
 * ship (#646). Returns undefined when they already share it, or no group holds it.
 */
export function planMemberPlacement(groups: readonly FleetGroupRecord[], uid: string, shipId: string) {
  const from = groups.find(group => group.memberUids.includes(uid));
  const to = groups.find(group => group.vesselIds.includes(shipId));
  if (!from || !to || from.id === to.id) return undefined;
  const fromShipIds = Object.fromEntries(Object.entries(from.memberShipIds ?? {}).filter(([member]) => member !== uid));
  return {
    from: { ...from, memberUids: from.memberUids.filter(member => member !== uid), memberShipIds: fromShipIds },
    to: { ...to, memberUids: [...to.memberUids, uid], memberShipIds: { ...(to.memberShipIds ?? {}), [uid]: shipId } },
  };
}
