import type { GameSession, MemberNebulaLoss, ShipActionClosure, ShipActionClosureReason } from '@/types/game';

/**
 * Session parsing for the server's `shipActionClosures` (see
 * `functions/src/shipActionClosures.ts`). This module sits in the session
 * runtime chunk, so the crew copy for each reason lives in the lazily loaded
 * `shipActionClosureStatus.ts`; a new reason is one more entry in each.
 */
const REASONS: readonly ShipActionClosureReason[] = ['reached-new-eden', 'lost-in-nebula', 'reactor-given-to-station'];

const count = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every well-formed stored closure; anything malformed is left out. */
export function parseShipActionClosures(value: unknown): Readonly<Record<string, ShipActionClosure>> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([shipId, raw]) => {
    if (!/^[\w-]{1,80}$/.test(shipId) || !isRecord(raw) ||
        !REASONS.includes(raw.reason as ShipActionClosureReason) || !count(raw.cycle)) return [];
    const lost = raw.reason === 'lost-in-nebula';
    const keys = lost ? ['reason', 'cycle', 'populationLost'] : ['reason', 'cycle', 'via'];
    if (Object.keys(raw).some((key) => !keys.includes(key)) || (lost && !count(raw.populationLost)) ||
        (raw.via !== undefined && raw.via !== 'ring' && raw.via !== 'nebula')) return [];
    const closure: ShipActionClosure = lost
      ? { reason: 'lost-in-nebula', cycle: raw.cycle as number, populationLost: raw.populationLost as number }
      : { reason: raw.reason as ShipActionClosureReason, cycle: raw.cycle as number,
        ...(raw.via ? { via: raw.via as 'ring' | 'nebula' } : {}) };
    return [[shipId, closure]];
  }));
}

export function shipActionClosureFor(
  session: Pick<GameSession, 'shipActionClosures'> | null | undefined,
  shipId: string,
): ShipActionClosure | undefined {
  return session?.shipActionClosures?.[shipId];
}

/**
 * The member read's `currentMemberNebulaLoss`: the reader's lost ship's open
 * die face and rules edition. Anything else, including a hidden value, is dropped.
 */
export function parseMemberNebulaLoss(value: unknown): MemberNebulaLoss | undefined {
  if (!isRecord(value) || Object.keys(value).some((key) => !['shipId', 'face', 'edition'].includes(key)) ||
      typeof value.shipId !== 'string' || !/^[\w-]{1,80}$/.test(value.shipId) ||
      !Number.isSafeInteger(value.face) || (value.face as number) < 1 || (value.face as number) > 6 ||
      (value.edition !== 'home' && value.edition !== 'deluxe')) return undefined;
  return { shipId: value.shipId, face: value.face as number, edition: value.edition };
}
