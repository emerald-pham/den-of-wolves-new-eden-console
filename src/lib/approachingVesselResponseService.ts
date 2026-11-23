import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, defaultCommandClient, expectReply, type CommandClient } from './commandClient';
import type { ApproachingVesselResponseInput } from '@/types/crisis';

export async function recordApproachingVesselResponse(
  response: ApproachingVesselResponseInput,
  expectedResponseRevision: number,
  commands: CommandClient = defaultCommandClient,
): Promise<void> {
  const { session, gmCrisisState, gmInstance } = useSessionStore.getState();
  if (!session || !gmCrisisState || !gmInstance || gmInstance.sessionId !== session.id ||
      gmCrisisState.crisisKind !== 'approaching-vessel' || gmCrisisState.state !== 'debated') {
    throw new CommandFailure({ kind: 'invalid-phase', code: 'failed-precondition',
      message: 'Record the response only for the current debated Approaching Vessel crisis.' });
  }
  await expectReply(commands.send({
    callable: 'recordApproachingVesselResponse',
    payload: { instanceId: gmInstance.id, expectedCrisisRevision: gmCrisisState.revision, expectedResponseRevision,
      crisisId: gmCrisisState.crisisId, ...response },
    offline: 'fail-fast',
    // The recorded ruling is read back from the facilitator projection; the reply is only an acknowledgement.
    replyEchoesRequest: false,
    parseReply: (data) => typeof data === 'object' && data !== null ? data : undefined,
  }));
}
