import type { ActionSpec, CommandRequest } from './commandClient';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import { parseAllyRepairLedger } from './allyRepairLedger';
import type { GameSession, Player } from '@/types/game';
import { sessionServerNow } from './useServerClock';

const ALLY_UNION_ROLE_ID = 'joint-engineering-shepherd-icebreaker';
const ALLY_HOST_IDS = new Set(['shepherd', 'icebreaker']);

/** One Ally repair choice; the command module adds the session and request id. */
export interface AllyRepairCommand {
  readonly systemIds: readonly string[];
  readonly expectedControlRevision: number;
  readonly expectedRepairRevision: number;
  readonly expectedCycle: number;
  readonly expectedHostShipId: string;
}

export interface AllyRepairResult {
  readonly status: 'committed' | 'replayed';
  readonly hostShipId: string;
  readonly systemIds: readonly string[];
  readonly materialsRemaining: number;
  readonly cycle: number;
  readonly repairRevision: number;
}

export interface AllyRepairStaleResult {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly shuttleId: 'ally';
  readonly expectedHostShipId: string;
  readonly systemIds: readonly string[];
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
  readonly expectedRepairRevision: number;
  readonly currentRepairRevision: number;
  readonly expectedCycle: number;
  readonly currentCycle: number;
}

export type AllyRepairServiceResult = AllyRepairResult | AllyRepairStaleResult;

export interface AllyRepairAuthorityBinding {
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

function currentAllyDockings(session: GameSession): readonly { shuttleId: string; shipId: string }[] {
  const raw = session.shuttleDockings as unknown;
  if (!Array.isArray(raw) || raw.some((value) => {
    if (!isRecord(value)) return true;
    return typeof value.shuttleId !== 'string' || !value.shuttleId.trim() ||
      typeof value.shipId !== 'string' || !value.shipId.trim() ||
      typeof value.dockedAt !== 'string' || !value.dockedAt.trim() ||
      value.inTransit === true || value.transit === true || value.status === 'in-transit' ||
      value.state === 'in-transit' || value.dockingState === 'in-transit';
  })) return [];
  return raw.filter((value): value is { shuttleId: string; shipId: string } =>
    isRecord(value) && typeof value.shuttleId === 'string' && typeof value.shipId === 'string' &&
    value.shuttleId === 'ally');
}

function hasLiveCoordination(session: GameSession): boolean {
  const cycle = session.currentTurn;
  const phase = session.turnPhase;
  const deadlineValue = phase?.openAirspaceEndsAt;
  if (typeof deadlineValue !== 'string') return false;
  const deadline = Date.parse(deadlineValue);
  return session.phase === 'active' && Number.isSafeInteger(cycle) && (cycle as number) >= 1 &&
    phase?.turn === cycle && phase?.airspace?.state === 'lifted' && phase?.timerPause === undefined &&
    Number.isFinite(deadline) && sessionServerNow() < deadline;
}

/** Recheck current session, holder, fleet group and dock after every async result. */
export function hasCurrentAllyHolderAuthority(
  binding: AllyRepairAuthorityBinding,
  requireCoordination: boolean,
): boolean {
  const current = useSessionStore.getState();
  const session = current.session as GameSession | undefined;
  const me = current.me;
  const control = session?.shuttleControl?.ally;
  const dockings = session ? currentAllyDockings(session) : [];
  const currentCycle = session?.currentTurn;
  const ledger = session ? parseAllyRepairLedger(session.allyRepairs) : null;
  const activeRoles = session?.activeRoleIds;
  const activeVessels = session?.activeVesselIds;
  return hasFreshSessionAuthority() && session?.id === binding.sessionId &&
    me?.sessionId === binding.sessionId && me.uid === binding.uid && me.role === binding.role &&
    me.role === 'player' && me.assignedRoleId === binding.assignedRoleId &&
    me.assignedRoleId === ALLY_UNION_ROLE_ID && me.activeConsoleRoleId === binding.activeConsoleRoleId &&
    me.activeConsoleRoleId === ALLY_UNION_ROLE_ID && me.escapeState == null &&
    me.fleetGroupId === binding.fleetGroupId && typeof binding.fleetGroupId === 'string' &&
    binding.fleetGroupId.trim().length > 0 && session.phase === 'active' &&
    Array.isArray(activeRoles) && activeRoles.every((roleId) => typeof roleId === 'string') &&
    activeRoles.includes(ALLY_UNION_ROLE_ID) && Array.isArray(activeVessels) &&
    activeVessels.every((shipId) => typeof shipId === 'string') &&
    [...ALLY_HOST_IDS].every((shipId) => activeVessels.includes(shipId)) &&
    ALLY_HOST_IDS.has(binding.expectedHostShipId) &&
    control?.shuttleId === 'ally' && control.ownerRoleId === ALLY_UNION_ROLE_ID &&
    typeof control.ownerUid === 'string' && control.ownerUid.trim().length > 0 &&
    control.ownerUid === binding.ownerUid && control.holderUid === binding.uid &&
    isSafeCounter(control.revision) && control.revision >= binding.expectedControlRevision &&
    dockings.length === 1 && dockings[0]?.shipId === binding.expectedHostShipId &&
    activeVessels.includes(binding.expectedHostShipId) &&
    Number.isSafeInteger(currentCycle) && (currentCycle as number) >= binding.expectedCycle &&
    ledger !== null && ledger.revision >= binding.expectedRepairRevision &&
    (!requireCoordination || hasLiveCoordination(session));
}

function captureAuthorityBinding(
  session: GameSession,
  me: Player,
  command: AllyRepairCommand,
): AllyRepairAuthorityBinding {
  const control = session.shuttleControl?.ally;
  const fleetGroupId = me.fleetGroupId;
  if (!control || typeof control.ownerUid !== 'string' || !control.ownerUid.trim() ||
      typeof fleetGroupId !== 'string' || !fleetGroupId.trim()) {
    throw new Error('The current Ally holder, place in the fleet, or dock is unavailable.');
  }
  const binding: AllyRepairAuthorityBinding = {
    sessionId: session.id, uid: me.uid, role: me.role,
    assignedRoleId: me.assignedRoleId, activeConsoleRoleId: me.activeConsoleRoleId,
    fleetGroupId, ownerUid: control.ownerUid, expectedHostShipId: command.expectedHostShipId,
    expectedControlRevision: command.expectedControlRevision,
    expectedRepairRevision: command.expectedRepairRevision, expectedCycle: command.expectedCycle,
  };
  if (!hasCurrentAllyHolderAuthority(binding, true)) {
    throw new Error('Only the current Joint Engineering Union Ally holder at its dock may repair during Coordination.');
  }
  return binding;
}

function isBoundStaleResult(
  value: unknown,
  { sessionId, requestId }: CommandRequest,
  command: AllyRepairCommand,
): value is AllyRepairStaleResult {
  if (!isRecord(value)) return false;
  const fields = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'expectedHostShipId', 'systemIds',
    'expectedControlRevision', 'currentControlRevision', 'expectedRepairRevision',
    'currentRepairRevision', 'expectedCycle', 'currentCycle',
  ];
  const expectedSystemIds = [...command.systemIds].sort();
  return Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key)) &&
    value.status === 'stale' && value.sessionId === sessionId && value.requestId === requestId &&
    value.shuttleId === 'ally' && value.expectedHostShipId === command.expectedHostShipId &&
    Array.isArray(value.systemIds) && value.systemIds.length === expectedSystemIds.length &&
    value.systemIds.every((id, index) => id === expectedSystemIds[index]) &&
    value.expectedControlRevision === command.expectedControlRevision &&
    value.expectedRepairRevision === command.expectedRepairRevision &&
    value.expectedCycle === command.expectedCycle &&
    isSafeCounter(value.currentControlRevision) &&
    value.currentControlRevision >= command.expectedControlRevision &&
    isSafeCounter(value.currentRepairRevision) &&
    value.currentRepairRevision >= command.expectedRepairRevision &&
    Number.isSafeInteger(value.currentCycle) &&
    (value.currentCycle as number) >= command.expectedCycle &&
    (value.currentControlRevision > command.expectedControlRevision ||
      value.currentRepairRevision > command.expectedRepairRevision);
}

