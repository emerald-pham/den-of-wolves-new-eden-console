import type { WolfAttackMemberView } from '@/types/game';

export type AegisBattleSheetOperator = 'executive-officer' | 'admiral';

/**
 * #628 owner decision: the Executive Officer operates the AEGIS Battle Sheet
 * while one is seated; with that seat vacant, the Admiral does. The server
 * decides every Battle Sheet action and publishes which console operates the
 * sheet in the member attack audience while an attack is declared (#628
 * review R3). This only chooses which console shows the controls, and reads
 * that published operator rather than the seat records: a presence lapse opens
 * the seat while the server still seats the bound Executive Officer. With no
 * declared attack or no published operator, nobody is named (null).
 */
export function aegisBattleSheetOperator(view: WolfAttackMemberView | null): AegisBattleSheetOperator | null {
  if (!view || view.status !== 'declared') return null;
  return view.battleSheetOperator ?? null;
}

export function aegisBattleSheetOperatorName(operator: AegisBattleSheetOperator): string {
  return operator === 'admiral' ? 'Admiral' : 'Executive Officer';
}
