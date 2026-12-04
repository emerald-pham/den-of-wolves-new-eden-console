import { beforeEach, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), role: 'gm', owner: 'u1', connected: true,
  escapeState: undefined as unknown,
  fuel: 6, unrest: 7, population: 16_000,
  phase: 'active',
  revision: 0,
  receipts: {} as Record<string, Record<string, unknown>>,
  audits: {} as Record<string, Record<string, unknown>>,
  details: {} as Record<string, Record<string, unknown>>,
  set: vi.fn(),
  retry: false, retryFuel: undefined as number | undefined,
  unrestAlerts: {} as Record<string, unknown>, populationAlerts: {} as Record<string, unknown>,
  rulingNotes: undefined as unknown, turn: undefined as number | undefined,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: async (callback: (tx: unknown) => unknown) => {
      const writes: Record<string, Record<string, unknown>> = {};
      const transaction = {
        get: mock.get,
        update: mock.update,
        set: (path: string, value: Record<string, unknown>) => {
          mock.set(path, value);
          writes[path] = value;
        },
      };
      if (mock.retry) {
        await callback(transaction);
        if (mock.retryFuel !== undefined) mock.fuel = mock.retryFuel;
      }
      const result = await callback(transaction);
      for (const [path, value] of Object.entries(writes)) {
        if (path.includes('/commandReceipts/')) mock.receipts[path] = value;
        if (path.includes('/actionAudits/')) mock.audits[path] = value;
        if (path.includes('/actionAuditDetails/')) mock.details[path] = value;
      }
      return result;
    },
  }),
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import {
  adjustShipResource, adjustShipUnrest, applyShipCounterSteps, dismissPopulationAlert, dismissUnrestAlert,
} from './index';
import { parseShipCounterRulingNotes } from './counterRulingNotes';

function request(data: Record<string, unknown>, uid = 'u1') {
  // #115: every new command carries the vessel revision its console observed.
  const withRevision = 'expectedRevision' in data
    ? data
    : { ...data, expectedRevision: data.counter === undefined ? mock.revision : 0 };
  return callableRequest(withRevision.requestId === undefined
    ? { ...withRevision, requestId: 'test-counter' }
    : withRevision, uid);
}

beforeEach(() => {
  mock.role = 'gm'; mock.owner = 'u1'; mock.connected = true; mock.escapeState = undefined;
  mock.fuel = 6; mock.unrest = 7; mock.population = 16_000;
  mock.phase = 'active'; mock.revision = 0;
  mock.retry = false; mock.retryFuel = undefined;
  mock.unrestAlerts = {}; mock.populationAlerts = {}; mock.rulingNotes = undefined; mock.turn = undefined;
  mock.update.mockReset();
  mock.receipts = {};
  mock.audits = {};
  mock.details = {};
  mock.set.mockReset();
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/actionAudits/')) {
      const audit = mock.audits[path];
      return { exists: audit !== undefined, get: (key: string) => audit?.[key], data: () => audit };
    }
    if (path.includes('/actionAuditDetails/')) {
      const detail = mock.details[path];
      return { exists: detail !== undefined, get: (key: string) => detail?.[key], data: () => detail };
    }
    if (path.includes('/commandReceipts/')) {
      const receipt = mock.receipts[path];
      return { exists: receipt !== undefined, get: (key: string) => receipt?.[key] };
    }
    if (path.endsWith('/gmInstances')) return { docs: [{ id: 'gm1' }, { id: 'gm2' }] };
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: mock.role, connected: mock.connected, escapeState: mock.escapeState }
      : path.includes('/gmInstances/') ? { uid: mock.owner, connected: mock.connected, lastSeenAt: new Date() }
      : {
        activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124', 'capybara'],
        phase: mock.phase,
        vesselActionRevisions: { dione: mock.revision, capybara: mock.revision },
        shipResources: { dione: { fuel: mock.fuel } },
        shipUnrest: { dione: mock.unrest, capybara: mock.unrest },
        shipSurvivors: { dione: mock.population, capybara: mock.population },
        unrestAlerts: mock.unrestAlerts,
        populationAlerts: mock.populationAlerts,
        currentTurn: mock.turn,
        shipCounterRulingNotes: mock.rulingNotes,
      };
    return { exists: true, get: (key: string) => fields[key] };
  });
});

