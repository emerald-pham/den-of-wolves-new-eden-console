import { useSessionStore } from '@/store/useSessionStore';
import {
  CommandFailure,
  defaultCommandClient,
  expectReply,
  type ActionSpec,
  type CommandClient,
} from './commandClient';
import type { PresidentialElectionPolicyInput } from '@/types/presidentialElection';

/** The server answers with the election projection; the workspace waits for the session projection. */
type ElectionReply = Readonly<Record<string, unknown>>;

/** A facilitator action names its claimed console instance; a ballot is a member's own vote. */
function electionAction(callable: string, payload: Readonly<Record<string, unknown>>,
  facilitatorRequired?: string): ActionSpec<ElectionReply> {
  const { session, gmInstance } = useSessionStore.getState();
  if (facilitatorRequired !== undefined && !gmInstance) {
    throw new CommandFailure({ kind: 'unauthorized', code: 'permission-denied', message: facilitatorRequired });
  }
  return {
    callable,
    payload: {
      ...(facilitatorRequired !== undefined && gmInstance ? { instanceId: gmInstance.id } : {}),
      expectedRevision: session?.presidentialElection?.revision ?? 0,
      ...payload,
    },
    replyEchoesRequest: false,
    parseReply: (data) => typeof data === 'object' && data !== null ? data as ElectionReply : undefined,
  };
}

/**
 * Fix the election procedure. `confirmSplitElectorate` is the facilitator's
 * explicit answer to the server's split-fleet electorate question (#620).
 */
export async function configurePresidentialElection(policy: PresidentialElectionPolicyInput,
  commands: CommandClient = defaultCommandClient,
  decision?: { readonly confirmSplitElectorate?: boolean }): Promise<void> {
  await expectReply(commands.send(electionAction('configurePresidentialElection',
    { policy: { ...policy, eligibleVoterUids: [...policy.eligibleVoterUids] },
      ...(decision?.confirmSplitElectorate ? { confirmSplitElectorate: true } : {}) },
    'Claim the facilitator console before fixing election procedure.')));
}

export async function castPresidentialBallot(ballot: {
  readonly presidentCandidateId: string;
  readonly vicePresidentCandidateId?: string;
}, commands: CommandClient = defaultCommandClient): Promise<void> {
  await expectReply(commands.send(electionAction('castPresidentialBallot', {
    presidentCandidateId: ballot.presidentCandidateId,
    ...(ballot.vicePresidentCandidateId ? { vicePresidentCandidateId: ballot.vicePresidentCandidateId } : {}),
  })));
}

/** A refused resolution keeps the server failure as the CommandFailure cause, for the vacancy details. */
export async function resolvePresidentialElection(decision?: {
  readonly presidentCandidateId?: string;
  readonly vicePresidentCandidateId?: string;
  readonly confirmVicePresidentVacancy?: boolean;
}, commands: CommandClient = defaultCommandClient): Promise<void> {
  await expectReply(commands.send(electionAction('resolvePresidentialElection', {
    ...(decision?.presidentCandidateId ? { presidentCandidateId: decision.presidentCandidateId } : {}),
    ...(decision?.vicePresidentCandidateId ? { vicePresidentCandidateId: decision.vicePresidentCandidateId } : {}),
    ...(decision?.confirmVicePresidentVacancy ? { confirmVicePresidentVacancy: true } : {}),
  }, 'Claim the facilitator console before resolving an election.')));
}
