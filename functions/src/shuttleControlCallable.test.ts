import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: ref(path),
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const get = vi.fn(async (target: { path: string }) => {
    if (target.path === 'sessions/s1/players' || target.path === 'sessions/s1/fleetGroups') {
      const collection = target.path;
      return {
        docs: [...documents.keys()]
          .filter((path) => path.startsWith(`${collection}/`) && !path.slice(collection.length + 1).includes('/'))
          .map(snapshot),
      };
    }
    return snapshot(target.path);
  });
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (key.startsWith('shuttleControl.')) {
        const shuttleId = key.slice('shuttleControl.'.length);
        current.shuttleControl = {
          ...((current.shuttleControl as Fields | undefined) ?? {}),
          [shuttleId]: value,
        };
      } else current[key] = value;
    }
    documents.set(target.path, current);
  });
  const remove = vi.fn((target: { path: string }) => documents.delete(target.path));
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, update, delete: remove }));
  return {
    documents, get, set, update, remove, runTransaction,
    db: { doc: ref, collection: ref, runTransaction },
  };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: Date) {}
    static now() { return new MockTimestamp(new Date()); }
    toDate() { return this.value; }
    toMillis() { return this.value.getTime(); }
  },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { transferShuttleControlCommand } from './index';

function request(data: Fields, uid = 'wing') {
  return { data, auth: { uid } } as CallableRequest<Fields>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

const command = {
  sessionId: 's1',
  requestId: 'handoff-1',
  shuttleId: 'starlight',
  action: 'handoff',
  targetUid: 'crew',
  expectedRevision: 0,
};

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  mock.remove.mockClear();
  mock.runTransaction.mockClear();
  put('sessions/s1', {
    phase: 'active',
    currentTurn: 2,
    turnPhase: {
      turn: 2, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'],
    shuttleDockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    ],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight',
        ownerRoleId: 'wing-commander',
        ownerUid: 'wing',
        holderUid: 'wing',
        revision: 0,
      },
    },
  });
  put('sessions/s1/players/wing', {
    role: 'player', connected: true, assignedRoleId: 'wing-commander', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/crew', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-miner', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/other', {
    role: 'player', connected: true, assignedRoleId: null, fleetGroupId: 'fleet-2',
  });
  put('sessions/s1/players/gm', {
    role: 'gm', connected: true, assignedRoleId: null,
  });
  put('sessions/s1/gmInstances/bridge', {
    uid: 'gm', connected: true, claimedAt: { toDate: () => new Date() },
  });
});

