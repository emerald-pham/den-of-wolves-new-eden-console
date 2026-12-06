import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;

const random = vi.hoisted(() => ({ randomInt: vi.fn(() => 1) }));
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: { path },
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? { docs: [...documents.keys()].filter((path) => path.startsWith(`${target.path}/`)).map(snapshot) }
    : snapshot(target.path));
  const set = vi.fn((target: { path: string }, value: Fields) => documents.set(target.path, { ...value }));
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, set }));
  return { documents, get, set, runTransaction, db: { doc: ref, collection: ref, runTransaction } };
});

vi.mock('node:crypto', () => random);
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp { toDate() { return new Date('2999-01-01T00:00:00Z'); } },
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string) { super(message); } },
  // The handler is the last argument whether or not runtime options come first.
  onCall: (...args: unknown[]) => ({ run: args.at(-1) as (request: unknown) => unknown }),
}));

import { runWolfAgentDetectorTest } from './index';
import { PURSUIT_EMERGENCY_AWAITING_LINE, PURSUIT_EMERGENCY_OFFERED_LINE } from './testing/pursuitEmergencyPauseCases';

const payload = {
  sessionId: 's1', requestId: 'detector-1', expectedCycle: 1, expectedRevision: 0, targetUid: 'u2',
};
function request(data: Record<string, unknown> = payload, uid = 'u1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}
function put(path: string, fields: Fields): void { mock.documents.set(path, { ...fields }); }

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.runTransaction.mockClear();
  random.randomInt.mockReset(); random.randomInt.mockReturnValue(1);
  put('sessions/s1', {
    phase: 'active', currentTurn: 1, activeVesselIds: ['shepherd'],
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2999-01-01T00:00:00Z', openAirspaceEndsAt: '2999-01-01T01:00:00Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: { endeavour: { ownerRoleId: 'shepherd-scientist', holderUid: 'u1' } },
  });
  put('sessions/s1/players/u1', {
    role: 'player', connected: true, displayName: 'Scientist', assignedRoleId: 'shepherd-scientist',
    activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/u2', { role: 'player', connected: true, displayName: 'Target' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['shepherd'], memberUids: ['u1', 'u2'] });
  put('sessions/s1/serverState/endeavourResearch', { 'wolf-agent-detector': 4 });
  put('sessions/s1/serverState/endeavourScienceDevices', { revision: 1, ecmBuilt: false, detectorBuilt: true });
  put('sessions/s1/secrets/loyalty-u2', {
    visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 },
  });
});

it('persists private reports separately from server-only truth and accuracy evidence', async () => {
  random.randomInt.mockReturnValue(4);
  const result = await runWolfAgentDetectorTest.run(request());
  expect(result).toEqual({
    status: 'committed', type: 'wolf-agent-detector-test', sessionId: 's1', requestId: 'detector-1',
    cycle: 1, revision: 1, investigatorUid: 'u1', targetUid: 'u2', targetDisplayName: 'Target', reportedWolf: true,
  });
  expect(result).not.toHaveProperty('actualWolf');
  expect(result).not.toHaveProperty('accuracyRoll');
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorReports/u1')).toMatchObject({
    visibleToUids: ['u1'], reportedWolf: true,
  });
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorReports/u1')).not.toHaveProperty('actualWolf');
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorAudits/detector-1')).toMatchObject({
    targetLoyaltyKind: 'wolf-agent', actualWolf: true, reportedWolf: true, accurate: true, accuracyRoll: 4,
  });
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorStates/u1')).toEqual({ cycle: 1, revision: 1, testsUsed: 1 });
});

