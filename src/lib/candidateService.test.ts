import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCandidateAttempt, executeCandidateAttempt, readCandidateWorkspace, recoverCandidateAttempt } from './candidateService';
import { RING_WORKSPACE_GM_WIRE, RING_WORKSPACE_MEMBER_WIRE } from '../../tests/fixtures/candidateWorkspaceWire';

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

// #620 release 1: the server no longer builds a Station (P) candidate path,
// but still sends the P wire fields until release 2. The client must neither
// need nor read them, and must not accept a P path at all.
const STATION_WIRE_FIELDS = ['liberated', 'chargeCapacity', 'requiredCapacity', 'reactorShipIds', 'activated'];
const ringWirePath = (stationFields: boolean) => ({ code: 'N', coordinate: '6798', title: 'Ancient Jump Ring',
  blockers: [], nextActor: 'Ship crews.', materials: 2, materialsRequired: 10, researchCount: 0, researchRequired: 5,
  shuttleCommitted: false, repaired: false, sabotaged: false, completed: false, canSabotage: false,
  researchChoices: [], engineeringShuttles: [],
  ...(stationFields ? { liberated: false, chargeCapacity: 0, requiredCapacity: 18, reactorShipIds: [], activated: false } : {}),
  ships: [{ shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '',
    ...(stationFields ? { reactorCapacity: 0 } : {}) }] });
const workspaceReply = (paths: unknown[]) => ({ data: { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1',
  cycle: 6, revision: 3, edition: 'home', editionLocked: true, paths } });
it('reads a Ring path without the Station wire fields and keeps none of them when the server still sends them (#620)', async () => {
  transport.call.mockResolvedValueOnce(workspaceReply([ringWirePath(false)]));
  const withoutStation = await readCandidateWorkspace('fleet-1');
  expect(withoutStation.paths[0]).toMatchObject({ code: 'N', materials: 2, ships: [{ shipId: 'aegis', fuelCost: 5 }] });

  transport.call.mockResolvedValueOnce(workspaceReply([ringWirePath(true)]));
  const [ring] = (await readCandidateWorkspace('fleet-1')).paths;
  for (const field of STATION_WIRE_FIELDS) expect(ring).not.toHaveProperty(field);
  expect(ring!.ships[0]).not.toHaveProperty('reactorCapacity');
});
it('refuses a Station (P) candidate path instead of rendering it (#620)', async () => {
  transport.call.mockResolvedValueOnce(workspaceReply([{ ...ringWirePath(true), code: 'P', coordinate: '4888',
    title: 'Ancient Space Station' }]));
  await expect(readCandidateWorkspace('fleet-1')).rejects.toThrow(/candidate operation report/i);
});

// #589 release 2: the server stops sending the Station wire fields. This client
// file is byte-identical in 0.6.0 (the 0.6.1 rollback floor, `fed2956a7`) and
// 0.6.1 (`16a178e85`), so this one parse covers both. The wire fixture is the
// one candidatePaths.test.ts pins the server's real workspace to.
it('parses the workspace the server now sends, with no Station fields, as the 0.6.0 and 0.6.1 client (#589)', async () => {
  transport.call.mockResolvedValueOnce({ data: structuredClone(RING_WORKSPACE_MEMBER_WIRE) });
  const member = await readCandidateWorkspace('fleet-1');
  expect(member.paths).toEqual([expect.objectContaining({ code: 'N', coordinate: '6798', title: 'Ancient Jump Ring',
    materials: 4, researchCount: 2, repaired: false,
    ships: [{ shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '' },
      { shipId: 'shepherd', result: 'awaiting-choice', fuelCost: 5, canAct: false, blocker: 'Five fuel required.' }] })]);

  useSessionStore.setState({ me: { uid: 'u1', role: 'gm', sessionId: 's1', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'slot-a', uid: 'u1', sessionId: 's1', claimedAt: '2026-10-05T11:00:00.000Z' } as never });
  transport.call.mockResolvedValueOnce({ data: structuredClone(RING_WORKSPACE_GM_WIRE) });
  const gm = await readCandidateWorkspace('fleet-1');
  expect(gm.paths[0]?.ships.map(ship => ship.canAct)).toEqual([true, true]);
});

describe('a player reads the facilitator, never "GM", in candidate refusals (#681)', () => {
  it('asks a player with an interrupted request to recover it, without naming a GM connection', async () => {
    const attempt = createCandidateAttempt(choice);
    transport.call.mockRejectedValueOnce(new Error('network interrupted'));
    await expect(executeCandidateAttempt(attempt)).rejects.toThrow('network interrupted');
    expect(() => createCandidateAttempt(choice))
      .toThrow('Recover the original candidate request in its fleet group before making a new choice.');
  });
  it('tells a player a request from another session belongs there, without naming a GM connection', async () => {
    const attempt = { ...createCandidateAttempt(choice), sessionId: 's0' };
    await expect(executeCandidateAttempt(attempt))
      .rejects.toThrow('This candidate request belongs to its original session and connection.');
    expect(transport.call).not.toHaveBeenCalled();
  });
});

// Risk review 589-669 N6: the server sends the facilitator every candidate calculation
// audit of the group, whatever its code. Only Ring (N) audits are shown; a stored Deep
// Nebula (O) or Station (P) audit, which no released build wrote (only development or
// hand-edited data can hold one; risk review 589 N1),
// is left out instead of failing the whole facilitator workspace closed.
describe('the facilitator workspace and a stored Deep Nebula or Station calculation audit (#589)', () => {
  const audit = (requestId: string, code: string) => ({ type: 'candidate-calculation-audit', sessionId: 's1',
    groupId: 'fleet-1', requestId, code, coordinate: '6798', result: 'contribution-committed',
    calculation: { source: `home-v1.1-candidate-${code}`, cycle: 6 } });
  const gmRead = (audits: unknown[]) => {
    useSessionStore.setState({ me: { uid: 'u1', role: 'gm', sessionId: 's1', fleetGroupId: 'fleet-1' } as never,
      gmInstance: { id: 'slot-a', uid: 'u1', sessionId: 's1', claimedAt: '2026-10-05T11:00:00.000Z' } as never });
    transport.call.mockResolvedValueOnce({ data: { ...structuredClone(RING_WORKSPACE_GM_WIRE), privateCalculations: audits } });
    return readCandidateWorkspace('fleet-1');
  };
  it('shows the Ring audits and leaves out a stored O or P audit', async () => {
    const workspace = await gmRead([audit('ring-1', 'N'), audit('nebula-1', 'O'), audit('station-1', 'P'), audit('ring-2', 'N')]);
    expect(workspace.paths.map(path => path.code)).toEqual(['N']);
    expect(workspace.privateCalculations?.map(entry => entry.requestId)).toEqual(['ring-1', 'ring-2']);
  });
  it('still refuses an audit of an unknown code or a malformed Ring audit', async () => {
    await expect(gmRead([audit('ring-1', 'N'), audit('odd-1', 'X')])).rejects.toThrow(/candidate operation report/i);
    await expect(gmRead([{ ...audit('ring-1', 'N'), calculation: 'hidden' }])).rejects.toThrow(/candidate operation report/i);
  });
});
