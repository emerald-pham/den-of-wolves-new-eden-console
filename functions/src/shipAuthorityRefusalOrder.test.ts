import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

// #660 round 2 (review N2): the three shared ship authority helpers admit the
// caller's role and part of a split fleet before they read whether the ship is
// in mutiny. A member without that ship's console never learns its mutiny; an
// entitled caller keeps the mutiny refusal it always had.
// - requireShipCounterAuthority, reached here through dockVoyage33;
// - requireConsoleAuthority, reached here through unlockPressAirspace;
// - requireShipCrewAuthority, reached here through setShipConsoleLock.

type Fields = Record<string, unknown>;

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
  const get = vi.fn(async (target: { path: string; collection?: boolean }) => target.collection
    ? { docs: [...documents.keys()].filter((path) => path.startsWith(`${target.path}/`) &&
      !path.slice(target.path.length + 1).includes('/')).map(snapshot) }
    : snapshot(target.path));
  const write = vi.fn();
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, create: write, set: write, update: write, delete: write }));
  const collection = (path: string) => ({ path, collection: true });
  return { documents, get, write, runTransaction, db: { doc: ref, collection, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: class MockTimestamp {
    constructor(private readonly date: Date) {}
    toMillis() { return this.date.getTime(); }
    toDate() { return this.date; }
    static now() { return new MockTimestamp(new Date()); }
    static fromDate(date: Date) { return new MockTimestamp(date); }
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

import { dockVoyage33, setShipConsoleLock, unlockPressAirspace } from './index';
import { recommendedRoleIds } from './roleConfiguration';
import { activeVesselIdsForRoles } from './gameSetup';

const roleIds = [...recommendedRoleIds(14)];
const vesselIds = [...activeVesselIdsForRoles(roleIds)];

const MUTINY = {
  code: 'failed-precondition',
  message: 'This ship is in mutiny and stays out of use until the facilitator installs a new captain.',
  details: { commandError: 'conflict', reason: 'ship-in-mutiny' },
};
const CONSOLE_IN_OTHER_PART = {
  code: 'permission-denied',
  message: 'Your console’s ship is with another part of the fleet. Take a scout taxi back aboard to use it.',
};

function request(data: Fields, uid: string) {
  return { data, auth: { uid } } as CallableRequest<Fields>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function crew(uid: string, roleId: string, fields: Fields = {}): void {
  put(`sessions/s1/players/${uid}`, {
    role: 'player', connected: true, assignedRoleId: roleId, seatId: roleId,
    activeConsoleRoleId: roleId, replacementRoleId: null, fleetGroupId: 'fleet-1', ...fields,
  });
}

/** AEGIS, in mutiny, stays in fleet-1; a scout taxi carried the Admiral to the Dione's part. */
function splitWithAdmiralTaxiedToDione(): void {
  const session = mock.documents.get('sessions/s1')!;
  session.fleetPartitionRevision = 1;
  mock.documents.get('sessions/s1/players/admiral')!.fleetGroupId = 'fleet-2';
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: vesselIds.filter((id) => id !== 'dione'),
    memberUids: ['captain'], memberShipIds: { captain: 'aegis' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['dione'],
    memberUids: ['admiral'], memberShipIds: { admiral: 'dione' } });
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.write.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 1, activeRoleIds: roleIds, activeVesselIds: vesselIds,
    shipUnrest: { aegis: 8 }, pressEnabled: true,
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2099-09-06T12:05:00.000Z', openAirspaceEndsAt: '2099-09-06T12:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
  crew('admiral', 'admiral');
  crew('captain', 'dione-captain');
  put('sessions/s1/players/gm', { role: 'gm', connected: true });
  put('sessions/s1/gmInstances/bridge', { uid: 'gm', connected: true, lastSeenAt: { toMillis: () => Date.now() } });
});

describe('requireShipCounterAuthority admits the role and part before the mutiny (dockVoyage33, #660 N2)', () => {
  const dock = (uid: string, requestId: string) => dockVoyage33.run(request({
    sessionId: 's1', shipId: 'voyage-33-0', hostShipId: 'aegis', requestId,
    expectedMovementRevision: 0, expectedDockingRevision: 0,
  }, uid));

  it('refuses a member whose console is aboard another ship for its role, not for the mutiny', async () => {
    await expect(dock('captain', 'dock-other-ship')).rejects.toMatchObject({
      code: 'permission-denied', message: 'An active role aboard this ship is required.',
    });
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('refuses a member carried to another part of a split fleet for the part, not for the mutiny', async () => {
    splitWithAdmiralTaxiedToDione();
    await expect(dock('admiral', 'dock-other-part')).rejects.toMatchObject(CONSOLE_IN_OTHER_PART);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('still refuses the ship\'s own crew with the mutiny', async () => {
    await expect(dock('admiral', 'dock-own-ship')).rejects.toMatchObject(MUTINY);
    expect(mock.write).not.toHaveBeenCalled();
  });
});

describe('requireConsoleAuthority admits the role and part before the mutiny (unlockPressAirspace, #660 N2)', () => {
  const unlock = (uid: string, instanceId?: string) => unlockPressAirspace.run(request({
    sessionId: 's1', ...(instanceId ? { instanceId } : {}),
  }, uid));

  it('refuses a member whose console is aboard another ship for its role, not for the mutiny', async () => {
    await expect(unlock('captain')).rejects.toMatchObject({
      code: 'permission-denied', message: 'A role aboard this ship is required.',
    });
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('refuses a member carried to another part of a split fleet for the part, not for the mutiny', async () => {
    splitWithAdmiralTaxiedToDione();
    await expect(unlock('admiral')).rejects.toMatchObject(CONSOLE_IN_OTHER_PART);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('refuses a facilitator record without a live instance for the instance, not for the mutiny', async () => {
    await expect(unlock('gm')).rejects.toMatchObject({
      code: 'permission-denied', message: 'Active GM instance required.',
    });
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('still refuses the ship\'s own crew with the mutiny', async () => {
    await expect(unlock('admiral')).rejects.toMatchObject(MUTINY);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('still refuses a facilitator holding the ship\'s write grant with the mutiny', async () => {
    put('sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant', {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'gm', shipId: 'aegis',
    });
    await expect(unlock('gm', 'bridge')).rejects.toMatchObject(MUTINY);
    expect(mock.write).not.toHaveBeenCalled();
  });

  // #660 round 3 (re-check R2-SF1): the shared-console exit, where another AEGIS
  // role runs the Admiral console while the Admiral is away, still ends with the mutiny.
  it('still refuses a Wing Commander running the Admiral console while the Admiral is away with the mutiny', async () => {
    mock.documents.delete('sessions/s1/players/admiral');
    crew('wing', 'wing-commander');
    await expect(unlock('wing')).rejects.toMatchObject(MUTINY);
    expect(mock.write).not.toHaveBeenCalled();
  });
});

describe('requireShipCrewAuthority admits the role and part before the mutiny (setShipConsoleLock, #660 N2)', () => {
  const lock = (uid: string, requestId: string) => setShipConsoleLock.run(request({
    sessionId: 's1', shipId: 'aegis', locked: true, requestId, expectedRevision: 0,
  }, uid));

  it('refuses a member whose console role is not configured in this session for its role, not for the mutiny', async () => {
    mock.documents.get('sessions/s1')!.activeRoleIds = roleIds.filter((id) => id !== 'admiral');
    await expect(lock('admiral', 'lock-inactive-role')).rejects.toMatchObject({
      code: 'permission-denied', message: 'An active role aboard this ship is required.',
    });
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('refuses a member carried to another part of a split fleet for the part, not for the mutiny', async () => {
    splitWithAdmiralTaxiedToDione();
    await expect(lock('admiral', 'lock-other-part')).rejects.toMatchObject(CONSOLE_IN_OTHER_PART);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it('still refuses the ship\'s own crew with the mutiny', async () => {
    await expect(lock('admiral', 'lock-own-ship')).rejects.toMatchObject(MUTINY);
    expect(mock.write).not.toHaveBeenCalled();
  });
});