function parseCommittedResult(
  result: unknown,
  { sessionId, requestId }: CommandRequest,
  command: AllyRepairCommand,
): AllyRepairResult | undefined {
  const expectedSystemIds = [...command.systemIds].sort();
  if (!isRecord(result)) return undefined;
  const fields = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'hostShipId',
    'systemIds', 'materialsRemaining', 'cycle', 'repairRevision',
  ];
  if (Object.keys(result).length !== fields.length || fields.some((key) => !Object.hasOwn(result, key)) ||
      (result.status !== 'committed' && result.status !== 'replayed') ||
      result.sessionId !== sessionId || result.requestId !== requestId ||
      result.shuttleId !== 'ally' || result.hostShipId !== command.expectedHostShipId ||
      !Array.isArray(result.systemIds) || result.systemIds.length !== expectedSystemIds.length ||
      result.systemIds.some((id, index) => id !== expectedSystemIds[index]) ||
      !isSafeCounter(result.materialsRemaining) || result.cycle !== command.expectedCycle ||
      !Number.isSafeInteger(result.repairRevision) ||
      result.repairRevision !== command.expectedRepairRevision + 1) {
    return undefined;
  }
  return {
    status: result.status,
    hostShipId: result.hostShipId as string,
    systemIds: result.systemIds as string[],
    materialsRemaining: result.materialsRemaining as number,
    cycle: result.cycle as number,
    repairRevision: result.repairRevision as number,
  };
}

/**
 * One Ally console repair, sent through the command module. It refuses, before
 * sending, a selection or player that cannot repair now, and accepts only a
 * reply bound to this request while the same holder still has authority.
 */
export function allyRepairAction(command: AllyRepairCommand): ActionSpec<AllyRepairServiceResult> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new Error('Reconnect before repairing consoles with Ally.');
  if (!isSafeCounter(command.expectedControlRevision) ||
      !Number.isSafeInteger(command.expectedRepairRevision) || command.expectedRepairRevision < 0 ||
      command.expectedRepairRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(command.expectedCycle) || command.expectedCycle < 1 ||
      !ALLY_HOST_IDS.has(command.expectedHostShipId) || command.systemIds.length < 1 ||
      command.systemIds.length > 2 ||
      command.systemIds.some((id) => !/^[\w-]{1,128}$/.test(id)) ||
      new Set(command.systemIds).size !== command.systemIds.length) {
    throw new Error('The Ally repair selection is invalid. Refresh the console and try again.');
  }
  const binding = captureAuthorityBinding(session as GameSession, me, command);
  return {
    callable: 'repairConsolesFromAlly',
    payload: {
      systemIds: [...command.systemIds],
      expectedControlRevision: command.expectedControlRevision,
      expectedRepairRevision: command.expectedRepairRevision,
      expectedCycle: command.expectedCycle,
      expectedHostShipId: command.expectedHostShipId,
    },
    parseReply: (data, request) => {
      if (isRecord(data) && data.status === 'stale') {
        return isBoundStaleResult(data, request, command) && hasCurrentAllyHolderAuthority(binding, true)
          ? data : undefined;
      }
      return hasCurrentAllyHolderAuthority(binding, false)
        ? parseCommittedResult(data, request, command) : undefined;
    },
  };
}
