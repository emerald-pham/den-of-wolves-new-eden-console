import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

import {
  beginShuttleTransitAction,
  completeShuttleArrivalAction,
  requestShuttleDepartureAction,
  retargetShuttleTransitAction,
} from './shuttleDepartureService';
import { parseShuttleMovementConflict } from './shuttleMovementConflict';
import { createCommandClient, type ActionSpec } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';

/** Send one movement action through the command module, answered by this handler. */
function send<Reply>(spec: ActionSpec<Reply>, handler: CommandHandler) {
  const transport = createInMemoryCommandTransport(handler);
  return { transport, result: createCommandClient(transport, () => 'request-1').send(spec) };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'owner', sessionId: 's1', displayName: 'Owner', role: 'player', seatId: null,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the observed custody revision and cycle without optimistic mutation', async () => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'requested', ...payload }));

  const result = await createCommandClient(transport, () => 'request-1')
    .send(requestShuttleDepartureAction('starlight', 'icebreaker', 3, 2));

  expect(transport.calls).toEqual([{ callable: 'requestShuttleDeparture', payload: {
    sessionId: 's1', requestId: 'request-1', shuttleId: 'starlight',
    destinationShipId: 'icebreaker', expectedControlRevision: 3, expectedCycle: 2,
  } }]);
  expect(result).toMatchObject({ kind: 'reply', reply: { status: 'requested', destinationShipId: 'icebreaker' } });
  expect(useSessionStore.getState().session?.shuttleDockings).toBeUndefined();
});

it.each([
  ['shuttle', { shuttleId: 'macaw' }],
  ['destination', { destinationShipId: 'dione' }],
  ['session', { sessionId: 's2' }],
  ['status', { status: 'in-transit' }],
])('rejects a departure reply for a different %s', async (_label, mismatch) => {
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'requested', ...payload, ...mismatch,
  }));

  const result = await createCommandClient(transport)
    .send(requestShuttleDepartureAction('starlight', 'icebreaker', 3, 2));

  expect(result).toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('begins transit from the exact observed departure, custody revision, and cycle', async () => {
  // The transit reply echoes the departure id as requestId and this request's id as its transit id.
  const { transport, result } = send(beginShuttleTransitAction('starlight', 'departure-1', 3, 2), (_callable, payload) => ({
    status: 'in-transit', sessionId: payload.sessionId, shuttleId: 'starlight', requestId: 'departure-1',
    transitRequestId: payload.requestId, destinationShipId: 'icebreaker',
  }));

  await expect(result).resolves.toMatchObject({ kind: 'reply', reply: { status: 'in-transit', transitRequestId: 'request-1' } });
  expect(transport.calls).toEqual([{ callable: 'beginShuttleTransit', payload: {
    sessionId: 's1', requestId: 'request-1', shuttleId: 'starlight',
    expectedDepartureRequestId: 'departure-1', expectedControlRevision: 3, expectedCycle: 2,
  } }]);
});

