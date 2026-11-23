import { useSessionStore } from '@/store/useSessionStore';
import { dispatchSessionEvent } from './sessionDispatch';
import {
  turnLimitForSession,
  turnPhaseState,
  turnStateForPhaseContext,
  replaceTurnStateOnPhase,
} from './turnPhase';
import { captureSessionAuthority, isCurrentSessionAuthority } from './sessionMutationAuthority';
import { defaultCommandClient, type ActionSpec, type CommandClient, type CommandResult } from './commandClient';

/** The server's current turn clock after the Press exception; the session projection remains authoritative. */
export type PressAirspaceReply = Readonly<{ turnPhase?: unknown; turnState?: unknown }>;

/**
 * The AEGIS Press airspace exception. The callable takes no request id: the
 * exception is a single per-window state, so replaying it changes nothing.
 */
function unlockPressAirspaceAction(): ActionSpec<PressAirspaceReply> {
  const instanceId = useSessionStore.getState().gmInstance?.id;
  return {
    callable: 'unlockPressAirspace',
    payload: instanceId ? { instanceId } : {},
    offline: 'fail-fast',
    sendsRequestId: false,
    parseReply: (data) => typeof data === 'object' && data !== null && !Array.isArray(data)
      ? data as PressAirspaceReply : undefined,
  };
}

/**
 * Grant the SNN Press shuttle the AEGIS exception during the current restricted
 * window. A reply applies its turn clock only while the same session authority
 * still holds; a failure carries normalised, player-safe copy.
 */
export async function unlockPressAirspace(
  commands: CommandClient = defaultCommandClient,
): Promise<CommandResult<PressAirspaceReply>> {
  const store = useSessionStore.getState();
  const checkpoint = store.session
    ? captureSessionAuthority(store.session.id, store.me?.uid ?? store.gmInstance?.uid)
    : undefined;
  const outcome = await commands.send(unlockPressAirspaceAction());
  if (outcome.kind !== 'reply' || !store.session) return outcome;
  const phaseClock = turnPhaseState(outcome.reply.turnPhase);
  const activeSession = useSessionStore.getState().session;
  if (phaseClock && activeSession?.id === store.session.id && isCurrentSessionAuthority(checkpoint)) {
    const turnState = turnStateForPhaseContext(
      outcome.reply.turnState,
      phaseClock,
      activeSession.currentTurn,
      turnLimitForSession(activeSession),
    );
    dispatchSessionEvent({ type: 'feature-reply', basis: activeSession, session: replaceTurnStateOnPhase(activeSession, phaseClock, turnState) });
  }
  return outcome;
}
