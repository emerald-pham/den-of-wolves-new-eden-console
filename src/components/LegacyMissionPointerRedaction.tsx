import { useEffect } from 'react';
import { useCommandClient } from '@/lib/commandClientContext';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';

/** Session and facilitator instance pairs already asked in this tab. */
const asked = new Set<string>();

/**
 * Asks the server once per session and facilitator instance to redact every
 * pre-0.5.77 card K member pointer (#461), so no mission's secret roll has to
 * be opened first. The server rechecks the current GM; it reveals nothing and
 * a repeat writes nothing, so a failure is left for the next facilitator view.
 */
export default function LegacyMissionPointerRedaction() {
  const commands = useCommandClient();
  const isGm = useSessionStore(selectIsGm);
  const sessionId = useSessionStore((s) => s.session?.id);
  const instanceId = useSessionStore((s) => s.gmInstance?.id);
  const live = useSessionStore((s) => s.connection === 'live' && s.sessionSnapshotFreshness === 'server');
  useEffect(() => {
    if (!isGm || !live || !sessionId || !instanceId) return;
    const key = JSON.stringify([sessionId, instanceId]);
    if (asked.has(key)) return;
    asked.add(key);
    void commands.read({
      callable: 'redactLegacyAwayMissionPointers',
      payload: { instanceId },
      parseReply: (data, request) => typeof data === 'object' && data !== null &&
        (data as Record<string, unknown>).sessionId === request.sessionId ? data : undefined,
    }).then((outcome) => { if (outcome.kind !== 'reply') asked.delete(key); });
  }, [commands, instanceId, isGm, live, sessionId]);
  return null;
}
