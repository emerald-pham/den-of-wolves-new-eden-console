import { beforeEach, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { enterShuttleTransit, toPublicShuttleTransit, toShuttleTransitChain, type ShuttleTransitState } from './shuttleTransit';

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
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const create = vi.fn((target: { path: string }, fields: Fields) => {
    if (documents.has(target.path)) throw new Error('document already exists');
    documents.set(target.path, { ...fields });
  });
  const remove = vi.fn((target: { path: string }) => documents.delete(target.path));
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, update, create, delete: remove }));
  return {
    documents, get, set, update, create, remove, runTransaction,
    db: { doc: ref, collection: ref, runTransaction },
  };
});

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: Date) {}
    static fromDate(value: Date) { return new MockTimestamp(value); }
    toDate() { return this.value; }
  },
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));

import { createCompleteShuttleArrivalCallable } from './shuttleArrivalCallable';

const completeShuttleArrival = createCompleteShuttleArrivalCallable();

const command = {
  sessionId: 's1',
  shuttleId: 'starlight',
  transitRequestId: 'transit-1',
  expectedControlRevision: 2,
};

function request(data: Fields = command, uid = 'holder') {
  return { data, auth: { uid } } as CallableRequest<Fields>;
}

function put(path: string, fields: object): void {
  mock.documents.set(path, { ...fields });
}

function seedTransit(overdueByMs = 10_000): ShuttleTransitState {
  const departedAt = Date.now() - 60_000 - overdueByMs;
  return enterShuttleTransit({
    transitRequestId: 'transit-1',
    actorUid: 'holder',
    expectedDepartureRequestId: 'departure-1',
    expectedControlRevision: 2,
    expectedCycle: 2,
    departure: {
      status: 'requested', requestId: 'departure-1', shuttleId: 'starlight',
      holderUid: 'holder', fleetGroupId: 'fleet-1', originShipId: 'aegis',
      destinationShipId: 'icebreaker', cycle: 2, controlRevision: 2,
      requestedAt: new Date(departedAt - 60_000).toISOString(),
    },
    control: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    },
    dockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    ],
    group: { id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: ['holder', 'owner'] },
    phase: {
      turn: 2,
      teamPhaseEndsAt: new Date(departedAt - 300_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 600_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    now: departedAt,
  }).transit;
}

function seedStoredTransit(overdueByMs = 10_000): ShuttleTransitState {
  const transit = seedTransit(overdueByMs);
  put('sessions/s1/shuttleDepartures/starlight', toPublicShuttleTransit(transit));
  put('sessions/s1/shuttleTransitChains/starlight', toShuttleTransitChain(transit));
  return transit;
}

function seedPressStoredTransit(): ShuttleTransitState {
  const now = Date.now();
  const departure = {
    status: 'requested' as const,
    requestId: 'press-departure-1',
    shuttleId: 'snn-press-shuttle',
    holderUid: 'holder',
    fleetGroupId: 'fleet-1',
    originShipId: 'aegis',
    destinationShipId: 'icebreaker',
    cycle: 2,
    controlRevision: 2,
    requestedAt: new Date(now - 120_000).toISOString(),
  };
  const phase = {
    turn: 2,
    teamPhaseEndsAt: new Date(now - 60_000).toISOString(),
    openAirspaceEndsAt: new Date(now - 30_000).toISOString(),
    airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: true },
  };
  const entered = enterShuttleTransit({
    transitRequestId: 'press-transit-1',
    actorUid: 'holder',
    expectedDepartureRequestId: departure.requestId,
    expectedControlRevision: 2,
    expectedCycle: 2,
    departure,
    control: {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    },
    dockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    ],
    group: { id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: ['holder', 'owner'] },
    phase,
    now: now - 59_000,
  }).transit;
  put('sessions/s1/shuttleDepartures/snn-press-shuttle', toPublicShuttleTransit(entered));
  put('sessions/s1/shuttleTransitChains/snn-press-shuttle', toShuttleTransitChain(entered));
  const session = mock.documents.get('sessions/s1')!;
  session.turnPhase = phase;
  session.shuttleDockings = [
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
  ];
  session.shuttleControl = {
    'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    },
  };
  return entered;
}

