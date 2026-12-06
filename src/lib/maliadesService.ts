import { useSessionStore } from '@/store/useSessionStore';
import type { ActionSpec } from './commandClient';
import { hasFreshSessionAuthority, requireFreshSessionAuthority } from './sessionMutationAuthority';
import { parseMaliadesState } from './maliadesLedger';
import { turnPhaseState } from './turnPhase';
import type { GameSession, MaliadesStateRecord } from '@/types/game';
import { sessionServerNow } from './useServerClock';

export type MaliadesMediumChoice =
  | Readonly<{ kind: 'target-shift'; targetId: string; shift: -1 | 1; wolfRosterIndex?: number }>
  | Readonly<{ kind: 'attack'; targetId: string }>;

export interface MaliadesActionReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly craftId: 'maliades';
  readonly cycle: number;
  readonly revision: number;
  readonly state: MaliadesStateRecord;
  readonly resolution: MaliadesStateRecord['medium'] | MaliadesStateRecord['short'];
}

export interface MaliadesRepairCommittedReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly craftId: 'maliades';
  readonly cycle: number;
  readonly revision: number;
  readonly hostShipId: string;
  readonly damageRepaired: number;
  readonly materialsRemaining: number;
  readonly state: MaliadesStateRecord;
}

/** Client wire shape for a no-write stale CAS response from repairMaliades. */
export interface MaliadesRepairStaleReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly craftId: 'maliades';
  readonly expectedHostShipId: string;
  readonly damageToRepair: number;
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
  readonly expectedRevision: number;
  readonly currentRevision: number;
  readonly expectedCycle: number;
  readonly currentCycle: number;
}

export type MaliadesRepairReply = MaliadesRepairCommittedReply | MaliadesRepairStaleReply;

