import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';

export const COMMAND_ERROR_KINDS = [
  'unauthenticated',
  'unauthorized',
  'invalid-phase',
  'stale-revision',
  'conflict',
  'malformed-input',
  'unavailable-service',
  'terminal-session',
  'station-selection-required',
] as const;

export type CommandErrorKind = (typeof COMMAND_ERROR_KINDS)[number];

/** What a player should do after a request id conflict, kept in every such refusal. */
export const REQUEST_RECOVERY_GUIDANCE =
  'Refresh or resume the authoritative result before retrying; start a new action only after confirming the intended action was not applied.';

/**
 * A refusal a console cannot foresee, which the client turns into its own line
 * (#660). The client never shows the server's text, so without one the player
 * reads only the generic line of the refusal's kind.
 */
export type CommandRefusalReason = 'ship-in-mutiny' | 'scout-target-unavailable' | 'fleet-part-shuttle-away' |
  /** 0.6.3 (#691): a shuttle action that needs fuel, or a shuttle allowance already used. */
  'shuttle-not-fuelled' | 'shuttle-allowance-used' |
  /** 0.6.3 (#681): an unreadable escape record, and the loss it holds back. */
  'escape-record-unreadable' | 'escape-record-blocks-loss' |
  /** #596 (0.6.3): a connected player's station pointer names a seat they do not hold. */
  'station-pointer-stale' |
  /** #596 (0.6.3, risk review B1): a kicked player record cannot take a replacement role. */
  'replacement-target-kicked';

/**
 * Attach a non-secret, machine-readable taxonomy discriminant to a callable
 * error. Human text remains useful for logs, while clients classify by this
 * stable detail instead of guessing from prose.
 */
export function commandError(
  code: FunctionsErrorCode,
  message: string,
  kind: CommandErrorKind,
  reason?: CommandRefusalReason,
): HttpsError {
  return new HttpsError(code, message, reason ? { commandError: kind, reason } : { commandError: kind });
}