function baseVisitLog(): Fields[] {
  return [
    { id: 'snn-initial-aegis-docking', shuttleId: 'snn-press-shuttle', shipId: 'aegis', action: 'docked', occurredAt: 'SESSION START' },
    { id: 'starlight-initial-aegis-docking', shuttleId: 'starlight', shipId: 'aegis', action: 'docked', occurredAt: 'SESSION START' },
    { id: 'highwall-initial-icebreaker-docking', shuttleId: 'highwall', shipId: 'icebreaker', action: 'docked', occurredAt: 'SESSION START' },
  ];
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  mock.create.mockClear();
  mock.remove.mockClear();
  mock.runTransaction.mockClear();
  const transit = seedTransit();
  put('sessions/s1', {
    phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: new Date(Date.now() - 300_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 600_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    ],
    shuttleVisitLog: baseVisitLog(),
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
        holderUid: 'holder', revision: 2,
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
  put('sessions/s1/shuttleDepartures/starlight', toPublicShuttleTransit(transit));
  put('sessions/s1/shuttleTransitChains/starlight', toShuttleTransitChain(transit));
});

it('commits docking, history, event, transit deletion, and one replay receipt atomically', async () => {
  await expect(completeShuttleArrival.run(request())).resolves.toMatchObject({
    status: 'arrived', sessionId: 's1', requestId: 'arrival-transit-1',
    transitRequestId: 'transit-1', shuttleId: 'starlight', hostShipId: 'icebreaker',
  });
  const session = mock.documents.get('sessions/s1')!;
  expect(session.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'starlight', shipId: 'icebreaker' }),
  ]));
  expect(session.shuttleVisitLog).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'shuttle-arrival-transit-1-departed', shipId: 'aegis', action: 'departed' }),
    expect.objectContaining({ id: 'shuttle-arrival-transit-1-docked', shipId: 'icebreaker', action: 'docked' }),
  ]));
  expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(false);
  expect(mock.documents.has('sessions/s1/shuttleTransitChains/starlight')).toBe(false);
  const receiptPath = 'sessions/s1/shuttleArrivalReceipts/transit-1';
  const receipt = mock.documents.get(receiptPath)!;
  const eventId = receipt.eventId as string;
  expect(eventId).toMatch(/^shuttle-arrival-[\w-]{36}$/);
  const event = mock.documents.get(`sessions/s1/events/${eventId}`)!;
  expect(event).toMatchObject({ type: 'shuttle-arrival', shuttleId: 'starlight', visibility: 'member' });
  expect(event).not.toHaveProperty('actorUid');
  expect(event).not.toHaveProperty('actorRoleId');
  expect(event).not.toHaveProperty('originShipId');
  expect(event).not.toHaveProperty('destinationShipId');
  expect(event).not.toHaveProperty('fleetGroupId');
  expect(event).not.toHaveProperty('holderUid');
  expect(receipt.result).toMatchObject({ status: 'arrived', hostShipId: 'icebreaker' });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length +
    mock.create.mock.calls.length + mock.remove.mock.calls.length;

  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(completeShuttleArrival.run(request())).resolves.toMatchObject({
    status: 'replayed', hostShipId: 'icebreaker',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length +
    mock.create.mock.calls.length + mock.remove.mock.calls.length).toBe(writes);
});

