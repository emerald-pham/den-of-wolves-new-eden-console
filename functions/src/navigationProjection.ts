import type { DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { shipForRole } from './crewAccess';
import { replacementRoleFor } from './replacementRoles';
import { isResourceShipId } from './resources';
import { isStarSystemCoordinate, type NavigationLogEntry, type NavigationLogs } from './navigation';
import { jumpDistanceBetween } from './starChartGraph';
import { discoverySystemsForCoordinates, pursuitDistanceForCoordinate } from './starChartProjection';
import { organiserSitesForChart, type ChartId } from './starChartLookup';
import {
  systemHistory,
  systemHistoryForShip,
  type SystemHistory,
  type SystemHistoryForShip,
} from './systemHistory';
import {
  parseCandidatePlanCheckpoint,
  type CandidatePlanCheckpoint,
} from './candidatePlanCheckpoint';
import type { CandidateReveal } from './candidateRevealProjection';

export interface NavigationState {
  /** Mission reward knowledge follows its entitled UID, never a later ship occupant. */
  readonly missionExploredCoordinatesByUid?: Readonly<Record<string, readonly string[]>>;
  readonly shipGalacticCoordinates: Readonly<Record<string, string>>;
  readonly shipNavigationLogs: NavigationLogs;
  /** Additional coordinates independently discovered by each active ship. */
  readonly scoutedCoordinatesByShip?: Readonly<Record<string, readonly string[]>>;
  readonly systemHistory?: SystemHistory;
  readonly candidatePlanCheckpoint?: CandidatePlanCheckpoint;
  readonly pursuitGroups: Readonly<Record<string, number>>;
  /** Ephemeral server map from host ship to the active committed craft carried there. */
  readonly missionCommittedCraftIdsByHostShip?: Readonly<Record<string, readonly string[]>>;
}

export interface PursuitFleetGroup {
  readonly id: string;
  readonly vesselIds: readonly string[];
}

export interface PlayerDiscoveryProjection {
  readonly groupId: string;
  /** Server-owned vessel membership for this player's current fleet group. */
  readonly fleetGroupVesselIds: readonly string[];
  readonly shipId?: string;
  readonly currentCoordinate?: string;
  readonly knownCoordinates: readonly string[];
  readonly knownSystems: Readonly<Record<string, string>>;
  readonly pursuitDistance: number;
  readonly pursuitValue?: number;
  /**
   * #655: the printed chart rule that changes this reader's own part's pursuit
   * right now. `holds`: every ship of the part is in the Ion Nebula, where the
   * track does not rise. `no-reduction`: the reader's ship is at the Level 5
   * Planet, whose jump does not reduce it. The reader is in that system, so
   * this spoils nothing.
   */
  readonly pursuitSiteRule?: PursuitSiteRule;
  readonly navigationLogs: readonly NavigationLogEntry[];
  readonly systemHistory?: SystemHistoryForShip;
  readonly candidateReveals?: readonly CandidateReveal[];
  /** Minimal craft IDs whose active away mission belongs to the player's current fleet group. */
  readonly missionCommittedCraftIds?: readonly string[];
  readonly revision: number;
}

const INITIAL_COORDINATE = '0000';

export type PursuitSiteRule = 'holds' | 'no-reduction';

function chartSiteCoordinates(chart: ChartId, code: string): ReadonlySet<string> {
  return new Set(Object.entries(organiserSitesForChart(chart))
    .filter(([, site]) => site.code === code)
    .map(([coordinate]) => coordinate));
}

/** Organiser star chart, code I: the track does not rise while the whole group is in the nebula. */
export function fleetGroupInIonNebula(
  navigation: Pick<NavigationState, 'shipGalacticCoordinates'>,
  vesselIds: readonly string[],
  chart: ChartId,
): boolean {
  const ionNebulaCoordinates = chartSiteCoordinates(chart, 'I');
  return vesselIds.every((shipId) => ionNebulaCoordinates.has(navigation.shipGalacticCoordinates[shipId] ?? ''));
}

function pursuitSiteRuleFor(
  navigation: NavigationState,
  fleetGroupVesselIds: readonly string[],
  chart: ChartId | undefined,
  currentCoordinate: string | undefined,
): { readonly pursuitSiteRule?: PursuitSiteRule } {
  if (chart === undefined || fleetGroupVesselIds.length === 0) return {};
  if (fleetGroupInIonNebula(navigation, fleetGroupVesselIds, chart)) return { pursuitSiteRule: 'holds' };
  return currentCoordinate !== undefined && chartSiteCoordinates(chart, 'G').has(currentCoordinate)
    ? { pursuitSiteRule: 'no-reduction' } : {};
}

export function navigationStateDocumentPath(sessionId: string): string {
  return `sessions/${sessionId}/serverState/navigation`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validLog(value: unknown, shipId: string): value is NavigationLogEntry {
  if (!isRecord(value) || value.shipId !== shipId || typeof value.id !== 'string' ||
      (value.type !== 'self-jump' && value.type !== 'ship-jump-away' && value.type !== 'ship-jump-arrival') ||
      typeof value.origin !== 'string' || typeof value.destination !== 'string' ||
      typeof value.occurredAt !== 'string' || typeof value.stardate !== 'string' ||
      !isStarSystemCoordinate(value.origin) || !isStarSystemCoordinate(value.destination)) return false;
  return true;
}

function logsForShip(value: unknown, shipId: string): readonly NavigationLogEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is NavigationLogEntry => validLog(entry, shipId));
}

