import type { ActionSpec } from './commandClient';
import { ClientGuardError } from './clientGuardError';
import { useSessionStore } from '@/store/useSessionStore';
import { SMALL_SHIPS } from '@/data/ships';
import { REPLACEMENT_ROLE_CATALOG } from '@/data/replacementRoles';
import type { RepairDronesAbility } from '@/data/vessels/templates';

/**
 * The shared client side of the printed small-ship Repair Drones system. Each
 * small ship opts in through `repairDrones` in its vessel definition; the
 * callable remains the only authority for the repair, and the command module
 * sends it.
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

/** One Repair Drones choice; the command module adds the session and request id. */
export interface RepairDronesCommand {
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

/**
 * One small-ship Repair Drones request, as an action spec for the command
 * module, which adds the session and request id and owns exact retries. It
 * refuses, before sending, a selection that cannot repair, and accepts only a
 * reply bound to this request; a stale reply also needs the same Captain.
 */
export function repairDronesAction(
  vesselId: string,
  command: RepairDronesCommand,
): ActionSpec<RepairDronesResult> {
  const profile = PROFILES.get(vesselId);
  if (!profile) throw new Error(`The ${vesselId} vessel has no Repair Drones.`);
  const { captainRoleId, materialsSpent } = profile;
  const { session, me } = useSessionStore.getState();
  if (!session) throw new ClientGuardError(`Reconnect before using ${profile.name} Repair Drones.`);
  if (!Number.isSafeInteger(command.expectedCycle) || command.expectedCycle < 1 ||
      !Number.isSafeInteger(command.expectedRepairRevision) || command.expectedRepairRevision < 0 ||
      command.expectedRepairRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(command.expectedDockingRevision) || command.expectedDockingRevision < 0 ||
      !/^[\w-]{1,128}$/.test(command.expectedHostShipId) ||
      !Array.isArray(command.systemIds) || command.systemIds.length < 1 ||
      command.systemIds.length > profile.maxConsoles ||
      command.systemIds.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) ||
      new Set(command.systemIds).size !== command.systemIds.length) {
    throw new ClientGuardError('The Repair Drones selection is invalid. Refresh the console and try again.');
  }
  const { systemIds, ...rest } = command;
  return {
    callable: profile.callable,
    payload: { ...rest, ...wireSelection(profile, systemIds) },
    offline: 'fail-fast',
    parseReply: (data, request) => {
      if (!record(data)) return undefined;
      const value = data;
      if (value.status === 'stale') {
        if (!currentCaptainAuthorityMatches(captainRoleId, request.sessionId, me?.uid)) return undefined;
        const keys = [
          'status', 'sessionId', 'requestId', 'actorUid', 'actorRoleId', 'smallShipId',
          'hostShipId', profile.maxConsoles === 1 ? 'systemId' : 'systemIds', 'expectedCycle', 'cycle',
          'expectedRepairRevision', 'repairRevision', 'expectedDockingRevision', 'dockingRevision', 'repairCycle',
        ];
        if (!hasExactKeys(value, keys) || me?.role !== 'player' ||
            me.replacementRoleId !== captainRoleId || me.activeConsoleRoleId !== null || me.seatId !== null ||
            value.sessionId !== request.sessionId || value.requestId !== request.requestId ||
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
          return undefined;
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
          value.sessionId !== request.sessionId || value.requestId !== request.requestId ||
          value.smallShipId !== vesselId || value.hostShipId !== command.expectedHostShipId ||
          !selectionMatches(profile, value, systemIds) || value.materialsSpent !== materialsSpent ||
          !Number.isSafeInteger(value.materialsRemaining) || (value.materialsRemaining as number) < 0 ||
          value.cycle !== command.expectedCycle || !Number.isSafeInteger(value.repairRevision) ||
          value.repairRevision !== command.expectedRepairRevision + 1) {
        return undefined;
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
    },
  };
}