it('returns the fresh current transit for a stale arrival identity without side effects', async () => {
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length +
    mock.create.mock.calls.length + mock.remove.mock.calls.length;
  const beforeVisits = structuredClone(mock.documents.get('sessions/s1')!.shuttleVisitLog);

  await expect(completeShuttleArrival.run(request({
    ...command, transitRequestId: 'older-transit',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: {
      commandError: 'conflict',
      movementConflict: {
        type: 'shuttle-movement-conflict', sessionId: 's1', shuttleId: 'starlight',
        current: {
          status: 'in-transit',
          transit: { transitRequestId: 'transit-1', revision: 1 },
        },
      },
    },
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length +
    mock.create.mock.calls.length + mock.remove.mock.calls.length).toBe(writes);
  expect(mock.documents.get('sessions/s1')!.shuttleVisitLog).toEqual(beforeVisits);
  expect(mock.documents.has('sessions/s1/shuttleArrivalReceipts/older-transit')).toBe(false);
});

it('returns the current host after arrival wins, without duplicating visit history', async () => {
  await completeShuttleArrival.run(request());
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length +
    mock.create.mock.calls.length + mock.remove.mock.calls.length;
  const session = mock.documents.get('sessions/s1')!;
  const beforeVisits = structuredClone(session.shuttleVisitLog);

  await expect(completeShuttleArrival.run(request({
    ...command, transitRequestId: 'older-transit',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: {
      commandError: 'conflict',
      movementConflict: {
        type: 'shuttle-movement-conflict', sessionId: 's1', shuttleId: 'starlight',
        current: {
          status: 'docked',
          docking: { shuttleId: 'starlight', shipId: 'icebreaker' },
        },
      },
    },
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length +
    mock.create.mock.calls.length + mock.remove.mock.calls.length).toBe(writes);
  expect(session.shuttleVisitLog).toEqual(beforeVisits);
  expect(mock.documents.has('sessions/s1/shuttleArrivalReceipts/older-transit')).toBe(false);
});

it('rejects a foreign holder and a same-trip command collision without writes', async () => {
  await completeShuttleArrival.run(request());
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length + mock.create.mock.calls.length;
  await expect(completeShuttleArrival.run(request(command, 'owner')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(completeShuttleArrival.run(request({ ...command, expectedControlRevision: 3 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length + mock.create.mock.calls.length).toBe(writes);
});

it('refuses a non-holder\'s first request with the arrival-authority conflict it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; the step still refuses a non-holder.
  await expect(completeShuttleArrival.run(request(command, 'owner'))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'The shuttle arrival authority changed; refresh before completing arrival.',
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/shuttleArrivalReceipts/transit-1')).toBe(false);
  expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(true);
});

it('fails closed when the public revision has no private integrity chain', async () => {
  mock.documents.get('sessions/s1/shuttleDepartures/starlight')!.revision = 2;
  mock.documents.delete('sessions/s1/shuttleTransitChains/starlight');
  await expect(completeShuttleArrival.run(request())).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(true);
});

it('rejects early arrival, stale holder control, Wolf lock, and extra client authority fields', async () => {
  seedStoredTransit(-50_000);
  await expect(completeShuttleArrival.run(request({ ...command, requestId: 'client-chosen' })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  seedStoredTransit();
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleControl = {
    starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
      holderUid: 'owner', revision: 3,
    },
  };
  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleControl = {
    starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    },
  };
  put('sessions/s1/wolfAttackState/current', { status: 'declared', airspaceLocked: true });
  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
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

it('lands a shuttle in the part of a split fleet a Wolf attack spares', async () => {
  restrictForSplitAttack();
  put('sessions/s1/wolfAttackState/current', declaredAttack());

  await expect(completeShuttleArrival.run(request()))
    .resolves.toMatchObject({ status: 'arrived', shuttleId: 'starlight', hostShipId: 'icebreaker' });
});

it.each([
  ['the attacked part', { attack: { targetGroupVesselIds: ['aegis', 'icebreaker'] } }],
  ['a destination in the attacked part', { attack: { targetGroupVesselIds: ['icebreaker'] } }],
  ['an attack with no stored part', { attack: { targetGroupVesselIds: undefined } }],
  ['a malformed part', { attack: { targetGroupVesselIds: [7] } }],
  ['an attack from an earlier cycle', { attack: { turn: 1 } }],
] as const)('still holds an arrival during a Wolf attack for %s without writes', async (_case, variant) => {
  restrictForSplitAttack();
  put('sessions/s1/wolfAttackState/current', declaredAttack(variant.attack));

  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
});

it('rejects malformed public history without partial writes', async () => {
  mock.documents.get('sessions/s1')!.shuttleVisitLog = [{ id: 'secret', shuttleId: 'starlight' }];
  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
});

it('leaves a post-deadline destination arrival in transit for delayed closure parking', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
  try {
    const transit = seedStoredTransit();
    const session = mock.documents.get('sessions/s1')!;
    session.turnPhase = {
      turn: 2,
      teamPhaseEndsAt: new Date(Date.now() - 300_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.parse(transit.arrivesAt) - 1_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    };
    vi.setSystemTime(new Date(Date.parse(transit.arrivesAt) + 1));

    await expect(completeShuttleArrival.run(request())).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/ordinary airspace deadline has passed/i),
    });

    expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(true);
    expect(mock.documents.has('sessions/s1/shuttleTransitChains/starlight')).toBe(true);
    expect(session.shuttleDockings).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ shuttleId: 'starlight', shipId: transit.destinationShipId }),
    ]));
    expect(mock.documents.has('sessions/s1/shuttleArrivalReceipts/transit-1')).toBe(false);
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('rejects delayed arrival for an SNN shuttle in the restricted Press window after its deadline', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
  try {
    const transit = seedPressStoredTransit();
    vi.setSystemTime(new Date(Date.parse(transit.arrivesAt) + 1));
    const session = mock.documents.get('sessions/s1')!;

    await expect(completeShuttleArrival.run(request({
      ...command,
      shuttleId: 'snn-press-shuttle',
      transitRequestId: 'press-transit-1',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/ordinary airspace deadline has passed/i),
    });

    expect(mock.documents.has('sessions/s1/shuttleDepartures/snn-press-shuttle')).toBe(true);
    expect(mock.documents.has('sessions/s1/shuttleTransitChains/snn-press-shuttle')).toBe(true);
    expect(session.shuttleDockings).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'icebreaker' }),
    ]));
    expect(mock.documents.has('sessions/s1/shuttleArrivalReceipts/press-transit-1')).toBe(false);
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('does not let a peer preclaim a generic receipt or predictable event id to strand arrival', async () => {
  const sharedRequestId = 'arrival-transit-1';
  const claimedReceiptPath = `sessions/s1/commandReceipts/${sharedRequestId}`;
  const claimedEventPath = 'sessions/s1/events/shuttle-arrival-transit-1';
  const claimedReceipt = {
    fingerprint: {
      action: 'request-shuttle-departure', sessionId: 's1', requestId: sharedRequestId,
      actorUid: 'peer', instanceId: null, expectedRevision: 2,
      payload: { shuttleId: 'highwall', destinationShipId: 'aegis', expectedCycle: 2 },
    },
    result: { status: 'requested' },
  };
  const claimedEvent = { type: 'unrelated-peer-event' };
  put(claimedReceiptPath, claimedReceipt);
  put(claimedEventPath, claimedEvent);

  await expect(completeShuttleArrival.run(request())).resolves.toMatchObject({
    status: 'arrived', hostShipId: 'icebreaker',
  });

  const receipt = mock.documents.get('sessions/s1/shuttleArrivalReceipts/transit-1')!;
  expect(receipt.result).toMatchObject({ status: 'arrived', hostShipId: 'icebreaker' });
  expect(receipt.eventId).not.toBe(claimedEventPath.split('/').at(-1));
  expect(mock.documents.get(claimedReceiptPath)).toEqual(claimedReceipt);
  expect(mock.documents.get(claimedEventPath)).toEqual(claimedEvent);
  expect(mock.documents.get(`sessions/s1/events/${receipt.eventId}`))
    .toMatchObject({ type: 'shuttle-arrival', shuttleId: 'starlight' });
});

it('fails closed on replay when the committed member event is missing or unsafe', async () => {
  await completeShuttleArrival.run(request());
  const receipt = mock.documents.get('sessions/s1/shuttleArrivalReceipts/transit-1')!;
  const eventPath = `sessions/s1/events/${receipt.eventId}`;
  mock.documents.delete(eventPath);
  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  const restoredEvent: Fields = {
    type: 'shuttle-arrival', sessionId: 's1', requestId: 'arrival-transit-1',
    visibility: 'member', shuttleId: 'starlight', actorUid: 'holder',
  };
  put(eventPath, restoredEvent);
  await expect(completeShuttleArrival.run(request()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it.each([
  ['an escaping shuttle holder', { escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'destroyed-1', revision: 2, fleeRequestId: 'flee-1' } }],
  ['a kicked shuttle holder', { kickedAt: 'kicked' }],
  ['a disconnected shuttle holder', { connected: false }],
  ['a shuttle holder with stale presence', { lastSeenAt: Timestamp.fromDate(new Date(Date.now() - 60_000)) }],
] as const)('refuses %s before writing', async (_label, change) => {
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, change);
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(completeShuttleArrival.run(request())).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only a connected shuttle holder may complete arrival.',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('replays a shuttle arrival from its own receipt document as the previous release stored it', async () => {
  // Stored by the previous release (main 33e8c2f60) for this exact arrival.
  const arrivedReply = {
    status: 'arrived', sessionId: 's1', requestId: 'arrival-transit-1', transitRequestId: 'transit-1',
    shuttleId: 'starlight', hostShipId: 'icebreaker', arrivedAt: '2026-11-26T12:47:53.598Z', transitRevision: 1,
  };
  const eventId = 'shuttle-arrival-7d75ed05-7d02-4fb7-bca8-847c0361b045';
  const receiptPath = 'sessions/s1/shuttleArrivalReceipts/transit-1';
  const previousRelease = {
    replayReply: { ...arrivedReply, status: 'replayed' },
    receipt: {
      fingerprint: {
        action: 'complete-shuttle-arrival', sessionId: 's1', requestId: 'arrival-transit-1', actorUid: 'holder',
        instanceId: null, expectedRevision: 2, payload: { shuttleId: 'starlight', transitRequestId: 'transit-1' },
      },
      result: arrivedReply,
      eventId,
      createdAt: 'server-time',
    },
    event: {
      sessionId: 's1', turn: 2, phase: 'active', type: 'shuttle-arrival', requestId: 'arrival-transit-1',
      revision: 2, serverTime: '2026-11-26T12:47:53.598Z', visibility: 'member', createdAt: 'server-time',
      shuttleId: 'starlight',
    },
  };
  const beforeArrival = new Map([...mock.documents].map(([path, fields]) => [path, structuredClone(fields)]));

  // An arrival committed now stores the same receipt at the same document; only its time and event id are new.
  await expect(completeShuttleArrival.run(request())).resolves.toMatchObject({
    ...arrivedReply, arrivedAt: expect.any(String),
  });
  expect(mock.documents.has('sessions/s1/commandReceipts/arrival-transit-1')).toBe(false);
  const fresh = mock.documents.get(receiptPath)!;
  expect(fresh).toEqual({
    ...previousRelease.receipt,
    result: { ...arrivedReply, arrivedAt: expect.any(String) },
    eventId: expect.stringMatching(/^shuttle-arrival-[\w-]{36}$/),
  });
  expect(mock.documents.get(`sessions/s1/events/${fresh.eventId as string}`)).toEqual({
    ...previousRelease.event, serverTime: expect.any(String),
  });

  // The session as that arrival left it, with the previous release's receipt and event.
  mock.documents.clear();
  for (const [path, fields] of beforeArrival) put(path, fields);
  mock.documents.delete('sessions/s1/shuttleDepartures/starlight');
  mock.documents.delete('sessions/s1/shuttleTransitChains/starlight');
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [
    { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    { shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: arrivedReply.arrivedAt },
  ];
  put(receiptPath, structuredClone(previousRelease.receipt));
  put(`sessions/s1/events/${eventId}`, previousRelease.event);
  const stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear(); mock.update.mockClear(); mock.create.mockClear(); mock.remove.mockClear();

  await expect(completeShuttleArrival.run(request())).resolves.toEqual(previousRelease.replayReply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.remove).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

it.each(['ring', 'nebula'] as const)(
  'refuses to dock at a destination that reached New Eden via the %s during transit, leaving the shuttle in transit (#598)',
  async (via) => {
    mock.documents.get('sessions/s1')!.shipActionClosures = { icebreaker: { reason: 'reached-new-eden', via, cycle: 2 } };
    await expect(completeShuttleArrival.run(request())).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'This ship has reached New Eden. Its fleet actions are closed while the rest of the fleet plays on.',
    });
    expect(mock.documents.get('sessions/s1')!.shuttleDockings).not.toContainEqual(
      expect.objectContaining({ shuttleId: 'starlight' }));
    expect(mock.documents.has('sessions/s1/shuttleDepartures/starlight')).toBe(true);
    expect(mock.documents.has('sessions/s1/shuttleArrivalReceipts/transit-1')).toBe(false);
  },
);
