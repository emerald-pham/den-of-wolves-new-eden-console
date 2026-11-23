import type { ActionSpec, CommandRequest } from './commandClient';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import type { BoaRecyclingRecipeId } from '../../functions/src/boaRecycling';
import {
  isBoaRecyclingCallableStaleReply,
  type BoaRecyclingCallableStaleReply,
} from '../../functions/src/boaRecyclingCallable';

const RECIPE_COSTS: Readonly<Record<BoaRecyclingRecipeId, Readonly<{
  resourceId: BoaRecyclingCommittedResult['resourceId'];
  cost: 3 | 6;
}>>> = {
  food: { resourceId: 'food', cost: 6 },
  water: { resourceId: 'water', cost: 6 },
  ore: { resourceId: 'ore', cost: 6 },
  materials: { resourceId: 'materials', cost: 3 },
  fuel: { resourceId: 'fuel', cost: 6 },
};

/** One Boa recycling exchange; the command module adds the session and request id. */
export interface BoaRecyclingCommand {
  readonly recipeId: BoaRecyclingRecipeId;
  readonly expectedControlRevision: number;
  readonly expectedRecyclingRevision: number;
  readonly expectedCycle: number;
  readonly expectedHostShipId: string;
}

export interface BoaRecyclingCommittedResult {
  readonly status: 'committed' | 'replayed';
  readonly hostShipId: string;
  readonly recipeId: BoaRecyclingRecipeId;
  readonly resourceId: 'food' | 'water' | 'ore' | 'materials' | 'fuel';
  readonly resourceCost: 3 | 6;
  readonly hostResourceRemaining: number;
  readonly scrapRemaining: number;
  readonly cycle: number;
  readonly recyclingRevision: number;
  readonly exchangesThisCycle: number;
}

export type BoaRecyclingResult = BoaRecyclingCommittedResult | BoaRecyclingCallableStaleReply;

function isSafeCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

interface BoaRecyclingAttempt {
  readonly sessionId: string;
  readonly uid: string;
  readonly fleetGroupId: string | null | undefined;
}

/** The stale reply is accepted only while the same Recycler still holds Boa at the expected host. */
function hasCurrentBoaRecyclerAuthority(attempt: BoaRecyclingAttempt, command: BoaRecyclingCommand): boolean {
  const { sessionId, uid, fleetGroupId } = attempt;
  const current = useSessionStore.getState();
  const currentSession = current.session;
  const currentMe = current.me;
  const control = currentSession?.shuttleControl?.boa;
  const ledger = currentSession?.boaRecycling;
  const currentLedgerRevision = ledger === undefined ? 0 : ledger?.revision;
  const boaDockings = currentSession?.shuttleDockings?.filter((entry) => entry.shuttleId === 'boa') ?? [];
  const currentCycle = currentSession?.currentTurn;
  return hasFreshSessionAuthority() && currentSession?.id === sessionId &&
    currentMe?.sessionId === sessionId && currentMe.uid === uid && currentMe.role === 'player' &&
    currentMe.assignedRoleId === 'capybara-recycler' && currentMe.fleetGroupId === fleetGroupId &&
    typeof fleetGroupId === 'string' && Boolean(fleetGroupId) && currentSession.phase === 'active' &&
    currentSession.activeRoleIds?.includes('capybara-captain') === true &&
    currentSession.activeRoleIds.includes('capybara-recycler') &&
    currentSession.capybaraEnabled !== false && currentSession.activeVesselIds?.includes('capybara') === true &&
    control?.shuttleId === 'boa' && control.ownerRoleId === 'capybara-recycler' &&
    control.holderUid === uid && isSafeCounter(control.revision) &&
    Number.isSafeInteger(currentCycle) && (currentCycle as number) >= 1 &&
    currentLedgerRevision !== undefined && isSafeCounter(currentLedgerRevision) &&
    boaDockings.length === 1 && boaDockings[0]?.shipId === command.expectedHostShipId &&
    currentSession.activeVesselIds.includes(command.expectedHostShipId);
}

