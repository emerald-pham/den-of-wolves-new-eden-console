import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callableRequest, scheduledEvent } from './testing/requests';
import {
  PRESENCE_LEASE_MS,
  PRESENCE_RECONCILIATION_INTERVAL_MS,
  SESSION_RETENTION_MS,
} from './sessionLifecycle';
import { ROLE_IDS, recommendedRoleIds } from './roleConfiguration';
import { REPLACEMENT_ROLE_CATALOG } from './replacementRoles';
import { COMMON_ROLE_RULES } from './roleBriefs';

type StoredDocument = Record<string, unknown>;

const mock = vi.hoisted(() => {
  class MockTimestamp {
    constructor(private readonly value: Date) {}

    static fromDate(value: Date) {
      return new MockTimestamp(value);
    }

    static fromMillis(value: number) {
      return new MockTimestamp(new Date(value));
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
    get: () => Promise<unknown>;
    collection: (name: string) => Collection;
    set: (fields: StoredDocument) => Promise<void>;
    delete: () => Promise<void>;
  };
  type Query = {
    query: true;
    path: string;
    group: boolean;
    filters: ReadonlyArray<readonly [string, string, unknown]>;
    where: (field: string, operator: string, value: unknown) => Query;
    orderBy: () => Query;
    get: () => Promise<unknown>;
  };
  type Collection = {
    path: string;
    doc: (id?: string) => Ref;
    where: (field: string, operator: string, value: unknown) => Query;
    orderBy: () => Query;
    get: () => Promise<unknown>;
  };

  const applyFields = (previous: StoredDocument, fields: StoredDocument, mergeMaps = false): StoredDocument => {
    const next = { ...previous };
    for (const [field, value] of Object.entries(fields)) {
      if (value === 'delete-field') delete next[field];
      else if (mergeMaps && value !== null && typeof value === 'object' &&
          Object.getPrototypeOf(value) === Object.prototype) {
        const existing = next[field];
        next[field] = applyFields(existing !== null && typeof existing === 'object' &&
          Object.getPrototypeOf(existing) === Object.prototype ? existing as StoredDocument : {}, value as StoredDocument, true);
      } else next[field] = value;
    }
    return next;
  };
  const documents = new Map<string, StoredDocument>();
  let beforeTransaction: (() => void) | undefined;
  let transactionDepth = 0;
  let transactionWrote = false;
  let rejectReadsAfterWrite = false;
  const recursiveDelete = vi.fn(async (ref: Ref) => {
    for (const path of [...documents.keys()]) {
      if (path === ref.path || path.startsWith(ref.path + '/')) documents.delete(path);
    }
  });

  const documentId = (path: string) => path.split('/').at(-1) ?? '';
  const valueForComparison = (value: unknown) =>
    typeof value === 'object' && value !== null && 'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
      ? (value as { toMillis: () => number }).toMillis()
      : value;

  const atOrBefore = (received: unknown, expected: unknown): boolean => {
    const left = valueForComparison(received);
    const right = valueForComparison(expected);
    if (typeof left === 'number' && typeof right === 'number') return left <= right;
    if (typeof left === 'string' && typeof right === 'string') return left <= right;
    return false;
  };

  const snapshot = (ref: Ref) => {
    const fields = documents.get(ref.path);
    return {
      exists: fields !== undefined,
      id: ref.id,
      ref,
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };

  const matches = (path: string, query: Query) => {
    const segments = path.split('/');
    const directChild = path.startsWith(query.path + '/') &&
      segments.length === query.path.split('/').length + 1;
    const groupChild = query.group && segments.at(-2) === query.path;
    return directChild || groupChild;
  };

  const querySnapshot = (query: Query) => {
    const docs = [...documents.keys()]
      .filter((path) => matches(path, query))
      .map((path) => ref(path))
      .filter((candidate) => query.filters.every(([field, operator, expected]) => {
        const received = snapshot(candidate).get(field);
        if (operator === '==') return received === expected;
        if (operator === '<=') return atOrBefore(received, expected);
        throw new Error('Unsupported query operator: ' + operator);
      }))
      .map(snapshot);
    return { docs, size: docs.length, empty: docs.length === 0 };
  };

  const query = (
    path: string,
    group = false,
    filters: ReadonlyArray<readonly [string, string, unknown]> = [],
  ): Query => ({
    query: true,
    path,
    group,
    filters,
    where: (field, operator, value) => query(path, group, [...filters, [field, operator, value]]),
    orderBy: () => query(path, group, filters),
    get: async () => querySnapshot(query(path, group, filters)),
  });

  const collection = (path: string): Collection => ({
    path,
    doc: (id?: string) => ref(path + '/' + (id ?? 'generated')),
    where: (field, operator, value) => query(path).where(field, operator, value),
    orderBy: () => query(path),
    get: async () => querySnapshot(query(path)),
  });

  const ref = (path: string): Ref => ({
    path,
    id: documentId(path),
    get: async () => snapshot(ref(path)),
    collection: (name) => collection(path + '/' + name),
    set: async (fields) => { documents.set(path, { ...fields }); },
    delete: async () => { documents.delete(path); },
  });

  const update = vi.fn((target: Ref, fields: StoredDocument) => {
    if (transactionDepth > 0) transactionWrote = true;
    documents.set(target.path, applyFields(documents.get(target.path) ?? {}, fields));
  });
  const set = vi.fn((target: Ref, fields: StoredDocument, options?: { merge?: boolean; mergeFields?: string[] }) => {
    if (transactionDepth > 0) transactionWrote = true;
    const selected = options?.mergeFields
      ? Object.fromEntries(options.mergeFields.map(field => [field, fields[field]])) : fields;
    documents.set(target.path, applyFields(options?.merge || options?.mergeFields
      ? documents.get(target.path) ?? {} : {}, selected, options?.merge === true));
  });
  const remove = vi.fn((target: Ref) => {
    if (transactionDepth > 0) transactionWrote = true;
    documents.delete(target.path);
  });
  const get = vi.fn(async (target: Ref | Query | Collection) => {
    if (transactionDepth > 0 && rejectReadsAfterWrite && transactionWrote) {
      throw new Error('Firestore transaction read after write');
    }
    return 'query' in target ? querySnapshot(target)
      : 'id' in target ? snapshot(target) : querySnapshot(query(target.path));
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => {
    const hook = beforeTransaction;
    beforeTransaction = undefined;
    hook?.();
    const previousDepth = transactionDepth;
    const previousWrote = transactionWrote;
    transactionDepth += 1;
    transactionWrote = false;
    try {
      return await callback({ get, update, set, delete: remove });
    } finally {
      transactionDepth = previousDepth;
      transactionWrote = previousWrote;
    }
  });

  return {
    Timestamp: MockTimestamp,
    documents,
    get,
    update,
    set,
    remove,
    runTransaction,
    recursiveDelete,
    setBeforeTransaction: (hook: (() => void) | undefined) => { beforeTransaction = hook; },
    setRejectReadsAfterWrite: (value: boolean) => { rejectReadsAfterWrite = value; },
    db: {
      doc: ref,
      collection,
      collectionGroup: (name: string) => query(name, true),
      runTransaction,
      recursiveDelete,
    },
  };
});

// The Functions logger is the private telemetry sink (Cloud Logging in production).
const telemetry = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('firebase-functions/logger', () => ({
  warn: telemetry.warn, info: vi.fn(), error: vi.fn(), debug: vi.fn(), log: vi.fn(), write: vi.fn(),
}));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { delete: () => 'delete-field', serverTimestamp: () => 'server-time' },
  Timestamp: mock.Timestamp,
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) {
      super(message);
    }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import {
  beginOpenAirspacePhase,
  claimSeat,
  deleteInactiveSessions,
  disconnectFromSession,
  expireStalePlayers,
  getSessionPresence,
  refreshPresence,
  refreshWolfAttackDecisionSummaryOnPlayerChange,
  rollDice,
  resumeSession,
} from './index';
import { callableRateLimitDocumentId } from './callableRateLimit';

const NOW = new Date('2026-09-06T20:00:00.000Z');
const NON_GM_CORE_ROLE_IDS = ROLE_IDS.filter((roleId) => roleId !== 'press-officer');

function rosterForRole(roleId: string): readonly string[] {
  for (let count = 8; count <= 20; count += 1) {
    const roster = recommendedRoleIds(count);
    if (roster.includes(roleId)) return roster;
  }
  throw new Error(`No recommended roster contains ${roleId}`);
}

function livePlayer(uid: string, fields: StoredDocument = {}) {
  put(`sessions/s1/players/${uid}`, {
    uid,
    sessionId: 's1',
    displayName: uid,
    role: 'player',
    seatId: null,
    assignedRoleId: null,
    activeConsoleRoleId: null,
    connected: true,
    connectionGeneration: 1,
    lastSeenAt: mock.Timestamp.fromDate(NOW),
    ...fields,
  });
}

const ACTIVE_TURN_PHASE = {
  turn: 2,
  teamPhaseEndsAt: '2026-09-06T19:59:00.000Z',
  openAirspaceEndsAt: '2026-09-06T20:14:00.000Z',
  airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
};

function put(path: string, fields: StoredDocument) {
  mock.documents.set(path, { ...fields });
}

function read(path: string) {
  return mock.documents.get(path);
}

function readPaths() {
  return mock.get.mock.calls.map(([target]) =>
    typeof target === 'object' && target !== null && 'path' in target
      ? (target as { path: string }).path
      : '');
}

function session(fields: StoredDocument = {}) {
  put('sessions/s1', {
    name: 'Table one',
    joinCode: '482109',
    phase: 'lobby',
    ownerUid: 'u1',
    setupRevision: 0,
    deleteAfter: null,
    ...fields,
  });
}

function player(fields: StoredDocument = {}) {
  put('sessions/s1/players/u1', {
    uid: 'u1',
    sessionId: 's1',
    displayName: 'Player',
    role: 'player',
    seatId: null,
    activeConsoleRoleId: null,
    connected: true,
    connectionGeneration: 1,
    lastSeenAt: mock.Timestamp.fromDate(NOW),
    ...fields,
  });
}

function request<T extends Record<string, unknown>>(data: T, uid = 'u1') {
  // Existing lifecycle cases predate the generation field. Keep those normal
  // requests representative of a current client while allowing the dedicated
  // legacy-safety regression below to omit it explicitly.
  const enriched = data.sessionId !== undefined && data.connectionGeneration === undefined
    ? { ...data, connectionGeneration: 1 }
    : data;
  return callableRequest(enriched, uid);
}

function legacyRequest(data: Record<string, unknown>, uid = 'u1') {
  return callableRequest(data, uid);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mock.documents.clear();
  mock.get.mockClear();
  mock.update.mockClear();
  mock.set.mockClear();
  mock.remove.mockClear();
  mock.runTransaction.mockClear();
  mock.recursiveDelete.mockClear();
  mock.setBeforeTransaction(undefined);
  mock.setRejectReadsAfterWrite(false);
});

afterEach(() => vi.useRealTimers());

const HASH = /^[a-f0-9]{64}$/;
// Credentials, hands, loyalties and note bodies a client might send or hold.
const PRIVATE_CANARIES = ['TOKEN_CANARY', 'NOTE_BODY_CANARY', 'HAND_CANARY', 'LOYALTY_CANARY'];
const PRIVATE_PAYLOAD = { notes: 'NOTE_BODY_CANARY', hand: ['HAND_CANARY'], loyalty: 'LOYALTY_CANARY' };

function securityDenials(): Record<string, unknown>[] {
  return telemetry.warn.mock.calls
    .map(([, record]) => record as Record<string, unknown> | undefined)
    .filter((record): record is Record<string, unknown> => record?.type === 'security-denial');
}

function expectNoPrivateValues(records: readonly unknown[], extra: readonly string[] = []) {
  const serialized = JSON.stringify(records);
  for (const canary of [...PRIVATE_CANARIES, ...extra]) expect(serialized).not.toContain(canary);
}

describe('private security-denial telemetry', () => {
  beforeEach(() => {
    telemetry.warn.mockClear();
    vi.stubEnv('FUNCTION_TARGET', 'rollDice');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('records an unauthenticated dice request as a private auth denial without credentials or payload', async () => {
    session({ phase: 'active' });
    player();
    const unauthenticated = callableRequest(
      { sessionId: 's1', requestId: 'dice-auth', sides: 6, count: 1, ...PRIVATE_PAYLOAD },
      null,
      { headers: { authorization: 'Bearer TOKEN_CANARY' } },
    );

    await expect(rollDice.run(unauthenticated)).rejects.toMatchObject({ code: 'unauthenticated' });

    expect(securityDenials()).toEqual([{
      type: 'security-denial', schemaVersion: 1, callableName: 'rollDice',
      code: 'unauthenticated', category: 'auth', commandError: 'unauthenticated',
      authState: 'absent', appCheck: 'absent',
      sessionHash: expect.stringMatching(HASH), requestHash: expect.stringMatching(HASH),
    }]);
    expectNoPrivateValues(securityDenials(), ['dice-auth']);
    // The denial happens before any session read, roll or receipt.
    expect(mock.get).not.toHaveBeenCalled();
    expect([...mock.documents.keys()].filter(path => !['sessions/s1', 'sessions/s1/players/u1'].includes(path)))
      .toEqual([]);
  });

  it('records a non-member dice request as a private authorization denial with a hashed actor', async () => {
    session({ phase: 'active' });
    player();
    const outsider = legacyRequest({ sessionId: 's1', requestId: 'dice-outsider', sides: 6, count: 1, ...PRIVATE_PAYLOAD },
      'outsider-uid');

    await expect(rollDice.run(outsider)).rejects.toMatchObject({ code: 'permission-denied' });

    expect(securityDenials()).toEqual([{
      type: 'security-denial', schemaVersion: 1, callableName: 'rollDice',
      code: 'permission-denied', category: 'authorization', commandError: 'unauthorized',
      authState: 'present', appCheck: 'absent',
      actorHash: expect.stringMatching(HASH), sessionHash: expect.stringMatching(HASH),
      requestHash: expect.stringMatching(HASH),
    }]);
    expectNoPrivateValues(securityDenials(), ['outsider-uid', 'dice-outsider']);
    expect([...mock.documents.keys()].some(path => path.includes('callableRateLimit-') || path.includes('/events/')))
      .toBe(false);
  });

  it('records a malformed dice request as a private schema denial naming fields but not their values', async () => {
    session({ phase: 'active' });
    player();
    const malformed = legacyRequest({
      sessionId: 's1', requestId: 'dice-schema', sides: 'NOTE_BODY_CANARY', count: 1, ...PRIVATE_PAYLOAD,
    });

    await expect(rollDice.run(malformed)).rejects.toMatchObject({ code: 'invalid-argument' });

    expect(securityDenials()).toEqual([{
      type: 'security-denial', schemaVersion: 1, callableName: 'rollDice',
      code: 'invalid-argument', category: 'schema', authState: 'present', appCheck: 'absent',
      actorHash: expect.stringMatching(HASH), sessionHash: expect.stringMatching(HASH),
      requestHash: expect.stringMatching(HASH),
      requestFields: ['count', 'hand', 'loyalty', 'notes', 'requestId', 'sessionId', 'sides'],
    }]);
    expectNoPrivateValues(securityDenials(), ['dice-schema']);
    // Input is refused before any Firestore read or roll.
    expect(mock.get).not.toHaveBeenCalled();
  });

  it('records an over-budget dice request as a private rate-limit denial with its retry window', async () => {
    session({ phase: 'active' });
    player();
    const roll = (index: number) => legacyRequest({
      sessionId: 's1', requestId: `dice-limit-${index}`, sides: 6, count: 1, ...PRIVATE_PAYLOAD,
    });
    for (let index = 0; index < 30; index += 1) await rollDice.run(roll(index));
    expect(securityDenials()).toEqual([]);

    await expect(rollDice.run(roll(30))).rejects.toMatchObject({ code: 'resource-exhausted' });

    expect(securityDenials()).toEqual([{
      type: 'security-denial', schemaVersion: 1, callableName: 'rollDice',
      code: 'resource-exhausted', category: 'rate-limit', commandError: 'rate-limited', retryAfterSeconds: 60,
      authState: 'present', appCheck: 'absent',
      actorHash: expect.stringMatching(HASH), sessionHash: expect.stringMatching(HASH),
      requestHash: expect.stringMatching(HASH),
    }]);
    const rolls = [...mock.documents.values()].flatMap(fields => Array.isArray(fields.rolls) ? [fields.rolls] : []);
    expect(rolls).toHaveLength(30);
    expectNoPrivateValues(securityDenials(), ['dice-limit-30', 'rolls', 'u1']);
  });
});

describe('expensive session callable rate limits', () => {
  it('limits roster reads per authenticated player and ignores client-supplied identity or bypass markers', async () => {
    session();
    player();
    put('sessions/s1/players/u2', {
      uid: 'u2', sessionId: 's1', role: 'player', connected: true,
    });
    const identity = { callableName: 'getSessionPresence', sessionId: 's1', uid: 'u1' } as const;
    const markerPath = `sessions/s1/serverState/callableRateLimit-${callableRateLimitDocumentId(identity)}`;
    const forgedRequest = () => legacyRequest({
      sessionId: 's1', uid: 'u2', skipRateLimit: true, rateLimitIdentity: 'u2',
    }, 'u1');

    for (let index = 0; index < 12; index += 1) {
      await expect(getSessionPresence.run(forgedRequest())).resolves.toEqual({ connectedPlayers: 2 });
    }
    await expect(getSessionPresence.run(forgedRequest())).rejects.toMatchObject({
      code: 'resource-exhausted',
    });

    expect(read(markerPath)).toMatchObject({
      type: 'callable-rate-limit', callableName: 'getSessionPresence', requestCount: 12,
    });
    expect(read(`sessions/s1/serverState/callableRateLimit-${callableRateLimitDocumentId({
      ...identity, uid: 'u2',
    })}`)).toBeUndefined();
  });

  it('does not create a rate-limit bucket before session membership is established', async () => {
    session();
    await expect(getSessionPresence.run(legacyRequest({ sessionId: 's1' }, 'outsider')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect([...mock.documents.keys()].some((path) => path.includes('callableRateLimit-'))).toBe(false);
  });

  it('bounds repeated dice event writes while allowing the same player a normal retry burst', async () => {
    session({ phase: 'active' });
    player();
    const identity = { callableName: 'rollDice', sessionId: 's1', uid: 'u1' } as const;
    const markerPath = `sessions/s1/serverState/callableRateLimit-${callableRateLimitDocumentId(identity)}`;
    // Each roll is a distinct command; an exact retry of one is a replay instead.
    const forgedRequest = (index: number) => legacyRequest({
      sessionId: 's1', requestId: `dice-${index}`, sides: 6, count: 1, uid: 'u2', bypassRateLimit: true,
    }, 'u1');

    for (let index = 0; index < 30; index += 1) {
      await expect(rollDice.run(forgedRequest(index))).resolves.toMatchObject({ rolls: [expect.any(Number)] });
    }
    await expect(rollDice.run(forgedRequest(30))).rejects.toMatchObject({ code: 'resource-exhausted' });

    expect(read(markerPath)).toMatchObject({
      type: 'callable-rate-limit', callableName: 'rollDice', requestCount: 30,
    });
    expect([...mock.documents.keys()].filter(path => path.startsWith('sessions/s1/events/'))).toHaveLength(30);
    expect(read(`sessions/s1/serverState/callableRateLimit-${callableRateLimitDocumentId({
      ...identity, uid: 'u2',
    })}`)).toBeUndefined();
  });

  it('commits one server-selected dice result, ignores forged results and replays it exactly', async () => {
    session({ phase: 'active' });
    player();
    put('sessions/s1/players/u2', { ...read('sessions/s1/players/u1'), uid: 'u2' });
    const forgedRolls = Array.from({ length: 50 }, () => 1000);
    const forged = {
      sessionId: 's1', requestId: 'dice-1', sides: 1000, count: 50,
      rolls: forgedRolls, total: 50_000, id: 'forged-event',
    };
    const rollEvents = () => [...mock.documents.entries()]
      .filter(([path, fields]) => path.startsWith('sessions/s1/events/') && fields.type === 'roll');

    const first = await rollDice.run(legacyRequest(forged)) as { id: string; rolls: number[] };
    expect(first.id).not.toBe('forged-event');
    expect(first.rolls).toHaveLength(50);
    expect(first.rolls.every((roll) => Number.isInteger(roll) && roll >= 1 && roll <= 1000)).toBe(true);
    expect(first.rolls).not.toEqual(forgedRolls);

    // An exact retry, even one carrying a different forged result, returns
    // the committed roll instead of sampling again.
    await expect(rollDice.run(legacyRequest({ ...forged, rolls: [1], total: 1 })))
      .resolves.toEqual(first);
    // The request id cannot be reused for a different roll or by another actor.
    await expect(rollDice.run(legacyRequest({ ...forged, sides: 6 })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(rollDice.run(legacyRequest(forged, 'u2')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    // Without a request id there is no exact retry to bind, so no roll is drawn.
    await expect(rollDice.run(legacyRequest({ sessionId: 's1', sides: 6, count: 1 })))
      .rejects.toMatchObject({ code: 'invalid-argument' });

    expect(rollEvents()).toHaveLength(1);
    expect(rollEvents()[0]).toEqual([`sessions/s1/events/${first.id}`, expect.objectContaining({
      type: 'roll', byUid: 'u1', sides: 1000, count: 50, rolls: first.rolls,
      total: first.rolls.reduce((sum, roll) => sum + roll, 0),
    })]);
  });
});

describe('presence lease', () => {
  it('denies a player exactly at lease expiry instead of letting a heartbeat revive authority', async () => {
    session();
    player({
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    put('sessions/s1/presenceReconciliations/u1', {
      lastFullReconciliationAt: mock.Timestamp.fromDate(NOW),
    });
    put('sessions/s1/seats/seat-1', { status: 'open', holderUid: null });

    await expect(claimSeat.run(request({
      sessionId: 's1', seatId: 'seat-1', requestId: 'claim-expired-player', expectedSetupRevision: 0,
    })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(refreshPresence.run(request({ sessionId: 's1' })))
      .rejects.toMatchObject({ code: 'permission-denied', details: undefined });

    expect(read('sessions/s1/seats/seat-1')).toEqual({ status: 'open', holderUid: null });
    expect(read('sessions/s1/players/u1')?.lastSeenAt)
      .toEqual(mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS));
  });

  it('allows a fresh player to renew only their live presence', async () => {
    session();
    player();

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({
      sessionId: 's1',
    });

    expect(read('sessions/s1/players/u1')).toMatchObject({ lastSeenAt: 'server-time' });
    expect(read('activeMemberships/u1')).toMatchObject({ sessionId: 's1' });
    expect(readPaths()).toContain('sessions/s1/players');
    expect(read('sessions/s1/presenceReconciliations/u1')?.lastFullReconciliationAt)
      .toEqual(expect.any(mock.Timestamp));
  });

  it('renews rapid heartbeat retries cheaply without moving the full-reconciliation marker', async () => {
    session();
    player({ role: 'gm' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW),
    });
    const marker = mock.Timestamp.fromMillis(NOW.getTime() - 1_000);
    put('sessions/s1/presenceReconciliations/u1', { lastFullReconciliationAt: marker });

    await expect(refreshPresence.run(request({ sessionId: 's1', instanceId: 'bridge' })))
      .resolves.toEqual({ sessionId: 's1' });

    expect(readPaths()).not.toContain('sessions/s1/players');
    expect(readPaths()).not.toContain('sessions/s1/secrets');
    expect(read('sessions/s1/presenceReconciliations/u1')?.lastFullReconciliationAt)
      .toBe(marker);
    expect(read('sessions/s1/gmInstances/bridge')).toMatchObject({
      connected: true, lastSeenAt: 'server-time',
    });
  });

  it('performs full reconciliation once the marker interval elapses', async () => {
    session();
    player();
    put('sessions/s1/presenceReconciliations/u1', {
      lastFullReconciliationAt: mock.Timestamp.fromMillis(
        NOW.getTime() - PRESENCE_RECONCILIATION_INTERVAL_MS - 1,
      ),
    });

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({
      sessionId: 's1',
    });

    expect(readPaths()).toContain('sessions/s1/players');
    expect(read('sessions/s1/presenceReconciliations/u1')?.lastFullReconciliationAt)
      .toEqual(expect.any(mock.Timestamp));
  });

  it('keeps the full marker isolated by session and player identity', async () => {
    session();
    player();
    put('sessions/s1/presenceReconciliations/u1', {
      lastFullReconciliationAt: mock.Timestamp.fromDate(NOW),
    });
    put('sessions/s1/players/u2', {
      uid: 'u2', sessionId: 's1', role: 'player', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    });

    await expect(refreshPresence.run(request({ sessionId: 's1' }, 'u2')))
      .resolves.toEqual({ sessionId: 's1' });
    expect(read('sessions/s1/presenceReconciliations/u2')?.lastFullReconciliationAt)
      .toEqual(expect.any(mock.Timestamp));

    put('sessions/s2', { name: 'Table two', phase: 'lobby', ownerUid: 'u1' });
    put('sessions/s2/players/u1', {
      uid: 'u1', sessionId: 's2', role: 'player', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    });
    mock.get.mockClear();
    await expect(refreshPresence.run(request({ sessionId: 's2' })))
      .resolves.toEqual({ sessionId: 's2' });
    expect(readPaths()).toContain('sessions/s2/players');
    expect(read('sessions/s2/presenceReconciliations/u1')?.lastFullReconciliationAt)
      .toEqual(expect.any(mock.Timestamp));
  });

  it('never takes the cheap path for an explicit role claim or release', async () => {
    session({ pressEnabled: true, activeRoleIds: ['admiral'] });
    player();
    put('sessions/s1/presenceReconciliations/u1', {
      lastFullReconciliationAt: mock.Timestamp.fromDate(NOW),
    });

    await expect(refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: null })))
      .resolves.toEqual({ sessionId: 's1' });

    expect(readPaths()).toContain('sessions/s1/players');
    expect(read('sessions/s1/presenceReconciliations/u1')?.lastFullReconciliationAt)
      .toEqual(expect.any(mock.Timestamp));
  });

  it('clears a seated Admiral\'s core console on an explicit release and keeps the seat (#596)', async () => {
    // #596 (596-A1): Release role is how the Battle Sheet operator leaves the sheet, so a waiting range goes on.
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral' });
    put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'claimed', holderUid: 'u1' });

    await expect(refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: null })))
      .resolves.toEqual({ sessionId: 's1' });

    expect(read('sessions/s1/players/u1')).toMatchObject({
      assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: null, connected: true,
    });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'claimed', holderUid: 'u1' });
  });

  // #681: a player reads this refusal, so it names the facilitator, not the GM.
  it('tells a player awaiting a re-role that the facilitator assigns the new role before a station', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null });

    await expect(refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'admiral' }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'A facilitator must assign your new role before you can select another station.',
    });
  });

  it('does not let a replaced player reclaim the historical console role', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({
      assignedRoleId: 'admiral',
      replacementRoleId: 'wolf-commander',
      activeConsoleRoleId: null,
    });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'admiral',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/historical.*role|replacement/i),
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({
      assignedRoleId: 'admiral',
      replacementRoleId: 'wolf-commander',
      activeConsoleRoleId: null,
    });
  });

  it('binds a core console claim to the player assignment or claimed seat', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral', 'dione-captain'] });
    player({ assignedRoleId: 'dione-captain', seatId: 'dione-captain' });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'admiral',
    }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { commandError: 'station-selection-required' },
      message: expect.stringMatching(/assigned role|claimed seat/i),
    });
    expect(read('sessions/s1/players/u1')?.activeConsoleRoleId).toBeNull();

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'dione-captain',
    }))).resolves.toEqual({ sessionId: 's1' });
    expect(read('sessions/s1/players/u1')?.activeConsoleRoleId).toBe('dione-captain');
  });

  it('does not grant console presence when another UID holds the canonical seat', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: null });
    livePlayer('u2');
    put('sessions/s1/seats/admiral', {
      roleId: 'admiral', status: 'claimed', holderUid: 'u2',
    });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'admiral',
    }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { commandError: 'station-selection-required' },
    });

    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: null });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({
      status: 'claimed', holderUid: 'u2',
    });
  });

  it('returns an occupied current station to selection during a passive heartbeat', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral' });
    livePlayer('u2');
    put('sessions/s1/seats/admiral', {
      roleId: 'admiral', status: 'claimed', holderUid: 'u2',
    });

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({
      sessionId: 's1', stationSelectionRequired: true,
    });

    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: null });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({
      status: 'claimed', holderUid: 'u2',
    });
  });

  it('fails closed when assignment and seat pointers disagree', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral', 'dione-captain'] });
    player({ assignedRoleId: 'dione-captain', seatId: 'admiral' });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'dione-captain',
    }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { commandError: 'station-selection-required' },
    });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'admiral',
    }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { commandError: 'station-selection-required' },
    });
    expect(read('sessions/s1/players/u1')?.activeConsoleRoleId).toBeNull();
  });

  it('keeps a GM out of player console presence', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ role: 'gm', assignedRoleId: null, seatId: null });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'admiral',
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/players/u1')?.activeConsoleRoleId).toBeNull();
  });

  it('reconciles a stale impersonated core role during a passive heartbeat', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral', 'dione-captain'] });
    player({
      assignedRoleId: 'dione-captain',
      seatId: 'dione-captain',
      activeConsoleRoleId: 'admiral',
    });
    put('sessions/s1/presenceReconciliations/u1', {
      lastFullReconciliationAt: mock.Timestamp.fromDate(NOW),
    });

    await expect(refreshPresence.run(request({ sessionId: 's1' })))
      .resolves.toEqual({ sessionId: 's1', stationSelectionRequired: true });

    expect(readPaths()).toContain('sessions/s1/players');
    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: null });
  });

  it('keeps Press exclusive to an unassigned player instead of letting a core role holder or GM bypass P061', async () => {
    session({ pressEnabled: true, activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral' });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/core role|assigned|Press/i),
    });

    player({ assignedRoleId: null, seatId: 'admiral' });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/core role|Press/i),
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({
      seatId: 'admiral', activeConsoleRoleId: null,
    });

    player({ role: 'gm', assignedRoleId: 'admiral' });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({
      code: 'permission-denied',
      message: expect.stringMatching(/Press|player station/i),
    });

    put('sessions/s1/players/u2', {
      uid: 'u2',
      sessionId: 's1',
      displayName: 'Press player',
      role: 'player',
      assignedRoleId: null,
      activeConsoleRoleId: null,
      connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }, 'u2'))).resolves.toEqual({ sessionId: 's1' });
    expect(read('sessions/s1/players/u2')).toMatchObject({ activeConsoleRoleId: 'press-officer' });
  });

  // Risk review 2 SF2: a member who joined mid-split with no role waits for the
  // facilitator to place them (#654). Taking the free Press station would end
  // that hold by itself and scope them into fleet-1 without the facilitator.
  it('refuses Press to a newcomer held for placement while the fleet is split, and allows it once the parts rejoin', async () => {
    mock.setRejectReadsAfterWrite(true);
    session({ phase: 'active', pressEnabled: true, activeRoleIds: ['admiral', 'shepherd-captain'],
      activeVesselIds: ['aegis', 'shepherd'], fleetPartitionRevision: 1 });
    player({ assignedRoleId: null, replacementRoleId: null, fleetGroupId: 'fleet-1' });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u1'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: [] });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'Press opens once the facilitator places you in your part of the fleet.',
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: null });
    expect(read('sessions/s1')?.pressHolderUid).toBeUndefined();

    mock.documents.delete('sessions/s1/fleetGroups/fleet-2');
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: ['u1'] });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).resolves.toEqual({ sessionId: 's1' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: 'press-officer' });
  });

  it('revokes stale Press authority while preserving a claimed core seat', async () => {
    session({ pressEnabled: true, activeRoleIds: ['admiral'] });
    player({ assignedRoleId: null, seatId: 'admiral', activeConsoleRoleId: 'press-officer' });

    await expect(refreshPresence.run(request({ sessionId: 's1' })))
      .resolves.toEqual({ sessionId: 's1', stationSelectionRequired: true });

    expect(read('sessions/s1/players/u1')).toMatchObject({
      seatId: 'admiral', activeConsoleRoleId: null,
    });
    expect(read('sessions/s1')?.pressHolderUid).toBeNull();
  });

  it('keeps an unassigned GM as a Press observer instead of granting station authority', async () => {
    session({ pressEnabled: true, activeRoleIds: ['admiral'] });
    player({ role: 'gm', assignedRoleId: null });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: null });
  });

  it('allows an enabled Press claim outside active core roles, but reclaims a stale holder', async () => {
    session({ pressEnabled: true, activeRoleIds: ['admiral'] });
    player();
    put('sessions/s1/players/u2', {
      uid: 'u2', sessionId: 's1', role: 'player', connected: true,
      activeConsoleRoleId: 'press-officer',
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({ code: 'already-exists' });

    put('sessions/s1/players/u2', {
      ...read('sessions/s1/players/u2'),
      connected: false,
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).resolves.toEqual({ sessionId: 's1' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: 'press-officer' });
  });

  it('seeds Turn 0 ATC on the first heartbeat and does not publish it again on cheap renewal', async () => {
    session({ currentTurn: 0 });
    player();
    mock.setRejectReadsAfterWrite(true);

    await refreshPresence.run(request({ sessionId: 's1' }));
    const firstTicker = read('sessions/s1')?.fleetTicker as Record<string, unknown>;
    expect(firstTicker).toMatchObject({
      revision: 1,
      current: expect.objectContaining({
        sourceId: 'turn-zero-atc',
        text: 'AIRSPACE CONTROL // AIRSPACE CLOSED',
      }),
    });

    const tickerWrites = () => mock.update.mock.calls.filter(([ref, fields]) =>
      (ref as { path: string }).path === 'sessions/s1' &&
      typeof fields === 'object' && fields !== null && 'fleetTicker' in fields);
    expect(tickerWrites()).toHaveLength(1);

    // The mock transaction stores serverTimestamp as a sentinel string. The
    // next real Firestore read resolves it to a Timestamp before liveness is
    // checked, so model that commit boundary for the repeated heartbeat.
    put('sessions/s1/players/u1', {
      ...read('sessions/s1/players/u1'),
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    });
    await refreshPresence.run(request({ sessionId: 's1' }));

    expect(tickerWrites()).toHaveLength(1);
    expect((read('sessions/s1')?.fleetTicker as Record<string, unknown>).revision).toBe(1);
  });

  it('seeds the current-turn ATC baseline when reconnecting to an empty stream', async () => {
    session({
      phase: 'active',
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-09-06T20:03:00.000Z',
        openAirspaceEndsAt: '2026-09-06T20:18:00.000Z',
        airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
      },
    });
    player();
    mock.setRejectReadsAfterWrite(true);

    await refreshPresence.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1')?.fleetTicker).toMatchObject({
      current: {
        source: 'automatic',
        sourceId: 'airspace:2:restricted',
        text: 'AIRSPACE CONTROL // AIRSPACE CLOSED',
      },
    });
  });

  it('migrates an old queued open bulletin to the actual closed cycle after stand-down', async () => {
    const atc = (sequence: number, sourceId: string, text: string) => ({
      id: `s1:fleet-ticker:${sequence}`, sequence, source: 'automatic', priority: 40,
      text, tone: 'normal', gap: 'long', sourceId, createdAt: '2026-09-06T19:58:00.000Z',
    });
    session({
      phase: 'active', currentTurn: 2,
      turnPhase: {
        turn: 2, teamPhaseEndsAt: '2026-09-06T20:03:00.000Z',
        openAirspaceEndsAt: '2026-09-06T20:18:00.000Z',
        airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
      },
      fleetTicker: {
        revision: 3, nextSequence: 3, replayCursor: 3,
        current: { ...atc(3, 'red-alert:2', 'AEGIS // STAND DOWN'), priority: 80,
          expiresAt: '2026-09-06T19:59:00.000Z' },
        queued: [atc(1, 'airspace:1:lifted', 'AIRSPACE CONTROL // AIRSPACE OPEN'),
          atc(2, 'airspace:2:restricted', 'AIRSPACE CONTROL // AIRSPACE CLOSED // OLD LOCKDOWN COPY')],
        draining: [], dismissed: [],
      },
    });
    player();
    mock.setRejectReadsAfterWrite(true);
    await refreshPresence.run(request({ sessionId: 's1' }));
    const ticker = read('sessions/s1')?.fleetTicker as { current: { sourceId: string; text: string }; queued: unknown[] };
    expect(ticker.current).toMatchObject({ sourceId: 'airspace:2:restricted', text: 'AIRSPACE CONTROL // AIRSPACE CLOSED' });
    expect(ticker.queued).toEqual([]);
    const firstRevision = (read('sessions/s1')?.fleetTicker as { revision: number }).revision;
    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), lastSeenAt: mock.Timestamp.fromDate(NOW) });
    await refreshPresence.run(request({ sessionId: 's1' }));
    expect((read('sessions/s1')?.fleetTicker as { revision: number }).revision).toBe(firstRevision);
  });

  it('restores the current-turn ATC baseline after an expired stand-down on heartbeat', async () => {
    session({
      phase: 'active',
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-09-06T20:03:00.000Z',
        openAirspaceEndsAt: '2026-09-06T20:18:00.000Z',
        airspace: { state: 'lifted', tickerActive: false, pressAccess: false },
      },
      fleetTicker: {
        revision: 1, nextSequence: 1, replayCursor: 1,
        current: {
          id: 's1:fleet-ticker:1', sequence: 1, source: 'automatic', priority: 80,
          text: 'AEGIS // STAND DOWN', tone: 'normal', gap: 'long', sourceId: 'red-alert:2',
          expiresAt: '2026-09-06T19:59:00.000Z', createdAt: '2026-09-06T19:58:00.000Z',
        },
        queued: [], draining: [], dismissed: [],
      },
    });
    player();

    await refreshPresence.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1')?.fleetTicker).toMatchObject({
      current: { sourceId: 'airspace:2:lifted', text: 'AIRSPACE CONTROL // AIRSPACE OPEN' },
    });
  });

  describe('after a lifted window has passed its deadline', () => {
    // NOW is 20:00. The stored airspace is still lifted, but its open window
    // closed at 19:50, so the authoritative airspace is closed.
    const lapsedTurnPhase = (fields: Record<string, unknown> = {}) => ({
      turn: 2,
      teamPhaseEndsAt: '2026-09-06T19:35:00.000Z',
      openAirspaceEndsAt: '2026-09-06T19:50:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      ...fields,
    });
    const atc = (sequence: number, sourceId: string, text: string) => ({
      id: `s1:fleet-ticker:${sequence}`, sequence, source: 'automatic', priority: 40, passCount: 1,
      text, tone: 'normal', gap: 'long', sourceId, createdAt: '2026-09-06T19:20:00.000Z',
    });
    const announcedTexts = () => {
      const ticker = read('sessions/s1')?.fleetTicker as {
        current: { text: string } | null; queued: { text: string }[];
      };
      return [ticker.current, ...ticker.queued].map((entry) => entry?.text);
    };

    it('seeds AIRSPACE CLOSED, not AIRSPACE OPEN, on an empty stream', async () => {
      session({ phase: 'active', currentTurn: 2, turnPhase: lapsedTurnPhase() });
      player();

      await refreshPresence.run(request({ sessionId: 's1' }));

      expect(read('sessions/s1')?.fleetTicker).toMatchObject({
        current: { sourceId: 'airspace:2:restricted', text: 'AIRSPACE CONTROL // AIRSPACE CLOSED' },
        queued: [],
      });
    });

    it('keeps the stored AIRSPACE CLOSED bulletin instead of replacing it with AIRSPACE OPEN', async () => {
      session({
        phase: 'active', currentTurn: 2, turnPhase: lapsedTurnPhase(),
        fleetTicker: {
          revision: 1, nextSequence: 1, replayCursor: 1,
          current: atc(1, 'airspace:2:restricted', 'AIRSPACE CONTROL // AIRSPACE CLOSED'),
          queued: [], draining: [], dismissed: [],
        },
      });
      player();

      await refreshPresence.run(request({ sessionId: 's1' }));

      expect(read('sessions/s1')?.fleetTicker).toMatchObject({
        revision: 1,
        current: { id: 's1:fleet-ticker:1', sourceId: 'airspace:2:restricted' },
      });
      expect(announcedTexts()).not.toContain('AIRSPACE CONTROL // AIRSPACE OPEN');
    });

    it('stops announcing the outdated AIRSPACE OPEN bulletin and announces AIRSPACE CLOSED', async () => {
      session({
        phase: 'active', currentTurn: 2, turnPhase: lapsedTurnPhase(),
        fleetTicker: {
          revision: 1, nextSequence: 1, replayCursor: 1,
          current: atc(1, 'airspace:2:lifted', 'AIRSPACE CONTROL // AIRSPACE OPEN'),
          queued: [], draining: [], dismissed: [],
        },
      });
      player();

      await refreshPresence.run(request({ sessionId: 's1' }));

      expect(announcedTexts()).toEqual(['AIRSPACE CONTROL // AIRSPACE CLOSED']);
    });

    it('stops announcing a Wolf attack\'s reopened AIRSPACE OPEN and announces AIRSPACE CLOSED', async () => {
      session({
        phase: 'active', currentTurn: 2, turnPhase: lapsedTurnPhase(),
        fleetTicker: {
          revision: 1, nextSequence: 1, replayCursor: 1,
          current: atc(1, 'wolf-attack-airspace-reopened:2', 'AIRSPACE CONTROL // AIRSPACE OPEN'),
          queued: [], draining: [], dismissed: [],
        },
      });
      player();

      await refreshPresence.run(request({ sessionId: 's1' }));

      expect(announcedTexts()).toEqual(['AIRSPACE CONTROL // AIRSPACE CLOSED']);
    });

    it('keeps a Wolf attack\'s reopened AIRSPACE OPEN while the open window is live', async () => {
      session({
        phase: 'active', currentTurn: 2,
        turnPhase: lapsedTurnPhase({ openAirspaceEndsAt: '2026-09-06T20:10:00.000Z' }),
        fleetTicker: {
          revision: 1, nextSequence: 1, replayCursor: 1,
          current: atc(1, 'wolf-attack-airspace-reopened:2', 'AIRSPACE CONTROL // AIRSPACE OPEN'),
          queued: [], draining: [], dismissed: [],
        },
      });
      player();

      await refreshPresence.run(request({ sessionId: 's1' }));

      expect(read('sessions/s1')?.fleetTicker).toMatchObject({
        revision: 1,
        current: { id: 's1:fleet-ticker:1', sourceId: 'wolf-attack-airspace-reopened:2' },
      });
    });

    it('keeps AIRSPACE OPEN while the open window is paused', async () => {
      session({
        phase: 'active', currentTurn: 2,
        turnPhase: lapsedTurnPhase({
          timerPause: { window: 'open', remainingMs: 300_000, pausedAt: '2026-09-06T19:45:00.000Z' },
        }),
        fleetTicker: {
          revision: 1, nextSequence: 1, replayCursor: 1,
          current: atc(1, 'airspace:2:lifted', 'AIRSPACE CONTROL // AIRSPACE OPEN'),
          queued: [], draining: [], dismissed: [],
        },
      });
      player();

      await refreshPresence.run(request({ sessionId: 's1' }));

      expect(read('sessions/s1')?.fleetTicker).toMatchObject({
        revision: 1,
        current: { id: 's1:fleet-ticker:1', sourceId: 'airspace:2:lifted' },
      });
    });
  });

  it.each([
    ['a later turn', { currentTurn: 1 }],
    ['a closed Turn 0 session', { phase: 'closed', currentTurn: 0 }],
  ])('does not seed Turn 0 ATC for %s', async (_label, fields) => {
    session(fields);
    player();

    await refreshPresence.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1')?.fleetTicker).toBeUndefined();
    expect(mock.update.mock.calls.filter(([ref, updates]) =>
      (ref as { path: string }).path === 'sessions/s1' &&
      typeof updates === 'object' && updates !== null && 'fleetTicker' in updates,
    )).toHaveLength(0);
  });

  it('does not let a stale Press holder reclaim authority after a replacement claims it', async () => {
    session({
      pressEnabled: true,
      activeRoleIds: ['admiral'],
      createdAt: mock.Timestamp.fromDate(NOW),
      updatedAt: mock.Timestamp.fromDate(NOW),
    });
    player({
      activeConsoleRoleId: 'press-officer',
      joinedAt: mock.Timestamp.fromDate(NOW),
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    put('sessions/s1/players/u2', {
      uid: 'u2', sessionId: 's1', displayName: 'Replacement', role: 'player',
      seatId: null, assignedRoleId: null, activeConsoleRoleId: null, connected: true,
      joinedAt: mock.Timestamp.fromDate(NOW),
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }, 'u2'))).resolves.toEqual({ sessionId: 's1' });
    await expect(resumeSession.run(request({ sessionId: 's1' }))).resolves.toBeDefined();

    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: null });
    expect(read('sessions/s1/players/u2')).toMatchObject({ activeConsoleRoleId: 'press-officer' });
  });

  it('denies Press presence when the authoritative toggle is disabled', async () => {
    session({ pressEnabled: false, activeRoleIds: ['admiral', 'press-officer'] });
    player();

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/press.*disabled/i),
    });
    expect(read('sessions/s1/players/u1')?.activeConsoleRoleId).toBeNull();
  });

  it('clears stale Press authority during a passive disabled heartbeat without changing dispatch history', async () => {
    session({
      pressEnabled: false,
      pressDispatch: {
        dispatches: [{ id: 'dispatch-1', text: 'SNN // Earlier copy' }],
        revision: 3,
      },
    });
    player({ activeConsoleRoleId: 'press-officer' });

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({
      sessionId: 's1', stationSelectionRequired: true,
    });

    expect(read('sessions/s1/players/u1')).toMatchObject({
      activeConsoleRoleId: null,
      lastSeenAt: 'server-time',
    });
    expect(read('sessions/s1')?.pressDispatch).toEqual({
      dispatches: [{ id: 'dispatch-1', text: 'SNN // Earlier copy' }],
      revision: 3,
    });
  });

  it('removes Press-only private state on release while preserving dispatch history', async () => {
    session({
      pressEnabled: true,
      pressDispatch: {
        dispatches: [{ id: 'dispatch-1', text: 'SNN // Earlier copy' }],
        revision: 3,
      },
    });
    player({ activeConsoleRoleId: 'press-officer', assignedRoleId: 'press-officer' });
    put('sessions/s1/secrets/loyalty-u1', {
      visibleToUids: ['u1'], payload: { type: 'loyalty', kind: 'wolf-agent' },
    });
    put('sessions/s1/secrets/wolf-assignment', {
      payload: { type: 'wolf-assignment', roleIds: ['press-officer'] },
    });

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: null,
    }))).resolves.toEqual({ sessionId: 's1' });

    expect(read('sessions/s1/players/u1')).toMatchObject({
      activeConsoleRoleId: null,
      assignedRoleId: null,
    });
    expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
    expect(read('sessions/s1/secrets/wolf-assignment')).toBeUndefined();
    expect(read('sessions/s1')?.pressDispatch).toEqual({
      dispatches: [{ id: 'dispatch-1', text: 'SNN // Earlier copy' }],
      revision: 3,
    });
  });
});