// #620 (table parity C4): a facilitator ruling reaches the crew as a bare number unless the
// facilitator writes a public note for it. The note is the facilitator's own text, kept beside
// that ship's counter for the ruling's cycle; nothing in it is derived from the command.
it('keeps the facilitator\'s public note with the ruling it explains, for that ship and counter', async () => {
  mock.turn = 3;
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [-1, -1], publicNote: '  A coolant leak vented the reserve.  ',
  }))).resolves.toMatchObject({ amount: 4 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.dione.fuel': 4,
    'shipCounterRulingNotes.dione.fuel': {
      counter: 'resource', resourceId: 'fuel', change: -2, note: 'A coolant leak vented the reserve.', cycle: 3,
    },
  }));

  await applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [1],
    requestId: 'noted-unrest', publicNote: 'Shore leave was cancelled.',
  }));
  expect(mock.update).toHaveBeenLastCalledWith('sessions/s1', expect.objectContaining({
    'shipCounterRulingNotes.dione.unrest': { counter: 'unrest', change: 1, note: 'Shore leave was cancelled.', cycle: 3 },
  }));
});

// #620 review-2 S1: a population ruling moves survivors in printed track steps, so its stored
// change is a survivor count (the Dione's first step is 100,000 to 95,000). The crew reads the
// note only through the shared parser, so the parser must keep that survivor change, while a
// change no printed track can make, or an unrest change above the dial, is still dropped.
it('keeps a noted population ruling readable by the crew, in survivors', async () => {
  mock.turn = 3; mock.population = 100_000;
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'population', steps: [-1],
    publicNote: 'The infirmary was overrun.',
  }))).resolves.toMatchObject({ amount: 95_000 });
  const stored = (mock.update.mock.lastCall?.[1] as Record<string, unknown>)['shipCounterRulingNotes.dione.population'];
  expect(stored).toEqual({ counter: 'population', change: -5000, note: 'The infirmary was overrun.', cycle: 3 });
  expect(parseShipCounterRulingNotes({ dione: { population: stored } })).toEqual({ dione: { population: stored } });

  expect(parseShipCounterRulingNotes({ dione: {
    population: { counter: 'population', change: -100_001, note: 'Too many.', cycle: 3 },
    unrest: { counter: 'unrest', change: 13, note: 'Too many.', cycle: 3 },
  } })).toEqual({});
});

it('refuses a blank or over-long public note before any write', async () => {
  for (const publicNote of ['   ', 'x'.repeat(241), 7]) {
    await expect(applyShipCounterSteps.run(request({
      sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [1], publicNote,
    }))).rejects.toMatchObject({ code: 'invalid-argument' });
  }
  expect(mock.update).not.toHaveBeenCalled();
});

it('withdraws a counter\'s note when a later ruling on it carries none, and leaves the others', async () => {
  mock.rulingNotes = { dione: {
    unrest: { counter: 'unrest', change: 1, note: 'Shore leave was cancelled.', cycle: 3 },
    fuel: { counter: 'resource', resourceId: 'fuel', change: -2, note: 'A coolant leak.', cycle: 3 },
  } };
  await applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [-1],
  }));
  const patch = mock.update.mock.lastCall?.[1] as Record<string, unknown>;
  expect(patch['shipCounterRulingNotes.dione.unrest']).toBe('delete-field');
  expect(patch).not.toHaveProperty('shipCounterRulingNotes.dione.fuel');
});

it('applies rapid resource steps in their click order inside one transaction', async () => {
  const committedRequest = request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1, 1, -1],
  });
  const committed = await applyShipCounterSteps.run(committedRequest);
  expect(committed).toMatchObject({ amount: 7, appliedSteps: [1, 1, -1], alertRaised: false,
    actorUid: 'u1', vesselId: 'dione', idempotencyKey: 'test-counter', auditId: 'counter-batch-test-counter' });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.dione.fuel': 7,
  }));
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).toMatchObject({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
    action: 'ship-counter-batch', phase: 'active', requestId: 'test-counter',
    revision: 1, outcome: 'committed', resolutionSource: 'facilitator',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).not.toHaveProperty('steps');
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).not.toHaveProperty('amount');
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).not.toHaveProperty('counter');
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).not.toHaveProperty('resourceId');
  const writesAfterCommit = mock.set.mock.calls.length;
  delete mock.audits['sessions/s1/actionAudits/test-counter'];
  await expect(applyShipCounterSteps.run(committedRequest)).resolves.toEqual(committed);
  expect(mock.set).toHaveBeenCalledTimes(writesAfterCommit + 1);
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).toMatchObject({
    action: 'ship-counter-batch', requestId: 'test-counter', revision: 1,
  });
  const writesAfterAuditRepair = mock.set.mock.calls.length;
  await expect(applyShipCounterSteps.run(committedRequest)).resolves.toEqual(committed);
  expect(mock.set).toHaveBeenCalledTimes(writesAfterAuditRepair);
  mock.audits['sessions/s1/actionAudits/test-counter']!.action = 'ship-store-scavenge';
  await expect(applyShipCounterSteps.run(committedRequest))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).toHaveBeenCalledTimes(1);
  expect(mock.set).toHaveBeenCalledTimes(writesAfterAuditRepair);
});

