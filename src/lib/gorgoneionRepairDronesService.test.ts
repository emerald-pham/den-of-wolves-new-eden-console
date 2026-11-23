import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { ClientGuardError, createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import { gorgoneionRepairDronesAction } from './gorgoneionRepairDronesService';

const command = {
  expectedCycle: 3, expectedRepairRevision: 0,
  expectedDockingRevision: 2, expectedHostShipId: 'aegis', systemId: 'reactor',
};
const requestId = 'gorg-repair-1';
const reply = (status: 'committed' | 'replayed' = 'committed') => ({
  status, sessionId: 's1', requestId, smallShipId: 'gorgoneion',
  hostShipId: 'aegis', systemId: 'reactor', materialsSpent: 3,
  materialsRemaining: 2, cycle: 3, repairRevision: 1,
});
const staleReply = (overrides: Record<string, unknown> = {}) => ({
  status: 'stale', sessionId: 's1', requestId,
  actorUid: 'captain', actorRoleId: 'gorgoneion-captain', smallShipId: 'gorgoneion',
  hostShipId: 'aegis', systemId: 'reactor',
  expectedCycle: 3, cycle: 3, expectedRepairRevision: 0, repairRevision: 1,
  expectedDockingRevision: 2, dockingRevision: 2, repairCycle: 2,
  ...overrides,
});

function send(handler: CommandHandler, sent = command) {
  const transport = createInMemoryCommandTransport(handler);
  const result = createCommandClient(transport, () => requestId).send(gorgoneionRepairDronesAction(sent));
  return { transport, result };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'captain', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
    assignedRoleId: 'warrior-captain', replacementRoleId: 'gorgoneion-captain',
    activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends current revision-bound host/dock authority and validates the committed result', async () => {
  const { transport, result } = send(() => reply());
  await expect(result).resolves.toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'aegis', systemId: 'reactor',
    materialsSpent: 3, materialsRemaining: 2, cycle: 3, repairRevision: 1,
  } });
  expect(transport.calls).toEqual([{ callable: 'repairGorgoneionWithDrones', payload: {
    sessionId: 's1', requestId, ...command,
  } }]);
});

it('accepts exact replays and rejects a response bound to another repair', async () => {
  await expect(send(() => reply('replayed')).result)
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  await expect(send(() => ({ ...reply(), materialsSpent: 2 })).result)
    .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('accepts only a stale reply bound to this actor, role, target, host, cycle, and both revisions', async () => {
  await expect(send(() => staleReply()).result).resolves.toEqual({ kind: 'reply', reply: {
    status: 'stale', hostShipId: 'aegis', systemId: 'reactor',
    cycle: 3, repairCycle: 2, repairRevision: 1,
  } });

  for (const mismatch of [
    { requestId: 'another-request' },
    { actorUid: 'another-actor' },
    { actorRoleId: 'warrior-captain' },
    { smallShipId: 'warrior' },
    { hostShipId: 'icebreaker' },
    { systemId: 'storage' },
    { expectedCycle: 2 },
    { cycle: 2 },
    { expectedRepairRevision: 1 },
    { repairRevision: 0 },
    { expectedDockingRevision: 1 },
    { dockingRevision: 1 },
    { repairCycle: 4 },
    { repairCycle: 0 },
    { extraAuthority: 'mixed' },
  ]) {
    await expect(send(() => staleReply(mismatch)).result)
      .resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  }
});

it('rejects a stale reply after the Gorgoneion Captain role is lost while pending', async () => {
  let resolve!: (value: unknown) => void;
  const { result } = send(() => new Promise((complete) => { resolve = complete; }));
  const current = useSessionStore.getState();
  useSessionStore.getState().setIdentity(current.session!, { ...current.me!, replacementRoleId: null });
  resolve(staleReply());
  await expect(result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('rejects a stale reply after the Gorgoneion player identity changes while pending', async () => {
  let resolve!: (value: unknown) => void;
  const { result } = send(() => new Promise((complete) => { resolve = complete; }));
  const current = useSessionStore.getState();
  useSessionStore.getState().setIdentity(current.session!, { ...current.me!, uid: 'another-captain' });
  resolve(staleReply());
  await expect(result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

it('rejects malformed commands and cache-backed session authority before calling the backend', async () => {
  expect(() => gorgoneionRepairDronesAction({ ...command, expectedDockingRevision: -1 }))
    .toThrow(ClientGuardError);
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  const { transport, result } = send(() => reply());
  await expect(result).resolves.toMatchObject({
    kind: 'error', error: { notSent: true, message: expect.stringMatching(/live session state/i) },
  });
  expect(transport.calls).toEqual([]);
});
