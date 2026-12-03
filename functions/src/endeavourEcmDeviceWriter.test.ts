import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const doc = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const collection = (path: string) => ({ path, kind: 'collection' as const });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: doc(path),
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const get = vi.fn(async (target: { path: string; kind?: string }) => {
    if (target.kind === 'collection') {
      const prefix = `${target.path}/`;
      const docs = [...documents.keys()]
        .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
        .map(snapshot);
      return { docs, size: docs.length, empty: docs.length === 0 };
    }
    return snapshot(target.path);
  });
  const set = vi.fn((target: { path: string }, fields: Fields) =>
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields }));
  const create = vi.fn((target: { path: string }, fields: Fields) => {
    if (documents.has(target.path)) throw new Error('already exists');
    documents.set(target.path, { ...fields });
  });
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, create, update }));
  return {
    documents, get, set, create, update,
    db: { doc, collection, runTransaction },
  };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {},
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (optionsOrHandler: unknown, maybeHandler?: (request: unknown) => unknown) => ({
    run: maybeHandler ?? optionsOrHandler,
  }),
}));

import {
  activateEndeavourEcmDevice,
  readEndeavourEcmDeviceWorkspace,
} from './endeavourEcmDeviceWriter';

const command = {
  sessionId: 's1', requestId: 'ecm-use-1', expectedControlRevision: 4,
  expectedDeviceRevision: 0, expectedCycle: 3,
};
const request = (data: Fields, uid = 'scientist') =>
  ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

function seedSession(): void {
  put('sessions/s1', {
    phase: 'active', currentTurn: 3, activeRoleIds: ['shepherd-scientist'],
    activeVesselIds: ['shepherd', 'aegis', 'dione'],
    shuttleControl: { endeavour: {
      shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist',
      ownerUid: 'scientist', holderUid: 'scientist', revision: 4,
    } },
  });
  put('sessions/s1/players/scientist', {
    role: 'player', connected: true, assignedRoleId: 'shepherd-scientist',
    fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/players/captain', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-captain',
    fleetGroupId: 'fleet-2',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['shepherd', 'aegis'], memberUids: ['scientist'],
  });
  put('sessions/s1/fleetGroups/fleet-2', {
    id: 'fleet-2', vesselIds: ['dione'], memberUids: ['captain'],
  });
  put('sessions/s1/serverState/endeavourResearch', { 'ecm-device': 5 });
  put('sessions/s1/serverState/endeavourScienceDevices', { revision: 1, ecmBuilt: true, detectorBuilt: false });
  put('sessions/s1/serverState/navigation', {
    shipGalacticCoordinates: { shepherd: '0000', aegis: '0000', dione: '5143' },
    shipNavigationLogs: { shepherd: [], aegis: [], dione: [] },
    pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9 },
    revision: 11,
  });
  put('sessions/s1/gmDiscovery/current', {
    pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9 }, revision: 11,
  });
  put('sessions/s1/playerDiscoveries/scientist', {
    groupId: 'fleet-1', pursuitValue: 8, revision: 11, knownSystems: { keep: 'private-to-player' },
  });
  put('sessions/s1/playerDiscoveries/captain', {
    groupId: 'fleet-2', pursuitValue: 9, revision: 11, knownSystems: { keep: 'captain-only' },
  });
  put('sessions/s1/playerDiscoveries/removed-member', {
    groupId: 'fleet-1', pursuitValue: 8, revision: 11,
  });
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.create.mockClear();
  mock.update.mockClear();
  mock.db.runTransaction.mockClear();
  seedSession();
});

