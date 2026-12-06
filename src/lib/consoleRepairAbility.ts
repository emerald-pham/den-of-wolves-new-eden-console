import type { ActionSpec, CommandRequest } from './commandClient';
import { ClientGuardError } from './clientGuardError';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { turnPhaseState } from './turnPhase';
import { useSessionStore } from '@/store/useSessionStore';
import { CONSOLE_ROLES, findConsoleRole } from '@/data/roles';
import { SHUTTLECRAFT } from '@/data/shuttles';
import type { ConsoleRepairAbility } from '@/data/vessels/templates';
import type { GameSession, Player } from '@/types/game';
import { memberConsoleRepairLedger } from '../../functions/src/memberSession';
import { sessionServerNow } from './useServerClock';

/**
 * The shared client side of the printed engineering-shuttle console Repair
 * operation. Each craft opts in through `consoleRepair` in its vessel
 * definition; the callable remains the only authority for the repair, and
 * the command module sends it and mints its request id.
 */

const knownRoleIds = new Set(CONSOLE_ROLES.map(({ id }) => id));

/** A craft's console-repair configuration resolved against the vessel registry. */
export interface ConsoleRepairAbilityProfile extends ConsoleRepairAbility {
  readonly shuttleId: string;
  readonly shortName: string;
  readonly ownerRoleId: string;
  readonly ownerShipId: string;
}

const PROFILES: ReadonlyMap<string, ConsoleRepairAbilityProfile> = new Map(
  SHUTTLECRAFT.flatMap((shuttle) => {
    const ability = shuttle.consoleRepair;
    const ownerShipId = findConsoleRole(shuttle.captainRoleId)?.shipId;
    if (!ability) return [];
    if (!ownerShipId) throw new Error(`${shuttle.shortName} console repair needs a ship console owner.`);
    return [[shuttle.id, {
      ...ability, shuttleId: shuttle.id, shortName: shuttle.shortName,
      ownerRoleId: shuttle.captainRoleId, ownerShipId,
    }]];
  }),
);

export function consoleRepairAbilityFor(shuttleId: string): ConsoleRepairAbilityProfile | undefined {
  return PROFILES.get(shuttleId);
}

function requireProfile(shuttleId: string): ConsoleRepairAbilityProfile {
  const profile = PROFILES.get(shuttleId);
  if (!profile) throw new Error(`The ${shuttleId} shuttle has no console repair ability.`);
  return profile;
}

/** One console-repair choice; the command module adds the session and request id. */
export interface ConsoleRepairCommand {
  readonly systemIds: readonly string[];
  readonly expectedControlRevision: number;
  readonly expectedRepairRevision: number;
  readonly expectedCycle: number;
  readonly expectedHostShipId: string;
}

export interface ConsoleRepairResult {
  readonly status: 'committed' | 'replayed';
  readonly hostShipId: string;
  readonly systemIds: readonly string[];
  readonly materialsRemaining: number;
  readonly cycle: number;
  readonly repairRevision: number;
}

export interface ConsoleRepairStaleResult<ShuttleId extends string = string> {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly shuttleId: ShuttleId;
  readonly expectedHostShipId: string;
  readonly systemIds: readonly string[];
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
  readonly expectedRepairRevision: number;
  readonly currentRepairRevision: number;
  readonly expectedCycle: number;
  readonly currentCycle: number;
}

export type ConsoleRepairServiceResult<ShuttleId extends string = string> =
  | ConsoleRepairResult
  | ConsoleRepairStaleResult<ShuttleId>;

