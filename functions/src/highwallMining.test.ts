import { describe, expect, it } from 'vitest';
import {
  parseHighwallMiningState,
  resolveHighwallMining,
  resolveHighwallMiningStaleCas,
} from './highwallMining';
import { ShuttleUseRefusal } from './shuttleFuel';

const base = {
  state: { cycle: 2, revision: 0, operations: [] }, currentCycle: 2,
  expectedRevision: 0, fuelled: false, resource: 'materials' as const,
  requestId: 'mine-1', rolls: [4], cargo: { ore: 3, materials: 2 },
};

describe('Highwall mining', () => {
  it('returns only the request-bound stale CAS envelope after authorized current state advances', () => {
    expect(resolveHighwallMiningStaleCas({
      sessionId: 's1', requestId: 'mine-stale', resource: 'ore',
      expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2,
      state: { cycle: 2, revision: 3, operations: [] },
      currentControlRevision: 5, currentCycle: 2, hostShipId: 'icebreaker',
    })).toEqual({
      status: 'stale', sessionId: 's1', requestId: 'mine-stale', resource: 'ore',
      expectedRevision: 2, currentRevision: 3,
      expectedControlRevision: 4, currentControlRevision: 5,
      expectedCycle: 2, currentCycle: 2, hostShipId: 'icebreaker',
    });
  });

  it('returns stale for control or cycle rollover even when the mining revision is unchanged', () => {
    const input = {
      sessionId: 's1', requestId: 'mine-stale', resource: 'materials' as const,
      expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2,
      state: { cycle: 2, revision: 2, operations: [] },
      currentControlRevision: 5, currentCycle: 2, hostShipId: 'icebreaker',
    };
    expect(resolveHighwallMiningStaleCas(input)).toMatchObject({
      status: 'stale', currentRevision: 2, currentControlRevision: 5, currentCycle: 2,
    });
    expect(resolveHighwallMiningStaleCas({
      ...input, currentControlRevision: 4, currentCycle: 3,
    })).toMatchObject({
      status: 'stale', currentRevision: 2, currentControlRevision: 4, currentCycle: 3,
    });
  });

  it('returns no stale result when all current revisions and the cycle match', () => {
    expect(resolveHighwallMiningStaleCas({
      sessionId: 's1', requestId: 'mine-current', resource: 'materials',
      expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2,
      state: { cycle: 2, revision: 2, operations: [] },
      currentControlRevision: 4, currentCycle: 2, hostShipId: 'icebreaker',
    })).toBeUndefined();
  });

  it('accepts the canonical empty state returned before the first mining cycle', () => {
    expect(resolveHighwallMiningStaleCas({
      sessionId: 's1', requestId: 'mine-initial', resource: 'materials',
      expectedRevision: 0, expectedControlRevision: 4, expectedCycle: 2,
      state: { cycle: 0, revision: 0, operations: [] },
      currentControlRevision: 4, currentCycle: 2, hostShipId: 'icebreaker',
    })).toBeUndefined();
  });

  it.each([
    ['mining revision', { expectedRevision: 4 }],
    ['control revision', { expectedControlRevision: 5 }],
    ['cycle', { expectedCycle: 3 }],
  ])('does not treat a future expected %s as stale', (_label, patch) => {
    expect(() => resolveHighwallMiningStaleCas({
      sessionId: 's1', requestId: 'mine-future', resource: 'materials',
      expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2,
      state: { cycle: 2, revision: 2, operations: [] },
      currentControlRevision: 4, currentCycle: 2, hostShipId: 'icebreaker',
      ...patch,
    })).toThrow(/ahead|future/i);
  });

  it('adds one material die or three ore dice to Highwall cargo', () => {
    expect(resolveHighwallMining(base)).toMatchObject({
      cargo: { materials: 6, ore: 3 },
      operation: { resource: 'materials', rolls: [4], amount: 4 },
      state: { cycle: 2, revision: 1 },
    });
    expect(resolveHighwallMining({ ...base, resource: 'ore', rolls: [2, 5, 3] })).toMatchObject({
      cargo: { materials: 2, ore: 13 },
      operation: { resource: 'ore', amount: 10 },
    });
  });

  it('allows two operations normally and a third only while fuelled', () => {
    const state = {
      cycle: 2, revision: 2,
      operations: [
        { requestId: 'one', resource: 'materials' as const, rolls: [2], amount: 2 },
        { requestId: 'two', resource: 'ore' as const, rolls: [1, 2, 3], amount: 6 },
      ],
    };
    expect(() => resolveHighwallMining({ ...base, state, expectedRevision: 2 }))
      .toThrow(/fuel it.*third/i);
    expect(resolveHighwallMining({ ...base, state, expectedRevision: 2, fuelled: true }).state.operations)
      .toHaveLength(3);
  });

  it('resets operation count on a new cycle while preserving monotonic revision', () => {
    const result = resolveHighwallMining({
      ...base, currentCycle: 3, expectedRevision: 2,
      state: {
        cycle: 2, revision: 2,
        operations: [
          { requestId: 'one', resource: 'materials', rolls: [2], amount: 2 },
          { requestId: 'two', resource: 'materials', rolls: [3], amount: 3 },
        ],
      },
    });
    expect(result.state).toMatchObject({ cycle: 3, revision: 3, operations: [{ requestId: 'mine-1' }] });
  });

  it('rejects state from a future cycle', () => {
    expect(() => resolveHighwallMining({
      ...base, currentCycle: 2,
      state: { cycle: 3, revision: 0, operations: [] },
    })).toThrow(/ahead.*current cycle/i);
  });

  it('rejects stale revisions and wrong server dice', () => {
    expect(() => resolveHighwallMining({ ...base, expectedRevision: 1 })).toThrow(/changed/i);
    expect(() => resolveHighwallMining({ ...base, resource: 'ore', rolls: [6] })).toThrow(/3 server dice/i);
  });

  it('parses only exact internally consistent state', () => {
    const state = resolveHighwallMining(base).state;
    expect(parseHighwallMiningState(state)).toEqual(state);
    expect(parseHighwallMiningState(undefined)).toEqual({ cycle: 0, revision: 0, operations: [] });
    expect(parseHighwallMiningState({ ...state, extra: true })).toBeNull();
    expect(parseHighwallMiningState({ ...state, operations: [{ ...state.operations[0], amount: 5 }] }))
      .toBeNull();
    expect(parseHighwallMiningState({
      cycle: 2, revision: 2,
      operations: [state.operations[0], state.operations[0]],
    })).toBeNull();
  });
});

