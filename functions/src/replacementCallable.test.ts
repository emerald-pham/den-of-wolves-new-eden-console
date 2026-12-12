import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  session: {} as Record<string, unknown>,
  actor: {} as Record<string, unknown>,
  target: {} as Record<string, unknown>,
  eligibility: {} as Record<string, unknown>,
  players: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  secrets: new Map<string, Record<string, unknown>>(),
  receipts: new Map<string, Record<string, unknown>>(),
  assignments: [] as Array<Record<string, unknown>>,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => ({ path, id: path.split('/').at(-1) }),
    collection: (path: string) => ({ path,
      where: (field: string, op: string, value: unknown) => ({ path, field, op, value,
        limit: (count: number) => ({ path, field, op, value, count }) }) }),
    runTransaction: (callback: (tx: unknown) => unknown) => callback({
      get: mock.get, update: mock.update, set: mock.set, delete: vi.fn(),
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  // #596 (0.6.3, lane risk review N5): a class, so a stored presence lease reads through `instanceof`; `now()` is unchanged.
  Timestamp: class Timestamp {
    static now() { return new Date('2026-09-12T12:00:00.000Z'); }
    constructor(private readonly millis: number) {}
    toDate() { return new Date(this.millis); }
    toMillis() { return this.millis; }
  },
}));

import { assignReplacementRole, setReplacementEligibility } from './index';

function snapshot(fields: Record<string, unknown>, path: string, exists = true) {
  return {
    exists,
    id: path.split('/').at(-1),
    ref: { path },
    data: () => fields,
    get: (field: string) => fields[field],
  };
}

function request(data: Record<string, unknown>, uid = 'gm-1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

beforeEach(() => {
  mock.get.mockReset();
  mock.update.mockReset();
  mock.set.mockReset();
  mock.secrets.clear();
  mock.receipts.clear();
  mock.assignments = [];
  mock.session = {
    phase: 'active', currentTurn: 2, setupRevision: 4,
    configurationLocked: true, expansion: 'base',
    activeRoleIds: ['admiral'], activeVesselIds: ['aegis'],
  };
  mock.actor = { connected: true, role: 'gm' };
  mock.target = {
    connected: true, role: 'player', assignedRoleId: 'admiral',
    replacementRoleId: null, activeConsoleRoleId: 'admiral', seatId: null,
  };
  mock.eligibility = { eligible: false, revision: 0 };
  mock.players = [
    { id: 'gm-1', fields: mock.actor },
    { id: 'player-1', fields: mock.target },
  ];
  mock.set.mockImplementation((ref: { path: string }, fields: Record<string, unknown>) => {
    if (ref.path.includes('/commandReceipts/')) mock.receipts.set(ref.path, fields);
  });
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/gm-1') return snapshot(mock.actor, ref.path);
    if (ref.path === 'sessions/s1/players/player-1') return snapshot(mock.target, ref.path);
    if (ref.path === 'sessions/s1/players') {
      return { exists: true, docs: mock.players.map(({ id, fields }) => snapshot(fields, `sessions/s1/players/${id}`)) };
    }
    if (ref.path.startsWith('sessions/s1/secrets/loyalty-')) {
      const uid = ref.path.slice('sessions/s1/secrets/loyalty-'.length);
      const fields = mock.secrets.get(uid);
      return snapshot(fields ?? {}, ref.path, fields !== undefined);
    }
    if (ref.path === 'sessions/s1/gmInstances/bridge') {
      return snapshot({ uid: 'gm-1', connected: true, lastSeenAt: new Date() }, ref.path);
    }
    if (ref.path === 'sessions/s1/replacementEligibility/player-1') {
      return snapshot(mock.eligibility, ref.path, true);
    }
    if (ref.path === 'sessions/s1/replacementAssignments') {
      const query = ref as { path: string; field?: string; value?: unknown };
      const docs = mock.assignments.filter(entry => query.field === undefined || entry[query.field] === query.value)
        .map((fields, index) => snapshot(fields, `sessions/s1/replacementAssignments/a-${index}`));
      return { empty: docs.length === 0, size: docs.length, docs };
    }
    if (ref.path.startsWith('sessions/s1/commandReceipts/')) {
      const fields = mock.receipts.get(ref.path);
      return snapshot(fields ?? {}, ref.path, fields !== undefined);
    }
    return snapshot({}, ref.path, false);
  });
});

it('records explicit eligibility and assigns a replacement atomically', async () => {
  const eligibilityResult = await setReplacementEligibility.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'eligibility-1',
    targetUid: 'player-1', reason: 'dead', expectedRevision: 0, expectedSetupRevision: 4,
  }));
  expect(eligibilityResult).toMatchObject({
    status: 'committed', revision: 1, actorUid: 'gm-1',
    recordedAt: expect.any(String),
  });
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/replacementEligibility/player-1/audit/eligibility-1' }),
    expect.objectContaining({
      reason: 'dead', targetUid: 'player-1', actorUid: 'gm-1',
      recordedAt: eligibilityResult.status === 'committed' ? eligibilityResult.recordedAt : undefined,
    }),
  );

  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
  const assignmentResult = await assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-1',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1,
    expectedSetupRevision: 4,
  }));
  expect(assignmentResult).toMatchObject({
    status: 'committed', replacementRoleId: 'wolf-commander', actorUid: 'gm-1',
    recordedAt: expect.any(String),
  });

  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    { replacementRoleId: 'wolf-commander', replacementStatus: null,
      activeConsoleRoleId: null, seatId: null },
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/roleBriefs/player-1' }),
    expect.objectContaining({ roleId: 'wolf-commander', visibleToUids: ['player-1'] }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-1/audit/replacement-1' }),
    expect.objectContaining({
      replacementRoleId: 'wolf-commander', targetUid: 'player-1', actorUid: 'gm-1',
      recordedAt: assignmentResult.status === 'committed' ? assignmentResult.recordedAt : undefined,
    }),
  );
  expect(mock.set).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: expect.stringContaining('/secrets/loyalty-') }),
    expect.anything(),
  );
});

it('refuses a replacement role whose ship is in another part of a split fleet (#647)', async () => {
  // The player stays with AEGIS; the Commissar's Icebreaker is in the other part.
  mock.session.activeVesselIds = ['aegis', 'icebreaker'];
  mock.session.fleetPartitionRevision = 1;
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
  const groups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1', 'player-1'] },
    { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [] },
  ];
  const base = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref: { path: string }) => ref.path === 'sessions/s1/fleetGroups'
    ? { docs: groups.map((group) => snapshot(group, `sessions/s1/fleetGroups/${group.id}`)) }
    : base(ref));
  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-split',
    targetUid: 'player-1', replacementRoleId: 'commissar', expectedRevision: 1, expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/roleBriefs/player-1' }), expect.anything());
});

it('lets the GM reassign a replacement holder after the holder leaves a destroyed ship', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.target = {
    ...mock.target,
    replacementRoleId: 'vip-host', activeConsoleRoleId: null,
    escapeState: {
      status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione',
      revision: 2, fleeRequestId: 'flee-dione-1',
    },
  };
  mock.players = [
    { id: 'gm-1', fields: mock.actor },
    { id: 'player-1', fields: mock.target },
  ];
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-after-escape',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed', replacementRoleId: 'wolf-commander' });

  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    { replacementRoleId: 'wolf-commander', replacementStatus: null,
      activeConsoleRoleId: null, seatId: null, escapeState: null },
  );
});

