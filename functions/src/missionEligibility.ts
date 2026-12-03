import type { FleetGroupRecord } from './fleetGroups';
import {
  missionCardForCode,
  type CanonicalMissionCardCode,
} from './missionCards';
import { organiserSitesForChart, type ChartId } from './starChartLookup';
import type { SystemHistory } from './systemHistory';
import { isCanonicalRequestId } from './requestGuards';
import { isFleetShipId } from './shipConfetti';

export interface MissionOpportunityEligibility {
  readonly type: 'mission-opportunity';
  readonly status: 'available';
  readonly id: string;
  readonly groupId: string;
  readonly chart: ChartId;
  readonly coordinate: string;
  readonly siteCode: CanonicalMissionCardCode;
  readonly sourceShipId: string;
  readonly sourceTransitionId: string;
  readonly sourceCycle: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMissionTransitionId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const prefix = value.startsWith('navigation-')
    ? 'navigation-'
    : value.startsWith('jump-')
      ? 'jump-'
      : undefined;
  return prefix !== undefined && isCanonicalRequestId(value.slice(prefix.length));
}

function isCycleRepeatableMission(siteCode: CanonicalMissionCardCode): boolean {
  return missionCardForCode(siteCode)?.siteRules.repeatability === 'everyTurn';
}

/**
 * Validate the durable record that suppresses a later arrival. Historical
 * source metadata may differ from the current movement, but the record must
 * bind to the exact computed session, group, chart, coordinate, and mission.
 */
export function parseStoredMissionOpportunity(
  value: unknown,
  sessionId: string,
  expected: MissionOpportunityEligibility,
  sourceCyclePolicy: 'expected' | 'any' = isCycleRepeatableMission(expected.siteCode)
    ? 'expected'
    : 'any',
): MissionOpportunityEligibility {
  if (!isRecord(value) ||
    value.type !== 'mission-opportunity' ||
    value.status !== 'available' ||
    value.sessionId !== sessionId ||
    value.id !== expected.id ||
    value.groupId !== expected.groupId ||
    value.chart !== expected.chart ||
    value.coordinate !== expected.coordinate ||
    value.siteCode !== expected.siteCode ||
    typeof value.sourceShipId !== 'string' ||
    !isFleetShipId(value.sourceShipId) || value.sourceShipId === 'snn-press-shuttle' ||
    !isMissionTransitionId(value.sourceTransitionId) ||
    !Number.isSafeInteger(value.sourceCycle) || (value.sourceCycle as number) < 0 ||
    (sourceCyclePolicy === 'expected' && value.sourceCycle !== expected.sourceCycle)) {
    throw new Error('Stored mission opportunity is malformed or belongs to another arrival.');
  }
  return {
    type: expected.type,
    status: expected.status,
    id: expected.id,
    groupId: expected.groupId,
    chart: expected.chart,
    coordinate: expected.coordinate,
    siteCode: expected.siteCode,
    sourceShipId: value.sourceShipId as string,
    sourceTransitionId: value.sourceTransitionId as string,
    sourceCycle: value.sourceCycle as number,
  };
}

type FirstArrivalMissionOpportunityInput = Readonly<{
  chart: ChartId;
  group: FleetGroupRecord;
  coordinates: Readonly<Record<string, string>>;
  systemHistory: SystemHistory | undefined;
  movedShipId: string;
  destination: string;
  sourceTransitionId: string;
  cycle: number;
}>;

export function missionOpportunityDocumentPath(sessionId: string, opportunityId: string): string {
  return `sessions/${sessionId}/missionOpportunities/${opportunityId}`;
}

/**
 * What a fleet partition does to one unstarted arrival: it moves to its source
 * vessel's new group, or it is retired because that group already holds the
 * same printed mission opportunity.
 */
export type PendingMissionPartition =
  | { readonly fromId: string; readonly opportunity: MissionOpportunityEligibility }
  | { readonly fromId: string; readonly retiredInto: string };

