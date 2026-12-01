import { organiserSitesForChart, type ChartId } from './starChartLookup';

/**
 * Server-only Ancient Space Station (candidate P) authority.
 *
 * The Station is liberated once, by the source-bound combat finalizer, when
 * the last Wolf force of its arrival sequence is destroyed. This module is
 * pure: callers read and write `sessions/{id}/serverState/ancientStation`
 * inside their own transaction.
 */
export interface AncientStationLiberation {
  readonly sequenceId: string;
  readonly sourceAttackId: string;
  readonly sourceTransitionId: string;
  readonly cycle: number;
  readonly liberatedAt: string;
}

export interface AncientStationState {
  readonly type: 'ancient-station-state';
  readonly sessionId: string;
  readonly chart: ChartId;
  readonly coordinate: string;
  readonly groupId: string;
  readonly revision: number;
  readonly liberation: AncientStationLiberation;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const token = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && pattern.test(value);
const isoTime = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const TRANSITION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ATTACK = /^wolf-attack-[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

function isStationSite(chart: unknown, coordinate: unknown): chart is ChartId {
  return (chart === 'A' || chart === 'B' || chart === 'C') && typeof coordinate === 'string' &&
    /^\d{4}$/.test(coordinate) && organiserSitesForChart(chart)[coordinate]?.code === 'P';
}

function parseLiberation(value: unknown): AncientStationLiberation | undefined {
  if (!record(value) || !exactKeys(value, ['sequenceId', 'sourceAttackId', 'sourceTransitionId', 'cycle', 'liberatedAt']) ||
      !token(value.sourceTransitionId, TRANSITION) ||
      value.sequenceId !== `wolf-p-station-${value.sourceTransitionId}` ||
      !token(value.sourceAttackId, ATTACK) || !Number.isSafeInteger(value.cycle) || (value.cycle as number) < 1 ||
      !isoTime(value.liberatedAt)) return undefined;
  return value as unknown as AncientStationLiberation;
}

/** Strictly parse the stored Station authority; malformed state is never repaired here. */
export function parseAncientStationState(value: unknown, sessionId: string): AncientStationState | undefined {
  if (!record(value) || value.type !== 'ancient-station-state' || value.sessionId !== sessionId ||
      !isStationSite(value.chart, value.coordinate) || !token(value.groupId, /^fleet-[1-9][0-9]*$/) ||
      !Number.isSafeInteger(value.revision) || (value.revision as number) < 1) return undefined;
  const liberation = parseLiberation(value.liberation);
  if (!liberation) return undefined;
  return value as unknown as AncientStationState;
}

export type AncientStationLiberationTransition =
  | Readonly<{ status: 'liberated'; state: AncientStationState }>
  | Readonly<{ status: 'already-liberated' }>;

/**
 * Called only by the finalizer after its P sequence stopped with no surviving
 * Wolf ships. The finalized state's own sequence marker is the only source of
 * the Station's site and group. A Station already liberated stays as it was.
 */
export function liberateAncientStation(input: Readonly<{
  sessionId: string;
  finalizedState: unknown;
  survivingWolfShips: readonly unknown[];
  stopped: unknown;
  current: unknown;
  liberatedAt: string;
}>): AncientStationLiberationTransition {
  const { finalizedState: state, stopped } = input;
  if (input.current !== undefined) {
    if (!parseAncientStationState(input.current, input.sessionId)) {
      throw new Error('The stored Ancient Station authority is malformed.');
    }
    return { status: 'already-liberated' };
  }
  if (!record(state) || !record(state.pStationSequence) || !record(stopped) || input.survivingWolfShips.length !== 0 ||
      state.status !== 'resolved' || state.threatSiteCode !== 'P' || stopped.status !== 'stopped' ||
      !isoTime(input.liberatedAt)) {
    throw new Error('Only a stopped Station sequence with no surviving Wolves liberates the Station.');
  }
  const sequence = state.pStationSequence;
  if (sequence.type !== 'p-station-sequence' || sequence.stationId !== 'P' ||
      !isStationSite(sequence.chart, sequence.coordinate) || sequence.groupId !== state.targetGroupId ||
      !token(sequence.groupId, /^fleet-[1-9][0-9]*$/) || !token(sequence.sourceTransitionId, TRANSITION) ||
      sequence.sequenceId !== `wolf-p-station-${sequence.sourceTransitionId}` ||
      stopped.sequenceId !== sequence.sequenceId || stopped.groupId !== sequence.groupId ||
      stopped.attackId !== state.attackId || !token(state.attackId, ATTACK) ||
      !Number.isSafeInteger(state.turn) || stopped.turn !== state.turn || sequence.sourceCycle !== state.turn) {
    throw new Error('The stopped Station sequence is not bound to its finalized attack.');
  }
  return {
    status: 'liberated',
    state: {
      type: 'ancient-station-state', sessionId: input.sessionId,
      chart: sequence.chart, coordinate: sequence.coordinate as string, groupId: sequence.groupId,
      revision: 1,
      liberation: {
        sequenceId: sequence.sequenceId, sourceAttackId: state.attackId,
        sourceTransitionId: sequence.sourceTransitionId, cycle: state.turn as number,
        liberatedAt: input.liberatedAt,
      },
    },
  };
}