// 0.6.4 (#691, 691-A2, 0.6.3 risk review N4): a fuelled Highwall stops at three operations too, so an
// unfuelled Highwall's refusal at three or more names no fuel; only the third operation does.
describe('the Highwall fuel refusal names fuel only where fuel would allow the request (#691)', () => {
  const operations = [
    { requestId: 'one', resource: 'materials' as const, rolls: [2], amount: 2 },
    { requestId: 'two', resource: 'ore' as const, rolls: [1, 2, 3], amount: 6 },
    { requestId: 'three', resource: 'materials' as const, rolls: [4], amount: 4 },
  ];
  const refusal = (count: number) => {
    try {
      resolveHighwallMining({ ...base, expectedRevision: count,
        state: { cycle: 2, revision: count, operations: operations.slice(0, count) } });
    } catch (cause) {
      return cause;
    }
    throw new Error('expected a refusal');
  };

  it('names the missing fuel for a third operation', () => {
    expect(refusal(2)).toBeInstanceOf(ShuttleUseRefusal);
    expect(refusal(2)).toMatchObject({ reason: 'shuttle-not-fuelled' });
  });

  it('does not name fuel for a fourth operation, which a fuelled Highwall is refused too', () => {
    const beyond = refusal(3);
    expect(beyond).toBeInstanceOf(Error);
    expect(beyond).not.toBeInstanceOf(ShuttleUseRefusal);
  });
});