// #671 S2: only startGame dealt a press-officer brief, so a Press claimed
// after the start (a late joiner, an uncast player, a re-claim after a release
// or departure, or a claim after the GM turned the Press off and on) left the
// holder with no brief. The claim now deals the same generic brief the start
// deals, and no loyalty.
describe('a Press claimed after the start', () => {
  const PRESS_BRIEF_PATH = 'sessions/s1/roleBriefs/u1';

  function startedSession(fields: StoredDocument = {}) {
    const roster = rosterForRole('admiral');
    session({
      phase: 'active', currentTurn: 2, pressEnabled: true, pressHolderUid: null,
      playerCount: roster.length, activeRoleIds: [...roster], setupRevision: 4,
      expansion: 'base', turnPhase: ACTIVE_TURN_PHASE,
      ...fields,
    });
  }

  it('deals the claimant the Press Officer brief the start deals, and no loyalty', async () => {
    startedSession();
    player();
    mock.setRejectReadsAfterWrite(true);

    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }))).resolves.toEqual({ sessionId: 's1' });

    expect(read('sessions/s1')?.pressHolderUid).toBe('u1');
    expect(read(PRESS_BRIEF_PATH)).toEqual({
      type: 'role-brief',
      sessionId: 's1',
      assignmentUid: 'u1',
      visibleToUids: ['u1'],
      roleId: 'press-officer',
      roleName: 'Press Officer',
      vesselName: 'SNN Press Shuttle',
      text: expect.stringContaining('SNN shuttle'),
      commonRules: COMMON_ROLE_RULES,
      ownedCraftIds: ['snn-press-shuttle'],
      setupRevision: 4,
    });
    // A player keeps whatever loyalty they hold; none is dealt mid-game.
    expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
    expect(read('sessions/s1/loyaltyCensus/current')).toBeUndefined();
  });

  // Base-versus-fixed characterization: briefing was added beside lobby after
  // review (N3); the start overwrites any brief, so only a started game deals.
  it.each(['lobby', 'casting', 'briefing'])('deals no brief for a Press claimed in %s, which the start deals', async (phase) => {
    startedSession({ phase, currentTurn: 0, turnPhase: null });
    player();

    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }));

    expect(read('sessions/s1/players/u1')).toMatchObject({ activeConsoleRoleId: 'press-officer' });
    expect(read(PRESS_BRIEF_PATH)).toBeUndefined();
  });

  it('keeps the brief already dealt when the holder claims the Press again', async () => {
    startedSession();
    player();

    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }));
    expect(read(PRESS_BRIEF_PATH)).toMatchObject({ roleId: 'press-officer', setupRevision: 4 });
    put(PRESS_BRIEF_PATH, { ...read(PRESS_BRIEF_PATH), text: 'DEALT_ONCE' });
    put('sessions/s1', { ...read('sessions/s1'), setupRevision: 5 });
    // The mock stores the server timestamp as a marker; keep the holder's lease live.
    put('sessions/s1/players/u1', {
      ...read('sessions/s1/players/u1'), lastSeenAt: mock.Timestamp.fromDate(NOW),
    });

    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }));

    expect(read(PRESS_BRIEF_PATH)).toMatchObject({
      roleId: 'press-officer', text: 'DEALT_ONCE', setupRevision: 4,
    });
  });

  it('deals each claimant only their own brief, and nothing to a player refused the Press', async () => {
    startedSession();
    player();
    livePlayer('u2');
    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }));
    const holderBrief = read(PRESS_BRIEF_PATH);
    // The mock stores the server timestamp as a marker; keep the holder's lease live.
    put('sessions/s1/players/u1', {
      ...read('sessions/s1/players/u1'), lastSeenAt: mock.Timestamp.fromDate(NOW),
    });

    // Another player cannot take the Press, or a brief, while it is held.
    await expect(refreshPresence.run(request({
      sessionId: 's1', activeConsoleRoleId: 'press-officer',
    }, 'u2'))).rejects.toMatchObject({ code: 'already-exists' });
    expect(read('sessions/s1/roleBriefs/u2')).toBeUndefined();

    // Once the holder releases it, the next claimant is dealt their own brief;
    // the former holder's brief stays theirs alone.
    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: null }));
    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }, 'u2'));

    expect(read('sessions/s1')?.pressHolderUid).toBe('u2');
    expect(read('sessions/s1/roleBriefs/u2')).toMatchObject({
      roleId: 'press-officer', assignmentUid: 'u2', visibleToUids: ['u2'],
    });
    expect(read(PRESS_BRIEF_PATH)).toEqual(holderBrief);
    expect(read('sessions/s1/secrets/loyalty-u2')).toBeUndefined();
  });

  // Base-versus-fixed characterization (review SF1, mutant M1b): the deal goes
  // to the caller, never to the session's recorded holder. Base deals nothing.
  it('deals the claimant their own brief when taking over from a lapsed holder, and leaves that holder\'s brief alone', async () => {
    startedSession({ pressHolderUid: 'u2' });
    player();
    // The recorded holder's connection lapsed without a disconnect call.
    livePlayer('u2', { activeConsoleRoleId: 'press-officer', connected: false });
    const lapsedBrief = {
      type: 'role-brief', sessionId: 's1', assignmentUid: 'u2', visibleToUids: ['u2'],
      roleId: 'press-officer', text: 'DEALT_AT_START', setupRevision: 3,
    };
    put('sessions/s1/roleBriefs/u2', lapsedBrief);

    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }));

    expect(read('sessions/s1')?.pressHolderUid).toBe('u1');
    expect(read('sessions/s1/players/u2')).toMatchObject({ activeConsoleRoleId: null });
    expect(read(PRESS_BRIEF_PATH)).toMatchObject({
      roleId: 'press-officer', assignmentUid: 'u1', visibleToUids: ['u1'], setupRevision: 4,
    });
    expect(read('sessions/s1/roleBriefs/u2')).toEqual(lapsedBrief);
    expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
  });

  // Base-versus-fixed characterization (review SF1, mutant M6): a Capybara
  // game's late brief carries the Capybara common rules. Base deals nothing.
  it('deals a late Press Officer in a Capybara game the Capybara common rules', async () => {
    const roster = recommendedRoleIds(20);
    startedSession({ expansion: 'capybara', playerCount: roster.length, activeRoleIds: [...roster] });
    player();

    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'press-officer' }));

    const brief = read(PRESS_BRIEF_PATH);
    expect(brief).toMatchObject({ roleId: 'press-officer', assignmentUid: 'u1' });
    expect(brief?.commonRules).toBe(
      `${COMMON_ROLE_RULES} In the Capybara expansion, Wolf targeting uses a d8: 7 targets Capybara and 8 is rerolled; Scrap is a Capybara-only resource used by its ship and shuttles.`,
    );
  });
});

