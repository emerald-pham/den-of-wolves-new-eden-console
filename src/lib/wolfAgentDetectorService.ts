import type { WolfAgentDetectorReport } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import type { ActionSpec } from './commandClient';
import { parseWolfAgentDetectorReport } from './firestore';
import { captureSessionAuthority, isCurrentSessionAuthority } from './sessionMutationAuthority';

/** The current Shepherd Scientist holding Endeavour in an active cycle, or null. */
function currentScientistOrNull(): Readonly<{ sessionId: string; uid: string; cycle: number }> | null {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.endeavour;
  const cycle = session?.currentTurn;
  if (!session || !me?.uid || me.sessionId !== session.id || me.role !== 'player' ||
      me.assignedRoleId !== 'shepherd-scientist' || me.activeConsoleRoleId !== 'shepherd-scientist' ||
      !session.activeRoleIds?.includes('shepherd-scientist') || session.phase !== 'active' ||
      control?.ownerRoleId !== 'shepherd-scientist' || control.holderUid !== me.uid ||
      typeof cycle !== 'number' || !Number.isSafeInteger(cycle) || cycle < 1) return null;
  return { sessionId: session.id, uid: me.uid, cycle };
}

/** Run a single server-randomized test from the Scientist's current authority snapshot. */
export function wolfAgentDetectorTestAction(
  targetUid: string,
  expectedRevision: number,
): ActionSpec<WolfAgentDetectorReport> {
  const authority = currentScientistOrNull();
  if (!authority) throw new Error('Reconnect as the current Shepherd Scientist holding Endeavour.');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetUid) || targetUid === authority.uid ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error('Choose another current player and refresh the detector allowance.');
  }
  const checkpoint = captureSessionAuthority(authority.sessionId, authority.uid);
  const payload = { expectedCycle: authority.cycle, expectedRevision, targetUid };
  return {
    callable: 'runWolfAgentDetectorTest',
    payload,
    retryIdentity: JSON.stringify(payload),
    offline: 'fail-fast',
    parseReply: (data, request) => {
      const current = currentScientistOrNull();
      if (request.sessionId !== authority.sessionId || !isCurrentSessionAuthority(checkpoint) ||
          current?.sessionId !== authority.sessionId || current.uid !== authority.uid ||
          current.cycle !== authority.cycle) return undefined;
      const report = parseWolfAgentDetectorReport(data, authority.sessionId, authority.uid);
      return report && report.requestId === request.requestId && report.cycle === authority.cycle &&
        report.revision === expectedRevision + 1 && report.targetUid === targetUid ? report : undefined;
    },
  };
}
