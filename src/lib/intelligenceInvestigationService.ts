import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, type ActionSpec } from './commandClient';
import type { IntelligenceInvestigation } from '@/types/game';

export type IntelligenceInvestigationReply = IntelligenceInvestigation & { readonly status: 'committed' };

/** Ask the server for one private, server-randomized Intelligence Agent report. */
export function intelligenceInvestigationAction(targetUid: string): ActionSpec<IntelligenceInvestigationReply> {
  const { session, me, privateLoyalty } = useSessionStore.getState();
  const cycle = session?.currentTurn;
  if (!session || session.phase !== 'active' || !Number.isSafeInteger(cycle) || (cycle as number) < 1) {
    throw new CommandFailure({ kind: 'invalid-phase', code: 'failed-precondition',
      message: 'Investigations are available only during active cycles.' });
  }
  if (privateLoyalty?.kind !== 'intelligence-agent') {
    throw new CommandFailure({ kind: 'unauthorized', code: 'permission-denied',
      message: 'Only the Intelligence Agent can investigate a player.' });
  }
  if (!targetUid || targetUid === me?.uid) {
    throw new CommandFailure({ kind: 'malformed-input', code: 'invalid-argument',
      message: 'Choose another player to investigate.' });
  }
  return {
    callable: 'investigateAsIntelligenceAgent',
    payload: { expectedCycle: cycle as number, targetUid },
    offline: 'fail-fast',
    parseReply: (data, request) => {
      const reply = data as IntelligenceInvestigationReply;
      return reply.status === 'committed' && reply.type === 'intelligence-investigation' &&
        reply.sessionId === request.sessionId && reply.targetUid === targetUid ? reply : undefined;
    },
  };
}
