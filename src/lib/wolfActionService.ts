import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, type ActionSpec } from './commandClient';

export interface WolfIntelligenceReply {
  readonly status: 'committed';
  readonly type: 'wolf-intelligence';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly coverRoleId: string;
  readonly message: string;
  readonly suspicion: number;
}

export interface WolfHomingBeaconReply {
  readonly status: 'committed';
  readonly type: 'wolf-homing-beacon';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cycle: number;
  readonly revision: number;
  readonly coverRoleId: string;
  readonly groupId: string;
  readonly coordinate: string;
  readonly dueCycle: number;
  readonly arrivalTiming: 'after-cycle-start';
  readonly suspicion: number;
}

/** The current active cycle for a Wolf holder, or a refusal in player copy. */
function wolfCycle(phaseMessage: string, holderMessage: string): number {
  const { session, privateLoyalty } = useSessionStore.getState();
  const cycle = session?.currentTurn;
  if (!session || session.phase !== 'active' || !Number.isSafeInteger(cycle) || (cycle as number) < 1) {
    throw new CommandFailure({ kind: 'invalid-phase', code: 'failed-precondition',
      message: phaseMessage });
  }
  if (privateLoyalty?.kind !== 'wolf-agent' && privateLoyalty?.kind !== 'wolf-cult') {
    throw new CommandFailure({ kind: 'unauthorized', code: 'permission-denied',
      message: holderMessage });
  }
  return cycle as number;
}

function committed<Reply extends { status: string; type: string; sessionId: string }>(type: Reply['type']) {
  return (data: unknown, request: { sessionId: string }): Reply | undefined => {
    const reply = data as Reply;
    return reply.status === 'committed' && reply.type === type && reply.sessionId === request.sessionId ? reply : undefined;
  };
}

/** Schedule next-cycle pressure at the current server-owned fleet system. */
export function wolfHomingBeaconAction(): ActionSpec<WolfHomingBeaconReply> {
  return {
    callable: 'submitWolfHomingBeacon',
    payload: { expectedCycle: wolfCycle('Homing beacons are available only during an active cycle.',
      'Only a Wolf holder can deploy a homing beacon.') },
    offline: 'fail-fast',
    parseReply: committed<WolfHomingBeaconReply>('wolf-homing-beacon'),
  };
}

/** Send the current Wolf holder's short message to its private handler channel. */
export function wolfIntelligenceAction(message: string): ActionSpec<WolfIntelligenceReply> {
  const expectedCycle = wolfCycle('Wolf intelligence is available only during an active cycle.',
    'Only a Wolf holder can send Wolf intelligence.');
  const text = message.trim();
  if (!text || text.length > 240) {
    throw new CommandFailure({ kind: 'malformed-input', code: 'invalid-argument',
      message: 'Enter a handler message of 240 characters or fewer.' });
  }
  return {
    callable: 'submitWolfIntelligence',
    payload: { expectedCycle, message: text },
    offline: 'fail-fast',
    parseReply: committed<WolfIntelligenceReply>('wolf-intelligence'),
  };
}
