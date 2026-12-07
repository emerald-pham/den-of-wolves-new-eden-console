import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  let transactionWrote = false;
  let rejectReadsAfterWrite = false;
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
  const get = vi.fn(async (target: { path: string }) => {
    if (rejectReadsAfterWrite && transactionWrote) {
      throw new Error('Firestore transaction read after write');
    }
    if (target.path.endsWith('/players') || target.path.endsWith('/gmInstances') ||
        target.path.endsWith('/fleetGroups')) {
      const prefix = `${target.path}/`;
      return {
        docs: [...documents.entries()]
          .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
          .map(([path]) => snapshot(path)),
      };
    }
    return snapshot(target.path);
  });
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    transactionWrote = true;
    documents.set(target.path, { ...fields });
  });
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    transactionWrote = true;
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      const segments = key.split('.');
      if (segments.length === 1) {
        current[key] = value;
        continue;
      }
      let cursor = current;
      for (const segment of segments.slice(0, -1)) {
        cursor[segment] = typeof cursor[segment] === 'object' && cursor[segment] !== null
          ? { ...(cursor[segment] as Fields) } : {};
        cursor = cursor[segment] as Fields;
      }
      cursor[segments.at(-1)!] = value;
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => {
    transactionWrote = false;
    try {
      return await callback({ get, update, set });
    } finally {
      transactionWrote = false;
    }
  });
  return {
    documents, get, set, update, runTransaction,
    setRejectReadsAfterWrite: (value: boolean) => { rejectReadsAfterWrite = value; },
    db: { doc: ref, collection: ref, runTransaction },
  };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toDate: () => new Date() }) },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { applyCommissarPurge, consentCommissarPurge, getCommissarPurgeAuthority } from './index';

const sessionId = 's1';
const captainUid = 'captain';
const commissarUid = 'commissar';