it.each(['lobby', 'casting', 'briefing'] as const)(
  'replays a committed facilitator batch in the %s phase', async (phase) => {
    mock.phase = phase;
    const batch = request({
      sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
      resourceId: 'fuel', steps: [1], expectedRevision: 0, requestId: `committed-${phase}`,
    });
    const committed = await applyShipCounterSteps.run(batch);

    expect(committed.phase).toBe(phase);
    await expect(applyShipCounterSteps.run(batch)).resolves.toEqual(committed);
    expect(mock.update).toHaveBeenCalledTimes(1);
    expect(mock.audits[`sessions/s1/actionAudits/committed-${phase}`]).toMatchObject({
      action: 'ship-counter-batch', phase, requestId: `committed-${phase}`, revision: 1,
    });
  },
);

it.each(['lobby', 'casting', 'briefing'] as const)(
  'replays a stale facilitator batch in the %s phase without creating an audit', async (phase) => {
    mock.phase = phase;
    mock.revision = 3;
    const batch = request({
      sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
      resourceId: 'fuel', steps: [1], expectedRevision: 1, requestId: `stale-${phase}`,
    });
    const stale = await applyShipCounterSteps.run(batch);

    expect(stale).toMatchObject({ status: 'stale', phase });
    await expect(applyShipCounterSteps.run(batch)).resolves.toEqual(stale);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.audits[`sessions/s1/actionAudits/stale-${phase}`]).toBeUndefined();
  },
);

it('re-evaluates one resource command against the latest count after a transaction retry', async () => {
  mock.retry = true;
  mock.retryFuel = 7;

  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1],
  }))).resolves.toMatchObject({ amount: 8, appliedSteps: [1], alertRaised: false,
    actorUid: 'u1', vesselId: 'dione', idempotencyKey: 'test-counter', revision: 1 });
  expect(mock.update).toHaveBeenNthCalledWith(1, 'sessions/s1', expect.objectContaining({
    'shipResources.dione.fuel': 7,
  }));
  expect(mock.update).toHaveBeenNthCalledWith(2, 'sessions/s1', expect.objectContaining({
    'shipResources.dione.fuel': 8,
  }));
});

it.each([
  ['resource', 'fuel', 6],
  ['unrest', undefined, 7],
  ['population', undefined, 16_000],
] as const)('returns only the GM-authorized current %s value for a stale batch', async (counter, resourceId, amount) => {
  mock.revision = 3;
  const result = await applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter,
    ...(resourceId === undefined ? {} : { resourceId }),
    steps: [1], expectedRevision: 1, requestId: `stale-${counter}`,
  }));

  expect(result).toMatchObject({
    status: 'stale', amount, alertRaised: false, retryBlockedByAlert: false,
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter,
    requestId: `stale-${counter}`, expectedRevision: 1, currentRevision: 3,
    actorUid: 'u1', vesselId: 'dione', revision: 3,
    idempotencyKey: `stale-${counter}`,
  });
  expect(Object.keys(result).sort()).toEqual([
    'actorRoleId', 'actorUid', 'alertRaised', 'amount', 'auditId', 'counter',
    'currentRevision', 'expectedRevision', 'idempotencyKey', 'instanceId',
    'phase', 'requestId', 'retryBlockedByAlert', 'revision', 'sessionId', 'shipId', 'status', 'turn',
    'vesselId', ...(resourceId === undefined ? [] : ['resourceId']),
  ].sort());
  expect(mock.set).toHaveBeenCalledWith(
    `sessions/s1/commandReceipts/stale-${counter}`,
    expect.objectContaining({ fingerprint: expect.any(Object), result }),
  );
  expect(mock.audits[`sessions/s1/actionAudits/stale-${counter}`]).toBeUndefined();
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter,
    ...(resourceId === undefined ? {} : { resourceId }),
    steps: [1], expectedRevision: 1, requestId: `stale-${counter}`,
  }))).resolves.toEqual(result);
  expect(mock.set).toHaveBeenCalledTimes(1);
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['unrest', 'unrestAlerts'],
  ['population', 'populationAlerts'],
] as const)('reports only whether the stale %s retry is blocked by a pending GM alert', async (counter, alertField) => {
  mock.revision = 3;
  mock[alertField] = {
    dione: {
      shipId: 'dione', shipName: 'Dione', targetGmInstanceIds: ['gm1'], createdAt: 'server-time',
    },
  };

  const result = await applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter,
    steps: [-1], expectedRevision: 1, requestId: `stale-alert-${counter}`,
  }));

  expect(result).toMatchObject({ status: 'stale', retryBlockedByAlert: true });
  expect(Object.keys(result)).not.toContain('unrestAlerts');
  expect(Object.keys(result)).not.toContain('populationAlerts');
  expect(JSON.stringify(result)).not.toContain('targetGmInstanceIds');
});