// Review 8 N5 (#620): the refusal leads the facilitator to the repair that fixes it.
it('refuses a replacement over an unreadable escape record, naming the facilitator\'s repair', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.target = { ...mock.target, replacementRoleId: 'vip-host', activeConsoleRoleId: null,
    escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 'two' } };
  mock.players = [{ id: 'gm-1', fields: mock.actor }, { id: 'player-1', fields: mock.target }];
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-unreadable-escape',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition',
    message: expect.stringMatching(/escape record cannot be read.*Repair escape record/) });
  expect(mock.update).not.toHaveBeenCalled();
});

// #681: a player can read this refusal, so it names the facilitator console, not the GM console.
// 0.6.4 (release 0.6.3 security review N9, 0.6.3 lane risk review N3.2): it names the panel as the facilitator
// sees it, Facilitator replacement roles, the panel's heading and the name every client line uses.
it('names the facilitator console, not the GM console, in the unreadable escape record refusal (#681)', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.target = { ...mock.target, replacementRoleId: 'vip-host', activeConsoleRoleId: null,
    escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 'two' } };
  mock.players = [{ id: 'gm-1', fields: mock.actor }, { id: 'player-1', fields: mock.target }];
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-unreadable-escape-copy',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'This crew member\'s escape record cannot be read. A facilitator can fix it with ' +
      'Repair escape record in Facilitator replacement roles.' });
});

// 0.6.3 (#681): the unreadable-record refusal carries the escape-record-unreadable reason, so the
// client shows its fixed line. A wrong actor is refused first, without the reason; nothing is written.
it('refuses a replacement over an unreadable escape record with the escape-record-unreadable reason (#681)', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.target = { ...mock.target, replacementRoleId: 'vip-host', activeConsoleRoleId: null,
    escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 'two' } };
  mock.players = [{ id: 'gm-1', fields: mock.actor }, { id: 'player-1', fields: mock.target }];
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-unreadable-escape-reason',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition',
    details: { commandError: 'malformed-input', reason: 'escape-record-unreadable' } });
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses a wrong actor\'s replacement over an unreadable escape record without the escape reason (#681)', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.target = { ...mock.target, replacementRoleId: 'vip-host', activeConsoleRoleId: null,
    escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 'two' } };
  mock.players = [{ id: 'gm-1', fields: mock.actor }, { id: 'player-1', fields: mock.target }];
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
  const refusal = await assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-unreadable-escape-stranger',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 4,
  }, 'player-1')).catch((cause: unknown) => cause);
  expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
  expect((refusal as { details?: { reason?: unknown } }).details).not.toMatchObject({ reason: 'escape-record-unreadable' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not reassign an escaped replacement holder back onto the destroyed vessel', async () => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.target = {
    ...mock.target,
    replacementRoleId: 'vip-host', activeConsoleRoleId: null,
    escapeState: {
      status: 'pending', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 1,
    },
  };
  mock.players = [
    { id: 'gm-1', fields: mock.actor },
    { id: 'player-1', fields: mock.target },
  ];
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-destroyed-vessel',
    targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    expect.anything(),
  );
});

it('updates only the complete reciprocal Friend counterpart to the replacement role', async () => {
  mock.players.push({ id: 'player-2', fields: {
    connected: true, role: 'player', assignedRoleId: 'dione-captain', replacementRoleId: null,
    activeConsoleRoleId: 'dione-captain', seatId: null,
  } });
  mock.secrets.set('player-1', {
    visibleToUids: ['player-1'],
    payload: {
      type: 'loyalty', kind: 'friend', suspicion: 0,
      partnerUid: 'player-2', partnerRoleId: 'dione-captain',
    },
  });
  mock.secrets.set('player-2', {
    visibleToUids: ['player-2'],
    payload: {
      type: 'loyalty', kind: 'friend', suspicion: 0,
      partnerUid: 'player-1', partnerRoleId: 'admiral',
    },
  });
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-friend',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed', replacementRoleId: 'wolf-commander' });

  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-player-2' }),
    { 'payload.partnerRoleId': 'wolf-commander' },
  );
});

it('leaves malformed or unrelated Friend secrets untouched during replacement', async () => {
  mock.secrets.set('player-1', {
    visibleToUids: ['player-1'],
    payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'player-2' },
  });
  mock.secrets.set('player-2', {
    visibleToUids: ['player-2'],
    payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'player-1', partnerRoleId: 'admiral' },
  });
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-malformed-friend',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed' });

  expect(mock.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-player-2' }),
    expect.anything(),
  );
});

