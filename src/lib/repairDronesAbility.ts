import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';
import { requireFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import { SMALL_SHIPS } from '@/data/ships';
import { REPLACEMENT_ROLE_CATALOG } from '@/data/replacementRoles';
import type { RepairDronesAbility } from '@/data/vessels/templates';

/**
 * The shared client side of the printed small-ship Repair Drones system. Each
 * small ship opts in through `repairDrones` in its vessel definition; the
 * callable remains the only authority for the repair.
 */

/** A small ship's Repair Drones configuration resolved against the vessel registry. */
export interface RepairDronesAbilityProfile extends RepairDronesAbility {
  readonly vesselId: string;
  readonly name: string;
  readonly captainRoleId: string;
}

const PROFILES: ReadonlyMap<string, RepairDronesAbilityProfile> = new Map(
  SMALL_SHIPS.flatMap((vessel) => {
    const ability = vessel.repairDrones;
    if (!ability) return [];
    const captain = REPLACEMENT_ROLE_CATALOG.find((role) =>
      role.kind === 'extra-ship' && role.vesselId === vessel.id);
    if (!captain) throw new Error(`${vessel.name} Repair Drones need an extra-ship captain role.`);
    return [[vessel.id, { ...ability, vesselId: vessel.id, name: vessel.name, captainRoleId: captain.id }]];
  }),
);

export function repairDronesAbilityFor(vesselId: string): RepairDronesAbilityProfile | undefined {
  return PROFILES.get(vesselId);
}

export interface RepairDronesCommand {
  readonly requestId: string;
  readonly expectedCycle: number;
  readonly expectedRepairRevision: number;
  readonly expectedDockingRevision: number;
  readonly expectedHostShipId: string;
  readonly systemIds: readonly string[];
}

export interface RepairDronesCommittedResult {
  readonly status: 'committed' | 'replayed';
  readonly hostShipId: string;
  readonly systemIds: readonly string[];
  readonly materialsSpent: number;
  readonly materialsRemaining: number;
  readonly cycle: number;
  readonly repairRevision: number;
}

export interface RepairDronesStaleResult {
  readonly status: 'stale';
  readonly hostShipId: string;
  readonly systemIds: readonly string[];
  readonly cycle: number;
  readonly repairCycle: number;
  readonly repairRevision: number;
}

export type RepairDronesResult = RepairDronesCommittedResult | RepairDronesStaleResult;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key));
}

function currentCaptainAuthorityMatches(captainRoleId: string, sessionId: string, uid: string | undefined): boolean {
  const current = useSessionStore.getState();
  return window.navigator.onLine && current.connection === 'live' && current.sessionSnapshotFreshness === 'server' &&
    current.session?.id === sessionId && current.me?.sessionId === sessionId && current.me.uid === uid &&
    current.me.role === 'player' && current.me.replacementRoleId === captainRoleId &&
    current.me.activeConsoleRoleId === null && current.me.seatId === null;
}

/** One console travels on `systemId`; a multi-console system on `systemIds`. */
function wireSelection(profile: RepairDronesAbilityProfile, systemIds: readonly string[]) {
  return profile.maxConsoles === 1 ? { systemId: systemIds[0] } : { systemIds: [...systemIds] };
}

function selectionMatches(profile: RepairDronesAbilityProfile, value: Record<string, unknown>, systemIds: readonly string[]) {
  if (profile.maxConsoles === 1) return value.systemId === systemIds[0];
  return Array.isArray(value.systemIds) && value.systemIds.length === systemIds.length &&
    value.systemIds.every((id, index) => id === systemIds[index]);
}

function replySelection(profile: RepairDronesAbilityProfile, value: Record<string, unknown>): string[] {
  return profile.maxConsoles === 1 ? [value.systemId as string] : [...value.systemIds as string[]];
}