it('fails closed when a stale population reply cannot project a value on the printed track', async () => {
  mock.revision = 3;
  mock.population = 100_001;

  await expect(applyShipCounterSteps.run(callableRequest({
      sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'population',
      steps: [1], expectedRevision: 1, requestId: 'malformed-stale-population',
    }, 'u1'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires an explicit expected revision for ordered counter batches', async () => {
  await expect(applyShipCounterSteps.run(callableRequest({
      sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest',
      steps: [1], requestId: 'missing-counter-revision',
    }, 'u1'))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('keeps single and ordered resource commands at the safe upper boundary', async () => {
  mock.fuel = Number.MAX_SAFE_INTEGER;

  await expect(adjustShipResource.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', resourceId: 'fuel', delta: 1,
  }))).resolves.toMatchObject({ amount: Number.MAX_SAFE_INTEGER,
    actorUid: 'u1', vesselId: 'dione', idempotencyKey: 'test-counter', revision: 1 });
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1], requestId: 'boundary-batch',
  }))).resolves.toMatchObject({ amount: Number.MAX_SAFE_INTEGER, appliedSteps: [1], alertRaised: false,
    actorUid: 'u1', vesselId: 'dione', idempotencyKey: 'boundary-batch', revision: 1 });
  expect(mock.update).toHaveBeenLastCalledWith('sessions/s1', expect.objectContaining({
    'shipResources.dione.fuel': Number.MAX_SAFE_INTEGER,
  }));
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).toMatchObject({
    action: 'ship-resource-adjustment', requestId: 'test-counter', revision: 1,
    resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1',
  });
  expect(mock.audits['sessions/s1/actionAudits/boundary-batch']).toMatchObject({
    action: 'ship-counter-batch', requestId: 'boundary-batch', revision: 1,
  });
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).not.toHaveProperty('resourceId');
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).not.toHaveProperty('delta');
});

it('records a metadata-only facilitator audit for a single unrest correction', async () => {
  await expect(adjustShipUnrest.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', delta: -1,
    requestId: 'unrest-change',
  }))).resolves.toMatchObject({ amount: 6, actorUid: 'u1', revision: 1 });
  expect(mock.audits['sessions/s1/actionAudits/unrest-change']).toMatchObject({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-unrest-adjustment',
    phase: 'active', requestId: 'unrest-change', revision: 1, outcome: 'committed',
    resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1',
  });
  expect(mock.audits['sessions/s1/actionAudits/unrest-change']).not.toHaveProperty('amount');
  expect(mock.audits['sessions/s1/actionAudits/unrest-change']).not.toHaveProperty('delta');
  expect(mock.audits['sessions/s1/actionAudits/unrest-change']).not.toHaveProperty('shipId');
});

it('fails closed when an audit record exists without its bound command receipt', async () => {
  mock.audits['sessions/s1/actionAudits/audit-collision'] = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null,
    action: 'ship-store-scavenge', phase: 'active', requestId: 'audit-collision',
    revision: 1, outcome: 'committed', resolutionSource: 'facilitator',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  };
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1], requestId: 'audit-collision',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.audits['sessions/s1/actionAudits/audit-collision']?.action)
    .toBe('ship-store-scavenge');
});