describe('disconnect and retention', () => {
  it('rejects an invalid generation before opening the cleanup transaction', async () => {
    await expect(disconnectFromSession.run(request({
      sessionId: 's1', connectionGeneration: 0,
    }))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mock.runTransaction).not.toHaveBeenCalled();
  });

  it('acknowledges a delayed A-to-A disconnect without mutating the renewed membership', async () => {
    session();
    player({ connected: true, connectionGeneration: 2, role: 'gm' });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW),
    });
    mock.update.mockClear();
    mock.set.mockClear();
    mock.remove.mockClear();

    await disconnectFromSession.run(request({
      sessionId: 's1', instanceId: 'bridge', connectionGeneration: 1,
    }));

    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: true, connectionGeneration: 2, role: 'gm',
    });
    expect(read('activeMemberships/u1')).toMatchObject({ sessionId: 's1' });
    expect(read('sessions/s1/gmInstances/bridge')).toBeDefined();
  });

  it('fails closed for a legacy disconnect without a captured generation', async () => {
    session();
    player({ connectionGeneration: 1 });
    put('activeMemberships/u1', { sessionId: 's1' });
    mock.update.mockClear();
    mock.set.mockClear();
    mock.remove.mockClear();

    await disconnectFromSession.run(legacyRequest({ sessionId: 's1' }));

    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: true, connectionGeneration: 1,
    });
    expect(read('activeMemberships/u1')).toEqual({ sessionId: 's1' });
  });

  it('disconnects one GM browser while preserving a live same-UID sibling', async () => {
    session();
    player({ role: 'gm' });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW),
    });
    put('sessions/s1/gmInstances/old-tab', {
      uid: 'u1', sessionId: 's1', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW),
    });

    await disconnectFromSession.run(request({ sessionId: 's1', instanceId: 'old-tab' }));

    expect(read('sessions/s1/gmInstances/old-tab')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/old-tab/private/shipConsoleWriteGrant')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge')).toBeDefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: true, role: 'gm' });
    expect(read('activeMemberships/u1')).toMatchObject({ sessionId: 's1' });
  });

  it('does not let an ID-less legacy GM disconnect erase live sibling browsers', async () => {
    session();
    player({ role: 'gm' });
    put('activeMemberships/u1', { sessionId: 's1' });
    for (const id of ['bridge', 'desk']) {
      put(`sessions/s1/gmInstances/${id}`, {
        uid: 'u1', sessionId: 's1', connected: true,
        lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW),
      });
    }

    await disconnectFromSession.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1/gmInstances/bridge')).toBeDefined();
    expect(read('sessions/s1/gmInstances/desk')).toBeDefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: true, role: 'gm' });
    expect(read('activeMemberships/u1')).toMatchObject({ sessionId: 's1' });
  });

  it('clears device authority and starts the exact seven-day window only for the final player', async () => {
    session();
    player({ role: 'gm', activeConsoleRoleId: 'admiral' });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/gmInstances/bridge', { uid: 'u1' });

    await disconnectFromSession.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: false,
      role: 'player',
      activeConsoleRoleId: null,
      lastSeenAt: 'server-time',
    });
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
    expect(read('activeMemberships/u1')).toBeUndefined();
    const deadline = read('sessions/s1')?.deleteAfter;
    expect(deadline).toBeInstanceOf(mock.Timestamp);
    expect((deadline as { toMillis: () => number }).toMillis())
      .toBe(NOW.getTime() + SESSION_RETENTION_MS);
  });

  it('is idempotent and preserves a membership lock for another session', async () => {
    session();
    player({ connected: false });
    put('activeMemberships/u1', { sessionId: 's2' });

    await disconnectFromSession.run(request({ sessionId: 's1' }));

    expect(read('activeMemberships/u1')).toEqual({ sessionId: 's2' });
    expect(read('sessions/s1')?.deleteAfter).toBeNull();
  });
});