it('replays the same request and rejects a consumed or occupied replacement', async () => {
  mock.eligibility = { eligible: true, reason: 'late', revision: 3 };
  const payload = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-replay',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 3,
    expectedSetupRevision: 4,
  };
  const first = await assignReplacementRole.run(request(payload));
  await expect(assignReplacementRole.run(request(payload))).resolves.toEqual(first);

  mock.receipts.clear();
  mock.target = { ...mock.target, replacementRoleId: 'wolf-commander', activeConsoleRoleId: null };
  mock.eligibility = { eligible: true, reason: 'late', revision: 3 };
  await expect(assignReplacementRole.run(request({
    ...payload, requestId: 'replacement-occupied', replacementRoleId: 'comms-officer',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('enriches a committed baseline-format receipt during a retry after rollout', async () => {
  const payload = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'legacy-eligibility-replay',
    targetUid: 'player-1', reason: 'dead', expectedRevision: 0, expectedSetupRevision: 4,
  };
  mock.receipts.set('sessions/s1/commandReceipts/legacy-eligibility-replay', {
    fingerprint: {
      action: 'set-replacement-eligibility', sessionId: 's1',
      requestId: 'legacy-eligibility-replay', actorUid: 'gm-1', instanceId: 'bridge',
      expectedRevision: 0,
      payload: { targetUid: 'player-1', reason: 'dead', expectedSetupRevision: 4 },
    },
    result: {
      status: 'committed', sessionId: 's1', targetUid: 'player-1',
      revision: 1, setupRevision: 5,
    },
    createdAt: { toDate: () => new Date('2026-09-19T23:59:00.000Z') },
  });

  await expect(setReplacementEligibility.run(request(payload))).resolves.toEqual({
    status: 'committed', sessionId: 's1', targetUid: 'player-1',
    revision: 1, setupRevision: 5, actorUid: 'gm-1',
    recordedAt: '2026-09-19T23:59:00.000Z',
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a stale eligibility cursor before writing a role', async () => {
  mock.eligibility = { eligible: true, reason: 'arrested', revision: 5 };
  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-stale',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 4,
    expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    expect.anything(),
  );
});

it('returns a stale result when the shared setup revision changed', async () => {
  mock.session = { ...mock.session, setupRevision: 9 };
  mock.eligibility = { eligible: true, reason: 'late', revision: 3 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-setup-stale',
    targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 3,
    expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'stale', revision: 3, setupRevision: 9 });
  expect(mock.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    expect.anything(),
  );
});

it.each(['comms-officer', 'wolf-commander'])('atomically replaces former ship discovery on assignment to %s', async (replacementRoleId) => {
  mock.session.activeVesselIds = ['aegis', 'dione'];
  mock.session.shipGalacticCoordinates = { aegis: '1413', dione: '5143' };
  mock.session.shipNavigationLogs = {};
  mock.target.assignedRoleId = 'dione-captain';
  mock.target.fleetGroupId = 'fleet-1';
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replace-discovery',
    targetUid: 'player-1', replacementRoleId, expectedRevision: 1, expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed' });
  const write = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/playerDiscoveries/player-1');
  expect(write).toBeDefined();
  expect(write?.[1]).toMatchObject({
    groupId: 'fleet-1', navigationLogs: [],
    knownCoordinates: replacementRoleId === 'comms-officer' ? ['0000', '1413'] : ['0000'],
  });
  expect(write?.[1].shipId).toBe(replacementRoleId === 'comms-officer' ? 'aegis' : undefined);
  expect(JSON.stringify(write?.[1])).not.toContain('5143');
  expect(mock.target.assignedRoleId).toBe('dione-captain');
});

it('rejects an extra-ship replacement when only small-ship state names a vessel', async () => {
  mock.session = { ...mock.session, activeVesselIds: undefined, smallShipStates: { gorgoneion: {} } };
  mock.eligibility = { eligible: true, reason: 'late', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-small-state-only',
    targetUid: 'player-1', replacementRoleId: 'gorgoneion-captain', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects an extra-ship replacement when the persisted vessel tuple is malformed', async () => {
  mock.session = { ...mock.session, activeVesselIds: ['aegis', 'aegis'], smallShipStates: { gorgoneion: {} } };
  mock.eligibility = { eligible: true, reason: 'removed', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-malformed-tuple',
    targetUid: 'player-1', replacementRoleId: 'gorgoneion-captain', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('assigns an extra-ship replacement only after its server-owned docking state names an active core host', async () => {
  mock.session = {
    ...mock.session,
    activeVesselIds: ['aegis'],
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
        population: 1_000, unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  };
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-valid-vessel',
    targetUid: 'player-1', replacementRoleId: 'gorgoneion-captain', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed', replacementRoleId: 'gorgoneion-captain' });
  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    { replacementRoleId: 'gorgoneion-captain', replacementStatus: null,
      activeConsoleRoleId: null, seatId: null },
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/roleBriefs/player-1' }),
    expect.objectContaining({ roleId: 'gorgoneion-captain', visibleToUids: ['player-1'] }),
  );
  expect(mock.session.activeVesselIds).toEqual(['aegis']);
});

it.each([
  ['never docked', { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 0 }],
  ['undocked', { id: 'gorgoneion', hostShipId: null, dockingRevision: 2 }],
  ['malformed revision', { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: '1' }],
  ['inactive host', { id: 'gorgoneion', hostShipId: 'dione', dockingRevision: 1 }],
  ['unknown host', { id: 'gorgoneion', hostShipId: 'unknown-ship', dockingRevision: 1 }],
] as const)('rejects extra-ship assignment with %s state', async (_label, partialState) => {
  mock.session = {
    ...mock.session,
    activeVesselIds: ['aegis'],
    smallShipStates: {
      gorgoneion: {
        ...partialState, population: 1_000, unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  };
  mock.eligibility = { eligible: true, reason: 'late', revision: 1 };
  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: `replacement-${_label.replaceAll(' ', '-')}`,
    targetUid: 'player-1', replacementRoleId: 'gorgoneion-captain', expectedRevision: 1,
    expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }), expect.anything(),
  );
});

it('replays a stored stale eligibility reply as the previous release stored it, even once the command could commit', async () => {
  // Stored by the previous release (main 33e8c2f60) when the setup revision had moved on.
  const staleReply = { status: 'stale', sessionId: 's1', targetUid: 'player-1', revision: 0, setupRevision: 9 };
  const previousRelease = {
    reply: staleReply,
    receipt: {
      fingerprint: {
        action: 'set-replacement-eligibility', sessionId: 's1', requestId: 'eligibility-previous-release',
        actorUid: 'gm-1', instanceId: 'bridge', expectedRevision: 0,
        payload: { targetUid: 'player-1', reason: 'dead', expectedSetupRevision: 4 },
      },
      result: staleReply,
      createdAt: 'server-time',
    },
  };
  const receiptPath = 'sessions/s1/commandReceipts/eligibility-previous-release';
  const command = request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'eligibility-previous-release',
    targetUid: 'player-1', reason: 'dead', expectedRevision: 0, expectedSetupRevision: 4,
  });

  // A stale command now stores the same receipt.
  mock.session = { ...mock.session, setupRevision: 9 };
  await expect(setReplacementEligibility.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.receipts.get(receiptPath)).toEqual(previousRelease.receipt);

  // The setup revision is back where the command expected it, so only the receipt keeps it stale.
  mock.session = { ...mock.session, setupRevision: 4 };
  mock.receipts.clear();
  mock.receipts.set(receiptPath, structuredClone(previousRelease.receipt));
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(setReplacementEligibility.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('replays a committed eligibility receipt as release 0.5.86 stored it', async () => {
  // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
  const recordedAt = '2026-11-26T14:34:58.681Z';
  const reply = {
    status: 'committed', sessionId: 's1', targetUid: 'player-1', revision: 1, setupRevision: 5,
    actorUid: 'gm-1', recordedAt,
  };
  const eligibility = {
    sessionId: 's1', targetUid: 'player-1', reason: 'dead', eligible: true, revision: 1, actorUid: 'gm-1',
    requestId: 'eligibility-0586', recordedAt, updatedAt: 'server-time',
  };
  const receiptPath = 'sessions/s1/commandReceipts/eligibility-0586';
  const release0586 = {
    sets: [
      { path: 'sessions/s1/replacementEligibility/player-1', fields: eligibility },
      {
        path: 'sessions/s1/replacementEligibility/player-1/audit/eligibility-0586',
        fields: {
          sessionId: 's1', targetUid: 'player-1', reason: 'dead', revision: 1, actorUid: 'gm-1',
          requestId: 'eligibility-0586', recordedAt, createdAt: 'server-time',
        },
      },
      {
        path: receiptPath,
        fields: {
          fingerprint: {
            action: 'set-replacement-eligibility', sessionId: 's1', requestId: 'eligibility-0586',
            actorUid: 'gm-1', instanceId: 'bridge', expectedRevision: 0,
            payload: { targetUid: 'player-1', reason: 'dead', expectedSetupRevision: 4 },
          },
          result: reply,
          createdAt: 'server-time',
        },
      },
    ],
    updates: [{ path: 'sessions/s1', fields: { setupRevision: 5, updatedAt: 'server-time' } }],
  };
  const writes = (fn: typeof mock.set) =>
    fn.mock.calls.map(([ref, fields]) => ({ path: (ref as { path: string }).path, fields }));
  const command = request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'eligibility-0586',
    targetUid: 'player-1', reason: 'dead', expectedRevision: 0, expectedSetupRevision: 4,
  });

  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(recordedAt));
  try {
    // The branch writes the same receipt, audit and eligibility record 0.5.86 wrote.
    await expect(setReplacementEligibility.run(command)).resolves.toEqual(reply);
    expect(writes(mock.set)).toEqual(release0586.sets);
    expect(writes(mock.update)).toEqual(release0586.updates);
  } finally {
    vi.useRealTimers();
  }

  // From the state 0.5.86's commit left and its own stored receipt, the identical request replays without writing.
  mock.session = { ...mock.session, setupRevision: 5 };
  mock.eligibility = structuredClone(eligibility);
  mock.receipts.clear();
  mock.receipts.set(receiptPath, structuredClone(release0586.sets[2]!.fields));
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(setReplacementEligibility.run(command)).resolves.toEqual(reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// A late joiner has never held a role, so it waits in the initial group until it has a ship.
// A member who has held a role is refused a ship in another part (#647, above).
it.each([
  ['a late joiner to the Dione', null, 'fleet-1', 'vip-host', 'fleet-2', 'dione', 'late'],
  ['a late joiner to the Gorgoneion docked at the Dione', null, 'fleet-1', 'gorgoneion-captain', 'fleet-2', 'dione', 'late'],
] as const)('places %s in the separated group that holds the new role’s ship (#646)',
  async (_label, assignedRoleId, fromGroupId, replacementRoleId, toGroupId, berthShipId, reason) => {
    mock.session = {
      ...mock.session, fleetPartitionRevision: 3,
      activeRoleIds: ['admiral', 'dione-captain'], activeVesselIds: ['aegis', 'dione'],
      shipGalacticCoordinates: { aegis: '1413', dione: '5143' }, shipNavigationLogs: {},
      smallShipStates: { gorgoneion: {
        id: 'gorgoneion', hostShipId: berthShipId, dockingRevision: 1, population: 1_000, unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      } },
    };
    Object.assign(mock.target, { assignedRoleId, activeConsoleRoleId: assignedRoleId, fleetGroupId: fromGroupId });
    mock.actor.fleetGroupId = 'fleet-1';
    const groups = [
      // A late joiner waits in the initial group.
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1', 'player-1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] as string[] },
    ];
    const defaultGet = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: { path: string }) => ref.path === 'sessions/s1/fleetGroups'
      ? { exists: true, docs: groups.map(group => snapshot(group, `sessions/s1/fleetGroups/${group.id}`)) }
      : defaultGet(ref));
    mock.eligibility = { eligible: true, reason, revision: 1 };

    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-across-split',
      targetUid: 'player-1', replacementRoleId, expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });

    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
      expect.objectContaining({ replacementRoleId, fleetGroupId: toGroupId }),
    );
    const groupWrite = (id: string) => mock.update.mock.calls.find(([ref]) => ref.path === `sessions/s1/fleetGroups/${id}`)?.[1];
    expect(groupWrite(fromGroupId)?.memberUids).not.toContain('player-1');
    expect(groupWrite(fromGroupId)?.memberShipIds ?? {}).not.toHaveProperty('player-1');
    expect(groupWrite(toGroupId)).toMatchObject({
      memberUids: expect.arrayContaining(['player-1']), memberShipIds: { 'player-1': berthShipId },
    });
    expect(mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/playerDiscoveries/player-1')?.[1])
      .toMatchObject({ groupId: toGroupId });
  });

// #669: the Admin SDK keeps a snapshot's `id`, `ref`, `exists`, `data()` and `get()` on its prototype, so
// a spread copy loses them. This stand-in keeps its fields private the same way.
class AdminSdkShapedSnapshot {
  readonly #fields: Record<string, unknown>;
  readonly #path: string;
  constructor(fields: Record<string, unknown>, path: string) { this.#fields = fields; this.#path = path; }
  get id() { return this.#path.split('/').at(-1)!; }
  get ref() { return { path: this.#path }; }
  get exists() { return true; }
  data() { return this.#fields; }
  get(field: string) { return this.#fields[field]; }
}

// #669: a late joiner placed with the Dione's part sees the Ring the Dione found, and takes none of the
// AEGIS's part's along. Run with the Admin SDK's snapshot shape and with the plain fake.
it.each([
  ['Admin SDK-shaped snapshots', 'dione', [{ code: 'N', title: 'Ancient Jump Ring' }]],
  ['plain fake snapshots', 'dione', [{ code: 'N', title: 'Ancient Jump Ring' }]],
  ['Admin SDK-shaped snapshots', 'aegis', []],
  ['plain fake snapshots', 'aegis', []],
] as const)('gives a late joiner placed in another part that part\'s own candidate reveals (%s, Ring found by the %s)',
  async (shape, finderShipId, expected) => {
    const adminShape = shape === 'Admin SDK-shaped snapshots';
    // Chart A's Ancient Jump Ring is at 6798, where the finder arrived before moving on.
    const coordinate = '6798';
    mock.session = {
      ...mock.session, chartId: 'A', fleetPartitionRevision: 3,
      activeRoleIds: ['admiral', 'dione-captain'], activeVesselIds: ['aegis', 'dione'],
      shipGalacticCoordinates: { aegis: '1413', dione: '5143' }, shipNavigationLogs: {},
    };
    Object.assign(mock.target, { assignedRoleId: null, activeConsoleRoleId: null, fleetGroupId: 'fleet-1' });
    mock.actor.fleetGroupId = 'fleet-1';
    mock.players.push({ id: 'player-2', fields: { connected: true, role: 'player', assignedRoleId: 'dione-captain',
      replacementRoleId: null, activeConsoleRoleId: 'dione-captain', seatId: null, fleetGroupId: 'fleet-2' } });
    const groups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1', 'player-1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['player-2'], memberShipIds: { 'player-2': 'dione' } },
    ];
    const navigation = { revision: 2, shipGalacticCoordinates: { aegis: '1413', dione: '5143' },
      systemHistory: { [finderShipId]: { [coordinate]: {
        coordinate, discovery: { id: `${finderShipId}-ring-arrival`, occurredAt: '2026-01-01T00:00:00.000Z' },
        candidateDiscovery: { id: `${finderShipId}-ring-arrival`, occurredAt: '2026-01-01T00:00:00.000Z',
          code: 'N', title: 'Ancient Jump Ring', source: 'arrival' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [] } } } };
    const shaped = (fields: Record<string, unknown>, path: string) =>
      adminShape ? new AdminSdkShapedSnapshot(fields, path) : snapshot(fields, path);
    const defaultGet = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'sessions/s1/fleetGroups') {
        return { exists: true, docs: groups.map(group => shaped(group, `sessions/s1/fleetGroups/${group.id}`)) };
      }
      if (ref.path === 'sessions/s1/players') {
        return { exists: true, docs: mock.players.map(({ id, fields }) => shaped(fields, `sessions/s1/players/${id}`)) };
      }
      if (ref.path === 'sessions/s1/serverState/navigation') return snapshot(navigation, ref.path);
      return defaultGet(ref);
    });
    mock.eligibility = { eligible: true, reason: 'late', revision: 1 };

    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-reveals-across-split',
      targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });

    expect(mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/playerDiscoveries/player-1')?.[1])
      .toMatchObject({ groupId: 'fleet-2', candidateReveals: expected });
  });

// Only a joiner who was never placed crosses to its ship's part. A player whose
// role ended (a death or mutiny awaiting a re-role, or an explicit departure)
// keeps its part's knowledge, so a re-role into another part is refused (#647).
function separatedFleet(groups: Array<Record<string, unknown>>) {
  mock.session = {
    ...mock.session, fleetPartitionRevision: 3,
    activeRoleIds: ['admiral', 'dione-captain'], activeVesselIds: ['aegis', 'dione'],
    shipGalacticCoordinates: { aegis: '1413', dione: '5143' }, shipNavigationLogs: {},
  };
  const defaultGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref: { path: string }) => ref.path === 'sessions/s1/fleetGroups'
    ? { exists: true, docs: groups.map(group => snapshot(group, `sessions/s1/fleetGroups/${String(group.id)}`)) }
    : defaultGet(ref));
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
}
const formerJoinerInPartTwo = { assignedRoleId: null, replacementRoleId: null, activeConsoleRoleId: null,
  seatId: null, fleetGroupId: 'fleet-2' };