it('preserves an unrest threshold crossing rather than netting it away', async () => {
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [1, -1],
  }))).resolves.toMatchObject({ amount: 8, appliedSteps: [1], alertRaised: true,
    actorUid: 'u1', vesselId: 'dione', idempotencyKey: 'test-counter', auditId: 'counter-batch-test-counter' });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipUnrest.dione': 8,
    unrestAlerts: { dione: expect.objectContaining({ targetGmInstanceIds: ['gm1', 'gm2'] }) },
  }));
  expect(mock.set.mock.calls.some(([path]) => String(path).includes('/pressLog/'))).toBe(false);
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).toMatchObject({
    action: 'ship-counter-batch', requestId: 'test-counter', revision: 1,
    resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1',
  });
});

it('preserves the first population threshold and targets every active GM', async () => {
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'capybara', counter: 'population', steps: [-1, -1],
  }))).resolves.toMatchObject({ amount: 15_000, appliedSteps: [-1], alertRaised: true,
    actorUid: 'u1', vesselId: 'capybara', idempotencyKey: 'test-counter', auditId: 'counter-batch-test-counter' });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipSurvivors.capybara': 15_000,
    populationAlerts: { capybara: expect.objectContaining({ population: 15_000, targetGmInstanceIds: ['gm1', 'gm2'] }) },
  }));
  expect(mock.audits['sessions/s1/actionAudits/test-counter']).toMatchObject({
    action: 'ship-counter-batch', requestId: 'test-counter', revision: 1,
    resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1',
  });
  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'));
  expect(pressWrites).toHaveLength(1);
  expect(pressWrites[0]?.[1]).toMatchObject({
    type: 'survivor-change', sourceId: 'population-adjustment:test-counter',
    cause: 'population-adjustment', vesselId: 'capybara', cycle: 1,
    fromPopulation: 16_000, toPopulation: 15_000,
  });
  expect(pressWrites[0]?.[1]).not.toHaveProperty('actorUid');
  const pressWriteCount = pressWrites.length;
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'capybara', counter: 'population', steps: [-1, -1],
  }))).resolves.toMatchObject({ amount: 15_000 });
  expect(mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/'))).toHaveLength(pressWriteCount);
});

it('adds two unrest once when an ordered Capybara population input reaches zero', async () => {
  mock.population = 250;
  mock.unrest = 7;

  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'capybara', counter: 'population', steps: [-1],
  }))).resolves.toMatchObject({ amount: 0, appliedSteps: [-1], alertRaised: true });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipSurvivors.capybara': 0,
    'shipUnrest.capybara': 9,
    populationAlerts: { capybara: expect.objectContaining({ population: 0 }) },
    unrestAlerts: { capybara: expect.objectContaining({ targetGmInstanceIds: ['gm1', 'gm2'] }) },
  }));

  mock.population = 0;
  mock.update.mockReset();
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'capybara', counter: 'population', steps: [-1],
    requestId: 'already-zero',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not let a batch bypass an unresolved GM alert', async () => {
  mock.unrestAlerts = { dione: { targetGmInstanceIds: ['gm1'] } };

  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [-1],
  }))).rejects.toMatchObject({ code: 'failed-precondition' });

  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects untrusted counter batches before changing session state', async () => {
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [1, 2],
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  mock.role = 'player';
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'unrest', steps: [1],
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects single and batched counter mutations after pursuit failure without writing', async () => {
  mock.phase = 'failure';
  await expect(adjustShipResource.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', resourceId: 'fuel', delta: 1,
    requestId: 'terminal-resource',
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/endgame evaluation/i) });
  await expect(applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1], requestId: 'terminal-batch',
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/endgame evaluation/i) });
  expect(mock.update).not.toHaveBeenCalled();
});

const dioneUnrestAlert = { shipId: 'dione', shipName: 'Dione', targetGmInstanceIds: ['gm1'], createdAt: 'first' };
const dismissal = { sessionId: 's1', instanceId: 'gm1', shipId: 'dione', requestId: 'dismiss-1', expectedRevision: 0 };

it('dismisses a ship unrest alert once, and a retry replays the dismissal', async () => {
  mock.unrestAlerts = { dione: dioneUnrestAlert };
  const dismissed = await dismissUnrestAlert.run(request(dismissal));
  expect(dismissed).toMatchObject({ dismissed: true, actorUid: 'u1', vesselId: 'dione', revision: 1 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    unrestAlerts: {}, 'vesselActionRevisions.dione': 1,
  }));
  await expect(dismissUnrestAlert.run(request(dismissal))).resolves.toEqual(dismissed);
  expect(mock.update).toHaveBeenCalledTimes(1);
});