function parseCommittedResult(
  value: unknown,
  { sessionId, requestId }: CommandRequest,
  command: BoaRecyclingCommand,
): BoaRecyclingCommittedResult | undefined {
  const fields = [
    'status', 'sessionId', 'requestId', 'shuttleId', 'hostShipId', 'recipeId',
    'resourceId', 'resourceCost', 'hostResourceRemaining', 'scrapRemaining',
    'cycle', 'recyclingRevision', 'exchangesThisCycle',
  ];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== fields.length || fields.some((key) => !Object.hasOwn(result, key)) ||
      (result.status !== 'committed' && result.status !== 'replayed') ||
      result.sessionId !== sessionId || result.requestId !== requestId || result.shuttleId !== 'boa' ||
      result.hostShipId !== command.expectedHostShipId || result.recipeId !== command.recipeId ||
      result.resourceId !== RECIPE_COSTS[command.recipeId].resourceId ||
      result.resourceCost !== RECIPE_COSTS[command.recipeId].cost ||
      !isSafeCounter(result.hostResourceRemaining) || !isSafeCounter(result.scrapRemaining) ||
      result.cycle !== command.expectedCycle || !Number.isSafeInteger(result.recyclingRevision) ||
      result.recyclingRevision !== command.expectedRecyclingRevision + 1 ||
      !Number.isSafeInteger(result.exchangesThisCycle) ||
      (result.exchangesThisCycle as number) < 1 || (result.exchangesThisCycle as number) > 2) {
    return undefined;
  }
  return {
    status: result.status,
    hostShipId: result.hostShipId as string,
    recipeId: result.recipeId as BoaRecyclingRecipeId,
    resourceId: result.resourceId as BoaRecyclingCommittedResult['resourceId'],
    resourceCost: result.resourceCost as 3 | 6,
    hostResourceRemaining: result.hostResourceRemaining as number,
    scrapRemaining: result.scrapRemaining as number,
    cycle: result.cycle as number,
    recyclingRevision: result.recyclingRevision as number,
    exchangesThisCycle: result.exchangesThisCycle as number,
  };
}

/**
 * One Boa recycling exchange, sent through the command module. It refuses an
 * invalid exchange before sending, and accepts a stale reply only while the
 * same Recycler still holds Boa at the expected host.
 */
export function boaRecyclingAction(command: BoaRecyclingCommand): ActionSpec<BoaRecyclingResult> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new Error('Reconnect before recycling with Boa.');
  if (!['food', 'water', 'ore', 'materials', 'fuel'].includes(command.recipeId) ||
      !isSafeCounter(command.expectedControlRevision) ||
      !Number.isSafeInteger(command.expectedRecyclingRevision) || command.expectedRecyclingRevision < 0 ||
      command.expectedRecyclingRevision >= Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(command.expectedCycle) || command.expectedCycle < 1 ||
      !/^[\w-]{1,128}$/.test(command.expectedHostShipId)) {
    throw new Error('The Boa recycling request is invalid. Refresh the console and try again.');
  }
  const attempt: BoaRecyclingAttempt = { sessionId: session.id, uid: me.uid, fleetGroupId: me.fleetGroupId };
  return {
    callable: 'recycleWithBoa',
    payload: {
      recipeId: command.recipeId,
      expectedControlRevision: command.expectedControlRevision,
      expectedRecyclingRevision: command.expectedRecyclingRevision,
      expectedCycle: command.expectedCycle,
      expectedHostShipId: command.expectedHostShipId,
    },
    offline: 'fail-fast',
    parseReply: (value, request) => {
      if (typeof value === 'object' && value !== null && !Array.isArray(value) &&
          (value as Record<string, unknown>).status === 'stale') {
        return isBoaRecyclingCallableStaleReply(value, { ...request, ...command }) &&
          hasCurrentBoaRecyclerAuthority(attempt, command) ? value : undefined;
      }
      return parseCommittedResult(value, request, command);
    },
  };
}
