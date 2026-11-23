import { useSessionStore } from '@/store/useSessionStore';
import {
  CommandFailure,
  defaultCommandClient,
  expectReply,
  type ActionSpec,
  type CommandClient,
} from './commandClient';
import type { PoliticalCapitalAction, PresidentActionKind } from '@/types/game';

/** The server answers with the new workspace or ledger state; panels wait for the session projection. */
type ProjectionReply = Readonly<Record<string, unknown>>;

function presidentAction(callable: string, payload: Readonly<Record<string, unknown>>): ActionSpec<ProjectionReply> {
  const { gmInstance } = useSessionStore.getState();
  return {
    callable,
    payload: { ...payload, ...(gmInstance ? { instanceId: gmInstance.id } : {}) },
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: (data) => typeof data === 'object' && data !== null ? data as ProjectionReply : undefined,
  };
}

export async function recordPresidentAction(kind: PresidentActionKind, text: string,
  commands: CommandClient = defaultCommandClient): Promise<void> {
  const { session } = useSessionStore.getState();
  await expectReply(commands.send(presidentAction('recordPresidentActionCommand', {
    kind, text: text.trim(), expectedRevision: session?.presidentWorkspace?.revision ?? 0,
  })));
}

export async function updatePoliticalCapital(action: PoliticalCapitalAction,
  commands: CommandClient = defaultCommandClient): Promise<void> {
  const { session } = useSessionStore.getState();
  const crisis = session?.resolvedCrisisOutcome;
  if (!crisis) {
    throw new CommandFailure({ kind: 'invalid-phase', code: 'failed-precondition',
      message: 'A resolved crisis outcome is required.' });
  }
  await expectReply(commands.send(presidentAction('updatePoliticalCapital', {
    action, crisisId: crisis.crisisId, crisisRevision: crisis.revision,
    expectedRevision: session?.politicalCapital?.revision ?? 0,
  })));
}

export async function recordPresidentialVisit(shipId: string,
  commands: CommandClient = defaultCommandClient): Promise<void> {
  const { session } = useSessionStore.getState();
  await expectReply(commands.send(presidentAction('recordPresidentialVisit', {
    shipId,
    expectedCapitalRevision: session?.politicalCapital?.revision ?? 0,
    expectedVesselRevision: session?.vesselActionRevisions?.[shipId] ?? 0,
  })));
}
