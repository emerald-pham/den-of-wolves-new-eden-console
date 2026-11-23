import { useSessionStore } from '@/store/useSessionStore';
import type { ActionSpec } from './commandClient';
import type { AdmiralDirectiveKind } from '@/types/game';

/** The server answers with the directive state; the workspace waits for the session projection. */
export type AdmiralDirectiveReply = Readonly<Record<string, unknown>>;

/** Publish one fleet directive against the current directive revision. */
export function admiralDirectiveAction(kind: AdmiralDirectiveKind, text: string): ActionSpec<AdmiralDirectiveReply> {
  const { session, gmInstance } = useSessionStore.getState();
  return {
    callable: 'publishAdmiralDirectiveCommand',
    payload: {
      kind, text: text.trim(), expectedRevision: session?.admiralDirectives?.revision ?? 0,
      ...(gmInstance ? { instanceId: gmInstance.id } : {}),
    },
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: (data) => typeof data === 'object' && data !== null ? data as AdmiralDirectiveReply : undefined,
  };
}
