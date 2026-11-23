import { ClientGuardError } from './clientGuardError';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';
import { findShip } from '@/data/ships';
import { SERVICE_SHUTTLE_IDS } from '@/data/serviceShuttleRecharge';
import { turnPhaseState } from './turnPhase';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import type { ActionSpec, CommandRequest } from './commandClient';

/** One recharge choice; the command module adds the session and request id. */
export interface ServiceShuttleRechargeCommand {
  readonly shuttleId: string;
  readonly consoleId: string;
  readonly expectedControlRevision: number;
  readonly expectedMaintenanceRevision: number;
  readonly expectedCycle: number;
  readonly expectedHostShipId: string;
  readonly productionScrap?: boolean;
  readonly productionOreAmount?: number;
}

export interface ServiceShuttleRechargeCommittedResult {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly shuttleId: string;
  readonly hostShipId: string;
  readonly consoleId: string;
  readonly cycle: number;
  readonly maintenanceRevision: number;
  readonly rechargeRevision: number;
  readonly immediate: boolean;
  readonly message: string;
}

export interface ServiceShuttleRechargeStaleResult {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly actorUid: string;
  readonly shuttleId: string;
  readonly expectedHostShipId: string;
  readonly hostShipId: string;
  readonly consoleId: string;
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
  readonly expectedMaintenanceRevision: number;
  readonly currentMaintenanceRevision: number;
  readonly expectedCycle: number;
  readonly currentCycle: number;
  readonly productionScrap: boolean | null;
  readonly productionOreAmount: number | null;
}

export type ServiceShuttleRechargeResult =
  | ServiceShuttleRechargeCommittedResult
  | ServiceShuttleRechargeStaleResult;

