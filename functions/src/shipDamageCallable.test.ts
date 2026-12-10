import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), set: vi.fn(), delete: vi.fn(), role: 'gm', owner: 'u1', connected: true,
  grantShip: 'aegis',
  phase: 'active',
  activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara'] as string[],
  vesselActionRevisions: {} as Record<string, number>,
  currentTurn: 1,
  damage: {} as Record<string, unknown>, survivors: {} as Record<string, number>, retry: false,
  shuttleDockings: [] as Array<{ shuttleId: string; shipId: string; dockedAt: string }>,
  shuttleControl: {} as Record<string, unknown>, retainedShuttles: {} as Record<string, unknown>,
  players: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  sessionFields: {} as Record<string, unknown>,
  fleetGroups: [] as Array<Record<string, unknown>>,
  /** `serverState/candidates` and `serverState/nebulaJumps`, keyed by document id; absent when unset. */
  routeRecords: {} as Record<string, Record<string, unknown>>,
  randomInt: vi.fn(() => 3_100_000_000), randomUUID: vi.fn(() => 'damage-event'),
}));
vi.mock('node:crypto', async (importOriginal) => ({
  ...await importOriginal(), randomInt: mock.randomInt, randomUUID: mock.randomUUID,
}));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: async (callback: (tx: unknown) => unknown) => {
      const tx = { get: mock.get, update: mock.update, set: mock.set, delete: mock.delete };
      if (mock.retry) await callback(tx);
      return callback(tx);
    },
  }),
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import { addShipDamage } from './index';
import { ROLE_OWNED_CRAFT_CATALOG } from './craftOwnership';
import { SHIP_DAMAGE_DECKS } from './shipDamage';

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data: data.requestId === undefined ? { ...data, requestId: 'test-damage' } : data, auth: { uid } } as CallableRequest<{
    sessionId: string; shipId: string; instanceId: string;
  }>;
}

beforeEach(() => {
  mock.role = 'gm';
  mock.owner = 'u1';
  mock.grantShip = 'aegis';
  mock.phase = 'active';
  mock.activeVesselIds = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara'];
  mock.vesselActionRevisions = {};
  mock.currentTurn = 1;
  mock.connected = true;
  mock.damage = {};
  mock.survivors = {};
  mock.shuttleDockings = [];
  mock.shuttleControl = {};
  mock.retainedShuttles = {};
  mock.players = [];
  mock.sessionFields = {};
  mock.fleetGroups = [];
  mock.routeRecords = {};
  mock.retry = false;
  mock.randomInt.mockReset();
  mock.randomInt.mockReturnValue(3_100_000_000);
  mock.randomUUID.mockReset();
  mock.randomUUID.mockReturnValue('damage-event');
  mock.update.mockReset();
  mock.set.mockReset();
  mock.delete.mockReset();
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/actionAudits/')) return { exists: false, get: () => undefined };
    if (path.includes('/commandReceipts/')) return { exists: false, get: () => undefined };
    if (path === 'sessions/s1/serverState/candidates' || path === 'sessions/s1/serverState/nebulaJumps') {
      const fields = mock.routeRecords[path.split('/').at(-1)!];
      return { exists: fields !== undefined, get: (key: string) => fields?.[key], data: () => fields };
    }
    if (path === 'sessions/s1/fleetGroups') return {
      docs: mock.fleetGroups.map((fields) => ({ id: fields.id, exists: true, data: () => fields,
        get: (key: string) => fields[key] })),
    };
    if (path === 'sessions/s1/players') return {
      exists: true,
      docs: mock.players.map(({ id, fields }) => ({
        id, exists: true, get: (key: string) => fields[key],
      })),
    };
    if (path.includes('/private/shipConsoleWriteGrant')) {
      const instanceId = path.split('/').at(-3) ?? '';
      const fields = {
        type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId,
        uid: mock.owner, shipId: mock.grantShip, grantedAt: new Date().toISOString(),
      } as Record<string, unknown>;
      return { exists: true, get: (key: string) => fields[key] };
    }
    const configuredPlayer = mock.players.find(({ id }) => id === path.split('/').at(-1));
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected, ...configuredPlayer?.fields }
      : path.includes('/gmInstances/')
        ? { uid: mock.owner, connected: true, lastSeenAt: new Date(), shipConsoleWriteGrant: { shipId: mock.grantShip, grantedAt: new Date().toISOString() } }
        : {
          activeVesselIds: mock.activeVesselIds,
          currentTurn: mock.currentTurn,
          phase: mock.phase,
          vesselActionRevisions: mock.vesselActionRevisions,
          shipDamage: mock.damage,
          shipSurvivors: mock.survivors,
          shuttleDockings: mock.shuttleDockings,
          shuttleControl: mock.shuttleControl,
          retainedShuttles: mock.retainedShuttles,
          ...mock.sessionFields,
        };
    return { exists: true, get: (key: string) => fields[key] };
  });
});

const data = { sessionId: 's1', shipId: 'aegis', instanceId: 'bridge' };

/** A new damage command carries the console's current vessel revision, as the client sends it. */
function damageRequest(fields: Record<string, unknown>, uid?: string) {
  const revision = (mock.vesselActionRevisions as Record<string, number>)[String(fields.shipId)] ?? 0;
  return request({ expectedRevision: revision, ...fields }, uid);
}

function snapshot(fields: Record<string, unknown> = {}, exists = true) {
  return { exists, get: (key: string) => fields[key], data: () => fields };
}

it('draws the printed Capybara Scrap Refinery card through the GM transaction', async () => {
  mock.grantShip = 'capybara';
  mock.randomInt.mockReturnValue(0xffff_ffff);

  await expect(addShipDamage.run(damageRequest({ ...data, shipId: 'capybara' })))
    .resolves.toMatchObject({
      card: { card: '7♠', systemId: 'scrap-refinery' },
      destroyed: false,
    });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipDamage.capybara': { damagedSystemIds: ['scrap-refinery'], destroyed: false },
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/damageDraws/damage-test-damage',
    expect.objectContaining({ shipId: 'capybara', card: '7♠', systemId: 'scrap-refinery' }));
});

it('does not write a Capybara result when its damage deck is exhausted', async () => {
  mock.grantShip = 'capybara';
  mock.damage = {
    capybara: {
      damagedSystemIds: SHIP_DAMAGE_DECKS.capybara!.map(({ systemId }) => systemId),
      destroyed: false,
    },
  };

  await expect(addShipDamage.run(damageRequest({ ...data, shipId: 'capybara' })))
    .rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringContaining('facilitator ruling required'),
      details: { commandError: 'conflict', reason: 'capybara-damage-deck-exhausted' },
    });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
});

const aegisHullCases = [
  {
    name: 'recycles 6♥ while another damage card remains',
    damagedSystemIds: [
      'fighter-bay-alpha', 'fighter-bay-bravo', 'command-and-control',
      'missile-launchers', 'point-defence-lasers', 'storage', 'jump-drive',
      'construction-bay', 'shuttle-bay-zeta', 'shuttle-bay-omega',
    ],
    card: '6♥',
    systemId: 'armoured-hull-i',
    systemName: 'Armoured Hull I',
    recycled: true,
  },
  {
    name: 'keeps the final 7♥ out when it would empty the deck',
    damagedSystemIds: [
      'fighter-bay-alpha', 'fighter-bay-bravo', 'command-and-control',
      'missile-launchers', 'point-defence-lasers', 'armoured-hull-i',
      'storage', 'jump-drive', 'reactor', 'construction-bay',
      'shuttle-bay-zeta', 'shuttle-bay-omega',
    ],
    card: '7♥',
    systemId: 'armoured-hull-ii',
    systemName: 'Armoured Hull II',
    recycled: false,
  },
] as const;

it.each(aegisHullCases)('production path $name without survivor loss', async ({ damagedSystemIds, card, systemId, systemName, recycled }) => {
  mock.damage = { aegis: { damagedSystemIds, destroyed: false } };
  mock.randomInt.mockReturnValue(0);

  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({
    card: { card, systemId, systemName },
    recycled,
    destroyed: false,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipDamage.aegis': {
      damagedSystemIds: recycled ? damagedSystemIds : [...damagedSystemIds, systemId],
      destroyed: false,
    },
    'shipSurvivors.aegis': 2500,
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/damageDraws/damage-test-damage', expect.objectContaining({
    type: 'ship-damage', shipId: 'aegis', card, systemId, systemName, recycled,
  }));
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/pressLog/'))).toBe(false);
});

