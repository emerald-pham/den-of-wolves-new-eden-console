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