describe('Endeavour ECM Device writer', () => {
  it('requires durable construction before ECM activation', async () => {
    mock.documents.delete('sessions/s1/serverState/endeavourScienceDevices');

    await expect(activateEndeavourEcmDevice.run(request(command)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
  });

  it('returns only the Shepherd group pursuit and the current private device status', async () => {
    await expect(readEndeavourEcmDeviceWorkspace.run(request({ sessionId: 's1' }))).resolves.toEqual({
      status: 'ready', sessionId: 's1', cycle: 3, controlRevision: 4,
      researchComplete: true,
      device: { status: 'ready', revision: 0 },
      pursuit: { groupId: 'fleet-1', current: 8 },
    });
  });

  it('does not disclose private device status to a non-Scientist or a member outside the Shepherd group', async () => {
    await expect(readEndeavourEcmDeviceWorkspace.run(request({ sessionId: 's1' }, 'intruder')))
      .rejects.toBeInstanceOf(Error);

    put('sessions/s1/players/scientist', {
      ...mock.documents.get('sessions/s1/players/scientist'),
      assignedRoleId: 'admiral',
    });
    await expect(readEndeavourEcmDeviceWorkspace.run(request({ sessionId: 's1' })))
      .rejects.toBeInstanceOf(Error);

    put('sessions/s1/players/scientist', {
      ...mock.documents.get('sessions/s1/players/scientist'),
      assignedRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-2',
    });
    await expect(readEndeavourEcmDeviceWorkspace.run(request({ sessionId: 's1' })))
      .rejects.toBeInstanceOf(Error);
  });

  it('commits one durable group event, a replay receipt, and only the owning-group pursuit change', async () => {
    await expect(activateEndeavourEcmDevice.run(request(command))).resolves.toEqual({
      status: 'committed', sessionId: 's1', requestId: 'ecm-use-1', cycle: 3,
      deviceRevision: 1, ownerGroupId: 'fleet-1', pursuitBefore: 8, pursuitAfter: 5,
    });

    expect(mock.documents.get('sessions/s1/serverState/navigation')?.pursuitGroups)
      .toEqual({ 'fleet-1': 5, 'fleet-2': 9 });
    expect(mock.documents.get('sessions/s1/serverState/navigation'))
      .toMatchObject({ revision: 12 });
    expect(mock.documents.get('sessions/s1/gmDiscovery/current'))
      .toMatchObject({ pursuitGroups: { 'fleet-1': 5, 'fleet-2': 9 }, revision: 12 });
    expect(mock.documents.get('sessions/s1/playerDiscoveries/scientist'))
      .toMatchObject({ pursuitValue: 5, revision: 12, knownSystems: { keep: 'private-to-player' } });
    expect(mock.documents.get('sessions/s1/playerDiscoveries/captain'))
      .toMatchObject({ pursuitValue: 9, revision: 12, knownSystems: { keep: 'captain-only' } });
    expect(mock.documents.get('sessions/s1/playerDiscoveries/removed-member'))
      .toMatchObject({ pursuitValue: 8, revision: 11 });
    expect(mock.documents.get('sessions/s1/serverState/endeavourEcmDevice')).toEqual({
      status: 'used', revision: 1, ownerGroupId: 'fleet-1', pursuitBefore: 8, pursuitAfter: 5,
    });
    expect(mock.documents.get('sessions/s1/fleetGroupEvents/fleet-1/events/endeavour-ecm-ecm-use-1'))
      .toMatchObject({
        type: 'endeavour-ecm-device-used', groupId: 'fleet-1',
        pursuitBefore: 8, pursuitAfter: 5,
      });
    expect(mock.documents.get('sessions/s1/commandReceipts/ecm-use-1'))
      .toMatchObject({ fingerprint: { action: 'endeavour-ecm-device', actorUid: 'scientist' } });
    expect(mock.documents.get('sessions/s1')).not.toHaveProperty('pursuitGroups');
  });

  it('preserves raw navigation fields that ECM does not own', async () => {
    const navigation = mock.documents.get('sessions/s1/serverState/navigation')!;
    const malformedLegacyLogs = { shepherd: ['legacy log that the tolerant reader drops'] };
    put('sessions/s1/serverState/navigation', { ...navigation, shipNavigationLogs: malformedLegacyLogs });

    await activateEndeavourEcmDevice.run(request(command));

    expect(mock.documents.get('sessions/s1/serverState/navigation')?.shipNavigationLogs)
      .toEqual(malformedLegacyLogs);
  });

  it('rejects stale group rosters that disagree with the current player pointer', async () => {
    put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['shepherd', 'aegis'], memberUids: ['scientist', 'captain'],
    });
    put('sessions/s1/fleetGroups/fleet-2', {
      id: 'fleet-2', vesselIds: ['dione'], memberUids: [],
    });
    put('sessions/s1/playerDiscoveries/captain', {
      groupId: 'fleet-1', pursuitValue: 8, revision: 11,
    });

    await expect(activateEndeavourEcmDevice.run(request(command))).rejects.toBeInstanceOf(Error);

    expect(mock.documents.get('sessions/s1/serverState/navigation')?.pursuitGroups)
      .toEqual({ 'fleet-1': 8, 'fleet-2': 9 });
    expect(mock.documents.has('sessions/s1/serverState/endeavourEcmDevice')).toBe(false);
    expect(mock.documents.has('sessions/s1/commandReceipts/ecm-use-1')).toBe(false);
    expect(mock.documents.get('sessions/s1/playerDiscoveries/captain'))
      .toMatchObject({ groupId: 'fleet-1', pursuitValue: 8, revision: 11 });
  });

  it('rejects activation when a current group member projection is missing', async () => {
    mock.documents.delete('sessions/s1/playerDiscoveries/captain');

    await expect(activateEndeavourEcmDevice.run(request(command))).rejects.toBeInstanceOf(Error);

    expect(mock.documents.get('sessions/s1/serverState/navigation')?.pursuitGroups)
      .toEqual({ 'fleet-1': 8, 'fleet-2': 9 });
    expect(mock.documents.has('sessions/s1/serverState/endeavourEcmDevice')).toBe(false);
    expect(mock.documents.has('sessions/s1/commandReceipts/ecm-use-1')).toBe(false);
  });

  it('replays the same actor and command without reducing pursuit or writing another event', async () => {
    await activateEndeavourEcmDevice.run(request(command));
    const writesBeforeReplay = mock.set.mock.calls.length + mock.create.mock.calls.length + mock.update.mock.calls.length;
    mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3,
      openedAt: '2026-09-28T12:00:00.000Z',
    };

    await expect(activateEndeavourEcmDevice.run(request(command))).resolves.toMatchObject({ status: 'replayed' });

    expect(mock.documents.get('sessions/s1/serverState/navigation')?.pursuitGroups)
      .toEqual({ 'fleet-1': 5, 'fleet-2': 9 });
    expect(mock.set.mock.calls.length + mock.create.mock.calls.length + mock.update.mock.calls.length)
      .toBe(writesBeforeReplay);
    expect([...mock.documents.keys()].filter((path) => path.includes('/fleetGroupEvents/'))).toHaveLength(1);
  });

  it.each([
    ['pending', {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3,
      openedAt: '2026-09-28T12:00:00.000Z',
    }],
    ['malformed', { type: 'pursuit-emergency-window', status: 'offered', cycle: 3 }],
  ])('blocks a fresh activation while the pursuit decision is %s', async (_label, pursuitEmergencyWindow) => {
    mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = pursuitEmergencyWindow;

    await expect(activateEndeavourEcmDevice.run(request(command)))
      .rejects.toMatchObject({ code: 'failed-precondition' });

    expect(mock.documents.get('sessions/s1/serverState/navigation'))
      .toMatchObject({ pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9 }, revision: 11 });
    expect(mock.documents.has('sessions/s1/serverState/endeavourEcmDevice')).toBe(false);
    expect(mock.documents.has('sessions/s1/commandReceipts/ecm-use-1')).toBe(false);
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it.each<[string, () => void, string?]>([
    ['incomplete research', () => { put('sessions/s1/serverState/endeavourResearch', { 'ecm-device': 4 }); }],
    ['a different actor', () => {}, 'intruder'],
    ['a changed control revision', () => { put('sessions/s1', {
      ...mock.documents.get('sessions/s1'),
      shuttleControl: { endeavour: { ownerRoleId: 'shepherd-scientist', holderUid: 'scientist', revision: 5 } },
    }); }],
    ['ambiguous Shepherd fleet ownership', () => { put('sessions/s1/fleetGroups/fleet-2', {
      id: 'fleet-2', vesselIds: ['shepherd', 'dione'], memberUids: ['captain'],
    }); }],
    ['missing pursuit authority', () => { put('sessions/s1/serverState/navigation', {
      shipGalacticCoordinates: {}, shipNavigationLogs: {}, pursuitGroups: { 'fleet-2': 9 },
    }); }],
    ['malformed raw pursuit authority', () => { put('sessions/s1/serverState/navigation', {
      shipGalacticCoordinates: { shepherd: '0000', aegis: '0000', dione: '5143' },
      shipNavigationLogs: { shepherd: [], aegis: [], dione: [] },
      pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9, malformed: 3 }, revision: 11,
    }); }],
  ])('rejects %s without mutation', async (_label, mutate, actor) => {
    mutate();
    await expect(activateEndeavourEcmDevice.run(request(command, actor))).rejects.toBeInstanceOf(Error);
    expect(mock.documents.get('sessions/s1/serverState/navigation')?.pursuitGroups)
      .not.toEqual({ 'fleet-1': 5, 'fleet-2': 9 });
    expect(mock.documents.has('sessions/s1/commandReceipts/ecm-use-1')).toBe(false);
  });

  it('rejects a second device use and a reused request id with a different payload', async () => {
    await activateEndeavourEcmDevice.run(request(command));
    await expect(activateEndeavourEcmDevice.run(request({
      ...command, requestId: 'ecm-use-2', expectedDeviceRevision: 1,
    }))).rejects.toBeInstanceOf(Error);
    await expect(activateEndeavourEcmDevice.run(request({
      ...command, expectedCycle: 4,
    }))).rejects.toBeInstanceOf(Error);
  });
});

