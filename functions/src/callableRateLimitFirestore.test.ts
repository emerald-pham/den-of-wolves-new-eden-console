import type { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { CALLABLE_RATE_LIMIT_POLICIES, callableRateLimitDocumentId, evaluateCallableRateLimit } from './callableRateLimit';
import { enforceExpensiveCallableRateLimit } from './callableRateLimitFirestore';

function rateLimitFirestore(initial: ReadonlyMap<string, unknown> = new Map()) {
  const documents = new Map(initial);
  const paths: string[] = [];
  let transactionTail = Promise.resolve();
  const firestore = {
    doc: vi.fn((path: string) => {
      paths.push(path);
      return { path };
    }),
    runTransaction: vi.fn(async <T>(callback: (transaction: unknown) => Promise<T>) => {
      const previous = transactionTail;
      let release!: () => void;
      transactionTail = new Promise<void>(resolve => { release = resolve; });
      await previous;
      try {
        return await callback({
          get: async (reference: { path: string }) => ({
            exists: documents.has(reference.path),
            data: () => documents.get(reference.path),
          }),
          set: (reference: { path: string }, value: unknown) => documents.set(reference.path, value),
        });
      } finally {
        release();
      }
    }),
  } as unknown as Firestore;
  return { firestore, documents, paths };
}

describe('Firestore callable rate-limit adapter', () => {
  it('stores one private counter per session, authenticated UID, and callable', async () => {
    const { firestore, documents, paths } = rateLimitFirestore();
    const identity = { callableName: 'getSessionPresence', sessionId: 'session-a', uid: 'auth-uid-a' } as const;

    await enforceExpensiveCallableRateLimit(firestore, identity, 1_000);

    const expectedPath = `sessions/session-a/serverState/callableRateLimit-${callableRateLimitDocumentId(identity)}`;
    expect(paths).toEqual([expectedPath]);
    expect(expectedPath).not.toContain(identity.uid);
    expect(documents.get(expectedPath)).toMatchObject({
      type: 'callable-rate-limit',
      version: 1,
      callableName: identity.callableName,
      requestCount: 1,
    });
  });

  it('permits ordinary retries below the limit, rejects excess requests, and isolates other members', async () => {
    const { firestore } = rateLimitFirestore();
    const identity = { callableName: 'resumeSession', sessionId: 'session-a', uid: 'auth-uid-a' } as const;

    for (let index = 0; index < 10; index += 1) {
      await expect(enforceExpensiveCallableRateLimit(firestore, identity, 1_000 + index)).resolves.toBeUndefined();
    }
    await expect(enforceExpensiveCallableRateLimit(firestore, identity, 1_010)).rejects.toMatchObject({
      code: 'resource-exhausted',
      details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
    });
    await expect(enforceExpensiveCallableRateLimit(firestore, {
      ...identity, uid: 'auth-uid-b',
    }, 1_011)).resolves.toBeUndefined();
    await expect(enforceExpensiveCallableRateLimit(firestore, {
      ...identity, sessionId: 'session-b',
    }, 1_012)).resolves.toBeUndefined();
  });

  it('does not reset a malformed or identity-spoofed private marker', async () => {
    const identity = { callableName: 'rollDice', sessionId: 'session-a', uid: 'auth-uid-a' } as const;
    const markerPath = `sessions/session-a/serverState/callableRateLimit-${callableRateLimitDocumentId(identity)}`;
    const { firestore, documents } = rateLimitFirestore(new Map([[markerPath, {
      type: 'callable-rate-limit',
      version: 1,
      callableName: identity.callableName,
      identityHash: 'different-user',
      windowStartedAtMs: 1_000,
      requestCount: 1,
    }]]));

    await expect(enforceExpensiveCallableRateLimit(firestore, identity, 1_001)).rejects.toMatchObject({
      code: 'resource-exhausted',
      details: { commandError: 'rate-limit-state-invalid' },
    });
    expect(documents.get(markerPath)).toMatchObject({ identityHash: 'different-user' });
  });

  it('serializes concurrent same-table mutations against one member budget', async () => {
    const { firestore, documents } = rateLimitFirestore();
    const identity = { callableName: 'confirmSetup', sessionId: 'session-a', uid: 'gm-a' } as const;
    const attempts = await Promise.allSettled(Array.from({ length: 20 }, (_, index) =>
      enforceExpensiveCallableRateLimit(firestore, identity, 10_000 + index),
    ));
    const accepted = attempts.filter(attempt => attempt.status === 'fulfilled');
    const rejected = attempts.filter(attempt => attempt.status === 'rejected');
    expect(accepted).toHaveLength(12);
    expect(rejected).toHaveLength(8);
    const markerPath = `sessions/session-a/serverState/callableRateLimit-${callableRateLimitDocumentId(identity)}`;
    expect(documents.get(markerPath)).toMatchObject({ requestCount: 12 });

    await expect(enforceExpensiveCallableRateLimit(firestore, {
      ...identity, uid: 'gm-b',
    }, 10_021)).resolves.toBeUndefined();
  });
});

// Risk review 5, D5-5 (#623 finding 8): the adapter read the clock once, before
// its transaction. When two requests from one member raced at a window start,
// the loser's retry read a window that began after its own stale clock and was
// refused as "rate-limit-state-invalid". The clock is read on every attempt, and
// a marker up to about a second ahead (another instance's clock) counts.
describe('#623 D5-5 the rate limit reads the clock on every attempt', () => {
  const identity = { callableName: 'readFleetGroupNavigation', sessionId: 'session-a', uid: 'member-a' } as const;
  const markerPath = `sessions/session-a/serverState/callableRateLimit-${callableRateLimitDocumentId(identity)}`;
  /** A valid stored marker for this member, as the adapter itself would write it. */
  const marker = (windowStartedAtMs: number) => {
    const decision = evaluateCallableRateLimit(undefined, identity,
      CALLABLE_RATE_LIMIT_POLICIES.readFleetGroupNavigation, windowStartedAtMs);
    if (!decision.allowed) throw new Error('a first request is allowed');
    return decision.state;
  };
  /** A store that commits at once over a shared document map (the competing request). */
  const sharedStore = (documents: Map<string, unknown>) => ({
    doc: (path: string) => ({ path }),
    runTransaction: async <T>(callback: (transaction: unknown) => Promise<T>) => callback({
      get: async ({ path }: { path: string }) => ({ exists: documents.has(path), data: () => documents.get(path) }),
      set: ({ path }: { path: string }, value: unknown) => documents.set(path, value),
    }),
  }) as unknown as Firestore;

  it('allows and counts a request whose first attempt lost a race to a later window start', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(100_000);
      // The member's earlier window has expired, so both requests start a new one.
      const documents = new Map<string, unknown>([[markerPath, marker(1_000)]]);
      let attempts = 0;
      // Firestore runs the callback again when another transaction committed first.
      const firestore = {
        doc: (path: string) => ({ path }),
        runTransaction: async <T>(callback: (transaction: unknown) => Promise<T>) => {
          for (;;) {
            attempts += 1;
            const pending = new Map<string, unknown>();
            const result = await callback({
              get: async ({ path }: { path: string }) => ({ exists: documents.has(path), data: () => documents.get(path) }),
              set: ({ path }: { path: string }, value: unknown) => pending.set(path, value),
            });
            if (attempts === 1) {
              vi.setSystemTime(100_050);
              await enforceExpensiveCallableRateLimit(sharedStore(documents), identity);
              vi.setSystemTime(100_060);
              continue;
            }
            for (const [path, value] of pending) documents.set(path, value);
            return result;
          }
        },
      } as unknown as Firestore;

      await expect(enforceExpensiveCallableRateLimit(firestore, identity)).resolves.toBeUndefined();
      expect(attempts).toBe(2);
      expect(documents.get(markerPath)).toMatchObject({ windowStartedAtMs: 100_050, requestCount: 2 });
    } finally { vi.useRealTimers(); }
  });

  it('counts a marker a few milliseconds ahead from another instance, and refuses one far ahead', async () => {
    const near = rateLimitFirestore(new Map([[markerPath, marker(20_005)]]));
    await expect(enforceExpensiveCallableRateLimit(near.firestore, identity, 20_000)).resolves.toBeUndefined();
    expect(near.documents.get(markerPath)).toMatchObject({ windowStartedAtMs: 20_005, requestCount: 2 });

    const far = rateLimitFirestore(new Map([[markerPath, marker(25_000)]]));
    await expect(enforceExpensiveCallableRateLimit(far.firestore, identity, 20_000)).rejects.toMatchObject({
      code: 'resource-exhausted', details: { commandError: 'rate-limit-state-invalid' },
    });
  });
});
