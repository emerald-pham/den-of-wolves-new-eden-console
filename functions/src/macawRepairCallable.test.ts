import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return { exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path),
      get: (field: string) => fields?.[field], data: () => fields };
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
  Timestamp: class MockTimestamp { constructor(private readonly value: Date) {} static now() { return new MockTimestamp(new Date()); } toDate() { return this.value; } toMillis() { return this.value.getTime(); } },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error { constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); } },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_s: string, h: (event: unknown) => unknown) => ({ run: h }) }));

import { repairConsolesFromMacaw } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { coordinationWindowCases } from './testing/coordinationWindowCases';
import { planFleetTaxiTransfer } from './fleetGroupOperations';
import type { FleetGroupRecord } from './fleetGroups';

const command = {
  sessionId: 's1', requestId: 'macaw-repair-1', expectedControlRevision: 2,
  expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'capybara',
  systemIds: ['reactor', 'storage'],
};
const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active', currentTurn: 3,
    activeRoleIds: ['capybara-captain'], activeVesselIds: ['capybara'],
    turnPhase: { turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'now' }],
    shuttleControl: { macaw: { shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: 'owner', holderUid: 'holder', revision: 2 } },
    shuttleFuelled: { macaw: true },
    shipDamage: { capybara: { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false } },
    shipResources: { capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 } },
  });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'capybara-captain',
    activeConsoleRoleId: 'capybara-captain', fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['capybara'], memberUids: ['holder'] });
});

it('atomically spends Scrap, repairs selected consoles, records an event, and replays once', async () => {
  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({
    status: 'committed', shuttleId: 'macaw', hostShipId: 'capybara',
    systemIds: ['reactor', 'storage'], scrapRemaining: 1, cycle: 3, repairRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipDamage: { capybara: { damagedSystemIds: ['jump-drive'], destroyed: false } },
    shipResources: { capybara: { scrap: 1 } },
    macawRepairs: { cycle: 3, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['reactor', 'storage'] }] },
  });
  expect(mock.documents.get('sessions/s1/events/macaw-repair-macaw-repair-1')).toMatchObject({
    type: 'macaw-repair', shuttleId: 'macaw', scrapSpent: 2,
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.phase = 'debrief';
  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

// Craft-part-check review N8: the Macaw repair binds its actor as the Philia repair does, to the
// active Capybara Captain console and the bound role and seat, not to the active console alone.
it('refuses a Macaw repair from a player on the Capybara Captain console whose seat is another role', async () => {
  put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, seatId: 'capybara-recycler' });
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'unbound-seat' }))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only a connected Macaw holder may repair consoles.',
  });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it('canonicalizes selection order and rejects a request with an unknown field', async () => {
  const reverse = { ...command, requestId: 'macaw-repair-reverse', systemIds: ['storage', 'reactor'] };
  await expect(repairConsolesFromMacaw.run(request(reverse))).resolves.toMatchObject({
    systemIds: ['reactor', 'storage'], repairRevision: 1,
  });
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'invalid', fuelled: true })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
});

