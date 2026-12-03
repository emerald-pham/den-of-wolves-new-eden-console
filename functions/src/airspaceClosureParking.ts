import {
  ROLE_OWNED_CRAFT_CATALOG,
  roleOwnedCraftForRoles,
  shuttleDockingsAreParked,
  shuttleDockingsMatchRoleOwnedCraft,
  shuttleHostIsAllowed,
} from './craftOwnership';
import { fleetGroupRecord } from './fleetGroups';
import {
  parseShuttleArrivalVisitLog,
  type ShuttleArrivalVisit,
} from './shuttleArrival';
import {
  resolveWolfAttackShuttleParking,
  type WolfAttackParkingDecision,
  type WolfAttackParkingDocking,
} from './wolfAttackParking';
import { parseShuttleTransit, type ShuttleTransitState } from './shuttleTransit';
import { parseRetainedShuttles } from './retainedShuttles';
import { parseShuttleControl } from './shuttleControl';

const KNOWN_SHUTTLE_IDS = new Set(ROLE_OWNED_CRAFT_CATALOG
  .filter((craft) => craft.kind === 'shuttle')
  .map((craft) => craft.id));

export type AirspaceClosureParkingResult = Readonly<{
  dockings: readonly WolfAttackParkingDocking[];
  visitLog: readonly ShuttleArrivalVisit[];
  decisions: readonly WolfAttackParkingDecision[];
  clearedTransitIds: readonly string[];
  /** Craft held by crew who fled a destroyed ship (#662): neither parked nor docked. */
  retainedShuttleIds: readonly string[];
}>;

/**
 * Resolve every currently represented shuttle at an ordinary airspace
 * deadline. Transit position, legal-host filtering, and tie selection reuse
 * the already-authoritative Wolf-attack parking policy; this does not declare
 * or stage a Wolf attack.
 */