it.each([
  ['transit id', { transitRequestId: 'another-transit' }],
  ['departure id', { requestId: 'another-departure' }],
  ['shuttle', { shuttleId: 'macaw' }],
])('rejects a begin-transit reply for a different %s', async (_label, mismatch) => {
  const { result } = send(beginShuttleTransitAction('starlight', 'departure-1', 3, 2), (_callable, payload) => ({
    status: 'in-transit', sessionId: payload.sessionId, shuttleId: 'starlight', requestId: 'departure-1',
    transitRequestId: payload.requestId, ...mismatch,
  }));

  await expect(result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('retargets a trip with the observed transit identity, destination, custody revision, and cycle', async () => {
  const { transport, result } = send(retargetShuttleTransitAction('starlight', 'transit-1', 'dione', 3, 2, 1), (_callable, payload) => ({
    status: 'in-transit', sessionId: payload.sessionId, shuttleId: 'starlight', requestId: 'departure-1',
    transitRequestId: 'transit-1', destinationShipId: 'dione',
  }));

  await expect(result).resolves.toMatchObject({ kind: 'reply', reply: { destinationShipId: 'dione' } });
  expect(transport.calls).toEqual([{ callable: 'retargetShuttleTransit', payload: {
    sessionId: 's1', requestId: 'request-1', shuttleId: 'starlight',
    transitRequestId: 'transit-1', destinationShipId: 'dione',
    expectedControlRevision: 3, expectedCycle: 2,
  } }]);
});

it('rejects a retarget reply for another transit or destination', async () => {
  const reply = { status: 'in-transit', sessionId: 's1', shuttleId: 'starlight', requestId: 'departure-1' };

  await expect(send(retargetShuttleTransitAction('starlight', 'transit-1', 'dione', 3, 2, 1),
    () => ({ ...reply, transitRequestId: 'transit-2', destinationShipId: 'dione' })).result)
    .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  await expect(send(retargetShuttleTransitAction('starlight', 'transit-1', 'dione', 3, 2, 1),
    () => ({ ...reply, transitRequestId: 'transit-1', destinationShipId: 'icebreaker' })).result)
    .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('uses a trip-stable arrival command bound to the current custody revision, without a request id', async () => {
  const { transport, result } = send(completeShuttleArrivalAction('starlight', 'transit-1', 3), (_callable, payload) => ({
    status: 'arrived', sessionId: payload.sessionId, requestId: 'arrival-derived', transitRequestId: 'transit-1',
    shuttleId: 'starlight', hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:00:00.000Z', transitRevision: 2,
  }));

  await expect(result).resolves.toEqual({ kind: 'reply', reply: {
    hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:00:00.000Z',
  } });
  expect(transport.calls).toEqual([{ callable: 'completeShuttleArrival', payload: {
    sessionId: 's1', shuttleId: 'starlight', transitRequestId: 'transit-1', expectedControlRevision: 3,
  } }]);
});

it('treats an arrival reply that does not confirm this trip as an unknown outcome', async () => {
  const { result } = send(completeShuttleArrivalAction('starlight', 'transit-1', 3), () => ({
    status: 'arrived', sessionId: 's1', transitRequestId: 'transit-2', shuttleId: 'starlight',
    hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:00:00.000Z',
  }));

  await expect(result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('reports a lost race as a conflict, keeps its validated state on the cause, and never retries the mutation', async () => {
  const lostRace = {
    code: 'functions/failed-precondition',
    message: 'raw server detail',
    details: {
      commandError: 'conflict',
      movementConflict: {
        type: 'shuttle-movement-conflict', sessionId: 's1', shuttleId: 'starlight',
        current: {
          status: 'docked',
          docking: { shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: '2026-09-22T12:00:00.000Z' },
        },
      },
    },
  };
  for (const spec of [
    // Each movement spec is checked as a plain action; only its failure matters here.
    beginShuttleTransitAction('starlight', 'departure-1', 3, 2),
    retargetShuttleTransitAction('starlight', 'transit-1', 'dione', 3, 2, 1),
    completeShuttleArrivalAction('starlight', 'transit-1', 3),
  ]) {
    const { transport, result } = send<unknown>(spec, () => { throw lostRace; });
    const outcome = await result;

    expect(outcome).toMatchObject({ kind: 'error', error: { kind: 'conflict' } });
    expect(outcome.kind === 'error' && parseShuttleMovementConflict(outcome.cause, 's1', 'starlight'))
      .toMatchObject({ current: { status: 'docked', docking: { shipId: 'icebreaker' } } });
    expect(transport.calls).toHaveLength(1);
  }
});

it('rejects cache-backed arrival completion before contacting the callable', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');

  const { transport, result } = send(completeShuttleArrivalAction('starlight', 'transit-1', 3), () => ({}));

  await expect(result).resolves.toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/live session state/i) } });
  expect(transport.calls).toEqual([]);
});

it('gives a retarget back to an earlier destination a fresh request id once the transit has moved on (review R1)', async () => {
  const transport = createInMemoryCommandTransport();
  let minted = 0;
  const client = createCommandClient(transport, () => `retarget-${++minted}`);
  const transit = (destinationShipId: string) => ({ status: 'in-transit', sessionId: 's1', requestId: 'departure-1',
    transitRequestId: 'transit-1', shuttleId: 'starlight', destinationShipId });
  transport.handle(() => { throw Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' }); });
  await client.send(retargetShuttleTransitAction('starlight', 'transit-1', 'dione', 3, 2, 1));
  transport.handle(() => transit('aegis'));
  await client.send(retargetShuttleTransitAction('starlight', 'transit-1', 'aegis', 3, 2, 1));
  transport.handle(() => transit('dione'));

  const back = await client.send(retargetShuttleTransitAction('starlight', 'transit-1', 'dione', 3, 2, 2));

  const ids = transport.calls.map((call) => call.payload.requestId);
  expect(ids[2]).not.toBe(ids[0]);
  expect(back).toMatchObject({ kind: 'reply' });
});
