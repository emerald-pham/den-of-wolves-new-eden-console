import type { GameSession, ShuttleDocking } from '@/types/game';
import type { ActionSpec, CommandRequest } from './commandClient';
import type { NormalizedCommandError } from './commandErrors';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';

export interface HighwallMiningReply {
  readonly status: 'committed' | 'replayed';
  readonly cycle: number;
  readonly revision: number;
  readonly operation: {
    readonly requestId: string;
    readonly resource: 'materials' | 'ore';
    readonly rolls: readonly number[];
    readonly amount: number;
  };
  readonly cargo: { readonly ore: number; readonly materials: number };
}

export interface HighwallMiningStaleReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly resource: 'materials' | 'ore';
  readonly expectedRevision: number;
  readonly currentRevision: number;
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
  readonly expectedCycle: number;
  readonly currentCycle: number;
  readonly hostShipId: string;
}

export type HighwallMiningResult = HighwallMiningReply | HighwallMiningStaleReply;

export interface HighwallMiningCommand {
  readonly resource: 'materials' | 'ore';
  readonly expectedRevision: number;
  readonly expectedControlRevision: number;
  readonly expectedCycle: number;
}

interface HighwallMiningAuthorityBinding {
  readonly sessionId: string;
  readonly uid: string;
  readonly role: string;
  readonly assignedRoleId: string | null | undefined;
  readonly activeConsoleRoleId: string | null | undefined;
  readonly fleetGroupId: string;
  readonly ownerRoleId: string;
  readonly ownerUid: string;
  readonly hostShipId: string;
  readonly expectedControlRevision: number;
  readonly expectedCycle: number;
}

export interface HighwallMiningExactRetry {
  readonly command: HighwallMiningCommand;
  readonly authority: HighwallMiningAuthorityBinding;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function isSafeCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key));
}

function highwallDocking(session: GameSession): ShuttleDocking | undefined {
  const dockings = session.shuttleDockings;
  if (!Array.isArray(dockings) || dockings.some((entry) =>
    !entry || typeof entry.shuttleId !== 'string' || typeof entry.shipId !== 'string' ||
    typeof entry.dockedAt !== 'string' || !entry.dockedAt.trim())) return undefined;
  const highwall = dockings.filter((entry) => entry.shuttleId === 'highwall');
  return highwall.length === 1 ? highwall[0] : undefined;
}

function captureAuthority(
  session: GameSession,
  expectedControlRevision: number,
  expectedCycle: number,
): HighwallMiningAuthorityBinding | undefined {
  const me = useSessionStore.getState().me;
  const control = session.shuttleControl?.highwall;
  const docking = highwallDocking(session);
  const groupId = me?.fleetGroupId;
  const activeRoleIds = session.activeRoleIds;
  const activeVesselIds = session.activeVesselIds;
  const discovery = session.playerDiscovery;
  if (!me || me.sessionId !== session.id || me.role !== 'player' || !me.uid ||
      typeof groupId !== 'string' || !groupId.trim() ||
      !Array.isArray(activeRoleIds) || !activeRoleIds.includes('icebreaker-miner') ||
      !Array.isArray(activeVesselIds) || !activeVesselIds.includes('icebreaker') ||
      !control || control.shuttleId !== 'highwall' || control.ownerRoleId !== 'icebreaker-miner' ||
      control.holderUid !== me.uid || !isSafeCounter(control.revision) ||
      control.revision !== expectedControlRevision || typeof control.ownerUid !== 'string' ||
      !control.ownerUid.trim() || !docking || !activeVesselIds.includes(docking.shipId) ||
      (discovery !== undefined && (discovery.groupId !== groupId ||
        (discovery.fleetGroupVesselIds !== undefined &&
          !discovery.fleetGroupVesselIds.includes(docking.shipId))))) {
    return undefined;
  }
  return {
    sessionId: session.id,
    uid: me.uid,
    role: me.role,
    assignedRoleId: me.assignedRoleId,
    activeConsoleRoleId: me.activeConsoleRoleId,
    fleetGroupId: groupId,
    ownerRoleId: control.ownerRoleId,
    ownerUid: control.ownerUid,
    hostShipId: docking.shipId,
    expectedControlRevision,
    expectedCycle,
  };
}

function currentAuthorityMatches(binding: HighwallMiningAuthorityBinding): boolean {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.highwall;
  const docking = session ? highwallDocking(session) : undefined;
  const activeRoleIds = session?.activeRoleIds;
  const activeVesselIds = session?.activeVesselIds;
  const discovery = session?.playerDiscovery;
  return hasFreshSessionAuthority() && session?.id === binding.sessionId &&
    me?.sessionId === binding.sessionId && me.uid === binding.uid && me.role === binding.role &&
    me.role === 'player' && me.assignedRoleId === binding.assignedRoleId &&
    me.activeConsoleRoleId === binding.activeConsoleRoleId &&
    me.fleetGroupId === binding.fleetGroupId &&
    session.phase === 'active' && Array.isArray(activeRoleIds) &&
    activeRoleIds.includes('icebreaker-miner') && Array.isArray(activeVesselIds) &&
    activeVesselIds.includes('icebreaker') && control?.shuttleId === 'highwall' &&
    control.ownerRoleId === binding.ownerRoleId && control.ownerRoleId === 'icebreaker-miner' &&
    control.ownerUid === binding.ownerUid && control.holderUid === binding.uid &&
    isSafeCounter(control.revision) && control.revision >= binding.expectedControlRevision &&
    docking?.shipId === binding.hostShipId && activeVesselIds.includes(binding.hostShipId) &&
    (discovery === undefined || (discovery.groupId === binding.fleetGroupId &&
      (discovery.fleetGroupVesselIds === undefined ||
        discovery.fleetGroupVesselIds.includes(binding.hostShipId)))) &&
    isSafeCounter(session.currentTurn) && session.currentTurn >= binding.expectedCycle;
}