it('refuses a test on a player in another part of a split fleet (#647)', async () => {
  // The target rode a scout taxi to Icebreaker, in the other part of the fleet.
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  mock.documents.get('sessions/s1')!.activeVesselIds = ['shepherd', 'icebreaker'];
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['shepherd'], memberUids: ['u1'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: ['u2'],
    memberShipIds: { u2: 'icebreaker' } });
  put('sessions/s1/players/u2', { role: 'player', connected: true, displayName: 'Target', fleetGroupId: 'fleet-2' });
  await expect(runWolfAgentDetectorTest.run(request()))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(random.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('requires durable Detector construction before testing', async () => {
  mock.documents.delete('sessions/s1/serverState/endeavourScienceDevices');

  await expect(runWolfAgentDetectorTest.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(random.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('returns an exact replay without consuming another die or detector allowance', async () => {
  const first = await runWolfAgentDetectorTest.run(request());
  const replay = await runWolfAgentDetectorTest.run(request());
  expect(replay).toEqual(first);
  expect(random.randomInt).toHaveBeenCalledOnce();
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorStates/u1')).toEqual({ cycle: 1, revision: 1, testsUsed: 1 });
});

it('limits the role to three tests per cycle and rejects client-supplied truth', async () => {
  put('sessions/s1/wolfAgentDetectorStates/u1', { cycle: 1, revision: 3, testsUsed: 3 });
  await expect(runWolfAgentDetectorTest.run(request({ ...payload, expectedRevision: 3, requestId: 'fourth' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(runWolfAgentDetectorTest.run(request({ ...payload, requestId: 'forged', actualWolf: false })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  expect(random.randomInt).not.toHaveBeenCalled();
});

it('requires a live active Scientist and the Endeavour holder', async () => {
  put('sessions/s1/players/u1', {
    role: 'player', connected: true, displayName: 'Scientist', assignedRoleId: 'shepherd-scientist',
    activeConsoleRoleId: 'shepherd-scientist', replacementRoleId: 'shepherd-scientist',
    replacementStatus: 'active', fleetGroupId: 'fleet-1',
  });
  await expect(runWolfAgentDetectorTest.run(request())).rejects.toMatchObject({ code: 'permission-denied' });
  expect(random.randomInt).not.toHaveBeenCalled();
});

it('samples five outcomes for the accepted four-in-five detector accuracy', async () => {
  random.randomInt.mockReturnValue(4);
  await runWolfAgentDetectorTest.run(request());
  expect(random.randomInt).toHaveBeenCalledWith(1, 6);
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorAudits/detector-1'))
    .toMatchObject({ actualWolf: true, reportedWolf: true, accurate: true, accuracyRoll: 4 });

  random.randomInt.mockReset();
  random.randomInt.mockReturnValue(5);
  // A one-in-five error is possible, while the exact accepted sample space is
  // 1–5 (1–4 accurate), not six equally likely die faces.
  const miss = await runWolfAgentDetectorTest.run(request({ ...payload, requestId: 'detector-2', expectedRevision: 1 }));
  expect(random.randomInt).toHaveBeenCalledWith(1, 6);
  expect(miss).toMatchObject({ reportedWolf: false });
  expect(mock.documents.get('sessions/s1/wolfAgentDetectorAudits/detector-2'))
    .toMatchObject({ actualWolf: true, reportedWolf: false, accurate: false, accuracyRoll: 5 });
});

it('rejects a previous-cycle exact retry before returning its receipt', async () => {
  await runWolfAgentDetectorTest.run(request());
  mock.documents.get('sessions/s1')!.currentTurn = 2;
  const phase = mock.documents.get('sessions/s1')!.turnPhase as Fields;
  phase.turn = 2;
  random.randomInt.mockClear();
  mock.set.mockClear();

  await expect(runWolfAgentDetectorTest.run(request())).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(random.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a detector test receipt and its audit as the previous release (0.5.87) stored them', async () => {
  // Release 0.5.87 stored these for this exact test, with an accuracy roll of 4.
  const storedReply = {
    status: 'committed', type: 'wolf-agent-detector-test', sessionId: 's1', requestId: 'detector-1',
    cycle: 1, revision: 1, investigatorUid: 'u1', targetUid: 'u2', targetDisplayName: 'Target', reportedWolf: true,
  };
  const storedReceipt = {
    fingerprint: {
      action: 'wolf-agent-detector-test', sessionId: 's1', requestId: 'detector-1', actorUid: 'u1',
      instanceId: null, expectedRevision: 0, payload: { expectedCycle: 1, targetUid: 'u2' },
    },
    result: storedReply,
    createdAt: 'server-time',
  };
  const storedAudit = {
    type: 'wolf-agent-detector-audit', sessionId: 's1', requestId: 'detector-1', cycle: 1, revision: 1,
    investigatorUid: 'u1', targetUid: 'u2', targetLoyaltyKind: 'wolf-agent', actualWolf: true, reportedWolf: true,
    accuracyRoll: 4, accurate: true, createdAt: 'server-time',
  };
  const receiptPath = 'sessions/s1/commandReceipts/detector-1';
  const auditPath = 'sessions/s1/wolfAgentDetectorAudits/detector-1';
  const fixture = structuredClone([...mock.documents]);

  // A fresh test on this branch stores the same receipt and audit.
  random.randomInt.mockReturnValue(4);
  await expect(runWolfAgentDetectorTest.run(request())).resolves.toEqual(storedReply);
  expect(mock.documents.get(receiptPath)).toEqual(storedReceipt);
  expect(mock.documents.get(auditPath)).toEqual(storedAudit);

  // The state 0.5.87's test left, with its receipt and audit.
  mock.documents.clear();
  for (const [path, fields] of fixture) mock.documents.set(path, fields);
  put('sessions/s1/wolfAgentDetectorStates/u1', { cycle: 1, revision: 1, testsUsed: 1 });
  put('sessions/s1/wolfAgentDetectorReports/u1', { ...storedReply, visibleToUids: ['u1'], updatedAt: 'server-time' });
  put(receiptPath, structuredClone(storedReceipt));
  put(auditPath, structuredClone(storedAudit));
  const stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear(); random.randomInt.mockClear();

  // 0.5.87 answered its own retry with the stored reply unchanged, drew no die and wrote nothing.
  await expect(runWolfAgentDetectorTest.run(request())).resolves.toEqual(storedReply);
  expect(random.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

// #522 shares the holder wording and Shepherd group check with the other
// Scientist actions. The detector keeps its own admission (the open question in
// actionAdmission.ts), so each refusal keeps its code and wording.
it.each([
  ['a pending replacement', () => Object.assign(mock.documents.get('sessions/s1/players/u1')!, { replacementStatus: 'pending' }),
    'permission-denied', 'Only the current Shepherd Scientist can use the detector.'],
  ['another selected console', () => Object.assign(mock.documents.get('sessions/s1/players/u1')!, { activeConsoleRoleId: 'admiral' }),
    'permission-denied', 'Only the current Shepherd Scientist can use the detector.'],
  ['another Endeavour holder', () => Object.assign(mock.documents.get('sessions/s1')!, {
    shuttleControl: { endeavour: { ownerRoleId: 'shepherd-scientist', holderUid: 'u2' } },
  }), 'permission-denied', 'The Scientist must hold the Endeavour.'],
  ['a missing fleet group pointer', () => Object.assign(mock.documents.get('sessions/s1/players/u1')!, { fleetGroupId: 7 }),
    'failed-precondition', 'The current Shepherd fleet state is unavailable.'],
  ['a group without the Scientist', () => put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['shepherd'], memberUids: ['u2'],
  }), 'permission-denied', 'The Scientist is outside the current Shepherd group.'],
] as const)('refuses %s with the detector wording before rolling', async (_label, mutate, code, message) => {
  mutate();
  await expect(runWolfAgentDetectorTest.run(request())).rejects.toMatchObject({ code, message });
  expect(random.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('admits a Scientist whose fleet group id is outside the fleet-N form, as before', async () => {
  Object.assign(mock.documents.get('sessions/s1/players/u1')!, { fleetGroupId: 'shepherd-group' });
  put('sessions/s1/fleetGroups/shepherd-group', { id: 'shepherd-group', vesselIds: ['shepherd'], memberUids: ['u1', 'u2'] });
  await expect(runWolfAgentDetectorTest.run(request())).resolves.toMatchObject({ status: 'committed' });
});

// #679 round 13: the Detector test is a Team Phase crew action that does not resolve a pursuit
// emergency, so it pauses with the fleet after its actor check and exact replay, as the other
// Endeavour writers do. Its exact replay returns the stored reply unchanged.
describe('the Wolf Agent Detector test pauses with the fleet for a pursuit emergency (#679)', () => {
  function openWindow(status: 'awaiting-gm-decision' | 'offered'): void {
    mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status, cycle: 1, openedAt: '2026-09-30T16:59:00.000Z',
    };
  }

  it.each([
    ['while the facilitator decides', 'awaiting-gm-decision', PURSUIT_EMERGENCY_AWAITING_LINE],
    ['once an emergency jump is offered', 'offered', PURSUIT_EMERGENCY_OFFERED_LINE],
  ] as const)('refuses a new test %s with the pause line, rolling and writing nothing', async (_label, status, line) => {
    openWindow(status);
    await expect(runWolfAgentDetectorTest.run(request()))
      .rejects.toMatchObject({ code: 'failed-precondition', message: line });
    expect(random.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('still refuses a player who is not the Scientist while the fleet is paused, writing nothing', async () => {
    openWindow('awaiting-gm-decision');
    await expect(runWolfAgentDetectorTest.run(request({ ...payload, targetUid: 'u1' }, 'u2')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('replays a test committed before the pause opened exactly, rolling and writing nothing more', async () => {
    const first = await runWolfAgentDetectorTest.run(request());
    const writes = mock.set.mock.calls.length;
    openWindow('awaiting-gm-decision');
    await expect(runWolfAgentDetectorTest.run(request())).resolves.toEqual(first);
    expect(random.randomInt).toHaveBeenCalledOnce();
    expect(mock.set.mock.calls.length).toBe(writes);
  });

  it('takes a new test again once the window closes, reading before writing', async () => {
    openWindow('offered');
    await expect(runWolfAgentDetectorTest.run(request())).rejects.toMatchObject({ code: 'failed-precondition' });
    delete mock.documents.get('sessions/s1')!.pursuitEmergencyWindow;
    await expect(runWolfAgentDetectorTest.run(request())).resolves.toMatchObject({ status: 'committed' });
    expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(Math.min(...mock.set.mock.invocationCallOrder));
  });
});
