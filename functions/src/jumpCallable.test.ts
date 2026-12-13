import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import * as jumpCallables from './index';
import { jumpFuelCost, jumpLengthBetween } from './jumpDrive';
import { populationChange } from './shipPopulation';
import { SHIP_DAMAGE_DECKS } from './shipDamage';
import { emptySmallShipState } from './smallShip';
import { VOYAGE_33_COMMITMENTS, VOYAGE_33_ID } from './voyageAdmission';
import { emptyVoyage33MovementState } from './voyage33Movement';
import { emptyVoyage33MaintenanceState } from './voyage33Maintenance';
import { neighborsForCoordinate } from './starChartGraph';
import { enterShuttleTransit, toPublicShuttleTransit, toShuttleTransitChain } from './shuttleTransit';
import {
  emptyFleetTickerState, fleetTickerAudienceView, publishFleetTicker, repartitionFleetTicker, type FleetTickerStream,
} from './fleetTickerState';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  setOptions: vi.fn(),
  delete: vi.fn(),
  transactionOperations: [] as Array<{ kind: 'read' | 'write'; path: string }>,
  role: 'gm',
  owner: 'u1',
  connected: true,
  currentTurn: 1,
  phase: 'active',
  // #679: a test may replace the stored phase clock; undefined keeps the default below.
  turnPhase: undefined as Record<string, unknown> | undefined,
  gameOutcome: undefined as Record<string, unknown> | undefined,
  chartId: 'A',
  chartLocked: true,
  coordinate: '0000',
  coordinates: {} as Record<string, string>,
  navigationRevision: 0,
  fleetPartitionRevision: undefined as unknown,
  navigationLogs: {} as Record<string, unknown>,
  fuel: 4,
  dioneFuel: 8,
  icebreakerFuel: 20,
  icebreakerOre: 0,
  charges: ['jump-drive'] as string[],
  dioneCharges: ['jump-drive'] as string[],
  icebreakerCharges: ['jump-drive'] as string[],
  grantedShipId: 'aegis',
  activeRoleIds: [] as string[],
  activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'] as string[],
  activeConsoleRoleId: undefined as string | undefined,
  jumpStates: {} as Record<string, unknown>,
  systemHistory: {} as Record<string, unknown>,
  scoutedCoordinatesByShip: {} as Record<string, string[]>,
  missionExploredCoordinatesByUid: {} as Record<string, string[]>,
  pursuitGroups: { 'fleet-1': 2 } as Record<string, number>,
  fleetGroups: [{
    id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    memberUids: ['u1'],
  }] as Array<{ id: string; vesselIds: string[]; memberUids: string[]; memberShipIds?: Record<string,string>;
    mergedGroupIds?: string[]; inheritedMissionStartIds?: string[] }>,
  players: [{ id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } }] as Array<{
    id: string; fields: Record<string, unknown>;
  }>,
  upgrades: {} as Record<string, unknown>,
  damage: {} as Record<string, unknown>,
  survivors: {} as Record<string, number>,
  unrest: {} as Record<string, number>,
  mutinies: {} as Record<string, unknown>,
  wolfAttackState: undefined as Record<string, unknown> | undefined,
  arrivalPressureState: undefined as Record<string, unknown> | undefined,
  ancientStation: undefined as Record<string, unknown> | undefined,
  cannibalisations: undefined as Record<string, unknown> | undefined,
  groupMessages: undefined as Record<string, unknown> | undefined,
  missionCraftCommitments: {} as Record<string, unknown>,
  smallShipStates: {} as Record<string, unknown>,
  voyage33Admission: undefined as Record<string, unknown> | undefined,
  admittedVesselIds: [] as string[],
  voyage33Movement: undefined as Record<string, unknown> | undefined,
  legacyVoyage33Movement: undefined as Record<string, unknown> | undefined,
  voyage33Maintenance: undefined as Record<string, unknown> | undefined,
  missionOpportunityRecord: undefined as Record<string, unknown> | undefined,
  missionOpportunityRecordPath: undefined as string | undefined,
  partitionOpportunities: [] as Array<Record<string, unknown>>,
  boaChoices: {} as Record<string, Record<string, unknown>>,
  shuttleDepartures: {} as Record<string, Record<string, unknown>>,
  shuttleTransitChains: {} as Record<string, Record<string, unknown>>,
  startedOpportunityIds: [] as string[],
  commandReceiptRecord: undefined as Record<string, unknown> | undefined,
  singlePlayerDemo: undefined as Record<string, unknown> | undefined,
  jumpFailures: {} as Record<string, Record<string, unknown>>,
  /** #611: optional session shuttle fields; left out of the session when undefined. */
  shuttleFields: undefined as Record<string, unknown> | undefined,
  pursuitEmergencyWindow: undefined as Record<string, unknown> | undefined,
  /** #655: the facilitator-only root list of the paused part's ships while the fleet is split. */
  pursuitEmergencyPausedShipIds: undefined as string[] | undefined,
  transactionRetries: 0,
  /**
   * Player and fleet-group collection reads return snapshots shaped like the Admin SDK's: `id`, `ref`,
   * `exists`, `data()` and `get()` live on the prototype, so a spread copy of one keeps none of them.
   */
  firestoreSnapshotShape: false,
  firestoreLikeSnapshot(id: string, path: string, fields: Record<string, unknown>) {
    class AdminSdkShapedSnapshot {
      readonly #fields = fields;
      get id() { return id; }
      get ref() { return { path }; }
      get exists() { return true; }
      data() { return this.#fields; }
      get(key: string) { return this.#fields[key]; }
    }
    return new AdminSdkShapedSnapshot();
  },
  randomInt: vi.fn(() => 6),
  randomUUID: vi.fn(() => 'jump-event'),
}));

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomInt: mock.randomInt, randomUUID: mock.randomUUID };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path.includes('/playerDiscoveries/')
      ? { path, id: path.split('/').at(-1)! } : path,
    collection: (path: string) => {
      if (!path.endsWith('/jumpFailures')) return path;
      const query = { path, where: () => query, limit: () => query };
      return query;
    },
    runTransaction: async (callback: (tx: unknown) => unknown) => {
      let result: unknown;
      const attempts = mock.transactionRetries + 1;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const writes: Array<[string, Record<string, unknown>]> = [];
        const sets: Array<[string, Record<string, unknown>, Record<string, unknown>?]> = [];
        const deletes: string[] = [];
        const attemptStart = mock.transactionOperations.length;
        result = await callback({
          get: (ref: string | { path: string }) => {
            const path = typeof ref === 'string' ? ref : ref.path;
            // Native Firestore refuses any read after the transaction's first write.
            if (mock.transactionOperations.slice(attemptStart).some((operation) => operation.kind === 'write')) {
              throw new Error('Firestore transactions require all reads to be executed before all writes.');
            }
            mock.transactionOperations.push({ kind: 'read', path });
            return mock.get(ref);
          },
          set: (ref: string | { path: string }, fields: Record<string, unknown>, options?: Record<string, unknown>) => {
            const path = typeof ref === 'string' ? ref : ref.path;
            mock.transactionOperations.push({ kind: 'write', path });
            sets.push([path, fields, options]);
          },
          update: (path: string, fields: Record<string, unknown>) => {
            mock.transactionOperations.push({ kind: 'write', path });
            writes.push([path, fields]);
          },
          create: (ref: string | { path: string }, fields: Record<string, unknown>) => {
            const path = typeof ref === 'string' ? ref : ref.path;
            mock.transactionOperations.push({ kind: 'write', path });
            sets.push([path, fields]);
          },
          delete: (path: string) => {
            mock.transactionOperations.push({ kind: 'write', path });
            deletes.push(path);
          },
        });
        if (attempt === attempts - 1) {
          for (const [path, fields] of writes) mock.update(path, fields);
          for (const [path, fields, options] of sets) {
            mock.set(path, fields);
            if (options) mock.setOptions(path, options);
          }
          for (const path of deletes) mock.delete(path);
        }
      }
      return result;
    },
  }),
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import {
  adjudicateFailedJump, advanceTurn, jumpShip, listUnresolvedJumpFailures, moveShipToLocation,
} from './index';

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data: data.requestId === undefined ? { ...data, requestId: 'test-jump' } : data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

/** #115: a new jump or move carries the vessel revision its console observed (0 unless a case sets one). */
function vesselRequest(data: Record<string, unknown>, uid = 'u1') {
  return request('expectedRevision' in data ? data : { ...data, expectedRevision: 0 }, uid);
}

const data = {
  sessionId: 's1',
  instanceId: 'bridge',
  shipId: 'aegis',
};

function setDockedVoyage(hostShipId = 'aegis') {
  mock.damage = {
    aegis: { damagedSystemIds: [], destroyed: false },
    dione: { damagedSystemIds: [], destroyed: false },
  };
  mock.voyage33Admission = {
    type: 'voyage-admission',
    sessionId: 's1',
    id: VOYAGE_33_ID,
    status: 'admitted',
    crisisId: 'approach-1',
    crisisRevision: 2,
    population: 40_000,
    unrest: 0,
    hostShipId: null,
    commitments: VOYAGE_33_COMMITMENTS,
  };
  mock.admittedVesselIds = [VOYAGE_33_ID];
  mock.voyage33Movement = {
    ...emptyVoyage33MovementState('0000'),
    revision: 11,
    jumpState: {
      lastJumpTurn: 0,
      emergencyJumpUsed: false,
      integrityLockedUntil: '2026-09-06T12:10:07.000Z',
    },
  };
  mock.legacyVoyage33Movement = undefined;
  const maintenance = emptyVoyage33MaintenanceState(hostShipId);
  mock.voyage33Maintenance = {
    ...maintenance,
    dockingRevision: 5,
    population: 26_500,
    unrest: 4,
    cycle: {
      step: 4,
      revision: 8,
      results: { '1': 'Rations were recorded.' },
      charges: ['hydroponics'],
      turn: 1,
      rationBonus: 18,
    },
  };
}

beforeEach(() => {
  mock.role = 'gm';
  mock.owner = 'u1';
  mock.connected = true;
  mock.currentTurn = 1;
  mock.phase = 'active';
  mock.turnPhase = undefined;
  mock.gameOutcome = undefined;
  mock.chartId = 'A';
  mock.chartLocked = true;
  mock.coordinate = '0000';
  mock.coordinates = {};
  mock.navigationRevision = 0;
  mock.fleetPartitionRevision = undefined;
  mock.navigationLogs = {};
  mock.fuel = 4;
  mock.dioneFuel = 8;
  mock.icebreakerFuel = 20;
  mock.icebreakerOre = 0;
  mock.charges = ['jump-drive'];
  mock.dioneCharges = ['jump-drive'];
  mock.icebreakerCharges = ['jump-drive'];
  mock.grantedShipId = 'aegis';
  mock.activeRoleIds = [];
  mock.activeVesselIds = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
  mock.activeConsoleRoleId = undefined;
  mock.jumpStates = {};
  mock.systemHistory = {};
  mock.scoutedCoordinatesByShip = {};
  mock.missionExploredCoordinatesByUid = {};
  mock.pursuitGroups = { 'fleet-1': 2 };
  mock.fleetGroups = [{
    id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    memberUids: ['u1'],
  }];
  mock.players = [{ id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } }];
  mock.upgrades = {};
  mock.damage = {};
  mock.survivors = {};
  mock.unrest = {};
  mock.mutinies = {};
  mock.wolfAttackState = undefined;
  mock.arrivalPressureState = undefined;
  mock.ancientStation = undefined;
  mock.cannibalisations = undefined;
  mock.groupMessages = undefined;
  mock.missionCraftCommitments = {};
  mock.smallShipStates = {};
  mock.voyage33Admission = undefined;
  mock.admittedVesselIds = [];
  mock.voyage33Movement = undefined;
  mock.legacyVoyage33Movement = undefined;
  mock.voyage33Maintenance = undefined;
  mock.missionOpportunityRecord = undefined;
  mock.missionOpportunityRecordPath = undefined;
  mock.partitionOpportunities = [];
  mock.boaChoices = {};
  mock.shuttleDepartures = {};
  mock.shuttleTransitChains = {};
  mock.startedOpportunityIds = [];
  mock.commandReceiptRecord = undefined;
  mock.singlePlayerDemo = undefined;
  mock.jumpFailures = {};
  mock.shuttleFields = undefined;
  mock.pursuitEmergencyWindow = undefined;
  mock.pursuitEmergencyPausedShipIds = undefined;
  mock.transactionRetries = 0;
  mock.firestoreSnapshotShape = false;
  mock.randomInt.mockReset();
  mock.randomInt.mockReturnValue(6);
  mock.randomUUID.mockReset();
  mock.randomUUID.mockReturnValue('jump-event');
  mock.update.mockReset();
  mock.set.mockReset();
  mock.setOptions.mockReset();
  mock.delete.mockReset();
  mock.get.mockImplementation(async (rawRef: unknown) => {
    const path = typeof rawRef === 'string'
      ? rawRef
      : typeof rawRef === 'object' && rawRef !== null && 'path' in rawRef
        ? String((rawRef as { path: unknown }).path)
        : '';
    if (path === 'sessions/s1/jumpFailures') return {
      docs: Object.entries(mock.jumpFailures).map(([id, failure]) => ({
        exists: true, id, data: () => failure, get: (key: string) => failure[key],
      })),
    };
    if (path.startsWith('sessions/s1/jumpFailures/')) {
      const failure = mock.jumpFailures[path.split('/').at(-1) ?? ''];
      return {
        exists: failure !== undefined,
        id: path.split('/').at(-1),
        ref: { path },
        data: () => failure,
        get: (key: string) => failure?.[key],
      };
    }
    if (path.startsWith('sessions/s1/fleetGroupMessages/')) return {
      exists: mock.groupMessages !== undefined, data: () => mock.groupMessages,
      get: (key: string) => mock.groupMessages?.[key],
    };
    if (path.includes('/commandReceipts/')) return {
      exists: mock.commandReceiptRecord !== undefined,
      get: (key: string) => mock.commandReceiptRecord?.[key],
    };
    if (path.startsWith('sessionStartRequests/') ||
        /\/(setupMutationRequests|gmResponsibilityRequests|seatMutationRequests|loyaltyAssignmentRequests)\//.test(path) ||
        /\/events\/(setup-confirm-|gm-responsibility-|start-|seat-claim-|seat-release-|press-availability-)/.test(path) ||
        /\/events\/[^/]+$/.test(path)) {
      return { exists: false, id: path.split('/').at(-1), ref: { path }, data: () => undefined, get: () => undefined };
    }
    if (path === 'sessions/s1/wolfAttackState/current') {
      const fields = mock.wolfAttackState;
      return {
        exists: fields !== undefined,
        data: fields === undefined ? undefined : () => fields,
        get: (key: string) => fields?.[key],
      };
    }
    // The route records a settled-fleet ending explains (#609): absent in these cases, as in a fresh session.
    if (path === 'sessions/s1/serverState/candidates' || path === 'sessions/s1/serverState/nebulaJumps') {
      return { exists: false, id: path.split('/').at(-1), ref: { path }, data: () => undefined, get: () => undefined };
    }
    if (path === 'sessions/s1/serverState/ancientStation') {
      const fields = mock.ancientStation;
      return {
        exists: fields !== undefined, id: 'ancientStation', ref: { path },
        data: () => fields,
        get: (key: string) => fields?.[key],
      };
    }
    if (path === 'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1') {
      const fields = mock.arrivalPressureState;
      return {
        exists: fields !== undefined,
        data: fields === undefined ? undefined : () => fields,
        get: (key: string) => fields?.[key],
      };
    }
    if (path === 'sessions/s1/missionOpportunities') return {
      docs: mock.partitionOpportunities.map(record => ({
        exists: true, id: record.id, data: () => record,
      })),
    };
    if (path.startsWith('sessions/s1/boaMissionReclamationChoices/')) {
      const fields = mock.boaChoices[path];
      return { exists: fields !== undefined, id: path.split('/').at(-1), ref: { path }, data: () => fields,
        get: (key: string) => fields?.[key] };
    }
    if (path === 'sessions/s1/missionStartSnapshots') return {
      docs: mock.startedOpportunityIds.map(id => ({ exists: true, id })),
    };
    if (path.startsWith('sessions/s1/missionStartSnapshots/')) {
      const id = path.split('/').at(-1)!;
      return { exists: mock.startedOpportunityIds.includes(id), id, data: () => undefined, get: () => undefined };
    }
    const shuttleDepartureMatch = path.match(/^sessions\/s1\/shuttleDepartures\/([^/]+)$/);
    if (shuttleDepartureMatch) {
      const fields = mock.shuttleDepartures[shuttleDepartureMatch[1]!];
      return { exists: fields !== undefined, id: shuttleDepartureMatch[1], ref: { path }, data: () => fields,
        get: (key: string) => fields?.[key] };
    }
    const shuttleChainMatch = path.match(/^sessions\/s1\/shuttleTransitChains\/([^/]+)$/);
    if (shuttleChainMatch) {
      const fields = mock.shuttleTransitChains[shuttleChainMatch[1]!];
      return { exists: fields !== undefined, id: shuttleChainMatch[1], ref: { path }, data: () => fields,
        get: (key: string) => fields?.[key] };
    }
    if (path.startsWith('sessions/s1/missionOpportunities/')) {
      const record = mock.missionOpportunityRecordPath === undefined ||
        mock.missionOpportunityRecordPath === path
        ? mock.missionOpportunityRecord
        : undefined;
      return {
        exists: record !== undefined,
        data: () => record,
        get: (key: string) => record?.[key],
      };
    }
    if (path === 'sessions/s1/fleetGroups') {
      return { docs: mock.fleetGroups.map((group) => mock.firestoreSnapshotShape
        ? mock.firestoreLikeSnapshot(group.id, `${path}/${group.id}`, group)
        : {
          exists: true, id: group.id, ref: { path: `${path}/${group.id}` },
          data: () => group, get: (key: string) => group[key as keyof typeof group],
        }) };
    }
    if (path === 'sessions/s1/players') {
      return { docs: mock.players.map((entry) => mock.firestoreSnapshotShape
        ? mock.firestoreLikeSnapshot(entry.id, `${path}/${entry.id}`, entry.fields)
        : {
          exists: true, id: entry.id, ref: { path: `${path}/${entry.id}` },
          data: () => entry.fields, get: (key: string) => entry.fields[key],
        }) };
    }
    if (path === 'sessions/s1/gmInstances') {
      return { docs: [{ id: 'bridge' }] };
    }
    const protectedPursuitWindow = mock.pursuitEmergencyWindow;
    const memberPursuitWindow = protectedPursuitWindow &&
      Object.hasOwn(protectedPursuitWindow, 'navigationRevision') &&
      Object.hasOwn(protectedPursuitWindow, 'groupIds')
      ? {
        type: protectedPursuitWindow.type,
        status: protectedPursuitWindow.status,
        cycle: protectedPursuitWindow.cycle,
        openedAt: protectedPursuitWindow.openedAt,
      }
      : protectedPursuitWindow;
    const fields: Record<string, unknown> = path.includes('/players/')
      ? {
        role: mock.role, connected: mock.connected, activeConsoleRoleId: mock.activeConsoleRoleId,
        fleetGroupId: 'fleet-1',
      }
      : path.includes('/private/shipConsoleWriteGrant')
        ? {
          type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: mock.owner,
          shipId: mock.grantedShipId, grantedAt: new Date(),
        }
      : path.includes('/gmInstances/')
        ? { uid: mock.owner, connected: mock.connected, lastSeenAt: new Date() }
        : {
          phase: mock.phase,
          ...(mock.singlePlayerDemo ? { singlePlayerDemo: mock.singlePlayerDemo } : {}),
          ...(mock.gameOutcome ? { gameOutcome: mock.gameOutcome } : {}),
          ...(memberPursuitWindow ? { pursuitEmergencyWindow: memberPursuitWindow } : {}),
          ...(mock.pursuitEmergencyPausedShipIds
            ? { pursuitEmergencyPausedShipIds: mock.pursuitEmergencyPausedShipIds } : {}),
          missionCraftCommitments: mock.missionCraftCommitments,
          smallShipStates: mock.smallShipStates,
          voyage33Admission: mock.voyage33Admission,
          admittedVesselIds: mock.admittedVesselIds,
          ...(mock.legacyVoyage33Movement === undefined
            ? {} : { voyage33Movement: mock.legacyVoyage33Movement }),
          voyage33Maintenance: mock.voyage33Maintenance,
          activeRoleIds: mock.activeRoleIds,
          activeVesselIds: mock.activeVesselIds,
          currentTurn: mock.currentTurn,
          fleetPartitionRevision: mock.fleetPartitionRevision,
          turnPhase: mock.turnPhase ?? {
            turn: mock.currentTurn,
            teamPhaseEndsAt: '2026-09-06T12:05:00.000Z',
            openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
            airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
          },
          chartId: mock.chartId,
          chartSelectionLocked: mock.chartLocked,
          capybaraEnabled: true,
          dioneEnabled: true,
          shipGalacticCoordinates: {
            aegis: mock.coordinate,
            dione: '0000',
            icebreaker: '0000',
            capybara: '0000',
            shepherd: '0000',
            quellon: '0000',
            'refinery-124': '0000',
            ...mock.coordinates,
          },
          shipNavigationLogs: {
            aegis: [], dione: [], icebreaker: [], capybara: [], shepherd: [], quellon: [], 'refinery-124': [],
            ...mock.navigationLogs,
          },
          shipUnrest: mock.unrest,
          shipMutinies: mock.mutinies,
          ...(mock.cannibalisations === undefined ? {} : { shipActionClosures: mock.cannibalisations }),
          shipResources: {
            aegis: { ore: 0, fuel: mock.fuel, food: 8, water: 6, materials: 1, securityTeams: 9 },
            dione: { ore: 0, fuel: mock.dioneFuel, food: 8, water: 6, materials: 1, securityTeams: 9 },
            icebreaker: { ore: mock.icebreakerOre, fuel: mock.icebreakerFuel, food: 11, water: 9, materials: 3, securityTeams: 2 },
          },
          shipSurvivors: mock.survivors,
          shipDamage: mock.damage,
          shipUpgrades: mock.upgrades,
          shipJumpStates: mock.jumpStates,
          systemHistory: mock.systemHistory,
          scoutedCoordinatesByShip: mock.scoutedCoordinatesByShip,
          pursuitGroups: mock.pursuitGroups,
          ...mock.shuttleFields,
          maintenanceCycles: {
            aegis: { turn: mock.currentTurn, charges: mock.charges, results: {} },
            dione: { turn: mock.currentTurn, charges: mock.dioneCharges, results: {} },
            icebreaker: { turn: mock.currentTurn, charges: mock.icebreakerCharges, results: {} },
          },
    };
    if (path === 'sessions/s1/serverState/navigation') {
      const protectedFields: Record<string, unknown> = {
        ...fields,
        ...(protectedPursuitWindow ? { pursuitEmergencyWindow: protectedPursuitWindow } : {}),
        revision: mock.navigationRevision,
        missionExploredCoordinatesByUid: mock.missionExploredCoordinatesByUid,
      };
      return {
        exists: true, id: 'navigation', ref: { path },
        data: () => protectedFields,
        get: (key: string) => protectedFields[key],
      };
    }
    if (path === 'sessions/s1/serverState/voyage33Movement') {
      const record: Record<string, unknown> | undefined = mock.voyage33Movement === undefined
        ? undefined : { movementState: mock.voyage33Movement };
      return {
        exists: record !== undefined,
        id: 'voyage33Movement',
        ref: { path },
        data: () => record,
        get: (key: string) => record?.[key],
      };
    }
    const pathId = path.split('/').at(-1) ?? '';
    return {
      exists: true,
      id: pathId,
      ref: { path },
      data: () => fields,
      get: (key: string) => fields[key],
    };
  });
  mock.transactionOperations = [];
});

afterEach(() => {
  vi.useRealTimers();
});

it('rejects malformed coordinates before reading or changing any authoritative state', async () => {
  mock.get.mockClear();
  for (const destination of [undefined, null, 5143, '', '513', '51430', '51a3', '51 3', '５１４３']) {
    await expect(jumpShip.run(vesselRequest({ ...data, destination }))).rejects.toMatchObject({
      code: 'invalid-argument',
    });
  }
  expect(mock.get).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.randomUUID).not.toHaveBeenCalled();
});

it('denies Demo jumps before replay or stale handling and leaves all state unchanged', async () => {
  const replayRequest = {
    ...data,
    requestId: 'demo-jump-replay',
    destination: '5143',
  };
  const committed = await jumpShip.run(vesselRequest(replayRequest));
  expect(committed).toMatchObject({ status: 'jumped', destination: '5143' });
  const receipt = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/commandReceipts/demo-jump-replay')?.[1];
  expect(receipt).toBeDefined();

  mock.singlePlayerDemo = { status: 'active', finalCycle: 1 };
  mock.commandReceiptRecord = receipt as Record<string, unknown>;
  mock.update.mockClear();
  mock.set.mockClear();
  mock.randomInt.mockClear();
  mock.randomUUID.mockClear();

  await expect(jumpShip.run(vesselRequest(replayRequest))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/jumps are unavailable in demo mode/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.randomUUID).not.toHaveBeenCalled();

  mock.commandReceiptRecord = undefined;
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(jumpShip.run(vesselRequest({
    ...data,
    requestId: 'demo-jump-stale',
    destination: '5143',
    expectedRevision: 99,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/jumps are unavailable in demo mode/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('refuses a non-member as unauthorized before the Demo refusal can reveal the session mode', async () => {
  mock.singlePlayerDemo = { status: 'active', finalCycle: 1 };
  const base = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (ref: unknown) => {
    const path = typeof ref === 'string' ? ref : String((ref as { path?: unknown }).path ?? '');
    if (path === 'sessions/s1/players/outsider') {
      return { exists: false, id: 'outsider', ref: { path }, get: () => undefined, data: () => undefined };
    }
    return base(ref);
  });

  for (const [name, callable] of [['jumpShip', jumpShip], ['moveShipToLocation', moveShipToLocation]] as const) {
    await expect(callable.run(request({
      ...data, requestId: `outsider-${name}`, destination: '5143',
    }, 'outsider')), name).rejects.toMatchObject({
      code: 'permission-denied',
      message: 'Join the session first.',
    });
  }
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies direct map relocation in Demo without changing location or navigation records', async () => {
  mock.singlePlayerDemo = { status: 'active', finalCycle: 1 };

  await expect(moveShipToLocation.run(vesselRequest({
    ...data,
    requestId: 'demo-map-relocation',
    destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/jumps are unavailable in demo mode/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #481 (batch A risk review 4, N1): coverage for existing code. The Demo
// refusal runs in authorize, before the receipt, so even an exact retry of a
// stored map move is refused rather than replayed.
it('denies a Demo replay of a stored map move without writing anything', async () => {
  const replayRequest = { ...data, requestId: 'demo-map-move-replay', destination: '1413' };
  await expect(moveShipToLocation.run(vesselRequest(replayRequest))).resolves.toMatchObject({ destination: '1413' });
  const receipt = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/commandReceipts/demo-map-move-replay')?.[1];
  expect(receipt).toBeDefined();

  mock.singlePlayerDemo = { status: 'active', finalCycle: 1 };
  mock.commandReceiptRecord = receipt as Record<string, unknown>;
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(moveShipToLocation.run(vesselRequest(replayRequest))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/jumps are unavailable in demo mode/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #481 (batch A risk review 4, N2): coverage for existing code. In jumpShip's
// authorize, crew authority comes before the Demo refusal, so a facilitator
// without this ship's write grant hears the grant refusal, not the Demo mode.
it('refuses a facilitator without this ship\'s write grant before the Demo refusal', async () => {
  mock.singlePlayerDemo = { status: 'active', finalCycle: 1 };
  mock.grantedShipId = 'dione';

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'demo-jump-no-grant', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'permission-denied',
    message: 'Select this ship for GM write access first.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('returns an explicit Cycle 1 Demo completion without advancing the session', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:10:00.000Z'));
  mock.currentTurn = 1;
  mock.activeVesselIds = ['aegis', 'shepherd'];
  mock.activeRoleIds = ['admiral', 'shepherd-captain'];
  mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 1 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
  ];
  mock.singlePlayerDemo = { status: 'active', finalCycle: 1 };
  const requestData = {
    sessionId: 's1',
    instanceId: 'bridge',
    requestId: 'demo-cycle-one-complete',
    expectedTurn: 1,
    overridePhaseTimer: true,
  };

  const result = await advanceTurn.run(request(requestData));

  expect(result).toMatchObject({
    status: 'complete',
    mode: 'demo',
    currentTurn: 1,
    finalCycle: 1,
    title: 'Demo complete',
  });
  const sessionUpdate = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
  expect(sessionUpdate).toMatchObject({
    singlePlayerDemo: expect.objectContaining({ status: 'complete', finalCycle: 1 }),
  });
  expect(sessionUpdate).not.toHaveProperty('currentTurn');
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/events/turn-advanced-'))).toBe(false);

  mock.singlePlayerDemo = { status: 'complete', finalCycle: 1 };
  mock.commandReceiptRecord = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/commandReceipts/demo-cycle-one-complete')?.[1];
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(advanceTurn.run(request(requestData))).resolves.toEqual(result);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.commandReceiptRecord = undefined;
  await expect(advanceTurn.run(request({
    ...requestData,
    requestId: 'demo-cycle-one-complete-retry',
  }))).resolves.toMatchObject({ status: 'complete', currentTurn: 1 });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/commandReceipts/demo-cycle-one-complete-retry',
    expect.objectContaining({ result: expect.objectContaining({ status: 'complete', mode: 'demo' }) }),
  );
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/events/turn-advanced-'))).toBe(false);
});

it.each([
  ['declared', { status: 'declared', airspaceLocked: true, parkingReleaseCondition: 'normal-movement-reopened' }],
  ['legacy', { status: 'declared', airspaceLocked: true }],
  ['malformed', { status: 7, airspaceLocked: 'unknown' }],
])('blocks jump and movement from a lifted phase with %s Wolf attack state', async (_label, attackState) => {
  mock.wolfAttackState = attackState;

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: `blocked-jump-${_label}`, destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/Wolf attack is resolving automatically; normal movement remains blocked until server resolution/i),
  });
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: `blocked-move-${_label}`, destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/Wolf attack is resolving automatically; normal movement remains blocked until server resolution/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies destroyed ships before movement or jump can change navigation state', async () => {
  mock.damage = { aegis: { damagedSystemIds: ['reactor'], destroyed: true } };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'destroyed-jump', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/destroyed ships cannot move or jump/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'destroyed-move', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/destroyed ships cannot move or jump/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
});

// C5.3: this fixture is a base roster with Capybara enabled (no expansion
// ship in activeVesselIds), so the same-name expansion Capybara has no jump
// legality, payment or group movement here.
it('refuses to jump or move the expansion Capybara in a base session, without writes', async () => {
  mock.grantedShipId = 'capybara';
  for (const [callable, requestId] of [[jumpShip, 'base-capybara-jump'], [moveShipToLocation, 'base-capybara-move']] as const) {
    await expect(callable.run(request({
      ...data, shipId: 'capybara', requestId, destination: '5143',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/not active in this session/i),
    });
  }
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('adjusts protected pursuit from the server chart depth through facilitator movement and ship jumps', async () => {
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'pursuit-move', destination: '5143',
  }))).resolves.toMatchObject({ destination: '5143' });
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/navigation',
    expect.objectContaining({ pursuitGroups: { 'fleet-1': 1 } }),
  );
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    pursuitGroups: 'delete-field',
  }));

  mock.coordinate = '0000';
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'pursuit-jump', destination: '5143',
  }))).resolves.toMatchObject({ status: 'jumped', destination: '5143' });
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/navigation',
    expect.objectContaining({ pursuitGroups: { 'fleet-1': 1 } }),
  );
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    pursuitGroups: 'delete-field',
  }));
});