it('stores the stale reply for an out-of-date unrest alert dismissal', async () => {
  mock.unrestAlerts = { dione: dioneUnrestAlert };
  const stale = await dismissUnrestAlert.run(request({ ...dismissal, expectedRevision: 3 }));
  expect(stale).toMatchObject({ status: 'stale', shipId: 'dione', currentRevision: 0 });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.receipts['sessions/s1/commandReceipts/dismiss-1']).toMatchObject({ result: stale });
});

it('refuses a player and a disconnected facilitator an unrest alert dismissal without a write', async () => {
  mock.unrestAlerts = { dione: dioneUnrestAlert };
  mock.role = 'player';
  await expect(dismissUnrestAlert.run(request(dismissal))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Active GM instance required.',
  });
  mock.role = 'gm';
  mock.connected = false;
  await expect(dismissUnrestAlert.run(request(dismissal))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Join the session first.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

const capybaraPopulationAlert = { shipId: 'capybara', population: 15_000, targetGmInstanceIds: ['gm1'] };
const populationDismissal = {
  sessionId: 's1', instanceId: 'gm1', shipId: 'capybara', requestId: 'dismiss-population-1', expectedRevision: 0,
};

it('dismisses a population alert once, and a retry replays the dismissal', async () => {
  mock.populationAlerts = { capybara: capybaraPopulationAlert };
  const dismissed = await dismissPopulationAlert.run(request(populationDismissal));
  expect(dismissed).toMatchObject({ dismissed: true, actorUid: 'u1', vesselId: 'capybara', revision: 1 });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    populationAlerts: {}, 'vesselActionRevisions.capybara': 1,
  }));
  await expect(dismissPopulationAlert.run(request(populationDismissal))).resolves.toEqual(dismissed);
  expect(mock.update).toHaveBeenCalledTimes(1);
});

it('stores the stale reply for an out-of-date population alert dismissal, and a plain reply when no alert remains', async () => {
  mock.populationAlerts = { capybara: capybaraPopulationAlert };
  const stale = await dismissPopulationAlert.run(request({ ...populationDismissal, expectedRevision: 3 }));
  expect(stale).toMatchObject({ status: 'stale', shipId: 'capybara', currentRevision: 0 });
  expect(mock.receipts['sessions/s1/commandReceipts/dismiss-population-1']).toMatchObject({ result: stale });

  mock.populationAlerts = {};
  const nothing = await dismissPopulationAlert.run(request({ ...populationDismissal, requestId: 'dismiss-population-2' }));
  expect(nothing).toMatchObject({ dismissed: true, vesselId: 'capybara', revision: 0 });
  expect(mock.receipts['sessions/s1/commandReceipts/dismiss-population-2']).toMatchObject({ result: nothing });
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses a player and a disconnected facilitator a population alert dismissal without a write', async () => {
  mock.populationAlerts = { capybara: capybaraPopulationAlert };
  mock.role = 'player';
  await expect(dismissPopulationAlert.run(request(populationDismissal))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Active GM instance required.',
  });
  mock.role = 'gm';
  mock.connected = false;
  await expect(dismissPopulationAlert.run(request(populationDismissal))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Join the session first.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// A former player who escaped a destroyed ship and later became a facilitator
// keeps the escape state on their record; only a player is escape-checked.
const RECORDED_ESCAPE = {
  status: 'fled', shipId: 'aegis', destructionEventId: 'damage-destroyed-aegis', revision: 8,
};
const COUNTER_ACTIONS = [
  ['adjustShipResource', () => adjustShipResource.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', resourceId: 'fuel', delta: 1,
    requestId: 'escape-resource',
  }))],
  ['adjustShipUnrest', () => adjustShipUnrest.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', delta: -1, requestId: 'escape-unrest',
  }))],
  ['applyShipCounterSteps', () => applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1], requestId: 'escape-steps',
  }))],
] as const;

it.each(COUNTER_ACTIONS)('lets a verified GM whose player record still carries an escape state run %s', async (_name, run) => {
  mock.escapeState = RECORDED_ESCAPE;
  await expect(run()).resolves.toMatchObject({ actorUid: 'u1', vesselId: 'dione' });
  expect(mock.update).toHaveBeenCalled();
});