export interface ConsoleRepairAuthorityBinding {
  readonly sessionId: string;
  readonly uid: string;
  readonly role: string;
  readonly assignedRoleId: string | null | undefined;
  readonly activeConsoleRoleId: string | null | undefined;
  readonly fleetGroupId: string;
  readonly ownerUid: string;
  readonly expectedHostShipId: string;
  readonly expectedControlRevision: number;
  readonly expectedRepairRevision: number;
  readonly expectedCycle: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** The current repair revision of a craft's ledger, or null when it is unreadable. */
function repairLedgerRevision(
  profile: ConsoleRepairAbilityProfile,
  value: unknown,
  currentCycle: number | undefined,
): number | null {
  const withinCycle = (cycle: number) => !profile.rejectsFutureLedgerCycle ||
    (Number.isSafeInteger(currentCycle) && cycle <= (currentCycle as number));
  if (value === undefined) return 0;
  const member = memberConsoleRepairLedger(value);
  if (member) return withinCycle(member.cycle) ? member.revision : null;
  if (!isRecord(value) || Object.keys(value).some((key) => !['cycle', 'revision', 'hosts'].includes(key)) ||
      !Number.isSafeInteger(value.cycle) || (value.cycle as number) < 1 ||
      !isSafeCounter(value.revision) || (value.revision as number) < 1 ||
      !Array.isArray(value.hosts) || value.hosts.length < 1 ||
      value.hosts.length > profile.maxHostShipsPerCycle) return null;
  const seenShips = new Set<string>();
  for (const host of value.hosts) {
    if (!isRecord(host) || Object.keys(host).some((key) => !['shipId', 'systemIds'].includes(key)) ||
        typeof host.shipId !== 'string' || !host.shipId.trim() || seenShips.has(host.shipId) ||
        !Array.isArray(host.systemIds) || host.systemIds.length < 1 ||
        host.systemIds.length > profile.maxConsolesPerShip ||
        host.systemIds.some((id) => typeof id !== 'string' || !id.trim()) ||
        new Set(host.systemIds).size !== host.systemIds.length) return null;
    seenShips.add(host.shipId);
  }
  return withinCycle(value.cycle as number) ? value.revision as number : null;
}

function currentCraftDockings(
  session: GameSession,
  shuttleId: string,
): readonly { readonly shipId: string }[] | null {
  const raw = (session as unknown as Record<string, unknown>).shuttleDockings;
  if (!Array.isArray(raw) || raw.some((entry) => {
    if (!isRecord(entry)) return true;
    return typeof entry.shuttleId !== 'string' || !entry.shuttleId.trim() ||
      typeof entry.shipId !== 'string' || !entry.shipId.trim() ||
      typeof entry.dockedAt !== 'string' || !entry.dockedAt.trim() ||
      entry.inTransit === true || entry.transit === true || entry.status === 'in-transit' ||
      entry.state === 'in-transit' || entry.dockingState === 'in-transit';
  })) return null;
  return raw.filter((entry): entry is { readonly shuttleId: string; readonly shipId: string } =>
    isRecord(entry) && entry.shuttleId === shuttleId);
}

function hasLiveCoordination(session: GameSession): boolean {
  const cycle = session.currentTurn;
  const phase = turnPhaseState(session.turnPhase);
  if (!phase || !Number.isSafeInteger(cycle) || (cycle as number) < 1) return false;
  const deadline = Date.parse(phase.openAirspaceEndsAt);
  return session.phase === 'active' && phase.turn === cycle && phase.airspace.state === 'lifted' &&
    phase.timerPause === undefined && Number.isFinite(deadline) && sessionServerNow() < deadline;
}

/** The current projection, role, group, holder, and dock must still authorize this craft's repair. */
export function hasCurrentConsoleRepairAuthority(
  shuttleId: string,
  binding: ConsoleRepairAuthorityBinding,
): boolean {
  const profile = PROFILES.get(shuttleId);
  const current = useSessionStore.getState();
  const session = current.session as GameSession | undefined;
  const me = current.me;
  if (!profile || !session || !me || !hasFreshSessionAuthority()) return false;
  const { ownerRoleId, ownerShipId } = profile;
  const control = session.shuttleControl?.[shuttleId];
  const dockings = currentCraftDockings(session, shuttleId);
  const activeRoles = session.activeRoleIds;
  const activeVessels = session.activeVesselIds;
  const projection = session.playerDiscovery;
  const currentCycle = session.currentTurn;
  const ledgerRevision = repairLedgerRevision(profile, session[profile.ledger], currentCycle);
  const groupVessels = projection?.fleetGroupVesselIds;
  const onOwnerConsole = profile.operator !== 'owner-console' ||
    (me.assignedRoleId === ownerRoleId && me.activeConsoleRoleId === ownerRoleId);
  return session.id === binding.sessionId && me.sessionId === binding.sessionId &&
    me.uid === binding.uid && me.role === binding.role && me.role === 'player' &&
    me.assignedRoleId === binding.assignedRoleId &&
    me.activeConsoleRoleId === binding.activeConsoleRoleId && onOwnerConsole &&
    me.escapeState == null &&
    me.fleetGroupId === binding.fleetGroupId && typeof binding.fleetGroupId === 'string' &&
    binding.fleetGroupId.trim().length > 0 && session.phase === 'active' &&
    Array.isArray(activeRoles) && activeRoles.every((roleId) =>
      typeof roleId === 'string' && knownRoleIds.has(roleId)) &&
    activeRoles.includes(ownerRoleId) && Array.isArray(activeVessels) &&
    activeVessels.every((shipId) => typeof shipId === 'string') &&
    new Set(activeVessels).size === activeVessels.length && activeVessels.includes(ownerShipId) &&
    activeVessels.includes(binding.expectedHostShipId) &&
    projection?.groupId === binding.fleetGroupId && Array.isArray(groupVessels) &&
    groupVessels.every((shipId) => typeof shipId === 'string') &&
    groupVessels.includes(binding.expectedHostShipId) &&
    control?.shuttleId === shuttleId && control.ownerRoleId === ownerRoleId &&
    typeof control.ownerUid === 'string' && control.ownerUid.trim().length > 0 &&
    control.ownerUid === binding.ownerUid && control.holderUid === binding.uid &&
    isSafeCounter(control.revision) && control.revision >= binding.expectedControlRevision &&
    dockings !== null && dockings.length === 1 &&
    dockings[0]?.shipId === binding.expectedHostShipId && ledgerRevision !== null &&
    ledgerRevision >= binding.expectedRepairRevision &&
    Number.isSafeInteger(currentCycle) && (currentCycle as number) >= binding.expectedCycle &&
    hasLiveCoordination(session);
}

export function captureConsoleRepairAuthority(
  shuttleId: string,
  session: GameSession,
  me: Player,
  command: ConsoleRepairCommand,
): ConsoleRepairAuthorityBinding {
  const profile = requireProfile(shuttleId);
  const control = session.shuttleControl?.[shuttleId];
  const fleetGroupId = me.fleetGroupId;
  if (!control || typeof control.ownerUid !== 'string' || !control.ownerUid.trim() ||
      typeof fleetGroupId !== 'string' || !fleetGroupId.trim()) {
    throw new ClientGuardError(`The current ${profile.shortName} holder, place in the fleet, or dock is unavailable.`);
  }
  const binding: ConsoleRepairAuthorityBinding = {
    sessionId: session.id, uid: me.uid, role: me.role,
    assignedRoleId: me.assignedRoleId, activeConsoleRoleId: me.activeConsoleRoleId,
    fleetGroupId, ownerUid: control.ownerUid, expectedHostShipId: command.expectedHostShipId,
    expectedControlRevision: command.expectedControlRevision,
    expectedRepairRevision: command.expectedRepairRevision,
    expectedCycle: command.expectedCycle,
  };
  if (!hasCurrentConsoleRepairAuthority(shuttleId, binding)) throw new ClientGuardError(profile.authorityRefusal);
  return binding;
}

function parseStaleReply<ShuttleId extends string>(
  shuttleId: ShuttleId,
  value: unknown,
  { sessionId, requestId }: CommandRequest,
  command: ConsoleRepairCommand,
): ConsoleRepairStaleResult<ShuttleId> | undefined {
  if (!isRecord(value)) return undefined;
  const keys = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'expectedHostShipId', 'systemIds',
    'expectedControlRevision', 'currentControlRevision', 'expectedRepairRevision',
    'currentRepairRevision', 'expectedCycle', 'currentCycle',
  ];
  const expectedSystemIds = [...command.systemIds].sort();
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key)) ||
      value.status !== 'stale' || value.sessionId !== sessionId || value.requestId !== requestId ||
      value.shuttleId !== shuttleId || value.expectedHostShipId !== command.expectedHostShipId ||
      !Array.isArray(value.systemIds) || value.systemIds.length !== expectedSystemIds.length ||
      value.systemIds.some((id, index) => id !== expectedSystemIds[index]) ||
      value.expectedControlRevision !== command.expectedControlRevision ||
      value.expectedRepairRevision !== command.expectedRepairRevision ||
      value.expectedCycle !== command.expectedCycle ||
      !isSafeCounter(value.currentControlRevision) ||
      value.currentControlRevision < command.expectedControlRevision ||
      !isSafeCounter(value.currentRepairRevision) ||
      value.currentRepairRevision < command.expectedRepairRevision ||
      !Number.isSafeInteger(value.currentCycle) ||
      (value.currentCycle as number) < command.expectedCycle ||
      (value.currentControlRevision === command.expectedControlRevision &&
        value.currentRepairRevision === command.expectedRepairRevision &&
        value.currentCycle === command.expectedCycle)) return undefined;
  return value as unknown as ConsoleRepairStaleResult<ShuttleId>;
}