it('commits one owner handoff, writes an audit, and replays without another mutation', async () => {
  put('sessions/s1/shuttleDepartures/starlight', {
    status: 'requested', shuttleId: 'starlight', requestId: 'departure-1',
  });
  const first = await transferShuttleControlCommand.run(request(command));
  expect(first).toEqual({
    status: 'committed',
    sessionId: 's1',
    requestId: 'handoff-1',
    action: 'handoff',
    shuttleId: 'starlight',
    previousHolderUid: 'wing',
    holderUid: 'crew',
    ownerUid: 'wing',
    revision: 1,
  });
  expect((mock.documents.get('sessions/s1')?.shuttleControl as Fields).starlight)
    .toMatchObject({
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing',
      holderUid: 'crew', revision: 1,
    });
  expect(mock.documents.get('sessions/s1')?.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'starlight', shipId: 'icebreaker' }),
  ]));
  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1' }),
    expect.objectContaining({
      'shuttleControl.starlight': expect.objectContaining({
        ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'crew', revision: 1,
      }),
      shuttleDockings: expect.arrayContaining([
        expect.objectContaining({ shuttleId: 'starlight', shipId: 'icebreaker' }),
      ]),
    }),
  );
  expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(false);
  expect(mock.documents.get('sessions/s1/shuttleControlAudit/handoff-1')).toMatchObject({
    actorUid: 'wing', actorRole: 'printed-owner',
    previousHolderUid: 'wing', holderUid: 'crew', previousRevision: 0, revision: 1,
    previousHostShipId: 'aegis', hostShipId: 'icebreaker',
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  const receipt = mock.documents.get('sessions/s1/shuttleControlRequests/handoff-1')!;
  const stored = receipt.fingerprint as Fields;
  const payload = stored.payload as Fields;
  receipt.fingerprint = {
    payload: {
      targetUid: payload.targetUid,
      command: payload.command,
      shuttleId: payload.shuttleId,
    },
    expectedRevision: stored.expectedRevision,
    instanceId: stored.instanceId,
    actorUid: stored.actorUid,
    requestId: stored.requestId,
    sessionId: stored.sessionId,
    action: stored.action,
  };
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  mock.documents.get('sessions/s1/players/crew')!.connected = false;
  await expect(transferShuttleControlCommand.run(request(command))).resolves.toMatchObject({
    status: 'replayed', holderUid: 'crew', revision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('accepts one inbound quarantine docking and leaves fleet communication authority unchanged', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.quarantineDocking = {
    type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
    crisisRevision: 2, revision: 1, affectedShipIds: ['icebreaker'],
    acceptedByShip: {}, communications: 'allowed',
  };
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: ['wing', 'crew'],
    communicationScope: 'ordinary-local',
  });

  await expect(transferShuttleControlCommand.run(request(command))).resolves.toMatchObject({
    status: 'committed', holderUid: 'crew',
  });
  expect((mock.documents.get('sessions/s1')!.quarantineDocking as Fields)).toMatchObject({
    revision: 2, communications: 'allowed', acceptedByShip: {
      icebreaker: { shuttleId: 'starlight', cycle: 2, requestId: 'handoff-1' },
    },
  });
  expect(mock.documents.get('sessions/s1/fleetGroups/fleet-1')).toMatchObject({
    communicationScope: 'ordinary-local',
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(transferShuttleControlCommand.run(request(command))).resolves.toMatchObject({
    status: 'replayed', holderUid: 'crew',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  expect((mock.documents.get('sessions/s1')!.quarantineDocking as Fields)).toMatchObject({
    revision: 2, communications: 'allowed',
  });
});

it('rejects a second inbound quarantine docking in the same cycle without writes', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.quarantineDocking = {
    type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
    crisisRevision: 2, revision: 2, affectedShipIds: ['icebreaker'], communications: 'allowed',
    acceptedByShip: {
      icebreaker: {
        shipId: 'icebreaker', shuttleId: 'highwall', cycle: 2,
        requestId: 'prior-dock', acceptedAt: '2026-09-21T12:00:00.000Z',
      },
    },
  };
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'second-quarantine-dock',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/already accepted one shuttle this cycle/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect((session.shuttleControl as Fields).starlight).toMatchObject({ holderUid: 'wing', revision: 0 });
});

it('transfers a parked shuttle while another enabled shuttle is in transit', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = (session.shuttleDockings as Fields[])
    .filter((docking) => docking.shuttleId !== 'highwall');
  await expect(transferShuttleControlCommand.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'starlight', holderUid: 'crew',
  });
  expect(mock.documents.get('sessions/s1')!.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'starlight', shipId: 'icebreaker' }),
  ]));
});

