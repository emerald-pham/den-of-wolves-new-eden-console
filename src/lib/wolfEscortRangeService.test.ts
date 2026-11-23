import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { getWolfEscortRangeActionChoice, commitWolfEscortRangeActionChoice, wolfEscortRangeAction, wolfEscortRangeRead } from './wolfEscortRangeService';

let transport: InMemoryCommandTransport;

const view = { type: 'dione-maliades-range-action-view', sessionId: 's1', attackId: 'attack-2', turn: 2,
  revision: 8, range: 'medium-range', choiceStatus: 'pending', launched: true, damage: 1, destroyed: false,
  targets: [{ instanceId: 'contact-1', label: 'Wolf contact 1', targetNumber: 1 }] } as const;
beforeEach(() => {
  transport = createInMemoryCommandTransport();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '', currentTurn: 2,
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'u1', holderUid: 'u1', revision: 0 } },
  }, { uid: 'u1', sessionId: 's1', displayName: 'Engineer', role: 'player', seatId: null,
    assignedRoleId: 'dione-engineer', activeConsoleRoleId: 'dione-engineer', fleetGroupId: 'fleet-1', joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});
it('reads exact member-safe Maliades choices and rejects private fields or invalid contacts', async () => {
  const transport = createInMemoryCommandTransport(() => view);
  const client = createCommandClient(transport);
  await expect(client.read(wolfEscortRangeRead('medium-range', 'maliades'))).resolves.toEqual({ kind: 'reply', reply: view });
  expect(transport.calls).toEqual([{ callable: 'getWolfEscortRangeActionChoice',
    payload: { sessionId: 's1', range: 'medium-range', sourceId: 'maliades' } }]);
  transport.handle(() => ({ ...view, dice: [6] }));
  await expect(client.read(wolfEscortRangeRead('medium-range', 'maliades'))).resolves.toMatchObject({ kind: 'error' });
  transport.handle(() => ({ ...view, targets: [{ instanceId: 'wolf-1', label: 'Private', targetNumber: 1 }] }));
  await expect(client.read(wolfEscortRangeRead('medium-range', 'maliades'))).resolves.toMatchObject({ kind: 'error' });
});
it('sends an explicit pass and binds the exact source, attack, count, and next revision receipt', async () => {
  const receipt = (payload: Readonly<Record<string, unknown>>, attackId = 'attack-2') => ({
    type: 'wolf-escort-range-action-choice', status: 'committed',
    sessionId: 's1', requestId: payload.requestId, attackId, turn: 2, revision: 9,
    range: 'medium-range', sourceId: 'maliades', choiceStatus: 'pending-resolution', actionCount: 0 });
  const transport = createInMemoryCommandTransport((_callable, payload) => receipt(payload));
  const client = createCommandClient(transport);
  await expect(client.send(wolfEscortRangeAction(view, 'maliades', [])))
    .resolves.toMatchObject({ kind: 'reply', reply: { actionCount: 0, revision: 9 } });
  expect(transport.calls).toEqual([{ callable: 'commitWolfEscortRangeActionChoice', payload: { sessionId: 's1',
    requestId: expect.any(String), sourceId: 'maliades', range: 'medium-range', expectedTurn: 2, expectedRevision: 8, actions: [] } }]);
  transport.handle((_callable, payload) => receipt(payload, 'other-attack'));
  await expect(client.send(wolfEscortRangeAction(view, 'maliades', []))).resolves.toMatchObject({ kind: 'error' });
});
it('refuses an escort choice from a console without current Maliades custody before sending', () => {
  const current = useSessionStore.getState();
  current.setSession({ ...current.session!, shuttleControl: { maliades: { ...current.session!.shuttleControl!.maliades!, holderUid: 'u2' } } });
  expect(() => wolfEscortRangeAction(view, 'maliades', [])).toThrow('The current escort owner and custody are required.');
});
it('discards a late escort view that arrives after the console switched roles', async () => {
  const transport = createInMemoryCommandTransport(() => {
    const current = useSessionStore.getState();
    current.setIdentity(current.session!, { ...current.me!, assignedRoleId: 'dione-gardener', activeConsoleRoleId: 'dione-gardener' });
    return view;
  });
  await expect(createCommandClient(transport).read(wolfEscortRangeRead('medium-range', 'maliades')))
    .resolves.toMatchObject({ kind: 'error' });
});
it('withholds requests on cached state or wrong current custody and discards a late role-switch reply', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(getWolfEscortRangeActionChoice('medium-range', 'maliades', transport)).rejects.toThrow(/live session/i);
  expect(transport.calls).toEqual([]);
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  transport.handle(() => {
    const current = useSessionStore.getState();
    current.setIdentity(current.session!, { ...current.me!, assignedRoleId: 'dione-gardener', activeConsoleRoleId: 'dione-gardener' });
    return view;
  });
  await expect(getWolfEscortRangeActionChoice('medium-range', 'maliades', transport)).rejects.toThrow(/authority changed/i);
});

it('shows normalised copy instead of the server text when the escort view read is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('maliades holder u1 not in attack-2 roster'), { code: 'functions/permission-denied' });
  });

  await expect(getWolfEscortRangeActionChoice('medium-range', 'maliades', transport))
    .rejects.toThrow('This command is not available to the current station.');
});
