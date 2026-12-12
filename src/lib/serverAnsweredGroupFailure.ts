import { isUncertainGroupAction } from './clientGuardError';

/**
 * Whether the server itself answered a group action with a failure that is never a refusal (#666 0.6.2 re-checks R2-c,
 * R3-1; the note side, N10): `internal`, `unknown` or `data-loss` whose message ends in a non-zero HTTP status, " [500]".
 * Only the Functions SDK's `_errorForResponse` writes that suffix, after an HTTP answer came back. Anything else, a
 * dropped connection ("[0]"), a 200 cut off mid-read or a message whose wording changed, stays a link failure.
 */
export function isServerAnsweredGroupFailure(cause: unknown): boolean {
  if (!isUncertainGroupAction(cause) || !(cause instanceof Error)) return false;
  const raw = cause.cause;
  if (typeof raw !== 'object' || raw === null || !('code' in raw) || typeof raw.code !== 'string') return false;
  const code = raw.code.replace(/^functions\//, '');
  const message = 'message' in raw && typeof raw.message === 'string' ? raw.message : '';
  return (code === 'internal' || code === 'unknown' || code === 'data-loss') && /\[[1-9]\d*\]$/.test(message);
}