/** Ask the small ship's callable to repair consoles on its current docked host. */
export async function repairWithDrones(
  vesselId: string,
  command: RepairDronesCommand,
): Promise<RepairDronesResult> {
  const profile = PROFILES.get(vesselId);
  if (!profile) throw new Error(`The ${vesselId} vessel has no Repair Drones.`);
  const { captainRoleId, materialsSpent } = profile;
  const { session, me } = useSessionStore.getState();
  if (!session) throw new Error(`Reconnect before using ${profile.name} Repair Drones.`);
  requireFreshSessionAuthority();
  if (!/^[\w-]{1,128}$/.test(command.requestId) ||
      !Number.isSafeInteger(command.expectedCycle) || command.expectedCycle < 1 ||
      !Number.isSafeInteger(command.expectedRepairRevision) || command.expectedRepairRevision < 0 ||
      command.expectedRepairRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(command.expectedDockingRevision) || command.expectedDockingRevision < 0 ||
      !/^[\w-]{1,128}$/.test(command.expectedHostShipId) ||
      !Array.isArray(command.systemIds) || command.systemIds.length < 1 ||
      command.systemIds.length > profile.maxConsoles ||
      command.systemIds.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) ||
      new Set(command.systemIds).size !== command.systemIds.length) {
    throw new Error('The Repair Drones selection is invalid. Refresh the console and try again.');
  }
  const { systemIds, ...rest } = command;
  const payload = { sessionId: session.id, ...rest, ...wireSelection(profile, systemIds) };
  const response = await httpsCallable<typeof payload, unknown>(functions(), profile.callable)(payload);
  const result = response.data;
  if (!record(result)) {
    throw new Error('The Repair Drones response was malformed.');
  }
  const value = result;
  if (value.status === 'stale') {
    if (!currentCaptainAuthorityMatches(captainRoleId, session.id, me?.uid)) {
      throw new Error('The Repair Drones authority changed while the request was pending.');
    }
    const keys = [
      'status', 'sessionId', 'requestId', 'actorUid', 'actorRoleId', 'smallShipId',
      'hostShipId', profile.maxConsoles === 1 ? 'systemId' : 'systemIds', 'expectedCycle', 'cycle',
      'expectedRepairRevision', 'repairRevision', 'expectedDockingRevision', 'dockingRevision', 'repairCycle',
    ];
    if (!hasExactKeys(value, keys) || me?.role !== 'player' ||
        me.replacementRoleId !== captainRoleId || me.activeConsoleRoleId !== null || me.seatId !== null ||
        value.sessionId !== session.id || value.requestId !== command.requestId ||
        value.actorUid !== me.uid || value.actorRoleId !== me.replacementRoleId ||
        value.smallShipId !== vesselId || value.hostShipId !== command.expectedHostShipId ||
        !selectionMatches(profile, value, systemIds) ||
        value.expectedCycle !== command.expectedCycle || value.cycle !== command.expectedCycle ||
        value.expectedRepairRevision !== command.expectedRepairRevision ||
        !Number.isSafeInteger(value.repairRevision) || (value.repairRevision as number) <= command.expectedRepairRevision ||
        value.expectedDockingRevision !== command.expectedDockingRevision ||
        value.dockingRevision !== command.expectedDockingRevision ||
        !Number.isSafeInteger(value.repairCycle) || (value.repairCycle as number) < 0 ||
        (value.repairCycle as number) > command.expectedCycle ||
        (value.repairRevision as number) > (value.repairCycle as number) ||
        (value.repairRevision as number) > command.expectedCycle) {
      throw new Error('The Repair Drones response was malformed.');
    }
    return {
      status: 'stale',
      hostShipId: value.hostShipId as string,
      systemIds: replySelection(profile, value),
      cycle: value.cycle as number,
      repairCycle: value.repairCycle as number,
      repairRevision: value.repairRevision as number,
    };
  }
  if ((value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== session.id || value.requestId !== command.requestId ||
      value.smallShipId !== vesselId || value.hostShipId !== command.expectedHostShipId ||
      !selectionMatches(profile, value, systemIds) || value.materialsSpent !== materialsSpent ||
      !Number.isSafeInteger(value.materialsRemaining) || (value.materialsRemaining as number) < 0 ||
      value.cycle !== command.expectedCycle || !Number.isSafeInteger(value.repairRevision) ||
      value.repairRevision !== command.expectedRepairRevision + 1) {
    throw new Error('The Repair Drones response was malformed.');
  }
  return {
    status: value.status,
    hostShipId: value.hostShipId as string,
    systemIds: replySelection(profile, value),
    materialsSpent,
    materialsRemaining: value.materialsRemaining as number,
    cycle: value.cycle as number,
    repairRevision: value.repairRevision as number,
  };
}