describe('midgame departure and recovery', () => {
  it('does not vacate a current player seat for a delayed duplicate-tab Leave', async () => {
    session({ phase: 'active', activeRoleIds: [...recommendedRoleIds(8)] });
    player({
      connectionGeneration: 2, assignedRoleId: 'admiral', seatId: 'admiral',
      activeConsoleRoleId: 'admiral',
    });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/seats/admiral', {
      roleId: 'admiral', status: 'claimed', holderUid: 'u1',
      claimedAt: mock.Timestamp.fromDate(NOW),
    });

    await disconnectFromSession.run(request({
      sessionId: 's1', connectionGeneration: 1,
    }));

    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: true, connectionGeneration: 2, activeConsoleRoleId: 'admiral',
    });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({
      status: 'claimed', holderUid: 'u1',
    });
    expect(read('activeMemberships/u1')).toEqual({ sessionId: 's1' });
  });

  it.each(REPLACEMENT_ROLE_CATALOG.flatMap((replacement) => [
    { replacementRoleId: replacement.id, historicalCoreRoleId: 'admiral' },
    { replacementRoleId: replacement.id, historicalCoreRoleId: null },
  ]))(
    'revokes a departed $replacementRoleId replacement with historical core $historicalCoreRoleId',
    async ({ replacementRoleId, historicalCoreRoleId }) => {
      const privateMarker = `private-${replacementRoleId}`;
      session({
        phase: 'active', currentTurn: 2,
        activeRoleIds: [...recommendedRoleIds(8)], turnPhase: ACTIVE_TURN_PHASE,
      });
      player({
        assignedRoleId: historicalCoreRoleId, seatId: null,
        replacementRoleId, activeConsoleRoleId: null,
      });
      livePlayer('u2');
      put('activeMemberships/u1', { sessionId: 's1' });
      put('sessions/s1/secrets/loyalty-u1', {
        visibleToUids: ['u1'], payload: { type: 'loyalty', marker: privateMarker },
      });
      put('sessions/s1/roleBriefs/u1', { roleId: replacementRoleId, marker: privateMarker });
      put('sessions/s1/intelligenceInvestigations/u1', { marker: privateMarker });

      await disconnectFromSession.run(request({ sessionId: 's1' }));

      expect(read('sessions/s1/players/u1')).toMatchObject({
        connected: false, assignedRoleId: null, seatId: null,
        replacementRoleId: null, activeConsoleRoleId: null,
      });
      expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
      expect(read('sessions/s1/roleBriefs/u1')).toBeUndefined();
      expect(read('sessions/s1/intelligenceInvestigations/u1')).toBeUndefined();
      expect(read('sessions/s1')).toMatchObject({
        phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE, deleteAfter: null,
      });

      const resumed = await resumeSession.run(request({ sessionId: 's1' }));
      expect(resumed.player).toMatchObject({
        assignedRoleId: null, seatId: null, replacementRoleId: null,
        activeConsoleRoleId: null,
      });
      expect(JSON.stringify(resumed)).not.toContain(privateMarker);
      expect(read('sessions/s1/players/u1')?.replacementRoleId).toBeNull();
    },
  );

  it.each(REPLACEMENT_ROLE_CATALOG)(
    'restores transient $id replacement authority to the same member',
    async (replacement) => {
      const privateMarker = `transient-${replacement.id}`;
      session({
        phase: 'active', currentTurn: 2,
        activeRoleIds: [...recommendedRoleIds(8)], turnPhase: ACTIVE_TURN_PHASE,
      });
      player({
        assignedRoleId: 'admiral', seatId: null,
        replacementRoleId: replacement.id, activeConsoleRoleId: null,
        lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
      });
      livePlayer('u2');
      put('activeMemberships/u1', { sessionId: 's1' });
      put('sessions/s1/secrets/loyalty-u1', {
        visibleToUids: ['u1'], payload: { type: 'loyalty', marker: privateMarker },
      });
      put('sessions/s1/roleBriefs/u1', { roleId: replacement.id, marker: privateMarker });

      await expireStalePlayers.run(scheduledEvent());
      expect(read('sessions/s1/players/u1')).toMatchObject({
        connected: false, replacementRoleId: replacement.id, activeConsoleRoleId: null,
      });
      expect(read('sessions/s1/roleBriefs/u1')).toMatchObject({ roleId: replacement.id });
      expect(read('sessions/s1/secrets/loyalty-u1')).toBeDefined();

      const resumed = await resumeSession.run(request({ sessionId: 's1' }));
      expect(resumed.player).toMatchObject({
        replacementRoleId: replacement.id, activeConsoleRoleId: null,
      });
      expect(read('sessions/s1/players/u1')).toMatchObject({
        connected: true, replacementRoleId: replacement.id,
      });
      expect(read('sessions/s1/roleBriefs/u1')).toMatchObject({ roleId: replacement.id });
      expect(read('sessions/s1/secrets/loyalty-u1')).toBeDefined();
      expect(JSON.stringify(resumed)).not.toContain(privateMarker);
      expect(read('sessions/s1')).toMatchObject({
        phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE,
      });
    },
  );

  it.each(NON_GM_CORE_ROLE_IDS)(
    'vacates an explicitly departed core role without restoring private state: %s',
    async (roleId) => {
      const roster = rosterForRole(roleId);
      const privateMarker = `private-loyalty-${roleId}`;
      const briefMarker = `private-brief-${roleId}`;
      const investigationMarker = `private-investigation-${roleId}`;
      session({
        phase: 'active', currentTurn: 2, playerCount: roster.length,
        activeRoleIds: [...roster], turnPhase: ACTIVE_TURN_PHASE,
      });
      player({
        assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId,
      });
      livePlayer('u2');
      put('activeMemberships/u1', { sessionId: 's1' });
      put('sessions/s1/seats/' + roleId, {
        roleId, status: 'claimed', holderUid: 'u1', claimedAt: mock.Timestamp.fromDate(NOW),
      });
      put('sessions/s1/secrets/loyalty-u1', {
        visibleToUids: ['u1'], payload: { type: 'loyalty', marker: privateMarker },
      });
      put('sessions/s1/roleBriefs/u1', { roleId, marker: briefMarker });
      put('sessions/s1/intelligenceInvestigations/u1', { marker: investigationMarker });

      await disconnectFromSession.run(request({ sessionId: 's1' }));

      expect(read('sessions/s1/players/u1')).toMatchObject({
        connected: false, assignedRoleId: null, seatId: null,
        activeConsoleRoleId: null,
      });
      expect(read('sessions/s1/seats/' + roleId)).toMatchObject({
        roleId, status: 'open', holderUid: null, claimedAt: null,
      });
      expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
      expect(read('sessions/s1/roleBriefs/u1')).toBeUndefined();
      expect(read('sessions/s1/intelligenceInvestigations/u1')).toBeUndefined();
      expect(read('sessions/s1')).toMatchObject({
        phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE, deleteAfter: null,
      });

      const resumed = await resumeSession.run(request({ sessionId: 's1' }));

      expect(resumed.player).toMatchObject({
        role: 'player', assignedRoleId: null, seatId: null,
        activeConsoleRoleId: null,
      });
      expect(read('sessions/s1/seats/' + roleId)).toMatchObject({
        roleId, status: 'open', holderUid: null,
      });
      expect(read('sessions/s1/players/u1')).toMatchObject({
        connected: true, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
      });
      expect(JSON.stringify(resumed)).not.toContain(privateMarker);
      expect(JSON.stringify(resumed)).not.toContain(briefMarker);
      expect(JSON.stringify(resumed)).not.toContain(investigationMarker);
      expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
      expect(read('sessions/s1/roleBriefs/u1')).toBeUndefined();
      expect(read('sessions/s1/intelligenceInvestigations/u1')).toBeUndefined();
      expect(read('sessions/s1')).toMatchObject({
        phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE,
      });
    },
  );

  it.each(NON_GM_CORE_ROLE_IDS)(
    'restores the same core role and private state after transient expiry: %s',
    async (roleId) => {
      const roster = rosterForRole(roleId);
      const privateMarker = `transient-loyalty-${roleId}`;
      session({
        phase: 'active', currentTurn: 2, playerCount: roster.length,
        activeRoleIds: [...roster], turnPhase: ACTIVE_TURN_PHASE,
      });
      player({
        assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId,
        lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
      });
      livePlayer('u2');
      put('activeMemberships/u1', { sessionId: 's1' });
      put('sessions/s1/seats/' + roleId, {
        roleId, status: 'claimed', holderUid: 'u1', claimedAt: mock.Timestamp.fromDate(NOW),
      });
      put('sessions/s1/secrets/loyalty-u1', {
        visibleToUids: ['u1'], payload: { type: 'loyalty', marker: privateMarker },
      });

      await expireStalePlayers.run(scheduledEvent());

      expect(read('sessions/s1/players/u1')).toMatchObject({
        connected: false, assignedRoleId: roleId, seatId: roleId,
        activeConsoleRoleId: roleId,
      });
      expect(read('sessions/s1/seats/' + roleId)).toMatchObject({
        roleId, status: 'open', holderUid: null, claimedAt: null,
      });
      expect(read('sessions/s1/secrets/loyalty-u1')).toMatchObject({
        payload: { marker: privateMarker },
      });
      expect(read('sessions/s1')).toMatchObject({
        phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE, deleteAfter: null,
      });

      const resumed = await resumeSession.run(request({ sessionId: 's1' }));

      expect(resumed.player).toMatchObject({
        role: 'player', assignedRoleId: roleId, seatId: roleId,
        activeConsoleRoleId: roleId,
      });
      expect(read('sessions/s1/seats/' + roleId)).toMatchObject({
        roleId, status: 'claimed', holderUid: 'u1',
      });
      expect(JSON.stringify(resumed)).not.toContain(privateMarker);
      expect(read('sessions/s1')).toMatchObject({
        phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE,
      });
    },
  );

  it('keeps membership but returns a stale station holder to role selection without taking the seat', async () => {
    session({
      phase: 'active', currentTurn: 2, playerCount: 8,
      activeRoleIds: [...recommendedRoleIds(8)], turnPhase: ACTIVE_TURN_PHASE,
    });
    player({
      assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral',
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    livePlayer('u2');
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/seats/admiral', {
      roleId: 'admiral', status: 'claimed', holderUid: 'u2',
      claimedAt: mock.Timestamp.fromDate(NOW),
    });

    const resumed = await resumeSession.run(request({ sessionId: 's1' }));

    expect(resumed).toMatchObject({ stationSelectionRequired: true });
    expect(resumed.player).toMatchObject({
      role: 'player', assignedRoleId: 'admiral', seatId: null,
      activeConsoleRoleId: null,
    });
    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: true, assignedRoleId: 'admiral', seatId: null,
      activeConsoleRoleId: null,
    });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({
      status: 'claimed', holderUid: 'u2',
    });
    expect(read('activeMemberships/u1')).toMatchObject({ sessionId: 's1' });
  });

  it('preserves a transient Press holder and private loyalty through reconnect', async () => {
    const privateMarker = 'press-private-loyalty';
    session({
      phase: 'active', currentTurn: 2, pressEnabled: true, pressHolderUid: 'u1',
      turnPhase: ACTIVE_TURN_PHASE,
    });
    player({
      assignedRoleId: null, seatId: null, activeConsoleRoleId: 'press-officer',
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    livePlayer('u2');
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/secrets/loyalty-u1', {
      visibleToUids: ['u1'], payload: { type: 'loyalty', marker: privateMarker },
    });
    put('sessions/s1/secrets/wolf-assignment', {
      payload: { type: 'wolf-assignment', roleIds: ['press-officer'] },
    });

    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: false, activeConsoleRoleId: 'press-officer',
    });
    expect(read('sessions/s1')?.pressHolderUid).toBe('u1');
    expect(read('sessions/s1/secrets/loyalty-u1')).toMatchObject({
      payload: { marker: privateMarker },
    });
    expect(read('sessions/s1/secrets/wolf-assignment')).toMatchObject({
      payload: { roleIds: ['press-officer'] },
    });

    const resumed = await resumeSession.run(request({ sessionId: 's1' }));

    expect(resumed.player).toMatchObject({
      role: 'player', activeConsoleRoleId: 'press-officer',
    });
    expect(read('sessions/s1')).toMatchObject({
      pressHolderUid: 'u1', phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE,
    });
    expect(JSON.stringify(resumed)).not.toContain(privateMarker);
  });

  it('releases Press private state on an explicit midgame departure while play continues', async () => {
    session({
      phase: 'active', currentTurn: 2, pressEnabled: true, pressHolderUid: 'u1',
      turnPhase: ACTIVE_TURN_PHASE,
    });
    player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
    livePlayer('u2');
    put('sessions/s1/secrets/loyalty-u1', {
      visibleToUids: ['u1'], payload: { type: 'loyalty', kind: 'wolf-agent' },
    });
    put('sessions/s1/secrets/wolf-assignment', {
      payload: { type: 'wolf-assignment', roleIds: ['press-officer'] },
    });

    await disconnectFromSession.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: false, activeConsoleRoleId: null,
    });
    expect(read('sessions/s1')?.pressHolderUid).toBeNull();
    expect(read('sessions/s1/secrets/loyalty-u1')).toBeUndefined();
    expect(read('sessions/s1/secrets/wolf-assignment')).toBeUndefined();
    expect(read('sessions/s1')).toMatchObject({
      phase: 'active', currentTurn: 2, turnPhase: ACTIVE_TURN_PHASE, deleteAfter: null,
    });
  });

  it('continues the active turn and keeps midgame seat claims closed after a core player leaves', async () => {
    const roleId = 'admiral';
    const roster = rosterForRole(roleId);
    session({
      phase: 'active', currentTurn: 2, playerCount: roster.length,
      activeRoleIds: [...roster], setupRevision: 1, turnPhase: ACTIVE_TURN_PHASE,
    });
    player({ assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId });
    livePlayer('u2');
    put('sessions/s1/seats/' + roleId, {
      roleId, status: 'claimed', holderUid: 'u1', claimedAt: mock.Timestamp.fromDate(NOW),
    });

    await disconnectFromSession.run(request({ sessionId: 's1' }));

    await expect(claimSeat.run(legacyRequest({
      sessionId: 's1', seatId: roleId, requestId: 'midgame-reseat', expectedSetupRevision: 1,
    }, 'u2'))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(read('sessions/s1/seats/' + roleId)).toMatchObject({ status: 'open', holderUid: null });

    await beginOpenAirspacePhase.run(legacyRequest({ sessionId: 's1', expectedTurn: 2 }, 'u2'));

    expect(read('sessions/s1')).toMatchObject({
      phase: 'active', currentTurn: 2,
      turnPhase: { turn: 2, airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    });
  });
});