function request(data: Record<string, unknown>, uid = commissarUid) {
  return callableRequest(data, uid);
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function resetFixture(): void {
  mock.documents.clear();
  mock.setRejectReadsAfterWrite(false);
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  mock.runTransaction.mockClear();
  put(`sessions/${sessionId}`, {
    phase: 'active', currentTurn: 1,
    activeRoleIds: ['icebreaker-captain'], activeVesselIds: ['icebreaker'],
    turnPhase: { airspace: { state: 'restricted' } },
    shipSurvivors: { icebreaker: 40000 }, shipUnrest: { icebreaker: 2 },
    vesselActionRevisions: { icebreaker: 0 },
    populationAlerts: {}, unrestAlerts: {},
  });
  put(`sessions/${sessionId}/commissarPurgeState/current`, {
    type: 'commissar-purge-state', consents: {}, ledger: {},
  });
  put(`sessions/${sessionId}/players/${captainUid}`, {
    uid: captainUid, role: 'player', connected: true,
    assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
    replacementRoleId: null,
  });
  put(`sessions/${sessionId}/players/${commissarUid}`, {
    uid: commissarUid, role: 'player', connected: true,
    assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: null,
    replacementRoleId: 'commissar',
  });
}

const consentRequest = {
  sessionId, shipId: 'icebreaker', requestId: 'consent-1', expectedRevision: 0,
};
const purgeRequest = {
  sessionId, shipId: 'icebreaker', requestId: 'purge-1', expectedRevision: 0,
};

beforeEach(resetFixture);

it('refreshes only the caller private view for the current captain or Commissar', async () => {
  await expect(getCommissarPurgeAuthority.run(request({ sessionId }, captainUid)))
    .resolves.toMatchObject({ role: 'captain', captainRoleId: 'icebreaker-captain', consented: false });
  await expect(getCommissarPurgeAuthority.run(request({ sessionId }, commissarUid)))
    .resolves.toMatchObject({ role: 'commissar', consents: {}, ledger: {} });
  put(`sessions/${sessionId}/players/observer`, {
    uid: 'observer', role: 'player', connected: true,
    assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner', replacementRoleId: null,
  });
  await expect(getCommissarPurgeAuthority.run(request({ sessionId }, 'observer')))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('denies a contradictory pending player that still carries the Commissar replacement role', async () => {
  Object.assign(mock.documents.get(`sessions/${sessionId}/players/${commissarUid}`)!, {
    replacementStatus: 'awaiting-re-role',
  });

  await expect(getCommissarPurgeAuthority.run(request({ sessionId }, commissarUid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(applyCommissarPurge.run(request(purgeRequest, commissarUid)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires current captain consent, applies one printed population step and one unrest point atomically', async () => {
  await expect(consentCommissarPurge.run(request(consentRequest, captainUid))).resolves.toMatchObject({
    status: 'committed', consented: true, shipId: 'icebreaker', captainRoleId: 'icebreaker-captain',
  });
  expect(mock.documents.get(`sessions/${sessionId}`)?.commissarPurgeConsents).toBeUndefined();
  expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeState/current`)).toMatchObject({
    consents: {
      icebreaker: { turn: 1, captainUid, captainRoleId: 'icebreaker-captain', vesselRevision: 0 },
    },
  });
  expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${captainUid}`)).toMatchObject({
    role: 'captain', captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', consented: true,
  });
  expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${commissarUid}`)).toMatchObject({
    role: 'commissar', consents: {
      icebreaker: { turn: 1, captainRoleId: 'icebreaker-captain', vesselRevision: 0 },
    },
  });
  expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${commissarUid}`))
    .not.toHaveProperty('captainUid');

  await expect(applyCommissarPurge.run(request(purgeRequest))).resolves.toMatchObject({
    status: 'committed', shipId: 'icebreaker', survivorsRemoved: 3000,
    population: 37000, unrest: 1, unrestReduced: 1, revision: 1,
  });
  expect(mock.documents.get(`sessions/${sessionId}`)).toMatchObject({
    shipSurvivors: { icebreaker: 37000 }, shipUnrest: { icebreaker: 1 },
    vesselActionRevisions: { icebreaker: 1 },
  });
  expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeState/current`)).toMatchObject({
    ledger: { icebreaker: { turn: 1, revision: 1 } }, consents: {},
  });
  const pressEntries = [...mock.documents.entries()].filter(([path]) => path.includes('/pressLog/'));
  expect(pressEntries).toHaveLength(1);
  expect(pressEntries[0]?.[1]).toMatchObject({
    type: 'commissar-purge', sourceId: 'commissar-purge:purge-1',
    shipId: 'icebreaker', cycle: 1, survivorsRemoved: 3000,
    populationBefore: 40000, populationAfter: 37000, unrestBefore: 2, unrestAfter: 1,
  });
  expect(pressEntries[0]?.[1]).not.toHaveProperty('actorUid');
  expect(pressEntries[0]?.[1]).not.toHaveProperty('captainUid');
  expect([...mock.documents.keys()].some((path) => path.includes('/damageDraws/'))).toBe(false);
});

describe('a split fleet (#647)', () => {
  function splitFleet(fleet1: readonly string[], fleet2: readonly string[], berths: Fields = {}): void {
    const session = mock.documents.get(`sessions/${sessionId}`)!;
    Object.assign(session, {
      fleetPartitionRevision: 1, activeVesselIds: ['aegis', 'icebreaker'],
      shipSurvivors: { aegis: 3000, icebreaker: 40000 }, shipUnrest: { aegis: 0, icebreaker: 2 },
      vesselActionRevisions: { aegis: 0, icebreaker: 0 },
    });
    put(`sessions/${sessionId}/fleetGroups/fleet-1`, { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [...fleet1],
      ...(Object.keys(berths).length ? { memberShipIds: berths } : {}) });
    put(`sessions/${sessionId}/fleetGroups/fleet-2`, { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [...fleet2] });
  }

  it('refuses a Commissar purge of a ship in another part of the fleet', async () => {
    splitFleet([commissarUid], [captainUid]);
    await expect(consentCommissarPurge.run(request(consentRequest, captainUid)))
      .resolves.toMatchObject({ status: 'committed', consented: true });
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(applyCommissarPurge.run(request(purgeRequest)))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.documents.get(`sessions/${sessionId}`)).toMatchObject({ shipSurvivors: { icebreaker: 40000 } });
  });

  it('shows the Commissar only the consents of ships in the Commissar\u2019s own part (#649)', async () => {
    splitFleet([commissarUid], [captainUid]);
    await expect(consentCommissarPurge.run(request(consentRequest, captainUid)))
      .resolves.toMatchObject({ status: 'committed', consented: true });

    const view = await getCommissarPurgeAuthority.run(request({ sessionId })) as Record<string, unknown>;
    expect(view).toMatchObject({ role: 'commissar' });
    expect(view.consents).toEqual({});
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${commissarUid}`)?.consents).toEqual({});
  });

  it('refuses the captain purge view from a console whose ship a scout taxi left behind (#649)', async () => {
    splitFleet([commissarUid, captainUid], [], { [captainUid]: 'aegis' });
    await expect(getCommissarPurgeAuthority.run(request({ sessionId }, captainUid)))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  });

  it('refuses a captain consent from a console whose ship a scout taxi left behind', async () => {
    // The Icebreaker captain rode a scout taxi to AEGIS; Icebreaker is in the other part.
    splitFleet([commissarUid, captainUid], [], { [captainUid]: 'aegis' });
    await expect(consentCommissarPurge.run(request(consentRequest, captainUid)))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.set).not.toHaveBeenCalled();
  });
});