function parseCommittedReply<ShuttleId extends string>(
  shuttleId: ShuttleId,
  value: unknown,
  { sessionId, requestId }: CommandRequest,
  command: ConsoleRepairCommand,
): ConsoleRepairResult | undefined {
  const keys = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'hostShipId',
    'systemIds', 'materialsRemaining', 'cycle', 'repairRevision',
  ];
  const expectedSystemIds = [...command.systemIds].sort();
  if (!isRecord(value) || Object.keys(value).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(value, key)) ||
      (value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== sessionId || value.requestId !== requestId ||
      value.shuttleId !== shuttleId || value.hostShipId !== command.expectedHostShipId ||
      !Array.isArray(value.systemIds) || value.systemIds.length !== expectedSystemIds.length ||
      value.systemIds.some((id, index) => id !== expectedSystemIds[index]) ||
      !isSafeCounter(value.materialsRemaining) || value.cycle !== command.expectedCycle ||
      !Number.isSafeInteger(value.repairRevision) ||
      value.repairRevision !== command.expectedRepairRevision + 1) return undefined;
  return {
    status: value.status,
    hostShipId: value.hostShipId as string,
    systemIds: value.systemIds as string[],
    materialsRemaining: value.materialsRemaining as number,
    cycle: value.cycle as number,
    repairRevision: value.repairRevision as number,
  };
}

