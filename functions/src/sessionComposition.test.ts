import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';
import type { TurnPhase } from './turnZero';

type StoredDocument = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const DELETE = Symbol('delete-field');

  class MockTimestamp {
    constructor(private readonly value: Date) {}

    static fromDate(value: Date) {
      return new MockTimestamp(value);
    }

    static now() {
      return new MockTimestamp(new Date());
    }

    toDate() {
      return this.value;
    }

    toMillis() {
      return this.value.getTime();
    }
  }

  type Ref = {
    path: string;
    id: string;
    get: () => Promise<ReturnType<typeof snapshot>>;
    set: (fields: StoredDocument) => Promise<void>;
    update: (fields: StoredDocument) => Promise<void>;
    delete: () => Promise<void>;
  };
  type Query = {
    query: true;
    path: string;
    filters: ReadonlyArray<readonly [string, unknown]>;
    where: (field: string, operator: string, value: unknown) => Query;
    orderBy: (...args: unknown[]) => Query;
  };

  const documents = new Map<string, StoredDocument>();
  const versions = new Map<string, number>();
  let generatedSession = 0;

  function applyFields(
    path: string,
    fields: StoredDocument,
    replace: boolean,
    store: Map<string, StoredDocument> = documents,
    versionStore: Map<string, number> = versions,
  ) {
    const next: StoredDocument = replace ? {} : { ...(store.get(path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (value === DELETE) delete next[key];
      else next[key] = value;
    }
    store.set(path, next);
    versionStore.set(path, (versionStore.get(path) ?? 0) + 1);
  }

  function documentId(path: string) {
    return path.split('/').at(-1) ?? '';
  }

  function ref(path: string): Ref {
    return {
      path,
      id: documentId(path),
      get: async () => snapshot(ref(path)),
      set: async (fields) => applyFields(path, fields, true),
      update: async (fields) => applyFields(path, fields, false),
      delete: async () => { documents.delete(path); },
    };
  }

  function snapshot(target: Ref, store: Map<string, StoredDocument> = documents) {
    const fields = store.get(target.path);
    return {
      exists: fields !== undefined,
      id: target.id,
      ref: target,
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  }

  function query(
    path: string,
    filters: ReadonlyArray<readonly [string, unknown]> = [],
  ): Query {
    return {
      query: true,
      path,
      filters,
      where: (field, operator, value) => {
        if (operator !== '==') throw new Error(`Unsupported query operator: ${operator}`);
        return query(path, [...filters, [field, value]]);
      },
      orderBy: () => query(path, filters),
    };
  }

  function querySnapshot(target: Query, store: Map<string, StoredDocument> = documents) {
    const docs = [...store.keys()]
      .filter((path) => path.startsWith(target.path + '/') &&
        path.split('/').length === target.path.split('/').length + 1)
      .map((path) => ref(path))
      .filter((candidate) => target.filters.every(([field, value]) =>
        snapshot(candidate, store).get(field) === value))
      .map((candidate) => snapshot(candidate, store));
    return { docs, size: docs.length, empty: docs.length === 0 };
  }

  const get = vi.fn(async (target: Ref | Query) =>
    'query' in target ? querySnapshot(target) : snapshot(target));
  const set = vi.fn((target: Ref, fields: StoredDocument, store = documents,
    versionStore = versions, options?: { merge?: boolean }) =>
    applyFields(target.path, fields, options?.merge !== true, store, versionStore));
  const update = vi.fn((target: Ref, fields: StoredDocument, store = documents,
    versionStore = versions) => applyFields(target.path, fields, false, store, versionStore));
  const remove = vi.fn((target: Ref, store = documents, versionStore = versions) => {
    store.delete(target.path);
    versionStore.set(target.path, (versionStore.get(target.path) ?? 0) + 1);
  });
  const transactionAttempts = vi.fn();
  const enqueueTask = vi.fn(async () => undefined);
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      transactionAttempts();
      const working = new Map([...documents.entries()].map(([path, fields]) => [path, { ...fields }]));
      const workingVersions = new Map(versions);
      const baseVersions = new Map(versions);
      const readPaths = new Set<string>();
      const transactionGet = async (target: Ref | Query) => {
        if ('query' in target) {
          const result = querySnapshot(target, working);
          for (const item of result.docs) readPaths.add(item.ref.path);
          return result;
        }
        readPaths.add(target.path);
        return snapshot(target, working);
      };
      const result = await callback({
        get: transactionGet,
        set: (target: Ref, fields: StoredDocument, options?: { merge?: boolean }) =>
          set(target, fields, working, workingVersions, options),
        create: (target: Ref, fields: StoredDocument) => {
          if (working.has(target.path)) throw new Error(`Mock transaction create collision: ${target.path}`);
          set(target, fields, working, workingVersions);
        },
        update: (target: Ref, fields: StoredDocument) => update(target, fields, working, workingVersions),
        delete: (target: Ref) => remove(target, working, workingVersions),
      });
      const conflicted = [...readPaths].some((path) =>
        versions.get(path) !== baseVersions.get(path));
      if (conflicted) continue;
      documents.clear();
      for (const [path, fields] of working) documents.set(path, fields);
      versions.clear();
      for (const [path, version] of workingVersions) versions.set(path, version);
      return result;
    }
    throw new Error('Mock transaction exceeded optimistic retry limit.');
  });
  const collection = (path: string) => ({
    query: true as const,
    path,
    filters: [] as ReadonlyArray<readonly [string, unknown]>,
    doc: (id?: string) => ref(`${path}/${id ?? `session-${++generatedSession}`}`),
    where: (field: string, operator: string, value: unknown) => query(path).where(field, operator, value),
    orderBy: (...args: unknown[]) => query(path).orderBy(...args),
  });

  return {
    documents,
    reset: () => {
      documents.clear();
      versions.clear();
      generatedSession = 0;
      get.mockClear();
      set.mockClear();
      update.mockClear();
      remove.mockClear();
      runTransaction.mockClear();
      transactionAttempts.mockClear();
    },
    MockTimestamp,
    randomInt: vi.fn((first: number, second?: number) => second === undefined ? 0 : 1001),
    randomUUID: vi.fn(() => 'composition-uuid'),
    db: {
      doc: ref,
      collection,
      runTransaction,
    },
    runTransaction,
    transactionAttempts,
    enqueueTask,
    DELETE,
  };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    randomInt: mock.randomInt,
    randomUUID: mock.randomUUID,
  };
});
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: {
    delete: () => mock.DELETE,
    serverTimestamp: () => mock.MockTimestamp.now(),
  },
  Timestamp: mock.MockTimestamp,
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) {
      super(message);
    }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/firestore', () => ({
  onDocumentWritten: (options: unknown, handler: (event: unknown) => unknown) => ({ options, run: handler }),
}));
vi.mock('firebase-functions/v2/tasks', () => ({
  onTaskDispatched: (options: unknown, handler: (event: unknown) => unknown) => ({ options, run: handler }),
}));
vi.mock('firebase-admin/functions', () => ({
  getFunctions: () => ({ taskQueue: () => ({ enqueue: mock.enqueueTask }) }),
}));

import {
  advanceTurn,
  assignRole,
  assignLoyalty,
  adjustShipResource,
  beginOpenAirspacePhase,
  clearTurnAdvanceInterstitial,
  beginShuttleTransit,
  claimGmInstance,
  claimSeat,
  completeShuttleArrival,
  confirmSetup,
  createSession,
  disconnectFromSession,
  elevateToGm,
  joinSession,
  kickPlayer,
  loginGmAccess,
  refreshPresence,
  requestShuttleDeparture,
  parkShuttlesAtAirspaceClosure,
  releaseRole,
  resumeSession,
  runMaintenance,
  setShipPreference,
  startGame,
} from './index';
import { recommendedRoleIds } from './roleConfiguration';
import { INITIAL_SHIP_RESOURCES } from './resources';
import { PRESENCE_LEASE_MS } from './sessionLifecycle';
import { airspaceClosureEventId, airspaceClosureTaskPlan } from './airspaceClosureTasks';
import { callableRateLimitDocumentId } from './callableRateLimit';

// The value of a race outcome the test already found fulfilled.
function fulfilledValue<T>(outcome: PromiseSettledResult<T> | undefined): T {
  if (outcome?.status !== 'fulfilled') throw new Error('Expected a fulfilled race outcome.');
  return outcome.value;
}

type CompositionCount = 8 | 19 | 20;

const EXPECTED_ROSTERS: Readonly<Record<CompositionCount, readonly string[]>> = {
  8: [
    'admiral', 'wing-commander', 'icebreaker-miner', 'shepherd-scientist',
    'quellon-explorer', 'refinery-124-pdf-colonel',
    'joint-engineering-quellon-refinery', 'joint-engineering-shepherd-icebreaker',
  ],
  19: [
    'admiral', 'executive-officer', 'wing-commander', 'dione-captain', 'dione-president',
    'icebreaker-captain', 'icebreaker-engineer', 'icebreaker-miner',
    'shepherd-captain', 'shepherd-engineer', 'shepherd-scientist',
    'quellon-captain', 'quellon-engineer', 'quellon-explorer',
    'refinery-124-captain', 'refinery-124-engineer', 'refinery-124-pdf-colonel',
    'capybara-captain', 'capybara-recycler',
  ],
  20: [
    'admiral', 'executive-officer', 'wing-commander', 'dione-captain', 'dione-engineer',
    'dione-president', 'icebreaker-captain', 'icebreaker-engineer', 'icebreaker-miner',
    'shepherd-captain', 'shepherd-engineer', 'shepherd-scientist',
    'quellon-captain', 'quellon-engineer', 'quellon-explorer',
    'refinery-124-captain', 'refinery-124-engineer', 'refinery-124-pdf-colonel',
    'capybara-captain', 'capybara-recycler',
  ],
};

function request<T extends Record<string, unknown>>(data: T, uid: string) {
  return callableRequest(data, uid);
}

// Test-only GM password. The digest was computed independently with
// `printf '%s' 'test-gm-passphrase' | shasum -a 256`.
async function loginTestGm(uid: string) {
  mock.documents.set('serverConfig/gmAccess', {
    passwordSha256: '6bf3552f42035f58d855c076cc36110a5b817a2f36a6da926697c8e5d7d06632',
  });
  await loginGmAccess.run(request({ password: 'test-gm-passphrase' }, uid));
}

function read(path: string) {
  return mock.documents.get(path);
}

function markTransientPlayerOffline(sessionId: string, uid: string) {
  const path = `sessions/${sessionId}/players/${uid}`;
  const current = read(path);
  if (!current) throw new Error(`Missing transient player fixture: ${path}`);
  const seatId = current.seatId;
  mock.documents.set(path, {
    ...current,
    connected: false,
    lastSeenAt: mock.MockTimestamp.fromDate(
      new Date(Date.now() - PRESENCE_LEASE_MS - 1),
    ),
  });
  if (typeof seatId === 'string') {
    const seatPath = `sessions/${sessionId}/seats/${seatId}`;
    const seat = read(seatPath);
    if (seat?.holderUid === uid && seat.status === 'claimed') {
      mock.documents.set(seatPath, {
        ...seat,
        status: 'open',
        holderUid: null,
        claimedAt: null,
      });
    }
  }
}

function canonicalStateValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalStateValue);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalStateValue(item)]),
  );
}

function stateSnapshot(excludedPaths: readonly string[] = []) {
  const excluded = new Set(excludedPaths);
  return JSON.stringify([...mock.documents.entries()]
    .filter(([path]) => !excluded.has(path))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, fields]) => [path, canonicalStateValue(fields)]));
}