it('does not reroll or fork the audit when a recycled hull transaction retries', async () => {
  mock.damage = {
    aegis: {
      damagedSystemIds: [
        'fighter-bay-alpha', 'fighter-bay-bravo', 'command-and-control',
        'missile-launchers', 'point-defence-lasers', 'storage', 'jump-drive',
        'construction-bay', 'shuttle-bay-zeta', 'shuttle-bay-omega',
      ],
      destroyed: false,
    },
  };
  mock.retry = true;
  mock.randomInt.mockReturnValueOnce(0).mockReturnValue(12);

  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({
    card: { card: '6♥', systemId: 'armoured-hull-i', systemName: 'Armoured Hull I' },
    recycled: true, destroyed: false,
  });
  expect(mock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.randomUUID).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledTimes(8);
  const detailCalls = mock.set.mock.calls.filter(([path]) => String(path).includes('/actionAuditDetails/'));
  expect(detailCalls).toHaveLength(2);
  expect(detailCalls[0]).toEqual(detailCalls[1]);
  const eventCalls = mock.set.mock.calls.filter(([path]) => String(path).includes('/damageDraws/'));
  expect(eventCalls).toHaveLength(2);
  expect(eventCalls[0]).toEqual(['sessions/s1/damageDraws/damage-test-damage',
    expect.objectContaining({
      type: 'ship-damage', card: '6♥', systemId: 'armoured-hull-i', systemName: 'Armoured Hull I', recycled: true,
    })]);
  expect(eventCalls[1]).toEqual(['sessions/s1/damageDraws/damage-test-damage',
    expect.objectContaining({
      type: 'ship-damage', card: '6♥', systemId: 'armoured-hull-i', systemName: 'Armoured Hull I', recycled: true,
    })]);
});

it('draws and persists one AEGIS damage card atomically in the shared draw log', async () => {
  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' },
    destroyed: false,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipDamage.aegis': { damagedSystemIds: ['reactor'], destroyed: false },
    updatedAt: 'server-time',
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/damageDraws/damage-test-damage', expect.objectContaining({
    type: 'ship-damage', shipId: 'aegis', card: '10♥', systemId: 'reactor',
  }));
});

it('writes a metadata-only server-random audit with a committed damage draw', async () => {
  const requestId = 'damage-audit-1';
  mock.players = [{ id: 'u1', fields: { role: 'gm', connected: true, activeConsoleRoleId: 'admiral' } }];

  await addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 0 }));

  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/actionAudits/${requestId}`, {
    schemaVersion: 1,
    sessionId: 's1',
    actorUid: 'u1',
    actorRoleId: 'admiral',
    action: 'ship-damage',
    phase: 'active',
    requestId,
    revision: 1,
    outcome: 'committed',
    resolutionSource: 'server-random',
    redactionPolicy: 'action-audit-metadata-only-v1',
    createdAt: 'server-time',
  });
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/damageDraws/damage-${requestId}`, expect.objectContaining({
    type: 'ship-damage', shipId: 'aegis', card: '10♥', systemId: 'reactor',
  }));
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/commandReceipts/${requestId}`, expect.objectContaining({
    result: expect.objectContaining({ idempotencyKey: requestId, revision: 0 }),
  }));
  const audit = mock.set.mock.calls.find(([path]) => path === `sessions/s1/actionAudits/${requestId}`)?.[1] as Record<string, unknown>;
  expect(audit).not.toHaveProperty('shipId');
  expect(audit).not.toHaveProperty('card');
  expect(audit).not.toHaveProperty('systemId');
  expect(audit).not.toHaveProperty('result');
});

it('backfills a committed card receipt without rerolling or reapplying damage', async () => {
  const requestId = 'damage-replay-backfill';
  const fingerprint = {
    action: 'add-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: 0, payload: { shipId: 'aegis' },
  };
  const result = {
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false,
    destroyed: false, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 0, idempotencyKey: requestId, auditId: `add-damage-${requestId}`,
  };
  const previous = mock.get.getMockImplementation()!;
  mock.phase = 'closed';
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot({}, false);
    return previous(path);
  });

  await expect(addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 0 }))).resolves.toEqual(result);

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledTimes(1);
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/actionAudits/${requestId}`, expect.objectContaining({
    sessionId: 's1', actorUid: 'u1', action: 'ship-damage', phase: 'active',
    requestId, revision: 1, outcome: 'committed', resolutionSource: 'server-random',
    redactionPolicy: 'action-audit-metadata-only-v1',
  }));
});

it('replays an exact committed audit and original damage reply after a phase change', async () => {
  const requestId = 'damage-replay-exact';
  const fingerprint = {
    action: 'add-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: 0, payload: { shipId: 'aegis' },
  };
  const result = {
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false,
    destroyed: false, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 0, idempotencyKey: requestId, auditId: `add-damage-${requestId}`,
  };
  const audit = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
    action: 'ship-damage', phase: 'active', requestId, revision: 1,
    outcome: 'committed', resolutionSource: 'server-random',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'original-server-time',
  };
  const previous = mock.get.getMockImplementation()!;
  mock.phase = 'closed';
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot(audit);
    return previous(path);
  });

  await expect(addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 0 }))).resolves.toEqual(result);

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
});

it('fails closed when the bound damage receipt has a mismatched standardized audit', async () => {
  const requestId = 'damage-replay-mismatch';
  const fingerprint = {
    action: 'add-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: 0, payload: { shipId: 'aegis' },
  };
  const result = {
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false,
    destroyed: false, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 0, idempotencyKey: requestId, auditId: `add-damage-${requestId}`,
  };
  const previous = mock.get.getMockImplementation()!;
  mock.phase = 'closed';
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot({
      schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
      action: 'repair-damage', phase: 'active', requestId, revision: 1,
      outcome: 'committed', resolutionSource: 'facilitator',
      redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
    });
    return previous(path);
  });

  await expect(addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 0 })))
    .rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'conflict' } });
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('fails closed on an orphaned ship damage audit before randomness or mutation', async () => {
  const requestId = 'damage-orphan-audit';
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot({ action: 'ship-damage' });
    return previous(path);
  });

  await expect(addShipDamage.run(damageRequest({ ...data, requestId })))
    .rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'conflict' } });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a new ship damage command without the console revision before randomness or mutation', async () => {
  await expect(addShipDamage.run(request({ ...data, requestId: 'damage-no-revision' })))
    .rejects.toMatchObject({ code: 'invalid-argument', details: { commandError: 'malformed-input' } });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('still replays an exact committed damage receipt that was bound without a revision', async () => {
  const requestId = 'damage-legacy-unrevisioned';
  const fingerprint = {
    action: 'add-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: null, payload: { shipId: 'aegis' },
  };
  const result = {
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false,
    destroyed: false, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 0, idempotencyKey: requestId, auditId: `add-damage-${requestId}`,
  };
  const audit = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
    action: 'ship-damage', phase: 'active', requestId, revision: 1,
    outcome: 'committed', resolutionSource: 'server-random',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'original-server-time',
  };
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot(audit);
    return previous(path);
  });

  await expect(addShipDamage.run(request({ ...data, requestId }))).resolves.toEqual(result);

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not write an audit for a stale ship damage receipt', async () => {
  mock.vesselActionRevisions = { aegis: 4 };

  await expect(addShipDamage.run(damageRequest({ ...data, requestId: 'damage-stale', expectedRevision: 3 })))
    .resolves.toMatchObject({ status: 'stale', currentRevision: 4 });

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/commandReceipts/damage-stale', expect.objectContaining({
    result: expect.objectContaining({ status: 'stale', revision: 4 }),
  }));
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/actionAudits/'))).toBe(false);
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/pressLog/'))).toBe(false);
});