it('does not transfer the in-transit shuttle itself without a unique docking', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = (session.shuttleDockings as Fields[])
    .filter((docking) => docking.shuttleId !== 'starlight');
  await expect(transferShuttleControlCommand.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not synthesize a Union shuttle omitted by the authoritative starting manifest', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['joint-engineering-quellon-refinery'];
  session.activeVesselIds = ['aegis', 'quellon', 'refinery-124'];
  session.shuttleControl = {};
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
  ];
  const owner = mock.documents.get('sessions/s1/players/wing')!;
  owner.assignedRoleId = 'joint-engineering-quellon-refinery';
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'absent-union', shuttleId: 'wobbly',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Shuttle control is unavailable.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  ['unknown host', { shuttleId: 'starlight', shipId: 'unknown', dockedAt: 'SESSION START' }],
  ['missing docking time', { shuttleId: 'starlight', shipId: 'aegis' }],
  ['in-transit state', {
    shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START', status: 'in-transit',
  }],
] as const)('does not synthesize control from a malformed %s row', async (_label, docking) => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['wing-commander'];
  session.activeVesselIds = ['aegis'];
  session.shuttleControl = {};
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    docking,
  ];
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: `malformed-${_label.replaceAll(' ', '-')}`,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The authoritative shuttle manifest is unavailable.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not accept a corrupt active-vessel tuple as docking authority', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['wing-commander'];
  session.activeVesselIds = ['bogus'];
  session.shuttleControl = {};
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'bogus', dockedAt: 'SESSION START' },
    { shuttleId: 'starlight', shipId: 'bogus', dockedAt: 'SESSION START' },
  ];
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'corrupt-active-vessels',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The authoritative shuttle manifest is unavailable.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('lets the printed owner reclaim and denies the recipient from forwarding', async () => {
  await transferShuttleControlCommand.run(request(command));
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'recipient-forward', targetUid: 'other', expectedRevision: 1,
  }, 'crew'))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(transferShuttleControlCommand.run(request({
    sessionId: 's1', requestId: 'reclaim-1', shuttleId: 'starlight',
    action: 'reclaim', expectedRevision: 1,
  }))).resolves.toMatchObject({
    status: 'committed', holderUid: 'wing', revision: 2,
  });
  expect(mock.documents.get('sessions/s1')?.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'starlight', shipId: 'aegis' }),
  ]));
});

it('rejects a handoff when the recipient has no unique active ship location', async () => {
  mock.documents.get('sessions/s1/players/crew')!.assignedRoleId = null;
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'locationless',
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/role location/i) });
  expect((mock.documents.get('sessions/s1')?.shuttleControl as Fields).starlight)
    .toMatchObject({ holderUid: 'wing', revision: 0 });
});

it('rejects stale, cross-group, disconnected, and conflicting request-id commands without mutation', async () => {
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'stale', expectedRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'cross-group', targetUid: 'other',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  mock.documents.get('sessions/s1/players/crew')!.connected = false;
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'disconnected',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1/players/crew')!.connected = true;
  await transferShuttleControlCommand.run(request(command));
  await expect(transferShuttleControlCommand.run(request({
    ...command, targetUid: 'other',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('fails closed when an ordinary owner has no server-owned fleet group', async () => {
  delete mock.documents.get('sessions/s1/players/wing')!.fleetGroupId;
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'missing-group',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
});

it('lets only a live facilitator instance adjudicate a handoff', async () => {
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'gm-no-instance',
  }, 'gm'))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'gm-handoff', instanceId: 'bridge',
  }, 'gm'))).resolves.toMatchObject({
    status: 'committed', holderUid: 'crew', revision: 1,
  });
  expect(mock.documents.get('sessions/s1/shuttleControlAudit/gm-handoff')).toMatchObject({
    actorUid: 'gm', actorRole: 'facilitator',
  });
});

it('denies a facilitator handoff across the printed owner fleet group', async () => {
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'gm-cross-group', instanceId: 'bridge', targetUid: 'other',
  }, 'gm'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('lets a live facilitator hand off for a disconnected owner and reclaim after that owner reconnects', async () => {
  mock.documents.get('sessions/s1/players/wing')!.connected = false;
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'gm-owner-away', instanceId: 'bridge',
  }, 'gm'))).resolves.toMatchObject({
    status: 'committed', ownerUid: 'wing', holderUid: 'crew', revision: 1,
  });
  mock.documents.get('sessions/s1/players/wing')!.connected = true;
  await expect(transferShuttleControlCommand.run(request({
    sessionId: 's1', requestId: 'gm-owner-returned', instanceId: 'bridge',
    shuttleId: 'starlight', action: 'reclaim', expectedRevision: 1,
  }, 'gm'))).resolves.toMatchObject({
    status: 'committed', ownerUid: 'wing', holderUid: 'wing', revision: 2,
  });
});