/**
 * Unstarted arrivals follow their source vessel when its physical fleet
 * separates or rejoins. A group holds one opportunity per printed mission
 * system (per cycle for J and K), so an arrival whose new group already holds
 * that identity, started or not, is retired and the group's record is kept.
 * When several moving arrivals reach one free identity, the earliest source
 * cycle, then the lowest id, moves and the rest retire.
 *
 * A merged fleet gets exactly what an unsplit fleet would, whichever group
 * number survives and wherever the parts rejoined (#620, coordinator ruling on
 * R8-S3 and risk review 7: the rules give one away mission per new destination
 * and do not cover parts rejoining). So a mission that a part in the group's
 * lineage started holds the site (for J and K, from the arrival's cycle on, as
 * `lineageMissionStartIds` reads it): any unstarted arrival the group holds or
 * takes there retires into that start, wherever its ships now are. An
 * arrival whose own group was absorbed joins the group that absorbed it, even
 * away from the site, as it would have stayed with an unsplit fleet.
 */
export function partitionPendingMissionOpportunities(
  sessionId: string,
  chart: ChartId,
  currentCycle: number,
  records: readonly { readonly id: string; readonly value: unknown }[],
  startedIds: ReadonlySet<string>,
  groups: readonly FleetGroupRecord[],
  coordinates: Readonly<Record<string, string>>,
): readonly PendingMissionPartition[] {
  const moving: { fromId: string; opportunity: MissionOpportunityEligibility }[] = [];
  const playedByLineage: { fromId: string; retiredInto: string }[] = [];
  /** A started mission of an absorbed part of this group that holds the arrival's site. */
  const lineageStart = (group: FleetGroupRecord, opportunity: MissionOpportunityEligibility) =>
    lineageMissionStartIds(opportunity, group, currentCycle)
      .find(startedId => startedIds.has(startedId));
  for (const { id, value } of records) {
    // A committed start owns its original identity, roster and private audience.
    if (startedIds.has(id)) continue;
    if (!isRecord(value) || value.chart !== chart || typeof value.groupId !== 'string' ||
        !/^fleet-[1-9][0-9]*$/.test(value.groupId) || typeof value.coordinate !== 'string' ||
        typeof value.sourceShipId !== 'string' || typeof value.sourceTransitionId !== 'string' ||
        !Number.isSafeInteger(value.sourceCycle) || (value.sourceCycle as number) > currentCycle) {
      throw new Error('Pending mission arrival authority is malformed.');
    }
    const siteCode = organiserSitesForChart(chart)[value.coordinate]?.code;
    const mission = siteCode ? missionCardForCode(siteCode) : undefined;
    if (!mission) throw new Error('Pending mission arrival is not a printed mission system.');
    const baseId = `arrival-${value.groupId}-${chart}-${value.coordinate}`;
    const suffix = mission.siteRules.repeatability === 'everyTurn' && id === `${baseId}-cycle-${value.sourceCycle}`
      ? `-cycle-${value.sourceCycle}` : '';
    const opportunity = parseStoredMissionOpportunity(value, sessionId, {
      type: 'mission-opportunity', status: 'available', id: `${baseId}${suffix}`,
      groupId: value.groupId, chart, coordinate: value.coordinate, siteCode: mission.code,
      sourceShipId: value.sourceShipId, sourceTransitionId: value.sourceTransitionId,
      sourceCycle: value.sourceCycle as number,
    });
    if (opportunity.id !== id) throw new Error('Pending mission document identity is mismatched.');
    const atSite = coordinates[opportunity.sourceShipId] === opportunity.coordinate;
    const sourceGroups = groups.filter(group => group.vesselIds.includes(opportunity.sourceShipId));
    if (atSite && sourceGroups.length !== 1) throw new Error('Pending mission source vessel has no unique fleet group.');
    const ownGroup = groups.find(group => group.id === opportunity.groupId);
    const sourceGroup = sourceGroups.length === 1 ? sourceGroups[0] : undefined;
    // An arrival follows its source vessel while that vessel is at the site; once
    // its own group was absorbed, it stays with the group that absorbed it.
    const target = atSite ? sourceGroup
      : ownGroup ?? (sourceGroup?.mergedGroupIds?.includes(opportunity.groupId) ? sourceGroup : undefined);
    if (!target) continue;
    const groupId = target.id;
    const played = lineageStart(target, opportunity);
    if (played) {
      playedByLineage.push({ fromId: id, retiredInto: played });
      continue;
    }
    if (groupId === opportunity.groupId) continue;
    const nextId = `arrival-${groupId}-${chart}-${opportunity.coordinate}${suffix}`;
    moving.push({ fromId: id, opportunity: { ...opportunity, id: nextId, groupId } });
  }
  // A moving or retiring arrival vacates its identity; every other record and every start keeps its own.
  const vacatedIds = new Set([...moving, ...playedByLineage].map(({ fromId }) => fromId));
  const heldIds = new Set([...records.map(({ id }) => id).filter(id => !vacatedIds.has(id)), ...startedIds]);
  const ordered = [...moving].sort((left, right) =>
    left.opportunity.sourceCycle - right.opportunity.sourceCycle ||
    (left.fromId < right.fromId ? -1 : left.fromId > right.fromId ? 1 : 0));
  const migrations = ordered.map((migration): PendingMissionPartition => {
    const nextId = migration.opportunity.id;
    if (heldIds.has(nextId)) return { fromId: migration.fromId, retiredInto: nextId };
    heldIds.add(nextId);
    return migration;
  });
  return [...migrations, ...[...playedByLineage].sort((left, right) =>
    left.fromId < right.fromId ? -1 : left.fromId > right.fromId ? 1 : 0)];
}

