import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), role: 'gm', owner: 'u1', connected: true,
  escapeState: undefined as unknown,
  phase: 'active', shipId: 'capybara', population: 16000, unrest: 0,
  alerts: {} as Record<string, unknown>, unrestAlerts: {} as Record<string, unknown>,
  receipts: {} as Record<string, Record<string, unknown>>,
  audits: {} as Record<string, Record<string, unknown>>,
  set: vi.fn(),
}));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({ doc: (path: string) => path, collection: (path: string) => path,
    runTransaction: async (callback: (tx: unknown) => unknown) => {
      const writes: Record<string, Record<string, unknown>> = {};
      const result = await callback({
        get: mock.get,
        update: mock.update,
        set: (path: string, value: Record<string, unknown>) => {
          mock.set(path, value);
          writes[path] = value;
        },
      });
      for (const [path, value] of Object.entries(writes)) {
        if (path.includes('/commandReceipts/')) mock.receipts[path] = value;
        if (path.includes('/actionAudits/')) mock.audits[path] = value;
      }
      return result;
    } }),
  FieldValue: { serverTimestamp: () => 'server-time' }, Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));
import { adjustShipPopulation, dismissPopulationAlert } from './index';
function request(raw: Record<string, unknown>, uid = 'u1') {
  // #115: every new command carries the vessel revision its console observed (0 in this session).
  const data = 'expectedRevision' in raw ? raw : { ...raw, expectedRevision: 0 };
  return { data: data.requestId === undefined ? { ...data, requestId: 'test-population' } : data, auth: { uid } } as CallableRequest<{ sessionId: string; shipId: string; delta: number; instanceId: string }>;
}
beforeEach(() => {
  mock.role = 'gm'; mock.owner = 'u1'; mock.connected = true; mock.phase = 'active';
  mock.escapeState = undefined;
  mock.shipId = 'capybara'; mock.population = 16000; mock.unrest = 0;
  mock.alerts = {}; mock.unrestAlerts = {};
  mock.receipts = {}; mock.audits = {}; mock.set.mockReset();
  mock.update.mockReset();
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/commandReceipts/')) {
      const receipt = mock.receipts[path];
      return { exists: receipt !== undefined, get: (key: string) => receipt?.[key] };
    }
    if (path.includes('/actionAudits/')) {
      const audit = mock.audits[path];
      return { exists: audit !== undefined, get: (key: string) => audit?.[key], data: () => audit };
    }
    if (path.endsWith('/gmInstances')) return { docs: [{ id: 'gm1' }, { id: 'gm2' }] };
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected, escapeState: mock.escapeState }
      : path.includes('/gmInstances/') ? { uid: mock.owner, connected: true, lastSeenAt: new Date() }
      : {
        activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara'],
        phase: mock.phase,
        shipSurvivors: { [mock.shipId]: mock.population }, shipUnrest: { [mock.shipId]: mock.unrest },
        populationAlerts: mock.alerts, unrestAlerts: mock.unrestAlerts,
      };
    return { exists: true, get: (key: string) => fields[key] };
  });
});
const data = { sessionId: 's1', shipId: 'capybara', delta: -1, instanceId: 'gm1' };
it('writes a step and the targeted alert in the same transaction', async () => {
  const committedRequest = { ...data, requestId: 'population-change' };
  const first = await adjustShipPopulation.run(request(committedRequest));
  expect(first).toMatchObject({
    amount: 15000, alertRaised: true, actorUid: 'u1', vesselId: 'capybara',
    turn: 1, phase: 'active', revision: 1, idempotencyKey: 'population-change',
    auditId: 'adjust-population-population-change',
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipSurvivors.capybara': 15000,
    populationAlerts: { capybara: expect.objectContaining({ population: 15000, targetGmInstanceIds: ['gm1', 'gm2'] }) },
  }));
  const audit = mock.audits['sessions/s1/actionAudits/population-change'];
  expect(audit).toMatchObject({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-population-adjustment',
    phase: 'active', requestId: 'population-change', revision: 1, outcome: 'committed',
    resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1',
  });
  expect(Object.keys(audit ?? {}).sort()).toEqual([
    'action', 'actorRoleId', 'actorUid', 'createdAt', 'outcome', 'phase',
    'redactionPolicy', 'requestId', 'resolutionSource', 'revision',
    'schemaVersion', 'sessionId',
  ].sort());
  expect(audit).not.toHaveProperty('amount');
  expect(audit).not.toHaveProperty('delta');
  expect(audit).not.toHaveProperty('shipId');
  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressWrites).toHaveLength(1);
  expect(pressWrites[0]?.[1]).toMatchObject({
    type: 'survivor-change', sourceId: 'population-adjustment:population-change',
    cause: 'population-adjustment', vesselId: 'capybara', cycle: 1,
    fromPopulation: 16000, toPopulation: 15000,
  });
  expect(pressWrites[0]?.[1]).not.toHaveProperty('actorUid');
  expect(pressWrites[0]?.[1]).not.toHaveProperty('uid');
  const writesAfterCommit = mock.set.mock.calls.length;
  await expect(adjustShipPopulation.run(request(committedRequest))).resolves.toEqual(first);
  expect(mock.set).toHaveBeenCalledTimes(writesAfterCommit);
});
it.each(['player', 'observer'])('denies %s even with a forged GM instance', async (role) => {
  mock.role = role;
  await expect(adjustShipPopulation.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});
it('denies a GM using another persons instance', async () => {
  mock.owner = 'someone-else';
  await expect(adjustShipPopulation.run(request(data))).rejects.toMatchObject({ code: 'permission-denied' });
});
it('denies unsigned requests, invalid steps and ships without a track', async () => {
  await expect(adjustShipPopulation.run({ data } as CallableRequest<typeof data>)).rejects.toMatchObject({ code: 'unauthenticated' });
  await expect(adjustShipPopulation.run(request({ ...data, delta: 500 }))).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(adjustShipPopulation.run(request({ ...data, shipId: 'unknown-ship' }))).rejects.toMatchObject({ code: 'invalid-argument' });
});
it('moves AEGIS through its own printed track', async () => {
  mock.shipId = 'aegis';
  mock.population = 2500;
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/commandReceipts/')) return { exists: false, get: () => undefined };
    if (path.includes('/actionAudits/')) return { exists: false, get: () => undefined, data: () => undefined };
    if (path.endsWith('/gmInstances')) return { docs: [{ id: 'gm1' }] };
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected }
      : path.includes('/gmInstances/') ? { uid: mock.owner, connected: true, lastSeenAt: new Date() }
      : { shipSurvivors: { aegis: mock.population }, populationAlerts: mock.alerts };
    return { exists: true, get: (key: string) => fields[key] };
  });
  await expect(adjustShipPopulation.run(request({ ...data, shipId: 'aegis' })))
    .resolves.toMatchObject({ amount: 2000, alertRaised: false });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipSurvivors.aegis': 2000,
  }));
});