async function composeProductionSession(
  playerCount: CompositionCount,
  options: {
    readonly automaticLoyalties?: boolean;
    readonly afterSetup?: (context: {
      readonly sessionId: string;
      readonly ownerUid: string;
      readonly instanceId: string;
      readonly activeRoleIds: readonly string[];
      readonly coreUids: readonly string[];
    }) => Promise<void>;
    readonly afterAssignments?: (context: {
      readonly sessionId: string;
      readonly ownerUid: string;
      readonly instanceId: string;
      readonly activeRoleIds: readonly string[];
      readonly coreUids: readonly string[];
      readonly setupRevision: number;
    }) => Promise<number | void>;
  } = {},
) {
  const ownerUid = `gm-${playerCount}`;
  const created = await createSession.run(request({
    requestId: `create-${playerCount}`,
    name: `Production ${playerCount}`,
    displayName: 'Production GM',
    playerCount,
    chartId: 'A',
    expansion: playerCount >= 19 ? 'capybara' : 'base',
    turnLimit: 8,
  }, ownerUid));
  const session = created.session as Record<string, unknown>;
  const sessionId = session.id as string;
  const joinCode = session.joinCode as string;
  const expectedRoleIds = EXPECTED_ROSTERS[playerCount];
  expect(session.activeRoleIds).toEqual(expectedRoleIds);
  const activeRoleIds = [...expectedRoleIds];
  const coreUids = activeRoleIds.map((_roleId, index) => `player-${playerCount}-${index}`);

  for (const uid of coreUids) {
    await joinSession.run(request({ joinCode, displayName: uid }, uid));
  }
  let raceJoinResults: PromiseSettledResult<unknown>[] = [];
  const raceJoinUid = playerCount === 8 ? `racer-${playerCount}` : null;
  if (raceJoinUid) {
    raceJoinResults = await Promise.allSettled([
      joinSession.run(request({ joinCode, displayName: 'Racer A' }, raceJoinUid)),
      joinSession.run(request({ joinCode, displayName: 'Racer B' }, raceJoinUid)),
    ]);
    await disconnectFromSession.run(request({
      sessionId,
      connectionGeneration: read(`sessions/${sessionId}/players/${raceJoinUid}`)?.connectionGeneration,
    }, raceJoinUid));
  }
  if (playerCount === 20) {
    await joinSession.run(request({ joinCode, displayName: 'Press Officer' }, `press-${playerCount}`));
  }
  const extraGmUid = playerCount === 20 ? `extra-gm-${playerCount}` : null;
  if (extraGmUid) {
    await joinSession.run(request({ joinCode, displayName: 'Second GM' }, extraGmUid));
  }

  await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
  await loginTestGm(ownerUid);
  await claimGmInstance.run(request({
    sessionId,
    instanceId: `bridge-${playerCount}`,
    name: 'Bridge GM',
    deviceLabel: 'Composition test',
  }, ownerUid));
  if (extraGmUid) {
    await elevateToGm.run(request({ sessionId, targetUid: extraGmUid }, ownerUid));
    await loginTestGm(extraGmUid);
    await claimGmInstance.run(request({
      sessionId,
      instanceId: `observer-${playerCount}`,
      name: 'Second GM',
      deviceLabel: 'Composition test',
    }, extraGmUid));
  }

  const configuration = {
    sessionId,
    instanceId: `bridge-${playerCount}`,
    requestId: `confirm-${playerCount}`,
    expectedSetupRevision: 0,
    playerCount,
    chartId: 'A',
    expansion: playerCount >= 19 ? 'capybara' : 'base',
    turnLimit: 8,
    dioneEnabled: playerCount >= 12,
    capybaraEnabled: true,
    activeRoleIds,
    // The 8-player fixture exercises explicit loyalty composition and IA races.
    // Ordinary setups now assign Wolves automatically; use the supported
    // optional Arbour configuration for this explicit-assignment scenario.
    universalArbourEnabled: playerCount === 8 && !options.automaticLoyalties,
  };
  const confirmed = await confirmSetup.run(request(configuration, ownerUid)) as {
    setupRevision: number;
  };
  let setupRevision = confirmed.setupRevision;
  await options.afterSetup?.({
    sessionId,
    ownerUid,
    instanceId: `bridge-${playerCount}`,
    activeRoleIds,
    coreUids,
  });
  for (const [index, roleId] of activeRoleIds.entries()) {
    const uid = coreUids[index]!;
    const assignment = await assignRole.run(request({
      sessionId,
      instanceId: `bridge-${playerCount}`,
      requestId: `assign-${playerCount}-${index}`,
      targetUid: uid,
      roleId,
    }, ownerUid));
    setupRevision = (assignment as { setupRevision: number }).setupRevision;
    const seat = await claimSeat.run(request({
      sessionId,
      seatId: roleId,
      requestId: `seat-${playerCount}-${index}`,
      expectedSetupRevision: setupRevision,
    }, uid));
    setupRevision = (seat as { setupRevision: number }).setupRevision;
  }

  const revisedSetupRevision = await options.afterAssignments?.({
    sessionId,
    ownerUid,
    instanceId: `bridge-${playerCount}`,
    activeRoleIds,
    coreUids,
    setupRevision,
  });
  if (typeof revisedSetupRevision === 'number') setupRevision = revisedSetupRevision;

  let iaRaceResults: PromiseSettledResult<unknown>[] = [];
  let iaRaceRequests: Array<Record<string, unknown>> = [];
  let iaRaceWinner: { request: Record<string, unknown>; result: Record<string, unknown> } | null = null;
  if (playerCount === 8 && !options.automaticLoyalties) {
    await expect(assignLoyalty.run(request({
      sessionId,
      instanceId: `bridge-${playerCount}`,
      requestId: `loyalty-${playerCount}-intelligence-without-wolf`,
      targetUid: coreUids[1]!,
      kind: 'intelligence-agent',
      suspicion: 6,
    }, ownerUid))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/Wolf/i),
    });

    const wolfAssignment = await assignLoyalty.run(request({
      sessionId,
      instanceId: `bridge-${playerCount}`,
      requestId: `loyalty-${playerCount}-wolf`,
      targetUid: coreUids[0]!,
      kind: 'wolf-agent',
      suspicion: 0,
    }, ownerUid));
    setupRevision = (wolfAssignment as { setupRevision: number }).setupRevision;

    iaRaceRequests = [1, 2].map((index, requestIndex) => ({
      sessionId,
      instanceId: `bridge-${playerCount}`,
      requestId: `loyalty-${playerCount}-ia-race-${requestIndex}`,
      targetUid: coreUids[index]!,
      kind: 'intelligence-agent',
      suspicion: 6,
    }));
    iaRaceResults = await Promise.allSettled(iaRaceRequests.map((iaRequest) =>
      assignLoyalty.run(request(iaRequest, ownerUid))));
    expect(iaRaceResults.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(iaRaceResults.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    const iaWinnerIndex = iaRaceResults.findIndex((outcome) => outcome.status === 'fulfilled');
    if (iaWinnerIndex < 0) throw new Error('The Intelligence Agent race produced no committed result.');
    iaRaceWinner = {
      request: iaRaceRequests[iaWinnerIndex]!,
      result: fulfilledValue(iaRaceResults[iaWinnerIndex]) as Record<string, unknown>,
    };
    setupRevision = iaRaceWinner.result.setupRevision as number;
    const iaWinnerUid = iaRaceWinner.request.targetUid as string;
    await expect(assignLoyalty.run(request(iaRaceWinner.request, ownerUid)))
      .resolves.toEqual(iaRaceWinner.result);

    const iaSecretsAfterRace = [...mock.documents.entries()].filter(([path, fields]) =>
      path.startsWith(`sessions/${sessionId}/secrets/loyalty-`) &&
      (fields.payload as Record<string, unknown> | undefined)?.kind === 'intelligence-agent');
    expect(iaSecretsAfterRace).toHaveLength(1);

    mock.documents.set(`sessions/${sessionId}/events/legacy-event-collision`, {
      type: 'loyalty-assignment',
      result: { sessionId, setupRevision, assignedUids: [coreUids[3]] },
    });
    await expect(assignLoyalty.run(request({
      sessionId,
      instanceId: `bridge-${playerCount}`,
      requestId: 'legacy-event-collision',
      targetUid: coreUids[3]!,
      kind: 'fleet-loyalist',
      suspicion: 0,
    }, ownerUid))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/legacy|unbound|receipt/i),
    });

    for (const [index, uid] of coreUids.entries()) {
      if (index === 0 || uid === iaWinnerUid) continue;
      const assignment = await assignLoyalty.run(request({
        sessionId,
        instanceId: `bridge-${playerCount}`,
        requestId: `loyalty-${playerCount}-${index}`,
        targetUid: uid,
        kind: index === coreUids.length - 1 ? 'universal-arbour' : 'fleet-loyalist',
        suspicion: index === coreUids.length - 1 ? 10 : 0,
      }, ownerUid));
      setupRevision = (assignment as { setupRevision: number }).setupRevision;
    }

    markTransientPlayerOffline(sessionId, coreUids[1]!);
    const resumedBeforeStart = await resumeSession.run(request({ sessionId }, coreUids[1]!));
    const resumedRoleId = (read(`sessions/${sessionId}/players/${coreUids[1]}`) as StoredDocument).assignedRoleId;
    expect(resumedBeforeStart).toMatchObject({
      session: { id: sessionId, phase: 'casting', setupRevision },
      player: { uid: coreUids[1], assignedRoleId: resumedRoleId },
    });
    expect(JSON.stringify(resumedBeforeStart)).not.toMatch(/wolf-agent|intelligence-agent|selectedWolfRoleIds/);
  }

  if (playerCount === 20) {
    await refreshPresence.run(request({ sessionId, activeConsoleRoleId: 'press-officer' }, `press-${playerCount}`));
  }

  let startRequest = {
    sessionId,
    instanceId: `bridge-${playerCount}`,
    requestId: `start-${playerCount}`,
    expectedSetupRevision: setupRevision,
  };
  type StartedResult = {
    status: string;
    setupRevision: number;
    currentTurn: number;
    setupReceipt: Record<string, unknown>;
  };
  let started: StartedResult;
  let startRaceResults: PromiseSettledResult<unknown>[] = [];
  let startRaceRequests: typeof startRequest[] = [];
  if (extraGmUid) {
    startRaceRequests = [startRequest, {
      ...startRequest,
      requestId: `${startRequest.requestId}-observer`,
      instanceId: `observer-${playerCount}`,
    }];
    startRaceResults = await Promise.allSettled([
      startGame.run(request(startRaceRequests[0]!, ownerUid)),
      startGame.run(request(startRaceRequests[1]!, extraGmUid)),
    ]);
    const committedIndex = startRaceResults.findIndex((result) =>
      result.status === 'fulfilled' && (result.value as StartedResult).status === 'committed');
    if (committedIndex < 0) throw new Error('The authorized start race produced no committed result.');
    started = fulfilledValue(startRaceResults[committedIndex]) as StartedResult;
    startRequest = startRaceRequests[committedIndex]!;
  } else {
    started = await startGame.run(request(startRequest, ownerUid)) as StartedResult;
  }

  return {
    ownerUid,
    sessionId,
    activeRoleIds,
    coreUids,
    started,
    startRequest,
    extraGmUid,
    raceJoinResults,
    raceJoinUid,
    startRaceResults,
    startRaceRequests,
    iaRaceResults,
    iaRaceRequests,
    iaRaceWinner,
  };
}

async function clearComposedBriefing(composition: Awaited<ReturnType<typeof composeProductionSession>>) {
  const phase = read(`sessions/${composition.sessionId}`)?.turnPhase as StoredDocument;
  const pause = phase.timerPause as StoredDocument;
  // Cycle One has the existing ten-minute setup schedule; later cycles use five.
  expect(pause).toMatchObject({ reason: 'turn-interstitial', remainingMs: 600_000 });
  await expect(clearTurnAdvanceInterstitial.run(request({
    sessionId: composition.sessionId, expectedCycle: 1, expectedPausedAt: pause.pausedAt,
    requestId: 'composed-cycle-one-briefing-clear',
  }, composition.coreUids[0]!))).resolves.toMatchObject({ status: 'cleared', cycle: 1 });
  expect((read(`sessions/${composition.sessionId}`)?.turnPhase as StoredDocument).timerPause).toBeUndefined();
}