it.each([
  ['died awaiting a re-role', { replacementStatus: 'awaiting-re-role' }, {}, false],
  ['left after holding a replacement role', { replacementStatus: null }, {}, true],
  ['left after holding a berth in its part', { replacementStatus: null }, { 'player-1': 'dione' }, false],
] as const)('refuses a player who %s a role in another part of the split fleet (#647)',
  async (_label, status, memberShipIds, heldReplacement) => {
    Object.assign(mock.target, formerJoinerInPartTwo, status);
    if (heldReplacement) mock.assignments = [{ targetUid: 'player-1', replacementRoleId: 'vip-host' }];
    separatedFleet([
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['player-1'], memberShipIds },
    ]);

    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'former-joiner-across-split',
      targetUid: 'player-1', replacementRoleId: 'comms-officer', expectedRevision: 1, expectedSetupRevision: 4,
    }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.update).not.toHaveBeenCalled();
  });

// Risk review 2 SF2: the Press Officer reads their part's records and Press
// intake, so a current Press holder already has a part and is no late joiner.
// The facilitator may not carry them into another part through a role.
it('refuses the current Press holder a role in another part of the split fleet', async () => {
  Object.assign(mock.target, { assignedRoleId: null, replacementRoleId: null, replacementStatus: null,
    activeConsoleRoleId: 'press-officer', seatId: null, fleetGroupId: 'fleet-1' });
  separatedFleet([
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1', 'player-1'] },
    { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] },
  ]);
  mock.eligibility = { eligible: true, reason: 'late', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'press-holder-across-split',
    targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
  }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
});

