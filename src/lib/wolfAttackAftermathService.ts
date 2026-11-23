import type { ActionSpec } from './commandClient';

export type WolfAttackAftermathChoice =
  | Readonly<{ action: 'doctor'; selectedShipIds: readonly string[] }>
  | Readonly<{ action: 'warrior-salvage' }>
  | Readonly<{ action: 'collect-scrap'; shuttleId: 'macaw' | 'boa'; targetShipId: string }>;

export interface WolfAttackAftermathReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly attackId: string;
  readonly requestId: string;
  readonly action: WolfAttackAftermathChoice['action'];
  readonly mitigated?: readonly Readonly<{
    shipId: string;
    casualtiesBefore: number;
    casualtiesAfter: number;
    casualtiesPrevented: number;
    foodSpent: number;
    waterSpent: number;
  }>[];
  readonly materialsGained?: number;
  readonly damageDice?: readonly number[];
  readonly targetShipId?: string;
  readonly shuttleId?: 'macaw' | 'boa';
  readonly scrapGained?: number;
}

/** One Doctor, Warrior or shuttle aftermath choice for a resolved Wolf attack, sent through the command module. */
export function wolfAttackAftermathAction(
  attackId: string,
  choice: WolfAttackAftermathChoice,
): ActionSpec<WolfAttackAftermathReply> {
  return {
    callable: 'resolveWolfAttackAftermath',
    payload: { attackId, ...choice },
    retryIdentity: JSON.stringify([attackId, choice]),
    offline: 'fail-fast',
    parseReply: (data, request) => {
      if (typeof data !== 'object' || data === null) return undefined;
      const reply = data as WolfAttackAftermathReply;
      return (reply.status === 'committed' || reply.status === 'replayed') &&
        reply.sessionId === request.sessionId && reply.attackId === attackId &&
        reply.requestId === request.requestId && reply.action === choice.action ? reply : undefined;
    },
  };
}