function scoutedCoordinatesForShips(
  value: unknown,
  activeVesselIds: readonly string[],
): Readonly<Record<string, readonly string[]>> | undefined {
  if (!isRecord(value)) return undefined;
  const coordinatesByShip = Object.fromEntries(activeVesselIds.flatMap((shipId) => {
    const rawCoordinates = value[shipId];
    if (!Array.isArray(rawCoordinates)) return [];
    const coordinates = [...new Set(rawCoordinates.filter((coordinate): coordinate is string =>
      typeof coordinate === 'string' && isStarSystemCoordinate(coordinate)))];
    return coordinates.length > 0 ? [[shipId, coordinates]] : [];
  }));
  return Object.keys(coordinatesByShip).length > 0 ? coordinatesByShip : undefined;
}

function validPursuitValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10;
}

/** Validate a complete authority map before the tolerant snapshot parser normalizes it. */
export function isValidPursuitAuthority(value: unknown): boolean {
  if (!isRecord(value) || Object.keys(value).length === 0) return false;
  return Object.entries(value).every(([groupId, amount]) =>
    (groupId === 'fleet' || /^fleet-[1-9][0-9]*$/.test(groupId)) && validPursuitValue(amount));
}

/**
 * Parse the protected group map, with a deterministic one-time fallback for
 * legacy session headers. A present canonical key always wins, even when it is
 * malformed, so an old `fleet` alias can never revive or overwrite it.
 */
export function pursuitGroups(
  value: unknown,
  legacyValue?: unknown,
): Readonly<Record<string, number>> {
  const protectedRecord = isRecord(value) ? value : undefined;
  const source = protectedRecord && Object.prototype.hasOwnProperty.call(protectedRecord, 'pursuitGroups')
    ? protectedRecord.pursuitGroups
    : legacyValue;
  if (!isRecord(source)) return {};
  const result: Record<string, number> = {};
  for (const [groupId, amount] of Object.entries(source)) {
    if (/^fleet-[1-9][0-9]*$/.test(groupId) && validPursuitValue(amount)) result[groupId] = amount;
  }
  const canonicalPresent = Object.prototype.hasOwnProperty.call(source, 'fleet-1');
  if (!canonicalPresent && validPursuitValue(source.fleet)) result['fleet-1'] = source.fleet;
  return result;
}

