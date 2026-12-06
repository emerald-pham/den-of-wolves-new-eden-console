import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import { emptySmallShipState } from './smallShip';
import { navigationStateDocumentPath } from './navigationProjection';
import type { FleetGroupRecord } from './fleetGroups';
import {
  createSmallShipJumpCallables,
  parseSmallShipMovementState,
  smallShipMovementDocumentPath,
} from './smallShipJump';

type Stored = Record<string, unknown>;

class MemoryFirestore {
  readonly documents = new Map<string, Stored>();
  readonly writes: Array<{ kind: 'set' | 'update'; path: string; value: Stored }> = [];
  private tail: Promise<unknown> = Promise.resolve();

  doc(path: string) { return { path }; }

  runTransaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
    const transaction = this.tail.then(async () => {
      const staged: Array<{ kind: 'set' | 'update'; path: string; value: Stored }> = [];
      const tx = {
        get: async (reference: { path: string }) => {
          const value = this.documents.get(reference.path);
          const data = value === undefined ? undefined : structuredClone(value);
          return {
            exists: data !== undefined,
            id: reference.path.split('/').at(-1),
            ref: reference,
            get: (key: string) => data?.[key],
            data: () => data,
          };
        },
        set: (reference: { path: string }, value: Stored) => {
          staged.push({ kind: 'set', path: reference.path, value: structuredClone(value) });
        },
        update: (reference: { path: string }, value: Stored) => {
          if (!this.documents.has(reference.path)) throw new Error('document missing');
          staged.push({ kind: 'update', path: reference.path, value: structuredClone(value) });
        },
      };
      const result = await work(tx);
      for (const write of staged) {
        this.writes.push(write);
        if (write.kind === 'set') this.documents.set(write.path, write.value);
        else this.applyUpdate(write.path, write.value);
      }
      return result;
    });
    this.tail = transaction.then(() => undefined, () => undefined);
    return transaction;
  }

  private applyUpdate(path: string, patch: Stored) {
    const next = structuredClone(this.documents.get(path)!);
    for (const [fieldPath, value] of Object.entries(patch)) {
      const segments = fieldPath.split('.');
      let target = next;
      for (const segment of segments.slice(0, -1)) {
        const child = target[segment];
        target[segment] = typeof child === 'object' && child !== null && !Array.isArray(child)
          ? child : {};
        target = target[segment] as Stored;
      }
      target[segments.at(-1)!] = structuredClone(value);
    }
    this.documents.set(path, next);
  }
}

const sessionPath = 'sessions/s1';
const movementPath = smallShipMovementDocumentPath('s1', 'gorgoneion');
const now = new Date('2026-09-30T18:00:00.000Z');

function session(overrides: Stored = {}): Stored {
  const smallShip = emptySmallShipState('gorgoneion', 'aegis');
  smallShip.dockingRevision = 1;
  smallShip.cycle = {
    ...smallShip.cycle, step: 0, revision: 8, turn: 3, charges: ['jump-drive'],
  };
  return {
    phase: 'active', currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2026-09-30T17:30:00.000Z',
      openAirspaceEndsAt: '2026-09-30T18:30:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    activeVesselIds: ['aegis', 'dione'], expansion: 'base', capybaraEnabled: true,
    chartId: 'A', chartSelectionLocked: true,
    smallShipStates: { gorgoneion: smallShip },
    missionCraftCommitments: {},
    shipResources: {
      aegis: { ore: 0, fuel: 5, food: 8, water: 6, materials: 1, securityTeams: 2 },
      dione: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 },
    },
    shipDamage: {
      aegis: { damagedSystemIds: [], destroyed: false },
      dione: { damagedSystemIds: [], destroyed: false },
    },
    ...overrides,
  };
}

function movement(coordinate = '0000', revision = 0): Stored {
  return {
    type: 'small-ship-movement', sessionId: 's1', smallShipId: 'gorgoneion',
    coordinate, revision, lastJumpTurn: null, captainArrivalsByUid: {},
  };
}