// Table parity C1: the jump's pursuit receipt is kept in the protected navigation
// authority and reaches the jumping part's members. The member field never lands on the
// GM projection document, which carries the facilitator's own copy as
// `pursuitPartReceipts` (#620).
it('keeps the jump\'s pursuit receipt server-side and gives it to the part\'s own members', async () => {
  mock.coordinate = '0000';
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'pursuit-receipt-jump', destination: '5143',
  }))).resolves.toMatchObject({ status: 'jumped', destination: '5143' });
  const receipt = { cause: 'jump', scoreBefore: 2, scoreAfter: 1, distanceBefore: 0, distanceAfter: 1, cycleRise: 0 };
  expect(mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1])
    .toMatchObject({ pursuitGroupChanges: { 'fleet-1': receipt } });
  expect(mock.set.mock.calls.find(([path]) => path === 'sessions/s1/playerDiscoveries/u1')?.[1])
    .toMatchObject({ pursuitValue: 1, pursuitChange: receipt });
  for (const [path, fields] of mock.set.mock.calls) {
    if (String(path).includes('gmDiscovery')) expect(JSON.stringify(fields)).not.toContain('pursuitGroupChanges');
  }
});

// #620 (table parity C1, facilitator side): the facilitator sees each part's
// last pursuit recalculation, so the GM projection carries every part's receipt
// under its own field; no member projection gains anything.
it('gives the facilitator\'s projection each part\'s pursuit receipt', async () => {
  mock.coordinate = '0000';
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'pursuit-receipt-gm', destination: '5143',
  }))).resolves.toMatchObject({ status: 'jumped', destination: '5143' });
  const receipt = { cause: 'jump', scoreBefore: 2, scoreAfter: 1, distanceBefore: 0, distanceAfter: 1, cycleRise: 0 };
  expect(mock.set.mock.calls.find(([path]) => path === 'sessions/s1/gmDiscovery/current')?.[1])
    .toMatchObject({ pursuitPartReceipts: { 'fleet-1': receipt } });
  expect(mock.setOptions).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', expect.objectContaining({
    mergeFields: expect.arrayContaining(['pursuitPartReceipts']),
  }));
  const member = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/playerDiscoveries/u1')?.[1];
  expect(JSON.stringify(member)).not.toContain('pursuitPartReceipts');
});

it.each(['move', 'jump'] as const)('keeps immutable mission reward knowledge after %s and does not grant it to another UID', async transition => {
  mock.missionExploredCoordinatesByUid = { u1: ['6798'], parkedParticipant: ['1413'] };
  mock.fleetGroups[0]!.memberUids = ['u1', 'u2'];
  mock.players = [
    { id: 'u1', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' } },
  ];
  const reply = transition === 'move'
    ? moveShipToLocation.run(vesselRequest({ ...data, destination: '5143' }))
    : jumpShip.run(vesselRequest({ ...data, destination: '5143' }));
  await expect(reply).resolves.toMatchObject({ destination: '5143' });
  expect(mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1])
    .toMatchObject({ missionExploredCoordinatesByUid: mock.missionExploredCoordinatesByUid });
  const owner = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/playerDiscoveries/u1')?.[1];
  const other = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/playerDiscoveries/u2')?.[1];
  expect(owner?.knownCoordinates).toContain('6798');
  expect(other?.knownCoordinates).not.toContain('6798');
  expect(JSON.stringify(other)).not.toContain('parkedParticipant');
});

it.each(['move', 'jump'] as const)(
  'preserves the receiving ship scout reveal after %s without serializing it to another ship',
  async (transition) => {
    // This is the persisted navigation state immediately after the server has
    // resolved a scout request for Aegis.
    mock.scoutedCoordinatesByShip = { aegis: ['6798'] };
    mock.fleetGroups = [{
      id: 'fleet-1',
      vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
      memberUids: ['u1', 'u2'],
    }];
    mock.players = [
      { id: 'u1', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' } },
    ];

    const transitionCall = transition === 'move'
      ? moveShipToLocation.run(vesselRequest({ ...data, requestId: 'scout-then-move', destination: '5143' }))
      : jumpShip.run(vesselRequest({ ...data, requestId: 'scout-then-jump', destination: '5143' }));
    await expect(transitionCall).resolves.toMatchObject({ destination: '5143' });

    const navigationWrite = mock.set.mock.calls.find(([path]) =>
      path === 'sessions/s1/serverState/navigation')?.[1];
    expect(navigationWrite?.scoutedCoordinatesByShip).toEqual({ aegis: ['6798'] });

    const aegisProjection = mock.set.mock.calls.find(([path]) =>
      path === 'sessions/s1/playerDiscoveries/u1')?.[1];
    expect(aegisProjection).toMatchObject({
      shipId: 'aegis',
      knownCoordinates: expect.arrayContaining(['6798']),
    });

    const dioneProjection = mock.set.mock.calls.find(([path]) =>
      path === 'sessions/s1/playerDiscoveries/u2')?.[1];
    expect(dioneProjection).toMatchObject({ shipId: 'dione' });
    expect(dioneProjection?.knownCoordinates).not.toContain('6798');
    expect(JSON.stringify(dioneProjection)).not.toContain('6798');
  },
);

it('persists a candidate arrival while keeping it out of another ship projection', async () => {
  mock.fleetGroups = [{
    id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'refinery-124'],
    memberUids: ['u1', 'u2'],
  }, {
    id: 'fleet-2', vesselIds: ['quellon'], memberUids: ['u3'],
  }];
  mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 4 };
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' } },
    { id: 'u3', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-captain' } },
  ];
  mock.transactionRetries = 1;
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'candidate-arrival', destination: '6798',
  }))).resolves.toMatchObject({ destination: '6798' });

  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/navigation',
    expect.objectContaining({
      systemHistory: expect.objectContaining({
        aegis: expect.objectContaining({
          '6798': expect.objectContaining({
            candidateDiscovery: expect.objectContaining({
              code: 'N', title: 'Ancient Jump Ring', source: 'arrival',
            }),
          }),
        }),
      }),
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/playerDiscoveries/u2',
    expect.objectContaining({
      groupId: 'fleet-1',
      candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/playerDiscoveries/u1',
    expect.not.objectContaining({ candidateReveals: expect.anything() }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/playerDiscoveries/u3',
    expect.objectContaining({ groupId: 'fleet-2', candidateReveals: [] }),
  );
  const candidateProjection = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/playerDiscoveries/u2')?.[1];
  expect(candidateProjection?.candidateReveals).toEqual([
    { code: 'N', title: 'Ancient Jump Ring' },
  ]);
  expect(Object.keys(candidateProjection?.candidateReveals?.[0] ?? {}).sort()).toEqual(['code', 'title']);
  expect(JSON.stringify(candidateProjection?.candidateReveals)).not.toMatch(/organiser|summary|bonus|6798/);

  const receipt = mock.set.mock.calls.find(([path]) => path.includes('/commandReceipts/'))?.[1];
  expect(receipt).toBeDefined();
  mock.commandReceiptRecord = { fingerprint: receipt?.fingerprint, result: receipt?.result };
  mock.set.mockClear();
  mock.update.mockClear();
  await moveShipToLocation.run(vesselRequest({ ...data, requestId: 'candidate-arrival', destination: '6798' }));
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['unlocked chart', 'unlocked-chart', 'A', false],
  ['missing chart', 'missing-chart', undefined, true],
  ['invalid chart', 'invalid-chart', 'D', true],
])('rejects candidate arrival with %s before any write', async (_label, requestId, chartId, chartLocked) => {
  mock.chartId = chartId as string;
  mock.chartLocked = chartLocked;
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: `candidate-${requestId}`, destination: '6798',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/locked organiser chart is unavailable/i),
  });
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: `candidate-jump-${requestId}`, destination: '6798',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/locked organiser chart is unavailable/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('creates one group-scoped mission opportunity on first arrival and exposes its stable identity', async () => {
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'mission-first-arrival', destination: '1413',
  }))).resolves.toMatchObject({
    destination: '1413',
    missionOpportunityId: 'arrival-fleet-1-A-1413',
  });

  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-1413',
    expect.objectContaining({
      type: 'mission-opportunity', status: 'available', sessionId: 's1',
      id: 'arrival-fleet-1-A-1413', groupId: 'fleet-1', chart: 'A',
      coordinate: '1413', siteCode: 'A', sourceShipId: 'aegis',
      sourceTransitionId: 'navigation-mission-first-arrival', sourceCycle: 1,
    }),
  );
});

// #620 risk review 7 (coordinator ruling): a merged lineage gets exactly what an
// unsplit fleet would, so a site any part of its lineage started opens no second
// arrival (J and K: none in a cycle the lineage already attempted it).
describe('a merged fleet arriving where its lineage already played (#620, D7-S2)', () => {
  it('opens no arrival at a site a part absorbed into the group already started', async () => {
    mock.fleetGroups[0] = { ...mock.fleetGroups[0]!, mergedGroupIds: ['fleet-2'] };
    mock.startedOpportunityIds = ['arrival-fleet-2-A-1413'];
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId: 'lineage-played-arrival', destination: '1413',
    }))).resolves.not.toHaveProperty('missionOpportunityId');
    expect(mock.set.mock.calls.some(([path]) =>
      String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
  });

  it('opens no Unstable Star arrival in a cycle an absorbed part already attempted it', async () => {
    mock.currentTurn = 2;
    mock.fleetGroups[0] = { ...mock.fleetGroups[0]!, mergedGroupIds: ['fleet-2'] };
    mock.startedOpportunityIds = ['arrival-fleet-2-A-8378-cycle-2'];
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId: 'lineage-played-star', destination: '8378',
    }))).resolves.not.toHaveProperty('missionOpportunityId');
    expect(mock.set.mock.calls.some(([path]) =>
      String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
  });

  it('opens an Unstable Star arrival when the absorbed part attempted it only in an earlier cycle', async () => {
    mock.currentTurn = 2;
    mock.fleetGroups[0] = { ...mock.fleetGroups[0]!, mergedGroupIds: ['fleet-2'] };
    mock.startedOpportunityIds = ['arrival-fleet-2-A-8378-cycle-1'];
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId: 'lineage-earlier-star', destination: '8378',
    }))).resolves.toMatchObject({ missionOpportunityId: 'arrival-fleet-1-A-8378-cycle-2' });
  });
});

// #620 polish (D7P-N1): the writer reads what a part inherited when it split off,
// and an inherited Unstable Star attempt closes only its own cycle.
describe('a split-off part arriving where its parent fleet already played (#620, D7R-N1)', () => {
  it('opens no arrival at a site the parent fleet had started', async () => {
    mock.fleetGroups[0] = { ...mock.fleetGroups[0]!, inheritedMissionStartIds: ['arrival-fleet-2-A-1413'] };
    mock.startedOpportunityIds = ['arrival-fleet-2-A-1413'];
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId: 'inherited-played-arrival', destination: '1413',
    }))).resolves.not.toHaveProperty('missionOpportunityId');
  });

  it('opens no Unstable Star arrival in the cycle the parent fleet attempted it', async () => {
    mock.currentTurn = 2;
    mock.fleetGroups[0] = { ...mock.fleetGroups[0]!, inheritedMissionStartIds: ['arrival-fleet-2-A-8378-cycle-2'] };
    mock.startedOpportunityIds = ['arrival-fleet-2-A-8378-cycle-2'];
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId: 'inherited-star-same-cycle', destination: '8378',
    }))).resolves.not.toHaveProperty('missionOpportunityId');
  });

  it('opens an Unstable Star arrival in the cycle after the parent fleet attempted it', async () => {
    mock.currentTurn = 2;
    mock.fleetGroups[0] = { ...mock.fleetGroups[0]!, inheritedMissionStartIds: ['arrival-fleet-2-A-8378-cycle-1'] };
    mock.startedOpportunityIds = ['arrival-fleet-2-A-8378-cycle-1'];
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId: 'inherited-star-next-cycle', destination: '8378',
    }))).resolves.toMatchObject({ missionOpportunityId: 'arrival-fleet-1-A-8378-cycle-2' });
  });
});

it('commits one mission, attack, and discovery when Firestore retries an arrival transaction', async () => {
  mock.transactionRetries = 1;

  const command = { ...data, requestId: 'retry-arrival-effects', destination: '5143' };
  const result = await moveShipToLocation.run(vesselRequest(command));
  expect(result).toMatchObject({
    destination: '5143',
    missionOpportunityId: 'arrival-fleet-1-A-5143',
  });

  expect(mock.set.mock.calls.filter(([path]) =>
    path === 'sessions/s1/missionOpportunities/arrival-fleet-1-A-5143')).toHaveLength(1);
  expect(mock.set.mock.calls.filter(([path]) =>
    path === 'sessions/s1/wolfAttackPressure/arrival-navigation-retry-arrival-effects'))
    .toHaveLength(1);
  expect(mock.set.mock.calls.filter(([path]) =>
    path === 'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1')).toHaveLength(1);
  expect(mock.set.mock.calls.filter(([path]) =>
    path === 'sessions/s1/serverState/navigation')).toHaveLength(1);

  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/navigation',
    expect.objectContaining({
      shipNavigationLogs: expect.objectContaining({
        aegis: [expect.objectContaining({
          id: 'navigation-retry-arrival-effects-0',
          destination: '5143',
        })],
      }),
      systemHistory: {
        aegis: {
          '5143': expect.objectContaining({
            discovery: {
              id: 'navigation-retry-arrival-effects-0',
              occurredAt: expect.any(String),
            },
            attempts: [],
            hazards: [],
            rewards: [],
            clearedThreats: [],
            candidateProgress: [],
          }),
        },
      },
    }),
  );

  mock.commandReceiptRecord = {
    fingerprint: {
      action: 'move-ship', sessionId: 's1', requestId: 'retry-arrival-effects', actorUid: 'u1',
      instanceId: 'bridge', expectedRevision: null,
      payload: { shipId: 'aegis', destination: '5143' },
    },
    result,
  };
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(moveShipToLocation.run(request(command))).resolves.toEqual(result);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('creates the same first-arrival opportunity through an authoritative ship jump', async () => {
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'mission-jump-arrival', destination: '1413',
  }))).resolves.toMatchObject({
    status: 'jumped',
    destination: '1413',
    missionOpportunityId: 'arrival-fleet-1-A-1413',
  });

  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-1413',
    expect.objectContaining({
      type: 'mission-opportunity', status: 'available', sessionId: 's1',
      id: 'arrival-fleet-1-A-1413', groupId: 'fleet-1', chart: 'A',
      coordinate: '1413', siteCode: 'A', sourceShipId: 'aegis',
      sourceTransitionId: 'jump-mission-jump-arrival', sourceCycle: 1,
    }),
  );
});

it('opens a mission opportunity on a jump that supersedes an unresolved failed jump, reading before writing', async () => {
  // Regression for #561: superseding the earlier failure wrote before the mission
  // opportunity read, which native Firestore refuses, so the jump failed as internal.
  mock.jumpStates = { aegis: { lastFailureRequestId: 'not-charged-failure' } };
  mock.jumpFailures = {
    'not-charged-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: false,
      requestId: 'not-charged-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'not-charged', failureRevision: 0, currentTurn: 1,
    },
  };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'mission-jump-after-failure', destination: '1413',
  }))).resolves.toMatchObject({
    status: 'jumped',
    destination: '1413',
    missionOpportunityId: 'arrival-fleet-1-A-1413',
  });

  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-1413',
    expect.objectContaining({
      status: 'available', groupId: 'fleet-1', coordinate: '1413', sourceShipId: 'aegis',
      sourceTransitionId: 'jump-mission-jump-after-failure',
    }),
  );
  expect(mock.update).toHaveBeenCalledWith('sessions/s1/jumpFailures/not-charged-failure', expect.objectContaining({
    status: 'resolved', resolution: 'superseded-by-new-attempt',
  }));
});

it('does not create another opportunity for a system already reached by the group', async () => {
  mock.systemHistory = {
    dione: {
      '1413': {
        coordinate: '1413',
        discovery: { id: 'navigation-prior-0', occurredAt: '2026-09-21T00:00:00.000Z' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'mission-repeat-arrival', destination: '1413',
  }))).resolves.not.toHaveProperty('missionOpportunityId');
  expect(mock.set.mock.calls.some(([path]) =>
    String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
});

it('creates an Unstable Star opportunity again in a later cycle without duplicating that cycle', async () => {
  mock.currentTurn = 2;
  mock.systemHistory = {
    dione: {
      '8378': {
        coordinate: '8378',
        discovery: { id: 'navigation-prior-star', occurredAt: '2026-09-21T00:00:00.000Z' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'unstable-star-cycle-2', destination: '8378',
  }))).resolves.toMatchObject({
    missionOpportunityId: 'arrival-fleet-1-A-8378-cycle-2',
  });
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-8378-cycle-2',
    expect.objectContaining({ siteCode: 'J', sourceCycle: 2 }),
  );

  mock.set.mockClear();
  mock.update.mockClear();
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-8378-cycle-2', groupId: 'fleet-1', chart: 'A',
    coordinate: '8378', siteCode: 'J', sourceShipId: 'dione',
    sourceTransitionId: 'navigation-first-star-arrival', sourceCycle: 2,
  };
  mock.missionOpportunityRecordPath =
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-8378-cycle-2';
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'unstable-star-cycle-2-retry', destination: '8378',
  }))).resolves.not.toHaveProperty('missionOpportunityId');
  expect(mock.set.mock.calls.some(([path]) =>
    String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
});

it('does not duplicate a legacy Unstable Star opportunity during its deployment cycle', async () => {
  mock.currentTurn = 2;
  mock.systemHistory = {
    dione: {
      '8378': {
        coordinate: '8378',
        discovery: { id: 'navigation-prior-star', occurredAt: '2026-09-21T00:00:00.000Z' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-8378', groupId: 'fleet-1', chart: 'A',
    coordinate: '8378', siteCode: 'J', sourceShipId: 'dione',
    sourceTransitionId: 'navigation-pre-upgrade-arrival', sourceCycle: 2,
  };
  mock.missionOpportunityRecordPath =
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-8378';

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'unstable-star-upgrade-cycle-retry', destination: '8378',
  }))).resolves.not.toHaveProperty('missionOpportunityId');
  expect(mock.set.mock.calls.some(([path]) =>
    String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
});

it('allows a new-cycle Unstable Star opportunity after a valid older legacy record', async () => {
  mock.currentTurn = 3;
  mock.systemHistory = {
    dione: {
      '8378': {
        coordinate: '8378',
        discovery: { id: 'navigation-prior-star', occurredAt: '2026-09-21T00:00:00.000Z' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-8378', groupId: 'fleet-1', chart: 'A',
    coordinate: '8378', siteCode: 'J', sourceShipId: 'dione',
    sourceTransitionId: 'navigation-pre-upgrade-arrival', sourceCycle: 2,
  };
  mock.missionOpportunityRecordPath =
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-8378';

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'unstable-star-after-upgrade', destination: '8378',
  }))).resolves.toMatchObject({
    missionOpportunityId: 'arrival-fleet-1-A-8378-cycle-3',
  });
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-8378-cycle-3',
    expect.objectContaining({ siteCode: 'J', sourceCycle: 3 }),
  );
});

it('fails closed before movement writes when a legacy Unstable Star opportunity is malformed', async () => {
  mock.currentTurn = 2;
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-8378', groupId: 'fleet-1', chart: 'A',
    coordinate: '8378', siteCode: 'J', sourceShipId: 'dione',
    sourceTransitionId: 'forged-transition', sourceCycle: 2,
  };
  mock.missionOpportunityRecordPath =
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-8378';

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'unstable-star-malformed-legacy', destination: '8378',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'malformed-input' },
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('creates one cycle-scoped Wolf Supply Outpost opportunity without exposing secret difficulty', async () => {
  mock.currentTurn = 2;
  mock.systemHistory = {
    dione: {
      '6943': {
        coordinate: '6943',
        discovery: { id: 'navigation-prior-outpost', occurredAt: '2026-09-21T00:00:00.000Z' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };

  const reply = await moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'wolf-outpost-cycle-2', destination: '6943',
  }));
  expect(reply).toMatchObject({
    missionOpportunityId: 'arrival-fleet-1-A-6943-cycle-2',
  });
  expect(JSON.stringify(reply)).not.toMatch(/difficulty|secret|multiplier/i);
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-6943-cycle-2',
    expect.objectContaining({
      siteCode: 'K', sourceCycle: 2,
      id: 'arrival-fleet-1-A-6943-cycle-2',
    }),
  );
});

it('does not duplicate a legacy Wolf Supply Outpost opportunity during its deployment cycle', async () => {
  mock.currentTurn = 2;
  mock.systemHistory = {
    dione: {
      '6943': {
        coordinate: '6943',
        discovery: { id: 'navigation-prior-outpost', occurredAt: '2026-09-21T00:00:00.000Z' },
        attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-6943', groupId: 'fleet-1', chart: 'A',
    coordinate: '6943', siteCode: 'K', sourceShipId: 'dione',
    sourceTransitionId: 'navigation-pre-upgrade-outpost', sourceCycle: 2,
  };
  mock.missionOpportunityRecordPath =
    'sessions/s1/missionOpportunities/arrival-fleet-1-A-6943';

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'wolf-outpost-upgrade-cycle-retry', destination: '6943',
  }))).resolves.not.toHaveProperty('missionOpportunityId');
  expect(mock.set.mock.calls.some(([path]) =>
    String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
});

it('does not reopen a previously created opportunity when legacy history is incomplete', async () => {
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-1413', groupId: 'fleet-1', chart: 'A',
    coordinate: '1413', siteCode: 'A', sourceShipId: 'dione',
    sourceTransitionId: 'navigation-original-arrival', sourceCycle: 0,
    createdAt: 'server-time',
  };

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'mission-existing-opportunity', destination: '1413',
  }))).resolves.not.toHaveProperty('missionOpportunityId');
  expect(mock.set.mock.calls.some(([path]) =>
    String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
});

it('fails closed without navigation writes when a stored opportunity is malformed', async () => {
  mock.missionOpportunityRecord = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-1413', groupId: 'fleet-2', chart: 'A',
    coordinate: '1413', siteCode: 'A', sourceShipId: 'dione',
    sourceTransitionId: 'navigation-corrupt-arrival', sourceCycle: 0,
  };

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'mission-malformed-opportunity', destination: '1413',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'malformed-input' },
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('fails closed without writes for forged non-empty opportunity source metadata', async () => {
  const baseOpportunity = {
    type: 'mission-opportunity', status: 'available', sessionId: 's1',
    id: 'arrival-fleet-1-A-1413', groupId: 'fleet-1', chart: 'A',
    coordinate: '1413', siteCode: 'A', sourceShipId: 'dione',
    sourceTransitionId: 'jump-original-arrival', sourceCycle: 0,
  };
  for (const [requestId, sourcePatch] of [
    ['mission-forged-source-ship', { sourceShipId: 'forged-ship' }],
    ['mission-forged-transition', { sourceTransitionId: 'anything' }],
  ] as const) {
    mock.missionOpportunityRecord = { ...baseOpportunity, ...sourcePatch };
    await expect(moveShipToLocation.run(vesselRequest({
      ...data, requestId, destination: '1413',
    }))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'malformed-input' },
    });
  }
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not create away-mission opportunities at New Eden candidates', async () => {
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'candidate-arrival', destination: '6798',
  }))).resolves.not.toHaveProperty('missionOpportunityId');
  expect(mock.set.mock.calls.some(([path]) =>
    String(path).startsWith('sessions/s1/missionOpportunities/'))).toBe(false);
});

it('atomically schedules group-local L arrival pressure with the printed attack minimums', async () => {
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'wolf-base-entry', destination: '5143',
  }))).resolves.toMatchObject({ status: 'jumped', destination: '5143' });

  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1',
    expect.objectContaining({
      type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', chart: 'A', revision: 1,
      entries: [expect.objectContaining({
        status: 'operational', chart: 'A', coordinate: '5143', siteCode: 'L',
        sourceShipId: 'aegis', sourceTransitionId: 'jump-wolf-base-entry',
        minimumBattleStations: 1, minimumOtherShipDamage: 20,
        missionAccess: 'blockedWhileWolfBaseOperational',
      })],
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/wolfAttackPressure/arrival-jump-wolf-base-entry',
    expect.objectContaining({
      type: 'wolf-base-arrival-pressure-schedule', status: 'scheduled',
      groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L',
      arrivalTiming: 'immediate', minimumBattleStations: 1,
      minimumOtherShipDamage: 20,
    }),
  );
});

it('fails closed before navigation writes when stored L/M pressure is malformed', async () => {
  mock.arrivalPressureState = {
    type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', revision: 1,
    entries: [{ coordinate: '5143', status: 'operational' }],
  };
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'malformed-arrival-pressure', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'malformed-input' },
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('changes only the moving ship fleet group and uses the full printed destination depth', async () => {
  mock.pursuitGroups = { 'fleet-1': 8, 'fleet-2': 9 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    {
      id: 'fleet-2',
      vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
      memberUids: ['u2'],
    },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
  ];

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'deep-pursuit-move', destination: '8378',
  }))).resolves.toMatchObject({ destination: '8378' });
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/navigation',
    expect.objectContaining({ pursuitGroups: { 'fleet-1': 2, 'fleet-2': 9 } }),
  );
});

// #655 S2: the moving part's members learn, from their own projection, when the
// printed chart holds pursuit (Ion Nebula, chart A 1096) or withholds the jump's
// reduction (Level 5 Planet, chart A 6964), so the tracker can say so.
it.each([
  ['1096', 'holds'],
  ['6964', 'no-reduction'],
  ['5143', undefined],
] as const)('projects the pursuit site rule to the moving part after a move to %s', async (destination, rule) => {
  mock.pursuitGroups = { 'fleet-1': 6, 'fleet-2': 6 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'] },
    { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u3'] },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral' } },
    { id: 'u3', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'dione-captain' } },
  ];

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: `site-rule-${destination}`, destination,
  }))).resolves.toMatchObject({ destination });
  const own = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/playerDiscoveries/u2')?.[1];
  const other = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/playerDiscoveries/u3')?.[1];
  expect(own).toMatchObject({ currentCoordinate: destination });
  if (rule === undefined) expect(own).not.toHaveProperty('pursuitSiteRule');
  else expect(own).toMatchObject({ pursuitSiteRule: rule });
  expect(other).not.toHaveProperty('pursuitSiteRule');
});

it('starts no Station arrival attack for a group jumping to a Station another group liberated', async () => {
  // #577: the liberation record is server-only; movement must read it whichever group liberated it.
  mock.chartId = 'B';
  const stationArrivals = () => mock.set.mock.calls.filter(([path]) =>
    typeof path === 'string' && path.startsWith('sessions/s1/wolfAttackPressure/arrival-'));

  // Control: an unliberated Station still schedules its immediate arrival attack.
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'station-unliberated', destination: '1964',
  }))).resolves.toMatchObject({ destination: '1964' });
  expect(stationArrivals()).toHaveLength(1);

  mock.set.mockClear();
  mock.arrivalPressureState = undefined;
  mock.ancientStation = {
    type: 'ancient-station-state', sessionId: 's1', chart: 'B', coordinate: '1964', groupId: 'fleet-2', revision: 1,
    liberation: { sequenceId: 'wolf-p-station-jump-other', sourceAttackId: 'wolf-attack-other-1',
      sourceTransitionId: 'jump-other', cycle: 1, liberatedAt: '2026-12-01T12:00:00.000Z' },
  };
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'station-liberated-elsewhere', destination: '1964',
  }))).resolves.toMatchObject({ destination: '1964' });
  expect(stationArrivals()).toEqual([]);
  const pressure = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1')?.[1] as Record<string, unknown> | undefined;
  expect((pressure?.entries as Array<Record<string, unknown>> | undefined) ?? [])
    .not.toContainEqual(expect.objectContaining({ coordinate: '1964', status: 'operational' }));
});

it('refuses to move or jump a ship whose Reactor was cannibalised for the Station', async () => {
  // #578: the server refuses the cannibalised ship's movement, whatever the client sends.
  mock.cannibalisations = { aegis: { reason: 'reactor-given-to-station', cycle: 1 } };
  for (const [label, callable] of [['jump', jumpShip], ['move', moveShipToLocation]] as const) {
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(callable.run(request({ ...data, requestId: `cannibalised-${label}`, destination: '5143' })), label)
      .rejects.toMatchObject({ code: 'failed-precondition',
        message: expect.stringMatching(/Reactor powers the Ancient Space Station/) });
    expect(mock.set, label).not.toHaveBeenCalled();
    expect(mock.update, label).not.toHaveBeenCalled();
  }
});

it('uses the locked chart to preserve pursuit at the Level 5 Planet destination', async () => {
  mock.chartId = 'B';
  mock.pursuitGroups = { 'fleet-1': 8 };

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'level-five-planet', destination: '2580',
  }))).resolves.toMatchObject({ destination: '2580' });
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/serverState/navigation',
    expect.objectContaining({ pursuitGroups: { 'fleet-1': 8 } }),
  );
});

it('fails closed without writes when successful movement has malformed fleet-group authority', async () => {
  mock.fleetGroups = [{
    id: 'fleet-1',
    vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    memberUids: ['u1'],
  }];

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'malformed-pursuit-move', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: { commandError: 'malformed-input' },
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('fails closed without writes when the raw pursuit map contains invalid authority', async () => {
  mock.pursuitGroups = { 'fleet-1': 2, intruder: 3 };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'malformed-pursuit-map', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: { commandError: 'malformed-input' },
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects an unprinted locked coordinate with a server-owned one-hour integrity lockout', async () => {
  await expect(jumpShip.run(vesselRequest({ ...data, destination: '0101' }))).resolves.toMatchObject({
    status: 'integrity-lockout',
    shipId: 'aegis',
    origin: '0000',
    destination: '0101',
    state: { integrityLockedUntil: expect.any(String) },
  });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipJumpStates.aegis': expect.objectContaining({
      integrityLockedUntil: expect.any(String), lastFailureRequestId: 'test-jump',
    }),
    'vesselActionRevisions.aegis': 1,
    updatedAt: 'server-time',
  }));
  expect(mock.update.mock.calls[0]?.[1]).not.toHaveProperty('shipGalacticCoordinates.aegis');
  expect(mock.update.mock.calls[0]?.[1]).not.toHaveProperty('shipResources.aegis.fuel');
  expect(mock.update.mock.calls[0]?.[1]).not.toHaveProperty('maintenanceCycles.aegis');
  expect(mock.update.mock.calls[0]?.[1]).not.toHaveProperty('shipJumpTransitions.aegis');
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('validates reachability from stored position even when the client supplies a different origin', async () => {
  for (const [origin, destination] of [['5143', '0101'], ['0101', '5143'], ['5143', '5143']]) {
    mock.coordinate = origin!;
    mock.update.mockClear();
    await expect(jumpShip.run(vesselRequest({ ...data, destination, origin: '0000' }))).resolves.toMatchObject({
      status: 'integrity-lockout', origin, destination,
    });
    const fields = mock.update.mock.calls[0]?.[1];
    expect(fields).toHaveProperty('shipJumpStates.aegis');
    for (const field of ['shipGalacticCoordinates.aegis', 'shipResources.aegis.fuel', 'maintenanceCycles.aegis', 'shipJumpTransitions.aegis']) {
      expect(fields).not.toHaveProperty(field);
    }
    expect(mock.update).toHaveBeenCalledTimes(1);
  }
  expect(mock.randomInt).not.toHaveBeenCalled();

  mock.coordinate = '5143';
  mock.update.mockClear();
  await expect(jumpShip.run(vesselRequest({ ...data, destination: '0000', origin: '0101' }))).resolves.toMatchObject({
    status: 'jumped', origin: '5143', destination: '0000',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': expect.any(Number),
    shipGalacticCoordinates: 'delete-field',
    shipNavigationLogs: 'delete-field',
    pursuitGroups: 'delete-field',
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    shipGalacticCoordinates: expect.objectContaining({ aegis: '0000' }),
  }));
});

