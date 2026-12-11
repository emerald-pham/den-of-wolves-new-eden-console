/**
 * The session's shuttle fuel record, read the same way by every shuttle callable (#691).
 *
 * Nothing stores the record before the first maintenance step of the game, so in cycle 1 a
 * missing record means no shuttle has been fuelled yet: an unfuelled ability still works, and a
 * fuelled one is refused for want of fuel. A missing entry for one shuttle means that shuttle is
 * unfuelled. A stored value that is not a record of true or false is malformed, and this returns
 * null so the caller refuses.
 */
export function readShuttleFuelled(stored: unknown): Readonly<Record<string, boolean>> | null {
  if (stored === undefined) return {};
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return null;
  const entries = Object.entries(stored);
  if (entries.some(([, value]) => typeof value !== 'boolean')) return null;
  return Object.fromEntries(entries) as Record<string, boolean>;
}