export interface ServiceShuttleRechargeAuthorityBinding {
  readonly sessionId: string;
  readonly uid: string;
  readonly role: string;
  readonly assignedRoleId: string | null | undefined;
  readonly activeConsoleRoleId: string | null | undefined;
  readonly fleetGroupId: string;
  readonly shuttleId: string;
  readonly ownerRoleId: string;
  readonly ownerUid: string;
  readonly hostShipId: string;
  readonly expectedControlRevision: number;
  readonly expectedMaintenanceRevision: number;
  readonly expectedCycle: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function currentDockedHost(session: GameSession, shuttleId: string): string | undefined {
  const raw = (session as unknown as Record<string, unknown>).shuttleDockings;
  if (!Array.isArray(raw)) return undefined;
  const matches = raw.filter((entry) => isRecord(entry) && entry.shuttleId === shuttleId);
  if (matches.length !== 1) return undefined;
  const docking = matches[0];
  if (!isRecord(docking) || typeof docking.shipId !== 'string' ||
      typeof docking.dockedAt !== 'string' || docking.dockedAt.trim().length === 0 ||
      docking.inTransit === true || docking.transit === true || docking.status === 'in-transit' ||
      docking.state === 'in-transit' || docking.dockingState === 'in-transit') return undefined;
  return docking.shipId;
}

function hasCurrentCoordination(session: GameSession, expectedCycle: number): boolean {
  const cycle = session.currentTurn;
  const phase = turnPhaseState(session.turnPhase);
  return session.phase === 'active' && Number.isSafeInteger(cycle) &&
    cycle === expectedCycle && phase !== undefined && phase.turn === cycle &&
    phase.airspace.state === 'lifted' && phase.timerPause === undefined;
}

export function hasCurrentServiceShuttleRechargeAuthority(
  binding: ServiceShuttleRechargeAuthorityBinding,
): boolean {
  const current = useSessionStore.getState();
  const session = current.session;
  const me = current.me;
  if (!session || !me || !hasFreshSessionAuthority() ||
      !SERVICE_SHUTTLE_IDS.includes(binding.shuttleId as typeof SERVICE_SHUTTLE_IDS[number])) return false;
  const control = session.shuttleControl?.[binding.shuttleId];
  const docking = currentDockedHost(session, binding.shuttleId);
  const maintenance = session.maintenanceCycles?.[binding.hostShipId];
  return session.id === binding.sessionId && me.sessionId === binding.sessionId &&
    me.uid === binding.uid && me.role === binding.role && me.role === 'player' &&
    me.assignedRoleId === binding.assignedRoleId && me.activeConsoleRoleId === binding.activeConsoleRoleId &&
    me.fleetGroupId === binding.fleetGroupId && me.fleetGroupId.trim().length > 0 &&
    Array.isArray(session.activeVesselIds) && session.activeVesselIds.includes(binding.hostShipId) &&
    session.currentTurn === binding.expectedCycle &&
    maintenance?.turn === binding.expectedCycle &&
    isCounter(maintenance?.revision) && maintenance.revision >= binding.expectedMaintenanceRevision &&
    control?.shuttleId === binding.shuttleId && control.ownerRoleId === binding.ownerRoleId &&
    control.ownerUid === binding.ownerUid && control.holderUid === binding.uid &&
    isCounter(control.revision) && control.revision >= binding.expectedControlRevision &&
    docking === binding.hostShipId && session.shuttleFuelled?.[binding.shuttleId] === true &&
    hasCurrentCoordination(session, binding.expectedCycle);
}

export function hasCurrentServiceShuttleRechargeReplayAuthority(
  binding: ServiceShuttleRechargeAuthorityBinding,
): boolean {
  const current = useSessionStore.getState();
  const session = current.session;
  const me = current.me;
  if (!session || !me || !hasFreshSessionAuthority() || session.phase !== 'active' ||
      !SERVICE_SHUTTLE_IDS.includes(binding.shuttleId as typeof SERVICE_SHUTTLE_IDS[number])) return false;
  const control = session.shuttleControl?.[binding.shuttleId];
  const docking = currentDockedHost(session, binding.shuttleId);
  const maintenance = session.maintenanceCycles?.[binding.hostShipId];
  return session.id === binding.sessionId && me.sessionId === binding.sessionId &&
    me.uid === binding.uid && me.role === binding.role && me.role === 'player' &&
    me.assignedRoleId === binding.assignedRoleId && me.activeConsoleRoleId === binding.activeConsoleRoleId &&
    me.fleetGroupId === binding.fleetGroupId && me.fleetGroupId.trim().length > 0 &&
    Array.isArray(session.activeVesselIds) && session.activeVesselIds.includes(binding.hostShipId) &&
    Number.isSafeInteger(session.currentTurn) && (session.currentTurn as number) >= binding.expectedCycle &&
    Number.isSafeInteger(maintenance?.turn) && (maintenance?.turn as number) >= binding.expectedCycle &&
    isCounter(maintenance?.revision) && maintenance.revision >= binding.expectedMaintenanceRevision &&
    control?.shuttleId === binding.shuttleId && control.ownerRoleId === binding.ownerRoleId &&
    control.ownerUid === binding.ownerUid && control.holderUid === binding.uid &&
    isCounter(control.revision) && control.revision >= binding.expectedControlRevision &&
    docking === binding.hostShipId;
}

export function captureServiceShuttleRechargeAuthority(
  session: GameSession,
  me: Player,
  command: ServiceShuttleRechargeCommand,
): ServiceShuttleRechargeAuthorityBinding {
  const control = session.shuttleControl?.[command.shuttleId];
  const maintenance = session.maintenanceCycles?.[command.expectedHostShipId];
  const fleetGroupId = me.fleetGroupId;
  if (!SERVICE_SHUTTLE_IDS.includes(command.shuttleId as typeof SERVICE_SHUTTLE_IDS[number]) ||
      !control || !maintenance || typeof control.ownerRoleId !== 'string' ||
      typeof control.ownerUid !== 'string' || !control.ownerUid.trim() ||
      typeof fleetGroupId !== 'string' || !fleetGroupId.trim()) {
    throw new ClientGuardError('The current service-shuttle holder, host, or fleet group is unavailable.');
  }
  const binding: ServiceShuttleRechargeAuthorityBinding = {
    sessionId: session.id, uid: me.uid, role: me.role,
    assignedRoleId: me.assignedRoleId, activeConsoleRoleId: me.activeConsoleRoleId,
    fleetGroupId, shuttleId: command.shuttleId, ownerRoleId: control.ownerRoleId,
    ownerUid: control.ownerUid, hostShipId: command.expectedHostShipId,
    expectedControlRevision: command.expectedControlRevision,
    expectedMaintenanceRevision: command.expectedMaintenanceRevision,
    expectedCycle: command.expectedCycle,
  };
  const docking = currentDockedHost(session, command.shuttleId);
  if (!hasFreshSessionAuthority() || me.role !== 'player' || me.sessionId !== session.id ||
      docking !== command.expectedHostShipId || !findShip(command.expectedHostShipId) ||
      control.holderUid !== me.uid || control.revision !== command.expectedControlRevision ||
      maintenance.turn !== command.expectedCycle ||
      maintenance.revision !== command.expectedMaintenanceRevision || !maintenance.completedAt ||
      session.currentTurn !== command.expectedCycle ||
      !hasCurrentCoordination(session, command.expectedCycle) ||
      session.shuttleFuelled?.[command.shuttleId] !== true ||
      !hasCurrentServiceShuttleRechargeAuthority(binding)) {
    throw new ClientGuardError('Refresh the live service-shuttle holder, dock, fuel, and Coordination state before recharging.');
  }
  return binding;
}

function parseStaleReply(
  value: unknown,
  request: CommandRequest,
  uid: string,
  command: ServiceShuttleRechargeCommand,
): ServiceShuttleRechargeStaleResult | undefined {
  if (!isRecord(value)) return undefined;
  const keys = [
    'status', 'sessionId', 'requestId', 'actorUid', 'shuttleId', 'expectedHostShipId',
    'hostShipId', 'consoleId', 'expectedControlRevision', 'currentControlRevision',
    'expectedMaintenanceRevision', 'currentMaintenanceRevision', 'expectedCycle', 'currentCycle',
    'productionScrap', 'productionOreAmount',
  ];
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key)) ||
      value.status !== 'stale' || value.sessionId !== request.sessionId || value.requestId !== request.requestId ||
      value.actorUid !== uid || value.shuttleId !== command.shuttleId ||
      value.expectedHostShipId !== command.expectedHostShipId || value.hostShipId !== command.expectedHostShipId ||
      value.consoleId !== command.consoleId ||
      value.expectedControlRevision !== command.expectedControlRevision ||
      value.expectedMaintenanceRevision !== command.expectedMaintenanceRevision ||
      value.expectedCycle !== command.expectedCycle ||
      value.productionScrap !== (command.productionScrap ?? null) ||
      value.productionOreAmount !== (command.productionOreAmount ?? null) ||
      !isCounter(value.currentControlRevision) || value.currentControlRevision < command.expectedControlRevision ||
      !isCounter(value.currentMaintenanceRevision) || value.currentMaintenanceRevision < command.expectedMaintenanceRevision ||
      value.currentCycle !== command.expectedCycle ||
      (value.currentControlRevision === command.expectedControlRevision &&
        value.currentMaintenanceRevision === command.expectedMaintenanceRevision &&
        value.currentCycle === command.expectedCycle)) return undefined;
  return value as unknown as ServiceShuttleRechargeStaleResult;
}