it('re-roles a former late joiner who died within its own part of the split fleet (#647)', async () => {
  Object.assign(mock.target, formerJoinerInPartTwo, { replacementStatus: 'awaiting-re-role' });
  mock.assignments = [{ targetUid: 'player-1', replacementRoleId: 'gorgoneion-captain' }];
  separatedFleet([
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1'] },
    { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['player-1'], memberShipIds: { 'player-1': 'dione' } },
  ]);

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'former-joiner-within-part',
    targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    expect.objectContaining({ replacementRoleId: 'vip-host' }),
  );
});

it('keeps a replacement inside the same separated group without moving anyone (#646)', async () => {
  mock.session = {
    ...mock.session, fleetPartitionRevision: 3,
    activeRoleIds: ['admiral', 'dione-captain'], activeVesselIds: ['aegis', 'dione'],
    shipGalacticCoordinates: { aegis: '1413', dione: '5143' }, shipNavigationLogs: {},
  };
  Object.assign(mock.target, { assignedRoleId: 'admiral', fleetGroupId: 'fleet-1' });
  const groups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm-1', 'player-1'], memberShipIds: { 'player-1': 'aegis' } },
    { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] },
  ];
  const defaultGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref: { path: string }) => ref.path === 'sessions/s1/fleetGroups'
    ? { exists: true, docs: groups.map(group => snapshot(group, `sessions/s1/fleetGroups/${group.id}`)) }
    : defaultGet(ref));
  mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };

  await expect(assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-same-group',
    targetUid: 'player-1', replacementRoleId: 'comms-officer', expectedRevision: 1, expectedSetupRevision: 4,
  }))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
    { replacementRoleId: 'comms-officer', replacementStatus: null, activeConsoleRoleId: null, seatId: null },
  );
  expect(mock.update.mock.calls.some(([ref]) => String(ref.path).startsWith('sessions/s1/fleetGroups/'))).toBe(false);
});

