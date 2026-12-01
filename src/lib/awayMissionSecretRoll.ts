import type { ReadSpec } from './commandClient';
import { hasSecretD6DifficultySite } from '../../functions/src/missionSecretDifficulty';

/** One committed secret d6 with the thresholds it set, for the current GM only. */
export interface AwayMissionSecretRoll {
  readonly opportunityId: string;
  readonly roll: number;
  readonly difficulty: number;
  readonly criticalThreshold: number;
}

/** Whether a mission projection has a committed secret d6 the facilitator may read. */
export function hasCommittedSecretRoll(state: Readonly<{ siteCode: string; status: string }>): boolean {
  return hasSecretD6DifficultySite(state.siteCode) && state.status !== 'active';
}

function isRoll(value: unknown): value is AwayMissionSecretRoll {
  if (typeof value !== 'object' || value === null) return false;
  const { opportunityId, roll, difficulty, criticalThreshold } = value as Record<string, unknown>;
  return typeof opportunityId === 'string' && opportunityId.length > 0 &&
    Number.isSafeInteger(roll) && (roll as number) >= 1 && (roll as number) <= 6 &&
    Number.isSafeInteger(difficulty) && Number.isSafeInteger(criticalThreshold);
}

/** The facilitator's read of a mission's committed secret d6 (card K). */
export function awayMissionSecretRollRead(
  missionId: string,
  instanceId: string,
): ReadSpec<readonly AwayMissionSecretRoll[]> {
  return {
    callable: 'readAwayMissionSecretRoll',
    payload: { missionId, instanceId },
    parseReply: (data, { sessionId }) => {
      if (typeof data !== 'object' || data === null) return undefined;
      const reply = data as Record<string, unknown>;
      if (reply.sessionId !== sessionId || reply.missionId !== missionId ||
          !Array.isArray(reply.rolls) || !reply.rolls.every(isRoll)) return undefined;
      return reply.rolls;
    },
  };
}