it('ignores a forged damage card and replays the server-drawn card through a forged retry', async () => {
  const requestId = 'damage-forged-card';
  const forged = {
    card: { card: 'A♥', systemId: 'fighter-bay-alpha', systemName: 'Fighter Bay Alpha' },
    systemId: 'fighter-bay-alpha', cardIndex: 0, drawEntropy: 0, entropy: 0,
    recycled: true, destroyed: true,
  };
  const committed = await addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 0, ...forged }));
  expect(committed).toMatchObject({
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false, destroyed: false,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipDamage.aegis': { damagedSystemIds: ['reactor'], destroyed: false },
  }));
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/damageDraws/damage-${requestId}`, expect.objectContaining({
    shipId: 'aegis', card: '10♥', systemId: 'reactor',
  }));
  expect(mock.randomInt).toHaveBeenCalledOnce();

  const stored = (path: string) => mock.set.mock.calls.find(([target]) => target === path)?.[1] as Record<string, unknown>;
  const receipt = stored(`sessions/s1/commandReceipts/${requestId}`);
  const audit = stored(`sessions/s1/actionAudits/${requestId}`);
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot(receipt);
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot(audit);
    return previous(path);
  });
  mock.update.mockClear(); mock.set.mockClear(); mock.delete.mockClear(); mock.randomInt.mockClear();
  mock.randomInt.mockReturnValue(0);

  await expect(addShipDamage.run(damageRequest({
    ...data, requestId, expectedRevision: 0, ...forged,
    card: { card: '3♥', systemId: 'command-and-control', systemName: 'Command and Control' },
  }))).resolves.toEqual(committed);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
});

it('does not reroll the card or event identity when Firestore retries the transaction', async () => {
  mock.retry = true;
  mock.randomInt.mockReturnValueOnce(3_100_000_000).mockReturnValue(0);

  await addShipDamage.run(damageRequest(data));

  expect(mock.randomInt).toHaveBeenCalledTimes(1);
  expect(mock.randomUUID).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledTimes(10);
  const detailCalls = mock.set.mock.calls.filter(([path]) => String(path).includes('/actionAuditDetails/'));
  expect(detailCalls).toHaveLength(2);
  expect(detailCalls[0]).toEqual(detailCalls[1]);
  const eventCalls = mock.set.mock.calls.filter(([path]) => String(path).includes('/damageDraws/'));
  expect(eventCalls).toHaveLength(2);
  expect(eventCalls[0]).toEqual(['sessions/s1/damageDraws/damage-test-damage',
    expect.objectContaining({ card: '10♥', systemId: 'reactor' })]);
  expect(eventCalls[1]).toEqual(['sessions/s1/damageDraws/damage-test-damage',
    expect.objectContaining({ card: '10♥', systemId: 'reactor' })]);
  const pressCalls = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressCalls).toHaveLength(2);
  expect(pressCalls[0]).toEqual(pressCalls[1]);
});

it.each(['player', 'observer'])('denies %s even with a forged GM instance', async (role) => {
  mock.role = role;
  await expect(addShipDamage.run(damageRequest(data))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('denies another GM instance and ships without a damage deck', async () => {
  mock.owner = 'someone-else';
  await expect(addShipDamage.run(damageRequest(data))).rejects.toMatchObject({ code: 'permission-denied' });

  mock.owner = 'u1';
  await expect(addShipDamage.run(damageRequest({ ...data, shipId: 'unknown' })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
});

it.each(ROLE_OWNED_CRAFT_CATALOG.filter((craft) => craft.kind === 'shuttle').map((craft) => craft.id))(
  'rejects the registered shuttle %s before randomness or a transaction write',
  async (shuttleId) => {
    await expect(addShipDamage.run(damageRequest({ ...data, shipId: shuttleId })))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.delete).not.toHaveBeenCalled();
  },
);

it.each([
  ['aegis', 3100], ['dione', 16000], ['icebreaker', 10100],
  ['shepherd', 8000], ['quellon', 6510], ['refinery-124', 5000],
] as const)('exposes only the printed pod capacity when %s is destroyed', async (shipId, podCapacity) => {
  mock.grantShip = shipId;
  mock.survivors = { [shipId]: 1000 };
  mock.damage = {
    [shipId]: { damagedSystemIds: SHIP_DAMAGE_DECKS[shipId]!.map(card => card.systemId), destroyed: false },
  };
  await expect(addShipDamage.run(damageRequest({ ...data, shipId }))).resolves.toMatchObject({
    destroyed: true, actorUid: 'u1', vesselId: shipId, idempotencyKey: 'test-damage', revision: 1,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    [`shipDamage.${shipId}`]: expect.objectContaining({ destroyed: true }),
    [`shipSurvivors.${shipId}`]: 1000,
  }));
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/damageDraws/damage-destroyed-${shipId}`, expect.objectContaining({
    type: 'ship-destroyed', shipId, podCapacity,
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/actionAudits/test-damage', expect.objectContaining({
    action: 'ship-damage', phase: 'active', revision: 1,
    resolutionSource: 'server-random', redactionPolicy: 'action-audit-metadata-only-v1',
  }));
  for (const [, update] of mock.update.mock.calls) {
    expect(Object.keys(update).some(key => /shipResources|shuttleCargo|shuttleFuelled/i.test(key)))
      .toBe(false);
  }
});

it('retains holder-owned shuttles and removes their destroyed AEGIS dock atomically', async () => {
  mock.damage = {
    aegis: {
      damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId),
      destroyed: false,
    },
  };
  mock.shuttleDockings = [
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' },
  ];
  mock.shuttleControl = {
    starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing',
      holderUid: 'holder', revision: 2,
    },
    pallas: {
      shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo',
      holderUid: 'xo', revision: 0,
    },
    philia: {
      shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'engineer',
      holderUid: 'engineer', revision: 0,
    },
  };
  mock.players = [
    { id: 'wing', fields: { role: 'player', connected: false, assignedRoleId: 'wing-commander' } },
    { id: 'holder', fields: { role: 'player', connected: true, assignedRoleId: 'admiral' } },
    { id: 'xo', fields: { role: 'player', connected: true, assignedRoleId: 'executive-officer' } },
    { id: 'engineer', fields: { role: 'player', connected: true, assignedRoleId: 'dione-engineer' } },
  ];

  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    shuttleDockings: [
      { shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' },
    ],
    shuttleControl: mock.shuttleControl,
    retainedShuttles: {
      starlight: expect.objectContaining({
        status: 'retained', shuttleId: 'starlight', holderUid: 'holder',
        destroyedHostShipId: 'aegis', controlRevision: 2,
      }),
      pallas: expect.objectContaining({
        status: 'retained', shuttleId: 'pallas', holderUid: 'xo',
        destroyedHostShipId: 'aegis', controlRevision: 0,
      }),
    },
  }));
  expect(mock.delete.mock.calls.map(([path]) => path).sort()).toEqual([
    'sessions/s1/shuttleDepartures/pallas',
    'sessions/s1/shuttleDepartures/starlight',
    'sessions/s1/shuttleTransitChains/pallas',
    'sessions/s1/shuttleTransitChains/starlight',
  ]);
});

it.each([
  ['forged printed owner', { ownerRoleId: 'executive-officer', ownerUid: 'xo', holderUid: 'holder' }],
  ['ghost holder', { ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'ghost' }],
] as const)('rejects %s before any destruction write', async (_name, custody) => {
  mock.damage = {
    aegis: {
      damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId),
      destroyed: false,
    },
  };
  mock.shuttleDockings = [
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
  ];
  mock.shuttleControl = {
    starlight: {
      shuttleId: 'starlight', revision: 1, ...custody,
    },
  };
  mock.players = [
    { id: 'wing', fields: { role: 'player', connected: false, assignedRoleId: 'wing-commander' } },
    { id: 'holder', fields: { role: 'player', connected: false, assignedRoleId: 'admiral' } },
    { id: 'xo', fields: { role: 'player', connected: true, assignedRoleId: 'executive-officer' } },
  ];

  await expect(addShipDamage.run(damageRequest(data))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'conflict' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
});

