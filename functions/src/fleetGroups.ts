/**
 * Server-owned fleet-group identity. The initial game is deliberately one
 * stable group; later partitioning can add group IDs without changing the
 * membership invariants enforced here.
 */
export const INITIAL_FLEET_GROUP_ID = 'fleet-1';
export const SCOUT_TAXI_COMMUNICATION_PATH = 'scout-taxi-authority' as const;

export interface FleetGroupRecord {
  readonly id: string;
  readonly vesselIds: readonly string[];
  readonly memberUids: readonly string[];
  /** Server-only physical berth by player; never included in a member projection. */
  readonly memberShipIds?: Readonly<Record<string, string>>;
  /** Historical group IDs whose already-authorized communications remain in this lineage. */
  readonly mergedGroupIds?: readonly string[];
  /**
   * Mission starts the fleet this part split from had made when it split (#620, D7R-N1): its
   * ships played those sites, so the part keeps that history, but not the parent's later starts.
   * Server-only away-mission authority, never a communication audience.
   */
  readonly inheritedMissionStartIds?: readonly string[];
}

export const INHERITED_START_ID = /^arrival-fleet-[1-9][0-9]*-[ABC]-[0-9]{4}(-cycle-[0-9]+)?$/;

/**
 * Resolve the only legal audience for ordinary player communication. A
 * cross-group request fails closed; later scout-taxi work must use its distinct
 * server-authorized path instead of weakening this rule.
 */
export function ordinaryFleetCommunicationGroup(
  senderGroupId: string,
  recipientGroupId: string,
): string {
  if (!senderGroupId || !recipientGroupId) {
    throw new Error('Ordinary communication requires server-owned fleet-group identity.');
  }
  if (senderGroupId !== recipientGroupId) {
    throw new Error('Ordinary communication cannot cross fleet groups.');
  }
  return senderGroupId;
}

function uniqueStrings(value: readonly string[], label: string): readonly string[] {
  if (value.length === 0 || value.some((entry) => typeof entry !== 'string' || entry.length === 0) ||
      new Set(value).size !== value.length) {
    throw new Error(`Fleet group ${label} must contain unique non-empty identifiers.`);
  }
  return [...value];
}

export function initialFleetGroup(
  vesselIds: readonly string[],
  memberUids: readonly string[],
): FleetGroupRecord {
  return {
    id: INITIAL_FLEET_GROUP_ID,
    vesselIds: uniqueStrings(vesselIds, 'vessels'),
    memberUids: memberUids.length === 0 ? [] : uniqueStrings(memberUids, 'members'),
  };
}

/** Parse a group document without widening malformed state into a default. */
/** Current passenger berth; never infer it from the player's historical role. */
export function fleetGroupMemberShipId(
  groups: readonly FleetGroupRecord[],
  uid: string,
  groupId: string,
): string | undefined {
  const group = groups.find(candidate => candidate.id === groupId && candidate.memberUids.includes(uid));
  const shipId = group?.memberShipIds?.[uid];
  return shipId && group?.vesselIds.includes(shipId) ? shipId : undefined;
}

export function fleetGroupRecord(value: unknown): FleetGroupRecord | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !Array.isArray(raw.vesselIds) || !Array.isArray(raw.memberUids) ||
      raw.vesselIds.some((entry) => typeof entry !== 'string') ||
      raw.memberUids.some((entry) => typeof entry !== 'string') ||
      (raw.memberShipIds !== undefined && (typeof raw.memberShipIds !== 'object' || raw.memberShipIds === null || Array.isArray(raw.memberShipIds))) ||
      (raw.mergedGroupIds !== undefined && (!Array.isArray(raw.mergedGroupIds) ||
        raw.mergedGroupIds.some((entry) => typeof entry !== 'string' || !/^fleet-[1-9][0-9]*$/.test(entry)))) ||
      (raw.inheritedMissionStartIds !== undefined && (!Array.isArray(raw.inheritedMissionStartIds) ||
        raw.inheritedMissionStartIds.some((entry) => typeof entry !== 'string' || !INHERITED_START_ID.test(entry))))) return undefined;
  try {
    const mergedGroupIds = raw.mergedGroupIds === undefined || (Array.isArray(raw.mergedGroupIds) && raw.mergedGroupIds.length === 0)
      ? undefined : uniqueStrings(raw.mergedGroupIds as string[], 'lineage');
    const inheritedMissionStartIds = Array.isArray(raw.inheritedMissionStartIds) && raw.inheritedMissionStartIds.length > 0
      ? uniqueStrings(raw.inheritedMissionStartIds as string[], 'inherited mission history') : undefined;
    const rawMemberShipIds = raw.memberShipIds as Record<string, unknown> | undefined;
    const memberShipIds = rawMemberShipIds === undefined ? undefined : Object.fromEntries(
      Object.entries(rawMemberShipIds).map(([uid, shipId]) => {
        if (!uid || uid.length > 128 || uid.includes('/') || !(raw.memberUids as unknown[]).includes(uid) ||
            typeof shipId !== 'string' || !(raw.vesselIds as unknown[]).includes(shipId)) {
          throw new Error('Fleet group member ship authority is malformed.');
        }
        return [uid, shipId];
      }),
    ) as Record<string, string>;
    if (mergedGroupIds?.includes(raw.id)) return undefined;
    return {
      id: raw.id,
      vesselIds: uniqueStrings(raw.vesselIds as string[], 'vessels'),
      memberUids: raw.memberUids.length === 0
        ? []
        : uniqueStrings(raw.memberUids as string[], 'members'),
      ...(memberShipIds && Object.keys(memberShipIds).length ? { memberShipIds } : {}),
      ...(mergedGroupIds?.length ? { mergedGroupIds } : {}),
      ...(inheritedMissionStartIds?.length ? { inheritedMissionStartIds } : {}),
    };
  } catch {
    return undefined;
  }
}

export function sameStringTuple(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

export function addFleetGroupMember(group: FleetGroupRecord, uid: string): FleetGroupRecord {
  if (group.memberUids.includes(uid)) return group;
  return { ...group, memberUids: [...group.memberUids, uid] };
}

export function withFleetGroupVessels(
  group: FleetGroupRecord,
  vesselIds: readonly string[],
): FleetGroupRecord {
  return { ...group, vesselIds: uniqueStrings(vesselIds, 'vessels') };
}

export function assertFleetGroupMatches(
  group: FleetGroupRecord,
  vesselIds: readonly string[],
  memberUids: readonly string[],
): void {
  if (group.id !== INITIAL_FLEET_GROUP_ID ||
      !sameStringTuple(group.vesselIds, vesselIds) ||
      !sameStringTuple(group.memberUids, memberUids)) {
    throw new Error('Fleet group membership is not the canonical session tuple.');
  }
}
