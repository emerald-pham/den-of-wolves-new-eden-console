import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path),
      get: (field: string) => fields?.[field], data: () => fields,
    };
  };
  // #647: a fleet-group collection read returns every stored part.
  const groupDocs = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map((key) => snapshot(key)) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? groupDocs(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [path, value] of Object.entries(fields)) {
      const parts = path.split('.');
      if (parts.length === 1) current[path] = value;
      else {
        let cursor = current;
        for (let index = 0; index < parts.length - 1; index += 1) {
          const key = parts[index]!;
          cursor[key] = { ...((cursor[key] as Fields | undefined) ?? {}) };
          cursor = cursor[key] as Fields;
        }
        cursor[parts.at(-1)!] = value;
      }
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, set, update }));
  return { documents, get, set, update, db: { doc: ref, collection: ref, runTransaction } };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: Date) {}
    static now() { return new MockTimestamp(new Date()); }
    toDate() { return this.value; }
    toMillis() { return this.value.getTime(); }
  },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); } },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_s: string, h: (event: unknown) => unknown) => ({ run: h }) }));

import { repairConsolesFromChacau } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { coordinationWindowCases } from './testing/coordinationWindowCases';

const command = {
  sessionId: 's1', requestId: 'chacau-1', expectedControlRevision: 2,
  expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'refinery-124',
  systemIds: ['reactor', 'storage'],
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 3,
    activeRoleIds: ['refinery-124-engineer'], activeVesselIds: ['refinery-124'],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'chacau', shipId: 'refinery-124', dockedAt: 'now' }],
    shuttleControl: { chacau: {
      shuttleId: 'chacau', ownerRoleId: 'refinery-124-engineer', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    } },
    shuttleFuelled: { chacau: false },
    shipDamage: { 'refinery-124': { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false } },
    shipResources: { 'refinery-124': {
      ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2,
    } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'refinery-124-engineer',
    activeConsoleRoleId: 'refinery-124-engineer', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['refinery-124'], memberUids: ['holder'],
  });
});

it('atomically repairs Chacau consoles, redacts the actor event, and replays exactly', async () => {
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'chacau', hostShipId: 'refinery-124',
    systemIds: ['reactor', 'storage'], materialsRemaining: 4, cycle: 3, repairRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipDamage: { 'refinery-124': { damagedSystemIds: ['jump-drive'], destroyed: false } },
    shipResources: { 'refinery-124': { materials: 4 } },
    chacauRepairs: {
      cycle: 3, revision: 1,
      hosts: [{ shipId: 'refinery-124', systemIds: ['reactor', 'storage'] }],
    },
  });
  expect(mock.documents.get('sessions/s1/events/chacau-repair-chacau-1')).toMatchObject({
    type: 'chacau-repair', shuttleId: 'chacau', hostShipId: 'refinery-124',
    systemIds: ['reactor', 'storage'], materialsSpent: 8,
  });
  expect(mock.documents.get('sessions/s1/events/chacau-repair-chacau-1')).not.toHaveProperty('actorUid');
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('advances the vessel action revision of the Refinery 124 host only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { 'refinery-124': 4, aegis: 9 };
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ 'refinery-124': 5, aegis: 9 });
});

