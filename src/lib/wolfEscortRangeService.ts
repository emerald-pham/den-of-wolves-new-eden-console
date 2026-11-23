import { ClientGuardError } from './clientGuardError';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, type ActionSpec, type ReadSpec } from './commandClient';
import { requireFreshSessionAuthority } from './sessionMutationAuthority';
import type { WolfFighterRangeActionView, WolfFighterMediumAction } from '@/components/WolfFighterRangeActionPanel';
import type { DioneMaliadesRangeActionView, DioneMaliadesMediumChoiceView } from '@/components/DioneMaliadesRangeActions';

export type WolfEscortSourceId = 'pdf-escort-fighter-wing' | 'maliades';
export type WolfEscortRange = 'medium-range' | 'short-range';
export type WolfEscortChoiceView = WolfFighterRangeActionView | DioneMaliadesRangeActionView;
type Choice = WolfFighterMediumAction | DioneMaliadesMediumChoiceView;
export interface WolfEscortChoiceResult {
  readonly type: 'wolf-escort-range-action-choice'; readonly status: 'committed' | 'replayed';
  readonly sessionId: string; readonly requestId: string; readonly attackId: string;
  readonly turn: number; readonly revision: number; readonly range: WolfEscortRange;
  readonly sourceId: WolfEscortSourceId; readonly choiceStatus: 'pending-resolution'; readonly actionCount: number;
}
type Fields = Record<string, unknown>;
const record = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const exact = (v: Fields, keys: string[]) => JSON.stringify(Object.keys(v).sort()) === JSON.stringify(keys.sort());
const id = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,128}$/.test(v);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
const contact = (v: unknown): v is string => typeof v === 'string' && /^contact-[1-9]\d*$/.test(v);

function escortAuthority(sourceId: WolfEscortSourceId): { sessionId: string; turn: number; key: string } {
  requireFreshSessionAuthority();
  const { session, me, identityHydrationRevision } = useSessionStore.getState();
  const roleId = sourceId === 'maliades' ? 'dione-engineer' : 'refinery-124-pdf-colonel';
  const control = session?.shuttleControl?.maliades;
  if (!session || !me || session.phase !== 'active' || me.sessionId !== session.id || me.role !== 'player' ||
      me.connected === false || me.replacementStatus != null || !me.fleetGroupId || me.activeConsoleRoleId !== roleId ||
      (me.assignedRoleId !== roleId && me.seatId !== roleId) || !positive(session.currentTurn) ||
      (sourceId === 'maliades' && (!control || control.holderUid !== me.uid || control.ownerRoleId !== roleId))) {
    throw new ClientGuardError('The current escort owner and custody are required.');
  }
  return { sessionId: session.id, turn: session.currentTurn,
    key: JSON.stringify([sourceId, session.id, session.currentTurn, me.uid, me.connectionGeneration,
      me.assignedRoleId, me.seatId, me.activeConsoleRoleId, me.fleetGroupId, identityHydrationRevision,
      session.playerDiscovery?.shipId, session.playerDiscovery?.revision,
      ...(sourceId === 'maliades' ? [control?.holderUid, control?.revision] : [])]) };
}

function parseView(value: unknown, sourceId: WolfEscortSourceId): WolfEscortChoiceView | null {
  if (!record(value) || !exact(value, ['type', 'sessionId', 'attackId', 'turn', 'revision', 'range',
      'choiceStatus', 'targets', 'launched', ...(sourceId === 'maliades' ? ['damage', 'destroyed'] : ['wingId', 'wingLabel', 'fighters'])]) ||
      !id(value.sessionId) || !id(value.attackId) || !positive(value.turn) || !positive(value.revision) ||
      (value.range !== 'medium-range' && value.range !== 'short-range') ||
      (value.choiceStatus !== 'pending' && value.choiceStatus !== 'committed') || typeof value.launched !== 'boolean' ||
      !Array.isArray(value.targets) || value.targets.length > 32 || value.targets.some((target) =>
        !record(target) || !exact(target, ['instanceId', 'label', 'targetNumber']) || !contact(target.instanceId) ||
        typeof target.label !== 'string' || !/^Wolf contact [1-9]\d*$/.test(target.label) ||
        !positive(target.targetNumber) || target.targetNumber > 7) ||
      new Set(value.targets.map((target) => target.instanceId)).size !== value.targets.length) return null;
  if (sourceId === 'maliades') {
    if (value.type !== 'dione-maliades-range-action-view' || !Number.isSafeInteger(value.damage) ||
        (value.damage as number) < 0 || (value.damage as number) > 3 || value.destroyed !== (value.damage === 3)) return null;
  } else if (value.type !== 'wolf-fighter-range-action-view' || value.wingId !== sourceId ||
      value.wingLabel !== 'P.D.F. Escort Fighter Wing' || !Array.isArray(value.fighters) || value.fighters.length > 4 ||
      value.fighters.some((fighter, index) => !record(fighter) || !exact(fighter, ['fighterIndex']) || fighter.fighterIndex !== index) ||
      (!value.launched && value.fighters.length > 0)) return null;
  return value as unknown as WolfEscortChoiceView;
}