describe('Prompt 020 production lobby-to-Team-Phase composition', () => {
  beforeEach(() => mock.reset());

  it('parks a travelling shuttle atomically when the ordinary airspace deadline catches up at advanceTurn', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T16:00:00.000Z'));
    try {
      const composition = await composeProductionSession(8);
      await clearComposedBriefing(composition);
      const sessionPath = `sessions/${composition.sessionId}`;
      const initial = read(sessionPath) as StoredDocument;
      const teamPhaseEndsAt = new Date(Date.parse('2026-09-23T16:00:00.000Z') + 2_000).toISOString();
      const openAirspaceEndsAt = new Date(Date.parse('2026-09-23T16:00:00.000Z') + 22_000).toISOString();
      const initialPhase = { teamPhaseEndsAt, openAirspaceEndsAt };
      (initial.turnPhase as StoredDocument).teamPhaseEndsAt = teamPhaseEndsAt;
      (initial.turnPhase as StoredDocument).openAirspaceEndsAt = openAirspaceEndsAt;
      const wingCommanderIndex = composition.activeRoleIds.indexOf('wing-commander');
      const shuttleHolderUid = composition.coreUids[wingCommanderIndex]!;

      vi.setSystemTime(new Date(Date.parse(initialPhase.teamPhaseEndsAt) + 1));
      await beginOpenAirspacePhase.run(request({
        sessionId: composition.sessionId,
        expectedTurn: 1,
      }, shuttleHolderUid));
      const opened = read(sessionPath) as StoredDocument;
      const openPhase = opened.turnPhase as { openAirspaceEndsAt: string };

      await requestShuttleDeparture.run(request({
        sessionId: composition.sessionId,
        requestId: 'p371-departure',
        shuttleId: 'starlight',
        destinationShipId: 'icebreaker',
        expectedControlRevision: 0,
        expectedCycle: 1,
      }, shuttleHolderUid));
      await beginShuttleTransit.run(request({
        sessionId: composition.sessionId,
        requestId: 'p371-transit',
        shuttleId: 'starlight',
        expectedDepartureRequestId: 'p371-departure',
        expectedControlRevision: 0,
        expectedCycle: 1,
      }, shuttleHolderUid));

      const transitPath = `${sessionPath}/shuttleDepartures/starlight`;
      expect(read(transitPath)).toMatchObject({ status: 'in-transit', destinationShipId: 'icebreaker' });
      const transit = read(transitPath)!;
      expect(Date.parse(transit.arrivesAt as string)).toBeGreaterThan(Date.parse(openPhase.openAirspaceEndsAt));

      for (let heartbeatAt = Date.parse(initialPhase.teamPhaseEndsAt) + 30_000;
        heartbeatAt < Date.parse(openPhase.openAirspaceEndsAt);
        heartbeatAt += 30_000) {
        vi.setSystemTime(new Date(heartbeatAt));
        await refreshPresence.run(request({
          sessionId: composition.sessionId,
          instanceId: composition.startRequest.instanceId,
        }, composition.ownerUid));
      }
      vi.setSystemTime(new Date(Date.parse(openPhase.openAirspaceEndsAt) + 1));
      expect(read(transitPath)).toMatchObject({ status: 'in-transit' });

      await expect(advanceTurn.run(request({
        sessionId: composition.sessionId,
        instanceId: composition.startRequest.instanceId,
        requestId: 'p371-advance',
        expectedTurn: 1,
      }, composition.ownerUid))).resolves.toMatchObject({ currentTurn: 2 });

      const closed = read(sessionPath) as StoredDocument;
      expect(closed).toMatchObject({
        currentTurn: 2,
        shuttleDockings: expect.arrayContaining([
          { shuttleId: 'starlight', shipId: 'aegis', dockedAt: openPhase.openAirspaceEndsAt },
        ]),
      });
      expect(mock.documents.has(transitPath)).toBe(false);
      expect(mock.documents.has(`${sessionPath}/shuttleTransitChains/starlight`)).toBe(false);
      expect(read(`${sessionPath}/events/${airspaceClosureEventId(1, openPhase.openAirspaceEndsAt)}`))
        .toMatchObject({ type: 'airspace-closure-parking', turn: 1, serverTime: openPhase.openAirspaceEndsAt });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a late arrival from stealing the deadline host before the delayed parking task runs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T16:00:00.000Z'));
    try {
      const composition = await composeProductionSession(8);
      await clearComposedBriefing(composition);
      const sessionPath = `sessions/${composition.sessionId}`;
      const initial = read(sessionPath) as StoredDocument;
      const teamPhaseEndsAt = new Date(Date.parse('2026-09-23T16:00:00.000Z') + 2_000).toISOString();
      const openAirspaceEndsAt = new Date(Date.parse('2026-09-23T16:00:00.000Z') + 22_000).toISOString();
      (initial.turnPhase as StoredDocument).teamPhaseEndsAt = teamPhaseEndsAt;
      (initial.turnPhase as StoredDocument).openAirspaceEndsAt = openAirspaceEndsAt;
      const wingCommanderIndex = composition.activeRoleIds.indexOf('wing-commander');
      const shuttleHolderUid = composition.coreUids[wingCommanderIndex]!;

      vi.setSystemTime(new Date(Date.parse(teamPhaseEndsAt) + 1));
      await beginOpenAirspacePhase.run(request({
        sessionId: composition.sessionId,
        expectedTurn: 1,
      }, shuttleHolderUid));
      const opened = read(sessionPath) as StoredDocument;
      const openPhase = opened.turnPhase as TurnPhase;

      await requestShuttleDeparture.run(request({
        sessionId: composition.sessionId,
        requestId: 'p371-late-departure',
        shuttleId: 'starlight',
        destinationShipId: 'icebreaker',
        expectedControlRevision: 0,
        expectedCycle: 1,
      }, shuttleHolderUid));
      await beginShuttleTransit.run(request({
        sessionId: composition.sessionId,
        requestId: 'p371-late-transit',
        shuttleId: 'starlight',
        expectedDepartureRequestId: 'p371-late-departure',
        expectedControlRevision: 0,
        expectedCycle: 1,
      }, shuttleHolderUid));

      const transitPath = `${sessionPath}/shuttleDepartures/starlight`;
      const transit = read(transitPath)!;
      expect(Date.parse(transit.arrivesAt as string)).toBeGreaterThan(Date.parse(openPhase.openAirspaceEndsAt));
      vi.setSystemTime(new Date(Date.parse(transit.departedAt as string) + 30_000));
      await refreshPresence.run(request({ sessionId: composition.sessionId }, shuttleHolderUid));
      vi.setSystemTime(new Date(Date.parse(transit.arrivesAt as string) + 1));

      await expect(completeShuttleArrival.run(request({
        sessionId: composition.sessionId,
        shuttleId: 'starlight',
        transitRequestId: 'p371-late-transit',
        expectedControlRevision: 0,
      }, shuttleHolderUid))).rejects.toMatchObject({ code: 'failed-precondition' });
      expect(read(transitPath)).toMatchObject({ status: 'in-transit' });

      const task = airspaceClosureTaskPlan(
        composition.sessionId,
        1,
        openPhase,
        'active',
        Date.parse(openPhase.openAirspaceEndsAt) - 1,
      )!;
      await (parkShuttlesAtAirspaceClosure as { run: (event: unknown) => Promise<void> }).run({
        id: task.taskId,
        data: {
          sessionId: task.sessionId,
          cycle: task.cycle,
          deadlineAt: task.deadlineAt,
          wakeIndex: task.wakeIndex,
        },
      });

      const closed = read(sessionPath) as StoredDocument;
      expect(closed.shuttleDockings).toEqual(expect.arrayContaining([
        { shuttleId: 'starlight', shipId: 'aegis', dockedAt: openPhase.openAirspaceEndsAt },
      ]));
      expect(mock.documents.has(transitPath)).toBe(false);
      expect(mock.documents.has(`${sessionPath}/shuttleTransitChains/starlight`)).toBe(false);
      expect(read(`${sessionPath}/events/${airspaceClosureEventId(1, openPhase.openAirspaceEndsAt)}`))
        .toMatchObject({ type: 'airspace-closure-parking', turn: 1, serverTime: openPhase.openAirspaceEndsAt });
      expect([...mock.documents.keys()].some(path => path.startsWith(`${sessionPath}/events/shuttle-arrival-`)))
        .toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects malformed presence role ids before opening a transaction', async () => {
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'a'.repeat(129),
    }, 'u1'))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: { role: 'admiral' },
    }, 'u1'))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mock.transactionAttempts).not.toHaveBeenCalled();
  });

  it('projects create, join, and resume composition maps to the locked vessel set', async () => {
    const composition = await composeProductionSession(8);
    const storedSession = read(`sessions/${composition.sessionId}`) as StoredDocument;
    const ownershipManifest = read(`sessions/${composition.sessionId}/craftOwnership/manifest`) as StoredDocument;
    expect((ownershipManifest.roleOwnedCraft as Array<Record<string, unknown>>).map(({ id }) => id))
      .toEqual(expect.arrayContaining([
        'snn-press-shuttle', 'starlight', 'fighter-wing-alpha', 'fighter-wing-bravo',
        'highwall', 'endeavour', 'hummingbird', 'chepu', 'pdf-escort-fighter-wing',
        'wobbly', 'ally',
      ]));
    expect(ownershipManifest.roleOwnedCraft).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'macaw' }),
      expect.objectContaining({ id: 'boa' }),
    ]));
    const joined = await joinSession.run(request({
      joinCode: storedSession.joinCode as string,
      displayName: 'Late member',
    }, 'late-member-8')) as { session: Record<string, unknown> };
    const resumed = await resumeSession.run(request({
      sessionId: composition.sessionId,
    }, composition.coreUids[0]!)) as { session: Record<string, unknown> };
    const expectedVessels = ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
    for (const session of [joined.session, resumed.session]) {
      expect(session.activeVesselIds).toEqual(expectedVessels);
      for (const field of [
        'shipResources', 'shipUnrest', 'shipSurvivors', 'shipConsoleLocks', 'shipJumpStates',
      ]) {
        expect(Object.keys(session[field] as Record<string, unknown>)).toEqual(expectedVessels);
      }
      expect(session.shipGalacticCoordinates).toBeUndefined();
      expect(session.shipNavigationLogs).toBeUndefined();
      expect(session.shipResources).not.toHaveProperty('capybara');
      expect(session.shipSurvivors).not.toHaveProperty('capybara');
      expect(session.shuttleDockings).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ shuttleId: 'macaw' }),
        expect.objectContaining({ shuttleId: 'boa' }),
      ]));
    }
  });

  it('reconciles lobby vessel maps atomically in both directions and replays read-only', async () => {
    const ownerUid = 'setup-owner';
    const created = await createSession.run(request({
      requestId: 'setup-create', playerCount: 8, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    await joinSession.run(request({ joinCode, displayName: 'Setup owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginTestGm(ownerUid);
    await claimGmInstance.run(request({
      sessionId, instanceId: 'setup-bridge', name: 'Setup bridge', deviceLabel: 'Composition test',
    }, ownerUid));

    const sessionPath = `sessions/${sessionId}`;
    const navigationPath = `${sessionPath}/serverState/navigation`;
    const before = read(sessionPath) as StoredDocument;
    before.shipResources = {
      ...(before.shipResources as Record<string, unknown>),
      aegis: { ...(before.shipResources as Record<string, Record<string, unknown>>).aegis, fuel: 1 },
    };
    mock.documents.set(sessionPath, before);
    const navigationBefore = read(navigationPath) as StoredDocument;
    mock.documents.set(navigationPath, {
      ...navigationBefore,
      shipGalacticCoordinates: {
        ...(navigationBefore.shipGalacticCoordinates as Record<string, unknown>), aegis: '5143',
      },
    });

    const expansionRoles = recommendedRoleIds(19);
    const expanded = await confirmSetup.run(request({
      sessionId,
      instanceId: 'setup-bridge',
      requestId: 'setup-expand',
      expectedSetupRevision: 0,
      playerCount: 19,
      chartId: 'A',
      expansion: 'capybara',
      turnLimit: 8,
      dioneEnabled: true,
      capybaraEnabled: true,
      activeRoleIds: expansionRoles,
    }, ownerUid)) as Record<string, unknown>;
    expect(expanded.status).toBe('committed');
    const expandedSession = read(sessionPath) as StoredDocument;
    const expandedOwnership = read(`${sessionPath}/craftOwnership/manifest`) as StoredDocument;
    expect(expandedSession.activeVesselIds).toEqual([
      'aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara',
    ]);
    expect((expandedSession.shipResources as Record<string, Record<string, number>>).aegis?.fuel).toBe(1);
    expect(expandedSession.shipGalacticCoordinates).toBeUndefined();
    expect((read(navigationPath)?.shipGalacticCoordinates as Record<string, string>).aegis).toBe('5143');
    expect((expandedSession.shipResources as Record<string, Record<string, number>>).capybara).toMatchObject({ scrap: 3 });
    expect((expandedSession.shipSurvivors as Record<string, number>).capybara).toBe(20_000);
    expect(expandedOwnership.roleOwnedCraft).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'macaw', ownerRoleId: 'capybara-captain' }),
      expect.objectContaining({ id: 'boa', ownerRoleId: 'capybara-recycler' }),
    ]));
    expect(expandedSession.shuttleDockings).toEqual(expect.arrayContaining([
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' },
    ]));
    expect(expandedSession.shuttleVisitLog).toEqual(expect.arrayContaining([
      expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'dione', occurredAt: 'SESSION START' }),
    ]));
    expect(expandedSession.shuttleDockings).toEqual(expect.arrayContaining([
      { shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' },
      { shuttleId: 'boa', shipId: 'capybara', dockedAt: 'SESSION START' },
    ]));

    const baseRoles = recommendedRoleIds(8);
    const narrowed = await confirmSetup.run(request({
      sessionId,
      instanceId: 'setup-bridge',
      requestId: 'setup-narrow',
      expectedSetupRevision: 1,
      playerCount: 8,
      chartId: 'A',
      expansion: 'base',
      turnLimit: 8,
      dioneEnabled: false,
      capybaraEnabled: true,
      activeRoleIds: baseRoles,
    }, ownerUid)) as Record<string, unknown>;
    expect(narrowed.status).toBe('committed');
    const narrowedSession = read(sessionPath) as StoredDocument;
    const narrowedOwnership = read(`${sessionPath}/craftOwnership/manifest`) as StoredDocument;
    expect(narrowedSession.activeVesselIds).toEqual([
      'aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124',
    ]);
    expect((narrowedSession.shipResources as Record<string, Record<string, number>>).aegis?.fuel).toBe(1);
    expect(narrowedSession.shipResources).not.toHaveProperty('capybara');
    expect(narrowedSession.shipSurvivors).not.toHaveProperty('capybara');
    expect(narrowedOwnership.roleOwnedCraft).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'macaw' }),
      expect.objectContaining({ id: 'boa' }),
    ]));
    expect(narrowedSession.shuttleDockings).toEqual(expect.arrayContaining([
      { shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'SESSION START' },
    ]));
    expect(narrowedSession.shuttleVisitLog).toEqual(expect.arrayContaining([
      expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis', occurredAt: 'SESSION START' }),
    ]));
    expect(narrowedSession.shuttleDockings).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ shuttleId: 'macaw' }),
      expect.objectContaining({ shuttleId: 'boa' }),
    ]));
    const stateAfterCommit = stateSnapshot();
    await expect(confirmSetup.run(request({
      sessionId,
      instanceId: 'setup-bridge',
      requestId: 'setup-expand',
      expectedSetupRevision: 0,
      playerCount: 19,
      chartId: 'A',
      expansion: 'capybara',
      turnLimit: 8,
      dioneEnabled: true,
      capybaraEnabled: true,
      activeRoleIds: expansionRoles,
    }, ownerUid))).resolves.toMatchObject({ status: 'replayed' });
    expect(stateSnapshot()).toBe(stateAfterCommit);
  });

  it('denies inactive ship counters to a GM while allowing active expansion counters', async () => {
    const base = await composeProductionSession(8);
    await expect(adjustShipResource.run(request({
      sessionId: base.sessionId,
      instanceId: 'bridge-8',
      shipId: 'capybara',
      resourceId: 'scrap',
      delta: 1,
      requestId: 'inactive-counter',
      expectedRevision: 0,
    }, base.ownerUid))).rejects.toMatchObject({ code: 'failed-precondition' });

    mock.reset();
    const expansion = await composeProductionSession(19);
    await expect(adjustShipResource.run(request({
      sessionId: expansion.sessionId,
      instanceId: 'bridge-19',
      shipId: 'capybara',
      resourceId: 'scrap',
      delta: 1,
      requestId: 'active-counter',
      expectedRevision: 0,
    }, expansion.ownerUid))).resolves.toMatchObject({ amount: 4 });
  });

  it('replays a vessel result exactly and rejects request-id payload collisions', async () => {
    const base = await composeProductionSession(8);
    const command = {
      sessionId: base.sessionId,
      instanceId: 'bridge-8',
      shipId: 'aegis',
      resourceId: 'fuel',
      delta: 1,
      requestId: 'vessel-replay-1',
      expectedRevision: 0,
    };
    const committed = await adjustShipResource.run(request(command, base.ownerUid));
    expect(committed).toMatchObject({
      actorUid: base.ownerUid, vesselId: 'aegis', turn: 1, phase: 'active',
      revision: 1, idempotencyKey: 'vessel-replay-1',
      auditId: 'adjust-resource-vessel-replay-1',
    });
    const afterCommit = stateSnapshot();
    const replay = await adjustShipResource.run(request(command, base.ownerUid));
    expect(replay).toEqual(committed);
    expect(stateSnapshot()).toBe(afterCommit);
    await expect(adjustShipResource.run(request({ ...command, delta: -1 }, base.ownerUid)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(stateSnapshot()).toBe(afterCommit);

  });

  it('denies a role command that reuses the completed setup request id', async () => {
    await expect(composeProductionSession(8, {
      afterSetup: async ({ sessionId, ownerUid, instanceId, activeRoleIds, coreUids }) => {
        await expect(assignRole.run(request({
          sessionId,
          instanceId,
          requestId: 'confirm-8',
          targetUid: coreUids[0]!,
          roleId: activeRoleIds[0]!,
        }, ownerUid))).rejects.toMatchObject({ code: 'failed-precondition' });
      },
    })).resolves.toMatchObject({ sessionId: expect.any(String) });
  });

  it.each([
    [8, 1, 8, false],
    [19, 2, 19, false],
    [20, 2, 21, true],
  ] as const)('runs the production callable path for the %i-player row', async (
    playerCount,
    expectedWolfCount,
    expectedHolderCount,
    pressClaimed,
  ) => {
    const composition = await composeProductionSession(playerCount);
    const {
      started, sessionId, activeRoleIds, coreUids, ownerUid, startRequest,
      extraGmUid, raceJoinResults, raceJoinUid, startRaceResults, startRaceRequests,
    } = composition;
    expect(started.status).toBe('committed');
    expect(started.currentTurn).toBe(1);
    expect(started.setupReceipt).toMatchObject({
      playerCount,
      wolfCount: expectedWolfCount,
      excludedGmCount: extraGmUid ? 2 : 1,
      pressEligibility: { claimed: pressClaimed },
    });

    const storedSession = read(`sessions/${sessionId}`)!;
    expect(storedSession).toMatchObject({
      phase: 'active',
      currentTurn: 1,
      configurationLocked: true,
      activeRoleIds,
      turnState: {
        currentTurn: 1,
        maxTurn: 8,
        phase: 'team',
        phaseRevision: 1,
        startedAt: expect.any(String),
        endsAt: expect.any(String),
      },
    });
    expect(storedSession.pursuitGroups).toBeUndefined();
    expect(read(`sessions/${sessionId}/serverState/navigation`)).toMatchObject({
      pursuitGroups: { 'fleet-1': 2 },
    });
    expect(read(`sessions/${sessionId}/gmDiscovery/current`)).toMatchObject({
      pursuitGroups: { 'fleet-1': 2 },
      shipFleetGroupIds: expect.objectContaining({ aegis: 'fleet-1' }),
    });
    expect(storedSession.fighterWingCounts).toEqual({
      'fighter-wing-alpha': { count: 4, revision: 0 },
      'fighter-wing-bravo': { count: 4, revision: 0 },
    });
    const storedResources = storedSession.shipResources as Record<string, Record<string, number>>;
    const storedDamage = storedSession.shipDamage as Record<string, unknown>;
    const storedMaintenance = storedSession.maintenanceCycles as Record<string, unknown>;
    for (const shipId of storedSession.activeVesselIds as string[]) {
      expect(INITIAL_SHIP_RESOURCES[shipId]).toBeDefined();
      expect(storedResources[shipId]?.securityTeams)
        .toBe(INITIAL_SHIP_RESOURCES[shipId]?.securityTeams);
      expect(storedDamage[shipId]).toEqual({ damagedSystemIds: [], destroyed: false });
      expect(storedMaintenance[shipId]).toEqual({
        step: 0, revision: 0, results: {}, charges: [], refuelled: [],
      });
    }
    expect(storedSession.fleetRedAlert).toEqual({ active: false, revision: 0 });
    expect(storedSession.pressDispatch).toEqual({ dispatches: [], revision: 0 });
    expect((read(`sessions/${sessionId}/gmInstances/bridge-${playerCount}`) as StoredDocument).responsibilities)
      .toEqual(['main', 'assistant']);

    if (extraGmUid) {
      expect(startRaceRequests).toHaveLength(2);
      expect(startRaceRequests.map(({ expectedSetupRevision }) => expectedSetupRevision))
        .toEqual([startRequest.expectedSetupRevision, startRequest.expectedSetupRevision]);
      expect(startRaceRequests.map(({ instanceId }) => instanceId))
        .toEqual(expect.arrayContaining([`bridge-${playerCount}`, `observer-${playerCount}`]));
      const raceStatuses = startRaceResults
        .filter((result): result is PromiseFulfilledResult<Record<string, unknown>> => result.status === 'fulfilled')
        .map((result) => result.value.status)
        .sort();
      expect(raceStatuses).toEqual(['committed', 'stale']);
      expect([...mock.documents.values()].filter((fields) => fields.type === 'game-started')).toHaveLength(1);
      expect([...mock.documents.keys()].filter((path) =>
        path.startsWith(`sessions/${sessionId}/secrets/setup-receipt-`),
      )).toHaveLength(1);
    }

    const claimedSeats = [...mock.documents.entries()]
      .filter(([path, fields]) => path.startsWith(`sessions/${sessionId}/seats/`) && fields.status === 'claimed');
    expect(claimedSeats).toHaveLength(activeRoleIds.length);
    expect(new Set(coreUids.map((uid) => (read(`sessions/${sessionId}/players/${uid}`) as StoredDocument).assignedRoleId)).size)
      .toBe(activeRoleIds.length);

    const loyaltySecrets = [...mock.documents.entries()]
      .filter(([path]) => path.startsWith(`sessions/${sessionId}/secrets/loyalty-`));
    expect(loyaltySecrets).toHaveLength(expectedHolderCount);
    for (const [, secret] of loyaltySecrets) {
      expect(secret.visibleToUids).toHaveLength(1);
      expect(secret).not.toHaveProperty('selectedWolfRoleIds');
    }
    expect(read(`sessions/${sessionId}/secrets/wolf-assignment`)).toMatchObject({
      visibleToUids: extraGmUid ? [ownerUid, extraGmUid] : [ownerUid],
    });

    if (playerCount === 8) {
      expect(started.setupReceipt.loyaltySource).toBe('explicit-preserved');
      expect(read(`sessions/${sessionId}/secrets/loyalty-${coreUids[0]}`)).toMatchObject({
        visibleToUids: [coreUids[0]],
        payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 },
      });
    } else {
      expect(started.setupReceipt.loyaltySource).toBe('automatic-default');
    }

    const gmInstances = [...mock.documents.entries()]
      .filter(([path]) => path.startsWith(`sessions/${sessionId}/gmInstances/`));
    expect(gmInstances).toHaveLength(extraGmUid ? 2 : 1);
    expect(gmInstances.map(([, fields]) => fields.uid)).toEqual(
      expect.arrayContaining([ownerUid, ...(extraGmUid ? [extraGmUid] : [])]),
    );

    const stateAfterStart = stateSnapshot();
    await expect(startGame.run(request(startRequest, coreUids[0]!))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(stateSnapshot()).toBe(stateAfterStart);

    await expect(startGame.run(request(startRequest, ownerUid))).resolves.toMatchObject({
      status: 'replayed',
      currentTurn: 1,
      setupRevision: started.setupRevision,
    });
    expect(stateSnapshot()).toBe(stateAfterStart);
    const duplicateStarts = await Promise.all([
      startGame.run(request(startRequest, ownerUid)),
      startGame.run(request(startRequest, ownerUid)),
    ]);
    expect(duplicateStarts).toEqual([
      expect.objectContaining({ status: 'replayed' }),
      expect.objectContaining({ status: 'replayed' }),
    ]);
    expect(stateSnapshot()).toBe(stateAfterStart);

    const staleRequest = {
      ...startRequest,
      requestId: `${startRequest.requestId}-stale`,
      expectedSetupRevision: 0,
    };
    const staleReceiptPath = `sessionStartRequests/${sessionId}_${staleRequest.requestId}`;
    const staleMarkerPath = `sessions/${sessionId}/commandReceipts/${staleRequest.requestId}`;
    const startRateLimitPath = `sessions/${sessionId}/serverState/callableRateLimit-${callableRateLimitDocumentId({
      callableName: 'startGame', sessionId, uid: ownerUid,
    })}`;
    const priorRateLimit = read(startRateLimitPath) as { requestCount?: number } | undefined;
    const beforeStale = stateSnapshot([staleReceiptPath, staleMarkerPath, startRateLimitPath]);
    const stale = await startGame.run(request(staleRequest, ownerUid));
    expect(stale).toMatchObject({ status: 'stale', currentSetupRevision: started.setupRevision });
    expect(stateSnapshot([staleReceiptPath, staleMarkerPath, startRateLimitPath])).toBe(beforeStale);
    expect(read(startRateLimitPath)).toMatchObject({ requestCount: (priorRateLimit?.requestCount ?? 0) + 1 });
    expect(read(staleReceiptPath)).toMatchObject({
      requestId: staleRequest.requestId,
      reply: { status: 'stale', currentSetupRevision: started.setupRevision },
    });
    expect(read(staleMarkerPath)).toMatchObject({
      fingerprint: expect.objectContaining({ action: 'start-game', requestId: staleRequest.requestId }),
      result: { status: 'stale', currentSetupRevision: started.setupRevision },
    });
    expect(read(`sessions/${sessionId}`)).toMatchObject({ phase: 'active', currentTurn: 1 });

    if (raceJoinUid) {
      expect(raceJoinResults).toHaveLength(2);
      expect(raceJoinResults.every((outcome) => outcome.status === 'fulfilled')).toBe(true);
      expect([...mock.documents.keys()].filter((path) =>
        path === `sessions/${sessionId}/players/${raceJoinUid}`,
      )).toHaveLength(1);
      expect(read(`sessions/${sessionId}/players/${raceJoinUid}`)).toMatchObject({
        connected: false,
        role: 'player',
      });
    }

    if (playerCount === 8) {
      const unsupportedState = stateSnapshot();
      await expect(createSession.run(request({ requestId: 'unsupported-count', playerCount: 7 }, ownerUid)))
        .rejects.toMatchObject({ code: 'invalid-argument' });
      await expect(createSession.run(request({
        requestId: 'unsupported-mode', playerCount: 19, expansion: 'base',
      }, ownerUid))).rejects.toMatchObject({ code: 'invalid-argument' });
      expect(stateSnapshot()).toBe(unsupportedState);
    }

    markTransientPlayerOffline(sessionId, coreUids[0]!);
    const resumed = await resumeSession.run(request({ sessionId }, coreUids[0]!));
    expect(resumed).toMatchObject({
      session: { id: sessionId, phase: 'active', currentTurn: 1 },
      player: {
        uid: coreUids[0], role: 'player', assignedRoleId: activeRoleIds[0], seatId: activeRoleIds[0],
      },
    });
    expect(JSON.stringify(resumed)).not.toMatch(/wolf-agent|selectedWolfRoleIds|fleet-loyalist/);
    expect(resumed).not.toHaveProperty('secrets');
  });

  it('completes Team and Coordination through Turn 2 exactly once on the production callable path', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-12T16:00:00.000Z'));
    try {
      const composition = await composeProductionSession(8);
      await clearComposedBriefing(composition);
      const sessionPath = `sessions/${composition.sessionId}`;
      const turnOne = read(sessionPath) as StoredDocument;
      const turnOnePhase = turnOne.turnPhase as { teamPhaseEndsAt: string; openAirspaceEndsAt: string };

      const initialTime = Date.parse('2026-09-12T16:00:00.000Z');
      for (let heartbeatAt = initialTime + 30_000;
        heartbeatAt < Date.parse(turnOnePhase.teamPhaseEndsAt);
        heartbeatAt += 30_000) {
        vi.setSystemTime(new Date(heartbeatAt));
        await refreshPresence.run(request({
          sessionId: composition.sessionId,
          instanceId: composition.startRequest.instanceId,
        }, composition.ownerUid));
        await refreshPresence.run(request({ sessionId: composition.sessionId }, composition.coreUids[0]!));
      }
      vi.setSystemTime(new Date(Date.parse(turnOnePhase.teamPhaseEndsAt) + 1));
      await expect(beginOpenAirspacePhase.run(request({
        sessionId: composition.sessionId,
        expectedTurn: 1,
      }, composition.coreUids[0]!))).resolves.toMatchObject({
        turnPhase: { turn: 1, airspace: { state: 'lifted' } },
      });

      for (let heartbeatAt = Date.parse(turnOnePhase.teamPhaseEndsAt) + 1_000;
        heartbeatAt < Date.parse(turnOnePhase.openAirspaceEndsAt);
        heartbeatAt += 30_000) {
        vi.setSystemTime(new Date(heartbeatAt));
        await refreshPresence.run(request({
          sessionId: composition.sessionId,
          instanceId: composition.startRequest.instanceId,
        }, composition.ownerUid));
      }
      vi.setSystemTime(new Date(Date.parse(turnOnePhase.openAirspaceEndsAt) + 1));
      const advanceRequests = [
        { sessionId: composition.sessionId, instanceId: composition.startRequest.instanceId, requestId: 'advance-turn-1a', expectedTurn: 1 },
        { sessionId: composition.sessionId, instanceId: composition.startRequest.instanceId, requestId: 'advance-turn-1b', expectedTurn: 1 },
      ];
      const advances = await Promise.allSettled(advanceRequests.map((advance) =>
        advanceTurn.run(request(advance, composition.ownerUid))));
      expect(advances.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(advances.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const advanced = advances.find((result): result is PromiseFulfilledResult<Record<string, unknown>> =>
        result.status === 'fulfilled')!.value;
      expect(advanced).toMatchObject({
        currentTurn: 2,
        turnPhase: { turn: 2, airspace: { state: 'restricted' } },
        turnState: { currentTurn: 2, phase: 'team' },
      });

      const stored = read(sessionPath) as StoredDocument;
      expect(stored).toMatchObject({
        phase: 'active',
        currentTurn: 2,
        turnPhase: { turn: 2, airspace: { state: 'restricted' } },
        turnState: { currentTurn: 2, phase: 'team' },
      });
      expect([...mock.documents.keys()].filter((path) =>
        path === `${sessionPath}/events/turn-advanced-1`,
      )).toHaveLength(1);

      const stateAfterAdvance = stateSnapshot();
      await expect(advanceTurn.run(request({
        ...advanceRequests[0], requestId: 'advance-turn-1-retry',
      }, composition.ownerUid))).rejects.toMatchObject({
        code: 'failed-precondition',
        message: expect.stringMatching(/cycle changed/i),
      });
      expect(stateSnapshot()).toBe(stateAfterAdvance);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fills absent Turn 1 state without resetting prepared damage, maintenance, alert, or dispatch state', async () => {
    const preparedDamage = { aegis: { damagedSystemIds: ['reactor'], destroyed: false } };
    const preparedMaintenance: Record<string, unknown> = {
      aegis: { step: 2, revision: 4, results: { '1': 'done' }, charges: ['reactor'], refuelled: [] },
      icebreaker: null,
      shepherd: { step: 0 },
    };
    const preparedAlert = { active: true, revision: 3, text: 'HOLD POSITION' };
    const preparedDispatch = { dispatches: [{ id: 'dispatch-1', text: 'SNN // HOLD' }], revision: 2 };
    const composition = await composeProductionSession(8, {
      afterAssignments: async ({ sessionId }) => {
        const sessionPath = `sessions/${sessionId}`;
        const session = read(sessionPath) as StoredDocument;
        session.shipDamage = preparedDamage;
        session.maintenanceCycles = preparedMaintenance;
        session.fleetRedAlert = preparedAlert;
        session.pressDispatch = preparedDispatch;
        mock.documents.set(sessionPath, session);
      },
    });

    const storedSession = read(`sessions/${composition.sessionId}`) as StoredDocument;
    expect(storedSession.shipDamage).toMatchObject({ aegis: preparedDamage.aegis });
    expect(storedSession.maintenanceCycles).toMatchObject({ aegis: preparedMaintenance.aegis });
    expect(storedSession.fleetRedAlert).toEqual(preparedAlert);
    expect(storedSession.pressDispatch).toEqual(preparedDispatch);
    for (const shipId of (storedSession.activeVesselIds as string[]).filter((id) => id !== 'aegis')) {
      expect((storedSession.shipDamage as Record<string, unknown>)[shipId]).toEqual({
        damagedSystemIds: [], destroyed: false,
      });
      expect((storedSession.maintenanceCycles as Record<string, unknown>)[shipId]).toEqual({
        step: 0, revision: 0, results: {}, charges: [], refuelled: [],
      });
    }

    mock.documents.set(
      `sessions/${composition.sessionId}/gmInstances/bridge-8/private/shipConsoleWriteGrant`,
      {
        type: 'gm-ship-console-write-grant',
        sessionId: composition.sessionId,
        instanceId: 'bridge-8',
        uid: composition.ownerUid,
        shipId: 'icebreaker',
        grantedAt: new Date(),
      },
    );
    await expect(runMaintenance.run(request({
      sessionId: composition.sessionId,
      shipId: 'icebreaker',
      requestId: 'legacy-maintenance-begin',
      instanceId: 'bridge-8',
      action: 'begin',
      expectedRevision: 0,
    }, composition.ownerUid))).resolves.toMatchObject({
      status: 'committed', step: 1, revision: 1,
      cycle: expect.objectContaining({ step: 1, revision: 1 }),
    });
  });
});

describe('Prompt 062 release and reassignment composition', () => {
  beforeEach(() => mock.reset());

  it('releases reciprocal seats before reassignment and reaches start readiness after normal claims', async () => {
    const composition = await composeProductionSession(8, {
      afterAssignments: async ({ sessionId, ownerUid, instanceId, activeRoleIds, coreUids, setupRevision }) => {
        let revision = setupRevision;
        const releaseFirst = await releaseRole.run(request({
          sessionId, instanceId, requestId: 'release-reassign-first', targetUid: coreUids[0]!,
        }, ownerUid)) as { setupRevision: number };
        revision = releaseFirst.setupRevision;
        const releaseSecond = await releaseRole.run(request({
          sessionId, instanceId, requestId: 'release-reassign-second', targetUid: coreUids[1]!,
        }, ownerUid)) as { setupRevision: number };
        revision = releaseSecond.setupRevision;

        const assignFirst = await assignRole.run(request({
          sessionId, instanceId, requestId: 'assign-reassign-first',
          targetUid: coreUids[0]!, roleId: activeRoleIds[1]!,
        }, ownerUid)) as { setupRevision: number };
        revision = assignFirst.setupRevision;
        const claimFirst = await claimSeat.run(request({
          sessionId, seatId: activeRoleIds[1]!, requestId: 'claim-reassign-first',
          expectedSetupRevision: revision,
        }, coreUids[0]!)) as { setupRevision: number };
        revision = claimFirst.setupRevision;

        const assignSecond = await assignRole.run(request({
          sessionId, instanceId, requestId: 'assign-reassign-second',
          targetUid: coreUids[1]!, roleId: activeRoleIds[0]!,
        }, ownerUid)) as { setupRevision: number };
        revision = assignSecond.setupRevision;
        const claimSecond = await claimSeat.run(request({
          sessionId, seatId: activeRoleIds[0]!, requestId: 'claim-reassign-second',
          expectedSetupRevision: revision,
        }, coreUids[1]!)) as { setupRevision: number };
        return claimSecond.setupRevision;
      },
    });

    expect(composition.started).toMatchObject({ status: 'committed', currentTurn: 1 });
    expect(read(`sessions/${composition.sessionId}/players/${composition.coreUids[0]}`)).toMatchObject({
      assignedRoleId: composition.activeRoleIds[1],
      seatId: composition.activeRoleIds[1],
    });
    expect(read(`sessions/${composition.sessionId}/players/${composition.coreUids[1]}`)).toMatchObject({
      assignedRoleId: composition.activeRoleIds[0],
      seatId: composition.activeRoleIds[0],
    });
    expect(read(`sessions/${composition.sessionId}/seats/${composition.activeRoleIds[0]}`)).toMatchObject({
      status: 'claimed', holderUid: composition.coreUids[1],
    });
    expect(read(`sessions/${composition.sessionId}/seats/${composition.activeRoleIds[1]}`)).toMatchObject({
      status: 'claimed', holderUid: composition.coreUids[0],
    });
  });
});

describe('Prompt 064 facilitator loyalty census composition', () => {
  beforeEach(() => mock.reset());

  it('removes a kicked core census entry before the role is reassigned and rebuilt', async () => {
    const composition = await composeProductionSession(8);
    const { sessionId, ownerUid, coreUids, activeRoleIds } = composition;
    const kickedUid = coreUids[0]!;
    const replacementUid = coreUids[1]!;
    const currentSession = read(`sessions/${sessionId}`) as StoredDocument;
    mock.documents.set(`sessions/${sessionId}`, {
      ...currentSession,
      phase: 'casting',
      configurationLocked: false,
    });

    await expect(kickPlayer.run(request({
      sessionId, instanceId: 'bridge-8', targetUid: kickedUid,
    }, ownerUid))).resolves.toEqual({ targetUid: kickedUid });
    expect((read(`sessions/${sessionId}/loyaltyCensus/current`) as StoredDocument).entries)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ uid: kickedUid })]));

    let setupRevision = (read(`sessions/${sessionId}`) as StoredDocument).setupRevision as number;
    const released = await releaseRole.run(request({
      sessionId, instanceId: 'bridge-8', requestId: 'release-kicked-role-replacement', targetUid: replacementUid,
    }, ownerUid)) as { setupRevision: number };
    setupRevision = released.setupRevision;
    const assigned = await assignRole.run(request({
      sessionId, instanceId: 'bridge-8', requestId: 'assign-kicked-role-replacement',
      targetUid: replacementUid, roleId: activeRoleIds[0]!,
    }, ownerUid)) as { setupRevision: number };
    setupRevision = assigned.setupRevision;
    const claimed = await claimSeat.run(request({
      sessionId, seatId: activeRoleIds[0]!, requestId: 'claim-kicked-role-replacement',
      expectedSetupRevision: setupRevision,
    }, replacementUid)) as { setupRevision: number };
    setupRevision = claimed.setupRevision;
    await expect(assignLoyalty.run(request({
      sessionId, instanceId: 'bridge-8', requestId: 'loyalty-kicked-role-replacement',
      targetUid: replacementUid, kind: 'android', suspicion: null,
    }, ownerUid))).resolves.toMatchObject({ assignedUids: [replacementUid] });

    const census = read(`sessions/${sessionId}/loyaltyCensus/current`) as StoredDocument;
    expect(census.entries).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ uid: kickedUid }),
    ]));
    expect(census.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ uid: replacementUid, kind: 'android', suspicion: null }),
    ]));
  });
});

