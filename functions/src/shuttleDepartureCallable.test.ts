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
  const get = vi.fn(async (target: { path: string }) => snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (key.startsWith('shuttleDepartures.')) {
        const shuttleId = key.slice('shuttleDepartures.'.length);
        current.shuttleDepartures = {
          ...((current.shuttleDepartures as Fields | undefined) ?? {}),
          [shuttleId]: value,
        };
      } else current[key] = value;
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, set, update }));
  return { documents, get, set, update, runTransaction, db: { doc: ref, collection: ref, runTransaction } };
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
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { beginShuttleTransit, requestShuttleDeparture } from './index';

const command = {
  sessionId: 's1', requestId: 'depart-1', shuttleId: 'starlight',
  destinationShipId: 'icebreaker', expectedControlRevision: 0, expectedCycle: 2,
};

function request(data: Fields, uid = 'holder') {
  return { data, auth: { uid } } as CallableRequest<Fields>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  const now = Date.now();
  put('sessions/s1', {
    phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: new Date(now - 60_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    ],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
        holderUid: 'holder', revision: 0,
      },
    },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-miner', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/owner', {
    role: 'player', connected: true, assignedRoleId: 'wing-commander', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: ['holder', 'owner'],
  });
});

it('persists one holder departure request and replays without another write', async () => {
  const first = await requestShuttleDeparture.run(request(command));
  expect(first).toMatchObject({
    status: 'requested', shuttleId: 'starlight', holderUid: 'holder',
    originShipId: 'aegis', destinationShipId: 'icebreaker', cycle: 2, controlRevision: 0,
  });
  expect(mock.documents.get('sessions/s1/shuttleDepartures/starlight'))
    .toMatchObject({ status: 'requested', requestId: 'depart-1' });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(requestShuttleDeparture.run(request(command))).resolves.toMatchObject({
    status: 'replayed', requestId: 'depart-1',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('persists the SNN departure during AEGIS-authorized restricted airspace without opening it to other craft', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.pressEnabled = true;
  (session.turnPhase as Fields).airspace = {
    state: 'restricted', tickerActive: true, pressAccess: true,
  };
  session.shuttleControl = {
    ...(session.shuttleControl as Fields),
    'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'owner',
      holderUid: 'holder', revision: 0,
    },
  };

  await expect(requestShuttleDeparture.run(request({
    ...command, requestId: 'press-restricted', shuttleId: 'snn-press-shuttle',
  }))).resolves.toMatchObject({
    status: 'requested', shuttleId: 'snn-press-shuttle', originShipId: 'aegis',
    destinationShipId: 'icebreaker',
  });
  await expect(requestShuttleDeparture.run(request({
    ...command, requestId: 'ordinary-restricted',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('rejects SNN departure when the Press station is disabled without writes', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.pressEnabled = false;
  (session.turnPhase as Fields).airspace = {
    state: 'restricted', tickerActive: true, pressAccess: true,
  };
  session.shuttleControl = {
    ...(session.shuttleControl as Fields),
    'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'owner',
      holderUid: 'holder', revision: 0,
    },
  };

  await expect(requestShuttleDeparture.run(request({
    ...command, requestId: 'disabled-press', shuttleId: 'snn-press-shuttle',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/shuttleDepartures/snn-press-shuttle')).toBe(false);
});

it('rejects an SNN departure request at the restricted Press deadline while parking is delayed', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
  try {
    const session = mock.documents.get('sessions/s1')!;
    session.pressEnabled = true;
    session.turnPhase = {
      turn: 2,
      teamPhaseEndsAt: '2026-09-23T11:59:00.000Z',
      openAirspaceEndsAt: '2026-09-23T12:00:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: true },
    };
    session.shuttleControl = {
      ...(session.shuttleControl as Fields),
      'snn-press-shuttle': {
        shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'owner',
        holderUid: 'holder', revision: 0,
      },
    };
    const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;

    await expect(requestShuttleDeparture.run(request({
      ...command, requestId: 'press-at-deadline', shuttleId: 'snn-press-shuttle',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });

    expect(mock.documents.has('sessions/s1/shuttleDepartures/snn-press-shuttle')).toBe(false);
    expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  } finally {
    vi.useRealTimers();
  }
});

it('returns the current pending move when a second departure request loses', async () => {
  await expect(requestShuttleDeparture.run(request(command))).resolves.toMatchObject({
    status: 'requested', holderUid: 'holder', originShipId: 'aegis',
    destinationShipId: 'icebreaker', cycle: 2, controlRevision: 0,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;

  await expect(requestShuttleDeparture.run(request({
    ...command, requestId: 'depart-2',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: {
      commandError: 'conflict',
      movementConflict: {
        type: 'shuttle-movement-conflict', sessionId: 's1', shuttleId: 'starlight',
        current: {
          status: 'requested',
          docking: { shuttleId: 'starlight', shipId: 'aegis' },
          departure: { requestId: 'depart-1', originShipId: 'aegis', destinationShipId: 'icebreaker' },
        },
      },
    },
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  expect(mock.documents.get('sessions/s1/shuttleDepartures/starlight')).toMatchObject({
    requestId: 'depart-1', holderUid: 'holder', originShipId: 'aegis',
    destinationShipId: 'icebreaker', cycle: 2,
  });
});

it('returns the current transit when a departure request loses to a competing begin', async () => {
  await requestShuttleDeparture.run(request(command));
  await beginShuttleTransit.run(request({
    sessionId: 's1', requestId: 'transit-won', shuttleId: 'starlight',
    expectedDepartureRequestId: 'depart-1', expectedControlRevision: 0, expectedCycle: 2,
  }));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;

  await expect(requestShuttleDeparture.run(request({
    ...command, requestId: 'depart-after-transit',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: {
      commandError: 'conflict',
      movementConflict: {
        type: 'shuttle-movement-conflict', sessionId: 's1', shuttleId: 'starlight',
        current: {
          status: 'in-transit',
          transit: { transitRequestId: 'transit-won', revision: 1 },
        },
      },
    },
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  const current = mock.documents.get('sessions/s1/shuttleDepartures/starlight')!;
  expect(current).not.toHaveProperty('originShipId');
  expect(current).not.toHaveProperty('routeLegs');
});

it('accepts departure while another enabled shuttle is already off the docking ledger', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = (session.shuttleDockings as Fields[])
    .filter((docking) => docking.shuttleId !== 'highwall');
  await expect(requestShuttleDeparture.run(request(command))).resolves.toMatchObject({
    status: 'requested', shuttleId: 'starlight',
  });
});

it.each([
  ['non-holder', 'owner', command],
  ['stale control', 'holder', { ...command, requestId: 'stale', expectedControlRevision: 4 }],
  ['same ship', 'holder', { ...command, requestId: 'same', destinationShipId: 'aegis' }],
] as const)('rejects %s without a pending departure', async (_label, uid, data) => {
  await expect(requestShuttleDeparture.run(request(data, uid))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(mock.documents.get('sessions/s1')?.shuttleDepartures).toBeUndefined();
});

it('refuses a non-holder with the holder conflict it always gave, not a permission denial', async () => {
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'non-holder' }, 'owner'))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Only the current shuttle holder may request departure.',
  });
  expect(mock.documents.get('sessions/s1/shuttleDepartures/starlight')).toBeUndefined();
});

it('rejects closed airspace, a cross-group destination, and unresolved Wolf movement', async () => {
  const session = mock.documents.get('sessions/s1')!;
  (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'closed' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  (session.turnPhase as Fields).airspace = { state: 'lifted', tickerActive: true, pressAccess: true };
  (mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds as string[]).splice(1, 1);
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'foreign' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['aegis', 'icebreaker'];
  put('sessions/s1/wolfAttackState/current', { status: 'declared', airspaceLocked: true });
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'wolf' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(session.shuttleDepartures).toBeUndefined();
});

// #651: a Wolf attack on one part of a split fleet restricts the one session
// airspace, but the other part keeps its open airspace until the window closes.
function restrictForSplitAttack(openForMs = 600_000): void {
  const phase = mock.documents.get('sessions/s1')!.turnPhase as Fields;
  phase.airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  phase.openAirspaceEndsAt = new Date(Date.now() + openForMs).toISOString();
}
const declaredAttack = (fields: Fields = {}) => {
  const attack: Fields = {
    type: 'wolf-attack-state', status: 'declared', attackId: 'attack-1', turn: 2,
    airspaceLocked: true, targetGroupId: 'fleet-2', targetGroupVesselIds: ['dione'], ...fields,
  };
  for (const [key, value] of Object.entries(attack)) if (value === undefined) delete attack[key];
  return attack;
};

it('lets the part of a split fleet a Wolf attack spares request a departure', async () => {
  restrictForSplitAttack();
  put('sessions/s1/wolfAttackState/current', declaredAttack());

  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'spared-part' })))
    .resolves.toMatchObject({
      status: 'requested', shuttleId: 'starlight', originShipId: 'aegis', destinationShipId: 'icebreaker',
    });
});

it.each([
  ['the attacked part', { attack: { targetGroupVesselIds: ['aegis', 'icebreaker'] } }],
  ['a destination in the attacked part', { attack: { targetGroupVesselIds: ['icebreaker'] } }],
  ['an attack with no stored part', { attack: { targetGroupVesselIds: undefined } }],
  ['a malformed part', { attack: { targetGroupVesselIds: 'dione' } }],
  ['an attack from an earlier cycle', { attack: { turn: 1 } }],
  ['a closed airspace window', { openForMs: -1_000 }],
] as const)('still refuses a departure during a Wolf attack for %s without writes', async (_case, variant) => {
  restrictForSplitAttack('openForMs' in variant ? variant.openForMs : undefined);
  put('sessions/s1/wolfAttackState/current', declaredAttack('attack' in variant ? variant.attack : {}));

  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'held-part' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects malformed stored departure state before mutation', async () => {
  put('sessions/s1/shuttleDepartures/starlight', { status: 'requested' });
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'malformed' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each(['lobby', 'casting'] as const)(
  'rejects a stale open phase while the session lifecycle is %s without writes',
  async phase => {
    mock.documents.get('sessions/s1')!.phase = phase;
    await expect(requestShuttleDeparture.run(request({ ...command, requestId: phase })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  },
);

it('rejects a current-cycle and phase-cycle mismatch without writes', async () => {
  mock.documents.get('sessions/s1')!.currentTurn = 3;
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'cycle-mismatch' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('blocks a mission-committed craft at the ordinary departure endpoint without writes', async () => {
  const session = mock.documents.get('sessions/s1')!;
  mock.documents.set('sessions/s1', { ...session, missionCraftCommitments: {
    starlight: { missionId: 'mission-1', sourceCycle: 1 },
  } });
  await expect(requestShuttleDeparture.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('#582 refuses departure for an Engineering Shuttle the Ring repair consumed, and leaves other craft free', async () => {
  const session = mock.documents.get('sessions/s1')!;
  mock.documents.set('sessions/s1', { ...session,
    activeRoleIds: ['wing-commander', 'icebreaker-miner', 'icebreaker-engineer'],
    shuttleControl: { ...(session.shuttleControl as Fields), blacksmith: { shuttleId: 'blacksmith',
      ownerRoleId: 'icebreaker-engineer', ownerUid: 'holder', holderUid: 'holder', revision: 0 } },
    candidateCraftReservations: { blacksmith: { code: 'N', groupId: 'fleet-1', coordinate: '6798',
      sourceId: 'ring-shuttle', cycle: 2 } } });
  await expect(requestShuttleDeparture.run(request({ ...command, requestId: 'consumed', shuttleId: 'blacksmith',
    destinationShipId: 'aegis' }))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'This Engineering Shuttle was used to repair the Ancient Jump Ring and cannot act again.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  await expect(requestShuttleDeparture.run(request(command))).resolves.toMatchObject({ shuttleId: 'starlight' });
});

it.each(['ring', 'nebula'] as const)(
  'refuses a departure toward a ship that reached New Eden via the %s, and still allows one in play (#598)', async (via) => {
    mock.documents.get('sessions/s1')!.shipActionClosures = { icebreaker: { reason: 'reached-new-eden', via, cycle: 2 } };
    await expect(requestShuttleDeparture.run(request({ ...command, requestId: `arrived-${via}` })))
      .rejects.toMatchObject({ code: 'failed-precondition',
        message: 'This ship has reached New Eden. Its fleet actions are closed while the rest of the fleet plays on.' });
    expect(mock.documents.get('sessions/s1/shuttleDepartures/starlight')).toBeUndefined();
    mock.documents.get('sessions/s1')!.shipActionClosures = {};
    await expect(requestShuttleDeparture.run(request({ ...command, requestId: `in-play-${via}` })))
      .resolves.toMatchObject({ status: 'requested', destinationShipId: 'icebreaker' });
  },
);