/**
 * Why a partition retired an arrival: the part it joined already holds an
 * unstarted arrival for that site, or a mission there already started in the
 * group's lineage (#620).
 */
export type MissionRetirementReason = 'group-holds-arrival' | 'site-mission-started';

export interface MissionRetirement {
  readonly fromId: string;
  readonly retiredInto: string;
  readonly reason: MissionRetirementReason;
  /** The retired arrival as it was stored before the partition. */
  readonly retired: MissionOpportunityEligibility;
  /** The part the retired arrival's source ship is in after the partition. */
  readonly groupId: string;
  /** The unstarted arrival the site keeps, as it stands after the partition; absent when its mission started. */
  readonly kept?: MissionOpportunityEligibility;
}

function storedOpportunity(value: unknown): MissionOpportunityEligibility {
  const record = value as MissionOpportunityEligibility;
  return {
    type: 'mission-opportunity', status: 'available', id: record.id, groupId: record.groupId,
    chart: record.chart, coordinate: record.coordinate, siteCode: record.siteCode,
    sourceShipId: record.sourceShipId, sourceTransitionId: record.sourceTransitionId,
    sourceCycle: record.sourceCycle,
  };
}

/**
 * Explain each retirement of a partition plan from the records the planner
 * validated: why it retired, what it was, and which unstarted arrival (if
 * any) the site keeps. The confirmation names these to the facilitator,
 * records them, and carries or clears a Boa pick on the retired arrival.
 */