/**
 * One console repair on the craft's current docked host, sent through the
 * command module. It refuses, before sending, a selection or player that cannot
 * repair now, and accepts only a reply bound to this request while the same
 * holder still has authority (a stale reply included).
 */
export function consoleRepairAction<ShuttleId extends string>(
  shuttleId: ShuttleId,
  command: ConsoleRepairCommand,
): ActionSpec<ConsoleRepairServiceResult<ShuttleId>> {
  const profile = requireProfile(shuttleId);
  const name = profile.shortName;
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new ClientGuardError(`Reconnect before repairing consoles with ${name}.`);
  if (!isSafeCounter(command.expectedControlRevision) ||
      !Number.isSafeInteger(command.expectedRepairRevision) || command.expectedRepairRevision < 0 ||
      command.expectedRepairRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(command.expectedCycle) || command.expectedCycle < 1 ||
      !/^[\w-]{1,128}$/.test(command.expectedHostShipId) || command.systemIds.length < 1 ||
      command.systemIds.length > profile.maxConsolesPerShip ||
      command.systemIds.some((id) => !/^[\w-]{1,128}$/.test(id)) ||
      new Set(command.systemIds).size !== command.systemIds.length) {
    throw new ClientGuardError(`The ${name} repair selection is invalid. Refresh the console and try again.`);
  }
  const authority = captureConsoleRepairAuthority(shuttleId, session as GameSession, me, command);
  return {
    callable: profile.callable,
    payload: {
      systemIds: [...command.systemIds],
      expectedControlRevision: command.expectedControlRevision,
      expectedRepairRevision: command.expectedRepairRevision,
      expectedCycle: command.expectedCycle,
      expectedHostShipId: command.expectedHostShipId,
    },
    parseReply: (data, request) => {
      const reply = isRecord(data) && data.status === 'stale'
        ? parseStaleReply(shuttleId, data, request, command)
        : parseCommittedReply(shuttleId, data, request, command);
      return reply && hasCurrentConsoleRepairAuthority(shuttleId, authority) ? reply : undefined;
    },
  };
}
