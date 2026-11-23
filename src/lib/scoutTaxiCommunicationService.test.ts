import { expect, it, vi } from 'vitest';
import { createScoutTaxiCommunicationActions, type ScoutTaxiCommunicationContext } from './scoutTaxiCommunicationService';
import { CommandFailure } from './commandClient';
import { commandErrorGuidance } from './commandErrors';

const context: ScoutTaxiCommunicationContext = { sessionId: 's1', actorUid: 'explorer', groupId: 'fleet-2',
  shuttleId: 'hummingbird', cycle: 3, controlRevision: 0, navigationRevision: 2, ready: true };
const reply = { status: 'committed', requestId: 'taxi-1', shuttleId: 'hummingbird', targetShipId: 'aegis', cycle: 3 };

it('sends one bounded separate courier action without choosing an audience or coordinate', async () => {
  const transport = vi.fn().mockResolvedValue(reply);
  const actions = createScoutTaxiCommunicationActions(() => context, transport, () => 'taxi-1');
  expect(await actions.send('aegis', '  Hold position.  ')).toEqual(reply);
  expect(transport).toHaveBeenCalledWith({ sessionId: 's1', requestId: 'taxi-1', shuttleId: 'hummingbird',
    targetShipId: 'aegis', text: 'Hold position.', expectedCycle: 3, expectedControlRevision: 0, expectedNavigationRevision: 2 });
});

it('retains the same request after an uncertain response and blocks edited retries', async () => {
  const transport = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(reply);
  const ids = vi.fn().mockReturnValue('taxi-1');
  const actions = createScoutTaxiCommunicationActions(() => context, transport, ids);
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/uncertain/i);
  await expect(actions.send('aegis', 'Changed note.')).rejects.toThrow(/exact/i);
  expect(transport).toHaveBeenCalledTimes(1);
  await actions.send('aegis', 'Hold position.');
  expect(transport.mock.calls[0]).toEqual(transport.mock.calls[1]);
  expect(ids).toHaveBeenCalledTimes(1);
});

it('allows corrected input after definitive server rejection without reusing its request', async () => {
  const transport = vi.fn().mockRejectedValueOnce({ code: 'functions/failed-precondition' })
    .mockResolvedValue({ ...reply, requestId: 'taxi-2' });
  const ids = vi.fn().mockReturnValueOnce('taxi-1').mockReturnValueOnce('taxi-2');
  const actions = createScoutTaxiCommunicationActions(() => context, transport, ids);
  await expect(actions.send('aegis', 'First note.')).rejects.toThrow();
  await actions.send('aegis', 'Corrected note.');
  expect(transport.mock.calls[1]?.[0].requestId).toBe('taxi-2');
});

it('rejects a late receipt after the actor, group or authority revision changes', async () => {
  let current = context;
  const transport = vi.fn(async () => { current = { ...context, navigationRevision: 3 }; return reply; });
  const actions = createScoutTaxiCommunicationActions(() => current, transport, () => 'taxi-1');
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/changed/i);
});

it('does not accept a response exposing another audience or hidden chart fields', async () => {
  const transport = vi.fn().mockResolvedValue({ ...reply, targetCoordinate: '5143', targetGroupId: 'fleet-1' });
  const actions = createScoutTaxiCommunicationActions(() => context, transport, () => 'taxi-1');
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/uncertain/i);
});

it.each(['', 'x'.repeat(201)])('rejects an invalid bounded note before transport', async text => {
  const transport = vi.fn();
  const actions = createScoutTaxiCommunicationActions(() => context, transport);
  await expect(actions.send('aegis', text)).rejects.toThrow(/200/i);
  expect(transport).not.toHaveBeenCalled();
});

it('fails closed while fresh holder and phase authority are unavailable', async () => {
  const transport = vi.fn();
  const actions = createScoutTaxiCommunicationActions(() => ({ ...context, ready: false }), transport);
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/live/i);
  expect(transport).not.toHaveBeenCalled();
});

it.each(['cycle', 'navigationRevision', 'controlRevision'] as const)('reconciles an obsolete uncertain %s before allowing a new delivery', async field => {
  let live = context;
  const transport = vi.fn().mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ ...reply, status: 'not-delivered' })
    .mockImplementationOnce(async payload => ({ ...reply, requestId: payload.requestId, cycle: payload.expectedCycle }));
  const ids = vi.fn().mockReturnValueOnce('taxi-1').mockReturnValueOnce('taxi-2');
  const actions = createScoutTaxiCommunicationActions(() => live, transport, ids);
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/uncertain/i);
  live = { ...context, [field]: context[field] + 1 };
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/not delivered.*draft/i);
  expect(transport.mock.calls[1]?.[0]).toEqual({ ...transport.mock.calls[0]?.[0], reconcileOnly: true });
  await actions.send('aegis', 'Hold position.');
  expect(transport.mock.calls[2]?.[0]).toMatchObject({ requestId: 'taxi-2', expectedCycle: live.cycle });
});

it('reconciles a committed old request without submitting a new delivery after navigation changes', async () => {
  let live = context;
  const transport = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ ...reply, status: 'replayed' });
  const ids = vi.fn().mockReturnValue('taxi-1');
  const actions = createScoutTaxiCommunicationActions(() => live, transport, ids);
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/uncertain/i);
  live = { ...context, cycle: 4, navigationRevision: 3 };
  expect(await actions.send('aegis', 'Hold position.')).toMatchObject({ status: 'replayed', cycle: 3 });
  expect(ids).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledTimes(2);
});

it('keeps a known late delivery bound until the new authority reconciles it', async () => {
  let live = context;
  const transport = vi.fn().mockImplementationOnce(async () => { live = { ...context, navigationRevision: 3 }; return reply; })
    .mockResolvedValueOnce({ ...reply, status: 'replayed' });
  const ids = vi.fn().mockReturnValue('taxi-1');
  const actions = createScoutTaxiCommunicationActions(() => live, transport, ids);
  await expect(actions.send('aegis', 'Hold position.')).rejects.toThrow(/changed/i);
  expect(await actions.send('aegis', 'Hold position.')).toMatchObject({ status: 'replayed' });
  expect(transport.mock.calls[1]?.[0]).toMatchObject({ requestId: 'taxi-1', reconcileOnly: true });
  expect(ids).toHaveBeenCalledTimes(1);
});

it('surfaces a definitive server rejection as normalised copy, never the server text', async () => {
  const transport = vi.fn().mockRejectedValue(Object.assign(
    new Error('scoutTaxi lease fleet-2 holder explorer revision 7 mismatch'), { code: 'functions/permission-denied' }));
  const actions = createScoutTaxiCommunicationActions(() => context, transport, () => 'taxi-1');
  const failure = await actions.send('aegis', 'Hold position.').then(() => undefined, (error: unknown) => error);
  expect(failure).toBeInstanceOf(CommandFailure);
  expect((failure as Error).message).toBe(commandErrorGuidance('unauthorized'));
  expect((failure as Error).message).not.toMatch(/revision 7/);
});