it('uses the active GM instance and atomically moves, burns fuel, consumes charge, and publishes the transition', async () => {
  mock.transactionRetries = 1;
  mock.upgrades = { aegis: ['jump-drive'] };
  mock.damage = { aegis: { damagedSystemIds: ['jump-drive'], destroyed: false } };
  mock.randomInt.mockReset();
  mock.randomInt.mockReturnValueOnce(4).mockReturnValueOnce(1);

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).resolves.toMatchObject({
    status: 'jumped',
    shipId: 'aegis',
    origin: '0000',
    destination: '5143',
    length: 'short',
    fuelCost: 1,
    remainingFuel: 3,
    transition: expect.objectContaining({ id: 'jump-test-jump', destination: '5143' }),
    actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
    revision: 1, idempotencyKey: 'test-jump', auditId: 'jump-ship-test-jump',
  });

  expect(mock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.randomInt).toHaveBeenCalledWith(1, 7);
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 3,
    'maintenanceCycles.aegis': expect.objectContaining({ charges: [] }),
    'shipJumpStates.aegis': { lastJumpTurn: 1 },
    'shipJumpTransitions.aegis': expect.objectContaining({ id: 'jump-test-jump' }),
    shipGalacticCoordinates: 'delete-field',
    shipNavigationLogs: 'delete-field',
    pursuitGroups: 'delete-field',
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    shipGalacticCoordinates: expect.objectContaining({ aegis: '5143' }),
    shipNavigationLogs: expect.objectContaining({
      aegis: expect.arrayContaining([expect.objectContaining({
        id: 'jump-test-jump-0', type: 'self-jump', origin: '0000', destination: '5143',
      })]),
    }),
    systemHistory: {
      aegis: {
        '5143': expect.objectContaining({
          coordinate: '5143',
          discovery: { id: 'jump-test-jump-0', occurredAt: expect.any(String) },
          attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        }),
      },
    },
  }));

  mock.systemHistory = {
    aegis: {
      '1413': {
        coordinate: '1413',
        attempts: [{ id: 'attempt-before-jump', occurredAt: '2026-09-13T00:00:00.000Z' }],
        hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
      },
    },
  };

  mock.transactionRetries = 0;
  mock.coordinate = '0000';
  mock.fuel = 4;
  mock.charges = ['jump-drive'];
  mock.jumpStates = {};
  mock.upgrades = {};
  mock.damage = {};
  mock.randomInt.mockReset();
  mock.randomInt.mockReturnValue(6);
  mock.update.mockReset();
  mock.set.mockReset();

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).resolves.toMatchObject({
    status: 'jumped',
    shipId: 'aegis',
    origin: '0000',
    destination: '5143',
    length: 'short',
    fuelCost: 2,
    remainingFuel: 2,
  });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 2,
    'maintenanceCycles.aegis': expect.objectContaining({ charges: [] }),
    'shipJumpStates.aegis': { lastJumpTurn: 1 },
    'shipJumpTransitions.aegis': expect.objectContaining({ id: 'jump-test-jump' }),
    shipGalacticCoordinates: 'delete-field',
    shipNavigationLogs: 'delete-field',
    pursuitGroups: 'delete-field',
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    shipGalacticCoordinates: expect.objectContaining({ aegis: '5143' }),
    shipNavigationLogs: expect.objectContaining({
      aegis: expect.arrayContaining([expect.objectContaining({
        id: 'jump-test-jump-0',
        type: 'self-jump',
        origin: '0000',
        destination: '5143',
        navigationalError: false,
      })]),
    }),
    systemHistory: expect.objectContaining({
      aegis: expect.objectContaining({
        '1413': expect.objectContaining({
          attempts: [expect.objectContaining({ id: 'attempt-before-jump' })],
        }),
        '5143': expect.objectContaining({
          discovery: expect.objectContaining({ id: 'jump-test-jump-0' }),
        }),
      }),
    }),
  }));
});

it('returns the exact Jump Drive receipt after an uncertain transport retry without a second jump', async () => {
  const command = {
    ...data,
    requestId: '30400000-0000-4000-8000-000000000001',
    expectedRevision: 0,
    destination: '5143',
  };
  const committed = await jumpShip.run(vesselRequest(command));
  expect(committed).toMatchObject({ status: 'jumped', destination: '5143', fuelCost: 2 });
  const receipt = mock.set.mock.calls.find(([path]) =>
    path === `sessions/s1/commandReceipts/${command.requestId}`)?.[1];
  expect(receipt).toBeDefined();
  mock.commandReceiptRecord = { fingerprint: receipt?.fingerprint, result: receipt?.result };
  mock.set.mockClear();
  mock.update.mockClear();
  mock.randomInt.mockClear();

  await expect(jumpShip.run(vesselRequest(command))).resolves.toEqual(committed);

  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('rejects Coordination jumps while the server phase is Team', async () => {
  let includePhaseClock = true;
  mock.get.mockImplementation(async (path: string) => {
    if (path === 'sessions/s1/wolfAttackState/current') {
      return { exists: false, data: () => undefined, get: () => undefined };
    }
    if (path.includes('/commandReceipts/')) return { exists: false, get: () => undefined };
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected, activeConsoleRoleId: undefined }
      : path.includes('/private/shipConsoleWriteGrant')
        ? {
          type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: mock.owner,
          shipId: 'aegis', grantedAt: new Date(),
        }
      : path.includes('/gmInstances/')
        ? { uid: mock.owner, connected: mock.connected, lastSeenAt: new Date() }
        : {
          phase: 'active',
          currentTurn: mock.currentTurn,
          ...(includePhaseClock ? { turnPhase: {
            turn: 1,
            airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
          } } : {}),
          capybaraEnabled: true,
          dioneEnabled: true,
          shipGalacticCoordinates: { aegis: mock.coordinate },
          shipResources: { aegis: { ore: 0, fuel: mock.fuel, food: 8, water: 6, materials: 1, securityTeams: 9 } },
          shipDamage: mock.damage,
          shipUpgrades: mock.upgrades,
          shipJumpStates: mock.jumpStates,
          maintenanceCycles: { aegis: { turn: mock.currentTurn, charges: mock.charges, results: {} } },
        };
    return { exists: true, get: (key: string) => fields[key] };
  });

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/coordination phase/i),
  });
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'restricted-movement', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/coordination phase/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();

  includePhaseClock = false;
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'missing-clock-jump', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/no current server phase/i),
  });
  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'missing-clock-movement', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/no current server phase/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('honours an existing integrity lock without changing authoritative state', async () => {
  mock.jumpStates = {
    aegis: { integrityLockedUntil: new Date(Date.now() + 3_600_000).toISOString() },
  };

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).resolves.toMatchObject({
    status: 'integrity-locked',
    shipId: 'aegis',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();

  mock.jumpStates = {};
  mock.damage = { aegis: { damagedSystemIds: ['jump-drive'], destroyed: false } };
  mock.randomInt.mockReturnValue(1);
  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).resolves.toMatchObject({
    status: 'drive-failure',
    shipId: 'aegis',
    failureRequestId: 'test-jump',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipJumpStates.aegis': expect.objectContaining({ lastFailureRequestId: 'test-jump' }),
  }));
  expect(mock.randomInt).toHaveBeenCalledTimes(1);

  mock.damage = {};
  mock.jumpStates = { aegis: { lastJumpTurn: 1 } };
  mock.randomInt.mockClear();
  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/already jumped/i),
  });
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it.each([
  ['lastJumpTurn', { lastJumpTurn: '1' }],
  ['integrityLockedUntil', { integrityLockedUntil: 'not-a-timestamp' }],
  ['emergencyJumpUsed', { emergencyJumpUsed: 'true' }],
  ['lastFailureRequestId', { lastFailureRequestId: 17 }],
])('fails closed when stored Jump Drive %s is malformed', async (_field, state) => {
  mock.jumpStates = { aegis: state };

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: expect.objectContaining({ commandError: 'malformed-input' }),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it.each([
  ['the Jump Drive map', 'malformed-map' as unknown as Record<string, unknown>],
  ['the AEGIS Jump Drive state', { aegis: null }],
])('fails closed when %s is present but malformed', async (_label, state) => {
  mock.jumpStates = state;

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).rejects.toMatchObject({
    code: 'failed-precondition',
    details: expect.objectContaining({ commandError: 'malformed-input' }),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('retains the current adjudicable failure when a later jump is not charged', async () => {
  mock.charges = [];
  mock.jumpStates = { aegis: { lastFailureRequestId: 'fuel-failure' } };
  mock.jumpFailures = {
    'fuel-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'fuel-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'later-not-charged', destination: '5143',
  }))).resolves.toMatchObject({ status: 'not-charged' });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipJumpStates.aegis': { lastFailureRequestId: 'fuel-failure' },
  }));
  expect(mock.update).not.toHaveBeenCalledWith('sessions/s1/jumpFailures/fuel-failure', expect.anything());
});

it('records an under-fuel attempt without spending resources so an exact GM adjudication can follow', async () => {
  mock.fuel = 1;
  mock.update.mockClear();
  mock.set.mockClear();

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'under-fuel-attempt', destination: '9997',
  }))).resolves.toMatchObject({
    status: 'fuel-shortage', shipId: 'aegis', origin: '0000', destination: '9997',
    availableFuel: 1, requiredFuel: 3, revision: 0, idempotencyKey: 'under-fuel-attempt',
  });

  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/jumpFailures/under-fuel-attempt',
    expect.objectContaining({
      status: 'unresolved', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, fuelAtFailure: 1,
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/events/ship-jump-under-fuel-attempt',
    expect.objectContaining({ type: 'ship-jump', outcome: 'fuel-shortage', shipId: 'aegis' }),
  );
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('accepts a pursuit-10 emergency jump without a charge or fuel and damages the drive plus half the remaining consoles', async () => {
  mock.charges = [];
  mock.fuel = 0;
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  mock.update.mockClear();
  mock.set.mockClear();

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'emergency-at-pursuit-ten', destination: '5143', emergency: true,
  }))).resolves.toMatchObject({
    status: 'jumped', emergency: true, shipId: 'aegis',
    origin: '0000', destination: '5143', fuelSpent: 0, remainingFuel: 0,
    state: { lastJumpTurn: 1, emergencyJumpUsed: true },
    damage: { destroyed: false, damagedSystemIds: expect.arrayContaining(['jump-drive']) },
  });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 0,
    'shipJumpStates.aegis': expect.objectContaining({ lastJumpTurn: 1, emergencyJumpUsed: true }),
    'maintenanceCycles.aegis': expect.objectContaining({ charges: [] }),
    shipGalacticCoordinates: 'delete-field',
  }));
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/events/ship-jump-emergency-at-pursuit-ten',
    expect.objectContaining({ type: 'ship-jump', outcome: 'emergency', shipId: 'aegis' }),
  );
});

// Review 8 re-review B1 (#620): the emergency jump draws ceil(n/2) of n eligible consoles,
// so its damage can never destroy the ship (shipDamage destroys only on an empty deck).
// Nothing is lost, so neither broken craft custody nor an unreadable crew escape record
// may refuse it: during the pursuit-emergency window the facilitator cannot reclaim a
// craft, and refusing here would leave only the failing decline.
describe('the offered emergency jump commits whatever its crew and craft records say (#620, review 8 B1)', () => {
  function offerEmergencyJump(): void {
    mock.charges = [];
    mock.fuel = 0;
    mock.pursuitGroups = { 'fleet-1': 10 };
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
      navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
    };
  }

  function expectJumpedWithNobodyMarked(result: unknown): void {
    expect(result).toMatchObject({ status: 'jumped', emergency: true, shipId: 'aegis', damage: { destroyed: false } });
    expect(mock.randomInt).toHaveBeenCalled();
    const escapeWrites = mock.update.mock.calls.filter(([, fields]) =>
      Object.keys((fields ?? {}) as Record<string, unknown>).some((key) => key.includes('escapeState')));
    expect(escapeWrites).toEqual([]);
  }

  it('commits with a departed owner\'s craft docked aboard', async () => {
    offerEmergencyJump();
    mock.fleetGroups = [{ id: 'fleet-1',
      vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u1', 'wing'] }];
    mock.activeRoleIds = ['admiral', 'wing-commander'];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'wing', fields: { role: 'player', connected: false, fleetGroupId: 'fleet-1', displayName: 'Starbuck',
        assignedRoleId: null, activeConsoleRoleId: null, seatId: null } },
    ];
    mock.shuttleFields = {
      shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }],
      shuttleControl: { starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander',
        ownerUid: 'wing', holderUid: 'wing', revision: 1 } },
    };
    mock.update.mockClear();
    mock.set.mockClear();
    mock.randomInt.mockClear();

    const result = await jumpShip.run(vesselRequest({
      ...data, requestId: 'emergency-departed-owner-craft', destination: '5143', emergency: true,
    }));

    expectJumpedWithNobodyMarked(result);
    const sessionWrites = mock.update.mock.calls.filter(([path]) => path === 'sessions/s1');
    for (const [, fields] of sessionWrites) {
      expect(Object.keys(fields as Record<string, unknown>).filter((key) => key.startsWith('shuttleControl'))).toEqual([]);
    }
  });

  it('commits with a crew member\'s escape record unreadable', async () => {
    offerEmergencyJump();
    mock.fleetGroups = [{ id: 'fleet-1',
      vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u1', 'xo'] }];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'xo', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', displayName: 'Kara',
        assignedRoleId: 'executive-officer', escapeState: { status: 'pending' } } },
    ];
    mock.update.mockClear();
    mock.set.mockClear();
    mock.randomInt.mockClear();

    const result = await jumpShip.run(vesselRequest({
      ...data, requestId: 'emergency-unreadable-escape', destination: '5143', emergency: true,
    }));

    expectJumpedWithNobodyMarked(result);
  });
});

it('ignores forged emergency-jump damage cards and replays the server-drawn cards', async () => {
  mock.charges = [];
  mock.fuel = 0;
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  mock.randomInt.mockReturnValue(0);
  const command = {
    ...data, requestId: 'emergency-forged-cards', destination: '5143', emergency: true,
    damage: { damagedSystemIds: [], destroyed: false }, damageDraws: [{ card: 'K♥', systemId: 'shuttle-bay-omega' }],
    cards: ['K♥'], damagedSystemIds: ['shuttle-bay-omega'], emergencyDamageEntropy: [0xffff_ffff], systemsToDamage: 0,
  };

  const committed = await jumpShip.run(vesselRequest(command));
  // Ten eligible AEGIS consoles: the drive plus half (five) are damaged, each server draw taking index 0.
  expect(committed).toMatchObject({
    status: 'jumped', emergency: true,
    damage: { destroyed: false, damagedSystemIds: [
      'jump-drive', 'fighter-bay-alpha', 'fighter-bay-bravo', 'command-and-control',
      'missile-launchers', 'point-defence-lasers',
    ] },
  });
  expect(mock.randomInt).toHaveBeenCalledTimes(5);
  const receipt = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/commandReceipts/emergency-forged-cards')?.[1];
  mock.commandReceiptRecord = { fingerprint: receipt?.fingerprint, result: receipt?.result };
  mock.update.mockClear();
  mock.set.mockClear();
  mock.randomInt.mockClear();
  mock.randomInt.mockReturnValue(0xffff_ffff);

  await expect(jumpShip.run(vesselRequest({ ...command, damageDraws: [{ card: 'Q♥', systemId: 'shuttle-bay-zeta' }] })))
    .resolves.toEqual(committed);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('applies a charged intact Icebreaker Ram Scoop to a successful emergency FTL jump', async () => {
  mock.grantedShipId = 'icebreaker';
  mock.icebreakerFuel = 4;
  mock.icebreakerCharges = ['ram-scoop'];
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  mock.update.mockClear();
  mock.set.mockClear();

  const reply = await jumpShip.run(vesselRequest({
    ...data, shipId: 'icebreaker', requestId: 'icebreaker-emergency-ram-scoop',
    destination: '5143', emergency: true,
  }));

  expect(reply).toMatchObject({
    status: 'jumped', emergency: true, length: 'short',
    ramScoopOreGain: 10, remainingOre: 10,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.icebreaker.fuel': 0,
    'shipResources.icebreaker.ore': 10,
  }));
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/events/ship-jump-icebreaker-emergency-ram-scoop',
    expect.objectContaining({
      type: 'ship-jump', outcome: 'emergency', shipId: 'icebreaker',
      length: 'short', fuelSpent: 4, ramScoopOreGain: 10,
    }),
  );
});

// b2fix4 finding 3: each ship may take the emergency jump a single time in the game,
// with no fuel or drive charge needed; the once-per-cycle limit is the ordinary jump's. This test
// pinned the earlier reading (refused after a same-cycle jump) and now pins the
// rule: a ship that already jumped this cycle may take the offered emergency jump.
it('lets a ship that already jumped this cycle take the offered pursuit-10 emergency jump', async () => {
  mock.charges = [];
  mock.fuel = 0;
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  mock.jumpStates = { aegis: { lastJumpTurn: 1 } };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'second-jump-same-cycle', destination: '5143', emergency: true,
  }))).resolves.toMatchObject({
    status: 'jumped', emergency: true, shipId: 'aegis', destination: '5143',
    state: { lastJumpTurn: 1, emergencyJumpUsed: true },
  });
});

// #655 N1: while one part of a split fleet is paused at pursuit 10, the other
// part's crew may not learn of the emergency or tell an awaiting decision from an
// offer (Facilitator's Guide, "Other adjudications"). Its refusal is the generic
// split pause its banner shows; the paused part's own wording is unchanged.
describe('jump refusals during a split fleet\'s pursuit emergency (#655 N1)', () => {
  const splitWindow = (status: 'awaiting-gm-decision' | 'offered') => {
    mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 4 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: [] },
    ];
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status, cycle: 1,
      navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
    };
    mock.pursuitEmergencyPausedShipIds = ['aegis'];
    mock.grantedShipId = 'dione';
  };

  it.each([
    ['awaiting-gm-decision', false],
    ['awaiting-gm-decision', true],
    ['offered', false],
    ['offered', true],
  ] as const)('gives the other part the generic split pause (window %s, emergency %s)', async (status, emergency) => {
    splitWindow(status);
    const refusal = await jumpShip.run(request({
      ...data, shipId: 'dione', requestId: `other-part-${status}-${emergency}`, destination: '5143',
      ...(emergency ? { emergency: true } : {}),
    })).then(() => undefined, (error: unknown) => error);

    expect(refusal).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
      details: expect.objectContaining({ commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true }),
    });
    // Review 6 N1: not even the reason token names the pursuit emergency.
    expect(JSON.stringify(refusal)).not.toMatch(/pursuit|emergency|facilitator offer|AEGIS|aegis|offered|awaiting/i);
    expect(mock.update).not.toHaveBeenCalled();
  });

  // Review 6 N3: once the facilitator has offered the jump, the decision is made; the
  // paused part may take only the offered emergency jump until pursuit drops below 10.
  it.each([
    ['split', true],
    ['unsplit', false],
  ] as const)('tells the paused part of the %s fleet only the offered emergency jump is allowed during the offer', async (_label, split) => {
    if (split) splitWindow('offered');
    else {
      mock.pursuitGroups = { 'fleet-1': 10 };
      mock.pursuitEmergencyWindow = {
        type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
        navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
      };
    }
    mock.grantedShipId = 'aegis';
    const refusal = await jumpShip.run(request({
      ...data, requestId: `paused-part-plain-jump-offered-${split}`, destination: '5143',
    })).then(() => undefined, (error: unknown) => error);
    expect(refusal).toMatchObject({
      code: 'failed-precondition',
      message: 'Jump actions are paused until pursuit drops below 10. Only the offered emergency jump is allowed.',
      details: expect.objectContaining({ commandError: 'invalid-phase' }),
    });
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('keeps the paused part\'s own refusal for an ordinary jump', async () => {
    splitWindow('awaiting-gm-decision');
    mock.grantedShipId = 'aegis';
    await expect(jumpShip.run(request({
      ...data, requestId: 'paused-part-plain-jump', destination: '5143',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'Jump actions are paused until the facilitator resolves the pursuit emergency decision.',
    });
  });

  // Risk review 7 N1: the step guard skips a failure-based emergency jump, so admission alone
  // must refuse it while the facilitator is still deciding.
  it('refuses the paused part\'s failure-based emergency jump while the facilitator is still deciding', async () => {
    splitWindow('awaiting-gm-decision');
    mock.grantedShipId = 'aegis';
    mock.jumpStates = { aegis: { lastFailureRequestId: 'current-failure' } };
    mock.jumpFailures = {
      'current-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'current-failure', shipId: 'aegis', origin: '0000', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
      },
    };
    await expect(jumpShip.run(request({
      ...data, requestId: 'awaiting-failure-emergency', destination: '5143', emergency: true,
      failureRequestId: 'current-failure',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'Jump actions are paused until the facilitator resolves the pursuit emergency decision.',
      details: expect.objectContaining({ commandError: 'invalid-phase' }),
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

// #660 AC2: the window's own parts (`groupIds`) decide which part is paused, whether or not
// the facilitator-only root list of its ships is stored. A legacy window has no list, and a
// malformed list is unreadable; neither may give the other part the paused part's lines.
describe('jump refusals during a split fleet\'s pursuit emergency with no readable paused list (#660)', () => {
  const legacySplitWindow = (
    status: 'awaiting-gm-decision' | 'offered',
    storedList: string[] | undefined,
  ) => {
    mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 4 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: [] },
    ];
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status, cycle: 1,
      navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
    };
    mock.pursuitEmergencyPausedShipIds = storedList;
  };

  it.each([
    ['no list', undefined, 'awaiting-gm-decision', false],
    ['no list', undefined, 'awaiting-gm-decision', true],
    ['no list', undefined, 'offered', false],
    ['no list', undefined, 'offered', true],
    ['a malformed list', ['aegis', 'not-a-ship'], 'offered', false],
    ['a malformed list', ['aegis', 'not-a-ship'], 'offered', true],
  ] as const)('gives the other part the generic split pause with %s (stored list %j, window %s, emergency %s)',
    async (_label, storedList, status, emergency) => {
      legacySplitWindow(status, storedList ? [...storedList] : undefined);
      mock.grantedShipId = 'dione';
      const refusal = await jumpShip.run(request({
        ...data, shipId: 'dione', requestId: `legacy-other-part-${storedList ? 'malformed' : 'none'}-${status}-${emergency}`,
        destination: '5143', ...(emergency ? { emergency: true } : {}),
      })).then(() => undefined, (error: unknown) => error);

      expect(refusal).toMatchObject({
        code: 'failed-precondition',
        message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
        details: expect.objectContaining({ commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true }),
      });
      expect(JSON.stringify(refusal)).not.toMatch(/pursuit|emergency|facilitator offer|AEGIS|aegis|offered|awaiting/i);
      expect(mock.update).not.toHaveBeenCalled();
    });

  it('still tells the paused part only the offered emergency jump is allowed with no list', async () => {
    legacySplitWindow('offered', undefined);
    mock.grantedShipId = 'aegis';
    await expect(jumpShip.run(request({
      ...data, requestId: 'legacy-paused-part-plain-jump-offered', destination: '5143',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'Jump actions are paused until pursuit drops below 10. Only the offered emergency jump is allowed.',
    });
    expect(mock.update).not.toHaveBeenCalled();
  });

  // Risk review S3: a kick on a split fleet can leave a berth whose uid is no longer a member
  // (#645), so the other part's record does not parse. The readable stored list then names the
  // paused part, and neither part's lines may change, nor anything be written.
  describe('when a fleet-group record does not parse (a kicked member\'s berth left behind)', () => {
    const kickedBerthWindow = () => {
      legacySplitWindow('offered', ['aegis']);
      mock.fleetGroups = [
        { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
        { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
          memberUids: [], memberShipIds: { 'kicked-u2': 'dione' } },
      ];
    };

    it.each([false, true])('gives the other part the generic split pause (emergency %s)', async (emergency) => {
      kickedBerthWindow();
      mock.grantedShipId = 'dione';
      const refusal = await jumpShip.run(request({
        ...data, shipId: 'dione', requestId: `kicked-berth-other-part-${emergency}`,
        destination: '5143', ...(emergency ? { emergency: true } : {}),
      })).then(() => undefined, (error: unknown) => error);

      expect(refusal).toMatchObject({
        code: 'failed-precondition',
        message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
        details: expect.objectContaining({ commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true }),
      });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
    });

    it('still tells the paused part only the offered emergency jump is allowed', async () => {
      kickedBerthWindow();
      mock.grantedShipId = 'aegis';
      await expect(jumpShip.run(request({
        ...data, requestId: 'kicked-berth-paused-part-plain-jump', destination: '5143',
      }))).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'Jump actions are paused until pursuit drops below 10. Only the offered emergency jump is allowed.',
      });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
    });
  });
});

it('still refuses a second ordinary jump in the same cycle', async () => {
  mock.jumpStates = { aegis: { lastJumpTurn: 1 } };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'second-ordinary-jump-same-cycle', destination: '5143',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/already jumped this cycle/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires the active facilitator offer before a pursuit-10 emergency jump', async () => {
  mock.charges = [];
  mock.fuel = 0;
  mock.pursuitGroups = { 'fleet-1': 10 };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'emergency-before-facilitator-offer', destination: '5143', emergency: true,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/facilitator.*offer/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('requires an exact failure id before offering a failure-based emergency jump', async () => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'current-failure' } };
  mock.jumpFailures = {
    'current-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'current-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'failure-emergency-no-id', destination: '5143', emergency: true,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  ['wrong record type', { type: 'other-record' }],
  ['mismatched document request id', { requestId: 'different-failure' }],
  ['unknown failure status', { failureStatus: 'forged' }],
])('rejects a failure-based emergency with %s', async (_label, override) => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'current-failure' } };
  mock.jumpFailures = {
    'current-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'current-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
      ...override,
    },
  };

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'failure-emergency-exact-id', destination: '5143', emergency: true,
    failureRequestId: 'current-failure',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('uses the new ship self-arrival when an older observer event follows it in the log', async () => {
  mock.grantedShipId = 'dione';
  mock.navigationLogs = {
    dione: [{
      id: 'older-observer-arrival', shipId: 'dione', type: 'ship-jump-away',
      origin: '0000', destination: '5143', subjectShipId: 'aegis', subjectShipName: 'AEGIS',
      occurredAt: '2026-09-20T12:00:00.000Z', stardate: '2026.263.120000',
    }],
  };

  await expect(jumpShip.run(vesselRequest({
    ...data, shipId: 'dione', requestId: 'dione-retry-after-observer', destination: '5143',
  }))).resolves.toMatchObject({
    status: 'jumped', shipId: 'dione', origin: '0000', destination: '5143', revision: 1,
  });
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    systemHistory: expect.objectContaining({
      dione: expect.objectContaining({
        '5143': expect.objectContaining({
          discovery: { id: 'jump-dione-retry-after-observer-0', occurredAt: expect.any(String) },
        }),
      }),
    }),
  }));
});

it.each(['ordinary', 'emergency', 'adjudication'] as const)(
  'increments shared navigation revision from its stored value for %s moves', async (kind) => {
    mock.navigationRevision = 41;
    if (kind === 'emergency') {
      mock.pursuitGroups = { 'fleet-1': 10 };
      mock.pursuitEmergencyWindow = {
        type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
        navigationRevision: 41, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
      };
    }
    if (kind === 'adjudication') {
      mock.jumpStates = { aegis: { lastFailureRequestId: 'revision-failure' } };
      mock.jumpFailures = {
        'revision-failure': {
          type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
          requestId: 'revision-failure', shipId: 'aegis', origin: '0000', destination: '9997',
          failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
        },
      };
    }

    const reply = kind === 'adjudication'
      ? await adjudicateFailedJump.run(request({
        sessionId: 's1', instanceId: 'bridge', requestId: `revision-${kind}`,
        expectedRevision: 0, failureRequestId: 'revision-failure', destination: '5143', consequence: 'full-d6-damage',
      }))
      : await jumpShip.run(vesselRequest({
        ...data, requestId: `revision-${kind}`, destination: '5143',
        ...(kind === 'emergency' ? { emergency: true } : {}),
      }));

    expect(reply).toMatchObject({ status: 'jumped', revision: 1 });
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
      revision: 42,
    }));
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', expect.objectContaining({
      revision: 42,
    }));
  },
);

it('increments manual-location navigation from its global cursor, independently of the vessel action revision', async () => {
  mock.navigationRevision = 41;

  const reply = await moveShipToLocation.run(vesselRequest({
    ...data, requestId: 'manual-location-global-navigation-cursor', destination: '5143', expectedRevision: 0,
  }));

  expect(reply).toMatchObject({ shipId: 'aegis', origin: '0000', destination: '5143', revision: 1 });
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    revision: 42,
  }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'vesselActionRevisions.aegis': 1,
  }));
});

