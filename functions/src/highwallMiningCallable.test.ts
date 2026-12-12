import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';

const cryptoMock = vi.hoisted(() => ({ randomInt: vi.fn(), randomUUID: vi.fn() }));
vi.mock('node:crypto', () => cryptoMock);

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => { const fields = documents.get(path); return {
    exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path),
    get: (field: string) => fields?.[field], data: () => fields,
  }; };
  const get = vi.fn(async (target: { path: string }) => snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'shuttleCargo.highwall') {
        current.shuttleCargo = { ...((current.shuttleCargo as Fields | undefined) ?? {}), highwall: value };
      } else current[key] = value;
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, set, update }));
  return { documents, get, set, update, db: { doc: ref, collection: ref, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: class MockTimestamp { constructor(private readonly value: Date) {} static now() { return new MockTimestamp(new Date()); } toDate() { return this.value; } toMillis() { return this.value.getTime(); } },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); } },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_s: string, h: (event: unknown) => unknown) => ({ run: h }) }));

import { runHighwallMining } from './index';
import { pursuitEmergencyPauseCases } from './testing/pursuitEmergencyPauseCases';

const command = {
  sessionId: 's1', requestId: 'mine-1', resource: 'materials',
  expectedRevision: 0, expectedControlRevision: 2, expectedCycle: 2,
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  cryptoMock.randomInt.mockReset().mockReturnValue(4);
  put('sessions/s1', {
    phase: 'active', currentTurn: 2,
    activeRoleIds: ['icebreaker-miner'], activeVesselIds: ['icebreaker'],
    turnPhase: {
      turn: 2, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      teamPhaseEndsAt: '2099-09-21T12:00:00.000Z', openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
    },
    shuttleDockings: [{ shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' }],
    shuttleControl: { highwall: {
      shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleFuelled: { highwall: false },
    shuttleCargo: { highwall: { ore: 3, materials: 2 } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner', replacementRoleId: null, fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/owner', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner', replacementRoleId: null, fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['icebreaker'], memberUids: ['holder', 'owner'],
  });
});

it('commits one material roll and exact retry without another random draw or write', async () => {
  await expect(runHighwallMining.run(request(command))).resolves.toMatchObject({
    status: 'committed', cycle: 2, revision: 1,
    operation: { resource: 'materials', rolls: [4], amount: 4 },
    cargo: { ore: 3, materials: 6 },
  });
  expect(cryptoMock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    highwallMining: { cycle: 2, revision: 1, operations: [{ requestId: 'mine-1', amount: 4 }] },
    shuttleCargo: { highwall: { ore: 3, materials: 6 } },
  });
  expect(mock.documents.get('sessions/s1/actionAudits/mine-1')).toMatchObject({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'icebreaker-miner',
    action: 'highwall-mining', phase: 'active', requestId: 'mine-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-random',
    redactionPolicy: 'action-audit-metadata-only-v1',
    createdAt: 'server-time',
  });
  expect(mock.documents.get('sessions/s1/actionAudits/mine-1')).not.toHaveProperty('rolls');
  expect(mock.documents.get('sessions/s1/actionAudits/mine-1')).not.toHaveProperty('cargo');
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  cryptoMock.randomInt.mockClear();
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(runHighwallMining.run(request(command))).resolves.toMatchObject({
    status: 'replayed', operation: { amount: 4 },
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('denies a new Highwall mining roll when its docked host is in mutiny', async () => {
  mock.documents.get('sessions/s1')!.shipUnrest = { icebreaker: 8 };
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/actionAudits/mine-1')).toBe(false);
});

it('allows a same-group Icebreaker Engineer who received Highwall control to mine', async () => {
  mock.documents.get('sessions/s1')!.activeRoleIds = ['icebreaker-miner', 'icebreaker-engineer'];
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, {
    assignedRoleId: 'icebreaker-engineer', activeConsoleRoleId: 'icebreaker-engineer',
  });

  await expect(runHighwallMining.run(request(command))).resolves.toMatchObject({
    status: 'committed',
    operation: { requestId: command.requestId, resource: 'materials', rolls: [4], amount: 4 },
  });
  expect(cryptoMock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shuttleControl: { highwall: { ownerRoleId: 'icebreaker-miner', holderUid: 'holder' } },
    highwallMining: { cycle: 2, revision: 1 },
  });
});

it('returns the minimal stale envelope to a same-group handed-off Highwall holder', async () => {
  mock.documents.get('sessions/s1')!.activeRoleIds = ['icebreaker-miner', 'icebreaker-engineer'];
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, {
    assignedRoleId: 'icebreaker-engineer', activeConsoleRoleId: 'icebreaker-engineer',
  });
  mock.documents.get('sessions/s1')!.highwallMining = {
    cycle: 2, revision: 1,
    operations: [{ requestId: 'mine-previous', resource: 'materials', rolls: [3], amount: 3 }],
  };
  cryptoMock.randomInt.mockClear();
  mock.set.mockClear(); mock.update.mockClear();

  await expect(runHighwallMining.run(request(command))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId: 'mine-1', resource: 'materials',
    expectedRevision: 0, currentRevision: 1,
    expectedControlRevision: 2, currentControlRevision: 2,
    expectedCycle: 2, currentCycle: 2, hostShipId: 'icebreaker',
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('denies a handed-off Highwall holder whose fleet group does not contain the dock', async () => {
  mock.documents.get('sessions/s1')!.activeRoleIds = ['icebreaker-miner', 'icebreaker-engineer'];
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, {
    assignedRoleId: 'icebreaker-engineer', activeConsoleRoleId: 'icebreaker-engineer',
    fleetGroupId: 'fleet-2',
  });
  put('sessions/s1/fleetGroups/fleet-2', {
    id: 'fleet-2', vesselIds: ['quellon'], memberUids: ['holder'],
  });
  cryptoMock.randomInt.mockClear();

  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('denies a handed-off Highwall holder after current control moves to another player', async () => {
  mock.documents.get('sessions/s1')!.activeRoleIds = ['icebreaker-miner', 'icebreaker-engineer'];
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, {
    assignedRoleId: 'icebreaker-engineer', activeConsoleRoleId: 'icebreaker-engineer',
  });
  (mock.documents.get('sessions/s1')!.shuttleControl as Record<string, Fields>).highwall!.holderUid = 'owner';
  cryptoMock.randomInt.mockClear();

  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({
    code: 'permission-denied', message: expect.stringMatching(/current Highwall holder/i),
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a structurally valid replay result that does not match its exact request', async () => {
  await runHighwallMining.run(request(command));
  const receipt = mock.documents.get('sessions/s1/commandReceipts/mine-1')!;
  const result = receipt.result as Fields;
  receipt.result = {
    ...result,
    operation: { requestId: 'mine-1', resource: 'ore', rolls: [1, 1, 1], amount: 3 },
  };
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it.each([
  ['mining revision', { highwallMining: {
    cycle: 2, revision: 1, operations: [{ requestId: 'mine-previous', resource: 'materials', rolls: [3], amount: 3 }],
  } }, { ...command, requestId: 'stale-mining' }, 1, 2, 2],
  ['control revision', {
    shuttleControl: { highwall: {
      shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'owner',
      holderUid: 'holder', revision: 3,
    } },
  }, { ...command, requestId: 'stale-control' }, 0, 3, 2],
  ['cycle', {
    currentTurn: 3,
    turnPhase: {
      turn: 3, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      teamPhaseEndsAt: '2099-09-21T12:00:00.000Z', openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
    },
    highwallMining: {
      cycle: 2, revision: 1, operations: [{ requestId: 'mine-previous', resource: 'materials', rolls: [3], amount: 3 }],
    },
  }, { ...command, requestId: 'stale-cycle', expectedRevision: 1 }, 1, 2, 3],
] as const)(
  'returns a minimal %s stale envelope before drawing or writing',
  async (_label, sessionPatch, data, currentRevision, currentControlRevision, currentCycle) => {
    Object.assign(mock.documents.get('sessions/s1')!, sessionPatch);
    cryptoMock.randomInt.mockClear();

    await expect(runHighwallMining.run(request(data))).resolves.toEqual({
      status: 'stale', sessionId: 's1', requestId: data.requestId, resource: 'materials',
      expectedRevision: data.expectedRevision, currentRevision,
      expectedControlRevision: data.expectedControlRevision, currentControlRevision,
      expectedCycle: data.expectedCycle, currentCycle, hostShipId: 'icebreaker',
    });

    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has(`sessions/s1/commandReceipts/${data.requestId}`)).toBe(false);
    expect(mock.documents.has(`sessions/s1/events/highwall-mining-${data.requestId}`)).toBe(false);
    expect(mock.documents.has(`sessions/s1/actionAudits/${data.requestId}`)).toBe(false);
  },
);

it('replays an exact authorized receipt across current control and cycle rollover', async () => {
  const committed = await runHighwallMining.run(request(command));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.currentTurn = 3;
  mock.documents.get('sessions/s1')!.turnPhase = {
    turn: 3, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    teamPhaseEndsAt: '2099-09-21T12:00:00.000Z', openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
  };
  mock.documents.get('sessions/s1')!.shuttleControl = { highwall: {
    shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'owner',
    holderUid: 'holder', revision: 3,
  } };
  cryptoMock.randomInt.mockClear();

  const replay = await runHighwallMining.run(request(command));
  expect(replay).toEqual({ ...(committed as Fields), status: 'replayed' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('does not return a no-roll stale envelope if CAS changes after preflight', async () => {
  cryptoMock.randomInt.mockImplementationOnce(() => {
    mock.documents.get('sessions/s1')!.highwallMining = {
      cycle: 2, revision: 1,
      operations: [{ requestId: 'concurrent-mining', resource: 'materials', rolls: [3], amount: 3 }],
    };
    return 4;
  });

  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });

  expect(cryptoMock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/mine-1')).toBe(false);
  expect(mock.documents.has('sessions/s1/events/highwall-mining-mine-1')).toBe(false);
  expect(mock.documents.has('sessions/s1/actionAudits/mine-1')).toBe(false);
});

it.each([
  ['holder', (session: Fields) => {
    (session.shuttleControl as Fields).highwall = {
      shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'owner',
      holderUid: 'owner', revision: 3,
    };
  }, 'permission-denied'],
  ['actor role', () => {
    mock.documents.get('sessions/s1/players/holder')!.role = 'gm';
  }, 'permission-denied'],
  ['control role', (session: Fields) => {
    (session.shuttleControl as Fields).highwall = {
      shuttleId: 'highwall', ownerRoleId: 'different-role', ownerUid: 'owner',
      holderUid: 'holder', revision: 3,
    };
  }, 'permission-denied'],
  ['fleet group', () => {
    mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['owner'];
  }, 'failed-precondition'],
  ['dock', (session: Fields) => {
    session.shuttleDockings = [{ shuttleId: 'highwall', shipId: 'quellon', dockedAt: 'SESSION START' }];
  }, 'failed-precondition'],
] as const)('checks current %s authority before returning stale', async (_label, corruptAuthority, code) => {
  mock.documents.get('sessions/s1')!.highwallMining = {
    cycle: 2, revision: 1,
    operations: [{ requestId: 'mine-previous', resource: 'materials', rolls: [3], amount: 3 }],
  };
  corruptAuthority(mock.documents.get('sessions/s1')!);
  cryptoMock.randomInt.mockClear();

  await expect(runHighwallMining.run(request({ ...command, requestId: `unauthorized-${_label.replaceAll(' ', '-')}` })))
    .rejects.toMatchObject({ code });

  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('rolls three server dice for ore and adds their sum only to Highwall cargo', async () => {
  cryptoMock.randomInt.mockReset()
    .mockReturnValueOnce(2).mockReturnValueOnce(5).mockReturnValueOnce(3);
  await expect(runHighwallMining.run(request({ ...command, resource: 'ore' }))).resolves.toMatchObject({
    operation: { resource: 'ore', rolls: [2, 5, 3], amount: 10 },
    cargo: { ore: 13, materials: 2 },
  });
  expect(cryptoMock.randomInt).toHaveBeenCalledTimes(3);
});

it('allows two standard operations and requires fuel for the third', async () => {
  await runHighwallMining.run(request(command));
  await runHighwallMining.run(request({ ...command, requestId: 'mine-2', expectedRevision: 1 }));
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request({
    ...command, requestId: 'mine-3-blocked', expectedRevision: 2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  mock.documents.get('sessions/s1')!.shuttleFuelled = { highwall: true };
  await expect(runHighwallMining.run(request({
    ...command, requestId: 'mine-3', expectedRevision: 2,
  }))).resolves.toMatchObject({ revision: 3 });
});

it.each([
  ['foreign holder', 'owner', {}, command],
  ['wrong phase', 'holder', { turnPhase: { turn: 2, airspace: { state: 'restricted' } } }, { ...command, requestId: 'wrong-phase' }],
  ['malformed cargo', 'holder', { shuttleCargo: { highwall: { food: 9 } } }, { ...command, requestId: 'bad-cargo' }],
  ['malformed state', 'holder', { highwallMining: { cycle: 2, revision: 'one', operations: [] } }, { ...command, requestId: 'bad-state' }],
] as const)('rejects %s before rolling or writing', async (_label, uid, sessionPatch, data) => {
  Object.assign(mock.documents.get('sessions/s1')!, sessionPatch);
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(data, uid))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a docked host outside the holder fleet group before rolling or writing', async () => {
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['quellon'];
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['lobby lifecycle', { phase: 'lobby' }],
  ['missing current cycle', { currentTurn: undefined }],
  ['mismatched phase cycle', { turnPhase: {
    turn: 3, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    teamPhaseEndsAt: '2099-09-21T12:00:00.000Z', openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
  } }],
  ['paused clock', { turnPhase: {
    turn: 2, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    teamPhaseEndsAt: '2099-09-21T12:00:00.000Z', openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
    timerPause: { window: 'open', remainingMs: 1000, pausedAt: '2099-09-21T12:01:00.000Z' },
  } }],
  ['expired clock', { turnPhase: {
    turn: 2, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    teamPhaseEndsAt: '2020-09-21T12:00:00.000Z', openAirspaceEndsAt: '2020-09-21T12:15:00.000Z',
  } }],
] as const)('rejects %s before rolling or writing', async (_label, patch) => {
  Object.assign(mock.documents.get('sessions/s1')!, patch);
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['own event', 'sessions/s1/events/highwall-mining-mine-1'],
  ['foreign legacy request', 'sessions/s1/events/mine-1'],
  ['orphaned action audit', 'sessions/s1/actionAudits/mine-1'],
] as const)('rejects an unbound %s collision before rolling or writing', async (_label, path) => {
  put(path, { type: 'legacy' });
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('rejects malformed bound receipts before rolling or writing', async () => {
  put('sessions/s1/commandReceipts/mine-1', {
    fingerprint: {
      kind: 'highwall-mining', sessionId: 's1', actorUid: 'holder', requestId: 'mine-1',
      resource: 'materials', expectedRevision: 0, expectedControlRevision: 2, cycle: 2,
      forged: true,
    },
    result: { status: 'committed' },
  });
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  { cycle: 3, revision: 0, operations: [] },
  { cycle: 2, revision: 2, operations: [
    { requestId: 'duplicate', resource: 'materials', rolls: [2], amount: 2 },
    { requestId: 'duplicate', resource: 'materials', rolls: [3], amount: 3 },
  ] },
])('rejects noncanonical mining state before rolling or writing', async (highwallMining) => {
  mock.documents.get('sessions/s1')!.highwallMining = highwallMining;
  cryptoMock.randomInt.mockClear();
  await expect(runHighwallMining.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('keeps the resource choice and the committed server roll in one facilitator-only receipt', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/mine-1';
  const committed = await runHighwallMining.run(request(command));
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'highwall-mining', requestId: 'mine-1',
    revision: 1, resolutionSource: 'server-random', audience: 'facilitator',
    choice: { resource: 'materials', hostShipId: 'icebreaker', cycle: 2 },
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(committed).toMatchObject({ operation: { rolls: [4], amount: 4 }, cargo: { ore: 3, materials: 6 } });
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear();
  await expect(runHighwallMining.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('refuses a non-holder\'s first request with the Highwall holder refusal it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; authorize/the step still refuses a non-holder.
  // The Miner console owner, connected, fresh and in the dock's fleet group, while another player holds Highwall.
  mock.documents.get('sessions/s1/players/owner')!.lastSeenAt = Timestamp.now();
  cryptoMock.randomInt.mockClear();

  await expect(runHighwallMining.run(request({ ...command, requestId: 'non-holder-first' }, 'owner')))
    .rejects.toMatchObject({ code: 'permission-denied', message: 'Only the current Highwall holder may mine.' });
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/non-holder-first')).toBe(false);
});

it('backfills a Highwall mining receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/mine-1';
  await runHighwallMining.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'mine-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(runHighwallMining.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(runHighwallMining.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

// #679 round 13: Highwall mining is a Coordination crew action that does not resolve a pursuit
// emergency, so it pauses with the fleet after its actor check and exact replay.
pursuitEmergencyPauseCases({
  name: 'Highwall mining', mock,
  run: (data, uid) => runHighwallMining.run(request(data, uid)),
  command, wrongActor: { uid: 'owner', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
// By the table, an unfuelled Highwall conducts two mining operations; fuel adds a third.
describe('before any maintenance stored a shuttle fuel record (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it('commits two unfuelled Highwall operations in cycle 1 and still refuses a third without fuel', async () => {
    await expect(runHighwallMining.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', cycle: 1, revision: 1,
    });
    await expect(runHighwallMining.run(request({ ...cycleOneCommand, requestId: 'cycle-one-2', expectedRevision: 1 })))
      .resolves.toMatchObject({ status: 'committed', cycle: 1, revision: 2 });
    cryptoMock.randomInt.mockClear();
    await expect(runHighwallMining.run(request({ ...cycleOneCommand, requestId: 'cycle-one-3', expectedRevision: 2 })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/fuel it to conduct a third/) });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean Highwall entry', { highwall: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(runHighwallMining.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): the Highwall's third-operation fuel refusal carries the shuttle-not-fuelled reason, so
// the client shows its fuel line. The seeded cycle-1 record stores the Highwall as unfuelled. A wrong
// actor is refused first, without the reason; no dice are rolled and nothing is written.
describe('the Highwall fuel refusal names fuel (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { highwall: false };
  });

  it('refuses an unfuelled third operation with the shuttle-not-fuelled reason and writes nothing', async () => {
    await runHighwallMining.run(request(cycleOneCommand));
    await runHighwallMining.run(request({ ...cycleOneCommand, requestId: 'cycle-one-2', expectedRevision: 1 }));
    cryptoMock.randomInt.mockClear(); mock.set.mockClear(); mock.update.mockClear();
    await expect(runHighwallMining.run(request({ ...cycleOneCommand, requestId: 'cycle-one-3', expectedRevision: 2 })))
      .rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
      });
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await runHighwallMining.run(request(cycleOneCommand, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
