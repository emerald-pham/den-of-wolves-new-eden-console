import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, type ActionSpec } from './commandClient';

export interface AndroidProofReply {
  readonly disclosed: boolean;
}

/** Voluntarily publish the current Android holder's own non-Wolf proof. */
export function androidProofAction(): ActionSpec<AndroidProofReply> {
  if (useSessionStore.getState().privateLoyalty?.kind !== 'android') {
    throw new CommandFailure({ kind: 'unauthorized', code: 'permission-denied',
      message: 'Only the Android holder can disclose Android proof.' });
  }
  return {
    callable: 'revealAndroidProof',
    payload: {},
    offline: 'fail-fast',
    // The server answers with the disclosure flag, which carries no request id.
    replyEchoesRequest: false,
    parseReply: (data) => typeof data === 'object' && data !== null &&
      typeof (data as Record<string, unknown>).disclosed === 'boolean' ? data as AndroidProofReply : undefined,
  };
}