describe('Prompt 055 private loyalty reassignment composition', () => {
  beforeEach(() => mock.reset());

  it('redacts the public loyalty audit event and fails closed when another casting action reuses its request id', async () => {
    const { sessionId, ownerUid, coreUids, activeRoleIds } = await composeProductionSession(8);
    mock.documents.set(`sessions/${sessionId}`, {
      ...(read(`sessions/${sessionId}`) as StoredDocument),
      phase: 'casting',
      configurationLocked: false,
    });
    const requestId = 'private-loyalty-cross-action';
    const targetUid = coreUids[3]!;
    await expect(assignLoyalty.run(request({
      sessionId,
      instanceId: 'bridge-8',
      requestId,
      targetUid,
      kind: 'android',
      suspicion: null,
    }, ownerUid))).resolves.toMatchObject({ assignedUids: [targetUid] });

    const event = read(`sessions/${sessionId}/events/${requestId}`);
    expect(event).toMatchObject({ type: 'loyalty-assignment', actorUid: ownerUid, requestId });
    expect(JSON.stringify(event)).not.toMatch(new RegExp(
      `${targetUid}|android|assignedUids|suspicion|partnerUid|result`,
    ));
    expect(read(`sessions/${sessionId}/loyaltyAssignmentRequests/${requestId}`)).toMatchObject({
      targetUid,
      kind: 'android',
      suspicion: null,
      result: { assignedUids: [targetUid] },
    });

    const stateAfterLoyalty = stateSnapshot();
    await expect(assignRole.run(request({
      sessionId,
      instanceId: 'bridge-8',
      requestId,
      targetUid: coreUids[4]!,
      roleId: activeRoleIds[4]!,
    }, ownerUid))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(stateSnapshot()).toBe(stateAfterLoyalty);

    await expect(releaseRole.run(request({
      sessionId,
      instanceId: 'bridge-8',
      requestId,
      targetUid: coreUids[4]!,
    }, ownerUid))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(stateSnapshot()).toBe(stateAfterLoyalty);

    await expect(setShipPreference.run(request({
      sessionId,
      requestId,
      shipId: 'icebreaker',
    }, coreUids[4]!))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(stateSnapshot()).toBe(stateAfterLoyalty);
  });

  it('retries concurrent Friend reassignment without leaving either displaced reciprocal record orphaned', async () => {
    const { sessionId, ownerUid, coreUids } = await composeProductionSession(8);
    mock.documents.set(`sessions/${sessionId}`, {
      ...(read(`sessions/${sessionId}`) as StoredDocument),
      phase: 'casting',
      configurationLocked: false,
    });
    const [firstTargetUid, firstPartnerUid, secondTargetUid, secondPartnerUid] = [
      coreUids[2]!, coreUids[3]!, coreUids[4]!, coreUids[5]!,
    ];
    mock.documents.set(`sessions/${sessionId}/secrets/loyalty-${firstTargetUid}`, {
      visibleToUids: [firstTargetUid],
      payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: firstPartnerUid },
    });
    mock.documents.set(`sessions/${sessionId}/secrets/loyalty-${firstPartnerUid}`, {
      visibleToUids: [firstPartnerUid],
      payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: firstTargetUid },
    });
    mock.documents.set(`sessions/${sessionId}/secrets/loyalty-${secondTargetUid}`, {
      visibleToUids: [secondTargetUid],
      payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: secondPartnerUid },
    });
    mock.documents.set(`sessions/${sessionId}/secrets/loyalty-${secondPartnerUid}`, {
      visibleToUids: [secondPartnerUid],
      payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: secondTargetUid },
    });
    mock.transactionAttempts.mockClear();

    await expect(Promise.all([
      assignLoyalty.run(request({
        sessionId,
        instanceId: 'bridge-8',
        requestId: 'concurrent-reassign-target',
        targetUid: firstTargetUid,
        kind: 'android',
        suspicion: null,
      }, ownerUid)),
      assignLoyalty.run(request({
        sessionId,
        instanceId: 'bridge-8',
        requestId: 'concurrent-reassign-partner',
        targetUid: secondTargetUid,
        kind: 'android',
        suspicion: null,
      }, ownerUid)),
    ])).resolves.toEqual([
      expect.objectContaining({ assignedUids: [firstTargetUid] }),
      expect.objectContaining({ assignedUids: [secondTargetUid] }),
    ]);
    expect(mock.transactionAttempts).toHaveBeenCalledTimes(3);

    expect(read(`sessions/${sessionId}/secrets/loyalty-${firstTargetUid}`)).toMatchObject({
      visibleToUids: [firstTargetUid],
      payload: { type: 'loyalty', kind: 'android', suspicion: null },
    });
    expect(read(`sessions/${sessionId}/secrets/loyalty-${secondTargetUid}`)).toMatchObject({
      visibleToUids: [secondTargetUid],
      payload: { type: 'loyalty', kind: 'android', suspicion: null },
    });
    expect(read(`sessions/${sessionId}/secrets/loyalty-${firstPartnerUid}`)).toBeUndefined();
    expect(read(`sessions/${sessionId}/secrets/loyalty-${secondPartnerUid}`)).toBeUndefined();
  });
});


