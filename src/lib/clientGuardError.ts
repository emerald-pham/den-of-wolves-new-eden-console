/**
 * A refusal the client authored before or after sending a command: its message
 * is static client copy that is safe to show the player. Panels render a caught
 * error's text only when it is one of these or a CommandFailure; any other
 * error (a server failure or an engine TypeError) gets normalised or fallback copy.
 */
export class ClientGuardError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'ClientGuardError';
  }
}

/** The refusal a private read gives when the session authority moved while it was in flight (#672 N10). */
export const OUTDATED_PRIVATE_VIEW_MESSAGE =
  'The session or player authority changed before this private view arrived.';

/** Whether a private read came back outdated, so reading again is safe and expected. */
export function isOutdatedPrivateView(cause: unknown): boolean {
  return cause instanceof ClientGuardError && cause.message === OUTDATED_PRIVATE_VIEW_MESSAGE;
}

/** The guard a fleet command gives when its transport failed, so the server may or may not have it (#666 RN1). */
export const UNCERTAIN_GROUP_ACTION_MESSAGE =
  'The group action result is uncertain. Retry the exact action while this live context remains current.';

/** Whether a fleet command's transport failed; retrying the same action replays the same request. */
export function isUncertainGroupAction(cause: unknown): boolean {
  return cause instanceof ClientGuardError && cause.message === UNCERTAIN_GROUP_ACTION_MESSAGE;
}

/** The guard a fleet command gives when a reply came back but did not confirm this request; its attempt is kept. */
export const UNCONFIRMED_GROUP_ACTION_MESSAGE = 'The group action result is uncertain. Retry the exact action.';

/** Whether a fleet command's reply did not confirm it; retrying the same action replays the same request (#666 N9). */
export function isUnconfirmedGroupAction(cause: unknown): boolean {
  return cause instanceof ClientGuardError && cause.message === UNCONFIRMED_GROUP_ACTION_MESSAGE;
}

/**
 * The refusal a fleet command gives while an earlier uncertain attempt of the same kind is kept: only that exact
 * attempt may be sent again, so it cannot post twice. It carries the kept attempt's text, so a panel can name it
 * in member words (#666 review R2-3).
 */
export class UncertainActionPendingError extends ClientGuardError {
  readonly pendingText: string | undefined;
  constructor(message: string, pendingText: string | undefined) {
    super(message);
    this.name = 'UncertainActionPendingError';
    this.pendingText = pendingText;
  }
}

/** The kept attempt's text when a fleet command was refused because that attempt is still uncertain. */
export function pendingUncertainActionText(cause: unknown): string | undefined {
  return cause instanceof UncertainActionPendingError ? cause.pendingText : undefined;
}
