import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { getWolfEscortRangeActionChoice, commitWolfEscortRangeActionChoice } from './wolfEscortRangeService';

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
  transport.handle(() => view);
  await expect(getWolfEscortRangeActionChoice('medium-range', 'maliades', transport)).resolves.toEqual(view);
  expect(transport.calls.at(-1)).toEqual({ callable: 'getWolfEscortRangeActionChoice',
    payload: { sessionId: 's1', range: 'medium-range', sourceId: 'maliades' } });
  transport.handle(() => ({ ...view, dice: [6] }));
  await expect(getWolfEscortRangeActionChoice('medium-range', 'maliades', transport)).rejects.toThrow(/invalid/i);
  transport.handle(() => ({ ...view, targets: [{ instanceId: 'wolf-1', label: 'Private', targetNumber: 1 }] }));
  await expect(getWolfEscortRangeActionChoice('medium-range', 'maliades', transport)).rejects.toThrow(/invalid/i);
});
it('sends an explicit pass and binds the exact source, attack, count, and next revision receipt', async () => {
  const commands = createCommandClient(transport);
  transport.handle((_callable, payload) => ({ type: 'wolf-escort-range-action-choice', status: 'committed',
    sessionId: 's1', requestId: payload.requestId, attackId: 'attack-2', turn: 2, revision: 9,
    range: 'medium-range', sourceId: 'maliades', choiceStatus: 'pending-resolution', actionCount: 0 }));
  await expect(commitWolfEscortRangeActionChoice(commands, view, 'maliades', [])).resolves.toMatchObject({ actionCount: 0, revision: 9 });
  expect(transport.calls[0]).toEqual({ callable: 'commitWolfEscortRangeActionChoice', payload: { sessionId: 's1',
    requestId: expect.any(String), expectedTurn: 2, expectedRevision: 8, sourceId: 'maliades', range: 'medium-range', actions: [] } });
  transport.handle((_callable, payload) => ({ type: 'wolf-escort-range-action-choice', status: 'committed',
    sessionId: 's1', requestId: payload.requestId, attackId: 'other-attack', turn: 2, revision: 9,
    range: 'medium-range', sourceId: 'maliades', choiceStatus: 'pending-resolution', actionCount: 0 }));
  await expect(commitWolfEscortRangeActionChoice(commands, view, 'maliades', [])).rejects.toThrow(CommandFailure);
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