export function navigationState(
  value: unknown,
  activeVesselIds: readonly string[],
  legacyPursuitGroups?: unknown,
): NavigationState {
  const raw = isRecord(value) ? value : {};
  const coordinates = isRecord(raw.shipGalacticCoordinates) ? raw.shipGalacticCoordinates : {};
  const logs = isRecord(raw.shipNavigationLogs) ? raw.shipNavigationLogs : {};
  const shipNavigationLogs = Object.fromEntries(activeVesselIds.map((shipId) => [
    shipId,
    logsForShip(logs[shipId], shipId),
  ])) as NavigationLogs;
  const scoutedCoordinatesByShip = scoutedCoordinatesForShips(
    raw.scoutedCoordinatesByShip,
    activeVesselIds,
  );
  const missionExploredCoordinatesByUid = parseMissionExploredCoordinatesByUid(raw.missionExploredCoordinatesByUid);
  if (!missionExploredCoordinatesByUid) throw new Error('Mission discovery authority is malformed.');
  const normalizedHistory = systemHistory(raw.systemHistory, activeVesselIds, shipNavigationLogs);
  const candidatePlanCheckpoint = parseCandidatePlanCheckpoint(raw.candidatePlanCheckpoint);
  return {
    // Keep a malformed current fix for the movement authority to reject with
    // its integrity guard; player projections sanitize it to the origin below.
    shipGalacticCoordinates: Object.fromEntries(activeVesselIds.map((shipId) => [
      shipId,
      typeof coordinates[shipId] === 'string' ? coordinates[shipId] : INITIAL_COORDINATE,
    ])),
    shipNavigationLogs,
    ...(scoutedCoordinatesByShip ? { scoutedCoordinatesByShip } : {}),
    ...(Object.keys(missionExploredCoordinatesByUid).length ? { missionExploredCoordinatesByUid } : {}),
    ...(normalizedHistory ? { systemHistory: normalizedHistory } : {}),
    ...(candidatePlanCheckpoint ? { candidatePlanCheckpoint } : {}),
    pursuitGroups: pursuitGroups(raw, legacyPursuitGroups),
  };
}

/**
 * Apply the shared cycle clock to every authoritative fleet group. A group in
 * the Ion Nebula keeps its current score, as does a group named in
 * `leftPlayGroupIds` (every ship of it has left play, #604); every other group
 * rises by two, capped at the terminal track value. Missing group authority is
 * rejected instead of silently creating, dropping, or cross-applying pursuit state.
 */
export function advancePursuitForCycle(
  navigation: NavigationState,
  fleetGroups: readonly PursuitFleetGroup[],
  chart: ChartId,
  leftPlayGroupIds: ReadonlySet<string> = new Set(),
): NavigationState {
  const groupsById = new Map(fleetGroups.map((group) => [group.id, group]));
  for (const group of fleetGroups) {
    if (navigation.pursuitGroups[group.id] === undefined) {
      throw new Error(`Fleet group ${group.id} has no pursuit authority.`);
    }
  }
  const pursuitGroups: Record<string, number> = {};
  for (const [groupId, value] of Object.entries(navigation.pursuitGroups)) {
    const group = groupsById.get(groupId);
    if (!group) throw new Error(`Pursuit group ${groupId} has no fleet-group authority.`);
    const inIonNebula = fleetGroupInIonNebula(navigation, group.vesselIds, chart);
    pursuitGroups[groupId] = inIonNebula || leftPlayGroupIds.has(groupId) ? value : Math.min(10, value + 2);
  }
  return { ...navigation, pursuitGroups };
}

/**
 * Fork one authoritative pursuit score when a fleet partition is committed.
 * Both resulting groups begin from the source score; later movement changes
 * only the moving group. Existing unrelated groups remain byte-for-byte
 * equivalent, and malformed or colliding identities fail closed.
 */