function safeId(value: string): boolean {
  return /^[\w-]{1,128}$/.test(value);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

interface MaliadesRepairAttemptAuthority {
  readonly sessionId: string;
  readonly uid: string;
  readonly role: string;
  readonly assignedRoleId: string | null | undefined;
  readonly activeConsoleRoleId: string | null | undefined;
  readonly fleetGroupId: string;
  readonly ownerUid: string;
  readonly expectedHostShipId: string;
  readonly expectedControlRevision: number;
}

function isSafeCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function liveTeamPhase(session: GameSession): boolean {
  const cycle = session.currentTurn;
  const phase = turnPhaseState(session.turnPhase);
  if (!phase || !Number.isSafeInteger(cycle) || (cycle as number) < 1) return false;
  const teamEnds = Date.parse(phase.teamPhaseEndsAt);
  return session.phase === 'active' && phase.turn === cycle && phase.airspace.state === 'restricted' &&
    Number.isFinite(teamEnds) && sessionServerNow() < teamEnds;
}

function currentMaliadesDockings(session: GameSession): readonly Record<string, unknown>[] | null {
  const raw = (session as unknown as Record<string, unknown>).shuttleDockings;
  if (!Array.isArray(raw) || raw.some((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return true;
    const docking = entry as Record<string, unknown>;
    return typeof docking.shuttleId !== 'string' || !docking.shuttleId.trim() ||
      typeof docking.shipId !== 'string' || !docking.shipId.trim() ||
      typeof docking.dockedAt !== 'string' || !docking.dockedAt.trim() ||
      docking.inTransit === true || docking.transit === true ||
      docking.status === 'in-transit' || docking.state === 'in-transit' ||
      docking.dockingState === 'in-transit';
  })) return null;
  return raw.filter((entry) => (entry as Record<string, unknown>).shuttleId === 'maliades') as Record<string, unknown>[];
}

function currentMaliadesRepairAuthorityMatches(attempt: MaliadesRepairAttemptAuthority): boolean {
  const current = useSessionStore.getState();
  const session = current.session as GameSession | undefined;
  const me = current.me;
  const control = session?.shuttleControl?.maliades;
  const dockings = session ? currentMaliadesDockings(session) : null;
  const activeVesselIds = session?.activeVesselIds;
  return hasFreshSessionAuthority() && session?.id === attempt.sessionId &&
    me?.sessionId === attempt.sessionId && me.uid === attempt.uid && me.role === attempt.role &&
    me.role === 'player' && me.assignedRoleId === attempt.assignedRoleId &&
    me.assignedRoleId === 'dione-engineer' && me.activeConsoleRoleId === attempt.activeConsoleRoleId &&
    me.activeConsoleRoleId === 'dione-engineer' && me.fleetGroupId === attempt.fleetGroupId &&
    session.phase === 'active' && liveTeamPhase(session) &&
    control?.shuttleId === 'maliades' && control.ownerRoleId === 'dione-engineer' &&
    control.ownerUid === attempt.ownerUid && control.holderUid === attempt.uid &&
    isSafeCounter(control.revision) && control.revision >= attempt.expectedControlRevision &&
    dockings !== null && dockings.length === 1 && dockings[0]?.shipId === attempt.expectedHostShipId &&
    Array.isArray(activeVesselIds) && activeVesselIds.every((shipId) => typeof shipId === 'string') &&
    activeVesselIds.includes(attempt.expectedHostShipId);
}

function parseStaleReply(
  value: unknown,
  expected: Readonly<{
    sessionId: string;
    requestId: string;
    expectedCycle: number;
    expectedControlRevision: number;
    expectedRevision: number;
    expectedHostShipId: string;
    damageToRepair: number;
  }>,
): MaliadesRepairStaleReply | undefined {
  const raw = record(value);
  const fields = [
    'status', 'sessionId', 'requestId', 'craftId', 'expectedHostShipId', 'damageToRepair',
    'expectedControlRevision', 'currentControlRevision', 'expectedRevision', 'currentRevision',
    'expectedCycle', 'currentCycle',
  ];
  if (!raw || Object.keys(raw).length !== fields.length || fields.some((field) => !Object.hasOwn(raw, field)) ||
      raw.status !== 'stale' || raw.sessionId !== expected.sessionId || raw.requestId !== expected.requestId ||
      raw.craftId !== 'maliades' || raw.expectedHostShipId !== expected.expectedHostShipId ||
      raw.damageToRepair !== expected.damageToRepair ||
      raw.expectedControlRevision !== expected.expectedControlRevision ||
      raw.expectedRevision !== expected.expectedRevision || raw.expectedCycle !== expected.expectedCycle ||
      !isSafeCounter(raw.currentControlRevision) || raw.currentControlRevision < expected.expectedControlRevision ||
      !isSafeCounter(raw.currentRevision) || raw.currentRevision < expected.expectedRevision ||
      !Number.isSafeInteger(raw.currentCycle) || (raw.currentCycle as number) < expected.expectedCycle ||
      (raw.currentControlRevision === expected.expectedControlRevision &&
        raw.currentRevision === expected.expectedRevision && raw.currentCycle === expected.expectedCycle)) return undefined;
  return raw as unknown as MaliadesRepairStaleReply;
}

function parseBaseReply(value: unknown, sessionId: string, requestId: string, expectedCycle: number, expectedRevision: number): Record<string, unknown> {
  const raw = record(value);
  if (!raw || (raw.status !== 'committed' && raw.status !== 'replayed') ||
      raw.sessionId !== sessionId || raw.requestId !== requestId || raw.craftId !== 'maliades' ||
      raw.cycle !== expectedCycle || raw.revision !== expectedRevision + 1) {
    throw new Error('The Maliades response was malformed. Refresh before acting again.');
  }
  const state = parseMaliadesState(raw.state);
  if (!state || !state.launched || state.revision !== expectedRevision + 1) {
    throw new Error('The Maliades response contained invalid authoritative state.');
  }
  return { ...raw, state };
}

export async function resolveMaliadesMedium(
  expectedCycle: number,
  expectedRevision: number,
  choices: readonly MaliadesMediumChoice[],
): Promise<MaliadesActionReply> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new Error('Reconnect before operating Maliades.');
  requireFreshSessionAuthority();
  if (!Number.isSafeInteger(expectedCycle) || expectedCycle < 1 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
      choices.length < 1 || choices.length > 2 ||
      choices.some(choice => !safeId(choice.targetId)) ||
      new Set(choices.map(choice => choice.targetId)).size !== choices.length ||
      choices.some(choice => choice.kind === 'target-shift' && choice.shift !== -1 && choice.shift !== 1)) {
    throw new Error('The Maliades Medium selection is invalid. Refresh the console and try again.');
  }
  throw new Error('Maliades range choices are not available for this attack.');
}