describe('stale-player cleanup', () => {
  it('preserves all twenty replacement holders while expiring a batch of obsolete seat pointers', async () => {
    session();
    for (let index = 0; index < 20; index += 1) {
      const staleUid = `stale-${index}`;
      const freshUid = `fresh-${index}`;
      const seatId = `seat-${index}`;
      put(`sessions/s1/players/${staleUid}`, {
        uid: staleUid, sessionId: 's1', role: 'player', connected: true, seatId,
        lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
      });
      put(`sessions/s1/players/${freshUid}`, {
        uid: freshUid, sessionId: 's1', role: 'player', connected: true, seatId,
        lastSeenAt: mock.Timestamp.fromDate(NOW),
      });
      put(`activeMemberships/${staleUid}`, { sessionId: 's1' });
      put(`activeMemberships/${freshUid}`, { sessionId: 's1' });
      put(`sessions/s1/seats/${seatId}`, {
        status: 'claimed', holderUid: freshUid, claimedAt: mock.Timestamp.fromDate(NOW),
      });
    }

    await expireStalePlayers.run(scheduledEvent());

    for (let index = 0; index < 20; index += 1) {
      expect(read(`sessions/s1/players/stale-${index}`)).toMatchObject({ connected: false });
      expect(read(`activeMemberships/stale-${index}`)).toBeUndefined();
      expect(read(`sessions/s1/players/fresh-${index}`)).toMatchObject({ connected: true });
      expect(read(`activeMemberships/fresh-${index}`)).toEqual({ sessionId: 's1' });
      expect(read(`sessions/s1/seats/seat-${index}`)).toMatchObject({
        status: 'claimed', holderUid: `fresh-${index}`,
      });
    }
    expect(mock.update.mock.calls.some(([ref]) => ref.path.includes('/seats/'))).toBe(false);
    expect(read('sessions/s1')?.deleteAfter).toBeNull();
  });

  it('expires a vanished GM browser without deleting a live same-UID sibling', async () => {
    session();
    player({ role: 'gm' });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/gmInstances/bridge', {
      uid: 'u1', sessionId: 's1', connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW),
    });
    put('sessions/s1/gmInstances/old-tab', {
      uid: 'u1', sessionId: 's1', connected: true,
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS - 1),
      claimedAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS - 1),
    });

    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/gmInstances/old-tab')).toMatchObject({
      connected: false, expirationCause: 'presence-expired', responsibilities: [],
    });
    expect(read('sessions/s1/gmInstances/bridge')).toBeDefined();
    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: true, role: 'gm' });
    expect(read('activeMemberships/u1')).toMatchObject({ sessionId: 's1' });
  });

  it('frees a stale player seat without deleting their durable session membership', async () => {
    session();
    player({
      role: 'gm',
      seatId: 'seat-1',
      activeConsoleRoleId: 'admiral',
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/gmInstances/bridge', { uid: 'u1' });
    put('sessions/s1/seats/seat-1', {
      status: 'claimed',
      holderUid: 'u1',
      claimedAt: mock.Timestamp.fromDate(NOW),
    });

    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/players/u1')).toMatchObject({
      connected: false,
      role: 'player',
      activeConsoleRoleId: null,
      seatId: 'seat-1',
    });
    expect(read('sessions/s1/seats/seat-1')).toEqual({
      status: 'open',
      holderUid: null,
      claimedAt: null,
    });
    expect(read('activeMemberships/u1')).toBeUndefined();
    expect(read('sessions/s1/gmInstances/bridge')).toBeUndefined();
  });

  it('does nothing when a heartbeat wins the race after the stale query', async () => {
    session();
    player({
      seatId: 'seat-1',
      lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS),
    });
    put('activeMemberships/u1', { sessionId: 's1' });
    put('sessions/s1/seats/seat-1', {
      status: 'claimed',
      holderUid: 'u1',
      claimedAt: mock.Timestamp.fromDate(NOW),
    });
    mock.setBeforeTransaction(() => {
      put('sessions/s1/players/u1', {
        ...read('sessions/s1/players/u1'),
        lastSeenAt: mock.Timestamp.fromDate(NOW),
      });
    });

    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: true, seatId: 'seat-1' });
    expect(read('sessions/s1/seats/seat-1')).toMatchObject({
      status: 'claimed',
      holderUid: 'u1',
    });
    expect(read('activeMemberships/u1')).toEqual({ sessionId: 's1' });
  });
});

