import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCandidateAttempt, executeCandidateAttempt, readCandidateWorkspace, recoverCandidateAttempt } from './candidateService';

const transport = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => transport.call }));
vi.mock('./firebase', () => ({ functions: () => ({}) }));
const choice = { expectedRevision: 0, expectedGroupId: 'fleet-1', code: 'N' as const,
  coordinate: '6798', action: 'contribute-materials' as const, shipId: 'aegis', amount: 1 };
const result = (attempt: ReturnType<typeof createCandidateAttempt>) => ({ type: 'candidate-action-result', status: 'committed',
  sessionId: 's1', requestId: attempt.requestId, revision: 1, code: 'N', action: choice.action, summary: 'One material committed.' });
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
  useSessionStore.setState({ session: { id: 's1' } as never,
    me: { uid: 'u1', role: 'player', sessionId: 's1', fleetGroupId: 'fleet-1' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null });
});
it('projects the shared server-selected edition and global N/O lock to the current actor', async () => {
  transport.call.mockResolvedValueOnce({ data: { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1',
    cycle: 6, revision: 3, edition: 'deluxe', editionLocked: true, paths: [] } });
  const workspace = await readCandidateWorkspace('fleet-1');
  expect(workspace).toMatchObject({ edition: 'deluxe', editionLocked: true });
});
it('rejects an unknown or missing server edition instead of inferring rules in the client', async () => {
  transport.call.mockResolvedValueOnce({ data: { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1',
    cycle: 6, revision: 3, edition: 'unlisted', editionLocked: false, paths: [] } });
  await expect(readCandidateWorkspace('fleet-1')).rejects.toThrow(/candidate operation report/i);
  transport.call.mockResolvedValueOnce({ data: { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1',
    cycle: 6, revision: 3, editionLocked: false, paths: [] } });
  await expect(readCandidateWorkspace('fleet-1')).rejects.toThrow(/candidate operation report/i);
});
it('persists the exact interrupted attempt and recovers it across component reload without another identity', async () => {
  const attempt = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow('network interrupted');
  expect(recoverCandidateAttempt('fleet-1')).toEqual(attempt);
  expect(() => createCandidateAttempt(choice)).toThrow(/original/i);
  transport.call.mockResolvedValueOnce({ data: result(attempt) });
  await executeCandidateAttempt(recoverCandidateAttempt('fleet-1')!);
  expect(transport.call.mock.calls[0]?.[0]).toEqual(transport.call.mock.calls[1]?.[0]);
  expect(recoverCandidateAttempt('fleet-1')).toBeUndefined();
});
it('refuses a changed payload under a retained original request ID without overwriting recovery', async () => {
  const attempt = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow();
  transport.call.mockResolvedValue({ data: result(attempt) });
  await expect(executeCandidateAttempt({ ...attempt, amount: 2 })).rejects.toThrow(/original|changed/i);
  expect(transport.call).toHaveBeenCalledTimes(1);
  expect(recoverCandidateAttempt('fleet-1')).toEqual(attempt);
});
it('keeps the receipt pending if the current player changes group before it returns', async () => {
  const attempt = createCandidateAttempt(choice);
  transport.call.mockImplementation(async () => {
    useSessionStore.setState({ me: { uid: 'u1', role: 'player', sessionId: 's1', fleetGroupId: 'fleet-2' } as never });
    return { data: result(attempt) };
  });
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow(/audience|group|identity/i);
  useSessionStore.setState({ me: { uid: 'u1', role: 'player', sessionId: 's1', fleetGroupId: 'fleet-1' } as never });
  expect(recoverCandidateAttempt('fleet-1')).toEqual(attempt);
});
it('refuses to send another request over an interrupted original after a fleet-group change, keeping the original recoverable in its group', async () => {
  const attempt = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow();
  useSessionStore.setState({ me: { uid: 'u1', role: 'player', sessionId: 's1', fleetGroupId: 'fleet-2' } as never });
  await expect(executeCandidateAttempt({ ...attempt, requestId: 'new-request', expectedGroupId: 'fleet-2' })).rejects.toThrow(/original/i);
  expect(transport.call).toHaveBeenCalledTimes(1);
  useSessionStore.setState({ me: { uid: 'u1', role: 'player', sessionId: 's1', fleetGroupId: 'fleet-1' } as never });
  expect(recoverCandidateAttempt('fleet-1')).toEqual(attempt);
});
it('rejects a mismatched committed request receipt and private derived values', async () => {
  const attempt = createCandidateAttempt(choice);
  transport.call.mockResolvedValueOnce({ data: { ...result(attempt), requestId: 'unrelated' } });
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow(/result|receipt|original/i);
  transport.call.mockResolvedValueOnce({ data: { ...result(attempt), scouts: 8 } });
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow(/result|receipt|original/i);
});
it('marks a workspace read that a newer accepted session snapshot overtook as retryable, not as a refusal', async () => {
  const { acceptServerSessionAuthority, sessionSnapshotAuthorityFor } = await import('./sessionSnapshotAuthority');
  transport.call.mockImplementationOnce(async () => {
    acceptServerSessionAuthority(sessionSnapshotAuthorityFor('s1', 'u1'), { id: 's1', phase: 'active' } as never,
      undefined, false, true);
    return { data: { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 1, revision: 0,
      edition: 'home', editionLocked: false, paths: [] } };
  });
  await expect(readCandidateWorkspace('fleet-1')).rejects.toMatchObject({ name: 'CandidateReadMovedError',
    message: 'Candidate session authority changed. Refresh the live report.' });
});
it('releases the saved request after a definitive server refusal, so the player can choose again', async () => {
  // A stale-revision refusal stores no receipt on the server, so retrying the
  // same request can never succeed; keeping it would lock out every new choice.
  const attempt = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(Object.assign(new Error('Candidate revision changed; refresh the live record.'),
    { code: 'functions/failed-precondition' }));
  await expect(executeCandidateAttempt(attempt)).rejects.toThrow('Candidate revision changed');
  expect(recoverCandidateAttempt('fleet-1')).toBeUndefined();
  expect(createCandidateAttempt({ ...choice, expectedRevision: 1 })).toMatchObject({ expectedRevision: 1 });
});
it('releases the saved request on a permission refusal but keeps it when the outcome is unknown', async () => {
  const refused = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(Object.assign(new Error('This ship is not yours to command.'),
    { code: 'functions/permission-denied' }));
  await expect(executeCandidateAttempt(refused)).rejects.toThrow();
  expect(recoverCandidateAttempt('fleet-1')).toBeUndefined();
  const lost = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(Object.assign(new Error('deadline exceeded'), { code: 'functions/deadline-exceeded' }));
  await expect(executeCandidateAttempt(lost)).rejects.toThrow();
  expect(recoverCandidateAttempt('fleet-1')).toEqual(lost);
});
it('still sends the choice when the browser refuses to save the recovery copy', async () => {
  const attempt = createCandidateAttempt(choice);
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
  transport.call.mockResolvedValueOnce({ data: result(attempt) });
  try { await expect(executeCandidateAttempt(attempt)).resolves.toMatchObject({ status: 'committed' }); }
  finally { setItem.mockRestore(); }
});
it('lets a player choose again in a new fleet group after an unknown outcome, dropping the request it can no longer recover (follow-up review 5)', async () => {
  const lost = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(lost)).rejects.toThrow('network interrupted');
  // The fleet split: this player is now in fleet 2, where the fleet 1 request can never be recovered.
  useSessionStore.setState({ me: { uid: 'u1', role: 'player', sessionId: 's1', fleetGroupId: 'fleet-2' } as never });
  expect(recoverCandidateAttempt('fleet-2')).toBeUndefined();

  const next = createCandidateAttempt({ ...choice, expectedGroupId: 'fleet-2' });
  transport.call.mockResolvedValueOnce({ data: result(next) });
  await expect(executeCandidateAttempt(next)).resolves.toMatchObject({ status: 'committed', requestId: next.requestId });
  expect(transport.call).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: next.requestId, expectedGroupId: 'fleet-2' }));
});
it('lets a GM in another GM slot choose again after an unknown outcome (follow-up review 5)', async () => {
  const gm = (id: string) => useSessionStore.setState({ me: { uid: 'u1', role: 'gm', sessionId: 's1', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id, uid: 'u1', sessionId: 's1', claimedAt: 1 } as never });
  gm('slot-a');
  const lost = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(lost)).rejects.toThrow('network interrupted');
  gm('slot-b');
  expect(recoverCandidateAttempt('fleet-1')).toBeUndefined();

  const next = createCandidateAttempt(choice);
  expect(next).toMatchObject({ instanceId: 'slot-b' });
  // The slot-a request can never be recovered from slot b, so it no longer blocks a new choice.
  transport.call.mockResolvedValueOnce({ data: result(next) });
  await expect(executeCandidateAttempt(next)).resolves.toMatchObject({ status: 'committed' });
});
it('keeps a GM\'s unknown-outcome request recoverable when the same GM slot turns to another fleet group (srvfix3 finding 6)', async () => {
  useSessionStore.setState({ me: { uid: 'u1', role: 'gm', sessionId: 's1', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'slot-a', uid: 'u1', sessionId: 's1', claimedAt: 1 } as never });
  const lost = createCandidateAttempt(choice);
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(lost)).rejects.toThrow('network interrupted');

  // The same GM slot can switch back to fleet 1 and recover it, so a fleet 2 choice waits for that.
  expect(() => createCandidateAttempt({ ...choice, expectedGroupId: 'fleet-2' })).toThrow(/original/i);
  expect(recoverCandidateAttempt('fleet-1')).toEqual(lost);
});
it('drops a GM\'s unknown-outcome request once its fleet group was merged away, so the GM can choose again (#618 item 3)', async () => {
  const groups = (shipFleetGroupIds: Record<string, string>) => useSessionStore.setState({
    session: { id: 's1', shipFleetGroupIds } as never,
    me: { uid: 'u1', role: 'gm', sessionId: 's1', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'slot-a', uid: 'u1', sessionId: 's1', claimedAt: 1 } as never,
  });
  groups({ aegis: 'fleet-1', shepherd: 'fleet-2' });
  const lost = createCandidateAttempt({ ...choice, expectedGroupId: 'fleet-2', shipId: 'shepherd' });
  transport.call.mockRejectedValueOnce(new Error('network interrupted'));
  await expect(executeCandidateAttempt(lost)).rejects.toThrow('network interrupted');

  // Fleet 2 merged into fleet 1: no group can recover the fleet 2 request any more.
  groups({ aegis: 'fleet-1', shepherd: 'fleet-1' });
  const next = createCandidateAttempt(choice);
  expect(next).toMatchObject({ expectedGroupId: 'fleet-1', instanceId: 'slot-a' });
  transport.call.mockResolvedValueOnce({ data: result(next) });
  await expect(executeCandidateAttempt(next)).resolves.toMatchObject({ status: 'committed', requestId: next.requestId });
});