export function splitPursuitGroup(
  navigation: NavigationState,
  sourceGroupId: string,
  resultingGroupIds: readonly [string, string],
): NavigationState {
  if (!isValidPursuitAuthority(navigation.pursuitGroups)) {
    throw new Error('Fleet pursuit authority is malformed.');
  }
  const sourceValue = navigation.pursuitGroups[sourceGroupId];
  if (sourceValue === undefined) {
    throw new Error(`Fleet group ${sourceGroupId} has no pursuit authority.`);
  }
  if (
    !Array.isArray(resultingGroupIds) || resultingGroupIds.length !== 2 ||
    typeof resultingGroupIds[0] !== 'string' || typeof resultingGroupIds[1] !== 'string'
  ) {
    throw new Error('A pursuit split requires exactly two canonical fleet-group IDs.');
  }
  const [firstGroupId, secondGroupId] = resultingGroupIds;
  if (
    firstGroupId === secondGroupId ||
    !/^fleet-[1-9][0-9]*$/.test(firstGroupId) ||
    !/^fleet-[1-9][0-9]*$/.test(secondGroupId)
  ) {
    throw new Error('A pursuit split requires two distinct canonical fleet-group IDs.');
  }
  for (const groupId of resultingGroupIds) {
    if (groupId !== sourceGroupId && navigation.pursuitGroups[groupId] !== undefined) {
      throw new Error(`Fleet group ${groupId} already has pursuit authority.`);
    }
  }
  const pursuitGroups = { ...navigation.pursuitGroups };
  delete pursuitGroups[sourceGroupId];
  pursuitGroups[firstGroupId] = sourceValue;
  pursuitGroups[secondGroupId] = sourceValue;
  return { ...navigation, pursuitGroups };
}

/**
 * Recalculate the moving ship's group after a jump (Player's Guide, Pursuit
 * Track): the score is 2 per turn minus the group's shortest-path distance from
 * 0000, so a jump changes it by the distance the group gained or lost. The
 * group's distance is its furthest ship's, read with the moving ship at
 * `origin` and then at `destination`; `navigation` may hold either fix for it.
 * The first ship into a deeper system moves the score once, ships following it
 * change nothing, and falling back toward 0000 raises it (#626). Arriving at the
 * selected chart's Level 5 Planet never reduces it, though a fall back into it
 * still raises it. The bounded score carries
 * prior cycle rises and modifiers; no other group's authority changes.
 */
export function adjustPursuitForMovement(
  navigation: NavigationState,
  fleetGroups: readonly PursuitFleetGroup[],
  shipId: string,
  destination: string,
  chart: ChartId,
  origin: string,
): NavigationState {
  const depthFromStart = (coordinate: string): number => {
    const depth = jumpDistanceBetween('0000', coordinate);
    if (depth === null) throw new Error('A movement pursuit fleet-group position is an unprinted coordinate.');
    return depth;
  };
  if (jumpDistanceBetween('0000', destination) === null) {
    throw new Error('Movement pursuit destination contains an unprinted coordinate.');
  }
  const matches = fleetGroups.filter((group) => group.vesselIds.includes(shipId));
  if (matches.length !== 1) {
    throw new Error(`Ship ${shipId} must belong to exactly one fleet group.`);
  }
  const groupsById = new Map<string, PursuitFleetGroup>();
  for (const group of fleetGroups) {
    if (groupsById.has(group.id)) throw new Error(`Fleet group ${group.id} is duplicated.`);
    groupsById.set(group.id, group);
    if (navigation.pursuitGroups[group.id] === undefined) {
      throw new Error(`Fleet group ${group.id} has no pursuit authority.`);
    }
  }
  for (const groupId of Object.keys(navigation.pursuitGroups)) {
    if (!groupsById.has(groupId)) throw new Error(`Pursuit group ${groupId} has no fleet-group authority.`);
  }
  const group = matches[0]!;
  const current = navigation.pursuitGroups[group.id];
  if (current === undefined) throw new Error(`Fleet group ${group.id} has no pursuit authority.`);
  const groupDistance = (movingShipCoordinate: string): number => Math.max(...group.vesselIds.map((vesselId) =>
    depthFromStart(vesselId === shipId ? movingShipCoordinate : navigation.shipGalacticCoordinates[vesselId] ?? '')));
  const distanceChange = groupDistance(origin) - groupDistance(destination);
  // The Level 5 Planet's jump "does not reduce the Pursuit Track": arriving
  // there withholds a reduction but still applies a rise, so a round trip
  // through it never lowers pursuit (b2fix4 finding 4).
  const change = organiserSitesForChart(chart)[destination]?.code === 'G'
    ? Math.max(0, distanceChange) : distanceChange;
  const pursuitGroups = {
    ...navigation.pursuitGroups,
    [group.id]: Math.max(0, Math.min(10, current + change)),
  };
  return { ...navigation, pursuitGroups };
}

