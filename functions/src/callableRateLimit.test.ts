import { describe, expect, it } from 'vitest';
import {
  CALLABLE_RATE_LIMIT_POLICIES,
  callableRateLimitDocumentId,
  evaluateCallableRateLimit,
  type CallableRateLimitIdentity,
} from './callableRateLimit';

describe('expensive callable rate limits', () => {
  const identity: CallableRateLimitIdentity = { callableName: 'resumeSession', sessionId: 'session-a', uid: 'uid-a' };
  const policy = { windowMs: 60_000, maxRequests: 2 };

  it('allows a small same-session retry burst and denies requests after the configured limit', () => {
    const first = evaluateCallableRateLimit(undefined, identity, policy, 1_000);
    expect(first.allowed).toBe(true);
    if (!first.allowed) throw new Error('first request should be allowed');

    const second = evaluateCallableRateLimit(first.state, identity, policy, 1_100);
    expect(second.allowed).toBe(true);
    if (!second.allowed) throw new Error('second request should be allowed');

    expect(evaluateCallableRateLimit(second.state, identity, policy, 1_200)).toEqual({
      allowed: false,
      retryAfterMs: 59_800,
      reason: 'limit-reached',
    });
  });

  it('starts a fresh fixed window exactly when the prior window expires', () => {
    const first = evaluateCallableRateLimit(undefined, identity, policy, 1_000);
    if (!first.allowed) throw new Error('first request should be allowed');
    const second = evaluateCallableRateLimit(first.state, identity, policy, 1_100);
    if (!second.allowed) throw new Error('second request should be allowed');

    const afterWindow = evaluateCallableRateLimit(second.state, identity, policy, 61_000);
    expect(afterWindow).toMatchObject({ allowed: true, state: { windowStartedAtMs: 61_000, requestCount: 1 } });
  });

  it('keys buckets by authenticated identity, session, and callable without exposing raw UIDs', () => {
    const ownBucket = callableRateLimitDocumentId(identity);
    expect(ownBucket).toMatch(/^[a-f0-9]{64}$/);
    expect(ownBucket).not.toContain(identity.uid);
    expect(callableRateLimitDocumentId({ ...identity, uid: 'uid-b' })).not.toBe(ownBucket);
    expect(callableRateLimitDocumentId({ ...identity, sessionId: 'session-b' })).not.toBe(ownBucket);
    expect(callableRateLimitDocumentId({ ...identity, callableName: 'rollDice' })).not.toBe(ownBucket);
  });

  it('fails closed when a private marker is malformed, belongs to another identity, or moves into the future', () => {
    const valid = evaluateCallableRateLimit(undefined, identity, policy, 10_000);
    if (!valid.allowed) throw new Error('first request should be allowed');

    expect(evaluateCallableRateLimit({ ...valid.state, identityHash: 'spoofed' }, identity, policy, 10_001))
      .toMatchObject({ allowed: false, reason: 'invalid-marker' });
    expect(evaluateCallableRateLimit({ ...valid.state, requestCount: 0 }, identity, policy, 10_001))
      .toMatchObject({ allowed: false, reason: 'invalid-marker' });
    expect(evaluateCallableRateLimit({ ...valid.state, windowStartedAtMs: 10_002 }, identity, policy, 10_001))
      .toMatchObject({ allowed: false, reason: 'invalid-marker' });
  });

  it('sets budgets for the audited expensive callables and excludes client identity from the policy', () => {
    expect(CALLABLE_RATE_LIMIT_POLICIES).toEqual({
      resumeSession: { windowMs: 60_000, maxRequests: 10 },
      getSessionPresence: { windowMs: 60_000, maxRequests: 12 },
      listGmInstances: { windowMs: 60_000, maxRequests: 60 },
      rollDice: { windowMs: 60_000, maxRequests: 30 },
      confirmSetup: { windowMs: 60_000, maxRequests: 12 },
      startGame: { windowMs: 60_000, maxRequests: 6 },
      declareWolfAttack: { windowMs: 60_000, maxRequests: 6 },
      runMaintenance: { windowMs: 60_000, maxRequests: 30 },
      readFleetGroupNavigation: { windowMs: 60_000, maxRequests: 180 },
    });
    expect(CALLABLE_RATE_LIMIT_POLICIES).not.toHaveProperty('uid');
    expect(CALLABLE_RATE_LIMIT_POLICIES).not.toHaveProperty('ip');
  });

  it('allows the observed overlapping two-GM roster cadence with a 32-call margin', () => {
    const gmIdentity = { callableName: 'listGmInstances', sessionId: 'session-a', uid: 'gm-a' } as const;
    const gmPolicy = CALLABLE_RATE_LIMIT_POLICIES.listGmInstances;
    const cadenceTimes = [
      ...Array.from({ length: 12 }, (_, index) => index * 5_000),
      ...Array.from({ length: 6 }, (_, index) => index * 10_000),
      ...Array.from({ length: 6 }, (_, index) => index * 10_000),
      ...Array.from({ length: 4 }, (_, index) => index * 15_000),
    ].sort((left, right) => left - right);
    let marker: unknown;

    for (const nowMs of cadenceTimes) {
      const decision = evaluateCallableRateLimit(marker, gmIdentity, gmPolicy, nowMs);
      expect(decision.allowed).toBe(true);
      if (decision.allowed) marker = decision.state;
    }

    expect(marker).toMatchObject({ requestCount: 28 });
    expect(gmPolicy.maxRequests - cadenceTimes.length).toBe(32);
  });

  it('allows independent burst budgets for different authenticated members at one table', () => {
    for (const uid of ['gm-a', 'gm-b', 'player-c']) {
      const memberIdentity = { callableName: 'runMaintenance', sessionId: 'session-a', uid } as const;
      let marker: unknown;
      for (let index = 0; index < 30; index += 1) {
        const decision = evaluateCallableRateLimit(
          marker, memberIdentity, CALLABLE_RATE_LIMIT_POLICIES.runMaintenance, 5_000 + index,
        );
        expect(decision.allowed).toBe(true);
        if (decision.allowed) marker = decision.state;
      }
      expect(marker).toMatchObject({ requestCount: 30 });
    }
  });
});