/** A failure whose commit is unknown, so the exact request (same request id) may be retried. */
export function isUncertainHighwallMiningError(error: NormalizedCommandError): boolean {
  return ['cancelled', 'deadline-exceeded', 'internal', 'unknown', 'unavailable'].includes(error.code);
}

function parseReply(
  value: unknown,
  attempt: HighwallMiningExactRetry,
  request: CommandRequest,
): HighwallMiningResult | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  const { command, authority } = attempt;
  if (raw.status === 'stale') {
    const staleKeys = [
      'status', 'sessionId', 'requestId', 'resource', 'expectedRevision', 'currentRevision',
      'expectedControlRevision', 'currentControlRevision', 'expectedCycle', 'currentCycle', 'hostShipId',
    ];
    if (!exactKeys(raw, staleKeys) || raw.sessionId !== request.sessionId ||
        raw.sessionId !== authority.sessionId ||
        raw.requestId !== request.requestId || raw.resource !== command.resource ||
        raw.expectedRevision !== command.expectedRevision ||
        raw.expectedControlRevision !== command.expectedControlRevision ||
        raw.expectedCycle !== command.expectedCycle || raw.hostShipId !== authority.hostShipId ||
        !isSafeCounter(raw.currentRevision) || raw.currentRevision < command.expectedRevision ||
        !isSafeCounter(raw.currentControlRevision) ||
        raw.currentControlRevision < command.expectedControlRevision ||
        !Number.isSafeInteger(raw.currentCycle) || (raw.currentCycle as number) < command.expectedCycle ||
        (raw.currentRevision === command.expectedRevision &&
          raw.currentControlRevision === command.expectedControlRevision &&
          raw.currentCycle === command.expectedCycle)) {
      return undefined;
    }
    return value as HighwallMiningStaleReply;
  }

  const operation = record(raw.operation);
  const cargo = record(raw.cargo);
  const resource = operation?.resource;
  const rolls = operation?.rolls;
  if ((raw.status !== 'committed' && raw.status !== 'replayed') ||
      raw.sessionId !== request.sessionId || raw.sessionId !== authority.sessionId ||
      raw.requestId !== request.requestId ||
      !Number.isSafeInteger(raw.cycle) || raw.cycle !== command.expectedCycle ||
      !Number.isSafeInteger(raw.revision) || raw.revision !== command.expectedRevision + 1 ||
      !operation || operation.requestId !== request.requestId ||
      resource !== command.resource || !Array.isArray(rolls) ||
      rolls.length !== (resource === 'materials' ? 1 : 3) ||
      rolls.some((roll) => !Number.isSafeInteger(roll) || (roll as number) < 1 || (roll as number) > 6) ||
      !Number.isSafeInteger(operation.amount) ||
      operation.amount !== rolls.reduce((sum, roll) => sum + (roll as number), 0) ||
      !cargo || !Number.isSafeInteger(cargo.ore) || (cargo.ore as number) < 0 ||
      !Number.isSafeInteger(cargo.materials) || (cargo.materials as number) < 0) {
    return undefined;
  }
  return value as HighwallMiningReply;
}

function validCommand(command: HighwallMiningCommand): boolean {
  return (command.resource === 'materials' || command.resource === 'ore') &&
    isSafeCounter(command.expectedRevision) && isSafeCounter(command.expectedControlRevision) &&
    Number.isSafeInteger(command.expectedCycle) && command.expectedCycle >= 1;
}

/**
 * Bind one mining choice to the current holder authority, or return nothing
 * when the holder, role, fleet group, dock, revision or live snapshot is not current.
 */
export function captureHighwallMiningAttempt(
  resource: 'materials' | 'ore',
  expectedRevision: number,
  expectedControlRevision: number,
  expectedCycle: number,
): HighwallMiningExactRetry | undefined {
  const { session } = useSessionStore.getState();
  if (!session || !hasFreshSessionAuthority()) return undefined;
  const authority = captureAuthority(session, expectedControlRevision, expectedCycle);
  if (!authority) return undefined;
  const attempt = { command: { resource, expectedRevision, expectedControlRevision, expectedCycle }, authority };
  return canRetryHighwallMiningExactly(attempt) ? attempt : undefined;
}

/** One Highwall mining operation, sent through the command module. Resending the same attempt retries it exactly. */
export function highwallMiningAction(attempt: HighwallMiningExactRetry): ActionSpec<HighwallMiningResult> {
  const { command } = attempt;
  const payload = {
    resource: command.resource,
    expectedRevision: command.expectedRevision,
    expectedControlRevision: command.expectedControlRevision,
    expectedCycle: command.expectedCycle,
  };
  return {
    callable: 'runHighwallMining',
    payload,
    retryIdentity: JSON.stringify(payload),
    offline: 'fail-fast',
    // A reply that returns after the holder authority changed is not applied.
    parseReply: (data, request) => currentAuthorityMatches(attempt.authority)
      ? parseReply(data, attempt, request) : undefined,
  };
}

export function canRetryHighwallMiningExactly(attempt: HighwallMiningExactRetry): boolean {
  return validCommand(attempt.command) && currentAuthorityMatches(attempt.authority);
}