export function knownCoordinates(
  currentCoordinate: string,
  entries: readonly NavigationLogEntry[],
  scoutedCoordinates: readonly string[] = [],
): readonly string[] {
  return [...new Set([
    INITIAL_COORDINATE,
    ...entries.filter((entry) => entry.type === 'self-jump').flatMap((entry) => [entry.origin, entry.destination]),
    ...scoutedCoordinates,
    currentCoordinate,
  ])];
}

/** Record one authoritative scout result without granting the coordinate to another ship. */
export function recordScoutedCoordinateForShip(
  navigation: NavigationState,
  shipId: string,
  coordinate: string,
): NavigationState {
  if (!Object.prototype.hasOwnProperty.call(navigation.shipGalacticCoordinates, shipId)) {
    throw new Error(`Scouted coordinates require an active ship; ${shipId} is not active.`);
  }
  if (!isStarSystemCoordinate(coordinate)) {
    throw new Error('Scouted coordinate must be a printed star system.');
  }
  const current = navigation.scoutedCoordinatesByShip?.[shipId] ?? [];
  if (current.includes(coordinate)) return navigation;
  return {
    ...navigation,
    scoutedCoordinatesByShip: {
      ...navigation.scoutedCoordinatesByShip,
      [shipId]: [...current, coordinate],
    },
  };
}

export function playerShipId(player: Pick<DocumentSnapshot, 'get'>): string | undefined {
  if (player.get('replacementStatus') != null) return undefined;
  const replacement = player.get('replacementRoleId');
  if (replacement !== undefined && replacement !== null) {
    return typeof replacement === 'string' ? replacementRoleFor(replacement)?.vesselId : undefined;
  }
  return shipForRole(player.get('assignedRoleId'));
}

/**
 * #654: the same reading as `isUnplacedSplitJoiner`. While the fleet is split
 * (one pursuit score per part), a player with no role, replacement role, seat
 * or console waits in a holding area and belongs to no part.
 */
function awaitsPlacement(player: Pick<DocumentSnapshot, 'get'>, navigation: NavigationState): boolean {
  return Object.keys(navigation.pursuitGroups).length > 1 && player.get('role') !== 'gm' &&
    typeof player.get('assignedRoleId') !== 'string' && player.get('replacementRoleId') == null &&
    typeof player.get('seatId') !== 'string' && typeof player.get('activeConsoleRoleId') !== 'string';
}

