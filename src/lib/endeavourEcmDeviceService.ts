import type { ActionSpec, CommandRequest, ReadSpec } from './commandClient';
import { ClientGuardError } from './clientGuardError';
import {
  captureSessionAuthority,
  hasFreshSessionAuthority,
  isCurrentSessionAuthority,
} from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';

export type EndeavourEcmDeviceState =
  | Readonly<{ status: 'ready'; revision: 0 }>
  | Readonly<{
      status: 'used';
      revision: 1;
      ownerGroupId: string;
      pursuitBefore: number;
      pursuitAfter: number;
    }>;

export interface EndeavourEcmDeviceWorkspace {
  readonly status: 'ready';
  readonly sessionId: string;
  readonly cycle: number;
  readonly controlRevision: number;
  readonly researchComplete: boolean;
  readonly device: EndeavourEcmDeviceState;
  readonly pursuit: Readonly<{ groupId: string; current: number }>;
}

/** The observed revisions one activation is bound to; the command module adds the request id. */
export interface EndeavourEcmDeviceAttempt {
  readonly sessionId: string;
  readonly expectedControlRevision: number;
  readonly expectedDeviceRevision: number;
  readonly expectedCycle: number;
}

export interface EndeavourEcmDeviceReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cycle: number;
  readonly deviceRevision: 1;
  readonly ownerGroupId: string;
  readonly pursuitBefore: number;
  readonly pursuitAfter: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => keys.includes(key));
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPursuitValue(value: unknown): value is number {
  return isCounter(value) && value <= 10;
}

function isGroupId(value: unknown): value is string {
  return typeof value === 'string' && /^fleet-[1-9][0-9]*$/.test(value);
}

function parseDeviceState(value: unknown): EndeavourEcmDeviceState | null {
  if (!isRecord(value)) return null;
  if (value.status === 'ready') {
    return hasExactKeys(value, ['status', 'revision']) && value.revision === 0
      ? { status: 'ready', revision: 0 }
      : null;
  }
  if (value.status !== 'used' || !hasExactKeys(value, [
    'status', 'revision', 'ownerGroupId', 'pursuitBefore', 'pursuitAfter',
  ]) || value.revision !== 1 || !isGroupId(value.ownerGroupId) ||
      !isPursuitValue(value.pursuitBefore) || !isPursuitValue(value.pursuitAfter) ||
      value.pursuitAfter !== Math.max(0, value.pursuitBefore - 3)) return null;
  return {
    status: 'used', revision: 1, ownerGroupId: value.ownerGroupId,
    pursuitBefore: value.pursuitBefore, pursuitAfter: value.pursuitAfter,
  };
}

export function parseEndeavourEcmDeviceWorkspace(
  value: unknown,
  expectedSessionId: string,
): EndeavourEcmDeviceWorkspace | null {
  if (!isRecord(value) || !hasExactKeys(value, [
    'status', 'sessionId', 'cycle', 'controlRevision', 'researchComplete', 'device', 'pursuit',
  ]) || value.status !== 'ready' || value.sessionId !== expectedSessionId ||
      !isCounter(value.cycle) || value.cycle < 1 || !isCounter(value.controlRevision) ||
      typeof value.researchComplete !== 'boolean' || !isRecord(value.pursuit) ||
      !hasExactKeys(value.pursuit, ['groupId', 'current']) || !isGroupId(value.pursuit.groupId) ||
      !isPursuitValue(value.pursuit.current)) return null;
  const device = parseDeviceState(value.device);
  if (!device || (device.status === 'used' && !value.researchComplete)) return null;
  return {
    status: 'ready', sessionId: expectedSessionId, cycle: value.cycle,
    controlRevision: value.controlRevision, researchComplete: value.researchComplete,
    device, pursuit: { groupId: value.pursuit.groupId, current: value.pursuit.current },
  };
}