describe('inactive-session reaper', () => {
  it('retires the join code with an expired empty session', async () => {
    session({ deleteAfter: mock.Timestamp.fromDate(new Date(NOW.getTime() - 1)) });
    put('joinCodes/482109', { sessionId: 's1' });

    await deleteInactiveSessions.run(scheduledEvent());

    expect(mock.recursiveDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1' }),
    );
    expect(read('joinCodes/482109')).toBeUndefined();
  });

  it.each([
    ['a renewed deadline', () => session({
      deleteAfter: mock.Timestamp.fromDate(new Date(NOW.getTime() + 1)),
    })],
    ['a newly connected player', () => put('sessions/s1/players/u2', {
      uid: 'u2',
      connected: true,
      lastSeenAt: mock.Timestamp.fromDate(NOW),
    })],
    ['a competing reaper claim', () => session({ deletingAt: 'another-worker' })],
  ])('rechecks %s inside its deletion transaction', async (_name, change) => {
    session({ deleteAfter: mock.Timestamp.fromDate(new Date(NOW.getTime() - 1)) });
    put('joinCodes/482109', { sessionId: 's1' });
    mock.setBeforeTransaction(change);

    await deleteInactiveSessions.run(scheduledEvent());

    expect(mock.recursiveDelete).not.toHaveBeenCalled();
    expect(read('sessions/s1')).toBeDefined();
    expect(read('joinCodes/482109')).toEqual({ sessionId: 's1' });
  });
});

