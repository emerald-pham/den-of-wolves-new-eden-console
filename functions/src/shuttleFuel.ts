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

/** Why a shuttle's own rules refuse an action: it needs fuel, or its allowance is already used (#691). */
export type ShuttleUseRefusalReason = 'shuttle-not-fuelled' | 'shuttle-allowance-used';

/**
 * A shuttle rule's refusal, thrown by the pure resolvers so the callable can attach its taxonomy
 * reason and the client can show its own fixed line (0.6.3, #691). The message is unchanged server
 * text for logs; it never reaches a player.
 */
export class ShuttleUseRefusal extends Error {
  constructor(readonly reason: ShuttleUseRefusalReason, message: string) {
    super(message);
    this.name = 'ShuttleUseRefusal';
  }
}