// #645 CB-O2: a re-role moves the berth to the new role's ship in the member's own group, as a
// split placement does across groups, so the projection, a later split and every berth reader
// follow the role the player now holds.
describe('#645 a re-role within the member\'s own group', () => {
  function rerole(groups: Array<Record<string, unknown>>, fleetPartitionRevision?: number) {
    const vesselIds = groups.flatMap(group => group.vesselIds as string[]);
    mock.session = {
      ...mock.session,
      ...(fleetPartitionRevision !== undefined ? { fleetPartitionRevision } : {}),
      activeRoleIds: ['admiral', 'dione-captain', 'icebreaker-captain'].slice(0, vesselIds.length),
      activeVesselIds: vesselIds,
      shipGalacticCoordinates: Object.fromEntries(vesselIds.map(shipId => [shipId, '0000'])), shipNavigationLogs: {},
    };
    Object.assign(mock.target, { assignedRoleId: 'admiral', fleetGroupId: 'fleet-1' });
    const defaultGet = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: { path: string }) => ref.path === 'sessions/s1/fleetGroups'
      ? { exists: true, docs: groups.map(group => snapshot(group, `sessions/s1/fleetGroups/${group.id as string}`)) }
      : defaultGet(ref));
    mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
  }
  const projectionShipId = () => (mock.set.mock.calls.find(([ref]) =>
    String((ref as { path: string }).path) === 'sessions/s1/playerDiscoveries/player-1')?.[1] as
    Record<string, unknown> | undefined)?.shipId;

  it('berths an unsplit fleet\'s member on the new role\'s ship', async () => {
    rerole([{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1', 'player-1'],
      memberShipIds: { 'gm-1': 'aegis', 'player-1': 'aegis' } }]);
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'unsplit-rerole',
      targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/fleetGroups/fleet-1' }),
      expect.objectContaining({ memberShipIds: { 'gm-1': 'aegis', 'player-1': 'dione' } }),
    );
    expect(projectionShipId()).toBe('dione');
  });

  it('berths a split fleet\'s member on the new role\'s ship when their part already holds it', async () => {
    rerole([
      { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1', 'player-1'], memberShipIds: { 'player-1': 'aegis' } },
      { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [] },
    ], 3);
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'split-same-part-rerole',
      targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/fleetGroups/fleet-1' }),
      expect.objectContaining({ memberShipIds: { 'player-1': 'dione' } }),
    );
    expect(projectionShipId()).toBe('dione');
  });

  // A taxi left the Admiral's holder on the Dione. The new role decides where they crew, as a split
  // placement already decides across groups.
  it('replaces a taxi berth with the new role\'s ship', async () => {
    rerole([{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1', 'player-1'],
      memberShipIds: { 'player-1': 'dione' } }]);
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'taxied-rerole',
      targetUid: 'player-1', replacementRoleId: 'comms-officer', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/fleetGroups/fleet-1' }),
      expect.objectContaining({ memberShipIds: { 'player-1': 'aegis' } }),
    );
    expect(projectionShipId()).toBe('aegis');
  });

  // SP-S3: an extra ship's captain crews the core ship the craft is docked at.
  it('berths an unsplit fleet\'s extra-ship captain on the craft\'s docked host', async () => {
    rerole([{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1', 'player-1'],
      memberShipIds: { 'player-1': 'aegis' } }]);
    mock.session = { ...mock.session, smallShipStates: { gorgoneion: {
      id: 'gorgoneion', hostShipId: 'dione', dockingRevision: 1, population: 1_000, unrest: 0,
      cycle: { step: 0, revision: 0, results: {}, charges: [] },
    } } };
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'unsplit-craft-rerole',
      targetUid: 'player-1', replacementRoleId: 'gorgoneion-captain', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/fleetGroups/fleet-1' }),
      expect.objectContaining({ memberShipIds: { 'player-1': 'dione' } }),
    );
    expect(projectionShipId()).toBe('dione');
  });

  // SP-O1: the Wolf Commander commands the armada; their berth stays as a trace, but their own
  // projection names no fleet ship and carries no fleet ship's navigation.
  it('keeps the berth of a member re-roled to the Wolf Commander but publishes no ship to them', async () => {
    rerole([{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1', 'player-1'],
      memberShipIds: { 'player-1': 'aegis' } }]);
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'wolf-commander-rerole',
      targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update.mock.calls.filter(([ref]) =>
      String((ref as { path: string }).path).startsWith('sessions/s1/fleetGroups/'))).toEqual([]);
    const projection = mock.set.mock.calls.find(([ref]) =>
      String((ref as { path: string }).path) === 'sessions/s1/playerDiscoveries/player-1')?.[1] as Record<string, unknown>;
    expect(projection.shipId).toBeUndefined();
    expect(projection).not.toHaveProperty('currentCoordinate');
    expect(projection.navigationLogs).toEqual([]);
  });

  // #645 R2-S2: the re-role ends the wait, so the projection it publishes reads the member as re-roled
  // (no replacementStatus), not as still awaiting: they serve their new ship's part at once.
  it('publishes a dead member re-roled into a ship role their new ship at once', async () => {
    rerole([{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1', 'player-1'],
      memberShipIds: { 'player-1': 'aegis' } }]);
    Object.assign(mock.target, { replacementRoleId: null, replacementStatus: 'awaiting-re-role' });
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'dead-rerole',
      targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(projectionShipId()).toBe('dione');
  });

  // SP-N2: a berth is written only into a group that lists the member, or the record stops parsing.
  it('writes no berth into a group that does not list the member', async () => {
    rerole([{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['gm-1'] }]);
    await expect(assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'nonmember-rerole',
      targetUid: 'player-1', replacementRoleId: 'vip-host', expectedRevision: 1, expectedSetupRevision: 4,
    }))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update.mock.calls.filter(([ref]) =>
      String((ref as { path: string }).path).startsWith('sessions/s1/fleetGroups/'))).toEqual([]);
  });
});

// #645 (0.5.99, 645-WC-A1 reading (c)): the Wolf Cult leader's card names the other Wolf agent by role, so a
// replacement role for that agent moves the card's role in the same transaction, as a mutiny already does. The
// card keeps its revision; nothing else (reply, receipt, audit, the facilitator record) learns about the card.
describe('the Wolf Cult card follows a re-roled agent', () => {
  const cardPath = 'sessions/s1/wolfCultIntelligence/cult-holder';
  const currentPath = 'sessions/s1/wolfCultIntelligence/current';
  const cult = new Map<string, Record<string, unknown>>();

  function seedCultCard(agentUid: string, agentRoleId: string | null) {
    cult.set(currentPath, {
      type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'cult-holder', visibleToUids: ['gm-1'],
      revision: 3, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid, codeWord: 'NIGHTFALL',
      label: 'WOLF INTEL',
    });
    cult.set(cardPath, {
      type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'cult-holder', visibleToUids: ['cult-holder'],
      revision: 3, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid, agentDisplayName: 'Bea',
      agentRoleId, codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    });
  }

  const cardWrites = () => [...mock.set.mock.calls, ...mock.update.mock.calls]
    .filter(([ref]) => String((ref as { path: string }).path).startsWith('sessions/s1/wolfCultIntelligence/'));
  // No write except the card's own carries the card, its holder or the agent's Wolf identity.
  const otherWritesText = () => JSON.stringify([...mock.set.mock.calls, ...mock.update.mock.calls]
    .filter(([ref]) => (ref as { path: string }).path !== cardPath));
  const rerole = (replacementRoleId: string, requestId: string, uid = 'gm-1') => assignReplacementRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId, targetUid: 'player-1', replacementRoleId,
    expectedRevision: 1, expectedSetupRevision: 4,
  }, uid));

  beforeEach(() => {
    cult.clear();
    mock.session.activeVesselIds = ['aegis', 'quellon'];
    Object.assign(mock.target, { replacementRoleId: null, replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null });
    mock.eligibility = { eligible: true, reason: 'dead', revision: 1 };
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: { path: string }) => ref.path.startsWith('sessions/s1/wolfCultIntelligence/')
      ? snapshot(cult.get(ref.path) ?? {}, ref.path, cult.has(ref.path)) : base(ref));
  });

  it('moves the card\'s role to the agent\'s replacement role at the same revision, reading before writing', async () => {
    seedCultCard('player-1', 'admiral');

    const reply = await rerole('doctor', 'rerole-agent');

    expect(reply).toEqual({
      status: 'committed', sessionId: 's1', targetUid: 'player-1', revision: 2, setupRevision: 5,
      replacementRoleId: 'doctor', actorUid: 'gm-1', recordedAt: expect.any(String),
    });
    // The client's roleTitle reads 'doctor' with its ship, "Quellon Doctor".
    expect(cardWrites()).toEqual([[expect.objectContaining({ path: cardPath }), { agentRoleId: 'doctor' }]]);
    const lastRead = Math.max(...mock.get.mock.invocationCallOrder);
    const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
    expect(lastRead).toBeLessThan(firstWrite);
    const others = otherWritesText();
    for (const secret of ['cult-holder', 'NIGHTFALL', 'agentRoleId', 'agentDisplayName', 'wolfCult', '4454']) {
      expect(others).not.toContain(secret);
    }
  });

  it('leaves a card that names someone else untouched', async () => {
    seedCultCard('player-2', 'dione-captain');

    await expect(rerole('doctor', 'rerole-not-agent')).resolves.toMatchObject({ status: 'committed' });

    expect(cardWrites()).toEqual([]);
  });

  // Review 645 (0.5.99) N2, carried from 0.5.98 R2-N2: one delivery writes the facilitator's record and the card
  // together, so they disagree only with legacy or damaged data; the card's own agent and holder are checked.
  it.each([
    ['names another agent', { agentUid: 'player-2' }],
    ['belongs to another holder', { recipientUid: 'someone-else' }],
  ] as const)('leaves the card alone when the facilitator record names the re-roled agent but the card %s', async (_label, drift) => {
    seedCultCard('player-1', 'admiral');
    cult.set(cardPath, { ...cult.get(cardPath), ...drift });

    await expect(rerole('doctor', 'rerole-card-drift')).resolves.toMatchObject({ status: 'committed' });

    expect(cardWrites()).toEqual([]);
  });

  it('refuses a player who is not a facilitator and writes nothing to the card', async () => {
    seedCultCard('player-1', 'admiral');

    await expect(rerole('doctor', 'rerole-wrong-actor', 'player-1'))
      .rejects.toMatchObject({ code: 'permission-denied' });

    expect(cardWrites()).toEqual([]);
  });
});

