import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { evacuateShuttleSurvivorsAction, validShuttleEvacuationAmounts } from './shuttleEvacuationService';

it('intersects both printed tracks with the remaining per-cycle allowance', () => {
  expect(validShuttleEvacuationAmounts({
    sourceShipId: 'quellon', destinationShipId: 'capybara',
    sourcePopulation: 30_000, destinationPopulation: 13_000, remaining: 3_000,
  })).toEqual([2_000]);
  expect(validShuttleEvacuationAmounts({
    sourceShipId: 'quellon', destinationShipId: 'capybara',
    sourcePopulation: 30_000, destinationPopulation: 13_000, remaining: 1_999,
  })).toEqual([]);
});

it('offers bounded transfers from exact rescued-survivor counts', () => {
  const amounts = validShuttleEvacuationAmounts({ sourceShipId: 'quellon', destinationShipId: 'capybara',
    sourcePopulation: 29750, destinationPopulation: 13000, remaining: 3000 });
  expect(amounts).toContain(1750);
  expect(amounts).toContain(2000);
  expect(amounts.every(amount => amount > 0 && amount <= 3000)).toBe(true);
});

describe('survivor evacuation command', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity({
      id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
    }, {
      uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null, joinedAt: '',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  it('sends the chosen destination, amount, custody and ledger revisions and cycle', async () => {
    const transport = createInMemoryCommandTransport((_callable, payload) => ({
      status: 'committed', ...payload, sourceShipId: 'quellon', sourcePopulation: 28_000,
      destinationPopulation: 15_000, cycle: 3, movedThisCycle: 4_000, evacuationRevision: 5,
    }));

    const result = await createCommandClient(transport, () => 'request-1')
      .send(evacuateShuttleSurvivorsAction('hummingbird', 'capybara', 2_000, 3, 3, 4));

    expect(transport.calls).toEqual([{ callable: 'evacuateShuttleSurvivorsCommand', payload: {
      sessionId: 's1', requestId: 'request-1', shuttleId: 'hummingbird', destinationShipId: 'capybara',
      amount: 2_000, expectedControlRevision: 3, expectedCycle: 3, expectedEvacuationRevision: 4,
    } }]);
    expect(result).toMatchObject({ kind: 'reply', reply: { status: 'committed', amount: 2_000 } });
  });

  it.each([
    ['shuttle', { shuttleId: 'macaw' }],
    ['destination', { destinationShipId: 'dione' }],
    ['amount', { amount: 1_000 }],
    ['session', { sessionId: 's2' }],
  ])('rejects an evacuation reply for a different %s', async (_label, mismatch) => {
    const transport = createInMemoryCommandTransport((_callable, payload) => ({
      status: 'committed', ...payload, ...mismatch,
    }));

    const result = await createCommandClient(transport)
      .send(evacuateShuttleSurvivorsAction('hummingbird', 'capybara', 2_000, 3, 3, 4));

    expect(result).toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  });
});
