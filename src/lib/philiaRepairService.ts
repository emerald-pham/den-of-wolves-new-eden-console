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

/** Philia binding of the shared console-repair ability; its values live in `src/data/vessels/philia.ts`. */

export type PhiliaRepairCommand = ConsoleRepairCommand;
export type PhiliaRepairResult = ConsoleRepairResult;
export type PhiliaRepairStaleResult = ConsoleRepairStaleResult<'philia'>;
export type PhiliaRepairServiceResult = PhiliaRepairResult | PhiliaRepairStaleResult;
export type PhiliaRepairAuthorityBinding = ConsoleRepairAuthorityBinding;

export function hasCurrentPhiliaRepairAuthority(binding: PhiliaRepairAuthorityBinding): boolean {
  return hasCurrentConsoleRepairAuthority('philia', binding);
}

export function capturePhiliaRepairAuthority(
  session: GameSession,
  me: Player,
  command: PhiliaRepairCommand,
): PhiliaRepairAuthorityBinding {
  return captureConsoleRepairAuthority('philia', session, me, command);
}

/** One Philia console repair, sent through the command module. */
export function philiaRepairAction(command: PhiliaRepairCommand): ActionSpec<PhiliaRepairServiceResult> {
  return consoleRepairAction('philia', command);
}