describe('PC05 ordinary automatic setup composition', () => {
  beforeEach(() => mock.reset());

  it('starts the eight-player ordinary roster with automatic private Wolves and exact replay', async () => {
    const { sessionId, ownerUid, coreUids, started, startRequest } =
      await composeProductionSession(8, { automaticLoyalties: true });
    expect(started.setupReceipt.loyaltySource).toBe('automatic-default');
    const cards = coreUids.map(uid => read(`sessions/${sessionId}/secrets/loyalty-${uid}`)!);
    expect(cards.filter(card => (card.payload as StoredDocument).kind === 'wolf-agent')).toHaveLength(1);
    cards.forEach((card, index) => expect(card.visibleToUids).toEqual([coreUids[index]]));
    const priorCards = JSON.stringify(cards);
    await expect(startGame.run(request(startRequest, ownerUid)))
      .resolves.toMatchObject({ status: 'replayed', currentTurn: 1 });
    expect(JSON.stringify(coreUids.map(uid => read(`sessions/${sessionId}/secrets/loyalty-${uid}`))))
      .toBe(priorCards);
  });
});

it('starts a newly created empty roster after reducing and preserving its prior seats', async () => {
  mock.reset();
  const ownerUid = 'empty-roster-gm';
  const created = await createSession.run(request({
    requestId: 'empty-create', name: 'Empty confirmed roster', displayName: 'GM',
    playerCount: 18, chartId: 'A', expansion: 'base', turnLimit: 8,
  }, ownerUid));
  const sessionId = (created.session as StoredDocument).id as string;
  await loginTestGm(ownerUid);
  await claimGmInstance.run(request({ sessionId, instanceId: 'empty-bridge', name: 'GM', deviceLabel: 'Composition test' }, ownerUid));
  const confirmed = await confirmSetup.run(request({
    sessionId, instanceId: 'empty-bridge', requestId: 'empty-confirm', expectedSetupRevision: 0,
    playerCount: 8, chartId: 'A', expansion: 'base', turnLimit: 8,
    dioneEnabled: false, capybaraEnabled: true, activeRoleIds: EXPECTED_ROSTERS[8],
  }, ownerUid)) as { setupRevision: number };
  expect(read(`sessions/${sessionId}`)?.setupConfirmed).toBe(true);
  const configuredRoles = new Set(EXPECTED_ROSTERS[8]);
  const preservedSeats = [...mock.documents.entries()]
    .filter(([path]) => path.startsWith(`sessions/${sessionId}/seats/`))
    .map(([, seat]) => seat)
    .filter((seat) => !configuredRoles.has(seat.roleId as string));
  expect(preservedSeats.length).toBeGreaterThan(0);
  expect(preservedSeats).toEqual(expect.arrayContaining([
    expect.objectContaining({ status: 'locked', holderUid: null }),
  ]));
  await expect(startGame.run(request({
    sessionId, instanceId: 'empty-bridge', requestId: 'empty-start', expectedSetupRevision: confirmed.setupRevision,
  }, ownerUid))).resolves.toMatchObject({ currentTurn: 1 });
  expect([...mock.documents.keys()].filter(path => path.startsWith(`sessions/${sessionId}/secrets/loyalty-`))).toHaveLength(0);
});