export function missionRetirements(
  records: readonly { readonly id: string; readonly value: unknown }[],
  startedIds: ReadonlySet<string>,
  migrations: readonly PendingMissionPartition[],
  groups: readonly FleetGroupRecord[],
): readonly MissionRetirement[] {
  const vacatedIds = new Set(migrations.map(({ fromId }) => fromId));
  return migrations.flatMap((migration): MissionRetirement[] => {
    if (!('retiredInto' in migration)) return [];
    const source = records.find(({ id }) => id === migration.fromId);
    if (!source) throw new Error('A retired mission arrival has no stored record.');
    const retired = storedOpportunity(source.value);
    const started = startedIds.has(migration.retiredInto);
    const moved = migrations.find((entry): entry is Extract<PendingMissionPartition, { opportunity: unknown }> =>
      'opportunity' in entry && entry.opportunity.id === migration.retiredInto);
    const stayed = records.find(({ id }) => id === migration.retiredInto && !vacatedIds.has(id));
    const kept = started ? undefined : moved?.opportunity ?? (stayed ? storedOpportunity(stayed.value) : undefined);
    if (!started && !kept) throw new Error('A retired mission arrival has no kept arrival for its site.');
    return [{
      fromId: migration.fromId,
      retiredInto: migration.retiredInto,
      reason: started ? 'site-mission-started' : 'group-holds-arrival',
      retired,
      groupId: groups.find(group => group.vesselIds.includes(retired.sourceShipId))?.id ?? retired.groupId,
      ...(kept ? { kept } : {}),
    }];
  });
}

/**
 * Resolve an unsuffixed identity written before a printed repeatable mission
 * gained cycle-scoped identity. Its validated source cycle decides whether it
 * suppresses the current cycle or represents an older opportunity.
 */
export function legacyCycleRepeatableMissionOpportunity(
  opportunity: MissionOpportunityEligibility,
): MissionOpportunityEligibility | undefined {
  if (!isCycleRepeatableMission(opportunity.siteCode)) return undefined;
  return {
    ...opportunity,
    id: `arrival-${opportunity.groupId}-${opportunity.chart}-${opportunity.coordinate}`,
  };
}

/**
 * Create the durable opportunity exposed by the first vessel in one canonical
 * fleet group to reach a printed A-M mission system. Existing group position
 * suppresses every duplicate arrival. Persisted discovery suppresses ordinary
 * systems, while printed repeatable systems J and K get one cycle-scoped
 * opportunity after the group leaves and returns. Another group retains its
 * own eligibility.
 */
export function firstArrivalMissionOpportunity(
  input: FirstArrivalMissionOpportunityInput,
): MissionOpportunityEligibility | undefined {
  if (!/^fleet-[1-9][0-9]*$/.test(input.group.id)) {
    throw new Error('Mission arrival requires a canonical fleet group.');
  }
  if (!input.group.vesselIds.includes(input.movedShipId)) {
    throw new Error('The moving ship is not part of the arriving fleet group.');
  }
  if (!Number.isSafeInteger(input.cycle) || input.cycle < 0) {
    throw new Error('Mission arrival requires a valid cycle.');
  }
  if (input.sourceTransitionId.length === 0) {
    throw new Error('Mission arrival requires a source transition.');
  }

  const siteCode = organiserSitesForChart(input.chart)[input.destination]?.code;
  const mission = siteCode ? missionCardForCode(siteCode) : undefined;
  if (!mission) return undefined;
  const cycleRepeatable = mission.siteRules.repeatability === 'everyTurn';

  const groupAlreadyPresent = input.group.vesselIds.some((shipId) =>
    input.coordinates[shipId] === input.destination);
  if (groupAlreadyPresent) return undefined;

  const previouslyDiscovered = input.group.vesselIds.some((shipId) =>
    input.systemHistory?.[shipId]?.[input.destination]?.discovery !== undefined);
  if (previouslyDiscovered && !cycleRepeatable) return undefined;

  const id = cycleRepeatable
    ? `arrival-${input.group.id}-${input.chart}-${input.destination}-cycle-${input.cycle}`
    : `arrival-${input.group.id}-${input.chart}-${input.destination}`;
  return {
    type: 'mission-opportunity',
    status: 'available',
    id,
    groupId: input.group.id,
    chart: input.chart,
    coordinate: input.destination,
    siteCode: mission.code,
    sourceShipId: input.movedShipId,
    sourceTransitionId: input.sourceTransitionId,
    sourceCycle: input.cycle,
  };
}