export async function resolveMaliadesShort(
  expectedCycle: number,
  expectedRevision: number,
  targetIds: readonly string[],
): Promise<MaliadesActionReply> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new Error('Reconnect before operating Maliades.');
  requireFreshSessionAuthority();
  if (!Number.isSafeInteger(expectedCycle) || expectedCycle < 1 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
      targetIds.length < 1 || targetIds.length > 2 || targetIds.some(id => !safeId(id)) ||
      new Set(targetIds).size !== targetIds.length) {
    throw new Error('The Maliades Short selection is invalid. Refresh the console and try again.');
  }
  throw new Error('Maliades range choices are not available for this attack.');
}

/**
 * One Maliades repair, sent through the command module. It refuses, before
 * sending, a repair the current holder cannot make in this Team Phase, and
 * accepts a stale reply only while the same holder keeps authority.
 */
export function maliadesRepairAction(
  expectedCycle: number,
  expectedRevision: number,
  expectedHostShipId: string,
  damageToRepair: number,
): ActionSpec<MaliadesRepairReply> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new Error('Reconnect before repairing Maliades.');
  if (!Number.isSafeInteger(expectedCycle) || expectedCycle < 1 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
      !safeId(expectedHostShipId) || !Number.isSafeInteger(damageToRepair) ||
      damageToRepair < 1 || damageToRepair > 3) {
    throw new Error('The Maliades repair selection is invalid. Refresh the console and try again.');
  }
  const control = session.shuttleControl?.maliades;
  if (!control || control.shuttleId !== 'maliades' || control.ownerRoleId !== 'dione-engineer' ||
      control.holderUid !== me.uid || typeof control.ownerUid !== 'string' || !control.ownerUid.trim() ||
      !isSafeCounter(control.revision) || !liveTeamPhase(session as GameSession)) {
    throw new Error('The current Maliades holder, control revision, or Team Phase is unavailable.');
  }
  const attempt: MaliadesRepairAttemptAuthority = {
    sessionId: session.id, uid: me.uid, role: me.role,
    assignedRoleId: me.assignedRoleId, activeConsoleRoleId: me.activeConsoleRoleId,
    fleetGroupId: typeof me.fleetGroupId === 'string' ? me.fleetGroupId : '',
    ownerUid: control.ownerUid, expectedHostShipId, expectedControlRevision: control.revision,
  };
  if (!attempt.fleetGroupId.trim() || !currentMaliadesRepairAuthorityMatches(attempt)) {
    throw new Error('The current Maliades holder, place in the fleet, dock, or Team Phase is unavailable.');
  }
  const payload = {
    expectedCycle, expectedControlRevision: control.revision, expectedRevision, expectedHostShipId, damageToRepair,
  };
  return {
    callable: 'repairMaliades',
    payload,
    parseReply: (rawValue, request) => {
      if (record(rawValue)?.status === 'stale') {
        const stale = parseStaleReply(rawValue, { ...request, ...payload });
        return stale && currentMaliadesRepairAuthorityMatches(attempt) ? stale : undefined;
      }
      let raw: Record<string, unknown>;
      try {
        raw = parseBaseReply(rawValue, request.sessionId, request.requestId, expectedCycle, expectedRevision);
      } catch {
        return undefined;
      }
      return typeof raw.hostShipId === 'string' && raw.hostShipId === expectedHostShipId &&
        raw.damageRepaired === damageToRepair && Number.isSafeInteger(raw.materialsRemaining) &&
        (raw.materialsRemaining as number) >= 0 ? raw as unknown as MaliadesRepairReply : undefined;
    },
  };
}