// Risk review 5, D5-5 (#623 finding 8): two function instances whose clocks
// differ by milliseconds wrote markers slightly ahead of each other, and a
// marker any amount ahead was refused as invalid. A caller may now name a
// small clock-skew tolerance; within it the marker counts in its own window
// with no time elapsed. Beyond it, or by default, it still fails closed.
describe('#623 D5-5 clock skew between function instances', () => {
  const identity: CallableRateLimitIdentity = { callableName: 'readFleetGroupNavigation', sessionId: 'session-a', uid: 'uid-a' };
  const policy = { windowMs: 60_000, maxRequests: 2 };
  const marker = (windowStartedAtMs: number) => {
    const first = evaluateCallableRateLimit(undefined, identity, policy, windowStartedAtMs);
    if (!first.allowed) throw new Error('first request should be allowed');
    return first.state;
  };

  it('counts a marker a few milliseconds ahead in its own window', () => {
    expect(evaluateCallableRateLimit(marker(10_005), identity, policy, 10_000, { futureToleranceMs: 1_000 }))
      .toEqual({ allowed: true, state: { ...marker(10_005), requestCount: 2 } });
  });

  it('still limits within that window', () => {
    const full = { ...marker(10_005), requestCount: 2 };
    expect(evaluateCallableRateLimit(full, identity, policy, 10_000, { futureToleranceMs: 1_000 }))
      .toEqual({ allowed: false, reason: 'limit-reached', retryAfterMs: 60_000 });
  });

  it('still fails closed for a marker further ahead than the tolerance', () => {
    expect(evaluateCallableRateLimit(marker(11_001), identity, policy, 10_000, { futureToleranceMs: 1_000 }))
      .toMatchObject({ allowed: false, reason: 'invalid-marker' });
  });
});
