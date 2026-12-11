import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), set: vi.fn(), role: 'player', activeRole: 'wing-commander' as string | undefined,
  owner: 'u1', connected: true,
  players: [] as Array<Record<string, unknown>>,
  session: {} as Record<string, unknown>,
  receipts: {} as Record<string, Record<string, unknown>>,
  audits: {} as Record<string, Record<string, unknown>>,
  attack: undefined as Record<string, unknown> | undefined,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: async (callback: (tx: unknown) => unknown) => callback({
      get: mock.get, update: mock.update, set: mock.set,
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import { buildFighter } from './index';

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

const base = {
  sessionId: 's1', requestId: 'build-1', wingId: 'fighter-wing-alpha', expectedRevision: 0,
};

function snapshot(fields: Record<string, unknown>) {
  return { exists: true, id: 'u1', get: (key: string) => fields[key] };
}

function teamCycle() {
  return { turn: 1, step: 5, revision: 3, results: {}, charges: ['construction-bay'], refuelled: [] };
}

beforeEach(() => {
  mock.role = 'player';
  mock.activeRole = 'wing-commander';
  mock.owner = 'u1';
  mock.connected = true;
  mock.players = [];
  mock.session = {
    activeVesselIds: ['aegis'], activeRoleIds: ['admiral', 'wing-commander'], phase: 'active', currentTurn: 1,
    turnPhase: { turn: 1, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false } }, maintenanceCycles: { aegis: teamCycle() },
    shipUpgrades: { aegis: [] }, shipResources: { aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 2, securityTeams: 9 } },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    fighterWingCounts: { 'fighter-wing-alpha': { count: 3, revision: 0 }, 'fighter-wing-bravo': { count: 4, revision: 0 } },
    vesselActionRevisions: { aegis: 0 },
  };
  mock.receipts = {};
  mock.audits = {};
  mock.attack = undefined;
  mock.get.mockReset();
  mock.update.mockReset();
  mock.set.mockReset();
  mock.set.mockImplementation((path: string, fields: Record<string, unknown>) => {
    if (path.includes('/actionAudits/')) mock.audits[path] = { ...fields };
  });
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/actionAudits/')) {
      const fields = mock.audits[path];
      return fields
        ? { exists: true, data: () => fields, get: (key: string) => fields[key] }
        : { exists: false, data: () => undefined, get: () => undefined };
    }
    if (path.includes('/commandReceipts/')) {
      const fields = mock.receipts[path];
      return fields ? snapshot(fields) : { exists: false, get: () => undefined };
    }
    if (path.includes('/players/')) {
      return snapshot({ role: mock.role, connected: mock.connected, activeConsoleRoleId: mock.activeRole });
    }
    if (path.includes('/private/shipConsoleWriteGrant')) {
      return snapshot({
        type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'gm-1', uid: mock.owner,
        shipId: 'aegis', grantedAt: new Date(),
      });
    }
    if (path.includes('/gmInstances/')) {
      return snapshot({ uid: mock.owner, connected: mock.connected, lastSeenAt: new Date() });
    }
    if (path.endsWith('/wolfAttackState/current')) {
      const attack = mock.attack;
      return attack
        ? { exists: true, data: () => attack, get: (key: string) => attack[key] }
        : { exists: false, data: () => undefined, get: () => undefined };
    }
    if (path.endsWith('/players')) return { exists: true, docs: mock.players.map((fields) => snapshot(fields)) };
    return snapshot(mock.session);
  });
});

it('atomically spends one material and adds one fighter with shared vessel CAS', async () => {
  await expect(buildFighter.run(request(base))).resolves.toMatchObject({
    status: 'committed', wingId: 'fighter-wing-alpha', count: 4, fighterWingRevision: 1,
    materials: 1, capacity: 4, revision: 1, vesselId: 'aegis', idempotencyKey: 'build-1',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'fighterWingCounts.fighter-wing-alpha': { count: 4, revision: 1 },
    'shipResources.aegis.materials': 1,
    'vesselActionRevisions.aegis': 1,
  }));
});