it.each([
  ['malformed', Number.NaN],
  ['negative', -1],
  ['exhausted', Number.MAX_SAFE_INTEGER],
])('rejects a %s shared navigation cursor before manual-location writes', async (_label, revision) => {
  mock.navigationRevision = revision;

  await expect(moveShipToLocation.run(vesselRequest({
    ...data, requestId: `manual-location-bad-navigation-${_label}`, destination: '5143', expectedRevision: 0,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });

  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each(['ordinary', 'emergency', 'adjudication', 'manual-location'] as const)(
  'moves docked Voyage with a committed %s host movement while preserving its own ledgers', async (kind) => {
    setDockedVoyage();
    const movementBefore = structuredClone(mock.voyage33Movement);

    if (kind === 'emergency') {
      mock.charges = [];
      mock.fuel = 0;
      mock.pursuitGroups = { 'fleet-1': 10 };
      mock.pursuitEmergencyWindow = {
        type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
        navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
      };
    }
    if (kind === 'adjudication') {
      mock.jumpStates = { aegis: { lastFailureRequestId: 'host-movement-failure' } };
      mock.jumpFailures = {
        'host-movement-failure': {
          type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
          requestId: 'host-movement-failure', shipId: 'aegis', origin: '0000', destination: '9997',
          failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: mock.fuel,
        },
      };
    }

    const movementRequest = {
      ...data,
      requestId: `voyage-host-${kind}`,
      destination: '5143',
      expectedRevision: 0,
    };
    if (kind === 'manual-location') {
      await moveShipToLocation.run(vesselRequest(movementRequest));
    } else if (kind === 'adjudication') {
      await adjudicateFailedJump.run(request({
        sessionId: 's1', instanceId: 'bridge', requestId: movementRequest.requestId,
        expectedRevision: 0, failureRequestId: 'host-movement-failure', destination: '5143', consequence: 'full-d6-damage',
      }));
    } else {
      await jumpShip.run(vesselRequest({
        ...movementRequest,
        ...(kind === 'emergency' ? { emergency: true } : {}),
      }));
    }

    const sessionPatch = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
    const movementAfter = { ...movementBefore, coordinate: '5143', revision: 12 };
    expect(sessionPatch?.voyage33Movement).toBe('delete-field');
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/voyage33Movement', expect.objectContaining({
      movementState: movementAfter,
    }));
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', expect.objectContaining({
      voyage33Movement: movementAfter,
      voyage33MovementSessionId: 's1',
    }));
    expect(mock.setOptions).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', expect.objectContaining({
      mergeFields: expect.arrayContaining(['voyage33Movement', 'voyage33MovementSessionId']),
    }));
    expect(sessionPatch).not.toHaveProperty('voyage33Maintenance');
    const privateReadIndex = mock.transactionOperations.findIndex((operation) =>
      operation.kind === 'read' && operation.path === 'sessions/s1/serverState/voyage33Movement');
    const firstWriteIndex = mock.transactionOperations.findIndex((operation) => operation.kind === 'write');
    expect(privateReadIndex).toBeGreaterThanOrEqual(0);
    expect(firstWriteIndex).toBeGreaterThan(privateReadIndex);
    expect(mock.transactionOperations.slice(firstWriteIndex).filter((operation) => operation.kind === 'read'))
      .toEqual([]);
  },
);

it('reconciles a valid legacy Voyage left behind when its host moves again', async () => {
  setDockedVoyage();
  mock.coordinate = '1413';
  mock.voyage33Movement = {
    ...emptyVoyage33MovementState('0000'),
    jumpState: { lastJumpTurn: 0, emergencyJumpUsed: false },
  };
  const movementBefore = structuredClone(mock.voyage33Movement);
  mock.voyage33Movement = undefined;
  mock.legacyVoyage33Movement = movementBefore;
  const destination = neighborsForCoordinate('1413')?.[0];
  expect(destination).toBeTruthy();

  await jumpShip.run(vesselRequest({ ...data, requestId: 'reconcile-stranded-voyage', destination: destination! }));

  const sessionPatch = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
  const movementAfter = {
    ...movementBefore,
    coordinate: destination,
    revision: 1,
  };
  expect(sessionPatch?.voyage33Movement).toBe('delete-field');
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/voyage33Movement', expect.objectContaining({
    movementState: movementAfter,
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', expect.objectContaining({
    voyage33Movement: movementAfter,
    voyage33MovementSessionId: 's1',
  }));
  expect(mock.setOptions).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', expect.objectContaining({
    mergeFields: expect.arrayContaining(['voyage33Movement', 'voyage33MovementSessionId']),
  }));
});

it('leaves Voyage untouched when its valid host is a different vessel', async () => {
  setDockedVoyage('dione');
  const movementBefore = structuredClone(mock.voyage33Movement);
  const maintenanceBefore = structuredClone(mock.voyage33Maintenance);

  await jumpShip.run(vesselRequest({ ...data, requestId: 'foreign-docked-voyage', destination: '5143' }));

  const sessionPatch = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
  expect(sessionPatch?.voyage33Movement).toBe('delete-field');
  expect(sessionPatch).not.toHaveProperty('voyage33Maintenance');
  expect(mock.voyage33Movement).toEqual(movementBefore);
  expect(mock.voyage33Maintenance).toEqual(maintenanceBefore);
});

it.each([
  ['invalid admission with an admitted roster entry', () => { mock.voyage33Admission = { ...mock.voyage33Admission, status: 'pending' }; }],
  ['malformed docking state', () => { mock.voyage33Maintenance = { ...mock.voyage33Maintenance, hostShipId: 'not-a-host' }; }],
  ['malformed movement state', () => { mock.voyage33Movement = { ...mock.voyage33Movement, id: 'forged-voyage' }; }],
  ['exhausted movement revision', () => { mock.voyage33Movement = { ...mock.voyage33Movement, revision: Number.MAX_SAFE_INTEGER - 1 }; }],
])('rejects host movement without writes for %s while Voyage is docked', async (_label, corrupt) => {
  setDockedVoyage();
  corrupt();

  await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'malformed-docked-voyage', destination: '5143' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not move Voyage or write any movement state when its docked host is destroyed', async () => {
  setDockedVoyage();
  mock.damage = { aegis: { damagedSystemIds: [], destroyed: true } };

  await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'destroyed-voyage-host', destination: '5143' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('spends all failure-bound fuel when the facilitator selects a cheaper under-fueled route', async () => {
  const longDestination = Array.from({ length: 10_000 }, (_, value) => String(value).padStart(4, '0'))
    .find((coordinate) => jumpLengthBetween('0000', coordinate) === 'long');
  expect(longDestination).toBeDefined();
  const requiredFuel = jumpFuelCost('aegis', 'long', false);
  mock.fuel = requiredFuel - 2;
  mock.jumpStates = { aegis: { lastFailureRequestId: 'long-route-failure' } };
  mock.jumpFailures = {
    'long-route-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'long-route-failure', shipId: 'aegis', origin: '0000', destination: longDestination,
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1,
      fuelAtFailure: mock.fuel, requiredFuel,
    },
  };

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'cheaper-route-adjudication',
    expectedRevision: 0, failureRequestId: 'long-route-failure', destination: '5143', consequence: 'full-d6-damage',
  }))).resolves.toMatchObject({
    status: 'jumped', destination: '5143', fuelSpent: mock.fuel, remainingFuel: 0,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 0,
  }));
});

it('rejects emergency and GM adjudication records whose document identity does not match the requested failure', async () => {
  const failureId = 'identity-failure';
  const failure = {
    type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
    requestId: failureId, shipId: 'aegis', origin: '0000', destination: '9997',
    failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
  };
  mock.jumpStates = { aegis: { lastFailureRequestId: failureId } };
  mock.jumpFailures = { [failureId]: failure };
  const originalGet = mock.get.getMockImplementation();
  expect(originalGet).toBeDefined();
  mock.get.mockImplementation(async (rawRef: unknown) => {
    const snapshot = await originalGet!(rawRef);
    const path = typeof rawRef === 'string' ? rawRef :
      typeof rawRef === 'object' && rawRef !== null && 'path' in rawRef
        ? String((rawRef as { path: unknown }).path) : '';
    return path === `sessions/s1/jumpFailures/${failureId}`
      ? { ...snapshot, id: 'different-id', ref: { path: 'sessions/s1/jumpFailures/different-id' } }
      : snapshot;
  });

  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'emergency-wrong-path', destination: '5143', emergency: true,
    failureRequestId: failureId,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects facilitator adjudication when the failure record request id differs from its document path', async () => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'identity-failure' } };
  mock.jumpFailures = {
    'identity-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'some-other-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'bad-record-identity',
    expectedRevision: 0, failureRequestId: 'identity-failure', destination: '5143', consequence: 'full-d6-damage',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('does not double-count a Jump Drive that was already damaged before an emergency jump', async () => {
  mock.fuel = 2;
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  mock.damage = { aegis: { damagedSystemIds: ['jump-drive'], destroyed: false } };
  mock.survivors = { aegis: 2_500 };

  const reply = await jumpShip.run(vesselRequest({
    ...data, requestId: 'emergency-pre-damaged-drive', destination: '5143', emergency: true,
  }));
  expect(reply).toMatchObject({ status: 'jumped', emergency: true });
  const damageUpdate = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
  const damagedSystems = (reply as { damageDraws: Array<{ systemId: string }> }).damageDraws
    .map((draw) => draw.systemId);
  const expectedPopulation = damagedSystems.reduce((population) =>
    populationChange('aegis', population, -1, false).amount, 2_500);
  expect(damageUpdate).toMatchObject({ 'shipSurvivors.aegis': expectedPopulation });
  expect(mock.set.mock.calls.some(([path]) => String(path).endsWith('/emergency-emergency-pre-damaged-drive-jump-drive')))
    .toBe(false);
});

it('records jump-damage mutiny atomically and still replays the exact receipt after the ship becomes unusable', async () => {
  mock.role = 'player';
  mock.activeRoleIds = ['admiral'];
  mock.activeConsoleRoleId = 'admiral';
  mock.players = [{ id: 'u1', fields: {
    role: 'player', connected: true, fleetGroupId: 'fleet-1', activeConsoleRoleId: 'admiral',
  } }];
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  mock.unrest = { aegis: 6 };
  mock.survivors = { aegis: 750 };
  const command = {
    ...data, requestId: 'jump-causes-mutiny', destination: '5143', emergency: true,
  };

  const reply = await jumpShip.run(vesselRequest(command));
  const sessionUpdate = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
  expect(sessionUpdate).toHaveProperty('shipMutinies.aegis', expect.objectContaining({
    status: 'active', triggerUnrest: 8,
  }));

  const receipt = mock.set.mock.calls.find(([path]) => String(path).includes('/commandReceipts/'))?.[1];
  expect(receipt).toBeDefined();
  mock.commandReceiptRecord = receipt;
  mock.unrest = { aegis: 8 };
  mock.mutinies = { aegis: (sessionUpdate as Record<string, unknown>)['shipMutinies.aegis'] };
  mock.update.mockClear();
  mock.set.mockClear();

  await expect(jumpShip.run(vesselRequest(command))).resolves.toEqual(reply);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('opens a nonterminal GM decision window when cycle advancement reaches pursuit 10', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
  mock.currentTurn = 2;
  mock.navigationRevision = 8;
  mock.activeVesselIds = ['aegis', 'shepherd'];
  mock.activeRoleIds = ['admiral', 'shepherd-captain'];
  mock.pursuitGroups = { 'fleet-1': 8, 'fleet-2': 4 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
  ];

  const result = await advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'pursuit-ten-window', expectedTurn: 2,
    overridePhaseTimer: true,
  }));

  expect(result).toMatchObject({
    currentTurn: 3,
    pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window',
      status: 'awaiting-gm-decision',
      cycle: 3,
    },
  });
  expect(result).not.toHaveProperty('phase', 'failure');
  expect(result).not.toHaveProperty('gameOutcome');
  expect(result.pursuitEmergencyWindow).not.toHaveProperty('navigationRevision');
  expect(result.pursuitEmergencyWindow).not.toHaveProperty('groupIds');
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    currentTurn: 3,
    phase: 'active',
    pursuitEmergencyWindow: expect.objectContaining({ status: 'awaiting-gm-decision' }),
  }));
  expect(mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1])
    .not.toHaveProperty('gameOutcome');
});

it('requires a current GM offer or decline, and exactly replays both pursuit-window decisions', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
  mock.currentTurn = 3;
  mock.navigationRevision = 9;
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.activeRoleIds = [
    'admiral', 'dione-captain', 'icebreaker-captain',
    'shepherd-captain', 'quellon-captain', 'refinery-124-captain',
  ];
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision',
    cycle: 3, navigationRevision: 9, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:20:07.000Z',
  };

  const offerRequest = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'offer-pursuit-emergency', expectedTurn: 3,
    overridePhaseTimer: true, pursuitEmergencyDecision: 'offer', expectedPursuitNavigationRevision: 9,
  };
  const offer = await advanceTurn.run(request(offerRequest));
  expect(offer).toMatchObject({
    currentTurn: 3,
    pursuitEmergencyWindow: { status: 'offered', cycle: 3 },
  });
  expect(offer.pursuitEmergencyWindow).not.toHaveProperty('navigationRevision');
  expect(offer.pursuitEmergencyWindow).not.toHaveProperty('groupIds');
  const offerReceipt = mock.set.mock.calls.find(([path]) => String(path).endsWith('/commandReceipts/offer-pursuit-emergency'))?.[1];
  expect(offerReceipt).toMatchObject({ result: offer });
  mock.commandReceiptRecord = offerReceipt;
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(advanceTurn.run(request(offerRequest))).resolves.toEqual(offer);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.commandReceiptRecord = undefined;
  const declineRequest = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'decline-pursuit-emergency', expectedTurn: 3,
    overridePhaseTimer: true, pursuitEmergencyDecision: 'decline', expectedPursuitNavigationRevision: 9,
  };
  const decline = await advanceTurn.run(request(declineRequest));
  expect(decline).toMatchObject({
    currentTurn: 3,
    phase: 'failure',
    gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 3, navigationRevision: 9 },
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    phase: 'failure', gameOutcome: decline.gameOutcome, pursuitEmergencyWindow: 'delete-field',
  }));
  const declineReceipt = mock.set.mock.calls.find(([path]) => String(path).endsWith('/commandReceipts/decline-pursuit-emergency'))?.[1];
  expect(declineReceipt).toMatchObject({ result: decline });
  mock.commandReceiptRecord = declineReceipt;
  mock.phase = 'failure';
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(advanceTurn.run(request(declineRequest))).resolves.toEqual(decline);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects stale and non-GM pursuit-window choices without changing the window', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
  mock.currentTurn = 3;
  mock.navigationRevision = 9;
  mock.activeRoleIds = [
    'admiral', 'dione-captain', 'icebreaker-captain',
    'shepherd-captain', 'quellon-captain', 'refinery-124-captain',
  ];
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision',
    cycle: 3, navigationRevision: 9, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:20:07.000Z',
  };
  await expect(advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'stale-window-offer', expectedTurn: 3,
    overridePhaseTimer: true,
    pursuitEmergencyDecision: 'offer', expectedPursuitNavigationRevision: 8,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'stale-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.role = 'player';
  mock.players = [{ id: 'u1', fields: {
    role: 'player', connected: true, fleetGroupId: 'fleet-1', activeConsoleRoleId: 'admiral',
  } }];
  await expect(advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'player-window-offer', expectedTurn: 3,
    overridePhaseTimer: true,
    pursuitEmergencyDecision: 'offer', expectedPursuitNavigationRevision: 9,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not strand pursuit 10 when every active vessel has already spent its emergency jump', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
  mock.currentTurn = 2;
  mock.navigationRevision = 8;
  mock.activeVesselIds = ['aegis', 'shepherd'];
  mock.activeRoleIds = ['admiral', 'shepherd-captain'];
  mock.pursuitGroups = { 'fleet-1': 8, 'fleet-2': 4 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
  ];
  mock.jumpStates = Object.fromEntries(
    ['aegis', 'shepherd']
      .map((shipId) => [shipId, { emergencyJumpUsed: true }]),
  );

  const result = await advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'no-emergency-vessels', expectedTurn: 2,
    overridePhaseTimer: true,
  }));

  expect(result).toMatchObject({
    currentTurn: 3,
    phase: 'failure',
    gameOutcome: { cause: 'pursuit-limit', cycle: 3, navigationRevision: 9 },
  });
  expect(result).not.toHaveProperty('pursuitEmergencyWindow');
});

it('blocks stale ordinary jump requests while the GM is deciding about pursuit emergency', async () => {
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision',
    cycle: 1, navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:20:07.000Z',
  };
  await expect(jumpShip.run(vesselRequest({
    ...data, requestId: 'ordinary-jump-during-pursuit-decision', destination: '5143',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('exposes only active-GM jump-failure adjudication and read callables', () => {
  const exports = jumpCallables as unknown as Record<string, unknown>;
  expect(exports.adjudicateFailedJump).toBeTypeOf('function');
  expect(exports.listUnresolvedJumpFailures).toBeTypeOf('function');
});

it('lists only the current, unresolved, adjudicable failure through facilitator authority', async () => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'current-failure' } };
  mock.jumpFailures = {
    'current-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'current-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
      requiredFuel: 3,
    },
    'superseded-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'superseded-failure', shipId: 'aegis', origin: '0000', destination: '5143',
      failureStatus: 'drive-failure', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
      failureRoll: 2, failureThreshold: 3,
    },
    'denied-attempt': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: false,
      requestId: 'denied-attempt', shipId: 'aegis', origin: '0000', destination: '5143',
      failureStatus: 'not-charged', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };

  await expect(listUnresolvedJumpFailures.run(request({
    sessionId: 's1', instanceId: 'bridge',
  }))).resolves.toEqual({ failures: [{
    requestId: 'current-failure', shipId: 'aegis', origin: '0000', destination: '9997',
    failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    requiredFuel: 3,
  }] });
  const readPaths = mock.get.mock.calls.map(([rawRef]) => typeof rawRef === 'string'
    ? rawRef
    : typeof rawRef === 'object' && rawRef !== null && 'path' in rawRef
      ? String((rawRef as { path: unknown }).path)
      : '');
  expect(readPaths).toContain('sessions/s1/jumpFailures/current-failure');
  expect(readPaths).not.toContain('sessions/s1/jumpFailures');
});

it('completes an exact under-fueled failure with available fuel and a full server d6 of common damage', async () => {
  mock.fuel = 1;
  mock.jumpStates = { aegis: { lastFailureRequestId: 'underfunded-failure' } };
  mock.jumpFailures = {
    'underfunded-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'underfunded-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1,
      requiredFuel: 3,
    },
  };
  mock.randomInt.mockReturnValue(6);

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'complete-underfunded',
    expectedRevision: 0, failureRequestId: 'underfunded-failure', destination: '9997', consequence: 'full-d6-damage',
  }))).resolves.toMatchObject({
    status: 'jumped', shipId: 'aegis', origin: '0000', destination: '9997',
    fuelSpent: 1, remainingFuel: 0, failureRoll: 6,
    damageDraws: expect.arrayContaining([expect.objectContaining({ systemId: expect.any(String) })]),
    state: { lastJumpTurn: 1 },
  });
  const receipt = mock.set.mock.calls.find(([path]) => String(path).includes('/commandReceipts/'))?.[1];
  expect(receipt).toBeDefined();
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 0,
    'shipJumpStates.aegis': expect.objectContaining({ lastJumpTurn: 1 }),
    'shipSurvivors.aegis': expect.any(Number),
  }));
  expect(mock.update).toHaveBeenCalledWith(
    'sessions/s1/jumpFailures/underfunded-failure',
    expect.objectContaining({ status: 'resolved', resolution: 'full-d6-damage' }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    'sessions/s1/events/ship-jump-complete-underfunded',
    expect.objectContaining({
      type: 'ship-jump', outcome: 'facilitator-adjudication', failureRoll: 6,
      fuelSpent: 1, damageCount: 6,
    }),
  );
});

it('records the printed population value where a multi-card adjudication first crossed its alert threshold', async () => {
  mock.dioneFuel = 1;
  mock.survivors = { dione: 100_000 };
  mock.jumpStates = { dione: { lastFailureRequestId: 'dione-failure' } };
  mock.jumpFailures = {
    'dione-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'dione-failure', shipId: 'dione', origin: '0000', destination: '5143',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1,
      requiredFuel: 8,
    },
  };

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'dione-adjudication',
    expectedRevision: 0, failureRequestId: 'dione-failure', destination: '5143', consequence: 'full-d6-damage',
  }))).resolves.toMatchObject({ status: 'jumped', failureRoll: 6, damageDraws: expect.any(Array) });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipSurvivors.dione': 74_000,
    populationAlerts: expect.objectContaining({
      dione: expect.objectContaining({ population: 90_000, targetGmInstanceIds: ['bridge'] }),
    }),
  }));
});

it('chooses a blind-jump destination from the authoritative current node and binds the result to its receipt', async () => {
  mock.coordinate = '0000';
  mock.randomInt.mockReturnValue(1);
  const command = { ...data, requestId: 'blind-adjacent', blind: true };

  const first = await jumpShip.run(vesselRequest(command));

  expect(first).toMatchObject({ status: 'jumped', origin: '0000', destination: '1413', fuelCost: 2 });
  expect(first).not.toHaveProperty('neighborCandidates');
  expect(first).not.toHaveProperty('chart');
  expect(mock.randomInt).toHaveBeenCalledWith(0, 2);
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 2,
  }));
  const receiptWrite = mock.set.mock.calls.find(([path]) => String(path).includes('/commandReceipts/'));
  expect(receiptWrite).toBeDefined();
  mock.commandReceiptRecord = receiptWrite?.[1] as Record<string, unknown>;

  mock.randomInt.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(jumpShip.run(vesselRequest(command))).resolves.toEqual(first);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('reuses the same blind destination when Firestore retries the transaction callback', async () => {
  mock.transactionRetries = 1;
  mock.randomInt.mockReset().mockReturnValueOnce(0).mockReturnValueOnce(1);

  const reply = await jumpShip.run(vesselRequest({ ...data, requestId: 'blind-transaction-retry', blind: true }));

  expect(reply).toMatchObject({ status: 'jumped', origin: '0000', destination: '5143' });
  expect(mock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.randomInt).toHaveBeenCalledWith(0, 2);
});

it('rejects a blind jump when the authoritative current node is absent from the locked graph without mutation', async () => {
  mock.coordinate = '7777';

  await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'blind-no-node', blind: true })))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not draw a blind destination before the ordinary jump charge requirement passes', async () => {
  mock.charges = [];

  await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'blind-uncharged', blind: true })))
    .resolves.toMatchObject({ status: 'not-charged', origin: '0000' });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': expect.any(Number),
  }));
});

it('keeps the server-selected blind destination out of a failed fuel-shortage reply', async () => {
  mock.fuel = 1;
  mock.randomInt.mockReturnValue(1);

  const reply = await jumpShip.run(vesselRequest({ ...data, requestId: 'blind-fuel-shortage', blind: true }));

  expect(reply).toMatchObject({ status: 'fuel-shortage', origin: '0000' });
  expect(reply).not.toHaveProperty('destination');
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/jumpFailures/blind-fuel-shortage',
    expect.objectContaining({ destination: '1413', failureStatus: 'fuel-shortage' }));
});

it.each([
  ['short', '5143', 10],
  ['medium', '9997', 15],
  ['long', '6931', 20],
] as const)('awards the charged Icebreaker Ram Scoop output after a %s jump', async (length, destination, ore) => {
  mock.icebreakerCharges = ['jump-drive', 'ram-scoop'];
  mock.grantedShipId = 'icebreaker';

  await expect(jumpShip.run(vesselRequest({
    sessionId: 's1', instanceId: 'bridge', shipId: 'icebreaker',
    requestId: `ram-scoop-${length}`, destination,
  }))).resolves.toMatchObject({ status: 'jumped', length, ramScoopOreGain: ore, remainingOre: ore });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.icebreaker.ore': ore,
  }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.icebreaker.fuel': expect.any(Number),
  }));
});

it('advances the vessel action revision of the jumping Icebreaker only, once, when its Ram Scoop adds ore (#623)', async () => {
  mock.icebreakerCharges = ['jump-drive', 'ram-scoop'];
  mock.grantedShipId = 'icebreaker';

  await expect(jumpShip.run(vesselRequest({
    sessionId: 's1', instanceId: 'bridge', shipId: 'icebreaker',
    requestId: 'ram-scoop-revision', destination: '5143',
  }))).resolves.toMatchObject({ status: 'jumped', ramScoopOreGain: 10 });

  const sessionPatch = mock.update.mock.calls
    .filter(([path]) => path === 'sessions/s1')
    .find(([, fields]) => (fields as Record<string, unknown>)['shipResources.icebreaker.ore'] === 10)?.[1] as
      Record<string, unknown>;
  expect(Object.fromEntries(Object.entries(sessionPatch)
    .filter(([key]) => key.startsWith('vesselActionRevisions'))))
    .toEqual({ 'vesselActionRevisions.icebreaker': 1 });
});

it('adds the server-owned Ram Scoop upgrade bonus to the successful jump award', async () => {
  mock.icebreakerCharges = ['jump-drive', 'ram-scoop'];
  mock.upgrades = { icebreaker: ['ram-scoop'] };
  mock.grantedShipId = 'icebreaker';

  await jumpShip.run(vesselRequest({
    sessionId: 's1', instanceId: 'bridge', shipId: 'icebreaker',
    requestId: 'ram-scoop-upgraded', destination: '5143',
  })).then((reply: unknown) => expect(reply).toMatchObject({ ramScoopOreGain: 15, remainingOre: 15 }));

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.icebreaker.ore': 15,
  }));
});

it.each([
  ['uncharged', ['jump-drive'], {}],
  ['damaged', ['jump-drive', 'ram-scoop'], { icebreaker: { damagedSystemIds: ['ram-scoop'], destroyed: false } }],
] as const)('does not award Ram Scoop ore when the console is %s', async (_label, charges, damage) => {
  mock.icebreakerCharges = [...charges];
  mock.damage = damage;
  mock.grantedShipId = 'icebreaker';

  await expect(jumpShip.run(vesselRequest({
    sessionId: 's1', instanceId: 'bridge', shipId: 'icebreaker',
    requestId: `ram-scoop-denied-${_label}`, destination: '5143',
  }))).resolves.toMatchObject({ status: 'jumped' });

  expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.icebreaker.ore': expect.any(Number),
  }));
});

it('rejects facilitator adjudication after fuel changes and performs no jump or damage work', async () => {
  mock.fuel = 2;
  mock.jumpStates = { aegis: { lastFailureRequestId: 'changed-failure' } };
  mock.jumpFailures = {
    'changed-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'changed-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1,
      requiredFuel: 3,
    },
  };

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'stale-underfuel',
    expectedRevision: 0, failureRequestId: 'changed-failure', destination: '9997', consequence: 'full-d6-damage',
  }))).resolves.toMatchObject({ status: 'stale', shipId: 'aegis', currentRevision: 0 });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('denies jump-failure adjudication to a player before drawing damage', async () => {
  mock.role = 'player';
  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'unauthorized-adjudication',
    expectedRevision: 0, failureRequestId: 'missing-failure', destination: '5143', consequence: 'full-d6-damage',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it.each([
  ['half-d6-damage', 3],
  ['full-d6-damage', 6],
] as const)('applies the explicitly selected %s to the current exact jump failure', async (consequence, damageCount) => {
  mock.fuel = 1;
  mock.jumpStates = { aegis: { lastFailureRequestId: `severity-${consequence}` } };
  mock.jumpFailures = {
    [`severity-${consequence}`]: {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: `severity-${consequence}`, shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1,
      requiredFuel: 3,
    },
  };
  mock.randomInt.mockReturnValue(6);

  const reply = await adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: `severity-request-${consequence}`,
    expectedRevision: 0, failureRequestId: `severity-${consequence}`, destination: '5143', consequence,
  }));

  expect(reply).toMatchObject({ status: 'jumped', consequence, failureRoll: 6, damageDraws: expect.any(Array) });
  expect((reply as { damageDraws: unknown[] }).damageDraws).toHaveLength(damageCount);
  expect(mock.update).toHaveBeenCalledWith('sessions/s1/jumpFailures/' + `severity-${consequence}`,
    expect.objectContaining({ status: 'resolved', resolution: consequence }));
});

it('rounds half of an odd d6 failed-jump damage roll down before drawing cards', async () => {
  mock.fuel = 1;
  mock.jumpStates = { aegis: { lastFailureRequestId: 'odd-half-failure' } };
  mock.jumpFailures = {
    'odd-half-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'odd-half-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1,
      requiredFuel: 3,
    },
  };
  mock.randomInt.mockReturnValue(5);

  const reply = await adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'odd-half-resolution',
    expectedRevision: 0, failureRequestId: 'odd-half-failure', destination: '5143',
    consequence: 'half-d6-damage',
  }));

  expect(reply).toMatchObject({ status: 'jumped', consequence: 'half-d6-damage', failureRoll: 5, damageCount: 2 });
  expect((reply as { damageDraws: unknown[] }).damageDraws).toHaveLength(2);
  expect(mock.update).toHaveBeenCalledWith('sessions/s1/jumpFailures/odd-half-failure',
    expect.objectContaining({ resolution: 'half-d6-damage', damageRoll: 5, appliedDamageCount: 2 }));
});

it('commits the documented no-jump delay without fuel, movement, or damage mutations', async () => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'delay-failure' } };
  mock.jumpFailures = {
    'delay-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'delay-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'drive-failure', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'delay-failure-resolution',
    expectedRevision: 0, failureRequestId: 'delay-failure', destination: '5143', consequence: 'nothing-happens',
  }))).resolves.toMatchObject({ status: 'delayed', consequence: 'nothing-happens', shipId: 'aegis' });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1/jumpFailures/delay-failure',
    expect.objectContaining({ status: 'resolved', resolution: 'nothing-happens' }));
  const sessionWrite = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1];
  expect(sessionWrite).toMatchObject({ 'shipJumpStates.aegis': expect.objectContaining({ lastJumpTurn: 1 }) });
  expect(sessionWrite).not.toHaveProperty('shipResources.aegis.fuel');
  expect(sessionWrite).not.toHaveProperty('shipGalacticCoordinates');
  expect(sessionWrite).not.toHaveProperty('shipDamage');
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('uses a normal powered jump for a selected wrong printed location without inventing damage', async () => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'wrong-location-failure' } };
  mock.jumpFailures = {
    'wrong-location-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'wrong-location-failure', shipId: 'aegis', origin: '0000', destination: '5143',
      failureStatus: 'wrong-destination', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };

  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'wrong-location-resolution',
    expectedRevision: 0, failureRequestId: 'wrong-location-failure', destination: '1413',
    consequence: 'wrong-location',
  }))).resolves.toMatchObject({
    status: 'jumped', consequence: 'wrong-location', origin: '0000', destination: '1413',
    damageCount: 0, damageDraws: [],
  });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.aegis.fuel': 2,
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    shipGalacticCoordinates: expect.objectContaining({ aegis: '1413' }),
  }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1/jumpFailures/wrong-location-failure',
    expect.objectContaining({ status: 'resolved', resolution: 'wrong-location' }));
});

it('replays an adjudication with its exact consequence without a second mutation', async () => {
  mock.jumpStates = { aegis: { lastFailureRequestId: 'replay-failure' } };
  mock.jumpFailures = {
    'replay-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'replay-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
    },
  };
  const command = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'replay-severity', expectedRevision: 0,
    failureRequestId: 'replay-failure', destination: '5143', consequence: 'wrong-location-half-d6-damage',
  };
  const first = await adjudicateFailedJump.run(request(command));
  expect(first).toMatchObject({
    status: 'jumped', consequence: command.consequence, destination: '5143', damageCount: 3,
  });
  const [receiptPath, receipt] = mock.set.mock.calls.find(([path]) => String(path).includes('/commandReceipts/'))!;
  mock.commandReceiptRecord = receipt;
  mock.update.mockClear();
  mock.set.mockClear();

  await expect(adjudicateFailedJump.run(request(command))).resolves.toEqual(first);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(String(receiptPath)).toContain('/commandReceipts/');
  expect(receipt).toMatchObject({ fingerprint: expect.objectContaining({ payload: expect.objectContaining({ consequence: command.consequence }) }) });
});