it('rejects a foreign holder before mutation', async () => {
  await expect(repairConsolesFromMacaw.run(request(command, 'other'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['control revision', 'stale-control', { ...command, requestId: 'stale-control' }, (session: Fields) => {
    ((session.shuttleControl as Fields).macaw as Fields).revision = 3;
  }, 3, 0, 3],
  ['repair ledger revision', 'stale-ledger', {
    ...command, requestId: 'stale-ledger', systemIds: ['storage'],
  }, (session: Fields) => {
    session.macawRepairs = { cycle: 3, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['reactor'] }] };
  }, 2, 1, 3],
  ['cycle', 'stale-cycle', { ...command, requestId: 'stale-cycle' }, (session: Fields) => {
    session.currentTurn = 4;
    (session.turnPhase as Fields).turn = 4;
  }, 2, 0, 4],
])('returns a minimal request-bound stale %s result without a write, event, or receipt', async (
  _label, requestId, staleCommand, updateSession, currentControlRevision, currentRepairRevision, currentCycle,
) => {
  const session = mock.documents.get('sessions/s1')!;
  updateSession(session);
  const result = await repairConsolesFromMacaw.run(request(staleCommand)) as Fields;
  expect(result).toEqual({
    status: 'stale', sessionId: 's1', requestId, shuttleId: 'macaw',
    expectedHostShipId: 'capybara', systemIds: staleCommand.systemIds,
    expectedControlRevision: staleCommand.expectedControlRevision,
    currentControlRevision,
    expectedRepairRevision: staleCommand.expectedRepairRevision,
    currentRepairRevision,
    expectedCycle: staleCommand.expectedCycle,
    currentCycle,
  });
  expect(result).not.toHaveProperty('holderUid');
  expect(result).not.toHaveProperty('memberUids');
  expect(result).not.toHaveProperty('shipResources');
  expect(result).not.toHaveProperty('scrapRemaining');
  expect(mock.documents.has(`sessions/s1/commandReceipts/${requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/events/macaw-repair-${requestId}`)).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['active Captain console is released', () => {
    mock.documents.get('sessions/s1/players/holder')!.activeConsoleRoleId = null;
  }],
  ['Capybara is disabled', () => {
    mock.documents.get('sessions/s1')!.capybaraEnabled = false;
  }],
])('fails closed without stale data when %s', async (_label, changeAuthority) => {
  const session = mock.documents.get('sessions/s1')!;
  session.macawRepairs = { cycle: 3, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['reactor'] }] };
  ((session.shuttleControl as Fields).macaw as Fields).revision = 3;
  changeAuthority();
  await expect(repairConsolesFromMacaw.run(request({ ...command, systemIds: ['storage'] })))
    .rejects.toMatchObject({ code: expect.stringMatching(/failed-precondition|permission-denied/) });
  expect(mock.documents.has('sessions/s1/commandReceipts/macaw-repair-1')).toBe(false);
  expect(mock.documents.has('sessions/s1/events/macaw-repair-macaw-repair-1')).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['Captain role is lost', () => { mock.documents.get('sessions/s1/players/holder')!.assignedRoleId = 'capybara-recycler'; }],
  ['Macaw holder changes', (session: Fields) => { ((session.shuttleControl as Fields).macaw as Fields).holderUid = 'other'; }],
  ['fleet-group membership is lost', () => { mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = []; }],
  ['host leaves the fleet group', () => { mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['aegis']; }],
  ['docked host changes', (session: Fields) => { (session.shuttleDockings as Fields[])[0]!.shipId = 'aegis'; }],
  ['Macaw has ambiguous docking', (session: Fields) => { (session.shuttleDockings as Fields[]).push({ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'later' }); }],
  ['Coordination closes', (session: Fields) => { ((session.turnPhase as Fields).airspace as Fields).state = 'restricted'; }],
])('does not return stale recovery when %s', async (_label, changeAuthority) => {
  const session = mock.documents.get('sessions/s1')!;
  session.macawRepairs = { cycle: 3, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['reactor'] }] };
  changeAuthority(session);
  await expect(repairConsolesFromMacaw.run(request({ ...command, systemIds: ['storage'] })))
    .rejects.toMatchObject({ code: expect.stringMatching(/failed-precondition|permission-denied/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([
  ['current Scrap is insufficient', (session: Fields) => {
    ((session.shuttleControl as Fields).macaw as Fields).revision = 3;
    ((session.shipResources as Fields).capybara as Fields).scrap = 1;
  }, { ...command, requestId: 'stale-insufficient-scrap' }],
  ['the host console quota is exhausted', (session: Fields) => {
    session.macawRepairs = { cycle: 3, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['reactor', 'storage'] }] };
  }, { ...command, requestId: 'stale-host-quota', systemIds: ['jump-drive'] }],
])('does not return stale state when %s', async (_label, change, staleCommand) => {
  const session = mock.documents.get('sessions/s1')!;
  change(session);
  await expect(repairConsolesFromMacaw.run(request(staleCommand)))
    .rejects.toMatchObject({ code: expect.stringMatching(/failed-precondition|permission-denied/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires a fuelled second ship and rejects malformed server state', async () => {
  let session = mock.documents.get('sessions/s1')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  session.activeVesselIds = ['capybara', 'aegis']; group.vesselIds = ['capybara', 'aegis'];
  session.shipDamage = {
    capybara: { damagedSystemIds: ['reactor'], destroyed: false },
    aegis: { damagedSystemIds: ['reactor'], destroyed: false },
  };
  session.shipResources = {
    capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 },
    aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 },
  };
  await expect(repairConsolesFromMacaw.run(request({ ...command, systemIds: ['reactor'] }))).resolves.toMatchObject({ repairRevision: 1 });
  session = mock.documents.get('sessions/s1')!;
  expect(session.shipResources).toMatchObject({ capybara: { scrap: 2 } });
  session.shuttleDockings = [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'later' }];
  session.shuttleFuelled = { macaw: false };
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'second', expectedRepairRevision: 1, expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.shuttleFuelled = { macaw: true };
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'second', expectedRepairRevision: 1, expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .resolves.toMatchObject({ repairRevision: 2, scrapRemaining: 1 });
  session.macawRepairs = { cycle: 3, revision: 2, hosts: 'invalid' };
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'malformed', expectedRepairRevision: 2, expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  session.macawRepairs = { cycle: 3, revision: 2, hosts: [{ shipId: 'aegis', systemIds: ['not-a-console'] }] };
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'malformed-console', expectedRepairRevision: 2, expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});

it('advances the vessel action revisions of the repaired Aegis host and the Capybara Scrap ledger only (#623)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  session.activeVesselIds = ['capybara', 'aegis', 'dione']; group.vesselIds = ['capybara', 'aegis', 'dione'];
  session.shuttleDockings = [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'now' }];
  session.shipDamage = {
    capybara: { damagedSystemIds: [], destroyed: false },
    aegis: { damagedSystemIds: ['reactor'], destroyed: false },
    dione: { damagedSystemIds: [], destroyed: false },
  };
  session.shipResources = {
    capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 },
    aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 },
    dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 0, securityTeams: 2 },
  };
  session.vesselActionRevisions = { capybara: 4, aegis: 6, dione: 9 };
  await expect(repairConsolesFromMacaw.run(request({ ...command, expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .resolves.toMatchObject({ status: 'committed', hostShipId: 'aegis' });
  expect(mock.documents.get('sessions/s1')!.vesselActionRevisions).toEqual({ capybara: 5, aegis: 7, dione: 9 });
});

const macawAuditPath = 'sessions/s1/actionAudits/macaw-repair-1';
const macawAuditPaths = () => [...mock.documents.keys()].filter((path) => path.includes('/actionAudits/'));

it('records one attributable Macaw repair audit that replay never rewrites', async () => {
  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({ status: 'committed', repairRevision: 1 });
  expect(mock.documents.get(macawAuditPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', actorRoleId: 'capybara-captain',
    action: 'macaw-repair', phase: 'active', requestId: 'macaw-repair-1', revision: 1,
    outcome: 'committed', resolutionSource: 'server-rules',
    redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
  });
  const audit = mock.documents.get(macawAuditPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({ status: 'replayed', repairRevision: 1 });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.get(macawAuditPath)).toBe(audit);
});

it('writes no Macaw repair audit for a denied actor', async () => {
  await expect(repairConsolesFromMacaw.run(request(command, 'stranger'))).rejects.toMatchObject({
    code: expect.stringMatching(/permission-denied|failed-precondition/),
  });
  expect(macawAuditPaths()).toEqual([]);
});

it('fails closed on an orphaned Macaw repair audit or a mismatched audit on replay', async () => {
  put(macawAuditPath, { action: 'macaw-repair' });
  await expect(repairConsolesFromMacaw.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.delete(macawAuditPath);
  await repairConsolesFromMacaw.run(request(command));
  mock.documents.get(macawAuditPath)!.revision = 2;
  await expect(repairConsolesFromMacaw.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('keeps the explicit choice and committed result in one facilitator-only receipt that replay never rewrites', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/macaw-repair-1';
  const committed = await repairConsolesFromMacaw.run(request(command));
  expect(committed).toMatchObject({ status: 'committed' });
  expect(mock.documents.get(detailPath)).toEqual({
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'macaw-repair', requestId: 'macaw-repair-1',
    revision: expect.any(Number), resolutionSource: 'server-rules', audience: 'facilitator',
    choice: expect.objectContaining({ hostShipId: 'capybara', systemIds: ['reactor', 'storage'] }),
    result: committed,
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
  });
  expect(mock.documents.get(detailPath)!.revision)
    .toBe(mock.documents.get('sessions/s1/actionAudits/macaw-repair-1')!.revision);
  const detail = mock.documents.get(detailPath);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get(detailPath)).toBe(detail);
});

it('writes no facilitator receipt detail for a denied actor', async () => {
  await expect(repairConsolesFromMacaw.run(request(command, 'stranger'))).rejects.toMatchObject({ code: expect.any(String) });
  expect([...mock.documents.keys()].some((path) => path.includes('/actionAuditDetails/'))).toBe(false);
});

it('refuses an escaping caller off the Captain console with the holder refusal, as before', async () => {
  put('sessions/s1/players/escaper', {
    role: 'player', connected: true, assignedRoleId: 'capybara-recycler', activeConsoleRoleId: null, fleetGroupId: 'fleet-1',
    escapeState: { status: 'pending', shipId: 'capybara', destructionEventId: 'damage-destroyed-capybara', revision: 8 },
  });
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'escaping-off-console' }, 'escaper')))
    .rejects.toMatchObject({ code: 'permission-denied', message: 'Only a connected Macaw holder may repair consoles.' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

// #647: a scout taxi carried the Capybara Captain into AEGIS's part; Capybara (and its Scrap) stayed in the other part.
it('refuses a Macaw repair from a Capybara Captain console a scout taxi carried into another part of a split fleet (#647)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['capybara', 'aegis'],
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'now' }],
    shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
    shipResources: { ...session.shipResources as Fields,
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 } } });
  put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, fleetGroupId: 'fleet-2' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['capybara'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['holder'],
    memberShipIds: { holder: 'aegis' } });
  await expect(repairConsolesFromMacaw.run(request({ ...command, requestId: 'cross-part',
    expectedHostShipId: 'aegis', systemIds: ['reactor'] })))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});

