import {
  captureConsoleRepairAuthority,
  consoleRepairAction,
  hasCurrentConsoleRepairAuthority,
} from './consoleRepairAbility';
import type {
  ConsoleRepairAuthorityBinding,
  ConsoleRepairCommand,
  ConsoleRepairResult,
  ConsoleRepairStaleResult,
} from './consoleRepairAbility';
import type { ActionSpec } from './commandClient';
import type { GameSession, Player } from '@/types/game';

/** Blacksmith binding of the shared console-repair ability; its values live in `src/data/vessels/blacksmith.ts`. */

export type BlacksmithRepairCommand = ConsoleRepairCommand;
export type BlacksmithRepairResult = ConsoleRepairResult;
export type BlacksmithRepairStaleResult = ConsoleRepairStaleResult<'blacksmith'>;
export type BlacksmithRepairServiceResult = BlacksmithRepairResult | BlacksmithRepairStaleResult;
export type BlacksmithRepairAuthorityBinding = ConsoleRepairAuthorityBinding;

export function hasCurrentBlacksmithRepairAuthority(binding: BlacksmithRepairAuthorityBinding): boolean {
  return hasCurrentConsoleRepairAuthority('blacksmith', binding);
}

export function captureBlacksmithRepairAuthority(
  session: GameSession,
  me: Player,
  command: BlacksmithRepairCommand,
): BlacksmithRepairAuthorityBinding {
  return captureConsoleRepairAuthority('blacksmith', session, me, command);
}

/** One Blacksmith console repair, sent through the command module. */
export function blacksmithRepairAction(command: BlacksmithRepairCommand): ActionSpec<BlacksmithRepairServiceResult> {
  return consoleRepairAction('blacksmith', command);
}