it('ignores a client-supplied Jump Drive integrity result and replays the server failure', async () => {
  mock.damage = { aegis: { damagedSystemIds: ['jump-drive'], destroyed: false } };
  mock.randomInt.mockReturnValue(1);
  const command = {
    ...data, requestId: 'forged-integrity', expectedRevision: 0, destination: '5143',
    integrityRoll: 6, status: 'jumped', result: 'jumped',
  };

  const committed = await jumpShip.run(vesselRequest(command));
  expect(committed).toMatchObject({ status: 'drive-failure', shipId: 'aegis', failureRequestId: 'forged-integrity' });
  expect(mock.randomInt).toHaveBeenCalledOnce();
  const receipt = mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/commandReceipts/forged-integrity')?.[1];
  mock.commandReceiptRecord = { fingerprint: receipt?.fingerprint, result: receipt?.result };
  mock.update.mockClear();
  mock.set.mockClear();
  mock.randomInt.mockClear();

  await expect(jumpShip.run(vesselRequest({ ...command, integrityRoll: 5 }))).resolves.toEqual(committed);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('ignores a client-supplied failed-jump damage roll and replays the server roll', async () => {
  mock.fuel = 1;
  mock.jumpStates = { aegis: { lastFailureRequestId: 'forged-roll-failure' } };
  mock.jumpFailures = {
    'forged-roll-failure': {
      type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
      requestId: 'forged-roll-failure', shipId: 'aegis', origin: '0000', destination: '9997',
      failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1,
      requiredFuel: 3,
    },
  };
  mock.randomInt.mockReturnValue(5);
  const command = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'forged-roll-resolution',
    expectedRevision: 0, failureRequestId: 'forged-roll-failure', destination: '5143',
    consequence: 'half-d6-damage', failureRoll: 1, damageRoll: 1, damageCount: 0,
  };

  const first = await adjudicateFailedJump.run(request(command));
  expect(first).toMatchObject({ status: 'jumped', failureRoll: 5, damageCount: 2 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1/jumpFailures/forged-roll-failure',
    expect.objectContaining({ damageRoll: 5, appliedDamageCount: 2 }));
  const [, receipt] = mock.set.mock.calls.find(([path]) => String(path).includes('/commandReceipts/'))!;
  mock.commandReceiptRecord = receipt;
  mock.update.mockClear();
  mock.set.mockClear();
  mock.randomInt.mockClear();

  await expect(adjudicateFailedJump.run(request({ ...command, failureRoll: 6, damageRoll: 6 })))
    .resolves.toEqual(first);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires an explicit documented consequence before any adjudication work', async () => {
  await expect(adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'no-consequence',
    expectedRevision: 0, failureRequestId: 'missing-failure', destination: '5143',
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

it('denies a player operating a different ship even with a valid printed destination', async () => {
  mock.role = 'player';
  mock.get.mockImplementation(async (path: string) => {
    if (path === 'sessions/s1/wolfAttackState/current') {
      return { exists: false, data: () => undefined, get: () => undefined };
    }
    if (path.includes('/players/')) {
      return { exists: true, get: (key: string) => ({ role: 'player', connected: true, activeConsoleRoleId: 'dione-captain' } as Record<string, unknown>)[key] };
    }
    return { exists: true, get: (key: string) => key === 'activeRoleIds' ? undefined : undefined };
  });

  await expect(jumpShip.run(vesselRequest({ ...data, destination: '5143' }))).rejects.toMatchObject({
    code: 'permission-denied',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.randomInt).not.toHaveBeenCalled();
});

for (const craftId of ['warrior', 'capybara-small'] as const) {
  it(`blocks a core host from carrying mission-bound ${craftId} through a jump`, async () => {
    mock.smallShipStates = { [craftId]: emptySmallShipState(craftId, 'aegis') };
    mock.missionCraftCommitments = { [craftId]: { missionId: 'mission-1', sourceCycle: 1 } };
    await expect(jumpShip.run(vesselRequest({ ...data, destination: '1413' }))).rejects.toThrow(/committed.*away mission/i);
    await expect(moveShipToLocation.run(vesselRequest({ ...data, requestId: 'held-relocation', destination: '1413' }))).rejects.toThrow(/committed.*away mission/i);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.randomInt).not.toHaveBeenCalled();
  });
}

it('confirms a server-derived fleet partition and re-bases pursuit without exposing the private chart', async () => {
  // #629: the part left at 0000 scores its own distance (0), not the AEGIS's at 1413 (1).
  mock.coordinate = '1413';
  const result = await (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 }));
  expect(result).toEqual({ status: 'committed', navigationRevision: 1, groupIds: ['fleet-1', 'fleet-2'] });
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/fleetGroups/fleet-2', expect.objectContaining({
    vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: [],
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 3 }, revision: 1,
  }));
});

// #669 (found by the phase 2 browser check): confirming a split re-publishes every member's discovery
// projection. Each member keeps exactly the candidates their own part found: the AEGIS crew keeps the
// Ring the AEGIS found, and the part left behind never gains it. Run with the Admin SDK's snapshot shape
// (where a spread copy of a player snapshot has no `data()` or `ref`) and with the plain fake.
it.each([
  ['Admin SDK-shaped snapshots', true],
  ['plain fake snapshots', false],
])('keeps each part\'s own candidate reveals across a partition confirmation (%s)', async (_shape, adminShape) => {
  mock.firestoreSnapshotShape = adminShape;
  mock.coordinate = '6798';
  mock.systemHistory = { aegis: { '6798': { coordinate: '6798',
    discovery: { id: 'aegis-ring-arrival', occurredAt: '2026-10-05T10:00:00.000Z' },
    candidateDiscovery: { id: 'aegis-ring-arrival', occurredAt: '2026-10-05T10:00:00.000Z',
      code: 'N', title: 'Ancient Jump Ring', source: 'arrival' },
    attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [] } } };
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    memberUids: ['u1', 'u2', 'u3'] }];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: 'admiral' } },
    { id: 'u3', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain', seatId: 'dione-captain' } },
  ];

  await expect((jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 })))
    .resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1', 'fleet-2'] });

  const projection = (uid: string) => mock.set.mock.calls.find(([path]) => path === `sessions/s1/playerDiscoveries/${uid}`)?.[1];
  expect(projection('u2')).toMatchObject({ groupId: 'fleet-1', candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }] });
  expect(projection('u3')).toMatchObject({ groupId: 'fleet-2', candidateReveals: [] });
});

// #645, composition with #669's projected-member helper (characterization, base-versus-fixed: it passes
// on the merged code and was never red). The partition re-publishes every member's projection from a
// projected snapshot; an ended role keeps its replacement fields through that copy, so a Wolf Commander
// and a member awaiting a re-role, both last serving aboard the AEGIS, get none of the Ring the AEGIS
// found, while the AEGIS crew keep it.
it.each([
  ['Admin SDK-shaped snapshots', true],
  ['plain fake snapshots', false],
])('gives an ended role none of its old part\'s candidate reveals across a partition confirmation (%s)', async (_shape, adminShape) => {
  mock.firestoreSnapshotShape = adminShape;
  mock.coordinate = '6798';
  mock.systemHistory = { aegis: { '6798': { coordinate: '6798',
    discovery: { id: 'aegis-ring-arrival', occurredAt: '2026-10-05T10:00:00.000Z' },
    candidateDiscovery: { id: 'aegis-ring-arrival', occurredAt: '2026-10-05T10:00:00.000Z',
      code: 'N', title: 'Ancient Jump Ring', source: 'arrival' },
    attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [] } } };
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    memberUids: ['u1', 'u2', 'u3', 'wc', 'dead'], memberShipIds: { wc: 'aegis', dead: 'aegis' } }];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: 'admiral' } },
    { id: 'u3', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain', seatId: 'dione-captain' } },
    { id: 'wc', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: null,
      activeConsoleRoleId: null, replacementRoleId: 'wolf-commander', replacementStatus: null } },
    { id: 'dead', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: null,
      activeConsoleRoleId: null, replacementRoleId: null, replacementStatus: 'awaiting-re-role' } },
  ];

  await expect((jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 })))
    .resolves.toMatchObject({ status: 'committed' });

  const projection = (uid: string) => mock.set.mock.calls.find(([path]) => path === `sessions/s1/playerDiscoveries/${uid}`)?.[1];
  expect(projection('u2')).toMatchObject({ candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }] });
  for (const uid of ['wc', 'dead']) {
    expect(projection(uid)).toBeDefined();
    expect(JSON.stringify(projection(uid))).not.toContain('Ancient Jump Ring');
  }
});

it('advances the current topology revision independently after taxi transfers and replays without writes',async()=>{
  mock.coordinate='1413';mock.fleetPartitionRevision=4;mock.navigationRevision=1;
  const call=(jumpCallables as unknown as {confirmFleetPartition:{run:(request:unknown)=>Promise<unknown>}}).confirmFleetPartition;
  const command=request({sessionId:'s1',instanceId:'bridge',requestId:'partition-after-taxis',expectedNavigationRevision:1});
  const reply=await call.run(command);
  expect(reply).toMatchObject({status:'committed',navigationRevision:2});
  expect(mock.update).toHaveBeenCalledWith('sessions/s1',expect.objectContaining({fleetPartitionRevision:5}));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation',expect.objectContaining({revision:2}));
  mock.commandReceiptRecord=mock.set.mock.calls.find(([path])=>path==='sessions/s1/commandReceipts/partition-after-taxis')?.[1];
  mock.update.mockClear();mock.set.mockClear();mock.delete.mockClear();
  mock.fleetPartitionRevision=5;mock.navigationRevision=2;
  expect(await call.run(command)).toEqual(reply);
  expect(mock.update).not.toHaveBeenCalled();expect(mock.set).not.toHaveBeenCalled();expect(mock.delete).not.toHaveBeenCalled();
});

it('preserves both independent revisions when a physical partition confirmation changes nothing',async()=>{
  mock.fleetPartitionRevision=4;mock.navigationRevision=1;
  mock.fleetGroups=[{...mock.fleetGroups[0]!,memberShipIds:{u1:'aegis'}}];
  const call=(jumpCallables as unknown as {confirmFleetPartition:{run:(request:unknown)=>Promise<unknown>}}).confirmFleetPartition;
  expect(await call.run(request({sessionId:'s1',instanceId:'bridge',expectedNavigationRevision:1})))
    .toEqual({status:'committed',navigationRevision:1,groupIds:['fleet-1']});
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.filter(([path])=>path!=='sessions/s1/commandReceipts/test-jump')).toEqual([]);
});

it.each([null,-1,1.5,'4',Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER+1])('denies a malformed or exhausted current topology revision (%s) before any partition write',async revision=>{
  mock.coordinate='1413';mock.fleetPartitionRevision=revision;
  const call=(jumpCallables as unknown as {confirmFleetPartition:{run:(request:unknown)=>Promise<unknown>}}).confirmFleetPartition;
  await expect(call.run(request({sessionId:'s1',instanceId:'bridge',expectedNavigationRevision:0})))
    .rejects.toMatchObject({code:'failed-precondition'});
  expect(mock.update).not.toHaveBeenCalled();expect(mock.set).not.toHaveBeenCalled();expect(mock.delete).not.toHaveBeenCalled();
});

it('reattaches a validated in-flight shuttle to the rejoined current group exactly once', async () => {
  const vesselIds = [...mock.activeVesselIds];
  const rightFleet = vesselIds.filter((id) => id !== 'aegis');
  mock.coordinate = '1413';
  mock.coordinates = Object.fromEntries(vesselIds.map((id) => [id, '1413']));
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'], memberShipIds: { u1: 'aegis' } },
    { id: 'fleet-2', vesselIds: rightFleet, memberUids: ['u2'], memberShipIds: { u2: 'dione' } },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'icebreaker-miner' } },
  ];
  mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 5 };
  const transit = enterShuttleTransit({
    transitRequestId: 'transit-rejoin', actorUid: 'u2', expectedDepartureRequestId: 'departure-rejoin',
    expectedControlRevision: 0, expectedCycle: 1,
    departure: { status: 'requested', requestId: 'departure-rejoin', shuttleId: 'starlight', holderUid: 'u2',
      fleetGroupId: 'fleet-2', originShipId: 'dione', destinationShipId: 'shepherd', cycle: 1,
      controlRevision: 0, requestedAt: '2026-09-06T12:00:00.000Z' },
    control: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner', holderUid: 'u2', revision: 0 },
    dockings: [{ shuttleId: 'starlight', shipId: 'dione', dockedAt: '2026-09-06T12:00:00.000Z' }],
    group: { id: 'fleet-2', vesselIds: rightFleet, memberUids: ['u2'] },
    phase: { turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    now: Date.parse('2026-09-06T12:10:00.000Z'),
  }).transit;
  mock.shuttleDepartures.starlight = toPublicShuttleTransit(transit) as unknown as Record<string, unknown>;
  mock.shuttleTransitChains.starlight = toShuttleTransitChain(transit) as unknown as Record<string, unknown>;
  const call = (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } }).confirmFleetPartition;
  const command = request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-with-shuttle', expectedNavigationRevision: 0 });

  await expect(call.run(command)).resolves.toEqual({ status: 'committed', navigationRevision: 1, groupIds: ['fleet-1'] });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1/shuttleDepartures/starlight', { fleetGroupId: 'fleet-1' });
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/fleetGroupRejoinAudits/rejoin-with-shuttle', expect.objectContaining({
    policy: 'highest-pursuit-score', migratedShuttleIds: ['starlight'],
  }));
});

it.each([false, true])('moves an unstarted arrival to its source ship group, including an already stranded arrival (%s)', async (alreadySplit) => {
  mock.coordinates = { quellon: '1413' };
  const oldId = 'arrival-fleet-1-A-1413';
  const nextId = 'arrival-fleet-2-A-1413';
  mock.partitionOpportunities = [{ type: 'mission-opportunity', status: 'available',
    sessionId: 's1', id: oldId, groupId: 'fleet-1', chart: 'A', coordinate: '1413', siteCode: 'A',
    sourceShipId: 'quellon', sourceTransitionId: 'jump-original-arrival', sourceCycle: 1 }];
  if (alreadySplit) {
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: mock.activeVesselIds.filter(id => id !== 'quellon'), memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['quellon'], memberUids: [] }];
    mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 2 };
  }
  const call = (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } }).confirmFleetPartition;
  const command = request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 });
  expect(await call.run(command)).toMatchObject({ navigationRevision: 1 });
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/missionOpportunities/${nextId}`, expect.objectContaining({
    ...mock.partitionOpportunities[0], id: nextId, groupId: 'fleet-2',
  }));
  expect(mock.delete).toHaveBeenCalledWith(`sessions/s1/missionOpportunities/${oldId}`);
  mock.commandReceiptRecord = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/commandReceipts/test-jump')?.[1];
  mock.set.mockClear(); mock.delete.mockClear();
  await call.run(command);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.delete).not.toHaveBeenCalled();
});

it('moves a pending Boa choice with its arrival, so the partition never strands the selection', async () => {
  mock.coordinates = { quellon: '1413' };
  const oldId = 'arrival-fleet-1-A-1413';
  const nextId = 'arrival-fleet-2-A-1413';
  mock.partitionOpportunities = [{ type: 'mission-opportunity', status: 'available',
    sessionId: 's1', id: oldId, groupId: 'fleet-1', chart: 'A', coordinate: '1413', siteCode: 'A',
    sourceShipId: 'quellon', sourceTransitionId: 'jump-original-arrival', sourceCycle: 1 }];
  const choice = { type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: 's1',
    opportunityId: oldId, groupId: 'fleet-1', chart: 'A', coordinate: '1413', siteCode: 'A', sourceCycle: 1,
    actorUid: 'boa-player', actorRoleId: 'capybara-recycler', opportunityTaskId: 'A-1', controlRevision: 2,
    revision: 3, requestId: 'boa-choice-1', updatedAt: 'earlier' };
  mock.boaChoices[`sessions/s1/boaMissionReclamationChoices/${oldId}`] = choice;
  const call = (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } }).confirmFleetPartition;
  await call.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 }));
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/boaMissionReclamationChoices/${nextId}`, expect.objectContaining({
    ...choice, opportunityId: nextId, groupId: 'fleet-2', migratedFromOpportunityId: oldId, updatedAt: 'server-time',
  }));
  expect(mock.delete).toHaveBeenCalledWith(`sessions/s1/boaMissionReclamationChoices/${oldId}`);  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    [`boaReclamationPending.${oldId}`]: 'delete-field', [`boaReclamationPending.${nextId}`]: true,
  }));
});

it('fails the partition closed on a malformed Boa choice for a moving arrival', async () => {
  mock.coordinates = { quellon: '1413' };
  const oldId = 'arrival-fleet-1-A-1413';
  mock.partitionOpportunities = [{ type: 'mission-opportunity', status: 'available',
    sessionId: 's1', id: oldId, groupId: 'fleet-1', chart: 'A', coordinate: '1413', siteCode: 'A',
    sourceShipId: 'quellon', sourceTransitionId: 'jump-original-arrival', sourceCycle: 1 }];
  mock.boaChoices[`sessions/s1/boaMissionReclamationChoices/${oldId}`] = { type: 'something-else' };
  const call = (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } }).confirmFleetPartition;
  await expect(call.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('leaves an already-started mission arrival bound to its immutable start', async () => {
  mock.coordinates = { quellon: '1413' };
  const id = 'arrival-fleet-1-A-1413';
  mock.partitionOpportunities = [{ type: 'mission-opportunity', status: 'available',
    sessionId: 's1', id, groupId: 'fleet-1', chart: 'A', coordinate: '1413', siteCode: 'A',
    sourceShipId: 'quellon', sourceTransitionId: 'jump-original-arrival', sourceCycle: 1 }];
  mock.startedOpportunityIds = [id];
  await (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 }));
  expect(mock.set.mock.calls.filter(([path]) => path.includes('/missionOpportunities/'))).toEqual([]);
  expect(mock.delete).not.toHaveBeenCalled();
});
it('rejects stale fleet partition confirmation and unauthorised players before any write', async () => {
  const callable = (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } }).confirmFleetPartition;
  await expect(callable.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 2 }))).rejects.toThrow(/refresh|changed|stale/i);
  mock.role = 'player';
  await expect(callable.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 }))).rejects.toThrow();
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('sends and reads ordinary notes only for the current authoritative group, with exact replay', async () => {
  const calls = jumpCallables as unknown as {
    sendFleetGroupMessage: { run: (request: unknown) => Promise<unknown> };
    readFleetGroupMessages: { run: (request: unknown) => Promise<unknown> };
  };
  const command = request({ sessionId: 's1', expectedGroupId: 'fleet-1', text: 'Hold at the present system.' });
  const reply = await calls.sendFleetGroupMessage.run(command);
  expect(reply).toEqual({ status: 'committed', groupId: 'fleet-1', messageId: 'test-jump' });
  const written = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/fleetGroupMessages/fleet-1')?.[1];
  expect(written).toMatchObject({ groupId: 'fleet-1', messages: [{ text: 'Hold at the present system.', actorUid: 'u1' }] });
  mock.groupMessages = written;
  mock.commandReceiptRecord = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/commandReceipts/test-jump')?.[1];
  mock.set.mockClear();
  expect(await calls.sendFleetGroupMessage.run(command)).toEqual(reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(await calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }))).toMatchObject({
    groupId: 'fleet-1', messages: [{ text: 'Hold at the present system.' }],
  });
  await expect(calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-2' }))).rejects.toThrow(/group/i);
  await expect(calls.sendFleetGroupMessage.run(request({ sessionId: 's1', expectedGroupId: 'fleet-2', text: 'Forbidden' }))).rejects.toThrow(/group/i);
});

it('refuses an ordinary note, and its retry, to a disconnected member', async () => {
  const calls = jumpCallables as unknown as { sendFleetGroupMessage: { run: (request: unknown) => Promise<unknown> } };
  const command = request({ sessionId: 's1', expectedGroupId: 'fleet-1', text: 'Hold at the present system.' });
  await calls.sendFleetGroupMessage.run(command);
  mock.commandReceiptRecord = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/commandReceipts/test-jump')?.[1];
  mock.set.mockClear();

  mock.connected = false;
  await expect(calls.sendFleetGroupMessage.run(command)).rejects.toMatchObject({
    code: 'permission-denied', message: 'An active session member is required.',
  });
  await expect(calls.sendFleetGroupMessage.run(request({
    sessionId: 's1', expectedGroupId: 'fleet-1', requestId: 'disconnected-note', text: 'Too late.',
  }))).rejects.toMatchObject({ code: 'permission-denied', message: 'An active session member is required.' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('refuses malformed private note storage and a valid-looking receipt for another group', async () => {
  const calls = jumpCallables as unknown as {
    sendFleetGroupMessage: { run: (request: unknown) => Promise<unknown> };
    readFleetGroupMessages: { run: (request: unknown) => Promise<unknown> };
  };
  const command = request({ sessionId: 's1', expectedGroupId: 'fleet-1', text: 'Current group only.' });
  await calls.sendFleetGroupMessage.run(command);
  mock.commandReceiptRecord = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/commandReceipts/test-jump')?.[1];
  mock.commandReceiptRecord = { ...mock.commandReceiptRecord, result: { status: 'committed', groupId: 'fleet-2', messageId: 'other-request' } };
  await expect(calls.sendFleetGroupMessage.run(command)).rejects.toThrow(/replay|receipt|result/i);
  mock.groupMessages = { groupId: 'fleet-1', messages: [{ id: 'private-note', actorUid: 'u1', text: 'Safe text',
    sentAt: '2026-09-30T00:00:00Z', privateCards: ['A♥'] }] };
  await expect(calls.readFleetGroupMessages.run(request({ sessionId: 's1', expectedGroupId: 'fleet-1' }))).rejects.toThrow(/malformed/i);
});
it('does not change fleet partitions while a Wolf attack awaits resolution', async () => {
  mock.coordinate = '1413';
  mock.wolfAttackState = { status: 'awaiting-facilitator-resolution' };
  const call = (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } }).confirmFleetPartition;
  await expect(call.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 }))).rejects.toThrow(/attack.*resolution|movement.*blocked/i);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});


it('publishes remaining pursuit-emergency authority after a host jump and clears a resolved window', async () => {
  mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 10 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u2'] },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
  ];
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1', 'fleet-2'], openedAt: '2026-09-06T12:10:07.000Z',
  };
  const reply = await jumpShip.run(vesselRequest({
    ...data, requestId: 'remaining-group-emergency-projection', destination: '5143', emergency: true,
  }));
  expect(reply).toHaveProperty('pursuitEmergencyWindow.status', 'offered');
  const protectedView = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1];
  const gmView = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/gmDiscovery/current')?.[1];
  expect(protectedView).toHaveProperty('pursuitEmergencyWindow.navigationRevision', 1);
  expect(gmView?.pursuitEmergencyWindow).toEqual(protectedView?.pursuitEmergencyWindow);
  expect(gmView).toHaveProperty('pursuitEmergencyWindow.groupIds', ['fleet-2']);
  expect(mock.setOptions).toHaveBeenCalledWith('sessions/s1/gmDiscovery/current', {
    mergeFields: expect.arrayContaining(['pursuitEmergencyWindow', 'voyage33Movement']),
  });
  const firstWrite = mock.transactionOperations.findIndex(operation => operation.kind === 'write');
  expect(mock.transactionOperations.slice(firstWrite).every(operation => operation.kind === 'write')).toBe(true);

  // A later, unrelated jump must remove old GM window authority when no group
  // remains at the limit. It still publishes the private Voyage field it owns.
  mock.pursuitEmergencyWindow = undefined;
  mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 2 };
  mock.set.mockClear();
  await jumpShip.run(vesselRequest({ ...data, requestId: 'resolved-window-projection', destination: '5143' }));
  const resolved = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/gmDiscovery/current')?.[1];
  expect(resolved).toHaveProperty('pursuitEmergencyWindow', 'delete-field');
});

describe('Quellon Explorer jump authority', () => {
  type Snapshot = { exists: boolean; get: (key: string) => unknown; data?: () => unknown };
  const explorerCommand = {
    sessionId: 's1', shipId: 'quellon', destination: '5143',
    requestId: '30400000-0000-4000-8000-000000000223', expectedRevision: 0,
  };

  function seatExplorer(options: { readonly memberUid?: string } = {}): void {
    mock.role = 'player';
    mock.activeRoleIds = ['quellon-explorer', 'admiral'];
    mock.activeConsoleRoleId = 'quellon-explorer';
    mock.players = [{ id: 'u1', fields: {
      role: 'player', connected: true, fleetGroupId: 'fleet-1', seatId: 'quellon-explorer',
      assignedRoleId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer',
    } }];
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: unknown) => {
      const snapshot = await base(ref) as Snapshot;
      const path = typeof ref === 'string' ? ref : String((ref as { path?: unknown }).path ?? '');
      if (options.memberUid && path.startsWith('sessions/s1/players/') && !path.endsWith(`/${options.memberUid}`)) {
        return { exists: false, get: () => undefined, data: () => undefined };
      }
      if (path !== 'sessions/s1' && path !== 'sessions/s1/serverState/navigation') return snapshot;
      const fields = (snapshot.data?.() ?? {}) as Record<string, unknown>;
      const augmented: Record<string, unknown> = {
        ...fields,
        shipResources: {
          ...(fields.shipResources as Record<string, unknown>),
          quellon: { ore: 0, fuel: 6, food: 8, water: 6, materials: 0, securityTeams: 1 },
        },
        maintenanceCycles: {
          ...(fields.maintenanceCycles as Record<string, unknown>),
          quellon: { turn: mock.currentTurn, charges: ['jump-drive'], results: {} },
        },
      };
      return { ...snapshot, data: () => augmented, get: (key: string) => augmented[key] };
    });
  }

  it('lets the seated Quellon Explorer commit one Quellon jump and replays a retry without a second jump', async () => {
    // #679: inside the fixture's Coordination window (deadline 12:20), as a player jump now reads it.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    seatExplorer();

    const committed = await jumpShip.run(vesselRequest(explorerCommand));
    expect(committed).toMatchObject({
      status: 'jumped', shipId: 'quellon', origin: '0000', destination: '5143',
      length: 'short', fuelCost: 2, remainingFuel: 4,
      actorUid: 'u1', actorRoleId: 'quellon-explorer', vesselId: 'quellon',
    });
    const sessionWrites = mock.update.mock.calls.filter(([path]) => path === 'sessions/s1');
    expect(sessionWrites).toHaveLength(1);
    expect(sessionWrites[0]?.[1]).toMatchObject({
      'shipResources.quellon.fuel': 4,
      'shipJumpStates.quellon': { lastJumpTurn: 1 },
    });
    const navigation = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1] as
      { shipGalacticCoordinates?: Record<string, string> } | undefined;
    expect(navigation?.shipGalacticCoordinates?.quellon).toBe('5143');

    const receipt = mock.set.mock.calls.find(([path]) =>
      path === `sessions/s1/commandReceipts/${explorerCommand.requestId}`)?.[1];
    expect(receipt).toBeDefined();
    mock.commandReceiptRecord = { fingerprint: receipt?.fingerprint, result: receipt?.result };
    mock.update.mockClear();
    mock.set.mockClear();
    mock.randomInt.mockClear();

    await expect(jumpShip.run(vesselRequest(explorerCommand))).resolves.toEqual(committed);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('rejects the Quellon Explorer jumping another ship without any write', async () => {
    seatExplorer();

    await expect(jumpShip.run(vesselRequest({ ...explorerCommand, shipId: 'aegis' }))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('rejects a caller who is not a session member without any write', async () => {
    seatExplorer({ memberUid: 'u1' });

    await expect(jumpShip.run(vesselRequest(explorerCommand, 'outsider'))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

it('replays a fleet group note receipt as the previous release (0.5.87) stored it', async () => {
  const calls = jumpCallables as unknown as { sendFleetGroupMessage: { run: (request: unknown) => Promise<unknown> } };
  // 0.5.87's receipt, note and replies, captured from this file's harness.
  const command = request({ sessionId: 's1', expectedGroupId: 'fleet-1', requestId: 'note-replay', text: 'Hold at the present system.' });
  const committed = { status: 'committed', groupId: 'fleet-1', messageId: 'note-replay' };
  const receipt = {
    fingerprint: { action: 'send-fleet-group-message', sessionId: 's1', requestId: 'note-replay', actorUid: 'u1',
      instanceId: null, expectedRevision: null, payload: { groupId: 'fleet-1', text: 'Hold at the present system.' } },
    result: committed, createdAt: 'server-time',
  };
  const notesByPrevious = { groupId: 'fleet-1', messages: [{ id: 'note-replay', actorUid: 'u1',
    text: 'Hold at the present system.', sentAt: '2026-11-26T16:29:18.226Z' }], updatedAt: 'server-time' };
  // A fresh note on this branch writes 0.5.87's receipt and note, and nothing else.
  expect(await calls.sendFleetGroupMessage.run(command)).toEqual(committed);
  // The note's send time is the server clock, which the harness cannot reproduce.
  expect(mock.set.mock.calls).toEqual([
    ['sessions/s1/fleetGroupMessages/fleet-1', { ...notesByPrevious, messages: [{ ...notesByPrevious.messages[0],
      sentAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) }] }],
    ['sessions/s1/commandReceipts/note-replay', receipt],
  ]);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
  // 0.5.87's stored receipt and note replay with 0.5.87's own replay reply and no write.
  mock.groupMessages = structuredClone(notesByPrevious);
  mock.commandReceiptRecord = structuredClone(receipt);
  mock.set.mockClear(); mock.update.mockClear(); mock.delete.mockClear(); mock.setOptions.mockClear();
  expect(await calls.sendFleetGroupMessage.run(command)).toEqual(committed);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
  expect(mock.setOptions).not.toHaveBeenCalled();
  expect(mock.groupMessages).toEqual(notesByPrevious);
  expect(mock.commandReceiptRecord).toEqual(receipt);
});

describe('pursuit emergency jump list leaves out ships whose fleet actions are closed', () => {
  const setup = (shepherdSpent: boolean, closure: Record<string, unknown>) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    mock.currentTurn = 2;
    mock.navigationRevision = 8;
    mock.activeVesselIds = ['aegis', 'shepherd'];
    mock.activeRoleIds = ['admiral', 'shepherd-captain'];
    mock.pursuitGroups = { 'fleet-1': 8 };
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['u1', 'u2'] }];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1' } },
    ];
    mock.jumpStates = shepherdSpent ? { shepherd: { emergencyJumpUsed: true } } : {};
    mock.cannibalisations = { aegis: closure };
  };
  const closures = [
    ['reached New Eden through the Ring', { reason: 'reached-new-eden', via: 'ring', cycle: 2 }],
    ['reached New Eden through the Nebula', { reason: 'reached-new-eden', via: 'nebula', cycle: 2 }],
    ['was lost in the Nebula', { reason: 'lost-in-nebula', cycle: 2, populationLost: 0 }],
    ['gave its Reactor to the Station', { reason: 'reactor-given-to-station', cycle: 2 }],
  ] as const;

  it.each(closures)('offers no emergency jump to a ship that %s, so pursuit 10 is not stranded', async (_label, closure) => {
    setup(true, closure);
    const result = await advanceTurn.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'closed-emergency-vessel', expectedTurn: 2,
      overridePhaseTimer: true,
    }));
    expect(result).toMatchObject({ currentTurn: 3, phase: 'failure', gameOutcome: { cause: 'pursuit-limit', cycle: 3 } });
    expect(result).not.toHaveProperty('pursuitEmergencyWindow');
  });

  it('still opens the decision for a ship in play beside a closed one', async () => {
    setup(false, { reason: 'reached-new-eden', via: 'ring', cycle: 2 });
    const result = await advanceTurn.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'in-play-emergency-vessel', expectedTurn: 2,
      overridePhaseTimer: true,
    }));
    expect(result).toMatchObject({ currentTurn: 3, pursuitEmergencyWindow: { status: 'awaiting-gm-decision', cycle: 3 } });
    expect(result).not.toHaveProperty('phase', 'failure');
  });
});