it.each([
  ['an escaping Shepherd Scientist', { escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'destroyed-1', revision: 2, fleeRequestId: 'flee-1' } }],
  ['a kicked Shepherd Scientist', { kickedAt: 'kicked' }],
  ['a disconnected Shepherd Scientist', { connected: false }],
] as const)('refuses %s before writing', async (_label, change) => {
  Object.assign(mock.documents.get('sessions/s1/players/scientist')!, change);
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length + mock.create.mock.calls.length;
  await expect(activateEndeavourEcmDevice.run(request(command))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length + mock.create.mock.calls.length).toBe(writes);
});

// #522 moves the ECM Device onto the shared Scientist check. Each refusal keeps
// its code and wording, and a fleet group id outside the fleet-N form stays
// refused even when a matching group document would admit the Scientist.
describe('ECM Device Scientist refusals', () => {
  const scientist = (change: Fields) => Object.assign(mock.documents.get('sessions/s1/players/scientist')!, change);
  const session = (change: Fields) => Object.assign(mock.documents.get('sessions/s1')!, change);
  const FLEET_STATE = ['failed-precondition', 'The authoritative Shepherd fleet state is unavailable.'] as const;
  it.each([
    ['a replacement role', () => scientist({ replacementRoleId: 'shepherd-scientist' }),
      'permission-denied', 'Only the current connected Shepherd Scientist may use the ECM Device.'],
    ['a seat bound to another role', () => scientist({ seatId: 'icebreaker-captain' }),
      'permission-denied', 'Only the current connected Shepherd Scientist may use the ECM Device.'],
    ['an escaping Scientist', () => scientist({ escapeState: { status: 'pending' } }),
      'permission-denied', 'An active Shepherd Scientist aboard a ship is required.'],
    ['a roster without the Scientist', () => session({ activeRoleIds: ['icebreaker-captain'] }),
      'permission-denied', 'The Shepherd Scientist role is not active in this session.'],
    ['a roster with a repeated role', () => session({ activeRoleIds: ['shepherd-scientist', 'shepherd-scientist'] }),
      'permission-denied', 'The Shepherd Scientist role is not active in this session.'],
    ['another Endeavour holder', () => session({ shuttleControl: { endeavour: {
      shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist', holderUid: 'captain', revision: 4,
    } } }), 'permission-denied', 'Only the current Endeavour holder may use the ECM Device.'],
    ['a fleet group id outside the fleet-N form', () => {
      scientist({ fleetGroupId: 'shepherd-group' });
      put('sessions/s1/fleetGroups/shepherd-group', {
        id: 'shepherd-group', vesselIds: ['shepherd', 'aegis'], memberUids: ['scientist'],
      });
    }, ...FLEET_STATE],
    ['a repeated active vessel', () => session({ activeVesselIds: ['shepherd', 'shepherd', 'dione'] }), ...FLEET_STATE],
    ['a group without the Scientist', () => put('sessions/s1/fleetGroups/fleet-1', {
      id: 'fleet-1', vesselIds: ['shepherd', 'aegis'], memberUids: [],
    }), 'permission-denied', 'The Scientist is outside the current Shepherd fleet group.'],
  ] as const)('refuses %s with its own code and wording on read and activation', async (_label, mutate, code, message) => {
    mutate();
    await expect(readEndeavourEcmDeviceWorkspace.run(request({ sessionId: 's1' })))
      .rejects.toMatchObject({ code, message });
    await expect(activateEndeavourEcmDevice.run(request(command))).rejects.toMatchObject({ code, message });
    expect(mock.documents.has('sessions/s1/commandReceipts/ecm-use-1')).toBe(false);
  });
});

// #660: a caller with no player record learns nothing about the session's phase.
it.each(['active', 'lobby', 'debrief', 'closed'])(
  'refuses a non-member\'s ECM Device read the same way in a %s session (#660)', async (phase) => {
    mock.documents.get('sessions/s1')!.phase = phase;
    await expect(readEndeavourEcmDeviceWorkspace.run(request({ sessionId: 's1' }, 'intruder'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the current connected Shepherd Scientist may use the ECM Device.',
    });
  });
