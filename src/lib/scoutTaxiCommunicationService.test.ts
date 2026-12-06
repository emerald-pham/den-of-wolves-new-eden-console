import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { createScoutTaxiCommunicationActions, type ScoutTaxiCommunicationContext } from './scoutTaxiCommunicationService';
import { commandErrorGuidance } from './commandErrors';

const context: ScoutTaxiCommunicationContext = { sessionId: 's1', actorUid: 'explorer', groupId: 'fleet-2',
  shuttleId: 'hummingbird', cycle: 3, controlRevision: 0, navigationRevision: 2, ready: true };
const reply = { status: 'committed', requestId: 'taxi-1', shuttleId: 'hummingbird', targetShipId: 'aegis', cycle: 3 };
const network = () => { throw new Error('network'); };

let transport: InMemoryCommandTransport;
const payloadAt = (index: number) => transport.calls[index]?.payload;

/** Answer each call with the next handler; the last one repeats. */
function answers(...handlers: CommandHandler[]): void {
  let index = 0;
  transport.handle((callable, payload) => handlers[Math.min(index++, handlers.length - 1)]!(callable, payload));
}

function actionsFor(getContext: () => ScoutTaxiCommunicationContext, ids: () => string = () => 'taxi-1') {
  return createScoutTaxiCommunicationActions(getContext, createCommandClient(transport, ids));
}

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => reply);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'explorer', sessionId: 's1', displayName: 'Explorer', role: 'player', seatId: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends one bounded separate courier action without choosing an audience or coordinate', async () => {
  const actions = actionsFor(() => context);
  expect(await actions.send('aegis', '  Hold position.  ')).toEqual({ kind: 'reply', reply });
  expect(transport.calls).toEqual([{ callable: 'sendScoutTaxiCourier', payload: { sessionId: 's1', requestId: 'taxi-1',
    shuttleId: 'hummingbird', targetShipId: 'aegis', text: 'Hold position.', expectedCycle: 3,
    expectedControlRevision: 0, expectedNavigationRevision: 2 } }]);
});

it('retains the same request after an uncertain response and blocks edited retries', async () => {
  answers(network, () => reply);
  const ids = vi.fn().mockReturnValue('taxi-1');
  const actions = actionsFor(() => context, ids);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/uncertain/i) });
  await expect(actions.send('aegis', 'Changed note.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/exact/i) });
  expect(transport.calls).toHaveLength(1);
  await actions.send('aegis', 'Hold position.');
  expect(payloadAt(0)).toEqual(payloadAt(1));
  expect(ids).toHaveBeenCalledTimes(1);
});

it('allows corrected input after definitive server rejection without reusing its request', async () => {
  answers(() => { throw Object.assign(new Error('raw server detail'), { code: 'functions/failed-precondition' }); },
    () => ({ ...reply, requestId: 'taxi-2' }));
  const ids = vi.fn().mockReturnValueOnce('taxi-1').mockReturnValueOnce('taxi-2');
  const actions = actionsFor(() => context, ids);
  const rejected = await actions.send('aegis', 'First note.');
  expect(rejected).toMatchObject({ kind: 'error' });
  expect(JSON.stringify(rejected)).not.toContain('raw server detail');
  await actions.send('aegis', 'Corrected note.');
  expect(payloadAt(1)?.requestId).toBe('taxi-2');
});

it('rejects a late receipt after the actor, group or authority revision changes', async () => {
  let current = context;
  transport.handle(() => { current = { ...context, navigationRevision: 3 }; return reply; });
  const actions = actionsFor(() => current);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/changed/i) });
});

it('does not accept a response exposing another audience or hidden chart fields', async () => {
  transport.handle(() => ({ ...reply, targetCoordinate: '5143', targetGroupId: 'fleet-1' }));
  const actions = actionsFor(() => context);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/uncertain/i) });
});

it.each(['', 'x'.repeat(201)])('rejects an invalid bounded note before transport', async text => {
  const actions = actionsFor(() => context);
  await expect(actions.send('aegis', text)).resolves.toEqual({ kind: 'error', message: expect.stringMatching(/200/i) });
  expect(transport.calls).toEqual([]);
});