it.each(COUNTER_ACTIONS)('still refuses %s to an escaping player with the escape refusal', async (_name, run) => {
  mock.role = 'player';
  mock.escapeState = RECORDED_ESCAPE;
  await expect(run()).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Flee the destroyed ship before taking another ship action.',
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('replays a counter batch receipt and audit as the previous release stored them, backfilling only a missing audit', async () => {
  // Stored by the previous release (main 33e8c2f60) for this exact batch.
  const reply = {
    amount: 7, appliedSteps: [1, 1, -1], alertRaised: false, sessionId: 's1', instanceId: 'gm1',
    shipId: 'dione', counter: 'resource', resourceId: 'fuel', requestId: 'counter-previous-release',
    expectedRevision: 0, actorUid: 'u1', actorRoleId: null, vesselId: 'dione', turn: 1, phase: 'active',
    revision: 1, idempotencyKey: 'counter-previous-release', auditId: 'counter-batch-counter-previous-release',
  };
  const previousRelease = {
    reply,
    receipt: {
      fingerprint: {
        action: 'counter-batch', sessionId: 's1', requestId: 'counter-previous-release', actorUid: 'u1',
        instanceId: 'gm1', expectedRevision: 0,
        payload: { shipId: 'dione', counter: 'resource', steps: '1,1,-1', resourceId: 'fuel' },
      },
      result: reply,
      createdAt: 'server-time',
    },
    audit: {
      schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null, action: 'ship-counter-batch',
      phase: 'active', requestId: 'counter-previous-release', revision: 1, outcome: 'committed',
      resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
    },
  };
  const receiptPath = 'sessions/s1/commandReceipts/counter-previous-release';
  const auditPath = 'sessions/s1/actionAudits/counter-previous-release';
  const detailPath = 'sessions/s1/actionAuditDetails/counter-previous-release';
  // #115: the facilitator detail this batch now keeps, derived from its own receipt.
  const detail = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-counter-batch',
    requestId: 'counter-previous-release', revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
    choice: previousRelease.receipt.fingerprint.payload, result: reply,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  };
  const command = request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1, 1, -1], expectedRevision: 0, requestId: 'counter-previous-release',
  });

  // A batch committed now stores the same receipt and audit.
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.receipts[receiptPath]).toEqual(previousRelease.receipt);
  expect(mock.audits[auditPath]).toEqual(previousRelease.audit);

  // The session as that batch left it, with the previous release's receipt and audit.
  mock.fuel = 7; mock.revision = 1;
  mock.receipts = { [receiptPath]: structuredClone(previousRelease.receipt) };
  mock.audits = { [auditPath]: structuredClone(previousRelease.audit) };
  mock.details = {};
  mock.set.mockClear(); mock.update.mockClear();
  // #115: a receipt from before facilitator details gains its detail from the receipt, once.
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.set.mock.calls).toEqual([[detailPath, detail]]);
  expect(mock.update).not.toHaveBeenCalled();
  mock.set.mockClear();
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  // A receipt from before standardized audits gains exactly the audit the previous release wrote, once.
  mock.audits = {};
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.set.mock.calls).toEqual([[auditPath, previousRelease.audit]]);
  expect(mock.update).not.toHaveBeenCalled();
  mock.set.mockClear();
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(previousRelease.reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('replays a counter batch receipt as release 0.5.86 stored it', async () => {
  // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
  const reply = {
    amount: 7, appliedSteps: [1, 1, -1], alertRaised: false, sessionId: 's1', instanceId: 'gm1',
    shipId: 'dione', counter: 'resource', resourceId: 'fuel', requestId: 'counter-0586',
    expectedRevision: 0, actorUid: 'u1', actorRoleId: null, vesselId: 'dione', turn: 1, phase: 'active',
    revision: 1, idempotencyKey: 'counter-0586', auditId: 'counter-batch-counter-0586',
  };
  const receiptPath = 'sessions/s1/commandReceipts/counter-0586';
  const auditPath = 'sessions/s1/actionAudits/counter-0586';
  const detailPath = 'sessions/s1/actionAuditDetails/counter-0586';
  // #115: the facilitator detail a batch now keeps, which 0.5.86 did not write.
  const detail = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-counter-batch',
    requestId: 'counter-0586', revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
    choice: { shipId: 'dione', counter: 'resource', steps: '1,1,-1', resourceId: 'fuel' }, result: reply,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  };
  const release0586 = {
    reply,
    replayReply: reply,
    documents: {
      [auditPath]: {
        schemaVersion: 1, sessionId: 's1', actorUid: 'u1', actorRoleId: null, action: 'ship-counter-batch',
        phase: 'active', requestId: 'counter-0586', revision: 1, outcome: 'committed',
        resolutionSource: 'facilitator', redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
      },
      [receiptPath]: {
        fingerprint: {
          action: 'counter-batch', sessionId: 's1', requestId: 'counter-0586', actorUid: 'u1',
          instanceId: 'gm1', expectedRevision: 0,
          payload: { shipId: 'dione', counter: 'resource', steps: '1,1,-1', resourceId: 'fuel' },
        },
        result: reply,
        createdAt: 'server-time',
      },
    } as Record<string, Record<string, unknown>>,
  };
  const command = request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1, 1, -1], expectedRevision: 0, requestId: 'counter-0586',
  });

  // Committed now, the batch writes exactly the receipt and audit 0.5.86 wrote, plus its facilitator detail (#115).
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(release0586.reply);
  expect(Object.fromEntries(mock.set.mock.calls)).toEqual({ ...release0586.documents, [detailPath]: detail });

  // The session as 0.5.86's commit left it, holding 0.5.86's own receipt and audit.
  mock.fuel = 7; mock.revision = 1;
  mock.receipts = { [receiptPath]: structuredClone(release0586.documents[receiptPath]!) };
  mock.audits = { [auditPath]: structuredClone(release0586.documents[auditPath]!) };
  mock.details = {};
  mock.set.mockClear(); mock.update.mockClear();
  // #115: its replay backfills the missing facilitator detail from the bound receipt, once.
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(release0586.replayReply);
  expect(mock.set.mock.calls).toEqual([[detailPath, detail]]);
  expect(mock.update).not.toHaveBeenCalled();
  mock.set.mockClear();
  await expect(applyShipCounterSteps.run(command)).resolves.toEqual(release0586.replayReply);
  expect(mock.set).not.toHaveBeenCalled();
});