export function resolveAirspaceClosureShuttleParking(input: Readonly<{
  activeRoleIds: readonly string[];
  activeVesselIds: readonly string[];
  dockings: unknown;
  transits: readonly unknown[];
  fleetGroups: readonly unknown[];
  cycle: number;
  closedAt: string;
  visitLog: unknown;
  /** Shuttles the Ring repair consumed (#591): not parked, left where they are. */
  consumedShuttleIds?: readonly string[];
  /** Ships whose fleet actions are closed: never a parking host (#598 family). */
  closedHostShipIds?: readonly string[];
  /**
   * #662: the session's retained craft and current custody. A retained craft
   * stays with its holder, as in a Wolf attack declaration; its records must
   * still agree.
   */
  retention?: Readonly<{ entries: unknown; control: unknown }>;
}>): AirspaceClosureParkingResult {
  const consumedShuttleIds = input.consumedShuttleIds ?? [];
  const consumed = new Set(consumedShuttleIds);
  const closedAtMs = Date.parse(input.closedAt);
  if (!Number.isSafeInteger(input.cycle) || input.cycle < 1 || !Number.isFinite(closedAtMs) ||
      input.activeRoleIds.length === 0 ||
      input.activeRoleIds.some((roleId) => typeof roleId !== 'string' || roleId.length === 0) ||
      new Set(input.activeRoleIds).size !== input.activeRoleIds.length ||
      input.activeVesselIds.length === 0 ||
      input.activeVesselIds.some((shipId) => typeof shipId !== 'string' || shipId.length === 0) ||
      new Set(input.activeVesselIds).size !== input.activeVesselIds.length) {
    throw new Error('Airspace-close shuttle parking authority is malformed.');
  }

  if (!Array.isArray(input.dockings)) {
    throw new Error('The shuttle docking ledger is unavailable at airspace closure.');
  }
  const dockings = input.dockings.map((value): WolfAttackParkingDocking => {
    if (!isRecord(value) || Object.keys(value).some((key) =>
      !['shuttleId', 'shipId', 'dockedAt'].includes(key)) ||
        typeof value.shuttleId !== 'string' || !KNOWN_SHUTTLE_IDS.has(value.shuttleId) ||
        typeof value.shipId !== 'string' || typeof value.dockedAt !== 'string' ||
        value.dockedAt.trim().length === 0 || !input.activeVesselIds.includes(value.shipId) ||
        !shuttleHostIsAllowed(value.shuttleId, value.shipId)) {
      throw new Error('The shuttle docking ledger is malformed at airspace closure.');
    }
    return { shuttleId: value.shuttleId, shipId: value.shipId, dockedAt: value.dockedAt };
  });

  const transits: ShuttleTransitState[] = input.transits.map((value) => {
    if (!isRecord(value) || typeof value.shuttleId !== 'string' ||
        !/^[\w-]{1,128}$/.test(value.transitRequestId as string ?? '') ||
        !KNOWN_SHUTTLE_IDS.has(value.shuttleId)) {
      throw new Error('Shuttle transit authority is malformed at airspace closure.');
    }
    const parsed = parseShuttleTransit(value, value.shuttleId);
    if (!parsed) throw new Error('Shuttle transit authority is malformed at airspace closure.');
    return parsed;
  });

  const retained = parseRetainedShuttles(input.retention?.entries);
  if (!retained) throw new Error('Retained-craft authority is malformed at airspace closure.');
  const retainedEntries = Object.values(retained);
  const retainedShuttleIds = retainedEntries.map((entry) => entry.shuttleId);

  const currentShuttleIds = new Set([
    ...dockings.map((docking) => docking.shuttleId),
    ...transits.map((transit) => transit.shuttleId),
    ...retainedShuttleIds,
  ]);
  const enabledShuttles = roleOwnedCraftForRoles(input.activeRoleIds)
    .filter((craft) => craft.kind === 'shuttle')
    .filter((craft) => craft.enabledMode === 'standard' || currentShuttleIds.has(craft.id));
  // Every enabled shuttle keeps its visit history; only shuttles still in play park.
  const activeShuttleIds = new Set(enabledShuttles.map((craft) => craft.id));
  // #662: a retained craft stays with its holder, as in a Wolf attack
  // declaration, once its record agrees with its current custody.
  if (retainedEntries.length > 0) {
    const control = parseShuttleControl(input.retention?.control);
    const printed = new Map(enabledShuttles.map((craft) => [craft.id, craft.ownerRoleId]));
    if (!control || retainedEntries.some((entry) => {
      const custody = control[entry.shuttleId];
      return consumed.has(entry.shuttleId) || printed.get(entry.shuttleId) !== entry.ownerRoleId || !custody ||
        custody.ownerRoleId !== entry.ownerRoleId || custody.holderUid !== entry.holderUid ||
        custody.revision !== entry.controlRevision;
    })) throw new Error('Retained craft do not match their current custody at airspace closure.');
  }
  const retainedIdSet = new Set(retainedShuttleIds);
  const shuttleIds = enabledShuttles.map((craft) => craft.id)
    .filter((id) => !consumed.has(id) && !retainedIdSet.has(id));
  const parkableShuttleIds = new Set(shuttleIds);
  if (shuttleIds.length === 0 || [...consumed].some((id) => !KNOWN_SHUTTLE_IDS.has(id)) ||
      dockings.some((docking) => !parkableShuttleIds.has(docking.shuttleId)) ||
      transits.some((transit) => !parkableShuttleIds.has(transit.shuttleId))) {
    throw new Error('The airspace-close shuttle roster does not match the active role authority.');
  }

  const fleetGroups = input.fleetGroups.map((value) => {
    const group = fleetGroupRecord(value);
    if (!group || !group.id) {
      throw new Error('Fleet-group authority is malformed at airspace closure.');
    }
    return group;
  });

  let parking: ReturnType<typeof resolveWolfAttackShuttleParking>;
  try {
    parking = resolveWolfAttackShuttleParking({
      shuttleIds,
      activeVesselIds: input.activeVesselIds,
      dockings,
      transits,
      fleetGroups: fleetGroups.map(({ id, vesselIds }) => ({ id, vesselIds })),
      cycle: input.cycle,
      parkedAt: input.closedAt,
      ...(input.closedHostShipIds ? { closedHostShipIds: input.closedHostShipIds } : {}),
    });
  } catch (cause) {
    throw new Error(
      cause instanceof Error
        ? cause.message
        : 'The shuttle parking route could not be resolved at airspace closure.',
    );
  }

  if (!shuttleDockingsAreParked(parking.dockings, input.activeVesselIds) ||
      !shuttleDockingsMatchRoleOwnedCraft(input.activeRoleIds, parking.dockings,
        [...consumedShuttleIds, ...retainedShuttleIds])) {
    throw new Error('The resulting shuttle docking ledger is incomplete at airspace closure.');
  }

  const visits = parseShuttleArrivalVisitLog(input.visitLog, dockings, input.activeVesselIds);
  if (!visits || visits.some((visit) => !activeShuttleIds.has(visit.shuttleId))) {
    throw new Error('The shuttle visit history is malformed at airspace closure.');
  }
  const latestVisitByShuttle = new Map<string, ShuttleArrivalVisit>();
  const visitIds = new Set<string>();
  for (const visit of visits) {
    latestVisitByShuttle.set(visit.shuttleId, visit);
    visitIds.add(visit.id);
  }
  const transitsById = new Map(transits.map((transit) => [transit.shuttleId, transit]));
  if ([...latestVisitByShuttle].some(([shuttleId, visit]) =>
    visit.action === 'departed' && !transitsById.has(shuttleId))) {
    throw new Error('A shuttle visit ends in transit without matching server transit authority.');
  }
  for (const [shuttleId, transit] of transitsById) {
    const latestVisit = latestVisitByShuttle.get(shuttleId);
    if (latestVisit?.action === 'departed' ||
        (latestVisit?.action === 'docked' && latestVisit.shipId !== transit.originShipId)) {
      throw new Error('The shuttle visit history does not match its current server transit origin.');
    }
  }

  const nextVisits: ShuttleArrivalVisit[] = [...visits];
  for (const shuttleId of parking.clearedTransitIds) {
    const transit = transitsById.get(shuttleId);
    const docking = parking.dockings.find((entry) => entry.shuttleId === shuttleId);
    if (!transit || !docking) {
      throw new Error('A parked shuttle has no matching transit receipt.');
    }
    const departedId = `airspace-close-${input.cycle}-${transit.transitRequestId}-departed`;
    const dockedId = `airspace-close-${input.cycle}-${transit.transitRequestId}-docked`;
    if (visitIds.has(dockedId)) {
      throw new Error('A shuttle airspace-close docking visit is already present.');
    }
    if (visitIds.has(departedId)) {
      throw new Error('A shuttle airspace-close departure visit is already present.');
    }
    nextVisits.push({
      id: departedId,
      shuttleId,
      shipId: transit.originShipId,
      action: 'departed',
      occurredAt: transit.originDepartedAt,
    });
    nextVisits.push({
      id: dockedId,
      shuttleId,
      shipId: docking.shipId,
      action: 'docked',
      occurredAt: input.closedAt,
    });
  }

  return {
    dockings: parking.dockings,
    visitLog: nextVisits,
    decisions: parking.decisions,
    clearedTransitIds: parking.clearedTransitIds,
    retainedShuttleIds,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
