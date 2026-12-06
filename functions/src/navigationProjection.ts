import type { DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { shipForRole } from './crewAccess';
import { replacementRoleFor } from './replacementRoles';
import { hasEndedRole } from './endedRole';
import { isResourceShipId } from './resources';
import { isStarSystemCoordinate, type NavigationLogEntry, type NavigationLogs } from './navigation';
import { jumpDistanceBetween, STAR_CHART_COORDINATES } from './starChartGraph';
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
  /**
   * The distance from 0000 each group's score credits, set at its last
   * recalculation (#629). A group with no entry credits its furthest ship's
   * distance, in play or not, which is what every score credited before #629.
   */
  readonly pursuitGroupDistances?: Readonly<Record<string, number>>;
  /**
   * Table parity C1: each group's last pursuit recalculation, as a calculation
   * receipt. Server-only; a member's discovery projection carries its own part's.
   */
  readonly pursuitGroupChanges?: Readonly<Record<string, PursuitGroupChange>>;
  /** Ephemeral server map from host ship to the active committed craft carried there. */
  readonly missionCommittedCraftIdsByHostShip?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Table parity C1: one recalculation of a group's pursuit score (Player's Guide, Pursuit Track): +2 at a cycle
 * start, and the change in the group's distance from 0000. `shipLeftPlay` marks a distance that fell because a
 * ship that counted toward it left play (the #629 refund); `hold` marks a cycle start that kept the score.
 */
export interface PursuitGroupChange {
  readonly cause: 'cycle' | 'jump' | 'split';
  readonly scoreBefore: number;
  readonly scoreAfter: number;
  readonly distanceBefore: number;
  readonly distanceAfter: number;
  readonly cycleRise: 0 | 2;
  readonly hold?: 'ion-nebula' | 'no-ship-in-play';
  readonly shipLeftPlay?: true;
  readonly levelFivePlanet?: true;
}

/** One system an emergency jump can reach, and the pursuit it would leave the jumping ship at (#665). */
export interface EmergencyJumpDestination {
  readonly coordinate: string;
  readonly pursuitValue: number;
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
  /** Table parity C1: the reader's own part's last pursuit recalculation, never another part's. */
  readonly pursuitChange?: PursuitGroupChange;
  /**
   * #655: the printed chart rule that changes this reader's own part's pursuit
   * right now. `holds`: every ship of the part is in the Ion Nebula, where the
   * track does not rise. `no-reduction`: the reader's ship is at the Level 5
   * Planet, whose jump does not reduce it. The reader is in that system, so
   * this spoils nothing.
   */
  readonly pursuitSiteRule?: PursuitSiteRule;
  /**
   * #665: while the reader's own ship is at pursuit 10, each system an emergency jump can
   * reach and the pursuit that jump would leave this ship at. Only the reader's own ship.
   */
  readonly emergencyJumpDestinations?: readonly EmergencyJumpDestination[];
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
  const credited = pursuitGroupDistances(raw.pursuitGroupDistances);
  const changes = pursuitGroupChanges(raw.pursuitGroupChanges);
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
    ...(credited ? { pursuitGroupDistances: credited } : {}),
    ...(changes ? { pursuitGroupChanges: changes } : {}),
  };
}

