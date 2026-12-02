import type { Seat } from '@/types/game';

export type AegisBattleSheetOperator = 'executive-officer' | 'admiral';

/**
 * #628 owner decision: the Executive Officer operates the AEGIS Battle Sheet
 * while one is seated; with that seat vacant, the Admiral does. The server
 * decides every Battle Sheet action; this only chooses which console shows the
 * controls. Before the seat list loads, nobody is named (null).
 */
export function aegisBattleSheetOperator(seats: readonly Seat[]): AegisBattleSheetOperator | null {
  if (seats.length === 0) return null;
  const executiveOfficerSeated = seats.some((seat) => (seat.roleId ?? seat.id) === 'executive-officer' &&
    (seat.status === 'claimed' || (typeof seat.holderUid === 'string' && seat.holderUid.length > 0)));
  return executiveOfficerSeated ? 'executive-officer' : 'admiral';
}

export function aegisBattleSheetOperatorName(operator: AegisBattleSheetOperator): string {
  return operator === 'admiral' ? 'Admiral' : 'Executive Officer';
}