it.each([
  ['aegis', 2000, 1500],
  ['dione', 95000, 90000],
  ['icebreaker', 37000, 34000],
  ['shepherd', 26000, 24000],
  ['quellon', 26000, 24000],
  ['refinery-124', 18500, 17000],
  ['capybara', 18500, 17000],
] as const)('advances %s damage to the next printed population value', async (shipId, population, amount) => {
  mock.shipId = shipId;
  mock.population = population;

  await expect(adjustShipPopulation.run(request({ ...data, shipId })))
    .resolves.toMatchObject({ amount, alertRaised: [90000, 34000, 24000].includes(amount) });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    [`shipSurvivors.${shipId}`]: amount,
  }));
});

it.each([
  ['aegis', 0, -1],
  ['dione', 0, -1],
  ['capybara', 20000, 1],
] as const)('rejects population changes beyond the %s printed track endpoint', async (shipId, population, delta) => {
  mock.shipId = shipId;
  mock.population = population;

  await expect(adjustShipPopulation.run(request({ ...data, shipId, delta })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/pressLog/'))).toBe(false);
});

it('adds two unrest once when Capybara reaches zero population', async () => {
  mock.population = 250;
  mock.unrest = 7;

  await expect(adjustShipPopulation.run(request(data))).resolves.toMatchObject({
    amount: 0,
    alertRaised: true,
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipSurvivors.capybara': 0,
    'shipUnrest.capybara': 9,
    populationAlerts: { capybara: expect.objectContaining({ population: 0 }) },
    unrestAlerts: { capybara: expect.objectContaining({ targetGmInstanceIds: ['gm1', 'gm2'] }) },
  }));

  mock.population = 0;
  mock.update.mockReset();
  await expect(adjustShipPopulation.run(request({ ...data, requestId: 'already-zero' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects an unsupported fractional population value without writing the session', async () => {
  mock.shipId = 'dione';
  mock.population = 95500.5;

  await expect(adjustShipPopulation.run(request({ ...data, shipId: 'dione' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});
it('one GM acknowledgement releases the population gate without altering unrest', async () => {
  mock.alerts = { capybara: { shipId: 'capybara', population: 15000, targetGmInstanceIds: ['gm1','gm2'] } };
  await dismissPopulationAlert.run(request(data));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    populationAlerts: {}, updatedAt: 'server-time',
    'vesselActionRevisions.capybara': 1,
  }));
  expect(mock.update.mock.calls[0]?.[1]).not.toHaveProperty('shipUnrest.capybara');
});
it('blocks advancing while a threshold is awaiting acknowledgement', async () => {
  mock.alerts = { capybara: { targetGmInstanceIds: ['gm1'] } };
  await expect(adjustShipPopulation.run(request(data))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});
it('rejects population changes after pursuit failure without writing', async () => {
  mock.phase = 'failure';
  await expect(adjustShipPopulation.run(request({ ...data, requestId: 'terminal-population' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/endgame evaluation/i) });
  expect(mock.update).not.toHaveBeenCalled();
});

it('moves an exact mission rescue count to the next printed marker without discarding the count beforehand', async () => {
  mock.shipId = 'dione';
  mock.population = 95500;
  await expect(adjustShipPopulation.run(request({ ...data, shipId: 'dione' })))
    .resolves.toMatchObject({ amount: 95000 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ 'shipSurvivors.dione': 95000 }));
});

// A former player who escaped a destroyed ship and later became a facilitator
// keeps the escape state on their record; only a player is escape-checked.
const RECORDED_ESCAPE = {
  status: 'fled', shipId: 'aegis', destructionEventId: 'damage-destroyed-aegis', revision: 8,
};
it('lets a verified GM whose player record still carries an escape state adjust population', async () => {
  mock.escapeState = RECORDED_ESCAPE;
  await expect(adjustShipPopulation.run(request({ ...data, requestId: 'escape-population' })))
    .resolves.toMatchObject({ actorUid: 'u1', vesselId: 'capybara', amount: 15000 });
});
it('still refuses a population change to an escaping player with the escape refusal', async () => {
  mock.role = 'player';
  mock.escapeState = RECORDED_ESCAPE;
  await expect(adjustShipPopulation.run(request({ ...data, requestId: 'escape-population' }))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Flee the destroyed ship before taking another ship action.',
  });
  expect(mock.update).not.toHaveBeenCalled();
});
it('replays a population alert dismissal receipt as the previous release (0.5.87) stored it', async () => {
  // 0.5.87's receipt and replies, captured from this file's harness.
  const command = { sessionId: 's1', shipId: 'capybara', instanceId: 'gm1', requestId: 'dismiss-population-replay', expectedRevision: 0 };
  const receiptPath = 'sessions/s1/commandReceipts/dismiss-population-replay';
  const dismissed = {
    dismissed: true, actorUid: 'u1', actorRoleId: null, vesselId: 'capybara', turn: 1, phase: 'active', revision: 1,
    idempotencyKey: 'dismiss-population-replay', auditId: 'dismiss-population-dismiss-population-replay',
  };
  const receipt = {
    fingerprint: { action: 'dismiss-population', sessionId: 's1', requestId: 'dismiss-population-replay', actorUid: 'u1',
      instanceId: 'gm1', expectedRevision: 0, payload: { shipId: 'capybara' } },
    result: dismissed, createdAt: 'server-time',
  };
  mock.alerts = { capybara: { shipId: 'capybara', population: 15000, targetGmInstanceIds: ['gm1', 'gm2'] } };
  // A fresh dismissal on this branch stores 0.5.87's receipt, and no audit, beside the same session update.
  expect(await dismissPopulationAlert.run(request(command))).toEqual(dismissed);
  expect(mock.set.mock.calls).toEqual([[receiptPath, receipt]]);
  expect(mock.update.mock.calls).toEqual([['sessions/s1', {
    populationAlerts: {}, 'vesselActionRevisions.capybara': 1, updatedAt: 'server-time',
  }]]);
  expect(mock.audits).toEqual({});
  // The session as 0.5.87's commit left it: no alert and vessel revision 1, with its stored receipt.
  mock.alerts = {};
  mock.receipts = { [receiptPath]: structuredClone(receipt) };
  const base = mock.get.getMockImplementation()!;
  mock.get.mockImplementation(async (path: string) => {
    const snapshot = await base(path) as { exists: boolean; get: (key: string) => unknown };
    return path === 'sessions/s1'
      ? { ...snapshot, get: (key: string) => key === 'vesselActionRevisions' ? { capybara: 1 } : snapshot.get(key) }
      : snapshot;
  });
  mock.set.mockClear(); mock.update.mockClear();
  expect(await dismissPopulationAlert.run(request(command))).toEqual(dismissed);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.receipts).toEqual({ [receiptPath]: receipt });
  expect(mock.audits).toEqual({});
});

it('keeps a GM population ruling and its committed amount in one facilitator-only detail receipt (#115)', async () => {
  const committed = await adjustShipPopulation.run(request({ ...data, requestId: 'population-detail' }));
  expect(mock.set.mock.calls.find(([path]) => path === 'sessions/s1/actionAuditDetails/population-detail')?.[1])
    .toEqual({
      schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-population-adjustment',
      requestId: 'population-detail', revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
      choice: { shipId: 'capybara', delta: -1 },
      result: committed,
      redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
    });
});

// #115 (P635): a new population command names the vessel revision it was written against.
it.each([
  ['adjustShipPopulation', () => adjustShipPopulation.run(request({ ...data, requestId: 'no-revision-population', expectedRevision: undefined }))],
  ['dismissPopulationAlert', () => dismissPopulationAlert.run(request({ ...data, requestId: 'no-revision-dismiss', expectedRevision: undefined }))],
] as const)('refuses a new %s that omits its expected revision, before any write', async (_name, run) => {
  await expect(run()).rejects.toMatchObject({
    code: 'invalid-argument', details: { commandError: 'malformed-input', admissionDenial: 'missing-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