it('fails closed while fresh holder and phase authority are unavailable', async () => {
  const actions = actionsFor(() => ({ ...context, ready: false }));
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/live/i) });
  expect(transport.calls).toEqual([]);
});

it.each(['cycle', 'navigationRevision', 'controlRevision'] as const)('reconciles an obsolete uncertain %s before allowing a new delivery', async field => {
  let live = context;
  answers(network, () => ({ ...reply, status: 'not-delivered' }),
    (_callable, payload) => ({ ...reply, requestId: payload.requestId, cycle: payload.expectedCycle }));
  const ids = vi.fn().mockReturnValueOnce('taxi-1').mockReturnValueOnce('taxi-2');
  const actions = actionsFor(() => live, ids);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/uncertain/i) });
  live = { ...context, [field]: context[field] + 1 };
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/not delivered.*draft/i) });
  expect(payloadAt(1)).toEqual({ ...payloadAt(0), reconcileOnly: true });
  await actions.send('aegis', 'Hold position.');
  expect(payloadAt(2)).toMatchObject({ requestId: 'taxi-2', expectedCycle: live.cycle });
});

it('reconciles a committed old request without submitting a new delivery after navigation changes', async () => {
  let live = context;
  answers(network, () => ({ ...reply, status: 'replayed' }));
  const ids = vi.fn().mockReturnValue('taxi-1');
  const actions = actionsFor(() => live, ids);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toMatchObject({ kind: 'error' });
  live = { ...context, cycle: 4, navigationRevision: 3 };
  expect(await actions.send('aegis', 'Hold position.')).toMatchObject({ kind: 'reply',
    reply: { status: 'replayed', cycle: 3 } });
  expect(ids).toHaveBeenCalledTimes(1);
  expect(transport.calls).toHaveLength(2);
});

it('keeps a known late delivery bound until the new authority reconciles it', async () => {
  let live = context;
  answers(() => { live = { ...context, navigationRevision: 3 }; return reply; }, () => ({ ...reply, status: 'replayed' }));
  const ids = vi.fn().mockReturnValue('taxi-1');
  const actions = actionsFor(() => live, ids);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/changed/i) });
  expect(await actions.send('aegis', 'Hold position.')).toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  expect(payloadAt(1)).toMatchObject({ requestId: 'taxi-1', reconcileOnly: true });
  expect(ids).toHaveBeenCalledTimes(1);
});

it('surfaces a definitive server rejection as normalised copy, never the server text', async () => {
  transport.handle(() => { throw Object.assign(
    new Error('scoutTaxi lease fleet-2 holder explorer revision 7 mismatch'), { code: 'functions/permission-denied' }); });
  const actions = actionsFor(() => context);
  const failure = await actions.send('aegis', 'Hold position.');
  expect(failure).toEqual({ kind: 'error', message: commandErrorGuidance('unauthorized') });
  expect(failure.kind === 'error' && failure.message).not.toMatch(/revision 7/);
});

it('keeps the uncertain request id when a reconciliation probe is refused, so the next probe still carries it', async () => {
  let live = context;
  answers(network, () => { throw Object.assign(new Error('raw'), { code: 'functions/failed-precondition' }); },
    () => ({ ...reply, status: 'replayed' }));
  const ids = vi.fn().mockReturnValueOnce('taxi-1').mockReturnValueOnce('taxi-2');
  const actions = actionsFor(() => live, ids);
  await actions.send('aegis', 'Hold position.');
  live = { ...context, navigationRevision: 3 };
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: expect.stringMatching(/uncertain/i) });

  await actions.send('aegis', 'Hold position.');

  expect(payloadAt(2)).toMatchObject({ requestId: 'taxi-1', reconcileOnly: true });
});

// #645 (0.5.99): the courier's late-receipt notice reaches a member, so it never calls the fleet a "group".
it('tells the courier their authority changed without a bare group', async () => {
  let current = context;
  transport.handle(() => { current = { ...context, navigationRevision: 3 }; return reply; });
  const actions = actionsFor(() => current);
  await expect(actions.send('aegis', 'Hold position.')).resolves.toEqual({ kind: 'error',
    message: 'Courier authority changed. Refresh to continue.' });
});