describe('pursuit never threatens a fleet group whose ships have all left play (#604)', () => {
  // fleet-1 holds only the AEGIS, which has left play; fleet-2 holds the Shepherd, still in play.
  const twoGroups = (closedScore: number, closure: Record<string, unknown>) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    mock.currentTurn = 2;
    mock.navigationRevision = 8;
    mock.activeVesselIds = ['aegis', 'shepherd'];
    mock.activeRoleIds = ['admiral', 'shepherd-captain'];
    mock.pursuitGroups = { 'fleet-1': closedScore, 'fleet-2': 2 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.cannibalisations = { aegis: closure };
  };
  const advance = (requestId: string) => advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId, expectedTurn: 2, overridePhaseTimer: true,
  }));
  const writtenPursuit = () => (mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/navigation')?.[1] as Record<string, unknown> | undefined)?.pursuitGroups;
  const closures = [
    ['reached New Eden through the Ring', { reason: 'reached-new-eden', via: 'ring', cycle: 2 }],
    ['reached New Eden through the Nebula', { reason: 'reached-new-eden', via: 'nebula', cycle: 2 }],
    ['was lost in the Nebula', { reason: 'lost-in-nebula', cycle: 2, populationLost: 0 }],
    ['gave its Reactor to the Station', { reason: 'reactor-given-to-station', cycle: 2 }],
  ] as const;

  it.each(closures)('holds the pursuit score of a group whose only ship %s, and still advances the group in play',
    async (_label, closure) => {
      twoGroups(8, closure);
      const result = await advance('left-play-group-holds');
      expect(writtenPursuit()).toEqual({ 'fleet-1': 8, 'fleet-2': 4 });
      expect(result).toMatchObject({ currentTurn: 3 });
      expect(result).not.toHaveProperty('phase', 'failure');
      expect(result).not.toHaveProperty('pursuitEmergencyWindow');
    });

  it('never ends the game in pursuit failure for a group that left play already at the limit', async () => {
    twoGroups(10, { reason: 'reactor-given-to-station', cycle: 1 });
    const result = await advance('left-play-group-at-limit');
    expect(writtenPursuit()).toEqual({ 'fleet-1': 10, 'fleet-2': 4 });
    expect(result).not.toHaveProperty('phase', 'failure');
    expect(result).not.toHaveProperty('gameOutcome');
    expect(result).not.toHaveProperty('pursuitEmergencyWindow');
  });

  it('still advances a group with one ship in play beside one that left play', async () => {
    twoGroups(2, { reason: 'reached-new-eden', via: 'ring', cycle: 2 });
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['u1', 'u2'] }];
    mock.players = mock.players.map((player) => ({ ...player, fields: { ...player.fields, fleetGroupId: 'fleet-1' } }));
    mock.pursuitGroups = { 'fleet-1': 8 };
    mock.jumpStates = { shepherd: { emergencyJumpUsed: true } };
    const result = await advance('mixed-group-advances');
    expect(writtenPursuit()).toEqual({ 'fleet-1': 10 });
    expect(result).toMatchObject({ currentTurn: 3, phase: 'failure', gameOutcome: { cause: 'pursuit-limit', cycle: 3 } });
  });

  it('gives no relief for a malformed closure record: that group still advances and can fail', async () => {
    twoGroups(8, { reason: 'reached-new-eden', cycle: 'soon' });
    const result = await advance('malformed-closure-advances');
    expect(writtenPursuit()).toEqual({ 'fleet-1': 10, 'fleet-2': 4 });
    expect(result).toMatchObject({ currentTurn: 3, phase: 'failure', gameOutcome: { cause: 'pursuit-limit', cycle: 3 } });
  });

  it('ends no game when the only group left at the limit after an emergency jump has left play', async () => {
    // fleet-1 (the AEGIS, in play) takes its emergency jump; fleet-2 (the Dione) left play at 10.
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 10 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.cannibalisations = { dione: { reason: 'reached-new-eden', via: 'nebula', cycle: 1 } };
    mock.charges = [];
    mock.fuel = 0;
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
      navigationRevision: 0, groupIds: ['fleet-1', 'fleet-2'], openedAt: '2026-09-06T12:10:07.000Z',
    };
    const reply = await jumpShip.run(vesselRequest({
      ...data, requestId: 'left-play-group-after-emergency', destination: '5143', emergency: true,
    }));
    expect(reply).toMatchObject({ status: 'jumped', emergency: true, pursuitEmergencyWindowCleared: true });
    expect(reply).not.toHaveProperty('phase', 'failure');
    expect(reply).not.toHaveProperty('gameOutcome');
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ phase: 'failure' }));
  });
});

describe('a pursuit emergency window whose threatened groups have all left play resolves without failure (server review 2, #607)', () => {
  // fleet-1 (the AEGIS) reached the limit and opened the window; its only ship has since left play.
  const leftPlayWindow = () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    mock.currentTurn = 3;
    mock.navigationRevision = 9;
    mock.activeVesselIds = ['aegis', 'shepherd'];
    mock.activeRoleIds = ['admiral', 'shepherd-captain'];
    mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 4 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.cannibalisations = { aegis: { reason: 'reached-new-eden', via: 'nebula', cycle: 3 } };
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision',
      cycle: 3, navigationRevision: 9, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:00.000Z',
    };
  };

  it.each(['offer', 'decline'] as const)('clears the window on a GM %s and keeps the game in play', async (decision) => {
    leftPlayWindow();
    const result = await advanceTurn.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: `left-play-${decision}`, expectedTurn: 3,
      overridePhaseTimer: true, pursuitEmergencyDecision: decision, expectedPursuitNavigationRevision: 9,
    }));
    expect(result).toMatchObject({ currentTurn: 3 });
    expect(result).not.toHaveProperty('phase');
    expect(result).not.toHaveProperty('gameOutcome');
    expect(result).not.toHaveProperty('pursuitEmergencyWindow');
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      pursuitEmergencyWindow: 'delete-field' }));
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ phase: 'failure' }));
  });
});

describe('pursuit holds for a fleet group with no ship left in play, counting destroyed ships (server review 3, #607)', () => {
  // fleet-1 holds the AEGIS and the Quellon; fleet-2 holds the Shepherd, still in play.
  const groups = (score: number) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    mock.currentTurn = 2;
    mock.navigationRevision = 8;
    mock.activeVesselIds = ['aegis', 'quellon', 'shepherd'];
    mock.activeRoleIds = ['admiral', 'quellon-captain', 'shepherd-captain'];
    mock.pursuitGroups = { 'fleet-1': score, 'fleet-2': 2 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis', 'quellon'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
  };
  const advance = (requestId: string) => advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId, expectedTurn: 2, overridePhaseTimer: true,
  }));
  const writtenPursuit = () => (mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/navigation')?.[1] as Record<string, unknown> | undefined)?.pursuitGroups;
  const destroyedQuellon = { quellon: { damagedSystemIds: [], destroyed: true } };

  it('holds the score of a group whose ships reached New Eden or were destroyed, and never fails on it', async () => {
    groups(8);
    mock.cannibalisations = { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 2 } };
    mock.damage = destroyedQuellon;
    const result = await advance('mixed-left-play-holds');
    expect(writtenPursuit()).toEqual({ 'fleet-1': 8, 'fleet-2': 4 });
    expect(result).not.toHaveProperty('phase', 'failure');
    expect(result).not.toHaveProperty('pursuitEmergencyWindow');
  });

  it('never ends the game in pursuit failure for a group whose ships were all destroyed', async () => {
    groups(10);
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['quellon'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['aegis', 'shepherd'], memberUids: ['u2'] },
    ];
    mock.damage = destroyedQuellon;
    const result = await advance('all-destroyed-at-limit');
    expect(writtenPursuit()).toEqual({ 'fleet-1': 10, 'fleet-2': 4 });
    expect(result).not.toHaveProperty('phase', 'failure');
    expect(result).not.toHaveProperty('gameOutcome');
    expect(result).not.toHaveProperty('pursuitEmergencyWindow');
  });

  it('still advances and can fail a group whose destroyed ship sits beside a ship still in play', async () => {
    groups(8);
    mock.damage = destroyedQuellon;
    mock.jumpStates = { aegis: { emergencyJumpUsed: true } };
    const result = await advance('destroyed-beside-in-play');
    expect(writtenPursuit()).toEqual({ 'fleet-1': 10, 'fleet-2': 4 });
    expect(result).toMatchObject({ currentTurn: 3, phase: 'failure', gameOutcome: { cause: 'pursuit-limit', cycle: 3 } });
  });
});

// #629 (coordinator follow-up): at the cycle advance a group's score credits only its ships in play.
it('refunds the distance of a group\'s destroyed leader at the cycle advance (#629)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
  mock.currentTurn = 2;
  mock.navigationRevision = 8;
  mock.activeVesselIds = ['aegis', 'quellon', 'shepherd'];
  mock.activeRoleIds = ['admiral', 'quellon-captain', 'shepherd-captain'];
  // Fleet 1 reached 8378 (depth 6) with the Quellon, which was destroyed there; the AEGIS is at 1413.
  mock.coordinate = '1413';
  mock.coordinates = { quellon: '8378' };
  mock.damage = { quellon: { damagedSystemIds: [], destroyed: true } };
  mock.pursuitGroups = { 'fleet-1': 1, 'fleet-2': 2 };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis', 'quellon'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
  ];

  await advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'refund-destroyed-leader', expectedTurn: 2, overridePhaseTimer: true,
  }));

  const written = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1] as
    Record<string, unknown> | undefined;
  // Fleet 1: 1 + 2 + (6 - 1); fleet 2: 2 + 2.
  expect(written).toMatchObject({ pursuitGroups: { 'fleet-1': 8, 'fleet-2': 4 } });
});

describe('a failed-jump adjudication that settles the fleet keeps its frozen ending (srvfix3 finding 3)', () => {
  it('does not write a pursuit failure over the success its damage committed', async () => {
    // Fleet 2's Dione crossed the Ring. Fleet 1's AEGIS, at pursuit 10 with no emergency jump left, is the
    // last ship in play; its adjudicated damage destroys it on arrival at the Level 5 Survivable Planet,
    // where pursuit does not fall.
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral', 'dione-captain'];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 2 };
    mock.cannibalisations = { dione: { reason: 'reached-new-eden', via: 'ring', cycle: 1 } };
    mock.damage = { aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: false } };
    mock.coordinate = '4454';
    mock.fuel = 1;
    mock.jumpStates = { aegis: { lastFailureRequestId: 'settling-failure', emergencyJumpUsed: true } };
    mock.jumpFailures = {
      'settling-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'settling-failure', shipId: 'aegis', origin: '4454', destination: '6964',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
    mock.randomInt.mockReturnValue(6);

    const reply = await adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'settling-adjudication',
      expectedRevision: 0, failureRequestId: 'settling-failure', destination: '6964', consequence: 'full-d6-damage',
    }));

    expect(reply).not.toHaveProperty('gameOutcome');
    expect(reply).not.toHaveProperty('pursuitEmergencyWindow');
    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    expect(session).toMatchObject({
      'shipDamage.aegis': expect.objectContaining({ destroyed: true }),
      phase: 'debrief',
      gameOutcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 1 },
      debriefSnapshot: expect.objectContaining({ result: 'success', outcome: expect.objectContaining({ candidateCode: 'N' }) }),
    });
  });
});

describe('a settled-fleet ledger counts the destroyed ship at its population after the damage (srvfix3 finding 4)', () => {
  it('counts the AEGIS after the casualty its adjudicated damage took before it was destroyed', async () => {
    // Fleet 2's Dione crossed the Ring; the AEGIS, the last ship in play, has one undamaged system left.
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral', 'dione-captain'];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 2 };
    mock.cannibalisations = { dione: { reason: 'reached-new-eden', via: 'ring', cycle: 1 } };
    mock.survivors = { aegis: 2_500, dione: 90_000 };
    mock.damage = { aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => systemId !== 'storage'), destroyed: false } };
    mock.fuel = 1;
    mock.jumpStates = { aegis: { lastFailureRequestId: 'ledger-failure' } };
    mock.jumpFailures = {
      'ledger-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'ledger-failure', shipId: 'aegis', origin: '0000', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
    mock.randomInt.mockReturnValue(6);

    await adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'ledger-adjudication',
      expectedRevision: 0, failureRequestId: 'ledger-failure', destination: '9997', consequence: 'full-d6-damage',
    }));

    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    // The Storage hit moved the AEGIS from 2,500 to 2,000 people; then the next card destroyed it.
    expect(session).toMatchObject({
      'shipSurvivors.aegis': 2_000,
      'shipDamage.aegis': expect.objectContaining({ destroyed: true }),
      phase: 'debrief',
      survivorOutcome: expect.objectContaining({ fleetShipPopulation: 92_000, finalSurvivors: 92_000,
        survivingShipIds: ['dione'], lostOrDestroyedShipIds: ['aegis'] }),
    });
  });
});

describe('a pursuit-limit failure ledger counts the ship at its population after the jump hit (#618 item 2)', () => {
  it('counts the AEGIS after the casualty its adjudicated damage took on the jump that ended the game', async () => {
    // The AEGIS, the fleet's only ship, is at pursuit 10 with no emergency jump left. Its adjudicated
    // jump arrives at the Level 5 Survivable Planet, where pursuit does not fall, so the game fails;
    // one damage card hits Storage first.
    mock.activeVesselIds = ['aegis'];
    mock.activeRoleIds = ['admiral'];
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] }];
    mock.players = [{ id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } }];
    mock.pursuitGroups = { 'fleet-1': 10 };
    mock.survivors = { aegis: 2_500 };
    mock.damage = { aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => systemId !== 'storage'), destroyed: false } };
    mock.coordinate = '4454';
    mock.fuel = 1;
    mock.jumpStates = { aegis: { lastFailureRequestId: 'limit-failure', emergencyJumpUsed: true } };
    mock.jumpFailures = {
      'limit-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'limit-failure', shipId: 'aegis', origin: '4454', destination: '6964',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
    mock.randomInt.mockReturnValue(1);

    await adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'limit-adjudication',
      expectedRevision: 0, failureRequestId: 'limit-failure', destination: '6964', consequence: 'full-d6-damage',
    }));

    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    // The Storage hit moved the AEGIS from 2,500 to 2,000 people before the pursuit failure was recorded.
    expect(session).toMatchObject({
      'shipSurvivors.aegis': 2_000,
      'shipDamage.aegis': expect.objectContaining({ destroyed: false }),
      phase: 'failure',
      gameOutcome: expect.objectContaining({ result: 'failure', cause: 'pursuit-limit' }),
      survivorOutcome: expect.objectContaining({ fleetShipPopulation: 2_000, finalSurvivors: 2_000 }),
    });
  });

  it('counts the AEGIS after its emergency jump damage when another group at the limit then fails the game', async () => {
    // Both groups are at pursuit 10. The AEGIS takes fleet 1's emergency jump; fleet 2's Shepherd has
    // already spent its own, so the game fails. The jump damages the Jump Drive and Storage, the AEGIS's
    // last undamaged systems: 2,500 people become 1,500.
    mock.activeVesselIds = ['aegis', 'shepherd'];
    mock.activeRoleIds = ['admiral', 'shepherd-captain'];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.charges = [];
    mock.fuel = 0;
    mock.pursuitGroups = { 'fleet-1': 10, 'fleet-2': 10 };
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
      navigationRevision: 0, groupIds: ['fleet-1', 'fleet-2'], openedAt: '2026-09-06T12:10:07.000Z',
    };
    mock.jumpStates = { shepherd: { emergencyJumpUsed: true } };
    mock.survivors = { aegis: 2_500, shepherd: 40_000 };
    mock.damage = { aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => systemId !== 'storage' && systemId !== 'jump-drive'), destroyed: false } };

    await jumpShip.run(vesselRequest({ ...data, requestId: 'emergency-then-limit', destination: '5143', emergency: true }));

    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    expect(session).toMatchObject({
      'shipSurvivors.aegis': 1_500,
      phase: 'failure',
      gameOutcome: expect.objectContaining({ result: 'failure', cause: 'pursuit-limit' }),
      survivorOutcome: expect.objectContaining({ fleetShipPopulation: 41_500, finalSurvivors: 41_500 }),
    });
  });
});

// #630 (absorbing #632): the failed-jump adjudication drew its damage die
// before it checked whether the ship could be destroyed, so a refusal revealed
// a destroying result and the retry rolled again. A damage consequence now
// checks every refusal first, whatever the die would be.
describe('#630 a damage adjudication refuses before any die is drawn', () => {
  function adjudicationFixture(): void {
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral', 'dione-captain'];
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1'] }];
    mock.grantedShipId = 'dione';
    mock.coordinate = '9997';
    // Dione has its whole deck left, so this hit could not even destroy it.
    mock.damage = { dione: { damagedSystemIds: [], destroyed: false } };
    mock.dioneFuel = 1;
    mock.jumpStates = { dione: { lastFailureRequestId: 'press-failure' } };
    mock.jumpFailures = {
      'press-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'press-failure', shipId: 'dione', origin: '0000', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
  }
  const adjudicate = () => jumpCallables.adjudicateFailedJump.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'refused-adjudication',
    expectedRevision: 0, failureRequestId: 'press-failure', destination: '9997', consequence: 'full-d6-damage',
  }));

  it('refuses over a broken craft custody record, naming the craft and the Coordination Phase remedy', async () => {
    adjudicationFixture();
    mock.shuttleFields = {
      shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' }],
      // A custody record naming a player with no record fails closed.
      shuttleControl: { 'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
        ownerUid: 'ghost', holderUid: 'ghost', revision: 1 } },
    };

    await expect(adjudicate()).rejects.toThrow(
      // #624: no Press Officer is seated, so the remedy is the facilitator's reclaim, not a handoff.
      /SNN Press Shuttle custody record does not match.*In the Coordination Phase, have the facilitator use Reclaim control/);
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  // 0.6.4 (release 0.6.3 security review N6): the raw text names no crew member and no ship.
  it('refuses when a crew member\'s escape record is malformed, naming no one', async () => {
    adjudicationFixture();
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1', 'dione-1'] }];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'dione-1', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', displayName: 'Laura',
        assignedRoleId: 'dione-captain', escapeState: { status: 'pending' } } },
    ];

    const refusal = await adjudicate().catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ message: expect.stringMatching(/^A crew member's escape record cannot be read/) });
    expect((refusal as Error).message).not.toMatch(/Laura|dione/i);
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

describe('#611 jump damage handles a craft nobody holds as the Wolf attack does', () => {
  // b2srvfix finding 7: a ship that has left play is no host, even at the destination.
  it('loses the Press shuttle with the wreck when the only ship at the destination has left play (#630)', async () => {
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral'];
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1'] }];
    mock.grantedShipId = 'dione';
    mock.coordinate = '9997';
    mock.damage = { dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId)
      .filter((systemId) => systemId !== 'storage'), destroyed: false } };
    mock.dioneFuel = 1;
    mock.jumpStates = { dione: { lastFailureRequestId: 'press-failure' } };
    mock.jumpFailures = {
      'press-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'press-failure', shipId: 'dione', origin: '0000', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
    mock.cannibalisations = { aegis: { reason: 'reached-new-eden', cycle: 1, via: 'ring' } };
    mock.shuttleFields = {
      shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' }],
      shuttleControl: {},
    };
    mock.randomInt.mockReturnValue(6);

    await jumpCallables.adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'press-adjudication-closed',
      expectedRevision: 0, failureRequestId: 'press-failure', destination: '9997', consequence: 'full-d6-damage',
    }));

    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    expect(session).toMatchObject({ 'shipDamage.dione': expect.objectContaining({ destroyed: true }) });
    // #630: left docked at the wreck it would block the next Team Phase; it is lost with Dione instead.
    expect(session.shuttleDockings).toEqual([]);
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/shuttleControlAudit/unheld.damage-destroyed-dione',
      expect.objectContaining({ unheldCraftAtDestroyedHosts: { parked: [], lost: ['snn-press-shuttle'] } }));
  });

  it('parks the SNN Press shuttle on a living ship at the destination when jump damage destroys Dione', async () => {
    // An 18-player roster without the optional Press Officer: the Press shuttle
    // starts at Dione and nobody holds it. The AEGIS already waits at 9997.
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral'];
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1'] }];
    mock.grantedShipId = 'dione';
    mock.coordinate = '9997';
    mock.damage = { dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(({ systemId }) => systemId)
      .filter((systemId) => systemId !== 'storage'), destroyed: false } };
    mock.dioneFuel = 1;
    mock.jumpStates = { dione: { lastFailureRequestId: 'press-failure' } };
    mock.jumpFailures = {
      'press-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'press-failure', shipId: 'dione', origin: '0000', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
    mock.shuttleFields = {
      shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' }],
      shuttleControl: {},
      shuttleVisitLog: [
        { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: 'SESSION START' },
      ],
    };
    mock.randomInt.mockReturnValue(6);

    await jumpCallables.adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'press-adjudication',
      expectedRevision: 0, failureRequestId: 'press-failure', destination: '9997', consequence: 'full-d6-damage',
    }));

    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    expect(session).toMatchObject({ 'shipDamage.dione': expect.objectContaining({ destroyed: true }) });
    expect(session.shuttleDockings).toEqual([expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' })]);
    expect(session.shuttleControl ?? {}).not.toHaveProperty('snn-press-shuttle');
    expect(session.retainedShuttles ?? {}).not.toHaveProperty('snn-press-shuttle');
    // Members read damage draws; which ships share the destination is facilitator-only.
    const draw = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/damageDraws/damage-destroyed-dione')?.[1];
    expect(draw).toMatchObject({ type: 'ship-destroyed', shipId: 'dione' });
    expect(draw).not.toHaveProperty('unheldCraftAtDestroyedHosts');
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/shuttleControlAudit/unheld.damage-destroyed-dione', expect.objectContaining({
      type: 'unheld-craft-at-destroyed-host', shipId: 'dione',
      unheldCraftAtDestroyedHosts: {
        parked: [expect.objectContaining({ shuttleId: 'snn-press-shuttle', fromShipId: 'dione', hostShipId: 'aegis' })],
        lost: [],
      },
    }));
  });
});

describe('pursuit changes once per fleet-group jump, by the distance the group gained (#626)', () => {
  const navigationPursuit = () => (mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/navigation')?.[1] as Record<string, unknown> | undefined)?.pursuitGroups;

  it.each(['a facilitator move', 'a ship jump', 'an adjudicated failed jump'] as const)(
    'leaves pursuit unchanged when %s follows the group into a system it already reached', async (route) => {
      // Dione already jumped the group one system out; its score was recalculated then.
      mock.coordinates = { dione: '5143' };
      mock.pursuitGroups = { 'fleet-1': 1 };
      if (route === 'a facilitator move') {
        await expect(moveShipToLocation.run(vesselRequest({ ...data, requestId: 'follow-move', destination: '5143' })))
          .resolves.toMatchObject({ destination: '5143' });
      } else if (route === 'a ship jump') {
        await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'follow-jump', destination: '5143' })))
          .resolves.toMatchObject({ status: 'jumped', destination: '5143' });
      } else {
        mock.jumpStates = { aegis: { lastFailureRequestId: 'follow-failure' } };
        mock.jumpFailures = { 'follow-failure': {
          type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
          requestId: 'follow-failure', shipId: 'aegis', origin: '0000', destination: '5143',
          failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: mock.fuel,
        } };
        await expect(adjudicateFailedJump.run(request({
          sessionId: 's1', instanceId: 'bridge', requestId: 'follow-adjudication', expectedRevision: 0,
          failureRequestId: 'follow-failure', destination: '5143', consequence: 'full-d6-damage',
        }))).resolves.toMatchObject({ status: 'jumped', destination: '5143' });
      }
      expect(navigationPursuit()).toEqual({ 'fleet-1': 1 });
    },
  );

  it('reduces pursuit by one when the group goes one system deeper, not by the full depth again', async () => {
    mock.coordinate = '5143';
    mock.coordinates = Object.fromEntries(['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
      .map((shipId) => [shipId, '5143']));
    // Cycle 3 at depth 1: 6 - 1 = 5. At depth 2 it is 6 - 2 = 4.
    mock.pursuitGroups = { 'fleet-1': 5 };
    await expect(moveShipToLocation.run(vesselRequest({ ...data, requestId: 'deeper-move', destination: '9997' })))
      .resolves.toMatchObject({ destination: '9997' });
    expect(navigationPursuit()).toEqual({ 'fleet-1': 4 });
  });
});

// b2fix4 finding 3: a mid-cycle movement that raises a group to pursuit 10
// opens the facilitator's emergency decision whatever order the ships jumped
// in. A ship that already jumped this cycle, including the one that just
// moved, can still take its once-per-game emergency jump.
describe('a movement rise to pursuit 10 offers the emergency decision after other ships jumped (b2fix4 finding 3)', () => {
  it('opens the decision, not a failure, when every other ship of the group already jumped this cycle', async () => {
    mock.coordinate = '5143';
    mock.pursuitGroups = { 'fleet-1': 9 };
    mock.jumpStates = Object.fromEntries(['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
      .map((shipId) => [shipId, { lastJumpTurn: 1 }]));

    const reply = await jumpShip.run(vesselRequest({ ...data, requestId: 'retreat-to-start', destination: '0000' }));

    expect(reply).toMatchObject({ status: 'jumped', destination: '0000',
      pursuitEmergencyWindow: { status: 'awaiting-gm-decision', cycle: 1 } });
    expect(reply).not.toHaveProperty('gameOutcome');
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ phase: 'failure' }));
  });

  it('opens the decision when only the ship that just moved has its emergency jump left', async () => {
    mock.coordinate = '5143';
    mock.pursuitGroups = { 'fleet-1': 9 };
    mock.jumpStates = Object.fromEntries(['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
      .map((shipId) => [shipId, { emergencyJumpUsed: true }]));

    const reply = await jumpShip.run(vesselRequest({ ...data, requestId: 'last-emergency-left', destination: '0000' }));

    expect(reply).toMatchObject({ status: 'jumped',
      pursuitEmergencyWindow: { status: 'awaiting-gm-decision', cycle: 1 } });
    expect(reply).not.toHaveProperty('gameOutcome');
  });
});

// b2fix4 finding 5: a facilitator move that raises a group to pursuit 10 runs
// the same after-movement decision as a jump, so play never continues under a
// "game over" pursuit track with no decision.
describe('a facilitator move that raises a group to pursuit 10 opens the decision (b2fix4 finding 5)', () => {
  const navigationWrite = () => mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/navigation')?.[1] as Record<string, unknown> | undefined;

  it('opens the facilitator emergency decision', async () => {
    mock.coordinate = '5143';
    mock.pursuitGroups = { 'fleet-1': 9 };

    const reply = await moveShipToLocation.run(vesselRequest({ ...data, requestId: 'move-back-to-start', destination: '0000' }));

    expect(reply).toMatchObject({ destination: '0000',
      pursuitEmergencyWindow: { status: 'awaiting-gm-decision', cycle: 1 } });
    expect(reply).not.toHaveProperty('gameOutcome');
    expect(navigationWrite()).toMatchObject({ pursuitGroups: { 'fleet-1': 10 },
      pursuitEmergencyWindow: { status: 'awaiting-gm-decision', groupIds: ['fleet-1'] } });
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      pursuitEmergencyWindow: expect.objectContaining({ status: 'awaiting-gm-decision' }),
    }));
  });

  it('records the pursuit-limit failure when no ship of the group can take an emergency jump', async () => {
    mock.coordinate = '5143';
    mock.pursuitGroups = { 'fleet-1': 9 };
    mock.jumpStates = Object.fromEntries(['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
      .map((shipId) => [shipId, { emergencyJumpUsed: true }]));

    const reply = await moveShipToLocation.run(vesselRequest({ ...data, requestId: 'move-back-no-emergency', destination: '0000' }));

    // The reply's phase is its action envelope's; the outcome and the session say the game ended.
    expect(reply).toMatchObject({ gameOutcome: { cause: 'pursuit-limit', cycle: 1 } });
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      phase: 'failure', gameOutcome: expect.objectContaining({ cause: 'pursuit-limit' }),
    }));
  });
});

// #629: a confirmed split re-bases each part on its own distance, which can bring the
// part left nearer 0000 to pursuit 10. Pursuit at 10 ends the game unless an emergency
// jump is offered, so the split runs the same decision as a move or jump (b2fix4 finding 5).
describe('a confirmed split that re-bases a part to pursuit 10 opens the decision (#629)', () => {
  const confirm = (requestId: string) => (jumpCallables as unknown as {
    confirmFleetPartition: { run: (request: unknown) => Promise<unknown> };
  }).confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', requestId, expectedNavigationRevision: 0 }));
  const navigationWrite = () => mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/navigation')?.[1] as Record<string, unknown> | undefined;

  it('opens the facilitator emergency decision for the part at 10', async () => {
    // The AEGIS stands at 1413 (depth 1); the rest of fleet 1 stayed at 0000.
    mock.coordinate = '1413';
    mock.pursuitGroups = { 'fleet-1': 9 };

    await confirm('split-to-ten');

    expect(navigationWrite()).toMatchObject({ pursuitGroups: { 'fleet-1': 9, 'fleet-2': 10 },
      pursuitEmergencyWindow: { status: 'awaiting-gm-decision', groupIds: ['fleet-2'] } });
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      pursuitEmergencyWindow: expect.objectContaining({ status: 'awaiting-gm-decision' }),
    }));
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ phase: 'failure' }));
  });

  it('records the pursuit-limit failure when no ship of that part can take an emergency jump', async () => {
    mock.coordinate = '1413';
    mock.pursuitGroups = { 'fleet-1': 9 };
    mock.jumpStates = Object.fromEntries(['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
      .map((shipId) => [shipId, { emergencyJumpUsed: true }]));

    await confirm('split-to-ten-no-emergency');

    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      phase: 'failure', gameOutcome: expect.objectContaining({ cause: 'pursuit-limit', cycle: 1 }),
    }));
  });

  // #607 reading (srvfix finding 3): a part with no ship left in play has nothing to surround.
  // Coordinator follow-up: such a part holds the source score instead of being re-based.
  it('holds the score of a part with no ship left in play, and opens no decision for it', async () => {
    mock.coordinate = '1413';
    mock.pursuitGroups = { 'fleet-1': 9 };
    mock.damage = Object.fromEntries(['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
      .map((shipId) => [shipId, { damagedSystemIds: [], destroyed: true }]));

    await confirm('split-wrecks-hold');

    expect(navigationWrite()).toMatchObject({ pursuitGroups: { 'fleet-1': 9, 'fleet-2': 9 } });
    expect(navigationWrite()).not.toHaveProperty('pursuitEmergencyWindow');
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ phase: 'failure' }));
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      pursuitEmergencyWindow: expect.anything() }));
  });

  it('opens nothing when the re-based parts stay below 10', async () => {
    mock.coordinate = '1413';
    mock.pursuitGroups = { 'fleet-1': 8 };

    await confirm('split-below-ten');

    expect(navigationWrite()).toMatchObject({ pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9 } });
    expect(navigationWrite()).not.toHaveProperty('pursuitEmergencyWindow');
    expect(mock.update).not.toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      pursuitEmergencyWindow: expect.anything() }));
  });
});