function detailWrite(requestId: string): unknown {
  return mock.set.mock.calls.find(([path]) => path === `sessions/s1/actionAuditDetails/${requestId}`)?.[1];
}

it('keeps a GM resource ruling and its committed amount in one facilitator-only detail receipt (#115)', async () => {
  const committed = await adjustShipResource.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', resourceId: 'fuel', delta: -1,
    requestId: 'resource-detail', expectedRevision: 0,
  }));
  expect(detailWrite('resource-detail')).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-resource-adjustment',
    requestId: 'resource-detail', revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
    choice: { shipId: 'dione', resourceId: 'fuel', delta: -1 },
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
});

it('keeps a GM unrest ruling and its committed amount in one facilitator-only detail receipt (#115)', async () => {
  const committed = await adjustShipUnrest.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', delta: -1,
    requestId: 'unrest-detail', expectedRevision: 0,
  }));
  expect(detailWrite('unrest-detail')).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-unrest-adjustment',
    requestId: 'unrest-detail', revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
    choice: { shipId: 'dione', delta: -1 },
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
});

it('keeps ordered GM counter steps and the applied result in one facilitator-only detail receipt (#115)', async () => {
  const committed = await applyShipCounterSteps.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1, 1], requestId: 'batch-detail',
  }));
  expect(detailWrite('batch-detail')).toMatchObject({
    schemaVersion: 1, sessionId: 's1', actorUid: 'u1', action: 'ship-counter-batch',
    requestId: 'batch-detail', revision: 1, resolutionSource: 'facilitator', audience: 'facilitator',
    choice: expect.objectContaining({ shipId: 'dione', counter: 'resource', resourceId: 'fuel' }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
});

// #115 (P635): a new counter command names the vessel revision it was written against.
it.each([
  ['adjustShipResource', () => adjustShipResource.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', resourceId: 'fuel', delta: 1,
    requestId: 'no-revision-resource', expectedRevision: undefined,
  }))],
  ['adjustShipUnrest', () => adjustShipUnrest.run(request({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', delta: -1, requestId: 'no-revision-unrest', expectedRevision: undefined,
  }))],
  ['dismissUnrestAlert', () => {
    mock.unrestAlerts = { dione: dioneUnrestAlert };
    return dismissUnrestAlert.run(request({ ...dismissal, requestId: 'no-revision-dismiss', expectedRevision: undefined }));
  }],
] as const)('refuses a new %s that omits its expected revision, before any write', async (_name, run) => {
  await expect(run()).rejects.toMatchObject({
    code: 'invalid-argument', details: { commandError: 'malformed-input', admissionDenial: 'missing-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});