// #611: the facilitator's damage draw handles craft the #596 Wolf-attack rule
// handles: an unheld craft parks on the nearest living ship of the destroyed
// ship's fleet group, and an orphaned craft stays with its rostered holder.
it('#611 destroys Dione carrying the SNN Press shuttle nobody holds and parks it on its fleet group', async () => {
  mock.grantShip = 'dione';
  mock.damage = {
    dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(card => card.systemId), destroyed: false },
  };
  // An 18-player roster without the optional Press Officer: nobody holds the Press shuttle.
  mock.shuttleDockings = [
    { shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' },
    { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' },
  ];
  mock.shuttleControl = {
    pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo', holderUid: 'xo', revision: 0 },
  };
  mock.players = [
    { id: 'xo', fields: { role: 'player', connected: true, assignedRoleId: 'executive-officer' } },
  ];
  mock.sessionFields = {
    shuttleVisitLog: [
      { id: 'initial-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: 'SESSION START' },
      { id: 'initial-snn', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked', occurredAt: 'SESSION START' },
    ],
  };
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'] }];

  await expect(addShipDamage.run(damageRequest({ ...data, shipId: 'dione' })))
    .resolves.toMatchObject({ destroyed: true });

  const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
  expect(session).toMatchObject({ 'shipDamage.dione': expect.objectContaining({ destroyed: true }) });
  expect(session.shuttleDockings).toEqual([
    { shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' },
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' }),
  ]);
  expect(session.shuttleControl).not.toHaveProperty('snn-press-shuttle');
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('snn-press-shuttle');
  expect((session.shuttleVisitLog as Array<Record<string, unknown>>)
    .filter(({ shuttleId }) => shuttleId === 'snn-press-shuttle')
    .map(({ action, shipId }) => [action, shipId])).toEqual([['docked', 'dione'], ['departed', 'dione'], ['docked', 'aegis']]);
  // Every member can read damage draws, so where an unheld craft went (foreign
  // fleet composition) is recorded only in the facilitator-only Shuttle control audit.
  const draw = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/damageDraws/damage-destroyed-dione')?.[1];
  expect(draw).toMatchObject({ type: 'ship-destroyed', shipId: 'dione' });
  expect(draw).not.toHaveProperty('unheldCraftAtDestroyedHosts');
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/shuttleControlAudit/unheld.damage-destroyed-dione', expect.objectContaining({
    type: 'unheld-craft-at-destroyed-host', shipId: 'dione', eventId: 'damage-destroyed-dione',
    unheldCraftAtDestroyedHosts: {
      parked: [expect.objectContaining({ shuttleId: 'snn-press-shuttle', fromShipId: 'dione', hostShipId: 'aegis' })],
      lost: [],
    },
  }));
});

// b2srvfix finding 7: a ship that has left play (here, crossed the Ring to New
// Eden) is no host for a craft parked off a wreck.
it('does not park an unheld craft on a ship of the group that has left play, so it is lost with the wreck (#630)', async () => {
  mock.grantShip = 'dione';
  mock.damage = {
    dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(card => card.systemId), destroyed: false },
  };
  mock.shuttleDockings = [{ shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' }];
  mock.shuttleControl = {};
  mock.players = [];
  mock.sessionFields = { shipActionClosures: { aegis: { reason: 'reached-new-eden', cycle: 1, via: 'ring' } } };
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'] }];

  await expect(addShipDamage.run(damageRequest({ ...data, shipId: 'dione' })))
    .resolves.toMatchObject({ destroyed: true });

  const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
  // #630: with no living legal host in its group the craft is lost with the ship, never left docked at the wreck.
  expect(session.shuttleDockings).toEqual([]);
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/shuttleControlAudit/unheld.damage-destroyed-dione', expect.objectContaining({
    unheldCraftAtDestroyedHosts: { parked: [], lost: ['snn-press-shuttle'] },
  }));
});

it('#611 keeps an orphaned craft with its rostered holder when its owner has left', async () => {
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId), destroyed: false },
  };
  mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }];
  mock.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'holder', revision: 2 },
  };
  mock.players = [
    // The Wing Commander was removed from the session after handing the Starlight over.
    { id: 'wing', fields: { role: 'player', connected: false, assignedRoleId: 'wing-commander', kickedAt: '2026-12-01T10:00:00.000Z' } },
    { id: 'holder', fields: { role: 'player', connected: true, assignedRoleId: 'admiral' } },
  ];

  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    shuttleDockings: [],
    retainedShuttles: {
      starlight: expect.objectContaining({
        status: 'retained', shuttleId: 'starlight', holderUid: 'holder', destroyedHostShipId: 'aegis', controlRevision: 2,
      }),
    },
  }));
});

it('#611 parks a craft whose holder has left the session, as the Wolf attack does', async () => {
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId), destroyed: false },
  };
  mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }];
  mock.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'wing', revision: 1 },
  };
  mock.players = [
    { id: 'wing', fields: { role: 'player', connected: false, assignedRoleId: 'wing-commander', kickedAt: '2026-12-01T10:00:00.000Z' } },
  ];
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'shepherd'] }];

  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });

  const session = mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;
  expect(session.shuttleDockings).toEqual([expect.objectContaining({ shuttleId: 'starlight', shipId: 'shepherd' })]);
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('starlight');
});

it('#611 tells the facilitator which craft blocks a destruction and how to clear it', async () => {
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId), destroyed: false },
  };
  mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }];
  // A holder uid with no player record at all is not a departure; it fails closed.
  mock.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'ghost', revision: 1 },
  };
  mock.players = [
    { id: 'wing', fields: { role: 'player', connected: true, assignedRoleId: 'wing-commander' } },
  ];

  const refusal = addShipDamage.run(damageRequest(data));
  await expect(refusal).rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'conflict' } });
  await expect(refusal).rejects.toThrow(/Starlight/);
  await expect(refusal).rejects.toThrow(/facilitator use Hand off control/);
  expect(mock.update).not.toHaveBeenCalled();
});

// b2fix4 finding 7: facilitator damage runs in Team Phase too, where the
// facilitator's handoff is refused unless a Wolf attack hold stands, so the
// refusal names the phase in which its remedy is available.
it('tells the facilitator the custody fix is made in the Coordination Phase', async () => {
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId), destroyed: false },
  };
  mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }];
  mock.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'ghost', revision: 1 },
  };
  mock.players = [
    { id: 'wing', fields: { role: 'player', connected: true, assignedRoleId: 'wing-commander' } },
  ];

  await expect(addShipDamage.run(damageRequest(data)))
    .rejects.toThrow(/In the Coordination Phase, have the facilitator use Hand off control in Shuttle control/);
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not advance or emit another catastrophe when a destroyed ship is drawn again', async () => {
  mock.damage = {
    aegis: {
      damagedSystemIds: [
        'fighter-bay-alpha', 'fighter-bay-bravo', 'command-and-control',
        'missile-launchers', 'point-defence-lasers', 'armoured-hull-i',
        'armoured-hull-ii', 'storage', 'jump-drive', 'reactor',
        'construction-bay', 'shuttle-bay-zeta', 'shuttle-bay-omega',
      ],
      destroyed: true,
    },
  };
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/actionAudits/')) return { exists: false, get: () => undefined };
    if (path.includes('/commandReceipts/')) return { exists: false, get: () => undefined };
    if (path.includes('/damageDraws/')) return { exists: true, get: () => undefined };
    if (path.includes('/private/shipConsoleWriteGrant')) {
      const instanceId = path.split('/').at(-3) ?? '';
      const fields = {
        type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId,
        uid: mock.owner, shipId: mock.grantShip, grantedAt: new Date().toISOString(),
      } as Record<string, unknown>;
      return { exists: true, get: (key: string) => fields[key] };
    }
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected }
      : path.includes('/gmInstances/')
        ? { uid: mock.owner, connected: true, lastSeenAt: new Date(), shipConsoleWriteGrant: { shipId: mock.grantShip, grantedAt: new Date().toISOString() } }
        : {
          activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara'],
          shipDamage: mock.damage,
        };
    return { exists: true, get: (key: string) => fields[key] };
  });

  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true, revision: 0 });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledTimes(1);
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/commandReceipts/test-damage', expect.objectContaining({
    result: expect.objectContaining({ destroyed: true, revision: 0 }),
  }));
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/actionAudits/'))).toBe(false);
});