// #629 (coordinator follow-up): a destroyed ship does not count toward its group's distance.
it('measures a facilitator move from the ships still in play, not a destroyed deeper ship (#629)', async () => {
  // The Quellon led fleet 1 to 8378 (depth 6) and was destroyed there; the AEGIS is at 1413.
  mock.coordinate = '1413';
  mock.coordinates = { quellon: '8378' };
  mock.damage = { quellon: { damagedSystemIds: [], destroyed: true } };
  mock.pursuitGroups = { 'fleet-1': 3 };

  await moveShipToLocation.run(vesselRequest({ ...data, requestId: 'move-past-wreck', destination: '9997' }));

  // Credited 6, now 2 in play (AEGIS at 9997): 3 + 4.
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    pursuitGroups: { 'fleet-1': 7 }, pursuitGroupDistances: { 'fleet-1': 2 },
  }));
});

// #629 (coordinator follow-up): a rejoin never takes the score of a part with no ship in play.
it('keeps the in-play part\'s score when it rejoins a part whose ships were all destroyed (#629)', async () => {
  const wrecks = ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
  mock.fleetPartitionRevision = 1;
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: wrecks, memberUids: [] },
  ];
  mock.damage = Object.fromEntries(wrecks.map((shipId) => [shipId, { damagedSystemIds: [], destroyed: true }]));
  mock.pursuitGroups = { 'fleet-1': 3, 'fleet-2': 6 };

  await (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-wrecks',
      expectedNavigationRevision: 0 }));

  expect(mock.set).toHaveBeenCalledWith('sessions/s1/serverState/navigation', expect.objectContaining({
    pursuitGroups: { 'fleet-1': 3 },
  }));
});

// #645 (plot-views review F3): a scout taxi berths a passenger on the host ship of the other part. When the
// parts rejoin and the passenger's own role ship is in the merged part again, the berth goes back to that ship,
// so their projection (and console) names the ship their role serves, not the host they visited.
describe('a taxi berth through a fleet rejoin (#645 F3)', () => {
  const confirm = () => (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition;
  const writtenGroup = (id: string) => mock.set.mock.calls.find(([path]) => path === `sessions/s1/fleetGroups/${id}`)?.[1] as
    { memberUids?: string[]; memberShipIds?: Record<string, string> } | undefined;
  const projection = (uid: string) => mock.set.mock.calls.find(([path]) => path === `sessions/s1/playerDiscoveries/${uid}`)?.[1] as
    { shipId?: string; groupId?: string } | undefined;

  beforeEach(() => {
    mock.fleetPartitionRevision = 1;
    mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 3 };
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: 'admiral' } },
      { id: 'u3', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'dione-captain', seatId: 'dione-captain' } },
      // The Wing Commander serves the AEGIS and was taxied to the Shepherd's part.
      { id: 'u4', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'wing-commander',
        seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander' } },
    ];
  });

  it('moves an ex-passenger\'s berth back to their role ship when its part rejoins theirs', async () => {
    // Every ship is at 0000, so the AEGIS's part and the Shepherd's part rejoin.
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'], memberShipIds: { u2: 'aegis' } },
      { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u3', 'u4'],
        memberShipIds: { u3: 'dione', u4: 'shepherd' } },
    ];

    await expect(confirm().run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-berth',
      expectedNavigationRevision: 0 }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1'] });

    expect(writtenGroup('fleet-1')?.memberShipIds).toEqual({ u2: 'aegis', u3: 'dione', u4: 'aegis' });
    expect(projection('u4')).toMatchObject({ groupId: 'fleet-1', shipId: 'aegis' });
    expect(projection('u3')).toMatchObject({ groupId: 'fleet-1', shipId: 'dione' });
  });

  it('keeps the taxi berth when the parts that rejoin do not hold the passenger\'s role ship', async () => {
    // The AEGIS's part is at 1413; only the Dione's and the Shepherd's parts rejoin at 0000.
    mock.coordinate = '1413';
    mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 3, 'fleet-3': 4 };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'], memberShipIds: { u2: 'aegis' } },
      { id: 'fleet-2', vesselIds: ['dione', 'icebreaker'], memberUids: ['u3'], memberShipIds: { u3: 'dione' } },
      { id: 'fleet-3', vesselIds: ['shepherd', 'quellon', 'refinery-124'], memberUids: ['u4'], memberShipIds: { u4: 'shepherd' } },
    ];
    mock.players = mock.players.map(player => player.id === 'u4'
      ? { ...player, fields: { ...player.fields, fleetGroupId: 'fleet-3' } } : player);

    await expect(confirm().run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-keep-taxi',
      expectedNavigationRevision: 0 }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1', 'fleet-2'] });

    expect(writtenGroup('fleet-2')?.memberShipIds).toEqual({ u3: 'dione', u4: 'shepherd' });
    expect(projection('u4')).toMatchObject({ groupId: 'fleet-2', shipId: 'shepherd' });
  });

  // Review N2: the passenger's own part can be the one that survives the merge (the lowest id), and the parts
  // can rejoin anywhere, so the projection's 1413 is not a stale 0000.
  it('moves the berth back when the passenger\'s part survives the merge, at the rejoin coordinate', async () => {
    mock.coordinate = '1413';
    mock.coordinates = { dione: '1413', icebreaker: '1413', shepherd: '1413', quellon: '1413', 'refinery-124': '1413' };
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u1', 'u3', 'u4'],
        memberShipIds: { u3: 'dione', u4: 'shepherd' } },
      { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['u2'], memberShipIds: { u2: 'aegis' } },
    ];
    mock.players = mock.players.map(player => ({ ...player, fields: { ...player.fields,
      fleetGroupId: player.id === 'u2' ? 'fleet-2' : 'fleet-1' } }));

    await expect(confirm().run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-survivor',
      expectedNavigationRevision: 0 }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1'] });

    expect(writtenGroup('fleet-1')?.memberShipIds).toEqual({ u2: 'aegis', u3: 'dione', u4: 'aegis' });
    expect(projection('u4')).toMatchObject({ groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '1413' });
  });

  // Review N2: the role ship is the one the server reads for the member (`playerShipId`), not the printed
  // ship of their original role. An ended role awaiting re-role, and a Wolf Commander (no vessel), have none.
  it('keeps the taxi berth of a member whose role has ended or has no ship of its own', async () => {
    mock.players = [...mock.players,
      { id: 'u5', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'wing-commander',
        replacementRoleId: 'wolf-commander' } },
      { id: 'u6', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'admiral',
        replacementStatus: 'awaiting-re-role' } },
    ];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'], memberShipIds: { u2: 'aegis' } },
      { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u3', 'u4', 'u5', 'u6'],
        memberShipIds: { u3: 'dione', u4: 'shepherd', u5: 'shepherd', u6: 'shepherd' } },
    ];

    await expect(confirm().run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-ended-roles',
      expectedNavigationRevision: 0 }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1'] });

    expect(writtenGroup('fleet-1')?.memberShipIds).toEqual({ u2: 'aegis', u3: 'dione', u4: 'aegis', u5: 'shepherd', u6: 'shepherd' });
  });

  // Review S1: a destroyed ship stays in its part's vessels. A passenger whose role ship was destroyed while
  // they were away is not put back aboard the wreck; they stay on the host that carried them.
  it('keeps an ex-passenger off their destroyed role ship when the parts rejoin', async () => {
    mock.damage = { dione: { damagedSystemIds: [], destroyed: true } };
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: 'admiral' } },
      // The Dione engineer was taxied to the Shepherd's part; the Dione was destroyed while they were away.
      { id: 'u3', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'dione-engineer',
        seatId: 'dione-engineer', escapeState: { shipId: 'dione', status: 'pending', destructionEventId: 'd1', revision: 1 } } },
    ];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1', 'u2'], memberShipIds: { u2: 'aegis' } },
      { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u3'],
        memberShipIds: { u3: 'shepherd' } },
    ];

    await expect(confirm().run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-wreck',
      expectedNavigationRevision: 0 }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1'] });

    expect(writtenGroup('fleet-1')?.memberShipIds).toEqual({ u2: 'aegis', u3: 'shepherd' });
    expect(projection('u3')).toMatchObject({ groupId: 'fleet-1', shipId: 'shepherd' });
  });

  it('refuses a player who is not the facilitator and moves no berth', async () => {
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1', 'u2'], memberShipIds: { u2: 'aegis' } },
      { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'], memberUids: ['u3', 'u4'],
        memberShipIds: { u3: 'dione', u4: 'shepherd' } },
    ];

    await expect(confirm().run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-berth-wrong-actor',
      expectedNavigationRevision: 0 }, 'u4'))).rejects.toMatchObject({ code: expect.stringMatching(/permission-denied|unauthenticated/) });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.delete).not.toHaveBeenCalled();
  });
});

// b2fix4 finding 6: the left-play rule reads the session with the jump's own
// damage applied, so an adjudicated jump that raises its group to 10 and
// destroys the group's last ship in play records no pursuit-limit failure.
describe('an adjudicated jump that destroys its group\'s last ship never fails the game on pursuit (b2fix4 finding 6)', () => {
  it('exempts the group the jump damage took out of play', async () => {
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral', 'dione-captain'];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.pursuitGroups = { 'fleet-1': 9, 'fleet-2': 2 };
    mock.coordinate = '5143';
    mock.coordinates = { dione: '9997' };
    mock.damage = { aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId)
      .filter((systemId) => systemId !== 'storage'), destroyed: false } };
    mock.fuel = 1;
    mock.jumpStates = { aegis: { lastFailureRequestId: 'retreat-failure', emergencyJumpUsed: true } };
    mock.jumpFailures = {
      'retreat-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'retreat-failure', shipId: 'aegis', origin: '5143', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };
    mock.randomInt.mockReturnValue(6);

    // Wrong location: back to 0000, which raises fleet 1 to 10; the damage destroys the AEGIS.
    const reply = await adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'retreat-adjudication',
      expectedRevision: 0, failureRequestId: 'retreat-failure', destination: '0000', consequence: 'full-d6-damage',
    }));

    expect(reply).not.toHaveProperty('gameOutcome');
    expect(reply).not.toHaveProperty('pursuitEmergencyWindow');
    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    expect(session).toMatchObject({ 'shipDamage.aegis': expect.objectContaining({ destroyed: true }) });
    expect(session).not.toHaveProperty('gameOutcome');
    expect(session).not.toHaveProperty('phase', 'failure');
  });
});

// b2fix5 R3: the after-movement decision also reads the unrest and mutiny the
// jump's own hit writes. A ship the hit drives into mutiny cannot take the
// emergency jump, so with no other ship able to, the pursuit limit ends the game.
describe('an adjudicated jump whose hit causes a mutiny counts that ship out of the emergency jump (b2fix5 R3)', () => {
  const resolvedMutiny = { status: 'resolved', revision: 1, triggerUnrest: 8, triggeredAt: '2026-09-06T11:00:00.000Z',
    reduction: 1, recoveryRequestId: 'captain-recovery', recoveredAt: '2026-09-06T11:30:00.000Z' };
  it.each([
    { label: 'unrest rising to 8', unrest: 6, mutinies: {} },
    { label: 'a renewed rise after a recovered mutiny', unrest: 8, mutinies: { aegis: resolvedMutiny } },
  ])('records the pursuit-limit failure on $label', async ({ unrest, mutinies }) => {
    mock.activeVesselIds = ['aegis', 'dione'];
    mock.activeRoleIds = ['admiral', 'dione-captain'];
    mock.fleetGroups = [
      { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['u2'] },
    ];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.pursuitGroups = { 'fleet-1': 9, 'fleet-2': 2 };
    mock.coordinate = '5143';
    mock.coordinates = { dione: '9997' };
    mock.survivors = { aegis: 750, dione: 100_000 };
    mock.unrest = { aegis: unrest };
    mock.mutinies = mutinies;
    mock.fuel = 1;
    mock.jumpStates = { aegis: { lastFailureRequestId: 'mutiny-failure' } };
    mock.jumpFailures = {
      'mutiny-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'mutiny-failure', shipId: 'aegis', origin: '5143', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 1, requiredFuel: 3,
      },
    };

    // Wrong location: back to 0000, which raises fleet 1 to 10; the hit empties the AEGIS.
    const reply = await adjudicateFailedJump.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'mutiny-adjudication',
      expectedRevision: 0, failureRequestId: 'mutiny-failure', destination: '0000', consequence: 'full-d6-damage',
    }));

    const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
    expect(session).toMatchObject({ 'shipSurvivors.aegis': 0, 'shipUnrest.aegis': unrest + 2,
      'shipMutinies.aegis': expect.objectContaining({ status: 'active' }) });
    expect(session['shipDamage.aegis']).toMatchObject({ destroyed: false });
    expect(reply).not.toHaveProperty('pursuitEmergencyWindow');
    expect(reply).toMatchObject({ gameOutcome: { cause: 'pursuit-limit', cycle: 1 } });
    expect(session).toMatchObject({ phase: 'failure', gameOutcome: expect.objectContaining({ cause: 'pursuit-limit' }) });
  });
});

// b2fix5 R6: a facilitator move is refused while the emergency decision is
// open, so a move never has an open window to carry forward or clear.
it('refuses a facilitator move while the pursuit emergency decision is open and writes nothing (b2fix5 R6)', async () => {
  mock.coordinate = '5143';
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };

  await expect(moveShipToLocation.run(vesselRequest({ ...data, requestId: 'move-during-window', destination: '9997' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// Split fleet ticker (ticket 644): while the fleet is split, players may not
// communicate between its parts, so each part gets its own ticker stream.
const tickerNow = '2026-09-06T12:00:00.000Z';
const tickerAtc = {
  source: 'automatic' as const, priority: 50, text: 'AIRSPACE CONTROL // AIRSPACE CLOSED',
  tone: 'normal' as const, gap: 'long' as const, passCount: 1, sourceId: 'airspace:1:restricted',
};
const tickerTexts = (stream: FleetTickerStream) => [stream.current, ...stream.queued, ...stream.draining]
  .filter((entry): entry is NonNullable<typeof entry> => entry !== null).map(({ text }) => text);

/** Adds ticker and Press fields to the mocked session root. */
function withSessionTickerFields(extra: Record<string, unknown>) {
  const base = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (rawRef: unknown) => {
    const result = await base(rawRef);
    const path = typeof rawRef === 'string' ? rawRef
      : typeof rawRef === 'object' && rawRef !== null && 'path' in rawRef ? String((rawRef as { path: unknown }).path) : '';
    if (path !== 'sessions/s1') return result;
    return { ...result, get: (key: string) => key in extra ? extra[key] : result.get(key),
      data: () => ({ ...(result.data?.() ?? {}), ...extra }) };
  });
}

it('gives each part its own ticker when the fleet splits, keeping Press and the Admiral with their part', async () => {
  mock.coordinate = '1413';
  let ticker = publishFleetTicker('s1', emptyFleetTickerState(), tickerAtc, tickerNow);
  ticker = publishFleetTicker('s1', ticker, {
    source: 'press', priority: 50, text: 'SNN // PRE-SPLIT REPORT', tone: 'normal', gap: 'long', sourceId: 'd1',
  }, tickerNow);
  ticker = publishFleetTicker('s1', ticker, {
    source: 'admiral', priority: 80, text: 'ICSN ADMIRAL // RED ALERT', tone: 'danger', sourceId: 'red-alert:1',
  }, tickerNow);
  withSessionTickerFields({
    fleetTicker: JSON.parse(JSON.stringify(ticker)), pressHolderUid: 'u1',
    pressDispatch: { dispatches: [{ id: 'd1', text: 'SNN // PRE-SPLIT REPORT' }], revision: 1 },
    fleetRedAlert: { active: true, revision: 1 },
  });

  await (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 0 }));

  const update = mock.update.mock.calls.find(([path, fields]) => path === 'sessions/s1' &&
    'fleetTicker' in (fields as Record<string, unknown>))?.[1] as Record<string, unknown>;
  expect(update).toBeDefined();
  expect(tickerTexts(fleetTickerAudienceView(update.fleetTicker, 'fleet-1'))).toEqual(expect.arrayContaining([
    'SNN // PRE-SPLIT REPORT', 'ICSN ADMIRAL // RED ALERT',
  ]));
  const otherPart = tickerTexts(fleetTickerAudienceView(update.fleetTicker, 'fleet-2'));
  expect(otherPart).not.toContain('SNN // PRE-SPLIT REPORT');
  expect(otherPart).not.toContain('ICSN ADMIRAL // RED ALERT');
});

it('returns the rejoined fleet to one ticker carrying every still-active dispatch', async () => {
  const vesselIds = [...mock.activeVesselIds];
  const rightFleet = vesselIds.filter((id) => id !== 'aegis');
  mock.coordinate = '1413';
  mock.coordinates = Object.fromEntries(vesselIds.map((id) => [id, '1413']));
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'], memberShipIds: { u1: 'aegis' } },
    { id: 'fleet-2', vesselIds: rightFleet, memberUids: ['u2'], memberShipIds: { u2: 'dione' } },
  ];
  mock.players = [
    { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
    { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'icebreaker-miner' } },
  ];
  mock.pursuitGroups = { 'fleet-1': 2, 'fleet-2': 5 };
  let ticker = repartitionFleetTicker(publishFleetTicker('s1', emptyFleetTickerState(), tickerAtc, tickerNow), {
    groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1'] }, { id: 'fleet-2', sourceGroupIds: ['fleet-1'] }],
    pressGroupId: 'fleet-2', aegisGroupId: 'fleet-1', salt: 'salt-for-test',
  }, tickerNow);
  ticker = publishFleetTicker('s1', ticker, {
    source: 'press', priority: 50, text: 'SNN // AWAY REPORT', tone: 'normal', gap: 'long',
    sourceId: 'd2', audienceGroupId: 'fleet-2',
  }, tickerNow);
  withSessionTickerFields({
    fleetTicker: JSON.parse(JSON.stringify(ticker)), pressHolderUid: 'u2',
    // d3 was withdrawn everywhere it ran; only its stale record remains.
    pressDispatch: { dispatches: [{ id: 'd2', text: 'SNN // AWAY REPORT' }, { id: 'd3', text: 'SNN // GONE' }], revision: 6 },
  });

  await (jumpCallables as unknown as { confirmFleetPartition: { run: (request: unknown) => Promise<unknown> } })
    .confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', requestId: 'rejoin-ticker', expectedNavigationRevision: 0 }));

  const update = mock.update.mock.calls.find(([path, fields]) => path === 'sessions/s1' &&
    'fleetTicker' in (fields as Record<string, unknown>))?.[1] as Record<string, unknown>;
  expect(update).toBeDefined();
  const rejoined = fleetTickerAudienceView(update.fleetTicker, 'fleet-1');
  expect(rejoined).toEqual(fleetTickerAudienceView(update.fleetTicker, 'fleet-2'));
  expect(tickerTexts(rejoined)).toContain('SNN // AWAY REPORT');
  expect(update.pressDispatch).toEqual({ dispatches: [{ id: 'd2', text: 'SNN // AWAY REPORT' }], revision: 7 });
});

describe('the cycle holds while a fleet group has ships in more than one system (#646)', () => {
  const twoShipFleet = () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    mock.currentTurn = 2;
    mock.navigationRevision = 8;
    mock.activeVesselIds = ['aegis', 'shepherd'];
    mock.activeRoleIds = ['admiral', 'shepherd-captain'];
    mock.pursuitGroups = { 'fleet-1': 2 };
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['u1', 'u2'] }];
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-1', assignedRoleId: 'shepherd-captain' } },
    ];
  };
  const advance = (requestId: string) => advanceTurn.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId, expectedTurn: 2, overridePhaseTimer: true,
  }));

  it('refuses to leave the jump phase with a reason and remedy, and writes nothing', async () => {
    twoShipFleet();
    mock.coordinates = { shepherd: '1413' };
    const refusal = advance('split-unconfirmed');
    await expect(refusal).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { commandError: 'invalid-phase', reason: 'fleet-partition-unconfirmed' },
    });
    await expect(refusal).rejects.toThrow(/more than one system[\s\S]*Confirm separated fleet groups/);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('advances once the facilitator confirms the partition', async () => {
    twoShipFleet();
    mock.coordinates = { shepherd: '1413' };
    await expect(advance('before-confirmation')).rejects.toMatchObject({ code: 'failed-precondition' });
    const confirmFleetPartition = (jumpCallables as unknown as {
      confirmFleetPartition: { run: (request: unknown) => Promise<unknown> };
    }).confirmFleetPartition;
    await expect(confirmFleetPartition.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'confirm-split', expectedNavigationRevision: 8,
    }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1', 'fleet-2'] });
    // Feed the confirmation's committed writes back as the stored state.
    const groupWrites = mock.set.mock.calls.filter(([path]) => String(path).startsWith('sessions/s1/fleetGroups/'));
    mock.fleetGroups = groupWrites.map(([, fields]) => Object.fromEntries(
      Object.entries(fields as Record<string, unknown>).filter(([key]) => key !== 'updatedAt'),
    ) as typeof mock.fleetGroups[number]);
    const navigationWrite = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1];
    mock.pursuitGroups = (navigationWrite as { pursuitGroups: Record<string, number> }).pursuitGroups;
    mock.navigationRevision = (navigationWrite as { revision: number }).revision;
    for (const [path, fields] of mock.update.mock.calls) {
      const player = mock.players.find(entry => path === `sessions/s1/players/${entry.id}`);
      if (player) player.fields = { ...player.fields, ...(fields as Record<string, unknown>) };
    }
    mock.fleetPartitionRevision = 1;
    mock.update.mockClear();
    mock.set.mockClear();

    await expect(advance('after-confirmation')).resolves.toMatchObject({ currentTurn: 3 });
  });

  it('confirms a Shepherd rejoining the AEGIS at a system it already holds, keeping one opportunity, and advances', async () => {
    // Session E8LdPcHJxnXVFDCYKL6s: in Cycle 3 only the AEGIS reached 6837; in Cycle 4 the Shepherd joined it.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:10:07.000Z'));
    mock.currentTurn = 4;
    mock.navigationRevision = 8;
    mock.fleetPartitionRevision = 1;
    mock.activeRoleIds = ['admiral', 'dione-captain', 'icebreaker-captain',
      'shepherd-captain', 'quellon-captain', 'refinery-124-captain'];
    const fleetTwo =['dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: fleetTwo, memberUids: ['u2'] }];
    mock.pursuitGroups = { 'fleet-1': 3, 'fleet-2': 4 };
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.coordinate = '6837';
    mock.coordinates = { dione: '1413', icebreaker: '1413', shepherd: '6837', quellon: '1413', 'refinery-124': '1413' };
    const arrival = (groupId: string, sourceShipId: string, sourceCycle: number) => ({
      type: 'mission-opportunity', status: 'available', sessionId: 's1', id: `arrival-${groupId}-A-6837`, groupId,
      chart: 'A', coordinate: '6837', siteCode: 'D', sourceShipId, sourceTransitionId: `jump-${sourceShipId}-arrival`,
      sourceCycle,
    });
    const aegisArrival = arrival('fleet-1', 'aegis', 3);
    mock.partitionOpportunities = [aegisArrival, arrival('fleet-2', 'shepherd', 4)];
    const advanceCycleFour = (requestId: string) => advanceTurn.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId, expectedTurn: 4, overridePhaseTimer: true,
    }));
    await expect(advanceCycleFour('before-regroup')).rejects.toMatchObject({ code: 'failed-precondition' });

    const confirmFleetPartition = (jumpCallables as unknown as {
      confirmFleetPartition: { run: (request: unknown) => Promise<unknown> };
    }).confirmFleetPartition;
    await expect(confirmFleetPartition.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'confirm-regroup', expectedNavigationRevision: 8,
    }))).resolves.toMatchObject({ status: 'committed', groupIds: ['fleet-1', 'fleet-2'] });

    // Feed the confirmation's committed writes back as the stored state.
    const opportunityPath = 'sessions/s1/missionOpportunities/';
    const written = mock.set.mock.calls.filter(([path]) => String(path).startsWith(opportunityPath))
      .map(([, fields]) => fields as Record<string, unknown>);
    const deleted = new Set(mock.delete.mock.calls.map(([path]) => String(path))
      .filter(path => path.startsWith(opportunityPath)).map(path => path.slice(opportunityPath.length)));
    mock.partitionOpportunities = [...mock.partitionOpportunities.filter(record => !deleted.has(record.id as string)
      && !written.some(fields => fields.id === record.id)), ...written];
    expect(mock.partitionOpportunities).toEqual([aegisArrival]);
    const groupWrites = mock.set.mock.calls.filter(([path]) => String(path).startsWith('sessions/s1/fleetGroups/'));
    mock.fleetGroups = groupWrites.map(([, fields]) => Object.fromEntries(
      Object.entries(fields as Record<string, unknown>).filter(([key]) => key !== 'updatedAt'),
    ) as typeof mock.fleetGroups[number]);
    const navigationWrite = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/serverState/navigation')?.[1];
    mock.pursuitGroups = (navigationWrite as { pursuitGroups: Record<string, number> }).pursuitGroups;
    mock.navigationRevision = (navigationWrite as { revision: number }).revision;
    for (const [path, fields] of mock.update.mock.calls) {
      const player = mock.players.find(entry => path === `sessions/s1/players/${entry.id}`);
      if (player) player.fields = { ...player.fields, ...(fields as Record<string, unknown>) };
    }
    mock.fleetPartitionRevision = 2;
    mock.update.mockClear();
    mock.set.mockClear();
    mock.delete.mockClear();

    await expect(advanceCycleFour('after-regroup')).resolves.toMatchObject({ currentTurn: 5 });
  });

  it('leaves an unsplit fleet in one system to advance as before', async () => {
    twoShipFleet();
    mock.coordinates = { aegis: '1413', shepherd: '1413' };
    await expect(advance('unsplit-fleet')).resolves.toMatchObject({ currentTurn: 3 });
  });

  it.each([
    ['was destroyed', () => { mock.damage = { shepherd: { damagedSystemIds: [], destroyed: true } }; }],
    ['reached New Eden', () => { mock.cannibalisations = { shepherd: { reason: 'reached-new-eden', via: 'ring', cycle: 2 } }; }],
  ])('does not hold the cycle for a ship left behind that %s', async (_label, leavePlay) => {
    twoShipFleet();
    mock.coordinates = { shepherd: '1413' };
    leavePlay();
    await expect(advance('left-play-ship')).resolves.toMatchObject({ currentTurn: 3 });
  });
});