export function playerDiscoveryProjection(
  player: Pick<DocumentSnapshot, 'get'>,
  navigation: NavigationState,
  revision: number,
  fleetGroupVesselIds: readonly string[] = [],
  candidateReveals?: readonly CandidateReveal[],
  actorUid?: string,
  currentGroupShipId?: string,
  chart?: ChartId,
): PlayerDiscoveryProjection {
  const missionKnowledge = navigation.missionExploredCoordinatesByUid;
  const missionCoordinates = actorUid && missionKnowledge && Object.hasOwn(missionKnowledge, actorUid)
    ? missionKnowledge[actorUid] ?? [] : [];
  const groupId = typeof player.get('fleetGroupId') === 'string' ? player.get('fleetGroupId') as string : '';
  if (awaitsPlacement(player, navigation)) {
    // Only their own knowledge; the group id is their holding pointer, which their own record already names.
    return {
      groupId,
      fleetGroupVesselIds: [],
      knownCoordinates: [INITIAL_COORDINATE, ...missionCoordinates],
      knownSystems: discoverySystemsForCoordinates([INITIAL_COORDINATE, ...missionCoordinates]),
      pursuitDistance: 0,
      navigationLogs: [],
      revision,
    };
  }
  const shipId = currentGroupShipId === undefined ? playerShipId(player)
    : isResourceShipId(currentGroupShipId) && fleetGroupVesselIds.includes(currentGroupShipId)
      ? currentGroupShipId : undefined;
  const hostCommitments = navigation.missionCommittedCraftIdsByHostShip;
  const rawCommittedCraftIds = hostCommitments
    ? [...new Set(fleetGroupVesselIds.flatMap(hostShipId => hostCommitments[hostShipId] ?? []))].sort()
    : undefined;
  const committedCraftIds = rawCommittedCraftIds !== undefined && rawCommittedCraftIds.length <= 64 &&
    rawCommittedCraftIds.every(id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,80}$/.test(id))
    ? rawCommittedCraftIds : undefined;
  if (!shipId || !groupId) {
    return {
      groupId,
      fleetGroupVesselIds: [...fleetGroupVesselIds],
      knownCoordinates: [INITIAL_COORDINATE, ...missionCoordinates],
      knownSystems: discoverySystemsForCoordinates([INITIAL_COORDINATE, ...missionCoordinates]),
      pursuitDistance: 0,
      ...(navigation.pursuitGroups[groupId] !== undefined
        ? { pursuitValue: navigation.pursuitGroups[groupId], ...pursuitSiteRuleFor(navigation, fleetGroupVesselIds, chart, undefined) }
        : {}),
      navigationLogs: [],
      ...(candidateReveals !== undefined ? { candidateReveals: [...candidateReveals] } : {}),
      ...(committedCraftIds !== undefined ? { missionCommittedCraftIds: committedCraftIds } : {}),
      revision,
    };
  }
  const currentCoordinate = isStarSystemCoordinate(navigation.shipGalacticCoordinates[shipId] ?? '')
    ? navigation.shipGalacticCoordinates[shipId]!
    : INITIAL_COORDINATE;
  const entries = navigation.shipNavigationLogs[shipId] ?? [];
  const shipKnownCoordinates = knownCoordinates(
    currentCoordinate,
    entries,
    [...(navigation.scoutedCoordinatesByShip?.[shipId] ?? []), ...missionCoordinates],
  );
  const ownHistory = systemHistoryForShip(navigation.systemHistory, shipId);
  return {
    groupId,
    fleetGroupVesselIds: [...fleetGroupVesselIds],
    shipId,
    currentCoordinate,
    knownCoordinates: shipKnownCoordinates,
    knownSystems: discoverySystemsForCoordinates(shipKnownCoordinates),
    pursuitDistance: pursuitDistanceForCoordinate(currentCoordinate),
    ...(navigation.pursuitGroups[groupId] !== undefined
      ? { pursuitValue: navigation.pursuitGroups[groupId],
        ...pursuitSiteRuleFor(navigation, fleetGroupVesselIds, chart, currentCoordinate) }
      : {}),
    navigationLogs: entries,
    ...(ownHistory ? { systemHistory: ownHistory } : {}),
    ...(candidateReveals !== undefined ? { candidateReveals: [...candidateReveals] } : {}),
    ...(committedCraftIds !== undefined ? { missionCommittedCraftIds: committedCraftIds } : {}),
    revision,
  };
}

export function writePlayerDiscoveryProjection(
  tx: { set(reference: DocumentReference, fields: ReturnType<typeof playerDiscoveryProjection>): unknown },
  ref: DocumentReference,
  player: Pick<DocumentSnapshot, 'get'>,
  navigation: NavigationState,
  revision: number,
  fleetGroupVesselIds: readonly string[] = [],
  candidateReveals?: readonly CandidateReveal[],
  currentGroupShipId?: string,
  chart?: ChartId,
): void {
  const projection = playerDiscoveryProjection(
    player, navigation, revision, fleetGroupVesselIds, candidateReveals, ref.id, currentGroupShipId, chart,
  );
  tx.set(ref, projection);
}

/** Reject malformed private maps before any navigation mutation can overwrite them. */
export function parseMissionExploredCoordinatesByUid(value: unknown): Readonly<Record<string, readonly string[]>> | null {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  const entries: [string, readonly string[]][] = [];
  for (const [uid, coordinates] of Object.entries(value)) {
    if (!uid || uid.includes('/') || !Array.isArray(coordinates) ||
        coordinates.some(coordinate => typeof coordinate !== 'string' || !isStarSystemCoordinate(coordinate)) ||
        new Set(coordinates).size !== coordinates.length) return null;
    entries.push([uid, coordinates as string[]]);
  }
  return Object.fromEntries(entries);
}