it('rejects a player without the Wing Commander authority', async () => {
  mock.activeRole = 'quellon-explorer';
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects other consoles and disconnected Wing Commanders but permits a live GM instance', async () => {
  for (const [index, activeRole] of ['admiral', 'executive-officer'].entries()) {
    mock.activeRole = activeRole;
    mock.connected = true;
    mock.players = [{ role: 'player', connected: false, activeConsoleRoleId: 'wing-commander' }];
    await expect(buildFighter.run(request({ ...base, requestId: `build-cover-${index}` })))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.update).not.toHaveBeenCalled();
    mock.update.mockReset();
  }

  mock.activeRole = 'wing-commander';
  mock.connected = false;
  await expect(buildFighter.run(request({ ...base, requestId: 'build-disconnected-commander' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.role = 'gm';
  mock.activeRole = undefined;
  mock.connected = true;
  mock.players = [];
  await expect(buildFighter.run(request({ ...base, requestId: 'build-gm', instanceId: 'gm-1' })))
    .resolves.toMatchObject({ status: 'committed', count: 4, materials: 1 });
  expect(mock.update).toHaveBeenCalled();
});

it('rejects coordination phase, damage, depleted materials, and capacity', async () => {
  mock.session.turnPhase = { turn: 1, airspace: { state: 'lifted' } };
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.session.turnPhase = { turn: 1, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false } };
  mock.session.shipDamage = { aegis: { damagedSystemIds: ['construction-bay'], destroyed: false } };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-damaged' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.session.shipDamage = { aegis: { damagedSystemIds: [], destroyed: true } };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-destroyed' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.session.shipDamage = { aegis: { damagedSystemIds: [], destroyed: false } };
  mock.session.shipResources = { aegis: { materials: 0 } };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-empty' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  mock.session.shipResources = { aegis: { materials: 2 } };
  mock.session.fighterWingCounts = { 'fighter-wing-alpha': { count: 4, revision: 0 } };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-capacity' }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('uses the authoritative upgraded capacity and rejects missing strength', async () => {
  mock.session.shipUpgrades = { aegis: ['construction-bay'] };
  mock.session.fighterWingCounts = { 'fighter-wing-alpha': { count: 5, revision: 0 } };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-upgrade' }))).resolves.toMatchObject({
    status: 'committed', count: 6, capacity: 6,
  });
  mock.session.fighterWingCounts = {};
  await expect(buildFighter.run(request({ ...base, requestId: 'build-missing' }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('returns a stale result without mutation and replays a committed request', async () => {
  await expect(buildFighter.run(request({ ...base, expectedRevision: 2 }))).resolves.toMatchObject({
    status: 'stale', currentRevision: 0, count: 3, materials: 2,
  });
  expect(mock.update).not.toHaveBeenCalled();
  await buildFighter.run(request(base));
  const receiptPath = 'sessions/s1/commandReceipts/build-1';
  const receipt = mock.set.mock.calls.at(-1)?.[1] as Record<string, unknown>;
  mock.receipts[receiptPath] = receipt;
  mock.update.mockReset();
  mock.set.mockReset();
  await expect(buildFighter.run(request(base))).resolves.toMatchObject({
    status: 'committed', count: 4, fighterWingRevision: 1, materials: 1,
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('is blocked while a Wolf attack holds the fleet, so a launched wing count cannot change mid-attack', async () => {
  const holding = [
    { status: 'declared', airspaceLocked: true, turn: 1, attackId: 'attack-1' },
    { status: 'resolving', airspaceLocked: true, turn: 1, attackId: 'attack-1' },
    { status: 'resolved', airspaceLocked: true, turn: 1, attackId: 'attack-1' },
  ];
  for (const [index, attack] of holding.entries()) {
    mock.attack = attack;
    await expect(buildFighter.run(request({ ...base, requestId: `build-attack-${index}` })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
  }
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();

  mock.attack = {
    status: 'resolved', airspaceLocked: false, parkingReleaseCondition: 'normal-movement-reopened',
    turn: 1, attackId: 'attack-1',
  };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-after-attack' })))
    .resolves.toMatchObject({ status: 'committed', count: 4 });
});

it('still replays a build committed before the attack was declared', async () => {
  await buildFighter.run(request(base));
  mock.receipts['sessions/s1/commandReceipts/build-1'] = mock.set.mock.calls.at(-1)?.[1] as Record<string, unknown>;
  mock.update.mockReset();
  mock.set.mockReset();
  mock.attack = { status: 'declared', airspaceLocked: true, turn: 1, attackId: 'attack-1' };
  await expect(buildFighter.run(request(base))).resolves.toMatchObject({ status: 'committed', count: 4 });
  expect(mock.update).not.toHaveBeenCalled();
});

const auditPath = 'sessions/s1/actionAudits/build-1';
const receiptPath = 'sessions/s1/commandReceipts/build-1';
function storedReceipt() {
  const call = mock.set.mock.calls.find(([path]) => path === receiptPath);
  return call?.[1] as Record<string, unknown>;
}

it('records one attributable server-rules audit for a player build and never duplicates it on replay', async () => {
  await buildFighter.run(request(base));
  expect(mock.audits[auditPath]).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: 'wing-commander',
    action: 'fighter-construction', phase: 'active', requestId: 'build-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  mock.receipts[receiptPath] = storedReceipt();
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(buildFighter.run(request(base))).resolves.toMatchObject({ status: 'committed', count: 4 });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('attributes a GM-instance build to the GM without changing the rules source', async () => {
  mock.role = 'gm';
  mock.activeRole = undefined;
  await buildFighter.run(request({ ...base, instanceId: 'gm-1' }));
  expect(mock.audits[auditPath]).toMatchObject({
    actorUid: 'u1', actorRoleId: null, action: 'fighter-construction', revision: 1,
    resolutionSource: 'server-rules',
  });
});

it('writes no audit for a denied actor or a stale build', async () => {
  mock.activeRole = 'quellon-explorer';
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'permission-denied' });
  mock.activeRole = 'wing-commander';
  await expect(buildFighter.run(request({ ...base, expectedRevision: 2 }))).resolves.toMatchObject({ status: 'stale' });
  mock.receipts[receiptPath] = storedReceipt();
  await expect(buildFighter.run(request({ ...base, expectedRevision: 2 }))).resolves.toMatchObject({ status: 'stale' });
  expect(mock.audits).toEqual({});
});

it('backfills a missing audit once from a committed receipt that predates standardized audits', async () => {
  await buildFighter.run(request(base));
  mock.receipts[receiptPath] = storedReceipt();
  delete mock.audits[auditPath];
  mock.set.mockClear();
  await expect(buildFighter.run(request(base))).resolves.toMatchObject({ status: 'committed', revision: 1 });
  expect(mock.audits[auditPath]).toMatchObject({ action: 'fighter-construction', revision: 1, phase: 'active' });
  expect(mock.set).toHaveBeenCalledTimes(1);
});

it('fails closed on an orphaned or mismatched fighter-construction audit', async () => {
  mock.audits[auditPath] = { action: 'fighter-construction' };
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.audits = {};
  await buildFighter.run(request(base));
  mock.receipts[receiptPath] = storedReceipt();
  mock.audits[auditPath] = { ...mock.audits[auditPath], revision: 7 };
  mock.update.mockClear();
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the wing choice and committed construction in one facilitator-only receipt for a player or GM build', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/build-1';
  const committed = await buildFighter.run(request(base));
  expect(mock.set).toHaveBeenCalledWith(detailPath, {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'fighter-construction', requestId: 'build-1',
    revision: 1, resolutionSource: 'server-rules', audience: 'facilitator',
    choice: { shipId: 'aegis', wingId: 'fighter-wing-alpha' },
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(committed).toMatchObject({ count: 4, materials: 1, capacity: 4 });
  mock.receipts[receiptPath] = storedReceipt();
  mock.set.mockClear();
  await buildFighter.run(request(base));
  expect(mock.set).not.toHaveBeenCalled();

  mock.receipts = {}; mock.audits = {}; mock.set.mockClear();
  mock.role = 'gm'; mock.activeRole = undefined;
  await buildFighter.run(request({ ...base, instanceId: 'gm-1' }));
  expect(mock.set).toHaveBeenCalledWith(detailPath, expect.objectContaining({
    actorUid: 'u1', action: 'fighter-construction', audience: 'facilitator',
  }));
});

it('writes no facilitator construction detail for a denied actor or a stale build', async () => {
  mock.activeRole = 'quellon-explorer';
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'permission-denied' });
  mock.activeRole = 'wing-commander';
  await expect(buildFighter.run(request({ ...base, expectedRevision: 2 }))).resolves.toMatchObject({ status: 'stale' });
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/actionAuditDetails/'))).toBe(false);
});

it('commits one construction, audit and facilitator receipt when two GM consoles compete for one AEGIS revision', async () => {
  // Firestore serializes the competing transactions; the second reads the
  // first's committed vessel revision.
  mock.update.mockImplementation((_path: string, fields: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'vesselActionRevisions.aegis') mock.session.vesselActionRevisions = { aegis: value };
      if (key === 'fighterWingCounts.fighter-wing-alpha') {
        mock.session.fighterWingCounts = {
          ...(mock.session.fighterWingCounts as Record<string, unknown>), 'fighter-wing-alpha': value,
        };
      }
    }
  });
  mock.role = 'gm'; mock.activeRole = undefined;
  const baseGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/private/shipConsoleWriteGrant')) {
      return snapshot({
        type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: path.split('/').at(-3),
        uid: mock.owner, shipId: 'aegis', grantedAt: new Date(),
      });
    }
    if (path.includes('/players/')) {
      return { ...snapshot({ role: mock.role, connected: mock.connected }), id: path.split('/').at(-1) };
    }
    return baseGet(path);
  });

  const first = await buildFighter.run(request({ ...base, instanceId: 'gm-1', requestId: 'gm-a-build' }));
  mock.owner = 'u2';
  const second = await buildFighter.run(request({ ...base, instanceId: 'gm-2', requestId: 'gm-b-build' }, 'u2'));

  expect(first).toMatchObject({ status: 'committed', count: 4, revision: 1 });
  expect(second).toMatchObject({ status: 'stale', count: 4, currentRevision: 1 });
  expect(mock.update).toHaveBeenCalledTimes(1);
  const written = (segment: string) => mock.set.mock.calls
    .filter(([path]) => String(path).includes(segment)).map(([path]) => path);
  expect(written('/actionAudits/')).toEqual(['sessions/s1/actionAudits/gm-a-build']);
  expect(written('/actionAuditDetails/')).toEqual(['sessions/s1/actionAuditDetails/gm-a-build']);
  expect(mock.audits['sessions/s1/actionAudits/gm-a-build']).toMatchObject({
    actorUid: 'u1', redactionPolicy: 'action-audit-metadata-only-v1',
  });
  expect(mock.audits['sessions/s1/actionAudits/gm-a-build']).not.toHaveProperty('count');
});

// #477: receipts exactly as the release before the command-receipt module
// wrote them. They must keep replaying after the move.
const previousReleaseEnvelope = {
  actorUid: 'u1', actorRoleId: 'wing-commander', vesselId: 'aegis', turn: 1, phase: 'active',
};
const previousReleaseCommitted = {
  fingerprint: {
    action: 'fighter-build', sessionId: 's1', requestId: 'build-1', actorUid: 'u1', instanceId: null,
    expectedRevision: 0, payload: { shipId: 'aegis', wingId: 'fighter-wing-alpha' },
  },
  result: {
    status: 'committed', sessionId: 's1', requestId: 'build-1', wingId: 'fighter-wing-alpha', count: 4,
    fighterWingRevision: 1, materials: 1, capacity: 4, ...previousReleaseEnvelope, revision: 1,
    idempotencyKey: 'build-1', auditId: 'fighter-build-build-1',
  },
  createdAt: 'server-time',
};
const previousReleaseAudit = {
  schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: 'wing-commander',
  action: 'fighter-construction', phase: 'active', requestId: 'build-1', revision: 1,
  outcome: 'committed', resolutionSource: 'server-rules',
  redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
};

it('replays a committed build receipt and audit written by the previous release without writing', async () => {
  mock.receipts[receiptPath] = previousReleaseCommitted;
  mock.audits[auditPath] = previousReleaseAudit;
  await expect(buildFighter.run(request(base))).resolves.toEqual(previousReleaseCommitted.result);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a stale build receipt written by the previous release without an audit', async () => {
  const stalePath = 'sessions/s1/commandReceipts/build-stale';
  const stale = {
    status: 'stale', sessionId: 's1', requestId: 'build-stale', wingId: 'fighter-wing-alpha', count: 3,
    fighterWingRevision: 0, materials: 2, capacity: 4, currentRevision: 0, ...previousReleaseEnvelope,
    revision: 0, idempotencyKey: 'build-stale', auditId: 'fighter-build-build-stale',
  };
  mock.receipts[stalePath] = {
    fingerprint: { ...previousReleaseCommitted.fingerprint, requestId: 'build-stale', expectedRevision: 2 },
    result: stale, createdAt: 'server-time',
  };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-stale', expectedRevision: 2 })))
    .resolves.toEqual(stale);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.audits).toEqual({});
});

it('refuses to replay a stored build receipt whose lifecycle phase is not a real phase', async () => {
  const stalePath = 'sessions/s1/commandReceipts/build-stale';
  const fingerprint = { ...previousReleaseCommitted.fingerprint, requestId: 'build-stale', expectedRevision: 2 };
  const stale = {
    status: 'stale', sessionId: 's1', requestId: 'build-stale', wingId: 'fighter-wing-alpha', count: 3,
    fighterWingRevision: 0, materials: 2, capacity: 4, currentRevision: 0, ...previousReleaseEnvelope,
    revision: 0, idempotencyKey: 'build-stale', auditId: 'fighter-build-build-stale',
  };
  for (const phase of ['not-a-phase', undefined]) {
    mock.receipts[stalePath] = { fingerprint, result: { ...stale, phase }, createdAt: 'server-time' };
    await expect(buildFighter.run(request({ ...base, requestId: 'build-stale', expectedRevision: 2 })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
  }
  mock.receipts[receiptPath] = {
    ...previousReleaseCommitted, result: { ...previousReleaseCommitted.result, phase: 'not-a-phase' },
  };
  await expect(buildFighter.run(request(base))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('keeps fighter construction\'s own wording for the shared hold and console-holder denials', async () => {
  mock.attack = { status: 'declared', airspaceLocked: true, turn: 1, attackId: 'attack-1' };
  await expect(buildFighter.run(request({ ...base, requestId: 'build-held' }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: 'Replacement fighters cannot be built while a Wolf attack is active.',
    details: { commandError: 'invalid-phase', admissionDenial: 'wolf-attack-hold' },
  });

  mock.attack = undefined;
  mock.activeRole = 'admiral';
  await expect(buildFighter.run(request({ ...base, requestId: 'build-admiral' }))).rejects.toMatchObject({
    code: 'permission-denied',
    message: 'An active Wing Commander console is required.',
    details: { commandError: 'unauthorized', admissionDenial: 'not-console-holder' },
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses a GM record holding the Wing Commander console whose GM instance has expired, despite a leftover AEGIS grant', async () => {
  mock.role = 'gm';
  mock.activeRole = 'wing-commander';
  const baseGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/gmInstances/')) {
      return { ...snapshot({ uid: mock.owner, connected: true, lastSeenAt: new Date(Date.now() - 24 * 60 * 60 * 1000) }), id: 'gm-1' };
    }
    return baseGet(path);
  });
  await expect(buildFighter.run(request({ ...base, requestId: 'build-expired-gm', instanceId: 'gm-1' })))
    .rejects.toMatchObject({ code: 'permission-denied', message: 'Active GM instance required.' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a fighter build receipt as release 0.5.86 stored it', async () => {
  // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
  const reply = {
    status: 'committed', sessionId: 's1', requestId: 'build-0586', wingId: 'fighter-wing-alpha', count: 4,
    fighterWingRevision: 1, materials: 1, capacity: 4, actorUid: 'u1', actorRoleId: 'wing-commander',
    vesselId: 'aegis', turn: 1, phase: 'active', revision: 1, idempotencyKey: 'build-0586',
    auditId: 'fighter-build-build-0586',
  };
  const path0586 = (collection: string) => `sessions/s1/${collection}/build-0586`;
  const release0586 = {
    reply,
    replayReply: reply,
    documents: {
      [path0586('actionAudits')]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: 'wing-commander',
        action: 'fighter-construction', phase: 'active', requestId: 'build-0586', revision: 1,
        outcome: 'committed', resolutionSource: 'server-rules',
        redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
      },
      [path0586('actionAuditDetails')]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'fighter-construction', requestId: 'build-0586',
        revision: 1, resolutionSource: 'server-rules', audience: 'facilitator',
        choice: { shipId: 'aegis', wingId: 'fighter-wing-alpha' }, result: reply,
        redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
      },
      [path0586('commandReceipts')]: {
        fingerprint: {
          action: 'fighter-build', sessionId: 's1', requestId: 'build-0586', actorUid: 'u1', instanceId: null,
          expectedRevision: 0, payload: { shipId: 'aegis', wingId: 'fighter-wing-alpha' },
        },
        result: reply,
        createdAt: 'server-time',
      },
    } as Record<string, Record<string, unknown>>,
  };
  const command = request({ ...base, requestId: 'build-0586' });

  // Built now, the commit writes exactly the audit, facilitator detail and receipt 0.5.86 wrote.
  await expect(buildFighter.run(command)).resolves.toEqual(release0586.reply);
  expect(Object.fromEntries(mock.set.mock.calls)).toEqual(release0586.documents);

  // The session as 0.5.86's build left it, holding 0.5.86's own receipt and audit.
  mock.session = {
    ...mock.session,
    fighterWingCounts: { 'fighter-wing-alpha': { count: 4, revision: 1 }, 'fighter-wing-bravo': { count: 4, revision: 0 } },
    shipResources: { aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 } },
    vesselActionRevisions: { aegis: 1 },
  };
  mock.receipts = { [path0586('commandReceipts')]: structuredClone(release0586.documents[path0586('commandReceipts')]!) };
  mock.audits = { [path0586('actionAudits')]: structuredClone(release0586.documents[path0586('actionAudits')]!) };
  mock.set.mockClear(); mock.update.mockClear();
  await expect(buildFighter.run(command)).resolves.toEqual(release0586.replayReply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('backfills a fighter build receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/build-1';
  await buildFighter.run(request(base));
  const committedDetail = mock.set.mock.calls.find(([path]) => path === detailPath)?.[1];
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'build-1' });
  // The receipt and audit as a release before the build kept its detail left them; no detail is stored.
  mock.receipts[receiptPath] = storedReceipt();
  const details = new Map<string, unknown>();
  const baseGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (!path.includes('/actionAuditDetails/')) return baseGet(path);
    const fields = details.get(path) as Record<string, unknown> | undefined;
    return { exists: fields !== undefined, data: () => fields, get: (key: string) => fields?.[key] };
  });
  mock.set.mockClear(); mock.update.mockClear();
  mock.set.mockImplementation((path: string, fields: Record<string, unknown>) => { details.set(path, fields); });

  await buildFighter.run(request(base));
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set.mock.calls).toEqual([[detailPath, committedDetail]]);
  mock.set.mockClear();
  await buildFighter.run(request(base));
  expect(mock.set).not.toHaveBeenCalled();
});

// #679: a player's fighter build is a Team action. The stored airspace stays
// restricted after the Team deadline until something lifts it, so the server clock
// closes the build; a facilitator build keeps its timing.
it('refuses a player fighter build after the Team deadline without writing, and keeps the facilitator build (#679)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:07:00.000Z'));
  try {
    mock.session.turnPhase = {
      turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    };
    await expect(buildFighter.run(request({ ...base, requestId: 'build-late' }))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'Maintenance is only available during Team Phase.',
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();

    mock.role = 'gm';
    mock.activeRole = undefined;
    await expect(buildFighter.run(request({ ...base, requestId: 'build-late-gm', instanceId: 'gm-1' })))
      .resolves.toMatchObject({ status: 'committed', count: 4 });
  } finally {
    vi.useRealTimers();
  }
});
