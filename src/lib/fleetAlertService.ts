import { useSessionStore } from '@/store/useSessionStore';
import type { ActionSpec } from './commandClient';

/** The server answers with the new alert state; the panel waits for the session projection. */
export type FleetRedAlertReply = Readonly<Record<string, unknown>>;

const objectReply = (data: unknown): FleetRedAlertReply | undefined =>
  typeof data === 'object' && data !== null ? data as FleetRedAlertReply : undefined;

/** Raise, update or stand down the fleetwide red alert against the current alert revision. */
export function fleetRedAlertAction(active: boolean, text?: string): ActionSpec<FleetRedAlertReply> {
  const { session, gmInstance } = useSessionStore.getState();
  return {
    callable: 'setFleetRedAlert',
    payload: {
      ...(active && text !== undefined ? { text: text.trim().toUpperCase() } : {}),
      active, expectedRevision: session?.fleetRedAlert?.revision ?? 0,
      ...(gmInstance ? { instanceId: gmInstance.id } : {}),
    },
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: objectReply,
  };
}
