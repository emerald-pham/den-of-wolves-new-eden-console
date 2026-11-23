import { useSessionStore } from '@/store/useSessionStore';
import { dispatchSessionEvent } from './sessionDispatch';
import { captureSessionAuthority, isCurrentSessionAuthority } from './sessionMutationAuthority';
import { replaceTurnStateOnPhase, turnLimitForSession, turnPhaseState, turnStateForPhaseContext } from './turnPhase';
import { defaultCommandClient, type CommandClient, type CommandResult } from './commandClient';

/** The exact held briefing to clear. The command module adds and keeps the request id. */
export interface ClearCycleBriefingRequest { readonly expectedCycle: number; readonly expectedPausedAt: string; }

export type ClearCycleBriefingReply = Readonly<{
  status: 'cleared'; cycle: number; pausedAt: string; turnPhase: unknown; turnState?: unknown;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resume an exact committed briefing; a late response cannot replace newer
 * authority. The reply carries no request id, so it is bound to the cleared
 * cycle and hold. A failure carries normalised, player-safe copy.
 */
export async function clearTurnAdvanceInterstitial(
  request: ClearCycleBriefingRequest,
  commands: CommandClient = defaultCommandClient,
): Promise<CommandResult<ClearCycleBriefingReply>> {
  const store = useSessionStore.getState();
  const session = store.session;
  if (!session || session.currentTurn !== request.expectedCycle ||
      session.turnPhase?.timerPause?.reason !== 'turn-interstitial' || session.turnPhase.timerPause.pausedAt !== request.expectedPausedAt) {
    return { kind: 'error', error: { kind: 'stale-revision', code: 'failed-precondition',
      message: 'The cycle briefing changed. Wait for the CIC update.' } };
  }
  const checkpoint = captureSessionAuthority(session.id, store.me?.uid ?? store.gmInstance?.uid);
  const before = session.turnPhase;
  const outcome = await commands.send<ClearCycleBriefingReply>({
    callable: 'clearTurnAdvanceInterstitial',
    payload: { expectedCycle: request.expectedCycle, expectedPausedAt: request.expectedPausedAt },
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: (data) => isRecord(data) && data.status === 'cleared' && data.cycle === request.expectedCycle &&
      data.pausedAt === request.expectedPausedAt ? data as ClearCycleBriefingReply : undefined,
  });
  if (outcome.kind !== 'reply') return outcome;
  const reply = outcome.reply;
  const active = useSessionStore.getState().session;
  const phase = turnPhaseState(reply.turnPhase);
  if (!isCurrentSessionAuthority(checkpoint) || active?.id !== session.id || active.currentTurn !== request.expectedCycle ||
      active.turnPhase?.timerPause?.pausedAt !== before.timerPause?.pausedAt ||
      active.turnPhase?.teamPhaseEndsAt !== before.teamPhaseEndsAt || active.turnPhase?.openAirspaceEndsAt !== before.openAirspaceEndsAt ||
      !phase || phase.turn !== request.expectedCycle) return outcome;
  const entity = turnStateForPhaseContext(reply.turnState, phase, active.currentTurn, turnLimitForSession(active));
  dispatchSessionEvent({ type: 'feature-reply', basis: active, session: replaceTurnStateOnPhase(active, phase, entity) });
  return outcome;
}