// #645 (from #647): the repair checks the holder's own part of a split fleet directly, for the
// Capybara Captain console (and Capybara's Scrap) and for the Macaw's docked host ship.
describe('a Macaw repair checks the holder\'s own part of a split fleet (#645)', () => {
  const SHUTTLE_AWAY = 'Your shuttle is docked with another part of the fleet. Its repairs wait until the fleet rejoins.';
  function splitFleet(dockShipId: string, holderGroupId: string, parts: readonly (Fields | FleetGroupRecord)[]): void {
    const session = mock.documents.get('sessions/s1')!;
    put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['capybara', 'aegis', 'shepherd'],
      shuttleDockings: [{ shuttleId: 'macaw', shipId: dockShipId, dockedAt: 'now' }],
      shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
      shipResources: { ...session.shipResources as Fields,
        aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 } } });
    put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, fleetGroupId: holderGroupId });
    for (const part of parts) put(`sessions/s1/fleetGroups/${part.id as string}`, { ...part } as Fields);
  }
  const aegisRepair = { ...command, requestId: 'split-repair', expectedHostShipId: 'aegis', systemIds: ['reactor'] };

  it('commits for a holder in the same part as Capybara and the Macaw\'s host', async () => {
    splitFleet('aegis', 'fleet-1', [
      { id: 'fleet-1', vesselIds: ['capybara', 'aegis'], memberUids: ['holder'], memberShipIds: { holder: 'capybara' } },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['crew-2'], memberShipIds: { 'crew-2': 'shepherd' } },
    ]);
    await expect(repairConsolesFromMacaw.run(request(aegisRepair))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'aegis', systemIds: ['reactor'], scrapRemaining: 2,
    });
  });

  it('refuses, in the crew\'s words, a Macaw docked with the other part while the holder stands with Capybara', async () => {
    splitFleet('aegis', 'fleet-1', [
      { id: 'fleet-1', vesselIds: ['capybara', 'shepherd'], memberUids: ['holder'], memberShipIds: { holder: 'capybara' } },
      { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'], memberShipIds: { 'crew-2': 'aegis' } },
    ]);
    await expect(repairConsolesFromMacaw.run(request(aegisRepair)))
      .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  // Craft-part-check review N2: the part check reads the authoritative dock, never the client's
  // expectedHostShipId. A request naming a ship in the holder's part is refused for the real dock.
  it('refuses a Macaw docked with the other part even when the request names a host in the holder\'s part', async () => {
    splitFleet('aegis', 'fleet-1', [
      { id: 'fleet-1', vesselIds: ['capybara', 'shepherd'], memberUids: ['holder'], memberShipIds: { holder: 'capybara' } },
      { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'], memberShipIds: { 'crew-2': 'aegis' } },
    ]);
    await expect(repairConsolesFromMacaw.run(request({ ...aegisRepair, requestId: 'spoofed-host', expectedHostShipId: 'shepherd' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: SHUTTLE_AWAY });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('commits once a scout taxi carries the holder back aboard Capybara, and not before', async () => {
    const before: FleetGroupRecord[] = [
      { id: 'fleet-1', vesselIds: ['capybara', 'aegis'], memberUids: ['crew-1'], memberShipIds: { 'crew-1': 'capybara' } },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['pilot', 'holder'],
        memberShipIds: { pilot: 'shepherd', holder: 'shepherd' } },
    ];
    splitFleet('aegis', 'fleet-2', before);
    await expect(repairConsolesFromMacaw.run(request({ ...aegisRepair, requestId: 'before-taxi' })))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    const taxi = planFleetTaxiTransfer({ actorUid: 'pilot', groups: before, sourceGroupId: 'fleet-2',
      targetGroupId: 'fleet-1', anchorShipId: 'shepherd', targetShipId: 'capybara',
      payload: { kind: 'players', playerUids: ['holder'] },
      passengers: [{ uid: 'holder', groupId: 'fleet-2', hostShipId: 'shepherd', connected: true }] });
    splitFleet('aegis', taxi.targetGroupId, taxi.groups);
    await expect(repairConsolesFromMacaw.run(request(aegisRepair))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'aegis',
    });
  });
});

it('backfills a Macaw repair receipt committed without its facilitator detail once from the bound receipt on replay (#115)', async () => {
  const detailPath = 'sessions/s1/actionAuditDetails/macaw-repair-1';
  await repairConsolesFromMacaw.run(request(command));
  const committedDetail = mock.documents.get(detailPath);
  expect(committedDetail).toMatchObject({ audience: 'facilitator', requestId: 'macaw-repair-1' });
  // The receipt and audit as a release before the action kept its detail left them.
  mock.documents.delete(detailPath);
  mock.set.mockClear();

  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.documents.get(detailPath)).toEqual(committedDetail);
  mock.set.mockClear();
  await expect(repairConsolesFromMacaw.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// Macaw reads the phase of its dock, capybara in fleet-1; fleet-2 holds aegis.
describe('a Macaw repair while a Wolf attack holds one part of a split fleet (#651)', () => {
  const dockPart = { id: 'fleet-1', vesselIds: ['capybara'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['aegis'] };
  function declareSplitAttack(target: typeof dockPart): void {
    const session = mock.documents.get('sessions/s1')!;
    session.activeVesselIds = ['capybara', 'aegis'];
    session.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }

  it.each([
    ['commits when the attack holds the other part', otherPart, undefined],
    ['refuses when the attack holds the dock\'s part', dockPart, 'Transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    declareSplitAttack(target);
    const run = repairConsolesFromMacaw.run(request(command));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed' });
    } else {
      await expect(run).rejects.toMatchObject({ code: 'failed-precondition', message: refusal });
      expect(mock.update).not.toHaveBeenCalled();
    }
  });
});

// #679 round 7: the hold-aware Coordination window, shared with the other timed console callables.
coordinationWindowCases({
  name: 'Macaw repair', mock,
  run: (data, uid) => repairConsolesFromMacaw.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
// The Macaw's printed repair works unfuelled on one ship; fuel only adds a second.
describe('before any maintenance stored a shuttle fuel record (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it('commits an unfuelled Macaw repair on its first ship in cycle 1', async () => {
    await expect(repairConsolesFromMacaw.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', hostShipId: 'capybara', systemIds: ['reactor', 'storage'], cycle: 1,
    });
  });

  it('still refuses a second ship in the same cycle because it needs fuel', async () => {
    mock.documents.get('sessions/s1')!.macawRepairs = {
      cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }],
    };
    await expect(repairConsolesFromMacaw.run(request({ ...cycleOneCommand, expectedRepairRevision: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/before repairing a second ship/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean entry', { macaw: 'yes' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(repairConsolesFromMacaw.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): a race past the console's fuel gate reaches this refusal, so it carries the
// shuttle-not-fuelled reason and the client shows its fuel line, never the generic one. A wrong actor
// is refused first, without the reason; nothing is written either way.
describe('the Macaw fuel refusal names fuel (#691)', () => {
  const secondShip = { ...command, requestId: 'unfuelled-second', expectedCycle: 1, expectedRepairRevision: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { macaw: false };
    session.macawRepairs = { cycle: 1, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }] };
  });

  it('refuses an unfuelled second ship with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(repairConsolesFromMacaw.run(request(secondShip))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await repairConsolesFromMacaw.run(request(secondShip, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.4 (#691 lane handback follow-up 1): the Macaw repair's own allowance refusals carry the
// shuttle-allowance-used reason, as its salvage refusals do, so the client shows the allowance line
// rather than the generic conflict line. A wrong actor is refused first, without it; nothing is written.
describe('the Macaw repair allowance refusals name the allowance (#691)', () => {
  const twoOnOneShip = { ...command, requestId: 'macaw-two-on-one', expectedRepairRevision: 1 };
  const thirdShip = { ...command, requestId: 'macaw-third-ship', expectedRepairRevision: 2, systemIds: ['reactor'] };
  const useLedger = (hosts: readonly { shipId: string; systemIds: readonly string[] }[]) => {
    mock.documents.get('sessions/s1')!.macawRepairs = { cycle: 3, revision: hosts.length, hosts };
  };

  it('refuses a third console on one ship with the shuttle-allowance-used reason and writes nothing', async () => {
    useLedger([{ shipId: 'capybara', systemIds: ['jump-drive'] }]);
    await expect(repairConsolesFromMacaw.run(request(twoOnOneShip))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/at most two consoles on one ship/),
      details: { commandError: 'conflict', reason: 'shuttle-allowance-used' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a fuelled Macaw a third ship with the shuttle-allowance-used reason and writes nothing', async () => {
    useLedger([{ shipId: 'aegis', systemIds: ['reactor'] }, { shipId: 'dione', systemIds: ['reactor'] }]);
    await expect(repairConsolesFromMacaw.run(request(thirdShip))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(/at most two ships/),
      details: { commandError: 'conflict', reason: 'shuttle-allowance-used' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the allowance reason, and writes nothing', async () => {
    useLedger([{ shipId: 'aegis', systemIds: ['reactor'] }, { shipId: 'dione', systemIds: ['reactor'] }]);
    const refusal = await repairConsolesFromMacaw.run(request(thirdShip, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: expect.stringMatching(/permission-denied|failed-precondition/) });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-allowance-used');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