describe('empty-session clock continuity', () => {
  const phase = {
    turn: 2,
    teamPhaseEndsAt: '2026-09-06T20:03:00.000Z',
    openAirspaceEndsAt: '2026-09-06T20:18:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };

  it('freezes only the last connected participant and preserves the exact remaining window', async () => {
    session({ phase: 'active', currentTurn: 2, turnPhase: phase });
    player();
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toEqual({
      ...phase,
      timerPause: { reason: 'empty-session', window: 'restricted', remainingMs: 180_000, pausedAt: NOW.toISOString() },
    });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toMatchObject({
      timerPause: { remainingMs: 180_000, pausedAt: NOW.toISOString() },
    });
  });

  it('replaces the stored empty-session ticker when the first participant reconnects', async () => {
    session({ phase: 'active', currentTurn: 2, turnPhase: phase,
      createdAt: mock.Timestamp.fromDate(NOW), updatedAt: mock.Timestamp.fromDate(NOW) });
    player({ joinedAt: mock.Timestamp.fromDate(NOW) });
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.fleetTicker).toMatchObject({
      current: { sourceId: `empty-session:2:${NOW.toISOString()}` },
    });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await resumeSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.fleetTicker).toMatchObject({
      current: { sourceId: 'airspace:2:restricted' },
      queued: [],
    });
    expect(read('sessions/s1')?.turnPhase).not.toHaveProperty('timerPause');
  });

  it.each([
    ['declared', { status: 'declared', airspaceLocked: true, parkingReleaseCondition: 'normal-movement-reopened' }],
    ['legacy', { status: 'declared', airspaceLocked: true }],
    ['malformed', { status: 7, airspaceLocked: 'unknown' }],
  ])('keeps %s Wolf attack state restricted through an empty-session reconnect', async (_label, attackState) => {
    const elapsedTeam = {
      ...phase,
      teamPhaseEndsAt: '2026-09-06T19:59:00.000Z',
      openAirspaceEndsAt: '2026-09-06T20:14:00.000Z',
    };
    session({ phase: 'active', currentTurn: 2, turnPhase: elapsedTeam,
      createdAt: mock.Timestamp.fromDate(NOW), updatedAt: mock.Timestamp.fromDate(NOW) });
    player({ joinedAt: mock.Timestamp.fromDate(NOW) });
    put('sessions/s1/wolfAttackState/current', attackState);

    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toMatchObject({
      airspace: { state: 'restricted' },
      timerPause: { reason: 'empty-session', window: 'open' },
    });

    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await resumeSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toMatchObject({
      airspace: { state: 'restricted' },
    });
    expect(read('sessions/s1')?.turnPhase).not.toHaveProperty('timerPause');
    expect([...mock.documents.values()].filter(value => value.type === 'airspace-opened')).toHaveLength(0);
  });

  it('allows an explicitly resolved Wolf attack to follow normal empty-session expiry', async () => {
    session({ phase: 'active', currentTurn: 2, turnPhase: {
      ...phase,
      teamPhaseEndsAt: '2026-09-06T19:59:00.000Z',
      openAirspaceEndsAt: '2026-09-06T20:14:00.000Z',
    } });
    player();
    put('sessions/s1/wolfAttackState/current', {
      status: 'resolved', airspaceLocked: false,
      parkingReleaseCondition: 'normal-movement-reopened',
    });

    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toMatchObject({
      airspace: { state: 'lifted' },
      timerPause: { reason: 'empty-session', window: 'open' },
    });
  });

  it('keeps a populated session running', async () => {
    session({ phase: 'active', currentTurn: 2, turnPhase: phase });
    player();
    put('sessions/s1/players/u2', { uid: 'u2', connected: true, lastSeenAt: mock.Timestamp.fromDate(NOW) });
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toEqual(phase);
  });

  it('freezes the clock when authoritative expiry removes the final vanished participant', async () => {
    session({ phase: 'active', currentTurn: 2, turnPhase: phase });
    player({ lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS) });
    await expireStalePlayers.run({} as Parameters<typeof expireStalePlayers.run>[0]);
    expect(read('sessions/s1')?.turnPhase).toMatchObject({
      timerPause: { reason: 'empty-session', remainingMs: 180_000, pausedAt: NOW.toISOString() },
    });
  });

  it.each(['closed', 'debrief', 'lobby'])('does not create a hold in a %s session', async (lifecycle) => {
    session({ phase: lifecycle, currentTurn: 2, turnPhase: phase });
    player();
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toEqual(phase);
  });

  it('preserves an emergency pause when the last participant disconnects', async () => {
    const held = { ...phase, timerPause: { window: 'restricted', remainingMs: 120_000, pausedAt: '2026-09-06T19:59:00.000Z' } };
    session({ phase: 'active', currentTurn: 2, turnPhase: held });
    player();
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toEqual(held);
  });

  it('does not revive a completed timer on disconnect', async () => {
    const completed = { ...phase, teamPhaseEndsAt: '2026-09-06T19:40:00.000Z', openAirspaceEndsAt: NOW.toISOString() };
    session({ phase: 'active', currentTurn: 2, turnPhase: completed });
    player();
    await disconnectFromSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1')?.turnPhase).toEqual(completed);
  });
});

it('commits elapsed Team expiry once before holding the remaining Coordination window', async () => {
  session({ phase: 'active', currentTurn: 2, turnPhase: {
    turn: 2,
    teamPhaseEndsAt: '2026-09-06T19:59:00.000Z',
    openAirspaceEndsAt: '2026-09-06T20:14:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  } });
  player();
  await disconnectFromSession.run(request({ sessionId: 's1' }));
  expect(read('sessions/s1')?.turnPhase).toMatchObject({
    airspace: { state: 'lifted' },
    timerPause: { reason: 'empty-session', window: 'open', remainingMs: 840_000 },
  });
  const opened = [...mock.documents.values()].filter(value => value.type === 'airspace-opened');
  expect(opened).toHaveLength(1);
  await disconnectFromSession.run(request({ sessionId: 's1' }));
  expect([...mock.documents.values()].filter(value => value.type === 'airspace-opened')).toHaveLength(1);
});

it('keeps the emergency hold when a GM pause wins the disconnect race', async () => {
  session({ phase: 'active', currentTurn: 2 });
  player();
  const hold = {
    turn: 2,
    teamPhaseEndsAt: '2026-09-06T20:03:00.000Z',
    openAirspaceEndsAt: '2026-09-06T20:18:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    timerPause: { window: 'restricted', remainingMs: 180_000, pausedAt: NOW.toISOString() },
  };
  mock.setBeforeTransaction(() => session({ phase: 'active', currentTurn: 2, turnPhase: hold }));
  await disconnectFromSession.run(request({ sessionId: 's1' }));
  expect(read('sessions/s1')?.turnPhase).toEqual(hold);
});

it('serializes two participant reconnects to one resume without duplicating time or its event', async () => {
  const held = {
    turn: 2,
    teamPhaseEndsAt: '2026-09-06T19:03:00.000Z',
    openAirspaceEndsAt: '2026-09-06T19:18:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    timerPause: { reason: 'empty-session', window: 'restricted', remainingMs: 180_000, pausedAt: '2026-09-06T19:00:00.000Z' },
  };
  session({ phase: 'active', currentTurn: 2, turnPhase: held,
    createdAt: mock.Timestamp.fromDate(NOW), updatedAt: mock.Timestamp.fromDate(NOW) });
  player({ connected: false, joinedAt: mock.Timestamp.fromDate(NOW) });
  put('sessions/s1/players/u2', { ...read('sessions/s1/players/u1'), uid: 'u2' });
  const first = await resumeSession.run(request({ sessionId: 's1' }));
  vi.setSystemTime(new Date(NOW.getTime() + 30_000));
  const second = await resumeSession.run(request({ sessionId: 's1' }, 'u2'));
  expect(first.session.turnPhase).toMatchObject({ teamPhaseEndsAt: '2026-09-06T20:03:00.000Z', openAirspaceEndsAt: '2026-09-06T20:18:00.000Z' });
  expect(second.session.turnPhase).toEqual(first.session.turnPhase);
  expect([...mock.documents.values()].filter(value => value.type === 'timer-pause' && value.action === 'resumed')).toHaveLength(1);
});

// #597: resume, rejoin by code and the presence heartbeat apply one server
// rule to a station seat that is open while its member was away. The README
// contract: a returning member reclaims a seat that their own seat pointer
// still names when it is open with no holder; a seat another player took is
// never reclaimed and sends the member to station select.
describe('#597 one open-seat rule for resume and the heartbeat', () => {
  function memberWithOpenOwnSeat(fields: StoredDocument = {}) {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral', ...fields });
    put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'open', holderUid: null, claimedAt: null });
  }

  it('resume reclaims an open seat that the member still points to and keeps the console', async () => {
    memberWithOpenOwnSeat({ connected: false });

    const resumed = await resumeSession.run(request({ sessionId: 's1' }));

    expect(resumed).not.toHaveProperty('stationSelectionRequired');
    expect(resumed.player).toMatchObject({ seatId: 'admiral', activeConsoleRoleId: 'admiral' });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'claimed', holderUid: 'u1' });
  });

  it('the heartbeat applies the same rule: it reclaims that open seat and keeps the console', async () => {
    memberWithOpenOwnSeat();

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({ sessionId: 's1' });

    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'claimed', holderUid: 'u1' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ seatId: 'admiral', activeConsoleRoleId: 'admiral' });
  });

  it('a station entry through the heartbeat reclaims that open seat as resume would', async () => {
    memberWithOpenOwnSeat({ activeConsoleRoleId: null });

    await expect(refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'admiral' })))
      .resolves.toEqual({ sessionId: 's1' });

    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'claimed', holderUid: 'u1' });
    expect(read('sessions/s1/players/u1')).toMatchObject({ seatId: 'admiral', activeConsoleRoleId: 'admiral' });
  });

  it('neither path reclaims a seat another player took', async () => {
    memberWithOpenOwnSeat();
    livePlayer('u2');
    put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'claimed', holderUid: 'u2' });

    await expect(refreshPresence.run(request({ sessionId: 's1' })))
      .resolves.toEqual({ sessionId: 's1', stationSelectionRequired: true });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'claimed', holderUid: 'u2' });

    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), connected: false });
    const resumed = await resumeSession.run(request({ sessionId: 's1' }));
    expect(resumed).toMatchObject({ stationSelectionRequired: true, player: { seatId: null, activeConsoleRoleId: null } });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'claimed', holderUid: 'u2' });
  });

  it('neither path reclaims an open seat the facilitator released, which cleared the pointer', async () => {
    memberWithOpenOwnSeat({ seatId: null });

    await expect(refreshPresence.run(request({ sessionId: 's1' })))
      .resolves.toEqual({ sessionId: 's1', stationSelectionRequired: true });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });

    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), activeConsoleRoleId: 'admiral', connected: false });
    const resumed = await resumeSession.run(request({ sessionId: 's1' }));
    expect(resumed).toMatchObject({ stationSelectionRequired: true, player: { seatId: null, activeConsoleRoleId: null } });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });
  });

  it('neither path reclaims for a member whose presence lapsed until resume restores it', async () => {
    memberWithOpenOwnSeat({ lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS) });

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });
  });

  it('the heartbeat cannot claim an open seat the member is not bound to by asking for its console', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral', 'dione-captain'] });
    player({ assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
    put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'open', holderUid: null, claimedAt: null });

    await expect(refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'admiral' })))
      .rejects.toMatchObject({ code: 'permission-denied' });

    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });
    expect(read('sessions/s1/players/u1')).toMatchObject({ seatId: null, activeConsoleRoleId: null });
  });

  it('a pending escape or a replacement awaiting re-role never reclaims an open seat on either path', async () => {
    memberWithOpenOwnSeat({ replacementStatus: 'awaiting-re-role' });

    await refreshPresence.run(request({ sessionId: 's1' })).catch(() => undefined);
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });

    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), connected: false });
    await resumeSession.run(request({ sessionId: 's1' }));
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });
  });
});

