import type { CommandReplayAudit, CommandRevisionField } from './commandReceipt';

/**
 * Small adapters an action uses to present its own state to the
 * command-receipt module (`commandReceipt.ts`). They read nothing and write
 * nothing; the action's transaction still owns every read and write.
 */

/** A value read once, the first time a new command needs it; a replay never reads it. */
export function readOnce<T>(read: () => T): () => T {
  let value: { readonly current: T } | undefined;
  return () => (value ??= { current: read() }).current;
}

/**
 * The attack revision an attack-bound action's view is bound to, for its
 * declared revision rule. It is read only when a new command reaches that
 * rule. A stale view is refused outright and never stored, as every
 * attack-bound action did before the command-receipt module. Further revision
 * fields the view binds, such as a wing revision, are refused the same way.
 */
export function attackViewRevision(
  current: () => number,
  staleView: () => Error,
  fields?: Readonly<Record<string, Readonly<{ expected: unknown; readonly current: unknown }>>>,
) {
  return {
    get current() { return current(); },
    stale: (): never => { throw staleView(); },
    ...(fields ? { fields } : {}),
  };
}

/** The stale reply its assessment built; only a stale assessment has one. */
function assessedStale<S>(assess: () => Readonly<{ stale?: S }>): () => S {
  return () => {
    const { stale } = assess();
    if (stale === undefined) throw new Error('A stale declared revision needs a stale assessment.');
    return stale;
  };
}

/**
 * The declared revision of an action that answers a stale view without a
 * receipt. Its compare-and-set over every
 * field it binds stays in its own assessment, which also builds the stale
 * reply; the module returns that reply without storing a receipt.
 */
export function unstoredStaleRevision<S>(
  assess: () => Readonly<{ current: number; stale?: S }>,
  fields?: Readonly<Record<string, CommandRevisionField<S>>>,
) {
  return {
    get current() { return assess().current; },
    stale: assessedStale(assess),
    unstored: true as const,
    ...(fields ? { fields } : {}),
  };
}

/**
 * The same assessment declared as a further revision field, for an action
 * whose primary revision is another one, such as a dock compared first.
 */
export function unstoredStaleField<S>(
  assess: () => Readonly<{ current: number; stale?: S }>,
  expected: unknown,
): CommandRevisionField<S> {
  return {
    expected,
    get current() { return assess().current; },
    stale: assessedStale(assess),
  };
}

/**
 * What a new command of an action that answers a stale view without a receipt
 * found: the current value of its declared revision, and either its unstored
 * stale reply or what it will commit.
 */
export type UnstoredStaleAssessment<S, F> = Readonly<{ current: number }> &
  (Readonly<{ stale: S }> | (Readonly<{ stale?: undefined }> & F));

/**
 * A receipt-bound audit's replay rule: the receipt binds the session, actor,
 * action, request and revision, while the role and phase are the stored
 * original's, which the reply cannot prove. A missing audit is never
 * backfilled.
 */
export function receiptBoundReplayAudit(
  stored: Readonly<{ get(field: string): unknown }>,
  revision: number,
): CommandReplayAudit {
  return {
    kind: 'committed-if-audited', revision,
    actorRoleId: stored.get('actorRoleId'), phase: stored.get('phase'),
  };
}
