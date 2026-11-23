import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { baseCapybaraCargoTransferAction, isValidBaseCapybaraCargoTransfer } from './baseCapybaraCargoService';

const command = {
  expectedCycle: 3, expectedRevision: 0,
  expectedDockingRevision: 2, expectedHostShipId: 'aegis',
  resourceId: 'materials' as const, direction: 'load' as const, amount: 2,
};
const reply = (status: 'committed' | 'replayed' = 'committed', patch: Record<string, unknown> = {}) =>
  (_callable: string, payload: Readonly<Record<string, unknown>>) => ({
    status, sessionId: payload.sessionId, requestId: payload.requestId, cycle: 3,
    hostShipId: 'aegis', resourceId: 'materials', direction: 'load', amount: 2,
    cargoRevision: 1, ...patch,
  });
const staleReply = (patch: Record<string, unknown> = {}) =>
  (_callable: string, payload: Readonly<Record<string, unknown>>) => ({
    status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId,
    expectedCycle: 3, currentCycle: 3,
    expectedHostShipId: 'aegis', currentHostShipId: 'aegis',
    expectedDockingRevision: 2, currentDockingRevision: 2,
    resourceId: 'materials', direction: 'load', amount: 2,
    expectedRevision: 0, currentCargoRevision: 1,
    ...patch,
  });

let transport: InMemoryCommandTransport;
const send = () => createCommandClient(transport, () => 'capybara-cargo-1').send(baseCapybaraCargoTransferAction(command));

beforeEach(() => {
  transport = createInMemoryCommandTransport(reply());
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'captain', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
    assignedRoleId: 'doctor', replacementRoleId: 'capybara-small-captain',
    activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the exact revision-bound cargo command and validates its transaction result', async () => {
  await expect(send()).resolves.toEqual({ kind: 'reply', reply: {
    status: 'committed', hostShipId: 'aegis', resourceId: 'materials',
    direction: 'load', amount: 2, cycle: 3, cargoRevision: 1,
  } });
  expect(transport.calls).toEqual([{ callable: 'transferBaseCapybaraCargo',
    payload: { sessionId: 's1', requestId: 'capybara-cargo-1', ...command } }]);
});

it('accepts the identical replay and rejects a mismatched result or cached authority', async () => {
  transport.handle(reply('replayed'));
  await expect(send()).resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  transport.handle(reply('committed', { amount: 3 }));
  await expect(send()).resolves.toMatchObject({ kind: 'error' });
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(send()).resolves.toMatchObject({ kind: 'error', error: { message: expect.stringMatching(/live session state/i) } });
});

it('accepts only a strictly request-bound stale envelope with a newer cargo revision', async () => {
  transport.handle(staleReply());
  await expect(send()).resolves.toEqual({ kind: 'reply', reply: staleReply()('transferBaseCapybaraCargo', {
    sessionId: 's1', requestId: 'capybara-cargo-1' }) });

  for (const malformed of [
    staleReply({ amount: 3 }),
    staleReply({ sessionId: 'other' }),
    staleReply({ currentCargoRevision: command.expectedRevision }),
    staleReply({ currentHostShipId: 'dione' }),
    staleReply({ inventory: { materials: 3 } }),
  ]) {
    transport.handle(malformed);
    await expect(send()).resolves.toMatchObject({ kind: 'error' });
  }
});

it('rejects nonpositive, fractional, or unsupported resources before calling the server', () => {
  expect(isValidBaseCapybaraCargoTransfer(command)).toBe(true);
  expect(isValidBaseCapybaraCargoTransfer({ ...command, amount: 0 })).toBe(false);
  expect(isValidBaseCapybaraCargoTransfer({ ...command, amount: 1.5 })).toBe(false);
  expect(isValidBaseCapybaraCargoTransfer({ ...command, resourceId: 'scrap' as never })).toBe(false);
});