function parseCommittedReply(
  value: unknown,
  request: CommandRequest,
  command: ServiceShuttleRechargeCommand,
): ServiceShuttleRechargeCommittedResult | undefined {
  if (!isRecord(value)) return undefined;
  const keys = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'hostShipId', 'consoleId', 'cycle',
    'maintenanceRevision', 'rechargeRevision', 'immediate', 'message',
  ];
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key)) ||
      (value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== request.sessionId || value.requestId !== request.requestId ||
      value.shuttleId !== command.shuttleId || value.hostShipId !== command.expectedHostShipId ||
      value.consoleId !== command.consoleId || value.cycle !== command.expectedCycle ||
      !isCounter(value.maintenanceRevision) || value.maintenanceRevision <= command.expectedMaintenanceRevision ||
      !isCounter(value.rechargeRevision) || value.rechargeRevision < 1 ||
      typeof value.immediate !== 'boolean' || typeof value.message !== 'string') return undefined;
  return value as unknown as ServiceShuttleRechargeCommittedResult;
}

/**
 * One holder recharge of a host console, sent through the command module.
 * The binding is the holder authority captured when the choice was made; a
 * stale reply must name that holder. Sending the same command again while its
 * outcome is unknown reuses the request id, so the server returns the original
 * receipt even after Coordination has advanced.
 */
export function serviceShuttleRechargeAction(
  command: ServiceShuttleRechargeCommand,
  binding: ServiceShuttleRechargeAuthorityBinding,
): ActionSpec<ServiceShuttleRechargeResult> {
  return {
    callable: 'rechargeHostConsoleFromShuttle',
    payload: {
      shuttleId: command.shuttleId,
      consoleId: command.consoleId,
      expectedControlRevision: command.expectedControlRevision,
      expectedMaintenanceRevision: command.expectedMaintenanceRevision,
      expectedCycle: command.expectedCycle,
      expectedHostShipId: command.expectedHostShipId,
      ...(command.productionScrap !== undefined ? { productionScrap: command.productionScrap } : {}),
      ...(command.productionOreAmount !== undefined ? { productionOreAmount: command.productionOreAmount } : {}),
    },
    retryIdentity: JSON.stringify([
      command.shuttleId, command.consoleId, command.expectedControlRevision, command.expectedMaintenanceRevision,
      command.expectedCycle, command.expectedHostShipId, command.productionScrap ?? null,
      command.productionOreAmount ?? null,
    ]),
    offline: 'fail-fast',
    parseReply: (data, request) => isRecord(data) && data.status === 'stale'
      ? parseStaleReply(data, request, binding.uid, command)
      : parseCommittedReply(data, request, command),
  };
}
