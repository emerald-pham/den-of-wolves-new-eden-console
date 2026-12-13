import { shipDisplayName } from '@/data/shipNames';
/**
 * Stable client-facing classification for callable command failures.
 *
 * Firebase's transport code remains available in `code` for diagnostics and
 * compatibility. The UI uses `kind` and the static guidance below so server
 * messages or details never become player-facing copy by accident.
 */
export const COMMAND_ERROR_KINDS = [
  'unauthenticated',
  'unauthorized',
  'invalid-phase',
  'stale-revision',
  'conflict',
  'malformed-input',
  'rate-limited',
  'unavailable-service',
  'terminal-session',
  'station-selection-required',
  'unknown',
] as const;

export type CommandErrorKind = (typeof COMMAND_ERROR_KINDS)[number];

export interface NormalizedCommandError {
  readonly kind: CommandErrorKind;
  /** Canonical Firebase code, with the `functions/` prefix removed. */
  readonly code: string;
  /** Safe, static guidance suitable for player-facing rendering. */
  readonly message: string;
  /** Optional server-provided wait hint, bounded before it reaches the UI. */
  readonly retryAfterSeconds?: number;
  /** Set when the client refused before sending, so the outcome is known: nothing committed. */
  readonly notSent?: true;
  /** Set on a rate-limited resume: the app reconnects by itself when the wait ends (#692). */
  readonly reconnectsAutomatically?: true;
}

export interface CommandErrorDetails {
  readonly commandError?: unknown;
  readonly kind?: unknown;
  readonly reason?: unknown;
  readonly retryAfterSeconds?: unknown;
}

const MAX_RETRY_AFTER_SECONDS = 60 * 60;

const GUIDANCE: Readonly<Record<CommandErrorKind, string>> = {
  unauthenticated: 'Sign in again before sending this command.',
  unauthorized: 'This command is not available to the current station.',
  'invalid-phase': 'This command is unavailable during the current phase. Wait for the live state and retry.',
  'stale-revision': 'The live session changed before this command committed. Refresh the live state and retry.',
  conflict: 'Another command won this update. Refresh the live state and retry.',
  'malformed-input': 'The command could not be understood. Check the entered values and try again.',
  'rate-limited': 'This session is receiving too many requests. Wait for the displayed interval, then retry.',
  'unavailable-service': 'The fleet service is temporarily unavailable. Reconnect and retry.',
  'terminal-session': 'This session is no longer available. Return to the landing screen to join another session.',
  'station-selection-required': 'Your previous station is no longer available. Return to station select and reselect your role.',
  unknown: 'The command could not be completed. Refresh the live state and try again.',
};

/** Added to the reselect instruction when a queued action was not completed. */
export const QUEUED_COMMAND_NOT_COMPLETED =
  'A queued action from before the change was not completed. Review the live state before retrying.';

/** The same, when an action queued after the change (or at an unknown time) was not completed (#461 story 48). */
export const QUEUED_COMMAND_AFTER_CHANGE_NOT_COMPLETED =
  'A queued action was not completed. Review the live state before retrying.';