// #620 (risk review 8, R8-S1, R8-S2, R8-S3): when parts rejoin at a printed mission
// system, the confirmation names each retired arrival and why, keeps that in a record
// keyed by its request id, and settles a Recycler's Boa pick on the retired arrival.
describe('regrouped fleets and mission arrivals (#620)', () => {
  const recordPath = (requestId: string) => `sessions/s1/serverState/fleetPartitions/missionRecords/${requestId}`;
  const arrival = (groupId: string, sourceShipId: string, sourceCycle: number) => ({
    type: 'mission-opportunity', status: 'available', sessionId: 's1', id: `arrival-${groupId}-A-6837`, groupId,
    chart: 'A', coordinate: '6837', siteCode: 'D', sourceShipId, sourceTransitionId: `jump-${sourceShipId}-arrival`,
    sourceCycle,
  });
  const pick = (opportunityId: string, groupId: string, sourceCycle: number, task: string) => ({
    type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: 's1',
    opportunityId, groupId, chart: 'A', coordinate: '6837', siteCode: 'D', sourceCycle,
    actorUid: 'boa-player', actorRoleId: 'capybara-recycler', opportunityTaskId: task, controlRevision: 2,
    revision: 1, requestId: `boa-${task}`, updatedAt: 'earlier' });
  const choicePath = (id: string) => `sessions/s1/boaMissionReclamationChoices/${id}`;
  const shepherd = 'arrival-fleet-2-A-6837';
  const aegis = 'arrival-fleet-1-A-6837';
  /** The AEGIS (fleet-1) and the Shepherd alone (fleet-2) meet at 6837; the rest of the fleet waits at 1413. */
  const meetAt6837 = () => {
    mock.currentTurn = 4;
    mock.fleetPartitionRevision = 1;
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u2'] },
      { id: 'fleet-3', vesselIds: ['dione', 'icebreaker', 'quellon', 'refinery-124'], memberUids: [] }];
    mock.pursuitGroups = { 'fleet-1': 3, 'fleet-2': 4, 'fleet-3': 2 };
    mock.players = [
      { id: 'u1', fields: { role: 'gm', connected: true, fleetGroupId: 'fleet-1' } },
      { id: 'u2', fields: { role: 'player', connected: true, fleetGroupId: 'fleet-2' } },
    ];
    mock.coordinate = '6837';
    mock.coordinates = { shepherd: '6837', dione: '1413', icebreaker: '1413', quellon: '1413', 'refinery-124': '1413' };
  };
  const confirm = (requestId: string) => (jumpCallables as unknown as {
    confirmFleetPartition: { run: (request: unknown) => Promise<unknown> };
  }).confirmFleetPartition.run(request({ sessionId: 's1', instanceId: 'bridge', requestId, expectedNavigationRevision: 0 }));

  // #620 polish (D7P-N1): the confirm feeds the split the session's starts, and a split-off
  // part keeps only those of the fleet it left.
  it('writes the parent fleet\'s starts, and no other group\'s, onto a part split off at the confirm', async () => {
    meetAt6837();
    mock.coordinates = { ...mock.coordinates, dione: '5143' };
    mock.startedOpportunityIds = ['arrival-fleet-3-A-1413', 'arrival-fleet-2-A-5143'];

    await expect(confirm('split-history')).resolves.toMatchObject({ status: 'committed' });
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/fleetGroups/fleet-4', expect.objectContaining({
      vesselIds: ['icebreaker', 'quellon', 'refinery-124'], inheritedMissionStartIds: ['arrival-fleet-3-A-1413'] }));
    expect(mock.set).toHaveBeenCalledWith('sessions/s1/fleetGroups/fleet-3',
      expect.not.objectContaining({ inheritedMissionStartIds: expect.anything() }));
  });

  it('names the retired duplicate arrival and why, and keeps it in a record keyed by the request id', async () => {
    meetAt6837();
    mock.partitionOpportunities = [arrival('fleet-1', 'aegis', 3), arrival('fleet-2', 'shepherd', 4)];

    await expect(confirm('regroup-6837')).resolves.toEqual({ status: 'committed', navigationRevision: 1,
      groupIds: ['fleet-1', 'fleet-3'], retiredArrivals: [{
        retiredOpportunityId: shepherd, keptOpportunityId: aegis, fromGroupId: 'fleet-2', groupId: 'fleet-1',
        coordinate: '6837', siteCode: 'D', siteName: 'Abandoned Explorer Outpost', sourceShipId: 'shepherd',
        sourceCycle: 4, reason: 'group-holds-arrival', boaPick: 'none' }] });
    expect(mock.set).toHaveBeenCalledWith(recordPath('regroup-6837'), expect.objectContaining({
      type: 'fleet-partition-mission-record', sessionId: 's1', requestId: 'regroup-6837', actorUid: 'u1',
      cycle: 4, navigationRevision: 1,
      retired: [expect.objectContaining({ retiredOpportunityId: shepherd, keptOpportunityId: aegis,
        reason: 'group-holds-arrival', sourceShipId: 'shepherd', sourceTransitionId: 'jump-shepherd-arrival',
        sourceCycle: 4, boaPick: 'none' })],
    }));
  });

  it('retires the surviving group\'s own arrival at a site the absorbed part already played', async () => {
    meetAt6837();
    mock.partitionOpportunities = [arrival('fleet-2', 'shepherd', 3), arrival('fleet-1', 'aegis', 4)];
    mock.startedOpportunityIds = [shepherd];

    await expect(confirm('regroup-played')).resolves.toMatchObject({ retiredArrivals: [{
      retiredOpportunityId: aegis, keptOpportunityId: shepherd, fromGroupId: 'fleet-1', groupId: 'fleet-1',
      sourceShipId: 'aegis', reason: 'site-mission-started', boaPick: 'none' }] });
    expect(mock.delete).toHaveBeenCalledWith(`sessions/s1/missionOpportunities/${aegis}`);
    expect(mock.delete).not.toHaveBeenCalledWith(`sessions/s1/missionOpportunities/${shepherd}`);
  });

  it('carries a Recycler\'s pick on the retired arrival to the kept arrival, which has none', async () => {
    meetAt6837();
    mock.partitionOpportunities = [arrival('fleet-1', 'aegis', 3), arrival('fleet-2', 'shepherd', 4)];
    mock.boaChoices[choicePath(shepherd)] = pick(shepherd, 'fleet-2', 4, 'D-2');

    await expect(confirm('regroup-carry')).resolves.toMatchObject({
      retiredArrivals: [{ retiredOpportunityId: shepherd, boaPick: 'carried' }] });
    expect(mock.set).toHaveBeenCalledWith(choicePath(aegis), expect.objectContaining({
      status: 'selected', opportunityId: aegis, groupId: 'fleet-1', sourceCycle: 3, opportunityTaskId: 'D-2',
      migratedFromOpportunityId: shepherd, updatedAt: 'server-time' }));
    expect(mock.delete).toHaveBeenCalledWith(choicePath(shepherd));
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      [`boaReclamationPending.${shepherd}`]: 'delete-field', [`boaReclamationPending.${aegis}`]: true }));
  });

  it('keeps the kept arrival\'s own pick and leaves the Recycler a line saying the other was cleared', async () => {
    meetAt6837();
    mock.partitionOpportunities = [arrival('fleet-1', 'aegis', 3), arrival('fleet-2', 'shepherd', 4)];
    mock.boaChoices[choicePath(shepherd)] = pick(shepherd, 'fleet-2', 4, 'D-2');
    mock.boaChoices[choicePath(aegis)] = pick(aegis, 'fleet-1', 3, 'D-1');

    await expect(confirm('regroup-clear')).resolves.toMatchObject({
      retiredArrivals: [{ retiredOpportunityId: shepherd, boaPick: 'cleared' }] });
    expect(mock.set).not.toHaveBeenCalledWith(choicePath(aegis), expect.anything());
    expect(mock.delete).toHaveBeenCalledWith(choicePath(shepherd));
    expect(mock.set).toHaveBeenCalledWith(`sessions/s1/boaMissionReclamationClearedChoices/${shepherd}`, {
      type: 'boa-mission-reclamation-cleared-choice', sessionId: 's1', opportunityId: shepherd,
      keptOpportunityId: aegis, actorUid: 'boa-player', opportunityTaskId: 'D-2', chart: 'A', coordinate: '6837',
      siteCode: 'D', groupId: 'fleet-1', reason: 'kept-arrival-has-choice', clearedCycle: 4,
      clearedByRequestId: 'regroup-clear', clearedAt: 'server-time' });
    expect(mock.set).toHaveBeenCalledWith(recordPath('regroup-clear'), expect.objectContaining({
      retired: [expect.objectContaining({ boaPick: 'cleared', boaPickActorUid: 'boa-player', boaPickTaskId: 'D-2' })] }));
  });

  it('clears a pick on an arrival retired into a mission the absorbed part already started', async () => {
    meetAt6837();
    mock.partitionOpportunities = [arrival('fleet-2', 'shepherd', 3), arrival('fleet-1', 'aegis', 4)];
    mock.startedOpportunityIds = [shepherd];
    mock.boaChoices[choicePath(aegis)] = pick(aegis, 'fleet-1', 4, 'D-3');

    await expect(confirm('regroup-played-pick')).resolves.toMatchObject({
      retiredArrivals: [{ retiredOpportunityId: aegis, boaPick: 'cleared' }] });
    expect(mock.delete).toHaveBeenCalledWith(choicePath(aegis));
    expect(mock.set).toHaveBeenCalledWith(`sessions/s1/boaMissionReclamationClearedChoices/${aegis}`,
      expect.objectContaining({ keptOpportunityId: shepherd, groupId: 'fleet-1', reason: 'site-mission-started',
        opportunityTaskId: 'D-3' }));
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      [`boaReclamationPending.${aegis}`]: 'delete-field' }));
  });
});

// #115 (P635): a new jump or chart move names the vessel revision it was written against.
it.each([
  ['jumpShip', () => jumpShip.run(request({ ...data, requestId: 'no-revision-jump', destination: '5143' }))],
  ['moveShipToLocation', () => moveShipToLocation.run(request({ ...data, requestId: 'no-revision-move', destination: '5143' }))],
] as const)('refuses a new %s that omits its expected revision, before any write', async (_name, run) => {
  await expect(run()).rejects.toMatchObject({
    code: 'invalid-argument', details: { commandError: 'malformed-input', admissionDenial: 'missing-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #660: the active-vessel roster follows the session's mode (Capybara and the
// player count), so a caller with no player record must get the same refusal
// for a ship the session runs and for one it does not.
describe('ship counter callables refuse a non-member before the active-vessel check (#660)', () => {
  beforeEach(() => {
    const base = mock.get.getMockImplementation()!;
    mock.get.mockImplementation(async (ref: unknown) => {
      const path = typeof ref === 'string' ? ref : String((ref as { path?: unknown }).path ?? '');
      if (path === 'sessions/s1/players/outsider') {
        return { exists: false, id: 'outsider', ref: { path }, get: () => undefined, data: () => undefined };
      }
      return base(ref);
    });
  });

  const base = { sessionId: 's1', instanceId: 'gm1', expectedRevision: 0 };
  const calls = [
    ['moveShipToLocation', { destination: '5143' }],
    ['jumpShip', { destination: '5143' }],
    ['attemptNebulaJump', {}],
    ['setShipConsoleLock', { locked: true }],
    ['adjustShipResource', { resourceId: 'food', delta: 1 }],
    ['adjustShipUnrest', { delta: 1 }],
    ['dismissUnrestAlert', {}],
    ['addShipDamage', {}],
    ['adjustShipPopulation', { delta: 1 }],
    ['applyShipCounterSteps', { counter: 'resource', resourceId: 'fuel', steps: [1] }],
    ['dismissPopulationAlert', {}],
    ['repairAllShipDamage', {}],
    ['rollbackMaintenance', {}],
  ] as const;

  it.each(calls)('%s', async (name, fields) => {
    const callable = (jumpCallables as unknown as Record<string, { run(request: unknown): Promise<unknown> }>)[name]!;
    const refusal = async (shipId: string) => {
      try {
        await callable.run(request({ ...base, ...fields, shipId, requestId: `outsider-${name}-${shipId}` }, 'outsider'));
      } catch (error) {
        const { code, message } = error as { code?: unknown; message?: unknown };
        return { code, message };
      }
      throw new Error(`${name} admitted a non-member.`);
    };
    const active = await refusal('dione');
    expect(active.code).toBe('permission-denied');
    await expect(refusal('capybara')).resolves.toEqual(active);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});

// #660 risk review 1, N1: a kicked or disconnected former member is not a
// session member either, so it hears the same refusal for a ship the session
// runs and for one it does not.
describe('ship counter callables refuse a former member before the active-vessel check (#660)', () => {
  const formerRecords = [
    ['kicked', { uid: 'former', role: 'player', connected: true, assignedRoleId: 'dione-captain',
      kickedAt: '2026-09-30T16:00:00.000Z' }],
    ['disconnected', { uid: 'former', role: 'player', connected: false, assignedRoleId: 'dione-captain' }],
  ] as const;
  const base = { sessionId: 's1', instanceId: 'gm1', expectedRevision: 0 };
  const calls = [
    ['moveShipToLocation', { destination: '5143' }],
    ['jumpShip', { destination: '5143' }],
    ['attemptNebulaJump', {}],
    ['setShipConsoleLock', { locked: true }],
    ['adjustShipResource', { resourceId: 'food', delta: 1 }],
    ['adjustShipUnrest', { delta: 1 }],
    ['dismissUnrestAlert', {}],
    ['addShipDamage', {}],
    ['adjustShipPopulation', { delta: 1 }],
    ['applyShipCounterSteps', { counter: 'resource', resourceId: 'fuel', steps: [1] }],
    ['dismissPopulationAlert', {}],
    ['repairAllShipDamage', {}],
    ['rollbackMaintenance', {}],
  ] as const;

  it.each(formerRecords.flatMap(([state, record]) => calls.map(([name, fields]) => [name, state, record, fields] as const)))(
    '%s refuses a %s former member', async (name, _state, record, fields) => {
      const baseGet = mock.get.getMockImplementation()!;
      mock.get.mockImplementation(async (ref: unknown) => {
        const path = typeof ref === 'string' ? ref : String((ref as { path?: unknown }).path ?? '');
        if (path === 'sessions/s1/players/former') {
          return { exists: true, id: 'former', ref: { path }, get: (field: string) => (record as Record<string, unknown>)[field],
            data: () => ({ ...record }) };
        }
        return baseGet(ref);
      });
      const callable = (jumpCallables as unknown as Record<string, { run(request: unknown): Promise<unknown> }>)[name]!;
      const refusal = async (shipId: string) => {
        try {
          await callable.run(request({ ...base, ...fields, shipId, requestId: `former-${name}-${shipId}` }, 'former'));
        } catch (error) {
          const { code, message } = error as { code?: unknown; message?: unknown };
          return { code, message };
        }
        throw new Error(`${name} admitted a former member.`);
      };
      const active = await refusal('dione');
      expect(active.code).toBe('permission-denied');
      await expect(refusal('capybara')).resolves.toEqual(active);
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
    });
});

// #665: the rules give each ship one emergency jump per game when pursuit reaches 10.
// While the facilitator's offer stands, every ship of the caught part that is still in
// the caught system can take its own, in any order. One ship's jump moves the part's
// furthest ship, but a ship left in the caught system is still at pursuit 10, so the
// window stays open for it until it jumps or the window resolves.
describe('every ship of a caught part can take its own emergency jump in one offered window (#665)', () => {
  const offeredWindow = (navigationRevision: number, status: 'offered' | 'awaiting-gm-decision' = 'offered') => ({
    type: 'pursuit-emergency-window', status, cycle: 1,
    navigationRevision, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  });
  const caughtPart = () => {
    mock.activeVesselIds = ['aegis', 'dione', 'icebreaker'];
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker'], memberUids: ['u1'] }];
    mock.charges = [];
    mock.dioneCharges = [];
    mock.icebreakerCharges = [];
    mock.pursuitGroups = { 'fleet-1': 10 };
    mock.pursuitEmergencyWindow = offeredWindow(0);
  };
  /** The part after the AEGIS took its emergency jump one system out (pursuit 10 → 9). */
  const afterAegisJumped = () => {
    caughtPart();
    mock.coordinate = '5143';
    mock.jumpStates = { aegis: { lastJumpTurn: 1, emergencyJumpUsed: true } };
    mock.pursuitGroups = { 'fleet-1': 9 };
    mock.navigationRevision = 1;
    mock.pursuitEmergencyWindow = offeredWindow(1);
  };
  const protectedNavigation = () => mock.set.mock.calls.find(([path]) =>
    path === 'sessions/s1/serverState/navigation')?.[1] as Record<string, unknown> | undefined;

  it('keeps the offered window open for the ships still in the caught system after the first ship jumps', async () => {
    caughtPart();

    const reply = await jumpShip.run(vesselRequest({
      ...data, requestId: 'first-of-part', destination: '5143', emergency: true,
    }));

    expect(reply).toMatchObject({ status: 'jumped', emergency: true, shipId: 'aegis', destination: '5143',
      pursuitEmergencyWindow: { status: 'offered', cycle: 1 } });
    expect(reply).not.toHaveProperty('pursuitEmergencyWindowCleared');
    expect(reply).not.toHaveProperty('gameOutcome');
    expect(protectedNavigation()).toMatchObject({ pursuitGroups: { 'fleet-1': 9 },
      pursuitEmergencyWindow: { status: 'offered', navigationRevision: 1, groupIds: ['fleet-1'] } });
  });

  it('lets the second and third ships of the part take their own emergency jumps in the same window', async () => {
    afterAegisJumped();
    mock.grantedShipId = 'dione';

    const second = await jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'second-of-part', destination: '5143', emergency: true,
    }));
    expect(second).toMatchObject({ status: 'jumped', emergency: true, shipId: 'dione', destination: '5143',
      pursuitEmergencyWindow: { status: 'offered', cycle: 1 } });
    expect(second).not.toHaveProperty('gameOutcome');

    // The Icebreaker is the last ship left in the caught system.
    mock.coordinates = { dione: '5143' };
    mock.jumpStates = { ...mock.jumpStates, dione: { lastJumpTurn: 1, emergencyJumpUsed: true } };
    mock.navigationRevision = 2;
    mock.pursuitEmergencyWindow = offeredWindow(2);
    mock.grantedShipId = 'icebreaker';
    mock.set.mockClear();
    mock.update.mockClear();

    const third = await jumpShip.run(vesselRequest({
      ...data, shipId: 'icebreaker', requestId: 'third-of-part', destination: '9997', emergency: true,
    }));
    expect(third).toMatchObject({ status: 'jumped', emergency: true, shipId: 'icebreaker', destination: '9997',
      pursuitEmergencyWindowCleared: true });
    expect(third).not.toHaveProperty('gameOutcome');
    // The Icebreaker is the part's furthest ship, two systems out: 10 - 2 = 8.
    expect(protectedNavigation()).toMatchObject({ pursuitGroups: { 'fleet-1': 8 } });
    expect(protectedNavigation()).not.toHaveProperty('pursuitEmergencyWindow');
  });

  it('still refuses a ship that already used its emergency jump', async () => {
    afterAegisJumped();
    await expect(jumpShip.run(vesselRequest({
      ...data, requestId: 'aegis-again', destination: '9997', emergency: true,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('still refuses a ship of the part that is not in the caught system', async () => {
    caughtPart();
    // The Dione is two systems out, so the part's pursuit credits it: the AEGIS and the
    // Icebreaker, at the start, are at 10, and the Dione is at 8.
    mock.coordinates = { dione: '9997' };
    mock.pursuitGroups = { 'fleet-1': 8 };
    mock.grantedShipId = 'dione';
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-not-caught', destination: '6931', emergency: true,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('still refuses the wrong actor, a stale window and a decision that is not yet an offer', async () => {
    afterAegisJumped();
    // The facilitator's console grant is for the AEGIS, not the Dione.
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-wrong-grant', destination: '5143', emergency: true,
    }))).rejects.toMatchObject({ code: 'permission-denied' });

    mock.grantedShipId = 'dione';
    mock.pursuitEmergencyWindow = offeredWindow(0);
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-stale-window', destination: '5143', emergency: true,
    }))).rejects.toMatchObject({ code: 'failed-precondition', details: expect.objectContaining({ commandError: 'stale-revision' }) });

    mock.pursuitEmergencyWindow = offeredWindow(1);
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-stale-revision', destination: '5143', emergency: true,
      expectedRevision: 4,
    }))).resolves.toMatchObject({ status: 'stale', shipId: 'dione' });

    mock.pursuitEmergencyWindow = offeredWindow(1, 'awaiting-gm-decision');
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-before-offer', destination: '5143', emergency: true,
    }))).rejects.toMatchObject({ code: 'failed-precondition',
      message: 'Jump actions are paused until the facilitator resolves the pursuit emergency decision.' });
    expect(mock.update).not.toHaveBeenCalled();
    // The stale reply is recorded as its request's receipt, as for any vessel action; nothing else is written.
    expect(mock.set.mock.calls.map(([path]) => path)).toEqual(['sessions/s1/commandReceipts/dione-stale-revision']);
  });

  // The rules end the game when pursuit reaches 10 and no emergency jump is taken. Whether one
  // caught part ends the whole game is an open owner question, so ships still in the caught
  // system when the window resolves keep today's fail-closed outcome: the game ends in failure.
  it('ends the game in failure when the facilitator ends the window with ships still in the caught system', async () => {
    afterAegisJumped();
    const decline = await advanceTurn.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'decline-with-ships-left', expectedTurn: 1,
      overridePhaseTimer: true, pursuitEmergencyDecision: 'decline', expectedPursuitNavigationRevision: 1,
    }));
    expect(decline).toMatchObject({ phase: 'failure',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 1, navigationRevision: 1 } });
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      phase: 'failure', pursuitEmergencyWindow: 'delete-field' }));
  });

  it('refuses a ship still in the caught system that spent its emergency jump earlier in the game, and admits it otherwise (review 9 N1)', async () => {
    caughtPart();
    mock.grantedShipId = 'dione';
    // The Dione is still at 0000 with the part, so it is at 10 and would be eligible.
    mock.jumpStates = { dione: { emergencyJumpUsed: true } };
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-spent-earlier', destination: '5143', emergency: true,
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: 'This ship has already used its emergency jump.' });
    expect(mock.update).not.toHaveBeenCalled();

    mock.jumpStates = {};
    await expect(jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'dione-not-spent', destination: '5143', emergency: true,
    }))).resolves.toMatchObject({ status: 'jumped', emergency: true, shipId: 'dione' });
  });

  // Review 9 S1, coordinator ruling (recorded assumption, literal rule, fail-closed): the rules card for
  // the Level 5 Planet gives no Pursuit Track reduction for jumping there. A caught ship whose emergency
  // jump lands there stays at 10 for the window, whatever order the part's ships jump in, so the same
  // choices end the game in failure in either order (no ordinary jump is allowed while the window is open).
  describe('the Level 5 Planet keeps a caught ship at 10 in every jump order (review 9 S1)', () => {
    const playEmergencyJumps = async (order: ReadonlyArray<readonly [string, string]>) => {
      caughtPart();
      const outcomes: Array<Record<string, unknown> | undefined> = [];
      for (const [index, [shipId, destination]] of order.entries()) {
        mock.grantedShipId = shipId;
        mock.set.mockClear();
        mock.update.mockClear();
        const reply = await jumpShip.run(vesselRequest({
          ...data, shipId, requestId: `order-${order.map(([id]) => id).join('-')}-${index}`, destination, emergency: true,
        })) as Record<string, unknown>;
        expect(reply).toMatchObject({ status: 'jumped', emergency: true, shipId, destination });
        outcomes.push(reply.gameOutcome as Record<string, unknown> | undefined);
        if (reply.gameOutcome) break;
        const navigation = protectedNavigation();
        mock.pursuitGroups = navigation?.pursuitGroups as Record<string, number>;
        mock.navigationRevision = navigation?.revision as number;
        mock.pursuitEmergencyWindow = navigation?.pursuitEmergencyWindow as typeof mock.pursuitEmergencyWindow;
        if (shipId === 'aegis') mock.coordinate = destination;
        else mock.coordinates = { ...mock.coordinates, [shipId]: destination };
        mock.jumpStates = { ...mock.jumpStates, [shipId]: { lastJumpTurn: 1, emergencyJumpUsed: true } };
      }
      return outcomes;
    };

    it('order P2: the AEGIS and the Icebreaker go seven systems out first, then the Dione to the Level 5 Planet', async () => {
      const outcomes = await playEmergencyJumps([['aegis', '1836'], ['icebreaker', '1836'], ['dione', '6964']]);
      expect(outcomes.slice(0, 2)).toEqual([undefined, undefined]);
      expect(outcomes[2]).toMatchObject({ type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 1 });
    });

    it('records the held ship in the protected window only, never in the facilitator\'s projection', async () => {
      caughtPart();
      mock.grantedShipId = 'dione';
      await jumpShip.run(vesselRequest({
        ...data, shipId: 'dione', requestId: 'dione-to-level-five', destination: '6964', emergency: true,
      }));
      expect(protectedNavigation()?.pursuitEmergencyWindow).toMatchObject({
        status: 'offered', groupIds: ['fleet-1'], heldAtLimitShipIds: ['dione'] });
      const gmView = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/gmDiscovery/current')?.[1] as
        { pursuitEmergencyWindow?: Record<string, unknown> } | undefined;
      expect(gmView?.pursuitEmergencyWindow).toBeDefined();
      expect(gmView?.pursuitEmergencyWindow).not.toHaveProperty('heldAtLimitShipIds');
    });

    // Re-review R1 (native P6): the AEGIS jumps seven out, so the part is at 3 with credit 7; the Dione then
    // jumps to the Level 5 Planet and is held at 10. The facilitator must still see the Dione at 10, beside
    // the Icebreaker, rather than its distance-based 3 + 7 - 4 = 6.
    it('order P6: keeps the held Dione in the facilitator\'s list of ships at 10 beside the Icebreaker', async () => {
      const outcomes = await playEmergencyJumps([['aegis', '1836'], ['dione', '6964']]);
      expect(outcomes).toEqual([undefined, undefined]);
      const gmView = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/gmDiscovery/current')?.[1] as
        { pursuitEmergencyDestinations?: Record<string, unknown> } | undefined;
      expect(Object.keys(gmView?.pursuitEmergencyDestinations ?? {}).sort()).toEqual(['dione', 'icebreaker']);
    });

    it('order P3: the Dione goes to the Level 5 Planet first, then the AEGIS and the Icebreaker seven systems out', async () => {
      const outcomes = await playEmergencyJumps([['dione', '6964'], ['aegis', '1836'], ['icebreaker', '1836']]);
      expect(outcomes.slice(0, 2)).toEqual([undefined, undefined]);
      expect(outcomes[2]).toMatchObject({ type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 1 });
    });
  });

  it('ends the game in failure when the last eligible ship jumps and a ship that cannot jump is left in the caught system', async () => {
    afterAegisJumped();
    // The Icebreaker spent its emergency jump earlier in the game.
    mock.jumpStates = { ...mock.jumpStates, icebreaker: { emergencyJumpUsed: true } };
    mock.grantedShipId = 'dione';

    const reply = await jumpShip.run(vesselRequest({
      ...data, shipId: 'dione', requestId: 'last-eligible-of-part', destination: '5143', emergency: true,
    }));

    expect(reply).toMatchObject({ status: 'jumped', shipId: 'dione',
      gameOutcome: { type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 1 } });
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      phase: 'failure', gameOutcome: expect.objectContaining({ cause: 'pursuit-limit' }) }));
  });
});

// #665: the facilitator's emergency window shows, for each ship still at pursuit 10, the
// pursuit each destination would leave it at. The facilitator holds the labelled chart.
it('gives the facilitator each caught ship\'s emergency destinations after a ship of its part jumped (#665)', async () => {
  mock.activeVesselIds = ['aegis', 'dione', 'icebreaker'];
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker'], memberUids: ['u1'] }];
  mock.charges = [];
  mock.pursuitGroups = { 'fleet-1': 10 };
  mock.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
    navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
  };

  await jumpShip.run(vesselRequest({ ...data, requestId: 'first-of-part-gm-view', destination: '5143', emergency: true }));

  const gmView = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/gmDiscovery/current')?.[1] as
    { pursuitEmergencyDestinations?: Record<string, Array<{ coordinate: string; pursuitValue: number }>> } | undefined;
  expect(Object.keys(gmView?.pursuitEmergencyDestinations ?? {}).sort()).toEqual(['dione', 'icebreaker']);
  expect(gmView?.pursuitEmergencyDestinations?.dione).toHaveLength(21);
  expect(gmView?.pursuitEmergencyDestinations?.dione).toEqual(expect.arrayContaining([
    { coordinate: '5143', pursuitValue: 9 }, { coordinate: '1836', pursuitValue: 3 },
    // Chart A's Level 5 Planet: jumping there earns no Pursuit Track reduction, so the Dione stays at 10
    // (review 9 S1, literal rule), not the part's 9.
    { coordinate: '6964', pursuitValue: 10 },
  ]));
});

// #679: the stored airspace stays lifted after the Coordination deadline until the
// facilitator advances the cycle, so an ordinary player jump also closes by the
// server clock. The fixture's deadline is 2026-09-06T12:20:00.000Z.
describe('jumpShip closes an ordinary player jump with the Coordination deadline (#679)', () => {
  function aegisPlayer(consoleRoleId = 'admiral'): void {
    mock.role = 'player';
    mock.activeRoleIds = ['admiral', 'dione-captain'];
    mock.activeConsoleRoleId = consoleRoleId;
    mock.players = [{ id: 'u1', fields: {
      role: 'player', connected: true, fleetGroupId: 'fleet-1', activeConsoleRoleId: consoleRoleId,
    } }];
  }

  function at(instant: string): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
  }

  it.each([
    ['exactly at the deadline', '2026-09-06T12:20:00.000Z'],
    ['after the deadline, before the cycle advances', '2026-09-06T12:25:00.000Z'],
  ])('refuses an ordinary jump that arrives %s before any roll or write', async (_label, instant) => {
    aegisPlayer();
    at(instant);
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'late-jump', destination: '5143' })))
      .rejects.toMatchObject({
        code: 'failed-precondition', message: 'Jump is only available during Coordination Phase.',
      });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('refuses a blind jump that arrives after the deadline', async () => {
    aegisPlayer();
    at('2026-09-06T12:25:00.000Z');
    mock.randomInt.mockReturnValue(0);
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'late-blind', blind: true })))
      .rejects.toMatchObject({
        code: 'failed-precondition', message: 'Jump is only available during Coordination Phase.',
      });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('still refuses another ship\'s crew first after the deadline (#660 order)', async () => {
    aegisPlayer('dione-captain');
    at('2026-09-06T12:25:00.000Z');
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'late-wrong-crew', destination: '5143' })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('commits the same jump inside the server transaction a millisecond before the deadline', async () => {
    aegisPlayer();
    at('2026-09-06T12:19:59.999Z');
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'last-moment-jump', destination: '5143' })))
      .resolves.toMatchObject({ status: 'jumped', shipId: 'aegis', destination: '5143' });
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
      'shipJumpStates.aegis': expect.objectContaining({ lastJumpTurn: 1 }),
    }));
    const firstWrite = mock.transactionOperations.findIndex((operation) => operation.kind === 'write');
    expect(firstWrite).toBeGreaterThan(0);
    expect(mock.transactionOperations.slice(firstWrite).some((operation) => operation.kind === 'read')).toBe(false);
  });

  it('keeps an ordinary jump open while an emergency hold freezes time left past the old deadline', async () => {
    aegisPlayer();
    at('2026-09-06T12:40:00.000Z');
    mock.turnPhase = {
      turn: 1,
      teamPhaseEndsAt: '2026-09-06T12:05:00.000Z',
      openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      timerPause: { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T12:15:00.000Z' },
    };
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'held-jump', destination: '5143' })))
      .resolves.toMatchObject({ status: 'jumped' });
  });

  // Review S2 (M11): a stored phase whose clock cannot be read closes an ordinary
  // player jump, while the facilitator can still move the ship.
  it('refuses an ordinary player jump when the stored phase has no readable clock, and keeps the facilitator\'s', async () => {
    aegisPlayer();
    at('2026-09-06T12:10:00.000Z');
    mock.turnPhase = { turn: 1, airspace: { state: 'lifted', tickerActive: true, pressAccess: false } };
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'clockless-jump', destination: '5143' })))
      .rejects.toMatchObject({
        code: 'failed-precondition', message: 'Jump is only available during Coordination Phase.',
      });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();

    mock.role = 'gm';
    mock.activeConsoleRoleId = undefined;
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'clockless-facilitator-jump', destination: '5143' })))
      .resolves.toMatchObject({ status: 'jumped', shipId: 'aegis' });
  });

  it('leaves the facilitator\'s jump unchanged after the deadline', async () => {
    at('2026-09-06T12:25:00.000Z');
    await expect(jumpShip.run(vesselRequest({ ...data, requestId: 'late-facilitator-jump', destination: '5143' })))
      .resolves.toMatchObject({ status: 'jumped', shipId: 'aegis' });
  });

  it('leaves the offered pursuit-10 emergency jump unchanged after the deadline', async () => {
    aegisPlayer();
    at('2026-09-06T12:25:00.000Z');
    mock.pursuitGroups = { 'fleet-1': 10 };
    mock.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 1,
      navigationRevision: 0, groupIds: ['fleet-1'], openedAt: '2026-09-06T12:10:07.000Z',
    };
    await expect(jumpShip.run(vesselRequest({
      ...data, requestId: 'late-pursuit-emergency', destination: '5143', emergency: true,
    }))).resolves.toMatchObject({ status: 'jumped', emergency: true });
  });

  // Review S3: the failure-based emergency jump needs no facilitator offer, and a
  // player can set up the failure on purpose, so a player's closes with the window.
  function currentFuelShortage(): void {
    mock.jumpStates = { aegis: { lastFailureRequestId: 'current-failure' } };
    mock.jumpFailures = {
      'current-failure': {
        type: 'ship-jump-failure', status: 'unresolved', adjudicable: true,
        requestId: 'current-failure', shipId: 'aegis', origin: '0000', destination: '9997',
        failureStatus: 'fuel-shortage', failureRevision: 0, currentTurn: 1, fuelAtFailure: 4,
      },
    };
  }

  it('refuses a player\'s failure-based emergency jump after the deadline before any roll or write', async () => {
    aegisPlayer();
    at('2026-09-06T12:25:00.000Z');
    currentFuelShortage();
    await expect(jumpShip.run(vesselRequest({
      ...data, requestId: 'late-failure-emergency', destination: '5143', emergency: true,
      failureRequestId: 'current-failure',
    }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Jump is only available during Coordination Phase.',
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('commits a player\'s failure-based emergency jump a millisecond before the deadline', async () => {
    aegisPlayer();
    at('2026-09-06T12:19:59.999Z');
    currentFuelShortage();
    await expect(jumpShip.run(vesselRequest({
      ...data, requestId: 'in-time-failure-emergency', destination: '5143', emergency: true,
      failureRequestId: 'current-failure',
    }))).resolves.toMatchObject({ status: 'jumped', emergency: true });
  });

  it('leaves the facilitator\'s failure-based emergency jump unchanged after the deadline', async () => {
    at('2026-09-06T12:25:00.000Z');
    currentFuelShortage();
    await expect(jumpShip.run(vesselRequest({
      ...data, requestId: 'late-facilitator-failure-emergency', destination: '5143', emergency: true,
      failureRequestId: 'current-failure',
    }))).resolves.toMatchObject({ status: 'jumped', emergency: true });
  });
});