function sameEscortAuthority(sourceId: WolfEscortSourceId, key: string): boolean {
  try { return escortAuthority(sourceId).key === key; } catch { return false; /* Identity may have changed entirely. */ }
}

const refused = (message: string) => new CommandFailure({ kind: 'malformed-input', code: 'invalid-argument', message });

/** The current owner's member-safe escort choice for this range, read through the command module. */
export function wolfEscortRangeRead(range: WolfEscortRange, sourceId: WolfEscortSourceId): ReadSpec<WolfEscortChoiceView> {
  const authority = escortAuthority(sourceId);
  return {
    callable: 'getWolfEscortRangeActionChoice',
    payload: { range, sourceId },
    // A view for another session, cycle or range, or one that arrives after escort authority changed, is not accepted.
    parseReply: (data, request) => {
      const reply = parseView(data, sourceId);
      return reply && reply.sessionId === request.sessionId && reply.sessionId === authority.sessionId &&
        reply.turn === authority.turn && reply.range === range && sameEscortAuthority(sourceId, authority.key)
        ? reply : undefined;
    },
  };
}

/** One escort range choice (or an explicit pass) for the viewed attack, sent through the command module. */
export function wolfEscortRangeAction(view: WolfEscortChoiceView, sourceId: WolfEscortSourceId,
  choices: readonly number[] | readonly string[] | readonly Choice[]): ActionSpec<WolfEscortChoiceResult> {
  const authority = escortAuthority(sourceId);
  if (view.sessionId !== authority.sessionId || view.turn !== authority.turn || view.choiceStatus !== 'pending' || view.launched === false ||
      !positive(view.revision) || !id(view.attackId)) {
    throw new CommandFailure({ kind: 'stale-revision', code: 'failed-precondition',
      message: 'The current escort choice changed. Refresh before acting.' });
  }
  const legal = new Set(view.targets.map(({ instanceId }) => instanceId));
  let selection: Fields;
  if (view.range === 'medium-range') {
    const actions = choices as readonly Choice[];
    if (actions.some((action) => !action || !contact(action.targetInstanceId) || !legal.has(action.targetInstanceId) ||
      (action.kind !== 'attack' && action.kind !== 'target-shift') || (action.kind === 'target-shift' && action.shift !== -1 && action.shift !== 1)))
      throw refused('Choose valid current escort contacts.');
    selection = { actions: actions.map((action) => ({ kind: action.kind, targetContactId: action.targetInstanceId,
      ...(sourceId === 'maliades' ? {} : { fighterIndex: 'fighterIndex' in action ? action.fighterIndex : -1 }),
      ...(action.kind === 'target-shift' ? { shift: action.shift } : {}) })) };
  } else if (sourceId === 'maliades') {
    const targets = choices as readonly string[];
    if (targets.length > 2 || new Set(targets).size !== targets.length || targets.some((target) => !contact(target) || !legal.has(target)))
      throw refused('Choose up to two distinct current Maliades targets.');
    selection = { targetContactIds: targets };
  } else {
    const indexes = choices as readonly number[];
    const available = 'fighters' in view ? new Set(view.fighters.map(({ fighterIndex }) => fighterIndex)) : new Set<number>();
    if (new Set(indexes).size !== indexes.length || indexes.some((index) => !Number.isSafeInteger(index) || !available.has(index)))
      throw refused('Choose available PDF fighters at most once.');
    selection = { fighterIndexes: [...indexes].sort((a, b) => a - b) };
  }
  const payload = { sourceId, range: view.range, expectedTurn: view.turn, expectedRevision: view.revision, ...selection };
  return {
    callable: 'commitWolfEscortRangeActionChoice',
    payload,
    retryIdentity: JSON.stringify([view.attackId, payload]),
    offline: 'fail-fast',
    // Accept only this attack's next-revision receipt, and only while the same escort authority holds.
    parseReply: (raw, request) => record(raw) && exact(raw, ['type', 'status', 'sessionId', 'requestId', 'attackId', 'turn', 'revision', 'range', 'sourceId', 'choiceStatus', 'actionCount']) &&
      raw.type === 'wolf-escort-range-action-choice' && (raw.status === 'committed' || raw.status === 'replayed') &&
      raw.sessionId === request.sessionId && raw.sessionId === authority.sessionId && raw.requestId === request.requestId &&
      raw.attackId === view.attackId && raw.turn === view.turn && raw.revision === view.revision + 1 && raw.range === view.range &&
      raw.sourceId === sourceId && raw.choiceStatus === 'pending-resolution' && raw.actionCount === choices.length &&
      sameEscortAuthority(sourceId, authority.key)
      ? raw as unknown as WolfEscortChoiceResult : undefined,
  };
}