it('records a missing catastrophe event without advancing an already-destroyed ship revision', async () => {
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: true },
  };
  mock.vesselActionRevisions = { aegis: 4 };
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path === 'sessions/s1/damageDraws/damage-destroyed-aegis') return snapshot({}, false);
    return previous(path);
  });

  await expect(addShipDamage.run(damageRequest({ ...data, requestId: 'repair-missing-catastrophe', expectedRevision: 4 })))
    .resolves.toMatchObject({ destroyed: true, revision: 4 });

  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/damageDraws/damage-destroyed-aegis', expect.objectContaining({
    type: 'ship-destroyed', shipId: 'aegis',
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/actionAudits/repair-missing-catastrophe', expect.objectContaining({
    action: 'ship-damage', phase: 'active', revision: 4, resolutionSource: 'server-random',
  }));
});

it('does not backfill an audit for an ambiguous terminal no-op receipt', async () => {
  const requestId = 'damage-terminal-replay';
  const fingerprint = {
    action: 'add-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: 4, payload: { shipId: 'aegis' },
  };
  const result = {
    destroyed: true, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 4, idempotencyKey: requestId, auditId: `add-damage-${requestId}`,
  };
  const previous = mock.get.getMockImplementation()!;
  mock.phase = 'closed';
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot({}, false);
    return previous(path);
  });

  await expect(addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 4 }))).resolves.toEqual(result);

  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('commits total fleet loss atomically when the final active full ship is destroyed', async () => {
  mock.activeVesselIds = ['aegis'];
  mock.currentTurn = 0;
  mock.damage = {
    aegis: {
      damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId),
      destroyed: false,
    },
  };

  await expect(addShipDamage.run(damageRequest({ ...data, requestId: 'final-ship' })))
    .resolves.toMatchObject({ destroyed: true });

  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipDamage.aegis': expect.objectContaining({ destroyed: true }),
    phase: 'failure',
    gameOutcome: expect.objectContaining({
      type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 0,
    }),
    survivorOutcome: expect.objectContaining({
      type: 'survivor-outcome', cycle: 0, fleetShipPopulation: 2_500,
      evacuatedPopulation: 2_500, escapePodCapacity: 3_100,
      lostPopulation: 0, finalSurvivors: 2_500,
      survivingShipIds: [], lostOrDestroyedShipIds: ['aegis'],
    }),
    turnPhase: 'delete-field',
    turnState: 'delete-field',
    turnStartAnnouncement: 'delete-field',
  }));
  const terminalUpdate = mock.update.mock.calls.find(([path, fields]) =>
    path === 'sessions/s1' && (fields as Record<string, unknown>).phase === 'failure')?.[1] as Record<string, unknown>;
  expect(terminalUpdate).not.toHaveProperty('shuttleCargo');
  expect(terminalUpdate).not.toHaveProperty('smallShipStates');
});

it('ends the game as a Nebula success when damage destroys the last open ship (follow-up review 1)', async () => {
  // Fleet 2's Dione reached New Eden by the Nebula; the AEGIS is the last ship in play.
  mock.activeVesselIds = ['aegis', 'dione', 'icebreaker'];
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: false },
    icebreaker: { damagedSystemIds: [], destroyed: true },
  };
  mock.sessionFields = {
    shipActionClosures: { dione: { reason: 'reached-new-eden', via: 'nebula', cycle: 1 } },
  };
  // The split as production stores it: on the fleet-group documents, not the session (srvfix3 finding 1).
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: [] },
    { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] },
  ];

  await expect(addShipDamage.run(damageRequest({ ...data, requestId: 'last-open-ship' })))
    .resolves.toMatchObject({ destroyed: true });

  const outcome = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'O', cycle: 1 };
  const terminal = mock.update.mock.calls.find(([path, fields]) =>
    path === 'sessions/s1' && (fields as Record<string, unknown>).phase !== undefined)?.[1] as Record<string, unknown>;
  expect(terminal).toMatchObject({
    'shipDamage.aegis': expect.objectContaining({ destroyed: true }),
    phase: 'debrief',
    gameOutcome: expect.objectContaining(outcome),
    debriefSnapshot: expect.objectContaining({ source: 'candidate', result: 'success',
      candidate: expect.objectContaining({ code: 'O' }) }),
    survivorOutcome: expect.objectContaining({ survivingShipIds: ['dione'],
      lostOrDestroyedShipIds: ['aegis', 'icebreaker'] }),
    turnPhase: 'delete-field',
  });
  const groups = (terminal.debriefSnapshot as { candidate: { groups: Array<{ groupId: string }> } }).candidate.groups;
  expect(groups).toEqual([
    expect.objectContaining({ groupId: 'fleet-1', requirements: [], path: [],
      losses: [{ shipId: 'aegis', reason: 'destroyed', audience: 'members' },
        { shipId: 'icebreaker', reason: 'destroyed', audience: 'members' }] }),
    expect.objectContaining({ groupId: 'fleet-2', requirements: [{ id: 'O-requirements', status: 'met' }],
      path: [{ action: 'nebula-jump', result: 'reached', shipId: 'dione', audience: 'members' }], losses: [] }),
  ]);
});

it.each([['aegis', 2000], ['dione', 95000], ['icebreaker', 37000], ['shepherd', 28000], ['quellon', 28000], ['refinery-124', 18500], ['capybara', 18500]])(
  'moves %s survivors down its printed track on ordinary damage', async (shipId, population) => {
    mock.grantShip = shipId;
    mock.randomInt.mockReturnValue(0);
    await addShipDamage.run(damageRequest({ ...data, shipId }));
    expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ [`shipSurvivors.${shipId}`]: population }));
    const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
    expect(pressWrites).toHaveLength(1);
    expect(pressWrites[0]?.[1]).toMatchObject({
      type: 'survivor-change', sourceId: 'ship-damage:test-damage',
      cause: 'ship-damage', vesselId: shipId, cycle: 1, toPopulation: population,
    });
    expect(pressWrites[0]?.[1]).not.toHaveProperty('actorUid');
  },
);
it.each(['aegis', 'capybara'])('repairs all %s damage and restores its deck without restoring casualties', async shipId => {
  mock.grantShip = shipId;
  const { repairAllShipDamage } = await import('./index');
  mock.damage = { [shipId]: { damagedSystemIds: ['reactor'], destroyed: true } };
  await repairAllShipDamage.run(damageRequest({ ...data, shipId }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    [`shipDamage.${shipId}`]: { damagedSystemIds: [], destroyed: false }, updatedAt: 'server-time',
    [`vesselActionRevisions.${shipId}`]: 1,
  }));
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/events/repair-test-damage', expect.objectContaining({ type: 'ship-repaired', shipId, actorUid: 'u1' }));
});
it('writes a metadata-only facilitator audit with repair, event, and receipt in the transaction', async () => {
  const { repairAllShipDamage } = await import('./index');
  const requestId = 'repair-audit-1';

  await expect(repairAllShipDamage.run(damageRequest({ ...data, requestId }))).resolves.toMatchObject({
    repaired: true, revision: 1, idempotencyKey: requestId,
  });

  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/actionAudits/${requestId}`, {
    schemaVersion: 1,
    sessionId: 's1',
    actorUid: 'u1',
    actorRoleId: null,
    action: 'repair-damage',
    phase: 'active',
    requestId,
    revision: 1,
    outcome: 'committed',
    resolutionSource: 'facilitator',
    redactionPolicy: 'action-audit-metadata-only-v1',
    createdAt: 'server-time',
  });
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/events/repair-${requestId}`, expect.objectContaining({
    type: 'ship-repaired', shipId: 'aegis', actorUid: 'u1',
  }));
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/commandReceipts/${requestId}`, expect.objectContaining({
    fingerprint: expect.objectContaining({ action: 'repair-damage', requestId, actorUid: 'u1' }),
  }));
  const audit = mock.set.mock.calls.find(([path]) => path === `sessions/s1/actionAudits/${requestId}`)?.[1] as Record<string, unknown>;
  expect(Object.keys(audit).sort()).toEqual([
    'action', 'actorRoleId', 'actorUid', 'createdAt', 'outcome', 'phase', 'redactionPolicy',
    'requestId', 'resolutionSource', 'revision', 'schemaVersion', 'sessionId',
  ].sort());
  expect(audit).not.toHaveProperty('shipId');
  expect(audit).not.toHaveProperty('damagedSystemIds');
});
it('does not audit a stale repair receipt', async () => {
  const { repairAllShipDamage } = await import('./index');
  mock.vesselActionRevisions = { aegis: 4 };

  await expect(repairAllShipDamage.run(request({ ...data, requestId: 'repair-stale', expectedRevision: 3 })))
    .resolves.toMatchObject({ status: 'stale', currentRevision: 4 });

  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith('sessions/s1/commandReceipts/repair-stale', expect.objectContaining({
    result: expect.objectContaining({ status: 'stale', revision: 4 }),
  }));
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/actionAudits/'))).toBe(false);
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/events/repair-'))).toBe(false);
});
it('replays a receipt after a phase change and backfills its original facilitator audit metadata', async () => {
  const { repairAllShipDamage } = await import('./index');
  const requestId = 'repair-replay';
  const result = {
    repaired: true,
    actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 2, idempotencyKey: requestId,
    auditId: `repair-damage-${requestId}`,
  };
  const fingerprint = {
    action: 'repair-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: null, payload: { shipId: 'aegis' },
  };
  const previous = mock.get.getMockImplementation()!;
  mock.phase = 'closed';
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot({}, false);
    return previous(path);
  });

  await expect(repairAllShipDamage.run(request({ ...data, requestId }))).resolves.toEqual(result);

  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/actionAudits/${requestId}`, {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
    action: 'repair-damage', phase: 'active', requestId, revision: 2,
    outcome: 'committed', resolutionSource: 'facilitator',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
});
it('fails closed when a repair audit is orphaned from its bound receipt', async () => {
  const { repairAllShipDamage } = await import('./index');
  const requestId = 'repair-orphan';
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) =>
    path === `sessions/s1/actionAudits/${requestId}` ? snapshot({ action: 'repair-damage' }) : previous(path));

  await expect(repairAllShipDamage.run(request({ ...data, requestId })))
    .rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'conflict' } });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