it('commits the purge and private Press report with Firestore read-before-write ordering', async () => {
  mock.setRejectReadsAfterWrite(true);
  await consentCommissarPurge.run(request(consentRequest, captainUid));
  await expect(applyCommissarPurge.run(request(purgeRequest))).resolves.toMatchObject({
    status: 'committed', population: 37000, unrest: 1,
  });
  expect([...mock.documents.keys()].filter((path) => path.includes('/pressLog/'))).toHaveLength(1);
});

it('replays an exact purge request without another mutation and rejects a second same-turn purge', async () => {
  await consentCommissarPurge.run(request(consentRequest, captainUid));
  await applyCommissarPurge.run(request(purgeRequest));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(applyCommissarPurge.run(request(purgeRequest))).resolves.toMatchObject({
    status: 'committed', revision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  expect([...mock.documents.keys()].filter((path) => path.includes('/pressLog/'))).toHaveLength(1);
  await expect(applyCommissarPurge.run(request({
    ...purgeRequest, requestId: 'purge-2', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'already-exists' });
  await expect(consentCommissarPurge.run(request({
    ...consentRequest, requestId: 'consent-after', expectedRevision: 1,
  }, captainUid))).rejects.toMatchObject({ code: 'already-exists' });
});

it('denies wrong actors, stale consent, missing consent, and wrong phase without counter writes', async () => {
  await expect(consentCommissarPurge.run(request(consentRequest))).rejects.toMatchObject({ code: 'permission-denied' });
  put(`sessions/${sessionId}/players/old-role`, {
    uid: 'old-role', role: 'player', connected: true,
    assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
    replacementRoleId: 'commissar',
  });
  await expect(consentCommissarPurge.run(request(consentRequest, 'old-role')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(consentCommissarPurge.run(request({ ...consentRequest, requestId: 'stale', expectedRevision: 4 }, captainUid)))
    .resolves.toMatchObject({ status: 'stale', currentRevision: 0 });
  await expect(applyCommissarPurge.run(request({ ...purgeRequest, requestId: 'missing-consent' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  mock.documents.get(`sessions/${sessionId}`)!.phase = 'closed';
  await expect(consentCommissarPurge.run(request({ ...consentRequest, requestId: 'closed-session' }, captainUid)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get(`sessions/${sessionId}`)?.shipSurvivors).toEqual({ icebreaker: 40000 });
  expect(mock.documents.get(`sessions/${sessionId}`)?.shipUnrest).toEqual({ icebreaker: 2 });
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not let a replacement captain inherit a prior captain UID consent', async () => {
  await consentCommissarPurge.run(request(consentRequest, captainUid));
  mock.documents.delete(`sessions/${sessionId}/players/${captainUid}`);
  put(`sessions/${sessionId}/players/new-captain`, {
    uid: 'new-captain', role: 'player', connected: true,
    assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
    replacementRoleId: null,
  });
  await expect(applyCommissarPurge.run(request({ ...purgeRequest, requestId: 'handover' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get(`sessions/${sessionId}`)?.shipSurvivors).toEqual({ icebreaker: 40000 });
  expect(mock.documents.get(`sessions/${sessionId}`)?.shipUnrest).toEqual({ icebreaker: 2 });
});

it('fails closed when either printed counter cannot accept the purge', async () => {
  await consentCommissarPurge.run(request(consentRequest, captainUid));
  mock.documents.get(`sessions/${sessionId}`)!.shipSurvivors = { icebreaker: 0 };
  const before = { ...mock.documents.get(`sessions/${sessionId}`) };
  await expect(applyCommissarPurge.run(request({ ...purgeRequest, requestId: 'endpoint' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get(`sessions/${sessionId}`)).toEqual(before);
  mock.documents.get(`sessions/${sessionId}`)!.shipSurvivors = { icebreaker: 40000 };
  mock.documents.get(`sessions/${sessionId}`)!.shipUnrest = { icebreaker: 0 };
  await expect(applyCommissarPurge.run(request({ ...purgeRequest, requestId: 'zero-unrest' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get(`sessions/${sessionId}`)?.shipSurvivors).toEqual({ icebreaker: 40000 });
});

describe('a ship that reached New Eden (#594)', () => {
  const arrive = (via: 'ring' | 'nebula') => {
    // Ring passage closes the ship without a vessel revision change, so an earlier consent still matches.
    mock.documents.get(`sessions/${sessionId}`)!.shipActionClosures = {
      icebreaker: { reason: 'reached-new-eden', via, cycle: 1 },
    };
  };

  it.each(['ring', 'nebula'] as const)(
    'refuses a purge on a consent the captain gave before the ship reached New Eden by the %s', async (via) => {
      await consentCommissarPurge.run(request(consentRequest, captainUid));
      arrive(via);
      await expect(applyCommissarPurge.run(request(purgeRequest))).rejects.toMatchObject({
        code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/),
      });
      expect(mock.documents.get(`sessions/${sessionId}`)).toMatchObject({
        shipSurvivors: { icebreaker: 40000 }, shipUnrest: { icebreaker: 2 },
      });
      expect([...mock.documents.keys()].some((path) => path.includes('/pressLog/'))).toBe(false);
    },
  );

  it('refuses a new consent for a ship that reached New Eden', async () => {
    arrive('ring');
    await expect(consentCommissarPurge.run(request(consentRequest, captainUid))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/),
    });
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeState/current`)).toMatchObject({ consents: {} });
  });
});

describe('a consent bound to what the purge reads (#623)', () => {
  // Another writer (maintenance, cargo, repair) changed only Icebreaker's
  // resources and advanced its vessel revision, as every ship-state writer does.
  const unrelatedShipStateWrite = () => Object.assign(mock.documents.get(`sessions/${sessionId}`)!, {
    shipResources: { icebreaker: { ore: 0, fuel: 3, food: 5, water: 4, materials: 2, securityTeams: 0 } },
    vesselActionRevisions: { icebreaker: 1 },
  });

  it('keeps a captain consent through a write that changes only the ship’s resources', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    unrelatedShipStateWrite();

    await expect(getCommissarPurgeAuthority.run(request({ sessionId }, captainUid)))
      .resolves.toMatchObject({ role: 'captain', consented: true, consentTurn: 1 });
    await expect(applyCommissarPurge.run(request({ ...purgeRequest, expectedRevision: 1 }))).resolves.toMatchObject({
      status: 'committed', population: 37000, unrest: 1, revision: 2,
    });
    expect(mock.documents.get(`sessions/${sessionId}`)).toMatchObject({
      shipSurvivors: { icebreaker: 37000 }, shipUnrest: { icebreaker: 1 },
      vesselActionRevisions: { icebreaker: 2 },
    });
  });

  it('records the unrest and survivors the captain consented to, for both private views', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeState/current`)).toMatchObject({
      consents: { icebreaker: { turn: 1, vesselRevision: 0, unrest: 2, survivors: 40000 } },
    });
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${captainUid}`)).toMatchObject({
      consented: true, consentUnrest: 2, consentSurvivors: 40000,
    });
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${commissarUid}`)).toMatchObject({
      consents: { icebreaker: { turn: 1, vesselRevision: 0, unrest: 2, survivors: 40000 } },
    });
  });

  it.each([
    ['unrest', { shipUnrest: { icebreaker: 3 } }],
    ['survivors', { shipSurvivors: { icebreaker: 34000 } }],
  ] as const)('voids the consent when the ship’s %s changed, even without a revision change', async (_name, change) => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    Object.assign(mock.documents.get(`sessions/${sessionId}`)!, change);

    await expect(getCommissarPurgeAuthority.run(request({ sessionId }, captainUid)))
      .resolves.toMatchObject({ role: 'captain', consented: false });
    mock.update.mockClear();
    await expect(applyCommissarPurge.run(request(purgeRequest)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('still binds a consent stored before this change to its vessel revision', async () => {
    put(`sessions/${sessionId}/commissarPurgeState/current`, {
      type: 'commissar-purge-state', ledger: {},
      consents: { icebreaker: { turn: 1, captainUid, captainRoleId: 'icebreaker-captain', vesselRevision: 0 } },
    });
    unrelatedShipStateWrite();
    await expect(applyCommissarPurge.run(request({ ...purgeRequest, expectedRevision: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    mock.documents.get(`sessions/${sessionId}`)!.vesselActionRevisions = { icebreaker: 0 };
    await expect(applyCommissarPurge.run(request({ ...purgeRequest, requestId: 'legacy-at-revision' })))
      .resolves.toMatchObject({ status: 'committed', revision: 1 });
  });
});

describe('consent lifetime pins (#623 re-review)', () => {
  it('re-records the live vessel revision when the captain consents again at unchanged values (R-N1)', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    // A resources-only write moved Icebreaker to revision 1; a 0.5.92 Commissar tab still compares revisions.
    mock.documents.get(`sessions/${sessionId}`)!.vesselActionRevisions = { icebreaker: 1 };

    await expect(consentCommissarPurge.run(request({ ...consentRequest, requestId: 'consent-again', expectedRevision: 1 },
      captainUid))).resolves.toMatchObject({ status: 'committed', consented: true });
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeState/current`)).toMatchObject({
      consents: { icebreaker: { turn: 1, vesselRevision: 1, unrest: 2, survivors: 40000 } },
    });
    expect(mock.documents.get(`sessions/${sessionId}/commissarPurgeAuthority/${commissarUid}`)).toMatchObject({
      consents: { icebreaker: { turn: 1, vesselRevision: 1 } },
    });
  });

  it('revives a same-cycle consent when a facilitator returns unrest to the consented value (R-N3)', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    mock.documents.get(`sessions/${sessionId}`)!.shipUnrest = { icebreaker: 3 };
    await expect(applyCommissarPurge.run(request(purgeRequest)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    mock.documents.get(`sessions/${sessionId}`)!.shipUnrest = { icebreaker: 2 };
    await expect(applyCommissarPurge.run(request({ ...purgeRequest, requestId: 'purge-after-return' })))
      .resolves.toMatchObject({ status: 'committed', population: 37000, unrest: 1 });
  });

  it('ends a consent at the next cycle even with unrest and survivors unchanged (R-N4)', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    mock.documents.get(`sessions/${sessionId}`)!.currentTurn = 2;

    await expect(getCommissarPurgeAuthority.run(request({ sessionId }, captainUid)))
      .resolves.toMatchObject({ role: 'captain', consented: false });
    mock.update.mockClear();
    await expect(applyCommissarPurge.run(request(purgeRequest)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
  });
});

describe('the authority revision while the fleet is split (#623 risk review N4)', () => {
  it('reports only the revisions of ships in the viewer’s own part', async () => {
    Object.assign(mock.documents.get(`sessions/${sessionId}`)!, {
      fleetPartitionRevision: 1, activeVesselIds: ['aegis', 'icebreaker'],
      shipSurvivors: { aegis: 3000, icebreaker: 40000 }, shipUnrest: { aegis: 0, icebreaker: 2 },
      vesselActionRevisions: { aegis: 2, icebreaker: 9 },
    });
    put(`sessions/${sessionId}/fleetGroups/fleet-1`, { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [commissarUid] });
    put(`sessions/${sessionId}/fleetGroups/fleet-2`, { id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: [captainUid] });

    await expect(getCommissarPurgeAuthority.run(request({ sessionId })))
      .resolves.toMatchObject({ role: 'commissar', revision: 2 });
    await expect(getCommissarPurgeAuthority.run(request({ sessionId }, captainUid)))
      .resolves.toMatchObject({ role: 'captain', revision: 9 });
  });
});

describe('a Commissar held by an undismissed alert reads the facilitator, not "GM" (#681)', () => {
  it('names the facilitator when a survivor population alert holds the purge', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    mock.documents.get(`sessions/${sessionId}`)!.populationAlerts = { icebreaker: { shipId: 'icebreaker' } };
    await expect(applyCommissarPurge.run(request(purgeRequest))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'The facilitator must dismiss the population alert first.',
    });
    expect(mock.documents.get(`sessions/${sessionId}`)).toMatchObject({
      shipSurvivors: { icebreaker: 40000 }, shipUnrest: { icebreaker: 2 },
    });
  });
  it('names the facilitator when a civil unrest alert holds the purge', async () => {
    await consentCommissarPurge.run(request(consentRequest, captainUid));
    mock.documents.get(`sessions/${sessionId}`)!.unrestAlerts = { icebreaker: { shipId: 'icebreaker' } };
    await expect(applyCommissarPurge.run(request(purgeRequest))).rejects.toMatchObject({
      code: 'failed-precondition', message: 'The facilitator must dismiss the unrest alert first.',
    });
    expect(mock.documents.get(`sessions/${sessionId}`)).toMatchObject({
      shipSurvivors: { icebreaker: 40000 }, shipUnrest: { icebreaker: 2 },
    });
  });
});