describe('C5 base and expansion Capybara isolation', () => {
  beforeEach(() => mock.reset());

  // C5.2: the expansion Capybara's printed 20,000 survivors belong only to a
  // session that selected it. The base eight-player fleet is AEGIS 2,500,
  // Icebreaker 40,000, Shepherd 30,000, Quellon 30,000 and Refinery 124 20,000
  // (122,500); the opening transmission adds its fixed 42 to a round total.
  it('opens a base session with its own fleet survivors, never the expansion Capybara population', async () => {
    const { sessionId } = await composeProductionSession(8);
    expect(read(`sessions/${sessionId}`)).toMatchObject({
      expansion: 'base',
      turnStartAnnouncement: { turn: 1, survivorPopulation: 122_542 },
    });
  });
});

// #645 (risk review O1 and N2): a started game stores a berth for every role holder. Kicking one
// must leave the fleet group readable, so the cycle still advances on the production callables.
describe('#645 kicking a role holder in a started game', () => {
  beforeEach(() => mock.reset());

  it('drops the kicked role holder\'s berth and still advances the cycle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-12T16:00:00.000Z'));
    try {
      const composition = await composeProductionSession(8);
      const sessionPath = `sessions/${composition.sessionId}`;
      const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
      const kicked = composition.coreUids[3]!;
      expect((read(groupPath) as StoredDocument).memberShipIds).toHaveProperty(kicked);

      await expect(kickPlayer.run(request({
        sessionId: composition.sessionId, instanceId: composition.startRequest.instanceId, targetUid: kicked,
      }, composition.ownerUid))).resolves.toEqual({ targetUid: kicked });
      expect((read(groupPath) as StoredDocument).memberShipIds).not.toHaveProperty(kicked);

      await clearComposedBriefing(composition);
      const turnOnePhase = (read(sessionPath) as StoredDocument).turnPhase as {
        teamPhaseEndsAt: string; openAirspaceEndsAt: string;
      };
      const initialTime = Date.parse('2026-09-12T16:00:00.000Z');
      for (let heartbeatAt = initialTime + 30_000; heartbeatAt < Date.parse(turnOnePhase.teamPhaseEndsAt); heartbeatAt += 30_000) {
        vi.setSystemTime(new Date(heartbeatAt));
        await refreshPresence.run(request({
          sessionId: composition.sessionId, instanceId: composition.startRequest.instanceId,
        }, composition.ownerUid));
        await refreshPresence.run(request({ sessionId: composition.sessionId }, composition.coreUids[0]!));
      }
      vi.setSystemTime(new Date(Date.parse(turnOnePhase.teamPhaseEndsAt) + 1));
      await expect(beginOpenAirspacePhase.run(request({
        sessionId: composition.sessionId, expectedTurn: 1,
      }, composition.coreUids[0]!))).resolves.toMatchObject({ turnPhase: { turn: 1, airspace: { state: 'lifted' } } });
      for (let heartbeatAt = Date.parse(turnOnePhase.teamPhaseEndsAt) + 1_000;
        heartbeatAt < Date.parse(turnOnePhase.openAirspaceEndsAt); heartbeatAt += 30_000) {
        vi.setSystemTime(new Date(heartbeatAt));
        await refreshPresence.run(request({
          sessionId: composition.sessionId, instanceId: composition.startRequest.instanceId,
        }, composition.ownerUid));
      }
      vi.setSystemTime(new Date(Date.parse(turnOnePhase.openAirspaceEndsAt) + 1));

      await expect(advanceTurn.run(request({
        sessionId: composition.sessionId, instanceId: composition.startRequest.instanceId,
        requestId: 'kick-645-advance', expectedTurn: 1,
      }, composition.ownerUid))).resolves.toMatchObject({ currentTurn: 2 });
    } finally {
      vi.useRealTimers();
    }
  });
});