it('preserves the navigation privacy map UID contract without treating a UID as an object prototype', () => {
  const arrivals = Object.fromEntries([
    ['captain.with.period', ['0000']],
    ['__proto__', ['5143']],
  ]);
  const parsed = parseSmallShipMovementState({
    ...movement(), captainArrivalsByUid: arrivals,
  }, 's1', 'gorgoneion');

  expect(parsed).toBeDefined();
  expect(Object.keys(parsed!.captainArrivalsByUid)).toEqual(['captain.with.period', '__proto__']);
  expect(Object.hasOwn(parsed!.captainArrivalsByUid, '__proto__')).toBe(true);
  expect(parsed!.captainArrivalsByUid['__proto__']).toEqual(['5143']);
});

function seed(overrides: Stored = {}, captainUid = 'u1', fleetParts?: readonly FleetGroupRecord[]) {
  const db = new MemoryFirestore();
  db.documents.set(sessionPath, session(overrides));
  db.documents.set(navigationStateDocumentPath('s1'), {
    revision: 5,
    shipGalacticCoordinates: { aegis: '0000', dione: '5143' },
    shipNavigationLogs: {},
  });
  db.documents.set(`sessions/s1/playerDiscoveries/${captainUid}`, {
    revision: 5, knownCoordinates: ['0000', '5143', '1413'],
  });
  db.documents.set(movementPath, movement());
  const requireSmallShipCaptainAuthority = vi.fn(async (
    _tx: unknown, _sessionId: string, uid: string, instanceId: string | undefined,
    smallShipId: string,
  ) => {
    if (uid !== captainUid) throw new HttpsError('permission-denied', 'Active small-craft Captain required.');
    if (smallShipId !== 'gorgoneion' && smallShipId !== 'capybara-small') {
      throw new HttpsError('permission-denied', 'Unsupported small-craft authority.');
    }
    if (instanceId !== undefined && instanceId !== 'gm-1') {
      throw new HttpsError('permission-denied', 'Unexpected facilitator instance.');
    }
    const playerDoc = db.documents.get(`sessions/s1/players/${captainUid}`) ?? {};
    return {
      player: { get: (key: string) => key in playerDoc ? playerDoc[key] :
        key === 'role' ? 'player' : key === 'replacementRoleId' ? 'gorgoneion-captain' : null },
      session: {
        exists: true,
        get: (key: string) => (db.documents.get(sessionPath) ?? {})[key],
      },
    };
  });
  const callables = createSmallShipJumpCallables({
    db: db as never,
    requireSmallShipCaptainAuthority: requireSmallShipCaptainAuthority as never,
    requireSmallShipMode: () => undefined,
    // The fleet's parts as the session's partition left them; undefined while it never split.
    readFleetParts: async () => fleetParts,
    serverTimestamp: () => 'server-time',
    now: () => now,
  });
  return { db, callables, requireSmallShipCaptainAuthority };
}

function request(data: Stored, uid = 'u1') {
  return { data, auth: { uid } };
}

const jump = {
  sessionId: 's1', smallShipId: 'gorgoneion', hostShipId: 'aegis',
  destination: '5143', expectedOrigin: '0000', requestId: 'jump-1', expectedMovementRevision: 0,
  expectedDockingRevision: 1, expectedCycleRevision: 8,
};