export function parseEndeavourEcmDeviceReply(
  value: unknown,
  attempt: EndeavourEcmDeviceAttempt & CommandRequest,
): EndeavourEcmDeviceReply | null {
  if (!isRecord(value) || !hasExactKeys(value, [
    'status', 'sessionId', 'requestId', 'cycle', 'deviceRevision',
    'ownerGroupId', 'pursuitBefore', 'pursuitAfter',
  ]) || (value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== attempt.sessionId || value.requestId !== attempt.requestId ||
      value.cycle !== attempt.expectedCycle || attempt.expectedDeviceRevision !== 0 || value.deviceRevision !== 1 ||
      !isGroupId(value.ownerGroupId) || !isPursuitValue(value.pursuitBefore) ||
      !isPursuitValue(value.pursuitAfter) || value.pursuitAfter !== Math.max(0, value.pursuitBefore - 3)) return null;
  return {
    status: value.status,
    sessionId: attempt.sessionId,
    requestId: attempt.requestId,
    cycle: attempt.expectedCycle,
    deviceRevision: 1,
    ownerGroupId: value.ownerGroupId,
    pursuitBefore: value.pursuitBefore,
    pursuitAfter: value.pursuitAfter,
  };
}

function currentScientistAuthority() {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.endeavour;
  if (!session || !me?.uid || me.sessionId !== session.id || me.role !== 'player' ||
      me.activeConsoleRoleId !== 'shepherd-scientist' ||
      !session.activeRoleIds?.includes('shepherd-scientist') ||
      control?.shuttleId !== 'endeavour' || control.ownerRoleId !== 'shepherd-scientist' ||
      control.holderUid !== me.uid || !Number.isSafeInteger(control.revision) || control.revision < 0) {
    throw new ClientGuardError('Reconnect as the current Shepherd Scientist holding Endeavour.');
  }
  return { session, me, control };
}

/** A reply is kept only while the same Scientist still holds Endeavour in this session. */
function isCurrentScientist(sessionId: string, uid: string): boolean {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.endeavour;
  return hasFreshSessionAuthority() && Boolean(session && me) && session?.id === sessionId &&
    me?.sessionId === sessionId && me.uid === uid && session.phase === 'active' && me.role === 'player' &&
    me.activeConsoleRoleId === 'shepherd-scientist' &&
    session.activeRoleIds?.includes('shepherd-scientist') === true &&
    control?.ownerRoleId === 'shepherd-scientist' && control.holderUid === uid;
}

/** Load the Scientist's private ECM Device workspace through the command module. */
export function endeavourEcmDeviceWorkspaceRead(): ReadSpec<EndeavourEcmDeviceWorkspace> {
  const { session, me } = currentScientistAuthority();
  const checkpoint = captureSessionAuthority(session.id, me.uid);
  return {
    callable: 'readEndeavourEcmDeviceWorkspace',
    parseReply: (data, request) => {
      if (request.sessionId !== session.id || !isCurrentSessionAuthority(checkpoint) ||
          !isCurrentScientist(session.id, me.uid)) return undefined;
      return parseEndeavourEcmDeviceWorkspace(data, session.id) ?? undefined;
    },
  };
}

export function createEndeavourEcmDeviceAttempt(
  workspace: EndeavourEcmDeviceWorkspace,
): EndeavourEcmDeviceAttempt {
  const { session, me, control } = currentScientistAuthority();
  if (workspace.sessionId !== session.id || workspace.cycle !== session.currentTurn ||
      workspace.controlRevision !== control.revision || !workspace.researchComplete ||
      workspace.device.status !== 'ready' || workspace.pursuit.groupId !== me.fleetGroupId ||
      workspace.device.revision !== 0) {
    throw new ClientGuardError('Endeavour ECM Device state changed. Refresh before use.');
  }
  return Object.freeze({
    sessionId: session.id,
    expectedControlRevision: control.revision,
    expectedDeviceRevision: workspace.device.revision,
    expectedCycle: workspace.cycle,
  });
}

function assertWellFormedAttempt(attempt: EndeavourEcmDeviceAttempt, sessionId: string): void {
  if (!attempt || attempt.sessionId !== sessionId ||
      !isCounter(attempt.expectedControlRevision) || !isCounter(attempt.expectedDeviceRevision) ||
      attempt.expectedDeviceRevision !== 0 ||
      !isCounter(attempt.expectedCycle) || attempt.expectedCycle < 1) {
    throw new ClientGuardError('Endeavour ECM Device state changed. Refresh before use.');
  }
}

function activationSpec(attempt: EndeavourEcmDeviceAttempt, uid: string): ActionSpec<EndeavourEcmDeviceReply> {
  const payload = {
    expectedControlRevision: attempt.expectedControlRevision,
    expectedDeviceRevision: attempt.expectedDeviceRevision,
    expectedCycle: attempt.expectedCycle,
  };
  return {
    callable: 'activateEndeavourEcmDevice',
    payload,
    parseReply: (data, request) => request.sessionId === attempt.sessionId &&
      isCurrentScientist(attempt.sessionId, uid)
      ? parseEndeavourEcmDeviceReply(data, { ...attempt, ...request }) ?? undefined
      : undefined,
  };
}

/** Use the one-shot ECM Device for the cycle and control revision the Scientist observed. */
export function endeavourEcmDeviceAction(attempt: EndeavourEcmDeviceAttempt): ActionSpec<EndeavourEcmDeviceReply> {
  const { session, me, control } = currentScientistAuthority();
  assertWellFormedAttempt(attempt, session.id);
  if (attempt.expectedCycle !== session.currentTurn ||
      attempt.expectedControlRevision !== control.revision) {
    throw new ClientGuardError('Endeavour ECM Device state changed. Refresh before use.');
  }
  return activationSpec(attempt, me.uid);
}

/** Confirm an uncertain activation with its exact request, even after a same-holder rollover. */
export function endeavourEcmDeviceRetryAction(attempt: EndeavourEcmDeviceAttempt): ActionSpec<EndeavourEcmDeviceReply> {
  const { session, me } = currentScientistAuthority();
  assertWellFormedAttempt(attempt, session.id);
  return activationSpec(attempt, me.uid);
}