// #645 (risk review S2): a berth must also name a ship of its group. Narrowing the roster in
// casting drops a ship from the group; a berth stored on that ship must go with it, or every
// later join, setup and start parses an unreadable group and the session can never start.
describe('#645 narrowing the roster after a berth was stored on a dropped ship', () => {
  beforeEach(() => mock.reset());

  it('keeps the fleet group readable, so the next player can still join', async () => {
    const ownerUid = 'narrow-owner';
    const created = await createSession.run(request({
      requestId: 'narrow-create', playerCount: 12, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    await joinSession.run(request({ joinCode, displayName: 'Owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginGmAccess.run(request({ password: 'bananasplit' }, ownerUid));
    await claimGmInstance.run(request({
      sessionId, instanceId: 'narrow-bridge', name: 'Narrow bridge', deviceLabel: 'Test',
    }, ownerUid));
    await confirmSetup.run(request({
      sessionId, instanceId: 'narrow-bridge', requestId: 'narrow-confirm-12', expectedSetupRevision: 0,
      playerCount: 12, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled: true, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(12),
    }, ownerUid));
    await joinSession.run(request({ joinCode, displayName: 'Dione President' }, 'narrow-p1'));
    await assignRole.run(request({
      sessionId, instanceId: 'narrow-bridge', requestId: 'narrow-assign', targetUid: 'narrow-p1', roleId: 'dione-president',
    }, ownerUid));
    await joinSession.run(request({ joinCode, displayName: 'Second' }, 'narrow-p2'));
    const groupPath = `sessions/${sessionId}/fleetGroups/fleet-1`;
    expect((read(groupPath) as StoredDocument).memberShipIds).toMatchObject({ 'narrow-p1': 'dione' });

    await confirmSetup.run(request({
      sessionId, instanceId: 'narrow-bridge', requestId: 'narrow-confirm-11',
      expectedSetupRevision: (read(`sessions/${sessionId}`) as StoredDocument).setupRevision as number,
      playerCount: 11, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled: false, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(11),
    }, ownerUid));
    const narrowed = read(groupPath) as StoredDocument;
    expect(narrowed.vesselIds).not.toContain('dione');
    expect(Object.values((narrowed.memberShipIds ?? {}) as Record<string, string>)).not.toContain('dione');

    await expect(joinSession.run(request({ joinCode, displayName: 'Third' }, 'narrow-p3'))).resolves.toBeDefined();
  });
});

// #645 (risk review R2-O1, R2-N1): a casting rebuild keeps a stored berth, but every in-game
// reader (the discovery projection, the known-system sender, the scout-taxi host and the fleet
// partition) prefers the stored berth to the role's ship. A player recast onto another ship in
// casting must therefore start the game on the current role's ship; a player whose role ship
// did not change keeps their berth.
describe('#645 recasting a player onto another ship before the start', () => {
  beforeEach(() => mock.reset());

  it('starts each member on the current role\'s ship and keeps a berth through a narrowing', async () => {
    const ownerUid = 'recast-owner';
    const instanceId = 'recast-bridge';
    const created = await createSession.run(request({
      requestId: 'recast-create', playerCount: 12, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    const sessionPath = `sessions/${sessionId}`;
    const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
    await joinSession.run(request({ joinCode, displayName: 'Owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginGmAccess.run(request({ password: 'bananasplit' }, ownerUid));
    await claimGmInstance.run(request({
      sessionId, instanceId, name: 'Recast bridge', deviceLabel: 'Test',
    }, ownerUid));
    const confirm = (requestId: string, playerCount: number, dioneEnabled: boolean) => confirmSetup.run(request({
      sessionId, instanceId, requestId,
      expectedSetupRevision: (read(sessionPath) as StoredDocument).setupRevision as number,
      playerCount, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(playerCount),
    }, ownerUid));
    const assign = async (requestId: string, targetUid: string, roleId: string) => {
      const assigned = await assignRole.run(request({
        sessionId, instanceId, requestId, targetUid, roleId,
      }, ownerUid)) as { setupRevision: number };
      await claimSeat.run(request({
        sessionId, seatId: roleId, requestId: `${requestId}-seat`, expectedSetupRevision: assigned.setupRevision,
      }, targetUid));
    };
    const release = (requestId: string, targetUid: string) => releaseRole.run(request({
      sessionId, instanceId, requestId, targetUid,
    }, ownerUid));

    await confirm('recast-confirm-12', 12, true);
    for (const uid of ['recast-p1', 'recast-p2', 'recast-p3']) {
      await joinSession.run(request({ joinCode, displayName: uid }, uid));
    }
    await assign('recast-assign-p1', 'recast-p1', 'dione-president');
    await assign('recast-assign-p2', 'recast-p2', 'icebreaker-miner');
    await assign('recast-assign-p3', 'recast-p3', 'icebreaker-engineer');
    await joinSession.run(request({ joinCode, displayName: 'Fourth' }, 'recast-p4'));
    expect((read(groupPath) as StoredDocument).memberShipIds).toEqual({
      'recast-p1': 'dione', 'recast-p2': 'icebreaker', 'recast-p3': 'icebreaker',
    });

    // p2 is recast onto the Shepherd; p3 moves to another Icebreaker role, so their ship stays.
    await release('recast-release-p2', 'recast-p2');
    await release('recast-release-p3', 'recast-p3');
    await assign('recast-reassign-p2', 'recast-p2', 'shepherd-scientist');
    await assign('recast-reassign-p3', 'recast-p3', 'icebreaker-miner');
    await release('recast-release-p1', 'recast-p1');

    // R2-N1: narrowing drops the Dione's berths and keeps p3's berth on the Icebreaker, which stays.
    // p2's stored berth is interim until the start rebuilds it, so it is not pinned here.
    await confirm('recast-confirm-11', 11, false);
    const narrowedBerths = (read(groupPath) as StoredDocument).memberShipIds as Record<string, string>;
    expect(Object.values(narrowedBerths)).not.toContain('dione');
    expect(narrowedBerths).not.toHaveProperty('recast-p1');
    expect(narrowedBerths['recast-p3']).toBe('icebreaker');

    // R2-O1: the start puts every member on the current role's ship.
    await expect(startGame.run(request({
      sessionId, instanceId, requestId: 'recast-start',
      expectedSetupRevision: (read(sessionPath) as StoredDocument).setupRevision as number,
    }, ownerUid))).resolves.toMatchObject({ currentTurn: 1 });
    expect((read(groupPath) as StoredDocument).memberShipIds).toEqual({
      'recast-p2': 'shepherd', 'recast-p3': 'icebreaker',
    });

    // After the next publication (any member's resume), the recast player's discovery projection
    // names their current ship.
    await resumeSession.run(request({ sessionId }, 'recast-p2'));
    await resumeSession.run(request({ sessionId }, 'recast-p3'));
    expect((read(`${sessionPath}/playerDiscoveries/recast-p2`) as StoredDocument).shipId).toBe('shepherd');
    expect((read(`${sessionPath}/playerDiscoveries/recast-p3`) as StoredDocument).shipId).toBe('icebreaker');
  });

  // CB-S2: a member released in casting has no role ship, so the start gives them no berth, even
  // though casting kept the first role's berth on a ship that stays.
  it('starts a player released in casting with no berth', async () => {
    const ownerUid = 'released-owner';
    const instanceId = 'released-bridge';
    const created = await createSession.run(request({
      requestId: 'released-create', playerCount: 12, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    const sessionPath = `sessions/${sessionId}`;
    const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
    await joinSession.run(request({ joinCode, displayName: 'Owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginGmAccess.run(request({ password: 'bananasplit' }, ownerUid));
    await claimGmInstance.run(request({
      sessionId, instanceId, name: 'Released bridge', deviceLabel: 'Test',
    }, ownerUid));
    await confirmSetup.run(request({
      sessionId, instanceId, requestId: 'released-confirm', expectedSetupRevision: 0,
      playerCount: 12, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled: true, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(12),
    }, ownerUid));
    for (const [uid, roleId] of [['released-p1', 'icebreaker-miner'], ['released-p2', 'shepherd-scientist']] as const) {
      await joinSession.run(request({ joinCode, displayName: uid }, uid));
      const assigned = await assignRole.run(request({
        sessionId, instanceId, requestId: `released-assign-${uid}`, targetUid: uid, roleId,
      }, ownerUid)) as { setupRevision: number };
      await claimSeat.run(request({
        sessionId, seatId: roleId, requestId: `released-seat-${uid}`, expectedSetupRevision: assigned.setupRevision,
      }, uid));
    }
    await joinSession.run(request({ joinCode, displayName: 'Third' }, 'released-p3'));
    expect((read(groupPath) as StoredDocument).memberShipIds).toEqual({
      'released-p1': 'icebreaker', 'released-p2': 'shepherd',
    });

    await releaseRole.run(request({
      sessionId, instanceId, requestId: 'released-release-p1', targetUid: 'released-p1',
    }, ownerUid));
    await expect(startGame.run(request({
      sessionId, instanceId, requestId: 'released-start',
      expectedSetupRevision: (read(sessionPath) as StoredDocument).setupRevision as number,
    }, ownerUid))).resolves.toMatchObject({ currentTurn: 1 });
    expect((read(groupPath) as StoredDocument).memberShipIds).toEqual({ 'released-p2': 'shepherd' });

    await resumeSession.run(request({ sessionId }, 'released-p1'));
    expect((read(`${sessionPath}/playerDiscoveries/released-p1`) as StoredDocument).shipId).toBeUndefined();
  });
});

// CB-S1: in a started, unsplit game a berth can differ from the role's ship (a scout taxi moves a
// player). The join, resume and kick rebuilds must keep it; only the start rebuilds berths from roles.
describe('#645 an in-game berth that differs from the role ship', () => {
  beforeEach(() => mock.reset());

  it('survives the holder\'s resume, another member\'s resume, a late join and a kick', async () => {
    const composition = await composeProductionSession(8);
    const sessionId = composition.sessionId;
    const groupPath = `sessions/${sessionId}/fleetGroups/fleet-1`;
    const group = read(groupPath) as StoredDocument;
    const berths = group.memberShipIds as Record<string, string>;
    const moved = Object.entries(berths).find(([, shipId]) => shipId === 'icebreaker')![0];
    // As a scout taxi leaves it: the Icebreaker role holder now berths on the Shepherd.
    mock.documents.set(groupPath, { ...group, memberShipIds: { ...berths, [moved]: 'shepherd' } });
    const movedBerth = () => ((read(groupPath) as StoredDocument).memberShipIds as Record<string, string>)[moved];

    await resumeSession.run(request({ sessionId }, moved));
    expect(movedBerth()).toBe('shepherd');
    const other = composition.coreUids.find(uid => uid !== moved && berths[uid] !== undefined)!;
    await resumeSession.run(request({ sessionId }, other));
    expect(movedBerth()).toBe('shepherd');
    const joinCode = (read(`sessions/${sessionId}`) as StoredDocument).joinCode as string;
    await joinSession.run(request({ joinCode, displayName: 'Late' }, 'in-game-late-joiner'));
    expect(movedBerth()).toBe('shepherd');
    const kicked = composition.coreUids.find(uid => uid !== moved && uid !== other && berths[uid] !== undefined)!;
    await kickPlayer.run(request({
      sessionId, instanceId: composition.startRequest.instanceId, targetUid: kicked,
    }, composition.ownerUid));
    expect(movedBerth()).toBe('shepherd');
  });
});

// CB-O1: the start publishes every player's starting projection, so each cast player can read their
// ship's navigation from cycle 1 without waiting for another member's join, resume or command.
describe('#645 the starting discovery projections', () => {
  beforeEach(() => mock.reset());

  it('names each cast player\'s ship as soon as the game starts', async () => {
    const ownerUid = 'starting-owner';
    const instanceId = 'starting-bridge';
    const created = await createSession.run(request({
      requestId: 'starting-create', playerCount: 12, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    const sessionPath = `sessions/${sessionId}`;
    await joinSession.run(request({ joinCode, displayName: 'Owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginGmAccess.run(request({ password: 'bananasplit' }, ownerUid));
    await claimGmInstance.run(request({
      sessionId, instanceId, name: 'Starting bridge', deviceLabel: 'Test',
    }, ownerUid));
    for (const uid of ['starting-p1', 'starting-p2']) {
      await joinSession.run(request({ joinCode, displayName: uid }, uid));
    }
    await confirmSetup.run(request({
      sessionId, instanceId, requestId: 'starting-confirm', expectedSetupRevision: 0,
      playerCount: 12, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled: true, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(12),
    }, ownerUid));
    for (const [uid, roleId] of [['starting-p1', 'icebreaker-miner'], ['starting-p2', 'shepherd-scientist']] as const) {
      const assigned = await assignRole.run(request({
        sessionId, instanceId, requestId: `starting-assign-${uid}`, targetUid: uid, roleId,
      }, ownerUid)) as { setupRevision: number };
      await claimSeat.run(request({
        sessionId, seatId: roleId, requestId: `starting-seat-${uid}`, expectedSetupRevision: assigned.setupRevision,
      }, uid));
    }

    await expect(startGame.run(request({
      sessionId, instanceId, requestId: 'starting-start',
      expectedSetupRevision: (read(sessionPath) as StoredDocument).setupRevision as number,
    }, ownerUid))).resolves.toMatchObject({ currentTurn: 1 });

    for (const [uid, shipId] of [['starting-p1', 'icebreaker'], ['starting-p2', 'shepherd']] as const) {
      expect(read(`${sessionPath}/playerDiscoveries/${uid}`)).toMatchObject({
        groupId: 'fleet-1', shipId, pursuitValue: 2,
        fleetGroupVesselIds: expect.arrayContaining(['icebreaker', 'shepherd']),
      });
    }
  });
});

// #645 SP-S1, SP-S2: the start's navigation read and the berths its publication uses.
describe('#645 the start\'s navigation authority and starting berths', () => {
  beforeEach(() => mock.reset());

  async function castingSession(prefix: string) {
    const ownerUid = `${prefix}-owner`;
    const instanceId = `${prefix}-bridge`;
    const created = await createSession.run(request({
      requestId: `${prefix}-create`, playerCount: 12, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    const sessionPath = `sessions/${sessionId}`;
    await joinSession.run(request({ joinCode, displayName: 'Owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginGmAccess.run(request({ password: 'bananasplit' }, ownerUid));
    await claimGmInstance.run(request({ sessionId, instanceId, name: `${prefix} bridge`, deviceLabel: 'Test' }, ownerUid));
    await confirmSetup.run(request({
      sessionId, instanceId, requestId: `${prefix}-confirm`, expectedSetupRevision: 0,
      playerCount: 12, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled: true, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(12),
    }, ownerUid));
    const assign = async (requestId: string, targetUid: string, roleId: string) => {
      const assigned = await assignRole.run(request({
        sessionId, instanceId, requestId, targetUid, roleId,
      }, ownerUid)) as { setupRevision: number };
      await claimSeat.run(request({
        sessionId, seatId: roleId, requestId: `${requestId}-seat`, expectedSetupRevision: assigned.setupRevision,
      }, targetUid));
    };
    const start = (requestId: string) => startGame.run(request({
      sessionId, instanceId, requestId,
      expectedSetupRevision: (read(sessionPath) as StoredDocument).setupRevision as number,
    }, ownerUid));
    return { ownerUid, instanceId, sessionId, joinCode, sessionPath, assign, start };
  }

  it('refuses the start over a malformed navigation authority, changes nothing, and commits the same request after repair', async () => {
    const s = await castingSession('navrefuse');
    await joinSession.run(request({ joinCode: s.joinCode, displayName: 'p1' }, 'navrefuse-p1'));
    await s.assign('navrefuse-a1', 'navrefuse-p1', 'icebreaker-miner');
    const navigationPath = `${s.sessionPath}/serverState/navigation`;
    const navigation = read(navigationPath) as StoredDocument;
    mock.documents.set(navigationPath, { ...navigation, missionExploredCoordinatesByUid: 'malformed' });
    const rateLimitPath = `${s.sessionPath}/serverState/callableRateLimit-${callableRateLimitDocumentId({
      callableName: 'startGame', sessionId: s.sessionId, uid: s.ownerUid,
    })}`;
    const before = stateSnapshot([rateLimitPath]);

    await expect(s.start('navrefuse-start')).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Start blocked: navigation.',
    });
    expect(stateSnapshot([rateLimitPath])).toBe(before);
    expect((read(s.sessionPath) as StoredDocument).phase).toBe('casting');
    expect(read(`sessionStartRequests/${s.sessionId}_navrefuse-start`)).toBeUndefined();
    expect(read(`${s.sessionPath}/commandReceipts/navrefuse-start`)).toBeUndefined();

    mock.documents.set(navigationPath, navigation);
    await expect(s.start('navrefuse-start')).resolves.toMatchObject({ status: 'committed', currentTurn: 1 });
    expect((read(`${s.sessionPath}/playerDiscoveries/navrefuse-p1`) as StoredDocument).shipId).toBe('icebreaker');
  });

  it('starts a session with no navigation document, from the legacy session fields', async () => {
    const s = await castingSession('navmissing');
    await joinSession.run(request({ joinCode: s.joinCode, displayName: 'p1' }, 'navmissing-p1'));
    await s.assign('navmissing-a1', 'navmissing-p1', 'icebreaker-miner');
    mock.documents.delete(`${s.sessionPath}/serverState/navigation`);

    await expect(s.start('navmissing-start')).resolves.toMatchObject({ status: 'committed', currentTurn: 1 });
    expect((read(`${s.sessionPath}/playerDiscoveries/navmissing-p1`) as StoredDocument).shipId).toBe('icebreaker');
  });

  it('publishes a player recast before the start with their final ship, not the casting berth', async () => {
    const s = await castingSession('recastpub');
    for (const uid of ['recastpub-p1', 'recastpub-p2']) {
      await joinSession.run(request({ joinCode: s.joinCode, displayName: uid }, uid));
    }
    await s.assign('recastpub-a1', 'recastpub-p1', 'shepherd-scientist');
    await joinSession.run(request({ joinCode: s.joinCode, displayName: 'Third' }, 'recastpub-p3'));
    const groupPath = `${s.sessionPath}/fleetGroups/fleet-1`;
    expect((read(groupPath) as StoredDocument).memberShipIds).toEqual({ 'recastpub-p1': 'shepherd' });
    await releaseRole.run(request({
      sessionId: s.sessionId, instanceId: s.instanceId, requestId: 'recastpub-r1', targetUid: 'recastpub-p1',
    }, s.ownerUid));
    await s.assign('recastpub-b1', 'recastpub-p1', 'quellon-explorer');
    await s.assign('recastpub-a2', 'recastpub-p2', 'dione-president');

    await expect(s.start('recastpub-start')).resolves.toMatchObject({ currentTurn: 1 });
    expect((read(`${s.sessionPath}/playerDiscoveries/recastpub-p1`) as StoredDocument).shipId).toBe('quellon');
    expect((read(`${s.sessionPath}/playerDiscoveries/recastpub-p2`) as StoredDocument).shipId).toBe('dione');
    expect((read(`${s.sessionPath}/playerDiscoveries/recastpub-p3`) as StoredDocument).shipId).toBeUndefined();
  });
});

// #645 SP-O1: an ended role keeps its berth as the placement trace, but every later publication of the
// member's own projection (here their reconnect) names no fleet ship while their role has none.
describe('#645 an ended role\'s own projection', () => {
  beforeEach(() => mock.reset());

  it('names no ship for a dead member awaiting a re-role or a Wolf Commander after they reconnect', async () => {
    const ownerUid = 'ended-owner';
    const instanceId = 'ended-bridge';
    const created = await createSession.run(request({
      requestId: 'ended-create', playerCount: 12, expansion: 'base', capybaraEnabled: true,
    }, ownerUid));
    const sessionId = (created.session as Record<string, unknown>).id as string;
    const joinCode = (created.session as Record<string, unknown>).joinCode as string;
    const sessionPath = `sessions/${sessionId}`;
    await joinSession.run(request({ joinCode, displayName: 'Owner' }, ownerUid));
    await elevateToGm.run(request({ sessionId, targetUid: ownerUid }, ownerUid));
    await loginGmAccess.run(request({ password: 'bananasplit' }, ownerUid));
    await claimGmInstance.run(request({ sessionId, instanceId, name: 'Ended bridge', deviceLabel: 'Test' }, ownerUid));
    for (const uid of ['ended-p1', 'ended-p2']) await joinSession.run(request({ joinCode, displayName: uid }, uid));
    await confirmSetup.run(request({
      sessionId, instanceId, requestId: 'ended-confirm', expectedSetupRevision: 0,
      playerCount: 12, chartId: 'A', expansion: 'base', turnLimit: 8, dioneEnabled: true, capybaraEnabled: true,
      activeRoleIds: recommendedRoleIds(12),
    }, ownerUid));
    for (const [uid, roleId] of [['ended-p1', 'icebreaker-miner'], ['ended-p2', 'dione-president']] as const) {
      const assigned = await assignRole.run(request({
        sessionId, instanceId, requestId: `ended-assign-${uid}`, targetUid: uid, roleId,
      }, ownerUid)) as { setupRevision: number };
      await claimSeat.run(request({
        sessionId, seatId: roleId, requestId: `ended-seat-${uid}`, expectedSetupRevision: assigned.setupRevision,
      }, uid));
    }
    await expect(startGame.run(request({
      sessionId, instanceId, requestId: 'ended-start',
      expectedSetupRevision: (read(sessionPath) as StoredDocument).setupRevision as number,
    }, ownerUid))).resolves.toMatchObject({ currentTurn: 1 });
    const groupPath = `${sessionPath}/fleetGroups/fleet-1`;
    const startBerths = (read(groupPath) as StoredDocument).memberShipIds;
    expect(startBerths).toEqual({ 'ended-p1': 'icebreaker', 'ended-p2': 'dione' });

    // The state a boarding death leaves (declareWolfAttack), and a Wolf Commander re-role.
    const p1 = read(`${sessionPath}/players/ended-p1`) as StoredDocument;
    mock.documents.set(`${sessionPath}/players/ended-p1`, { ...p1,
      replacementRoleId: null, replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null });
    mock.documents.delete(`${sessionPath}/playerDiscoveries/ended-p1`);
    const p2 = read(`${sessionPath}/players/ended-p2`) as StoredDocument;
    mock.documents.set(`${sessionPath}/players/ended-p2`, { ...p2,
      replacementRoleId: 'wolf-commander', replacementStatus: null, activeConsoleRoleId: null, seatId: null });

    for (const uid of ['ended-p1', 'ended-p2']) {
      await resumeSession.run(request({ sessionId }, uid));
      const projection = read(`${sessionPath}/playerDiscoveries/${uid}`) as StoredDocument;
      expect(projection.shipId).toBeUndefined();
      expect(projection).not.toHaveProperty('currentCoordinate');
      expect(projection.navigationLogs).toEqual([]);
    }
    expect((read(groupPath) as StoredDocument).memberShipIds).toEqual(startBerths);
  });
});

// #666 review S1: a review-added characterization through the production export (not test-first).
// A member's session view refreshes when its own record changes, so a clear marks every connected
// member's record in the clear's own commit; a disconnected record and an exact replay stay untouched.
describe('#666 cycle briefing clear marks connected members in its commit', () => {
  beforeEach(() => mock.reset());

  it('marks a connected member with the clear, never a disconnected one, and an exact replay writes nothing', async () => {
    const composition = await composeProductionSession(8);
    const sessionPath = `sessions/${composition.sessionId}`;
    const pausedAt = ((read(sessionPath)?.turnPhase as StoredDocument).timerPause as StoredDocument).pausedAt;
    const [clearer, absent, present] = composition.coreUids as [string, string, string];
    mock.documents.set(`${sessionPath}/players/${absent}`, { ...read(`${sessionPath}/players/${absent}`), connected: false });
    const clear = request({ sessionId: composition.sessionId, expectedCycle: 1, expectedPausedAt: pausedAt,
      requestId: 'review-666-s1-clear' }, clearer);

    // The state the clear's own transaction commits, before anything the call might do afterwards.
    const commitTransaction = mock.runTransaction.getMockImplementation()!;
    let atCommit: { hold: unknown; present: unknown; clearer: unknown; absent: unknown } | undefined;
    mock.runTransaction.mockImplementationOnce(async (callback) => {
      const result = await commitTransaction(callback);
      atCommit = {
        hold: read(`${sessionPath}/turnInterstitials/1`)?.status,
        present: read(`${sessionPath}/players/${present}`)?.cycleBriefingCleared,
        clearer: read(`${sessionPath}/players/${clearer}`)?.cycleBriefingCleared,
        absent: read(`${sessionPath}/players/${absent}`)?.cycleBriefingCleared,
      };
      return result;
    });
    await expect(clearTurnAdvanceInterstitial.run(clear)).resolves.toMatchObject({ status: 'cleared', cycle: 1 });
    expect(atCommit).toEqual({ hold: 'cleared', present: { cycle: 1, pausedAt }, clearer: { cycle: 1, pausedAt },
      absent: undefined });
    expect(read(`${sessionPath}/players/${absent}`)?.cycleBriefingCleared).toBeUndefined();

    // An exact replay, and a second member's clear of the same hold, answer with the first clear and write nothing.
    const stored = JSON.stringify([...mock.documents.entries()]);
    for (const again of [clear, request({ sessionId: composition.sessionId, expectedCycle: 1, expectedPausedAt: pausedAt,
      requestId: 'review-666-s1-second-member' }, present)]) {
      const written: string[] = [];
      mock.runTransaction.mockImplementationOnce(async (callback) => commitTransaction(async (tx) => {
        const inner = tx as Record<'get' | 'set' | 'create' | 'update' | 'delete', (target: { path: string }, ...rest: unknown[]) => unknown>;
        const recorded = (name: 'set' | 'create' | 'update' | 'delete') => (target: { path: string }, ...rest: unknown[]) => {
          written.push(`${name} ${target.path}`);
          return inner[name](target, ...rest);
        };
        return callback({ ...inner, set: recorded('set'), create: recorded('create'), update: recorded('update'),
          delete: recorded('delete') });
      }));
      await expect(clearTurnAdvanceInterstitial.run(again)).resolves.toMatchObject({ status: 'cleared', cycle: 1 });
      expect(written).toEqual([]);
    }
    expect(JSON.stringify([...mock.documents.entries()])).toBe(stored);
  });
});