it('fails closed when a committed repair receipt has a mismatched audit', async () => {
  const { repairAllShipDamage } = await import('./index');
  const requestId = 'repair-audit-mismatch';
  const fingerprint = {
    action: 'repair-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: null, payload: { shipId: 'aegis' },
  };
  const result = {
    repaired: true, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 2, idempotencyKey: requestId,
    auditId: `repair-damage-${requestId}`,
  };
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    if (path === `sessions/s1/actionAudits/${requestId}`) return snapshot({
      schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
      action: 'repair-damage', phase: 'active', requestId, revision: 1,
      outcome: 'committed', resolutionSource: 'facilitator',
      redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
    });
    return previous(path);
  });

  await expect(repairAllShipDamage.run(request({ ...data, requestId })))
    .rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'conflict' } });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
it('fails closed when a repair receipt envelope names a different audit action', async () => {
  const { repairAllShipDamage } = await import('./index');
  const requestId = 'repair-wrong-audit-id';
  const fingerprint = {
    action: 'repair-damage', sessionId: 's1', requestId, actorUid: 'u1',
    instanceId: 'bridge', expectedRevision: null, payload: { shipId: 'aegis' },
  };
  const result = {
    repaired: true, actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1,
    phase: 'active', revision: 2, idempotencyKey: requestId,
    auditId: 'some-other-action-request',
  };
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    if (path === `sessions/s1/commandReceipts/${requestId}`) return snapshot({ fingerprint, result });
    return previous(path);
  });
  mock.phase = 'closed';

  await expect(repairAllShipDamage.run(request({ ...data, requestId })))
    .rejects.toMatchObject({ code: 'failed-precondition', details: { commandError: 'conflict' } });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