// #618 item 4: the #597 rule's remaining cases. Only an ordinary player
// reclaims; a facilitator and a player escaping a destroyed ship never do, on
// either path, including the resume branch that repairs a missing canonical seat.
describe('#597 open-seat rule: facilitators and pending escapes', () => {
  function withOpenOwnSeat(fields: StoredDocument = {}) {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral', ...fields });
    put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'open', holderUid: null, claimedAt: null });
  }
  const bothPaths = async () => {
    await refreshPresence.run(request({ sessionId: 's1' })).catch(() => undefined);
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });
    put('sessions/s1/players/u1', { ...read('sessions/s1/players/u1'), connected: false });
    await resumeSession.run(request({ sessionId: 's1' })).catch(() => undefined);
    expect(read('sessions/s1/seats/admiral')).toMatchObject({ status: 'open', holderUid: null });
  };

  it('a facilitator never reclaims an open seat its pointer names, on either path', async () => {
    withOpenOwnSeat({ role: 'gm' });
    await bothPaths();
  });

  it('a player escaping a destroyed ship never reclaims an open seat its pointer names, on either path', async () => {
    withOpenOwnSeat({ escapeState: { status: 'pending', shipId: 'aegis', destructionEventId: 'e1', revision: 1 } });
    await bothPaths();
  });

  it('a facilitator resuming with a pointer to a missing canonical seat does not claim it', async () => {
    session({ phase: 'active', activeRoleIds: ['admiral'] });
    player({ role: 'gm', assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral', connected: false });

    await resumeSession.run(request({ sessionId: 's1' })).catch(() => undefined);

    expect(read('sessions/s1/seats/admiral')?.holderUid ?? null).toBeNull();
    expect(read('sessions/s1/players/u1')).toMatchObject({ seatId: null });
  });
});

// #615: a closed session is retained history. The client sends no heartbeat
// for it (client review finding 2); an older client still could during a
// staggered deploy, so the server writes nothing for one either.
describe('refreshPresence on a closed session', () => {
  beforeEach(() => {
    session({ phase: 'closed', activeRoleIds: ['admiral'] });
    player({ assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral' });
    put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'claimed', holderUid: 'u1' });
    put('activeMemberships/u1', { sessionId: 's1' });
  });
  const writes = () => [...mock.update.mock.calls, ...mock.set.mock.calls, ...mock.remove.mock.calls];

  it('writes nothing for a heartbeat', async () => {
    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({ sessionId: 's1' });
    expect(writes()).toEqual([]);
  });

  it('refuses a station claim and writes nothing', async () => {
    await expect(refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: 'admiral' })))
      .rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'terminal-session' } });
    expect(writes()).toEqual([]);
  });
});

// #623 (risk review 5, S13): a clock moved without its turn entity (a fixture,
// a hand repair or a future writer) must never move the phase revision
// backwards, or every browser's lifecycle fence refuses later snapshots for
// the rest of the cycle.
describe('#623 the turn-entity fallback never lowers the phase revision', () => {
  it('continues from a stored Team entity at revision 5 whose end no longer matches the clock', async () => {
    session({
      phase: 'active', currentTurn: 2, turnLimit: 6, turnPhase: ACTIVE_TURN_PHASE,
      turnState: {
        currentTurn: 2, maxTurn: 6, phase: 'team', phaseRevision: 5,
        startedAt: '2026-09-06T19:00:00.000Z', endsAt: '2026-09-06T19:40:00.000Z',
      },
    });
    player();
    livePlayer('u2');

    await beginOpenAirspacePhase.run(legacyRequest({ sessionId: 's1', expectedTurn: 2 }, 'u2'));

    expect(read('sessions/s1')).toMatchObject({
      turnPhase: { turn: 2, airspace: { state: 'lifted' } },
      turnState: { currentTurn: 2, phase: 'coordination', phaseRevision: 6, endsAt: ACTIVE_TURN_PHASE.openAirspaceEndsAt },
    });
  });
});

// #623 (capy F3, sessfix): at a 23-account table every periodic heartbeat (the
// app sends one every 10 s) ran the full roster and census reconciliation,
// which reads every player, secret and the census in a read-write transaction.
// Those read locks made resumeSession and long game transactions wait until
// the emulator aborted them with a lock timeout.
describe('#623 periodic heartbeats stay out of the contended reconciliation path', () => {
  it('renews a periodic heartbeat ten seconds after the last full reconciliation cheaply', async () => {
    session();
    player();
    const marker = mock.Timestamp.fromMillis(NOW.getTime() - 10_000);
    put('sessions/s1/presenceReconciliations/u1', { lastFullReconciliationAt: marker });

    await expect(refreshPresence.run(request({ sessionId: 's1' }))).resolves.toEqual({ sessionId: 's1' });

    expect(readPaths()).not.toContain('sessions/s1/players');
    expect(readPaths()).not.toContain('sessions/s1/secrets');
    expect(read('sessions/s1/presenceReconciliations/u1')?.lastFullReconciliationAt).toBe(marker);
    expect(read('sessions/s1/players/u1')).toMatchObject({ lastSeenAt: 'server-time' });
  });

  // Review 8 N3 (#620): an unreadable escape record can hold a Wolf attack; its repair wakes it.
  it('rechecks the Wolf attack when a player\'s escape record changes', async () => {
    const before = { uid: 'u1', role: 'player', connected: true, assignedRoleId: 'admiral', seatId: 'admiral',
      activeConsoleRoleId: null, fleetGroupId: 'fleet-1', escapeState: { status: 'pending', revision: 'two' } };
    const after = { ...before, escapeState: null };
    mock.runTransaction.mockClear();

    await (refreshWolfAttackDecisionSummaryOnPlayerChange as unknown as {
      run: (event: unknown) => Promise<void> }).run({
      params: { sessionId: 's1', playerUid: 'u1' },
      data: { before: { data: () => before }, after: { data: () => after } },
    });

    expect(mock.runTransaction).toHaveBeenCalled();
  });

  // #596 (596-A1): a range waiting on the Battle Sheet operator goes on when they release the console.
  it('rechecks the Wolf attack when only a player\'s console changes (#596)', async () => {
    const before = { uid: 'u1', role: 'player', connected: true, assignedRoleId: 'admiral', seatId: 'admiral',
      activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1', lastSeenAt: 'earlier' };
    const after = { ...before, activeConsoleRoleId: null };
    mock.runTransaction.mockClear();

    await (refreshWolfAttackDecisionSummaryOnPlayerChange as unknown as {
      run: (event: unknown) => Promise<void> }).run({
      params: { sessionId: 's1', playerUid: 'u1' },
      data: { before: { data: () => before }, after: { data: () => after } },
    });

    expect(mock.runTransaction).toHaveBeenCalled();
  });

  it('runs no attack transaction when a heartbeat only renews lastSeenAt', async () => {
    const before = { uid: 'u1', role: 'player', connected: true, assignedRoleId: 'admiral', seatId: 'admiral',
      activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1', lastSeenAt: 'earlier' };
    const after = { ...before, lastSeenAt: 'server-time' };
    mock.runTransaction.mockClear();

    await (refreshWolfAttackDecisionSummaryOnPlayerChange as unknown as {
      run: (event: unknown) => Promise<void> }).run({
      params: { sessionId: 's1', playerUid: 'u1' },
      data: { before: { data: () => before }, after: { data: () => after } },
    });

    expect(mock.runTransaction).not.toHaveBeenCalled();
  });
});

// #596 (0.6.2, the 0.6.1 risk review's B2): an explicit Leave writes a server-owned marker on the leaving
// player's record, naming the connection generation it left at, so a ship destruction can tell a player who
// left from one who merely dropped. Every path that brings the player back clears it; a dropped connection,
// a lapsed lease, the presence sweep and a released Press console never write it.
describe('#596 the explicit Leave marker', () => {
  it.each([
    ['a player with no role', {}],
    ['a core station holder', { assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral' }],
    ['a Press Officer', { activeConsoleRoleId: 'press-officer' }],
    ['a player awaiting a re-role', { replacementStatus: 'awaiting-re-role' }],
  ])('marks %s who used Leave with the generation they left at', async (_name, fields) => {
    session({ phase: 'active', currentTurn: 2, activeRoleIds: [...recommendedRoleIds(8)], pressEnabled: true,
      pressHolderUid: 'u1', turnPhase: ACTIVE_TURN_PHASE });
    player({ connectionGeneration: 3, ...fields });
    livePlayer('u2');
    put('activeMemberships/u1', { sessionId: 's1' });
    if ('seatId' in fields) {
      put('sessions/s1/seats/admiral', { roleId: 'admiral', status: 'claimed', holderUid: 'u1',
        claimedAt: mock.Timestamp.fromDate(NOW) });
    }

    await disconnectFromSession.run(request({ sessionId: 's1', connectionGeneration: 3 }));

    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: false, leftSessionGeneration: 3 });
  });

  it('writes no marker for a delayed Leave from an earlier connection (regression pin)', async () => {
    session({ phase: 'active', currentTurn: 2, activeRoleIds: [...recommendedRoleIds(8)] });
    player({ connectionGeneration: 4 });
    put('activeMemberships/u1', { sessionId: 's1' });

    await disconnectFromSession.run(request({ sessionId: 's1', connectionGeneration: 3 }));

    expect(read('sessions/s1/players/u1')).not.toHaveProperty('leftSessionGeneration');
  });

  it('writes no marker when one GM browser leaves while a sibling stays live (regression pin)', async () => {
    session();
    player({ role: 'gm' });
    for (const id of ['bridge', 'old-tab']) {
      put(`sessions/s1/gmInstances/${id}`, { uid: 'u1', sessionId: 's1', connected: true,
        lastSeenAt: mock.Timestamp.fromDate(NOW), claimedAt: mock.Timestamp.fromDate(NOW) });
    }

    await disconnectFromSession.run(request({ sessionId: 's1', instanceId: 'old-tab' }));

    expect(read('sessions/s1/players/u1')).not.toHaveProperty('leftSessionGeneration');
  });

  it.each([
    ['a player with no role', {}],
    ['a core station holder', { assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral' }],
    ['a Press Officer', { activeConsoleRoleId: 'press-officer' }],
  ])('writes no marker when the presence sweep lapses %s (regression pin)', async (_name, fields) => {
    session({ phase: 'active', currentTurn: 2, activeRoleIds: [...recommendedRoleIds(8)], pressEnabled: true,
      pressHolderUid: 'u1', turnPhase: ACTIVE_TURN_PHASE });
    player({ ...fields, lastSeenAt: mock.Timestamp.fromMillis(NOW.getTime() - PRESENCE_LEASE_MS) });
    livePlayer('u2');
    put('activeMemberships/u1', { sessionId: 's1' });

    await expireStalePlayers.run(scheduledEvent());

    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: false });
    expect(read('sessions/s1/players/u1')).not.toHaveProperty('leftSessionGeneration');
  });

  it('writes no marker when a Press Officer releases the Press console (regression pin)', async () => {
    session({ pressEnabled: true, pressHolderUid: 'u1' });
    player({ activeConsoleRoleId: 'press-officer' });

    await refreshPresence.run(request({ sessionId: 's1', activeConsoleRoleId: null }));

    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: true, activeConsoleRoleId: null });
    expect(read('sessions/s1/players/u1')).not.toHaveProperty('leftSessionGeneration');
  });

  it('clears the marker when the player who left resumes the session', async () => {
    session({ phase: 'active', currentTurn: 2, activeRoleIds: [...recommendedRoleIds(8)],
      turnPhase: ACTIVE_TURN_PHASE });
    player({ connected: false, connectionGeneration: 3, leftSessionGeneration: 3 });
    livePlayer('u2');

    await resumeSession.run(request({ sessionId: 's1' }));

    expect(read('sessions/s1/players/u1')).toMatchObject({ connected: true });
    expect(read('sessions/s1/players/u1')).not.toHaveProperty('leftSessionGeneration');
  });

  it('wakes a held Wolf attack when only the Leave marker changes', async () => {
    const before = { uid: 'u1', role: 'player', connected: false, fleetGroupId: 'fleet-1', lastSeenAt: 'earlier' };
    const after = { ...before, leftSessionGeneration: 2 };
    mock.runTransaction.mockClear();

    await (refreshWolfAttackDecisionSummaryOnPlayerChange as unknown as {
      run: (event: unknown) => Promise<void> }).run({
      params: { sessionId: 's1', playerUid: 'u1' },
      data: { before: { data: () => before }, after: { data: () => after } },
    });

    expect(mock.runTransaction).toHaveBeenCalled();
  });
});