// #596 (0.6.3, the 0.6.2 risk review's N2; 596-A14): the presence sweep keeps a dropped player's station pointer
// after it opens their seat, and another player may then take that seat. Facilitator replacement roles refused such a
// stale pointer, and Release role and Kick need a connected player, so a dropped holder who never returned kept their
// claim with no facilitator way out. A facilitator replacement now ends the claim of a player who is not connected:
// it clears their pointer and leaves the seat, which is not theirs, as it is. A connected player's stale pointer is
// still refused, now with a reason the facilitator console can name.
describe('#596 a facilitator replacement ends a disconnected player\'s stale station claim', () => {
  const seatPath = 'sessions/s1/seats/admiral';
  function withSeat(seat: Record<string, unknown> | undefined): void {
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: { path: string }) => ref.path === seatPath
      ? snapshot(seat ?? {}, ref.path, seat !== undefined) : base(ref));
  }
  function assign(uid = 'gm-1') {
    return assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-stale',
      targetUid: 'player-1', replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 4,
    }, uid));
  }
  beforeEach(() => {
    mock.eligibility = { eligible: true, reason: 'left', revision: 1 };
    Object.assign(mock.target, { connected: false, seatId: 'admiral' });
  });

  it.each([
    ['another player took the seat', { roleId: 'admiral', status: 'claimed', holderUid: 'player-2' }],
    ['the sweep opened the seat', { roleId: 'admiral', status: 'open', holderUid: null }],
    ['the seat record is missing', undefined],
  ] as const)('assigns a replacement role to a disconnected player whose station pointer is stale: %s', async (_case, seat) => {
    withSeat(seat);
    await expect(assign()).resolves.toMatchObject({ status: 'committed', replacementRoleId: 'wolf-commander' });
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
      { replacementRoleId: 'wolf-commander', replacementStatus: null, activeConsoleRoleId: null, seatId: null });
    // The seat is not the player's: it is never written, whoever holds it.
    expect(mock.update).not.toHaveBeenCalledWith(expect.objectContaining({ path: seatPath }), expect.anything());
    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-stale' }),
      expect.objectContaining({ previousSeatId: 'admiral', seatReleased: false, stalePointerCleared: true }));
  });

  it('still refuses a connected player whose station pointer is stale, naming the reason, and writes nothing', async () => {
    Object.assign(mock.target, { connected: true });
    withSeat({ roleId: 'admiral', status: 'claimed', holderUid: 'player-2' });
    await expect(assign()).rejects.toMatchObject({ code: 'failed-precondition',
      details: { commandError: 'unavailable-service', reason: 'station-pointer-stale' } });
    expect(mock.update).not.toHaveBeenCalled();
  });

  // Lane risk review N5 (mutant RC-L): presence is the lease, not the connected flag. A player still marked connected
  // whose lease lapsed before the sweep ran is not present, so the replacement ends their claim.
  it('ends the claim of a player still marked connected whose presence lease lapsed before the sweep', async () => {
    const { Timestamp } = await import('firebase-admin/firestore') as unknown as { Timestamp: new (ms: number) => unknown };
    Object.assign(mock.target, { connected: true, lastSeenAt: new Timestamp(Date.now() - 50_000) });
    withSeat({ roleId: 'admiral', status: 'claimed', holderUid: 'player-2' });
    await expect(assign()).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).not.toHaveBeenCalledWith(expect.objectContaining({ path: seatPath }), expect.anything());
    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-stale' }),
      expect.objectContaining({ seatReleased: false, stalePointerCleared: true }));
  });

  // Lane mutant RC5: a seat that still names the player but is open is not theirs.
  it('leaves an open seat that still names the disconnected player untouched', async () => {
    withSeat({ roleId: 'admiral', status: 'open', holderUid: 'player-1' });
    await expect(assign()).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).not.toHaveBeenCalledWith(expect.objectContaining({ path: seatPath }), expect.anything());
    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-stale' }),
      expect.objectContaining({ seatReleased: false, stalePointerCleared: true }));
  });

  it('still releases the seat of a disconnected player who still holds it (regression pin)', async () => {
    withSeat({ roleId: 'admiral', status: 'claimed', holderUid: 'player-1' });
    await expect(assign()).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: seatPath }),
      { status: 'open', holderUid: null, claimedAt: null });
    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-stale' }),
      expect.not.objectContaining({ stalePointerCleared: expect.anything() }));
  });

  // 0.6.3 risk review B1: Kick opens the seat and keeps the pointer, so every kicked seat holder has a stale pointer.
  // A kicked record can never rejoin or play a role, and a role given to it stays occupied for everyone else, so the
  // replacement refuses it, names why, and ends no claim.
  it.each([
    ['as Kick leaves it', { roleId: 'admiral', status: 'open', holderUid: null }],
    ['after another player took the seat', { roleId: 'admiral', status: 'claimed', holderUid: 'player-2' }],
  ] as const)('refuses a kicked player whose station pointer is stale, naming the kick, and writes nothing: %s',
    async (_case, seat) => {
      Object.assign(mock.target, { activeConsoleRoleId: null, fleetGroupId: null, kickedAt: 'server-time' });
      withSeat(seat);
      await expect(assign()).rejects.toMatchObject({ code: 'failed-precondition',
        details: { commandError: 'conflict', reason: 'replacement-target-kicked' } });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringContaining('replacementAssignments') }), expect.anything());
    });

  it('refuses a caller who is not a facilitator and writes nothing', async () => {
    withSeat({ roleId: 'admiral', status: 'claimed', holderUid: 'player-2' });
    await expect(assign('player-2')).rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('replacementAssignments') }), expect.anything());
  });
});