it('denies a repair when the scoped GM grant names a different ship', async () => {
  const { repairAllShipDamage } = await import('./index');
  mock.grantShip = 'dione';

  await expect(repairAllShipDamage.run(request({ ...data, requestId: 'repair-wrong-grant' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
it.each(['player', 'observer'])('denies repair by %s with forged GM identity', async role => {
  const { repairAllShipDamage } = await import('./index');
  mock.role = role;
  await expect(repairAllShipDamage.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});
it('denies repairs from a disconnected GM or another GM instance', async () => {
  const { repairAllShipDamage } = await import('./index');
  mock.connected = false;
  await expect(repairAllShipDamage.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
  mock.connected = true; mock.owner = 'other';
  await expect(repairAllShipDamage.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});
it('rejects random damage draws after the session closes', async () => {
  const previous = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => path === 'sessions/s1' ? { exists: true, get: (key: string) => key === 'phase' ? 'closed' : undefined } : previous(path));
  await expect(addShipDamage.run(damageRequest(data))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});
it('rejects damage and repair mutations after pursuit failure without writing', async () => {
  const { repairAllShipDamage } = await import('./index');
  mock.phase = 'failure';
  await expect(addShipDamage.run(damageRequest({ ...data, requestId: 'terminal-damage' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/endgame evaluation/i) });
  await expect(repairAllShipDamage.run(request({ ...data, requestId: 'terminal-repair' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/endgame evaluation/i) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('keeps the GM ship choice and the committed card draw in one facilitator-only receipt', async () => {
  const requestId = 'damage-detail-1';
  mock.players = [{ id: 'u1', fields: { role: 'gm', connected: true, activeConsoleRoleId: 'admiral' } }];

  const committed = await addShipDamage.run(damageRequest({ ...data, requestId, expectedRevision: 0 }));

  expect(committed).toMatchObject({ card: { card: '10♥', systemId: 'reactor' }, destroyed: false });
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/actionAuditDetails/${requestId}`, {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-damage', requestId,
    revision: 1, resolutionSource: 'server-random', audience: 'facilitator',
    choice: { shipId: 'aegis' },
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
});

it('commits one card, audit and facilitator receipt when two GM consoles compete for the same ship revision', async () => {
  // Firestore serializes the competing transactions; the second reads the
  // first's committed vessel revision.
  mock.update.mockImplementation((_path: string, fields: Record<string, unknown>) => {
    if (typeof fields['vesselActionRevisions.aegis'] === 'number') {
      mock.vesselActionRevisions = { ...mock.vesselActionRevisions, aegis: fields['vesselActionRevisions.aegis'] as number };
    }
    if (fields['shipDamage.aegis'] !== undefined) mock.damage = { ...mock.damage, aegis: fields['shipDamage.aegis'] };
  });
  const stored = new Map<string, Record<string, unknown>>();
  mock.set.mockImplementation((path: string, fields: Record<string, unknown>) => { stored.set(path, fields); });
  const baseGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    const fields = stored.get(path);
    if (fields && (path.includes('/commandReceipts/') || path.includes('/actionAudits/'))) {
      return { exists: true, get: (key: string) => fields[key], data: () => fields };
    }
    return baseGet(path);
  });

  const first = await addShipDamage.run(damageRequest({ ...data, requestId: 'gm-a-damage', expectedRevision: 0 }));
  mock.owner = 'u2';
  const second = await addShipDamage.run(damageRequest(
    { ...data, instanceId: 'bridge-2', requestId: 'gm-b-damage', expectedRevision: 0 }, 'u2',
  ));
  const hijack = addShipDamage.run(damageRequest(
    { ...data, instanceId: 'bridge-2', requestId: 'gm-a-damage', expectedRevision: 0 }, 'u2',
  ));

  expect(first).toMatchObject({ destroyed: false, card: { card: '10♥' }, revision: 0 });
  expect(second).toMatchObject({ status: 'stale', currentRevision: 1 });
  await expect(hijack).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.randomInt).toHaveBeenCalledTimes(1);
  const written = (segment: string) => mock.set.mock.calls
    .filter(([path]) => String(path).includes(segment)).map(([path]) => path);
  expect(written('/damageDraws/')).toEqual(['sessions/s1/damageDraws/damage-gm-a-damage']);
  expect(written('/actionAudits/')).toEqual(['sessions/s1/actionAudits/gm-a-damage']);
  expect(written('/actionAuditDetails/')).toEqual(['sessions/s1/actionAuditDetails/gm-a-damage']);
  const audit = mock.set.mock.calls.find(([path]) => path === 'sessions/s1/actionAudits/gm-a-damage')?.[1];
  expect(audit).toMatchObject({ actorUid: 'u1', redactionPolicy: 'action-audit-metadata-only-v1' });
  expect(audit).not.toHaveProperty('card');
  expect(mock.set.mock.calls.find(([path]) => path === 'sessions/s1/actionAuditDetails/gm-a-damage')?.[1])
    .toMatchObject({ actorUid: 'u1', audience: 'facilitator', result: first });
});

// A former player who escaped a destroyed ship and later became a facilitator
// keeps the escape state on their record; only a player is escape-checked.
const RECORDED_ESCAPE = {
  status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 8,
};
const DAMAGE_ACTIONS = [
  ['addShipDamage', () => addShipDamage.run(damageRequest({ ...data, requestId: 'escape-damage' }))],
  ['repairAllShipDamage', async () => {
    const { repairAllShipDamage } = await import('./index');
    return repairAllShipDamage.run(damageRequest({ ...data, requestId: 'escape-repair' }));
  }],
] as const;

it.each(DAMAGE_ACTIONS)('lets a verified GM whose player record still carries an escape state run %s', async (_name, run) => {
  mock.players = [{ id: 'u1', fields: { escapeState: RECORDED_ESCAPE } }];
  await expect(run()).resolves.toMatchObject({ idempotencyKey: expect.stringMatching(/^escape-/) });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.anything());
});

it.each(DAMAGE_ACTIONS)('still refuses %s to an escaping player with the escape refusal', async (_name, run) => {
  mock.role = 'player';
  mock.players = [{ id: 'u1', fields: { escapeState: RECORDED_ESCAPE } }];
  await expect(run()).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Flee the destroyed ship before taking another ship action.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays an add-damage receipt as release 0.5.86 stored it', async () => {
  // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
  const requestId = 'damage-0586';
  const reply = {
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false, destroyed: false,
    actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active', revision: 0,
    idempotencyKey: requestId, auditId: `add-damage-${requestId}`,
  };
  const receiptPath = `sessions/s1/commandReceipts/${requestId}`;
  const auditPath = `sessions/s1/actionAudits/${requestId}`;
  const detailPath = `sessions/s1/actionAuditDetails/${requestId}`;
  const drawPath = `sessions/s1/damageDraws/damage-${requestId}`;
  const release0586 = {
    reply,
    replayReply: reply,
    documents: {
      [drawPath]: {
        type: 'ship-damage', shipId: 'aegis', card: '10♥', systemId: 'reactor', systemName: 'Reactor',
        recycled: false, createdAt: 'server-time',
      },
      [auditPath]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null, action: 'ship-damage',
        phase: 'active', requestId, revision: 1, outcome: 'committed', resolutionSource: 'server-random',
        redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
      },
      [detailPath]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-damage', requestId, revision: 1,
        resolutionSource: 'server-random', audience: 'facilitator', choice: { shipId: 'aegis' }, result: reply,
        redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
      },
      [receiptPath]: {
        fingerprint: {
          action: 'add-damage', sessionId: 's1', requestId, actorUid: 'u1', instanceId: 'bridge',
          expectedRevision: 0, payload: { shipId: 'aegis' },
        },
        result: reply,
        createdAt: 'server-time',
      },
    } as Record<string, Record<string, unknown>>,
  };
  const stored = new Map<string, Record<string, unknown>>();
  mock.set.mockImplementation((path: string, fields: Record<string, unknown>) => { stored.set(path, fields); });
  const baseGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    const fields = stored.get(path);
    return fields ? snapshot(fields) : baseGet(path);
  });
  const command = damageRequest({ ...data, requestId, expectedRevision: 0 });

  // Committed now, the draw writes exactly the draw, audit, facilitator detail and receipt 0.5.86 wrote.
  await expect(addShipDamage.run(command)).resolves.toEqual(release0586.reply);
  const receiptFamily = [...stored].filter(([path]) => path in release0586.documents);
  expect(Object.fromEntries(receiptFamily)).toEqual(release0586.documents);

  // The session as 0.5.86's commit left it, holding 0.5.86's own documents.
  mock.vesselActionRevisions = { aegis: 1 };
  mock.damage = { aegis: { damagedSystemIds: ['reactor'], destroyed: false } };
  mock.survivors = { aegis: 2000 };
  stored.clear();
  for (const [path, fields] of Object.entries(release0586.documents)) stored.set(path, structuredClone(fields));
  const seeded = structuredClone([...stored]);
  mock.set.mockClear(); mock.update.mockClear(); mock.delete.mockClear(); mock.randomInt.mockClear();
  await expect(addShipDamage.run(command)).resolves.toEqual(release0586.replayReply);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
  expect([...stored]).toEqual(seeded);
});

it('shows the crew its open Nebula die and its result when damage settles the fleet (#613)', async () => {
  // Fleet 2's Dione reached New Eden by the Nebula on a server die of 4; the AEGIS is the last ship in play.
  mock.activeVesselIds = ['aegis', 'dione'];
  mock.damage = {
    aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(({ systemId }) => systemId), destroyed: false },
  };
  mock.sessionFields = { shipActionClosures: { dione: { reason: 'reached-new-eden', via: 'nebula', cycle: 1 } } };
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [] },
    { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] },
  ];
  mock.routeRecords = { nebulaJumps: { revision: 1, attempts: { dione: {
    shipId: 'dione', groupId: 'fleet-2', coordinate: '0408', requestId: 'nebula-dione', actorUid: 'dione-1', cycle: 1,
    outcome: 'reached', die: 4, scoutModifier: 5, priorLosses: 0, total: 9, threshold: 9, fuelSpent: 8,
    remainingFuel: 2, committedAt: '2026-12-01T09:00:00.000Z' } } } };

  await addShipDamage.run(damageRequest({ ...data, requestId: 'last-open-ship' }));

  const terminal = mock.update.mock.calls.find(([path, fields]) =>
    path === 'sessions/s1' && (fields as Record<string, unknown>).phase !== undefined)?.[1] as Record<string, unknown>;
  expect(terminal).toMatchObject({ phase: 'debrief' });
  const { sessionDebriefProjection } = await import('./sessionDebrief');
  const crew = sessionDebriefProjection(terminal.debriefSnapshot, { groupId: 'fleet-2', vesselIds: ['dione'] });
  expect(crew).toMatchObject({ candidate: { code: 'O', groups: [{ rolls: [{ id: 'dione', result: 'success' },
    { id: 'dione-die', face: 4, result: 'success' }],
    path: [{ action: 'nebula-jump', result: 'reached', shipId: 'dione', fuelSpent: 8 }] }] } });
  // 613-A-parity: the DIONE's crew rolled its die in the open, so its debrief keeps the face.
  expect(crew).toMatchObject({ candidate: { groups: [{
    rolls: expect.arrayContaining([{ id: 'dione-die', face: 4, result: 'success' }]) }] } });
  expect(sessionDebriefProjection(terminal.debriefSnapshot, { groupId: 'gm', vesselIds: [], gm: true })).toMatchObject({
    candidate: { groups: expect.arrayContaining([expect.objectContaining({ groupId: 'fleet-2',
      rolls: expect.arrayContaining([{ id: 'dione-die', face: 4, result: 'success', audience: 'members' }]) })]) } });
});

it('keeps the GM repair ruling and the committed repair in one facilitator-only detail receipt (#115)', async () => {
  const { repairAllShipDamage } = await import('./index');
  const requestId = 'repair-detail-1';
  const committed = await repairAllShipDamage.run(request({ ...data, requestId, expectedRevision: 0 }));
  expect(mock.set).toHaveBeenCalledWith(`sessions/s1/actionAuditDetails/${requestId}`, {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'repair-damage', requestId,
    revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
    choice: { shipId: 'aegis' },
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
});

it('backfills an add-damage receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const requestId = 'damage-backfill';
  const detailPath = `sessions/s1/actionAuditDetails/${requestId}`;
  const stored = new Map<string, Record<string, unknown>>();
  mock.set.mockImplementation((path: string, fields: Record<string, unknown>) => { stored.set(path, fields); });
  const baseGet = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    const fields = stored.get(path);
    if (fields) return snapshot(fields);
    return path.includes('/actionAuditDetails/') ? snapshot({}, false) : baseGet(path);
  });
  const command = damageRequest({ ...data, requestId, expectedRevision: 0 });
  await addShipDamage.run(command);
  const committedDetail = stored.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId });

  // The session as that draw left it, with the receipt and audit but no detail.
  mock.vesselActionRevisions = { aegis: 1 };
  stored.delete(detailPath);
  mock.set.mockClear(); mock.update.mockClear(); mock.randomInt.mockClear();
  await addShipDamage.run(command);
  expect(mock.randomInt).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set.mock.calls).toEqual([[detailPath, committedDetail]]);
  mock.set.mockClear();
  await addShipDamage.run(command);
  expect(mock.set).not.toHaveBeenCalled();
});

// #115 (P635): a new repair names the vessel revision it was written against.
it('refuses a new repairAllShipDamage that omits its expected revision, before any write', async () => {
  const { repairAllShipDamage } = await import('./index');
  await expect(repairAllShipDamage.run(request({ ...data, requestId: 'no-revision-repair' }))).rejects.toMatchObject({
    code: 'invalid-argument', details: { commandError: 'malformed-input', admissionDenial: 'missing-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #596 (0.6.1 risk review B2, B3): who still holds a craft when facilitator damage destroys its host. These rows
// carry no Leave marker: a disconnected player with no role is a lapsed lease or a Leave from before 0.6.2, and
// every such holder keeps the craft. A holder with the current Leave marker (0.6.2, 596-A11) does not; see the
// rows that follow. Adopted from the review's probe rows C1 to C8 (C6 and C6b corrected).
function aegisLossWithStarlightHeldBy(holderFields: Record<string, unknown>) {
  mock.damage = { aegis: { damagedSystemIds: SHIP_DAMAGE_DECKS.aegis!.map(card => card.systemId), destroyed: false } };
  mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }];
  mock.shuttleControl = {
    starlight: { shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'wing', holderUid: 'holder', revision: 2 },
  };
  mock.players = [
    { id: 'wing', fields: { role: 'player', connected: true, assignedRoleId: 'wing-commander' } },
    { id: 'holder', fields: holderFields },
  ];
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'shepherd'] }];
}
const destroyedSessionWrite = () =>
  mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as Record<string, unknown>;

it.each([
  ['a lapsed core holder (role kept, no seat recorded)', { role: 'player', connected: false, assignedRoleId: 'admiral' }],
  ['a lapsed seat-only holder', { role: 'player', connected: false, seatId: 'admiral' }],
  ['a disconnected holder still bound to a console', { role: 'player', connected: false, activeConsoleRoleId: 'admiral' }],
  ['a disconnected replacement-role holder', { role: 'player', connected: false, replacementRoleId: 'rosal-militia-leader' }],
  ['a connected holder with no role yet', { role: 'player', connected: true }],
  ['a disconnected holder with no role, seat, console or replacement role', { role: 'player', connected: false }],
])('#596 keeps the Starlight retained with its holder when AEGIS is destroyed: %s', async (_name, holderFields) => {
  aegisLossWithStarlightHeldBy(holderFields);
  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });
  const session = destroyedSessionWrite();
  expect(session.shuttleDockings).toEqual([]);
  expect((session.retainedShuttles as Record<string, Record<string, unknown>>).starlight)
    .toMatchObject({ status: 'retained', holderUid: 'holder', destroyedHostShipId: 'aegis' });
});

it.each([
  ['a connected holder', true],
  ['a disconnected holder with no role, seat, console or replacement role', false],
])('#596 keeps the Starlight retained, not lost, when AEGIS is destroyed with no other living host: %s',
  async (_name, connected) => {
    aegisLossWithStarlightHeldBy({ role: 'player', connected });
    mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis'] }];
    await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });
    const session = destroyedSessionWrite();
    expect((session.retainedShuttles as Record<string, Record<string, unknown>>).starlight)
      .toMatchObject({ status: 'retained', holderUid: 'holder' });
    expect(session.lostShuttles ?? {}).not.toHaveProperty('starlight');
  });

it('#596 keeps the SNN Press shuttle with a disconnected Press Officer whose press console the sweep kept', async () => {
  mock.grantShip = 'dione';
  mock.damage = { dione: { damagedSystemIds: SHIP_DAMAGE_DECKS.dione!.map(card => card.systemId), destroyed: false } };
  mock.shuttleDockings = [{ shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' }];
  mock.shuttleControl = { 'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
    ownerUid: 'press-1', holderUid: 'press-1', revision: 1 } };
  mock.players = [{ id: 'press-1', fields: { role: 'player', connected: false, activeConsoleRoleId: 'press-officer' } }];
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'] }];
  await expect(addShipDamage.run(damageRequest({ ...data, shipId: 'dione' }))).resolves.toMatchObject({ destroyed: true });
  const session = destroyedSessionWrite();
  expect(session.shuttleDockings).toEqual([]);
  expect((session.retainedShuttles as Record<string, Record<string, unknown>>)['snn-press-shuttle'])
    .toMatchObject({ status: 'retained', holderUid: 'press-1', destroyedHostShipId: 'dione' });
});

it('#596 still refuses a destruction whose craft custody names a player with no record, writing nothing', async () => {
  aegisLossWithStarlightHeldBy({ role: 'player', connected: false });
  mock.players = mock.players.filter(({ id }) => id !== 'holder');
  await expect(addShipDamage.run(damageRequest(data))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

// #596 (0.6.2, 596-A11 on the Leave marker): a holder who used Leave, and has not come back, is gone for a
// destruction. The craft they held is unheld: it parks on the nearest living ship of the group, or is lost
// with no living host (#630). The marker counts only for the connection it was written at, and never for a
// connected player.
const DEPARTED = { role: 'player', connected: false, connectionGeneration: 2, leftSessionGeneration: 2 };

it('#596 parks the Starlight on a living ship when AEGIS is destroyed and its holder used Leave', async () => {
  aegisLossWithStarlightHeldBy(DEPARTED);
  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });
  const session = destroyedSessionWrite();
  expect(session.shuttleDockings).toEqual([expect.objectContaining({ shuttleId: 'starlight', shipId: 'shepherd' })]);
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('starlight');
});

it('#596 loses the Starlight with AEGIS when its holder used Leave and no other living host remains', async () => {
  aegisLossWithStarlightHeldBy(DEPARTED);
  mock.fleetGroups = [{ id: 'fleet-1', vesselIds: ['aegis'] }];
  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });
  const session = destroyedSessionWrite();
  expect(session.lostShuttles).toHaveProperty('starlight');
  expect(session.retainedShuttles ?? {}).not.toHaveProperty('starlight');
});

it('#596 keeps the Starlight with its holder when the Wing Commander who owns it used Leave', async () => {
  aegisLossWithStarlightHeldBy({ role: 'player', connected: true });
  mock.players = [{ id: 'wing', fields: DEPARTED }, { id: 'holder', fields: { role: 'player', connected: true } }];
  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });
  expect((destroyedSessionWrite().retainedShuttles as Record<string, Record<string, unknown>>).starlight)
    .toMatchObject({ status: 'retained', holderUid: 'holder', destroyedHostShipId: 'aegis' });
});

it.each([
  ['a marker from an earlier connection (they came back and later dropped)',
    { ...DEPARTED, connectionGeneration: 3 }],
  ['a marker on a connected record', { ...DEPARTED, connected: true }],
  ['a marker on a record with no connection generation',
    { role: 'player', connected: false, leftSessionGeneration: 2 }],
])('#596 keeps the Starlight retained with its holder despite %s (regression pin)', async (_name, holderFields) => {
  aegisLossWithStarlightHeldBy(holderFields);
  await expect(addShipDamage.run(damageRequest(data))).resolves.toMatchObject({ destroyed: true });
  expect((destroyedSessionWrite().retainedShuttles as Record<string, Record<string, unknown>>).starlight)
    .toMatchObject({ status: 'retained', holderUid: 'holder' });
});