const FIREBASE_CODES = new Set([
  'ok',
  'cancelled',
  'unknown',
  'invalid-argument',
  'deadline-exceeded',
  'not-found',
  'already-exists',
  'permission-denied',
  'resource-exhausted',
  'failed-precondition',
  'aborted',
  'out-of-range',
  'unimplemented',
  'internal',
  'unavailable',
  'data-loss',
  'unauthenticated',
]);

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function rawCode(cause: unknown): string {
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return 'unknown';
  const code = readString(cause.code) ?? 'unknown';
  return code.replace(/^functions\//, '');
}

function details(cause: unknown): CommandErrorDetails | undefined {
  if (typeof cause !== 'object' || cause === null) return undefined;
  const direct = 'details' in cause ? cause.details : undefined;
  const customData = 'customData' in cause && typeof cause.customData === 'object' &&
    cause.customData !== null ? cause.customData as Record<string, unknown> : undefined;
  const serverResponse = customData?.serverResponse;
  const nested = typeof serverResponse === 'object' && serverResponse !== null
    ? (serverResponse as Record<string, unknown>).details
    : undefined;
  const value = direct ?? nested;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as CommandErrorDetails;
}

/** A server-declared limiter rejection is safe to retry after its wait hint, not as an ambiguous transport failure. */
export function isRateLimitedCommandError(cause: unknown): boolean {
  return details(cause)?.commandError === 'rate-limited';
}

function detailKind(cause: unknown): CommandErrorKind | undefined {
  const value = details(cause);
  const direct = typeof cause === 'object' && cause !== null && 'kind' in cause
    ? cause.kind
    : undefined;
  const candidate = value?.commandError ?? value?.kind ?? direct;
  return typeof candidate === 'string' &&
    (COMMAND_ERROR_KINDS as readonly string[]).includes(candidate)
    ? candidate as CommandErrorKind
    : undefined;
}

function retryAfterSeconds(cause: unknown): number | undefined {
  const value = details(cause)?.retryAfterSeconds ?? (
    typeof cause === 'object' && cause !== null && 'retryAfterSeconds' in cause
      ? cause.retryAfterSeconds
      : undefined
  );
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_RETRY_AFTER_SECONDS
    ? value
    : undefined;
}

function codeKind(code: string): CommandErrorKind {
  switch (code) {
    case 'unauthenticated': return 'unauthenticated';
    case 'permission-denied': return 'unauthorized';
    case 'invalid-argument': return 'malformed-input';
    case 'already-exists':
    case 'aborted': return 'conflict';
    case 'unavailable':
    case 'deadline-exceeded':
    case 'resource-exhausted':
    case 'internal':
    case 'unknown': return 'unavailable-service';
    default: return 'unknown';
  }
}

/** Return the canonical transport code for retry/queue decisions. */
export function commandErrorCode(cause: unknown): string {
  return rawCode(cause);
}

/**
 * Normalize a callable error or a structured stale reply without inspecting
 * free-form server text. Failed-precondition and not-found remain unknown
 * unless the server supplies an explicit taxonomy detail; a missing session,
 * ship, seat, or phase must not be guessed from a message.
 */
/** The facilitator's reason and remedy when the server holds the cycle for an unconfirmed fleet partition (#646). */
export const FLEET_PARTITION_HOLD = {
  reason: 'A fleet group has ships in more than one system.',
  remedy: 'Confirm separated fleet groups in the fleet group panel, then advance the cycle.',
} as const;

/** Whether the server refused a cycle advance until the separated fleet groups are confirmed. */
export function isFleetPartitionHold(cause: unknown): boolean {
  return rawCode(cause) === 'failed-precondition' && details(cause)?.reason === 'fleet-partition-unconfirmed';
}

/**
 * The client's tag for loginGmAccess's permission-denied, which the callable raises only for a
 * wrong password (#666 n9, N9). The hold and Settings say so plainly, not the station guidance.
 */
export const GM_ACCESS_PASSWORD_REFUSED_REASON = 'gm-access-password-refused';
const GM_ACCESS_PASSWORD_REFUSED = 'GM access password not accepted. Check the password and try again.';

/** The server's pursuit emergency refusals; a console closed by the pause says the same line (#679). */
export const PURSUIT_EMERGENCY_PAUSE =
  'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
export const PURSUIT_EMERGENCY_OFFERED_PAUSE = 'Gameplay is paused until pursuit drops below 10. ' +
  'The facilitator offered an emergency jump; take it from a Jump Drive console.';
export const SPLIT_FLEET_RULING_PAUSE =
  'Gameplay is paused for the whole fleet while the facilitator makes a ruling.';

/**
 * The pursuit emergency pause holds the whole fleet (#655). While the fleet is
 * split the refusal names no ships and no emergency (655-A-parity): parts may not
 * communicate (Facilitator's Guide, "Other adjudications"). An older server's
 * list of known paused ships also means the fleet is split; its names are dropped.
 */
function pursuitEmergencyPauseMessage(cause: unknown): string | undefined {
  const value = details(cause);
  if (rawCode(cause) !== 'failed-precondition') return undefined;
  // Review 6 N1: a split fleet's refusal names only a ruling.
  if (value?.reason === 'fleet-ruling-pause') return SPLIT_FLEET_RULING_PAUSE;
  if (value?.reason !== 'pursuit-emergency-window') return undefined;
  const ids = (value as { readonly pausedShipIds?: unknown }).pausedShipIds;
  const knownPausedPart = Array.isArray(ids) && ids.length > 0 &&
    ids.every(id => typeof id === 'string' && shipDisplayName(id) !== undefined);
  if ((value as { readonly fleetSplit?: unknown }).fleetSplit === true || knownPausedPart) return SPLIT_FLEET_RULING_PAUSE;
  // #655 N4: an unsplit fleet's window, once offered, waits for the crew to take the jump.
  return (value as { readonly windowStatus?: unknown }).windowStatus === 'offered'
    ? PURSUIT_EMERGENCY_OFFERED_PAUSE : PURSUIT_EMERGENCY_PAUSE;
}

/** #660: refusals a console cannot foresee, each with its own static line. */
const SHIP_IN_MUTINY = 'This ship is in mutiny. It can’t act until the facilitator installs a new captain.';
const SCOUT_TARGET_UNAVAILABLE =
  'That system is out of this scout’s range, or its request for this cycle is already used.';
/**
 * #660 round 2 (review N1): a shuttle docked with another part of a split fleet; nothing about that
 * ship. 0.6.0 (review R2-N1): every console normalises this reason, so the shared line names no
 * action; a console that knows its action, as the scout console does, says it in its own line.
 */
const SHUTTLE_IN_OTHER_PART = 'Your shuttle is docked with another part of the fleet. ' +
  'It can’t act until it docks in your part of the fleet.';

/**
 * 0.6.3 (#691): a shuttle action the server refuses for want of fuel, or because the shuttle's
 * allowance for that console, ship or cycle is used. A race can reach either after the console
 * enabled the control, so each says why rather than reading as a lost race.
 */
const SHUTTLE_NOT_FUELLED =
  'This shuttle isn’t fuelled this cycle. This action needs the fuel it gets in Team Phase maintenance.';
const SHUTTLE_ALLOWANCE_USED =
  'This shuttle has already used its allowance for that console, that ship or this cycle. It resets next cycle.';
/** 0.6.3 (#681, 660-681 review N1): an unreadable escape record, with the facilitator's repair. */
const ESCAPE_RECORD_REPAIR = 'The facilitator can fix it with Repair escape record in Facilitator replacement roles.';
// 0.6.4 (0.6.3 lane risk review N3.1): the command was refused, not held; it goes through only when sent again.
const ESCAPE_RECORD_UNREADABLE =
  `A crew escape record can’t be read, so this action can’t go ahead. ${ESCAPE_RECORD_REPAIR} Then try again.`;
const ESCAPE_RECORD_BLOCKS_LOSS = 'A crew member’s escape record can’t be read, so this ship can’t be lost with ' +
  `them aboard. Nothing was rolled. ${ESCAPE_RECORD_REPAIR}`;

/** Whether the server refused because the caller's shuttle is docked with another part of a split fleet (#660). */
export function isShuttleInOtherPartRefusal(cause: unknown): boolean {
  return rawCode(cause) === 'permission-denied' && details(cause)?.reason === 'fleet-part-shuttle-away';
}

/**
 * Whether the server refused because gameplay is paused for the fleet (#655, #679). A server from
 * before 0.6.0 checks the pause before its exact replay, so this refusal may answer the retry of a
 * request it already recorded: a console keeps that request to retry (#660 round 2, review SF2).
 */
export function isFleetPauseRefusal(cause: unknown): boolean {
  const reason = details(cause)?.reason;
  return rawCode(cause) === 'failed-precondition' &&
    (reason === 'pursuit-emergency-window' || reason === 'fleet-ruling-pause');
}

/**
 * The static line for a server refusal whose taxonomy reason names why, or undefined when it
 * carries none this client knows. A console that cannot foresee the refusal shows this line; the
 * server's own text never reaches a player.
 */
export function commandRefusalReasonLine(cause: unknown): string | undefined {
  if (rawCode(cause) !== 'failed-precondition') {
    if (rawCode(cause) !== 'permission-denied') return undefined;
    switch (details(cause)?.reason) {
      case GM_ACCESS_PASSWORD_REFUSED_REASON: return GM_ACCESS_PASSWORD_REFUSED;
      case 'fleet-part-shuttle-away': return SHUTTLE_IN_OTHER_PART;
      default: return undefined;
    }
  }
  switch (details(cause)?.reason) {
    case 'capybara-damage-deck-exhausted':
      return 'Capybara’s damage deck is exhausted. Ask the facilitator to rule on the next damage result.';
    case 'ship-in-mutiny': return SHIP_IN_MUTINY;
    case 'scout-target-unavailable': return SCOUT_TARGET_UNAVAILABLE;
    case 'shuttle-not-fuelled': return SHUTTLE_NOT_FUELLED;
    case 'shuttle-allowance-used': return SHUTTLE_ALLOWANCE_USED;
    case 'escape-record-unreadable': return ESCAPE_RECORD_UNREADABLE;
    case 'escape-record-blocks-loss': return ESCAPE_RECORD_BLOCKS_LOSS;
    default:
      return isFleetPartitionHold(cause)
        ? `Cycle advance held: a fleet group has ships in more than one system. ${FLEET_PARTITION_HOLD.remedy}`
        : pursuitEmergencyPauseMessage(cause);
  }
}

/**
 * Errors this module produced. A stored notice is already normalised and has
 * lost the server's details, so normalising it again would drop its
 * reason-specific copy (typography review 4, mn-3). Identity, not shape, marks
 * it: a hand-built notice still passes through the normaliser.
 */
const NORMALIZED_ERRORS = new WeakSet<object>();

/** Normalise a cause for display, leaving one this module already normalised as it is. */
export function commandErrorForDisplay(cause: unknown): NormalizedCommandError {
  return typeof cause === 'object' && cause !== null && NORMALIZED_ERRORS.has(cause)
    ? cause as NormalizedCommandError
    : normalizeCommandError(cause);
}

export function normalizeCommandError(cause: unknown): NormalizedCommandError {
  const code = rawCode(cause);
  const explicit = detailKind(cause);
  const structured = typeof cause === 'object' && cause !== null &&
    'status' in cause && cause.status === 'stale';
  const kind = explicit ?? (structured ? 'stale-revision' : codeKind(code));
  const isFirebaseCode = FIREBASE_CODES.has(code) || code.startsWith('functions/');
  const message = commandRefusalReasonLine(cause) ?? (kind === 'unknown' && !isFirebaseCode &&
    typeof cause === 'object' && cause !== null && 'message' in cause &&
    typeof cause.message === 'string'
    ? cause.message.slice(0, 240)
    : GUIDANCE[kind]);
  const wait = retryAfterSeconds(cause);
  const normalized: NormalizedCommandError = wait === undefined
    ? { kind, code, message }
    : { kind, code, message, retryAfterSeconds: wait };
  NORMALIZED_ERRORS.add(normalized);
  return normalized;
}

/** The line for a rate-limited session resume, which the app retries by itself (#692). */
export const RESUME_RATE_LIMITED =
  'Too many reconnect requests reached the fleet link. This console reconnects automatically when the wait ends.';

/**
 * The notice for a rate-limited session resume: the limiter's wait, with the line that says the
 * console reconnects by itself rather than asking the player to retry (#692).
 */
export function resumeRateLimitedNotice(cause: unknown): NormalizedCommandError {
  const wait = retryAfterSeconds(cause);
  const notice: NormalizedCommandError = {
    kind: 'rate-limited',
    code: 'resource-exhausted',
    message: RESUME_RATE_LIMITED,
    reconnectsAutomatically: true,
    ...(wait === undefined ? {} : { retryAfterSeconds: wait }),
  };
  NORMALIZED_ERRORS.add(notice);
  return notice;
}

export function commandErrorGuidance(kind: CommandErrorKind): string {
  return GUIDANCE[kind];
}