/**
 * The ids of later cycle-scoped arrivals that would supersede this printed
 * repeatable opportunity (its group left and returned). A deal refuses a
 * superseded opportunity, so a pre-deal choice must refuse it too. Empty for
 * ordinary systems and for an opportunity from the current cycle.
 */
export function laterCycleMissionOpportunityIds(
  opportunity: Pick<MissionOpportunityEligibility, 'groupId' | 'chart' | 'coordinate' | 'siteCode' | 'sourceCycle'>,
  currentCycle: number,
): readonly string[] {
  if (!isCycleRepeatableMission(opportunity.siteCode) || opportunity.sourceCycle >= currentCycle) return [];
  return Array.from({ length: currentCycle - opportunity.sourceCycle }, (_, index) =>
    `arrival-${opportunity.groupId}-${opportunity.chart}-${opportunity.coordinate}-cycle-${opportunity.sourceCycle + index + 1}`);
}

/**
 * The mission starts of the other parts in a fleet group's lineage that would
 * hold this opportunity's site for the group (#620, coordinator ruling on risk
 * review 7): a merged fleet gets exactly what an unsplit fleet would. At an
 * ordinary system any lineage start holds it, as the fleet's own start would.
 * J and K allow one attempt per site per cycle across the lineage: a lineage
 * start from the opportunity's source cycle through the current cycle holds
 * it (a later one supersedes it, as the fleet's own later arrival would); an
 * earlier one does not. The writer, the partition, the deal and the Boa
 * pre-deal choice all read this list, so they agree.
 */
export function lineageMissionStartIds(
  opportunity: Pick<MissionOpportunityEligibility, 'groupId' | 'chart' | 'coordinate' | 'siteCode' | 'sourceCycle'>,
  group: Pick<FleetGroupRecord, 'mergedGroupIds' | 'inheritedMissionStartIds'>,
  currentCycle: number,
): readonly string[] {
  // A group never lists itself, so this adds nothing for its own arrivals; an absorbed part's own
  // later start holds the site for its older arrival there too (D7R-N2).
  const parts = group.mergedGroupIds ?? [];
  const repeatable = isCycleRepeatableMission(opportunity.siteCode);
  const cycles = Array.from({ length: Math.max(0, currentCycle - opportunity.sourceCycle + 1) },
    (_, index) => opportunity.sourceCycle + index);
  const site = repeatable
    ? new RegExp(`^arrival-fleet-[1-9][0-9]*-${opportunity.chart}-${opportunity.coordinate}-cycle-([0-9]+)$`)
    : new RegExp(`^arrival-fleet-[1-9][0-9]*-${opportunity.chart}-${opportunity.coordinate}$`);
  // #620 (D7R-N1): starts the fleet had made before this part split off hold the site the same way.
  const inherited = (group.inheritedMissionStartIds ?? []).filter((startId) => {
    const match = site.exec(startId);
    return match !== null && (!repeatable || cycles.includes(Number(match[1])));
  });
  const lineage = repeatable
    ? parts.flatMap(groupId => cycles.map(cycle =>
      `arrival-${groupId}-${opportunity.chart}-${opportunity.coordinate}-cycle-${cycle}`))
    : parts.map(groupId => `arrival-${groupId}-${opportunity.chart}-${opportunity.coordinate}`);
  return [...new Set([...lineage, ...inherited])];
}

/** The documents a dealable opportunity must lack: its start receipt and its lifecycle instance. */
export function missionStartDocumentPaths(sessionId: string, opportunityId: string): readonly [string, string] {
  return [
    `sessions/${sessionId}/missionStartSnapshots/${opportunityId}`,
    `sessions/${sessionId}/serverState/awayMissions/instances/mission-${opportunityId}`,
  ];
}