// 0.6.4 (#596 X2, release 0.6.3 security review N3, 596-A16): a kicked record has left the game. It is never eligible
// for a replacement role, whether or not it keeps a station pointer, and a role it still holds is free for a player
// still at the table: the assignment that gives the role to someone else releases it from the kicked record in the
// same transaction. A Wolf Commander's rerolls still lapse while the role stays on the kicked record.
describe('#596 a kicked record never takes a replacement role, and a role it holds can be given to another player', () => {
  const kickedFields = { connected: false, activeConsoleRoleId: null, fleetGroupId: null, kickedAt: 'server-time' };
  function assign(uid = 'gm-1', replacementRoleId = 'wolf-commander') {
    return assignReplacementRole.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'replacement-kicked',
      targetUid: 'player-1', replacementRoleId, expectedRevision: 1, expectedSetupRevision: 4,
    }, uid));
  }
  function decide(uid = 'gm-1') {
    return setReplacementEligibility.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'eligibility-kicked',
      targetUid: 'player-1', reason: 'removed', expectedRevision: 0, expectedSetupRevision: 4,
    }, uid));
  }
  function expectNothingWritten(): void {
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringMatching(/replacementAssignments|replacementEligibility|roleBriefs/) }),
      expect.anything());
  }
  function withHolder(fields: Record<string, unknown>): void {
    mock.players = [...mock.players, { id: 'holder-1', fields: { role: 'player', replacementRoleId: 'wolf-commander',
      replacementStatus: null, assignedRoleId: 'executive-officer', seatId: null, ...fields } }];
  }

  describe('eligibility', () => {
    it.each([
      ['with no station pointer', { seatId: null }],
      ['with a station pointer', { seatId: 'admiral' }],
    ] as const)('refuses to record eligibility for a kicked record %s, naming the kick, and writes nothing',
      async (_case, pointer) => {
        Object.assign(mock.target, kickedFields, pointer);
        await expect(decide()).rejects.toMatchObject({ code: 'failed-precondition',
          details: { commandError: 'conflict', reason: 'replacement-target-kicked' } });
        expectNothingWritten();
      });

    // 0.6.4 round 2 (lane risk review S3): the kick check reads the kick, not the connection, so a player who
    // dropped, the panel's main use, is still eligible.
    it('records eligibility for an offline player who was not kicked', async () => {
      Object.assign(mock.target, { connected: false });
      await expect(decide()).resolves.toMatchObject({ status: 'committed' });
    });

    it('refuses a caller who is not a facilitator before the kick, and writes nothing', async () => {
      Object.assign(mock.target, kickedFields);
      const refusal = await decide('player-2').catch((cause: unknown) => cause);
      expect(refusal).toMatchObject({ code: 'permission-denied' });
      expect((refusal as { details?: { reason?: unknown } }).details).not.toMatchObject({ reason: 'replacement-target-kicked' });
      expectNothingWritten();
    });
  });

  describe('assignment', () => {
    beforeEach(() => {
      mock.eligibility = { eligible: true, reason: 'removed', revision: 1 };
    });

    it('refuses a kicked record with no station pointer, naming the kick, and writes nothing', async () => {
      Object.assign(mock.target, kickedFields, { seatId: null });
      await expect(assign()).rejects.toMatchObject({ code: 'failed-precondition',
        message: 'A kicked player cannot receive a replacement role.',
        details: { commandError: 'conflict', reason: 'replacement-target-kicked' } });
      expectNothingWritten();
    });

    it('refuses a kicked record on the stale-eligibility path too, naming the kick, and writes nothing', async () => {
      Object.assign(mock.target, kickedFields, { seatId: null });
      mock.eligibility = { eligible: true, reason: 'removed', revision: 2 };
      await expect(assign()).rejects.toMatchObject({ code: 'failed-precondition',
        details: { commandError: 'conflict', reason: 'replacement-target-kicked' } });
      expectNothingWritten();
    });

    it('gives a role a kicked record still holds to another player, releasing it from the kicked record', async () => {
      withHolder(kickedFields);
      await expect(assign()).resolves.toMatchObject({ status: 'committed', replacementRoleId: 'wolf-commander' });
      expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/players/holder-1' }),
        { replacementRoleId: null });
      expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/players/player-1' }),
        expect.objectContaining({ replacementRoleId: 'wolf-commander' }));
      expect(mock.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-kicked' }),
        expect.objectContaining({ kickedHoldersReleased: ['holder-1'] }));
    });

    // Each replacement role has its own ship today, so the same-ship clause of the release is reached only through
    // the same role (lane risk review N1).
    it('releases a kicked record\'s role when that same role is given', async () => {
      mock.session.activeVesselIds = ['aegis', 'dione'];
      withHolder({ ...kickedFields, replacementRoleId: 'comms-officer' });
      await expect(assign('gm-1', 'comms-officer')).resolves.toMatchObject({ status: 'committed' });
      expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/players/holder-1' }),
        { replacementRoleId: null });
    });

    // 0.6.4 round 2 (lane risk review S2): the release reaches only the role given, so a kicked Wolf Commander or
    // captain keeps a different role (and a kicked Commander keeps lapsing, 596-A16).
    it('leaves a kicked record holding a different role with that role', async () => {
      withHolder({ ...kickedFields, replacementRoleId: 'comms-officer' });
      await expect(assign()).resolves.toMatchObject({ status: 'committed', replacementRoleId: 'wolf-commander' });
      expect(mock.update).not.toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/players/holder-1' }),
        expect.anything());
      expect(mock.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-kicked' }),
        expect.not.objectContaining({ kickedHoldersReleased: expect.anything() }));
    });

    it.each([
      ['a connected', { connected: true }],
      ['an offline but not kicked', { connected: false }],
    ] as const)('still refuses a role held by %s player and writes nothing', async (_case, fields) => {
      withHolder(fields);
      await expect(assign()).rejects.toMatchObject({ code: 'failed-precondition',
        message: 'That replacement role is already assigned.' });
      expectNothingWritten();
    });

    it('records no released holder when no kicked record held the role', async () => {
      await expect(assign()).resolves.toMatchObject({ status: 'committed' });
      expect(mock.set).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'sessions/s1/replacementAssignments/replacement-kicked' }),
        expect.not.objectContaining({ kickedHoldersReleased: expect.anything() }));
    });

    it('refuses a caller who is not a facilitator and releases nothing', async () => {
      withHolder(kickedFields);
      await expect(assign('player-2')).rejects.toMatchObject({ code: 'permission-denied' });
      expectNothingWritten();
    });
  });

  // 0.6.3 lane risk review N2: the refusals come in a fixed order, so a facilitator's repair path is deterministic.
  // A kick cannot be repaired, so it comes before the escape record, whose repair would be wasted; then the escape
  // record, the eligibility decision, and last the station pointer.
  it('refuses in a fixed order: kick, escape record, eligibility, station pointer', async () => {
    mock.session.activeVesselIds = ['aegis', 'dione'];
    const seatPath = 'sessions/s1/seats/admiral';
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: { path: string }) => ref.path === seatPath
      ? snapshot({ roleId: 'admiral', status: 'claimed', holderUid: 'player-2' }, ref.path) : base(ref));
    Object.assign(mock.target, kickedFields, { connected: true, seatId: 'admiral',
      escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 'two' } });
    mock.eligibility = { eligible: false, reason: 'removed', revision: 1 };
    const reason = async () => {
      const refusal = await assign().catch((cause: unknown) => cause) as { details?: Record<string, unknown> };
      return refusal.details;
    };
    expect(await reason()).toMatchObject({ reason: 'replacement-target-kicked' });
    delete mock.target.kickedAt;
    expect(await reason()).toMatchObject({ reason: 'escape-record-unreadable' });
    delete mock.target.escapeState;
    expect(await reason()).toEqual({ commandError: 'stale-revision' });
    mock.eligibility = { eligible: true, reason: 'removed', revision: 1 };
    expect(await reason()).toMatchObject({ reason: 'station-pointer-stale' });
    expect(mock.update).not.toHaveBeenCalled();
  });
});
