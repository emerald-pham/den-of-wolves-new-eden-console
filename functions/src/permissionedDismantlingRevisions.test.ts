import { expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { emptySmallShipState } from './smallShip';

// #623: one store serves both the permissioned-dismantling callables and a
// real ship-state writer, so a pending consent meets that writer's committed
// change and its revert exactly as it would in one session.
type Fields = Record<string, unknown>;
type Write = { readonly kind: 'set' | 'create' | 'update' | 'delete'; readonly path: string; readonly data?: Fields };

const store = vi.hoisted(() => {
  const records = new Map<string, Record<string, unknown>>();
  const doc = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const collection = (path: string) => ({ path, collection: true });
  const snapshot = (path: string) => {
    const value = records.get(path);
    return {
      exists: value !== undefined, id: path.split('/').at(-1) ?? '', ref: doc(path),
      get: (field: string) => value?.[field], data: () => value,
    };
  };
  const pathSet = (target: Record<string, unknown>, dotted: string, value: unknown) => {
    const parts = dotted.split('.');
    let cursor = target;
    for (const part of parts.slice(0, -1)) {
      const nested = cursor[part];
      cursor[part] = nested !== null && typeof nested === 'object' && !Array.isArray(nested) ? { ...nested } : {};
      cursor = cursor[part] as Record<string, unknown>;
    }
    cursor[parts.at(-1)!] = structuredClone(value);
  };
  const runTransaction = async <T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
    const staged: Write[] = [];
    const tx = {
      get: async (target: { path: string; collection?: boolean }) => {
        if (target.collection) {
          const prefix = `${target.path}/`;
          const docs = [...records.keys()]
            .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/')).map(snapshot);
          return { docs, size: docs.length, empty: docs.length === 0 };
        }
        return snapshot(target.path);
      },
      set: (target: { path: string }, data: Fields) => { staged.push({ kind: 'set', path: target.path, data: structuredClone(data) }); },
      create: (target: { path: string }, data: Fields) => { staged.push({ kind: 'create', path: target.path, data: structuredClone(data) }); },
      update: (target: { path: string }, data: Fields) => { staged.push({ kind: 'update', path: target.path, data: structuredClone(data) }); },
      delete: (target: { path: string }) => { staged.push({ kind: 'delete', path: target.path }); },
    };
    const result = await work(tx);
    for (const write of staged) {
      if (write.kind === 'delete') records.delete(write.path);
      else if (write.kind === 'update') {
        const current = structuredClone(records.get(write.path) ?? {});
        for (const [key, value] of Object.entries(write.data!)) pathSet(current, key, value);
        records.set(write.path, current);
      } else records.set(write.path, structuredClone(write.data!));
    }
    return result;
  };
  return { records, db: { doc, collection, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => store.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: Date) {}
    static fromDate(value: Date) { return new MockTimestamp(value); }
    static now() { return new MockTimestamp(new Date()); }
    toDate() { return this.value; }
  },
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
  onCall: (_options: unknown, handler: (request: unknown) => unknown) => ({ run: handler }),
}));

import { transferBaseCapybaraCargo } from './baseCapybaraCargoTransferCallable';
import { createPermissionedDismantlingCallables } from './permissionedDismantlingCallable';

const SESSION = 'sessions/s1';
const player = (fields: Fields) => ({ sessionId: 's1', role: 'player', connected: true, replacementRoleId: null,
  replacementStatus: null, escapeState: null, activeConsoleRoleId: null, seatId: null, ...fields });

function seed(): void {
  store.records.clear();
  store.records.set(SESSION, {
    phase: 'active', currentTurn: 4, expansion: 'base', capybaraEnabled: true,
    turnPhase: {
      turn: 4, teamPhaseEndsAt: '2099-09-24T12:00:00.000Z', openAirspaceEndsAt: '2099-09-24T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    activeRoleIds: ['dione-engineer', 'dione-captain', 'icebreaker-miner'],
    activeVesselIds: ['dione', 'icebreaker'],
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleControl: {
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'engineer', holderUid: 'engineer', revision: 4 },
    },
    smallShipStates: { 'capybara-small': { ...emptySmallShipState('capybara-small', 'dione'), dockingRevision: 2 } },
    shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
    shipResources: { dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 5, securityTeams: 2 } },
    vesselActionRevisions: { dione: 3, icebreaker: 7 },
    updatedAt: 'session-v1',
  });
  store.records.set(`${SESSION}/players/engineer`, player({ assignedRoleId: 'dione-engineer' }));
  store.records.set(`${SESSION}/players/target-player`, player({ assignedRoleId: 'dione-captain' }));
  store.records.set(`${SESSION}/players/other-ship-player`, player({ assignedRoleId: 'icebreaker-miner' }));
  store.records.set(`${SESSION}/players/captain`, player({ replacementRoleId: 'capybara-small-captain' }));
}

const callable = (uid: string, data: Fields) => ({ auth: { uid }, data });
const cargo = (requestId: string, direction: 'load' | 'unload', expectedRevision: number) =>
  ({ auth: { uid: 'captain' }, data: {
    sessionId: 's1', requestId, expectedCycle: 4, expectedRevision, expectedHostShipId: 'dione',
    expectedDockingRevision: 2, resourceId: 'materials', direction, amount: 1,
  } }) as unknown as CallableRequest<Fields>;

it('stales a pending dismantling consent when a cargo transfer changes the target ship and a second one reverts it (#623)', async () => {
  seed();
  const dismantling = createPermissionedDismantlingCallables({
    db: store.db as never, serverTimestamp: () => 'server-time', now: () => new Date('2026-09-30T17:00:00.000Z'),
  });
  await expect(dismantling.proposePermissionedDismantling(callable('engineer', {
    sessionId: 's1', proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
    expectedTargetRevision: 0, expectedControlRevision: 4,
  }))).resolves.toMatchObject({ status: 'proposed' });
  await expect(dismantling.consentToPermissionedDismantling(callable('target-player', {
    sessionId: 's1', proposalId: 'proposal-1', consentId: 'consent-1', expectedTargetRevision: 0,
  }))).resolves.toMatchObject({ status: 'consented' });

  // The Capybara loads one of Dione's Materials, then unloads it again:
  // Dione's damage and resources match the consented values once more.
  await expect(transferBaseCapybaraCargo.run(cargo('cargo-load', 'load', 0))).resolves.toMatchObject({ status: 'committed' });
  await expect(transferBaseCapybaraCargo.run(cargo('cargo-unload', 'unload', 1))).resolves.toMatchObject({ status: 'committed' });
  expect((store.records.get(SESSION)!.shipResources as Fields).dione).toEqual(
    { ore: 0, fuel: 3, food: 13, water: 14, materials: 5, securityTeams: 2 });

  await expect(dismantling.applyPermissionedDismantling(callable('engineer', {
    sessionId: 's1', requestId: 'apply-1', proposalId: 'proposal-1', consentId: 'consent-1', expectedTargetRevision: 0,
  }))).resolves.toMatchObject({ status: 'stale', expectedTargetRevision: 0, currentTargetRevision: 1 });
  expect(store.records.get(SESSION)!.shipDamage).toEqual({ dione: { damagedSystemIds: ['storage'], destroyed: false } });
});