/** Parse the pursuit receipts tolerantly (table parity C1): a malformed entry is left out and shows no receipt. */
function pursuitGroupChanges(value: unknown): Readonly<Record<string, PursuitGroupChange>> | undefined {
  if (!isRecord(value)) return undefined;
  const score = (field: unknown) => typeof field === 'number' && Number.isSafeInteger(field) && field >= 0 && field <= 10;
  const distance = (field: unknown) => typeof field === 'number' && Number.isSafeInteger(field) && field >= 0 && field <= 99;
  const allowed = new Set(['cause', 'scoreBefore', 'scoreAfter', 'distanceBefore', 'distanceAfter', 'cycleRise',
    'hold', 'shipLeftPlay', 'levelFivePlanet']);
  const result: Record<string, PursuitGroupChange> = {};
  for (const [groupId, raw] of Object.entries(value)) {
    if (!/^fleet-[1-9][0-9]*$/.test(groupId) || !isRecord(raw) || Object.keys(raw).some((key) => !allowed.has(key)) ||
        !['cycle', 'jump', 'split'].includes(String(raw.cause)) || !score(raw.scoreBefore) || !score(raw.scoreAfter) ||
        !distance(raw.distanceBefore) || !distance(raw.distanceAfter) || (raw.cycleRise !== 0 && raw.cycleRise !== 2) ||
        (raw.hold !== undefined && raw.hold !== 'ion-nebula' && raw.hold !== 'no-ship-in-play') ||
        (raw.shipLeftPlay !== undefined && raw.shipLeftPlay !== true) ||
        (raw.levelFivePlanet !== undefined && raw.levelFivePlanet !== true)) continue;
    result[groupId] = raw as unknown as PursuitGroupChange;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Parse the credited distances tolerantly: a malformed entry is left out, so its
 * group falls back to the pre-#629 reading (its furthest ship's distance).
 */
function pursuitGroupDistances(value: unknown): Readonly<Record<string, number>> | undefined {
  if (!isRecord(value)) return undefined;
  const result: Record<string, number> = {};
  for (const [groupId, distance] of Object.entries(value)) {
    if (/^fleet-[1-9][0-9]*$/.test(groupId) && typeof distance === 'number' && Number.isSafeInteger(distance) &&
        distance >= 0 && distance <= 99) result[groupId] = distance;
  }
  return Object.keys(result).length > 0 ? result : undefined;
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
  leftPlay: ShipLeftPlay = () => false,
): NavigationState {
  const groupsById = new Map(fleetGroups.map((group) => [group.id, group]));
  for (const group of fleetGroups) {
    if (navigation.pursuitGroups[group.id] === undefined) {
      throw new Error(`Fleet group ${group.id} has no pursuit authority.`);
    }
  }
  const pursuitGroups: Record<string, number> = {};
  const pursuitGroupDistances: Record<string, number> = { ...navigation.pursuitGroupDistances };
  const pursuitGroupChanges: Record<string, PursuitGroupChange> = { ...navigation.pursuitGroupChanges };
  for (const [groupId, value] of Object.entries(navigation.pursuitGroups)) {
    const group = groupsById.get(groupId);
    if (!group) throw new Error(`Pursuit group ${groupId} has no fleet-group authority.`);
    const inIonNebula = fleetGroupInIonNebula(navigation, group.vesselIds, chart);
    const distance = inPlayDistance(navigation.shipGalacticCoordinates, group.vesselIds, leftPlay);
    const credited = creditedDistance(navigation, group);
    if (inIonNebula || leftPlayGroupIds.has(groupId) || distance === undefined) {
      pursuitGroups[groupId] = value;
      pursuitGroupChanges[groupId] = { cause: 'cycle', scoreBefore: value, scoreAfter: value,
        distanceBefore: credited, distanceAfter: credited, cycleRise: 0,
        hold: inIonNebula ? 'ion-nebula' : 'no-ship-in-play' };
      continue;
    }
    // The start of each turn recalculates (#629): +2, and a ship that left play
    // since the last recalculation no longer counts toward the distance.
    pursuitGroups[groupId] = Math.max(0, Math.min(10,
      value + 2 + credited - distance));
    pursuitGroupDistances[groupId] = distance;
    // Ships do not move between recalculations, so a shorter distance here is a ship that left play.
    pursuitGroupChanges[groupId] = { cause: 'cycle', scoreBefore: value, scoreAfter: pursuitGroups[groupId]!,
      distanceBefore: credited, distanceAfter: distance, cycleRise: 2,
      ...(distance < credited ? { shipLeftPlay: true as const } : {}) };
  }
  return { ...navigation, pursuitGroups,
    ...(Object.keys(pursuitGroupDistances).length > 0 ? { pursuitGroupDistances } : {}),
    ...(Object.keys(pursuitGroupChanges).length > 0 ? { pursuitGroupChanges } : {}) };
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

/** Whether a ship has left the fleet's play (destroyed, or its fleet actions closed). */
export type ShipLeftPlay = (shipId: string) => boolean;

/**
 * A fleet group's distance from 0000: its furthest ship's shortest-route depth
 * (#626), over the given ships. Undefined when there are none.
 */
function fleetGroupDistance(
  coordinates: Readonly<Record<string, string>>,
  vesselIds: readonly string[],
): number | undefined {
  if (vesselIds.length === 0) return undefined;
  return Math.max(...vesselIds.map((vesselId) => {
    const depth = jumpDistanceBetween('0000', coordinates[vesselId] ?? '');
    if (depth === null) throw new Error('A pursuit fleet-group position is an unprinted coordinate.');
    return depth;
  }));
}

/** The distance from 0000 of a group's ships still in play (#629); undefined when none is. */
function inPlayDistance(
  coordinates: Readonly<Record<string, string>>,
  vesselIds: readonly string[],
  leftPlay: ShipLeftPlay,
): number | undefined {
  return fleetGroupDistance(coordinates, vesselIds.filter((shipId) => !leftPlay(shipId)));
}

/**
 * The distance a group's score currently credits (#629): its recorded distance,
 * or, with none recorded, its furthest ship's (every ship, in play or not).
 */
function creditedDistance(
  navigation: NavigationState,
  group: PursuitFleetGroup,
  coordinates: Readonly<Record<string, string>> = navigation.shipGalacticCoordinates,
): number {
  return navigation.pursuitGroupDistances?.[group.id] ??
    fleetGroupDistance(coordinates, group.vesselIds) ?? 0;
}

/**
 * Re-base each part of a confirmed split on its own distance from 0000 (#629;
 * Player's Guide, Pursuit Track; Facilitator's Guide, Split Fleet). The source
 * score credits the source group's recorded distance, so each part gets back the
 * difference between that and its own furthest ship still in play, capped at 10.
 * A part with no ship left in play holds the source score (srvfix assumption 1).
 * Every part must already hold the forked source score (`splitPursuitGroup`).
 */
export function rebaseSplitPursuit(
  navigation: NavigationState,
  source: PursuitFleetGroup,
  parts: readonly PursuitFleetGroup[],
  leftPlay: ShipLeftPlay = () => false,
): NavigationState {
  const sourceValue = navigation.pursuitGroups[source.id];
  if (sourceValue === undefined) throw new Error(`Fleet group ${source.id} has no pursuit authority.`);
  const partVesselIds = parts.flatMap((part) => part.vesselIds);
  if (new Set(partVesselIds).size !== partVesselIds.length || partVesselIds.length !== source.vesselIds.length ||
      source.vesselIds.some((vesselId) => !partVesselIds.includes(vesselId)) ||
      parts.some((part) => part.vesselIds.length === 0 || navigation.pursuitGroups[part.id] !== sourceValue)) {
    throw new Error('A pursuit split must re-base exactly the source group\'s ships from its forked score.');
  }
  const sourceDistance = creditedDistance(navigation, source);
  const pursuitGroups = { ...navigation.pursuitGroups };
  const pursuitGroupDistances: Record<string, number> = { ...navigation.pursuitGroupDistances };
  const pursuitGroupChanges: Record<string, PursuitGroupChange> = { ...navigation.pursuitGroupChanges };
  delete pursuitGroupChanges[source.id];
  for (const part of parts) {
    const partDistance = inPlayDistance(navigation.shipGalacticCoordinates, part.vesselIds, leftPlay);
    if (partDistance === undefined) {
      pursuitGroups[part.id] = sourceValue;
      pursuitGroupDistances[part.id] = sourceDistance;
      pursuitGroupChanges[part.id] = { cause: 'split', scoreBefore: sourceValue, scoreAfter: sourceValue,
        distanceBefore: sourceDistance, distanceAfter: sourceDistance, cycleRise: 0, hold: 'no-ship-in-play' };
      continue;
    }
    pursuitGroups[part.id] = Math.max(0, Math.min(10, sourceValue + sourceDistance - partDistance));
    pursuitGroupDistances[part.id] = partDistance;
    pursuitGroupChanges[part.id] = { cause: 'split', scoreBefore: sourceValue, scoreAfter: pursuitGroups[part.id]!,
      distanceBefore: sourceDistance, distanceAfter: partDistance, cycleRise: 0 };
  }
  return { ...navigation, pursuitGroups, pursuitGroupDistances, pursuitGroupChanges };
}

/**
 * A ship's own pursuit (#665): its part's score re-based on the ship's own distance from
 * 0000, as a confirmed split re-bases a part that holds only this ship (`rebaseSplitPursuit`).
 * When one ship of a caught part jumps deeper, the part's score follows its furthest ship,
 * but a ship left in the caught system is still at 10. Undefined when the ship is not in
 * the group, the group has no score, or a position is unprinted.
 */
export function shipPursuitValue(
  navigation: NavigationState,
  group: PursuitFleetGroup,
  shipId: string,
  heldAtLimit = false,
): number | undefined {
  const score = navigation.pursuitGroups[group.id];
  const distance = jumpDistanceBetween(INITIAL_COORDINATE, navigation.shipGalacticCoordinates[shipId] ?? '');
  if (score === undefined || distance === null || !group.vesselIds.includes(shipId)) return undefined;
  let credited: number;
  try {
    credited = creditedDistance(navigation, group);
  } catch {
    return undefined;
  }
  // Review 9 S1 (recorded assumption, literal rule): a caught ship whose emergency jump landed on the
  // Level 5 Planet stays at 10 for the window, whatever order the part's ships jumped in.
  if (heldAtLimit) return 10;
  return Math.max(0, Math.min(10, score + credited - distance));
}

/**
 * Each system an emergency jump can reach from a ship's position, with the pursuit the jump
 * would leave that ship at (#665): what `adjustPursuitForMovement` and a later split re-base
 * give it. Every printed system is a short, medium or long jump away. The Level 5 Planet's
 * jump does not reduce pursuit; `levelFivePlanetKnown` limits that to systems the reader
 * already knows, so the unlabelled player chart is not spoiled.
 */
export function emergencyJumpDestinations(
  navigation: NavigationState,
  group: PursuitFleetGroup,
  shipId: string,
  chart: ChartId | undefined,
  levelFivePlanetKnown: (coordinate: string) => boolean = () => true,
): readonly EmergencyJumpDestination[] {
  const score = navigation.pursuitGroups[group.id];
  const origin = navigation.shipGalacticCoordinates[shipId] ?? '';
  if (score === undefined || shipPursuitValue(navigation, group, shipId) === undefined) return [];
  const credited = creditedDistance(navigation, group);
  const sites = chart === undefined ? {} : organiserSitesForChart(chart);
  return STAR_CHART_COORDINATES.flatMap((coordinate) => {
    const reach = jumpDistanceBetween(origin, coordinate);
    const distance = jumpDistanceBetween(INITIAL_COORDINATE, coordinate);
    if (reach === null || reach === 0 || distance === null) return [];
    // Review 9 S1 (recorded assumption, literal rule): jumping to the Level 5 Planet earns no Pursuit
    // Track reduction, so a caught ship's emergency jump to the Level 5 Planet leaves it at 10, wherever the part's
    // credited distance stands.
    const levelFivePlanet = sites[coordinate]?.code === 'G' && levelFivePlanetKnown(coordinate);
    return [{ coordinate, pursuitValue: levelFivePlanet ? 10 : Math.max(0, Math.min(10, score + credited - distance)) }];
  });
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
  leftPlay: ShipLeftPlay = () => false,
): NavigationState {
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
  const withMovingShipAt = (coordinate: string) => ({ ...navigation.shipGalacticCoordinates, [shipId]: coordinate });
  let before: number;
  let after: number;
  let inPlayBefore: number | undefined;
  try {
    // The score credits the distance at the group's last recalculation; a ship
    // that left play since then no longer counts (#629). The moving ship was in
    // play when it moved, so its own move always counts it.
    before = creditedDistance(navigation, group, withMovingShipAt(origin));
    after = inPlayDistance(withMovingShipAt(destination), group.vesselIds,
      (vesselId) => vesselId !== shipId && leftPlay(vesselId))!;
    inPlayBefore = inPlayDistance(withMovingShipAt(origin), group.vesselIds,
      (vesselId) => vesselId !== shipId && leftPlay(vesselId));
  } catch {
    throw new Error('A movement pursuit fleet-group position is an unprinted coordinate.');
  }
  const distanceChange = before - after;
  // A jump to the Level 5 Planet earns no Pursuit Track reduction: arriving
  // there withholds a reduction but still applies a rise, so a round trip
  // through it never lowers pursuit (b2fix4 finding 4).
  const levelFivePlanet = organiserSitesForChart(chart)[destination]?.code === 'G' && distanceChange < 0;
  const change = levelFivePlanet ? 0 : distanceChange;
  const pursuitGroups = {
    ...navigation.pursuitGroups,
    [group.id]: Math.max(0, Math.min(10, current + change)),
  };
  // The Level 5 Planet and the clamps change only the score; the group now
  // credits its current distance, as the per-jump model always measured from it.
  return { ...navigation, pursuitGroups,
    pursuitGroupDistances: { ...navigation.pursuitGroupDistances, [group.id]: after },
    pursuitGroupChanges: { ...navigation.pursuitGroupChanges, [group.id]: {
      cause: 'jump', scoreBefore: current, scoreAfter: pursuitGroups[group.id]!,
      distanceBefore: before, distanceAfter: after, cycleRise: 0,
      ...(inPlayBefore !== undefined && inPlayBefore < before ? { shipLeftPlay: true as const } : {}),
      ...(levelFivePlanet ? { levelFivePlanet: true as const } : {}),
    } } };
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

/** Table parity C1: only the reader's own part's receipt, and only while it matches the current score. */
function ownPursuitChange(navigation: NavigationState, groupId: string): { pursuitChange?: PursuitGroupChange } {
  const change = groupId ? navigation.pursuitGroupChanges?.[groupId] : undefined;
  return change && navigation.pursuitGroups[groupId] === change.scoreAfter ? { pursuitChange: { ...change } } : {};
}

/** #665: the reader's own ship's emergency destinations, only while that ship is at pursuit 10. */
function ownEmergencyJumpDestinations(
  navigation: NavigationState,
  groupId: string,
  fleetGroupVesselIds: readonly string[],
  shipId: string,
  chart: ChartId | undefined,
  knownCoordinates: readonly string[],
): { emergencyJumpDestinations?: readonly EmergencyJumpDestination[] } {
  const group = { id: groupId, vesselIds: fleetGroupVesselIds };
  if ((shipPursuitValue(navigation, group, shipId) ?? 0) < 10) return {};
  const destinations = emergencyJumpDestinations(navigation, group, shipId, chart,
    (coordinate) => knownCoordinates.includes(coordinate));
  return destinations.length > 0 ? { emergencyJumpDestinations: destinations } : {};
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
  // #645 SP-O1: a berth is a placement trace. It names the ship the member is aboard only while their
  // current role has a ship; a role that ended (awaiting a re-role, the Wolf Commander) or has none
  // (released, an observer, the Press holder, a joint engineer) reads no ship's navigation.
  const roleShipId = playerShipId(player);
  const shipId = roleShipId === undefined ? undefined
    : currentGroupShipId === undefined ? roleShipId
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
      ...ownPursuitChange(navigation, groupId),
      navigationLogs: [],
      // #645 R2-S2: a part's candidates are for those who serve it; an ended role reads none.
      ...(candidateReveals !== undefined && !hasEndedRole({ replacementStatus: player.get('replacementStatus'),
        replacementRoleId: player.get('replacementRoleId') }) ? { candidateReveals: [...candidateReveals] } : {}),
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
    ...ownPursuitChange(navigation, groupId),
    ...ownEmergencyJumpDestinations(navigation, groupId, fleetGroupVesselIds, shipId, chart, shipKnownCoordinates),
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