it('rejects a copied role and a command that targets a different actor before any mutation', async () => {
  mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'dione-engineer';
  await expect(repairConsolesFromChacau.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'refinery-124-engineer';
  await expect(repairConsolesFromChacau.run(request(command, 'intruder'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});


it.each([
  ['Coordination cycle', () => {
    mock.documents.get('sessions/s1')!.currentTurn = 4;
    (mock.documents.get('sessions/s1')!.turnPhase as Fields).turn = 4;
  }, 2, 0, 4],
  ['Chacau control', () => {
    (mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau =
      { ...(mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau as Fields, revision: 3 };
  }, 3, 0, 3],
  ['repair ledger', () => {
    mock.documents.get('sessions/s1')!.chacauRepairs = {
      cycle: 3, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }],
    };
    (mock.documents.get('sessions/s1')!.shuttleFuelled as Fields).chacau = true;
  }, 2, 1, 3],
] as const)(
  'returns only a request-bound stale CAS for an advanced %s and performs no writes',
  async (_label, advance, currentControlRevision, currentRepairRevision, currentCycle) => {
    advance();
    const result = await repairConsolesFromChacau.run(request(command)) as Fields;
    expect(result).toEqual({
      status: 'stale', sessionId: 's1', requestId: 'chacau-1', shuttleId: 'chacau',
      expectedHostShipId: 'refinery-124', systemIds: ['reactor', 'storage'],
      expectedControlRevision: 2, currentControlRevision,
      expectedRepairRevision: 0, currentRepairRevision,
      expectedCycle: 3, currentCycle,
    });
    expect(Object.keys(result).sort()).toEqual([
      'status', 'sessionId', 'requestId', 'shuttleId', 'expectedHostShipId', 'systemIds',
      'expectedControlRevision', 'currentControlRevision', 'expectedRepairRevision',
      'currentRepairRevision', 'expectedCycle', 'currentCycle',
    ].sort());
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has('sessions/s1/commandReceipts/chacau-1')).toBe(false);
    expect(mock.documents.has('sessions/s1/events/chacau-repair-chacau-1')).toBe(false);
  },
);

it.each(['holder', 'assigned role', 'active console role', 'group membership', 'dock', 'unique dock', 'Coordination'] as const)(
  'does not reveal stale state after current %s authority is lost',
  async lostAuthority => {
    (mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau =
      { ...(mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau as Fields, revision: 3 };
    if (lostAuthority === 'holder') {
      (mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau =
        { ...(mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau as Fields, holderUid: 'new-holder' };
    } else if (lostAuthority === 'assigned role') {
      mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'dione-engineer';
    } else if (lostAuthority === 'active console role') {
      mock.documents.get('sessions/s1/players/holder')!.activeConsoleRoleId = 'dione-engineer';
    } else if (lostAuthority === 'group membership') {
      mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['another-player'];
    } else if (lostAuthority === 'dock') {
      mock.documents.get('sessions/s1')!.shuttleDockings = [
        { shuttleId: 'chacau', shipId: 'dione', dockedAt: 'now' },
      ];
      mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['refinery-124', 'dione'];
      mock.documents.get('sessions/s1')!.activeVesselIds = ['refinery-124', 'dione'];
    } else if (lostAuthority === 'unique dock') {
      mock.documents.get('sessions/s1')!.shuttleDockings = [
        { shuttleId: 'chacau', shipId: 'refinery-124', dockedAt: 'now' },
        { shuttleId: 'chacau', shipId: 'dione', dockedAt: 'later' },
      ];
      mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['refinery-124', 'dione'];
      mock.documents.get('sessions/s1')!.activeVesselIds = ['refinery-124', 'dione'];
    } else {
      (mock.documents.get('sessions/s1')!.turnPhase as Fields).openAirspaceEndsAt = '2000-01-01T00:00:00.000Z';
    }
    await expect(repairConsolesFromChacau.run(request(command)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has('sessions/s1/commandReceipts/chacau-1')).toBe(false);
    expect(mock.documents.has('sessions/s1/events/chacau-repair-chacau-1')).toBe(false);
  },
);

it.each([
  ['a selected console is no longer damaged', () => {
    (mock.documents.get('sessions/s1')!.shipDamage as Fields)['refinery-124'] = {
      damagedSystemIds: ['jump-drive'], destroyed: false,
    };
  }],
  ['the docked host is destroyed', () => {
    (mock.documents.get('sessions/s1')!.shipDamage as Fields)['refinery-124'] = {
      damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: true,
    };
  }],
  ['the host lacks repair materials', () => {
    ((mock.documents.get('sessions/s1')!.shipResources as Fields)['refinery-124'] as Fields).materials = 7;
  }],
  ['the host repair quota is exhausted', () => {
    mock.documents.get('sessions/s1')!.chacauRepairs = {
      cycle: 3, revision: 1, hosts: [{ shipId: 'refinery-124', systemIds: ['jump-drive'] }],
    };
  }],
  ['a second ship requires Chacau fuel', () => {
    mock.documents.get('sessions/s1')!.chacauRepairs = {
      cycle: 3, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }],
    };
  }],
  ['the repair ledger is from a future cycle', () => {
    mock.documents.get('sessions/s1')!.chacauRepairs = {
      cycle: 4, revision: 1, hosts: [{ shipId: 'refinery-124', systemIds: ['jump-drive'] }],
    };
  }],
] as const)(
  'does not return a stale CAS for an ineligible repair when %s',
  async (_label, makeIneligible) => {
    (mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau = {
      ...(mock.documents.get('sessions/s1')!.shuttleControl as Fields).chacau as Fields,
      revision: 3,
    };
    makeIneligible();

    await expect(repairConsolesFromChacau.run(request(command)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.has('sessions/s1/commandReceipts/chacau-1')).toBe(false);
    expect(mock.documents.has('sessions/s1/events/chacau-repair-chacau-1')).toBe(false);
  },
);

const chacauAuditPath = 'sessions/s1/actionAudits/chacau-1';
const chacauAuditPaths = () => [...mock.documents.keys()].filter((path) => path.includes('/actionAudits/'));

it('records one attributable Chacau repair audit that replay never rewrites', async () => {
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'committed', repairRevision: 1 });
  expect(mock.documents.get(chacauAuditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'refinery-124-engineer',
    action: 'chacau-repair', phase: 'active', requestId: 'chacau-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(chacauAuditPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'replayed', repairRevision: 1 });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(chacauAuditPath)).toBe(audit);
});

it('writes no Chacau repair audit for a denied actor', async () => {
  await expect(repairConsolesFromChacau.run(request(command, 'stranger'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(chacauAuditPaths()).toEqual([]);
});

it('fails closed on an orphaned Chacau repair audit or a mismatched audit on replay', async () => {
  put(chacauAuditPath, { action: 'chacau-repair' });
  await expect(repairConsolesFromChacau.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(chacauAuditPath);
  await repairConsolesFromChacau.run(request(command));
  mock.documents.get(chacauAuditPath)!.revision = 2;
  await expect(repairConsolesFromChacau.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/chacau-1';
  const committed = await repairConsolesFromChacau.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'chacau-repair', requestId: 'chacau-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ hostShipId: 'refinery-124', systemIds: ['reactor', 'storage'] }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/chacau-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(repairConsolesFromChacau.run(request(command, 'stranger'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

// #481: the holder is checked by a new command's domain step, not the declared
// row, so a caller who does not hold the craft is refused on a first request.
it('refuses a first Chacau repair request from a caller who does not hold the craft, writing nothing', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = session.shuttleControl as Fields;
  session.shuttleControl = { ...control, chacau: { ...control.chacau as Fields, holderUid: 'someone-else' } };
  await expect(repairConsolesFromChacau.run(request({ ...command, requestId: 'first-from-non-holder' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'The authoritative Chacau repair state is unavailable.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/commandReceipts/first-from-non-holder')).toBe(false);
});

// #647: a scout taxi carried the Refinery 124 Engineer into AEGIS's part; Refinery 124 stayed in the other part.
it('refuses a Chacau repair from a Refinery 124 Engineer console a scout taxi carried into another part of a split fleet (#647)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['refinery-124', 'aegis'],
    shuttleDockings: [{ shuttleId: 'chacau', shipId: 'aegis', dockedAt: 'now' }],
    shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
    shipResources: { ...session.shipResources as Fields,
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 12, securityTeams: 9 } } });
  put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, fleetGroupId: 'fleet-2' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['refinery-124'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['holder'],
    memberShipIds: { holder: 'aegis' } });
  await expect(repairConsolesFromChacau.run(request({ ...command, requestId: 'cross-part',
    expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('backfills a Chacau repair receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/chacau-1';
  await repairConsolesFromChacau.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'chacau-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(repairConsolesFromChacau.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// Chacau reads the phase of its dock, refinery-124 in fleet-1; fleet-2 holds aegis.
describe('a Chacau repair while a Wolf attack holds one part of a split fleet (#651)', () => {
  const dockPart = { id: 'fleet-1', vesselIds: ['refinery-124'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['aegis'] };
  function declareSplitAttack(target: typeof dockPart): void {
    const session = mock.documents.get('sessions/s1')!;
    session.activeVesselIds = ['refinery-124', 'aegis'];
    session.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }

  it.each([
    ['commits when the attack holds the other part', otherPart, undefined],
    ['refuses when the attack holds the dock\'s part', dockPart, 'Transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    declareSplitAttack(target);
    const run = repairConsolesFromChacau.run(request(command));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed' });
    } else {
      await expect(run).rejects.toMatchObject({ code: 'failed-precondition', message: refusal });
      expect(mock.update).not.toHaveBeenCalled();
    }
  });
});

// #645 (craft-part-check review N5): the Chacau repair checks its docked host against the Engineer's
// own part of a split fleet through the shared part rule, and says so in the crew's words.
describe('a Chacau repair checks the Engineer\'s own part of a split fleet (#645)', () => {
  const SHUTTLE_AWAY = 'Your shuttle is docked with another part of the fleet. Its repairs wait until the fleet rejoins.';
  function splitFleet(holderPart: readonly string[], otherPart: readonly string[]): void {
    const session = mock.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['refinery-124', 'aegis', 'shepherd'],
      shuttleDockings: [{ shuttleId: 'chacau', shipId: 'aegis', dockedAt: 'now' }],
      shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
      shipResources: { ...session.shipResources as Fields,
        aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 12, securityTeams: 9 } } });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: [...holderPart], memberUids: ['holder'],
      memberShipIds: { holder: 'refinery-124' } });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: [...otherPart], memberUids: ['crew-2'],
      memberShipIds: { 'crew-2': otherPart[0]! } });
  }
  const aegisRepair = { ...command, requestId: 'split-repair', expectedHostShipId: 'aegis', systemIds: ['reactor'] };

  it('refuses, in the crew\'s words, a Chacau docked with the other part while the Engineer stands with Refinery 124', async () => {
    splitFleet(['refinery-124', 'shepherd'], ['aegis']);
    await expect(repairConsolesFromChacau.run(request(aegisRepair)))
      .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('commits for an Engineer in the same part as Refinery 124 and the Chacau\'s host', async () => {
    splitFleet(['refinery-124', 'aegis'], ['shepherd']);
    await expect(repairConsolesFromChacau.run(request(aegisRepair)))
      .resolves.toMatchObject({ status: 'committed', hostShipId: 'aegis', systemIds: ['reactor'] });
  });
});

// #679 round 7: the hold-aware Coordination window, shared with the other timed console callables.
coordinationWindowCases({
  name: 'Chacau repair', mock,
  run: (data, uid) => repairConsolesFromChacau.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
// By the table, an unfuelled Chacau repairs one ship; fuel only adds a second.
describe('before any maintenance stored a shuttle fuel record (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it('commits an unfuelled Chacau repair on its first ship in cycle 1', async () => {
    await expect(repairConsolesFromChacau.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'refinery-124', systemIds: ['reactor', 'storage'], cycle: 1,
    });
  });

  it('still refuses a second ship in the same cycle because it needs fuel', async () => {
    mock.documents.get('sessions/s1')!.chacauRepairs = {
      cycle: 1, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }],
    };
    await expect(repairConsolesFromChacau.run(request({ ...cycleOneCommand, expectedRepairRevision: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/before repairing a second ship/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean entry', { chacau: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(repairConsolesFromChacau.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): a race past the console's fuel gate reaches this refusal, so it carries the
// shuttle-not-fuelled reason and the client shows its fuel line. A wrong actor is refused first,
// without the reason; nothing is written either way.
describe('the Chacau fuel refusal names fuel (#691)', () => {
  const secondShip = { ...command, requestId: 'unfuelled-second', expectedCycle: 1, expectedRepairRevision: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { chacau: false };
    session.chacauRepairs = { cycle: 1, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }] };
  });

  it('refuses an unfuelled second ship with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(repairConsolesFromChacau.run(request(secondShip))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await repairConsolesFromChacau.run(request(secondShip, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