it('replays a shuttle control handoff from its own receipt document as the previous release (0.5.87) stored it', async () => {
  // Release 0.5.87 stored these for this exact handoff: its own receipt document with the reply
  // under `reply`, and the shuttle control audit.
  const storedReply = {
    status: 'committed', sessionId: 's1', requestId: 'handoff-1', action: 'handoff', shuttleId: 'starlight',
    previousHolderUid: 'wing', holderUid: 'crew', ownerUid: 'wing', revision: 1,
  };
  const receiptPath = 'sessions/s1/shuttleControlRequests/handoff-1';
  const auditPath = 'sessions/s1/shuttleControlAudit/handoff-1';
  const storedReceipt = {
    fingerprint: {
      action: 'transfer-shuttle-control', sessionId: 's1', requestId: 'handoff-1', actorUid: 'wing',
      instanceId: null, expectedRevision: 0,
      payload: { shuttleId: 'starlight', command: 'handoff', targetUid: 'crew' },
    },
    reply: storedReply,
    createdAt: 'server-time',
  };
  const storedAudit = {
    type: 'shuttle-control-audit', sessionId: 's1', requestId: 'handoff-1', shuttleId: 'starlight',
    action: 'handoff', actorUid: 'wing', actorRole: 'printed-owner', ownerUid: 'wing',
    previousHolderUid: 'wing', holderUid: 'crew', previousHostShipId: 'aegis', hostShipId: 'icebreaker',
    previousRevision: 0, revision: 1, createdAt: 'server-time',
  };
  put('sessions/s1/shuttleDepartures/starlight', {
    status: 'requested', shuttleId: 'starlight', requestId: 'departure-1',
  });

  // A fresh handoff on this branch stores the same receipt and audit, and no shared receipt.
  await expect(transferShuttleControlCommand.run(request(command))).resolves.toEqual(storedReply);
  expect(mock.documents.get(receiptPath)).toEqual(storedReceipt);
  expect(mock.documents.get(auditPath)).toEqual(storedAudit);
  expect(mock.documents.has('sessions/s1/commandReceipts/handoff-1')).toBe(false);

  // The state 0.5.87's handoff left, with its receipt and audit.
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: '2026-11-26T16:27:46.086Z' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
  ];
  session.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'crew', revision: 1 },
  };
  put(receiptPath, structuredClone(storedReceipt));
  put(auditPath, structuredClone(storedAudit));
  expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(false);
  const stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear(); mock.update.mockClear(); mock.remove.mockClear();

  // 0.5.87 answered its own retry with the stored reply marked replayed, and wrote nothing.
  await expect(transferShuttleControlCommand.run(request(command)))
    .resolves.toEqual({ ...storedReply, status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

it.each(['ring', 'nebula'] as const)(
  'keeps a quarantine delivered before a %s arrival binding the arrived ship\'s docking (#595)', async (via) => {
    const session = mock.documents.get('sessions/s1')!;
    session.shipActionClosures = { icebreaker: { reason: 'reached-new-eden', via, cycle: 2 } };
    session.quarantineDocking = {
      type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
      crisisRevision: 2, revision: 2, affectedShipIds: ['icebreaker'], communications: 'allowed',
      acceptedByShip: {
        icebreaker: {
          shipId: 'icebreaker', shuttleId: 'highwall', cycle: 2,
          requestId: 'prior-dock', acceptedAt: '2026-09-21T12:00:00.000Z',
        },
      },
    };
    await expect(transferShuttleControlCommand.run(request({
      ...command, requestId: 'arrived-quarantine-dock',
    }))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/already accepted one shuttle this cycle/i),
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  },
);

const ARRIVED_REFUSAL = 'This ship has reached New Eden. Its fleet actions are closed while the rest of the fleet plays on.';

it.each(['ring', 'nebula'] as const)(
  'refuses a handoff that would dock the shuttle at a ship that reached New Eden via the %s (#598)', async (via) => {
    mock.documents.get('sessions/s1')!.shipActionClosures = { icebreaker: { reason: 'reached-new-eden', via, cycle: 2 } };
    await expect(transferShuttleControlCommand.run(request({ ...command, requestId: `arrived-handoff-${via}` })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: ARRIVED_REFUSAL });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.documents.get('sessions/s1')!.shuttleDockings).toContainEqual(
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' });
  },
);

it('refuses a reclaim that would dock the shuttle back at an owner ship that reached New Eden (#598)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shipActionClosures = { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 2 } };
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: '2026-11-30T10:00:00.000Z' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
  ];
  session.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'crew', revision: 1 },
  };
  await expect(transferShuttleControlCommand.run(request({
    sessionId: 's1', requestId: 'arrived-reclaim', shuttleId: 'starlight', action: 'reclaim', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: ARRIVED_REFUSAL });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('still hands a shuttle off a ship that reached New Eden to a holder on a ship in play (#598)', async () => {
  mock.documents.get('sessions/s1')!.shipActionClosures = { aegis: { reason: 'reached-new-eden', via: 'nebula', cycle: 2 } };
  await expect(transferShuttleControlCommand.run(request({ ...command, requestId: 'leave-arrived' })))
    .resolves.toMatchObject({ status: 'committed', holderUid: 'crew' });
  expect(mock.documents.get('sessions/s1')!.shuttleDockings).toContainEqual(
    expect.objectContaining({ shuttleId: 'starlight', shipId: 'icebreaker' }));
});

// b2fix3 finding 3: a transfer's audit is stored under its request id, in the
// same GM-only collection as a destruction's unheld-craft record. That record's
// id is one no request can name, so a transfer can never overwrite it.
it('refuses a transfer whose request id is a destruction\'s unheld-craft record id, without writes', async () => {
  await expect(transferShuttleControlCommand.run(request({ ...command, requestId: 'unheld.damage-destroyed-dione' })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet restricts the one session
// airspace; the transfer-phase gate reads the spared part's open airspace.
function declareSplitAttack(targetGroupVesselIds: unknown): void {
  const now = Date.now();
  mock.documents.get('sessions/s1')!.turnPhase = {
    turn: 2, teamPhaseEndsAt: new Date(now - 60_000).toISOString(),
    openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', attackId: 'attack-1', turn: 2, airspaceLocked: true,
    targetGroupId: 'fleet-9', targetGroupVesselIds,
  });
}

it('hands a shuttle off in the part of a split fleet a Wolf attack spares, and not in the attacked part (#651)', async () => {
  declareSplitAttack(['dione']);
  await expect(transferShuttleControlCommand.run(request({ ...command, requestId: 'spared-part' })))
    .resolves.toMatchObject({ status: 'committed', holderUid: 'crew' });

  mock.update.mockClear(); mock.set.mockClear();
  declareSplitAttack(['aegis']);
  await expect(transferShuttleControlCommand.run(request({
    sessionId: 's1', requestId: 'held-part', shuttleId: 'starlight', action: 'reclaim', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Coordination Phase/) });
  expect(mock.update).not.toHaveBeenCalled();
});

// #647: while the fleet is split, a craft and its new holder stay in one part.
// AEGIS is in fleet-1 and Icebreaker in fleet-2.
function splitFleet(fleet1: readonly string[], fleet2: readonly string[], berths: Fields = {}): void {
  mock.documents.get('sessions/s1')!.fleetPartitionRevision = 1;
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [...fleet1],
    ...(Object.keys(berths).length ? { memberShipIds: berths } : {}) });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [...fleet2] });
  for (const uid of fleet1) mock.documents.get(`sessions/s1/players/${uid}`)!.fleetGroupId = 'fleet-1';
  for (const uid of fleet2) mock.documents.get(`sessions/s1/players/${uid}`)!.fleetGroupId = 'fleet-2';
}

it('refuses an owner reclaim of a craft docked with its holder in another part of a split fleet (#647)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: '2026-11-30T10:00:00.000Z' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
  ];
  session.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'crew', revision: 1 },
  };
  splitFleet(['wing'], ['crew', 'other']);
  await expect(transferShuttleControlCommand.run(request({
    sessionId: 's1', requestId: 'split-reclaim', shuttleId: 'starlight', action: 'reclaim', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('refuses a handoff that would dock the craft at a taxied holder\'s role ship in another part (#647)', async () => {
  // The Icebreaker miner rode a scout taxi to AEGIS; their role ship stays in fleet-2.
  splitFleet(['wing', 'crew'], ['other'], { crew: 'aegis' });
  await expect(transferShuttleControlCommand.run(request({ ...command, requestId: 'split-handoff' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #624 (absorbing #633): a Wolf custody hold's remedy changes custody only and
// the craft stays docked, so its recipient need only be a connected player in
// the craft owner's fleet group. Union craft dock only at named ships; a host
// check left a Union craft's hold unfixable with nobody aboard one of them.
it('lets the facilitator hand a held Union craft to a group player aboard a ship it could not dock at', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['joint-engineering-quellon-refinery', 'icebreaker-miner'];
  session.activeVesselIds = ['aegis', 'quellon', 'refinery-124', 'icebreaker'];
  session.turnPhase = { turn: 2, phase: 'team', airspace: { state: 'lifted', tickerActive: true, pressAccess: true } };
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'wobbly', shipId: 'quellon', dockedAt: 'SESSION START' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
  ];
  // The custody names a holder who is not in the session, so the held draw cannot destroy Quellon.
  session.shuttleControl = {
    wobbly: { shuttleId: 'wobbly', ownerRoleId: 'joint-engineering-quellon-refinery', ownerUid: 'wing',
      holderUid: 'ghost', revision: 4 },
  };
  mock.documents.get('sessions/s1/players/wing')!.assignedRoleId = 'joint-engineering-quellon-refinery';
  put('sessions/s1/wolfAttackState/current', {
    status: 'declared', revision: 7, attackId: 'attack-1',
    resolutionBlocker: { step: 'boarding', revision: 7, turn: 2, message: 'held', remedy: 'hand off' },
    heldFinalization: { attackId: 'attack-1', receipt: { fleetDamage: [
      { target: 'quellon', state: { destroyed: true } },
    ] } },
  });
  // The Icebreaker miner is in the owner's fleet group; the Wobbly cannot dock at the Icebreaker.
  await expect(transferShuttleControlCommand.run(request({
    ...command, requestId: 'gm-union-remedy', instanceId: 'bridge', shuttleId: 'wobbly',
    targetUid: 'crew', expectedRevision: 4,
  }, 'gm'))).resolves.toMatchObject({ status: 'committed', holderUid: 'crew', revision: 5 });
  const after = mock.documents.get('sessions/s1')!;
  expect((after.shuttleControl as Record<string, Fields>).wobbly).toMatchObject({ holderUid: 'crew' });
  expect((after.shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'wobbly'))
    .toMatchObject({ shipId: 'quellon' });
  expect(mock.documents.get('sessions/s1/shuttleControlAudit/gm-union-remedy')).toMatchObject({
    previousHostShipId: 'quellon', hostShipId: 'quellon', actorRole: 'facilitator',
  });
});

// #624: a craft whose printed owner role is unseated starts with no custody.
// A custody record naming someone else has no printed owner to return to, so
// the facilitator's reclaim leaves the craft unheld, docked where it is. Only
// the facilitator may do it; nobody may hand the craft on.
it('lets only the facilitator reclaim a craft whose printed owner is unseated, leaving it unheld where it is', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['wing-commander', 'icebreaker-miner', 'press-officer'];
  session.shuttleControl = {
    ...(session.shuttleControl as Fields),
    'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'crew',
      holderUid: 'crew', revision: 2 },
  };
  // Neither a player's reclaim nor a facilitator's handoff has a printed owner to act for.
  for (const [requestId, uid, extra] of [
    ['crew-reclaim', 'crew', {}],
    ['gm-handoff-unseated', 'gm', { instanceId: 'bridge', action: 'handoff', targetUid: 'wing' }],
  ] as const) {
    await expect(transferShuttleControlCommand.run(request({ ...command, requestId, shuttleId: 'snn-press-shuttle',
      action: 'reclaim', targetUid: undefined, expectedRevision: 2, ...extra }, uid))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'The shuttle printed owner is unavailable or ambiguous.' });
  }
  expect(mock.update).not.toHaveBeenCalled();

  await expect(transferShuttleControlCommand.run(request({ ...command, requestId: 'gm-release',
    instanceId: 'bridge', shuttleId: 'snn-press-shuttle', action: 'reclaim', targetUid: undefined,
    expectedRevision: 2 }, 'gm'))).resolves.toMatchObject({ status: 'committed', action: 'reclaim' });
  const after = mock.documents.get('sessions/s1')!;
  expect(after.shuttleControl).toEqual({ starlight: expect.objectContaining({ holderUid: 'wing' }) });
  expect((after.shuttleDockings as Fields[]).find(({ shuttleId }) => shuttleId === 'snn-press-shuttle'))
    .toMatchObject({ shipId: 'aegis', dockedAt: 'SESSION START' });
  expect(mock.documents.get('sessions/s1/shuttleControlAudit/gm-release')).toMatchObject({
    actorRole: 'facilitator', previousHolderUid: 'crew', holderUid: null, hostShipId: 'aegis',
  });
});

// #624 review S2: Firestore re-runs a transaction whose reads changed. When the
// printed owner is seated between the attempts, the retry is an ordinary
// reclaim to that owner, not a release left over from the first attempt.
it('reclaims to a printed owner seated while the facilitator release was retried', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.activeRoleIds = ['wing-commander', 'icebreaker-miner', 'press-officer'];
  session.shuttleControl = {
    ...(session.shuttleControl as Fields),
    'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'crew',
      holderUid: 'crew', revision: 2 },
  };
  mock.runTransaction.mockImplementationOnce(async (callback: (tx: unknown) => unknown) => {
    // The first attempt reads an unseated owner; its writes never commit.
    const discarded = { get: mock.get, set: () => undefined, update: () => undefined, delete: () => undefined };
    await callback(discarded);
    put('sessions/s1/players/press', {
      role: 'player', connected: true, assignedRoleId: 'press-officer', fleetGroupId: 'fleet-1',
    });
    return callback({ get: mock.get, set: mock.set, update: mock.update, delete: mock.remove });
  });

  const reply = await transferShuttleControlCommand.run(request({ ...command, requestId: 'gm-release-retried',
    instanceId: 'bridge', shuttleId: 'snn-press-shuttle', action: 'reclaim', targetUid: undefined,
    expectedRevision: 2 }, 'gm'));
  expect(reply).not.toHaveProperty('released');
  expect(reply).toMatchObject({ status: 'committed', action: 'reclaim', holderUid: 'press', ownerUid: 'press' });
  expect((mock.documents.get('sessions/s1')!.shuttleControl as Record<string, Fields>)['snn-press-shuttle'])
    .toMatchObject({ holderUid: 'press' });
  expect(mock.documents.get('sessions/s1/shuttleControlAudit/gm-release-retried')).toMatchObject({
    actorRole: 'facilitator', ownerUid: 'press', holderUid: 'press',
  });
});
