import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'gm1' } }), functions: () => ({}),
}));
const { httpsCallable } = await import('firebase/functions');
const { settleWolfBoarding } = await import('./sessionService');

// #596 (596-A9): the facilitator's table settlement of a boarding held on a record no facilitator control corrects.
const reason = 'The Philia cargo record is unreadable, so the boarding was resolved at the battle table.';
const targets = [{ targetShipId: 'aegis', survivingBoardingParties: 2, securityTeams: 3,
  craftSecurityTeams: { philia: 1 }, militiaLeaderKilled: false }];

function reply(payload: Record<string, unknown>) {
  return { status: 'committed', type: 'wolf-boarding-settlement', sessionId: payload.sessionId,
    requestId: payload.requestId, attackId: 'wolf-attack-1', turn: 2, revision: 10 };
}

beforeEach(() => {
  vi.resetAllMocks(); useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Settlement test', joinCode: '1234', phase: 'active', currentTurn: 2,
    ownerUid: 'gm1', createdAt: '', updatedAt: '',
  }, { uid: 'gm1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'gm1', name: 'GM test', deviceLabel: 'Browser', claimedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the table result for every boarded ship, a trimmed reason and the revision the hold showed', async () => {
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({ data: reply(payload) })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await expect(settleWolfBoarding(9, `  ${reason}  `, targets)).resolves.toMatchObject({
    status: 'committed', type: 'wolf-boarding-settlement', revision: 10 });

  expect(vi.mocked(httpsCallable).mock.calls[0]?.[1]).toBe('settleWolfBoarding');
  expect(call).toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'instance-1', requestId: expect.any(String),
    expectedRevision: 9, reason, targets });
});

it.each(['', ' '.repeat(5), 'x'.repeat(301)])('denies a missing or overlong reason before any callable: %#', async (invalid) => {
  await expect(settleWolfBoarding(9, invalid, targets)).rejects.toThrow(/reason/i);
  expect(httpsCallable).not.toHaveBeenCalled();
});

it.each([
  ['another request', (value: ReturnType<typeof reply>) => ({ ...value, requestId: 'someone-else' })],
  ['a revision that skipped', (value: ReturnType<typeof reply>) => ({ ...value, revision: 12 })],
  ['an uncommitted settlement', (value: ReturnType<typeof reply>) => ({ ...value, status: 'stale' })],
])('rejects %s in the settlement reply', async (_label, mutate) => {
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({ data: mutate(reply(payload)) })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await expect(settleWolfBoarding(9, reason, targets)).rejects.toThrow(/invalid.*settlement/i);
});