describe('small-craft Jump Drive authority', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('refuses a jump from a Captain in another part of a split fleet than the docked craft (#647)', async () => {
    const { db, callables } = seed({}, 'u1', [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['crew-a'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u1'] },
    ]);

    await expect(callables.jumpSmallShip(request(jump)))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(db.writes).toEqual([]);
  });

  it('jumps a craft whose Captain stands in its own part of a split fleet (#647)', async () => {
    const { callables } = seed({}, 'u1', [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['crew-d'] },
    ]);

    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({ status: 'committed' });
  });

  it('shows the jump workspace only to a Captain in the docked craft\u2019s own part of a split fleet (#649)', async () => {
    const away = seed({}, 'u1', [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['crew-a'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u1'] },
    ]);
    await expect(away.callables.getSmallShipJumpWorkspace(request({ sessionId: 's1', smallShipId: 'gorgoneion' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });

    const aboard = seed({}, 'u1', [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['crew-d'] },
    ]);
    await expect(aboard.callables.getSmallShipJumpWorkspace(request({ sessionId: 's1', smallShipId: 'gorgoneion' })))
      .resolves.toMatchObject({ viewer: 'captain', hostShipId: 'aegis' });
  });

  it('commits movement, host fuel, charge consumption, docking, and private arrival knowledge once', async () => {
    const { db, callables } = seed();

    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({
      status: 'committed', smallShipId: 'gorgoneion', origin: '0000', destination: '5143',
      length: 'short', fuelCost: 1, remainingHostFuel: 4,
      movementRevision: 1, dockingRevision: 2, cycleRevision: 9,
    });
    expect(db.documents.get(sessionPath)).toMatchObject({
      shipResources: { aegis: { fuel: 4 } },
      smallShipStates: { gorgoneion: {
        hostShipId: null, dockingRevision: 2,
        cycle: { revision: 9, charges: [], turn: 3 },
      } },
      activeVesselIds: ['aegis', 'dione'],
    });
    expect(db.documents.get(movementPath)).toMatchObject({
      coordinate: '5143', revision: 1, lastJumpTurn: 3,
      captainArrivalsByUid: { u1: ['0000', '5143'] },
    });
    expect(db.writes.filter((write) => write.path.includes('smallShipJumpRequests/'))).toHaveLength(1);

    await expect(callables.getSmallShipJumpWorkspace(request({
      sessionId: 's1', smallShipId: 'gorgoneion',
    }))).resolves.toMatchObject({
      viewer: 'captain', hostShipId: null, currentCoordinate: '5143',
      movementRevision: 1, dockingRevision: 2, arrivalCoordinates: ['0000', '5143'],
    });
  });

  it('replays the exact committed request without spending host fuel or charge again', async () => {
    const { db, callables } = seed();
    const first = await callables.jumpSmallShip(request(jump));
    const writeCount = db.writes.length;
    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({
      ...first as Stored, status: 'replayed',
    });
    expect(db.writes).toHaveLength(writeCount);
    expect(db.documents.get(sessionPath)).toMatchObject({ shipResources: { aegis: { fuel: 4 } } });
  });

  it('offers only the current Captain’s known chart nodes and a GM-safe diagnostic projection', async () => {
    const { db, callables } = seed();
    const view = await callables.getSmallShipJumpWorkspace(request({
      sessionId: 's1', smallShipId: 'gorgoneion',
    }));
    expect(view).toMatchObject({
      viewer: 'captain', currentCoordinate: '0000', hostShipId: 'aegis', hostFuel: 5,
      knownDestinations: [
        { coordinate: '5143', length: 'short', fuelCost: 1 },
        { coordinate: '1413', length: 'short', fuelCost: 1 },
      ],
    });
    expect(view).not.toHaveProperty('organiserSites');
    expect(view).not.toHaveProperty('chartCoordinates');

    db.documents.set('sessions/s1/players/u1', { role: 'gm' });
    const gmView = await callables.getSmallShipJumpWorkspace(request({
      sessionId: 's1', smallShipId: 'gorgoneion', instanceId: 'gm-1',
    }));
    expect(gmView).toMatchObject({ viewer: 'gm', currentCoordinate: '0000', movementRevision: 0 });
    expect(gmView).not.toHaveProperty('knownDestinations');
    expect(gmView).not.toHaveProperty('arrivalCoordinates');
  });

  it('uses the live docked host coordinate instead of a stale detached coordinate', async () => {
    const { db, callables } = seed();
    db.documents.set(navigationStateDocumentPath('s1'), {
      revision: 6, shipGalacticCoordinates: { aegis: '5143', dione: '0000' }, shipNavigationLogs: {},
    });
    db.documents.set('sessions/s1/playerDiscoveries/u1', {
      revision: 6, knownCoordinates: ['0000', '5143', '1413'],
    });
    await expect(callables.getSmallShipJumpWorkspace(request({
      sessionId: 's1', smallShipId: 'gorgoneion',
    }))).resolves.toMatchObject({ currentCoordinate: '5143' });
  });

  it('returns stale when the live host moved after the Captain loaded the jump projection', async () => {
    const { db, callables } = seed();
    db.documents.set(navigationStateDocumentPath('s1'), {
      revision: 6, shipGalacticCoordinates: { aegis: '1413', dione: '5143' }, shipNavigationLogs: {},
    });
    db.documents.set('sessions/s1/playerDiscoveries/u1', {
      revision: 6, knownCoordinates: ['0000', '5143', '1413'],
    });

    await expect(callables.jumpSmallShip(request({ ...jump, expectedOrigin: '0000' }))).resolves.toMatchObject({
      status: 'stale', expectedOrigin: '0000', currentOrigin: '1413',
    });
    expect(db.documents.get(sessionPath)).toMatchObject({ shipResources: { aegis: { fuel: 5 } } });
    expect(db.documents.get(movementPath)).toMatchObject({ coordinate: '0000', revision: 0 });
  });

  it('rejects an uncharted-to-the-Captain destination without writes', async () => {
    const { db, callables } = seed();
    await expect(callables.jumpSmallShip(request({ ...jump, destination: '9997' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writes).toHaveLength(0);
  });

  it.each([
    ['small craft', ['gorgoneion']],
    ['docked host', ['aegis']],
  ])('blocks movement when the %s is committed to a mission', async (_label, craftIds) => {
    const { db, callables } = seed({ missionCraftCommitments: [{ craftIds }] });
    await expect(callables.jumpSmallShip(request(jump))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(db.writes).toHaveLength(0);
  });

  it('returns a minimal stale response when movement, docking, or charge context changed', async () => {
    const { db, callables } = seed();
    const state = db.documents.get(sessionPath)!;
    const ships = state.smallShipStates as Stored;
    const current = ships.gorgoneion as Stored;
    (current.cycle as Stored).revision = 9;
    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({
      status: 'stale', expectedMovementRevision: 0, expectedDockingRevision: 1,
      currentMovementRevision: 0, currentDockingRevision: 1, currentCycleRevision: 9,
    });
    expect(db.documents.get(sessionPath)).toMatchObject({ shipResources: { aegis: { fuel: 5 } } });
    expect(db.documents.get(movementPath)).toMatchObject({ coordinate: '0000', revision: 0 });
  });

  it('fails closed for an uncharged drive, a destroyed host, insufficient host fuel, and a non-Captain', async () => {
    const uncharged = seed();
    const unchargedSession = uncharged.db.documents.get(sessionPath)!;
    const unchargedShips = unchargedSession.smallShipStates as Stored;
    const unchargedCraft = unchargedShips.gorgoneion as Stored;
    (unchargedCraft.cycle as Stored).charges = [];
    await expect(uncharged.callables.jumpSmallShip(request(jump))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(uncharged.db.writes).toHaveLength(0);

    const destroyed = seed({ shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } } });
    await expect(destroyed.callables.jumpSmallShip(request(jump))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(destroyed.db.writes).toHaveLength(0);

    const fuelStarved = seed({ shipResources: {
      aegis: { ore: 0, fuel: 0, food: 8, water: 6, materials: 1, securityTeams: 2 },
    } });
    await expect(fuelStarved.callables.jumpSmallShip(request(jump))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(fuelStarved.db.writes).toHaveLength(0);

    const unauthorized = seed();
    unauthorized.db.documents.set('sessions/s1/players/u1', { role: 'player', replacementRoleId: 'aegis-admiral' });
    await expect(unauthorized.callables.jumpSmallShip(request(jump))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(unauthorized.db.writes).toHaveLength(0);
  });

  // C5.3: the base small-ship Capybara jumps on its own 1/1/2 host-fuel profile
  // only while the session selects the base variant. Once the session selects
  // the same-name expansion Capybara, the base craft state cannot be loaded.
  it('jumps the base small-ship Capybara only while the session selects the base variant', async () => {
    const craft = emptySmallShipState('capybara-small', 'aegis');
    craft.dockingRevision = 1;
    craft.cycle = { ...craft.cycle, step: 0, revision: 8, turn: 3, charges: ['jump-drive'] };
    const capybaraJump = { ...jump, smallShipId: 'capybara-small', requestId: 'capybara-small-jump' };
    const capybaraMovement = { ...movement(), smallShipId: 'capybara-small' };
    const capybaraMovementPath = smallShipMovementDocumentPath('s1', 'capybara-small');
    const captain = { role: 'player', replacementRoleId: 'capybara-small-captain' };

    const base = seed({ smallShipStates: { 'capybara-small': structuredClone(craft) } });
    base.db.documents.set(capybaraMovementPath, capybaraMovement);
    base.db.documents.set('sessions/s1/players/u1', captain);
    await expect(base.callables.jumpSmallShip(request(capybaraJump))).resolves.toMatchObject({
      status: 'committed', smallShipId: 'capybara-small', length: 'short', fuelCost: 1, remainingHostFuel: 4,
    });

    const expansion = seed({
      expansion: 'capybara',
      activeVesselIds: ['aegis', 'dione', 'capybara'],
      smallShipStates: { 'capybara-small': structuredClone(craft) },
    });
    expansion.db.documents.set(capybaraMovementPath, capybaraMovement);
    expansion.db.documents.set('sessions/s1/players/u1', captain);
    await expect(expansion.callables.jumpSmallShip(request(capybaraJump))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(expansion.db.writes).toHaveLength(0);
    expect(expansion.db.documents.get(sessionPath)).toMatchObject({ shipResources: { aegis: { fuel: 5 } } });
  });
});

for (const uid of ['__proto__', 'constructor', 'toString', 'captain.with.period']) {
  it(`reads empty private maps and records the first jump for valid UID ${uid}`, async () => {
    const { db, callables } = seed({}, uid);
    await expect(callables.getSmallShipJumpWorkspace(request({
      sessionId: 's1', smallShipId: 'gorgoneion',
    }, uid))).resolves.toMatchObject({
      actorUid: uid, currentCoordinate: '0000', arrivalCoordinates: [],
    });
    await expect(callables.jumpSmallShip(request(jump, uid)))
      .resolves.toMatchObject({ status: 'committed', destination: '5143' });
    const arrivals = db.documents.get(movementPath)!.captainArrivalsByUid as Record<string, string[]>;
    expect(Object.hasOwn(arrivals, uid)).toBe(true);
    expect(arrivals[uid]).toEqual(['0000', '5143']);
    await expect(callables.getSmallShipJumpWorkspace(request({
      sessionId: 's1', smallShipId: 'gorgoneion',
    }, uid))).resolves.toMatchObject({ arrivalCoordinates: ['0000', '5143'] });
  });
}

it('replays a small-craft jump receipt as the previous release (0.5.87) stored it', async () => {
  // Captured from release 0.5.87: smallShipJumpRequests/{requestId} keeps the
  // jump's own fingerprint and the reply under `reply`, with the actor beside them.
  const reply0587 = {
    status: 'committed', sessionId: 's1', smallShipId: 'gorgoneion', requestId: 'jump-1',
    origin: '0000', destination: '5143', length: 'short', fuelCost: 1, remainingHostFuel: 4,
    expectedMovementRevision: 0, movementRevision: 1, expectedDockingRevision: 1, dockingRevision: 2,
    expectedCycleRevision: 8, cycleRevision: 9, detached: true,
  };
  const receipt0587 = {
    actorUid: 'u1',
    fingerprint: {
      kind: 'jump', sessionId: 's1', smallShipId: 'gorgoneion', actorUid: 'u1', instanceId: null,
      hostShipId: 'aegis', destination: '5143', expectedOrigin: '0000',
      expectedMovementRevision: 0, expectedDockingRevision: 1, expectedCycleRevision: 8,
    },
    reply: reply0587,
    createdAt: 'server-time',
  };
  const receiptPath = 'sessions/s1/smallShipJumpRequests/jump-1';

  const fresh = seed();
  await expect(fresh.callables.jumpSmallShip(request(jump))).resolves.toEqual(reply0587);
  expect(fresh.db.documents.get(receiptPath)).toEqual(receipt0587);
  expect([...fresh.db.documents.keys()].filter((path) => path.includes('/commandReceipts/'))).toEqual([]);

  // The session and movement authority as 0.5.87's commit left them, with its stored receipt.
  const { db, callables } = seed();
  const committed = db.documents.get(sessionPath)!;
  (committed.smallShipStates as Stored).gorgoneion = {
    id: 'gorgoneion', hostShipId: null, dockingRevision: 2, population: 1000, unrest: 0,
    cycle: { step: 0, revision: 9, results: {}, charges: [], turn: 3 },
  };
  ((committed.shipResources as Stored).aegis as Stored).fuel = 4;
  committed.updatedAt = 'server-time';
  db.documents.set(movementPath, {
    type: 'small-ship-movement', sessionId: 's1', smallShipId: 'gorgoneion', coordinate: '5143',
    revision: 1, lastJumpTurn: 3, captainArrivalsByUid: { u1: ['0000', '5143'] },
  });
  db.documents.set(receiptPath, structuredClone(receipt0587));
  const before = structuredClone([...db.documents]);

  // 0.5.87's own replay reply: the stored reply, marked replayed.
  await expect(callables.jumpSmallShip(request(jump))).resolves.toEqual({ ...reply0587, status: 'replayed' });
  expect(db.writes).toEqual([]);
  expect([...db.documents]).toEqual(before);
});

it('advances the vessel action revision of the jumping craft\'s host only (#623)', async () => {
  const { db, callables } = seed({ vesselActionRevisions: { aegis: 4, dione: 9 } });
  await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({ status: 'committed', remainingHostFuel: 4 });
  expect(db.documents.get(sessionPath)?.vesselActionRevisions).toEqual({ aegis: 5, dione: 9 });
});

// #679: the stored airspace stays lifted after the Coordination deadline until the
// facilitator advances the cycle, so a small-craft jump also closes by the server clock.
// The fixture's server clock reads 2026-09-30T18:00:00.000Z.
describe('jumpSmallShip closes with the Coordination deadline (#679)', () => {
  const liftedUntil = (openAirspaceEndsAt: string): Stored => ({ turnPhase: {
    turn: 3, teamPhaseEndsAt: '2026-09-30T17:30:00.000Z', openAirspaceEndsAt,
    airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
  } });

  it.each([
    ['exactly at the deadline', '2026-09-30T18:00:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-30T17:59:59.000Z'],
  ])('refuses a jump that arrives %s without any write', async (_label, openAirspaceEndsAt) => {
    const { db, callables } = seed(liftedUntil(openAirspaceEndsAt));
    const before = structuredClone(db.documents.get(sessionPath));
    await expect(callables.jumpSmallShip(request(jump))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Small-craft jumps are only available during Coordination Phase.',
    });
    expect(db.documents.get(sessionPath)).toEqual(before);
    expect(db.writes).toEqual([]);
  });

  it('still refuses another actor first after the deadline', async () => {
    const { db, callables } = seed(liftedUntil('2026-09-30T17:59:59.000Z'));
    await expect(callables.jumpSmallShip(request(jump, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(db.writes).toEqual([]);
  });

  it('commits the same jump inside the server transaction a millisecond before the deadline', async () => {
    const { db, callables } = seed(liftedUntil('2026-09-30T18:00:00.001Z'));
    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({ status: 'committed' });
    expect(db.documents.get(movementPath)).toMatchObject({ coordinate: '5143', revision: 1 });
  });
});

// #679 round 13: a small-craft jump is an ordinary charged jump, not the offered emergency jump,
// which only a caught fleet ship takes through jumpShip. So it pauses with the fleet, after the
// Captain check and the exact replay, as jumpShip pauses every other jump.
describe('jumpSmallShip pauses with the fleet for a pursuit emergency (#679)', () => {
  const AWAITING = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
  const OFFERED = 'Gameplay is paused until pursuit drops below 10. ' +
    'The facilitator offered an emergency jump; take it from a Jump Drive console.';
  const window = (status: 'awaiting-gm-decision' | 'offered'): Stored => ({ pursuitEmergencyWindow: {
    type: 'pursuit-emergency-window', status, cycle: 3, openedAt: '2026-09-30T17:59:00.000Z',
  } });

  it.each([
    ['while the facilitator decides', 'awaiting-gm-decision', AWAITING],
    ['once an emergency jump is offered', 'offered', OFFERED],
  ] as const)('refuses a new jump %s with the pause line, writing nothing', async (_label, status, line) => {
    const { db, callables } = seed(window(status));
    const before = structuredClone(db.documents.get(sessionPath));
    await expect(callables.jumpSmallShip(request(jump)))
      .rejects.toMatchObject({ code: 'failed-precondition', message: line });
    expect(db.documents.get(sessionPath)).toEqual(before);
    expect(db.writes).toEqual([]);
  });

  it('still refuses another actor while the fleet is paused, writing nothing', async () => {
    const { db, callables } = seed(window('awaiting-gm-decision'));
    await expect(callables.jumpSmallShip(request(jump, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(db.writes).toEqual([]);
  });

  it('replays a jump committed before the pause opened exactly, writing nothing more', async () => {
    const { db, callables } = seed();
    const first = await callables.jumpSmallShip(request(jump));
    const writeCount = db.writes.length;
    Object.assign(db.documents.get(sessionPath)!, window('awaiting-gm-decision'));
    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({ ...first as Stored, status: 'replayed' });
    expect(db.writes).toHaveLength(writeCount);
  });

  it('takes a new jump again once the window closes', async () => {
    const { db, callables } = seed(window('offered'));
    await expect(callables.jumpSmallShip(request(jump))).rejects.toMatchObject({ code: 'failed-precondition' });
    delete db.documents.get(sessionPath)!.pursuitEmergencyWindow;
    await expect(callables.jumpSmallShip(request(jump))).resolves.toMatchObject({ status: 'committed' });
  });
});

// #681 round 3: the small-craft jump names the facilitator, like every other mutiny refusal.
it('refuses a jump from a craft in mutiny until the facilitator installs a new captain, without writes', async () => {
  const { db, callables } = seed();
  const craft = (db.documents.get(sessionPath)!.smallShipStates as Stored).gorgoneion as Stored;
  craft.unrest = 8;
  craft.mutiny = { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' };
  await expect(callables.jumpSmallShip(request(jump))).rejects.toMatchObject({ code: 'failed-precondition',
    message: 'This small craft is in mutiny and stays out of use until the facilitator installs a new captain.' });
  expect(db.writes).toEqual([]);
});
